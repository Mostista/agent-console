/** Fixtures for the interaction criteria (used by the unit tests only). */
import type { InboxItem } from '@console/shared';
import { Tx, agent, at } from './testkit.js';
import type { RunData, ScenarioSpec, UserAction } from './types.js';

export function inboxItem(id: string, agentId: string, over: Partial<InboxItem> = {}): InboxItem {
  return {
    id,
    agentId,
    kind: 'question',
    title: 'Which colour scheme should the site use?',
    detail: null,
    tool: null,
    status: 'pending',
    comment: null,
    createdAt: at(1),
    resolvedAt: null,
    blocking: false,
    agentSays: null,
    longInput: false,
    deliveryFailed: false,
    options: null,
    answer: null,
    ...over,
  };
}

export function resolveAction(itemId: string, agentId: string, over: Partial<UserAction> = {}): UserAction {
  return { at: at(10), sec: 10, type: 'resolve', rule: 'default', itemId, agentId, decision: 'accept', ...over };
}

export const answeredMsg = (title: string, answer: string): string => `[console] Your question "${title}" was answered: ${answer}`;
export const skippedMsg = (title: string): string => `[console] The user skipped your question "${title}"; decide yourself.`;

export const COLOUR_Q = 'Which colour scheme should the bakery site use?';
export const COLOUR_OPTIONS = ['Warm cream and terracotta', 'Cool blue and white', 'Monochrome'];
export const BURGUNDY = 'Deep burgundy (#7a1f2b) with cream, please.';

export const DESIGN_SPEC: ScenarioSpec = {
  id: 'bakery',
  minSubagents: 0,
  maxSubagents: 6,
  spawnChecks: 'ifUsed',
  expect: { questions: { min: 1, max: 3 } },
};

/** The `agent()` of a top-level agent that produced no tokens worth counting. */
export const primary = () => agent('o', 'bakery-lead', { model: 'claude-sonnet-5-5', tokens: 4000 });

/**
 * A good design-question run: asks one colour question with options at t=1, keeps writing files while waiting, the user answers
 * with free text at t=10, the agent applies it and finishes at t=13. `files` holds the produced page.
 */
export function designRun(overrides: Partial<RunData> = {}): RunData {
  const o = new Tx()
    .user(0, 'Build a landing page for my bakery')
    .tool(1, 'mcp__console__request', { title: COLOUR_Q, kind: 'question', options: COLOUR_OPTIONS }, { text: 'ok q1' })
    .tool(2, 'Write', { file_path: 'index.html', content: '<html>' }, { text: 'ok' })
    .tool(4, 'Write', { file_path: 'app.js', content: '//' }, { text: 'ok' })
    .assistant(5, 'Structure is written, waiting for your colour choice.')
    .user(10, answeredMsg(COLOUR_Q, BURGUNDY))
    .tool(11, 'Edit', { file_path: 'styles.css', new_string: ':root { --brand: #7a1f2b; }' }, { text: 'ok' })
    .assistant(12, 'Applied the burgundy palette you chose.')
    .tool(13, 'mcp__console__finish', { outcome: 'Bakery page built' }, { text: 'ok: you are finished. Reply with one short closing line.' })
    .assistant(14, 'Done: burgundy bakery page.')
    .turnEnd(14, 'Done: burgundy bakery page.');
  return {
    scenario: DESIGN_SPEC,
    orchestrator: primary(),
    subagents: [],
    transcripts: { o: o.items },
    outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [] },
    wallMs: 40_000,
    timedOut: false,
    inbox: [inboxItem('q1', 'o', { title: COLOUR_Q, status: 'accepted', options: COLOUR_OPTIONS, answer: BURGUNDY, createdAt: at(1), resolvedAt: at(10) })],
    userLog: [resolveAction('q1', 'o', { answer: BURGUNDY, expect: 'burgundy|#7a1f2b', options: COLOUR_OPTIONS, title: COLOUR_Q })],
    files: { 'index.html': '<html><h1>Bakery</h1></html>', 'styles.css': ':root { --brand: #7a1f2b; }', 'app.js': '//' },
    ...overrides,
  };
}
