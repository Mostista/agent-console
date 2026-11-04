# Autonomy: interventions before and after T1 + T3 (docs/autonomy-plan.md T5)

**How to run the before/after.** The runs are local (the Max plan, behind the 96% weekly cutoff), about 12 in all. Before merging T1 (team-scoped guards and nudges) and T3 (the orchestrator playbook and the workers' `request`), check out `master` as it was before them, start nothing by hand (the harness starts its own server on a free port), and run `npm run eval:subagents -- --scenarios team,followup,tip --orchestrator sonnet --runs 3`; the run folder it prints (`evals/.runs/<timestamp>`) is the "before". Merge T1 and T3, run the same command again for the "after". Then `npm run eval:subagents -- --scoreboard <after-folder> --prev <before-folder> --out docs/evals/autonomy-scoreboard.md` writes every group with the before in brackets, and the group G table of that file (user interventions, unnecessary requests, refused messages, nudges, minutes parked) is what the table below summarises: copy its `team`, `followup` and `tip` rows here, one line per scenario, with the pass rate of `autonomous` (team) from each folder's `summary.md`. Old run folders can be rescored for group G with `-- --rescore <folder>`: the metric reads only stored data (inbox, user log, transcripts), so earlier rounds give a "before" too, without a live run. The `team` scenario holds the run open for 15 minutes while a request is unanswered (its user is away) and times out at 20, so budget about an hour for three runs of it in the worst case.

## Before / after (to be filled in from the local runs)

| scenario | interventions before | after | unnecessary requests before | after | refused messages before | after | nudges after | minutes parked before | after | `autonomous` pass after |
|---|---|---|---|---|---|---|---|---|---|---|
| team | | | | | | | | | | |
| followup | | | | | | | | | | |
| tip | | | | | | | | | | |

Targets: 0 interventions on app tasks, 0 refused messages (docs/evals/metrics.md, group G).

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

**Harness notes from today.** (1) Parallel invocations share the default server port 4950: one invocation's teardown kills the others'
server ("run error: fetch failed", `name_taken` 409s on the next start). Give each invocation `EVAL_SERVER_PORT` / `EVAL_WEB_PORT`.
(2) The weekly cutoff (T2, default 96%) applies inside the harness's server too; `CONSOLE_WEEKLY_CUTOFF=1` lifts it for runs that are
meant to use the whole window. (3) Four parallel invocations plus the test suite make 5-second test timeouts flaky; run the suite alone.
