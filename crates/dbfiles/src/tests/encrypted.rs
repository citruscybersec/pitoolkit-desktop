//! Encrypted records (the `encryption` feature): SQLCipher through the same
//! sqlx pool the SQL plugin uses, with the app's real migrations.
//!
//! Every key here is either `RecordsKey::fixed_test_key()`, which is printed
//! in the source and protects nothing, or another made-up test value.

use super::*;

const TITLE: &str = "Example Holdings surveillance";

fn key() -> RecordsKey {
    RecordsKey::fixed_test_key()
}

fn wrong_key() -> RecordsKey {
    RecordsKey::from_bytes([0x5a; 32])
}

/// The app's migrations as the shell hands them over: (version, description, SQL).
fn app_migrations() -> Vec<(i64, &'static str, &'static str)> {
    migration_files()
        .into_iter()
        .map(|(v, sql)| (v, "step", &*Box::leak(sql.into_boxed_str())))
        .collect()
}

/// Opens (making it if needed) encrypted records at `path` through the pool,
/// adds a case, and closes the pool, as the app does on the way out.
fn make_encrypted(live: &Path, title: &str) {
    let (path, title) = (live.to_path_buf(), title.to_string());
    block(async move {
        let pool = open_records_pool(&path, &key(), app_migrations()).await.unwrap();
        // Separate statements, as the screens send them: each may use a different pooled connection.
        for _ in 0..3 {
            sqlx::query("INSERT INTO cases (title, folder_path) VALUES (?1, 'Z:\\Cases\\Example')")
                .bind(&title)
                .execute(&pool)
                .await
                .unwrap();
        }
        pool.close().await;
    });
    // The pool's connections close all at once, and often none of them is
    // last on its own, so none finishes the log: a -wal is left beside the
    // file (seen with SQLCipher here, a timing race). Nothing is lost; the
    // next open, or the start-up check, finishes it, as it does here.
    check::fold_side_files(live, Some(&key())).unwrap();
}

/// Case titles read through a pool opened with `key`.
fn titles_with(path: &Path, key: RecordsKey) -> Result<Vec<String>> {
    let path = path.to_path_buf();
    block(async move {
        let pool = open_records_pool(&path, &key, app_migrations()).await?;
        let rows = sqlx::query("SELECT title FROM cases ORDER BY id").fetch_all(&pool).await.map_err(|e| e.to_string());
        pool.close().await;
        rows.map(|rows| rows.iter().map(|r| r.get::<String, _>(0)).collect())
    })
}

/// What plain SQLite (no key) says when asked to read the file.
fn read_without_key(path: &Path) -> std::result::Result<i64, String> {
    let path = path.to_path_buf();
    block(async move {
        let mut conn = SqliteConnectOptions::new()
            .filename(&path)
            .read_only(true)
            .disable_statement_logging()
            .connect()
            .await
            .map_err(|e| e.to_string())?;
        let result = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM sqlite_master")
            .fetch_one(&mut conn)
            .await
            .map_err(|e| e.to_string());
        let _ = conn.close().await;
        result
    })
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

/// The file, and any log beside it, hold none of the record's text, none of
/// the schema's, and do not start like a SQLite file.
fn assert_unreadable_bytes(path: &Path) {
    for suffix in ["", "-wal"] {
        let Ok(bytes) = fs::read(check::side_file(path, suffix)) else { continue };
        assert!(!bytes.starts_with(b"SQLite format 3\0"), "{suffix} starts like plain SQLite");
        assert!(!contains(&bytes, TITLE.as_bytes()), "the case title is readable in the file{suffix}");
        assert!(!contains(&bytes, b"CREATE TABLE"), "the schema is readable in the file{suffix}");
        assert!(!contains(&bytes, b"_sqlx_migrations"), "a table name is readable in the file{suffix}");
    }
}

#[test]
fn encrypted_records_open_with_the_key_only_and_their_bytes_are_not_readable_sqlite() {
    let dir = TempFolder::new("enc-roundtrip");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);

    // On disk: one file, not SQLite to anything without the key.
    assert_eq!(dir.names(), vec![DATABASE_FILE.to_string()], "the closed pool left files beside the records");
    assert_unreadable_bytes(&live);
    let refused = read_without_key(&live).unwrap_err();
    assert!(refused.contains("file is not a database"), "plain SQLite said: {refused}");

    // A wrong key is refused and changes nothing.
    let before = folder_hash(&dir);
    let wrong = titles_with(&live, wrong_key()).unwrap_err();
    assert!(wrong.contains("could not be opened with this key"), "{wrong}");
    assert!(folder_hash(&dir) == before, "a wrong key changed the folder");

    // The right key opens it, through a pool, with the app's migrations already applied.
    assert_eq!(titles_with(&live, key()).unwrap(), vec![TITLE; 3]);

    // It is SQLCipher 4's format.
    let path = live.clone();
    let version = block(async move {
        let pool = open_records_pool(&path, &key(), app_migrations()).await.unwrap();
        let v: String = sqlx::query_scalar("PRAGMA cipher_version").fetch_one(&pool).await.unwrap();
        pool.close().await;
        v
    });
    assert!(version.starts_with("4."), "SQLCipher version {version}");
}

#[test]
fn the_start_up_check_reads_encrypted_records_only_with_the_key() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-status");
    make_encrypted(&dir.join(DATABASE_FILE), TITLE);
    let before = folder_hash(&dir);
    assert_eq!(database_status_with_key(&dir.0, &schema, &key()), DatabaseStatus::Current { version: schema.latest() });
    assert_eq!(folder_hash(&dir), before, "the keyed check changed the folder");
    // Without the key (today's check) it is simply not a database.
    assert!(matches!(database_status(&dir.0, &schema), DatabaseStatus::Unreadable { .. }));
    // With the wrong key it cannot be told from a damaged or foreign file.
    assert!(matches!(database_status_with_key(&dir.0, &schema, &wrong_key()), DatabaseStatus::Unreadable { .. }));
    assert_eq!(folder_hash(&dir), before);
}

#[test]
fn the_start_up_check_finishes_an_encrypted_log_left_by_a_crash() {
    let schema = app_schema();
    let source = TempFolder::new("enc-crash-source");
    let dir = TempFolder::new("enc-crash");
    let live = source.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let target = dir.join(DATABASE_FILE);
    let (live2, target2) = (live.clone(), target.clone());
    block(async move {
        let mut conn = check::connect_keyed(
            SqliteConnectOptions::new().filename(&live2).pragma("wal_autocheckpoint", "0").disable_statement_logging(),
            Some(&key().pragma_value()),
        )
        .await
        .unwrap();
        sqlx::query("INSERT INTO cases (title, folder_path) VALUES ('Only in the log', 'C:\\x')").execute(&mut conn).await.unwrap();
        // The files as a crash at this moment would leave them.
        fs::copy(&live2, &target2).unwrap();
        fs::copy(check::side_file(&live2, "-wal"), check::side_file(&target2, "-wal")).unwrap();
        conn.close().await.unwrap();
    });
    assert!(fs::metadata(check::side_file(&target, "-wal")).unwrap().len() > 0);
    assert_unreadable_bytes(&target);
    assert!(!contains(&fs::read(check::side_file(&target, "-wal")).unwrap(), b"Only in the log"), "the log is not encrypted");

    assert_eq!(database_status_with_key(&dir.0, &schema, &key()), DatabaseStatus::Current { version: schema.latest() });
    assert!(!check::has_pending_side(&target), "the log was not finished");
    assert_eq!(titles_with(&target, key()).unwrap().last().map(String::as_str), Some("Only in the log"));
}

#[test]
fn a_damaged_first_page_is_refused_like_a_wrong_key() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-damaged");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let mut bytes = fs::read(&live).unwrap();
    bytes[200] ^= 0x01;
    fs::write(&live, &bytes).unwrap();
    assert!(matches!(database_status_with_key(&dir.0, &schema, &key()), DatabaseStatus::Unreadable { .. }));
    let refused = titles_with(&live, key()).unwrap_err();
    assert!(refused.contains("could not be opened with this key, or the file is damaged"), "{refused}");
    let after = fs::read(&live).unwrap();
    let changed: Vec<usize> = (0..bytes.len().max(after.len())).filter(|&i| bytes.get(i) != after.get(i)).take(8).collect();
    assert!(changed.is_empty(), "opening a damaged file changed it: {} -> {} bytes, first changes at {changed:?}; folder {:?}", bytes.len(), after.len(), dir.names());
}

#[test]
fn a_plain_records_file_is_left_alone() {
    let dir = TempFolder::new("enc-plain");
    let live = dir.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 2);
    let before = folder_hash(&dir);
    let refused = titles_with(&live, key()).unwrap_err();
    assert!(refused.contains("not encrypted"), "{refused}");
    assert_eq!(folder_hash(&dir), before);
}

#[test]
fn back_up_now_from_encrypted_records_writes_a_file_encrypted_with_the_same_key() {
    let dir = TempFolder::new("enc-vacuum");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let backup = dir.join("pitoolkit-backup-2026-11-28-101500.db");
    let (live2, backup2) = (live.clone(), backup.clone());
    // "Back up now" is one statement through the pool: `VACUUM INTO $1`.
    block(async move {
        let pool = open_records_pool(&live2, &key(), app_migrations()).await.unwrap();
        sqlx::query("VACUUM INTO ?1").bind(backup2.to_string_lossy().into_owned()).execute(&pool).await.unwrap();
        pool.close().await;
    });
    assert_unreadable_bytes(&backup);
    assert!(read_without_key(&backup).is_err(), "the backup is readable without the key");
    assert_eq!(titles_with(&backup, key()).unwrap(), vec![TITLE; 3]);
}

#[test]
fn turning_encryption_on_and_off_copies_every_record_with_sqlcipher_export() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-export");
    let plain = dir.join("plain.db");
    build_db(&plain, &migration_files(), 99, 4);
    let encrypted = dir.join("encrypted.db");
    let back = dir.join("plain-again.db");
    let (p, e, b) = (plain.clone(), encrypted.clone(), back.clone());
    block(async move {
        // On: from the plain file into a new encrypted one. ATTACH can make
        // a new file only on a connection allowed to create files.
        let mut conn = SqliteConnectOptions::new()
            .filename(&p)
            .create_if_missing(true)
            .disable_statement_logging()
            .connect()
            .await
            .unwrap();
        let attach = format!("ATTACH DATABASE ?1 AS encrypted KEY {}", key().pragma_value().as_str());
        sqlx::query(&attach).bind(e.to_string_lossy().into_owned()).execute(&mut conn).await.unwrap();
        sqlx::query("SELECT sqlcipher_export('encrypted')").fetch_all(&mut conn).await.unwrap();
        sqlx::query("DETACH DATABASE encrypted").execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();

        // Off: from the encrypted file into a new plain one (an empty key means no encryption).
        let mut conn = check::connect_keyed(
            SqliteConnectOptions::new().filename(&e).create_if_missing(true).disable_statement_logging(),
            Some(&key().pragma_value()),
        )
        .await
        .unwrap();
        sqlx::query("ATTACH DATABASE ?1 AS plain KEY ''").bind(b.to_string_lossy().into_owned()).execute(&mut conn).await.unwrap();
        sqlx::query("SELECT sqlcipher_export('plain')").fetch_all(&mut conn).await.unwrap();
        sqlx::query("DETACH DATABASE plain").execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    assert_unreadable_bytes(&encrypted);
    assert_eq!(titles_with(&encrypted, key()).unwrap().len(), 4);
    // The plain copy is an ordinary backup: today's check accepts it, with every record.
    let info = check_backup(&TempFolder::new("enc-export-data").0, &back, &schema).unwrap();
    assert_eq!((info.schema_version, info.cases, info.contacts, info.invoices), (schema.latest(), 4, 1, 1));
}


/// The key of the files in `tests/fixtures/`. Made up and public, like the
/// files themselves, which hold only fictional records.
const FIXTURE_KEY: [u8; 32] = *b"example.com fixture key, public!";
const FIXTURE_TITLES: [&str; 3] =
    ["Example Holdings surveillance", "Northwind Traders background check", "Contoso service of process"];

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
}

/// Every encrypted fixture: `encrypted-<crypto library>.db`, one written by
/// each crypto library SQLCipher has been built with here.
fn fixtures() -> Vec<PathBuf> {
    let mut found: Vec<PathBuf> = fs::read_dir(fixture_dir())
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.file_name().is_some_and(|n| n.to_string_lossy().starts_with("encrypted-")))
        .collect();
    found.sort();
    found
}

/// Opens `path` with `key`, read only, and returns SQLCipher's crypto
/// library and the case titles in the file.
fn read_fixture(path: &Path, key: [u8; 32]) -> std::result::Result<(String, Vec<String>), String> {
    let path = path.to_path_buf();
    block(async move {
        let options = SqliteConnectOptions::new().filename(&path).read_only(true).disable_statement_logging();
        let mut conn =
            check::connect_keyed(options, Some(&RecordsKey::from_bytes(key).pragma_value())).await.map_err(|e| e.to_string())?;
        let result = async {
            // Every page's HMAC: no answer means all are good.
            let problems: Vec<String> = sqlx::query_scalar("PRAGMA cipher_integrity_check").fetch_all(&mut conn).await?;
            if !problems.is_empty() {
                return Err(sqlx::Error::Protocol(format!("cipher_integrity_check: {problems:?}")));
            }
            let provider: String = sqlx::query_scalar("PRAGMA cipher_provider").fetch_one(&mut conn).await?;
            let titles: Vec<String> = sqlx::query_scalar("SELECT title FROM cases ORDER BY id").fetch_all(&mut conn).await?;
            Ok::<_, sqlx::Error>((provider, titles))
        }
        .await
        .map_err(|e| e.to_string());
        let _ = conn.close().await;
        result
    })
}

#[test]
fn files_written_by_either_crypto_library_open_with_the_other() {
    let found = fixtures();
    let names: Vec<String> = found.iter().map(|p| p.file_name().unwrap().to_string_lossy().into_owned()).collect();
    assert!(names.contains(&"encrypted-openssl.db".to_string()), "fixtures: {names:?}");
    for fixture in &found {
        // A copy, so nothing can change the fixture itself.
        let dir = TempFolder::new("enc-fixture");
        let copy = dir.join("fixture.db");
        fs::copy(fixture, &copy).unwrap();
        let bytes = fs::read(&copy).unwrap();
        assert!(!bytes.starts_with(b"SQLite format 3\0"));
        assert!(!contains(&bytes, FIXTURE_TITLES[0].as_bytes()) && !contains(&bytes, &FIXTURE_KEY));

        let (_, titles) = read_fixture(&copy, FIXTURE_KEY).unwrap_or_else(|e| panic!("{}: {e}", fixture.display()));
        assert_eq!(titles, FIXTURE_TITLES, "{}", fixture.display());
        assert!(read_fixture(&copy, [0x5a; 32]).is_err(), "{} opened with a wrong key", fixture.display());
        assert!(read_without_key(&copy).is_err());
        assert_eq!(fs::read(&copy).unwrap(), bytes, "reading {} changed it", fixture.display());
    }
}

/// Writes `tests/fixtures/encrypted-<crypto library>.db` with this build.
/// Run by hand, once per crypto library:
/// `cargo test --features encryption -- --ignored write_encrypted_fixture`.
#[test]
#[ignore = "writes into the source tree; run by hand to add a fixture"]
fn write_encrypted_fixture() {
    let dir = TempFolder::new("enc-fixture-write");
    let path = dir.join("fixture.db");
    let written = path.clone();
    let provider = block(async move {
        let options = SqliteConnectOptions::new()
            .filename(&written)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Delete)
            .disable_statement_logging();
        let mut conn = check::connect_keyed(options, Some(&RecordsKey::from_bytes(FIXTURE_KEY).pragma_value())).await.unwrap();
        sqlx::query("CREATE TABLE cases (id INTEGER PRIMARY KEY, title TEXT NOT NULL)").execute(&mut conn).await.unwrap();
        for title in FIXTURE_TITLES {
            sqlx::query("INSERT INTO cases (title) VALUES (?1)").bind(title).execute(&mut conn).await.unwrap();
        }
        let provider: String = sqlx::query_scalar("PRAGMA cipher_provider").fetch_one(&mut conn).await.unwrap();
        conn.close().await.unwrap();
        provider
    });
    assert_eq!(dir.names(), vec!["fixture.db".to_string()]);
    fs::copy(&path, fixture_dir().join(format!("encrypted-{provider}.db"))).unwrap();
}
