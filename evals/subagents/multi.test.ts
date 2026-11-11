/**
 * The multi-N scenario family: the prompt and registration (pure), and the merged per-folder browser check against good fixtures.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { BrowserHost } from './app-check.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { checkParts, MULTI_PARTS, MULTI_SCENARIOS, multiPrompt } from './multi.js';

const haveChrome = BrowserHost.chromePath() !== null;
const host = new BrowserHost();
const dirs: string[] = [];
afterAll(() => host.close());
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

const FIXTURE_OF: Record<string, string> = {
  kanban: 'kanban-good',
  tip: 'tip-good',
  list: 'chain-good',
  pomodoro: 'pomodoro-good',
  expenses: 'buried-good',
  palette: 'palette-good',
  todo: 'todo-good',
  dice: 'dice-good',
};

/** A temp work folder with a good fixture copied into each named part folder; `overrides` replaces a folder's fixture ('' leaves it missing). */
function workFolder(folders: string[], overrides: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multi-'));
  dirs.push(dir);
  for (const f of folders) {
    const fixture = f in overrides ? overrides[f]! : FIXTURE_OF[f]!;
    if (fixture) fs.cpSync(path.join(FIXTURES_DIR, fixture), path.join(dir, f), { recursive: true });
  }
  return dir;
}

describe('multi parts and prompt', () => {
  it('has eight parts with distinct folders', () => {
    expect(MULTI_PARTS).toHaveLength(8);
    expect(new Set(MULTI_PARTS.map((p) => p.folder)).size).toBe(8);
  });

  it('the open prompt names no team; the team prompt asks for a split', () => {
    const open = multiPrompt(MULTI_PARTS.slice(0, 2), false);
    expect(open.startsWith('Build these 2 small web apps')).toBe(true);
    expect(open).toContain('kanban/ - ');
    expect(open).toContain('tip/ - ');
    expect(open).not.toMatch(/subagent|worker|team/i);
    expect(multiPrompt(MULTI_PARTS.slice(0, 2), true)).toContain('Split the apps between workers.');
  });

  it('registers six scenarios', () => {
    expect(MULTI_SCENARIOS.map((s) => s.id)).toEqual(['multi-2', 'multi-2-team', 'multi-4', 'multi-4-team', 'multi-8', 'multi-8-team']);
    for (const s of MULTI_SCENARIOS) {
      if (s.id.endsWith('-team')) expect(s.expectSpawn).toBe(true);
      else {
        expect(s.spawnChecks).toBe('ifUsed');
        expect(s.expectSpawn).toBeUndefined();
      }
    }
  });
});

describe.skipIf(!haveChrome)('checkParts', () => {
  it('passes all eight good apps, every step named by its folder', { timeout: 300_000 }, async () => {
    const folders = MULTI_PARTS.map((p) => p.folder);
    const r = await checkParts(host, workFolder(folders), MULTI_PARTS);
    expect(r.ok).toBe(true);
    expect(r.detail.startsWith('8 of 8 apps pass')).toBe(true);
    for (const s of r.steps) expect(folders.some((f) => s.name.startsWith(`${f}: `))).toBe(true);
  });

  it('a missing folder fails only that part', { timeout: 300_000 }, async () => {
    const parts = MULTI_PARTS.slice(0, 2);
    const r = await checkParts(host, workFolder(['kanban', 'tip'], { tip: '' }), parts);
    expect(r.ok).toBe(false);
    expect(r.detail).toBe('1 of 2 apps pass; failing: tip');
    for (const s of r.steps.filter((x) => !x.ok)) expect(s.name.startsWith('tip: ')).toBe(true);
    for (const s of r.steps.filter((x) => x.name.startsWith('kanban: '))) expect(s.ok).toBe(true);
  });

  it('the wrong app in a folder fails that part without throwing', { timeout: 300_000 }, async () => {
    const parts = MULTI_PARTS.slice(0, 2);
    const r = await checkParts(host, workFolder(['kanban', 'tip'], { tip: 'todo-good' }), parts);
    expect(r.ok).toBe(false);
    expect(r.detail).toContain('failing: tip');
  });
});
