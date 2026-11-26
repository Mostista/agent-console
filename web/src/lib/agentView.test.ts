import { describe, expect, it } from 'vitest';
import type { AgentSummary, InterruptCause, WorkState } from '@console/shared';
import { ACTIVITY_MAX, activityFor, clipActivity, countWork, firstRunPanel, interruptLabel, isSpawned, outageDetail, owingWorkers, present, reportsLabel, statusLine, toolPhrase } from './agentView';

function agent(state: AgentSummary['status']['state'], queued = 0, work: WorkState = 'ready', interrupted: InterruptCause | null = null): AgentSummary {
  return {
    config: { id: 'a', name: 'a', role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
    status: {
      agentId: 'a', state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued, paused: false, work, interrupted, board: null, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}
const w = (work: WorkState, extra: { queued?: number; interrupted?: InterruptCause | null; error?: string } = {}): AgentSummary => {
  const a = agent('waiting', extra.queued ?? 0, work, extra.interrupted ?? null);
  if (extra.error !== undefined) a.status.error = extra.error;
  return a;
};
const line = (p: { label: string; detail: string }) => (p.detail ? `${p.label} · ${p.detail}` : p.label);

describe('present: one status line from status.work', () => {
  const RESET = new Date(2026, 10, 10, 14, 0, 0).toISOString();
  const NOW = new Date(2026, 10, 10, 9, 0, 0).getTime();
  const limit = { kind: 'five_hour' as const, resetsAt: RESET, since: RESET };

  it('every work state has its label and detail', () => {
    expect(line(present(w('idle'), undefined))).toBe('Idle · not started');
    expect(line(present(w('queued'), undefined))).toBe('Queued · waiting for its turn');
    expect(line(present(w('starting'), undefined))).toBe('Starting · launching claude');
    expect(line(present(w('working'), 'running Bash'))).toBe('Working · running Bash');
    expect(line(present(w('working'), undefined))).toBe('Working');
    expect(line(present(w('ready'), undefined))).toBe('Idle · ready');
    expect(line(present(w('asking'), undefined, false, { parentName: 'lead' }))).toBe('Waiting · asked lead');
    expect(line(present(w('stopped'), undefined))).toBe('Stopped');
    expect(line(present(w('error', { error: 'boom\nstack' }), undefined))).toBe('Error · boom');
    expect(line(present(w('finished'), undefined))).toBe('Finished');
  });

  it('reported shows the report count only where there is room', () => {
    const r = { ...w('reported'), reports: 3 };
    expect(line(present(r, undefined))).toBe('Reported');
    expect(line(present(r, undefined, false, { reports: true }))).toBe('Reported · 3 reports');
  });

  it('paused says what happens on resume, else how many messages are held', () => {
    expect(line(present(w('paused', { interrupted: 'pause', queued: 2 }), undefined))).toBe('Paused · continues its turn on resume');
    expect(line(present(w('paused', { queued: 2 }), undefined))).toBe('Paused · 2 held');
    expect(line(present(w('paused'), undefined))).toBe('Paused');
  });

  it('interrupted names what the console does next', () => {
    expect(line(present(w('interrupted', { interrupted: 'restart' }), undefined))).toBe('Interrupted · resuming');
    expect(line(present(w('interrupted', { interrupted: 'stall' }), undefined))).toBe('Interrupted · restarting');
    expect(line(present(w('interrupted', { interrupted: 'error' }), undefined))).toBe('Interrupted · retrying in a minute');
    expect(line(present(w('interrupted', { interrupted: 'pause' }), undefined))).toBe('Interrupted');
    expect(line(present(w('interrupted', { interrupted: 'limit' }), undefined))).toBe('Interrupted');
  });

  it('limit reads Waiting with the reset time, the date added when it is not today', () => {
    expect(line(present(w('limit'), undefined, false, { limit, now: NOW }))).toBe('Waiting · usage limit, resumes 14:00');
    expect(present(w('limit'), undefined, false, { limit, now: NOW - 86_400_000 }).detail).toMatch(/^usage limit, resumes \w{3} 10 Nov 14:00$/);
    expect(line(present(w('limit'), undefined))).toBe('Waiting · usage limit');
  });

  it('limit during an outage names it instead of a usage limit', () => {
    const signedOut = { kind: 'signed_out' as const, resetsAt: RESET, since: RESET };
    const offline = { kind: 'offline' as const, resetsAt: RESET, since: RESET };
    expect(line(present(w('limit'), undefined, false, { limit: signedOut, now: NOW }))).toBe('Waiting · Claude is signed out');
    expect(line(present(w('limit'), undefined, false, { limit: offline, now: NOW }))).toBe('Waiting · no connection to Claude');
  });

  it('interrupted by an outage: the outage in force, else that Claude could not be reached', () => {
    const signedOut = { kind: 'signed_out' as const, resetsAt: RESET, since: RESET };
    const offline = { kind: 'offline' as const, resetsAt: RESET, since: RESET };
    const cut = w('interrupted', { interrupted: 'outage' });
    expect(line(present(cut, undefined, false, { limit: signedOut }))).toBe('Interrupted · Claude is signed out');
    expect(line(present(cut, undefined, false, { limit: offline }))).toBe('Interrupted · no connection to Claude');
    expect(line(present(cut, undefined))).toBe('Interrupted · Claude could not be reached');
    expect(line(present(cut, undefined, false, { limit }))).toBe('Interrupted · Claude could not be reached');
  });

  it('labels every interrupt cause', () => {
    expect(interruptLabel('restart')).toBe('resuming');
    expect(interruptLabel('stall')).toBe('restarting');
    expect(interruptLabel('error')).toBe('retrying in a minute');
    expect(interruptLabel('outage')).toBe('Claude could not be reached');
    expect(interruptLabel('pause')).toBe('');
    expect(interruptLabel('limit')).toBe('');
    expect(interruptLabel(null)).toBe('');
    expect(outageDetail(null)).toBeNull();
    expect(outageDetail(limit)).toBeNull();
  });

  it('tones: working and starting work, error error, paused paused, the rest idle', () => {
    expect(present(w('working'), undefined).tone).toBe('work');
    expect(present(w('starting'), undefined).tone).toBe('work');
    expect(present(w('error'), undefined).tone).toBe('error');
    expect(present(w('paused'), undefined).tone).toBe('paused');
    for (const s of ['idle', 'queued', 'ready', 'reported', 'delivered', 'asking', 'interrupted', 'limit', 'stopped', 'finished'] as const) expect(present(w(s), undefined).tone).toBe('idle');
  });

  it('delivered: done, not amber, with a tooltip that says it waits for the user', () => {
    const p = present(w('delivered'), undefined);
    expect(statusLine(p)).toBe('Delivered');
    expect(p).toMatchObject({ tone: 'idle', waiting: false, title: 'Handed in its report and waits for you.' });
    expect(p.own).toBeUndefined();
  });

  it('an orchestrator in a round of its own says so until it has delivered', () => {
    const a = { ...w('working'), selfRound: 2 };
    const p = present(a, 'editing App.tsx', false, { autoRounds: 3 });
    expect(statusLine(p)).toBe('Working · editing App.tsx · on its own · round 2 of 3');
    expect(p.title).toBe('It is going on with its own next step. After round 3 it waits for you; write to it any time to redirect it.');
    expect(statusLine(present({ ...w('starting'), selfRound: 1 }, undefined, false, { autoRounds: 3 }))).toBe('Starting · launching claude · on its own · round 1 of 3');
    // also between its turns, while it waits for a worker
    expect(present({ ...w('ready'), selfRound: 2 }, undefined, false, { autoRounds: 3 }).own).toBe('on its own · round 2 of 3');
    // not on its own: round 0, or the round is delivered and it rests
    expect(present({ ...w('working'), selfRound: 0 }, 'x', false, { autoRounds: 3 }).own).toBeUndefined();
    expect(present({ ...w('delivered'), selfRound: 2 }, undefined, false, { autoRounds: 3 }).own).toBeUndefined();
    expect(present(w('working'), 'x', false, { autoRounds: 3 }).title).toBeUndefined();
    // a pending approval takes the whole line
    expect(present(a, 'x', true, { autoRounds: 3 })).toEqual({ tone: 'work', label: 'Waiting for you', detail: '', waiting: true });
  });

  it('appends the queued count only for working and ready', () => {
    expect(line(present(w('working', { queued: 2 }), 'thinking'))).toBe('Working · thinking · 2 queued');
    expect(line(present(w('ready', { queued: 1 }), undefined))).toBe('Idle · ready · 1 queued');
    expect(line(present(w('reported', { queued: 1 }), undefined))).toBe('Reported');
    expect(line(present(w('queued', { queued: 1 }), undefined))).toBe('Queued · waiting for its turn');
  });

  it('a pending blocking approval reads "Waiting for you" and drops the detail, keeping the queued count', () => {
    expect(present(w('working'), 'running Bash', true)).toEqual({ tone: 'work', label: 'Waiting for you', detail: '', waiting: true });
    expect(present(w('working', { queued: 2 }), undefined, true)).toMatchObject({ label: 'Waiting for you', detail: '2 queued' });
    expect(present(w('reported'), undefined, true).label).toBe('Waiting for you');
  });

  it('an agent between turns whose workers still owe it a result is waiting for them, not idle', () => {
    expect(line(present(w('ready'), undefined, false, { waitingFor: 2 }))).toBe('Waiting · for 2 workers');
    expect(line(present(w('ready'), undefined, false, { waitingFor: 1 }))).toBe('Waiting · for 1 worker');
    expect(line(present(w('ready'), undefined, false, { waitingFor: 0 }))).toBe('Idle · ready');
  });

  it('a queued worker waits for a worker slot, a queued top-level agent for its turn', () => {
    const worker = { ...w('queued'), config: { ...w('queued').config, spawnedBy: 'boss' } };
    expect(line(present(worker, undefined))).toBe('Queued · waiting for a worker slot');
    expect(line(present(w('queued'), undefined))).toBe('Queued · waiting for its turn');
  });

  it('owingWorkers counts the unfinished workers that owe the parent a result and are not asking it', () => {
    const mk = (id: string, work: WorkState, owes: boolean | undefined, spawnedBy = 'boss', finished = false): AgentSummary => {
      const a = w(work);
      return { ...a, owes, finished: finished ? ({ at: '2026-10-30T11:00:00.000Z' } as unknown as AgentSummary['finished']) : null, config: { ...a.config, id, spawnedBy } };
    };
    const team = [
      mk('a', 'working', true),
      mk('b', 'paused', true),
      mk('c', 'ready', true), // between turns but still owes its result
      mk('d', 'reported', false),
      mk('e', 'working', undefined), // missing means false
      mk('f', 'asking', true), // waits for the parent, not the other way round
      mk('g', 'working', true, 'other'),
      mk('h', 'working', true, 'boss', true),
    ];
    expect(owingWorkers(team, 'boss')).toBe(3);
    expect(owingWorkers([], 'boss')).toBe(0);
  });

  it('a working agent shows its queued count only once its turn shows activity', () => {
    expect(line(present(w('working', { queued: 1 }), undefined))).toBe('Working');
    expect(line(present(w('working', { queued: 1 }), 'editing app.js'))).toBe('Working · editing app.js · 1 queued');
  });

  it('reportsLabel counts results', () => {
    expect(reportsLabel(w('ready'))).toBe('');
    expect(reportsLabel({ ...w('reported'), reports: 1 })).toBe('1 report');
    expect(reportsLabel({ ...w('working'), reports: 3 })).toBe('3 reports');
  });
});

describe('header counts', () => {
  it('sorts every work state into one count, and the counts add up', () => {
    const all: WorkState[] = ['idle', 'queued', 'starting', 'working', 'ready', 'reported', 'asking', 'paused', 'interrupted', 'limit', 'stopped', 'error', 'finished'];
    const c = countWork([...all.map((s) => w(s)), undefined]);
    expect(c).toEqual({ total: 13, working: 2, waiting: 5, idle: 4, failed: 1, done: 1 });
    expect(c.working + c.waiting + c.idle + c.failed + c.done).toBe(c.total);
    expect(countWork([])).toEqual({ total: 0, working: 0, waiting: 0, idle: 0, failed: 0, done: 0 });
  });
});

describe('isSpawned', () => {
  it('is true only for an agent created by spawn, not for one put under an orchestrator', () => {
    const a = w('ready');
    expect(isSpawned(a.config)).toBe(false);
    expect(isSpawned({ ...a.config, spawnedBy: 'lead' })).toBe(false);
    expect(isSpawned({ ...a.config, spawnedBy: 'lead', spawned: true })).toBe(true);
  });
});

describe('activity phrases', () => {
  it('names the file a file tool works on', () => {
    expect(toolPhrase('Write', { file_path: '/repo/src/App.tsx' })).toBe('writing App.tsx');
    expect(toolPhrase('Edit', { file_path: '/repo/src/App.tsx' })).toBe('editing App.tsx');
    expect(toolPhrase('MultiEdit', { file_path: 'notes.md' })).toBe('editing notes.md');
    expect(toolPhrase('NotebookEdit', { notebook_path: '/n/analysis.ipynb' })).toBe('editing analysis.ipynb');
    expect(toolPhrase('Read', { file_path: '/repo/package.json' })).toBe('reading package.json');
  });

  it('takes the base name of a Windows path', () => {
    expect(toolPhrase('Edit', { file_path: 'C:\\agent-console\\web\\src\\App.tsx' })).toBe('editing App.tsx');
    expect(toolPhrase('Read', { file_path: 'C:/agent-console/README.md' })).toBe('reading README.md');
  });

  it('uses a Bash description with a lower-case first letter, else the first line of the command', () => {
    expect(toolPhrase('Bash', { command: 'npm test', description: 'Run the unit tests' })).toBe('run the unit tests');
    expect(toolPhrase('Bash', { command: 'npm test\necho done' })).toBe('running npm test');
    expect(toolPhrase('Bash', { command: 'ls', description: '  ' })).toBe('running ls');
  });

  it('search, web and console tools', () => {
    expect(toolPhrase('Grep', { pattern: 'x' })).toBe('searching the files');
    expect(toolPhrase('Glob', { pattern: '*.ts' })).toBe('searching the files');
    expect(toolPhrase('WebSearch', { query: 'vite' })).toBe('searching the web');
    expect(toolPhrase('WebFetch', { url: 'https://vitejs.dev/guide/' })).toBe('reading vitejs.dev');
    expect(toolPhrase('mcp__console__spawn', { name: 'tester', task: 'x' })).toBe('starting tester');
    expect(toolPhrase('mcp__console__message', { to: 'lead', text: 'hi' })).toBe('messaging lead');
    expect(toolPhrase('mcp__console__board', {})).toBe('updating the board');
    expect(toolPhrase('mcp__console__request', {})).toBe('asking a question');
    expect(toolPhrase('mcp__console__team', {})).toBe('checking the team');
    expect(toolPhrase('mcp__console__deliver', {})).toBe('delivering');
    expect(toolPhrase('mcp__console__handoff_note', {})).toBe('writing a handoff note');
  });

  it('any other tool runs under its name without the mcp__server__ prefix', () => {
    expect(toolPhrase('TodoWrite', {})).toBe('running TodoWrite');
    expect(toolPhrase('mcp__claude-in-chrome__navigate', {})).toBe('running navigate');
    expect(toolPhrase('mcp__console__unknown_tool', {})).toBe('running unknown_tool');
  });

  it('cuts at 40 characters with an ellipsis', () => {
    const long = toolPhrase('Bash', { description: 'Install every package the workspace needs and build them all' });
    expect(long.length).toBeGreaterThan(ACTIVITY_MAX);
    const cut = clipActivity(long);
    expect(cut.length).toBeLessThanOrEqual(ACTIVITY_MAX);
    expect(cut.endsWith('…')).toBe(true);
    expect(cut.startsWith('install every package')).toBe(true);
    expect(clipActivity('editing App.tsx')).toBe('editing App.tsx');
    const exact = 'x'.repeat(ACTIVITY_MAX);
    expect(clipActivity(exact)).toBe(exact);
  });

  it('a tool result leaves the phrase alone; thinking and text set theirs; turn end clears', () => {
    expect(activityFor('tool_call', 'Read', { file_path: '/a/b.ts' })).toBe('reading b.ts');
    expect(activityFor('tool_result')).toBeUndefined();
    expect(activityFor('thinking')).toBe('thinking');
    expect(activityFor('assistant_text')).toBe('writing');
    expect(activityFor('turn_end')).toBeNull();
  });
});

describe('first run', () => {
  const graph = { urlNamesAgent: false, graphActive: true };
  const done = (a: AgentSummary): AgentSummary => ({ ...a, finished: { at: '', durationMs: 0, tokens: 0, report: { outcome: '', workedWith: [], decisions: [], source: 'agent' } } });
  const named = (id: string, state: AgentSummary['status']['state']): AgentSummary => {
    const a = agent(state);
    return { ...a, config: { ...a.config, id } };
  };

  it('opens the one agent that was never started', () => {
    expect(firstRunPanel([named('x', 'idle')], graph)).toBe('x');
    expect(firstRunPanel([named('x', 'idle'), done(named('old', 'stopped'))], graph)).toBe('x');
  });

  it('does nothing when the URL names an agent or another tab is active', () => {
    expect(firstRunPanel([named('x', 'idle')], { urlNamesAgent: true, graphActive: true })).toBeNull();
    expect(firstRunPanel([named('x', 'idle')], { urlNamesAgent: false, graphActive: false })).toBeNull();
  });

  it('does nothing for no agents, a started agent, or more than one unfinished agent', () => {
    expect(firstRunPanel([], graph)).toBeNull();
    expect(firstRunPanel([named('x', 'waiting')], graph)).toBeNull();
    expect(firstRunPanel([named('x', 'idle'), named('y', 'idle')], graph)).toBeNull();
    expect(firstRunPanel([named('x', 'idle'), named('y', 'working')], graph)).toBeNull();
    expect(firstRunPanel([done(named('x', 'idle'))], graph)).toBeNull();
  });
});
