import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import { parseSpawnFields, writtenPath } from '../agent/worker.js';
import { assignItems } from './board.js';
import { VERIFIED_BOUNCE } from './service.js';

/** A work folder: paths in these tests are relative or outside it on any platform. */
const WD = process.platform === 'win32' ? 'C:\\w' : '/w';

describe('parseSpawnFields', () => {
  it('reads owns and items', () => {
    expect(parseSpawnFields({ owns: ['a.js', ' tests/ '], items: ['b1'] }, WD)).toEqual({ ok: true, fields: { brief: { owns: ['a.js', 'tests/'] }, items: ['b1'] } });
    expect(parseSpawnFields({ owns: [] }, WD)).toEqual({ ok: true, fields: { brief: { owns: [] }, items: [] } });
    expect(parseSpawnFields({ items: ['b1'] }, WD)).toMatchObject({ ok: false, error: expect.stringMatching(/^error: owns is required/) }); // owns is required
  });

  it('refuses owns outside the work folder and malformed lists with a short text', () => {
    expect(parseSpawnFields({ owns: ['/etc/passwd'] }, WD)).toEqual({ ok: false, error: 'error: owns must be paths inside the work folder (/etc/passwd)' });
    expect(parseSpawnFields({ owns: ['../x'] }, WD).ok).toBe(false);
    expect(parseSpawnFields({ owns: ['C:\\x'] }, WD).ok).toBe(false);
    expect(parseSpawnFields({ owns: 'a.js' }, WD)).toEqual({ ok: false, error: 'error: owns must be a list of paths' });
    expect(parseSpawnFields({ owns: [], items: 'b1' }, WD)).toEqual({ ok: false, error: 'error: items must be a list of board item ids' });
  });
});

describe('writtenPath', () => {
  it('knows which tool calls write', () => {
    expect(writtenPath('Write', { file_path: 'a.js', content: '' })).toBe('a.js');
    expect(writtenPath('Edit', { file_path: 'b.js' })).toBe('b.js');
    expect(writtenPath('Read', { file_path: 'c.js' })).toBeNull();
    expect(writtenPath('Bash', { command: 'echo > d.js' })).toBeNull();
  });
});

describe('assignItems', () => {
  const board = { items: [{ id: 'b1', title: 'A', status: 'todo' as const }, { id: 'b2', title: 'B', status: 'done' as const }, { id: 'b3', title: 'C', status: 'blocked' as const }], next: 4 };

  it('sets owner and doing on open items, skips unknown and closed ones, and does not touch the input', () => {
    const r = assignItems(board, ['b1', 'b3', 'b2', 'b9', 'b1'], 'scout');
    expect(r.assigned).toEqual(['b1', 'b3']);
    expect(r.skipped).toEqual(['b2', 'b9']);
    expect(r.board.items.map((i) => `${i.id}:${i.status}:${i.owner ?? ''}`)).toEqual(['b1:doing:scout', 'b2:done:', 'b3:doing:scout']);
    expect(board.items[0]!.status).toBe('todo');
    expect(assignItems(null, ['b1'], 'x')).toEqual({ board: { items: [], next: 1 }, assigned: [], skipped: ['b1'] });
  });
});

describe('texts', () => {
  it('has the bounce message', () => {
    expect(VERIFIED_BOUNCE).toBe('[console] your report has no Verified section: run your check and report again');
  });
});

// ---- through the service and the real manager (fake CLI: a worker answers "echo: <its message>") ----

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup() {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ maxConcurrentAgents: 12 });
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const FOOTER = /\n\(\S[^\n]*: [\d.]+k tokens, [\d.]+k context, \d+ turns?\)(\nteam: [^\n]*)?$/;
const resultOf = (rt: TestRuntime, boss: string, name: string) => userTexts(rt, boss).find((t) => t.startsWith(`[result from ${name}]`))?.replace(FOOTER, '');

describe('spawn', () => {
  it('sends the task as the worker task', async () => {
    const { rt, svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'w', task: 'Add tags', owns: ['src/tags.js'] })).toBe('Started w. Its result will arrive as a message "[result from w]".\nteam: w working <1m');
    const w = idOf(rt, 'w');
    await until(() => userTexts(rt, w).length > 0);
    expect(userTexts(rt, w)[0]).toBe('Add tags');
  });

  it('task is required, and the old structured fields alone do not make a brief', () => {
    const { svc, boss } = setup();
    expect(svc.spawn(boss, { owns: [], name: 'w' })).toBe('error: task is required');
    expect(svc.spawn(boss, { owns: [], name: 'w', goal: 'g', done: ['x'] } as never)).toBe('error: task is required');
  });

  it('a bad owns is refused with a short text', () => {
    const { svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'w', task: 'x', owns: ['../up'] })).toBe('error: owns must be paths inside the work folder (../up)');
  });

  it('absolute owns inside the work folder start the worker and are stored relative; a path outside is refused', () => {
    const { rt, svc, boss } = setup();
    const ws = rt.manager.workingDir(boss);
    const outside = path.join(path.dirname(ws), 'elsewhere', 'x.js');
    expect(svc.spawn(boss, { name: 'out', task: 'x', owns: [outside] })).toBe(`error: owns must be paths inside the work folder (${outside})`);
    const fwd = ws.split('\\').join('/');
    expect(svc.spawn(boss, { name: 'w', task: 'hang', owns: [path.join(ws, 'app', 'pitch.js'), `${fwd}/app/serve.mjs`, 'README.md'] })).toMatch(/^Started w\./);
    expect(rt.store.getAgent(idOf(rt, 'w'))!.owns).toEqual(['app/pitch.js', 'app/serve.mjs', 'README.md']);
  });

  it('items get the worker as owner and doing; the reply says so', () => {
    const { rt, svc, boss } = setup();
    svc.board(boss, { add: ['A', 'B', 'C'] });
    const reply = svc.spawn(boss, { owns: [], name: 'w', task: 'hang', items: ['b1', 'b3', 'b9'] });
    expect(reply).toBe('Started w. Its result will arrive as a message "[result from w]".\nitems b1,b3 assigned; items b9 not open\nteam: w working <1m');
    const items = rt.manager.getAgent(boss).status.board!.items;
    expect(items.map((i) => `${i.id}:${i.status}:${i.owner ?? ''}`)).toEqual(['b1:doing:w', 'b2:todo:', 'b3:doing:w']);
    // the worker may now update its own items on its parent's board
    expect(svc.board(idOf(rt, 'w'), { update: { id: 'b1', status: 'done' } })).toMatch(/^ok 1\/3/);
  });
});

describe('the report', () => {
  it('bounces a report without Verified once when the worker wrote files, then delivers', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'w', task: 'start' });
    const w = idOf(rt, 'w');
    svc.onWorkerToolCall(w, 'Write', { file_path: 'a.js' });
    // the fake worker echoes its task, so the task is the report: no Verified section
    await until(() => userTexts(rt, w).includes(VERIFIED_BOUNCE));
    expect(userTexts(rt, boss).some((t) => t.startsWith('[result from w]'))).toBe(false);
    // its second report (echo of the bounce) is delivered; no second bounce
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe(`[result from w]\necho: ${VERIFIED_BOUNCE}`);
    expect(userTexts(rt, w).filter((t) => t === VERIFIED_BOUNCE)).toHaveLength(1);
  });

  it('does not bounce a worker that wrote nothing', async () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'w', task: 'start' });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe('[result from w]\necho: start');
  });

  it('delivers the text as written, with the denied writes appended; no record or an empty report: null', () => {
    const { rt, svc, boss } = setup();
    svc.spawn(boss, { owns: [], name: 'w', task: 'hang' });
    const w = idOf(rt, 'w');
    const text = 'Done: built\nVerified: node t.js -> ok\nFiles: a.js, b.js\nOpen: none\nFor siblings: use /api';
    expect(svc.reviewWorkerReport(w, boss, text)).toEqual({ text });
    svc.onWorkerToolResult(w, false, '[console] b.js is owned by another worker or your parent: message your parent instead of writing it');
    svc.onWorkerToolResult(w, false, 'some other failure');
    expect(svc.reviewWorkerReport(w, boss, text)).toEqual({ text: `${text}\ndenied writes: 1` });
    expect(svc.reviewWorkerReport(w, boss, text)).toEqual({ text }); // counted per report
    expect(svc.reviewWorkerReport(w, boss, '  ')).toBeNull();
    expect(svc.reviewWorkerReport('nobody', boss, text)).toBeNull();
  });
});
