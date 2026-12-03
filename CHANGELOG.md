# What's new in PIToolkit

## 0.4.0 (28 November 2026)

PIToolkit fits itself to how you work.

### New

- Storage, first in Settings: where new case folders go, the check of case folders, backups and restoring, the password, and moving to a new computer, all in one place. Set it up before you start work; the set-up guide asks the same questions.
- A set-up guide the first time PIToolkit opens on a new computer: your details and your usual hourly rate, where case folders and backups go, and which sections you want. You can skip it, and run it again from Settings, under About.
- Sections you can switch off. In Settings, under Sections, turn off Service of process, Surveillance, Evidence, Emails, Billing, Client updates, Documents or Export if you do not use them. Nothing is deleted, and you can turn a section back on at any time.
- A password for your records, if you want one. It is optional: without it, PIToolkit works exactly as before. Set it in Settings, under Storage, or in the set-up guide. PIToolkit then asks for it each time it opens. It protects the records PIToolkit keeps on this PC and the backups made while it is on (backups made before you set it are not protected); it does not protect the files in case folders, the Word documents and spreadsheets PIToolkit makes, or anything while PIToolkit is open. When you set it you get a recovery key to print: it opens your records if you forget the password. If you lose both, nobody can open them. A backup made with the password restores on another PC with that password, or with the recovery key if its key file is missing; PIToolkit there is then protected by the same password.
- The calendar by month or by week. Each kind of date has its own color and a small picture, explained under the calendar. A busy day shows what fits and "+3 more"; the week shows everything. A day's rundown now shows the place of each date too, and you can add an event to that day from it.
- Services provided on a case: tick all that apply (Service of process, Locate, Surveillance, Background check, Interviews and statements, Records retrieval, Other), for example locating and serving a subpoena. Filter the Cases list by service or by case type.
- Categories for contacts: Subject, Vendor, Subcontractor, Database provider, Records provider, Law enforcement and Court, as many as apply. Filter the Contacts list by category. A contact can have a website, which opens in your browser.
- A court date on a service job, the date the matter is to be heard. It shows on Today and the calendar.
- Extra fees on a service job, such as out of county. Each goes on the invoice as its own line, under the job's fee. Save the fee names you use often, with their usual amount, in Settings, under Defaults. From a job, "Record a cost for this case" adds an expense, such as a records fee.
- Three more kinds of calendar event: Meeting, Training and License renewal. A license renewal can be ticked done, like a deadline.
- A Licences page in Settings, under About.

### Changed

- Case type now says what kind of matter a case is: Civil, Insurance defense, Criminal defense, Domestic, Juvenile, Probate, Missing person or Other. The old types (subpoena service, surveillance, background) moved to the new "Services provided", and each case's type is "Not set" until you choose one.
- Where new case folders go is now in Settings, under Storage, not under Defaults. Defaults holds Billing's settings, and goes when Billing is off. The "Case files" line at the bottom left links there, and until a folder is chosen, Storage and the set-up guide offer the standard folder too.
- Long lists show 100 rows at a time, with "Show more": cases, contacts, invoices and a busy case's tabs.

### Fixed

- PIToolkit stays quick with thousands of cases: lists, Today, the calendar, Billing and Export read only what they show.
- Settings opens at once however many cases you have. It checks case folders only when you choose Check folders: open cases first, all in one go, and closed cases if you ask.

## 0.3.2 (2 December 2026)

A small update with a few changes and fixes.

### New

- A standard folder for case files: until you choose a folder, the "Case files" line at the bottom left offers "Use the standard folder", a folder named "PIToolkit Cases" in your Documents folder. It is made only when you choose it, and you can change it at any time.

### Changed

- "Service of process" instead of just "Service" for the section's name, in the sidebar and on each case.
- A service job opens when you click anywhere on its row, not just the name.
- Organizations and their people are easier to follow: an organization's page starts with the people at that organization, with "Add a person here", and a person's page shows their organization as a link.
- Click a day on the calendar to see the rundown for the day: its events in time order, each with its kind and case, beside the month (or under it in a small window).
- The "Case files" line at the bottom left now says what that folder is: the one where PIToolkit makes a folder for each new case. Click it to choose the folder, or change it, right there. Until one is chosen, the line says "Case files: choose a folder".
- Dragging from the new Outlook: PIToolkit now says plainly that the new Outlook does not hand emails or attachments to other apps, and what to do instead. Dragging from classic Outlook works as before.
- The line at the bottom left says "Update available" when a new version is out, and "Update downloaded" once it is ready to install.
- The Backup section in Settings links to the steps for moving to a new computer.

### Fixed

- The screens PIToolkit shows when it cannot open your records now scroll in a small window, so their buttons can always be reached.
- The link from the "Case files" line to Settings now goes straight to the setting for where new case folders go.

## 0.3.1 (27 November 2026)

A small release, made mostly to prove that updating from inside PIToolkit works.

### Changed

- The setup file is also published under one name that never changes, so the Download button on pitoolkit.com always gets the newest version.

## 0.3.0 (27 November 2026)

The first public release of PIToolkit.

### New

- Restore from a backup, move to a new computer, and export your records as spreadsheets that open in Excel.
- The Files tab works like File Explorer, with folders inside a case. Open a file or read an email without leaving the app.
- Add a case for work that already has a folder: "Add an existing case" on the Cases screen.
- A surveillance log as a Word document of its own, and "Add as time…" to bill a session in one step.
- A status area at the bottom left shows whether your case files can be reached, and says "Update ready" when a new version is out. PIToolkit never updates by itself.
- "Report a problem" in Settings saves a support file, with no names or anything you typed in it, and opens an email to support@pitoolkit.com.

### Changed

- Backups are made only when you choose "Back up now". PIToolkit warns you when the last one is more than 7 days old.
- A bigger window shows more of your lists. Settings and warnings say less, with the detail behind "More".
- PIToolkit runs one copy at a time, and has its own icon.

### After updating

- Close PIToolkit before you run the setup file. Running it over the version you have keeps your records.
- If an uninstall window opens, leave "Delete the application data" unticked. If you tick it, your cases and contacts are deleted from this computer.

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
