import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CHECK_HELPER_MARKER } from '../agent/subagent.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const HELPER = path.resolve(here, '..', '..', 'hooks', 'console-check.mjs');
const GOOD_APP = path.resolve(here, '..', '..', '..', 'evals', 'subagents', 'fixtures', 'team-shared-good');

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
}

function run(cwd: string, file = 'index.html', script = HELPER): { code: number | null; summary: Summary } {
  const r = spawnSync(process.execPath, [script, file], { cwd, encoding: 'utf8', timeout: 60_000 });
  return { code: r.status, summary: JSON.parse(r.stdout.trim().split('\n').pop()!) as Summary };
}

describe('server/hooks/console-check.mjs', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-helper-'));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('starts with the marker the server looks for before it overwrites a copy, and has a REPO_ROOT slot to fill in', () => {
    const text = fs.readFileSync(HELPER, 'utf8');
    expect(text.split(/\r?\n/, 1)[0]).toBe(CHECK_HELPER_MARKER);
    expect(text).toContain('const REPO_ROOT = null;');
  });

  it('runs the finished app (evals fixture team-shared-good) in a headless browser: no errors, exit 0', () => {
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
});
