import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { ROSTER_IDLE_HINT, formatRoster, formatTeam, formatUsageFooter, type TeamEntry } from '../agent/subagent.js';
import { IDLE_TEAM_TEXT } from './nudges.js';
import { buildTestApp, makeRuntime, until, type TestRuntime } from '../../test/helpers.js';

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
  rt.manager.updateSettings({ maxConcurrentAgents: 12 });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}

const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!;
const isReported = (rt: TestRuntime, name: string) => byName(rt, name).reported === true;
const rawUserTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
/** The worker results the parent received (the idle-team nudge and other [console] lines are left out). */
const resultTexts = (rt: TestRuntime, id: string) => rawUserTexts(rt, id).filter((t) => t.startsWith('[result from'));
/** Waits until no agent is mid-turn (except the ones that were told to hang), so a test does not end with a process still writing. */
const settle = (rt: TestRuntime, ...hung: string[]) =>
  until(() => rt.manager.listAgents().every((a) => hung.includes(a.config.name) || (a.status.state !== 'working' && a.status.state !== 'starting')), 10_000);
const ROSTER_ONE_REPORTED = `\nteam: scout reported, idle <1m ${ROSTER_IDLE_HINT}`;

describe('the usage footer of a worker result', () => {
  it('is the last line of every [result from <name>] message: tokens, context and turns from the worker status', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'scout', task: 'hello' })).toMatch(/^Started scout/);
    await until(() => isReported(rt, 'scout') && resultTexts(rt, boss).length === 1);
    const scout = byName(rt, 'scout');
    const first = resultTexts(rt, boss)[0]!;
    const footer = formatUsageFooter('scout', { tokens: scout.status.tokensUsedTotal, context: scout.status.contextTokens, turns: 1 });
    expect(footer).toMatch(/^\(scout: [\d.]+k tokens, [\d.]+k context, 1 turn\)$/);
    expect(scout.status.tokensUsedTotal).toBeGreaterThan(0);
    // the roster line comes after the usage footer (docs/efficiency-plan.md, decision 4)
    expect(first).toBe(`[result from scout]\necho: hello\n${footer}${ROSTER_ONE_REPORTED}`);
    expect(first.split('\n').at(-2)).toBe(footer);

    // a follow-up is the second turn
    expect(svc.message(boss, { to: 'scout', text: 'more' })).toBe('ok');
    await until(() => resultTexts(rt, boss).length === 2);
    const again = byName(rt, 'scout');
    expect(resultTexts(rt, boss)[1]).toBe(
      `[result from scout]\necho: more\n${formatUsageFooter('scout', { tokens: again.status.tokensUsedTotal, context: again.status.contextTokens, turns: 2 })}${ROSTER_ONE_REPORTED}`,
    );
    expect(resultTexts(rt, boss)[1]).toMatch(/, 2 turns\)\nteam: /);
  });

  it('formats the figures in thousands with one decimal at most, singular for one turn', () => {
    expect(formatUsageFooter('readme', { tokens: 82_000, context: 23_400, turns: 1 })).toBe('(readme: 82k tokens, 23.4k context, 1 turn)');
    expect(formatUsageFooter('a', { tokens: 640, context: 0, turns: 3 })).toBe('(a: 0.6k tokens, 0k context, 3 turns)');
    expect(formatUsageFooter('b', { tokens: 227_049, context: 26_649, turns: 2 })).toBe('(b: 227k tokens, 26.6k context, 2 turns)');
  });

  it('a failure notice carries no footer', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'doomed', task: 'crash' });
    await until(() => rawUserTexts(rt, boss).some((t) => t.startsWith('[result from doomed] failed')));
    expect(rawUserTexts(rt, boss).join('\n')).not.toContain('k tokens');
  });
});

describe('formatTeam', () => {
  it('one line per worker: state, reports, tokens, and seconds only while it works', () => {
    expect(formatTeam([])).toBe('no workers');
    expect(
      formatTeam([
        { name: 'logic', state: 'working', reports: 0, tokens: 12_500, seconds: 41 },
        { name: 'markup', state: 'reported', reports: 1, tokens: 48_000, seconds: null },
        { name: 'check', state: 'reported', reports: 2, tokens: 227_049, seconds: null },
        { name: 'readme', state: 'retired', reports: 1, tokens: 82_000, seconds: null },
      ]),
    ).toBe(['logic: working, 0 reports, 12.5k tokens, 41s', 'markup: reported, 1 report, 48k tokens', 'check: reported, 2 reports, 227k tokens', 'readme: retired, 1 report, 82k tokens'].join('\n'));
  });
});

describe('the team tool (console service)', () => {
  it('lists the parent workers: working with seconds, reported, then retired when the parent finishes', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.team(boss)).toBe('no workers');
    svc.spawn(boss, { name: 'quick', task: 'hello' });
    svc.spawn(boss, { name: 'slowpoke', task: 'hang' }); // never ends its turn
    await until(() => isReported(rt, 'quick'));
    await until(() => byName(rt, 'slowpoke').status.state === 'working');
    const lines = svc.team(boss).split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^quick: reported, 1 report, [\d.]+k tokens$/);
    expect(lines[1]).toMatch(/^slowpoke: working, 0 reports, [\d.]+k tokens, \d+s$/);

    // it only lists the caller's own workers
    const other = rt.manager.createAgent({ name: 'other', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    expect(svc.team(other)).toBe('no workers');

    // a worker that finished its turn is retired by the parent's finish (the slow one must be gone first)
    rt.manager.stop(byName(rt, 'slowpoke').config.id);
    await until(() => byName(rt, 'slowpoke').status.state === 'stopped');
    svc.finish(boss, { outcome: 'Done' });
    await until(() => byName(rt, 'quick').finished != null);
    expect(svc.team(boss).split('\n')[0]).toMatch(/^quick: retired, 1 report, [\d.]+k tokens$/);
  });

  it('workers cannot call it, and the route needs the agent token', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'scout', task: 'hello' });
    await until(() => isReported(rt, 'scout'));
    const scout = byName(rt, 'scout').config.id;
    expect(svc.team(scout)).toBe('error: subagents have no console tools');

    const app = await buildTestApp(rt);
    apps.push(app);
    const ok = await app.inject({ method: 'POST', url: '/api/console/team', headers: { 'x-agent-id': boss, 'x-agent-token': svc.tokenFor(boss) }, payload: {} });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ text: expect.stringMatching(/^scout: reported, 1 report, /) });
    const bad = await app.inject({ method: 'POST', url: '/api/console/team', headers: { 'x-agent-id': boss, 'x-agent-token': 'wrong' }, payload: {} });
    expect(bad.statusCode).toBe(401);
  });
});

describe('formatRoster', () => {
  const e = (name: string, state: TeamEntry['state'], extra: Partial<TeamEntry> = {}): TeamEntry => ({ name, state, reports: 1, tokens: 1000, seconds: null, sinceReport: null, ...extra });

  it('one line: idle minutes since the last report, working minutes since the task was sent, retired and failed just the state', () => {
    expect(formatRoster([e('logic', 'reported', { sinceReport: 130 }), e('ui', 'working', { seconds: 185 }), e('readme', 'retired')])).toBe(
      'team: logic reported, idle 2m · ui working 3m · readme retired Idle workers: follow-up, retire, or leave.',
    );
    expect(formatRoster([e('a', 'working', { seconds: 20 }), e('b', 'failed')])).toBe('team: a working <1m · b failed');
    expect(formatRoster([e('a', 'reported')])).toBe('team: a reported Idle workers: follow-up, retire, or leave.'); // unknown idle time (after a restart)
  });

  it('adds the idle hint only when a worker is reported and idle, and nothing for an empty team', () => {
    expect(formatRoster([])).toBe('');
    expect(formatRoster([e('a', 'working', { seconds: 5 }), e('b', 'retired')])).not.toContain('Idle workers');
    expect(formatRoster([e('a', 'reported', { sinceReport: 5 })])).toContain(ROSTER_IDLE_HINT);
  });

  it('names at most six workers (live ones first), then (+N)', () => {
    const many = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((n, i) => e(n, i < 2 ? 'retired' : 'working', { seconds: 60 }));
    const line = formatRoster(many);
    expect(line).toBe('team: c working 1m · d working 1m · e working 1m · f working 1m · g working 1m · h working 1m (+2)');
    expect(line.split(' · ')).toHaveLength(6);
  });
});

describe('team actions: retire, revive, roster (docs/efficiency-plan.md decisions 2 to 4)', () => {
  const finishedOf = (rt: TestRuntime, name: string) => byName(rt, name).finished;
  const timelineText = (rt: TestRuntime, id: string, kind: string) => rt.manager.timeline(id, 100).filter((ev) => ev.kind === kind).map((ev) => ev.text);

  it('team { retire } shelves an idle worker with its last report and "Retired by boss", and replies with the roster and the listing', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'logic', task: 'hello' });
    await until(() => isReported(rt, 'logic'));
    const reply = await svc.team(boss, { retire: ['logic'] });
    const lines = reply.split('\n');
    expect(lines[0]).toBe('retired logic');
    expect(lines[1]).toBe('team: logic retired');
    expect(lines[2]).toMatch(/^logic: retired, 1 report, [\d.]+k tokens$/);
    expect(lines).toHaveLength(3);
    await settle(rt);
    const done = finishedOf(rt, 'logic')!;
    expect(done.report).toMatchObject({ outcome: 'echo: hello', source: 'agent', workedWith: [{ name: 'boss' }] });
    expect(timelineText(rt, byName(rt, 'logic').config.id, 'finished')).toEqual(['Retired by boss']);
  });

  it('refuses a worker that is mid-turn, an unknown name and an already retired one, in one short line each', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'busy', task: 'hang' });
    svc.spawn(boss, { name: 'done', task: 'hello' });
    await until(() => isReported(rt, 'done') && byName(rt, 'busy').status.state === 'working');
    expect(await svc.team(boss, { retire: ['busy'] })).toBe('error: busy is still working: wait for its report or send it a message');
    expect(finishedOf(rt, 'busy')).toBeNull();
    expect(await svc.team(boss, { retire: ['ghost'] })).toBe('error: no worker named ghost');
    expect(await svc.team(boss, { retire: ['done'] })).toMatch(/^retired done\n/);
    expect(await svc.team(boss, { retire: ['done'] })).toBe('done already retired');
    // a mix: the retired ones are listed, the problems follow
    const mixed = await svc.team(boss, { retire: ['ghost', 'busy'] });
    expect(mixed).toBe('error: no worker named ghost\nerror: busy is still working: wait for its report or send it a message');
    expect(await svc.team(boss, { retire: 'done' })).toBe('error: retire must be a list of worker names');
    // another agent's workers are not yours
    const other = rt.manager.createAgent({ name: 'other', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    expect(await svc.team(other, { retire: ['busy'] })).toBe('error: no worker named busy');
    await settle(rt, 'busy');
  });

  it('retires an errored or never-reported worker: failed: <reason> / no report', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'bad', task: 'fail' });
    await until(() => byName(rt, 'bad').status.state === 'error');
    expect(await svc.team(boss, { retire: ['bad'] })).toMatch(/^retired bad\n/);
    expect(finishedOf(rt, 'bad')!.report.outcome).toBe('failed: boom: simulated failure');
    await settle(rt);
  });

  it('with teamActions off the retire list is refused and nothing happens', async () => {
    const { rt, svc, boss } = setup();
    rt.manager.updateSettings({ teamActions: false });
    svc.spawn(boss, { name: 'logic', task: 'hello' });
    await until(() => isReported(rt, 'logic'));
    expect(await svc.team(boss, { retire: ['logic'] })).toBe('error: team actions are off in settings');
    expect(finishedOf(rt, 'logic')).toBeNull();
    expect(svc.team(boss)).toMatch(/^logic: reported/); // the plain listing still works
    await settle(rt);
  });

  it("a parent's message to its retired worker revives it, delivers the text, and the team shows it again; the same name later is unique", async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'logic', task: 'hello' });
    await until(() => isReported(rt, 'logic'));
    await svc.team(boss, { retire: ['logic'] });
    expect(svc.team(boss)).toMatch(/^logic: retired, 1 report/);

    expect(svc.message(boss, { to: 'logic', text: 'again' })).toBe('ok (revived logic)');
    const id = byName(rt, 'logic').config.id;
    expect(byName(rt, 'logic').finished).toBeNull();
    expect(svc.team(boss)).toMatch(/^logic: working, 1 report, [\d.]+k tokens, \d+s$/);
    await until(() => byName(rt, 'logic').reports === 2 && isReported(rt, 'logic'));
    expect(svc.team(boss)).toMatch(/^logic: reported, 2 reports/);
    expect(rt.manager.inspect(id).launch!.args).toContain('--resume');
    expect(timelineText(rt, id, 'revived')).toEqual(['Revived by boss']);
    expect(rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []))).toEqual(['hello', 'again']);

    expect(svc.spawn(boss, { name: 'logic', task: 'hello' })).toMatch(/^Started logic-2\./);
    await until(() => isReported(rt, 'logic-2'));
    await settle(rt);
  });

  it('with autoRevive off, or from anyone but the parent, a message to a finished worker is still refused', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'logic', task: 'hello' });
    await until(() => isReported(rt, 'logic'));
    await svc.team(boss, { retire: ['logic'] });
    const other = rt.manager.createAgent({ name: 'other', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    expect(svc.message(other, { to: 'logic', text: 'hi' })).toBe('error: logic has finished');
    rt.manager.updateSettings({ autoRevive: false });
    expect(svc.message(boss, { to: 'logic', text: 'again' })).toBe('error: logic has finished');
    expect(finishedOf(rt, 'logic')).not.toBeNull();
    rt.manager.updateSettings({ autoRevive: true });
    expect(svc.message(boss, { to: 'logic', text: 'again' })).toBe('ok (revived logic)');
    await until(() => byName(rt, 'logic').reports === 2);
    await settle(rt);
  });

  it('the roster line follows the spawn reply, every result and a finish refusal caused by running workers; rosterReminders off removes it', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'slow', task: 'hang' })).toBe('Started slow. Its result will arrive as a message "[result from slow]".\nteam: slow working <1m');
    expect(svc.spawn(boss, { name: 'quick', task: 'hello' })).toMatch(/\nteam: slow working <1m · quick working <1m$/);
    await until(() => isReported(rt, 'quick'));
    await until(() => resultTexts(rt, boss).length === 1);
    expect(resultTexts(rt, boss)[0]).toMatch(/\)\nteam: slow working <1m · quick reported, idle <1m Idle workers: follow-up, retire, or leave\.$/);
    expect(svc.finish(boss, { outcome: 'done' })).toMatch(
      /^error: you cannot finish yet: 1 subagent is still running \(slow\): end your turn and wait for its result\.\nteam: slow working <1m · quick reported, idle <1m Idle workers/,
    );

    rt.manager.updateSettings({ rosterReminders: false });
    expect(svc.finish(boss, { outcome: 'done' })).toBe('error: you cannot finish yet: 1 subagent is still running (slow): end your turn and wait for its result.');
    expect(svc.spawn(boss, { name: 'third', task: 'hello' })).toBe('Started third. Its result will arrive as a message "[result from third]".');
    await until(() => resultTexts(rt, boss).length === 2);
    expect(resultTexts(rt, boss)[1]).not.toContain('team:');
    await settle(rt, 'slow');
  });

  it('no roster for an agent without workers', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.team(boss)).toBe('no workers');
    expect(await svc.team(boss, { retire: ['x'] })).toBe('error: no worker named x');
    expect(svc.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => byName(rt, 'boss').finished != null);
  });
});

describe('the idle-team nudge', () => {
  const MIN = 60_000;
  const consoleLines = (rt: TestRuntime, id: string) => rawUserTexts(rt, id).filter((t) => t === IDLE_TEAM_TEXT);

  function clocked(rosterReminders = true) {
    process.env.LOG_LEVEL = 'silent';
    let t = Date.now();
    const rt = makeRuntime({ now: () => t });
    runtimes.push(rt);
    rt.manager.updateSettings({ maxConcurrentAgents: 12, rosterReminders });
    const boss = rt.manager.createAgent({ name: 'boss', role: 'worker', model: 'claude-haiku-5-5' }).config.id;
    return { rt, svc: rt.console, boss, advance: (ms: number) => (t += ms) };
  }

  it('fires once when the parent ends its turn with every worker reported, again only after 10 minutes', async () => {
    const { rt, svc, boss, advance } = clocked();
    svc.spawn(boss, { name: 'a', task: 'hello' });
    await until(() => consoleLines(rt, boss).length === 1);
    await until(() => byName(rt, 'boss').status.state === 'waiting');
    // the nudge itself made the parent take another turn; that turn's end does not repeat it
    await new Promise((r) => setTimeout(r, 300));
    expect(consoleLines(rt, boss)).toHaveLength(1);

    advance(10 * MIN);
    rt.manager.sendMessage(boss, 'anything new?');
    await until(() => consoleLines(rt, boss).length === 2);
    await settle(rt);
  });

  it('waits while a worker is working or a board item is open, and is off with rosterReminders off', async () => {
    const a = clocked();
    a.svc.spawn(a.boss, { name: 'slow', task: 'hang' });
    a.svc.spawn(a.boss, { name: 'quick', task: 'hello' });
    await until(() => isReported(a.rt, 'quick') && resultTexts(a.rt, a.boss).length === 1);
    await until(() => byName(a.rt, 'boss').status.state === 'waiting');
    await new Promise((r) => setTimeout(r, 300));
    expect(consoleLines(a.rt, a.boss)).toEqual([]);

    const b = clocked();
    b.svc.board(b.boss, { add: ['write the thing'] });
    b.svc.spawn(b.boss, { name: 'a', task: 'hello' });
    await until(() => resultTexts(b.rt, b.boss).length === 1);
    await until(() => byName(b.rt, 'boss').status.state === 'waiting');
    await new Promise((r) => setTimeout(r, 300));
    expect(consoleLines(b.rt, b.boss)).toEqual([]);

    const c = clocked(false);
    c.svc.spawn(c.boss, { name: 'a', task: 'hello' });
    await until(() => resultTexts(c.rt, c.boss).length === 1);
    await until(() => byName(c.rt, 'boss').status.state === 'waiting');
    await new Promise((r) => setTimeout(r, 300));
    expect(consoleLines(c.rt, c.boss)).toEqual([]);
    await settle(a.rt, 'slow');
    await settle(b.rt);
    await settle(c.rt);
  });
});

describe('the team settings', () => {
  it('default on, are saved through PATCH /api/settings and refuse a non-boolean', async () => {
    const { rt } = setup();
    const app = await buildTestApp(rt);
    apps.push(app);
    expect(rt.manager.getSettings()).toMatchObject({ teamActions: true, autoRevive: true, rosterReminders: true });
    const res = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { teamActions: false, rosterReminders: false } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ teamActions: false, autoRevive: true, rosterReminders: false });
    expect(rt.manager.getSettings()).toMatchObject({ teamActions: false, autoRevive: true, rosterReminders: false });
    const back = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { teamActions: true } });
    expect(back.json()).toMatchObject({ teamActions: true });
    const bad = await app.inject({ method: 'PATCH', url: '/api/settings', payload: { autoRevive: 'no' } });
    expect(bad.statusCode).toBe(400);
  });

  it('the team route passes the retire list through (agent token)', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { name: 'logic', task: 'hello' });
    await until(() => isReported(rt, 'logic'));
    const app = await buildTestApp(rt);
    apps.push(app);
    const res = await app.inject({ method: 'POST', url: '/api/console/team', headers: { 'x-agent-id': boss, 'x-agent-token': svc.tokenFor(boss) }, payload: { retire: ['logic'] } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ text: expect.stringMatching(/^retired logic\nteam: logic retired\nlogic: retired, 1 report/) });
    await settle(rt);
  });
});
