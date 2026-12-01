// The browser's own storage (IndexedDB) for the Setups tab: the save file the player opened,
// kept until they open another or close it, so it is still there after a visit to another page
// or a reload. Nothing leaves the browser.

const DB = 'acr-car-lab-setups', STORE = 'files';

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req?.result); };
    t.onerror = t.onabort = () => { db.close(); reject(t.error); };
  });
}

export const get = key => tx('readonly', s => s.get(key));
export const put = (key, value) => tx('readwrite', s => s.put(value, key));
export const remove = key => tx('readwrite', s => s.delete(key));

// The page's earlier store (the save folder link and a copy of the game data, both gone): cleared
// once, so it does not sit in the browser for nothing.
export const clearOld = () => new Promise(resolve => {
  const r = indexedDB.deleteDatabase('acr-car-lab');
  r.onsuccess = r.onerror = r.onblocked = () => resolve();
});
