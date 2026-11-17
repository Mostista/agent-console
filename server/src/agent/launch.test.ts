import { describe, expect, it } from 'vitest';
import {
  AUTO_COMPACT_WINDOW,
  COORDINATOR_TOOLS,
  DISALLOWED_TOOLS,
  LEAN_TOOLS,
  ORCHESTRATOR_DISALLOWED_TOOLS,
  buildAgentSettings,
  buildHookSettings,
  buildLaunch,
  buildWriteGuardHookEntry,
  cleanEnv,
  OWNS_GUARD_MATCHER,
  effectivePermissionMode,
  type LaunchConfig,
  type LaunchGlobals,
} from './launch.js';

const SESSION = '11111111-2222-4333-8444-555555555555';

const globals: LaunchGlobals = {
  claudeExe: 'C:/bin/claude.exe',
  permissionMode: 'bypassPermissions',
  workspaceDir: 'C:/ws',
  baseEnv: {
    PATH: 'C:/bin',
    CLAUDECODE: '1',
    claude_code_entrypoint: 'x',
    ANTHROPIC_API_KEY: 'sk-should-not-leak',
    ANTHROPIC_BASE_URL: 'http://x',
    CLAUDE_EXE: 'C:/bin/claude.exe',
    HOME: 'C:/Users/me',
  },
};

const base: LaunchConfig = {
  model: 'claude-haiku-5-5',
  effort: 'low',
  mode: 'off',
  rolePrompt: '',
  sessionId: SESSION,
  resume: false,
  settingsPath: 'C:/data/agents/a1/settings.json',
  hookLogDir: 'C:/data/logs/a1/hooks',
};

const COMMON = [
  '-p',
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--replay-user-messages',
  '--include-partial-messages',
  '--strict-mcp-config',
  '--model', 'claude-haiku-5-5',
  '--effort', 'low',
  '--permission-mode', 'bypassPermissions',
  '--disallowedTools', 'Agent,Task',
  '--session-id', SESSION,
];

describe('buildLaunch', () => {
  it('off: common args only, no lean env, no hook', () => {
    const l = buildLaunch({ ...base, settingsPath: null }, globals);
    expect(l.file).toBe('C:/bin/claude.exe');
    expect(l.args).toEqual(COMMON);
    expect(l.cwd).toBe('C:/ws');
    expect(l.env.ENABLE_TOOL_SEARCH).toBeUndefined();
    expect(l.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBeUndefined();
    expect(l.env.FILTER_LOG_DIR).toBeUndefined();
    expect(l.args).not.toContain('--settings');
  });

  it('every lean agent gets the six file tools plus WebSearch and WebFetch', () => {
    expect(LEAN_TOOLS).toBe('Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch');
    const l = buildLaunch({ ...base, mode: 'lean' }, globals);
    expect(l.args[l.args.indexOf('--tools') + 1]).toBe('Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch');
    // off mode passes no list at all: the CLI default set already has both web tools
    expect(buildLaunch({ ...base, mode: 'off' }, globals).args).not.toContain('--tools');
  });

  it('lean: restricted tools, dynamic sections excluded, read guard, lean env; slash commands stay enabled', () => {
    const l = buildLaunch({ ...base, mode: 'lean' }, globals);
    expect(l.args).toEqual([
      ...COMMON,
      '--tools', LEAN_TOOLS,
      '--exclude-dynamic-system-prompt-sections',
      '--settings', 'C:/data/agents/a1/settings.json',
    ]);
    expect(l.args).not.toContain('--disable-slash-commands');
    expect(l.args).not.toContain('--system-prompt');
    expect(l.args).not.toContain('--setting-sources');
    expect(l.env).toMatchObject({
      ENABLE_TOOL_SEARCH: 'false',
      CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
      CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
      CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
      FILTER_LOG_DIR: 'C:/data/logs/a1/hooks',
    });
  });

  it('lean: role prompt goes to --append-system-prompt', () => {
    const l = buildLaunch({ ...base, mode: 'lean', rolePrompt: 'You are the orchestrator.' }, globals);
    const i = l.args.indexOf('--append-system-prompt');
    expect(l.args[i + 1]).toBe('You are the orchestrator.');
  });

  it('resume uses --resume <id> instead of --session-id', () => {
    const l = buildLaunch({ ...base, resume: true }, globals);
    expect(l.args).toContain('--resume');
    expect(l.args).not.toContain('--session-id');
    expect(l.args[l.args.indexOf('--resume') + 1]).toBe(SESSION);
  });

  it('uses --effort medium when null with no lever, and omits partial messages when disabled', () => {
    const l = buildLaunch({ ...base, effort: null }, { ...globals, partialMessages: false });
    expect(l.args.slice(l.args.indexOf('--effort'), l.args.indexOf('--effort') + 2)).toEqual(['--effort', 'medium']);
    expect(l.args).not.toContain('--include-partial-messages');
  });

  it('lean without hook settings skips --settings and FILTER_LOG_DIR', () => {
    const l = buildLaunch({ ...base, mode: 'lean', settingsPath: null, hookLogDir: null }, globals);
    expect(l.args).not.toContain('--settings');
    expect(l.env.FILTER_LOG_DIR).toBeUndefined();
  });

  it('uses the permission mode switch and prefix args', () => {
    const l = buildLaunch(base, { ...globals, permissionMode: 'plan', exePrefixArgs: ['fake.mjs'] });
    expect(l.args[0]).toBe('fake.mjs');
    expect(l.args[l.args.indexOf('--permission-mode') + 1]).toBe('plan');
  });

  it('workers never launch in plan mode: plan becomes manual for a worker, every mode stays for a top-level agent', () => {
    const modes = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'] as const;
    const flag = (worker: boolean, mode: (typeof modes)[number]) => {
      const l = buildLaunch(base, { ...globals, permissionMode: effectivePermissionMode(mode, worker) });
      return l.args[l.args.indexOf('--permission-mode') + 1];
    };
    for (const mode of modes) {
      expect(flag(false, mode)).toBe(mode);
      expect(flag(true, mode)).toBe(mode === 'plan' ? 'manual' : mode);
    }
  });

  it('allows the whole console server in every permission mode: a single "mcp__console" rule next to the prompt tool, before the session flag', () => {
    const modes = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'] as const;
    for (const permissionMode of modes) {
      for (const mode of ['off', 'lean'] as const) {
        const withPrompt = permissionMode !== 'bypassPermissions';
        const config = { ...base, mode, mcpConfigPath: 'C:/data/agents/a1/mcp.json', permissionPromptTool: withPrompt ? 'mcp__console__approve' : null, allowedTools: ['mcp__console'] };
        const { args } = buildLaunch(config, { ...globals, permissionMode });
        // one value, the server-level rule, followed by another flag (the option takes a list, so it must not swallow the session id)
        expect(args.filter((a) => a === '--allowedTools')).toHaveLength(1);
        const at = args.indexOf('--allowedTools');
        expect(args[at + 1]).toBe('mcp__console');
        expect(args[at + 2]).toBe('--session-id');
        expect(args.indexOf('--permission-mode')).toBeLessThan(at);
        if (withPrompt) expect(args[args.indexOf('--permission-prompt-tool') + 1]).toBe('mcp__console__approve');
        else expect(args).not.toContain('--permission-prompt-tool');
      }
    }
  });

  it('joins several allowed tools with commas, and omits the flag when there are none', () => {
    expect(buildLaunch({ ...base, allowedTools: ['mcp__console', 'Read'] }, globals).args).toContain('mcp__console,Read');
    expect(buildLaunch({ ...base, allowedTools: [] }, globals).args).not.toContain('--allowedTools');
    expect(buildLaunch(base, globals).args).not.toContain('--allowedTools');
  });

  it('strips every CLAUDE*/ANTHROPIC* var in every mode and sets the compact backstop', () => {
    for (const mode of ['off', 'lean'] as const) {
      const env = buildLaunch({ ...base, mode }, globals).env;
      const kept = Object.keys(env).filter((k) => /^(CLAUDE|ANTHROPIC)/i.test(k)).sort();
      const expected = ['CLAUDE_CODE_AUTO_COMPACT_WINDOW'];
      if (mode !== 'off') {
        expected.push('CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS');
      }
      expect(kept).toEqual(expected.sort());
      expect(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW).toBe('300000');
      expect(env.ANTHROPIC_API_KEY).toBeUndefined();
      expect(env.PATH).toBe('C:/bin');
      expect(env.HOME).toBe('C:/Users/me');
    }
    expect(AUTO_COMPACT_WINDOW).toBe(300_000);
  });

  it('does not mutate the base environment', () => {
    const baseEnv = { PATH: 'x', CLAUDECODE: '1' };
    buildLaunch(base, { ...globals, baseEnv });
    expect(baseEnv).toEqual({ PATH: 'x', CLAUDECODE: '1' });
  });
});

describe('cleanEnv', () => {
  it('drops undefined values and prefixed keys case-insensitively', () => {
    expect(cleanEnv({ A: '1', B: undefined, Claude_x: '2', anthropic_y: '3' })).toEqual({ A: '1' });
  });
});

describe('buildHookSettings', () => {
  it('wires the read guard as a PreToolUse hook on Read, with forward slashes', () => {
    const s = buildHookSettings('C:\\agent-console\\server\\hooks\\read-guard-hook.mjs');
    expect(s).toEqual({
      hooks: {
        PreToolUse: [
          {
            matcher: 'Read',
            hooks: [{ type: 'command', command: 'node "C:/agent-console/server/hooks/read-guard-hook.mjs"' }],
          },
        ],
      },
    });
  });
});

describe('fallback model and fast mode', () => {
  it('passes --fallback-model after --effort, and skips it when null or equal to the model', () => {
    const l = buildLaunch({ ...base, fallbackModel: 'claude-sonnet-5-5' }, globals);
    expect(l.args[l.args.indexOf('--fallback-model') + 1]).toBe('claude-sonnet-5-5');
    expect(l.args.indexOf('--fallback-model')).toBeGreaterThan(l.args.indexOf('--effort'));
    expect(buildLaunch({ ...base, fallbackModel: null }, globals).args).not.toContain('--fallback-model');
    expect(buildLaunch({ ...base, fallbackModel: 'claude-haiku-5-5' }, globals).args).not.toContain('--fallback-model');
  });

  it('off mode with a settings file (fast mode alone) passes --settings', () => {
    const l = buildLaunch({ ...base, mode: 'off' }, globals);
    expect(l.args.slice(-2)).toEqual(['--settings', 'C:/data/agents/a1/settings.json']);
    expect(l.env.FILTER_LOG_DIR).toBeUndefined(); // the hook (and its log dir) is lean only
  });
});

describe('buildAgentSettings', () => {
  const hook = 'C:/h/read-guard-hook.mjs';
  it('off without fast mode needs no settings file', () => {
    expect(buildAgentSettings({ mode: 'off', model: 'claude-opus-5-5', fastMode: false, readGuardHook: hook })).toBeNull();
  });
  it('fast mode on a supporting model writes fastMode: true (off mode: alone)', () => {
    expect(buildAgentSettings({ mode: 'off', model: 'claude-opus-5-5', fastMode: true, readGuardHook: hook })).toEqual({ fastMode: true });
  });
  it('lean combines the read-guard hook with fastMode', () => {
    const s = buildAgentSettings({ mode: 'lean', model: 'claude-opus-4-8', fastMode: true, readGuardHook: hook });
    expect(s).toMatchObject({ fastMode: true, hooks: { PreToolUse: [{ matcher: 'Read' }] } });
  });
  it('never writes fastMode for models without support (Sonnet, Haiku, custom ids)', () => {
    for (const model of ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-4-7', 'claude-my-custom']) {
      const s = buildAgentSettings({ mode: 'lean', model, fastMode: true, readGuardHook: hook });
      expect(s, model).not.toHaveProperty('fastMode');
    }
    expect(buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: true, readGuardHook: hook })).toBeNull();
  });
});

describe('owns-guard hook', () => {
  const hook = 'C:\\h\\owns-guard-hook.mjs';
  const lean: LaunchConfig = { ...base, mode: 'lean', effort: null };
  const worker = { worker: true, orchestrator: false };
  const owns = ['src/a.ts', 'tests/'];

  it('no hook without ownsGuardHook (no owns list)', () => {
    expect(buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: hook })).toBeNull();
    expect(buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: hook, ownsGuardHook: null })).toBeNull();
  });

  it('adds a PreToolUse entry for the write tools, next to the read guard', () => {
    const s = buildAgentSettings({ mode: 'lean', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: hook, ownsGuardHook: hook }) as { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ command: string }> }> } };
    expect(s.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Read', OWNS_GUARD_MATCHER]);
    expect(OWNS_GUARD_MATCHER).toBe('Write|Edit|MultiEdit|NotebookEdit');
    expect(s.hooks.PreToolUse[1]!.hooks[0]!.command).toBe('node "C:/h/owns-guard-hook.mjs"');
    const alone = buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: hook, ownsGuardHook: hook }) as { hooks: { PreToolUse: Array<{ matcher: string }> } };
    expect(alone.hooks.PreToolUse.map((e) => e.matcher)).toEqual([OWNS_GUARD_MATCHER]);
  });

  it('the worker env carries CONSOLE_OWNS, CONSOLE_OWNS_SET=1 and CONSOLE_WORKDIR, also for an empty list; nothing without a list or for a non-worker', () => {
    const env = buildLaunch({ ...lean, levers: { ...worker, owns } }, globals).env;
    expect(JSON.parse(env.CONSOLE_OWNS!)).toEqual(['src/a.ts', 'tests/']);
    expect(env.CONSOLE_OWNS_SET).toBe('1');
    expect(env.CONSOLE_WORKDIR).toBe('C:/ws');
    // an empty list is a real list: the worker owns nothing, the hook blocks every write
    const none = buildLaunch({ ...lean, levers: { ...worker, owns: [] } }, globals).env;
    expect([none.CONSOLE_OWNS, none.CONSOLE_OWNS_SET, none.CONSOLE_WORKDIR]).toEqual(['[]', '1', 'C:/ws']);
    for (const levers of [worker, { worker: false, orchestrator: true, owns }]) {
      const e = buildLaunch({ ...lean, levers }, globals).env;
      expect([e.CONSOLE_OWNS, e.CONSOLE_OWNS_SET, e.CONSOLE_WORKDIR]).toEqual([undefined, undefined, undefined]);
    }
  });

  it("the hooks' variables are never inherited from the server's environment, for any agent", () => {
    const baseEnv = { PATH: 'p', CONSOLE_OWNS: '["*"]', CONSOLE_OWNS_SET: '1', CONSOLE_WORKDIR: 'C:/elsewhere', CONSOLE_ROLE: 'orchestrator' };
    const keys = ['CONSOLE_OWNS', 'CONSOLE_OWNS_SET', 'CONSOLE_WORKDIR', 'CONSOLE_ROLE'] as const;
    for (const levers of [undefined, worker, { worker: false, orchestrator: false }]) {
      const env = buildLaunch({ ...lean, levers }, { ...globals, baseEnv }).env;
      for (const k of keys) expect(env[k], `${k} with levers ${JSON.stringify(levers)}`).toBeUndefined();
      expect(env.PATH).toBe('p');
    }
    // a worker gets its own values, not the inherited ones
    const own = buildLaunch({ ...lean, levers: { ...worker, owns: ['a.ts'] } }, { ...globals, baseEnv }).env;
    expect([own.CONSOLE_OWNS, own.CONSOLE_OWNS_SET, own.CONSOLE_WORKDIR, own.CONSOLE_ROLE]).toEqual(['["a.ts"]', '1', 'C:/ws', undefined]);
  });
});

describe('long-bash hook', () => {
  const read = 'C:\\h\\read-guard-hook.mjs';
  const longBashHook = { script: 'C:\\h\\long-bash-hook.mjs', dir: 'C:\\data\\agents\\a1\\bash' };
  type Pre = { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ type: string; command: string }> }> } };

  it('adds a PreToolUse Bash entry after the read guard and the owns guard, with forward slashes', () => {
    const s = buildAgentSettings({ mode: 'lean', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, ownsGuardHook: read, longBashHook }) as Pre;
    expect(s.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Read', OWNS_GUARD_MATCHER, 'Bash']);
    expect(s.hooks.PreToolUse[2]).toEqual({ matcher: 'Bash', hooks: [{ type: 'command', command: 'node "C:/h/long-bash-hook.mjs" "C:/data/agents/a1/bash"' }] });
    const lean = buildAgentSettings({ mode: 'lean', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, longBashHook }) as Pre;
    expect(lean.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Read', 'Bash']);
    const off = buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, longBashHook }) as Pre;
    expect(off.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Bash']);
  });

  it('without it the settings are exactly what they were', () => {
    for (const mode of ['off', 'lean'] as const) {
      const input = { mode, model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, ownsGuardHook: read };
      expect(buildAgentSettings({ ...input, longBashHook: null }), mode).toEqual(buildAgentSettings(input));
      expect(JSON.stringify(buildAgentSettings(input)), mode).not.toContain('long-bash-hook');
    }
    expect(buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, longBashHook: null })).toBeNull();
  });
});

describe('the tool list of a top-level orchestrator', () => {
  const lean: LaunchConfig = { ...base, mode: 'lean' };
  const toolsOf = (args: string[]): string | undefined => args[args.indexOf('--tools') + 1];

  it('a top-level orchestrator gets Read, Glob, Grep, Bash', () => {
    expect(COORDINATOR_TOOLS).toBe('Read,Glob,Grep,Bash');
    const l = buildLaunch({ ...lean, levers: { worker: false, orchestrator: true } }, globals);
    expect(toolsOf(l.args)).toBe('Read,Glob,Grep,Bash');
    expect(l.args).toContain('--exclude-dynamic-system-prompt-sections');
  });

  it('workers, other top-level agents and a launch without levers keep the lean list', () => {
    expect(toolsOf(buildLaunch({ ...lean, levers: { worker: true, orchestrator: false } }, globals).args)).toBe(LEAN_TOOLS);
    expect(toolsOf(buildLaunch({ ...lean, levers: { worker: false, orchestrator: false } }, globals).args)).toBe(LEAN_TOOLS);
    expect(toolsOf(buildLaunch(lean, globals).args)).toBe(LEAN_TOOLS);
  });

  it('off mode passes no --tools at all', () => {
    expect(buildLaunch({ ...base, mode: 'off', levers: { worker: false, orchestrator: true } }, globals).args).not.toContain('--tools');
  });
});

describe('effort', () => {
  const effortOf = (args: string[]): string | undefined => (args.includes('--effort') ? args[args.indexOf('--effort') + 1] : undefined);
  it("is the agent's own effort, or medium when it has none, for every kind of agent", () => {
    for (const levers of [undefined, { worker: true, orchestrator: false }, { worker: false, orchestrator: true }]) {
      expect(effortOf(buildLaunch({ ...base, effort: null, levers }, globals).args)).toBe('medium');
      expect(effortOf(buildLaunch({ ...base, effort: 'xhigh', levers }, globals).args)).toBe('xhigh');
    }
  });
  it('never sets a prompt cache lifetime and never passes --max-turns', () => {
    for (const levers of [{ worker: true, orchestrator: false }, { worker: false, orchestrator: true }]) {
      const l = buildLaunch({ ...base, mode: 'lean', levers }, globals);
      expect(l.env.CLAUDE_CODE_PROMPT_CACHE_TTL).toBeUndefined();
      expect(l.args).not.toContain('--max-turns');
    }
  });
});

describe('built-in subagents and the write guard', () => {
  const read = 'C:\\h\\read-guard-hook.mjs';
  const guard = 'C:\\h\\write-guard-hook.mjs';
  type Pre = { hooks: { PreToolUse: Array<{ matcher: string; hooks: Array<{ type: string; command: string }> }> } };

  it('every agent gets one --disallowedTools: Agent,Task, and an orchestrator also loses the file-editing tools, in both modes', () => {
    expect(DISALLOWED_TOOLS).toBe('Agent,Task');
    expect(ORCHESTRATOR_DISALLOWED_TOOLS).toBe('Agent,Task,Write,Edit,MultiEdit,NotebookEdit');
    for (const mode of ['off', 'lean'] as const) {
      for (const levers of [undefined, { worker: true, orchestrator: false }, { worker: false, orchestrator: false }, { worker: false, orchestrator: true }]) {
        const { args } = buildLaunch({ ...base, mode, levers, allowedTools: ['mcp__console'] }, globals);
        expect(args.filter((a) => a === '--disallowedTools'), mode).toHaveLength(1);
        const expected = levers?.orchestrator ? 'Agent,Task,Write,Edit,MultiEdit,NotebookEdit' : 'Agent,Task';
        expect(args[args.indexOf('--disallowedTools') + 1], `${mode} ${JSON.stringify(levers)}`).toBe(expected);
      }
    }
  });

  it('CONSOLE_ROLE=orchestrator only for an orchestrator, never inherited', () => {
    const inherited = { ...globals, baseEnv: { ...globals.baseEnv, CONSOLE_ROLE: 'orchestrator' } };
    for (const mode of ['off', 'lean'] as const) {
      expect(buildLaunch({ ...base, mode, levers: { worker: false, orchestrator: true } }, globals).env.CONSOLE_ROLE).toBe('orchestrator');
      expect(buildLaunch({ ...base, mode, levers: { worker: true, orchestrator: false } }, inherited).env.CONSOLE_ROLE).toBeUndefined();
      expect(buildLaunch({ ...base, mode, levers: { worker: false, orchestrator: false } }, inherited).env.CONSOLE_ROLE).toBeUndefined();
      expect(buildLaunch({ ...base, mode }, inherited).env.CONSOLE_ROLE).toBeUndefined();
    }
  });

  it('the write guard is a PreToolUse Bash entry in lean and off mode settings, with forward slashes', () => {
    const entry = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "C:/h/write-guard-hook.mjs"' }] };
    expect(buildWriteGuardHookEntry(guard)).toEqual(entry);
    const lean = buildAgentSettings({ mode: 'lean', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, writeGuardHook: guard }) as Pre;
    expect(lean.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Read', 'Bash']);
    expect(lean.hooks.PreToolUse[1]).toEqual(entry);
    const off = buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, writeGuardHook: guard }) as Pre;
    expect(off.hooks.PreToolUse).toEqual([entry]);
    const all = buildAgentSettings({
      mode: 'lean', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, ownsGuardHook: read,
      longBashHook: { script: 'C:\\h\\long-bash-hook.mjs', dir: 'C:\\d' }, writeGuardHook: guard,
    }) as Pre;
    expect(all.hooks.PreToolUse.map((e) => e.matcher)).toEqual(['Read', OWNS_GUARD_MATCHER, 'Bash', 'Bash']);
    expect(buildAgentSettings({ mode: 'off', model: 'claude-sonnet-5-5', fastMode: false, readGuardHook: read, writeGuardHook: null })).toBeNull();
  });
});
