// scripts/verify-release.mjs: the minisign check the in-app updater makes,
// and the checks on a published release, against releases made up here with
// a key pair made in the test.

import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterAll, describe, expect, it } from 'vitest';

import { readUpdaterConfig } from '../../scripts/lib/updater.mjs';
import {
  CheckFailed,
  DEFAULT_REPO,
  githubReader,
  parsePublicKey,
  parseSignature,
  trustedFields,
  verifyMinisign,
  verifyRelease,
  type GithubReader,
  type ReleaseInfo,
} from '../../scripts/verify-release.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const b64 = (bytes: Uint8Array | string) => Buffer.from(bytes).toString('base64');

interface TestKey {
  pubkey: string;
  privateKey: KeyObject;
  keyId: Buffer;
}

/** A key pair in the shape `tauri signer generate` writes the public half. */
function makeKey(): TestKey {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url');
  const keyId = randomBytes(8);
  const line = b64(Buffer.concat([Buffer.from('Ed'), keyId, raw]));
  return { pubkey: b64(`untrusted comment: minisign public key: ${keyId.toString('hex').toUpperCase()}\n${line}\n`), privateKey, keyId };
}

/** A .sig file's text, as the Tauri CLI writes it. */
function signFile(data: Uint8Array, key: TestKey, trusted: string, { prehashed = true, keyId = key.keyId } = {}): string {
  const signed = prehashed ? createHash('blake2b512').update(data).digest() : Buffer.from(data);
  const signature = sign(null, signed, key.privateKey);
  const global = sign(null, Buffer.concat([signature, Buffer.from(trusted)]), key.privateKey);
  const first = b64(Buffer.concat([Buffer.from(prehashed ? 'ED' : 'Ed'), keyId, signature]));
  return b64(`untrusted comment: signature from tauri secret key\n${first}\ntrusted comment: ${trusted}\n${b64(global)}\n`);
}

const trustedFor = (file: string, version: string) => `timestamp:1795841794\tfile:${file}\tversion:${version}`;

describe('verifyMinisign', () => {
  const key = makeKey();
  const data = randomBytes(5000);

  it('accepts a prehashed signature and returns the trusted comment\'s fields', () => {
    const fields = verifyMinisign(data, signFile(data, key, trustedFor('PIToolkit_1.0.0_x64-setup.exe', '1.0.0')), key.pubkey);
    expect(fields).toEqual({ timestamp: '1795841794', file: 'PIToolkit_1.0.0_x64-setup.exe', version: '1.0.0' });
  });

  it('accepts the older signature of the file itself, as the updater does', () => {
    expect(verifyMinisign(data, signFile(data, key, 'file:x', { prehashed: false }), key.pubkey)).toEqual({ file: 'x' });
  });

  it('refuses a file with one byte changed', () => {
    const changed = Buffer.from(data);
    changed[1234] ^= 1;
    expect(() => verifyMinisign(changed, signFile(data, key, 'file:x'), key.pubkey)).toThrow(/does not match its signature/);
  });

  it('refuses a signature made with another key, by key id and by key', () => {
    const other = makeKey();
    expect(() => verifyMinisign(data, signFile(data, other, 'file:x'), key.pubkey)).toThrow(/different key/);
    expect(() => verifyMinisign(data, signFile(data, other, 'file:x', { keyId: key.keyId }), key.pubkey)).toThrow(/does not match its signature/);
  });

  it('refuses a trusted comment changed after signing', () => {
    const lines = Buffer.from(signFile(data, key, trustedFor('a.exe', '1.0.0')), 'base64').toString().split('\n');
    lines[2] = lines[2].replace('version:1.0.0', 'version:9.9.9');
    expect(() => verifyMinisign(data, b64(lines.join('\n')), key.pubkey)).toThrow(/trusted comment .* was changed/);
  });

  it('says plainly what is wrong with text that is not a key or a signature', () => {
    expect(() => parsePublicKey('not base64!')).toThrow(/not base64/);
    expect(() => parsePublicKey(b64('untrusted comment: x\nAAAA\n'))).toThrow(/does not hold a minisign key/);
    expect(() => parseSignature(b64('one line'))).toThrow(/four lines/);
    expect(() => parseSignature(b64(`c\n${b64(Buffer.alloc(74))}\ntrusted comment: x\n${b64(Buffer.alloc(64))}`))).toThrow(/algorithm/);
  });

  it('reads the fields the Tauri CLI writes, tab-separated', () => {
    expect(trustedFields('timestamp:1\tfile:a:b.exe\tversion:0.3.1\tjunk')).toEqual({ timestamp: '1', file: 'a:b.exe', version: '0.3.1' });
  });
});

describe('the signature published with 0.3.1', () => {
  // The .sig file attached to the real 0.3.1 release. The setup file itself
  // is too large to keep here; `node scripts/verify-release.mjs v0.3.1`
  // checks it against this signature.
  const SIG_0_3_1 =
    'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTSDBYdHFEbVVGMFZEaWQzR2NIWjlwRHhBZzhBWGlWUW5weG5tMVNVVTBPWXp5QzVFcEtOV2ZzVjdBK1pCcTFBQktIT3ZxZ200US9zNXk3NEpHQkFtK1VWcWVZYm9mSWcwPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk1ODQxNzk0CWZpbGU6UElUb29sa2l0XzAuMy4xX3g2NC1zZXR1cC5leGUJdmVyc2lvbjowLjMuMQp2cjFTbVZQeVdkZVBmSFdjeURNalZvb2R2YmpwWkQ2MUpxRk1QVENldkplVFFXRG4xcWtvUlpRMWlRN2lSYm5IaEpWTDh3b1pDNlAzUjdlVmJkK0hBZz09Cg==';

  it('was made with the key in tauri.conf.json, prehashed, for that file and version', () => {
    const key = parsePublicKey(String(readUpdaterConfig(ROOT)?.pubkey));
    const sig = parseSignature(SIG_0_3_1);
    expect(sig.prehashed).toBe(true);
    expect(sig.keyId.equals(key.keyId)).toBe(true);
    expect(trustedFields(sig.trustedComment)).toMatchObject({ file: 'PIToolkit_0.3.1_x64-setup.exe', version: '0.3.1' });
  });
});

// ---------------------------------------------------------------------------
// A made-up release

interface FakeOptions {
  version?: string;
  prerelease?: boolean;
  draft?: boolean;
  latestTag?: string | null;
  files?: Record<string, Uint8Array | string | null>;
}

function fakeRelease(key: TestKey, options: FakeOptions = {}) {
  const version = options.version ?? '1.2.0';
  const tag = `v${version}`;
  const setupName = `PIToolkit_${version}_x64-setup.exe`;
  const setup = randomBytes(20_000);
  const sig = signFile(setup, key, trustedFor(setupName, version));
  const manifest = {
    version,
    notes: 'Notes',
    pub_date: '2026-11-28T10:00:00Z',
    platforms: {
      'windows-x86_64': { signature: sig, url: `https://github.com/${DEFAULT_REPO}/releases/download/${tag}/${setupName}` },
    },
  };
  const files: Record<string, Uint8Array | string | null> = {
    [setupName]: setup,
    [`${setupName}.sig`]: sig,
    'latest.json': JSON.stringify(manifest),
    'PIToolkit-setup.exe': setup,
    ...options.files,
  };
  const assets = Object.entries(files)
    .filter(([, content]) => content !== null)
    .map(([name, content]) => ({
      name,
      url: `https://api.github.com/assets/${name}`,
      digest: `sha256:${createHash('sha256').update(content!).digest('hex')}`,
    }));
  const release: ReleaseInfo = { tag_name: tag, draft: options.draft ?? false, prerelease: options.prerelease ?? version.includes('-test.'), assets };
  const latestTag = options.latestTag === undefined ? tag : options.latestTag;
  const github: GithubReader = {
    release: async (asked) => (asked === tag ? release : null),
    latest: async () => (latestTag === null ? null : { tag_name: latestTag }),
    download: async (asset) => Buffer.from(files[asset.name]!),
  };
  return { tag, setupName, setup, sig, manifest, github };
}

async function run(key: TestKey, fake: ReturnType<typeof fakeRelease>) {
  const lines: string[] = [];
  try {
    await verifyRelease({ tag: fake.tag, repo: DEFAULT_REPO, pubkey: key.pubkey, github: fake.github, report: (line) => lines.push(line) });
    return { lines, failure: null };
  } catch (error) {
    if (!(error instanceof CheckFailed)) throw error;
    return { lines, failure: `${error.message} | ${error.todo}` };
  }
}

describe('verifyRelease', () => {
  const key = makeKey();

  it('passes a good real release with one line per check, the last that it is the latest', async () => {
    const { lines, failure } = await run(key, fakeRelease(key));
    expect(failure).toBeNull();
    expect(lines).toHaveLength(7);
    expect(lines[6]).toMatch(/latest release is v1\.2\.0/);
  });

  it('passes a good test release without asking whether it is the latest', async () => {
    const { lines, failure } = await run(key, fakeRelease(key, { version: '1.2.0-test.3', latestTag: 'v1.1.0' }));
    expect(failure).toBeNull();
    expect(lines).toHaveLength(6);
    expect(lines[0]).toMatch(/as a pre-release/);
  });

  it('fails when the release is missing, a draft, or marked the wrong way', async () => {
    const fake = fakeRelease(key);
    await expect(verifyRelease({ tag: 'v9.9.9', repo: DEFAULT_REPO, pubkey: key.pubkey, github: fake.github })).rejects.toThrow(/no release for v9\.9\.9/);
    expect((await run(key, fakeRelease(key, { draft: true }))).failure).toMatch(/still a draft\. \| Publish it/);
    expect((await run(key, fakeRelease(key, { prerelease: true }))).failure).toMatch(/real release but is marked as a pre-release.*untick/);
    expect((await run(key, fakeRelease(key, { version: '1.2.0-test.1', prerelease: false }))).failure).toMatch(/test version.*not marked as a pre-release.*tick/);
  });

  it('names each file that is missing', async () => {
    expect((await run(key, fakeRelease(key, { files: { 'PIToolkit-setup.exe': null } }))).failure).toMatch(/missing "PIToolkit-setup\.exe"\. \| Run the release workflow again/);
    expect((await run(key, fakeRelease(key, { files: { 'PIToolkit_1.2.0_x64-setup.exe.sig': null, 'latest.json': null } }))).failure).toMatch(
      /missing "PIToolkit_1\.2\.0_x64-setup\.exe\.sig", "latest\.json"/,
    );
  });

  it('fails when latest.json names another version or another release\'s file', async () => {
    const base = fakeRelease(key);
    const otherVersion = { ...base.manifest, version: '1.1.0' };
    expect((await run(key, fakeRelease(key, { files: { 'latest.json': JSON.stringify(otherVersion) } }))).failure).toMatch(/names version "1\.1\.0", not 1\.2\.0/);

    const fake = fakeRelease(key);
    const otherUrl = structuredClone(fake.manifest);
    otherUrl.platforms['windows-x86_64'].url = otherUrl.platforms['windows-x86_64'].url.replace('/v1.2.0/', '/v1.1.0/');
    const { failure } = await run(key, fakeRelease(key, { files: { 'latest.json': JSON.stringify(otherUrl) } }));
    expect(failure).toMatch(/download address is .*\/v1\.1\.0\/.*, not this release's/);

    expect((await run(key, fakeRelease(key, { files: { 'latest.json': '{ not json' } }))).failure).toMatch(/not readable JSON/);
  });

  it('fails when the signature in latest.json is not the .sig file', async () => {
    const fake = fakeRelease(key);
    const { failure } = await run(key, fakeRelease(key, { files: { [`${fake.setupName}.sig`]: signFile(randomBytes(10), key, 'file:x') } }));
    expect(failure).toMatch(/signature in latest\.json is not the content of/);
  });

  it('fails when the two setup files differ', async () => {
    const { failure } = await run(key, fakeRelease(key, { files: { 'PIToolkit-setup.exe': randomBytes(20_000) } }));
    expect(failure).toMatch(/"PIToolkit-setup\.exe" is not the same file as "PIToolkit_1\.2\.0_x64-setup\.exe"/);
  });

  it('fails, and says not to hand it over, when both setup files are not the signed one', async () => {
    const fake = fakeRelease(key);
    const tampered = Buffer.from(fake.setup);
    tampered[100] ^= 1;
    // As with --files: local copies, so GitHub's record of the real files is not compared.
    const changed = { ...fake, github: { ...fake.github, local: true, download: async (asset: { name: string }) => (asset.name.endsWith('.exe') ? tampered : fake.github.download(asset)) } };
    const { lines, failure } = await run(key, changed);
    expect(lines).toHaveLength(5);
    expect(failure).toMatch(/does not match its signature.*\| Do not hand this version over/);
  });

  it('fails when GitHub\'s own SHA-256 of a download does not match, unless the files are local copies', async () => {
    const fake = fakeRelease(key);
    const other = fakeRelease(key);
    const swapped = { ...fake, github: { ...fake.github, download: async (asset: { name: string }) => (asset.name.endsWith('.exe') ? other.setup : fake.github.download(asset)) } };
    expect((await run(key, swapped)).failure).toMatch(/does not match the SHA-256 GitHub records/);
    expect((await run(key, { ...swapped, github: { ...swapped.github, local: true } })).failure).toMatch(/does not match its signature/);
  });

  it('fails when the signature was made for another version or with another key', async () => {
    const fake = fakeRelease(key);
    const sig = signFile(fake.setup, key, trustedFor(fake.setupName, '1.1.0'));
    const manifest = structuredClone(fake.manifest);
    manifest.platforms['windows-x86_64'].signature = sig;
    const files = { [fake.setupName]: fake.setup, 'PIToolkit-setup.exe': fake.setup, [`${fake.setupName}.sig`]: sig, 'latest.json': JSON.stringify(manifest) };
    expect((await run(key, fakeRelease(key, { files }))).failure).toMatch(/made for version "1\.1\.0", not 1\.2\.0/);
    expect((await run(makeKey(), fake)).failure).toMatch(/different key/);
  });

  it('fails a real release that is not GitHub\'s latest, saying how to make it so', async () => {
    expect((await run(key, fakeRelease(key, { latestTag: 'v1.1.0' }))).failure).toMatch(/latest release is "v1\.1\.0", not v1\.2\.0.*Set as the latest release/);
    expect((await run(key, fakeRelease(key, { latestTag: null }))).failure).toMatch(/latest release is "none"/);
  });

  it('refuses a tag that is not a version', async () => {
    const fake = fakeRelease(key);
    await expect(verifyRelease({ tag: '0.3.1', repo: DEFAULT_REPO, pubkey: key.pubkey, github: fake.github })).rejects.toThrow(/not a release tag/);
  });
});

describe('githubReader', () => {
  const folders: string[] = [];
  afterAll(() => {
    for (const folder of folders) rmSync(folder, { recursive: true, force: true });
  });

  function recordingFetch(status = 200, body: unknown = { tag_name: 'v1.0.0' }) {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, headers: init.headers });
      return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { calls, fetchImpl };
  }

  it('sends the token only when there is one', async () => {
    const without = recordingFetch();
    await githubReader('owner/name', { fetchImpl: without.fetchImpl }).latest();
    expect(without.calls[0].url).toBe('https://api.github.com/repos/owner/name/releases/latest');
    expect(without.calls[0].headers.authorization).toBeUndefined();

    const withToken = recordingFetch();
    await githubReader('owner/name', { token: 'abc', fetchImpl: withToken.fetchImpl }).release('v1.0.0');
    expect(withToken.calls[0].url).toBe('https://api.github.com/repos/owner/name/releases/tags/v1.0.0');
    expect(withToken.calls[0].headers.authorization).toBe('Bearer abc');
  });

  it('gives null for a release that does not exist, and a plain failure for a refusal', async () => {
    expect(await githubReader('o/n', { fetchImpl: recordingFetch(404, { message: 'Not Found' }).fetchImpl }).release('v1.0.0')).toBeNull();
    await expect(githubReader('o/n', { fetchImpl: recordingFetch(403, {}).fetchImpl }).latest()).rejects.toThrow(/answered 403/);
  });

  it('downloads a file through its API address, asking for the bytes', async () => {
    const { calls, fetchImpl } = recordingFetch(200, 'file content');
    const bytes = await githubReader('o/n', { fetchImpl }).download({ name: 'latest.json', url: 'https://api.github.com/repos/o/n/releases/assets/7' });
    expect(Buffer.from(bytes).toString()).toBe('file content');
    expect(calls[0]).toMatchObject({ url: 'https://api.github.com/repos/o/n/releases/assets/7', headers: { accept: 'application/octet-stream' } });
  });

  it('reads the files from a folder when given one, and says which is missing', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'pitoolkit-verify-test-'));
    folders.push(folder);
    writeFileSync(join(folder, 'latest.json'), '{}');
    const reader = githubReader('o/n', { filesFolder: folder, fetchImpl: recordingFetch().fetchImpl });
    expect(reader.local).toBe(true);
    expect(Buffer.from(await reader.download({ name: 'latest.json' })).toString()).toBe('{}');
    await expect(reader.download({ name: 'PIToolkit-setup.exe' })).rejects.toThrow(/"PIToolkit-setup\.exe" is not in the folder/);
  });
});
