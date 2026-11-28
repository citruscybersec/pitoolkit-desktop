//! The optional password for PIToolkit's records, worked out on the app's
//! data folder: deciding at start-up whether the records are locked,
//! unlocking them with the password or the recovery key, turning the
//! password on and off, changing it, showing the recovery key again, the
//! unprotected copy kept after turning it on, starting again when both the
//! password and the recovery key are lost, and the key file kept beside a
//! backup made while protected.
//!
//! This crate holds the order of the steps and nothing else. The records are
//! encrypted by SQLCipher (`dbfiles`), and the records key is wrapped by the
//! password in the key file (`keyfile`). There is no cryptography here.
//!
//! # What is in the data folder
//!
//! | File | Holds |
//! |---|---|
//! | `pitoolkit.db` | the records, plain or encrypted |
//! | `pitoolkit-key.json` | the key file, when the password is on |
//! | `pitoolkit-key.json.new` | a key file being written; never trusted |
//! | `pitoolkit-restore-staged.db` | a restore or a switch waiting for the next start |
//! | `pitoolkit-password-switch.txt` | which switch was made, until it has been reported once |
//! | `pitoolkit-before-encryption-….db` | the unprotected copy kept after turning the password on |
//! | `pitoolkit-before-restore-….db` (+ `.key`) | records kept by a restore or by turning the password off |
//! | `pitoolkit-locked-….db` (+ `.key`) | locked records set aside to start again |
//!
//! # Every step completes or changes nothing
//!
//! Each function that changes anything either finishes or undoes what it
//! did, and returns a message that says so. A stop at any point (a power
//! cut, the app killed) is put right by [`start_up`] at the next start, by
//! looking at what is on disk:
//!
//! - **Turning on** stages an encrypted copy, writes the switch note, writes
//!   the key file as `.new` and only then renames it into place. Until the
//!   rename, the next start finds an encrypted staged copy and no key file,
//!   and undoes it all: the records are plain, as they were. After it, the
//!   records are locked; the password opens them and puts the encrypted copy
//!   in place, keeping the plain records as the unprotected copy.
//! - **Turning off** stages a plain copy and writes the switch note. The next
//!   start puts it in place without the key (the encrypted records, closed
//!   cleanly, need none to be moved), then moves the key file beside the
//!   kept encrypted records. If a log was left beside them, the records are
//!   locked once more, and the password finishes the switch.
//! - **Starting again** writes the switch note naming where the locked
//!   records go, then moves them, their log and their key file there. The
//!   next start finishes the moves.
//! - **A leftover `.new` key file** is removed only after the turn-on check
//!   above has looked at the records' header and the staged copy, so a
//!   turn-on that stopped part-way is undone as a whole.
//!
//! # Secrets
//!
//! No function logs a password, a key or any part of one, and no message
//! holds one. Keys wipe themselves when dropped. The tests search every log
//! line and every message for the test password and the key's bytes.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use dbfiles::{DatabaseInfo, DatabaseStatus, RestoreOutcome, SavedCopy, Schema, DATABASE_FILE, STAGED_FILE};
use log::{info, warn};
use serde::Serialize;
use zeroize::Zeroize;

pub use dbfiles::RecordsKey;
pub use keyfile::MIN_PASSWORD_CHARS;

/// The key file beside the records.
pub const KEY_FILE: &str = keyfile::KEY_FILE;
/// Which switch was made (`on`, `off` or `started-again`), kept until it has
/// been reported once. While starting again is moving files, a second line
/// names where the locked records go.
pub const SWITCH_NOTE: &str = "pitoolkit-password-switch.txt";
/// A key file found beside records that are not encrypted, set aside rather
/// than deleted: `pitoolkit-key-set-aside-YYYYMMDD-HHMMSS.json`.
pub const SET_ASIDE_KEY_PREFIX: &str = "pitoolkit-key-set-aside-";

// ---------------------------------------------------------------------------
// What the screens are told.

/// The key file's state, as far as it can be known without the password.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum KeyFileState {
    Ok,
    Missing,
    Damaged,
    Newer,
}

/// A switch made before the last restart.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Switched {
    On,
    Off,
    StartedAgain,
}

impl Switched {
    fn word(self) -> &'static str {
        match self {
            Switched::On => "on",
            Switched::Off => "off",
            Switched::StartedAgain => "started-again",
        }
    }
    fn from_word(word: &str) -> Option<Switched> {
        match word {
            "on" => Some(Switched::On),
            "off" => Some(Switched::Off),
            "started-again" => Some(Switched::StartedAgain),
            _ => None,
        }
    }
}

/// Whether the records need the password, decided from what is on disk.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Lock {
    /// No password: plain records, or none yet. The SQL plugin opens them as always.
    Off,
    /// The records are encrypted and need their key. `key_id` is read from
    /// the key file when it can be.
    Locked { key_file: KeyFileState, key_id: Option<String> },
}

/// An answer the screens expect, as the contract in `src/lib/lock.ts` names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Problem {
    WrongPassword,
    NotARecoveryKey,
    NotForTheseRecords,
    PasswordTooShort,
    GroupsDoNotMatch,
    RecordsNotOpen,
}

/// Why a step did not happen: an answer the screens expect, or a failure
/// with a message to show. Either way nothing was changed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    Problem(Problem),
    Failed(String),
}

impl From<String> for Refused {
    fn from(message: String) -> Self {
        Refused::Failed(message)
    }
}

pub type Done<T> = Result<T, Refused>;

/// An answer to the screens, in the shape `src/lib/lock.ts` reads:
/// `{ ok: true }`, `{ ok: true, key }` or `{ ok: false, problem }`.
#[derive(Debug, Serialize)]
pub struct Reply {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<RecoveryKeyView>,
}

impl Reply {
    pub fn ok() -> Reply {
        Reply { ok: true, problem: None, key: None }
    }
    pub fn problem(problem: Problem) -> Reply {
        Reply { ok: false, problem: Some(problem), key: None }
    }
    pub fn key(key: RecoveryKeyView) -> Reply {
        Reply { ok: true, problem: None, key: Some(key) }
    }
}

/// A step's result as the shell answers the screens: an expected problem is
/// an answer; a failure is an error with its message.
pub fn reply<T>(done: Done<T>, ok: impl FnOnce(T) -> Reply) -> Result<Reply, String> {
    match done {
        Ok(value) => Ok(ok(value)),
        Err(Refused::Problem(problem)) => Ok(Reply::problem(problem)),
        Err(Refused::Failed(message)) => Err(message),
    }
}

/// The answer to `lock_state`, in the shape `src/lib/lock.ts` reads.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LockState {
    /// `off`, `locked` or `unlocked`.
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key_file: Option<KeyFileState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub just_switched: Option<Switched>,
}

/// The recovery key as it is shown and printed. Its groups are wiped when
/// it is dropped, and `{:?}` does not show them.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryKeyView {
    /// 16 groups of 4 characters, 0–9 and A–F.
    pub groups: Vec<String>,
    /// `F35F-A2ED-BC3B-8D60`.
    pub key_id: String,
    /// `YYYY-MM-DD`.
    pub date: String,
}

impl std::fmt::Debug for RecoveryKeyView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "RecoveryKeyView {{ groups: hidden, key_id: {:?}, date: {:?} }}", self.key_id, self.date)
    }
}

impl Drop for RecoveryKeyView {
    fn drop(&mut self) {
        self.groups.zeroize();
    }
}

fn view_of(key: &keyfile::RecordsKey, date: &str) -> RecoveryKeyView {
    let groups = key.recovery_groups();
    RecoveryKeyView {
        groups: groups.split(' ').map(str::to_string).collect(),
        key_id: key.key_id().to_string(),
        date: date.to_string(),
    }
}

/// The records key in the form the records file takes it.
fn records_key(key: &keyfile::RecordsKey) -> RecordsKey {
    RecordsKey::from_bytes(*key.as_bytes())
}

// ---------------------------------------------------------------------------
// Failure injection, for the tests.

/// The points between the steps, where the tests make a step fail (the
/// function must then undo what it did) or stop the program (the next
/// start must put things right). Each is named after the step just done.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Point {
    OnStaged,
    OnNoted,
    OnKeyWritten,
    OnKeyCommitted,
    OnApplied,
    OffStaged,
    OffNoted,
    OffApplied,
    OffKeyMoved,
    RecoverChecked,
    RecoverKeyWritten,
    AgainNoted,
    AgainSidesMoved,
    AgainRecordsMoved,
    AgainKeyMoved,
    StaleKeyChecked,
    BackupKeyWritten,
}

pub(crate) type Hook<'a> = &'a mut dyn FnMut(Point) -> io::Result<()>;

fn go_on(_: Point) -> io::Result<()> {
    Ok(())
}

// ---------------------------------------------------------------------------
// Looking at the data folder.

fn live(dir: &Path) -> PathBuf {
    dir.join(DATABASE_FILE)
}

fn staged(dir: &Path) -> PathBuf {
    dir.join(STAGED_FILE)
}

fn key_path(dir: &Path) -> PathBuf {
    dir.join(KEY_FILE)
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// The key file kept beside a records file: `<file>.key`.
pub fn companion_of(records: &Path) -> PathBuf {
    with_suffix(records, dbfiles::COMPANION_KEY_SUFFIX)
}

fn has_content(path: &Path) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() > 0)
}

/// Has something in it and does not start like plain SQLite.
fn not_plain(path: &Path) -> bool {
    has_content(path) && !dbfiles::is_plain_sqlite(path)
}

/// True when the file looks like an encrypted records file, judged without
/// the key: not plain SQLite, a whole number of 4 KiB pages (SQLCipher 4's
/// page size), a first page that is not all zeros, and not a plain SQLite
/// header with only its first bytes damaged (bytes 21 to 23 of a SQLite
/// header are always 64, 32, 32; in an encrypted file they are random).
/// A damaged plain file is then still reported as damaged, as before.
pub fn looks_encrypted(path: &Path) -> bool {
    let Ok(meta) = fs::metadata(path) else { return false };
    if !meta.is_file() || meta.len() == 0 || meta.len() % 4096 != 0 || dbfiles::is_plain_sqlite(path) {
        return false;
    }
    let mut head = [0u8; 100];
    let read = File::open(path).and_then(|mut f| f.read_exact(&mut head));
    read.is_ok() && head.iter().any(|b| *b != 0) && head[21..24] != [64, 32, 32]
}

/// A switch (turning the password on or off) is waiting, rather than a
/// restore the PI chose: the staged copy was made from the records themselves.
fn switch_staged(dir: &Path) -> bool {
    dbfiles::pending_restore_backup(dir).as_deref() == Some(DATABASE_FILE)
}

fn key_file_state(dir: &Path) -> (KeyFileState, Option<String>) {
    match keyfile::read(&key_path(dir)) {
        Ok(file) => (KeyFileState::Ok, Some(file.key_id().to_string())),
        Err(keyfile::Error::Missing { .. }) => (KeyFileState::Missing, None),
        Err(keyfile::Error::Newer { .. }) => (KeyFileState::Newer, None),
        Err(_) => (KeyFileState::Damaged, None),
    }
}

/// Writes a small file and makes sure it reaches the disk.
fn write_synced(path: &Path, text: &str) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create(true).truncate(true).open(path)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()
}

fn read_note(dir: &Path) -> Option<(Switched, Option<String>)> {
    let text = fs::read_to_string(dir.join(SWITCH_NOTE)).ok()?;
    let mut lines = text.lines().map(str::trim);
    let switched = Switched::from_word(lines.next()?)?;
    let moving = lines.next().filter(|l| dbfiles::kept_kind(l) == Some(dbfiles::KeptKind::SetAside)).map(String::from);
    Some((switched, moving))
}

fn write_note(dir: &Path, switched: Switched, moving: Option<&str>) -> io::Result<()> {
    let text = match moving {
        Some(base) => format!("{}\n{base}\n", switched.word()),
        None => format!("{}\n", switched.word()),
    };
    write_synced(&dir.join(SWITCH_NOTE), &text)
}

fn remove_note(dir: &Path) {
    let _ = fs::remove_file(dir.join(SWITCH_NOTE));
}

/// The first `pitoolkit-key-set-aside-<stamp>.json` (then `-2`, `-3`) not taken.
fn set_aside_key_name(dir: &Path, stamp: &str) -> PathBuf {
    let first = dir.join(format!("{SET_ASIDE_KEY_PREFIX}{stamp}.json"));
    if first.symlink_metadata().is_err() {
        return first;
    }
    (2..)
        .map(|n| dir.join(format!("{SET_ASIDE_KEY_PREFIX}{stamp}-{n}.json")))
        .find(|p| p.symlink_metadata().is_err())
        .expect("an unused name")
}

// ---------------------------------------------------------------------------
// At start-up.

/// Puts right whatever a stop part-way left, then decides whether the
/// records are locked. Call it at start-up, before anything opens the
/// records and before a waiting restore is applied. See the crate's
/// documentation for what it does in each case. `stamp` names anything set
/// aside (`YYYYMMDD-HHMMSS`).
pub fn start_up(dir: &Path, schema: &Schema, stamp: &str) -> Lock {
    start_up_with(dir, schema, stamp, &mut go_on)
}

pub(crate) fn start_up_with(dir: &Path, schema: &Schema, stamp: &str, hook: Hook) -> Lock {
    // Starting again stopped part-way: finish moving the locked records aside.
    if let Some((Switched::StartedAgain, Some(base))) = read_note(dir) {
        match set_aside(dir, &base, hook) {
            Ok(_) => {
                let _ = write_note(dir, Switched::StartedAgain, None);
                info!("Starting again without the locked records was finished at start-up.");
            }
            Err(_) => warn!("Starting again without the locked records could not be finished at start-up."),
        }
    }

    // Turning on stopped before its key file was in place: undo it all.
    let key = key_path(dir);
    if !key.exists() && not_plain(&staged(dir)) && !not_plain(&live(dir)) && dbfiles::unfinished_restore(dir).is_none() {
        undo_turn_on(dir);
        info!("Turning the password on had not finished; it was undone and the records are as they were.");
    }
    // Only now, with the records' header and the staged copy looked at.
    if matches!(keyfile::tidy(&key), Ok(keyfile::Tidied::RemovedLeftover)) {
        info!("A key file left half-written was removed.");
    }

    // Turning off: the plain copy goes in place without the key, when the
    // encrypted records were closed cleanly (no log beside them).
    let records = live(dir);
    let off_waiting = key.exists()
        && switch_staged(dir)
        && dbfiles::is_plain_sqlite(&staged(dir))
        && (not_plain(&records) || dbfiles::unfinished_restore(dir).is_some())
        && !dbfiles::has_pending_side(&records);
    if off_waiting {
        match dbfiles::apply_pending_restore(dir, schema, stamp, None) {
            Some(RestoreOutcome::Applied { kept_as, .. }) => {
                let _ = hook(Point::OffApplied);
                finish_turn_off(dir, kept_as.as_deref(), stamp);
                info!("Turning the password off was finished at start-up.");
            }
            Some(RestoreOutcome::Failed { .. }) => {
                warn!("Turning the password off could not be finished without the key; the password will finish it.")
            }
            None => {}
        }
    }

    // A key file beside records that are not encrypted belongs to nothing
    // here. It is set aside, not deleted.
    let encrypted_waiting = staged(dir).exists() && !dbfiles::is_plain_sqlite(&staged(dir));
    if key.exists() && !not_plain(&records) && !encrypted_waiting && dbfiles::unfinished_restore(dir).is_none() {
        let _ = hook(Point::StaleKeyChecked);
        match move_patiently(&key, &set_aside_key_name(dir, stamp)) {
            Ok(()) => info!("A key file beside records that are not encrypted was set aside."),
            Err(_) => warn!("A key file beside records that are not encrypted could not be set aside."),
        }
    }

    lock_now(dir)
}

/// Whether the records are locked, from what is on disk now.
pub fn lock_now(dir: &Path) -> Lock {
    let key = key_path(dir);
    if key.exists() {
        if dbfiles::records_encrypted_on_disk(dir) {
            let (key_file, key_id) = key_file_state(dir);
            return Lock::Locked { key_file, key_id };
        }
        return Lock::Off;
    }
    if looks_encrypted(&live(dir)) {
        return Lock::Locked { key_file: KeyFileState::Missing, key_id: None };
    }
    Lock::Off
}

fn undo_turn_on(dir: &Path) {
    let _ = fs::remove_file(keyfile::new_path(&key_path(dir)));
    if switch_staged(dir) || !dbfiles::is_plain_sqlite(&staged(dir)) {
        let _ = dbfiles::cancel_pending_restore(dir);
    }
    if matches!(read_note(dir), Some((Switched::On, _))) {
        remove_note(dir);
    }
}

/// After the plain copy is in place: the key file goes beside the encrypted
/// records that were kept, so the password still opens them.
fn finish_turn_off(dir: &Path, kept_as: Option<&str>, stamp: &str) {
    let key = key_path(dir);
    if !key.exists() {
        return;
    }
    let dest = match kept_as {
        Some(kept) if !companion_of(&dir.join(kept)).exists() => companion_of(&dir.join(kept)),
        _ => set_aside_key_name(dir, stamp),
    };
    if move_patiently(&key, &dest).is_err() {
        warn!("The key file could not be moved beside the kept encrypted records; it is set aside at the next start.");
    }
}

/// The switch reported once: read, checked against what is on disk, and
/// removed. `None` when there is none, or it does not match the records
/// (the switch did not happen). Call it only once the records are open (or
/// need no password): a switch to "on" is reported after unlocking.
pub fn take_switch_note(dir: &Path) -> Option<Switched> {
    let (switched, moving) = read_note(dir)?;
    if moving.is_some() {
        return None;
    }
    let protected = key_path(dir).exists() && not_plain(&live(dir));
    let happened = match switched {
        Switched::On => protected,
        Switched::Off | Switched::StartedAgain => !key_path(dir).exists() && !not_plain(&live(dir)),
    };
    remove_note(dir);
    happened.then_some(switched)
}

// ---------------------------------------------------------------------------
// Unlocking.

/// The records key from the password. A damaged or missing key file is
/// `WrongPassword` too (the screens offer the recovery key for both).
pub fn unlock(dir: &Path, password: &str) -> Done<RecordsKey> {
    match keyfile::read(&key_path(dir)) {
        Ok(file) => match file.unlock(password) {
            Ok(key) => {
                info!("Password accepted.");
                Ok(records_key(&key))
            }
            Err(keyfile::Error::WrongPasswordOrDamaged) => {
                info!("Wrong password, or a damaged key file.");
                Err(Refused::Problem(Problem::WrongPassword))
            }
            Err(e) => Err(Refused::Failed(e.to_string())),
        },
        Err(e @ keyfile::Error::Newer { .. }) => Err(Refused::Failed(e.to_string())),
        Err(keyfile::Error::Missing { .. } | keyfile::Error::Damaged { .. }) => Err(Refused::Problem(Problem::WrongPassword)),
        Err(e) => Err(Refused::Failed(e.to_string())),
    }
}

/// True when the password opens the key file and gives `held`, the key the
/// records were opened with.
pub fn password_is_right(dir: &Path, password: &str, held: &RecordsKey) -> Done<()> {
    let key = unlock(dir, password)?;
    if key.same_as(held) {
        Ok(())
    } else {
        Err(Refused::Problem(Problem::WrongPassword))
    }
}

/// Opens the records with the recovery key and sets a new password: the
/// key file is written afresh (it may have been missing or damaged). The
/// recovery key is checked against the key file's key ID when the key file
/// can be read, and always against the records themselves, before anything
/// is written.
pub fn unlock_with_recovery_key(dir: &Path, schema: &Schema, typed: &str, new_password: &str) -> Done<RecordsKey> {
    unlock_with_recovery_key_with(dir, schema, typed, new_password, &mut go_on)
}

pub(crate) fn unlock_with_recovery_key_with(
    dir: &Path,
    schema: &Schema,
    typed: &str,
    new_password: &str,
    hook: Hook,
) -> Done<RecordsKey> {
    let key = match keyfile::read(&key_path(dir)) {
        Ok(file) => file.recover(typed),
        Err(e @ keyfile::Error::Newer { .. }) => return Err(Refused::Failed(e.to_string())),
        Err(_) => keyfile::RecordsKey::from_recovery_key(typed),
    };
    let key = match key {
        Ok(key) => key,
        Err(keyfile::Error::RecoveryKey(_)) => return Err(Refused::Problem(Problem::NotARecoveryKey)),
        Err(keyfile::Error::RecoveryKeyNotForThisFile) => return Err(Refused::Problem(Problem::NotForTheseRecords)),
        Err(e) => return Err(Refused::Failed(e.to_string())),
    };
    if keyfile::check_password(new_password).is_err() {
        return Err(Refused::Problem(Problem::PasswordTooShort));
    }
    // The records themselves must open with it: the encrypted file, or the
    // encrypted copy waiting to be put in place when turning on.
    let opens = |path: &Path| dbfiles::opens_with_key(path, schema, &records_key(&key));
    let target = [live(dir), staged(dir)].into_iter().find(|p| not_plain(p));
    let fits = match &target {
        Some(path) if dbfiles::has_pending_side(path) => {
            // A log is beside the records: judge them through the start-up check, which reads a copy.
            !matches!(
                dbfiles::database_status_while_open(dir, schema, Some(&records_key(&key))),
                DatabaseStatus::Unreadable { .. }
            )
        }
        Some(path) => opens(path),
        None => false,
    };
    if !fits {
        info!("A recovery key that does not open these records was refused.");
        return Err(Refused::Problem(Problem::NotForTheseRecords));
    }
    hook(Point::RecoverChecked).map_err(|e| Refused::Failed(nothing_changed_io(&e)))?;
    let file = keyfile::KeyFile::create(&key, new_password).map_err(|e| Refused::Failed(e.to_string()))?;
    keyfile::write(&key_path(dir), &file)
        .map_err(|e| Refused::Failed(format!("{e} Your records were not opened and nothing was changed. Try again.")))?;
    let _ = hook(Point::RecoverKeyWritten);
    info!("Records opened with the recovery key; a new key file was written.");
    Ok(records_key(&key))
}

fn nothing_changed_io(e: &io::Error) -> String {
    format!("Something went wrong ({e}). Nothing was changed.")
}

/// What opening the records with their key found.
#[derive(Debug)]
pub struct Opened {
    /// The records are encrypted and are opened with the key. `false` when
    /// a switch just put plain records in place (or a turn-on was undone):
    /// the SQL plugin opens them as always.
    pub encrypted: bool,
    /// A restore the PI chose, or a switch that failed, to report on the
    /// start-up screen. A switch that worked is not reported here: the
    /// one-time notice says so instead.
    pub outcome: Option<RestoreOutcome>,
}

/// After unlocking: the keyed start-up check, then a restore or a switch
/// waiting for the key is put in place, and checked again. Changes nothing
/// if the key does not open the records.
pub fn open(dir: &Path, schema: &Schema, stamp: &str, key: &RecordsKey) -> Result<Opened, String> {
    open_with(dir, schema, stamp, key, &mut go_on)
}

pub(crate) fn open_with(dir: &Path, schema: &Schema, stamp: &str, key: &RecordsKey, hook: Hook) -> Result<Opened, String> {
    usable(dbfiles::database_status(dir, schema, Some(key)))?;
    let mut outcome = None;
    if dbfiles::restore_pending(dir) {
        let switch = switch_staged(dir);
        let turning_on = !dbfiles::is_plain_sqlite(&staged(dir));
        let applied = dbfiles::apply_pending_restore(dir, schema, stamp, Some(key));
        let _ = hook(Point::OnApplied);
        outcome = match applied {
            Some(RestoreOutcome::Applied { kept_as, .. }) if switch => {
                if turning_on {
                    info!("The protected records were put in place.");
                } else {
                    finish_turn_off(dir, kept_as.as_deref(), stamp);
                    info!("Turning the password off was finished after unlocking.");
                }
                None
            }
            Some(RestoreOutcome::Failed { message, folder, backup }) if switch && dbfiles::unfinished_restore(dir).is_none() => {
                // Undone, so nothing waits that would lose later changes.
                let _ = dbfiles::cancel_pending_restore(dir);
                remove_note(dir);
                let message = if turning_on {
                    let _ = fs::remove_file(key_path(dir));
                    warn!("The protected records could not be put in place; turning the password on was undone.");
                    format!("Your records could not be protected with the password, so they are as they were, without a password. You can try again in Settings. ({message})")
                } else {
                    warn!("The unprotected records could not be put in place; the password stays on.");
                    format!("The password could not be turned off, so your records are still protected and as they were. You can try again in Settings. ({message})")
                };
                Some(RestoreOutcome::Failed { backup, message, folder })
            }
            other => other,
        };
        usable(dbfiles::database_status(dir, schema, Some(key)))?;
    }
    Ok(Opened { encrypted: not_plain(&live(dir)), outcome })
}

/// Refuses a start-up check answer the records cannot be opened with.
fn usable(status: DatabaseStatus) -> Result<(), String> {
    match status {
        DatabaseStatus::Fresh | DatabaseStatus::Current { .. } | DatabaseStatus::Older { .. } => Ok(()),
        DatabaseStatus::Unreadable { .. } => {
            Err("The records could not be opened with this key, or the records file is damaged. Nothing was changed.".into())
        }
        DatabaseStatus::Newer { .. } => {
            Err("These records were saved by a newer version of PIToolkit. Install the latest version, then try again.".into())
        }
        DatabaseStatus::Changed { .. } => {
            Err("These records were changed by a different build of PIToolkit, and this version cannot safely open them.".into())
        }
    }
}

// ---------------------------------------------------------------------------
// Turning the password on.

/// A new records key and its key file, made for a password and held in
/// memory until the PI has checked the recovery key. Nothing is on disk.
pub struct Prepared {
    key: keyfile::RecordsKey,
    file: keyfile::KeyFile,
    date: String,
}

impl std::fmt::Debug for Prepared {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Prepared(hidden)")
    }
}

impl Prepared {
    /// The recovery key to show and print. `date` is today, `YYYY-MM-DD`.
    pub fn recovery_key(&self) -> RecoveryKeyView {
        view_of(&self.key, &self.date)
    }

    /// True when `typed` is the last two groups of the recovery key.
    pub fn confirms(&self, typed: &str) -> bool {
        self.key.confirms_last_two_groups(typed)
    }
}

/// Makes a records key and a key file for `password`. Nothing is written.
pub fn prepare(password: &str, date: &str) -> Done<Prepared> {
    match keyfile::new_key_and_file(password) {
        Ok((key, file)) => Ok(Prepared { key, file, date: date.to_string() }),
        Err(keyfile::Error::Password(_)) => Err(Refused::Problem(Problem::PasswordTooShort)),
        Err(e) => Err(Refused::Failed(e.to_string())),
    }
}

/// Turns the password on, up to the restart: stages an encrypted copy of
/// the records, notes the switch, and puts the key file in place. The
/// records themselves are only read. The caller holds the records' writes
/// first, and restarts after. On failure everything is undone.
pub fn turn_on(dir: &Path, schema: &Schema, prepared: &Prepared) -> Result<(), String> {
    turn_on_with(dir, schema, prepared, &mut go_on)
}

pub(crate) fn turn_on_with(dir: &Path, schema: &Schema, prepared: &Prepared, hook: Hook) -> Result<(), String> {
    let key = key_path(dir);
    if key.exists() || not_plain(&live(dir)) {
        return Err("Your records are already protected by a password. Nothing was changed.".into());
    }
    dbfiles::stage_encryption(dir, schema, &records_key(&prepared.key))?;
    let steps = (|| -> Result<(), String> {
        hook(Point::OnStaged).map_err(|e| e.to_string())?;
        write_note(dir, Switched::On, None).map_err(|e| format!("PIToolkit could not write in its own folder ({e})"))?;
        hook(Point::OnNoted).map_err(|e| e.to_string())?;
        keyfile::write_new(&key, &prepared.file).map_err(|e| e.to_string())?;
        hook(Point::OnKeyWritten).map_err(|e| e.to_string())?;
        keyfile::commit_new(&key).map_err(|e| e.to_string())?;
        hook(Point::OnKeyCommitted).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = steps {
        let _ = fs::remove_file(&key);
        undo_turn_on(dir);
        remove_note(dir);
        warn!("Turning the password on failed; it was undone.");
        return Err(format!("Your records could not be protected ({e}). Nothing was changed: they are as they were."));
    }
    info!("The password is ready to be turned on at the restart.");
    Ok(())
}

// ---------------------------------------------------------------------------
// Turning the password off.

/// Turns the password off, up to the restart: stages a plain copy of the
/// records and notes the switch. The caller has checked the password and
/// holds the records' writes; it restarts after. On failure it is undone.
pub fn turn_off(dir: &Path, schema: &Schema, key: &RecordsKey) -> Result<(), String> {
    turn_off_with(dir, schema, key, &mut go_on)
}

pub(crate) fn turn_off_with(dir: &Path, schema: &Schema, key: &RecordsKey, hook: Hook) -> Result<(), String> {
    dbfiles::stage_decryption(dir, schema, key)?;
    let steps = (|| -> Result<(), String> {
        hook(Point::OffStaged).map_err(|e| e.to_string())?;
        write_note(dir, Switched::Off, None).map_err(|e| format!("PIToolkit could not write in its own folder ({e})"))?;
        hook(Point::OffNoted).map_err(|e| e.to_string())?;
        Ok(())
    })();
    if let Err(e) = steps {
        let _ = dbfiles::cancel_pending_restore(dir);
        remove_note(dir);
        warn!("Turning the password off failed; it was undone.");
        return Err(format!("The password could not be turned off ({e}). Nothing was changed: your records are still protected."));
    }
    info!("The password is ready to be turned off at the restart.");
    Ok(())
}

// ---------------------------------------------------------------------------
// While protected.

/// Changes the password. The records are not touched: only the key file is
/// replaced, in one step, so the old password works until the new one does.
pub fn change_password(dir: &Path, old_password: &str, new_password: &str) -> Done<()> {
    let file = keyfile::read(&key_path(dir)).map_err(|e| Refused::Failed(e.to_string()))?;
    let changed = match file.change_password(old_password, new_password) {
        Ok(changed) => changed,
        Err(keyfile::Error::WrongPasswordOrDamaged) => return Err(Refused::Problem(Problem::WrongPassword)),
        Err(keyfile::Error::Password(_)) => return Err(Refused::Problem(Problem::PasswordTooShort)),
        Err(e) => return Err(Refused::Failed(e.to_string())),
    };
    keyfile::write(&key_path(dir), &changed)
        .map_err(|e| Refused::Failed(format!("{e} Your password was not changed.")))?;
    info!("Password changed.");
    Ok(())
}

/// The recovery key again, for the password. `date` is today: the day the
/// sheet is made.
pub fn show_recovery_key(dir: &Path, password: &str, date: &str) -> Done<RecoveryKeyView> {
    let file = keyfile::read(&key_path(dir)).map_err(|e| Refused::Failed(e.to_string()))?;
    match file.unlock(password) {
        Ok(key) => Ok(view_of(&key, date)),
        Err(keyfile::Error::WrongPasswordOrDamaged) => Err(Refused::Problem(Problem::WrongPassword)),
        Err(e) => Err(Refused::Failed(e.to_string())),
    }
}

/// Whether an unprotected copy of the records is kept in the data folder.
pub fn unprotected_copy_kept(dir: &Path) -> Result<bool, String> {
    Ok(!dbfiles::unencrypted_copies(dir)?.is_empty())
}

/// Deletes the unprotected copies, once the protected records are open
/// with `key`. See `dbfiles::delete_unencrypted_copies`.
pub fn delete_unprotected_copy(dir: &Path, schema: &Schema, key: &RecordsKey) -> Result<usize, String> {
    let deleted = dbfiles::delete_unencrypted_copies(dir, schema, key)?;
    info!("Unprotected copies deleted: {}.", deleted.len());
    Ok(deleted.len())
}

// ---------------------------------------------------------------------------
// Starting again without the locked records.

/// Both the password and the recovery key are lost: sets the locked records
/// aside as `pitoolkit-locked-<stamp>.db`, with their log and key file
/// beside them under the same name, so the app starts again with no
/// records. Nothing is deleted except a restore that was waiting (a copy:
/// the backup it came from is not touched). On failure the files are moved
/// back. Returns the name the records were set aside as.
pub fn start_again(dir: &Path, stamp: &str) -> Result<String, String> {
    start_again_with(dir, stamp, &mut go_on)
}

pub(crate) fn start_again_with(dir: &Path, stamp: &str, hook: Hook) -> Result<String, String> {
    if dbfiles::unfinished_restore(dir).is_some() {
        return Err("A restore is part-way through, so the records could not be set aside. Nothing was changed.".into());
    }
    let base = dbfiles::kept_name_with(dir, dbfiles::SET_ASIDE_PREFIX, stamp);
    write_note(dir, Switched::StartedAgain, Some(&base))
        .map_err(|e| format!("PIToolkit could not write in its own folder ({e}). Nothing was changed."))?;
    let moving = match hook(Point::AgainNoted) {
        Ok(()) => set_aside(dir, &base, hook),
        Err(e) => Err((e, Moves::new())),
    };
    let moved = match moving {
        Ok(moved) => moved,
        Err((e, moved)) => {
            // Back as they were, last moved first.
            for (from, to) in moved.iter().rev() {
                let _ = fs::rename(to, from);
            }
            remove_note(dir);
            warn!("Setting the locked records aside failed; they were put back.");
            return Err(format!("The locked records could not be set aside ({e}). Nothing was changed."));
        }
    };
    let _ = write_note(dir, Switched::StartedAgain, None);
    if dbfiles::restore_pending(dir) {
        let _ = dbfiles::cancel_pending_restore(dir);
    }
    info!("Locked records set aside to start again: {} files.", moved.len());
    Ok(base)
}

type Moves = Vec<(PathBuf, PathBuf)>;

/// `dbfiles::move_new`, tried again for a moment when Windows refuses with
/// "access denied": a virus scanner or the search indexer may hold a file
/// just written, or a connection just closed may not have let go yet.
fn move_patiently(from: &Path, to: &Path) -> io::Result<()> {
    let mut tries = 0;
    loop {
        tries += 1;
        match dbfiles::move_new(from, to) {
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && tries < 20 => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            other => return other,
        }
    }
}

/// Moves the records' side files, then the records, then the key file, to
/// `base`. Idempotent, so the next start can finish it. On failure, the
/// moves made so far are returned with the error.
fn set_aside(dir: &Path, base: &str, hook: Hook) -> Result<Moves, (io::Error, Moves)> {
    let mut moved = Moves::new();
    let target = dir.join(base);
    let step = |from: PathBuf, to: PathBuf, moved: &mut Moves| -> io::Result<()> {
        if from.symlink_metadata().is_ok() {
            move_patiently(&from, &to)?;
            moved.push((from, to));
        }
        Ok(())
    };
    let records = live(dir);
    let result = (|| {
        // The log first: left behind, it would be applied to the new, empty records.
        for suffix in ["-wal", "-journal", "-shm"] {
            step(with_suffix(&records, suffix), with_suffix(&target, suffix), &mut moved)?;
        }
        hook(Point::AgainSidesMoved)?;
        step(records.clone(), target.clone(), &mut moved)?;
        hook(Point::AgainRecordsMoved)?;
        step(key_path(dir), companion_of(&target), &mut moved)?;
        hook(Point::AgainKeyMoved)?;
        Ok(())
    })();
    match result {
        Ok(()) => Ok(moved),
        Err(e) => Err((e, moved)),
    }
}

// ---------------------------------------------------------------------------
// Backups and restoring.

const PROTECTED_ONTO_PLAIN: &str = "This backup is protected by a password, and the records on this PC are not. This version of PIToolkit cannot yet ask for a backup's own password, so it cannot restore this one. Nothing was changed.";
const OTHER_KEY: &str = "This backup is protected by a different password from your records, or it is damaged. This version of PIToolkit cannot yet ask for a backup's own password, so it cannot restore this one. Nothing was changed.";

/// "Back up now" and the copy before an update: a checked copy of the
/// records in `folder`, as `file_name`. While protected (`key`), the copy is
/// encrypted with the same key and its key file is written beside it first
/// (`<file_name>.key`), so the password opens it on another PC. If either
/// cannot be written, neither is left. Without a key, exactly as before.
pub fn back_up(dir: &Path, folder: &Path, file_name: &str, schema: &Schema, key: Option<&RecordsKey>) -> Result<SavedCopy, String> {
    back_up_with(dir, folder, file_name, schema, key, &mut go_on)
}

pub(crate) fn back_up_with(
    dir: &Path,
    folder: &Path,
    file_name: &str,
    schema: &Schema,
    key: Option<&RecordsKey>,
    hook: Hook,
) -> Result<SavedCopy, String> {
    let Some(key) = key else {
        return dbfiles::copy_database_to_folder(dir, folder, file_name, schema, None);
    };
    let companion = companion_of(&folder.join(file_name));
    if !folder.is_dir() {
        // The copy gives its own message for a folder that cannot be reached.
        return dbfiles::copy_database_to_folder(dir, folder, file_name, schema, Some(key));
    }
    if companion.symlink_metadata().is_ok() {
        return Err(format!(
            "A file named \"{file_name}{}\" is already in that folder, so nothing was copied. Wait a moment and try again.",
            dbfiles::COMPANION_KEY_SUFFIX
        ));
    }
    write_backup_key_file(dir, &folder.join(file_name)).map_err(|e| format!("{e} Nothing was copied."))?;
    let copied = hook(Point::BackupKeyWritten)
        .map_err(|e| format!("The backup could not be written ({e}). Nothing was copied."))
        .and_then(|()| dbfiles::copy_database_to_folder(dir, folder, file_name, schema, Some(key)));
    if copied.is_err() {
        let _ = fs::remove_file(&companion);
    }
    copied
}

/// Writes the key file beside a backup about to be made at `backup`
/// (`<backup>.key`): a copy of the records' key file, so the same password
/// opens the backup. Refuses if anything is already there.
pub fn write_backup_key_file(dir: &Path, backup: &Path) -> Result<(), String> {
    let companion = companion_of(backup);
    if companion.symlink_metadata().is_ok() {
        return Err("A key file for a backup of that name is already in the folder.".into());
    }
    let file = keyfile::read(&key_path(dir)).map_err(|e| e.to_string())?;
    keyfile::write(&companion, &file).map_err(|e| {
        format!("The backup's key file could not be written ({e}). If the folder is on a network drive, check that the drive is connected.")
    })?;
    info!("Key file written beside a backup.");
    Ok(())
}

/// Removes the key file written by `write_backup_key_file` when the backup
/// itself could not be made. Only a key file for these records is removed.
pub fn remove_backup_key_file(dir: &Path, backup: &Path) {
    let companion = companion_of(backup);
    let ours = keyfile::read(&key_path(dir)).ok().map(|f| f.key_id());
    if ours.is_some() && keyfile::read(&companion).ok().map(|f| f.key_id()) == ours && !has_content(backup) {
        let _ = fs::remove_file(&companion);
    }
}

/// What restoring `source` would take, before anything is copied.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RestoreRoute {
    /// As before the password existed: a plain backup onto plain records,
    /// or a backup in the records' own key onto protected records.
    AsItIs,
    /// A plain backup onto protected records: encrypted into the records'
    /// key while it is staged, so the records are never plain on disk.
    IntoTheRecordsKey,
}

fn restore_route(dir: &Path, source: &Path, key: Option<&RecordsKey>) -> Result<RestoreRoute, String> {
    let protected_backup = looks_encrypted(source);
    match key {
        None if protected_backup => Err(PROTECTED_ONTO_PLAIN.into()),
        None => Ok(RestoreRoute::AsItIs),
        Some(_) if !protected_backup => {
            if dbfiles::is_plain_sqlite(source) {
                Ok(RestoreRoute::IntoTheRecordsKey)
            } else {
                // Not a database at all: the check says so in its own words.
                Ok(RestoreRoute::AsItIs)
            }
        }
        Some(_) => {
            // A key file beside the backup with another key ID settles it before any copying.
            let theirs = keyfile::read(&companion_of(source)).ok().map(|f| f.key_id());
            let ours = keyfile::read(&key_path(dir)).ok().map(|f| f.key_id());
            match (theirs, ours) {
                (Some(theirs), Some(ours)) if theirs != ours => Err(OTHER_KEY.into()),
                _ => Ok(RestoreRoute::AsItIs),
            }
        }
    }
}

/// Checks a backup the PI chose, as `dbfiles::check_backup`, refusing
/// plainly the cases that would need the backup's own password.
pub fn check_backup(dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo, String> {
    let route = restore_route(dir, source, key)?;
    let checked = dbfiles::check_backup(dir, source, schema, key);
    match (route, &checked, key) {
        (RestoreRoute::AsItIs, Err(_), Some(_)) if looks_encrypted(source) => Err(OTHER_KEY.into()),
        _ => checked,
    }
}

/// Stages a backup the PI chose, as `dbfiles::stage_restore`, encrypting a
/// plain backup into the records' key when they are protected, and refusing
/// plainly the cases that would need the backup's own password.
pub fn stage_restore(dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo, String> {
    match restore_route(dir, source, key)? {
        RestoreRoute::IntoTheRecordsKey => dbfiles::stage_restore_converted(dir, source, None, schema, key),
        RestoreRoute::AsItIs => {
            let staged = dbfiles::stage_restore(dir, source, schema, key);
            match (&staged, key) {
                (Err(_), Some(_)) if looks_encrypted(source) => Err(OTHER_KEY.into()),
                _ => staged,
            }
        }
    }
}

#[cfg(test)]
mod tests;
