import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { ORCHESTRATOR_PLAYBOOK, SCALING_RULE, effectiveRolePrompt, orchestratorPlaybook } from '../agent/roles.js';
import { EVIDENCE_ASK, TYPED_REPORT_ASK, formatTeam, missingEvidence, parseEvidence, parseReport, subagentPrompt } from '../agent/subagent.js';
import { parseUpdateSettings } from '../validate.js';
import { classifyStartCheck, evidenceBounce, firstErrorLine, startCheckNote, workerCapRefusal } from './discipline.js';
import type { GateResult } from './gate.js';
import { OUTLINE_SCRIPT, OutlineCache, runOutline, withOutline } from './outline.js';

const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'outline');

const res = (over: Partial<GateResult>): GateResult => ({ exitCode: 1, tail: '', timedOut: false, shell: 'sh', ...over });

// ---- S2: scaling rules ----

describe('scalingRules playbook line', () => {
  const words = (t: string): number => t.trim().split(/\s+/).length;

  it('is under 60 words and makes the four points', () => {
    expect(words(SCALING_RULE)).toBeLessThan(60);
    expect(SCALING_RULE).toContain('fewer than three disjoint files');
    expect(SCALING_RULE).toContain('steps depend on each other');
    expect(SCALING_RULE).toContain('one worker when a second pair of hands would read, not write');
    expect(SCALING_RULE).toContain('two or three workers only for disjoint file sets with independent checks');
    expect(SCALING_RULE).toContain('Never spawn to review what you can run yourself');
  });

  it('is added last and only with the option; the plain playbook is unchanged', () => {
    expect(orchestratorPlaybook({ scalingRules: true })).toBe(ORCHESTRATOR_PLAYBOOK + SCALING_RULE);
    expect(orchestratorPlaybook({ scalingRules: false })).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(orchestratorPlaybook()).toBe(ORCHESTRATOR_PLAYBOOK);
    expect(orchestratorPlaybook({ advisorPrompt: true, scalingRules: true }).endsWith(SCALING_RULE)).toBe(true);
    expect(effectiveRolePrompt({ role: 'orchestrator', systemPrompt: 'Mine.' }, { scalingRules: true })).toBe('Mine.');
  });

  it('costs under 100 tokens (about 4 characters each)', () => {
    expect(SCALING_RULE.length / 4).toBeLessThan(100);
  });
});

describe('workerCapRefusal', () => {
  it('is null when off or below the cap, the exact text at the cap', () => {
    expect(workerCapRefusal(0, 9)).toBeNull();
    expect(workerCapRefusal(2, 1)).toBeNull();
    expect(workerCapRefusal(2, 2)).toBe('error: worker cap reached (2): finish or retire a worker first; this call started nobody');
    expect(workerCapRefusal(1, 3)).toBe('error: worker cap reached (1): finish or retire a worker first; this call started nobody');
  });
});

// ---- G1: start checks ----

describe('classifyStartCheck', () => {
  it('exit 0 is vacuous, a plain failure is red, a run that could not happen is broken', () => {
    expect(classifyStartCheck(res({ exitCode: 0 }))).toBe('vacuous');
    expect(classifyStartCheck(res({ exitCode: 1, tail: 'Error: Cannot find module check.js' }))).toBe('red');
    expect(classifyStartCheck(res({ exitCode: 3 }))).toBe('red');
    expect(classifyStartCheck(res({ exitCode: 127, tail: 'sh: foo: command not found' }))).toBe('broken');
    expect(classifyStartCheck(res({ exitCode: 126 }))).toBe('broken');
    expect(classifyStartCheck(res({ exitCode: null, tail: 'could not start: spawn ENOENT' }))).toBe('broken');
    expect(classifyStartCheck(res({ exitCode: null, timedOut: true }))).toBe('broken');
    expect(classifyStartCheck(res({ exitCode: 1, shell: 'cmd', tail: "'foo' is not recognized as an internal or external command," }))).toBe('broken');
    expect(classifyStartCheck(res({ exitCode: 1, shell: 'sh', tail: "'foo' is not recognized as an internal or external command," }))).toBe('red');
  });

  it('says nothing for red, one line for the others', () => {
    expect(startCheckNote('w', 'npm test', res({ exitCode: 1 }))).toBeNull();
    expect(startCheckNote('w', 'npm test', res({ exitCode: 0 }))).toBe(
      '[console] vacuous check for w: it passes before any work was done (npm test); give the worker a check that fails now and passes when done',
    );
    expect(startCheckNote('w', 'foo', res({ exitCode: 127, tail: 'noise\nsh: 1: foo: not found\nmore' }))).toBe('[console] broken check for w: sh: 1: foo: not found');
    expect(startCheckNote('w', 'x', res({ exitCode: null, timedOut: true }))).toBe('[console] broken check for w: timed out');
  });

  it('firstErrorLine prefers an error line, clips, and handles no output', () => {
    expect(firstErrorLine(res({ exitCode: 127, tail: 'first\nTypeError: x' }))).toBe('TypeError: x');
    expect(firstErrorLine(res({ exitCode: 127, tail: 'only line' }))).toBe('only line');
    expect(firstErrorLine(res({ exitCode: 127, tail: '' }))).toBe('exit 127, no output');
    expect(firstErrorLine(res({ exitCode: 127, tail: `error ${'x'.repeat(300)}` })).length).toBe(160);
  });
});

// ---- G1: evidence ----

describe('parseEvidence and missingEvidence', () => {
  const bullets = ['saved to disk', 'listed in date order', 'count shown in the header'];

  it('finds the Evidence block and leaves ReportSections as they were', () => {
    const report = 'Done: x\nVerified: ran it\nFiles: a.js\nOpen: none\nFor siblings: use /api\nEvidence:\n1. ran ls, saw data.json\n2. opened the page, rows in order';
    expect(parseEvidence(report)).toBe('1. ran ls, saw data.json\n2. opened the page, rows in order');
    expect(parseReport(report)).toEqual({ done: 'x', verified: 'ran it', files: 'a.js', open: 'none', forSiblings: 'use /api' });
    expect(parseEvidence('Done: x\nVerified: y')).toBeNull();
    expect(parseEvidence('Evidence of the fix is in the log.')).toBeNull();
  });

  it('accepts evidence by number or by quoting the bullet, in several shapes', () => {
    expect(missingEvidence('1. ran ls and saw data.json\n2) opened the page: rows sorted\n#3 header reads "3 items"', bullets)).toEqual([]);
    expect(missingEvidence('- bullet 1: ls showed data.json\n- Bullet 2 - clicked sort, order changed\n- 3: header text was 3 items', bullets)).toEqual([]);
    expect(missingEvidence('- saved to disk: ls showed data.json\n- listed in date order: the page showed newest first\n- count shown in the header: header read 3 items', bullets)).toEqual([]);
    expect(missingEvidence('1. ran ls\n   and saw data.json\n2. page rows sorted ok\n3. header showed 3 items', bullets)).toEqual([]);
  });

  it('names the bullets without evidence', () => {
    expect(missingEvidence('1. ran ls and saw data.json', bullets)).toEqual([2, 3]);
    expect(missingEvidence('- saved to disk\n2. opened the page, order is right', bullets)).toEqual([1, 3]);
    expect(missingEvidence('1.\n2. ok\n3. header showed 3 items', bullets)).toEqual([1, 2]);
    expect(missingEvidence('10. something long enough here', ['a', 'b'])).toEqual([1, 2]);
    expect(missingEvidence(null, bullets)).toEqual([1, 2, 3]);
    expect(missingEvidence('', bullets)).toEqual([1, 2, 3]);
    expect(missingEvidence(null, [])).toEqual([]);
  });

  it('builds the bounce text with the missing bullets', () => {
    expect(evidenceBounce([2, 3], bullets)).toBe(
      '[console] your report has no evidence for Done-when bullet 2 "listed in date order"; 3 "count shown in the header": add an Evidence: block with one line per bullet (the bullet or its number, then what you ran or looked at and what you saw) and report again',
    );
  });

  it('the worker note asks for the block in one sentence, only with the typed report and the setting', () => {
    expect(subagentPrompt('', 'boss', null, true, 'build', false, true)).toBe(subagentPrompt('', 'boss', null, true) .replace(TYPED_REPORT_ASK, TYPED_REPORT_ASK + EVIDENCE_ASK));
    expect(EVIDENCE_ASK.trim().split(/[.!?]\s/).length).toBe(1);
    expect(subagentPrompt('', 'boss', null, true)).not.toContain('Evidence');
    expect(subagentPrompt('', 'boss', null, false, 'build', false, true)).not.toContain('Evidence');
  });
});

describe('formatTeam', () => {
  it('appends the start check last and changes nothing else', () => {
    const e = { name: 'w', state: 'reported' as const, reports: 1, tokens: 1200, seconds: null };
    expect(formatTeam([e])).toBe('w: reported, 1 report, 1.2k tokens');
    expect(formatTeam([{ ...e, startCheck: 'vacuous' }])).toBe('w: reported, 1 report, 1.2k tokens, check vacuous');
  });
});

// ---- D1: the outline ----

describe('scripts/outline.mjs', () => {
  type Mod = { outline(dir: string): string[]; exportedNames(src: string): string[]; formatSize(n: number): string };
  const load = async (): Promise<Mod> => (await import(pathToFileURL(OUTLINE_SCRIPT).href)) as Mod;
  const tmp: string[] = [];
  afterEach(() => {
    for (const d of tmp.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const mkTmp = (): string => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'outline-'));
    tmp.push(d);
    return d;
  };

  it('outlines the fixture: folders, sizes, exports, tests and the test command', async () => {
    const lines = (await load()).outline(FIXTURE);
    expect(lines[0]).toBe('6 files in 3 folders');
    expect(lines[1]).toMatch(/^\.\/ index\.html \d+B; package\.json \d+B$/);
    expect(lines[2]).toMatch(/^src\/ parse\.js \d+B \{parse, format, version\}; store\.mjs \d+B \{MAX, Store, load, Cache, default\}; util\.js \d+B \{clamp, sum\}$/);
    expect(lines[3]).toBe('tests: test/parse.check.js');
    expect(lines[4]).toBe('test command: npm test (node --test test/)');
    expect(lines).toHaveLength(5);
  });

  it('the command line prints the same lines, and nothing for an empty folder', async () => {
    const out = await runOutline(FIXTURE);
    expect(out.split('\n')).toEqual((await load()).outline(FIXTURE));
    expect(await runOutline(mkTmp())).toBe('');
    const stub = mkTmp();
    fs.writeFileSync(path.join(stub, 'package.json'), '{"name":"workspace","private":true}\n');
    expect(await runOutline(stub)).toBe('');
    fs.writeFileSync(path.join(stub, 'a.js'), 'exports.a = 1;');
    expect((await runOutline(stub)).split('\n')[0]).toBe('1 file in 1 folder');
    expect(await runOutline(path.join(os.tmpdir(), 'no-such-folder-outline'))).toBe('');
  });

  it('skips node_modules, dist, dotfolders and the console helper', async () => {
    const d = mkTmp();
    fs.cpSync(FIXTURE, d, { recursive: true });
    for (const f of ['node_modules/x/index.js', 'dist/out.js', '.git/config', 'console-check.mjs', 'package-lock.json']) {
      fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      fs.writeFileSync(path.join(d, f), 'module.exports = 1;');
    }
    expect((await load()).outline(d)).toEqual((await load()).outline(FIXTURE));
  });

  it('caps the output at 60 lines and keeps the tests and the test command', async () => {
    const d = mkTmp();
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    fs.mkdirSync(path.join(d, 'tests'));
    fs.writeFileSync(path.join(d, 'tests', 'a.test.js'), '');
    for (let i = 0; i < 150; i++) {
      fs.mkdirSync(path.join(d, `dir${String(i).padStart(3, '0')}`));
      fs.writeFileSync(path.join(d, `dir${String(i).padStart(3, '0')}`, 'm.js'), 'exports.f = 1;');
    }
    const lines = (await load()).outline(d);
    expect(lines).toHaveLength(60);
    expect(lines[0]).toBe('152 files in 152 folders');
    expect(lines[57]).toMatch(/^\.\.\. \d+ more folder line\(s\) not shown$/);
    expect(lines[58]).toBe('tests: tests/a.test.js');
    expect(lines[59]).toBe('test command: npm test (vitest run)');
  });

  it('reads export names from CommonJS and ES module syntax', async () => {
    const { exportedNames, formatSize } = await load();
    expect(exportedNames('module.exports = { a, b: 2, c() {} };')).toEqual(['a', 'b', 'c']);
    expect(exportedNames('module.exports = parse;')).toEqual(['parse']);
    expect(exportedNames('module.exports = function make() {}')).toEqual(['make']);
    expect(exportedNames('exports.one = 1;\nmodule.exports.two = 2;\nconst x = obj.exports.three = 3;')).toEqual(['one', 'two']);
    expect(exportedNames('export function f() {}\nexport const g = 1;\nexport class H {}\nexport async function i() {}\nexport default f;\nexport { j, k as l };')).toEqual(['f', 'g', 'H', 'i', 'j', 'l', 'default']);
    expect(exportedNames('// module.exports = { hidden }\n/* exports.no = 1 */\nconst z = 1;')).toEqual([]);
    expect(formatSize(850)).toBe('850B');
    expect(formatSize(1229)).toBe('1.2k');
    expect(formatSize(34 * 1024)).toBe('34k');
  });
});

describe('OutlineCache', () => {
  it('runs once per folder in 30 seconds, shares a call in flight, and runs again after the ttl', async () => {
    let t = 1000;
    let runs = 0;
    const cache = new OutlineCache(async (dir) => `outline of ${path.basename(dir)} #${++runs}`, () => t);
    const dir = path.join(os.tmpdir(), 'a-folder');
    const first = await Promise.all([cache.get(dir), cache.get(dir), cache.get(dir)]);
    expect(first).toEqual(['outline of a-folder #1', 'outline of a-folder #1', 'outline of a-folder #1']);
    t += 29_000;
    expect(await cache.get(dir)).toBe('outline of a-folder #1');
    expect(await cache.get(path.join(os.tmpdir(), 'b-folder'))).toBe('outline of b-folder #2');
    t += 2_000;
    expect(await cache.get(dir)).toBe('outline of a-folder #3');
    expect(runs).toBe(3);
  });

  it('turns a failing run into an empty outline', async () => {
    const cache = new OutlineCache(() => Promise.reject(new Error('x')));
    expect(await cache.get(os.tmpdir())).toBe('');
  });

  it('withOutline appends the block, and leaves the brief alone when there is no outline', () => {
    expect(withOutline('Goal: x', '')).toBe('Goal: x');
    expect(withOutline('Goal: x', '  \n')).toBe('Goal: x');
    expect(withOutline('Goal: x', '2 files in 1 folder')).toBe('Goal: x\n\nRepo outline (the files already in your work folder):\n2 files in 1 folder');
  });
});

// ---- settings ----

describe('cycle 4 spawn discipline settings', () => {
  it('parseUpdateSettings accepts every valid value', () => {
    const all = { scalingRules: true, workerCap: 3, redFirstCheck: true, doneEvidence: true, repoDigest: 'outline' } as const;
    expect(parseUpdateSettings(all)).toEqual(all);
    for (const n of [0, 1, 2, 3, 6]) expect(parseUpdateSettings({ workerCap: n })).toEqual({ workerCap: n });
    expect(parseUpdateSettings({ repoDigest: 'off' })).toEqual({ repoDigest: 'off' });
  });

  it('rejects wrong values', () => {
    for (const n of [4, 5, 7, -1, 1.5, '2', null]) expect(() => parseUpdateSettings({ workerCap: n })).toThrow(/workerCap/);
    expect(() => parseUpdateSettings({ repoDigest: 'full' })).toThrow(/repoDigest/);
    for (const key of ['scalingRules', 'redFirstCheck', 'doneEvidence']) {
      expect(() => parseUpdateSettings({ [key]: 'yes' })).toThrow(new RegExp(key));
      expect(() => parseUpdateSettings({ [key]: 1 })).toThrow(new RegExp(key));
    }
  });
});

// ---- through the service and the real manager (fake CLI: a worker answers "echo: <its message>") ----

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown> = {}) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const hasResult = (rt: TestRuntime, boss: string, name: string) => userTexts(rt, boss).some((t) => t.startsWith(`[result from ${name}]`));

describe('settings through the manager', () => {
  it('all five are off by default, are stored and read back, and an invalid stored value reads as off', () => {
    const { rt } = setup();
    expect(rt.manager.getSettings()).toMatchObject({ scalingRules: false, workerCap: 0, redFirstCheck: false, doneEvidence: false, repoDigest: 'off' });
    const patch = { scalingRules: true, workerCap: 6, redFirstCheck: true, doneEvidence: true, repoDigest: 'outline' } as const;
    rt.manager.updateSettings(parseUpdateSettings(patch));
    expect(rt.manager.getSettings()).toMatchObject(patch);
    expect(rt.manager.qualitySettings()).toMatchObject({ workerCap: 6, redFirstCheck: true, doneEvidence: true, repoDigest: 'outline' });
    rt.store.setSetting('workerCap', '5');
    rt.store.setSetting('repoDigest', 'x');
    expect(rt.manager.getSettings()).toMatchObject({ workerCap: 0, repoDigest: 'off' });
  });

  it('scalingRules puts the line in the orchestrator launch prompt', async () => {
    const { rt, boss } = setup({ scalingRules: true });
    rt.manager.sendMessage(boss, 'hi');
    await until(() => rt.manager.getAgent(boss).status.state === 'waiting');
    const args = rt.manager.inspect(boss).launch!.args;
    expect(args[args.indexOf('--append-system-prompt') + 1]).toContain(SCALING_RULE.trim());
  });
});

describe('workerCap in the spawn handler', () => {
  it('refuses the spawn past the cap with the exact text, starts nobody, and lifts when the cap does', async () => {
    const { rt, svc, boss } = setup({ workerCap: 1 });
    expect(svc.spawn(boss, { name: 'a', task: 'hang' })).toMatch(/^Started a\./);
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toBe('error: worker cap reached (1): finish or retire a worker first; this call started nobody');
    expect(rt.manager.listAgents().some((a) => a.config.name === 'b')).toBe(false);
    rt.manager.updateSettings({ workerCap: 2 });
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toMatch(/^Started b\./);
    expect(svc.spawn(boss, { name: 'c', task: 'hang' })).toBe('error: worker cap reached (2): finish or retire a worker first; this call started nobody');
    rt.manager.updateSettings({ workerCap: 0 });
    expect(svc.spawn(boss, { name: 'c', task: 'hang' })).toMatch(/^Started c\./);
  });

  it('a worker that reported still counts; a retired one does not', async () => {
    const { rt, svc, boss } = setup({ workerCap: 1 });
    expect(svc.spawn(boss, { name: 'a', task: 'quick' })).toMatch(/^Started a\./);
    await until(() => hasResult(rt, boss, 'a'));
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toMatch(/^error: worker cap reached \(1\)/);
    expect(await svc.team(boss, { retire: ['a'] })).toMatch(/^retired a/);
    expect(svc.spawn(boss, { name: 'b', task: 'hang' })).toMatch(/^Started b\./);
  });

  it('a retired worker revived by a message is not a spawn and is not refused', async () => {
    const { rt, svc, boss } = setup({ workerCap: 1 });
    svc.spawn(boss, { name: 'a', task: 'quick' });
    await until(() => hasResult(rt, boss, 'a'));
    await svc.team(boss, { retire: ['a'] });
    expect(String(svc.message(boss, { to: 'a', text: 'more' }))).not.toMatch(/cap/);
    expect(rt.manager.getAgent(idOf(rt, 'a')).finished ?? null).toBeNull();
    await until(() => userTexts(rt, boss).filter((t) => t.startsWith('[result from a]')).length >= 2);
  });
});

describe('redFirstCheck', () => {
  it('is synchronous and records nothing while off', () => {
    const { rt, svc, boss } = setup();
    const reply = svc.spawn(boss, { name: 'w', task: 'hang', check: 'exit 0' });
    expect(typeof reply).toBe('string');
    expect(rt.manager.getAgent(idOf(rt, 'w')).startCheck).toBeUndefined();
  });

  it('a check that passes before any work is vacuous: one console line in the reply, the record, and the team output', async () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true });
    const reply = await svc.spawn(boss, { name: 'v', task: 'hang', check: 'exit 0' });
    expect(reply).toMatch(/^Started v\./);
    expect(reply).toContain('\n[console] vacuous check for v: it passes before any work was done (exit 0); give the worker a check that fails now and passes when done');
    expect(rt.manager.getAgent(idOf(rt, 'v')).startCheck).toBe('vacuous');
    expect(svc.team(boss)).toContain('v: working');
    expect(svc.team(boss)).toContain(', check vacuous');
  });

  it('a failing check is the good case: no line, recorded as red, the worker started', async () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true });
    const reply = await svc.spawn(boss, { name: 'r', task: 'hang', check: 'exit 3' });
    expect(reply).toBe('Started r. Its result will arrive as a message "[result from r]".');
    expect(rt.manager.getAgent(idOf(rt, 'r')).startCheck).toBe('red');
  });

  it('a command that cannot run is broken: the first error line, and the worker starts anyway', async () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true });
    const reply = (await svc.spawn(boss, { name: 'b', task: 'hang', check: 'no_such_command_for_the_check_xyz' })) as string;
    expect(reply).toMatch(/^Started b\./);
    expect(reply).toMatch(/\n\[console\] broken check for b: .*(not found|not recognized)/);
    expect(rt.manager.getAgent(idOf(rt, 'b')).startCheck).toBe('broken');
  });

  it('a spawn without a check does not wait or record anything', () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true });
    const reply = svc.spawn(boss, { name: 'n', task: 'hang' });
    expect(typeof reply).toBe('string');
    expect(rt.manager.getAgent(idOf(rt, 'n')).startCheck).toBeUndefined();
  });

  it('the check runs before the worker gets its task (the folder is still empty)', async () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true });
    const dir = rt.manager.workingDir(boss);
    fs.mkdirSync(dir, { recursive: true });
    fs.rmSync(path.join(dir, 'done.txt'), { force: true });
    const reply = await svc.spawn(boss, { name: 'f', task: 'hang', check: 'test -f done.txt' });
    expect(reply).not.toContain('[console]');
    expect(rt.manager.getAgent(idOf(rt, 'f')).startCheck).toBe('red');
  });

  it('the cap is checked again after the wait, so parallel spawns cannot pass it', async () => {
    const { rt, svc, boss } = setup({ redFirstCheck: true, workerCap: 1 });
    const replies = await Promise.all([svc.spawn(boss, { name: 'p', task: 'hang', check: 'exit 1' }), svc.spawn(boss, { name: 'q', task: 'hang', check: 'exit 1' })]);
    expect(replies.filter((r) => r.startsWith('Started'))).toHaveLength(1);
    expect(replies.filter((r) => r.startsWith('error: worker cap reached (1)'))).toHaveLength(1);
    expect(rt.manager.listAgents().filter((a) => a.config.spawnedBy === boss)).toHaveLength(1);
  });
});

describe('doneEvidence', () => {
  const brief = { goal: 'Add tags', done: ['saved to disk', 'listed in date order'], task: 'hang' };

  it('bounces the first report that lacks evidence for any bullet, once, naming the bullets', () => {
    const { rt, svc, boss } = setup({ briefSchema: true, doneEvidence: true });
    svc.spawn(boss, { name: 'w', ...brief });
    const w = idOf(rt, 'w');
    const none = 'Done: built\nVerified: ran the tests\nFiles: none\nOpen: none\nFor siblings: none';
    expect(svc.reviewWorkerReport(w, boss, none)).toEqual({ bounce: evidenceBounce([1, 2], brief.done) });
    // the same report again is delivered: one bounce only
    expect(svc.reviewWorkerReport(w, boss, none)).toMatchObject({ text: expect.stringContaining('Done: built') });
  });

  it('names only the bullets that lack it', () => {
    const { rt, svc, boss } = setup({ briefSchema: true, doneEvidence: true });
    svc.spawn(boss, { name: 'w', ...brief });
    const w = idOf(rt, 'w');
    const report = 'Done: built\nVerified: ran the tests\nFiles: none\nEvidence:\n1. ls showed data.json after save\n2.';
    expect(svc.reviewWorkerReport(w, boss, report)).toEqual({ bounce: evidenceBounce([2], brief.done) });
  });

  it('delivers a report with evidence for every bullet, and a later follow-up report is not held to it', () => {
    const { rt, svc, boss } = setup({ briefSchema: true, doneEvidence: true });
    svc.spawn(boss, { name: 'w', ...brief });
    const w = idOf(rt, 'w');
    const ok = 'Done: built\nVerified: ran the tests\nFiles: none\nOpen: none\nFor siblings: none\nEvidence:\n1. ls showed data.json after save\n- listed in date order: page showed newest first';
    expect(svc.reviewWorkerReport(w, boss, ok)).toMatchObject({ text: expect.stringContaining('Evidence:') });
    expect(svc.reviewWorkerReport(w, boss, 'Done: fixed the typo\nVerified: reran, ok\nFiles: none')).toMatchObject({ text: expect.any(String) });
  });

  it('an Evidence block stands in for a missing Verified section after files were written', () => {
    const { rt, svc, boss } = setup({ briefSchema: true, doneEvidence: true });
    svc.spawn(boss, { name: 'w', ...brief });
    const w = idOf(rt, 'w');
    svc.onWorkerToolCall(w, 'Write', { file_path: 'a.js' });
    const report = 'Done: built\nEvidence:\n1. ls showed data.json after save\n2. page showed newest first';
    expect(svc.reviewWorkerReport(w, boss, report)).toMatchObject({ text: expect.stringContaining('Evidence:') });
  });

  it('does nothing when off, without the typed report, without done bullets, or for a reviewer', () => {
    const off = setup({ briefSchema: true, doneEvidence: false });
    off.svc.spawn(off.boss, { name: 'w', ...brief });
    expect(off.svc.reviewWorkerReport(idOf(off.rt, 'w'), off.boss, 'Done: x\nVerified: y')).toMatchObject({ text: expect.any(String) });

    const untyped = setup({ briefSchema: false, doneEvidence: true });
    untyped.svc.spawn(untyped.boss, { name: 'w', ...brief });
    expect(untyped.svc.reviewWorkerReport(idOf(untyped.rt, 'w'), untyped.boss, 'Done: x\nVerified: y')).toBeNull();

    const nobullets = setup({ briefSchema: true, doneEvidence: true });
    nobullets.svc.spawn(nobullets.boss, { name: 'w', goal: 'g', task: 'hang' });
    expect(nobullets.svc.reviewWorkerReport(idOf(nobullets.rt, 'w'), nobullets.boss, 'Done: x\nVerified: y')).toMatchObject({ text: expect.any(String) });

    const rev = setup({ briefSchema: true, doneEvidence: true, reviewWorkers: true });
    rev.svc.spawn(rev.boss, { name: 'rv', kind: 'review', ...brief });
    expect(rev.svc.reviewWorkerReport(idOf(rev.rt, 'rv'), rev.boss, 'PASS\nVerified: ran it')).toMatchObject({ text: expect.any(String) });
  });

  it('end to end: the bounce reaches the worker once, then its next report is delivered', async () => {
    const { rt, svc, boss } = setup({ briefSchema: true, doneEvidence: true });
    svc.spawn(boss, { name: 'w', goal: 'Add tags', done: ['saved to disk'], task: 'start' });
    const w = idOf(rt, 'w');
    await until(() => userTexts(rt, w).some((t) => t.startsWith('[console] your report has no evidence for Done-when bullet 1 "saved to disk"')));
    await until(() => hasResult(rt, boss, 'w'));
    expect(userTexts(rt, w).filter((t) => t.startsWith('[console] your report has no evidence'))).toHaveLength(1);
  });
});

describe('repoDigest', () => {
  it('adds a Repo outline block to the worker brief when the work folder has files', async () => {
    const { rt, svc, boss } = setup({ repoDigest: 'outline' });
    const dir = rt.manager.workingDir(boss);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'app.js'), 'module.exports = { run };');
    const reply = await svc.spawn(boss, { name: 'w', goal: 'Add tags' });
    expect(reply).toMatch(/^Started w\./);
    const w = idOf(rt, 'w');
    await until(() => userTexts(rt, w).length > 0);
    const task = userTexts(rt, w)[0]!;
    expect(task.startsWith('Goal: Add tags\n\nRepo outline (the files already in your work folder):\n1 file in 1 folder\n./ app.js ')).toBe(true);
    expect(task).toContain('{run}');
  });

  it('a second spawn in the burst reuses the outline (cached for 30 seconds)', async () => {
    const { rt, svc, boss } = setup({ repoDigest: 'outline' });
    const dir = rt.manager.workingDir(boss);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'app.js'), 'exports.a = 1;');
    await svc.spawn(boss, { name: 'a', goal: 'one' });
    fs.writeFileSync(path.join(dir, 'later.js'), 'exports.b = 1;');
    await svc.spawn(boss, { name: 'b', goal: 'two' });
    await until(() => userTexts(rt, idOf(rt, 'b')).length > 0);
    expect(userTexts(rt, idOf(rt, 'b'))[0]).toContain('1 file in 1 folder');
    expect(userTexts(rt, idOf(rt, 'b'))[0]).not.toContain('later.js');
  });

  it('an empty work folder, or the setting off, leaves the brief as it was', async () => {
    const on = setup({ repoDigest: 'outline' });
    fs.mkdirSync(on.rt.manager.workingDir(on.boss), { recursive: true });
    expect(await on.svc.spawn(on.boss, { name: 'w', goal: 'G' })).toMatch(/^Started w\./);
    await until(() => userTexts(on.rt, idOf(on.rt, 'w')).length > 0);
    expect(userTexts(on.rt, idOf(on.rt, 'w'))[0]).toBe('Goal: G');

    const off = setup();
    const dir = off.rt.manager.workingDir(off.boss);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'app.js'), 'exports.a = 1;');
    const reply = off.svc.spawn(off.boss, { name: 'w', goal: 'G' });
    expect(typeof reply).toBe('string');
    await until(() => userTexts(off.rt, idOf(off.rt, 'w')).length > 0);
    expect(userTexts(off.rt, idOf(off.rt, 'w'))[0]).toBe('Goal: G');
  });
});
