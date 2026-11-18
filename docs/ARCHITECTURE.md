# How the agent console works

A local web app that runs a team of Claude agents on your Max plan. Every agent is a real `claude` CLI process. There is
no API key. Everything listens on 127.0.0.1 only.

```
browser (React)  ── WebSocket (live state) + REST (actions) ──  server (Node 24)
                                                                  │  one `claude -p` process per agent, stream-json in and out
                                                                  │  SQLite file: agents, sessions, transcripts, queue, inbox, timeline
                                                                  └─ console-mcp (stdio MCP server in each agent's process):
                                                                     the agent's tools for talking to the console
```

| folder | what it is |
|---|---|
| `shared/` | types both sides use: agents, settings, inbox, transcript items, CLI event shapes, the model table |
| `server/src/agent/` | the agent manager (lifecycle, the message queue, pauses, limits, handoffs), the process wrapper, the stream-json parser, launch flags |
| `server/src/console/` | what the agents' tools do: board, request, message, spawn, team, finish; the inbox; nudges; the message guard; the page check at finish |
| `server/src/routes/`, `app.ts` | the user-side API and the agents' tool endpoints |
| `server/hooks/` | scripts the CLI runs as hooks: read guard, write guard, ownership guard, long-command fix, finish stop; and the page check helper |
| `console-mcp/` | the MCP server: one authenticated HTTP call to the server per tool call |
| `web/` | the UI: graph of agents, inbox and activity, agent panel (chat, requests, board, files, timeline, settings), usage bar |

## Roles

- An **orchestrator** plans and coordinates. It has Read, Glob, Grep, Bash and the console tools `board`, `request`,
  `message`, `spawn`, `team`, `handoff_note`, `finish`. It has no Write or Edit: every file change goes to a worker.
- A **worker** is an agent with a parent: one the orchestrator spawned, or one you created and put under an orchestrator.
  It has the file tools and two console tools, `request` (to its parent) and `board` (its own items). Its final reply to a
  task is its report; the console delivers it.
- Any other agent you create (role worker without a parent, reviewer, or none) works alone and talks to you. It has
  `board`, `request`, `message`, `handoff_note`, `finish`, and no `spawn`.

No agent has Claude Code's built-in subagent tool, so every agent that exists is on the graph and can be opened.

## What the console guarantees

Each line is enforced by the server and tested (`server/src/agent/reliability.test.ts` and the test files next to the
code; `npm run check:live` checks them on real agents). A prompt explains these rules to the agents; it is
never what makes them hold.

1. **Every message is stored before it is acted on.** Messages for an agent wait in one queue in the database until its
   process has read them. A server restart loses nothing.
2. **Pause and Stop each mean one thing.** Stop ends an agent's work and holds it until you write to it again; what
   its workers report meanwhile waits for it. Pausing an agent, or the team, stops it now and keeps everything; resuming continues the
   turn that was cut.
3. **An interrupted turn is continued, not thrown away.** A pause, a usage limit, a server stop, a stall and a first API
   error all mark the agent as interrupted. When the cause is gone the console restarts it on the same session and tells
   it what happened. Its parent is not told it failed. Only your own Stop on an agent ends its work.
4. **A usage limit is waited out.** When the plan refuses a request, or the weekly window reaches your cutoff, nothing
   starts; the usage bar says until when; at that time the interrupted agents continue.
5. **A parent is woken only by something it must act on.** Reports arrive together (when the last running worker
   reports, or after two minutes). A busy worker never wakes its parent. A worker with no output and no running command
   for ten minutes is restarted once by the console; a second stall is reported as a failure.
6. **A reply goes to whoever started the turn.** Your message to a worker is answered in its chat. A parent's task or
   follow-up is answered with a result to the parent.
7. **Every task ends in a report or a failure notice.** A crash, a second error or a second stall delivers
   `failed: <reason>`. An empty report earns the parent one line saying so.
8. **An orchestrator cannot finish early, and cannot be left waiting for nothing.** `finish` waits for every worker
   that still owes it a result (one it gave work to, or one that asked it a question), and is refused while messages
   it has not read are waiting. Only owing workers count: a worker that already reported and is now answering you
   holds nothing up. A worker waiting for the orchestrator's answer makes the console tell the orchestrator so. A turn
   that ends with nothing owed, nothing asked and no `finish` gets one line asking for it. `finish` retires the
   workers the orchestrator spawned; a worker you created stays on the graph.
9. **A question reaches the inbox**, through `request` or because the console found it in the agent's chat message. After
   ten minutes without an answer the agent is told once to decide for itself.
10. **Files are changed with Write and Edit.** An orchestrator has no file-editing tool in any mode. Shell commands
    that edit project files (redirects, `tee`, `sed -i`, `perl -i`, `patch`) are refused for every agent, so each
    spawned worker's `owns` list is checked on every edit and two spawned workers cannot own the same file. Check
    scripts and other scratch files go in the system temp folder, which is always writable. This steers agents; it is
    not a sandbox. What still gets through: a script the agent runs (`node -e`, `python -c`, `bash -c "..."`), and
    file management (`cp`, `mv`, `rm`, a download). A worker you created yourself has no `owns` list.
11. **A worker you create is used.** An agent you put under an orchestrator joins its team. The first time the
    orchestrator tries to spawn after that, the console names the members that have no task yet instead of starting
    anyone, so the work goes to them first.
12. **The state shown is the real one.** Queued, paused, interrupted, waiting for a limit and waiting for an answer are
    states of their own in `team` and on the graph. Nothing is called "working" unless a process is producing output.
13. **The console checks the pages itself before a finish is accepted.** When an agent calls `finish`, the console opens
    every page the team changed since its last finish (the five newest) in a headless browser, the same check the agents
    can run. A page with errors refuses the finish once, with the errors. A second `finish` goes through, and whatever
    the console saw is on the finish card: "loads with no errors", or the errors. Without the headless browser
    (`npm run setup`) the scripts are only syntax-checked, and the card says so.

## What changed

The Files tab of an agent lists every file it wrote or edited, and for an orchestrator its workers' files too, each
with a line diff per change. The finish card lists the files of that run. Both are read from the Write and Edit calls in
the transcripts, so they need no git repository and cost no tokens. A file changed by a shell command or a script is not
in the list: the console only sees the file tools (guarantee 10 is why agents use them).

## Token use

Built in, with the measurement behind each in `docs/FINDINGS.md`:

- Lean launch: a tool allowlist, no CLAUDE.md, no auto-memory, no git instructions (about 6,000 prompt tokens per request
  instead of 27,000). An agent can be switched to full Claude Code in its settings.
- Read guard: a whole-file read of a large file is capped and the agent is told to read a range.
- Long-command fix: on Windows, a Bash command over 7,400 characters is moved into a file, because Git Bash cuts long
  arguments and the command would fail and be written again.
- Reports are short (done, verified, open) and delivered together; briefs carry your request by attachment so the
  orchestrator does not restate it; agents get a ready page-check command instead of looking for a browser.
- Handoff: at 100,000 tokens of context an agent writes a note and continues in a fresh session.
- A worker's process is stopped after five idle minutes and resumed when it gets more work.

Which model and effort the workers run on is your choice in Settings. No default assumes that a weaker model is a saving.

## Settings

Permissions (the mode every agent runs in), Team (worker model, worker effort, how many workers may work at once, who
agents may message, workspace folder), Usage (the weekly cutoff), Notifications. Each agent has its own model, effort, mode, role prompt and
handoff point in its Settings tab. There are no switches for behaviour.

## Data

`data/console.db` (SQLite), `data/logs/<agent>/<session>.jsonl` (raw CLI output), `data/agents/<agent>/` (the agent's MCP
config with its token, its hook settings), `data/workspace/` (the default working folder). Nothing leaves the machine
except what the `claude` processes send to Anthropic.
