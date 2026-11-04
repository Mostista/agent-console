# Autonomy: interventions before and after T1 + T3 (docs/autonomy-plan.md T5)

**How to run the before/after.** The runs are local (the Max plan, behind the 96% weekly cutoff), about 12 in all. Before merging T1 (team-scoped guards and nudges) and T3 (the orchestrator playbook and the workers' `request`), check out `master` as it was before them, start nothing by hand (the harness starts its own server on a free port), and run `npm run eval:subagents -- --scenarios team,followup,tip --orchestrator sonnet --runs 3`; the run folder it prints (`evals/.runs/<timestamp>`) is the "before". Merge T1 and T3, run the same command again for the "after". Then `npm run eval:subagents -- --scoreboard <after-folder> --prev <before-folder> --out docs/evals/autonomy-scoreboard.md` writes every group with the before in brackets, and the group G table of that file (user interventions, unnecessary requests, refused messages, nudges, minutes parked) is what the table below summarises: copy its `team`, `followup` and `tip` rows here, one line per scenario, with the pass rate of `autonomous` (team) from each folder's `summary.md`. Old run folders can be rescored for group G with `-- --rescore <folder>`: the metric reads only stored data (inbox, user log, transcripts), so earlier rounds give a "before" too, without a live run. The `team` scenario holds the run open for 15 minutes while a request is unanswered (its user is away) and times out at 20, so budget about an hour for three runs of it in the worst case.

## Before / after (local runs of 2026-11-04; the scoreboard behind it is [autonomy-scoreboard.md](autonomy-scoreboard.md))

| scenario | interventions before | after | unnecessary requests before | after | refused messages before | after | nudges after | minutes parked before | after | `autonomous` pass after |
|---|---|---|---|---|---|---|---|---|---|---|
| team | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.0 | 5/5 Sonnet, 5/5 Opus |
| followup | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.0 | (not scored: single agent) |
| tip | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0.0 | 0.0 | (not scored) |

Targets: 0 interventions on app tasks, 0 refused messages (docs/evals/metrics.md, group G).

Before: `evals/.runs/20261104-150319` (team/followup/tip x3, Sonnet). After: the clean rounds with the final playbook listed in the
scoreboard header (Sonnet `153013`, `153031`, `152247`, `153746`; Opus `153013-2`, `153029`, `153633`, `153629`, `151752`), 40 runs.
Group G is zero on both sides: these scenarios never trip the guards (see the run log), so the before/after that matters is the
behaviour the group G metrics cannot see: **team spawned 1/3 before, 5/5 after on Sonnet (5/5 on Opus); app check 0/3 before, 5/5 after;
ALL 0/9 before (the `waited` bug), 18/19 after on Sonnet and 19/21 on Opus.**

## Run log (2026-11-04, local, Sonnet 5.5 orchestrator unless noted)

**Before** (master at T5 merged, T1–T4 not yet; folder `evals/.runs/20261104-150319`, team/followup/tip x3): group G was already
0 / 0 / 0 / 0 / 0.0 min on every scenario. The short scenarios never trip the guards: the real-world refusals the user saw came from a
4-worker team plus a "lead dev" peer, which only `team` approaches. What the before run did show: `team` spawned a team in 1 of 3 runs and
the app check passed in 0 of 3; every run failed the `waited` criterion because the finish hook now ends the turn at the `finish` call with
no closing text (fixed the same day: an accepted `finish` after the last result counts as the answer, evals/subagents/score.ts).

**After, round 1** (T1–T4 merged; `evals/.runs/20261104-151456`, team x3): the playbook's "do small tasks alone" and "none for tightly
coupled work" made Sonnet build the three-piece app alone in 3 of 3 runs ("I'll build this myself, since it's three tightly coupled small
files"), skip the browser check, and ship without a reachable settings page: spawned 0/3, app 0/3. Playbook changed: an app with several
files or pages is several pieces; alone only on a one-file task; check the deliverable the way the user will use it.

**After, round 2** (`evals/.runs/20261104-151854`, team x3): still 0/3 spawned with the softer wording ("three small, tightly coupled
files don't need a team"). The "tightly coupled" clause was the escape hatch: removed, and the team rule became an action: "If the user
asks for a team, spawn at least two workers before you write any file yourself."

**Opus, same playbook** (`evals/.runs/20261104-151752`, pomodoro/palette x2): 3 of 4 ALL, apps 4/4, two workers each; the miss is a
palette run whose server was torn down by a parallel harness invocation (see below).

**After, final playbook** (`If the user asks for a team, spawn at least two workers before you write any file yourself`; T8 not yet
merged). Sonnet: team spawned 5/5 and ALL 5/5 (`153013` x3, `153031` x2) with the fixed settings check; followup 4/5, tip 3/3,
palette 4/4, pomodoro 2/2 (`152247`, `153746`). Opus: team ALL 4/5 with app 5/5 (`153013-2`, `153629`; the miss is `waited`: the
orchestrator told the user the app was done while the CSV worker was still running), followup 2/2, tip 2/2, pomodoro 6/6, palette 5/6
(`153029`, `153633`, `151752`). Group G stayed at zero everywhere. The round right after the playbook change (`152245`, team x3 Sonnet)
spawned 3/3 but scored app 0/3: a harness bug, not the agents (the settings-page check used a named inner function inside
`page.evaluate`, which tsx compiles with a `__name` helper that does not exist in the page; fixed the same day and re-run as `153013`).

**What the scoreboard ranks worst** (40 runs): console round trip p95 up to 8 s, which is the six harness servers plus Chrome sharing
one machine during these rounds, not the server; verification steps per worker 0.5 (workers rarely check their own piece: the gate
command in docs/next-steps/plan.md B1 is the fix); worker result used 87% (target 95%).

**Excluded as contaminated.** Rounds that shared port 4950 (`151457`, `151459`, `151502`, `152031`, `152908`): each teardown killed the
others' server, so most of their runs errored. `151854` holds the round-2 Sonnet transcripts, but its results.json was overwritten by an
Opus team x2 round that started in the same second (the unique-folder fix came after).

**First rounds on the merged tree (T1–T5 + T7 cleanup + T8 board, 16:45–16:55).** Opus: team 3/3 (`154300`), followup/tip/pomodoro/palette
8/8 (`154303`); the orchestrators used the new `board` tool in every team run. Fable 5.1 as orchestrator (the harness now accepts
`--orchestrator fable`): team 2/2 and pomodoro 2/2 (`154307`), at about 330k tokens per run against 245k for Opus and 190k for Sonnet.
Group G zero throughout.

**Harness notes from today.** (1) Parallel invocations share the default server port 4950: one invocation's teardown kills the others'
server ("run error: fetch failed", `name_taken` 409s on the next start). Give each invocation `EVAL_SERVER_PORT` / `EVAL_WEB_PORT`.
(2) The weekly cutoff (T2, default 96%) applies inside the harness's server too; `CONSOLE_WEEKLY_CUTOFF=1` lifts it for runs that are
meant to use the whole window. (3) Four parallel invocations plus the test suite make 5-second test timeouts flaky; run the suite alone. (4) The harness imports
`@console/shared` and the agents start `console-mcp` from `dist`: after merging a branch that touches either, rebuild both before the next
round (two rounds died at import on the T8 merge). (5) `--orchestrator fable` maps to `claude-fable-5-1` (list price in tokens.ts).
