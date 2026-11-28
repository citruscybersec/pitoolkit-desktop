# What's new in PIToolkit

## 0.3.0 (26 November 2026)

This version is about looking after your records over time: getting them back from a backup, taking them to a new computer, getting them out as spreadsheets, and getting help when something goes wrong.

### New

- Restore your records from a backup, in Settings under Backup. The app checks the backup and shows what it holds before anything changes. The records it replaces are kept in a file, and you can put them back.
- Move to a new computer. Settings has a guide, and a new Case folders section finds cases whose folders cannot be reached and lets you point several cases at a new location at once. A single case has "Change folder" on its folder card.
- When an update is going to change how your records are stored, the app tells you before it does anything and offers to make a backup first.
- Export your records as spreadsheet files that open in Excel: everything, one case, or billing between two dates. Export is in the sidebar.
- See what changed after each update. The note appears once, and the full list is in Settings under About.
- Save a support file from Settings when something goes wrong. It holds the app's version, a count of your records and a log of errors. It never holds names, case titles or anything you typed, and you can read all of it before you save it. The app does not send it anywhere.
- If one screen fails, the rest of the app keeps working, and the message tells you what to do.
- Open a file straight from a case: click its name on the Files tab, on an evidence item or in the documents list. Files that could run a program are not opened; use "Open folder" for those. A web page opens after you confirm.
- Read an email inside the app: click it on the Emails tab to see who sent it, when, its attachments and its text, or open it in your email program.
- "Back" now returns to the screen you came from, including the tab of the case you were on.
- A service job that is not served yet shows a short list of what is still needed for the proof of service, with a link to where each item is filled in.
- The Files tab now works like File Explorer. Select a folder to look inside it, and use the path bar or "Up" to come back. Each file shows its date, type and size, and you can sort by any column.
- Make a new folder inside a case from the Files tab. Emails and files you drag in are saved into the folder you are looking at.
- Add a case for work that already has a folder: "Add an existing case" on the Cases screen. Choose the folder, give the case a title, and say whether it is open or closed. Nothing in the folder is copied, moved or changed.
- PIToolkit tells you when a new version is out, shows what changed, and installs it when you choose "Update now". It never updates by itself. The check asks GitHub for a small file and sends nothing about you or your records, and you can turn it off in Settings under About.
- "Report a problem" in Settings: it saves the support file for you to read, then opens an email to support@pitoolkit.com for you to attach it to. Reports are private.
- A surveillance log as a Word document of its own, for one session or all of them. Each session shows how long it lasted, and the Surveillance tab shows the total for the case.
- Add a session's time to billing in one step: "Add as time…" on a session fills in the date, the length and a description for you to check.
- When you create a proof of service or a record of attempts, you can leave out the notes on each attempt.
- Less typing: a new service job starts with the case's due date and offers the people on the case as the recipient; a client update starts with the case's client; New case and Add an existing case have a Summary box.
- A status area at the bottom left shows whether PIToolkit can reach the folder your case folders are made in: green when it is connected, red when it is not. Your records keep working either way. A case whose own folder is offline says so in one line, with "Try again".
- A new version now shows as "Update ready" at the bottom left, with a green dot, instead of a notice above every screen. Select it to see what changed and to update.

### Changed

- PIToolkit has its own icon and mark, in place of the plain "PI" square.
- A bigger window now shows more: lists and tables grow with the window, while forms and text keep a width that is easy to read.
- Settings and warnings say less. Each one is a single line, with the detail behind "More".
- Time, expenses and fees now say where they are in invoicing: "Not invoiced yet", on a draft, or invoiced. "Billable" still means the work can be charged.
- Backups are made only when you press "Back up now". The app no longer makes a backup by itself when it opens. It still warns you when your last backup is more than 7 days old.

### Fixed

- If the app ever fails while it is starting, it now says so and tells you what to do, instead of showing a blank window. (The second test build, 0.3.0-test.2, opened to a blank window. That is fixed.)
- A firm typed into a contact's Organization box without being chosen from the list was dropped while the screen said "Saved". The screen now says the name was not chosen and what to do.
- Double-clicking "Add contact" made two contacts.
- One folder can no longer be linked to two cases, and the folder that holds all your case folders cannot be used as one case's folder.
- Evidence can use files that are inside a case's subfolders.
- Closing a case now tells you how many of its tasks are not done, since they stop showing on Today. A case that is closed or on hold says so at the top.
- A case added after it had closed says "Added" with the day you added it, and its closed date has no made-up time.
- A service job with an attempt marked "Served" but no service recorded now says so, with a button to record it.
- The billing export has a file for service fees.
- Invoice numbers that differ only in capital letters count as the same number.
- Long text with no spaces, such as a pasted web address, wraps instead of pushing the screen sideways. Tables stay readable in a small window.
- When a case folder cannot be reached, the Files tab says so at the top and turns off adding files.
- A new screen always starts at its top.
- File names that Windows cannot use (some reserved names, and very long names with emoji) are made safe.
- PIToolkit now runs one copy at a time. Starting it again brings the open window to the front.
- PIToolkit no longer lets you keep case folders, backups or exports inside its own program folder, where an update or an uninstall can remove them. Folder choosers open in Documents. If you already have folders there, Settings tells you and says how to move them.
- On "Add an existing case", the reason a folder cannot be used is shown right under the folder.
- The dates on the Export screen are no longer cut off.
- Spelling is American throughout ("Organization", "License").

### After updating

- Close PIToolkit before you run the setup file.
- Run the setup file over the version you have. On the screen that says "Choose how you want to install PIToolkit", either choice keeps your records. If an uninstall window opens, leave "Delete the application data" unticked. The box starts unticked. If you tick it, your cases and contacts are deleted from this computer.

## 0.2.0 (26 November 2026)

This version turns the first test build into a working tool for a whole case, from the first email to the final invoice.

### New

- Keep a list of contacts: attorneys, law firms and the other people on your cases. Add the people involved to each case.
- Fill in the details of a case: its type, the client, the court, the court case number, the due date and whether it is open, on hold or closed. Search the case list and filter it by status.
- Keep a task list on every case, with due dates.
- Start a new case by dragging in an email from Outlook. The client, the subject and the attachments are filled in for you, and the email is listed on the case.
- Record subpoena service: each attempt with its date, time, address and result, who was served, and a summary you can use for the proof of service.
- Keep surveillance logs: sessions with timed entries, a quick way to add an entry, and a button to copy a log as plain text.
- Keep track of evidence, including social media searches and site surveys, with links to the files in the case folder.
- Record your time and expenses, add flat fees, and make invoices. An invoice keeps the wording it had when you sent it. A voided invoice puts its time and expenses back to unbilled.
- Keep a log of every update you sent to a client and when it is due next.
- See your dates on a calendar, and see what needs attention on the new Today screen. Closed cases are left off.
- Enter your business details, rates and invoice numbering in Settings.
- Back up your records to a folder of your choice, such as one on the network drive. The app warns you when your last backup is more than 7 days old.
- Create Word documents from a case: a report, an invoice and a proof of service. They are saved in the case folder. The app uses its own templates until you choose yours in Settings.

### After updating

- Close PIToolkit before you run the setup file.
- If you have version 0.1.0 installed, run the setup file over it. The setup then shows a screen that says "Choose how you want to install PIToolkit". Choose "Do not uninstall" and click Next. Your cases and contacts stay as they are.
- If you choose "Uninstall before installing" instead, an uninstall window opens first. Leave "Delete the application data" unticked and carry on. The box starts unticked. If you tick it, your cases and contacts are deleted from this computer.

## 0.1.0 (26 November 2026)

The first test build. It exists to test one thing: whether emails can be dragged from Outlook into a case folder.

### New

- Start a case with a title, a client and a jurisdiction. The case folder is either created for you or linked to a folder you already have, including one on the network drive.
- Drag an email from classic Outlook, or an attachment, onto a case. It is saved into the case folder, and you see a report of exactly what arrived.
- Use the "Add files" button, or save a file into the folder yourself. It shows up in the case's file list.
- Nothing is ever overwritten. A second Complaint.pdf is saved as Complaint (2).pdf.
