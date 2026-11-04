# Final: console reliability and token cost, frozen 2026-10-31

The outcome of docs/mcp-reliability-plan.md (Steps A-D) and the token plan in docs/evals/tokens.md (section 1). Everything below is measured on real `claude` processes against isolated console servers with a simulated user; ~290 live runs across five rounds (reports: baseline-subagents.md, history.md for rounds 2 to 5, tokens.md for the token studies).

## 1. What is frozen
- **Default orchestrator: Sonnet 5.5** (role default changed from Opus). Workers (`spawn`) default to Haiku 5.5. Opus stays selectable per agent; Haiku stays selectable as the cheap/weak orchestrator.
- **Protocol note:** 109 words, `server/src/console/protocol.ts`, pinned by a unit test to `evals/variants/r4-sonnet.txt`. Tool descriptions in `console-mcp/src/server.ts` (6 tools, 732 tokens).
- **Level-1 server guards that made the numbers:** `completed: n` milestone counting; `finish` closes open milestones itself (shown as "closed at finish", not ticked) and is refused only for an open question or running subagents; chat questions become inbox cards; `request` options only with kind question; `finish` ends the turn through a PostToolUse hook (no closing-line API call; `CONSOLE_FINISH_CLOSING_LINE=1` restores it).
- **No Stop hook.** Sonnet never ended a run without `finish` (0 of 67 in rounds 4-5), so Level 2 was not needed.

## 2. Pass rates (round 5, 38 runs, rescored; 5 runs per cell on the request/milestone scenarios)
| category | Sonnet | Haiku | gate |
|---|---|---|---|
| requests (asked via `request`, surfaced, options on real choices, <= 3, kept working, applied, skip handled) | 152/153 (99%) | 40/42 (95%) | >= 90% ✓ |
| milestones progressive | 15/15 | 9/9 | >= 95% ✓ |
| finish accepted / finish-soft | 28/28 / 28/28 | 10/10 / 10/10 | >= 95% ✓ |
| finish-clean (no guard bounce) | 25/28 (3 bounces = finish with the user's late answer unread; guard refused, run recovered) | 10/10 | informational |
| approvals (veto respected) | 6/6 | n/a | ✓ |
| spawn → results → combined | 5/5 (n=1 scenario) | 10/10 | ✓ (thin) |
| control: fully specified brief asks nothing | 3/3 | 2/2 | 100% ✓ |
| app works in a browser | 26/26 | 10/10 | ✓ |
| whole runs clean (ALL soft) | **27/28 (96%)** | 8/10 (80%) | |

Opus (round 4, 9 runs): every convention followed, 7/9 clean after harness fixes, 2.8x Sonnet's cost per task.

Trend for Sonnet whole-run clean: baseline ~60% → round 3 75% → round 4 53% raw / 76% soft (new criteria) → round 5 96% (per round: history.md).

## 3. Token cost
| measure | value | source |
|---|---|---|
| Fixed console overhead per API request (orchestrator) | **946 input tokens** (732 tool schemas + 214 note), cached after the first call | tokens.md §2 |
| Same for a subagent | 101 | tokens.md §2 |
| Lean launch vs a default `claude` session | 10.8k vs ~27k per request | tokens.md §2, research |
| Sonnet small-app task (rounds 4-5 avg) | 16 uncached + 7.1k cache write + 66.5k cache read + 4.5k output; **$0.093**; 7.4 API turns | tokens.md §3 |
| Haiku same tasks | 173k tokens, "$0.34" by the CLI (unreliable for Haiku 5.5); window share 0.4x-1.7x Sonnet per task | tokens.md §3, §4 |
| Console vs plain Claude, Sonnet, task with steps | +55% USD (+$0.064): console's own turns 9-14%, the rest extra verification turns the stepwise note induces (high variance: 8.8 vs 14 Bash calls between rounds) | tokens.md §4, §5 |
| Console vs plain, Sonnet, no-steps task | ~0 (0.99x without the cold-cache run) | tokens.md §4 |
| Cache | no cache break in 2,206 API calls; cache-read share > 90% | tokens.md §3 |
| Deliveries | `[result from]` avg 736 chars, max 2,958 (cap 8,000 never hit); no lost or duplicate notices | tokens.md §3, scoreboard |
| Waste (errors, resends, refused calls) | <= 2.4% of USD in any round | tokens.md §3 |
| Closing line after finish | removed (was 14.5k cached tokens, 1 API call per task) | finish-hook |

Targets from tokens.md section 1: fixed overhead <= 1,000 ✓ (946); console overhead per task <= 25% of plain ✗ on stepwise tasks (+55%, see lever 1), ✓ on others; no waste category above 5% ✓.

## 4. Optimisation levers, measured
1. **Milestone cadence** (the only open cost item). Progressive ticks cost about +$0.02-0.07 per stepwise task because the model re-verifies each step. Two softer wordings were A/B'd (tokens.md section 5): one kept ticks but saved nothing, the other saved 21% but stopped ticking progressively. Kept the current clause: live progress was the user's requirement. A proper test needs 8-10 runs per arm.
2. **Model choice.** Sonnet orchestrator + Haiku workers is the measured default. The CLI's USD overstates Haiku by 2.5-10x; only window deltas tell the truth, and they say Haiku is roughly at parity per task, not 4x cheaper nor dearer.
3. **Finish hook** (done): -1 API call per task.
4. Spawn only for large pieces; tick in the same message as work: each under $0.01 per task on Sonnet, not pursued.

## 5. Scoreboard (docs/evals/scoreboard.md, regenerated per round)
Worst three vs target after round 5: tiny-turn share 23% (target 5%; the finish hook removes most of it, re-measure next round), worker result used 90% (n=3), Sonnet USD per task $0.091 (target $0.10; todo-steps over). Everything else at target.

## 6. For the user
- Verify on a real project with docs/checklists/subagents.md (Step E). Then phase 5 (orchestrator playbook, governor) builds on this lifecycle.
- Decisions left open: keep progressive milestones at ~$0.05 extra per stepwise task (current) or trade them for a cheaper "tick when convenient" bar; `few` cap stays at 3 questions.
- Harness: `npm run eval:subagents` (scenarios, `--runs`, `--plain`, `--rescore`, `--tokens`, `--scoreboard`), `npm run eval:smoke`; variants in `evals/variants/`; raw runs git-ignored under `evals/.runs/`.
