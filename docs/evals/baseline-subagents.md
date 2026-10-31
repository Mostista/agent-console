# Subagent evals: baseline and protocol-note variants (2026-10-31)

Live runs of the existing harness (`npm run eval:subagents`, isolated server on ports 4960/4961) against the server with `spawn` and subagent results. 20 live runs in total: 10 Haiku baseline, 5 Sonnet baseline, 5 variant re-runs. No Opus. Raw data: `evals/.runs/20261031-133752` (Haiku baseline), `-134234` (Sonnet baseline), `-134440` (v1, Haiku), `-134601` (v2, Haiku), `-134724` (v1, Sonnet). Logs in `evals/.runs/*.log`. All servers were stopped by the harness (nothing listens on 4960/4961).

## Headline

- Spawning, waiting, results, worker models, subagent behaviour and the produced apps are all fine: **criteria a, b, c, e, f, g passed in 15/15 baseline runs.** Every one of the 12 spawn-scenario apps loaded without console errors and passed its interaction check (no soft-step failures either); control answered 391 every time.
- The only failures are criterion d (`finish`): **8 of 15 baseline runs (Haiku 5/10, Sonnet 3/5)**. In every one the cause is the same: the orchestrator called `finish` while some of its own **milestones** were still open, the server refused it, the orchestrator closed the milestones and finished on the second try. None was a spawn/wait problem: no `finish` was ever refused for running subagents and none came before a result arrived.
- Counting only the spawn scenarios, all criteria passed in 3/8 Haiku runs and 1/4 Sonnet runs. The 95% target is not met until the milestone problem is fixed, and that problem is not about subagents.
- Variant v1 fixed it on Haiku (2/2) but not on Sonnet (0/1). The better fix is in the milestone tool, not the note (see Recommendation).

## Baseline pass rates (default note, `PROTOCOL_NOTE`)

Cells are runs where the criterion passed / runs. a spawned, b results, c waited, d finish, e behaved, f models, g app. Criteria a, b, c, e, f, g were 100% in every cell, so only d and ALL vary.

| scenario | orch | runs | a | b | c | d finish | e | f | g | ALL | subagents | tokens (orch + subs) | wall time |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| todo | haiku | 2 | 2/2 | 2/2 | 2/2 | **0/2** | 2/2 | 2/2 | 2/2 | 0/2 | 2.0 | 294k (262k + 33k) | 63 s |
| tip | haiku | 2 | 2/2 | 2/2 | 2/2 | **1/2** | 2/2 | 2/2 | 2/2 | 1/2 | 3.0 | 277k (200k + 78k) | 38 s |
| pomodoro | haiku | 2 | 2/2 | 2/2 | 2/2 | **1/2** | 2/2 | 2/2 | 2/2 | 1/2 | 2.0 | 201k (169k + 32k) | 34 s |
| palette | haiku | 2 | 2/2 | 2/2 | 2/2 | **1/2** | 2/2 | 2/2 | 2/2 | 1/2 | 2.0 | 390k (359k + 32k) | 76 s |
| control | haiku | 2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 2/2 | 0 | 11.7k | 3 s |
| todo | sonnet | 1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 2.0 | 126k (65k + 61k) | 31 s |
| tip | sonnet | 1 | 1/1 | 1/1 | 1/1 | **0/1** | 1/1 | 1/1 | 1/1 | 0/1 | 3.0 | 205k (130k + 75k) | 62 s |
| pomodoro | sonnet | 1 | 1/1 | 1/1 | 1/1 | **0/1** | 1/1 | 1/1 | 1/1 | 0/1 | 2.0 | 130k (101k + 29k) | 30 s |
| palette | sonnet | 1 | 1/1 | 1/1 | 1/1 | **0/1** | 1/1 | 1/1 | 1/1 | 0/1 | 2.0 | 144k (94k + 50k) | 29 s |
| control | sonnet | 1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0 | 13.8k | 4 s |
| **Haiku total** | | 10 | 10/10 | 10/10 | 10/10 | 5/10 | 10/10 | 10/10 | 10/10 | 5/10 | 1.8 | 235k all runs; 291k per spawn run | 43 s; 53 s per spawn run |
| **Sonnet total** | | 5 | 5/5 | 5/5 | 5/5 | 2/5 | 5/5 | 5/5 | 5/5 | 2/5 | 1.8 | 124k all runs; 151k per spawn run | 31 s; 38 s per spawn run |

Tokens are the harness metric (sum of input-side tokens over all requests, cache reads included), so it is a relative cost, not the billed figure. Per spawn run, Sonnet orchestration cost about half the Haiku total (151k vs 291k) and was faster (38 s vs 53 s): Haiku orchestrators spent more turns checking the files themselves (jsdom and Edge test scripts, long Bash loops; palette-haiku-1 used 427k orchestrator tokens in 90 s). Subagents are cheap (30-80k per run); the orchestrator's own checking is the cost.

What the orchestrators did, consistently: set 3-6 milestones, spawned 2-3 workers in one turn with a shared DOM contract in each task (all tasks non-trivial), ended the turn, reviewed each result as it arrived with text like "Waiting on the CSS and JS workers" (I scanned all 14 spawn transcripts: never a final-looking answer before the last result), tested the files, then called `finish`. Haiku orchestrators chose `sonnet` workers on their own for todo, pomodoro and palette; `tip` (told to use Haiku) and the Sonnet orchestrators used `haiku` workers.

## Failures and causes

All 8 failures: criterion d, `error: you cannot finish yet: N milestone(s) still open (...)`. Each run was refused once, except tip-sonnet and palette-sonnet (twice). Why the milestones were open, from the transcripts:

1. **`done: N` is read as "my progress is at N", not "mark milestone N".** Agents jump ahead and skip earlier ones. todo-haiku-1 had milestones `[html/css, app.js, check both, report]` and called `milestones {done:3}` ("Report to user") right before `finish`, leaving 0-2 open. tip-sonnet called `{done:1}` and `{done:3}` and never `{done:2}`; the same slip happened again with v1.
2. **The spawn/wait cycle breaks the "mark as you go" rhythm.** The work happens across several turns while waiting for results, so milestones such as "markup delivered" or "spawn workers" are never marked. pomodoro-haiku-1 marked 1, 3, 4 and finished without 2 (the milestone whose result arrived in a later turn). palette-sonnet set three milestones, made zero `done` calls, called `finish`, and closed them only after two refusals.
3. **Milestones that restate the protocol** ("Report to user", "Finish", "Confirm done with user", "Spawn Haiku workers") are the ones most often left open: they are only true at the very end.
4. **The `milestones` tool answers `ok 2/4` and never says which are open**, so the refusal on `finish` is the first time the agent learns which ones it forgot.

Not failure causes: waiting (c 15/15), results delivery (b 15/15), `finish` before results (0), subagents using console tools or asking questions (e 15/15), worker models (f 15/15). The server guard worked every time (its refusal names the open milestones), and a miss cost one extra tool round.

## Harness check (no edits made)

I found **no harness bug that produced a wrong verdict** in these 20 runs: every app judged OK worked, the control check is right, the report table columns are correct (`d finish` is criterion `finish`), and run folders and transcripts are complete. Suggested changes, most useful first:

1. **`finishCriterion` (evals/subagents/score.ts) cannot tell why a `finish` was refused.** A refusal over open *milestones* (agent hygiene, unrelated to subagents) and a refusal over *running subagents* (the real wait failure the spec cares about) both show as `d finish`. Exact fix: inside the loop over `finishes`, read the refusal text from `res?.preview`; count `/subagent/i.test(preview)` as `waitRefusals` and `/milestone/i.test(preview)` as `milestoneRefusals`; fail `finish` only on `waitRefusals` or on an early `finish`, and put `milestoneRefusals` in the detail text (or report it as a new criterion `h milestones` and add it to `CRITERIA` and `CRITERION_LABEL` in types.ts). With that split, the baseline d would read 15/15 for wait behaviour and 7/15 for milestones. (A refusal message that mentions both counts for both.)
2. **`waitedCriterion` is lenient.** It passes if any assistant text exists after the last result. An orchestrator that said "all done" before the last result and then added a line afterwards would pass. No such case occurred (checked in every transcript). Fix if wanted: also fail when the orchestrator's last assistant text before a `turn_end` that precedes the last result seq matches a completion phrase such as `/\b(all done|is done|built|ready|complete)\b/i` and does not match `/wait/i`. Low priority.
3. **Subagent names carry `-2` suffixes** (`app-logic-2`) because all runs share one server and names are made unique across it. Scoring matches by the real name, so it is harmless. Only matters if a future scenario checks names: use a fresh server per cell or put the scenario id in the spawn name.
4. **`tokensTotal` is input-side and cumulative** (a bare "What is 17*23?" costs 11.7k on Haiku and 13.8k on Sonnet because of the tool list and system prompt on every request). Fine for comparing variants, not the plan-budget cost.
5. Wall times include contention from concurrency 2 on one machine.

## Variants

Both variants keep the spawn/wait wording unchanged and target the milestone failure. Files: `evals/variants/v1.txt` (108 words), `evals/variants/v2.txt` (107 words). Only the milestone sentences differ from the default note:

- **v1:** "`milestones` sets 3-5 short milestones for your own work; `done: N` marks only milestone N (from 0), so mark each one the moment it is true. ... Before `finish`, make sure no milestone is left open."
- **v2:** "`milestones` sets 3-5 milestones, no "report" or "finish" step; `done: N` marks only milestone N (from 0), so mark each as you complete it. ... When all is done, call `finish` with a short outcome."

Results (single runs per cell because the budget was 5 variant runs, so only indicative):

| variant | combo | result | what happened |
|---|---|---|---|
| default | Haiku todo, palette | 0/2, 1/2 | baseline |
| v1 | Haiku todo | pass | milestones marked 0, 1, 2, 3 in order, `finish` accepted first time |
| v1 | Haiku palette | pass | marked 0-4 in order, `finish` accepted |
| v1 | Sonnet tip | **fail** | `done:0, done:1, done:3`, `finish` refused (milestone 2 "Review files" open); same slip as baseline |
| v2 | Haiku todo | **fail** | `done:0`, then `done:3`; `finish` refused with 3 open |
| v2 | Haiku palette | pass | alternated `current` and `done` correctly |

v1 passed 2 of 3, v2 1 of 2, on combos that failed 5 of 8 before. Spawn, wait, results, behaved, models and app criteria stayed at 100% in all 5 variant runs and token and time figures were in the baseline range (157k-292k, 33-71 s). The explicit "before `finish`, make sure no milestone is left open" plus "`done: N` marks only milestone N" seems to help Haiku, but the evidence is thin and the Sonnet run shows the skip-ahead habit survives the wording.

## Recommendation

1. **Note wording:** keep the current spawn/wait sentence (it measured clean) and use v1's milestone sentences:

   > Console tools: `milestones` sets 3-5 short milestones for your own work; `done: N` marks only milestone N (from 0), so mark each one the moment it is true. `request` asks the user for approval or an answer (kind question with options for real choices); it never blocks, so keep working and apply the reply when it arrives as "[console]". `message` writes to another agent by name. `spawn` starts a subagent for an independent part of a bigger task: then end your turn and wait, each result arrives as "[result from <name>]". Do not answer until you have them all. Before `finish`, make sure no milestone is left open.

   (v1 drops "replies arrive as [message from <name>]" to stay under 110 words; restore it if you need it.)
2. **Fix the cause in the tool, because wording alone did not clear Sonnet** (not editable by me; for the builder), cheapest first:
   a. Make the `milestones` reply list what is still open, e.g. `ok 2/4, open: "Check both parts", "Report"` (in `server/src/console/milestones.ts`, where `ok k/n` is built). The agent sees the gap while it is still working, not at `finish`.
   b. Let `done` accept an array (`done: [0, 1, 2]`); agents already close milestones in bursts at the end.
   c. Spec decision: when every subagent has reported, auto-complete the remaining milestones on `finish` instead of refusing. The guard's purpose is the subagent wait; today the milestone refusal turns bookkeeping into a task failure.
3. **Harness:** split milestone refusals from wait refusals in criterion d (harness fix 1 above) so the 95% target measures the thing the spec is about.
4. Then re-run the spec's counts (Haiku x5, Sonnet x3 per scenario, about 40 runs) with the chosen note and fix 2a, as a separate budgeted task.
