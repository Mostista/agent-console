import { supportsFastMode, type AgentMode, type EffortLevel, type PermissionMode } from '@console/shared';

/**
 * ALL mode and flag knowledge for launching `claude` lives in this file, so research results can
 * tweak it in one place. buildLaunch is pure: same input, same output, no I/O.
 *
 * Flags checked against `claude --help` (CLI 2.1.285):
 * - `--effort <level>` EXISTS (low, medium, high, xhigh, max): always passed, medium when the agent has none.
 * - `--include-partial-messages` EXISTS: emits `stream_event` lines (text/thinking deltas), used so the
 *   UI can stream token by token. On by default; `globals.partialMessages = false` turns it off.
 * - `--append-system-prompt <prompt>` EXISTS: carries the role prompt.
 * - `--settings <file-or-json>` EXISTS (a single value): carries the per-agent settings file, which holds the
 *   read-guard hook (lean) and `"fastMode": true` (Opus models that support it).
 *   The same file holds the deliver-stop hook (any mode): a PostToolUse hook on `mcp__console__deliver` that returns
 *   `continue: false` after an accepted deliver, so the CLI ends the turn (`result` with `terminal_reason: "hook_stopped"`,
 *   empty `result` text) instead of making one more API call for a closing line.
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

/** The tool list of lean agents (passed as `--tools`). WebSearch and WebFetch are on for every agent (about +250 cached tokens per request). */
export const LEAN_TOOLS = 'Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch';

/**
 * The tool list of a top-level orchestrator: it plans and checks, its workers write. No Write, Edit, WebSearch or WebFetch.
 * Only applies in lean mode (off mode passes no --tools; ORCHESTRATOR_DISALLOWED_TOOLS keeps the file-editing tools out there).
 */
export const COORDINATOR_TOOLS = 'Read,Glob,Grep,Bash';

/** Built-in tools no agent gets (--disallowedTools, every mode): the CLI's own subagent tool, under its current and its old name. */
export const DISALLOWED_TOOLS = 'Agent,Task';

/** What a top-level orchestrator never gets, in every mode (full mode passes no --tools): the subagent tool and the file-editing tools. */
export const ORCHESTRATOR_DISALLOWED_TOOLS = `${DISALLOWED_TOOLS},Write,Edit,MultiEdit,NotebookEdit`;

/** Late backstop for the CLI's own auto-compact; the server's handoff threshold (default 100K) fires first. */
export const AUTO_COMPACT_WINDOW = 300_000;

/** Env vars removed from the inherited environment (every CLAUDE* / ANTHROPIC* variable, any case). */
const STRIPPED_ENV = /^(CLAUDE|ANTHROPIC)/i;

/** The hooks' variables (owns guard, write guard): removed from the inherited environment of every agent, then set per agent. */
const CONSOLE_HOOK_ENV = ['CONSOLE_ROLE', 'CONSOLE_OWNS', 'CONSOLE_OWNS_SET', 'CONSOLE_WORKDIR'] as const;

export const LEAN_ENV: Readonly<Record<string, string>> = {
  ENABLE_TOOL_SEARCH: 'false',
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1',
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1',
  CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1',
};

export interface LaunchConfig {
  /** Explicit model id (never an alias). */
  model: string;
  /** Null: medium. */
  effort: EffortLevel | null;
  mode: AgentMode;
  /** Role prompt (+ console protocol). Empty string means none. */
  rolePrompt: string;
  /** Session to create (`--session-id`) or continue (`--resume`). */
  sessionId: string;
  resume: boolean;
  /** Fallback model id (--fallback-model). Skipped when null or equal to `model`. */
  fallbackModel?: string | null;
  /** Per-agent settings file (hooks and/or fastMode), passed as --settings. Null: no settings file. */
  settingsPath: string | null;
  /** Directory for the read guard's state and logs (FILTER_LOG_DIR). Used in lean mode with settingsPath. */
  hookLogDir: string | null;
  /** MCP config file with the "console" server (--mcp-config). Null: no MCP servers. */
  mcpConfigPath?: string | null;
  /** Full MCP tool name that answers permission prompts (--permission-prompt-tool). Only for non-bypass modes. */
  permissionPromptTool?: string | null;
  /** Tools that never need a permission prompt (--allowedTools), for example the whole console server. */
  allowedTools?: readonly string[];
  /** What kind of agent this is. Omitted: a plain top-level agent. */
  levers?: LaunchLevers;
}

export interface LaunchLevers {
  /** A spawned worker (config.spawnedBy set). */
  worker: boolean;
  /** A top-level agent whose role is orchestrator: it gets COORDINATOR_TOOLS instead of LEAN_TOOLS. */
  orchestrator: boolean;
  /**
   * A spawned worker's `owns`: the owns-guard hook gets them as CONSOLE_OWNS / CONSOLE_WORKDIR, with CONSOLE_OWNS_SET=1 saying the list
   * is real (an empty list blocks every write). Omitted: no list (an agent the user made), no guard.
   */
  owns?: string[];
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
 * The permission mode an agent is actually launched with. A worker (a spawned agent) has nobody to talk to, so Plan mode would only make
 * it write a plan file and report that nothing was built: it runs in `manual` instead, and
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
  args.push('--effort', config.effort ?? 'medium');
  if (config.fallbackModel && config.fallbackModel !== config.model) args.push('--fallback-model', config.fallbackModel);
  args.push('--permission-mode', globals.permissionMode);
  if (config.permissionPromptTool) args.push('--permission-prompt-tool', config.permissionPromptTool);
  const levers = config.levers;
  const orchestrator = levers?.orchestrator === true && !levers.worker;
  // The built-in subagent tool (Agent, formerly Task) would run work the console cannot see; off mode has it by default. An
  // orchestrator never edits files, whatever the mode: its workers do.
  args.push('--disallowedTools', orchestrator ? ORCHESTRATOR_DISALLOWED_TOOLS : DISALLOWED_TOOLS);
  if (config.allowedTools && config.allowedTools.length > 0) args.push('--allowedTools', config.allowedTools.join(','));
  args.push(config.resume ? '--resume' : '--session-id', config.sessionId);

  if (lean) {
    const tools = orchestrator ? COORDINATOR_TOOLS : LEAN_TOOLS;
    args.push('--tools', tools, '--exclude-dynamic-system-prompt-sections');
  }
  if (config.settingsPath) args.push('--settings', config.settingsPath);
  if (config.rolePrompt) args.push('--append-system-prompt', config.rolePrompt);

  const env = cleanEnv(globals.baseEnv ?? process.env);
  if (lean) {
    Object.assign(env, LEAN_ENV);
    if (config.settingsPath && config.hookLogDir) env.FILTER_LOG_DIR = config.hookLogDir;
  }
  env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(AUTO_COMPACT_WINDOW);
  // The hooks' own variables are never inherited from the server's environment: only the agent's values below count.
  for (const key of CONSOLE_HOOK_ENV) delete env[key];
  if (levers?.worker && levers.owns !== undefined) {
    env.CONSOLE_OWNS = JSON.stringify(levers.owns);
    env.CONSOLE_OWNS_SET = '1';
    env.CONSOLE_WORKDIR = globals.workspaceDir;
  }
  // The write guard (hooks/write-guard-hook.mjs) words its refusal by role.
  if (levers?.orchestrator === true) env.CONSOLE_ROLE = 'orchestrator';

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

/** The full MCP name of the console's deliver tool, which the deliver-stop hook matches. */
export const DELIVER_TOOL_NAME = 'mcp__console__deliver';

/**
 * The PostToolUse hook that ends the agent's turn right after an accepted `deliver` (hooks/deliver-stop-hook.mjs returns
 * `continue: false`), so the CLI does not make one more API call, re-reading the whole context, just for a closing line.
 */
export function buildDeliverStopHookSettings(hookScriptPath: string): { hooks: { PostToolUse: unknown[] } } {
  const script = hookScriptPath.split('\\').join('/');
  return {
    hooks: {
      PostToolUse: [{ matcher: DELIVER_TOOL_NAME, hooks: [{ type: 'command', command: `node "${script}"` }] }],
    },
  };
}

export interface AgentSettingsInput {
  mode: AgentMode;
  model: string;
  fastMode: boolean;
  /** Read-guard hook script; used in lean mode. */
  readGuardHook: string;
  /** deliver-stop hook script (any mode; top-level agents only). Null or omitted: no hook. */
  deliverStopHook?: string | null;
  /** owns-guard hook script: adds the PreToolUse Write/Edit hook. Null or omitted: none (the agent is not a spawned worker with `owns`). */
  ownsGuardHook?: string | null;
  /**
   * long-bash hook (hooks/long-bash-hook.mjs): adds a PreToolUse Bash hook that writes a command too long for Git Bash's -c argument
   * (MSYS2 cuts it at 8,186 characters, so the command fails and is sent again) to a file in `dir` and runs `source '<file>'` instead.
   * The hook itself acts only on Windows in bypassPermissions mode. Null or omitted: no hook.
   */
  longBashHook?: { script: string; dir: string } | null;
  /**
   * write-guard hook (hooks/write-guard-hook.mjs): adds a PreToolUse Bash hook that refuses shell writes into project files
   * (redirects, tee, sed -i, perl -i, patch) and starting another Claude. Every mode. Null or omitted: no hook.
   */
  writeGuardHook?: string | null;
}

/** The PreToolUse hook that keeps a worker to its `owns` files (hooks/owns-guard-hook.mjs; env CONSOLE_OWNS, CONSOLE_OWNS_SET and CONSOLE_WORKDIR come from buildLaunch). */
export const OWNS_GUARD_MATCHER = 'Write|Edit|MultiEdit|NotebookEdit';
export function buildOwnsGuardHookEntry(hookScriptPath: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  return { matcher: OWNS_GUARD_MATCHER, hooks: [{ type: 'command', command: `node "${hookScriptPath.split('\\').join('/')}"` }] };
}

/** The PreToolUse hook that moves a too-long Bash command into a file (hooks/long-bash-hook.mjs; `dir` holds the command files). */
export function buildLongBashHookEntry(script: string, dir: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  const fwd = (p: string): string => p.split('\\').join('/');
  return { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${fwd(script)}" "${fwd(dir)}"` }] };
}

/** The PreToolUse hook that refuses Bash writes into project files (hooks/write-guard-hook.mjs; env CONSOLE_ROLE comes from buildLaunch). */
export function buildWriteGuardHookEntry(hookScriptPath: string): { matcher: string; hooks: Array<{ type: 'command'; command: string }> } {
  return { matcher: 'Bash', hooks: [{ type: 'command', command: `node "${hookScriptPath.split('\\').join('/')}"` }] };
}

/**
 * Contents of the per-agent --settings file, or null when the agent needs none (off mode without fast mode or hooks).
 * `fastMode` only takes effect for models that support it, so it is never written for the others.
 */
export function buildAgentSettings(input: AgentSettingsInput): Record<string, unknown> | null {
  const settings: Record<string, unknown> = {};
  const hooks: Record<string, unknown[]> = {};
  if (input.mode !== 'off') Object.assign(hooks, buildHookSettings(input.readGuardHook).hooks);
  if (input.deliverStopHook) Object.assign(hooks, buildDeliverStopHookSettings(input.deliverStopHook).hooks);
  // PreToolUse already holds the read guard in lean mode: append, never replace.
  if (input.ownsGuardHook) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildOwnsGuardHookEntry(input.ownsGuardHook)];
  // Matching hooks run in parallel on the original input, so the order of these entries does not change what each one sees.
  if (input.longBashHook) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildLongBashHookEntry(input.longBashHook.script, input.longBashHook.dir)];
  if (input.writeGuardHook) hooks.PreToolUse = [...(hooks.PreToolUse ?? []), buildWriteGuardHookEntry(input.writeGuardHook)];
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  if (input.fastMode && supportsFastMode(input.model)) settings.fastMode = true;
  return Object.keys(settings).length > 0 ? settings : null;
}
