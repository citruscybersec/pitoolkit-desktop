//! Reading the key file, and replacing it so that a good copy is always on disk.
//!
//! A new key file is written beside the real one as `<name>.new`, flushed to
//! the disk, read back and checked, and only then renamed over the real one.
//! A rename within one folder replaces the file in one step (on Windows,
//! `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`, which is what
//! `std::fs::rename` calls), so at every moment the real name holds either
//! the old key file or the new one, never part of one.
//!
//! What a crash leaves, and what [`tidy`] does about it at the next start:
//!
//! | Stopped while… | On disk | `tidy` |
//! |---|---|---|
//! | writing `.new` | the real file (if any), part of `.new` | removes `.new` |
//! | after `.new` is written, before the rename | the real file (if any), a whole `.new` | removes `.new`: the real file still holds the old password, which is what the PI was last told works |
//! | after the rename | the new real file | nothing to do |
//!
//! A `.new` with no real file beside it is what turning encryption on leaves
//! if it stops before its key file is put in place, while the records are
//! still plain, so it is removed too. `tidy` never touches the real file.

use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use crate::format::{KeyFile, MAX_FILE_BYTES};
use crate::{Error, Result};

/// How often a rename refused with "access denied" is tried again. On
/// Windows a virus scanner or the search indexer may hold a file just
/// written for a moment.
const RENAME_TRIES: u32 = 5;
const RENAME_PAUSE: Duration = Duration::from_millis(100);

/// `<path>.new`: where a key file is written before it replaces `path`.
pub fn new_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".new");
    path.with_file_name(name)
}

fn file_name_of(path: &Path) -> String {
    path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

fn io_error(action: &'static str, path: &Path, e: &io::Error) -> Error {
    Error::Io { action, file: file_name_of(path), kind: e.kind(), detail: e.to_string() }
}

/// Reads and checks a key file. Refuses a file larger than
/// [`MAX_FILE_BYTES`] without reading it.
pub fn read(path: &Path) -> Result<KeyFile> {
    let meta = match fs::metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(Error::Missing { file: file_name_of(path) }),
        Err(e) => return Err(io_error("read", path, &e)),
    };
    if !meta.is_file() {
        return Err(Error::Damaged { reason: "it is not a file" });
    }
    if meta.len() > MAX_FILE_BYTES as u64 {
        return Err(Error::Damaged { reason: "it is far too large" });
    }
    let mut bytes = Vec::with_capacity(MAX_FILE_BYTES + 1);
    File::open(path)
        .and_then(|f| f.take(MAX_FILE_BYTES as u64 + 1).read_to_end(&mut bytes))
        .map_err(|e| io_error("read", path, &e))?;
    KeyFile::from_bytes(&bytes)
}

/// Writes `file` as `<path>.new`, flushes it to the disk, and reads it back
/// to check it. `path` itself is not touched. On failure `.new` is removed.
pub fn write_new(path: &Path, file: &KeyFile) -> Result<()> {
    let new = new_path(path);
    let bytes = file.to_bytes();
    let outcome = (|| {
        let mut out = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .open(&new)
            .map_err(|e| io_error("written", &new, &e))?;
        out.write_all(&bytes).and_then(|_| out.sync_all()).map_err(|e| io_error("written", &new, &e))?;
        drop(out);
        let back = fs::read(&new).map_err(|e| io_error("read back", &new, &e))?;
        if back != bytes || KeyFile::from_bytes(&back).as_ref() != Ok(file) {
            return Err(Error::Io {
                action: "written",
                file: file_name_of(&new),
                kind: io::ErrorKind::InvalidData,
                detail: "what was read back is not what was written".into(),
            });
        }
        Ok(())
    })();
    if outcome.is_err() {
        let _ = fs::remove_file(&new);
    }
    outcome
}

/// Renames a checked `<path>.new` over `path`. Refuses, changing nothing, if
/// `.new` is missing or is not a whole key file. On failure `path` is as it
/// was and `.new` is left for the caller to retry or for [`tidy`].
pub fn commit_new(path: &Path) -> Result<()> {
    commit_with(path, &mut |from, to| fs::rename(from, to))
}

/// `commit_new` with the rename supplied, so tests can make it fail.
pub(crate) fn commit_with(path: &Path, mover: &mut dyn FnMut(&Path, &Path) -> io::Result<()>) -> Result<()> {
    let new = new_path(path);
    // Never put anything but a whole key file under the real name.
    read(&new)?;
    let mut tries = 0;
    loop {
        tries += 1;
        match mover(&new, path) {
            Ok(()) => break,
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && tries < RENAME_TRIES => {
                std::thread::sleep(RENAME_PAUSE);
            }
            Err(e) => return Err(io_error("put in place", path, &e)),
        }
    }
    sync_folder(path);
    Ok(())
}

/// Replaces (or creates) the key file at `path` with `file`: writes and
/// checks `.new`, then renames it over `path`. On any failure `path` is
/// exactly as it was and no `.new` is left behind.
pub fn write(path: &Path, file: &KeyFile) -> Result<()> {
    write_with(path, file, &mut |from, to| fs::rename(from, to))
}

pub(crate) fn write_with(
    path: &Path,
    file: &KeyFile,
    mover: &mut dyn FnMut(&Path, &Path) -> io::Result<()>,
) -> Result<()> {
    write_new(path, file)?;
    let committed = commit_with(path, mover);
    if committed.is_err() {
        let _ = fs::remove_file(new_path(path));
    }
    committed
}

/// What [`tidy`] did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tidied {
    Nothing,
    /// A leftover `<path>.new` was removed.
    RemovedLeftover,
}

/// The start-up tidy: removes a leftover `<path>.new`. Never touches `path`.
/// Call it before reading the key file. See the table at the top of this module.
pub fn tidy(path: &Path) -> Result<Tidied> {
    let new = new_path(path);
    match fs::symlink_metadata(&new) {
        Ok(meta) if meta.is_file() => {
            fs::remove_file(&new).map_err(|e| io_error("removed", &new, &e))?;
            Ok(Tidied::RemovedLeftover)
        }
        // Not ours to remove: something else made a folder or a link with that name.
        _ => Ok(Tidied::Nothing),
    }
}

/// Makes the rename itself durable where the system allows it. On Windows
/// the rename is recorded by NTFS's own journal, and a folder cannot be
/// flushed from here.
fn sync_folder(path: &Path) {
    #[cfg(unix)]
    if let Some(folder) = path.parent() {
        let folder = if folder.as_os_str().is_empty() { Path::new(".") } else { folder };
        if let Ok(dir) = File::open(folder) {
            let _ = dir.sync_all();
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}
