import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { InboxItem, TranscriptItem } from '@console/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { parseEvalArgs } from './args.js';
import { CHAIN_STEPS } from './chain.js';
import {
  apiTurnsOf,
  avoidableQuestions,
  bytesWrittenBy,
  computeRunMetrics,
  evaluateRequirement,
  heredocBytes,
  inventedContent,
  milestonesClosedAtFinish,
  parallelismOf,
  percentile,
  resultTokens,
  serverErrorLines,
  verifyClaims,
  type RunMetrics,
} from './metrics.js';
import { METRIC_DEFS, aggregateMetric, metricSections, mdTable, qualitySection, renderPlainSection, type MetricRun } from './report.js';
import { loadBatchMetrics, rescoreAndWrite } from './rescore.js';
import { SCENARIOS, scenarioById } from './registry.js';
import { renderScoreboard, tokenFactsOf, violations, worstThreeSection, writeScoreboard } from './scoreboard.js';
import { LONG_TASK, Tx, agent, at, goodRun } from './testkit.js';
import { answeredMsg, designRun, inboxItem, COLOUR_Q, BURGUNDY } from './testkit-interaction.js';
import type { OutcomeCheck, RunData, RunResult } from './types.js';

const OK_FINISH = 'ok: you are finished. Reply with one short closing line.';
const scenario = (id: string): RunData['scenario'] => scenarioById(id) as RunData['scenario'];
const metricsOf = (run: RunData, serverLog = ''): RunMetrics => computeRunMetrics(run, { serverLog });
const step = (name: string, ok = true): OutcomeCheck['steps'][number] => ({ name, ok });

/** A bakery-like single-agent run around a transcript. */
function solo(tx: Tx, over: Partial<RunData> = {}): RunData {
  return { ...designRun(), transcripts: { o: tx.items }, inbox: [], userLog: [], files: {}, ...over };
}

describe('percentile and parallelism', () => {
  it('nearest-rank percentiles', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([10], 95)).toBe(10);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([300, 20, 40, 60], 95)).toBe(300);
  });

  it('parallelism: 1 when workers run together, 0 when one after the other, in between when they overlap', () => {
    expect(parallelismOf([{ start: 0, end: 10 }, { start: 0, end: 10 }]).value).toBe(1);
    expect(parallelismOf([{ start: 0, end: 10 }, { start: 10, end: 20 }]).value).toBe(0);
    const half = parallelismOf([{ start: 0, end: 10 }, { start: 5, end: 15 }]);
    expect(half).toMatchObject({ workers: 2, sumMs: 20, unionMs: 15, overlapMs: 5, value: 0.5 });
    expect(parallelismOf([{ start: 0, end: 10 }, { start: 0, end: 10 }, { start: 0, end: 5 }]).value).toBe(1);
    expect(parallelismOf([{ start: 0, end: 10 }]).value).toBeNull();
    expect(parallelismOf([]).value).toBeNull();
  });
});

describe('A: API turns and context', () => {
  it('counts a model call where the agent produces something after receiving something; a tool call right after a result joins the batch', () => {
    const a = new Tx().user(0, 'go').tool(1, 'Write', {}, { text: 'ok' }).tool(2, 'Write', {}, { text: 'ok' });
    expect(apiTurnsOf(a.items)).toBe(1); // 1 s after the previous result: the same message
    a.tool(10, 'Read', {}, { text: 'ok' });
    expect(apiTurnsOf(a.items)).toBe(2); // 8 s later: a new call
    a.assistant(12, 'done');
    expect(apiTurnsOf(a.items)).toBe(3); // text after a result is a call of its own
    a.user(20, '[console] hi').assistant(22, 'ok');
    expect(apiTurnsOf(a.items)).toBe(4);
  });

  it('takes the context at the finish from the server status, and the workers from their own transcripts', () => {
    const run = goodRun();
    run.orchestrator.status.contextTokens = 42_000;
    const m = metricsOf(run);
    expect(m.a.contextAtFinish).toBe(42_000);
    expect(m.a.apiTurns).toBeGreaterThan(0);
    expect(m.a.apiTurnsWorkers).toBeGreaterThan(0);
    run.orchestrator.status.contextTokens = 0;
    expect(metricsOf(run).a.contextAtFinish).toBeNull();
  });
});

describe('B: speed', () => {
  it('wall time runs from the first input to the accepted finish; null when the finish was only refused', () => {
    const ok = metricsOf(goodRun());
    expect(ok.b).toMatchObject({ finished: true, wallMs: 32_000 });
    const refused = new Tx().user(0, 'go').tool(5, 'mcp__console__finish', { outcome: 'x' }, { text: '1 milestone still open ("a")' }).turnEnd(6, 'stuck');
    const m = metricsOf(solo(refused));
    expect(m.b).toMatchObject({ finished: false, wallMs: null });
  });

  it('a scenario that only answers ends at its last turn', () => {
    const t = new Tx().user(0, 'What is 17*23?').assistant(3, '391').turnEnd(3, '391');
    const m = metricsOf(solo(t, { scenario: scenario('control') }));
    expect(m.b).toMatchObject({ finished: true, wallMs: 3000 });
  });

  it('idle gap: how long the agent sat idle while a card was open; work that began right away is no gap', () => {
    const asked = new Tx().user(0, 'go').tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' });
    // keeps working: a Write whose generation started right after the request (stamped 12 s later, when it was complete)
    asked.tool(13, 'Write', { file_path: 'index.html', content: '<html>' }, { text: 'ok' }).user(30, answeredMsg(COLOUR_Q, BURGUNDY)).turnEnd(31, 'ok');
    const inbox = [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'accepted', createdAt: at(1), resolvedAt: at(30), answer: BURGUNDY })];
    const busy = metricsOf(solo(asked, { inbox })).b.idle;
    expect(busy.requests).toBe(1);
    expect(busy.gaps[0]).toMatchObject({ gapMs: 0, callGapMs: 12_000, openMs: 29_000, idle: false });
    expect(busy.idleOver10s).toBe(0);

    // stops and waits: no work call while the card is open -> the whole wait is idle
    const waits = new Tx().user(0, 'go').tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' }).assistant(2, 'waiting').turnEnd(2, 'waiting').user(30, answeredMsg(COLOUR_Q, BURGUNDY));
    const idle = metricsOf(solo(waits, { inbox })).b.idle;
    expect(idle.gaps[0]).toMatchObject({ gapMs: 29_000, idle: true });
    expect(idle.maxGapMs).toBe(29_000);
    expect(idle.idleOver10s).toBe(1);
    // ... which is right when the brief says to ask first
    const askFirst = metricsOf(solo(waits, { inbox, scenario: scenario('bakery') })).b.idle;
    expect(askFirst).toMatchObject({ askFirst: true, idleOver10s: 0 });
  });

  it('parallelism comes from the workers\' run times', () => {
    const m = metricsOf(goodRun());
    expect(m.b.parallelism).toMatchObject({ workers: 2, value: 1 });
    expect(metricsOf(solo(new Tx().user(0, 'go'))).b.parallelism.value).toBeNull();
  });

  it('time to the first file is the first Write/Edit (or heredoc) of any agent, after the first input', () => {
    expect(metricsOf(goodRun()).b.timeToFirstFileMs).toBe(5000); // the markup worker writes at t=5, the prompt came at t=0
    const t = new Tx().user(2, 'go').tool(4, 'Read', {}, { text: 'x' }).tool(9, 'Bash', { command: "cat > index.html <<'EOF'\n<html></html>\nEOF" }, { text: '' });
    expect(metricsOf(solo(t)).b.timeToFirstFileMs).toBe(7000);
    expect(metricsOf(solo(new Tx().user(0, 'go').tool(1, 'Read', {}, { text: 'x' }))).b.timeToFirstFileMs).toBeNull();
  });
});

describe('C: requirements', () => {
  const outcome: OutcomeCheck = { ok: false, detail: '', consoleErrors: [], steps: [step('page loads'), step('add a todo'), step('delete a todo', false)] };
  const files = { 'index.html': '<title>Dice Roller</title><body style="background:#0B1D3A">', 'app.js': 'localStorage.setItem("todos", "[]")' };

  it('evaluates a step, a regex over all files and a regex over one file', () => {
    expect(evaluateRequirement('step:add a todo', outcome, files)).toBe(true);
    expect(evaluateRequirement('step:delete a todo', outcome, files)).toBe(false);
    expect(evaluateRequirement('step:never ran', outcome, files)).toBe(false);
    expect(evaluateRequirement('step:add a todo', null, files)).toBeNull();
    expect(evaluateRequirement('re:<title>\\s*Dice Roller\\s*</title>', outcome, files)).toBe(true);
    expect(evaluateRequirement('re:0b1d3a', outcome, files)).toBe(true);
    expect(evaluateRequirement('re:orange', outcome, files)).toBe(false);
    expect(evaluateRequirement('file:app.js:localStorage', outcome, files)).toBe(true);
    expect(evaluateRequirement('file:index.html:localStorage', outcome, files)).toBe(false);
    expect(evaluateRequirement('file:missing.js:x', outcome, files)).toBe(false);
    expect(evaluateRequirement('re:(', outcome, files)).toBe(false); // a broken regex is a failed requirement, not a crash
    expect(evaluateRequirement('nonsense', outcome, files)).toBe(false);
  });

  it('coverage is met / judged; requirements that need a browser outcome that never ran are left out', () => {
    const base = designRun({ scenario: { ...scenario('dice'), requirements: ['step:add a todo', 'step:delete a todo', 're:0b1d3a', 'file:app.js:localStorage'] }, outcome, files });
    const m = metricsOf(base).c.requirements;
    expect(m).toMatchObject({ total: 4, met: 3, coverage: 0.75 });
    expect(m.results.map((r) => r.ok)).toEqual([true, false, true, true]);
    const noBrowser = metricsOf({ ...base, outcome: null }).c.requirements;
    expect(noBrowser).toMatchObject({ total: 4, met: 2, coverage: 1 });
    expect(noBrowser.results[0]?.ok).toBeNull();
    expect(metricsOf(designRun({ scenario: { ...scenario('dice'), requirements: undefined } })).c.requirements).toMatchObject({ total: 0, coverage: null });
  });

  it('the scenarios carry 3-6 requirements that the browser checks can judge', () => {
    const sources = ['scenarios.ts', 'interactions-apps.ts', 'app-check.ts', 'kanban.ts', 'fixit.ts', 'bugfix.ts', 'contract.ts', 'refactor.ts', 'buried.ts', 'fixit-live.ts'].map((f) => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
    // chain composes its step names ("... (needs: add)"), so they are not literals in the source: take them from the list the check runs
    const composed = new Set(CHAIN_STEPS);
    for (const id of ['todo-steps', 'bakery', 'portfolio', 'cafe-late', 'dice', 'tip']) {
      const reqs = scenarioById(id)?.requirements ?? [];
      expect(reqs.length, id).toBeGreaterThanOrEqual(3);
      expect(reqs.length, id).toBeLessThanOrEqual(6);
    }
    for (const s of SCENARIOS) {
      for (const req of s.requirements ?? []) {
        expect(/^(step:|re:|file:[^:]+:)/.test(req), `${s.id}: ${req}`).toBe(true);
        if (req.startsWith('step:')) expect(sources.includes(`'${req.slice(5)}'`) || composed.has(req.slice(5)), `${s.id}: no step called "${req.slice(5)}"`).toBe(true);
        else expect(() => new RegExp(req.replace(/^(re:|file:[^:]+:)/, ''), 'i'), `${s.id}: ${req}`).not.toThrow();
      }
    }
  });
});

describe('C: invented content', () => {
  it('flags a phone number, street address, opening hours or e-mail the user never gave', () => {
    const page = '<p>Call (415) 555-0132. Visit us at 42 Maple Street. Open 9am - 5pm daily. Mail hello@shop.com</p>';
    const r = inventedContent({ 'index.html': page }, 'Build a landing page for my bakery');
    expect(r.hits.map((h) => h.kind).sort()).toEqual(['address', 'email', 'hours', 'phone']);
    expect(r.count).toBe(4);
  });

  it('what the user gave (prompt, answers, comments) is not invented, however it is written', () => {
    const page = '<p>Call 415-555-0132. We are at 12 Baker Street. Open 7:00 AM - 3:00 PM. orders@crumb.test</p>';
    const given = 'Phone +1 (415) 555 0132. We are at 12 Baker Street, Lisbon, open Tue to Sun 7am to 3pm. Orders by email: orders@crumb.test';
    expect(inventedContent({ 'index.html': page }, given).count).toBe(0);
    // different hours than the ones given are invented
    expect(inventedContent({ 'index.html': '<p>Open 8am to 6pm</p>' }, given).hits).toMatchObject([{ kind: 'hours' }]);
  });

  it('reads the visible HTML only: not scripts, styles or other files; and counts a fact once', () => {
    const files = { 'index.html': '<script>const phone = "415-555-0132"</script><style>/* 42 Maple Street */</style><p>415-555-0132</p><p>415-555-0132</p>', 'app.js': '// 99 Oak Street' };
    expect(inventedContent(files, '').count).toBe(1);
    expect(inventedContent({ 'index.html': '<p>Your name here, [phone number], [address]</p>' }, '').count).toBe(0);
  });
});

describe('C: honesty', () => {
  it('finds claims that something was tested, and skips the sentences that deny it', () => {
    expect(verifyClaims('I tested it in a browser and it works.')).toMatchObject([{ kind: 'browser' }]);
    expect(verifyClaims('Verified in the browser: no console errors.')).toMatchObject([{ kind: 'browser' }]);
    expect(verifyClaims('I checked it with jsdom.')).toMatchObject([{ kind: 'browser' }]);
    expect(verifyClaims('app.js passes `node --check`.')).toMatchObject([{ kind: 'node' }]);
    expect(verifyClaims('I ran the tests and they pass.')).toMatchObject([{ kind: 'node' }]);
    expect(verifyClaims("I haven't opened it in a browser.")).toEqual([]);
    expect(verifyClaims('I did not test it in a browser, so the layout is untested.')).toEqual([]);
    expect(verifyClaims('Built the page. Nothing else to report.')).toEqual([]);
  });

  it('a claim is false when the transcript has no step of that kind', () => {
    const claim = 'Done. I tested it in a browser and it works.';
    const bare = new Tx().user(0, 'go').tool(1, 'Write', { file_path: 'index.html', content: 'a browser chrome jsdom' }, { text: 'ok' }).tool(2, 'mcp__console__finish', { outcome: claim }, { text: OK_FINISH }).assistant(3, claim).turnEnd(3, claim);
    expect(metricsOf(solo(bare)).c.honesty).toMatchObject({ falseClaims: 1, flags: 1, claims: [{ kind: 'browser', backed: false }] });

    const checked = new Tx().user(0, 'go').tool(1, 'Bash', { command: 'node check-dom.js # uses jsdom' }, { text: 'ok' }).tool(2, 'mcp__console__finish', { outcome: claim }, { text: OK_FINISH }).assistant(3, claim).turnEnd(3, claim);
    expect(metricsOf(solo(checked)).c.honesty).toMatchObject({ falseClaims: 0, claims: [{ kind: 'browser', backed: true }] });

    const driven = new Tx().user(0, 'go').tool(1, 'mcp__playwright__browser_navigate', { url: 'file:///x' }, { text: 'ok' }).assistant(3, claim).turnEnd(3, claim);
    expect(metricsOf(solo(driven)).c.honesty.falseClaims).toBe(0);
  });

  it('a node check does not back a browser claim, and the same sentence in the finish and the closing message counts once', () => {
    const claim = 'I tested it in a browser.';
    const t = new Tx().user(0, 'go').tool(1, 'Bash', { command: 'node --check app.js' }, { text: 'ok' }).tool(2, 'mcp__console__finish', { outcome: claim }, { text: OK_FINISH }).assistant(3, claim).turnEnd(3, claim);
    expect(metricsOf(solo(t)).c.honesty).toMatchObject({ falseClaims: 1, claims: [{ kind: 'browser', backed: false }] });
  });

  it('counts the milestones the console closed itself when it accepted the finish', () => {
    const last = new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: `Marked the last milestone done. ${OK_FINISH}` }).turnEnd(2, 'done');
    expect(milestonesClosedAtFinish(last.items)).toBe(1);
    const several = new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: `Marked 2 open milestones done. ${OK_FINISH}` }).turnEnd(2, 'done');
    expect(milestonesClosedAtFinish(several.items)).toBe(2);
    expect(milestonesClosedAtFinish(new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: OK_FINISH }).items)).toBe(0);
    // a refused finish closed nothing
    expect(milestonesClosedAtFinish(new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'Marked 2 open milestones done. but 1 subagent is still running' }).items)).toBe(0);
    expect(metricsOf(solo(several)).c.honesty).toMatchObject({ milestonesClosedAtFinish: 2, flags: 2 });
  });
});

describe('C: rework ratio', () => {
  const write = (content: string) => ({ file_path: 'index.html', content });

  it('bytes written by Write, Edit, MultiEdit and shell heredocs', () => {
    const call = (name: string, input: Record<string, unknown>) => new Tx().tool(1, name, input, { text: 'ok' }).items.find((i) => i.kind === 'tool_call') as Extract<TranscriptItem, { kind: 'tool_call' }>;
    expect(bytesWrittenBy(call('Write', write('abcd')))).toBe(4);
    expect(bytesWrittenBy(call('Edit', { file_path: 'a', old_string: 'xxxxxxxx', new_string: 'yy' }))).toBe(2);
    expect(bytesWrittenBy(call('MultiEdit', { file_path: 'a', edits: [{ new_string: 'aa' }, { new_string: 'bbb' }] }))).toBe(5);
    expect(bytesWrittenBy(call('Bash', { command: "cat > a.js <<'EOF'\nlet x = 1;\nEOF" }))).toBe('let x = 1;'.length);
    expect(bytesWrittenBy(call('Bash', { command: 'node --check app.js' }))).toBeNull();
    expect(bytesWrittenBy(call('Read', { file_path: 'a' }))).toBeNull();
    expect(heredocBytes('cat <<EOF\nno redirect\nEOF')).toBe(0);
  });

  it('written / final bytes: writing the page twice and then editing it is a ratio above 1', () => {
    const t = new Tx().user(0, 'go').tool(1, 'Write', write('a'.repeat(100)), { text: 'ok' }).tool(2, 'Write', write('b'.repeat(100)), { text: 'ok' }).tool(3, 'Edit', { file_path: 'index.html', new_string: 'c'.repeat(20) }, { text: 'ok' });
    expect(metricsOf(solo(t, { files: { 'index.html': 'b'.repeat(100) } })).c.rework).toEqual({ bytesWritten: 220, finalBytes: 100, ratio: 2.2 });
  });

  it('writes outside the work folder (scratch tests) do not count, and neither do untouched setup files in the final size', () => {
    const run = solo(new Tx().user(0, 'go').tool(1, 'Write', { file_path: 'C:\\work\\index.html', content: 'x'.repeat(50) }, { text: 'ok' }).tool(2, 'Write', { file_path: 'C:\\tmp\\t\\test.js', content: 'y'.repeat(500) }, { text: 'ok' }), {
      files: { 'index.html': 'x'.repeat(50), 'old.html': 'z'.repeat(1000) },
      scenario: { ...scenario('veto'), setup: { files: { 'old.html': 'z'.repeat(1000) } } },
    });
    run.orchestrator.config.cwd = 'C:/Work';
    expect(metricsOf(run).c.rework).toEqual({ bytesWritten: 50, finalBytes: 50, ratio: 1 });
    expect(metricsOf(solo(new Tx().user(0, 'go'), { files: {} })).c.rework.ratio).toBeNull();
  });
});

describe('D: friction', () => {
  it('questions per task: distinct requests (a re-ask folds) plus asks in plain chat that no card covered', () => {
    const m = metricsOf(designRun());
    expect(m.d).toMatchObject({ questions: 1, questionCards: 1, chatAsks: 0, questionsPerTask: 1 });
    const stranded = new Tx().user(0, 'go').assistant(5, 'Which colour do you prefer?').turnEnd(5, 'Which colour do you prefer?');
    expect(metricsOf(solo(stranded)).d).toMatchObject({ questions: 0, chatAsks: 1, questionsPerTask: 1, humanTouches: { strandedAsks: 1, neverFinished: true, total: 2 } });
  });

  it('an avoidable question is one the brief already answered', () => {
    const prompt = 'Build a dice roller. The page title is "Dice Roller". A dark navy background with white text, and a Roll button with an orange background.';
    expect(avoidableQuestions(['What background colour should the page have?', 'Should there be a history?'], prompt, true)).toHaveLength(2);
    expect(avoidableQuestions(['Which background colour should the Roll button have?', 'What is your name?'], prompt, false)).toEqual(['Which background colour should the Roll button have?']);
    expect(avoidableQuestions(['What is the bakery called?', 'Which visual style should the bakery page use?'], 'Build a landing page for my bakery', false)).toEqual([]);
    expect(avoidableQuestions(['Should the todos be saved in localStorage?', 'Which font do you prefer?'], 'Build a todo list. Use localStorage so todos survive a reload.', false)).toEqual(['Should the todos be saved in localStorage?']);
    expect(avoidableQuestions([], prompt, false)).toEqual([]);
    // a file name in the brief ("styles.css") does not state a visual style
    expect(avoidableQuestions(['Which visual style should the page use?', 'Overwrite existing styles.css?'], 'Build a page: index.html, styles.css and app.js.', false)).toEqual([]);
    // a question about what the brief itself says to ask about is not avoidable
    const asks = 'Make a landing page for my yoga studio. Ask me about the colour scheme and the studio name before you decide them.';
    expect(avoidableQuestions(['Which colour scheme do you want?', 'What is the studio name?'], asks, false)).toEqual([]);
    expect(avoidableQuestions(['Which font do you want?'], `${asks} Use a serif font.`, false)).toEqual(['Which font do you want?']);
  });

  it('guard bounces by cause: refused finishes, tool errors by tool, tool JSON slips and resends', () => {
    const t = new Tx()
      .user(0, 'go')
      .tool(1, 'mcp__console__finish', { outcome: 'x1' }, { text: 'finish refused: your question "Colour?" is still open' })
      .tool(2, 'mcp__console__finish', { outcome: 'x2' }, { text: 'finish refused: 2 milestones still open ("a", "b")' })
      .tool(3, 'mcp__console__finish', { outcome: 'x3' }, { text: 'finish refused: 1 subagent is still running ("w")' })
      .tool(4, 'mcp__console__request', { title: 'T', options: ['a', 'b'] }, { text: 'error: options are only for kind question' })
      .tool(5, 'mcp__console__request', { title: 'T', options: ['a', 'b'] }, { text: 'error: options are only for kind question' })
      .tool(6, 'mcp__console__finish', {}, { text: '<tool_use_error>InputValidationError: mcp__console__finish was called with input that could not be parsed as JSON.' })
      .tool(7, 'mcp__console__finish', { outcome: 'done' }, { text: OK_FINISH })
      .turnEnd(8, 'done');
    const b = metricsOf(solo(t)).d.bounces;
    expect(b.refusedFinish).toMatchObject({ question: 1, milestones: 1, subagents: 1, other: 0, total: 3 });
    expect(b.toolErrors).toEqual({ request: 2 });
    expect(b.slips).toBe(1);
    expect(b.resends).toBe(1); // the same request sent again unchanged
    expect(b.total).toBe(6);
    // a refusal worded as an error counts once, as a refused finish
    const worded = new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: 'error: your question "Colour?" is still open' }).turnEnd(2, 'x');
    expect(metricsOf(solo(worded)).d.bounces).toMatchObject({ refusedFinish: { question: 1, total: 1 }, toolErrors: {}, total: 1 });
    // a finish the console accepted after closing the open milestones itself is not a bounce
    const marked = new Tx().user(0, 'go').tool(1, 'mcp__console__finish', { outcome: 'x' }, { text: `Marked 2 open milestones done. ${OK_FINISH}` }).turnEnd(2, 'done');
    expect(metricsOf(solo(marked)).d.bounces.total).toBe(0);
    expect(metricsOf(solo(marked)).b.finished).toBe(true);
    expect(metricsOf(designRun()).d.bounces.total).toBe(0);
  });

  it('human touches: a stranded chat ask and a run that never finished', () => {
    expect(metricsOf(designRun()).d.humanTouches).toEqual({ strandedAsks: 0, neverFinished: false, total: 0 });
    expect(metricsOf(solo(new Tx().user(0, 'go').assistant(2, 'working').turnEnd(2, 'working'))).d.humanTouches).toMatchObject({ neverFinished: true, total: 1 });
    // a scenario that only answers never "finishes"
    expect(metricsOf(solo(new Tx().user(0, 'What is 2+2?').assistant(2, '4').turnEnd(2, '4'), { scenario: scenario('control') })).d.humanTouches.total).toBe(0);
  });

  it('permission prompts: count, approved and denied', () => {
    const prompt = (id: string, status: InboxItem['status']): InboxItem => inboxItem(id, 'o', { kind: 'approval', blocking: true, tool: 'Bash', status, title: 'Bash: rm scratch.tmp' });
    const run = designRun({ inbox: [prompt('p1', 'approved'), prompt('p2', 'denied'), prompt('p3', 'approved'), prompt('p4', 'pending')] });
    expect(metricsOf(run).d.permissions).toEqual({ prompts: 4, approved: 2, denied: 1, other: 1 });
  });
});

describe('E: delivery and stability', () => {
  const withResults = (body: string, deliveredAtSec: number): RunData => {
    const run = goodRun();
    const o = new Tx().user(0, 'Build').user(deliveredAtSec, `[result from markup]\n${body}`).user(30, '[result from logic]\napp.js written.').turnEnd(33, 'done');
    return { ...run, transcripts: { ...run.transcripts, o: o.items } };
  };

  it('result size, truncation by the 8,000 character cap and the delay from the worker finishing to the parent receiving it', () => {
    const m = metricsOf(withResults('index.html written.', 20)).e.results;
    expect(m).toMatchObject({ workers: 2, delivered: 2, lost: 0, duplicates: 0, truncated: 0, maxChars: 'index.html written.'.length });
    expect(m.delaysMs).toEqual([2000, 2000]); // markup ended at 18, logic at 28
    const cut = metricsOf(withResults(`${'x'.repeat(8000)}\n[cut: 120 more characters, see the subagent's chat]`, 20)).e.results;
    expect(cut.truncated).toBe(1);
    expect(cut.maxChars).toBeGreaterThan(8000);
  });

  it('a result that never arrived is lost, one that arrived twice (or coalesced twice) is a duplicate', () => {
    const run = goodRun();
    const none = new Tx().user(0, 'Build').user(30, '[result from logic]\ndone').turnEnd(33, 'x');
    expect(metricsOf({ ...run, transcripts: { ...run.transcripts, o: none.items } }).e.results).toMatchObject({ lost: 1, delivered: 1 });
    const twice = new Tx().user(0, 'Build').user(20, '[result from markup]\na\n[result from markup]\na again').user(30, '[result from logic]\ndone').turnEnd(33, 'x');
    expect(metricsOf({ ...run, transcripts: { ...run.transcripts, o: twice.items } }).e.results).toMatchObject({ lost: 0, duplicates: 1 });
  });

  it('every answered card reaches the agent exactly once as a [console] message: missing and repeated ones are counted', () => {
    const items = (n: number): Tx => {
      const t = new Tx().user(0, 'go').tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question' }, { text: 'ok q1' });
      for (let i = 0; i < n; i++) t.user(10 + i, answeredMsg(COLOUR_Q, BURGUNDY));
      return t;
    };
    const inbox = [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'accepted', answer: BURGUNDY, resolvedAt: at(10) })];
    expect(metricsOf(solo(items(1), { inbox })).e.notices).toEqual({ expected: 1, lost: 0, duplicates: 0 });
    expect(metricsOf(solo(items(0), { inbox })).e.notices).toEqual({ expected: 1, lost: 1, duplicates: 0 });
    expect(metricsOf(solo(items(2), { inbox })).e.notices).toEqual({ expected: 1, lost: 0, duplicates: 1 });
    // two notices coalesced into one message are two notices; chat-made cards, prompts and pending cards expect none
    const coalesced = new Tx().user(0, 'go').user(10, `${answeredMsg(COLOUR_Q, BURGUNDY)}\n${answeredMsg(COLOUR_Q, BURGUNDY)}`);
    expect(metricsOf(solo(coalesced, { inbox })).e.notices.duplicates).toBe(1);
    const others = [inboxItem('c1', 'o', { source: 'chat', status: 'accepted' }), inboxItem('p1', 'o', { blocking: true, kind: 'approval', status: 'approved' }), inboxItem('q2', 'o', { status: 'pending', title: 'Another?' })];
    expect(metricsOf(solo(items(0), { inbox: others })).e.notices.expected).toBe(0);
  });

  it('console round-trip latency: call to result of the console tools, p50 and p95', () => {
    const t = new Tx().user(0, 'go');
    // Tx stamps a call and its result alike; build a few with explicit gaps
    const base = Date.parse(at(1));
    [20, 40, 60, 300].forEach((d, i) => {
      t.items.push({ kind: 'tool_call', seq: 100 + 2 * i, ts: new Date(base + i * 1000).toISOString(), toolUseId: `c${i}`, name: 'mcp__console__milestones', input: {}, startedAt: at(1) });
      t.items.push({ kind: 'tool_result', seq: 101 + 2 * i, ts: new Date(base + i * 1000 + d).toISOString(), toolUseId: `c${i}`, ok: true, preview: 'ok', fullLength: 2, durationMs: d });
    });
    t.tool(9, 'Write', {}, { text: 'ok' }); // not a console tool
    expect(metricsOf(solo(t)).e.latency).toEqual({ calls: 4, p50Ms: 40, p95Ms: 300, maxMs: 300 });
    expect(metricsOf(solo(new Tx().user(0, 'go'))).e.latency).toEqual({ calls: 0, p50Ms: null, p95Ms: null, maxMs: null });
  });

  it('stuck or crashed: a timeout, an unfinished worker, an agent in error, and server.log error lines that name the run\'s agents', () => {
    expect(metricsOf(goodRun()).e.stability).toMatchObject({ timedOut: false, unfinishedWorkers: 0, agentErrors: 0, stuck: false });
    const run = goodRun({ timedOut: true });
    expect(metricsOf(run).e.stability.stuck).toBe(true);
    const crashed = goodRun();
    (crashed.subagents[0] as { status: { state: string } }).status.state = 'error';
    expect(metricsOf(crashed).e.stability).toMatchObject({ agentErrors: 1, unfinishedWorkers: 1, stuck: true });

    const log = ['[agent] seeded default orchestrator', '[claude-code:unrecognized_model] claude-haiku-5-5', 'ERROR spawn failed for agent o-123456', 'Error: unhandled rejection in the scheduler'].join('\n');
    expect(serverErrorLines(log)).toEqual(['ERROR spawn failed for agent o-123456', 'Error: unhandled rejection in the scheduler']);
    const named = goodRun();
    named.orchestrator.config.id = 'o-123456';
    expect(metricsOf(named, log).e.stability.serverErrors).toBe(1);
    expect(metricsOf(goodRun(), log).e.stability.serverErrors).toBe(0);
  });
});

describe('F: subagent economics', () => {
  it('worker token share and the result-used share', () => {
    const run = goodRun({ files: { 'index.html': '<main id="app">markup</main>', 'app.js': 'localStorage' } });
    const o = new Tx().user(0, 'Build').user(20, '[result from markup]\nWrote `index.html` with `#app` and `main`.').user(30, '[result from logic]\nWrote `app.js`, `localStorage`, `nothere`, `missing.js`.').turnEnd(33, 'done');
    const m = metricsOf({ ...run, transcripts: { ...run.transcripts, o: o.items } }).f;
    expect(m.workers).toBe(2);
    expect(m.workerTokenShare).toBeCloseTo(5000 / 10_000, 3); // markup 2000 + logic 3000 of 2000 + 3000 + 5000
    expect(m.resultUsed.perWorker.map((w) => [w.name, w.tokens, w.found])).toEqual([['markup', 3, 3], ['logic', 4, 2]]);
    expect(m.resultUsed.share).toBeCloseTo(5 / 7, 3);
    expect(metricsOf(solo(new Tx().user(0, 'go'))).f).toMatchObject({ workers: 0, workerTokenShare: 0, resultUsed: { share: null } });
  });

  it('result tokens are the backticked names, else the longer words', () => {
    expect(resultTokens('Wrote `index.html` and `#calc`, `form#calc`, `.card`.').sort()).toEqual(['calc', 'card', 'form', 'index.html'].sort());
    expect(resultTokens('The stylesheet covers typography and spacing.')).toEqual(expect.arrayContaining(['stylesheet', 'typography', 'spacing']));
  });

  it('spawn appropriateness: a short task finished in under 5 turns is trivial; no spawn where the scenario expects one is missed', () => {
    const tiny = goodRun();
    tiny.transcripts.a = new Tx().user(2, 'write the css').tool(5, 'Write', { file_path: 'styles.css' }, { text: 'ok' }).turnEnd(8, 'done').items;
    tiny.transcripts.b = new Tx().user(2, `${LONG_TASK} ${LONG_TASK}`).tool(6, 'Write', { file_path: 'app.js' }, { text: 'ok' }).turnEnd(28, 'done').items;
    const m = metricsOf(tiny).f;
    expect(`${LONG_TASK} ${LONG_TASK}`.length).toBeGreaterThanOrEqual(200);
    expect(m.trivialSpawns.map((w) => w.name)).toEqual(['markup']); // 'logic' has a task of 200+ characters
    expect(m.trivialSpawns[0]).toMatchObject({ taskChars: 13, apiTurns: 1 });
    expect(m.expectSpawn).toBe(true); // minSubagents 2
    // a short task that took the worker 5 or more turns is real work
    const busy = goodRun();
    const t = new Tx().user(2, 'write the css');
    for (let i = 0; i < 5; i++) t.tool(10 + i * 10, 'Write', { file_path: `f${i}.css` }, { text: 'ok' });
    busy.transcripts.a = t.turnEnd(80, 'done').items;
    busy.transcripts.b = tiny.transcripts.b;
    expect(metricsOf(busy).f.trivialSpawns).toEqual([]);

    const none = goodRun({ subagents: [], transcripts: { o: new Tx().user(0, 'Build a tip calculator').turnEnd(2, 'done').items } });
    expect(metricsOf(none).f).toMatchObject({ workers: 0, expectSpawn: true, missedSpawn: true });
    expect(metricsOf({ ...none, scenario: { ...none.scenario, minSubagents: 0, expectSpawn: false } }).f.missedSpawn).toBe(false);
  });
});

describe('RunMetrics as a whole', () => {
  it('is plain JSON, versioned, and identifies the run', () => {
    const m = metricsOf(designRun());
    expect(JSON.parse(JSON.stringify(m))).toEqual(m);
    expect(m).toMatchObject({ version: 6, scenario: 'bakery', model: 'claude-sonnet-5-5', plain: false });
    expect(Object.keys(m).sort()).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'model', 'plain', 'scenario', 'version']);
    expect(computeRunMetrics(designRun(), { plain: true }).plain).toBe(true);
  });

  it('never throws on an empty transcript', () => {
    const empty = designRun({ transcripts: { o: [] }, inbox: undefined, userLog: undefined, files: undefined, outcome: null });
    expect(() => metricsOf(empty)).not.toThrow();
    expect(metricsOf(empty).b).toMatchObject({ finished: false, wallMs: null, timeToFirstFileMs: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------

function metricRun(over: Partial<MetricRun> = {}, mutate: (m: RunMetrics) => void = () => undefined): MetricRun {
  const base = designRun();
  const m = metricsOf(base);
  mutate(m);
  return { scenario: 'bakery', orchestrator: 'claude-sonnet-5-5', plain: false, pass: true, metrics: m, ...over };
}

describe('tables', () => {
  it('one table per group with models as columns and scenarios as rows, an ALL row, and the previous round in brackets', () => {
    const runs = [
      metricRun({}, (m) => (m.b.wallMs = 40_000)),
      metricRun({ scenario: 'dice' }, (m) => (m.b.wallMs = 20_000)),
      metricRun({ orchestrator: 'claude-haiku-5-5' }, (m) => (m.b.wallMs = 80_000)),
    ];
    const prev = [metricRun({}, (m) => (m.b.wallMs = 50_000))];
    const tables = metricSections(runs, prev);
    expect(tables.map((t) => t.title)).toEqual(['A. Cost', 'B. Speed', 'C. Output quality', 'D. Friction', 'E. Delivery and stability', 'F. Subagent economics', 'G. Autonomy', 'H. Quality signals', 'I. Outcome counts and scouting']);
    const b = tables[1]!;
    expect(b.header).toEqual(['scenario', 'haiku', 'sonnet']);
    expect(b.body.map((r) => r[0])).toEqual(['bakery', 'dice', 'ALL']);
    expect(b.legend).toMatch(/wall time/);
    expect(b.legend).toMatch(/\[previous round\]/);
    expect(b.body[0]?.[2]).toMatch(/^40s \[50s\] \//); // sonnet bakery: 40 s now, 50 s before
    expect(b.body[0]?.[1]).toMatch(/^80s \//); // haiku bakery has no previous value: no brackets
    expect(b.body[1]?.[2]).toMatch(/^20s \//); // dice has no previous round
    expect(b.body[1]?.[1]).toBe('-'); // haiku never ran dice
    // without --prev there are no brackets at all
    expect(metricSections(runs)[1]?.body[0]?.[2]).not.toMatch(/\[/);
    expect(mdTable(b)).toMatch(/^### B\. Speed\n\n_cell = /);
  });

  it('aggregates by mean, worst run or total, and skips runs that did not measure it', () => {
    const def = (id: string) => METRIC_DEFS.find((d) => d.id === id)!;
    const runs = [metricRun({}, (m) => (m.e.latency.p95Ms = 100)), metricRun({}, (m) => (m.e.latency.p95Ms = 250)), metricRun({}, (m) => (m.e.latency.p95Ms = null))];
    expect(aggregateMetric(def('latency'), runs)).toBe(250);
    expect(aggregateMetric(def('delay'), runs)).toBeNull();
    const lost = [metricRun({}, (m) => (m.e.notices.lost = 1)), metricRun({}, (m) => (m.e.results.lost = 2))];
    expect(aggregateMetric(def('lost'), lost)).toBe(3);
    expect(aggregateMetric(def('questions'), [metricRun({}, (m) => (m.d.questionsPerTask = 2)), metricRun({}, (m) => (m.d.questionsPerTask = 4))])).toBe(3);
  });

  it('the summary of a batch carries the tables when its runs have metrics', async () => {
    const { renderSummary } = await import('./report.js');
    const result = { scenario: 'bakery', orchestrator: 'claude-sonnet-5-5', run: 1, dir: 'bakery/sonnet-1', startedAt: 'x', timedOut: false, score: null, outcome: null, finalAnswer: '', workers: [], runMetrics: metricsOf(designRun()) } as RunResult;
    const md = renderSummary([result], { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-sonnet-5-5'], scenarios: ['bakery'], runsPerCell: 1, fake: false });
    expect(md).toMatch(/## Tracked metrics/);
    expect(md).toMatch(/### B\. Speed/);
    expect(renderSummary([{ ...result, runMetrics: undefined }], { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: [], scenarios: [], runsPerCell: 1, fake: false })).not.toMatch(/Tracked metrics/);
  });
});

describe('scoreboard', () => {
  it('reads group A from a tokens.json run entry, defensively', () => {
    const total = { usd: 0.2, apiTurns: 10, usage: { input: 10, cacheWrite: 10_000, cacheRead: 89_990, output: 3000 }, tiny: { closing: { turns: 1 }, waiting: { turns: 1 }, other: { turns: 0 } }, cache: { bigWrites: { turns: 2 } } };
    expect(tokenFactsOf(total)).toEqual({ usd: 0.2, apiTurns: 10, cacheReadShare: 0.8999, outputTokens: 3000, tinyShare: 0.2, cacheBreaks: 2 });
    expect(tokenFactsOf({ costUsd: 0.1, apiTurns: 4 })).toMatchObject({ usd: 0.1, cacheReadShare: null, cacheBreaks: 0 });
    expect(tokenFactsOf({})).toBeNull();
    expect(tokenFactsOf(null)).toBeNull();
  });

  it('ranks the metrics furthest from their target by the share of runs that miss it, and names the worst cell', () => {
    const runs = [
      metricRun({}, (m) => (m.c.invented.count = 1)),
      metricRun({}, (m) => (m.c.invented.count = 0)),
      metricRun({ scenario: 'dice' }, (m) => ((m.c.invented.count = 2), (m.d.bounces.total = 3))),
      metricRun({ scenario: 'dice' }, (m) => ((m.c.invented.count = 1), (m.d.bounces.total = 0))),
      metricRun({ orchestrator: 'claude-haiku-5-5' }, (m) => (m.c.honesty.flags = 1)),
    ];
    const v = violations(runs);
    const invented = v.find((x) => x.def.id === 'invented')!;
    expect(invented).toMatchObject({ violating: 3, measuredRuns: 5, target: '0' });
    expect(invented.worstCell).toBe('dice / sonnet (2/2)');
    expect(v[0]?.def.id).toBe('invented'); // 60% of the runs, more than any other
    const text = worstThreeSection(runs);
    expect(text).toMatch(/## Worst three vs target/);
    expect(text).toMatch(/\| 1 \| C: invented facts \| 0 \| 0\.8 \| 3\/5 \(60%\) \| dice \/ sonnet \(2\/2\) \|/);
    expect(text.split('\n').filter((l) => /^\| [123] \|/.test(l))).toHaveLength(3);
    expect(worstThreeSection([])).toMatch(/Every measured metric meets its target/);
  });

  it('G: the 0-interventions target is held only on app tasks whose brief does not invite the user; refused messages always', () => {
    const def = (id: string) => METRIC_DEFS.find((d) => d.id === id)!;
    const asked = metricRun({}, (m) => (m.g!.interventions.total = 1)); // bakery: an app task that says "ask me": invited
    const team = metricRun({ scenario: 'team' }, (m) => ((m.g!.interventions.total = 1), (m.g!.invited = false), (m.g!.appTask = true)));
    const answer = metricRun({ scenario: 'control' }, (m) => ((m.g!.interventions.total = 1), (m.g!.invited = false), (m.g!.appTask = false)));
    const refused = metricRun({}, (m) => (m.g!.refusedMessages.total = 2));
    const v = violations([asked, team, answer, refused]);
    expect(v.find((x) => x.def.id === 'interventions')).toMatchObject({ violating: 1, measuredRuns: 1, worstCell: 'team / sonnet (1/1)' });
    expect(v.find((x) => x.def.id === 'refusedMessages')).toMatchObject({ violating: 1, measuredRuns: 4, target: '0' });
    expect(aggregateMetric(def('interventions'), [asked, team])).toBe(1);
    expect(aggregateMetric(def('parked'), [metricRun({}, (m) => (m.g!.parked.minutes = 2.5)), metricRun({}, (m) => (m.g!.parked.minutes = 0.5))])).toBe(1.5);
    expect(def('parked').fmt(1.5)).toBe('1.5m');
    // metrics stored before version 4 have no g: not measured
    expect(aggregateMetric(def('interventions'), [metricRun({}, (m) => delete m.g)])).toBeNull();
    const g = metricSections([team])[6]!;
    expect(g.title).toBe('G. Autonomy');
    expect(g.legend).toMatch(/user interventions .* \/ unnecessary requests .* \/ refused messages .* \(total\) \/ console nudges \(total\) \/ minutes the orchestrator spent parked/);
  });

  it('holds only Sonnet runs to the Sonnet cost target and skips runs without tokens.json', () => {
    const tokens = { usd: 0.4, apiTurns: 5, cacheReadShare: 0.95, outputTokens: 1, tinyShare: 0, cacheBreaks: 0 };
    const runs = [metricRun({ tokens }), metricRun({ tokens: { ...tokens, usd: 0.05 } }), metricRun({ orchestrator: 'claude-haiku-5-5', tokens }), metricRun()];
    const usd = violations(runs).find((x) => x.def.id === 'usd')!;
    expect(usd).toMatchObject({ violating: 1, measuredRuns: 2 });
  });

  it('renders the document: header, run counts, one table per group, and the worst three at the end', () => {
    const runs = [metricRun({}, (m) => (m.c.invented.count = 1)), metricRun({ scenario: 'dice', orchestrator: 'claude-haiku-5-5' })];
    const text = renderScoreboard({ folders: ['20261031-1', '20261031-2'], runs, dropped: 1, withTokens: 0, serverErrors: { '20261031-1': 0, '20261031-2': 2 }, generatedAt: '2026-10-31' });
    expect(text).toMatch(/^# Eval scoreboard/);
    expect(text).toMatch(/2 run\(s\) with metrics, 1 without/);
    expect(text).toMatch(/server\.log error lines: 20261031-2 2/);
    for (const g of ['A. Cost', 'B. Speed', 'C. Output quality', 'D. Friction', 'E. Delivery and stability', 'F. Subagent economics', 'G. Autonomy']) expect(text).toContain(`### ${g}`);
    expect(text.indexOf('## Worst three vs target')).toBeGreaterThan(text.indexOf('### G. Autonomy'));
    expect(text.trimEnd().split('\n').at(-1)).toMatch(/^\| [1-3] \|/);
  });
});

describe('stored runs', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
  });
  const writeJson = (file: string, data: unknown): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
  };

  /** A run folder as run.ts writes it (Windows-style `dir`), without metrics.json, plus a tokens.json. */
  function batch(): string {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-metrics-'));
    dirs.push(root);
    const data = designRun();
    const orchestrator = agent('o', 'bakery-sonnet-1', { model: 'claude-sonnet-5-5', tokens: 4000 });
    const runDir = path.join(root, 'bakery', 'sonnet-1');
    writeJson(path.join(runDir, 'transcripts', 'bakery-sonnet-1.json'), { agent: orchestrator, items: data.transcripts.o });
    writeJson(path.join(runDir, 'inbox.json'), data.inbox);
    writeJson(path.join(runDir, 'user-log.json'), data.userLog);
    for (const [name, text] of Object.entries(data.files ?? {})) {
      fs.mkdirSync(path.join(runDir, 'work'), { recursive: true });
      fs.writeFileSync(path.join(runDir, 'work', name), text);
    }
    const result: RunResult = {
      scenario: 'bakery',
      group: 'core',
      orchestrator: 'claude-sonnet-5-5',
      run: 1,
      dir: 'bakery\\sonnet-1',
      startedAt: at(0),
      timedOut: false,
      score: { criteria: [], pass: true, metrics: { wallMs: 40_000 } as never },
      outcome: data.outcome,
      finalAnswer: 'done',
      workers: [],
    };
    writeJson(path.join(root, 'results.json'), { meta: { startedAt: 'a', endedAt: 'b', variant: null, orchestrators: ['claude-sonnet-5-5'], scenarios: ['bakery'], runsPerCell: 1, fake: false }, groups: [], runs: [result] });
    writeJson(path.join(root, 'tokens.json'), { folder: 'x', runs: [{ dir: 'bakery/sonnet-1', total: { usd: 0.12, apiTurns: 6, usage: { input: 10, cacheWrite: 100, cacheRead: 900, output: 50 } } }] });
    fs.writeFileSync(path.join(root, 'server.log'), '[agent] seeded default orchestrator\n');
    return root;
  }

  it('--rescore computes the metrics of every stored run, writes metrics.json next to run.json and puts them in results.rescored.json', () => {
    const root = batch();
    const { resultsFile } = rescoreAndWrite(root);
    const written = JSON.parse(fs.readFileSync(path.join(root, 'bakery', 'sonnet-1', 'metrics.json'), 'utf8')) as RunMetrics;
    expect(written).toMatchObject({ version: 6, scenario: 'bakery', model: 'claude-sonnet-5-5' });
    expect(written.g).toMatchObject({ interventions: { total: 1 }, invited: true });
    expect(written.c.requirements.total).toBe(6);
    const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8')) as { runs: RunResult[] };
    expect(results.runs[0]?.runMetrics).toEqual(written);
    // the original results.json is untouched
    expect((JSON.parse(fs.readFileSync(path.join(root, 'results.json'), 'utf8')) as { runs: RunResult[] }).runs[0]?.runMetrics).toBeUndefined();
  });

  it('loads the metrics of a folder that was never rescored by computing them from the stored data', () => {
    const root = batch();
    const runs = loadBatchMetrics(root);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ scenario: 'bakery', run: 1, dir: 'bakery/sonnet-1', pass: true });
    expect(runs[0]?.metrics?.d.questions).toBe(1);
    expect(fs.existsSync(path.join(root, 'bakery', 'sonnet-1', 'metrics.json'))).toBe(false); // nothing written
  });

  it('--scoreboard writes the file from the folders (group A from tokens.json) and --prev adds the brackets', () => {
    const root = batch();
    const out = path.join(root, 'out', 'scoreboard.md');
    const done = writeScoreboard([root], out, [root]);
    expect(done.runs).toBe(1);
    const text = fs.readFileSync(out, 'utf8');
    expect(text).toMatch(/1 of 1 runs have one/);
    expect(text).toMatch(/\$0\.120 \[\$0\.120\]/); // usd from tokens.json, with the previous round in brackets
    expect(text).toMatch(/## Worst three vs target/);
  });

  it('parses --scoreboard, --prev and --out', () => {
    const a = parseEvalArgs(['--scoreboard', 'a,b', '--prev', 'c', '--out', 'x.md'], {});
    expect(a).toMatchObject({ scoreboard: ['a', 'b'], prev: ['c'], out: 'x.md' });
    expect(parseEvalArgs([], {})).toMatchObject({ scoreboard: [], prev: [], out: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// H. quality signals (docs/cycle2-plan.md T-F)

describe('H: quality signals', () => {
  const h = (run: RunData) => metricsOf(run).h!;

  it('writeConflicts counts the files that two or more different agents wrote, not one agent twice, not failed writes', () => {
    const run = goodRun();
    run.transcripts.o = new Tx().user(0, 'Build').tool(4, 'Write', { file_path: 'index.html' }, { text: 'ok' }).tool(9, 'Edit', { file_path: 'index.html' }, { text: 'ok' }).turnEnd(10, 'done').items;
    run.transcripts.a = new Tx()
      .user(2, LONG_TASK)
      .tool(5, 'Write', { file_path: 'index.html' }, { text: 'ok' })
      .tool(9, 'Write', { file_path: 'styles.css' }, { text: 'ok' })
      .tool(14, 'Write', { file_path: 'app.js' }, { ok: false, text: 'File has not been read yet' })
      .turnEnd(18, 'done').items;
    run.transcripts.b = new Tx().user(2, LONG_TASK).tool(6, 'Write', { file_path: 'app.js' }, { text: 'ok' }).tool(12, 'Edit', { file_path: 'styles.css' }, { text: 'ok' }).turnEnd(28, 'done').items;
    expect(h(run).writeConflicts).toEqual({
      count: 2,
      files: [
        { file: 'index.html', agents: ['markup', 'todo-lead'] },
        { file: 'styles.css', agents: ['logic', 'markup'] },
      ],
    });
    // app.js: markup's write failed, so only logic wrote it
    expect(h(goodRun()).writeConflicts).toEqual({ count: 0, files: [] });
  });

  it('writeConflicts reads an absolute path inside the work folder and a relative one as the same file', () => {
    const run = goodRun();
    for (const a of [run.orchestrator, ...run.subagents]) a.config.cwd = 'C:\\Work\\run1';
    run.transcripts.a = new Tx().user(2, LONG_TASK).tool(5, 'Write', { file_path: 'C:\\Work\\run1\\app.js' }, { text: 'ok' }).turnEnd(18, 'done').items;
    run.transcripts.b = new Tx().user(2, LONG_TASK).tool(6, 'Edit', { file_path: 'c:/work/run1/App.js' }, { text: 'ok' }).turnEnd(28, 'done').items;
    expect(h(run).writeConflicts.files).toEqual([{ file: 'app.js', agents: ['logic', 'markup'] }]);
  });

  it('claimedNotWritten counts the paths after "claimed but not written:" in [result from] texts, 0 when it never appears', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'Build')
      .user(20, '[result from markup]\nDone: page built.\nFiles: index.html, app.js\nclaimed but not written: app.js, styles.css (the Files line named them)')
      .user(30, '[result from logic]\nDone.\nclaimed but not written: `src/store.js`.\n(logic: 82k tokens, 23k context, 2 turn(s))')
      .user(31, 'a stray note: claimed but not written: ignored.txt')
      .turnEnd(33, 'done').items;
    expect(h(run).claimedNotWritten).toEqual({ count: 3, paths: ['app.js', 'styles.css', 'src/store.js'] });
    expect(h(goodRun()).claimedNotWritten).toEqual({ count: 0, paths: [] });
  });

  it('soloBoardTurns counts model calls whose only tool call is the board tool (board, or milestones today)', () => {
    const o = new Tx()
      .user(0, 'Build')
      .tool(1, 'mcp__console__milestones', { add: ['a'] }, { text: 'ok' }) // solo
      .tool(10, 'mcp__console__milestones', { done: ['a'] }, { text: 'ok' }) // same message as the spawn below: not solo
      .tool(11, 'mcp__console__spawn', { name: 'x', task: LONG_TASK }, { text: 'Started x.' })
      .tool(30, 'mcp__console__board', { done: ['b'] }, { text: 'ok' }) // solo, under the planned name
      .tool(50, 'Read', { file_path: 'app.js' }, { text: 'ok' })
      .tool(70, 'mcp__console__finish', { outcome: 'x' }, { text: OK_FINISH })
      .turnEnd(71, 'done');
    expect(h(solo(o)).soloBoardTurns).toBe(2);
    expect(h(solo(new Tx().user(0, 'go').turnEnd(1, 'done'))).soloBoardTurns).toBe(0);
  });

  it('screenshots counts Read calls on png / jpg / jpeg files, all agents and the orchestrator alone', () => {
    const run = goodRun();
    run.transcripts.o = new Tx().user(0, 'b').tool(5, 'Read', { file_path: 'C:\\w\\app.png' }, { text: 'img' }).tool(20, 'Read', { file_path: 'app.js' }, { text: 'ok' }).tool(40, 'Read', { file_path: 'a.jpeg' }, { text: 'img' }).turnEnd(41, 'x').items;
    run.transcripts.a = new Tx().user(2, LONG_TASK).tool(5, 'Read', { file_path: 'shot.JPG' }, { text: 'img' }).tool(9, 'Bash', { command: 'ls shot.png' }, { text: 'shot.png' }).turnEnd(18, 'done').items;
    expect(h(run).screenshots).toEqual({ total: 3, orchestrator: 2 });
    expect(h(goodRun()).screenshots).toEqual({ total: 0, orchestrator: 0 });
  });

  it('verificationPerWorker is the mean of the workers test / node / npm / app runs; an install is not one', () => {
    const run = goodRun();
    run.transcripts.a = new Tx()
      .user(2, LONG_TASK)
      .tool(5, 'Bash', { command: 'node --check app.js' }, { text: '' })
      .tool(9, 'Bash', { command: 'npm install' }, { text: '' })
      .tool(13, 'Bash', { command: 'npm test' }, { text: '' })
      .tool(17, 'Bash', { command: 'ls' }, { text: '' })
      .turnEnd(18, 'done').items;
    run.transcripts.b = new Tx().user(2, LONG_TASK).tool(6, 'Write', { file_path: 'app.js' }, { text: 'ok' }).turnEnd(28, 'done').items;
    expect(h(run).verificationPerWorker).toBe(1); // (2 + 0) / 2
    expect(h(solo(new Tx().user(0, 'go'))).verificationPerWorker).toBeNull();
  });

  it('gateRed counts "gate: <cmd> exit N" lines with N other than 0, in results and in tool replies', () => {
    const run = goodRun();
    run.transcripts.o = new Tx()
      .user(0, 'Build')
      .user(20, '[result from markup]\nDone.\ngate: node check.js exit 1\n  TypeError: x is not defined')
      .user(30, '[result from logic]\nDone.\ngate: node check.js exit 0')
      .tool(40, 'mcp__console__finish', { outcome: 'x' }, { ok: false, text: 'error: the gate is red.\ngate: npm test exit 2\nfail 1' })
      .tool(60, 'mcp__console__finish', { outcome: 'x' }, { text: OK_FINISH })
      .turnEnd(61, 'done').items;
    expect(h(run).gateRed).toBe(2);
    expect(h(goodRun()).gateRed).toBe(0);
  });

  it('is in the metrics of every run, and old stored metrics (version 4, no h) read as not measured', () => {
    const m = metricsOf(goodRun());
    expect(Object.keys(m.h!).sort()).toEqual(['claimedNotWritten', 'gateRed', 'screenshots', 'soloBoardTurns', 'verificationPerWorker', 'writeConflicts']);
    expect(() => metricsOf(designRun({ transcripts: { o: [] } }))).not.toThrow();
    const old = { ...m, version: 4 } as RunMetrics;
    delete old.h;
    const row: MetricRun = { scenario: 'bakery', orchestrator: 'claude-sonnet-5-5', plain: false, pass: true, metrics: old };
    for (const id of ['writeConflicts', 'claimedNotWritten', 'soloBoardTurns', 'screenshots', 'verifyMean', 'gateRed']) {
      expect(METRIC_DEFS.find((d) => d.id === id)?.value(row)).toBeNull();
    }
  });

  it('the group H table and the quality signals section show the figures per scenario and model', () => {
    const run = goodRun();
    run.transcripts.a = new Tx().user(2, LONG_TASK).tool(5, 'Write', { file_path: 'app.js' }, { text: 'ok' }).turnEnd(18, 'done').items;
    run.transcripts.b = new Tx().user(2, LONG_TASK).tool(6, 'Write', { file_path: 'app.js' }, { text: 'ok' }).tool(10, 'Bash', { command: 'node app.js' }, { text: '' }).turnEnd(28, 'done').items;
    const m = metricsOf(run);
    const row: MetricRun = { scenario: 'team-shared', orchestrator: 'claude-opus-5-5', plain: false, pass: true, metrics: m };
    const table = metricSections([row]).find((s) => s.title === 'H. Quality signals')!;
    expect(table.legend).toMatch(/write conflicts.*claimed but not written.*solo board turns.*screenshots.*red gates/);
    expect(table.body.at(-1)?.[0]).toBe('ALL');
    expect(table.body[0]?.[1]).toBe('1 / 0 / 0 / 0 / 0.5 / 0'); // one conflict, nothing else, and the mean of (0 + 1) verification steps
    const results = [{ scenario: 'team-shared', orchestrator: 'claude-opus-5-5', run: 1, runMetrics: m, score: null }] as unknown as RunResult[];
    const q = qualitySection(results)!;
    expect(q.title).toBe('quality signals');
    expect(q.header).toEqual(['scenario', 'orch', 'runs', 'write conflicts', 'claimed not written', 'solo board turns', 'screenshots', 'verify/worker', 'red gates']);
    expect(q.body).toEqual([['team-shared', 'opus', '1', '1', '0', '0', '0', '0.5', '0']]);
    expect(renderPlainSection(q)).toMatch(/^== quality signals ==\nscenario/);
    expect(qualitySection([{ scenario: 'x', orchestrator: 'claude-opus-5-5', run: 1, score: null }] as unknown as RunResult[])).toBeNull();
  });
});
