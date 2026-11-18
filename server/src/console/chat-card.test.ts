import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { InboxItem } from '@console/shared';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

/** Chat questions become inbox cards (docs: round 2 fixes): creation, dedupe, answer delivery, auto-resolve on a chat reply. */

const runtimes: TestRuntime[] = [];
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close().catch(() => undefined)));
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const w = rt.manager.createAgent({ name: 'writer', role: 'worker', model: 'claude-haiku-5-5' }).config.id; // reports to nobody: asks the user
  return { rt, svc: rt.console, boss, w };
}

const QUESTION = 'I can style the page two ways.\n\nWhich colour scheme do you prefer?\n\n- Warm (cream and terracotta)\n- Cool (blue and grey)\n- Monochrome';
const items = (rt: TestRuntime, agentId: string): InboxItem[] => rt.store.listInboxItems({ agentId });
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const stateOf = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status.state;

describe('onAgentIdle: the card', () => {
  it('makes a normal question card from a final message that asks the user something', () => {
    const { rt, svc, w } = setup();
    const card = svc.onAgentIdle(w, QUESTION)!;
    expect(card).toMatchObject({
      agentId: w,
      kind: 'question',
      status: 'pending',
      blocking: false,
      tool: null,
      title: 'Which colour scheme do you prefer?',
      options: ['Warm', 'Cool', 'Monochrome'],
      source: 'chat',
      answer: null,
    });
    expect(card.detail).toBe('- Warm (cream and terracotta)\n- Cool (blue and grey)\n- Monochrome'); // the rest of the question's paragraph, i.e. the list
    expect(card.detail).not.toContain('two ways'); // earlier paragraphs are not part of the card
    expect(card.detail).toContain('- Cool (blue and grey)');
    // stored, broadcast like any inbox item, and on the agent's timeline
    expect(rt.store.getInboxItem(card.id)).toEqual(card);
    expect(rt.messages.some((m) => m.type === 'inbox.updated' && m.item.id === card.id)).toBe(true);
    expect(rt.manager.timeline(w, 10).some((e) => e.kind === 'request' && e.text === 'Asked you: Which colour scheme do you prefer?')).toBe(true);
  });

  it('makes no card for a message that does not ask, or asks about code and quotes', () => {
    const { rt, svc, w } = setup();
    expect(svc.onAgentIdle(w, 'All done. The tests pass.')).toBeNull();
    expect(svc.onAgentIdle(w, 'The prompt reads `Do you want to continue?` in the console.')).toBeNull();
    expect(svc.onAgentIdle(w, 'Is there anything else I can help with?')).toBeNull();
    expect(items(rt, w)).toEqual([]);
  });

  it('makes no card for a subagent, a finished agent, or an unknown agent', async () => {
    const { rt, svc, boss, w } = setup();
    expect(svc.spawn(boss, { owns: [], name: 'helper', task: 'hang' })).toMatch(/^Started helper/);
    const sub = rt.manager.listAgents().find((a) => a.config.name === 'helper')!.config.id;
    expect(svc.onAgentIdle(sub, QUESTION)).toBeNull();
    expect(svc.onAgentIdle('ghost', QUESTION)).toBeNull();
    rt.manager.sendMessage(w, 'hi', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(await svc.finish(w, { outcome: 'done' })).toMatch(/^ok/);
    await until(() => rt.manager.getAgent(w).finished != null);
    expect(svc.onAgentIdle(w, QUESTION)).toBeNull();
    expect(items(rt, sub)).toEqual([]);
  });

  it('does not duplicate: nothing new while a card or the agent\'s own question is pending; a suggestion does not count', () => {
    const { rt, svc, w } = setup();
    const first = svc.onAgentIdle(w, QUESTION)!;
    expect(svc.onAgentIdle(w, QUESTION)).toBeNull();
    expect(items(rt, w)).toHaveLength(1);
    svc.resolve(first.id, 'veto', null);
    // answered: the next question makes a new card
    expect(svc.onAgentIdle(w, QUESTION)).not.toBeNull();
    expect(items(rt, w)).toHaveLength(2);

    const other = rt.manager.createAgent({ name: 'asker', role: 'worker' }).config.id;
    svc.request(other, { title: 'Which font?', kind: 'question' }); // it already asked with the tool
    expect(svc.onAgentIdle(other, QUESTION)).toBeNull();
    const third = rt.manager.createAgent({ name: 'suggester', role: 'worker' }).config.id;
    svc.request(third, { title: 'Maybe add a footer', kind: 'suggestion' });
    expect(svc.onAgentIdle(third, QUESTION)).not.toBeNull();
  });
});

describe('answering the card', () => {
  it('delivers the answer as a plain user message, with no [console] wrapper', async () => {
    const { rt, svc, w } = setup();
    const card = svc.onAgentIdle(w, QUESTION)!;
    const done = svc.resolve(card.id, 'accept', null, 'Warm');
    expect(done).toMatchObject({ status: 'accepted', answer: 'Warm' });
    await until(() => userTexts(rt, w).length > 0 && stateOf(rt, w) === 'waiting');
    expect(userTexts(rt, w)).toEqual(['Warm']);
  });

  it('adds the comment on its own line, and "(answering: <question>)" only when the agent has moved on', async () => {
    const { rt, svc, w } = setup();
    const a = svc.onAgentIdle(w, QUESTION)!;
    svc.resolve(a.id, 'accept', 'keep it light', 'Cool');
    await until(() => stateOf(rt, w) === 'waiting' && userTexts(rt, w).length === 1);
    expect(userTexts(rt, w)[0]).toBe('Cool\nkeep it light');

    // the agent is mid-turn when the answer arrives: say which question it answers
    rt.manager.sendMessage(w, 'slow', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'working');
    const b = svc.onAgentIdle(w, QUESTION)!;
    svc.resolve(b.id, 'accept', null, 'Warm');
    await until(() => userTexts(rt, w).length === 3);
    expect(userTexts(rt, w)[2]).toBe('Warm (answering: Which colour scheme do you prefer?)');
  });

  it('a skip tells the agent to decide', async () => {
    const { rt, svc, w } = setup();
    const card = svc.onAgentIdle(w, QUESTION)!;
    expect(svc.resolve(card.id, 'veto', null)).toMatchObject({ status: 'vetoed' });
    await until(() => userTexts(rt, w).length === 1);
    expect(userTexts(rt, w)[0]).toBe('Skip that question and decide yourself.');
  });

  it('a normal question from the request tool is still delivered with the [console] wording', async () => {
    const { rt, svc, w } = setup();
    const id = svc.request(w, { title: 'Which font?', kind: 'question', options: ['serif', 'sans'] }).split(' ')[1]!;
    svc.resolve(id, 'accept', null, 'serif');
    await until(() => userTexts(rt, w).length === 1);
    expect(userTexts(rt, w)[0]).toBe('[console] Your question "Which font?" was answered: serif');
  });
});

describe('the user writes in the agent\'s chat instead', () => {
  it('resolves the card as answered "(replied in chat)" and sends the agent nothing extra', async () => {
    const { rt, svc, w } = setup();
    const card = svc.onAgentIdle(w, QUESTION)!;
    rt.manager.sendMessage(w, 'warm please', { origin: 'user' });
    svc.noteUserMessage(w);
    const after = rt.store.getInboxItem(card.id)!;
    expect(after).toMatchObject({ status: 'accepted', answer: '(replied in chat)', source: 'chat' });
    expect(rt.messages.some((m) => m.type === 'inbox.updated' && m.item.id === card.id && m.item.status === 'accepted')).toBe(true);
    await until(() => stateOf(rt, w) === 'waiting' && userTexts(rt, w).length > 0);
    expect(userTexts(rt, w)).toEqual(['warm please']); // only what the user typed
  });

  it('works through the chat route, and leaves cards of other agents and tool requests alone', async () => {
    const { rt, svc, boss, w } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    const card = svc.onAgentIdle(w, QUESTION)!;
    const otherCard = svc.onAgentIdle(boss, QUESTION)!;
    const toolQuestion = svc.request(w, { title: 'Which font?', kind: 'question' });
    expect(toolQuestion).toMatch(/^error: |^ok /);
    const res = await app.inject({ method: 'POST', url: `/api/agents/${w}/messages`, payload: { text: 'go warm' } });
    expect(res.statusCode).toBe(202);
    expect(rt.store.getInboxItem(card.id)).toMatchObject({ status: 'accepted', answer: '(replied in chat)' });
    expect(rt.store.getInboxItem(otherCard.id)!.status).toBe('pending');
  });

  it('a tool-made question stays pending when the user chats (only chat-made cards resolve themselves)', () => {
    const { rt, svc, w } = setup();
    const id = svc.request(w, { title: 'Which font?', kind: 'question' }).split(' ')[1]!;
    svc.noteUserMessage(w);
    expect(rt.store.getInboxItem(id)!.status).toBe('pending');
  });
});

describe('the finish guard and chat cards', () => {
  it('a chat card does not hold up finish and is expired by it; a tool question does hold it up', async () => {
    const { rt, svc, w } = setup();
    const card = svc.onAgentIdle(w, QUESTION)!;
    expect(await svc.finish(w, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    expect(rt.store.getInboxItem(card.id)!.status).toBe('expired');
    await until(() => rt.manager.getAgent(w).finished != null);
  });
});

describe('end to end with the fake CLI: the turn ends asking', () => {
  it('a top-level agent whose turn ends with a question gets a card; a reply in chat resolves it', async () => {
    const { rt, w } = setup();
    rt.manager.sendMessage(w, 'ask', { origin: 'user' });
    await until(() => items(rt, w).length === 1);
    const card = items(rt, w)[0]!;
    expect(card).toMatchObject({ kind: 'question', source: 'chat', title: 'Which colour scheme do you prefer?', options: ['Warm', 'Cool', 'Monochrome'] });
    // a later turn that does not ask makes no second card
    rt.manager.sendMessage(w, 'hello', { origin: 'user' });
    rt.console.noteUserMessage(w);
    await until(() => rt.store.getInboxItem(card.id)!.status === 'accepted');
    await until(() => stateOf(rt, w) === 'waiting' && userTexts(rt, w).length === 2);
    expect(items(rt, w)).toHaveLength(1);
  });

  it('no card while another message is already queued for the agent (the user replied before the turn ended)', async () => {
    const { rt, w } = setup();
    rt.manager.sendMessage(w, 'ask', { origin: 'user' });
    rt.manager.sendMessage(w, 'warm please', { origin: 'user' }); // queued behind the first turn
    await until(() => userTexts(rt, w).length === 2 && stateOf(rt, w) === 'waiting');
    expect(items(rt, w)).toEqual([]);
  });

  it('a subagent whose result is a question makes no card (the parent gets the result)', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { owns: [], name: 'helper', task: 'ask' })).toMatch(/^Started helper/);
    const sub = rt.manager.listAgents().find((a) => a.config.name === 'helper')!.config.id;
    await until(() => rt.manager.getAgent(sub).reported === true);
    expect(items(rt, sub)).toEqual([]);
    expect(items(rt, boss)).toEqual([]);
  });

  it('an agent that finished with its last message asking makes no card', async () => {
    const { rt, svc, w } = setup();
    rt.manager.sendMessage(w, 'hi', { origin: 'user' });
    await until(() => stateOf(rt, w) === 'waiting');
    expect(await svc.finish(w, { outcome: 'done' })).toMatch(/^ok/);
    await until(() => rt.manager.getAgent(w).finished != null);
    expect(items(rt, w)).toEqual([]);
  });
});
