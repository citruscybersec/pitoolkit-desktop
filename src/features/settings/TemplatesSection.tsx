import { useCallback, useEffect, useState } from 'react';

import { errorMessage } from '../../lib/errors';
import { pickFolder } from '../../lib/files';
import { appFolderRefusal } from '../../lib/folders';
import { Button, Callout, Card, More } from '../../ui';
import {
  TEMPLATE_FILES,
  TEMPLATE_IDS,
  TEMPLATE_LABELS,
  chooseTemplates,
  copyBuiltInTemplates,
  getTemplatesFolder,
  setTemplatesFolder,
  type TemplateChoice,
} from '../documents';

type Choices = Awaited<ReturnType<typeof chooseTemplates>>;

/** Settings › Document templates: the folder of the PI's own Word templates. */
export function TemplatesSection() {
  const [folder, setFolder] = useState<string | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);

  const load = useCallback(async () => {
    try {
      setFolder(await getTemplatesFolder());
      setChoices(await chooseTemplates());
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function chooseFolder() {
    setProblem(null);
    setMessage(null);
    setSaving(true);
    try {
      const chosen = await pickFolder('Choose the folder for your Word templates', folder || undefined);
      if (chosen === null) return;
      const refused = await appFolderRefusal(chosen);
      if (refused) {
        setProblem(`That folder was not chosen. ${refused}`);
        return;
      }
      await setTemplatesFolder(chosen);
      await load();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function stopUsing() {
    setProblem(null);
    setMessage(null);
    setSaving(true);
    try {
      await setTemplatesFolder('');
      setMessage('The built-in templates are used again. The files in your templates folder were left as they are.');
      await load();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function copyTemplates() {
    if (!folder) return;
    setProblem(null);
    setMessage(null);
    setCopying(true);
    try {
      const report = await copyBuiltInTemplates(folder);
      const parts: string[] = [];
      if (report.copied.length > 0) parts.push(`Copied ${report.copied.join(', ')}. Open them in Word to change them.`);
      if (report.skipped.length > 0) {
        parts.push(`${report.skipped.join(', ')} ${report.skipped.length === 1 ? 'was' : 'were'} already there and left exactly as ${report.skipped.length === 1 ? 'it was' : 'they were'}.`);
      }
      setMessage(parts.join(' '));
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      setCopying(false);
      await load();
    }
  }

  const describe = (choice: TemplateChoice) =>
    choice.source === 'own' ? (
      <>
        your template <span className="path">{choice.path}</span>
      </>
    ) : (
      <span className="muted">the built-in template</span>
    );
  const unreachable = choices !== null && TEMPLATE_IDS.some((id) => choices[id].problem);

  return (
    <section aria-labelledby="settings-templates-heading" className="settings-section">
      <h2 id="settings-templates-heading">Document templates</h2>
      <Card className="settings-backup">
        <p>
          Invoices, proofs of service and reports are made from Word templates. To use your own, choose a folder.
          <More label="More about templates">
            Put Word files in it named {TEMPLATE_IDS.map((id) => TEMPLATE_FILES[id]).join(', ')}. Copying the built-in
            templates there is the easiest start: change them in Word, and keep each tag in braces, such as{' '}
            {'{invoice_number}'}, where its value should go.
          </More>
        </p>

        {loadError !== null && (
          <Callout tone="warning" action={<Button onClick={() => void load()}>Try again</Button>}>
            <p>Your template settings could not be loaded. {loadError}</p>
          </Callout>
        )}

        {folder !== null && (
          <div className="settings-folder">
            <div>
              <span className="caps">Templates folder</span>
              <p className={folder ? 'path' : 'muted'}>{folder || 'Not set: the built-in templates are used'}</p>
            </div>
            <div className="actions">
              <Button onClick={() => void chooseFolder()} busy={saving} busyLabel="Saving…">
                {folder ? 'Change folder…' : 'Choose folder…'}
              </Button>
              {folder && (
                <Button variant="ghost" onClick={() => void stopUsing()} disabled={saving}>
                  Use the built-in templates
                </Button>
              )}
            </div>
          </div>
        )}

        {unreachable && (
          <Callout tone="warning">
            <p>
              The templates folder cannot be reached, so the built-in templates are used for now.
              <More>If it is on a network drive, check that the drive is connected.</More>
            </p>
          </Callout>
        )}

        {choices !== null && folder && (
          <div>
            <span className="caps">In use</span>
            <ul className="settings-template-list">
              {TEMPLATE_IDS.map((id) => (
                <li key={id}>
                  {TEMPLATE_LABELS[id]}: {describe(choices[id])}
                </li>
              ))}
            </ul>
          </div>
        )}

        {problem !== null && (
          <Callout tone="warning">
            <p>{problem}</p>
          </Callout>
        )}
        {message !== null && (
          <Callout>
            <p>{message}</p>
          </Callout>
        )}

        {folder && (
          <div className="actions">
            <Button onClick={() => void copyTemplates()} busy={copying} busyLabel="Copying…" disabled={unreachable}>
              Copy the built-in templates into this folder
            </Button>
          </div>
        )}
        <p className="hint">
          Copying never replaces a file already in the folder.
          <More label="More about tags">
            The built-in templates hold every tag each document can use; a tag the app does not know is left blank.
          </More>
        </p>
      </Card>
    </section>
  );
}
