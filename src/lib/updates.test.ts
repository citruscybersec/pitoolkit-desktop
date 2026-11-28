// The updates layer outside the app: how the updater's errors are sorted,
// and that a failed check is logged once, scrubbed. (Inside the app the calls
// go to the Tauri updater plugin, which cannot run here.)

import { beforeEach, describe, expect, it } from 'vitest';

import { clearSessionLogForTests, sessionLogLines } from './log';
import { checkForUpdate, classifyUpdateError, RELEASES_PAGE, UpdateError, UPDATE_KEY_IN_PLACE, updateSimulation } from './updates';

beforeEach(() => clearSessionLogForTests());

describe('sorting the updater’s errors', () => {
  // Messages as tauri-plugin-updater 2.14 words them (its `Error`, and reqwest's).
  it.each([
    ['Could not fetch a valid release JSON from the remote', 'check', 'not-published'],
    ['error sending request for url (https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/latest.json)', 'check', 'offline'],
    ['operation timed out', 'check', 'offline'],
    ['error decoding response body', 'download', 'offline'],
    ['the platform `windows-x86_64` was not found in the response `platforms` object', 'check', 'unreadable'],
    ['missing field `version` at line 1 column 2', 'check', 'unreadable'],
    ['unexpected character \'x\' while parsing major version number', 'check', 'unreadable'],
    ['signature verification failed', 'download', 'signature'],
    ['Invalid symbol 45, offset 11.', 'download', 'signature'],
    ['the signature was made for version 0.3.0 but the update announces 0.4.0 (signed version mismatch)', 'download', 'signature'],
    ['Failed to install package', 'install', 'install'],
    ['The operation was canceled by the user. (os error 1223)', 'install', 'install'],
    ['something nobody expected', 'check', 'other'],
  ] as const)('%s', (message, during, problem) => {
    expect(classifyUpdateError(message, during)).toBe(problem);
  });

  it('keeps the kind of an error that already has one', () => {
    expect(classifyUpdateError(new UpdateError('no-key', 'Could not fetch a valid release JSON'), 'download')).toBe('no-key');
  });
});

describe('outside the app', () => {
  it('has no updater, and logs one scrubbed line when asked', async () => {
    expect(updateSimulation()).toBeNull();
    await expect(checkForUpdate()).rejects.toMatchObject({ name: 'UpdateError', problem: 'other' });
    const lines = sessionLogLines().filter((line) => line.includes('Update check'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/WARN.*Update check failed.*problem=other/);
  });

  it('gives the releases page of the public repository, for updating by hand', () => {
    expect(RELEASES_PAGE).toBe('https://github.com/citruscybersec/pitoolkit-desktop/releases/latest');
  });

  it('knows this build has the owner’s real key, so an update it finds can be installed', () => {
    expect(UPDATE_KEY_IN_PLACE).toBe(true);
  });
});
