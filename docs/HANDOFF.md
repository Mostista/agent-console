# Handoff for the next session (rewritten 2026-11-10 evening, after cycle 4 closed)

Read this first, then CLAUDE.md, then docs/evals/cycle4.md and docs/cycle5-plan.md. Everything below was checked against the tree on 2026-11-10,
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
- Delegate building to Sonnet 5.5 builder agents (Haiku for trivial work); you plan, review, measure and decide. Since 2026-11-10:
  give a builder a specific coding task (named files, the exact change, what not to touch, the command that proves it is done),
  never an open-ended one. Do the diagnosis yourself first. Report progress to the user as you go.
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
| 4 | docs/cycle4-plan.md | docs/evals/cycle4.md | closed 2026-11-10, decisions final |
| 5 | docs/cycle5-plan.md | docs/evals/cycle5.md (not created yet) | planned, nothing built |

Research for cycle 4: docs/next-steps/cycle4-research.md (7 ranked candidates, 5 scenario ideas, supply-chain notes).

Since cycle 4 a cost verdict needs a baseline run side by side with the arm and n>=5: worker tokens on one scenario spread from
94k to 410k at baseline, and a 20% saving seen at n=3 (repoDigest) was gone at n=5.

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
| `finishNudge` | on | cycle 4: an agent working alone called `finish` in 5 of 5 bugfix runs against 1 of 6 without it, +$0.004 a run |
| `orchestratorTools` | `coordinator` | cycle 1 |
| `workerCacheTtl` | `5m` | cycle 1 |
| `boardAuto`, `textFirstChecks`, `briefSchema`, `gate=report`, `ownership=block`, `stallRule`, `claimGuard` | on | cycle 2 |

Combined effect of the two cycle-3 flips: a kanban run went from about $0.36 to $0.19 and a fixit run from $0.46 to $0.19.

**Tried and kept off (no gain, or a cost):** rtk and caveman token tools (no effect), `orchestratorCacheTtl=5m` (a wake
rewrites 15k tokens), `briefLimit`, review workers (0 real defects in 6 reviews), `evaluator` (passed 6 of 6, nothing to
catch), `testWriter` (+18% cost), `advisorPrompt` (the advisor is reachable, costs $0.185 a call, the model never chooses
it), `workerEffort=low` (no effect), `teamShapes` (never called), and from cycle 4: `scalingRules` (acts on 1 of 6 scenarios and
only by overriding "with a team"), `workerCap=1` (the second worker is spawned after the first, same cost), `redFirstCheck` and
`doneEvidence` (the default orchestrator wrote no `check` or `done` field in 54 spawns, so they never fire), `repoDigest` (no effect
at n=5).

**The finding that shapes cycle 5:** on work that fits one context (every scenario so far, under two minutes), one agent with no
workers passes every check step (243 of 243) at 20 to 45% of the cost of an orchestrator with two workers and in a third to half of
the time; a plain `claude -p` costs the same as that one agent, so the console is free and the workers are the cost. The
orchestrator already works alone unless the request says "with a team". No scenario fails at baseline, five harder ones included
(39 of 39), so verifier structures still have nothing to catch. Unknown: the task size at which a team starts to pay.

**A lesson worth keeping:** the first cycle-3 rounds scored 0 of N everywhere and every failure was an artefact: the spawn
schema advertised disabled worker kinds, a one-bullet `done` list was refused, a check judged requirements the prompt never
stated, a check did not recognise a valid control. Read the failing transcript or app before believing a failure, fix the
harness, re-judge offline with `npx tsx evals/subagents/recheck.ts <run folder>`.

## 4. Exact state of the code

Branch master, nothing pushed. Commits of 2026-11-10 after `a557038`: the eval test fixes, the helper cleanup, and the cycle-4
close (see `git log`). Working tree clean after the last commit.

Verified on 2026-11-10 evening: `npm run typecheck` 0 errors; server 1251; web 428; console-mcp 15; evals 670.

What cycle 4 left in the code:

- Scenarios `chain`, `contract`, `refactor`, `buried` and `fixit-live` (defects only a browser shows) in
  evals/subagents/scenarios-cycle4.ts, all with tests. None fails at baseline; they are cost scenarios.
- Control arms: `--orchestrator-tools solo`, `--minimal`, `--max-workers N`. Arm files in evals/arms/ (solo, one-worker, scaling,
  gates, digest, finish-nudge).
- Settings built and off: `scalingRules`, `workerCap`, `redFirstCheck`, `doneEvidence`, `repoDigest`. Built and on: `finishNudge`
  (server/src/console/nudges.ts `unfinishedCheck`, wired in service.ts `onAgentTurnEnd`; Settings pane row "Finish nudge").
- Shared helpers: server/src/text.ts (`clip`, `oneLine`), server/src/console/kill-tree.ts, web/src/lib/errText.ts,
  evals/subagents/files.ts (`writeJson`, `readJson`, `relDir`).
- Not built: the failure-mode labeler (cycle-4 L1); see docs/cycle5-plan.md section 5.

## 5. What to do next, in order

1. Builder M1 (docs/cycle5-plan.md section 2): the `multi-N` scenario family made from the existing app scenarios and their
   checks, with the `parts` branch in `checkOutcome`. Give the builder the exact part list after checking each prompt works in a
   subfolder.
2. Builder A1: evals/tools/activations.py, a count of how often each console mechanism fired per run folder. Run it over the
   cycle-3 and cycle-4 folders; it answers "is `gate=report` dead" for free.
3. Block A of cycle 5: solo, open and team on `multi-2`, `multi-4`, `multi-8`, n=5, a baseline beside every arm.
4. Blocks B to D as the plan says, then docs/evals/cycle5.md with a Decisions table, this file, the memory, the next plan.

Open questions carried over: test-writer ordering; the evaluator's USD missing from tokens.json; the claim detector should ignore
paths outside the work folder; `waited` matches a progress sentence; `finalAnswer` in run.json is sometimes a mid-run sentence
rather than the last message.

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
- Compare arms in one table (runs, check steps passed, workers, finish called, USD, tokens):
  `python evals/tools/armtable.py base=<run folder> solo=<run folder> ...` (the same arm name pools several folders).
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
- One server test, evaluator.test.ts "timeout: the finish is accepted", can fail under heavy load and passes alone (a retry on the
  temp folder delete was added on 2026-11-10 and did not cure it).
- The harness criterion `spawned` fails by construction in arms that refuse or avoid spawns (cap, scaling, solo by choice): judge
  those arms by check steps (`armtable.py`), not by PASS/FAIL.
- Eval agents run with bypass permissions and can change the machine: on 2026-11-10 one ran `pip install playwright` into the
  user's Python and `playwright install`, which deleted the Chromium build the console's check helper uses (server tests
  check-helper.test.ts then fail with mode `syntax-only`). Repair: `npx playwright-core install chromium-headless-shell` in the repo.
  The harness now sets `PLAYWRIGHT_SKIP_BROWSER_GC=1`.
- Never start `npm run dev` or rebuild shared/console-mcp while a harness run is live: agents load console-mcp/dist at spawn.
- Two harness chains must not share ports; never use 5060 or 5061.
- A stray `evals/package.json` (someone ran `npm i jsdom` there) breaks the evals typecheck; delete it if it reappears.
- The dev servers: `npm run dev` (server 4318, web 5173). Preview through .claude/launch.json, never a shell-started server.
