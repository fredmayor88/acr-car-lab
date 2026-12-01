// Read Unreal Engine 5 IoStore containers (.utoc + .ucas) the way the game ships them.
// Ported from acr-setup-engineer's tools/torque-curves/iostore.py.
//
// A .utoc is small (about 1 MB): its directory index maps every asset path to a chunk, and
// its block table says which compressed blocks of the sibling .ucas hold that chunk. Only those
// blocks are read from the .ucas (a Blob slice), and each is decompressed with Oodle.

const NONE = 0xFFFFFFFF;

function fstring(dv, u8, o) {
  const n = dv.getInt32(o, true);
  o += 4;
  if (n === 0) return ['', o];
  if (n > 0) return [new TextDecoder('utf-8').decode(u8.subarray(o, o + n - 1)), o + n];
  const m = -n;
  return [new TextDecoder('utf-16le').decode(u8.subarray(o, o + 2 * m - 2)), o + 2 * m];
}

const be40 = (u8, o) => ((u8[o] * 2 ** 32) + ((u8[o + 1] << 24) >>> 0)
  + (u8[o + 2] << 16) + (u8[o + 3] << 8) + u8[o + 4]);
const le40 = (u8, o) => (u8[o] + (u8[o + 1] << 8) + (u8[o + 2] << 16) + ((u8[o + 3] << 24) >>> 0)
  + u8[o + 4] * 2 ** 32);
const le24 = (u8, o) => u8[o] + (u8[o + 1] << 8) + (u8[o + 2] << 16);

/** Parse a .utoc. Returns { files: Map(path -> chunk index), plan(idx) }. Throws on formats it
 *  does not know (a few containers of the game use one; none holds car data). */
export function parseToc(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const u32 = o => dv.getUint32(o, true);
  const entryCount = u32(0x18), blkCount = u32(0x1c), cmCount = u32(0x24), cmLen = u32(0x28);
  const compBlockSize = u32(0x2c), dirIdxSize = u32(0x30), seeds = u32(0x54);
  let o = 144 + 12 * entryCount;
  const offlen = [];
  for (let i = 0; i < entryCount; i++, o += 10) offlen.push([be40(u8, o), be40(u8, o + 5)]);
  o += 4 * seeds;
  const blocks = [];
  for (let i = 0; i < blkCount; i++, o += 12) {
    blocks.push([le40(u8, o), le24(u8, o + 5), le24(u8, o + 8), u8[o + 11]]);
  }
  o += cmLen * cmCount;
  if (o + dirIdxSize > u8.length) throw new Error('utoc: directory index out of range');
  const dir = u8.subarray(o, o + dirIdxSize);
  const ddv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);

  let p = 0;
  let mount;
  [mount, p] = fstring(ddv, dir, p);
  const nd = ddv.getUint32(p, true); p += 4;
  const dirs = [];
  for (let i = 0; i < nd; i++, p += 16) {
    dirs.push([ddv.getUint32(p, true), ddv.getUint32(p + 4, true), ddv.getUint32(p + 8, true),
      ddv.getUint32(p + 12, true)]);
  }
  const nf = ddv.getUint32(p, true); p += 4;
  const fileEntries = [];
  for (let i = 0; i < nf; i++, p += 12) {
    fileEntries.push([ddv.getUint32(p, true), ddv.getUint32(p + 4, true), ddv.getUint32(p + 8, true)]);
  }
  const ns = ddv.getUint32(p, true); p += 4;
  const strs = [];
  for (let i = 0; i < ns; i++) {
    let s;
    [s, p] = fstring(ddv, dir, p);
    strs.push(s);
  }
  const files = new Map();
  const walk = (start, prefix) => {
    for (let di = start; di !== NONE;) {
      const [name, firstChild, nextSib, firstFile] = dirs[di];
      const path = name === NONE ? prefix : prefix + strs[name] + '/';
      for (let fi = firstFile; fi !== NONE;) {
        const [fname, nextFile, userData] = fileEntries[fi];
        files.set(path + strs[fname], userData);
        fi = nextFile;
      }
      walk(firstChild, path);
      di = nextSib;
    }
  };
  walk(0, mount);

  /** The compressed blocks holding chunk `idx`, and where the chunk sits in their output. */
  function plan(idx) {
    const [off, len] = offlen[idx];
    const first = Math.floor(off / compBlockSize);
    const start = off - first * compBlockSize;
    const list = [];
    for (let i = first, got = 0; got < start + len; i++) {
      list.push(blocks[i]);
      got += blocks[i][2];
    }
    return { blocks: list, start, len };
  }
  return { files, plan };
}

/** Read and decompress one chunk. `ucas` is a Blob (a File in the browser). */
export async function readChunk(ucas, plan, decompress) {
  const a = plan.blocks[0][0];
  const last = plan.blocks[plan.blocks.length - 1];
  const raw = new Uint8Array(await ucas.slice(a, last[0] + last[1]).arrayBuffer());
  const total = plan.blocks.reduce((s, b) => s + b[2], 0);
  const out = new Uint8Array(total);
  let w = 0;
  for (const [off, csize, usize, method] of plan.blocks) {
    const c = raw.subarray(off - a, off - a + csize);
    out.set(method === 0 ? c.subarray(0, usize) : decompress(c, usize), w);
    w += usize;
  }
  return out.slice(plan.start, plan.start + plan.len);
}
