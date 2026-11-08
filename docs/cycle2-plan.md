# Cycle 2 plan: fewer tokens, checked quality, team structures that hold (2026-11-08)

Cycle 1 is docs/efficiency-plan.md with its measurements in docs/evals/efficiency.md. This plan is built from two research
passes, docs/next-steps/cycle2-tokens.md (11 token candidates, 10 do-not-retry) and docs/next-steps/cycle2-structures.md
(10 structural changes, 3 team shapes). The working mode is the one the user set: try many approaches at once, each behind its
own setting, measure on mini projects with an Opus 5.5 orchestrator and Sonnet 5.5 workers, keep the winners, then plan cycle 3.

## 1. What cycle 1 taught (inputs to this plan)

- Where a `team` run's money goes: output 46%, cache writes 40%, cache reads 12%. The Opus orchestrator is 64–70% of every run.
  Read-side levers (schemas, masking) can only touch the 12%. Writes and output are the targets.
- Per-run USD is noisy (two identical baselines: $0.540 vs $0.417). Every arm is judged by its **direct effect** on the mechanism
  it changes (prefix tokens, write tokens, solo turns, screenshots), with quality criteria as the gate, never by aggregate USD alone.
- Coordinator profile: −1,659 prefix tokens per orchestrator call (~4%), 3/3 quality. Worker TTL 5m: price-only, ~4%, no cold
  writes. Caveman: within noise (the text does reach workers). rtk: hook never ran in the first round; re-run in progress.
- Quality is already 3/3 on `team`, so `team` cannot show a quality gain. A harder scenario is needed to see structural effects.
- Agent-teams weaknesses to beat (structures.md §1): self-reported "done", no gates, plans waved through, parallel writers
  colliding, vague free-text briefs, leads doing the work themselves.

## 2. Settings added this cycle (all in the Settings pane, all off by default until measured)

| Setting | Type | Default | What it does |
|---|---|---|---|
| `orchestratorCacheTtl` | `'1h' \| '5m'` | `'1h'` | `CLAUDE_CODE_PROMPT_CACHE_TTL=5m` for top-level agents too (tokens #1) |
| `orchestratorEffort` | `'default' \| 'low' \| 'medium'` | `'default'` | `--effort` for top-level agents whose config has none (tokens #7) |
| `orchestratorAdvisor` | `'off' \| 'opus'` | `'off'` | Opus advisor for a Sonnet orchestrator, if the CLI exposes it headless (tokens #3) |
| `boardAuto` | boolean | false | `spawn { items }` sets owner and `doing`; `finish` closes; no solo board turns (tokens #4) |
| `textFirstChecks` | boolean | false | Playbook: check the app with text or DOM first, at most one small screenshot (tokens #5) |
| `briefLimit` | number, 0 = off | 0 | Soft cap on `spawn.task` chars; the spawn reply says "brief was N chars" over the cap (tokens #6) |
| `briefSchema` | boolean | false | `spawn` takes `goal/owns/given/done/check`; workers report under five headings, parsed and checked (structures #2) |
| `gate` | `'off' \| 'report' \| 'report+finish'` | `'off'` | Runs the brief's `check` on report (one bounce if red) and `gateCommand` on finish (structures #1) |
| `gateCommand` | string | `''` | Team-level command run on `finish` when `gate` is `report+finish` |
| `ownership` | `'off' \| 'warn' \| 'block'` | `'off'` | PreToolUse hook on Write/Edit: a write outside `spawn.owns` warns or is denied (structures #3) |
| `reviewWorkers` | boolean | false | `spawn { kind: 'review' }`: read-only reviewer, PASS/FIX with ≤5 findings (structures #4) |
| `testWriter` | boolean | false | `spawn { kind: 'tests' }`: writes an acceptance script from brief and contract only (structures #9) |
| `stallRule` | boolean | false | Two orchestrator turns with no board, file or worker change → one nudge (structures #7) |
| `claimGuard` | boolean | false | Orchestrator chat claiming done while a worker is working → one nudge (structures #7) |
| `teamShapes` | boolean | false | `team { shapes: true }` returns the three shapes; playbook gets a pointer to them (structures #3, #8) |

Rule for defaults, unchanged from cycle 1: flip a default only when the quality criteria hold on every arm run and the direct
effect is ≥5% of the run, or the change fixes a measured quality miss. Zero-risk price levers (TTL) flip on the price proof alone.

## 3. Builders

Every builder: Sonnet 5.5 unless noted, works in `C:\agent-console` on `master`, owns only the files listed, commits nothing,
switches no branch, runs `npm run typecheck` and `npm test -w <package>` for its packages, and reports the files touched plus the
test counts. Tests are required for every parser and state change. Live CLI tests: `claude-haiku-5-5`, trivial prompts, ≤20 runs.
Rebuild `shared` and `console-mcp` dist after editing them.

### S0 Settings scaffold (first, alone)

Adds every setting of §2 with validation, storage, the manager's `getSettings`/`updateSettings`, the Settings pane sections
("Team", "Token savers", new "Quality gates"), the e2e fixture, and tests. No behaviour. Also flips the `workerCacheTtl` default
to `'5m'` (cycle-1 decision: price-only effect, no cold writes in 18 runs).
Files: `shared/src/api.ts`, `server/src/validate.ts`, `server/src/agent/manager.ts` (settings methods only),
`server/src/agent/token-levers.test.ts`, `web/src/components/GlobalSettings.tsx`, `web/e2e/settings.ts`, `web/src/state/store.ts`
if the Settings type is mirrored there. ~150 lines.

### Wave 1 (parallel after S0, disjoint files)

- **T-A Orchestrator launch levers** (tokens #1, #3, #7). `launch.ts`: `LaunchLevers.orchestratorCacheTtl` → env for top-level
  agents; `orchestratorEffort` → `--effort` when the config has none; `orchestratorAdvisor`: check `claude --help` and the
  settings-file schema for an advisor option; wire it if it exists headless, otherwise record "not available in 2.1.285" in
  docs/token-tools.md and give the setting a "(not available)" status like `tokenToolsStatus.rtk`. `manager.ts` lever
  assembly (~l.385 and the launch call). `evals/subagents/tokens.ts`: `wakeTurnTokens` (cache writes on the first call after a
  gap ≥ TTL) and advisor `modelUsage` if present. Arms: `evals/arms/ttl-all-5m.json`, `effort-low.json`, `advisor.json`.
  Files: `server/src/agent/launch.ts`, `launch.test.ts`, `manager.ts` (launch section only), `evals/subagents/tokens.ts`
  (computation only), `evals/arms/*.json`, `docs/token-tools.md`. ~120 lines.
- **T-B Gate, brief schema, typed report, board-auto** (structures #1, #2; tokens #4, #6). `spawn` gains optional `goal`, `owns`,
  `given`, `done`, `check`, `items`, `kind` (kind is parsed here, used by T-E); the server renders a fixed-layout brief when
  `briefSchema` is on, else the old `task`. Worker note v3 (≤80 words) asks for **Done / Verified / Files / Open / For siblings**;
  `parseReport` checks Files against the worker's real Write/Edit events ("claimed but not written: x.js"), bounces a missing
  Verified once, shows For-siblings lines to the parent first. New `server/src/console/gate.ts`: runs `check` in the work dir
  (60 s timeout, last 20 lines, ERROR lines first), appends `gate: <cmd> exit N` to `[result from X]`, one bounce on red; on
  `finish`, runs `gateCommand` when `gate` is `report+finish` and refuses with the output when red (counts as a guard catch).
  `boardAuto`: `spawn.items` sets owner and `doing`; `finish` closes open items (it already does). `briefLimit`: soft note in the
  spawn reply. Pure functions in `subagent.ts`/`gate.ts`/`board.ts`, thin wiring in `service.ts`.
  Files: `console-mcp/src/server.ts`, `server/src/agent/subagent.ts`, `server/src/console/{gate.ts,service.ts,board.ts}` and
  their tests. ~550 lines. The biggest task; it may run 2–3 hours.
- **T-C Playbook, shapes, nudges (pure parts)** (structures #7, #8; tokens #5). `roles.ts`: the team-size rule (always), the
  text-first sentence behind `textFirstChecks`, a one-line pointer to `team { shapes: true }` behind `teamShapes`. New
  `server/src/console/shapes.ts` with the three shapes as text (A solo + verifier, B contract squad, C scouts then one writer),
  from structures.md §3, trimmed to ≤120 words each. `nudges.ts`: pure `stallCheck(turnSummary[])` and
  `claimCheck(text, roster)` with tests; **no wiring into service.ts** (T-E does that). Playbook token count re-measured and
  recorded in docs/evals/tokens.md §2b.
  Files: `server/src/agent/roles.ts`, `roles.test.ts`, `server/src/console/shapes.ts`, `shapes.test.ts`, `nudges.ts`,
  `nudges.test.ts`, `docs/evals/tokens.md`. ~200 lines.
- **T-F Harness: harder scenario and new metrics**. Scenario `team-shared`: a notes app with tags, a tag filter, CSV import and
  CSV export over one shared store; requirements include an import → filter → export round trip checked in the browser
  interaction, and the user is away. Metrics `writeConflicts` (two agents wrote the same file within a run), `claimedNotWritten`
  (from the typed report when present), `soloBoardTurns`, `screenshots` per run, `verificationSteps` per worker.
  `--revisit-delay <min>` for `revisit` (real wait before the change request). Arms files for every §2 setting. The tokens
  report gains a per-agent write/read/output split like §0 of cycle2-tokens.md.
  Files: `evals/subagents/{scenarios.ts,interaction.ts,metrics.ts,score.ts,revisit.ts,args.ts,cli.ts}`, `evals/subagents/tokens.ts`
  (report rendering only; T-A owns the `wakeTurnTokens` computation and goes first on that file), `evals/arms/*.json`,
  `docs/evals/metrics.md`. ~350 lines.

### Wave 2 (after wave 1 lands)

- **T-D File ownership** (structures #3). New `server/hooks/owns-guard-hook.mjs` (PreToolUse on Write/Edit; reads
  `CONSOLE_OWNS` JSON list; `warn` prints a stderr line the worker sees, `block` exits 2 with "owned by <name>: message your
  parent"). `launch.ts` per-agent settings file adds the hook when `ownership` is on and the agent has `owns`. The orchestrator
  playbook (behind `ownership`): "own the shared files, write the skeleton first, then spawn". The server counts denied writes
  per agent and shows them in the `[result from]` line. Files: `server/hooks/`, `launch.ts`, `launch.test.ts`, `roles.ts`
  (one line), `manager.ts` spawn path. ~250 lines.
- **T-E Reviewer and test-writer kinds, guard wiring** (structures #4, #9, #7). `spawn { kind: 'review' }` → `--tools
  Read,Glob,Grep,Bash`, review prompt (PASS/FIX, ≤5 findings tied to requirements, skip style), brief never includes a
  builder transcript. `spawn { kind: 'tests' }` → owns `tests/`, writes an acceptance script from brief and contract, reports
  the command; when `gate` is on and `gateCommand` is empty the server adopts that command. Wire T-C's `stallCheck`/`claimCheck`
  into `service.ts` behind `stallRule`/`claimGuard`, one nudge each per rate-limit window. Files: `subagent.ts`, `launch.ts`
  (`REVIEW_TOOLS`), `service.ts`, tests. ~300 lines.

### Wave 3: measurement (run by the orchestrating session)

All rounds: Opus 5.5 orchestrator, Sonnet 5.5 workers, 3 runs per arm, each invocation on its own `EVAL_SERVER_PORT`/`EVAL_WEB_PORT`,
logs in `.tmp/ab/`, one fresh baseline per block to know the noise.

| Block | Arms | Scenarios | Decides |
|---|---|---|---|
| A price | `ttl-all-5m`, `effort-low`, (`advisor` if available) | `team`, `revisit --revisit-delay 6` | `orchestratorCacheTtl`, `orchestratorEffort` defaults; cold-wake cost |
| B model | `--orchestrator sonnet` plain, sonnet + advisor | `team`, `team-shared`, n≥5 | whether Sonnet can lead with the gates on |
| C diet | `board-auto`, `textcheck`, `brief` | `team`, `revisit` | the three diet defaults, by solo turns, screenshots, brief chars |
| D structure | baseline, `+gate`, `+gate+brief`, `+gate+brief+owns`, `+all+review` | `team-shared` | which structures raise quality on the harder scenario and what they cost |
| E guards | `stall+claim` | `team` (the `waited` miss), `revisit` | `stallRule`, `claimGuard` defaults |

Decisions go in docs/evals/cycle2.md (arms, folders, direct effects, verdicts), defaults flip in S0's files, docs/HANDOFF.md is
rewritten, and docs/cycle3-plan.md is written from the gaps and started at once.

## 4. Not in this cycle, and why

- Artifact-grounded evaluator (structures #5): 20–40k tokens per run and a small gain once a gate exists; wait for block D.
- Observation masking (tokens #11): no headless knob, ~0% at 25k context.
- Schema trimming (tokens #10): <0.5%.
- Third-party repos beyond cycle 1's four: single-run vendor numbers only, several with licence or sign-in limits (tokens.md §2).
- Best-of-N, multi-round evaluator loops, transcript-reading judges, an integrator role: ruled out by the evidence in structures.md.
