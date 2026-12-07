// Client for the companion app: a small Windows program that lets the page read and write the
// game's save file over plain HTTP on 127.0.0.1. Self-contained on purpose: `fetch` is given,
// nothing is imported from the page, so it runs in Node tests with a fake app.
//
// No request sets `mode`, `credentials` or `targetAddressSpace`: the browser's defaults are what
// the app's CORS answer was written for.

export const PORTS = [48620, 48621, 48622];
export const PROTOCOL = 1;
export const APP_NAME = 'acr-car-lab-companion';

/** Reads and writes are not the search for the app, so they get a generous fixed limit. */
const TRANSFER_TIMEOUT_MS = 10000;

/** The refusals of PUT /v1/save, by status. Anything else (428 included) is 'failed'. */
const REFUSALS = { 423: 'game-running', 409: 'changed', 404: 'no-save', 400: 'not-a-setups-save' };

/** code: 'unreachable' | 'too-old' | 'game-running' | 'changed' | 'no-save' | 'not-a-setups-save' | 'failed' */
export class CompanionError extends Error {
  constructor(code, message) {
    super(message ?? code);
    this.name = 'CompanionError';
    this.code = code;
  }
}

/**
 * One request with a hard time limit that also covers reading the body. The timer is always
 * cleared, so nothing keeps the process alive after the request settles. Resolves to
 * { status, etag, bytes }; rejects on a network failure or timeout.
 */
async function call(fetch, port, path, init, ms) {
  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error('timeout')); }, ms);
  });
  // Raced, not just aborted: a fetch that ignores its signal must still be given up on.
  const work = (async () => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, signal: ctl.signal });
    return { status: res.status, etag: res.headers.get('ETag'), bytes: new Uint8Array(await res.arrayBuffer()) };
  })();
  work.catch(() => {}); // if the timeout wins, the late rejection is not an unhandled one
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(bytes) {
  try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
}

/** The status JSON when this answer is the app's, else null. */
function appStatus(res) {
  if (res.status !== 200) return null;
  const body = parseJson(res.bytes);
  return body && body.name === APP_NAME ? body : null;
}

/** fetch: the browser's; timeoutMs: per request to one port while looking for the app. */
export function createCompanion({ fetch, timeoutMs = 1000 }) {
  let port = null;

  const kept = () => {
    if (port === null) throw new CompanionError('unreachable', 'Not connected to the companion app');
    return port;
  };

  /** A request on the kept port; a network failure or timeout is 'unreachable'. */
  async function request(path, init, ms) {
    try {
      return await call(fetch, kept(), path, init, ms);
    } catch (e) {
      if (e instanceof CompanionError) throw e;
      throw new CompanionError('unreachable', 'The companion app did not answer');
    }
  }

  async function find() {
    for (const candidate of PORTS) {
      let res;
      try {
        res = await call(fetch, candidate, '/v1/status', {}, timeoutMs);
      } catch {
        continue;
      }
      const status = appStatus(res);
      if (!status) continue; // another program, or an app that does not accept this page
      if (!(status.protocol >= PROTOCOL)) {
        throw new CompanionError('too-old', 'The companion app is too old for this page');
      }
      port = candidate;
      return status;
    }
    throw new CompanionError('unreachable', 'The companion app was not found');
  }

  async function status() {
    const body = appStatus(await request('/v1/status', {}, timeoutMs));
    if (!body) throw new CompanionError('unreachable', 'Not the companion app');
    return body;
  }

  async function readSave() {
    const res = await request('/v1/save', {}, TRANSFER_TIMEOUT_MS);
    if (res.status === 404) throw new CompanionError('no-save', 'There is no save file');
    if (res.status !== 200 || !res.etag) throw new CompanionError('failed', `Unexpected answer ${res.status}`);
    return { bytes: res.bytes, etag: res.etag };
  }

  async function writeSave(bytes, etag) {
    const res = await request('/v1/save', { method: 'PUT', headers: { 'If-Match': etag }, body: bytes }, TRANSFER_TIMEOUT_MS);
    const body = parseJson(res.bytes);
    if (res.status === 200 && body && typeof body.etag === 'string') {
      return { etag: body.etag, backup: body.backup };
    }
    const refusal = REFUSALS[res.status];
    if (refusal) throw new CompanionError(refusal);
    const reason = body?.reason ? `: ${body.reason}` : '';
    throw new CompanionError('failed', `The companion app could not write the save${reason}`);
  }

  return { find, status, readSave, writeSave, get port() { return port; } };
}

/**
 * The save flow: never touch the file while the game runs, always add to a fresh read, and if
 * the file changed between read and write (the game saved, say) redo it once from the new
 * contents. A second change is given up on. add: (bytes: Uint8Array) => Uint8Array.
 * -> { bytes, etag, backup } with `bytes` as written.
 */
export async function saveThrough(companion, add) {
  if ((await companion.status()).game?.running) {
    throw new CompanionError('game-running', 'The game is running');
  }
  for (let attempt = 1; ; attempt++) {
    const read = await companion.readSave();
    const bytes = add(read.bytes);
    try {
      const { etag, backup } = await companion.writeSave(bytes, read.etag);
      return { bytes, etag, backup };
    } catch (e) {
      if (!(e instanceof CompanionError) || e.code !== 'changed' || attempt >= 2) throw e;
    }
  }
}

/** permissions: navigator.permissions (may be undefined). -> 'granted' | 'prompt' | 'denied' | 'unknown' */
export async function permissionState(permissions) {
  try {
    const { state } = await permissions.query({ name: 'loopback-network' });
    return state === 'granted' || state === 'prompt' || state === 'denied' ? state : 'unknown';
  } catch {
    return 'unknown'; // no Permissions API, or this browser does not know the name
  }
}
