import { afterEach, describe, expect, it } from 'vitest';
import type { MessageSource } from '@console/shared';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { messageSource } from './manager.js';

// Every message an agent takes up is stored with who wrote it: the chat shows "You" only for what the user typed.

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, boss };
}

const received = (rt: TestRuntime, id: string): Array<{ text: string; from: MessageSource | undefined }> =>
  rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [{ text: i.text, from: i.from }] : []));
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;

describe('messageSource', () => {
  const nameOf = (id: string) => (id === 'a1' ? 'lead' : null);

  it('the user, the console, and a message with no stored row', () => {
    expect(messageSource({ origin: 'user', fromId: null }, nameOf)).toEqual({ origin: 'user' });
    expect(messageSource({ origin: 'console', fromId: null }, nameOf)).toEqual({ origin: 'console' });
    expect(messageSource(undefined, nameOf)).toEqual({ origin: 'console' });
  });

  it('an agent or a parent: the sender id and its name; a sender that is gone keeps the id', () => {
    expect(messageSource({ origin: 'parent', fromId: 'a1' }, nameOf)).toEqual({ origin: 'parent', agentId: 'a1', name: 'lead' });
    expect(messageSource({ origin: 'agent', fromId: 'a1' }, nameOf)).toEqual({ origin: 'agent', agentId: 'a1', name: 'lead' });
    expect(messageSource({ origin: 'console', fromId: 'a1' }, nameOf)).toEqual({ origin: 'console', agentId: 'a1', name: 'lead' });
    expect(messageSource({ origin: 'agent', fromId: 'gone' }, nameOf)).toEqual({ origin: 'agent', agentId: 'gone' });
  });
});

describe('who a taken-up message is from', () => {
  it("the user's own message is the user's", async () => {
    const { rt, boss } = setup();
    rt.manager.sendMessage(boss, 'hello', { origin: 'user' });
    await until(() => received(rt, boss).length === 1);
    expect(received(rt, boss)).toEqual([{ text: 'hello', from: { origin: 'user' } }]);
  });

  it("a worker's task and a follow-up are its parent's, and the result the parent reads is the console's about that worker", async () => {
    const { rt, boss } = setup();
    expect(rt.console.spawn(boss, { owns: [], name: 'scout', task: 'look around' })).toMatch(/^Started scout/);
    await until(() => received(rt, boss).some((m) => m.text.startsWith('[result from scout]')));
    const scout = byName(rt, 'scout');
    const parent = { origin: 'parent', agentId: boss, name: 'boss' };
    expect(received(rt, scout)[0]).toMatchObject({ from: parent });
    expect(received(rt, scout)[0]!.text).toContain('look around');

    expect(rt.console.message(boss, { to: 'scout', text: 'one more thing' })).toBe('ok');
    await until(() => received(rt, boss).filter((m) => m.text.startsWith('[result from scout]')).length === 2);
    expect(received(rt, scout).map((m) => m.from)).toEqual([parent, parent]);
    for (const m of received(rt, boss).filter((x) => x.text.startsWith('[result from scout]'))) {
      expect(m.from).toEqual({ origin: 'console', agentId: scout, name: 'scout' });
    }
    // nothing in either chat claims to be the user's
    expect([...received(rt, scout), ...received(rt, boss)].some((m) => m.from?.origin === 'user')).toBe(false);
  });
});
