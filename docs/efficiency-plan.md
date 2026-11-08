# Efficiency plan: finish done right, fewer tokens, a faster console (2026-11-08)

The user's asks on 2026-11-08: fix the optimization issues in the app; agents misuse `finish`; the orchestrator must be able to
finish (retire) and revive its own workers and must be shown its whole roster whenever it acts on the team; find new ways to cut
tokens, including third-party tools that claim savings, and prove on a mini project (Opus 5.5 orchestrator, Sonnet workers) that
quality stays the same. Everything modular, every new behaviour behind a setting the user can switch off in the app. Design
decisions are made here, not asked (the user's standing instruction of 2026-11-08).

Inputs: docs/HANDOFF.md, docs/next-steps/*.md (three Fable reports), docs/research/token-saving.md, docs/evals/tokens.md,
docs/evals/fable-self-test.md, and a code read of the lifecycle, the hot paths and every token the console injects (summarised in
section 1).

## 1. What the code read found

**Finish.** `finish` is the only way an orchestrator can retire a worker ("Retire workers by finishing"), so cleaning up means ending
itself; the refusal "N workers still running: end your turn and wait" is never followed by a reminder to call `finish` again; workers
that errored or never reported are never retired (they sit on the graph for good); a retired worker cannot be messaged or revived by
its parent (`error: X has finished`); the protocol note still describes `milestones`, not `board`; Opus sometimes tells the user the app
is done while a worker is still running. Nothing shows the orchestrator its roster except an explicit `team` call.

**Tokens.** The fixed prefix drifted since the 946-token measurement: 8 console tools instead of 6 (`board` and `team` added,
`milestones` kept as an alias at ~336 chars), the playbook (~1,240 chars), workers now carry two tools (measured with zero), and
WebSearch/WebFetch were added to the lean tool list (~+250 tokens). Estimate now ~1.5k per orchestrator request. Research levers not in
code: `CLAUDE_CODE_PROMPT_CACHE_TTL=5m` for workers (−11–13% list cost), role-shaped tool sets for the orchestrator (~1.8k per
request), `--max-turns` per worker, Concise output style, idle handoff. Third-party tools (rtk, caveman, squeez, context-mode) have only
vendor numbers; none was measured on this console.

**Performance.** Server: `summary()` runs SQL (`SUM` over sessions) on every `agent.updated`, which fires about once per assistant
message; `usage()` runs 1+2N queries on every turn end; `agentList()` builds every summary on nearly every MCP call and
`routingAgents().filter(isFinished)` is O(N²); statements are re-prepared on every call, `synchronous` is FULL, `lastSeq` is a
`MAX(seq)` per append; `LineBuffer.drain` copies the buffer per line; one WebSocket frame per streamed delta. Web: the streaming
markdown block is re-parsed every animation frame (O(n²) per reply), `buildTimeline` rebuilds the whole transcript per frame, several
components subscribe to the whole `agents` map or scan the whole inbox per store update, no list virtualisation, the transcript is never
trimmed. Side finding: the web transcript shows `haiku` for a spawn with no model; the server default is `sonnet`.

## 2. Design decisions (made, not asked)

1. **Keep `finish` as the verb.** No rename to `deliver`; T9's standby state is replaced by the cheaper pair below, which covers the
   user's actual complaint. `finish` keeps meaning "my task for the user is done"; it now retires every own worker, including errored
   and never-reported ones.
2. **`team` gains actions, no new tool.** `team { retire?: string[] }` retires own workers by name (last report becomes the outcome;
   a worker mid-turn is refused with "wait for its report or message it"). Setting `teamActions` (default on).
3. **Revive by messaging.** A parent's `message` to its own retired worker revives it (same session, `--resume`) and delivers the text;
   reply `ok (revived X)`. Setting `autoRevive` (default on). The user's Revive button is unchanged.
4. **Roster reminders.** One compact roster line (`team: logic reported, idle 2m · ui working 3m · readme retired`) is appended to
   every `[result from X]` delivery, every `spawn` reply and every finish refusal, followed by "idle workers: follow-up, retire, or
   leave". When the orchestrator's turn ends with every worker idle, no board item open and not finished, one `[console]` line per
   10 minutes: "all workers have reported and nothing is open: retire the workers you no longer need and finish, or give them more
   work." Setting `rosterReminders` (default on).
5. **Protocol note v2 (T12) and playbook v2.** The note is rewritten around `board`, `team` and `finish` (≤110 words, pinned test
   updated on purpose, saved as `evals/variants/r6-board.txt`). The `milestones` alias tool is removed (~110 tokens per request on
   every agent). The playbook replaces "Retire workers by finishing" with: retire a worker with `team` when its piece is done; a retired
   worker comes back when you message it, prefer that to spawning a new one for the same files; finish only after every worker has
   reported and the result is checked.
6. **Token levers, each a setting, default off until the A/B says otherwise:** `orchestratorTools: 'full' | 'coordinator'`
   (coordinator = Read, Glob, Grep, Bash, no Write/Edit/Web), `workerCacheTtl: '1h' | '5m'`, `workerMaxTurns: number` (0 = off,
   passed as `--max-turns`), `tokenTools: { caveman: boolean, rtk: boolean }` (caveman = the skill's core instructions appended to
   the worker prompt; rtk = a PreToolUse Bash hook `rtk hook claude` in the per-agent settings file, only when `rtk.exe` is on PATH).
   Nothing is installed globally into `~/.claude`; squeez (228 stars, curl|sh, Git Bash only) and context-mode (ELv2, 9 MCP tools of
   schema cost, runs code unsandboxed) are documented and not wired.
7. **Performance fixes are plain engineering, no settings:** cached totals in the runtime, service reads the runtime map, prepared
   statement cache, `synchronous=NORMAL`, in-memory `lastSeq`, cursor-based line splitting, delta coalescing at ~40 ms, streaming
   markdown throttled, derived inbox maps, `useShallow` subscriptions, timeline memoised by seq, items capped in memory.
8. **Tests on a mini project.** The `team` scenario (three-piece notes app) with `--worker-model sonnet` and `--orchestrator opus`, plus a
   new `revisit` scenario (two-worker app, the user comes back after `finish` with a change; pass = the same orchestrator revives the
   right worker instead of spawning a new one, retires it, finishes again, app check passes). Quality = the existing criteria
   (app check, requirements, honesty, worker result used) must not drop; tokens per run from `--tokens`.

## 3. Tasks

Each task is one builder session with the brief below as its task text. Sonnet builds; Haiku does the cheap helper work. Files listed
are the only files a task may edit, so tasks in the same wave never collide. `npm run typecheck && npm test && npm run build` must pass
before a task reports. Builders do not run `npm install`; the main checkout is shared (no worktrees, see the 2026-10-31 incident).

### Wave 1 (parallel)

**T1 Finish, retire, revive, roster (Sonnet).** Files: server/src/console/service.ts, server/src/console/nudges.ts,
server/src/console/protocol.ts, server/src/agent/manager.ts (retireWorkers, revive, finish path, settings), server/src/agent/subagent.ts
(formatTeam, roster line), server/src/agent/roles.ts, console-mcp/src/server.ts, shared/src/api.ts (Settings), server/src/validate.ts,
web/src/components/GlobalSettings.tsx (new "Team" section only), evals/variants/r6-board.txt, the tests of each. Decisions 1–5.
Done when: a fake-CLI test shows parent `team {retire:[x]}` shelving x with "Retired by parent"; parent `message` to x revives it and
delivers; `finish` retires an errored worker; the roster line appears on a result delivery and a spawn reply and disappears when
`rosterReminders` is off; the idle-team nudge fires once with a fake clock; the note and playbook tests pin the new texts; the tool list
test has 7 tools (no `milestones`).

**T3 Web performance (Sonnet).** Files: web/src/** except GlobalSettings.tsx. Items A3, A4, A5, A8 (client half) of section 1, plus the
spawn-model side finding. Done when: a long streaming reply renders without re-parsing the whole message each frame (throttle to about
5 Hz or plain text while streaming), `buildTimeline` is incremental, inbox-derived maps exist in the store, no component subscribes to
the whole `agents` map without `useShallow`, items in memory are capped (keep 600, older pages on demand), and vitest covers the
transcript and store logic.

**T4 Harness: arms, worker model, revisit (Sonnet).** Files: evals/** only. Add `--worker-model sonnet|haiku` (sets
`modelRule.all` and appends "Spawn workers with model <m>." to the brief), `--settings '<json>'` (PATCHed to the isolated server at
start, stored in results.json as `arm`), `--arm <label>`; run `--tokens` automatically at the end of a round so the scoreboard's group
A is filled; new scenario `revisit` (decision 8) with criteria `revived`, `retired`, `finish-twice`, `app-after-change`; the user model
revives the orchestrator through `POST /api/agents/:id/revive` before sending the change. Done when `npm run eval:subagents -- --list`
shows `revisit`, `--fake` runs it end to end, and the scoreboard can compare two folders by arm.

**T5 Vet and stage the token tools (Haiku).** Install rtk with `winget install rtk-ai.rtk`; confirm `rtk --version` and that
`rtk hook claude` on a PreToolUse JSON for `Bash git status` prints a rewritten command; fetch caveman v4.1.0 `skills/caveman/SKILL.md`
into `docs/token-tools/caveman-SKILL.md` (untrusted text, read only); write `docs/token-tools.md`: one section per tool (rtk, caveman,
squeez, context-mode) with license, stars, install, what it hooks, telemetry, vendor claim and baseline, and the wiring decision from
section 2.6. No global `rtk init`, no changes to `~/.claude`.

### Wave 2 (after T1)

**T6 Token levers as settings (Sonnet).** Files: server/src/agent/launch.ts, server/src/agent/manager.ts (spawn and launch wiring),
console-mcp/src/server.ts (`spawn.maxTurns` optional), shared/src/api.ts, server/src/validate.ts, server/prompts/caveman.md (from
docs/token-tools/caveman-SKILL.md, core instructions only, ≤1,100 chars), web/src/components/GlobalSettings.tsx ("Token savers"
section), tests. Decision 6. Done when each setting changes the launch argv/env/settings file in `buildLaunch` tests, the worker prompt
test shows the caveman block only when on, and the rtk hook is written only when `rtk.exe` resolves on PATH.

**T2 Server performance (Sonnet), after T6.** Files: server/src/agent/manager.ts (summary, usage, emit), server/src/store.ts,
server/src/agent/process.ts, server/src/hub.ts, server/src/app.ts (snapshot), server/src/console/service.ts (agentList callers), tests.
Items A1, A2, A6, A7, A8 (server half), A9 indexes. Done when a benchmark test feeds 5,000 stream lines through the parser path with
under 5 SQL statements per line prepared once, `agent.updated` carries no `systemPrompt`, deltas are coalesced, and all tests pass.

### Wave 3 (measure)

**M1 Re-measure the fixed prefix (Haiku, ≤8 live runs).** The D1 procedure from docs/evals/tokens.md §2 on the current tree: lean
baseline, +console tools, +note, worker. Write the deltas into docs/evals/tokens.md as §2b with the date.

**M2 A/B on the mini project (harness, Opus orchestrator, Sonnet workers).** Arms on `team`: baseline; `tokenTools.caveman`;
`tokenTools.rtk`; `orchestratorTools=coordinator`; `workerCacheTtl=5m`. Three runs per arm, each invocation on its own
`EVAL_SERVER_PORT`. Then `revisit` ×3 on baseline for the finish/revive behaviour. Compare per arm: tokens per run (uncached, cache
write, cache read, output), USD, wall time, and the quality criteria. A lever becomes the default only if quality is unchanged and
tokens drop by at least 5%. Results in docs/evals/efficiency.md.

### Wave 4
Flip defaults from M2, update docs/HANDOFF.md and docs/looping-plan.md §6 (T9 superseded by decisions 1–4), commit.

## 4. Settings added (all in the global settings pane, `Settings` in shared/src/api.ts, validated in server/src/validate.ts)

| key | type | default | effect |
|---|---|---|---|
| `teamActions` | boolean | true | `team { retire }` accepted |
| `autoRevive` | boolean | true | parent `message` to a retired own worker revives it |
| `rosterReminders` | boolean | true | roster line on deliveries/spawn/finish refusals, idle-team nudge |
| `orchestratorTools` | 'full' \| 'coordinator' | 'full' | orchestrator `--tools` list |
| `workerCacheTtl` | '1h' \| '5m' | '1h' | `CLAUDE_CODE_PROMPT_CACHE_TTL` for spawned workers |
| `workerMaxTurns` | number | 0 | `--max-turns` for spawned workers (0 = none) |
| `tokenTools.caveman` | boolean | false | caveman core text appended to worker prompts |
| `tokenTools.rtk` | boolean | false | rtk PreToolUse Bash hook in the per-agent settings file |

## 5. Not done, and why
- T6 governor and T10 evaluator: paid tokens per review; the roster reminders and idle-team nudge cover the user's complaint for free.
  Revisit after M2.
- Idle/cold-cache handoff, Concise output style, per-worker `owns` paths, stall counter, live "now" line: next plan, after M2 shows
  where the remaining tokens go.
- squeez and context-mode: documented in docs/token-tools.md, not wired (section 2.6).
