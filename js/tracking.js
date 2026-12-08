// GoatCounter events, deduped. Same wrapper as gremlin-curve-converter: the script loads
// async, so events raised before it arrives are queued rather than dropped. On page load,
// drain any queued events even if no track() calls happen after goatcounter arrives.
// Each event carries its own page's address (no query, no fragment) as the referrer, so
// GoatCounter's referrer list under an event names the page it happened on, not the previous one.

const seen = new Set();
let queue = [];

export function resetTracking() {
  seen.clear();
  queue = [];
}

/** Test seam: the events still waiting for goatcounter to load. */
export const _queue = () => queue;

export function flush() {
  if (!globalThis.window?.goatcounter?.count) return;
  while (queue.length) globalThis.window.goatcounter.count(queue.shift());
}

export function track(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const event = { path: name, title: name, event: true };
  const loc = globalThis.location;
  if (loc) event.referrer = loc.origin + loc.pathname;
  queue.push(event);
  flush();
}

// Register flush on page load to drain any queued events that never triggered track()
if (globalThis.window && typeof globalThis.window.addEventListener === 'function') {
  globalThis.window.addEventListener('load', flush);
}
