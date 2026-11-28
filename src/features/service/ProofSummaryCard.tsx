// The proof of service summary on the job screen: the text, what is
// missing, "Copy as text" and "Print".

import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Button, Callout, Card, More } from '../../ui';
import type { ProofSummary } from './summary';

const PRINTING_CLASS = 'service-printing-summary';

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to the older way, which some windows still allow.
    }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand('copy');
  area.remove();
  if (!copied) throw new Error('Copy was refused.');
}

export function ProofSummaryCard({
  summary,
  settingsError,
  missing,
  notesLeftOut = false,
}: {
  summary: ProofSummary;
  /** True when the PI chose to leave the notes on each attempt out, and there are notes to leave out. */
  notesLeftOut?: boolean;
  settingsError: string | null;
  /** What is missing, with where to fill it in, shown above the text. */
  missing?: ReactNode;
}) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const textRef = useRef<HTMLPreElement>(null);

  // A changed record makes an earlier "Copied" message out of date.
  useEffect(() => setCopyState('idle'), [summary.text]);

  useEffect(() => {
    const done = () => document.body.classList.remove(PRINTING_CLASS);
    window.addEventListener('afterprint', done);
    return () => {
      window.removeEventListener('afterprint', done);
      done();
    };
  }, []);

  async function copy() {
    try {
      await copyText(summary.text);
      setCopyState('copied');
    } catch (error) {
      console.error('The summary could not be copied.', error);
      setCopyState('failed');
      // Select the text so Ctrl+C works straight away.
      const node = textRef.current;
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
    }
  }

  function print() {
    document.body.classList.add(PRINTING_CLASS);
    window.print();
  }

  return (
    <Card className="service-proof">
      <div className="service-proof-header">
        <div>
          <h2>Proof of service summary</h2>
          <p className="hint service-flush">
            The recorded facts, for typing up a proof or affidavit of service. It is not a court form.
          </p>
          {notesLeftOut && (
            <p className="hint service-flush">
              The notes on each attempt are left out, as chosen under Word document below.
              <More>Tick “Include the notes on each attempt” there to show them.</More>
            </p>
          )}
        </div>
        <div className="actions service-no-print">
          <Button variant="primary" onClick={() => void copy()}>
            Copy as text
          </Button>
          <Button onClick={print}>Print</Button>
        </div>
      </div>
      <p className="service-copy-status service-no-print" role="status">
        {copyState === 'copied' && 'Copied. Paste it into your document.'}
        {copyState === 'failed' && (
          <span className="problem">The summary could not be copied. It is selected below: press Ctrl+C to copy it.</span>
        )}
      </p>
      {settingsError !== null && (
        <Callout tone="warning">
          <p>Your name and license number could not be read from Settings. {settingsError}</p>
        </Callout>
      )}
      {missing}
      <pre ref={textRef} className="service-proof-text" aria-label="Proof of service summary text">
        {summary.text}
      </pre>
    </Card>
  );
}
