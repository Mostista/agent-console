import { describe, expect, it } from 'vitest';
import type { AgentSummary } from '@console/shared';
import { ACTIVITY_MAX, activityFor, clipActivity, firstRunPanel, present, reportsLabel, teamPauseAction, toolPhrase } from './agentView';

function agent(state: AgentSummary['status']['state'], queued = 0): AgentSummary {
  return {
    config: { id: 'a', name: 'a', role: 'worker', customRole: null, fallbackModel: null, fastMode: false, model: 'claude-haiku-5-5', effort: 'medium', mode: 'lean', handoffThreshold: 100_000, sprite: 'knight', systemPrompt: '', reportsTo: null, cwd: null },
    status: {
      agentId: 'a', state, generation: 1, sessionId: null, contextTokens: 0, contextWindow: null, handoffThreshold: 100_000,
      tokensUsedTotal: 0, tokensThisGen: 0, costUsd: 0, fastMode: null, queued, paused: false, board: null, error: null, updatedAt: '2026-10-30T10:00:00.000Z',
    },
  };
}

describe('present', () => {
  it('a working agent reads "Working" with what it is doing, and no waiting flag', () => {
    expect(present(agent('working'), 'running Bash')).toEqual({ tone: 'work', label: 'Working', detail: 'running Bash', waiting: false });
  });

  it('a pending blocking approval reads "Waiting for you" and drops the activity detail', () => {
    expect(present(agent('working'), 'running Bash', true)).toEqual({ tone: 'work', label: 'Waiting for you', detail: '', waiting: true });
  });

  it('keeps the queued count next to the waiting label', () => {
    expect(present(agent('working', 2), undefined, true)).toMatchObject({ label: 'Waiting for you', detail: '2 queued' });
  });
});

describe('reported workers', () => {
  const reported = (state: AgentSummary['status']['state'], reports = 1, extra: Partial<AgentSummary> = {}): AgentSummary => ({ ...agent(state), reported: true, reports, ...extra });

  it('an idle worker that delivered a result reads "Reported" in the idle tone', () => {
    expect(present(reported('waiting'), undefined)).toEqual({ tone: 'idle', label: 'Reported', detail: '', waiting: false });
    expect(present(reported('idle'), undefined).label).toBe('Reported');
  });
  it('is not reported while it works on a follow-up, nor after an error, a pause or finishing', () => {
    expect(present(reported('working', 1, { reported: false }), 'thinking').label).toBe('Working');
    expect(present(reported('working'), 'thinking').label).toBe('Working');
    expect(present(reported('error'), undefined).label).toBe('Error');
    const paused = reported('waiting');
    paused.status.paused = true;
    expect(present(paused, undefined).label).toBe('Paused');
    expect(present({ ...reported('waiting'), finished: { at: '', durationMs: 0, tokens: 0, report: { outcome: '', workedWith: [], decisions: [], source: 'agent' } } }, undefined).label).toBe('Finished');
  });
  it('keeps the queued count and a pending approval wins over the label', () => {
    expect(present(reported('waiting'), undefined).detail).toBe('');
    const q = reported('waiting');
    q.status.queued = 2;
    expect(present(q, undefined).detail).toBe('2 queued');
    expect(present(reported('waiting'), undefined, true).label).toBe('Waiting for you');
  });
  it('an agent without the new fields behaves as before', () => {
    expect(present(agent('waiting'), undefined)).toEqual({ tone: 'idle', label: 'Idle', detail: 'ready', waiting: false });
  });
  it('reportsLabel counts results', () => {
    expect(reportsLabel(agent('waiting'))).toBe('');
    expect(reportsLabel(reported('waiting', 1))).toBe('1 report');
    expect(reportsLabel(reported('working', 3))).toBe('3 reports');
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
    expect(toolPhrase('mcp__console__finish', {})).toBe('finishing');
    expect(toolPhrase('mcp__console__handoff_note', {})).toBe('writing a handoff note');
  });

  it('any other tool runs under its name without the mcp__server__ prefix', () => {
    expect(toolPhrase('TodoWrite', {})).toBe('running TodoWrite');
    expect(toolPhrase('mcp__claude-in-chrome__navigate', {})).toBe('running navigate');
    expect(toolPhrase('mcp__console__milestones', {})).toBe('running milestones');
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

describe('Pause all / Resume all', () => {
  const paused = (finished = false): AgentSummary => {
    const a = agent('waiting');
    return { ...a, status: { ...a.status, paused: true }, finished: finished ? { at: '', durationMs: 0, tokens: 0, report: { outcome: '', workedWith: [], decisions: [], source: 'agent' } } : null };
  };
  it('reads Resume all while any unfinished agent is paused', () => {
    expect(teamPauseAction([agent('working'), paused()])).toBe('resume');
  });
  it('reads Pause all when none is paused, or only finished agents are', () => {
    expect(teamPauseAction([])).toBe('pause');
    expect(teamPauseAction([agent('working'), agent('idle')])).toBe('pause');
    expect(teamPauseAction([agent('working'), paused(true)])).toBe('pause');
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
