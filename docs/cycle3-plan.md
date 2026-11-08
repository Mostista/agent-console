# Cycle 3 plan: a quality signal that can move, Sonnet-led teams, reviewers that run (2026-11-09)

Inputs: docs/cycle2-plan.md (what was built), docs/evals/cycle2.md (what was measured and its Decisions section), and the
two research passes in docs/next-steps/. The mode is unchanged: several approaches per goal, each behind a setting, measured
on mini projects, winners become defaults, losers are recorded with their numbers.

## 1. What cycle 2 settled and what it left open

Settled (docs/evals/cycle2.md, Decisions): board-auto, text-first checks, the typed report, the report gate, file ownership
(block) and both guards are on by default; the structured brief always reaches the worker; the orchestrator keeps the 1-hour
cache; brief limit, effort, advisor, reviewer and test-writer stay off.

Open, in order of value:

1. **The outcome check is at ceiling.** Every arm on `team-shared`, baseline included, passed 10 of 10 steps, so no structure
   could show a quality gain. Without a scenario where the baseline fails sometimes, cycle 3 cannot rank structures either.
2. **A Sonnet orchestrator is about 60% cheaper per run** ($0.206 vs $0.525 on `team`, $0.258 vs $0.717 on `team-shared`)
   and built every app. Its one failure mode is a `finish` call right after spawning (3 of 15 runs), which the guard refuses.
3. **Reviewers passed by reading.** Read-only, PASS 3 of 3, ran nothing, $0.049 each. The prompt now requires a run, but no
   round has shown a reviewer finding a real defect, because nothing in the scenarios had one.
4. **Levers never exercised:** `orchestratorEffort` (the harness pins the orchestrator's effort), the Opus advisor (configured
   in every settings file, never called), the evaluator (not built), the test-writer kind (not measured).
5. **Harness hygiene:** parallel rounds shared `/tmp/nt` and port 9333; the `waited` criterion matched a retraction; the claim
   detector fired on an accurate message about one worker.

## 2. Settings added this cycle (all in the Settings pane)

| Setting | Type | Default | What it does |
|---|---|---|---|
| `orchestratorModel` | `'claude-opus-5-5' \| 'claude-sonnet-5-5'` | `'claude-opus-5-5'` | Model for new orchestrators (a per-agent model still wins). Flips only on the n≥5 result of block B below |
| `finishWaits` | boolean | true | `finish` while own workers are running replies "waiting: N workers running; finish again when they report" and is not an error; the harness counts it as a wait, not a refusal |
| `reviewerRuns` | boolean | true | The reviewer is spawned with the team `check` and a one-line headless page check; PASS without a run is rewritten to FIX by the server |
| `evaluator` | `'off' \| 'firstFinish'` | `'off'` | One-shot `claude -p` (Sonnet, read-only, ≤12 turns) on the first `finish`: brief, board, file list, gate output; JSON misses refuse that finish once (structures #5) |
| `advisorPrompt` | boolean | false | With `orchestratorAdvisor=opus`, the playbook asks for one advisor call before the plan and one before `finish` |
| `workerEffort` | `'default' \| 'low' \| 'medium'` | `'default'` | `--effort` for workers whose config has none |

## 3. Builders

Same rules as cycle 2 (CLAUDE.md; Sonnet 5.5 builders; owned files only; nothing committed by builders; tests required;
rebuild shared and console-mcp dist).

- **H1 Harness: scenarios that can fail.** (a) `kanban`: a three-column board with drag or move buttons, per-card edit, a
  due-date sort, a search, and localStorage; its check has 14 steps including edge cases (empty title refused, move keeps
  order, search survives reload). (b) `fixit`: a prebuilt app (fixture) with four seeded defects of different kinds (a logic
  bug, an off-by-one in CSV, a missing persistence call, a broken keyboard handler) and the request "review this app with a
  team and fix what is wrong, change nothing else"; the check counts defects fixed and regressions introduced. This is the
  scenario that can judge reviewers, evaluators and test-writers. (c) `bugfix`: a 12-file Node library fixture with one bug
  reproduced by a failing test; measures shape C (scouts) against one writer. (d) Hygiene: a private scratch dir and port per
  run, `waited` ignores retractions, claim detector scoped to "the job is done", `--orchestrator-effort none`, `--sonnet-workers`
  already default. Files: evals/subagents/*, evals/subagents/fixtures/*. ~500 lines.
- **S1 Settings scaffold** for §2 (shared, validate, manager, pane, fixtures, tests). ~120 lines.
- **F1 finishWaits + orchestratorModel.** `finish` with running own workers: when `finishWaits`, reply the waiting text,
  keep the agent alive, no error; the criterion `d finish` in the harness treats it as a wait. `orchestratorModel` default
  read where new orchestrators get their model (server/src/agent/roles.ts default config). ~120 lines.
- **R1 Reviewer that runs.** With `reviewerRuns`, the spawn of a review kind gets the team `check` (or the test-writer's
  command) and a headless check helper the server writes into the work dir (`console-check.mjs`: loads index.html with
  Playwright if the repo has it, else fetches it with node and asserts no script errors from a jsdom-free parse); the reviewer
  note requires running both; the server rewrites a PASS whose Verified line names no run into FIX with "nothing was run".
  Measured on `fixit`. ~200 lines.
- **E1 Evaluator.** server/src/console/evaluator.ts: on the first `finish` when `evaluator=firstFinish`, spawn a one-shot
  `claude -p` (Sonnet 5.5, `--tools Read,Glob,Grep,Bash`, `--max-turns 12`, lean env, no console tools) with the user's brief,
  the board, the file list and the gate output; parse `{verdict, misses:[{requirement, evidence}]}`; misses refuse that finish
  once with the list; the second finish passes. Metric `evaluatorCatch` on `fixit`. ~350 lines.
- **A1 Advisor prompt and probe.** One playbook line behind `advisorPrompt`; a probe script (`npm run probe:advisor`) that runs
  one Sonnet `-p` call with the advisor settings and prints whether `advisor_message` appears, so "not available" and "not
  called" are told apart. ~60 lines.
- **T1 Token levers left over.** `workerEffort`; re-run `effort-low` with the harness not pinning effort; measure both on
  `team` and `kanban`. ~40 lines.

## 4. Measurement blocks (Opus 5.5 orchestrator and Sonnet 5.5 workers unless the arm says otherwise; 3 runs, n≥5 for B)

| Block | Arms | Scenarios | Decides |
|---|---|---|---|
| A ceiling | baseline | `kanban`, `fixit`, `bugfix` | that the new scenarios fail sometimes at baseline; if `kanban` is 3/3 again, harden it before anything else |
| B model | Opus baseline, Sonnet baseline, Sonnet + finishWaits, n≥5 each | `kanban`, `fixit` | `orchestratorModel` default; the premature-finish rate with finishWaits |
| C verify | reviewerRuns, evaluator, reviewer+evaluator, testWriter | `fixit` | which verifier finds seeded defects per dollar; evaluatorCatch, reviewCatch |
| D shapes | shape C (scouts then one writer) vs one writer | `bugfix` | whether parallel reads pay on a read-heavy task |
| E effort | effort-low (orchestrator), workerEffort low, advisorPrompt | `team`, `kanban` | three untested levers |

Decision rule as before: a default flips when quality holds on every run and the direct effect is at least 5% of the run, or
the change fixes a measured miss; zero-risk changes may flip on a smaller effect with the reasoning written down.

## 5. Not this cycle

- Changing the default orchestrator model before block B has n≥5 on scenarios that can fail.
- ~~Hiding disabled kinds from the spawn schema~~: done in block A after all. Every fixit baseline run (Opus and Sonnet) lost two
  spawn calls to `kind: review` / `kind: tests` refusals, because the schema advertised kinds the settings had off. The console
  server now passes the kinds that are on (`CONSOLE_KINDS`) to the orchestrator's MCP server, which lists `kind` only for them
  (none by default), and a kinds change relaunches the orchestrator like a playbook change (docs/evals/cycle3.md, block A).
- Third-party token tools: nothing new since cycle 1's survey met the bar (docs/next-steps/cycle2-tokens.md §2); re-survey in
  cycle 4.
