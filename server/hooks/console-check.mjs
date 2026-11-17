// console-check.mjs: the agent console's headless page check. The prompts name it by its absolute path; run it as
//   node "<path>/console-check.mjs" <file.html> [--viewport <W>x<H>] [--script <steps.mjs>]
// (arguments in any order; the html file is the first non-option argument).
// Serves the folder of the given html file on a free 127.0.0.1 port and opens the page headless with Playwright (the package
// `playwright`, `@playwright/test` or `playwright-core`, found from the work folder or from the console repo this file is in; when one
// cannot start its browser, the next one found is tried), collects console errors and page errors for 2 seconds and prints one JSON
// summary. Exit code 0 only when there are no errors.
// --viewport 375x700 opens the page at that size (the output then has `viewport: { width, height }`).
// --script steps.mjs (an ES module, path relative to the current folder): after the page has settled, its default export is called
// as `await fn(page, { url, viewport })` with the Playwright page (30 s limit); the output has `script: { ok: true, result }` or
// `script: { ok: false, error }` (then ok is false and the exit code 1). Errors the page raises meanwhile are collected too.
// Without Playwright (or without a browser) it fetches the HTML with node, reads the <script src> and inline scripts, syntax-checks
// each (new Function, or node --check for modules) and says in `note` that no runtime check was possible; a --script is not run
// there (`script.ok` false, exit 1). A usage error (bad option or value) prints `{ ok: false, error }` and exits 2.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SETTLE_MS = 2000;
const SCRIPT_LIMIT_MS = 30_000;
const SCRIPT_SETTLE_MS = 300;
const STEP_TIMEOUT_MS = 3000;
const USAGE = 'usage: node console-check.mjs <file.html> [--viewport <W>x<H>] [--script <steps.mjs>]';

/** The command line: { file, viewport, script } or { error }. Options take `--name value` or `--name=value`. */
function parseArgs(argv) {
  let file = null;
  let viewport = null;
  let script = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      if (file === null) file = arg;
      else return { error: `unexpected argument ${JSON.stringify(arg)}` };
      continue;
    }
    const eq = arg.indexOf('=');
    const name = eq === -1 ? arg : arg.slice(0, eq);
    if (name !== '--viewport' && name !== '--script') return { error: `unknown option ${name}` };
    let value;
    if (eq !== -1) value = arg.slice(eq + 1);
    else {
      value = argv[i + 1];
      i++;
    }
    if (value === undefined || value === '') return { error: `${name} needs a value` };
    if (name === '--viewport') {
      const m = /^(\d{1,5})x(\d{1,5})$/i.exec(value);
      const width = m ? Number(m[1]) : 0;
      const height = m ? Number(m[2]) : 0;
      if (!m || width < 1 || height < 1 || width > 10000 || height > 10000) return { error: `bad --viewport ${JSON.stringify(value)}: expected <W>x<H>, for example 375x700` };
      viewport = { width, height };
    } else {
      script = value;
    }
  }
  return { file: file ?? 'index.html', viewport, script };
}

const ARGS = parseArgs(process.argv.slice(2));
const HARD_LIMIT_MS = ARGS.script ? 45_000 + SCRIPT_LIMIT_MS : 45_000;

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

/**
 * Every Playwright browser type that resolves, in the order they are tried: by package name, each from the work folder first, then from
 * the console's own folder (the user's project may have a `playwright` without browsers; the console's `playwright-core` has one after
 * `npm run setup`). Each resolved file once.
 */
function findChromiums(workDir) {
  const roots = [workDir, path.dirname(fileURLToPath(import.meta.url))];
  const found = [];
  const seen = new Set();
  for (const name of ['playwright', '@playwright/test', 'playwright-core']) {
    for (const root of roots) {
      try {
        const resolved = createRequire(path.join(root, 'noop.js')).resolve(name, { paths: [root] });
        if (seen.has(resolved)) continue;
        seen.add(resolved);
        const mod = createRequire(resolved)(resolved);
        const chromium = mod.chromium ?? mod.default?.chromium;
        if (chromium) found.push({ chromium, from: name });
      } catch {
        // not here
      }
    }
  }
  return found;
}

/** Starts the browser of the first candidate that can: { browser, failures }, browser null when none started (failures says why, per package). */
async function launchFirst(candidates) {
  const failures = [];
  for (const c of candidates) {
    try {
      return { browser: await c.chromium.launch({ headless: true }), failures };
    } catch (err) {
      failures.push(`${c.from}: ${String(err?.message ?? err).split('\n')[0].slice(0, 160)}`);
    }
  }
  return { browser: null, failures };
}

/** A script's return value as JSON-safe data, or its String() when it does not serialise. */
function jsonSafe(value) {
  if (value === undefined) return null;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : JSON.parse(text);
  } catch {
    return String(value);
  }
}

/** Imports the steps module and runs its default export on the page, within SCRIPT_LIMIT_MS. Resolves { ok, result } or { ok: false, error }. */
async function runScript(scriptFile, page, url, viewport) {
  let timer;
  try {
    const mod = await import(pathToFileURL(scriptFile).href);
    const fn = mod.default;
    if (typeof fn !== 'function') throw new Error(`${path.basename(scriptFile)} has no default export function: write \`export default async (page) => { ... }\``);
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`script timed out after ${SCRIPT_LIMIT_MS / 1000}s`)), SCRIPT_LIMIT_MS);
    });
    const result = await Promise.race([Promise.resolve().then(() => fn(page, { url, viewport })), limit]);
    return { ok: true, result: jsonSafe(result) };
  } catch (err) {
    return { ok: false, error: String(err?.message ?? err).slice(0, 500) };
  } finally {
    clearTimeout(timer);
  }
}

async function withPlaywright(browser, url, viewport, scriptFile) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedRequests = [];
  try {
    const page = await browser.newPage(viewport ? { viewport } : undefined);
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 300));
    });
    page.on('pageerror', (e) => pageErrors.push(String(e?.message ?? e).slice(0, 300)));
    page.on('requestfailed', (r) => failedRequests.push(`${r.url()} ${r.failure()?.errorText ?? ''}`.slice(0, 300)));
    await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
    await page.waitForTimeout(SETTLE_MS);
    const title = await page.title();
    let script;
    if (scriptFile) {
      // A wrong selector fails after 3 s with Playwright's message (it names the selector) instead of waiting out the 30 s limit.
      page.setDefaultTimeout(STEP_TIMEOUT_MS);
      script = await runScript(scriptFile, page, url, viewport);
      await page.waitForTimeout(SCRIPT_SETTLE_MS).catch(() => undefined); // late errors from the last step
    }
    return { title, consoleErrors, pageErrors, failedRequests, script };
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
  if (ARGS.error) {
    console.log(JSON.stringify({ ok: false, error: `${ARGS.error}; ${USAGE}` }));
    return 2;
  }
  const target = path.resolve(process.cwd(), ARGS.file);
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    console.log(JSON.stringify({ ok: false, mode: 'none', file: ARGS.file, error: 'file not found' }));
    return 1;
  }
  const scriptFile = ARGS.script ? path.resolve(process.cwd(), ARGS.script) : null;
  if (scriptFile && (!fs.existsSync(scriptFile) || !fs.statSync(scriptFile).isFile())) {
    console.log(JSON.stringify({ ok: false, error: `--script file not found: ${ARGS.script}; ${USAGE}` }));
    return 2;
  }
  const viewport = ARGS.viewport;
  const root = path.dirname(target);
  const { server, port } = await serve(root);
  const baseUrl = `http://127.0.0.1:${port}`;
  const pageUrl = `${baseUrl}/${encodeURIComponent(path.basename(target))}`;
  const file = path.relative(process.cwd(), target).split(path.sep).join('/');
  try {
    const candidates = findChromiums(process.cwd());
    const { browser, failures } = await launchFirst(candidates);
    let pageError = null;
    if (browser) {
      try {
        const r = await withPlaywright(browser, pageUrl, viewport, scriptFile);
        const errors = r.consoleErrors.length + r.pageErrors.length;
        const ok = errors === 0 && (!r.script || r.script.ok);
        console.log(JSON.stringify({
          ok,
          mode: 'playwright',
          file,
          title: r.title,
          consoleErrors: r.consoleErrors,
          pageErrors: r.pageErrors,
          failedRequests: r.failedRequests,
          ...(viewport ? { viewport } : {}),
          ...(r.script ? { script: r.script } : {}),
        }));
        return ok ? 0 : 1;
      } catch (err) {
        pageError = String(err?.message ?? err).split('\n')[0].slice(0, 200);
      }
    }
    const r = await withFetch(baseUrl, pageUrl);
    const ok = r.syntaxErrors.length === 0 && r.missing.length === 0 && !scriptFile;
    const why = browser
      ? `the browser failed (${pageError})`
      : candidates.length === 0
        ? 'Playwright was not found'
        : `no browser started (${failures.join('; ')})`;
    const setup = browser ? '' : ' Run "npm run setup" in the console\'s folder to install the headless browser.';
    console.log(JSON.stringify({
      ok,
      mode: 'syntax-only',
      file,
      title: r.title,
      scripts: r.scripts,
      syntaxErrors: r.syntaxErrors,
      missing: r.missing,
      note: `no runtime check was possible: ${why}; only script syntax and script files were checked.${setup}`,
      ...(scriptFile ? { script: { ok: false, error: 'no browser: the script was not run' } } : {}),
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
