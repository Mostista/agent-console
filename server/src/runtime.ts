import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { AgentManager, DEFAULT_HANDOFF_THRESHOLD, type McpServerSpec } from './agent/manager.js';
import type { OutageProbes } from './agent/probes.js';
import { ROLE_DEFAULTS } from './agent/roles.js';
import { config, repoRoot, resolveClaudeExe } from './config.js';
import { runPageCheck, type PageCheckResult } from './console/page-check.js';
import { ConsoleService } from './console/service.js';
import { Hub } from './hub.js';
import { Store } from './store.js';

export interface RuntimeOptions {
  dataDir: string;
  claudeExe?: string;
  exePrefixArgs?: readonly string[];
  /** ':memory:' for tests. Default: <dataDir>/console.db */
  dbFile?: string;
  partialMessages?: boolean;
  stopGraceMs?: number;
  /** Base URL console-mcp uses to reach this server. Default: http://127.0.0.1:<config.port>. */
  consoleUrl?: string;
  /** Override how console-mcp is started (tests). Default: the built console-mcp, else its source through tsx. */
  mcpServer?: McpServerSpec;
  log?: (message: string) => void;
  /** The clock the manager and the console service share (tests: a fake one). Default Date.now. */
  now?: () => number;
  /** How the console opens a changed page at `deliver` (tests: a fake). Default: the check helper (server/hooks/console-check.mjs). */
  checkPage?: (file: string) => Promise<PageCheckResult>;
  /** How the console finds out that a sign-out or a lost connection is over (tests: fakes). Default: `claude auth status` and a DNS lookup. */
  probes?: OutageProbes;
}

export interface Runtime {
  store: Store;
  hub: Hub;
  manager: AgentManager;
  console: ConsoleService;
  sprites: string[];
}

/** How an agent's claude process starts console-mcp: the built file, or (a fresh checkout without a build) the source through tsx. */
export function resolveMcpServer(url: string, root: string = repoRoot): McpServerSpec {
  const dist = path.join(root, 'console-mcp', 'dist', 'index.js');
  if (fs.existsSync(dist)) return { command: process.execPath, args: [dist], url };
  const src = path.join(root, 'console-mcp', 'src', 'index.ts');
  // The child's working directory is the workspace, so tsx must be given by absolute URL.
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx/esm')).href;
  return { command: process.execPath, args: ['--import', tsx, src], url };
}

function loadSpriteIds(file: string = config.spritesFile): string[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ id: string }>;
  return raw.map((s) => s.id);
}

export function createRuntime(options: RuntimeOptions): Runtime {
  const store = new Store(options.dbFile ?? path.join(options.dataDir, 'console.db'));
  try {
    const swept = store.sweepRetention();
    if (swept.transcriptItems > 0 || swept.usageSnapshots > 0) {
      (options.log ?? (() => {}))(`retention: removed ${swept.transcriptItems} old transcript items and ${swept.usageSnapshots} old usage snapshots`);
    }
  } catch (err) {
    (options.log ?? (() => {}))(`retention sweep failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const hub = new Hub();
  const sprites = loadSpriteIds();
  const manager = new AgentManager({
    store,
    dataDir: options.dataDir,
    claudeExe: options.claudeExe ?? resolveClaudeExe(),
    exePrefixArgs: options.exePrefixArgs,
    readGuardHook: config.readGuardHook,
    deliverStopHook: config.deliverStopHook,
    checkHelper: config.checkHelper,
    sprites,
    broadcast: (m) => hub.broadcast(m),
    partialMessages: options.partialMessages,
    stopGraceMs: options.stopGraceMs,
    mcpServer: options.mcpServer ?? resolveMcpServer(options.consoleUrl ?? `http://127.0.0.1:${config.port}`),
    log: options.log,
    now: options.now,
    probes: options.probes,
  });
  const consoleService = new ConsoleService({
    store,
    agents: manager,
    broadcast: (m) => hub.broadcast(m),
    log: options.log,
    now: options.now,
    checkPage: options.checkPage ?? ((file) => runPageCheck(config.checkHelper, file)),
  });
  manager.attachConsole(consoleService);
  return { store, hub, manager, console: consoleService, sprites };
}

/** Creates the default orchestrator when there are no agents yet. Returns true if it created one. */
export function seedDefaultAgent(manager: AgentManager): boolean {
  if (manager.hasAgents()) return false;
  manager.createAgent({
    name: 'orchestrator',
    role: 'orchestrator',
    model: ROLE_DEFAULTS.orchestrator.model,
    effort: 'medium',
    mode: 'lean',
    sprite: 'wizard',
    handoffThreshold: DEFAULT_HANDOFF_THRESHOLD,
  });
  return true;
}
