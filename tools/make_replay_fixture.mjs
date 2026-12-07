// Cuts the replay test fixtures out of a real recording of a drive: three short pieces and the
// whole drive thinned to every 20th record.
// Usage: node tools/make_replay_fixture.mjs <path of run2.bin>
// The recording has 820-byte records: a float64 of seconds, 800 bytes of the game's physics page,
// then 12 bytes that are dropped. A fixture has 808-byte records: an int64 of microseconds (little
// endian), then the 800 bytes. Ranges are record numbers, first and last both included; a step
// above 1 keeps every step-th record of the range, starting with the first.

import { readFileSync, writeFileSync } from 'node:fs';

const IN_RECORD = 820, OUT_RECORD = 808, PACKET = 800;
const FIXTURES = [
  ['replay-still.bin', 6800, 7249, 1], // the standstill (0.93 s under 0.5 km/h) and the pull-away
  ['replay-air.bin', 16200, 16999, 1], // wheels in the air
  ['replay-bump.bin', 19750, 20049, 1], // the largest spring compression, 200 mm
  ['replay-drive.bin', 7250, 27249, 20], // the drive from pulling away to its end, every 20th record
];

const path = process.argv[2];
if (!path) {
  console.error('Usage: node tools/make_replay_fixture.mjs <path of run2.bin>');
  process.exit(1);
}
const src = readFileSync(path);
const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
const outDir = new URL('../test/fixtures/', import.meta.url);

for (const [name, first, last, step] of FIXTURES) {
  const count = Math.floor((last - first) / step) + 1;
  const out = Buffer.alloc(count * OUT_RECORD);
  const o = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < count; i++) {
    const at = (first + i * step) * IN_RECORD;
    o.setBigInt64(i * OUT_RECORD, BigInt(Math.round(view.getFloat64(at, true) * 1e6)), true);
    src.copy(out, i * OUT_RECORD + 8, at + 8, at + 8 + PACKET);
  }
  writeFileSync(new URL(name, outDir), out);
  console.log(name, count, 'records,', out.length, 'bytes');
}
