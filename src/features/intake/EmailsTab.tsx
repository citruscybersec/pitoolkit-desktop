import { useCallback, useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { folderExists, openFolder } from '../../lib/files';
import { formatDateTime } from '../../lib/format';
import { useCaseFileOpener } from '../../shared/CaseFileOpener';
import type { CaseRecord } from '../../shared/cases';
import { FolderOffline, saysUnreachable } from '../../shared/FolderOffline';
import { Badge, Button, ButtonLink, Callout, EmptyState, ShowMore, Table, useShowMore } from '../../ui';
import { EmailViewer } from './EmailViewer';
import { listCaseEmails, type CaseEmail } from './repo';

/** The emails recorded for a case, with the one it was started from marked. */
export function EmailsTab({ record }: { record: CaseRecord }) {
  // A busy case can have thousands of emails: 100 at a time.
  const emailsShown = useShowMore(record.id);
  const caseId = record.id;
  const [emails, setEmails] = useState<CaseEmail[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [folderError, setFolderError] = useState<string | null>(null);
  // "Open folder" found the case folder cannot be reached.
  const [offline, setOffline] = useState(false);
  const [viewing, setViewing] = useState<CaseEmail | null>(null);
  const opener = useCaseFileOpener();

  const load = useCallback(async () => {
    try {
      setEmails(await listCaseEmails(caseId));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [caseId]);

  // Emails dropped on the Files tab are listed a moment after they are saved,
  // so the list is read again when the PI comes back to the window.
  useEffect(() => {
    void load();
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [load]);

  async function open() {
    setFolderError(null);
    try {
      await openFolder(record.folderPath);
      setOffline(false);
    } catch (error) {
      const message = errorMessage(error);
      if (saysUnreachable(message)) setOffline(true);
      else setFolderError(message);
    }
  }

  async function checkFolder() {
    if (await folderExists(record.folderPath)) setOffline(false);
  }

  return (
    <>
      <div className="section-header">
        <h2>Emails</h2>
        <div className="actions">
          <Button variant="ghost" onClick={() => void load()}>
            Refresh
          </Button>
          <Button onClick={() => void open()}>Open folder</Button>
        </div>
      </div>

      {offline && (
        <FolderOffline folder={record.folderPath} onRetry={checkFolder}>
          <p>The emails listed here are kept in your records; their files cannot be opened until it is back.</p>
        </FolderOffline>
      )}

      {folderError !== null && (
        <p className="callout callout-warning" role="alert">
          {folderError}
        </p>
      )}

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The emails could not be loaded. {loadError}</p>
        </Callout>
      )}

      {emails === null && loadError === null && <p className="muted">Loading…</p>}

      {emails !== null && emails.length === 0 && (
        <EmptyState
          title="No emails yet"
          action={<ButtonLink to={`/cases/${caseId}/files`}>Go to Files</ButtonLink>}
        >
          Emails saved into this case are listed here, with who sent them and when. Drag an email from Outlook onto the
          Files tab to add the first one.
        </EmptyState>
      )}

      {emails !== null && emails.length > 0 && (
        <>
          <Table
            caption="Emails in this case"
            rows={emails.slice(0, emailsShown.limit)}
            rowKey={(email) => email.id}
            columns={[
              {
                key: 'subject',
                header: 'Subject',
                render: (email) => (
                  <>
                    <button type="button" className="link intake-email-open" onClick={() => setViewing(email)}>
                      {email.subject || 'No subject'}
                    </button>
                    {email.isIntake && (
                      <>
                        {' '}
                        <Badge tone="accent">Started the case</Badge>
                      </>
                    )}
                  </>
                ),
              },
              {
                key: 'from',
                header: 'From',
                render: (email) => (
                  <>
                    {email.senderName || email.senderEmail || <span className="muted">Not known</span>}
                    {email.senderName && email.senderEmail && <div className="muted intake-email-address">{email.senderEmail}</div>}
                  </>
                ),
              },
              {
                key: 'sent',
                className: 'col-fit',
                header: 'Sent',
                render: (email) => (email.sentAt ? formatDateTime(email.sentAt) : <span className="muted">Not known</span>),
              },
              { key: 'file', header: 'File', className: 'file-name', render: (email) => email.fileName },
            ]}
          />
          <ShowMore shown={Math.min(emailsShown.limit, emails.length)} total={emails.length} noun="emails" onMore={emailsShown.more} />
        </>
      )}
      {emails !== null && emails.length > 0 && <p className="hint">Select a subject to read the email.</p>}

      <EmailViewer email={viewing} folder={record.folderPath} opener={opener} onClose={() => setViewing(null)} />
      {opener.view}
    </>
  );
}
