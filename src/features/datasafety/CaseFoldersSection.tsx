// Settings › Case folders: which case folders cannot be reached, changing
// the location of many at once, and the other folders the app remembers.

import { useCallback, useEffect, useState } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { folderExists, pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { useSectionOn } from '../../lib/sections';
import { BACKUP_FOLDER, DEFAULT_PARENT_FOLDER, TEMPLATES_FOLDER, getSetting } from '../../lib/settings';
import { listCases, type CaseRecord } from '../../shared/cases';
import { Badge, Button, Callout, Card, ConfirmDialog, Field, FieldRow, More, Table, TextInput } from '../../ui';
import { notifyLocationsChanged } from './appFolderState';
import { applyLocationChange, locationProblem, parentFolder, previewLocationChange, type LocationChange } from './locations';
import { LOCATION_CHANGE_HEADING, scrollToHeading } from './scroll';

/** The guide's route. */
export const MOVING_GUIDE_PATH = '/settings/moving-to-a-new-computer';

interface StoredLocation {
  label: string;
  path: string;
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
    fixAt: 'settings-defaults-heading',
    fixLabel: 'Change it under Defaults',
  },
] as const;

const goTo = scrollToHeading;

interface Checked {
  unreachableCases: CaseRecord[];
  caseCount: number;
  unreachableLocations: StoredLocation[];
}

async function checkEverything(): Promise<Checked> {
  const cases = await listCases({ status: 'all' });
  // Each check of an offline network drive can take a few seconds, so they run together.
  const reachable = await Promise.all(cases.map((c) => folderExists(c.folderPath)));
  const locations: StoredLocation[] = [];
  for (const stored of STORED_LOCATIONS) {
    const path = ((await getSetting(stored.key)) ?? '').trim();
    if (path !== '') locations.push({ label: stored.label, path, fixAt: stored.fixAt, fixLabel: stored.fixLabel });
  }
  const locationReachable = await Promise.all(locations.map((l) => folderExists(l.path)));
  return {
    unreachableCases: cases.filter((_, i) => !reachable[i]),
    caseCount: cases.length,
    unreachableLocations: locations.filter((_, i) => !locationReachable[i]),
  };
}

export function CaseFoldersSection() {
  const [checked, setChecked] = useState<Checked | null>(null);
  // With Documents off, Document templates is not on the screen to change it under.
  const documents = useSectionOn('documents');
  const otherLocations = (checked?.unreachableLocations ?? []).filter(
    (location) => documents || location.fixAt !== 'settings-templates-heading',
  );
  const [checking, setChecking] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [oldLocation, setOldLocation] = useState('');

  const check = useCallback(async () => {
    setChecking(true);
    try {
      setChecked(await checkEverything());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check();
  }, [check]);

  return (
    <section aria-labelledby="datasafety-folders-heading" className="settings-section">
      <h2 id="datasafety-folders-heading">Case folders</h2>
      <Card className="datasafety-card">
        <p>
          If case folders have moved, change where PIToolkit looks for them. Nothing on the drive is moved.
          <More label="More about case folders">
            After a move to a new computer, or when the network drive gets a new letter or name, cases still point to the
            old place. Only the location PIToolkit has stored changes.{' '}
            <Link to={MOVING_GUIDE_PATH} className="link">
              Read the guide to moving to a new computer
            </Link>
            .
          </More>
        </p>

        {loadError !== null && (
          <Callout tone="warning" action={<Button onClick={() => void check()}>Try again</Button>}>
            <p>The case folders could not be checked. {loadError}</p>
          </Callout>
        )}

        <div className="section-header datasafety-subheader">
          <h3>Folders that cannot be reached</h3>
          <Button variant="ghost" onClick={() => void check()} busy={checking} busyLabel="Checking…">
            Check again
          </Button>
        </div>

        {checked === null && loadError === null && <p className="muted">Checking every case folder…</p>}

        {checked !== null && checked.unreachableCases.length === 0 && (
          <p>
            {checked.caseCount === 0
              ? 'There are no cases yet.'
              : `All ${checked.caseCount === 1 ? '' : `${checked.caseCount} `}case folder${checked.caseCount === 1 ? '' : 's'} can be reached.`}
          </p>
        )}

        {checked !== null && checked.unreachableCases.length > 0 && (
          <>
            <p>
              {checked.unreachableCases.length === 1
                ? 'This case folder cannot be reached. If it is on a network drive, check the drive is connected and choose Check again. If it has moved, change its location below, or open the case and use Change folder.'
                : `These ${checked.unreachableCases.length} case folders cannot be reached. If they are on a network drive, check the drive is connected and choose Check again. If they have moved, change their location below, or open a case and use Change folder.`}
            </p>
            <Table
              caption="Case folders that cannot be reached"
              rows={checked.unreachableCases}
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
          </>
        )}

        <LocationChangeForm oldLocation={oldLocation} onOldLocation={setOldLocation} onChanged={() => void check()} />

        {otherLocations.length > 0 && (
          <div>
            <h3>Other folders that cannot be reached</h3>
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
      <h3 id={LOCATION_CHANGE_HEADING}>Change the location of several cases</h3>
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
