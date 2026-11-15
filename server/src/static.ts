import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/**
 * The file under `root` that a request path names, or null when it names nothing servable (a folder, a missing file, or a
 * path that leaves `root`). Pure apart from the two file system checks, which tests replace.
 */
export function resolveStatic(root: string, urlPath: string, isFile: (p: string) => boolean = (p) => fs.existsSync(p) && fs.statSync(p).isFile()): string | null {
  let rel: string;
  try {
    rel = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  } catch {
    return null;
  }
  const base = path.resolve(root);
  const file = path.resolve(base, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
  if (file !== base && !file.startsWith(base + path.sep)) return null;
  return isFile(file) ? file : null;
}

/**
 * Serves the built web app (`web/dist`) from this server, so `npm start` runs the whole console on one port. Only GET, and
 * only after every API route: a path that names no file gets index.html (the app keeps its place in the URL hash).
 * Vite's hashed files under /assets/ never change, so they may be cached; index.html is always fetched again.
 */
export function registerStatic(app: FastifyInstance, root: string): void {
  const index = path.join(root, 'index.html');
  app.get('/*', async (req, reply) => {
    const url = req.raw.url ?? '/';
    if (url.startsWith('/api/') || url === '/ws') return reply.callNotFound();
    const file = resolveStatic(root, url) ?? index;
    const immutable = file !== index && url.startsWith('/assets/');
    void reply.header('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-store');
    void reply.type(TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    return reply.send(fs.createReadStream(file));
  });
}
