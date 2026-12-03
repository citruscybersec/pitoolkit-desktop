//! The fourth independent review's findings, each as the scenario that
//! showed it. Every one of these failed before its fix.

use super::*;

const BACKUP: &str = "pitoolkit-backup-2026-11-28-101500.db";
const LATER: &str = "20261128-101600";

fn garble(path: &Path, from: usize, to: usize) {
    let mut bytes = fs::read(path).unwrap();
    let to = to.min(bytes.len());
    for (i, b) in bytes[from..to].iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    fs::write(path, bytes).unwrap();
}

fn take_away(dir: &TempFolder, away: &TempFolder) -> PathBuf {
    let to = away.join("held-by-a-security-program.db");
    fs::rename(dir.join(DATABASE_FILE), &to).unwrap();
    for side in ["-wal", "-shm", "-journal"] {
        let _ = fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), side));
    }
    to
}

/// How a same-key restore from the missing screen goes wrong at the restart.
#[derive(Debug, Clone, Copy)]
enum Spoilt {
    /// The waiting copy fails its check (step 1).
    Garbled,
    /// A security program left a log beside the missing file (step 5).
    LogLeft,
}

#[test]
fn finding_1_a_same_key_restore_from_the_missing_screen_that_fails_at_the_restart_is_still_missing() {
    for spoilt in [Spoilt::Garbled, Spoilt::LogLeft] {
        let (dir, key) = protected_folder("f1");
        let out = TempFolder::new("f1-out");
        back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
        let away = TempFolder::new("f1-away");
        let _held = take_away(&dir, &away);
        if let Spoilt::LogLeft = spoilt {
            fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
        }
        assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
        let (backup, _) = open_backup(&dir.0, &out.join(BACKUP), &schema(), BackupAnswer::Password(PASSWORD), true).unwrap();
        stage_backup(&dir.0, &schema(), &backup, None).unwrap();
        if let Spoilt::Garbled = spoilt {
            let staged = dir.join(STAGED_FILE);
            let len = fs::metadata(&staged).unwrap().len() as usize;
            garble(&staged, 4096, len);
        }
        assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Locked { .. }), "{spoilt:?}");
        let unlocked = unlock(&dir.0, PASSWORD).unwrap();
        let opened = open(&dir.0, &schema(), LATER, &unlocked).unwrap();
        assert!(opened.missing, "{spoilt:?}: a failed restore over missing records is still missing");
        assert!(matches!(opened.outcome, Some(RestoreOutcome::Failed { .. })), "{spoilt:?}: the restore's outcome is kept");
        assert!(!dir.join(DATABASE_FILE).exists(), "{spoilt:?}");
        // And what the shell does with that answer: "missing", never "no key needed".
        let mut session = Session::new(RecordsLock::from_lock(lock_now(&dir.0)));
        assert!(matches!(session.after_open(&dir.0, unlocked, &opened), Next::Missing), "{spoilt:?}");
        assert_eq!(session.lock_state(&dir.0).state, "missing", "{spoilt:?}");
        assert!(session.opened_by_shell(&dir.0).is_err(), "{spoilt:?}: the SQL plugin is never asked to load them");
        // Cancelling the restore there keeps the key file.
        cancel_restore(&dir.0, LATER).unwrap();
        assert!(dir.join(KEY_FILE).exists() && dir.has_prefix(SET_ASIDE_KEY_PREFIX).is_empty(), "{spoilt:?}");
        assert!(matches!(start_up(&dir.0, &schema(), LATER), Lock::Missing { .. }), "{spoilt:?}");
    }
}

#[test]
fn finding_3_a_switch_copy_whose_note_was_lost_is_kept_while_the_records_are_missing() {
    let dir = TempFolder::new("f3");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnNoted, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    fs::remove_file(dir.join(STAGED_INFO)).unwrap();
    let away = TempFolder::new("f3-away");
    take_away(&dir, &away);
    assert!(records_missing(&dir.0), "the copy is a switch's, so the one rule holds");
    let before = dir.snapshot();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    assert_eq!(dir.snapshot(), before, "the encrypted copy, now the only copy, is kept");
}

#[test]
fn finding_4_a_copy_that_could_not_take_the_set_aside_name_is_not_said_to_be_listed() {
    let dir = TempFolder::new("f4");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    let away = TempFolder::new("f4-away");
    take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    // Something takes the set-aside name just before the copy is renamed to it.
    let base = dbfiles::kept_name_with(&dir.0, dbfiles::SET_ASIDE_PREFIX, LATER);
    let taken = dir.join(&base);
    let mut hook = |p| {
        if p == Point::AgainKeyMoved {
            fs::create_dir(&taken).unwrap();
        }
        Ok(())
    };
    assert_eq!(start_again_with(&dir.0, LATER, &mut hook).unwrap(), base);
    assert!(dir.join(&format!("{base}.waiting")).exists(), "{:?}", dir.names());
    assert_ne!(read_note(&dir.0).map(|n| n.0), Some(Switched::StartedAgainCopy), "the notice must not say the copy is listed");
    assert_eq!(read_note(&dir.0).map(|n| n.0), Some(Switched::StartedAgainCopyWaiting), "it says where the copy is instead");
    assert!(!dbfiles::is_kept_name(&format!("{base}.waiting")), "Settings does not list that name");
}

#[test]
fn finding_5_only_a_plain_backup_is_refused_as_not_protected_while_the_records_are_missing() {
    let (dir, key) = protected_folder("f5");
    let out = TempFolder::new("f5-out");
    back_up(&dir.0, &out.0, BACKUP, &schema(), Some(&key)).unwrap();
    // A protected backup cut short: its length is not a whole number of pages.
    let cut = out.join("cut-short.db");
    let bytes = fs::read(out.join(BACKUP)).unwrap();
    fs::write(&cut, &bytes[..bytes.len() - 100]).unwrap();
    let away = TempFolder::new("f5-away");
    take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    for message in [check_backup(&dir.0, &cut, &schema(), None).unwrap_err(), stage_restore(&dir.0, &cut, &schema(), None).unwrap_err()] {
        assert!(!message.contains("not protected by a password"), "{message}");
    }
}

// ---------------------------------------------------------------------------
// The same mistake looked for a fifth time, after the review.

#[test]
fn starting_again_keeps_a_switch_copy_whose_note_was_lost() {
    let dir = TempFolder::new("again-note-lost");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    assert!(stop_at(Point::OnKeyWritten, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)));
    fs::remove_file(dir.join(STAGED_INFO)).unwrap();
    let away = TempFolder::new("again-note-lost-away");
    take_away(&dir, &away);
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
    let base = start_again(&dir.0, LATER).unwrap();
    assert!(not_plain(&dir.join(&base)), "the encrypted copy, the only one, is kept: {:?}", dir.names());
}

#[test]
fn a_switch_that_fails_while_the_records_file_goes_removes_nothing() {
    // Turning on: the last step fails, and the records file has gone meanwhile.
    let dir = TempFolder::new("on-fails-gone");
    plain_records(&dir);
    let away = TempFolder::new("on-fails-gone-away");
    let prepared = prepare(PASSWORD, DATE).unwrap();
    let held = away.join("held.db");
    let live = dir.join(DATABASE_FILE);
    let mut hook = |p| {
        if p == Point::OnKeyWritten {
            fs::rename(&live, &held)?;
            return Err(io::Error::other("made to fail for a test"));
        }
        Ok(())
    };
    let message = turn_on_with(&dir.0, &schema(), &prepared, &mut hook).unwrap_err();
    assert!(dbfiles::restore_pending(&dir.0), "the copy is kept: {:?}", dir.names());
    assert!(!message.contains("Nothing was changed"), "{message}");
    assert!(message.contains("kept"), "{message}");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));

    // Turning off: the same.
    let (dir, key) = protected_folder("off-fails-gone");
    let away = TempFolder::new("off-fails-gone-away");
    let held = away.join("held.db");
    let live = dir.join(DATABASE_FILE);
    let mut hook = |p| {
        if p == Point::OffNoted {
            fs::rename(&live, &held)?;
            return Err(io::Error::other("made to fail for a test"));
        }
        Ok(())
    };
    let message = turn_off_with(&dir.0, &schema(), &key, &mut hook).unwrap_err();
    assert!(dbfiles::restore_pending(&dir.0), "the copy is kept: {:?}", dir.names());
    assert!(!message.contains("Nothing was changed"), "{message}");
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Missing { .. }));
}

#[test]
fn a_switch_whose_records_file_goes_while_it_is_put_in_place_at_the_password_removes_nothing() {
    // Turning on, at the password: the plain records go just as the copy is put in place.
    let dir = TempFolder::new("on-apply-gone");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    // The copy is spoilt, so putting it in place fails, and the file goes meanwhile.
    let staged = dir.join(STAGED_FILE);
    let len = fs::metadata(&staged).unwrap().len() as usize;
    super::third::garble(&staged, 4096, len);
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let away = TempFolder::new("on-apply-gone-away");
    let held = away.join("held.db");
    let live = dir.join(DATABASE_FILE);
    let mut hook = |p| {
        if p == Point::OnApplied {
            fs::rename(&live, &held)?;
        }
        Ok(())
    };
    let opened = open_with(&dir.0, &schema(), LATER, &key, &mut hook).unwrap();
    assert!(opened.missing, "{opened:?}");
    assert!(dir.join(KEY_FILE).exists() && dbfiles::restore_pending(&dir.0), "nothing removed: {:?}", dir.names());
}
