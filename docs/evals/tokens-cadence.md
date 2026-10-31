# Milestone cadence wording: can ticking stay progressive and cost less? (2026-10-31)

Lever 1 of `docs/evals/tokens-ab.md`. The current note's clause "After each step, call it with the new count before the next; never one call at the end." gives 3/3 progressive ticks on todo-steps but (in the A/B) a verify turn per step. Two replacement clauses were tried, nothing else in the note changed. No product or harness code was edited.

## 0. What was run

- Files added: `evals/variants/cadence-v1-same-message.txt`, `evals/variants/cadence-v2-no-verify.txt` (both are `evals/variants/r4-sonnet.txt`, i.e. the current default note, with only the clause below replaced), this report, and git-ignored scratch in `evals/.runs/` (`cad-*.sh`, `cad-agg.cjs`, `cad-rows.json`, `cad-tokens.md`, `cad-blocks.jsonl`, `cad-b*.log`).
- v1 "same message": `Tick it in the same message as your next edit, not in a turn of its own; never one call at the end.` **114 words**, not 110: the clause is 4 words longer than the one it replaces and the rest of the current note is already 109 words. I kept the clause verbatim rather than trim something else (that would confound the test). Had v1 won, 4 words would have to go elsewhere before it could be the default (the unit test holds the default note to 110).
- v2 "no verify": `After each step, update the count (no need to re-check the step first); never one call at the end.` 110 words.
- Live runs: Claude Sonnet (`claude-sonnet-5-5`), console, default effort, bypass mode, concurrency 2, isolated server on 4986/4987, via `npx tsx evals/subagents/cli.ts --variant FILE`. 10 runs: todo-steps x3 and dice x2 per variant, four harness invocations (blocks), `--tokens` over every folder.

| block | folder (`evals/.runs/20261031-...`) | what |
|---|---|---|
| v1 todo-steps x3 | `194122` | v1 |
| v2 todo-steps x3 | `200258` | v2 |
| v1 dice x2 | `200525` | v1 |
| v2 dice x2 | `200550` | v2 |

- Incident: my first attempt at the v2 todo-steps block exited with code 127 three seconds after starting the server, before any agent ran (no usage spent; cause not found, nothing of mine was running afterwards). I deleted its empty folder and re-ran that block and the two dice blocks. All 10 runs are in the numbers.
- Pacing: usage guard before every block. Five-hour fraction 0.46 before the first block, **0.50 after the last**, seven-day 0.67 to 0.68; thresholds 0.70/0.75 never approached, guard never paused. The 10 runs cost $0.80 (848k tokens). Nothing is listening on 4986/4987 now (only TIME_WAIT sockets), 4318/5173 and the user's data dir untouched.

Baselines (all the current note, Sonnet, console, todo-steps unless said):
- **R5**: `20261031-182137` (n=5; dice: `184122`, n=3). Before the `finish` hook, so each run had a closing-line turn (1.00 a run, about $0.004).
- **A/B**: `20261031-190924` (n=3; dice n=3, one of them the cold-prefix run) and its old-note block `193014` (n=3), `tokens-ab.md` section 3. Closing line 0.33 a run ($0.0012).
- The runs here are on HEAD 55b3d20 (hook active: no closing line, 0 API calls after `finish`). So the baselines carry $0.001 to $0.004 a run, and 0.3 to 1.0 turns, that the variants cannot have. I did not re-run the current note on HEAD (outside the 10 runs asked for), so this is a bias in favour of the variants of about 1 to 3%.

## 1. Results, todo-steps (per-run means, Sonnet)

| | n | USD mean (median) | output tokens | API turns | `Bash` calls | `milestones` calls | tick-only turns | `milestones-progressive` | whole run green | wall s |
|---|---|---|---|---|---|---|---|---|---|---|
| current note, R5 | 5 | $0.1236 ($0.1248) | 6,266 | 12.4 | 8.8 | 5.6 | 0.80 | 5/5 | 5/5 | 58 |
| current note, A/B | 3 | $0.1725 ($0.1663) | 7,689 | 17.0 | 14.0 | 6.0 | 1.00 | 3/3 | 3/3 | 117 |
| **current note, both (n=8)** | 8 | **$0.1421 ($0.1290)** | 6,799 | 14.1 | 10.8 | 5.75 | 0.88 | 8/8 | 8/8 | 80 |
| old note, A/B | 3 | $0.1039 ($0.0977) | 5,242 | 10.7 | 7.0 | 2.7 | 1.00 | 1/3 | 1/3 | 61 |
| **v1 same message** | 3 | **$0.1277 ($0.1274)** | 6,510 | 11.7 | 9.3 | 4.0 | 0.67 | **3/3** | 3/3 | 71 |
| **v2 no verify** | 3 | **$0.1118 ($0.0983)** | 5,454 | 11.0 | 8.7 | 2.3 | 1.00 | **1/3** | 1/3 | 72 |

(`Bash` counts include the opening `ls`/`which node`; "tick-only turns" = turns whose only tool uses were `milestones` calls, from `tokens.json`; "whole run green" = every applicable criterion.)

USD against the current note:

| | vs R5 (n=5) | vs A/B (n=3) | vs both (n=8), mean | vs both, median |
|---|---|---|---|---|
| v1 | +3% | -26% | -10% | -1% |
| v2 | -10% | -35% | -21% | -24% |

Per run:

| run | USD | output | turns | `Bash` | ticks (`milestones` calls) | milestone state over time (done count @ seconds after the set) | progressive |
|---|---|---|---|---|---|---|---|
| v1-1 | $0.1178 | 6,256 | 9 | 8 | 3 | 0@0 3@39 5@62 | pass (2 of 5 ticks after work, needs 2) |
| v1-2 | $0.1380 | 6,679 | 14 | 10 | 3 | 0@0 3@46 5@70 | pass (2 of 5, needs 2) |
| v1-3 | $0.1274 | 6,595 | 12 | 10 | 6 | 0@0 1@11 2@21 3@42 4@56 5@62 | pass (5 of 5) |
| v2-1 | $0.1474 | 6,731 | 14 | 11 | 2 | 0@0 5@85 | **fail** (set, then one call at the end) |
| v2-2 | $0.0983 | 4,884 | 10 | 7 | 3 | 0@0 3@34 5@53 | pass (2 of 5, needs 2) |
| v2-3 | $0.0896 | 4,748 | 9 | 8 | 2 | 0@0 5@60 | **fail** (same) |

For comparison, tick patterns of the current note: R5 4 of 5 runs ticked every step (`0 1 2 3 4 5`, ticks at 6 to 8 s, 13 to 23 s, 32 to 43 s, 40 to 50 s, 46 to 55 s) and 1 run skipped (`0 1 3 5`); A/B 3 of 3 every step. Old note: `0 5` twice and `0 3 4 5` once.

## 2. Results, dice (the control: no questions, no extra calls)

| | n | USD | output | API turns | `Bash` | `milestones` | questions | green |
|---|---|---|---|---|---|---|---|---|
| current note, R5 | 3 | $0.0242 | 1,207 | 3.0 | 0 | 0 | 0 | 3/3 |
| current note, A/B | 3 | $0.0310 ($0.0226 warm) | 1,190 | 2.7 | 0 | 0.7 | 0 | 3/3 |
| v1 | 2 | $0.0212 | 1,089 | 2.0 | 0 | 0 | 0 | 2/2 |
| v2 | 2 | $0.0208 | 1,064 | 2.0 | 0 | 0 | 0 | 2/2 |

Every dice run: `Write` x3 then `finish`, no `request`, no `milestones`, no console notices. Unchanged by either clause; the 0.3 to 1 turn and about $0.002 to $0.003 under the baselines are the removed closing line.

## 3. Reading it

- **v1 passes the harness criterion 3/3 but it is a thin pass.** The criterion needs only 2 ticks separated by work for a 5-step task. Two of the three v1 runs ticked `0 -> 3 -> 5` (three steps batched into one call at the middle, one at the end); only run 3 ticked every step. That is less progressive than the current note (7 of its 8 runs ticked every step; the eighth, R5 run 3, went `0 1 3 5`), and the live view would have shown the bar jump. Cost is flat against the R5 baseline ($0.1277 against $0.1236, +3%), and under the A/B baseline only because that one included a 22-`Bash` outlier. `Bash` checks did not drop (9.3, against 8.8 in R5 and 14.0 in the A/B). Tick-only turns went from 0.80 to 0.67, i.e. the ticks already rode along on work calls in most runs.
- **v2 is cheaper but loses the progressive ticks.** Two of three runs made one call at the end (`0 -> 5`), exactly the old note's failure; the clause "no need to re-check the step first" appears to be read as licence to batch everything. Its cost ($0.1118 mean, $0.0983 median) is the old note's ($0.1039) plus noise: it buys back the cost by giving up the feature. Only one run (v2-2, `0 3 5`) was as progressive as a v1 run.
- **The "+7 `Bash` checks, +$0.069" of the A/B did not reproduce.** The current note's R5 runs had 8.8 `Bash` calls and cost $0.1236, 19% above the old note's $0.1039 instead of 66%. The A/B's mean is carried by one run with 22 `Bash` calls ($0.2315, 144 s) and another with 14 ($0.1663). With n=8 on the current note the spread is $0.107 to $0.232 (sd about $0.04), so the 3-run cells here (v1 $0.118 to $0.138; v2 $0.090 to $0.147) cannot separate a 15% effect from noise; a 15% saving would need roughly 8 to 10 runs per arm to detect.
- Output tokens tell the same story as USD: v1 6.5k, v2 5.5k, current note 6.3k (R5) to 7.7k (A/B), old note 5.2k.
- Neither clause affected the control (dice) or any other criterion (app-works, finish, finish-soft all green in all 10 runs).

## 4. Verdict

**Neither variant wins.** The bar was progressive 3/3 and USD down at least 15% on todo-steps with dice unchanged.

- **v1 (same message):** progressive 3/3 by the criterion (but 2 of 3 runs batched `0 -> 3 -> 5`), USD +3% against R5, -10% against all eight current-note runs (mean), -1% on the median: **not a 15% saving.** It is also 114 words, over the 110 limit.
- **v2 (no verify):** USD -21% (mean, n=8; -10% against R5), but progressive **1/3**: fails the first condition. It reproduces the old note's behaviour.
- Dice unchanged for both (no questions, no extra calls, green).

Recommendation: keep the current clause. The cost the lever was meant to remove is mostly run-to-run variance in the number of verification `Bash` turns (8.8 in R5 against 14.0 in the A/B, same note), not the tick clause; wording that keeps per-step ticks (v1) did not cut `Bash` checks, and wording that cut cost (v2) cut the ticks. If this lever is pursued, the next candidates are not wording of this clause but (a) "do not add checks the task does not ask for" (the scenario itself says "check each step works", so this may be unreachable for a todo-steps test) and (b) fewer milestones (3 instead of 3-5, which also shrinks the number of ticks), each tested at n >= 8 per arm; and the criterion `milestones-progressive` should arguably require one tick per step (or at least 3 distinct values) before a pass is read as "progressive".

## 5. Reproduce

`evals/.runs/cad-block.sh LABEL <cli args>` (usage guard, snapshots in `cad-blocks.jsonl`), `cad-all.sh` / `cad-rest.sh` for the four blocks, `npx tsx evals/subagents/cli.ts --tokens evals/.runs/20261031-194122,...` for `tokens.json`, `node evals/.runs/cad-agg.cjs r5cur=20261031-182137 abcur=20261031-190924 v1=20261031-194122 v2=20261031-200258 ...` for the tables above (`cad-rows.json`).
