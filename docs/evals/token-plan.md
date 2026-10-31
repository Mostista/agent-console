# Token efficiency: what we measure and how (2026-10-31)

The user: "test token efficiency and all of that, in all round directions". Token cost is a top priority for this project (Max plan: the real cost is the share of the 5-hour and 7-day windows). This plan lists every direction and how each is measured. Evidence goes to docs/evals/tokens.md; the summary into docs/evals/final.md.

## Metrics (per run and per turn, from the CLI's stream-json usage events)
- input uncached, cache write, cache read, output tokens; API turns; `costUsd` from the CLI's result event.
- Window share: the delta of the `usage_snapshots` rows (5h, 7d) around a run, where the snapshots exist.
- "Tokens" in earlier reports = input-side sum (uncached + cache write + cache read), mostly cache reads. Always show the split from now on: cache reads are ~10x cheaper than uncached input, output is the expensive part.

## Directions
| # | Direction | Question | Method |
|---|---|---|---|
| D1 | Fixed overhead per request | What does the console add to every API call (note + 6 tool schemas + MCP init)? | Re-measure the research's Part 1 table with the current note and tools: one trivial prompt, console on vs off, Haiku; cached and uncached. |
| D2 | Per-tool-call cost | What does each `milestones` tick, `request`, `finish`, `spawn`, `message` cost (call + reply + the extra API turn it causes)? | From stored transcripts: tokens of the turn containing the call minus the same turn without it; the reply sizes. |
| D3 | Per-task overhead, console vs plain Claude | On the same task, how much more does an orchestrated run cost than a bare `claude` run with no console MCP and no note? | Live A/B: 3 scenarios (todo-steps, bakery, dice) x Sonnet x 3 runs x {console, plain}; Haiku on todo-steps and dice x 2. Same simulated user (plain mode answers in chat). Compare uncached/cached/output/USD and app-works. |
| D4 | Old note vs new note | The progressive-milestone note measured +24% input-side on todo-steps; what is it in uncached + output + USD, and on tasks without steps? | Live A/B: todo-steps and dice x Sonnet x 3 runs with `CONSOLE_PROTOCOL_VARIANT_FILE` = the old note vs the default. |
| D5 | Cache efficiency | What share of input is cache read? What breaks the cache (`[console]` notices, result deliveries, user messages mid-turn)? | From stored runs of rounds 2-5: per-turn cache write vs read; count turns whose cache write > 2k. |
| D6 | Delivery sizes | `[result from]` sizes vs the 8,000-char cap, `[console]` notices, the subagent note, the finish reply. | From stored transcripts; averages and maxima. |
| D7 | Model comparison | Haiku vs Sonnet vs Opus per task: tokens, USD, wall time, window share, and reliability from the same runs. | Rounds 4-5 data plus the A/B above. |
| D8 | Waste | How much goes to refused `finish` retries, re-asks, error resends, tool-JSON slips, status-line "tiny turns", idle wake-ups? | From stored transcripts: classify turns; sum their tokens; before vs after the round-4 fixes (finish auto-close, options wording). |
| D9 | Subagent economics | Spawn overhead (subagent system prompt + MCP-less init) vs doing the work inline; Haiku vs Sonnet workers. | tip/palette/pomodoro runs: orchestrator vs worker split; a plain inline run of the same task for comparison. |

## Tooling
- `evals/subagents/tokens.ts` + `--tokens DIR[,DIR...]` on the eval CLI: per-run and per-turn accounting over stored run folders, a markdown table and a JSON file next to the results. Pure, tested.
- Harness `--plain`: run the same scenario with no console MCP and no protocol note (the agent is a bare `claude` process on the isolated server; the simulated user answers questions in chat). Scores app-works, tokens and time only.
- Live runs go through the usage guard as before (pause above 0.70 / 0.75 of the windows).

## Targets
- Fixed overhead per request <= 1,000 input tokens (cached after the first call).
- Console overhead per task (D3) <= 25% of the plain run's USD on Sonnet; subagent delivery never truncated in practice (D6).
- No waste category (D8) above 5% of a run's tokens after the round-4 fixes.
