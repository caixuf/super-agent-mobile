import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg' };
createServer(async (req, res) => {
  const p = req.url === '/' ? 'index.html' : decodeURIComponent(req.url.split('?')[0].slice(1));
  const file = resolve('dist', p);
  if (file !== resolve('dist') && !file.startsWith(resolve('dist') + sep)) {
    res.writeHead(403); res.end('forbidden'); return;
  }
  try { const body = await readFile(file); res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end('not found'); }
}).listen(5173, '127.0.0.1', () => console.log('http://127.0.0.1:5173'));
