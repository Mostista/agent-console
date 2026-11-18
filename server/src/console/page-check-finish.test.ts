import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import type { PageCheckResult } from './page-check.js';
import { pageRefusal } from './service.js';

// Guarantee 13: when an agent calls `finish`, the console opens every page the team changed in a headless browser. A page with errors
// refuses the finish once, with the errors; whatever the second `finish` finds is shown on the finish card. The report lists the files
// the team changed since the agent last finished.

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

const TWO_ERRORS: PageCheckResult = { ok: false, mode: 'playwright', errors: ['ReferenceError: game is not defined', 'TypeError: x is null'], found: 2 };
const FINE: PageCheckResult = { ok: true, mode: 'playwright', errors: [], found: 0 };

/** A runtime whose page check answers `result` and records the files it was asked to open. */
function team(result: (file: string) => PageCheckResult = () => FINE) {
  process.env.LOG_LEVEL = 'silent';
  const calls: string[] = [];
  const rt = makeRuntime({
    checkPage: async (file) => {
      calls.push(file);
      return structuredClone(result(file));
    },
  });
  runtimes.push(rt);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  const workspace = rt.manager.getSettings().workspaceDir;
  return { rt, boss, calls, workspace };
}

const status = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).status;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const results = (rt: TestRuntime, id: string) => userTexts(rt, id).filter((t) => t.startsWith('[result from'));
const byName = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const settled = (rt: TestRuntime, id: string) => ['waiting', 'idle'].includes(status(rt, id).state) && rt.manager.queuedFor(id) === 0;
const finished = (rt: TestRuntime, id: string) => rt.manager.getAgent(id).finished;
const replied = (rt: TestRuntime, id: string, text: string) => rt.manager.transcript(id, 0, 1000).items.some((i) => i.kind === 'assistant_text' && i.text === `echo: ${text}`);

/** The agent writes the files itself (the fake CLI's "write" turn) and its turn is over. */
async function write(rt: TestRuntime, id: string, names: string): Promise<void> {
  rt.manager.sendMessage(id, `write ${names}`, { origin: 'user' });
  await until(() => replied(rt, id, `write ${names}`) && settled(rt, id));
}

describe('D: the console opens the changed pages at finish', () => {
  it('D1: a page with errors refuses the first finish with the errors; the second is accepted and the report shows them', async () => {
    const { rt, boss, calls, workspace } = team(() => TWO_ERRORS);
    expect(rt.console.spawn(boss, { owns: ['index.html'], name: 'w', task: 'write index.html' })).toMatch(/^Started w\./);
    await until(() => rt.manager.getAgent(byName(rt, 'w')).reported === true && results(rt, boss).length === 1 && settled(rt, boss));
    const page = path.join(workspace, 'index.html');

    const first = await rt.console.finish(boss, { outcome: 'Built the page' });
    expect(first).toBe(
      [
        'error: you cannot finish yet: the console opened index.html itself and found 2 errors:',
        '- ReferenceError: game is not defined',
        '- TypeError: x is null',
        'Get this fixed and call finish again. A second finish goes through and shows the user these errors on your report.',
      ].join('\n'),
    );
    expect(calls).toEqual([page]);
    await new Promise((r) => setTimeout(r, 100));
    expect(finished(rt, boss)).toBeNull();
    expect(rt.manager.timeline(boss, 50).some((e) => e.kind === 'error' && e.text === 'Page check: index.html has 2 errors; finish refused once')).toBe(true);

    expect(await rt.console.finish(boss, { outcome: 'Built the page' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    const report = finished(rt, boss)!.report;
    expect(report.checks).toEqual([{ path: page, label: 'index.html', ok: false, mode: 'playwright', errors: TWO_ERRORS.errors, found: 2 }]);
    expect(report.files).toEqual([{ path: page, label: 'index.html', created: true, added: 3, removed: 0, by: ['w'] }]);
    expect(report.filesTotal).toBe(1);
    expect(report).not.toHaveProperty('pagesNotChecked');
  });

  it('D2: a fine page: the first finish is accepted and the check is on the report', async () => {
    const { rt, boss, calls, workspace } = team();
    await write(rt, boss, 'index.html');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    const page = path.join(workspace, 'index.html');
    expect(calls).toEqual([page]);
    expect(finished(rt, boss)!.report.checks).toEqual([{ path: page, label: 'index.html', ok: true, mode: 'playwright', errors: [], found: 0 }]);
  });

  it('D3: no page changed: nothing is opened and the report has no checks', async () => {
    const { rt, boss, calls } = team();
    await write(rt, boss, 'app.js');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    expect(calls).toEqual([]);
    const report = finished(rt, boss)!.report;
    expect(report).not.toHaveProperty('checks');
    expect(report.files!.map((f) => f.label)).toEqual(['app.js']);
  });

  it('D4: a page that could not be checked (mode none) never refuses; it is on the report as it came', async () => {
    const none: PageCheckResult = { ok: false, mode: 'none', errors: ['the check printed no result'], found: 1 };
    const { rt, boss } = team(() => none);
    await write(rt, boss, 'index.html');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    expect(finished(rt, boss)!.report.checks).toMatchObject([{ label: 'index.html', ...none }]);
  });

  it('D5: a finish refused for another reason (a worker still owes its result) opens no page', async () => {
    const { rt, boss, calls } = team(() => TWO_ERRORS);
    await write(rt, boss, 'index.html');
    rt.console.spawn(boss, { owns: [], name: 'slowpoke', task: 'hang' });
    await until(() => status(rt, byName(rt, 'slowpoke')).state === 'working');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^waiting: 1 worker still running \(slowpoke\)/);
    expect(await rt.console.finish(boss, {})).toBe('error: outcome is required');
    expect(calls).toEqual([]);
    expect(finished(rt, boss)).toBeNull();
  });

  it('D6: report.files lists only what changed since the previous finish', async () => {
    const { rt, boss } = team();
    await write(rt, boss, 'a.js');
    expect(await rt.console.finish(boss, { outcome: 'first' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    expect(finished(rt, boss)!.report).toMatchObject({ files: [{ label: 'a.js' }], filesTotal: 1 });

    rt.manager.revive(boss);
    await write(rt, boss, 'b.js');
    expect(await rt.console.finish(boss, { outcome: 'second' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss)?.report.outcome === 'second');
    const report = finished(rt, boss)!.report;
    expect(report.files!.map((f) => f.label)).toEqual(['b.js']);
    expect(report.filesTotal).toBe(1);
    // the changes route still shows both
    expect(rt.manager.changes(boss).files.map((f) => f.label).sort()).toEqual(['a.js', 'b.js']);
  });

  it('D7: seven changed pages: five are opened, two are counted as not checked', async () => {
    const { rt, boss, calls } = team();
    await write(rt, boss, 'p1.html p2.html p3.html p4.html p5.html p6.html p7.html');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    expect(calls).toHaveLength(5);
    const report = finished(rt, boss)!.report;
    expect(report.checks).toHaveLength(5);
    expect(report.pagesNotChecked).toBe(2);
    expect(report.filesTotal).toBe(7);
  });

  it('D8: a changed page deleted from disk afterwards is not opened', async () => {
    const { rt, boss, calls, workspace } = team();
    await write(rt, boss, 'gone.html kept.html');
    fs.rmSync(path.join(workspace, 'gone.html'));
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^ok: you are finished/);
    await until(() => finished(rt, boss) !== null);
    expect(calls).toEqual([path.join(workspace, 'kept.html')]);
    expect(finished(rt, boss)!.report.files!.map((f) => f.label).sort()).toEqual(['gone.html', 'kept.html']);
  });

  it('D9: the one refusal is per finish: after the user marks the agent finished, its next finish with page errors is refused again', async () => {
    const { rt, boss } = team(() => TWO_ERRORS);
    await write(rt, boss, 'index.html');
    expect(await rt.console.finish(boss, { outcome: 'done' })).toMatch(/^error: you cannot finish yet: the console opened index\.html/);
    await rt.manager.finishByUser(boss, true);
    expect(finished(rt, boss)).not.toBeNull();
    expect(finished(rt, boss)!.report).not.toHaveProperty('checks');

    rt.manager.revive(boss);
    await new Promise((r) => setTimeout(r, 5)); // the next refusal is later than the finish on the timeline
    await write(rt, boss, 'index.html');
    expect(await rt.console.finish(boss, { outcome: 'again' })).toMatch(/^error: you cannot finish yet: the console opened index\.html/);
    expect(await rt.console.finish(boss, { outcome: 'again' })).toMatch(/^ok: you are finished/);
  });
});

describe('pageRefusal', () => {
  it('one page, one error: singular', () => {
    expect(pageRefusal([{ label: 'a.html', errors: ['boom'], found: 1 }])).toBe(
      'error: you cannot finish yet: the console opened a.html itself and found 1 error:\n- boom\nGet this fixed and call finish again. A second finish goes through and shows the user these errors on your report.',
    );
  });

  it('several pages: one block per page; errors beyond the listed ones are counted', () => {
    expect(pageRefusal([{ label: 'a.html', errors: ['1', '2', '3', '4', '5'], found: 8 }, { label: 'b/c.html', errors: ['x'], found: 1 }])).toBe(
      [
        'error: you cannot finish yet: the console opened 2 pages itself and found errors:',
        'a.html: 8 errors',
        '- 1',
        '- 2',
        '- 3',
        '- 4',
        '- 5',
        '- and 3 more',
        'b/c.html: 1 error',
        '- x',
        'Get this fixed and call finish again. A second finish goes through and shows the user these errors on your report.',
      ].join('\n'),
    );
  });
});
