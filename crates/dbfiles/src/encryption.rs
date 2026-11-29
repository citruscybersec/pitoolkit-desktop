//! Opening encrypted records for the app.
//!
//! The SQL plugin cannot be given a key, so for encrypted records the shell
//! opens the connection pool here and hands it to the plugin. Every
//! connection the pool opens is given the key before any other statement
//! (sqlx sends the `key` pragma first), so the "each statement may run on a
//! different connection" rule still holds. Plain records are not opened
//! here: the SQL plugin opens them itself, as it always has. Where the key
//! comes from (password, recovery key) is not here; see `RecordsKey`.

use std::fs;
use std::path::Path;
use std::pin::Pin;

use sqlx::migrate::{Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::ConnectOptions;

pub use sqlx::SqlitePool;

use crate::check::{confirm_sqlcipher, connect_keyed};
use crate::key::RecordsKey;

/// The version of SQLCipher this program is built with, as SQLCipher gives
/// it (`4.5.7 community`), or `None` if it is plain SQLite after all.
pub fn sqlcipher_version() -> Option<String> {
    crate::run_sqlite(async {
        use sqlx::Connection;
        let mut conn = SqliteConnectOptions::new().filename(":memory:").disable_statement_logging().connect().await.ok()?;
        let version: Option<String> = sqlx::query_scalar("PRAGMA cipher_version").fetch_optional(&mut conn).await.ok().flatten();
        let _ = conn.close().await;
        version.filter(|v| !v.is_empty())
    })
    .ok()
    .flatten()
}

/// The options every connection to the encrypted records is opened with.
///
/// Statement logging is off: the `key` pragma is sent as SQL text, and sqlx
/// writes the text of a slow statement to the log. A key must never reach it.
fn options(path: &Path, key: &RecordsKey) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(path)
        .pragma("key", key.pragma_value().as_str().to_owned())
        .disable_statement_logging()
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

/// Opens the encrypted records at `path` as a connection pool, making the
/// file if there is none, and applies `migrations` (version, description,
/// SQL) the way the SQL plugin does. Call it on the app's own async runtime:
/// the pool lives on the runtime it was made on.
///
/// Refuses, changing nothing, a file that is plain SQLite (it was never
/// encrypted), a file the key does not open, and a program built without
/// SQLCipher (plain SQLite would ignore the key and write in the clear).
pub async fn open_records_pool(
    path: &Path,
    key: &RecordsKey,
    migrations: Vec<(i64, &'static str, &'static str)>,
) -> Result<SqlitePool, String> {
    let pool = open_records_pool_as_they_are(path, key).await?;
    if let Err(e) = bring_up_to_date(&pool, migrations).await {
        pool.close().await;
        return Err(e);
    }
    Ok(pool)
}

/// `open_records_pool` without applying the migrations: the records are
/// opened exactly as they are, so the start-up check can still find them
/// older and offer a backup first, as it does for plain records. Bring them
/// up to date afterwards with `bring_up_to_date`.
pub async fn open_records_pool_as_they_are(path: &Path, key: &RecordsKey) -> Result<SqlitePool, String> {
    if crate::check::is_plain_sqlite(path) {
        return Err("The records file is not encrypted, so it is not opened with a key. Nothing was changed.".into());
    }
    let exists = fs::metadata(path).map(|m| m.len() > 0).unwrap_or(false);
    if !exists {
        // A new file, in write-ahead-log mode as the SQL plugin makes it.
        let text = key.pragma_value();
        let created = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .disable_statement_logging();
        let conn = connect_keyed(created, Some(&text)).await.map_err(|e| format!("The records file could not be made ({e})."))?;
        sqlx::Connection::close(conn).await.map_err(|e| format!("The records file could not be made ({e})."))?;
    }

    let pool = SqlitePoolOptions::new()
        .connect_with(options(path, key))
        .await
        .map_err(|e| format!("The records could not be opened ({e})."))?;
    let checked = async {
        let mut conn = pool.acquire().await?;
        confirm_sqlcipher(&mut conn).await?;
        // The first read: SQLCipher checks the key against the first page here.
        sqlx::query("SELECT count(*) FROM sqlite_master").fetch_one(&mut *conn).await.map(|_| ())
    }
    .await;
    if let Err(e) = checked {
        pool.close().await;
        return Err(format!(
            "The records could not be opened with this key, or the file is damaged. Nothing was changed. ({e})"
        ));
    }
    Ok(pool)
}

/// Applies `migrations` to records opened with `open_records_pool_as_they_are`,
/// the way the SQL plugin applies them to plain records. Each step is its own
/// transaction (sqlx), so a step that fails is undone and the ones before it kept.
pub async fn bring_up_to_date(pool: &SqlitePool, migrations: Vec<(i64, &'static str, &'static str)>) -> Result<(), String> {
    let list = migrations
        .into_iter()
        .map(|(version, description, sql)| {
            Migration::new(version, description.into(), MigrationType::ReversibleUp, sql.into(), false)
        })
        .collect();
    let migrated = match Migrator::new(List(list)).await {
        Ok(migrator) => migrator.run(pool).await.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    migrated.map_err(|e| format!("The records could not be brought up to date ({e})."))
}

/// Opens plain records as the SQL plugin does (`sqlite:` and the path, with
/// sqlx's own settings), for the shell to hand back to the plugin after it
/// closed them to hold writes and the change it was holding them for failed.
/// The file must already be there: nothing is made or migrated here.
pub async fn open_plain_pool(path: &Path) -> Result<SqlitePool, String> {
    if !crate::check::is_plain_sqlite(path) {
        return Err("The records file is not a plain records file, so it was not opened. Nothing was changed.".into());
    }
    SqlitePoolOptions::new()
        .connect_with(SqliteConnectOptions::new().filename(path))
        .await
        .map_err(|e| format!("The records could not be opened ({e})."))
}
