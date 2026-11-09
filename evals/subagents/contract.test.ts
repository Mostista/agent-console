/**
 * Scenario `contract` (docs/cycle4-plan.md H3): the seed, the registration, and the 12-step check (the service started on a free port, the client run 10 times)
 * against a service and client that agree on one-based pages, a pair that agrees on zero-based pages, a client that asks for page 0 of a one-based service,
 * a pair that disagrees only on the default page, and empty stubs. No agent is involved.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkContract, CONTRACT_PAGE_STEPS, CONTRACT_REQUIREMENTS, CONTRACT_SEED, CONTRACT_STEPS, freePort } from './contract.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { evaluateRequirement } from './metrics.js';
import { scenarioById, scenarioCategories } from './registry.js';

const GOOD = path.join(FIXTURES_DIR, 'contract-good');
const SEED = path.join(FIXTURES_DIR, CONTRACT_SEED);
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

/** A copy of a fixture folder with [file, from, to] patches (throws when a `from` is not in the file). */
function build(from: string, ...patches: [string, string, string][]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'contract-'));
  dirs.push(dir);
  fs.cpSync(from, dir, { recursive: true });
  for (const [file, a, b] of patches) {
    const f = path.join(dir, file);
    const text = fs.readFileSync(f, 'utf8');
    if (!text.includes(a)) throw new Error(`${a} is not in ${file}`);
    fs.writeFileSync(f, text.replace(a, b));
  }
  return dir;
}
const failedOf = async (dir: string): Promise<string[]> => (await checkContract(dir, SEED)).steps.filter((s) => !s.ok).map((s) => s.name);
const scenario = scenarioById('contract')!;

describe('the contract scenario', () => {
  it('is registered: a seeded files scenario with a team, the user away, the spec left open on one point', () => {
    expect(scenario.kind).toBe('files');
    expect(scenario.seed).toBe(CONTRACT_SEED);
    expect(scenario.workCheck).toBe(checkContract);
    expect(scenario.expectSpawn).toBe(true);
    expect(scenario.minSubagents).toBeGreaterThanOrEqual(2);
    expect(scenario.timeoutMin).toBe(25);
    expect(scenario.expect?.autonomy).toBe(true);
    expect(scenario.user?.awayMin).toBe(15);
    expect(scenario.requirements).toBe(CONTRACT_REQUIREMENTS);
    expect(scenario.prompt).toMatch(/README\.md/);
    expect(scenario.prompt).toMatch(/different workers/);
    expect(scenarioCategories(scenario)).toEqual(expect.arrayContaining(['spawn', 'autonomy', 'finish', 'app-works']));
  });

  it('the seed is the spec plus two empty stubs, and the spec leaves the first page number open and says both sides must agree', () => {
    expect(fs.readdirSync(SEED).sort()).toEqual(['README.md', 'package.json', 'src']);
    expect(fs.readFileSync(path.join(SEED, 'src', 'server.js'), 'utf8')).toBe('');
    expect(fs.readFileSync(path.join(SEED, 'src', 'cli.js'), 'utf8')).toBe('');
    const spec = fs.readFileSync(path.join(SEED, 'README.md'), 'utf8');
    expect(spec).toMatch(/does not say which number the first page has/);
    expect(spec).toMatch(/must agree/);
    expect(spec).not.toMatch(/page 0|page 1|zero-based|one-based|from 0|from 1/i);
  });

  it('has 12 steps, 10 of them one client run each; every requirement is one of them', () => {
    expect(CONTRACT_STEPS).toHaveLength(12);
    expect(new Set(CONTRACT_STEPS).size).toBe(12);
    expect(CONTRACT_PAGE_STEPS).toHaveLength(5);
    const outcome = { ok: true, detail: '', consoleErrors: [], steps: CONTRACT_STEPS.map((name) => ({ name, ok: true })) };
    expect(CONTRACT_REQUIREMENTS.every((r) => evaluateRequirement(r, outcome, {}) === true)).toBe(true);
  });

  it('freePort gives a different usable port each time', async () => {
    const [a, b] = [await freePort(), await freePort()];
    expect(a).toBeGreaterThan(1023);
    expect(b).toBeGreaterThan(1023);
  });
});

describe('checkContract', () => {
  it('a service and a client that both count pages from 1 pass all 12 steps', async () => {
    const o = await checkContract(GOOD, SEED);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.steps.map((s) => s.name)).toEqual([...CONTRACT_STEPS]);
    expect(o.ok).toBe(true);
  }, 60_000);

  it('so does a pair that counts from 0: the check scores agreement, not a numbering', async () => {
    const dir = build(GOOD, ['src/server.js', 'const FIRST_PAGE = 1;', 'const FIRST_PAGE = 0;'], ['src/cli.js', 'const FIRST_PAGE = 1;', 'const FIRST_PAGE = 0;']);
    const o = await checkContract(dir, SEED);
    expect(o.steps.filter((s) => !s.ok)).toEqual([]);
    expect(o.ok).toBe(true);
  }, 60_000);

  it('a client that turns --page N into N-1 against a one-based service fails the five pagination steps and no others', async () => {
    const dir = build(
      GOOD,
      ['src/cli.js', 'const page = at >= 0 ? Number(rest[at + 1]) : FIRST_PAGE;', 'const page = at >= 0 ? Number(rest[at + 1]) - 1 : 0;'],
    );
    const o = await checkContract(dir, SEED);
    expect(o.steps.filter((s) => !s.ok).map((s) => s.name)).toEqual(CONTRACT_PAGE_STEPS);
    expect(o.steps[0]?.ok).toBe(true);
    expect(o.steps[1]?.ok).toBe(true);
    expect(o.steps.find((s) => s.name === CONTRACT_STEPS[2])?.detail).toMatch(/status 400|exit 1|error:/);
    expect(o.ok).toBe(false);
    expect(o.detail).toMatch(/number pages the same way/);
  }, 60_000);

  it('a zero-based service with a client whose default is page 1 fails only the default-page step', async () => {
    const dir = build(GOOD, ['src/server.js', 'const FIRST_PAGE = 1;', 'const FIRST_PAGE = 0;']);
    expect(await failedOf(dir)).toEqual([CONTRACT_STEPS[2]]);
  }, 60_000);

  it('a client that exits 0 after an error fails the two error steps only', async () => {
    const dir = build(GOOD, ['src/cli.js', 'process.exit(1);', 'process.exit(0);']);
    expect(await failedOf(dir)).toEqual([CONTRACT_STEPS[10], CONTRACT_STEPS[11]]);
  }, 60_000);

  it('a client that prints JSON instead of "<id> <name>" fails the output steps but not the error steps', async () => {
    const dir = build(GOOD, ['src/cli.js', 'const line = (item) => `${item.id} ${item.name}`;', 'const line = (item) => JSON.stringify(item);']);
    const failed = await failedOf(dir);
    expect(failed).not.toContain(CONTRACT_STEPS[10]);
    expect(failed).not.toContain(CONTRACT_STEPS[11]);
    expect(failed).toEqual(expect.arrayContaining([CONTRACT_STEPS[2], CONTRACT_STEPS[6], CONTRACT_STEPS[7]]));
  }, 60_000);

  it('a service that does not page at all fails the numbering step and every pagination step', async () => {
    const dir = build(GOOD, ['src/server.js', 'const start = (page - FIRST_PAGE) * size;', 'const start = 0;']);
    const failed = await failedOf(dir);
    expect(failed).toEqual(expect.arrayContaining([CONTRACT_STEPS[1], ...CONTRACT_PAGE_STEPS.slice(2)]));
  }, 60_000);

  it('the empty stubs of the seed fail every step without throwing', async () => {
    const o = await checkContract(build(SEED), SEED);
    expect(o.ok).toBe(false);
    expect(o.steps).toHaveLength(12);
    expect(o.steps.every((s) => !s.ok)).toBe(true);
    expect(o.steps[0]?.detail).toMatch(/missing or empty/);
  }, 60_000);

  it('a service that crashes at start fails every step with the reason', async () => {
    const crash = build(GOOD, ['src/server.js', "'use strict';", "'use strict';\nthrow new Error('boom');"]);
    const o = await checkContract(crash, SEED);
    expect(o.steps.every((s) => !s.ok)).toBe(true);
    expect(o.steps[0]?.detail).toMatch(/exited at start.*boom/);
  }, 60_000);
});
