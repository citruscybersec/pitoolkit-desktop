// The dialog that shows one saved email: who sent it, when, its attachments
// and its text. Plain text only: the email's HTML is never shown.

import { useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import type { CaseFileOpener } from '../../shared/CaseFileOpener';
import { Button, Callout, Dialog } from '../../ui';
import type { CaseEmail } from './repo';
import { readSavedEmail, type EmailView } from './view';

type State = { state: 'reading' } | { state: 'ready'; email: EmailView } | { state: 'error'; message: string };

interface Props {
  /** The email to show, or `null` when the dialog is closed. */
  email: CaseEmail | null;
  folder: string;
  opener: CaseFileOpener;
  onClose: () => void;
}

export function EmailViewer({ email, folder, opener, onClose }: Props) {
  const [view, setView] = useState<State>({ state: 'reading' });

  useEffect(() => {
    if (email === null) return;
    let current = true;
    setView({ state: 'reading' });
    readSavedEmail(folder, email.fileName).then(
      (read) => current && setView({ state: 'ready', email: read }),
      (error: unknown) => current && setView({ state: 'error', message: errorMessage(error) }),
    );
    return () => {
      current = false;
    };
  }, [email, folder]);

  // What the list recorded is shown while the file is read, and if it cannot be.
  const shown = view.state === 'ready' ? view.email : null;
  const subject = shown?.subject ?? email?.subject ?? '';
  const senderName = shown?.senderName ?? email?.senderName ?? '';
  const senderEmail = shown?.senderEmail ?? email?.senderEmail ?? '';
  const sentAt = shown ? shown.sentAt : (email?.sentAt ?? null);

  return (
    <Dialog
      open={email !== null}
      onClose={onClose}
      size="large"
      title={subject || 'No subject'}
      footer={
        email && (
          <>
            <Button onClick={() => void opener.openCaseFile(folder, email.fileName)}>Open in your email program</Button>
            <Button onClick={() => void opener.openFolderAt(folder)}>Open folder</Button>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </>
        )
      }
    >
      {email && (
        <dl className="intake-details intake-viewer-details">
          <div>
            <dt className="caps">From</dt>
            <dd>
              {senderName || senderEmail || <span className="muted">Not known</span>}
              {senderName && senderEmail && <div className="muted intake-email-address">{senderEmail}</div>}
            </dd>
          </div>
          <div>
            <dt className="caps">Sent</dt>
            <dd>{sentAt ? formatDateTime(sentAt) : <span className="muted">Not known</span>}</dd>
          </div>
          <div>
            <dt className="caps">File</dt>
            <dd className="file-name">{email.fileName}</dd>
          </div>
        </dl>
      )}

      {view.state === 'reading' && <p className="muted">Reading the email…</p>}
      {view.state === 'error' && (
        <Callout tone="warning">
          <p>{view.message}</p>
        </Callout>
      )}
      {shown && (
        <>
          <div>
            <h3 className="intake-subheading">Attachments</h3>
            {shown.attachments.length === 0 ? (
              <p className="muted">None.</p>
            ) : (
              <ul className="intake-attachments">
                {shown.attachments.map((attachment, index) => (
                  <li key={`${attachment.name}-${index}`}>
                    <span className="file-name">{attachment.name}</span>
                    {attachment.note && <span className="muted"> ({attachment.note})</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="intake-subheading">Message</h3>
            {shown.bodyText.trim() === '' ? (
              <p className="muted">The email has no text.</p>
            ) : (
              <div className="intake-viewer-body" tabIndex={0} aria-label="Message text">
                {shown.bodyText}
              </div>
            )}
            {shown.bodyCut && (
              <p className="hint">This is the start of a long message. Open it in your email program to read all of it.</p>
            )}
          </div>
        </>
      )}
    </Dialog>
  );
}
