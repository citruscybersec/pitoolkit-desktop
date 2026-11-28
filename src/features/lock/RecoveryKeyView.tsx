// The recovery key on screen, with Print, and the sheet that is printed.
//
// The sheet is always in the page while the key is shown, but only in print:
// the print style hides everything else (see lock.css). It holds the title,
// the date, the key ID, the 16 groups and two lines on what it is for.

import { createPortal } from 'react-dom';

import { formatDate } from '../../lib/format';
import type { RecoveryKey } from '../../lib/lock';
import { Button, More } from '../../ui';
import { rowsOf } from './recoveryKey';
import { WORDS } from './words';

export function RecoveryKeyView({ recoveryKey }: { recoveryKey: RecoveryKey }) {
  const rows = rowsOf(recoveryKey.groups);
  return (
    <div className="lock-key">
      <div className="lock-key-box" aria-label="Recovery key" role="group">
        <ol className="lock-key-groups">
          {recoveryKey.groups.map((group, i) => (
            <li key={i}>{group}</li>
          ))}
        </ol>
        <p className="lock-key-facts">
          Key ID <span className="lock-mono">{recoveryKey.keyId}</span> · made {formatDate(recoveryKey.date)}
        </p>
      </div>
      <div className="actions">
        <Button onClick={() => window.print()}>Print…</Button>
        <p className="hint">
          {WORDS.key.noPrinter}
          <More label="More about keeping the key">{WORDS.key.noPrinterMore}</More>
        </p>
      </div>
      {typeof document !== 'undefined' &&
        createPortal(
          <div className="lock-print-sheet" aria-hidden="true">
            <h1>{WORDS.sheet.title}</h1>
            <p>
              Made {formatDate(recoveryKey.date)} · Key ID {recoveryKey.keyId}
            </p>
            <div className="lock-print-groups">
              {rows.map((row, i) => (
                <div key={i}>{row}</div>
              ))}
            </div>
            <p>{WORDS.sheet.line1}</p>
            <p>{WORDS.sheet.line2}</p>
          </div>,
          document.body,
        )}
    </div>
  );
}
