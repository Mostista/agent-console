import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRuntime, until, type TestRuntime } from '../../test/helpers.js';
import {
  claimedNotOnDisk,
  claimedNotWrittenNote,
  parseFilesList,
  parseReport,
  parseSpawnFields,
  renderBrief,
  siblingsFirst,
  subagentPrompt,
  verifiedIsEmpty,
  writtenPath,
} from '../agent/subagent.js';
import { assignItems } from './board.js';
import { VERIFIED_BOUNCE, briefLimitNote, gateBounce } from './service.js';

const REPORT = `Done: built the parser and its tests.
Verified: node --test -> 12 pass
Files: src/parser.js, tests/parser.test.js
Open: nothing
For siblings: the parser exports parse(text) and never throws`;

describe('renderBrief', () => {
  it('lays the fields out in a fixed order and leaves out the absent ones', () => {
    expect(renderBrief({ goal: 'Add tags', owns: ['src/tags.js', 'tests/'], given: 'Store is store.js', done: ['tags saved', 'tags listed'], check: 'npm test' })).toBe(
      'Goal: Add tags\nOwns: src/tags.js, tests/\nGiven: Store is store.js\nDone when:\n- tags saved\n- tags listed\nCheck: npm test',
    );
    expect(renderBrief({ goal: 'Only a goal' })).toBe('Goal: Only a goal');
  });

  it('adds the free-text task as Notes, or uses it alone when no field is set', () => {
    expect(renderBrief({ goal: 'g' }, 'extra detail')).toBe('Goal: g\nNotes: extra detail');
    expect(renderBrief({}, 'just the task')).toBe('just the task');
  });
});

describe('parseSpawnFields', () => {
  it('accepts the optional fields and defaults the kind to build', () => {
    const r = parseSpawnFields({ goal: ' g ', owns: ['a.js'], done: ['x', 'y'], check: 'npm  test', items: ['b1'], kind: 'review' }, true);
    expect(r).toEqual({ ok: true, fields: { brief: { goal: 'g', owns: ['a.js'], done: ['x', 'y'], check: 'npm test' }, items: ['b1'], kind: 'review' } });
    expect(parseSpawnFields({}, true)).toEqual({ ok: true, fields: { brief: {}, items: [], kind: 'build' } });
  });

  it('is strict when briefSchema is on and lenient (fields dropped) when it is off', () => {
    expect(parseSpawnFields({ done: [] }, true)).toEqual({ ok: false, error: 'error: done must be a list of 1 to 8 acceptance bullets' });
    expect(parseSpawnFields({ done: 'one' }, true).ok).toBe(false);
    expect(parseSpawnFields({ done: ['1', '2', '3', '4', '5', '6', '7', '8', '9'] }, true).ok).toBe(false);
    // One bullet and seven are fine (cycle 3 block A: a one-bullet reviewer brief was refused in every fixit run and cost a turn).
    expect(parseSpawnFields({ done: ['only one'] }, true)).toEqual({ ok: true, fields: { brief: { done: ['only one'] }, items: [], kind: 'build' } });
    expect(parseSpawnFields({ done: ['1', '2', '3', '4', '5', '6', '7'] }, true).ok).toBe(true);
    expect(parseSpawnFields({ owns: ['/etc/passwd'] }, true).ok).toBe(false);
    expect(parseSpawnFields({ owns: ['../x'] }, true).ok).toBe(false);
    expect(parseSpawnFields({ owns: ['C:\\x'] }, true).ok).toBe(false);
    expect(parseSpawnFields({ kind: 'wizard' }, true)).toEqual({ ok: false, error: 'error: kind must be one of build, review, tests' });
    expect(parseSpawnFields({ goal: 5 }, true).ok).toBe(false);
    expect(parseSpawnFields({ done: [], kind: 'wizard', owns: '/x', goal: 5 }, false)).toEqual({ ok: true, fields: { brief: {}, items: [], kind: 'build' } });
  });
});

describe('parseReport', () => {
  it('reads all five sections', () => {
    expect(parseReport(REPORT)).toEqual({
      done: 'built the parser and its tests.',
      verified: 'node --test -> 12 pass',
      files: 'src/parser.js, tests/parser.test.js',
      open: 'nothing',
      forSiblings: 'the parser exports parse(text) and never throws',
    });
  });

  it('gives null for a missing section and "" for an empty one', () => {
    expect(parseReport('Done: x\nVerified:\nFiles: a.js')).toEqual({ done: 'x', verified: '', files: 'a.js', open: null, forSiblings: null });
    expect(parseReport('no headings at all')).toEqual({ done: null, verified: null, files: null, open: null, forSiblings: null });
  });

  it('is tolerant: markdown headings, bold, bullets, odd casing, multi-line bodies, "for-siblings"', () => {
    const text = ['## DONE', 'Built it.', '', '**Verified** (command -> result)', '- `npm test` -> pass', '- `node x.js` -> ok', '**Files:** a.js', 'open:', 'Nothing.', 'FOR-SIBLINGS - use /api/tags'].join('\n');
    const r = parseReport(text);
    expect(r.done).toBe('Built it.');
    expect(r.verified).toBe('- `npm test` -> pass\n- `node x.js` -> ok');
    expect(r.files).toBe('a.js');
    expect(r.open).toBe('Nothing.');
    expect(r.forSiblings).toBe('use /api/tags');
  });

  it('does not take a sentence that merely starts with a heading word', () => {
    expect(parseReport('Done building the thing and it works.\nOpen questions remain.')).toEqual({ done: null, verified: null, files: null, open: null, forSiblings: null });
  });

  it('treats a missing, empty or "none" Verified as empty', () => {
    expect(verifiedIsEmpty(null)).toBe(true);
    expect(verifiedIsEmpty('')).toBe(true);
    expect(verifiedIsEmpty('None.')).toBe(true);
    expect(verifiedIsEmpty('npm test -> pass')).toBe(false);
  });
});

describe('siblingsFirst', () => {
  it('moves the For siblings lines to the top', () => {
    expect(siblingsFirst(REPORT)).toBe(
      'For siblings: the parser exports parse(text) and never throws\nDone: built the parser and its tests.\nVerified: node --test -> 12 pass\nFiles: src/parser.js, tests/parser.test.js\nOpen: nothing',
    );
  });

  it('leaves the text alone when there is nothing for siblings', () => {
    expect(siblingsFirst('Done: x\nFor siblings: none')).toBe('Done: x\nFor siblings: none');
    expect(siblingsFirst('free text')).toBe('free text');
  });
});

describe('file claims', () => {
  it('reads paths out of a Files section', () => {
    expect(parseFilesList('src/parser.js, `tests/p.test.js` (new)\n- docs/a.md - the notes\n* none')).toEqual(['src/parser.js', 'tests/p.test.js', 'docs/a.md']);
    expect(parseFilesList('none')).toEqual([]);
    expect(parseFilesList(null)).toEqual([]);
  });

  it('flags claimed files that are not on disk in the work folder; paths outside it are not checked', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claims-'));
    try {
      fs.mkdirSync(path.join(dir, 'src'));
      fs.writeFileSync(path.join(dir, 'src', 'parser.js'), 'x');
      fs.writeFileSync(path.join(dir, 'README.md'), 'x');
      expect(claimedNotOnDisk(['src/parser.js', './README.md', 'src/ui.js', 'tests/p.test.js'], dir)).toEqual(['src/ui.js', 'tests/p.test.js']);
      expect(claimedNotOnDisk([path.join(dir, 'src', 'parser.js'), path.join(dir, 'gone.js')], dir)).toEqual([path.join(dir, 'gone.js')]);
      expect(claimedNotOnDisk(['../outside.js', path.resolve(dir, '..', 'other', 'x.js')], dir)).toEqual([]);
      expect(claimedNotOnDisk([], dir)).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(claimedNotWrittenNote(['a.js', 'b.js'])).toBe('claimed but not written: a.js, b.js');
    expect(claimedNotWrittenNote([])).toBeNull();
  });

  it('knows which tool calls write', () => {
    expect(writtenPath('Write', { file_path: 'a.js', content: '' })).toBe('a.js');
    expect(writtenPath('Edit', { file_path: 'b.js' })).toBe('b.js');
    expect(writtenPath('Read', { file_path: 'c.js' })).toBeNull();
    expect(writtenPath('Bash', { command: 'echo > d.js' })).toBeNull();
  });
});

describe('worker note v3', () => {
  it('asks for the five headings in at most 80 words, and only when asked', () => {
    const typed = subagentPrompt('', 'boss', null, true);
    for (const h of ['Done', 'Verified', 'Files', 'Open', 'For siblings']) expect(typed).toContain(h);
    expect(typed.split(/\s+/).length).toBeLessThanOrEqual(80);
    expect(subagentPrompt('', 'boss', null)).toBe(subagentPrompt('', 'boss', null, false));
    expect(subagentPrompt('', 'boss', null)).not.toContain('For siblings');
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
  it('has the brief limit note and the two bounce messages', () => {
    expect(briefLimitNote(900, 500)).toBe('(brief was 900 chars; keep briefs under 500)');
    expect(briefLimitNote(400, 500)).toBe('');
    expect(briefLimitNote(9000, 0)).toBe('');
    expect(VERIFIED_BOUNCE).toBe('[console] your report has no Verified section: run your check and report again');
    expect(gateBounce('ERROR x')).toBe('[console] gate failed: ERROR x; fix and report again');
  });
});

// ---- through the service and the real manager (fake CLI: a worker answers "echo: <its message>") ----

const runtimes: TestRuntime[] = [];
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((r) => r.cleanup()));
});

function setup(settings: Record<string, unknown> = {}) {
  process.env.LOG_LEVEL = 'silent';
  const rt = makeRuntime();
  runtimes.push(rt);
  rt.manager.updateSettings({ rosterReminders: false, maxConcurrentAgents: 12, ...settings } as never);
  const boss = rt.manager.createAgent({ name: 'boss', role: 'orchestrator', model: 'claude-haiku-5-5' }).config.id;
  return { rt, svc: rt.console, boss };
}
const idOf = (rt: TestRuntime, name: string) => rt.manager.listAgents().find((a) => a.config.name === name)!.config.id;
const userTexts = (rt: TestRuntime, id: string) => rt.manager.transcript(id, 0, 1000).items.flatMap((i) => (i.kind === 'user_message' ? [i.text] : []));
const FOOTER = /\n\(\S[^\n]*: [\d.]+k tokens, [\d.]+k context, \d+ turns?\)$/;
const resultOf = (rt: TestRuntime, boss: string, name: string) => userTexts(rt, boss).find((t) => t.startsWith(`[result from ${name}]`))?.replace(FOOTER, '');

describe('spawn with the structured brief', () => {
  it('sends the fixed-layout brief as the worker task, with briefSchema on or off', async () => {
    const { rt, svc, boss } = setup({ briefSchema: false });
    expect(svc.spawn(boss, { name: 'w', goal: 'Add tags', owns: ['src/tags.js'], done: ['saved', 'listed'], check: 'npm test' })).toBe('Started w. Its result will arrive as a message "[result from w]".');
    const w = idOf(rt, 'w');
    await until(() => userTexts(rt, w).length > 0);
    expect(userTexts(rt, w)[0]).toBe('Goal: Add tags\nOwns: src/tags.js\nDone when:\n- saved\n- listed\nCheck: npm test');
  });

  it('with briefSchema off the structured fields still make the brief, and task follows as Notes', async () => {
    const { rt, svc, boss } = setup({ briefSchema: false });
    expect(svc.spawn(boss, { name: 'w', goal: 'Add tags' })).toMatch(/^Started w\./);
    await until(() => userTexts(rt, idOf(rt, 'w')).length > 0);
    expect(userTexts(rt, idOf(rt, 'w'))[0]).toBe('Goal: Add tags');
    expect(svc.spawn(boss, { name: 'v', task: 'extra', goal: 'G' })).toMatch(/^Started v\./);
    await until(() => userTexts(rt, idOf(rt, 'v')).length > 0);
    expect(userTexts(rt, idOf(rt, 'v'))[0]).toBe('Goal: G\nNotes: extra');
  });

  it('without any structured field task is required', () => {
    const { svc, boss } = setup();
    expect(svc.spawn(boss, { name: 'w' })).toBe('error: task is required');
  });

  it('a bad field is refused with a short text', () => {
    const { svc, boss } = setup({ briefSchema: false });
    expect(svc.spawn(boss, { name: 'w', goal: 'g', done: [] })).toBe('error: done must be a list of 1 to 8 acceptance bullets');
  });

  it('boardAuto: items get the worker as owner and doing; the reply says so', () => {
    const { rt, svc, boss } = setup({ boardAuto: true });
    svc.board(boss, { add: ['A', 'B', 'C'] });
    const reply = svc.spawn(boss, { name: 'w', task: 'hang', items: ['b1', 'b3', 'b9'] });
    expect(reply).toBe('Started w. Its result will arrive as a message "[result from w]".\nitems b1,b3 assigned; items b9 not open');
    const items = rt.manager.getAgent(boss).status.board!.items;
    expect(items.map((i) => `${i.id}:${i.status}:${i.owner ?? ''}`)).toEqual(['b1:doing:w', 'b2:todo:', 'b3:doing:w']);
    // the worker may now update its own items on its parent's board
    expect(svc.board(idOf(rt, 'w'), { update: { id: 'b1', status: 'done' } })).toMatch(/^ok 1\/3/);
  });

  it('boardAuto off: items change nothing and the reply is the old one', () => {
    const { rt, svc, boss } = setup();
    svc.board(boss, { add: ['A'] });
    expect(svc.spawn(boss, { name: 'w', task: 'hang', items: ['b1'] })).toBe('Started w. Its result will arrive as a message "[result from w]".');
    expect(rt.manager.getAgent(boss).status.board!.items[0]).toMatchObject({ status: 'todo' });
  });

  it('briefLimit: a long brief gets the soft note, nothing is cut', async () => {
    const { rt, svc, boss } = setup({ briefLimit: 300 });
    const task = `hang ${'x'.repeat(400)}`;
    expect(svc.spawn(boss, { name: 'w', task })).toBe(`Started w. Its result will arrive as a message "[result from w]".\n(brief was ${task.length} chars; keep briefs under 300)`);
    await until(() => userTexts(rt, idOf(rt, 'w')).length > 0);
    expect(userTexts(rt, idOf(rt, 'w'))[0]).toBe(task);
  });
});

describe('the typed report', () => {
  it('bounces a report without Verified once when the worker wrote files, then delivers', async () => {
    const { rt, svc, boss } = setup({ briefSchema: true });
    svc.spawn(boss, { name: 'w', task: 'start' });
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
    const { rt, svc, boss } = setup({ briefSchema: true });
    svc.spawn(boss, { name: 'w', task: 'start' });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe('[result from w]\necho: start');
  });

  it('puts For siblings first and names files that were claimed but are not on disk (a Bash-written file counts)', () => {
    const { rt, svc, boss } = setup({ briefSchema: true });
    svc.spawn(boss, { name: 'w', task: 'hang' });
    const w = idOf(rt, 'w');
    fs.mkdirSync(rt.manager.workingDir(w), { recursive: true });
    fs.writeFileSync(path.join(rt.manager.workingDir(w), 'a.js'), 'x');
    const review = svc.reviewWorkerReport(w, boss, 'Done: built\nVerified: node t.js -> ok\nFiles: a.js, b.js\nOpen: none\nFor siblings: use /api');
    expect(review).toEqual({ text: 'For siblings: use /api\nDone: built\nVerified: node t.js -> ok\nFiles: a.js, b.js\nOpen: none\nclaimed but not written: b.js' });
    expect(rt.manager.getAgent(boss)).toBeTruthy();
  });

  it('with briefSchema and gate off the report passes through untouched', async () => {
    const { rt, svc, boss } = setup({ briefSchema: false, gate: 'off' });
    svc.spawn(boss, { name: 'w', task: 'x\nFiles: a.js\nFor siblings: hi' });
    await until(() => resultOf(rt, boss, 'w') !== undefined);
    expect(resultOf(rt, boss, 'w')).toBe('[result from w]\necho: x\nFiles: a.js\nFor siblings: hi');
  });
});
