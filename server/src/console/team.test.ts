import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { formatTeam, formatUsageFooter } from '../agent/subagent.js';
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

describe('the usage footer of a worker result', () => {
  it('is the last line of every [result from <name>] message: tokens, context and turns from the worker status', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'scout', task: 'hello' })).toMatch(/^Started scout/);
    await until(() => isReported(rt, 'scout') && rawUserTexts(rt, boss).length === 1);
    const scout = byName(rt, 'scout');
    const first = rawUserTexts(rt, boss)[0]!;
    const footer = formatUsageFooter('scout', { tokens: scout.status.tokensUsedTotal, context: scout.status.contextTokens, turns: 1 });
    expect(footer).toMatch(/^\(scout: [\d.]+k tokens, [\d.]+k context, 1 turn\)$/);
    expect(scout.status.tokensUsedTotal).toBeGreaterThan(0);
    expect(first).toBe(`[result from scout]\necho: hello\n${footer}`);
    expect(first.split('\n').at(-1)).toBe(footer);

    // a follow-up is the second turn
    expect(svc.message(boss, { to: 'scout', text: 'more' })).toBe('ok');
    await until(() => rawUserTexts(rt, boss).length === 2);
    const again = byName(rt, 'scout');
    expect(rawUserTexts(rt, boss)[1]).toBe(
      `[result from scout]\necho: more\n${formatUsageFooter('scout', { tokens: again.status.tokensUsedTotal, context: again.status.contextTokens, turns: 2 })}`,
    );
    expect(rawUserTexts(rt, boss)[1]).toMatch(/, 2 turns\)$/);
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
