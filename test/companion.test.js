import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PORTS, PROTOCOL, APP_NAME, CompanionError, createCompanion, saveThrough, permissionState,
  servedFromThisPc, connectsOnLoad,
  watchPermission, connectFailure, saveChanged, refusalText,
} from '../js/setups/companion.js';

const ETAG = '"' + 'a'.repeat(64) + '"';
const ETAG2 = '"' + 'b'.repeat(64) + '"';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const goodStatus = (over = {}) => ({
  name: APP_NAME, version: '0.1.0', protocol: PROTOCOL, game: { running: false },
  save: { found: true, etag: ETAG, size: 4, modified: '2026-12-06T23:21:46Z' }, ...over,
});

/** A fetch that answers like the app on `ports` and refuses the connection elsewhere. */
function fakeApp({ ports = [48620], status = goodStatus(), save = { bytes: new Uint8Array([1, 2, 3, 4]), etag: ETAG }, onPut } = {}) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (!ports.includes(Number(u.port))) throw new TypeError('Failed to fetch');
    const method = init.method ?? 'GET';
    if (u.pathname === '/v1/status' && method === 'GET') return json(200, status);
    if (u.pathname === '/v1/save' && method === 'GET') {
      if (!save) return json(404, { error: 'no-save' });
      return new Response(save.bytes, { status: 200, headers: { ETag: save.etag } });
    }
    if (u.pathname === '/v1/save' && method === 'PUT') {
      return onPut ? onPut(init, calls.filter((c) => c.init.method === 'PUT').length) : json(200, { etag: ETAG2, backup: 'C:\\b\\x.sav' });
    }
    return json(404, { error: 'nope' });
  };
  return { fetch, calls };
}

const connected = async (app) => {
  const c = createCompanion({ fetch: app.fetch, timeoutMs: 50 });
  await c.find();
  return c;
};

const code = (c) => (e) => e instanceof CompanionError && e.code === c;

test('find tries the ports in order and keeps the first that is the app', async () => {
  const app = fakeApp({ ports: [48621] });
  const c = createCompanion({ fetch: app.fetch, timeoutMs: 50 });
  const st = await c.find();
  assert.equal(c.port, 48621);
  assert.equal(st.name, APP_NAME);
  assert.deepEqual(app.calls.map((x) => x.url), [
    'http://127.0.0.1:48620/v1/status', 'http://127.0.0.1:48621/v1/status',
  ]);
});

test('find skips a port where another program answers', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    const port = Number(new URL(url).port);
    if (port === 48620) return json(200, { name: 'something-else' });
    if (port === 48621) return new Response('<html>hi</html>', { status: 200, headers: { 'content-type': 'text/html' } });
    if (port === 48622) return json(200, goodStatus());
    throw new TypeError('Failed to fetch');
  };
  const c = createCompanion({ fetch, timeoutMs: 50 });
  await c.find();
  assert.equal(c.port, 48622);
  assert.equal(calls.length, 3);
});

test('find skips a port that answers 403', async () => {
  const fetch = async (url) => (Number(new URL(url).port) === 48620
    ? json(403, { error: 'forbidden' }) : json(200, goodStatus()));
  const c = createCompanion({ fetch, timeoutMs: 50 });
  await c.find();
  assert.equal(c.port, 48621);
});

test('find throws unreachable when no port answers, and when a port never answers', async () => {
  const none = createCompanion({ fetch: fakeApp({ ports: [] }).fetch, timeoutMs: 20 });
  await assert.rejects(none.find(), code('unreachable'));
  const hang = createCompanion({ fetch: () => new Promise(() => {}), timeoutMs: 20 });
  await assert.rejects(hang.find(), code('unreachable'));
});

test('find throws too-old for a lower protocol', async () => {
  const app = fakeApp({ status: goodStatus({ protocol: 0 }) });
  const c = createCompanion({ fetch: app.fetch, timeoutMs: 50 });
  await assert.rejects(c.find(), code('too-old'));
});

test('status, readSave and writeSave before find throw unreachable', async () => {
  const app = fakeApp();
  const c = createCompanion({ fetch: app.fetch, timeoutMs: 50 });
  await assert.rejects(c.status(), code('unreachable'));
  await assert.rejects(c.readSave(), code('unreachable'));
  await assert.rejects(c.writeSave(new Uint8Array(1), ETAG), code('unreachable'));
  assert.equal(app.calls.length, 0);
});

test('every request goes to http://127.0.0.1:<port>/v1/… with no credentials', async () => {
  const app = fakeApp();
  const c = await connected(app);
  await c.status();
  await c.readSave();
  await c.writeSave(new Uint8Array([9]), ETAG);
  assert.deepEqual(app.calls.map((x) => x.url), [
    'http://127.0.0.1:48620/v1/status', 'http://127.0.0.1:48620/v1/status',
    'http://127.0.0.1:48620/v1/save', 'http://127.0.0.1:48620/v1/save',
  ]);
  for (const { init } of app.calls) {
    assert.notEqual(init.credentials, 'include');
    assert.equal('mode' in init, false);
    assert.equal('targetAddressSpace' in init, false);
  }
});

test('status returns the JSON from the kept port', async () => {
  const c = await connected(fakeApp());
  assert.equal((await c.status()).save.etag, ETAG);
});

test('status throws unreachable when the kept port stops answering', async () => {
  let up = true;
  const base = fakeApp();
  const c = createCompanion({ fetch: (u, i) => (up ? base.fetch(u, i) : Promise.reject(new TypeError('x'))), timeoutMs: 20 });
  await c.find();
  up = false;
  await assert.rejects(c.status(), code('unreachable'));
});

test('readSave returns the bytes and the ETag header', async () => {
  const c = await connected(fakeApp());
  const r = await c.readSave();
  assert.deepEqual([...r.bytes], [1, 2, 3, 4]);
  assert.ok(r.bytes instanceof Uint8Array);
  assert.equal(r.etag, ETAG);
});

test('readSave throws no-save on 404', async () => {
  const c = await connected(fakeApp({ save: null }));
  await assert.rejects(c.readSave(), code('no-save'));
});

test('writeSave sends PUT with If-Match and the bytes, and returns etag and backup', async () => {
  const app = fakeApp();
  const c = await connected(app);
  const bytes = new Uint8Array([7, 8, 9]);
  const r = await c.writeSave(bytes, ETAG);
  assert.deepEqual(r, { etag: ETAG2, backup: 'C:\\b\\x.sav' });
  const put = app.calls.at(-1);
  assert.equal(put.init.method, 'PUT');
  assert.equal(put.init.headers['If-Match'], ETAG);
  assert.equal(put.init.body, bytes);
});

test('writeSave maps each refusal to its code', async () => {
  const cases = [[423, 'game-running'], [409, 'changed'], [404, 'no-save'], [400, 'not-a-setups-save']];
  for (const [status, err] of cases) {
    const c = await connected(fakeApp({ onPut: () => json(status, { error: err }) }));
    await assert.rejects(c.writeSave(new Uint8Array(1), ETAG), code(err));
  }
  const c500 = await connected(fakeApp({ onPut: () => json(500, { error: 'failed', reason: 'disk is full' }) }));
  await assert.rejects(c500.writeSave(new Uint8Array(1), ETAG),
    (e) => e.code === 'failed' && e.message.includes('disk is full') && e.reason === 'disk is full');
  const c428 = await connected(fakeApp({ onPut: () => json(428, { error: 'no-if-match' }) }));
  await assert.rejects(c428.writeSave(new Uint8Array(1), ETAG), code('no-if-match'));
  // an answer that is none of these: failed, with no reason
  const c502 = await connected(fakeApp({ onPut: () => new Response('bad gateway', { status: 502 }) }));
  await assert.rejects(c502.writeSave(new Uint8Array(1), ETAG), (e) => e.code === 'failed' && e.reason === undefined);
});

test('the app\'s 500 carries its reason on every request', async () => {
  const failed = (reason) => json(500, { error: 'failed', reason });
  // readSave
  let up = true;
  const base = fakeApp();
  const c = createCompanion({
    fetch: (u, i) => (up || !u.endsWith('/v1/save') ? base.fetch(u, i) : Promise.resolve(failed('Access is denied.'))),
    timeoutMs: 50,
  });
  await c.find();
  up = false;
  await assert.rejects(c.readSave(), (e) => e.code === 'failed' && e.reason === 'Access is denied.');
  // status, once connected
  let statusFails = false;
  const s = createCompanion({
    fetch: (u, i) => (statusFails ? Promise.resolve(failed('cannot list processes')) : base.fetch(u, i)),
    timeoutMs: 50,
  });
  await s.find();
  statusFails = true;
  await assert.rejects(s.status(), (e) => e.code === 'failed' && e.reason === 'cannot list processes');
  // find: the app answered, so its port is kept
  const f = createCompanion({ fetch: async () => failed('cannot list processes'), timeoutMs: 50 });
  await assert.rejects(f.find(), (e) => e.code === 'failed' && e.reason === 'cannot list processes');
  assert.equal(f.port, 48620);
  // a 500 that is not the app's: not the app
  const other = createCompanion({ fetch: async () => new Response('oops', { status: 500 }), timeoutMs: 50 });
  await assert.rejects(other.find(), code('unreachable'));
  assert.equal(other.port, null);
});

test('writeSave throws unreachable when the network fails', async () => {
  const c = await connected(fakeApp({ onPut: () => { throw new TypeError('Failed to fetch'); } }));
  await assert.rejects(c.writeSave(new Uint8Array(1), ETAG), code('unreachable'));
});

test('saveThrough refuses before reading when the game runs', async () => {
  const app = fakeApp({ status: goodStatus({ game: { running: true } }) });
  const c = await connected(app);
  const before = app.calls.length;
  await assert.rejects(saveThrough(c, (b) => b), code('game-running'));
  const after = app.calls.slice(before);
  assert.equal(after.some((x) => x.url.endsWith('/v1/save')), false);
});

test('saveThrough reads fresh, adds, writes', async () => {
  const app = fakeApp();
  const c = await connected(app);
  let seen;
  const out = new Uint8Array([5, 5]);
  const r = await saveThrough(c, (b) => { seen = b; return out; });
  assert.deepEqual([...seen], [1, 2, 3, 4]);
  const put = app.calls.at(-1);
  assert.equal(put.init.method, 'PUT');
  assert.equal(put.init.body, out);
  assert.equal(put.init.headers['If-Match'], ETAG);
  assert.deepEqual(r, { bytes: out, etag: ETAG2, backup: 'C:\\b\\x.sav' });
});

test('saveThrough reads and adds again once after changed', async () => {
  const reads = [new Uint8Array([1]), new Uint8Array([2])];
  const etags = [ETAG, ETAG2];
  let n = 0;
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const path = new URL(url).pathname;
    const method = init.method ?? 'GET';
    if (path === '/v1/status') return json(200, goodStatus());
    if (method === 'GET') { const i = n++; return new Response(reads[i], { headers: { ETag: etags[i] } }); }
    return calls.filter((x) => x.init.method === 'PUT').length === 1
      ? json(409, { error: 'changed' }) : json(200, { etag: ETAG2, backup: 'p' });
  };
  const c = createCompanion({ fetch, timeoutMs: 50 });
  await c.find();
  const added = [];
  const r = await saveThrough(c, (b) => { added.push([...b]); return new Uint8Array([...b, 9]); });
  assert.deepEqual(added, [[1], [2]]);
  const puts = calls.filter((x) => x.init.method === 'PUT');
  assert.equal(puts.length, 2);
  assert.equal(puts[1].init.headers['If-Match'], ETAG2);
  assert.deepEqual([...r.bytes], [2, 9]);
});

test('saveThrough gives up after a second changed', async () => {
  const app = fakeApp({ onPut: () => json(409, { error: 'changed' }) });
  const c = await connected(app);
  await assert.rejects(saveThrough(c, (b) => b), code('changed'));
  assert.equal(app.calls.filter((x) => x.init.method === 'PUT').length, 2);
});

test('permissionState', async () => {
  const asked = [];
  const ok = { query: async (d) => { asked.push(d); return { state: 'granted' }; } };
  assert.equal(await permissionState(ok), 'granted');
  assert.deepEqual(asked, [{ name: 'loopback-network' }]);
  assert.equal(await permissionState({ query: async () => ({ state: 'prompt' }) }), 'prompt');
  assert.equal(await permissionState({ query: async () => ({ state: 'denied' }) }), 'denied');
  assert.equal(await permissionState({ query: async () => { throw new TypeError('unknown name'); } }), 'unknown');
  assert.equal(await permissionState(undefined), 'unknown');
});

/** A PermissionStatus whose state the test sets and whose change event it fires. */
function fakePermission(state) {
  const status = new EventTarget();
  status.state = state;
  const asked = [];
  const permissions = { query: async (d) => { asked.push(d); return status; } };
  const to = (next) => { status.state = next; status.dispatchEvent(new Event('change')); };
  return { permissions, to, asked, status };
}

test('watchPermission reports each change of the permission until stopped', async () => {
  const p = fakePermission('prompt');
  const seen = [];
  const stop = await watchPermission(p.permissions, (s) => seen.push(s));
  assert.deepEqual(p.asked, [{ name: 'loopback-network' }]);
  p.to('granted');
  p.to('denied');
  p.to('something-new');
  stop();
  p.to('granted');
  assert.deepEqual(seen, ['granted', 'denied', 'unknown']);
  // a browser that does not know the permission: nothing to watch
  assert.equal(await watchPermission({ query: async () => { throw new TypeError('unknown name'); } }, () => {}), null);
  assert.equal(await watchPermission(undefined, () => {}), null);
  // an answer that cannot be listened to
  assert.equal(await watchPermission({ query: async () => ({ state: 'prompt' }) }, () => {}), null);
});

test('connectFailure: what a failed Connect means', () => {
  const f = (code, before, after, click = true) => connectFailure({ code, click, before, after });
  assert.equal(f('too-old', 'granted', null), 'old');
  assert.equal(f('too-old', 'granted', null, false), 'old');
  // on load nothing is said
  assert.equal(f('unreachable', 'granted', 'granted', false), 'idle');
  // the browser's prompt still open after the search gave up: asking, not a missing app
  assert.equal(f('unreachable', 'prompt', 'prompt'), 'asking');
  // Block or Allow answered while the search ran
  assert.equal(f('unreachable', 'prompt', 'denied'), 'blocked');
  assert.equal(f('unreachable', 'prompt', 'granted'), 'retry');
  // allowed before, or a browser without the permission: the app did not answer
  assert.equal(f('unreachable', 'granted', 'granted'), 'missing');
  assert.equal(f('unreachable', 'unknown', 'unknown'), 'missing');
});

test('saveChanged: the file named by the status is not the one last read', () => {
  const st = (found, etag) => goodStatus({ save: found ? { found: true, etag } : { found: false } });
  assert.equal(saveChanged(st(true, ETAG), ETAG), false);
  assert.equal(saveChanged(st(true, ETAG2), ETAG), true);
  assert.equal(saveChanged(st(false), null), false); // still no file
  assert.equal(saveChanged(st(false), ETAG), true); // the file is gone
  assert.equal(saveChanged(st(true, ETAG), null), true); // a file now
  assert.equal(saveChanged(st(true, ETAG), undefined), true); // nothing read yet
  assert.equal(saveChanged(st(false), undefined), true);
});

test('refusalText: a sentence for each refusal', () => {
  const t = (c, reason) => refusalText(new CompanionError(c, undefined, reason));
  assert.equal(t('game-running'), 'Not saved: the game is running. Close the game and press Save again.');
  assert.equal(t('changed'), 'Not saved: something else changed the game\'s setups file during the save. Press Save again.');
  assert.equal(t('no-save'), 'Not saved: the game has no setups file yet. Save one setup in the game first.');
  assert.equal(t('not-a-setups-save'), 'Not saved: the app did not accept the file as a setups save.');
  assert.equal(t('failed', 'Access is denied.'), 'Not saved: Access is denied.');
  assert.equal(t('failed'), 'Not saved: failed');
  assert.equal(t('no-if-match'), 'Not saved: no-if-match');
  // not the app's refusal (the page's own check of the file): its message
  assert.equal(refusalText(new Error('the file is damaged')), 'Not saved: the file is damaged');
});

// ------------------------------------------------------------------ the recorded drives

const INDEX = { now: 5000000, recording: true, keepSeconds: 900,
  stretches: [{ id: 3, firstTime: 10, lastTime: 20, records: 4, startedAt: '2026-12-07T10:00:00Z', static: 'AAAA' }] };

/** A fetch that is the app on 48620, with the two telemetry paths as `telemetry` answers them. */
function telemetryApp(telemetry) {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url, init });
    const u = new URL(url);
    if (u.pathname === '/v1/status') return json(200, goodStatus());
    return telemetry(u, init);
  };
  return { fetch, calls };
}

/** A body that arrives in these pieces, with its length announced. */
const chunked = (pieces, status = 200) => {
  const total = pieces.reduce((s, p) => s + p.length, 0);
  const body = new ReadableStream({
    start(c) { for (const p of pieces) c.enqueue(new Uint8Array(p)); c.close(); },
  });
  return new Response(body, { status, headers: { 'Content-Length': String(total), 'Content-Type': 'application/octet-stream' } });
};

test('telemetryIndex returns the index as the app gives it', async () => {
  const app = telemetryApp(u => (u.pathname === '/v1/telemetry' ? json(200, INDEX) : json(404, { error: 'not-found' })));
  const c = await connected(app);
  assert.deepEqual(await c.telemetryIndex(), INDEX);
  assert.equal(app.calls.at(-1).url, 'http://127.0.0.1:48620/v1/telemetry');
});

test('telemetryIndex: an app without the recorder (404) is no-telemetry; before find, unreachable', async () => {
  const c = await connected(telemetryApp(() => json(404, { error: 'not-found' })));
  await assert.rejects(c.telemetryIndex(), code('no-telemetry'));
  const fresh = createCompanion({ fetch: telemetryApp(() => json(200, INDEX)).fetch, timeoutMs: 50 });
  await assert.rejects(fresh.telemetryIndex(), code('unreachable'));
  await assert.rejects(fresh.telemetryRecords({ stretch: 3 }), code('unreachable'));
});

test('telemetryRecords asks for one stretch\'s records, joins the pieces and reports progress', async () => {
  const app = telemetryApp(u => (u.pathname === '/v1/telemetry/records' ? chunked([[1, 2, 3], [4, 5], [6]]) : json(404, {})));
  const c = await connected(app);
  const seen = [];
  const bytes = await c.telemetryRecords({ stretch: 3, from: 10, to: 20, every: 100, onProgress: (got, total) => seen.push([got, total]) });
  assert.equal(app.calls.at(-1).url, 'http://127.0.0.1:48620/v1/telemetry/records?stretch=3&from=10&to=20&every=100');
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual([...bytes], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(seen, [[3, 6], [5, 6], [6, 6]]);
  // from and to left out: the whole stretch; every left out: every record
  await c.telemetryRecords({ stretch: 4 });
  assert.equal(app.calls.at(-1).url, 'http://127.0.0.1:48620/v1/telemetry/records?stretch=4&every=1');
});

test('telemetryRecords: a stretch that is gone is no-stretch, an app without the recorder no-telemetry', async () => {
  const gone = await connected(telemetryApp(() => json(404, { error: 'no-stretch' })));
  await assert.rejects(gone.telemetryRecords({ stretch: 3, every: 1 }), code('no-stretch'));
  const old = await connected(telemetryApp(() => json(404, { error: 'not-found' })));
  await assert.rejects(old.telemetryRecords({ stretch: 3, every: 1 }), code('no-telemetry'));
  const failed = await connected(telemetryApp(() => json(500, { error: 'failed', reason: 'out of memory' })));
  await assert.rejects(failed.telemetryRecords({ stretch: 3 }), e => e.code === 'failed' && e.reason === 'out of memory');
  const lost = await connected(telemetryApp(() => { throw new TypeError('Failed to fetch'); }));
  await assert.rejects(lost.telemetryRecords({ stretch: 3 }), code('unreachable'));
});

test('PORTS, PROTOCOL and APP_NAME', () => {
  assert.deepEqual(PORTS, [48620, 48621, 48622]);
  assert.equal(PROTOCOL, 1);
  assert.equal(APP_NAME, 'acr-car-lab-companion');
});

test('servedFromThisPc: only names of this computer', () => {
  for (const h of ['localhost', 'LOCALHOST', 'app.localhost', '127.0.0.1', '127.1.2.3', '[::1]', '::1']) assert.equal(servedFromThisPc(h), true, h);
  for (const h of [undefined, null, '', 'example.com', 'localhost.example.com', '127.example.com', '127.0.0.1.example.com', '192.168.1.5', '10.0.0.1', 'acr-car-lab.example']) assert.equal(servedFromThisPc(h), false, String(h));
});

test('connectsOnLoad: a granted or unknown permission, and a prompt only where the browser never asks', () => {
  assert.equal(connectsOnLoad('granted', 'example.com'), true);
  assert.equal(connectsOnLoad('unknown', 'example.com'), true);
  assert.equal(connectsOnLoad('prompt', 'example.com'), false);
  assert.equal(connectsOnLoad('prompt', 'localhost'), true);
  assert.equal(connectsOnLoad('prompt', '127.0.0.1'), true);
  assert.equal(connectsOnLoad('denied', 'localhost'), false);
  assert.equal(connectsOnLoad('denied', 'example.com'), false);
  assert.equal(connectsOnLoad(undefined, 'localhost'), false);
});

test('drive round 137: version() is null before a status, the text after find, and follows the latest status', async () => {
  const app = fakeApp({ status: goodStatus({ version: ' 0.2.1 ' }) });
  const c = createCompanion({ fetch: app.fetch, timeoutMs: 50 });
  assert.equal(c.version(), null);
  await c.find();
  assert.equal(c.version(), '0.2.1');
  const other = fakeApp({ status: goodStatus({ version: '0.3.0' }) });
  const c2 = createCompanion({ fetch: other.fetch, timeoutMs: 50 });
  await c2.find();
  assert.equal(c2.version(), '0.3.0');
});

test('drive round 137: a later status() answer replaces the version; one without a version makes it null', async () => {
  let status = goodStatus({ version: '0.2.1' });
  const fetch = async url => new Response(JSON.stringify(status), { status: 200, headers: { 'content-type': 'application/json' } });
  const c = createCompanion({ fetch, timeoutMs: 50 });
  await c.find();
  assert.equal(c.version(), '0.2.1');
  status = goodStatus({ version: '0.2.2' });
  await c.status();
  assert.equal(c.version(), '0.2.2');
  const { version, ...none } = goodStatus();
  status = none;
  await c.status();
  assert.equal(c.version(), null);
  status = goodStatus({ version: 5 });
  await c.status();
  assert.equal(c.version(), null);
});
