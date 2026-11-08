import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_RESULT_CHARS } from '@console/shared';
import { until, makeRuntime, type TestRuntime } from '../../test/helpers.js';
import {
  CACHE_TTL_ENV,
  COORDINATOR_TOOLS,
  LEAN_TOOLS,
  buildAgentSettings,
  buildLaunch,
  resolveRtkExe,
  type LaunchConfig,
  type LaunchGlobals,
} from './launch.js';
import { TURN_LIMIT_NOTE, endedAtTurnLimit, formatResultMessage, subagentPrompt } from './subagent.js';
import { repoRoot } from '../config.js';
import { parseUpdateSettings } from '../validate.js';

const SESSION = '11111111-2222-4333-8444-555555555555';
const globals: LaunchGlobals = { claudeExe: 'C:/bin/claude.exe', permissionMode: 'bypassPermissions', workspaceDir: 'C:/ws', baseEnv: { PATH: 'C:/bin', CLAUDE_CODE_PROMPT_CACHE_TTL: 'inherited' } };
const base: LaunchConfig = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  mode: 'lean',
  rolePrompt: '',
  sessionId: SESSION,
  resume: false,
  settingsPath: 'C:/data/agents/a1/settings.json',
  hookLogDir: 'C:/data/logs/a1/hooks',
};
const toolsOf = (args: string[]): string | undefined => args[args.indexOf('--tools') + 1];

describe('orchestratorTools', () => {
  const orch = { worker: false, orchestrator: true };
  it('coordinator: a top-level orchestrator gets Read, Glob, Grep, Bash', () => {
    expect(COORDINATOR_TOOLS).toBe('Read,Glob,Grep,Bash');
    const l = buildLaunch({ ...base, levers: { ...orch, orchestratorTools: 'coordinator' } }, globals);
    expect(toolsOf(l.args)).toBe('Read,Glob,Grep,Bash');
    expect(l.args).toContain('--exclude-dynamic-system-prompt-sections');
  });
  it('full (or no levers): the lean list', () => {
    expect(toolsOf(buildLaunch({ ...base, levers: { ...orch, orchestratorTools: 'full' } }, globals).args)).toBe(LEAN_TOOLS);
    expect(toolsOf(buildLaunch(base, globals).args)).toBe(LEAN_TOOLS);
  });
  it('coordinator leaves workers and other roles on the lean list', () => {
    expect(toolsOf(buildLaunch({ ...base, levers: { worker: true, orchestrator: false, orchestratorTools: 'coordinator' } }, globals).args)).toBe(LEAN_TOOLS);
    expect(toolsOf(buildLaunch({ ...base, levers: { worker: false, orchestrator: false, orchestratorTools: 'coordinator' } }, globals).args)).toBe(LEAN_TOOLS);
  });
  it('ultra honours it too; off mode passes no --tools at all', () => {
    expect(toolsOf(buildLaunch({ ...base, mode: 'ultra', levers: { ...orch, orchestratorTools: 'coordinator' } }, globals).args)).toBe(COORDINATOR_TOOLS);
    expect(buildLaunch({ ...base, mode: 'off', levers: { ...orch, orchestratorTools: 'coordinator' } }, globals).args).not.toContain('--tools');
  });
});

describe('workerCacheTtl', () => {
  it('5m: a worker gets CLAUDE_CODE_PROMPT_CACHE_TTL=5m', () => {
    const l = buildLaunch({ ...base, levers: { worker: true, orchestrator: false, workerCacheTtl: '5m' } }, globals);
    expect(l.env[CACHE_TTL_ENV]).toBe('5m');
  });
  it('1h or no lever: the variable is not set (an inherited one is stripped like every CLAUDE* variable)', () => {
    expect(buildLaunch({ ...base, levers: { worker: true, orchestrator: false, workerCacheTtl: '1h' } }, globals).env[CACHE_TTL_ENV]).toBeUndefined();
    expect(buildLaunch(base, globals).env[CACHE_TTL_ENV]).toBeUndefined();
  });
  it('an orchestrator never gets it', () => {
    expect(buildLaunch({ ...base, levers: { worker: false, orchestrator: true, workerCacheTtl: '5m' } }, globals).env[CACHE_TTL_ENV]).toBeUndefined();
  });
});

describe('workerMaxTurns', () => {
  it('> 0: a worker gets --max-turns <n>', () => {
    const l = buildLaunch({ ...base, levers: { worker: true, orchestrator: false, maxTurns: 40 } }, globals);
    expect(l.args[l.args.indexOf('--max-turns') + 1]).toBe('40');
  });
  it('0, missing, or not a worker: no --max-turns', () => {
    expect(buildLaunch({ ...base, levers: { worker: true, orchestrator: false, maxTurns: 0 } }, globals).args).not.toContain('--max-turns');
    expect(buildLaunch({ ...base, levers: { worker: true, orchestrator: false } }, globals).args).not.toContain('--max-turns');
    expect(buildLaunch({ ...base, levers: { worker: false, orchestrator: true, maxTurns: 40 } }, globals).args).not.toContain('--max-turns');
  });
});

describe('rtk hook in the settings file', () => {
  const input = { mode: 'lean' as const, model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: 'C:/h/read-guard-hook.mjs' };
  it('adds a PreToolUse Bash hook after the read guard, forward slashes', () => {
    const s = buildAgentSettings({ ...input, rtkPath: 'C:\\Users\\me\\rtk.exe' }) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } };
    expect(s.hooks.PreToolUse.map((h) => h.matcher)).toEqual(['Read', 'Bash']);
    expect(s.hooks.PreToolUse[1]).toEqual({ matcher: 'Bash', hooks: [{ type: 'command', command: '"C:/Users/me/rtk.exe" hook claude' }] });
  });
  it('is the only hook in off mode, and sits next to the finish-stop hook', () => {
    const s = buildAgentSettings({ ...input, mode: 'off', rtkPath: 'C:/r/rtk.exe', finishStopHook: 'C:/h/f.mjs' }) as { hooks: Record<string, unknown[]> };
    expect(Object.keys(s.hooks).sort()).toEqual(['PostToolUse', 'PreToolUse']);
    expect(s.hooks.PreToolUse).toHaveLength(1);
  });
  it('null or missing rtkPath: no rtk hook (off mode: no settings at all)', () => {
    expect(buildAgentSettings({ ...input, mode: 'off', rtkPath: null })).toBeNull();
    expect((buildAgentSettings({ ...input, rtkPath: null }) as { hooks: { PreToolUse: unknown[] } }).hooks.PreToolUse).toHaveLength(1);
  });
});

describe('resolveRtkExe', () => {
  const has = (...files: string[]) => (p: string) => files.includes(p);
  it('finds rtk.exe on a Windows PATH, first match wins', () => {
    const env = { Path: 'C:\\a;;"C:\\b";C:\\c' };
    expect(resolveRtkExe(env, 'win32', has('C:\\b\\rtk.exe', 'C:\\c\\rtk.exe'))).toBe('C:\\b\\rtk.exe');
  });
  it('returns null when it is nowhere, or PATH is missing', () => {
    expect(resolveRtkExe({ PATH: 'C:\\a;C:\\b' }, 'win32', has())).toBeNull();
    expect(resolveRtkExe({}, 'win32', has('rtk.exe'))).toBeNull();
  });
  it('RTK_PATH wins when the file exists, and is ignored when it does not', () => {
    expect(resolveRtkExe({ RTK_PATH: 'D:\\tools\\rtk.exe', PATH: 'C:\\a' }, 'win32', has('D:\\tools\\rtk.exe', 'C:\\a\\rtk.exe'))).toBe('D:\\tools\\rtk.exe');
    expect(resolveRtkExe({ RTK_PATH: 'D:\\gone\\rtk.exe', PATH: 'C:\\a' }, 'win32', has('C:\\a\\rtk.exe'))).toBe('C:\\a\\rtk.exe');
  });
  it('looks for plain rtk on other platforms', () => {
    expect(resolveRtkExe({ PATH: '/usr/bin:/opt/bin' }, 'linux', has('/opt/bin/rtk'))).toBe('/opt/bin/rtk');
  });
});

describe('caveman prompt', () => {
  const file = path.join(repoRoot, 'server', 'prompts', 'caveman.md');
  const text = fs.readFileSync(file, 'utf8').trim();
  it('stays within 1,100 characters and keeps the safety rules', () => {
    expect(text.length).toBeLessThanOrEqual(1100);
    expect(text).toContain('Clarity beats compression');
    expect(text).toContain('Never drop not, never, no, only or except');
    expect(text).toContain('Keep numbers and units exact');
  });
  it('carries no instructions about tools, telemetry, modes or switching off', () => {
    expect(text).not.toMatch(/stop caveman|normal mode|telemetry|\/caveman|hook|skill|mode on/i);
  });
  it('is appended to a worker prompt as the last paragraph only when given', () => {
    const plain = subagentPrompt('', 'boss');
    expect(subagentPrompt('', 'boss', null)).toBe(plain);
    expect(subagentPrompt('', 'boss', '')).toBe(plain);
    const on = subagentPrompt('', 'boss', text);
    expect(on).toBe(`${plain}\n\n${text}`);
    expect(subagentPrompt('Own.', 'boss', text).startsWith('Own.\n\nYou are a worker for boss')).toBe(true);
    expect(subagentPrompt('Own.', 'boss', text).endsWith(text)).toBe(true);
  });
});

describe('turn limit', () => {
  it('endedAtTurnLimit reads the result subtype and terminal_reason', () => {
    expect(endedAtTurnLimit('error_max_turns', undefined)).toBe(true);
    expect(endedAtTurnLimit('success', 'max_turns')).toBe(true);
    expect(endedAtTurnLimit('success', 'completed')).toBe(false);
    expect(endedAtTurnLimit('error_during_execution', null)).toBe(false);
    expect(endedAtTurnLimit('', undefined)).toBe(false);
  });
  it('the note goes on the usage footer, and on its own line without one', () => {
    const usage = { tokens: 1000, context: 500, turns: 1 };
    expect(formatResultMessage('w', 'done', usage, true)).toBe(`[result from w]\ndone\n(w: 1k tokens, 0.5k context, 1 turn)${TURN_LIMIT_NOTE}`);
    expect(formatResultMessage('w', 'done', usage)).toBe('[result from w]\ndone\n(w: 1k tokens, 0.5k context, 1 turn)');
    expect(formatResultMessage('w', 'done', undefined, true)).toBe('[result from w]\ndone\n(stopped at the turn limit)');
    expect(TURN_LIMIT_NOTE).toBe(' (stopped at the turn limit)');
    expect(formatResultMessage('w', 'x'.repeat(MAX_RESULT_CHARS + 5), usage, true)).toMatch(/\(stopped at the turn limit\)$/);
  });
});

describe('parseUpdateSettings: token levers', () => {
  it('accepts valid values', () => {
    expect(parseUpdateSettings({ orchestratorTools: 'coordinator', workerCacheTtl: '5m', workerMaxTurns: 0 })).toEqual({ orchestratorTools: 'coordinator', workerCacheTtl: '5m', workerMaxTurns: 0 });
    expect(parseUpdateSettings({ workerMaxTurns: 5 })).toEqual({ workerMaxTurns: 5 });
    expect(parseUpdateSettings({ workerMaxTurns: 500 })).toEqual({ workerMaxTurns: 500 });
    expect(parseUpdateSettings({ tokenTools: { caveman: true, rtk: false } })).toEqual({ tokenTools: { caveman: true, rtk: false } });
  });
  it('rejects anything else', () => {
    expect(() => parseUpdateSettings({ orchestratorTools: 'all' })).toThrow(/orchestratorTools/);
    expect(() => parseUpdateSettings({ workerCacheTtl: '2h' })).toThrow(/workerCacheTtl/);
    for (const n of [1, 4, 501, -1, 7.5, '10', null, NaN]) expect(() => parseUpdateSettings({ workerMaxTurns: n })).toThrow(/workerMaxTurns/);
    expect(() => parseUpdateSettings({ tokenTools: { caveman: true } })).toThrow(/tokenTools\.rtk/);
    expect(() => parseUpdateSettings({ tokenTools: { caveman: 'yes', rtk: false } })).toThrow(/tokenTools\.caveman/);
    expect(() => parseUpdateSettings({ tokenTools: { caveman: true, rtk: true, extra: 1 } })).toThrow();
    expect(() => parseUpdateSettings({ tokenTools: 'on' })).toThrow();
    expect(() => parseUpdateSettings({ tokenToolsStatus: { rtk: 'ready' } })).toThrow(/unknown field/);
  });
});

describe('the manager', () => {
  const runtimes: TestRuntime[] = [];
  afterEach(async () => {
    await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
  });
  const setup = () => {
    const rt = makeRuntime();
    runtimes.push(rt);
    rt.manager.updateSettings({ maxConcurrentAgents: 12 });
    const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
    return { rt, boss };
  };
  const lastArgs = (rt: TestRuntime, id: string): string[] => (rt.manager as unknown as { runtimes: Map<string, { lastLaunch: { args: string[]; env: Record<string, string> } | null }> }).runtimes.get(id)!.lastLaunch!.args;
  const lastEnv = (rt: TestRuntime, id: string) => (rt.manager as unknown as { runtimes: Map<string, { lastLaunch: { env: Record<string, string> } | null }> }).runtimes.get(id)!.lastLaunch!.env;
  const nameId = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
  const results = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' && i.text.startsWith('[result from') ? [i.text] : []));

  it('defaults: coordinator tools, 5m worker cache, everything else off, rtk reported missing in the tests', () => {
    const { rt } = setup();
    expect(rt.manager.getSettings()).toMatchObject({ orchestratorTools: 'coordinator', workerCacheTtl: '5m', workerMaxTurns: 0, tokenTools: { caveman: false, rtk: false } });
    expect(rt.manager.getSettings().tokenToolsStatus).toEqual({ rtk: expect.stringMatching(/^(ready|missing)$/) });
  });

  it('stores and reads each setting', () => {
    const { rt } = setup();
    rt.manager.updateSettings({ orchestratorTools: 'full', workerCacheTtl: '1h', workerMaxTurns: 25, tokenTools: { caveman: true, rtk: true } });
    expect(rt.manager.getSettings()).toMatchObject({ orchestratorTools: 'full', workerCacheTtl: '1h', workerMaxTurns: 25, tokenTools: { caveman: true, rtk: true } });
  });

  it('launches a worker with the settings, and lets spawn maxTurns override the cap', async () => {
    const { rt, boss } = setup();
    rt.manager.updateSettings({ workerCacheTtl: '5m', workerMaxTurns: 30 });
    expect(rt.console.spawn(boss, { name: 'a', task: 'hello' })).toMatch(/^Started a/);
    expect(rt.console.spawn(boss, { name: 'b', task: 'hello', maxTurns: 9 })).toMatch(/^Started b/);
    await until(() => results(rt, boss).length === 2);
    const a = nameId(rt, 'a');
    const b = nameId(rt, 'b');
    expect(lastArgs(rt, a)[lastArgs(rt, a).indexOf('--max-turns') + 1]).toBe('30');
    expect(lastArgs(rt, b)[lastArgs(rt, b).indexOf('--max-turns') + 1]).toBe('9');
    expect(lastEnv(rt, a)[CACHE_TTL_ENV]).toBe('5m');
    expect(lastEnv(rt, boss)?.[CACHE_TTL_ENV]).toBeUndefined();
  });

  it('refuses a bad spawn maxTurns', () => {
    const { rt, boss } = setup();
    for (const maxTurns of [0, 501, 2.5, '5']) expect(rt.console.spawn(boss, { name: 'x', task: 't', maxTurns })).toMatch(/^error: maxTurns/);
    expect(rt.manager.listAgents().some((a) => a.config.name === 'x')).toBe(false);
  });

  it('tells the parent when a worker stopped at the turn limit', async () => {
    const { rt, boss } = setup();
    rt.console.spawn(boss, { name: 'capped', task: 'maxturns', maxTurns: 3 });
    await until(() => results(rt, boss).length === 1);
    const msg = results(rt, boss)[0]!;
    expect(msg).toMatch(/^\[result from capped\]/);
    expect(msg).toMatch(/\(capped: [\d.]+k tokens, [\d.]+k context, 1 turn\) \(stopped at the turn limit\)/);
    expect(msg).not.toMatch(/failed/);
  });
});
