//! Reading a database file: is it SQLite, is it whole, is it PIToolkit's,
//! which schema version is it at, and what does it hold.

use std::collections::BTreeSet;
use std::fmt;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row, SqliteConnection};

use crate::key::{KeyText, RecordsKey};
use crate::schema::Schema;

/// Why a file cannot be used. Each has its own plain message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Problem {
    /// There is no file at that path.
    Missing,
    /// The path is a folder or something else that is not a file.
    NotAFile,
    /// The file has nothing in it.
    Empty,
    /// The file is not a SQLite database at all (a text file, a Word document, …).
    NotSqlite,
    /// It is a SQLite database, but damaged or cut short. Carries SQLite's own words.
    Damaged(String),
    /// It is a SQLite database, but not one PIToolkit made.
    NotPitoolkit,
    /// It is PIToolkit's, but holds no records yet: the first set-up step never finished.
    NoRecords,
    /// Made by a newer version of the app, which changed how records are stored.
    Newer { found: i64, supported: i64 },
    /// It records a storage step this version knows by number but with different contents,
    /// or has a gap: it was changed by a different build of the app.
    Changed { version: i64 },
    /// It records a storage step that did not finish.
    Unfinished { version: i64 },
    /// The file could not be read. Carries the system's words.
    Unreadable(String),
}

impl Problem {
    /// The message to show the PI.
    pub fn message(&self) -> String {
        match self {
            Problem::Missing => "The file could not be found. It may have been moved, renamed or deleted, or it is on a drive that is not connected.".into(),
            Problem::NotAFile => "That is a folder, not a backup file. Choose the backup file itself, which ends in .db.".into(),
            Problem::Empty => "The file is empty, so it is not a usable backup. Choose another backup.".into(),
            Problem::NotSqlite => "This file is not a PIToolkit backup: it is not a database file at all. Choose a file whose name starts with pitoolkit-backup and ends in .db.".into(),
            Problem::Damaged(detail) => format!("This backup is damaged or incomplete, so it cannot be restored. It may have been cut short while it was being copied. Choose another backup. (Details: {detail})"),
            Problem::NotPitoolkit => "This file is a database, but not one made by PIToolkit. Choose a file whose name starts with pitoolkit-backup and ends in .db.".into(),
            Problem::NoRecords => "This file was started by PIToolkit but holds no records. Choose another backup.".into(),
            Problem::Newer { .. } => "This backup was made by a newer version of PIToolkit, which stores records in a way this version does not understand. Install the latest version of PIToolkit, then restore it.".into(),
            Problem::Changed { .. } => "This backup was changed by a different build of PIToolkit, and this version cannot safely use it. Choose another backup, or ask for help.".into(),
            Problem::Unfinished { .. } => "This backup was saved while PIToolkit was part-way through updating it, so it cannot be used safely. Choose another backup.".into(),
            Problem::Unreadable(detail) => format!("The file could not be read. If it is on a network drive, check that the drive is connected. ({detail})"),
        }
    }
}

impl fmt::Display for Problem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message())
    }
}

/// What a usable database holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Facts {
    /// The file is encrypted (it was read with the key).
    pub encrypted: bool,
    /// The highest storage step it has, from `_sqlx_migrations`.
    pub version: i64,
    pub cases: i64,
    pub contacts: i64,
    pub invoices: i64,
}

/// How thoroughly to check, and how to open the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Mode {
    /// Our own copy in the app's data folder, already standing alone (see
    /// `fold_side_files`): opened for writing (nothing is written) and
    /// checked in full.
    OwnCopy,
    /// Our own copy of the app's live database, made at start-up only when
    /// the live one still has a log or journal to finish: opened for writing,
    /// and only its storage steps are read.
    CopyVersion,
    /// The app's live database at start-up, standing alone (no log or
    /// journal with anything in it). Opened read-only and as immutable, so
    /// SQLite neither changes it nor makes any file beside it, and only its
    /// storage steps are read, so start-up stays quick.
    Live,
}

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// Checks the file at `path`. Never writes to it. The header is checked
/// first, so call it only on a file that stands alone: one with no write-ahead
/// log or rollback journal that SQLite still has to finish (see
/// `fold_side_files`). With one of those beside it, the main file on its own
/// can be shorter than its header says and still be a whole database.
///
/// `key` is offered for a file that is encrypted. A file that starts like
/// plain SQLite is read as plain SQLite, with or without a key, exactly as
/// before encryption existed. Any other file is opened with the key when
/// there is one: its header is encrypted with everything else, so only
/// SQLCipher can judge it. Without a key it is not a database (`NotSqlite`).
pub(crate) fn check_file(path: &Path, schema: &Schema, mode: Mode, key: Option<&RecordsKey>) -> Result<Facts, Problem> {
    let key = key_for(path, key);
    check_header(path, key.is_some())?;
    let owned_path = path.to_path_buf();
    let owned_schema = schema.clone();
    let key = key.map(RecordsKey::pragma_value);
    crate::run_sqlite(async move { check_sqlite(&owned_path, &owned_schema, mode, key.as_ref()).await })
        .map_err(Problem::Unreadable)?
}

/// True when the file at `path` starts like a plain (unencrypted) SQLite
/// database. An encrypted file starts with 16 random bytes instead.
pub fn is_plain_sqlite(path: &Path) -> bool {
    let mut header = [0u8; 16];
    File::open(path).and_then(|mut f| read_up_to(&mut f, &mut header)).is_ok_and(|n| n == 16 && &header == SQLITE_MAGIC)
}

/// The key to open `path` with: none for a plain SQLite file, the one
/// offered for anything else.
pub(crate) fn key_for<'a>(path: &Path, key: Option<&'a RecordsKey>) -> Option<&'a RecordsKey> {
    key.filter(|_| !is_plain_sqlite(path))
}

/// The checks that need no SQLite: it is a file, not empty, starts like a
/// SQLite database, and is as long as its header says. For an encrypted
/// file (`encrypted`), only the first two: the rest of the header is
/// encrypted with everything else.
fn check_header(path: &Path, encrypted: bool) -> Result<(), Problem> {
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Err(Problem::Missing),
        Err(e) => return Err(Problem::Unreadable(e.to_string())),
    };
    if !meta.is_file() {
        return Err(Problem::NotAFile);
    }
    if meta.len() == 0 {
        return Err(Problem::Empty);
    }
    if encrypted {
        return Ok(());
    }
    let mut header = [0u8; 100];
    let mut file = File::open(path).map_err(|e| Problem::Unreadable(e.to_string()))?;
    let read = read_up_to(&mut file, &mut header).map_err(|e| Problem::Unreadable(e.to_string()))?;
    if read < 16 || &header[..16] != SQLITE_MAGIC {
        return Err(Problem::NotSqlite);
    }
    if read < 100 {
        return Err(Problem::Damaged("the file ends inside its header".into()));
    }
    let page_size = match u16::from_be_bytes([header[16], header[17]]) {
        1 => 65_536u64,
        n => u64::from(n),
    };
    if page_size < 512 || !page_size.is_power_of_two() {
        return Err(Problem::Damaged("the header gives an impossible page size".into()));
    }
    // The page count in the header is only trusted when the "valid for"
    // counter matches the change counter (SQLite's own rule).
    let page_count = u32::from_be_bytes([header[28], header[29], header[30], header[31]]);
    let change_counter = &header[24..28];
    let valid_for = &header[92..96];
    if page_count > 0 && change_counter == valid_for && meta.len() < page_size * u64::from(page_count) {
        return Err(Problem::Damaged(format!(
            "the file is {} bytes long but should be at least {} bytes",
            meta.len(),
            page_size * u64::from(page_count)
        )));
    }
    Ok(())
}

fn read_up_to(file: &mut File, buffer: &mut [u8]) -> std::io::Result<usize> {
    let mut total = 0;
    while total < buffer.len() {
        let n = file.read(&mut buffer[total..])?;
        if n == 0 {
            break;
        }
        total += n;
    }
    Ok(total)
}

async fn open(path: &Path, mode: Mode, key: Option<&KeyText>) -> Result<SqliteConnection, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .read_only(mode == Mode::Live)
        // Only for a file with no log or journal to finish (the caller makes
        // sure): SQLite then reads the main file alone and makes no -wal or
        // -shm beside it, even for a database in WAL mode.
        .immutable(mode == Mode::Live)
        // The app turns foreign keys on; reading needs nothing else.
        .foreign_keys(false)
        .disable_statement_logging();
    connect_keyed(options, key).await
}

/// SQLCipher 4.6 and later write their own warnings to stderr unless told
/// not to, for example "hmac check failed" on a wrong key. They would land
/// outside the app's log, unscrubbed. `PRAGMA cipher_log_level = NONE` is
/// SQLCipher's documented way to turn that off. The level is one setting for
/// the whole program, so sending it on every connection keeps it off
/// whatever ran before; sqlx sends it after the key and before the first
/// read, which is where a wrong key is found. The build also sets the
/// default level to none (`patched/libsqlite3-sys`), so the SQL plugin's
/// own connections are quiet from the start. Plain SQLite ignores the pragma.
pub(crate) fn quiet(options: SqliteConnectOptions) -> SqliteConnectOptions {
    options.pragma("cipher_log_level", "NONE")
}

/// Connects, giving SQLCipher the key first when there is one, and makes sure
/// the key was really used: plain SQLite ignores `PRAGMA key` without a
/// word, and would then read or write the file unencrypted.
pub(crate) async fn connect_keyed(options: SqliteConnectOptions, key: Option<&KeyText>) -> Result<SqliteConnection, sqlx::Error> {
    let options = quiet(options);
    let Some(key) = key else {
        return options.connect().await;
    };
    // sqlx sends `key` before every other pragma, as SQLCipher requires.
    let mut conn = options.pragma("key", key.as_str().to_owned()).connect().await?;
    if let Err(e) = confirm_sqlcipher(&mut conn).await {
        let _ = conn.close().await;
        return Err(e);
    }
    Ok(conn)
}

/// Fails unless this connection is SQLCipher's, with a key set.
pub(crate) async fn confirm_sqlcipher(conn: &mut SqliteConnection) -> Result<(), sqlx::Error> {
    let version: Option<String> = sqlx::query_scalar("PRAGMA cipher_version").fetch_optional(&mut *conn).await?;
    if version.is_none_or(|v| v.is_empty()) {
        return Err(sqlx::Error::Configuration(
            "this copy of PIToolkit was built without encryption, so it cannot open encrypted records".into(),
        ));
    }
    Ok(())
}

fn sqlite_problem(error: &sqlx::Error) -> Problem {
    let text = error.to_string();
    let lower = text.to_ascii_lowercase();
    if lower.contains("file is not a database") {
        Problem::NotSqlite
    } else if lower.contains("malformed") || lower.contains("corrupt") || lower.contains("disk image") {
        Problem::Damaged(text)
    } else {
        Problem::Unreadable(text)
    }
}

async fn check_sqlite(path: &Path, schema: &Schema, mode: Mode, key: Option<&KeyText>) -> Result<Facts, Problem> {
    let mut conn = open(path, mode, key).await.map_err(|e| sqlite_problem(&e))?;
    let result = inspect(&mut conn, schema, mode, key.is_some()).await;
    // Closing lets SQLite remove the side files of our own copy.
    let closed = conn.close().await;
    let facts = result?;
    closed.map_err(|e| sqlite_problem(&e))?;
    Ok(facts)
}

async fn inspect(conn: &mut SqliteConnection, schema: &Schema, mode: Mode, encrypted: bool) -> Result<Facts, Problem> {
    if mode == Mode::OwnCopy && encrypted {
        // SQLCipher's own check of every page's HMAC, first: it reads the
        // file as it is, so a damaged page is named rather than failing the
        // checks below with a less helpful error. No rows means none failed.
        // The first page is read before, as SQLCipher checks the key there:
        // with a wrong key every page would fail, and the answer must be
        // the same as for a file that is not a database.
        sqlx::query("SELECT count(*) FROM sqlite_master").fetch_one(&mut *conn).await.map_err(|e| sqlite_problem(&e))?;
        let failures = sqlx::query("PRAGMA cipher_integrity_check")
            .fetch_all(&mut *conn)
            .await
            .map_err(|e| sqlite_problem(&e))?;
        if !failures.is_empty() {
            return Err(Problem::Damaged(format!("{} of its pages failed the encryption check", failures.len())));
        }
    }
    if mode == Mode::OwnCopy {
        let rows = sqlx::query("PRAGMA integrity_check")
            .fetch_all(&mut *conn)
            .await
            .map_err(|e| sqlite_problem(&e))?;
        let messages: Vec<String> = rows.iter().filter_map(|row| row.try_get::<String, _>(0).ok()).collect();
        if messages != ["ok"] {
            let detail = messages.into_iter().take(3).collect::<Vec<_>>().join("; ");
            return Err(Problem::Damaged(detail));
        }
    }

    let tables: BTreeSet<String> = sqlx::query("SELECT lower(name) FROM sqlite_master WHERE type = 'table'")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| sqlite_problem(&e))?
        .iter()
        .filter_map(|row| row.try_get::<String, _>(0).ok())
        .collect();

    if !tables.contains("_sqlx_migrations") {
        let has_own_tables = tables.iter().any(|t| !t.starts_with("sqlite_"));
        return Err(if has_own_tables { Problem::NotPitoolkit } else { Problem::NoRecords });
    }

    let applied = sqlx::query("SELECT version, checksum, success FROM _sqlx_migrations ORDER BY version")
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| sqlite_problem(&e))?;
    let mut versions = Vec::with_capacity(applied.len());
    for row in &applied {
        let version: i64 = row.try_get(0).map_err(|_| Problem::NotPitoolkit)?;
        let checksum: Vec<u8> = row.try_get(1).map_err(|_| Problem::NotPitoolkit)?;
        let success: bool = row.try_get(2).map_err(|_| Problem::NotPitoolkit)?;
        if !success {
            return Err(Problem::Unfinished { version });
        }
        versions.push((version, checksum));
    }

    let Some(&(highest, _)) = versions.last() else {
        let has_own_tables = tables.iter().any(|t| !t.starts_with("sqlite_") && t != "_sqlx_migrations");
        return Err(if has_own_tables { Problem::NotPitoolkit } else { Problem::NoRecords });
    };
    if highest > schema.latest() {
        return Err(Problem::Newer { found: highest, supported: schema.latest() });
    }
    // Every step from 1 up to the highest, each exactly as this app knows it.
    for (expected, (version, checksum)) in (1..).zip(&versions) {
        if *version != expected {
            return Err(Problem::Changed { version: *version });
        }
        match schema.get(*version) {
            Some(known) if known.checksum == *checksum => {}
            _ => return Err(Problem::Changed { version: *version }),
        }
    }
    if schema.tables_up_to(highest).iter().any(|t| !tables.contains(t)) {
        return Err(Problem::NotPitoolkit);
    }

    let mut facts = Facts { encrypted, version: highest, cases: 0, contacts: 0, invoices: 0 };
    if mode == Mode::OwnCopy {
        facts.cases = count(conn, &tables, "cases").await?;
        facts.contacts = count(conn, &tables, "contacts").await?;
        facts.invoices = count(conn, &tables, "invoices").await?;
    }
    Ok(facts)
}

/// Rows in a table, or 0 when this database is from before the table existed.
async fn count(conn: &mut SqliteConnection, tables: &BTreeSet<String>, table: &str) -> Result<i64, Problem> {
    if !tables.contains(table) {
        return Ok(0);
    }
    // `table` is one of three fixed names, never user input.
    sqlx::query(&format!("SELECT count(*) FROM {table}"))
        .fetch_one(&mut *conn)
        .await
        .and_then(|row| row.try_get::<i64, _>(0))
        .map_err(|e| sqlite_problem(&e))
}

/// The side files SQLite may keep beside a database: the write-ahead log,
/// its index, and the rollback journal.
pub(crate) const SIDE_SUFFIXES: [&str; 3] = ["-wal", "-shm", "-journal"];

pub(crate) fn side_file(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

/// True when a write-ahead log or rollback journal with something in it is
/// beside `path`: SQLite still has to finish (or undo) the last write, so
/// the main file on its own is not the whole database.
pub fn has_pending_side(path: &Path) -> bool {
    ["-wal", "-journal"].iter().any(|suffix| {
        fs::metadata(side_file(path, suffix)).map(|m| m.is_file() && m.len() > 0).unwrap_or(false)
    })
}

/// Lets SQLite finish what a log or journal beside `path` holds, the way it
/// does whenever it opens a database: changes that were committed are written
/// into the main file, and a write that was cut off is undone. Then removes
/// the side files that are left with nothing in them, so the file stands
/// alone. Does nothing when there is nothing to finish.
///
/// Only for a file nothing else has open: our own copies, and the app's
/// live database before the SQL plugin opens it. An encrypted file needs its
/// `key`: its log is encrypted too.
///
/// A file that does not start like plain SQLite is never opened without a
/// key: plain SQLite cannot read it, and opening it with its log beside it
/// can throw the log away. For encrypted records that log holds the last
/// changes.
pub(crate) fn fold_side_files(path: &Path, key: Option<&RecordsKey>) -> Result<(), String> {
    let key = key_for(path, key);
    if has_pending_side(path) {
        if key.is_none() && !is_plain_sqlite(path) {
            return Err("it is not a database this check can read, so its log was left as it is".into());
        }
        let owned = path.to_path_buf();
        let key = key.map(RecordsKey::pragma_value);
        crate::run_sqlite(async move { fold_in(&owned, key.as_ref()).await })?.map_err(|e| e.to_string())?;
        if has_pending_side(path) {
            return Err("its log could not be combined into it".into());
        }
    }
    remove_empty_sides(path);
    Ok(())
}

async fn fold_in(path: &Path, key: Option<&KeyText>) -> Result<(), sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .foreign_keys(false)
        .disable_statement_logging();
    let mut conn = connect_keyed(options, key).await?;
    // The first read is what makes SQLite roll back a journal left by a
    // write that was cut off.
    let read = sqlx::query("SELECT count(*) FROM sqlite_master").fetch_one(&mut conn).await.map(|_| ());
    // In WAL mode, writes every committed change into the main file and
    // empties the log. In rollback-journal mode it does nothing.
    let checkpoint = match read {
        Ok(()) => sqlx::query("PRAGMA wal_checkpoint(TRUNCATE)").fetch_all(&mut conn).await.map(|_| ()),
        Err(e) => Err(e),
    };
    // Closing the last connection removes the log and its index.
    let closed = conn.close().await;
    checkpoint.and(closed)
}

/// Removes a log or journal with nothing in it, and the log's index when the
/// log is gone. Neither holds anything once nothing has the database open.
pub(crate) fn remove_empty_sides(path: &Path) {
    for suffix in ["-wal", "-journal"] {
        let side = side_file(path, suffix);
        if fs::metadata(&side).map(|m| m.is_file() && m.len() == 0).unwrap_or(false) {
            let _ = fs::remove_file(&side);
        }
    }
    if side_file(path, "-wal").symlink_metadata().is_err() {
        let _ = fs::remove_file(side_file(path, "-shm"));
    }
}
