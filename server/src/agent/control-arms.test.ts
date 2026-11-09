import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, type TestRuntime } from '../../test/helpers.js';
import { LEAN_TOOLS, SOLO_DISALLOWED_TOOLS, SOLO_PROMPT_LINE, buildLaunch, type LaunchConfig, type LaunchGlobals } from './launch.js';
import { parseUpdateSettings } from '../validate.js';

const globals: LaunchGlobals = { claudeExe: 'C:/bin/claude.exe', permissionMode: 'bypassPermissions', workspaceDir: 'C:/ws', baseEnv: { PATH: 'C:/bin' } };
const base: LaunchConfig = {
  model: 'claude-sonnet-5-5',
  effort: 'medium',
  mode: 'lean',
  rolePrompt: '',
  sessionId: '11111111-2222-4333-8444-555555555555',
  resume: false,
  settingsPath: null,
  hookLogDir: null,
  mcpConfigPath: 'C:/data/agents/a1/mcp.json',
  allowedTools: ['mcp__console'],
};
const argAfter = (args: string[], flag: string): string | undefined => args[args.indexOf(flag) + 1];
const orch = { worker: false, orchestrator: true };

describe('orchestratorTools solo (cycle 4 control arm)', () => {
  it('keeps the full built-in list (it must write) and takes spawn and team away from the console server', () => {
    const l = buildLaunch({ ...base, levers: { ...orch, orchestratorTools: 'solo' } }, globals);
    expect(argAfter(l.args, '--tools')).toBe(LEAN_TOOLS);
    expect(SOLO_DISALLOWED_TOOLS).toEqual(['mcp__console__spawn', 'mcp__console__team']);
    expect(argAfter(l.args, '--disallowedTools')).toBe('mcp__console__spawn,mcp__console__team');
    expect(l.args).toContain('--mcp-config'); // finish, request and the rest stay
  });
  it('only for a top-level orchestrator with the console connected', () => {
    for (const levers of [{ ...orch, orchestratorTools: 'coordinator' as const }, { ...orch, orchestratorTools: 'full' as const }, { worker: true, orchestrator: false, orchestratorTools: 'solo' as const }, { worker: false, orchestrator: false, orchestratorTools: 'solo' as const }]) {
      expect(buildLaunch({ ...base, levers }, globals).args).not.toContain('--disallowedTools');
    }
    expect(buildLaunch({ ...base, mcpConfigPath: null, levers: { ...orch, orchestratorTools: 'solo' } }, globals).args).not.toContain('--disallowedTools');
    expect(buildLaunch(base, globals).args).not.toContain('--disallowedTools');
  });
});

describe('settings orchestratorTools=solo', () => {
  it('validate', () => {
    expect(parseUpdateSettings({ orchestratorTools: 'solo' })).toEqual({ orchestratorTools: 'solo' });
  });
});

describe('the manager with the control-arm settings', () => {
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
  const promptOf = (rt: TestRuntime, id: string): string => {
    const m = rt.manager as unknown as { fullPrompt(rt: unknown): string; mustGet(id: string): unknown };
    return m.fullPrompt(m.mustGet(id));
  };

  it('solo adds the one-line system prompt note to an orchestrator only', () => {
    const { rt, boss } = setup();
    expect(promptOf(rt, boss)).not.toContain(SOLO_PROMPT_LINE);
    rt.manager.updateSettings({ orchestratorTools: 'solo' });
    expect(SOLO_PROMPT_LINE).toBe('You have no workers on this run: do the task yourself.');
    expect(promptOf(rt, boss)).toContain(SOLO_PROMPT_LINE);
    const other = rt.manager.createAgent({ name: 'plainworker', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    expect(promptOf(rt, other)).not.toContain(SOLO_PROMPT_LINE);
  });
});
