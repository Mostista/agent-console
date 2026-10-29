# Agent console: build plan

Status: draft for review (2026-10-29). Nothing is built yet.

Inputs this plan relies on:
- The UI target, [mockups/main-screen.html](mockups/main-screen.html)
- [research/mcp-overhead.md](research/mcp-overhead.md) (measured CLI flags and stream-json event shapes)
- [research/handoff.md](research/handoff.md)
- [research/quality-vs-tokens.md](research/quality-vs-tokens.md)

---

## 1. What we're building

A local web app (http://127.0.0.1 only) where you run a team of Claude agents on your **Max plan**:
- an orchestrator that talks to you
- workers that talk to the orchestrator
- a governor that periodically reviews the team

Every agent is a real `claude` CLI process. No API key is involved.

## 2. Architecture

```
┌──────────── browser (React) ─────────────┐
│ tab strip · graph · inbox · agent panel   │
│ usage bar · token settings                │
└──────────────▲───────────────────────────┘
               │ WebSocket (live events) + REST (actions)
┌──────────────┴────────── server (Node 24, TypeScript) ─────────────────┐
│ AgentManager ─ spawns/stops agents, routes messages between them      │
│ AgentProcess ─ one per agent: claude.exe -p, stream-json in/out        │
│ EventParser  ─ dedupes by message.id, tracks context, tokens, cost     │
│ Inbox        ─ requests/suggestions/decisions, Accept/Veto + comment   │
│ HandoffMgr   ─ thresholds, handoff notes, gen chain, idle auto-handoff │
│ Governor     ─ event-based reviews with cooldown                       │
│ Scheduler    ─ Windows Task Scheduler entries for scheduled runs       │
│ Store        ─ SQLite file (agents, sessions, events, inbox, usage)    │
└──────────────▲─────────────────────────────────────────────────────────┘
               │ local HTTP + per-agent secret token
┌──────────────┴────────────┐      spawned by each claude process via --mcp-config
│ console-mcp (stdio MCP)   │ ◄─── the agent's only link to the dashboard
└───────────────────────────┘
```

**Folders:**
- `server/`: Node + TypeScript, Fastify, `ws`, and `node:sqlite` (built into Node 24, so no native build).
- `web/`: React + Vite + TypeScript, with React Flow for the graph.
- `console-mcp/`: a tiny MCP server built on `@modelcontextprotocol/sdk`.
- `shared/`: event and type definitions used by all three.
- `assets/sprites/`: Kenney pack and `sprites.json` tags.

### 2.1 How an agent is launched (measured, from research)

- **Spawn:** `claude.exe` is spawned directly, without a shell (a shell drops empty arguments).
- **Clean environment:** every `CLAUDE*` / `ANTHROPIC*` variable is removed, and no API key is ever set.
- **Common flags (every agent):** `-p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --strict-mcp-config --mcp-config <agent>.json --model <explicit id> --effort <level> --permission-mode <global switch> --session-id <uuid>`.

Mode-specific flags:

| Mode | Extra flags / env |
|---|---|
| **Off** | none (full Claude Code, ~26K tok/step) |
| **Lean** (default) | `--tools "Read,Write,Edit,Bash,Glob,Grep"`, `ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1`, `--exclude-dynamic-system-prompt-sections`, `--disable-slash-commands` (~6K tok/step) |
| **Ultra-lean** (marked experimental) | Lean + short `--system-prompt` (the A/B-tested text) + `--setting-sources ""` (~5K tok/step) |

**Fixed for every agent:**
- **Prompt:** the role prompt, the console protocol (how to use console-mcp) and Anthropic's stop/scope snippet go into `--append-system-prompt`. In Ultra-lean they go into the short system prompt instead.
- **Auto-compact:** set as a late backstop (`CLAUDE_CODE_AUTO_COMPACT_WINDOW`, ~500K).
- **Settings don't change mid-process:** model, tools and prompt stay fixed for the life of a process, so the cheap re-reads keep working. Changing a setting applies at the agent's next generation (handoff).

### 2.2 console-mcp: the agents' tools (kept tiny, ~55 tokens measured)

| Tool | Who gets it | What it does |
|---|---|---|
| `milestones` | everyone | set or advance the agent's 3–7 milestones (drives the progress bar) |
| `request` | everyone | a non-blocking request to the user (workers) or to the orchestrator; returns at once. The answer arrives later as a normal message |
| `message` | everyone | sends a message to another agent; workers can only message the orchestrator and agents it connected them with |
| `handoff_note` | everyone | writes the structured handoff note when asked |
| `spawn_agent` / `retire_agent` | orchestrator only | `mode: "suggest"` creates an inbox card; `mode: "decide"` acts and creates a grey decision card. Includes a `sprite` pick from a short tag list |
| `review` | governor only | submits its verdict: add / remove / nothing, with reasons |
| `approve` (permission prompt tool) | internal | only used when the switch isn't Bypass: the CLI pauses that one tool call until you click Approve/Deny |

**How answers reach agents:** Accept/Veto (plus your optional comment) are delivered to the agent as a stream-json user message. Messages sent mid-turn are queued, and the agent never stops working (verified).

### 2.3 Tokens, context, handoffs (from research)

- **Context size** comes from the last main-loop `assistant` event: `input + cache_creation + cache_read`. **Tokens used** come from the `result` events (`modelUsage`, cumulative per process). Both are summed across generations for "used so far".
- **Handoff:** at the slider threshold (default 200K), the server waits for a `result` boundary, then:
  1. asks the agent for its `handoff_note`;
  2. validates it, and adds the git status and recent dashboard events;
  3. starts generation N+1 with the note as its first message.

  The old session is kept so you can read it. Fallbacks: `/compact` with a focus, then a deterministic note built from the event log.
- **Automatic cache handling** (no settings): there's a read-only "next message: cheap / full price" label on each agent. When an idle agent's ~1h cache has expired and its context is larger than about 100K, the app hands off to a fresh generation instead of resuming.
- **Usage bar:**
  - **Past hour:** tokens from our own event log.
  - **Week:** your real Max usage. Every run emits a `rate_limit_event` with `unifiedWindows.seven_day.utilization` (0–1) and `resetsAt`, and the same event also gives `five_hour`. The bar shows both, and auto-pause triggers on them.
  - **Pause all:** stops every agent at its next turn boundary.
- **Spawn cost estimate** on suggestion cards: the mode's fixed overhead × the expected steps per turn × the model's relative cost.
- **Tool-output filter:** a `PreToolUse`/`PostToolUse` hook that trims known noisy commands (test runners, builds) to failures and summaries, and saves the full log to disk.

### 2.4 Orchestrator and governor

- **Orchestrator** (default Opus 5.5): talks to you. It is the only agent that suggests creating or retiring agents. It creates workers through `spawn_agent` and relays worker questions to you when needed.
- **Governor** (default Haiku 5.5): never runs continuously. The server starts a short, fresh run when N milestones have completed across the team or an agent has finished, and never more than once per X minutes (both adjustable, plus a "review now" button). It reads a compact team summary that the server writes, not the transcripts, and answers with one `review` call. Its suggestions go to the orchestrator and inbox.
- **Workers** (default Sonnet 5.5): each one works in the shared workspace folder and leaves when done. Finished agents move to the Completed shelf.

### 2.5 Scheduled runs

Each schedule becomes a Windows Task Scheduler entry (`schtasks`) that runs `node server/dist/run-scheduled.js <id>`. The run works even when the app is closed, writes to the same SQLite file, and shows up in the app next time it's opened.

### 2.6 Research-driven defaults (added 2026-10-30)

These come from the two Opus reports: [opus-context/REPORT.md](research/opus-context/REPORT.md) and [opus-overhead/REPORT.md](research/opus-overhead/REPORT.md).
- **In phase 1 already:**
  - The read-guard hook runs on every Lean and Ultra-lean agent. It cut uncached tokens by 24% with quality held.
  - `--disable-slash-commands` is dropped, so `/compact` works again.
  - The default handoff is 100K, with auto-compact as a backstop at 300K.
- **Role defaults (phase 5).** Supersedes the "Balanced" defaults in §2.4.

  | Role | Model and effort | Tools | Other |
  |---|---|---|---|
  | Workers | Haiku 5.5, medium | Lean | spec-audit line; 5m cache TTL (`CLAUDE_CODE_PROMPT_CACHE_TTL=5m`); handoff at about 85K (Haiku bills 5x above 100K) |
  | Orchestrator | Opus 5.5, medium | Lean, limited to `Read,Glob,Grep` + console-mcp | 1h TTL |
  | Governor | Haiku 5.5, low | `--tools ""` | short `--system-prompt`, `--setting-sources ""`, a fresh process per review |

  Workers cost about 85% less than Sonnet at list price, with equal quality on the tests. This holds only if Max weights usage like price, which hasn't been proven.
- **Optional "quality" toggle per worker:** a Sonnet review pass at the end, costing 0.41–0.71x of Sonnet alone. Escalating to Sonnet when only the visible tests fail misses spec errors, so it's a safety net only.
- **Prompt changes:**
  - Use only the *scope* part of the stop/scope snippet. The "keep working" paragraph raises cost at medium effort.
  - Ultra-lean uses the v2 prompt from the overhead report.
- **Never use `total_cost_usd`:** the CLI reports Haiku 5.5's price wrong. The console keeps its own price table, and spawn-cost estimates and cost-weighted usage come from it.
- **Handoff instead of a cold resume:** resuming an idle agent after its cache expires cost 33x a warm resume. Hand off instead, from about 20–30K of context.
- **Orchestrator guidance:** split work into agents only when the pieces are independent. Coupled work cost about 1.9x when split.
- **Output filter:** a PreToolUse wrapper, opt-in, because a PostToolUse filter misses failing commands.
- **User skills in Lean are not a cost:** checked 2026-10-30. Restricting `--tools` already drops the skill listing.

---

## 3. Build order

Each phase goes to **one Sonnet 5.5 builder agent**. Before you see a phase, I review its diff, run it, and take screenshots. ★ marks the points where I stop and show you something.

| # | Phase | Done when |
|---|---|---|
| 0 | **Scaffold**: git init, monorepo, shared types, design tokens from the mockup, a `CLAUDE.md` with build rules for the builder agents | `npm run dev` serves an empty themed page |
| 1 | **Agent runtime**: AgentProcess, EventParser, Store, WebSocket; Off/Lean/Ultra-lean launch | A test script runs a real Haiku agent, streams events, and records the correct context and token numbers |
| 2 | **One-agent UI** ★: tab strip, chat panel (streaming, collapsible tool cards and thinking), context meter, used-so-far line, agent Settings tab | You chat with one agent in the browser |
| 3 | **console-mcp + inbox** ★: milestones, requests, Accept/Veto + comment, Requests tab, permission-prompt tool for non-Bypass modes | An agent posts a request and keeps working; your answer reaches it |
| 4 | **Graph** ★: React Flow hierarchy, Kenney sprites + in-place animations, live talking/waiting edges, milestone bars, Completed shelf, header counts | It matches the mockup with live data |
| 5 | **Orchestrator + governor**: spawn/retire (suggest and decide), grey decision cards, agent-to-agent messages, governor cadence and cooldown | The orchestrator builds a 3-agent team for a real task, and the governor reviews it once |
| 6 | **Handoffs + cache**: thresholds, handoff notes, gen badge and chain popover, idle auto-handoff, "next message" label | An agent forced over a low threshold continues correctly as gen 2 |
| 7 | **Token panel + usage** ★: model/effort/mode pickers with plain explanations, handoff slider, usage bar (past hour, week vs budget), pause all, output filter, spawn cost estimate | All controls work and their numbers match the event log |
| 8 | **Scheduled runs**: schedule editor, Task Scheduler integration | A scheduled run fires with the app closed and appears afterwards |
| 9 | **Hardening**: tests for the parser, handoff and inbox; an end-to-end run; crash and restart recovery; README | A clean install on this machine works from the README |

**Running phases in parallel:**
- Phase 2's UI can start against recorded event fixtures while phase 1 finishes.
- Phases 3 and 4 touch different files, so they can run in parallel in separate git worktrees.
- Everything else runs in order.

**Builder agent rules** (these go into `CLAUDE.md`):
- **Match the mockup:** the mockup is the visual spec, so match it.
- **Stop at design gaps:** stop and report back on any design question not covered by the mockup; don't invent UI.
- **Tests:** write tests for the parser and state logic.
- **Process safety:** never spawn `claude` through a shell, and never pass `CLAUDE*`/`ANTHROPIC*` env through.
- **Live test budget:** live tests use `claude-haiku-5-5` and trivial prompts, about 20 runs max per phase.

---

## 4. Open questions and risks

1. **Kenney download.** The sprites need one CC0 zip from kenney.nl (e.g. *Tiny Dungeon*). I'll ask your permission with the exact file and size before phase 4.
2. **Max weekly %: solved.** `rate_limit_event` in stream-json reports the real 5-hour and 7-day utilization (verified 2026-10-29).
3. **Model ids.** The `haiku` alias resolves to Haiku 4.5, so always pass explicit ids. On CLI 2.1.285, `claude-haiku-5-5` works (it's served as Haiku 5.5) but prints a harmless `[claude-code:unrecognized_model]` line on stderr, because this CLI version predates it. The CLI may also misjudge that model's context window and cost, so the app keeps its own model table (windows, relative cost) and ignores that stderr line. Updating the CLI should remove the warning.
4. **Concurrency.** Max may throttle many parallel agents. The default cap is 4 working agents at once (adjustable), and extra agents queue.
5. **Bypass is powerful.** Agents in Bypass can run any command. They are started in the shared workspace folder, but Bypass doesn't sandbox them. That's your call, as decided; the switch is always visible.
6. **Ultra-lean quality** has only been tested on small tasks, so it ships labelled experimental.
