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

/** The refusals of PUT /v1/save, by status. Anything else is 'failed'. */
const REFUSALS = { 423: 'game-running', 409: 'changed', 428: 'no-if-match', 404: 'no-save', 400: 'not-a-setups-save' };

/** The browser permission a page needs to reach apps on this PC (Chrome's Local Network Access). */
const PERMISSION = 'loopback-network';

/**
 * code: 'unreachable' | 'too-old' | 'game-running' | 'changed' | 'no-if-match' | 'no-save' |
 * 'not-a-setups-save' | 'failed'. reason: for 'failed', what the app said went wrong, when it said.
 */
export class CompanionError extends Error {
  constructor(code, message, reason) {
    super(message ?? code);
    this.name = 'CompanionError';
    this.code = code;
    this.reason = reason;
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

/** The app's own failure (500 `{ "error": "failed", "reason": … }`), as an error; else null. */
function appFailure(res, message) {
  const body = res.status === 500 ? parseJson(res.bytes) : null;
  if (!body || body.error !== 'failed') return null;
  const reason = typeof body.reason === 'string' && body.reason ? body.reason : undefined;
  return new CompanionError('failed', reason ? `${message}: ${reason}` : message, reason);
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
      const failure = appFailure(res, 'The companion app could not report its status');
      if (failure) {
        port = candidate; // it is the app: it answered, and can be asked again
        throw failure;
      }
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
    const res = await request('/v1/status', {}, timeoutMs);
    const body = appStatus(res);
    if (body) return body;
    throw appFailure(res, 'The companion app could not report its status')
      ?? new CompanionError('unreachable', 'Not the companion app');
  }

  async function readSave() {
    const res = await request('/v1/save', {}, TRANSFER_TIMEOUT_MS);
    if (res.status === 404) throw new CompanionError('no-save', 'There is no save file');
    if (res.status !== 200 || !res.etag) {
      throw appFailure(res, 'The companion app could not read the save')
        ?? new CompanionError('failed', `Unexpected answer ${res.status}`);
    }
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
    throw appFailure(res, 'The companion app could not write the save')
      ?? new CompanionError('failed', 'The companion app could not write the save');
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

const known = state => (state === 'granted' || state === 'prompt' || state === 'denied' ? state : 'unknown');

/** permissions: navigator.permissions (may be undefined). -> 'granted' | 'prompt' | 'denied' | 'unknown' */
export async function permissionState(permissions) {
  try {
    return known((await permissions.query({ name: PERMISSION })).state);
  } catch {
    return 'unknown'; // no Permissions API, or this browser does not know the name
  }
}

/**
 * Call onChange(state) each time the browser's answer for the same permission changes (the
 * visitor answers the prompt, or changes it in the site settings). -> a function that stops
 * listening, or null when the browser does not know the permission.
 */
export async function watchPermission(permissions, onChange) {
  let status;
  try {
    status = await permissions.query({ name: PERMISSION });
  } catch {
    return null;
  }
  if (typeof status?.addEventListener !== 'function') return null;
  const listener = () => onChange(known(status.state));
  status.addEventListener('change', listener);
  return () => status.removeEventListener('change', listener);
}

/**
 * What a Connect that ended 'unreachable' or 'too-old' means. before, after: permissionState
 * before the search and after it (after: read only for a click). Chrome asks on the first request
 * and holds or fails it while its prompt is open, so an open prompt looks like no app.
 * -> 'old' | 'idle' (on load, nothing is said) | 'blocked' | 'asking' (the prompt is still open)
 *  | 'retry' (Allow was pressed during the search) | 'missing'
 */
export function connectFailure({ code, click, before, after }) {
  if (code === 'too-old') return 'old';
  if (!click) return 'idle';
  if (after === 'denied') return 'blocked';
  if (after === 'granted' && before === 'prompt') return 'retry';
  if (after === 'prompt') return 'asking';
  return 'missing';
}

/**
 * Whether the app's status names another save file than the one last read. etag: the last read
 * file's, null when there was none, undefined when nothing was read.
 */
export function saveChanged(status, etag) {
  return (status.save?.found ? status.save.etag : null) !== etag;
}

/** The page's message for a save that did not happen (not for 'unreachable': the app is gone). */
export function refusalText(e) {
  if (!(e instanceof CompanionError)) return `Not saved: ${e.message}`;
  const text = {
    'game-running': 'Not saved: the game is running. Close the game and press Save again.',
    changed: 'Not saved: something else changed the game\'s setups file during the save. Press Save again.',
    'no-save': 'Not saved: the game has no setups file yet. Save one setup in the game first.',
    'not-a-setups-save': 'Not saved: the app did not accept the file as a setups save.',
  }[e.code];
  if (text) return text;
  if (e.code === 'failed' && e.reason) return `Not saved: ${e.reason}`;
  return `Not saved: ${e.code}`;
}
