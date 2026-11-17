import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { InboxItem } from '@console/shared';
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
    mode: 'lean' as const, handoffThreshold: 100000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null,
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
    expect(store.recoverAfterCrash('now')).toEqual({ recovered: ['a1'], interrupted: ['a1'] });
    expect(store.getAgent('a1')).toMatchObject({ interrupted: 'restart', interruptedDoing: 'working' });
    expect(store.getAgent('a1')?.state).toBe('stopped');
    expect(store.latestSession('a1')).toMatchObject({ endedAt: 'now', reason: 'server_restart' });
    expect(store.recoverAfterCrash('later')).toEqual({ recovered: [], interrupted: [] });
    store.close();
  });

  it('migration 15: the message queue keeps rows in arrival order, per agent, and archiving deletes them', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.insertAgent({ ...config, id: 'a2' }, 't');
    const img = [{ mediaType: 'image/png', data: 'AAAA' }] as never;
    const one = store.enqueue({ agentId: 'a1', at: 't1', origin: 'user', fromId: null, text: 'one', images: img });
    const two = store.enqueue({ agentId: 'a2', at: 't2', origin: 'parent', fromId: 'a1', text: 'two', images: null });
    const three = store.enqueue({ agentId: 'a1', at: 't3', origin: 'console', fromId: null, text: 'three', images: null });
    expect(one < two && two < three).toBe(true);
    expect(store.listQueue('a1')).toEqual([
      { id: one, agentId: 'a1', at: 't1', origin: 'user', fromId: null, text: 'one', images: img },
      { id: three, agentId: 'a1', at: 't3', origin: 'console', fromId: null, text: 'three', images: null },
    ]);
    expect(store.listAllQueues().map((r) => r.text)).toEqual(['one', 'two', 'three']);
    store.deleteQueued(one);
    expect(store.listQueue('a1').map((r) => r.text)).toEqual(['three']);
    store.archiveAgent('a1', 'later');
    expect(store.listQueue('a1')).toEqual([]);
    store.clearQueue('a2');
    expect(store.listAllQueues()).toEqual([]);
    store.close();
  });

  it('migration 15: pause, interrupted, owns, user requests, asked parent and nudged_at are stored and read back', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    expect(store.getAgent('a1')).toMatchObject({ paused: false, interrupted: null, interruptedDoing: null, owns: null, userRequests: [], askedParent: false });
    store.setPaused('a1', true);
    store.setInterrupted('a1', 'stall', 'Bash: npm test');
    store.setOwns('a1', ['src/a.ts']);
    store.setUserRequests('a1', ['build it', 'and test it']);
    store.setAskedParent('a1', 'Blue or green?');
    expect(store.getAgent('a1')).toMatchObject({ paused: true, interrupted: 'stall', interruptedDoing: 'Bash: npm test', owns: ['src/a.ts'], userRequests: ['build it', 'and test it'], askedParent: true, askedTitle: 'Blue or green?' });
    store.setAskedParent('a1', null);
    expect(store.getAgent('a1')).toMatchObject({ askedParent: false, askedTitle: null });
    store.setInterrupted('a1', null, 'ignored');
    expect(store.getAgent('a1')).toMatchObject({ interrupted: null, interruptedDoing: null });
    // an agent already marked keeps its own cause at crash recovery
    store.setInterrupted('a1', 'pause', 'thinking');
    store.setAgentState('a1', 'working', null);
    expect(store.recoverAfterCrash('now').interrupted).toEqual([]);
    expect(store.getAgent('a1')).toMatchObject({ interrupted: 'pause', state: 'stopped' });
    const item: InboxItem = {
      id: 'q1', agentId: 'a1', kind: 'question', title: 'q', detail: null, tool: null, status: 'pending', comment: null, createdAt: 't', resolvedAt: null,
      blocking: false, agentSays: null, longInput: false, deliveryFailed: false,
    };
    store.insertInboxItem(item);
    expect(store.nudgedAt('q1')).toBeNull();
    store.setNudgedAt('q1', 'n1');
    expect(store.nudgedAt('q1')).toBe('n1');
    store.setSetting('teamPaused', 'true');
    store.deleteSetting('teamPaused');
    expect(store.getSetting('teamPaused')).toBeUndefined();
    store.close();
  });

  it('migration 17: the stop flag is stored and read back', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    expect(store.getAgent('a1')).toMatchObject({ stoppedByUser: false, askedTitle: null });
    store.setStoppedByUser('a1', true);
    expect(store.getAgent('a1')!.stoppedByUser).toBe(true);
    store.setStoppedByUser('a1', false);
    expect(store.getAgent('a1')!.stoppedByUser).toBe(false);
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
      expect(byId.g1?.role).toBe('none'); // the removed governor role loads as none
      expect(byId.o1?.reportsTo).toBeNull(); // migration 4 starts every existing agent without an orchestrator
      store.updateAgentConfig({ ...byId.w1!, role: 'worker', fallbackModel: 'claude-haiku-5-5', fastMode: true, customRole: null });
      expect(store.getAgent('w1')?.config).toMatchObject({ fallbackModel: 'claude-haiku-5-5', fastMode: true });
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('inbox snapshot and counts', () => {
  const item = (id: string, createdAt: string, extra: Partial<InboxItem> = {}): InboxItem => ({
    id, agentId: 'a1', kind: 'question', title: id, detail: null, tool: null, status: 'pending', comment: null,
    createdAt, resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false, ...extra,
  });

  it('returns every pending item and only the latest handled ones; counts open requests apart from permission prompts', () => {
    const store = new Store(':memory:');
    store.insertAgent(
      { id: 'a1', name: 'a', role: 'worker', customRole: null, model: 'claude-haiku-5-5', effort: 'low', fallbackModel: null, fastMode: false, mode: 'lean', handoffThreshold: 100000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
      '2026-01-01T00:00:00.000Z',
    );
    for (let i = 0; i < 8; i++) {
      const id = `h${i}`;
      store.insertInboxItem(item(id, `2026-01-01T00:00:0${i}.000Z`));
      store.resolveInboxItem(id, 'accepted', null, `2026-01-02T00:00:0${i}.000Z`);
    }
    store.insertInboxItem(item('p1', '2026-01-03T00:00:00.000Z'));
    store.insertInboxItem(item('p2', '2026-01-03T00:00:01.000Z', { blocking: true, kind: 'approval', tool: 'Bash' }));
    store.insertInboxItem(item('f1', '2026-01-01T00:00:00.500Z', { status: 'accepted', resolvedAt: 'x', deliveryFailed: true }));
    const ids = store.inboxSnapshot(3).map((i) => i.id);
    expect(ids).toEqual(['p2', 'p1', 'h7', 'h6', 'h5', 'f1']);
    expect(store.countPendingRequests('a1')).toBe(1); // the blocking prompt does not count
    store.setDeliveryFailed('f1', false);
    expect(store.getInboxItem('f1')?.deliveryFailed).toBe(false);
    store.close();
  });
});

describe('Store migration 13 (board)', () => {
  it('converts stored milestones into a board (done, current, closedAtFinish kept) and leaves agents without any at null', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 12)) {
        db.exec(m.sql);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      const insert = `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, state, created_at, milestones) VALUES (?, ?, 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', '', 'stopped', 't', ?)`;
      db.prepare(insert).run('a1', 'with', JSON.stringify({ items: ['Plan', 'Build', 'Test'], done: [0, 2], current: 1, closedAtFinish: [2] }));
      db.prepare(insert).run('a2', 'without', null);
      db.prepare(insert).run('a3', 'junk', '{not json');
      db.close();

      const store = new Store(file);
      expect(store.appliedMigrations().map((m) => m.id)).toEqual(MIGRATIONS.map((m) => m.id));
      const rows = store.listAgents();
      expect(rows.find((r) => r.config.id === 'a1')!.board).toEqual({
        items: [
          { id: 'b1', title: 'Plan', status: 'done' },
          { id: 'b2', title: 'Build', status: 'doing' },
          { id: 'b3', title: 'Test', status: 'done', closedAtFinish: true },
        ],
        next: 4,
      });
      expect(rows.find((r) => r.config.id === 'a2')!.board).toBeNull();
      expect(rows.find((r) => r.config.id === 'a3')!.board).toBeNull();
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe('Store migration 4 (console-mcp, inbox)', () => {
  it('upgrades a phase-2 database in place: agents, transcript and settings survive; new tables start empty', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 3)) {
        db.exec(m.sql);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      db.exec(
        `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, state, created_at) VALUES ('a1', 'old', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', 'keep me', 'stopped', 't');
         INSERT INTO transcript_items (agent_id, seq, session_id, json) VALUES ('a1', 1, 's', '{"kind":"status","seq":1,"ts":"t","status":"started"}');
         INSERT INTO settings (key, value) VALUES ('permissionMode', 'manual');`,
      );
      db.close();

      const store = new Store(file);
      expect(store.appliedMigrations().map((m) => m.id)).toEqual(MIGRATIONS.map((m) => m.id));
      const row = store.listAgents()[0]!;
      expect(row.config).toMatchObject({ id: 'a1', name: 'old', systemPrompt: 'keep me', reportsTo: null });
      expect(row.board).toBeNull();
      expect(store.listTranscript('a1', 0, 10)).toHaveLength(1);
      expect(store.getSetting('permissionMode')).toBe('manual');
      expect(store.listInboxItems()).toEqual([]);

      store.setBoard('a1', { items: [{ id: 'b1', title: 'a', status: 'done' }, { id: 'b2', title: 'b', status: 'doing', owner: 'old', note: 'n' }, { id: 'b3', title: 'c', status: 'todo' }], next: 4 });
      store.updateAgentConfig({ ...row.config, reportsTo: 'a1' });
      store.insertInboxItem({
        id: 'i1', agentId: 'a1', kind: 'question', title: 't', detail: null, tool: null, status: 'pending', comment: null,
        createdAt: '2026-01-01T00:00:00.000Z', resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false,
      });
      expect(store.resolveInboxItem('i1', 'accepted', 'yes', 'now')).toBe(true);
      expect(store.resolveInboxItem('i1', 'vetoed', null, 'later')).toBe(false); // only a pending item can be resolved
      expect(store.getInboxItem('i1')).toMatchObject({ status: 'accepted', comment: 'yes', resolvedAt: 'now' });
      store.close();

      const reopened = new Store(file);
      expect(reopened.listAgents()[0]).toMatchObject({
        board: { items: [{ id: 'b1', title: 'a', status: 'done' }, { id: 'b2', title: 'b', status: 'doing', owner: 'old', note: 'n' }, { id: 'b3', title: 'c', status: 'todo' }], next: 4 },
        config: { reportsTo: 'a1' },
      });
      reopened.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});
