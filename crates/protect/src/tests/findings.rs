//! The independent review's findings, each as the scenario that showed it,
//! and the gaps it listed. Every one of these failed before its fix.

use super::*;

const LATER: &str = "20261128-101600";
const LATER_STILL: &str = "20261128-101700";

/// One more case in encrypted records, written through the pool the app uses.
pub(super) fn add_case_encrypted(dir: &TempFolder, key: &RecordsKey) {
    let (path, key) = (dir.join(DATABASE_FILE), key.duplicate());
    block(async move {
        let pool = dbfiles::open_records_pool(&path, &key, app_migrations()).await.unwrap();
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')")
            .bind(TITLE)
            .execute(&pool)
            .await
            .unwrap();
        pool.close().await;
    });
    // On Windows the last connection may let go of the log a moment later.
    for _ in 0..50 {
        tidy_sides(&dir.join(DATABASE_FILE));
        if !with_suffix(&dir.join(DATABASE_FILE), "-wal").exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
}

fn the_hook(fail: &'static [Point]) -> impl FnMut(Point) -> io::Result<()> {
    move |p| if fail.contains(&p) { Err(io::Error::other("made to fail for a test")) } else { Ok(()) }
}

fn waiting_left(dir: &TempFolder) -> Vec<String> {
    dir.names().into_iter().filter(|n| n.ends_with(".waiting") || n.ends_with(".waiting.txt")).collect()
}

// ---------------------------------------------------------------------------
// 1. Starting again with a switch or a restore waiting.

/// After starting again, the next start as the shell does it: nothing is
/// left waiting that could never finish, and the app opens with no records.
fn opens_after_starting_again(dir: &TempFolder) {
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    assert_eq!(dbfiles::apply_pending_restore(&dir.0, &schema(), LATER, None), None);
    assert_eq!(dbfiles::unfinished_restore(&dir.0), None);
    assert!(!dbfiles::restore_pending(&dir.0));
    // The notice says what was set aside: the PI's own plain records, or locked ones.
    let own = plain(&dir.join(dir.has_prefix(dbfiles::SET_ASIDE_PREFIX).iter().find(|n| n.ends_with(".db")).unwrap()));
    assert_eq!(take_switch_note(&dir.0), Some(if own { Switched::StartedAgainOwn } else { Switched::StartedAgain }));
    assert!(waiting_left(dir).is_empty(), "the waiting copy is removed once the records are aside");
    // And every later start is an ordinary one.
    assert_eq!(start_up(&dir.0, &schema(), LATER_STILL), Lock::Off);
    assert_eq!(dbfiles::unfinished_restore(&dir.0), None);
}

#[test]
fn starting_again_with_a_turn_on_waiting_leaves_an_app_that_opens() {
    let dir = TempFolder::new("again-on-waiting");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let base = start_again(&dir.0, STAMP).unwrap();
    opens_after_starting_again(&dir);
    // The records set aside are the PI's whole records (plain: turning on never finished).
    assert_eq!(plain_titles(&dir.join(&base)), three());
    assert!(dir.join(&format!("{base}.key")).exists());
}

#[test]
fn starting_again_with_a_restore_waiting_leaves_an_app_that_opens() {
    let (dir, key) = protected_folder("again-restore-waiting");
    let out = TempFolder::new("again-restore-out");
    back_up(&dir.0, &out.0, "pitoolkit-backup-x.db", &schema(), Some(&key)).unwrap();
    stage_restore(&dir.0, &out.join("pitoolkit-backup-x.db"), &schema(), Some(&key)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let base = start_again(&dir.0, STAMP).unwrap();
    opens_after_starting_again(&dir);
    assert_eq!(encrypted_titles(&dir.join(&base), &key, false).unwrap(), three());
    // The backup the restore came from is not touched.
    assert!(out.join("pitoolkit-backup-x.db").exists());
}

#[test]
fn starting_again_with_a_turn_off_waiting_behind_a_log_leaves_an_app_that_opens() {
    let (dir, key) = protected_folder("again-off-waiting");
    turn_off(&dir.0, &schema(), &key).unwrap();
    leave_log(&dir, PASSWORD);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let base = start_again(&dir.0, STAMP).unwrap();
    opens_after_starting_again(&dir);
    assert_eq!(encrypted_titles(&dir.join(&base), &key, false).unwrap().len(), 4, "set aside with its log");
}

#[test]
fn starting_again_changes_nothing_when_the_waiting_copy_cannot_be_moved() {
    let dir = TempFolder::new("again-hold-fails");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    let before = dir.snapshot();
    let error = start_again_with(&dir.0, STAMP, &mut fail_at(Point::AgainWaitingHeld)).unwrap_err();
    assert!(error.contains("Nothing was changed"), "{error}");
    assert_eq!(dir.names(), before.keys().cloned().collect::<Vec<_>>());
    assert!(dir.snapshot() == before, "a file changed");
    // And it still unlocks as before.
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
}

#[test]
fn a_stop_while_starting_again_with_a_turn_on_waiting_is_finished_at_the_next_start() {
    for point in [Point::AgainNoted, Point::AgainWaitingHeld, Point::AgainSidesMoved, Point::AgainRecordsMoved, Point::AgainKeyMoved] {
        let dir = TempFolder::new("again-on-stop");
        plain_records(&dir);
        let prepared = prepare(PASSWORD, DATE).unwrap();
        turn_on(&dir.0, &schema(), &prepared).unwrap();
        start_up(&dir.0, &schema(), STAMP);
        assert!(stop_at(point, |hook| start_again_with(&dir.0, STAMP, hook)), "{point:?}");
        opens_after_starting_again(&dir);
        let base = format!("{}{STAMP}.db", dbfiles::SET_ASIDE_PREFIX);
        assert_eq!(plain_titles(&dir.join(&base)), three(), "{point:?}");
    }
}

// ---------------------------------------------------------------------------
// 9. A move back that fails, and a resume after the records were unlocked.

#[test]
fn a_failed_move_back_keeps_the_note_says_where_each_file_is_and_is_finished_later() {
    let (dir, key) = locked_with_log("again-stuck");
    let error = start_again_with(&dir.0, STAMP, &mut the_hook(&[Point::AgainRecordsMoved, Point::MoveBack])).unwrap_err();
    assert!(!error.contains("Nothing was changed"), "{error}");
    assert!(error.contains("is now named") && error.contains("pitoolkit.db"), "{error}");
    assert!(dir.join(SWITCH_NOTE).exists(), "the note is kept");
    // Nothing opens the records while the moves are part-way.
    assert!(matches!(lock_now(&dir.0), Lock::Locked { .. }));
    assert!(matches!(unlock(&dir.0, PASSWORD), Err(Refused::Failed(m)) if m.contains("has not finished setting")));
    let stuck = starting_again_stuck(&dir.0).unwrap();
    assert!(stuck.contains("is now named"), "{stuck}");
    // The next start finishes it, whole, with the log.
    check_started_again(&dir, &key);
}

#[test]
fn a_resume_that_cannot_finish_puts_everything_back_and_never_moves_records_after_they_were_unlocked() {
    let (dir, _key) = locked_with_log("again-resume");
    assert!(stop_at(Point::AgainNoted, |hook| start_again_with(&dir.0, STAMP, hook)));
    // The resume at the next start fails part-way: everything is put back.
    let lock = start_up_with(&dir.0, &schema(), STAMP, &mut fail_at(Point::AgainSidesMoved));
    assert!(matches!(lock, Lock::Locked { key_file: KeyFileState::Ok, .. }), "{lock:?}");
    assert!(starting_again_stuck(&dir.0).is_none());
    // The sheet turns up: the PI unlocks and works.
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
    add_case_encrypted(&dir, &key);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), 5);
    // A later start leaves them where they are.
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    assert!(dir.join(DATABASE_FILE).exists());
    assert!(dir.has_prefix(dbfiles::SET_ASIDE_PREFIX).is_empty());
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), 5);
}

#[test]
fn a_resume_that_can_neither_finish_nor_put_back_holds_the_records_until_one_works() {
    let (dir, key) = locked_with_log("again-resume-stuck");
    assert!(stop_at(Point::AgainSidesMoved, |hook| start_again_with(&dir.0, STAMP, hook)));
    let lock = start_up_with(&dir.0, &schema(), STAMP, &mut the_hook(&[Point::AgainRecordsMoved, Point::MoveBack]));
    assert!(matches!(lock, Lock::Locked { .. }), "{lock:?}");
    assert!(starting_again_stuck(&dir.0).is_some());
    let (unlocked, opened) = (unlock(&dir.0, PASSWORD), open(&dir.0, &schema(), STAMP, &key));
    assert!(matches!(unlocked, Err(Refused::Failed(_))) && opened.is_err());
    check_started_again(&dir, &key);
}

// ---------------------------------------------------------------------------
// 3. Deleting the unprotected copy deletes that copy only.

#[test]
fn deleting_the_unprotected_copy_never_deletes_set_aside_records_or_a_restores_copy() {
    let dir = TempFolder::new("delete-only-that");
    plain_records(&dir);
    // A plain restore first: the records it replaced are kept, plain.
    let out = TempFolder::new("delete-only-that-out");
    back_up(&dir.0, &out.0, "plain.db", &schema(), None).unwrap();
    stage_restore(&dir.0, &out.join("plain.db"), &schema(), None).unwrap();
    assert!(matches!(dbfiles::apply_pending_restore(&dir.0, &schema(), "20261101-090000", None), Some(RestoreOutcome::Applied { .. })));
    let restores_copy = dir.has_prefix(dbfiles::KEPT_PREFIX);
    assert_eq!(restores_copy.len(), 1);
    // Turned on, then the password lost before the first unlock: started again.
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let base = start_again(&dir.0, STAMP).unwrap();
    assert!(dbfiles::is_plain_sqlite(&dir.join(&base)), "the set-aside records are plain: the PI's only copy");
    assert_eq!(start_up(&dir.0, &schema(), LATER), Lock::Off);
    // New records, protected; then "Delete it now".
    plain_records(&dir);
    let key = protect(&dir);
    let copies = unprotected_copies(&dir.0).unwrap();
    let this_turn_on = dir.has_prefix(dbfiles::UNENCRYPTED_KEPT_PREFIX);
    assert_eq!(copies, UnprotectedCopies { file_name: Some(this_turn_on[0].clone()), others: 2 });
    assert_eq!(delete_unprotected_copy(&dir.0, &schema(), &key).unwrap(), this_turn_on[0]);
    assert!(dir.join(&base).exists(), "the set-aside records are still there");
    assert!(dir.join(&restores_copy[0]).exists(), "the restore's copy is still there");
    assert_eq!(plain_titles(&dir.join(&base)), three());
    assert_eq!(unprotected_copies(&dir.0).unwrap(), UnprotectedCopies { file_name: None, others: 2 });
    assert!(delete_unprotected_copy(&dir.0, &schema(), &key).unwrap_err().contains("Nothing was changed"));
}

#[test]
fn a_failed_delete_of_the_unprotected_copy_keeps_it_and_says_so() {
    let (dir, key) = protected_folder("delete-fails");
    let copy = dir.has_prefix(dbfiles::UNENCRYPTED_KEPT_PREFIX)[0].clone();
    // A restore waiting makes the delete refuse, as an open file would.
    let out = TempFolder::new("delete-fails-out");
    back_up(&dir.0, &out.0, "b.db", &schema(), Some(&key)).unwrap();
    stage_restore(&dir.0, &out.join("b.db"), &schema(), Some(&key)).unwrap();
    let error = delete_unprotected_copy(&dir.0, &schema(), &key).unwrap_err();
    assert!(error.contains("nothing was deleted"), "{error}");
    assert!(dir.join(&copy).exists());
    dbfiles::cancel_pending_restore(&dir.0).unwrap();
    // A delete that fails (the file held by another program) says so and keeps everything.
    let before = dir.snapshot();
    let error = delete_unprotected_copy_with(&dir.0, &schema(), &key, &mut fail_at(Point::Delete)).unwrap_err();
    assert!(error.contains("could not be deleted") && error.contains(&copy), "{error}");
    assert_eq!(dir.snapshot(), before);
    assert_eq!(unprotected_copies(&dir.0).unwrap().file_name, Some(copy.clone()));
    assert_eq!(delete_unprotected_copy(&dir.0, &schema(), &key).unwrap(), copy);
}

// ---------------------------------------------------------------------------
// 4. Turning off at start-up only when the note says so; a cancel that fails.

#[test]
fn a_leftover_plain_copy_never_replaces_newer_protected_records() {
    let (dir, key) = protected_folder("leftover-off");
    turn_off(&dir.0, &schema(), &key).unwrap();
    // As a failed switch whose copy could not be removed leaves it: no note.
    fs::remove_file(dir.join(SWITCH_NOTE)).unwrap();
    add_case_encrypted(&dir, &key);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    assert!(!dbfiles::restore_pending(&dir.0), "the leftover is removed");
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), 4);
    assert_eq!(take_switch_note(&dir.0), None);
}

#[test]
fn turning_off_whose_copy_cannot_be_removed_says_so_and_the_copy_is_never_used() {
    let (dir, key) = protected_folder("off-cancel-fails");
    let error = turn_off_with(&dir.0, &schema(), &key, &mut the_hook(&[Point::OffNoted, Point::Cancel])).unwrap_err();
    assert!(!error.contains("Nothing was changed"), "{error}");
    assert!(error.contains(STAGED_FILE) && error.contains("Close PIToolkit"), "{error}");
    assert!(dbfiles::restore_pending(&dir.0), "the copy is still there, so the shell keeps writes held");
    assert!(!dir.join(SWITCH_NOTE).exists());
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    assert!(!dbfiles::restore_pending(&dir.0));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
}

#[test]
fn turning_on_whose_copy_cannot_be_removed_says_so_and_is_undone_at_the_next_start() {
    let dir = TempFolder::new("on-cancel-fails");
    plain_records(&dir);
    let before = dir.snapshot();
    let prepared = prepare(PASSWORD, DATE).unwrap();
    let error = turn_on_with(&dir.0, &schema(), &prepared, &mut the_hook(&[Point::OnKeyWritten, Point::Cancel])).unwrap_err();
    assert!(!error.contains("Nothing was changed"), "{error}");
    assert!(dbfiles::restore_pending(&dir.0));
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    let mut after = dir.snapshot();
    after.remove(SWITCH_NOTE);
    assert_eq!(after, before);
}

#[test]
fn a_turn_off_that_fails_at_unlock_with_a_copy_that_cannot_be_removed_keeps_the_records_closed() {
    let (dir, key) = protected_folder("off-open-cancel-fails");
    turn_off(&dir.0, &schema(), &key).unwrap();
    leave_log(&dir, PASSWORD);
    // The plain copy is spoilt while it waits.
    let mut spoilt = b"SQLite format 3\0".to_vec();
    spoilt.resize(8192, 0x55);
    fs::write(dir.join(STAGED_FILE), spoilt).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let error = open_with(&dir.0, &schema(), STAMP, &key, &mut fail_at(Point::Cancel)).unwrap_err();
    assert!(error.contains("still protected") && error.contains("Close PIToolkit"), "{error}");
    assert!(!error.contains("Nothing was changed"), "{error}");
    // The next start removes the copy; the password opens the records, with their log.
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }));
    assert!(!dbfiles::restore_pending(&dir.0));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), LATER, &key).unwrap().encrypted);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap().len(), 4);
}

// ---------------------------------------------------------------------------
// 5. Older protected records are not brought up to date at unlock.

/// Plain records made with every migration but the last.
fn older_plain_records(dir: &TempFolder) {
    let path = dir.join(DATABASE_FILE);
    let mut list = migration_files();
    list.pop();
    block(async move {
        let mut conn = SqliteConnectOptions::new().filename(&path).create_if_missing(true).disable_statement_logging().connect().await.unwrap();
        let steps = list.into_iter().map(|(v, sql)| Migration::new(v, "step".into(), MigrationType::ReversibleUp, sql.into(), false)).collect();
        Migrator::new(List(steps)).await.unwrap().run_direct(&mut conn).await.unwrap();
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')").bind(TITLE).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    tidy_sides(&dir.join(DATABASE_FILE));
}

#[test]
fn unlocking_older_protected_records_leaves_them_for_the_start_up_check_to_bring_up_to_date() {
    let dir = TempFolder::new("older-unlock");
    older_plain_records(&dir);
    let key = protect(&dir);
    let latest = schema().latest();
    let older = DatabaseStatus::Older { version: latest - 1, app_version: latest };
    assert_eq!(dbfiles::database_status_while_open(&dir.0, &schema(), Some(&key)), older);
    // The pool the shell opens at unlock leaves them as they are, so the
    // start-up check still finds them older and offers a backup first.
    let path = dir.join(DATABASE_FILE);
    let (p, k) = (path.clone(), key.duplicate());
    let still = block(async move {
        let pool = dbfiles::open_records_pool_as_they_are(&p, &k).await.unwrap();
        let v: i64 = sqlx::query_scalar("SELECT max(version) FROM _sqlx_migrations").fetch_one(&pool).await.unwrap();
        pool.close().await;
        v
    });
    assert_eq!(still, latest - 1);
    assert_eq!(dbfiles::database_status_while_open(&dir.0, &schema(), Some(&key)), older);
    // The backup the check offers works on them, and carries the key file.
    let out = TempFolder::new("older-unlock-out");
    back_up(&dir.0, &out.0, "before-update.db", &schema(), Some(&key)).unwrap();
    assert!(companion_of(&out.join("before-update.db")).exists());
    // Then the update step brings them up to date.
    let (p, k) = (path.clone(), key.duplicate());
    block(async move {
        let pool = dbfiles::open_records_pool_as_they_are(&p, &k).await.unwrap();
        dbfiles::bring_up_to_date(&pool, app_migrations()).await.unwrap();
        pool.close().await;
    });
    for _ in 0..50 {
        tidy_sides(&path);
        if !with_suffix(&path, "-wal").exists() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    assert_eq!(dbfiles::database_status_while_open(&dir.0, &schema(), Some(&key)), DatabaseStatus::Current { version: latest });
}

// ---------------------------------------------------------------------------
// 6. A key file for another key.

#[test]
fn the_recovery_key_opens_the_records_whatever_key_file_is_beside_them() {
    let (dir, key) = protected_folder("foreign-key-file");
    let groups = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join(" ");
    let other = prepare("another-password-1", DATE).unwrap();
    keyfile::write(&dir.join(KEY_FILE), &other.file).unwrap();
    let foreign = fs::read(dir.join(KEY_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    assert_eq!(unlock(&dir.0, PASSWORD).unwrap_err(), Refused::Problem(Problem::WrongPassword));
    let opened = unlock_with_recovery_key(&dir.0, &schema(), &groups, NEW_PASSWORD, STAMP).unwrap();
    assert!(opened.same_as(&key));
    assert!(open(&dir.0, &schema(), STAMP, &opened).unwrap().encrypted);
    // The fresh key file replaced the foreign one, which is set aside, not deleted.
    assert!(unlock(&dir.0, NEW_PASSWORD).unwrap().same_as(&key));
    let aside = dir.has_prefix(SET_ASIDE_KEY_PREFIX);
    assert_eq!(aside.len(), 1);
    assert_eq!(fs::read(dir.join(&aside[0])).unwrap(), foreign);
}

// ---------------------------------------------------------------------------
// 7. Who sees the password screen.

fn garble_first_page(path: &Path) {
    let mut bytes = fs::read(path).unwrap();
    let mut x: u32 = 12345;
    for b in bytes[..512].iter_mut() {
        x = x.wrapping_mul(1103515245).wrapping_add(12345);
        *b = (x >> 16) as u8;
    }
    fs::write(path, &bytes).unwrap();
}

#[test]
fn plain_records_with_a_garbled_first_page_get_the_damaged_records_screen() {
    let dir = TempFolder::new("garbled");
    plain_records(&dir);
    garble_first_page(&dir.join(DATABASE_FILE));
    assert!(looks_encrypted(&dir.join(DATABASE_FILE)), "it looks like protected records");
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "but nothing says a password was set");
    match startup_status(&dir.0, &schema(), None, None, true) {
        DatabaseStatus::Unreadable { message } => assert!(!message.contains("not a database"), "{message}"),
        other => panic!("{other:?}"),
    }
    // The damaged-records screen's link tries a typed key; this one opens nothing and changes nothing.
    let before = dir.snapshot();
    // With no key file to go by, it cannot be told whether the key is another one or the file is damaged.
    let refused = unlock_with_recovery_key(&dir.0, &schema(), &"C".repeat(64), NEW_PASSWORD, STAMP).unwrap_err();
    assert_eq!(refused, Refused::Problem(Problem::NotForTheseOrDamaged));
    assert_eq!(dir.snapshot(), before);
}

#[test]
fn protected_records_whose_key_file_vanished_open_with_the_recovery_key_from_the_damaged_records_screen() {
    let (dir, key) = protected_folder("vanished");
    let typed = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join("");
    fs::remove_file(dir.join(KEY_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert!(matches!(startup_status(&dir.0, &schema(), None, None, true), DatabaseStatus::Unreadable { .. }));
    let opened = unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP).unwrap();
    assert!(opened.same_as(&key));
    assert!(open(&dir.0, &schema(), STAMP, &opened).unwrap().encrypted);
    assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { key_file: KeyFileState::Ok, .. }));
}

#[test]
fn a_switch_note_is_evidence_enough_for_the_password_screen() {
    let (dir, key) = protected_folder("note-evidence");
    turn_off(&dir.0, &schema(), &key).unwrap();
    leave_log(&dir, PASSWORD);
    fs::remove_file(dir.join(KEY_FILE)).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Missing, key_id: None });
}

#[test]
fn locked_records_are_never_called_not_a_database_in_the_start_up_check() {
    let (dir, _key) = protected_folder("locked-words");
    match startup_status(&dir.0, &schema(), None, Some(NotOpen::Locked), false) {
        DatabaseStatus::Unreadable { message } => {
            assert_eq!(message, "The records are protected by a password and have not been opened yet.")
        }
        other => panic!("{other:?}"),
    }
}

// ---------------------------------------------------------------------------
// 8. A turn-on that was undone.

#[test]
fn a_turn_on_stopped_before_its_key_file_is_undone_with_a_notice() {
    let dir = TempFolder::new("on-undone");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnKeyWritten, |h| {
        let _ = turn_on_with(&dir.0, &schema(), &prepared, h);
    }));
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::OnUndone));
    assert_eq!(take_switch_note(&dir.0), None, "once");
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

// ---------------------------------------------------------------------------
// 11. "Finish the restore" only when it can.

#[test]
fn an_encrypted_copy_part_way_in_is_offered_as_put_back_without_the_key() {
    let dir = TempFolder::new("unfinished-words");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    // As a restore stopped after moving the records aside leaves it.
    let kept = format!("{}{STAMP}.db", dbfiles::UNENCRYPTED_KEPT_PREFIX);
    // On Windows a connection just closed may hold the file for a moment.
    let mut tries = 0;
    while let Err(e) = fs::rename(dir.join(DATABASE_FILE), dir.join(&kept)) {
        tries += 1;
        assert!(tries < 50, "{e}");
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    fs::write(dir.join("pitoolkit-restore-moving.txt"), format!("{kept}\n")).unwrap();
    let without = unfinished_restore(&dir.0, None).unwrap();
    assert_eq!((without.kept.as_deref(), without.can_finish), (Some(kept.as_str()), false));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(unfinished_restore(&dir.0, Some(&key)).unwrap().can_finish);
}

#[test]
fn a_waiting_copy_with_nothing_moved_is_not_unfinished_and_can_be_cancelled() {
    let dir = TempFolder::new("fresh-waiting");
    let other = TempFolder::new("fresh-waiting-src");
    plain_records(&other);
    let key = protect(&other);
    let out = TempFolder::new("fresh-waiting-out");
    back_up(&other.0, &out.0, "b.db", &schema(), Some(&key)).unwrap();
    // A protected copy waiting on a new install with its note, as a double failure could leave it.
    fs::copy(out.join("b.db"), dir.join(STAGED_FILE)).unwrap();
    fs::write(dir.join(STAGED_INFO), "D:\\Backups\\b.db\n").unwrap();
    assert_eq!(unfinished_restore(&dir.0, None), None);
    cancel_restore(&dir.0, STAMP).unwrap();
    assert!(dir.names().is_empty());

    // With no note to say where it came from, the copy could be the only
    // copy of records a turn-on made (the fourth review): it is a switch's
    // copy, kept while there are no records, and offered to Start again.
    let dir = TempFolder::new("fresh-waiting-no-note");
    fs::copy(out.join("b.db"), dir.join(STAGED_FILE)).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    assert!(cancel_restore(&dir.0, STAMP).is_err());
    assert!(dir.join(STAGED_FILE).exists());
}

