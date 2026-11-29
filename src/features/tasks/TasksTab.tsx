import { useCallback, useEffect, useState, type FormEvent } from 'react';

import { errorMessage } from '../../lib/errors';
import { formatDate, formatDateTime, todayIso } from '../../lib/format';
import type { CaseRecord } from '../../shared/cases';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  ConfirmDialog,
  DateInput,
  Dialog,
  EmptyState,
  Field,
  ShowMore,
  TextArea,
  TextInput,
  useShowMore,
} from '../../ui';
import { createTask, deleteTask, listTasks, MAX_NOTES_LENGTH, MAX_TITLE_LENGTH, setTaskDone, updateTask, type Task } from './repo';
import { isOverdue } from './taskRules';

/** The case's task list: add, edit, tick off, delete. */
export function TasksTab({ record }: { record: CaseRecord }) {
  const caseId = record.id;
  const openShown = useShowMore(caseId);
  const doneShown = useShowMore(caseId);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // `null`: dialog closed. `'new'`: adding. A task: editing it.
  const [editing, setEditing] = useState<Task | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Task | null>(null);
  const [working, setWorking] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      setTasks(await listTasks(caseId));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [caseId]);

  useEffect(() => {
    setTasks(null);
    void load();
  }, [load]);

  async function toggle(task: Task, done: boolean) {
    if (working !== null) return;
    setWorking(task.id);
    setActionError(null);
    try {
      await setTaskDone(task.id, done);
    } catch (error) {
      setActionError(`The task could not be updated. ${errorMessage(error)}`);
    } finally {
      setWorking(null);
      await load();
    }
  }

  const today = todayIso();
  const open = (tasks ?? []).filter((task) => task.doneAt === null);
  const done = (tasks ?? []).filter((task) => task.doneAt !== null);

  function renderTask(task: Task) {
    const overdue = isOverdue(task, today);
    return (
      <li key={task.id} className={`tasks-item${task.doneAt !== null ? ' tasks-done' : ''}`}>
        <div className="tasks-main">
          <span className="tasks-title">
            <Checkbox label={task.title} checked={task.doneAt !== null} onChange={(checked) => void toggle(task, checked)} disabled={working !== null} />
          </span>
          {(task.dueDate !== null || task.doneAt !== null) && (
            <div className="tasks-meta">
              {task.doneAt !== null ? (
                <span className="muted">Done {formatDateTime(task.doneAt)}</span>
              ) : (
                <>
                  <span className="muted">Due {formatDate(task.dueDate)}</span>
                  {overdue && <Badge tone="danger">Overdue</Badge>}
                </>
              )}
            </div>
          )}
          {task.notes !== '' && <p className="tasks-notes">{task.notes}</p>}
        </div>
        <div className="tasks-buttons">
          <Button variant="ghost" onClick={() => setEditing(task)} aria-label={`Edit task: ${task.title}`}>
            Edit
          </Button>
          <Button variant="ghost" onClick={() => setDeleting(task)} aria-label={`Delete task: ${task.title}`}>
            Delete
          </Button>
        </div>
      </li>
    );
  }

  return (
    <>
      <div className="section-header tasks-header">
        <h2>Tasks</h2>
        <Button variant="primary" onClick={() => setEditing('new')}>
          Add task
        </Button>
      </div>

      {loadError !== null && (
        <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
          <p>The task list could not be loaded. {loadError}</p>
        </Callout>
      )}
      {actionError !== null && (
        <Callout tone="warning">
          <p>{actionError}</p>
        </Callout>
      )}

      {tasks === null && loadError === null && <p className="muted">Loading tasks…</p>}

      {tasks !== null && tasks.length === 0 && (
        <EmptyState title="No tasks yet" action={<Button variant="primary" onClick={() => setEditing('new')}>Add task</Button>}>
          Tasks are the things to do on this case, such as calling a witness or filing a form. Add the first one to keep track of it.
        </EmptyState>
      )}

      {open.length > 0 && (
        <>
          <Card padded={false}>
            <ul className="tasks-list" aria-label="Open tasks">
              {open.slice(0, openShown.limit).map(renderTask)}
            </ul>
          </Card>
          <ShowMore shown={Math.min(openShown.limit, open.length)} total={open.length} noun="open tasks" onMore={openShown.more} />
        </>
      )}
      {done.length > 0 && (
        <>
          <h3 className="tasks-heading">Done</h3>
          <Card padded={false}>
            <ul className="tasks-list" aria-label="Done tasks">
              {done.slice(0, doneShown.limit).map(renderTask)}
            </ul>
          </Card>
          <ShowMore shown={Math.min(doneShown.limit, done.length)} total={done.length} noun="done tasks" onMore={doneShown.more} />
        </>
      )}

      <TaskDialog
        key={editing === null ? 'closed' : editing === 'new' ? 'new' : editing.id}
        open={editing !== null}
        task={editing === 'new' ? null : editing}
        caseId={caseId}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          setActionError(null);
          void load();
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        title="Delete this task?"
        confirmLabel="Delete task"
        destructive
        onConfirm={async () => {
          if (deleting) await deleteTask(deleting.id);
          await load();
        }}
        onClose={() => setDeleting(null)}
      >
        {deleting ? `“${deleting.title}” is removed from this case. This cannot be undone.` : ''}
      </ConfirmDialog>
    </>
  );
}

function TaskDialog({
  open,
  task,
  caseId,
  onClose,
  onSaved,
}: {
  open: boolean;
  task: Task | null;
  caseId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (title.trim() === '') {
      setError('Enter a title for the task.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const input = { title, notes, dueDate: dueDate === '' ? null : dueDate };
      if (task) await updateTask(task.id, input);
      else await createTask(caseId, input);
      onSaved();
    } catch (caught) {
      setError(`The task was not saved. ${errorMessage(caught)}`);
      setSaving(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose()}
      title={task ? 'Edit task' : 'Add task'}
      footer={
        <>
          <Button variant="primary" type="submit" form="task-form" busy={saving} busyLabel="Saving…">
            {task ? 'Save changes' : 'Add task'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="task-form" onSubmit={(event) => void save(event)} noValidate>
        <Field label="Task" required>
          <TextInput value={title} onChange={setTitle} maxLength={MAX_TITLE_LENGTH} disabled={saving} />
        </Field>
        <Field label="Due date" hint="Leave empty if there is no deadline.">
          <DateInput value={dueDate} onChange={setDueDate} disabled={saving} />
        </Field>
        <Field label="Notes">
          <TextArea value={notes} onChange={setNotes} rows={4} maxLength={MAX_NOTES_LENGTH} disabled={saving} />
        </Field>
        {error !== null && (
          <p className="callout callout-warning" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
