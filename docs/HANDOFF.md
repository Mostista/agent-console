# Handoff for the next session (written 2026-11-10; state verified on commit c4eca5b plus this file)

Read this first, then CLAUDE.md, then docs/cycle4-plan.md. Everything below was checked against the tree on 2026-11-10,
not copied from memory.

## 1. What the user wants and how they want it done

The project is a local web app that runs a team of real `claude` CLI processes on the user's Max plan (no API key, ever).
Since 2026-11-08 the standing instruction is an improvement loop, in the user's words: "keep making a cycle of next steps
then improvement next steps then improvement", and "dont just write it, after writing it execute on it".

- Goals in order: fewer tokens, equal or higher quality, agent structures more reliable than Claude Code's own teams.
- Never one approach only: research many (repos, papers, what others did), build each behind a setting, measure on mini
  projects, keep winners, record losers with numbers, write the next plan and start it at once.
- Do not ask about design choices. Decide alone, as long as the feature is modular and can be switched off in the Settings
  pane. The mockup (docs/mockups/main-screen.html) is the visual spec.
- Delegate building to Sonnet 5.5 builder agents (Haiku for trivial work); you plan, review, measure and decide.
- Third-party tools may be tried if they are not malware; test that quality holds. Do not install unreviewed code.
- Nothing has ever been pushed to GitHub and the user has not asked for it. Commit locally after each step.
- The user sometimes says "stop, we continue later". Then stop every agent and harness process, commit, update this file.
- The memory folder (`C:\Users\me\.claude\projects\C--agent-console\memory\`) holds the same preferences; keep it current.

## 2. The loop, concretely

| Cycle | Plan | Results | Status |
|---|---|---|---|
| 1 | docs/efficiency-plan.md | docs/evals/efficiency.md | closed |
| 2 | docs/cycle2-plan.md | docs/evals/cycle2.md | closed |
| 3 | docs/cycle3-plan.md | docs/evals/cycle3.md | closed 2026-11-09, decisions final |
| 4 | docs/cycle4-plan.md | docs/evals/cycle4.md (not created yet) | built about 70%, nothing measured |

Research for cycle 4: docs/next-steps/cycle4-research.md (7 ranked candidates, 5 scenario ideas, supply-chain notes).

Decision rule used in every cycle: a default flips when quality holds on every run and the direct effect is at least 5% of
the run, or the change fixes a measured miss. Per-run USD alone never decides, because identical baselines differ by 10 to
20%. Judge by direct effect: prefix tokens, orchestrator output tokens, API turns, worker count, refusals, screenshots.

## 3. What has been tried, and what worked

**Now product defaults (measured wins):**

| Setting | Value | Evidence |
|---|---|---|
| `orchestratorModel` | `claude-sonnet-5-5` | cycle 3: -38% (kanban) to -53% (fixit) per run against Opus, 20 of 20 runs correct |
| `orchestratorEffort` | `low` | cycle 3: -36 to -42% on Opus, -18% on Sonnet; Sonnet + low confirmed on 4 scenarios, 12 runs, every check passed |
| `finishWaits` | on | without it 1 in 10 Sonnet runs finishes while workers run and is refused; with it that is a one-turn wait |
| `reviewerRuns` | on | 6 of 6 reviewers now run the check (cycle 2: 0 of 3); only matters when review workers are on |
| `orchestratorTools` | `coordinator` | cycle 1 |
| `workerCacheTtl` | `5m` | cycle 1 |
| `boardAuto`, `textFirstChecks`, `briefSchema`, `gate=report`, `ownership=block`, `stallRule`, `claimGuard` | on | cycle 2 |

Combined effect of the two cycle-3 flips: a kanban run went from about $0.36 to $0.19 and a fixit run from $0.46 to $0.19.

**Tried and kept off (no gain, or a cost):** rtk and caveman token tools (no effect), `orchestratorCacheTtl=5m` (a wake
rewrites 15k tokens), `briefLimit`, review workers (0 real defects in 6 reviews), `evaluator` (passed 6 of 6, nothing to
catch), `testWriter` (+18% cost), `advisorPrompt` (the advisor is reachable, costs $0.185 a call, the model never chooses
it), `workerEffort=low` (no effect), `teamShapes` (never called).

**The finding that shapes cycle 4:** every scenario is at the quality ceiling. In 26 of 27 fixit runs the orchestrator found
all four seeded defects itself before spawning anyone, and Opus fixed three planted bugs across 20 files alone in 38 s. So
no verifier structure (reviewer, evaluator, test writer) can show value until a baseline fails for a real reason. Also
unknown: what the console buys over a single agent, since no control arm had ever run.

**A lesson worth keeping:** the first cycle-3 rounds scored 0 of N everywhere and every failure was an artefact: the spawn
schema advertised disabled worker kinds, a one-bullet `done` list was refused, a check judged requirements the prompt never
stated, a check did not recognise a valid control. Read the failing transcript or app before believing a failure, fix the
harness, re-judge offline with `npx tsx evals/subagents/recheck.ts <run folder>`.

## 4. Exact state of the code

Branch master, last commits: `c4eca5b` (WIP cycle 4), `ab380ef`, `5554820`, `52b8518`, `0698332`, `2b3bc32`. Working tree
clean apart from this handoff commit. Nothing pushed.

Verified on 2026-11-10: `npm run typecheck` 0 errors; server 1235/1235; web 428/428; console-mcp 15/15; evals 655/662.

**Built and working (cycle 4):**

- Control arms (builder C1): `--orchestrator-tools solo` (orchestrator launched without spawn and team, told it has no
  workers), `--max-workers N` (harness flag that sets the product setting `workerCap`; the separate `maxWorkers` setting was
  removed), `--minimal` (one lean `claude -p` with the scenario prompt and no console, same lean tool list and effort low).
  Files: evals/subagents/controls.ts, minimal-run.ts, controls.test.ts, server/src/agent/control-arms.test.ts; arms
  evals/arms/solo.json and one-worker.json. Two live Haiku runs passed.
- Five settings, all off by default, in a "Spawn discipline" pane section (builder S4): `scalingRules` (55-word playbook
  rule), `workerCap` (0, 1, 2, 3, 6), `redFirstCheck` (runs the brief's check before the worker starts and reports a vacuous
  or broken check), `doneEvidence` (one evidence line per done bullet, else one bounce), `repoDigest` (`outline`: our own
  scripts/outline.mjs, no third-party code). Code: server/src/console/discipline.ts, outline.ts, cycle4-s4.test.ts (44
  tests). Note `spawn` is async when redFirstCheck or repoDigest is on.
- Default flips of cycle 3 are applied in the manager, the pane and the e2e fixture, and the harness now sends no effort
  flag by default (`--orchestrator-effort none`), so measurements use product defaults.

**Unfinished (builder H3 was stopped mid-way): the hard scenario pack.** All four modules, tests and fixtures exist and are
registered (evals/subagents/chain.ts, contract.ts, refactor.ts, buried.ts, hard-dom.ts, scenarios-cycle4.ts; fixtures
chain-good, contract-good, contract-seed, refactor-lib, buried-good). The 7 failing eval tests are all here:

1. buried.test.ts, 4 tests: the check and the hand-made good build disagree (the good build fails 3 steps). Either the
   fixture evals/subagents/fixtures/buried-good or the probes in buried.ts are wrong; open the fixture in a browser and
   compare with the step that fails.
2. interaction-support.test.ts, 2 tests: the pinned scenario list and category list do not include the four new ids, and
   the refactor prompt mentions workers where an old rule says prompts in that group must not. Update the lists; decide
   whether the new scenarios belong to that group at all.
3. metrics.test.ts, 1 test: the `chain` scenario's `requirements` name a step ("add an item") that the check does not
   emit under that name. Make the requirement text and the step name match.

No smoke run of any cycle-4 scenario has happened. `chain` and `buried` have no seed fixture on purpose: they are
greenfield builds.

**Not started:** the failure-mode labeler (L1 in the plan), the analyst pass and docs/evals/cycle4.md, every measurement
block of cycle 4.

## 5. What to do next, in order

1. Fix the 7 failing eval tests (section 4). A Sonnet builder can do it; give it that section and the three file names.
2. Smoke-run each new scenario once with a Sonnet orchestrator and fix any check that throws. A failing step is fine, a
   crashing check is not.
3. Cycle 4 block A: baseline n=3 on chain, contract, refactor, buried with the product defaults, plus Opus n=3. Keep a
   scenario only if a baseline fails at least 1 run in 3 for a real reason; harden once, then drop.
4. Block B, control arms: solo, one-worker, minimal and the baseline on team, team-shared, fixit, bugfix and the surviving
   new scenarios. This answers what the console buys.
5. Block C, spawn discipline: scalingRules, workerCap 1 and 2, both. Blocks D (redFirstCheck, doneEvidence) and E
   (repoDigest). Kill criteria are in docs/cycle4-plan.md section 4.
6. Have a Sonnet analyst write docs/evals/cycle4.md with a Decisions table (give it the arm-to-folder list, as in cycle 3),
   flip defaults, update this file and the memory, write docs/cycle5-plan.md and start it.

Open questions carried from cycle 3 (docs/evals/cycle3.md, end): a nudge for "stopped without calling finish" when no
worker is running (seen 1 in 3 on the hard bugfix with both models); test-writer ordering; a visual defect only a
screenshot catches, because the low-effort orchestrator takes none; small harness fixes (claim detector should ignore paths
outside the work folder, `waited` matches a progress sentence, evaluator USD missing from tokens.json, the fixit prompt
makes every orchestrator spawn its own reviewer).

## 6. How to run and read measurements

One arm (each concurrent invocation needs its own two ports; 5039 to 5054 and 5071 to 5076 were used so far; never 5060 or 5061, fetch() refuses them and the harness now rejects them):

```bash
EVAL_SERVER_PORT=5071 EVAL_WEB_PORT=5072 npm run eval:subagents -- --scenarios kanban --orchestrator sonnet --worker-model sonnet --runs 3 --arm my-arm --settings @evals/arms/shapes.json > .tmp/ab/my-arm.log 2>&1
```

- Scenarios: todo, followup, tip, pomodoro, palette, team, revisit, control, team-shared, kanban, fixit, bugfix-easy,
  bugfix, and the unproven chain, contract, refactor, buried. Arms are JSON settings files in evals/arms/.
- Flags: `--orchestrator opus|sonnet|haiku`, `--orchestrator-effort <level|none>` (default none), `--orchestrator-tools
  solo`, `--max-workers N`, `--minimal`, `--revisit-delay <min>`, `--tokens <folder>` (token accounting only, no agents).
- Output: `.tmp/ab/<arm>.log`, and evals/.runs/<stamp>/ with summary.md, results.json, tokens.md, tokens.json and per run
  <scenario>/<orch>-<n>/ (transcripts/*.cli.jsonl, outcome.json, metrics.json, run.json, work/).
- Read results fast: `python evals/tools/digest.py <arm> [<arm> ...]` prints the overview row, failures, per-run lines, the
  cost row and the quality-signals row for each `.tmp/ab/<arm>.log`. `python evals/tools/errs.py <run folder> [pattern...]`
  prints console refusals and matching tool results from the transcripts.
- Re-judge a stored run after fixing a check: `npx tsx evals/subagents/recheck.ts <run folder>`.
- Run 5 runs per arm when a default depends on it, 3 otherwise. Chain arms in one background shell (`run() { ... }; run a;
  run b`) and keep to three chains at once: four caused headless-Chrome start-up stalls of 2 to 10 minutes.
- The Max plan has a 5-hour usage limit. When it hits, harness runs and builder agents die mid-way: stop them, delete the
  partial folders under evals/.runs/ and rerun after the reset (it reset at 04:00 Asia/Dubai last time).
- Analysis scripts of earlier cycles are in .tmp/analysis2/ and .tmp/analysis3/ (git-ignored, on this machine only).

## 7. Rules that bite (all from CLAUDE.md or learned the hard way)

- Bind 127.0.0.1 only. Spawn `claude.exe` with no shell. Strip every `CLAUDE*` and `ANTHROPIC*` variable. Never an API key,
  never `--bare`. Explicit model ids only (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`).
- Live CLI tests inside builders use `claude-haiku-5-5` and trivial prompts, about 20 per phase. The eval harness is the
  place for real Opus and Sonnet runs.
- After editing shared/ or console-mcp/ rebuild them (`npm run build -w shared`, `npm run build -w console-mcp`): the
  server and the harness consume the dist.
- Most source files are CRLF, some docs and newer eval files are LF. Use the Edit tool or an exact-match replacement that
  detects the file's line ending; never rewrite an existing file wholesale. A Python replacement that assumes CRLF on an LF
  file silently matches nothing.
- Long shell heredocs with apostrophes fail in this Git Bash tool; write long files with the Write tool.
- Do not edit docs/research/ or docs/BUILD-PLAN.md. UI questions go to docs/DESIGN-QUESTIONS.md.
- Give each builder a disjoint set of files and say which files other builders own. Two builders adding overlapping
  settings (`maxWorkers` and `workerCap`) cost a merge pass last time.
- server/test/helpers.ts pins product defaults off unless `makeRuntime({ productDefaults: true })`; a test that needs a
  setting must switch it on.
- One server test, evaluator.test.ts "timeout: the finish is accepted", can fail under heavy load and passes alone.
- A stray `evals/package.json` (someone ran `npm i jsdom` there) breaks the evals typecheck; delete it if it reappears.
- The dev servers: `npm run dev` (server 4318, web 5173). Preview through .claude/launch.json, never a shell-started server.
