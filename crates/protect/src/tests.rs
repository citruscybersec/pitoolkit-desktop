//! Tests. Each switch is run whole, then with a failure at every step (it
//! must undo itself, leaving the folder byte for byte as it was) and with a
//! stop at every step (the next start must leave records that open, either
//! as they were or as asked). Every password, key and record here is made up.

use std::collections::BTreeMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::Mutex;

use sqlx::migrate::{Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row};

use super::*;

const PASSWORD: &str = "Quiet-orchard-road-12";
const NEW_PASSWORD: &str = "Seventeen blue kites";
const TITLE: &str = "Example Holdings surveillance";
const STAMP: &str = "20261128-101500";
const DATE: &str = "2026-11-28";

// ---------------------------------------------------------------------------
// Helpers.

struct TempFolder(PathBuf);

impl TempFolder {
    fn new(label: &str) -> Self {
        // A new folder every time: on Windows a connection still closing can
        // keep a removed folder's files for a moment, and a test looping in
        // one folder would then meet the last round's files.
        static COUNT: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        let n = COUNT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let unique = format!("protect-test-{label}-{}-{n}", std::process::id());
        let path = std::env::temp_dir().join(unique);
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        TempFolder(path)
    }
    fn join(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    /// Every file's name and bytes.
    fn snapshot(&self) -> BTreeMap<String, Vec<u8>> {
        fs::read_dir(&self.0)
            .unwrap()
            .map(|e| e.unwrap())
            .filter(|e| e.path().is_file())
            .map(|e| (e.file_name().to_string_lossy().into_owned(), fs::read(e.path()).unwrap()))
            .collect()
    }
    fn names(&self) -> Vec<String> {
        self.snapshot().into_keys().collect()
    }
    fn has_prefix(&self, prefix: &str) -> Vec<String> {
        self.names().into_iter().filter(|n| n.starts_with(prefix)).collect()
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn migration_files() -> Vec<(i64, String)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../migrations");
    let mut list: Vec<(i64, String)> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|x| x == "sql"))
        .map(|p| {
            let name = p.file_name().unwrap().to_string_lossy().into_owned();
            (name[..4].parse::<i64>().unwrap(), fs::read_to_string(&p).unwrap())
        })
        .collect();
    list.sort_by_key(|(v, _)| *v);
    list
}

fn schema() -> Schema {
    let list = migration_files();
    Schema::new(list.iter().map(|(v, sql)| (*v, sql.as_str())))
}

fn app_migrations() -> Vec<(i64, &'static str, &'static str)> {
    migration_files().into_iter().map(|(v, sql)| (v, "step", &*Box::leak(sql.into_boxed_str()))).collect()
}

#[derive(Debug)]
struct List(Vec<Migration>);

impl MigrationSource<'static> for List {
    fn resolve(
        self,
    ) -> Pin<Box<dyn std::future::Future<Output = std::result::Result<Vec<Migration>, sqlx::error::BoxDynError>> + Send>>
    {
        Box::pin(async move { Ok(self.0) })
    }
}

fn block<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(f)
}

/// Plain records as the app makes them, with three cases, closed cleanly.
fn plain_records(dir: &TempFolder) {
    let path = dir.join(DATABASE_FILE);
    block(async move {
        let mut conn = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true)
            .disable_statement_logging()
            .connect()
            .await
            .unwrap();
        let list = migration_files()
            .into_iter()
            .map(|(v, sql)| Migration::new(v, "step".into(), MigrationType::ReversibleUp, sql.into(), false))
            .collect();
        Migrator::new(List(list)).await.unwrap().run_direct(&mut conn).await.unwrap();
        for _ in 0..3 {
            sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')")
                .bind(TITLE)
                .execute(&mut conn)
                .await
                .unwrap();
        }
        conn.close().await.unwrap();
    });
    tidy_sides(&dir.join(DATABASE_FILE));
}

fn tidy_sides(path: &Path) {
    for suffix in ["-wal", "-shm"] {
        let side = with_suffix(path, suffix);
        if fs::metadata(&side).is_ok_and(|m| m.len() == 0) || (suffix == "-shm" && !with_suffix(path, "-wal").exists()) {
            let _ = fs::remove_file(side);
        }
    }
}

/// Case titles in plain records.
fn plain_titles(path: &Path) -> Vec<String> {
    let owned = path.to_path_buf();
    let titles = block(async move {
        let mut conn = SqliteConnectOptions::new().filename(&owned).disable_statement_logging().connect().await.unwrap();
        let rows = sqlx::query("SELECT title FROM cases ORDER BY id").fetch_all(&mut conn).await.unwrap();
        conn.close().await.unwrap();
        rows.iter().map(|r| r.get::<String, _>(0)).collect::<Vec<_>>()
    });
    tidy_sides(path);
    titles
}

/// Case titles in encrypted records, through the pool the app uses.
fn encrypted_titles(path: &Path, key: &RecordsKey, write: bool) -> Result<Vec<String>, String> {
    assert!(!write, "use leave_log");
    let (path, key) = (path.to_path_buf(), key.duplicate());
    block(async move {
        let pool = dbfiles::open_records_pool(&path, &key, app_migrations()).await?;
        let rows = sqlx::query("SELECT title FROM cases ORDER BY id").fetch_all(&pool).await.map_err(|e| e.to_string());
        pool.close().await;
        rows.map(|rows| rows.iter().map(|r| r.get::<String, _>(0)).collect())
    })
}

/// Leaves the encrypted records in `dir` as a power cut after a write
/// would: one more case, still in the log beside the file. One connection,
/// opened with the key read back through the password, closed in full
/// before the file and its log as they were while open are put in place.
fn leave_log(dir: &TempFolder, password: &str) {
    let hex = show_recovery_key(&dir.0, password, DATE).unwrap().groups.join("");
    let path = dir.join(DATABASE_FILE);
    let owned = path.clone();
    let (main, log) = block(async move {
        let mut conn = SqliteConnectOptions::new()
            .filename(&owned)
            .pragma("key", format!("\"x'{hex}'\""))
            .disable_statement_logging()
            .connect()
            .await
            .unwrap();
        // Converted records are in rollback-journal mode; the app's own new
        // files are in log mode, which leaves a file beside them.
        sqlx::query("PRAGMA journal_mode = WAL").execute(&mut conn).await.unwrap();
        sqlx::query("PRAGMA wal_autocheckpoint = 0").execute(&mut conn).await.unwrap();
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')")
            .bind(TITLE)
            .execute(&mut conn)
            .await
            .unwrap();
        let crashed = (fs::read(&owned).unwrap(), fs::read(with_suffix(&owned, "-wal")).unwrap());
        conn.close().await.unwrap();
        crashed
    });
    let _ = fs::remove_file(with_suffix(&path, "-shm"));
    fs::write(&path, main).unwrap();
    fs::write(with_suffix(&path, "-wal"), log).unwrap();
}

fn three() -> Vec<String> {
    vec![TITLE.to_string(); 3]
}

/// The hook that fails at `at`.
fn fail_at(at: Point) -> impl FnMut(Point) -> io::Result<()> {
    move |p| if p == at { Err(io::Error::other("made to fail for a test")) } else { Ok(()) }
}

/// Runs `f` with a hook that stops the program (a panic nothing catches on
/// the way) at `at`. Returns whether it stopped there.
fn stop_at<T>(at: Point, f: impl FnOnce(Hook) -> T) -> bool {
    let mut hook = move |p| -> io::Result<()> {
        if p == at {
            panic!("stopped here for a test");
        }
        Ok(())
    };
    // The panic is printed ("stopped here for a test"): the hook that prints
    // is shared by every test running at the time, so it is left alone.
    catch_unwind(AssertUnwindSafe(|| {
        f(&mut hook);
    }))
    .is_err()
}

/// Turns the password on for plain records in `dir`, through the restart
/// and the unlock, as the app does. Returns the key.
fn protect(dir: &TempFolder) -> RecordsKey {
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    assert!(opened.encrypted && opened.outcome.is_none());
    assert_eq!(take_switch_note(&dir.0), Some(Switched::On));
    key
}

fn protected_folder(label: &str) -> (TempFolder, RecordsKey) {
    let dir = TempFolder::new(label);
    plain_records(&dir);
    let key = protect(&dir);
    (dir, key)
}

// ---------------------------------------------------------------------------
// Never set.

#[test]
fn a_pi_who_never_sets_a_password_finds_nothing_changed() {
    let dir = TempFolder::new("never");
    // A new install: nothing at all.
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert!(dir.names().is_empty());
    plain_records(&dir);
    let before = dir.snapshot();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), None);
    assert_eq!(dir.snapshot(), before);
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

#[test]
fn damaged_plain_records_with_no_key_file_are_not_taken_for_locked_ones() {
    let dir = TempFolder::new("damaged-plain");
    plain_records(&dir);
    let path = dir.join(DATABASE_FILE);
    let mut bytes = fs::read(&path).unwrap();
    bytes[..16].copy_from_slice(b"garbage-garbage!");
    fs::write(&path, &bytes).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    // All zeros, or not a whole number of pages: not locked records either.
    fs::write(&path, vec![0u8; 8192]).unwrap();
    assert_eq!(lock_now(&dir.0), Lock::Off);
    fs::write(&path, vec![7u8; 5000]).unwrap();
    assert_eq!(lock_now(&dir.0), Lock::Off);
}

// ---------------------------------------------------------------------------
// Turning on.

#[test]
fn turning_on_protects_the_records_and_keeps_the_unprotected_copy_until_deleted() {
    let dir = TempFolder::new("on");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    let shown = prepared.recovery_key();
    assert_eq!(shown.groups.len(), 16);
    assert_eq!(shown.date, DATE);
    assert!(format!("{shown:?}").contains("hidden") && !format!("{shown:?}").contains(&shown.groups[0]));
    assert!(prepared.confirms(&format!("{} {}", shown.groups[14], shown.groups[15])));
    assert!(!prepared.confirms("0000 0000"));

    turn_on(&dir.0, &schema(), &prepared).unwrap();
    // Until the restart, the records are only read.
    assert!(dbfiles::is_plain_sqlite(&dir.join(DATABASE_FILE)));
    assert!(dir.join(KEY_FILE).exists() && dir.join(STAGED_FILE).exists());

    let lock = start_up(&dir.0, &schema(), STAMP);
    assert_eq!(lock, Lock::Locked { key_file: KeyFileState::Ok, key_id: Some(shown.key_id.clone()) });
    // Locked: the switch is not reported yet.
    assert_eq!(unlock(&dir.0, "not the password").unwrap_err(), Refused::Problem(Problem::WrongPassword));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    assert!(opened.encrypted);
    assert!(opened.outcome.is_none(), "a switch is not reported as a restore");
    assert_eq!(take_switch_note(&dir.0), Some(Switched::On));
    assert_eq!(take_switch_note(&dir.0), None, "reported once");
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());

    // The unprotected copy is kept until the PI deletes it.
    let copies = dir.has_prefix(dbfiles::UNENCRYPTED_KEPT_PREFIX);
    assert_eq!(copies.len(), 1);
    assert_eq!(plain_titles(&dir.join(&copies[0])), three());
    assert_eq!(unprotected_copies(&dir.0).unwrap(), UnprotectedCopies { file_name: Some(copies[0].clone()), others: 0 });
    assert_eq!(delete_unprotected_copy(&dir.0, &schema(), &key).unwrap(), copies[0]);
    assert_eq!(unprotected_copies(&dir.0).unwrap(), UnprotectedCopies { file_name: None, others: 0 });
    // The next start is an ordinary locked start.
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
}

#[test]
fn turning_on_refuses_a_short_password_and_records_already_protected() {
    assert_eq!(prepare("too short", DATE).unwrap_err(), Refused::Problem(Problem::PasswordTooShort));
    let (dir, _key) = protected_folder("on-twice");
    let before = dir.snapshot();
    let prepared = prepare(NEW_PASSWORD, DATE).unwrap();
    assert!(turn_on(&dir.0, &schema(), &prepared).unwrap_err().contains("already protected"));
    assert_eq!(dir.snapshot(), before);
}

const ON_POINTS: [Point; 4] = [Point::OnStaged, Point::OnNoted, Point::OnKeyWritten, Point::OnKeyCommitted];

#[test]
fn turning_on_undoes_itself_when_any_step_fails() {
    for point in ON_POINTS {
        let dir = TempFolder::new("on-fail");
        plain_records(&dir);
        let before = dir.snapshot();
        let prepared = prepare(PASSWORD, DATE).unwrap();
        let error = turn_on_with(&dir.0, &schema(), &prepared, &mut fail_at(point)).unwrap_err();
        assert!(error.contains("Nothing was changed"), "{point:?}: {error}");
        assert_eq!(dir.snapshot(), before, "{point:?}");
        assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "{point:?}");
    }
}

#[test]
fn a_stop_while_turning_on_is_put_right_at_the_next_start() {
    for point in ON_POINTS {
        let dir = TempFolder::new("on-stop");
        plain_records(&dir);
        let before = dir.snapshot();
        let prepared = prepare(PASSWORD, DATE).unwrap();
        assert!(stop_at(point, |hook| turn_on_with(&dir.0, &schema(), &prepared, hook)), "{point:?}");
        match start_up(&dir.0, &schema(), STAMP) {
            // Stopped before the key file was in place: undone, as it was,
            // and a one-time notice says protection was not turned on.
            Lock::Off => {
                assert_ne!(point, Point::OnKeyCommitted);
                let mut after = dir.snapshot();
                assert!(after.remove(SWITCH_NOTE).is_some(), "{point:?}: the notice is noted");
                assert_eq!(after, before, "{point:?}");
                assert_eq!(take_switch_note(&dir.0), Some(Switched::OnUndone));
                assert_eq!(dir.snapshot(), before, "{point:?}: reported once, then nothing is left");
            }
            // After: the password finishes it.
            Lock::Locked { key_file: KeyFileState::Ok, .. } => {
                assert_eq!(point, Point::OnKeyCommitted);
                let key = unlock(&dir.0, PASSWORD).unwrap();
                assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
                assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
                assert_eq!(take_switch_note(&dir.0), Some(Switched::On));
            }
            other => panic!("{point:?}: {other:?}"),
        }
    }
}

#[test]
fn a_stop_while_the_protected_copy_goes_in_place_is_finished_by_the_password() {
    let dir = TempFolder::new("on-apply-stop");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(stop_at(Point::OnApplied, |hook| open_with(&dir.0, &schema(), STAMP, &key, hook)));
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
    assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
}

#[test]
fn a_protected_copy_that_cannot_go_in_place_is_undone_and_said_so() {
    let dir = TempFolder::new("on-apply-fails");
    plain_records(&dir);
    let prepared = prepare(PASSWORD, DATE).unwrap();
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    // The staged copy is damaged while it waits.
    let staged_path = dir.join(STAGED_FILE);
    let mut bytes = fs::read(&staged_path).unwrap();
    let len = bytes.len();
    bytes[len - 2000..].fill(0x55);
    fs::write(&staged_path, &bytes).unwrap();
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    assert!(!opened.encrypted);
    match opened.outcome {
        Some(RestoreOutcome::Failed { message, .. }) => assert!(message.contains("without a password"), "{message}"),
        other => panic!("{other:?}"),
    }
    assert!(!dir.join(KEY_FILE).exists() && !dir.join(STAGED_FILE).exists());
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), None);
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
}

// ---------------------------------------------------------------------------
// Turning off.

#[test]
fn turning_off_puts_plain_records_in_place_without_asking_again() {
    let (dir, key) = protected_folder("off");
    password_is_right(&dir.0, PASSWORD, &key).unwrap();
    assert_eq!(password_is_right(&dir.0, NEW_PASSWORD, &key).unwrap_err(), Refused::Problem(Problem::WrongPassword));
    turn_off(&dir.0, &schema(), &key).unwrap();
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::Off));
    assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
    // The encrypted records are kept, with their key file beside them.
    let kept = dir.has_prefix(dbfiles::KEPT_PREFIX);
    assert_eq!(kept.len(), 2, "{kept:?}");
    let kept_db = kept.iter().find(|n| n.ends_with(".db")).unwrap();
    assert!(kept.contains(&format!("{kept_db}.key")));
    assert!(!dir.join(KEY_FILE).exists());
    assert_eq!(encrypted_titles(&dir.join(kept_db), &key, false).unwrap(), three());
}

#[test]
fn turning_off_with_a_log_left_beside_the_records_is_finished_by_the_password() {
    let (dir, key) = protected_folder("off-log");
    turn_off(&dir.0, &schema(), &key).unwrap();
    // The app was cut off after a write: the encrypted log is beside the records.
    leave_log(&dir, PASSWORD);
    assert!(dbfiles::has_pending_side(&dir.join(DATABASE_FILE)));
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    let opened = open(&dir.0, &schema(), STAMP, &key).unwrap();
    // The write after the staging is not in the plain copy, which was checked
    // against the records as they were; the four-case records are kept.
    assert!(!opened.encrypted && opened.outcome.is_none());
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::Off));
    assert!(!dir.join(KEY_FILE).exists());
}

const OFF_POINTS: [Point; 2] = [Point::OffStaged, Point::OffNoted];

#[test]
fn turning_off_undoes_itself_when_any_step_fails() {
    for point in OFF_POINTS {
        let (dir, key) = protected_folder("off-fail");
        let before = dir.snapshot();
        let error = turn_off_with(&dir.0, &schema(), &key, &mut fail_at(point)).unwrap_err();
        assert!(error.contains("Nothing was changed"), "{error}");
        assert_eq!(dir.snapshot(), before, "{point:?}");
        assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { .. }));
    }
}

#[test]
fn a_stop_while_turning_off_is_put_right_at_the_next_start() {
    for point in OFF_POINTS {
        let (dir, key) = protected_folder("off-stop");
        assert!(stop_at(point, |hook| turn_off_with(&dir.0, &schema(), &key, hook)));
        if point == Point::OffStaged {
            // Stopped before the note: no note asks for the plain copy, so it
            // is removed and the records stay protected, as they were.
            assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
            assert!(!dir.join(STAGED_FILE).exists());
            let key = unlock(&dir.0, PASSWORD).unwrap();
            assert!(open(&dir.0, &schema(), STAMP, &key).unwrap().encrypted);
            assert_eq!(encrypted_titles(&dir.join(DATABASE_FILE), &key, false).unwrap(), three());
            continue;
        }
        // The note says off: the next start puts the plain copy in place.
        assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off, "{point:?}");
        assert_eq!(plain_titles(&dir.join(DATABASE_FILE)), three());
        assert_eq!(take_switch_note(&dir.0), Some(Switched::Off));
    }
    // A stop at start-up, after the plain copy went in, before the key file moved.
    let (dir, key) = protected_folder("off-start-stop");
    turn_off(&dir.0, &schema(), &key).unwrap();
    assert!(stop_at(Point::OffApplied, |hook| start_up_with(&dir.0, &schema(), STAMP, hook)));
    assert!(dir.join(KEY_FILE).exists());
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert!(!dir.join(KEY_FILE).exists());
    assert_eq!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).len(), 1, "set aside, not deleted");
    assert_eq!(take_switch_note(&dir.0), Some(Switched::Off));
}

// ---------------------------------------------------------------------------
// Password and recovery key.

#[test]
fn changing_the_password_and_showing_the_key_again() {
    let (dir, key) = protected_folder("change");
    assert_eq!(change_password(&dir.0, "wrong password", NEW_PASSWORD).unwrap_err(), Refused::Problem(Problem::WrongPassword));
    assert_eq!(change_password(&dir.0, PASSWORD, "short").unwrap_err(), Refused::Problem(Problem::PasswordTooShort));
    change_password(&dir.0, PASSWORD, NEW_PASSWORD).unwrap();
    assert_eq!(unlock(&dir.0, PASSWORD).unwrap_err(), Refused::Problem(Problem::WrongPassword));
    assert!(unlock(&dir.0, NEW_PASSWORD).unwrap().same_as(&key));
    assert!(!dir.join(&format!("{KEY_FILE}.new")).exists());

    assert_eq!(show_recovery_key(&dir.0, PASSWORD, DATE).unwrap_err(), Refused::Problem(Problem::WrongPassword));
    let shown = show_recovery_key(&dir.0, NEW_PASSWORD, DATE).unwrap();
    let typed = shown.groups.join("-").to_lowercase();
    // The recovery key opens the records and sets yet another password.
    let opened = unlock_with_recovery_key(&dir.0, &schema(), &typed, "Third password, typed", STAMP).unwrap();
    assert!(opened.same_as(&key));
    assert!(unlock(&dir.0, "Third password, typed").is_ok());
}

#[test]
fn the_recovery_key_opens_the_records_when_the_key_file_is_missing_or_damaged() {
    for damage in ["missing", "damaged"] {
        let (dir, key) = protected_folder("recover");
        let typed = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join(" ");
        if damage == "missing" {
            fs::remove_file(dir.join(KEY_FILE)).unwrap();
        } else {
            fs::write(dir.join(KEY_FILE), b"{\"format\": 1, \"kdf\": ").unwrap();
        }
        if damage == "missing" {
            // No key file and no switch note: nothing says a password was
            // set, so the start-up check's damaged-records screen shows, with
            // its link to the recovery key (see the findings' tests).
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
        } else {
            assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Damaged, key_id: None });
        }
        assert_eq!(unlock(&dir.0, PASSWORD).unwrap_err(), Refused::Problem(Problem::WrongPassword));
        let before = dir.snapshot();
        assert_eq!(
            unlock_with_recovery_key(&dir.0, &schema(), "not a key", NEW_PASSWORD, STAMP).unwrap_err(),
            Refused::Problem(Problem::NotARecoveryKey)
        );
        // The key file cannot say whose key this is: another key, or damaged records, cannot be told apart.
        assert_eq!(
            unlock_with_recovery_key(&dir.0, &schema(), &"A".repeat(64), NEW_PASSWORD, STAMP).unwrap_err(),
            Refused::Problem(Problem::NotForTheseOrDamaged)
        );
        assert_eq!(
            unlock_with_recovery_key(&dir.0, &schema(), &typed, "short", STAMP).unwrap_err(),
            Refused::Problem(Problem::PasswordTooShort)
        );
        // A failure just before the new key file is written changes nothing.
        let failed = unlock_with_recovery_key_with(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP, &mut fail_at(Point::RecoverChecked));
        assert!(matches!(failed, Err(Refused::Failed(_))));
        assert_eq!(dir.snapshot(), before);

        let opened = unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP).unwrap();
        assert!(opened.same_as(&key));
        // A damaged key file is set aside, not written over.
        assert_eq!(dir.has_prefix(SET_ASIDE_KEY_PREFIX).len(), usize::from(damage == "damaged"));
        assert!(open(&dir.0, &schema(), STAMP, &opened).unwrap().encrypted);
        assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
        assert!(unlock(&dir.0, NEW_PASSWORD).is_ok());
    }
}

#[test]
fn a_key_file_from_a_newer_version_is_never_changed_and_the_recovery_key_still_opens_the_records() {
    let (dir, key) = protected_folder("newer");
    let typed = show_recovery_key(&dir.0, PASSWORD, DATE).unwrap().groups.join("");
    let text = fs::read_to_string(dir.join(KEY_FILE)).unwrap().replace("\"format\": 1", "\"format\": 2").replace("\"format\":1", "\"format\":2");
    fs::write(dir.join(KEY_FILE), &text).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Newer, .. }));
    let before = dir.snapshot();
    assert!(matches!(unlock(&dir.0, PASSWORD), Err(Refused::Failed(m)) if m.contains("newer version")));
    assert!(matches!(change_password(&dir.0, PASSWORD, NEW_PASSWORD), Err(Refused::Failed(_))));
    assert_eq!(dir.snapshot(), before);
    // The recovery key opens the records; the newer key file is set aside, byte for byte.
    let opened = unlock_with_recovery_key(&dir.0, &schema(), &typed, NEW_PASSWORD, STAMP).unwrap();
    assert!(opened.same_as(&key));
    let aside = dir.has_prefix(SET_ASIDE_KEY_PREFIX);
    assert_eq!(aside.len(), 1);
    assert_eq!(fs::read_to_string(dir.join(&aside[0])).unwrap(), text);
    assert!(unlock(&dir.0, NEW_PASSWORD).unwrap().same_as(&key));
}

#[test]
fn a_leftover_new_key_file_is_removed_and_the_old_password_still_works() {
    let (dir, _key) = protected_folder("leftover");
    let file = keyfile::read(&dir.join(KEY_FILE)).unwrap();
    let changed = file.change_password(PASSWORD, NEW_PASSWORD).unwrap();
    keyfile::write_new(&dir.join(KEY_FILE), &changed).unwrap();
    assert!(matches!(start_up(&dir.0, &schema(), STAMP), Lock::Locked { key_file: KeyFileState::Ok, .. }));
    assert!(!dir.join(&format!("{KEY_FILE}.new")).exists());
    assert!(unlock(&dir.0, PASSWORD).is_ok());
}

// ---------------------------------------------------------------------------
// Starting again.

const AGAIN_POINTS: [Point; 4] = [Point::AgainNoted, Point::AgainSidesMoved, Point::AgainRecordsMoved, Point::AgainKeyMoved];

fn locked_with_log(label: &str) -> (TempFolder, RecordsKey) {
    let (dir, key) = protected_folder(label);
    leave_log(&dir, PASSWORD);
    assert!(dbfiles::has_pending_side(&dir.join(DATABASE_FILE)));
    (dir, key)
}

fn check_started_again(dir: &TempFolder, key: &RecordsKey) {
    assert_eq!(start_up(&dir.0, &schema(), STAMP), Lock::Off);
    assert_eq!(take_switch_note(&dir.0), Some(Switched::StartedAgain));
    assert!(!dir.join(DATABASE_FILE).exists() && !dir.join(KEY_FILE).exists());
    assert!(!dir.join(&format!("{DATABASE_FILE}-wal")).exists());
    let base = format!("{}{STAMP}.db", dbfiles::SET_ASIDE_PREFIX);
    assert!(dir.join(&format!("{base}.key")).exists());
    // Set aside whole: with its log, the four cases are all there.
    assert_eq!(encrypted_titles(&dir.join(&base), key, false).unwrap().len(), 4);
    let kept = dbfiles::list_kept(&dir.0).unwrap();
    assert!(kept.iter().any(|k| k.kind == dbfiles::KeptKind::SetAside && k.has_key_file && k.encrypted));
}

#[test]
fn starting_again_sets_the_locked_records_aside_with_their_log_and_key_file() {
    let (dir, key) = locked_with_log("again");
    assert_eq!(start_again(&dir.0, STAMP).unwrap(), format!("{}{STAMP}.db", dbfiles::SET_ASIDE_PREFIX));
    check_started_again(&dir, &key);
}

#[test]
fn starting_again_puts_everything_back_when_a_step_fails() {
    for point in AGAIN_POINTS {
        let (dir, _key) = locked_with_log("again-fail");
        let before = dir.snapshot();
        assert!(start_again_with(&dir.0, STAMP, &mut fail_at(point)).unwrap_err().contains("Nothing was changed"));
        let after = dir.snapshot();
        assert_eq!(after.keys().collect::<Vec<_>>(), before.keys().collect::<Vec<_>>(), "{point:?}");
        for (name, bytes) in &before {
            assert!(after[name] == *bytes, "{point:?}: {name} changed");
        }
    }
}

#[test]
fn a_stop_while_starting_again_is_finished_at_the_next_start() {
    for point in AGAIN_POINTS {
        let (dir, key) = locked_with_log("again-stop");
        assert!(stop_at(point, |hook| start_again_with(&dir.0, STAMP, hook)), "{point:?}");
        check_started_again(&dir, &key);
    }
}

// ---------------------------------------------------------------------------
// Backups and restoring.

#[test]
fn a_backup_made_while_protected_carries_its_key_file_and_restores() {
    let (dir, key) = protected_folder("backup");
    let folder = TempFolder::new("backup-folder");
    let saved = back_up(&dir.0, &folder.0, "pitoolkit-backup-2026-11-28-101500.db", &schema(), Some(&key)).unwrap();
    let backup = PathBuf::from(&saved.path);
    assert!(!dbfiles::is_plain_sqlite(&backup));
    let companion = keyfile::read(&companion_of(&backup)).unwrap();
    // The password opens the backup's key file, and gives the records key: on another PC too.
    assert!(records_key(&companion.unlock(PASSWORD).unwrap()).same_as(&key));

    // Same key: restores as it is.
    let info = check_backup(&dir.0, &backup, &schema(), Some(&key)).unwrap();
    assert!(info.encrypted && info.cases == 3);
    stage_restore(&dir.0, &backup, &schema(), Some(&key)).unwrap();
    assert!(!dbfiles::is_plain_sqlite(&dir.join(STAGED_FILE)));
    dbfiles::cancel_pending_restore(&dir.0).unwrap();

    // A failure after the key file is written leaves nothing in the folder.
    let error = back_up_with(&dir.0, &folder.0, "second.db", &schema(), Some(&key), &mut fail_at(Point::BackupKeyWritten));
    assert!(error.is_err());
    assert_eq!(folder.names().len(), 2);

    // "Back up now" (VACUUM INTO through the plugin) writes the key file
    // first, and removes it again if the copy could not be made.
    let later = folder.join("pitoolkit-backup-later.db");
    write_backup_key_file(&dir.0, &later).unwrap();
    assert!(write_backup_key_file(&dir.0, &later).is_err(), "never written over");
    remove_backup_key_file(&dir.0, &later);
    assert_eq!(folder.names().len(), 2);

    // Without a password, a backup is exactly as before: no key file.
    let plain_dir = TempFolder::new("backup-plain");
    plain_records(&plain_dir);
    let plain_folder = TempFolder::new("backup-plain-folder");
    back_up(&plain_dir.0, &plain_folder.0, "plain.db", &schema(), None).unwrap();
    assert_eq!(plain_folder.names(), vec!["plain.db".to_string()]);

    // A protected backup onto an unprotected install is refused, changing nothing.
    let before = plain_dir.snapshot();
    let refused = stage_restore(&plain_dir.0, &backup, &schema(), None).unwrap_err();
    assert_eq!(refused, OPENS_WITH_ITS_OWN_KEY);
    assert_eq!(backup_needs_key(&plain_dir.0, &backup, &schema(), None), BackupNeeds::Key { key_file: KeyFileState::Ok });
    assert!(check_backup(&plain_dir.0, &backup, &schema(), None).is_err());
    assert_eq!(plain_dir.snapshot(), before);

    // A plain backup onto protected records is encrypted into their key while staged.
    let info = stage_restore(&dir.0, &plain_folder.join("plain.db"), &schema(), Some(&key)).unwrap();
    assert!(info.encrypted);
    assert!(!dbfiles::is_plain_sqlite(&dir.join(STAGED_FILE)));
    dbfiles::cancel_pending_restore(&dir.0).unwrap();

    // A backup protected by another key is refused, changing nothing.
    let (other_dir, other_key) = protected_folder("backup-other");
    let other_saved = back_up(&other_dir.0, &folder.0, "other.db", &schema(), Some(&other_key)).unwrap();
    let before = dir.snapshot();
    for with_key_file in [true, false] {
        if !with_key_file {
            fs::remove_file(companion_of(Path::new(&other_saved.path))).unwrap();
        }
        // With its key file beside it, it is known to be protected; without, only that it cannot be read as it is.
        let words = if with_key_file { OPENS_WITH_ITS_OWN_KEY } else { NOT_READABLE_AS_IT_IS };
        let refused = stage_restore(&dir.0, Path::new(&other_saved.path), &schema(), Some(&key)).unwrap_err();
        assert_eq!(refused, words);
        assert_eq!(check_backup(&dir.0, Path::new(&other_saved.path), &schema(), Some(&key)).unwrap_err(), words);
        let state = if with_key_file { KeyFileState::Ok } else { KeyFileState::Missing };
        assert_eq!(backup_needs_key(&dir.0, Path::new(&other_saved.path), &schema(), Some(&key)), BackupNeeds::Key { key_file: state });
    }
    assert_eq!(dir.snapshot(), before);
}

// ---------------------------------------------------------------------------
// Secrets.

static LOG_LINES: Mutex<Vec<String>> = Mutex::new(Vec::new());

struct Capture;

impl log::Log for Capture {
    fn enabled(&self, _: &log::Metadata) -> bool {
        true
    }
    fn log(&self, record: &log::Record) {
        LOG_LINES.lock().unwrap().push(format!("{} {} {}", record.level(), record.target(), record.args()));
    }
    fn flush(&self) {}
}

#[test]
fn no_password_and_no_part_of_a_key_reaches_a_log_line_or_a_message() {
    if log::set_logger(&Capture).is_ok() {
        log::set_max_level(log::LevelFilter::Trace);
    }
    let mut messages: Vec<String> = Vec::new();
    let mut note = |r: Result<String, String>| messages.push(r.unwrap_or_else(|e| e));
    let dir = TempFolder::new("secrets");
    plain_records(&dir);

    let prepared = prepare(PASSWORD, DATE).unwrap();
    let groups = prepared.recovery_key().groups.clone();
    note(turn_on_with(&dir.0, &schema(), &prepared, &mut fail_at(Point::OnKeyWritten)).map(|_| String::new()));
    turn_on(&dir.0, &schema(), &prepared).unwrap();
    start_up(&dir.0, &schema(), STAMP);
    note(Err(format!("{:?}", unlock(&dir.0, NEW_PASSWORD))));
    let key = unlock(&dir.0, PASSWORD).unwrap();
    note(open(&dir.0, &schema(), STAMP, &key).map(|o| format!("{o:?}")));
    note(Err(format!("{:?}", change_password(&dir.0, NEW_PASSWORD, PASSWORD))));
    note(Err(format!("{:?}", show_recovery_key(&dir.0, PASSWORD, DATE))));
    note(Err(format!("{:?}", unlock_with_recovery_key(&dir.0, &schema(), &"B".repeat(64), NEW_PASSWORD, STAMP))));
    note(Err(format!("{:?}", unlock_with_recovery_key(&dir.0, &schema(), &groups.join(""), "short", STAMP))));
    let folder = TempFolder::new("secrets-backup");
    note(back_up(&dir.0, &folder.0, "b.db", &schema(), Some(&key)).map(|s| format!("{s:?}")));
    note(Err(format!("{:?}", password_is_right(&dir.0, NEW_PASSWORD, &key))));
    note(turn_off_with(&dir.0, &schema(), &key, &mut fail_at(Point::OffNoted)).map(|_| String::new()));
    note(Err(format!("{prepared:?} {key:?}")));
    turn_off(&dir.0, &schema(), &key).unwrap();
    start_up(&dir.0, &schema(), STAMP);

    let all = format!("{}\n{}", LOG_LINES.lock().unwrap().join("\n"), messages.join("\n"));
    assert!(all.contains("Password accepted"), "the log was captured");
    // The recovery key is the records key, as hexadecimal.
    let upper = groups.join("");
    let lower = upper.to_lowercase();
    assert_eq!(upper.len(), 64);
    for secret in [PASSWORD, NEW_PASSWORD, &lower, &upper] {
        assert!(!all.contains(secret), "a secret was found in: {all}");
    }
    // Nor any eight characters of it, in either case.
    for start in 0..=56 {
        for text in [&upper, &lower] {
            assert!(!all.contains(&text[start..start + 8]), "part of the key was found in: {all}");
        }
    }
}

#[test]
fn answers_have_the_shapes_the_screens_read() {
    let json = |r: Result<Reply, String>| serde_json::to_value(r.unwrap()).unwrap();
    assert_eq!(json(reply(Ok(()), |()| Reply::ok())), serde_json::json!({ "ok": true }));
    assert_eq!(
        json(reply::<()>(Err(Refused::Problem(Problem::NotForTheseRecords)), |()| Reply::ok())),
        serde_json::json!({ "ok": false, "problem": "not-for-these-records" })
    );
    for (problem, word) in [
        (Problem::WrongPassword, "wrong-password"),
        (Problem::NotARecoveryKey, "not-a-recovery-key"),
        (Problem::PasswordTooShort, "password-too-short"),
        (Problem::GroupsDoNotMatch, "groups-do-not-match"),
        (Problem::RecordsNotOpen, "records-not-open"),
    ] {
        assert_eq!(serde_json::to_value(problem).unwrap(), serde_json::json!(word));
    }
    assert_eq!(reply::<()>(Err(Refused::Failed("The disk is full.".into())), |()| Reply::ok()).unwrap_err(), "The disk is full.");
    let prepared = prepare(PASSWORD, DATE).unwrap();
    let key = json(Ok(Reply::key(prepared.recovery_key())));
    assert_eq!(key["ok"], true);
    assert_eq!(key["key"]["groups"].as_array().unwrap().len(), 16);
    assert!(key["key"]["groups"].as_array().unwrap().iter().all(|g| g.as_str().unwrap().len() == 4));
    assert_eq!(key["key"]["date"], DATE);
    assert_eq!(key["key"]["keyId"].as_str().unwrap().len(), 19);
    let state = LockState { state: "locked", key_id: Some("F35F-A2ED-BC3B-8D60".into()), key_file: Some(KeyFileState::Missing), just_switched: None, restore_waiting: false, restore_new_password: false, copy_waiting: false };
    assert_eq!(serde_json::to_value(state).unwrap(), serde_json::json!({ "state": "locked", "keyId": "F35F-A2ED-BC3B-8D60", "keyFile": "missing" }));
    let state = LockState { state: "off", key_id: None, key_file: None, just_switched: Some(Switched::StartedAgain), restore_waiting: false, restore_new_password: false, copy_waiting: false };
    assert_eq!(serde_json::to_value(state).unwrap(), serde_json::json!({ "state": "off", "justSwitched": "started-again" }));
    let state = LockState { state: "locked", key_id: None, key_file: Some(KeyFileState::Ok), just_switched: None, restore_waiting: true, restore_new_password: false, copy_waiting: false };
    assert_eq!(serde_json::to_value(state).unwrap(), serde_json::json!({ "state": "locked", "keyFile": "ok", "restoreWaiting": true }));
    assert_eq!(serde_json::to_value(Switched::OffUndone).unwrap(), serde_json::json!("off-undone"));
}

mod fifth;
mod findings;
mod fourth;
mod rule;
mod restoring;
mod second;
mod shell;
mod sixth;
mod third;
