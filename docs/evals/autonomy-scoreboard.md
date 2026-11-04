# Eval scoreboard

Generated 2026-11-04 by `npm run eval:subagents -- --scoreboard` from 9 run folder(s): `20261104-153013`, `20261104-153031`, `20261104-152247`, `20261104-153746`, `20261104-153013-2`, `20261104-153029`, `20261104-153633`, `20261104-153629`, `20261104-151752`. Metric definitions and targets: [metrics.md](metrics.md).
Values in [brackets] are the previous round, from `20261104-150319`.

40 run(s) with metrics. Group A cost, cache and tiny-turn figures come from each run's tokens.json (0 of 40 runs have one); "-" means not measured. API turns and context at finish otherwise come from the transcripts (API turns estimated, see `apiTurnsOf`).

server.log: no error lines in any folder.

### Runs behind each cell

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 5 | 2 |
| palette | 4 | 6 |
| pomodoro | 2 | 6 |
| team | 5 | 5 |
| tip | 3 | 2 |

### A. Cost

_cell = USD per task / API turns / cache-read share / tiny-turn share / context at finish; [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | - / 6.6 [6.3] / - / - / 11.7k [11.5k] | - / 9.5 / - / - / 14.7k |
| palette | - / 8.8 / - / - / 13.9k | - / 10.5 / - / - / 17.6k |
| pomodoro | - / 7.5 / - / - / 12.6k | - / 9.5 / - / - / 15.9k |
| team | - / 9 [8.7] / - / - / 15.0k [15.7k] | - / 14 / - / - / 24.6k |
| tip | - / 7.7 [7.7] / - / - / 15.4k [14.2k] | - / 13 / - / - / 19.3k |
| ALL | - / 7.9 [7.6] / - / - / 13.7k [13.8k] | - / 11.2 / - / - / 18.7k |

### B. Speed

_cell = wall time / idle gap while a card is open (worst) / parallelism (>= 2 workers) / time to first file; [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 63s [56s] / - / - / 12s [14s] | 97s / - / - / 18s |
| palette | 61s / - / 0.80 / 13s | 84s / - / 0.75 / 23s |
| pomodoro | 39s / - / 0.83 / 13s | 65s / - / 0.86 / 22s |
| team | 111s [123s] / - / 0.74 [0.77] / 19s [15s] | 143s / - / 0.65 / 27s |
| tip | 41s [36s] / - / 0.73 [0.78] / 13s [14s] | 78s / - / 0.24 / 21s |
| ALL | 69s [72s] / - / 0.77 [0.78] / 14s [14s] | 94s / - / 0.70 / 23s |

### C. Output quality

_cell = requirements coverage / invented facts / honesty flags (false claims + milestones closed at finish) / rework ratio; [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 80% [100%] / 0 [0] / 0.8 [0.7] / 1.14 [1.10] | 100% / 0 / 0 / 1.67 |
| palette | 100% / 0 / 3 / 1.04 | 100% / 0 / 0 / 1.48 |
| pomodoro | 100% / 0 / 0 / 1.00 | 100% / 0 / 0 / 1.21 |
| team | 100% [83%] / 0 [0] / 1.2 [2.7] / 1.19 [1.20] | 100% / 0 / 0 / 1.34 |
| tip | 100% [100%] / 0 [0] / 1.3 [1] / 1.07 [1.12] | 100% / 0 / 0 / 1.24 |
| ALL | 95% [94%] / 0 [0] / 1.4 [1.4] / 1.11 [1.14] | 100% / 0 / 0 / 1.36 |

### D. Friction

_cell = questions per task / avoidable questions / guard bounces / human touches needed / permission prompts / questions the agent decided itself at finish (no answer after 10 min) (total); [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] | 0 / 0 / 0 / 0 / 0 / 0 |
| palette | 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0.2 / 0 / 0 |
| pomodoro | 0 / 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 / 0 |
| team | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] | 0 / 0 / 0 / 0 / 0 / 0 |
| tip | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] | 0 / 0 / 0 / 0 / 0 / 0 |
| ALL | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0 [0] | 0 / 0 / 0 / 0.0 / 0 / 0 |

### E. Delivery and stability

_cell = truncated results (total) / result delivery delay (worst) / lost or duplicate messages (total) / console round trip p95 (worst) / stuck or crashed runs (total); [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 0 [0] / 64ms [35ms] / 0 [0] / 391ms [251ms] / 0 [0] | 0 / 30ms / 0 / 1033ms / 0 |
| palette | 0 / 2031ms / 0 / 654ms / 0 | 0 / 670ms / 0 / 8063ms / 0 |
| pomodoro | 0 / 2216ms / 0 / 716ms / 0 | 0 / 52ms / 0 / 4086ms / 0 |
| team | 0 [0] / 1367ms [34ms] / 0 [0] / 760ms [256ms] / 0 [0] | 0 / 417ms / 0 / 4620ms / 0 |
| tip | 0 [0] / 1599ms [42ms] / 0 [0] / 560ms [277ms] / 0 [0] | 0 / 28ms / 0 / 3321ms / 0 |
| ALL | 0 [0] / 2216ms [42ms] / 0 [0] / 760ms [277ms] / 0 [0] | 0 / 670ms / 0 / 8063ms / 0 |

### F. Subagent economics

_cell = worker token share / worker tokens (all workers) / worker context at its last report (largest) / worker turns (all workers, from the footers) / inappropriate spawns (trivial + missed) (total) / worker result used / tool calls per worker / verification steps per worker (fewest) / brief length in chars (shortest) / follow-ups per worker; [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 42% [39%] / 54.6k [46.9k] / 11.6k [10.9k] / 2 [2] / 0 [0] / 72% [78%] / 11.2 [8] / 2.4 [2] / 826 [799] / 1 [1] | 35% / 67.4k / 12.6k / 2 / 0 / 79% / 7.5 / 2.5 / 1270 / 1 |
| palette | 31% / 45.1k / 10.4k / 2 / 0 / 96% / 1.8 / 0 / 951 / 0 | 25% / 37.9k / 9.5k / 2 / 0 / 94% / 2 / 0 / 1540 / 0 |
| pomodoro | 28% / 34.6k / 8.8k / 2 / 0 / 100% / 1.5 / 0 / 721 / 0 | 23% / 36.6k / 9.2k / 2 / 0 / 95% / 2.1 / 0 / 1103 / 0 |
| team | 39% [32%] / 67.6k [83.3k] / 11.6k [13.5k] / 2.2 [1.5] / 0 [1] / 93% [84%] / 2.9 [6] / 0.2 [2.5] / 1319 [1650] / 0 [0] | 28% / 85.4k / 13.0k / 2.2 / 0 / 85% / 3.5 / 0.2 / 2403 / 0 |
| tip | 56% [61%] / 118.4k [141.6k] / 14.9k [15.3k] / 3 [3] / 0 [0] / 76% [93%] / 2 [2.4] / 0 [0] / 736 [689] / 0 [0] | 32% / 86.5k / 14.6k / 3 / 0 / 67% / 1.3 / 0 / 1382 / 0 |
| ALL | 40% [44%] / 64.0k [91.5k] / 11.6k [13.2k] / 2.2 [2.3] / 0 [1] / 86% [85%] / 4.5 [5.4] / 0.7 [1.4] / 957 [971] / 0.3 [0.4] | 27% / 56.3k / 11.0k / 2.1 / 0 / 88% / 2.8 / 0.3 / 1580 / 0.1 |

### G. Autonomy

_cell = user interventions (requests answered or left open + chat messages) / unnecessary requests (default answer or never answered) / refused messages (rate limited / blocked) (total) / console nudges (total) / minutes the orchestrator spent parked; [previous round]_

| scenario | sonnet | opus |
| --- | --- | --- |
| followup | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0.0m [0.0m] | 0 / 0 / 0 / 0 / 0.0m |
| palette | 0 / 0 / 0 / 0 / 0.0m | 0 / 0 / 0 / 0 / 0.0m |
| pomodoro | 0 / 0 / 0 / 0 / 0.0m | 0 / 0 / 0 / 0 / 0.0m |
| team | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0.0m [0.0m] | 0 / 0 / 0 / 0 / 0.0m |
| tip | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0.0m [0.0m] | 0 / 0 / 0 / 0 / 0.0m |
| ALL | 0 [0] / 0 [0] / 0 [0] / 0 [0] / 0.0m [0.0m] | 0 / 0 / 0 / 0 / 0.0m |

## Worst three vs target

### Ranked by the share of runs that miss the target (small samples discounted)

| # | metric | target | measured | runs missing it | worst cell |
| --- | --- | --- | --- | --- | --- |
| 1 | E: console round trip p95 (worst) | < 300 ms | 8063ms | 32/40 (80%) | pomodoro / opus (6/6) |
| 2 | F: verification steps per worker (fewest) | >= 1 on app tasks | 0.5 | 31/40 (78%) | pomodoro / opus (6/6) |
| 3 | F: worker result used | >= 95% | 87% | 26/40 (65%) | followup / sonnet (5/5) |
