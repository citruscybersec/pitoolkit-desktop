//! The app shell. It wires the screens to the local database, to the file
//! handling in the `casefiles` crate, and to the database-file handling in
//! the `dbfiles` crate (restore, start-up checks). Those crates hold the real
//! logic and its tests.
//!
//! It also keeps the log file (see "Logging" below and in AGENTS.md), and
//! registers the updater (the screens check for, download and install an
//! update through its own commands; see src/lib/updates.ts).

mod report;

use std::cell::Cell;
use std::path::{Path, PathBuf};

use casefiles::{FileEntry, SavedFile};
use dbfiles::{DatabaseInfo, DatabaseStatus, KeptFile, RestoreOutcome, SavedCopy, UnfinishedRestore};
use tauri::plugin::TauriPlugin;
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_log::fern::FormatCallback;
use tauri_plugin_log::log::{self, LevelFilter, Record};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy, WEBVIEW_TARGET};
use tauri_plugin_sql::{Migration, MigrationKind};

/// The database lives in the app's own data folder on this computer, never
/// on the network drive.
const DATABASE: &str = "sqlite:pitoolkit.db";

fn migrations() -> Vec<Migration> {
    vec![
        Migration {
            version: 1,
            description: "create cases",
            sql: "CREATE TABLE cases (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                client TEXT NOT NULL DEFAULT '',
                jurisdiction TEXT NOT NULL DEFAULT '',
                folder_path TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );",
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "create settings",
            sql: "CREATE TABLE settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );",
            kind: MigrationKind::Up,
        },
        // Versions 1 and 2 above shipped in test build 0.1.0 and must never
        // change. From version 3 on, the SQL is read from migrations/.
        Migration {
            version: 3,
            description: "contacts",
            sql: include_str!("../../migrations/0003_contacts.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "case details",
            sql: include_str!("../../migrations/0004_case_details.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "surveillance",
            sql: include_str!("../../migrations/0005_surveillance.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "evidence",
            sql: include_str!("../../migrations/0006_evidence.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "billing",
            sql: include_str!("../../migrations/0007_billing.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "service",
            sql: include_str!("../../migrations/0008_service.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "updates calendar",
            sql: include_str!("../../migrations/0009_updates_calendar.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "invoice issue",
            sql: include_str!("../../migrations/0010_invoice_issue.sql"),
            kind: MigrationKind::Up,
        },
    ]
}

// ---------------------------------------------------------------------------
// The database file: restore, the start-up check, and copies.

/// The app's schema, built from the same list the SQL plugin is given, so
/// the app's highest schema version comes from `migrations()` alone.
fn schema() -> dbfiles::Schema {
    dbfiles::Schema::new(migrations().iter().map(|m| (m.version, m.sql)))
}

/// The folder the SQL plugin keeps `pitoolkit.db` in: it joins the file name
/// from `DATABASE` onto `app_config_dir()`.
fn data_folder<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let folder = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("The app's data folder could not be found ({e})."))?;
    // The trial build never touches the records of a normal install.
    #[cfg(feature = "encrypted-records-trial")]
    let folder = folder.join(trial::FOLDER);
    Ok(folder)
}

/// What happened to a restore that was waiting at this start, if any.
struct RestoreReport(Option<RestoreOutcome>);

/// Applies a restore staged before the last restart. It runs while the app
/// is being built, before any window exists, so before the screens can ask
/// the SQL plugin to open the database.
fn restore_on_start<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("restore-on-start")
        .setup(|app, _api| {
            let folder = data_folder(app);
            if folder.is_err() {
                log::error!("The app's data folder could not be found, so no waiting restore could be looked for.");
            }
            let outcome = folder.ok().and_then(|folder| {
                let stamp = dbfiles::local_time("%Y%m%d-%H%M%S").unwrap_or_else(|_| "00000000-000000".to_string());
                dbfiles::apply_pending_restore(&folder, &schema(), &stamp)
            });
            // Only what happened: the backup's path and the message can
            // contain names. The screens log the message after scrubbing it.
            match &outcome {
                Some(RestoreOutcome::Applied { kept_as, .. }) => log::info!(
                    "Restore applied at start-up; the records before it were {}.",
                    if kept_as.is_some() { "kept under a new name" } else { "empty, so nothing was kept" }
                ),
                Some(RestoreOutcome::Failed { .. }) => log::warn!("Restore failed at start-up; the records were left as they were."),
                None => {}
            }
            app.manage(RestoreReport(outcome));
            Ok(())
        })
        .build()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StartupReport {
    status: DatabaseStatus,
    restore: Option<RestoreOutcome>,
    /// A restore is still waiting (it failed at this start).
    restore_pending: bool,
    /// A restore that stopped part-way: the records are not in place, so the
    /// app must not open until it is finished or the previous records are put back.
    unfinished: Option<UnfinishedRestore>,
    folder: String,
}

/// `recover` only from the start-up screens, before anything has opened the
/// database: the check may then let SQLite finish a log or journal left by a
/// write that was cut off. Otherwise (the support file, asked from Settings
/// while the database is open) nothing is changed.
fn report_for(folder: &Path, restore: Option<RestoreOutcome>, recover: bool) -> StartupReport {
    StartupReport {
        status: if recover {
            #[cfg(feature = "encrypted-records-trial")]
            let status = dbfiles::database_status_with_key(folder, &schema(), &dbfiles::RecordsKey::fixed_test_key());
            #[cfg(not(feature = "encrypted-records-trial"))]
            let status = dbfiles::database_status(folder, &schema());
            status
        } else {
            dbfiles::database_status_while_open(folder, &schema())
        },
        restore,
        restore_pending: dbfiles::restore_pending(folder),
        unfinished: dbfiles::unfinished_restore(folder),
        folder: folder.to_string_lossy().into_owned(),
    }
}

/// The start-up check. The start-up screens run it with `recover` before
/// anything opens the database; the support file runs it without.
#[tauri::command(async)]
fn startup_report(app: AppHandle, recover: Option<bool>) -> Result<StartupReport, String> {
    let folder = data_folder(&app)?;
    let restore = app.try_state::<RestoreReport>().and_then(|report| report.0.clone());
    Ok(report_for(&folder, restore, recover.unwrap_or(false)))
}

/// From the start-up screen, before anything has opened the database: puts a
/// restore that stopped part-way in place, then checks again.
#[tauri::command(async)]
fn finish_restore(app: AppHandle) -> Result<StartupReport, String> {
    let folder = data_folder(&app)?;
    let stamp = dbfiles::local_time("%Y%m%d-%H%M%S").unwrap_or_else(|_| "00000000-000000".to_string());
    let outcome = dbfiles::apply_pending_restore(&folder, &schema(), &stamp);
    match &outcome {
        Some(RestoreOutcome::Applied { .. }) => log::info!("Unfinished restore finished from the start-up screen."),
        Some(RestoreOutcome::Failed { .. }) => log::warn!("Unfinished restore could not be finished from the start-up screen."),
        None => {}
    }
    Ok(report_for(&folder, outcome, true))
}

/// From the start-up screen, before anything has opened the database: gives
/// up a restore that stopped part-way and puts the previous records back.
#[tauri::command(async)]
fn put_back_previous(app: AppHandle) -> Result<StartupReport, String> {
    let folder = data_folder(&app)?;
    dbfiles::put_back_previous(&folder)?;
    log::info!("Unfinished restore given up; the previous records were put back.");
    Ok(report_for(&folder, None, true))
}

/// The backup a waiting restore will put in place at the next start, if one is waiting.
#[tauri::command(async)]
fn pending_restore(app: AppHandle) -> Result<Option<String>, String> {
    Ok(dbfiles::pending_restore_backup(&data_folder(&app)?))
}

/// Checks a backup file without changing it, and says what it holds.
#[tauri::command(async)]
fn check_backup(app: AppHandle, path: String) -> Result<DatabaseInfo, String> {
    dbfiles::check_backup(&data_folder(&app)?, Path::new(&path), &schema())
}

/// Copies a checked backup into the data folder, to be put in place at the next start.
#[tauri::command(async)]
fn stage_restore(app: AppHandle, path: String) -> Result<DatabaseInfo, String> {
    dbfiles::stage_restore(&data_folder(&app)?, Path::new(&path), &schema())
}

/// Gives up a restore that is waiting. The backup it came from is not touched.
#[tauri::command(async)]
fn cancel_restore(app: AppHandle) -> Result<(), String> {
    dbfiles::cancel_pending_restore(&data_folder(&app)?)
}

/// Whether the shell opened the records itself, in which case the screens use
/// them without asking the SQL plugin to load them. In a normal build it does
/// not: `false`, and the screens load them through the plugin as always.
#[tauri::command]
async fn records_opened_by_shell(app: AppHandle) -> Result<bool, String> {
    #[cfg(feature = "encrypted-records-trial")]
    return trial::open_records(&app).await.map(|()| true);
    #[cfg(not(feature = "encrypted-records-trial"))]
    {
        let _ = app;
        Ok(false)
    }
}

/// The trial build of encrypted records (`encrypted-records-trial`).
///
/// The SQL plugin cannot be given a key: its connection string accepts no
/// pragmas. So the shell opens the pool itself, with the key set on every
/// connection, applies the same migrations the plugin would, and puts the
/// pool where the plugin keeps its own, under the same name. The plugin's
/// `select` and `execute` then use it unchanged.
#[cfg(feature = "encrypted-records-trial")]
mod trial {
    use super::{data_folder, migrations, DATABASE};
    use tauri::{AppHandle, Manager};
    use tauri_plugin_log::log;

    /// The trial's records live here, inside the app's data folder.
    pub const FOLDER: &str = "encrypted-records-trial";

    pub async fn open_records(app: &AppHandle) -> Result<(), String> {
        let instances = app.state::<tauri_plugin_sql::DbInstances>();
        let mut pools = instances.0.write().await;
        if pools.contains_key(DATABASE) {
            return Ok(());
        }
        let folder = data_folder(app)?;
        std::fs::create_dir_all(&folder).map_err(|e| format!("The app's data folder could not be used ({e})."))?;
        let steps = migrations().into_iter().map(|m| (m.version, m.description, m.sql)).collect();
        let key = dbfiles::RecordsKey::fixed_test_key();
        let pool = dbfiles::open_records_pool(&folder.join(dbfiles::DATABASE_FILE), &key, steps).await?;
        pools.insert(DATABASE.to_string(), tauri_plugin_sql::DbPool::Sqlite(pool));
        log::warn!("Trial build: records opened encrypted with the fixed test key, which protects nothing. Not for real records.");
        Ok(())
    }
}

/// Closes and reopens the app. The SQL plugin closes the database on the way out.
#[tauri::command]
fn restart_app(app: AppHandle) {
    app.request_restart();
}

/// Copies the database, which nothing has open yet, into a folder the PI chose.
#[tauri::command(async)]
fn copy_database_to_folder(app: AppHandle, folder: String) -> Result<SavedCopy, String> {
    let name = format!("pitoolkit-backup-{}.db", dbfiles::local_time("%Y-%m-%d-%H%M%S")?);
    dbfiles::copy_database_to_folder(&data_folder(&app)?, Path::new(&folder), &name, &schema())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct KeptFiles {
    folder: String,
    files: Vec<KeptFile>,
}

/// The databases kept by earlier restores, newest first, and where they are.
#[tauri::command(async)]
fn list_kept_databases(app: AppHandle) -> Result<KeptFiles, String> {
    let folder = data_folder(&app)?;
    Ok(KeptFiles {
        files: dbfiles::list_kept(&folder)?,
        folder: folder.to_string_lossy().into_owned(),
    })
}

// ---------------------------------------------------------------------------
// Logging. One file, `pitoolkit.log`, in the app's log folder
// (`%LOCALAPPDATA%\com.pitoolkit.desktop\logs` on Windows). What may be
// written to it is set out in AGENTS.md: no names, paths or anything the PI
// typed. The screens scrub their messages before sending them here.

/// The log file's name, without `.log`.
const LOG_FILE: &str = "pitoolkit";
/// A log file that would grow past this is renamed with the date and a new one is started.
const LOG_FILE_BYTES: u128 = 1024 * 1024;
/// How many of those renamed files are kept; the oldest is deleted when a newer one is made.
const LOG_FILES_KEPT: usize = 4;

/// `2026-11-27 14:05:07 -05:00`: local time with its offset from UTC.
const LOG_TIME: &[time::format_description::FormatItem<'_>] = time::macros::format_description!(
    "[year]-[month]-[day] [hour]:[minute]:[second] [offset_hour sign:mandatory]:[offset_minute]"
);

/// One line of the log: `<time> <level> [<source>] <message>`. Messages from
/// the screens are marked `screens` rather than with the plugin's guess at the
/// JavaScript source location, which is noise in a bundled app.
fn format_line(out: FormatCallback, message: &std::fmt::Arguments, record: &Record) {
    // Falls back to UTC, shown as +00:00, if the offset cannot be read.
    let now = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
    let stamp = now.format(LOG_TIME).unwrap_or_default();
    let source = if record.target().starts_with(WEBVIEW_TARGET) { "screens" } else { record.target() };
    let text = message.to_string().replace(['\r', '\n'], " ");
    out.finish(format_args!("{stamp} {:<5} [{source}] {text}", record.level()))
}

/// Opens the log file and makes it the destination of every log message.
///
/// Registered first, so the restore step and every later start-up step can
/// write to it. If the log cannot be opened (a full disk, no permission) the
/// app starts anyway, without a log: logging must never stop the PI working.
/// That is why the logger is built here with `split` rather than by the log
/// plugin's own setup, whose failure would stop the app from starting.
fn logging<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("logging")
        .setup(|app, _api| {
            #[allow(unused_mut)]
            let mut builder = tauri_plugin_log::Builder::new()
                .clear_targets()
                .target(Target::new(TargetKind::LogDir { file_name: Some(LOG_FILE.into()) }))
                .max_file_size(LOG_FILE_BYTES)
                .rotation_strategy(RotationStrategy::KeepSome(LOG_FILES_KEPT))
                // Names the renamed files by local time. It also replaces the
                // line format, so the app's own format is set after it.
                .timezone_strategy(TimezoneStrategy::UseLocal)
                .format(format_line)
                .level(LevelFilter::Info)
                // The SQL plugin's database library notes every statement at
                // a lower level; only its warnings (slow statements) are kept.
                .level_for("sqlx", LevelFilter::Warn);
            #[cfg(debug_assertions)]
            {
                builder = builder.target(Target::new(TargetKind::Stdout));
            }
            match builder.split(app) {
                Ok((_unused_plugin, max_level, logger)) => {
                    if tauri_plugin_log::attach_logger(max_level, logger).is_ok() {
                        log_panics();
                        log::info!(
                            "PIToolkit {} starting. WebView2 {}.",
                            app.package_info().version,
                            tauri::webview_version().unwrap_or_else(|_| "version unknown".to_string())
                        );
                    }
                }
                Err(_) => eprintln!("PIToolkit could not open its log file, so it is running without one."),
            }
            Ok(())
        })
        .build()
}

thread_local! {
    static IN_PANIC_HOOK: Cell<bool> = const { Cell::new(false) };
}

/// Writes a panic to the log before the usual panic handling runs.
///
/// Only the place in the source code is written, and the message only when it
/// is fixed text from the source (`panic!("...")`). A message built at run
/// time (`expect`, `unwrap`) can include a path or a name, so it is left out.
fn log_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if !IN_PANIC_HOOK.with(|flag| flag.replace(true)) {
            let place = info.location().map_or_else(
                || "an unknown place".to_string(),
                |at| {
                    // The last parts of the source path: enough to find it, without the build computer's folders.
                    let parts: Vec<&str> = at.file().split(['/', '\\']).collect();
                    format!("{}:{}", parts[parts.len().saturating_sub(3)..].join("/"), at.line())
                },
            );
            let detail = info
                .payload()
                .downcast_ref::<&str>()
                .copied()
                .unwrap_or("message not logged, because it may contain a name or a path");
            log::error!("The app stopped because of an internal error (panic) at {place}: {detail}");
            log::logger().flush();
            IN_PANIC_HOOK.with(|flag| flag.set(false));
        }
        previous(info);
    }));
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ShellInfo {
    /// The WebView2 runtime's version, if it can be read.
    webview: Option<String>,
    /// The folder holding the running program (`%LOCALAPPDATA%\PIToolkit`
    /// when installed), which an uninstall or an update can empty.
    program_folder: Option<String>,
    /// The app's own data folders: the records database
    /// (`%APPDATA%\com.pitoolkit.desktop`) and the log
    /// (`%LOCALAPPDATA%\com.pitoolkit.desktop`, with `logs` inside).
    data_folders: Vec<String>,
    /// The user's Documents folder, where a picker with nowhere better to start opens.
    documents_folder: Option<String>,
}

/// Facts that only the shell knows: for the support file, and the folders
/// the screens refuse as a place for the PI's own files.
#[tauri::command]
fn shell_info(app: AppHandle) -> ShellInfo {
    let text = |path: PathBuf| path.to_string_lossy().into_owned();
    let paths = app.path();
    let mut data_folders = Vec::new();
    for folder in [paths.app_config_dir(), paths.app_data_dir(), paths.app_local_data_dir(), paths.app_log_dir()]
        .into_iter()
        .flatten()
    {
        let folder = text(folder);
        if !data_folders.contains(&folder) {
            data_folders.push(folder);
        }
    }
    ShellInfo {
        webview: tauri::webview_version().ok(),
        program_folder: std::env::current_exe().ok().and_then(|exe| exe.parent().map(|p| text(p.to_path_buf()))),
        data_folders,
        documents_folder: paths.document_dir().ok().map(text),
    }
}

// ---------------------------------------------------------------------------
// Case folders.

/// Creates a new case folder inside `parent` and returns its full path.
#[tauri::command(async)]
fn create_case_folder(parent: String, name: String) -> Result<String, String> {
    casefiles::create_case_folder(Path::new(&parent), &name)
        .map(|path| path.to_string_lossy().into_owned())
}

/// Creates a new folder inside a case folder or one of its subfolders, and
/// returns its full path. Never reuses or replaces what is already there.
#[tauri::command(async)]
fn create_subfolder(parent: String, name: String) -> Result<String, String> {
    casefiles::create_subfolder(Path::new(&parent), &name)
        .map(|path| path.to_string_lossy().into_owned())
}

/// Reports whether a folder can be reached right now.
#[tauri::command(async)]
fn folder_exists(path: String) -> bool {
    casefiles::folder_exists(Path::new(&path))
}

/// Saves one dropped file into a case folder.
///
/// The file's bytes arrive as the raw request body. The folder and file name
/// arrive as headers, encoded with `encodeURIComponent`.
#[tauri::command(async)]
fn save_dropped_file(request: tauri::ipc::Request<'_>) -> Result<SavedFile, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("The dropped file did not arrive in a readable form.".to_string());
    };
    let folder = header(&request, "x-case-folder")?;
    let name = header(&request, "x-file-name")?;
    casefiles::save_bytes(Path::new(&folder), &name, bytes)
}

fn header(request: &tauri::ipc::Request<'_>, name: &str) -> Result<String, String> {
    let value = request
        .headers()
        .get(name)
        .ok_or_else(|| format!("The screen did not send the {name} detail."))?;
    let text = value
        .to_str()
        .map_err(|_| format!("The {name} detail was not readable."))?;
    casefiles::percent_decode(text)
}

/// Copies files chosen with the file picker into a case folder. Originals
/// are left where they are.
#[tauri::command(async)]
fn copy_files_into_case(folder: String, paths: Vec<String>) -> Result<Vec<SavedFile>, String> {
    paths
        .iter()
        .map(|source| casefiles::copy_into(Path::new(&folder), Path::new(source)))
        .collect()
}

/// Lists what is in a case folder, newest first.
#[tauri::command(async)]
fn list_case_files(folder: String) -> Result<Vec<FileEntry>, String> {
    casefiles::list_files(Path::new(&folder))
}

/// Opens a case folder in the system file manager.
#[tauri::command(async)]
fn open_folder(path: String) -> Result<(), String> {
    let folder = Path::new(&path);
    if !casefiles::folder_exists(folder) {
        return Err(format!(
            "The folder \"{path}\" cannot be reached. If it is on a network drive, check that the drive is connected."
        ));
    }

    launch(folder).map_err(|e| format!("Could not open the folder: {e}"))
}

/// Reads a whole file, such as a Word template in the PI's templates folder.
///
/// The bytes go back as a raw response, not JSON; the screens receive an
/// `ArrayBuffer`.
#[tauri::command(async)]
fn read_file(path: String) -> Result<tauri::ipc::Response, String> {
    casefiles::read_file(Path::new(&path)).map(tauri::ipc::Response::new)
}

/// Opens a file in its usual program, if `casefiles::decide_open` allows it.
/// A web page opens only once the PI has confirmed (`web_page_confirmed`);
/// anything that could run a program is never opened. Says what happened.
#[tauri::command(async)]
fn open_file(path: String, web_page_confirmed: bool) -> Result<casefiles::OpenOutcome, String> {
    let file = Path::new(&path);
    let outcome = casefiles::decide_open(file, web_page_confirmed)?;
    if outcome == casefiles::OpenOutcome::Opened {
        launch(file).map_err(|e| format!("Could not open the file: {e}"))?;
    }
    Ok(outcome)
}

/// Hands a checked file or folder to File Explorer, which opens it as a
/// double-click would. The path is quoted even without spaces, because
/// Explorer reads an unquoted comma as the end of the path (`Smith,J.pdf`).
fn launch(target: &Path) -> std::io::Result<()> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let text = target.as_os_str().to_string_lossy();
        if text.contains('"') {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "the name contains a quotation mark"));
        }
        // A trailing backslash would escape the closing quote; such a folder
        // path is passed as before.
        if text.ends_with('\\') {
            return std::process::Command::new("explorer").arg(target).spawn().map(|_| ());
        }
        return std::process::Command::new("explorer").raw_arg(format!("\"{text}\"")).spawn().map(|_| ());
    }
    #[cfg(target_os = "macos")]
    return std::process::Command::new("open").arg(target).spawn().map(|_| ());
    #[cfg(all(unix, not(target_os = "macos")))]
    return std::process::Command::new("xdg-open").arg(target).spawn().map(|_| ());
}

// ---------------------------------------------------------------------------
// Report a problem.

/// Opens the PI's email program with a new problem report to the support
/// address (see `report.rs`). `support_file` is the name the support file was
/// just saved under; anything else is refused. The email is built here from
/// fixed text and the version, so the screens cannot open another address.
#[tauri::command(async)]
fn email_problem_report(app: AppHandle, support_file: Option<String>) -> Result<(), String> {
    let address = report::problem_report_mailto(&app.package_info().version.to_string(), support_file.as_deref())?;
    launch_address(&address).map_err(|e| format!("Your email program could not be opened ({:?}).", e.kind()))?;
    log::info!("Problem report email handed to the email program.");
    Ok(())
}

/// Hands a `mailto:` address to Windows, which opens the PI's email program,
/// in the same way `launch` hands over a file. `report.rs` percent-encodes
/// the address, so it holds no space or quotation mark.
fn launch_address(address: &str) -> std::io::Result<()> {
    if !address.starts_with("mailto:") || address.contains(['"', ' ', '\r', '\n']) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "not a plain email address"));
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        return std::process::Command::new("explorer").raw_arg(format!("\"{address}\"")).spawn().map(|_| ());
    }
    #[cfg(target_os = "macos")]
    return std::process::Command::new("open").arg(address).spawn().map(|_| ());
    #[cfg(all(unix, not(target_os = "macos")))]
    return std::process::Command::new("xdg-open").arg(address).spawn().map(|_| ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    // Before every other plugin, as its documentation requires: a second
    // start of the app stops here, before it logs, restores or opens the
    // database, and the copy already running comes to the front instead.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            log::info!("PIToolkit was started again while open; the open window was brought to the front.");
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }));
    }
    builder = builder
        // First after that, so the restore step and everything after it can be logged.
        .plugin(logging())
        // Only the command the screens send their log lines through. Its own
        // logger is skipped: `logging()` has already set one up.
        .plugin(tauri_plugin_log::Builder::new().skip_logger().build())
        // Registered before the SQL plugin, and set up before any window is
        // made, so a staged restore is in place before anything can open the
        // database. (No database is preloaded: the screens open it.)
        .plugin(restore_on_start())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(DATABASE, migrations())
                .build(),
        );
    // In-app updates. The updater reads its settings (where to look, the
    // public key, `passive` install mode) from `plugins.updater` in
    // tauri.conf.json. It contacts the internet only when the screens call
    // its `check` or `download` command; it never installs by itself. The
    // process plugin restarts the app after an update where the installer
    // does not (on Windows the installer closes the app and opens it again).
    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_updater::Builder::new().build())
            .plugin(tauri_plugin_process::init());
    }
    let built = builder
        .invoke_handler(tauri::generate_handler![
            create_case_folder,
            create_subfolder,
            folder_exists,
            save_dropped_file,
            copy_files_into_case,
            list_case_files,
            open_folder,
            read_file,
            open_file,
            startup_report,
            finish_restore,
            put_back_previous,
            pending_restore,
            check_backup,
            stage_restore,
            cancel_restore,
            restart_app,
            copy_database_to_folder,
            list_kept_databases,
            records_opened_by_shell,
            shell_info,
            email_problem_report,
        ])
        .run(tauri::generate_context!());
    if let Err(error) = built {
        log::error!("PIToolkit could not start: {}.", start_failure(&error));
        log::logger().flush();
        panic!("error while running PIToolkit: {error}");
    }
}

/// What kind of start-up failure this was, in words that cannot contain a
/// path: most of these errors' own messages can.
fn start_failure(error: &tauri::Error) -> String {
    match error {
        tauri::Error::Runtime(_) => "the window could not be created (is the WebView2 runtime installed?)".to_string(),
        tauri::Error::Setup(_) => "a start-up step failed".to_string(),
        tauri::Error::PluginInitialization(plugin, _) => format!("the {plugin} plugin could not start"),
        tauri::Error::Io(e) => format!("a file could not be used ({:?})", e.kind()),
        _ => "an error of another kind".to_string(),
    }
}
