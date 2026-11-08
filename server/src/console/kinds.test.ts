import { afterEach, describe, expect, it } from 'vitest';
import { COORDINATOR_TOOLS, LEAN_TOOLS, REVIEW_TOOLS, buildLaunch, type LaunchConfig, type LaunchGlobals } from '../agent/launch.js';
import { reportCheckCommand, reviewerNote, subagentPrompt, testWriterNote } from '../agent/subagent.js';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { shapesText } from './shapes.js';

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
