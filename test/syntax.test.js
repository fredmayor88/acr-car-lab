// A module that does not parse (a name declared twice, a stray brace) blanks its whole page, and
// no other test loads the page modules. node --check catches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const jsDir = fileURLToPath(new URL('../js/', import.meta.url));
const files = dir => readdirSync(dir, { withFileTypes: true }).flatMap(e =>
  (e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []));

test('every .js file under js/ passes node --check', () => {
  const list = files(jsDir);
  assert.ok(list.length > 10);
  const failed = [];
  for (const f of list) {
    const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) failed.push(`${f}\n${r.stderr}`);
  }
  assert.deepEqual(failed, [], `files that fail node --check:\n${failed.join('\n')}`);
});
