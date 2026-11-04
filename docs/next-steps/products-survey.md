# What the best agent-management products do that this app does not (survey, 2026-11-04)

Scope: supervision features only (observability, intervention points, approvals, cost control, scheduling, memory, team composition,
evaluation). Compared against what exists in this repo (phases 0–7, autonomy-plan T1–T4 merged) and what is already planned
(autonomy-plan T5–T6, looping-plan T8–T13). Where a product's claim comes only from its own marketing or a review site, it is marked.

## 1. Survey

### Claude Code itself (the runtime this app wraps)
Claude Code now ships five ways to run agents in parallel, each with its own supervision surface
([agents overview](https://code.claude.com/docs/en/agents)):
- **Agent view** (`claude agents`, research preview): one screen of background sessions grouped by state (needs input, working,
  completed, failed, stopped, idle), each row with a Haiku-written one-line summary refreshed every 15 s, a peek panel, inline reply,
  `/stop`, pin, and a PR chip coloured by CI/review state. Each dispatched session moves into its own git worktree before editing
  ([agent view](https://code.claude.com/docs/en/agent-view)).
- **Agent teams** (experimental, off by default): lead + teammates with a shared task list (pending / in progress / completed, with
  dependencies and file-locked claiming), direct messaging, plan-approval requests from teammates in plan mode, and three
  lifecycle hooks that act as quality gates: `TeammateIdle`, `TaskCreated`, `TaskCompleted` (exit 2 sends feedback and keeps the
  teammate working). Known limitations the docs admit: no per-teammate permission mode at spawn, no worktree isolation, task status
  lags ("teammates sometimes fail to mark tasks as completed"), the lead sometimes does the work itself or stops early, and about 7x
  the tokens of a single session ([agent teams](https://code.claude.com/docs/en/agent-teams), [costs](https://code.claude.com/docs/en/costs)).
  User write-ups echo the cost and merge-conflict complaints ([Medium](https://medium.com/vibe-coding/claude-agent-teams-are-incredible-i-stopped-using-them-anyway-81985190fe0e),
  [claude-code #101567](https://github.com/anthropics/claude-code/issues/101567)).
- **Projects** (public beta, cloud): a coordinator conversation that starts parallel cloud threads, an Overview pane grouped
  *Ready for review / Waiting on you / Working / Landing / Idle / Resolved*, desktop notifications when a thread needs input,
  project memory (`MEMORY.md` index every thread reads, "remember this" from any thread), threads that wait for a usage-limit reset
  and continue on their own, and a hard cap of 500 threads/day ([Projects](https://code.claude.com/docs/en/claude-projects)).
- **Dynamic workflows**: a script orchestrates up to 1,000 subagents; the progress view shows per-agent tokens; stalled agents
  restart automatically up to five times; runs pause at a usage limit and resume after reset; a "Large workflow" warning fires above
  25 agents or 1.5M projected tokens ([workflows](https://code.claude.com/docs/en/workflows)).
- **`/goal`**: a separate small-model evaluator judges a written completion condition after every turn, retries transient errors
  three times then pauses, and stops the loop when several turns pass with no tool use ([goal](https://code.claude.com/docs/en/goal)).
- **Scheduled tasks** (formerly routines): cloud runs triggered by schedule, API POST with a bearer token, or GitHub events
  ([routines](https://code.claude.com/docs/en/routines)). The Ralph loop plugin is the local, cruder cousin: a Stop hook re-feeds the
  same prompt until a completion phrase appears, with `--max-iterations` as the only safety net
  ([ralph-loop](https://github.com/anthropics/claude-plugins-official/blob/main/plugins/ralph-loop/README.md)).

### OpenAI
Agent Builder (the visual canvas) is being shut down on 2026-11-30; the Agents SDK stays. Its supervision model is worth copying:
a tool flagged `needsApproval` makes the run record an *interruption* and return a serialisable `state`; the app approves or rejects
and resumes the same run later, including inside nested agent-as-tool calls ([guardrails and approvals](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals),
[Agent Builder](https://developers.openai.com/api/docs/guides/agent-builder)). **Trace grading** scores a whole run (decisions, tool
calls) with graders, and the docs call it "the fastest way to identify workflow-level issues" ([trace grading](https://developers.openai.com/api/docs/guides/trace-grading)).
Codex automations run locally in the Codex app on a schedule, e.g. "babysit this PR" ([Codex automations](https://developers.openai.com/codex/app/automations)).

### LangGraph / LangSmith
`interrupt()` pauses a node, the checkpointer persists exact state, and `Command(resume=...)` continues it, with approve / edit /
tool-call-review patterns ([interrupts](https://docs.langchain.com/oss/python/langgraph/interrupts)). The deployment UI lists
threads with a status filter *idle / busy / interrupted / error* ([use threads](https://docs.langchain.com/langsmith/use-threads)).
Agent Builder (GA) agents update their own instructions from user corrections; LangChain says episodic memory was missing at launch
([memory system](https://www.langchain.com/blog/how-we-built-agent-builders-memory-system)). The only "approval dashboard" found is a
community one ([forum](https://forum.langchain.com/t/human-in-the-loop-approval-dashboard-for-langgraph-agents-open-source-free-to-deploy/3616)).

### CrewAI, AG2/AutoGen Studio, Microsoft Agent Framework
CrewAI: `@human_feedback` pauses a Flow, routes on the answer, and the changelog records "human feedback and pause events in tracing"
([flows HITL](https://docs.crewai.com/en/learn/human-feedback-in-flows), [changelog](https://docs.crewai.com/edge/en/changelog)).
Reviews complain that the OSS build has no monitoring and debugging means reading raw LLM output ([Cybernews](https://cybernews.com/ai-tools/crewai-review/), review site).
AG2: `context.input(...)` pauses a run and a `hitl_hook` decides how the question is answered ([ag2](https://github.com/ag2ai/ag2));
AutoGen Studio is a visual team builder that exports JSON ([usage](https://microsoft.github.io/autogen/stable/user-guide/autogenstudio-user-guide/usage.html)).
Microsoft Agent Framework 1.0: checkpoints at the end of every superstep, HITL as request/response events that leave the workflow
idle until answered, OpenTelemetry built in, DevUI is "a sample, not for production"
([1.0](https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/), [HITL blog](https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/building-human-in-the-loop-ai-workflows-with-microsoft-agent-framework/4460342)).

### Coding-agent products
- **Devin / Devin Desktop**: a Kanban "Agent Command Center" of sessions by status (in progress, blocked, ready for review), child
  sessions with a parent summary chip, orchestrator playbooks started from Linear, automations with *preflight checks* (a script
  validates or skips a trigger), questions with clickable choices, org Budgets with sub-limits (Oct 30), and Devin Review that fixes
  its own findings before posting ([release notes 2026](https://docs.devin.ai/release-notes/2026); Command Center details from
  [the-agent-report](https://the-agent-report.com/2026/06/cognition-devin-desktop-agent-orchestration/), third party).
- **Cursor cloud agents**: isolated VMs, "merge-ready PRs with artifacts to demo their changes" (screenshots, videos, logs), remote
  desktop takeover, Slack/GitHub/Linear triggers, and a spend limit you must set on first use ([cloud agents](https://cursor.com/docs/cloud-agent)).
- **Factory**: sessions awaiting a tool confirmation are bolded and sortable to the top; autonomy levels with per-command risk; a
  pill to pause/resume a session's scheduled loops; usage counted "including retries"; required review workflows on new PRs
  ([changelog](https://docs.factory.com/changelog/release-notes)). "Agent Effectiveness" links sessions to cycle time and shipped
  artifacts ([AlphaSignal](https://alphasignal.ai/news/factory-launches-agent-effectiveness-to-prove-its-droids-actually-ship-faster), third party).
- **OpenHands Cloud**: a per-conversation maximum budget, a "Your Budget" dashboard, org-visible automations with Git Sync and PR
  review of automation changes ([Enterprise post](https://www.openhands.dev/blog/the-latest-openhands-enterprise-more-visibility-governance-control),
  [cloud UI](https://docs.openhands.dev/openhands/usage/cloud/cloud-ui)).
- **Kilo / Roo / Cline**: Roo's Boomerang/orchestrator mode is gone (Roo archived May 2026); Kilo deprecated its Orchestrator in favour
  of native subagents that cannot nest ([Kilo migration guide](https://kilo.ai/articles/roo-to-kilo-migration-guide)). Nothing here
  beyond what this app has.
- **Conductor** (Mac): parallel worktree runners praised for "doesn't hide what it's doing" ([Garry Tan](https://x.com/garrytan/status/2025432454631489545));
  reviewers call it a runner, not a team tool ([review](https://continuumcode.ai/guides/conductor-review/), third party).
- **Google Antigravity**: an Inbox window of agent conversations, *artifacts* (plan, diff, screenshots) you comment on, and a review
  policy slider from "Always proceed" to "always ask" ([ScalablePath](https://www.scalablepath.com/ai/google-antigravity-review),
  [Helply](https://helply.com/blog/google-antigravity-explained), both third party).

### "Mission control" open source, 2026
- **builderz-labs/mission-control** (~6.4k stars, alpha): tasks flow inbox → assigned → executing → review → done; an "Aegis" gate
  requires an approval record before a task can be marked done; "receipts" distinguish *what ran* from *what finished*; cron task
  templates; a memory browser; adapters for Claude Code, Codex, CrewAI, LangGraph ([repo](https://github.com/builderz-labs/mission-control)).
- **Paperclip** (~70k stars by June 2026, per a third-party snapshot): org chart with reporting lines, per-agent monthly budgets that
  warn at 80% and stop at 100%, heartbeat scheduling ([repo](https://github.com/paperclipai/paperclip), [review](https://www.eesel.ai/blog/paperclip-ai-review)).
- **majiayu000/harness** (89 stars): Starlark policies, OTLP export, and automatic *cross-agent review* that forbids an agent from
  reviewing its own output, capped at 3 rounds ([repo](https://github.com/majiayu000/harness)).
- **Harness by Autonomous / openharness**: many agents across machines in one app; Claude Code config is not yet per agent
  ([repo](https://github.com/autonomous-ai/openharness), vendor claims only).
- **Vibe Kanban**: board + diff review in isolated worktrees; the company shut down in April 2026 and the project is community-run
  ([review](https://vibecoding.app/blog/vibe-kanban-review), third party). Several more worktree runners are listed by
  [Augment](https://www.augmentcode.com/tools/open-source-agent-orchestrators).

Pattern across all of them: the supervision unit is a **work product in review** (a diff/PR with evidence), the dashboard's first
job is **"what needs me"**, gates are **deterministic where possible and LLM-judged otherwise**, and spend is capped **per unit of
work**, not only globally.

## 2. The ten most valuable capabilities this app lacks

Ranked by value to a solo Max-plan user supervising a team, discounted by how much the existing plans already cover.

**1. Per-agent change review with worktree isolation.** Every product above reviews a diff or PR per session, and agent view,
Cursor, Conductor, Vibe Kanban and Harness isolate each agent in its own git worktree; agent teams' lack of it is a documented
pain. This app shows chat and milestones but never *what changed*, and all workers share one workspace folder (BUILD-PLAN §2.4).
Best: Claude agent view (worktree per dispatched session) + Cursor (PR with demo artifacts). Fit: `server/src/agent/launch.ts`
creates `git worktree add data/worktrees/<agentId>` per worker (opt-in per spawn, orchestrator stays on the main checkout);
`server/src/routes/files.ts` gains `GET /api/agents/:id/diff` (`git diff --stat` + per-file unified diff, parsed by a pure function
with tests); a "Changes" tab in `AgentPanel.tsx` with a hand-rolled unified-diff renderer (no new dependency) and a "Merge" action
that runs `git merge` and reports conflicts to the parent as a `[console]` line. About 600 lines server+web.

**2. An attention queue.** Agent view, Projects Overview, Devin's Kanban, Factory's sidebar and Antigravity's Inbox all lead with a
state-grouped list (*waiting on you / ready for review / working / failed / idle*) and a one-line machine summary, with inline
reply and desktop notifications. This app's inbox holds request cards and the graph shows status, but there is no single ranked
"what needs me" list and nothing fires when the browser is in another window. Best: Projects Overview (grouping) + agent view
(15-second Haiku summaries). Fit: a derived `attention` field per agent computed in `server/src/agent/manager.ts` from existing
states (open request, failed process, delivered-unreviewed, standing by), a new "Attention" tab beside Requests in
`web/src/components/TabStrip.tsx`/`InboxColumn.tsx` with the inbox card pattern, and the browser Notification API. Skip the
Haiku summary (every summary is paid); use the last assistant line. About 300 lines.

**3. Deterministic gates at lifecycle events.** Agent teams' `TaskCompleted`/`TeammateIdle` hooks (exit 2 = "not done, here is
why"), Mission Control's approval-before-done gate, and `/goal`'s rule that stops a loop when turns pass without tool use. The
looping-plan's `deliver.verified` is a *string the agent writes*; nothing runs a command. Fit: a per-team setting `gateCommand`
(e.g. `npm test`) that `server/src/console/service.ts` runs in the workspace on `deliver` and on board item → done; non-zero exit
refuses the call with the last 30 lines of output; the result is journaled and shown on the card. Pure runner + tests. About 150
lines. Cheaper and more reliable than the LLM evaluator of T10, and complementary to it.

**4. Stall watchdog with bounded retries.** Workflows restart an agent whose output stops for a window, up to 5 times, and label it
`(retry 1)`; `/goal` retries transient errors 3 times then pauses; Projects threads wait for a limit reset and continue. This app has
crash restart (`server/src/agent/restart.test.ts`) and the weekly cutoff release, but no "no output for N minutes → stop and restart
from the same brief" and no visible attempt count. Fit: `manager.ts` timer per running agent (`stallMinutes` setting, default 15),
restart via the existing resume path with "[console] attempt 2 after a stall" as the first message, cap 3, then an inbox card.
About 120 lines + fake-clock tests.

**5. Team memory that every new worker reads.** Projects' `MEMORY.md` index (read at thread start, written by "remember this" from
any thread) and LangSmith Agent Builder's correction-driven memory. This app's memory is per agent (handoff notes, board reflections
in T9/T10); a new worker starts knowing nothing the last one learned. Fit: `data/memory/<workspaceHash>/MEMORY.md`, a `remember`
verb on the existing `board`/`handoff_note` tool family in `console-mcp/src/server.ts` (or the user's "remember" in chat), injected
into the worker brief by `server/src/agent/subagent.ts` capped at about 1,500 tokens (every token is paid per request; measure with
`evals/subagents/tokens.ts`). About 200 lines.

**6. A plan artifact with approve / revise.** Teammates in plan mode send the lead a plan-approval request; Antigravity shows the
plan as an artifact under a review-policy slider; workflows show the phase list with *Yes / View script / No*; Projects users say
"don't open a PR until I've seen the plan". This app's inbox has spawn suggestions and questions but no plan object. Fit: a
`request` kind `plan` (steps, files, risks) in `shared/src/inbox.ts`, rendered as an inbox card with Approve / Revise + comment
using the existing Accept/Veto path; the playbook gains one sentence ("for work over N files, post a plan first"). About 150 lines.

**7. Per-worker permission mode and per-task budget at spawn.** Agent teams cannot set per-teammate modes (listed limitation);
Factory has autonomy levels per session; OpenAI gates single tools with `needsApproval`; OpenHands caps a conversation's budget;
Claude Code has `--max-budget-usd` and `CLAUDE_CODE_MAX_TURNS`. This app has one global permission switch and the planned hourly
budget (T10). Fit: `spawn { permission?: "bypass"|"ask", budgetTokens?, maxTurns? }` in `console-mcp`, passed through
`launch.ts` flags; `manager.ts` stops the worker at the next result boundary when the budget is spent and tells the parent. About
150 lines.

**8. Triggers: API, cron and git events.** Claude scheduled tasks (schedule / API POST / GitHub), Codex and Cursor automations,
Devin's preflight checks. BUILD-PLAN phase 8 (Task Scheduler) is unbuilt (no `schtasks` in `server/src`). The cheap part is the API
trigger, since external-agent HTTP endpoints already exist (`docs/external-agent.md`): `POST /api/triggers/:id` with a per-trigger
token that starts a saved brief on a saved agent config. Cron via `schtasks` and a `preflight` script that can skip the run come
after. About 400 lines; keep it on 127.0.0.1.

**9. Grade real runs with the existing eval metrics.** OpenAI trace grading, LangSmith online evals, CrewAI "evaluate the last traced
run", Factory Agent Effectiveness. `evals/subagents/metrics.ts` already scores transcripts (groups incl. G "autonomy"), but only in the
harness. Fit: run the pure metric functions over the stored event log on `deliver`, show the score and interventions count on the
completion report (`ReportPopover.tsx`) and append to `docs/evals/scoreboard.md` on demand. About 200 lines, mostly wiring.

**10. Reusable playbooks.** Devin playbooks (also used to start child sessions), saved dynamic workflows, Factory custom droids,
subagent definitions reused as teammates. autonomy-plan rejected *hard-coded* team templates (route G); saving a team that worked
(roles, models, briefs, gate command) as a user-initiated starting point is different. Fit: a `playbooks` table in `store.ts`,
"Save as playbook" in the agent context menu, "From playbook" in `NewAgentModal.tsx`; briefs are shown to the orchestrator as a
suggestion, never auto-spawned. About 250 lines. Add `spawn.schema` for typed worker reports (Devin child sessions, workflow
`agent(..., {schema})`) later if orchestrator parsing of `[result from]` proves costly.

**Considered and not ranked:** remote/mobile access and cloud VMs (Projects, Cursor, Devin, Harness) conflict with the 127.0.0.1-only
rule; a Kanban of tasks is the looping-plan board (T8); OpenTelemetry export has no consumer for a single user; a 15-second Haiku
summary per agent would cost more tokens than it saves; LangGraph-style checkpoint/resume of a *process* is unnecessary because the
CLI session plus handoff already give durable resume.

## Sources
- https://code.claude.com/docs/en/agents
- https://code.claude.com/docs/en/agent-view
- https://code.claude.com/docs/en/agent-teams
- https://code.claude.com/docs/en/claude-projects
- https://code.claude.com/docs/en/workflows
- https://code.claude.com/docs/en/goal
- https://code.claude.com/docs/en/routines
- https://code.claude.com/docs/en/cross-session-messaging
- https://code.claude.com/docs/en/costs
- https://code.claude.com/docs/en/interactive-mode
- https://github.com/anthropics/claude-plugins-official/blob/main/plugins/ralph-loop/README.md
- https://github.com/anthropics/claude-code/issues/101567
- https://medium.com/vibe-coding/claude-agent-teams-are-incredible-i-stopped-using-them-anyway-81985190fe0e
- https://claudefa.st/blog/guide/agents/agent-teams-best-practices
- https://developers.openai.com/api/docs/guides/agents/guardrails-approvals
- https://developers.openai.com/api/docs/guides/agent-builder
- https://developers.openai.com/api/docs/guides/trace-grading
- https://openai.com/index/introducing-agentkit/
- https://developers.openai.com/codex/app/automations
- https://docs.langchain.com/oss/python/langgraph/interrupts
- https://docs.langchain.com/langsmith/use-threads
- https://www.langchain.com/blog/langsmith-agent-builder-generally-available
- https://www.langchain.com/blog/how-we-built-agent-builders-memory-system
- https://forum.langchain.com/t/human-in-the-loop-approval-dashboard-for-langgraph-agents-open-source-free-to-deploy/3616
- https://docs.crewai.com/en/learn/human-feedback-in-flows
- https://docs.crewai.com/edge/en/changelog
- https://cybernews.com/ai-tools/crewai-review/
- https://github.com/ag2ai/ag2
- https://microsoft.github.io/autogen/stable/user-guide/autogenstudio-user-guide/usage.html
- https://devblogs.microsoft.com/agent-framework/microsoft-agent-framework-version-1-0/
- https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/building-human-in-the-loop-ai-workflows-with-microsoft-agent-framework/4460342
- https://learn.microsoft.com/en-us/agent-framework/journey/workflows
- https://docs.devin.ai/release-notes/2026
- https://the-agent-report.com/2026/06/cognition-devin-desktop-agent-orchestration/
- https://byteiota.com/windsurf-is-now-devin-desktop-what-actually-changed/
- https://cursor.com/docs/cloud-agent
- https://cursor.com/docs/release-notes/web
- https://docs.factory.com/changelog/release-notes
- https://alphasignal.ai/news/factory-launches-agent-effectiveness-to-prove-its-droids-actually-ship-faster
- https://www.openhands.dev/blog/the-latest-openhands-enterprise-more-visibility-governance-control
- https://docs.openhands.dev/openhands/usage/cloud/cloud-ui
- https://kilo.ai/articles/roo-to-kilo-migration-guide
- https://agentscamp.com/guides/comparisons/cline-vs-kilo-code-vs-roo-code
- https://x.com/garrytan/status/2025432454631489545
- https://continuumcode.ai/guides/conductor-review/
- https://www.scalablepath.com/ai/google-antigravity-review
- https://helply.com/blog/google-antigravity-explained
- https://en.wikipedia.org/wiki/Google_Antigravity
- https://github.com/builderz-labs/mission-control
- https://github.com/paperclipai/paperclip
- https://www.eesel.ai/blog/paperclip-ai-review
- https://github.com/majiayu000/harness
- https://github.com/autonomous-ai/openharness
- https://vibecoding.app/blog/vibe-kanban-review
- https://www.augmentcode.com/tools/open-source-agent-orchestrators
