//! What the shell holds between the screens' commands, and the decisions it
//! makes with it: whether the records are locked, the key once they are
//! unlocked, a password being turned on, a protected backup opened for a
//! restore, whether writes are held for a switch, and one switch at a time.
//! Kept here, without the app shell, so it can be tested on any platform;
//! `src-tauri/src/records.rs` holds one `Session` behind a mutex and calls
//! these under it.
//!
//! **What cannot be wiped.** The key, the prepared key and a backup's key
//! are held in buffers wiped when dropped. Passwords and recovery keys
//! reach the shell as command arguments: the shell wipes its own `String`
//! once it has used it, but the copies made on the way (the IPC message and
//! its JSON parsing, in the web view and in the shell) are not ours to wipe.
//! The recovery key's groups go back to the screens the same way. Both live
//! only in memory.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use crate::{
    has_content, live, looks_encrypted, missing_here, missing_lock, note_is, password_evidence, protected_restore_waiting,
    restore_wants_new_password, take_switch_note, BackupKey, KeyFileState, Lock, LockState, NotOpen, Opened, Prepared, RecordsKey,
    Switched,
};

/// Wipes a password or a recovery key the screens sent, once the shell has
/// used it. (The copies made on the way are not ours to wipe; see above.)
pub fn wipe(text: &mut String) {
    zeroize::Zeroize::zeroize(text);
}

/// What the screens are told while writes are held for a switch.
pub const HELD: &str =
    "PIToolkit is waiting to restart to finish the change to your password, so nothing can be saved now. Close PIToolkit and open it again.";

/// What the screens are told when protected records are not in their place.
pub const NOT_WHERE_KEPT: &str =
    "Your protected records are not where PIToolkit keeps them, so they were not opened. Close PIToolkit and open it again.";

/// What the shell does next after the password or the recovery key
/// ([`Session::after_open`]).
#[derive(Debug)]
pub enum Next {
    /// Open the encrypted records with this key, as they are.
    OpenWithKey(RecordsKey),
    /// Open the plain records just put in place, as they are.
    OpenPlain,
    /// The key is right, but the records file is damaged: nothing is opened.
    Damaged,
    /// A password was set, but the records file is missing or empty: nothing is opened.
    Missing,
    /// A restore moved the records aside and could not finish: nothing is
    /// opened; the start-up screen offers to finish it or put them back.
    NotInPlace,
}

/// What the screens are told when a second change to the password is asked
/// for while one is being made.
pub const BUSY: &str = "A change to your password is already being made. Wait for it to finish. Nothing else was changed.";

/// What the screens are told after an internal error stopped a password
/// step part-way: nothing more is saved until the restart, which puts
/// right whatever the step left.
pub const STOPPED: &str =
    "Something went wrong inside PIToolkit, so nothing more can be saved now. Close PIToolkit and open it again.";

/// The shell's lock on the session. A panic inside a command that held it
/// leaves the lock poisoned; instead of failing every later command until
/// the restart, the session is taken back in a safe state: writes held,
/// nothing pending, every change refused with `STOPPED`.
pub fn lock_session(session: &Mutex<Session>) -> MutexGuard<'_, Session> {
    match session.lock() {
        Ok(held) => held,
        Err(poisoned) => {
            session.clear_poison();
            let mut held = poisoned.into_inner();
            held.stopped();
            held
        }
    }
}

/// Whether the records need a key.
#[derive(Debug)]
pub enum RecordsLock {
    /// Plain records, or none yet: the SQL plugin opens them as it always has.
    /// Only ever from start-up's answer ([`crate::start`]), never after a key
    /// was used, so it is the only state in which the SQL plugin is asked to
    /// load the records (and so could make a new file).
    NoKeyNeeded,
    /// Plain records put in place after the key was used (a switch to "off"
    /// just finished, or a turn-on undone), opened by the shell as they are,
    /// never made: the SQL plugin is handed the pool, as for encrypted ones.
    PlainOpen,
    /// Encrypted records, not opened yet: they need their key.
    Locked { key_file: KeyFileState, key_id: Option<String> },
    /// Encrypted records, opened by the shell with this key, which is kept
    /// for the checks and copies that read the records file.
    Unlocked(RecordsKey),
    /// A password was set, but the records file is not in its place.
    /// Nothing is opened.
    Missing { key_file: KeyFileState, key_id: Option<String> },
    /// The key is right, but the records file is damaged and was not
    /// opened. The key is kept, so a backup restored now is staged in the
    /// records' own key.
    Damaged(RecordsKey),
}

impl RecordsLock {
    pub fn from_lock(lock: Lock) -> Self {
        match lock {
            Lock::Off => RecordsLock::NoKeyNeeded,
            Lock::Locked { key_file, key_id } => RecordsLock::Locked { key_file, key_id },
            Lock::Missing { key_file, key_id } => RecordsLock::Missing { key_file, key_id },
        }
    }

    pub fn key(&self) -> Option<&RecordsKey> {
        match self {
            RecordsLock::Unlocked(key) | RecordsLock::Damaged(key) => Some(key),
            _ => None,
        }
    }

    /// The records are not open and must not be: locked, missing, or damaged.
    pub fn is_locked(&self) -> bool {
        matches!(self, RecordsLock::Locked { .. } | RecordsLock::Missing { .. } | RecordsLock::Damaged(_))
    }

    /// Protected records that were not found in their place.
    pub fn is_missing(&self) -> bool {
        matches!(self, RecordsLock::Missing { .. })
    }

    /// Why the records are not open, for the start-up check's words.
    pub fn not_open(&self) -> Option<NotOpen> {
        match self {
            RecordsLock::Locked { .. } => Some(NotOpen::Locked),
            RecordsLock::Missing { .. } => Some(NotOpen::Missing),
            RecordsLock::Damaged(_) => Some(NotOpen::Damaged),
            RecordsLock::NoKeyNeeded | RecordsLock::PlainOpen | RecordsLock::Unlocked(_) => None,
        }
    }
}

/// Everything the shell holds about the password, from the first start-up step on.
#[derive(Debug)]
pub struct Session {
    pub lock: RecordsLock,
    /// A key made by `start_protecting`, waiting for `finish_protecting`.
    pending: Option<Prepared>,
    /// Writes are held: a switch is ready and waits for the restart, or a
    /// failed one left something that must not be written behind.
    writes_held: bool,
    /// A switch command is running. Set under the lock before any slow work,
    /// so a second one is refused at once.
    switching: bool,
    /// The switch made before this start, once read (`None` inside: none).
    switched: Option<Option<Switched>>,
    /// A protected backup opened for a restore, until it is staged or forgotten.
    backup: Option<BackupKey>,
    /// An internal error stopped a step part-way (`lock_session`).
    stopped: bool,
    /// Since `stopped`: the shell has yet to take the records away from the
    /// SQL plugin, so that nothing more can be saved (`take_close_records`).
    close_records: bool,
}

impl Session {
    pub fn new(lock: RecordsLock) -> Self {
        Session {
            lock,
            pending: None,
            writes_held: false,
            switching: false,
            switched: None,
            backup: None,
            stopped: false,
            close_records: false,
        }
    }

    /// After a panic with the lock held: writes held, nothing pending.
    pub fn stopped(&mut self) {
        self.stopped = true;
        self.close_records = true;
        self.writes_held = true;
        self.switching = false;
        self.pending = None;
        self.backup = None;
    }

    /// True once after `stopped`: the shell must now take the records away
    /// from the SQL plugin and close them, so that "nothing more can be
    /// saved now" holds for every write, not only for the password's steps.
    pub fn take_close_records(&mut self) -> bool {
        std::mem::take(&mut self.close_records)
    }

    /// A copy of the key, when the records are unlocked.
    pub fn key(&self) -> Option<RecordsKey> {
        self.lock.key().map(RecordsKey::duplicate)
    }

    pub fn is_locked(&self) -> bool {
        self.lock.is_locked()
    }

    pub fn writes_held(&self) -> bool {
        self.writes_held
    }

    /// Refuses a change to the records file while writes are held, or while
    /// a switch is being made.
    pub fn refuse_while_held(&self) -> Result<(), String> {
        if self.stopped {
            Err(STOPPED.into())
        } else if self.writes_held {
            Err(HELD.into())
        } else if self.switching {
            Err(BUSY.into())
        } else {
            Ok(())
        }
    }

    /// Where protection stands, for `lock_state`. The switch made before
    /// this start is read at the first call at which the records are open
    /// (or need no password), its note removed, and the answer kept for the
    /// rest of this start.
    pub fn lock_state(&mut self, dir: &Path) -> LockState {
        if !self.lock.is_locked() && self.switched.is_none() {
            self.switched = Some(take_switch_note(dir));
        }
        let just_switched = self.switched.flatten();
        match &self.lock {
            RecordsLock::NoKeyNeeded | RecordsLock::PlainOpen => {
                LockState {
                    state: "off",
                    key_id: None,
                    key_file: None,
                    just_switched,
                    restore_waiting: false,
                    restore_new_password: false,
                    copy_waiting: false,
                }
            }
            RecordsLock::Locked { key_file, key_id } => LockState {
                state: "locked",
                key_id: key_id.clone(),
                key_file: Some(*key_file),
                just_switched: None,
                restore_waiting: protected_restore_waiting(dir),
                restore_new_password: protected_restore_waiting(dir) && restore_wants_new_password(dir),
                copy_waiting: false,
            },
            RecordsLock::Missing { key_file, key_id } => LockState {
                state: "missing",
                key_id: key_id.clone(),
                key_file: Some(*key_file),
                just_switched: None,
                // A protected backup the PI chose for an install with no
                // records is what waits: there are no protected records to look for.
                restore_waiting: note_is(dir, Switched::RestoreProtected) && dbfiles::restore_pending(dir),
                restore_new_password: false,
                copy_waiting: crate::switch_copy_waiting(dir),
            },
            RecordsLock::Unlocked(_) | RecordsLock::Damaged(_) => LockState {
                state: if matches!(self.lock, RecordsLock::Damaged(_)) { "damaged" } else { "unlocked" },
                key_id: match crate::lock_now(dir) {
                    Lock::Locked { key_id, .. } | Lock::Missing { key_id, .. } => key_id,
                    Lock::Off => None,
                },
                key_file: Some(KeyFileState::Ok),
                just_switched: if matches!(self.lock, RecordsLock::Damaged(_)) { None } else { just_switched },
                restore_waiting: false,
                restore_new_password: false,
                copy_waiting: false,
            },
        }
    }

    /// The answer to `records_opened_by_shell`: `false` for plain records
    /// (the SQL plugin loads them), `true` once the shell has opened
    /// encrypted ones (or plain ones after the key, `PlainOpen`), refused
    /// while locked or while writes are held. `false` is never answered
    /// with a sign of a password beside a records file that is missing or
    /// empty, whatever the session holds: the SQL plugin would make one.
    pub fn opened_by_shell(&self, dir: &Path) -> Result<bool, String> {
        if self.stopped {
            return Err(STOPPED.into());
        }
        if self.writes_held {
            return Err(HELD.into());
        }
        match &self.lock {
            RecordsLock::NoKeyNeeded if password_evidence(dir) && !has_content(&live(dir)) => Err(NOT_WHERE_KEPT.into()),
            RecordsLock::NoKeyNeeded => Ok(false),
            RecordsLock::Unlocked(_) | RecordsLock::PlainOpen => Ok(true),
            RecordsLock::Locked { .. } => {
                Err("Your records are protected by a password and have not been opened yet. Close PIToolkit and open it again.".into())
            }
            RecordsLock::Missing { .. } => Err(NOT_WHERE_KEPT.into()),
            RecordsLock::Damaged(_) => Err("Your records file is damaged, so it was not opened. Restore a backup, or close PIToolkit and open it again.".into()),
        }
    }

    /// Refuses the password and recovery-key steps once the records are
    /// open. The recovery key is also accepted for records that need no
    /// password as far as anyone knows but look encrypted (their key file
    /// vanished): the damaged-records screen offers it.
    pub fn may_unlock(&self, dir: &Path, recovery: bool) -> Result<(), String> {
        match &self.lock {
            RecordsLock::Locked { .. } => Ok(()),
            RecordsLock::NoKeyNeeded if recovery && looks_encrypted(&dir.join(dbfiles::DATABASE_FILE)) => Ok(()),
            RecordsLock::Missing { .. } => Err(NOT_WHERE_KEPT.into()),
            RecordsLock::Damaged(_) => {
                Err("Your records file is damaged, so it was not opened. Restore a backup, or close PIToolkit and open it again.".into())
            }
            _ => Err("Your records are already open. Nothing was changed.".into()),
        }
    }

    /// What the shell does after `crate::open` with `key`, decided here so it
    /// is tested with the steps: it never answers "no key needed", so after a
    /// key was used the SQL plugin is never asked to load the records.
    ///
    /// - A sign of a password beside a records file that is missing or empty
    ///   (`Opened::missing`, or found so now): the session is "missing".
    /// - Damaged: the key is kept for a restore.
    /// - Encrypted records: [`Next::OpenWithKey`], with the key back; the
    ///   shell opens them (never making them) and then calls [`Self::opened`].
    /// - Plain records just put in place: [`Next::OpenPlain`]; the shell
    ///   opens them as they are and then calls [`Self::opened_plain`].
    /// - No records file, with no sign left (a restore part-way, its
    ///   records in a kept file): unlocked with the key, so the start-up
    ///   screen can finish the restore or put them back; nothing is opened.
    pub fn after_open(&mut self, dir: &Path, key: RecordsKey, opened: &Opened) -> Next {
        if opened.missing || missing_here(dir) {
            self.now_missing(dir);
            return Next::Missing;
        }
        if opened.damaged {
            self.opened_damaged(key);
            return Next::Damaged;
        }
        if !has_content(&live(dir)) {
            self.lock = RecordsLock::Unlocked(key);
            return Next::NotInPlace;
        }
        if opened.encrypted {
            Next::OpenWithKey(key)
        } else {
            Next::OpenPlain
        }
    }

    /// The shell opened encrypted records with `key` and handed them to the SQL plugin.
    pub fn opened(&mut self, key: RecordsKey) {
        self.lock = RecordsLock::Unlocked(key);
    }

    /// The shell opened plain records (after the key was used) and handed them to the SQL plugin.
    pub fn opened_plain(&mut self) {
        self.lock = RecordsLock::PlainOpen;
    }

    /// The records file was found missing or empty after the password or
    /// the recovery key: "missing", whatever `crate::lock_now` would say now
    /// (a backup the PI chose that failed may still be waiting).
    pub fn now_missing(&mut self, dir: &Path) {
        self.lock = RecordsLock::from_lock(missing_lock(dir));
    }

    /// The key was right, but the records file is damaged: it stays closed,
    /// and the key is kept for a restore.
    pub fn opened_damaged(&mut self, key: RecordsKey) {
        self.lock = RecordsLock::Damaged(key);
    }

    /// The start of a switch command (turning on or off, starting again):
    /// refused if one is already running or writes are held. Decided here,
    /// under the shell's lock, before any slow work.
    pub fn begin_switch(&mut self) -> Result<(), String> {
        self.refuse_while_held()?;
        self.switching = true;
        Ok(())
    }

    /// A switch command ended without changing anything (a wrong password,
    /// say): another may start.
    pub fn switch_abandoned(&mut self) {
        self.switching = false;
    }

    /// The switch is ready and waits for the restart: writes stay held.
    pub fn switch_ready(&mut self) {
        self.switching = false;
        self.writes_held = true;
    }

    /// Writes are held from now (before the copy is made).
    pub fn hold(&mut self) {
        self.writes_held = true;
    }

    /// The switch failed. Returns whether writes may be given back: only
    /// when nothing it made is left waiting in `dir` (a copy that could not
    /// be removed, or a start again stuck part-way). Otherwise they stay
    /// held until the restart, as the failure's message says.
    pub fn switch_failed(&mut self, dir: &Path) -> bool {
        self.switching = false;
        let left = dbfiles::restore_pending(dir) || crate::starting_again_stuck(dir).is_some();
        if left {
            self.writes_held = true;
        }
        !left
    }

    /// Writes were given back after a failed switch.
    pub fn released(&mut self) {
        self.writes_held = false;
    }

    pub fn set_pending(&mut self, prepared: Prepared) {
        self.pending = Some(prepared);
    }

    pub fn take_pending(&mut self) -> Option<Prepared> {
        self.pending.take()
    }

    pub fn forget_pending(&mut self) {
        self.pending = None;
    }

    /// Holds a protected backup opened for a restore, replacing any other.
    pub fn hold_backup(&mut self, backup: BackupKey) {
        self.backup = Some(backup);
    }

    /// The protected backup held for `source`, if that is the one held.
    pub fn backup_for(&self, source: &Path) -> Option<&BackupKey> {
        self.backup.as_ref().filter(|b| b.is_for(source))
    }

    pub fn forget_backup(&mut self) {
        self.backup = None;
    }

    /// Takes the protected backup held for `source` out of the session, to
    /// stage it without holding the shell's lock; `hold_backup` puts it back.
    pub fn take_backup_for(&mut self, source: &Path) -> Option<BackupKey> {
        if self.backup_for(source).is_some() {
            self.backup.take()
        } else {
            None
        }
    }
}
