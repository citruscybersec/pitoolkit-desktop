//! Encrypted records: a trial, built only with the `encryption` feature.
//!
//! It shows that the app's records can live in a SQLCipher file and be used
//! through the same connection pool the SQL plugin uses: every connection the
//! pool opens is given the key before any other statement (sqlx sends the
//! `key` pragma first), so the "each statement may run on a different
//! connection" rule still holds. Key handling (password, recovery key) is not
//! here; see `RecordsKey`.

use std::fs;
use std::path::Path;
use std::pin::Pin;

use sqlx::migrate::{Migration, MigrationSource, MigrationType, Migrator};
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use sqlx::ConnectOptions;

pub use sqlx::SqlitePool;

use crate::check::{confirm_sqlcipher, connect_keyed};
use crate::key::RecordsKey;
use crate::schema::Schema;
use crate::DatabaseStatus;

/// `database_status` for records encrypted with `key`.
pub fn database_status_with_key(data_dir: &Path, schema: &Schema, key: &RecordsKey) -> DatabaseStatus {
    crate::status_with(data_dir, schema, Some(key))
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
    let plain = fs::read(path).ok().is_some_and(|bytes| bytes.starts_with(b"SQLite format 3\0"));
    if plain {
        return Err("The records file is not encrypted, so this build will not open it. Nothing was changed.".into());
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

    let list = migrations
        .into_iter()
        .map(|(version, description, sql)| {
            Migration::new(version, description.into(), MigrationType::ReversibleUp, sql.into(), false)
        })
        .collect();
    let migrated = match Migrator::new(List(list)).await {
        Ok(migrator) => migrator.run(&pool).await.map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    if let Err(e) = migrated {
        pool.close().await;
        return Err(format!("The records could not be brought up to date ({e})."));
    }
    Ok(pool)
}
