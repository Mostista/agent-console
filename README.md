# agent console

Run a team of Claude agents on your own machine and see what each one is doing. You talk to an orchestrator; it splits the
work, starts workers, checks the result and reports back. Every agent is a real `claude` process on your Claude Max plan.
There is no API key, and the app listens on 127.0.0.1 only.

## What you need

- Windows, macOS or Linux with Node 24 or newer
- Claude Code installed and logged in with a Max plan (`claude` must work in a terminal)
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

Then open http://127.0.0.1:4318. `npm run setup` downloads the headless browser that agents use to check web pages; you
need it once. `npm start` builds the app and serves it on one port.

## Use

1. The first time, one agent is waiting: the orchestrator. Its chat is open. Tell it what you want built or looked into.
2. It spawns workers. Each appears on the graph with what it is doing right now. Click any agent to read its chat or
   write to it.
3. Questions for you arrive in the **Inbox**. Answer there, or ignore them: after ten minutes the agent decides for
   itself and says so in its report.
4. **Activity** (next to Inbox) is one feed of everything the team did.
5. The **Files** tab of an agent lists every file it changed, and for an orchestrator its workers' files too. Click a
   file to see each change as a diff.
6. When the orchestrator has done what you asked, it delivers: a report card in its chat with what was done, who did
   what, the decisions it made, the files that changed, what the console saw when it opened the changed pages itself,
   and what it would do next. It does not finish. It goes on with its own next step for a few rounds (3 unless you
   change "Rounds on its own" in Settings), then waits for you with its next steps as buttons. Write to it any time to
   redirect it.
7. An agent leaves the graph only when you choose **Mark as finished** in its menu.

What you can rely on:

- **Pause all** stops everything now. **Resume all** continues every agent where it was (an agent you paused on its own
  stays paused until you resume that one).
- When your plan's usage limit is reached, the bar at the bottom says when it resets. The team continues by itself then.
- When Claude is signed out on this machine, the bar says so: run `claude auth login` in a terminal and the team continues
  by itself. A lost internet connection is waited out the same way.
- If you close the app or the server restarts, agents that were mid-task continue after the next start.
- An agent that hangs is restarted once by the console. If it fails, its orchestrator is told and you see it in Activity.

The full list of guarantees and how they are enforced is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Settings

The gear icon at the top right: the permission mode agents run in, the model and effort of workers, how many workers may
work at once, how many rounds an orchestrator goes on by itself, the working folder, the weekly usage cutoff, and notifications. Each agent has its own model, effort and
role prompt in its Settings tab.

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
is done. `npm run check:live` runs a real small team end to end and checks the guarantees; it uses your plan. Rules for
changing the code are in [CLAUDE.md](CLAUDE.md); what the token research found is in [docs/FINDINGS.md](docs/FINDINGS.md).

Agent sprites: Tiny Dungeon by Kenney (CC0), see `assets/vendor/README.md`.
