/**
 * Subagent eval harness: runs real `claude` agents (scenario prompt -> orchestrator -> subagents) against an isolated console
 * server and scores each run. See docs/subagents-spec.md "Evaluation".
 *
 *   npm run eval:subagents -- --orchestrator haiku,sonnet --scenarios todo,tip --runs 3 --variant path.txt --concurrency 2
 *
 * Output: evals/.runs/<timestamp>/results.json, summary.md, ws-events.jsonl, server.log and, per run,
 * <scenario>/<orch>-<n>/{run.json, outcome.json, app.png, transcripts/*.json, work/}.
 */
import { ensureRunPackageJson } from './files.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BrowserHost } from './app-check.js';
import { USAGE, isSoloArm, parseEvalArgs } from './args.js';
import { groupByMode, planJobs } from './plan.js';
import { aggregate, qualitySection, renderPlainSection, renderSummary, renderTable } from './report.js';
import { rescoreAndWrite } from './rescore.js';
import { runOne, type EvalContext } from './run.js';
import { runMinimalOne } from './minimal-run.js';
import { writeScoreboard } from './scoreboard.js';
import { SCENARIOS, scenarioCategories } from './registry.js';
import { REPO_ROOT, startServer, type ServerHandle } from './server.js';
import { applyArmSettings, armOf, type ArmInfo } from './arm.js';
import { renderTokensSummary, tokensAndWrite, type BatchRun } from './tokens-folder.js';
import type { RunResult } from './types.js';

/** Local time, e.g. 20261031-132338. */
const stamp = (d = new Date()): string => {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
};

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !stopping) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
}

let stopping = false;

async function main(): Promise<void> {
  const args = parseEvalArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }
  if (args.list) {
    for (const s of SCENARIOS) console.log(`${s.id.padEnd(16)} [${scenarioCategories(s).join(', ')}]${s.permissionMode ? ` mode ${s.permissionMode}` : ''}  ${s.prompt}`);
    return;
  }
  if (args.rescore.length > 0) {
    for (const dir of args.rescore) {
      const { resultsFile, summaryFile, output } = rescoreAndWrite(path.resolve(dir));
      const changed = output.results.filter((r) => (r.rescored?.flips.length ?? 0) > 0).length;
      console.log(`[rescore] ${dir}: ${output.results.length} run(s), ${changed} with changed verdicts${output.skipped.length > 0 ? `, ${output.skipped.length} not rescored` : ''}`);
      console.log(`  ${resultsFile}\n  ${summaryFile}`);
    }
    return;
  }
  if (args.tokens.length > 0) {
    const runs: BatchRun[] = [];
    for (const dir of args.tokens) {
      let done: ReturnType<typeof tokensAndWrite>;
      try {
        done = tokensAndWrite(path.resolve(dir));
      } catch (err) {
        // a folder of a run that is still going has no results.json yet: say so and go on with the others
        console.error(`[tokens] ${dir}: skipped (${err instanceof Error ? err.message : String(err)})`);
        continue;
      }
      const { batch, jsonFile, mdFile } = done;
      runs.push(...batch.runs);
      console.error(`[tokens] ${dir}: ${batch.runs.length} run(s)${batch.skipped.length > 0 ? `, ${batch.skipped.length} without transcripts` : ''}${batch.transcriptOnly.length > 0 ? `, ${batch.transcriptOnly.length} without a CLI log` : ''}\n  ${jsonFile}\n  ${mdFile}`);
    }
    console.log(renderTokensSummary(runs, `Token accounting (${args.tokens.length} folder(s))`));
    return;
  }
  if (args.scoreboard.length > 0) {
    const outFile = path.resolve(args.out ?? path.join(REPO_ROOT, 'docs', 'evals', 'scoreboard.md'));
    const done = writeScoreboard(args.scoreboard.map((d) => path.resolve(d)), outFile, args.prev.map((d) => path.resolve(d)));
    console.log(`[scoreboard] ${done.runs} run(s) from ${args.scoreboard.length} folder(s)${args.prev.length > 0 ? `, previous round ${args.prev.length} folder(s)` : ''}: ${done.outFile}`);
    return;
  }
  const jobs = planJobs(args);
  const needsChrome = jobs.some((j) => j.scenario.kind === 'app');
  if (needsChrome && !args.fake && BrowserHost.chromePath() === null) {
    console.warn('[eval] no Chrome at CHROME_EXE / the default path: playwright will try its "chrome" channel');
  }
  if (!fs.existsSync(path.join(REPO_ROOT, 'console-mcp', 'dist', 'index.js'))) {
    console.warn('[eval] console-mcp/dist is missing: agents will start console-mcp from source through tsx (slower). Run `npm run build` first for real runs.');
  }

  const startedAt = new Date();
  // Two invocations started in the same second must not share a folder (and so a SQLite file: "database is locked").
  // mkdir is the test: checking first and creating after lets two invocations both see "free" and one of them die with EEXIST.
  let runRoot = path.join(REPO_ROOT, 'evals', '.runs', stamp(startedAt));
  for (let n = 2; ; n++) {
    try {
      fs.mkdirSync(runRoot);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST' || n > 50) throw err;
      runRoot = path.join(REPO_ROOT, 'evals', '.runs', `${stamp(startedAt)}-${n}`);
    }
  }
  // npm treats the nearest folder with a package.json or a node_modules as the project: without this file an agent's `npm i x` in the
  // scratch folder lands in evals/ (twice a stray evals/package.json broke the evals typecheck).
  ensureRunPackageJson(runRoot);
  const log = (m: string): void => console.log(`[eval ${new Date().toLocaleTimeString('en-GB')}] ${m}`);

  let variantLabel: string | null = null;
  if (args.variant) {
    const text = fs.readFileSync(args.variant, 'utf8');
    fs.writeFileSync(path.join(runRoot, 'variant.txt'), text);
    variantLabel = `${path.basename(args.variant)} (sha256 ${crypto.createHash('sha256').update(text).digest('hex').slice(0, 10)})`;
  }

  log(`run folder ${runRoot}`);
  log(`${jobs.length} run(s): ${args.scenarios.join(', ')} x ${args.orchestrators.join(', ')} x ${args.runs}; concurrency ${args.concurrency}${args.fake ? '; FAKE CLI' : ''}${args.plain ? '; PLAIN (bare claude, no console)' : ''}${args.minimal ? '; MINIMAL (one claude -p per run, no console)' : ''}${isSoloArm(args.settings) ? '; SOLO (no spawn and team tools)' : ''}`);
  if (args.revisitDelayMin > 0) log(`revisit delay: the user waits ${args.revisitDelayMin} min after the orchestrator finished before the change request`);
  if (args.arm || args.settings || args.workerModel) log(`arm ${args.arm ?? '(no label)'}${args.workerModel ? `; workers ${args.workerModel}` : ''}`);
  if (args.effort === null) log('orchestrator effort: none (no effort is sent; the orchestratorEffort setting applies)');
  log(`private scratch folder ${path.join(runRoot, 'tmp')} (TMP/TEMP/TMPDIR of the agents), app port ${args.webPort + 100} (EVAL_APP_PORT)`);
  log(`isolated server on 127.0.0.1:${args.serverPort} (web port ${args.webPort} for the session secret only)`);

  const server: ServerHandle = await startServer({
    dataDir: path.join(runRoot, 'data'),
    port: args.serverPort,
    webPort: args.webPort,
    logFile: path.join(runRoot, 'server.log'),
    fake: args.fake,
    variantFile: args.variant ?? undefined,
    plain: args.plain,
    scratchDir: path.join(runRoot, 'tmp'),
    appPort: args.webPort + 100,
  });
  const browser = new BrowserHost();
  const results: RunResult[] = [];

  /** What distinguishes this round from another: stored in results.json as `arm` (the scoreboard compares rounds by it). */
  const arm: ArmInfo = armOf(args);
  const writeResults = (ended: Date): void => {
    const meta = {
      startedAt: startedAt.toISOString(),
      endedAt: ended.toISOString(),
      variant: variantLabel,
      orchestrators: args.orchestrators,
      scenarios: args.scenarios,
      categories: args.categories ?? undefined,
      runsPerCell: args.runs,
      fake: args.fake,
      plain: args.plain,
      minimal: args.minimal,
      solo: isSoloArm(args.settings),
      orchestratorEffort: args.effort ?? 'none',
      arm,
    };
    fs.writeFileSync(path.join(runRoot, 'results.json'), JSON.stringify({ meta, arm, groups: aggregate(results), runs: results }, null, 2));
    fs.writeFileSync(path.join(runRoot, 'summary.md'), renderSummary(results, meta));
  };

  const shutdown = async (): Promise<void> => {
    stopping = true;
    writeResults(new Date());
    await browser.close();
    await server.stop();
  };
  process.once('SIGINT', () => {
    log('interrupted: stopping');
    void shutdown().finally(() => process.exit(130));
  });

  try {
    await server.client.connect(path.join(runRoot, 'ws-events.jsonl'));
    if (args.settings) {
      log(`arm settings: ${JSON.stringify(args.settings)}`);
      const notes = await applyArmSettings(server.client, args.settings);
      for (const n of notes) log(n);
    }
    const ctx: EvalContext = {
      client: server.client,
      browser,
      runRoot,
      timeoutOverrideMs: args.timeoutMin === null ? null : args.timeoutMin * 60_000,
      settleMs: args.settleSec * 1000,
      stuckMs: args.stuckSec * 1000,
      effort: args.effort,
      plain: args.plain,
      solo: isSoloArm(args.settings),
      minimal: args.minimal,
      revisitDelayMin: args.revisitDelayMin,
      log,
    };
    // The permission mode is a global setting: scenarios that need different modes run one mode after the other.
    for (const phase of groupByMode(jobs)) {
      log(`permission mode ${phase.mode}: ${phase.jobs.length} run(s)`);
      await server.client.api('PATCH', '/api/settings', { permissionMode: phase.mode, messagePolicy: 'anyone', maxConcurrentAgents: args.maxAgents });
      await pool(phase.jobs, args.concurrency, async (job) => {
        results.push(await (args.minimal ? runMinimalOne(ctx, job) : runOne(ctx, job)));
        writeResults(new Date());
      });
    }
  } finally {
    await shutdown();
  }

  // The same accounting as --tokens, so tokens.json / tokens.md exist and the scoreboard's group A is filled.
  if (results.length > 0) {
    try {
      const { batch, mdFile } = tokensAndWrite(runRoot);
      log(`token accounting: ${batch.runs.length} run(s) -> ${mdFile}`);
    } catch (err) {
      console.error(`[tokens] automatic accounting failed (run --tokens ${runRoot} later): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log('\n' + renderTable(aggregate(results)));
  const quality = qualitySection(results);
  if (quality) console.log('\n' + renderPlainSection(quality));
  console.log(`\nresults: ${path.join(runRoot, 'results.json')}\nsummary: ${path.join(runRoot, 'summary.md')}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  if (err instanceof Error && !err.message.startsWith('the server rejected') && /unknown|must be|Unknown/.test(err.message)) console.error('\n' + USAGE);
  process.exit(1);
});
