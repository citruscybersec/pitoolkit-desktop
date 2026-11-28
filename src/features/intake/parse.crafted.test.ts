// The .msg reader fed compound files built by hand, byte by byte, with the
// faults a hostile sender could put in them. The builder here is separate
// from `testMessages.ts` on purpose: it writes whatever directory it is
// given, sound or not, so the reader is not only tested against its own
// writer's idea of the format.

import { describe, expect, it } from 'vitest';

import { EmailReadError, parseEmail, type ParsedEmail } from './parse';

const SECTOR = 512;
const ENTRY = 128;
const NONE = 0xffffffff;
const END_OF_CHAIN = 0xfffffffe;
const FAT_SECTOR = 0xfffffffd;
const ATTACH_DATA = '__substg1.0_37010102';

interface CraftedEntry {
  name: string;
  /** 1 storage, 2 stream, 5 root. */
  type: 1 | 2 | 5;
  left?: number;
  right?: number;
  child?: number;
  /** The index of the blob whose sectors hold this stream's data. */
  blob?: number;
  /** The size written in the entry; defaults to the blob's length, or 0. */
  size?: number;
}

/**
 * A version 3 compound file with the given directory and data. Each blob is
 * written as its own chain of 512-byte sectors (so keep streams that hold
 * data at 4096 bytes or more, past the small-stream cutoff). Entries may
 * point anywhere: this builder checks nothing.
 */
function craft(entries: CraftedEntry[], blobs: Uint8Array[] = []): Uint8Array {
  const dirSectors = Math.ceil(entries.length / 4);
  const blobSectors = blobs.map((blob) => Math.max(1, Math.ceil(blob.byteLength / SECTOR)));
  const used = dirSectors + blobSectors.reduce((a, b) => a + b, 0);
  let fatSectors = 1;
  while (fatSectors * (SECTOR / 4) < fatSectors + used) fatSectors += 1;
  if (fatSectors > 109) throw new Error('This test file needs more allocation sectors than the header holds.');

  const total = fatSectors + used;
  const file = new Uint8Array(SECTOR * (1 + total));
  const view = new DataView(file.buffer);
  file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  view.setUint16(0x18, 0x3e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, fatSectors, true);
  view.setUint32(0x30, fatSectors, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, END_OF_CHAIN, true);
  view.setUint32(0x44, END_OF_CHAIN, true);
  for (let i = 0; i < 109; i += 1) view.setUint32(0x4c + i * 4, i < fatSectors ? i : NONE, true);

  const fat = new Uint32Array(fatSectors * (SECTOR / 4)).fill(NONE);
  for (let i = 0; i < fatSectors; i += 1) fat[i] = FAT_SECTOR;
  const chain = (first: number, count: number) => {
    for (let i = 0; i < count; i += 1) fat[first + i] = i + 1 < count ? first + i + 1 : END_OF_CHAIN;
  };
  chain(fatSectors, dirSectors);
  const blobStart: number[] = [];
  let next = fatSectors + dirSectors;
  blobs.forEach((blob, n) => {
    blobStart.push(next);
    chain(next, blobSectors[n]);
    file.set(blob, SECTOR * (1 + next));
    next += blobSectors[n];
  });
  fat.forEach((value, i) => view.setUint32(SECTOR + i * 4, value, true));

  entries.forEach((entry, n) => {
    const at = SECTOR * (1 + fatSectors) + n * ENTRY;
    for (let i = 0; i < entry.name.length; i += 1) view.setUint16(at + i * 2, entry.name.charCodeAt(i), true);
    view.setUint16(at + 0x40, (entry.name.length + 1) * 2, true);
    view.setUint8(at + 0x42, entry.type);
    view.setUint32(at + 0x44, entry.left ?? NONE, true);
    view.setUint32(at + 0x48, entry.right ?? NONE, true);
    view.setUint32(at + 0x4c, entry.child ?? NONE, true);
    view.setUint32(at + 0x74, entry.blob === undefined ? END_OF_CHAIN : blobStart[entry.blob], true);
    view.setUint32(at + 0x78, entry.size ?? (entry.blob === undefined ? 0 : blobs[entry.blob].byteLength), true);
  });
  return file;
}

const attachName = (n: number) => `__attach_version1.0_#${n.toString(16).toUpperCase().padStart(8, '0')}`;

/** The root, its property stream, then `count` attachment storages chained as right siblings. Indexes 2 … count+1. */
function rootWithAttachments(count: number, childOf: (n: number) => number | undefined): CraftedEntry[] {
  const entries: CraftedEntry[] = [
    { name: 'Root Entry', type: 5, child: 1 },
    { name: '__properties_version1.0', type: 2, right: count > 0 ? 2 : undefined },
  ];
  for (let n = 0; n < count; n += 1) {
    entries.push({ name: attachName(n), type: 1, right: n + 1 < count ? 3 + n : undefined, child: childOf(n) });
  }
  return entries;
}

/** Reads the file, and fails the test if that takes longer than a hostile file should be allowed to. */
async function readQuickly(bytes: Uint8Array): Promise<ParsedEmail | EmailReadError> {
  const started = performance.now();
  const result = await parseEmail(bytes, 'Crafted.msg').catch((error: unknown) => error);
  expect(performance.now() - started).toBeLessThan(1000);
  if (result instanceof EmailReadError) return result;
  if (result instanceof Error) throw result;
  return result as ParsedEmail;
}

const totalBytes = (email: ParsedEmail) => email.attachments.reduce((sum, a) => sum + a.bytes.byteLength, 0);

const pattern = (size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 13 + 1) & 0xff);

describe('parseEmail with a crafted .msg file', () => {
  it('reads data shared by several attachment folders once, not once per folder', async () => {
    const count = 100;
    const dataIndex = 2 + count;
    const entries = rootWithAttachments(count, () => dataIndex);
    entries.push({ name: ATTACH_DATA, type: 2, blob: 0 });
    const bytes = craft(entries, [pattern(20_000)]);

    const email = await readQuickly(bytes);
    if (email instanceof EmailReadError) throw email;
    expect(email.attachments).toHaveLength(1);
    expect(Array.from(email.attachments[0].bytes)).toEqual(Array.from(pattern(20_000)));
    expect(email.skippedAttachments).toHaveLength(count - 1);
    expect(totalBytes(email)).toBeLessThanOrEqual(bytes.byteLength);
  });

  it('never gives more attachment bytes than the file holds when separate entries share the same sectors', async () => {
    const count = 100;
    const entries = rootWithAttachments(count, (n) => 2 + count + n);
    for (let n = 0; n < count; n += 1) entries.push({ name: ATTACH_DATA, type: 2, blob: 0 });
    const bytes = craft(entries, [pattern(20_000)]);

    const email = await readQuickly(bytes);
    if (email instanceof EmailReadError) throw email;
    expect(totalBytes(email)).toBeLessThanOrEqual(bytes.byteLength);
    expect(email.attachments.length + email.skippedAttachments.length).toBe(count);
    expect(email.skippedAttachments.at(-1)?.reason).toMatch(/damaged/);
  });

  it('stops at a directory tree that loops back on itself', async () => {
    const entries: CraftedEntry[] = [
      { name: 'Root Entry', type: 5, child: 1 },
      // The property stream's sibling is the attachment, whose sibling is the property stream again.
      { name: '__properties_version1.0', type: 2, right: 2 },
      // The attachment folder holds itself, the root, and a stream whose sibling loops back to it.
      { name: attachName(0), type: 1, left: 1, child: 3 },
      { name: ATTACH_DATA, type: 2, blob: 0, left: 2, right: 0 },
    ];
    const email = await readQuickly(craft(entries, [pattern(5000)]));
    if (email instanceof EmailReadError) throw email;
    expect(email.attachments).toHaveLength(1);
    expect(email.attachments[0].bytes.byteLength).toBe(5000);
  });

  it('stops when an attachment folder claims the root or the message itself as its contents', async () => {
    const entries = rootWithAttachments(3, (n) => [0, 1, 2][n]);
    const email = await readQuickly(craft(entries));
    if (email instanceof EmailReadError) throw email;
    expect(email.attachments).toEqual([]);
    expect(email.skippedAttachments).toHaveLength(3);
  });

  it('reads a very deep directory tree quickly', async () => {
    const depth = 20_000;
    const entries: CraftedEntry[] = [{ name: 'Root Entry', type: 5, child: 1 }];
    // A single branch, each entry the left sibling of the one before.
    for (let n = 0; n < depth; n += 1) {
      entries.push({ name: n === 0 ? '__properties_version1.0' : `__substg1.0_${n}`, type: 2, left: n + 1 < depth ? n + 2 : undefined });
    }
    const email = await readQuickly(craft(entries));
    if (email instanceof EmailReadError) throw email;
    expect(email.subject).toBe('');
  });

  it('gives a plain error for a stream whose size runs past the end of the file', async () => {
    const entries = rootWithAttachments(1, () => 3);
    const bytes = craft([...entries, { name: ATTACH_DATA, type: 2, blob: 0 }], [pattern(5000)]);
    // Claim a size just under the whole file: allowed by the size check, but the chain is too short.
    new DataView(bytes.buffer).setUint32(SECTOR * 2 + 3 * ENTRY + 0x78, bytes.byteLength - 1, true);
    const error = await readQuickly(bytes);
    expect(error).toBeInstanceOf(EmailReadError);

    // And a size larger than the file.
    new DataView(bytes.buffer).setUint32(SECTOR * 2 + 3 * ENTRY + 0x78, bytes.byteLength * 4, true);
    expect(await readQuickly(bytes)).toBeInstanceOf(EmailReadError);
  });

  it('reads the first 500 attachments and lists the rest as one line', async () => {
    const count = 650;
    const entries = rootWithAttachments(count, (n) => 2 + count + n);
    for (let n = 0; n < count; n += 1) entries.push({ name: ATTACH_DATA, type: 2 });
    const email = await readQuickly(craft(entries));
    if (email instanceof EmailReadError) throw email;
    expect(email.attachments).toHaveLength(500);
    expect(email.skippedAttachments).toEqual([
      { name: '150 more attachments', reason: expect.stringMatching(/too many attachments/) },
    ]);
  });
});
