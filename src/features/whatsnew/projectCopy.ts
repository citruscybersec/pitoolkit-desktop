// Test helper: a throwaway copy of the files that hold the version, so the
// scripts can be tried without touching the real ones.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The real project folder. */
export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

export const COPIED_FILES = [
  'package.json',
  'package-lock.json',
  'src-tauri/tauri.conf.json',
  'src-tauri/Cargo.toml',
  'src-tauri/Cargo.lock',
  'CHANGELOG.md',
];

const made: string[] = [];

/** Copies the version files and the changelog to a new temporary folder and returns it. */
export function copyProject(): string {
  const folder = mkdtempSync(join(tmpdir(), 'pitoolkit-release-test-'));
  made.push(folder);
  for (const file of COPIED_FILES) {
    mkdirSync(dirname(join(folder, file)), { recursive: true });
    copyFileSync(join(PROJECT_ROOT, file), join(folder, file));
  }
  return folder;
}

/** Removes every folder `copyProject` made. */
export function removeCopies(): void {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
}

/** Runs a script with node and reports how it ended, without throwing. */
export function runScript(script: string, args: string[], env: Record<string, string> = {}) {
  const result = spawnSync('node', [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}
