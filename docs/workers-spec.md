# Persistent workers that work like Claude Code's subagents (2026-10-31, phase 5 part 1)

The user, after using spawned workers: "they seem like they get spawned, do random stuff, then die"; the agents Claude Code itself spawns "do long tests and stay working, then report back". Decisions (user, 2026-10-31): workers are **persistent** (first option), as close as possible to Claude Code's subagents; **WebSearch + WebFetch on for all agents**. Replaces the one-shot parts of docs/subagents-spec.md; everything else there stands.

## What makes Claude Code's subagents deep, and the console's equivalent
| Claude Code | Console (this spec) |
|---|---|
| The parent writes a full brief: goal, files, rules, how to verify, what done looks like, what to report | `spawn.task` is described as exactly that brief (schema description + protocol note sentence); the evals flag thin briefs |
| The subagent has the full tool set and runs until the task is done, testing as it goes | Worker note says: work until fully done, test it yourself, fix what fails, then report; tools = the six + WebSearch + WebFetch; model Sonnet 5.5, effort medium by default (Haiku selectable) |
| It returns one structured report | Its end-of-turn reply is delivered to the parent as `[result from <name>]` (unchanged) and becomes its latest report |
| The parent can continue it with a follow-up (SendMessage) and it keeps its context | The worker **stays alive after reporting**: idle on the graph under its parent, context kept; the parent's `message` to it is a follow-up; each turn end delivers a new `[result from <name>]` |
| It ends when the parent is done with it | The worker is **retired** when the parent calls `finish` (all its idle workers are shelved with their last report as the completion report; a worker still mid-turn blocks the parent's `finish` as today), when the user removes it, or when the parent calls `spawn` again with the same name and `replace: true`? No: keep it simple, no replace |

## Contract
- `shared`: `AgentSummary.reported: boolean` (a worker that has delivered at least one result and is idle), `AgentSummary.reports: number` (results delivered so far). `SpawnModel` default `'sonnet'`.
- `console-mcp` `spawn { name, task, model? }`: `task` description: "The full brief: goal, folder and files, rules, how to verify, what done looks like, what to report back. The worker keeps working until it is done, then its report arrives as a message; send it follow-ups with `message`." Keep the tool JSON short (check the length tests).
- Worker system note (server/src/agent/subagent.ts), <= 60 words: "You are a worker for <parent>. Do the task below completely: build it, test it yourself, fix what fails. Then reply with a report: what you did, how you verified it, what is left or uncertain. That reply goes to <parent>, who may send follow-ups; treat each as more work on the same task."
- Server: a worker's turn end delivers `[result from <name>]\n<text>` to the parent (as now) and sets `reported`/`reports`; it does NOT finish the worker. A parent's `message` to its worker is delivered as a plain user message (routing already allows parent→child under every policy). Parent `finish`: refused while a worker is mid-turn (existing wording); otherwise retires each idle worker: stop its process, shelve it, completion report = { outcome: its last report (trimmed), workedWith: [parent], source: 'agent' }, journal "retired by <parent>". Revive of a retired worker = resume as today.
- Tools for every agent (lean and ultra-lean lists in server/src/agent/launch.ts): `Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch`. Re-measure D1 (expect ~+250 cached tokens/request).
- Protocol note: unchanged except the spawn sentence becomes: "`spawn` starts a worker on a full brief (goal, files, how to verify, what to report): end your turn; its report arrives as "[result from <name>]"; send follow-ups with `message`." Keep <= 110 words total (trim elsewhere only if needed; measured sentences must stay).
- Web: a reported worker shows status "reported" (idle tone) with a small "n reports" meta on its node tooltip and panel header; the parent's `[result from]` cards unchanged; retired workers go to the shelf like finished agents, the shelf card meta says "retired by <parent>". Timeline kind for a worker report: existing `message_sent`; for retire: `finished`.

## Evals (evals/subagents)
- Keep every existing spawn criterion; `results` now means "each worker delivered at least one result and ended retired or idle-reported, none mid-turn at the parent's finish".
- New scenario `followup` (todo app): the parent must send one follow-up to a worker ("also add a clear-all button") and the final app has it; score: a `message` from parent to a reported worker, a second `[result from]`, the feature present.
- Worker depth metrics (metrics.ts group F): tool calls per worker, verification steps (Bash/node/jsdom/browser checks) per worker, brief length (chars of `task`), follow-ups per worker. Targets: brief >= 300 chars; >= 1 verification step per worker on app tasks.
- Re-run tip, palette, pomodoro, followup x 3 on Sonnet orchestrator + Sonnet workers and x 2 with Haiku workers; report depth and cost vs round 5.
