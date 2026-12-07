import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PORTS, PROTOCOL, APP_NAME, CompanionError, createCompanion, saveThrough, permissionState,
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
    (e) => e.code === 'failed' && e.message.includes('disk is full'));
  const c428 = await connected(fakeApp({ onPut: () => json(428, { error: 'no-if-match' }) }));
  await assert.rejects(c428.writeSave(new Uint8Array(1), ETAG), code('failed'));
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

test('PORTS, PROTOCOL and APP_NAME', () => {
  assert.deepEqual(PORTS, [48620, 48621, 48622]);
  assert.equal(PROTOCOL, 1);
  assert.equal(APP_NAME, 'acr-car-lab-companion');
});
