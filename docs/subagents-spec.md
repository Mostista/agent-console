# Subagents: spawn → task → report back → done (2026-10-31)

The user's direction: "keep it simple, just like normal Claude". An agent can make subagents, give them tasks; when they are done they report back, and then they are done. Agents messaging each other freely comes later. Agents must not have to "think about the app": the console's tools mirror Claude Code's own Agent tool, and the app does the bookkeeping.

## Model of a subagent (mirrors Claude Code's built-in subagents)
- **Who can spawn:** any agent the user created (a top-level agent). Subagents cannot spawn (depth 1, like Claude Code).
- **Spawning makes the parent an orchestrator** in the UI sense (the user's definition: "an orchestrator is just any agent that makes another agent"). Its configured role is not changed.
- **A subagent is one-shot.** It receives its task as its first user message, works until its first turn ends (the CLI's `result` event), and that final assistant text IS its result. Then it is done: process stopped, moved to the Completed shelf, report = { outcome: its final text (trimmed for the card), workedWith: [parent], source: 'agent' }.
- **The parent keeps working** (background-subagent style). It can spawn several subagents in parallel. Each result arrives in the parent's chat as a normal user message:
  `[result from <name>]\n<final text>` (capped at ~8,000 chars; longer results are cut with a note and the full text stays in the subagent's chat).
  If the parent is mid-turn the message queues and is delivered when its turn ends; if it is idle, it starts a turn.
- **If a subagent's turn ends in an error**, the parent gets `[result from <name>] failed: <short reason>` and the subagent stays on the graph in error state (the user can look at it).
- **A subagent knows nothing about the console.** Its system prompt is a short Claude-style subagent note, e.g. "You are a subagent working for <parent>. Do the task below completely, then reply with your final result; that reply is returned to <parent>. You cannot ask questions; if something is unclear, make a sensible choice and say so in your result." No console tools (no milestones/request/message/finish). Only the `approve` permission tool when the global mode is not Bypass (the CLI uses it, not the model).
- **Model:** the `spawn` tool takes an optional `model` enum: `haiku` | `sonnet` (workers are Haiku or Sonnet only, the user's rule; the parent itself can be any model), mapped server-side to explicit ids (`claude-haiku-5-5`, `claude-sonnet-5-5`). Default `haiku` (research: Haiku workers are the efficient default). Effort: low for haiku, medium otherwise. Mode: lean. Working folder: the parent's.
- **Limits:** at most 6 running subagents per parent; spawning a 7th returns a short error. The global concurrency cap still applies (extra ones queue).
- **Names:** the parent gives a short name; the server makes it unique (suffix -2, -3…).

## The `spawn` tool (console-mcp)
- `spawn { name: string, task: string, model?: 'haiku'|'sonnet' }` → returns immediately with one line: `Started <name>. Its result will arrive as a message "[result from <name>]".`
- Description shaped like Claude's Agent tool and kept short, e.g. "Start a subagent on a self-contained task. It works in parallel and its final answer arrives later as a message. Give it everything it needs in `task`."
- Only listed for top-level agents.

## Parent's protocol note (replaces the generic one for top-level agents; ≤ 90 words total)
Must stay short and Claude-like. Drafts to evaluate (the eval harness picks the wording that measures best):
- when to spawn ("for independent parts of a bigger task"),
- wait for all results before giving the final answer ("When you have spawned subagents, end your turn and wait; their results arrive as messages. Don't answer the user until you have them."),
- finish rules (below).

## Finishing (fixes the "sent the plan then offed himself" bug)
- `finish` (top-level agents only) is **refused** by the server while any of the agent's milestones are open, while any of its subagents are still running, or while it has its own question or approval unanswered in the inbox (cards the console made from its chat messages do not count). The refusal is one short line saying what is open.
- Subagents never call `finish`; they are finished automatically after their result.
- A Stop hook (enforcement layer 2) is NOT part of this round unless the evals show the prompt + tool guards are not enough.

## Evaluation (the user asked for extensive testing on Haiku and Sonnet)
An eval harness runs real `claude` agents against an isolated console server (own data dir, own ports, never the user's) and scores each run:
1. Parent spawned the expected number of subagents (± allowed range) with self-contained tasks.
2. Every subagent produced a result and ended up done (on the shelf), none left running.
3. The parent waited for all results before its final answer, and its final answer uses them.
4. The parent never called `finish` early (refused calls count as a miss for prompt quality, even though the guard caught them).
5. No subagent tried console tools or asked questions instead of finishing.
6. Tokens per run (parent + subagents) and wall time.
Scenarios (the user asked for simple web app projects): 4–5 small static web apps the team must build in a fresh folder, e.g. a todo list, a tip calculator, a pomodoro timer, a colour-palette picker (index.html + styles.css + app.js, no build step), where the orchestrator naturally splits the work (markup/styles/logic, or feature by feature) and then checks the result. The harness opens each produced app in headless Chrome and checks it loads without console errors and that its core interaction works. Also smaller tasks that naturally split (e.g. "write three one-paragraph summaries of X, Y, Z in parallel and combine them", "check three files for TODOs and list them", "draft a title and a tagline, then pick the best pair"), plus one task that should NOT spawn (a trivial question). Orchestrators on Haiku 5.5, Sonnet 5.5 and Opus 5.5 (any model may orchestrate); subagents Haiku or Sonnet only. Each scenario × model repeated (≥ 5 runs for Haiku, ≥ 3 for Sonnet) per prompt variant. The target is ≥ 95% pass on Haiku and Sonnet for criteria 1–5.

## UI (minimal, consistent with phase 4)
- A spawned subagent appears on the graph under its parent (reportsTo = parent) with a small "subagent" cue; when done it moves to the shelf like any finished agent.
- In the parent's chat, a `spawn` tool call renders as a compact card "Started <name>: <first line of task>" (click → that agent's chat); a `[result from <name>]` message renders as a collapsible "Result from <name>" card (clamped like agent messages, Expand to read all).
- A subagent's chat is read-only while it runs? No: keep the composer, so the user can still talk to it like any agent (power-user escape hatch), but it shows a small note "Subagent of <parent>; its reply goes back to <parent>" above the composer.
