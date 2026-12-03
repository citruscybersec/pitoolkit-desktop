<img src="src-tauri/icons/128x128.png" alt="" width="64" height="64">

# PIToolkit

A free, open source Windows app for a solo private investigator: one place to track cases, service of process, surveillance, evidence, time and invoices. It installs with a double-click, needs no account and no server, and keeps your records on your own computer.

**Status: pre-release.** PIToolkit is being trialled by a working investigator. It is not finished, and you should keep backups (the app makes them when you press "Back up now").

## What it does

- **Cases and contacts:** clients, attorneys and the people on a case; jurisdiction, court case number, due dates and tasks.
- **Start a case from an email:** drag an email from classic Outlook and the case, its folder, the client and the attachments are set up for you.
- **Case files stay ordinary files** in an ordinary folder, on your computer or a network drive. The app shows them like File Explorer does and never overwrites, moves or deletes one.
- **Subpoena service:** each attempt, who was served and how, and a proof of service as a Word document.
- **Surveillance logs and evidence:** timed entries, photos and video, social media searches, site surveys.
- **Time, expenses and invoices:** hourly work and flat fees, invoices as Word documents.
- **Client updates, a calendar and a Today screen** for what is due.
- **Looking after your records:** backup and restore, moving to a new computer, export to spreadsheets, and a support file that never contains names or anything you typed.

## Install

1. Download the newest [setup file](https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/PIToolkit-setup.exe). Earlier versions and what changed are on the [Releases](https://github.com/citruscybersec/pitoolkit-desktop/releases) page.
2. Run it. Windows shows a "Windows protected your PC" warning, because the setup file is not yet code-signed. Choose **More info**, then **Run anyway**.
3. Open PIToolkit and fill in your details in Settings. Under Storage, first in Settings, choose where case folders and backups go: your Documents folder or a network drive.

PIToolkit needs Windows 10 or 11.

**Updates.** When a new version is out, PIToolkit tells you, shows what changed, and installs it when you choose. It never updates by itself. To check, it asks GitHub for a small file; nothing about you or your records is sent. You can turn the check off in Settings.

## Privacy

Your records are in a database file on your computer. Case files are in the folders you choose. PIToolkit does not send either anywhere. It uses the internet only for updates: the check above, and, when you choose **Update now**, downloading the new version from GitHub.

Records are not yet encrypted by the app. Turn on Windows' own disk encryption (BitLocker) on a computer that holds case records.

## Something went wrong?

In the app, open Settings and choose **Report a problem**. It saves a support file for you to read, then opens an email to **support@pitoolkit.com** for you to attach it to.

Please do not describe a real case in a public issue. Issues here are for developers.

## For developers

You need [Node.js](https://nodejs.org) 22 or later and [Rust](https://rustup.rs).

```bash
npm install
npm run dev          # the screens in a browser, with an in-memory database (nothing is saved)
npm run tauri dev    # the real app (Windows)
npm run tauri build  # the installer
```

`http://localhost:1420/?demo=1` adds sample contacts and cases to the browser preview.

| Path | What it holds |
| --- | --- |
| `migrations/` | The database schema, one numbered `.sql` file per change |
| `src/app/` | The shell: sidebar, router and the feature registry |
| `src/features/<id>/` | One folder per feature, found automatically |
| `src/lib/` | Plumbing with no screens: database, files, settings, formatting, the log |
| `src/shared/`, `src/ui/` | Code and components that several features use |
| `crates/` | Rust code for case files and the records database file, with tests |
| `src-tauri/` | The app shell (Tauri 2) |
| `templates/` | The built-in Word templates and the script that builds them |
| `docs/` | How releases are made, and the Word template tags |
| `licenses/` | The licence texts of SQLCipher and OpenSSL, which are built into the app |
| `patched/libsqlite3-sys/` | A build-wiring copy of `libsqlite3-sys` 0.30.1 that compiles the current SQLCipher; see its README |

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md), which hold the rules every change follows. [ROADMAP.md](ROADMAP.md) shows what is planned.

Built with Tauri 2, React and TypeScript, and SQLite.

## Licence

MIT. See [LICENSE](LICENSE). Copyright CitrusCS LLC. The app includes SQLCipher and OpenSSL, whose licences are in [licenses/](licenses/README.md).
