/**
 * `--minimal`: one run as ONE `claude -p` process (no console, no MCP server, no workers), then the same outcome check, token accounting
 * and report as any run. See controls.ts for the pure parts.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { TranscriptItem } from '@console/shared';
import { resolveClaudeExe } from '../../server/src/config.js';
import { ensureRunPackageJson, readWorkFiles, seedWork, writeSetup } from './files.js';
import { FIXTURES_DIR } from './fixtures-dir.js';
import { computeRunMetrics } from './metrics.js';
import { shortModel } from './report.js';
import { checkOutcome, timeoutMsFor, type EvalContext, type Job } from './run.js';
import { finalText } from './score.js';
import { slimCliLog } from './tokens.js';
import { minimalAgent, minimalArgs, minimalEnv, minimalTranscript, parseMinimalResult, scoreMinimalRun, type StampedLine } from './controls.js';
import type { RunData, RunResult } from './types.js';

const writeJson = (file: string, data: unknown): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
};

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => undefined);
  else {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      /* already gone */
    }
  }
}

interface Ran {
  lines: StampedLine[];
  raw: string;
  stderr: string;
  exitCode: number | null;
  timedOut: boolean;
}

/** Runs the process with the prompt on stdin and collects its stream-json lines, each stamped with its arrival time. */
function runClaude(file: string, args: string[], env: Record<string, string>, cwd: string, prompt: string, timeoutMs: number): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const lines: StampedLine[] = [];
    let raw = '';
    let rest = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid);
    }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      raw += chunk;
      rest += chunk;
      let i: number;
      while ((i = rest.indexOf('\n')) >= 0) {
        const text = rest.slice(0, i);
        rest = rest.slice(i + 1);
        if (text.trim() !== '') lines.push({ ts: new Date().toISOString(), text });
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c: string) => (stderr += c));
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (rest.trim() !== '') lines.push({ ts: new Date().toISOString(), text: rest });
      resolve({ lines, raw, stderr, exitCode: code, timedOut });
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(prompt);
  });
}

export async function runMinimalOne(ctx: EvalContext, job: Job): Promise<RunResult> {
  const { scenario } = job;
  const label = `${scenario.id}/${shortModel(job.orchestrator)}-${job.run}`;
  const dirRel = path.join(scenario.id, `${shortModel(job.orchestrator)}-${job.run}`);
  const dir = path.join(ctx.runRoot, dirRel);
  const work = path.join(dir, 'work');
  fs.mkdirSync(work, { recursive: true });
  ensureRunPackageJson(dir);
  const startedAt = new Date().toISOString();
  const base = { scenario: scenario.id, group: scenario.group ?? 'core', orchestrator: job.orchestrator, minimal: true, ...(job.workerModel ? { workerModel: job.workerModel } : {}), run: job.run, dir: dirRel, startedAt } as const;
  const runName = `${scenario.id}-${shortModel(job.orchestrator)}-${job.run}`;
  try {
    const seedDir = scenario.seed ? path.join(FIXTURES_DIR, scenario.seed) : null;
    if (seedDir) seedWork(work, seedDir);
    writeSetup(work, scenario.setup?.files);
    const scratch = path.join(ctx.runRoot, 'tmp');
    fs.mkdirSync(scratch, { recursive: true });

    ctx.log(`${label}: started (minimal: one claude -p, no console)`);
    const prompt = scenario.prompt.replace(/\{peer\}/g, '');
    const timeoutMs = timeoutMsFor(ctx, scenario);
    const t0 = Date.now();
    const exe = resolveClaudeExe();
    const ran = await runClaude(exe, minimalArgs({ model: job.orchestrator, effort: ctx.effort }), minimalEnv(process.env, scratch), work, prompt, timeoutMs);
    const wallMs = Date.now() - t0;
    if (ran.timedOut) ctx.log(`${label}: TIMED OUT after ${timeoutMs / 1000}s`);
    const endedAt = new Date().toISOString();

    const result = parseMinimalResult(ran.raw);
    if (!result.seen && !ran.timedOut) throw new Error(`claude ended (exit ${ran.exitCode}) without a result line: ${ran.stderr.trim().slice(0, 300)}`);
    const id = crypto.randomUUID();
    const orchestrator = minimalAgent(id, runName, job.orchestrator, result, endedAt);
    const items: TranscriptItem[] = minimalTranscript(prompt, ran.lines, result, endedAt);
    // The fixed names transcripts/minimal.json and minimal.cli.jsonl pair up for the token accounting (--tokens), like <agent>.json and <agent>.cli.jsonl.
    writeJson(path.join(dir, 'transcripts', 'minimal.json'), { agent: orchestrator, items });
    const slim = slimCliLog(ran.raw);
    if (slim !== '') {
      fs.writeFileSync(path.join(dir, 'transcripts', 'minimal.cli.jsonl'), slim);
    }
    const files = readWorkFiles(work);
    const finalAnswer = finalText(items);
    const outcome = await checkOutcome(ctx, scenario, { work, seedDir, dir, finalAnswer, label });

    const data: RunData = { scenario, orchestrator, subagents: [], transcripts: { [id]: items }, outcome, wallMs, timedOut: ran.timedOut, files };
    const score = scoreMinimalRun(data);
    const runMetrics = computeRunMetrics(data, { plain: true });
    writeJson(path.join(dir, 'metrics.json'), runMetrics);
    const done: RunResult = { ...base, timedOut: ran.timedOut, score, runMetrics, outcome, finalAnswer, workers: [] };
    writeJson(path.join(dir, 'run.json'), done);
    ctx.log(`${label} (minimal): ${score.pass ? 'PASS' : outcome.crashed ? 'FAIL (harness)' : 'FAIL'} (${score.criteria.filter((c) => !c.ok).map((c) => c.id).join(', ') || 'all criteria'}); ${result.tokens} tokens, $${result.costUsd.toFixed(3)}, ${Math.round(wallMs / 1000)}s`);
    return done;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    ctx.log(`${label}: ERROR ${message}`);
    const failed: RunResult = { ...base, timedOut: false, error: message, score: null, outcome: null, finalAnswer: '', workers: [] };
    writeJson(path.join(dir, 'run.json'), failed);
    return failed;
  }
}
