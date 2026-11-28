//! The key that unlocks encrypted records: a trial, behind the `encryption`
//! feature, which is off by default.
//!
//! With the feature on, SQLite is built as SQLCipher (by `libsqlite3-sys`),
//! and a database opened with a key is encrypted page by page in SQLCipher 4's
//! standard format: AES-256 in CBC mode, an HMAC-SHA512 on every page, and a
//! random salt in the first 16 bytes of the file. The key is given as a raw
//! 256-bit key, so SQLCipher's own password stretching is not used: the key
//! is expected to be random, unwrapped elsewhere by the app.
//!
//! Without the feature, no key can exist: the type has no values, so every
//! `Option<&RecordsKey>` in this crate is `None` and the code behaves exactly
//! as it did before the type was added.

/// A 256-bit records key. Its bytes are wiped when it is dropped, and it is
/// never printed: `{:?}` shows only that it is hidden.
#[cfg(feature = "encryption")]
pub struct RecordsKey(zeroize::Zeroizing<[u8; 32]>);

#[cfg(not(feature = "encryption"))]
pub enum RecordsKey {}

impl std::fmt::Debug for RecordsKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecordsKey(hidden)")
    }
}

#[cfg(feature = "encryption")]
impl RecordsKey {
    /// A key from 32 bytes the caller already holds (unwrapped from the
    /// password or the recovery key).
    pub fn from_bytes(bytes: [u8; 32]) -> Self {
        RecordsKey(zeroize::Zeroizing::new(bytes))
    }

    /// The fixed key of the trial build and of the tests. It is printed here,
    /// in a public repository, so it protects nothing: a file encrypted with
    /// it is as readable as a plain one to anyone who has this source. It
    /// exists only to show that the app can open an encrypted file at all.
    pub fn fixed_test_key() -> Self {
        Self::from_bytes(*b"PIToolkit test key, not secret!!")
    }

    /// The value for `PRAGMA key`: SQLCipher's raw-key form, `"x'<64 hex digits>'"`.
    pub(crate) fn pragma_value(&self) -> KeyText {
        let mut text = String::with_capacity(70);
        text.push_str("\"x'");
        for byte in self.0.iter() {
            text.push(char::from(b"0123456789ABCDEF"[usize::from(byte >> 4)]));
            text.push(char::from(b"0123456789ABCDEF"[usize::from(byte & 0x0f)]));
        }
        text.push_str("'\"");
        KeyText(text)
    }
}

#[cfg(not(feature = "encryption"))]
impl RecordsKey {
    pub(crate) fn pragma_value(&self) -> KeyText {
        match *self {}
    }
}

/// The key as `PRAGMA key` text, wiped when dropped. It can be moved to the
/// thread that runs the SQLite work, which a borrowed key cannot.
pub(crate) struct KeyText(String);

impl KeyText {
    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }
}

impl Drop for KeyText {
    fn drop(&mut self) {
        #[cfg(feature = "encryption")]
        zeroize::Zeroize::zeroize(&mut self.0);
    }
}

impl std::fmt::Debug for KeyText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("KeyText(hidden)")
    }
}
