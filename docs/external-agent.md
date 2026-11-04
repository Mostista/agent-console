# External agent: a Claude Code session (or any script) as a node on the graph

An **external agent** is an agent the console does not run. It has an id, a token, a node on the graph and a chat panel like any other agent, but **no `claude` process**: whatever drives it (this repo's own Claude Code session, a script) calls the same HTTP endpoints that console-mcp calls for a CLI agent, and *fetches* everything the console would have written to a process's stdin.

Use it to make the session that builds the app an orchestrator inside the console: it `spawn`s Haiku/Sonnet workers, receives their `[result from <name>]` messages, answers the user's chat messages from the agent panel, asks the user things with `request`, and shelves itself with `finish`.

## 1. Create it

All commands assume the dev server on `127.0.0.1:4318` and the web app on `127.0.0.1:5173`. (A second instance: `CONSOLE_PORT`, `CONSOLE_WEB_PORT`, `CONSOLE_DATA_DIR`; use those ports below.)

```bash
# The per-run UI secret. Only served for a request addressed to the web app's host, so ask through the Vite proxy:
SECRET=$(curl -s http://127.0.0.1:5173/api/session | sed 's/.*"secret":"\([^"]*\)".*/\1/')
#   without Vite:  curl -s -H "Host: 127.0.0.1:5173" http://127.0.0.1:4318/api/session

# Create the agent. The response is the usual agent summary plus "token" (shown here once; see "Getting the token again").
curl -s -X POST http://127.0.0.1:4318/api/agents \
  -H "x-console-secret: $SECRET" -H "content-type: application/json" \
  -d '{"name":"claude-code","external":true}'
```

`external: true` is create-only. Role defaults to `orchestrator` (so workers can report to it and `request`s from agents that report to it are routed to it); `sprite`, `systemPrompt`, `reportsTo`, `name` work as for any agent. `model`, `effort`, `mode` are accepted but unused.

Then keep the id and token in variables:

```bash
export B=http://127.0.0.1:4318 ID=<config.id from the response> TOKEN=<token from the response>
alias c='curl -s -H "x-agent-id: $ID" -H "x-agent-token: $TOKEN" -H "content-type: application/json"'
```

On the graph it shows as **External** (idle, with "n queued" when messages wait to be fetched); its context and token figures read "n/a". It never gets a process: `stop`, fresh session, status update (and start, restart, handoff, which have no routes) refuse with `409 external_agent`. Pause/resume, rename, delete, Mark as finished, Revive and the Completed shelf work as for any agent. The chat composer works: what the user types is queued for you.

**Getting the token again**: `curl -s -H "x-console-secret: $SECRET" $B/api/agents/$ID/token` returns `{ "agentId", "token" }`. Tokens live in server memory, so after a server restart this call issues a new one (the old one stops working). The token is also written to `data/agents/<id>/mcp.json` (outside the shared workspace), in the same shape a CLI agent gets, so a real Claude Code session can load the console tools natively with `claude --mcp-config data/agents/<id>/mcp.json`. That file is only refreshed when the token is created or fetched.

## 2. The tool calls

Every call carries `x-agent-id` and `x-agent-token`; a wrong pair is `401`. Each tool answers `{ "text": "..." }` with the same short line the MCP tool returns (`ok ...`, or `error: ...`). Payloads are exactly console-mcp's (`console-mcp/src/server.ts`).

```bash
# board: your work items (docs/looping-plan.md 3.1). add titles any time (the total grows); update status / owner / note by id
# (status: todo | doing | done | blocked | dropped; a blocked item carries a one-line note; owner = an agent name, e.g. a worker);
# drop and order take ids. Replies: "ok 1/3, 1 blocked: b2 Build it (no API key), open: b3 Test it".
c -X POST $B/api/console/board -d '{"add":["Read the spec","Build it","Test it"]}'
c -X POST $B/api/console/board -d '{"update":[{"id":"b1","status":"done"},{"id":"b2","status":"blocked","note":"no API key"}]}'
c -X POST $B/api/console/board -d '{"add":[{"title":"Write the README","owner":"scout"}],"order":["b2","b1"]}'
c -X POST $B/api/console/board -d '{"drop":["b3"]}'
# milestones: the old name, still accepted for one release. set 3-7 titles replaces the board; completed: n = how many are
# done counting from the first; done: [i] = 0-based indexes, additive. Replies name the open items without ids.
c -X POST $B/api/console/milestones -d '{"set":["Read the spec","Build it","Test it"]}'
c -X POST $B/api/console/milestones -d '{"completed":1}'
c -X POST $B/api/console/milestones -d '{"done":[2]}'

# request: ask the user (never blocks). kind = approval | question | suggestion; options only for question.
# The answer arrives later in the queue as "[console] Your request "..." was ACCEPTED. ..." (see pending).
c -X POST $B/api/console/request -d '{"title":"Which port?","detail":"4318 is taken","kind":"question","options":["4319","4320"]}'

# message: another agent, by name or id (the user's message policy applies; a refusal says why)
c -X POST $B/api/console/message -d '{"to":"scout","text":"Also add a README."}'

# spawn: a worker on a full brief. model = haiku | sonnet (default haiku). Its result arrives in the queue.
c -X POST $B/api/console/spawn -d '{"name":"scout","task":"Goal, files, how to verify, what to report.","model":"haiku"}'

# team: one line per worker (state, reports, tokens, seconds in the current turn); cheap to poll, no push
c -X POST $B/api/console/team -d '{}'

# handoff_note: only when asked
c -X POST $B/api/console/handoff-note -d '{"text":"State of the work ..."}'

# finish: the whole task is done. Refused while a spawned worker has not reported or a question is unanswered (a question unanswered for 10 min no longer blocks it: it is skipped and listed under decisions).
c -X POST $B/api/console/finish -d '{"outcome":"One or two sentences.","decisions":["kept it simple"]}'
```

(`finish` answers "Reply with one short closing line." as it does for CLI agents; there is no turn to end here, just carry on or write a last `say`.)

## 3. Receiving: `pending`

Everything the console would write to a CLI agent's stdin is appended to this agent's queue (SQLite table `external_queue`, survives restarts) and also shows in its chat as a user message. That covers:

- `[result from <name>]` / `[result from <name>] failed: ...` from workers you spawned
- `[console] Your request "..." was ACCEPTED|VETOED. ...` answers, and permission/other `[console]` notices
- `[message from <name>] ...` and `[request from <name>] ...` from other agents
- the user's chat messages from the agent panel (and talk/team-message instructions), as plain text; attached images are left out with a note

```bash
c "$B/api/console/pending?waitMs=25000"
# -> {"items":[{"seq":1,"ts":"2026-10-31T17:19:16.419Z","text":"[result from scout]\npong"}]}
```

Long-poll: returns as soon as something is queued, or `{"items":[]}` after `waitMs` (default 0 = no wait, maximum 25000). Returned items are marked delivered and are not returned again, oldest first, `seq` counting up per agent. A caller that hangs up during the wait takes nothing. Loop on it:

```bash
while true; do c "$B/api/console/pending?waitMs=25000"; echo; done
```

Only external agents may call it (`409 not_external` otherwise). While the agent is paused, messages are held and reach the queue on Resume. When the agent finishes, whatever it never fetched is dropped (as for a process); after Revive new messages queue again.

## 4. Talking to the user: `say`

```bash
c -X POST $B/api/console/say -d '{"text":"Scout is done; the tests pass."}'
```

Records an assistant message in the agent's transcript, so the user sees it in the agent panel (and on the tab if open). It queues nothing and reaches nobody else: a worker's results go to its parent, and an external orchestrator reports to the user with `say` and `request`, and to the team with `finish`.

## 5. A typical loop

1. `board` `add` the work as you see it, then `spawn` one or more workers with full briefs and `update` the items they get with `owner`. A worker may `update` the status and note of the items it owns (through its own `board` tool when it has an MCP server, or this endpoint with its own token); add more items as you find work, mark what is stuck `blocked` with a note.
2. Poll `pending`; each `[result from <name>]` is a finished worker report (workers can be sent follow-ups with `message`).
3. `say` what happened; `request` anything the user must decide, and poll for `[console]` answers.
4. `board` `update` each item `done` as it lands, then `finish` when no worker is outstanding (it closes whatever is still open and marks it "closed at finish").

## 6. What does not apply

No usage is tracked (context/token panels read "n/a", `costUsd` stays 0). No handoff, no permission prompts (`approve` is a CLI-only tool), no process: anything that would start, stop, restart or reset one is refused.
