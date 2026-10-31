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
| Spawn appropriateness | spawned for trivial work (task < 200 chars and worker < 5 turns), or did not spawn where the brief had >= 2 independent parts | both 0 |
| Worker result quality | parent used the result (tokens of it in final files) | >= 95% |

## How the agents use this
1. Tracking: every metric computed from stored run data (transcripts, inbox, user log, work folder, server.log), pure and tested, included in `--rescore` so old rounds get numbers too.
2. Scoreboard: `docs/evals/scoreboard.md` regenerated each round: one table per group, models as columns, with the previous round in brackets.
3. Optimisation loop: per round, the three worst metrics vs target get one hypothesis each (product change, tool reply wording, note sentence), implemented behind a variant or flag, A/B'd at n >= 3 per cell, adopted only if the metric improves and nothing at 100% regresses.
