import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AgentState, AgentSummary, ServerMessage } from '@console/shared';
import { createRuntime, type Runtime } from '../src/runtime.js';

export const FAKE_CLAUDE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fake-claude.mjs');

export interface TestRuntime extends Runtime {
  dataDir: string;
  messages: ServerMessage[];
  cleanup(): Promise<void>;
}

/** A runtime wired to the fake CLI (test/fake-claude.mjs), an in-memory database and a temp data dir. */
export function makeRuntime(options: { dbFile?: string; dataDir?: string; partialMessages?: boolean } = {}): TestRuntime {
  const dataDir = options.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'console-rt-'));
  const runtime = createRuntime({
    dataDir,
    dbFile: options.dbFile ?? ':memory:',
    claudeExe: process.execPath,
    exePrefixArgs: [FAKE_CLAUDE],
    stopGraceMs: 500,
    partialMessages: options.partialMessages,
  });
  const messages: ServerMessage[] = [];
  runtime.hub.add({ readyState: 1, send: (d) => messages.push(JSON.parse(d) as ServerMessage) });
  return {
    ...runtime,
    dataDir,
    messages,
    async cleanup() {
      await runtime.manager.shutdown();
      runtime.store.close();
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function until(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timed out waiting for condition');
    await new Promise((r) => setTimeout(r, 15));
  }
}

export function statesOf(messages: ServerMessage[], agentId: string): AgentState[] {
  const out: AgentState[] = [];
  for (const m of messages) {
    if (m.type === 'agent.updated' && m.agent.config.id === agentId) {
      const s = m.agent.status.state;
      if (out[out.length - 1] !== s) out.push(s);
    }
  }
  return out;
}

export function lastAgent(messages: ServerMessage[], agentId: string): AgentSummary | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m?.type === 'agent.updated' && m.agent.config.id === agentId) return m.agent;
  }
  return undefined;
}
