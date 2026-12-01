//! The saved records files in `src/test/fixtures/records/`: real databases as
//! earlier versions of the app wrote them. For each one, the start-up check
//! and the backup check must accept it as PIToolkit's at its own schema
//! level, and the SQL plugin's migrator (sqlx, which the plugin runs when the
//! app opens its database) must bring it up to date without refusing it.
//!
//! The schema here is the desktop shell's own list, read from
//! `src-tauri/src/lib.rs`: versions 1 and 2 are inline SQL there, and the
//! checksums sqlx recorded for them are of that text, not of the files.
//!
//! The same files are also encrypted, as turning encryption on would do,
//! and must pass every check with the key. And `tests/fixtures/` holds
//! records files encrypted by earlier builds, which must open forever:
//! `encrypted-records-NNNN.db` (SQLCipher 4.5.7) and
//! `encrypted-records-NNNN-sqlcipher-X.Y.Z.db` (written by that release),
//! made by `npm run fixture:encrypted-records`.

use std::fs;
use std::path::{Path, PathBuf};
use std::pin::Pin;

use dbfiles::{
    apply_pending_restore, check_backup, database_status, open_records_pool, stage_restore_converted, DatabaseStatus,
    RecordsKey, RestoreOutcome, Schema, DATABASE_FILE,
};
use sqlx::migrate::{Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row};

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Each migration in the desktop shell's list: version, description, SQL.
fn desktop_migrations() -> Vec<(i64, String, String)> {
    let lib_rs = fs::read_to_string(repo().join("src-tauri/src/lib.rs")).unwrap().replace("\r\n", "\n");
    let mut found = Vec::new();
    let mut rest = lib_rs.as_str();
    while let Some(at) = rest.find("Migration {") {
        rest = &rest[at + "Migration {".len()..];
        let block_end = rest.find("kind: MigrationKind::Up").expect("a migration without a kind");
        let block = &rest[..block_end];
        let version: i64 = between(block, "version:", ",").trim().parse().unwrap();
        let description = between(block, "description: \"", "\"").to_string();
        let sql_part = block[block.find("sql:").unwrap() + 4..].trim_start();
        let sql = if let Some(file) = sql_part.strip_prefix("include_str!(\"../../migrations/") {
            let name = &file[..file.find('"').unwrap()];
            fs::read_to_string(repo().join("migrations").join(name)).unwrap()
        } else {
            let literal = sql_part.strip_prefix('"').expect("sql is a string literal or include_str!");
            let text = &literal[..literal.find('"').unwrap()];
            assert!(!text.contains('\\'), "migration {version} has an escape this reader does not handle");
            text.to_string()
        };
        found.push((version, description, sql));
        rest = &rest[block_end..];
    }
    assert!(found.len() >= 10, "expected the shell's migrations in src-tauri/src/lib.rs");
    found
}

fn between<'a>(text: &'a str, start: &str, end: &str) -> &'a str {
    let from = text.find(start).unwrap_or_else(|| panic!("no {start:?}")) + start.len();
    let to = text[from..].find(end).unwrap() + from;
    &text[from..to]
}

fn desktop_schema() -> Schema {
    let list = desktop_migrations();
    Schema::new(list.iter().map(|(v, _, sql)| (*v, sql.as_str())).collect::<Vec<_>>())
}

/// Every saved file and its schema level, from its name `records-NNNN.db`.
fn saved_files() -> Vec<(i64, PathBuf)> {
    let folder = repo().join("src/test/fixtures/records");
    let mut found: Vec<(i64, PathBuf)> = fs::read_dir(&folder)
        .unwrap_or_else(|e| panic!("{} could not be read: {e}", folder.display()))
        .map(|e| e.unwrap().path())
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?.to_string();
            let level = name.strip_prefix("records-")?.strip_suffix(".db")?.parse().ok()?;
            Some((level, p))
        })
        .collect();
    found.sort();
    assert!(!found.is_empty(), "no saved records files in {}", folder.display());
    found
}

/// A throwaway folder, removed on drop.
struct TempFolder(PathBuf);

impl TempFolder {
    fn new(label: &str) -> Self {
        let path = std::env::temp_dir().join(format!("dbfiles-saved-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        TempFolder(path)
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// The JSON written beside a saved file: its row counts.
fn counts(db: &Path, table: &str) -> i64 {
    let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(db.with_extension("json")).unwrap()).unwrap();
    json["counts"][table].as_i64().unwrap_or_else(|| panic!("{} has no count for {table}", db.display()))
}

#[test]
fn the_start_up_check_accepts_every_saved_file_at_its_own_level() {
    let schema = desktop_schema();
    for (level, file) in saved_files() {
        let data = TempFolder::new(&format!("status-{level}"));
        fs::copy(&file, data.0.join(DATABASE_FILE)).unwrap();
        let expected = if level == schema.latest() {
            DatabaseStatus::Current { version: level }
        } else {
            DatabaseStatus::Older { version: level, app_version: schema.latest() }
        };
        assert_eq!(database_status(&data.0, &schema, None), expected, "{}", file.display());
    }
}

#[test]
fn the_backup_check_accepts_every_saved_file_and_counts_its_records() {
    let schema = desktop_schema();
    for (level, file) in saved_files() {
        let data = TempFolder::new(&format!("backup-{level}"));
        let info = check_backup(&data.0, &file, &schema, None).unwrap_or_else(|e| panic!("{}: {e}", file.display()));
        assert_eq!(info.schema_version, level);
        assert_eq!(info.app_schema_version, schema.latest());
        assert_eq!(info.cases, counts(&file, "cases"));
        assert_eq!(info.contacts, counts(&file, "contacts"));
        assert_eq!(info.invoices, counts(&file, "invoices"));
        assert!(fs::read_dir(&data.0).unwrap().next().is_none(), "the check left a file behind");
    }
}

#[derive(Debug)]
struct List(Vec<Migration>);

impl MigrationSource<'static> for List {
    fn resolve(
        self,
    ) -> Pin<Box<dyn std::future::Future<Output = Result<Vec<Migration>, sqlx::error::BoxDynError>> + Send>> {
        Box::pin(async move { Ok(self.0) })
    }
}

#[test]
fn the_sql_plugins_migrator_brings_every_saved_file_up_to_date() {
    // What the SQL plugin does when the app opens its database: sqlx's
    // migrator with the shell's list. It refuses a database whose recorded
    // checksums differ from the list, so this is the check that matters most.
    let schema = desktop_schema();
    for (level, file) in saved_files() {
        let data = TempFolder::new(&format!("migrate-{level}"));
        let live = data.0.join(DATABASE_FILE);
        fs::copy(&file, &live).unwrap();
        let path = live.clone();
        let migrations: Vec<Migration> = desktop_migrations()
            .into_iter()
            .map(|(v, description, sql)| Migration::new(v, description.into(), MigrationType::ReversibleUp, sql.into(), false))
            .collect();
        let (version, cases) = std::thread::spawn(move || {
            tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
                let mut conn = SqliteConnectOptions::new().filename(&path).disable_statement_logging().connect().await.unwrap();
                Migrator::new(List(migrations))
                    .await
                    .unwrap()
                    .run_direct(&mut conn)
                    .await
                    .unwrap_or_else(|e| panic!("the migrator refused the saved file at level {level}: {e}"));
                let version: i64 = sqlx::query("SELECT max(version) FROM _sqlx_migrations WHERE success = 1")
                    .fetch_one(&mut conn)
                    .await
                    .unwrap()
                    .get(0);
                let cases: i64 = sqlx::query("SELECT count(*) FROM cases").fetch_one(&mut conn).await.unwrap().get(0);
                conn.close().await.unwrap();
                (version, cases)
            })
        })
        .join()
        .unwrap();
        assert_eq!(version, schema.latest(), "{}", file.display());
        assert_eq!(cases, counts(&file, "cases"));
        assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    }
}

// ---------------------------------------------------------------------------
// Encrypted records.

/// The key of the encrypted fixtures. Made up and public, like the files,
/// which hold only fictional records.
const FIXTURE_KEY: [u8; 32] = *b"example.com fixture key, public!";

fn fixture_key() -> RecordsKey {
    RecordsKey::from_bytes(FIXTURE_KEY)
}

fn encrypted_fixtures() -> Vec<(i64, PathBuf)> {
    let folder = repo().join("crates/dbfiles/tests/fixtures");
    let mut found: Vec<(i64, PathBuf)> = fs::read_dir(&folder)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter_map(|p| {
            let name = p.file_name()?.to_str()?.to_string();
            let rest = name.strip_prefix("encrypted-records-")?.strip_suffix(".db")?;
            let level = rest.split('-').next()?.parse().ok()?;
            Some((level, p))
        })
        .collect();
    found.sort();
    found
}

/// The plain saved file an encrypted fixture was made from, for its row counts.
fn plain_source(level: i64) -> PathBuf {
    repo().join(format!("src/test/fixtures/records/records-{level:04}.db"))
}

/// Every table's row count, read through a pool opened with `key` the way the
/// shell opens encrypted records (which also runs the migrator over them).
fn counts_through_pool(live: &Path, key: RecordsKey) -> Result<(i64, Vec<(String, i64)>), String> {
    let path = live.to_path_buf();
    let migrations: Vec<(i64, &'static str, &'static str)> = desktop_migrations()
        .into_iter()
        .map(|(v, d, sql)| (v, &*Box::leak(d.into_boxed_str()), &*Box::leak(sql.into_boxed_str())))
        .collect();
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let pool = open_records_pool(&path, &key, migrations).await?;
            let result = async {
                let version: i64 = sqlx::query_scalar("SELECT max(version) FROM _sqlx_migrations WHERE success = 1")
                    .fetch_one(&pool)
                    .await?;
                let tables: Vec<String> = sqlx::query_scalar(
                    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_sqlx_migrations' ORDER BY name",
                )
                .fetch_all(&pool)
                .await?;
                let mut counts = Vec::new();
                for table in tables {
                    let n: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM \"{table}\"")).fetch_one(&pool).await?;
                    counts.push((table, n));
                }
                Ok::<_, sqlx::Error>((version, counts))
            }
            .await
            .map_err(|e| e.to_string());
            pool.close().await;
            result
        })
    })
    .join()
    .unwrap()
}

/// The JSON's counts for every table it lists.
fn all_counts(db: &Path) -> Vec<(String, i64)> {
    let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(db.with_extension("json")).unwrap()).unwrap();
    let mut counts: Vec<(String, i64)> =
        json["counts"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_i64().unwrap())).collect();
    counts.sort();
    counts
}

#[test]
fn every_saved_file_passes_the_same_checks_with_a_key_and_once_encrypted() {
    let schema = desktop_schema();
    let key = fixture_key();
    for (level, file) in saved_files() {
        // Plain, with a key offered: the same answers as without one.
        let data = TempFolder::new(&format!("keyed-{level}"));
        fs::copy(&file, data.0.join(DATABASE_FILE)).unwrap();
        assert_eq!(database_status(&data.0, &schema, Some(&key)), database_status(&data.0, &schema, None));
        let info = check_backup(&TempFolder::new(&format!("keyed-check-{level}")).0, &file, &schema, Some(&key)).unwrap();
        assert!(!info.encrypted);
        assert_eq!(info.cases, counts(&file, "cases"));

        // Encrypted, as turning encryption on or restoring onto encrypted records does.
        let encrypted = TempFolder::new(&format!("encrypted-{level}"));
        let info = stage_restore_converted(&encrypted.0, &file, None, &schema, Some(&key)).unwrap();
        assert!(info.encrypted);
        assert_eq!((info.schema_version, info.cases), (level, counts(&file, "cases")));
        let outcome = apply_pending_restore(&encrypted.0, &schema, "20261128-120000", Some(&key)).unwrap();
        assert!(matches!(outcome, RestoreOutcome::Applied { kept_as: None, .. }), "{outcome:?}");
        let live = encrypted.0.join(DATABASE_FILE);
        assert!(!fs::read(&live).unwrap().starts_with(b"SQLite format 3\0"));
        let expected = if level == schema.latest() {
            DatabaseStatus::Current { version: level }
        } else {
            DatabaseStatus::Older { version: level, app_version: schema.latest() }
        };
        assert_eq!(database_status(&encrypted.0, &schema, Some(&key)), expected);
        let (version, counts) = counts_through_pool(&live, fixture_key()).unwrap();
        assert_eq!(version, schema.latest());
        let wanted = all_counts(&file);
        let got: Vec<(String, i64)> = counts.into_iter().filter(|(t, _)| wanted.iter().any(|(w, _)| w == t)).collect();
        assert_eq!(got, wanted, "{}", file.display());
    }
}

#[test]
fn every_encrypted_fixture_still_opens_with_its_key_and_passes_every_check() {
    let schema = desktop_schema();
    let found = encrypted_fixtures();
    assert!(!found.is_empty(), "no encrypted records fixture in crates/dbfiles/tests/fixtures");
    for (level, fixture) in found {
        let source = plain_source(level);
        let bytes = fs::read(&fixture).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3\0"), "{} is not encrypted", fixture.display());
        let plain_text = fs::read(&source).unwrap();
        // Text that is in the plain file (a table name) is not in the encrypted one, and nor is the key.
        assert!(plain_text.windows(10).any(|w| w == b"CREATE TAB"));
        for needle in [&b"CREATE TAB"[..], &b"_sqlx_migrations"[..], &FIXTURE_KEY[..]] {
            assert!(!bytes.windows(needle.len()).any(|w| w == needle), "{} holds readable text", fixture.display());
        }

        // As a backup: checked with the key only, and never changed.
        let data = TempFolder::new(&format!("fixture-check-{level}"));
        let info = check_backup(&data.0, &fixture, &schema, Some(&fixture_key())).unwrap();
        assert!(info.encrypted);
        assert_eq!((info.schema_version, info.cases, info.contacts, info.invoices),
            (level, counts(&source, "cases"), counts(&source, "contacts"), counts(&source, "invoices")));
        assert!(check_backup(&data.0, &fixture, &schema, None).is_err());
        assert!(check_backup(&data.0, &fixture, &schema, Some(&RecordsKey::from_bytes([0x5a; 32]))).is_err());
        assert_eq!(fs::read(&fixture).unwrap(), bytes, "checking the fixture changed it");

        // As the app's records: the start-up check, then the pool and the migrator.
        let live_dir = TempFolder::new(&format!("fixture-live-{level}"));
        let live = live_dir.0.join(DATABASE_FILE);
        fs::copy(&fixture, &live).unwrap();
        let expected = if level == schema.latest() {
            DatabaseStatus::Current { version: level }
        } else {
            DatabaseStatus::Older { version: level, app_version: schema.latest() }
        };
        assert_eq!(database_status(&live_dir.0, &schema, Some(&fixture_key())), expected);
        assert!(matches!(database_status(&live_dir.0, &schema, None), DatabaseStatus::Unreadable { .. }));
        let (version, counts) = counts_through_pool(&live, fixture_key()).unwrap();
        assert_eq!(version, schema.latest());
        let wanted = all_counts(&source);
        let got: Vec<(String, i64)> = counts.into_iter().filter(|(t, _)| wanted.iter().any(|(w, _)| w == t)).collect();
        assert_eq!(got, wanted);
    }
}

/// Writes `tests/fixtures/encrypted-records-NNNN-sqlcipher-X.Y.Z.db` from the
/// newest saved plain records file, encrypted with `FIXTURE_KEY` the way
/// turning encryption on does, by the SQLCipher release X.Y.Z this build has. Run by `npm run fixture:encrypted-records`; it never
/// replaces a file, which must stay exactly as the build that wrote it left it.
#[test]
#[ignore = "writes into the source tree; run by npm run fixture:encrypted-records"]
fn write_encrypted_records_fixture() {
    let schema = desktop_schema();
    let (level, source) = saved_files().pop().unwrap();
    let version = dbfiles::sqlcipher_version().expect("this build has SQLCipher");
    let release = version.split_whitespace().next().unwrap();
    let target = repo().join(format!("crates/dbfiles/tests/fixtures/encrypted-records-{level:04}-sqlcipher-{release}.db"));
    assert!(!target.exists(), "{} already exists and is never replaced. Nothing was written.", target.display());
    let data = TempFolder::new("fixture-write");
    stage_restore_converted(&data.0, &source, None, &schema, Some(&fixture_key())).unwrap();
    fs::copy(data.0.join("pitoolkit-restore-staged.db"), &target).unwrap();
    println!("Wrote {}", target.display());
}

#[test]
fn the_sql_plugins_migrator_keeps_an_event_whose_case_was_deleted_outside_the_app() {
    // A records file edited with a database browser, foreign keys off, can
    // hold an event whose case is gone. The migrator runs each step in one
    // transaction with foreign keys on; the update must still finish, keep
    // the event with no case, and leave no broken link.
    let schema = desktop_schema();
    let (level, file) = saved_files().into_iter().find(|(level, _)| *level == 11).expect("a saved file at level 11");
    let data = TempFolder::new("orphan-event");
    let live = data.0.join(DATABASE_FILE);
    fs::copy(&file, &live).unwrap();
    let path = live.clone();
    let migrations: Vec<Migration> = desktop_migrations()
        .into_iter()
        .map(|(v, description, sql)| Migration::new(v, description.into(), MigrationType::ReversibleUp, sql.into(), false))
        .collect();
    let (version, kept, case_id, broken) = std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(async move {
            let mut outside = SqliteConnectOptions::new().filename(&path).foreign_keys(false).disable_statement_logging().connect().await.unwrap();
            sqlx::query("INSERT INTO calendar_events (case_id, title, kind, event_date) VALUES (987654, 'Orphaned hearing', 'court_date', '2026-12-01')")
                .execute(&mut outside)
                .await
                .unwrap();
            outside.close().await.unwrap();

            let mut conn = SqliteConnectOptions::new().filename(&path).disable_statement_logging().connect().await.unwrap();
            Migrator::new(List(migrations))
                .await
                .unwrap()
                .run_direct(&mut conn)
                .await
                .unwrap_or_else(|e| panic!("the migrator refused a file with an orphaned event: {e}"));
            let version: i64 = sqlx::query("SELECT max(version) FROM _sqlx_migrations WHERE success = 1").fetch_one(&mut conn).await.unwrap().get(0);
            let kept: i64 = sqlx::query("SELECT count(*) FROM calendar_events WHERE title = 'Orphaned hearing'").fetch_one(&mut conn).await.unwrap().get(0);
            let case_id: Option<i64> = sqlx::query("SELECT case_id FROM calendar_events WHERE title = 'Orphaned hearing'").fetch_one(&mut conn).await.unwrap().get(0);
            let broken = sqlx::query("PRAGMA foreign_key_check(calendar_events)").fetch_all(&mut conn).await.unwrap().len();
            conn.close().await.unwrap();
            (version, kept, case_id, broken)
        })
    })
    .join()
    .unwrap();
    assert!(level < schema.latest());
    assert_eq!(version, schema.latest());
    assert_eq!(kept, 1);
    assert_eq!(case_id, None);
    assert_eq!(broken, 0);
}
