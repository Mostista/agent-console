import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { until, makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { config } from '../config.js';
import { EventParser } from './parser.js';
import { FINISH_TOOL_NAME, buildAgentSettings, buildFinishStopHookSettings } from './launch.js';

/** The finish-stop hook: after an accepted `finish` the agent's turn ends without a closing-line API call. */

const HOOK = config.finishStopHook;
const FIXTURE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'test', 'fixtures', 'haiku-finish-hook-stopped.jsonl');

function runHook(input: unknown): { stdout: string; status: number | null } {
  const r = spawnSync(process.execPath, [HOOK], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8' });
  return { stdout: r.stdout, status: r.status };
}
const finishCall = (tool_response: unknown, tool_name = FINISH_TOOL_NAME) => ({ hook_event_name: 'PostToolUse', tool_name, tool_input: { outcome: 'done' }, tool_response });
const OK = 'ok: you are finished. Reply with one short closing line.';

describe('hooks/finish-stop-hook.mjs', () => {
  it('stops the turn after an accepted finish (continue: false with a stopReason)', () => {
    const r = runHook(finishCall([{ type: 'text', text: OK }]));
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ continue: false, stopReason: expect.stringContaining('finished') });
  });

  it('accepts every response shape and the "Marked N open milestones done." prefix', () => {
    for (const response of [
      OK,
      [{ type: 'text', text: OK }],
      { content: [{ type: 'text', text: OK }] },
      [{ type: 'text', text: `Marked the last milestone done. ${OK}` }],
      [{ type: 'text', text: `Marked 3 open milestones done. ${OK}` }],
    ]) {
      expect(JSON.parse(runHook(finishCall(response)).stdout).continue, JSON.stringify(response)).toBe(false);
    }
  });

  it('leaves a refused finish alone, so the agent can fix it and try again', () => {
    for (const text of ['error: you cannot finish yet: 1 question still open', 'error: outcome is required', 'error: you have already finished', 'error: subagents finish on their own once their reply is delivered']) {
      expect(runHook(finishCall([{ type: 'text', text }])).stdout, text).toBe('');
    }
  });

  it('ignores other tools, and never fails on odd or empty input', () => {
    expect(runHook(finishCall([{ type: 'text', text: OK }], 'mcp__console__milestones')).stdout).toBe('');
    expect(runHook(finishCall([{ type: 'text', text: OK }], 'Bash')).stdout).toBe('');
    for (const bad of ['', 'not json', '{}', JSON.stringify(finishCall(undefined)), JSON.stringify(finishCall(null)), JSON.stringify(finishCall(42))]) {
      const r = runHook(bad);
      expect(r.status, bad).toBe(0);
      expect(r.stdout, bad).toBe('');
    }
  });
});

describe('finish-stop hook settings', () => {
  const script = 'C:\\agent-console\\server\\hooks\\finish-stop-hook.mjs';
  it('is a PostToolUse hook on the console finish tool, with forward slashes', () => {
    expect(FINISH_TOOL_NAME).toBe('mcp__console__finish');
    expect(buildFinishStopHookSettings(script)).toEqual({
      hooks: { PostToolUse: [{ matcher: 'mcp__console__finish', hooks: [{ type: 'command', command: 'node "C:/agent-console/server/hooks/finish-stop-hook.mjs"' }] }] },
    });
  });

  it('is added to the agent settings in every mode, next to the read guard (lean) and fastMode', () => {
    const base = { model: 'claude-opus-4-8', fastMode: true, readGuardHook: 'C:/h/read-guard-hook.mjs', finishStopHook: 'C:/h/finish-stop-hook.mjs' };
    expect(buildAgentSettings({ ...base, mode: 'off' })).toMatchObject({ fastMode: true, hooks: { PostToolUse: [{ matcher: FINISH_TOOL_NAME }] } });
    expect(buildAgentSettings({ ...base, mode: 'off' })?.hooks).not.toHaveProperty('PreToolUse');
    const lean = buildAgentSettings({ ...base, mode: 'lean' });
    expect(lean).toMatchObject({ hooks: { PreToolUse: [{ matcher: 'Read' }], PostToolUse: [{ matcher: FINISH_TOOL_NAME }] } });
    expect(buildAgentSettings({ ...base, mode: 'ultra' })).toMatchObject({ hooks: { PreToolUse: [{ matcher: 'Read' }], PostToolUse: [{ matcher: FINISH_TOOL_NAME }] } });
  });

  it('without the hook the settings are what they were (off mode needs no file at all)', () => {
    const base = { model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: 'C:/h/read-guard-hook.mjs' };
    expect(buildAgentSettings({ ...base, mode: 'off' })).toBeNull();
    expect(buildAgentSettings({ ...base, mode: 'off', finishStopHook: null })).toBeNull();
    expect(buildAgentSettings({ ...base, mode: 'lean', finishStopHook: null })?.hooks).not.toHaveProperty('PostToolUse');
  });
});

describe('a turn the hook ended (real CLI output, haiku 5.5)', () => {
  const lines = fs.readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean);
  const parser = new EventParser();
  const outputs = lines.map((l, i) => parser.feed(l, Date.parse('2026-10-31T12:00:00Z') + i * 100));

  it('has the finish call and its tool result but no closing assistant text', () => {
    const kinds = outputs.flatMap((o) => o.items).map((i) => i.kind);
    expect(kinds).toEqual(['tool_call', 'tool_result', 'turn_end']);
  });

  it('is an ordinary successful turn end with an empty result text, so the manager finishes the agent as before', () => {
    const ends = outputs.flatMap((o) => (o.turnEnded ? [o.turnEnded] : []));
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ isError: false, resultText: '' });
    expect(ends[0]!.tokensDelta).toBeGreaterThan(0);
  });
});

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});
function setup(options: Parameters<typeof makeRuntime>[0] = {}): TestRuntime {
  const rt = makeRuntime(options);
  runtimes.push(rt);
  return rt;
}
const settingsOf = (rt: TestRuntime, id: string): Record<string, unknown> | null => {
  const file = path.join(rt.dataDir, 'agents', id, 'settings.json');
  return fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>) : null;
};

describe('the manager and the finish-stop hook', () => {
  it('writes the hook into every top-level agent settings file by default (also off mode), and passes --settings', async () => {
    const rt = setup();
    for (const mode of ['off', 'lean'] as const) {
      const id = rt.manager.createAgent({ name: `a-${mode}`, role: 'orchestrator', model: 'claude-haiku-5-5', mode }).config.id;
      rt.manager.sendMessage(id, 'hello');
      await until(() => rt.manager.getAgent(id).status.state === 'waiting');
      expect(JSON.stringify(settingsOf(rt, id)), mode).toContain(FINISH_TOOL_NAME);
      const args = rt.manager.inspect(id).launch!.args;
      expect(args[args.indexOf('--settings') + 1], mode).toBe(path.join(rt.dataDir, 'agents', id, 'settings.json'));
    }
  });

  it('CONSOLE_FINISH_CLOSING_LINE=1 (finishClosingLine) restores the old launch: no finish hook, and off mode has no settings file', async () => {
    const rt = setup({ finishClosingLine: true });
    const off = rt.manager.createAgent({ name: 'plain-off', role: 'orchestrator', model: 'claude-haiku-5-5', mode: 'off' }).config.id;
    const lean = rt.manager.createAgent({ name: 'plain-lean', role: 'orchestrator', model: 'claude-haiku-5-5', mode: 'lean' }).config.id;
    for (const id of [off, lean]) {
      rt.manager.sendMessage(id, 'hello');
      await until(() => rt.manager.getAgent(id).status.state === 'waiting');
    }
    expect(settingsOf(rt, off)).toBeNull();
    expect(rt.manager.inspect(off).launch!.args).not.toContain('--settings');
    expect(JSON.stringify(settingsOf(rt, lean))).not.toContain('PostToolUse');
  });

  it('gives subagents and plain control agents no finish hook (they have no finish tool)', async () => {
    const rt = setup();
    rt.manager.updateSettings({ rosterReminders: false }); // no idle-team nudge turn still running when the test ends
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    expect(rt.console.spawn(boss, { name: 'scout', task: 'hello', model: 'haiku' })).toMatch(/^Started scout/);
    const scout = rt.manager.listAgents().find((a) => a.config.name === 'scout')!.config.id;
    await until(() => rt.manager.inspect(scout).launch !== undefined && rt.manager.inspect(scout).launch !== null);
    expect(JSON.stringify(settingsOf(rt, scout))).not.toContain('PostToolUse');

    const plain = setup({ plainAgents: true });
    const p = plain.manager.createAgent({ name: 'p', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    plain.manager.sendMessage(p, 'hello');
    await until(() => plain.manager.getAgent(p).status.state === 'waiting');
    expect(JSON.stringify(settingsOf(plain, p))).not.toContain('PostToolUse');
  });

  it('a hook-ended turn: finish is delivered, the turn ends with no closing text, the process is stopped and the agent is on the shelf with its report', async () => {
    const rt = setup();
    const w = rt.manager.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    rt.manager.sendMessage(w, 'hookstop');
    await until(() => rt.manager.getAgent(w).status.state === 'working');
    const pid = rt.manager.inspect(w).pid;
    expect(pid).toBeDefined();

    // The agent's finish call reaches the console while the turn runs; then the hook ends the turn (the fake CLI plays that part).
    expect(rt.console.finish(w, { outcome: 'Wrote the intro.' })).toBe(OK);
    await until(() => rt.manager.getAgent(w).finished !== null);

    const items = rt.manager.transcript(w, 0, 100).items;
    expect(items.map((i) => i.kind)).toEqual(['status', 'user_message', 'tool_call', 'tool_result', 'turn_end', 'status', 'status']); // started ... stopped, finished
    expect(items.some((i) => i.kind === 'assistant_text')).toBe(false); // no closing line
    const a = rt.manager.getAgent(w);
    expect(a.finished!.report).toMatchObject({ outcome: 'Wrote the intro.', source: 'agent' });
    expect(a.status.state).toBe('stopped');
    expect(rt.manager.inspect(w).pid).toBeUndefined(); // process ended
    expect(rt.manager.timeline(w, 20).find((e) => e.kind === 'finished')!.text).toBe('Finished: Wrote the intro.');
    expect(rt.messages.some((m) => m.type === 'agent.updated' && m.agent.finished != null)).toBe(true);
  });
});
