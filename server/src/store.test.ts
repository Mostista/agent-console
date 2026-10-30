import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, Store } from './store.js';

describe('Store', () => {
  it('applies migrations once and records them', () => {
    const store = new Store(':memory:');
    expect(store.appliedMigrations().map((m) => m.id)).toEqual(MIGRATIONS.map((m) => m.id));
    store.close();
  });

  it('is idempotent across reopen of a file database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'nested', 'console.db');
      new Store(file).close();
      const again = new Store(file);
      expect(again.appliedMigrations()).toHaveLength(MIGRATIONS.length);
      again.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Store runtime tables', () => {
  const config = {
    id: 'a1', name: 'n', role: 'worker' as const, customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'low' as const,
    mode: 'lean' as const, handoffThreshold: 100000, sprite: 'knight', systemPrompt: '',
  };

  it('assigns increasing seq per agent across sessions and filters by after', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.insertAgent({ ...config, id: 'a2' }, 't');
    const a = store.appendItems('a1', 's1', [{ kind: 'status', ts: 't', status: 'x' }, { kind: 'error', ts: 't', message: 'm' }]);
    expect(a.map((i) => i.seq)).toEqual([1, 2]);
    expect(store.appendItems('a2', 's9', [{ kind: 'status', ts: 't', status: 'y' }])[0]?.seq).toBe(1);
    expect(store.appendItems('a1', 's2', [{ kind: 'status', ts: 't', status: 'z' }])[0]?.seq).toBe(3);
    expect(store.listTranscript('a1', 1, 10).map((i) => i.seq)).toEqual([2, 3]);
    expect(store.listTranscript('a1', 0, 2)).toHaveLength(2);
    expect(store.lastSeq('a1')).toBe(3);
    store.close();
  });

  it('upserts token records by (session, message) and sums the past hour', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    const rec = { messageId: 'm1', ts: 10_000, model: 'x', input: 1, cacheCreation: 2, cacheRead: 3, output: 4, inputSide: 6, mainLoop: true };
    store.upsertTokenRecord('a1', 's1', rec);
    store.upsertTokenRecord('a1', 's1', { ...rec, output: 40 });
    store.upsertTokenRecord('a1', 's1', { ...rec, messageId: 'old', ts: 1 });
    expect(store.tokenRecordCount('a1')).toBe(2);
    expect(store.tokensSince(5_000)).toBe(46);
    expect(store.tokensSince(5_000, 'nobody')).toBe(0);
    store.close();
  });

  it('crash recovery marks running agents stopped and closes open sessions', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.createSession({ agentId: 'a1', gen: 1, sessionId: 'sid', startedAt: 't', model: null });
    store.setAgentState('a1', 'working', null);
    expect(store.recoverAfterCrash('now')).toEqual(['a1']);
    expect(store.getAgent('a1')?.state).toBe('stopped');
    expect(store.latestSession('a1')).toMatchObject({ endedAt: 'now', reason: 'server_restart' });
    expect(store.recoverAfterCrash('later')).toEqual([]);
    store.close();
  });

  it('accumulates session usage and stores settings', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.createSession({ agentId: 'a1', gen: 1, sessionId: 'sid', startedAt: 't', model: null });
    store.addSessionUsage('sid', { tokensDelta: 100, costDelta: 0.5, cumTokens: 100, cumCost: 0.5 });
    store.addSessionUsage('sid', { tokensDelta: 50, costDelta: 0.25, cumTokens: 150, cumCost: 0.75 });
    expect(store.agentTotals('a1')).toEqual({ tokensUsed: 150, costUsd: 0.75 });
    expect(store.latestSession('a1')).toMatchObject({ cumTokens: 150, cumCost: 0.75 });
    store.setSetting('k', 'v1');
    store.setSetting('k', 'v2');
    expect(store.getSetting('k')).toBe('v2');
    expect(store.getSetting('missing')).toBeUndefined();
    store.close();
  });
});

describe('migration 3 (roles, fallback model, fast mode)', () => {
  it('keeps existing agents, defaults the new columns and clears the old placeholder orchestrator prompt', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-mig-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 2)) {
        db.exec(m.sql);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      const ins = db.prepare(
        `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, state, created_at) VALUES (?, ?, ?, 'claude-opus-5-5', 'medium', 'lean', 100000, 'wizard', ?, 'idle', 't')`,
      );
      ins.run('o1', 'orchestrator', 'orchestrator', 'You are the orchestrator of a small team of coding agents. You talk to the user, break their goals into tasks, and keep answers short.');
      ins.run('w1', 'worker', 'worker', 'My own prompt');
      ins.run('g1', 'governor', 'governor', '');
      db.close();

      const store = new Store(file);
      const byId = Object.fromEntries(store.listAgents().map((a) => [a.config.id, a.config]));
      expect(byId.o1).toMatchObject({ role: 'orchestrator', customRole: null, fallbackModel: null, fastMode: false, systemPrompt: '' });
      expect(byId.w1?.systemPrompt).toBe('My own prompt');
      expect(byId.g1?.role).toBe('governor'); // kept, though no longer offered in pickers
      store.updateAgentConfig({ ...byId.w1!, role: 'worker', fallbackModel: 'claude-haiku-5-5', fastMode: true, customRole: null });
      expect(store.getAgent('w1')?.config).toMatchObject({ fallbackModel: 'claude-haiku-5-5', fastMode: true });
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
