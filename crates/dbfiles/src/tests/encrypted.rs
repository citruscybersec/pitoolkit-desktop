//! Encrypted records: SQLCipher 4 through the same sqlx pool the SQL plugin
//! uses, with the app's real migrations; every function that touches the
//! records file, with the right key, a wrong key and a damaged file; turning
//! encryption on and off with a failure at every step; restores between
//! plain and encrypted folders; and the fixtures that must open forever.
//!
//! Every key here is a made-up test value printed in this file, so it
//! protects nothing.

use std::sync::Mutex;

use super::*;
use crate::convert::{convert_live_with, export_checked, keep_whole_copy, stage_converted_with, Step};

const TITLE: &str = "Example Holdings surveillance";
const TEST_KEY: [u8; 32] = *b"PIToolkit test key, not secret!!";
const OTHER_KEY: [u8; 32] = [0x5a; 32];
/// What turning encryption on is given as the key file; only ever copied.
const KEY_FILE_BYTES: &[u8] = b"{\"made_up\": \"key file for the tests\"}\n";

fn key() -> RecordsKey {
    RecordsKey::from_bytes(TEST_KEY)
}

fn wrong_key() -> RecordsKey {
    RecordsKey::from_bytes(OTHER_KEY)
}

/// The app's migrations as the shell hands them over: (version, description, SQL).
fn app_migrations() -> Vec<(i64, &'static str, &'static str)> {
    migration_files()
        .into_iter()
        .map(|(v, sql)| (v, "step", &*Box::leak(sql.into_boxed_str())))
        .collect()
}

/// Makes a new, empty encrypted records file at `path`, in write-ahead-log
/// mode as the SQL plugin makes plain ones. Only the tests make one this
/// way: the app's own functions open existing records and never make them.
async fn create_encrypted_records(path: &Path, key: &RecordsKey) {
    let options = sqlx::sqlite::SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal)
        .disable_statement_logging();
    let conn = check::connect_keyed(options, Some(&key.pragma_value())).await.unwrap();
    // A first page, so the file is not empty.
    let mut conn = conn;
    sqlx::query("CREATE TABLE IF NOT EXISTS made_by_the_tests (id INTEGER)").execute(&mut conn).await.unwrap();
    sqlx::query("DROP TABLE made_by_the_tests").execute(&mut conn).await.unwrap();
    sqlx::Connection::close(conn).await.unwrap();
}

/// Opens (making it if needed, as only the tests do) encrypted records at
/// `path` through the pool, adds a case three times, and closes the pool, as
/// the app does on the way out.
fn make_encrypted(live: &Path, title: &str) {
    let (path, title) = (live.to_path_buf(), title.to_string());
    block(async move {
        if !fs::metadata(&path).is_ok_and(|m| m.len() > 0) {
            create_encrypted_records(&path, &key()).await;
        }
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
    // file (a timing race). Nothing is lost; the next open, or the start-up
    // check, finishes it, as it does here.
    check::fold_side_files(live, Some(&key())).unwrap();
    settle(live);
}

/// Waits until nothing is left beside `path`. On Windows a pooled
/// connection that is still closing can hold the log open for a moment, so
/// the empty log and its index cannot be removed at once.
fn settle(path: &Path) {
    for _ in 0..50 {
        check::remove_empty_sides(path);
        if check::SIDE_SUFFIXES.iter().all(|s| check::side_file(path, s).symlink_metadata().is_err()) {
            return;
        }
        if check::has_pending_side(path) {
            check::fold_side_files(path, Some(&key())).unwrap();
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    panic!("files are still beside {}", path.display());
}

/// `build_db`, then encrypted with `key` by the same export a conversion uses.
fn build_encrypted_db(path: &Path, cases: usize, key: &RecordsKey) {
    let plain = path.with_extension("plain.db");
    build_db(&plain, &migration_files(), 99, cases);
    export_checked(&plain, None, path, Some(key), &app_schema(), &mut |_| Ok(())).unwrap();
    remove_own(&plain);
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

/// Flips one byte inside the first page, after SQLCipher's salt.
fn damage(path: &Path) {
    let mut bytes = fs::read(path).unwrap();
    bytes[200] ^= 0x01;
    fs::write(path, &bytes).unwrap();
}

fn fails_at(step: Step) -> impl FnMut(Step) -> io::Result<()> {
    move |now| if now == step { Err(io::Error::other("failure made by the test")) } else { Ok(()) }
}

// ---------------------------------------------------------------------------
// Opening, and the guards the first proof found.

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

    // It is SQLCipher 4's format, with SQLCipher 4's stock settings.
    let path = live.clone();
    let (version, settings) = block(async move {
        let pool = open_records_pool(&path, &key(), app_migrations()).await.unwrap();
        let v: String = sqlx::query_scalar("PRAGMA cipher_version").fetch_one(&pool).await.unwrap();
        let mut settings = Vec::new();
        for pragma in ["cipher_page_size", "kdf_iter", "cipher_hmac_algorithm", "cipher_kdf_algorithm"] {
            let value: String = sqlx::query_scalar(&format!("PRAGMA {pragma}")).fetch_one(&pool).await.unwrap();
            settings.push(value);
        }
        pool.close().await;
        (v, settings)
    });
    assert!(version.starts_with("4."), "SQLCipher version {version}");
    assert_eq!(settings, ["4096", "256000", "HMAC_SHA512", "PBKDF2_HMAC_SHA512"]);
    assert_eq!(sqlcipher_version().as_deref().map(|v| v.starts_with("4.")), Some(true));
}

#[test]
fn a_plain_records_file_is_never_opened_with_a_key() {
    let dir = TempFolder::new("enc-plain");
    let live = dir.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 2);
    let before = folder_hash(&dir);
    let refused = titles_with(&live, key()).unwrap_err();
    assert!(refused.contains("not encrypted"), "{refused}");
    assert_eq!(folder_hash(&dir), before);
}

#[test]
fn a_key_is_used_only_where_sqlcipher_confirms_it() {
    // Plain SQLite would ignore `PRAGMA key` and write in the clear; the
    // check that refuses that is `confirm_sqlcipher`. Here it answers, so
    // a keyed connection is made, and the file it makes is encrypted.
    let dir = TempFolder::new("enc-confirm");
    let path = dir.join("new.db");
    let p = path.clone();
    block(async move {
        let options = SqliteConnectOptions::new().filename(&p).create_if_missing(true).disable_statement_logging();
        let mut conn = check::connect_keyed(options, Some(&key().pragma_value())).await.unwrap();
        sqlx::query("CREATE TABLE t (x)").execute(&mut conn).await.unwrap();
        conn.close().await.unwrap();
    });
    assert!(!check::is_plain_sqlite(&path));
    assert!(read_without_key(&path).is_err());
}

#[test]
fn the_key_never_shows_in_debug_output() {
    let shown = format!("{:?} {:?} {:?}", key(), key().pragma_value(), key().attach_value());
    assert_eq!(shown, "RecordsKey(hidden) KeyText(hidden) KeyText(hidden)");
}

// ---------------------------------------------------------------------------
// The start-up check.

#[test]
fn the_start_up_check_reads_encrypted_records_only_with_the_key() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-status");
    make_encrypted(&dir.join(DATABASE_FILE), TITLE);
    let before = folder_hash(&dir);
    let current = DatabaseStatus::Current { version: schema.latest() };
    assert_eq!(database_status(&dir.0, &schema, Some(&key())), current);
    assert_eq!(database_status_while_open(&dir.0, &schema, Some(&key())), current);
    assert_eq!(folder_hash(&dir), before, "the keyed check changed the folder");
    // Without the key it is what any file that is not SQLite is, exactly as before encryption existed.
    let not_readable = DatabaseStatus::Unreadable { message: "The records file is not a database PIToolkit can read.".into() };
    assert_eq!(database_status(&dir.0, &schema, None), not_readable);
    assert_eq!(database_status_while_open(&dir.0, &schema, None), not_readable);
    // With the wrong key it cannot be told from a damaged or foreign file.
    assert!(matches!(database_status(&dir.0, &schema, Some(&wrong_key())), DatabaseStatus::Unreadable { .. }));
    assert!(matches!(database_status_while_open(&dir.0, &schema, Some(&wrong_key())), DatabaseStatus::Unreadable { .. }));
    assert_eq!(folder_hash(&dir), before);
    // Damaged.
    damage(&dir.join(DATABASE_FILE));
    let damaged = folder_hash(&dir);
    assert!(matches!(database_status(&dir.0, &schema, Some(&key())), DatabaseStatus::Unreadable { .. }));
    assert_eq!(folder_hash(&dir), damaged);
}

#[test]
fn a_key_changes_nothing_for_plain_records() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-status-plain");
    build_db(&dir.join(DATABASE_FILE), &migration_files(), 99, 2);
    let current = DatabaseStatus::Current { version: schema.latest() };
    assert_eq!(database_status(&dir.0, &schema, Some(&key())), current);
    assert_eq!(database_status(&dir.0, &schema, None), current);
    assert!(!records_encrypted_on_disk(&dir.0));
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

    // Without the key nothing is finished or changed.
    let before = folder_hash(&dir);
    assert!(matches!(database_status(&dir.0, &schema, None), DatabaseStatus::Unreadable { .. }));
    assert_eq!(folder_hash(&dir), before, "the check without a key changed the folder");
    assert!(matches!(database_status(&dir.0, &schema, Some(&wrong_key())), DatabaseStatus::Unreadable { .. }));
    assert_eq!(folder_hash(&dir), before, "the check with a wrong key changed the folder");

    assert_eq!(database_status(&dir.0, &schema, Some(&key())), DatabaseStatus::Current { version: schema.latest() });
    assert!(!check::has_pending_side(&target), "the log was not finished");
    assert_eq!(titles_with(&target, key()).unwrap().last().map(String::as_str), Some("Only in the log"));
}

#[test]
fn a_damaged_first_page_is_refused_like_a_wrong_key_and_not_changed() {
    let dir = TempFolder::new("enc-damaged");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    damage(&live);
    let bytes = fs::read(&live).unwrap();
    let refused = titles_with(&live, key()).unwrap_err();
    assert!(refused.contains("could not be opened with this key, or the file is damaged"), "{refused}");
    assert_eq!(fs::read(&live).unwrap(), bytes, "opening a damaged file changed it");
}

#[test]
fn a_damaged_page_after_the_first_fails_the_full_check() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-damaged-later");
    let backup = dir.join("backup.db");
    build_encrypted_db(&backup, 3, &key());
    let mut bytes = fs::read(&backup).unwrap();
    let last_page = bytes.len() - 4096;
    bytes[last_page + 100] ^= 0x01;
    fs::write(&backup, &bytes).unwrap();
    let data = TempFolder::new("enc-damaged-later-data");
    let error = check_backup(&data.0, &backup, &schema, Some(&key())).unwrap_err();
    assert!(error.contains("damaged") || error.contains("not a database"), "{error}");
    assert!(data.names().is_empty());
}

// ---------------------------------------------------------------------------
// Checking, staging and applying a restore.

#[test]
fn checking_an_encrypted_backup_needs_its_key_and_changes_nothing() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-check");
    let data = TempFolder::new("enc-check-data");
    let backup = dir.join("pitoolkit-backup-2026-11-28-101500.db");
    build_encrypted_db(&backup, 4, &key());
    let before = folder_hash(&dir);

    let info = check_backup(&data.0, &backup, &schema, Some(&key())).unwrap();
    assert!(info.encrypted);
    assert_eq!((info.schema_version, info.cases, info.contacts, info.invoices), (schema.latest(), 4, 1, 1));

    // Without a key: the same message as for any file that is not a database.
    assert_eq!(check_backup(&data.0, &backup, &schema, None).unwrap_err(), Problem::NotSqlite.message());
    let wrong = check_backup(&data.0, &backup, &schema, Some(&wrong_key())).unwrap_err();
    assert_eq!(wrong, Problem::NotSqlite.message());

    assert_eq!(folder_hash(&dir), before, "the backup was changed");
    assert!(data.names().is_empty(), "the check left {:?}", data.names());

    // A plain backup is checked as plain, key or not.
    let plain = make_backup(&dir, "plain.db", 99, 2);
    let info = check_backup(&data.0, &plain, &schema, Some(&key())).unwrap();
    assert!(!info.encrypted);
    assert_eq!(info.cases, 2);
}

#[test]
fn staging_an_encrypted_backup_with_a_wrong_key_or_damage_stages_nothing() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-stage-bad");
    let data = TempFolder::new("enc-stage-bad-data");
    build_encrypted_db(&data.join(DATABASE_FILE), 1, &key());
    let backup = dir.join("backup.db");
    build_encrypted_db(&backup, 3, &key());
    let before = folder_hash(&data);
    assert!(stage_restore(&data.0, &backup, &schema, Some(&wrong_key())).is_err());
    assert!(stage_restore(&data.0, &backup, &schema, None).is_err());
    damage(&backup);
    assert!(stage_restore(&data.0, &backup, &schema, Some(&key())).is_err());
    assert_eq!(folder_hash(&data), before);
    assert!(!restore_pending(&data.0));
}

#[test]
fn encrypted_records_refuse_a_plain_backup_unless_it_is_converted() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-stage-plain");
    let data = TempFolder::new("enc-stage-plain-data");
    build_encrypted_db(&data.join(DATABASE_FILE), 1, &key());
    let plain = make_backup(&dir, "plain.db", 99, 3);
    let before = folder_hash(&data);
    let refused = stage_restore(&data.0, &plain, &schema, Some(&key())).unwrap_err();
    assert!(refused.contains("not encrypted"), "{refused}");
    assert_eq!(folder_hash(&data), before);

    let info = stage_restore_converted(&data.0, &plain, None, &schema, Some(&key())).unwrap();
    assert!(info.encrypted);
    assert_eq!(info.cases, 3);
    let staged = data.join(STAGED_FILE);
    assert!(!check::is_plain_sqlite(&staged), "the staged copy is plain");
    assert_eq!(pending_restore_backup(&data.0).as_deref(), Some(&*plain.to_string_lossy()));

    let outcome = apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    let kept = format!("{KEPT_PREFIX}{STAMP}.db");
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept), "{outcome:?}");
    assert!(!check::is_plain_sqlite(&data.join(DATABASE_FILE)));
    assert!(!check::is_plain_sqlite(&data.join(&kept)), "the kept file should be the encrypted records");
    assert_eq!(titles_with(&data.join(DATABASE_FILE), key()).unwrap().len(), 3);
    assert!(unencrypted_copies(&data.0).unwrap().is_empty(), "nothing unencrypted was ever on disk");
}

#[test]
fn a_backup_made_with_another_key_is_restored_into_the_records_key() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-rekey");
    let data = TempFolder::new("enc-rekey-data");
    build_encrypted_db(&data.join(DATABASE_FILE), 1, &key());
    let backup = dir.join("backup.db");
    build_encrypted_db(&backup, 3, &wrong_key());
    let backup_bytes = fs::read(&backup).unwrap();

    // The wrong key for the backup, or none: nothing staged.
    let before = folder_hash(&data);
    assert!(stage_restore_converted(&data.0, &backup, Some(&key()), &schema, Some(&key())).is_err());
    assert!(stage_restore_converted(&data.0, &backup, None, &schema, Some(&key())).is_err());
    assert_eq!(folder_hash(&data), before);

    stage_restore_converted(&data.0, &backup, Some(&wrong_key()), &schema, Some(&key())).unwrap();
    assert_eq!(fs::read(&backup).unwrap(), backup_bytes, "the chosen backup was changed");
    apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    assert_eq!(titles_with(&data.join(DATABASE_FILE), key()).unwrap().len(), 3);
    assert!(titles_with(&data.join(DATABASE_FILE), wrong_key()).is_err());
}

#[test]
fn restoring_onto_encrypted_records_with_a_failure_at_any_step_changes_nothing() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-convert-restore-fail");
    let backup = dir.join("backup.db");
    build_encrypted_db(&backup, 3, &wrong_key());
    let backup_bytes = fs::read(&backup).unwrap();
    for step in [Step::Copy, Step::Export, Step::Check, Step::Compare, Step::Stage] {
        let data = TempFolder::new("enc-convert-restore-fail-data");
        build_encrypted_db(&data.join(DATABASE_FILE), 1, &key());
        let before = folder_hash(&data);
        let error =
            stage_converted_with(&data.0, &backup, Some(&wrong_key()), &schema, Some(&key()), &mut fails_at(step)).unwrap_err();
        assert!(error.contains("Nothing was changed"), "{step:?}: {error}");
        assert_eq!(folder_hash(&data), before, "{step:?} left the data folder changed");
        assert!(!restore_pending(&data.0));
        assert_eq!(titles_with(&data.join(DATABASE_FILE), key()).unwrap().len(), 1);
    }
    assert_eq!(fs::read(&backup).unwrap(), backup_bytes);
}

#[test]
fn applying_with_no_key_or_a_wrong_key_leaves_an_encrypted_restore_waiting() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-apply-bad");
    let data = TempFolder::new("enc-apply-bad-data");
    build_encrypted_db(&data.join(DATABASE_FILE), 1, &key());
    let backup = dir.join("backup.db");
    build_encrypted_db(&backup, 3, &key());
    stage_restore(&data.0, &backup, &schema, Some(&key())).unwrap();
    let before = folder_hash(&data);
    for attempt in [None, Some(wrong_key())] {
        let outcome = apply_pending_restore(&data.0, &schema, STAMP, attempt.as_ref()).unwrap();
        assert!(matches!(&outcome, RestoreOutcome::Failed { message, .. } if message.contains("nothing was changed")), "{outcome:?}");
        assert_eq!(folder_hash(&data), before);
        assert!(restore_pending(&data.0));
    }
    damage(&data.join(STAGED_FILE));
    let damaged = folder_hash(&data);
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    assert!(matches!(outcome, RestoreOutcome::Failed { .. }));
    assert_eq!(folder_hash(&data), damaged);
    assert_eq!(titles_with(&data.join(DATABASE_FILE), key()).unwrap().len(), 1);
}

#[test]
fn an_encrypted_backup_restores_onto_a_plain_install_and_the_plain_records_are_kept_as_by_any_restore() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-onto-plain");
    let data = TempFolder::new("enc-onto-plain-data");
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 2);
    // "Back up now" while encrypted: VACUUM INTO through the keyed pool.
    let source = dir.join(DATABASE_FILE);
    make_encrypted(&source, TITLE);
    let backup = dir.join("pitoolkit-backup-2026-11-28-101500.db");
    let (s, b) = (source.clone(), backup.clone());
    block(async move {
        let pool = open_records_pool(&s, &key(), app_migrations()).await.unwrap();
        sqlx::query("VACUUM INTO ?1").bind(b.to_string_lossy().into_owned()).execute(&pool).await.unwrap();
        pool.close().await;
    });
    assert_unreadable_bytes(&backup);

    let info = stage_restore(&data.0, &backup, &schema, Some(&key())).unwrap();
    assert!(info.encrypted);
    assert!(records_encrypted_on_disk(&data.0), "an encrypted restore is waiting");
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    // A restore, not the password being turned on: the plain records are
    // kept as before any restore, never as the copy that may be deleted.
    let kept = format!("{KEPT_PREFIX}{STAMP}.db");
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept), "{outcome:?}");
    assert_eq!(titles_with(&live, key()).unwrap(), vec![TITLE; 3]);
    assert_eq!(case_titles(&data.join(&kept)), vec!["Case 0", "Case 1"]);
    let plain = unencrypted_copies(&data.0).unwrap();
    assert_eq!(plain.iter().map(|k| (k.file_name.clone(), k.kind)).collect::<Vec<_>>(), vec![(kept.clone(), KeptKind::BeforeRestore)]);
    assert!(delete_unencrypted_copy(&data.0, &schema, &key(), &kept).unwrap_err().contains("not the unprotected copy"));
    assert!(data.join(&kept).exists());
}

#[test]
fn a_plain_backup_restores_plain_onto_an_encrypted_install_when_asked_to() {
    // Turning encryption off by restoring a plain backup: the staged copy is
    // plain, the encrypted records are kept as an ordinary kept file.
    let schema = app_schema();
    let dir = TempFolder::new("plain-onto-enc");
    let data = TempFolder::new("plain-onto-enc-data");
    let live = data.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let plain = make_backup(&dir, "plain.db", 99, 2);
    stage_restore(&data.0, &plain, &schema, None).unwrap();
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    let kept = format!("{KEPT_PREFIX}{STAMP}.db");
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept), "{outcome:?}");
    assert_eq!(case_titles(&live), vec!["Case 0", "Case 1"]);
    assert_eq!(titles_with(&data.join(&kept), key()).unwrap(), vec![TITLE; 3]);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    let kept_list = list_kept(&data.0).unwrap();
    assert!(kept_list[0].encrypted);
}

#[test]
fn a_failed_move_while_putting_encrypted_records_in_place_puts_the_plain_ones_back() {
    let schema = app_schema();
    let backup_dir = TempFolder::new("enc-move-fail-backup");
    let backup = backup_dir.join("backup.db");
    build_encrypted_db(&backup, 3, &key());
    for failing_move in [1, 2] {
        let data = TempFolder::new("enc-move-fail");
        let live = data.join(DATABASE_FILE);
        build_db(&live, &migration_files(), 99, 2);
        stage_restore(&data.0, &backup, &schema, Some(&key())).unwrap();
        let live_bytes = fs::read(&live).unwrap();
        let mut moves = 0;
        let outcome = apply_with(&data.0, &schema, STAMP, Some(&key()), &mut |from, to| {
            moves += 1;
            if moves == failing_move {
                Err(io::Error::other("failure made by the test"))
            } else {
                move_new(from, to)
            }
        })
        .unwrap();
        assert!(matches!(&outcome, RestoreOutcome::Failed { message, .. } if message.contains("Nothing was changed")), "{outcome:?}");
        assert_eq!(fs::read(&live).unwrap(), live_bytes, "the plain records were changed");
        assert!(restore_pending(&data.0), "the encrypted copy should still be waiting");
        assert!(unencrypted_copies(&data.0).unwrap().is_empty());
    }
}

// ---------------------------------------------------------------------------
// "Back up now" and the copy to a folder.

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
fn copying_encrypted_records_to_a_folder_gives_a_checked_encrypted_copy() {
    let schema = app_schema();
    let data = TempFolder::new("enc-copy");
    let folder = TempFolder::new("enc-copy-folder");
    let live = data.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let before = folder_hash(&data);

    assert!(copy_database_to_folder(&data.0, &folder.0, "a.db", &schema, None).is_err());
    assert!(copy_database_to_folder(&data.0, &folder.0, "b.db", &schema, Some(&wrong_key())).is_err());
    assert!(folder.names().is_empty(), "a refused copy left {:?}", folder.names());
    assert_eq!(folder_hash(&data), before);

    let saved = copy_database_to_folder(&data.0, &folder.0, "c.db", &schema, Some(&key())).unwrap();
    let copy = PathBuf::from(&saved.path);
    assert_eq!(folder.names(), vec!["c.db".to_string()]);
    assert_unreadable_bytes(&copy);
    assert_eq!(titles_with(&copy, key()).unwrap(), vec![TITLE; 3]);
    assert!(check_backup(&TempFolder::new("enc-copy-check").0, &copy, &schema, Some(&key())).unwrap().encrypted);

    damage(&live);
    assert!(copy_database_to_folder(&data.0, &folder.0, "d.db", &schema, Some(&key())).is_err());
    assert_eq!(folder.names(), vec!["c.db".to_string()]);
}

// ---------------------------------------------------------------------------
// Turning encryption on and off.

#[test]
fn turning_encryption_on_with_a_failure_at_any_step_leaves_the_plain_records_as_they_were() {
    let schema = app_schema();
    for step in [Step::Export, Step::Check, Step::Compare, Step::Stage] {
        let data = TempFolder::new("enc-on-fail");
        build_db(&data.join(DATABASE_FILE), &migration_files(), 99, 3);
        let before = folder_hash(&data);
        let error = convert_live_with(&data.0, &schema, None, Some((&key(), KEY_FILE_BYTES)), &mut fails_at(step)).unwrap_err();
        assert!(error.contains("Nothing was changed"), "{step:?}: {error}");
        assert_eq!(folder_hash(&data), before, "{step:?} changed the data folder: {:?}", data.names());
        assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    }
}

#[test]
fn turning_encryption_on_then_off_keeps_every_record_and_the_unencrypted_copy_until_it_is_deleted() {
    let schema = app_schema();
    let data = TempFolder::new("enc-on-off");
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 4);
    let plain_bytes = fs::read(&live).unwrap();

    // On.
    let info = stage_encryption(&data.0, &schema, &key(), KEY_FILE_BYTES).unwrap();
    assert!(info.encrypted);
    assert_eq!((info.cases, info.contacts, info.invoices), (4, 1, 1));
    assert_eq!(fs::read(&live).unwrap(), plain_bytes, "staging changed the records");
    assert!(stage_encryption(&data.0, &schema, &key(), KEY_FILE_BYTES).unwrap_err().contains("restore is waiting"));
    assert!(records_encrypted_on_disk(&data.0));
    let outcome = apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    let kept = format!("{UNENCRYPTED_KEPT_PREFIX}{STAMP}.db");
    assert!(matches!(&outcome, RestoreOutcome::Applied { kept_as: Some(k), .. } if *k == kept), "{outcome:?}");
    assert_unreadable_bytes(&live);
    assert_eq!(titles_with(&live, key()).unwrap(), vec!["Case 0", "Case 1", "Case 2", "Case 3"]);
    assert_eq!(fs::read(data.join(&kept)).unwrap(), plain_bytes, "the unencrypted copy is not the original file");
    assert_eq!(database_status(&data.0, &schema, Some(&key())), DatabaseStatus::Current { version: schema.latest() });
    assert!(stage_encryption(&data.0, &schema, &key(), KEY_FILE_BYTES).unwrap_err().contains("already encrypted"));

    // The unencrypted copy is reported until it is deleted, and only the right key deletes it.
    let copies = unencrypted_copies(&data.0).unwrap();
    assert_eq!(copies.iter().map(|k| k.file_name.as_str()).collect::<Vec<_>>(), vec![kept.as_str()]);
    assert!(delete_unencrypted_copy(&data.0, &schema, &wrong_key(), &kept).is_err());
    assert!(data.join(&kept).exists());
    delete_unencrypted_copy(&data.0, &schema, &key(), &kept).unwrap();
    assert!(!data.join(&kept).exists());
    assert!(unencrypted_copies(&data.0).unwrap().is_empty());
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);

    // Off.
    let info = stage_decryption(&data.0, &schema, &key()).unwrap();
    assert!(!info.encrypted);
    assert!(check::is_plain_sqlite(&data.join(STAGED_FILE)));
    apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    assert_eq!(case_titles(&live), vec!["Case 0", "Case 1", "Case 2", "Case 3"]);
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
    // The plain records pass today's backup check, with every record.
    let info = check_backup(&TempFolder::new("enc-on-off-check").0, &live, &schema, None).unwrap();
    assert_eq!((info.cases, info.contacts, info.invoices, info.encrypted), (4, 1, 1, false));
    // The encrypted records were kept as an ordinary kept file.
    let kept_list = list_kept(&data.0).unwrap();
    assert_eq!(kept_list.len(), 1);
    assert!(kept_list[0].file_name.starts_with(KEPT_PREFIX) && kept_list[0].encrypted);
    // Plain records: nothing to delete, and a key cannot be used to pretend otherwise.
    assert!(delete_unencrypted_copy(&data.0, &schema, &key(), &kept).is_err());
}

#[test]
fn turning_encryption_off_with_a_wrong_key_a_damaged_file_or_a_failure_at_any_step_changes_nothing() {
    let schema = app_schema();
    let data = TempFolder::new("enc-off-fail");
    let live = data.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let before = folder_hash(&data);
    assert!(stage_decryption(&data.0, &schema, &wrong_key()).is_err());
    assert_eq!(folder_hash(&data), before);
    for step in [Step::Export, Step::Check, Step::Compare, Step::Stage] {
        let error = convert_live_with(&data.0, &schema, Some(&key()), None, &mut fails_at(step)).unwrap_err();
        assert!(error.contains("Nothing was changed"), "{step:?}: {error}");
        assert_eq!(folder_hash(&data), before, "{step:?} changed the data folder: {:?}", data.names());
    }
    assert_eq!(titles_with(&live, key()).unwrap(), vec![TITLE; 3]);
    // The pool's last connection may still be closing (on Windows it can
    // hold the log for a moment): let it finish before the folder is judged.
    settle(&live);
    damage(&live);
    let damaged = folder_hash(&data);
    assert!(stage_decryption(&data.0, &schema, &key()).is_err());
    assert_eq!(folder_hash(&data), damaged);
}

#[test]
fn a_record_written_during_the_export_is_noticed_and_nothing_is_staged() {
    let schema = app_schema();
    let data = TempFolder::new("enc-on-race");
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 2);
    let writer = live.clone();
    // A write that slips in after the export, before the copy is compared.
    let error = convert_live_with(&data.0, &schema, None, Some((&key(), KEY_FILE_BYTES)), &mut |step| {
        if step == Step::Check {
            add_case(&writer, "Written during the export");
        }
        Ok(())
    })
    .unwrap_err();
    assert!(error.contains("changed while they were being copied"), "{error}");
    assert!(!restore_pending(&data.0));
    assert_eq!(case_titles(&live).len(), 3);
}

// ---------------------------------------------------------------------------
// The key never reaches a log or a message.

/// Every log line written while the tests run, from any crate (sqlx included).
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

/// The key in each form it could be written in: its bytes, and hex either case.
fn key_forms(bytes: &[u8; 32]) -> Vec<Vec<u8>> {
    let upper: String = bytes.iter().map(|b| format!("{b:02X}")).collect();
    vec![bytes.to_vec(), upper.clone().into_bytes(), upper.to_lowercase().into_bytes(), upper[..16].as_bytes().to_vec()]
}

#[test]
fn no_log_line_or_message_holds_the_key() {
    if log::set_logger(&Capture).is_ok() {
        log::set_max_level(log::LevelFilter::Trace);
    }
    let schema = app_schema();
    let dir = TempFolder::new("enc-no-key");
    let data = TempFolder::new("enc-no-key-data");
    let live = data.join(DATABASE_FILE);
    let mut messages = Vec::new();

    // Plain records, and every keyed path, right key and wrong, through to failures.
    build_db(&live, &migration_files(), 99, 2);
    messages.push(stage_encryption(&data.0, &schema, &key(), KEY_FILE_BYTES).map(|i| format!("{i:?}")).unwrap_or_else(|e| e));
    messages.push(format!("{:?}", apply_pending_restore(&data.0, &schema, STAMP, Some(&wrong_key()))));
    messages.push(format!("{:?}", apply_pending_restore(&data.0, &schema, STAMP, Some(&key()))));
    for k in [key(), wrong_key()] {
        messages.push(format!("{:?}", database_status(&data.0, &schema, Some(&k))));
        messages.push(titles_with(&live, k.duplicate()).map(|t| t.join(",")).unwrap_or_else(|e| e));
        messages.push(check_backup(&dir.0, &live, &schema, Some(&k)).map(|i| format!("{i:?}")).unwrap_or_else(|e| e));
        messages.push(stage_decryption(&data.0, &schema, &k).map(|i| format!("{i:?}")).unwrap_or_else(|e| e));
        messages.push(cancel_pending_restore(&data.0).err().unwrap_or_default());
        let copy = format!("{UNENCRYPTED_KEPT_PREFIX}{STAMP}.db");
        messages.push(delete_unencrypted_copy(&data.0, &schema, &k, &copy).map(|()| String::new()).unwrap_or_else(|e| e));
        let folder = TempFolder::new("enc-no-key-folder");
        messages.push(copy_database_to_folder(&data.0, &folder.0, "x.db", &schema, Some(&k)).map(|s| s.path).unwrap_or_else(|e| e));
    }
    damage(&live);
    messages.push(format!("{:?}", database_status(&data.0, &schema, Some(&key()))));
    messages.push(titles_with(&live, key()).unwrap_err());

    assert!(messages.iter().any(|m| m.contains("could not be opened with this key")), "{messages:#?}");
    let lines = LOG_LINES.lock().unwrap().clone();
    for text in messages.iter().chain(lines.iter()) {
        for secret in [TEST_KEY, OTHER_KEY] {
            for form in key_forms(&secret) {
                assert!(!contains(text.as_bytes(), &form), "the key appears in: {text}");
            }
        }
    }
}

// ---------------------------------------------------------------------------
// The crypto library.

extern "C" {
    /// OpenSSL's own description of itself (`crypto.h`), linked in with SQLCipher.
    fn OpenSSL_version(kind: std::os::raw::c_int) -> *const std::os::raw::c_char;
}

/// What OpenSSL says about itself: its version, the flags it was compiled
/// with, and the processor features it found (`OPENSSL_VERSION`,
/// `OPENSSL_CFLAGS`, `OPENSSL_CPU_INFO`).
fn openssl_says(kind: i32) -> String {
    // A read-only call that returns a pointer to a static string.
    unsafe { std::ffi::CStr::from_ptr(OpenSSL_version(kind)) }.to_string_lossy().into_owned()
}

#[test]
fn sqlcipher_uses_openssl_with_its_processor_specific_routines() {
    let (version, cflags, cpu) = (openssl_says(0), openssl_says(1), openssl_says(9));
    // Shown in the test output (`--show-output`), so the build log says what was built.
    println!("SQLCipher {}; {version}; {cpu}", sqlcipher_version().unwrap_or_default());
    println!("{cflags}");
    assert!(version.starts_with("OpenSSL 3."), "{version}");
    // OpenSSL built with `no-asm` has no processor detection at all and
    // says "CPUINFO: N/A"; only the assembly build reports what it found.
    #[cfg(any(target_arch = "x86_64", target_arch = "aarch64"))]
    {
        assert!(cpu.starts_with("CPUINFO: OPENSSL_") && !cpu.contains("N/A"), "OpenSSL was built without its assembly routines: {cpu}");
        assert!(!cflags.contains("OPENSSL_NO_ASM"), "{cflags}");
    }
    #[cfg(target_arch = "x86_64")]
    {
        // Bit 57 of OPENSSL_ia32cap is the processor's AES instructions (AES-NI).
        let caps = cpu.split("OPENSSL_ia32cap=0x").nth(1).and_then(|rest| rest.split(':').next()).unwrap_or_default();
        let caps = u64::from_str_radix(caps, 16).unwrap_or(0);
        println!("AES-NI {}", if caps & (1 << 57) != 0 { "in use" } else { "not offered by this processor" });
    }
}

// ---------------------------------------------------------------------------
// Fixtures that must open forever.

/// The key of the files in `tests/fixtures/`. Made up and public, like the
/// files themselves, which hold only fictional records.
const FIXTURE_KEY: [u8; 32] = *b"example.com fixture key, public!";
const FIXTURE_TITLES: [&str; 3] =
    ["Example Holdings surveillance", "Northwind Traders background check", "Contoso service of process"];

fn fixture_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures")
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

/// `encrypted-openssl.db`: a minimal SQLCipher 4 file (one `cases` table),
/// written by SQLCipher 4.5.7 with OpenSSL, and also read by SQLCipher 4.20
/// when it was written. The records-file fixture is in `tests/saved_records.rs`.
#[test]
fn the_minimal_encrypted_fixture_still_opens_with_its_key_only() {
    let fixture = fixture_dir().join("encrypted-openssl.db");
    // A copy, so nothing can change the fixture itself.
    let dir = TempFolder::new("enc-fixture");
    let copy = dir.join("fixture.db");
    fs::copy(&fixture, &copy).unwrap();
    let bytes = fs::read(&copy).unwrap();
    assert!(!bytes.starts_with(b"SQLite format 3\0"));
    assert!(!contains(&bytes, FIXTURE_TITLES[0].as_bytes()) && !contains(&bytes, &FIXTURE_KEY));

    let (provider, titles) = read_fixture(&copy, FIXTURE_KEY).unwrap_or_else(|e| panic!("{}: {e}", fixture.display()));
    assert_eq!(provider, "openssl");
    assert_eq!(titles, FIXTURE_TITLES);
    assert!(read_fixture(&copy, OTHER_KEY).is_err(), "it opened with a wrong key");
    assert!(read_without_key(&copy).is_err());
    assert_eq!(fs::read(&copy).unwrap(), bytes, "reading it changed it");
}

/// Writes a new `tests/fixtures/encrypted-openssl.db`. Only if the format
/// ever has to be shown again from scratch: the committed file must stay
/// exactly as it was written. `cargo test -- --ignored write_minimal_encrypted_fixture`.
#[test]
#[ignore = "writes into the source tree; run by hand only"]
fn write_minimal_encrypted_fixture() {
    let target = fixture_dir().join("encrypted-openssl.db");
    assert!(!target.exists(), "{} exists and is never replaced", target.display());
    let dir = TempFolder::new("enc-fixture-write");
    let path = dir.join("fixture.db");
    let written = path.clone();
    block(async move {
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
        conn.close().await.unwrap();
    });
    assert_eq!(dir.names(), vec!["fixture.db".to_string()]);
    fs::copy(&path, target).unwrap();
}

/// A stop (the app closed, a power cut) while turning the password off
/// leaves a whole plain copy of the records under PIToolkit's working name.
/// The next start removes it, and every other working copy, before anything
/// else; while the records file is missing, nothing is removed.
#[test]
fn a_stop_while_decrypting_leaves_a_plain_copy_that_the_next_start_removes() {
    let data = TempFolder::new("stop-decrypt");
    let schema = app_schema();
    let live = data.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let stopped = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = convert_live_with(&data.0, &schema, Some(&key()), None, &mut |s| {
            if s == Step::Compare {
                panic!("stopped here for a test")
            }
            Ok(())
        });
    }));
    assert!(stopped.is_err());
    let left = data.join(CONVERT_COPY);
    assert!(left.exists() && check::is_plain_sqlite(&left), "{:?}", data.names());
    for name in [CHECK_COPY, STAGING_PARTIAL, BACKUP_COPY, STARTUP_COPY] {
        fs::copy(&left, data.join(name)).unwrap();
    }
    fs::write(side_file(&data.join(BACKUP_COPY), "-journal"), b"left by a stop").unwrap();

    // The records file missing: nothing is removed, and all of it is counted.
    let away = TempFolder::new("stop-decrypt-away");
    fs::rename(&live, away.join("held.db")).unwrap();
    assert_eq!(remove_working_copies(&data.0), WorkingCopies { removed: 0, left: 6 });
    assert_eq!(working_copies_left(&data.0), 6);
    assert!(left.exists());
    fs::rename(away.join("held.db"), &live).unwrap();

    assert_eq!(remove_working_copies(&data.0), WorkingCopies { removed: 6, left: 0 });
    assert_eq!(data.names(), vec![DATABASE_FILE.to_string()]);
    assert_eq!(working_copies_left(&data.0), 0);
    assert_eq!(titles_with(&live, key()).unwrap(), vec![TITLE; 3]);
    assert_eq!(remove_working_copies(&data.0), WorkingCopies::default());
}

// ---------------------------------------------------------------------------
// The SQLCipher release this build pins, and what changed since 4.5.7.

/// SQLCipher, SQLite and OpenSSL as this build has them, read from the engine
/// itself on a keyed connection.
fn engine_versions() -> (String, String, String, String) {
    let dir = TempFolder::new("enc-versions");
    let path = dir.join("versions.db");
    block(async move {
        let options = SqliteConnectOptions::new().filename(&path).create_if_missing(true).disable_statement_logging();
        let mut conn = check::connect_keyed(options, Some(&key().pragma_value())).await.unwrap();
        let mut answers = Vec::new();
        for sql in ["PRAGMA cipher_version", "SELECT sqlite_version()", "PRAGMA cipher_provider", "PRAGMA cipher_provider_version"] {
            answers.push(sqlx::query_scalar::<_, String>(sql).fetch_one(&mut conn).await.unwrap());
        }
        conn.close().await.unwrap();
        (answers[0].clone(), answers[1].clone(), answers[2].clone(), answers[3].clone())
    })
}

/// The OpenSSL release the Windows app links, built from its official
/// tarball by `.github/actions/openssl` (which sets `OPENSSL_NO_VENDOR`).
fn official_openssl_release() -> &'static str {
    include_str!("../../../../.github/actions/openssl/release.env")
        .lines()
        .find_map(|l| l.strip_prefix("OPENSSL_VERSION="))
        .expect("release.env names OPENSSL_VERSION")
}

/// Any other build (a developer's tests, on Linux for one) compiles OpenSSL
/// with the `openssl-src` crate instead. `openssl-sys` accepts only its
/// 300.x releases, whose newest 3.5 LTS build is 300.5.5 (OpenSSL 3.5.5),
/// pinned in the lock files. Still a supported series, but not its newest
/// patch release: the app itself never ships with it.
const VENDORED_OPENSSL: &str = "3.5.5";

/// Pinned on purpose: a change of SQLCipher, SQLite or OpenSSL must be a
/// decision, made with `patched/libsqlite3-sys/README.md`,
/// `.github/actions/openssl/release.env`, `licenses/` and the Licences page,
/// and never arrive unnoticed through a lock file.
#[test]
fn the_engine_is_the_sqlcipher_release_this_build_pins() {
    let (cipher, sqlite, provider, provider_version) = engine_versions();
    let official = option_env!("OPENSSL_NO_VENDOR").is_some_and(|v| v != "0");
    let openssl = if official { official_openssl_release() } else { VENDORED_OPENSSL };
    println!(
        "SQLCipher {cipher}; SQLite {sqlite}; provider {provider}, {provider_version} ({})",
        if official { "the official release the app ships with" } else { "openssl-src, for tests only" }
    );
    assert_eq!(cipher, "4.20.0 community");
    assert_eq!(sqlite, "3.54.1");
    assert_eq!(sqlcipher_version().as_deref(), Some("4.20.0 community"));
    assert_eq!(provider, "openssl");
    // The 3.5 long-term-support series, supported until 8 April 2030.
    assert!(openssl.starts_with("3.5."), "{openssl}");
    assert!(provider_version.starts_with(&format!("OpenSSL {openssl} ")), "{provider_version}, expected {openssl}");
}

/// SQLCipher 4.7 refuses any statement that reads an encrypted file, even
/// `SELECT 1`, until the key is set (4.5.7 answered it). Every connection
/// the app makes sends the key first, then checks `PRAGMA cipher_version`
/// answers before it reads anything, so its sequences are unaffected.
#[test]
fn nothing_reads_encrypted_records_before_the_key_and_the_app_always_keys_first() {
    let dir = TempFolder::new("enc-before-key");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    let path = live.clone();
    let (unkeyed, keyed) = block(async move {
        let options = SqliteConnectOptions::new().filename(&path).read_only(true).disable_statement_logging();
        let mut conn = options.clone().connect().await.unwrap();
        let unkeyed = sqlx::query_scalar::<_, i64>("SELECT 1").fetch_one(&mut conn).await.map_err(|e| e.to_string());
        let _ = conn.close().await;
        // The app's way: the key, then the guard, then the first read.
        let mut conn = check::connect_keyed(options, Some(&key().pragma_value())).await.unwrap();
        let one = sqlx::query_scalar::<_, i64>("SELECT 1").fetch_one(&mut conn).await.unwrap();
        let cases = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM cases").fetch_one(&mut conn).await.unwrap();
        conn.close().await.unwrap();
        (unkeyed, (one, cases))
    });
    let refused = unkeyed.unwrap_err();
    assert!(refused.contains("file is not a database"), "SQLCipher said: {refused}");
    assert_eq!(keyed, (1, 3));
    // The guard itself: on a keyed connection SQLCipher answers it, and a
    // connection where it would not answer is never used with a key.
    let path = live.clone();
    let answered = block(async move {
        let options = SqliteConnectOptions::new().filename(&path).read_only(true).disable_statement_logging();
        let mut conn = options.pragma("key", key().pragma_value().as_str().to_owned()).connect().await.unwrap();
        let answered = check::confirm_sqlcipher(&mut conn).await.is_ok();
        let _ = conn.close().await;
        answered
    });
    assert!(answered);
}

/// SQLCipher 4.7 reports errors from `sqlcipher_export` that earlier
/// releases could let pass. `sqlcipher_export` itself must fail on records
/// with a damaged page, and the app's copy (which also reads every table
/// before and after) must fail, leave nothing behind, and leave the records
/// as they were.
#[test]
fn an_export_from_damaged_records_fails_and_leaves_nothing_behind() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-export-damaged");
    let source = dir.join("records.db");
    build_encrypted_db(&source, 40, &key());
    let mut bytes = fs::read(&source).unwrap();
    // Page 2 is a table's root in every records file, so the export reads it.
    bytes[4096 + 100] ^= 0x01;
    fs::write(&source, &bytes).unwrap();
    let (from, to) = (source.clone(), dir.join("direct.db"));
    let direct = block(async move {
        let options = SqliteConnectOptions::new().filename(&from).create_if_missing(true).disable_statement_logging();
        let mut conn = check::connect_keyed(options, Some(&key().pragma_value())).await.unwrap();
        sqlx::query("ATTACH DATABASE ?1 AS converted KEY ''")
            .bind(to.to_string_lossy().into_owned())
            .execute(&mut conn)
            .await
            .unwrap();
        let exported = sqlx::query("SELECT sqlcipher_export('converted')").fetch_all(&mut conn).await.map(|_| ());
        let _ = conn.close().await;
        exported.map_err(|e| e.to_string())
    });
    let error = direct.unwrap_err();
    assert!(error.contains("malformed") || error.contains("not a database"), "{error}");
    let _ = fs::remove_file(dir.join("direct.db"));
    for dest_key in [None, Some(wrong_key())] {
        let dest = dir.join("copy.db");
        let error = export_checked(&source, Some(&key()), &dest, dest_key.as_ref(), &schema, &mut |_| Ok(())).unwrap_err();
        println!("export refused: {error}");
        assert!(!dest.exists(), "a copy was left behind");
        assert_eq!(fs::read(&source).unwrap(), bytes, "the export changed the records");
    }
    assert!(!dir.names().iter().any(|n| n.starts_with("copy.db")), "{:?}", dir.names());
}

// SQLCipher's own log. Since 4.6 it writes warnings to stderr unless told
// not to; a test cannot capture what C code writes there, so each case runs
// in a new process of this test program and its output is read here.

/// Runs the ignored test `name` below on its own in a new process, and
/// returns everything it wrote to stdout and stderr.
fn output_of_child(name: &str) -> String {
    let out = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", &format!("tests::encrypted::{name}"), "--ignored", "--nocapture", "--test-threads", "1"])
        .output()
        .unwrap();
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    assert!(out.status.success() && text.contains("1 passed"), "{name} failed:\n{text}");
    text
}

/// SQLCipher's log lines: a time, then the level and the source
/// ("2026-11-29 01:21:59.072: ERROR CORE sqlcipher_page_cipher: …").
fn sqlcipher_log_lines(output: &str) -> Vec<&str> {
    output
        .lines()
        .filter(|l| [": TRACE ", ": DEBUG ", ": INFO ", ": WARN ", ": ERROR "].iter().any(|level| l.contains(level)))
        .collect()
}

fn every_key_form_absent(output: &str) {
    for k in [TEST_KEY, OTHER_KEY] {
        let hex: String = k.iter().map(|b| format!("{b:02x}")).collect();
        for form in [hex.clone(), hex.to_uppercase(), String::from_utf8_lossy(&k).into_owned()] {
            assert!(!output.contains(&form[..16]), "key material in the output");
        }
    }
}

/// Every way the app meets a wrong key: the pool, the start-up check, the
/// backup check, and turning the password off.
fn wrong_key_everywhere() {
    let schema = app_schema();
    let dir = TempFolder::new("enc-quiet");
    let live = dir.join(DATABASE_FILE);
    make_encrypted(&live, TITLE);
    assert!(titles_with(&live, wrong_key()).is_err());
    assert!(matches!(database_status(&dir.0, &schema, Some(&wrong_key())), DatabaseStatus::Unreadable { .. }));
    let other = TempFolder::new("enc-quiet-check");
    assert!(check_backup(&other.0, &live, &schema, Some(&wrong_key())).is_err());
    assert!(stage_decryption(&dir.0, &schema, &wrong_key()).is_err());
}

/// Turns SQLCipher's log on at warning level, as 4.6 and later do unless
/// the build says otherwise. The level is one setting for the whole program.
fn turn_sqlcipher_logging_on() {
    block(async {
        let mut conn = SqliteConnectOptions::new().filename(":memory:").disable_statement_logging().connect().await.unwrap();
        let level: String = sqlx::query_scalar("PRAGMA cipher_log_level = WARN").fetch_one(&mut conn).await.unwrap();
        assert_eq!(level, "WARN");
        conn.close().await.unwrap();
    });
}

#[test]
#[ignore = "run in its own process by sqlcipher_writes_nothing_on_a_wrong_key"]
fn child_meets_a_wrong_key_everywhere() {
    wrong_key_everywhere();
}

#[test]
#[ignore = "run in its own process by sqlcipher_writes_nothing_on_a_wrong_key"]
fn child_meets_a_wrong_key_everywhere_with_the_log_on() {
    turn_sqlcipher_logging_on();
    wrong_key_everywhere();
}

/// The build sets SQLCipher's default log level to none
/// (`patched/libsqlite3-sys`). Without that, as with libsqlite3-sys 0.40,
/// this test fails: then send `PRAGMA cipher_log_level = NONE` on every
/// connection instead.
#[test]
fn sqlcipher_writes_nothing_on_a_wrong_key() {
    // The control: the same steps with SQLCipher's log on do write to
    // stderr, so the capture works and the test can fail.
    let noisy = output_of_child("child_meets_a_wrong_key_everywhere_with_the_log_on");
    let lines = sqlcipher_log_lines(&noisy);
    assert!(lines.iter().any(|l| l.contains("hmac check failed")), "the control printed no SQLCipher log line:\n{noisy}");
    every_key_form_absent(&noisy);

    // As built: nothing.
    let quiet = output_of_child("child_meets_a_wrong_key_everywhere");
    assert_eq!(sqlcipher_log_lines(&quiet), Vec::<&str>::new(), "{quiet}");
    assert!(!quiet.to_ascii_lowercase().contains("hmac"), "{quiet}");
    every_key_form_absent(&quiet);
}

// ---------------------------------------------------------------------------
// Opening the records never makes them.

/// The fourth review: the shell opens existing encrypted records with this,
/// and a file that went (or was emptied) a moment before must be refused,
/// never made anew with the records' key.
#[test]
fn opening_existing_records_refuses_a_missing_or_empty_file_and_makes_nothing() {
    for emptied in [false, true] {
        let dir = TempFolder::new("open-never-makes");
        let live = dir.join(DATABASE_FILE);
        if emptied {
            fs::write(&live, b"").unwrap();
        }
        let before = folder_hash(&dir);
        for with_migrations in [false, true] {
            let path = live.clone();
            let opened = block(async move {
                let pool = if with_migrations {
                    open_records_pool(&path, &key(), app_migrations()).await
                } else {
                    open_records_pool_as_they_are(&path, &key()).await
                };
                pool.map(|p| drop(p))
            });
            let message = opened.unwrap_err();
            assert!(message.contains("missing or empty"), "{message}");
            assert!(folder_hash(&dir) == before, "emptied {emptied}: a records file was made");
        }
    }
}

/// The re-read after the fourth review: turning the password on or off
/// checks that the records file is there, then opens it to copy it. If it
/// goes in that moment, the copy must fail, never make a new, empty records
/// file in its place.
#[test]
fn a_records_file_that_goes_before_it_is_copied_is_never_made_anew() {
    let dir = TempFolder::new("export-never-makes");
    let live = dir.join(DATABASE_FILE);
    let copy = dir.join("pitoolkit-converting.db");
    for to in [Some(key()), None] {
        let from = if to.is_some() { None } else { Some(key()) };
        let got = export_checked(&live, from.as_ref(), &copy, to.as_ref(), &app_schema(), &mut |_| Ok(()));
        assert!(got.is_err());
        assert!(!live.exists(), "a records file was made where the records were");
        assert!(!copy.exists());
    }
}

/// The same review: if the records file goes after it was copied but before
/// the copy is finished, the whole copy is kept (the switch then gives it a
/// kept name, below): it could be the only copy left.
#[test]
fn a_whole_copy_is_kept_when_the_records_file_goes_while_it_is_checked() {
    let dir = TempFolder::new("export-keeps-copy");
    let away = TempFolder::new("export-keeps-copy-away");
    let live = dir.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 2);
    let copy = dir.join("pitoolkit-converting.db");
    let held = away.join("held.db");
    let got = export_checked(&live, None, &copy, Some(&key()), &app_schema(), &mut |step| {
        if step == Step::Compare {
            // Windows may hold a file just closed for a moment.
            for _ in 0..50 {
                match fs::rename(&live, &held) {
                    Err(e) if e.kind() == io::ErrorKind::PermissionDenied => std::thread::sleep(std::time::Duration::from_millis(100)),
                    other => return other,
                }
            }
            return fs::rename(&live, &held);
        }
        Ok(())
    });
    assert!(got.is_err());
    assert!(!live.exists(), "nothing made in its place");
    assert!(fs::metadata(&copy).unwrap().len() > 0, "the whole copy is kept");
    // And it is kept at the next start too, while the records file is missing.
    remove_working_copies(&dir.0);
    assert!(copy.exists());
}

/// Moves `from` to `to`, waiting a moment while Windows still holds a file just closed.
fn move_patiently(from: &Path, to: &Path) -> io::Result<()> {
    for _ in 0..50 {
        match fs::rename(from, to) {
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied => std::thread::sleep(std::time::Duration::from_millis(100)),
            other => return other,
        }
    }
    fs::rename(from, to)
}

/// Turning the password on or off while a security program takes the
/// records file: the whole copy made of them is kept under a kept name, is
/// listed, says so, and is still there at the second and third start (after
/// the SQL plugin made new records on an install with no sign of a password).
/// Both where the check fails and where staging fails.
#[test]
fn a_copy_kept_when_the_records_file_goes_during_a_switch_is_listed_and_never_removed() {
    for to_plain in [false, true] {
        for at in [Step::Compare, Step::Stage] {
            let dir = TempFolder::new("switch-keeps-copy");
            let away = TempFolder::new("switch-keeps-copy-away");
            let live = dir.join(DATABASE_FILE);
            if to_plain {
                build_encrypted_db(&live, 2, &key());
            } else {
                build_db(&live, &migration_files(), 99, 2);
            }
            let held = away.join("held.db");
            let (from, to) = if to_plain { (Some(key()), None) } else { (None, Some(key())) };
            let to = to.as_ref().map(|k| (k, KEY_FILE_BYTES));
            if at == Step::Stage {
                // Staging itself fails: its note cannot be written.
                fs::create_dir(dir.join("pitoolkit-restore-staged.txt")).unwrap();
            }
            let (l, h) = (live.clone(), held.clone());
            let message = convert_live_with(&dir.0, &app_schema(), from.as_ref(), to, &mut |step| {
                if step == at {
                    settle(&l);
                    move_patiently(&l, &h)?;
                }
                Ok(())
            })
            .unwrap_err();
            let case = format!("to_plain {to_plain}, {at:?}");
            assert!(!message.contains("Nothing was changed") && !message.contains("as they were"), "{case}: {message}");
            assert!(message.contains("no longer where PIToolkit keeps it"), "{case}: {message}");
            assert!(message.contains("has been kept") && message.contains("listed in Settings"), "{case}: {message}");
            let kept = list_kept(&dir.0).unwrap();
            assert_eq!(kept.len(), 1, "{case}: {:?}", dir.names());
            assert!(message.contains(&format!("\"{}\"", kept[0].file_name)), "{case}: {message}");
            assert_eq!(kept[0].encrypted, !to_plain, "{case}");
            // An encrypted copy has the key file that opens it beside it, and says so.
            assert_eq!(kept[0].has_key_file, !to_plain, "{case}");
            assert_eq!(message.contains("opens with the password you just chose"), !to_plain, "{case}: {message}");
            if !to_plain {
                assert_eq!(fs::read(dir.join(&format!("{}.key", kept[0].file_name))).unwrap(), KEY_FILE_BYTES);
            }
            let path = dir.join(&kept[0].file_name);
            let titles = if to_plain { case_titles(&path) } else { titles_with(&path, key()).unwrap() };
            assert_eq!(titles.len(), 2, "{case}");
            let _ = fs::remove_dir(dir.join("pitoolkit-restore-staged.txt"));
            // The first start, with the records file still away.
            remove_working_copies(&dir.0);
            assert!(path.is_file(), "{case}: first start {:?}", dir.names());
            // New, empty records (the SQL plugin), then the second and third starts.
            build_db(&live, &migration_files(), 99, 0);
            for start in [2, 3] {
                remove_working_copies(&dir.0);
                assert!(path.is_file(), "{case}: start {start} {:?}", dir.names());
                assert_eq!(list_kept(&dir.0).unwrap().len(), 1, "{case}: start {start}");
            }
        }
    }
}

/// Turning the password on while the records file goes, and writing the key
/// file beside the copy fails part-way (the disk is full): the partial key
/// file is removed, and the copy still gets a kept name, so it is listed and
/// is never removed at the next two starts. It opens with the records key,
/// which the recovery key the PI was just shown unwraps.
#[test]
fn a_copy_whose_key_file_could_not_be_written_is_still_kept_and_listed() {
    let dir = TempFolder::new("keep-copy-key-fails");
    let copy = dir.join(CONVERT_COPY);
    build_encrypted_db(&copy, 2, &key());
    let half_then_full = |path: &Path, bytes: &[u8]| {
        fs::write(path, &bytes[..bytes.len() / 2])?;
        Err(io::Error::other("the disk is full"))
    };
    let kept = keep_whole_copy(&dir.0, &copy, Some(KEY_FILE_BYTES), half_then_full);
    assert!(matches!(kept, Some((_, false))), "{kept:?} {:?}", dir.names());
    assert!(!dir.names().iter().any(|n| n.ends_with(COMPANION_KEY_SUFFIX)), "a partial key file is left: {:?}", dir.names());
    let listed = list_kept(&dir.0).unwrap();
    assert_eq!(listed.len(), 1, "{:?}", dir.names());
    assert!(listed[0].encrypted && !listed[0].has_key_file, "{listed:?}");
    let path = dir.join(&listed[0].file_name);
    assert_eq!(titles_with(&path, key()).unwrap().len(), 2);
    // The next two starts: nothing shows a password was set, so the SQL
    // plugin makes new records at the first.
    let live = dir.join(DATABASE_FILE);
    remove_working_copies(&dir.0);
    build_db(&live, &migration_files(), 99, 0);
    remove_working_copies(&dir.0);
    assert!(path.is_file(), "{:?}", dir.names());
    assert_eq!(list_kept(&dir.0).unwrap().len(), 1, "{:?}", dir.names());
}

// ---------------------------------------------------------------------------
// The start-up check at every level, plain and protected.

/// Runs `sql` on the records at `path` as a database browser would (foreign
/// keys off), with `key` when they are protected.
fn edit_outside(path: &Path, key: Option<&RecordsKey>, sql: &[String]) {
    let (path, key, sql) = (path.to_path_buf(), key.map(RecordsKey::pragma_value), sql.to_vec());
    block(async move {
        let options = sqlx::sqlite::SqliteConnectOptions::new().filename(&path).foreign_keys(false).disable_statement_logging();
        let mut conn = check::connect_keyed(options, key.as_ref()).await.unwrap();
        for statement in &sql {
            sqlx::query(statement).execute(&mut conn).await.unwrap_or_else(|e| panic!("{statement}: {e}"));
        }
        sqlx::Connection::close(conn).await.unwrap();
    });
}

/// A table the check expects at `level` that the step to `level` (or the
/// last step before it that made one) brought in.
fn newest_table_at(level: i64) -> String {
    let schema = app_schema();
    let expected = schema.tables_up_to(level);
    let mut at = level;
    loop {
        let new: Vec<String> = schema.tables_up_to(at).difference(&schema.tables_up_to(at - 1)).cloned().collect();
        if let Some(table) = new.into_iter().find(|t| expected.contains(t)) {
            return table;
        }
        at -= 1;
    }
}

#[test]
fn the_start_up_check_gives_the_right_answer_at_every_level_plain_and_protected_healthy_and_damaged() {
    let schema = app_schema();
    let list = migration_files();
    assert_eq!(schema.latest(), list.last().unwrap().0);
    for level in 1..=schema.latest() {
        let healthy = if level == schema.latest() {
            DatabaseStatus::Current { version: level }
        } else {
            DatabaseStatus::Older { version: level, app_version: schema.latest() }
        };
        let source = TempFolder::new(&format!("every-level-source-{level}"));
        let plain_source = source.join("plain.db");
        build_db(&plain_source, &list, level, 2);
        let protected_source = source.join("protected.db");
        export_checked(&plain_source, None, &protected_source, Some(&key()), &schema, &mut |_| Ok(())).unwrap();

        // Each damage, made the same way to the plain and the protected file.
        let table = newest_table_at(level);
        let mut damages: Vec<(String, Vec<String>, fn(&DatabaseStatus, i64) -> bool)> = vec![
            ("healthy".into(), vec![], |_, _| true),
            (
                format!("without the table {table}"),
                vec![format!("DROP TABLE \"{table}\"")],
                |s, _| matches!(s, DatabaseStatus::Unreadable { message } if message.contains("not a database PIToolkit can read")),
            ),
            (
                "with its last step changed".into(),
                vec![format!("UPDATE _sqlx_migrations SET checksum = x'00' WHERE version = {level}")],
                |s, level| *s == DatabaseStatus::Changed { version: level },
            ),
            (
                "with its last step unfinished".into(),
                vec![format!("UPDATE _sqlx_migrations SET success = 0 WHERE version = {level}")],
                |s, level| *s == DatabaseStatus::Changed { version: level },
            ),
            (
                "from a newer version".into(),
                vec![format!(
                    "INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES ({}, 'later', 1, x'00', 0)",
                    schema.latest() + 1
                )],
                |s, _| matches!(s, DatabaseStatus::Newer { .. }),
            ),
        ];
        if level >= 12 {
            // The step to 12 rebuilds the calendar's table under a working name and renames it back.
            damages.push((
                "with the calendar left under its working name".into(),
                vec!["ALTER TABLE calendar_events RENAME TO calendar_events_new".into()],
                |s, _| matches!(s, DatabaseStatus::Unreadable { .. }),
            ));
        }
        for (label, sql, wanted) in damages {
            let plain = TempFolder::new(&format!("every-level-plain-{level}"));
            fs::copy(&plain_source, plain.join(DATABASE_FILE)).unwrap();
            edit_outside(&plain.join(DATABASE_FILE), None, &sql);
            let protected = TempFolder::new(&format!("every-level-protected-{level}"));
            fs::copy(&protected_source, protected.join(DATABASE_FILE)).unwrap();
            edit_outside(&protected.join(DATABASE_FILE), Some(&key()), &sql);

            let plain_status = database_status(&plain.0, &schema, None);
            let protected_status = database_status(&protected.0, &schema, Some(&key()));
            if label == "healthy" {
                assert_eq!(plain_status, healthy, "level {level}, plain");
            } else {
                assert!(wanted(&plain_status, level), "level {level}, plain, {label}: {plain_status:?}");
            }
            assert_eq!(protected_status, plain_status, "level {level}, protected, {label}");
            // A plain file offered a key answers as without one; a protected one without its key is never read.
            assert_eq!(database_status(&plain.0, &schema, Some(&key())), plain_status, "level {level}, plain with a key, {label}");
            assert!(
                matches!(database_status(&protected.0, &schema, None), DatabaseStatus::Unreadable { .. }),
                "level {level}, protected without its key, {label}"
            );
            assert!(
                matches!(database_status(&protected.0, &schema, Some(&wrong_key())), DatabaseStatus::Unreadable { .. }),
                "level {level}, protected with a wrong key, {label}"
            );
        }

        // Damaged bytes: the first page's table list for plain records, any byte for protected ones.
        let plain = TempFolder::new(&format!("every-level-plain-bytes-{level}"));
        fs::copy(&plain_source, plain.join(DATABASE_FILE)).unwrap();
        garble_bytes(&plain.join(DATABASE_FILE), 100, 4096);
        assert!(matches!(database_status(&plain.0, &schema, None), DatabaseStatus::Unreadable { .. }), "level {level}, plain, garbled");
        let protected = TempFolder::new(&format!("every-level-protected-bytes-{level}"));
        fs::copy(&protected_source, protected.join(DATABASE_FILE)).unwrap();
        garble_bytes(&protected.join(DATABASE_FILE), 2000, 2100);
        assert!(
            matches!(database_status(&protected.0, &schema, Some(&key())), DatabaseStatus::Unreadable { .. }),
            "level {level}, protected, garbled"
        );
    }
}

fn garble_bytes(path: &Path, from: usize, to: usize) {
    let mut bytes = fs::read(path).unwrap();
    for (i, b) in bytes[from..to].iter_mut().enumerate() {
        *b = (i as u8).wrapping_mul(37).wrapping_add(11);
    }
    fs::write(path, bytes).unwrap();
}

// ---------------------------------------------------------------------------
// Records at level 12, with rows in what the step to 12 added, through
// every copy the password and the backups make.

/// Rows in every table and column the step to 12 added, on records made by `build_db`.
const LEVEL_12_ROWS: &[&str] = &[
    "UPDATE cases SET case_type = 'probate' WHERE id = 1",
    "INSERT INTO case_services (case_id, service) VALUES (1, 'service_of_process'), (1, 'locate'), (2, 'surveillance')",
    "UPDATE contacts SET website = 'https://records.example.com/office?a=1,2' WHERE id = 1",
    "INSERT INTO contact_categories (contact_id, category) VALUES (1, 'records_provider'), (1, 'court')",
    "INSERT INTO service_jobs (case_id, recipient_name, fee_cents, court_date) VALUES (1, 'Avery Example', 7500, '2027-01-14')",
    "INSERT INTO service_job_fees (job_id, name, amount_cents, sort_order) VALUES (1, 'Out of county', 2500, 0), (1, 'Rush', 4000, 1)",
    "INSERT INTO calendar_events (case_id, title, kind, event_date) VALUES (1, 'Licence renewal', 'license_renewal', '2027-03-01'), \
     (NULL, 'Team meeting', 'meeting', '2026-12-08'), (2, 'Training day', 'training', '2026-12-10')",
];

/// Every schema entry and every row of every table, each value through
/// `quote()`, read with `key` when given. Nothing is left beside the file.
fn everything_in(path: &Path, key: Option<&RecordsKey>) -> Vec<String> {
    let (file, key_text) = (path.to_path_buf(), key.map(RecordsKey::pragma_value));
    let lines = block(async move {
        let options = sqlx::sqlite::SqliteConnectOptions::new().filename(&file).create_if_missing(false).disable_statement_logging();
        let mut conn = check::connect_keyed(options, key_text.as_ref()).await.unwrap();
        let mut lines: Vec<String> = sqlx::query_scalar(
            "SELECT type || ' ' || name || ': ' || coalesce(sql, '') FROM sqlite_master ORDER BY type, name",
        )
        .fetch_all(&mut conn)
        .await
        .unwrap();
        let tables: Vec<String> =
            sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").fetch_all(&mut conn).await.unwrap();
        for table in tables {
            let columns: Vec<String> = sqlx::query_scalar(&format!("SELECT name FROM pragma_table_info('{table}') ORDER BY cid"))
                .fetch_all(&mut conn)
                .await
                .unwrap();
            let values = columns.iter().map(|c| format!("quote(\"{c}\")")).collect::<Vec<_>>().join(" || ' | ' || ");
            let order = (1..=columns.len()).map(|i| i.to_string()).collect::<Vec<_>>().join(", ");
            let select = columns.iter().map(|c| format!("\"{c}\"")).collect::<Vec<_>>().join(", ");
            let rows: Vec<String> =
                sqlx::query_scalar(&format!("SELECT {values} FROM (SELECT {select} FROM \"{table}\" ORDER BY {order})"))
                    .fetch_all(&mut conn)
                    .await
                    .unwrap();
            lines.extend(rows.into_iter().map(|r| format!("{table}: {r}")));
        }
        sqlx::Connection::close(conn).await.unwrap();
        lines
    });
    for _ in 0..50 {
        check::remove_empty_sides(path);
        if check::SIDE_SUFFIXES.iter().all(|s| check::side_file(path, s).symlink_metadata().is_err()) {
            return lines;
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    panic!("files are still beside {}", path.display());
}

#[test]
fn every_row_at_level_12_survives_backups_restores_and_the_password_on_and_off() {
    let schema = app_schema();
    let data = TempFolder::new("level-12-rows");
    let live = data.join(DATABASE_FILE);
    build_db(&live, &migration_files(), 99, 3);
    edit_outside(&live, None, &LEVEL_12_ROWS.iter().map(|s| s.to_string()).collect::<Vec<_>>());
    let original = everything_in(&live, None);
    for (table, rows) in [("case_services", 3), ("contact_categories", 2), ("service_job_fees", 2), ("calendar_events", 3)] {
        assert_eq!(original.iter().filter(|l| l.starts_with(&format!("{table}: "))).count(), rows, "{table}");
    }
    assert!(original.iter().any(|l| l.starts_with("service_jobs: ") && l.contains("'2027-01-14'")));
    assert!(original.iter().any(|l| l.starts_with("contacts: ") && l.contains("'https://records.example.com/office?a=1,2'")));
    let backups = TempFolder::new("level-12-rows-backups");

    // "Back up now" without a password.
    copy_database_to_folder(&data.0, &backups.0, "plain.db", &schema, None).unwrap();
    assert_eq!(everything_in(&backups.join("plain.db"), None), original, "a plain backup");

    // The password on.
    stage_encryption(&data.0, &schema, &key(), KEY_FILE_BYTES).unwrap();
    apply_pending_restore(&data.0, &schema, STAMP, Some(&key())).unwrap();
    assert_unreadable_bytes(&live);
    assert_eq!(everything_in(&live, Some(&key())), original, "turning the password on");

    // "Back up now" while protected.
    copy_database_to_folder(&data.0, &backups.0, "protected.db", &schema, Some(&key())).unwrap();
    assert_unreadable_bytes(&backups.join("protected.db"));
    assert_eq!(everything_in(&backups.join("protected.db"), Some(&key())), original, "a protected backup");

    // The protected backup restored onto another install that has no password.
    let other = TempFolder::new("level-12-rows-other");
    build_db(&other.join(DATABASE_FILE), &migration_files(), 99, 1);
    stage_restore(&other.0, &backups.join("protected.db"), &schema, Some(&key())).unwrap();
    apply_pending_restore(&other.0, &schema, STAMP, Some(&key())).unwrap();
    assert_eq!(everything_in(&other.join(DATABASE_FILE), Some(&key())), original, "a protected backup restored elsewhere");

    // The protected backup restored as plain records (on an install with no password, converted).
    let plain_install = TempFolder::new("level-12-rows-plain-install");
    build_db(&plain_install.join(DATABASE_FILE), &migration_files(), 99, 1);
    stage_restore_converted(&plain_install.0, &backups.join("protected.db"), Some(&key()), &schema, None).unwrap();
    apply_pending_restore(&plain_install.0, &schema, STAMP, None).unwrap();
    assert!(check::is_plain_sqlite(&plain_install.join(DATABASE_FILE)));
    assert_eq!(everything_in(&plain_install.join(DATABASE_FILE), None), original, "a protected backup restored as plain records");

    // The plain backup restored onto the protected records, protected on the way in.
    stage_restore_converted(&data.0, &backups.join("plain.db"), None, &schema, Some(&key())).unwrap();
    apply_pending_restore(&data.0, &schema, "20261127-140508", Some(&key())).unwrap();
    assert_unreadable_bytes(&live);
    assert_eq!(everything_in(&live, Some(&key())), original, "a plain backup restored onto protected records");

    // The password off.
    stage_decryption(&data.0, &schema, &key()).unwrap();
    apply_pending_restore(&data.0, &schema, "20261127-140509", Some(&key())).unwrap();
    assert!(check::is_plain_sqlite(&live));
    assert_eq!(everything_in(&live, None), original, "turning the password off");
    assert_eq!(database_status(&data.0, &schema, None), DatabaseStatus::Current { version: schema.latest() });
}
