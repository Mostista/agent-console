# Autonomy: interventions before and after T1 + T3 (docs/autonomy-plan.md T5)

**How to run the before/after.** The runs are local (the Max plan, behind the 96% weekly cutoff), about 12 in all. Before merging T1 (team-scoped guards and nudges) and T3 (the orchestrator playbook and the workers' `request`), check out `master` as it was before them, start nothing by hand (the harness starts its own server on a free port), and run `npm run eval:subagents -- --scenarios team,followup,tip --orchestrator sonnet --runs 3`; the run folder it prints (`evals/.runs/<timestamp>`) is the "before". Merge T1 and T3, run the same command again for the "after". Then `npm run eval:subagents -- --scoreboard <after-folder> --prev <before-folder> --out docs/evals/autonomy-scoreboard.md` writes every group with the before in brackets, and the group G table of that file (user interventions, unnecessary requests, refused messages, nudges, minutes parked) is what the table below summarises: copy its `team`, `followup` and `tip` rows here, one line per scenario, with the pass rate of `autonomous` (team) from each folder's `summary.md`. Old run folders can be rescored for group G with `-- --rescore <folder>`: the metric reads only stored data (inbox, user log, transcripts), so earlier rounds give a "before" too, without a live run. The `team` scenario holds the run open for 15 minutes while a request is unanswered (its user is away) and times out at 20, so budget about an hour for three runs of it in the worst case.

## Before / after (to be filled in from the local runs)

| scenario | interventions before | after | unnecessary requests before | after | refused messages before | after | nudges after | minutes parked before | after | `autonomous` pass after |
|---|---|---|---|---|---|---|---|---|---|---|
| team | | | | | | | | | | |
| followup | | | | | | | | | | |
| tip | | | | | | | | | | |

Targets: 0 interventions on app tasks, 0 refused messages (docs/evals/metrics.md, group G).
