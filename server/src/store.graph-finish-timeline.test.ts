import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { AgentConfig, FinishedInfo } from '@console/shared';
import { MIGRATIONS, Store } from './store.js';

const config = (id: string): AgentConfig => ({
  id, name: id, role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'low',
  mode: 'lean', handoffThreshold: 100000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null,
});

describe('migration 7 (graph, finish, messages, timeline)', () => {
  it('upgrades a database at migration 6 in place: agents keep everything, new columns start empty, new tables exist', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'console-store-'));
    try {
      const file = path.join(dir, 'console.db');
      const db = new DatabaseSync(file);
      db.exec('CREATE TABLE migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL);');
      for (const m of MIGRATIONS.filter((x) => x.id <= 6)) {
        db.exec(m.sql);
        db.prepare('INSERT INTO migrations (id, name, applied_at) VALUES (?, ?, ?)').run(m.id, m.name, 't');
      }
      db.exec(
        `INSERT INTO agents (id, name, role, model, effort, mode, handoff_threshold, sprite, system_prompt, state, created_at) VALUES ('a1', 'old', 'worker', 'claude-haiku-5-5', 'low', 'lean', 100000, 'knight', 'keep me', 'stopped', 't');`,
      );
      db.close();

      const store = new Store(file);
      expect(store.appliedMigrations()).toContainEqual({ id: 7, name: 'graph-finish-messages-timeline' });
      const row = store.listAgents()[0]!;
      expect(row).toMatchObject({ config: { id: 'a1', systemPrompt: 'keep me', position: null }, finished: null });
      expect(store.listAgentMessages('a1', null, 10)).toEqual([]);
      expect(store.listTimeline('a1', 10)).toEqual([]);
      store.close();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });
});

describe('Store: position and finished', () => {
  it('saves, clears and resets positions', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a'), 't');
    store.insertAgent(config('b'), 't');
    expect(store.getAgent('a')!.config.position).toBeNull();
    store.setPosition('a', { x: 10.5, y: -4 });
    store.setPosition('b', { x: 0, y: 0 }); // 0,0 is a real position, not "unset"
    expect(store.getAgent('a')!.config.position).toEqual({ x: 10.5, y: -4 });
    expect(store.getAgent('b')!.config.position).toEqual({ x: 0, y: 0 });
    store.setPosition('a', null);
    expect(store.getAgent('a')!.config.position).toBeNull();
    expect(store.clearAllPositions()).toBe(1);
    expect(store.getAgent('b')!.config.position).toBeNull();
    // updateAgentConfig does not touch the position
    store.setPosition('a', { x: 1, y: 2 });
    store.updateAgentConfig({ ...config('a'), name: 'renamed' });
    expect(store.getAgent('a')!.config).toMatchObject({ name: 'renamed', position: { x: 1, y: 2 } });
    store.close();
  });

  it('stores and clears the finished info with its report', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a'), 't');
    const info: FinishedInfo = {
      at: '2026-01-01T00:00:00.000Z', durationMs: 5000, tokens: 1234,
      report: { outcome: 'Did it', workedWith: [{ agentId: 'b', name: 'beta' }], decisions: ['used sqlite'], source: 'agent' },
    };
    store.setFinished('a', info);
    expect(store.getAgent('a')!.finished).toEqual(info);
    store.setFinished('a', null);
    expect(store.getAgent('a')!.finished).toBeNull();
    store.close();
  });
});

describe('Store: message log and timeline', () => {
  it('lists messages between two agents in both directions, newest first, and honours the limit', () => {
    const store = new Store(':memory:');
    const m = (id: string, from: string, to: string, at: string) => store.insertAgentMessage({ id, from, to, at, text: id });
    m('1', 'a', 'b', '2026-01-01T00:00:01.000Z');
    m('2', 'b', 'a', '2026-01-01T00:00:02.000Z');
    m('3', 'a', 'c', '2026-01-01T00:00:03.000Z');
    m('4', 'a', 'b', '2026-01-01T00:00:04.000Z');
    expect(store.listAgentMessages('a', 'b', 50).map((x) => x.id)).toEqual(['4', '2', '1']);
    expect(store.listAgentMessages('b', 'a', 50).map((x) => x.id)).toEqual(['4', '2', '1']);
    expect(store.listAgentMessages('a', 'b', 2).map((x) => x.id)).toEqual(['4', '2']);
    expect(store.listAgentMessages('c', null, 50).map((x) => x.id)).toEqual(['3']);
    expect(store.listAgentMessages('a', null, 50)).toHaveLength(4);
    expect(store.listAgentMessages('a', 'zzz', 50)).toEqual([]);
    store.close();
  });

  it('lists the distinct partners of an agent in the order they first appeared', () => {
    const store = new Store(':memory:');
    const m = (id: string, from: string, to: string) => store.insertAgentMessage({ id, from, to, at: `2026-01-01T00:00:0${id}.000Z`, text: 'x' });
    m('1', 'a', 'b');
    m('2', 'c', 'a');
    m('3', 'a', 'b');
    m('4', 'b', 'a');
    m('5', 'd', 'e'); // not involving a
    expect(store.messagePartners('a')).toEqual(['b', 'c']);
    expect(store.messagePartners('e')).toEqual(['d']);
    expect(store.messagePartners('nobody')).toEqual([]);
    store.close();
  });

  it('keeps timeline events per agent, newest first, with the other agent when there is one', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a'), 't');
    store.insertAgent(config('b'), 't');
    store.insertTimelineEvent({ id: 'e1', agentId: 'a', at: '2026-01-01T00:00:01.000Z', kind: 'started', text: 'Started' });
    store.insertTimelineEvent({ id: 'e2', agentId: 'a', at: '2026-01-01T00:00:02.000Z', kind: 'message_sent', text: 'Messaged b', otherAgentId: 'b' });
    store.insertTimelineEvent({ id: 'e3', agentId: 'b', at: '2026-01-01T00:00:03.000Z', kind: 'started', text: 'Started' });
    expect(store.listTimeline('a', 10)).toEqual([
      { id: 'e2', agentId: 'a', at: '2026-01-01T00:00:02.000Z', kind: 'message_sent', text: 'Messaged b', otherAgentId: 'b' },
      { id: 'e1', agentId: 'a', at: '2026-01-01T00:00:01.000Z', kind: 'started', text: 'Started' },
    ]);
    expect(store.listTimeline('a', 1)).toHaveLength(1);
    expect(store.listTimeline('b', 10).map((e) => e.id)).toEqual(['e3']);
    store.close();
  });

  it('lastTimelineAt is the newest event of one kind for the agent, or null', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a'), 't');
    store.insertAgent(config('b'), 't');
    expect(store.lastTimelineAt('a', 'finished')).toBeNull();
    store.insertTimelineEvent({ id: 'e1', agentId: 'a', at: '2026-01-01T00:00:01.000Z', kind: 'finished', text: 'Finished' });
    store.insertTimelineEvent({ id: 'e2', agentId: 'a', at: '2026-01-01T00:00:03.000Z', kind: 'finished', text: 'Finished' });
    store.insertTimelineEvent({ id: 'e3', agentId: 'a', at: '2026-01-01T00:00:04.000Z', kind: 'revived', text: 'Revived' });
    store.insertTimelineEvent({ id: 'e4', agentId: 'b', at: '2026-01-01T00:00:05.000Z', kind: 'finished', text: 'Finished' });
    expect(store.lastTimelineAt('a', 'finished')).toBe('2026-01-01T00:00:03.000Z');
    expect(store.lastTimelineAt('a', 'revived')).toBe('2026-01-01T00:00:04.000Z');
    expect(store.lastTimelineAt('b', 'started')).toBeNull();
    store.close();
  });

  it('listTeamIds lists every agent spawned by the parent, archived ones included, in creation order', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('boss'), 't');
    store.insertAgent({ ...config('w2'), spawnedBy: 'boss' }, 't');
    store.insertAgent({ ...config('w1'), spawnedBy: 'boss' }, 't');
    store.insertAgent({ ...config('x'), spawnedBy: 'other' }, 't');
    store.archiveAgent('w2', 'later');
    expect(store.listTeamIds('boss')).toEqual(['w2', 'w1']);
    expect(store.listTeamIds('w1')).toEqual([]);
    store.close();
  });

  it('listEditItems returns the file tool calls and every tool result in seq order, nothing else', () => {
    const store = new Store(':memory:');
    store.insertAgent(config('a'), 't');
    store.insertAgent(config('b'), 't');
    const call = (id: string, name: string) => ({ kind: 'tool_call' as const, ts: 't', toolUseId: id, name, input: { file_path: 'x' }, startedAt: 't' });
    const res = (id: string) => ({ kind: 'tool_result' as const, ts: 't', toolUseId: id, ok: true, preview: 'ok', fullLength: 2, durationMs: 1 });
    store.appendItems('a', 's', [
      { kind: 'user_message', ts: 't', text: 'write it' },
      call('1', 'Write'),
      res('1'),
      call('2', 'Bash'),
      res('2'),
      { kind: 'assistant_text', ts: 't', messageId: 'm', blockIndex: 0, text: 'done' },
      call('3', 'Edit'),
      call('4', 'MultiEdit'),
      call('5', 'NotebookEdit'),
      res('3'),
    ]);
    store.appendItems('b', 's', [call('9', 'Write')]);
    expect(store.listEditItems('a').map((i) => `${i.kind}:${'toolUseId' in i ? i.toolUseId : ''}`)).toEqual([
      'tool_call:1', 'tool_result:1', 'tool_result:2', 'tool_call:3', 'tool_call:4', 'tool_call:5', 'tool_result:3',
    ]);
    expect(store.listEditItems('a').map((i) => i.seq)).toEqual([2, 3, 5, 7, 8, 9, 10]);
    store.close();
  });
});
