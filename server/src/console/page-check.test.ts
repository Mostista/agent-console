import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseCheckOutput, runPageCheck } from './page-check.js';

describe('parseCheckOutput', () => {
  it('reads the last non-empty line: a clean playwright run', () => {
    expect(parseCheckOutput('some noise\n{"ok":true,"mode":"playwright","consoleErrors":[],"pageErrors":[]}\n\n')).toEqual({ ok: true, mode: 'playwright', errors: [], found: 0 });
  });

  it('errors are console errors, then page errors, then error; each one line', () => {
    const out = JSON.stringify({ ok: false, mode: 'playwright', consoleErrors: ['c1\n  at x'], pageErrors: ['p1'], error: 'boom' });
    expect(parseCheckOutput(out)).toEqual({ ok: false, mode: 'playwright', errors: ['c1 at x', 'p1', 'boom'], found: 3 });
  });

  it('clips each error to 200 chars, keeps 5 and counts them all', () => {
    const out = JSON.stringify({ ok: false, mode: 'playwright', consoleErrors: ['x'.repeat(500), 'b', 'c'], pageErrors: ['d', 'e', 'f', 'g'] });
    const r = parseCheckOutput(out);
    expect(r.errors).toHaveLength(5);
    expect(r.found).toBe(7);
    expect(r.errors[0]!.length).toBe(200);
    expect(r.errors.slice(1)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('a syntax-only run reports its syntax errors and missing scripts', () => {
    const out = JSON.stringify({ ok: false, mode: 'syntax-only', syntaxErrors: ['app.js: Unexpected token'], missing: ['lib.js (404)'], note: 'no runtime check' });
    expect(parseCheckOutput(out)).toEqual({ ok: false, mode: 'syntax-only', errors: ['app.js: Unexpected token', 'missing script lib.js (404)'], found: 2 });
  });

  it('mode none with its error, as the helper prints a missing file', () => {
    expect(parseCheckOutput('{"ok":false,"mode":"none","file":"a.html","error":"file not found"}')).toEqual({ ok: false, mode: 'none', errors: ['file not found'], found: 1 });
  });

  it('unparsable output, no output, an unknown mode or a non-object → no result', () => {
    const none = { ok: false, mode: 'none', errors: ['the check printed no result'], found: 1 };
    expect(parseCheckOutput('')).toEqual(none);
    expect(parseCheckOutput('not json')).toEqual(none);
    expect(parseCheckOutput('{"ok":true,"mode":"magic"}')).toEqual(none);
    expect(parseCheckOutput('{"ok":false,"error":"usage"}')).toEqual(none);
    expect(parseCheckOutput('[1,2]')).toEqual(none);
  });
});

describe('runPageCheck', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });
  const tmp = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'console-pagecheck-'));
    dirs.push(d);
    return d;
  };

  it('runs the helper in the page folder with the base name and parses what it prints', async () => {
    const dir = tmp();
    const helper = path.join(dir, 'helper.mjs');
    fs.writeFileSync(helper, 'import path from "node:path";\nconsole.log(JSON.stringify({ ok: false, mode: "playwright", consoleErrors: [process.argv[2] + " in " + path.basename(process.cwd())] }));\n');
    const site = path.join(dir, 'site');
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, 'index.html'), '<p>x</p>');
    expect(await runPageCheck(helper, path.join(site, 'index.html'))).toEqual({ ok: false, mode: 'playwright', errors: ['index.html in site'], found: 1 });
  });

  it('a helper that prints nothing is "no result"', async () => {
    const dir = tmp();
    const helper = path.join(dir, 'quiet.mjs');
    fs.writeFileSync(helper, 'process.exitCode = 1;\n');
    expect(await runPageCheck(helper, path.join(dir, 'a.html'))).toEqual({ ok: false, mode: 'none', errors: ['the check printed no result'], found: 1 });
  });

  it('the time limit kills the helper and says so', async () => {
    const dir = tmp();
    const helper = path.join(dir, 'slow.mjs');
    fs.writeFileSync(helper, 'setTimeout(() => {}, 60000);\n');
    expect(await runPageCheck(helper, path.join(dir, 'a.html'), 300)).toEqual({ ok: false, mode: 'none', errors: ['the check timed out after 0.3 s'], found: 1 });
  });

  it('a spawn error never rejects: mode none with the reason', async () => {
    const r = await runPageCheck(path.join(tmp(), 'helper.mjs'), path.join(os.tmpdir(), 'no-such-folder-' + Date.now(), 'a.html'));
    expect(r.mode).toBe('none');
    expect(r.ok).toBe(false);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toMatch(/^the check could not start: /);
  });
});
