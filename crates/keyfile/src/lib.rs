//! The PIToolkit key file, for records kept encrypted.
//!
//! The records are encrypted with a random 256-bit **records key**. The PI's
//! password does not encrypt the records: it unlocks a wrapped copy of the
//! records key kept in a small **key file**, `pitoolkit-key.json`, beside
//! them. The **recovery key** is the records key itself, written as 64
//! hexadecimal characters in 16 groups of 4. A backup carries a companion key
//! file in the same format.
//!
//! A mistake here locks a PI out of their records for good, so the crate is
//! small and strict: a key file it cannot fully account for is refused, and
//! nothing is ever written over the only good copy.
//!
//! # The key file, format 1
//!
//! One JSON object, UTF-8, written by [`KeyFile::to_bytes`]:
//!
//! ```json
//! {
//!   "format": 1,
//!   "kdf": "argon2id",
//!   "m": 65536,
//!   "t": 3,
//!   "p": 4,
//!   "salt": "<32 lower-case hex characters: 16 random bytes>",
//!   "nonce": "<24 lower-case hex characters: 12 random bytes>",
//!   "wrapped": "<96 lower-case hex characters: 32 bytes of AES-256-GCM output, then its 16-byte tag>",
//!   "keyId": "7F3A-91C2-0D4E-88AB"
//! }
//! ```
//!
//! - **Password to wrapping key:** Argon2id (version 0x13, RFC 9106) of the
//!   password with `salt`, `m` KiB of memory, `t` passes and `p` lanes, no
//!   secret and no associated data, 32 bytes out. Written as 65536, 3, 4:
//!   RFC 9106's second recommended choice.
//! - **Wrapping:** AES-256-GCM of the 32-byte records key under that key,
//!   with `nonce`, and the additional data below. Every wrap uses a new
//!   random salt and nonce, so the wrapping key is new each time too.
//! - **Key ID:** HMAC-SHA256 keyed with the records key, over the 16 bytes
//!   `PIToolkit key id`, cut to its first 8 bytes and written as four groups
//!   of four upper-case hex characters. It lets a key file, a backup's key
//!   file and a printed sheet be matched without revealing anything useful.
//! - **Binary fields** are lower-case hexadecimal, exactly as long as stated.
//!
//! ## Additional data
//!
//! Everything in the file that is not secret is bound into the GCM tag, so
//! changing any of it makes unlocking fail instead of quietly weakening it.
//! The additional data is these 68 bytes, in this order:
//!
//! | Bytes | Holds |
//! |---|---|
//! | 0–18 | `PIToolkit key file` in ASCII, then one zero byte (19 bytes) |
//! | 19–22 | `format`, a 32-bit unsigned integer, big-endian (1) |
//! | 23 | the length of the KDF name, one byte (8) |
//! | 24–31 | the KDF name in ASCII, `argon2id` |
//! | 32–35 | `m`, 32-bit unsigned, big-endian |
//! | 36–39 | `t`, 32-bit unsigned, big-endian |
//! | 40–43 | `p`, 32-bit unsigned, big-endian |
//! | 44–59 | `salt`, the 16 bytes |
//! | 60–67 | `keyId`, the 8 bytes |
//!
//! ## Reading is strict
//!
//! - A `format` above 1 is [`Error::Newer`]: made by a newer version of
//!   PIToolkit. Nothing here ever changes such a file.
//! - A file over [`MAX_FILE_BYTES`], not JSON, with a field missing,
//!   repeated, unknown, of the wrong type or the wrong length, or KDF
//!   settings outside [`KdfParams::accepted`], is [`Error::Damaged`]. All of
//!   this is decided before any slow work is done.
//! - AES-GCM cannot tell a wrong password from a changed `wrapped`, so both
//!   are [`Error::WrongPasswordOrDamaged`].
//!
//! # Passwords
//!
//! A password is used exactly as typed: its UTF-8 bytes, with no Unicode
//! normalising and no trimming of spaces. The same characters typed in a way
//! that produces different code points (an accented letter typed as one
//! character on one keyboard and as a letter plus an accent on another)
//! make a different password. The recovery key is the way back from that.
//! The only rule ([`check_password`]) is a length of at least
//! [`MIN_PASSWORD_CHARS`] characters, counted as Unicode scalar values.
//!
//! # Secrets
//!
//! [`RecordsKey`] wipes itself when dropped, cannot be cloned and never
//! prints. Working copies (the wrapping key, Argon2's memory, the recovery
//! text) are wiped too. No function logs, and no error carries a secret or a
//! path: at most a file name.

mod file;
mod format;
mod recovery;

use std::fmt;
use std::io;

use ring::rand::{SecureRandom, SystemRandom};
use zeroize::{Zeroize, Zeroizing};

pub use file::{commit_new, new_path, read, tidy, write, write_new, Tidied};
pub use format::{KdfParams, KeyFile, KeyId, FORMAT, MAX_FILE_BYTES};
pub use recovery::RecoveryKeyProblem;

/// The key file's name beside the records.
pub const KEY_FILE: &str = "pitoolkit-key.json";

/// The fewest characters a password may have.
pub const MIN_PASSWORD_CHARS: usize = 10;

/// The records key. It wipes itself when dropped, and never prints.
///
/// Not `Clone`: there is one copy in memory, held by whoever unlocked it,
/// and it is lent out with [`RecordsKey::as_bytes`].
pub struct RecordsKey(Box<[u8; 32]>);

impl RecordsKey {
    /// A new records key from the operating system's random numbers.
    pub fn generate() -> Result<RecordsKey> {
        let mut key = RecordsKey::zeroed();
        random(&mut key.0[..])?;
        Ok(key)
    }

    /// The recovery key as a person typed it, without checking it against a
    /// key file (for when the key file is lost). Prefer
    /// [`KeyFile::recover`], which also checks that it belongs.
    pub fn from_recovery_key(typed: &str) -> Result<RecordsKey> {
        let mut key = RecordsKey::zeroed();
        recovery::parse_into(typed, &mut key.0).map_err(Error::RecoveryKey)?;
        Ok(key)
    }

    /// The 32 bytes, to hand to the database engine as its raw key.
    pub fn as_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    /// The key ID: matches this key to its key files and printed sheet.
    pub fn key_id(&self) -> KeyId {
        format::key_id_of(self)
    }

    /// The recovery key as shown to the PI: 16 groups of 4 upper-case
    /// hexadecimal characters, separated by single spaces.
    pub fn recovery_groups(&self) -> Zeroizing<String> {
        recovery::groups(self)
    }

    /// The text of the printed recovery sheet. `made` is the date it was
    /// made, `YYYY-MM-DD`, as the app formats it.
    pub fn recovery_sheet(&self, made: &str) -> Zeroizing<String> {
        recovery::sheet(self, made)
    }

    /// True when `typed` is the last two groups of the recovery key (the
    /// check that the PI has written it down). Spaces, dashes, lower case
    /// and the look-alikes accepted by [`RecordsKey::from_recovery_key`] are
    /// tolerated.
    pub fn confirms_last_two_groups(&self, typed: &str) -> bool {
        recovery::confirms_last_two_groups(self, typed)
    }

    fn zeroed() -> RecordsKey {
        RecordsKey(Box::new([0u8; 32]))
    }
}

impl Drop for RecordsKey {
    fn drop(&mut self) {
        self.0.zeroize();
    }
}

impl fmt::Debug for RecordsKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("RecordsKey(hidden)")
    }
}

/// Makes a new records key and a key file that unlocks it with `password`.
pub fn new_key_and_file(password: &str) -> Result<(RecordsKey, KeyFile)> {
    check_password(password).map_err(Error::Password)?;
    let key = RecordsKey::generate()?;
    let file = KeyFile::create(&key, password)?;
    Ok((key, file))
}

/// Why a new password cannot be used.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PasswordProblem {
    /// Fewer than [`MIN_PASSWORD_CHARS`] characters; `chars` is how many it has.
    TooShort { chars: usize },
}

impl fmt::Display for PasswordProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PasswordProblem::TooShort { chars } => write!(
                f,
                "The password must be at least {MIN_PASSWORD_CHARS} characters long. This one has {chars}."
            ),
        }
    }
}

/// Checks a new password against the rule: at least [`MIN_PASSWORD_CHARS`]
/// characters. Nothing else. Unlocking never applies the rule, so a later
/// change to it cannot lock anyone out.
pub fn check_password(password: &str) -> std::result::Result<(), PasswordProblem> {
    let chars = password.chars().count();
    if chars < MIN_PASSWORD_CHARS {
        Err(PasswordProblem::TooShort { chars })
    } else {
        Ok(())
    }
}

/// What went wrong. No variant holds a secret or a path, at most a file
/// name, and `Display` gives a message a screen can show.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// There is no key file where one was expected.
    Missing { file: String },
    /// Made by a newer version of PIToolkit (`format` above 1).
    Newer { format: u64 },
    /// Not a key file this version can use. `reason` is fixed text.
    Damaged { reason: &'static str },
    /// The password is wrong, or the wrapped key in the file was changed.
    /// AES-GCM cannot tell these apart.
    WrongPasswordOrDamaged,
    /// A new password does not meet the rule.
    Password(PasswordProblem),
    /// A typed recovery key could not be read.
    RecoveryKey(RecoveryKeyProblem),
    /// A readable recovery key, but not the one for this key file.
    RecoveryKeyNotForThisFile,
    /// A file could not be read or written. `file` is a file name only;
    /// `detail` is the operating system's message.
    Io { action: &'static str, file: String, kind: io::ErrorKind, detail: String },
    /// The operating system gave no random numbers, or the cryptography
    /// refused its input. `what` is fixed text.
    Internal { what: &'static str },
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Missing { file } => write!(f, "The key file \"{file}\" is not there."),
            Error::Newer { .. } => f.write_str(
                "This key file was made by a newer version of PIToolkit. Update PIToolkit, then try again. The file was not changed.",
            ),
            Error::Damaged { reason } => write!(
                f,
                "The key file is damaged ({reason}), so it cannot be used. Use your recovery key instead."
            ),
            Error::WrongPasswordOrDamaged => f.write_str(
                "That password does not unlock this key file. Check it and try again. If it is right, the key file is damaged: use your recovery key instead.",
            ),
            Error::Password(problem) => problem.fmt(f),
            Error::RecoveryKey(problem) => problem.fmt(f),
            Error::RecoveryKeyNotForThisFile => f.write_str(
                "That recovery key does not belong to these records. Check each group against the printed sheet and try again.",
            ),
            Error::Io { action, file, detail, .. } => write!(f, "The key file \"{file}\" could not be {action} ({detail})."),
            Error::Internal { what } => write!(f, "The key could not be handled because of an internal error ({what})."),
        }
    }
}

impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

fn random(out: &mut [u8]) -> Result<()> {
    SystemRandom::new().fill(out).map_err(|_| Error::Internal { what: "no random numbers" })
}

#[cfg(test)]
mod tests;
