// The game's own texts: a reader for the classic .pak file that holds the game's localization
// (pak version 11, an unencrypted index, Oodle-compressed blocks) and for the .locres string tables
// inside it. Node only; the one dependency is the Oodle decoder in vendor/ooz-wasm.
//
// tools/build_game_labels.mjs uses it. Where the files are and what they hold is in
// research/game-assumptions.md ("The game's own texts").
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { decompress } from '../vendor/ooz-wasm/index.js';

/** The pak's last bytes: guid, encrypted flag, magic, version, index offset and size, index hash, 5 method names. */
export const PAK_FOOTER = 16 + 1 + 4 + 4 + 8 + 8 + 20 + 32 * 5;
export const PAK_MAGIC = 0x5A6F12E1;
/** The 16 bytes a .locres with a version byte starts with. */
export const LOCRES_MAGIC = '0e147475674a03fc4a15909dc3377f1b';

/** Little-endian reads over a byte array, from `at`. */
export class Reader {
  constructor(bytes, at = 0) {
    this.b = bytes;
    this.o = at;
    this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  u8() { return this.b[this.o++]; }
  u32() { const x = this.v.getUint32(this.o, true); this.o += 4; return x; }
  i32() { const x = this.v.getInt32(this.o, true); this.o += 4; return x; }
  u64() { const x = this.v.getBigUint64(this.o, true); this.o += 8; return Number(x); }
  skip(n) { this.o += n; return this; }

  /** An Unreal FString: an int32 length that counts the terminator; a negative length is UTF-16. */
  fstring() {
    const n = this.i32();
    if (n === 0) return '';
    if (n > 0) {
      const s = Buffer.from(this.b.subarray(this.o, this.o + n - 1)).toString('latin1');
      this.o += n;
      return s;
    }
    const s = Buffer.from(this.b.subarray(this.o, this.o + 2 * (-n - 1))).toString('utf16le');
    this.o += -2 * n;
    return s;
  }
}

/**
 * One file's entry in the pak's index, in its bit-encoded form (the index's "encoded entries", at
 * `at`): where its data is and in which blocks. -> { offset, size, compressedSize, method, blocks:
 * [[start, stored bytes, bytes once decompressed]] }. The data starts after the entry's own copy of
 * its header in front of it (53 bytes, plus 4 and 16 per block when compressed).
 */
export function pakEntry(encoded, at) {
  const e = new Reader(encoded, at);
  const flags = e.u32();
  let blockSize = (flags & 0x3f) << 11;
  if ((flags & 0x3f) === 0x3f) blockSize = e.u32();
  const blockCount = (flags >>> 6) & 0xffff;
  const encrypted = (flags >>> 22) & 1;
  const method = (flags >>> 23) & 0x3f;
  const read = small => (small ? e.u32() : e.u64());
  const offset = read(flags & (1 << 31));
  const size = read(flags & (1 << 30));
  const compressedSize = method ? read(flags & (1 << 29)) : size;
  if (encrypted) throw new Error('an encrypted pak entry');
  const header = 8 + 8 + 8 + 4 + 20 + (method ? 4 + 16 * blockCount : 0) + 1 + 4;
  const blocks = [];
  let start = offset + header;
  if (!method) blocks.push([start, size, size]);
  else {
    const stored = blockCount === 1 ? [compressedSize] : Array.from({ length: blockCount }, () => e.u32());
    // a one-block file smaller than a block stores a block size of 0: its block is the whole file
    stored.forEach((s, i) => {
      blocks.push([start, s, blockCount === 1 ? size : Math.min(blockSize, size - i * blockSize)]);
      start += s;
    });
  }
  return { offset, size, compressedSize, method, blocks };
}

/**
 * The pak's index: its mount point and every file's place in the encoded entries. `readAt(offset,
 * length)` gives the file's bytes there; `fileSize` is the pak's length. -> { version, mount,
 * encoded, files: Map(path -> place) }, the paths with the mount point's leading `../` taken off.
 */
export function pakIndex(readAt, fileSize) {
  const foot = new Reader(readAt(fileSize - PAK_FOOTER, PAK_FOOTER));
  foot.skip(16);
  const encrypted = foot.u8();
  const magic = foot.u32();
  const version = foot.u32();
  if (magic !== PAK_MAGIC) throw new Error('not a pak');
  if (version < 11) throw new Error(`pak version ${version}, expected 11`);
  if (encrypted) throw new Error('an encrypted pak index');
  const indexOffset = foot.u64(), indexSize = foot.u64();
  const idx = new Reader(readAt(indexOffset, indexSize));
  const mount = idx.fstring();
  idx.u32(); // the number of files
  idx.skip(8); // the path hash seed
  if (idx.u32()) idx.skip(8 + 8 + 20); // the path hash index
  if (!idx.u32()) throw new Error('a pak with no full directory index');
  const dirOffset = idx.u64(), dirSize = idx.u64();
  idx.skip(20);
  const encodedSize = idx.u32();
  const encoded = idx.b.subarray(idx.o, idx.o + encodedSize);
  const files = new Map();
  const dir = new Reader(readAt(dirOffset, dirSize));
  for (let dirs = dir.u32(); dirs--;) {
    const dirName = dir.fstring();
    for (let n = dir.u32(); n--;) {
      const fileName = dir.fstring();
      files.set((mount + dirName + fileName).replace(/^(\.\.\/)+/, ''), dir.i32());
    }
  }
  return { version, mount, encoded, files };
}

/**
 * A pak file on disk. -> { version, mount, files: Map(path -> place), entry(place), read(path) ->
 * Buffer, close() }. Compressed blocks go through Oodle.
 */
export function openPak(path) {
  const fd = openSync(path, 'r');
  const readAt = (offset, length) => {
    const b = Buffer.alloc(length);
    readSync(fd, b, 0, length, offset);
    return b;
  };
  let index;
  try {
    index = pakIndex(readAt, fstatSync(fd).size);
  } catch (e) {
    closeSync(fd);
    throw new Error(`${path}: ${e.message}`);
  }
  const entry = place => pakEntry(index.encoded, place);
  const read = name => {
    const place = index.files.get(name);
    if (place === undefined) throw new Error(`not in the pak: ${name}`);
    const { method, blocks } = entry(place);
    return Buffer.concat(blocks.map(([at, stored, size]) => {
      const b = readAt(at, stored);
      return method ? Buffer.from(decompress(b, size)) : b;
    }));
  };
  return { version: index.version, mount: index.mount, files: index.files, entry, read, close: () => closeSync(fd) };
}

/**
 * A .locres string table. -> { version, table: { 'namespace/key': text } }. Version 0 (no magic) has
 * the strings inline; from version 1 they are in one array at the end, each key pointing into it, and
 * from version 2 every name has a hash before it and every string a reference count after it.
 */
export function parseLocres(bytes) {
  const r = new Reader(bytes);
  let version = 0;
  if (Buffer.from(bytes.subarray(0, 16)).toString('hex') === LOCRES_MAGIC) {
    r.skip(16);
    version = r.u8();
  }
  const table = {};
  if (version === 0) {
    for (let ns = r.u32(); ns--;) {
      const space = r.fstring();
      for (let n = r.u32(); n--;) {
        const key = r.fstring();
        r.u32(); // the source string's hash
        table[`${space}/${key}`] = r.fstring();
      }
    }
    return { version, table };
  }
  const stringsAt = r.u64();
  if (version >= 2) r.u32(); // the number of entries
  const sr = new Reader(bytes, stringsAt);
  const strings = [];
  for (let n = sr.i32(); n--;) {
    strings.push(sr.fstring());
    if (version >= 2) sr.i32(); // reference count
  }
  for (let ns = r.u32(); ns--;) {
    if (version >= 2) r.u32();
    const space = r.fstring();
    for (let n = r.u32(); n--;) {
      if (version >= 2) r.u32();
      const key = r.fstring();
      r.u32(); // the source string's hash
      const i = r.i32();
      if (i < 0 || i >= strings.length) throw new Error(`locres: ${space}/${key} points at string ${i} of ${strings.length}`);
      table[`${space}/${key}`] = strings[i];
    }
  }
  return { version, table };
}
