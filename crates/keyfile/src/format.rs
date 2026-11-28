//! The key file's contents: reading and writing format 1, the additional
//! data, and wrapping and unwrapping the records key.

use std::fmt;
use std::ops::RangeInclusive;

use argon2::{Algorithm, Argon2, Block, Params, Version};
use ring::aead::{Aad, LessSafeKey, Nonce, Tag, UnboundKey, AES_256_GCM};
use ring::hmac;
use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, Zeroizing};

use crate::{check_password, random, Error, RecordsKey, Result};

/// The format this version writes, and the newest it reads.
pub const FORMAT: u32 = 1;

/// The largest key file read at all. A real one is about 300 bytes; anything
/// larger is refused before it is parsed.
pub const MAX_FILE_BYTES: usize = 4096;

const KDF_NAME: &str = "argon2id";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const KEY_LEN: usize = 32;
const TAG_LEN: usize = 16;
const WRAPPED_LEN: usize = KEY_LEN + TAG_LEN;
const KEY_ID_LEN: usize = 8;
const KEY_ID_LABEL: &[u8] = b"PIToolkit key id";
const AD_LABEL: &[u8] = b"PIToolkit key file\0";
/// The length of the additional data (see the crate's documentation).
pub(crate) const AD_LEN: usize = 68;

/// Argon2id's settings: memory in KiB, passes and lanes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfParams {
    pub m: u32,
    pub t: u32,
    pub p: u32,
}

impl KdfParams {
    /// What this version writes: RFC 9106's second recommended choice.
    pub const WRITTEN: KdfParams = KdfParams { m: 65536, t: 3, p: 4 };
    /// What a key file may ask for. Below: weaker than anything PIToolkit
    /// writes. Above: more memory or time than a PC should be made to spend
    /// on a file someone may have changed (at most 256 MiB, and at most
    /// about ten times the work of the settings written).
    pub const M_RANGE: RangeInclusive<u32> = 65536..=262144;
    pub const T_RANGE: RangeInclusive<u32> = 3..=8;
    pub const P_RANGE: RangeInclusive<u32> = 1..=8;

    /// True when every setting is inside the accepted ranges.
    pub fn accepted(&self) -> bool {
        Self::M_RANGE.contains(&self.m) && Self::T_RANGE.contains(&self.t) && Self::P_RANGE.contains(&self.p)
    }
}

/// The key ID: the first 8 bytes of HMAC-SHA256(records key, "PIToolkit key id").
/// Shown as `7F3A-91C2-0D4E-88AB`.
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct KeyId(pub(crate) [u8; KEY_ID_LEN]);

impl fmt::Display for KeyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for (i, pair) in self.0.chunks(2).enumerate() {
            if i > 0 {
                f.write_str("-")?;
            }
            write!(f, "{:02X}{:02X}", pair[0], pair[1])?;
        }
        Ok(())
    }
}

impl fmt::Debug for KeyId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "KeyId({self})")
    }
}

impl KeyId {
    /// Reads `7F3A-91C2-0D4E-88AB` exactly: upper case, three dashes.
    fn parse(text: &str) -> Option<KeyId> {
        let bytes = text.as_bytes();
        if bytes.len() != 19 || [4, 9, 14].iter().any(|&i| bytes[i] != b'-') {
            return None;
        }
        let digits: Vec<u8> = bytes.iter().copied().filter(|&b| b != b'-').collect();
        let mut out = [0u8; KEY_ID_LEN];
        decode_hex(&digits, &mut out, true)?;
        Some(KeyId(out))
    }
}

pub(crate) fn key_id_of(key: &RecordsKey) -> KeyId {
    let mac = hmac::sign(&hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes()), KEY_ID_LABEL);
    let mut id = [0u8; KEY_ID_LEN];
    id.copy_from_slice(&mac.as_ref()[..KEY_ID_LEN]);
    KeyId(id)
}

/// A key file, read and checked, or newly made. Holds nothing secret: the
/// records key in it is wrapped.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KeyFile {
    kdf: KdfParams,
    salt: [u8; SALT_LEN],
    nonce: [u8; NONCE_LEN],
    wrapped: [u8; WRAPPED_LEN],
    key_id: KeyId,
}

/// The JSON object, field for field.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Stored {
    format: u32,
    kdf: String,
    m: u32,
    t: u32,
    p: u32,
    salt: String,
    nonce: String,
    wrapped: String,
    #[serde(rename = "keyId")]
    key_id: String,
}

fn damaged(reason: &'static str) -> Error {
    Error::Damaged { reason }
}

impl KeyFile {
    /// Wraps `key` under `password`, with a new random salt and nonce.
    /// Refuses a password that does not meet the rule.
    pub fn create(key: &RecordsKey, password: &str) -> Result<KeyFile> {
        check_password(password).map_err(Error::Password)?;
        let mut salt = [0u8; SALT_LEN];
        let mut nonce = [0u8; NONCE_LEN];
        random(&mut salt)?;
        random(&mut nonce)?;
        let kdf = KdfParams::WRITTEN;
        let key_id = key_id_of(key);
        let wrapping = wrapping_key(password, &salt, kdf)?;
        let ad = additional_data(kdf, &salt, &key_id);

        let mut wrapped = Zeroizing::new([0u8; WRAPPED_LEN]);
        wrapped[..KEY_LEN].copy_from_slice(key.as_bytes());
        let tag: Tag = aead_key(&wrapping)?
            .seal_in_place_separate_tag(Nonce::assume_unique_for_key(nonce), Aad::from(&ad), &mut wrapped[..KEY_LEN])
            .map_err(|_| Error::Internal { what: "the key could not be wrapped" })?;
        wrapped[KEY_LEN..].copy_from_slice(tag.as_ref());
        Ok(KeyFile { kdf, salt, nonce, wrapped: *wrapped, key_id })
    }

    /// Unlocks the records key with the password.
    pub fn unlock(&self, password: &str) -> Result<RecordsKey> {
        let wrapping = wrapping_key(password, &self.salt, self.kdf)?;
        let ad = additional_data(self.kdf, &self.salt, &self.key_id);
        let mut buffer = Zeroizing::new(self.wrapped);
        let plain = aead_key(&wrapping)?
            .open_in_place(Nonce::assume_unique_for_key(self.nonce), Aad::from(&ad), &mut buffer[..])
            .map_err(|_| Error::WrongPasswordOrDamaged)?;
        let mut key = RecordsKey::zeroed();
        key.0.copy_from_slice(plain);
        // Only someone who made a file by hand could get here with a key ID
        // that does not match; the key would not open these records.
        if key_id_of(&key) != self.key_id {
            return Err(damaged("its key ID does not match its key"));
        }
        Ok(key)
    }

    /// Re-wraps the same records key under a new password, with a new salt
    /// and nonce. The records are not touched. Write the result with
    /// [`crate::write`].
    pub fn change_password(&self, old_password: &str, new_password: &str) -> Result<KeyFile> {
        check_password(new_password).map_err(Error::Password)?;
        let key = self.unlock(old_password)?;
        KeyFile::create(&key, new_password)
    }

    /// The records key from a recovery key a person typed, once it is shown
    /// to belong to this key file by its key ID.
    pub fn recover(&self, typed: &str) -> Result<RecordsKey> {
        let key = RecordsKey::from_recovery_key(typed)?;
        if key_id_of(&key) != self.key_id {
            return Err(Error::RecoveryKeyNotForThisFile);
        }
        Ok(key)
    }

    /// The forgotten-password route: a new key file for the same records
    /// key, from the recovery key and a new password.
    pub fn reset_password(&self, typed_recovery_key: &str, new_password: &str) -> Result<KeyFile> {
        check_password(new_password).map_err(Error::Password)?;
        let key = self.recover(typed_recovery_key)?;
        KeyFile::create(&key, new_password)
    }

    /// The key ID of the records key this file holds.
    pub fn key_id(&self) -> KeyId {
        self.key_id
    }

    /// The Argon2id settings it was made with.
    pub fn kdf(&self) -> KdfParams {
        self.kdf
    }

    /// The file's bytes: pretty-printed JSON with a final new line.
    pub fn to_bytes(&self) -> Vec<u8> {
        let stored = Stored {
            format: FORMAT,
            kdf: KDF_NAME.to_string(),
            m: self.kdf.m,
            t: self.kdf.t,
            p: self.kdf.p,
            salt: encode_hex(&self.salt),
            nonce: encode_hex(&self.nonce),
            wrapped: encode_hex(&self.wrapped),
            key_id: self.key_id.to_string(),
        };
        let mut bytes = serde_json::to_vec_pretty(&stored).expect("a key file always turns into JSON");
        bytes.push(b'\n');
        bytes
    }

    /// Reads a key file's bytes, strictly. Does no slow work: a file that
    /// asks for settings outside [`KdfParams::accepted`] is refused here.
    pub fn from_bytes(bytes: &[u8]) -> Result<KeyFile> {
        if bytes.len() > MAX_FILE_BYTES {
            return Err(damaged("it is far too large"));
        }
        if bytes.iter().all(u8::is_ascii_whitespace) {
            return Err(damaged("it is empty"));
        }
        // A byte-order mark, as some editors add, changes nothing bound into the tag.
        let bytes = bytes.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(bytes);

        // The format first, so a newer file is reported as newer whatever else it holds.
        let value: serde_json::Value =
            serde_json::from_slice(bytes).map_err(|_| damaged("it is not a key file PIToolkit can read"))?;
        let object = value.as_object().ok_or_else(|| damaged("it is not a key file PIToolkit can read"))?;
        match object.get("format").map(serde_json::Value::as_u64) {
            None => return Err(damaged("its format is missing")),
            Some(None) => return Err(damaged("its format is not a number PIToolkit knows")),
            Some(Some(n)) if n > u64::from(FORMAT) => return Err(Error::Newer { format: n }),
            Some(Some(n)) if n != u64::from(FORMAT) => return Err(damaged("its format is not a number PIToolkit knows")),
            Some(Some(_)) => {}
        }

        // Then field for field, from the bytes again, so a repeated field is refused too.
        let stored: Stored = serde_json::from_slice(bytes).map_err(|_| damaged("a part of it is missing or not as expected"))?;
        if stored.kdf != KDF_NAME {
            return Err(damaged("it uses a way of checking passwords PIToolkit does not know"));
        }
        let kdf = KdfParams { m: stored.m, t: stored.t, p: stored.p };
        if !kdf.accepted() {
            return Err(damaged("its password settings are outside what PIToolkit accepts"));
        }
        let mut salt = [0u8; SALT_LEN];
        let mut nonce = [0u8; NONCE_LEN];
        let mut wrapped = [0u8; WRAPPED_LEN];
        decode_hex(stored.salt.as_bytes(), &mut salt, false).ok_or_else(|| damaged("its salt is not as expected"))?;
        decode_hex(stored.nonce.as_bytes(), &mut nonce, false).ok_or_else(|| damaged("its nonce is not as expected"))?;
        decode_hex(stored.wrapped.as_bytes(), &mut wrapped, false)
            .ok_or_else(|| damaged("its wrapped key is not as expected"))?;
        let key_id = KeyId::parse(&stored.key_id).ok_or_else(|| damaged("its key ID is not as expected"))?;
        Ok(KeyFile { kdf, salt, nonce, wrapped, key_id })
    }
}

/// The 68 bytes of additional data. See the crate's documentation.
pub(crate) fn additional_data(kdf: KdfParams, salt: &[u8; SALT_LEN], key_id: &KeyId) -> [u8; AD_LEN] {
    let mut ad = Vec::with_capacity(AD_LEN);
    ad.extend_from_slice(AD_LABEL);
    ad.extend_from_slice(&FORMAT.to_be_bytes());
    ad.push(KDF_NAME.len() as u8);
    ad.extend_from_slice(KDF_NAME.as_bytes());
    ad.extend_from_slice(&kdf.m.to_be_bytes());
    ad.extend_from_slice(&kdf.t.to_be_bytes());
    ad.extend_from_slice(&kdf.p.to_be_bytes());
    ad.extend_from_slice(salt);
    ad.extend_from_slice(&key_id.0);
    ad.try_into().expect("the additional data is 68 bytes")
}

/// Argon2id of the password: the key that wraps the records key.
fn wrapping_key(password: &str, salt: &[u8; SALT_LEN], kdf: KdfParams) -> Result<Zeroizing<[u8; KEY_LEN]>> {
    if !kdf.accepted() {
        return Err(damaged("its password settings are outside what PIToolkit accepts"));
    }
    argon2id(password.as_bytes(), salt, kdf, &[], &[])
}

/// Argon2id version 0x13 with a 32-byte output, its memory wiped afterwards.
pub(crate) fn argon2id(
    password: &[u8],
    salt: &[u8],
    kdf: KdfParams,
    secret: &[u8],
    data: &[u8],
) -> Result<Zeroizing<[u8; KEY_LEN]>> {
    let bad = |_| Error::Internal { what: "the password could not be processed" };
    let mut builder = argon2::ParamsBuilder::new();
    builder.m_cost(kdf.m).t_cost(kdf.t).p_cost(kdf.p).output_len(KEY_LEN);
    if !data.is_empty() {
        builder.data(argon2::AssociatedData::new(data).map_err(bad)?);
    }
    let params: Params = builder.build().map_err(bad)?;
    let argon = if secret.is_empty() {
        Argon2::new(Algorithm::Argon2id, Version::V0x13, params.clone())
    } else {
        Argon2::new_with_secret(secret, Algorithm::Argon2id, Version::V0x13, params.clone()).map_err(bad)?
    };
    let mut memory = vec![Block::default(); params.block_count()];
    let mut out = Zeroizing::new([0u8; KEY_LEN]);
    let result = argon.hash_password_into_with_memory(password, salt, &mut out[..], &mut memory[..]);
    memory.iter_mut().for_each(Zeroize::zeroize);
    result.map_err(bad)?;
    Ok(out)
}

fn aead_key(wrapping: &[u8; KEY_LEN]) -> Result<LessSafeKey> {
    UnboundKey::new(&AES_256_GCM, wrapping)
        .map(LessSafeKey::new)
        .map_err(|_| Error::Internal { what: "the wrapping key was refused" })
}

pub(crate) fn encode_hex(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut text = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        text.push(DIGITS[usize::from(b >> 4)] as char);
        text.push(DIGITS[usize::from(b & 15)] as char);
    }
    text
}

/// Decodes exactly `out.len() * 2` hex digits, lower case only (or upper case
/// only when `upper`). Returns `None` for anything else.
pub(crate) fn decode_hex(digits: &[u8], out: &mut [u8], upper: bool) -> Option<()> {
    if digits.len() != out.len() * 2 {
        return None;
    }
    let value = |d: u8| match d {
        b'0'..=b'9' => Some(d - b'0'),
        b'a'..=b'f' if !upper => Some(d - b'a' + 10),
        b'A'..=b'F' if upper => Some(d - b'A' + 10),
        _ => None,
    };
    for (byte, pair) in out.iter_mut().zip(digits.chunks(2)) {
        *byte = (value(pair[0])? << 4) | value(pair[1])?;
    }
    Some(())
}
