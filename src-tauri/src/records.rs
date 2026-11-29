//! The optional password: the shell commands the screens call
//! (`src/lib/lock.ts`). The steps themselves, and what the shell holds
//! between commands (`protect::Session`), are in the `protect` crate, with
//! their tests; each command here only fetches what it needs from the app,
//! takes the session's lock, and hands the answer back.
//!
//! Plain records (every install without a password) are opened by the SQL
//! plugin when the screens ask for them, exactly as before: nothing here
//! takes part. Encrypted records are opened by the shell (`open_with_key`):
//! the plugin cannot be given a key, so the shell opens the pool with the
//! key on every connection and puts it where the plugin keeps its own,
//! under the same name. They are opened as they are; the migrations are
//! applied when the screens first ask for the records
//! (`records_opened_by_shell`), which the start-up check does from its
//! update step, after offering a backup first, as for plain records.
//!
//! **The key** is held only in the session, in memory, wiped when dropped.
//! It never crosses to the screens; only the recovery key's groups do, when
//! the PI asks to see them. Passwords and recovery keys arrive as command
//! arguments; each `String` is wiped here once used. The copies made on the
//! way (the IPC message, its JSON parsing in the web view and in the
//! shell) are not ours to wipe; they are in memory only.
//!
//! **Holding writes before a switch.** Turning the password on or off
//! copies the records, and the copy is put in place at the restart, so a
//! write made after the copy would be lost. Before the copy is made, the
//! records are taken away from the SQL plugin and closed. From then until
//! the restart every read and write the screens send is refused by the
//! plugin itself ("not loaded"), and opening the records again is refused
//! by `records_opened_by_shell`. If the switch fails and nothing it made is
//! left behind, the records are given back to the plugin as they were.
//! One switch runs at a time: the session refuses a second before any slow work.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use dbfiles::{DatabaseInfo, RecordsKey};
use protect::{BackupAnswer, BackupNeeds, LockState, Problem, Refused, Reply, Session};
use tauri::{AppHandle, Manager};
use tauri_plugin_log::log;

use crate::{data_folder, migrations, schema, RestoreReport, DATABASE};

pub use protect::RecordsLock;

/// The session, behind the lock every command takes.
pub struct Records(pub Mutex<Session>);

impl Records {
    pub fn new(lock: RecordsLock) -> Self {
        Records(Mutex::new(Session::new(lock)))
    }

    /// A copy of the key, when the records are unlocked.
    pub fn key(&self) -> Option<RecordsKey> {
        self.0.lock().ok().and_then(|session| session.key())
    }

    pub fn is_locked(&self) -> bool {
        self.0.lock().map(|session| session.is_locked()).unwrap_or(true)
    }
}

/// The records' key, when the shell holds one.
pub fn current_key(app: &AppHandle) -> Option<RecordsKey> {
    app.try_state::<Records>().and_then(|records| records.key())
}

/// Refuses a change to the records file while writes are held for a
/// switch, or while one is being made.
pub fn refuse_while_held(app: &AppHandle) -> Result<(), String> {
    with_session(app, |s| s.refuse_while_held())?
}

fn internal() -> String {
    "The password could not be checked because of an internal error.".to_string()
}

pub fn with_session<T>(app: &AppHandle, f: impl FnOnce(&mut Session) -> T) -> Result<T, String> {
    let records = app.try_state::<Records>().ok_or_else(internal)?;
    let mut session = records.0.lock().map_err(|_| internal())?;
    Ok(f(&mut session))
}

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    data_folder(app)
}

pub fn stamp() -> String {
    dbfiles::local_time("%Y%m%d-%H%M%S").unwrap_or_else(|_| "00000000-000000".to_string())
}

fn today() -> String {
    dbfiles::local_time("%Y-%m-%d").unwrap_or_else(|_| "0000-00-00".to_string())
}

/// Wipes the text of passwords and keys the screens sent, once used.
fn wipe(secrets: &mut [&mut String]) {
    for secret in secrets.iter_mut() {
        protect::wipe(secret);
    }
}

// ---------------------------------------------------------------------------
// Opening and closing the records for the SQL plugin.

/// Opens encrypted records with `key`, before the screens open the database:
/// the keyed start-up check, a restore or switch waiting for the key, then
/// the pool, opened as the records are and handed to the SQL plugin. If
/// plain records are in place after that (a switch to "off" was just
/// finished), the plugin opens them as usual.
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
        with_session(app, |s| s.opened(key, false))?;
        log::info!("Records are not encrypted after unlocking; the SQL plugin opens them.");
        return Ok(());
    }
    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let mut pools = instances.0.write().await;
    if pools.contains_key(DATABASE) {
        return Err("The records are already open. Close PIToolkit and open it again.".into());
    }
    let pool = dbfiles::open_records_pool_as_they_are(&dir.join(dbfiles::DATABASE_FILE), &key).await?;
    pools.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
    with_session(app, |s| s.opened(key, true))?;
    log::info!("Encrypted records unlocked and opened.");
    Ok(())
}

pub fn steps() -> Vec<(i64, &'static str, &'static str)> {
    migrations().into_iter().map(|m| (m.version, m.description, m.sql)).collect()
}

/// For `records_opened_by_shell`: brings the shell's own pool up to date,
/// the way the SQL plugin does when it loads plain records. The start-up
/// check asks for the records from its update step, after offering a backup.
pub async fn bring_up_to_date(app: &AppHandle) -> Result<(), String> {
    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let pools = instances.0.read().await;
    match pools.get(DATABASE) {
        Some(tauri_plugin_sql::DbPool::Sqlite(pool)) => dbfiles::bring_up_to_date(pool, steps()).await,
        _ => Err("The records are not open. Close PIToolkit and open it again.".into()),
    }
}

/// Takes the records away from the SQL plugin and closes them, so nothing
/// more can be written before a switch. Nothing to do if they were not open.
async fn hold_writes(app: &AppHandle) -> Result<(), String> {
    with_session(app, |s| s.hold())?;
    let instances = app.state::<tauri_plugin_sql::DbInstances>();
    let pool = instances.0.write().await.remove(DATABASE);
    if let Some(tauri_plugin_sql::DbPool::Sqlite(pool)) = pool {
        pool.close().await;
    }
    log::info!("Writes to the records are held for a change to the password.");
    Ok(())
}

/// After a switch failed: gives the records back to the SQL plugin (plain
/// records as the plugin opens them, encrypted ones with `key`), unless the
/// session says something it made is left behind; then writes stay held
/// until the restart, as the failure's message says.
async fn after_failed_switch(app: &AppHandle, dir: &Path, key: Option<&RecordsKey>) {
    if !with_session(app, |s| s.switch_failed(dir)).unwrap_or(false) {
        log::warn!("A change to the password failed and left a copy behind; writes stay held until the restart.");
        return;
    }
    let path = dir.join(dbfiles::DATABASE_FILE);
    let pool = match key {
        Some(key) => dbfiles::open_records_pool(&path, key, steps()).await,
        None => dbfiles::open_plain_pool(&path).await,
    };
    match pool {
        Ok(pool) => {
            let instances = app.state::<tauri_plugin_sql::DbInstances>();
            instances.0.write().await.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
            let _ = with_session(app, |s| s.released());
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
    with_session(&app, |s| s.lock_state(&dir))
}

fn unlocked_key(app: &AppHandle) -> Result<RecordsKey, String> {
    current_key(app).ok_or_else(|| "Your records are not protected by a password, or are not open yet. Nothing was changed.".to_string())
}

#[tauri::command(async)]
pub async fn unlock_records(app: AppHandle, mut password: String) -> Result<Reply, String> {
    let dir = folder(&app)?;
    with_session(&app, |s| s.may_unlock(&dir, false))??;
    let unlocked = protect::unlock(&dir, &password);
    wipe(&mut [&mut password]);
    match unlocked {
        Ok(key) => open_with_key(&app, key).await.map(|()| Reply::ok()),
        other => protect::reply(other, |_| Reply::ok()),
    }
}

/// Also from the damaged-records screen, for protected records whose key
/// file has vanished (the session allows it when the records look encrypted).
#[tauri::command(async)]
pub async fn unlock_with_recovery_key(app: AppHandle, mut recovery_key: String, mut new_password: String) -> Result<Reply, String> {
    let dir = folder(&app)?;
    with_session(&app, |s| s.may_unlock(&dir, true))??;
    let unlocked = protect::unlock_with_recovery_key(&dir, &schema(), &recovery_key, &new_password, &stamp());
    wipe(&mut [&mut recovery_key, &mut new_password]);
    match unlocked {
        Ok(key) => open_with_key(&app, key).await.map(|()| Reply::ok()),
        other => protect::reply(other, |_| Reply::ok()),
    }
}

#[tauri::command(async)]
pub fn start_protecting(app: AppHandle, mut password: String) -> Result<Reply, String> {
    if with_session(&app, |s| s.is_locked() || s.key().is_some())? {
        return Err("Your records are already protected by a password. Nothing was changed.".into());
    }
    refuse_while_held(&app)?;
    let prepared = protect::prepare(&password, &today());
    wipe(&mut [&mut password]);
    let prepared = match prepared {
        Ok(prepared) => prepared,
        other => return protect::reply(other, |_| Reply::ok()),
    };
    let key = prepared.recovery_key();
    with_session(&app, |s| s.set_pending(prepared))?;
    Ok(Reply::key(key))
}

#[tauri::command(async)]
pub async fn finish_protecting(app: AppHandle, mut last_two_groups: String) -> Result<Reply, String> {
    let dir = folder(&app)?;
    let prepared = with_session(&app, |s| {
        s.begin_switch()?;
        match s.take_pending() {
            Some(prepared) => Ok(prepared),
            None => {
                s.switch_abandoned();
                Err("Start again: the recovery key was not made. Nothing was changed.".to_string())
            }
        }
    })??;
    let confirmed = prepared.confirms(&last_two_groups);
    wipe(&mut [&mut last_two_groups]);
    if !confirmed {
        with_session(&app, |s| {
            s.set_pending(prepared);
            s.switch_abandoned();
        })?;
        return Ok(Reply::problem(Problem::GroupsDoNotMatch));
    }
    hold_writes(&app).await?;
    match protect::turn_on(&dir, &schema(), &prepared) {
        Ok(()) => {
            with_session(&app, |s| s.switch_ready())?;
            Ok(Reply::ok())
        }
        Err(message) => {
            after_failed_switch(&app, &dir, None).await;
            with_session(&app, |s| s.set_pending(prepared))?;
            Err(message)
        }
    }
}

#[tauri::command(async)]
pub fn cancel_protecting(app: AppHandle) -> Result<(), String> {
    with_session(&app, |s| s.forget_pending())
}

#[tauri::command(async)]
pub fn change_password(app: AppHandle, mut old_password: String, mut new_password: String) -> Result<Reply, String> {
    unlocked_key(&app)?;
    let changed = protect::change_password(&folder(&app)?, &old_password, &new_password);
    wipe(&mut [&mut old_password, &mut new_password]);
    protect::reply(changed, |()| Reply::ok())
}

#[tauri::command(async)]
pub fn show_recovery_key(app: AppHandle, mut password: String) -> Result<Reply, String> {
    unlocked_key(&app)?;
    let shown = protect::show_recovery_key(&folder(&app)?, &password, &today());
    wipe(&mut [&mut password]);
    protect::reply(shown, Reply::key)
}

#[tauri::command(async)]
pub async fn stop_protecting(app: AppHandle, mut password: String) -> Result<Reply, String> {
    let key = unlocked_key(&app)?;
    let dir = folder(&app)?;
    // One switch at a time, decided before the slow password check.
    with_session(&app, |s| s.begin_switch())??;
    let right = protect::password_is_right(&dir, &password, &key);
    wipe(&mut [&mut password]);
    if let Err(refused) = right {
        with_session(&app, |s| s.switch_abandoned())?;
        return protect::reply(Err::<(), Refused>(refused), |()| Reply::ok());
    }
    hold_writes(&app).await?;
    match protect::turn_off(&dir, &schema(), &key) {
        Ok(()) => {
            with_session(&app, |s| s.switch_ready())?;
            Ok(Reply::ok())
        }
        Err(message) => {
            after_failed_switch(&app, &dir, Some(&key)).await;
            Err(message)
        }
    }
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Kept {
    /// The copy the last turn-on kept is still there.
    kept: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    file_name: Option<String>,
    /// Other kept files that are not protected.
    others: usize,
}

#[tauri::command(async)]
pub fn unprotected_copy(app: AppHandle) -> Result<Kept, String> {
    if current_key(&app).is_none() {
        return Ok(Kept { kept: false, file_name: None, others: 0 });
    }
    let copies = protect::unprotected_copies(&folder(&app)?)?;
    Ok(Kept { kept: copies.file_name.is_some(), file_name: copies.file_name, others: copies.others })
}

/// Refused (`records-not-open`) until the protected records have opened,
/// which is after the keyed start-up check passed. Deletes the copy the
/// last turn-on kept, and nothing else.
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
    let dir = folder(&app)?;
    with_session(&app, |s| {
        if !s.is_locked() {
            return Err("Your records are already open. Nothing was changed.".to_string());
        }
        s.begin_switch()
    })??;
    match protect::start_again(&dir, &stamp()) {
        Ok(_) => {
            // The records are gone from their place: hold, so nothing opens a new, empty file before the restart.
            with_session(&app, |s| s.switch_ready())?;
            Ok(Reply::ok())
        }
        Err(message) => {
            // Locked records were never open; if anything is left part-way, writes stay held.
            with_session(&app, |s| s.switch_failed(&dir))?;
            Err(message)
        }
    }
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

// ---------------------------------------------------------------------------
// Restoring a protected backup.

/// Whether restoring the backup at `path` needs its own password (or its
/// recovery key), before anything is copied.
#[tauri::command(async)]
pub fn backup_needs_key(app: AppHandle, path: String) -> Result<BackupNeeds, String> {
    let dir = folder(&app)?;
    Ok(protect::backup_needs_key(&dir, Path::new(&path), &schema(), current_key(&app).as_ref()))
}

/// Opens a protected backup with its password (through the key file beside
/// it) or its recovery key, checks it, and holds its key for
/// `stage_protected_backup`. Onto unprotected records, the recovery key
/// comes with a new password for the install.
#[tauri::command(async)]
pub fn open_protected_backup(
    app: AppHandle,
    path: String,
    mut password: Option<String>,
    mut recovery_key: Option<String>,
    mut new_password: Option<String>,
) -> Result<Reply, String> {
    let dir = folder(&app)?;
    let key = current_key(&app);
    let answer = match (&password, &recovery_key) {
        (Some(password), _) => BackupAnswer::Password(password),
        (None, Some(typed)) => BackupAnswer::RecoveryKey { typed, new_password: new_password.as_deref() },
        (None, None) => return Err("Type the backup's password or its recovery key. Nothing was changed.".into()),
    };
    let opened = protect::open_backup(&dir, Path::new(&path), &schema(), answer, key.is_some());
    for secret in [&mut password, &mut recovery_key, &mut new_password].into_iter().flatten() {
        protect::wipe(secret);
    }
    match opened {
        Ok((backup, info)) => {
            with_session(&app, |s| s.hold_backup(backup))?;
            Ok(Reply::info(info))
        }
        Err(refused) => protect::reply(Err::<(), Refused>(refused), |()| Reply::ok()),
    }
}

/// Stages the protected backup opened by `open_protected_backup`, to be put
/// in place at the restart. Onto unprotected records, the records become
/// protected by the backup's password.
#[tauri::command(async)]
pub fn stage_protected_backup(app: AppHandle, path: String) -> Result<DatabaseInfo, String> {
    let dir = folder(&app)?;
    let key = current_key(&app);
    with_session(&app, |s| -> Result<DatabaseInfo, String> {
        s.refuse_while_held()?;
        let backup = s
            .backup_for(Path::new(&path))
            .ok_or_else(|| "Choose the backup again and type its password. Nothing was changed.".to_string())?;
        let staged = protect::stage_backup(&dir, &schema(), backup, key.as_ref());
        if staged.is_err() && dbfiles::restore_pending(&dir) {
            s.hold();
        }
        if staged.is_ok() {
            s.forget_backup();
        }
        staged
    })?
}

/// Forgets a protected backup opened for a restore that was not made.
#[tauri::command(async)]
pub fn forget_protected_backup(app: AppHandle) -> Result<(), String> {
    with_session(&app, |s| s.forget_backup())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_held_key_is_never_shown() {
        let lock = RecordsLock::Unlocked(RecordsKey::from_bytes(*b"made-up test key, not a real one"));
        assert_eq!(format!("{lock:?}"), "Unlocked(RecordsKey(hidden))");
        assert!(lock.key().is_some() && !lock.is_locked());
        let records = Records::new(lock);
        assert!(records.key().is_some() && !records.is_locked());
    }

    #[test]
    fn wiping_clears_what_the_screens_sent() {
        let (mut a, mut b) = ("Quiet-orchard-road-12".to_string(), "1234 5678".to_string());
        wipe(&mut [&mut a, &mut b]);
        assert!(a.is_empty() && b.is_empty());
    }

    /// Every command the screens' contract names is registered with the
    /// shell, and every password command registered is in the contract.
    #[test]
    fn the_contract_and_the_handler_list_name_the_same_commands() {
        let lock_ts = include_str!("../../src/lib/lock.ts");
        let lib_rs = include_str!("lib.rs");
        // `invoke('name'` and `invoke<T>('name'`, as the TypeScript side's own test reads them.
        let named: std::collections::BTreeSet<String> = lock_ts
            .split("invoke")
            .skip(1)
            .filter_map(|rest| {
                let rest = if rest.starts_with('<') { &rest[rest.find('>')? + 1..] } else { rest };
                let name = rest.strip_prefix("('")?.split('\'').next()?;
                name.chars().all(|c| c.is_ascii_lowercase() || c == '_').then(|| name.to_string())
            })
            .collect();
        assert!(named.contains("lock_state") && named.contains("open_protected_backup"), "{named:?}");
        let handlers = lib_rs.split("generate_handler![").nth(1).unwrap().split(']').next().unwrap();
        let registered: std::collections::BTreeSet<String> =
            handlers.split(',').map(|h| h.trim().trim_start_matches("records::").to_string()).filter(|h| !h.is_empty()).collect();
        for name in &named {
            assert!(registered.contains(name), "{name} is in lock.ts but not registered");
        }
        let ours = include_str!("records.rs");
        for name in registered.iter().filter(|h| ours.contains(&format!("pub fn {h}(")) || ours.contains(&format!("pub async fn {h}("))) {
            assert!(named.contains(name), "{name} is registered but not in lock.ts");
        }
    }
}
