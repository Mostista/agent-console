# Token knobs inventory (cycle 5, read-only analysis, 2026-11-11)

All character counts were computed by importing the TypeScript sources with tsx (no server, no CLI). "Default" means the product
default from `server/src/agent/manager.ts` `getSettings()` (lines 414-464).

## 1. Worker and orchestrator launch

All argv is built by `buildLaunch` in `server/src/agent/launch.ts:180-240`; the manager feeds it at `server/src/agent/manager.ts:1826-1850`
(`ensureProcess`), with levers from `leversOf` (`manager.ts:1641-1656`), the prompt from `fullPrompt` (`manager.ts:1670-1693`), the MCP file
from `writeMcpConfig` (`manager.ts:1700-1731`) and the settings file from `buildAgentSettings` (`launch.ts:302-314`).

### Common to both (launch.ts:182-204)

| flag | value | where | note |
|---|---|---|---|
| `-p --input-format stream-json --output-format stream-json --verbose --replay-user-messages` | fixed | launch.ts:184-188 | streaming I/O |
| `--include-partial-messages` | on | launch.ts:190 | `globals.partialMessages ?? true`; no token effect |
| `--strict-mcp-config --mcp-config <data/agents/<id>/mcp.json>` | fixed | launch.ts:191-192 | only the console server |
| `--model <id>` | per agent | launch.ts:193 | |
| `--effort <level>` | always passed | launch.ts:195-199 | `config.effort ?? orchEffort ?? workerEffort ?? 'medium'` |
| `--fallback-model` | only if set and != model | launch.ts:200 | null for workers (manager.ts:929) |
| `--permission-mode` | global, default `bypassPermissions` | launch.ts:201, manager.ts:424 | a worker in `plan` runs `manual` (launch.ts:176-178) |
| `--permission-prompt-tool mcp__console__approve` | only when not bypass | launch.ts:202, manager.ts:1839 | also lists the `approve` tool (+239 chars) |
| `--allowedTools mcp__console` | always (with MCP) | launch.ts:203, manager.ts:1840 | |
| `--session-id` / `--resume` | per session | launch.ts:204 | |
| `--tools <list> --exclude-dynamic-system-prompt-sections` | in mode lean/ultra | launch.ts:207-210 | list depends on role (below) |
| `--settings <data/agents/<id>/settings.json>` | when the settings object is non-empty | launch.ts:214 | read-guard hook always in lean (launch.ts:305) |
| `--append-system-prompt <role prompt>` | mode lean/off | launch.ts:221-223 | the Claude Code default system prompt stays in full |
| `--system-prompt <ULTRA + role> --setting-sources ""` | mode ultra only | launch.ts:216-220 | ULTRA_SYSTEM_PROMPT is 400 chars (launch.ts:58-62); never used by default |

Env (launch.ts:225-237): inherited env minus every `CLAUDE*`/`ANTHROPIC*` (launch.ts:68, 162-169); in lean `LEAN_ENV`
(launch.ts:70-75: `ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`,
`CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1`) plus `FILTER_LOG_DIR`; always `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000` (launch.ts:65, 230).
MCP server env (manager.ts:1716-1724): `AGENT_ID`, `CONSOLE_URL`, `AGENT_TOKEN`, plus `CONSOLE_APPROVE=1` (non-bypass), `CONSOLE_SUBAGENT=1`
(worker), `CONSOLE_KINDS` (orchestrator, when reviewWorkers/testWriter are on).

### WORKER (spawned via `spawn`; config built in `spawnSubagent`, manager.ts:908-955)

```
claude.exe -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --include-partial-messages
  --strict-mcp-config --mcp-config data/agents/<id>/mcp.json --model claude-sonnet-5-5 --effort medium
  --permission-mode bypassPermissions --allowedTools mcp__console --session-id <uuid>
  --tools Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch --exclude-dynamic-system-prompt-sections
  --settings data/agents/<id>/settings.json --append-system-prompt "<subagentPrompt, 454 chars>"
env: LEAN_ENV + FILTER_LOG_DIR + CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000 + CLAUDE_CODE_PROMPT_CACHE_TTL=5m
     (+ CONSOLE_OWNS / CONSOLE_OWNS_MODE=block / CONSOLE_WORKDIR when the spawn had `owns`)
```

| item | value | where |
|---|---|---|
| model | `claude-sonnet-5-5` default; `haiku` -> `claude-haiku-5-5` | shared/src/graph.ts:134-139 (DEFAULT_SPAWN_MODEL), manager.ts:915-927 |
| effort | Haiku: hard-coded `low`; Sonnet: `null` -> workerEffort lever (default `'default'`) -> `medium` | manager.ts:928, launch.ts:196-198, manager.ts:456 |
| mode | hard-coded `'lean'` | manager.ts:931 |
| tools | `LEAN_TOOLS` (8 built-ins incl. WebSearch, WebFetch); `REVIEW_TOOLS` = Read,Glob,Grep,Bash for kind review | launch.ts:38, 47, 208; manager.ts:1653 |
| `--max-turns` | only when `spawn.maxTurns` or setting workerMaxTurns (default 0 = none) | launch.ts:213, manager.ts:1652 |
| cache TTL env | `CLAUDE_CODE_PROMPT_CACHE_TTL=5m` (workerCacheTtl default `'5m'`) | launch.ts:236, manager.ts:432 |
| settings.json | read-guard PreToolUse(Read); owns-guard PreToolUse(Write/Edit) when `owns` and ownership != off; rtk if on; NO finish-stop hook; no advisor | launch.ts:305-312, manager.ts:1807-1817 |
| MCP tools | `request` + worker `board` (652 chars JSON) | console-mcp/src/server.ts:159 |
| system prompt | default Claude Code prompt (lean keeps it) + `--append-system-prompt subagentPrompt(...)` | manager.ts:1671-1675 |
| handoff threshold | 100,000 (fixed) | manager.ts:104, 932 |
| cwd | parent's cwd | manager.ts:938 |

### ORCHESTRATOR (top-level agent with role `orchestrator`; created via `createAgent`, manager.ts:~720-740)

```
claude.exe -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --include-partial-messages
  --strict-mcp-config --mcp-config data/agents/<id>/mcp.json --model claude-sonnet-5-5 --effort low
  --permission-mode bypassPermissions --allowedTools mcp__console --session-id <uuid>
  --tools Read,Glob,Grep,Bash --exclude-dynamic-system-prompt-sections
  --settings data/agents/<id>/settings.json --append-system-prompt "<playbook + protocol note, 2464 chars>"
env: LEAN_ENV + FILTER_LOG_DIR + CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000   (no cache-TTL var: CLI default 1h)
```

| item | value | where |
|---|---|---|
| model | setting orchestratorModel, default `claude-sonnet-5-5` (an explicit `req.model` wins) | manager.ts:729, 451 |
| effort | `null` -> orchestratorEffort lever, default **`'low'`** | manager.ts:730, 437; launch.ts:195 |
| mode | `req.mode ?? 'lean'` | manager.ts:733 |
| tools | orchestratorTools default `'coordinator'` -> `COORDINATOR_TOOLS` Read,Glob,Grep,Bash; `'full'` -> LEAN_TOOLS; `'solo'` -> LEAN_TOOLS + `--disallowedTools mcp__console__spawn,mcp__console__team` + SOLO_PROMPT_LINE | launch.ts:44, 50-52, 208, 212; manager.ts:431, 1687-1689 |
| cache TTL env | none (orchestratorCacheTtl default `'1h'`) | launch.ts:237, manager.ts:436 |
| settings.json | read-guard hook + finish-stop PostToolUse hook on `mcp__console__finish` (unless CONSOLE_FINISH_CLOSING_LINE=1 / plainAgents) + rtk if on + `advisorModel` if orchestratorAdvisor=opus and model not Opus | launch.ts:305-312, manager.ts:1813-1815, runtime.ts:89 |
| MCP tools | board, request, message, spawn, team, handoff_note, finish (2,789 chars JSON) | console-mcp/src/server.ts:69-129, 158-160 |
| system prompt | default Claude Code prompt + `composePrompt(orchestratorPlaybook(opts), boss)` | manager.ts:1677-1692 |
| max turns | never (lever applies to workers only) | launch.ts:213 |

### Differences worker vs orchestrator

1. Model: worker default Sonnet via `DEFAULT_SPAWN_MODEL` (no setting); orchestrator via setting `orchestratorModel` (Sonnet).
2. Effort: worker `medium` (Haiku `low`); orchestrator `low`.
3. `--tools`: worker 8 tools incl. Write/Edit/WebSearch/WebFetch; orchestrator 4 (Read,Glob,Grep,Bash).
4. Cache: worker `CLAUDE_CODE_PROMPT_CACHE_TTL=5m`; orchestrator none (1h).
5. `--max-turns`: possible for workers only.
6. Appended prompt: worker `subagentPrompt` 454 chars; orchestrator playbook + protocol note 2,464 chars.
7. MCP tool list: worker 2 tools (652 chars); orchestrator 7 tools (2,789 chars; 2,968 with both kinds on).
8. Settings hooks: worker gets owns-guard (when owns), no finish-stop; orchestrator gets finish-stop and may get `advisorModel`.
9. Permission mode: worker in global `plan` runs `manual`.
10. Mode: worker hard-coded lean; orchestrator `req.mode ?? 'lean'` (user/harness can pick ultra/off).

Note: `shared/src/api.ts` (Settings doc comment, line ~160) and `launch.ts:118` still say orchestratorEffort defaults to `'default'`;
`getSettings` returns `'low'` (manager.ts:437). The comment is stale.

## 2. Worker prompt

`subagentPrompt(own, parentName, terseStyle, typedReport, kind, reviewerRuns, doneEvidence)` at `server/src/agent/subagent.ts:65-80`, called
from `manager.ts:1675` with `own = config.systemPrompt` (always `''` for spawned workers, manager.ts:934), `terse = cavemanPrompt` when
`tokenTools.caveman`, `typedReport = briefSchema` (default on), `kind` from spawn, `reviewerRuns` (default on), `doneEvidence` (default off).
The worker NEVER gets the protocol note or ROLE_PROMPTS.worker. The brief arrives as the first user message (manager.ts:950).

Build worker, default (briefSchema on) = **454 chars** (with parent name "lead"):

> You are a worker for lead. Do the task below completely: build it, test it yourself, fix what fails. Then end with a report under exactly these headings: Done; Verified (each command, then its result); Files (paths you wrote); Open (what is left); For siblings (what other workers must know, or none). That reply goes to lead, who may send follow-ups; treat each as more work on the same task. Ask your parent with `request` only when you cannot proceed.

Parts:

| part | chars | condition | where |
|---|---|---|---|
| `You are a worker for ${boss}. Do the task below completely: build it, test it yourself, fix what fails. ` | ~100 | kind build | subagent.ts:72 |
| `TYPED_REPORT_ASK` (quoted inside the text above) | 201 | briefSchema on (default) | subagent.ts:53-54 |
| `'Then reply with a report: what you did, how you verified it, what is left or uncertain. '` | 88 | briefSchema off | subagent.ts:73 |
| `EVIDENCE_ASK`: "Also add an "Evidence:" block with one line per Done-when bullet: the bullet or its number, then what you ran or looked at and what you saw. " | 141 | briefSchema AND doneEvidence (default off) | subagent.ts:57-58 |
| `That reply goes to ${boss}, who may send follow-ups; treat each as more work on the same task. ` | ~95 | kind build | subagent.ts:74 |
| `Ask your parent with \`request\` only when you cannot proceed.` | 60 | every kind | subagent.ts:75 |
| caveman text (`server/prompts/caveman.md`) | 791 bytes | tokenTools.caveman (default off) | subagent.ts:78-79, config.ts:23 |

Totals: build briefSchema off 341; on 454; on + doneEvidence 595.

Reviewer note (kind review, setting reviewWorkers; `reviewerNote`, subagent.ts:115-121): 547 chars, 701 with reviewerRuns (default on):

> You are a reviewer for lead. You cannot edit files. Check the work in the files below against each "Done when" bullet (or the task). PASS is allowed only after you ran something: the Check command, the app's tests, or a headless check of index.html. [REVIEWER_RUNS_ASK, 154 chars: Run `node console-check.mjs index.html` (a headless page check; it prints JSON) and the Check command from the brief, and quote their output in Verified. ] Reply with PASS or FIX on the first line, then a Verified line that starts with what you ran ("I did not run it" means FIX with a finding), then at most five findings, each naming the requirement, file:line and what you saw. Skip style. Ask your parent with `request` only when you cannot proceed.

Test-writer note (kind tests, setting testWriter; `testWriterNote`, subagent.ts:130-134): 436 chars:

> You are a test writer for lead. Write tests/acceptance.mjs (or the file the brief names) that checks each "Done when" bullet from the user's point of view, using node and, if one is already in the work folder, jsdom or a headless browser. Read only the files named in Given or the brief, never the builders' files. End your report with a line "Check: <command>" that runs it. Ask your parent with `request` only when you cannot proceed.

First user message of a worker = the brief: `spawn.task`, or `renderBrief(fields, task)` (subagent.ts:287-296: `Goal:/Owns:/Given:/Done when:/Check:/Notes:`)
whenever any structured field is given (service.ts:745-746); clipped to MAX_TASK 20,000 (service.ts:261, 788); plus
`\n\nRepo outline (the files already in your work folder):\n<outline>` when repoDigest = outline (outline.ts:49-52). Field caps:
goal 600, given 3000, check 400, owns 30 x 200, done 1-8 x 300 (subagent.ts:491-516).

## 3. Orchestrator prompt

`fullPrompt` (manager.ts:1677-1692): `effectiveRolePrompt(config, opts)` (roles.ts:105-109) -> `orchestratorPlaybook(opts)` (roles.ts:88-99)
-> `composePrompt(role, bossName)` (protocol.ts:44-47) appends `PROTOCOL_NOTE` (or the file in CONSOLE_PROTOCOL_VARIANT_FILE,
protocol.ts:23-41) and ` You report to X.` when the orchestrator has a boss. A user-typed system prompt replaces the playbook (but the
protocol note is still appended).

Default total = **2,464 chars** (playbook 1,591 + TEXT_FIRST_RULE 97 + OWNERSHIP_RULE 120 = 1,808, + "\n\n" + PROTOCOL_NOTE 654).
With every optional line on: 3,191.

### ORCHESTRATOR_PLAYBOOK (roles.ts:50-64), 1,591 chars, always on (TEAM_SIZE_RULE 163 chars inlined, roles.ts:9-10)

> You lead a team of workers: you plan and coordinate, they build. **(a)** Size the team yourself from the task: one worker per independent piece (an app with several files or pages is several pieces); work alone only on a one-file task. **(a)** One builder per disjoint file set, at most three for an app under ten files, at most one reviewer; never two workers on one file; sequential work gets one writer. **(a)** If the user asks for a team, spawn at least two workers before you write any file yourself. **(a)** Finish only after every worker has reported and you have checked the deliverable the way the user will use it (open the app, run the tests) and fixed what fails. **(c)(d)** Spawn directly and tell the user what you did; team changes under three workers need no permission. **(a)** Decide every default yourself (names, layout, library choices, formats) and record each one in the decisions of `finish`. Ask the user with `request` only when the answer is irreversible, expensive, or changes the goal; never keep more than two questions open at a time. While a question is open, keep working on everything that does not depend on it. When a worker is silent, check `team` and send it a follow-up before replacing it. **(d)** A refused or failed message is never a reason to stop: carry on and retry later. Answer a worker's "[request from <name>]" with `message`. Retire a worker with `team` when its piece is done and you have no more work for it; a retired worker comes back when you message it, so prefer that to spawning a new one for the same files. Report progress to the user in one short message per step, not per worker result.

(Bold tags are mine, not in the text.)

### Optional playbook lines (roles.ts)

| const | chars | setting (default) | tag | text |
|---|---|---|---|---|
| TEXT_FIRST_RULE (roles.ts:12) | 97 | textFirstChecks (ON) | (c) | " Check the app with text or DOM assertions first; take at most one screenshot, and keep it small." |
| TEAM_SHAPES_RULE (14) | 55 | teamShapes (off) | (a) | " Call `team { shapes: true }` to see three team shapes." |
| OWNERSHIP_RULE (17) | 120 | ownership != off (ON, 'block') | (a)(b) | " Own the shared files yourself: write the skeleton and shared interface first, then spawn builders with disjoint `owns`." |
| TESTS_RULE (23) | 125 | testWriter (off) | (a) | " Before the builders, spawn one `kind: "tests"` worker that writes the acceptance script; its Check command becomes the gate." |
| REVIEW_RULE (20) | 137 | reviewWorkers (off) | (a)(c) | " After the builders report, spawn one `kind: "review"` worker (read-only; it answers PASS or FIX) and fix its findings before you finish." |
| ADVISOR_RULE (27) | 104 | orchestratorAdvisor=opus AND advisorPrompt (off) | | " Before your plan and again before `finish`, ask your advisor once for the biggest risk you are missing." |
| SCALING_RULE (33-37) | 306 | scalingRules (off) | (a)(c) | " Scaling: do the task yourself when it touches fewer than three disjoint files or its steps depend on each other. Use one worker when a second pair of hands would read, not write. Use two or three workers only for disjoint file sets with independent checks. Never spawn to review what you can run yourself." |
| SOLO_PROMPT_LINE (launch.ts:52) | 54 (+2) | orchestratorTools=solo | | "You have no workers on this run: do the task yourself." |

### PROTOCOL_NOTE (protocol.ts:13-20), 654 chars, always on for every top-level agent

> Console tools: `board` holds your work items: add them as you find work, mark each `doing`/`done` as you go (never one update at the end), `blocked` with a one-line why. To ask the user, call `request` (kind question, one decision), never plain chat; options only for real choices. Ask rather than invent a missing name, colour or content; at most three questions, then decide. It never blocks: apply the reply as "[console]". **(a)(d)** `spawn` starts a worker: end your turn; its report arrives as "[result from <name>]". `team` shows your workers and retires them. **(d)** Call `finish` when the request is fully done, every worker has reported, and no question is open.

Note: "mark each doing/done as you go (never one update at the end)" asks for several `board` calls per run (each an extra API call).

### shapes.ts (only returned by `team { shapes: true }` when teamShapes is on; not in the system prompt)

TEAM_SHAPES 1,600 chars (shapes.ts:14): header + SHAPE_A 483 (shapes.ts:5), SHAPE_B 540 (8), SHAPE_C 501 (11). Text quoted in the source;
each shape has (a) spawn rules and (b) brief contents ("goal, files, the done bullets, and the check to run"; "goal, given interface,
done bullets and a check"; "one question and an output format").

### discipline.ts (texts sent as tool replies / bounces, not in the prompt)

- `workerCapRefusal` (discipline.ts:10-13): "error: worker cap reached (N): finish or retire a worker first; this call started nobody" (~90 chars), setting workerCap.
- `startCheckNote` (42-47): "[console] vacuous check for X: it passes before any work was done (<cmd>); give the worker a check that fails now and passes when done" / "[console] broken check for X: <line <=160>", setting redFirstCheck, appended to the spawn reply.
- `evidenceBounce` (50-53): ~240 chars + bullets, to the worker, setting doneEvidence.

### Brief guidance (b)

There is no playbook sentence about how to write a brief. Brief guidance lives only in the `spawn` tool schema: `task` description
(220 chars, console-mcp/src/server.ts:94-95): "The full brief: goal, folder and files, rules, how to verify, what done looks like, what to report
back. The worker keeps working until it is done, then its report arrives as a message; send it follow-ups with `message`." (also (d)),
and field hints `owns: 'files it writes'`, `given: 'decided facts'`, `done: '2-6 bullets'`, `check: 'shell command'` (server.ts:100-104).
The words "full brief" in both the tool description and the task description push long briefs; briefLimit (default 0) is the only counter.

## 4. Console MCP tool lists (console-mcp/src/server.ts)

`listedTools` (server.ts:158-161): worker (`CONSOLE_SUBAGENT=1`) gets `[WORKER_REQUEST_TOOL, WORKER_BOARD_TOOL]`; any top-level agent gets
all of `TOOLS` with `spawn` reshaped by `spawnTool(kinds)` (server.ts:41-47; the `kind` property is removed unless reviewWorkers/testWriter
are on). `approve` (server.ts:145-149, 239 chars) is added for both when permissionMode != bypass. Sizes below are `JSON.stringify` of
each tool object (name + description + inputSchema), before the CLI's own wrapping (it prefixes names with `mcp__console__`).

Orchestrator (default, no kinds):

| tool | line | description chars | schema chars | total chars |
|---|---|---|---|---|
| board | 53-60 | 129 | 301 | 478 |
| request | 71-79 | 116 | 235 | 401 |
| message | 80-84 | 96 | 105 | 251 |
| spawn | 85-113 | 31 (+220 task description inside schema) | 795 | 874 |
| team | 114-118 | 150 | 157 | 354 |
| handoff_note | 119-123 | 34 | 77 | 166 |
| finish | 124-128 | 34 | 174 | 257 |
| **total** | | | | **2,789** (2,968 with both kinds) |

Worker:

| tool | line | description chars | schema chars | total chars |
|---|---|---|---|---|
| request (WORKER_REQUEST_TOOL) | 135-143 | 96 | 222 | 368 |
| board (WORKER_BOARD_TOOL) | 63-67 | 90 | 143 | 281 |
| **total** | | | | **652** |

Built-in tools: worker 8 (`LEAN_TOOLS`), orchestrator 4 (`COORDINATOR_TOOLS`) via `--tools` (launch.ts:38, 44). Their schemas are the CLI's
and are not in this repo; launch.ts:36 notes WebSearch + WebFetch cost about +250 cached tokens per request.

## 5. Message traffic into an agent's context

Every console-written text goes through `manager.sendMessage(..., { automated: true })` (manager.ts:1011-1034) -> `route` -> `dispatch`
(manager.ts:1733-1746) -> `AgentProcess.send` (process.ts:162-163, "Fine to call mid-turn: the CLI queues it"). So: an IDLE recipient
starts a NEW TURN (a full-context API call); a mid-turn recipient gets it queued into the running session. Tool replies (spawn/team/finish/
board/request/message) are tool_result content inside the caller's current turn and start nothing.

| text | template / where | cap | when | new turn? | typical size |
|---|---|---|---|---|---|
| Worker result to parent | `formatResultMessage` subagent.ts:196-200: `[result from <name>]\n<body>\n(<name>: 82k tokens, 23.4k context, 2 turns)` + optional ` (stopped at the turn limit)`; built in `deliverReport` manager.ts:2193; sent by `reportToParent` manager.ts:2255 | body capped at `MAX_RESULT_CHARS = 8000` (shared/src/graph.ts:145) by `capResult` subagent.ts:169-173, with "[cut: N more characters, see the subagent's chat]". **Passed whole up to 8000, never summarised.** | every worker turn end (task and each follow-up) | yes if parent idle (usual: the parent ended its turn after spawn) | worker report text (typed report: 5 headings, often 1-3k chars) + ~50 footer |
| additions to the result (briefSchema/gate) | `reviewWorkerReport` service.ts:882-898: "For siblings" moved first (`siblingsFirst` subagent.ts:455-461), `claimed but not written: ...`, `denied writes: N`, `gate command set: <cmd>`, `gate: <cmd> exit N` + up to 20 tail lines (gate.ts:13, 122-126) | gate tail 20 lines | with the result | (same message) | +30 to +2,000 |
| roster line appended to result | `formatRoster` subagent.ts:235-241, manager.ts:2195-2199: `team: a reported, idle 2m · b working 3m (+N) Idle workers: follow-up, retire, or leave.` | 6 workers (ROSTER_MAX subagent.ts:218) | each result, when rosterReminders (default on) | (same message) | 40-200 |
| failure notice | `formatFailureMessage` subagent.ts:252-254: `[result from X] failed: <reason>` | reason 200 (subagent.ts:16) | worker turn error / crash | yes | <250 |
| bounce to worker | `VERIFIED_BOUNCE` service.ts:213 (79 chars), `gateBounce(tail)` service.ts:214, `evidenceBounce` discipline.ts:50 | once each per report | report missing Verified after writes; red gate; missing evidence | yes (worker) | 80-2,000 |
| worker request to parent | `formatRoutedRequest` shared/src/console.ts:53-55: `[request from X] (kind) title - detail` | title 200, detail 2000 (service.ts:252-253) | worker calls `request` | yes if parent idle | 100-2,200 |
| agent message | parent -> own worker: plain body; others: `[message from X] body` (shared/src/console.ts:42-44, service.ts:558-572) | MAX_MESSAGE 8000 (service.ts:256, 531) | `message` tool | yes if recipient idle (follow-ups wake a worker) | as written |
| spawn reply | service.ts:809: `Started X. Its result will arrive as a message "[result from X]".` + plan note + `items ... assigned` + briefLimit note (service.ts:293) + start-check note + roster | none | tool result | no | 70-300 |
| team reply | `formatTeam` subagent.ts:244-249: one line per worker `x: working, 0 reports, 12.5k tokens, 41s`; retire reply service.ts:963 adds `retired ...` + roster + team | none | tool result | no | 40/worker |
| team shapes | `shapesText` shapes.ts:117 | none | `team {shapes:true}` with teamShapes on | no | 1,600 |
| finish reply | service.ts:1103: `[Marked N open milestones done. ]ok: you are finished. Reply with one short closing line.`; wait: service.ts:1068 `waiting: N workers still running (...); finish again when they report`; refusal: service.ts:1074 `error: you cannot finish yet: ...` + roster; gate refusal service.ts:1019 | decisions 8 x 300, outcome 1500 (service.ts:259-265) | tool result | no (finish-stop hook ends the turn after an accepted finish) | 60-150 |
| board reply | service.ts:444 `ok <boardProgress>` (board.ts:286) | | tool result | no | ~20-80 |
| request reply | `ok <id> sent to X` / `ok <id>` (service.ts:485, 511) | | tool result | no | ~20 |
| silent-worker nudge | nudges.ts:59-72: `[console] X: still working, N tool calls, M min. Carry on with other work, or send it a follow-up if it should have reported by now.` | once per 10 min per worker | worker mid-turn >= 10 min (SILENT_WORKER_MS nudges.ts:16), tick every 30 s (service.ts:273) | yes (parent) | ~150 |
| no-report nudge | nudges.ts:75-81 (~140 chars) | 10 min | worker turn ended with empty text | yes (parent) | ~140 |
| stale request nudge | nudges.ts:87-102 (~230 chars) | once per item | user question unanswered 10 min | yes | ~230 |
| idle-team nudge | `IDLE_TEAM_TEXT` nudges.ts:105 (138 chars) | 10 min | parent turn ends, all workers idle, board clear (service.ts:618-623), rosterReminders | yes | 138 |
| stall nudge | `STALL_NUDGE` nudges.ts:200 (74 chars) | 10 min | 2 orchestrator turns without change, stallRule (on) | yes | 74 |
| claim nudge | `CLAIM_NUDGE` nudges.ts:202 (~60 chars) | 10 min | chat says done while a worker works, claimGuard (on) | yes | 60 |
| finish nudge | `FINISH_NUDGE` nudges.ts:205 (128 chars) | 10 min | no-worker agent ends a working turn without finish, finishNudge (on) | yes | 128 |
| retry notes | service.ts:698, 704, 709; `deliveredNowNote` nudges.ts:157-159 | message clipped to 60 | guard-refused message retried | yes | ~100 |
| request answer | `formatRequestAnswer` shared/src/console.ts:47-50 | comment 2000 | user answers a card | yes | 50-2,000 |

## 6. Settings that change token use

Defaults from manager.ts:421-463. Measured verdicts from docs/evals/efficiency.md (E, Decisions line 63), cycle2.md (C2, line 574),
cycle3.md (C3, line 254), cycle4.md (C4, line 221).

| key | default | what it does | measured? |
|---|---|---|---|
| orchestratorModel | `claude-sonnet-5-5` | model of new orchestrators | C3: flip to Sonnet, -38% to -53% per run, quality held |
| orchestratorEffort | `'low'` | `--effort` of orchestrators without own effort | C3: flip to low, -18% to -42%, confirmed on 4 scenarios |
| orchestratorTools | `'coordinator'` | 4 built-in tools instead of 8 | E: keep, -1,659 prefix tokens per orchestrator call; C4 `solo` control arm (team costs 2.2-5x solo) |
| orchestratorCacheTtl | `'1h'` | 5m TTL env for top-level agents | C2: keep 1h (5m saves $0.055/autonomous run, loses on a >5 min pause) |
| workerCacheTtl | `'5m'` | 5m TTL env for workers | E: keep 5m, ~4% |
| workerEffort | `'default'` (= medium) | `--effort` of workers | C3: keep default, inside noise |
| workerMaxTurns | 0 | `--max-turns` for workers | E: not measured as an arm (safety stop) |
| tokenTools.caveman | off | appends caveman.md (791 B) to worker prompt | E: off, no effect at n=3 |
| tokenTools.rtk | off | rtk Bash rewrite hook | E: off, nothing to compress |
| orchestratorAdvisor | `'off'` | Opus advisorModel in settings | C2: off (never used); C3 probe: one call ~$0.185 |
| advisorPrompt | off | ADVISOR_RULE line | C3: keep off, 0 calls |
| textFirstChecks | on | TEXT_FIRST_RULE line | C2: on, screenshots 2.0 -> 1.0 |
| teamShapes | off | TEAM_SHAPES_RULE + `team {shapes}` | C2: not exercised; C3: off, nothing exercised |
| ownership | `'block'` | OWNERSHIP_RULE + owns-guard hook | C2: block, no cost seen |
| reviewWorkers | off | kind review + REVIEW_RULE + `kind` in schema | C2 off; C3 off (0 real defects, +$0.28 rework once) |
| testWriter | off | kind tests + TESTS_RULE | C2 not exercised; C3 off, +18% |
| reviewerRuns | on | REVIEWER_RUNS_ASK in reviewer note | C3: keep on (only active with reviewWorkers) |
| scalingRules | off | SCALING_RULE line | C4: keep off (-68% on fixit only, overrides "with a team") |
| briefSchema | on | typed 5-heading report, Verified bounce, file-claim check | C2: on after the fix; typed report itself not a measured delta |
| doneEvidence | off | EVIDENCE_ASK + evidence bounce | C4: off, inert (0 briefs with `done`) |
| briefLimit | 0 | soft note in spawn reply when task > N chars | C2: off, brief chars unchanged |
| boardAuto | on | `spawn {items}` assigns server-side | C2: on, -1 solo board turn/run (-$0.011) |
| gate | `'report'` | runs brief `check` on each report (+tail in result, 1 bounce) | C2: report; C4 next-step 3 asks whether it fires at all |
| gateCommand | '' | team command for report+finish | C2/C3: only with testWriter |
| redFirstCheck | off | runs check before spawn | C4: off, inert |
| repoDigest | `'off'` | outline appended to brief | C4: off, no effect at n=5 |
| workerCap | 0 | refuses spawn past N live workers | C4: off, no saving at cap 1 |
| finishWaits | on | `waiting:` instead of an error | C3: on (fixes a slip, 1 tiny turn) |
| finishNudge | on | FINISH_NUDGE | C4: on, +$0.004/run, fixes missing finish |
| stallRule | on | STALL_NUDGE | C2: on, never fired |
| claimGuard | on | CLAIM_NUDGE | C2: on, fired once; C3/C4 false positives |
| evaluator | `'off'` | Sonnet evaluator process on first finish | C3: off, +6%, no catch |
| rosterReminders | on | roster line on results/spawn/finish + idle-team nudge | **never measured** (efficiency-plan decision 4, no arm) |
| teamActions | on | `team {retire}` allowed | never measured |
| autoRevive | on | message to a retired worker revives it (keeps its context) | never measured |
| messagePolicy | `'anyone'` | who may message whom | never measured (token effect only via traffic) |
| maxConcurrentAgents | DEFAULT_MAX_CONCURRENT | concurrency slots | never measured |
| permissionMode | `bypassPermissions` | non-bypass adds `approve` tool (+239 chars) and prompt traffic | never measured |

## 7. Hard-coded token behaviours with NO setting (most promising first)

1. **Worker mode fixed to `lean`: every worker carries the full Claude Code system prompt.** `ultra` (400-char ULTRA_SYSTEM_PROMPT,
   `--system-prompt` + `--setting-sources ""`) exists in launch.ts:58-62, 216-220 but `spawnSubagent` hard-codes `mode: 'lean'`
   (manager.ts:931). Change: a `workerMode: 'lean' | 'ultra'` setting read at manager.ts:931 (and in the launch signature). Note ULTRA's
   text says "When done, reply with a brief summary", which clashes with the typed report ask; the role prompt is appended after it.
2. **Worker built-in tool list fixed to LEAN_TOOLS incl. WebSearch and WebFetch** (launch.ts:38, 208): about +250 cached tokens on every
   worker request (launch.ts:36). Change: a `workerTools` setting (e.g. 'lean' | 'noweb') selecting a list at launch.ts:208.
3. **Every worker report wakes the orchestrator for its own full-context turn; reports are never batched.** reportToParent ->
   sendMessage (manager.ts:2237-2264); with 2 workers the orchestrator pays 2 wake turns plus the post-spawn turn. Change: hold a report
   in `deliverReport` (manager.ts:2184-2210) while siblings are still `working` and deliver them together (a `batchReports` setting), or
   deliver mid-turn only.
4. **Worker report passed whole up to 8,000 chars, no summary or section filter** (MAX_RESULT_CHARS shared/src/graph.ts:145, capResult
   subagent.ts:169-173, used at subagent.ts:197). With briefSchema the parent needs mostly Done/Open/For siblings + the gate line.
   Change: a `resultChars` setting or a "sections only" mode in `formatResultMessage` / `reviewWorkerReport` (service.ts:882-898).
5. **Orchestrator playbook (1,591 chars) is always on and asks the orchestrator to re-verify everything itself**: "Finish only after ...
   you have checked the deliverable the way the user will use it (open the app, run the tests) and fixed what fails" (roles.ts:55)
   duplicates the workers' own "test it yourself, fix what fails" (subagent.ts:72) and the gate. Change: move that sentence behind a
   setting (e.g. `orchestratorVerifies: 'always' | 'gate-only'`) in `orchestratorPlaybook` (roles.ts:88-99).
6. **Default worker model fixed to Sonnet; workers can only be Haiku or Sonnet, with no setting** (DEFAULT_SPAWN_MODEL
   shared/src/graph.ts:139, SPAWN_MODELS 134-137; Haiku effort fixed `low` at manager.ts:928). Change: a `workerModel` default setting used
   at service.ts:748.
7. **Protocol note demands incremental board updates** ("mark each `doing`/`done` as you go (never one update at the end)",
   protocol.ts:14) on every top-level agent: each `board` call is an extra API round trip of the orchestrator. Change: a shorter variant
   behind a setting in `activeProtocolNote` (protocol.ts:33-41); today only the eval-only env CONSOLE_PROTOCOL_VARIANT_FILE can swap it.
8. **Fixed MCP tool lists.** Orchestrator always gets `handoff_note` (166), `message` (251), `board` (478) and `request` (401) =
   2,789 chars; worker always gets `board` (281) even when no items are assigned (console-mcp/src/server.ts:158-161). Change: filter in
   `listedTools` by env flags set in `writeMcpConfig` (manager.ts:1716-1724), e.g. drop the worker board unless boardAuto assigned items.
9. **"full brief" wording pushes long briefs**: `spawn` task description (220 chars, console-mcp/src/server.ts:94-95) and MAX_TASK 20,000
   (service.ts:261). Every brief char is a cache write in the worker and an output token of the orchestrator. Change: description text
   (shorter, "goal, files, done, check") and/or a hard cap setting at service.ts:788.
10. **Typed report asks for a five-part report with every command and result** (TYPED_REPORT_ASK subagent.ts:53-54) and the brief
    always forces "build it, test it yourself" (subagent.ts:72): worker output tokens and the size of item 4. Change: a shorter report ask
    variant (e.g. 3 headings, "Verified: one line") behind briefSchema's enum.
11. **Context bounds are fixed**: DEFAULT_HANDOFF_THRESHOLD 100,000 (manager.ts:104, used for workers at 932) and AUTO_COMPACT_WINDOW
    300,000 (launch.ts:65, 230). A follow-up or revived worker keeps its whole context. Change: a worker handoff threshold setting at
    manager.ts:932.
12. **Read guard thresholds** READ_GUARD_LINES 300 / READ_GUARD_HEAD 120 (server/hooks/read-guard-hook.mjs:12-13) are env-only and
    buildLaunch never sets them. Change: pass them from a setting in launch.ts:226-229.
13. **Silent-worker / no-report nudges** (nudges.ts:14-18, 59-81) wake the orchestrator with no setting (only rosterReminders covers the
    idle-team nudge). Change: a flag in `tick` (service.ts:581-585).
14. **Finish reply still says "Reply with one short closing line."** (service.ts:1103) though the finish-stop hook ends the turn; it is
    only tool-result text (~60 chars), harmless unless CONSOLE_FINISH_CLOSING_LINE=1.

## Not found / caveats

- The size of the Claude Code default system prompt and of the built-in tool schemas (the largest fixed text for both roles) is not in
  this repo; it has to be read from a captured `system/init` or the first request's usage.
- `docs/evals/efficiency.md` Decisions does not cover `rosterReminders`, `teamActions`, `autoRevive`; none of the four docs measures them.
- Stale doc: `shared/src/api.ts` Settings comment and launch.ts:118 say orchestratorEffort defaults to `'default'`; the code default is `'low'`.
