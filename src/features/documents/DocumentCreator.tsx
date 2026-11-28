// One document that can be created: what is missing from the record, the
// "Create Word document" button, and the file it made.
//
// The record is read when the card appears (and again whenever `refreshKey`
// changes), so missing facts are listed before the PI creates anything. It is
// read once more on "Create Word document", so the document always holds the
// record as it is at that moment.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import { Link } from '../../app/router';
import { errorMessage } from '../../lib/errors';
import { useCaseFileOpener } from '../../shared/CaseFileOpener';
import { Button, Callout, Card } from '../../ui';
import { createDocument, type CreatedDocument } from './create';
import type { MissingFact, PreparedDocument } from './data';

export interface DocumentCreatorProps {
  /** The card's heading. */
  title: ReactNode;
  /** A line under the heading. */
  meta?: ReactNode;
  /** Gathers the document's data from the record as it is now. */
  prepare: () => Promise<PreparedDocument>;
  /** Re-reads the record when this changes, for example after the record was edited on the same screen. */
  refreshKey?: unknown;
  /** Leave out missing facts that come from Settings, when the screen lists those once for every document. */
  hideSettingsFacts?: boolean;
  /** Leave out missing facts the job screen's proof of service checklist already lists. */
  hideSummaryFacts?: boolean;
  /** Choices shown above the button, such as the report's sections. */
  children?: ReactNode;
  /** The heading level, so the card fits the screen's outline. */
  headingLevel?: 2 | 3;
  /** Whether the button is the screen's main action. Only one per screen. */
  primary?: boolean;
}

type Check = { state: 'checking' } | { state: 'ready'; missing: MissingFact[]; notices: string[] } | { state: 'error'; message: string };

export function DocumentCreator({
  title,
  meta,
  prepare,
  refreshKey,
  hideSettingsFacts = false,
  hideSummaryFacts = false,
  children,
  headingLevel = 3,
  primary = false,
}: DocumentCreatorProps) {
  const [check, setCheck] = useState<Check>({ state: 'checking' });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedDocument | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const opener = useCaseFileOpener();
  // `prepare` is usually a new function on every render; only `refreshKey` decides when to read again.
  const prepareRef = useRef(prepare);
  prepareRef.current = prepare;

  const show = useCallback(
    (prepared: PreparedDocument) =>
      setCheck({
        state: 'ready',
        missing: prepared.missing.filter(
          (fact) =>
            !(hideSettingsFacts && fact.link?.to.startsWith('/settings')) && !(hideSummaryFacts && fact.fromSummary === true),
        ),
        notices: prepared.notices,
      }),
    [hideSettingsFacts, hideSummaryFacts],
  );

  const runCheck = useCallback(async () => {
    try {
      show(await prepareRef.current());
    } catch (error) {
      setCheck({ state: 'error', message: errorMessage(error) });
    }
  }, [show]);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const prepared = await prepareRef.current();
        if (current) show(prepared);
      } catch (error) {
        if (current) setCheck({ state: 'error', message: errorMessage(error) });
      }
    })();
    return () => {
      current = false;
    };
  }, [refreshKey, show]);

  async function create() {
    setCreating(true);
    setCreateError(null);
    setCreated(null);
    try {
      const prepared = await prepareRef.current();
      show(prepared);
      setCreated(await createDocument(prepared));
    } catch (error) {
      setCreateError(errorMessage(error));
    } finally {
      setCreating(false);
    }
  }

  const Heading = headingLevel === 2 ? 'h2' : 'h3';

  return (
    <Card className="documents-item">
      <div className="documents-item-header">
        <div className="documents-item-title">
          <Heading>{title}</Heading>
          {meta && <p className="muted">{meta}</p>}
        </div>
        <Button variant={primary ? 'primary' : 'secondary'} onClick={() => void create()} busy={creating} busyLabel="Creating…" disabled={check.state === 'error'}>
          Create Word document
        </Button>
      </div>

      {children}

      {check.state === 'checking' && <p className="muted documents-flush">Checking the record…</p>}
      {check.state === 'error' && (
        <Callout tone="warning" action={<Button onClick={() => void runCheck()}>Try again</Button>}>
          <p>The record could not be read, so this document cannot be created. {check.message}</p>
        </Callout>
      )}
      {check.state === 'ready' && check.missing.length > 0 && (
        <Callout tone="warning">
          <div className="documents-missing">
            <p>
              <strong>
                {check.missing.length === 1 ? 'One fact is missing' : `${check.missing.length} facts are missing`} from the
                record.
              </strong>{' '}
              The document can still be created; these parts will be blank.
            </p>
            <ul>
              {check.missing.map((fact) => (
                <li key={fact.text}>
                  {fact.text}
                  {fact.link && (
                    <>
                      {' '}
                      <Link to={fact.link.to} className="link">
                        {fact.link.label}
                      </Link>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </Callout>
      )}
      {check.state === 'ready' &&
        check.notices.map((notice) => (
          <Callout key={notice}>
            <p>{notice}</p>
          </Callout>
        ))}

      {createError !== null && (
        <Callout tone="warning">
          <p>{createError}</p>
        </Callout>
      )}
      {created !== null && (
        <Callout
          action={
            <div className="actions">
              <Button onClick={() => void opener.openCaseFile(created.folderPath, created.file.name)}>Open document</Button>
              <Button variant="ghost" onClick={() => void opener.openFolderAt(created.folderPath)}>
                Open folder
              </Button>
            </div>
          }
        >
          <p>
            Saved in the case folder as <span className="path">{created.file.name}</span>
            {created.template.source === 'own' ? ', from your own template.' : '.'}
          </p>
        </Callout>
      )}
      {created !== null && created.template.problem && created.template.note && (
        <Callout tone="warning">
          <p>{created.template.note}</p>
        </Callout>
      )}
      {opener.view}
    </Card>
  );
}
