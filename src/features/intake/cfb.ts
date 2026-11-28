// A small reader for the compound file format ([MS-CFB]) that Outlook .msg
// files are stored in: a little file system of "storages" (folders) and
// "streams" (files) inside one file.
//
// Written here rather than taken from a library because the libraries that
// read it depend on Node's Buffer. Every offset, sector number and size read
// from the file is checked before use, so a damaged or hostile file ends in
// a `CompoundFileError`, never in a hang or an out-of-range read.
//
// A hostile file can also make several entries point at the same data, so
// that reading "everything" would produce far more bytes than the file
// holds. Two rules stop that: every directory entry belongs to at most one
// storage (the first that reaches it), and all reads together may not
// produce more than a few times the size of the file.

export class CompoundFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CompoundFileError';
  }
}

export interface CompoundEntry {
  /** Index in the directory. */
  index: number;
  name: string;
  kind: 'root' | 'storage' | 'stream';
  size: number;
}

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER_SIZE = 512;
const ENTRY_SIZE = 128;
/** Highest real sector number; everything above is a marker. */
const MAX_REGULAR_SECTOR = 0xfffffffa;
const END_OF_CHAIN = 0xfffffffe;
const FREE_SECTOR = 0xffffffff;
const NO_STREAM = 0xffffffff;
const MINI_SECTOR_SIZE = 64;
const MINI_STREAM_CUTOFF = 4096;
/**
 * How many bytes all reads of one file may produce together, as a multiple
 * of its size. A sound file reads each stream once, plus the small-stream
 * container once: at most twice its size.
 */
const READ_BUDGET_FACTOR = 3;
const NO_OWNER = -1;

/** True when the bytes start with the compound file signature. */
export function isCompoundFile(bytes: Uint8Array): boolean {
  return bytes.byteLength >= SIGNATURE.length && SIGNATURE.every((b, i) => bytes[i] === b);
}

const damaged = (detail: string) => new CompoundFileError(`The file is damaged or incomplete (${detail}).`);

export class CompoundFile {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly sectorSize: number;
  private readonly sectorCount: number;
  private readonly fat: Uint32Array;
  private readonly entries: (RawEntry | null)[];
  private miniFat: Uint32Array | null = null;
  private miniStream: Uint8Array | null = null;
  private readonly firstMiniFatSector: number;
  /** For each entry, the storage whose tree it was found in, or `NO_OWNER`. */
  private readonly owner: Int32Array;
  private readonly childrenOf = new Map<number, CompoundEntry[]>();
  private readBudget: number;

  constructor(bytes: Uint8Array) {
    if (!isCompoundFile(bytes)) throw new CompoundFileError('This is not an Outlook message file.');
    if (bytes.byteLength < HEADER_SIZE) throw damaged('it ends inside the header');
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

    const major = this.u16(0x1a);
    const byteOrder = this.u16(0x1c);
    const sectorShift = this.u16(0x1e);
    const miniShift = this.u16(0x20);
    if (byteOrder !== 0xfffe) throw damaged('unknown byte order');
    if (!((major === 3 && sectorShift === 9) || (major === 4 && sectorShift === 12))) {
      throw damaged('unknown version');
    }
    if (miniShift !== 6) throw damaged('unknown mini sector size');
    if (this.u32(0x38) !== MINI_STREAM_CUTOFF) throw damaged('unknown mini stream cutoff');

    this.sectorSize = 1 << sectorShift;
    // The first sector starts after the header, which takes a whole sector in version 4.
    this.sectorCount = Math.max(0, Math.ceil((bytes.byteLength - this.sectorSize) / this.sectorSize));

    const fatSectorCount = this.u32(0x2c);
    const firstDirSector = this.u32(0x30);
    this.firstMiniFatSector = this.u32(0x3c);
    const firstDifatSector = this.u32(0x44);
    const difatSectorCount = this.u32(0x48);
    if (fatSectorCount > this.sectorCount) throw damaged('too many allocation sectors');

    this.fat = this.readFat(fatSectorCount, firstDifatSector, difatSectorCount);
    this.entries = this.readDirectory(firstDirSector);
    const root = this.entries[0];
    if (!root || root.type !== 5) throw damaged('no root entry');
    this.owner = new Int32Array(this.entries.length).fill(NO_OWNER);
    // The root is nobody's child.
    this.owner[0] = 0;
    this.readBudget = READ_BUDGET_FACTOR * bytes.byteLength;
  }

  get root(): CompoundEntry {
    return this.toEntry(0);
  }

  /**
   * The storages and streams directly inside `parent`. An entry that is
   * already inside another storage (a damaged or hostile file) is left out,
   * so no data can be reached twice through different storages.
   */
  children(parent: CompoundEntry): CompoundEntry[] {
    const cached = this.childrenOf.get(parent.index);
    if (cached) return cached.slice();
    const raw = this.entries[parent.index];
    if (!raw || (raw.type !== 1 && raw.type !== 5)) return [];
    const out: CompoundEntry[] = [];
    const stack: number[] = [raw.child];
    while (stack.length > 0) {
      const index = stack.pop()!;
      if (index === NO_STREAM || index >= this.entries.length) continue;
      // Already in this tree (a loop) or in another storage's tree (shared).
      if (this.owner[index] !== NO_OWNER) continue;
      this.owner[index] = parent.index;
      const entry = this.entries[index];
      if (!entry) continue;
      if (entry.type === 1 || entry.type === 2) out.push(this.toEntry(index));
      stack.push(entry.left, entry.right);
    }
    out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    this.childrenOf.set(parent.index, out);
    return out.slice();
  }

  /** The child called `name` (ignoring case), or `null`. */
  child(parent: CompoundEntry, name: string): CompoundEntry | null {
    const wanted = name.toUpperCase();
    return this.children(parent).find((entry) => entry.name.toUpperCase() === wanted) ?? null;
  }

  /** The whole content of a stream. */
  read(entry: CompoundEntry): Uint8Array {
    const raw = this.entries[entry.index];
    if (!raw || raw.type !== 2) throw new CompoundFileError('Only a stream can be read.');
    if (raw.size === 0) return new Uint8Array(0);
    if (raw.size < MINI_STREAM_CUTOFF) return this.readMini(raw.start, raw.size);
    return this.readChain(this.fat, raw.start, raw.size, this.sectorSize, (s) => this.sectorBytes(s));
  }

  // -------------------------------------------------------------------------

  private u16(offset: number): number {
    return this.view.getUint16(offset, true);
  }

  private u32(offset: number): number {
    return this.view.getUint32(offset, true);
  }

  private sectorBytes(sector: number): Uint8Array {
    if (sector > MAX_REGULAR_SECTOR || sector >= this.sectorCount) throw damaged('a sector lies past the end');
    const start = (sector + 1) * this.sectorSize;
    // The last sector of a file may be cut short; what is missing is checked by the caller.
    return this.bytes.subarray(start, Math.min(start + this.sectorSize, this.bytes.byteLength));
  }

  private readFat(fatSectorCount: number, firstDifat: number, difatCount: number): Uint32Array {
    const fatSectors: number[] = [];
    for (let i = 0; i < 109 && fatSectors.length < fatSectorCount; i += 1) {
      fatSectors.push(this.u32(0x4c + i * 4));
    }
    let next = firstDifat;
    const seen = new Set<number>();
    const perDifat = this.sectorSize / 4 - 1;
    while (fatSectors.length < fatSectorCount) {
      if (next === END_OF_CHAIN || next === FREE_SECTOR || seen.size >= difatCount || seen.has(next)) {
        throw damaged('the allocation table list is cut short');
      }
      seen.add(next);
      const sector = this.sectorBytes(next);
      if (sector.byteLength < this.sectorSize) throw damaged('the allocation table list is cut short');
      const view = new DataView(sector.buffer, sector.byteOffset, sector.byteLength);
      for (let i = 0; i < perDifat && fatSectors.length < fatSectorCount; i += 1) {
        fatSectors.push(view.getUint32(i * 4, true));
      }
      next = view.getUint32(perDifat * 4, true);
    }

    const perSector = this.sectorSize / 4;
    const fat = new Uint32Array(fatSectors.length * perSector);
    fatSectors.forEach((sectorNumber, n) => {
      const sector = this.sectorBytes(sectorNumber);
      if (sector.byteLength < this.sectorSize) throw damaged('the allocation table is cut short');
      const view = new DataView(sector.buffer, sector.byteOffset, sector.byteLength);
      for (let i = 0; i < perSector; i += 1) fat[n * perSector + i] = view.getUint32(i * 4, true);
    });
    return fat;
  }

  /**
   * The sector numbers of a chain, checked for loops and bad links. Stops
   * at the end of the chain or after `limit` sectors, whichever is first.
   */
  private chain(table: Uint32Array, start: number, limit: number): number[] {
    const sectors: number[] = [];
    const seen = new Set<number>();
    let sector = start;
    while (sector !== END_OF_CHAIN && sectors.length < limit) {
      if (sector > MAX_REGULAR_SECTOR || sector >= table.length || seen.has(sector)) {
        throw damaged('a broken chain of sectors');
      }
      seen.add(sector);
      sectors.push(sector);
      sector = table[sector];
    }
    return sectors;
  }

  private readChain(
    table: Uint32Array,
    start: number,
    size: number,
    unit: number,
    sectorAt: (sector: number) => Uint8Array,
  ): Uint8Array {
    if (size > this.readBudget) throw damaged('it refers to the same data too many times');
    this.readBudget -= size;
    const needed = Math.ceil(size / unit);
    const sectors = this.chain(table, start, needed);
    if (sectors.length < needed) throw damaged('a stream is shorter than it says');
    const out = new Uint8Array(size);
    let at = 0;
    for (const sector of sectors) {
      const part = sectorAt(sector);
      const take = Math.min(part.byteLength, size - at);
      if (take < Math.min(unit, size - at)) throw damaged('it ends part-way through a stream');
      out.set(part.subarray(0, take), at);
      at += take;
    }
    return out;
  }

  private readMini(start: number, size: number): Uint8Array {
    if (this.miniStream === null || this.miniFat === null) {
      const root = this.entries[0]!;
      this.miniStream =
        root.size === 0
          ? new Uint8Array(0)
          : this.readChain(this.fat, root.start, root.size, this.sectorSize, (s) => this.sectorBytes(s));
      const miniFatSectors =
        this.firstMiniFatSector === END_OF_CHAIN ? [] : this.chain(this.fat, this.firstMiniFatSector, this.sectorCount);
      const perSector = this.sectorSize / 4;
      const miniFat = new Uint32Array(miniFatSectors.length * perSector);
      miniFatSectors.forEach((sectorNumber, n) => {
        const sector = this.sectorBytes(sectorNumber);
        if (sector.byteLength < this.sectorSize) throw damaged('the small-stream table is cut short');
        const view = new DataView(sector.buffer, sector.byteOffset, sector.byteLength);
        for (let i = 0; i < perSector; i += 1) miniFat[n * perSector + i] = view.getUint32(i * 4, true);
      });
      this.miniFat = miniFat;
    }
    const mini = this.miniStream;
    return this.readChain(this.miniFat, start, size, MINI_SECTOR_SIZE, (sector) => {
      const from = sector * MINI_SECTOR_SIZE;
      if (from >= mini.byteLength) throw damaged('a small stream lies past the end');
      return mini.subarray(from, Math.min(from + MINI_SECTOR_SIZE, mini.byteLength));
    });
  }

  private readDirectory(firstSector: number): (RawEntry | null)[] {
    const sectors = this.chain(this.fat, firstSector, this.sectorCount);
    const entries: (RawEntry | null)[] = [];
    const major4 = this.sectorSize === 4096;
    for (const sectorNumber of sectors) {
      const sector = this.sectorBytes(sectorNumber);
      for (let at = 0; at + ENTRY_SIZE <= sector.byteLength; at += ENTRY_SIZE) {
        entries.push(parseEntry(sector.subarray(at, at + ENTRY_SIZE), major4, this.bytes.byteLength));
      }
    }
    return entries;
  }

  private toEntry(index: number): CompoundEntry {
    const raw = this.entries[index]!;
    return { index, name: raw.name, kind: raw.type === 5 ? 'root' : raw.type === 1 ? 'storage' : 'stream', size: raw.size };
  }
}

interface RawEntry {
  name: string;
  type: number;
  left: number;
  right: number;
  child: number;
  start: number;
  size: number;
}

const utf16 = new TextDecoder('utf-16le');

function parseEntry(bytes: Uint8Array, major4: boolean, fileSize: number): RawEntry | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = view.getUint8(0x42);
  if (type !== 1 && type !== 2 && type !== 5) return null;
  const nameBytes = Math.min(64, view.getUint16(0x40, true));
  const name = utf16.decode(bytes.subarray(0, Math.max(0, nameBytes - 2) & ~1));
  const low = view.getUint32(0x78, true);
  // Version 3 files may hold junk in the high half of the size; the format says to ignore it.
  const high = major4 ? view.getUint32(0x7c, true) : 0;
  const size = high * 2 ** 32 + low;
  if (type === 2 && size > fileSize) throw damaged('a stream claims to be larger than the file');
  return {
    name,
    type,
    left: view.getUint32(0x44, true),
    right: view.getUint32(0x48, true),
    child: view.getUint32(0x4c, true),
    start: view.getUint32(0x74, true),
    size: type === 5 ? Math.min(size, fileSize) : size,
  };
}
