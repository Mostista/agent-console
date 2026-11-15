import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, Store } from './store.js';

describe('Store migration 5 (agent actions: cwd, archive)', () => {
  it('keeps every existing agent, session and transcript; new columns start empty; archiving hides but keeps rows', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 4)) {
        db.exec(m.sql);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      db.exec(
        `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, state, created_at) VALUES
           ('a1', 'one', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', 'p1', 'stopped', 't'),
           ('a2', 'two', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', 'p2', 'stopped', 't');
         INSERT INTO sessions (agent_id, gen, session_id, started_at) VALUES ('a1', 1, 's1', 't');
         INSERT INTO transcript_items (agent_id, seq, session_id, json) VALUES ('a1', 1, 's1', '{"kind":"status","seq":1,"ts":"t","status":"started"}');`,
      );
      db.close();

      const store = new Store(file);
      expect(store.listAgents().map((a) => [a.config.id, a.config.cwd])).toEqual([['a1', null], ['a2', null]]);
      store.insertInboxItem({
        id: 'i1', agentId: 'a1', kind: 'question', title: 't', detail: null, tool: null, status: 'pending', comment: null,
        createdAt: '2026-01-01T00:00:00.000Z', resolvedAt: null, blocking: false, agentSays: null, longInput: false, deliveryFailed: false,
      });

      const a1 = store.getAgent('a1')!.config;
      store.updateAgentConfig({ ...a1, cwd: 'C:\\work' });
      expect(store.getAgent('a1')?.config.cwd).toBe('C:\\work');
      expect(store.clearAllCwd()).toBe(1);
      expect(store.getAgent('a1')?.config.cwd).toBeNull();

      store.archiveAgent('a1', 'now');
      store.expirePendingForAgent('a1', 'now');
      expect(store.listAgents().map((a) => a.config.id)).toEqual(['a2']);
      expect(store.archivedAt('a1')).toBe('now');
      expect(store.archivedAt('a2')).toBeNull();
      expect(store.listTranscript('a1', 0, 10)).toHaveLength(1); // history is archived, not dropped
      expect(store.latestSession('a1')?.sessionId).toBe('s1');
      expect(store.getInboxItem('i1')?.status).toBe('expired');
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Store migration 16 (spawned)', () => {
  it('marks every agent that had a parent as spawned; a member the user made joins its orchestrator, unspawned and owing nothing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 15)) {
        db.exec(m.sql);
        m.after?.(db);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      db.exec(
        `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, reports_to, spawned_by, state, created_at) VALUES
           ('boss', 'boss', 'orchestrator', 'claude-haiku-5-5', 'low', 'lean', 100000, 'wizard', '', NULL, NULL, 'stopped', 't'),
           ('w', 'w', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', '', 'boss', 'boss', 'stopped', 't'),
           ('m', 'm', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', '', 'boss', NULL, 'stopped', 't');`,
      );
      db.close();

      const store = new Store(file);
      expect(store.appliedMigrations().map((x) => x.id)).toContain(16);
      expect(store.listAgents().map((a) => [a.config.id, a.config.spawnedBy, a.config.spawned])).toEqual([
        ['boss', null, false],
        ['w', 'boss', true],
        ['m', 'boss', false],
      ]);
      expect(store.getAgent('m')!.resultSent).toBe(true);
      expect(store.getAgent('w')!.resultSent).toBe(false);
      store.updateAgentConfig({ ...store.getAgent('m')!.config, reportsTo: null, spawnedBy: null });
      expect(store.getAgent('m')!.config).toMatchObject({ spawnedBy: null, spawned: false });
      store.insertAgent({ ...store.getAgent('w')!.config, id: 'w2', name: 'w2' }, 't');
      expect(store.getAgent('w2')!.config).toMatchObject({ spawnedBy: 'boss', spawned: true });
      // the team timeline: every agent, newest first
      store.insertTimelineEvent({ id: 'e1', agentId: 'boss', at: '2026-01-01T00:00:01.000Z', kind: 'started', text: 'Started' });
      store.insertTimelineEvent({ id: 'e2', agentId: 'w', at: '2026-01-01T00:00:02.000Z', kind: 'started', text: 'Started' });
      store.insertTimelineEvent({ id: 'e3', agentId: 'm', at: '2026-01-01T00:00:02.000Z', kind: 'started', text: 'Started' });
      expect(store.listTeamTimeline(10).map((e) => e.id)).toEqual(['e3', 'e2', 'e1']);
      expect(store.listTeamTimeline(1).map((e) => e.id)).toEqual(['e3']);
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
