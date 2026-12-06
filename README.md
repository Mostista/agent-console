<h1 align="center">agent console</h1>

<p align="center">
  Run a team of Claude agents on your own machine, and see what every one of them is doing.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-blue"></a>
  <img alt="Node 24 or newer" src="https://img.shields.io/badge/node-%E2%89%A5%2024-brightgreen">
  <img alt="TypeScript, strict" src="https://img.shields.io/badge/TypeScript-strict-3178c6">
  <img alt="Runs on 127.0.0.1 only" src="https://img.shields.io/badge/runs%20on-127.0.0.1%20only-lightgrey">
</p>

<p align="center">
  <img alt="An orchestrator waiting for four workers on the graph, with one worker's chat open" src="docs/images/team.png" width="100%">
</p>

<p align="center"><sub>One request, "build a small site for a coffee shop": the orchestrator gave each page to its own worker. All of them are real Claude Code processes you can open, write to, pause or stop.</sub></p>

You talk to one agent, the orchestrator. It splits the work, starts workers, checks the result the way you would use it, and
hands you a report. Every agent is a real `claude` process from [Claude Code](https://claude.com/claude-code), running on
your own Claude plan. There is no API key and nothing leaves your machine except what Claude Code itself sends.

The agents are not hidden inside one long transcript. Each one is on the graph, has its own chat you can read and write in,
and can be paused, stopped or redirected on its own.

## Why

Claude Code can already hand work to subagents, but you cannot see them, talk to them or stop one of them, and when
something goes wrong in the middle you find out at the end. This project is what I wanted instead:

- **Every agent is visible.** What it is doing right now, what it changed, what it used, who it is waiting for.
- **The console keeps its promises whatever the model does.** A report is delivered, an interrupted turn is continued, a
  usage limit is waited out. These are rules in the server with tests behind them, not sentences in a prompt.
- **It keeps going.** An orchestrator does not stop after the first result. It delivers, names what it would do next, and
  goes on by itself for as many rounds as you allow.

## What it looks like

<table>
  <tr>
    <td width="50%" valign="top"><img alt="A delivery card after a review round, with the outcome, who worked on it, and the next steps as buttons" src="docs/images/delivery.png"></td>
    <td width="50%" valign="top"><img alt="The Files tab of an agent with a line diff of one change" src="docs/images/files.png"></td>
  </tr>
  <tr>
    <td><b>A delivery.</b> Here the orchestrator went on by itself, had a reviewer check the site, and reports: what was done, who did it, the decisions made, and what it would do next, as buttons. A round that changed files also lists them, with what the console saw when it opened the changed pages itself.</td>
    <td><b>What each agent changed.</b> Every file an agent wrote or edited, an orchestrator's workers included, each change as a line diff. No git repository needed.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img alt="The Activity feed listing what every agent of the team did" src="docs/images/activity.png"></td>
    <td width="50%" valign="top"><img alt="The settings page" src="docs/images/settings.png"></td>
  </tr>
  <tr>
    <td><b>One feed of everything the team did</b>, next to the inbox where questions for you arrive.</td>
    <td><b>Few settings, and only real choices:</b> models, how many workers at once, how far an orchestrator goes on by itself, where agents work, when to stop for the week.</td>
  </tr>
</table>

## What you need

- Windows, macOS or Linux with Node 24 or newer
- [Claude Code](https://claude.com/claude-code) installed and signed in (`claude` must work in a terminal). It is built for a
  Claude Max plan; a team of agents uses a lot of tokens.
- On Windows: Git for Windows (Claude Code uses its Bash)

## Start

```bash
npm install
```

```bash
npm run setup
```

```bash
npm start
```

Then open http://127.0.0.1:4318. `npm run setup` downloads the headless browser that agents and the console use to check
web pages; you need it once. `npm start` builds the app and serves it on one port.

## Use

1. The first time, one agent is waiting: the orchestrator. Its chat is open. Tell it what you want built or looked into.
2. It spawns workers. Each appears on the graph with what it is doing right now. Click any agent to read its chat or
   write to it.
3. Questions for you arrive in the **Inbox**. Answer there, or ignore them: after ten minutes the agent decides for
   itself and says so in its report.
4. **Activity** (next to Inbox) is one feed of everything the team did.
5. The **Files** tab of an agent lists every file it changed, and for an orchestrator its workers' files too. Click a
   file to see each change as a diff.
6. When the orchestrator has done what you asked, it delivers: a report card in its chat. It does not finish. It goes on
   with its own next step for a few rounds (3 unless you change "Rounds on its own" in Settings), then waits for you with
   its next steps as buttons. Write to it any time to redirect it.
7. An agent leaves the graph only when you choose **Mark as finished** in its menu.

## What you can rely on

The full list, and where each rule is enforced, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The short version:

| | |
|---|---|
| **Nothing is lost** | Every message is stored before it is acted on. Close the app or restart the server and agents that were mid-task continue after the next start. |
| **Pause means pause** | **Pause all** stops everything now. **Resume all** continues every agent where it was. |
| **Limits are waited out** | When your plan's usage limit is reached, the bar at the bottom says when it resets, and the team continues by itself then. A sign-out of Claude Code or a lost connection is waited out the same way, with the command that fixes it. |
| **No silent failures** | Every task ends in a report or a failure notice. An agent that hangs is restarted once; if it fails, its orchestrator is told and you see it in Activity. |
| **No early "done"** | An orchestrator cannot deliver while a worker still owes it a result, and the console opens the changed pages in a headless browser itself before it accepts a delivery. |
| **Files have one owner** | Each spawned worker may write only the files it was given, and two workers cannot own the same file. |
| **You stay in charge** | An agent never finishes itself, and it goes on by itself only for the number of rounds you set. |

## How it works

```
 browser (React)  ──  http + websocket  ──  server (Fastify, SQLite)
                                              │  starts and watches one process per agent
                                              ▼
                                        claude (Claude Code CLI)  ──  console-mcp  ──►  back to the server
                                        one per agent, stream-json      the agents' tools: board, request,
                                                                        message, spawn, team, deliver
```

- `server/` owns every rule: the message queue, pauses, limits, handoffs, who may write which file. It is the only thing
  that starts agents, with `spawn(file, args)` and no shell.
- `console-mcp/` is a small MCP server each agent gets. An agent asks the console for something (spawn a worker, send a
  message, deliver) and the server decides.
- `web/` shows the server's state. It never guesses: who sent a message, what an agent is doing and what it changed all
  come from the server.
- `shared/` holds the types both sides use.

Lean launch (a tool allowlist, no auto-memory, no git instructions) cuts the fixed prompt from about 27,000 to about 6,000
tokens per request. What the token research found, including what turned out wrong, is in
[docs/FINDINGS.md](docs/FINDINGS.md).

## Settings

The gear icon at the top right: the permission mode agents run in, the model and effort of workers, how many workers may
work at once, how many rounds an orchestrator goes on by itself, the working folder, the weekly usage cutoff, and
notifications. Each agent has its own model, effort and role prompt in its Settings tab.

Agents run with full permissions by default (the Permissions switch at the top says "Bypass"). They can run any command
in the working folder and beyond it. Switch to "Default" to approve each action in the Inbox.

## Where things are

- Your data: `data/` (the database, raw agent logs, and `data/workspace/`, the default folder agents work in)
- Change the working folder for everyone in Settings, or for one agent in its right-click menu
- A second copy next to the first: set `CONSOLE_PORT` and `CONSOLE_DATA_DIR` before `npm start`

## Development

```bash
npm run dev
```

Serves the app on http://127.0.0.1:5173 with live reload. `npm run typecheck` and `npm test` must pass before a change
is done (about 1,860 tests against a fake CLI and recorded fixtures). `npm run check:live` runs real small teams end to end
and checks the guarantees; it uses your plan. The rules the code follows are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Status

This is a young project, built and used by one person, with Claude Code doing most of the typing. It works for the
things in this file; it is not hardened. Known limits, kept honest in [docs/HANDOFF.md](docs/HANDOFF.md):

- The write guard steers agents; it is not a sandbox. A script an agent runs can still write anywhere.
- The Files tab only sees the file tools. A file changed by a shell command is not listed.
- The page check opens static pages. An app that needs its own server or a build step is not started by the console.
- Long sessions (hours, very large teams) are covered by tests, not yet by long real runs.

Issues and pull requests are welcome.

## Licence and credits

[MIT](LICENSE). Agent sprites: Tiny Dungeon by Kenney (CC0), see `assets/vendor/README.md`.

This is an independent project. It is not affiliated with or endorsed by Anthropic; "Claude" and "Claude Code" are
Anthropic's.
