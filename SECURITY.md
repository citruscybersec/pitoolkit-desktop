# Security

PIToolkit keeps a private investigator's records and case files on their own computer. A weakness that exposes, damages or loses those records matters, and reports are welcome.

## Reporting a weakness

Please email **support@pitoolkit.com** with what you found and how to reproduce it. Do not open a public issue for a security problem.

- Use made-up data in anything you send. Never include real case information.
- You will get a reply saying the report was received. If you do not hear back within a week, send it again.
- Please give the project reasonable time to fix a problem before describing it publicly.

## What to know about how the app is built

- The app works offline. Its only contact with the internet is the check for a new version, which asks GitHub for a small file and sends nothing about the user or their records. The check can be switched off in Settings.
- Updates are signed, and the app refuses an update whose signature does not match.
- Files that arrive from outside (emails and attachments) are saved as ordinary files and never run. The app opens only kinds of file on a fixed list; web pages ask first, and programs, scripts and shortcuts are refused.
- Emails are shown as plain text. HTML in an email is never displayed.
- The log and the support file hold no names, case titles, file names or anything the user typed.
- Records are not yet encrypted by the app. Until that is added, use Windows' own disk encryption (BitLocker) on a computer that holds case records.

## Supported versions

Fixes are made to the newest release only.
