# AGENTS.md

Rules for anyone changing this repository, whether a person or an AI assistant. Read this file and `README.md` before starting. `CONTRIBUTING.md` says how to set up and what a pull request needs.

## The product

PIToolkit desktop is a free, open source Windows app for one private investigator on one computer. It runs offline. Records live in a local SQLite database. Case files are ordinary files in an ordinary folder, often on a network drive. The user is not technical.

## Layout

| Path | Holds |
| --- | --- |
| `migrations/NNNN_name.sql` | The database schema. The only place tables are defined. |
| `src/app/` | The shell: sidebar, router, feature registry. |
| `src/lib/` | Plumbing with no screens: database, case-folder files, settings, formatting. |
| `src/shared/` | Types, data access and components that more than one feature uses. |
| `src/ui/` | The shared component kit. `src/ui/README.md` documents every component. |
| `src/features/<id>/` | One folder per feature. Everything a feature needs lives in its own folder. |
| `src/features/datasafety/` | Restore, moving to a new computer, and the start-up checks the shell runs before it opens the database. |
| `src/test/` | Test helpers. |
| `crates/casefiles/` | Rust file handling for case folders, with tests. |
| `crates/dbfiles/` | Rust handling of the database file itself: checking a backup, restoring it, the start-up checks and copies, with tests. |
| `crates/keyfile/` | The key file for the optional password: the records key wrapped by the password (Argon2id, AES-256-GCM), the recovery key, writing the file safely, with tests. |
| `crates/protect/` | The steps of the optional password on the data folder: start-up, unlocking, turning it on and off, the recovery key, starting again, backups while protected, each tested failing and stopping part-way. |
| `src/features/lock/` | The password screens; their contract with the shell is `src/lib/lock.ts`. |
| `licenses/` | The licence texts the app must carry, shown on Settings › About › Licences. |
| `patched/libsqlite3-sys/` | `libsqlite3-sys` 0.30.1 (what sqlx 0.8 needs) built from the current SQLCipher release; only its build wiring differs. Its README says how to move to the next release and when to delete it. |
| `.github/actions/openssl/` | Builds the OpenSSL release in its `release.env` for every Windows build. |
| `src-tauri/` | The Tauri 2 app shell. |
| `templates/` | The built-in Word templates and the script that builds them (`npm run templates`). Tags are listed in `docs/TEMPLATES.md`. |
| `docs/` | How a release is made (`RELEASING.md`) and the tags the Word templates use (`TEMPLATES.md`). |

## How features plug in

Each feature has `src/features/<id>/index.ts` exporting `feature: FeatureModule` (type in `src/shared/feature.ts`). The shell discovers features automatically. A feature never edits the shell or another feature to register itself.

```ts
export interface FeatureModule {
  id: string;
  section?: SectionId;   // the section it belongs to (src/lib/sections.ts); none: always on
  nav?: { label: string; path: string; order: number }[];
  routes?: { path: string; render: (params: Record<string, string>) => ReactNode }[];
  caseTabs?: { id: string; label: string; order: number; render: (props: { record: CaseRecord }) => ReactNode }[];
  caseListActions?: { label: string; path: string; order: number }[];
  // inclusive YYYY-MM-DD; with options.openOnlyBefore a source may leave out dates before that day that are done or cannot be overdue
  calendarEvents?: (from: string, to: string, options?: { openOnlyBefore?: string }) => Promise<CalendarEvent[]>;
  // folderPath is the case folder; file.name is from the case folder and may start with subfolders (`Court documents\Complaint.pdf`)
  onCaseFileSaved?: (ctx: { caseId: number; folderPath: string; file: SavedFile; bytes: Uint8Array }) => Promise<void>;
  onAppStart?: () => Promise<void>;
}

export interface CalendarEvent {
  id: string;            // unique across features, e.g. "task-12"
  date: string;          // YYYY-MM-DD
  time?: string;         // HH:MM
  title: string;
  kind: 'task' | 'deadline' | 'court_date' | 'event' | 'reminder' | 'update_due' | 'meeting' | 'training' | 'license_renewal';
  caseId?: number;
  link?: string;         // route to open
  done?: boolean;
}
```

Routes are hash routes such as `/contacts/:id`. A case tab lives at `/cases/:caseId/:tabId`.

**Sections.** The PI can switch off the sections listed in `src/lib/sections.ts` (Service of process, Surveillance, Evidence, Emails, Billing, Client updates, Documents, Export) in Settings › Sections; all are on to start with. A feature that belongs to one says so with `section`. While it is off, the registry leaves out its nav items, case tabs, case-list actions and calendar dates (so Today too), does not run its `onCaseFileSaved` or `onAppStart`, and the shell shows "The … section is turned off." for its routes and tabs. Nothing is deleted. Where a screen offers something from another section (a button, a list, a Settings part), check `useSectionOn(id)` and leave it out while that section is off; never leave a dead button. The choice is stored under the `SECTIONS_OFF` setting, which holds only the sections that are off, so a section added later starts on. A new section goes at the end of `SECTIONS`.

Fixed positions, so features built in parallel do not collide:

| Sidebar | Order | | Case tab | Order |
| --- | --- | --- | --- | --- |
| Today | 5 | | Overview | 10 |
| Cases | 10 | | People | 15 |
| Contacts | 20 | | Files | 20 |
| Service of process | 25 | | Emails | 25 |
| Calendar | 30 | | Tasks | 30 |
| Billing | 40 | | Service of process | 40 |
| Settings | 90 | | Surveillance | 50 |
| | | | Evidence | 60 |
| | | | Time & billing | 70 |
| | | | Updates | 80 |
| | | | Documents | 90 |

## Data rules

- **Database access:** only through `getDb()` from `src/lib/db.ts`. Put a feature's queries in its own `repo.ts`.
- **Placeholders:** `$1`, `$2`, … with a params array.
- **No transactions:** each `execute` is its own statement and may run on a different connection. Never send `BEGIN`/`COMMIT`. Design multi-step writes so a failure part-way leaves usable, recoverable data, and say in the error what was done.
- **Schema:** do not add, edit or renumber migration files. If the schema cannot support your work, stop and report it.
- **A migration that drops or renames a table** must also update the list of tables the start-up check expects (`tables_up_to` in `crates/dbfiles/src/schema.rs`), or every installed database will be reported as not made by PIToolkit.
- **Column naming:** SQL is `snake_case`; TypeScript is `camelCase`. Alias in the `SELECT`.
- **Dates:** a date is `YYYY-MM-DD`. A date-time the user entered or would read in a report is local wall-clock time, `YYYY-MM-DDTHH:MM`, stored as typed. `created_at`/`updated_at` are UTC from SQLite and are for housekeeping only.
- **Money:** whole cents in integers. **Durations:** whole minutes in integers. Never floats.
- **Settings:** read and write through `src/lib/settings.ts`, using the key constants defined there. Which sections are off (`SECTIONS_OFF`) is read and written only through `src/lib/sections.ts`.
- **Case files:** only through `src/lib/files.ts`. The app never overwrites, moves or deletes a file in a case folder. Records refer to a file by its name inside the case folder.
- **The case folder may be unreachable** (network drive offline). Every screen that touches files must show a clear message and keep working for everything else.

## Logging

The log (`src/lib/log.ts`) is read by whoever helps the PI, from a support file the PI chose to send. The people it must protect are the PI's clients and the subjects of investigations.

- **Log** what happened: the action, record ids, counts, kinds (`log.info('Invoice created', { invoiceId: 12, lines: 4 })`). Messages are fixed text; put variable facts in the details.
- **Never log** anything the PI typed or received: case titles, names, notes, observations, addresses, amounts, email subjects or text, setting values, file names or folder paths. For a folder, log only its drive or share (`locationOf`). Never log SQL parameters.
- **Errors:** log them with `describeError(error)` (database and file errors) or `describeUnknownError(error)` (anything else), which scrub the message. Do not pass a raw message or a record to `log`.
- The database and file layers already log every failed call, and the shell logs crashes and uncaught errors, so a feature rarely needs to log a failure itself.
- In an error message you write, put quotes around anything interpolated (`The folder "${path}" …`), so the scrubber can hide it.
- A log call returns at once and never throws. Never `await` it.

## Screen rules

- Use the components in `src/ui/`. Read `src/ui/README.md` first. If you need something it lacks, build it inside your feature folder and mention it in your report.
- Feature-specific styles go in `src/features/<id>/<id>.css` with class names prefixed by the feature id. Use the CSS variables from `src/styles.css`; no new colours or fonts.
- Plain words for a non-technical user. Sentence case. No jargon, no exclamation marks. Error messages say what happened and what to do next.
- Every form control has a label. Everything works by keyboard. Destructive actions ask for confirmation.
- Lists have an empty state that says what the list is for and how to add the first item.
- No new runtime dependency without a stated reason, a permissive licence (MIT, Apache-2.0, BSD, ISC) and a check that it works in a browser engine without Node APIs.

## Imports go one way

Features import `src/ui/`, `src/lib/` and `src/shared/`. Those three never import `src/app/registry.ts` or anything in `src/features/`, directly or through another file. The registry imports every feature, so an import the other way closes a loop, and in the built app a loop made a feature load as nothing and the window open blank. If shared code needs something from the registry, the shell hands it over when it loads (see `setNavLabelSource` in `src/app/history.ts`). `src/app/layering.test.ts` enforces this.

## Do not touch

Unless the change you were asked for is about them: `src/app/`, `src/lib/`, `src/shared/`, `src/ui/`, `src/styles.css`, `migrations/`, `src-tauri/`, `crates/`, `.github/`, `package.json` dependencies, and other features' folders. If you believe one of these must change, do not change it; describe the change in your report.

## Checks before you finish

```bash
npm run typecheck
npm test
npm run build
npm run check:start
```

All four must pass. `npm run check:start` opens the built app in Chrome and fails if the window is blank, an error is thrown while starting, or a feature did not load. The tests cannot see that: the built app loads its modules in a different order from `npm run dev`. Every `repo.ts` needs tests that run its real SQL against a fresh database from `createTestDb()` in `src/test/db.ts`. Test behaviour and edge cases, not that functions exist.

Then look at your screens. `npm run dev -- --port <port>` serves the app in preview mode with an in-memory database (add `?demo=1` for sample data). A global Playwright (`require` it from `$(npm root -g)/playwright`) and Chrome at `/usr/bin/google-chrome` are available: load your screens, exercise the main flow, take a screenshot and read it, and confirm there are no console errors. Do not add Playwright to `package.json`. Keep scratch scripts and screenshots out of the repository.

## Commits

Small logical commits with plain-English messages that say what changed and why. Never put anything from a real case in a commit, a test, an issue or a pull request: use made-up names and `example.com` addresses.
