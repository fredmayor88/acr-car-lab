// Local development server for the Setups tab: serves this repo at /, and the local save file
// at /__save (read only), so the page can be tried with your own setups and without the file
// picker (open http://localhost:8123/lancia-stratos/setups/?dev). Never used by the deployed site.
//
//   node tools/devserver.mjs [port]
import { createServer } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const PORT = Number(process.argv[2] || 8123);
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (url === '/__save') { // read only: the dev page can list the setups but never writes
    const f = join(process.env.LOCALAPPDATA || '', 'acr/Saved/SaveGames/CarSetupsDataSaveSlot.sav');
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' });
    return createReadStream(f).pipe(res);
  }
  let file = join(ROOT, normalize(url));
  try { if (statSync(file).isDirectory()) file = join(file, 'index.html'); } catch { res.writeHead(404); return res.end(); }
  const size = statSync(file).size;
  const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  const head = { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
  if (range) {
    const a = Number(range[1]), b = range[2] ? Number(range[2]) : size - 1;
    res.writeHead(206, { ...head, 'content-range': `bytes ${a}-${b}/${size}`, 'content-length': b - a + 1 });
    createReadStream(file, { start: a, end: b }).pipe(res);
  } else {
    res.writeHead(200, { ...head, 'content-length': size });
    createReadStream(file).pipe(res);
  }
}).listen(PORT, () => console.log(`http://localhost:${PORT}/lancia-stratos/setups/?dev`));
