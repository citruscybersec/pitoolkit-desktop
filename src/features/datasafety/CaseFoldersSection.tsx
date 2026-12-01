// Settings › Storage › Case folders: which case folders cannot be reached
// (checked only when the PI asks: `folderCheck.ts`), changing the location
// of many at once, and the other folders the app remembers.

import { useCallback, useEffect, useState } from 'react';

import { Link, useRoute } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { folderExists, pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { useSectionOn } from '../../lib/sections';
import { BACKUP_FOLDER, DEFAULT_PARENT_FOLDER, TEMPLATES_FOLDER, getSetting } from '../../lib/settings';
import { Badge, Button, Callout, Card, ConfirmDialog, Field, FieldRow, More, ShowMore, Table, TextInput, useShowMore } from '../../ui';
import { notifyLocationsChanged } from './appFolderState';
import { checkCaseFolders, folderCheckSentence, type CaseFolder, type FolderCheck, type OtherFolder } from './folderCheck';
import { applyLocationChange, locationProblem, parentFolder, previewLocationChange, type LocationChange } from './locations';
import { LOCATION_CHANGE_HEADING, scrollToHeading } from './scroll';

/** The guide's route. */
export const MOVING_GUIDE_PATH = '/settings/moving-to-a-new-computer';

/** The id of this part's heading. */
export const CASE_FOLDERS_HEADING = 'datasafety-folders-heading';

interface StoredLocation extends OtherFolder {
  /** The id of the Settings heading where it is changed. */
  fixAt: string;
  fixLabel: string;
}

const STORED_LOCATIONS = [
  { key: BACKUP_FOLDER, label: 'Backup folder', fixAt: 'settings-backup-heading', fixLabel: 'Change it under Backup' },
  {
    key: TEMPLATES_FOLDER,
    label: 'Templates folder',
    fixAt: 'settings-templates-heading',
    fixLabel: 'Change it under Document templates',
  },
  {
    key: DEFAULT_PARENT_FOLDER,
    label: 'Where new case folders are made',
    fixAt: 'settings-case-files-heading',
    fixLabel: 'Change it under Case files',
  },
] as const;

const goTo = scrollToHeading;

async function storedLocations(): Promise<StoredLocation[]> {
  const locations: StoredLocation[] = [];
  for (const stored of STORED_LOCATIONS) {
    const path = ((await getSetting(stored.key)) ?? '').trim();
    if (path !== '') locations.push({ label: stored.label, path, fixAt: stored.fixAt, fixLabel: stored.fixLabel });
  }
  return locations;
}

export function CaseFoldersSection() {
  // `?section=case-folders` (a link to this part) checks at once; otherwise
  // nothing is checked until the PI asks, however many cases there are.
  const askedHere = useRoute().query.get('section') === 'case-folders';
  const [open, setOpen] = useState<FolderCheck | null>(null);
  const [closed, setClosed] = useState<FolderCheck | null>(null);
  const [locations, setLocations] = useState<StoredLocation[]>([]);
  const [checking, setChecking] = useState<'open' | 'closed' | null>(null);
  /** How many checks have finished, so the list starts again at its first page after each. */
  const [runs, setRuns] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [oldLocation, setOldLocation] = useState('');
  // With Documents off, Document templates is not on the screen to change it under.
  const documents = useSectionOn('documents');
  const otherLocations = locations.filter((location) => documents || location.fixAt !== 'settings-templates-heading');

  const check = useCallback(async (scope: 'open' | 'closed') => {
    setChecking(scope);
    try {
      if (scope === 'open') {
        const stored = await storedLocations();
        const found = await checkCaseFolders('open', stored);
        setOpen(found);
        setLocations(stored.filter((location) => found.otherUnreachable.includes(location)));
        setClosed(null);
      } else {
        setClosed(await checkCaseFolders('closed'));
      }
      setLoadError(null);
      setRuns((n) => n + 1);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setChecking(null);
    }
  }, []);

  useEffect(() => {
    if (askedHere) void check('open');
  }, [askedHere, check]);

  const unreachable: CaseFolder[] = [...(open?.unreachable ?? []), ...(closed?.unreachable ?? [])];
  const { limit, more } = useShowMore(`${open?.checked ?? '-'} ${closed?.checked ?? '-'} ${runs}`);

  return (
    <section aria-labelledby={CASE_FOLDERS_HEADING} className="settings-part">
      <h3 id={CASE_FOLDERS_HEADING}>Case folders</h3>
      <Card className="datasafety-card">
        <p>
          Check that PIToolkit can reach your cases&rsquo; folders, and change where it looks for them if they have moved.
          <More label="More about case folders">
            The check looks at open cases first (cases on hold count as open), then at closed ones if you ask. It runs
            only when you choose Check folders. After a move to a new computer, or when the network drive gets a new
            letter or name, cases still point to the old place: change the location below. Only the location PIToolkit
            has stored changes; nothing on the drive is moved.{' '}
            <Link to={MOVING_GUIDE_PATH} className="link">
              Read the guide to moving to a new computer
            </Link>
            .
          </More>
        </p>

        {loadError !== null && (
          <Callout tone="warning">
            <p>The case folders could not be checked. {loadError}</p>
          </Callout>
        )}

        <div className="actions">
          <Button onClick={() => void check('open')} busy={checking === 'open'} busyLabel="Checking…" disabled={checking !== null}>
            {open === null ? 'Check folders' : 'Check again'}
          </Button>
          {open !== null && closed === null && (
            <Button
              variant="ghost"
              onClick={() => void check('closed')}
              busy={checking === 'closed'}
              busyLabel="Checking…"
              disabled={checking !== null}
            >
              Also check closed cases
            </Button>
          )}
        </div>

        {(open !== null || closed !== null) && (
          <div role="status">
            {open !== null && <p>{folderCheckSentence(open)}</p>}
            {closed !== null && <p>{folderCheckSentence(closed)}</p>}
          </div>
        )}

        {unreachable.length > 0 && (
          <>
            <p>
              If {unreachable.length === 1 ? 'it is' : 'they are'} on a network drive, check the drive is connected and
              choose Check again. If {unreachable.length === 1 ? 'it has' : 'they have'} moved, change the location
              below, or open the case and use Change folder.
            </p>
            <Table
              caption="Case folders that cannot be reached"
              rows={unreachable.slice(0, limit)}
              rowKey={(c) => c.id}
              columns={[
                {
                  key: 'case',
                  header: 'Case',
                  render: (c) => (
                    <Link to={`/cases/${c.id}/files`} className="link">
                      {c.title}
                    </Link>
                  ),
                },
                { key: 'path', header: 'Stored folder', className: 'datasafety-file', render: (c) => <span className="path">{c.folderPath}</span> },
                {
                  key: 'use',
                  header: <span className="visually-hidden">Action</span>,
                  render: (c) => {
                    const parent = parentFolder(c.folderPath);
                    return parent ? (
                      <Button variant="ghost" onClick={() => setOldLocation(parent)}>
                        Use its location
                      </Button>
                    ) : null;
                  },
                },
              ]}
            />
            <ShowMore shown={Math.min(limit, unreachable.length)} total={unreachable.length} noun="folders" onMore={more} />
          </>
        )}

        <LocationChangeForm
          oldLocation={oldLocation}
          onOldLocation={setOldLocation}
          onChanged={() => {
            if (open !== null) void check('open');
          }}
        />

        {otherLocations.length > 0 && (
          <div>
            <h4>Other folders that cannot be reached</h4>
            <ul className="datasafety-list">
              {otherLocations.map((location) => (
                <li key={location.label}>
                  {location.label}: <span className="path">{location.path}</span>.{' '}
                  <button type="button" className="link" onClick={() => goTo(location.fixAt)}>
                    {location.fixLabel}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </section>
  );
}

interface PreviewRow extends LocationChange {
  reachable: boolean;
}

function LocationChangeForm(props: { oldLocation: string; onOldLocation: (value: string) => void; onChanged: () => void }) {
  const { oldLocation, onOldLocation } = props;
  const [newLocation, setNewLocation] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ from: string; to: string; rows: PreviewRow[] } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  // A preview is only for the locations it was made from.
  useEffect(() => {
    setPreview(null);
  }, [oldLocation, newLocation]);

  async function choose(which: 'old' | 'new') {
    setProblem(null);
    try {
      const chosen = await pickFolder(
        which === 'old' ? 'Choose the old location of the case folders' : 'Choose where the case folders are now',
        (which === 'old' ? oldLocation : newLocation) || undefined,
      );
      if (chosen === null) return;
      if (which === 'old') {
        onOldLocation(chosen);
        return;
      }
      setNewLocation(chosen);
      // Said at once; "Show the cases affected" refuses it too, typed or chosen.
      setProblem(await appFolderRefusal(chosen));
    } catch (error) {
      setProblem(`The folder picker could not be opened. ${errorMessage(error)} You can type the location instead.`);
    }
  }

  async function showPreview() {
    setDone(null);
    const invalid = locationProblem(oldLocation, newLocation);
    if (invalid) {
      setProblem(invalid);
      return;
    }
    setProblem(null);
    setPreviewing(true);
    try {
      const refused = await appFolderRefusal(newLocation);
      if (refused) {
        setProblem(`The new location cannot be used. ${refused}`);
        return;
      }
      const rows = await previewLocationChange(oldLocation, newLocation);
      const reachable = await Promise.all(rows.map((row) => folderExists(row.after)));
      setPreview({ from: oldLocation, to: newLocation, rows: rows.map((row, i) => ({ ...row, reachable: reachable[i] })) });
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setPreviewing(false);
    }
  }

  async function apply() {
    if (!preview) return;
    const changed = await applyLocationChange(preview.from, preview.to);
    const expected = preview.rows.length;
    setDone(
      changed === expected
        ? `${changed === 1 ? '1 case now points' : `${changed} cases now point`} to the new location.`
        : `${changed} case${changed === 1 ? '' : 's'} changed, not the ${expected} shown, because cases were added or changed in the meantime. Check the list above.`,
    );
    setPreview(null);
    props.onChanged();
    notifyLocationsChanged();
  }

  const unreachableAfter = preview?.rows.filter((row) => !row.reachable).length ?? 0;

  return (
    <div className="datasafety-move">
      <h4 id={LOCATION_CHANGE_HEADING}>Change the location of several cases</h4>
      <p className="hint">
        For example, from <span className="path">Z:\Cases</span> to <span className="path">\\DS220\Cases</span>, for every
        case whose folder is in the old location.
        <More>Folders inside it are included. Capital letters and the direction of slashes do not matter.</More>
      </p>
      <FieldRow>
        <Field label="Old location" hint="It can be a location that no longer exists.">
          <TextInput value={oldLocation} onChange={onOldLocation} placeholder="Z:\Cases" maxLength={1000} />
        </Field>
        <div className="datasafety-pick">
          <Button onClick={() => void choose('old')}>Choose…</Button>
        </div>
      </FieldRow>
      <FieldRow>
        <Field label="New location">
          <TextInput value={newLocation} onChange={setNewLocation} placeholder="\\DS220\Cases" maxLength={1000} />
        </Field>
        <div className="datasafety-pick">
          <Button onClick={() => void choose('new')}>Choose…</Button>
        </div>
      </FieldRow>
      {problem !== null && (
        <Callout tone="warning">
          <p>{problem}</p>
        </Callout>
      )}
      <div className="actions">
        <Button onClick={() => void showPreview()} busy={previewing} busyLabel="Looking…">
          Show the cases affected
        </Button>
      </div>

      {done !== null && (
        <Callout>
          <p>{done}</p>
        </Callout>
      )}

      {preview !== null && preview.rows.length === 0 && (
        <Callout>
          <p>
            No case has its folder in <span className="path">{preview.from}</span>. Check the old location: it must be the
            folder the case folders were in.
          </p>
        </Callout>
      )}

      {preview !== null && preview.rows.length > 0 && (
        <>
          <p>
            {preview.rows.length === 1 ? '1 case' : `${preview.rows.length} cases`} will change. Nothing has changed yet.
          </p>
          <Table
            caption="Cases whose folder location will change"
            rows={preview.rows}
            rowKey={(row) => row.caseId}
            columns={[
              { key: 'case', header: 'Case', render: (row) => row.title },
              { key: 'before', header: 'Now', className: 'datasafety-file', render: (row) => <span className="path">{row.before}</span> },
              { key: 'after', header: 'After the change', className: 'datasafety-file', render: (row) => <span className="path">{row.after}</span> },
              {
                key: 'reachable',
                header: 'New folder',
                render: (row) => (row.reachable ? <Badge tone="success">Found</Badge> : <Badge tone="warning">Cannot be reached</Badge>),
              },
            ]}
          />
          {unreachableAfter > 0 && (
            <Callout tone="warning">
              <p>
                {unreachableAfter === preview.rows.length
                  ? 'None of the new folders can be reached.'
                  : `${unreachableAfter} of the new folders cannot be reached.`}{' '}
                Check the new location, and that the drive is connected. You can still make the change.
              </p>
            </Callout>
          )}
          <div className="actions">
            <Button variant="primary" onClick={() => setConfirming(true)}>
              Change {preview.rows.length === 1 ? '1 case' : `${preview.rows.length} cases`}
            </Button>
          </div>
        </>
      )}

      <ConfirmDialog
        open={confirming}
        title="Change the folder location?"
        confirmLabel="Change the location"
        onConfirm={apply}
        onClose={() => setConfirming(false)}
      >
        {preview ? (
          <>
            Every case whose folder is in <span className="path">{preview.from}</span> will point to{' '}
            <span className="path">{preview.to}</span> instead. Nothing on the drive is moved, copied or deleted. You can
            change it back the same way.
          </>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
