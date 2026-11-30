//! The optional password for PIToolkit's records, worked out on the app's
//! data folder: deciding at start-up whether the records are locked,
//! unlocking them with the password or the recovery key, turning the
//! password on and off, changing it, showing the recovery key again, the
//! unprotected copy kept after turning it on, starting again when both the
//! password and the recovery key are lost, backups made while protected and
//! restoring a protected backup anywhere (`restore.rs`), and what the shell
//! holds between commands (`session.rs`).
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
//! | `pitoolkit-unprotected-copy.txt` | the name of the unprotected copy kept by the last turn-on |
//! | `pitoolkit-before-encryption-….db` | the unprotected copy kept after turning the password on |
//! | `pitoolkit-before-restore-….db` (+ `.key`) | records kept by a restore or by turning the password off, or the copy a switch made when the records file went meanwhile |
//! | `pitoolkit-locked-….db` (+ `.key`) | records set aside to start again |
//! | `pitoolkit-converting.db` and other working copies | removed at every start (`dbfiles::remove_working_copies`) |
//!
//! # The one rule when the records file is missing
//!
//! **When there is any sign of a password and the records file is missing
//! or empty, PIToolkit creates nothing, removes nothing, sets nothing aside,
//! and says the records are missing.** A sign of a password is a key file in
//! any state, a key file being written (`.new`), a switch note for the
//! password (on, off, a protected restore), or a copy a switch made of the
//! records waiting to be put in place ([`password_evidence`]). A security
//! program may have taken the file for a while; anything made, removed or
//! set aside meanwhile could cost the password or the only copy.
//! [`records_missing`] decides it, and every step that looks at the records
//! file asks it first: [`start_up`] (and so `lock_now`), [`open`] after the
//! password, [`unlock_with_recovery_key`], [`restore_on_start`],
//! [`finish_restore`], [`unfinished_restore`], [`cancel_restore`],
//! [`check_backup`] and [`stage_restore`] (a plain backup is refused), and
//! [`stage_backup`] (only a backup made with the records' own key file is
//! restored in their place), [`take_switch_note`] (the note stays) and
//! [`delete_unprotected_copy`]. `dbfiles::remove_working_copies` keeps every
//! working copy then too.
//!
//! **Nothing makes a records file.** The shell asks the SQL plugin to load
//! the records (which makes the file if there is none) only in
//! `RecordsLock::NoKeyNeeded`, which only start-up's answer ([`start`]) gives,
//! and only with no sign of a password beside a missing or empty file
//! (`Session::opened_by_shell`). After a key was used, the shell opens the
//! records itself, encrypted or plain, with functions that refuse a missing
//! or empty file and never make one (`dbfiles::open_records_pool_as_they_are`,
//! `dbfiles::open_plain_pool`); `Session::after_open` decides which.
//!
//! Two things go ahead, because the PI asked for them on the missing-records
//! screen and confirmed: a restore of a backup made with the records' own key
//! file (it was copied from a backup that is still there), and starting
//! again, which sets aside the key file, and keeps a copy a switch made of
//! the records under the set-aside name. After a restore was tried, the
//! answer is "missing" again whenever the file is still missing or empty
//! beside a sign of a password, however the attempt went ([`open`],
//! [`start`]); a backup that failed stays waiting, and cancelling it keeps the
//! key file. A restore that has already moved the records aside
//! (`dbfiles::unfinished_restore` with a kept file) is not "missing": the
//! records are in the kept file, the key is held, nothing is opened, and the
//! start-up screen offers to finish or undo it. `tests/rule.rs` walks each
//! of the three to the next start and the one after.
//!
//! # Every step completes or changes nothing
//!
//! Each function that changes anything either finishes or undoes what it
//! did, and returns a message that says which. Where undoing itself fails,
//! the message says where each file now is, and never "Nothing was changed".
//! A stop at any point (a power cut, the app killed) is put right by
//! [`start_up`] at the next start, by looking at what is on disk and at the
//! switch note:
//!
//! - **Turning on** stages an encrypted copy, writes the switch note, writes
//!   the key file as `.new` and only then renames it into place. Until the
//!   rename, the next start finds an encrypted staged copy and no key file,
//!   and undoes it all: the records are plain, as they were, and a one-time
//!   notice says protection was not turned on. After it, the records are
//!   locked; the password opens them and puts the encrypted copy in place,
//!   keeping the plain records as the unprotected copy.
//! - **Restoring a protected backup onto unprotected records** goes the same
//!   way, with the backup's own key file (`restore.rs`).
//! - **Turning off** stages a plain copy and writes the switch note. The next
//!   start puts it in place without the key, only when the note says so and
//!   the encrypted records were closed cleanly (no log beside them), then
//!   moves the key file beside the kept encrypted records. If a log was left
//!   beside them, the records are locked once more, and the password
//!   finishes the switch. A copy made from the records with no note to match
//!   is a leftover and is removed, never put in place.
//! - **Starting again** writes the switch note naming where the records go,
//!   moves a waiting restore or switch aside first, then the log, the
//!   records and the key file. The next start finishes the moves, or puts
//!   them all back if it cannot; until one of the two has worked, the
//!   records are not opened.
//! - **A leftover `.new` key file** is removed only after the turn-on check
//!   above has looked at the records' header and the staged copy, so a
//!   turn-on that stopped part-way is undone as a whole.
//!
//! # Secrets
//!
//! No function logs a password, a key or any part of one, and no message
//! holds one. The keys this crate holds are kept in buffers that are wiped
//! when dropped, and are copied from one crate's form to the other's
//! without an unwiped copy on the way. Not everything can be wiped, and it
//! is said where it happens: the shell's command arguments (`session.rs`),
//! the key text the records' connection pool keeps in its options for as
//! long as the records are open (`dbfiles::open_records_pool`), and the
//! short-lived text of the recovery key while it is turned into groups
//! (`keyfile`). All of these are in memory only. The tests search every log
//! line and every message for the test passwords and the keys' bytes.

mod restore;
mod session;

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use dbfiles::{DatabaseInfo, DatabaseStatus, RestoreOutcome, SavedCopy, Schema, DATABASE_FILE, STAGED_FILE};
use log::{info, warn};
use serde::Serialize;
use zeroize::Zeroize;

pub use dbfiles::RecordsKey;
pub use keyfile::MIN_PASSWORD_CHARS;
pub use restore::{
    backup_needs_key, open_backup, stage_backup, BackupAnswer, BackupKey, BackupNeeds, NOT_READABLE_AS_IT_IS,
    OPENS_WITH_ITS_OWN_KEY,
};
pub use session::lock_session;
pub use session::{wipe, Next, RecordsLock, Session, BUSY, HELD, NOT_WHERE_KEPT, STOPPED};

/// The key file beside the records.
pub const KEY_FILE: &str = keyfile::KEY_FILE;
/// Which switch was made, kept until it has been reported once. While
/// starting again is moving files, a second line names where they go.
pub const SWITCH_NOTE: &str = "pitoolkit-password-switch.txt";
/// The name of the unprotected copy the last turn-on kept: the only file
/// "Delete the unprotected copy" ever deletes.
pub const UNPROTECTED_NOTE: &str = "pitoolkit-unprotected-copy.txt";
/// A key file found beside records that are not encrypted, or one replaced
/// by the recovery key, set aside rather than deleted:
/// `pitoolkit-key-set-aside-YYYYMMDD-HHMMSS.json`.
pub const SET_ASIDE_KEY_PREFIX: &str = "pitoolkit-key-set-aside-";
/// A restore or switch that was waiting when the PI started again is held
/// under the set-aside name with this ending while the records are moved,
/// and removed once they are (it is a copy).
const WAITING_SUFFIX: &str = ".waiting";
/// The name of the backup the held copy came from, beside it.
const WAITING_INFO_SUFFIX: &str = ".waiting.txt";
/// `dbfiles`' note of the backup a staged copy came from.
const STAGED_INFO: &str = "pitoolkit-restore-staged.txt";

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

impl KeyFileState {
    /// The fixed word the support file uses.
    pub fn word(self) -> &'static str {
        match self {
            KeyFileState::Ok => "ok",
            KeyFileState::Missing => "missing",
            KeyFileState::Damaged => "damaged",
            KeyFileState::Newer => "newer",
        }
    }
}

/// A switch made before the last restart, as the switch note names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Switched {
    On,
    Off,
    StartedAgain,
    /// Turning on stopped before the key file was in place and was undone
    /// at the next start: the records are as they were, not protected.
    OnUndone,
    /// Restoring a protected backup onto unprotected records stopped before
    /// the key file was in place and was undone, or its copy was gone at the
    /// next start; or, on a protected install, a waiting copy with nothing
    /// to say what it was for was removed: the backup was not restored.
    RestoreUndone,
    /// The password was to be turned off, but the plain copy was gone at the
    /// next start: the records are still protected.
    OffUndone,
    /// Started again: the PI's own records, which were not protected, were
    /// set aside.
    StartedAgainOwn,
    /// Started again with the records file missing: only its key file was
    /// set aside.
    StartedAgainMissing,
    /// Started again with the records file missing: its key file was set
    /// aside, with the copy of the records a change to the password had made.
    StartedAgainCopy,
    /// As `StartedAgainCopy`, but the copy could not be given the set-aside
    /// name: it stays beside the set-aside key file under its `.waiting`
    /// name, which Settings does not list.
    StartedAgainCopyWaiting,
    /// A protected backup is being restored onto unprotected records. Never
    /// reported: the start-up screen reports the restore itself.
    #[serde(skip)]
    RestoreProtected,
}

impl Switched {
    fn word(self) -> &'static str {
        match self {
            Switched::On => "on",
            Switched::Off => "off",
            Switched::StartedAgain => "started-again",
            Switched::StartedAgainOwn => "started-again-own",
            Switched::StartedAgainMissing => "started-again-missing",
            Switched::StartedAgainCopy => "started-again-copy",
            Switched::StartedAgainCopyWaiting => "started-again-copy-waiting",
            Switched::OnUndone => "on-undone",
            Switched::RestoreUndone => "restore-undone",
            Switched::OffUndone => "off-undone",
            Switched::RestoreProtected => "restore-protected",
        }
    }
    fn from_word(word: &str) -> Option<Switched> {
        [
            Switched::On,
            Switched::Off,
            Switched::StartedAgain,
            Switched::StartedAgainOwn,
            Switched::StartedAgainMissing,
            Switched::StartedAgainCopy,
            Switched::StartedAgainCopyWaiting,
            Switched::OnUndone,
            Switched::RestoreUndone,
            Switched::OffUndone,
            Switched::RestoreProtected,
        ]
        .into_iter()
        .find(|s| s.word() == word)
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
    /// A password was set, but the records file is not there (or is empty):
    /// a security program may have moved it. Nothing is opened, so no new,
    /// empty records are made, and the key file is left as it is.
    Missing { key_file: KeyFileState, key_id: Option<String> },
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
    /// The password, or the recovery key, does not open the chosen backup.
    NotForThisBackup,
    /// The password or recovery key is right, but the records file is
    /// damaged: it was not opened, and a restore is offered.
    RecordsDamaged,
    /// A password was set, but the records file is missing or empty: nothing
    /// was opened or changed, and the screens show the missing-records screen.
    RecordsMissing,
    /// The recovery key did not open the records, and their key file is
    /// damaged or gone, so it cannot be told whether the key is for other
    /// records or the records file is damaged.
    NotForTheseOrDamaged,
}

/// Why a step did not happen: an answer the screens expect, or a failure
/// with a message to show, which says what was changed, if anything.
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
/// `{ ok: true }`, `{ ok: true, key }`, `{ ok: true, info }` or `{ ok: false, problem }`.
#[derive(Debug, Serialize)]
pub struct Reply {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub problem: Option<Problem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<RecoveryKeyView>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub info: Option<DatabaseInfo>,
}

impl Reply {
    pub fn ok() -> Reply {
        Reply { ok: true, problem: None, key: None, info: None }
    }
    pub fn problem(problem: Problem) -> Reply {
        Reply { ok: false, problem: Some(problem), key: None, info: None }
    }
    pub fn key(key: RecoveryKeyView) -> Reply {
        Reply { ok: true, problem: None, key: Some(key), info: None }
    }
    pub fn info(info: DatabaseInfo) -> Reply {
        Reply { ok: true, problem: None, key: None, info: Some(info) }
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
    /// While locked: what is locked is a protected backup waiting to be
    /// restored onto the PI's own records, which are not protected.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub restore_waiting: bool,
    /// With `restore_waiting`: the password it waits for is the new one the
    /// PI chose when they opened the backup with its recovery key, not the
    /// backup's own.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub restore_new_password: bool,
    /// While missing: a copy PIToolkit made of the records when the password
    /// was being turned on or off is waiting in the data folder.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub copy_waiting: bool,
}

/// The recovery key as it is shown and printed. Its groups are wiped when
/// it is dropped, and `{:?}` does not show them. (Once serialised to the
/// screens as JSON, that text belongs to the shell's IPC and is not wiped.)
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

/// The records key in the form the records file takes it, copied straight
/// into its wiped buffer.
fn records_key(key: &keyfile::RecordsKey) -> RecordsKey {
    RecordsKey::copy_of(key.as_bytes())
}

// ---------------------------------------------------------------------------
// Failure injection, for the tests.

/// The points between the steps, where the tests make a step fail (the
/// function must then undo what it did, or say where things are) or stop
/// the program (the next start must put things right). Each is named after
/// the step just done, except `Cancel` and `MoveBack`, which come just
/// before a waiting copy is removed and before a file is moved back.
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
    AgainWaitingHeld,
    AgainSidesMoved,
    AgainRecordsMoved,
    AgainKeyMoved,
    StaleKeyChecked,
    BackupKeyWritten,
    RestoreStaged,
    RestoreNoted,
    RestoreKeyWritten,
    RestoreKeyCommitted,
    /// Just before a waiting copy is removed (a cancel).
    Cancel,
    /// Just before a file moved by starting again is moved back.
    MoveBack,
    /// Just before the unprotected copy is deleted.
    Delete,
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

fn name_of(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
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

/// Has something in it and starts like plain SQLite.
fn plain(path: &Path) -> bool {
    has_content(path) && dbfiles::is_plain_sqlite(path)
}

/// True when the file looks like an encrypted records file, judged without
/// the key: not plain SQLite, a whole number of 4 KiB pages (SQLCipher 4's
/// page size), a first page that is not all zeros, and not a plain SQLite
/// header with only its first bytes damaged (bytes 21 to 23 of a SQLite
/// header are always 64, 32, 32; in an encrypted file they are random).
/// A damaged plain file can still look like this; see [`lock_now`] for why
/// that does not show the password screen to a PI who never set one.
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
///
/// `dbfiles` writes the note naming where the copy came from, flushed to
/// disk, before the copy takes its waiting name, so a copy with no readable
/// note is one whose note was lost (a power cut on an older build, a disk
/// fault). It is then taken for a switch's copy, never for a backup the PI
/// chose, so the one rule keeps it while the records are missing; except
/// beside the note of a protected restore (the copy is that backup's), and
/// for a plain copy with no sign of a password at all (a restore on an
/// install without one, as before the password existed).
fn switch_staged(dir: &Path) -> bool {
    if !dbfiles::restore_pending(dir) {
        return false;
    }
    match staged_from(dir) {
        Some(from) => from == DATABASE_FILE,
        None => {
            let note = read_note(dir).map(|n| n.0);
            note != Some(Switched::RestoreProtected)
                && (not_plain(&staged(dir))
                    || key_path(dir).exists()
                    || keyfile::new_path(&key_path(dir)).exists()
                    || matches!(note, Some(Switched::On | Switched::Off)))
        }
    }
}

/// The first line of the note beside the waiting copy, naming where it came
/// from, when it can be read.
fn staged_from(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join(STAGED_INFO)).ok()?;
    text.lines().next().map(str::trim).filter(|l| !l.is_empty()).map(String::from)
}

/// Nothing has been moved by a restore: the records, if any, are still in place.
fn nothing_moved(dir: &Path) -> bool {
    dbfiles::unfinished_restore(dir).is_none_or(|u| u.kept.is_none())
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

fn note_is(dir: &Path, switched: Switched) -> bool {
    matches!(read_note(dir), Some((s, None)) if s == switched)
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

/// A protected restore's note is used up once that restore is in place (its
/// key file, encrypted records, nothing waiting): removed, so it can never
/// later be taken to say whose key file is in place. The start-up screen
/// reports the restore from its outcome.
fn note_used_up(dir: &Path) {
    if note_is(dir, Switched::RestoreProtected) && key_path(dir).exists() && not_plain(&live(dir)) && !dbfiles::restore_pending(dir) {
        remove_note(dir);
    }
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

/// Removes the restore or switch waiting for the next start, after the
/// hook's `Cancel` point. The backup it came from is not touched.
fn cancel_waiting(dir: &Path, hook: Hook) -> Result<(), String> {
    if !dbfiles::restore_pending(dir) {
        return Ok(());
    }
    hook(Point::Cancel).map_err(|e| format!("The copy waiting to be put in place could not be removed ({e})."))?;
    dbfiles::cancel_pending_restore(dir)
}

/// What is said when a copy PIToolkit made could not be removed.
fn copy_left_behind() -> String {
    format!(
        "A copy PIToolkit made, \"{STAGED_FILE}\", could not be removed from its folder; it is never put in place, and PIToolkit removes it when it next opens."
    )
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
    // Before anything else is decided: the working copies a stop part-way
    // left behind. One can be a whole unprotected copy of protected records.
    let copies = dbfiles::remove_working_copies(dir);
    if copies.removed > 0 {
        info!("Working copies left by a stop part-way were removed.");
    }
    if copies.left > 0 {
        warn!("Working copies left by a stop part-way are still in the data folder; they are tried again at the next start.");
    }

    // Starting again stopped part-way: finish moving the records aside, or
    // put everything back if that cannot be done.
    if let Some((Switched::StartedAgain, Some(base))) = read_note(dir) {
        resume_start_again(dir, &base, hook);
    }
    if starting_again_stuck(dir).is_some() {
        // Nothing else is touched until the moves are finished or undone.
        return lock_now(dir);
    }
    // The one rule: with a sign of a password and no records, nothing below
    // runs (no undo, no tidying, no copy removed or put in place, no key
    // file set aside). The missing-records screen says so.
    if records_missing(dir) {
        info!("A password was set, but the records file is missing or empty; nothing was changed.");
        return lock_now(dir);
    }

    // Turning on, or restoring a protected backup onto unprotected records,
    // stopped before the key file was in place: undo it all.
    let key = key_path(dir);
    // (A protected restore may also have been made onto records that were
    // damaged, so not plain; its note says so.)
    let onto_unprotected = !not_plain(&live(dir)) || note_is(dir, Switched::RestoreProtected);
    // Never while the records file is missing beside a switch's copy: the
    // copy could then be the only one (the one rule, above).
    let copy_alone = switch_copy_waiting(dir) && !has_content(&live(dir));
    if !key.exists() && not_plain(&staged(dir)) && onto_unprotected && nothing_moved(dir) && !copy_alone {
        undo_turn_on(dir, hook);
    }
    // Only now, with the records' header and the staged copy looked at.
    if matches!(keyfile::tidy(&key), Ok(keyfile::Tidied::RemovedLeftover)) {
        info!("A key file left half-written was removed.");
    }

    // A copy made from the records that no switch note asks for (a switch
    // that failed, or was undone, and whose copy could not be removed then)
    // is never put in place: it is removed now. Never while the records
    // file is missing or empty: the copy could then be the only one, and the
    // start-up screens offer it instead.
    if switch_staged(dir) && nothing_moved(dir) && has_content(&live(dir)) {
        let plain = dbfiles::is_plain_sqlite(&staged(dir));
        let asked = if plain { note_is(dir, Switched::Off) } else { note_is(dir, Switched::On) };
        if !asked {
            // With nothing to say what it was, beside protected records, it
            // can be a backup the PI chose whose note was lost: they are told
            // it was not restored.
            let chosen = staged_from(dir).is_none() && read_note(dir).is_none() && !plain && not_plain(&live(dir));
            match cancel_waiting(dir, hook) {
                Ok(()) if chosen => {
                    let _ = write_note(dir, Switched::RestoreUndone, None);
                    info!("A copy with nothing to say what it was for was removed.");
                }
                Ok(()) => info!("A copy left by a change to the password that did not happen was removed."),
                Err(_) => warn!("A copy left by a change to the password that did not happen could not be removed."),
            }
        }
    }

    // Turning off: the plain copy goes in place without the key, when the
    // switch note says so and the encrypted records were closed cleanly.
    let records = live(dir);
    let off_waiting = key.exists()
        && note_is(dir, Switched::Off)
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

    // A stop just after a protected restore was put in place leaves its note.
    note_used_up(dir);

    stale_key_aside(dir, stamp, hook);
    lock_now(dir)
}

/// What start-up does with a key file beside plain records, for the shell
/// when it opens plain records put back in the same session (`ensure_open`),
/// so turning the password on then is not refused as "already protected".
pub fn set_aside_stale_key(dir: &Path, stamp: &str) {
    stale_key_aside(dir, stamp, &mut go_on)
}

/// A key file beside records that are not encrypted belongs to nothing
/// here. It is set aside, not deleted. Only beside records that are there
/// and plain: a records file that is missing for one start (a security
/// program holding it) must not cost the password.
fn stale_key_aside(dir: &Path, stamp: &str, hook: Hook) {
    let key = key_path(dir);
    let encrypted_waiting = staged(dir).exists() && !dbfiles::is_plain_sqlite(&staged(dir));
    if key.exists() && plain(&live(dir)) && !encrypted_waiting && dbfiles::unfinished_restore(dir).is_none() {
        let _ = hook(Point::StaleKeyChecked);
        match move_patiently(&key, &set_aside_key_name(dir, stamp)) {
            Ok(()) => info!("A key file beside records that are not encrypted was set aside."),
            Err(_) => warn!("A key file beside records that are not encrypted could not be set aside."),
        }
    }
}

/// Whether the records are locked, from what is on disk now.
///
/// Records count as locked only with evidence that a password was set: a
/// key file in any state, a key file being written, or a switch note for
/// the password. Without it, a records file that cannot be read is left to
/// the start-up check's damaged-records screen, as before the password
/// existed, which offers the recovery key for the rare protected records
/// whose key file has vanished.
pub fn lock_now(dir: &Path) -> Lock {
    let key = key_path(dir);
    if starting_again_stuck(dir).is_some() {
        let (key_file, key_id) = key_file_state(dir);
        return Lock::Locked { key_file, key_id };
    }
    if records_missing(dir) {
        return missing_lock(dir);
    }
    if key.exists() {
        if dbfiles::records_encrypted_on_disk(dir) {
            let (key_file, key_id) = key_file_state(dir);
            return Lock::Locked { key_file, key_id };
        }
        return Lock::Off;
    }
    if password_evidence(dir) && looks_encrypted(&live(dir)) {
        return Lock::Locked { key_file: KeyFileState::Missing, key_id: None };
    }
    Lock::Off
}

/// Something on disk says a password was set: a key file in any state, a
/// key file being written, a switch note for the password, or a copy a
/// switch made of the records waiting to be put in place.
pub fn password_evidence(dir: &Path) -> bool {
    let key = key_path(dir);
    key.exists()
        || keyfile::new_path(&key).exists()
        || matches!(read_note(dir), Some((Switched::On | Switched::Off | Switched::RestoreProtected, _)))
        || switch_copy_waiting(dir)
}

/// A copy a switch (turning the password on or off) made of the records
/// themselves is waiting to be put in place. Not after a finished start
/// again (an earlier test build left the copy behind then): the records it
/// was made from were set aside on purpose, and are kept.
fn switch_copy_waiting(dir: &Path) -> bool {
    dbfiles::restore_pending(dir) && switch_staged(dir) && !started_again(dir)
}

/// The switch note says a start again finished: the records were set aside
/// on purpose.
fn started_again(dir: &Path) -> bool {
    matches!(
        read_note(dir),
        Some((
            Switched::StartedAgain
                | Switched::StartedAgainOwn
                | Switched::StartedAgainMissing
                | Switched::StartedAgainCopy
                | Switched::StartedAgainCopyWaiting,
            None
        ))
    )
}

/// A backup the PI chose is waiting to be restored: a copy of a file that is
/// still where they chose it.
fn chosen_restore_waiting(dir: &Path) -> bool {
    dbfiles::restore_pending(dir) && !switch_staged(dir)
}

/// A restore stopped after moving the records aside: they are in a kept
/// file, which the start-up screen offers to put back.
fn restore_moved_records(dir: &Path) -> bool {
    dbfiles::unfinished_restore(dir).is_some_and(|u| u.kept.is_some())
}

/// The records file is missing or empty beside a sign of a password, and no
/// restore has moved the records aside. A backup the PI chose may be waiting
/// in their place ([`records_missing`] is then false).
fn missing_here(dir: &Path) -> bool {
    password_evidence(dir) && !has_content(&live(dir)) && !restore_moved_records(dir)
}

/// The one rule (see the crate's documentation): a password was set, and
/// the records file is missing or empty, with no backup the PI chose
/// waiting in its place and no restore part-way. Then nothing is created,
/// removed or set aside, and the answer is "missing".
pub fn records_missing(dir: &Path) -> bool {
    missing_here(dir) && !chosen_restore_waiting(dir)
}

/// What a restore is refused with while the records are missing.
const PLAIN_WHILE_MISSING: &str = "This backup is not protected by a password. Restoring it now would leave PIToolkit without your password, and the password would then not open your protected records if they come back. Put the records file back and choose Try again; or, if your records are gone for good, choose Start again, then restore this backup from Settings. Nothing was changed.";
const COPY_WAITING_WHILE_MISSING: &str = "PIToolkit is keeping a copy of your records that it made while changing the password, so no backup can be restored in their place now. Put the records file back and choose Try again; or, if your records are gone for good, choose Start again: the copy is kept, and you can restore from Settings. Nothing was changed.";
pub(crate) const OTHER_PASSWORD_WHILE_MISSING: &str = "This backup was made with a different password from the one on this PC. To restore it, choose Start again first: then restore it from Settings. Nothing was changed.";
pub(crate) const CANNOT_TELL_WHILE_MISSING: &str = "PIToolkit cannot tell whether this backup was made with your password, because the key file of your records is not here. Put the records file back and choose Try again; or, if your records are gone for good, choose Start again, then restore this backup from Settings. Nothing was changed.";

/// A plain backup, or any backup while a switch's copy is kept, refused
/// while the records are missing: `None` when the restore may go ahead, or
/// when `source` is not plain SQLite (then `dbfiles::check_backup` says
/// what it really is: cut short, damaged, or not a backup at all; without a
/// key it never stages one that is not plain).
fn refused_while_missing(dir: &Path, source: &Path) -> Option<&'static str> {
    if !missing_here(dir) {
        return None;
    }
    if switch_copy_waiting(dir) {
        return Some(COPY_WAITING_WHILE_MISSING);
    }
    dbfiles::is_plain_sqlite(source).then_some(PLAIN_WHILE_MISSING)
}

/// While locked, with a protected backup waiting: the password it waits for
/// is the one the PI chose with the backup's recovery key.
pub fn restore_wants_new_password(dir: &Path) -> bool {
    fs::read_to_string(dir.join(SWITCH_NOTE))
        .is_ok_and(|t| t.lines().nth(1).map(str::trim) == Some(NEW_PASSWORD_LINE))
}

/// The second line of the switch note for a protected restore opened with
/// the backup's recovery key and a new password.
pub(crate) const NEW_PASSWORD_LINE: &str = "new-password";

/// While locked: a protected backup waits to be restored onto the PI's own
/// records, which are not protected (what "Start again" would set aside).
pub fn protected_restore_waiting(dir: &Path) -> bool {
    note_is(dir, Switched::RestoreProtected) && plain(&live(dir)) && dbfiles::restore_pending(dir)
}

/// Undoes a turn-on (or a protected restore onto unprotected records) that
/// stopped before its key file was in place, and leaves a note for the
/// one-time notice that says so.
fn undo_turn_on(dir: &Path, hook: Hook) {
    let _ = fs::remove_file(keyfile::new_path(&key_path(dir)));
    let undone = match read_note(dir) {
        // Starting again happened after it (an earlier test build left this
        // behind): that is what is reported.
        _ if started_again(dir) => None,
        Some((Switched::RestoreProtected, _)) => Some(Switched::RestoreUndone),
        Some((Switched::On, _)) => Some(Switched::OnUndone),
        // Only a copy noted as made from the records is a turn-on's: one
        // whose note was lost may be a backup the PI chose.
        _ if staged_from(dir).as_deref() == Some(DATABASE_FILE) => Some(Switched::OnUndone),
        _ => Some(Switched::RestoreUndone),
    };
    if cancel_waiting(dir, hook).is_err() {
        warn!("A change to the password that had not finished could not be undone yet; it is tried again at the next start.");
        return;
    }
    if let Some(undone) = undone {
        let _ = write_note(dir, undone, None);
    }
    info!("A change to the password had not finished; it was undone and the records are as they were.");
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
    // While starting again moves files, and while the records file is
    // missing or empty beside a sign of a password (the note can be that
    // sign, or say how a restore that moved the records aside ends), it stays.
    if moving.is_some() || (password_evidence(dir) && !has_content(&live(dir))) {
        return None;
    }
    let protected = key_path(dir).exists() && not_plain(&live(dir));
    let not_protected = !key_path(dir).exists() && !not_plain(&live(dir));
    let reported = match switched {
        // A turn-on, a turn-off or a protected restore the PI was told would
        // happen, and that did not: said once, like the rest.
        Switched::On if not_protected => Some(Switched::OnUndone),
        Switched::On => protected.then_some(Switched::On),
        Switched::Off if protected => Some(Switched::OffUndone),
        Switched::RestoreProtected if not_protected => Some(Switched::RestoreUndone),
        // Done: the start-up screen reports the restore itself.
        Switched::RestoreProtected => None,
        Switched::Off
        | Switched::StartedAgain
        | Switched::StartedAgainOwn
        | Switched::StartedAgainMissing
        | Switched::StartedAgainCopy
        | Switched::StartedAgainCopyWaiting
        | Switched::OnUndone => not_protected.then_some(switched),
        Switched::RestoreUndone => (not_protected || protected).then_some(switched),
        Switched::OffUndone => protected.then_some(switched),
    };
    remove_note(dir);
    reported
}

// ---------------------------------------------------------------------------
// Unlocking.

/// The records key from the password. A damaged or missing key file is
/// `WrongPassword` too (the screens offer the recovery key for both).
pub fn unlock(dir: &Path, password: &str) -> Done<RecordsKey> {
    if let Some(message) = starting_again_stuck(dir) {
        return Err(Refused::Failed(message));
    }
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
/// key file is written afresh. The typed key is accepted whenever it opens
/// the records themselves, whatever the key file says: a key file that is
/// missing, damaged, for some other key, or from a newer version does not
/// stand in the way. Such a key file is set aside (copied under a
/// `pitoolkit-key-set-aside-…` name), never deleted, before the new one
/// replaces it. `stamp` names it. Nothing is written until the key has been
/// checked against the records.
pub fn unlock_with_recovery_key(dir: &Path, schema: &Schema, typed: &str, new_password: &str, stamp: &str) -> Done<RecordsKey> {
    unlock_with_recovery_key_with(dir, schema, typed, new_password, stamp, &mut go_on)
}

pub(crate) fn unlock_with_recovery_key_with(
    dir: &Path,
    schema: &Schema,
    typed: &str,
    new_password: &str,
    stamp: &str,
    hook: Hook,
) -> Done<RecordsKey> {
    if let Some(message) = starting_again_stuck(dir) {
        return Err(Refused::Failed(message));
    }
    if records_missing(dir) {
        info!("The recovery key was not tried: the records file is missing.");
        return Err(Refused::Problem(Problem::RecordsMissing));
    }
    let key = match keyfile::RecordsKey::from_recovery_key(typed) {
        Ok(key) => key,
        Err(keyfile::Error::RecoveryKey(_)) => return Err(Refused::Problem(Problem::NotARecoveryKey)),
        Err(e) => return Err(Refused::Failed(e.to_string())),
    };
    if keyfile::check_password(new_password).is_err() {
        return Err(Refused::Problem(Problem::PasswordTooShort));
    }
    // The records themselves must open with it: the encrypted file, or the
    // encrypted copy waiting to be put in place.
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
    // The key is the one the key file holds, but the records do not open
    // with it: they are damaged. `open` says so and offers a restore.
    let damaged = !fits && target.is_some() && keyfile::read(&key_path(dir)).is_ok_and(|f| f.key_id() == key.key_id());
    if damaged {
        info!("The recovery key is right, but the records file is damaged.");
    }
    let fits = fits || damaged;
    if !fits {
        // With no key file to go by, a key that does not open records that
        // are there may still be theirs: the file itself may be damaged.
        if target.is_some() && keyfile::read(&key_path(dir)).is_err() {
            info!("A recovery key did not open these records, and their key file cannot be read.");
            return Err(Refused::Problem(Problem::NotForTheseOrDamaged));
        }
        info!("A recovery key that does not open these records was refused.");
        return Err(Refused::Problem(Problem::NotForTheseRecords));
    }
    hook(Point::RecoverChecked).map_err(|e| Refused::Failed(nothing_changed_io(&e)))?;
    // A key file that is not this key's (another key, damaged, or newer) is
    // kept under another name before it is replaced.
    let path = key_path(dir);
    let ours = keyfile::read(&path).is_ok_and(|f| f.key_id() == key.key_id());
    if path.exists() && !ours {
        let aside = set_aside_key_name(dir, stamp);
        copy_synced(&path, &aside).map_err(|e| {
            // A part-written copy is not kept: the key file itself is untouched.
            let _ = fs::remove_file(&aside);
            Refused::Failed(format!(
                "The key file could not be kept before it was replaced ({e}). Your records were not opened and nothing was changed. Try again."
            ))
        })?;
        info!("A key file that was not for these records was set aside before a new one was written.");
    }
    let file = keyfile::KeyFile::create(&key, new_password).map_err(|e| Refused::Failed(e.to_string()))?;
    keyfile::write(&path, &file).map_err(|e| {
        Refused::Failed(format!("{e} Your records were not opened, and your password was not changed. Try again."))
    })?;
    let _ = hook(Point::RecoverKeyWritten);
    info!("Records opened with the recovery key; a new key file was written.");
    Ok(records_key(&key))
}

fn copy_synced(from: &Path, to: &Path) -> io::Result<()> {
    let mut source = File::open(from)?;
    let mut dest = OpenOptions::new().write(true).create_new(true).open(to)?;
    io::copy(&mut source, &mut dest)?;
    dest.sync_all()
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
    /// The key is right, but the records file is damaged and was not
    /// opened. The screens offer a restore.
    pub damaged: bool,
    /// A password was set, but the records file is missing or empty: nothing
    /// was opened, made, removed or set aside (see "The one rule").
    pub missing: bool,
}

/// After unlocking: the keyed start-up check, then a restore or a switch
/// waiting for the key is put in place, and checked again. Changes nothing
/// if the key does not open the records.
pub fn open(dir: &Path, schema: &Schema, stamp: &str, key: &RecordsKey) -> Result<Opened, String> {
    open_with(dir, schema, stamp, key, &mut go_on)
}

pub(crate) fn open_with(dir: &Path, schema: &Schema, stamp: &str, key: &RecordsKey, hook: Hook) -> Result<Opened, String> {
    if let Some(message) = starting_again_stuck(dir) {
        return Err(message);
    }
    // The records file went after start-up (while the password screen was
    // showing): the one rule. Nothing is opened, so the SQL plugin is never
    // asked to make new records, and the key file stays.
    if records_missing(dir) {
        warn!("The password is right, but the records file is missing or empty; nothing was opened.");
        return Ok(Opened::missing());
    }
    // A restore the PI chose is judged by its own copy, not by the records
    // it replaces, which may be the reason for it (damaged records).
    let chosen_restore = dbfiles::restore_pending(dir) && !switch_staged(dir);
    if !chosen_restore {
        if let Some(damaged) = damaged_or_usable(dir, schema, key, None)? {
            return Ok(damaged);
        }
    }
    let mut outcome = None;
    if dbfiles::restore_pending(dir) {
        let switch = switch_staged(dir);
        let turning_on = !dbfiles::is_plain_sqlite(&staged(dir));
        let asked = note_is(dir, if turning_on { Switched::On } else { Switched::Off });
        if switch && !asked && nothing_moved(dir) && has_content(&live(dir)) {
            // A copy no switch asks for: never put in place.
            cancel_waiting(dir, hook).map_err(|e| {
                format!("{e} {} Your records were not opened. Close PIToolkit and open it again.", copy_left_behind())
            })?;
            info!("A copy left by a change to the password that did not happen was removed.");
        } else {
            let applied = dbfiles::apply_pending_restore(dir, schema, stamp, Some(key));
            let _ = hook(Point::OnApplied);
            outcome = match applied {
                Some(RestoreOutcome::Applied { kept_as, .. }) if switch => {
                    if turning_on {
                        if let Some(kept) = kept_as.as_deref() {
                            if write_synced(&dir.join(UNPROTECTED_NOTE), &format!("{kept}\n")).is_err() {
                                warn!("The name of the unprotected copy could not be noted; it stays in the kept list.");
                            }
                        }
                        info!("The protected records were put in place.");
                    } else {
                        finish_turn_off(dir, kept_as.as_deref(), stamp);
                        info!("Turning the password off was finished after unlocking.");
                    }
                    None
                }
                Some(RestoreOutcome::Applied { backup, kept_as, folder }) => {
                    // Onto unprotected records the key file is the backup's,
                    // not the kept records' own; and the note is used up
                    // (the start-up screen reports the restore itself).
                    if note_is(dir, Switched::RestoreProtected) {
                        note_used_up(dir);
                    } else {
                        keep_key_beside(dir, kept_as.as_deref());
                    }
                    Some(RestoreOutcome::Applied { backup, kept_as, folder })
                }
                // Undone only while the records are there: if the file went
                // meanwhile, the copy could be the only one, and nothing is
                // removed (the answer below is "missing").
                Some(RestoreOutcome::Failed { message, folder, backup }) if switch && nothing_moved(dir) && has_content(&live(dir)) => {
                    // Undone, so nothing waits that would lose later changes.
                    let cancelled = cancel_waiting(dir, hook);
                    let message = if turning_on {
                        let _ = fs::remove_file(key_path(dir));
                        warn!("The protected records could not be put in place; turning the password on was undone.");
                        if let Err(e) = cancelled {
                            // The note stays: the next start undoes the rest and says so.
                            return Err(format!(
                                "Your records could not be protected with the password ({message}). {e} {} Your records are as they were, without a password. Close PIToolkit and open it again.",
                                copy_left_behind()
                            ));
                        }
                        remove_note(dir);
                        format!("Your records could not be protected with the password, so they are as they were, without a password. You can try again in Settings. ({message})")
                    } else {
                        remove_note(dir);
                        warn!("The unprotected records could not be put in place; the password stays on.");
                        if let Err(e) = cancelled {
                            return Err(format!(
                                "The password could not be turned off ({message}). {e} {} Your records are still protected and as they were. Close PIToolkit and open it again.",
                                copy_left_behind()
                            ));
                        }
                        format!("The password could not be turned off, so your records are still protected and as they were. You can try again in Settings. ({message})")
                    };
                    Some(RestoreOutcome::Failed { backup, message, folder })
                }
                other => other,
            };
        }
        // After the restore attempt (the one rule's first exception): if the
        // records file is still missing or empty beside a sign of a
        // password, the answer is "missing", whatever was tried and however
        // it went. The restore's outcome is kept for the screens; a backup
        // that failed stays waiting, for Try again or Cancel the restore.
        if missing_here(dir) {
            warn!("After unlocking and the restore that was waiting, the records file is missing or empty; nothing was opened.");
            return Ok(Opened { outcome, ..Opened::missing() });
        }
        if !has_content(&live(dir)) {
            // The restore moved the records aside and could not finish or
            // put them back: they are in the kept file, not damaged. Nothing
            // is opened; the start-up screen offers to finish or put back.
            warn!("A restore moved the records aside and could not finish; nothing was opened.");
            return Ok(Opened { encrypted: false, outcome, damaged: false, missing: false });
        }
        if let Some(damaged) = damaged_or_usable(dir, schema, key, outcome.clone())? {
            return Ok(damaged);
        }
    }
    if missing_here(dir) {
        warn!("After unlocking, the records file is missing or empty; nothing was opened.");
        return Ok(Opened { outcome, ..Opened::missing() });
    }
    Ok(Opened { encrypted: not_plain(&live(dir)), outcome, damaged: false, missing: false })
}

impl Opened {
    fn missing() -> Opened {
        Opened { encrypted: false, outcome: None, damaged: false, missing: true }
    }
}

/// The records in place, judged with the key: `Some` when they are damaged
/// (nothing is opened or changed), `None` when they can be opened, and an
/// error for records this version must not open.
fn damaged_or_usable(dir: &Path, schema: &Schema, key: &RecordsKey, outcome: Option<RestoreOutcome>) -> Result<Option<Opened>, String> {
    match dbfiles::database_status(dir, schema, Some(key)) {
        DatabaseStatus::Unreadable { .. } => {
            warn!("The key is right, but the records file is damaged; it was not opened.");
            Ok(Some(Opened { encrypted: true, outcome, damaged: true, missing: false }))
        }
        status => usable(status).map(|()| None),
    }
}

/// Encrypted records kept by a restore get a copy of the records' key file
/// beside them (`<kept>.key`), so the password opens them later even if it
/// is turned off meanwhile. Nothing is written over.
fn keep_key_beside(dir: &Path, kept_as: Option<&str>) {
    let Some(kept) = kept_as else { return };
    let kept = dir.join(kept);
    let companion = companion_of(&kept);
    if !not_plain(&kept) || companion.symlink_metadata().is_ok() || !key_path(dir).exists() {
        return;
    }
    if copy_synced(&key_path(dir), &companion).is_err() {
        let _ = fs::remove_file(&companion);
        warn!("The key file could not be copied beside the records a restore kept; the recovery key still opens them.");
    }
}

/// Refuses a start-up check answer the records cannot be opened with.
fn usable(status: DatabaseStatus) -> Result<(), String> {
    match status {
        DatabaseStatus::Fresh | DatabaseStatus::Current { .. } | DatabaseStatus::Older { .. } => Ok(()),
        DatabaseStatus::Unreadable { .. } => Err("The records file is damaged, so it was not opened.".into()),
        DatabaseStatus::Newer { .. } => {
            Err("These records were saved by a newer version of PIToolkit. Install the latest version, then try again.".into())
        }
        DatabaseStatus::Changed { .. } => {
            Err("These records were changed by a different build of PIToolkit, and this version cannot safely open them.".into())
        }
    }
}

/// Why the records are not open, as the shell's session knows it: the
/// words the start-up check gives for each.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NotOpen {
    /// Protected and not unlocked yet.
    Locked,
    /// A password was set, but the records file is missing or empty.
    Missing,
    /// The key was right, but the records file is damaged.
    Damaged,
}

/// The start-up check for the screens and the support file. Locked records
/// are never read or changed: they are reported as protected and not yet
/// opened, in those words. A records file that looks encrypted and cannot
/// be read without a key is described as possibly protected, not as "not a
/// database". `recover` as in `dbfiles::database_status`; it is ignored
/// while a key is held (the shell has the records open).
pub fn startup_status(dir: &Path, schema: &Schema, key: Option<&RecordsKey>, not_open: Option<NotOpen>, recover: bool) -> DatabaseStatus {
    if let Some(not_open) = not_open {
        let message = match not_open {
            NotOpen::Locked => "The records are protected by a password and have not been opened yet.",
            NotOpen::Missing => {
                "The records are protected by a password, but the records file is not where PIToolkit keeps it (or is empty), so nothing was opened."
            }
            NotOpen::Damaged => {
                "The records are protected by a password, and the right password was typed, but the records file is damaged, so it was not opened."
            }
        };
        return DatabaseStatus::Unreadable { message: message.into() };
    }
    let status = if recover && key.is_none() {
        dbfiles::database_status(dir, schema, None)
    } else {
        dbfiles::database_status_while_open(dir, schema, key)
    };
    match status {
        DatabaseStatus::Unreadable { .. } if key.is_none() && looks_encrypted(&live(dir)) => DatabaseStatus::Unreadable {
            message: "The records file cannot be read. It is damaged, or it is protected by a password whose key file is missing.".into(),
        },
        other => other,
    }
}

/// `dbfiles::unfinished_restore`, as the start-up screen should offer it:
/// a waiting copy that is encrypted cannot be finished without the key, so
/// "Finish the restore" is offered only with it (without it, finishing
/// would in fact put the previous records back). A waiting copy with nothing
/// moved is not unfinished: it can simply be cancelled.
pub fn unfinished_restore(dir: &Path, key: Option<&RecordsKey>) -> Option<dbfiles::UnfinishedRestore> {
    if records_missing(dir) {
        // A switch's copy beside missing records is not a restore to finish.
        return None;
    }
    let mut found = dbfiles::unfinished_restore(dir)?;
    if key.is_none() && not_plain(&staged(dir)) {
        found.can_finish = false;
    }
    (found.kept.is_some() || found.can_finish).then_some(found)
}

/// "Finish the restore" from the start-up screen: as
/// `dbfiles::apply_pending_restore`, and encrypted records the restore kept
/// get their key file beside them.
pub fn finish_restore(dir: &Path, schema: &Schema, stamp: &str, key: Option<&RecordsKey>) -> Option<RestoreOutcome> {
    if records_missing(dir) {
        return None;
    }
    let outcome = dbfiles::apply_pending_restore(dir, schema, stamp, key);
    if let Some(RestoreOutcome::Applied { kept_as, .. }) = &outcome {
        keep_key_beside(dir, kept_as.as_deref());
        note_used_up(dir);
    }
    outcome
}

/// At start-up, before anything opens records that need no key: a waiting
/// restore is put in place, as by `finish_restore`. A copy made from the
/// records themselves by turning the password off is not, while the
/// records file is missing: no note says what it was for, so the start-up
/// screen offers it ("Finish the restore") instead of deciding.
pub fn restore_on_start(dir: &Path, schema: &Schema, stamp: &str) -> Option<RestoreOutcome> {
    if records_missing(dir) || (switch_staged(dir) && !has_content(&live(dir))) {
        return None;
    }
    finish_restore(dir, schema, stamp, None)
}

/// What the shell decides at start-up, before any window exists: whatever a
/// stop part-way left is put right ([`start_up`]); if the records need no
/// key, a waiting restore is put in place ([`restore_on_start`]); and then,
/// after that attempt, a sign of a password beside a records file that is
/// still missing or empty is "missing", however the attempt went, so the
/// SQL plugin is never given them. `restore` is what the attempt did.
pub fn start(dir: &Path, schema: &Schema, stamp: &str) -> Started {
    let lock = start_up(dir, schema, stamp);
    let restore = if lock == Lock::Off { restore_on_start(dir, schema, stamp) } else { None };
    let lock = if lock == Lock::Off && missing_here(dir) {
        warn!("After the restore that was waiting, the records file is missing or empty; nothing is opened.");
        missing_lock(dir)
    } else {
        lock
    };
    Started { lock, restore }
}

/// What [`start`] decided.
#[derive(Debug)]
pub struct Started {
    pub lock: Lock,
    pub restore: Option<RestoreOutcome>,
}

/// "Missing", with what can be told of the key file.
pub(crate) fn missing_lock(dir: &Path) -> Lock {
    let (key_file, key_id) = key_file_state(dir);
    Lock::Missing { key_file, key_id }
}

/// "Cancel the restore": removes the waiting copy. If that leaves a key
/// file beside records that are not encrypted (a protected backup was
/// waiting to be restored onto unprotected records), the key file is set
/// aside, so the records open without a password, as they were.
pub fn cancel_restore(dir: &Path, stamp: &str) -> Result<(), String> {
    if records_missing(dir) {
        // A copy a switch made could be the only one; a backup the PI chose
        // (which can always be cancelled) makes `records_missing` false.
        return Err("Your protected records are not where PIToolkit keeps them, so nothing that is waiting is cancelled now. Put the records file back and choose Try again. Nothing was changed.".into());
    }
    // A backup the PI chose, waiting in the place of missing records: only
    // the copy goes. The records' key file stays (the one rule), unless it
    // came with that backup (a protected backup restored onto an install
    // with no password: the note says so).
    let missing = missing_here(dir);
    dbfiles::cancel_pending_restore(dir)?;
    // The key file in place came with the protected backup when the note
    // says so; otherwise only beside records that are there and plain.
    let backups_key = note_is(dir, Switched::RestoreProtected);
    let key = key_path(dir);
    let stale = backups_key || (plain(&live(dir)) && !missing);
    if key.exists() && stale && !not_plain(&live(dir)) && dbfiles::unfinished_restore(dir).is_none() {
        // The note goes only once the key file is set aside: until then it
        // says whose key file this is.
        move_patiently(&key, &set_aside_key_name(dir, stamp)).map_err(|e| {
            if has_content(&live(dir)) {
                format!(
                    "The restore was cancelled, but the backup's key file \"{KEY_FILE}\" could not be set aside ({e}). Close PIToolkit and open it again: it is set aside then."
                )
            } else {
                format!(
                    "The restore was cancelled, but the backup's key file \"{KEY_FILE}\" could not be set aside ({e}). Close PIToolkit and open it again, then choose Start again with no records: that sets it aside."
                )
            }
        })?;
    }
    if backups_key {
        remove_note(dir);
    }
    Ok(())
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
/// first, and restarts after. On failure everything is undone; if the copy
/// cannot be removed, the message says so, and the caller keeps writes held
/// (`dbfiles::restore_pending` is still true).
pub fn turn_on(dir: &Path, schema: &Schema, prepared: &Prepared) -> Result<(), String> {
    turn_on_with(dir, schema, prepared, &mut go_on)
}

pub(crate) fn turn_on_with(dir: &Path, schema: &Schema, prepared: &Prepared, hook: Hook) -> Result<(), String> {
    let key = key_path(dir);
    if key.exists() || not_plain(&live(dir)) {
        return Err("Your records are already protected by a password. Nothing was changed.".into());
    }
    dbfiles::stage_encryption(dir, schema, &records_key(&prepared.key), &prepared.file.to_bytes())?;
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
        if !has_content(&live(dir)) {
            // The records file went while this ran: the copy may now be the
            // only one. Nothing is removed (the one rule); the next start
            // shows the missing-records screen, which keeps the copy.
            warn!("Turning the password on failed, and the records file is no longer there; nothing was removed.");
            return Err(format!(
                "Your records could not be protected ({e}), and the records file is no longer where PIToolkit keeps it, so PIToolkit removed nothing: the copy it made of your records is kept. Close PIToolkit and open it again before you carry on."
            ));
        }
        let _ = fs::remove_file(&key);
        let _ = fs::remove_file(keyfile::new_path(&key));
        let cancelled = cancel_waiting(dir, hook);
        remove_note(dir);
        warn!("Turning the password on failed; it was undone.");
        return Err(match cancelled {
            Ok(()) => format!("Your records could not be protected ({e}). Nothing was changed: they are as they were."),
            Err(c) => format!(
                "Your records could not be protected ({e}). They are as they were, without a password. {c} {} Close PIToolkit and open it again before you carry on: nothing can be saved until then.",
                copy_left_behind()
            ),
        });
    }
    info!("The password is ready to be turned on at the restart.");
    Ok(())
}

// ---------------------------------------------------------------------------
// Turning the password off.

/// Turns the password off, up to the restart: stages a plain copy of the
/// records and notes the switch. The caller has checked the password and
/// holds the records' writes; it restarts after. On failure it is undone;
/// if the copy cannot be removed, the message says so, the copy is never
/// put in place (no note asks for it), and the caller keeps writes held.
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
        if !has_content(&live(dir)) {
            // As for turning on: the copy may now be the only one.
            warn!("Turning the password off failed, and the records file is no longer there; nothing was removed.");
            return Err(format!(
                "The password could not be turned off ({e}), and the records file is no longer where PIToolkit keeps it, so PIToolkit removed nothing: the copy it made of your records is kept. Close PIToolkit and open it again before you carry on."
            ));
        }
        // The note first: without it the copy is never put in place.
        remove_note(dir);
        let cancelled = cancel_waiting(dir, hook);
        warn!("Turning the password off failed; it was undone.");
        return Err(match cancelled {
            Ok(()) => format!("The password could not be turned off ({e}). Nothing was changed: your records are still protected."),
            Err(c) => format!(
                "The password could not be turned off ({e}). Your records are still protected and as they were. {c} {} Close PIToolkit and open it again before you carry on: nothing can be saved until then.",
                copy_left_behind()
            ),
        });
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

/// The unprotected copies kept on this PC, as Settings and the notice after
/// turning on speak of them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnprotectedCopies {
    /// The copy the last turn-on kept, which "Delete the unprotected copy"
    /// deletes, when it is still there: its file name.
    pub file_name: Option<String>,
    /// How many other kept files are not protected (kept by a restore, or
    /// set aside to start again). They are never deleted by PIToolkit.
    pub others: usize,
}

/// The copy the last turn-on kept, when it is still there and still plain.
/// With no note naming it (a turn-on made by an earlier test build), the
/// newest plain copy from before the password is that copy.
fn deletable_copy(dir: &Path) -> Option<String> {
    let name = match fs::read_to_string(dir.join(UNPROTECTED_NOTE)) {
        Ok(text) => text.lines().next()?.trim().to_string(),
        Err(e) if e.kind() == io::ErrorKind::NotFound => dbfiles::list_kept(dir)
            .ok()?
            .into_iter()
            .find(|k| k.kind == dbfiles::KeptKind::BeforeProtection && !k.encrypted)?
            .file_name,
        Err(_) => return None,
    };
    let kept = dbfiles::kept_kind(&name) == Some(dbfiles::KeptKind::BeforeProtection);
    (kept && plain(&dir.join(&name))).then_some(name)
}

/// What is kept on this PC unprotected.
pub fn unprotected_copies(dir: &Path) -> Result<UnprotectedCopies, String> {
    let file_name = deletable_copy(dir);
    let others = dbfiles::unencrypted_copies(dir)?.iter().filter(|k| Some(&k.file_name) != file_name.as_ref()).count();
    Ok(UnprotectedCopies { file_name, others })
}

/// Deletes the unprotected copy the last turn-on kept, and only that file,
/// once the protected records are open with `key`. Records kept by a
/// restore and records set aside to start again are never deleted. Returns
/// the name deleted.
pub fn delete_unprotected_copy(dir: &Path, schema: &Schema, key: &RecordsKey) -> Result<String, String> {
    delete_unprotected_copy_with(dir, schema, key, &mut go_on)
}

pub(crate) fn delete_unprotected_copy_with(dir: &Path, schema: &Schema, key: &RecordsKey, hook: Hook) -> Result<String, String> {
    let Some(name) = deletable_copy(dir) else {
        return Err("There is no unprotected copy from setting the password to delete. Nothing was changed.".into());
    };
    hook(Point::Delete).map_err(|e| {
        format!("The unprotected copy \"{name}\" could not be deleted ({e}). It is still there; nothing was changed. Close any other program that might be using PIToolkit's files, then try again.")
    })?;
    dbfiles::delete_unencrypted_copy(dir, schema, key, &name)?;
    let _ = fs::remove_file(dir.join(UNPROTECTED_NOTE));
    info!("The unprotected copy from setting the password was deleted.");
    Ok(name)
}

// ---------------------------------------------------------------------------
// Starting again without the locked records.

/// Both the password and the recovery key are lost: sets the locked records
/// aside as `pitoolkit-locked-<stamp>.db`, with their log and key file
/// beside them under the same name, so the app starts again with no
/// records. A restore or switch waiting for the next start is dealt with
/// first: it is held under the set-aside name with the records, and removed
/// once they are moved (it is a copy: the backup it came from is not
/// touched). Nothing else is deleted. On failure the files are moved back,
/// and if that fails too the message says where each one is, the note is
/// kept, and the next start (or starting again once more) carries on.
/// Returns the name the records were set aside as.
pub fn start_again(dir: &Path, stamp: &str) -> Result<String, String> {
    start_again_with(dir, stamp, &mut go_on)
}

pub(crate) fn start_again_with(dir: &Path, stamp: &str, hook: Hook) -> Result<String, String> {
    // The note as it was, to put back if nothing could be moved.
    let previous = fs::read(dir.join(SWITCH_NOTE)).ok();
    let base = match read_note(dir) {
        // Starting again stopped or failed part-way before: carry on with it.
        Some((Switched::StartedAgain, Some(base))) => base,
        _ => {
            if !nothing_moved(dir) {
                return Err("A restore is part-way through, so the records could not be set aside. Nothing was changed.".into());
            }
            let base = dbfiles::kept_name_with(dir, dbfiles::SET_ASIDE_PREFIX, stamp);
            write_note(dir, Switched::StartedAgain, Some(&base))
                .map_err(|e| format!("PIToolkit could not write in its own folder ({e}). Nothing was changed."))?;
            base
        }
    };
    let moving = hook(Point::AgainNoted).and_then(|()| set_aside(dir, &base, hook));
    if let Err(e) = moving {
        return Err(match put_back(dir, &base, hook) {
            Ok(()) => {
                match &previous {
                    Some(text) if !text.starts_with(b"started-again") => {
                        let _ = write_synced(&dir.join(SWITCH_NOTE), &String::from_utf8_lossy(text));
                    }
                    _ => remove_note(dir),
                }
                warn!("Setting the locked records aside failed; they were put back.");
                format!("The locked records could not be set aside ({e}). Nothing was changed.")
            }
            Err(stuck) => {
                warn!("Setting the locked records aside failed, and putting them back did not fully work.");
                format!(
                    "The locked records could not be set aside ({e}), and putting them back did not fully work: {stuck}. Nothing has been deleted. Close PIToolkit and open it again: it finishes setting them aside then."
                )
            }
        });
    }
    finish_setting_aside(dir, &base);
    info!("Locked records set aside to start again.");
    Ok(base)
}

/// At start-up, for a start again that stopped part-way: finish the moves,
/// or, if they cannot be finished, put everything back so the records are
/// whole where they were. Only if both fail is the note kept, and then the
/// records are not opened until one of the two works.
fn resume_start_again(dir: &Path, base: &str, hook: Hook) {
    match set_aside(dir, base, hook) {
        Ok(()) => {
            finish_setting_aside(dir, base);
            info!("Starting again without the locked records was finished at start-up.");
        }
        Err(_) => match put_back(dir, base, hook) {
            Ok(()) => {
                remove_note(dir);
                warn!("Starting again could not be finished at start-up, so the records were put back as they were.");
            }
            Err(_) => warn!("Starting again could not be finished or undone at start-up; it is tried again at the next start."),
        },
    }
}

/// After the moves: the held waiting copy is removed (a copy), and the note
/// says what was set aside, for the one-time notice.
/// A plain copy made by turning the password off is the one copy of the
/// records that opens without it: it is kept, as records kept by a restore.
/// With the records file missing, a copy a switch made of the records may be
/// the only one there is: it takes the set-aside name, beside the key file.
fn finish_setting_aside(dir: &Path, base: &str) {
    let target = dir.join(base);
    let waiting = with_suffix(&target, WAITING_SUFFIX);
    let info = with_suffix(&target, WAITING_INFO_SUFFIX);
    // Made from the records themselves, by a switch; or with its note lost,
    // taken for one (see `switch_staged`), so it is kept, never removed.
    let from_the_records = fs::read_to_string(&info)
        .ok()
        .and_then(|t| t.lines().next().map(str::trim).filter(|l| !l.is_empty()).map(String::from))
        .is_none_or(|from| from == DATABASE_FILE);
    let records_there = has_content(&target);
    // With the records file missing, the copy a switch made of them: kept
    // under the set-aside name, or, if that rename fails, left under its
    // `.waiting` name beside the key file (each said in its own words).
    let mut copy = None;
    if from_the_records && has_content(&waiting) && !records_there {
        if fs::metadata(&target).is_ok_and(|m| m.is_file() && m.len() == 0) {
            // An empty records file holds nothing.
            let _ = fs::remove_file(&target);
        }
        copy = Some(match move_patiently(&waiting, &target) {
            Ok(()) => {
                info!("The copy of the records a change to the password made was kept under the set-aside name.");
                Switched::StartedAgainCopy
            }
            Err(_) => {
                warn!("The copy of the records a change to the password made could not be renamed; it stays beside the set-aside key file under its waiting name.");
                Switched::StartedAgainCopyWaiting
            }
        });
    } else if from_the_records && plain(&waiting) {
        let stamp = base.strip_prefix(dbfiles::SET_ASIDE_PREFIX).and_then(|r| r.strip_suffix(".db")).unwrap_or("00000000-000000");
        let stamp = stamp.get(..15).unwrap_or(stamp);
        let kept = dir.join(dbfiles::kept_name(dir, stamp));
        match move_patiently(&waiting, &kept) {
            Ok(()) => info!("The unprotected copy that was waiting was kept with the records set aside."),
            Err(_) => warn!("The unprotected copy that was waiting could not be kept under its own name; it stays beside the records set aside."),
        }
    } else {
        let _ = fs::remove_file(&waiting);
    }
    let _ = fs::remove_file(&info);
    let set_aside = if let Some(copy) = copy {
        copy
    } else if !records_there {
        Switched::StartedAgainMissing
    } else if not_plain(&target) {
        Switched::StartedAgain
    } else {
        Switched::StartedAgainOwn
    };
    let _ = write_note(dir, set_aside, None);
}

/// The message while starting again is stuck part-way, naming where each
/// file now is, or `None` when it is not.
pub fn starting_again_stuck(dir: &Path) -> Option<String> {
    let Some((Switched::StartedAgain, Some(base))) = read_note(dir) else { return None };
    let moved: Vec<String> = moves(dir, &base)
        .into_iter()
        .filter(|(_, to)| to.symlink_metadata().is_ok())
        .map(|(from, to)| format!("\"{}\" is now named \"{}\"", name_of(&from), name_of(&to)))
        .collect();
    let detail = if moved.is_empty() { String::new() } else { format!(" ({})", moved.join("; ")) };
    Some(format!(
        "PIToolkit has not finished setting your locked records aside{detail}. Nothing has been deleted. Close PIToolkit and open it again: it tries again then, or choose Start again once more."
    ))
}

/// Every move starting again makes, in order: the waiting copy and its
/// note, the records' side files, the records, the key file.
fn moves(dir: &Path, base: &str) -> Vec<(PathBuf, PathBuf)> {
    let target = dir.join(base);
    let records = live(dir);
    let mut list = vec![
        (staged(dir), with_suffix(&target, WAITING_SUFFIX)),
        (dir.join(STAGED_INFO), with_suffix(&target, WAITING_INFO_SUFFIX)),
    ];
    // The log first: left behind, it would be applied to the new, empty records.
    for suffix in ["-wal", "-journal", "-shm"] {
        list.push((with_suffix(&records, suffix), with_suffix(&target, suffix)));
    }
    list.push((records, target.clone()));
    list.push((key_path(dir), companion_of(&target)));
    // A key file left half-written goes too: left behind, it would still be
    // a sign of a password beside no records, and the app would not start again.
    list.push((keyfile::new_path(&key_path(dir)), with_suffix(&companion_of(&target), ".new")));
    list
}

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

/// Moves what is there of `moves` to `base`, in order. Idempotent: a file
/// already moved is skipped, so the next start can finish it.
fn set_aside(dir: &Path, base: &str, hook: Hook) -> io::Result<()> {
    let list = moves(dir, base);
    let step = |(from, to): &(PathBuf, PathBuf)| -> io::Result<()> {
        if from.symlink_metadata().is_ok() {
            move_patiently(from, to)?;
        }
        Ok(())
    };
    step(&list[0])?;
    step(&list[1])?;
    hook(Point::AgainWaitingHeld)?;
    for side in &list[2..5] {
        step(side)?;
    }
    hook(Point::AgainSidesMoved)?;
    step(&list[5])?;
    hook(Point::AgainRecordsMoved)?;
    step(&list[6])?;
    step(&list[7])?;
    hook(Point::AgainKeyMoved)?;
    Ok(())
}

/// Moves back everything `set_aside` moved to `base`, last first, where the
/// original name is free. On failure, says where each file still is.
fn put_back(dir: &Path, base: &str, hook: Hook) -> Result<(), String> {
    let mut stuck = Vec::new();
    for (from, to) in moves(dir, base).into_iter().rev() {
        if to.symlink_metadata().is_err() {
            continue;
        }
        let back = hook(Point::MoveBack).and_then(|()| move_patiently(&to, &from));
        if back.is_err() {
            stuck.push(format!("\"{}\" is now named \"{}\"", name_of(&from), name_of(&to)));
        }
    }
    if stuck.is_empty() {
        Ok(())
    } else {
        Err(stuck.join("; "))
    }
}

// ---------------------------------------------------------------------------
// Backups and restoring a backup with the records' own key.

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

/// Checks a backup the PI chose, as `dbfiles::check_backup`. A backup that
/// needs its own password is refused with [`OPENS_WITH_ITS_OWN_KEY`]: the
/// screens ask `backup_needs_key` first, and use `open_backup` for it.
pub fn check_backup(dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo, String> {
    if let BackupNeeds::Key { key_file } = backup_needs_key(dir, source, schema, key) {
        return Err(restore::needs_its_own_key(key_file).into());
    }
    if let Some(refused) = refused_while_missing(dir, source).filter(|_| key.is_none()) {
        return Err(refused.into());
    }
    let info = dbfiles::check_backup(dir, source, schema, key)?;
    if key.is_none() && !info.encrypted && missing_here(dir) {
        // Plain after all, read as SQLite reads it.
        return Err(PLAIN_WHILE_MISSING.into());
    }
    Ok(info)
}

/// Stages a backup the PI chose, as `dbfiles::stage_restore`, encrypting a
/// plain backup into the records' key when they are protected. A backup
/// that needs its own password goes through `stage_backup` instead.
pub fn stage_restore(dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo, String> {
    if let BackupNeeds::Key { key_file } = backup_needs_key(dir, source, schema, key) {
        return Err(restore::needs_its_own_key(key_file).into());
    }
    if let Some(refused) = refused_while_missing(dir, source).filter(|_| key.is_none()) {
        return Err(refused.into());
    }
    if key.is_none() && missing_here(dir) {
        // Only a plain backup can be staged without a key: refuse it as one.
        let info = dbfiles::check_backup(dir, source, schema, None)?;
        if !info.encrypted {
            return Err(PLAIN_WHILE_MISSING.into());
        }
    }
    match key {
        Some(_) if dbfiles::is_plain_sqlite(source) => dbfiles::stage_restore_converted(dir, source, None, schema, key),
        _ => dbfiles::stage_restore(dir, source, schema, key),
    }
}

#[cfg(test)]
mod tests;
