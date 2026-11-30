//! The one rule (see the crate's documentation), tested so that it cannot
//! quietly miss a path:
//!
//! - every public function of this crate is either on the list of those
//!   that look at or act on the records file, each of which the table below
//!   calls with a sign of a password and no records, or on the list of those
//!   that do not, with the reason; a function added to neither fails
//!   `every_public_function_is_placed`;
//! - each of the rule's exceptions (a restore of a backup made with the
//!   same key, starting again, and a restore that already moved the records
//!   aside) is walked through to the next start and the one after, as the
//!   shell runs them, in its success and each failure case, with what the
//!   screens are told at each start and that no records file is made.

use super::third::{garble, other_protected_backup, plain_backup, take_away};
use super::*;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const LATER: &str = "20261128-101600";

// ---------------------------------------------------------------------------
// Every public function, placed.

/// The public functions that look at or act on the records file (or the
/// files that stand for it: the waiting copy, the switch note, the key file
/// beside it). Each is called in the table or the walks below.
const TOUCHES: &[&str] = &[
    // lib.rs
    "start",
    "start_up",
    "lock_now",
    "password_evidence",
    "records_missing",
    "looks_encrypted",
    "restore_wants_new_password",
    "protected_restore_waiting",
    "take_switch_note",
    "unlock",
    "password_is_right",
    "unlock_with_recovery_key",
    "open",
    "startup_status",
    "unfinished_restore",
    "finish_restore",
    "restore_on_start",
    "cancel_restore",
    "set_aside_stale_key",
    "turn_on",
    "turn_off",
    "unprotected_copies",
    "delete_unprotected_copy",
    "start_again",
    "starting_again_stuck",
    "back_up",
    "check_backup",
    "stage_restore",
    // restore.rs
    "backup_needs_key",
    "open_backup",
    "stage_backup",
    // session.rs
    "lock_state",
    "opened_by_shell",
    "may_unlock",
    "after_open",
    "now_missing",
    "switch_failed",
];

/// The public functions that do not look at or act on the records file, and
/// why: each by its file and whole signature, so a new function that shares
/// a name (`key`, `new`) is not taken for one of these.
const DOES_NOT_TOUCH: &[(&str, &str, &str)] = &[
    ("lib.rs", "pub fn word(self) -> &'static str", "a fixed word for an enum"),
    ("lib.rs", "pub fn ok() -> Reply", "builds an answer"),
    ("lib.rs", "pub fn problem(problem: Problem) -> Reply", "builds an answer"),
    ("lib.rs", "pub fn key(key: RecoveryKeyView) -> Reply", "builds an answer"),
    ("lib.rs", "pub fn info(info: DatabaseInfo) -> Reply", "builds an answer"),
    ("lib.rs", "pub fn reply<T>(done: Done<T>, ok: impl FnOnce(T) -> Reply) -> Result<Reply, String>", "turns a result into an answer"),
    ("lib.rs", "pub fn companion_of(records: &Path) -> PathBuf", "a file name"),
    ("lib.rs", "pub fn recovery_key(&self) -> RecoveryKeyView", "the prepared key, in memory"),
    ("lib.rs", "pub fn confirms(&self, typed: &str) -> bool", "the prepared key, in memory"),
    ("lib.rs", "pub fn prepare(password: &str, date: &str) -> Done<Prepared>", "makes a key in memory; nothing is written"),
    ("lib.rs", "pub fn change_password(dir: &Path, old_password: &str, new_password: &str) -> Done<()>", "the key file only, replaced in one step"),
    ("lib.rs", "pub fn show_recovery_key(dir: &Path, password: &str, date: &str) -> Done<RecoveryKeyView>", "reads the key file only"),
    ("lib.rs", "pub fn write_backup_key_file(dir: &Path, backup: &Path) -> Result<(), String>", "reads the key file, writes beside a backup in the folder the PI chose"),
    ("lib.rs", "pub fn remove_backup_key_file(dir: &Path, backup: &Path)", "removes the key file beside a backup that was not made, in that folder"),
    ("restore.rs", "pub fn is_for(&self, source: &Path) -> bool", "compares a path in memory"),
    ("session.rs", "pub fn wipe(text: &mut String)", "wipes text in memory"),
    ("session.rs", "pub fn lock_session(session: &Mutex<Session>) -> MutexGuard<'_, Session>", "the session's lock, in memory"),
    ("session.rs", "pub fn from_lock(lock: Lock) -> Self", "turns an answer into the session's state"),
    ("session.rs", "pub fn key(&self) -> Option<&RecordsKey>", "the key held in memory"),
    ("session.rs", "pub fn is_locked(&self) -> bool", "the session's state (the lock's)"),
    ("session.rs", "pub fn is_missing(&self) -> bool", "the session's state"),
    ("session.rs", "pub fn not_open(&self) -> Option<NotOpen>", "the session's state"),
    ("session.rs", "pub fn new(lock: RecordsLock) -> Self", "the session's state"),
    ("session.rs", "pub fn stopped(&mut self)", "the session's state"),
    ("session.rs", "pub fn take_close_records(&mut self) -> bool", "the session's state"),
    ("session.rs", "pub fn key(&self) -> Option<RecordsKey>", "hands back the key held in memory"),
    ("session.rs", "pub fn is_locked(&self) -> bool", "the session's state (the session's)"),
    ("session.rs", "pub fn writes_held(&self) -> bool", "the session's state"),
    ("session.rs", "pub fn refuse_while_held(&self) -> Result<(), String>", "the session's state"),
    ("session.rs", "pub fn opened(&mut self, key: RecordsKey)", "the session's state, after the shell opened the records"),
    ("session.rs", "pub fn opened_plain(&mut self)", "the session's state, after the shell opened the records"),
    ("session.rs", "pub fn opened_damaged(&mut self, key: RecordsKey)", "the session's state"),
    ("session.rs", "pub fn begin_switch(&mut self) -> Result<(), String>", "the session's state"),
    ("session.rs", "pub fn switch_abandoned(&mut self)", "the session's state"),
    ("session.rs", "pub fn switch_ready(&mut self)", "the session's state"),
    ("session.rs", "pub fn hold(&mut self)", "the session's state"),
    ("session.rs", "pub fn released(&mut self)", "the session's state"),
    ("session.rs", "pub fn set_pending(&mut self, prepared: Prepared)", "the session's state"),
    ("session.rs", "pub fn take_pending(&mut self) -> Option<Prepared>", "the session's state"),
    ("session.rs", "pub fn forget_pending(&mut self)", "the session's state"),
    ("session.rs", "pub fn hold_backup(&mut self, backup: BackupKey)", "the session's state"),
    ("session.rs", "pub fn backup_for(&self, source: &Path) -> Option<&BackupKey>", "the session's state"),
    ("session.rs", "pub fn forget_backup(&mut self)", "the session's state"),
    ("session.rs", "pub fn take_backup_for(&mut self, source: &Path) -> Option<BackupKey>", "the session's state"),
];

/// The crate's source, by file.
const SOURCES: &[(&str, &str)] =
    &[("lib.rs", include_str!("../lib.rs")), ("restore.rs", include_str!("../restore.rs")), ("session.rs", include_str!("../session.rs"))];

/// Every `pub fn` (and `pub async fn`) in the crate's source, as its file
/// and its whole signature (up to the body, on one line).
fn public_functions() -> Vec<(&'static str, String)> {
    let mut found = Vec::new();
    for (file, source) in SOURCES {
        let lines: Vec<&str> = source.lines().collect();
        for (at, line) in lines.iter().enumerate() {
            let line = line.trim_start();
            if !(line.starts_with("pub fn ") || line.starts_with("pub async fn ")) {
                continue;
            }
            let mut signature = String::new();
            for part in &lines[at..] {
                let ends = part.contains('{') || part.trim_end().ends_with(';');
                signature.push_str(part.split('{').next().unwrap());
                signature.push(' ');
                if ends {
                    break;
                }
            }
            found.push((*file, signature.split_whitespace().collect::<Vec<_>>().join(" ")));
        }
    }
    found
}

/// A function's name, from its signature.
fn name_of(signature: &str) -> &str {
    let rest = signature.split("fn ").nth(1).unwrap_or_default();
    rest.split(|c: char| c == '(' || c == '<').next().unwrap_or_default()
}

/// The names a `pub use` makes public that are functions (snake_case), in every file.
fn re_exported_functions() -> Vec<String> {
    let mut names = Vec::new();
    for (_, source) in SOURCES {
        for statement in source.split(';') {
            // Only a statement whose line starts with it, not one in a comment.
            let Some(at) = statement.find("\npub use ").map(|at| at + 1) else { continue };
            let text = &statement[at + "pub use ".len()..];
            let list = match (text.find('{'), text.rfind('}')) {
                (Some(open), Some(close)) => &text[open + 1..close],
                _ => text.rsplit("::").next().unwrap_or_default(),
            };
            for item in list.split(',') {
                let name = item.split(" as ").last().unwrap_or_default().trim().rsplit("::").next().unwrap_or_default();
                if name.chars().next().is_some_and(|c| c.is_ascii_lowercase()) && name != "self" {
                    names.push(name.to_string());
                }
            }
        }
    }
    names
}

/// True when `name(` is called in `text` (not as the end of a longer name).
fn calls(text: &str, name: &str) -> bool {
    let needle = format!("{name}(");
    text.match_indices(&needle).any(|(at, _)| {
        text[..at].chars().next_back().is_none_or(|c| !(c.is_alphanumeric() || c == '_'))
    })
}

/// What `every_public_function_is_placed` finds wrong with `found` and `re_exported`; empty when nothing.
fn unplaced(found: &[(&str, String)], re_exported: &[String]) -> Vec<String> {
    let mut wrong = Vec::new();
    let mut listed: Vec<(&str, &str)> = DOES_NOT_TOUCH.iter().map(|(f, s, _)| (*f, *s)).collect();
    for (file, signature) in found {
        let name = name_of(signature);
        let touches = TOUCHES.contains(&name);
        let place = listed.iter().position(|(f, s)| f == file && s == signature);
        match (touches, place) {
            (true, Some(_)) => wrong.push(format!("`{signature}` is on both lists")),
            (true, None) => {}
            (false, Some(at)) => {
                listed.remove(at);
            }
            (false, None) => wrong.push(format!(
                "`{signature}` in {file} is public: add its name to TOUCHES (and call it in the table below) or its signature to DOES_NOT_TOUCH with the reason"
            )),
        }
    }
    for (file, signature) in listed {
        wrong.push(format!("`{signature}` in {file} is listed but is no longer a public function"));
    }
    for name in TOUCHES {
        let defined = found.iter().filter(|(_, s)| name_of(s) == *name).count();
        if defined != 1 {
            wrong.push(format!("`{name}` touches the records file and is defined {defined} times: give each its own name"));
        }
    }
    // A function made public with `pub use` must be one of the crate's own, placed above.
    for name in re_exported {
        if !found.iter().any(|(_, s)| name_of(s) == name) {
            wrong.push(format!("`{name}` is made public with `pub use` but is not one of this crate's placed functions"));
        }
    }
    wrong
}

#[test]
fn every_public_function_is_placed() {
    let found = public_functions();
    assert!(found.len() > 50, "{found:?}");
    let re_exported = re_exported_functions();
    assert!(re_exported.iter().any(|n| n == "stage_backup"), "{re_exported:?}");
    let wrong = unplaced(&found, &re_exported);
    assert!(wrong.is_empty(), "{wrong:#?}");
    // Each function that touches the records file is called below the line.
    let source = include_str!("rule.rs");
    let below = &source[source.find(&["// THE TABLE", " AND THE WALKS"].concat()).unwrap()..];
    for name in TOUCHES {
        assert!(calls(below, name), "`{name}` touches the records file but the table and the walks never call it");
    }
}

/// The net itself: a re-export from another crate, and a new function that
/// shares a name with one that does not touch the records file, are caught.
#[test]
fn the_placement_net_catches_a_re_export_and_a_name_shared_with_a_harmless_function() {
    let found = public_functions();
    assert!(unplaced(&found, &["put_back_previous".to_string()]).iter().any(|w| w.contains("put_back_previous")));
    let mut more = found.clone();
    more.push(("session.rs", "pub fn key(&self, dir: &Path) -> Option<RecordsKey>".to_string()));
    assert!(unplaced(&more, &[]).iter().any(|w| w.contains("pub fn key(&self, dir: &Path)")));
    let mut twice = found.clone();
    twice.push(("session.rs", "pub fn new(lock: RecordsLock) -> Self".to_string()));
    assert!(!unplaced(&twice, &[]).is_empty(), "the same signature twice");
    let mut other = found;
    other.push(("lib.rs", "pub fn open(dir: &Path) -> bool".to_string()));
    assert!(unplaced(&other, &[]).iter().any(|w| w.contains("`open`")));
}

// ---------------------------------------------------------------------------
// THE TABLE AND THE WALKS. Everything below is searched for the functions in
// TOUCHES.

/// A case of "a sign of a password and no records".
struct Case {
    name: &'static str,
    dir: TempFolder,
    key: RecordsKey,
    /// A copy a switch made of the records is waiting.
    copy: bool,
    /// The key file can be read.
    key_file: bool,
    /// A backup made with the records' own key file, when one could be made.
    same_key: Option<(TempFolder, PathBuf)>,
}

fn a_made_up_key() -> RecordsKey {
    RecordsKey::from_bytes(*b"made-up test key, not a real one")
}

fn cases() -> Vec<Case> {
    let mut list = Vec::new();
    let backup_of = |dir: &TempFolder, key: &RecordsKey, label: &str| {
        let out = TempFolder::new(label);
        back_up(&dir.0, &out.0, BACKUP, &schema(), Some(key)).unwrap();
        let path = out.join(BACKUP);
        (out, path)
    };

    let (dir, key) = protected_folder("rule-key");
    let same = backup_of(&dir, &key, "rule-key-out");
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    list.push(Case { name: "a good key file", dir, key, copy: false, key_file: true, same_key: Some(same) });

    let (dir, key) = protected_folder("rule-new");
    fs::rename(dir.join(KEY_FILE), keyfile::new_path(&dir.join(KEY_FILE))).unwrap();
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    list.push(Case { name: "a .new key file only", dir, key, copy: false, key_file: false, same_key: None });

    for (name, note) in [
        ("the switch note for on", Switched::On),
        ("the switch note for off", Switched::Off),
        ("the switch note for a protected restore", Switched::RestoreProtected),
    ] {
        let dir = TempFolder::new("rule-note");
        write_note(&dir.0, note, None).unwrap();
        list.push(Case { name, dir, key: a_made_up_key(), copy: false, key_file: false, same_key: None });
    }

    for (name, at) in [
        ("a turn-on copy waiting, its key file half-written", Some(Point::OnKeyWritten)),
        ("a turn-on copy waiting, nothing else", Some(Point::OnStaged)),
        ("a turn-on copy waiting, its key file in place", None),
    ] {
        let dir = TempFolder::new("rule-copy-on");
        plain_records(&dir);
        let prepared = prepare(PASSWORD, DATE).unwrap();
        match at {
            Some(at) => assert!(stop_at(at, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook))),
            None => turn_on(&dir.0, &schema(), &prepared).unwrap(),
        }
        fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
        let key = if at.is_none() { unlock(&dir.0, PASSWORD).unwrap() } else { a_made_up_key() };
        list.push(Case { name, dir, key, copy: true, key_file: at.is_none(), same_key: None });
    }

    // The turn-on copy whose note naming it was lost (the fourth review).
    let dir = TempFolder::new("rule-copy-no-note");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnNoted, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    fs::remove_file(dir.join(STAGED_INFO)).unwrap();
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    list.push(Case { name: "a turn-on copy waiting, its note lost", dir, key: a_made_up_key(), copy: true, key_file: false, same_key: None });

    let (dir, key) = protected_folder("rule-copy-off");
    let same = backup_of(&dir, &key, "rule-copy-off-out");
    turn_off(&dir.0, &schema(), &key).unwrap();
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    list.push(Case { name: "a turn-off copy waiting", dir, key, copy: true, key_file: true, same_key: Some(same) });
    list
}

/// What every function that looks at the records file must answer, and
/// leave, with the records file missing or empty beside a sign of a password.
fn every_entry_point_answers_missing(case: &Case, what: &str) {
    let (dir, key) = (&case.dir, &case.key);
    let before = dir.snapshot();
    let same = |at: &str| assert_eq!(dir.snapshot(), before, "{what}: {at} changed the data folder");
    let (_plain_out, plain_backup) = plain_backup("rule-plain");
    let (_from, _out, other) = other_protected_backup("rule-other");

    // Start-up, as the shell runs it, and what the screens are told.
    assert!(records_missing(&dir.0) && password_evidence(&dir.0), "{what}");
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Missing { .. }), "{what}: start_up");
    let started = start(&dir.0, &schema(), LATER);
    assert!(matches!(started.lock, Lock::Missing { .. }) && started.restore.is_none(), "{what}: start");
    assert!(matches!(lock_now(&dir.0), Lock::Missing { .. }), "{what}: lock_now");
    same("start-up");
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    let state = session.lock_state(&dir.0);
    assert_eq!(state.state, "missing", "{what}");
    assert_eq!(state.copy_waiting, case.copy, "{what}: copy_waiting");
    assert_eq!(session.opened_by_shell(&dir.0).unwrap_err(), NOT_WHERE_KEPT, "{what}: the SQL plugin is never given the records");
    assert!(session.may_unlock(&dir.0, false).is_err() && session.may_unlock(&dir.0, true).is_err(), "{what}");
    assert!(session.switch_failed(&dir.0) == !dbfiles::restore_pending(&dir.0), "{what}: switch_failed only reads");
    assert_eq!(take_switch_note(&dir.0), None, "{what}: take_switch_note keeps the note, a sign of the password");
    assert!(!looks_encrypted(&dir.join(DATABASE_FILE)), "{what}");
    assert!(!protected_restore_waiting(&dir.0), "{what}");
    assert!(!restore_wants_new_password(&dir.0), "{what}");
    assert_eq!(starting_again_stuck(&dir.0), None, "{what}");
    same("the session");

    // The password and the recovery key.
    if let Ok(unlocked) = unlock(&dir.0, PASSWORD) {
        assert!(password_is_right(&dir.0, PASSWORD, &unlocked).is_ok(), "{what}");
        let opened = open(&dir.0, &schema(), LATER, &unlocked).unwrap();
        assert!(opened.missing, "{what}: open after the password");
        let mut session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
        assert!(matches!(session.after_open(&dir.0, unlocked, &opened), Next::Missing), "{what}: after_open");
        assert_eq!(session.lock_state(&dir.0).state, "missing", "{what}");
    }
    let opened = open(&dir.0, &schema(), LATER, key).unwrap();
    assert!(opened.missing && opened.outcome.is_none(), "{what}: open");
    // Whatever `open` answered, the shell's next step is "missing" while the file is not there.
    let pretend = Opened { encrypted: false, outcome: None, damaged: false, missing: false };
    let mut session = Session::new(RecordsLock::NoKeyNeeded);
    assert!(matches!(session.after_open(&dir.0, key.duplicate(), &pretend), Next::Missing), "{what}: after_open");
    assert_eq!(session.opened_by_shell(&dir.0).unwrap_err(), NOT_WHERE_KEPT, "{what}");
    session.now_missing(&dir.0);
    assert_eq!(session.lock_state(&dir.0).state, "missing", "{what}: now_missing");
    let typed = "1234 ".repeat(16);
    assert_eq!(
        unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, LATER).map(|_| ()),
        Err(Refused::Problem(Problem::RecordsMissing)),
        "{what}: the recovery key"
    );
    same("unlocking");

    // The restore steps the start-up screen offers.
    assert_eq!(restore_on_start(&dir.0, &schema(), LATER), None, "{what}: restore_on_start");
    assert_eq!(finish_restore(&dir.0, &schema(), LATER, None), None, "{what}: finish_restore");
    assert_eq!(finish_restore(&dir.0, &schema(), LATER, Some(key)), None, "{what}: finish_restore with a key");
    assert_eq!(unfinished_restore(&dir.0, None), None, "{what}: unfinished_restore");
    assert!(cancel_restore(&dir.0, LATER).unwrap_err().contains("not where PIToolkit keeps them"), "{what}: cancel_restore");
    assert!(dbfiles::put_back_previous(&dir.0).is_err(), "{what}: put_back_previous");
    set_aside_stale_key(&dir.0, LATER);
    same("the restore steps");

    // Restoring a backup, each refused for its own reason.
    let refused_plain = if case.copy { COPY_WAITING_WHILE_MISSING } else { PLAIN_WHILE_MISSING };
    assert_eq!(check_backup(&dir.0, &plain_backup, &schema(), None).unwrap_err(), refused_plain, "{what}: check_backup");
    assert_eq!(stage_restore(&dir.0, &plain_backup, &schema(), None).unwrap_err(), refused_plain, "{what}: stage_restore");
    assert_eq!(backup_needs_key(&dir.0, &other, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Ok }, "{what}");
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    let refused_other = if case.copy {
        COPY_WAITING_WHILE_MISSING
    } else if case.key_file {
        OTHER_PASSWORD_WHILE_MISSING
    } else {
        CANNOT_TELL_WHILE_MISSING
    };
    assert_eq!(stage_backup(&dir.0, &schema(), &backup, None).unwrap_err(), refused_other, "{what}: stage_backup, another password");
    if let (true, Some((_out, path))) = (case.copy, &case.same_key) {
        // A backup with the very same key is refused too, for the copy kept.
        let (backup, _) = open_backup(&dir.0, path, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
        assert_eq!(stage_backup(&dir.0, &schema(), &backup, None).unwrap_err(), COPY_WAITING_WHILE_MISSING, "{what}: the same key");
    }
    same("the restores");

    // Changing the password, backups and the unprotected copy.
    assert!(turn_on(&dir.0, &schema(), &prepare(PASSWORD, DATE).unwrap()).is_err(), "{what}: turn_on");
    same("turn_on");
    assert!(turn_off(&dir.0, &schema(), key).is_err(), "{what}: turn_off");
    same("turn_off");
    let out = TempFolder::new("rule-backup-out");
    assert!(back_up(&dir.0, &out.0, BACKUP, &schema(), None).is_err(), "{what}: back_up");
    assert!(back_up(&dir.0, &out.0, BACKUP, &schema(), Some(key)).is_err(), "{what}: back_up with a key");
    assert!(out.names().is_empty(), "{what}: nothing was left in the backup folder");
    let copies = unprotected_copies(&dir.0).unwrap();
    if copies.file_name.is_some() {
        assert!(delete_unprotected_copy(&dir.0, &schema(), key).is_err(), "{what}: delete_unprotected_copy");
    }
    assert!(delete_unprotected_copy(&dir.0, &schema(), key).is_err(), "{what}: delete_unprotected_copy");
    same("the copies");

    match startup_status(&dir.0, &schema(), None, Some(NotOpen::Missing), true) {
        DatabaseStatus::Unreadable { message } => assert!(message.contains("not where PIToolkit keeps it"), "{what}"),
        other => panic!("{what}: {other:?}"),
    }
    same("startup_status");
    assert!(!dir.join(DATABASE_FILE).exists() || fs::metadata(dir.join(DATABASE_FILE)).unwrap().len() == 0, "{what}");
}

#[test]
fn with_a_sign_of_a_password_and_no_records_every_entry_point_creates_nothing_and_says_missing() {
    for emptied in [false, true] {
        for case in cases() {
            if emptied {
                fs::write(case.dir.join(DATABASE_FILE), b"").unwrap();
            }
            let what = format!("{}, records file {}", case.name, if emptied { "empty" } else { "missing" });
            every_entry_point_answers_missing(&case, &what);
        }
    }
}

// ---------------------------------------------------------------------------
// The shell, one start at a time.

/// What one start of the app came to, as the screens see it.
pub(super) struct Start {
    /// What `lock_state` tells the screens.
    pub(super) state: &'static str,
    /// What `records_opened_by_shell` answers.
    pub(super) by_shell: Result<bool, String>,
    /// What a restore waiting at this start did.
    pub(super) restore: Option<RestoreOutcome>,
}

/// One start, as the shell runs it up to the screens' first ask for the
/// records: `start` while the app is built; `lock_state`; with a password,
/// `unlock`, `open`, `after_open` and the pool; then `records_opened_by_shell`
/// and what the SQL plugin would do with the answer. Asserts that no records
/// file is made beside a sign of a password: the only new `pitoolkit.db` is a
/// restore put in place, or the SQL plugin's on an install with no sign.
pub(super) fn a_start(dir: &TempFolder, stamp: &str, password: Option<&str>) -> Start {
    let live = dir.join(DATABASE_FILE);
    let had_records = has_content(&live);
    let started = start(&dir.0, &schema(), stamp);
    let mut restore = started.restore;
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    let mut state = session.lock_state(&dir.0).state;
    if let (Some(password), "locked") = (password, state) {
        let key = unlock(&dir.0, password).unwrap();
        let opened = open(&dir.0, &schema(), stamp, &key).unwrap();
        restore = opened.outcome.clone().or(restore);
        match session.after_open(&dir.0, key, &opened) {
            Next::OpenWithKey(key) => match open_pool(&live, Some(&key)) {
                Ok(()) => session.opened(key),
                Err(_) if password_evidence(&dir.0) && !has_content(&live) => session.now_missing(&dir.0),
                Err(e) => panic!("{e}"),
            },
            Next::OpenPlain => {
                open_pool(&live, None).unwrap();
                session.opened_plain();
            }
            Next::Missing | Next::Damaged | Next::NotInPlace => {}
        }
        state = session.lock_state(&dir.0).state;
    }
    let by_shell = session.opened_by_shell(&dir.0);
    match &by_shell {
        // The SQL plugin loads the records, making them if there are none.
        Ok(false) if !has_content(&live) => {
            assert!(!password_evidence(&dir.0), "the SQL plugin was asked to make records beside a sign of a password");
            plain_records(dir);
        }
        // The shell hands its pool over, opening it now if it has not (`ensure_open`), never making the file.
        Ok(true) if !has_content(&live) => assert!(open_pool(&live, session.key().as_ref()).is_err()),
        _ => {}
    }
    if !had_records && has_content(&live) {
        // Only a restore moves a file to that name: the backup put in place,
        // or the records it had moved aside put back after it failed.
        assert!(
            restore.is_some() || !password_evidence(&dir.0),
            "a records file appeared that no restore put in place, beside a sign of a password"
        );
    }
    Start { state, by_shell, restore }
}

/// Opens the records as the shell does (with the key, or plain as they are), and closes them.
pub(super) fn open_pool(path: &Path, key: Option<&RecordsKey>) -> Result<(), String> {
    let (path, key) = (path.to_path_buf(), key.map(RecordsKey::duplicate));
    block(async move {
        let pool = match key {
            Some(key) => dbfiles::open_records_pool_as_they_are(&path, &key).await?,
            None => dbfiles::open_plain_pool(&path).await?,
        };
        pool.close().await;
        Ok(())
    })
}

fn failed(start: &Start) -> bool {
    matches!(start.restore, Some(RestoreOutcome::Failed { .. }))
}

// ---------------------------------------------------------------------------
// The first exception: a backup made with the records' own key file,
// restored from the missing-records screen.

#[derive(Debug, Clone, Copy, PartialEq)]
enum AtTheRestart {
    /// Nothing goes wrong.
    Fine,
    /// The records file was emptied meanwhile: an empty file holds nothing,
    /// so the restore goes ahead.
    Emptied,
    /// The waiting copy fails its check.
    CopySpoilt,
    /// A log the security program left is in the way.
    LogInTheWay,
}

#[test]
fn a_same_key_restore_from_the_missing_screen_walked_through_the_next_starts() {
    for at in [AtTheRestart::Fine, AtTheRestart::Emptied, AtTheRestart::CopySpoilt, AtTheRestart::LogInTheWay] {
        let (dir, key) = protected_folder("walk-same-key");
        let out = TempFolder::new("walk-same-key-out");
        back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
        let away = TempFolder::new("walk-same-key-away");
        let held = take_away(&dir, &away);
        if at == AtTheRestart::LogInTheWay {
            fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
        }
        assert_eq!(a_start(&dir, STAMP, None).state, "missing", "{at:?}");
        let (backup, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
        stage_backup(&dir.0, &schema(), &backup, None).unwrap();
        match at {
            AtTheRestart::Emptied => fs::write(dir.join(DATABASE_FILE), b"").unwrap(),
            AtTheRestart::CopySpoilt => {
                let staged = dir.join(STAGED_FILE);
                let len = fs::metadata(&staged).unwrap().len() as usize;
                garble(&staged, 4096, len);
            }
            _ => {}
        }

        // The next start: the password, then the restore.
        let next = a_start(&dir, LATER, Some(PASSWORD));
        match at {
            AtTheRestart::Fine | AtTheRestart::Emptied => {
                assert_eq!((next.state, next.by_shell.clone()), ("unlocked", Ok(true)), "{at:?}");
                assert!(matches!(next.restore, Some(RestoreOutcome::Applied { kept_as: None, .. })), "{at:?}");
                assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
                // And the one after.
                let after = a_start(&dir, "20261128-101700", Some(PASSWORD));
                assert_eq!((after.state, after.by_shell), ("unlocked", Ok(true)), "{at:?}");
            }
            AtTheRestart::CopySpoilt | AtTheRestart::LogInTheWay => {
                assert_eq!(next.state, "missing", "{at:?}");
                assert_eq!(next.by_shell.clone().unwrap_err(), NOT_WHERE_KEPT, "{at:?}");
                assert!(failed(&next), "{at:?}: the restore's outcome is kept for the screen");
                assert!(dbfiles::restore_pending(&dir.0), "{at:?}: still waiting, for Try again");
                assert!(!dir.join(DATABASE_FILE).exists() && dir.join(KEY_FILE).exists(), "{at:?}");

                // Try again: the same, and still nothing made.
                let again = a_start(&dir, "20261128-101700", Some(PASSWORD));
                assert_eq!(again.state, "missing", "{at:?}");
                assert!(failed(&again), "{at:?}");

                // Cancel the restore: only the copy goes; the key file stays.
                cancel_restore(&dir.0, "20261128-101800").unwrap();
                assert!(!dbfiles::restore_pending(&dir.0) && dir.join(KEY_FILE).exists(), "{at:?}: {:?}", dir.names());
                assert!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).is_empty(), "{at:?}: nothing set aside");
                let after = a_start(&dir, "20261128-101900", Some(PASSWORD));
                assert_eq!(after.state, "missing", "{at:?}");

                // The file comes back: the password opens it, as before.
                let _ = fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal"));
                fs::rename(&held, dir.join(DATABASE_FILE)).unwrap();
                let back = a_start(&dir, "20261128-102000", Some(PASSWORD));
                assert_eq!((back.state, back.by_shell), ("unlocked", Ok(true)), "{at:?}");
                assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
            }
        }
    }
}

#[test]
fn a_protected_backup_onto_an_install_with_no_records_file_that_fails_at_the_restart_waits_and_can_be_given_up() {
    let (_from, _out, other) = other_protected_backup("walk-onto-nothing");
    let dir = TempFolder::new("walk-onto-nothing-here");
    assert_eq!(a_start(&dir, STAMP, None).state, "off");
    // No password was ever set here, and the records file is not there.
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    let staged = dir.join(STAGED_FILE);
    let len = fs::metadata(&staged).unwrap().len() as usize;
    garble(&staged, 4096, len);

    let next = a_start(&dir, LATER, Some(PASSWORD));
    assert_eq!(next.state, "missing");
    assert!(failed(&next) && next.by_shell.is_err());
    let mut session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
    session.now_missing(&dir.0);
    assert!(session.lock_state(&dir.0).restore_waiting, "the screen says it is the backup that waits");
    // Cancelling gives it up whole: the backup's key file is set aside, and
    // the next start is a new install again.
    cancel_restore(&dir.0, "20261128-101700").unwrap();
    assert!(!password_evidence(&dir.0), "{:?}", dir.names());
    let after = a_start(&dir, "20261128-101800", None);
    assert_eq!((after.state, after.by_shell), ("off", Ok(false)));
}

// ---------------------------------------------------------------------------
// The second exception: starting again from the missing-records screen.

#[derive(Debug, Clone, Copy)]
enum Waiting {
    Nothing,
    TurnOnCopy,
}

fn missing_with(waiting: Waiting, label: &str) -> (TempFolder, TempFolder) {
    let dir = TempFolder::new(label);
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    match waiting {
        Waiting::Nothing => {
            turn_on(&dir.0, &schema(), &prepared).unwrap();
            let key = unlock(&dir.0, PASSWORD).unwrap();
            open(&dir.0, &schema(), STAMP, &key).unwrap();
            let _ = take_switch_note(&dir.0);
        }
        Waiting::TurnOnCopy => assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook))),
    }
    let away = TempFolder::new(&format!("{label}-away"));
    take_away(&dir, &away);
    (dir, away)
}

#[test]
fn starting_again_from_the_missing_screen_walked_through_the_next_starts() {
    for waiting in [Waiting::Nothing, Waiting::TurnOnCopy] {
        // It works.
        let (dir, _away) = missing_with(waiting, "walk-again");
        assert_eq!(a_start(&dir, STAMP, None).state, "missing", "{waiting:?}");
        start_again(&dir.0, LATER).unwrap();
        assert!(!password_evidence(&dir.0), "{waiting:?}: {:?}", dir.names());
        let next = a_start(&dir, "20261128-101700", None);
        // A new install: the SQL plugin makes the records, as it always has.
        assert_eq!((next.state, next.by_shell), ("off", Ok(false)), "{waiting:?}");
        let after = a_start(&dir, "20261128-101800", None);
        assert_eq!((after.state, after.by_shell), ("off", Ok(false)), "{waiting:?}");

        // A step fails, and everything is put back: still missing, at this start and the next.
        for at in [Point::AgainNoted, Point::AgainWaitingHeld, Point::AgainSidesMoved, Point::AgainRecordsMoved, Point::AgainKeyMoved] {
            let (dir, _away) = missing_with(waiting, "walk-again-fails");
            let before = dir.snapshot();
            assert!(start_again_with(&dir.0, LATER, &mut fail_at(at)).unwrap_err().contains("Nothing was changed"), "{waiting:?} {at:?}");
            assert_eq!(dir.snapshot(), before, "{waiting:?} {at:?}");
            for stamp in ["20261128-101700", "20261128-101800"] {
                let next = a_start(&dir, stamp, Some(PASSWORD));
                assert_eq!(next.state, "missing", "{waiting:?} {at:?}");
                assert!(next.by_shell.is_err(), "{waiting:?} {at:?}");
            }
        }

        // A step fails and putting back fails too: the next start finishes it.
        let (dir, _away) = missing_with(waiting, "walk-again-stuck");
        let mut hook = |p| if p == Point::AgainKeyMoved || p == Point::MoveBack { Err(io::Error::other("made to fail")) } else { Ok(()) };
        assert!(start_again_with(&dir.0, LATER, &mut hook).unwrap_err().contains("Nothing has been deleted"), "{waiting:?}");
        assert!(starting_again_stuck(&dir.0).is_some());
        let next = a_start(&dir, "20261128-101700", None);
        assert_eq!((next.state, next.by_shell), ("off", Ok(false)), "{waiting:?}");
        let after = a_start(&dir, "20261128-101800", None);
        assert_eq!(after.state, "off", "{waiting:?}");

        // Stopped at each step: the next start finishes it.
        for at in [Point::AgainNoted, Point::AgainWaitingHeld, Point::AgainSidesMoved, Point::AgainRecordsMoved, Point::AgainKeyMoved] {
            let (dir, _away) = missing_with(waiting, "walk-again-stop");
            assert!(stop_at(at, |hook| start_again_with(&dir.0, LATER, hook)), "{waiting:?} {at:?}");
            let next = a_start(&dir, "20261128-101700", None);
            assert_eq!((next.state, next.by_shell), ("off", Ok(false)), "{waiting:?} {at:?}");
            let after = a_start(&dir, "20261128-101800", None);
            assert_eq!(after.state, "off", "{waiting:?} {at:?}");
        }
    }

    // The copy cannot take the set-aside name: it stays under its waiting
    // name, and the notice says so in its own words.
    let (dir, _away) = missing_with(Waiting::TurnOnCopy, "walk-again-name-taken");
    let base = dbfiles::kept_name_with(&dir.0, dbfiles::SET_ASIDE_PREFIX, LATER);
    let taken = dir.join(&base);
    let mut hook = |p| {
        if p == Point::AgainKeyMoved {
            fs::create_dir(&taken).unwrap();
        }
        Ok(())
    };
    start_again_with(&dir.0, LATER, &mut hook).unwrap();
    let mut session = Session::new(RecordsLock::from_lock(start(&dir.0, &schema(), "20261128-101700").lock));
    let state = session.lock_state(&dir.0);
    assert_eq!((state.state, state.just_switched), ("off", Some(Switched::StartedAgainCopyWaiting)));
    assert!(not_plain(&dir.join(&format!("{base}.waiting"))), "the copy is kept: {:?}", dir.names());
}

// ---------------------------------------------------------------------------
// The third exception: a restore that already moved the records aside.

/// Protected records with a backup made with their own key waiting, stopped
/// just after the restore moved the records aside (step 4).
pub(super) fn moved_aside(label: &str) -> (TempFolder, RecordsKey, String) {
    let (dir, key) = protected_folder(label);
    let out = TempFolder::new(&format!("{label}-out"));
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    stage_restore(&dir.0, &out.join(BACKUP), &schema(), Some(&key)).unwrap();
    let kept = dbfiles::kept_name(&dir.0, STAMP);
    fs::write(dir.join("pitoolkit-restore-moving.txt"), format!("{kept}\n")).unwrap();
    fs::rename(dir.join(DATABASE_FILE), dir.join(&kept)).unwrap();
    assert!(dbfiles::unfinished_restore(&dir.0).is_some_and(|u| u.kept.is_some()));
    (dir, key, kept)
}

#[test]
fn a_restore_that_moved_the_records_aside_walked_through_the_next_starts() {
    // It finishes at the password.
    let (dir, key, kept) = moved_aside("walk-moved");
    assert!(!records_missing(&dir.0), "the records are in the kept file, not missing");
    let next = a_start(&dir, LATER, Some(PASSWORD));
    assert_eq!((next.state, next.by_shell), ("unlocked", Ok(true)));
    assert!(matches!(next.restore, Some(RestoreOutcome::Applied { kept_as: Some(ref k), .. }) if *k == kept));
    assert!(companion_of(&dir.join(&kept)).exists(), "the kept records keep a key file");
    let after = a_start(&dir, "20261128-101700", Some(PASSWORD));
    assert_eq!((after.state, after.by_shell), ("unlocked", Ok(true)));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());

    // The waiting copy is spoilt: the records are put back, and open.
    let (dir, key, _kept) = moved_aside("walk-moved-spoilt");
    let staged = dir.join(STAGED_FILE);
    let len = fs::metadata(&staged).unwrap().len() as usize;
    garble(&staged, 4096, len);
    let next = a_start(&dir, LATER, Some(PASSWORD));
    assert!(failed(&next));
    assert_eq!((next.state, next.by_shell), ("unlocked", Ok(true)));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());

    // A log is in the way of both the restore and the way back: nothing is
    // opened or made, at this start and the next; the start-up screen offers
    // to finish it or put the records back, with the key.
    let (dir, key, kept) = moved_aside("walk-moved-stuck");
    fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
    for stamp in [LATER, "20261128-101700"] {
        let next = a_start(&dir, stamp, Some(PASSWORD));
        assert!(failed(&next), "{stamp}");
        assert_eq!(next.state, "unlocked", "{stamp}: the key is held for the start-up screen");
        assert!(!dir.join(DATABASE_FILE).exists(), "{stamp}");
        assert!(unfinished_restore(&dir.0, Some(&key)).is_some_and(|u| u.kept.as_deref() == Some(kept.as_str())), "{stamp}");
        // Without the password too, the shell never hands them to the SQL plugin.
        let started = start(&dir.0, &schema(), stamp);
        let session = Session::new(RecordsLock::from_lock(started.lock));
        assert!(session.opened_by_shell(&dir.0) != Ok(false), "{stamp}");
    }
    // The log goes; "Put back my previous records" from the start-up screen.
    fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal")).unwrap();
    assert_eq!(dbfiles::put_back_previous(&dir.0).unwrap(), kept);
    let back = a_start(&dir, "20261128-101800", Some(PASSWORD));
    assert_eq!((back.state, back.by_shell), ("unlocked", Ok(true)));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
    let after = a_start(&dir, "20261128-101900", Some(PASSWORD));
    assert_eq!(after.state, "unlocked");

    // Or "Finish the restore" from there, with the key.
    let (dir, key, _kept) = moved_aside("walk-moved-finish");
    fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
    assert_eq!(a_start(&dir, LATER, Some(PASSWORD)).state, "unlocked");
    fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal")).unwrap();
    assert!(matches!(finish_restore(&dir.0, &schema(), "20261128-101700", Some(&key)), Some(RestoreOutcome::Applied { .. })));
    let after = a_start(&dir, "20261128-101800", Some(PASSWORD));
    assert_eq!((after.state, after.by_shell), ("unlocked", Ok(true)));
}
