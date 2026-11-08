# Handoff (2026-11-09, after cycles 1 and 2 of the improvement loop)

For the session that picks this up. Read CLAUDE.md first, then this file, then docs/cycle3-plan.md.

## The working mode (set by the user on 2026-11-08)

A continuous loop: research several approaches per goal, build each behind its own setting (the user turns things off in the
Settings pane, never by being asked), measure on the eval harness mini projects with an Opus 5.5 orchestrator and Sonnet 5.5
workers, flip the winners to defaults, record the losers with numbers, write the next plan and start it in the same session.
Plans are executed, not just written. Goals in order: fewer tokens, equal or higher quality, agent structures more reliable
than Claude Code's own agent teams.

## Where the code stands

- `master`, local commits after `23f8fdf`: `cea7c4c` (cycle-1 decisions and the cycle-2 plan), `e2d4300` (the cycle-2
  build), `80cc121` (kind hints, harness browser relaunch, offline recheck), `aefe575` (refusal text), then the wave-4 commit
  (fixes and default flips, see docs/evals/cycle2.md Decisions). Nothing is pushed.
- Suites at the cycle-2 build: 22 + 1130 + 14 + 428 + 562 tests; typecheck and build clean. `server/src/agent/process.test.ts`
  can flake under load (run it alone).
- Plans: docs/efficiency-plan.md (cycle 1), docs/cycle2-plan.md (cycle 2), docs/cycle3-plan.md (next). Measurements:
  docs/evals/efficiency.md (cycle 1), docs/evals/cycle2.md (cycle 2). Research: docs/next-steps/cycle2-tokens.md and
  cycle2-structures.md. docs/looping-plan.md section 7 maps the old T9–T13 onto the cycles.

## What the console does now (all behind settings)

- Lifecycle: `finish` retires every own worker; `team { retire }`; a parent's `message` to a retired worker revives it;
  roster reminders; idle-team nudge; stall rule and claim guard (on).
- Briefs and reports: `spawn` takes goal / owns / given / done / check / items / kind; the structured brief always reaches
  the worker; workers report under Done / Verified / Files / Open / For siblings; a missing Verified gets one bounce; file
  claims are checked on disk (typed report on).
- Gates: the brief's `check` runs when the worker reports (one bounce on red) and `gateCommand` on `finish` (gate=report
  on; report+finish needs a command). The gate prefers Git Bash's sh; the workspace gets a package.json so Node does not
  inherit the repo's module type.
- Ownership: a PreToolUse hook denies writes outside `spawn.owns` (block on). Kinds: review (read-only, PASS/FIX) and tests
  (owns tests/, its Check command becomes the gate) behind reviewWorkers / testWriter (off). `team { shapes: true }` behind
  teamShapes (off).
- Token levers: coordinator tool profile for orchestrators (on), worker cache 5m (on), board-auto (on), text-first checks
  (on), orchestrator cache TTL (1h), orchestrator effort and advisor (off), brief limit (off), caveman and rtk (off).

## What was measured (docs/evals/cycle2.md)

- Quality was at ceiling: every arm passed the app check on `team` and `team-shared` (two "failures" were a harness browser
  crash, fixed, both apps pass on recheck). So cycle 2 ranks levers by direct effect only.
- Verified mechanisms: orchestrator TTL 5m moves every write to the cheap bucket (−$0.055/run) but a real pause costs a cold
  rewrite, so 1h stays; board-auto −1 solo turn/run; text-first halves screenshots; the gate and the hook fire; the claim
  guard fired once; a reviewer spawns when the schema says what it is.
- Not shown: brief limit (counts only `task`), effort-low (harness pinned effort), advisor (never called), caveman, rtk.
- Sonnet orchestrator: about 60% cheaper per run, every app built, 3 of 15 runs called `finish` right after spawning (refused,
  then clean). This is cycle 3's first question, on scenarios that can fail.
- Found and fixed in the rounds: with briefSchema off the structured fields were dropped (12 of 24 Opus runs got a thin brief);
  file claims flagged Bash-written files; every red gate was cmd.exe quoting or the repo's `"type":"module"`.

## Open items, in order

1. Run cycle 3 (docs/cycle3-plan.md): harness scenarios that fail at baseline (`kanban`, `fixit`, `bugfix`), then the
   Sonnet-orchestrator decision at n≥5, verifiers on `fixit`, shape C on `bugfix`, the three untested levers.
2. Push `master` once the user wants it on GitHub (private repo `Mostista/agent-console`).
3. Stale agent worktrees under `.claude/worktrees/agent-*` (see the 2026-11-04 handoff in git history for the safe removal
   order: junction entries first with `cmd /c rmdir`, then `git worktree remove`, then `git branch -d`).
4. docs/next-steps/plan.md phases A–D (live "now" line, worktree per worker, needs-you tier, requests with a default, team
   memory, plan card) are still the UI backlog; cycle 2's plan deliberately built gates and briefs first.

## Harness lessons

Give parallel invocations their own `EVAL_SERVER_PORT` / `EVAL_WEB_PORT` and expect them to share `/tmp` and any fixed app
port (cycle 3 H1 gives each run a private scratch dir); run `npm test` alone; the third run of a round used to inherit a dead
Chrome (fixed: relaunch and retry, `FAIL (harness)` when it still crashes; `npx tsx evals/subagents/recheck.ts <run folder>`
re-judges a saved app); `--rescore` fills new metrics for old rounds; `--revisit-delay <min>` makes `revisit` wait for real;
arm files live in evals/arms/ and are typed against Settings; the rtk hook needs `RTK_PATH` for a server that cannot see
winget's Links folder; per-run USD varies ±20% between identical baselines, so judge levers by their direct effect.
