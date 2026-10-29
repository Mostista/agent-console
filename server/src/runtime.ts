import fs from 'node:fs';
import path from 'node:path';
import { AgentManager, DEFAULT_HANDOFF_THRESHOLD } from './agent/manager.js';
import { config, resolveClaudeExe } from './config.js';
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
  log?: (message: string) => void;
}

export interface Runtime {
  store: Store;
  hub: Hub;
  manager: AgentManager;
  sprites: string[];
}

export function loadSpriteIds(file: string = config.spritesFile): string[] {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ id: string }>;
  return raw.map((s) => s.id);
}

export function createRuntime(options: RuntimeOptions): Runtime {
  const store = new Store(options.dbFile ?? path.join(options.dataDir, 'console.db'));
  const hub = new Hub();
  const sprites = loadSpriteIds();
  const manager = new AgentManager({
    store,
    dataDir: options.dataDir,
    claudeExe: options.claudeExe ?? resolveClaudeExe(),
    exePrefixArgs: options.exePrefixArgs,
    readGuardHook: config.readGuardHook,
    sprites,
    broadcast: (m) => hub.broadcast(m),
    partialMessages: options.partialMessages,
    stopGraceMs: options.stopGraceMs,
    log: options.log,
  });
  return { store, hub, manager, sprites };
}

/** Creates the default orchestrator when there are no agents yet. Returns true if it created one. */
export function seedDefaultAgent(manager: AgentManager): boolean {
  if (manager.hasAgents()) return false;
  manager.createAgent({
    name: 'orchestrator',
    role: 'orchestrator',
    model: 'claude-opus-5-5',
    effort: 'medium',
    mode: 'lean',
    sprite: 'wizard',
    handoffThreshold: DEFAULT_HANDOFF_THRESHOLD,
  });
  return true;
}
