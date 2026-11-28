import { useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { folderExists, openFolder, pickFolder } from '../../lib/files';
import { caseFolderRefusal, updateCase } from '../../shared/cases';
import { Button, Card, Dialog } from '../../ui';

/** The case folder's path with "Open folder" and "Change folder…" buttons. */
export function CaseFolderCard({ caseId, folder }: { caseId: number; folder: string }) {
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);

  async function open() {
    setError(null);
    try {
      await openFolder(folder);
    } catch (caught) {
      setError(errorMessage(caught));
    }
  }

  return (
    <>
      <Card padded={false} className="cases-folder-card">
        <div>
          <div className="caps">Case folder</div>
          <div className="path">{folder}</div>
        </div>
        <div className="actions">
          <Button onClick={() => void open()}>Open folder</Button>
          <Button variant="ghost" onClick={() => setChanging(true)}>
            Change folder…
          </Button>
        </div>
      </Card>
      {error !== null && (
        <p className="callout callout-warning" role="alert">
          {error}
        </p>
      )}
      <ChangeFolderDialog caseId={caseId} folder={folder} open={changing} onClose={() => setChanging(false)} />
    </>
  );
}

/** Links the case to a different folder that already exists. Nothing is moved or copied. */
function ChangeFolderDialog(props: { caseId: number; folder: string; open: boolean; onClose: () => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const close = () => {
    if (saving) return;
    setChosen(null);
    setProblem(null);
    props.onClose();
  };

  async function choose() {
    setProblem(null);
    try {
      const picked = await pickFolder('Choose the folder for this case', chosen ?? undefined);
      if (picked === null) return;
      if (!(await folderExists(picked))) {
        setProblem(`The folder "${picked}" cannot be reached. If it is on a network drive, check that the drive is connected.`);
        return;
      }
      // Said at once, before "Use this folder".
      const refused = await caseFolderRefusal(picked, { exceptCaseId: props.caseId });
      if (refused) {
        setProblem(`That folder was not chosen. ${refused}`);
        return;
      }
      setChosen(picked);
    } catch (caught) {
      setProblem(`The folder picker could not be opened. ${errorMessage(caught)}`);
    }
  }

  async function save() {
    if (chosen === null) return;
    setProblem(null);
    setSaving(true);
    try {
      if (!(await folderExists(chosen))) {
        throw new Error(`The folder "${chosen}" cannot be reached any more. If it is on a network drive, check that the drive is connected.`);
      }
      const taken = await caseFolderRefusal(chosen, { exceptCaseId: props.caseId });
      if (taken) throw new Error(taken);
      // The case screen reloads when the case changes, so the new folder shows at once.
      await updateCase(props.caseId, { folderPath: chosen });
      setSaving(false);
      setChosen(null);
      props.onClose();
    } catch (caught) {
      setProblem(errorMessage(caught));
      setSaving(false);
    }
  }

  const unchanged = chosen !== null && chosen.toLowerCase().replace(/\//g, '\\') === props.folder.toLowerCase().replace(/\//g, '\\');

  return (
    <Dialog
      open={props.open}
      onClose={close}
      title="Change the case folder"
      footer={
        <>
          <Button variant="primary" onClick={() => void save()} disabled={chosen === null || unchanged} busy={saving} busyLabel="Saving…">
            Use this folder
          </Button>
          <Button variant="ghost" onClick={close} disabled={saving}>
            Cancel
          </Button>
        </>
      }
    >
      <p>
        Link this case to a different folder that already exists, for example after the folder was moved or the network
        drive was renamed. Nothing is moved, copied or deleted: the files stay where they are, and only the folder this case
        points to changes.
      </p>
      <div>
        <div className="caps">Now</div>
        <div className="path">{props.folder}</div>
      </div>
      <div>
        <div className="caps">New folder</div>
        <div className="path-row">
          <span className={chosen ? 'path' : 'path path-empty'}>{chosen ?? 'No folder chosen'}</span>
          <Button onClick={() => void choose()} disabled={saving}>
            Choose folder…
          </Button>
        </div>
      </div>
      {unchanged && <p className="hint">That is the folder this case already uses.</p>}
      {problem !== null && (
        <p className="callout callout-warning" role="alert">
          {problem}
        </p>
      )}
    </Dialog>
  );
}
