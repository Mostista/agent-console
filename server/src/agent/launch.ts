import fs from 'node:fs';
import path from 'node:path';
import { supportsFastMode, type AgentMode, type EffortLevel, type PermissionMode } from '@console/shared';

/**
 * ALL mode and flag knowledge for launching `claude` lives in this file, so research results can
 * tweak it in one place. buildLaunch is pure: same input, same output, no I/O.
 *
 * Flags checked against `claude --help` (CLI 2.1.285):
 * - `--effort <level>` EXISTS (low, medium, high, xhigh, max): passed when the agent has an effort.
 * - `--include-partial-messages` EXISTS: emits `stream_event` lines (text/thinking deltas), used so the
 *   UI can stream token by token. On by default; `globals.partialMessages = false` turns it off.
 * - `--append-system-prompt <prompt>` EXISTS: carries the role prompt in off/lean.
 * - `--settings <file-or-json>` EXISTS (a single value): carries the per-agent settings file, which holds the
 *   read-guard hook (lean/ultra) and `"fastMode": true` (Opus models that support it).
 *   The same file holds the finish-stop hook (any mode): a PostToolUse hook on `mcp__console__finish` that returns
 *   `continue: false` after an accepted finish, so the CLI ends the turn (`result` with `terminal_reason: "hook_stopped"`,
 *   empty `result` text) instead of making one more API call for a closing line. CONSOLE_FINISH_CLOSING_LINE=1 leaves it out.
 * - `--fallback-model <model>` EXISTS: comma-separated list tried in order when the model is overloaded or
 *   unavailable; the primary is retried at the start of each user turn. We pass one id.
 * - Fast mode headless: `claude -p --settings '{"fastMode": true}'` (docs: fast-mode, CLI >= 2.1.205). The CLI
 *   reports the outcome in `system/init` and `result` as `fast_mode_state` ("on"/"off") and, when off,
 *   `fast_mode_disabled_reason`. On Max it is billed from usage credits ("extra_usage_disabled" if they are off).
 * - `--disable-slash-commands` is deliberately NOT used: it saves 0 tokens and breaks `/compact`,
 *   which the handoff fallback needs (research: opus-context REPORT, section 4).
 *
 * `--permission-mode` non-bypass values need a permission prompt tool: the manager passes
 * `--permission-prompt-tool mcp__console__approve` (console-mcp) then, plus `--allowedTools mcp__console` so the console's own
 * tools never prompt. That rule (a server-level name; `mcp__console__*` behaves the same) works in every mode EXCEPT `plan`,
 * where the CLI asks for every non-read-only MCP tool whatever the allow rules say (verified live, CLI 2.1.285); there the
 * server's approve handler allows console tools itself (console/service.ts approveStart). `--mcp-config` carries the per-agent console server (docs: headless / cli-reference).
 */

/**
 * The tool list of lean and ultra agents (both pass it as `--tools`). WebSearch and WebFetch are on for every agent
 * (docs/workers-spec.md; about +250 cached tokens per request).
 */
export const LEAN_TOOLS = 'Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch';

/**
 * The tool list of a top-level orchestrator when the setting `orchestratorTools` is 'coordinator' (docs/efficiency-plan.md, decision 6):
 * it plans and checks, its workers write. No Write, Edit, WebSearch or WebFetch. Only applies in lean and ultra (off mode passes no --tools).
 */
export const COORDINATOR_TOOLS = 'Read,Glob,Grep,Bash';

/** The tool list of a reviewer (spawn kind 'review', setting reviewWorkers): read-only plus Bash to run the check. Same list as the coordinator. */
export const REVIEW_TOOLS = COORDINATOR_TOOLS;

/** Setting orchestratorTools 'solo' (eval control arm): the console tools an orchestrator is NOT given, so it must do the work itself. Its built-in list stays LEAN_TOOLS (it needs Write and Edit). */
export const SOLO_DISALLOWED_TOOLS: readonly string[] = ['mcp__console__spawn', 'mcp__console__team'];
/** The line added to a solo orchestrator's system prompt (the playbook still mentions workers). */
export const SOLO_PROMPT_LINE = 'You have no workers on this run: do the task yourself.';

/** The env var that sets the CLI's prompt cache lifetime; `workerCacheTtl: '5m'` sets it for workers only. */
export const CACHE_TTL_ENV = 'CLAUDE_CODE_PROMPT_CACHE_TTL';

/** The A/B-tested short system prompt used by ultra mode. Placeholder until the real prompt is settled. */
export const ULTRA_SYSTEM_PROMPT =
  'You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob, Grep, WebSearch and WebFetch tools. ' +
  'Read the relevant files before editing. Make minimal, correct changes that satisfy the task, its spec and its tests. ' +
  'Always run the tests to verify before finishing and fix any failure. Do not edit tests unless asked. ' +
  'When done, reply with a brief summary of what changed.';

/** Late backstop for the CLI's own auto-compact; the server's handoff threshold (default 100K) fires first. */
export const AUTO_COMPACT_WINDOW = 300_000;

/** Env vars removed from the inherited environment (every CLAUDE* / ANTHROPIC* variable, any case). */
const STRIPPED_ENV = /^(CLAUDE|ANTHROPIC)/i;

export const LEAN_ENV: Readonly<Record<string, string>> = {
  ENABLE_TOOL_SEARCH: 'false',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
};

export interface LaunchConfig {
  /** Explicit model id (never an alias). */
  model: string;
  effort: EffortLevel | null;
  mode: AgentMode;
  /** Role prompt (+ console protocol later). Empty string means none. */
  rolePrompt: string;
  /** Session to create (`--session-id`) or continue (`--resume`). */
  sessionId: string;
  resume: boolean;
  /** Fallback model id (--fallback-model). Skipped when null or equal to `model`. */
  fallbackModel?: string | null;
  /** Per-agent settings file (read-guard hook and/or fastMode), passed as --settings. Null: no settings file. */
  settingsPath: string | null;
  /** Directory for the hook's state and logs (FILTER_LOG_DIR). Used in lean and ultra with settingsPath. */
  hookLogDir: string | null;
  /** MCP config file with the "console" server (--mcp-config). Null: no MCP servers. */
  mcpConfigPath?: string | null;
  /** Full MCP tool name that answers permission prompts (--permission-prompt-tool). Only for non-bypass modes. */
  permissionPromptTool?: string | null;
  /** Tools that never need a permission prompt (--allowedTools), for example the whole console server. */
  allowedTools?: readonly string[];
  /** Token levers (docs/efficiency-plan.md, decision 6). Omitted: the old behaviour. */
  levers?: LaunchLevers;
}

export interface LaunchLevers {
  /** A spawned worker (config.spawnedBy set). */
  worker: boolean;
  /** A top-level agent whose role is orchestrator. */
  orchestrator: boolean;
  /** 'coordinator': an orchestrator gets COORDINATOR_TOOLS instead of LEAN_TOOLS. */
  orchestratorTools?: 'full' | 'coordinator' | 'solo';
  /** 'readonly': a worker gets REVIEW_TOOLS instead of LEAN_TOOLS (a reviewer). Omitted: the normal list. */
  toolProfile?: 'readonly';
  /** '5m': a worker gets CLAUDE_CODE_PROMPT_CACHE_TTL=5m. */
  workerCacheTtl?: '1h' | '5m';
  /** > 0: a worker gets `--max-turns <n>`. */
  maxTurns?: number;
  /** '5m': a top-level agent (not a worker) gets CLAUDE_CODE_PROMPT_CACHE_TTL=5m. '1h' or omitted: no env var. */
  orchestratorCacheTtl?: '1h' | '5m';
  /** 'low' | 'medium': a top-level agent whose config has no effort gets `--effort <level>`. 'default' or omitted: `--effort medium` (a null effort means medium). */
  orchestratorEffort?: 'default' | 'low' | 'medium';
  /** 'low' | 'medium': a worker whose config has no effort gets `--effort <level>`. 'default' or omitted: `--effort medium` (a null effort means medium). */
  workerEffort?: 'default' | 'low' | 'medium';
  /** Setting `ownership` 'warn' | 'block' and the worker's `owns` (non-empty): the owns-guard hook gets them as CONSOLE_OWNS / CONSOLE_OWNS_MODE / CONSOLE_WORKDIR. */
  owns?: { mode: 'warn' | 'block'; paths: readonly string[] };
}

/** The model id the advisor setting 'opus' adds (docs: code.claude.com/docs/en/advisor accepts full ids such as claude-opus-5-5). */
export const ADVISOR_MODEL = 'claude-opus-5-5';

/**
 * The `advisorModel` for a top-level agent's settings file, or null. Only for setting 'opus', a non-worker, and a main model
 * that is not itself Opus (an Opus advising an Opus is a second full-price read, not a saving).
 * Verified for CLI 2.1.285: `advisorModel` is a settings key, `--advisor` a hidden flag; both work with `-p`.
 */
export function advisorModelFor(setting: 'off' | 'opus' | undefined, mainModel: string, worker: boolean): string | null {
  if (setting !== 'opus' || worker || /opus/i.test(mainModel)) return null;
  return ADVISOR_MODEL;
}

export interface LaunchGlobals {
  /** Path of claude.exe. */
  claudeExe: string;
  /** Arguments placed before the CLI flags (tests use this to run a fake CLI through node). */
  exePrefixArgs?: readonly string[];
  permissionMode: PermissionMode;
  workspaceDir: string;
  /** Default true. */
  partialMessages?: boolean;
  /** Default AUTO_COMPACT_WINDOW. */
  autoCompactWindow?: number;
  /** Environment to start from. Default process.env. */
  baseEnv?: NodeJS.ProcessEnv;
}

export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string>;
  cwd: string;
}

/** Copy of `base` without the CLAUDE* and ANTHROPIC* keys and without undefined values. */
export function cleanEnv(base: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || STRIPPED_ENV.test(key)) continue;
    out[key] = value;
  }
  return out;
}

/**
 * The permission mode an agent is actually launched with. A worker (spawned subagent) has nobody to talk to, so Plan mode would only make
 * it write a plan file and report that nothing was built (self-test, docs/evals/fable-self-test.md): it runs in `manual` instead, and
 * its approvals still go to the inbox. Agents the user made keep the global mode.
 */
export function effectivePermissionMode(global: PermissionMode, worker: boolean): PermissionMode {
  return worker && global === 'plan' ? 'manual' : global;
}

export function buildLaunch(config: LaunchConfig, globals: LaunchGlobals): Launch {
  const lean = config.mode !== 'off';
  const args: string[] = [
    ...(globals.exePrefixArgs ?? []),
    '-p',
    '--input-format', 'stream-json',
    '--output-format', 'stream-json',
    '--verbose',
    '--replay-user-messages',
  ];
  if (globals.partialMessages ?? true) args.push('--include-partial-messages');
  args.push('--strict-mcp-config');
  if (config.mcpConfigPath) args.push('--mcp-config', config.mcpConfigPath);
  args.push('--model', config.model);
  const lv = config.levers;
  const orchEffort = lv && !lv.worker && (lv.orchestratorEffort === 'low' || lv.orchestratorEffort === 'medium') ? lv.orchestratorEffort : null;
  const workerEffort = lv?.worker && (lv.workerEffort === 'low' || lv.workerEffort === 'medium') ? lv.workerEffort : null;
  // A per-agent effort always wins; else the lever level; at 'default' (or no lever) the old default 'medium' keeps the argv as it was.
  const effort = config.effort ?? orchEffort ?? workerEffort ?? 'medium';
  args.push('--effort', effort);
  if (config.fallbackModel && config.fallbackModel !== config.model) args.push('--fallback-model', config.fallbackModel);
  args.push('--permission-mode', globals.permissionMode);
  if (config.permissionPromptTool) args.push('--permission-prompt-tool', config.permissionPromptTool);
  if (config.allowedTools && config.allowedTools.length > 0) args.push('--allowedTools', config.allowedTools.join(','));
  args.push(config.resume ? '--resume' : '--session-id', config.sessionId);

  const levers = config.levers;
  if (lean) {
    const tools = levers?.worker && levers.toolProfile === 'readonly' ? REVIEW_TOOLS : levers?.orchestrator && levers.orchestratorTools === 'coordinator' ? COORDINATOR_TOOLS : LEAN_TOOLS;
    args.push('--tools', tools, '--exclude-dynamic-system-prompt-sections');
  }
  // solo (eval control arm): the console is still connected (finish, request...) but the model is not offered spawn and team.
  if (levers?.orchestrator && !levers.worker && levers.orchestratorTools === 'solo' && config.mcpConfigPath) args.push('--disallowedTools', SOLO_DISALLOWED_TOOLS.join(','));
  if (levers?.worker && levers.maxTurns !== undefined && levers.maxTurns > 0) args.push('--max-turns', String(levers.maxTurns));
  if (config.settingsPath) args.push('--settings', config.settingsPath);

  if (config.mode === 'ultra') {
    // Ultra replaces the default system prompt, so the role prompt joins the short prompt.
    const prompt = config.rolePrompt ? `${ULTRA_SYSTEM_PROMPT}\n\n${config.rolePrompt}` : ULTRA_SYSTEM_PROMPT;
    // The empty string argument is why the CLI must be spawned without a shell.
    args.push('--system-prompt', prompt, '--setting-sources', '');
  } else if (config.rolePrompt) {
    args.push('--append-system-prompt', config.rolePrompt);
  }

  const env = cleanEnv(globals.baseEnv ?? process.env);
  if (lean) {
    Object.assign(env, LEAN_ENV);
    if (config.settingsPath && config.hookLogDir) env.FILTER_LOG_DIR = config.hookLogDir;
  }
  env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(globals.autoCompactWindow ?? AUTO_COMPACT_WINDOW);
  if (levers?.worker && levers.owns && levers.owns.paths.length > 0) {
    env.CONSOLE_OWNS = JSON.stringify(levers.owns.paths);
    env.CONSOLE_OWNS_MODE = levers.owns.mode;
    env.CONSOLE_WORKDIR = globals.workspaceDir;
  }
  if (levers?.worker && levers.workerCacheTtl === '5m') env[CACHE_TTL_ENV] = '5m';
  if (levers && !levers.worker && levers.orchestratorCacheTtl === '5m') env[CACHE_TTL_ENV] = '5m';

  return { file: globals.claudeExe, args, env, cwd: globals.workspaceDir };
}

/** The --settings JSON that wires the read guard as a PreToolUse hook on the Read tool. */
export function buildHookSettings(hookScriptPath: string): { hooks: { PreToolUse: unknown[] } } {
  const script = hookScriptPath.split('\\').join('/');
  return {
    hooks: {
      PreToolUse: [{ matcher: 'Read', hooks: [{ type: 'command', command: `node "${script}"` }] }],
    },
  };
}

/** The full MCP name of the console's finish tool, which the finish-stop hook matches. */
export const FINISH_TOOL_NAME = 'mcp__console__finish';

/**
 * The PostToolUse hook that ends the agent's turn right after an accepted `finish` (hooks/finish-stop-hook.mjs returns
 * `continue: false`), so the CLI does not make one more API call, re-reading the whole context, just for a closing line.
 * Without it the turn ends the old way: the agent is told to reply with one short closing line.
 */
export function buildFinishStopHookSettings(hookScriptPath: string): { hooks: { PostToolUse: unknown[] } } {
  const script = hookScriptPath.split('\\').join('/');
  return {
    hooks: {
      PostToolUse: [{ matcher: FINISH_TOOL_NAME, hooks: [{ type: 'command', command: `node "${script}"` }] }],
    },
  };
}

export interface AgentSettingsInput {
  mode: AgentMode;
  model: string;
  fastMode: boolean;
  /** Read-guard hook script; used in lean and ultra. */
  readGuardHook: string;
  /** finish-stop hook script (any mode). Null or omitted: no hook, the agent writes a closing line after `finish` as before. */
  finishStopHook?: string | null;
  /** Full path of rtk.exe: adds the PreToolUse Bash hook `rtk hook claude` (any mode). Null or omitted: no hook. */
  rtkPath?: string | null;
  /** Writes `advisorModel` into the settings file (see advisorModelFor). Null or omitted: no advisor. */
  advisorModel?: string | null;
  /** owns-guard hook script: adds the PreToolUse Write/Edit hook. Null or omitted: none (ownership off, or the agent is not a worker with `owns`). */
  ownsGuardHook?: string | null;
  /**
   * long-bash hook (hooks/long-bash-hook.mjs, setting longBashFix): adds a PreToolUse Bash hook that writes a command too long for
   * Git Bash's -c argument (MSYS2 cuts it at 8,186 characters) to a file in `dir` and runs `source '<file>'` instead. The hook itself
   * acts only on Windows in bypassPermissions mode. Null or omitted: no hook.
   */
  longBashHook?: { script: string; dir: string } | null;
}

/** The PreToolUse hook that lets rtk rewrite Bash commands (`rtk hook claude` prints JSON with hookSpecificOutput.updatedInput.command). */
export function buildRtkHookEntry(rtkPath: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  // Forward slashes, like the other hook commands: the CLI may run hooks through a POSIX shell, where backslashes inside quotes are eaten.
  const exe = rtkPath.replace(/\\/g, '/');
  return { matcher: 'Bash', hooks: [{ type: 'command', command: `"${exe}" hook claude` }] };
}

/** The PreToolUse hook that keeps a worker to its `owns` files (hooks/owns-guard-hook.mjs; env CONSOLE_OWNS and CONSOLE_OWNS_MODE come from buildLaunch). */
export const OWNS_GUARD_MATCHER = 'Write|Edit|MultiEdit|NotebookEdit';
export function buildOwnsGuardHookEntry(hookScriptPath: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  return { matcher: OWNS_GUARD_MATCHER, hooks: [{ type: 'command', command: `node "${hookScriptPath.split('\\').join('/')}"` }] };
}

/** The PreToolUse hook that moves a too-long Bash command into a file (hooks/long-bash-hook.mjs; `dir` holds the command files). */
export function buildLongBashHookEntry(script: string, dir: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  const fwd = (p: string): string => p.split('\\').join('/');
  return { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${fwd(script)}" "${fwd(dir)}"` }] };
}

/**
 * Contents of the per-agent --settings file, or null when the agent needs none (off mode without fast mode).
 * `fastMode` only takes effect for models that support it, so it is never written for the others.
 */
export function buildAgentSettings(input: AgentSettingsInput): Record<string, unknown> | null {
  const settings: Record<string, unknown> = {};
  const hooks: Record<string, unknown[]> = {};
  if (input.mode !== 'off') Object.assign(hooks, buildHookSettings(input.readGuardHook).hooks);
  if (input.finishStopHook) Object.assign(hooks, buildFinishStopHookSettings(input.finishStopHook).hooks);
  // PreToolUse already holds the read guard in lean and ultra: append, never replace.
  if (input.rtkPath) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildRtkHookEntry(input.rtkPath)];
  if (input.ownsGuardHook) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildOwnsGuardHookEntry(input.ownsGuardHook)];
  // Matching hooks run in parallel on the original input, so the order of these entries does not change what each one sees.
  if (input.longBashHook) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildLongBashHookEntry(input.longBashHook.script, input.longBashHook.dir)];
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  if (input.fastMode && supportsFastMode(input.model)) settings.fastMode = true;
  if (input.advisorModel) settings.advisorModel = input.advisorModel;
  return Object.keys(settings).length > 0 ? settings : null;
}

/**
 * Finds rtk.exe: `RTK_PATH` wins when that file exists, then the first `rtk.exe` (Windows) or `rtk` on PATH. Null when not found.
 * Pure apart from `exists`; the server calls it once at startup.
 */
export function resolveRtkExe(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (p: string) => boolean = fs.existsSync,
): string | null {
  if (env.RTK_PATH && exists(env.RTK_PATH)) return env.RTK_PATH;
  const name = platform === 'win32' ? 'rtk.exe' : 'rtk';
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const pathVar = (pathKey ? env[pathKey] : undefined) ?? '';
  const join = platform === 'win32' ? path.win32.join : path.posix.join;
  for (const raw of pathVar.split(platform === 'win32' ? ';' : ':')) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1');
    if (!dir) continue;
    const candidate = join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return null;
}
