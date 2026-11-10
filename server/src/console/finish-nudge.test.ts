import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { detectChatQuestion } from './chat-question.js';
import { FINISH_NUDGE } from './nudges.js';

let clock = 1_000_000;
const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown>) {
  process.env.LOG_LEVEL = 'silent';
  clock = 1_000_000;
  const rt = makeRuntime({ now: () => clock });
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const count = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t === FINISH_NUDGE).length;
const DONE = 'Fixed it. All tests pass.';

describe('finishNudge', () => {
  it('off: a working turn delivers nothing', () => {
    const { rt, svc, boss } = setup({});
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(0);
  });

  it('on: the same turn delivers exactly one nudge, and a second turn right after none', async () => {
    const { rt, svc, boss } = setup({ finishNudge: true });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    await until(() => count(rt, boss) === 1);
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(1);
  });

  it('on: a final question, or a turn without a tool call, delivers nothing', () => {
    const { rt, svc, boss } = setup({ finishNudge: true });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, 'Should I continue?');
    svc.onAgentTurnEnd(boss, DONE); // no tool call in this turn
    expect(count(rt, boss)).toBe(0);
  });

  it('on: a message that asks the user for something mid-text (it becomes a question card once the agent is idle) delivers nothing', () => {
    const { rt, svc, boss } = setup({ finishNudge: true });
    const asks = "The cat page is done. I don't know your cat's name or details, so the text is placeholder. Send me the name and real facts and I'll put them in.";
    expect(detectChatQuestion(asks)).not.toBeNull();
    svc.onAgentToolCall(boss, 'Write', { file_path: 'cat.html' });
    svc.onAgentTurnEnd(boss, asks);
    expect(count(rt, boss)).toBe(0);
  });

  it('on: a turn in which the agent asked through `request` delivers nothing, even when the answer is already in', () => {
    const { rt, svc, boss } = setup({ finishNudge: true });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    expect(svc.request(boss, { title: 'Overwrite index.html?', kind: 'question', options: ['Yes', 'No'] })).toMatch(/^ok/);
    for (const item of rt.store.listInboxItems({ status: 'pending', agentId: boss })) rt.store.resolveInboxItem(item.id, 'accepted', null, new Date().toISOString(), 'No');
    svc.onAgentTurnEnd(boss, 'I asked you to choose. Nothing is written yet.');
    expect(count(rt, boss)).toBe(0);
  });

  it('on: an agent with a worker gets nothing from this rule', () => {
    const { rt, svc, boss } = setup({ finishNudge: true });
    svc.spawn(boss, { name: 'w', task: 'hang' });
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, DONE);
    expect(count(rt, boss)).toBe(0);
  });
});
