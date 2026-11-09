import { describe, expect, it } from 'vitest';
import { USAGE, isSoloArm, mergeFlagSettings, parseEvalArgs, parseMaxWorkers, parseOrchestratorTools } from './args.js';
import { LEAN_TOOLS } from '../../server/src/agent/launch.js';
import { MINIMAL_MAX_TURNS, SPAWN_CRITERIA, minimalAgent, minimalArgs, minimalEnv, minimalTranscript, parseMinimalResult, scoreMinimalRun, scoreSoloRun } from './controls.js';
import { finalText, scoreRun } from './score.js';
import { SPEC, Tx, agent, goodRun } from './testkit.js';
import type { RunData } from './types.js';

describe('--orchestrator-tools, --max-workers, --minimal', () => {
  it('default to off and put nothing in the settings', () => {
    expect(parseEvalArgs([], {})).toMatchObject({ orchestratorTools: null, maxWorkers: null, minimal: false, settings: null });
  });

  it('--orchestrator-tools solo and --max-workers N become settings of the round', () => {
    const a = parseEvalArgs(['--orchestrator-tools', 'solo', '--max-workers', '1'], {});
    expect(a).toMatchObject({ orchestratorTools: 'solo', maxWorkers: 1, settings: { orchestratorTools: 'solo', workerCap: 1 } });
    expect(isSoloArm(a.settings)).toBe(true);
  });

  it('keep the keys of --settings and refuse a disagreement', () => {
    const a = parseEvalArgs(['--settings', '{"finishWaits":false,"workerCap":2}', '--max-workers', '2'], {});
    expect(a.settings).toEqual({ finishWaits: false, workerCap: 2 });
    expect(() => parseEvalArgs(['--settings', '{"workerCap":2}', '--max-workers', '1'], {})).toThrow(/workerCap=2 but the flag says 1/);
    expect(mergeFlagSettings(null, { orchestratorTools: null, maxWorkers: null })).toBeNull();
    // a solo arm file given through --settings alone also counts as solo
    expect(isSoloArm({ orchestratorTools: 'solo' })).toBe(true);
    expect(isSoloArm({ orchestratorTools: 'coordinator' })).toBe(false);
    expect(isSoloArm(null)).toBe(false);
  });

  it('reject bad values', () => {
    expect(() => parseOrchestratorTools('none')).toThrow(/orchestrator-tools must be one of/);
    for (const v of ['-1', '4', '5', '7', '1.5', 'x', '']) expect(() => parseMaxWorkers(v)).toThrow(/--max-workers/);
    expect(parseMaxWorkers('0')).toBe(0);
    expect(parseMaxWorkers('6')).toBe(6);
  });

  it('--minimal excludes the console flags and --plain', () => {
    expect(parseEvalArgs(['--minimal', '--scenarios', 'tip'], {}).minimal).toBe(true);
    expect(() => parseEvalArgs(['--minimal', '--plain', '--scenarios', 'tip'], {})).toThrow(/give one/);
    expect(() => parseEvalArgs(['--minimal', '--max-workers', '1', '--scenarios', 'tip'], {})).toThrow(/do not apply/);
    expect(() => parseEvalArgs(['--minimal', '--orchestrator-tools', 'solo', '--scenarios', 'tip'], {})).toThrow(/do not apply/);
  });

  it('are in the help text', () => {
    expect(USAGE).toMatch(/--orchestrator-tools full\|coordinator\|solo/);
    expect(USAGE).toMatch(/--max-workers N/);
    expect(USAGE).toMatch(/--minimal /);
    expect(USAGE).toMatch(/claude -p/);
  });
});

describe('scoring a solo run', () => {
  /** An orchestrator that did the work itself and finished: no spawn, no subagent. */
  const soloRun = (): RunData => {
    const orch = agent('o', 'tip-sonnet-1', { model: 'claude-sonnet-5-5', tokens: 4000 });
    const tx = new Tx()
      .user(0, 'Build a tip calculator')
      .tool(1, 'Write', { file_path: 'index.html' }, { text: 'ok' })
      .tool(2, 'mcp__console__finish', { outcome: 'done' }, { text: 'ok: you are finished. Reply with one short closing line.' })
      .assistant(3, 'The tip calculator is ready in index.html.')
      .turnEnd(3, 'The tip calculator is ready in index.html.');
    return { scenario: { ...SPEC, id: 'tip', minSubagents: 2, maxSubagents: 6 }, orchestrator: orch, subagents: [], transcripts: { o: tx.items }, outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [] }, wallMs: 20_000, timedOut: false };
  };

  it('the normal scoring fails a run that never spawned; the solo scoring does not judge it', () => {
    expect(scoreRun(soloRun()).criteria.some((c) => c.id === 'spawned' && !c.ok)).toBe(true);
    const s = scoreSoloRun(soloRun());
    expect(s.criteria.map((c) => c.id)).not.toContain('spawned');
    expect(s.notApplicable).toEqual(expect.arrayContaining([...SPAWN_CRITERIA]));
    expect(s.criteria.map((c) => c.id)).toEqual(expect.arrayContaining(['finish', 'app']));
    expect(s.pass).toBe(true);
  });

  it('still fails when the outcome check fails', () => {
    const run = soloRun();
    run.outcome = { ok: false, detail: 'the page is empty', steps: [], consoleErrors: [] };
    expect(scoreSoloRun(run).pass).toBe(false);
  });

  it('keeps the spawn criteria for a run that did spawn', () => {
    expect(scoreSoloRun(goodRun()).criteria.map((c) => c.id)).toContain('spawned');
  });
});

describe('a --minimal run record', () => {
  const stream = [
    { type: 'system', subtype: 'init', session_id: 's1' },
    { type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: 'Writing it.' }, { type: 'tool_use', id: 't1', name: 'Write', input: { file_path: 'index.html' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'File created', is_error: false }] } },
    { type: 'assistant', message: { id: 'm2', content: [{ type: 'text', text: 'Done: index.html is ready.' }] } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: 'Done: index.html is ready.',
      num_turns: 2,
      duration_ms: 9000,
      total_cost_usd: 0.0123,
      session_id: 's1',
      usage: { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 50 },
      modelUsage: { 'claude-haiku-5-5': { inputTokens: 10, outputTokens: 50, cacheReadInputTokens: 1000, cacheCreationInputTokens: 100 } },
    },
  ].map((e, i) => ({ ts: new Date(Date.parse('2026-11-09T10:00:00Z') + i * 1000).toISOString(), text: JSON.stringify(e) }));
  const raw = stream.map((l) => l.text).join('\n');

  it('the process is one plain claude -p with no console', () => {
    const args = minimalArgs({ model: 'claude-haiku-5-5', effort: null });
    expect(args).toEqual(['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--model', 'claude-haiku-5-5', '--effort', 'low', '--permission-mode', 'bypassPermissions', '--max-turns', String(MINIMAL_MAX_TURNS), '--tools', LEAN_TOOLS, '--exclude-dynamic-system-prompt-sections']);
    expect(MINIMAL_MAX_TURNS).toBe(200);
    expect(args).not.toContain('--mcp-config');
    expect(args).not.toContain('--bare');
    expect(minimalArgs({ model: 'm', effort: 'low' })).toContain('low');
  });

  it('its environment is lean and carries no CLAUDE, ANTHROPIC or key variables', () => {
    const env = minimalEnv({ PATH: 'C:/bin', CLAUDE_CODE_OAUTH_TOKEN: 'x', anthropic_api_key: 'k', ANTHROPIC_BASE_URL: 'u', HOME: 'h' }, 'C:/scratch');
    expect(Object.keys(env).filter((k) => /^(claude|anthropic)/i.test(k)).sort()).toEqual(['CLAUDE_CODE_DISABLE_AUTO_MEMORY', 'CLAUDE_CODE_DISABLE_CLAUDE_MDS', 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS']);
    expect(env).toMatchObject({ PATH: 'C:/bin', HOME: 'h', ENABLE_TOOL_SEARCH: 'false', TMP: 'C:/scratch', TEMP: 'C:/scratch', TMPDIR: 'C:/scratch' });
  });

  it('reads tokens, USD, turns and time from the result line', () => {
    const r = parseMinimalResult(raw);
    expect(r).toMatchObject({ seen: true, isError: false, subtype: 'success', text: 'Done: index.html is ready.', turns: 2, costUsd: 0.0123, durationMs: 9000, tokens: 1160, sessionId: 's1' });
    expect(parseMinimalResult('not json\n{"type":"assistant"}').seen).toBe(false);
  });

  it('is scored on the outcome alone, spawn and finish n/a, with tokens and wall time in the metrics', () => {
    const result = parseMinimalResult(raw);
    const orch = minimalAgent('id1', 'tip-haiku-1', 'claude-haiku-5-5', result, '2026-11-09T10:00:09Z');
    const items = minimalTranscript('Build a tip calculator', stream, result, '2026-11-09T10:00:09Z');
    expect(finalText(items)).toBe('Done: index.html is ready.');
    expect(items.filter((i) => i.kind === 'tool_call' || i.kind === 'tool_result')).toHaveLength(2);
    const data: RunData = { scenario: { ...SPEC, id: 'tip' }, orchestrator: orch, subagents: [], transcripts: { id1: items }, outcome: { ok: true, detail: 'ok', steps: [], consoleErrors: [] }, wallMs: 9500, timedOut: false };
    const s = scoreMinimalRun(data);
    expect(s.pass).toBe(true);
    expect(s.criteria.map((c) => c.id)).toEqual(['app']);
    expect(s.notApplicable).toEqual(expect.arrayContaining(['spawned', 'finish', 'finish-soft', 'milestones-set']));
    expect(s.notApplicable).not.toContain('app');
    expect(s.metrics).toMatchObject({ tokensTotal: 1160, tokensOrchestrator: 1160, tokensSubagents: 0, wallMs: 9500, subagentCount: 0, spawnCalls: 0 });
    expect(orch.status.costUsd).toBe(0.0123);
    // a failed outcome or a timeout fails the run
    expect(scoreMinimalRun({ ...data, outcome: { ok: false, detail: 'empty', steps: [], consoleErrors: [] } }).pass).toBe(false);
    expect(scoreMinimalRun({ ...data, timedOut: true }).pass).toBe(false);
  });
});
