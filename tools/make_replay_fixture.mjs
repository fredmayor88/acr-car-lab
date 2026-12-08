// Cuts the replay test fixtures out of real recordings of a drive.
// Usage: node tools/make_replay_fixture.mjs <path of run2.bin>
//        node tools/make_replay_fixture.mjs --skoda <path of packets.bin>
//        node tools/make_replay_fixture.mjs --mini <path of packets.bin>
// The first (the Lancia Stratos, gravel, ACR 0.7) gives three short pieces and the whole drive
// thinned to every 20th record. Its recording has 820-byte records: a float64 of seconds, 800
// bytes of the game's physics page, then 12 bytes that are dropped.
// The second (the Skoda Fabia RS Rally2, recorded 2026-12-08) gives its gravel run's start-line
// standstill. Its recording (record.py's packets.bin) already has the fixtures' 808-byte records.
// The third (the Mini Cooper S, recorded 2026-12-08, five cars in one recording) gives its tarmac
// run's start-line standstill. Same record layout as the second.
// A fixture has 808-byte records: an int64 of microseconds (little endian), then the 800 bytes.
// Ranges are record numbers of the recording, first and last both included; a step above 1 keeps
// every step-th record of the range, starting with the first.

import { readFileSync, writeFileSync } from 'node:fs';

const OUT_RECORD = 808, PACKET = 800;
const SOURCES = {
  stratos: {
    record: 820,
    micros: (view, at) => BigInt(Math.round(view.getFloat64(at, true) * 1e6)),
    fixtures: [
      ['replay-still.bin', 6800, 7249, 1], // the standstill (0.93 s under 0.5 km/h) and the pull-away
      ['replay-air.bin', 16200, 16999, 1], // wheels in the air
      ['replay-bump.bin', 19750, 20049, 1], // the largest spring compression, 200 mm
      ['replay-drive.bin', 7250, 27249, 20], // the drive from pulling away to its end, every 20th record
    ],
  },
  skoda: {
    record: 808,
    micros: (view, at) => view.getBigInt64(at, true),
    fixtures: [
      // the gravel run (from record 10) standing at the start line, settled, before it pulls away
      ['replay-skoda-still.bin', 1150, 1599, 1],
    ],
  },
  mini: {
    record: 808,
    micros: (view, at) => view.getBigInt64(at, true),
    fixtures: [
      // the run starts at record 146241 and the car stands for about its first 1900 records; these
      // are from the settled part, just before it pulls away
      ['replay-mini-still.bin', 147341, 147790, 1],
    ],
  },
};

const args = process.argv.slice(2);
const flag = ['--skoda', '--mini'].includes(args[0]) ? args[0].slice(2) : null;
const source = flag ? SOURCES[flag] : SOURCES.stratos;
const path = flag ? args[1] : args[0];
if (!path) {
  console.error('Usage: node tools/make_replay_fixture.mjs <path of run2.bin>');
  console.error('       node tools/make_replay_fixture.mjs --skoda <path of packets.bin>');
  console.error('       node tools/make_replay_fixture.mjs --mini <path of packets.bin>');
  process.exit(1);
}
const src = readFileSync(path);
const view = new DataView(src.buffer, src.byteOffset, src.byteLength);
const outDir = new URL('../test/fixtures/', import.meta.url);

for (const [name, first, last, step] of source.fixtures) {
  const count = Math.floor((last - first) / step) + 1;
  const out = Buffer.alloc(count * OUT_RECORD);
  const o = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < count; i++) {
    const at = (first + i * step) * source.record;
    o.setBigInt64(i * OUT_RECORD, source.micros(view, at), true);
    src.copy(out, i * OUT_RECORD + 8, at + 8, at + 8 + PACKET);
  }
  writeFileSync(new URL(name, outDir), out);
  console.log(name, count, 'records,', out.length, 'bytes');
}
