import { describe, expect, it } from 'vitest';

import type { DatabaseStatus, RestoreOutcome, StartupReport, UnfinishedRestore } from '../../lib/files';
import { startupStep, versionInWords } from './startup';

const folder = 'C:\\Users\\pi\\AppData\\Roaming\\com.pitoolkit.desktop';
const report = (
  status: DatabaseStatus,
  restore: RestoreOutcome | null = null,
  restorePending = false,
  unfinished: UnfinishedRestore | null = null,
): StartupReport => ({
  status,
  restore,
  restorePending,
  unfinished,
  folder,
});
const applied: RestoreOutcome = { outcome: 'applied', backup: 'Z:\\Backups\\b.db', keptAs: 'pitoolkit-before-restore-20261127-140507.db', folder };
const failed: RestoreOutcome = { outcome: 'failed', backup: 'Z:\\Backups\\b.db', message: 'Nothing was changed.', folder };

describe('the start-up decision', () => {
  it('carries on for a new install and for a database already at this version', () => {
    expect(startupStep(report({ state: 'fresh' }), false)).toEqual({ kind: 'carry-on' });
    expect(startupStep(report({ state: 'current', version: 10 }), false)).toEqual({ kind: 'carry-on' });
  });

  it('stops for a database from a newer version, or one changed by another build', () => {
    expect(startupStep(report({ state: 'newer', version: 11, appVersion: 10 }), false)).toEqual({
      kind: 'newer',
      version: 11,
      appVersion: 10,
    });
    expect(startupStep(report({ state: 'changed', version: 5 }), false)).toEqual({ kind: 'changed', version: 5 });
    expect(startupStep(report({ state: 'unreadable', message: 'damaged' }), false)).toEqual({
      kind: 'unreadable',
      message: 'damaged',
    });
  });

  it('asks before bringing an older database up to date', () => {
    expect(startupStep(report({ state: 'older', version: 2, appVersion: 10 }), false)).toEqual({
      kind: 'older',
      version: 2,
      appVersion: 10,
      ask: true,
    });
  });

  it('shows a restore first, then the database checks', () => {
    const r = report({ state: 'current', version: 10 }, applied);
    expect(startupStep(r, false)).toEqual({ kind: 'restored', outcome: applied, willUpdate: false });
    expect(startupStep(r, true)).toEqual({ kind: 'carry-on' });
  });

  it('does not ask again to back up an older backup that was just restored', () => {
    const r = report({ state: 'older', version: 2, appVersion: 10 }, applied);
    expect(startupStep(r, false)).toEqual({ kind: 'restored', outcome: applied, willUpdate: true });
    expect(startupStep(r, true)).toEqual({ kind: 'older', version: 2, appVersion: 10, ask: false });
  });

  it('reports a failed restore, then checks the database that was left in place', () => {
    const r = report({ state: 'newer', version: 11, appVersion: 10 }, failed, true);
    expect(startupStep(r, false)).toEqual({ kind: 'restore-failed', outcome: failed, pending: true });
    expect(startupStep(r, true)).toEqual({ kind: 'newer', version: 11, appVersion: 10 });
    // A failure never skips the "older" question: the backup was not put in place.
    expect(startupStep(report({ state: 'older', version: 2, appVersion: 10 }, failed), true)).toMatchObject({ ask: true });
  });
});

describe('a restore that stopped part-way', () => {
  const kept = 'pitoolkit-before-restore-20261127-140507.db';
  const stuck: RestoreOutcome = { outcome: 'failed', backup: 'Z:\\Backups\\b.db', message: 'Nothing has been deleted.', folder };

  it('never carries on, even once the restore message has been read, while the records are not in place', () => {
    // pitoolkit.db was moved aside, so the database looks like a new install.
    const r = report({ state: 'fresh' }, stuck, true, { kept, canFinish: true });
    for (const seen of [false, true]) {
      expect(startupStep(r, seen)).toEqual({
        kind: 'unfinished',
        unfinished: { kept, canFinish: true },
        failure: 'Nothing has been deleted.',
      });
    }
  });

  it('offers only what can be done: finishing, putting back, or both', () => {
    expect(startupStep(report({ state: 'fresh' }, null, false, { kept, canFinish: false }), true)).toEqual({
      kind: 'unfinished',
      unfinished: { kept, canFinish: false },
      failure: null,
    });
    expect(startupStep(report({ state: 'fresh' }, null, true, { kept: null, canFinish: true }), true)).toMatchObject({
      kind: 'unfinished',
      unfinished: { kept: null, canFinish: true },
    });
  });

  it('carries on as usual once finishing or putting back has put records in place', () => {
    const finished = report({ state: 'current', version: 10 }, applied);
    expect(startupStep(finished, false)).toEqual({ kind: 'restored', outcome: applied, willUpdate: false });
    expect(startupStep(finished, true)).toEqual({ kind: 'carry-on' });
    expect(startupStep(report({ state: 'current', version: 10 }), false)).toEqual({ kind: 'carry-on' });
  });
});

describe('versionInWords', () => {
  it('says plainly how the backup compares with this version', () => {
    expect(versionInWords(10, 10)).toBe('Made by this version of PIToolkit.');
    expect(versionInWords(2, 10)).toMatch(/older version.*brought up to date/);
    expect(versionInWords(11, 10)).toMatch(/newer/);
  });
});
