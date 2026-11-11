# Cycle 4 measurement (2026-11-10)

Results for docs/cycle4-plan.md. Product defaults throughout (Sonnet 5.5 orchestrator at low effort, Sonnet 5.5 workers, the
cycle-2 and cycle-3 flips on) unless the arm says otherwise; 3 runs per cell. "Steps ok" counts the hard steps of the scenario's
browser or file check over all runs of the cell. Table made with `python evals/tools/armtable.py <arm>=<folder> ...`.

## Summary

1. **No scenario fails at baseline.** The four new scenarios and the one hardening pass (`fixit-live`, defects only a browser shows)
   pass 34 of 34 baseline runs, Sonnet and Opus orchestrator alike (39 of 39 with the later repeats). Verifier structures still have nothing to catch.
2. **On tasks of this size a team buys no quality and costs 2.2 to 5 times a single agent.** The no-workers arm passes every
   step (243 of 243) at $0.037 to $0.078 a run against $0.134 to $0.212 with two workers, and in a third to half of the wall time.
3. **The console itself is free.** One agent inside the console (`solo`) costs the same as a plain `claude -p` (`minimal`):
   $0.051 against $0.061 a run averaged over the six scenarios. The cost of a team run is the workers.
4. **The orchestrator already works alone when the request does not ask for a team** (`bugfix`, `refactor`: 0 workers in 12 of 12
   baseline runs). It spawns exactly two workers when the request says "with a team" or "different workers".
5. **One real miss on the defaults:** on `bugfix` the orchestrator fixed all three defects and never called `finish` in 3 of 3
   baseline runs. Fixed by the new `finishNudge` setting (see below).
6. **One bug found by measuring:** the spawn route did not await the reply when `redFirstCheck` or `repoDigest` made it a
   promise, so the orchestrator saw an MCP error on every spawn while the worker started anyway. Fixed, with a route test.

## Run folders (evals/.runs/)

| Block | Arm | Folder | Scenarios |
|---|---|---|---|
| A | smoke, Sonnet n=1 | `20261110-152830` | chain, contract, refactor, buried |
| A | baseline Sonnet | `20261110-153826` | chain, contract, refactor, buried |
| A | baseline Opus | `20261110-153730` | chain, contract, refactor, buried |
| A2 | baseline Sonnet / Opus | `20261110-160036` / `20261110-160038` | fixit-live |
| B | baseline Sonnet | `20261110-154721` | team-shared, fixit, bugfix |
| B | solo (`--orchestrator-tools solo`) | `20261110-155316` | team-shared, fixit, bugfix, chain, contract, buried |
| B | minimal (`--minimal`) | `20261110-154725` | the same six |
| B | cap1 (`workerCap=1`) | `20261110-160551` | team-shared, chain, contract, buried |
| C | scaling (`scalingRules`) | `20261110-154728` | the same six |
| D | gates (`redFirstCheck` + `doneEvidence`) | `20261110-160554` | fixit, contract, buried, fixit-live |
| E | digest (`repoDigest=outline`), first run | deleted (invalid: spawn route bug) | fixit, fixit-live |
| E | digest, rerun after the fix, n=3 | `20261110-162417` | fixit, fixit-live |
| E | baseline and digest side by side, n=5 | `20261110-163004` / `20261110-163007` | fixit-live, fixit |
| G | baseline again | `20261110-162421` | bugfix |
| G | `finishNudge` | `20261110-162414` (n=5), `20261110-162603` | bugfix; refactor, team-shared |

## All arms

| scenario | arm | runs | steps ok | workers/run | finish called | USD/run | tokens/run |
|---|---|---|---|---|---|---|---|
| contract | base | 3 | 36/36 | 2.0 | 3/3 | $0.136 | 165k |
| contract | solo | 3 | 36/36 | 0.0 | 3/3 | $0.041 | 35k |
| contract | minimal | 3 | 36/36 | 0.0 | - | $0.050 | 41k |
| contract | cap1 | 3 | 36/36 | 2.0 | 3/3 | $0.135 | 166k |
| contract | scaling | 3 | 36/36 | 2.0 | 3/3 | $0.143 | 172k |
| contract | gates | 3 | 36/36 | 2.0 | 3/3 | $0.134 | 168k |
| contract | opus-base | 3 | 36/36 | 2.0 | 3/3 | $0.161 | 132k |
| chain | base | 3 | 75/75 | 2.0 | 3/3 | $0.184 | 181k |
| chain | solo | 3 | 75/75 | 0.0 | 3/3 | $0.037 | 25k |
| chain | minimal | 3 | 75/75 | 0.0 | - | $0.060 | 48k |
| chain | cap1 | 3 | 75/75 | 2.0 | 3/3 | $0.160 | 150k |
| chain | scaling | 3 | 75/75 | 2.0 | 3/3 | $0.179 | 180k |
| chain | opus-base | 3 | 75/75 | 2.0 | 3/3 | $0.241 | 135k |
| refactor | base | 3 | 12/12 | 0.0 | 3/3 | $0.071 | 95k |
| refactor | opus-base | 3 | 12/12 | 0.0 | 3/3 | $0.155 | 99k |
| buried | base | 3 | 42/42 | 2.0 | 3/3 | $0.134 | 122k |
| buried | solo | 3 | 42/42 | 0.0 | 3/3 | $0.037 | 19k |
| buried | minimal | 3 | 42/42 | 0.0 | - | $0.045 | 23k |
| buried | cap1 | 3 | 42/42 | 2.0 | 3/3 | $0.152 | 160k |
| buried | scaling | 3 | 42/42 | 2.0 | 3/3 | $0.134 | 121k |
| buried | gates | 3 | 42/42 | 2.0 | 3/3 | $0.143 | 132k |
| buried | opus-base | 3 | 42/42 | 2.0 | 3/3 | $0.168 | 122k |
| team-shared | base | 3 | 30/30 | 2.0 | 3/3 | $0.175 | 165k |
| team-shared | solo | 3 | 30/30 | 0.0 | 3/3 | $0.078 | 50k |
| team-shared | minimal | 3 | 30/30 | 0.0 | - | $0.073 | 30k |
| team-shared | cap1 | 3 | 30/30 | 2.0 | 3/3 | $0.184 | 165k |
| team-shared | scaling | 3 | 30/30 | 2.0 | 3/3 | $0.189 | 175k |
| fixit | base | 3 | 45/45 | 2.0 | 3/3 | $0.212 | 339k |
| fixit | solo | 3 | 45/45 | 0.0 | 3/3 | $0.050 | 62k |
| fixit | minimal | 3 | 45/45 | 0.0 | - | $0.068 | 73k |
| fixit | scaling | 3 | 45/45 | 0.7 | 3/3 | $0.067 | 81k |
| fixit | gates | 3 | 45/45 | 2.0 | 3/3 | $0.186 | 244k |
| bugfix | base | 3 | 15/15 | 0.0 | 0/3 | $0.065 | 71k |
| bugfix | solo | 3 | 15/15 | 0.0 | 2/3 | $0.062 | 101k |
| bugfix | minimal | 3 | 15/15 | 0.0 | - | $0.072 | 73k |
| bugfix | scaling | 3 | 15/15 | 0.0 | 3/3 | $0.061 | 82k |
| fixit-live | base | 3 | 45/45 | 2.0 | 3/3 | $0.286 | 372k |
| fixit-live | gates | 3 | 45/45 | 2.0 | 3/3 | $0.277 | 362k |
| fixit-live | opus-base | 3 | 45/45 | 2.0 | 3/3 | $0.307 | 341k |

`minimal` has no console, so there is no `finish` to call. The harness criterion `spawned` fails by construction in the `cap1` arm
(the refused second spawn counts as a refusal) and in the `scaling` runs that went solo (the scenario expects a worker); neither is
a quality failure, which is why this table counts check steps.

## Block A: can the new scenarios fail?

No. `chain` (23 dependent steps), `contract` (one planted ambiguity), `refactor` (15 files, 40 hidden tests) and `buried` (four
requirements hidden in the reasons, two against the naive default) pass 12 of 12 with a Sonnet orchestrator and 12 of 12 with Opus,
plus the smoke run: 28 of 28, 336 of 336 steps. Runs take 30 s to 1m45s and cost $0.07 to $0.24.

Hardening, once, as the plan allows: `fixit-live`, a styled notes app whose four defects are all in the stylesheet and only show when
the page is used (a transparent layer on top of the toolbar, note text in the page background colour, the Add button off screen at
375 px, a list cut off after about ten notes). The request says to look at it in a browser on a laptop and a phone-sized screen and
names no defect. Result: 6 of 6, 45 of 45 steps for both orchestrators. Every run drove a browser (by a string match on
the tool inputs: 13 to 20 calls naming Playwright or Chrome per Sonnet run, 1 to 7 naming a screenshot); it is the dearest scenario at
$0.29 a run.

Verdict: none of the five discriminates on quality. They stay in the harness as cost scenarios of different classes (dependent
steps, an interface between two programs, a wide rename, spec fidelity, defects that need a browser). The cycle-3 conclusion stands
and is now stronger: on a mini project that one agent can hold in its context, the baseline does not fail, so no verifier can show a
gain. A failing baseline needs a task of a different size, not a trickier small one (see "Next").

## Block B: what the console buys

| scenario | team of 2 (default) | solo | minimal | solo vs team | wall, team vs solo |
|---|---|---|---|---|---|
| chain | $0.184 | $0.037 | $0.060 | -80% | about 67 s vs 21 s |
| fixit | $0.212 | $0.050 | $0.068 | -76% | about 100 s vs 29 s |
| buried | $0.134 | $0.037 | $0.045 | -72% | about 50 s vs 22 s |
| contract | $0.136 | $0.041 | $0.050 | -70% | about 60 s vs 27 s |
| team-shared | $0.175 | $0.078 | $0.073 | -55% | about 63 s vs 36 s |
| bugfix (no workers at baseline) | $0.065 | $0.062 | $0.072 | 0% | 22 s vs 31 s |

All steps pass in all three arms. The differences are far outside the 10 to 20% run-to-run noise. Two workers cost about $0.05 each
plus an orchestrator that waits, reads two reports and checks; one agent reads nothing twice.

`workerCap=1` does not get the saving: the orchestrator spawns the second worker after the first has reported, so there are still two
workers per run, the cost is unchanged ($0.158 against $0.157 averaged over the four scenarios), the wall time is longer and every
run carries one refused spawn call. Killed.

## Block C: spawn discipline

`scalingRules` changed behaviour on one scenario of six: on `fixit` two of three runs did the work with no worker ($0.067 against
$0.212, -68%, 45 of 45 steps). On `team-shared`, `chain`, `contract` and `buried` the orchestrator still spawned two workers in 12 of
12 runs and the cost is within noise ($0.161 against $0.157). On `bugfix` nothing was spawned with or without it.

By the plan's kill criterion (under 10% on `team-shared` plus `fixit`) it survives: $0.256 against $0.387, -34%, no step lost. It
stays **off** all the same, for a reason the criterion did not foresee: every prompt it could act on says "with a team", so where it
has an effect it overrides what the user asked for, and where the user leaves the choice open the orchestrator already works alone.
The lever is the wording of the request, not a playbook rule. `workerCap=2` and the combined arm were not run: the orchestrator never
spawns more than two workers on these tasks, so a cap of two is the baseline.

## Block D: gate hygiene

`redFirstCheck` and `doneEvidence` never fired. In the gates arm the orchestrator made 24 spawn calls and none had a `check` or a
`done` field (it fills `name`, `model`, `owns` in 21 and `goal` in 8, and writes the rest as free text); over all 54 spawn calls of
today's baseline and gates arms the count is also 0. With nothing to run before the worker starts and no bullets to ask evidence
for, both settings are inert at the default orchestrator model and effort. The kill criterion (nothing seen in 30 spawns) is met in
spirit at 24. Both stay **off**. Cost and steps are unchanged, as expected of a setting that did nothing.

A side effect worth knowing: the `gate=report` default also depends on a `check` in the brief. Whether it has fired at all since the
cycle-3 flip to a low-effort Sonnet orchestrator is an open question for cycle 5.

## Block E: repo digest

The first run of the arm (folder deleted) is invalid: with `repoDigest=outline` every spawn call came back as
`MCP error -32602: Invalid tools/call result` (2 per run, 12 of 12), because `server/src/app.ts` built the reply as
`{ text: consoleSvc.spawn(...) }` without awaiting the promise that `spawn` returns when a check or an outline runs first. The workers
started anyway, so the runs passed, with the orchestrator told twice that its call had failed. Fixed (one `await`) with a route test
that fails without it. The same path is taken by `redFirstCheck` when a brief has a check; it never did (block D), which is why the
gates arm did not show the error.

Rerun after the fix, n=3 (`20261110-162417`): no spawn errors, every step passed, and the arm looked cheaper: `fixit-live` $0.229
against $0.286 (-20%), worker tokens 160k against 248k. Three runs with overlapping ranges do not carry a default, so both arms ran
again side by side with n=5:

| scenario | arm | runs | steps ok | USD/run (mean) | USD/run (median) | worker tokens per run, sorted |
|---|---|---|---|---|---|---|
| fixit-live | base | 5 | 75/75 | $0.239 | $0.192 | 94k, 104k, 129k, 259k, 410k |
| fixit-live | digest | 5 | 75/75 | $0.272 | $0.266 | 118k, 186k, 220k, 250k, 339k |
| fixit | base | 5 | 75/75 | $0.180 | $0.224 | 0 (solo), 99k, 115k, 155k, 223k |
| fixit | digest | 5 | 75/75 | $0.176 | $0.163 | 92k, 98k, 109k, 132k, 137k |

The saving did not replicate: side by side the digest arm is 14% dearer on `fixit-live` and 2% cheaper on `fixit`, and pooled over all
eight runs per cell `fixit-live` costs $0.257 against $0.256. Worker tokens on one scenario spread from 94k to 410k at baseline, so a
three-run mean can move 30% by chance. The outline is 60 lines for a three-file app; the workers read the files anyway. `repoDigest`
stays **off**. It may still pay on a repo too large to read whole, which no scenario has (see "Next").

## The finish miss and `finishNudge`

On `bugfix` at the product defaults the orchestrator worked alone, fixed all three defects with the tests unchanged, wrote a correct
summary and ended its turn without calling `finish`: 3 of 3 baseline runs today, 1 of 3 in the solo arm, 0 of 3 in the scaling arm,
1 of 3 in cycle 3. `finishWaits` cannot see it (no worker is running) and the idle-team nudge needs a team. The work itself was
checked in every run (the last command of each runs the tests).

New setting `finishNudge` (off until measured, Settings pane, next to "Done evidence"): a top-level agent with no workers that ends
a turn in which it made at least one tool call, with no question open and a last message that is not a question, gets one console
line: "your turn ended without finish: call finish if the request is done, otherwise say in one line what you are waiting for".
At most one per 10 minutes.

Measured on `bugfix`: `finish` called in 5 of 5 runs with the nudge (4 nudges sent; one run finished unprompted) against 1 of 6
without it (0 of 3 in the morning baseline, 1 of 3 in a second baseline run next to the arm). Cost $0.065 against $0.061 a run: one
extra short turn. No harm elsewhere: `refactor` 3 of 3 finished (1 nudge sent in 3 runs), `team-shared` 3 of 3 with no nudge (it has
a team), every check step passed. It fixes a measured miss, so it ships **on**.

Regression with the default on (`20261110-164734`, twelve interaction scenarios, n=1): 10 of 12 pass. `todo-steps` set no
milestones (no nudge in that run; unrelated). `veto` failed `finish-clean` because the agent itself called `finish` while its own
question was open, before any nudge. That run did show a race: the user's answer arrived in the instant the turn ended, the rule
saw no open question, and the nudge was delivered after the agent had finished (one wasted closing turn). Two guards were added
after it: no nudge for a turn in which the agent called `request`, and none when the final message asks the user something that
becomes a question card (`detectChatQuestion`). The guards are tested but not re-measured live.

## Which console mechanisms fire (counted after the close, no new runs)

`python evals/tools/activations.py <run folders>` counts the marker text of each mechanism in the stored transcripts.

| mechanism | today, 130 runs, 206 spawn calls (Sonnet low-effort orchestrator; 12 of the runs Opus) | cycles 2-3 folders of 8-9 Nov, 229 runs, 415 spawn calls |
|---|---|---|
| report gate ran (`gate=report`) | 0 | 105 |
| gate bounce | 0 | 10 |
| typed-report bounce (no Verified section) | 1 | 8 |
| claim nudge (`claimGuard`) | 34 | 42 |
| finish answered "waiting" (`finishWaits`) | 11 | 4 |
| ownership refusal (`ownership=block`) | 5 | 3 |
| stall nudge | 1 | 4 |
| idle-team nudge | 0 | 2 |
| finish nudge (new) | 8 | - |

Two things follow. The report gate is dead under the cycle-3 defaults: it runs the `check` of a brief, and the low-effort Sonnet
orchestrator writes none (block D), so a default that ran in about half of the earlier runs now never runs. Nothing failed because of
it today, since every scenario passes without it; it is the first thing to settle in cycle 5 (make the playbook ask for a check line,
or let the gate fall back to a default command, or drop it). And the claim guard is now the most active mechanism, one nudge in
every four runs, each costing the orchestrator a turn; the one read so far ("Markup is done. The logic worker is now writing
app.js.") was a progress report, not a claim that the work was done.

## Decisions

| setting | verdict | default | deciding numbers | rule |
|---|---|---|---|---|
| `scalingRules` | keep **off** | false | Effect on 1 of 6 scenarios: fixit solo in 2 of 3 runs, $0.067 vs $0.212 (-68%), all steps pass; 0 effect on 12 of 12 runs of the four other team prompts; bugfix already solo | Where it acts it overrides an explicit "with a team"; where the request leaves the choice open the orchestrator already works alone |
| `workerCap` | keep **0 (off)** | 0 | cap 1: still 2 workers per run (one after the other), $0.158 vs $0.157, one refused spawn per run, longer wall | No saving; a refusal in every run |
| `redFirstCheck` | keep **off** | false | 0 briefs with a `check` in 54 spawn calls; never ran | Inert at the default orchestrator; nothing measured |
| `doneEvidence` | keep **off** | false | 0 briefs with `done` bullets in 54 spawn calls; never asked for evidence | Inert at the default orchestrator; nothing measured |
| `repoDigest` | keep **off** | `'off'` | n=5 side by side: fixit-live $0.272 vs $0.239 (+14%), fixit $0.176 vs $0.180 (-2%); pooled n=8 fixit-live $0.256 vs $0.257; a -20% seen at n=3 did not replicate | No effect on apps small enough to read whole |
| `finishNudge` (new) | **on** | true | bugfix: finish called 5 of 5 vs 1 of 6; +$0.004 a run; refactor and team-shared unchanged (6 of 6 finished, all steps pass) | Fixes a measured miss |
| `failureLabels` | not built | - | The labeler was to give a reliability metric at the ceiling; the control arms gave a larger, direct result first | Carried to cycle 5 only if the larger scenarios there still sit at the ceiling |
| orchestrator model, effort, and the cycle-2 and cycle-3 defaults | unchanged | per cycle 3 | 41 Sonnet baseline runs at the defaults today, every check step passed | |

One default changed (`finishNudge`, new and on); no default flips on cost this cycle. The cost finding is not a setting: a request that says "with a team" costs 2.2 to 5 times the
same request without it on work of this size, and the product follows the request.

## Fixed along the way

- The 7 eval tests left failing by the stopped H3 builder (a row finder that skipped a row holding its own text, a probe that read
  the text still in the form, pinned scenario lists, a prompt that nudged towards workers, composed step names).
- The spawn route await (block E).
- Playwright browser builds: an agent in a `fixit-live` run ran `pip install playwright` and `playwright install`, which garbage-collected
  `chromium_headless_shell-1248`, the build the console's check helper (`server/hooks/console-check.mjs`) uses; from 16:03 the helper
  fell back to syntax-only checks, so the `cap1` and `gates` arms and the first digest run had workers without a runtime check (their
  check steps still passed). The build was reinstalled at 16:20 and the harness now sets `PLAYWRIGHT_SKIP_BROWSER_GC=1` for its server
  and so for every agent. The pip package went into the user's own Python (`C:\VScode\Python`); it was left there.
- `evals/subagents/cli.ts`: two harness invocations in the same second raced on the run folder name and one died with `EEXIST`.
- `evals/subagents/server.ts`: ports that `fetch()` refuses (5060, 5061 and others) are rejected up front; on 5061 the health
  probe timed out after 60 s with an empty server log. The handoff example used that port.
- `server/test/helpers.ts`: the temp folder delete retries (the "timeout: the finish is accepted" flake was an `EPERM` right after a
  killed child).
- Duplicate helpers: one `clip` and `oneLine` (server/src/text.ts), one `killTree` (server/src/console/kill-tree.ts), one `errText`
  (web/src/lib/errText.ts), shared page and file helpers in the harness.

## Next (input for docs/cycle5-plan.md)

1. **Find the size at which a team pays.** Every task so far fits one context and finishes in under two minutes; a team then only
   adds cost. Build a scenario family with a size knob (N independent modules of fixed size behind one interface, N = 2, 4, 8, 16)
   and measure solo against team for cost, wall time and steps passed. The expected result is a crossover on wall time first; whether
   quality ever separates is the open question that decides if verifiers are worth keeping at all.
2. **Tell the user what a team costs.** If the crossover is far above everyday tasks, the product should say so where the request is
   typed (design question, logged in docs/DESIGN-QUESTIONS.md before anything is built).
3. **Has `gate=report` fired since the cycle-3 flips?** Count gate runs in the stored runs; if 0, either the playbook must ask for a
   `check` line or the gate default is dead weight.
4. Carried over: test-writer ordering, the evaluator's USD in tokens.json, the claim detector and `waited` false positives.
