# Self-test: Fable 5.1 as the orchestrator inside the console (2026-10-31)

The user asked me (this Claude Code session) to be the orchestrator myself and report what made me inefficient. I registered as an external agent ("fable", docs/external-agent.md), drove the console with the same HTTP calls the MCP makes, and built a real app: a reading-list web app in `C:\agent-console-selftest\reading-list` (index.html, styles.css, app.js, test.mjs, check.mjs, README.md, two screenshots). Four workers: `logic` (Sonnet), `markup` (Sonnet), `check` (Sonnet, browser verification + fixes, one follow-up), `readme` (Haiku). Result: the app works in headless Chrome (13 assertions, 25 unit checks, zero console errors, persistence, 360 px layout fixed after a follow-up). About 10 minutes of wall time, 427k worker tokens, $0.67 by the CLI's figure (Haiku's overstated).

## What went well (keep)
- **Persistent workers with follow-ups are the right model.** `logic` came back empty on its first turn (see 1 below); one `message` later it executed the plan with my three decisions. `check` found three layout problems it had not been asked to fix; one follow-up fixed all three and re-ran its own checks. That is how I work with Claude Code subagents.
- **Full briefs pay off.** Giving `logic` and `markup` a shared DOM contract let them run in parallel with zero integration bugs. The spawn description that asks for "goal, files, how to verify, what to report" is the right pressure.
- **Reports are usable.** Every worker reported ids, exports, test output and an "uncertain" list; I could decide the next step from the report alone without opening files.
- **Milestone replies and the finish guard tell me what to do** ("ok 2/4, open: ..."; "2 of your questions are still unanswered: end your turn and wait").

## What made me inefficient (fix, in order of cost)
1. **Plan mode silently neuters workers.** The global permission mode was `plan` (the UI label the user saw was "Default"). `logic` spent a whole turn writing a plan file into `~/.claude/plans/` and reported "I haven't built anything". The console should (a) never launch workers in plan mode (workers have no one to ask for approval; use the mode for user-created agents only, or map plan → manual for spawned workers), (b) show the real mode name in the UI, and (c) warn in the `spawn` reply when the mode cannot write. Cost: one wasted worker turn (~20k tokens) and my follow-up round trip.
2. **Milestones can only be ticked in order.** `logic` (milestone 2) finished before `markup` (milestone 1); `completed: n` counts from the first, so I could not record it. The README (4) finished before the browser check (3): same. Progress on the bar lagged reality twice in a four-step task. Either allow `done: [indexes]` alongside `completed: n`, or document that milestones must be sequential and let agents order them that way (parallel work makes that unnatural).
3. **Questions to the user block `finish` indefinitely.** My two design questions (look, ratings) went unanswered for the whole run; I built with defaults, every milestone is done, and `finish` is refused. A CLI agent in the same spot ends its turn and sits idle for hours with the report unwritten. Suggest: after all milestones are done and a question has been open for > N minutes, let `finish` succeed with the open questions listed under "decisions" as "decided myself: ... (you never answered)", or auto-skip questions on `finish` when every milestone is done.
4. **A worker's first result is the only thing I see about it.** While `check` ran for ~90 s I had no signal (no "started writing check.mjs", no tool count). The parent panel shows the worker's node state, but as an agent I only get the queue. A cheap `[console] <name> is still working (12 tool calls, 60 s)` every minute, or a `team` status tool, would let an orchestrator decide to wait vs. move on. (The user's phase-5 list already has the `team` tool.)
5. **No usage visible to the orchestrator.** Deciding Haiku vs Sonnet for the README was blind; the CLI's `costUsd` for Haiku ($0.24 for a README, more than the Sonnet browser-check worker) is also misleading. Expose per-worker tokens in the result footer (one line: `(readme: 82k tokens, 23k context)`) and fix Haiku's cost display.
6. **Two of my briefs carried stale facts.** I told `check` playwright was at `node_modules/playwright`; only `playwright-core` exists. The worker recovered, but a brief that names paths should be checked; an orchestrator cannot `ls` another folder through the console. Not a console problem per se, but a reminder that the orchestrator's working folder matters: set it at creation (the create route has no `cwd`; it needs a second call).
7. **Small API frictions (external agent only):** `permissionMode` values differ from the UI names (`bypassPermissions`, not `bypass`); the server restart during a merge changed the UI secret mid-session; `finish` still says "Reply with one short closing line" to an agent that has no turn.

## Numbers from this run
| worker | model | reports | context at end | tokens | CLI cost |
|---|---|---|---|---|---|
| logic | Sonnet | 2 (plan-mode miss + real) | 16.8k | 70k | $0.15 |
| markup | Sonnet | 1 | 14.1k | 48k | $0.08 |
| check | Sonnet | 2 (check + fixes) | 26.6k | 227k | $0.20 |
| readme | Haiku | 1 | 23.4k | 82k | $0.24 (overstated) |

`check` is the expensive one: 227k tokens for two turns because every playwright run and screenshot round trip re-reads its growing context. That is the right place to spend; the wasted plan-mode turn is not.

## What I would change first
1. Workers never run in plan mode (server), and the UI shows the true mode. (Removes the only wasted turn in this run.)
2. `milestones` accepts `done: [i, ...]` for out-of-order completion. (Makes the bar honest under parallel work.)
3. `finish` with all milestones done and stale questions: succeed and record "decided myself". (Prevents the idle-forever end state.)
4. Worker heartbeat line in the parent's queue, and per-worker tokens in the result footer.
