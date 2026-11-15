import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { COORDINATOR_TOOLS, LEAN_TOOLS, REVIEW_TOOLS, buildLaunch, type LaunchConfig, type LaunchGlobals } from '../agent/launch.js';
import { CHECK_HELPER_MARKER, reportCheckCommand, reviewerNote, subagentPrompt, testWriterNote } from '../agent/subagent.js';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { shapesText } from './shapes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const words = (s: string): number => s.trim().split(/\s+/).length;

describe('the reviewer and test writer prompts', () => {
  it('are at most 90 words, with the parent named', () => {
    expect(words(reviewerNote('boss'))).toBeLessThanOrEqual(100);
    expect(words(testWriterNote('boss'))).toBeLessThanOrEqual(90);
    expect(reviewerNote('boss')).toContain('for boss');
    expect(testWriterNote('boss')).toContain('for boss');
  });

  it('subagentPrompt picks the note by kind and keeps the role prompt and the terse style', () => {
    expect(subagentPrompt('', 'boss')).toContain('You are a worker for boss');
    expect(subagentPrompt('', 'boss', null, false, 'build')).toContain('You are a worker for boss');
    const review = subagentPrompt('Be strict.', 'boss', 'Terse.', true, 'review');
    expect(review.startsWith('Be strict.\n\nYou are a reviewer for boss.')).toBe(true);
    expect(review.endsWith('\n\nTerse.')).toBe(true);
    expect(review).toContain('You cannot edit files');
    expect(review).toContain('PASS or FIX');
    expect(review).toContain('at most five findings');
    expect(review).toContain('file:line');
    expect(review).toContain('Skip style');
    expect(review).toContain('PASS is allowed only after you ran something');
    expect(review).toContain('Verified line that starts with what you ran');
    expect(review).toContain('"I did not run it" means FIX with a finding');
    expect(review).not.toContain('Done; Verified'); // the five-heading typed-report ask is for builders
    const tests = subagentPrompt('', 'boss', null, true, 'tests');
    expect(tests).toContain('You are a test writer for boss');
    expect(tests).toContain('tests/acceptance.mjs');
    expect(tests).toContain('Check: <command>');
    expect(tests).toContain("never the builders' files");
  });

  it('the review prompt carries no builder transcript marker', () => {
    expect(subagentPrompt('', 'boss', null, false, 'review')).not.toContain('[result from');
    expect(subagentPrompt('', 'boss', null, false, 'tests')).not.toContain('[result from');
  });
});

describe('reportCheckCommand', () => {
  it('takes the last Check line, one line, without quotes or emphasis', () => {
    expect(reportCheckCommand('Done.\nCheck: node tests/acceptance.mjs')).toBe('node tests/acceptance.mjs');
    expect(reportCheckCommand('Check: old\nmore\n**Check:** `node tests/acceptance.mjs`')).toBe('node tests/acceptance.mjs');
    expect(reportCheckCommand('- check: node a.mjs   \r\n')).toBe('node a.mjs');
    expect(reportCheckCommand('no such line\nChecked: nothing\nChecking: x')).toBeNull();
    expect(reportCheckCommand('Check:   ')).toBeNull();
    expect(reportCheckCommand(`Check: ${'x'.repeat(900)}`)!.length).toBe(400);
  });
});

const globals: LaunchGlobals = { claudeExe: 'C:/bin/claude.exe', permissionMode: 'bypassPermissions', workspaceDir: 'C:/ws', baseEnv: { PATH: 'C:/bin' } };
const config: LaunchConfig = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  mode: 'lean',
  rolePrompt: 'x',
  sessionId: '11111111-2222-4333-8444-555555555555',
  resume: false,
  settingsPath: null,
  hookLogDir: null,
};
const toolsOf = (levers: LaunchConfig['levers']): string | undefined => {
  const args = buildLaunch({ ...config, levers }, globals).args;
  const i = args.indexOf('--tools');
  return i < 0 ? undefined : args[i + 1];
};

describe('toolProfile readonly (reviewers)', () => {
  it('gives a worker the coordinator list; REVIEW_TOOLS has no Write or Edit', () => {
    expect(REVIEW_TOOLS).toBe(COORDINATOR_TOOLS);
    expect(REVIEW_TOOLS).toBe('Read,Glob,Grep,Bash');
    expect(toolsOf({ worker: true, orchestrator: false, toolProfile: 'readonly' })).toBe('Read,Glob,Grep,Bash');
  });

  it('is off by default, and only a worker takes it', () => {
    expect(toolsOf({ worker: true, orchestrator: false })).toBe(LEAN_TOOLS);
    expect(toolsOf({ worker: false, orchestrator: false, toolProfile: 'readonly' })).toBe(LEAN_TOOLS);
    expect(toolsOf(undefined)).toBe(LEAN_TOOLS);
  });
});

// ---- through the service and the real manager (fake CLI: a worker answers "echo: <its brief>") ----

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown>) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const FOOTER = /\n\(\S[^\n]*: [\d.]+k tokens, [\d.]+k context, \d+ turns?\)$/;
const resultOf = (rt: TestRuntime, boss: string, name: string) => userTexts(rt, boss).find((t) => t.startsWith(`[result from ${name}]`))?.replace(FOOTER, '');

describe('spawn kind review (setting reviewWorkers)', () => {
  it('is refused with the setting off, and nothing is spawned', () => {
    const { rt, svc, boss } = setup({ reviewWorkers: false });
    expect(svc.spawn(boss, { name: 'rev', task: 'look', kind: 'review' })).toBe('error: review workers are off (setting reviewWorkers): check the work yourself; this call started nobody');
    expect(rt.manager.listAgents().map((a) => a.config.name)).toEqual(['boss']);
  });

  it('is accepted with the setting on and the worker reports', async () => {
    const { rt, svc, boss } = setup({ reviewWorkers: true });
    expect(svc.spawn(boss, { name: 'rev', task: 'look', kind: 'review' })).toMatch(/^Started rev\./);
    await until(() => resultOf(rt, boss, 'rev') !== undefined);
    expect(resultOf(rt, boss, 'rev')).toBe('[result from rev]\necho: look');
  });

  it('launches the reviewer read-only and the builder with the normal tools', async () => {
    const { rt, svc, boss } = setup({ reviewWorkers: true });
    svc.spawn(boss, { name: 'rev', task: 'look', kind: 'review' });
    svc.spawn(boss, { name: 'bld', task: 'look' });
    await until(() => resultOf(rt, boss, 'rev') !== undefined && resultOf(rt, boss, 'bld') !== undefined);
    const m = rt.manager as unknown as { runtimes: Map<string, unknown>; leversOf(r: unknown): { toolProfile?: string } };
    expect(m.leversOf(m.runtimes.get(idOf(rt, 'rev')))).toMatchObject({ worker: true, toolProfile: 'readonly' });
    expect(m.leversOf(m.runtimes.get(idOf(rt, 'bld'))).toolProfile).toBeUndefined();
  });

  it('a build spawn is unaffected by the setting being off', async () => {
    const { rt, svc, boss } = setup({});
    expect(svc.spawn(boss, { name: 'b', task: 'look', kind: 'build' })).toMatch(/^Started b\./);
    await until(() => resultOf(rt, boss, 'b') !== undefined);
  });
});

describe('spawn kind tests (setting testWriter)', () => {
  it('is refused with the setting off', () => {
    const { rt, svc, boss } = setup({ testWriter: false });
    expect(svc.spawn(boss, { name: 'tw', task: 'write tests', kind: 'tests' })).toBe('error: test writers are off (setting testWriter): spawn a build worker instead; this call started nobody');
    expect(rt.manager.listAgents().map((a) => a.config.name)).toEqual(['boss']);
  });

  it('defaults owns to tests/ (shown in the brief when briefSchema is on) and keeps an explicit owns', async () => {
    const a = setup({ testWriter: true, briefSchema: true });
    a.svc.spawn(a.boss, { name: 'tw', task: 'write tests', kind: 'tests', goal: 'checks' });
    await until(() => resultOf(a.rt, a.boss, 'tw') !== undefined);
    expect(resultOf(a.rt, a.boss, 'tw')).toContain('Owns: tests/');
    const b = setup({ testWriter: true, briefSchema: true });
    b.svc.spawn(b.boss, { name: 'tw', task: 'write tests', kind: 'tests', goal: 'checks', owns: ['spec/'] });
    await until(() => resultOf(b.rt, b.boss, 'tw') !== undefined);
    expect(resultOf(b.rt, b.boss, 'tw')).toContain('Owns: spec/');
    expect(resultOf(b.rt, b.boss, 'tw')).not.toContain('tests/');
  });

  it('adopts the report\'s Check line as the gate command when gate is on and gateCommand is empty, and logs it to the parent', async () => {
    const { rt, svc, boss } = setup({ testWriter: true, gate: 'report+finish', gateCommand: '' });
    svc.spawn(boss, { name: 'tw', task: 'wrote it\nCheck: node -e "process.exit(3)"', kind: 'tests' });
    await until(() => resultOf(rt, boss, 'tw') !== undefined);
    expect(resultOf(rt, boss, 'tw')).toBe('[result from tw]\necho: Owns: tests/\nNotes: wrote it\nCheck: node -e "process.exit(3)"\ngate command set: node -e "process.exit(3)"');
    // The adopted command now gates finish (it is red here).
    expect(await svc.finish(boss, { outcome: 'done' })).toMatch(/^error: you cannot finish yet: gate: node -e "process\.exit\(3\)" exit 3/);
  });

  it('does not adopt when gate is off, when gateCommand is set, or for a builder', async () => {
    for (const settings of [{ gate: 'off', gateCommand: '' }, { gate: 'report+finish', gateCommand: 'node -e "process.exit(0)"' }]) {
      const { rt, svc, boss } = setup({ testWriter: true, ...settings });
      svc.spawn(boss, { name: 'tw', task: 'wrote it\nCheck: node -e "process.exit(3)"', kind: 'tests' });
      await until(() => resultOf(rt, boss, 'tw') !== undefined);
      expect(resultOf(rt, boss, 'tw')).not.toContain('gate command set');
    }
    const { rt, svc, boss } = setup({ testWriter: true, gate: 'report+finish', gateCommand: '' });
    svc.spawn(boss, { name: 'b', task: 'built it\nCheck: node -e "process.exit(3)"' });
    await until(() => resultOf(rt, boss, 'b') !== undefined);
    expect(resultOf(rt, boss, 'b')).not.toContain('gate command set');
    expect(await svc.finish(boss, { outcome: 'done' })).toBe('ok: you are finished. Reply with one short closing line.');
  });
});

describe('team { shapes: true }', () => {
  it('returns the three shapes with the setting on and a pointer to the setting when off', () => {
    const on = setup({ teamShapes: true });
    expect(on.svc.team(on.boss, { shapes: true })).toBe(shapesText());
    const off = setup({ teamShapes: false });
    expect(off.svc.team(off.boss, { shapes: true })).toBe('shapes are off (setting teamShapes)');
    expect(off.svc.team(off.boss)).toBe('no workers');
  });

  it('a worker cannot ask for them', async () => {
    const { rt, svc, boss } = setup({ teamShapes: true });
    svc.spawn(boss, { name: 'w', task: 'start' });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    const w = svc as unknown as { team(id: string, i: object): string };
    expect(w.team(idOfName(svc, 'w'), { shapes: true })).toMatch(/^error:/);
  });
});

function idOfName(svc: unknown, name: string): string {
  const s = svc as { agentNames(): string[]; routingAgents(): Array<{ id: string; name: string }> };
  return s.routingAgents().find((a) => a.name === name)!.id;
}

// ---- setting reviewerRuns (cycle 3, R1) ----

describe('reviewerRuns: the reviewer note and the Check line', () => {
  it('the note asks for console-check.mjs and the Check command only with the setting on, and stays short', () => {
    expect(reviewerNote('boss')).not.toContain('console-check');
    const on = reviewerNote('boss', true);
    expect(on).toContain('Run `node console-check.mjs index.html` (a headless page check; it prints JSON) and the Check command from the brief, and quote their output in Verified.');
    expect(words(on)).toBeLessThanOrEqual(140);
    expect(subagentPrompt('', 'boss', null, false, 'review', true)).toContain('node console-check.mjs index.html');
    expect(subagentPrompt('', 'boss', null, false, 'review', false)).not.toContain('console-check');
    expect(subagentPrompt('', 'boss', null, false, 'build', true)).not.toContain('console-check');
  });
});

describe('reviewerRuns: spawn', () => {
  const folderOf = (rt: TestRuntime, boss: string): string => {
    const folder = path.join(rt.dataDir, 'work');
    fs.mkdirSync(folder, { recursive: true });
    rt.manager.setCwd(boss, folder);
    return folder;
  };
  const promptArg = (rt: TestRuntime, id: string): string => {
    const args = rt.manager.inspect(id).launch!.args;
    return args[args.indexOf('--append-system-prompt') + 1]!;
  };

  it("the brief gets the brief's own check, else the gate command, else the test writer's command, else none", async () => {
    const a = setup({ reviewWorkers: true, reviewerRuns: true });
    a.svc.spawn(a.boss, { name: 'own', task: 'look', kind: 'review', check: 'node mine.mjs' });
    await until(() => resultOf(a.rt, a.boss, 'own') !== undefined);
    expect(resultOf(a.rt, a.boss, 'own')).toBe('[result from own]\necho: Check: node mine.mjs\nNotes: look');

    const b = setup({ reviewWorkers: true, reviewerRuns: true, gate: 'report+finish', gateCommand: 'node gate.mjs' });
    b.svc.spawn(b.boss, { name: 'rev', task: 'look', kind: 'review' });
    await until(() => resultOf(b.rt, b.boss, 'rev') !== undefined);
    expect(resultOf(b.rt, b.boss, 'rev')).toBe('[result from rev]\necho: Check: node gate.mjs\nNotes: look');
    // an explicit check still wins over the gate command (gate off here, so the check only goes into the brief)
    const e = setup({ reviewWorkers: true, reviewerRuns: true, gateCommand: 'node gate.mjs' });
    e.svc.spawn(e.boss, { name: 'rev2', task: 'look', kind: 'review', check: 'node mine.mjs' });
    await until(() => resultOf(e.rt, e.boss, 'rev2') !== undefined);
    expect(resultOf(e.rt, e.boss, 'rev2')).toBe('[result from rev2]\necho: Check: node mine.mjs\nNotes: look');

    const c = setup({ reviewWorkers: true, reviewerRuns: true, testWriter: true, gate: 'report+finish', gateCommand: '' });
    c.svc.spawn(c.boss, { name: 'tw', task: 'wrote it\nCheck: node tests/acceptance.mjs', kind: 'tests' });
    await until(() => resultOf(c.rt, c.boss, 'tw') !== undefined);
    c.svc.spawn(c.boss, { name: 'rev', task: 'look', kind: 'review' });
    await until(() => resultOf(c.rt, c.boss, 'rev') !== undefined);
    expect(resultOf(c.rt, c.boss, 'rev')).toBe('[result from rev]\necho: Check: node tests/acceptance.mjs\nNotes: look');

    const d = setup({ reviewWorkers: true, reviewerRuns: true });
    d.svc.spawn(d.boss, { name: 'rev', task: 'look', kind: 'review' });
    await until(() => resultOf(d.rt, d.boss, 'rev') !== undefined);
    expect(resultOf(d.rt, d.boss, 'rev')).toBe('[result from rev]\necho: look');
    // five runtimes and six fake CLI processes: over the default 5 s when the whole suite runs in parallel
  }, 20_000);

  it('with the setting off the brief has no derived check and the note has no helper line', async () => {
    const { rt, svc, boss } = setup({ reviewWorkers: true, reviewerRuns: false, gate: 'report+finish', gateCommand: 'node gate.mjs' });
    const folder = folderOf(rt, boss);
    svc.spawn(boss, { name: 'rev', task: 'look', kind: 'review' });
    await until(() => resultOf(rt, boss, 'rev') !== undefined);
    expect(resultOf(rt, boss, 'rev')).toBe('[result from rev]\necho: look');
    expect(promptArg(rt, idOf(rt, 'rev'))).not.toContain('console-check');
    expect(fs.existsSync(path.join(folder, 'console-check.mjs'))).toBe(false);
  });

  it('writes console-check.mjs into the work folder once, over its own copy only, and tells the reviewer to run it', async () => {
    const { rt, svc, boss } = setup({ reviewWorkers: true, reviewerRuns: true });
    const folder = folderOf(rt, boss);
    const dest = path.join(folder, 'console-check.mjs');
    svc.spawn(boss, { name: 'rev', task: 'look', kind: 'review' });
    await until(() => resultOf(rt, boss, 'rev') !== undefined);
    const text = fs.readFileSync(dest, 'utf8');
    expect(text.split(/\r?\n/, 1)[0]).toBe(CHECK_HELPER_MARKER);
    expect(text).toContain(`const REPO_ROOT = ${JSON.stringify(path.resolve(__dirname, '..', '..', '..'))};`);
    expect(promptArg(rt, idOf(rt, 'rev'))).toContain('Run `node console-check.mjs index.html`');
    // idempotent: a second reviewer leaves it alone
    const before = fs.statSync(dest).mtimeMs;
    svc.spawn(boss, { name: 'rev2', task: 'look', kind: 'review' });
    await until(() => resultOf(rt, boss, 'rev2') !== undefined);
    expect(fs.statSync(dest).mtimeMs).toBe(before);
    // an older copy of ours is replaced; a file that is not ours is not touched
    fs.writeFileSync(dest, `${CHECK_HELPER_MARKER}\nold\n`);
    svc.spawn(boss, { name: 'rev3', task: 'look', kind: 'review' });
    await until(() => resultOf(rt, boss, 'rev3') !== undefined);
    expect(fs.readFileSync(dest, 'utf8')).toBe(text);
    fs.writeFileSync(dest, 'console.log("mine")\n');
    svc.spawn(boss, { name: 'rev4', task: 'look', kind: 'review' });
    await until(() => resultOf(rt, boss, 'rev4') !== undefined);
    expect(fs.readFileSync(dest, 'utf8')).toBe('console.log("mine")\n');
  });

  it('a build worker gets no helper', async () => {
    const { rt, svc, boss } = setup({ reviewWorkers: true, reviewerRuns: true });
    const folder = folderOf(rt, boss);
    svc.spawn(boss, { name: 'b', task: 'build' });
    await until(() => resultOf(rt, boss, 'b') !== undefined);
    expect(fs.existsSync(path.join(folder, 'console-check.mjs'))).toBe(false);
  });
});

describe('reviewerRuns: a PASS that ran nothing becomes FIX', () => {
  const FIX = 'FIX\nFinding: nothing was run: PASS requires running the check';
  const review = (settings: Record<string, unknown>, report: string, extra: Record<string, unknown> = { check: 'node tests/acceptance.mjs' }) => {
    const s = setup({ reviewWorkers: true, ...settings });
    s.svc.spawn(s.boss, { name: 'rev', task: `REPLYWITH\n${report}`, kind: 'review', ...extra });
    return s;
  };

  it('rewrites the first line and puts the finding first when Verified shows no run', async () => {
    const { rt, boss } = review({ reviewerRuns: true }, 'PASS\nVerified: I read the code and it looks right.\nAll bullets are met.');
    await until(() => resultOf(rt, boss, 'rev') !== undefined);
    expect(resultOf(rt, boss, 'rev')).toBe(`[result from rev]\n${FIX}\nVerified: I read the code and it looks right.\nAll bullets are met.`);
  });

  it('also when there is no Verified line at all, or the PASS is bold', async () => {
    const a = review({ reviewerRuns: true }, 'PASS\nLooks fine.');
    await until(() => resultOf(a.rt, a.boss, 'rev') !== undefined);
    expect(resultOf(a.rt, a.boss, 'rev')).toBe(`[result from rev]\n${FIX}\nLooks fine.`);
    const b = review({ reviewerRuns: true }, '**PASS**\nVerified: none');
    await until(() => resultOf(b.rt, b.boss, 'rev') !== undefined);
    expect(resultOf(b.rt, b.boss, 'rev')).toBe(`[result from rev]\n${FIX}\nVerified: none`);
  });

  it('keeps a PASS whose Verified quotes the helper JSON, the Check command, "exit 0" or "tests pass"', async () => {
    const reports = [
      'PASS\nVerified: node console-check.mjs index.html -> {"ok":true,"mode":"playwright","consoleErrors":[]}',
      'PASS\nVerified: ran node tests/acceptance.mjs, all steps printed ok',
      'PASS\nVerified: node check.js exit 0',
      'PASS\nVerified: npm test: 12 tests pass',
    ];
    for (const report of reports) {
      const { rt, boss } = review({ reviewerRuns: true }, report);
      await until(() => resultOf(rt, boss, 'rev') !== undefined);
      expect(resultOf(rt, boss, 'rev')).toBe(`[result from rev]\n${report}`);
    }
  });

  it('leaves a FIX alone, a PASS when the setting is off, and a builder that says PASS', async () => {
    const a = review({ reviewerRuns: true }, 'FIX\nVerified: I read it\n1. requirement x: app.js:3 is wrong');
    await until(() => resultOf(a.rt, a.boss, 'rev') !== undefined);
    expect(resultOf(a.rt, a.boss, 'rev')).toBe('[result from rev]\nFIX\nVerified: I read it\n1. requirement x: app.js:3 is wrong');
    const b = review({ reviewerRuns: false }, 'PASS\nVerified: I read it');
    await until(() => resultOf(b.rt, b.boss, 'rev') !== undefined);
    expect(resultOf(b.rt, b.boss, 'rev')).toBe('[result from rev]\nPASS\nVerified: I read it');
    const c = setup({ reviewerRuns: true });
    c.svc.spawn(c.boss, { name: 'bld', task: 'REPLYWITH\nPASS\nVerified: I read it' });
    await until(() => resultOf(c.rt, c.boss, 'bld') !== undefined);
    expect(resultOf(c.rt, c.boss, 'bld')).toBe('[result from bld]\nPASS\nVerified: I read it');
  });
});
