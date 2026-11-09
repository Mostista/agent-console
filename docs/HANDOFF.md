# Handoff (2026-11-09, end of cycle 3, cycle 4 started and paused)

## Mode

The standing mode since 2026-11-08: a loop of research many approaches, build each behind a setting, measure on the eval
harness mini projects, flip winners to defaults, record losers with numbers, write the next plan and start it. Plans are
docs/efficiency-plan.md (cycle 1), docs/cycle2-plan.md, docs/cycle3-plan.md, docs/cycle4-plan.md; measurements are in
docs/evals/efficiency.md (cycle 1), docs/evals/cycle2.md and docs/evals/cycle3.md; the cycle-4 research survey is
docs/next-steps/cycle4-research.md. The user decides nothing by design: every feature is a setting in the Settings pane.

## Where the code stands

Committed on master through `ab380ef` (cycle 3 measurement fixes, cycle-4 plan draft, research survey). After that the
working tree holds the UNCOMMITTED cycle-4 work of four builders, stopped on the user's request at about 09:40:

- **C1 (finished, verified with two live Haiku runs):** control arms for the harness. `--orchestrator-tools solo` (a new
  `orchestratorTools` value: the orchestrator is launched with `--disallowedTools` for spawn and team and the line "You have
  no workers on this run"), `--max-workers N`, `--minimal` (one lean `claude -p` with the scenario prompt, no console; files
  evals/subagents/controls.ts, minimal-run.ts, controls.test.ts, server/src/agent/control-arms.test.ts, arms solo.json and
  one-worker.json). It added a `maxWorkers` setting that overlaps S4's `workerCap`.
- **S4 (finished, tests green at its report):** settings `scalingRules`, `workerCap`, `redFirstCheck`, `doneEvidence`,
  `repoDigest`, all off by default, with a "Spawn discipline" section in the pane, server/src/console/discipline.ts,
  outline.ts, scripts/outline.mjs, cycle4-s4.test.ts (44 tests). `spawn` becomes async when redFirstCheck or repoDigest is on.
- **F2 (stopped mid-way):** was merging `maxWorkers` into `workerCap`, flipping the two cycle-3 defaults (`orchestratorModel`
  to `claude-sonnet-5-5`, `orchestratorEffort` to `low`, harness `--orchestrator-effort` default to `none`) and giving the
  minimal arm the lean prefix (`--tools`, `--exclude-dynamic-system-prompt-sections`, effort low). Check what landed: grep for
  `maxWorkers` (should be gone), the fallbacks in server/src/agent/manager.ts getSettings, web/src/components/GlobalSettings.tsx,
  web/e2e/settings.ts, evals/subagents/args.ts and controls.ts. Its last message said an evaluator timing test failed under
  load and the evals suite had not been rerun.
- **H3 (stopped mid-way):** the hard scenario pack: chain.ts, contract.ts, buried.ts with tests and fixtures are on disk
  (`refactor-lib` fixture exists; refactor.ts does not yet), scenarios-cycle4.ts and the registry edit may be partial. It
  was about to run the browser-based smoke runs. Check `npx vitest run --config evals/vitest.config.ts` and the registry
  (evals/subagents/registry.ts) before trusting any of it.

On the stopped tree `npm run typecheck` passes; server 1234/1235 (evaluator.test.ts "timeout: the finish is accepted" fails only under load, passes alone), web 428/428, console-mcp 15/15, evals 655/662: the 7 failures are H3's unfinished `buried` scenario (4 browser tests) and the registry/requirement-count tests that list the half-registered cycle-4 scenarios. Committed as WIP so nothing is lost. Before continuing: run
`npm test`, finish F2's list by hand or with a new builder, finish H3 (refactor scenario, registry, smoke runs), then commit.

## What cycle 3 found (docs/evals/cycle3.md)

72 scored runs plus 22 confirmation runs, every outcome check passed, so decisions rest on direct effects:

- **Sonnet 5.5 as orchestrator** matches Opus on every scenario at -38% (kanban) to -53% (fixit) per run; its one failure
  mode, `finish` while workers run, happens in 10-15% of runs and `finishWaits` turns it into a one-turn wait. Decided:
  default `claude-sonnet-5-5`.
- **Low orchestrator effort** cuts the run by 36-42% on Opus and 18% on Sonnet with every step passing; the low-effort
  orchestrator checks less (fewer Bash calls, no screenshots). Decided: default `low`. Sonnet + low confirmed on kanban
  ($0.185), fixit ($0.186), hard bugfix ($0.061), team-shared ($0.174): every check passed; one no-worker finish slip.
- Kept on: `finishWaits`, `reviewerRuns` (6 of 6 reviewers now run the check; cycle 2: 0 of 3). Kept off: review workers,
  evaluator, test writer (+18%), advisor prompt (reachable, costs $0.185 a call, never chosen), worker effort, team shapes:
  none found anything because nothing was left to find.
- Block A lessons: the first "0 of N" rounds were harness artefacts (disabled spawn kinds still advertised, a 2-bullet
  minimum on `done`, unstated requirements, an unrecognised sort control). Fixed in code; read the failure text before ranking.

## What cycle 4 is for (docs/cycle4-plan.md)

1. A scenario pack whose baseline fails sometimes (chain, contract, refactor, buried), or no verifier can be ranked.
2. Control arms to learn what the console buys over a single agent (solo, one worker, minimal).
3. Spawn discipline (scaling rules, worker cap) as the direct cost lever; gate hygiene (red-first check, evidence per bullet);
   repo digest; a failure-mode labeler for a reliability metric at ceiling.

Measurement from cycle 4 on uses the product defaults (Sonnet, low effort) unless an arm says otherwise. Run chains with
their own `EVAL_SERVER_PORT`/`EVAL_WEB_PORT` (5039-5054 were used), at most three or four at once (four produced Chrome
start-up stalls of 2-10 minutes in Bash steps), logs in `.tmp/ab/<arm>.log`, folders under evals/.runs/, offline re-judge with
`npx tsx evals/subagents/recheck.ts <run folder>`, a digest script pattern in the session scratchpad (`digest.py`: overview
row, failures, per-run lines, the cost row from tokens.md).

## Harness notes

- A kanban app may sort by a select whose options do not say "due" (named by aria-label), a checkbox, or a button; the check
  now accepts all three. Other scenarios may hide the same class of false failure: read the failing app before ranking.
- The claim detector flags temp-folder test scripts as "claimed not written" (3 false positives); `waited` once matched a
  mid-run progress sentence; the evaluator's USD is missing from tokens.json; the fixit prompt ("review this app with a team")
  makes every orchestrator spawn its own `reviewer`, so fixit has no no-reviewer baseline.
- The usage limit on the Max plan stops harness runs mid-way and leaves partial folders; delete them before analysis.
