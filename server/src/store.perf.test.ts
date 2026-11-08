import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, RETENTION_KEEP_ITEMS, Store, runRetention } from './store.js';

const config = {
  id: 'a1', name: 'n', role: 'worker' as const, customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'low' as const,
  mode: 'lean' as const, handoffThreshold: 100000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null,
};
const status = (n: number) => Array.from({ length: n }, (_, i) => ({ kind: 'status' as const, ts: 't', status: `s${i}` }));
const DAY = 86_400_000;

describe('migration 14', () => {
  it('adds the token_records(agent_id, ts) and inbox_items(delivery_failed) indexes', () => {
    const store = new Store(':memory:');
    expect(MIGRATIONS[MIGRATIONS.length - 1]!.id).toBe(14);
    const idx = store.db.prepare("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index'").all() as Array<{ name: string; tbl_name: string }>;
    expect(idx).toContainEqual({ name: 'token_records_agent_ts', tbl_name: 'token_records' });
    expect(idx).toContainEqual({ name: 'inbox_items_delivery_failed', tbl_name: 'inbox_items' });
    store.close();
  });
});

describe('Store statement cache and pragmas', () => {
  it('prepares each SQL text once however often it runs', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    const spy = vi.spyOn(store.db, 'prepare');
    for (let i = 0; i < 50; i++) store.agentTotals('a1');
    for (let i = 0; i < 10; i++) store.appendItems('a1', 's', status(3));
    const sqls = spy.mock.calls.map((c) => c[0]);
    expect(new Set(sqls).size).toBe(sqls.length);
    expect(sqls.length).toBeLessThanOrEqual(3);
    store.close();
  });

  it('uses synchronous=NORMAL and a busy timeout', () => {
    const store = new Store(':memory:');
    expect(store.db.prepare('PRAGMA synchronous').get()).toMatchObject({ synchronous: 1 });
    expect(store.db.prepare('PRAGMA busy_timeout').get()).toMatchObject({ timeout: 5000 });
    store.close();
  });
});

describe('Store lastSeq in memory', () => {
  it('reads MAX(seq) once per agent, then counts in memory', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.appendItems('a1', 's', status(2));
    const spy = vi.spyOn(store.db, 'prepare');
    const queries = () => spy.mock.calls.filter((c) => /MAX\(seq\)/.test(String(c[0]))).length;
    for (let i = 0; i < 20; i++) store.appendItems('a1', 's', status(1));
    expect(queries()).toBe(0); // the cache was filled by the first append
    expect(store.lastSeq('a1')).toBe(22);
    expect(store.listTranscript('a1', 0, 100).map((i) => i.seq)).toEqual(Array.from({ length: 22 }, (_, i) => i + 1));
    store.close();
  });

  it('recovers when another writer used the next seq', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.appendItems('a1', 's', status(2));
    store.db.prepare("INSERT INTO transcript_items (agent_id, seq, session_id, json) VALUES ('a1', 3, 's', '{}')").run();
    const added = store.appendItems('a1', 's', status(2));
    expect(added.map((i) => i.seq)).toEqual([4, 5]);
    store.close();
  });

  it('a nested transaction that fails undoes only itself', () => {
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.transaction(() => {
      store.appendItems('a1', 's', status(1));
      expect(() =>
        store.transaction(() => {
          store.appendItems('a1', 's', status(2));
          throw new Error('boom');
        }),
      ).toThrow('boom');
    });
    expect(store.lastSeq('a1')).toBe(1);
    expect(store.appendItems('a1', 's', status(1))[0]!.seq).toBe(2);
    store.close();
  });
});

describe('runRetention', () => {
  const NOW = new Date('2026-11-08T12:00:00Z');
  const seqs = (raw: DatabaseSync, id: string) => (raw.prepare('SELECT seq FROM transcript_items WHERE agent_id = ? ORDER BY seq').all(id) as Array<{ seq: number }>).map((r) => r.seq);

  it('trims only agents archived more than 7 days ago, keeping their newest items', () => {
    const store = new Store(':memory:');
    const raw = store.db;
    for (const id of ['old', 'recent', 'live']) store.insertAgent({ ...config, id, name: id }, 't');
    for (const id of ['old', 'recent', 'live']) store.appendItems(id, 's', status(30));
    store.archiveAgent('old', new Date(NOW.getTime() - 8 * DAY).toISOString());
    store.archiveAgent('recent', new Date(NOW.getTime() - 6 * DAY).toISOString());
    const res = runRetention(raw, NOW, { keepItems: 10 });
    expect(res.transcriptItems).toBe(20);
    expect(seqs(raw, 'old')).toEqual(Array.from({ length: 10 }, (_, i) => 21 + i));
    expect(seqs(raw, 'recent')).toHaveLength(30);
    expect(seqs(raw, 'live')).toHaveLength(30);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM agents').get()).toMatchObject({ n: 3 }); // nothing else is deleted
    expect(runRetention(raw, NOW, { keepItems: 10 }).transcriptItems).toBe(0); // a second run changes nothing
    store.close();
  });

  it('keeps the newest 10,000 usage snapshots by default', () => {
    const store = new Store(':memory:');
    const raw = store.db;
    const ins = raw.prepare('INSERT INTO usage_snapshots (ts, agent_id) VALUES (?, NULL)');
    store.transaction(() => {
      for (let i = 0; i < 10_050; i++) ins.run(`t${i}`);
    });
    const res = runRetention(raw, NOW);
    expect(res.usageSnapshots).toBe(50);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM usage_snapshots').get()).toMatchObject({ n: 10_000 });
    expect(raw.prepare('SELECT ts FROM usage_snapshots ORDER BY id LIMIT 1').get()).toMatchObject({ ts: 't50' });
    store.close();
  });

  it('the default keeps 5,000 items per long-archived agent', () => {
    expect(RETENTION_KEEP_ITEMS).toBe(5000);
    const store = new Store(':memory:');
    store.insertAgent(config, 't');
    store.appendItems('a1', 's', status(12));
    store.archiveAgent('a1', '2020-01-01T00:00:00.000Z');
    expect(store.sweepRetention(NOW).transcriptItems).toBe(0); // fewer than 5,000: nothing to trim
    expect(store.lastSeq('a1')).toBe(12);
    store.close();
  });
});
