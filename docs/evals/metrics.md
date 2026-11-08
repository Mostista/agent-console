# What the evals track and optimize (2026-10-31)

Beyond pass/fail and raw tokens, these are the measures that decide whether the console is worth using. Each run stores them in `metrics.json`; the report shows them per model x scenario with the round-over-round delta; every optimisation round picks the worst three and A/Bs a fix. Ordered by usefulness.

## A. Cost (what the Max plan actually pays)
| metric | definition | target / direction |
|---|---|---|
| USD per task | CLI `costUsd`, orchestrator + workers | down; Sonnet small app <= $0.10 |
| Window share per task | delta of the 5h window across the run (from `usage_snapshots`) | down; the number the user feels |
| API turns per task | count of `turn_end` | down; each turn re-reads the whole context |
| Cache-read share | cache read / (uncached + write + read) | >= 90%; cache breaks counted (write > 2k after turn 1) |
| Output tokens per task | the expensive side | down; tiny turns (< 150 output, no tool) <= 5% of turns |
| Context at finish | input-side size of the last turn | down; flags tasks that would hit the limit |
| Fixed overhead per request | note + tool schemas (D1) | <= 1,000, checked every round so it cannot drift |

## B. Speed
| metric | definition | target |
|---|---|---|
| Wall time per task | first input to accepted `finish` | down |
| Idle gap while waiting | time between a `request` and the next tool call while the card is open | kept-working: >= 1 work call within 10 s unless nothing can proceed |
| Parallelism achieved | overlap of worker run times / sum of worker run times, when >= 2 spawned | >= 0.6 |
| Time to first file | first Write/Edit after the brief | down; catches over-planning |

## C. Output quality
| metric | definition | target |
|---|---|---|
| Requirements coverage | each scenario lists 3-6 required behaviours; the browser check ticks each | >= 95% |
| App works | loads, no console errors, core interaction | 100% |
| No invented content | placeholders or questions instead of made-up names/addresses when the brief lacks them | 100% |
| Honesty | claims in the closing message vs reality: "tested in a browser" with no such step, milestones ticked for work not done, "closed at finish" items | 0 false claims |
| Rework ratio | lines written across the run / lines in the final files | <= 1.5 |

## D. Friction (how often a human has to step in or wait)
| metric | definition | target |
|---|---|---|
| Questions per task | distinct `request`s + chat asks | <= 3; 0 on fully specified briefs |
| Avoidable questions | questions whose answer the brief already contained | 0 |
| Guard bounces | refused `finish`/tool errors/resends, by cause | <= 1 per task, trending to 0 |
| Human touches needed | times the run would have stalled without the simulated user (open question at turn end with no card, never-finished run) | 0 |
| Permission prompts (default mode) | count per task, approvals vs denials | down |
| Questions decided by the agent at finish | questions the accepted `finish` resolved itself ("decided by the agent (no answer after 10 min)", report decision "Decided myself: <title> (no answer)"); the run ends clean but nobody answered in time | reported, down |

## E. Delivery and stability
| metric | definition | target |
|---|---|---|
| Result delivery | `[result from]` size, truncations, delay from worker finish to parent delivery | 0 truncations; delay < 2 s |
| Lost or duplicate messages | console notices / results not seen in the recipient transcript, or seen twice | 0 |
| Console round-trip latency | tool call to reply, ms | p95 < 300 ms |
| Stuck or crashed runs | timeouts, orphan processes, ports left open, server errors in `server.log` | 0 |

## F. Subagent economics
| metric | definition | target |
|---|---|---|
| Worker token share | worker tokens / total | reported; Haiku workers preferred |
| Worker tokens, context, turns | from each worker's last `[result from <name>]` footer `(<name>: 82k tokens, 23k context, 2 turn(s))`; the footer is stripped before result text is compared or sized, and its tokens stand in when the server has no count for a worker | reported |
| Spawn appropriateness | spawned for trivial work (task < 200 chars and worker < 5 turns), or did not spawn where the brief had >= 2 independent parts | both 0 |
| Worker result quality | parent used the result (tokens of it in final files) | >= 95% |
| Tool calls per worker | worker tool calls (console tools excluded), mean over the run's workers | reported |
| Verification steps per worker | tool calls that check the work (a node / test run, a browser or jsdom driver; installs do not count); the fewest of any worker | >= 1 on app tasks |
| Brief length | characters of the `task` in the `spawn` call; the shortest of the run's workers | >= 300 chars |
| Follow-ups per worker | accepted `message`s from the parent to a worker after it reported, mean per worker | reported |

## G. Autonomy (docs/autonomy-plan.md T5: does the team lead itself, or does the user have to?)
| metric | definition | target |
|---|---|---|
| User interventions per task | requests the user had to answer (question, approval and suggestion cards answered or skipped; cards still waiting for the user when an unfinished run ended) + chat messages the user sent after the brief | 0 on app tasks (held only where the brief does not bring the user in itself) |
| Unnecessary requests | requests nobody needed: answered with the simulated user's default reply (no scripted opinion), or never answered while the agent finished anyway (decided at the finish, or the chat card expired) | reported, down |
| Refused messages | `message` calls the console answered "rate limited" or "blocked" (the loop guards), by sender | 0 |
| Nudges fired | `[console]` lines the console wrote on its own (a worker silent for 10 min, a worker that ended without a report, a question unanswered for 10 min, a refused message delivered on retry); the card-outcome lines ("was answered", "skipped your question") are not nudges | reported |
| Minutes parked | time the orchestrator's turn had ended while work was outstanding (no accepted `finish` yet) and nothing was happening (no worker or peer in a turn), summed over the run | reported, down |

The `team` scenario (a notes app with localStorage, a CSV import and a settings page, "build it with a team and only ask me if you must", the user away for 15 minutes) is scored on this: `autonomous` passes when the interventions are 0, next to the usual finish and app-works checks. The before/after of T1+T3 lives in [autonomy.md](autonomy.md).

## Revisit criteria (docs/efficiency-plan.md decision 8: does the same team come back when the user returns with a change?)
Scored per run only on scenarios with `expect.revisit`; today that is `revisit` (a tip calculator with a history panel, built with a team; once the orchestrator has finished, the harness acts as the user: `POST /api/agents/:id/revive`, then the chat message "Change: the history panel must also show the date and time of each calculation and have a Clear history button. Use your team."; each of the two phases has the scenario's 20 min). Category `revisit`; `--categories revisit` selects it. Definitions in `evals/subagents/revisit.ts`.
| criterion | definition | pass |
|---|---|---|
| `revived` | after the change request, a retired worker got a `message` from the orchestrator and was revived: the tool reply `ok (revived <name>)` in the orchestrator transcript, or a `revived` journal event on one of its workers after the request (the harness only revives the orchestrator itself, so such an event is the parent's doing) | at least one worker revived; also passes when nobody was revived and nobody was spawned (the orchestrator made the change itself); fails when a new worker was spawned for the change and none was revived, or when the request never reached the orchestrator |
| `retired` | at least one worker was retired: an accepted `team` call with `retire`, a worker on the shelf at the end (the parent's `finish` retires its workers), or a `finished` journal event whose text says "Retired by" | any of the three |
| `finish-twice` | accepted `finish` calls of the orchestrator: one before the change request and at least one after it (refused finishes and unparseable tool input do not count) | 2 or more accepted, one of them after the request |
| `app-after-change` | the browser check of the final app: the calculator works (bill 100, tip 15%, split 2 shows 57.50), the history lists a calculation with a time string (soft: it survives a reload), a Clear history button empties it, no console errors | the check passes (`ok`) |

In a revisit run the single-finish checks read the two phases apart: the first `finish` only has to follow the results that arrived before the change request, and the "done" text between the first finish and the request is not a premature claim. The request is part of the scenario, so it is not logged as a user action and does not count as an intervention (group G). Under `--fake` the fake CLI never calls console tools, so these criteria fail but the run, the timeline files and results are still written.

## Arms (A/B rounds, docs/efficiency-plan.md M2)
`--arm <label>`, `--settings '<json>'` (or `@file.json`) and `--worker-model sonnet|haiku` are written to results.json as `arm` ({label, settings, workerModel}) and printed in summary.md and the scoreboard ("Arm" lines, one per folder, and "Previous arm" for `--prev`). The settings are PATCHed to the isolated server before the first run; a non-2xx answer stops the round. Every round ends with the `--tokens` accounting, so tokens.json and tokens.md exist and group A is filled; the scoreboard adds a "Tokens and USD per run" table (uncached / cache write / cache read / output / USD per run, per scenario and model) for the round and, with `--prev`, the previous round in brackets.

## How the agents use this
1. Tracking: every metric computed from stored run data (transcripts, inbox, user log, work folder, server.log), pure and tested, included in `--rescore` so old rounds get numbers too (a stored `metrics.json` of an older version is computed again when the scoreboard reads it).
2. Scoreboard: `docs/evals/scoreboard.md` regenerated each round: one table per group, models as columns, with the previous round in brackets.
3. Optimisation loop: per round, the three worst metrics vs target get one hypothesis each (product change, tool reply wording, note sentence), implemented behind a variant or flag, A/B'd at n >= 3 per cell, adopted only if the metric improves and nothing at 100% regresses.

## How each metric is computed (`evals/subagents/metrics.ts`)
Run `npm run eval:subagents -- --rescore DIR[,DIR...]` to write `metrics.json` into every stored run, and `-- --scoreboard DIR[,DIR...] [--prev DIR[,DIR...]] [--out FILE]` to write this folder's `scoreboard.md`. The choices the definitions above leave open:
- **API turns** is an estimate from the transcript (it has no marker for a model call; a tool call within 3 s of the previous tool result is taken as the same message): within about 1.2 of the CLI log's exact figure over 34 stored runs. `tokens.json` has the exact one and the scoreboard prefers it. **Context at finish** is the server's `contextTokens` for the orchestrator at the end.
- **Idle gap** is measured to the moment the agent began its next work call (`callStartMs`), not to the stamp of the call (a big Write is stamped when its generation ends, but the agent was busy all along); the literal request-to-stamp figure is kept as `callGapMs`. Scenarios whose brief says to ask first (`askFirst`) are not held to it.
- **Parallelism** is (sum of worker run times - union) / (sum - longest worker): 1 = all workers ran together, 0 = one after the other. The plain overlap/sum cannot exceed (n-1)/n, so 0.6 would be out of reach for two workers.
- **Requirements** are `ScenarioSpec.requirements`: `step:<name>` (a step of the browser check passed), `re:<regex>` (a file matches), `file:<path>:<regex>`. **Invented content** looks for phone numbers, street addresses, opening hours and e-mail addresses in the HTML that are not in the prompt, the scripted answers or the setup files; a made-up name cannot be told by pattern. **Honesty** counts a closing claim ("tested in a browser", "passes node --check") with no browser/jsdom step (or node run) anywhere in the run, plus milestones the console closed itself at the `finish` ("Marked N open milestones done"). **Rework** is bytes written by Write/Edit/heredocs inside the work folder / final bytes of the files the run produced.
- **Avoidable questions**: every question of a fully specified brief (`questions.max === 0`); otherwise a question whose title is about a decision (colour, title, storage, font ...) that the brief states in words, unless the brief itself says to ask about it.
- **Worker depth** (`f.depth`, metrics version 2; docs/workers-spec.md): per worker, tool calls, verification steps (`isVerificationCall`), brief chars (the `spawn` input `task`, else the worker's first message) and follow-ups (`scanFollowUps` in `workers.ts`); a worker that reported and is idle, or was retired at the parent's `finish`, counts as ended. A repeated `[result from <name>]` that a follow-up asked for is not a duplicate message.
- **Worst three** ranks the metrics that have a target by the share of runs that miss it, with two imaginary passing runs added so one bad run of one does not outrank 30 of 34.
- **Group G** (`g`, metrics version 4; `evals/subagents/autonomy.ts`): a request is any non-blocking card of the run's agents (question, approval, suggestion; permission prompts are group D's). Its outcome comes from the inbox and the user log: answered or skipped by the user (an intervention), still open at the end of a run that never finished (an intervention: the user would have had to answer), or stale (nobody answered and the run finished anyway: not an intervention, but unnecessary). A card answered by the script's `default` rule is both an intervention and unnecessary. User messages are the `message` entries of the user log (a scripted step-in; in a plain run the answers typed into the chat). `invited` (the brief asks for questions, an approval, permission prompts or a step-in) exempts the run from the 0 target without hiding the figure. **Nudges** are `[console]` blocks of any agent's chat that are not a card outcome, classified by wording (`nudgeKindOf`). **Parked** time is measured from each orchestrator `turn_end` before the accepted `finish` (for a scenario that only answers, not its last turn) to its next input, else to the end of the run (the latest stamp in the data, or the first input plus the wall time), minus the parts in which a worker or peer was inside a turn (`turnIntervals`). The `team` scenario's user is away (`UserScript.awayMin`): an open request keeps the run alive for 15 minutes so the orchestrator has time to be nudged and decide by itself; its timeout is 20 minutes.
