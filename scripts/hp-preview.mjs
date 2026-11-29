import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { mockContact, mockPrefix } from '../web/contact-preview.mjs';
import { createSiteRouter } from '../web/routing.mjs';

const root = path.resolve(import.meta.dirname, '../out-preview');
const manifest = JSON.parse(fs.readFileSync(new URL('../.next-hp/preview.json', import.meta.url)));
const site = createSiteRouter(manifest, { preview: true });
const port = Number(process.env.HP_PREVIEW_PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const types = {
  '.css': 'text/css', '.gif': 'image/gif', '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
  '.js': 'application/javascript', '.json': 'application/json', '.pdf': 'application/pdf',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml',
};

function asset(request) {
  const pathname = decodeURIComponent(new URL(request.url).pathname);
  const relative = pathname.slice(1);
  const candidate = path.resolve(root, relative);
  const safePath = !relative.split('/').some((segment) => segment.startsWith('.')) &&
    candidate.startsWith(root + path.sep);
  const stat = safePath && fs.statSync(candidate, { throwIfNoEntry: false });
  const exists = Boolean(stat && stat.isFile());
  const file = exists ? candidate : path.join(root, '404.html');
  return new Response(request.method === 'HEAD' ? null : Readable.toWeb(fs.createReadStream(file)), {
    status: exists ? 200 : 404,
    headers: { 'Content-Type': types[path.extname(file).toLowerCase()] ?? 'application/octet-stream' },
  });
}

http.createServer(async (incoming, outgoing) => {
  try {
    const url = new URL(incoming.url, origin);
    if (url.origin !== origin || incoming.headers.host !== new URL(origin).host) {
      outgoing.writeHead(400).end();
      return;
    }
    const request = new Request(url, { method: incoming.method, headers: incoming.headers });
    if (incoming.method === 'POST') incoming.resume();
    const response = url.pathname.startsWith(mockPrefix + '/')
      ? mockContact(request, url.pathname)
      : await site(request, asset);

    if (!response) {
      incoming.socket.destroy();
      return;
    }
    const headers = Object.fromEntries(response.headers);
    outgoing.writeHead(response.status, { ...headers, 'Cache-Control': 'no-store' });
    if (response.body) await pipeline(Readable.fromWeb(response.body), outgoing);
    else outgoing.end();
  } catch (error) {
    if (!outgoing.headersSent) outgoing.writeHead(error instanceof URIError ? 400 : 500);
    outgoing.end();
    console.error(error.message);
  }
}).listen(port, '127.0.0.1', () => console.log(`Company HP preview: ${origin}/`));
