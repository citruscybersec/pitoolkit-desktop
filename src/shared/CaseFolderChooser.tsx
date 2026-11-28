// Choosing a case's folder: create a new one named after the case, or link a
// folder that already exists. Used by the new-case form and email intake.

import { useEffect, useId, useRef, useState } from 'react';

import { errorMessage } from '../lib/errors';
import { createCaseFolder, folderExists, pickFolder } from '../lib/files';
import { appFolderRefusal } from '../lib/folders';
import { DEFAULT_PARENT_FOLDER, getSetting, setSetting } from '../lib/settings';
import { caseFolderRefusal } from './cases';
import { Button } from '../ui';

export interface CaseFolderChoice {
  mode: 'create' | 'link';
  /** Where a new folder is created (mode `create`). */
  parentFolder: string;
  /** The folder to link (mode `link`). */
  existingFolder: string;
}

export const initialCaseFolderChoice: CaseFolderChoice = { mode: 'create', parentFolder: '', existingFolder: '' };

/** What is missing from the choice, in plain words, or `null` if it is complete. */
export function caseFolderProblem(choice: CaseFolderChoice): string | null {
  if (choice.mode === 'create' && choice.parentFolder === '') return 'Choose where the new case folder should be created.';
  if (choice.mode === 'link' && choice.existingFolder === '') return 'Choose the existing folder to link to this case.';
  return null;
}

/**
 * Turns the choice into a folder path: creates the new folder (named after
 * `caseTitle`) or checks the linked one can be reached. Remembers the
 * location used, for next time. Throws a plain message on failure.
 */
export async function resolveCaseFolder(
  choice: CaseFolderChoice,
  caseTitle: string,
): Promise<{ folderPath: string; created: boolean }> {
  const problem = caseFolderProblem(choice);
  if (problem) throw new Error(problem);
  if (choice.mode === 'create') {
    // The remembered location may be from before such folders were refused.
    const refused = await appFolderRefusal(choice.parentFolder);
    if (refused) throw new Error(`No case folder was created. ${refused}`);
    const folderPath = await createCaseFolder(choice.parentFolder, caseTitle);
    // Remembering the location is a convenience; failing to must not lose the case.
    await setSetting(DEFAULT_PARENT_FOLDER, choice.parentFolder).catch((error: unknown) => {
      console.error('Could not remember the case folder location:', error);
    });
    return { folderPath, created: true };
  }
  if (!(await folderExists(choice.existingFolder))) {
    throw new Error(
      `The folder "${choice.existingFolder}" cannot be reached. If it is on a network drive, check that the drive is connected.`,
    );
  }
  // A folder belongs to one case, however the case is made.
  const refusal = await caseFolderRefusal(choice.existingFolder, {
    newCaseLocation: await getSetting(DEFAULT_PARENT_FOLDER).catch(() => null),
  });
  if (refusal) throw new Error(refusal);
  return { folderPath: choice.existingFolder, created: false };
}

export interface CaseFolderChooserProps {
  value: CaseFolderChoice;
  onChange: (choice: CaseFolderChoice) => void;
  disabled?: boolean;
  /** Defaults to "Case folder". */
  legend?: string;
}

/**
 * The "Create a new folder / Link an existing folder" control. Starts from
 * the location used last time. Nothing is created until `resolveCaseFolder`.
 */
export function CaseFolderChooser({ value, onChange, disabled = false, legend = 'Case folder' }: CaseFolderChooserProps) {
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };
  const name = `case-folder-${useId()}`;
  const shown = value.mode === 'create' ? value.parentFolder : value.existingFolder;
  /** Why the folder shown cannot be used, said under it at once rather than when the form is sent. */
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRefusal(null);
    void appFolderRefusal(shown).then((refused) => {
      if (!cancelled) setRefusal(refused);
    });
    return () => {
      cancelled = true;
    };
  }, [shown]);

  // Start from the folder used last time, so the PI picks it once.
  useEffect(() => {
    let cancelled = false;
    getSetting(DEFAULT_PARENT_FOLDER)
      .then((saved) => {
        const current = latest.current;
        if (!cancelled && saved && current.value.parentFolder === '') {
          current.onChange({ ...current.value, parentFolder: saved });
        }
      })
      .catch(() => {
        // Not having a remembered folder is fine; the PI can choose one.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function choose(mode: CaseFolderChoice['mode']) {
    setError(null);
    try {
      if (mode === 'create') {
        const chosen = await pickFolder('Choose where case folders are kept', value.parentFolder || undefined);
        if (chosen) latest.current.onChange({ ...latest.current.value, parentFolder: chosen });
      } else {
        const chosen = await pickFolder(
          'Choose the existing case folder',
          value.existingFolder || value.parentFolder || undefined,
        );
        if (chosen) latest.current.onChange({ ...latest.current.value, existingFolder: chosen });
      }
    } catch (caught) {
      setError(`The folder picker could not be opened. ${errorMessage(caught)}`);
    }
  }

  return (
    <fieldset className="field" disabled={disabled}>
      <legend>{legend}</legend>

      <label className="choice">
        <input type="radio" name={name} checked={value.mode === 'create'} onChange={() => onChange({ ...value, mode: 'create' })} />
        <span>Create a new folder</span>
      </label>
      {value.mode === 'create' && (
        <div className="choice-detail">
          <div className="path-row">
            <span className={value.parentFolder ? 'path' : 'path path-empty'}>{value.parentFolder || 'No location chosen'}</span>
            <Button onClick={() => void choose('create')}>Choose location…</Button>
          </div>
          {refusal !== null && (
            <p className="callout callout-warning" role="alert">
              {refusal}
            </p>
          )}
          <p className="hint">
            A folder named after the case title is created inside this location. This can be a folder on the network drive.
          </p>
        </div>
      )}

      <label className="choice">
        <input type="radio" name={name} checked={value.mode === 'link'} onChange={() => onChange({ ...value, mode: 'link' })} />
        <span>Link an existing folder</span>
      </label>
      {value.mode === 'link' && (
        <div className="choice-detail">
          <div className="path-row">
            <span className={value.existingFolder ? 'path' : 'path path-empty'}>{value.existingFolder || 'No folder chosen'}</span>
            <Button onClick={() => void choose('link')}>Choose folder…</Button>
          </div>
          {refusal !== null && (
            <p className="callout callout-warning" role="alert">
              {refusal}
            </p>
          )}
          <p className="hint">Nothing in the folder is moved or changed.</p>
        </div>
      )}

      {error !== null && (
        <p className="callout callout-warning" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
