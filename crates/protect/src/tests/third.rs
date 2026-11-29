//! The third independent review's findings, each as the scenario that
//! showed it, and the one rule behind most of them, walked through every
//! entry point that looks at the records file. Every one of these failed
//! before its fix.

use super::*;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const LATER: &str = "20261128-101600";
const LATER2: &str = "20261128-101700";

/// Overwrites bytes `from..to` of a file in place with a fixed pattern.
fn garble(path: &Path, from: usize, to: usize) {
    let mut bytes = fs::read(path).unwrap();
    let to = to.min(bytes.len());
    for (i, b) in bytes[from..to].iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    fs::write(path, bytes).unwrap();
}

/// Moves the records file out of the data folder, as a security program would.
fn take_away(dir: &TempFolder, away: &TempFolder) -> PathBuf {
    let to = away.join("held-by-a-security-program.db");
    fs::rename(dir.join(DATABASE_FILE), &to).unwrap();
    for side in ["-wal", "-shm", "-journal"] {
        let _ = fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), side));
    }
    to
}

fn groups_of(dir: &TempFolder) -> String {
    show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join(" ")
}

/// A plain backup, as one made before the password was set.
fn plain_backup(label: &str) -> (TempFolder, PathBuf) {
    let out = TempFolder::new(label);
    plain_records(&out);
    let path = out.join(DATABASE_FILE);
    (out, path)
}

/// A protected backup made on another PC, with another password.
fn other_protected_backup(label: &str) -> (TempFolder, TempFolder, PathBuf) {
    let (from, key) = protected_folder(label);
    let out = TempFolder::new(&format!("{label}-out"));
    back_up(&from.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    let path = out.join(BACKUP);
    (from, out, path)
}

// ---------------------------------------------------------------------------
// Finding 1: the records file goes while the password screen is up.

#[test]
fn the_right_password_after_the_records_file_went_shows_missing_and_keeps_the_key_file() {
    let (dir, key) = protected_folder("gone-at-password");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let away = TempFolder::new("gone-at-password-away");
    let held = take_away(&dir, &away);
    let before = dir.snapshot();

    let unlocked = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &unlocked).unwrap();
    assert!(opened.missing, "the right password must lead to the missing screen");
    assert!(!opened.encrypted && !opened.damaged && opened.outcome.is_none());
    assert_eq!(dir.snapshot(), before, "nothing is made, removed or set aside");
    // What the shell then holds: the records are missing, and never handed to the SQL plugin.
    let session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
    assert!(session.lock.is_missing());
    assert!(session.opened_by_shell().is_err());

    // The recovery key on the same screen says the same, and writes no new key file.
    let typed = groups_of(&dir);
    assert_eq!(
        unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, LATER).map(|_| ()),
        Err(Refused::Problem(Problem::RecordsMissing))
    );
    assert_eq!(dir.snapshot(), before);

    // The next start keeps the key file, and once the file is back the password opens it.
    assert!(matches!(start_up(&dir.0, &schema(), LATER2), Lock::Missing { .. }));
    assert_eq!(dir.snapshot(), before);
    fs::rename(&held, dir.join(DATABASE_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER2), Lock::Locked { .. }));
    let again = unlock(&dir.0, PASSWORD).unwrap();
    assert!(again.same_as(&key));
    let opened = open(&dir.0, &schema(), LATER2, &again).unwrap();
    assert!(opened.encrypted && !opened.missing && !opened.damaged);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}

#[test]
fn an_emptied_records_file_at_the_password_is_missing_too() {
    let (dir, _key) = protected_folder("emptied-at-password");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    fs::write(dir.join(DATABASE_FILE), b"").unwrap();
    let before = dir.snapshot();
    let opened = open(&dir.0, &schema(), LATER, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(opened.missing);
    assert_eq!(dir.snapshot(), before);
}

// ---------------------------------------------------------------------------
// Finding 2: a plain backup restored from the missing-records screen.

#[test]
fn a_plain_backup_is_refused_while_the_protected_records_are_missing() {
    let (dir, key) = protected_folder("plain-on-missing");
    let away = TempFolder::new("plain-on-missing-away");
    let held = take_away(&dir, &away);
    let (_out, backup) = plain_backup("plain-on-missing-backup");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    let before = dir.snapshot();

    for refused in [check_backup(&dir.0, &backup, &schema(), None).map(|_| ()), stage_restore(&dir.0, &backup, &schema(), None).map(|_| ())] {
        let message = refused.unwrap_err();
        assert!(message.contains("not protected"), "{message}");
        assert!(message.contains("Try again") && message.contains("Start again"), "{message}");
        assert!(message.contains("Nothing was changed"), "{message}");
    }
    assert_eq!(dir.snapshot(), before, "nothing was staged");

    // The screen's promise holds: the file comes back, and the password opens it.
    fs::rename(&held, dir.join(DATABASE_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), LATER, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(opened.encrypted);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}

#[test]
fn every_way_out_of_the_missing_screen_but_start_again_keeps_the_password_for_the_records() {
    // A backup made with this very password is restored in their place; the
    // records, once back, still open with the password, as a backup.
    let (dir, key) = protected_folder("missing-ways-out");
    let out = TempFolder::new("missing-ways-out-backup");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    let away = TempFolder::new("missing-ways-out-away");
    let held = take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    let (backup, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();

    // Cancelling it keeps the key file.
    cancel_restore(&dir.0, LATER).unwrap();
    assert!(dir.join(KEY_FILE).exists());
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Missing { .. }));

    // Restoring it opens with the password, and the returned file is then a
    // backup the same password opens.
    let (backup, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let unlocked = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &unlocked).unwrap();
    assert!(opened.encrypted && !opened.missing);
    assert!(dir.join(KEY_FILE).exists());
    assert_eq!(backup_needs_key(&dir.0, &held, &schema(), Some(&unlocked)), BackupNeeds::Nothing);

    // A backup made with another password is refused, and changes nothing.
    let (dir, _key) = protected_folder("missing-other");
    let away = TempFolder::new("missing-other-away");
    take_away(&dir, &away);
    let (_from, _out, other) = other_protected_backup("missing-other-backup");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    let before = dir.snapshot();
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    let message = stage_backup(&dir.0, &schema(), &backup, None).unwrap_err();
    assert!(message.contains("different password") && message.contains("Nothing was changed"), "{message}");
    assert_eq!(dir.snapshot(), before);
}

// ---------------------------------------------------------------------------
// Finding 3: a restore from the damaged-records screen that fails at unlock.

#[test]
fn a_restore_from_the_damaged_screen_that_fails_at_unlock_stays_waiting_and_says_what_is_true() {
    let (dir, key) = protected_folder("damaged-restore");
    let (_out, backup) = plain_backup("damaged-restore-backup");
    leave_log(&dir, PASSWORD);
    let live = dir.join(DATABASE_FILE);
    let len = fs::metadata(&live).unwrap().len() as usize;
    garble(&live, 4096, len);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    assert!(opened.damaged);
    stage_restore(&dir.0, &backup, &schema(), Some(&key)).unwrap();

    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), LATER, &key).unwrap();
    assert!(opened.damaged);
    let Some(RestoreOutcome::Failed { message, .. }) = &opened.outcome else { panic!("{:?}", opened.outcome) };
    // The fold may have rewritten the damaged file and removed its log: never "Nothing was changed".
    assert!(!message.contains("Nothing was changed") && !message.contains("as they were"), "{message}");
    assert!(message.contains("has not been moved"), "{message}");
    assert!(dbfiles::restore_pending(&dir.0), "the restore is still waiting");

    // The next start (the screen's Try again) puts it in place.
    assert!(matches!(start_up(&dir.0, &schema(), LATER2), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), LATER2, &key).unwrap();
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { .. })) && !opened.damaged, "{:?}", opened.outcome);
}

// ---------------------------------------------------------------------------
// Finding 4: which password the waiting protected restore wants.

#[test]
fn the_waiting_protected_restore_says_which_password_it_wants() {
    for with_recovery_key in [false, true] {
        let (_from, out, path) = {
            let (from, key) = protected_folder("which-password");
            let out = TempFolder::new("which-password-out");
            back_up(&from.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
            let path = out.join(BACKUP);
            (from, out, path)
        };
        let typed = {
            // The backup's recovery key is the one of the PC it came from.
            let file = keyfile::read(&companion_of(&path)).unwrap();
            let key = file.unlock(PASSWORD).unwrap();
            key.recovery_groups()
        };
        let dir = TempFolder::new("which-password-here");
        plain_records(&dir);
        let answer = if with_recovery_key {
            BackupAnswer::RecoveryKey { typed: &typed, new_password: Some(NEW_PASSWORD) }
        } else {
            BackupAnswer::Password(PASSWORD)
        };
        let (backup, _) = open_backup(&dir.0, &path, &schema(), answer, false).unwrap();
        stage_backup(&dir.0, &schema(), &backup, None).unwrap();
        let mut session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), LATER)));
        let state = session.lock_state(&dir.0);
        assert_eq!(state.state, "locked");
        assert!(state.restore_waiting);
        assert_eq!(state.restore_new_password, with_recovery_key);
        let password = if with_recovery_key { NEW_PASSWORD } else { PASSWORD };
        assert!(unlock(&dir.0, password).is_ok(), "the password the screen asks for opens it");
        drop(out);
    }
}

// ---------------------------------------------------------------------------
// Finding 5: undoing an unfinished turn-on while the records file is away.

#[test]
fn an_unfinished_turn_on_with_the_records_file_away_is_kept_and_missing() {
    let dir = TempFolder::new("turn-on-away");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    let away = TempFolder::new("turn-on-away-away");
    let held = take_away(&dir, &away);
    let before = dir.snapshot();
    assert!(before.contains_key(STAGED_FILE) && before.contains_key(&format!("{KEY_FILE}.new")));

    let lock = start_up(&dir.0, &schema(), STAMP);
    assert!(matches!(lock, Lock::Missing { .. }), "{lock:?}");
    assert_eq!(dir.snapshot(), before, "the encrypted copy and the half-written key file are kept");
    let mut session = Session::new(RecordsLock::from_lock(lock));
    let state = session.lock_state(&dir.0);
    assert_eq!(state.state, "missing");
    assert!(state.copy_waiting);
    assert!(session.opened_by_shell().is_err(), "the SQL plugin makes no new records");

    // Once the file is back, the turn-on is undone as before: the records are as they were.
    fs::rename(&held, dir.join(DATABASE_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
    assert_eq!(take_switch_note(&dir.0), Some(Switched::OnUndone));
}

#[test]
fn starting_again_with_the_records_file_away_keeps_the_copy_a_switch_made() {
    // Turning on, stopped with the key file half-written; the file is away for good.
    let dir = TempFolder::new("again-copy-on");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    let typed = prepared.recovery_key().groups.join(" ");
    assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    let away = TempFolder::new("again-copy-on-away");
    take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    let base = start_again(&dir.0, LATER).unwrap();
    // The encrypted copy is kept under the set-aside name, and nothing is left that says a password is set.
    assert!(not_plain(&dir.join(&base)), "{:?}", dir.names());
    assert_eq!(start_up(&dir.0, &schema(), LATER2), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgainCopy));
    // The recovery key the PI was shown opens the copy, as a backup.
    let (_, info) = open_backup(&dir.0, &dir.join(&base), &schema(), BackupAnswer::RecoveryKey { typed: &typed, new_password: Some(NEW_PASSWORD) }, false).unwrap();
    assert_eq!(info.cases, 3);

    // Turning off, waiting for the restart; the file is away for good.
    let (dir, _key) = protected_folder("again-copy-off");
    turn_off(&dir.0, &schema(), &_key).unwrap();
    let away = TempFolder::new("again-copy-off-away");
    take_away(&dir, &away);
    let lock = start_up(&dir.0, &schema(), STAMP);
    assert!(matches!(lock, Lock::Missing { .. }), "{lock:?}");
    assert!(dbfiles::restore_pending(&dir.0), "the plain copy is kept, not put in place");
    let base = start_again(&dir.0, LATER).unwrap();
    assert!(plain(&dir.join(&base)), "{:?}", dir.names());
    assert_eq!(plain_titles(&dir.join(&base)), three());
    assert_eq!(start_up(&dir.0, &schema(), LATER2), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgainCopy));
}

// ---------------------------------------------------------------------------
// Finding 6: the support file's words, the recovery key on a double fault,
// and the pool after a recovered panic.

#[test]
fn the_support_file_says_why_the_records_are_not_open() {
    let dir = TempFolder::new("words");
    let words = |not_open| match startup_status(&dir.0, &schema(), None, Some(not_open), false) {
        DatabaseStatus::Unreadable { message } => message,
        other => panic!("{other:?}"),
    };
    assert!(words(NotOpen::Locked).contains("have not been opened yet"));
    let missing = words(NotOpen::Missing);
    assert!(missing.contains("not where PIToolkit keeps it"), "{missing}");
    let damaged = words(NotOpen::Damaged);
    assert!(damaged.contains("damaged") && !damaged.contains("have not been opened yet"), "{damaged}");
}

#[test]
fn the_right_recovery_key_on_damaged_records_with_a_damaged_or_missing_key_file_is_not_called_wrong() {
    for key_file in ["damaged", "missing"] {
        let (dir, _key) = protected_folder("double-fault");
        let typed = groups_of(&dir);
        garble(&dir.join(DATABASE_FILE), 16, 4096);
        if key_file == "damaged" {
            fs::write(dir.join(KEY_FILE), b"{ not a key file").unwrap();
        } else {
            fs::remove_file(dir.join(KEY_FILE)).unwrap();
        }
        let _ = start_up(&dir.0, &schema(), STAMP);
        let before = dir.snapshot();
        let got = unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP).map(|_| ());
        assert_eq!(got, Err(Refused::Problem(Problem::NotForTheseOrDamaged)), "{key_file}");
        assert_eq!(dir.snapshot(), before);
    }
    // A key file that can be read and is for another key: the key is known to be another one.
    let (dir, _key) = protected_folder("double-fault-other");
    garble(&dir.join(DATABASE_FILE), 16, 4096);
    let other = prepare(PASSWORD, DATE).unwrap().recovery_key().groups.join(" ");
    let got = unlock_with_recovery_key(&dir.0, &schema(), &other, NEW_PASSWORD, STAMP).map(|_| ());
    assert_eq!(got, Err(Refused::Problem(Problem::NotForTheseRecords)));
}

// ---------------------------------------------------------------------------
// Finding 7: what the start-again notice says was set aside.

#[test]
fn the_start_again_notice_says_what_was_set_aside() {
    // Locked records.
    let (dir, _key) = protected_folder("notice-locked");
    start_again(&dir.0, LATER).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), LATER2), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgain));

    // The PI's own records, not protected, while a protected backup waited.
    let (_from, out, path) = other_protected_backup("notice-own");
    let dir = TempFolder::new("notice-own-here");
    plain_records(&dir);
    let (backup, _) = open_backup(&dir.0, &path, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let base = start_again(&dir.0, LATER).unwrap();
    assert!(plain(&dir.join(&base)));
    assert_eq!(start_up(&dir.0, &schema(), LATER2), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgainOwn));
    drop(out);

    // The records file missing: only the key file.
    let (dir, _key) = protected_folder("notice-missing");
    let away = TempFolder::new("notice-missing-away");
    take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    start_again(&dir.0, LATER).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), LATER2), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgainMissing));
}

// ---------------------------------------------------------------------------
// The one rule, at every entry point.

/// What every entry point must answer, and leave, with the records file
/// missing or empty beside a sign that a password was set.
fn every_entry_point_answers_missing(dir: &TempFolder, key: &RecordsKey, case: &str) {
    let before = dir.snapshot();
    let same = |at: &str| assert_eq!(dir.snapshot(), before, "{case}: {at} changed the data folder");
    let (_plain_out, plain) = plain_backup("rule-plain");
    let (_from, _out, other) = other_protected_backup("rule-other");

    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Missing { .. }), "{case}: start_up");
    same("start_up");
    assert!(matches!(lock_now(&dir.0), Lock::Missing { .. }), "{case}: lock_now");
    let mut session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), LATER)));
    assert_eq!(session.lock_state(&dir.0).state, "missing", "{case}");
    assert!(session.opened_by_shell().is_err(), "{case}: the SQL plugin is never given the records");
    assert!(session.may_unlock(&dir.0, false).is_err() && session.may_unlock(&dir.0, true).is_err(), "{case}");
    same("lock_state");

    if let Ok(unlocked) = unlock(&dir.0, PASSWORD) {
        assert!(open(&dir.0, &schema(), LATER, &unlocked).unwrap().missing, "{case}: open after the password");
    }
    let opened = open(&dir.0, &schema(), LATER, key).unwrap();
    assert!(opened.missing && opened.outcome.is_none(), "{case}: open");
    same("open");
    let typed = "1234 ".repeat(16);
    assert_eq!(
        unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, LATER).map(|_| ()),
        Err(Refused::Problem(Problem::RecordsMissing)),
        "{case}: the recovery key"
    );
    same("unlock_with_recovery_key");

    assert_eq!(restore_on_start(&dir.0, &schema(), LATER), None, "{case}: restore_on_start");
    assert_eq!(finish_restore(&dir.0, &schema(), LATER, None), None, "{case}: finish_restore");
    assert_eq!(finish_restore(&dir.0, &schema(), LATER, Some(key)), None, "{case}: finish_restore with a key");
    assert_eq!(unfinished_restore(&dir.0, None), None, "{case}: unfinished_restore");
    assert!(cancel_restore(&dir.0, LATER).is_err(), "{case}: cancel_restore");
    same("the restore steps");

    assert!(check_backup(&dir.0, &plain, &schema(), None).is_err(), "{case}: check_backup with a plain backup");
    assert!(stage_restore(&dir.0, &plain, &schema(), None).is_err(), "{case}: stage_restore with a plain backup");
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    assert!(stage_backup(&dir.0, &schema(), &backup, None).is_err(), "{case}: stage_backup with another password");
    same("the restores");

    match startup_status(&dir.0, &schema(), None, Some(NotOpen::Missing), true) {
        DatabaseStatus::Unreadable { message } => assert!(message.contains("not where PIToolkit keeps it"), "{case}"),
        other => panic!("{case}: {other:?}"),
    }
    same("startup_status");
}

#[test]
fn with_a_sign_of_a_password_and_no_records_every_entry_point_creates_nothing_and_says_missing() {
    type Setup = fn() -> (TempFolder, RecordsKey);
    let cases: Vec<(&str, Setup)> = vec![
        ("a good key file", || {
            let (dir, key) = protected_folder("rule-key");
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            (dir, key)
        }),
        ("a .new key file only", || {
            let (dir, key) = protected_folder("rule-new");
            fs::rename(dir.join(KEY_FILE), keyfile::new_path(&dir.join(KEY_FILE))).unwrap();
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            (dir, key)
        }),
        ("the switch note for on", || {
            let dir = TempFolder::new("rule-note-on");
            write_note(&dir.0, Switched::On, None).unwrap();
            (dir, RecordsKey::from_bytes(*b"made-up test key, not a real one"))
        }),
        ("the switch note for off", || {
            let dir = TempFolder::new("rule-note-off");
            write_note(&dir.0, Switched::Off, None).unwrap();
            (dir, RecordsKey::from_bytes(*b"made-up test key, not a real one"))
        }),
        ("the switch note for a protected restore", || {
            let dir = TempFolder::new("rule-note-restore");
            write_note(&dir.0, Switched::RestoreProtected, None).unwrap();
            (dir, RecordsKey::from_bytes(*b"made-up test key, not a real one"))
        }),
        ("a turn-on copy waiting, its key file half-written", || {
            let dir = TempFolder::new("rule-copy-on-new");
            plain_records(&dir);
            let prepared = prepare(PASSWORD, DATE).unwrap();
            assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            (dir, RecordsKey::from_bytes(*b"made-up test key, not a real one"))
        }),
        ("a turn-on copy waiting, its key file in place", || {
            let dir = TempFolder::new("rule-copy-on");
            plain_records(&dir);
            let prepared = prepare(PASSWORD, DATE).unwrap();
            turn_on(&dir.0, &schema(), &prepared).unwrap();
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            let key = unlock(&dir.0, PASSWORD).unwrap();
            (dir, key)
        }),
        ("a turn-on copy waiting, nothing else", || {
            let dir = TempFolder::new("rule-copy-on-alone");
            plain_records(&dir);
            let prepared = prepare(PASSWORD, DATE).unwrap();
            assert!(stop_at(Point::OnStaged, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            (dir, RecordsKey::from_bytes(*b"made-up test key, not a real one"))
        }),
        ("a turn-off copy waiting", || {
            let (dir, key) = protected_folder("rule-copy-off");
            turn_off(&dir.0, &schema(), &key).unwrap();
            fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
            (dir, key)
        }),
    ];
    for (case, setup) in cases {
        for emptied in [false, true] {
            let (dir, key) = setup();
            if emptied {
                fs::write(dir.join(DATABASE_FILE), b"").unwrap();
            }
            every_entry_point_answers_missing(&dir, &key, &format!("{case}, records file {}", if emptied { "empty" } else { "missing" }));
        }
    }
}

#[test]
fn with_no_sign_of_a_password_and_no_records_file_every_entry_point_is_as_before() {
    let notes: [Option<Switched>; 5] =
        [None, Some(Switched::OnUndone), Some(Switched::RestoreUndone), Some(Switched::OffUndone), Some(Switched::StartedAgain)];
    for note in notes {
        for emptied in [false, true] {
            let case = format!("note {:?}, records file {}", note, if emptied { "empty" } else { "missing" });
            let dir = TempFolder::new("fresh");
            if let Some(note) = note {
                write_note(&dir.0, note, None).unwrap();
            }
            if emptied {
                fs::write(dir.join(DATABASE_FILE), b"").unwrap();
            }
            let before = dir.snapshot();
            let same = |at: &str| assert_eq!(dir.snapshot(), before, "{case}: {at}");
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "{case}");
            same("start_up");
            assert_eq!(lock_now(&dir.0), Lock::Off, "{case}");
            assert_eq!(restore_on_start(&dir.0, &schema(), STAMP), None, "{case}");
            assert_eq!(unfinished_restore(&dir.0, None), None, "{case}");
            assert_eq!(cancel_restore(&dir.0, STAMP), Ok(()), "{case}");
            assert_eq!(startup_status(&dir.0, &schema(), None, None, true), DatabaseStatus::Fresh, "{case}");
            let session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), STAMP)));
            assert_eq!(session.opened_by_shell(), Ok(false), "{case}: the SQL plugin opens a new install as always");
            same("the checks");
            // A plain backup restores onto a new install as before.
            let (_out, plain) = plain_backup("fresh-backup");
            assert_eq!(check_backup(&dir.0, &plain, &schema(), None).unwrap().cases, 3, "{case}");
            stage_restore(&dir.0, &plain, &schema(), None).unwrap();
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "{case}");
            assert!(matches!(restore_on_start(&dir.0, &schema(), STAMP), Some(RestoreOutcome::Applied { kept_as: None, .. })), "{case}");
            assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three(), "{case}");
        }
    }
}

#[test]
fn after_a_recovered_panic_the_shell_is_told_once_to_close_the_records() {
    let session = Mutex::new(Session::new(RecordsLock::NoKeyNeeded));
    let _ = catch_unwind(AssertUnwindSafe(|| {
        let _held = session.lock().unwrap();
        panic!("made to fail for a test");
    }));
    let mut held = lock_session(&session);
    assert!(held.take_close_records(), "the records are taken from the SQL plugin");
    assert!(!held.take_close_records(), "once");
    assert_eq!(held.refuse_while_held().unwrap_err(), STOPPED);
    assert_eq!(held.opened_by_shell().unwrap_err(), STOPPED);
}
