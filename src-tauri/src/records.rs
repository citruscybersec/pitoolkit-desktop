//! Whether the records need a key, and opening them with one.
//!
//! Plain records (every install today) are opened by the SQL plugin when the
//! screens ask for them, exactly as before encryption existed: nothing here
//! takes part. Only encrypted records are opened by the shell: the plugin
//! cannot be given a key, so `open_with_key` opens the connection pool with
//! the key on every connection, applies the same migrations the plugin
//! would, and puts the pool where the plugin keeps its own, under the same
//! name. The plugin's `select` and `execute` then use it unchanged.
//!
//! The state is decided from what is on disk when the app starts
//! (`RecordsLock::from_disk`). Nothing can make an encrypted records file
//! yet, so outside tests the app is always `NoKeyNeeded`.

use std::path::Path;
use std::sync::Mutex;

use dbfiles::{DatabaseStatus, RecordsKey, RestoreOutcome};
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::{data_folder, migrations, schema, RestoreReport, DATABASE};

/// The key file kept beside encrypted records (the wrapped records key).
/// Only whether it is there matters here; it is read elsewhere.
pub const KEY_FILE: &str = "pitoolkit-key.json";

/// Whether the records need a key.
#[derive(Debug)]
pub enum RecordsLock {
    /// Plain records, or none yet: the SQL plugin opens them as it always has.
    NoKeyNeeded,
    /// Encrypted records, not opened yet: they need their key (`open_with_key`).
    Locked,
    /// Encrypted records, opened by the shell with this key, which is kept
    /// for the checks and copies that read the records file.
    Unlocked(RecordsKey),
}

impl RecordsLock {
    /// From what is in the data folder: `Locked` when a key file is there
    /// and the records (or a restore waiting to be put in place) do not
    /// start like plain SQLite. Anything else is `NoKeyNeeded`, so a damaged
    /// plain file with no key file is reported as damaged, as before.
    pub fn from_disk(folder: &Path) -> Self {
        if folder.join(KEY_FILE).is_file() && dbfiles::records_encrypted_on_disk(folder) {
            RecordsLock::Locked
        } else {
            RecordsLock::NoKeyNeeded
        }
    }

    pub fn key(&self) -> Option<&RecordsKey> {
        match self {
            RecordsLock::Unlocked(key) => Some(key),
            _ => None,
        }
    }

    pub fn is_locked(&self) -> bool {
        matches!(self, RecordsLock::Locked)
    }
}

/// The app's `RecordsLock`, managed from the first start-up step on.
pub struct Records(pub Mutex<RecordsLock>);

impl Records {
    /// A copy of the key, when the records are unlocked.
    pub fn key(&self) -> Option<RecordsKey> {
        self.0.lock().ok().and_then(|lock| lock.key().map(RecordsKey::duplicate))
    }

    pub fn is_locked(&self) -> bool {
        self.0.lock().map(|lock| lock.is_locked()).unwrap_or(true)
    }
}

/// The records' key, when the shell holds one.
pub fn current_key(app: &AppHandle) -> Option<RecordsKey> {
    app.try_state::<Records>().and_then(|records| records.key())
}

/// Opens encrypted records with `key`, for the unlock step to call once it
/// has the key, before the screens open the database. In order:
///
/// 1. The keyed start-up check. A wrong key, or damaged records, is refused
///    here and nothing is changed. A log left beside the records (a closed
///    pool often leaves one) is finished with the key.
/// 2. A restore that was waiting at start-up (it could not be checked
///    without the key) is applied now, and checked again.
/// 3. The pool is opened, migrated and handed to the SQL plugin.
///
/// If the restore just applied left plain records, the state becomes
/// `NoKeyNeeded` and the plugin opens them as usual.
#[allow(dead_code)] // Called by the unlock step, which is not built yet.
pub async fn open_with_key(app: &AppHandle, key: RecordsKey) -> Result<(), String> {
    let records = app.state::<Records>();
    if !records.is_locked() {
        return Ok(());
    }
    let folder = data_folder(app)?;
    let schema = schema();
    usable(dbfiles::database_status(&folder, &schema, Some(&key)))?;

    let stamp = dbfiles::local_time("%Y%m%d-%H%M%S").unwrap_or_else(|_| "00000000-000000".to_string());
    if let Some(outcome) = dbfiles::apply_pending_restore(&folder, &schema, &stamp, Some(&key)) {
        match &outcome {
            RestoreOutcome::Applied { .. } => log::info!("Restore applied after the records were unlocked."),
            RestoreOutcome::Failed { .. } => log::warn!("Restore failed after the records were unlocked; the records were left as they were."),
        }
        if let Some(report) = app.try_state::<RestoreReport>() {
            if let Ok(mut held) = report.0.lock() {
                *held = Some(outcome);
            }
        }
        usable(dbfiles::database_status(&folder, &schema, Some(&key)))?;
    }

    if !dbfiles::records_encrypted_on_disk(&folder) {
        if let Ok(mut lock) = records.0.lock() {
            *lock = RecordsLock::NoKeyNeeded;
        }
        log::info!("Records are not encrypted after the restore; the SQL plugin opens them.");
        return Ok(());
    }

    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let mut pools = instances.0.write().await;
    if pools.contains_key(DATABASE) {
        return Err("The records are already open. Close PIToolkit and open it again.".into());
    }
    let steps = migrations().into_iter().map(|m| (m.version, m.description, m.sql)).collect();
    let pool = dbfiles::open_records_pool(&folder.join(dbfiles::DATABASE_FILE), &key, steps).await?;
    pools.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
    if let Ok(mut lock) = records.0.lock() {
        *lock = RecordsLock::Unlocked(key);
    }
    log::info!("Encrypted records unlocked and opened.");
    Ok(())
}

/// Refuses a start-up check answer the records cannot be opened with.
fn usable(status: DatabaseStatus) -> Result<(), String> {
    match status {
        DatabaseStatus::Fresh | DatabaseStatus::Current { .. } | DatabaseStatus::Older { .. } => Ok(()),
        DatabaseStatus::Unreadable { .. } => Err(
            "The records could not be opened with this key, or the records file is damaged. Nothing was changed.".into(),
        ),
        DatabaseStatus::Newer { .. } => {
            Err("These records were saved by a newer version of PIToolkit. Install the latest version, then try again.".into())
        }
        DatabaseStatus::Changed { .. } => {
            Err("These records were changed by a different build of PIToolkit, and this version cannot safely open them.".into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Folder(std::path::PathBuf);

    impl Folder {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir().join(format!("pitoolkit-records-{label}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&path);
            std::fs::create_dir_all(&path).unwrap();
            Folder(path)
        }
        fn write(&self, name: &str, bytes: &[u8]) {
            std::fs::write(self.0.join(name), bytes).unwrap();
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// The start of a plain SQLite file, and of an encrypted one (16 bytes of salt, then the rest).
    const PLAIN: &[u8] = b"SQLite format 3\0and the rest of the file";
    const ENCRYPTED: &[u8] = b"\x8a\x13\x5c\xe0\x01\x77\x9b\x42\xd3\x6e\x05\xaa\x10\xfe\x3c\x81 and the rest";

    #[test]
    fn locked_only_when_a_key_file_is_beside_records_that_are_not_plain_sqlite() {
        let none = Folder::new("none");
        assert!(matches!(RecordsLock::from_disk(&none.0), RecordsLock::NoKeyNeeded));

        let plain = Folder::new("plain");
        plain.write(dbfiles::DATABASE_FILE, PLAIN);
        assert!(matches!(RecordsLock::from_disk(&plain.0), RecordsLock::NoKeyNeeded));
        // A key file beside plain records is stale: the records still need no key.
        plain.write(KEY_FILE, b"{}");
        assert!(matches!(RecordsLock::from_disk(&plain.0), RecordsLock::NoKeyNeeded));

        // Not plain SQLite, but no key file: reported as today (not a database PIToolkit can read).
        let damaged = Folder::new("damaged");
        damaged.write(dbfiles::DATABASE_FILE, ENCRYPTED);
        assert!(matches!(RecordsLock::from_disk(&damaged.0), RecordsLock::NoKeyNeeded));

        let encrypted = Folder::new("encrypted");
        encrypted.write(dbfiles::DATABASE_FILE, ENCRYPTED);
        encrypted.write(KEY_FILE, b"{}");
        assert!(RecordsLock::from_disk(&encrypted.0).is_locked());

        // Plain records with an encrypted restore waiting (turning encryption on) need the key too.
        let switching = Folder::new("switching");
        switching.write(dbfiles::DATABASE_FILE, PLAIN);
        switching.write(dbfiles::STAGED_FILE, ENCRYPTED);
        switching.write(KEY_FILE, b"{}");
        assert!(RecordsLock::from_disk(&switching.0).is_locked());
    }

    #[test]
    fn the_held_key_is_never_shown() {
        let lock = RecordsLock::Unlocked(RecordsKey::from_bytes(*b"made-up test key, not a real one"));
        assert_eq!(format!("{lock:?}"), "Unlocked(RecordsKey(hidden))");
        assert!(lock.key().is_some() && !lock.is_locked());
    }
}
