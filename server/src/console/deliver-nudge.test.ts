import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { detectChatQuestion } from './chat-question.js';
import { DELIVER_NUDGE } from './nudges.js';

let clock = 1_000_000;
const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  clock = 1_000_000;
  const rt = makeRuntime({ now: () => clock });
  runtimes.push(rt);
  rt.manager.updateSettings({ maxConcurrentAgents: 12 });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  owe(rt, boss);
  return { rt, svc: rt.console, boss };
}

/** A delivery is owed: the agent messaged a worker since its last report (the unit tests below drive the turn hooks by hand). */
function owe(rt: TestRuntime, id: string): void {
  rt.store.insertTimelineEvent({ id: `owe-${id}`, agentId: id, at: new Date(clock).toISOString(), kind: 'message_sent', text: 'Messaged someone' });
}
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const count = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t === DELIVER_NUDGE).length;
const DONE = 'Fixed it. All tests pass.';

describe('the deliver nudge', () => {
  it('the same turn delivers exactly one nudge, and a second turn right after none', async () => {
    const { rt, svc, boss } = setup();
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    await until(() => count(rt, boss) === 1);
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(1);
  });

  it('a final question, or a turn without a tool call, delivers nothing', () => {
    const { rt, svc, boss } = setup();
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, 'Should I continue?');
    svc.onAgentTurnEnd(boss, DONE); // no tool call in this turn
    expect(count(rt, boss)).toBe(0);
  });

  it('a message that asks the user for something mid-text (it becomes a question card once the agent is idle) delivers nothing', () => {
    const { rt, svc, boss } = setup();
    const asks = "The cat page is done. I don't know your cat's name or details, so the text is placeholder. Send me the name and real facts and I'll put them in.";
    expect(detectChatQuestion(asks)).not.toBeNull();
    svc.onAgentToolCall(boss, 'Write', { file_path: 'cat.html' });
    svc.onAgentTurnEnd(boss, asks);
    expect(count(rt, boss)).toBe(0);
  });

  it('a turn in which the agent asked through `request` delivers nothing, even when the answer is already in', () => {
    const { rt, svc, boss } = setup();
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    expect(svc.request(boss, { title: 'Overwrite index.html?', kind: 'question', options: ['Yes', 'No'] })).toMatch(/^ok/);
    for (const item of rt.store.listInboxItems({ status: 'pending', agentId: boss })) rt.store.resolveInboxItem(item.id, 'accepted', null, new Date().toISOString(), 'No');
    svc.onAgentTurnEnd(boss, 'I asked you to choose. Nothing is written yet.');
    expect(count(rt, boss)).toBe(0);
  });

  it('a turn that started a background command delivers nothing (it waits for the command); the next turn is judged on its own', async () => {
    const { rt, svc, boss } = setup();
    svc.onAgentToolCall(boss, 'Bash', { command: 'npm run dev', run_in_background: true });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(0);
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls', run_in_background: false });
    svc.onAgentTurnEnd(boss, DONE);
    await until(() => count(rt, boss) === 1);
  });

  it('the real path: a top-level agent whose turn ran a Bash call in the background gets no nudge (fake CLI)', async () => {
    const { rt } = setup();
    const solo = rt.manager.createAgent({ name: 'solo', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    owe(rt, solo);
    rt.manager.sendMessage(solo, 'bgbash', { origin: 'user' });
    await until(() => rt.manager.getAgent(solo).status.state === 'waiting' && rt.manager.transcript(solo, 0, 100).items.some((i) => i.kind === 'turn_end'));
    await new Promise((r) => setTimeout(r, 150));
    expect(count(rt, solo)).toBe(0);
    rt.manager.sendMessage(solo, 'bash', { origin: 'user' }); // a plain tool call while a delivery is owed: the nudge comes
    await until(() => count(rt, solo) === 1);
  });

  it('R8: only when a delivery is owed: a Bash-only turn gets none, a Write turn gets one, and after the delivery a plain turn gets none (fake CLI)', async () => {
    const { rt, svc } = setup();
    const solo = rt.manager.createAgent({ name: 'solo', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    const turns = () => rt.manager.transcript(solo, 0, 1000).items.filter((i) => i.kind === 'turn_end').length;
    const settled = (n: number) => turns() >= n && rt.manager.getAgent(solo).status.state === 'waiting' && rt.manager.queuedFor(solo) === 0;
    rt.manager.sendMessage(solo, 'bash', { origin: 'user' }); // ran a command, changed nothing
    await until(() => settled(1));
    await new Promise((r) => setTimeout(r, 150));
    expect(rt.manager.deliveryOwed(solo)).toBe(false);
    expect(count(rt, solo)).toBe(0);
    rt.manager.sendMessage(solo, 'write nudge-page.html', { origin: 'user' }); // wrote a file and ended without deliver
    await until(() => count(rt, solo) === 1);
    expect(rt.manager.deliveryOwed(solo)).toBe(true);
    await until(() => settled(3)); // the nudge turn is over
    expect(await svc.deliver(solo, { outcome: 'Wrote the page.' })).toBe('ok: delivered. Reply with one short closing line.');
    expect(rt.manager.deliveryOwed(solo)).toBe(false);
    clock += 11 * 60_000; // past the nudge's 10 minutes: only the owed rule keeps it quiet
    rt.manager.sendMessage(solo, 'bash', { origin: 'user' });
    await until(() => settled(4));
    await new Promise((r) => setTimeout(r, 150));
    expect(count(rt, solo)).toBe(1);
  });

  it('an agent with a worker gets nothing from this rule', () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'w', task: 'hang' });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(0);
  });
});
