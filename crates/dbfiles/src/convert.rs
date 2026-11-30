//! Turning encryption on and off, restoring a backup into another key, and
//! the unencrypted copy that turning encryption on leaves behind.
//!
//! The records are never encrypted or decrypted in place. SQLCipher's own
//! `sqlcipher_export` copies every table, index, trigger and view into a new
//! file, with the new key or none. The new file is checked (SQLite's
//! integrity check, SQLCipher's check of every page, the schema check, and
//! the same number of rows in every table as the original) before anything
//! is staged. It is then restored like a backup: the app restarts and
//! `apply_pending_restore` puts it in place, keeping the previous file under
//! a new name. Until the restart nothing but our own working file has
//! changed, so a failure at any step leaves the records as they were.
//!
//! The caller holds the screens' writes while a conversion of the live
//! records runs (each statement through the SQL plugin is its own write, and
//! one made after the copy would be lost at the restart). The copy is also
//! compared against the records once more after it is made, so a write that
//! slipped through is noticed and nothing is staged.

use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::Path;

use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, Row, SqliteConnection};

use crate::check::{check_file, connect_keyed, is_plain_sqlite, key_for, side_file, Mode};
use crate::key::RecordsKey;
use crate::schema::Schema;
use crate::{
    copy_and_check, database_status_while_open, info_for, kept_name, list_kept, live_has_records, local_time, move_new,
    refuse_live_database, remove_own, restore_pending, run_sqlite, stage_checked, unfinished_restore, write_synced,
    DatabaseInfo, DatabaseStatus, KeptFile, Result, CHECK_COPY, COMPANION_KEY_SUFFIX, CONVERT_COPY, DATABASE_FILE,
    STAGED_FILE, STAGING_PARTIAL,
};

/// The steps of a conversion, so tests can make each one fail.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Step {
    /// Copying a chosen backup into the data folder and checking the copy.
    Copy,
    /// `sqlcipher_export` into the new file.
    Export,
    /// Checking the new file on its own.
    Check,
    /// Comparing the new file's contents with the original's.
    Compare,
    /// Making the new file the restore waiting for the next start.
    Stage,
}

/// Lets every step go ahead.
fn no_failures(_: Step) -> io::Result<()> {
    Ok(())
}

/// Turning encryption on: makes an encrypted copy of the app's plain records
/// with `key`, checks it, and stages it as a restore. At the next start
/// (`apply_pending_restore` with the key) it is put in place and the plain
/// records are kept as `pitoolkit-before-encryption-….db` until the PI
/// deletes them. The plain records are only read. `key_file` is the key
/// file that will open the records with the password: it is written beside
/// the copy if the copy has to be kept (see `convert_live_with`).
pub fn stage_encryption(data_dir: &Path, schema: &Schema, key: &RecordsKey, key_file: &[u8]) -> Result<DatabaseInfo> {
    convert_live_with(data_dir, schema, None, Some((key, key_file)), &mut no_failures)
}

/// Turning encryption off: makes a plain copy of the app's records, which
/// are encrypted with `key`, checks it with today's checks, and stages it as
/// a restore. The encrypted records are kept as an ordinary
/// `pitoolkit-before-restore-….db` at the next start.
pub fn stage_decryption(data_dir: &Path, schema: &Schema, key: &RecordsKey) -> Result<DatabaseInfo> {
    convert_live_with(data_dir, schema, Some(key), None, &mut no_failures)
}

pub(crate) fn convert_live_with(
    data_dir: &Path,
    schema: &Schema,
    from: Option<&RecordsKey>,
    to: Option<(&RecordsKey, &[u8])>,
    fail: &mut dyn FnMut(Step) -> io::Result<()>,
) -> Result<DatabaseInfo> {
    let (to, key_file) = (to.map(|t| t.0), to.map(|t| t.1));
    let (doing, done) = if to.is_some() { ("encrypted", "encrypted") } else { ("decrypted", "not encrypted") };
    let live = data_dir.join(DATABASE_FILE);
    if !live.is_file() || !live_has_records(&live) {
        return Err(format!("There are no records on this computer yet, so there is nothing to be {doing}."));
    }
    if restore_pending(data_dir) || unfinished_restore(data_dir).is_some() {
        return Err("A restore is waiting to be finished. Close PIToolkit and open it again, then try again. Nothing was changed.".into());
    }
    if is_plain_sqlite(&live) == to.is_none() {
        return Err(format!("Your records are already {done}. Nothing was changed."));
    }
    // The records must open with the key before anything opens them for
    // writing: read-only, through a copy if a log is beside them. A wrong
    // key, or damage, is refused here and nothing is touched.
    match database_status_while_open(data_dir, schema, from) {
        DatabaseStatus::Current { .. } | DatabaseStatus::Older { .. } => {}
        DatabaseStatus::Unreadable { message } => {
            return Err(format!("Your records could not be {doing}: they could not be opened with this key, or the file is damaged ({message}). Nothing was changed."));
        }
        _ => return Err(format!("Your records could not be {doing}, because this version of PIToolkit cannot safely read them. Nothing was changed.")),
    }
    let copy = data_dir.join(CONVERT_COPY);
    // If the records file went meanwhile (a security program took it), a
    // whole copy could be the only one left: it is kept under a kept name,
    // so it is listed in Settings and nothing removes it.
    let failed = |e: String| {
        if live_has_records(&live) {
            remove_own(&copy);
            return format!("Your records could not be {doing} ({e}). Nothing was changed: your records are as they were.");
        }
        let gone = format!("Your records could not be {doing} ({e}), and the records file is no longer where PIToolkit keeps it.");
        match keep_whole_copy(data_dir, &copy, key_file, |path, bytes| write_synced(path, bytes)) {
            Some((name, true)) => format!(
                "{gone} A copy of your records has been kept as \"{name}\" and is listed in Settings; it opens with the password you just chose."
            ),
            Some((name, false)) if key_file.is_some() => format!(
                "{gone} A copy of your records has been kept as \"{name}\" and is listed in Settings; it opens with the recovery key you were just shown."
            ),
            Some((name, false)) => format!("{gone} A copy of your records has been kept as \"{name}\" and is listed in Settings."),
            None => gone,
        }
    };
    let facts = export_checked(&live, from, &copy, to, schema, fail).map_err(&failed)?;
    fail(Step::Stage)
        .and_then(|()| stage_checked(data_dir, &copy, DATABASE_FILE))
        .map_err(|e| failed(e.to_string()))?;
    info_for(&data_dir.join(STAGED_FILE), &facts, schema)
}

/// Gives `copy`, a whole copy of the records kept because the records file
/// went while it was made, the next `pitoolkit-before-restore-…` name, with
/// `key_file` beside it first when it is encrypted (written with `write`),
/// and whether that key file is there. If it could not be written, the
/// copy is kept without it: its recovery key opens it. `None` when there is
/// no whole copy, or it could not be given the name (it is then a working
/// copy).
pub(crate) fn keep_whole_copy(
    data_dir: &Path,
    copy: &Path,
    key_file: Option<&[u8]>,
    write: fn(&Path, &[u8]) -> io::Result<()>,
) -> Option<(String, bool)> {
    if !fs::metadata(copy).is_ok_and(|m| m.is_file() && m.len() > 0) {
        return None;
    }
    let name = kept_name(data_dir, &local_time("%Y%m%d-%H%M%S").ok()?);
    let kept = data_dir.join(&name);
    let companion = side_file(&kept, COMPANION_KEY_SUFFIX);
    let with_key = key_file.is_some_and(|bytes| write(&companion, bytes).is_ok());
    if !with_key {
        let _ = fs::remove_file(&companion);
    }
    if move_new(copy, &kept).is_err() {
        let _ = fs::remove_file(&companion);
        return None;
    }
    Some((name, with_key))
}

/// Restores a backup into the records' own key: the backup (plain, or
/// encrypted with `backup_key`) is copied into the data folder and checked,
/// then exported into a new file encrypted with `records_key` (or plain when
/// it is `None`), which is checked and staged. This is how a backup made
/// with another key, or a plain backup, is restored onto encrypted records
/// without the records ever being plain on disk. The chosen backup is only
/// read. Returns what the backup holds; `encrypted` says how it will be
/// restored.
pub fn stage_restore_converted(
    data_dir: &Path,
    source: &Path,
    backup_key: Option<&RecordsKey>,
    schema: &Schema,
    records_key: Option<&RecordsKey>,
) -> Result<DatabaseInfo> {
    stage_converted_with(data_dir, source, backup_key, schema, records_key, &mut no_failures)
}

pub(crate) fn stage_converted_with(
    data_dir: &Path,
    source: &Path,
    backup_key: Option<&RecordsKey>,
    schema: &Schema,
    records_key: Option<&RecordsKey>,
    fail: &mut dyn FnMut(Step) -> io::Result<()>,
) -> Result<DatabaseInfo> {
    refuse_live_database(data_dir, source)?;
    std::fs::create_dir_all(data_dir).map_err(|e| format!("The app's data folder could not be used ({e})."))?;
    let copy = data_dir.join(CHECK_COPY);
    let partial = data_dir.join(STAGING_PARTIAL);
    let outcome = (|| -> Result<crate::Facts> {
        fail(Step::Copy).map_err(|e| format!("The backup could not be read ({e}). Nothing was changed."))?;
        copy_and_check(source, &copy, schema, backup_key)?;
        let facts = export_checked(&copy, backup_key, &partial, records_key, schema, fail)
            .map_err(|e| format!("The backup could not be prepared for restoring ({e}). Nothing was changed."))?;
        fail(Step::Stage)
            .and_then(|()| stage_checked(data_dir, &partial, &source.to_string_lossy()))
            .map_err(|e| format!("The backup could not be prepared for restoring ({e}). Nothing was changed."))?;
        Ok(facts)
    })();
    remove_own(&copy);
    if outcome.is_err() {
        remove_own(&partial);
    }
    info_for(source, &outcome?, schema)
}

/// What a database holds, for comparing a converted copy with its original:
/// every entry in its schema, and for each table its number of rows.
type Contents = BTreeMap<String, i64>;

/// Exports `source` (read with `source_key` if it is encrypted) into a new
/// file at `dest`, encrypted with `dest_key` or plain, and checks the new
/// file before returning. On failure `dest` is removed. `source` is only read.
pub(crate) fn export_checked(
    source: &Path,
    source_key: Option<&RecordsKey>,
    dest: &Path,
    dest_key: Option<&RecordsKey>,
    schema: &Schema,
    fail: &mut dyn FnMut(Step) -> io::Result<()>,
) -> std::result::Result<crate::Facts, String> {
    remove_own(dest);
    let outcome = (|| {
        fail(Step::Export).map_err(|e| e.to_string())?;
        let source_text = key_for(source, source_key).map(RecordsKey::pragma_value);
        let dest_text = dest_key.map(RecordsKey::attach_value);
        let (from, to) = (source.to_path_buf(), dest.to_path_buf());
        let original = run_sqlite(async move { export(&from, source_text.as_ref(), &to, dest_text.as_ref()).await })??;

        fail(Step::Check).map_err(|e| e.to_string())?;
        let facts = check_file(dest, schema, Mode::OwnCopy, dest_key).map_err(|p| p.message())?;
        if facts.encrypted != dest_key.is_some() || is_plain_sqlite(dest) == dest_key.is_some() {
            return Err("the new copy is not encrypted as it should be".to_string());
        }

        fail(Step::Compare).map_err(|e| e.to_string())?;
        if contents_now(dest, dest_key)? != original {
            return Err("the new copy does not hold the same records as the original".to_string());
        }
        // And the original still holds what was copied: a write that slipped
        // in after the export would be lost when the copy is put in place.
        if contents_now(source, source_key)? != original {
            return Err("the records changed while they were being copied; try again".to_string());
        }
        Ok(facts)
    })();
    if outcome.is_err() {
        // A whole copy is kept if the original went meanwhile (a security
        // program took the records file): it could be the only copy left.
        // The caller gives it a kept name, or removes it.
        let original_gone = !fs::metadata(source).is_ok_and(|m| m.is_file() && m.len() > 0);
        let copy_whole = fs::metadata(dest).is_ok_and(|m| m.len() > 0);
        if !(original_gone && copy_whole) {
            remove_own(dest);
        }
    }
    outcome
}

/// `contents_of` the file at `path`, read on a connection of its own.
fn contents_now(path: &Path, key: Option<&RecordsKey>) -> std::result::Result<Contents, String> {
    let text = key_for(path, key).map(RecordsKey::pragma_value);
    let path = path.to_path_buf();
    run_sqlite(async move {
        let mut conn = open(&path, text.as_ref()).await.map_err(|e| e.to_string())?;
        let contents = contents_of(&mut conn, "main").await;
        let _ = conn.close().await;
        contents
    })?
}

/// Opens an existing database file: never one that is not there (SQLite's
/// "create" flag is off), so a records file that goes in the moment between
/// a check and this open is refused, never made anew, empty, in its place.
async fn open(path: &Path, key: Option<&crate::key::KeyText>) -> std::result::Result<SqliteConnection, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(false)
        .foreign_keys(false)
        .disable_statement_logging();
    connect_keyed(options, key).await
}

/// The export itself, on one connection: the original's contents, the new
/// file attached with its key (an empty key means a plain file), every
/// object copied by `sqlcipher_export`, and the original's contents again,
/// which must not have changed meanwhile. The key is bound as a parameter,
/// so it is never part of a statement's text.
async fn export(
    source: &Path,
    source_key: Option<&crate::key::KeyText>,
    dest: &Path,
    dest_key: Option<&crate::key::KeyText>,
) -> std::result::Result<Contents, String> {
    // The new file is made here, empty, as one of our own working copies, so
    // that ATTACH can open it on a connection that may not create files: the
    // original is then only ever opened, never made.
    std::fs::OpenOptions::new().write(true).create_new(true).open(dest).map_err(|e| e.to_string())?;
    let mut conn = open(source, source_key).await.map_err(|e| e.to_string())?;
    let result = async {
        let before = contents_of(&mut conn, "main").await?;
        sqlx::query("ATTACH DATABASE ?1 AS converted KEY ?2")
            .bind(dest.to_string_lossy().into_owned())
            .bind(dest_key.map_or("", |k| k.as_str()))
            .execute(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        let exported = sqlx::query("SELECT sqlcipher_export('converted')").fetch_all(&mut conn).await.map(|_| ());
        let detached = sqlx::query("DETACH DATABASE converted").execute(&mut conn).await.map(|_| ());
        exported.and(detached).map_err(|e| e.to_string())?;
        let after = contents_of(&mut conn, "main").await?;
        if before != after {
            return Err("the records changed while they were being copied; try again".to_string());
        }
        Ok(before)
    }
    .await;
    let closed = conn.close().await.map_err(|e| e.to_string());
    let contents = result?;
    closed?;
    Ok(contents)
}

/// Every entry in the schema of `database`, as `type name`, with the row
/// count of each table (-1 for anything that is not a table).
async fn contents_of(conn: &mut SqliteConnection, database: &str) -> std::result::Result<Contents, String> {
    let rows = sqlx::query(&format!("SELECT type, name FROM {database}.sqlite_schema ORDER BY type, name"))
        .fetch_all(&mut *conn)
        .await
        .map_err(|e| e.to_string())?;
    let mut contents = Contents::new();
    for row in rows {
        let kind: String = row.try_get(0).map_err(|e| e.to_string())?;
        let name: String = row.try_get(1).map_err(|e| e.to_string())?;
        let count = if kind == "table" {
            let quoted = name.replace('"', "\"\"");
            sqlx::query_scalar::<_, i64>(&format!("SELECT count(*) FROM {database}.\"{quoted}\""))
                .fetch_one(&mut *conn)
                .await
                .map_err(|e| e.to_string())?
        } else {
            -1
        };
        contents.insert(format!("{kind} {name}"), count);
    }
    Ok(contents)
}

// ---------------------------------------------------------------------------
// What is on disk.

/// True when a key is needed to open or check what is in the data folder:
/// the records file, or a restore waiting to be put in place, has something
/// in it and does not start like plain SQLite. (A damaged plain file looks
/// the same; the caller decides with what else is there, such as a key file.)
pub fn records_encrypted_on_disk(data_dir: &Path) -> bool {
    [DATABASE_FILE, STAGED_FILE].iter().any(|name| {
        let path = data_dir.join(name);
        std::fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() > 0) && !is_plain_sqlite(&path)
    })
}

/// Every unencrypted copy of the records kept in the data folder, newest
/// first, whatever its kind: the `pitoolkit-before-encryption-….db` left
/// when encryption was turned on, plain records kept by a restore, and plain
/// records set aside to start again. Empty when there are none. Listed so the
/// screens can say they are not protected; only the first kind is ever
/// deleted, and only by name (`delete_unencrypted_copy`).
pub fn unencrypted_copies(data_dir: &Path) -> Result<Vec<KeptFile>> {
    Ok(list_kept(data_dir)?.into_iter().filter(|k| !k.encrypted).collect())
}

/// Deletes one unencrypted copy, `name`: a `pitoolkit-before-encryption-….db`
/// that is plain. Only once the records are encrypted and open with `key`,
/// and no restore is waiting or part-way, so this can never delete the only
/// copy of the records. Records kept by a restore and records set aside to
/// start again are never deleted here, whatever they are. Nothing else is
/// touched.
///
/// Deleting a file does not reliably wipe it from an SSD; the PI should
/// keep the disk itself encrypted (BitLocker).
pub fn delete_unencrypted_copy(data_dir: &Path, schema: &Schema, key: &RecordsKey, name: &str) -> Result<()> {
    if restore_pending(data_dir) || unfinished_restore(data_dir).is_some() {
        return Err("A restore is waiting to be finished, so nothing was deleted. Close PIToolkit and open it again, then try again.".into());
    }
    let live = data_dir.join(DATABASE_FILE);
    let usable = matches!(
        database_status_while_open(data_dir, schema, Some(key)),
        DatabaseStatus::Current { .. } | DatabaseStatus::Older { .. }
    );
    if is_plain_sqlite(&live) || !live_has_records(&live) || !usable {
        return Err("Your records are not encrypted, or could not be opened with the key, so the unencrypted copy was not deleted. Nothing was changed.".into());
    }
    let Some(kept) = list_kept(data_dir)?.into_iter().find(|k| k.file_name == name) else {
        return Err("The unencrypted copy is no longer there, so nothing was deleted.".into());
    };
    if kept.kind != crate::KeptKind::BeforeProtection || kept.encrypted {
        return Err("That file is not the unprotected copy from before the password, so it was not deleted. Nothing was changed.".into());
    }
    let path = data_dir.join(&kept.file_name);
    std::fs::remove_file(&path).map_err(|e| {
        format!(
            "The unencrypted copy \"{}\" could not be deleted ({e}). Close any other program that might be using PIToolkit's files, then try again.",
            kept.file_name
        )
    })?;
    remove_own(&path);
    Ok(())
}
