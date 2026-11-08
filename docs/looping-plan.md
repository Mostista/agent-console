# Looping agents: from a linear checklist to a living board (2026-11-04)

The user, after real use: "the milestones make the agent think linearly: finish tasks, then delete myself. Milestones can be useful, but
they shouldn't just be the point where the agent stops. Things should be non-linear and looping." This plan explains why the console
produces that behaviour, what the research says about agents that keep going, and the changes that follow. It extends
docs/autonomy-plan.md (T1–T7); the new tasks are T8–T13.

## 1. Why the console makes agents linear (from the code and the evals)

- **The protocol is a script.** The note every console agent gets (server/src/console/protocol.ts) says: set 3–7 milestones, tick them,
  call `finish` when done. `finish` shelves the agent and retires its workers. There is no verb for "add a milestone", "this is blocked",
  "I found more work", or "I delivered, now what". The only way out of the script is to end.
- **The evals rewarded the script.** Rounds 2–5 scored "milestones set", "milestones completed", "finish called" as the pass criteria
  (docs/evals/final.md), so every prompt change was tuned towards plan once → execute → finish. Nothing scored "kept working after
  delivery" or "revised the plan when reality changed".
- **The milestone bar is a countdown.** `completed: n` counts from the first, `done: [i]` ticks one; the total is fixed at `set`. A bar that
  can only fill up tells the agent the job is to empty it.
- **Finish is death.** A finished agent is on the Completed shelf; Revive is a user action. Workers are retired at the parent's finish
  (docs/workers-spec.md). The cheapest state for an agent that has delivered, idle with its context kept, is exactly the state the
  console never leaves an agent in.

## 2. What the research says

1. **Agents are loops with environment feedback and explicit stopping conditions.** Anthropic's "Building effective agents" describes
   agents as operating in a loop, gaining ground truth from the environment at each step, with the evaluator–optimizer pattern (one model
   produces, another critiques, repeat while the critique finds something) and the orchestrator–workers pattern for work whose subtasks
   cannot be predicted in advance. [anthropic.com/engineering/building-effective-agents](https://www.anthropic.com/engineering/building-effective-agents)
2. **A living feature list prevents premature completion.** "Effective harnesses for long-running agents": an initializer writes a feature
   list (often 200+ items, all `passes: false`), each session reads the progress file and the list, picks the highest-priority failing item,
   works on one feature, verifies end to end, commits, and updates the file. JSON was chosen because models corrupt it less than Markdown.
   The list exists so the agent cannot one-shot the work or declare it finished early.
   [anthropic.com/engineering/effective-harnesses-for-long-running-agents](https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents)
3. **A separate, skeptical evaluator beats self-critique.** "Harness design for long-running application development" (March 2026):
   planner → generator → evaluator; the planner says what to build and why (not how), the generator works in focused sprints, and the
   evaluator inspects the real result (it drives the page with Playwright) against written grading criteria. Anthropic found that tuning
   a standalone evaluator to be skeptical is far more tractable than making a generator critical of its own work. With Opus 4.6 they
   dropped sprint decomposition and ran one continuous session. [anthropic.com/engineering/harness-design-long-running-apps](https://www.anthropic.com/engineering/harness-design-long-running-apps)
4. **Verbal reflection stored in memory improves the next attempt.** Reflexion (Shinn et al., NeurIPS 2023): after each trial the agent
   writes a reflection into an episodic memory that is prepended to the next trial; 91% pass@1 on HumanEval vs 80% for plain GPT-4, +22%
   on AlfWorld over 12 trials. [arxiv.org/abs/2303.11366](https://arxiv.org/abs/2303.11366)
5. **Open-ended agents propose their own next tasks.** Voyager (Wang et al., 2023): an automatic curriculum keeps proposing the next task
   from the current state, a skill library stores verified programs for reuse, and self-verification is done by a *separate* model
   instance rather than hand-coded checks; 3.1x more items and tech-tree milestones up to 15.3x faster than prior methods.
   [arxiv.org/abs/2305.16291](https://arxiv.org/abs/2305.16291)
6. **Loops need a concrete check, not "keep going".** The Ralph Wiggum loop (Geoffrey Huntley; packaged as an official Claude Code plugin)
   re-feeds the prompt from a Stop hook until a completion phrase appears, and its users learned the hard way that it needs an iteration
   cap and a sandbox. Anthropic's Claude Code best practices say current models keep going on an agreed task by themselves, "loop until
   done" causes over-work, and the right instruction is a concrete check to pass. [venturebeat.com on the Ralph loop](https://venturebeat.com/ai/how-ralph-wiggum-went-from-the-simpsons-to-the-biggest-name-in-ai-right-now),
   [code.claude.com/docs/en/best-practices](https://code.claude.com/docs/en/best-practices)
7. **The lead keeps its plan outside its context and checks in.** Anthropic's multi-agent research system: the lead agent writes its plan
   to external memory so it survives context limits, spawns 3–5 subagents in parallel, and resumes from checkpoints; an Opus lead with
   Sonnet subagents beat a single Opus agent by 90.2%. Claude Code's agent teams coordinate through one shared task list with a single
   owner, and practitioners check teams every 10–15 minutes for stuck or unclaimed tasks.
   [anthropic.com/engineering/multi-agent-research-system](https://www.anthropic.com/engineering/multi-agent-research-system),
   [code.claude.com/docs/en/agent-teams](https://code.claude.com/docs/en/agent-teams)

What this adds up to: the unit of work is a **board that grows**, not a list that empties; delivery is followed by **verification and a
skeptical review** that put new items on the board; the agent's **memory of what it learned** travels with it; the agent **stays alive
and cheap** between rounds and is woken by events or a cadence; and every loop has a **budget and a concrete check** so it cannot run
forever.

## 3. The design

### 3.1 Board instead of milestones (T8)
`milestones` becomes `board` (the old name stays as an alias for one release). Items: `id`, `title`, `status` (todo | doing | done |
blocked | dropped), `owner` (agent name, optional), `note` (one line: why blocked, what was found). Operations: `add` (any number, any
time), `update` (status/owner/note), `drop`, `order`. The server owns the board (single owner, as in agent teams); agents change it only
through the tool; the shape is JSON in SQLite (research item 2). The bar shows done over total with the total free to grow, `blocked`
items in amber with their note, and the owner's sprite on each item so the graph shows who is on what. Workers can update items they own.

### 3.2 Deliver, stand by, retire (T9)
`finish` becomes `deliver`: "a deliverable is ready: outcome, how it was verified, decisions". It does **not** shelve the agent. After the
loop in 3.3 the agent enters **standing by**: idle, context kept, no process, dimmed on the graph with "delivered 14:02 · standing by" and
its last outcome on hover. It wakes on a user message, a worker report, a governor review, a new board item assigned to it, or its
check-in (3.4). Retirement is explicit: the user's "Retire" in the menu, a parent's `retire` for its own worker (workers are not retired
by the parent's deliver any more), or standing by for longer than `retireAfter` (default 6 h; a handoff note is written first so a
revived agent starts cheap, per docs/research/handoff.md). The shelf becomes "Retired" with Revive as today.

### 3.3 The loop: verify, reflect, evaluate, re-plan (T10)
- **Verify before deliver.** `deliver` requires `verified`: the concrete check that was run and its result ("npm test: 42 pass",
  "opened index.html in headless Chrome: 13 assertions pass"). A deliver without it is refused with "run a check and say what it showed"
  (research item 6: concrete checks, not "keep going").
- **Reflect once.** On a valid deliver the server sends one bounded reflection turn: "Before standing by: what would the user still find
  missing, fragile, or untested? Add board items for anything real, or answer none." The reflection is stored as a board note and is
  included in the agent's handoff note and the next wake-up message (research item 4).
- **Evaluate separately.** The governor (autonomy-plan T6) becomes the evaluator: a fresh short Haiku/Sonnet run with grading criteria
  (the user's brief, the board, the `verified` evidence, the delivered files) that inspects the result, not the transcript, and files
  concrete board items back to the deliverer instead of only suggesting (research items 3 and 5). It runs on every deliver, on cadence, and
  on "review now". Its items wake the agent, which loops. When the board has nothing open and the evaluator filed nothing, the agent is
  "standing by, nothing open"; the user sees one green line, not a shelf move.
- **Bounds.** One reflection per deliver; at most 3 evaluator rounds per deliver without a user message; per-agent token budget per hour
  (setting, default 500k) beyond which the agent stands by with "budget: waiting for the next hour"; the weekly cutoff (T2) above all.

### 3.4 Cadence and standing objectives (T11)
An agent can carry a **standing objective** (a board item with `recurring: true`, e.g. "keep the tests green", "integrate worker
results") and a **check-in** interval. The server wakes it with a compact summary ("[console] check-in: board 4/9, 2 blocked, workers:
logic reported 5 min ago, ui working 12 min") at the interval, or earlier on events. Default: orchestrators check in every 10 minutes
while they have active workers and never while standing by with nothing open (research item 7). A wake-up that finds nothing to do ends
in one line and costs one short turn.

### 3.5 Memory that travels (part of T9/T10)
Reflections, blocked notes and decisions live on the board, not only in the transcript, so a handoff (T4), a revive, or a check-in starts
from them. The handoff note template gains "board state" and "last reflection".

### 3.6 Prompt and evals (T12, T13)
- The protocol note is rewritten around the board and the loop, still about 110 words (the length is pinned by a test; the words change
  deliberately): "`board` holds your work: add items as you find them, mark blocked with why, assign items to workers. `deliver` when a
  deliverable is ready, with how you verified it; then you stand by and are woken for follow-ups, reviews and new items. You are not done
  when the board is empty; you are done when the user says so."
- The evals stop rewarding `finish`. New criteria: board kept current (items added after the brief, blocked items annotated), `verified`
  present and true, the reflection added at least one real item on app tasks, the agent is standing by (not retired) at the end,
  interventions = 0 (autonomy-plan T5). New scenario `evolve`: the user adds a requirement after the first deliver and, 10 minutes later,
  asks for a change; score = both handled by the same agent without a restart, board shows the history.

## 4. Tasks

### T8 Board (shared, server, console-mcp, web) — cloud, Sonnet
Files: shared/src/inbox.ts (milestone types), server/src/console/milestones.ts (rename to board.ts), server/src/console/service.ts
(`milestones` handler), console-mcp/src/server.ts (tool `board`, keep `milestones` as alias that maps set/completed/done onto the board),
web/src/components/MilestonesPane.tsx, the graph milestone bar, store migration. Tests for every operation, the alias mapping, and the
bar maths. Keep the tool JSON short (length tests). Done when an agent can add items after setting the board, mark one blocked with a note,
assign one to a worker, and the UI shows all three.

### T9 Deliver, stand by, retire (shared, server, web) — cloud, Sonnet, after T8
Files: server/src/console/service.ts (`finish` → `deliver`, alias kept), server/src/agent/manager.ts (new state `standby`, wake-ups,
`retireAfter` timer, parent `retire`), shared/src/agent.ts, web (graph dimmed state, menu "Retire", shelf renamed "Retired"), docs
(workers-spec.md: workers are retired by `retire`, not by the parent's deliver). Tests with the fake CLI: deliver → standby → user message
wakes it with the same session; retireAfter writes a handoff note first. Done when a delivered agent answers a follow-up ten minutes later
without a restart.

### T10 Verify, reflect, evaluate (server, console-mcp, governor) — cloud, Sonnet, after T9 and autonomy T6
`deliver.verified` required; the bounded reflection turn; the governor as evaluator with grading criteria and board writes; the bounds
(reflection once, 3 evaluator rounds, hourly token budget setting). Tests on fixtures for each bound. Done when a deliver with a fake
evaluator result produces board items that wake the agent, and the fourth round is refused.

### T11 Cadence and standing objectives (server, web) — cloud, Sonnet, after T9
Recurring board items, check-in interval per role (settings), the check-in summary line, the "nothing to do" short turn. Tests with fake
clocks. Done when an orchestrator with active workers gets a check-in every 10 minutes and none while standing by with nothing open.

### T12 Protocol note and playbook v2 (server) — cloud, Sonnet, after T8/T9, with T3 merged
Rewrite the note (pinned test updated on purpose, still ~110 words) and the playbook paragraphs that mention milestones/finish. Measure
the fixed overhead again (evals/subagents/tokens.ts) and state it in the PR.

### T13 Evals for looping (evals) — cloud for code, local for runs, after T12
New criteria and the `evolve` scenario (3.6); drop `finish` as a pass criterion; before/after rounds run locally with the Max plan behind
the 96% cutoff; results in docs/evals/looping.md.

## 5. Order, cost and risks
- Order: T8 and T9 can start now (T9 branches from T8's PR); T10–T12 after the autonomy PRs (T1, T3, T6) merge; T13 last.
- Token cost is bounded by design: standing by costs nothing; a reflection is one short turn per deliver; evaluator rounds are capped at
  three and run a cheap model on a summary; check-ins only while workers are active; the hourly budget and the weekly cutoff sit above all.
  Expect +1 to +2 short turns per delivery and one evaluator run (~15k tokens on Haiku) per deliver; measure it in T13.
- Risks: over-work loops (mitigated by concrete checks and caps, research item 6); board corruption by many writers (server-owned board,
  item-level updates); an evaluator that nitpicks forever (grading criteria written from the user's brief, three-round cap, user can mark
  "good enough" on any item); the pinned protocol note changing on purpose (new token measurements before merge).

## 6. Status (2026-11-04)

T8 (board replaces milestones: `board` tool with add/update/drop/order, `milestones` kept as an alias, migration 13, worker owner rule,
handoff note from the board) is merged on master. First live rounds on the merged tree, Opus orchestrator: `team` 3 of 3 and
followup/tip/pomodoro/palette 8 of 8 (evals/.runs/20261104-154300 and -154303), zero interventions. T9–T13 are not started; before T10
is built, apply the corrections in docs/next-steps/plan.md section 2 (`deliver.verified` is a gate command the server runs, board items
carry an optional `check`, "done" shows as claimed until the check ran).

## 7. Status (2026-11-08)

T9's deliver / stand by / retire became decisions 1–4 of docs/efficiency-plan.md and shipped on 2026-11-08: `finish` retires every own
worker, `team { retire }`, auto-revive on a parent's `message` to a retired worker, roster reminders, and the idle-team nudge. The
`revisit` scenario passed 3 of 3 on revived / retired / finish-twice / app-after-change (docs/evals/efficiency.md). The `check` command on
board items and the gate the server runs (docs/next-steps/plan.md section 2) are cycle 2: docs/cycle2-plan.md, builder T-B (`gate`,
`gateCommand`, `briefSchema`). T10–T13 are folded into cycle 2 (reviewer and test-writer kinds, team shapes, stall and claim guards) or
deferred with a reason there (the evaluator).
