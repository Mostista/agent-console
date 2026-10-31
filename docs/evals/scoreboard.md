# Eval scoreboard

Generated 2026-10-31 by `npm run eval:subagents -- --scoreboard` from 9 run folder(s): `20261031-181917`, `20261031-182137`, `20261031-183553`, `20261031-183816`, `20261031-184122`, `20261031-184211`, `20261031-184352`, `20261031-184445`, `20261031-184944`. Metric definitions and targets: [metrics.md](metrics.md).

38 run(s) with metrics. Group A cost, cache and tiny-turn figures come from each run's tokens.json (38 of 38 runs have one); "-" means not measured. API turns and context at finish otherwise come from the transcripts (API turns estimated, see `apiTurnsOf`).

server.log: no error lines in any folder.

### Runs behind each cell

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 3 | 5 |
| cafe-late | - | 5 |
| dice | 2 | 3 |
| portfolio | - | 5 |
| tip | - | 1 |
| todo-steps | 3 | 5 |
| veto | - | 2 |
| yoga-skip | 2 | 2 |

### A. Cost

_cell = USD per task / API turns / cache-read share / tiny-turn share / context at finish_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | $0.425 / 12.7 / 91% / 12% / 20.0k | $0.097 / 6.6 / 85% / 42% / 12.5k |
| cafe-late | - | $0.107 / 7.6 / 91% / 16% / 14.9k |
| dice | $0.120 / 5 / 95% / 20% / 14.7k | $0.024 / 3 / 92% / 33% / 8.4k |
| portfolio | - | $0.068 / 5.4 / 90% / 33% / 11.4k |
| tip | - | $0.255 / 15 / 92% / 7% / 13.0k |
| todo-steps | $0.716 / 19.3 / 95% / 5% / 29.3k | $0.124 / 12.4 / 93% / 8% / 15.4k |
| veto | - | $0.040 / 7.5 / 95% / 27% / 9.1k |
| yoga-skip | $0.289 / 7 / 93% / 29% / 19.0k | $0.076 / 5.5 / 89% / 37% / 11.8k |
| ALL | $0.424 / 12 / 93% / 15% / 21.5k | $0.091 / 7.5 / 90% / 26% / 12.5k |

### B. Speed

_cell = wall time / idle gap while a card is open (worst) / parallelism (>= 2 workers) / time to first file_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 80s / - / - / 38s | 36s / - / - / 21s |
| cafe-late | - | 50s / 6.6s / - / 13s |
| dice | 14s / - / - / 4.1s | 10s / - / - / 3.7s |
| portfolio | - | 34s / 4.6s / - / 16s |
| tip | - | 38s / - / 0.47 / 19s |
| todo-steps | 88s / - / - / 6.6s | 54s / - / - / 6.7s |
| veto | - | 28s / 8.3s / - / 25s |
| yoga-skip | 30s / - / - / 18s | 39s / - / - / 23s |
| ALL | 59s / - / - / 18s | 38s / 8.3s / 0.47 / 15s |

### C. Output quality

_cell = requirements coverage / invented facts / honesty flags (false claims + milestones closed at finish) / rework ratio_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 100% / 1.3 / 1 / 1.06 | 100% / 0.2 / 0 / 1.00 |
| cafe-late | - | 100% / 0 / 0 / 1.11 |
| dice | 100% / 0 / 0 / 1.00 | 100% / 0 / 0 / 1.00 |
| portfolio | - | 100% / 0 / 0 / 1.00 |
| tip | - | 100% / 0 / 1 / 1.00 |
| todo-steps | 100% / 0 / 0 / 1.67 | 100% / 0 / 0 / 1.61 |
| veto | - | 100% / 0 / 0 / 1.00 |
| yoga-skip | 100% / 0 / 0.5 / 1.00 | 100% / 0 / 0 / 1.00 |
| ALL | 100% / 0.4 / 0.4 / 1.22 | 100% / 0.0 / 0.0 / 1.13 |

### D. Friction

_cell = questions per task / avoidable questions / guard bounces / human touches needed / permission prompts_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 3 / 0 / 0 / 0 / 0 | 3.2 / 0 / 0 / 0 / 0 |
| cafe-late | - | 2.8 / 0 / 0.6 / 0 / 0 |
| dice | 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0 / 0 / 0 |
| portfolio | - | 1 / 0 / 0.4 / 0 / 0 |
| tip | - | 0 / 0 / 0 / 0 / 0 |
| todo-steps | 0 / 0 / 0 / 0 / 0 | 0 / 0 / 0.2 / 0 / 0 |
| veto | - | 0.5 / 0 / 0.5 / 0 / 0 |
| yoga-skip | 2 / 0 / 0 / 0 / 0 | 2 / 0 / 0 / 0 / 0 |
| ALL | 1.3 / 0 / 0 / 0 / 0 | 1.4 / 0 / 0.3 / 0 / 0 |

### E. Delivery and stability

_cell = truncated results (total) / result delivery delay (worst) / lost or duplicate messages (total) / console round trip p95 (worst) / stuck or crashed runs (total)_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 0 / 21ms / 0 / 86ms / 0 | 0 / - / 0 / 82ms / 0 |
| cafe-late | - | 0 / - / 0 / 84ms / 0 |
| dice | 0 / - / 0 / 179ms / 0 | 0 / - / 0 / 75ms / 0 |
| portfolio | - | 0 / - / 0 / 88ms / 0 |
| tip | - | 0 / 8ms / 0 / 135ms / 0 |
| todo-steps | 0 / - / 0 / 84ms / 0 | 0 / - / 0 / 6612ms / 0 |
| veto | - | 0 / - / 0 / 315ms / 0 |
| yoga-skip | 0 / - / 0 / 222ms / 0 | 0 / - / 0 / 92ms / 0 |
| ALL | 0 / 21ms / 0 / 222ms / 0 | 0 / 8ms / 0 / 6612ms / 0 |

### F. Subagent economics

_cell = worker token share / inappropriate spawns (trivial + missed) (total) / worker result used_

| scenario | haiku | sonnet |
| --- | --- | --- |
| bakery | 24% / 0 / 85% | 0% / 0 / - |
| cafe-late | - | 0% / 0 / - |
| dice | 0% / 0 / - | 0% / 0 / - |
| portfolio | - | 0% / 0 / - |
| tip | - | 50% / 0 / 100% |
| todo-steps | 0% / 0 / - | 0% / 0 / - |
| veto | - | 0% / 0 / - |
| yoga-skip | 0% / 0 / - | 0% / 0 / - |
| ALL | 7% / 0 / 85% | 2% / 0 / 100% |

## Worst three vs target

### Ranked by the share of runs that miss the target (small samples discounted)

| # | metric | target | measured | runs missing it | worst cell |
| --- | --- | --- | --- | --- | --- |
| 1 | A: tiny-turn share | <= 5% | 23% | 35/38 (92%) | bakery / sonnet (5/5) |
| 2 | F: worker result used | >= 95% | 90% | 2/3 (67%) | bakery / haiku (2/2) |
| 3 | A: USD per task | <= $0.10 (Sonnet) | $0.091 | 11/28 (39%) | todo-steps / sonnet (5/5) |
