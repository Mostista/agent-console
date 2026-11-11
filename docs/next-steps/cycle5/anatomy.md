# Cost anatomy of team runs (cycle 5)

Folders: 20261110-170549 (multi-2/4/8-team), 20261110-153826 (chain, contract, buried; `refactor` has no workers and is skipped), 20261110-154721 (team-shared, fixit; `bugfix` skipped), 20261110-163004 (fixit-live, fixit). The `fixit` runs of both folders are pooled (7 runs). Solo reference: 20261110-170543 (multi-4, multi-8).
Product defaults: Sonnet 5.5 orchestrator at low effort, Sonnet 5.5 workers. All numbers are per-run averages.

Script: `PYTHONUTF8=1 python evals/tools/anatomy.py 20261110-170549 20261110-153826 20261110-154721 20261110-163004 --solo 20261110-170543`

How to read the tables:
- Prices are **solved from the data** per (model, role), not taken from the tokens.ts list. With the list price for uncached input held fixed (agents have only tens of uncached tokens), the fit is exact (residual below $1e-15) **only when workers and orchestrators get different cache-write prices**. Orchestrators: 2 / 4 / 0.2 / 10 per million (uncached / cache write / cache read / output), the same as tokens.ts. Workers: 2 / **2.5** / 0.2 / 10. In other words, workers are billed 5-minute cache writes (1.25x input) and orchestrators 1-hour writes (2x). The tokens.ts list (cache write 4) is off for workers by up to $0.037 per agent. Its `usd` is still right because it is the CLI's cost, but the bucket split tokens.ts derives from it shifts workers' cost from output to cache write by about 15%.
- Line items use the tokens.ts partition: prefix (input side of each agent's first call) + work + consoleTurns + tiny = usd. "console+tiny" = calls that use a console tool, plus short replies that call nothing (waiting, closing). `consoleSolo` is a subset of `consoleTurns`, so the requested "consoleTurns + consoleSolo + tiny" counts the solo turns twice. Both columns are printed, and the one without double counting is the correct figure.
- `wakeTurnTokens` (cache write after a gap of 5 minutes or more) is 0 in every run, so no orchestrator wake-up hit an expired cache. The orchestrator's wake-up cost shows up as its console+tiny line items instead.
- Check: the line items add up to `total.usd` of each run, with a largest absolute difference of 5.6e-17.
- Quality: multi-4-team passed 2 of 3 runs (11 of 12 apps), and multi-8-team passed 0 of 3 (21 of 24 apps; each run failed one app, `list` twice and `kanban` once). The solo reference passed multi-4 0 of 3 (8 of 12 apps) and multi-8 2 of 3 (23 of 24 apps).

## Prices (USD per million tokens: uncached in / cache write / cache read / output)

- claude-sonnet-5-5, role orchestrator (49 agents): fitted 2.000 / 4.000 / 0.200 / 10.000, largest |fit - usd| $5.0e-16; tokens.ts list 2 / 4 / 0.2 / 10, largest |list - usd| $5.6e-17
- claude-sonnet-5-5, role subagent (71 agents): fitted 2.000 / 2.500 / 0.200 / 10.000, largest |fit - usd| $7.2e-16; tokens.ts list 2 / 4 / 0.2 / 10, largest |list - usd| $3.7e-02

Check: largest |sum of line items - total.usd| over runs = 5.55e-17; largest |sum of agent usd - total.usd| = 5.55e-17

## Per scenario (per-run averages)

### buried (3 runs, pass 3/3, USD per run $0.1339)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0000 (0.0%) | $0.0260 (19.4%) | $0.0142 (10.6%) | $0.0263 (19.7%) | $0.0665 (49.7%) |
| workers | $0.0000 (0.0%) | $0.0170 (12.7%) | $0.0062 (4.6%) | $0.0442 (33.0%) | $0.0674 (50.3%) |
| all | $0.0001 (0.0%) | $0.0430 (32.1%) | $0.0204 (15.2%) | $0.0705 (52.6%) | $0.1339 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 2.2 | 7.3 | 2.2k | 2.6k | 1.5k | 6.2k | $0.0890 | $0.0465 (34.7%) | 6.0 | 0 |

### chain (3 runs, pass 3/3, USD per run $0.1837)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0001 (0.0%) | $0.0260 (14.1%) | $0.0209 (11.4%) | $0.0246 (13.4%) | $0.0715 (38.9%) |
| workers | $0.0000 (0.0%) | $0.0247 (13.5%) | $0.0099 (5.4%) | $0.0775 (42.2%) | $0.1122 (61.1%) |
| all | $0.0001 (0.0%) | $0.0507 (27.6%) | $0.0309 (16.8%) | $0.1021 (55.6%) | $0.1837 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 2.8 | 10.7 | 3.9k | 2.5k | 1.4k | 6.2k | $0.0873 | $0.0495 (26.9%) | 8.3 | 0 |

### contract (3 runs, pass 3/3, USD per run $0.1363)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0000 (0.0%) | $0.0166 (12.2%) | $0.0151 (11.1%) | $0.0137 (10.1%) | $0.0454 (33.3%) |
| workers | $0.0000 (0.0%) | $0.0236 (17.3%) | $0.0138 (10.1%) | $0.0534 (39.2%) | $0.0909 (66.7%) |
| all | $0.0001 (0.1%) | $0.0402 (29.5%) | $0.0289 (21.2%) | $0.0671 (49.3%) | $0.1363 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 4.3 | 8.3 | 2.7k | 1.4k | 1.1k | 6.2k | $0.0532 | $0.0322 (23.7%) | 6.3 | 0 |

### fixit (7 runs, pass 7/7, USD per run $0.2149)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0001 (0.0%) | $0.0332 (15.4%) | $0.0346 (16.1%) | $0.0313 (14.5%) | $0.0991 (46.1%) |
| workers | $0.0000 (0.0%) | $0.0358 (16.6%) | $0.0240 (11.2%) | $0.0560 (26.1%) | $0.1158 (53.9%) |
| all | $0.0001 (0.1%) | $0.0689 (32.1%) | $0.0586 (27.3%) | $0.0873 (40.6%) | $0.2149 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 5.4 | 14.6 | 2.8k | 3.1k | 1.1k | 6.3k | $0.0685 | $0.0401 (18.6%) | 5.6 | 0 |

### fixit-live (5 runs, pass 5/5, USD per run $0.2390)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0000 (0.0%) | $0.0331 (13.8%) | $0.0195 (8.2%) | $0.0268 (11.2%) | $0.0794 (33.2%) |
| workers | $0.0001 (0.0%) | $0.0468 (19.6%) | $0.0346 (14.5%) | $0.0781 (32.7%) | $0.1596 (66.8%) |
| all | $0.0001 (0.0%) | $0.0799 (33.4%) | $0.0541 (22.6%) | $0.1050 (43.9%) | $0.2390 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 7.2 | 8.8 | 3.9k | 2.7k | 1.2k | 6.3k | $0.0769 | $0.0463 (19.4%) | 6.2 | 0 |

### multi-2-team (3 runs, pass 3/3, USD per run $0.1638)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0000 (0.0%) | $0.0251 (15.3%) | $0.0177 (10.8%) | $0.0163 (10.0%) | $0.0592 (36.1%) |
| workers | $0.0000 (0.0%) | $0.0227 (13.9%) | $0.0087 (5.3%) | $0.0731 (44.7%) | $0.1046 (63.9%) |
| all | $0.0001 (0.0%) | $0.0478 (29.2%) | $0.0264 (16.1%) | $0.0895 (54.6%) | $0.1638 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 2.8 | 9.3 | 3.7k | 1.6k | 1.1k | 6.4k | $0.0555 | $0.0318 (19.4%) | 6.3 | 0 |

### multi-4-team (3 runs, pass 2/3, USD per run $0.2814)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0000 (0.0%) | $0.0301 (10.7%) | $0.0200 (7.1%) | $0.0219 (7.8%) | $0.0720 (25.6%) |
| workers | $0.0000 (0.0%) | $0.0440 (15.7%) | $0.0174 (6.2%) | $0.1478 (52.5%) | $0.2093 (74.4%) |
| all | $0.0001 (0.0%) | $0.0741 (26.3%) | $0.0375 (13.3%) | $0.1697 (60.3%) | $0.2814 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.67 | 3.5 | 9.3 | 5.5k | 2.2k | 1.3k | 6.2k | $0.0780 | $0.0449 (16.0%) | 7.0 | 0 |

### multi-8-team (3 runs, pass 0/3, USD per run $0.4758)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0001 (0.0%) | $0.0393 (8.3%) | $0.0261 (5.5%) | $0.0281 (5.9%) | $0.0935 (19.6%) |
| workers | $0.0001 (0.0%) | $0.0779 (16.4%) | $0.0322 (6.8%) | $0.2721 (57.2%) | $0.3823 (80.4%) |
| all | $0.0001 (0.0%) | $0.1172 (24.6%) | $0.0583 (12.3%) | $0.3002 (63.1%) | $0.4758 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 3.00 | 4.9 | 10.3 | 9.1k | 2.8k | 1.3k | 6.4k | $0.1022 | $0.0607 (12.8%) | 7.3 | 0 |

### team-shared (3 runs, pass 3/3, USD per run $0.1750)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0001 (0.0%) | $0.0288 (16.4%) | $0.0208 (11.9%) | $0.0267 (15.2%) | $0.0762 (43.6%) |
| workers | $0.0000 (0.0%) | $0.0222 (12.7%) | $0.0071 (4.1%) | $0.0694 (39.7%) | $0.0987 (56.4%) |
| all | $0.0001 (0.0%) | $0.0509 (29.1%) | $0.0279 (15.9%) | $0.0961 (54.9%) | $0.1750 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.00 | 2.3 | 10.3 | 3.5k | 2.7k | 1.5k | 6.2k | $0.0868 | $0.0506 (28.9%) | 7.7 | 0 |

### ALL scenarios pooled (33 runs, pass 29/33, USD per run $0.2227)

| role | uncached in | cache write | cache read | output | role total |
|---|---|---|---|---|---|
| orchestrator | $0.0001 (0.0%) | $0.0295 (13.2%) | $0.0225 (10.1%) | $0.0250 (11.2%) | $0.0771 (34.6%) |
| workers | $0.0000 (0.0%) | $0.0358 (16.1%) | $0.0190 (8.5%) | $0.0908 (40.8%) | $0.1456 (65.4%) |
| all | $0.0001 (0.0%) | $0.0653 (29.3%) | $0.0416 (18.7%) | $0.1158 (52.0%) | $0.2227 (100%) |

| workers/run | API turns/worker | orch API turns | output tok/worker | orch output tok | worker 1st-call c.write | worker 1st-call c.read | orch console+solo+tiny USD | orch console+tiny USD (no double count) | orch console+tiny turns | orch cold-wake c.write tok |
|---|---|---|---|---|---|---|---|---|---|---|
| 2.15 | 4.3 | 10.4 | 4.2k | 2.5k | 1.3k | 6.3k | $0.0764 | $0.0443 (19.9%) | 6.6 | 0 |

## Where the money is

#### Largest line items, multi-4-team (USD per run $0.2814)

| # | line item | USD/run | share | run cost if halved |
|---|---|---|---|---|
| 1 | workers output (work) | $0.1478 | 52.5% | $0.2075 |
| 2 | workers cache write (work) | $0.0353 | 12.6% | $0.2637 |
| 3 | orchestrator output (console+tiny) | $0.0181 | 6.4% | $0.2723 |
| 4 | orchestrator cache write (work) | $0.0141 | 5.0% | $0.2743 |
| 5 | workers cache read (work) | $0.0141 | 5.0% | $0.2743 |
| 6 | orchestrator cache write (console+tiny) | $0.0137 | 4.9% | $0.2745 |
| 7 | orchestrator cache read (console+tiny) | $0.0131 | 4.6% | $0.2749 |
| 8 | workers cache write (prefix) | $0.0087 | 3.1% | $0.2770 |

#### Largest line items, multi-8-team (USD per run $0.4758)

| # | line item | USD/run | share | run cost if halved |
|---|---|---|---|---|
| 1 | workers output (work) | $0.2721 | 57.2% | $0.3398 |
| 2 | workers cache write (work) | $0.0684 | 14.4% | $0.4416 |
| 3 | workers cache read (work) | $0.0284 | 6.0% | $0.4616 |
| 4 | orchestrator output (console+tiny) | $0.0236 | 5.0% | $0.4641 |
| 5 | orchestrator cache write (console+tiny) | $0.0205 | 4.3% | $0.4656 |
| 6 | orchestrator cache read (console+tiny) | $0.0167 | 3.5% | $0.4675 |
| 7 | orchestrator cache write (work) | $0.0156 | 3.3% | $0.4681 |
| 8 | workers cache write (prefix) | $0.0095 | 2.0% | $0.4711 |

## Per app built: team workers vs one agent (20261110-170543)

| scenario | apps | runs | pass | USD/app | output tok/app | USD/app (output only) | non-output USD/app | API turns/app |
|---|---|---|---|---|---|---|---|---|
| multi-4-team workers | 4 | 3 | 2/3 | $0.0523 | 3.7k | $0.0370 | $0.0154 | 2.3 |
| multi-4-team whole run | 4 | 3 | 2/3 | $0.0703 | - | - | - | - |
| multi-4 solo | 4 | 3 | 0/3 | $0.0317 | 1.9k | $0.0190 | $0.0127 | 1.0 |
| multi-8-team workers | 8 | 3 | 0/3 | $0.0478 | 3.4k | $0.0340 | $0.0138 | 1.8 |
| multi-8-team whole run | 8 | 3 | 0/3 | $0.0595 | - | - | - | - |
| multi-8 solo | 8 | 3 | 2/3 | $0.0321 | 2.0k | $0.0200 | $0.0122 | 0.8 |


## Where the money is (summary)

Line item = role x phase x price bucket. "If halved" = the run's cost with that item cut in half, which bounds the saving from attacking it.

**multi-4-team** ($0.2814 per run)

| # | line item | USD/run | share | run if halved |
|---|---|---|---|---|
| 1 | worker output tokens (work calls) | $0.1478 | 52.5% | $0.2075 |
| 2 | worker cache writes (work calls) | $0.0353 | 12.6% | $0.2637 |
| 3 | orchestrator output on console/wait/close turns | $0.0181 | 6.4% | $0.2723 |
| 4 | orchestrator cache writes (work calls) | $0.0141 | 5.0% | $0.2743 |
| 5 | worker cache reads (work calls) | $0.0141 | 5.0% | $0.2743 |

Grouped instead: the orchestrator's console+tiny turns (spawn, team, finish, waiting, closing: 7.0 turns per run) cost $0.0449 (16.0%) across all buckets, and the run would cost $0.2590 with them halved.

**multi-8-team** ($0.4758 per run)

| # | line item | USD/run | share | run if halved |
|---|---|---|---|---|
| 1 | worker output tokens (work calls) | $0.2721 | 57.2% | $0.3398 |
| 2 | worker cache writes (work calls) | $0.0684 | 14.4% | $0.4416 |
| 3 | worker cache reads (work calls) | $0.0284 | 6.0% | $0.4616 |
| 4 | orchestrator output on console/wait/close turns | $0.0236 | 5.0% | $0.4641 |
| 5 | orchestrator cache writes on console/wait/close turns | $0.0205 | 4.3% | $0.4656 |

The orchestrator's console+tiny turns total $0.0607 (12.8%). Worker prefixes (the fixed first-call write of each worker) are small: 3.1% and 2.0% of the run.

### Inside line item 1: worker output spent on calls that failed

From the workers' cli.jsonl (one-off probe, not part of anatomy.py). This counts output tokens of API calls in which every tool use returned `is_error`:

| scenario | worker output tok/run | in calls that all failed | share | USD/run (at $10/M) | share of run |
|---|---|---|---|---|---|
| multi-4-team | 14.8k | 4.7k | 32% | $0.047 | 16.7% |
| multi-8-team | 27.2k | 10.5k | 38% | $0.105 | 22.0% |
| multi-4 solo (reference) | 7.6k | 1.6k | 21% | - | - |
| multi-8 solo (reference) | 16.0k | 5.0k | 31% | - | - |

Almost all of the failed input is Bash: 114k characters of failed Bash input against 2.8k of failed Write over the 6 team runs. The typical error is a whole file written through a Bash heredoc that dies with `unexpected EOF while looking for matching quote`, after which the worker writes the same file again with Write. The file content is therefore generated twice. Next are `ls: cannot access <dir>` checks and two owns-guard hook refusals.

## Per app built: team workers vs one agent

| | apps | apps passing | USD/app | output tok/app | output USD/app | other USD/app | API turns/app |
|---|---|---|---|---|---|---|---|
| multi-4-team, workers only | 4 | 11/12 | $0.0523 | 3.7k | $0.0370 | $0.0154 | 2.3 |
| multi-4-team, whole run | 4 | 11/12 | $0.0703 | - | - | - | - |
| multi-4 solo | 4 | 8/12 | $0.0317 | 1.9k | $0.0190 | $0.0127 | 1.0 |
| multi-8-team, workers only | 8 | 21/24 | $0.0478 | 3.4k | $0.0340 | $0.0138 | 1.8 |
| multi-8-team, whole run | 8 | 21/24 | $0.0595 | - | - | - | - |
| multi-8 solo | 8 | 23/24 | $0.0321 | 2.0k | $0.0200 | $0.0122 | 0.8 |

Sizing: the workers alone cost 1.5 to 1.65 times the solo agent per app, and almost all of the gap is output tokens: +1.8k and +1.4k per app, or $0.018 and $0.014 per app. The non-output part, meaning prefixes, cache writes and cache reads, is only $0.0016 to $0.0027 per app higher. The solo agent fails calls too. Output in calls that all failed comes to 1.17k per app for workers vs 0.41k solo (multi-4), and 1.31k vs 0.62k (multi-8). That difference of about 0.7k to 0.8k per app is roughly half of the output gap. The other half is extra output in calls that succeeded, such as longer reports and re-checks, which this cut does not split further. The rest of the per-app gap (whole run vs workers only, $0.018 and $0.012 per app) is the orchestrator.
Caveat: the solo agent is billed 1-hour cache writes (role orchestrator, $4/M), while workers pay $2.5/M.
