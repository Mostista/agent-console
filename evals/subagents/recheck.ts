/**
 * Re-judges a finished run offline: npx tsx evals/subagents/recheck.ts <run folder>
 * Opens <run folder>/work/index.html over file:// (as the harness does), runs the scenario's interaction by the id in run.json,
 * writes outcome.recheck.json next to outcome.json and prints the steps. Never touches outcome.json or results.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { BrowserHost, checkApp } from './app-check.js';
import { checkParts } from './multi.js';
import { scenarioById } from './registry.js';
import type { OutcomeCheck } from './types.js';

async function main(): Promise<void> {
  const dir = path.resolve(process.argv[2] ?? '');
  const runJson = path.join(dir, 'run.json');
  if (!process.argv[2] || !fs.existsSync(runJson)) {
    console.error('usage: npx tsx evals/subagents/recheck.ts <run folder containing run.json and work/>');
    process.exit(2);
  }
  const run = JSON.parse(fs.readFileSync(runJson, 'utf8')) as { scenario: string };
  const scenario = scenarioById(run.scenario);
  if (!scenario?.interact && !scenario?.parts) throw new Error(`scenario ${run.scenario} has no interaction check`);
  const host = new BrowserHost();
  let outcome: OutcomeCheck;
  try {
    outcome = scenario.parts
      ? await checkParts(host, path.join(dir, 'work'), scenario.parts)
      : await checkApp(host, path.join(dir, 'work'), scenario.interact as NonNullable<typeof scenario.interact>, path.join(dir, 'app.recheck.png'), { minWords: scenario.minWords });
  } finally {
    await host.close();
  }
  fs.writeFileSync(path.join(dir, 'outcome.recheck.json'), JSON.stringify(outcome, null, 2));
  console.log(`${run.scenario}  ${dir}`);
  for (const s of outcome.steps) console.log(`  ${s.ok ? 'ok  ' : s.soft ? 'soft' : 'FAIL'} ${s.name}${s.detail ? `: ${s.detail}` : ''}`);
  if (outcome.consoleErrors.length > 0) console.log(`  console errors: ${outcome.consoleErrors.slice(0, 3).join(' | ')}`);
  console.log(`  => ${outcome.ok ? 'PASS' : 'FAIL'}: ${outcome.detail}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
