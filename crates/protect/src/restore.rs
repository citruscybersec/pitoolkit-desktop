//! Restoring a protected backup anywhere: onto unprotected records
//! (including a brand-new install), onto records protected by another
//! password, and the protected files PIToolkit keeps itself (records set
//! aside to start again, and protected copies kept when the password was
//! turned off or by a restore).
//!
//! A protected backup is opened with its own password, through the key file
//! saved beside it (`<backup>.db.key`), or with its recovery key when that
//! file is missing or the password is forgotten. The answer is checked
//! against the backup itself before anything is copied, and a wrong answer
//! changes nothing.
//!
//! What the install ends up with:
//!
//! - **Onto unprotected records**, the install becomes protected with the
//!   backup's key: the backup's key file (or, with the recovery key, a new
//!   key file for a password the PI chooses) becomes the install's key file,
//!   and the next start asks for that password. The steps are those of
//!   turning the password on: the backup's copy is staged, the switch note
//!   is written, the key file is written as `.new` and renamed into place.
//!   A stop before the rename is undone at the next start (and a one-time
//!   notice says the backup was not restored); after it, the password
//!   finishes the restore, keeping the records it replaces as any restore does.
//! - **Onto protected records**, the install keeps its own password: the
//!   backup is copied, checked, and exported into the records' key while it
//!   is staged, so the records are never unprotected on disk. Then it is
//!   restored like any backup at the next start.

use std::fs;
use std::path::{Path, PathBuf};

use dbfiles::{DatabaseInfo, Schema};
use log::{info, warn};
use serde::Serialize;

use crate::{
    cancel_waiting, companion_of, copy_left_behind, go_on, key_path, live, looks_encrypted, missing_here, not_plain,
    note_is, password_evidence, records_key, remove_note, switch_copy_waiting, write_note, Done, Hook, KeyFileState, Point,
    Problem, RecordsKey, Refused, Switched, CANNOT_TELL_WHILE_MISSING, COPY_WAITING_WHILE_MISSING, NEW_PASSWORD_LINE,
    OTHER_PASSWORD_WHILE_MISSING,
};

/// What `check_backup` and `stage_restore` answer for a backup that needs
/// its own password: the screens ask for it first (`backup_needs_key`).
/// For a backup with a key file beside it, which only a protected backup has.
pub const OPENS_WITH_ITS_OWN_KEY: &str =
    "This backup is protected. Choose it again and type the password it was made with, or its recovery key. Nothing was changed.";

/// The same for a file with no key file beside it that cannot be read as
/// it is: it may be a protected backup, or a damaged file, or not a
/// backup at all. Only what is known is said.
pub const NOT_READABLE_AS_IT_IS: &str =
    "This file cannot be read as a PIToolkit backup. If it was made with a password, choose it again and type its recovery key. Nothing was changed.";

/// The refusal for a backup that needs its own key, by the state of the key file beside it.
pub(crate) fn needs_its_own_key(key_file: KeyFileState) -> &'static str {
    match key_file {
        KeyFileState::Missing => NOT_READABLE_AS_IT_IS,
        _ => OPENS_WITH_ITS_OWN_KEY,
    }
}

/// Whether restoring a backup needs its own password or recovery key.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "needs", rename_all = "kebab-case")]
pub enum BackupNeeds {
    /// A plain backup, or one the records' own key opens: restored as before.
    Nothing,
    /// A protected backup the key in hand does not open. `key_file` is the
    /// state of the key file beside it: with `ok`, its password opens it;
    /// otherwise only its recovery key does.
    #[serde(rename_all = "camelCase")]
    Key { key_file: KeyFileState },
}

/// The state of the key file beside `source`.
fn companion_state(source: &Path) -> (KeyFileState, Option<keyfile::KeyFile>) {
    match keyfile::read(&companion_of(source)) {
        Ok(file) => (KeyFileState::Ok, Some(file)),
        Err(keyfile::Error::Missing { .. }) => (KeyFileState::Missing, None),
        Err(keyfile::Error::Newer { .. }) => (KeyFileState::Newer, None),
        Err(_) => (KeyFileState::Damaged, None),
    }
}

/// Decides, before anything is copied, whether `source` needs its own
/// password: it does when it is protected and `key` (the records' key, when
/// they are protected and open) does not open it. Only reads.
pub fn backup_needs_key(dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> BackupNeeds {
    if !looks_encrypted(source) {
        return BackupNeeds::Nothing;
    }
    let (key_file, companion) = companion_state(source);
    if let Some(key) = key {
        let ours = keyfile::read(&key_path(dir)).ok().map(|f| f.key_id());
        match (companion.map(|f| f.key_id()), ours) {
            (Some(theirs), Some(ours)) if theirs == ours => return BackupNeeds::Nothing,
            (Some(_), Some(_)) => {}
            // No key file to go by: the key itself is tried on the backup.
            _ if dbfiles::opens_with_key(source, schema, key) => return BackupNeeds::Nothing,
            _ => {}
        }
    }
    BackupNeeds::Key { key_file }
}

/// The answer the PI typed for a protected backup.
pub enum BackupAnswer<'a> {
    /// The password the backup was made with; its key file opens it.
    Password(&'a str),
    /// The backup's recovery key. Onto unprotected records the install
    /// becomes protected, so a new password is chosen with it.
    RecoveryKey { typed: &'a str, new_password: Option<&'a str> },
}

/// A protected backup, opened: its key, and the key file the install takes
/// when the records are not protected. Held by the shell between the check
/// and the restore. The key wipes itself when dropped and never prints.
pub struct BackupKey {
    source: PathBuf,
    key: keyfile::RecordsKey,
    file: Option<keyfile::KeyFile>,
    /// `file` was made for a new password the PI chose with the backup's
    /// recovery key, not the backup's own key file.
    new_password: bool,
}

impl std::fmt::Debug for BackupKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("BackupKey(hidden)")
    }
}

impl BackupKey {
    /// True when this is the key for the backup at `source`, as chosen.
    pub fn is_for(&self, source: &Path) -> bool {
        self.source == source
    }
}

/// Opens a protected backup with the PI's answer and checks it, without
/// changing anything: the backup is only read, and its check copy removed.
/// `onto_protected`: the records on this PC are protected (then no new
/// password is needed with the recovery key). Returns the key to hold and
/// what the backup holds.
pub fn open_backup(
    dir: &Path,
    source: &Path,
    schema: &Schema,
    answer: BackupAnswer,
    onto_protected: bool,
) -> Done<(BackupKey, DatabaseInfo)> {
    let (key, companion, new_password) = match answer {
        BackupAnswer::Password(password) => {
            let file = match keyfile::read(&companion_of(source)) {
                Ok(file) => file,
                Err(e @ keyfile::Error::Newer { .. }) => return Err(Refused::Failed(e.to_string())),
                // No key file to check a password against: the screens offer the recovery key.
                Err(_) => return Err(Refused::Problem(Problem::WrongPassword)),
            };
            match file.unlock(password) {
                Ok(key) => (key, Some(file), None),
                Err(keyfile::Error::WrongPasswordOrDamaged) => {
                    info!("A wrong password for a protected backup was refused.");
                    return Err(Refused::Problem(Problem::WrongPassword));
                }
                Err(e) => return Err(Refused::Failed(e.to_string())),
            }
        }
        BackupAnswer::RecoveryKey { typed, new_password } => match keyfile::RecordsKey::from_recovery_key(typed) {
            Ok(key) => (key, None, new_password),
            Err(keyfile::Error::RecoveryKey(_)) => return Err(Refused::Problem(Problem::NotARecoveryKey)),
            Err(e) => return Err(Refused::Failed(e.to_string())),
        },
    };
    let needs_password = !onto_protected && companion.is_none();
    if needs_password && keyfile::check_password(new_password.unwrap_or("")).is_err() {
        return Err(Refused::Problem(Problem::PasswordTooShort));
    }
    // The backup itself must open with the key, whatever its key file says.
    if !dbfiles::opens_with_key(source, schema, &records_key(&key)) {
        info!("A key that does not open the chosen backup was refused.");
        return Err(Refused::Problem(Problem::NotForThisBackup));
    }
    let info = dbfiles::check_backup(dir, source, schema, Some(&records_key(&key)))?;
    let new = !onto_protected && companion.is_none();
    let file = match (onto_protected, companion) {
        (true, _) => None,
        (false, Some(file)) => Some(file),
        (false, None) => Some(
            keyfile::KeyFile::create(&key, new_password.unwrap_or("")).map_err(|e| Refused::Failed(e.to_string()))?,
        ),
    };
    info!("A protected backup was opened with its own key and checked.");
    Ok((BackupKey { source: source.to_path_buf(), key, file, new_password: new }, info))
}

/// Stages a protected backup opened by `open_backup`, to be put in place at
/// the next start. `records_key`: the records' key, when they are protected
/// and open. On failure everything is undone and the message says so; if a
/// copy could not be removed, it says that instead, and the caller keeps
/// writes held.
pub fn stage_backup(dir: &Path, schema: &Schema, backup: &BackupKey, records_key: Option<&RecordsKey>) -> Result<DatabaseInfo, String> {
    stage_backup_with(dir, schema, backup, records_key, &mut go_on)
}

pub(crate) fn stage_backup_with(
    dir: &Path,
    schema: &Schema,
    backup: &BackupKey,
    records_key: Option<&RecordsKey>,
    hook: Hook,
) -> Result<DatabaseInfo, String> {
    let theirs = crate::records_key(&backup.key);
    let source = backup.source.as_path();
    let undo = |dir: &Path, e: String, hook: Hook| -> String {
        let _ = fs::remove_file(key_path(dir));
        let _ = fs::remove_file(keyfile::new_path(&key_path(dir)));
        let cancelled = cancel_waiting(dir, hook);
        remove_note(dir);
        warn!("Restoring a protected backup could not be made ready; it was undone.");
        match cancelled {
            Ok(()) => format!("The backup could not be made ready to restore ({e}). Nothing was changed: your records are as they were."),
            Err(c) => format!(
                "The backup could not be made ready to restore ({e}). Your records are as they were. {c} {} Close PIToolkit and open it again before you carry on.",
                copy_left_behind()
            ),
        }
    };
    if let Some(ours) = records_key {
        // Into the records' own key while it is staged.
        let info = if theirs.same_as(ours) {
            dbfiles::stage_restore(dir, source, schema, Some(ours))?
        } else {
            dbfiles::stage_restore_converted(dir, source, Some(&theirs), schema, Some(ours))?
        };
        if let Err(e) = hook(Point::RestoreStaged) {
            return Err(match cancel_waiting(dir, &mut go_on) {
                Ok(()) => format!("The backup could not be made ready to restore ({e}). Nothing was changed: your records are as they were."),
                Err(c) => format!(
                    "The backup could not be made ready to restore ({e}). Your records are as they were. {c} {} Close PIToolkit and open it again before you carry on.",
                    copy_left_behind()
                ),
            });
        }
        info!("A protected backup is ready to restore, in the records' own key.");
        return Ok(info);
    }

    let key = key_path(dir);
    if key.exists() && note_is(dir, Switched::RestoreProtected) && dbfiles::restore_pending(dir) {
        return Err("A protected backup is already waiting to be restored. Close PIToolkit and open it again to finish that restore, or cancel it in Settings first. Nothing was changed.".into());
    }
    if missing_here(dir) {
        // The protected records are not in their place (the one rule). Only
        // a backup made with the same key is restored, as it is: the key
        // file here opens it, and stays. Nothing else is made or replaced.
        if switch_copy_waiting(dir) {
            return Err(COPY_WAITING_WHILE_MISSING.into());
        }
        match keyfile::read(&key) {
            Ok(file) if file.key_id() == backup.key.key_id() => {}
            Ok(_) => return Err(OTHER_PASSWORD_WHILE_MISSING.into()),
            Err(_) => return Err(CANNOT_TELL_WHILE_MISSING.into()),
        }
        let info = dbfiles::stage_restore(dir, source, schema, Some(&theirs))?;
        info!("A protected backup made with the records' own key is ready to restore in place of the missing records.");
        return Ok(info);
    }
    if key.exists() || (not_plain(&live(dir)) && password_evidence(dir)) {
        return Err("Your records are protected by a password, but they are not open. Close PIToolkit and open it again, then try again. Nothing was changed.".into());
    }
    // Records that are damaged (not plain, with nothing to say a password was
    // ever set) are replaced as any unprotected records are, and kept.
    let Some(file) = backup.file.as_ref() else {
        return Err("The backup's key could not be used. Choose the backup again. Nothing was changed.".into());
    };
    let info = dbfiles::stage_restore(dir, source, schema, Some(&theirs))?;
    let steps = (|| -> Result<(), String> {
        hook(Point::RestoreStaged).map_err(|e| e.to_string())?;
        // The note says which password the restart asks for: the backup's
        // own, or the new one chosen with its recovery key.
        let line = backup.new_password.then_some(NEW_PASSWORD_LINE);
        write_note(dir, Switched::RestoreProtected, line).map_err(|e| format!("PIToolkit could not write in its own folder ({e})"))?;
        hook(Point::RestoreNoted).map_err(|e| e.to_string())?;
        keyfile::write_new(&key, file).map_err(|e| e.to_string())?;
        hook(Point::RestoreKeyWritten).map_err(|e| e.to_string())?;
        keyfile::commit_new(&key).map_err(|e| e.to_string())?;
        hook(Point::RestoreKeyCommitted).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = steps {
        return Err(undo(dir, e, hook));
    }
    info!("A protected backup is ready to restore; the records will be protected by its password.");
    Ok(info)
}
