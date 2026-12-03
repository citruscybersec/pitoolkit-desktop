//! The second independent review's findings, each as the scenario that
//! showed it. Every one of these failed before its fix.

use super::*;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const LATER: &str = "20261128-101600";

fn protected_backup(label: &str) -> (TempFolder, TempFolder, PathBuf, RecordsKey) {
    let (from, key) = protected_folder(label);
    let out = TempFolder::new(&format!("{label}-out"));
    back_up(&from.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    let path = out.join(BACKUP);
    (from, out, path, key)
}

/// Overwrites bytes `from..to` of a file in place with a fixed pattern.
fn garble(path: &Path, from: usize, to: usize) {
    let mut bytes = fs::read(path).unwrap();
    for (i, b) in bytes[from..to].iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    fs::write(path, bytes).unwrap();
}

/// Every working copy PIToolkit makes while converting, checking or staging.
const WORKING: [&str; 5] = [
    "pitoolkit-converting.db",
    "pitoolkit-restore-check.db",
    "pitoolkit-restore-staged.db.partial",
    "pitoolkit-backup-check.db",
    "pitoolkit-startup-check.db",
];

/// Leaves every working copy as a stop part-way would: a whole plain copy
/// of the records under each name, with a journal beside the first.
fn leave_working_copies(dir: &TempFolder) {
    let plain = TempFolder::new("working-source");
    plain_records(&plain);
    for name in WORKING {
        fs::copy(plain.join(DATABASE_FILE), dir.join(name)).unwrap();
    }
    fs::write(dir.join("pitoolkit-converting.db-journal"), b"left by a stop").unwrap();
}

fn working_left(dir: &TempFolder) -> Vec<String> {
    dir.names().into_iter().filter(|n| WORKING.iter().any(|w| n.starts_with(w))).collect()
}

// ---------------------------------------------------------------------------
// 1. A stop while the password is being turned off left a plain copy.

#[test]
fn a_plain_working_copy_left_by_a_stop_is_removed_at_the_next_start() {
    let (dir, key) = protected_folder("second-1");
    leave_working_copies(&dir);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    assert_eq!(working_left(&dir), Vec::<String>::new());
    // Nothing else was touched: the records still open with the password.
    let key_again = unlock(&dir.0, PASSWORD).unwrap();
    assert!(key_again.same_as(&key));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
    // And for a PI who never set a password, the same, and nothing else changes.
    let plain = TempFolder::new("second-1-plain");
    plain_records(&plain);
    let before = plain.snapshot();
    leave_working_copies(&plain);
    assert_eq!(start_up(&plain.0, &schema(), STAMP), Lock::Off);
    assert_eq!(plain.snapshot(), before);
}

#[test]
fn working_copies_are_kept_when_the_records_file_is_missing() {
    let dir = TempFolder::new("second-1-missing");
    leave_working_copies(&dir);
    start_up(&dir.0, &schema(), STAMP);
    // One of them could be the only copy of the records.
    assert_eq!(working_left(&dir).len(), WORKING.len() + 1);
}

// ---------------------------------------------------------------------------
// 2. The records file missing for one start cost the password.

#[test]
fn a_records_file_missing_for_one_start_keeps_the_key_file_and_the_password() {
    let (dir, key) = protected_folder("second-2");
    let away = TempFolder::new("second-2-away");
    fs::rename(dir.join(DATABASE_FILE), away.join("held.db")).unwrap();
    let lock = start_up(&dir.0, &schema(), STAMP);
    assert_ne!(lock, Lock::Off, "a new, empty database would be made");
    assert!(dir.join(KEY_FILE).exists(), "the key file was set aside");
    assert!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).is_empty());
    assert!(!dir.join(DATABASE_FILE).exists());
    // The file comes back: the password opens it, as before.
    fs::rename(away.join("held.db"), dir.join(DATABASE_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    assert!(unlock(&dir.0, PASSWORD).unwrap().same_as(&key));
}

// ---------------------------------------------------------------------------
// 3. A protected backup could not replace damaged records.

#[test]
fn a_protected_backup_replaces_damaged_plain_records() {
    let (_from, _out, backup, key) = protected_backup("second-3a");
    let dir = TempFolder::new("second-3a-to");
    plain_records(&dir);
    garble(&dir.join(DATABASE_FILE), 100, 4000);
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let unlocked = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &unlocked).expect("the restore is judged by its own copy");
    assert!(opened.encrypted);
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { kept_as: Some(_), .. })), "{:?}", opened.outcome);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
    // The damaged records are kept, never deleted.
    assert_eq!(dir.has_prefix(dbfiles::KEPT_PREFIX).iter().filter(|n| n.ends_with(".db")).count(), 1);
}

#[test]
fn a_protected_backup_restores_onto_plain_records_whose_first_bytes_are_damaged() {
    let (_from, _out, backup, key) = protected_backup("second-3b");
    let dir = TempFolder::new("second-3b-to");
    plain_records(&dir);
    garble(&dir.join(DATABASE_FILE), 0, 100);
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).expect("damaged records are not protected ones");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let opened = open(&dir.0, &schema(), STAMP, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { .. })));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
    // The damaged file kept by the restore gets no key file that is not its own.
    let kept = dir.has_prefix(dbfiles::KEPT_PREFIX).into_iter().find(|n| n.ends_with(".db")).unwrap();
    assert!(!companion_of(&dir.join(&kept)).exists());
}

#[test]
fn the_right_password_on_damaged_protected_records_says_they_are_damaged_and_changes_nothing() {
    let (dir, _key) = protected_folder("second-3c");
    garble(&dir.join(DATABASE_FILE), 100, 4000);
    let before = dir.snapshot();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key);
    let opened = opened.expect("an answer the screens show with a restore, not a refusal");
    assert!(opened.damaged);
    assert_eq!(dir.snapshot(), before);
}

#[test]
fn the_recovery_key_on_damaged_protected_records_is_not_called_for_other_records() {
    let (dir, key) = protected_folder("second-3d");
    let typed = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join("");
    garble(&dir.join(DATABASE_FILE), 0, 4096);
    let got = unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP);
    assert_ne!(got.as_ref().err(), Some(&Refused::Problem(Problem::NotForTheseRecords)));
    let opened = open(&dir.0, &schema(), STAMP, &got.unwrap()).unwrap();
    assert!(opened.damaged);
    let _ = key;
}

#[test]
fn a_restore_chosen_from_the_damaged_records_screen_of_protected_records_is_put_in_place() {
    let (dir, key) = protected_folder("second-3e");
    let out = TempFolder::new("second-3e-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    garble(&dir.join(DATABASE_FILE), 100, 4000);
    start_up(&dir.0, &schema(), STAMP);
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().damaged);
    // The screen holds the key, so the backup is staged in the records' own key.
    assert_eq!(backup_needs_key(&dir.0, &out.join(BACKUP), &schema(), Some(&key)), BackupNeeds::Nothing);
    stage_restore(&dir.0, &out.join(BACKUP), &schema(), Some(&key)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), LATER, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(!opened.damaged && opened.encrypted);
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { .. })));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}

// ---------------------------------------------------------------------------
// 5. A switch that silently did not happen.

#[test]
fn a_turn_on_whose_protected_copy_vanished_says_so() {
    let dir = TempFolder::new("second-5");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    fs::remove_file(dir.join(STAGED_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::OnUndone));
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

#[test]
fn a_protected_restore_whose_copy_vanished_says_so() {
    let (_from, _out, backup, _key) = protected_backup("second-5r");
    let dir = TempFolder::new("second-5r-to");
    plain_records(&dir);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    fs::remove_file(dir.join(STAGED_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::RestoreUndone));
}

#[test]
fn a_turn_off_whose_plain_copy_vanished_says_so() {
    let (dir, key) = protected_folder("second-5off");
    turn_off(&dir.0, &schema(), &key).unwrap();
    fs::remove_file(dir.join(STAGED_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let opened = open(&dir.0, &schema(), STAMP, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(opened.encrypted);
    assert!(take_switch_note(&dir.0).is_some(), "the PI was told the password would be off");
}

// ---------------------------------------------------------------------------
// 6 and 7. Untrue refusals in the restore path.

#[test]
fn a_damaged_plain_backup_is_never_called_protected_for_a_pi_without_a_password() {
    let dir = TempFolder::new("second-6");
    plain_records(&dir);
    let out = TempFolder::new("second-6-out");
    fs::copy(dir.join(DATABASE_FILE), out.join("old.db")).unwrap();
    garble(&out.join("old.db"), 0, 100);
    let refused = check_backup(&dir.0, &out.join("old.db"), &schema(), None).unwrap_err();
    assert!(!refused.contains("is protected"), "{refused}");
    assert!(refused.contains("recovery key"), "{refused}");
}

#[test]
fn a_second_protected_restore_is_told_one_is_already_waiting() {
    let (_from, _out, backup, _key) = protected_backup("second-7");
    let dir = TempFolder::new("second-7-to");
    plain_records(&dir);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    let (again, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    let refused = stage_backup(&dir.0, &schema(), &again, None).unwrap_err();
    assert!(refused.contains("already waiting"), "{refused}");
    assert!(!refused.contains("not open"), "{refused}");
}

// ---------------------------------------------------------------------------
// 8. The leftover-copy rule and a missing records file.

#[test]
fn a_waiting_plain_copy_is_kept_when_the_records_file_is_missing() {
    let (dir, key) = protected_folder("second-8");
    turn_off(&dir.0, &schema(), &key).unwrap();
    fs::remove_file(dir.join(SWITCH_NOTE)).unwrap();
    let away = TempFolder::new("second-8-away");
    fs::rename(dir.join(DATABASE_FILE), away.join("gone.db")).unwrap();
    // The records are missing (the key file and the copy both say a password
    // was set): nothing is put in place, offered as a restore, or removed.
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    assert!(dir.join(STAGED_FILE).exists(), "the only readable copy was removed");
    assert_eq!(unfinished_restore(&dir.0, None), None);
    assert_eq!(finish_restore(&dir.0, &schema(), STAMP, None), None);
    // Starting again keeps it under the set-aside name, where it can be restored.
    let base = start_again(&dir.0, STAMP).unwrap();
    assert_eq!(plain_titles(&dir.join(&base)), three());
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgainCopy));
}

// ---------------------------------------------------------------------------
// 9. Installs from the earlier test build.

#[test]
fn an_unprotected_copy_with_no_note_naming_it_can_still_be_deleted() {
    let (dir, key) = protected_folder("second-9");
    let copy = deletable_copy(&dir.0).unwrap();
    fs::remove_file(dir.join(UNPROTECTED_NOTE)).unwrap();
    assert_eq!(unprotected_copies(&dir.0).unwrap(), UnprotectedCopies { file_name: Some(copy.clone()), others: 0 });
    assert_eq!(delete_unprotected_copy(&dir.0, &schema(), &key).unwrap(), copy);
    assert!(!dir.join(&copy).exists());
}

#[test]
fn a_start_again_unstuck_at_start_up_is_reported_as_a_start_again() {
    // As the earlier test build left it: the records and key file moved
    // aside, the turn-on's protected copy still waiting.
    let dir = TempFolder::new("second-9b");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    let base = dbfiles::kept_name_with(&dir.0, dbfiles::SET_ASIDE_PREFIX, STAMP);
    fs::rename(dir.join(DATABASE_FILE), dir.join(&base)).unwrap();
    fs::rename(dir.join(KEY_FILE), companion_of(&dir.join(&base))).unwrap();
    fs::write(dir.join(SWITCH_NOTE), "started-again\n").unwrap();
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    assert!(!dbfiles::restore_pending(&dir.0));
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgain));
}

// ---------------------------------------------------------------------------
// 12. Starting again with a turn-off waiting.

#[test]
fn starting_again_with_a_turn_off_waiting_keeps_the_plain_copy() {
    let (dir, key) = protected_folder("second-12");
    turn_off(&dir.0, &schema(), &key).unwrap();
    // A log beside the records: the next start asks for the password to finish.
    leave_log(&dir, PASSWORD);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    start_again(&dir.0, STAMP).unwrap();
    let kept: Vec<String> = dir.has_prefix(dbfiles::KEPT_PREFIX).into_iter().filter(|n| n.ends_with(".db")).collect();
    assert_eq!(kept.len(), 1, "{:?}", dir.names());
    assert_eq!(plain_titles(&dir.join(&kept[0])), three());
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
}

// ---------------------------------------------------------------------------
// 2, continued. The start-up screen for missing records offers a restore.

#[test]
fn missing_protected_records_are_shown_as_missing_and_never_opened() {
    let (dir, _key) = protected_folder("second-2s");
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    let lock = start_up(&dir.0, &schema(), STAMP);
    assert!(matches!(lock, Lock::Missing { key_file: KeyFileState::Ok, key_id: Some(_) }), "{lock:?}");
    let mut session = Session::new(RecordsLock::from_lock(lock));
    assert!(session.is_locked());
    assert!(session.opened_by_shell(&dir.0).is_err(), "the SQL plugin would make new, empty records");
    assert!(session.may_unlock(&dir.0, false).is_err());
    let state = serde_json::to_value(session.lock_state(&dir.0)).unwrap();
    assert_eq!(state["state"], "missing");
    // The switch note is not read while the records are missing.
    assert!(state.get("justSwitched").is_none());
    // An empty records file is the same as none.
    fs::write(dir.join(DATABASE_FILE), b"").unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    // A PI who never set a password and has no records file: as before.
    let never = TempFolder::new("second-2s-never");
    assert_eq!(start_up(&never.0, &schema(), STAMP), Lock::Off);
}

#[test]
fn a_backup_restored_in_place_of_missing_protected_records_opens_with_the_password() {
    let (dir, key) = protected_folder("second-2r");
    let out = TempFolder::new("second-2r-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    // Its own password opens it (the screens ask, as the records are not open).
    let (held, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let opened = open(&dir.0, &schema(), LATER, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(opened.encrypted && !opened.damaged);
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { kept_as: None, .. })));
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
    assert!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).is_empty());
}

#[test]
fn a_backup_with_another_password_is_refused_in_place_of_missing_records_with_the_way_on() {
    let (dir, _key) = protected_folder("second-2o");
    let (_other, _out, backup, _other_key) = protected_backup("second-2o-other");
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    let before = dir.snapshot();
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    let refused = stage_backup(&dir.0, &schema(), &held, None).unwrap_err();
    assert!(refused.contains("Start again") && refused.contains("Nothing was changed"), "{refused}");
    assert_eq!(dir.snapshot(), before);
}

#[test]
fn a_plain_backup_is_not_restored_in_place_of_missing_protected_records() {
    // It would leave PIToolkit without the password the missing records need.
    let (dir, _key) = protected_folder("second-2p");
    let plain = TempFolder::new("second-2p-plain");
    plain_records(&plain);
    fs::remove_file(dir.join(DATABASE_FILE)).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    let before = dir.snapshot();
    let refused = stage_restore(&dir.0, &plain.join(DATABASE_FILE), &schema(), None).unwrap_err();
    assert!(refused.contains("not protected") && refused.contains("Nothing was changed"), "{refused}");
    assert_eq!(dir.snapshot(), before);
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Missing { .. }));
    assert!(dir.join(KEY_FILE).exists());
}

// ---------------------------------------------------------------------------
// 3, continued. The session after the right key meets damaged records.

#[test]
fn damaged_protected_records_keep_the_key_for_a_restore_and_stay_closed() {
    let (dir, key) = protected_folder("second-3s");
    let mut session = Session::new(RecordsLock::Locked { key_file: KeyFileState::Ok, key_id: None });
    session.opened_damaged(key.duplicate());
    assert!(session.is_locked());
    assert!(session.key().is_some_and(|k| k.same_as(&key)));
    assert!(session.opened_by_shell(&dir.0).is_err());
    assert!(session.may_unlock(&dir.0, false).is_err());
    assert_eq!(serde_json::to_value(session.lock_state(&dir.0)).unwrap()["state"], "damaged");
    assert_eq!(serde_json::to_value(Problem::RecordsDamaged).unwrap(), serde_json::json!("records-damaged"));
}

// ---------------------------------------------------------------------------
// 12. Starting again with a protected restore waiting onto plain records.

#[test]
fn the_password_screen_knows_when_a_protected_restore_waits_on_plain_records() {
    let (_from, _out, backup, _key) = protected_backup("second-12r");
    let dir = TempFolder::new("second-12r-to");
    plain_records(&dir);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    let lock = start_up(&dir.0, &schema(), STAMP);
    let mut session = Session::new(RecordsLock::from_lock(lock));
    assert_eq!(serde_json::to_value(session.lock_state(&dir.0)).unwrap()["restoreWaiting"], true);
    // Cancelling it puts the records back as they were, with no password.
    cancel_restore(&dir.0, STAMP).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
    // Protected records with nothing waiting: not said.
    let (protected, _) = protected_folder("second-12r-p");
    let mut session = Session::new(RecordsLock::from_lock(start_up(&protected.0, &schema(), STAMP)));
    assert!(serde_json::to_value(session.lock_state(&protected.0)).unwrap().get("restoreWaiting").is_none());
}

// ---------------------------------------------------------------------------
// 11. The session lock after a panic.

#[test]
fn a_panic_with_the_session_lock_held_leaves_a_safe_held_state() {
    let shared = std::sync::Arc::new(Mutex::new(Session::new(RecordsLock::NoKeyNeeded)));
    let inside = shared.clone();
    let _ = std::thread::spawn(move || {
        let _held = inside.lock().unwrap();
        panic!("stopped here for a test");
    })
    .join();
    assert!(shared.is_poisoned());
    let mut session = lock_session(&shared);
    assert_eq!(session.refuse_while_held().unwrap_err(), session::STOPPED);
    assert_eq!(session.begin_switch().unwrap_err(), session::STOPPED);
    assert_eq!(session.opened_by_shell(Path::new(".")).unwrap_err(), session::STOPPED);
    // Where protection stands is still answered.
    assert_eq!(serde_json::to_value(session.lock_state(Path::new("."))).unwrap()["state"], "off");
    drop(session);
    assert!(!shared.is_poisoned());
    assert!(lock_session(&shared).refuse_while_held().is_err(), "stays held until the restart");
}

#[test]
fn a_protected_backup_is_taken_out_of_the_session_to_be_staged_and_put_back_on_failure() {
    let (_from, _out, backup, _key) = protected_backup("second-11b");
    let dir = TempFolder::new("second-11b-to");
    plain_records(&dir);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    let mut session = Session::new(RecordsLock::NoKeyNeeded);
    session.hold_backup(held);
    assert!(session.take_backup_for(Path::new("elsewhere.db")).is_none());
    let taken = session.take_backup_for(&backup).unwrap();
    assert!(session.backup_for(&backup).is_none());
    session.hold_backup(taken);
    assert!(session.backup_for(&backup).is_some());
}

// ---------------------------------------------------------------------------
// The review's table of what can be on disk: the states that had no test.

#[test]
fn a_key_file_planted_beside_plain_records_is_set_aside_and_never_asked_for() {
    let dir = TempFolder::new("table-planted-key");
    plain_records(&dir);
    let (other, _key) = protected_folder("table-planted-key-from");
    fs::copy(other.join(KEY_FILE), dir.join(KEY_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert!(!dir.join(KEY_FILE).exists());
    assert_eq!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).len(), 1);
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

#[test]
fn a_planted_or_stale_unprotected_copy_note_deletes_nothing_but_that_copy() {
    let (dir, key) = protected_folder("table-planted-note");
    let copy = deletable_copy(&dir.0).unwrap();
    // A note naming the records themselves, a set-aside file, or nothing kept.
    for planted in [DATABASE_FILE, "pitoolkit-locked-20261128-101500.db", "../elsewhere.db", ""] {
        fs::write(dir.join(UNPROTECTED_NOTE), format!("{planted}\n")).unwrap();
        assert_eq!(unprotected_copies(&dir.0).unwrap().file_name, None, "{planted}");
        assert!(delete_unprotected_copy(&dir.0, &schema(), &key).is_err());
    }
    assert!(dir.join(&copy).exists() && dir.join(DATABASE_FILE).exists());
    // A note naming the copy once it is protected (not plain) deletes nothing either.
    fs::write(dir.join(UNPROTECTED_NOTE), format!("{copy}\n")).unwrap();
    fs::copy(dir.join(DATABASE_FILE), dir.join(&copy)).unwrap();
    assert!(delete_unprotected_copy(&dir.0, &schema(), &key).is_err());
    assert!(dir.join(&copy).exists());
}

#[test]
fn a_planted_waiting_copy_beside_set_aside_records_is_never_put_in_place() {
    let (dir, key) = protected_folder("table-planted-waiting");
    let base = "pitoolkit-locked-20261128-101500.db";
    let plain = TempFolder::new("table-planted-waiting-src");
    plain_records(&plain);
    fs::copy(plain.join(DATABASE_FILE), dir.join(&format!("{base}.waiting"))).unwrap();
    fs::write(dir.join(&format!("{base}.waiting.txt")), "pitoolkit.db\n").unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    assert!(!dbfiles::restore_pending(&dir.0));
    let opened = open(&dir.0, &schema(), STAMP, &unlock(&dir.0, PASSWORD).unwrap()).unwrap();
    assert!(opened.encrypted && opened.outcome.is_none());
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}

#[test]
fn a_plain_restore_chosen_after_a_protected_one_sets_the_backups_key_aside_and_is_applied() {
    let (_from, _out, backup, _key) = protected_backup("table-plain-after");
    let dir = TempFolder::new("table-plain-after-to");
    plain_records(&dir);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    let plain = TempFolder::new("table-plain-after-plain");
    plain_records(&plain);
    stage_restore(&dir.0, &plain.join(DATABASE_FILE), &schema(), None).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert!(!dir.join(KEY_FILE).exists());
    assert_eq!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).len(), 1);
    assert!(matches!(restore_on_start(&dir.0, &schema(), STAMP), Some(RestoreOutcome::Applied { .. })));
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
    assert_eq!(take_switch_note(&dir.0), Some(Switched::RestoreUndone));
}
