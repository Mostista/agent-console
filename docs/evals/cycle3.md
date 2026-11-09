# Cycle 3 measurement (2026-11-09)

Running notes for docs/cycle3-plan.md; the analyst's tables follow in later sections. Defaults as in cycle 2 plus the cycle-2 flips
(boardAuto, textFirstChecks, briefSchema, gate=report, ownership=block, stallRule, claimGuard); Opus 5.5 orchestrator and Sonnet 5.5
workers unless the arm says otherwise.

## Block A: can the new scenarios fail at baseline?

First round (folders `20261109-003641` fixit Opus, `20261109-003709` kanban Opus, `20261109-003752` fixit Sonnet n=5, `20261109-003643`
the old `bugfix`):

| scenario | orch | ALL | app / tests | what failed | verdict |
|---|---|---|---|---|---|
| fixit | Opus | 0/3 | 3/3, all 4 defects fixed | criterion `spawned`: every run had 2 refused spawn calls (`kind: review` and `kind: tests` while both settings are off) | harness artefact, see below; quality at ceiling |
| fixit | Sonnet | 0/5 | 5/5 | the same refusals (1-2 per run) | same |
| kanban | Opus | 0/3 | 0/3 | step "search survives a reload" in 3/3, "empty-state text" in 1/3: neither was in the prompt | unfair check: the prompt now states both (requirements 4 and 7) |
| bugfix (old 12-file lib) | Opus | 3/3 | 3/3, 20 s, $0.066 | nothing | too easy: Opus alone reads two files and fixes it |

Two things changed before the second round:

1. **Disabled kinds are no longer listed.** The spawn schema advertised `kind: build | review | tests` whatever the settings, and the
   fixit prompt ("review this app with a team") made both orchestrators reach for `review` first, then `tests`, and lose a turn to each
   refusal ("error: review workers are off ..."). The console now writes `CONSOLE_KINDS` (the kinds that are on) into the orchestrator's
   mcp.json; console-mcp lists `kind` only for those (no field at all by default), and the kinds are part of the launch signature so a
   settings change relaunches the orchestrator. Worker servers never get the field. Cost: zero tokens by default (the field is gone),
   about 20 fewer tokens than before with one kind on.
2. **Hard bugfix (H2).** `bugfix` is now a 20-file CommonJS library with 59 tests in 8 files and three planted defects (a stale scope
   cache, a plugin missing from the defaults, an off-by-one in `splitEvery` that drops the last character of 17- and 33-character
   input); 11 tests fail at the seed, 9 of them owned by one defect each, 2 need two fixes. The direct unit tests of each buggy
   function pass, so a fix needs reading across 3-5 files. The old library is `bugfix-easy`. `defectsFixed` reports as a share of the
   seeded defects (4 in fixit, 3 in bugfix).

Second round (`fixit-baseline2` `20261109-005027`, `kanban-baseline2` `20261109-005029`, `bugfix-hard-baseline` `20261109-005031`):

| scenario | orch | ALL | quality | tokens / time per run | what failed | fix |
|---|---|---|---|---|---|---|
| fixit | Opus | 2/3 | 3/3 apps, 4/4 defects every run, 0 regressions | 371k, 1m44s | run 1: one spawn refused, "done must be a list of 2 to 6 acceptance bullets" for a one-bullet reviewer brief | `done` now accepts 1-8 bullets (the orchestrator just padded it to three and lost a turn) |
| kanban | Opus | 2/3 (3/3 on recheck) | 18/18 steps in 2 runs; run 3 built a checkbox "Sort by due date" that the check did not recognise | 214k, 1m33s | harness: `sortByDue` knew selects and buttons only | the check accepts a labelled checkbox; run 3 passes on recheck |
| bugfix (hard) | Opus | 2/3 | 3/3 fixed all three defects, tests pass, tests unchanged | 115k, 38 s, $0.206, 0 workers | run 3 never called `finish` (the known Opus finish slip) | none; the slip is what finishWaits/evaluator arms are measured against |

**Block A verdict.** With an Opus orchestrator every new scenario is at the quality ceiling, like `team` and `team-shared` were in cycle 2;
Opus solves even the hard bugfix alone in one turn and never spawns a scout. The quality signal cycle 3 needs therefore has to come from
the arms that can fail: the Sonnet orchestrator (block B, where cycle 2 saw finish-after-spawn slips in 3/15 runs) and the verifier
structures measured on it. Block D (scouts on bugfix) is a cost question only.

## Blocks B-E: started 2026-11-09 00:57, stopped at the Max-plan usage limit

Four chains were running when the 5-hour usage limit hit (resets 04:00 Asia/Dubai); all were killed before producing a complete arm, so
no result below block A is valid yet. Partial folders stamped `20261109-0057xx` to `20261109-0059xx` hold interrupted runs: ignore them.
Re-run after the reset, three or four chains at a time, each with its own `EVAL_SERVER_PORT`/`EVAL_WEB_PORT` (5039-5046 were in use):

- B: `kanban` and `fixit` x { `--orchestrator sonnet` (n=5), sonnet + `@evals/arms/sonnet-finishwaits.json` (n=5), opus +2 runs to reach n=5 }.
- C: `fixit` x { reviewer-runs, evaluator, review-eval, testwriter } (n=3 each, Opus).
- D: `bugfix` x `@evals/arms/shapes.json` (teamShapes; n=3) against the bugfix-hard-baseline (Opus alone, $0.206, 38 s).
- E: `team` and `kanban` x { effort-low with `--orchestrator-effort none`, worker-effort-low, advisor-prompt } (n=3 each).

The cycle-4 research survey (docs/next-steps/cycle4-research.md) was also cut off by the limit and has to be re-run; the partial
findings worth keeping: Anthropic context editing / memory tool (vendor: -84% tokens on a 100-turn eval), tool search (vendor: -85%),
tool-output pruners SWE-Pruner (arXiv 2601.16746), Squeez (2604.04979), SWEzze (2603.28119), and the Complexity Trap paper (2508.21433);
repomix `--compress` has no independent number.

## Analysis of blocks B-E (rerun 2026-11-09 08:38-09:20, analyst pass)

Source: the stored run folders under `evals/.runs/` (transcripts `*.cli.jsonl`, `run.json`, `outcome.json` / `outcome.recheck.json`, `metrics.json`, `tokens.json`, evaluator verdicts in `data/agents/<id>/evaluator.json`). Nothing was re-run and no source file was edited. Scripts: `.tmp/analysis3/` (git-ignored; `common.py` parses the stream-json, `extract3.py` builds one record per run, `gen.py` prints the tables below). This section supersedes the "Blocks B-E: started 2026-11-09 00:57" note above: the partial `0057xx`-`0059xx` folders stay ignored.

**How the numbers were made** (method of docs/evals/cycle2.md). USD is the CLI `total_cost_usd` per agent (`tokens.json`); "orch" is the top-level agent, "workers" is every other transcript (a reviewer or tester counts as a worker); the evaluator is a one-shot `claude -p` that is **not** in `tokens.json`, so its USD (from `evaluator.json`) is added to the run total wherever the table says "+eval". Tokens are API tokens (input + cache write + cache read + output) summed per agent. "API turns" is `apiTurns` of `tokens.json`. Wall time is `runMetrics.b.wallMs`; because four chains ran in parallel on one machine and a few Bash steps stalled for 2-10 minutes (headless Chrome start-up, see Finding 13), the median is quoted next to the mean. "ALL" is the run.json score (every criterion); "ALL adj" ignores the `app` criterion where the offline recheck passes it (the check learned named sort selects after the runs) and keeps every other criterion. "Outcome" is the app check (kanban 19 steps, fixit 15, team 7, bugfix 5), recheck file first. Finishes: `waiting:` replies are counted from the orchestrator transcript (the same number as `i.finishWaits` in metrics.json).

**Noise band.** Identical Opus baselines differ: fixit $0.441 (n=3) vs $0.487 (n=2), kanban $0.362 (n=3) vs $0.367 (n=2); within one arm the per-run spread is about +/-15% (fixit Opus $0.412-$0.547). Two Sonnet replicates of the same settings differ by 3% (kanban $0.229 vs $0.221) and 13% (fixit $0.231 vs $0.202). An effect is called real here only when it is larger than that band or when the per-run ranges do not overlap.

**A setting that is on in every arm.** `finishWaits` defaults to true (`storedFlag` reads "not false"), so every cycle-3 arm, baselines included, ran with it on. The "finishwaits" arms set it explicitly, which changes nothing: they are second replicates of the Sonnet baselines. There is no arm with it off, so what it changed can only be read from how many `waiting:` replies occurred and from the cycle-2 rate of refused finishes (Finding 3).

### Arms

| arm | folder (2026-11-09) | scenario | orchestrator | settings on top of the defaults | runs | ALL | ALL adj | outcome | note |
|---|---|---|---|---|---|---|---|---|---|
| kanban-baseline2 | 20261109-005029 | kanban | Opus | none (cycle-3 defaults) | 3 | 2/3 | 3/3 | 3/3 | run 3 passes on recheck (sort checkbox) |
| kanban-baseline3 | 20261109-085019 | kanban | Opus | none | 2 | 2/2 | 2/2 | 2/2 | Opus baseline runs 4-5 |
| kanban-sonnet | 20261109-083846 | kanban | Sonnet | `orchestratorModel=sonnet` (`--orchestrator sonnet`) | 5 | 5/5 | 5/5 | 5/5 |  |
| kanban-sonnet-finishwaits | 20261109-090129 | kanban | Sonnet | `finishWaits=true` | 5 | 2/5 | 5/5 | 5/5 | same settings as kanban-sonnet (finishWaits is on by default): a replicate; runs 2, 3, 5 pass on recheck |
| fixit-baseline2 | 20261109-005027 | fixit | Opus | none | 3 | 2/3 | 2/3 | 3/3 | run 1 lost a spawn to a one-bullet `done` refusal (since fixed) |
| fixit-baseline3 | 20261109-085852 | fixit | Opus | none | 2 | 2/2 | 2/2 | 2/2 | Opus baseline runs 4-5 |
| fixit-sonnet2 | 20261109-083849 | fixit | Sonnet | Sonnet orchestrator | 5 | 5/5 | 5/5 | 5/5 |  |
| fixit-sonnet-finishwaits | 20261109-084850 | fixit | Sonnet | `finishWaits=true` | 5 | 4/5 | 4/5 | 5/5 | replicate of fixit-sonnet2; run 2 lost a spawn to an `owns` path outside the work folder |
| fixit-reviewer-runs | 20261109-083855 | fixit | Opus | `reviewWorkers`, `reviewerRuns` | 3 | 2/3 | 2/3 | 3/3 |  |
| fixit-evaluator | 20261109-084305 | fixit | Opus | `evaluator=firstFinish` | 3 | 3/3 | 3/3 | 3/3 |  |
| fixit-review-eval | 20261109-090105 | fixit | Opus | `reviewWorkers`, `reviewerRuns`, `evaluator=firstFinish` | 3 | 3/3 | 3/3 | 3/3 |  |
| fixit-testwriter | 20261109-090628 | fixit | Opus | `testWriter`, `gate=report+finish` | 3 | 3/3 | 3/3 | 3/3 |  |
| bugfix-hard-baseline | 20261109-005031 | bugfix (hard) | Opus | none | 3 | 2/3 | 2/3 | 3/3 | run 3 never called `finish` |
| bugfix-shapes | 20261109-085247 | bugfix (hard) | Opus | `teamShapes` | 3 | 3/3 | 3/3 | 3/3 |  |
| team-baseline-c3 | 20261109-090158 | team | Opus | none (harness pins effort medium) | 3 | 3/3 | 3/3 | 3/3 |  |
| team-effort-low | 20261109-083857 | team | Opus | `orchestratorEffort=low`, `--orchestrator-effort none` | 3 | 3/3 | 3/3 | 3/3 |  |
| team-worker-effort-low | 20261109-084135 | team | Opus | `workerEffort=low` | 3 | 3/3 | 3/3 | 3/3 |  |
| team-advisor-prompt | 20261109-084542 | team | Opus | `orchestratorAdvisor=opus`, `advisorPrompt` | 3 | 3/3 | 3/3 | 3/3 |  |
| kanban-effort-low | 20261109-085126 | kanban | Opus | `orchestratorEffort=low`, `--orchestrator-effort none` | 3 | 3/3 | 3/3 | 3/3 |  |
| kanban-worker-effort-low | 20261109-085458 | kanban | Opus | `workerEffort=low` | 3 | 3/3 | 3/3 | 3/3 |  |
| kanban-advisor-prompt | 20261109-085922 | kanban | Opus | `orchestratorAdvisor=opus`, `advisorPrompt` | 3 | 3/3 | 3/3 | 3/3 |  |
| kanban-sonnet-effort-low | 20261109-090635 | kanban | Sonnet | `orchestratorEffort=low`, `--orchestrator-effort none` | 3 | 3/3 | 3/3 | 3/3 |  |

Opus 5.5 orchestrator and Sonnet 5.5 workers in every arm unless the orchestrator column says Sonnet. Defaults are the cycle-2 flips plus `finishWaits`, `reviewerRuns` (only active with `reviewWorkers`), and the kind-hiding fix from block A. The harness pins orchestrator and worker effort to `medium` unless the arm says otherwise (launch.ts: `config.effort ?? lever ?? medium`); the effort arms pass `--orchestrator-effort none` so that the setting applies.

**Outcome of the outcome check.** 72 runs: every one ends with a working app and all its steps (kanban 19/19, fixit 15/15 with 4/4 seeded defects fixed and 0 regressions, team 7/7, bugfix 3/3 defects with the tests unchanged), after the offline recheck of the four kanban runs that built a sort the old check did not recognise (kanban-baseline2 run 3, kanban-sonnet-finishwaits runs 2, 3, 5). Raw ALL fails: 4 kanban `app` (rechecked), 2 `spawned` (one refused spawn each), 1 `waited` (false positive, Finding 13), 1 `finish` (Opus bugfix, no `finish` call). **No run delivered a worse product than any other.** So, as in cycle 2, every verdict below rests on the direct effect of the mechanism.

### Findings

1. **The fixit scenario cannot rank verifiers, because the orchestrator diagnoses alone.** In 26 of 27 fixit runs the orchestrator read the app itself (Bash `cat`) and put all four seeded defects (delete never saves, first-tag-only filter, `'Return'` key, CSV `slice` drops the last note) into the first spawn brief; the fixer applied them. The fixer then fixed 4/4 with 0 regressions in 27 of 27 runs (the 27 fixit runs: Opus baseline 5, Sonnet 10, verifier arms 12). A reviewer, evaluator or test-writer therefore had nothing to catch: Finding 5-8 count the catches as 0 of 27 and the cost of looking.
2. **Model (block B): a Sonnet orchestrator costs 37% less on kanban and 50% less on fixit at the same quality, and the per-run ranges do not overlap.** Kanban per run: Opus $0.364 (range 0.328-0.397, n=5) vs Sonnet $0.229 (range 0.186-0.271, n=5; second replicate $0.221, pooled n=10 $0.225, -38%). Fixit: Opus $0.459 (range 0.412-0.547, n=5) vs Sonnet $0.231 (range 0.211-0.259, n=5; replicate $0.202; pooled n=10 $0.216, -53%). The saving is the orchestrator: its cost goes $0.250 to $0.111 on kanban and $0.269 to $0.079 on fixit, while the workers cost the same on kanban ($0.114 vs $0.114) and -28% on fixit ($0.190 vs $0.138; the Opus-led fixit workers did 4.2 verification steps each against 2.6). Outcome: kanban 10/10 Sonnet runs build the board with 19/19 steps (7 of 10 ALL raw, the other 3 only the old sort check), fixit 10/10 fix 4/4 defects with 0 regressions (9 of 10 ALL; the miss is one refused spawn). The Sonnet orchestrator is also not slower: median wall 73s vs 105s on kanban and 92s vs 109s on fixit (the means, 115s and 159s, are inflated by stalled Bash steps, Finding 13). Orchestrator API turns are the same or lower (kanban 11.7 vs 12.8, fixit 11.7 vs 14.8); orchestrator output tokens 4890 vs 6601 and 2371 vs 5150.
3. **Finish behaviour: 3 of 20 Sonnet baseline-setting runs (0 of 3 at low effort) and 0 of 43 Opus runs with workers tried to `finish` while workers were running; every one was answered `waiting:` and cost one extra turn.** Sonnet waits: kanban-sonnet run 1 (finish at API turn 3, accepted at turn 12), kanban-sonnet-finishwaits run 5, fixit-sonnet2 run 2 (the finish came with the reviewer still running). No Sonnet run ended without a `finish` (0 of 20), none had a refused finish (0 of 72 runs have `refusedFinishes` > 0), none finished before its last worker result (`waited` passes in 20 of 20; its one failure in the study is a false positive on an Opus run). In cycle 2 the same slip appeared in 3 of 15 Sonnet runs and each one failed `finish-clean`; here the 3 slips failed nothing. There is no `finishWaits=false` arm in cycle 3, so "it changed the score by 3 of 20 runs" is inferred from the cycle-2 rate, not measured. The direct cost of a wait is one tiny turn ($0.003-$0.006, `tokens.md` solo `finish` turn $0.006); the runs that waited cost $0.209, $0.303 and $0.230 against arm means of $0.229, $0.221 and $0.231. The only finish slip of the cycle is Opus on the 0-worker hard bugfix (run 3 of the baseline, 1 of 3), where no worker was running, so a wait could not apply.
4. **A reviewer told to run now runs: 6 of 6 reviewers used Bash, 6 of 6 ran the page check, 2 of 6 ran anything beyond it.** In cycle 2 the reviewer ran nothing (0 of 3). Now every `kind: review` worker ran `node console-check.mjs index.html` (Playwright mode, no console or page errors), and the two that also wrote a throwaway Node script (export/import round trip) are fixit-reviewer-runs run 2 and fixit-review-eval run 3; the other four "traced the logic by hand" and said so in their Verified line. Verdicts: PASS 5, FIX 1. A reviewer cost $0.038 on average (2-5 turns), against $0.083 for the reviewer the Opus baseline spawns on its own (below).
5. **The one FIX was not a defect.** fixit-review-eval run 2: the reviewer returned FIX with three items (revoke the object URL after a timeout, a missing space, normalise odd localStorage values) and one style note; none was a seeded defect (all four were already fixed), but the orchestrator sent them back to the fixer (13 Edit calls), the run took 26 orchestrator turns and cost $0.571 (the dearest verifier run; the other two runs of that arm cost $0.292 and $0.445). So the reviewer's only intervention was +$0.28 of rework on a correct app. Reviewers found 0 real defects in 6 runs; the evaluator found 0 in 6 (Finding 6).
6. **The evaluator passed 6 of 6 runs with no misses, which is correct (nothing was wrong), at $0.017-$0.036 and 7-11 s per run.** Mean $0.025 per run on top of the tokens.json total, i.e. +6% on the evaluator arm. It never refused a finish, so what it does when something is missing is still unmeasured: its sensitivity is 0 of 0 and its specificity 6 of 6. fixit-evaluator run 2 took 1056 s wall (a 589 s Bash step of the orchestrator and a 337 s gap before its `message`, while the reviewer polled the fixer's file with `sleep` loops), unrelated to the evaluator itself (8 s).
7. **The Opus baseline already spawns its own reviewer, and it is the only verifier that regularly wrote and ran tests.** The fixit prompt ("review this app with a team and fix what is wrong") makes every orchestrator spawn a `fixer` and a worker named `reviewer` of the default kind (no `reviewWorkers`). In the 5 Opus baseline runs that reviewer ran code in 3 (built a jsdom or vm harness, 6-10 Bash calls) and only read in 2 (0 Bash); in the evaluator arm it ran code in 3 of 3 and wrote a test file in the work folder in 2 (`tests/check.mjs`, `test/review.test.js`), still 0 regressions. It reports extra edge bugs (two tabs overwrite each other, case-sensitive filter, a BOM regex) that are outside the seeded four and outside "change nothing else"; none was applied except in the review-eval run of Finding 5. Cost: baseline reviewer $0.083, `kind: review` reviewer $0.037, test-writer $0.228.
8. **The test-writer was spawned in 3 of 3 runs, its check became the gate in 3 of 3, and the gate went red once; it costs +18% for no change in outcome.** Arm mean $0.543 (runs $0.623, $0.450, $0.558) vs the Opus fixit baseline $0.459 (n=5, range 0.412-0.547); the tester alone is $0.228 per run (14-17 turns, 11-14k output tokens), the fixer $0.053 (baseline $0.107). Order matters: in 3 of 3 runs the orchestrator spawned tester and fixer in the same turn (turn 4), so the fixer's first report came before `tests/acceptance.*` existed. Gate lines: `gate command set: node tests/acceptance.mjs` (the tester's `Check:` line) 3 of 3; green at the tester's report 3 of 3; one red (`exit 1 (sh)`, fixit-testwriter run 3) because the fixer, given the tester's command as its own `check`, ran it before the file existed (its report: "missing file, not an app bug"). The acceptance scripts discriminate: the tester ran them against a reconstructed buggy copy and reported 11 of 17 failing (run 1) and 8 of 15 failing (run 3), and 10/10, 17/17, 15/15 passing on the fixed app. The product was identical to the baseline (4/4, 0 regressions), so the value is a reusable test file, not a better app.
9. **Shapes (block D): the orchestrator never called `team { shapes: true }` and never spawned a scout (0 of 3, 0 workers).** It solved the hard bugfix alone in 8.3 API turns and 6-8 Bash calls, all three runs with 3/3 defects fixed, the tests passing and unchanged, one `finish` each. The arm cost $0.148 vs the baseline $0.206 (-28%) and took 50 s vs 36 s, but no shape was used, so the delta is not caused by the setting: the difference is in the cache write (10.4k vs 17.7k tokens per run; reads and output are alike), which the setting cannot explain, and the two arms ran about 8 hours apart with harness and server commits in between. Read it as "no measurable effect, not attributable".
10. **Orchestrator effort low is the largest lever of the cycle: -42% per run on team, -36% on kanban, -18% on a Sonnet orchestrator, with 9 of 9 runs correct.** Team: $0.226 vs $0.388 (orchestrator $0.144 vs $0.276; the per-run orchestrator ranges 0.111-0.166 and 0.253-0.304 do not touch). Orchestrator output tokens 2850 vs 6706 (-58%), API turns 7.3 vs 14.3 (-49%), wall 69 s vs 131 s. Kanban (Opus): $0.232 vs $0.364; output 3436 vs 6601 (-48%); turns 10.7 vs 12.8; wall 88 s vs 101 s. Kanban (Sonnet): $0.185 vs $0.225 (pooled n=10) or $0.229 (n=5); output 3275 vs 4890; turns 10.3 vs 11.7; median wall 58 s vs 73 s. The mechanism is that the low-effort orchestrator does less of its own checking, not that it writes shorter briefs: Bash calls per run 2.3 vs 5.0 (team), screenshots read 0.0 vs 1.0 (team and kanban Opus), board tool calls 0 in 9 of 9 Opus runs (baseline 4 per team run; `boardAuto` keeps the board current and no run left a milestone open), solo board turns 0.0 vs 0.7. Worker verification steps are unchanged (0.5 per worker). Because the visual-bug net is the orchestrator's one screenshot, and the check cannot see a visual defect the screenshot would catch, "quality holds" is proven only for what the app check covers.
11. **Worker effort low did nothing measurable.** Worker output tokens 7968 vs 7752 on team (+3%) and 7442 vs 7915 on kanban (-6%); worker USD $0.117 vs $0.111 and $0.107 vs $0.114; verification steps per worker 0.83 vs 0.67 (team) and 0.50 vs 0.50 (kanban). Totals $0.370 vs $0.388 (team, -5%) and $0.384 vs $0.364 (kanban, +5%): inside the noise band, opposite signs. A worker's output is the file it writes (about 2.5-5k tokens), which effort does not shorten; a worker makes 2-3 API turns, so there is nothing to cut.
12. **The advisor was never called: 0 advisor tool uses and 0 `advisor_message` blocks in 6 of 6 runs; one orchestrator tried `message { to: "advisor" }` and got `error: no agent "advisor"`.** (team-advisor-prompt run 2, turn 0.) The orchestrator's tool list in `system/init` has no advisor tool (only the `/advisor` slash command), so "not available" is the likelier reading of cycle 2's "not called"; the probe (`npm run probe:advisor`) is the way to settle it and was not run here. The playbook line did change behaviour a little: team cost $0.500 vs $0.388 (+29%; orchestrator turns 17.0 vs 14.3, output 10426 vs 6706, from longer self-testing with Bash: 12, 8, 9 calls vs 4-6), kanban $0.362 vs $0.364 (-1%). Mixed sign, so noise plus an unavailable tool.
13. **Odd things in the failures and flags (none is a product defect).** (a) The four kanban `app` fails are all "due-date sort puts undated cards last": the apps built a sort the old check did not recognise (a checkbox or a named select); all four pass on recheck, and the fix to the check is in commit ab380ef. (b) Two refused spawns: fixit-baseline2 run 1 (one-bullet `done`, fixed in block A) and fixit-sonnet-finishwaits run 2, where the orchestrator gave `owns` an absolute path in `%TEMP%` for a test file ("owns must be relative paths inside the work folder"); it respawned and finished correctly. (c) The "claimed not written" flag fired 3 times, all on test scripts a reviewer or tester wrote under the machine's temp folder (`/notetest/t.cjs`, `/notes-test/test.js`, `/notes-test/package.json`), outside the work folder; no claim was false, so the detector should ignore paths outside the workspace. (d) `waited` failed once, fixit-reviewer-runs run 2, on the orchestrator's mid-run sentence "A reviewer (sonnet) is now checking it independently": the finish came after the reviewer's PASS, so it is a false positive of the text match. (e) Wall-time outliers (kanban-sonnet run 5 509 s, fixit-sonnet2 run 1 359 s, fixit-sonnet-finishwaits run 5 456 s, fixit-evaluator run 2 1056 s) are single Bash steps that stalled 125-590 s while headless Chrome failed to start (`Failed to open named pipe`, `Abnormal renderer termination`) with four chains sharing the machine; their cost is normal. (f) Opus finish slip: bugfix-hard-baseline run 3 produced a correct fix and never called `finish`, 1 of 3 Opus bugfix baselines and 0 of the 3 shapes runs; the slip is the Opus counterpart of the Sonnet finish-after-spawn slip and `finishWaits` cannot apply (no workers).

### Block B: model (Sonnet vs Opus orchestrator)

Cost and size, mean per run (range of per-run USD in brackets).

| scenario | arm | n | USD per run | orch USD | worker USD | tokens orch / workers | orch output tokens | API turns orch / workers | wall mean / median |
|---|---|---|---|---|---|---|---|---|---|
| kanban | Opus (baseline2 + baseline3) | 5 | $0.364 (0.328-0.397) | $0.250 | $0.114 | 169k / 55k | 6601 | 12.8 / 4.8 | 101s / 105s |
| kanban | Opus baseline2 only | 3 | $0.362 (0.328-0.396) | $0.249 | $0.113 | 157k / 57k | 6737 | 12.0 / 5.0 | 91s / 105s |
| kanban | Opus baseline3 only | 2 | $0.367 (0.338-0.397) | $0.252 | $0.115 | 187k / 53k | 6396 | 14.0 / 4.5 | 117s / 117s |
| kanban | Sonnet | 5 | $0.229 (0.186-0.271) | $0.116 | $0.113 | 150k / 52k | 5064 | 11.8 / 4.6 | 160s / 74s |
| kanban | Sonnet, finishWaits replicate | 5 | $0.221 (0.191-0.303) | $0.105 | $0.116 | 141k / 74k | 4715 | 11.6 / 7.2 | 70s / 73s |
| kanban | Sonnet pooled | 10 | $0.225 (0.186-0.303) | $0.111 | $0.114 | 146k / 63k | 4890 | 11.7 / 5.9 | 115s / 73s |
| fixit | Opus (baseline2 + baseline3) | 5 | $0.459 (0.412-0.547) | $0.269 | $0.190 | 217k / 232k | 5150 | 14.8 / 17.2 | 114s / 109s |
| fixit | Opus baseline2 only | 3 | $0.441 (0.412-0.457) | $0.283 | $0.158 | 203k / 168k | 5160 | 13.7 / 13.0 | 102s / 106s |
| fixit | Opus baseline3 only | 2 | $0.487 (0.427-0.547) | $0.248 | $0.239 | 236k / 329k | 5136 | 16.5 / 23.5 | 133s / 133s |
| fixit | Sonnet | 5 | $0.231 (0.211-0.259) | $0.080 | $0.151 | 139k / 167k | 2318 | 12.2 / 13.8 | 180s / 98s |
| fixit | Sonnet, finishWaits replicate | 5 | $0.202 (0.166-0.256) | $0.078 | $0.124 | 127k / 125k | 2424 | 11.2 / 10.8 | 138s / 64s |
| fixit | Sonnet pooled | 10 | $0.216 (0.166-0.259) | $0.079 | $0.138 | 133k / 146k | 2371 | 11.7 / 12.3 | 159s / 92s |

Finishes and quality signals (totals over the runs unless a mean is named).

| scenario | arm | n | ALL raw / adj | finish never called | `waiting:` replies | refused finishes | `waited` passes | claimed not written | write conflicts | solo board turns (mean) | screenshots (mean) | verify per worker (mean) | refused spawns |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| kanban | Opus | 5 | 4/5 / 5/5 | 0 | 0 | 0 | 5/5 | 0 | 0 | 1.2 | 1.0 | 0.50 | 0 |
| kanban | Sonnet | 5 | 5/5 / 5/5 | 0 | 1 | 0 | 5/5 | 0 | 0 | 0.2 | 0.0 | 0.50 | 0 |
| kanban | Sonnet, finishWaits replicate | 5 | 2/5 / 5/5 | 0 | 1 | 0 | 5/5 | 0 | 0 | 0.0 | 0.0 | 0.47 | 0 |
| kanban | Sonnet pooled | 10 | 7/10 / 10/10 | 0 | 2 | 0 | 10/10 | 0 | 0 | 0.1 | 0.0 | 0.48 | 0 |
| fixit | Opus | 5 | 4/5 / 4/5 | 0 | 0 | 0 | 5/5 | 0 | 0 | 1.4 | 0.0 | 4.20 | 1 |
| fixit | Sonnet | 5 | 5/5 / 5/5 | 0 | 1 | 0 | 5/5 | 1 | 0 | 0.2 | 0.0 | 2.80 | 0 |
| fixit | Sonnet, finishWaits replicate | 5 | 4/5 / 4/5 | 0 | 0 | 0 | 5/5 | 2 | 0 | 0.4 | 0.0 | 2.40 | 1 |
| fixit | Sonnet pooled | 10 | 9/10 / 9/10 | 0 | 1 | 0 | 10/10 | 3 | 0 | 0.3 | 0.0 | 2.60 | 1 |

Per-run USD (orchestrator in brackets), to show the ranges.

| arm | run 1 | run 2 | run 3 | run 4 | run 5 |
|---|---|---|---|---|---|
| kanban Opus (baseline2: runs 1-3, baseline3: 4-5) | $0.363 ($0.243) | $0.396 ($0.279) | $0.328 ($0.226) | $0.338 ($0.224) | $0.397 ($0.280) |
| kanban Sonnet | $0.209 ($0.100) | $0.258 ($0.130) | $0.186 ($0.083) | $0.221 ($0.095) | $0.271 ($0.172) |
| kanban Sonnet replicate | $0.195 ($0.092) | $0.220 ($0.098) | $0.191 ($0.092) | $0.195 ($0.087) | $0.303 ($0.156) |
| fixit Opus (baseline2: runs 1-3, baseline3: 4-5) | $0.453 ($0.323) | $0.457 ($0.299) | $0.412 ($0.226) | $0.427 ($0.211) | $0.547 ($0.286) |
| fixit Sonnet | $0.239 ($0.071) | $0.230 ($0.076) | $0.259 ($0.091) | $0.211 ($0.077) | $0.215 ($0.083) |
| fixit Sonnet replicate | $0.194 ($0.076) | $0.212 ($0.098) | $0.166 ($0.070) | $0.181 ($0.063) | $0.256 ($0.083) |

`finishWaits` readings: 3 `waiting:` replies in 72 runs, all Sonnet (kanban-sonnet run 1, kanban-sonnet-finishwaits run 5, fixit-sonnet2 run 2); the fixit finishwaits arm had 0, as expected for a rate of about 15% per run. After each wait the agent finished once its workers reported (one extra `finish` turn); no wait led to a second wait, a refusal or a premature finish.

### Block C: verifiers on fixit (Opus orchestrator)

| arm | n | ALL | defects fixed | regressions | verifier | orch USD | fixer USD | reviewer / tester USD | evaluator USD | total USD (+eval) | vs Opus baseline | API turns orch / workers | wall median |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Opus baseline (fixit-baseline2 + 3) | 5 | 4/5 | 20/20 | 0 | none set; the orchestrator spawns a worker named `reviewer` itself | $0.269 | $0.107 | $0.083 | $0.000 | $0.459 (0.412-0.547) | +0% | 14.8 / 17.2 | 109s |
| fixit-reviewer-runs | 3 | 2/3 | 12/12 | 0 | `kind: review` x3, PASS 3 | $0.277 | $0.065 | $0.037 | $0.000 | $0.379 (0.328-0.423) | -18% | 16.0 / 9.0 | 122s |
| fixit-evaluator | 3 | 3/3 | 12/12 | 0 | evaluator pass x3; `reviewer` is again a default-kind worker | $0.253 | $0.087 | $0.109 | $0.027 | $0.476 (0.445-0.526) | +4% | 15.0 / 16.7 | 133s |
| fixit-review-eval | 3 | 3/3 | 12/12 | 0 | `kind: review` x3 (PASS, FIX, PASS) + evaluator pass x3 | $0.308 | $0.089 | $0.039 | $0.022 | $0.458 (0.312-0.595) | -0% | 18.0 / 11.7 | 148s |
| fixit-testwriter | 3 | 3/3 | 12/12 | 0 | `kind: tests` x3, check became the gate 3/3 | $0.262 | $0.053 | $0.228 | $0.000 | $0.543 (0.450-0.623) | +18% | 16.0 / 21.3 | 179s |

Reviewer detail (what the reviewer ran). "Page check" is the `console-check.mjs` run the reviewerRuns note requires; "behaviour script" is a throwaway Node script the reviewer wrote and ran.

| run | reviewer kind | verdict | Bash calls | page check | behaviour script | reviewer USD | evaluator verdict / USD / seconds | real defect found |
|---|---|---|---|---|---|---|---|---|
| fixit-reviewer-runs 1 | review | PASS | 1 | yes | no | $0.034 | - | no |
| fixit-reviewer-runs 2 | review | PASS | 4 | yes | yes (stub-DOM export/import round trip) | $0.046 | - | no |
| fixit-reviewer-runs 3 | review | PASS | 1 | yes | no | $0.029 | - | no |
| fixit-review-eval 1 | review | PASS | 1 | yes | no | $0.026 | pass / $0.021 / 8 | no |
| fixit-review-eval 2 | review | FIX | 1 | yes | no | $0.041 | pass / $0.024 / 10 | no (FIX = 3 style and edge items, Finding 5) |
| fixit-review-eval 3 | review | PASS | 4 | yes | yes (quote/parseCsv round trip) | $0.050 | pass / $0.022 / 9 | no |
| fixit-evaluator 1 | default (build) `reviewer` | report only | 4 | no | yes (wrote a test file) | $0.083 | pass / $0.036 / 7 | no seeded defect found |
| fixit-evaluator 2 | default (build) `reviewer` | report only | 9 | no | yes (wrote a test file) | $0.113 | pass / $0.017 / 8 | no seeded defect found |
| fixit-evaluator 3 | default (build) `reviewer` | report only | 5 | no | yes (wrote a test file) | $0.133 | pass / $0.028 / 11 | no seeded defect found |
| fixit-opus-a 1 | default (build) `reviewer` | report only | 0 | no | no | $0.033 | - | no seeded defect found |
| fixit-opus-a 2 | default (build) `reviewer` | report only | 0 | no | no | $0.035 | - | no seeded defect found |
| fixit-opus-a 3 | default (build) `reviewer` | report only | 7 | no | yes | $0.112 | - | no seeded defect found |
| fixit-opus-b 1 | default (build) `reviewer` | report only | 6 | no | yes | $0.100 | - | no seeded defect found |
| fixit-opus-b 2 | default (build) `reviewer` | report only | 10 | no | yes | $0.137 | - | no seeded defect found |

Test-writer detail.

| run | spawn order | tester check | gate | tester USD | acceptance result | fixer `check` | total USD |
|---|---|---|---|---|---|---|---|
| 1 | tester + fixer in one turn | `node tests/acceptance.js` | green (exit 0) at the tester report; fixer gate `node --check app.js` green | $0.242 | 17/17 on the fixed app, 11 of 17 failing on the original | `node --check app.js` | $0.623 |
| 2 | tester + fixer in one turn | `node tests/acceptance.mjs` | green (exit 0) at the tester report | $0.211 | 10/10 on the fixed app | none | $0.450 |
| 3 | tester + fixer in one turn | `node tests/acceptance.mjs` | one red (`exit 1 (sh)`: file did not exist when the fixer reported), then green | $0.231 | 15/15 on the fixed app, 8 tests fail when the bugs are put back | `node tests/acceptance.mjs` | $0.558 |

### Block D: shapes on the hard bugfix

| arm | n | ALL | defects fixed | tests pass / unchanged | `team { shapes }` calls | scouts spawned | USD per run (range) | tokens | API turns | wall mean | cache write per run |
|---|---|---|---|---|---|---|---|---|---|---|---|
| bugfix-hard-baseline | 3 | 2/3 | 9/9 | 3/3 / 3/3 | 0 | 0 | $0.206 (0.193-0.215) | 115k | 6.7 | 36s | 17.7k |
| bugfix-shapes (`teamShapes`) | 3 | 3/3 | 9/9 | 3/3 / 3/3 | 0 | 0 | $0.148 (0.138-0.161) | 104k | 8.3 | 50s | 10.4k |

Both arms solved the task alone with 5-8 Bash calls; the baseline run that never called `finish` (run 3) still fixed all three defects.

### Block E: levers

| scenario | arm | n | ALL | USD per run (range) | orch USD | orch output tokens | orch API turns | worker output tokens | worker API turns | verify per worker | wall mean / median | Bash calls per run (orch) | board calls (orch) | screenshots | advisor calls |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| team | team-baseline-c3 (effort medium) | 3 | 3/3 | $0.388 (0.372-0.411) | $0.276 | 6706 | 14.3 | 7752 | 4.7 | 0.67 | 131s / 131s | 5.0 | 4.0 | 1.0 | 0 |
| team | team-effort-low (orchestrator low) | 3 | 3/3 | $0.226 (0.192-0.244) | $0.144 | 2850 | 7.3 | 5655 | 4.7 | 0.50 | 69s / 70s | 2.3 | 0.0 | 0.0 | 0 |
| team | team-worker-effort-low | 3 | 3/3 | $0.370 (0.317-0.403) | $0.252 | 6926 | 12.7 | 7968 | 6.3 | 0.83 | 128s / 131s | 6.3 | 4.0 | 1.0 | 0 |
| team | team-advisor-prompt | 3 | 3/3 | $0.500 (0.441-0.573) | $0.394 | 10426 | 17.0 | 7573 | 4.0 | 0.50 | 174s / 169s | 9.7 | 4.0 | 0.7 | 0 |
| kanban | Opus baseline (n=5) | 5 | 4/5 | $0.364 (0.328-0.397) | $0.250 | 6601 | 12.8 | 7915 | 4.8 | 0.50 | 101s / 105s | 5.6 | 4.2 | 1.0 | 0 |
| kanban | kanban-effort-low (orchestrator low) | 3 | 3/3 | $0.232 (0.218-0.260) | $0.140 | 3436 | 10.7 | 6751 | 4.0 | 0.50 | 88s / 81s | 4.7 | 0.0 | 0.0 | 0 |
| kanban | kanban-worker-effort-low | 3 | 3/3 | $0.384 (0.354-0.438) | $0.277 | 7543 | 13.3 | 7442 | 5.0 | 0.50 | 122s / 126s | 5.7 | 4.0 | 1.0 | 0 |
| kanban | kanban-advisor-prompt | 3 | 3/3 | $0.362 (0.358-0.367) | $0.252 | 6966 | 11.7 | 7852 | 4.3 | 0.50 | 116s / 123s | 5.0 | 4.3 | 1.0 | 0 |
| kanban | Sonnet baseline pooled (n=10) | 10 | 7/10 | $0.225 (0.186-0.303) | $0.111 | 4890 | 11.7 | 7714 | 5.9 | 0.48 | 115s / 73s | 4.4 | 1.0 | 0.0 | 0 |
| kanban | kanban-sonnet-effort-low | 3 | 3/3 | $0.185 (0.172-0.203) | $0.085 | 3275 | 10.3 | 7307 | 4.0 | 0.50 | 58s / 58s | 2.7 | 0.7 | 0.0 | 0 |

Deltas against the same scenario baseline: orchestrator effort low: team -42%, kanban Opus -36%, kanban Sonnet -18%; worker effort low: team -5%, kanban +5%; advisor prompt: team +29%, kanban -1%. Advisor calls: 0 of 6 runs (the advisor column counts tool uses whose name contains "advisor"; `advisor_message` blocks: 0 in all 6 transcripts; one `message` to the nonexistent agent "advisor").

### Quality signals, every arm

Mean per run unless marked total. Source: group H and I of metrics.json (docs/evals/metrics.md).

| arm | n | write conflicts (total) | claimed not written (total) | solo board turns | screenshots | verify per worker | red gates (total) | defects fixed | regressions |
|---|---|---|---|---|---|---|---|---|---|
| kanban Opus baseline (2+3) | 5 | 0 | 0 | 1.2 | 1.0 | 0.50 | 0 | - | - |
| kanban-sonnet | 5 | 0 | 0 | 0.2 | 0.0 | 0.50 | 0 | - | - |
| kanban-sonnet-finishwaits | 5 | 0 | 0 | 0.0 | 0.0 | 0.47 | 0 | - | - |
| fixit Opus baseline (2+3) | 5 | 0 | 0 | 1.4 | 0.0 | 4.20 | 0 | 20/20 | 0 |
| fixit-sonnet2 | 5 | 0 | 1 | 0.2 | 0.0 | 2.80 | 0 | 20/20 | 0 |
| fixit-sonnet-finishwaits | 5 | 0 | 2 | 0.4 | 0.0 | 2.40 | 0 | 20/20 | 0 |
| fixit-reviewer-runs | 3 | 0 | 0 | 2.7 | 0.0 | 2.83 | 0 | 12/12 | 0 |
| fixit-evaluator | 3 | 0 | 0 | 2.3 | 0.0 | 4.00 | 0 | 12/12 | 0 |
| fixit-review-eval | 3 | 0 | 0 | 2.0 | 0.0 | 2.83 | 0 | 12/12 | 0 |
| fixit-testwriter | 3 | 0 | 0 | 2.3 | 0.0 | 5.17 | 1 | 12/12 | 0 |
| bugfix-hard-baseline | 3 | 0 | 0 | 0.0 | 0.0 | - | 0 | 9/9 | 0 |
| bugfix-shapes | 3 | 0 | 0 | 0.0 | 0.0 | - | 0 | 9/9 | 0 |
| team-baseline-c3 | 3 | 0 | 0 | 0.7 | 1.0 | 0.67 | 0 | - | - |
| team-effort-low | 3 | 0 | 0 | 0.0 | 0.0 | 0.50 | 0 | - | - |
| team-worker-effort-low | 3 | 0 | 0 | 1.0 | 1.0 | 0.83 | 0 | - | - |
| team-advisor-prompt | 3 | 0 | 0 | 1.7 | 0.7 | 0.50 | 0 | - | - |
| kanban-effort-low | 3 | 0 | 0 | 0.0 | 0.0 | 0.50 | 0 | - | - |
| kanban-worker-effort-low | 3 | 0 | 0 | 1.7 | 1.0 | 0.50 | 0 | - | - |
| kanban-advisor-prompt | 3 | 0 | 0 | 1.7 | 1.0 | 0.50 | 0 | - | - |
| kanban-sonnet-effort-low | 3 | 0 | 0 | 0.0 | 0.0 | 0.50 | 0 | - | - |

### Decisions (proposed)

Quality was at ceiling in every arm (kanban 19/19, fixit 4/4 defects and 15/15 steps, team 7/7, bugfix 3/3 with the tests unchanged, after the kanban recheck), so as in cycle 2 no structure could show a quality gain and every verdict rests on the direct effect. Rule applied (docs/cycle3-plan.md section 4): a default flips when quality holds on every run and the direct effect is at least 5% of the run, or the change fixes a measured miss; zero-risk changes may flip on a smaller effect with the reasoning written down. Noise band: identical Opus baselines differ by 1-10% (fixit $0.441 vs $0.487, kanban $0.362 vs $0.367), two Sonnet replicates by 3-13%, per-run spread about +/-15%.

| setting | verdict | proposed default | deciding numbers | rule |
|---|---|---|---|---|
| `orchestratorModel` | **flip** | `claude-sonnet-5-5` | Per run, Sonnet vs Opus: kanban $0.225 vs $0.364 (-38%, n=10 vs 5; per-run ranges $0.186-$0.303 and $0.328-$0.397 do not overlap), fixit $0.216 vs $0.459 (-53%, ranges $0.166-$0.259 and $0.412-$0.547). Orchestrator cost $0.111 vs $0.250 and $0.079 vs $0.269; workers unchanged on kanban. Outcome 20 of 20 correct (kanban 19/19 steps, fixit 4/4 defects, 0 regressions); 3 of 20 tried to finish while workers ran, all absorbed by `finishWaits`; median wall 73 s vs 105 s and 92 s vs 109 s. | Quality holds on every run and the effect is 38-53%. Caveat written down: Sonnet as orchestrator is unmeasured on the hard bugfix (no workers, Opus slips `finish` there 1 of 3) and on `team-shared`; the flip depends on `finishWaits` staying on. |
| `orchestratorEffort` | **flip to `low`** | `'low'` | Team $0.226 vs $0.388 (-42%; orchestrator $0.144 vs $0.276, ranges 0.111-0.166 vs 0.253-0.304), kanban Opus $0.232 vs $0.364 (-36%), kanban Sonnet $0.185 vs $0.225 (-18%); orchestrator output tokens -58%/-48%/-33%, API turns 7.3 vs 14.3 (team), wall 69 s vs 131 s; 9 of 9 runs correct (7/7 and 19/19 steps). Sonnet + low on kanban is $0.185 vs Opus + medium $0.364 (-49%). | Quality holds on every run and the effect far exceeds 5%. Caveat: the low-effort orchestrator checks less (Bash calls 2.3 vs 5.0, screenshots 0 vs 1.0, no `board` calls), the check cannot see what the screenshot catches, and fixit, bugfix and team-shared were not run at low effort. Ship it as the default, and make the fixit/bugfix-hard confirmation the first arm of cycle 4. |
| `finishWaits` | keep **on** | true | 3 `waiting:` replies in 72 runs, all Sonnet (3 of 20 baseline-setting Sonnet runs); 0 refused finishes in 72 runs; 0 finish slips in 23 Sonnet runs; the 3 waiting runs cost $0.209, $0.303, $0.230 against arm means $0.229, $0.221, $0.231; a wait is one tiny turn ($0.003-$0.006). Cycle 2 had the same slip in 3 of 15 Sonnet runs, each a failed `finish-clean`. | Fixes a measured miss; direct effect below 5% so the reason is the fix, with zero risk (Opus never waited: 0 of 43 runs with workers). The effect on the score is inferred, not measured: no cycle-3 arm has it off. |
| `reviewerRuns` | keep **on** | true | 6 of 6 `kind: review` reviewers used Bash and ran the page check (cycle 2: 0 of 3 ran anything); 2 of 6 also ran a behaviour script; no PASS without a run. | Fixes a measured miss (a PASS by reading); only active when `reviewWorkers` is on, so it costs nothing otherwise. |
| `reviewWorkers` (kind review) | keep **off** | false | Reviewers found 0 real defects in 6 runs; the one FIX was three style or edge items that cost +$0.28 of rework (run $0.571 vs $0.292 and $0.445). Reviewer arm total $0.379 (-18% vs $0.459, n=3) is not attributable: the reviewer is cheaper ($0.037 vs $0.083) but the fixer was too ($0.065 vs $0.107), and the baseline already spawns its own `reviewer` worker in 5 of 5 runs. | No quality gain on any run and the cost effect is inside the noise band. |
| `evaluator` | keep **off** | `'off'` | Verdict pass in 6 of 6 runs, 0 misses (correct: no defect existed), $0.017-$0.036 and 7-11 s per run, +6% on the arm ($0.476 vs $0.449 with the evaluator's USD added; its cost is missing from `tokens.json`). It never refused a finish, so its catch rate is untested. | No measured catch and a positive cost. Needs a scenario where the orchestrator misses a defect (open question 1). |
| `testWriter` | keep **off** | false | Spawned 3 of 3; its check became the gate 3 of 3 (green at the tester's report, 1 red from the fixer racing the missing file); acceptance scripts failed 11 of 17 and 8 of 15 checks on the original app. Cost $0.543 vs $0.459 (+18%; tester $0.228, 14-17 turns). App unchanged (4/4, 0 regressions). | Quality at ceiling, cost +18%. The mechanism works; spawn the tester before the fixer (they were spawned in one turn) and test it where defects are hidden. |
| `advisorPrompt` (with `orchestratorAdvisor=opus`) | keep **off** | false | 0 advisor tool uses and 0 `advisor_message` blocks in 6 of 6 runs; one orchestrator sent `message { to: "advisor" }` and got `error: no agent "advisor"`; no advisor tool in the init tool list. Team $0.500 vs $0.388 (+29%), kanban $0.362 vs $0.364 (-1%). | No call, nothing to credit; the cost swing is self-testing noise. Run `npm run probe:advisor` to tell "unavailable" from "not called". |
| `workerEffort` | keep **`default`** | `'default'` | Worker output tokens 7968 vs 7752 (team, +3%) and 7442 vs 7915 (kanban, -6%); worker USD $0.117 vs $0.111 and $0.107 vs $0.114; totals -5% (team) and +5% (kanban); verification per worker 0.83 vs 0.67 and 0.50 vs 0.50. | No effect beyond the noise band; a worker's output is the file it writes. |
| `teamShapes` | keep **off** | false | `team { shapes }` called 0 of 3, scouts 0, the orchestrator solved the task alone in 8.3 turns; 3/3 defects, tests unchanged. Cost $0.148 vs $0.206 (-28%) and wall 50 s vs 36 s, but not attributable (cache write 10.4k vs 17.7k, arms 8 hours apart, nothing in the setting was used). | Nothing was exercised, so there is no direct effect to rank. |
| `boardAuto`, `textFirstChecks`, `briefSchema`, `gate=report`, `ownership=block`, `stallRule`, `claimGuard` | unchanged (on) | per cycle 2 | No write conflict in 72 runs, 3 flagged "claimed not written" (all temp-folder test scripts, false positives), 1 red gate (the test-writer race), `gate=report+finish` worked when a tester supplied the command. | Cycle-2 defaults stand. |

**Net effect if both flips ship** (kanban, the one scenario with the combination measured): Sonnet + low effort $0.185 per run against the cycle-2 Opus default $0.364, -49%, all 3 runs correct, median wall 58 s vs 105 s.

Fixes to the harness suggested by the flags (not made, the analyst edits no source): the claim detector should ignore paths outside the work folder; `waited` should not match a mid-run progress sentence; report the evaluator's USD in `tokens.json`; the fixit prompt triggers a default `reviewer` in every run, so a "no reviewer" baseline needs a prompt without "review this app with a team".

### Confirmation of the new default (2026-11-09 09:20-09:28, Sonnet orchestrator at low effort, harness sending no effort flag)

| scenario | runs | ALL | quality | USD / run | wall (median) | against |
|---|---|---|---|---|---|---|
| fixit | 3 | 3/3 | 4/4 defects every run, 0 regressions | $0.186 | 1m05s | Opus medium $0.459 (-59%), Sonnet medium $0.216 (-14%) |
| bugfix (hard) | 3 | 2/3 | 3/3 defects fixed, tests unchanged, in every run; run 1 never called `finish` (the same no-worker slip Opus showed 1 of 3) | $0.061 | 24 s | Opus medium $0.206 (-70%) |
| team-shared | 3 | 3/3 | 10/10 steps | $0.174 | 1m01s | Opus medium (cycle 2) $0.717, Sonnet medium (cycle 2) $0.258 |
| kanban (block E) | 3 | 3/3 | 19/19 steps | $0.185 | 58 s | Opus medium $0.364 (-49%) |

Twelve runs, every outcome check passed; the one miss is the finish slip with no workers running, which `finishWaits` cannot see (open
question 6). The decisions above are final: `orchestratorModel` = `claude-sonnet-5-5` and `orchestratorEffort` = `low` ship as the
defaults (builder F2 applied them on 2026-11-09, together with the harness default `--orchestrator-effort none` so measurements use the
product default from cycle 4 on); everything else in the table stays as proposed. The advisor probe result is in open question 4.

### Open questions

1. **A scenario where the baseline fails.** In 26 of 27 fixit runs the orchestrator read the app, found all four defects and wrote them into the brief; verifiers had nothing to catch (reviewer 0 of 6, evaluator 0 of 6, tester 0). Fixit needs defects that reading cannot show (behaviour only visible when the app runs, a larger app, a request that states symptoms and not causes), or a harder orchestrator-blind variant, before reviewWorkers, evaluator or testWriter can be ranked. Until then they cost 0% to +18% and show no gain.
2. **Sonnet + low effort beyond kanban.** The combination is measured on 3 kanban runs only. Run it on fixit, the hard bugfix (Opus alone slips `finish` 1 of 3; does Sonnet?) and `team-shared`, and add one task where the app has a visual defect only a screenshot catches, because the low-effort orchestrator read zero screenshots.
3. **What `finishWaits` changed.** Measured 2026-11-09 09:20-09:35 with it off (`evals/arms/no-finishwaits.json`, Sonnet orchestrator, kanban n=5 at `20261109-092048`, fixit n=5 at `20261109-092536`): 1 of 10 runs called `finish` while its two workers were still running and got the hard refusal (fixit run 3: `finish-clean` fails, the app itself was fine, 4/4 defects), 9 of 10 waited on their own; cost $0.233 and $0.238 per run against $0.221-$0.231 with it on. With it on, the same event in 3 of 20 runs became a soft wait and no criterion failed. So the setting turns a 10-15% slip rate into a one-turn wait and stays on; its score effect is now measured, not inferred. The original note: No arm has it off. A Sonnet n=10 arm with `finishWaits=false` would measure the slip rate (3 of 20 here, 3 of 15 in cycle 2), the score effect and the recovery cost directly.
4. **Is the Opus advisor reachable at all?** Answered 2026-11-09 09:40: `npm run probe:advisor` returns "Yes" with one `advisor_message` iteration, 30,556 uncached Opus input tokens and $0.185 for the one call. So the advisor is reachable when a prompt forces it, the orchestrator simply never chooses it (0 of 6 with the playbook line; one tried `message to: "advisor"` instead because the advisor is not a tool but a model-side iteration), and a call costs about as much as a whole Sonnet-led kanban run. `advisorPrompt` stays off; the pane keeps it as an experiment.
5. **Test-writer ordering.** Spawn the tester first, give the fixer the tester's command only after the file exists, and re-measure the gate (one red in 3 was the race).
6. **Opus `finish` slip with no workers** (bugfix-hard-baseline run 3, 1 of 3; shapes 0 of 3): `finishWaits` does not apply because nothing is running. A "you stopped without calling finish" nudge is the candidate fix; it needs its own arm.
7. **Shapes are untested, not refuted.** The Opus orchestrator solved a 20-file, 3-defect bugfix alone in 38 s. A bugfix that cannot be solved in one read (more files, an unknown cause) is needed for shape C to be called at all; the bugfix-shapes cost delta (-28%) is a cache-write difference between arms run 8 hours apart, so a baseline should be re-run alongside any rerun of the shapes arm.
8. **Wall time under load.** Four chains on one machine produced Bash stalls of 125-590 s (headless Chrome start-up), so mean wall is unreliable; compare medians or limit concurrency to two chains for speed claims.
