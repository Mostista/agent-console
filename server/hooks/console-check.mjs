// console-check.mjs: agent console helper
// Written into the work folder by the console (setting reviewerRuns); a reviewer runs it as `node console-check.mjs index.html`.
// Serves the folder of the given html file on a free 127.0.0.1 port and opens the page headless with Playwright (the package
// `playwright`, `@playwright/test` or `playwright-core`, found from the work folder or from the console repo's node_modules),
// collects console errors and page errors for 2 seconds and prints one JSON summary. Exit code 0 only when there are no errors.
// Without Playwright (or without a browser) it fetches the HTML with node, reads the <script src> and inline scripts, syntax-checks
// each (new Function, or node --check for modules) and says in `note` that no runtime check was possible.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// Set by the console when it copies this file; CONSOLE_CHECK_REPO overrides it (tests).
const REPO_ROOT = null;
const SETTLE_MS = 2000;
const HARD_LIMIT_MS = 45_000;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.woff2': 'font/woff2',
};

/** Static server over `root`, 127.0.0.1 only, free port. Resolves { server, port }. */
function serve(root) {
  const server = http.createServer((req, res) => {
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    } catch {
      res.writeHead(400).end('bad request');
      return;
    }
    let file = path.resolve(root, '.' + rel);
    if (file !== root && !file.startsWith(root + path.sep)) {
      res.writeHead(403).end('forbidden');
      return;
    }
    try {
      if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
      const body = fs.readFileSync(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

/** The Playwright browser type from the first package that resolves, or null. */
function findChromium(workDir) {
  const roots = [workDir, process.env.CONSOLE_CHECK_REPO, REPO_ROOT, path.dirname(fileURLToPath(import.meta.url))].filter(Boolean);
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    for (const root of roots) {
      try {
        const resolved = createRequire(path.join(root, 'noop.js')).resolve(name, { paths: [root] });
        const mod = createRequire(resolved)(resolved);
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (chromium) return { chromium, from: name };
      } catch {
        // not here
      }
    }
  }
  return null;
}

async function withPlaywright(found, url) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  const browser = await found.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
    });
    page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e).slice(0, 300)));
    page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`.slice(0, 300)));
    await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    const title = await page.title();
    return { title, consoleErrors, pageErrors, failedRequests };
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/** Syntax check of one script's source. Returns an error text or null. Nothing is executed. */
function syntaxError(code, isModule, label) {
  if (!isModule) {
    try {
      new Function(code); // compiles, never runs
      return null;
    } catch (err) {
      return `${label}: ${String(err?.message ?? err).slice(0, 200)}`;
    }
  }
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'console-check-')), 'm.mjs');
  fs.writeFileSync(file, code);
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return r.status === 0 ? null : `${label}: ${(r.stderr || 'syntax error').split('\n').find((l) => /Error/.test(l))?.slice(0, 200) ?? 'syntax error'}`;
}

async function withFetch(baseUrl, pageUrl) {
  const syntaxErrors = [];
  const missing = [];
  const res = await fetch(pageUrl);
  const html = await res.text();
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]?.trim() ?? '';
  const tags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  let scripts = 0;
  for (const m of tags) {
    const attrs = m[1] ?? '';
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase() ?? '';
    if (type && type !== 'module' && !type.includes('javascript')) continue; // json, templates
    const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1] ?? /\bsrc\s*=\s*([^\s>]+)/i.exec(attrs)?.[1];
    scripts++;
    let code = m[2] ?? '';
    let label = 'inline script';
    if (src) {
      label = src;
      let target;
      try {
        target = new URL(src, pageUrl);
      } catch {
        missing.push(src);
        continue;
      }
      if (target.origin !== baseUrl) continue; // external: not fetched
      const r = await fetch(target);
      if (!r.ok) {
        missing.push(`${src} (${r.status})`);
        continue;
      }
      code = await r.text();
    }
    const err = syntaxError(code, type === 'module', label);
    if (err) syntaxErrors.push(err);
  }
  return { title, scripts, syntaxErrors, missing };
}

async function main() {
  const target = path.resolve(process.cwd(), process.argv[2] ?? 'index.html');
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    console.log(JSON.stringify({ ok: false, mode: 'none', file: process.argv[2] ?? 'index.html', error: 'file not found' }));
    return 1;
  }
  const root = path.dirname(target);
  const { server, port } = await serve(root);
  const baseUrl = `http://127.0.0.1:${port}`;
  const pageUrl = `${baseUrl}/${encodeURIComponent(path.basename(target))}`;
  const file = path.relative(process.cwd(), target).split(path.sep).join('/');
  try {
    const found = findChromium(process.cwd());
    let launchError = null;
    if (found) {
      try {
        const r = await withPlaywright(found, pageUrl);
        const errors = r.consoleErrors.length + r.pageErrors.length;
        console.log(JSON.stringify({ ok: errors === 0, mode: 'playwright', file, title: r.title, consoleErrors: r.consoleErrors, pageErrors: r.pageErrors, failedRequests: r.failedRequests }));
        return errors === 0 ? 0 : 1;
      } catch (err) {
        launchError = String(err?.message ?? err).split('\n')[0].slice(0, 200);
      }
    }
    const r = await withFetch(baseUrl, pageUrl);
    const ok = r.syntaxErrors.length === 0 && r.missing.length === 0;
    console.log(JSON.stringify({
      ok,
      mode: 'syntax-only',
      file,
      title: r.title,
      scripts: r.scripts,
      syntaxErrors: r.syntaxErrors,
      missing: r.missing,
      note: `no runtime check was possible: ${found ? `the browser did not start (${launchError})` : 'Playwright was not found'}; only script syntax and script files were checked`,
    }));
    return ok ? 0 : 1;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

const timer = setTimeout(() => {
  console.log(JSON.stringify({ ok: false, mode: 'none', error: `timed out after ${HARD_LIMIT_MS / 1000}s` }));
  process.exit(1);
}, HARD_LIMIT_MS);
timer.unref();
// process.exitCode, not process.exit(): on Windows exiting while fetch sockets are closing trips a libuv assertion.
main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.log(JSON.stringify({ ok: false, mode: 'none', error: String(err?.message ?? err).slice(0, 300) }));
    process.exitCode = 1;
  },
);
