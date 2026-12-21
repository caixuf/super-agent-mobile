import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.jpg': 'image/jpeg' };
createServer(async (req, res) => {
  const p = req.url === '/' ? 'index.html' : req.url.slice(1);
  try { const body = await readFile(join('dist', p)); res.writeHead(200, { 'Content-Type': types[extname(p)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end('not found'); }
}).listen(5173, '127.0.0.1', () => console.log('http://127.0.0.1:5173'));
