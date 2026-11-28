// The proof of service checklist on the job screen: what is still needed,
// each with a link or button to where it is filled in.

import { Link } from '../../app/router';
import { Callout, Card } from '../../ui';
import type { ChecklistAction, ChecklistItem } from './checklist';

interface Props {
  items: readonly ChecklistItem[];
  /** `open`: a job not yet served, where nothing is wrong. `closed`: a job served or closed, where each item is truly missing. */
  mode: 'open' | 'closed';
  /** How many facts the items cover, as counted in the summary's text. */
  factCount: number;
  onEditJob: () => void;
  onRecordService: () => void;
  onEditAttempt: (attemptNumber: number) => void;
}

export function ProofChecklist({ items, mode, factCount, onEditJob, onRecordService, onEditAttempt }: Props) {
  const action = (todo: ChecklistAction) => {
    switch (todo.kind) {
      case 'link':
        return (
          <Link to={todo.to} className="link">
            {todo.label}
          </Link>
        );
      case 'editJob':
        return (
          <button type="button" className="link" onClick={onEditJob}>
            {todo.label}
          </button>
        );
      case 'recordService':
        return (
          <button type="button" className="link" onClick={onRecordService}>
            {todo.label}
          </button>
        );
      case 'editAttempt':
        return (
          <button type="button" className="link" onClick={() => onEditAttempt(todo.attemptNumber)}>
            {todo.label}
          </button>
        );
    }
  };

  const list = (
    <ul className="service-checklist">
      {items.map((item) => (
        <li key={item.key}>
          <span>{item.text}</span>
          {item.action && <span className="service-checklist-action">{action(item.action)}</span>}
        </li>
      ))}
    </ul>
  );

  if (mode === 'open') {
    return (
      <Card className="service-needed">
        <h2>Still needed for the proof of service</h2>
        {items.length === 0 ? (
          <p className="muted service-flush">Everything a proof of service needs is recorded.</p>
        ) : (
          <>
            <p className="hint service-flush">
              Nothing is wrong with this job. These are the facts a proof of service will need; fill each one in when you
              have it.
            </p>
            {list}
          </>
        )}
      </Card>
    );
  }

  if (items.length === 0) return null;
  return (
    <Callout tone="warning">
      <div className="callout-body">
        <p>
          <strong>{factCount === 1 ? 'One fact is missing' : `${factCount} facts are missing`} from the record.</strong>{' '}
          Fill {factCount === 1 ? 'it' : 'them'} in before you use the summary.
        </p>
        {list}
      </div>
    </Callout>
  );
}
