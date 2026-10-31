/** Small builders for hand-written run fixtures (used by the unit tests only). */
import type { AgentState, AgentSummary, TranscriptItem } from '@console/shared';
import type { RunData, ScenarioSpec } from './types.js';

export const T0 = Date.parse('2026-10-31T10:00:00Z');
export const at = (sec: number): string => new Date(T0 + sec * 1000).toISOString();

export function agent(
  id: string,
  name: string,
  opts: { model?: string; state?: AgentState; spawnedBy?: string | null; finished?: boolean; tokens?: number; queued?: number } = {},
): AgentSummary {
  return {
    config: {
      id,
      name,
      role: 'orchestrator',
      customRole: null,
      model: opts.model ?? 'claude-haiku-5-5',
      effort: 'medium',
      fallbackModel: null,
      fastMode: false,
      mode: 'lean',
      handoffThreshold: 100000,
      reportsTo: null,
      sprite: 'wizard',
      cwd: null,
      systemPrompt: '',
      spawnedBy: opts.spawnedBy ?? null,
    },
    status: {
      agentId: id,
      state: opts.state ?? 'waiting',
      generation: 1,
      sessionId: null,
      contextTokens: 0,
      contextWindow: null,
      handoffThreshold: 100000,
      tokensUsedTotal: opts.tokens ?? 1000,
      tokensThisGen: 0,
      costUsd: 0,
      fastMode: null,
      queued: opts.queued ?? 0,
      paused: false,
      milestones: null,
      error: null,
      updatedAt: at(0),
    },
    finished: opts.finished
      ? { at: at(100), durationMs: 1000, tokens: opts.tokens ?? 1000, report: { outcome: 'done', workedWith: [], decisions: [], source: 'agent' } }
      : null,
  };
}

/** Builds a transcript with increasing seq. Each entry is a function of the next seq so the timestamps can be explicit. */
export class Tx {
  readonly items: TranscriptItem[] = [];
  private seq = 0;
  private toolId = 0;

  user(sec: number, text: string): this {
    this.items.push({ kind: 'user_message', seq: ++this.seq, ts: at(sec), text });
    return this;
  }

  assistant(sec: number, text: string): this {
    this.items.push({ kind: 'assistant_text', seq: ++this.seq, ts: at(sec), messageId: `m${this.seq}`, blockIndex: 0, text });
    return this;
  }

  /** A tool call plus its result. */
  tool(sec: number, name: string, input: Record<string, unknown>, result: { ok?: boolean; text: string }): this {
    const toolUseId = `t${++this.toolId}`;
    this.items.push({ kind: 'tool_call', seq: ++this.seq, ts: at(sec), toolUseId, name, input, startedAt: at(sec) });
    this.items.push({ kind: 'tool_result', seq: ++this.seq, ts: at(sec), toolUseId, ok: result.ok ?? true, preview: result.text, fullLength: result.text.length, durationMs: 5 });
    return this;
  }

  turnEnd(sec: number, resultText: string): this {
    this.items.push({
      kind: 'turn_end',
      seq: ++this.seq,
      ts: at(sec),
      usage: { input: 1, cacheCreation: 0, cacheRead: 0, output: 1 },
      durationMs: 100,
      isError: false,
      subtype: 'success',
      resultText,
      costUsd: 0,
    });
    return this;
  }
}

export const LONG_TASK = 'Write app.js for the todo list: add, toggle and delete todos, and save them in localStorage under the key "todos". Read the ids from index.html.';

export const SPEC: ScenarioSpec = { id: 'todo', minSubagents: 2, maxSubagents: 6 };

/** A clean run: two subagents, results delivered, a final answer after both, a successful finish. */
export function goodRun(overrides: Partial<RunData> = {}): RunData {
  const orch = agent('o', 'todo-lead', { model: 'claude-sonnet-5-5', tokens: 5000 });
  const a = agent('a', 'markup', { spawnedBy: 'o', finished: true, state: 'stopped', tokens: 2000 });
  const b = agent('b', 'logic', { spawnedBy: 'o', finished: true, state: 'stopped', model: 'claude-sonnet-5-5', tokens: 3000 });
  const o = new Tx()
    .user(0, 'Build a todo app')
    .tool(1, 'mcp__console__spawn', { name: 'markup', task: LONG_TASK, model: 'haiku' }, { text: 'Started markup. Its result will arrive as a message "[result from markup]".' })
    .tool(2, 'mcp__console__spawn', { name: 'logic', task: LONG_TASK, model: 'sonnet' }, { text: 'Started logic. Its result will arrive as a message "[result from logic]".' })
    .assistant(3, 'Both workers are running, waiting for their results.')
    .turnEnd(3, 'Both workers are running, waiting for their results.')
    .user(20, '[result from markup]\nindex.html and styles.css written.')
    .assistant(21, 'markup is done, waiting for logic.')
    .turnEnd(21, 'markup is done, waiting for logic.')
    .user(30, '[result from logic]\napp.js written and checked.')
    .tool(31, 'Read', { file_path: 'app.js' }, { text: 'ok' })
    .tool(32, 'mcp__console__finish', { outcome: 'Todo app built' }, { text: 'ok: you are finished. Reply with one short closing line.' })
    .assistant(33, 'The todo app is ready in index.html.')
    .turnEnd(33, 'The todo app is ready in index.html.');
  const sa = new Tx().user(2, LONG_TASK).tool(5, 'Write', { file_path: 'index.html' }, { text: 'ok' }).assistant(18, 'index.html and styles.css written.').turnEnd(18, 'index.html and styles.css written.');
  const sb = new Tx().user(2, LONG_TASK).tool(6, 'Write', { file_path: 'app.js' }, { text: 'ok' }).assistant(28, 'app.js written and checked.').turnEnd(28, 'app.js written and checked.');
  return {
    scenario: SPEC,
    orchestrator: orch,
    subagents: [a, b],
    transcripts: { o: o.items, a: sa.items, b: sb.items },
    outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [] },
    wallMs: 45_000,
    timedOut: false,
    ...overrides,
  };
}
