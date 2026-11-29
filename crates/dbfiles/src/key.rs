//! The key that unlocks encrypted records.
//!
//! SQLite is built as SQLCipher 4 (by `libsqlite3-sys`, with OpenSSL), and a
//! database opened with a key is encrypted page by page in SQLCipher 4's
//! standard format, with its stock settings: AES-256 in CBC mode, an
//! HMAC-SHA512 on every page, and a random salt in the first 16 bytes of the
//! file. The key is given as a raw 256-bit key, so SQLCipher's own password
//! stretching is not used: the key is expected to be random, and where it
//! comes from (a password, a recovery key) is not this crate's business.
//!
//! A database opened without a key is plain SQLite, exactly as before.

/// A 256-bit records key. Its bytes are wiped when it is dropped, and it is
/// never printed: `{:?}` shows only that it is hidden.
pub struct RecordsKey(zeroize::Zeroizing<[u8; 32]>);

impl std::fmt::Debug for RecordsKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecordsKey(hidden)")
    }
}

impl RecordsKey {
    /// A key from 32 bytes the caller already holds.
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        RecordsKey(zeroize::Zeroizing::new(bytes))
    }

    /// A key copied straight from bytes someone else holds (the key file's
    /// unwrapped key), with no unwiped copy of its own on the way: the bytes
    /// go into the wiped buffer in place. The caller's copy is the caller's
    /// to wipe.
    pub fn copy_of(bytes: &[u8; 32]) -> Self {
        let mut key = zeroize::Zeroizing::new([0u8; 32]);
        key.copy_from_slice(bytes);
        RecordsKey(key)
    }

    /// True when both are the same key. Compares every byte, whatever differs.
    pub fn same_as(&self, other: &RecordsKey) -> bool {
        self.0.iter().zip(other.0.iter()).fold(0u8, |diff, (a, b)| diff | (a ^ b)) == 0
    }

    /// A copy of the key, wiped when dropped like the original.
    pub fn duplicate(&self) -> Self {
        Self::copy_of(&self.0)
    }

    /// SQLCipher's raw-key form, `x'<64 hex digits>'`. SQLCipher reads a key
    /// in this form as the key itself rather than as a password.
    fn raw_key_text(&self) -> String {
        let mut text = String::with_capacity(67);
        text.push_str("x'");
        for byte in self.0.iter() {
            text.push(char::from(b"0123456789ABCDEF"[usize::from(byte >> 4)]));
            text.push(char::from(b"0123456789ABCDEF"[usize::from(byte & 0x0f)]));
        }
        text.push('\'');
        text
    }

    /// The value for `PRAGMA key = …`: the raw-key form in double quotes.
    pub(crate) fn pragma_value(&self) -> KeyText {
        let raw = KeyText(self.raw_key_text());
        KeyText(format!("\"{}\"", raw.as_str()))
    }

    /// The value to bind to `ATTACH … KEY ?`: the raw-key form, unquoted.
    /// Binding it keeps the key out of the statement's text.
    pub(crate) fn attach_value(&self) -> KeyText {
        KeyText(self.raw_key_text())
    }
}

/// The key as text for SQLCipher, wiped when dropped. It can be moved to the
/// thread that runs the SQLite work, which a borrowed key cannot.
pub(crate) struct KeyText(String);

impl KeyText {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl Drop for KeyText {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.0);
    }
}

impl std::fmt::Debug for KeyText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KeyText(hidden)")
    }
}
