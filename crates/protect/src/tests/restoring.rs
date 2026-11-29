//! Restoring a protected backup anywhere: onto a new install, onto
//! unprotected records, onto records protected by another password, and the
//! protected files PIToolkit keeps itself. Each with a wrong password, a
//! missing key file, a failure at each step and a stop followed by a fresh start.

use super::findings::add_case_encrypted;
use super::*;
use crate::restore::stage_backup_with;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const OTHER_PASSWORD: &str = "Lantern harbour 4471";

/// A protected install with three cases, and a backup of it (with its key
/// file) in a folder of its own. Returns the backup's path, its key and its
/// recovery key as typed.
fn protected_backup(label: &str) -> (TempFolder, TempFolder, PathBuf, RecordsKey, String) {
    let (from, key) = protected_folder(label);
    let out = TempFolder::new(&format!("{label}-out"));
    back_up(&from.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    let typed = show_recovery_key(&from.0, PASSWORD, DATE).unwrap().groups.join(" ");
    let path = out.join(BACKUP);
    (from, out, path, key, typed)
}

/// The next start and the password, as the app does them, after a protected
/// backup was made ready onto unprotected records: the records are then
/// those of the backup, protected by `password`.
fn finish_with(dir: &TempFolder, password: &str, backup_key: &RecordsKey, cases: usize) -> Option<String> {
    let lock = start_up(&dir.0, &schema(), STAMP);
    let expected_id = keyfile::read(&dir.join(KEY_FILE)).unwrap().key_id().to_string();
    assert_eq!(lock, Lock::Locked { key_file: KeyFileState::Ok, key_id: Some(expected_id) });
    assert_eq!(unlock(&dir.0, "not the password at all").unwrap_err(), Refused::Problem(Problem::WrongPassword));
    let key = unlock(&dir.0, password).unwrap();
    assert!(key.same_as(backup_key), "the install takes the backup's key");
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    assert!(opened.encrypted);
    let kept_as = match opened.outcome {
        Some(RestoreOutcome::Applied { kept_as, .. }) => kept_as,
        other => panic!("{other:?}"),
    };
    assert_eq!(take_switch_note(&dir.0), None, "a restore is reported by the start-up screen, not as a switch");
    assert!(!dir.join(SWITCH_NOTE).exists());
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), cases);
    // From now on an ordinary protected start.
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    kept_as
}

#[test]
fn a_protected_backup_restores_onto_a_new_install_with_its_password() {
    let (_from, out, backup, key, _typed) = protected_backup("new-install");
    let dir = TempFolder::new("new-install-to");
    assert_eq!(backup_needs_key(&dir.0, &backup, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Ok });
    let before = (dir.snapshot(), out.snapshot());
    // A wrong password is refused plainly and changes nothing.
    let wrong = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(OTHER_PASSWORD), false).unwrap_err();
    assert_eq!(wrong, Refused::Problem(Problem::WrongPassword));
    assert_eq!((dir.snapshot(), out.snapshot()), before);
    let (held, info) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    assert!(info.encrypted && info.cases == 3);
    assert_eq!((dir.snapshot(), out.snapshot()), before, "checking changes nothing");
    assert!(format!("{held:?}").contains("hidden"));
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    assert_eq!(out.snapshot(), before.1, "the backup is only read");
    assert!(dir.join(KEY_FILE).exists() && dir.join(STAGED_FILE).exists());
    assert_eq!(finish_with(&dir, PASSWORD, &key, 3), None, "there were no records before");
}

#[test]
fn a_protected_backup_without_its_key_file_restores_with_its_recovery_key_and_a_new_password() {
    let (_from, out, backup, key, typed) = protected_backup("no-key-file");
    fs::remove_file(companion_of(&backup)).unwrap();
    let dir = TempFolder::new("no-key-file-to");
    plain_records(&dir);
    add_case_plain(&dir);
    assert_eq!(backup_needs_key(&dir.0, &backup, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Missing });
    let before = (dir.snapshot(), out.snapshot());
    let refuse = |answer| open_backup(&dir.0, &backup, &schema(), answer, false).unwrap_err();
    assert_eq!(refuse(BackupAnswer::Password(PASSWORD)), Refused::Problem(Problem::WrongPassword));
    assert_eq!(refuse(BackupAnswer::RecoveryKey { typed: "not a key", new_password: Some(NEW_PASSWORD) }), Refused::Problem(Problem::NotARecoveryKey));
    let wrong_key = "D".repeat(64);
    assert_eq!(refuse(BackupAnswer::RecoveryKey { typed: &wrong_key, new_password: Some(NEW_PASSWORD) }), Refused::Problem(Problem::NotForThisBackup));
    assert_eq!(refuse(BackupAnswer::RecoveryKey { typed: &typed, new_password: Some("short") }), Refused::Problem(Problem::PasswordTooShort));
    assert_eq!((dir.snapshot(), out.snapshot()), before);
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::RecoveryKey { typed: &typed, new_password: Some(NEW_PASSWORD) }, false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    let kept = finish_with(&dir, NEW_PASSWORD, &key, 3).expect("the records it replaced are kept");
    // Kept as by any restore, with all four of their cases, and never offered for deletion.
    assert!(kept.starts_with(dbfiles::KEPT_PREFIX), "{kept}");
    assert_eq!(plain_titles(&dir.join(&kept)).len(), 4);
    assert_eq!(unprotected_copies(&dir.0).unwrap(), UnprotectedCopies { file_name: None, others: 1 });
    assert!(delete_unprotected_copy(&dir.0, &schema(), &unlock(&dir.0, NEW_PASSWORD).unwrap()).is_err());
    assert!(dir.join(&kept).exists());
}

fn add_case_plain(dir: &TempFolder) {
    let path = dir.join(DATABASE_FILE);
    block(async move {
        let mut conn = SqliteConnectOptions::new().filename(&path).disable_statement_logging().connect().await.unwrap();
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')").bind(TITLE).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    tidy_sides(&dir.join(DATABASE_FILE));
}

#[test]
fn a_protected_backup_restores_onto_records_protected_by_another_password_into_their_key() {
    let (_from, _out, backup, backup_key, typed) = protected_backup("other-key");
    let (dir, ours) = protected_folder("other-key-to");
    add_case_encrypted(&dir, &ours);
    assert_eq!(backup_needs_key(&dir.0, &backup, &schema(), Some(&ours)), BackupNeeds::Key { key_file: KeyFileState::Ok });
    // Without its key file, only its recovery key opens it.
    let companion = companion_of(&backup);
    let saved = fs::read(&companion).unwrap();
    fs::remove_file(&companion).unwrap();
    assert_eq!(backup_needs_key(&dir.0, &backup, &schema(), Some(&ours)), BackupNeeds::Key { key_file: KeyFileState::Missing });
    assert_eq!(
        open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap_err(),
        Refused::Problem(Problem::WrongPassword)
    );
    fs::write(&companion, saved).unwrap();
    let before = dir.snapshot();
    assert_eq!(
        open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(OTHER_PASSWORD), true).unwrap_err(),
        Refused::Problem(Problem::WrongPassword)
    );
    // With the recovery key, no new password is asked for onto protected records.
    let (held, info) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::RecoveryKey { typed: &typed, new_password: None }, true).unwrap();
    assert_eq!(info.cases, 3);
    assert_eq!(dir.snapshot(), before);
    let staged_info = stage_backup(&dir.0, &schema(), &held, Some(&ours)).unwrap();
    assert!(staged_info.encrypted);
    // Never unprotected on disk: every records file in the folder is
    // encrypted (but the unprotected copy kept when this install's own
    // password was turned on, which is the PI's to delete).
    for name in dir.names().iter().filter(|n| n.ends_with(".db") && !n.starts_with(dbfiles::UNENCRYPTED_KEPT_PREFIX)) {
        assert!(!dbfiles::is_plain_sqlite(&dir.join(name)), "{name} is plain");
    }
    assert!(dbfiles::opens_with_key(&dir.join(STAGED_FILE), &schema(), &ours), "staged in the records' own key");
    assert!(!dbfiles::opens_with_key(&dir.join(STAGED_FILE), &schema(), &backup_key));
    // The next start: the install's own password, and the backup's records.
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(key.same_as(&ours));
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    let Some(RestoreOutcome::Applied { kept_as: Some(kept), .. }) = opened.outcome else { panic!("{:?}", opened.outcome) };
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), 3);
    // The records it replaced are kept, protected, with their key file beside them.
    assert_eq!(encrypted_titles(&dir.join(&kept), &key, false).unwrap().len(), 4);
    assert!(companion_of(&dir.join(&kept)).exists());
}

#[test]
fn set_aside_records_restore_with_their_password_once_the_sheet_turns_up() {
    let (dir, key) = locked_with_log("set-aside-restore");
    let base = start_again(&dir.0, STAMP).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    let set_aside = dir.join(&base);
    assert_eq!(backup_needs_key(&dir.0, &set_aside, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Ok });
    assert_eq!(
        open_backup(&dir.0, &set_aside, &schema(), BackupAnswer::Password(OTHER_PASSWORD), false).unwrap_err(),
        Refused::Problem(Problem::WrongPassword)
    );
    let (held, info) = open_backup(&dir.0, &set_aside, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    assert_eq!(info.cases, 4, "with their log");
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    finish_with(&dir, PASSWORD, &key, 4);
    assert!(set_aside.exists(), "the set-aside file is not touched");
}

#[test]
fn records_kept_when_the_password_was_turned_off_restore_with_it() {
    let (dir, key) = protected_folder("kept-off-restore");
    turn_off(&dir.0, &schema(), &key).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    let kept = dbfiles::list_kept(&dir.0).unwrap().into_iter().find(|k| k.encrypted && k.has_key_file).unwrap();
    let kept_path = PathBuf::from(&kept.path);
    // A plain check of a protected file says what to do, and changes nothing.
    assert_eq!(check_backup(&dir.0, &kept_path, &schema(), None).unwrap_err(), OPENS_WITH_ITS_OWN_KEY);
    assert_eq!(backup_needs_key(&dir.0, &kept_path, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Ok });
    // Its key file gone: the recovery key, with a new password.
    let companion = companion_of(&kept_path);
    let saved = fs::read(&companion).unwrap();
    fs::remove_file(&companion).unwrap();
    assert_eq!(backup_needs_key(&dir.0, &kept_path, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Missing });
    assert_eq!(
        open_backup(&dir.0, &kept_path, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap_err(),
        Refused::Problem(Problem::WrongPassword)
    );
    fs::write(&companion, saved).unwrap();
    let (held, _) = open_backup(&dir.0, &kept_path, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    finish_with(&dir, PASSWORD, &key, 3);
}

const RESTORE_POINTS: [Point; 4] = [Point::RestoreStaged, Point::RestoreNoted, Point::RestoreKeyWritten, Point::RestoreKeyCommitted];

#[test]
fn restoring_a_protected_backup_undoes_itself_when_any_step_fails() {
    let (_from, out, backup, _key, typed) = protected_backup("restore-fails");
    for point in RESTORE_POINTS {
        for records in [false, true] {
            let dir = TempFolder::new("restore-fails-to");
            if records {
                plain_records(&dir);
            }
            let before = dir.snapshot();
            let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
            let error = stage_backup_with(&dir.0, &schema(), &held, None, &mut fail_at(point)).unwrap_err();
            assert!(error.contains("Nothing was changed"), "{point:?}: {error}");
            assert_eq!(dir.snapshot(), before, "{point:?}");
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
            assert_eq!(dir.snapshot(), before, "{point:?}");
            // A copy that cannot be removed is said so, and undone at the next start.
            let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::RecoveryKey { typed: &typed, new_password: Some(NEW_PASSWORD) }, false).unwrap();
            let mut hook = |p| if p == point || p == Point::Cancel { Err(io::Error::other("made to fail")) } else { Ok(()) };
            let error = stage_backup_with(&dir.0, &schema(), &held, None, &mut hook).unwrap_err();
            assert!(!error.contains("Nothing was changed") && error.contains(STAGED_FILE), "{point:?}: {error}");
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
            assert_eq!(take_switch_note(&dir.0), Some(Switched::RestoreUndone));
            assert_eq!(dir.snapshot(), before, "{point:?}");
        }
    }
    assert!(out.join(BACKUP).exists());
}

#[test]
fn a_stop_while_restoring_a_protected_backup_is_put_right_at_the_next_start() {
    let (_from, _out, backup, key, _typed) = protected_backup("restore-stops");
    for point in RESTORE_POINTS {
        let dir = TempFolder::new("restore-stops-to");
        plain_records(&dir);
        let before = dir.snapshot();
        let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
        assert!(stop_at(point, |hook| stage_backup_with(&dir.0, &schema(), &held, None, hook)), "{point:?}");
        if point == Point::RestoreKeyCommitted {
            // The key file is in place: the backup's password finishes it.
            finish_with(&dir, PASSWORD, &key, 3);
            continue;
        }
        // Before: undone, as it was, with a one-time notice.
        assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "{point:?}");
        assert_eq!(take_switch_note(&dir.0), Some(Switched::RestoreUndone), "{point:?}");
        assert_eq!(dir.snapshot(), before, "{point:?}");
        assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
    }
    // A stop while it is put in place, after the password: the next start and the password finish it.
    let dir = TempFolder::new("restore-stops-apply");
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    let unlocked = unlock(&dir.0, PASSWORD).unwrap();
    assert!(stop_at(Point::OnApplied, |hook| open_with(&dir.0, &schema(), STAMP, &unlocked, hook)));
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let again = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &again).unwrap().encrypted);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &again, false).unwrap(), three());
}

#[test]
fn restoring_into_the_records_key_undoes_itself_and_survives_a_stop() {
    let (_from, _out, backup, _backup_key, _typed) = protected_backup("into-key");
    let (dir, ours) = protected_folder("into-key-to");
    let before = dir.snapshot();
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    assert!(stage_backup_with(&dir.0, &schema(), &held, Some(&ours), &mut fail_at(Point::RestoreStaged)).unwrap_err().contains("Nothing was changed"));
    assert_eq!(dir.snapshot(), before);
    assert!(stop_at(Point::RestoreStaged, |hook| stage_backup_with(&dir.0, &schema(), &held, Some(&ours), hook)));
    // Stopped once staged: it is an ordinary restore waiting, which the password puts in place.
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(matches!(open(&dir.0, &schema(), STAMP, &key).unwrap().outcome, Some(RestoreOutcome::Applied { .. })));
}

#[test]
fn cancelling_a_protected_restore_onto_unprotected_records_puts_them_back_as_they_were() {
    let (_from, _out, backup, _key, _typed) = protected_backup("restore-cancel");
    let dir = TempFolder::new("restore-cancel-to");
    plain_records(&dir);
    let before = dir.snapshot();
    let (held, _) = open_backup(&dir.0, &backup, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &held, None).unwrap();
    cancel_restore(&dir.0, STAMP).unwrap();
    let mut after = dir.snapshot();
    let aside: Vec<String> = after.keys().filter(|n| n.starts_with(SET_ASIDE_KEY_PREFIX)).cloned().collect();
    assert_eq!(aside.len(), 1, "the backup's key file is set aside, not deleted");
    after.remove(&aside[0]);
    assert_eq!(after, before);
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
}

#[test]
fn no_password_or_key_from_restoring_reaches_a_log_line_or_a_message() {
    if log::set_logger(&Capture).is_ok() {
        log::set_max_level(log::LevelFilter::Trace);
    }
    let (_from, _out, backup, key, typed) = protected_backup("restore-secrets");
    let (dir, ours) = protected_folder("restore-secrets-to");
    let ours_typed = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join("");
    let fresh = TempFolder::new("restore-secrets-fresh");
    let mut messages: Vec<String> = Vec::new();
    let mut note = |r: Result<String, String>| messages.push(r.unwrap_or_else(|e| e));
    for answer in [
        BackupAnswer::Password(OTHER_PASSWORD),
        BackupAnswer::Password(PASSWORD),
        BackupAnswer::RecoveryKey { typed: &typed, new_password: Some("short") },
        BackupAnswer::RecoveryKey { typed: &ours_typed, new_password: Some(NEW_PASSWORD) },
        BackupAnswer::RecoveryKey { typed: &typed, new_password: Some(NEW_PASSWORD) },
    ] {
        let opened = open_backup(&fresh.0, &backup, &schema(), answer, false);
        note(Err(format!("{opened:?}")));
        if let Ok((held, _)) = opened {
            note(stage_backup_with(&fresh.0, &schema(), &held, None, &mut fail_at(Point::RestoreKeyWritten)).map(|i| format!("{i:?}")));
            note(stage_backup_with(&dir.0, &schema(), &held, Some(&ours), &mut fail_at(Point::RestoreStaged)).map(|i| format!("{i:?}")));
        }
    }
    note(Err(format!("{:?}", backup_needs_key(&dir.0, &backup, &schema(), Some(&ours)))));
    note(check_backup(&dir.0, &backup, &schema(), Some(&ours)).map(|i| format!("{i:?}")));
    let all = format!("{}\n{}", LOG_LINES.lock().unwrap().join("\n"), messages.join("\n"));
    assert!(all.contains("protected backup"), "the log was captured: {all}");
    let hex: Vec<String> = [typed.replace(' ', ""), ours_typed.clone()].into_iter().collect();
    let _ = (&key, &ours);
    for secret in [PASSWORD, NEW_PASSWORD, OTHER_PASSWORD] {
        assert!(!all.contains(secret), "a password was found in: {all}");
    }
    for upper in &hex {
        let lower = upper.to_lowercase();
        for start in 0..=56 {
            for text in [upper, &lower] {
                assert!(!all.contains(&text[start..start + 8]), "part of a key was found in: {all}");
            }
        }
    }
}
