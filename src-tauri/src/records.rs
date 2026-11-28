//! The optional password: whether the records need a key, the key held in
//! memory once they are unlocked, and the shell commands the screens call
//! (`src/lib/lock.ts`). The steps themselves, and their tests, are in the
//! `protect` crate; each command here only fetches what it needs from the
//! app and hands the answer back.
//!
//! Plain records (every install without a password) are opened by the SQL
//! plugin when the screens ask for them, exactly as before: nothing here
//! takes part. Encrypted records are opened by the shell (`open_with_key`):
//! the plugin cannot be given a key, so the shell opens the pool with the
//! key on every connection, applies the same migrations, and puts it where
//! the plugin keeps its own, under the same name.
//!
//! **The key** is held only here, in memory, wiped when dropped. It never
//! crosses to the screens; only the recovery key's groups do, when the PI
//! asks to see them.
//!
//! **Holding writes before a switch.** Turning the password on or off
//! copies the records, and the copy is put in place at the restart, so a
//! write made after the copy would be lost. Before the copy is made, the
//! records are taken away from the SQL plugin and closed. From then until
//! the restart every read and write the screens send is refused by the
//! plugin itself ("not loaded"), and opening the records again is refused
//! by `records_opened_by_shell`. If the switch fails, the records are given
//! back to the plugin as they were.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use dbfiles::RecordsKey;
use protect::{KeyFileState, Lock, LockState, Prepared, Problem, Refused, Reply, Switched};
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::{data_folder, migrations, schema, RestoreReport, DATABASE};

/// What the screens are told while writes are held for a switch.
pub const HELD: &str =
    "PIToolkit is waiting to restart to finish the change to your password, so nothing can be saved now. Close PIToolkit and open it again.";

/// Whether the records need a key.
#[derive(Debug)]
pub enum RecordsLock {
    /// Plain records, or none yet: the SQL plugin opens them as it always has.
    NoKeyNeeded,
    /// Encrypted records, not opened yet: they need their key.
    Locked { key_file: KeyFileState, key_id: Option<String> },
    /// Encrypted records, opened by the shell with this key, which is kept
    /// for the checks and copies that read the records file.
    Unlocked(RecordsKey),
}

impl RecordsLock {
    pub fn from_lock(lock: Lock) -> Self {
        match lock {
            Lock::Off => RecordsLock::NoKeyNeeded,
            Lock::Locked { key_file, key_id } => RecordsLock::Locked { key_file, key_id },
        }
    }

    pub fn key(&self) -> Option<&RecordsKey> {
        match self {
            RecordsLock::Unlocked(key) => Some(key),
            _ => None,
        }
    }

    pub fn is_locked(&self) -> bool {
        matches!(self, RecordsLock::Locked { .. })
    }
}

/// Everything the shell holds about the password, from the first start-up step on.
pub struct Held {
    pub lock: RecordsLock,
    /// A key made by `start_protecting`, waiting for `finish_protecting`.
    pending: Option<Prepared>,
    /// Writes are held: a switch is ready and waits for the restart.
    pub writes_held: bool,
    /// The switch made before this start, once read (`None` inside: none).
    switched: Option<Option<Switched>>,
}

pub struct Records(pub Mutex<Held>);

impl Records {
    pub fn new(lock: RecordsLock) -> Self {
        Records(Mutex::new(Held { lock, pending: None, writes_held: false, switched: None }))
    }

    /// A copy of the key, when the records are unlocked.
    pub fn key(&self) -> Option<RecordsKey> {
        self.0.lock().ok().and_then(|held| held.lock.key().map(RecordsKey::duplicate))
    }

    pub fn is_locked(&self) -> bool {
        self.0.lock().map(|held| held.lock.is_locked()).unwrap_or(true)
    }

    pub fn writes_held(&self) -> bool {
        self.0.lock().map(|held| held.writes_held).unwrap_or(true)
    }
}

/// The records' key, when the shell holds one.
pub fn current_key(app: &AppHandle) -> Option<RecordsKey> {
    app.try_state::<Records>().and_then(|records| records.key())
}

/// Refuses a change to the records file while writes are held for a switch.
pub fn refuse_while_held(app: &AppHandle) -> Result<(), String> {
    match app.try_state::<Records>() {
        Some(records) if records.writes_held() => Err(HELD.into()),
        _ => Ok(()),
    }
}

fn records(app: &AppHandle) -> Result<tauri::State<'_, Records>, String> {
    app.try_state::<Records>().ok_or_else(|| "The password could not be checked because of an internal error.".to_string())
}

fn with_held<T>(app: &AppHandle, f: impl FnOnce(&mut Held) -> T) -> Result<T, String> {
    let records = records(app)?;
    let mut held = records.0.lock().map_err(|_| "The password could not be checked because of an internal error.".to_string())?;
    Ok(f(&mut held))
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    data_folder(app)
}

fn stamp() -> String {
    dbfiles::local_time("%Y%m%d-%H%M%S").unwrap_or_else(|_| "00000000-000000".to_string())
}

fn today() -> String {
    dbfiles::local_time("%Y-%m-%d").unwrap_or_else(|_| "0000-00-00".to_string())
}

// ---------------------------------------------------------------------------
// Opening and closing the records for the SQL plugin.

/// Opens encrypted records with `key`, before the screens open the database:
/// the keyed start-up check, a restore or switch waiting for the key, then
/// the pool, handed to the SQL plugin. If plain records are in place after
/// that (a switch to "off" was just finished), the plugin opens them as usual.
pub async fn open_with_key(app: &AppHandle, key: RecordsKey) -> Result<(), String> {
    let dir = folder(app)?;
    let opened = protect::open(&dir, &schema(), &stamp(), &key)?;
    if let Some(outcome) = opened.outcome {
        if let Some(report) = app.try_state::<RestoreReport>() {
            if let Ok(mut held) = report.0.lock() {
                *held = Some(outcome);
            }
        }
    }
    if !opened.encrypted {
        with_held(app, |held| held.lock = RecordsLock::NoKeyNeeded)?;
        log::info!("Records are not encrypted after unlocking; the SQL plugin opens them.");
        return Ok(());
    }
    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let mut pools = instances.0.write().await;
    if pools.contains_key(DATABASE) {
        return Err("The records are already open. Close PIToolkit and open it again.".into());
    }
    let pool = dbfiles::open_records_pool(&dir.join(dbfiles::DATABASE_FILE), &key, steps()).await?;
    pools.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
    with_held(app, |held| held.lock = RecordsLock::Unlocked(key))?;
    log::info!("Encrypted records unlocked and opened.");
    Ok(())
}

fn steps() -> Vec<(i64, &'static str, &'static str)> {
    migrations().into_iter().map(|m| (m.version, m.description, m.sql)).collect()
}

/// Takes the records away from the SQL plugin and closes them, so nothing
/// more can be written before a switch. Nothing to do if they were not open.
async fn hold_writes(app: &AppHandle) -> Result<(), String> {
    with_held(app, |held| held.writes_held = true)?;
    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let pool = instances.0.write().await.remove(DATABASE);
    if let Some(tauri_plugin_sql::DbPool::Sqlite(pool)) = pool {
        pool.close().await;
    }
    log::info!("Writes to the records are held for a change to the password.");
    Ok(())
}

/// Gives the records back to the SQL plugin after a switch failed: plain
/// records as the plugin opens them, encrypted ones with `key`.
async fn release_writes(app: &AppHandle, key: Option<&RecordsKey>) {
    let Ok(dir) = folder(app) else { return };
    let path = dir.join(dbfiles::DATABASE_FILE);
    let pool = match key {
        Some(key) => dbfiles::open_records_pool(&path, key, steps()).await,
        None => dbfiles::open_plain_pool(&path).await,
    };
    match pool {
        Ok(pool) => {
            let instances = app.state::<tauri_plugin_sql::DbInstances>();
            instances.0.write().await.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
            let _ = with_held(app, |held| held.writes_held = false);
            log::info!("Writes to the records are allowed again; the change to the password did not happen.");
        }
        // Writes stay held: the screens say to close PIToolkit and open it again.
        Err(_) => log::warn!("The records could not be opened again after a change to the password failed."),
    }
}

// ---------------------------------------------------------------------------
// The commands. Names and answers as `src/lib/lock.ts` expects them.

/// Where protection stands. The switch made before this start is reported
/// at every call from the first one at which the records are open (or need
/// no password), and its note is then removed, so it is reported at one start only.
#[tauri::command(async)]
pub fn lock_state(app: AppHandle) -> Result<LockState, String> {
    let dir = folder(&app)?;
    with_held(&app, |held| {
        let open_or_off = !held.lock.is_locked();
        if open_or_off && held.switched.is_none() {
            held.switched = Some(protect::take_switch_note(&dir));
        }
        let just_switched = held.switched.flatten();
        match &held.lock {
            RecordsLock::NoKeyNeeded => LockState { state: "off", key_id: None, key_file: None, just_switched },
            RecordsLock::Locked { key_file, key_id } => {
                LockState { state: "locked", key_id: key_id.clone(), key_file: Some(*key_file), just_switched: None }
            }
            RecordsLock::Unlocked(_) => LockState {
                state: "unlocked",
                key_id: keyfile_id(&dir),
                key_file: Some(KeyFileState::Ok),
                just_switched,
            },
        }
    })
}

fn keyfile_id(dir: &Path) -> Option<String> {
    match protect::lock_now(dir) {
        Lock::Locked { key_id, .. } => key_id,
        Lock::Off => None,
    }
}

fn locked(app: &AppHandle) -> Result<(), String> {
    if records(app)?.is_locked() {
        Ok(())
    } else {
        Err("Your records are already open. Nothing was changed.".into())
    }
}

fn unlocked_key(app: &AppHandle) -> Result<RecordsKey, String> {
    current_key(app).ok_or_else(|| "Your records are not protected by a password, or are not open yet. Nothing was changed.".to_string())
}

#[tauri::command(async)]
pub async fn unlock_records(app: AppHandle, password: String) -> Result<Reply, String> {
    locked(&app)?;
    let dir = folder(&app)?;
    match protect::unlock(&dir, &password) {
        Ok(key) => open_with_key(&app, key).await.map(|()| Reply::ok()),
        other => protect::reply(other, |_| Reply::ok()),
    }
}

#[tauri::command(async)]
pub async fn unlock_with_recovery_key(app: AppHandle, recovery_key: String, new_password: String) -> Result<Reply, String> {
    locked(&app)?;
    let dir = folder(&app)?;
    match protect::unlock_with_recovery_key(&dir, &schema(), &recovery_key, &new_password) {
        Ok(key) => {
            with_held(&app, |held| {
                if let RecordsLock::Locked { key_file, .. } = &mut held.lock {
                    *key_file = KeyFileState::Ok;
                }
            })?;
            open_with_key(&app, key).await.map(|()| Reply::ok())
        }
        other => protect::reply(other, |_| Reply::ok()),
    }
}

#[tauri::command(async)]
pub fn start_protecting(app: AppHandle, password: String) -> Result<Reply, String> {
    if records(&app)?.is_locked() || current_key(&app).is_some() {
        return Err("Your records are already protected by a password. Nothing was changed.".into());
    }
    refuse_while_held(&app)?;
    let prepared = match protect::prepare(&password, &today()) {
        Ok(prepared) => prepared,
        other => return protect::reply(other, |_| Reply::ok()),
    };
    let key = prepared.recovery_key();
    with_held(&app, |held| held.pending = Some(prepared))?;
    Ok(Reply::key(key))
}

#[tauri::command(async)]
pub async fn finish_protecting(app: AppHandle, last_two_groups: String) -> Result<Reply, String> {
    refuse_while_held(&app)?;
    let Some(prepared) = with_held(&app, |held| held.pending.take())? else {
        return Err("Start again: the recovery key was not made. Nothing was changed.".into());
    };
    if !prepared.confirms(&last_two_groups) {
        with_held(&app, |held| held.pending = Some(prepared))?;
        return Ok(Reply::problem(Problem::GroupsDoNotMatch));
    }
    let dir = folder(&app)?;
    hold_writes(&app).await?;
    match protect::turn_on(&dir, &schema(), &prepared) {
        Ok(()) => Ok(Reply::ok()),
        Err(message) => {
            release_writes(&app, None).await;
            with_held(&app, |held| held.pending = Some(prepared))?;
            Err(message)
        }
    }
}

#[tauri::command(async)]
pub fn cancel_protecting(app: AppHandle) -> Result<(), String> {
    with_held(&app, |held| held.pending = None)
}

#[tauri::command(async)]
pub fn change_password(app: AppHandle, old_password: String, new_password: String) -> Result<Reply, String> {
    unlocked_key(&app)?;
    protect::reply(protect::change_password(&folder(&app)?, &old_password, &new_password), |()| Reply::ok())
}

#[tauri::command(async)]
pub fn show_recovery_key(app: AppHandle, password: String) -> Result<Reply, String> {
    unlocked_key(&app)?;
    protect::reply(protect::show_recovery_key(&folder(&app)?, &password, &today()), Reply::key)
}

#[tauri::command(async)]
pub async fn stop_protecting(app: AppHandle, password: String) -> Result<Reply, String> {
    refuse_while_held(&app)?;
    let key = unlocked_key(&app)?;
    let dir = folder(&app)?;
    if let Err(refused) = protect::password_is_right(&dir, &password, &key) {
        return protect::reply(Err::<(), Refused>(refused), |()| Reply::ok());
    }
    hold_writes(&app).await?;
    match protect::turn_off(&dir, &schema(), &key) {
        Ok(()) => Ok(Reply::ok()),
        Err(message) => {
            release_writes(&app, Some(&key)).await;
            Err(message)
        }
    }
}

#[derive(serde::Serialize)]
pub struct Kept {
    kept: bool,
}

#[tauri::command(async)]
pub fn unprotected_copy(app: AppHandle) -> Result<Kept, String> {
    if current_key(&app).is_none() {
        return Ok(Kept { kept: false });
    }
    Ok(Kept { kept: protect::unprotected_copy_kept(&folder(&app)?)? })
}

/// Refused (`records-not-open`) until the protected records have opened,
/// which is after the keyed start-up check passed.
#[tauri::command(async)]
pub fn delete_unprotected_copy(app: AppHandle) -> Result<Reply, String> {
    let Some(key) = current_key(&app) else {
        return Ok(Reply::problem(Problem::RecordsNotOpen));
    };
    refuse_while_held(&app)?;
    protect::delete_unprotected_copy(&folder(&app)?, &schema(), &key).map(|_| Reply::ok())
}

#[tauri::command(async)]
pub fn start_again_without_records(app: AppHandle) -> Result<Reply, String> {
    locked(&app)?;
    protect::start_again(&folder(&app)?, &stamp())?;
    // The records are gone from their place: hold, so nothing opens a new, empty file before the restart.
    with_held(&app, |held| held.writes_held = true)?;
    Ok(Reply::ok())
}

/// "Back up now" while protected: before the copy is made (`VACUUM INTO`
/// through the SQL plugin, which writes it in the records' own key), the
/// records' key file is written beside where it goes, as `<backup>.key`.
/// Answers `false`, writing nothing, when the records are not protected.
#[tauri::command(async)]
pub fn write_backup_key_file(app: AppHandle, path: String) -> Result<bool, String> {
    if current_key(&app).is_none() {
        return Ok(false);
    }
    if !path.to_ascii_lowercase().ends_with(".db") {
        return Err("A backup's key file can only be written beside a backup.".into());
    }
    protect::write_backup_key_file(&folder(&app)?, Path::new(&path))?;
    Ok(true)
}

/// Removes the key file written for a backup that could not be made.
#[tauri::command(async)]
pub fn remove_backup_key_file(app: AppHandle, path: String) -> Result<(), String> {
    protect::remove_backup_key_file(&folder(&app)?, Path::new(&path));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_held_key_is_never_shown() {
        let lock = RecordsLock::Unlocked(RecordsKey::from_bytes(*b"made-up test key, not a real one"));
        assert_eq!(format!("{lock:?}"), "Unlocked(RecordsKey(hidden))");
        assert!(lock.key().is_some() && !lock.is_locked());
    }
}
