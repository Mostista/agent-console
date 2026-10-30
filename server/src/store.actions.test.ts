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
