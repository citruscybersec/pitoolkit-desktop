//! Tests. Every database here is built with the app's own migrations from
//! `migrations/`, applied by sqlx's migrator exactly as the SQL plugin does,
//! so these tests break if a migration changes the tables the checks rely on.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::str::FromStr;

use sqlx::migrate::{MigrateDatabase, Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode};
use sqlx::{ConnectOptions, Connection, Row, Sqlite, SqliteConnection};

use super::*;

/// A throwaway folder under the system temp directory, removed on drop.
struct TempFolder(PathBuf);

impl TempFolder {
    fn new(label: &str) -> Self {
        let unique = format!("dbfiles-test-{label}-{}-{:?}", std::process::id(), std::thread::current().id());
        let path = std::env::temp_dir().join(unique);
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        TempFolder(path)
    }
    fn join(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The SQL of every file in `migrations/`, in version order.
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
    assert!(list.len() >= 10, "expected the app's migrations in {}", dir.display());
    list
}

fn schema_of(list: &[(i64, String)]) -> Schema {
    Schema::new(list.iter().map(|(v, sql)| (*v, sql.as_str())))
}

fn app_schema() -> Schema {
    schema_of(&migration_files())
}

/// A newer app: every migration, then one more.
fn newer_list() -> Vec<(i64, String)> {
    let mut list = migration_files();
    let next = list.last().unwrap().0 + 1;
    list.push((next, "CREATE TABLE later_feature (id INTEGER PRIMARY KEY);".into()));
    list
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

fn block<F: std::future::Future + Send + 'static>(f: F) -> F::Output
where
    F::Output: Send + 'static,
{
    run_sqlite(f).unwrap()
}

async fn connect(path: &Path) -> SqliteConnection {
    SqliteConnectOptions::from_str(&format!("sqlite:{}", path.display()))
        .unwrap()
        .disable_statement_logging()
        .connect()
        .await
        .unwrap()
}

/// Makes a database as the app does: created by sqlx (so in WAL mode, as the
/// plugin's database is), migrated up to `upto`, with `cases` cases and, when
/// the tables exist, one contact and one invoice.
fn build_db(path: &Path, list: &[(i64, String)], upto: i64, cases: usize) {
    let path = path.to_path_buf();
    let list: Vec<(i64, String)> = list.iter().filter(|(v, _)| *v <= upto).cloned().collect();
    block(async move {
        let url = format!("sqlite:{}", path.display());
        Sqlite::create_database(&url).await.unwrap();
        let mut conn = connect(&path).await;
        let migrations = list
            .into_iter()
            .map(|(v, sql)| Migration::new(v, "step".into(), MigrationType::ReversibleUp, sql.into(), false))
            .collect();
        Migrator::new(List(migrations)).await.unwrap().run_direct(&mut conn).await.unwrap();
        for n in 0..cases {
            sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, ?2)")
                .bind(format!("Case {n}"))
                .bind(format!("Z:\\Cases\\Case {n}"))
                .execute(&mut conn)
                .await
                .unwrap();
        }
        if upto >= 3 {
            sqlx::query("INSERT INTO contacts (name) VALUES ('Dana Whitfield')").execute(&mut conn).await.unwrap();
        }
        if upto >= 7 && cases > 0 {
            sqlx::query("INSERT INTO invoices (case_id, number, issue_date) VALUES (1, 'INV-1001', '2026-11-27')")
                .execute(&mut conn)
                .await
                .unwrap();
        }
        conn.close().await.unwrap();
    });
}

/// "Back up now": `VACUUM INTO` from the live database.
fn vacuum_into(live: &Path, dest: &Path) {
    let (live, dest) = (live.to_path_buf(), dest.to_path_buf());
    block(async move {
        let mut conn = connect(&live).await;
        sqlx::query("VACUUM INTO ?1").bind(dest.to_string_lossy().into_owned()).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
}

/// The case titles in the file at `path` on its own (any log beside it is
/// ignored), without changing it or making any file beside it.
fn case_titles(path: &Path) -> Vec<String> {
    let path = path.to_path_buf();
    block(async move {
        let mut conn = SqliteConnectOptions::new().filename(&path).read_only(true).immutable(true).connect().await.unwrap();
        let rows = sqlx::query("SELECT title FROM cases ORDER BY id").fetch_all(&mut conn).await.unwrap();
        let titles = rows.iter().map(|r| r.get::<String, _>(0)).collect();
        conn.close().await.unwrap();
        titles
    })
}

fn add_case(path: &Path, title: &str) {
    let (path, title) = (path.to_path_buf(), title.to_string());
    block(async move {
        let mut conn = connect(&path).await;
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'C:\\x')").bind(title).execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
}

/// Every file in the folder, with a hash of its bytes.
fn folder_hash(dir: &TempFolder) -> Vec<(String, u64)> {
    use std::hash::{Hash, Hasher};
    dir.names()
        .into_iter()
        .map(|n| {
            let mut hasher = std::collections::hash_map::DefaultHasher::new();
            fs::read(dir.join(&n)).unwrap_or_default().hash(&mut hasher);
            (n, hasher.finish())
        })
        .collect()
}

/// A backup of a database holding `cases` cases, at schema version `upto`.
fn make_backup(dir: &TempFolder, name: &str, upto: i64, cases: usize) -> PathBuf {
    let source = dir.join(&format!("{name}.source.db"));
    build_db(&source, &migration_files(), upto, cases);
    let backup = dir.join(name);
    vacuum_into(&source, &backup);
    fs::remove_file(&source).unwrap();
    backup
}

// ---------------------------------------------------------------------------
// Checking a backup.

#[test]
fn check_accepts_a_real_backup_and_reports_what_it_holds() {
    let data = TempFolder::new("check-ok-data");
    let elsewhere = TempFolder::new("check-ok-elsewhere");
    let backup = make_backup(&elsewhere, "pitoolkit-backup-2026-11-27-140507.db", 99, 3);
    let before = fs::read(&backup).unwrap();
    let schema = app_schema();

    let info = check_backup(&data.0, &backup, &schema, None).unwrap();
    assert_eq!(info.file_name, "pitoolkit-backup-2026-11-27-140507.db");
    assert_eq!(info.schema_version, schema.latest());
    assert_eq!(info.app_schema_version, schema.latest());
    assert_eq!((info.cases, info.contacts, info.invoices), (3, 1, 1));
    assert!(info.modified_ms > 0);
    assert_eq!(info.size, before.len() as u64);

    // The backup is untouched, nothing was left beside it, and the check copy was removed.
    assert_eq!(fs::read(&backup).unwrap(), before);
    assert_eq!(elsewhere.names(), vec!["pitoolkit-backup-2026-11-27-140507.db".to_string()]);
    assert!(data.names().is_empty(), "left behind: {:?}", data.names());
}

#[test]
fn check_accepts_an_older_backup_and_says_so() {
    let data = TempFolder::new("check-old-data");
    let elsewhere = TempFolder::new("check-old-elsewhere");
    // Test build 0.1.0 had only versions 1 and 2: no contacts or invoices.
    let backup = make_backup(&elsewhere, "old.db", 2, 2);
    let info = check_backup(&data.0, &backup, &app_schema(), None).unwrap();
    assert_eq!(info.schema_version, 2);
    assert!(info.app_schema_version > 2);
    assert_eq!((info.cases, info.contacts, info.invoices), (2, 0, 0));
}

#[test]
fn check_rejects_files_that_are_not_backups_each_with_its_own_message() {
    let data = TempFolder::new("check-bad-data");
    let elsewhere = TempFolder::new("check-bad-elsewhere");
    let schema = app_schema();

    let text = elsewhere.join("notes.db");
    fs::write(&text, "This is a text file that someone named .db\n".repeat(20)).unwrap();
    let not_sqlite = check_backup(&data.0, &text, &schema, None).unwrap_err();
    assert_eq!(not_sqlite, Problem::NotSqlite.message());

    let empty = elsewhere.join("empty.db");
    fs::write(&empty, "").unwrap();
    assert_eq!(check_backup(&data.0, &empty, &schema, None).unwrap_err(), Problem::Empty.message());

    assert_eq!(check_backup(&data.0, &elsewhere.0, &schema, None).unwrap_err(), Problem::NotAFile.message());
    assert_eq!(
        check_backup(&data.0, &elsewhere.join("gone.db"), &schema, None).unwrap_err(),
        Problem::Missing.message()
    );

    // Cut short, as a copy interrupted part-way would be.
    let whole = make_backup(&elsewhere, "whole.db", 99, 50);
    let bytes = fs::read(&whole).unwrap();
    let truncated = elsewhere.join("truncated.db");
    fs::write(&truncated, &bytes[..bytes.len() / 2]).unwrap();
    let damaged = check_backup(&data.0, &truncated, &schema, None).unwrap_err();
    assert!(damaged.starts_with("This backup is damaged or incomplete"), "{damaged}");

    // Overwrite pages in the middle: the header is fine but the content is not.
    let mut scrambled = bytes.clone();
    for b in &mut scrambled[4096..8192] {
        *b = 0x5a;
    }
    let scrambled_path = elsewhere.join("scrambled.db");
    fs::write(&scrambled_path, &scrambled).unwrap();
    let damaged = check_backup(&data.0, &scrambled_path, &schema, None).unwrap_err();
    assert!(damaged.starts_with("This backup is damaged or incomplete"), "{damaged}");

    // A SQLite database some other program made.
    let other = elsewhere.join("other.db");
    block({
        let other = other.clone();
        async move {
            let mut conn = SqliteConnectOptions::new().filename(&other).create_if_missing(true).connect().await.unwrap();
            sqlx::query("CREATE TABLE photos (id INTEGER PRIMARY KEY, name TEXT)").execute(&mut conn).await.unwrap();
            conn.close().await.unwrap();
        }
    });
    assert_eq!(check_backup(&data.0, &other, &schema, None).unwrap_err(), Problem::NotPitoolkit.message());

    // Nothing is left in the data folder after any of these.
    assert!(data.names().is_empty(), "left behind: {:?}", data.names());

    // All of the messages differ.
    let mut messages = vec![
        Problem::Missing.message(),
        Problem::NotAFile.message(),
        Problem::Empty.message(),
        Problem::NotSqlite.message(),
        Problem::Damaged("x".into()).message(),
        Problem::NotPitoolkit.message(),
        Problem::NoRecords.message(),
        Problem::Newer { found: 2, supported: 1 }.message(),
        Problem::Changed { version: 1 }.message(),
        Problem::Unfinished { version: 1 }.message(),
        Problem::Unreadable("x".into()).message(),
    ];
    let count = messages.len();
    messages.sort();
    messages.dedup();
    assert_eq!(messages.len(), count);
}

#[test]
fn check_rejects_a_backup_from_a_newer_version() {
    let data = TempFolder::new("check-newer-data");
    let elsewhere = TempFolder::new("check-newer-elsewhere");
    let source = elsewhere.join("source.db");
    build_db(&source, &newer_list(), 999, 1);
    let backup = elsewhere.join("from-newer.db");
    vacuum_into(&source, &backup);
    let error = check_backup(&data.0, &backup, &app_schema(), None).unwrap_err();
    assert_eq!(error, Problem::Newer { found: 0, supported: 0 }.message());
    assert!(error.contains("Install the latest version"));
}

#[test]
fn check_rejects_a_backup_whose_steps_were_changed_or_are_missing_tables() {
    let data = TempFolder::new("check-changed-data");
    let elsewhere = TempFolder::new("check-changed-elsewhere");
    // A build whose version 3 had different text.
    let mut altered = migration_files();
    altered[2].1.push_str("\n-- a different build\n");
    let source = elsewhere.join("altered.db");
    build_db(&source, &altered, 99, 1);
    assert_eq!(
        check_backup(&data.0, &source, &app_schema(), None).unwrap_err(),
        Problem::Changed { version: 3 }.message()
    );

    // The record says version 10, but a table it should have is gone.
    let dropped = make_backup(&elsewhere, "dropped.db", 99, 1);
    block({
        let dropped = dropped.clone();
        async move {
            let mut conn = connect(&dropped).await;
            sqlx::query("DROP TABLE evidence_files").execute(&mut conn).await.unwrap();
            conn.close().await.unwrap();
        }
    });
    assert_eq!(check_backup(&data.0, &dropped, &app_schema(), None).unwrap_err(), Problem::NotPitoolkit.message());
}

#[test]
fn check_refuses_the_live_database_and_reads_a_journal_left_beside_a_backup() {
    let data = TempFolder::new("check-live-data");
    let schema = app_schema();
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 1);
    assert!(check_backup(&data.0, &live, &schema, None).unwrap_err().contains("using now"));

    // A database whose last change is still only in its write-ahead log (a
    // program closed without tidying up). The copy must include that change,
    // and the original files must be left exactly as they were.
    let elsewhere = TempFolder::new("check-wal-elsewhere");
    let crashed = crash_copy_with_wal(&elsewhere, "crashed.db", "Only in the log");
    let main_before = fs::read(&crashed).unwrap();
    let wal_before = fs::read(check::side_file(&crashed, "-wal")).unwrap();
    assert!(!wal_before.is_empty());
    let info = check_backup(&data.0, &crashed, &schema, None).unwrap();
    assert_eq!(info.cases, 2);
    assert_eq!(fs::read(&crashed).unwrap(), main_before);
    assert_eq!(fs::read(check::side_file(&crashed, "-wal")).unwrap(), wal_before);
}

/// Makes `name` in `dir`: a database whose newest case, `title`, is only in
/// its `-wal` file, as after a crash. Returns the main file's path.
fn crash_copy_with_wal(dir: &TempFolder, name: &str, title: &str) -> PathBuf {
    crash_copy_with_wal_from(dir, name, &migration_files(), &[title.to_string()])
}

/// Like `crash_copy_with_wal`, built with `list`, with every one of `titles` only in the log.
fn crash_copy_with_wal_from(dir: &TempFolder, name: &str, list: &[(i64, String)], titles: &[String]) -> PathBuf {
    let live = dir.join(&format!("{name}.live"));
    build_db(&live, list, 999, 1);
    let target = dir.join(name);
    let (live2, target2, titles) = (live.clone(), target.clone(), titles.to_vec());
    block(async move {
        let mut conn = SqliteConnectOptions::new()
            .filename(&live2)
            .journal_mode(SqliteJournalMode::Wal)
            .pragma("wal_autocheckpoint", "0")
            .connect()
            .await
            .unwrap();
        for title in titles {
            sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'C:\\x')").bind(title).execute(&mut conn).await.unwrap();
        }
        // Copy the files while the change is still only in the log.
        fs::copy(&live2, &target2).unwrap();
        fs::copy(check::side_file(&live2, "-wal"), check::side_file(&target2, "-wal")).unwrap();
        conn.close().await.unwrap();
    });
    for suffix in ["", "-wal", "-shm"] {
        let _ = fs::remove_file(check::side_file(&live, suffix));
    }
    target
}

// ---------------------------------------------------------------------------
// The start-up status.

#[test]
fn status_for_each_state() {
    let schema = app_schema();

    let fresh = TempFolder::new("status-fresh");
    assert_eq!(database_status(&fresh.0, &schema, None), DatabaseStatus::Fresh);
    fs::write(fresh.join(DATABASE_FILE), "").unwrap();
    assert_eq!(database_status(&fresh.0, &schema, None), DatabaseStatus::Fresh);

    let current = TempFolder::new("status-current");
    build_db(&current.join(DATABASE_FILE), &migration_files(), 99, 1);
    let before = fs::read(current.join(DATABASE_FILE)).unwrap();
    assert_eq!(database_status(&current.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(fs::read(current.join(DATABASE_FILE)).unwrap(), before, "the status check changed the database");

    let older = TempFolder::new("status-older");
    build_db(&older.join(DATABASE_FILE), &migration_files(), 2, 1);
    assert_eq!(
        database_status(&older.0, &schema, None),
        DatabaseStatus::Older { version: 2, app_version: schema.latest() }
    );

    let newer = TempFolder::new("status-newer");
    build_db(&newer.join(DATABASE_FILE), &newer_list(), 999, 1);
    let before = fs::read(newer.join(DATABASE_FILE)).unwrap();
    assert_eq!(
        database_status(&newer.0, &schema, None),
        DatabaseStatus::Newer { version: schema.latest() + 1, app_version: schema.latest() }
    );
    assert_eq!(fs::read(newer.join(DATABASE_FILE)).unwrap(), before, "the status check changed a newer database");

    let changed = TempFolder::new("status-changed");
    let mut altered = migration_files();
    altered[4].1.push_str("\n-- a different build\n");
    build_db(&changed.join(DATABASE_FILE), &altered, 99, 1);
    assert_eq!(database_status(&changed.0, &schema, None), DatabaseStatus::Changed { version: 5 });

    let unreadable = TempFolder::new("status-unreadable");
    fs::write(unreadable.join(DATABASE_FILE), "not a database at all, just some text").unwrap();
    assert!(matches!(database_status(&unreadable.0, &schema, None), DatabaseStatus::Unreadable { .. }));
}

// ---------------------------------------------------------------------------
// Staging and applying a restore.

const STAMP: &str = "20261127-140507";

/// A data folder with a live database of `live_cases` cases, and a backup elsewhere with `backup_cases`.
fn restore_setup(label: &str, live_cases: usize, backup_cases: usize) -> (TempFolder, TempFolder, PathBuf) {
    let data = TempFolder::new(&format!("{label}-data"));
    let elsewhere = TempFolder::new(&format!("{label}-elsewhere"));
    build_db(&data.join(DATABASE_FILE), &migration_files(), 99, live_cases);
    let backup = make_backup(&elsewhere, "pitoolkit-backup-2026-11-20-090000.db", 99, backup_cases);
    (data, elsewhere, backup)
}

#[test]
fn staging_copies_the_backup_and_leaves_everything_else_alone() {
    let (data, _elsewhere, backup) = restore_setup("stage", 1, 4);
    let schema = app_schema();
    let backup_before = fs::read(&backup).unwrap();
    let backup_mtime = fs::metadata(&backup).unwrap().modified().unwrap();
    let live_before = fs::read(data.join(DATABASE_FILE)).unwrap();

    assert!(!restore_pending(&data.0));
    let info = stage_restore(&data.0, &backup, &schema, None).unwrap();
    assert_eq!(info.cases, 4);
    assert!(restore_pending(&data.0));
    assert_eq!(fs::read(data.join(STAGED_FILE)).unwrap(), backup_before);
    assert_eq!(fs::read(data.join(DATABASE_FILE)).unwrap(), live_before);
    assert_eq!(fs::read(&backup).unwrap(), backup_before);
    assert_eq!(fs::metadata(&backup).unwrap().modified().unwrap(), backup_mtime);
    assert_eq!(data.names(), vec![STAGED_FILE.to_string(), STAGED_INFO.to_string(), DATABASE_FILE.to_string()]);

    // A bad file is refused and a restore already waiting is kept.
    let text = data.join("../not-a-backup.txt");
    fs::write(&text, "hello").unwrap();
    assert!(stage_restore(&data.0, &text, &schema, None).is_err());
    assert!(restore_pending(&data.0));
    let _ = fs::remove_file(&text);

    cancel_pending_restore(&data.0).unwrap();
    assert!(!restore_pending(&data.0));
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
    assert_eq!(fs::read(&backup).unwrap(), backup_before);
}

#[test]
fn applying_puts_the_backup_in_place_and_keeps_the_previous_records() {
    let (data, _elsewhere, backup) = restore_setup("apply", 2, 5);
    let schema = app_schema();
    add_case(&data.join(DATABASE_FILE), "Added after the backup");
    stage_restore(&data.0, &backup, &schema, None).unwrap();

    let outcome = apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    let kept = format!("{KEPT_PREFIX}{STAMP}.db");
    assert_eq!(
        outcome,
        RestoreOutcome::Applied {
            backup: backup.to_string_lossy().into_owned(),
            kept_as: Some(kept.clone()),
            folder: data.0.to_string_lossy().into_owned(),
        }
    );
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 5);
    let kept_titles = case_titles(&data.join(&kept));
    assert_eq!(kept_titles.len(), 3);
    assert_eq!(kept_titles[2], "Added after the backup");
    assert!(!restore_pending(&data.0));
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    // Nothing more happens at the next start.
    assert_eq!(apply_pending_restore(&data.0, &schema, STAMP, None), None);
    assert!(data.join(&kept).exists());
}

#[test]
fn applying_folds_the_log_in_so_the_kept_file_stands_alone() {
    let data = TempFolder::new("apply-wal-data");
    let elsewhere = TempFolder::new("apply-wal-elsewhere");
    let schema = app_schema();
    // The live database's newest case is only in its -wal file.
    let crashed = crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    assert_eq!(crashed, data.join(DATABASE_FILE));
    fs::write(check::side_file(&crashed, "-shm"), vec![0u8; 32768]).unwrap();
    let backup = make_backup(&elsewhere, "b.db", 99, 1);
    stage_restore(&data.0, &backup, &schema, None).unwrap();

    let outcome = apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    let kept_name = format!("{KEPT_PREFIX}{STAMP}.db");
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept_name), "{outcome:?}");
    // Two files, each standing alone: no side file was moved or left behind.
    assert_eq!(data.names(), vec![kept_name.clone(), DATABASE_FILE.to_string()]);
    // The kept file copied on its own, as a person would copy it, still has the change that was only in the log.
    let alone = TempFolder::new("apply-wal-alone");
    fs::copy(data.join(&kept_name), alone.join("copy.db")).unwrap();
    assert_eq!(case_titles(&alone.join("copy.db")), vec!["Case 0".to_string(), "Only in the log".to_string()]);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 1);
}

#[test]
fn applying_stops_before_changing_anything_if_the_log_cannot_be_folded_in() {
    let (data, _elsewhere, backup) = restore_setup("apply-nofold", 2, 7);
    let schema = app_schema();
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    // A log beside records that SQLite cannot open at all (here, because
    // something odd has taken the records file's name), so it cannot be folded in.
    let live = data.join(DATABASE_FILE);
    fs::remove_file(&live).unwrap();
    fs::create_dir(&live).unwrap();
    fs::write(check::side_file(&live, "-wal"), vec![0x5a_u8; 5000]).unwrap();
    let before = folder_hash(&data);
    let Some(RestoreOutcome::Failed { message, .. }) = apply_pending_restore(&data.0, &schema, STAMP, None) else { panic!() };
    assert!(message.contains("could not finish saving the records you have now into one file"), "{message}");
    // SQLite may have written into the file before failing, so the message never says nothing was changed.
    assert!(!message.contains("Nothing was changed") && message.contains("has not been moved"), "{message}");
    assert_eq!(folder_hash(&data), before);
    assert!(restore_pending(&data.0));
}

#[test]
fn applying_into_a_folder_with_no_database_keeps_nothing() {
    let data = TempFolder::new("apply-empty-data");
    let elsewhere = TempFolder::new("apply-empty-elsewhere");
    let schema = app_schema();
    let backup = make_backup(&elsewhere, "b.db", 2, 3);
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    assert!(matches!(outcome, RestoreOutcome::Applied { kept_as: None, .. }));
    // An older backup is restored as it is; the app brings it up to date when it opens it.
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Older { version: 2, app_version: schema.latest() });
}

/// Every move `apply` makes, in order: the live database aside, the staged
/// copy in, and (after a failure) the live database back.
#[test]
fn a_failure_at_any_step_leaves_the_original_database_intact_and_readable() {
    let schema = app_schema();
    for fail_at in 0..2 {
        let (data, _elsewhere, backup) = restore_setup(&format!("fail-{fail_at}"), 2, 7);
        let live = data.join(DATABASE_FILE);
        stage_restore(&data.0, &backup, &schema, None).unwrap();
        let before = data.names();

        let mut calls = 0;
        let outcome = apply_with(&data.0, &schema, STAMP, None, &mut |from, to| {
            let n = calls;
            calls += 1;
            if n == fail_at {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "in use by another program"));
            }
            move_new(from, to)
        });
        let Some(RestoreOutcome::Failed { message, .. }) = outcome else { panic!("step {fail_at}: {outcome:?}") };
        assert!(message.contains("Nothing was changed"), "step {fail_at}: {message}");
        assert!(message.contains("in use by another program"), "step {fail_at}: {message}");
        assert_eq!(data.names(), before, "step {fail_at}");
        assert_eq!(case_titles(&live).len(), 2, "step {fail_at}");
        assert!(restore_pending(&data.0), "step {fail_at}: the staged copy must be kept");
        assert_eq!(unfinished_restore(&data.0), None, "step {fail_at}");
    }
}

#[test]
fn a_failure_after_the_log_was_written_into_the_records_never_says_nothing_was_changed() {
    let data = TempFolder::new("apply-wal-fail");
    let elsewhere = TempFolder::new("apply-wal-fail-elsewhere");
    let schema = app_schema();
    let crashed = crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    let backup = make_backup(&elsewhere, "b.db", 99, 1);
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    // Step 2 folds the log into the file; then moving the records aside fails.
    let outcome = apply_with(&data.0, &schema, STAMP, None, &mut |_, _| {
        Err(io::Error::new(io::ErrorKind::PermissionDenied, "in use by another program"))
    });
    let Some(RestoreOutcome::Failed { message, .. }) = outcome else { panic!("{outcome:?}") };
    assert!(!message.contains("Nothing was changed"), "{message}");
    assert!(message.contains("with the changes from their log written into the file"), "{message}");
    assert_eq!(case_titles(&crashed), vec!["Case 0".to_string(), "Only in the log".to_string()]);
    assert!(restore_pending(&data.0));
}

#[test]
fn a_failure_that_cannot_be_undone_says_where_everything_is_and_the_next_start_finishes() {
    let schema = app_schema();
    let (data, _elsewhere, backup) = restore_setup("stuck", 2, 7);
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    let kept = format!("{KEPT_PREFIX}{STAMP}.db");
    let mut calls = 0;
    // The first move works, then every move fails, including the undo.
    let outcome = apply_with(&data.0, &schema, STAMP, None, &mut |from, to| {
        calls += 1;
        if calls == 1 { move_new(from, to) } else { Err(io::Error::new(io::ErrorKind::PermissionDenied, "locked")) }
    });
    let Some(RestoreOutcome::Failed { message, .. }) = outcome else { panic!("{outcome:?}") };
    assert!(message.contains(&format!("\"{DATABASE_FILE}\" is now named \"{kept}\"")), "{message}");
    assert!(message.contains("Nothing has been deleted"));
    assert_eq!(case_titles(&data.join(&kept)).len(), 2);
    assert!(restore_pending(&data.0));
    // The app must not open onto an empty database: the start-up screen offers both ways out.
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Fresh);
    assert_eq!(unfinished_restore(&data.0), Some(UnfinishedRestore { kept: Some(kept.clone()), can_finish: true }));
    assert!(cancel_pending_restore(&data.0).is_err(), "cancelling now would leave no records in place");
    assert!(restore_pending(&data.0));

    // The retry carries on from where it stopped: nothing is moved apart or renamed again.
    let outcome = apply_pending_restore(&data.0, &schema, "20261127-150000", None).unwrap();
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept), "{outcome:?}");
    assert_eq!(data.names(), vec![kept.clone(), DATABASE_FILE.to_string()]);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 7);
    assert_eq!(case_titles(&data.join(&kept)).len(), 2);
}

#[test]
fn a_damaged_staged_copy_changes_nothing() {
    let schema = app_schema();
    let (data, _elsewhere, backup) = restore_setup("damaged-staged", 2, 7);
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    let staged = data.join(STAGED_FILE);
    let bytes = fs::read(&staged).unwrap();
    fs::write(&staged, &bytes[..bytes.len() / 3]).unwrap();
    let before = data.names();
    let Some(RestoreOutcome::Failed { message, .. }) = apply_pending_restore(&data.0, &schema, STAMP, None) else { panic!() };
    assert!(message.contains("nothing was changed"), "{message}");
    assert_eq!(data.names(), before);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 2);
    assert!(restore_pending(&data.0));
}

#[test]
fn kept_names_never_collide_and_nothing_is_overwritten() {
    let schema = app_schema();
    let data = TempFolder::new("names");
    assert_eq!(kept_name(&data.0, STAMP), format!("{KEPT_PREFIX}{STAMP}.db"));
    fs::write(data.join(&format!("{KEPT_PREFIX}{STAMP}.db")), "x").unwrap();
    assert_eq!(kept_name(&data.0, STAMP), format!("{KEPT_PREFIX}{STAMP}-2.db"));
    // A side file alone is enough to make a name taken.
    fs::write(data.join(&format!("{KEPT_PREFIX}{STAMP}-2.db-wal")), "x").unwrap();
    assert_eq!(kept_name(&data.0, STAMP), format!("{KEPT_PREFIX}{STAMP}-3.db"));

    let a = data.join("a");
    let b = data.join("b");
    fs::write(&a, "a").unwrap();
    fs::write(&b, "b").unwrap();
    assert_eq!(move_new(&a, &b).unwrap_err().kind(), io::ErrorKind::AlreadyExists);
    assert_eq!(fs::read_to_string(&b).unwrap(), "b");
    assert_eq!(fs::read_to_string(&a).unwrap(), "a");

    // Two restores in the same second keep both earlier databases.
    let (data, _elsewhere, backup) = restore_setup("twice", 1, 2);
    for _ in 0..2 {
        stage_restore(&data.0, &backup, &schema, None).unwrap();
        assert!(matches!(apply_pending_restore(&data.0, &schema, STAMP, None), Some(RestoreOutcome::Applied { .. })));
    }
    let kept: Vec<String> = list_kept(&data.0).unwrap().into_iter().map(|k| k.file_name).collect();
    assert_eq!(kept, vec![format!("{KEPT_PREFIX}{STAMP}-2.db"), format!("{KEPT_PREFIX}{STAMP}.db")]);
    assert_eq!(case_titles(&data.join(&format!("{KEPT_PREFIX}{STAMP}.db"))).len(), 1);
    assert_eq!(case_titles(&data.join(&format!("{KEPT_PREFIX}{STAMP}-2.db"))).len(), 2);
}

#[test]
fn a_kept_database_can_itself_be_restored() {
    let schema = app_schema();
    let (data, _elsewhere, backup) = restore_setup("undo", 3, 1);
    stage_restore(&data.0, &backup, &schema, None).unwrap();
    apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    let kept = list_kept(&data.0).unwrap();
    assert_eq!(kept.len(), 1);
    let kept_path = PathBuf::from(&kept[0].path);
    let kept_bytes = fs::read(&kept_path).unwrap();
    let info = stage_restore(&data.0, &kept_path, &schema, None).unwrap();
    assert_eq!(info.cases, 3);
    apply_pending_restore(&data.0, &schema, "20261127-150000", None).unwrap();
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 3);
    // The kept file is still there, unchanged, and the one-case database was kept too.
    assert_eq!(fs::read(&kept_path).unwrap(), kept_bytes);
    assert_eq!(list_kept(&data.0).unwrap().len(), 2);
}

#[test]
fn listing_kept_files_finds_only_kept_databases_newest_first() {
    let data = TempFolder::new("list");
    for name in [
        "pitoolkit-before-restore-20261101-080000.db",
        "pitoolkit-before-restore-20261127-140507.db",
        "pitoolkit-before-restore-20261127-140507-2.db",
        "pitoolkit-before-restore-20261127-140507.db-wal",
        "pitoolkit-before-restore-2026.db",
        "pitoolkit.db",
        "pitoolkit-restore-staged.db",
        "notes.txt",
    ] {
        fs::write(data.join(name), "x").unwrap();
    }
    fs::create_dir(data.join("pitoolkit-before-restore-20261201-000000.db")).unwrap();
    let names: Vec<String> = list_kept(&data.0).unwrap().into_iter().map(|k| k.file_name).collect();
    assert_eq!(
        names,
        vec![
            "pitoolkit-before-restore-20261127-140507-2.db",
            "pitoolkit-before-restore-20261127-140507.db",
            "pitoolkit-before-restore-20261101-080000.db",
        ]
    );
    assert!(list_kept(&data.join("missing")).unwrap().is_empty());
    assert!(!is_kept_name("pitoolkit-before-restore-20261127-140507-.db"));
    assert!(!is_kept_name("pitoolkit-before-restore-20261127-1405.db"));
    assert!(!is_kept_name("pitoolkit-before-restore-2026112a-140507.db"));
}

#[test]
fn kept_files_say_why_they_were_kept_and_whether_a_key_file_is_beside_them() {
    let data = TempFolder::new("list-kinds");
    for name in [
        "pitoolkit-before-restore-20261101-080000.db",
        "pitoolkit-before-encryption-20261102-080000.db",
        "pitoolkit-locked-20261103-080000.db",
        "pitoolkit-locked-20261103-080000.db.key",
        "pitoolkit-locked-20261103-080000.db-wal",
        "pitoolkit-locked-2026.db",
    ] {
        fs::write(data.join(name), "x").unwrap();
    }
    let kept: Vec<(String, KeptKind, bool)> =
        list_kept(&data.0).unwrap().into_iter().map(|k| (k.file_name, k.kind, k.has_key_file)).collect();
    assert_eq!(
        kept,
        vec![
            ("pitoolkit-locked-20261103-080000.db".to_string(), KeptKind::SetAside, true),
            ("pitoolkit-before-encryption-20261102-080000.db".to_string(), KeptKind::BeforeProtection, false),
            ("pitoolkit-before-restore-20261101-080000.db".to_string(), KeptKind::BeforeRestore, false),
        ]
    );
    // A new kept name is free with its key file's name too.
    fs::remove_file(data.join("pitoolkit-locked-20261103-080000.db")).unwrap();
    assert_eq!(kept_name_with(&data.0, SET_ASIDE_PREFIX, "20261103-080000"), "pitoolkit-locked-20261103-080000-2.db");
}

// ---------------------------------------------------------------------------
// Copying the database to a folder.

#[test]
fn copy_to_folder_writes_a_checked_copy_and_never_overwrites() {
    let schema = app_schema();
    let data = TempFolder::new("copy-data");
    let folder = TempFolder::new("copy-folder");
    build_db(&data.join(DATABASE_FILE), &migration_files(), 2, 3);
    let live_before = fs::read(data.join(DATABASE_FILE)).unwrap();

    let name = "pitoolkit-backup-2026-11-27-140507.db";
    let saved = copy_database_to_folder(&data.0, &folder.0, name, &schema, None).unwrap();
    assert_eq!(saved.file_name, name);
    assert_eq!(PathBuf::from(&saved.path), folder.join(name));
    assert_eq!(folder.names(), vec![name.to_string()]);
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
    assert_eq!(fs::read(data.join(DATABASE_FILE)).unwrap(), live_before);
    // The copy is a usable backup.
    let empty = TempFolder::new("copy-check");
    assert_eq!(check_backup(&empty.0, &folder.join(name), &schema, None).unwrap().cases, 3);

    // The same name again: refused, and the first copy is left as it was.
    let first = fs::read(folder.join(name)).unwrap();
    add_case(&data.join(DATABASE_FILE), "Another");
    let error = copy_database_to_folder(&data.0, &folder.0, name, &schema, None).unwrap_err();
    assert!(error.contains("already in that folder"), "{error}");
    assert_eq!(fs::read(folder.join(name)).unwrap(), first);

    let error = copy_database_to_folder(&data.0, &folder.join("offline"), "x.db", &schema, None).unwrap_err();
    assert!(error.contains("cannot be reached"), "{error}");
    let nothing = TempFolder::new("copy-nothing");
    assert!(copy_database_to_folder(&nothing.0, &folder.0, "y.db", &schema, None).unwrap_err().contains("nothing to back up"));
}

#[test]
fn copy_to_folder_includes_changes_still_in_the_log() {
    let schema = app_schema();
    let data = TempFolder::new("copy-wal-data");
    let folder = TempFolder::new("copy-wal-folder");
    let live = crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    let wal_before = fs::read(check::side_file(&live, "-wal")).unwrap();
    let saved = copy_database_to_folder(&data.0, &folder.0, "b.db", &schema, None).unwrap();
    assert_eq!(folder.names(), vec!["b.db".to_string()]);
    // The copy stands alone, like one made by "Back up now": no log is needed
    // beside it, so opening it read-only adds no files.
    let header = fs::read(&saved.path).unwrap();
    assert_eq!((header[18], header[19]), (1, 1));
    assert_eq!(case_titles(Path::new(&saved.path)).last().unwrap(), "Only in the log");
    assert_eq!(folder.names(), vec!["b.db".to_string()]);
    // The live database's log is left alone.
    assert_eq!(fs::read(check::side_file(&live, "-wal")).unwrap(), wal_before);
}

#[test]
fn local_time_is_formatted() {
    let stamp = local_time("%Y%m%d-%H%M%S").unwrap();
    assert_eq!(stamp.len(), 15);
    assert!(is_kept_name(&format!("{KEPT_PREFIX}{stamp}.db")));
}

#[test]
fn the_staged_info_names_the_chosen_backup() {
    let (data, _elsewhere, backup) = restore_setup("info", 1, 1);
    stage_restore(&data.0, &backup, &app_schema(), None).unwrap();
    fs::remove_file(data.join(STAGED_INFO)).unwrap();
    let Some(RestoreOutcome::Applied { backup: named, .. }) = apply_pending_restore(&data.0, &app_schema(), STAMP, None) else {
        panic!()
    };
    assert_eq!(named, "the backup you chose");
}

#[test]
fn outcomes_and_statuses_serialize_for_the_screens() {
    let applied = RestoreOutcome::Applied { backup: "b".into(), kept_as: Some("k".into()), folder: "f".into() };
    assert_eq!(
        serde_json::to_value(&applied).unwrap(),
        serde_json::json!({ "outcome": "applied", "backup": "b", "keptAs": "k", "folder": "f" })
    );
    assert_eq!(
        serde_json::to_value(DatabaseStatus::Older { version: 2, app_version: 10 }).unwrap(),
        serde_json::json!({ "state": "older", "version": 2, "appVersion": 10 })
    );
    assert_eq!(serde_json::to_value(DatabaseStatus::Fresh).unwrap(), serde_json::json!({ "state": "fresh" }));
}

// ---------------------------------------------------------------------------
// The start-up check on states SQLite itself can recover from.

/// The app's live database after a restore (so in rollback-journal mode),
/// killed part-way through a write: `committed` cases are committed, and a
/// write of many more was cut off, leaving a hot `-journal`.
fn hot_journal_state(dir: &TempFolder, committed: usize) -> PathBuf {
    let source = dir.join("hot.source.db");
    build_db(&source, &migration_files(), 99, committed);
    let target = dir.join(DATABASE_FILE);
    let (source2, target2) = (source.clone(), target.clone());
    block(async move {
        let mut conn = connect(&source2).await;
        sqlx::query("PRAGMA journal_mode = DELETE").execute(&mut conn).await.unwrap();
        // A tiny cache, so the cut-off write has already reached the main file.
        sqlx::query("PRAGMA cache_size = 2").execute(&mut conn).await.unwrap();
        sqlx::query("BEGIN").execute(&mut conn).await.unwrap();
        for n in 0..400 {
            sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'C:\\x')")
                .bind(format!("Never committed {n} {}", "z".repeat(500)))
                .execute(&mut conn)
                .await
                .unwrap();
        }
        // The files as a crash at this moment would leave them.
        fs::copy(&source2, &target2).unwrap();
        fs::copy(check::side_file(&source2, "-journal"), check::side_file(&target2, "-journal")).unwrap();
        sqlx::query("ROLLBACK").execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    for suffix in ["", "-journal", "-wal", "-shm"] {
        let _ = fs::remove_file(check::side_file(&source, suffix));
    }
    assert!(fs::metadata(check::side_file(&target, "-journal")).unwrap().len() > 0);
    target
}

/// The live database with 300 cases only in its log, then a checkpoint cut
/// off just after it wrote page 1: the header now gives a page count larger
/// than the main file, and the log still holds everything.
fn cut_checkpoint_state(dir: &TempFolder) -> PathBuf {
    let titles: Vec<String> = (0..300).map(|n| format!("Logged {n} {}", "y".repeat(800))).collect();
    let live = crash_copy_with_wal_from(dir, DATABASE_FILE, &migration_files(), &titles);
    // Page 1 as a finished checkpoint writes it, worked out on a copy.
    let scratch = TempFolder::new(&format!("cut-scratch-{}", dir.0.file_name().unwrap().to_string_lossy()));
    let copy = scratch.join("x.db");
    fs::copy(&live, &copy).unwrap();
    fs::copy(check::side_file(&live, "-wal"), check::side_file(&copy, "-wal")).unwrap();
    let copy2 = copy.clone();
    block(async move {
        let mut conn = connect(&copy2).await;
        sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").fetch_all(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    let finished = fs::read(&copy).unwrap();
    let page = usize::from(u16::from_be_bytes([finished[16], finished[17]]));
    let mut main = fs::read(&live).unwrap();
    main[..page].copy_from_slice(&finished[..page]);
    fs::write(&live, &main).unwrap();
    let pages = u32::from_be_bytes([main[28], main[29], main[30], main[31]]) as usize;
    assert!(main.len() < pages * page, "the state needs a header that promises more than the file holds");
    live
}

#[test]
fn status_lets_sqlite_undo_a_write_cut_off_after_a_restore() {
    let schema = app_schema();
    let data = TempFolder::new("status-hot-journal");
    let live = hot_journal_state(&data, 3);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    // Every committed case is there and the cut-off write is gone, in the main file on its own.
    assert_eq!(case_titles(&live), vec!["Case 0".to_string(), "Case 1".to_string(), "Case 2".to_string()]);
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
}

#[test]
fn status_keeps_committed_changes_still_in_the_log() {
    let schema = app_schema();
    let data = TempFolder::new("status-wal");
    let live = crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    // The change is now in the main file itself, and nothing is left beside it.
    assert_eq!(case_titles(&live), vec!["Case 0".to_string(), "Only in the log".to_string()]);
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
}

#[test]
fn status_trusts_sqlite_over_the_header_after_a_checkpoint_was_cut_off() {
    let schema = app_schema();
    let data = TempFolder::new("status-cut");
    let live = cut_checkpoint_state(&data);

    // "Back up first…" on this state: the copy has every case.
    let folder = TempFolder::new("status-cut-backup");
    let saved = copy_database_to_folder(&data.0, &folder.0, "b.db", &schema, None).unwrap();
    assert_eq!(case_titles(Path::new(&saved.path)).len(), 301);
    // A backup the PI picks in this state, with its log beside it, is read
    // through a copy and accepted, and its files are left exactly as they were.
    let picked = TempFolder::new("status-cut-picked");
    fs::copy(&live, picked.join("pick.db")).unwrap();
    fs::copy(check::side_file(&live, "-wal"), picked.join("pick.db-wal")).unwrap();
    let picked_before = folder_hash(&picked);
    let elsewhere = TempFolder::new("status-cut-check");
    assert_eq!(check_backup(&elsewhere.0, &picked.join("pick.db"), &schema, None).unwrap().cases, 301);
    assert_eq!(folder_hash(&picked), picked_before);

    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    let titles = case_titles(&live);
    assert_eq!(titles.len(), 301, "no committed case may be lost");
    assert!(titles[300].starts_with("Logged 299 "));
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
}

#[test]
fn status_on_a_clean_database_changes_nothing_and_adds_no_files() {
    let schema = app_schema();
    let data = TempFolder::new("status-clean");
    build_db(&data.join(DATABASE_FILE), &migration_files(), 99, 2);
    let before = folder_hash(&data);
    assert_eq!(before.len(), 1);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(folder_hash(&data), before);

    // Empty side files an earlier version of the check left behind are tidied away.
    fs::write(data.join("pitoolkit.db-wal"), "").unwrap();
    fs::write(data.join("pitoolkit.db-shm"), vec![0u8; 32768]).unwrap();
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(folder_hash(&data), before);
}

#[test]
fn status_leaves_a_database_from_a_newer_version_exactly_as_found() {
    let schema = app_schema();
    let expect = DatabaseStatus::Newer { version: schema.latest() + 1, app_version: schema.latest() };

    // Closed cleanly.
    let clean = TempFolder::new("newer-clean");
    build_db(&clean.join(DATABASE_FILE), &newer_list(), 999, 1);
    let before = folder_hash(&clean);
    assert_eq!(database_status(&clean.0, &schema, None), expect);
    assert_eq!(folder_hash(&clean), before, "nothing changed and no file added");

    // Closed part-way, with the newer version's last change still in its log and the log's index beside it.
    let crashed = TempFolder::new("newer-crashed");
    let live = crash_copy_with_wal_from(&crashed, DATABASE_FILE, &newer_list(), &["Newer, only in the log".to_string()]);
    fs::write(check::side_file(&live, "-shm"), vec![7u8; 32768]).unwrap();
    let before = folder_hash(&crashed);
    assert_eq!(before.len(), 3);
    assert_eq!(database_status(&crashed.0, &schema, None), expect);
    assert_eq!(folder_hash(&crashed), before, "nothing changed and no file added");

    // The newer version's schema step only in the log: still found, still untouched.
    let step_in_log = TempFolder::new("newer-step-in-log");
    let live = step_in_log.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 1);
    let live2 = live.clone();
    let copy_to = step_in_log.join("snapshot");
    let copy2 = copy_to.clone();
    block(async move {
        let mut conn = SqliteConnectOptions::new()
            .filename(&live2)
            .journal_mode(SqliteJournalMode::Wal)
            .pragma("wal_autocheckpoint", "0")
            .connect()
            .await
            .unwrap();
        let list = newer_list();
        let (version, sql) = list.last().unwrap().clone();
        let step = Migration::new(version, "later".into(), MigrationType::ReversibleUp, sql.into(), false);
        Migrator::new(List(vec![step])).await.unwrap().set_ignore_missing(true).run_direct(&mut conn).await.unwrap();
        fs::create_dir(&copy2).unwrap();
        fs::copy(&live2, copy2.join(DATABASE_FILE)).unwrap();
        fs::copy(check::side_file(&live2, "-wal"), copy2.join("pitoolkit.db-wal")).unwrap();
        conn.close().await.unwrap();
    });
    let snapshot = TempFolder(copy_to);
    let before = folder_hash(&snapshot);
    assert_eq!(database_status(&snapshot.0, &schema, None), expect);
    assert_eq!(folder_hash(&snapshot), before);
}

#[test]
fn status_while_the_app_has_the_database_open_changes_nothing() {
    let schema = app_schema();
    let data = TempFolder::new("status-while-open");
    crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    let before = folder_hash(&data);
    assert_eq!(database_status_while_open(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(folder_hash(&data), before);
    let hot = TempFolder::new("status-while-open-hot");
    hot_journal_state(&hot, 3);
    let before = folder_hash(&hot);
    assert_eq!(database_status_while_open(&hot.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(folder_hash(&hot), before);
}

#[test]
fn status_still_reports_a_cut_short_database_with_no_log_as_damaged() {
    let schema = app_schema();
    let data = TempFolder::new("status-truncated");
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 50);
    let bytes = fs::read(&live).unwrap();
    fs::write(&live, &bytes[..bytes.len() / 2]).unwrap();
    let DatabaseStatus::Unreadable { message } = database_status(&data.0, &schema, None) else { panic!() };
    assert!(message.starts_with("The records file is damaged"), "{message}");
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
}

// ---------------------------------------------------------------------------
// A restore stopped at each step (see the table on `apply_pending_restore`).

const NOTE: &str = "pitoolkit-restore-moving.txt";

/// A data folder with a live database of 2 cases and a staged restore of 7.
fn staged_setup(label: &str) -> (TempFolder, TempFolder) {
    let (data, elsewhere, backup) = restore_setup(label, 2, 7);
    stage_restore(&data.0, &backup, &app_schema(), None).unwrap();
    (data, elsewhere)
}

fn kept_here() -> String {
    format!("{KEPT_PREFIX}{STAMP}.db")
}

#[test]
fn stopped_during_step_2_the_next_start_finishes_the_log_and_keeps_one_whole_file() {
    let schema = app_schema();
    let data = TempFolder::new("stop2-data");
    let elsewhere = TempFolder::new("stop2-elsewhere");
    // A checkpoint cut off part-way is what a stop in the middle of step 2 leaves.
    cut_checkpoint_state(&data);
    stage_restore(&data.0, &make_backup(&elsewhere, "b.db", 99, 1), &schema, None).unwrap();
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept_here()), "{outcome:?}");
    assert_eq!(data.names(), vec![kept_here(), DATABASE_FILE.to_string()]);
    assert_eq!(case_titles(&data.join(&kept_here())).len(), 301);
}

#[test]
fn stopped_after_step_3_the_out_of_date_note_is_replaced() {
    let schema = app_schema();
    let (data, _elsewhere) = staged_setup("stop3");
    // A note from a start that stopped before moving anything, naming an older kept file that is there.
    let older = "pitoolkit-before-restore-20261101-080000.db";
    fs::write(data.join(older), "an earlier kept file").unwrap();
    fs::write(data.join(NOTE), format!("{older}\n")).unwrap();
    assert_eq!(unfinished_restore(&data.0), None, "the records are in place");
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, None).unwrap();
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept_here()), "{outcome:?}");
    assert_eq!(fs::read_to_string(data.join(older)).unwrap(), "an earlier kept file");
    assert_eq!(case_titles(&data.join(&kept_here())).len(), 2);
    assert_eq!(data.names(), vec![older.to_string(), kept_here(), DATABASE_FILE.to_string()]);
}

/// The state a stop just after step 4 leaves.
fn after_step_4(label: &str) -> (TempFolder, TempFolder) {
    let (data, elsewhere) = staged_setup(label);
    fs::write(data.join(NOTE), format!("{}\n", kept_here())).unwrap();
    fs::rename(data.join(DATABASE_FILE), data.join(&kept_here())).unwrap();
    (data, elsewhere)
}

#[test]
fn stopped_after_step_4_the_app_does_not_open_and_the_next_start_finishes() {
    let schema = app_schema();
    let (data, _elsewhere) = after_step_4("stop4");
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Fresh);
    assert_eq!(unfinished_restore(&data.0), Some(UnfinishedRestore { kept: Some(kept_here()), can_finish: true }));
    assert!(cancel_pending_restore(&data.0).is_err());
    assert!(restore_pending(&data.0));

    let outcome = apply_pending_restore(&data.0, &schema, "20261127-150000", None).unwrap();
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept_here()), "{outcome:?}");
    assert_eq!(data.names(), vec![kept_here(), DATABASE_FILE.to_string()]);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 7);
    assert_eq!(case_titles(&data.join(&kept_here())).len(), 2);
    assert_eq!(unfinished_restore(&data.0), None);
}

#[test]
fn stopped_after_step_5_empty_leftovers_are_cleared_and_a_stray_log_is_never_applied() {
    let schema = app_schema();
    let (data, _elsewhere) = after_step_4("stop5");
    fs::write(data.join("pitoolkit.db-shm"), vec![0u8; 32768]).unwrap();
    fs::write(data.join("pitoolkit.db-wal"), "").unwrap();
    assert!(matches!(apply_pending_restore(&data.0, &schema, STAMP, None), Some(RestoreOutcome::Applied { .. })));
    assert_eq!(data.names(), vec![kept_here(), DATABASE_FILE.to_string()]);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 7);

    // A log with something in it under the records' name belongs to no file
    // that is there: it must not be applied to the restored records, and it
    // is not moved or renamed.
    let (data, _elsewhere) = after_step_4("stop5-stray");
    fs::write(data.join("pitoolkit.db-wal"), vec![1u8; 5000]).unwrap();
    let before = folder_hash(&data);
    let Some(RestoreOutcome::Failed { message, .. }) = apply_pending_restore(&data.0, &schema, STAMP, None) else { panic!() };
    assert!(message.contains("\"pitoolkit.db-wal\""), "{message}");
    assert!(message.contains("Nothing has been deleted"), "{message}");
    assert_eq!(folder_hash(&data), before);
    assert_eq!(unfinished_restore(&data.0), Some(UnfinishedRestore { kept: Some(kept_here()), can_finish: true }));
}

#[test]
fn stopped_after_step_6_the_next_start_reports_the_restore_once() {
    let schema = app_schema();
    let (data, _elsewhere) = after_step_4("stop6");
    fs::rename(data.join(STAGED_FILE), data.join(DATABASE_FILE)).unwrap();
    let Some(RestoreOutcome::Applied { backup, kept_as, .. }) = apply_pending_restore(&data.0, &schema, STAMP, None) else { panic!() };
    assert!(backup.ends_with("pitoolkit-backup-2026-11-20-090000.db"), "{backup}");
    assert_eq!(kept_as, Some(kept_here()));
    assert_eq!(data.names(), vec![kept_here(), DATABASE_FILE.to_string()]);
    // Step 7 done: nothing more at the start after.
    assert_eq!(apply_pending_restore(&data.0, &schema, STAMP, None), None);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
}

#[test]
fn an_earlier_versions_half_finished_restore_is_not_moved_further_apart() {
    // What the earlier version left when it stopped between moving the main
    // file and its log: the kept main file, the log still under the live name.
    let schema = app_schema();
    let data = TempFolder::new("old-split-data");
    let elsewhere = TempFolder::new("old-split-elsewhere");
    crash_copy_with_wal(&data, DATABASE_FILE, "Only in the log");
    stage_restore(&data.0, &make_backup(&elsewhere, "b.db", 99, 1), &schema, None).unwrap();
    fs::rename(data.join(DATABASE_FILE), data.join(&kept_here())).unwrap();
    let before = folder_hash(&data);
    let Some(RestoreOutcome::Failed { message, .. }) = apply_pending_restore(&data.0, &schema, STAMP, None) else { panic!() };
    assert!(message.contains("\"pitoolkit.db-wal\""), "{message}");
    // Nothing renamed: no "-2.db-wal" without its database.
    assert_eq!(folder_hash(&data), before);
    assert!(data.names().iter().all(|n| !n.contains("-2.db")));
}

#[test]
fn putting_the_previous_records_back_ends_with_them_in_place() {
    let schema = app_schema();
    let (data, _elsewhere) = after_step_4("put-back");
    assert_eq!(put_back_previous(&data.0).unwrap(), kept_here());
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 2);
    assert!(!restore_pending(&data.0));
    assert_eq!(unfinished_restore(&data.0), None);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    assert!(put_back_previous(&data.0).is_err(), "nothing to put back now");

    // Stopped part-way through putting back (the restore given up, the file
    // not yet moved): the next start offers only to put them back.
    let (data, _elsewhere) = after_step_4("put-back-stopped");
    fs::remove_file(data.join(STAGED_FILE)).unwrap();
    assert_eq!(unfinished_restore(&data.0), Some(UnfinishedRestore { kept: Some(kept_here()), can_finish: false }));
    assert_eq!(apply_pending_restore(&data.0, &schema, STAMP, None), None);
    assert_eq!(put_back_previous(&data.0).unwrap(), kept_here());
    assert_eq!(case_titles(&data.join(DATABASE_FILE)).len(), 2);

    // With the records in place there is nothing unfinished, and nothing to put back.
    let (data, _elsewhere) = staged_setup("put-back-not-needed");
    assert_eq!(unfinished_restore(&data.0), None);
    assert!(put_back_previous(&data.0).is_err());
    assert!(restore_pending(&data.0));
}

#[test]
fn a_waiting_restore_names_its_backup() {
    let (data, _elsewhere) = staged_setup("pending-name");
    assert!(pending_restore_backup(&data.0).unwrap().ends_with("pitoolkit-backup-2026-11-20-090000.db"));
    cancel_pending_restore(&data.0).unwrap();
    assert_eq!(pending_restore_backup(&data.0), None);
}

// ---------------------------------------------------------------------------
// The schema list the checks rely on.

#[test]
fn every_table_the_check_expects_is_there_at_every_level() {
    // The start-up check calls a database "not made by PIToolkit" when a
    // table `tables_up_to` expects is missing. Build a database at every
    // level, as sqlx does, and compare: a migration that drops or renames a
    // table (as rebuilding one does) must be followed by `table_changes` in
    // crates/dbfiles/src/schema.rs.
    let list = migration_files();
    let schema = schema_of(&list);
    for (version, _) in &list {
        let data = TempFolder::new(&format!("schema-tables-{version}"));
        let live = data.join(DATABASE_FILE);
        build_db(&live, &list, *version, 0);
        let live2 = live.clone();
        let tables: std::collections::BTreeSet<String> = block(async move {
            let mut conn = connect(&live2).await;
            let rows = sqlx::query(
                "SELECT lower(name) FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sqlx_migrations'",
            )
            .fetch_all(&mut conn)
            .await
            .unwrap();
            conn.close().await.unwrap();
            rows.iter().map(|r| r.get::<String, _>(0)).collect()
        });
        assert_eq!(
            schema.tables_up_to(*version),
            tables,
            "After migration {version}, the tables the start-up check expects differ from the tables a database really has. \
             Teach `table_changes` in crates/dbfiles/src/schema.rs what that migration does to tables."
        );
    }
}

mod encrypted;
