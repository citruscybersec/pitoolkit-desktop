//! The PIToolkit database file: checking a backup before it is restored,
//! restoring it safely, the start-up check of the app's own database, and
//! copying the database to a folder the PI chooses.
//!
//! The app keeps every record in one SQLite file, `pitoolkit.db`, in its data
//! folder. Restoring replaces that file, so every step here is arranged so
//! that the worst result of a failure is "nothing changed":
//!
//! - A backup the PI chooses is only ever read. It is copied into the data
//!   folder, and only the copy is opened and checked.
//! - A restore is never done under an open database. The checked copy is
//!   staged, the app restarts, and the staged file is put in place at start-up
//!   before the SQL plugin opens anything.
//! - The database being replaced is moved aside, never deleted, under a name
//!   that is not already taken. Nothing is ever overwritten.
//!
//! The records can be encrypted (SQLCipher 4, see `RecordsKey`). Every
//! function that opens a records file takes an optional key: `None` does
//! exactly what was done before encryption existed, and a key is used only
//! for a file that is encrypted. A file that starts like plain SQLite is
//! always read as plain SQLite. Turning encryption on or off is in
//! `convert.rs`: a checked copy is made and restored like a backup.
//!
//! No dependency on the app shell, so all of this is tested with `cargo test`.

mod check;
mod convert;
mod encryption;
mod key;
mod schema;

use std::fs::{self, File, OpenOptions};
use std::future::Future;
use std::io;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

pub use check::{Facts, Problem};
use check::{check_file, fold_side_files, remove_empty_sides, side_file, Mode, SIDE_SUFFIXES};
pub use check::{has_pending_side, is_plain_sqlite};
pub use convert::{
    delete_unencrypted_copy, records_encrypted_on_disk, stage_decryption, stage_encryption, stage_restore_converted,
    unencrypted_copies,
};
pub use encryption::{
    bring_up_to_date, open_plain_pool, open_records_pool, open_records_pool_as_they_are, sqlcipher_version, SqlitePool,
};
pub use key::RecordsKey;
pub use schema::Schema;

/// The database file's name inside the app's data folder. It must match the
/// SQL plugin's connection string, `sqlite:pitoolkit.db`.
pub const DATABASE_FILE: &str = "pitoolkit.db";

/// The checked copy waiting to be put in place at the next start.
pub const STAGED_FILE: &str = "pitoolkit-restore-staged.db";
/// The name of the backup the staged copy came from, for the message after the restart.
const STAGED_INFO: &str = "pitoolkit-restore-staged.txt";
/// A copy being made or checked. Only ever our own files.
const STAGING_PARTIAL: &str = "pitoolkit-restore-staged.db.partial";
const CHECK_COPY: &str = "pitoolkit-restore-check.db";
const BACKUP_COPY: &str = "pitoolkit-backup-check.db";
/// The copy the start-up check reads when the live database still has a log or journal to finish.
const STARTUP_COPY: &str = "pitoolkit-startup-check.db";
/// The new file a conversion (encryption on or off) writes and checks before it is staged.
const CONVERT_COPY: &str = "pitoolkit-converting.db";
/// Written while a restore is being applied, before the current database is
/// moved aside: the name it is being moved to. See `apply_pending_restore`.
const RESTORE_MOVING: &str = "pitoolkit-restore-moving.txt";

/// Kept databases are named `pitoolkit-before-restore-YYYYMMDD-HHMMSS.db`.
pub const KEPT_PREFIX: &str = "pitoolkit-before-restore-";
/// Unencrypted records moved aside when encrypted ones were put in their
/// place: `pitoolkit-before-encryption-YYYYMMDD-HHMMSS.db`. Kept until the PI
/// deletes it (`delete_unencrypted_copy`).
pub const UNENCRYPTED_KEPT_PREFIX: &str = "pitoolkit-before-encryption-";
/// Locked records set aside when the PI had lost both the password and the
/// recovery key and started again with no records:
/// `pitoolkit-locked-YYYYMMDD-HHMMSS.db`, with their key file beside them.
/// Kept, never deleted, in case the recovery sheet turns up.
pub const SET_ASIDE_PREFIX: &str = "pitoolkit-locked-";
/// The key file kept beside a backup or a kept copy that is encrypted:
/// `<records file name>.key`, in the key file's own format.
pub const COMPANION_KEY_SUFFIX: &str = ".key";

/// Errors are returned as messages a person can act on.
pub type Result<T> = std::result::Result<T, String>;

/// Runs SQLite work on a thread of its own with its own small runtime, so it
/// can be called from anywhere: the app's setup step, a command already
/// running on the app's async runtime, or a plain test.
pub(crate) fn run_sqlite<F>(work: F) -> Result<F::Output>
where
    F: Future + Send + 'static,
    F::Output: Send + 'static,
{
    std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map(|runtime| runtime.block_on(work))
            .map_err(|e| format!("The database could not be read ({e})."))
    })
    .join()
    .unwrap_or_else(|_| Err("The database could not be read because of an internal error.".to_string()))
}

/// The computer's local date and time, formatted by SQLite's `strftime`
/// (so no date library is needed), e.g. `%Y%m%d-%H%M%S`.
pub fn local_time(format: &'static str) -> Result<String> {
    run_sqlite(async move {
        use sqlx::{ConnectOptions, Connection, Row};
        use std::str::FromStr;
        let mut conn = sqlx::sqlite::SqliteConnectOptions::from_str("sqlite::memory:")
            .map_err(|e| e.to_string())?
            .disable_statement_logging()
            .connect()
            .await
            .map_err(|e| e.to_string())?;
        let row = sqlx::query("SELECT strftime(?1, 'now', 'localtime')")
            .bind(format)
            .fetch_one(&mut conn)
            .await
            .map_err(|e| e.to_string())?;
        let text: String = row.try_get(0).map_err(|e| e.to_string())?;
        let _ = conn.close().await;
        Ok(text)
    })?
    .map_err(|e: String| format!("The time could not be read ({e})."))
}

// ---------------------------------------------------------------------------
// What a database file holds.

/// A database file that passed every check, and what it holds.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseInfo {
    pub file_name: String,
    pub path: String,
    /// The file is encrypted (it was read with the key).
    pub encrypted: bool,
    /// Last modified, in milliseconds since 1970 (0 if unknown).
    pub modified_ms: u64,
    pub size: u64,
    /// The storage format it is at.
    pub schema_version: i64,
    /// The storage format this version of the app uses.
    pub app_schema_version: i64,
    pub cases: i64,
    pub contacts: i64,
    pub invoices: i64,
}

fn file_name_of(path: &Path) -> String {
    path.file_name().map_or_else(|| path.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned())
}

fn modified_ms(meta: &fs::Metadata) -> u64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64)
}

/// True when the two paths name the same file. Paths that cannot be resolved are compared as given.
fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

fn is_nonempty_file(path: &Path) -> bool {
    fs::metadata(path).map(|m| m.is_file() && m.len() > 0).unwrap_or(false)
}

/// Removes a file, trying again for a moment when Windows refuses with
/// "access denied": a connection just closed, a virus scanner or the search
/// indexer may still hold it. A file that is not there counts as removed.
fn remove_patiently(path: &Path) -> io::Result<()> {
    let mut tries = 0;
    loop {
        tries += 1;
        match fs::remove_file(path) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && tries < 20 => {
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            other => return other,
        }
    }
}

/// Removes one of our own working files and its side files, if they are there.
fn remove_own(path: &Path) {
    let _ = remove_patiently(path);
    for suffix in SIDE_SUFFIXES {
        let _ = remove_patiently(&side_file(path, suffix));
    }
}

/// Every working copy this crate makes while checking, copying, converting
/// or staging. None is ever named by a note or by a waiting restore (that is
/// `STAGED_FILE`, which is not one of them), and each is made from a file
/// that is still there: the records, or a backup the PI chose.
const WORKING_COPIES: [&str; 5] = [STAGING_PARTIAL, CHECK_COPY, BACKUP_COPY, STARTUP_COPY, CONVERT_COPY];

/// What `remove_working_copies` found.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct WorkingCopies {
    /// Files removed.
    pub removed: usize,
    /// Files still there: they could not be removed, or the records file
    /// is missing or empty, so one of them could be the only copy left.
    pub left: usize,
}

/// How many working copies (and their side files) are in the data folder
/// now. Only reads. For the support file, after `remove_working_copies`.
pub fn working_copies_left(data_dir: &Path) -> usize {
    WORKING_COPIES
        .iter()
        .map(|name| data_dir.join(name))
        .flat_map(|path| std::iter::once(path.clone()).chain(SIDE_SUFFIXES.iter().map(move |s| side_file(&path, s))))
        .filter(|file| file.symlink_metadata().is_ok())
        .count()
}

/// At start-up, before anything else: removes the working copies a stop
/// part-way (the app closed, a power cut) left in the data folder. One of
/// them can be a whole unprotected copy of protected records, made while the
/// password was being turned off. Nothing is removed while `pitoolkit.db`
/// is missing or empty: a working copy could then be the only copy of the
/// records. Best effort; tried again at every start.
pub fn remove_working_copies(data_dir: &Path) -> WorkingCopies {
    let mut found = WorkingCopies::default();
    let keep = !live_has_records(&data_dir.join(DATABASE_FILE));
    for name in WORKING_COPIES {
        let path = data_dir.join(name);
        let family = std::iter::once(path.clone()).chain(SIDE_SUFFIXES.iter().map(|s| side_file(&path, s)));
        for file in family {
            if file.symlink_metadata().is_err() {
                continue;
            }
            if !keep && remove_patiently(&file).is_ok() {
                found.removed += 1;
            } else {
                found.left += 1;
            }
        }
    }
    found
}

/// Copies a database into `dest` (one of our own working files), with its
/// write-ahead log or rollback journal if it has one, so that opening the
/// copy sees exactly what opening the original would. The original is only
/// read. SQLite then finishes the copy's log or journal, so the copy stands
/// alone, and only then is it checked, header first, with `mode`.
fn copy_and_check(source: &Path, dest: &Path, schema: &Schema, key: Option<&RecordsKey>) -> std::result::Result<Facts, String> {
    copy_and_check_as(source, dest, schema, Mode::OwnCopy, key).map_err(|p| p.message())
}

fn copy_and_check_as(
    source: &Path,
    dest: &Path,
    schema: &Schema,
    mode: Mode,
    key: Option<&RecordsKey>,
) -> std::result::Result<Facts, Problem> {
    remove_own(dest);
    let outcome = (|| {
        copy_synced(source, dest).map_err(|e| Problem::Unreadable(e.to_string()))?;
        for suffix in ["-wal", "-journal"] {
            let side = side_file(source, suffix);
            if is_nonempty_file(&side) {
                copy_synced(&side, &side_file(dest, suffix)).map_err(|e| Problem::Unreadable(e.to_string()))?;
            }
        }
        // A log cut off part-way, or a checkpoint cut off after its first
        // page, is finished here, on the copy, before anything judges it.
        fold_side_files(dest, key).map_err(Problem::Damaged)?;
        let facts = check_file(dest, schema, mode, key)?;
        if has_pending_side(dest) {
            return Err(Problem::Damaged("part of it could not be combined".into()));
        }
        remove_own_sides(dest);
        Ok(facts)
    })();
    if outcome.is_err() {
        remove_own(dest);
    }
    outcome
}

/// Copies a file and makes sure its bytes reach the disk. The destination must not exist.
fn copy_synced(source: &Path, dest: &Path) -> io::Result<()> {
    let mut from = File::open(source)?;
    let mut to = OpenOptions::new().write(true).create_new(true).open(dest)?;
    io::copy(&mut from, &mut to)?;
    to.sync_all()
}

fn info_for(source: &Path, facts: &Facts, schema: &Schema) -> Result<DatabaseInfo> {
    let meta = fs::metadata(source).map_err(|e| Problem::Unreadable(e.to_string()).message())?;
    Ok(DatabaseInfo {
        file_name: file_name_of(source),
        path: source.to_string_lossy().into_owned(),
        encrypted: facts.encrypted,
        modified_ms: modified_ms(&meta),
        size: meta.len(),
        schema_version: facts.version,
        app_schema_version: schema.latest(),
        cases: facts.cases,
        contacts: facts.contacts,
        invoices: facts.invoices,
    })
}

fn refuse_live_database(data_dir: &Path, source: &Path) -> Result<()> {
    let live = data_dir.join(DATABASE_FILE);
    if same_file(source, &live) {
        return Err("That is the database PIToolkit is using now, not a backup. Choose a backup file.".into());
    }
    for own in [STAGED_FILE, STAGING_PARTIAL, CHECK_COPY, BACKUP_COPY, STARTUP_COPY, CONVERT_COPY] {
        if same_file(source, &data_dir.join(own)) {
            return Err("That is one of PIToolkit's own working files, not a backup. Choose a backup file.".into());
        }
    }
    Ok(())
}

/// Checks a backup the PI chose, without changing it: it is copied into the
/// data folder, the copy is checked and then removed. Returns what it holds,
/// or a plain message saying why it cannot be restored.
///
/// `key` is tried on a backup that is encrypted; a plain backup is checked
/// as plain whether or not there is a key. `DatabaseInfo::encrypted` says
/// which it was. Without a key an encrypted backup is "not a database file".
pub fn check_backup(data_dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo> {
    refuse_live_database(data_dir, source)?;
    // Problems that need no copy are reported straight away, from the original.
    match fs::metadata(source) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(Problem::Missing.message()),
        Err(e) => return Err(Problem::Unreadable(e.to_string()).message()),
        Ok(meta) if !meta.is_file() => return Err(Problem::NotAFile.message()),
        Ok(meta) if meta.len() == 0 => return Err(Problem::Empty.message()),
        Ok(_) => {}
    }
    fs::create_dir_all(data_dir).map_err(|e| format!("The app's data folder could not be used ({e})."))?;
    let copy = data_dir.join(CHECK_COPY);
    let facts = copy_and_check(source, &copy, schema, key)?;
    remove_own(&copy);
    info_for(source, &facts, schema)
}

// ---------------------------------------------------------------------------
// Staging and applying a restore.

/// Copies the chosen backup into the data folder, checks the copy, and
/// leaves it waiting to be put in place at the next start. The chosen file
/// is never changed or moved. Any earlier restore still waiting is replaced
/// by this one. The current database is not touched.
///
/// The staged copy is the backup's own bytes, so it is encrypted exactly as
/// the backup is. With a `key` (the records are encrypted) the backup must
/// be encrypted with that key; a plain backup is refused, so the records are
/// never quietly left unencrypted. Without a key the backup must be plain.
/// To restore a backup in another key, or a plain one onto encrypted
/// records, use `stage_restore_converted`.
pub fn stage_restore(data_dir: &Path, source: &Path, schema: &Schema, key: Option<&RecordsKey>) -> Result<DatabaseInfo> {
    let info = check_backup(data_dir, source, schema, key)?;
    if key.is_some() && !info.encrypted {
        return Err("This backup is not encrypted, and your records are. It has to be encrypted before it can be restored. Nothing was changed.".into());
    }
    let partial = data_dir.join(STAGING_PARTIAL);
    let facts = copy_and_check(source, &partial, schema, key)?;
    // The copy must be the very file that was checked a moment ago.
    if facts.version != info.schema_version || facts.cases != info.cases || facts.encrypted != info.encrypted {
        remove_own(&partial);
        return Err("The backup changed while it was being read. Nothing was changed. Try again.".into());
    }
    stage_checked(data_dir, &partial, &source.to_string_lossy()).map_err(|e| {
        remove_own(&partial);
        format!("The backup could not be prepared for restoring ({e}). Nothing was changed.")
    })?;
    Ok(info)
}

/// Makes `partial`, one of our own checked copies in the data folder, the
/// restore waiting for the next start, noting `came_from` for the message
/// after the restart. The note is on disk (flushed) before the copy takes
/// the waiting name: what the copy is for (a backup the PI chose, or a copy
/// of the records themselves) is decided from it. On failure nothing is
/// left staged.
fn stage_checked(data_dir: &Path, partial: &Path, came_from: &str) -> io::Result<()> {
    let staged = data_dir.join(STAGED_FILE);
    let note = data_dir.join(STAGED_INFO);
    let result = write_synced(&note, format!("{came_from}\n")).and_then(|_| {
        remove_own(&staged);
        fs::rename(partial, &staged)
    });
    if result.is_err() {
        // `partial` is left for the caller: it may be the only copy.
        let _ = fs::remove_file(&note);
    }
    result
}

/// True when `path` is an encrypted records file that `key` opens and that
/// passes the quick check (header, storage steps). Only reads it, read-only.
/// A plain file is `false`: it needs no key. Call it only for a file that
/// stands alone (no log beside it with anything in it).
pub fn opens_with_key(path: &Path, schema: &Schema, key: &RecordsKey) -> bool {
    !is_plain_sqlite(path) && check_file(path, schema, Mode::Live, Some(key)).is_ok()
}

/// Whether a restore is waiting for the next start.
pub fn restore_pending(data_dir: &Path) -> bool {
    data_dir.join(STAGED_FILE).is_file()
}

/// The backup a waiting restore came from, as the PI chose it, or `None`
/// when no restore is waiting. ("the backup you chose" if its name was lost.)
pub fn pending_restore_backup(data_dir: &Path) -> Option<String> {
    restore_pending(data_dir).then(|| {
        fs::read_to_string(data_dir.join(STAGED_INFO))
            .ok()
            .and_then(|text| text.lines().next().map(str::trim).filter(|l| !l.is_empty()).map(String::from))
            .unwrap_or_else(|| "the backup you chose".to_string())
    })
}

/// Gives up a restore that is waiting: removes the app's own staged copy.
/// The backup it was copied from is not touched.
pub fn cancel_pending_restore(data_dir: &Path) -> Result<()> {
    if unfinished_restore(data_dir).is_some_and(|u| u.kept.is_some()) {
        // Cancelling now would leave no records in place, and the app would
        // open onto a new, empty database. (With nothing kept, nothing was
        // moved: there were no records before, and cancelling leaves none.)
        return Err("The restore cannot be cancelled now, because it has already started: your records are not in place. Finish the restore, or put your previous records back.".into());
    }
    let staged = data_dir.join(STAGED_FILE);
    if staged.exists() {
        fs::remove_file(&staged).map_err(|e| {
            format!("The restore that is waiting could not be cancelled ({e}). Close PIToolkit and open it again, then try again.")
        })?;
    }
    remove_own(&staged);
    remove_own(&data_dir.join(STAGING_PARTIAL));
    let _ = fs::remove_file(data_dir.join(STAGED_INFO));
    Ok(())
}

/// What happened to a restore at start-up.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum RestoreOutcome {
    #[serde(rename_all = "camelCase")]
    Applied {
        /// The backup the records came from, as the PI chose it.
        backup: String,
        /// The file the previous records were moved to, or `None` when there were none.
        kept_as: Option<String>,
        folder: String,
    },
    #[serde(rename_all = "camelCase")]
    Failed {
        backup: String,
        /// What happened and what state things are in, ready to show.
        message: String,
        folder: String,
    },
}

/// The first name `pitoolkit-before-restore-<stamp>.db`, then `…-2.db`, `…-3.db`,
/// that is free together with all of its side-file names.
pub fn kept_name(data_dir: &Path, stamp: &str) -> String {
    kept_name_with(data_dir, KEPT_PREFIX, stamp)
}

/// `kept_name` with the given prefix (`KEPT_PREFIX`, `UNENCRYPTED_KEPT_PREFIX`
/// or `SET_ASIDE_PREFIX`). The name is also free with `COMPANION_KEY_SUFFIX`.
pub fn kept_name_with(data_dir: &Path, prefix: &str, stamp: &str) -> String {
    let taken = |name: &str| {
        let path = data_dir.join(name);
        path.symlink_metadata().is_ok()
            || SIDE_SUFFIXES.iter().chain([COMPANION_KEY_SUFFIX].iter()).any(|s| side_file(&path, s).symlink_metadata().is_ok())
    };
    let first = format!("{prefix}{stamp}.db");
    if !taken(&first) {
        return first;
    }
    (2..)
        .map(|n| format!("{prefix}{stamp}-{n}.db"))
        .find(|name| !taken(name))
        .expect("an unused name")
}

/// Renames a file, refusing if anything is already at the destination. (On
/// Windows a plain rename would replace an existing file.)
pub fn move_new(from: &Path, to: &Path) -> io::Result<()> {
    if to.symlink_metadata().is_ok() {
        return Err(io::Error::new(io::ErrorKind::AlreadyExists, format!("{} already exists", to.display())));
    }
    fs::rename(from, to)
}

/// Puts a staged restore in place. Call it at start-up, before anything
/// opens the database. Returns `None` when no restore is waiting.
///
/// The order of the steps, and what the next start finds and does if the
/// process dies just after each one. (`live` is `pitoolkit.db`, `staged` is
/// `pitoolkit-restore-staged.db`, `note` is `pitoolkit-restore-moving.txt`,
/// `kept` is the `pitoolkit-before-restore-…` name written in the note.)
///
/// | # | Step | If the process dies just after it, the next start… |
/// |---|------|-----------------------------------------------------|
/// | 1 | Check `staged` (it stands alone, so this adds nothing beside it). | finds `staged` and `live` as before, and starts again at 1. |
/// | 2 | Let SQLite finish `live`'s log or journal into `live`, then remove the side files left empty. If that fails, stop: nothing has been moved. | finds `live` whole (SQLite's own checkpoint and rollback survive a crash at any point), and starts again at 1. |
/// | 3 | Write `note`, naming `kept`, and flush it to disk. | finds `note` but `live` still in place, so `note` is out of date: it starts again at 1 and writes a new one. |
/// | 4 | Rename `live` to `kept`. It is one file: no side file is ever moved. | finds no `live`, and `note` naming a `kept` that exists: it goes straight to 5. Until then the start-up screen offers only "Finish the restore" or "Put back my previous records" (`unfinished_restore`). |
/// | 5 | Check that nothing is left beside the `live` name (a log or journal there would be applied to the restored records); remove empty ones. | as after 4. |
/// | 6 | Rename `staged` to `live`. | finds no `staged`, `live` in place and `note`: it reports the restore as applied, naming `kept`, and goes to 7. |
/// | 7 | Remove `note` and the note of the backup's name. | finds nothing waiting: `None`. |
///
/// `key` is used for whichever of the two files is encrypted; a plain file is
/// read as plain. So the staged copy and the current records need not be
/// alike: turning encryption on or off stages a copy that is not. When plain
/// records are moved aside for encrypted ones, `kept` is named
/// `pitoolkit-before-encryption-…` instead, so the unencrypted copy is easy
/// to see and to delete (`delete_unencrypted_copy`). Plain records replaced by a
/// restored backup are kept under the ordinary `pitoolkit-before-restore-` name. With no key, an
/// encrypted staged copy cannot be checked, so nothing is changed and the
/// restore stays waiting.
///
/// If step 4 or 6 fails, the moves already made are undone, so the previous
/// database is where it was and working, and `staged` is kept, so the
/// restore is tried again at the next start. If the undo itself fails,
/// `note` is left in place, so the next start (or "Finish the restore")
/// picks up at step 5 instead of moving anything apart.
pub fn apply_pending_restore(data_dir: &Path, schema: &Schema, stamp: &str, key: Option<&RecordsKey>) -> Option<RestoreOutcome> {
    apply_with(data_dir, schema, stamp, key, &mut |from, to| move_new(from, to))
}

/// The kept file named in the note written at step 3, when that file is there.
fn noted_kept(data_dir: &Path) -> Option<String> {
    let text = fs::read_to_string(data_dir.join(RESTORE_MOVING)).ok()?;
    let name = text.lines().next()?.trim().to_string();
    (is_kept_name(&name) && data_dir.join(&name).is_file()).then_some(name)
}

/// Writes a small note and makes sure it reaches the disk before the next step.
fn write_synced(path: &Path, text: impl AsRef<[u8]>) -> io::Result<()> {
    let mut file = OpenOptions::new().write(true).create(true).truncate(true).open(path)?;
    io::Write::write_all(&mut file, text.as_ref())?;
    file.sync_all()
}

/// True when `pitoolkit.db` holds something (an empty file is what a new install leaves).
fn live_has_records(live: &Path) -> bool {
    fs::metadata(live).map(|m| !m.is_file() || m.len() > 0).unwrap_or(false)
}

/// Clears the `pitoolkit.db` name for a file being moved there: an empty
/// `pitoolkit.db` and empty side files are removed. Refuses, naming them, if
/// a side file with something in it is there: SQLite would apply it to the
/// file put in place, which it does not belong to.
fn clear_live_name(live: &Path) -> std::result::Result<(), String> {
    if fs::metadata(live).map(|m| m.is_file() && m.len() == 0).unwrap_or(false) {
        fs::remove_file(live).map_err(|e| e.to_string())?;
    }
    remove_empty_sides(live);
    let left: Vec<String> = SIDE_SUFFIXES
        .iter()
        .map(|s| side_file(live, s))
        .filter(|p| p.symlink_metadata().is_ok())
        .map(|p| format!("\"{}\"", file_name_of(&p)))
        .collect();
    if left.is_empty() {
        Ok(())
    } else {
        Err(left.join(", "))
    }
}

/// `apply_pending_restore` with the file move supplied, so tests can make any step fail.
pub(crate) fn apply_with(
    data_dir: &Path,
    schema: &Schema,
    stamp: &str,
    key: Option<&RecordsKey>,
    mover: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> Option<RestoreOutcome> {
    let staged = data_dir.join(STAGED_FILE);
    let live = data_dir.join(DATABASE_FILE);
    let note = data_dir.join(RESTORE_MOVING);
    let folder = data_dir.to_string_lossy().into_owned();
    let backup = fs::read_to_string(data_dir.join(STAGED_INFO))
        .ok()
        .and_then(|text| text.lines().next().map(str::trim).filter(|l| !l.is_empty()).map(String::from))
        .unwrap_or_else(|| "the backup you chose".to_string());
    let tidy = || {
        let _ = fs::remove_file(data_dir.join(RESTORE_MOVING));
        let _ = fs::remove_file(data_dir.join(STAGED_INFO));
    };

    if !staged.is_file() {
        // Stopped after step 6: the restore is in place, only the tidying is left.
        if note.exists() && live_has_records(&live) {
            let kept_as = noted_kept(data_dir);
            tidy();
            return Some(RestoreOutcome::Applied { backup, kept_as, folder });
        }
        return None;
    }
    let failed = |message: String| Some(RestoreOutcome::Failed { backup: backup.clone(), message, folder: folder.clone() });
    // Stopped after step 4: the current records are already under their kept name.
    let resumed = if live_has_records(&live) { None } else { noted_kept(data_dir) };

    // 1. The staged copy was checked when it was made; check it again, since
    // it has sat on disk since then.
    let staged_facts = check_file(&staged, schema, Mode::OwnCopy, key);
    if let Err(problem) = &staged_facts {
        let problem = problem.message();
        return failed(match &resumed {
            None => format!(
                "The copy of the backup that was waiting to be restored could not be used, so nothing was changed. Your records are as they were. {problem}"
            ),
            Some(kept) => match put_back_moved(data_dir, kept, mover) {
                Ok(()) => format!(
                    "The copy of the backup that was waiting to be restored could not be used, so your previous records were put back. Your records are as they were. {problem}"
                ),
                Err(e) => stuck_message(&e, &[(live.clone(), data_dir.join(kept))]),
            },
        });
    }
    remove_own_sides(&staged);

    // Whether step 2 wrote a log into the records file: then "Nothing was
    // changed" is no longer true, even when everything after it is undone.
    let mut folded = false;
    let kept = match resumed {
        Some(kept) => Some(kept),
        None if live.symlink_metadata().is_ok() && live_has_records(&live) => {
            // 2. One self-contained file to keep: anything still in its log goes into it first.
            folded = has_pending_side(&live);
            if let Err(e) = fold_side_files(&live, key) {
                // SQLite may have written the log into the file, and removed
                // it, before it failed: "nothing was changed" may not be true.
                return failed(format!(
                    "The restore could not be started, because PIToolkit could not finish saving the records you have now into one file ({e}). While trying, it may have written their last changes into that file. The records file has not been moved, and the backup has not been put in place. Ask for help, and give them this message."
                ));
            }
            if let Err(left) = clear_live_name(&live) {
                return failed(format!(
                    "The restore could not be started, because files that belong with your records ({left}) could not be combined into them. {} Ask for help, and give them this message.",
                    as_they_were(folded)
                ));
            }
            // 3. Say where the records are going, before they go. Plain
            // records are named as the copy from before the password only
            // when the password is being turned on (the staged copy was made
            // from the records themselves); plain records replaced by a
            // restored backup are kept like any other restore's.
            let from_the_records = backup == DATABASE_FILE;
            let unencrypted_for_encrypted =
                from_the_records && is_plain_sqlite(&live) && staged_facts.as_ref().is_ok_and(|f| f.encrypted);
            let prefix = if unencrypted_for_encrypted { UNENCRYPTED_KEPT_PREFIX } else { KEPT_PREFIX };
            let name = kept_name_with(data_dir, prefix, stamp);
            if let Err(e) = write_synced(&note, &format!("{name}\n")) {
                return failed(format!(
                    "The restore could not be started, because PIToolkit could not write in its own folder ({e}). {} Check that the disk is not full, then try again.",
                    as_they_were(folded)
                ));
            }
            // 4. Move them aside.
            if let Err(e) = mover(&live, &data_dir.join(&name)) {
                let _ = fs::remove_file(&note);
                return failed(format!(
                    "The restore could not be finished, because the current records could not be moved aside ({e}). {} Close any other program that might be using PIToolkit's files, then try again.",
                    as_they_were(folded)
                ));
            }
            Some(name)
        }
        None => None,
    };

    // 5. Nothing may be left beside the name the restored records go to.
    if let Err(left) = clear_live_name(&live) {
        let detail = format!("files that do not belong to the restored records are in the way: {left}");
        return failed(undo_or_stuck(data_dir, &kept, folded, &detail, "Ask for help, and give them this message.", mover));
    }

    // 6. Put the restored records in place.
    if let Err(e) = mover(&staged, &live) {
        let detail = format!("the backup could not be put in place ({e})");
        let advice = "Close any other program that might be using PIToolkit's files, then try again.";
        return failed(undo_or_stuck(data_dir, &kept, folded, &detail, advice, mover));
    }

    // 7. Tidy up.
    tidy();
    Some(RestoreOutcome::Applied { backup, kept_as: kept, folder })
}

/// After a failure at step 5 or 6: moves the kept records back to
/// `pitoolkit.db` and says so, or says where everything is if that fails.
fn undo_or_stuck(
    data_dir: &Path,
    kept: &Option<String>,
    folded: bool,
    detail: &str,
    advice: &str,
    mover: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> String {
    match kept {
        None => format!("The restore could not be finished, because {detail}. Nothing was changed. {advice}"),
        Some(kept) => match put_back_moved(data_dir, kept, mover) {
            Ok(()) => format!("The restore could not be finished, because {detail}. {} {advice}", as_they_were(folded)),
            Err(e) => {
                let live = data_dir.join(DATABASE_FILE);
                format!("{} ({detail})", stuck_message(&e, &[(live, data_dir.join(kept))]))
            }
        },
    }
}

/// What a restore that was undone says about the records: nothing was
/// changed, or, when step 2 wrote their log into the file first, only that.
fn as_they_were(folded: bool) -> &'static str {
    if folded {
        "Your records are in their place, with the changes from their log written into the file, as opening them would do. The backup has not been put in place."
    } else {
        "Nothing was changed: your records are as they were."
    }
}

/// Moves the kept file named `kept` back to `pitoolkit.db` and removes the note.
/// On failure the note is left, so the next start can carry on from it.
fn put_back_moved(
    data_dir: &Path,
    kept: &str,
    mover: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> std::result::Result<(), String> {
    let live = data_dir.join(DATABASE_FILE);
    clear_live_name(&live).map_err(|left| format!("these files are in the way: {left}"))?;
    mover(&data_dir.join(kept), &live).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(data_dir.join(RESTORE_MOVING));
    Ok(())
}

fn remove_own_sides(path: &Path) {
    for suffix in SIDE_SUFFIXES {
        let _ = fs::remove_file(side_file(path, suffix));
    }
}

fn stuck_message(error: &str, stuck: &[(PathBuf, PathBuf)]) -> String {
    let list = stuck
        .iter()
        .map(|(original, now)| format!("\"{}\" is now named \"{}\"", file_name_of(original), file_name_of(now)))
        .collect::<Vec<_>>()
        .join("; ");
    format!(
        "The restore could not be finished ({error}), and putting the current records back did not fully work: {list}. Nothing has been deleted. When PIToolkit next opens it offers to finish the restore or to put your previous records back."
    )
}

/// A restore that stopped part-way: `pitoolkit.db` is not there, and the
/// records are in a kept file, or in the staged copy, or both. The app must
/// not open (the SQL plugin would make a new, empty database) until one of
/// them is put in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnfinishedRestore {
    /// The kept file holding the records from before the restore, which can be put back.
    pub kept: Option<String>,
    /// The restored records are waiting, so the restore can be finished.
    pub can_finish: bool,
}

/// Whether a restore stopped part-way. See `UnfinishedRestore`.
pub fn unfinished_restore(data_dir: &Path) -> Option<UnfinishedRestore> {
    if live_has_records(&data_dir.join(DATABASE_FILE)) {
        return None;
    }
    let kept = noted_kept(data_dir);
    let can_finish = restore_pending(data_dir);
    (kept.is_some() || can_finish).then_some(UnfinishedRestore { kept, can_finish })
}

/// For a restore that stopped part-way: gives it up and puts the records from
/// before it back as `pitoolkit.db`. Returns the kept file's name.
///
/// The waiting copy is removed first and the note last, so if this stops
/// part-way the next start still knows which file to put back.
pub fn put_back_previous(data_dir: &Path) -> Result<String> {
    let live = data_dir.join(DATABASE_FILE);
    if live_has_records(&live) {
        return Err("Your records are already in place, so there is nothing to put back.".into());
    }
    let Some(kept) = noted_kept(data_dir) else {
        return Err("PIToolkit could not find which file holds your previous records, so nothing was changed. Ask for help, and give them this message.".into());
    };
    let staged = data_dir.join(STAGED_FILE);
    if staged.exists() {
        fs::remove_file(&staged).map_err(|e| {
            format!("The restore could not be given up ({e}), so nothing was changed. Close PIToolkit and open it again, then try again.")
        })?;
    }
    remove_own(&staged);
    remove_own(&data_dir.join(STAGING_PARTIAL));
    let _ = fs::remove_file(data_dir.join(STAGED_INFO));
    put_back_moved(data_dir, &kept, &mut |from, to| move_new(from, to)).map_err(|e| {
        format!(
            "Your previous records could not be put back ({e}). They are safe in the file \"{kept}\". Close any other program that might be using PIToolkit's files, then try again."
        )
    })?;
    Ok(kept)
}

// ---------------------------------------------------------------------------
// The app's own database at start-up.

/// The app's database as found at start-up, before anything opens it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum DatabaseStatus {
    /// No database yet (a new install), or one that holds nothing.
    Fresh,
    /// At this app's schema version.
    #[serde(rename_all = "camelCase")]
    Current { version: i64 },
    /// At an earlier schema version: opening it will bring it up to date.
    #[serde(rename_all = "camelCase")]
    Older { version: i64, app_version: i64 },
    /// From a newer version of the app. This version must not open it.
    #[serde(rename_all = "camelCase")]
    Newer { version: i64, app_version: i64 },
    /// Records a schema step this version knows by number but not by
    /// content. The SQL plugin would refuse to open it.
    #[serde(rename_all = "camelCase")]
    Changed { version: i64 },
    /// The file could not be read as a database.
    #[serde(rename_all = "camelCase")]
    Unreadable { message: String },
}

/// Reports the state of `pitoolkit.db` in `data_dir`, before anything has it
/// open. Reads only its list of applied schema steps.
///
/// It is never stricter than SQLite about the app's own database: if SQLite
/// can open and read it, the answer is not "unreadable". And it changes the
/// file only where SQLite itself would on opening it, never for a database
/// from a newer version:
///
/// - **No log or journal with anything in it** (the usual case): the file
///   stands alone. It is read read-only and immutable, which changes nothing
///   and makes no file beside it.
/// - **A log or journal that SQLite still has to finish** (the app was closed
///   part-way through a write, or a checkpoint was cut off): the main file
///   alone is not the whole database, so its header is not judged. A copy of
///   the files is made and read first. If the copy is from a newer version,
///   that is the answer and the live files are left exactly as found.
///   Otherwise SQLite is let finish the live file once, as it would when the
///   app opens it (committed changes are kept, a cut-off write is undone),
///   and the file, now standing alone, is checked as above. If SQLite cannot
///   finish it, the copy's answer is given, since that is what SQLite sees.
///
/// With a `key`, encrypted records are read with it (a log left beside them
/// is encrypted too, and is finished with the key). Plain records are read
/// as plain either way. Without a key, encrypted records are "not a
/// database PIToolkit can read", as they were before encryption existed; a
/// wrong key, or a damaged file, gives the same answer.
pub fn database_status(data_dir: &Path, schema: &Schema, key: Option<&RecordsKey>) -> DatabaseStatus {
    let live = data_dir.join(DATABASE_FILE);
    match fs::metadata(&live) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return DatabaseStatus::Fresh,
        Ok(meta) if meta.is_file() && meta.len() == 0 => return DatabaseStatus::Fresh,
        _ => {}
    }
    if has_pending_side(&live) {
        let copy = data_dir.join(STARTUP_COPY);
        let seen = copy_and_check_as(&live, &copy, schema, Mode::CopyVersion, key);
        remove_own(&copy);
        if matches!(seen, Err(Problem::Newer { .. })) {
            return status_of(seen, schema);
        }
        // Encrypted records the key did not open (a wrong key, or damage) are
        // left exactly as found: SQLite would otherwise still fold the log
        // into the file as it closed, and the PI may yet type the right key.
        if seen.is_err() && check::key_for(&live, key).is_some() {
            return status_of(seen, schema);
        }
        if fold_side_files(&live, key).is_err() || has_pending_side(&live) {
            return status_of(seen, schema);
        }
    }
    let found = check_file(&live, schema, Mode::Live, key);
    if !matches!(found, Err(Problem::Newer { .. })) {
        // Empty side files left by an earlier version of this check.
        remove_empty_sides(&live);
    }
    status_of(found, schema)
}

/// `database_status` for when the app may already have the database open
/// (the support file asks for it from Settings): nothing is ever written,
/// finished or removed. A database with a log to finish is read through a copy.
/// `key` as for `database_status`.
pub fn database_status_while_open(data_dir: &Path, schema: &Schema, key: Option<&RecordsKey>) -> DatabaseStatus {
    let live = data_dir.join(DATABASE_FILE);
    match fs::metadata(&live) {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return DatabaseStatus::Fresh,
        Ok(meta) if meta.is_file() && meta.len() == 0 => return DatabaseStatus::Fresh,
        _ => {}
    }
    if has_pending_side(&live) {
        let copy = data_dir.join(STARTUP_COPY);
        let seen = copy_and_check_as(&live, &copy, schema, Mode::CopyVersion, key);
        remove_own(&copy);
        return status_of(seen, schema);
    }
    status_of(check_file(&live, schema, Mode::Live, key), schema)
}

fn status_of(found: std::result::Result<Facts, Problem>, schema: &Schema) -> DatabaseStatus {
    match found {
        Ok(facts) if facts.version == schema.latest() => DatabaseStatus::Current { version: facts.version },
        Ok(facts) => DatabaseStatus::Older { version: facts.version, app_version: schema.latest() },
        Err(Problem::NoRecords) | Err(Problem::Missing) => DatabaseStatus::Fresh,
        Err(Problem::Newer { found, supported }) => DatabaseStatus::Newer { version: found, app_version: supported },
        Err(Problem::Changed { version }) | Err(Problem::Unfinished { version }) => DatabaseStatus::Changed { version },
        Err(problem) => DatabaseStatus::Unreadable {
            message: match problem {
                Problem::NotSqlite | Problem::NotPitoolkit | Problem::NotAFile => {
                    "The records file is not a database PIToolkit can read.".to_string()
                }
                Problem::Damaged(detail) => format!("The records file is damaged. (Details: {detail})"),
                other => other.message(),
            },
        },
    }
}

// ---------------------------------------------------------------------------
// A copy of the database in a folder the PI chooses.

/// A copy that was written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedCopy {
    pub path: String,
    pub file_name: String,
}

fn join_name(folder: &Path, name: &str) -> PathBuf {
    folder.join(name)
}

/// Switches one of our own working copies out of write-ahead-log mode, so
/// the file is complete on its own and opening it never adds files beside it.
fn use_rollback_journal(path: &Path, key: Option<&RecordsKey>) -> Result<()> {
    let key = check::key_for(path, key).map(RecordsKey::pragma_value);
    let path = path.to_path_buf();
    run_sqlite(async move {
        use sqlx::{ConnectOptions, Connection};
        let options = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(false)
            .disable_statement_logging();
        let mut conn = check::connect_keyed(options, key.as_ref()).await.map_err(|e| e.to_string())?;
        let result = sqlx::query("PRAGMA journal_mode = DELETE").execute(&mut conn).await.map(|_| ());
        let closed = conn.close().await;
        result.and(closed).map_err(|e| e.to_string())
    })?
}

/// Copies the app's database (which nothing has open) into `folder` as
/// `file_name`, never replacing a file that is there. The copy is checked
/// before it is given its final name, so a file with that name is always a
/// whole, usable backup. Encrypted records give a copy encrypted with the
/// same key (it is the same bytes); `key` is needed to check it.
pub fn copy_database_to_folder(
    data_dir: &Path,
    folder: &Path,
    file_name: &str,
    schema: &Schema,
    key: Option<&RecordsKey>,
) -> Result<SavedCopy> {
    let folder_text = folder.to_string_lossy();
    if !folder.is_dir() {
        return Err(format!(
            "The folder \"{folder_text}\" cannot be reached. If it is on a network drive, check that the drive is connected, then try again."
        ));
    }
    let live = data_dir.join(DATABASE_FILE);
    if !live.is_file() {
        return Err("There is no records database on this computer yet, so there is nothing to back up.".into());
    }
    let dest = join_name(folder, file_name);
    if dest.symlink_metadata().is_ok() {
        return Err(format!(
            "A file named \"{file_name}\" is already in that folder, so nothing was copied. Wait a moment and try again."
        ));
    }

    // A whole copy, with anything still in a journal folded in, made and
    // checked in the app's own folder first.
    let checked = data_dir.join(BACKUP_COPY);
    copy_and_check(&live, &checked, schema, key)?;
    // Like a copy made by "Back up now", it should need no files beside it.
    if let Err(e) = use_rollback_journal(&checked, key) {
        remove_own(&checked);
        return Err(format!("The backup could not be prepared ({e}). Nothing was copied. Try again."));
    }

    let partial = join_name(folder, &format!("{file_name}.partial"));
    let written = copy_synced(&checked, &partial).and_then(|_| {
        let expected = fs::metadata(&checked)?.len();
        let actual = fs::metadata(&partial)?.len();
        if expected == actual {
            Ok(())
        } else {
            Err(io::Error::other("the copy is not the same size as the original"))
        }
    });
    remove_own(&checked);
    if let Err(e) = written {
        let left = if partial.exists() && fs::remove_file(&partial).is_err() {
            format!(" An unfinished file named \"{file_name}.partial\" may be in the folder; it is not a backup and can be deleted.")
        } else {
            String::new()
        };
        return Err(format!(
            "The backup could not be written to \"{folder_text}\" ({e}). If it is on a network drive, check that the drive is connected.{left}"
        ));
    }
    if let Err(e) = move_new(&partial, &dest) {
        let _ = fs::remove_file(&partial);
        return Err(format!("The backup could not be given its name in \"{folder_text}\" ({e}). Nothing was copied. Try again."));
    }
    Ok(SavedCopy { path: dest.to_string_lossy().into_owned(), file_name: file_name.to_string() })
}

// ---------------------------------------------------------------------------
// Databases kept before a restore.

/// Why a kept database was kept, from its name.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum KeptKind {
    /// Moved aside by a restore (`KEPT_PREFIX`).
    BeforeRestore,
    /// The unprotected records from before the password was set (`UNENCRYPTED_KEPT_PREFIX`).
    BeforeProtection,
    /// Locked records set aside to start again (`SET_ASIDE_PREFIX`).
    SetAside,
}

/// A database that was moved aside by a restore, by turning the password
/// on, or by starting again without locked records.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptFile {
    pub file_name: String,
    pub path: String,
    pub kind: KeptKind,
    /// The file is encrypted: it does not start like plain SQLite.
    pub encrypted: bool,
    /// A key file (`<name>.key`) is kept beside it.
    pub has_key_file: bool,
    pub modified_ms: u64,
    pub size: u64,
}

/// What kind of kept file `name` is, or `None` when it is not one.
pub fn kept_kind(name: &str) -> Option<KeptKind> {
    if !is_kept_name(name) {
        return None;
    }
    Some(if name.starts_with(UNENCRYPTED_KEPT_PREFIX) {
        KeptKind::BeforeProtection
    } else if name.starts_with(SET_ASIDE_PREFIX) {
        KeptKind::SetAside
    } else {
        KeptKind::BeforeRestore
    })
}

/// True for `pitoolkit-before-restore-YYYYMMDD-HHMMSS.db` and `…-N.db`, and
/// the same with `pitoolkit-before-encryption-` and `pitoolkit-locked-`.
pub fn is_kept_name(name: &str) -> bool {
    let Some(rest) = kept_rest(name) else {
        return false;
    };
    let bytes = rest.as_bytes();
    if bytes.len() < 15 || bytes[8] != b'-' {
        return false;
    }
    let digits = |s: &[u8]| !s.is_empty() && s.iter().all(u8::is_ascii_digit);
    if !digits(&bytes[..8]) || !digits(&bytes[9..15]) {
        return false;
    }
    match &bytes[15..] {
        [] => true,
        [b'-', n @ ..] => digits(n),
        _ => false,
    }
}

/// The part of a kept name between its prefix and `.db`.
fn kept_rest(name: &str) -> Option<&str> {
    [KEPT_PREFIX, UNENCRYPTED_KEPT_PREFIX, SET_ASIDE_PREFIX]
        .iter()
        .find_map(|prefix| name.strip_prefix(prefix))
        .and_then(|r| r.strip_suffix(".db"))
}

fn kept_order(name: &str) -> (String, u64) {
    let rest = kept_rest(name).unwrap_or_default();
    let stamp = rest[..15].to_string();
    let n = rest.get(16..).and_then(|n| n.parse().ok()).unwrap_or(1);
    (stamp, n)
}

/// The kept databases in the data folder, newest first.
pub fn list_kept(data_dir: &Path) -> Result<Vec<KeptFile>> {
    let entries = match fs::read_dir(data_dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("The app's data folder could not be read ({e}).")),
    };
    let mut kept = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_kept_name(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let Some(kind) = kept_kind(&name) else { continue };
        kept.push(KeptFile {
            has_key_file: side_file(&entry.path(), COMPANION_KEY_SUFFIX).is_file(),
            file_name: name,
            kind,
            encrypted: !is_plain_sqlite(&entry.path()),
            path: entry.path().to_string_lossy().into_owned(),
            modified_ms: modified_ms(&meta),
            size: meta.len(),
        });
    }
    // The name holds the date and time, then a number when two were kept in the same second.
    kept.sort_by_key(|k| std::cmp::Reverse(kept_order(&k.file_name)));
    Ok(kept)
}

#[cfg(test)]
mod tests;
