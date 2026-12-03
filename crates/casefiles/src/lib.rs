//! File handling for PIToolkit case folders.
//!
//! A case folder is an ordinary folder, often on a network drive. Everything
//! here works on plain files so the PI can still open them in File Explorer.
//! Nothing in this crate overwrites or deletes an existing file.

use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;

/// Longest file name we will create, counted as Windows counts it (UTF-16
/// units: one for most characters, two for emoji). Windows allows 255 per
/// path segment; staying well under leaves room for long folder paths.
const MAX_NAME_CHARS: usize = 150;

/// Largest file `read_file` will read: 150 MB, the same as the largest email
/// the screens will read (an email with large attachments is the biggest file
/// they ask for). A Word template is far smaller. Anything bigger is the wrong
/// file, and reading it would only use memory.
pub const MAX_READ_BYTES: u64 = 150 * 1024 * 1024;

/// Kinds of file the app opens in their usual program without asking:
/// documents, PDFs, spreadsheets, presentations, pictures, video, sound,
/// emails, contact and calendar files, plain text and archives.
///
/// This is a list of what is allowed, not of what is refused: case folders
/// hold attachments that arrived by email from outside, and opening a file
/// runs whatever program Windows has for it. A kind of file that is not here
/// is refused, whether it is a program, a script, a shortcut or simply
/// unknown. Office files that can hold macros (`.docm`, `.xlsm`, …) are left
/// out on purpose: a saved attachment has lost the mark that makes Office
/// block its macros.
const OPEN_WITHOUT_ASKING: &[&str] = &[
    // Documents and text
    "doc", "docx", "dot", "dotx", "odt", "rtf", "txt", "text", "log", "md", "pdf", "wpd", "pages",
    // Spreadsheets and presentations
    "xls", "xlsx", "xlt", "xltx", "ods", "csv", "tsv", "numbers", "ppt", "pptx", "pps", "ppsx", "pot", "potx",
    "odp", "key",
    // Pictures
    "jpg", "jpeg", "jfif", "jpe", "png", "gif", "bmp", "tif", "tiff", "heic", "heif", "webp", "avif", "dng",
    "cr2", "cr3", "nef", "arw", "orf", "raf", "rw2",
    // Video
    "mp4", "m4v", "mov", "avi", "wmv", "mkv", "mpg", "mpeg", "3gp", "3g2", "webm", "mts", "m2ts", "flv", "asf",
    "vob",
    // Sound
    "mp3", "wav", "m4a", "wma", "aac", "flac", "ogg", "oga", "opus", "amr", "aif", "aiff",
    // Emails, contact cards and calendar files
    "msg", "eml", "vcf", "ics",
    // Archives
    "zip", "7z", "rar",
];

/// Kinds of file that open in the web browser. They are kept as evidence
/// (saved web pages), but a page from someone else can be a trap, so the
/// screens ask first.
const OPEN_AFTER_ASKING: &[&str] = &["htm", "html", "xht", "xhtml", "mht", "mhtml", "svg", "xml"];

/// Whether the app may open a file in its usual program.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenKind {
    /// Opens straight away.
    Open,
    /// Opens in the web browser, after the PI confirms.
    AskFirst,
    /// Never opened by the app: it could run a program, or its kind is not known.
    Refuse,
}

/// Decides from a file's name whether the app may open it.
///
/// The kind is the text after the last dot, compared without regard to
/// case. Anything Windows would read differently from how it looks is
/// refused rather than guessed at: a name ending in a dot or a space (which
/// Windows drops, so `report.pdf.exe.` is really `report.pdf.exe`), a colon
/// (an alternate data stream, `notes.txt:hidden.exe`), a path separator,
/// control characters, and invisible characters that can disguise a name.
/// A name with no extension is refused.
pub fn open_kind_for_name(name: &str) -> OpenKind {
    if name.is_empty()
        || name.ends_with('.')
        || name.ends_with(' ')
        || name
            .chars()
            .any(|c| matches!(c, ':' | '/' | '\\' | '"' | '<' | '>' | '|' | '?' | '*') || c.is_control() || is_invisible_format_char(c))
    {
        return OpenKind::Refuse;
    }
    let Some(dot) = name.rfind('.') else {
        return OpenKind::Refuse;
    };
    let extension = &name[dot + 1..];
    if extension.is_empty() || !extension.is_ascii() {
        return OpenKind::Refuse;
    }
    let extension = extension.to_ascii_lowercase();
    if OPEN_WITHOUT_ASKING.contains(&extension.as_str()) {
        OpenKind::Open
    } else if OPEN_AFTER_ASKING.contains(&extension.as_str()) {
        OpenKind::AskFirst
    } else {
        OpenKind::Refuse
    }
}

/// A file that was written into a case folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedFile {
    pub name: String,
    pub path: String,
    pub size: u64,
}

/// One entry in a case folder listing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    pub name: String,
    pub size: u64,
    pub modified_ms: u64,
    pub is_dir: bool,
}

/// Errors are returned as messages a person can act on.
pub type Result<T> = std::result::Result<T, String>;

/// Invisible format characters that change how a name is shown without
/// being seen. U+202E (right-to-left override) makes `Invoice\u{202E}fdp.exe`
/// show in File Explorer as `Invoiceexe.pdf`. Letters, accents and emoji are
/// not in this list.
fn is_invisible_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{00AD}'
            | '\u{061C}'
            | '\u{180E}'
            // U+200C and U+200D (the joiners) are kept: emoji such as family
            // groups and several scripts need them, and they cannot reorder text.
            | '\u{200B}'
            | '\u{200E}'..='\u{200F}'
            | '\u{202A}'..='\u{202E}'
            | '\u{2060}'..='\u{2064}'
            | '\u{2066}'..='\u{206F}'
            | '\u{FEFF}'
            | '\u{FFF9}'..='\u{FFFB}'
    )
}

/// Makes a name safe to use as a Windows file or folder name.
///
/// Outlook names a dragged email after its subject, which can contain
/// characters Windows refuses (`RE: Smith v. Jones` has a colon). Invisible
/// format characters, which can disguise a name, are removed.
pub fn sanitize_file_name(name: &str) -> String {
    let mut cleaned: String = name
        .chars()
        .filter(|&c| !is_invisible_format_char(c))
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();

    // Windows drops trailing dots and spaces, which makes names ambiguous.
    cleaned = cleaned
        .trim()
        .trim_end_matches(|c| c == '.' || c == ' ')
        .to_string();

    if cleaned.is_empty() {
        return "untitled".to_string();
    }

    if is_reserved_device_name(&cleaned) {
        cleaned.insert(0, '_');
    }

    shorten(&cleaned)
}

/// `CON`, `NUL`, `COM1` and friends cannot be file names on Windows, with or
/// without an extension. Windows also reserves `CONIN$` and `CONOUT$`, and
/// counts the superscript digits `¹`, `²` and `³` as port numbers (`COM¹`).
fn is_reserved_device_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim().to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") {
        return true;
    }
    let chars: Vec<char> = stem.chars().collect();
    chars.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && matches!(chars[3], '1'..='9' | '\u{00B9}' | '\u{00B2}' | '\u{00B3}')
}

/// A name's length the way Windows counts it: in UTF-16 units. Most
/// characters are one unit; emoji and some rarer letters are two.
fn utf16_len(text: &str) -> usize {
    text.encode_utf16().count()
}

/// The longest start of `text` that fits in `max` UTF-16 units, never
/// splitting a character.
fn take_utf16(text: &str, max: usize) -> &str {
    let mut used = 0;
    for (index, c) in text.char_indices() {
        used += c.len_utf16();
        if used > max {
            return &text[..index];
        }
    }
    text
}

/// Shortens an over-long name while keeping its extension. The result never
/// ends in a dot or a space, which Windows would drop.
fn shorten(name: &str) -> String {
    if utf16_len(name) <= MAX_NAME_CHARS {
        return name.to_string();
    }
    let (stem, ext) = split_extension(name);
    let ext_len = utf16_len(ext);
    let cut = if ext_len >= MAX_NAME_CHARS {
        // What follows the last dot is too long to be an extension worth keeping.
        take_utf16(name, MAX_NAME_CHARS).to_string()
    } else {
        format!("{}{}", take_utf16(stem, MAX_NAME_CHARS - ext_len).trim_end(), ext)
    };
    let cut = cut.trim_end_matches(|c| c == '.' || c == ' ');
    if cut.is_empty() {
        "untitled".to_string()
    } else {
        cut.to_string()
    }
}

/// Splits `report.final.docx` into (`report.final`, `.docx`). A name with no
/// dot, or only a leading dot, has no extension.
fn split_extension(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(index) if index > 0 => name.split_at(index),
        _ => (name, ""),
    }
}

/// Decodes text encoded with JavaScript's `encodeURIComponent`.
///
/// File names and folder paths travel from the screens as request headers,
/// which only carry plain ASCII.
pub fn percent_decode(input: &str) -> Result<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = bytes
                .get(i + 1..i + 3)
                // Two hex digits exactly: `from_str_radix` alone would take "+1".
                .filter(|pair| pair.iter().all(u8::is_ascii_hexdigit))
                .and_then(|pair| std::str::from_utf8(pair).ok())
                .and_then(|pair| u8::from_str_radix(pair, 16).ok())
                .ok_or_else(|| "The file details sent by the screen were not readable.".to_string())?;
            out.push(hex);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out)
        .map_err(|_| "The file details sent by the screen were not readable.".to_string())
}

/// Creates a new case folder inside `parent` and returns its path.
///
/// Refuses if the folder already exists, so an existing case folder is never
/// silently reused; the screens offer "link an existing folder" for that.
pub fn create_case_folder(parent: &Path, name: &str) -> Result<PathBuf> {
    require_folder(parent)?;
    let folder = parent.join(sanitize_file_name(name));
    match fs::create_dir(&folder) {
        Ok(()) => Ok(folder),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(format!(
            "A folder named \"{}\" already exists there. Link the existing folder, or change the case title.",
            folder.file_name().unwrap_or_default().to_string_lossy()
        )),
        Err(e) => Err(describe(&e, &folder)),
    }
}

/// Creates a new folder inside a case folder (or inside one of its
/// subfolders) and returns its path. The name is made safe for Windows.
///
/// Refuses if a file or folder of that name is already there: nothing is
/// reused or replaced.
pub fn create_subfolder(parent: &Path, name: &str) -> Result<PathBuf> {
    require_folder(parent)?;
    if name.trim().is_empty() {
        return Err("Type a name for the new folder.".to_string());
    }
    let safe = sanitize_file_name(name);
    // "..." or "?" cleans to nothing, and the stand-in name for nothing is
    // not something the PI typed. Refuse instead of making a folder they
    // did not ask for.
    if safe == "untitled" && !name.trim().eq_ignore_ascii_case("untitled") {
        return Err("That name has no letters or numbers that Windows can use. Type another name.".to_string());
    }
    let folder = parent.join(safe);
    match fs::create_dir(&folder) {
        Ok(()) => Ok(folder),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => Err(format!(
            "\"{}\" already exists here. Choose another name.",
            folder.file_name().unwrap_or_default().to_string_lossy()
        )),
        Err(e) => Err(describe(&e, &folder)),
    }
}

/// Writes `bytes` into the case folder under a safe, unused name.
pub fn save_bytes(folder: &Path, name: &str, bytes: &[u8]) -> Result<SavedFile> {
    require_folder(folder)?;
    let (path, mut file) = create_unused(folder, &sanitize_file_name(name))?;
    if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
        drop(file);
        // Do not leave a partial file that looks like the real thing.
        let _ = fs::remove_file(&path);
        return Err(describe(&e, &path));
    }
    Ok(saved(&path, bytes.len() as u64))
}

/// Copies an existing file into the case folder under a safe, unused name.
/// The original is left where it is.
pub fn copy_into(folder: &Path, source: &Path) -> Result<SavedFile> {
    require_folder(folder)?;
    if !source.is_file() {
        return Err(format!("\"{}\" is not a file that can be copied.", source.display()));
    }
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "untitled".to_string());
    let (path, file) = create_unused(folder, &sanitize_file_name(&name))?;
    drop(file);
    match fs::copy(source, &path) {
        Ok(size) => Ok(saved(&path, size)),
        Err(e) => {
            let _ = fs::remove_file(&path);
            Err(describe(&e, source))
        }
    }
}

/// Lists what is in a case folder, newest first.
pub fn list_files(folder: &Path) -> Result<Vec<FileEntry>> {
    require_folder(folder)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(folder).map_err(|e| describe(&e, folder))? {
        let entry = entry.map_err(|e| describe(&e, folder))?;
        // A file that vanishes or cannot be read mid-listing is skipped, not fatal.
        let Ok(meta) = entry.metadata() else { continue };
        let modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        entries.push(FileEntry {
            name: entry.file_name().to_string_lossy().into_owned(),
            size: if meta.is_dir() { 0 } else { meta.len() },
            modified_ms,
            is_dir: meta.is_dir(),
        });
    }
    entries.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms).then_with(|| a.name.cmp(&b.name)));
    Ok(entries)
}

/// Reports whether `path` is a folder that can be reached right now.
pub fn folder_exists(path: &Path) -> bool {
    path.is_dir()
}

/// How many folders `unreachable_folders` looks at at the same time. Each
/// look at a folder on an offline network drive can wait for seconds.
const FOLDER_LOOKS_AT_ONCE: usize = 8;

/// Of `paths`, the places in the list (counted from 0, in order) of those
/// that are not folders that can be reached right now: `folder_exists` for
/// a whole list in one call, with an answer that holds only the few that
/// cannot be reached.
///
/// Each drive or network share in the list is looked at once first. When
/// it cannot be reached, nothing under it is looked at one by one, since
/// nothing under it can be reached either. The rest are looked at a few at
/// a time, and a path given twice is looked at once.
pub fn unreachable_folders(paths: &[PathBuf]) -> Vec<usize> {
    unreachable_with(paths, &|path: &Path| path.is_dir())
}

/// The drive or network share `path` is on, with its root (`C:\`,
/// `\\server\share\`, or `/`); `None` for a relative path.
fn location_root(path: &Path) -> Option<PathBuf> {
    use std::path::Component;
    let mut root = PathBuf::new();
    for part in path.components() {
        match part {
            Component::Prefix(_) | Component::RootDir => root.push(part.as_os_str()),
            _ => break,
        }
    }
    (!root.as_os_str().is_empty()).then_some(root)
}

/// `unreachable_folders` with the look at one folder given, for the tests.
fn unreachable_with(paths: &[PathBuf], is_dir: &(dyn Fn(&Path) -> bool + Sync)) -> Vec<usize> {
    use std::collections::{BTreeMap, BTreeSet};
    let roots: BTreeSet<PathBuf> = paths.iter().filter_map(|path| location_root(path).filter(|root| root != path)).collect();
    let root_reachable: BTreeMap<PathBuf, bool> = look_at_all(roots.into_iter().collect(), is_dir);
    let under_unreachable = |path: &Path| location_root(path).is_some_and(|root| root_reachable.get(&root) == Some(&false));
    let left: BTreeSet<PathBuf> = paths.iter().filter(|path| !under_unreachable(path)).cloned().collect();
    let reachable = look_at_all(left.into_iter().collect(), is_dir);
    paths
        .iter()
        .enumerate()
        .filter(|(_, path)| !reachable.get(*path).copied().unwrap_or(false))
        .map(|(at, _)| at)
        .collect()
}

/// Looks at each of `paths` once, `FOLDER_LOOKS_AT_ONCE` at a time.
fn look_at_all(paths: Vec<PathBuf>, is_dir: &(dyn Fn(&Path) -> bool + Sync)) -> std::collections::BTreeMap<PathBuf, bool> {
    use std::sync::atomic::{AtomicUsize, Ordering};
    let next = AtomicUsize::new(0);
    let found: Vec<Vec<(usize, bool)>> = std::thread::scope(|scope| {
        let workers: Vec<_> = (0..FOLDER_LOOKS_AT_ONCE.min(paths.len()))
            .map(|_| {
                scope.spawn(|| {
                    let mut mine = Vec::new();
                    loop {
                        let at = next.fetch_add(1, Ordering::Relaxed);
                        let Some(path) = paths.get(at) else { break };
                        mine.push((at, is_dir(path)));
                    }
                    mine
                })
            })
            .collect();
        // A look that panicked counts as not reached.
        workers.into_iter().map(|worker| worker.join().unwrap_or_default()).collect()
    });
    let mut answers = std::collections::BTreeMap::new();
    for (at, reachable) in found.into_iter().flatten() {
        answers.insert(paths[at].clone(), reachable);
    }
    answers
}

/// Reads a whole file, such as a Word template the PI keeps in a folder of
/// their own. Refuses a folder, a missing file and anything over
/// `MAX_READ_BYTES`.
pub fn read_file(path: &Path) -> Result<Vec<u8>> {
    if path.as_os_str().is_empty() {
        return Err("No file was given.".to_string());
    }
    // Checked before opening: on Windows, opening a folder fails as "access denied".
    let meta = fs::metadata(path).map_err(|e| describe_read(&e, path))?;
    if !meta.is_file() {
        return Err(format!("\"{}\" is not a file.", path.display()));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(too_large(path));
    }
    let mut file = fs::File::open(path).map_err(|e| describe_read(&e, path))?;
    // The file may grow while it is read; never read more than the limit allows.
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    (&mut file)
        .take(MAX_READ_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| describe_read(&e, path))?;
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(too_large(path));
    }
    Ok(bytes)
}

fn too_large(path: &Path) -> String {
    format!(
        "\"{}\" is larger than {} MB, which is too large for PIToolkit to read. Open it from File Explorer instead.",
        path.display(),
        MAX_READ_BYTES / (1024 * 1024)
    )
}

/// Checks that `path` is an existing regular file (not a folder or a link)
/// and says whether the app may open it in its usual program
/// (`open_kind_for_name`).
///
/// On Windows the name is checked as given and also as Windows itself
/// resolves it (the full, long name), and the stricter answer wins, so a
/// short `8.3` name such as `REPORT~1.DOC` cannot stand in for `report.docm`.
pub fn check_openable_file(path: &Path) -> Result<OpenKind> {
    let meta = fs::symlink_metadata(path).map_err(|e| describe_read(&e, path))?;
    if !meta.file_type().is_file() {
        return Err(format!("\"{}\" is not a file that can be opened.", path.display()));
    }
    let given = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut kind = open_kind_for_name(&given);
    if cfg!(windows) && kind != OpenKind::Refuse {
        let resolved = fs::canonicalize(path)
            .ok()
            .and_then(|real| real.file_name().map(|n| n.to_string_lossy().into_owned()));
        kind = match resolved {
            Some(real) => stricter(kind, open_kind_for_name(&real)),
            None => OpenKind::Refuse,
        };
    }
    Ok(kind)
}

/// What to do when the PI asks to open a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum OpenOutcome {
    /// Open it now in its usual program.
    Opened,
    /// Not opened: it opens in the web browser, so the PI must confirm first.
    AskFirst,
    /// Not opened, and never will be: it could run a program.
    Refused,
}

/// Decides whether to open `path` now. A web page (`OpenKind::AskFirst`)
/// opens only when `web_page_confirmed` is true; a refused file never opens.
pub fn decide_open(path: &Path, web_page_confirmed: bool) -> Result<OpenOutcome> {
    Ok(match check_openable_file(path)? {
        OpenKind::Open => OpenOutcome::Opened,
        OpenKind::AskFirst if web_page_confirmed => OpenOutcome::Opened,
        OpenKind::AskFirst => OpenOutcome::AskFirst,
        OpenKind::Refuse => OpenOutcome::Refused,
    })
}

fn stricter(a: OpenKind, b: OpenKind) -> OpenKind {
    match (a, b) {
        (OpenKind::Refuse, _) | (_, OpenKind::Refuse) => OpenKind::Refuse,
        (OpenKind::AskFirst, _) | (_, OpenKind::AskFirst) => OpenKind::AskFirst,
        _ => OpenKind::Open,
    }
}

fn require_folder(folder: &Path) -> Result<()> {
    if folder.as_os_str().is_empty() {
        return Err("No folder was given.".to_string());
    }
    if folder.is_dir() {
        Ok(())
    } else {
        Err(format!(
            "The folder \"{}\" cannot be reached. If it is on a network drive, check that the drive is connected.",
            folder.display()
        ))
    }
}

/// Creates a new, empty file in `folder`, adding " (2)", " (3)"... to the name
/// until it finds one that is free. `create_new` makes the check and the
/// creation a single step, so two saves at once cannot pick the same name.
fn create_unused(folder: &Path, name: &str) -> Result<(PathBuf, fs::File)> {
    let (stem, ext) = split_extension(name);
    for attempt in 1..=999u32 {
        let candidate = if attempt == 1 {
            name.to_string()
        } else {
            format!("{stem} ({attempt}){ext}")
        };
        let path = folder.join(candidate);
        match fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => return Ok((path, file)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(describe(&e, &path)),
        }
    }
    Err(format!("Too many files named \"{name}\" are already in the folder."))
}

fn saved(path: &Path, size: u64) -> SavedFile {
    SavedFile {
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        path: path.to_string_lossy().into_owned(),
        size,
    }
}

fn describe_read(error: &io::Error, path: &Path) -> String {
    match error.kind() {
        io::ErrorKind::PermissionDenied => format!(
            "Windows would not allow reading \"{}\". Close it in any other program and check the folder's permissions.",
            path.display()
        ),
        io::ErrorKind::NotFound => format!(
            "\"{}\" cannot be found. It may have been moved or renamed, or it is on a network drive that is not connected.",
            path.display()
        ),
        _ => format!("Could not read \"{}\": {error}", path.display()),
    }
}

fn describe(error: &io::Error, path: &Path) -> String {
    match error.kind() {
        io::ErrorKind::PermissionDenied => format!(
            "Windows would not allow writing to \"{}\". Check the folder's permissions.",
            path.display()
        ),
        io::ErrorKind::NotFound => format!(
            "\"{}\" cannot be reached. If it is on a network drive, check that the drive is connected.",
            path.display()
        ),
        _ => format!("Could not use \"{}\": {error}", path.display()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A throwaway folder under the system temp directory, removed on drop.
    struct TempFolder(PathBuf);

    impl TempFolder {
        fn new(label: &str) -> Self {
            let unique = format!(
                "casefiles-test-{label}-{}-{:?}",
                std::process::id(),
                std::thread::current().id()
            );
            let path = std::env::temp_dir().join(unique);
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

    #[test]
    fn sanitize_replaces_characters_windows_refuses() {
        assert_eq!(sanitize_file_name("RE: Smith v. Jones.msg"), "RE_ Smith v. Jones.msg");
        assert_eq!(sanitize_file_name("a<b>c\"d/e\\f|g?h*i.txt"), "a_b_c_d_e_f_g_h_i.txt");
        assert_eq!(sanitize_file_name("tab\there.pdf"), "tab_here.pdf");
    }

    #[test]
    fn sanitize_trims_and_never_returns_empty() {
        assert_eq!(sanitize_file_name("  notes.txt  "), "notes.txt");
        assert_eq!(sanitize_file_name("trailing dots..."), "trailing dots");
        assert_eq!(sanitize_file_name(""), "untitled");
        assert_eq!(sanitize_file_name(" . "), "untitled");
    }

    #[test]
    fn sanitize_blocks_path_escapes() {
        let name = sanitize_file_name("..\\..\\Windows\\system.ini");
        assert!(!name.contains('\\') && !name.contains('/'));
        assert_eq!(sanitize_file_name(".."), "untitled");
    }

    #[test]
    fn sanitize_guards_reserved_device_names() {
        assert_eq!(sanitize_file_name("CON"), "_CON");
        assert_eq!(sanitize_file_name("nul.txt"), "_nul.txt");
        assert_eq!(sanitize_file_name("COM1.msg"), "_COM1.msg");
        assert_eq!(sanitize_file_name("LPT9"), "_LPT9");
        // Ordinary names that merely start the same way are left alone.
        assert_eq!(sanitize_file_name("Contract.docx"), "Contract.docx");
        assert_eq!(sanitize_file_name("COM10.txt"), "COM10.txt");
        assert_eq!(sanitize_file_name("COM0.txt"), "COM0.txt");
    }

    #[test]
    fn sanitize_shortens_long_names_but_keeps_the_extension() {
        let long = format!("{}.msg", "x".repeat(400));
        let short = sanitize_file_name(&long);
        assert_eq!(short.chars().count(), MAX_NAME_CHARS);
        assert!(short.ends_with(".msg"));
    }

    #[test]
    fn sanitize_handles_non_ascii_names() {
        assert_eq!(sanitize_file_name("Déposition – Peña.msg"), "Déposition – Peña.msg");
        let long = format!("{}.pdf", "é".repeat(400));
        assert_eq!(sanitize_file_name(&long).chars().count(), MAX_NAME_CHARS);
    }

    #[test]
    fn sanitize_removes_invisible_direction_and_format_characters() {
        // Would show in File Explorer as "Invoiceexe.pdf".
        assert_eq!(sanitize_file_name("Invoice\u{202E}fdp.exe"), "Invoicefdp.exe");
        for c in [
            '\u{200B}', '\u{200E}', '\u{200F}', '\u{202A}', '\u{202B}', '\u{202C}',
            '\u{202D}', '\u{202E}', '\u{2060}', '\u{2061}', '\u{2062}', '\u{2063}', '\u{2064}', '\u{2066}',
            '\u{2067}', '\u{2068}', '\u{2069}', '\u{FEFF}', '\u{061C}', '\u{00AD}',
        ] {
            assert_eq!(sanitize_file_name(&format!("Re{c}port.pdf")), "Report.pdf", "U+{:04X}", c as u32);
        }
        // A name of nothing but invisible characters is no name.
        assert_eq!(sanitize_file_name("\u{202E}\u{200B}"), "untitled");
        // An invisible character cannot hide a trailing dot or a reserved name.
        assert_eq!(sanitize_file_name("notes.\u{200B}"), "notes");
        assert_eq!(sanitize_file_name("CON\u{200B}.txt"), "_CON.txt");
    }

    #[test]
    fn sanitize_keeps_letters_accents_and_emoji() {
        // Joined emoji and scripts that need the zero-width joiners stay whole.
        assert_eq!(sanitize_file_name("👨\u{200D}👩\u{200D}👧 photo.jpg"), "👨\u{200D}👩\u{200D}👧 photo.jpg");
        assert_eq!(sanitize_file_name("می\u{200C}خواهم.pdf"), "می\u{200C}خواهم.pdf");
        let subject = "🎉 Offre spéciale pour Zoë Ñúñez — 50 % de réduction 🛍️.msg";
        assert_eq!(sanitize_file_name(subject), subject);
        assert_eq!(sanitize_file_name("Αθήνα 東京 مرحبا.pdf"), "Αθήνα 東京 مرحبا.pdf");
    }

    #[test]
    fn percent_decode_round_trips_encode_uri_component() {
        assert_eq!(percent_decode("plain.txt").unwrap(), "plain.txt");
        assert_eq!(
            percent_decode("Z%3A%5CCases%5CSmith%20v.%20Jones").unwrap(),
            "Z:\\Cases\\Smith v. Jones"
        );
        assert_eq!(percent_decode("D%C3%A9position.msg").unwrap(), "Déposition.msg");
    }

    #[test]
    fn percent_decode_rejects_malformed_input() {
        assert!(percent_decode("bad%2").is_err());
        assert!(percent_decode("bad%zz").is_err());
        assert!(percent_decode("%ff%fe").is_err());
    }

    #[test]
    fn create_case_folder_makes_a_new_folder_and_refuses_duplicates() {
        let temp = TempFolder::new("create");
        let made = create_case_folder(&temp.0, "Smith v. Jones: subpoena").unwrap();
        assert!(made.is_dir());
        assert_eq!(made.file_name().unwrap(), "Smith v. Jones_ subpoena");

        let again = create_case_folder(&temp.0, "Smith v. Jones: subpoena");
        assert!(again.unwrap_err().contains("already exists"));
    }

    #[test]
    fn create_subfolder_makes_a_folder_and_never_reuses_a_name() {
        let temp = TempFolder::new("subfolder");
        let made = create_subfolder(&temp.0, "Photos: day 1").unwrap();
        assert!(made.is_dir());
        assert_eq!(made.file_name().unwrap().to_string_lossy(), "Photos_ day 1");

        // Inside a subfolder too.
        let inner = create_subfolder(&made, "Raw").unwrap();
        assert_eq!(inner, made.join("Raw"));
        assert!(inner.is_dir());

        // A folder of that name is not reused, and a file of that name is not replaced.
        let again = create_subfolder(&temp.0, "Photos: day 1").unwrap_err();
        assert!(again.contains("already exists"), "{again}");
        fs::write(temp.0.join("Notes"), b"keep").unwrap();
        let over_file = create_subfolder(&temp.0, "Notes").unwrap_err();
        assert!(over_file.contains("already exists"), "{over_file}");
        assert_eq!(fs::read(temp.0.join("Notes")).unwrap(), b"keep");
    }

    #[test]
    fn create_subfolder_cannot_leave_the_folder_it_is_given() {
        let temp = TempFolder::new("subfolder-inside");
        let case = create_subfolder(&temp.0, "Case").unwrap();
        // Separators and dots are made safe, so the folder is always directly inside.
        for name in ["..x", "../outside", "..\\elsewhere", "a/b", "C:\\Windows"] {
            let made = create_subfolder(&case, name).unwrap();
            assert_eq!(made.parent().unwrap(), case, "{name}");
        }
        assert!(!temp.0.join("outside").exists());
        assert!(!temp.0.join("elsewhere").exists());
    }

    #[test]
    fn create_subfolder_needs_a_name_and_a_reachable_parent() {
        let temp = TempFolder::new("subfolder-name");
        assert!(create_subfolder(&temp.0, "   ").unwrap_err().contains("Type a name"));
        // Names that clean to nothing are refused, not turned into "untitled".
        for name in [".", "..", "...", " . "] {
            let error = create_subfolder(&temp.0, name).unwrap_err();
            assert!(error.contains("no letters or numbers"), "{name}: {error}");
        }
        assert!(!temp.0.join("untitled").exists());
        // The PI may still ask for a folder called "untitled".
        assert!(create_subfolder(&temp.0, "Untitled").unwrap().is_dir());
        let error = create_subfolder(&temp.0.join("missing"), "Photos").unwrap_err();
        assert!(error.contains("cannot be reached"), "{error}");
    }

    #[test]
    fn create_case_folder_reports_an_unreachable_parent() {
        let temp = TempFolder::new("missing-parent");
        let missing = temp.0.join("not-here");
        let error = create_case_folder(&missing, "Case").unwrap_err();
        assert!(error.contains("cannot be reached"));
    }

    #[test]
    fn save_bytes_never_overwrites() {
        let temp = TempFolder::new("save");
        let first = save_bytes(&temp.0, "Request.msg", b"one").unwrap();
        let second = save_bytes(&temp.0, "Request.msg", b"two!").unwrap();
        let third = save_bytes(&temp.0, "Request.msg", b"3").unwrap();

        assert_eq!(first.name, "Request.msg");
        assert_eq!(second.name, "Request (2).msg");
        assert_eq!(third.name, "Request (3).msg");
        assert_eq!(fs::read(&first.path).unwrap(), b"one");
        assert_eq!(fs::read(&second.path).unwrap(), b"two!");
        assert_eq!(second.size, 4);
    }

    #[test]
    fn save_bytes_cleans_the_name_and_stays_inside_the_folder() {
        let temp = TempFolder::new("save-clean");
        let saved = save_bytes(&temp.0, "..\\..\\RE: urgent?.msg", b"x").unwrap();
        assert_eq!(Path::new(&saved.path).parent().unwrap(), temp.0);
        assert_eq!(saved.name, ".._.._RE_ urgent_.msg");
    }

    #[test]
    fn save_bytes_reports_an_unreachable_folder() {
        let temp = TempFolder::new("save-missing");
        let error = save_bytes(&temp.0.join("gone"), "a.txt", b"x").unwrap_err();
        assert!(error.contains("cannot be reached"));
        assert!(save_bytes(Path::new(""), "a.txt", b"x").is_err());
    }

    #[test]
    fn copy_into_copies_and_leaves_the_original() {
        let temp = TempFolder::new("copy");
        let source_dir = temp.0.join("downloads");
        let case_dir = temp.0.join("case");
        fs::create_dir_all(&source_dir).unwrap();
        fs::create_dir_all(&case_dir).unwrap();
        let source = source_dir.join("complaint.pdf");
        fs::write(&source, b"pdf bytes").unwrap();

        let first = copy_into(&case_dir, &source).unwrap();
        let second = copy_into(&case_dir, &source).unwrap();

        assert!(source.is_file());
        assert_eq!(first.name, "complaint.pdf");
        assert_eq!(second.name, "complaint (2).pdf");
        assert_eq!(fs::read(&second.path).unwrap(), b"pdf bytes");
        assert_eq!(first.size, 9);
    }

    #[test]
    fn copy_into_refuses_a_folder_or_missing_source() {
        let temp = TempFolder::new("copy-bad");
        assert!(copy_into(&temp.0, &temp.0).is_err());
        assert!(copy_into(&temp.0, &temp.0.join("nope.txt")).is_err());
        // A failed copy leaves nothing behind.
        assert!(list_files(&temp.0).unwrap().is_empty());
    }

    #[test]
    fn list_files_reports_names_sizes_and_folders() {
        let temp = TempFolder::new("list");
        fs::write(temp.0.join("a.txt"), b"12345").unwrap();
        fs::create_dir(temp.0.join("photos")).unwrap();

        let entries = list_files(&temp.0).unwrap();
        assert_eq!(entries.len(), 2);
        let file = entries.iter().find(|e| e.name == "a.txt").unwrap();
        assert_eq!((file.size, file.is_dir), (5, false));
        assert!(file.modified_ms > 0);
        let dir = entries.iter().find(|e| e.name == "photos").unwrap();
        assert!(dir.is_dir);
    }

    #[test]
    fn unreachable_folders_names_only_the_places_of_those_not_reached() {
        let temp = TempFolder::new("unreachable");
        let here = temp.0.join("Okafor background check");
        fs::create_dir(&here).unwrap();
        let file = temp.0.join("notes.txt");
        fs::write(&file, b"x").unwrap();
        let paths = vec![
            here.clone(),
            temp.0.join("missing"),
            file,
            PathBuf::new(),
            here.clone(),
            temp.0.join("missing"),
            temp.0.clone(),
        ];
        assert_eq!(unreachable_folders(&paths), vec![1, 2, 3, 5]);
        assert!(unreachable_folders(&[]).is_empty());
        // Many at once: the order of the answer is the order of the list.
        let many: Vec<PathBuf> = (0..500).map(|n| if n % 7 == 0 { temp.0.join(format!("gone {n}")) } else { here.clone() }).collect();
        assert_eq!(unreachable_folders(&many), (0..500).filter(|n| n % 7 == 0).collect::<Vec<_>>());
    }

    #[test]
    fn unreachable_folders_looks_at_each_path_once_and_skips_what_is_under_an_unreachable_drive() {
        use std::sync::Mutex;
        let root = location_root(&std::env::temp_dir()).unwrap();
        let paths: Vec<PathBuf> =
            (0..300).map(|n| root.join("Cases").join(format!("Case {}", n % 100))).collect();

        // The drive is there: each distinct folder is looked at once, and the drive once.
        let looked = Mutex::new(Vec::new());
        let missing = |path: &Path| path.ends_with("Case 13") || path.ends_with("Case 99");
        let answer = unreachable_with(&paths, &|path: &Path| {
            looked.lock().unwrap().push(path.to_path_buf());
            !missing(path)
        });
        assert_eq!(answer, (0..300).filter(|n| n % 100 == 13 || n % 100 == 99).collect::<Vec<_>>());
        let looked = looked.into_inner().unwrap();
        assert_eq!(looked.len(), 101, "{looked:?}");
        assert_eq!(looked.iter().filter(|path| **path == root).count(), 1);

        // The drive cannot be reached: only the drive is looked at, and every path is in the answer.
        let looked = Mutex::new(0);
        let answer = unreachable_with(&paths, &|_: &Path| {
            *looked.lock().unwrap() += 1;
            false
        });
        assert_eq!(answer, (0..300).collect::<Vec<_>>());
        assert_eq!(looked.into_inner().unwrap(), 1);

        // A relative path has no drive of its own and is looked at by itself.
        assert_eq!(location_root(Path::new("Cases/Case 1")), None);
        assert_eq!(unreachable_with(&[PathBuf::from("Cases/Case 1")], &|_: &Path| false), vec![0]);
    }

    #[cfg(windows)]
    #[test]
    fn a_drive_or_share_is_the_location_of_the_folders_on_it() {
        assert_eq!(location_root(Path::new(r"Z:\Cases\Okafor")), Some(PathBuf::from(r"Z:\")));
        assert_eq!(location_root(Path::new(r"\\DS220\Cases\Okafor")), Some(PathBuf::from(r"\\DS220\Cases\")));
        // A share that does not exist cannot be reached, and nothing under it is either.
        let gone = PathBuf::from(r"\\pitoolkit-test-no-such-server.invalid\Cases\Okafor");
        assert_eq!(unreachable_folders(&[gone.clone(), gone.join("Notes")]), vec![0, 1]);
    }

    #[test]
    fn folder_exists_is_false_for_files_and_missing_paths() {
        let temp = TempFolder::new("exists");
        let file = temp.0.join("f.txt");
        fs::write(&file, b"x").unwrap();
        assert!(folder_exists(&temp.0));
        assert!(!folder_exists(&file));
        assert!(!folder_exists(&temp.0.join("missing")));
    }

    #[test]
    fn read_file_returns_the_exact_bytes() {
        let temp = TempFolder::new("read");
        let path = temp.0.join("invoice.docx");
        let bytes: Vec<u8> = (0..=255u8).cycle().take(70_000).collect();
        fs::write(&path, &bytes).unwrap();
        assert_eq!(read_file(&path).unwrap(), bytes);
        let empty = temp.0.join("empty.docx");
        fs::write(&empty, b"").unwrap();
        assert_eq!(read_file(&empty).unwrap(), Vec::<u8>::new());
    }

    #[test]
    fn read_file_refuses_folders_missing_files_and_empty_paths() {
        let temp = TempFolder::new("read-bad");
        assert!(read_file(&temp.0).unwrap_err().contains("is not a file"));
        assert!(read_file(&temp.0.join("missing.docx")).unwrap_err().contains("cannot be found"));
        assert!(read_file(&temp.0.join("gone").join("a.docx")).unwrap_err().contains("cannot be found"));
        assert_eq!(read_file(Path::new("")).unwrap_err(), "No file was given.");
    }

    #[test]
    fn read_file_refuses_a_file_over_the_limit() {
        let temp = TempFolder::new("read-large");
        let at_limit = temp.0.join("at-limit.docx");
        fs::File::create(&at_limit).unwrap().set_len(MAX_READ_BYTES).unwrap();
        assert_eq!(read_file(&at_limit).unwrap().len() as u64, MAX_READ_BYTES);
        let over = temp.0.join("over.docx");
        fs::File::create(&over).unwrap().set_len(MAX_READ_BYTES + 1).unwrap();
        let error = read_file(&over).unwrap_err();
        assert!(error.contains("larger than 150 MB"), "{error}");
        assert!(error.contains("Open it from File Explorer"), "{error}");
    }

    #[test]
    fn open_kind_opens_ordinary_case_files() {
        for name in [
            "Invoice INV-1001.docx", "Complaint.pdf", "photo 1.JPG", "IMG_2041.HEIC", "clip.mp4", "Call.m4a",
            "RE_ Smith v. Jones.msg", "Saved.eml", "notes.txt", "Hours.xlsx", "old.xls", "letter.doc",
            "Attachments.zip", "Statement.rtf", "Deck.pptx", "Report.PdF", "report.final.v2.pdf",
            "Déposition – Peña.pdf", ".pdf",
        ] {
            assert_eq!(open_kind_for_name(name), OpenKind::Open, "{name}");
        }
    }

    #[test]
    fn open_kind_asks_first_for_web_pages() {
        for name in ["Facebook profile.htm", "page.HTML", "Saved page.mht", "archive.mhtml", "logo.svg", "feed.xml"] {
            assert_eq!(open_kind_for_name(name), OpenKind::AskFirst, "{name}");
        }
        // A web page hiding behind another kind is still a web page.
        assert_eq!(open_kind_for_name("report.pdf.html"), OpenKind::AskFirst);
    }

    #[test]
    fn open_kind_refuses_programs_scripts_and_shortcuts() {
        for ext in [
            "exe", "com", "scr", "pif", "bat", "cmd", "ps1", "psm1", "psd1", "vbs", "vbe", "js", "jse", "wsf", "wsh",
            "wsc", "hta", "msi", "msp", "mst", "msix", "msixbundle", "appx", "appxbundle", "appref-ms", "lnk", "url",
            "website", "scf", "cpl", "msc", "reg", "inf", "chm", "hlp", "iso", "img", "vhd", "vhdx", "jar", "jnlp",
            "dll", "ocx", "sys", "drv", "gadget", "application", "library-ms", "search-ms", "searchconnector-ms",
            "settingcontent-ms", "diagcab", "cab", "theme", "themepack", "desktopthemepackfile", "py", "pyw", "pl",
            "rb", "sh", "ws", "xll", "xlam", "docm", "dotm", "xlsm", "xltm", "xlsb", "pptm", "potm", "ppam", "ppsm",
            "sldm", "one", "onepkg", "accde", "mdb", "accdb", "mde", "ade", "adp", "mda", "mdt", "mdw", "mdz",
            "shb", "shs", "slk", "iqy", "rdp", "ica", "xbap", "crt", "cer", "der", "p7b", "pfx", "sct", "ins", "isp",
            "job", "lib", "ps2", "ps2xml", "psc1", "psc2", "mof", "xnk", "udl", "printerexport", "msu", "wim",
        ] {
            for name in [format!("file.{ext}"), format!("FILE.{}", ext.to_ascii_uppercase()), format!("Report.pdf.{ext}")] {
                assert_eq!(open_kind_for_name(&name), OpenKind::Refuse, "{name}");
            }
        }
    }

    #[test]
    fn open_kind_refuses_names_windows_would_read_differently() {
        for name in [
            // No extension, or an empty one.
            "README", "noextension", "trailing.", "",
            // Windows drops trailing dots and spaces, so these are really `.exe` files.
            "invoice.pdf.exe.", "invoice.pdf.exe ", "invoice.exe. . .", "photo.jpg ", "photo.jpg.",
            // Alternate data streams, and the stream syntax for the main data.
            "notes.txt:stream.exe", "notes.exe:Zone.Identifier", "notes.txt::$DATA", "C:report.pdf",
            // Path separators: this is a name, not a path.
            "..\\setup.exe\\report.pdf", "folder/report.pdf",
            // Characters that cannot be in a Windows name at all.
            "what?.pdf", "star*.pdf", "pipe|.pdf", "quote\".pdf", "a<b>.pdf",
            // Control characters and invisible characters that disguise a name.
            "tab\t.pdf", "new\nline.pdf", "nul\0.pdf", "Invoice\u{202E}fdp.exe", "Invoice\u{202E}exe.pdf",
            "Report\u{200B}.pdf", "Report.p\u{00AD}df",
            // An extension that is not plain ASCII.
            "report.pdｆ",
        ] {
            assert_eq!(open_kind_for_name(name), OpenKind::Refuse, "{name:?}");
        }
    }

    #[test]
    fn open_kind_decides_on_the_last_extension_only() {
        assert_eq!(open_kind_for_name("Complaint.pdf.exe"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("Complaint.exe.pdf"), OpenKind::Open);
        assert_eq!(open_kind_for_name("photo.jpg.lnk"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("invoice.docx.scr"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("Mixed.ExE"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("Mixed.HtMl"), OpenKind::AskFirst);
        // Unknown kinds are refused too: the list says what may open, not what may not.
        assert_eq!(open_kind_for_name("data.xyz"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("photo.jpgx"), OpenKind::Refuse);
        assert_eq!(open_kind_for_name("photo.jp"), OpenKind::Refuse);
    }

    #[test]
    fn open_kind_lists_do_not_overlap_and_are_lower_case() {
        for ext in OPEN_WITHOUT_ASKING.iter().chain(OPEN_AFTER_ASKING) {
            assert_eq!(ext.to_ascii_lowercase(), *ext);
            assert!(!ext.contains('.'));
        }
        for ext in OPEN_AFTER_ASKING {
            assert!(!OPEN_WITHOUT_ASKING.contains(ext), "{ext}");
        }
    }

    #[test]
    fn check_openable_file_checks_the_file_and_its_kind() {
        let temp = TempFolder::new("open");
        for (name, kind) in [
            ("Invoice INV-1001.docx", OpenKind::Open),
            ("REPORT.PDF", OpenKind::Open),
            ("Saved.eml", OpenKind::Open),
            ("page.html", OpenKind::AskFirst),
            ("setup.exe", OpenKind::Refuse),
            ("script.bat", OpenKind::Refuse),
            ("note.docx.exe", OpenKind::Refuse),
            ("noextension", OpenKind::Refuse),
        ] {
            let path = temp.0.join(name);
            fs::write(&path, b"x").unwrap();
            assert_eq!(check_openable_file(&path), Ok(kind), "{name}");
        }

        // A folder, even one named like a document.
        let folder = temp.0.join("folder.docx");
        fs::create_dir(&folder).unwrap();
        assert!(check_openable_file(&folder).unwrap_err().contains("not a file that can be opened"));
        // A missing file.
        assert!(check_openable_file(&temp.0.join("missing.docx")).unwrap_err().contains("cannot be found"));
    }

    #[test]
    fn decide_open_asks_before_a_web_page_and_never_opens_a_program() {
        let temp = TempFolder::new("decide");
        let pdf = temp.0.join("a.pdf");
        let page = temp.0.join("b.htm");
        let program = temp.0.join("c.exe");
        for path in [&pdf, &page, &program] {
            fs::write(path, b"x").unwrap();
        }
        assert_eq!(decide_open(&pdf, false), Ok(OpenOutcome::Opened));
        assert_eq!(decide_open(&page, false), Ok(OpenOutcome::AskFirst));
        assert_eq!(decide_open(&page, true), Ok(OpenOutcome::Opened));
        assert_eq!(decide_open(&program, false), Ok(OpenOutcome::Refused));
        // Confirming does not let a program through.
        assert_eq!(decide_open(&program, true), Ok(OpenOutcome::Refused));
        assert!(decide_open(&temp.0.join("gone.pdf"), true).is_err());
        assert_eq!(serde_json::to_string(&OpenOutcome::AskFirst).unwrap(), r#""askFirst""#);
    }

    #[cfg(unix)]
    #[test]
    fn check_openable_file_refuses_a_link() {
        let temp = TempFolder::new("open-link");
        let target = temp.0.join("real.exe");
        fs::write(&target, b"x").unwrap();
        // A link named like a document that points at a program.
        let link = temp.0.join("link.docx");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert!(check_openable_file(&link).unwrap_err().contains("not a file that can be opened"));
    }

    #[test]
    fn open_kind_serializes_for_the_screens() {
        assert_eq!(serde_json::to_string(&OpenKind::Open).unwrap(), r#""open""#);
        assert_eq!(serde_json::to_string(&OpenKind::AskFirst).unwrap(), r#""askFirst""#);
        assert_eq!(serde_json::to_string(&OpenKind::Refuse).unwrap(), r#""refuse""#);
    }

    #[test]
    fn results_serialize_with_camel_case_keys() {
        // The screens read `modifiedMs` and `isDir`; a rename here would break them.
        let entry = FileEntry { name: "a".into(), size: 1, modified_ms: 2, is_dir: false };
        assert_eq!(
            serde_json::to_string(&entry).unwrap(),
            r#"{"name":"a","size":1,"modifiedMs":2,"isDir":false}"#
        );
        let saved = SavedFile { name: "a".into(), path: "p".into(), size: 3 };
        assert_eq!(
            serde_json::to_string(&saved).unwrap(),
            r#"{"name":"a","path":"p","size":3}"#
        );
    }
}
