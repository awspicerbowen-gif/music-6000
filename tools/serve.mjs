// Serves the project folder on a loopback port, for the checks in this folder. Not for real use:
// `npm start` is the way to try the app by hand.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { root } from './chrome.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

/* rewrite(urlPath, text) may return changed text for a file, or nothing to leave it alone.
   extra maps a URL path to a function returning { type, body } for a file that does not exist on disk. */
export function serveProject({ rewrite = null, extra = {} } = {}) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://app');
    let p = decodeURIComponent(u.pathname);
    if (p === '/') p = '/index.html';
    const headers = { 'Cache-Control': 'no-store' };
    if (extra[p]) {
      const made = extra[p]();
      res.writeHead(200, { ...headers, 'Content-Type': made.type });
      return res.end(made.body);
    }
    const file = path.join(root, p);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, headers);
      return res.end('not found');
    }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    let body = fs.readFileSync(file);
    if (rewrite && /^text\//.test(type)) {
      const changed = rewrite(p, body.toString('utf8'));
      if (typeof changed === 'string') body = Buffer.from(changed);
    }
    res.writeHead(200, { ...headers, 'Content-Type': type });
    return res.end(body);
  });
  return {
    listen: () => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port))),
    close: () => new Promise((ok) => server.close(ok)),
  };
}
