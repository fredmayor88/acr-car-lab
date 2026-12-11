// Client for the companion app: a small Windows program that lets the page read and write the
// game's save file, and read the driving it recorded, over plain HTTP on 127.0.0.1. Self-contained on purpose: `fetch` is given,
// nothing is imported from the page (only the pure appVersionText of the drive file's module), so it runs in Node tests with a fake app. The messages a
// visitor can read go through tr, from js/i18n.js: those of the errors the page shows as they are, and
// refusalText's; the others are only told apart by their code and never shown.
//
// No request sets `mode`, `credentials` or `targetAddressSpace`: the browser's defaults are what
// the app's CORS answer was written for.

import { sentences, tr } from '../i18n.js';
import { appVersionText } from './drivefile.js';

export const PORTS = [48620, 48621, 48622];
export const PROTOCOL = 1;
export const APP_NAME = 'acr-car-lab-companion';

/** Reads and writes are not the search for the app, so they get a generous fixed limit. */
const TRANSFER_TIMEOUT_MS = 10000;
/** A drive's records: 20 minutes of them are about 324 MB (15 minutes, with app 0.2.0: about 245 MB). The limit
 *  covers the whole transfer, so it grows with the size: 5 minutes for 245 MB became 7 minutes for 324 MB. */
const RECORDS_TIMEOUT_MS = 7 * 60 * 1000;

/** The refusals of PUT /v1/save, by status. Anything else is 'failed'. */
const REFUSALS = { 423: 'game-running', 409: 'changed', 428: 'no-if-match', 404: 'no-save', 400: 'not-a-setups-save' };

/** The browser permission a page needs to reach apps on this PC (Chrome's Local Network Access). */
const PERMISSION = 'loopback-network';

/**
 * code: 'unreachable' | 'too-old' | 'game-running' | 'changed' | 'no-if-match' | 'no-save' |
 * 'not-a-setups-save' | 'no-telemetry' (an app without the recorder) | 'no-stretch' (the
 * recording asked for is no longer kept) | 'failed'. reason: for 'failed', what the app said went
 * wrong, when it said.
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

/**
 * A GET whose body is read as it arrives, with onProgress(received, total) after each piece
 * (total: the announced length, 0 when there was none). The time limit covers the whole body.
 * Resolves to { status, bytes }; rejects on a network failure or timeout.
 */
async function download(fetch, port, path, ms, onProgress) {
  const ctl = new AbortController();
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => { ctl.abort(); reject(new Error('timeout')); }, ms);
  });
  const work = (async () => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { signal: ctl.signal });
    if (res.status !== 200 || !res.body) return { status: res.status, bytes: new Uint8Array(await res.arrayBuffer()) };
    const total = Number(res.headers.get('Content-Length')) || 0;
    // into one buffer of the announced size: a large drive is never held twice
    let out = new Uint8Array(total), received = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (received + value.byteLength > out.byteLength) {
        const grown = new Uint8Array(Math.max(received + value.byteLength, 2 * out.byteLength));
        grown.set(out.subarray(0, received));
        out = grown;
      }
      out.set(value, received);
      received += value.byteLength;
      onProgress?.(received, total);
    }
    return { status: 200, bytes: received === out.byteLength ? out : out.slice(0, received) };
  })();
  work.catch(() => {});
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
  let appVersion = null; // the version in the latest status answer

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
      const failure = appFailure(res, tr('The companion app could not report its status'));
      if (failure) {
        port = candidate; // it is the app: it answered, and can be asked again
        throw failure;
      }
      if (!status) continue; // another program, or an app that does not accept this page
      if (!(status.protocol >= PROTOCOL)) {
        throw new CompanionError('too-old', 'The companion app is too old for this page');
      }
      port = candidate;
      appVersion = appVersionText(status.version);
      return status;
    }
    throw new CompanionError('unreachable', 'The companion app was not found');
  }

  async function status() {
    const res = await request('/v1/status', {}, timeoutMs);
    const body = appStatus(res);
    if (body) {
      appVersion = appVersionText(body.version);
      return body;
    }
    throw appFailure(res, tr('The companion app could not report its status'))
      ?? new CompanionError('unreachable', 'Not the companion app');
  }

  async function readSave() {
    const res = await request('/v1/save', {}, TRANSFER_TIMEOUT_MS);
    if (res.status === 404) throw new CompanionError('no-save', 'There is no save file');
    if (res.status !== 200 || !res.etag) {
      throw appFailure(res, tr('The companion app could not read the save'))
        ?? new CompanionError('failed', tr('Unexpected answer {0}', res.status));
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

  /**
   * The recorded driving the app keeps: { now, recording, keepSeconds, stretches: [{ id,
   * firstTime, lastTime, records, startedAt, static }] } (times in µs on the app's clock).
   */
  async function telemetryIndex() {
    const res = await request('/v1/telemetry', {}, TRANSFER_TIMEOUT_MS);
    if (res.status === 404) throw new CompanionError('no-telemetry', 'The companion app keeps no recordings');
    const body = res.status === 200 ? parseJson(res.bytes) : null;
    if (body && Array.isArray(body.stretches)) return body;
    throw appFailure(res, 'The companion app could not list its recordings')
      ?? new CompanionError('failed', `Unexpected answer ${res.status}`);
  }

  /**
   * One stretch's 808-byte records, from `from` to `to` (µs; left out: its start, its end),
   * every `every`-th. onProgress(received, total) while they arrive. -> Uint8Array
   */
  async function telemetryRecords({ stretch, from, to, every = 1, onProgress } = {}) {
    const q = new URLSearchParams({ stretch: String(stretch) });
    if (from != null) q.set('from', String(from));
    if (to != null) q.set('to', String(to));
    q.set('every', String(every));
    let res;
    try {
      res = await download(fetch, kept(), `/v1/telemetry/records?${q}`, RECORDS_TIMEOUT_MS, onProgress);
    } catch (e) {
      if (e instanceof CompanionError) throw e;
      throw new CompanionError('unreachable', 'The companion app did not answer');
    }
    if (res.status === 200) return res.bytes;
    if (res.status === 404) {
      throw parseJson(res.bytes)?.error === 'no-stretch'
        ? new CompanionError('no-stretch', 'That recording is no longer kept')
        : new CompanionError('no-telemetry', 'The companion app keeps no recordings');
    }
    throw appFailure(res, 'The companion app could not hand over the recording')
      ?? new CompanionError('failed', `Unexpected answer ${res.status}`);
  }

  return { find, status, readSave, writeSave, telemetryIndex, telemetryRecords, version: () => appVersion, get port() { return port; } };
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

/** Is the page served from this PC: localhost, a name under .localhost, a 127.x.x.x address, or ::1? There the
 *  browser reaches the app without asking, so the permission stays 'prompt' for ever. */
export function servedFromThisPc(hostname) {
  if (typeof hostname !== 'string') return false;
  const h = hostname.toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || h === '::1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** May a page that connected before look for the app on load, without a click? `state` is permissionState's
 *  result. Granted or unknown: yes. Prompt: only when served from this PC (elsewhere a request would open the
 *  browser's question without a click). Denied or anything else: no. */
export function connectsOnLoad(state, hostname) {
  if (state === 'granted' || state === 'unknown') return true;
  return state === 'prompt' && servedFromThisPc(hostname);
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
  if (!(e instanceof CompanionError)) return tr('Not saved: {0}', e.message);
  const text = {
    'game-running': sentences(tr('Not saved: the game is running.'), tr('Close the game and press Save again.')),
    changed: sentences(tr('Not saved: something else changed the game\'s setups file during the save.'),
      tr('Press Save again.')),
    'no-save': sentences(tr('Not saved: the game has no setups file yet.'), tr('Save one setup in the game first.')),
    'not-a-setups-save': tr('Not saved: the app did not accept the file as a setups save.'),
  }[e.code];
  if (text) return text;
  // the app's own reason and the code go in as they are: they are not the page's words
  if (e.code === 'failed' && e.reason) return tr('Not saved: {0}', e.reason);
  return tr('Not saved: {0}', e.code);
}
