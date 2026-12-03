//! What the shell holds between commands (`Session`): one switch at a time,
//! when writes are given back, the switch note read once, and the answers
//! the screens read.

use super::*;

#[test]
fn one_switch_at_a_time_decided_before_any_slow_work() {
    let mut session = Session::new(RecordsLock::NoKeyNeeded);
    session.begin_switch().unwrap();
    // A second switch command while the first is still checking its password.
    assert_eq!(session.begin_switch().unwrap_err(), BUSY);
    assert_eq!(session.refuse_while_held().unwrap_err(), BUSY);
    session.switch_abandoned();
    session.begin_switch().unwrap();
    session.switch_ready();
    // Ready and waiting for the restart: writes are held, and no switch or restore may start.
    assert_eq!(session.begin_switch().unwrap_err(), HELD);
    assert_eq!(session.opened_by_shell(Path::new(".")).unwrap_err(), HELD);
}

#[test]
fn a_failed_switch_gives_writes_back_only_when_nothing_it_made_is_left() {
    let (dir, key) = protected_folder("session-failed");
    let mut session = Session::new(RecordsLock::Unlocked(key.duplicate()));
    session.begin_switch().unwrap();
    session.hold();
    let _ = turn_off_with(&dir.0, &schema(), &key, &mut fail_at(Point::OffNoted));
    assert!(session.switch_failed(&dir.0), "undone: writes may be given back");
    session.released();
    assert!(!session.writes_held());
    assert_eq!(session.opened_by_shell(&dir.0), Ok(true));

    session.begin_switch().unwrap();
    session.hold();
    let mut hook = |p| if p == Point::OffNoted || p == Point::Cancel { Err(io::Error::other("made to fail")) } else { Ok(()) };
    let _ = turn_off_with(&dir.0, &schema(), &key, &mut hook);
    assert!(!session.switch_failed(&dir.0), "a copy is left: writes stay held until the restart");
    assert!(session.writes_held());
    assert!(session.refuse_while_held().is_err());
}

#[test]
fn the_switch_note_is_read_once_the_records_are_open_and_reported_for_the_whole_start() {
    let dir = TempFolder::new("session-note");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnKeyWritten, |h| {
        let _ = turn_on_with(&dir.0, &schema(), &prepared, h);
    }));
    let mut session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), STAMP)));
    for _ in 0..3 {
        let state = session.lock_state(&dir.0);
        assert_eq!((state.state, state.just_switched), ("off", Some(Switched::OnUndone)));
    }
    assert!(!dir.join(SWITCH_NOTE).exists());

    // Locked: the note waits for the unlock.
    let (dir, key) = protected_folder("session-locked");
    turn_off(&dir.0, &schema(), &key).unwrap();
    leave_log(&dir, PASSWORD);
    let mut session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), STAMP)));
    let state = session.lock_state(&dir.0);
    assert_eq!((state.state, state.just_switched), ("locked", None));
    assert!(dir.join(SWITCH_NOTE).exists());
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    // A switch to off just put plain records in place: the shell opens them
    // as they are, and the SQL plugin is never asked to load them.
    assert!(matches!(session.after_open(&dir.0, key, &opened), Next::OpenPlain));
    session.opened_plain();
    assert!(matches!(session.lock, RecordsLock::PlainOpen));
    assert_eq!(session.lock_state(&dir.0).just_switched, Some(Switched::Off));
    assert_eq!(session.opened_by_shell(&dir.0), Ok(true));
}

#[test]
fn the_recovery_key_is_accepted_for_records_that_look_protected_with_no_key_file() {
    let (dir, _key) = protected_folder("session-recover");
    fs::remove_file(dir.join(KEY_FILE)).unwrap();
    let session = Session::new(RecordsLock::from_lock(start_up(&dir.0, &schema(), STAMP)));
    assert!(!session.is_locked());
    assert!(session.may_unlock(&dir.0, true).is_ok());
    assert!(session.may_unlock(&dir.0, false).is_err());
    let plain = TempFolder::new("session-recover-plain");
    plain_records(&plain);
    assert!(Session::new(RecordsLock::NoKeyNeeded).may_unlock(&plain.0, true).is_err());
}

#[test]
fn a_protected_backup_is_held_for_the_file_chosen_only() {
    let (from, key) = protected_folder("session-backup");
    let out = TempFolder::new("session-backup-out");
    back_up(&from.0, &out.0, "b.db", &schema(), Some(&key)).unwrap();
    let dir = TempFolder::new("session-backup-to");
    let (held, _) = open_backup(&dir.0, &out.join("b.db"), &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    let mut session = Session::new(RecordsLock::NoKeyNeeded);
    session.hold_backup(held);
    assert!(session.backup_for(&out.join("b.db")).is_some());
    assert!(session.backup_for(&out.join("other.db")).is_none());
    assert!(format!("{session:?}").contains("BackupKey(hidden)"));
    session.forget_backup();
    assert!(session.backup_for(&out.join("b.db")).is_none());
}

#[test]
fn the_new_answers_have_the_shapes_the_screens_read() {
    assert_eq!(serde_json::to_value(Problem::NotForThisBackup).unwrap(), serde_json::json!("not-for-this-backup"));
    assert_eq!(serde_json::to_value(BackupNeeds::Nothing).unwrap(), serde_json::json!({ "needs": "nothing" }));
    assert_eq!(
        serde_json::to_value(BackupNeeds::Key { key_file: KeyFileState::Missing }).unwrap(),
        serde_json::json!({ "needs": "key", "keyFile": "missing" })
    );
    for (switched, word) in [(Switched::OnUndone, "on-undone"), (Switched::RestoreUndone, "restore-undone")] {
        assert_eq!(serde_json::to_value(switched).unwrap(), serde_json::json!(word));
    }
    assert_eq!(
        serde_json::to_value(UnprotectedCopies { file_name: Some("pitoolkit-before-encryption-20261128-101500.db".into()), others: 2 }).unwrap(),
        serde_json::json!({ "fileName": "pitoolkit-before-encryption-20261128-101500.db", "others": 2 })
    );
    let words: Vec<&str> = [KeyFileState::Ok, KeyFileState::Missing, KeyFileState::Damaged, KeyFileState::Newer].iter().map(|k| k.word()).collect();
    assert_eq!(words, ["ok", "missing", "damaged", "newer"]);
}
