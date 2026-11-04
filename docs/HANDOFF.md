# Handoff (2026-11-04, end of the weekly window)

For the session that picks this up. Read CLAUDE.md first, then this file, then the three plans it points at.

## Where the code stands

- `master` on GitHub (`Mostista/agent-console`, private) is pushed at `ca6c912` or later and carries all seven PRs of the day, merged:
  T1 team-scoped guards and nudges, T2 weekly cutoff (default 96%, `CONSOLE_WEEKLY_CUTOFF` env only as a default when no setting is
  stored), T3 orchestrator playbook and the workers' `request` tool, T4 threshold handoff, T5 autonomy evals (group G), T7 codebase
  cleanup, T8 board replacing milestones (`board` tool, `milestones` alias, migration 13).
- `npm run typecheck`, `npm test` (950 tests) and `npm run build` pass on that tree. One test was made load-proof the same day
  (`server/src/console/autonomy.test.ts`, the retry test now waits for its six deliveries).
- The eval harness accepts `--orchestrator fable` (`claude-fable-5-1`). Rebuild `shared` and `console-mcp` after merging anything that
  touches them: the harness imports `dist`.

## What was measured (docs/evals/autonomy.md, docs/evals/autonomy-scoreboard.md)

- Before T1–T5: `team` spawned a team in 1 of 3 runs, the three-piece app passed its browser check in 0 of 3.
- After: team spawned 5/5 on Sonnet and 5/5 on Opus, app check 5/5; followup/tip/pomodoro/palette 4/5, 3/3, 2/2, 4/4 on Sonnet and
  2/2, 2/2, 6/6, 5/6 on Opus. First rounds on the merged board tree: Opus 11/11, Fable orchestrator 4/4.
- Group G (interventions, unnecessary requests, refused messages, nudges, parked minutes) is zero before and after: the short
  scenarios never trip the guards. The real-world refusals the user saw came from 4-worker teams plus a peer "lead dev"; no scenario
  reproduces that yet (candidate: a `bigteam` scenario, see docs/next-steps/plan.md D1).
- The playbook needed two rewrites: any "small tasks alone" or "tightly coupled" wording let Sonnet build a three-file app alone. The
  rule that worked is an action: "If the user asks for a team, spawn at least two workers before you write any file yourself."

## Open items, in order

1. **T9 deliver / stand by / retire** (docs/looping-plan.md section 3.2 and task T9, with the corrections in docs/next-steps/plan.md
   section 2: board items carry an optional `check` command, "done" shows as claimed until it ran green, `deliver` bounces unchecked
   items, `deliver.verified` is a gate the server runs). A session for it was proposed and started on 2026-11-04 but never received
   its brief: Claude Desktop wanted the user to click **Trust repository** in that session first. Start it again once that is done.
2. **Stale agent worktrees**: 18 registered (about 30 directories) under `.claude/worktrees/agent-*`, all clean and merged. The cleanup
   session (`local_e501f68d-9cbc-4a66-a811-f61ad29226c6`, "Remove the stale merged agent worktrees safely") was stopped before it
   removed anything. Its brief is the safe procedure: remove junction entries with `cmd /c rmdir` first (some worktrees' `node_modules`
   is a junction into the main checkout, which is how the main checkout got emptied on 2026-10-31), then `git worktree remove`, then
   `git branch -d`, checking `C:\agent-console\server\src` and `node_modules\@console` after each one.
3. **T6 governor** (docs/autonomy-plan.md) and **T10–T13** (docs/looping-plan.md), then **phases A–D** of docs/next-steps/plan.md
   (A1 live "now" line, A2 worktree per worker + Changes tab, A3 needs-you tier and exception chips, A4 requests with a default and an
   auto-decide timer; B gates and the artifact-grounded evaluator; C team memory, plan card, per-worker budgets; D eval rigour).
4. The `team` scenario's `waited` criterion still catches Opus telling the user the app is done while a worker is running (1 of 5 runs):
   a playbook line or a console nudge ("a worker is still running") is the cheap fix.

## The user's standing instructions from 2026-11-04

- No more cloud sessions for now ("leave cloud sessions do stuff locally"); the $250 cloud credits expire 2026-11-05.
- Hard cutoff at 96% of the weekly window is in the app (T2); the harness lifts it with `CONSOLE_WEEKLY_CUTOFF=1` only for rounds meant
  to use the whole window.
- Agents must think for themselves: no micro-management, natural team sizing, questions only when irreversible, expensive or
  goal-changing. Milestones must not make agents linear: work loops (board, deliver, stand by), see docs/looping-plan.md.
- Everything was stopped at the end of the window on the user's instruction; nothing is running.

## Harness lessons (also in docs/evals/autonomy.md)

Give parallel invocations their own `EVAL_SERVER_PORT` / `EVAL_WEB_PORT` (a shared port lets one teardown kill the others' server);
run `npm test` alone (5 s timeouts flake under load); each invocation now gets a unique run folder even within the same second;
`page.evaluate` callbacks must not contain named inner functions (tsx's `__name` helper does not exist in the page).
