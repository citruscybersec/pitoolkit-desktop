// What the release workflow publishes for in-app updates, and the checks it
// makes before building: latest.json, the placeholder key, the secrets, and
// the settings in tauri.conf.json, the capabilities and the workflows.

import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { releaseSigningProblems } from '../../../scripts/check-release-signing.mjs';
import { isPlaceholderKey, keyProblem, missingSecrets, PLACEHOLDER_PREFIX, readUpdaterConfig, UPDATE_ENDPOINT, updaterConfigProblems } from '../../../scripts/lib/updater.mjs';
import { buildUpdateManifest, PLATFORM, releaseFileUrl } from '../../../scripts/update-manifest.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const folders: string[] = [];
const tempFolder = () => {
  const folder = mkdtempSync(join(tmpdir(), 'pitoolkit-update-test-'));
  folders.push(folder);
  return folder;
};
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true, force: true });
});

const run = (script: string, args: string[], env: Record<string, string | undefined> = {}) => {
  const result = spawnSync('node', [join(ROOT, script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: '', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '', ...env },
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
};

/** A key in the shape `tauri signer generate` writes to the .pub file. */
function realLookingKey(): string {
  const key = Buffer.concat([Buffer.from('Ed'), randomBytes(40)]).toString('base64');
  return Buffer.from(`untrusted comment: minisign public key: 1234ABCD\n${key}\n`).toString('base64');
}

/** A copy of the project's tauri.conf.json with `pubkey` replaced. */
function rootWithKey(pubkey: string): string {
  const root = tempFolder();
  mkdirSync(join(root, 'src-tauri'));
  const config = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  config.plugins.updater.pubkey = pubkey;
  writeFileSync(join(root, 'src-tauri', 'tauri.conf.json'), JSON.stringify(config));
  return root;
}

const SIGNATURE = Buffer.from('untrusted comment: signature from tauri secret key\nRUQ...\ntrusted comment: timestamp:1\tfile:x\tversion:0.4.0\nabc\n').toString('base64');

describe('latest.json', () => {
  const parts = {
    version: '0.4.0',
    notes: '\n### New\n\n- Something.\n',
    pubDate: new Date('2026-12-03T15:04:05.678Z'),
    signature: `${SIGNATURE}\n`,
    url: 'https://github.com/citruscybersec/pitoolkit-desktop/releases/download/v0.4.0/PIToolkit_0.4.0_x64-setup.exe',
  };

  it('has what the updater needs, in its format', () => {
    expect(buildUpdateManifest(parts)).toEqual({
      version: '0.4.0',
      notes: '### New\n\n- Something.',
      pub_date: '2026-12-03T15:04:05Z',
      platforms: { 'windows-x86_64': { signature: SIGNATURE, url: parts.url } },
    });
    expect(PLATFORM).toBe('windows-x86_64');
  });

  it('refuses to make a broken file', () => {
    expect(() => buildUpdateManifest({ ...parts, version: '0.4' })).toThrow('"0.4" is not a version.');
    expect(() => buildUpdateManifest({ ...parts, notes: '  ' })).toThrow('no release notes');
    expect(() => buildUpdateManifest({ ...parts, signature: '' })).toThrow('signature');
    expect(() => buildUpdateManifest({ ...parts, signature: 'not base64!' })).toThrow('signature');
    expect(() => buildUpdateManifest({ ...parts, url: 'http://example.com/x.exe' })).toThrow('https://');
    expect(() => buildUpdateManifest({ ...parts, pubDate: new Date('nonsense') })).toThrow('not a date');
  });

  it('points at the setup file in the tag’s release', () => {
    expect(releaseFileUrl('citruscybersec/pitoolkit-desktop', 'v0.4.0-test.1', 'PIToolkit_0.4.0-test.1_x64-setup.exe')).toBe(
      'https://github.com/citruscybersec/pitoolkit-desktop/releases/download/v0.4.0-test.1/PIToolkit_0.4.0-test.1_x64-setup.exe',
    );
    expect(releaseFileUrl('a/b', 'v1.0.0', 'My App 1.exe')).toBe('https://github.com/a/b/releases/download/v1.0.0/My%20App%201.exe');
    expect(() => releaseFileUrl('not a repo', 'v1.0.0', 'x.exe')).toThrow('repository');
    expect(() => releaseFileUrl('a/b', '1.0.0', 'x.exe')).toThrow('tag');
  });

  it('is written by the script from the notes and the .sig beside the setup file', () => {
    const folder = tempFolder();
    const installer = join(folder, 'PIToolkit_0.4.0_x64-setup.exe');
    writeFileSync(installer, 'MZ');
    writeFileSync(`${installer}.sig`, SIGNATURE);
    writeFileSync(join(folder, 'notes.md'), '### New\n- Something.\n');
    const out = join(folder, 'latest.json');
    const args = ['--version', '0.4.0', '--notes', join(folder, 'notes.md'), '--installer', installer, '--repo', 'citruscybersec/pitoolkit-desktop', '--tag', 'v0.4.0', '--out', out];
    const result = run('scripts/update-manifest.mjs', args);
    expect(result.status).toBe(0);
    const written = JSON.parse(readFileSync(out, 'utf8'));
    expect(written.version).toBe('0.4.0');
    expect(written.platforms['windows-x86_64']).toEqual({
      signature: SIGNATURE,
      url: 'https://github.com/citruscybersec/pitoolkit-desktop/releases/download/v0.4.0/PIToolkit_0.4.0_x64-setup.exe',
    });
    expect(Number.isNaN(Date.parse(written.pub_date))).toBe(false);

    rmSync(`${installer}.sig`);
    const missing = run('scripts/update-manifest.mjs', args);
    expect(missing.status).toBe(1);
    expect(missing.out).toContain('There is no signature file beside the installer');
  });
});

describe('the updater key', () => {
  it('in this repository is the owner’s real public key, not the placeholder', () => {
    const updater = readUpdaterConfig(ROOT)!;
    expect(keyProblem(updater.pubkey)).toBeNull();
    expect(isPlaceholderKey(updater.pubkey)).toBe(false);
    // A private key must never be put here. A minisign secret key decodes to far more than 42 bytes.
    const lines = Buffer.from(String(updater.pubkey), 'base64').toString('utf8').split(/\r?\n/).filter((line) => line !== '');
    expect(lines[0]).toMatch(/^untrusted comment: minisign public key/);
    expect(Buffer.from(lines[1], 'base64')).toHaveLength(42);
  });

  it('tells a real-looking key from anything else', () => {
    expect(keyProblem(realLookingKey())).toBeNull();
    expect(keyProblem('')).toBe('there is no public key');
    expect(keyProblem(undefined)).toBe('there is no public key');
    expect(keyProblem(`${PLACEHOLDER_PREFIX}: put it here`)).toBe('the public key is still the placeholder');
    expect(keyProblem('C:\\keys\\pitoolkit.key.pub')).toMatch(/not the text of the .pub file/);
    expect(keyProblem(Buffer.from('hello\nworld').toString('base64'))).toMatch(/made by "tauri signer generate"/);
    expect(keyProblem(Buffer.from('untrusted comment: x\nRWQshort\n').toString('base64'))).toMatch(/does not hold a minisign key/);
  });
});

describe('the release workflow’s check before it builds', () => {
  it('fails while the placeholder is there, and names both secrets when they are missing', () => {
    const problems = releaseSigningProblems(rootWithKey(`${PLACEHOLDER_PREFIX}: put it here`), {});
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('the public key is still the placeholder');
    expect(problems[1]).toContain('TAURI_SIGNING_PRIVATE_KEY and TAURI_SIGNING_PRIVATE_KEY_PASSWORD are not set');

    // In this repository the key is in place, so only the secrets are missing here.
    expect(releaseSigningProblems(ROOT, {})).toEqual([expect.stringContaining('are not set')]);

    const result = run('scripts/check-release-signing.mjs', []);
    expect(result.status).toBe(1);
    expect(result.out).toContain('::error::');
    expect(result.out).toContain('TAURI_SIGNING_PRIVATE_KEY_PASSWORD');
  });

  it('names the one secret that is missing', () => {
    expect(missingSecrets({ TAURI_SIGNING_PRIVATE_KEY: 'key', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ' ' })).toEqual(['TAURI_SIGNING_PRIVATE_KEY_PASSWORD']);
    const problems = releaseSigningProblems(rootWithKey(realLookingKey()), { TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'pw' });
    expect(problems).toEqual([expect.stringContaining('The repository secret TAURI_SIGNING_PRIVATE_KEY is not set.')]);
  });

  it('passes with a real key and both secrets', () => {
    const root = rootWithKey(realLookingKey());
    expect(releaseSigningProblems(root, { TAURI_SIGNING_PRIVATE_KEY: 'k', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'p' })).toEqual([]);
    const result = run('scripts/check-release-signing.mjs', ['--root', root], { TAURI_SIGNING_PRIVATE_KEY: 'k', TAURI_SIGNING_PRIVATE_KEY_PASSWORD: 'p' });
    expect(result.status).toBe(0);
  });

  it('also refuses an updater that looks elsewhere or installs another way', () => {
    expect(updaterConfigProblems(null)).toEqual([expect.stringContaining('no "plugins.updater" section')]);
    const wrong = updaterConfigProblems({ pubkey: realLookingKey(), endpoints: ['https://example.com/latest.json'], windows: { installMode: 'quiet' } });
    expect(wrong).toHaveLength(2);
  });
});

describe('the settings that make it work', () => {
  const config = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'tauri.conf.json'), 'utf8'));
  const capability = JSON.parse(readFileSync(join(ROOT, 'src-tauri', 'capabilities', 'default.json'), 'utf8'));
  const release = readFileSync(join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  const build = readFileSync(join(ROOT, '.github', 'workflows', 'build-windows.yml'), 'utf8');

  it('looks in one place, installs in passive mode, and needs the signed version', () => {
    expect(config.plugins.updater.endpoints).toEqual([UPDATE_ENDPOINT]);
    expect(UPDATE_ENDPOINT).toBe('https://github.com/citruscybersec/pitoolkit-desktop/releases/latest/download/latest.json');
    expect(config.plugins.updater.windows.installMode).toBe('passive');
    expect(config.plugins.updater.requireSignedVersion).toBe(true);
  });

  it('makes update files only in the release workflow, which gives the key', () => {
    expect(config.bundle.createUpdaterArtifacts).toBe(false);
    expect(build).not.toContain('createUpdaterArtifacts":true');
    expect(build).not.toContain('TAURI_SIGNING_PRIVATE_KEY');
    expect(release).toContain(`--config '{"bundle":{"createUpdaterArtifacts":true}}'`);
    expect(release).toContain('TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}');
    expect(release).toContain('TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}');
    // The signing check comes before the long build.
    expect(release.indexOf('node scripts/check-release-signing.mjs')).toBeLessThan(release.indexOf('uses: dtolnay/rust-toolchain'));
    // And the release gets the setup file, its signature and latest.json,
    // plus the same setup file under the name that never changes, for
    // download links.
    expect(release).toContain('cp "$INSTALLER" PIToolkit-setup.exe');
    expect(release).toContain('files=("$INSTALLER" "$INSTALLER.sig" latest.json PIToolkit-setup.exe)');
    expect(release).toContain('node scripts/update-manifest.mjs');
  });

  it('lets the screens check, download and install, and nothing more', () => {
    const granted = (capability.permissions as string[]).filter((p) => p.startsWith('updater:') || p.startsWith('process:'));
    expect(granted.sort()).toEqual(['process:allow-restart', 'updater:allow-check', 'updater:allow-download', 'updater:allow-install']);
  });

  it('leaves the records unopened until the start-up check, so the backup before an upgrade still runs', () => {
    // A preloaded database would be opened (and upgraded) by the SQL plugin
    // before the start-up screens could offer a backup.
    expect(config.plugins.sql).toBeUndefined();
  });
});

