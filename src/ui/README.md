# The component kit (`src/ui/`)

Every screen is built from these components, so the app looks and behaves the same everywhere. Import them from `src/ui` (the folder's `index.ts`):

```tsx
import { Button, Field, TextInput, Callout } from '../../ui';
```

Rules that apply to all of them:

- Words are plain and in sentence case. No exclamation marks.
- Every control has a visible label. Wrap a control in `Field`, or use `Checkbox`, whose label is built in.
- Everything works by keyboard. The components handle this; do not add mouse-only behaviour around them.
- Feature styles go in `src/features/<id>/<id>.css` with class names that start with the feature id. Use the CSS variables in `src/styles.css`. No new colours or fonts.

Contents: [Button and ButtonLink](#button-and-buttonlink) · [PageHeader](#pageheader) · [Card](#card) · [Callout](#callout) · [More](#more) · [Badge](#badge) · [EmptyState](#emptystate) · [Table](#table) · [ShowMore](#showmore) · [Tabs](#tabs) · [Dialog](#dialog) · [ConfirmDialog](#confirmdialog) · [Field and the inputs](#field-and-the-inputs) · [Switch](#switch) · [DropZone](#dropzone) · [Shared components outside this folder](#shared-components-outside-this-folder) · [Layout classes](#layout-classes) · [Other shared code](#other-shared-code) · [Preview mode](#preview-mode)

---

## Button and ButtonLink

`Button` is a `<button>`; `type` defaults to `"button"`, so it never submits a form unless you pass `type="submit"`. `ButtonLink` is a link to a route that looks like a button; use it for actions that open another screen.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `variant` | `'primary' \| 'secondary' \| 'ghost' \| 'danger'` | `'secondary'` | One `primary` per screen or form. `danger` for actions that remove data. |
| `busy` | `boolean` | `false` | `Button` only. Disables it while an action runs. |
| `busyLabel` | `string` | | `Button` only. Text shown while `busy`, e.g. `"Saving…"`. |
| `to` | `string` | | `ButtonLink` only, required. A route path, e.g. `/cases/new`. |
| everything else | | | Passed to the `<button>` or `<a>` (`onClick`, `disabled`, `ref`, `aria-*`, …). |

```tsx
<Button variant="primary" type="submit" busy={saving} busyLabel="Saving…">Save</Button>
<Button onClick={() => setOpen(true)}>Add task</Button>
<ButtonLink to="/contacts/new" variant="primary">New contact</ButtonLink>
```

## PageHeader

The top of a screen: the screen's only `<h1>`, an optional line of detail, buttons on the right, and an optional back link above.

| Prop | Type | Notes |
| --- | --- | --- |
| `title` | `ReactNode` | Required. |
| `meta` | `ReactNode` | A short line under the title. |
| `actions` | `ReactNode` | Buttons, laid out in a row. |
| `back` | `{ to: string; label: string }` | The back link above the title. It returns to the screen the PI came from in this session (`← Back to the case`, or `← Back` when the place has no cheap name), using the browser's own back so pressing it again goes further back. When they came from nowhere (the app has just started), it shows `← label` and goes to `to`, in place of this screen. |
| `backIfCame` | `boolean` | For a screen with no fixed place to go back to (a sidebar screen): show a back link only when the PI came here from another screen, e.g. Settings opened from a "missing" list. |

```tsx
<PageHeader
  title="Contacts"
  back={{ to: '/today', label: 'Today' }}
  actions={<ButtonLink to="/contacts/new" variant="primary">New contact</ButtonLink>}
/>
```

Wrap each screen in `<section>` (or `<section className="narrow">` for a form) so it gets the standard width.

## Card

A white panel with a border and rounded corners.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `padded` | `boolean` | `true` | Standard inner spacing. Turn off when you lay out the inside yourself. |
| everything else | | | Passed to the `<div>` (`className`, `role`, …). |

```tsx
<Card>
  <h2>Last update</h2>
  <p>Sent to Dana Whitfield on Nov 27, 2026.</p>
</Card>
```

For a form, use `<form className="card form">`; it gives the standard spacing between fields.

## Callout

A highlighted message.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `tone` | `'info' \| 'warning'` | `'info'` | `warning` is announced at once (`role="alert"`); `info` politely (`role="status"`). |
| `children` | `ReactNode` | | Required. Say what happened and what to do next. |
| `action` | `ReactNode` | | A button on the right, e.g. "Try again". |

```tsx
<Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
  <p>The task list could not be loaded. {message}</p>
</Callout>
```

Show a warning callout whenever a load or save fails, with the message from `errorMessage(error)` (`src/lib/errors.ts`).

## More

A short line's longer explanation, hidden until the PI asks for it. Settings, hints and warnings say one short line; the rest goes behind `More`. The control reads `More`, and `Less` when open; the detail appears in place, straight after it, so Tab and a screen reader reach it next. It starts closed.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `children` | `ReactNode` | | Required. The detail: why it matters, what happens, what to do. |
| `label` | `string` | | The name screen readers hear where "More" alone is unclear, e.g. `"More about backups"`. Start it with "More" (it is read as "Less …" while open). The visible text stays `More`. |
| `block` | `boolean` | `false` | The detail holds paragraphs or a list. Then the line and `More` must be in a `<div>`, not a `<p>`. |

Put it at the end of the short line, inside the same element, so it sits on the same line:

```tsx
<p className="hint">
  Backups are made only when you choose Back up now.
  <More label="More about backups">Old backups are never deleted. Delete them in File Explorer when you no longer need them.</More>
</p>

<Field label="Invoice prefix" hint={<>Put before the number. <More>For example INV-.</More></>}>…</Field>

<Callout tone="warning">
  <div>
    Some of your folders are inside PIToolkit's own program folder.
    <More block><ol><li>…</li></ol></More>
  </div>
</Callout>
```

Do not put what the PI must see before acting behind `More`: what a confirmation will delete, what to do after an error, or a safety fact such as "restoring replaces your records".

## Badge

A short label, such as a status. The words carry the meaning; colour only supports them.

| Prop | Type | Default |
| --- | --- | --- |
| `tone` | `'neutral' \| 'accent' \| 'success' \| 'warning' \| 'danger'` | `'neutral'` |
| `children` | `ReactNode` | |

```tsx
<Badge tone="danger">Overdue</Badge>
<Badge tone="success">Served</Badge>
```

## EmptyState

Shown instead of a list that has nothing in it. Every list needs one: say what the list is for and how to add the first item.

| Prop | Type | Notes |
| --- | --- | --- |
| `title` | `string` | Required, e.g. "No tasks yet". |
| `children` | `ReactNode` | Required. What the list is for and how to add to it. |
| `action` | `ReactNode` | Usually the button that adds the first item. |

```tsx
<EmptyState title="No tasks yet" action={<Button variant="primary" onClick={startAdding}>Add task</Button>}>
  Tasks are the things to do on this case. Add the first one to keep track of it.
</EmptyState>
```

## Table

A table inside a card. Show an `EmptyState` instead when there are no rows.

| Prop | Type | Notes |
| --- | --- | --- |
| `columns` | `TableColumn<T>[]` | Required. Each: `{ key: string; header: ReactNode; render: (row: T) => ReactNode; numeric?: boolean; className?: string; sort?: 'ascending' \| 'descending' \| 'none' }`. `numeric` right-aligns amounts, sizes and counts. `sort` is for a column whose `header` is a button that sorts the rows: it tells screen readers how the rows are sorted now. The table does not sort anything itself (see the Files tab in `src/features/cases/FilesTab.tsx`). |
| `rows` | `readonly T[]` | Required. |
| `rowKey` | `(row: T) => Key` | Required. Usually the id. |
| `caption` | `string` | Read by screen readers only. |
| `rowClassName` | `(row: T) => string \| undefined` | Extra class for a row, e.g. `"tasks-overdue"`. |

```tsx
<Table
  caption="Time entries"
  rows={entries}
  rowKey={(entry) => entry.id}
  columns={[
    { key: 'date', header: 'Date', render: (entry) => formatDate(entry.workDate) },
    { key: 'what', header: 'Description', render: (entry) => entry.description },
    { key: 'time', header: 'Time', numeric: true, render: (entry) => formatMinutes(entry.minutes) },
  ]}
/>
```

To link from a row, put a `Link` (from `src/app/router.ts`) with `className="link"` in a cell.

## ShowMore

Under a list that can grow to thousands of rows (cases, contacts, invoices, a busy case's time entries): it shows the first `LIST_PAGE` (100) rows and a button for 100 more, so the screen never draws every row at once. Nothing shows while every row is on screen.

| Prop | Type | Notes |
| --- | --- | --- |
| `shown` | `number` | Required. Rows on the screen now. |
| `total` | `number` | Required. Rows in all. |
| `noun` | `string` | Required. What the rows are, plural: `"cases"`. |
| `onMore` | `() => void` | Required. |
| `busy` | `boolean` | While more rows are being read. |

`useShowMore(resetKey)` keeps the count: `limit` starts at 100 and goes back to 100 when `resetKey` changes (a new search, another case); `more()` adds 100. For a list the database pages, ask for `limit` rows and count the rest with a `COUNT(*)` query; for rows already loaded, show `rows.slice(0, limit)`.

```tsx
const { limit, more } = useShowMore(record.id);
<Table rows={entries.slice(0, limit)} … />
<ShowMore shown={Math.min(limit, entries.length)} total={entries.length} noun="time entries" onMore={more} />
```

## Tabs

A row of tabs, in one of two forms.

| Prop | Type | Notes |
| --- | --- | --- |
| `tabs` | `{ id: string; label: string }[]` | Required. |
| `current` | `string` | Required. The id of the tab showing. |
| `label` | `string` | Required. Names the set for screen readers, e.g. "Invoice sections". |
| `hrefFor` | `(id: string) => string` | Each tab is a link to its own route. Use when each tab should have its own address. |
| `onSelect` | `(id: string) => void` | Each tab is a button; arrow keys, Home and End move between tabs. Give your panel `role="tabpanel"` and `aria-labelledby={tabId(current)}`. |

Pass exactly one of `hrefFor` and `onSelect`. The case screen's tabs are drawn by the shell; you never draw them yourself.

```tsx
const [view, setView] = useState('time');
<Tabs label="Billing" tabs={[{ id: 'time', label: 'Time' }, { id: 'expenses', label: 'Expenses' }]} current={view} onSelect={setView} />
<div role="tabpanel" aria-labelledby={tabId(view)}>…</div>
```

## Dialog

A modal dialog. While open, the rest of the window cannot be used, Tab stays inside the dialog, Escape closes it, and when it closes focus returns to the control that opened it. Clicking outside does not close it, so typed work is not lost.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `open` | `boolean` | | Required. |
| `onClose` | `() => void` | | Required. Called on Escape or the × button. Set `open` to false in it. |
| `title` | `string` | | Required. |
| `children` | `ReactNode` | | The content. Fields are spaced automatically. |
| `footer` | `ReactNode` | | Buttons along the bottom. |
| `size` | `'small' \| 'medium' \| 'large'` | `'medium'` | |
| `initialFocus` | `RefObject<HTMLElement \| null>` | | What to focus on opening. Defaults to the first control in the content. |

A form in a dialog: put the `<form>` inside `children`, give it an `id`, and give the submit button `form={thatId}` and `type="submit"`.

```tsx
<Dialog
  open={editing}
  onClose={() => setEditing(false)}
  title="Edit task"
  footer={
    <>
      <Button variant="primary" type="submit" form="task-form" busy={saving}>Save</Button>
      <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
    </>
  }
>
  <form id="task-form" onSubmit={save} noValidate>
    <Field label="Title" required><TextInput value={title} onChange={setTitle} /></Field>
  </form>
</Dialog>
```

## ConfirmDialog

Asks before an action. Every destructive action must use it. Focus starts on Cancel.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `open` | `boolean` | | Required. |
| `title` | `string` | | Required, e.g. "Delete this task?". |
| `children` | `ReactNode` | | Required. What will happen, in plain words, including what is kept. |
| `confirmLabel` | `string` | | Required, e.g. "Delete task". |
| `cancelLabel` | `string` | `'Cancel'` | |
| `destructive` | `boolean` | `false` | Red confirm button. Use for anything that removes data. |
| `onConfirm` | `() => void \| Promise<void>` | | Required. Runs the action. If it throws, the message is shown in the dialog and it stays open. |
| `onClose` | `() => void` | | Required. Called on cancel and after `onConfirm` succeeds. Set `open` to false in it. |

```tsx
<ConfirmDialog
  open={deleting !== null}
  title="Delete this contact?"
  confirmLabel="Delete contact"
  destructive
  onConfirm={() => deleteContact(deleting!.id)}
  onClose={() => setDeleting(null)}
>
  The contact is removed from its cases. The cases stay.
</ConfirmDialog>
```

## Field and the inputs

`Field` gives one control a label, an optional hint and an optional error, and links them for screen readers. Do not give the control an `id`; `Field` does that.

| `Field` prop | Type | Notes |
| --- | --- | --- |
| `label` | `string` | Required. |
| `hint` | `ReactNode` | Help under the control. |
| `error` | `string \| null` | A problem with the value. Shown in red and announced. |
| `required` | `boolean` | Tells screen readers. Still check the value yourself before saving. |
| `children` | `ReactNode` | One control from the list below. |

`FieldRow` puts fields side by side: `<FieldRow><Field …/><Field …/></FieldRow>`.

All inputs are controlled and their `onChange` receives the **value**, not the event. Other props (`placeholder`, `disabled`, `autoFocus`, `maxLength`, …) pass through.

| Component | `value` | `onChange` receives | Notes |
| --- | --- | --- | --- |
| `TextInput` | `string` | `string` | `type`: `'text'` (default), `'email'`, `'tel'`, `'url'`, `'search'`. |
| `TextArea` | `string` | `string` | `rows` defaults to 4. |
| `Select` | `string` | `string` | `options: { value: string; label: string }[]`; `placeholder` adds a first empty choice (value `""`). |
| `DateInput` | `YYYY-MM-DD` or `""` | the same | |
| `DateTimeInput` | `YYYY-MM-DDTHH:MM` or `""` | the same | Local wall-clock time, stored as typed. |
| `MoneyInput` | whole cents or `null` | whole cents or `null` | The PI types dollars (`125`, `1,250.50`). `null` means empty or not an amount; in the second case the box explains. `allowNegative` for discounts. |
| `Checkbox` | `checked: boolean` | `boolean` | Not inside `Field`: takes its own `label` and optional `hint`. |

```tsx
<form className="card form" onSubmit={save} noValidate>
  <FieldRow>
    <Field label="Date" required><DateInput value={date} onChange={setDate} /></Field>
    <Field label="Duration" hint="For example 1:30, 1.5 or 90m" error={durationError}>
      <TextInput value={duration} onChange={setDuration} />
    </Field>
  </FieldRow>
  <Field label="Hourly rate"><MoneyInput value={rateCents} onChange={setRateCents} /></Field>
  <Field label="Kind">
    <Select value={kind} onChange={setKind} options={[{ value: 'email', label: 'Email' }, { value: 'phone', label: 'Phone' }]} />
  </Field>
  <Checkbox label="Billable" checked={billable} onChange={setBillable} />
  <div className="actions"><Button variant="primary" type="submit">Save</Button></div>
</form>
```

## Switch

An on/off switch for a choice that applies at once, with no Save button: its name, one line of description under it, and the switch on the right with the word `On` or `Off` beside it. Underneath it is a real checkbox with `role="switch"`, labelled by the name and described by the line, so Tab reaches it, Space turns it on and off, and screen readers say whether it is on. Not inside `Field`. For a choice saved with a form, use `Checkbox`.

| Prop | Type | Notes |
| --- | --- | --- |
| `label` | `ReactNode` | Required. The name of what it switches. |
| `checked` | `boolean` | Required. |
| `onChange` | `(checked: boolean) => void` | Required. Receives the new value. |
| `hint` | `ReactNode` | One line under the name. |
| everything else | | Passed to the `<input>` (`disabled`, `aria-*`, …). |

```tsx
<Switch label="Billing" hint="Time, expenses, service fees and invoices." checked={on} onChange={(next) => void change(next)} />
```

It always shows `checked`. If the change fails, keep the old value and say what happened in a warning `Callout` beside it.

## DropZone

An area that accepts files dragged from Outlook or File Explorer. It copies the drop's data at once (the browser empties it when the event ends) and hands you a snapshot. Always offer a button alternative inside it.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `onDrop` | `(snapshot: DropSnapshot) => void` | | Required. |
| `title` | `string` | | Required. The heading. |
| `busy` | `boolean` | `false` | Dims the area and ignores drops. |
| `busyTitle` | `string` | `'Saving…'` | Heading while busy. |
| `children` | `ReactNode` | | Explanation and buttons. |

Save what was dropped with `saveDrop` from `src/lib/drop.ts`, and run the other features' hooks for each saved file, exactly as the Files tab does:

```tsx
async function onDrop(snapshot: DropSnapshot) {
  setBusy(true);
  const hookRuns: Promise<void>[] = [];
  const report = await saveDrop(record.folderPath, snapshot, (file, bytes) => {
    hookRuns.push(runCaseFileSavedHooks({ caseId: record.id, folderPath: record.folderPath, file, bytes }));
  });
  setBusy(false);
  // report.files: one entry per dropped file, with savedAs (the name it got) or error.
  await Promise.all(hookRuns);
}

<DropZone onDrop={(s) => void onDrop(s)} busy={busy} title="Drag files for this item here">
  <p>Each file is saved into the case folder. Nothing is ever overwritten.</p>
  <Button onClick={chooseFiles}>Add files…</Button>
</DropZone>
```

---

## Shared components outside this folder

These live in `src/shared/` because they read data.

### ContactPicker (`src/shared/ContactPicker.tsx`)

Choose an existing contact by typing to search, or create one in place (name, kind, email, phone). Arrow keys move through the results, Enter chooses, Escape closes the list (and does not close a dialog the picker is in). Enter inside the create panel saves the contact, not the surrounding form.

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `label` | `string` | | Required. |
| `value` | `number \| null` | | Required. The chosen contact's id. |
| `onChange` | `(contact: Contact \| null) => void` | | Required. The full contact, so you can copy its name or address; `null` when cleared. |
| `kind` | `'person' \| 'organisation'` | | Only offer this kind; a contact created here is of this kind. |
| `clientsOnly` | `boolean` | `false` | Only offer clients; a contact created here is marked as a client. |
| `allowCreate` | `boolean` | `false` | Offer "Add … as a new contact". |
| `excludeIds` | `readonly number[]` | | Contacts not to offer, e.g. ones already on the case. |
| `hint`, `disabled`, `placeholder` | | | |

```tsx
<ContactPicker label="Client" value={clientId} onChange={(contact) => setClientId(contact?.id ?? null)} clientsOnly allowCreate />
```

The picker shows each contact's labels (Client and its categories) before its organization, role and email, which tells two contacts of the same name apart.

### ChoiceList (`src/shared/ChoiceList.tsx`)

Tick boxes for choosing several labels from a short list, such as a case's services or a contact's categories, in as many columns as fit.

| Prop | Type | Notes |
| --- | --- | --- |
| `legend` | `string` | Required. Names the set. |
| `options` | `{ value: T; label: string }[]` | Required. In the order shown. |
| `value` | `readonly T[]` | Required. The chosen values. |
| `onChange` | `(value: T[]) => void` | Required. The chosen values afterwards, in the order of `options`. |
| `hint`, `disabled` | | |

`CaseTypeField` and `CaseServicesField` (`src/shared/CaseKindFields.tsx`) are the case type and services provided as every form that makes or edits a case offers them.

### CaseFolderChooser (`src/shared/CaseFolderChooser.tsx`)

The "Create a new folder / Link an existing folder" control from the new-case form. It starts from the location used last time. Nothing is created until you call `resolveCaseFolder`.

| Export | Use |
| --- | --- |
| `CaseFolderChooser` | Props: `value: CaseFolderChoice`, `onChange(choice)`, `disabled?`, `legend?` (default "Case folder"). |
| `initialCaseFolderChoice` | The starting value: `{ mode: 'create', parentFolder: '', existingFolder: '' }`. |
| `caseFolderProblem(choice)` | What is missing, in plain words, or `null`. Check before saving. |
| `resolveCaseFolder(choice, caseTitle)` | Creates the folder (named after the title) or checks the linked one can be reached; remembers the location. Returns `{ folderPath, created }`. Throws a plain message. |

```tsx
const [folder, setFolder] = useState(initialCaseFolderChoice);
// on save:
const { folderPath, created } = await resolveCaseFolder(folder, title);
<CaseFolderChooser value={folder} onChange={setFolder} disabled={saving} />
```

If a later step fails after `created` is true, say so: the folder exists and can be linked.

### useCaseFileOpener (`src/shared/CaseFileOpener.tsx`)

Opens a file from a case folder in its usual program, as a double-click would, with the messages that go with it. The desktop decides what may open: programs, scripts, shortcuts and unknown kinds of file are refused with a plain explanation and an "Open folder" button; a web page opens only after the PI confirms; anything else opens at once. Render `view` once on the screen.

```tsx
const opener = useCaseFileOpener();
<button type="button" className="link" onClick={() => void opener.openCaseFile(record.folderPath, entry.name)}>{entry.name}</button>
<Button onClick={() => void opener.openFolderAt(record.folderPath)}>Open folder</Button>
{opener.view}
```

### FolderOffline (`src/shared/FolderOffline.tsx`)

What a file screen shows when the case's own folder cannot be reached (a network drive that is off, for example): one line, `This case's folder is not connected.`, a `Try again` button, and `More`, which opens the longer help (what to check, that records are safe). No banner, nothing blocks: keep the rest of the screen working. Check the case's own folder, not the sidebar's "Case files" row: a case may be kept somewhere else. `Try again` calls `onRetry` and also asks the sidebar's watcher (`storage.check()` from `src/lib/storage.ts`) to check.

| Prop | Type | Notes |
| --- | --- | --- |
| `onRetry` | `() => unknown` | Required. Reads the folder again. May return a promise; the button shows "Checking…" until it settles. |
| `folder` | `string` | The case folder, shown under More. |
| `children` | `ReactNode` | Under More, after the standard help: what this screen cannot do until the folder is back. |
| `actions` | `ReactNode` | More buttons beside `Try again`. |

`saysUnreachable(message)` tells whether an error from listing or reading a folder means the folder cannot be reached, so a screen can show this line for that and its usual warning for anything else.

```tsx
{folderError !== null && saysUnreachable(folderError) && (
  <FolderOffline folder={record.folderPath} onRetry={refresh}>
    <p>Files cannot be opened or added until it is back.</p>
  </FolderOffline>
)}
```

## BrandMark

The PIToolkit mark, the "PI" monogram on a rounded tile, as on the app's icon. Decorative (hidden from screen readers): always put the name in words beside it. `size` is in pixels, 24 by default.

```tsx
<div className="wordmark">
  <BrandMark />
  PIToolkit
</div>
```

## Layout classes

From `src/styles.css`, for the few things that are not components:

| Class | Use |
| --- | --- |
| `section.narrow` | A screen that is a single form. |
| `section.readable` | A screen of text or one form with no list. Other screens grow with the window up to 1600px; this one stops at 1040px. |
| `col-fit` (a table column's `className`) | A column of dates, statuses or buttons. In a wide window it stays as narrow as its contents, and the name, title and description columns take the extra room. Number columns do this already. |
| `.form` (with `.card`) | A form: standard spacing between fields. |
| `.actions` | A row of buttons. |
| `.section-header` | A heading with a button on the right, between parts of a screen. |
| `.muted`, `.hint`, `.caps`, `.problem` | Quiet text, help text, small capital labels, red problem text. |
| `.path` | A file or folder path, in the monospace font. |
| `.link` | A `Link` or `<button>` that looks like a text link. |
| `.visually-hidden` | Text for screen readers only. |

## Other shared code

| File | What it gives you |
| --- | --- |
| `src/app/router.ts` | `Link` (`to` a route path), `navigate(path, { replace? })` (use `replace` after a delete, or after a form creates a record, so back does not return to the gone record or the empty form), `useRoute()` (`{ path, query }`), `matchPath(pattern, path)`. Routes are hash routes such as `/contacts/:id`. |
| `src/app/registry.ts` | `collectCalendarEvents(from, to)`, `loadCalendarEvents(from, to)` (also says which features failed), `runCaseFileSavedHooks(ctx)`, `runAppStartHooks()`, and `getNavItems()`, `getRoutes()`, `getCaseTabs()`, `getAllCaseTabs()`, `getCaseListActions()`, `getFeatures()`. Each leaves out what belongs to a section that is off, except `getRoutes()` and `getAllCaseTabs()`, which mark it with `section`. Read lazily, so importing this file from your feature is safe. |
| `src/lib/db.ts` | `getDb()`, `Db`, `DbError`, `isUniqueViolation(error)`, `isForeignKeyViolation(error)`, `isCheckViolation(error)`. |
| `src/lib/files.ts` | `pickFolder`, `pickFiles`, `createCaseFolder`, `folderExists`, `saveDroppedFile`, `copyFilesIntoCase`, `listCaseFiles`, `openFolder`, `openFile` (says `'opened'`, `'askFirst'` or `'refused'`), `readFile` (up to 150 MB), `caseFilePath(folder, name)`; types `SavedFile`, `FileEntry`, `OpenOutcome`. To open a case file from a screen, use `useCaseFileOpener` instead of `openFile`. |
| `src/lib/drop.ts` | `saveDrop`, `DropSnapshot`, `DropReport`, `savedCount`, `reportText`. |
| `src/lib/sections.ts` | The sections a PI can switch off: `SECTIONS` (id, name, description, in Settings' order), `isSectionOn(id)`, `useSectionOn(id)` and `useSectionsOff()` for a component, `setSectionOn(id, on)`, `subscribeToSections(listener)`. A feature declares its section with `section` in its `FeatureModule`; the shell then hides it while it is off. A screen that offers something from another section (a button, a list) checks `useSectionOn` and leaves it out. |
| `src/lib/settings.ts` | `getSetting(key)`, `setSetting(key, value)`, `getIntegerSetting(key, fallback)`, and the key constants (`INVESTIGATOR_NAME`, `DEFAULT_HOURLY_RATE_CENTS`, …). |
| `src/lib/format.ts` | `formatMoney`, `parseMoney`, `formatMinutes`, `formatDate`, `formatDateTime`, `formatTime`, `formatDatabaseDate`, `formatBytes`, `formatTimestamp`, `todayIso`, `nowLocalIso`. |
| `src/lib/errors.ts` | `errorMessage(error)`: whatever was thrown, as text to show. |
| `src/shared/cases.ts` | `CaseRecord`, `listCases`, `getCase`, `createCase`, `updateCase`, `subscribeToCaseChanges`, `CASE_TYPES` and `CASE_TYPE_LABELS` (the kind of matter, `not_set` when none), `CASE_SERVICES`, `CASE_SERVICE_LABELS` and `servicesText(services)` (services provided), `CASE_STATUS_LABELS`, `likePattern`. |
| `src/shared/contacts.ts` | `Contact`, `listContacts`, `getContact`, `createContact`, `updateContact`, `deleteContact`, `CONTACT_KIND_LABELS`, `CONTACT_CATEGORIES`, `CONTACT_CATEGORY_LABELS`, `contactLabels(contact)` (Client first, then the categories). |
| `src/shared/savedFees.ts` | The extra fee names offered on a service job's form: `loadSavedFees()` (`null` until first saved), `saveSavedFees(fees)`, `SUGGESTED_FEES`. |
| `src/lib/web.ts` | `webAddressFor(typed)` (the http or https address to open, or `null`) and `openWebAddress(typed)`, which asks the shell to open it in the PI's browser. Only http and https addresses are opened. |
| `src/test/db.ts` | `createTestDb()`: a fresh in-memory database with every migration, used by `getDb()` in that test. |

### Database notes

- `$1`, `$2`, … with a params array; each number must be used, and each value given. One statement per call; `BEGIN`/`COMMIT` are refused. The test database checks all of this, so a mistake fails your tests rather than the PI's computer.
- Pass only text, numbers and `null`. Store true/false as `1`/`0` and convert back in your repo (`row.done === 1`).
- The desktop sends numbers as floating point. In an `INTEGER` column that makes no difference; in a `TEXT` column `5` would be stored as `"5.0"`, so pass text there (`String(n)`).
- `lastInsertId` is only meaningful straight after an `INSERT`.

## Preview mode

`npm run dev -- --port <n>` serves the app in a browser with an in-memory database that starts empty on every page load. Add `?demo=1` before the `#` (`http://localhost:<n>/?demo=1#/cases`) for sample data: three contacts (Marlow & Pierce LLP, a client; Dana Whitfield, an attorney there; and a county records office with categories and a website) and two cases. The first case's folder holds two files. The second case's folder is on a network drive that preview treats as offline, so you can check your "folder cannot be reached" messages. `?simulate=storage-offline` makes `Z:\Cases` (the folder the picker returns, so the one new case folders go in once chosen) unreachable for the sidebar's "Case files" row; the case folders inside it still work. The folder picker always returns `Z:\Cases`, and the file picker one made-up file. `?simulate=folder-picker-cancelled` makes the folder picker return nothing, as if cancelled, and `?simulate=case-folder-save-fails` makes saving where new case folders go fail, so the "Case files" dialog's choose and change paths can be seen in each state. Preview's Documents folder is `C:\Users\Preview\Documents`, so "Use the standard folder" (in the "Case files" dialog, Settings › Storage and the set-up guide) makes `PIToolkit Cases` there; `?simulate=no-documents-folder` makes the Documents folder unknown, and `?simulate=folder-create-fails` makes creating any new folder fail.
