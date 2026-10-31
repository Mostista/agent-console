# Token A/B: console vs plain, old vs new note, Haiku vs Sonnet window share (2026-10-31)

Plan: `docs/evals/token-plan.md`, directions D3, D4, D7. Stored-run baseline: `docs/evals/tokens-stored.md`. No product or harness code was changed. New files: this report, `evals/variants/r3-default.txt` (the old note, see D4) and git-ignored scratch scripts and logs in `evals/.runs/` (`tab-*.sh`, `tab-*.cjs`, `tab-*.log`, `tab-rows.json`, `tab-tables.md`, `tab-blocks.jsonl`).

## 0. What was run, and what to trust

Run folders (`evals/.runs/20261031-...`), one harness invocation ("block") each, isolated server on 4982/4983, concurrency 2, bypass mode, default effort. Nothing is listening on 4982/4983 now; the user's 4318/5173 and `data/` were not touched.

| block | folder | what | runs |
|---|---|---|---|
| B1 | 190924 | Sonnet, console, default note, todo-steps + dice x3 | 6 |
| B2 | 191331 | Sonnet, `--plain`, todo-steps + dice x3 | 6 |
| B3 | 191630 | Haiku, console, todo-steps + dice x2 | 4 |
| B4 | 192225 | Haiku, `--plain`, todo-steps + dice x2 | 4 |
| B5 | 192424 | Sonnet, console, bakery x3 | 3 |
| B6 | 192940 | Sonnet, `--plain`, bakery x3 | 3 (not usable, see below) |
| B7 | 193014 | Sonnet, console, OLD note (`--variant evals/variants/r3-default.txt`), todo-steps + dice x3 | 6 |

34 runs, all counted. Token figures are `--tokens` over the seven folders (per-call sums equal the transcripts' `turn_end` sums, harness total vs accounting 0.00%); the tables below are my aggregation of the `tokens.json` and `results.json` files (the built-in summary pools console and plain runs of the same model and scenario into one row, so it was not used for the comparison).

Things that limit what the numbers can say:

1. **n is 3 per Sonnet cell and 2 per Haiku cell.** Run-to-run spread is large (Sonnet console todo-steps $0.120 to $0.232, one run did 22 `Bash` checks, two others 6 and 14). Means and medians are both shown; every ratio below has an error bar of tens of percent.
2. **Bakery cannot be compared (B6).** In `--plain` the harness answers a question only when the last paragraph of the agent's message is a question (`detectChatQuestion`). All three plain Sonnet bakery agents instead sent ONE message with 6 to 8 numbered questions and ended with a statement ("You can reply with short answers, or say 'your call'..."), so the simulated user never replied and the run ended after 8 s with no app (0/3 app-works, $0.0085, 1 API call, 566 output tokens). Their behaviour is still informative: a bare Sonnet asks 6 to 8 questions at once; the console note caps it at 3, one decision each. Harness fix (not made, I was told not to edit it): treat a numbered list of questions followed by an invitation to reply as one ask, or look at the last two paragraphs. The bakery plain cell is excluded from D3 and from the pooled figures.
3. **Cache temperature.** The first console run of the session (dice-1 and todo-steps-1 of B1, started together) found the console prefix cold and wrote 6,985 tokens (about $0.022 more each; $0.0477 for a dice run that otherwise costs $0.022). The plain prefix is the stock Claude Code prefix and was warm for every plain run. A console prefix is cold only for the first task after about five idle minutes; the "warm-only" and median figures remove it, the means keep it.
4. **Code moved under the run.** Other agents merged to the main checkout while the blocks ran (HEAD 091032a when B1 started at 19:09, merges at 19:11 and 19:12, roles default at 19:13 and 4f84d98 at 19:14 before B3, e11428a at 19:27 before the B6 restart; `cli.ts` was in a conflicted state for a few seconds at 19:26, which killed my first B6 attempt before any agent started; I restarted B6 and B7 from `tab-rest.sh`). The product change in that window is the orchestrator role default (`roles.ts`, which the harness overrides with an explicit model); the harness changes are metrics and scoring. No effect on the token numbers is expected.
5. **Usage was shared with the user's other sessions** (see D7): the 5-hour utilisation rose 0.10 in the 20 minutes before B1 without my runs, and 0.02 in the 5 minutes before B6. Window deltas are upper bounds.

## 1. Cells

Per run averages. Tokens are API tokens of every agent of the run (workers included). USD is the CLI's `costUsd` (exact for Sonnet; for Haiku 5.5 it prices the model like an expensive one, see `tokens-stored.md` section 1). "Questions" is the harness metric: for console runs the `request` questions, for plain runs the questions detected in chat. Window column: block delta of the 5-hour fraction over the number of runs in the block (B1 and B2 each cover both scenarios, so the two rows of a block show the same figure; quantum 0.01, see D7).

| model | scenario | condition | n | uncached | cache write | cache read | output | USD | API turns | wall s | app-works | questions | window d5h / runs (block) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet | todo-steps | console | 3 | 34 | 13.2k | 213.8k | 7.7k | $0.1725 | 17.0 | 117 | 3/3 | 0 | +0.03 / 6 (B1) |
| sonnet | todo-steps | plain | 3 | 22 | 8.0k | 98.2k | 5.6k | $0.1083 | 11.0 | 73 | 3/3 | 0 | +0.01 / 6 (B2) |
| sonnet | todo-steps | old note | 3 | 21 | 7.7k | 103.4k | 5.2k | $0.1039 | 10.7 | 61 | 3/3 | 0 | +0.01 / 6 (B7) |
| sonnet | dice | console | 3 | 5 | 3.9k | 17.0k | 1.2k | $0.0310 | 2.7 | 13 | 3/3 | 0 | +0.03 / 6 (B1) |
| sonnet | dice | plain | 3 | 5 | 1.9k | 13.9k | 1.2k | $0.0228 | 2.3 | 13 | 3/3 | 0 | +0.01 / 6 (B2) |
| sonnet | dice | old note | 3 | 6 | 2.0k | 21.5k | 1.1k | $0.0236 | 3.0 | 12 | 3/3 | 0 | +0.01 / 6 (B7) |
| sonnet | bakery | console | 3 | 18 | 6.5k | 54.4k | 5.6k | $0.0928 | 6.7 | 47 | 3/3 | 3.0 (request) | +0.01 / 3 (B5) |
| sonnet | bakery | plain | 3 | 2 | 432 | 5.5k | 566 | $0.0085 | 1.0 | 8 | 0/3 | 0 detected; 6 to 8 asked in one message | n/a (B6, ~$0.025 in all) |
| haiku | todo-steps | console | 2 | 49 | 30.6k | 275.2k | 13.3k | $0.4997 | 24.5 | 211 | 1/2 | 0 | +0.02 / 4 (B3) |
| haiku | todo-steps | plain | 2 | 37 | 14.9k | 311.0k | 11.7k | $0.5960 | 18.5 | 80 | 2/2 | 0 | 0.00 / 4 (B4) |
| haiku | dice | console | 2 | 9 | 2.8k | 56.3k | 1.9k | $0.1039 | 4.5 | 13 | 2/2 | 0 | +0.02 / 4 (B3) |
| haiku | dice | plain | 2 | 6 | 1.9k | 32.7k | 1.5k | $0.0717 | 3.0 | 9 | 2/2 | 0 | 0.00 / 4 (B4) |

Other facts of the cells: all 21 non-bakery Sonnet runs passed app-works; console todo-steps 3/3 `milestones-progressive` (new note), old note 1/3 (runs 1 and 3 ticked only twice); the one Haiku console failure is todo-steps-1 (`app`, 5 workers spawned, 36 API turns, 344 s, $0.73). Haiku console todo-steps spawned workers in both runs (5 and 1); no Sonnet run spawned. First-call input side (the fixed prefix): Sonnet console 6.9k tokens, plain 6.0k (+950, matches D1's 946); Haiku console 11.9k, plain 10.9k (+1.0k) on the tasks that did not spawn.

## 2. D3: console against plain

Console / plain ratio of the per-run means (medians in brackets), per scenario and pooled over todo-steps + dice (equal weight per scenario; bakery excluded, section 0).

### Sonnet (n=3 per cell)

| metric | todo-steps | dice | pooled |
|---|---|---|---|
| uncached input | 1.55x (1.60x) | 1.14x (1.50x) | 1.48x (1.58x) |
| cache write | 1.64x (1.85x) | 2.05x (1.09x) | 1.72x (1.71x) |
| cache read | 2.18x (2.26x) | 1.22x (1.28x) | 2.06x (2.14x) |
| **output** | 1.36x (1.49x), **+2,045 tokens** | 0.96x (0.95x), -46 | 1.29x (1.40x), **+1,000 tokens** |
| input side (all three) | 2.14x (2.21x), +120.8k | 1.32x (1.77x), +5.1k | 2.03x (2.16x), +62.9k |
| **USD** | 1.59x (1.73x), **+$0.064** | 1.36x (0.97x), **+$0.008** | **1.55x (1.58x), +$0.036** |
| API turns | 1.55x (1.60x), +6.0 | 1.14x (1.50x), +0.4 | 1.48x (1.58x), +3.1 |
| wall time | 1.59x (2.07x), +43 s | 1.06x, +1 s | 1.51x (1.91x), +22 s |

Pooled USD: console $0.1018 against plain $0.0655 per task (medians $0.0948 against $0.0599). On dice the mean is inflated by the one cold-prefix run; without it (warm runs 2 and 3) dice is $0.0226 against $0.0228 (0.99x). On todo-steps the warm-only mean is worse ($0.1989 against $0.1083, because the 22-`Bash` run is one of the two warm runs), so no "clean" subset removes the todo-steps gap.

### Haiku (n=2 per cell, so mean = median)

| metric | todo-steps | dice | pooled |
|---|---|---|---|
| uncached input | 1.32x | 1.50x | 1.35x |
| cache write | 2.06x | 1.48x | 1.99x |
| cache read | 0.88x | 1.72x | 0.96x |
| **output** | 1.14x, **+1,649 tokens** | 1.31x, +458 | 1.16x, **+1,053 tokens** |
| input side | 0.94x, -20.0k | 1.71x, +24.5k | 1.01x, +2.2k |
| **USD (CLI estimate)** | 0.84x, **-$0.096** | 1.45x, **+$0.032** | 0.90x, **-$0.032** |
| API turns | 1.32x, +6.0 | 1.50x, +1.5 | 1.35x, +3.7 |
| wall time | 2.64x, +131 s | 1.44x, +4 s | 2.51x, +68 s |

Haiku todo-steps is not a console-versus-plain comparison in the usual sense: with the console the agent spawned workers (5 and 1), and the work then ran in small worker contexts instead of one growing orchestrator context that is re-read each turn. The cheaper run was the one with 1 worker ($0.269); the 5-worker run was the dearest ($0.731). Plain Haiku was steady ($0.597 and $0.595). Only 2 runs per cell: no conclusion beyond "spawning swings Haiku's cost by 2.7x".

### Where the extra turns come from (mean API turns per run)

| model | scenario | condition | API turns | work-only | console + work | console-only | closing line | "waiting" line | other tiny | `milestones` calls | `finish` | `request` | `spawn` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet | todo-steps | console | 17.0 | 10.7 | 5.0 | 1.0 | 0.33 | 0 | 0 | 6.0 | 1.0 | 0 | 0 |
| sonnet | todo-steps | plain | 11.0 | 11.0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| sonnet | dice | console | 2.7 | 0.7 | 0.3 | 0.7 | 1.00 | 0 | 0 | 0.7 | 1.0 | 0 | 0 |
| sonnet | dice | plain | 2.3 | 2.3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| sonnet | bakery | console | 6.7 | 1.3 | 0.3 | 2.3 | 0.33 | 1.33 | 1.00 | 1.0 | 1.0 | 3.0 | 0 |
| haiku | todo-steps | console | 24.5 | 16.0 | 0.5 | 4.0 | 1.00 | 3.00 | 0 | 4.0 | 1.0 | 0 | 3.0 |
| haiku | todo-steps | plain | 18.5 | 18.5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| haiku | dice | console | 4.5 | 1.5 | 1.0 | 1.0 | 1.00 | 0 | 0 | 1.5 | 1.0 | 0 | 0 |
| haiku | dice | plain | 3.0 | 2.5 | 0 | 0 | 0 | 0 | 0.50 | 0 | 0 | 0 | 0 |

("console + work" = a turn that mixes a console call with another tool; "console-only" = a turn whose tool uses were all console calls; "closing line" = the short text answer after an accepted `finish`.)

**Sonnet todo-steps, +6.0 turns (11.0 to 17.0), +$0.064:**
- `milestones` ticks: 6.0 calls a run, but only 1.0 console-only turn (and it is the same turn as the final `finish`: the last tick and `finish` go in one message). The other 5.0 ticks ride on work calls (the "console + work" column), so ticks as such add almost no turns: the note's "in the same message as the next call" behaviour is already what Sonnet does (new note: 5 of 6 ticks ride along; the old note: 1.7 of 2.7).
- `finish`: 1.0 console-only turn (shared with the last tick) + 0.33 closing line. Together the console-only turns and the closing line cost $0.0085 + $0.0012 = **$0.0097 a run (9% of plain)**.
- `request`: none. `[console]` notices: none (no questions on this task).
- The remaining +4.7 turns are work-bearing turns, not console turns: the console runs made **14.0 `Bash` checks a run (6, 22, 14) against 9.7 for plain (13, 7, 9) and 7.0 for the old note (6, 9, 6)**. The scenario says "check each step works before you move to the next", and the new note says "after each step, call [milestones] with the new count before the next": the agent turns every step into its own verify-then-tick turn instead of batching. That is a behavioural effect of the note's cadence, with n=3 it cannot be separated from sampling noise (plain's range alone is 7 to 13), but it is where $0.05 of the $0.064 sits.
- Structural (attributable) overhead, bottom-up: console-only turns + closing $0.0097, tool-call arguments 798 characters (about 200 output tokens) $0.002, the +950-token prefix re-read on 17 turns $0.003: **about $0.015, 14% of plain**. Add $0.022 for the first task after the cache has gone cold.

**Sonnet dice, +0.4 turns, +$0.008 on the mean but -$0.001 warm:** one console-only `finish` turn (0.67) and one closing line (1.00) against plain's separate Write/Bash turns; structural cost $0.0018 + $0.0023 (+ about $0.001 of arguments and prefix) = **about $0.005, 22% of plain**.

**Haiku:** the extra turns are spawn bookkeeping (3.0 `spawn` calls, 3.0 "waiting" lines after them, 3.5 console-only turns) on todo-steps and the finish handshake (1 console-only turn + 1 closing line + tick) on dice.

**Sonnet bakery (console only):** 6.7 turns, $0.0928, 3 questions through `request` (1.33 "waiting" lines after `request`, 3.0 `[console]` replies of 114 characters on average).

### Target check: console overhead <= 25% of plain USD on Sonnet

- Measured whole-task difference: **+55% (mean) and +58% (median)**, +$0.036 on a $0.066 task. Not met.
- Structural overhead (what the console's own turns, arguments and prefix cost): **+14% todo-steps, +22% dice**, inside the target; but it is a bottom-up estimate. The difference between the two (todo-steps: $0.064 measured against $0.015 structural) is the verification cadence (more `Bash` checks), which the new note's tick cadence appears to cause, plus run-to-run noise.
- Dice (a task without steps): the console is free within noise warm (0.99x; median 0.97x), +36% only through the cold prefix.
- Fixed overhead per request: +950 tokens (Sonnet), +1.0k (Haiku): target <= 1,000 holds.

## 3. D4: old note against new note (Sonnet, n=3 each)

Old note = the text of `PROTOCOL_NOTE` at commit 51c55f7, saved as `evals/variants/r3-default.txt` (110 words, "Update it as each step finishes, not at the end"); new note = the current default (D3 console runs). Only the note differs: tool descriptions, `finish` closing open milestones and the rest are the current code in both.

| | todo-steps new | todo-steps old | delta | dice new | dice old | delta |
|---|---|---|---|---|---|---|
| USD mean (median) | $0.1725 ($0.1663) | $0.1039 ($0.0977) | **+$0.0686 (+66%)** (+$0.0686, +70%) | $0.0310 ($0.0233) | $0.0236 ($0.0222) | +$0.0074 (+31%); warm only $0.0226 against $0.0236, **-4%** |
| output tokens | 7,689 | 5,242 | **+2,447 (+47%)** | 1,190 | 1,120 | +70 |
| cache read | 213.8k | 103.4k | +110.4k (2.07x) | 17.0k | 21.5k | -4.5k |
| cache write | 13.2k | 7.7k | +5.5k | 3.9k | 2.0k | +1.9k (cold run) |
| API turns | 17.0 | 10.7 | +6.3 | 2.7 | 3.0 | -0.3 |
| `milestones` calls | 6.0 | 2.7 | +3.3 | 0.7 | 0 | +0.7 |
| `Bash` checks | 14.0 | 7.0 | +7.0 | | | |
| wall s | 117 | 61 | +56 | 13 | 12 | +1 |
| `milestones-progressive` | **3/3** | 1/3 | | n/a | n/a | |
| app-works | 3/3 | 3/3 | | 3/3 | 3/3 | |

- **Progressive ticks cost $0.0686 on todo-steps** (+66%), i.e. $0.021 per extra tick (3.3 more calls) on the means; leaving out the 22-`Bash` outlier run the new note's mean is $0.143 and the delta $0.039 ($0.012 a tick). The stored-data estimate in `tokens-stored.md` (about $0.007 per tick) was low: the tick itself is cheap, the cadence it forces (an extra verify-and-tick turn per step) is not.
- The old note on todo-steps costs the same as plain: $0.1039 against $0.1083 (0.96x), 10.7 against 11.0 turns. It also is not progressive: 2 of 3 runs ticked twice, at the start and the end. The new note buys the 3/3 progressive pass (which the milestone view shows live) for roughly +$0.04 to +$0.07 a task with steps.
- **Tasks without steps (dice): no difference.** Warm, new $0.0226 against old $0.0236, same output (1.19k against 1.12k), same finish handshake (1 console-only turn + 1 closing line in both). The cold-prefix run is the whole mean difference.

## 4. D7: window share, Haiku against Sonnet

Method: the newest `usage_snapshots` row (5-hour and 7-day fractions, `resetsAt`) read before and after every block, and all rows of each block's data dir. Snapshots exist only when a value changes and the CLI reports **two decimals (0.01 = 1% of the 5-hour window)**; the in-block deltas of the whole matrix sum to 0.08, so a single run (about 0.003) is below the resolution. Per-run deltas are therefore impossible; the table gives block deltas. The windows never approached the pause thresholds: 5-hour 0.36 to 0.46, 7-day 0.66 to 0.67 (resets 18:30Z and 2026-11-04T12:00Z), the guard never paused, every block started with a snapshot at most 4 minutes old.

| block | runs | CLI USD | tokens | window d5h (first row of the block, or the previous block's last row, to the block's last row) |
|---|---|---|---|---|
| B1 Sonnet console (todo-steps, dice) | 6 | $0.611 | 771k | 0.36 to 0.39 = **+0.03** |
| B2 Sonnet plain | 6 | $0.393 | 387k | 0.39 to 0.40 = **+0.01** |
| B7 Sonnet old note | 6 | $0.383 | 423k | 0.45 to 0.46 = **+0.01** |
| B5 Sonnet console bakery | 3 | $0.278 | 200k | 0.42 to 0.43 = **+0.01** |
| B3 Haiku console (todo-steps, dice) | 4 | $1.207 | 760k | 0.40 to 0.42 = **+0.02** |
| B4 Haiku plain | 4 | $1.335 | 747k | 0.42 to 0.42 = **0.00** |
| B6 Sonnet plain bakery (stopped) | 3 | $0.025 | 20k | 0.43 to 0.45 = +0.02 in 4.7 minutes with ~no runs of mine: **outside usage** |

Same task mix (half todo-steps, half dice):

| | runs | CLI USD / run | tokens / run | window d5h | per run | per CLI dollar | per million tokens |
|---|---|---|---|---|---|---|---|
| Sonnet (B1+B2+B7) | 18 | $0.077 | 88k | +0.05 | 0.0028 | 0.036 | 0.032 |
| Haiku (B3+B4) | 8 | $0.318 | 188k | +0.02 | 0.0025 | 0.0079 | 0.013 |

- **What the window charged a Haiku run was about the same as a Sonnet run** (0.0025 against 0.0028), although the CLI says the Haiku run costs 4.1x ($0.318 against $0.077) and the token count says 2.1x. Per CLI dollar, Haiku used **0.22x** Sonnet's window (per million tokens 0.42x). That fits a plan that prices tokens by the model's real rate, so Haiku 5.5's CLI USD, which is priced like an expensive model, overstates its window cost by roughly 2.5x to 10x.
- **Error bar.** The block deltas are rounded to 0.01 at both ends, so Sonnet 0.05 is 0.04 to 0.06 and Haiku 0.02 is 0.01 to 0.03; the per-run ratio Haiku/Sonnet is therefore somewhere between 0.4x and 1.7x, per CLI dollar between 0.1x and 0.4x. Outside use of the account (0.10 in the 20 minutes before B1, 0.02 before B6) adds an unknown positive term to every block. So: **Haiku is not 4x Sonnet on the window, and it is not clearly cheaper per task either**; the data supports "somewhere between 0.4x and 1.7x per task".
- **To settle it** a dedicated block is needed that is large enough to span many 0.01 steps: for example 8 Haiku and 8 Sonnet runs of todo-steps `--plain`, back to back (expected +0.04 and +0.04 to +0.08), started right after a fresh snapshot. About 16 runs, 10 minutes, under 0.1 of the window. Not run: outside the 34-run budget I was given.
- Other things Haiku costs that the window does not show: wall time (plain todo-steps 80 s against Sonnet's 73 s, but console todo-steps 211 s against 117 s because of spawn round trips), reliability (1 of 2 console todo-steps failed app-works and the other needed a worker), and `Bash` checks.

## 5. Ranked levers (per Sonnet task unless stated)

| # | Lever | Estimated saving | Basis | Cost of the change |
|---|---|---|---|---|
| 1 | **Soften the milestone cadence** so a tick does not turn each step into its own verify turn: for example "set `completed` in the same message as the first call of the next step; do not add checks the task does not ask for", or fewer milestones (3 instead of 3-5) | $0.04 to $0.07 (25 to 40%) and 2,000 output tokens on a task with steps; $0 on tasks without steps | D4: new note +$0.069 (mean and median) against old, `Bash` checks 14 against 7 | Needs a live re-test: the old note gives only 1/3 progressive. The target is both: 3/3 progressive at the old note's cost |
| 2 | **Haiku to Sonnet** as the default for orchestrators, workers and live tests | CLI USD -76% (-$0.24 a task), 2.1x fewer tokens, 1.7x faster in console runs (65 s against 112 s); window effect unresolved, between 0.4x and 1.7x per task (D7) | D3/D7 above; stored data (Haiku 3.2x USD, 2.1x tokens) | A config change; settle the window share first with the 16-run block if the aim is the Max plan, not USD |
| 3 | **End the process right after an accepted `finish`** (show `finish.outcome` as the closing message) | $0.0012 to $0.0023 a task (4% on a short task, 1% on a long one) and about 12k fewer cache-read tokens | closing line cost in B1: $0.0012 todo-steps, $0.0023 dice (stored: $0.0030) | A stop hook or the server stopping the process; needs a live check that it ends cleanly |
| 4 | **Tick in the same message as the next work call, and put the last tick with `finish`** | Up to $0.008 where a tick sits alone (Sonnet todo-steps: 1 solo tick a run, and it is shared with `finish`; Haiku todo-steps: 3.5 solo ticks and $0.15 a run in console-only turns) | Sonnet already does it (5 of 6 ticks ride along); Haiku does not | Prompt only; helps Haiku most |
| 5 | **Spawn only for large pieces** (Haiku todo-steps spawned 1 and 5 workers: $0.27 and $0.73, against $0.60 plain) | $0.10 a task on Sonnet when small pieces are done inline (stored D9); 2.7x swing on Haiku | `tokens-stored.md` D9 plus the Haiku cells here | Prompt line in the note or the `spawn` description |
| 6 | **Keep the console prefix warm** (a cold first call writes 6,985 tokens) | $0.022 on the first task after an idle gap (+20 to 35% on a $0.065 to $0.10 task) | B1 runs 1 | Nothing to change in code; only shrinking the +950-token console prefix helps (about $0.0002 a turn) |

The three that matter: (1) cadence of the progressive tick, (2) the model default, (3) ending after `finish`; the others are below $0.01 a task.

## 6. Summary of answers

- **D3, Sonnet:** console costs 1.55x plain on average over todo-steps and dice (+$0.036, +1,000 output tokens, +62.9k input-side tokens per task); todo-steps 1.59x (+$0.064, +2,045 output), dice 1.36x on the mean and 0.99x warm (+$0.008 / -$0.0002, -46 output). Target of 25% not met on the measured difference, met on the structural part (14% and 22%). Haiku: 0.90x on the CLI's estimate (0.84x todo-steps because of spawning, 1.45x dice, +$0.032), +1,053 output tokens.
- **D4:** the new note costs +$0.069 (+66%, +2,447 output tokens, +3.3 ticks, +7 `Bash` checks) on todo-steps against the old note and nothing on dice; it buys 3/3 progressive milestones against 1/3.
- **D7:** per run Haiku used 0.0025 of the 5-hour window and Sonnet 0.0028 on the same mix, resolution 0.01 per block; per CLI dollar Haiku used about 0.22x Sonnet's window. The CLI's USD for Haiku overstates its window cost by a factor between 2.5 and 10; a 16-run block would pin it down.

## 7. Reproduce

`evals/.runs/tab-all.sh` and `tab-rest.sh` (blocks with a usage guard before each, snapshots before and after in `tab-blocks.jsonl`), `node evals/.runs/tab-agg.cjs` for the rows (`tab-rows.json`), `npm run eval:subagents -- --tokens evals/.runs/20261031-190924,...,evals/.runs/20261031-193014` for the per-folder `tokens.md` and `tokens.json`.
