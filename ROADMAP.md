# Roadmap

PIToolkit is a free, open source Windows app for one private investigator. It started as a side project to help a PI friend, and it exists to show that good software can be open and cheap instead of closed and expensive.

This is what is planned and in what order. There are no dates: a version comes out when it is ready, and what a working investigator runs into in daily use decides what gets fixed first.

## What guides the decisions

- **Lightweight.** One small program, no account, no server. When a feature would make the app heavier for everyone, it becomes a section you can switch off, or it does not go in.
- **Reliable.** PIToolkit never overwrites, moves or deletes a case file, and never updates by itself. Your records and files are in formats you can open without it.
- **Efficient.** Type a thing once. An email becomes a case; a surveillance session becomes a time entry; a job becomes a proof of service.
- **Versatile.** Service of process, surveillance, evidence, billing and the rest are separate sections, so the app fits the work you do.
- **Secure.** Your records stay on your computer. Where the app does not protect something yet, this page and the README say so plainly.

When two of these pull against each other, lightweight wins.

## Who it is for

One investigator, on purpose. Sharing cases between several investigators is not planned.

## The road to 1.0

| Version | Theme | What it brings |
| --- | --- | --- |
| 0.3 (now) | The trial | A working investigator uses it day to day. Fixes from that come out as small updates. |
| 0.4 | Make it yours, lock it | A guide the first time you open it: your details, where case folders and backups go, which sections you want. An optional password that encrypts your records, in a standard format, with a recovery key in case you forget it. |
| 0.5 | Your paperwork | Your own Word templates and the wording your courts require. A user guide, published in plain text so that any AI assistant you choose can help you set up and use PIToolkit. |
| 0.6 | Backups anywhere | Back up to storage you pick: a folder, OneDrive, Google Drive, or your own S3 or R2 bucket. Restore on a different computer. |
| 0.7 | PIToolkit backup | An optional paid backup for people who would rather not set storage up. Your records are encrypted on your computer before they leave it, and we never hold the key. |
| 0.8 | Two computers | Keep an office PC and a laptop in step, through whichever storage you chose. |
| 0.9 | Trust | A code-signed setup file, so Windows stops warning about it. Tighter security settings, and a check of the encryption by someone other than us. |
| 1.0 | A promise | Nothing new. The formats are settled, and every earlier version updates to it cleanly. |

## After 1.0

1. **Case files, protected and off-site.** Encryption for the files in your case folders, and optional storage for them.
2. **An iPhone app.** The whole of PIToolkit on a phone, built on the two steps above.

Later, in no fixed order: starting a case from an email in the new Outlook, court dates in your phone's calendar, invoices into bookkeeping software, templates shared between investigators in the same state, hardware security keys, a search box for choosing a case in Export once there are thousands of them, and perhaps a Mac version.

## How it pays for itself

The app is free and stays free. The one paid thing planned is the optional backup in 0.7, priced to cover what it costs to run. Everything it does, you will also be able to do with storage you already have.

## Not planned

- **An AI assistant inside the app.** Case details should not be sent anywhere you did not choose. The guide is written so that an assistant you already use can help you with the app itself.
- **More than one investigator sharing cases.**
- **A version that runs in a browser with an account.** Your records stay on computers you control.
- **Mileage tracking.**
- **Linux**, until there is someone to test and maintain it.

## Having a say

Tell us what gets in your way: in the app, Settings → Report a problem, or write to support@pitoolkit.com. If you use GitHub, open an issue.
