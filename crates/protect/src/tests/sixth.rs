//! The sixth independent review's notes, each as the scenario that showed
//! it. Every one of these failed before its fix.

use super::rule::a_start;
use super::third::other_protected_backup;
use super::*;

const LATER: &str = "20261128-101600";

/// A protected backup's restore onto plain records stopped after moving
/// them aside; at the next start the PI types the backup's password and
/// chooses "Put back my previous records", and the shell opens them plain
/// (`ensure_open`). Turning the password on in that same session is not
/// refused as "already protected": the backup's key file was set aside
/// when the plain records were opened, as the next start would.
#[test]
fn put_back_plain_then_turn_on_in_the_same_session() {
    let dir = TempFolder::new("sixth-put-back");
    plain_records(&dir);
    let (_from, out, other) = other_protected_backup("sixth-put-back-b");
    let (backup, _) = open_backup(&dir.0, &other, &schema(), BackupAnswer::Password(PASSWORD), false).unwrap();
    stage_backup(&dir.0, &schema(), &backup, None).unwrap();
    drop(out);
    let kept = dbfiles::kept_name(&dir.0, STAMP);
    fs::write(dir.join("pitoolkit-restore-moving.txt"), format!("{kept}\n")).unwrap();
    fs::rename(dir.join(DATABASE_FILE), dir.join(&kept)).unwrap();
    fs::write(with_suffix(&dir.join(DATABASE_FILE), "-wal"), vec![7u8; 5000]).unwrap();
    let started = start(&dir.0, &schema(), LATER);
    let mut session = Session::new(RecordsLock::from_lock(started.lock));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), LATER, &key).unwrap();
    assert!(matches!(session.after_open(&dir.0, key, &opened), Next::NotInPlace));
    let _ = session.lock_state(&dir.0);
    fs::remove_file(with_suffix(&dir.join(DATABASE_FILE), "-wal")).unwrap();
    dbfiles::put_back_previous(&dir.0).unwrap();
    // What `ensure_open` does when the records put back are plain.
    set_aside_stale_key(&dir.0, "20261128-101700");
    session.opened_plain();
    assert_eq!(session.lock_state(&dir.0).state, "off");
    assert!(!dir.join(KEY_FILE).exists(), "{:?}", dir.names());
    assert_eq!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).len(), 1, "set aside, not deleted: {:?}", dir.names());
    // Settings: the password is turned on, in the same session.
    let prepared = prepare(NEW_PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    assert_eq!(a_start(&dir, "20261128-101800", Some(NEW_PASSWORD)).state, "unlocked");
    let key = unlock(&dir.0, NEW_PASSWORD).unwrap();
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}
