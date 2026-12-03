//! The fifth independent review's findings, each as the scenario that
//! showed it. Every one of these failed before its fix.

use super::rule::{a_start, open_pool};
use super::third::{garble, other_protected_backup, plain_backup, take_away};
use super::*;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const LATER: &str = "20261128-101600";

/// Plain records with a protected backup from another PC waiting, stopped
/// just after the restore moved the records aside (step 4), with a log in
/// the way of both the restore and the way back.
fn protected_backup_moved_aside_over_plain(label: &str) -> (TempFolder, String) {
    let dir = TempFolder::new(label);
    plain_records(&dir);
    let (_from, out, other) = other_protected_backup(&format!("{label}-b"));
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    drop(out);
    let kept = dbfiles::kept_name(&dir.0, STAMP);
    fs::write(dir.join("pitoolkit-restore-moving.txt"), format!("{kept}\n")).unwrap();
    fs::rename(dir.join(DATABASE_FILE), dir.join(&kept)).unwrap();
    fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
    (dir, kept)
}

/// The password at the start after `protected_backup_moved_aside_over_plain`:
/// the restore cannot go on, the key is held, nothing is opened.
fn unlocked_not_in_place(dir: &TempFolder) -> Session {
    let started = start(&dir.0, &schema(), LATER);
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &key).unwrap();
    assert!(matches!(session.after_open(&dir.0, key, &opened), Next::NotInPlace));
    let _ = session.lock_state(&dir.0);
    session
}

/// From the missing-records screen: a backup made with the records' own key
/// is restored, and fails at the restart (a log is in the way). Then what
/// that screen offers, and "Cancel the restore": the install's own key file
/// is never set aside.
fn same_key_restore_fails_then_cancel(dir: &TempFolder, out: &TempFolder) {
    let (backup, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
    assert_eq!(a_start(dir, "20261128-101800", Some(PASSWORD)).state, "missing");
    let mut session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
    session.now_missing(&dir.0);
    // Not "cancel it: PIToolkit then opens without a password": there is one.
    assert!(!session.lock_state(&dir.0).restore_waiting, "{:?}", dir.names());
    let _ = cancel_restore(&dir.0, "20261128-101900");
    assert!(dir.join(KEY_FILE).exists(), "the install's own key file was set aside: {:?}", dir.names());
    assert!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).is_empty(), "{:?}", dir.names());
    let _ = fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal"));
    let after = a_start(dir, "20261128-102000", None);
    assert_eq!(after.state, "missing");
    assert!(!dir.join(DATABASE_FILE).exists(), "no records file made where the protected records belong");
}

// ---------------------------------------------------------------------------
// Finding 2: a protected restore's note outliving that restore.

#[test]
fn finding_2_a_protected_restore_finished_from_the_start_up_screen_leaves_no_note() {
    let (dir, _kept) = protected_backup_moved_aside_over_plain("f5-2-finish");
    let session = unlocked_not_in_place(&dir);
    fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal")).unwrap();
    let key = session.key().unwrap();
    assert!(matches!(finish_restore(&dir.0, &schema(), "20261128-101700", Some(&key)), Some(RestoreOutcome::Applied { .. })));
    assert!(!dir.join(SWITCH_NOTE).exists(), "the note is used up once the restore is in place");

    // Later, a security program holds the records file at a start.
    let out = TempFolder::new("f5-2-finish-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    let away = TempFolder::new("f5-2-finish-away");
    let _held = take_away(&dir, &away);
    assert_eq!(a_start(&dir, "20261128-101710", Some(PASSWORD)).state, "missing");
    same_key_restore_fails_then_cancel(&dir, &out);
}

#[test]
fn finding_2_a_protected_restore_put_in_place_at_the_password_leaves_no_note() {
    let dir = TempFolder::new("f5-2-open");
    plain_records(&dir);
    let (_from, _out, other) = other_protected_backup("f5-2-open-b");
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &key).unwrap();
    assert!(matches!(opened.outcome, Some(RestoreOutcome::Applied { .. })));
    assert!(!dir.join(SWITCH_NOTE).exists(), "the note is used up once the restore is in place");
    // The screens still report the restore, from its outcome, and nothing else.
    let mut session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
    session.opened(key);
    assert_eq!(session.lock_state(&dir.0).just_switched, None);
}

#[test]
fn finding_2_a_note_left_by_a_stop_just_after_its_restore_is_removed_at_the_next_start() {
    // A protected backup restored onto plain records, put in place; the app
    // stopped before its note was removed. The records are this install's now.
    let (dir, key) = protected_folder("f5-2-stop");
    write_note(&dir.0, Switched::RestoreProtected, None).unwrap();
    let out = TempFolder::new("f5-2-stop-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    // The next start, closed at the password screen.
    assert_eq!(a_start(&dir, STAMP, None).state, "locked");
    assert!(!dir.join(SWITCH_NOTE).exists(), "{:?}", dir.names());
    // The start after: a security program holds the records file.
    let away = TempFolder::new("f5-2-stop-away");
    let _held = take_away(&dir, &away);
    assert_eq!(a_start(&dir, LATER, Some(PASSWORD)).state, "missing");
    same_key_restore_fails_then_cancel(&dir, &out);
}

// ---------------------------------------------------------------------------
// Finding 3: a backup the PI chose, whose name note was lost, on a protected install.

#[test]
fn finding_3_a_chosen_restore_whose_note_was_lost_is_said_not_to_be_restored() {
    let (dir, key) = protected_folder("f5-3");
    let out = TempFolder::new("f5-3-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    stage_restore(&dir.0, &out.join(BACKUP), &schema(), Some(&key)).unwrap();
    fs::remove_file(dir.join(STAGED_INFO)).unwrap();
    let started = start(&dir.0, &schema(), LATER);
    assert!(!dbfiles::restore_pending(&dir.0), "taken for a switch's copy and removed");
    assert!(out.join(BACKUP).exists(), "the backup itself is untouched");
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    assert_eq!(session.lock_state(&dir.0).state, "locked");
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &key).unwrap();
    assert!(matches!(session.after_open(&dir.0, key, &opened), Next::OpenWithKey(_)));
    session.opened(unlock(&dir.0, PASSWORD).unwrap());
    // The PI was told it would be restored at the restart: now they are told it was not.
    let state = session.lock_state(&dir.0);
    assert_eq!((state.state, state.just_switched), ("unlocked", Some(Switched::RestoreUndone)));
    // Once.
    let mut again = Session::new(RecordsLock::NoKeyNeeded);
    assert_eq!(again.lock_state(&dir.0).just_switched, None);
}

// ---------------------------------------------------------------------------
// The review's item 6: a PI who never asked for a password is never told
// that the password could not be set.

#[test]
fn item_6_a_damaged_restore_whose_note_was_lost_says_the_backup_was_not_restored() {
    let dir = TempFolder::new("f5-6");
    plain_records(&dir);
    let (_out, backup) = plain_backup("f5-6-b");
    stage_restore(&dir.0, &backup, &schema(), None).unwrap();
    garble(&dir.join(STAGED_FILE), 0, 100);
    fs::remove_file(dir.join(STAGED_INFO)).unwrap();
    let started = start(&dir.0, &schema(), LATER);
    assert_eq!(started.lock, Lock::Off);
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    let state = session.lock_state(&dir.0);
    assert_eq!((state.state, state.just_switched), ("off", Some(Switched::RestoreUndone)));
    assert_eq!(session.opened_by_shell(&dir.0), Ok(false));
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

// ---------------------------------------------------------------------------
// Finding 4, and the same-session walk: "Finish the restore" and "Put back
// my previous records" from the start-up screen, then more, with no restart.

/// `records_opened_by_shell` as the shell answers it: the session's answer,
/// then `records::ensure_open` the first time (plain records opened plain,
/// a key file beside them set aside, others with the session's key, never
/// made), then the records are used.
fn shell_asks_for_records(dir: &TempFolder, session: &mut Session, pool_open: &mut bool) -> Result<bool, String> {
    let opened = session.opened_by_shell(&dir.0)?;
    if opened && !*pool_open {
        let live = dir.join(DATABASE_FILE);
        let plain = dbfiles::is_plain_sqlite(&live);
        open_pool(&live, if plain { None } else { session.key() }.as_ref())?;
        if plain {
            set_aside_stale_key(&dir.0, STAMP);
            session.opened_plain();
        }
        *pool_open = true;
    }
    Ok(opened)
}

#[derive(Debug, Clone, Copy)]
enum FromStartUpScreen {
    Finish,
    PutBack,
}

#[test]
fn the_start_up_screens_finish_and_put_back_then_more_in_the_same_session() {
    for over_plain in [true, false] {
        for choice in [FromStartUpScreen::Finish, FromStartUpScreen::PutBack] {
            let case = format!("over plain {over_plain}, {choice:?}");
            let (dir, kept) = if over_plain {
                protected_backup_moved_aside_over_plain("f5-walk")
            } else {
                let (dir, _key, kept) = super::rule::moved_aside("f5-walk-own");
                fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
                (dir, kept)
            };
            let mut session = unlocked_not_in_place(&dir);
            assert_eq!(session.lock_state(&dir.0).state, "unlocked", "{case}");
            fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal")).unwrap();
            let key = session.key().unwrap();
            match choice {
                FromStartUpScreen::Finish => {
                    assert!(
                        matches!(finish_restore(&dir.0, &schema(), "20261128-101700", Some(&key)), Some(RestoreOutcome::Applied { .. })),
                        "{case}"
                    );
                    assert!(!dir.join(SWITCH_NOTE).exists(), "{case}: {:?}", dir.names());
                }
                FromStartUpScreen::PutBack => assert_eq!(dbfiles::put_back_previous(&dir.0).unwrap(), kept, "{case}"),
            }
            // The screens ask for the records, and again, and use them.
            let mut pool_open = false;
            assert_eq!(shell_asks_for_records(&dir, &mut session, &mut pool_open), Ok(true), "{case}");
            assert_eq!(shell_asks_for_records(&dir, &mut session, &mut pool_open), Ok(true), "{case}");
            let put_back_plain = over_plain && matches!(choice, FromStartUpScreen::PutBack);
            let state = session.lock_state(&dir.0);
            assert_eq!(state.state, if put_back_plain { "off" } else { "unlocked" }, "{case}");
            assert!(!state.restore_waiting && !state.copy_waiting, "{case}");
            let titles = if put_back_plain {
                plain_titles(&dir.join(DATABASE_FILE))
            } else {
                encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap()
            };
            assert_eq!(titles.len(), 3, "{case}");
            // A backup now, in the same session, and the support file's view.
            let out = TempFolder::new("f5-walk-out");
            let held = if put_back_plain { None } else { session.key() };
            back_up(&dir.0, &out.0, BACKUP, &schema(), held.as_ref()).unwrap();
            assert!(!records_missing(&dir.0) && unfinished_restore(&dir.0, held.as_ref()).is_none(), "{case}");
            assert!(cancel_restore(&dir.0, "20261128-101750").is_ok(), "{case}: nothing waits, nothing changes");

            // The next start, and the one after.
            let password = if put_back_plain { None } else { Some(PASSWORD) };
            let next = a_start(&dir, "20261128-101800", password);
            assert_eq!(
                (next.state, next.by_shell.clone()),
                if put_back_plain { ("off", Ok(false)) } else { ("unlocked", Ok(true)) },
                "{case}"
            );
            if put_back_plain {
                assert!(!dir.join(KEY_FILE).exists(), "{case}: the backup's key file is set aside: {:?}", dir.names());
            }
            let after = a_start(&dir, "20261128-101900", password);
            assert_eq!(after.state, next.state, "{case}");
        }
    }
}

// ---------------------------------------------------------------------------
// The review's item 5: guards no test caught when removed.

/// A plain backup chosen on a protected install while its records were
/// there, and the records file gone by the restart.
fn plain_restore_waiting_for_missing_records(label: &str) -> (TempFolder, TempFolder) {
    let (dir, _key) = protected_folder(label);
    let (_out, backup) = plain_backup(&format!("{label}-b"));
    stage_restore(&dir.0, &backup, &schema(), None).unwrap();
    let away = TempFolder::new(&format!("{label}-away"));
    take_away(&dir, &away);
    (dir, away)
}

#[test]
fn start_answers_missing_when_the_restore_it_tried_leaves_no_records_beside_a_sign_of_a_password() {
    let (dir, _away) = plain_restore_waiting_for_missing_records("f5-5-start");
    let staged = dir.join(STAGED_FILE);
    let len = fs::metadata(&staged).unwrap().len() as usize;
    garble(&staged, 4096, len);
    let started = start(&dir.0, &schema(), LATER);
    assert!(matches!(started.restore, Some(RestoreOutcome::Failed { .. })), "{:?}", started.restore);
    assert!(matches!(started.lock, Lock::Missing { .. }), "{:?}", started.lock);
    assert!(!dir.join(DATABASE_FILE).exists());
}

#[test]
fn the_sql_plugin_is_never_given_records_that_went_after_start_beside_a_sign_of_a_password() {
    // Start answered "no key needed", then the records file went before the
    // screens asked for it, with a key file still beside it.
    let (dir, _away) = plain_restore_waiting_for_missing_records("f5-5-shell");
    let started = start(&dir.0, &schema(), LATER);
    assert!(matches!(started.restore, Some(RestoreOutcome::Applied { .. })), "{:?}", started.restore);
    assert_eq!(started.lock, Lock::Off);
    let session = Session::new(RecordsLock::from_lock(started.lock));
    let away = TempFolder::new("f5-5-shell-away-2");
    take_away(&dir, &away);
    assert!(password_evidence(&dir.0), "{:?}", dir.names());
    assert_eq!(session.opened_by_shell(&dir.0), Err(NOT_WHERE_KEPT.to_string()));
}
