import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { CLAIM_NUDGE, STALL_NUDGE } from './nudges.js';

const MIN = 60_000;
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
const count = (rt: TestRuntime, id: string, text: string) => userTexts(rt, id).filter((t) => t === text).length;
/** Lets the fake CLI answer whatever was just sent (a nudge starts a turn that the guards also see). */
const settle = (rt: TestRuntime, id: string, text: string) => until(() => count(rt, id, text) >= 1);

describe('stallRule', () => {
  it('two turns that changed nothing earn one nudge, then the 10-minute limit holds', async () => {
    const { rt, svc, boss } = setup({ stallRule: true });
    svc.onAgentTurnEnd(boss, 'thinking');
    expect(count(rt, boss, STALL_NUDGE)).toBe(0); // one quiet turn is not a stall
    svc.onAgentTurnEnd(boss, 'still thinking');
    await settle(rt, boss, STALL_NUDGE);
    // The ring starts over after a nudge; two more quiet turns inside the window send nothing.
    svc.onAgentTurnEnd(boss, 'a');
    svc.onAgentTurnEnd(boss, 'b');
    expect(count(rt, boss, STALL_NUDGE)).toBe(1);
    clock += 11 * MIN;
    svc.onAgentTurnEnd(boss, 'c');
    svc.onAgentTurnEnd(boss, 'd');
    await until(() => count(rt, boss, STALL_NUDGE) === 2);
  });

  it('is off by default: no nudge however quiet the turns are', () => {
    const { rt, svc, boss } = setup({});
    for (let i = 0; i < 5; i++) svc.onAgentTurnEnd(boss, 'nothing');
    expect(count(rt, boss, STALL_NUDGE)).toBe(0);
  });

  it('a board change, a written file, a worker change or a user message in a turn is progress', () => {
    const { rt, svc, boss } = setup({ stallRule: true });
    svc.onAgentTurnEnd(boss, 'quiet');
    svc.board(boss, { add: ['Plan'] });
    svc.onAgentTurnEnd(boss, 'board'); // ring: quiet, board
    svc.onAgentToolCall(boss, 'Write', { file_path: 'a.js' });
    svc.onAgentTurnEnd(boss, 'file'); // ring: board, file
    svc.onAgentToolCall(boss, 'Read', { file_path: 'a.js' }); // a read is not a change
    svc.noteUserMessage(boss);
    svc.onAgentTurnEnd(boss, 'user'); // ring: file, user
    svc.onAgentToolCall(boss, 'Bash', { command: 'ls' });
    svc.onAgentTurnEnd(boss, 'quiet'); // ring: user, quiet
    expect(count(rt, boss, STALL_NUDGE)).toBe(0);
  });

  it('a spawn and a worker report count as worker changes', async () => {
    const { rt, svc, boss } = setup({ stallRule: true });
    svc.onAgentTurnEnd(boss, 'quiet');
    svc.spawn(boss, { name: 'w', task: 'start' });
    await until(() => userTexts(rt, boss).some((t) => t.startsWith('[result from w]'))); // the report is a change too
    svc.onAgentTurnEnd(boss, 'handled the report'); // ring: quiet, (spawn + report)
    svc.onAgentTurnEnd(boss, 'quiet'); // ring: (spawn + report), quiet
    expect(count(rt, boss, STALL_NUDGE)).toBe(0);
  });
});

describe('claimGuard', () => {
  it('a done claim while a worker is working earns one nudge naming the worker', async () => {
    const { rt, svc, boss } = setup({ claimGuard: true });
    svc.spawn(boss, { name: 'ui', task: 'hang' });
    svc.onAgentTurnEnd(boss, 'The login page is done and works.');
    await settle(rt, boss, CLAIM_NUDGE('ui'));
    svc.onAgentTurnEnd(boss, 'Everything is finished.');
    expect(count(rt, boss, CLAIM_NUDGE('ui'))).toBe(1); // rate limited
    clock += 11 * MIN;
    svc.onAgentTurnEnd(boss, 'Everything is finished.');
    await until(() => count(rt, boss, CLAIM_NUDGE('ui')) === 2);
  });

  it('no nudge for a negated or conditional claim, a question, no working worker, or the setting off', async () => {
    const { rt, svc, boss } = setup({ claimGuard: true });
    svc.onAgentTurnEnd(boss, 'The page is done.'); // nobody is working
    svc.spawn(boss, { name: 'ui', task: 'hang' });
    svc.onAgentTurnEnd(boss, 'The page is not done yet.');
    svc.onAgentTurnEnd(boss, 'I will tell you when it is done.');
    svc.onAgentTurnEnd(boss, 'Is it done?');
    expect(userTexts(rt, boss).filter((t) => t.startsWith('[console]'))).toEqual([]);
    const off = setup({});
    off.svc.spawn(off.boss, { name: 'ui', task: 'hang' });
    off.svc.onAgentTurnEnd(off.boss, 'The page is done.');
    expect(userTexts(off.rt, off.boss).filter((t) => t.startsWith('[console]'))).toEqual([]);
  });

  it('a stall and a claim keep separate rate limits', async () => {
    const { rt, svc, boss } = setup({ claimGuard: true, stallRule: true });
    svc.spawn(boss, { name: 'ui', task: 'hang' });
    svc.onAgentTurnEnd(boss, 'The page is done.');
    await settle(rt, boss, CLAIM_NUDGE('ui'));
    svc.onAgentTurnEnd(boss, 'The page is done.');
    await settle(rt, boss, STALL_NUDGE);
    expect(count(rt, boss, CLAIM_NUDGE('ui'))).toBe(1);
  });
});

describe('through the manager (the fake CLI echoes what it is told)', () => {
  it('an orchestrator turn that says it is done while a worker works is nudged', async () => {
    const { rt, svc, boss } = setup({ claimGuard: true });
    svc.spawn(boss, { name: 'ui', task: 'hang' });
    rt.manager.sendMessage(boss, 'the whole app is done');
    await settle(rt, boss, CLAIM_NUDGE('ui'));
  });

  it('with the setting off the same turn gets no nudge', async () => {
    const { rt, svc, boss } = setup({});
    svc.spawn(boss, { name: 'ui', task: 'hang' });
    rt.manager.sendMessage(boss, 'the whole app is done');
    await until(() => rt.manager.transcript(boss, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text.includes('the whole app is done')));
    expect(userTexts(rt, boss).filter((t) => t.startsWith('[console]'))).toEqual([]);
  });
});
