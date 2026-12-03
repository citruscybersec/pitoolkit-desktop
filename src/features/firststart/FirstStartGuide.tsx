// The first-start guide: a few short steps in place of the app's screens.
// Every answer is saved by the same code as Settings, so the guide holds no
// rules of its own. The step for the optional password, last before `done`,
// is there only while protection is available and not yet on.

import { Component, Fragment, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { navigate } from '../../app/router';
import { isPreview } from '../../lib/env';
import { errorMessage } from '../../lib/errors';
import { describeUnknownError, log } from '../../lib/log';
import { SECTIONS, useSectionOn, useSectionsOff } from '../../lib/sections';
import { storage, type StorageStatus } from '../../lib/storage';
import { Badge, BrandMark, Button, Callout, Card, Field, MoneyInput, More } from '../../ui';
import {
  BackupFolderRow,
  BusinessFields,
  CaseFolderLocationRow,
  loadBackupSettings,
  loadBusiness,
  loadDefaults,
  loadHourlyRate,
  optionalHourlyRateProblem,
  runBackup,
  saveCaseFolderLocation,
  saveHourlyRate,
  SectionSwitches,
  STORAGE,
  useBusinessForm,
  ValidationError,
  type BusinessForm,
} from '../settings';
import { LOCK_WORDS, ProtectDialog, useLockStatus } from '../lock';
import { caseFilesLabel, useStorageState } from '../storage';
import { GUIDE_FINISHED, GUIDE_OPEN, GUIDE_SKIPPED } from './logic';
import { rememberGuideState } from './repo';

const ALL_STEPS = ['welcome', 'details', 'folders', 'sections', 'password', 'done'] as const;
type StepId = (typeof ALL_STEPS)[number];
const WITHOUT_PASSWORD: readonly StepId[] = ALL_STEPS.filter((id) => id !== 'password');

const HEADINGS: Record<StepId, string> = {
  welcome: 'Welcome to PIToolkit',
  details: 'Your details',
  folders: 'Where things go',
  sections: 'What you use',
  password: LOCK_WORDS.guide.heading,
  done: 'You are set up',
};

const DETAILS_FORM = 'firststart-details';
const TODAY = '/today';
const NEW_CASE = '/cases/new';

/** Remembers the guide as done. A failure only means it shows again next time, so it is logged and passed over. */
function remember(value: string): void {
  rememberGuideState(value).catch(() => {
    // The database layer has logged it.
  });
}

/**
 * If the guide itself fails, it gets out of the way and the app opens: there
 * is no menu around it to leave by. It is not marked as done, so it comes
 * back at the next start.
 */
class StepAside extends Component<{ children: ReactNode; onFailed: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    log.error('The set-up guide failed to display; opening the app', { error: describeUnknownError(error) });
    this.props.onFailed();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** The whole window. `onClose` runs once the guide is finished or skipped. */
export function FirstStartGuide({ onClose }: { onClose: () => void }) {
  return (
    <StepAside onFailed={onClose}>
      <Guide onClose={onClose} />
    </StepAside>
  );
}

function Guide({ onClose }: { onClose: () => void }) {
  const [step, setStep] = useState<StepId>('welcome');
  // Kept here, so typed details survive Back and Next until they are saved.
  const business = useBusinessForm();
  const rate = useRateField();
  // The password step only while protection can be turned on here.
  const STEPS: readonly StepId[] = useLockStatus()?.state === 'off' ? ALL_STEPS : WITHOUT_PASSWORD;
  const index = STEPS.indexOf(step);
  const [protecting, setProtecting] = useState(false);

  // Focus moves to the step's heading, so a screen reader starts there.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  // Reaching the end counts as finishing, so closing the app there does not bring the guide back.
  useEffect(() => {
    if (step !== 'done') return;
    remember(GUIDE_FINISHED);
    log.info('Set-up guide finished');
  }, [step]);

  function next() {
    log.info('Set-up guide step passed', { step });
    setStep(STEPS[Math.min(index + 1, STEPS.length - 1)]);
  }

  function back() {
    setStep(STEPS[Math.max(index - 1, 0)]);
  }

  function skip() {
    remember(GUIDE_SKIPPED);
    log.info('Set-up guide skipped', { step });
    leave(TODAY);
  }

  function leave(to: string) {
    navigate(to);
    onClose();
  }

  async function saveDetails(event: FormEvent) {
    event.preventDefault();
    // The rate is checked first, so nothing is saved while a box still needs fixing.
    if (!rate.check()) return;
    if ((await business.save()) && (await rate.save())) next();
  }

  let body: ReactNode;
  let main: ReactNode;
  switch (step) {
    case 'welcome':
      body = (
        <>
          <p>A few questions so the app fits how you work. It takes about two minutes, and you can change every answer later in Settings.</p>
          <p>Everything you enter stays on this computer.</p>
        </>
      );
      main = (
        <Button variant="primary" onClick={next}>
          Start
        </Button>
      );
      break;
    case 'details':
      body = <DetailsStep form={business} rate={rate} onSubmit={(event) => void saveDetails(event)} />;
      // A submit button of the details form, so Enter in a field is Next too.
      // Without the form (it could not be loaded) there is nothing to save.
      main =
        business.values === null ? (
          <Button variant="primary" onClick={next}>
            Next
          </Button>
        ) : (
          <Button variant="primary" type="submit" form={DETAILS_FORM} busy={business.saving} busyLabel="Saving…">
            Next
          </Button>
        );
      break;
    case 'folders':
      body = <FoldersStep />;
      main = (
        <Button variant="primary" onClick={next}>
          Next
        </Button>
      );
      break;
    case 'sections':
      body = (
        <>
          <p>Turn off what you do not use. Nothing is deleted, and you can turn it back on in Settings.</p>
          <SectionSwitches />
        </>
      );
      main = (
        <Button variant="primary" onClick={next}>
          Next
        </Button>
      );
      break;
    case 'password':
      body = (
        <>
          <p>
            {LOCK_WORDS.guide.line} {LOCK_WORDS.what.line}
            <More label="More about what is protected">{LOCK_WORDS.what.more}</More>
          </p>
          <p className="hint">{LOCK_WORDS.guide.later}</p>
          <ProtectDialog
            open={protecting}
            onClose={() => setProtecting(false)}
            backUp={() => runBackup()}
            beforeProtecting={async () => {
              // Setting a password finishes the guide: PIToolkit restarts and asks for it.
              // Saved before the protected copy is made, so the copy carries it;
              // saved afterwards it stayed behind, and the guide came back after the restart.
              try {
                await rememberGuideState(GUIDE_FINISHED);
                log.info('Set-up guide finished with a password set');
              } catch {
                // The database layer has logged it. The password is still set; the guide shows once more.
              }
            }}
            // No password after all: the guide is still open.
            onNotProtected={() => remember(GUIDE_OPEN)}
          />
        </>
      );
      // Two equal choices: "Not now" is a perfectly good answer.
      main = (
        <>
          <Button onClick={next}>{LOCK_WORDS.guide.notNow}</Button>
          <Button onClick={() => setProtecting(true)}>{LOCK_WORDS.guide.set}</Button>
        </>
      );
      break;
    case 'done':
      body = <DoneStep />;
      main = (
        <>
          <Button onClick={() => leave(TODAY)}>Go to Today</Button>
          <Button variant="primary" onClick={() => leave(NEW_CASE)}>
            Start your first case
          </Button>
        </>
      );
      break;
  }

  return (
    <main className="firststart">
      {isPreview && (
        <p className="callout callout-info firststart-preview" role="status">
          Preview mode. This is running in a browser, so nothing is saved and folders are simulated.
        </p>
      )}
      <Card className="firststart-card">
        <div className="wordmark firststart-wordmark">
          <BrandMark />
          PIToolkit
        </div>
        <p className="firststart-step" aria-live="polite">
          Step {index + 1} of {STEPS.length}
        </p>
        <h1 ref={headingRef} tabIndex={-1} className="firststart-heading">
          {HEADINGS[step]}
        </h1>
        <div className="firststart-body">{body}</div>
        <div className="firststart-nav">
          <div>{index > 0 && <Button onClick={back}>Back</Button>}</div>
          <div className="actions">
            {step !== 'done' && (
              <Button variant="ghost" onClick={skip}>
                Skip set-up
              </Button>
            )}
            {/* A new button for each step: one that became a submit button
                while it was being clicked would send the next step's form. */}
            <Fragment key={step}>{main}</Fragment>
          </div>
        </div>
      </Card>
    </main>
  );
}

interface RateField {
  /** Whole cents, or `null` while the box is empty or not an amount. */
  value: number | null;
  problem: string | null;
  set: (cents: number | null) => void;
  /** True when the box can be saved as it is; otherwise the problem is shown. */
  check: () => boolean;
  /** Resolves true when saved or left as it was; otherwise the problem is shown and it resolves false. */
  save: () => Promise<boolean>;
}

/**
 * The default hourly rate on the details step. It may be left empty: an empty
 * box changes nothing, and Settings › Defaults has it later. If the saved rate
 * cannot be read the box starts empty, which also changes nothing.
 */
function useRateField(): RateField {
  const [loaded, setLoaded] = useState<number | null>(null);
  const [value, setValue] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    let cancelled = false;
    loadHourlyRate()
      .then((cents) => {
        if (cancelled) return;
        setLoaded(cents);
        // What was typed while it loaded is kept.
        if (!touched.current) setValue(cents);
      })
      .catch(() => {
        // The database layer has logged it.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function set(cents: number | null) {
    touched.current = true;
    setValue(cents);
    setProblem(null);
  }

  function check(): boolean {
    const found = optionalHourlyRateProblem(value);
    setProblem(found);
    return found === null;
  }

  async function save(): Promise<boolean> {
    try {
      await saveHourlyRate(value, loaded);
      if (value !== null) setLoaded(value);
      setProblem(null);
      return true;
    } catch (error) {
      setProblem(error instanceof ValidationError ? ((error.problems as { hourlyRateCents?: string }).hourlyRateCents ?? errorMessage(error)) : errorMessage(error));
      return false;
    }
  }

  return { value, problem, set, check, save };
}

function DetailsStep({ form, rate, onSubmit }: { form: BusinessForm; rate: RateField; onSubmit: (event: FormEvent) => void }) {
  // The rate is Billing's: left out while that section is off (the guide run again from Settings).
  const billing = useSectionOn('billing');
  if (form.loadError !== null) {
    return (
      <Callout tone="warning" action={<Button onClick={() => void form.load()}>Try again</Button>}>
        <p>Your details could not be loaded. {form.loadError} You can add them later in Settings.</p>
      </Callout>
    );
  }
  if (form.values === null) return <p className="muted">Loading…</p>;
  return (
    <form id={DETAILS_FORM} className="form firststart-form" onSubmit={onSubmit} noValidate>
      <p>These go on your invoices and documents.</p>
      <BusinessFields form={form} />
      {billing && (
        <Field
          label="Default hourly rate"
          hint="What you usually charge for an hour. You can leave it empty and set it later in Settings."
          error={rate.problem ?? undefined}
        >
          <MoneyInput value={rate.value} onChange={rate.set} />
        </Field>
      )}
      {form.saveError !== null && (
        <Callout tone="warning">
          <p>{form.saveError}</p>
        </Callout>
      )}
    </form>
  );
}

const STATUS_TONE: Record<StorageStatus, 'neutral' | 'success' | 'danger'> = {
  idle: 'neutral',
  unset: 'neutral',
  checking: 'neutral',
  connected: 'success',
  disconnected: 'danger',
};

/** The same words and state as the sidebar's "Case files" row. */
function CaseFilesState() {
  const state = useStorageState();
  // The sidebar is not drawn during the guide, so the watcher is started here. Starting twice does nothing.
  useEffect(() => {
    storage.start();
  }, []);
  if (state.status === 'unset' || state.status === 'idle') return null;
  return (
    <p role="status">
      <Badge tone={STATUS_TONE[state.status]}>{caseFilesLabel(state.status)}</Badge>
    </p>
  );
}

function FoldersStep() {
  const [caseFolder, setCaseFolder] = useState<string | null>(null);
  const [backupFolder, setBackupFolder] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const [defaults, backup] = await Promise.all([loadDefaults(), loadBackupSettings()]);
      setCaseFolder(defaults.values.parentFolder);
      setBackupFolder(backup.folder);
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function changeCaseFolder(folder: string) {
    setProblem(null);
    setSaving(true);
    try {
      await saveCaseFolderLocation(folder);
      setCaseFolder(folder.trim());
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (loadError !== null) {
    return (
      <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
        <p>Your folders could not be loaded. {loadError} You can choose them later in Settings.</p>
      </Callout>
    );
  }
  if (caseFolder === null || backupFolder === null) return <p className="muted">Loading…</p>;
  return (
    <>
      <div className="firststart-choice">
        <CaseFolderLocationRow
          folder={caseFolder}
          emptyText="Not set"
          label={STORAGE.caseFiles.label}
          hint={STORAGE.caseFiles.line}
          busy={saving}
          offerStandard
          onChange={(folder) => void changeCaseFolder(folder)}
        />
        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        {caseFolder !== '' && <CaseFilesState />}
      </div>
      <div className="firststart-choice">
        <BackupFolderRow
          folder={backupFolder}
          label={STORAGE.backup.label}
          hint={STORAGE.backup.line}
          onSaved={load}
        />
      </div>
      <p className="hint">{STORAGE.inSettings}</p>
    </>
  );
}

function DoneStep() {
  const off = useSectionsOff();
  const [summary, setSummary] = useState<{ business: string; caseFolder: string; backupFolder: string } | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([loadBusiness(), loadDefaults(), loadBackupSettings()])
      .then(([business, defaults, backup]) => {
        if (cancelled) return;
        setSummary({ business: business.businessName, caseFolder: defaults.values.parentFolder, backupFolder: backup.folder });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoadError(errorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const on = SECTIONS.filter((section) => !off.has(section.id)).length;
  const shown = (value: string, path = false) =>
    value === '' ? <span className="muted">Not set</span> : <span className={path ? 'path' : undefined}>{value}</span>;

  return (
    <>
      {loadError !== null && (
        <Callout tone="warning">
          <p>What you chose could not be shown. {loadError}</p>
        </Callout>
      )}
      {summary !== null && (
        <dl className="firststart-summary">
          <dt>Business name</dt>
          <dd>{shown(summary.business)}</dd>
          <dt>New case folders go in</dt>
          <dd>{shown(summary.caseFolder, true)}</dd>
          <dt>Backups go in</dt>
          <dd>{shown(summary.backupFolder, true)}</dd>
          <dt>Sections</dt>
          <dd>
            {on} of {SECTIONS.length} on
          </dd>
        </dl>
      )}
      <p>Change any of this in Settings.</p>
    </>
  );
}
