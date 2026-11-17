import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.resolve(here, '..', '..', 'hooks', 'console-check.mjs');
const GOOD_APP = path.resolve(here, '..', '..', 'test', 'fixtures', 'page-check');

interface Summary {
  ok: boolean;
  mode: string;
  title?: string;
  consoleErrors?: string[];
  pageErrors?: string[];
  syntaxErrors?: string[];
  missing?: string[];
  note?: string;
  error?: string;
  viewport?: { width: number; height: number };
  script?: { ok: boolean; result?: unknown; error?: string };
}

function run(cwd: string, file = 'index.html', script = HELPER, extra: string[] = []): { code: number | null; summary: Summary } {
  const r = spawnSync(process.execPath, [script, file, ...extra], { cwd, encoding: 'utf8', timeout: 90_000 });
  return { code: r.status, summary: JSON.parse(r.stdout.trim().split('\n').pop()!) as Summary };
}

describe('server/hooks/console-check.mjs', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-helper-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('runs the finished app (fixture page-check) in a headless browser: no errors, exit 0', () => {
    const { code, summary } = run(GOOD_APP);
    expect(summary).toMatchObject({ ok: true, mode: 'playwright', title: 'Shared notes', consoleErrors: [], pageErrors: [] });
    expect(code).toBe(0);
  }, 60_000);

  it('reports a thrown page error and a console error with exit 1', () => {
    fs.writeFileSync(path.join(dir, 'index.html'), '<title>broken</title><script>console.error("bad state"); throw new Error("boom");</script>');
    const { code, summary } = run(dir);
    expect(code).toBe(1);
    expect(summary.ok).toBe(false);
    expect(summary.mode).toBe('playwright');
    expect(summary.pageErrors!.join(' ')).toContain('boom');
    expect(summary.consoleErrors!.join(' ')).toContain('bad state');
  }, 60_000);

  it('a missing file is exit 1 with an error field', () => {
    const { code, summary } = run(dir, 'nope.html');
    expect(code).toBe(1);
    expect(summary).toMatchObject({ ok: false, error: 'file not found' });
  });

  describe('--viewport and --script', () => {
    it('--viewport 375x700 opens the page at that size (read back by a --script), options before the file', () => {
      fs.writeFileSync(path.join(dir, 'width.mjs'), 'export default async (page) => ({ w: await page.evaluate(() => window.innerWidth) });\n');
      const r = spawnSync(process.execPath, [HELPER, '--viewport', '375x700', '--script', path.join(dir, 'width.mjs'), 'index.html'], { cwd: GOOD_APP, encoding: 'utf8', timeout: 90_000 });
      const summary = JSON.parse(r.stdout.trim().split('\n').pop()!) as Summary;
      expect(summary).toMatchObject({ ok: true, mode: 'playwright', title: 'Shared notes', viewport: { width: 375, height: 700 }, script: { ok: true, result: { w: 375 } } });
      expect(r.status).toBe(0);
    }, 90_000);

    it('a script that types and clicks returns what it saw, exit 0 (script path relative to the current folder)', () => {
      for (const f of fs.readdirSync(GOOD_APP)) fs.copyFileSync(path.join(GOOD_APP, f), path.join(dir, f));
      fs.writeFileSync(
        path.join(dir, 'steps.mjs'),
        [
          'export default async (page, { url, viewport }) => {',
          "  await page.fill('#title', 'Buy milk');",
          "  await page.fill('#tags', 'home');",
          "  await page.click('#add-form button[type=submit]');",
          "  const text = await page.textContent('#notes');",
          '  return { added: text.includes(\'Buy milk\'), url: typeof url, viewport };',
          '};',
          '',
        ].join('\n'),
      );
      const { code, summary } = run(dir, 'index.html', HELPER, ['--script', 'steps.mjs']);
      expect(summary).toMatchObject({ ok: true, mode: 'playwright', consoleErrors: [], pageErrors: [], script: { ok: true, result: { added: true, url: 'string', viewport: null } } });
      expect(summary.viewport).toBeUndefined();
      expect(code).toBe(0);
    }, 90_000);

    it('a script that throws: script.ok false with its message, ok false, exit 1', () => {
      fs.writeFileSync(path.join(dir, 'bad.mjs'), "export default async (page) => { await page.title(); throw new Error('no Add button found'); };\n");
      const { code, summary } = run(GOOD_APP, 'index.html', HELPER, ['--script', path.join(dir, 'bad.mjs')]);
      expect(code).toBe(1);
      expect(summary).toMatchObject({ ok: false, mode: 'playwright', consoleErrors: [], pageErrors: [], script: { ok: false } });
      expect(summary.script!.error).toContain('no Add button found');
    }, 90_000);

    it('an invalid --viewport is a usage error, exit 2', () => {
      for (const bad of [['--viewport', '375'], ['--viewport', 'wide'], ['--viewport']]) {
        const { code, summary } = run(GOOD_APP, 'index.html', HELPER, bad);
        expect(code).toBe(2);
        expect(summary.ok).toBe(false);
        expect(summary.error).toContain('usage: node console-check.mjs <file.html>');
      }
    });

    it('without a browser a --script is not run: script.ok false, exit 1', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<title>Plain</title><script>var a = 1;</script>');
      fs.writeFileSync(path.join(dir, 'steps.mjs'), 'export default async () => 1;\n');
      const copy = path.join(dir, 'console-check.mjs');
      fs.copyFileSync(HELPER, copy);
      const { code, summary } = run(dir, 'index.html', copy, ['--script', 'steps.mjs']);
      expect(code).toBe(1);
      expect(summary).toMatchObject({ ok: false, mode: 'syntax-only', syntaxErrors: [], script: { ok: false, error: 'no browser: the script was not run' } });
    });
  });

  describe('without Playwright (a copy outside the repo and outside any node_modules)', () => {
    // The temp folder has no node_modules above it, so none of the packages resolves: the node-only fallback runs.
    const copy = (): string => {
      const dest = path.join(dir, 'console-check.mjs');
      fs.copyFileSync(HELPER, dest);
      return dest;
    };

    it('parses the script tags, syntax-checks each file and says no runtime check was possible', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<title>Plain</title><script src="app.js"></script><script type="module" src="m.js"></script><script>var inline = 1;</script>');
      fs.writeFileSync(path.join(dir, 'app.js'), 'var a = 1;');
      fs.writeFileSync(path.join(dir, 'm.js'), 'export const m = 2;');
      const { code, summary } = run(dir, 'index.html', copy());
      expect(summary).toMatchObject({ ok: true, mode: 'syntax-only', title: 'Plain', syntaxErrors: [], missing: [] });
      expect(summary.note).toContain('no runtime check was possible');
      expect(code).toBe(0);
    });

    it('fails on a syntax error in a linked script, in a module, and on a script file that is missing', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<script src="app.js"></script><script type="module" src="m.js"></script><script src="gone.js"></script>');
      fs.writeFileSync(path.join(dir, 'app.js'), 'var a = ;');
      fs.writeFileSync(path.join(dir, 'm.js'), 'export const = 2;');
      const { code, summary } = run(dir, 'index.html', copy());
      expect(code).toBe(1);
      expect(summary.ok).toBe(false);
      expect(summary.mode).toBe('syntax-only');
      expect(summary.syntaxErrors).toHaveLength(2);
      expect(summary.syntaxErrors![0]).toContain('app.js');
      expect(summary.syntaxErrors![1]).toContain('m.js');
      expect(summary.missing).toEqual(['gone.js (404)']);
    });

    it('does not run the scripts: a syntactically fine script that would throw passes the syntax check', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<script>throw new Error("only at runtime")</script>');
      const { code, summary } = run(dir, 'index.html', copy());
      expect(summary).toMatchObject({ ok: true, mode: 'syntax-only' });
      expect(code).toBe(0);
    });
  });

  describe('a Playwright package whose browser does not start', () => {
    /** A fake package in the work folder: its chromium either fails to launch, or opens a fake page titled after the package. */
    const fakePackage = (name: string, launches: boolean): void => {
      const pkg = path.join(dir, 'node_modules', ...name.split('/'));
      fs.mkdirSync(pkg, { recursive: true });
      fs.writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name, main: 'index.js' }));
      const page = `{ on() {}, async goto() {}, async waitForTimeout() {}, async title() { return ${JSON.stringify(`from ${name}`)}; }, setDefaultTimeout() {} }`;
      const launch = launches
        ? `async () => ({ async newPage() { return ${page}; }, async close() {} })`
        : `async () => { throw new Error("Executable doesn't exist at ${name}\\nrun npx playwright install"); }`;
      fs.writeFileSync(path.join(pkg, 'index.js'), `exports.chromium = { launch: ${launch} };\n`);
    };
    const copy = (): string => {
      const dest = path.join(dir, 'console-check.mjs');
      fs.copyFileSync(HELPER, dest);
      return dest;
    };

    it('the next package found is tried: playwright fails to launch, @playwright/test opens the page', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<title>x</title>');
      fakePackage('playwright', false);
      fakePackage('@playwright/test', true);
      const { code, summary } = run(dir, 'index.html', copy());
      expect(summary).toMatchObject({ ok: true, mode: 'playwright', title: 'from @playwright/test', consoleErrors: [], pageErrors: [] });
      expect(code).toBe(0);
    });

    it('when none starts, the syntax-only note names each failure and ends with the setup hint', () => {
      fs.writeFileSync(path.join(dir, 'index.html'), '<title>Plain</title><script>var a = 1;</script>');
      fakePackage('playwright', false);
      fakePackage('playwright-core', false);
      const { code, summary } = run(dir, 'index.html', copy());
      expect(summary).toMatchObject({ ok: true, mode: 'syntax-only', title: 'Plain' });
      expect(summary.note).toBe(
        "no runtime check was possible: no browser started (playwright: Executable doesn't exist at playwright; playwright-core: Executable doesn't exist at playwright-core); only script syntax and script files were checked. Run \"npm run setup\" in the console's folder to install the headless browser.",
      );
      expect(code).toBe(0);
    });
  });
});
