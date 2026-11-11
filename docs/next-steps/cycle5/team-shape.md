# Team shape: how many workers for a fixed amount of work

Cycle 5 analysis, read-only, from stored eval runs. Scripts: `.tmp/c5/shape/extract.py` (transcripts, CLI logs, tokens.json into `data.json`), `analyze.py` (tables below), `heredoc.py` (Bash write failures by size), `diag.py` (fit diagnostics).

Data: 48 runs. 47 used a team. 143 workers. Folders: 20261110-170549 (multi-N-team, Sonnet workers), 20261110-170546 (multi-N with open structure; 2 of its Sonnet-orchestrated workers were Haiku, and in one run the orchestrator built both apps alone), 20261111-153640 (Sonnet workers), 20261111-153643 (Haiku workers) and 20261111-153647 (Sonnet workers at low effort). The orchestrator is Sonnet 5.5 in every run. USD is the CLI's own cost from tokens.json. It is split over an agent's API calls in proportion to list price, the same way `evals/subagents/tokens.ts` does it. App size is the character count of the final files in `work/<app>/`, all files together.

## Answer in short

- **Split.** In all 47 team runs every spawn happened in the orchestrator's first turn: all at once, spread 2 to 11 s. Kanban got its own worker in 43 of 47 runs. The small apps (tip, pomodoro, palette, todo, dice) were bundled 2 to 5 per worker. Mean workers: Sonnet 2.6 for 4 apps and 3.25 for 8; Haiku 3 and 4; low effort 3 and 3; open structure 3 and 4.
- **Fixed cost per Sonnet worker** comes out two ways:
  - Direct accounting: $0.016. That is the input side of the first call, which reads the shared prefix from cache and writes the brief ($0.004), plus the report call ($0.013, about 620 output tokens).
  - Regression intercept over the 28 workers without a rewrite: -$0.003 ± 0.004.
  - The truth is between 0 and $0.016. Low effort gives $0.012 to $0.016. Haiku gives $0.001.
- **Marginal cost per app.** It is proportional to app size: $0.0088 ± 0.0006 per 1,000 chars for Sonnet (R² 0.90), $0.0058 for low effort and $0.0005 for Haiku. The mean app sizes give:

  | | kanban | list | expenses | tip | palette | todo | pomodoro | dice |
  |---|---|---|---|---|---|---|---|---|
  | Sonnet cost per app | ≈ $0.069 | ≈ $0.043 | ≈ $0.040 | ≈ $0.020 | ≈ $0.020 | ≈ $0.018 | ≈ $0.015 | ≈ $0.011 |

- **Does the k-th app in one worker cost more?** No, not materially.
  - Model B's extra-app term: +$0.0032 ± 0.0014 per extra app for Sonnet (28 workers, 15 runs), +$0.0007 ± 0.0008 for low effort, -$0.0003 ± 0.0003 for Haiku.
  - Call attribution, Sonnet cost per 1,000 chars of the 1st, 2nd, 3rd and 4th+ app: $0.0073, $0.0053, $0.0082 and $0.0058. There is no trend.
  - Context at the worker's last call grows from about 13.0k tokens (1 app) to 17 to 18k (4 to 5 apps). That is about +1.3k tokens per extra app, which costs a fraction of a cent at the cache-read price.
- **Orchestrator side.** Each extra worker costs the orchestrator $0.026 ± 0.006 (47 runs). Of that, the spawn call with the brief is $0.009 (+724 output tokens). The rest is one more wake-up turn to read the result, retire or check: +1.2 API calls, $0.016. The result text read is +920 chars. Brief chars grow by +940 per worker and +220 per app.
- **The biggest cost term is not shape. It is a failure of large Bash writes.**
  - Sonnet workers write their files in one Bash heredoc. Every heredoc of 7,000 or more characters failed (47 of 48) with "unexpected EOF while looking for matching quote". Below 7,000, 7 of 83 failed.
  - After a failure the worker writes everything again with Write. That costs +$0.054 ± 0.005 per such worker (model C, Sonnet).
  - Sonnet workers whose final files total at least 6k chars rewrote 25 of 36 times. Workers under 6k: 0 of 17. Kanban alone (7.8k) rewrote 16 of 19 times.
  - Haiku workers never hit it (0 of 37).
  - This is why the plain fit of all workers gives a negative fixed cost (-$0.039). It also explains why the 2 Sonnet runs with 4 workers on 8 apps ($0.365) were cheaper than the 6 runs with 3 workers ($0.445): 0.5 rewrites per run against 2.2.
- **Cheapest worker count.** Once rewrites are removed, cost always rises with workers. Each extra worker adds the orchestrator's $0.026 plus the worker's fixed cost of $0 to $0.016, so $0.026 to $0.042, and saves nothing on the work itself. Splitting buys only wall time. Predictions for Sonnet workers, model A, with the expected rewrite cost included:

  | apps | workers | predicted USD | predicted wall | measured |
  |---|---|---|---|---|
  | 4 | 1 | $0.18 to $0.21 | 122 s | |
  | 4 | 2 | $0.26 to $0.27 | 75 s | |
  | 4 | 3 | $0.25 to $0.27 | 69 s | |
  | 4 | 4 | $0.28 to $0.31 | 69 s | |
  | 4 | 2.6 (chosen) | | | $0.278, 71 s |
  | 8 | 1 | $0.24 to $0.30 | 184 s | |
  | 8 | 2 | $0.32 to $0.36 | 103 s | |
  | 8 | 3 | $0.40 to $0.42 | 76 s | |
  | 8 | 4 | $0.48 | 69 s | |
  | 8 | 8 | $0.46 to $0.54 | 69 s | |
  | 8 | 3.25 (chosen) | | | $0.425, 83 s |

  The cheapest is 1 worker. The scenario's "spawned" criterion expects 2 to 8, and 1 worker is outside the measured range. Among 2 or more workers, the cheapest is 2 for 8 apps, saving about $0.06 to $0.08 (15 to 20%) for about +25 s of wall time. For 4 apps, 2 and 3 workers are tied within the noise. With Haiku workers the orchestrator is about 84% of the run: 1 worker is predicted at $0.042 to $0.045 against $0.103 and $0.130 measured, and 2 workers at $0.069 and $0.072.
- **How solid it is.**
  - Worker slope m: tight. 28 clean Sonnet workers, R² 0.90, residual sd $0.007.
  - Worker fixed cost: not separable from zero by regression. The direct accounting says up to $0.016.
  - Orchestrator per-worker slope: ± 0.006, R² 0.60 on 47 runs. It rests only on 2 to 4 workers, so the 1-worker and 8-worker rows are extrapolations.
  - Run-level check, model A applied to each run's actual split: mean absolute error $0.047 on Sonnet runs (mean $0.32), $0.024 low effort, $0.012 Haiku.
  - Differences under about $0.03 between worker counts are inside the noise.
  - The rewrite term dominates every Sonnet prediction and has a threshold near 6 to 7k chars per write. A split that keeps every worker under 6k is cheaper than the table says, and one that pushes bundles over 7k is dearer.
- **The sizing wording today** (`server/src/agent/roles.ts`):
  - line 10, `TEAM_SIZE_RULE`: "One builder per disjoint file set, at most three for an app under ten files, at most one reviewer; never two workers on one file; sequential work gets one writer."
  - line 93: "You lead a team of workers: you plan and coordinate, they build."
  - line 94: "Size the team yourself from the task: one worker per independent piece (an app with several files or pages is several pieces); work alone only on a one-file task."
  - line 98: "team changes under three workers need no permission."

  Taken literally, line 94 gives at least one worker per app: 4 workers for 4 apps and 8 for 8, or more, since each app has 3 files. The orchestrator did not follow it: it bundled the small apps into 2 to 4 workers. That is still 1 to 2 more workers than the cheapest admissible split, which is 2 workers for both 4 and 8 apps, or 1 if one worker were allowed. The literal 8-worker split is predicted at $0.46 to $0.54 for Sonnet against $0.32 to $0.36 for 2 workers. For Haiku it is $0.23 against $0.07.

## Method notes

- Apps per worker come from the spawn brief's `owns` (paths or folder names). They were cross-checked against the app folders each worker actually wrote to: Write and Edit paths, plus Bash `cd <app>` and `<app>/` path segments in heredocs. Owns and writes agree in every run. Worker names renamed by the server (`kanban-2`) were matched to their brief by the name plus a `-N` suffix.
- "Rewrite" means the worker wrote more than 1.5 times the final size of its apps. heredoc.py shows the cause: a failed Bash heredoc, then the same files again with Write.
- Model A is USD = F + m × kch, fitted on workers without a rewrite. Model B adds c × (apps − 1). Model C fits all workers and adds a rewrite flag. Model D uses the directly measured F (prefix + report) and refits m through the origin.
- Predictions split the apps largest-first onto the least-loaded worker. Each worker adds the expected rewrite cost: the arm's rewrite rate for workers under or over 6k chars, times model C's r. The orchestrator uses the component model from section 3: prefix and finish as constants, then the spawn calls and the other calls fitted on workers and apps.
- Wall time is predicted as the orchestrator's first turn up to the last spawn (12 s) + the slowest worker's wall (Fw + mw × kch: Sonnet 20 s + 4.9 s per 1,000 chars, R² 0.27) + the last report to the end (10 s).


# Tables

## 1. Split per run

All spawns in every run happened in the orchestrator's first turn (before its first turn end), so "at once" everywhere; the column gives the spread between the first and last spawn call.

| folder | arm | scenario | run | workers | apps per worker | spawn spread s | orch wrote app code | run USD | outcome |
|---|---|---|---|---|---|---|---|---|---|
| 20261110-170549 | sonnet | multi-2-team | 1 | 2 | kanban; tip | 2 (at once) | - | 0.151 | pass |
| 20261110-170549 | sonnet | multi-2-team | 2 | 2 | kanban; tip | 2 (at once) | - | 0.192 | pass |
| 20261110-170549 | sonnet | multi-2-team | 3 | 2 | kanban; tip | 2 (at once) | - | 0.148 | pass |
| 20261110-170549 | sonnet | multi-4-team | 1 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.261 | pass |
| 20261110-170549 | sonnet | multi-4-team | 2 | 2 | list+pomodoro+tip; kanban | 4 (at once) | - | 0.291 | pass |
| 20261110-170549 | sonnet | multi-4-team | 3 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.292 | fail |
| 20261110-170549 | sonnet | multi-8-team | 1 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 7 (at once) | - | 0.424 | fail |
| 20261110-170549 | sonnet | multi-8-team | 2 | 3 | dice+palette+pomodoro+tip+todo; expenses+list; kanban | 8 (at once) | - | 0.548 | fail |
| 20261110-170549 | sonnet | multi-8-team | 3 | 3 | kanban+pomodoro+tip; list+palette+todo; dice+expenses | 7 (at once) | - | 0.455 | fail |
| 20261110-170546 | sonnet-open | multi-2 | 1 | 0 | (orchestrator built both itself) | 0 (none) | kanban 4919,tip 2138 | 0.058 | pass |
| 20261110-170546 | sonnet-open | multi-2 | 2 | 2 | kanban; tip | 2 (at once) | - | 0.218 | pass |
| 20261110-170546 | sonnet-open | multi-2 | 3 | 2 | kanban; tip | 2 (at once) | - | 0.216 | pass |
| 20261110-170546 | sonnet-open | multi-4 | 1 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.239 | pass |
| 20261110-170546 | sonnet-open | multi-4 | 2 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.377 | pass |
| 20261110-170546 | sonnet-open | multi-4 | 3 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.505 | pass |
| 20261110-170546 | sonnet-open | multi-8 | 1 | 4 | dice+palette+pomodoro+todo; expenses+tip; kanban; list | 11 (at once) | - | 0.703 | pass |
| 20261110-170546 | sonnet-open | multi-8 | 2 | 4 | dice+palette+pomodoro+tip+todo; expenses; kanban; list | 11 (at once) | - | 0.724 | fail |
| 20261110-170546 | sonnet-open | multi-8 | 3 | 4 | expenses+tip; dice+kanban; list+pomodoro; palette+todo | 9 (at once) | - | 0.481 | fail |
| 20261111-153640 | sonnet | multi-4-team | 1 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.279 | fail |
| 20261111-153640 | sonnet | multi-4-team | 2 | 2 | list+pomodoro+tip; kanban | 4 (at once) | - | 0.229 | fail |
| 20261111-153640 | sonnet | multi-4-team | 3 | 3 | pomodoro+tip; kanban; list | 4 (at once) | - | 0.252 | fail |
| 20261111-153640 | sonnet | multi-4-team | 4 | 3 | pomodoro+tip; kanban; list | 5 (at once) | kanban 2883 | 0.328 | fail |
| 20261111-153640 | sonnet | multi-4-team | 5 | 2 | list+pomodoro+tip; kanban | 4 (at once) | - | 0.292 | fail |
| 20261111-153640 | sonnet | multi-8-team | 1 | 4 | expenses+pomodoro+tip; dice+palette+todo; kanban; list | 7 (at once) | - | 0.401 | pass |
| 20261111-153640 | sonnet | multi-8-team | 2 | 3 | dice+palette+pomodoro+tip+todo; expenses+list; kanban | 8 (at once) | - | 0.519 | fail |
| 20261111-153640 | sonnet | multi-8-team | 3 | 4 | dice+palette+todo; kanban+tip; list+pomodoro; expenses | 10 (at once) | - | 0.330 | fail |
| 20261111-153640 | sonnet | multi-8-team | 4 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 6 (at once) | - | 0.310 | pass |
| 20261111-153640 | sonnet | multi-8-team | 5 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 7 (at once) | - | 0.414 | pass |
| 20261111-153643 | haiku | multi-4-team | 1 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.134 | pass |
| 20261111-153643 | haiku | multi-4-team | 2 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.101 | fail |
| 20261111-153643 | haiku | multi-4-team | 3 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.075 | fail |
| 20261111-153643 | haiku | multi-4-team | 4 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.097 | fail |
| 20261111-153643 | haiku | multi-4-team | 5 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.108 | pass |
| 20261111-153643 | haiku | multi-8-team | 1 | 4 | dice+palette+pomodoro+tip+todo; expenses; kanban; list | 10 (at once) | - | 0.144 | pass |
| 20261111-153643 | haiku | multi-8-team | 2 | 4 | dice+palette+pomodoro+tip+todo; expenses; kanban; list | 9 (at once) | - | 0.111 | pass |
| 20261111-153643 | haiku | multi-8-team | 3 | 4 | dice+palette+todo; expenses+pomodoro; list+tip; kanban | 11 (at once) | - | 0.121 | pass |
| 20261111-153643 | haiku | multi-8-team | 4 | 4 | dice+palette+pomodoro+todo; expenses+tip; kanban; list | 9 (at once) | - | 0.132 | fail |
| 20261111-153643 | haiku | multi-8-team | 5 | 4 | dice+palette+pomodoro+tip+todo; expenses; kanban; list | 9 (at once) | - | 0.141 | pass |
| 20261111-153647 | sonnet-low | multi-4-team | 1 | 3 | pomodoro+tip; kanban; list | 6 (at once) | - | 0.190 | fail |
| 20261111-153647 | sonnet-low | multi-4-team | 2 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.271 | pass |
| 20261111-153647 | sonnet-low | multi-4-team | 3 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.177 | fail |
| 20261111-153647 | sonnet-low | multi-4-team | 4 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.203 | pass |
| 20261111-153647 | sonnet-low | multi-4-team | 5 | 3 | pomodoro+tip; kanban; list | 5 (at once) | - | 0.250 | fail |
| 20261111-153647 | sonnet-low | multi-8-team | 1 | 3 | list+pomodoro+tip; expenses+palette+todo; dice+kanban | 6 (at once) | - | 0.367 | fail |
| 20261111-153647 | sonnet-low | multi-8-team | 2 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 8 (at once) | - | 0.423 | fail |
| 20261111-153647 | sonnet-low | multi-8-team | 3 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 6 (at once) | - | 0.296 | fail |
| 20261111-153647 | sonnet-low | multi-8-team | 4 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 7 (at once) | - | 0.278 | fail |
| 20261111-153647 | sonnet-low | multi-8-team | 5 | 3 | dice+expenses+palette+todo; list+pomodoro+tip; kanban | 6 (at once) | - | 0.287 | pass |

Workers chosen, mean (min-max), per arm and app count:

| arm | apps | runs | workers mean | min | max |
|---|---|---|---|---|---|
| haiku | 4 | 5 | 3.00 | 3 | 3 |
| haiku | 8 | 5 | 4.00 | 4 | 4 |
| sonnet | 2 | 3 | 2.00 | 2 | 2 |
| sonnet | 4 | 8 | 2.62 | 2 | 3 |
| sonnet | 8 | 8 | 3.25 | 3 | 4 |
| sonnet-low | 4 | 5 | 3.00 | 3 | 3 |
| sonnet-low | 8 | 5 | 3.00 | 3 | 3 |
| sonnet-open | 2 | 3 | 1.33 | 0 | 2 |
| sonnet-open | 4 | 3 | 3.00 | 3 | 3 |
| sonnet-open | 8 | 3 | 4.00 | 4 | 4 |

## App sizes (final files, chars, all three files)

| app | sonnet | sonnet-open | haiku | sonnet-low |
|---|---|---|---|---|
| kanban | 7.8k (sd 0.6, n 19) | 8.5k (sd 1.8, n 9) | 10.8k (sd 1.2, n 10) | 6.2k (sd 1.2, n 10) |
| tip | 2.3k (sd 0.8, n 19) | 3.0k (sd 1.7, n 9) | 2.8k (sd 0.6, n 10) | 1.6k (sd 0.3, n 10) |
| list | 4.9k (sd 0.6, n 16) | 5.3k (sd 0.6, n 6) | 6.4k (sd 0.5, n 10) | 4.2k (sd 0.6, n 10) |
| pomodoro | 1.7k (sd 0.3, n 16) | 1.8k (sd 0.3, n 6) | 2.2k (sd 0.3, n 10) | 1.4k (sd 0.2, n 10) |
| expenses | 4.5k (sd 0.4, n 8) | 5.6k (sd 1.2, n 3) | 7.4k (sd 0.6, n 5) | 3.4k (sd 0.2, n 5) |
| palette | 2.3k (sd 0.3, n 8) | 2.9k (sd 0.5, n 3) | 2.7k (sd 0.2, n 5) | 1.7k (sd 0.1, n 5) |
| todo | 2.1k (sd 0.1, n 8) | 2.6k (sd 0.2, n 3) | 2.8k (sd 0.3, n 5) | 1.7k (sd 0.0, n 5) |
| dice | 1.2k (sd 0.1, n 8) | 1.3k (sd 0.1, n 3) | 1.5k (sd 0.1, n 5) | 1.1k (sd 0.1, n 5) |

## 2. Per worker

kch = final chars of the apps it owns (thousands). wrote = chars it wrote in Write/Edit/heredoc calls (thousands); rewrite = wrote > 1.5 x kch (a failed first write, usually a broken Bash heredoc, then the same files again). ctx = context tokens at its last API call. wall = first to last transcript item.

| arm | run | worker | apps | kch | wrote | rewrite | USD | out tok | API calls | cache read | ctx last | wall s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet | multi-2-team/1 | kanban-2 | kanban | 7.3 | 7.3 |  | 0.0592 | 4066 | 4 | 33092 | 11451 | 36 |
| sonnet | multi-2-team/1 | tip | tip | 4.1 | 4.3 |  | 0.0327 | 2306 | 2 | 14077 | 9443 | 19 |
| sonnet | multi-2-team/2 | kanban-3 | kanban | 7.4 | 14.9 | yes | 0.1033 | 7361 | 4 | 34878 | 14828 | 42 |
| sonnet | multi-2-team/2 | tip-2 | tip | 3.5 | 3.6 |  | 0.0288 | 1983 | 2 | 14068 | 9157 | 16 |
| sonnet | multi-2-team/3 | kanban-builder | kanban | 7.2 | 7.2 |  | 0.0603 | 4185 | 3 | 20934 | 11423 | 32 |
| sonnet | multi-2-team/3 | tip-builder | tip | 3.7 | 3.8 |  | 0.0296 | 2044 | 2 | 14093 | 9245 | 17 |
| sonnet | multi-4-team/1 | kanban | kanban | 7.3 | 14.7 | yes | 0.1069 | 7470 | 5 | 49426 | 14640 | 53 |
| sonnet | multi-4-team/1 | listapp | list | 6.6 | 6.8 |  | 0.0514 | 3817 | 2 | 14280 | 10835 | 28 |
| sonnet | multi-4-team/1 | smallapps | pomodoro+tip | 3.2 | 3.5 |  | 0.0285 | 1983 | 2 | 14149 | 9040 | 17 |
| sonnet | multi-4-team/2 | kanban-4 | kanban | 7.6 | 15.4 | yes | 0.1078 | 7443 | 5 | 50095 | 15062 | 51 |
| sonnet | multi-4-team/2 | listtip | list+pomodoro+tip | 7.7 | 17.1 | yes | 0.1352 | 9688 | 5 | 54767 | 17655 | 65 |
| sonnet | multi-4-team/3 | kanban-dev | kanban | 8.4 | 16.9 | yes | 0.1172 | 8243 | 5 | 51150 | 15536 | 58 |
| sonnet | multi-4-team/3 | list-dev | list | 4.9 | 5.0 |  | 0.0396 | 2682 | 2 | 13286 | 9764 | 21 |
| sonnet | multi-4-team/3 | small-dev | pomodoro+tip | 5.5 | 5.7 |  | 0.0416 | 3028 | 2 | 14135 | 10087 | 22 |
| sonnet | multi-8-team/1 | w-expenses | dice+expenses+palette+todo | 10.0 | 10.0 |  | 0.0998 | 7041 | 4 | 36979 | 15499 | 46 |
| sonnet | multi-8-team/1 | w-kanban | kanban | 8.3 | 16.6 | yes | 0.1126 | 7883 | 5 | 50497 | 15216 | 48 |
| sonnet | multi-8-team/1 | w-list | list+pomodoro+tip | 9.0 | 18.4 | yes | 0.1377 | 9919 | 5 | 55623 | 17658 | 62 |
| sonnet | multi-8-team/2 | w-kanban-2 | kanban | 8.0 | 16.1 | yes | 0.1120 | 7841 | 5 | 49984 | 15160 | 46 |
| sonnet | multi-8-team/2 | w-listexp | expenses+list | 8.7 | 19.5 | yes | 0.1844 | 12801 | 7 | 100560 | 21191 | 82 |
| sonnet | multi-8-team/2 | w-small | dice+palette+pomodoro+tip+todo | 8.5 | 19.4 | yes | 0.1445 | 10390 | 6 | 69438 | 17385 | 66 |
| sonnet | multi-8-team/3 | w1 | kanban+pomodoro+tip | 11.5 | 23.3 | yes | 0.1741 | 12471 | 6 | 66910 | 20146 | 77 |
| sonnet | multi-8-team/3 | w2 | list+palette+todo | 9.3 | 19.1 | yes | 0.1418 | 10462 | 4 | 39020 | 18460 | 59 |
| sonnet | multi-8-team/3 | w3 | dice+expenses | 5.2 | 5.4 |  | 0.0400 | 2829 | 2 | 14465 | 10249 | 26 |
| sonnet-open | multi-2/2 | kanban-3 | kanban | 9.0 | 20.6 | yes | 0.1732 | 11877 | 8 | 104678 | 19131 | 95 |
| haiku | multi-2/2 | tip | tip | 6.3 | 6.9 |  | 0.0056 | 5504 | 4 | 44272 | 18953 | 27 |
| sonnet-open | multi-2/3 | kanban-6 | kanban | 9.3 | 21.8 | yes | 0.1789 | 11819 | 9 | 120762 | 20333 | 92 |
| haiku | multi-2/3 | tip-2 | tip | 5.9 | 5.9 |  | 0.0040 | 5216 | 4 | 54307 | 18310 | 25 |
| sonnet-open | multi-4/1 | kanban | kanban | 10.2 | 12.3 |  | 0.0998 | 6896 | 5 | 46223 | 14351 | 61 |
| sonnet-open | multi-4/1 | listapp | list | 5.0 | 5.2 |  | 0.0394 | 2835 | 2 | 14269 | 9961 | 21 |
| sonnet-open | multi-4/1 | smallapps | pomodoro+tip | 3.9 | 4.2 |  | 0.0332 | 2362 | 2 | 14163 | 9411 | 20 |
| sonnet-open | multi-4/2 | kanban-4 | kanban | 7.6 | 18.4 | yes | 0.1366 | 9612 | 6 | 59209 | 17177 | 69 |
| sonnet-open | multi-4/2 | listapp-3 | list | 5.2 | 5.3 |  | 0.1135 | 6639 | 11 | 123676 | 15624 | 78 |
| sonnet-open | multi-4/2 | small | pomodoro+tip | 4.3 | 4.5 |  | 0.0640 | 4110 | 6 | 54074 | 11521 | 67 |
| sonnet-open | multi-4/3 | kanban-7 | kanban | 9.4 | 22.5 | yes | 0.2435 | 17170 | 9 | 121902 | 24673 | 110 |
| sonnet-open | multi-4/3 | listapp-5 | list | 5.6 | 8.1 |  | 0.1448 | 7409 | 15 | 205797 | 18514 | 135 |
| sonnet-open | multi-4/3 | smallapps-4 | pomodoro+tip | 5.1 | 6.7 |  | 0.0525 | 3916 | 2 | 14185 | 10885 | 31 |
| sonnet-open | multi-8/1 | expenses | expenses+tip | 6.7 | 16.0 | yes | 0.1508 | 10865 | 5 | 56177 | 19080 | 65 |
| sonnet-open | multi-8/1 | kanban-2 | kanban | 9.6 | 23.0 | yes | 0.2002 | 13063 | 10 | 155561 | 21088 | 101 |
| sonnet-open | multi-8/1 | listapp-2 | list | 5.0 | 7.5 | yes | 0.0764 | 4587 | 3 | 29467 | 16552 | 36 |
| sonnet-open | multi-8/1 | smallapps-2 | dice+palette+pomodoro+todo | 8.2 | 15.8 | yes | 0.1726 | 12141 | 7 | 84151 | 20424 | 86 |
| sonnet-open | multi-8/2 | expenses-2 | expenses | 7.3 | 16.8 | yes | 0.1448 | 10224 | 6 | 72638 | 17918 | 72 |
| sonnet-open | multi-8/2 | kanban-5 | kanban | 10.3 | 23.2 | yes | 0.1611 | 11379 | 6 | 72351 | 18855 | 74 |
| sonnet-open | multi-8/2 | listapp-4 | list | 6.4 | 14.0 | yes | 0.1185 | 8496 | 5 | 52067 | 15961 | 64 |
| sonnet-open | multi-8/2 | smallapps-3 | dice+palette+pomodoro+tip+todo | 10.0 | 21.0 | yes | 0.1962 | 14395 | 5 | 60127 | 22788 | 93 |
| sonnet-open | multi-8/3 | w-expenses-tip | expenses+tip | 6.6 | 6.9 |  | 0.0730 | 5386 | 3 | 25386 | 12308 | 43 |
| sonnet-open | multi-8/3 | w-kanban-dice | dice+kanban | 7.5 | 17.9 | yes | 0.1532 | 10970 | 6 | 59672 | 18336 | 76 |
| sonnet-open | multi-8/3 | w-list-pomo | list+pomodoro | 6.0 | 6.9 |  | 0.0802 | 5685 | 5 | 44590 | 12472 | 51 |
| sonnet-open | multi-8/3 | w-palette-todo | palette+todo | 6.5 | 6.6 |  | 0.0800 | 5852 | 4 | 32254 | 12695 | 53 |
| sonnet | multi-4-team/1 | kanban | kanban | 7.8 | 15.8 | yes | 0.1126 | 7879 | 5 | 50678 | 15202 | 49 |
| sonnet | multi-4-team/1 | list | list | 5.4 | 5.6 |  | 0.0393 | 2811 | 2 | 14265 | 10030 | 26 |
| sonnet | multi-4-team/1 | tiptimer | pomodoro+tip | 3.3 | 3.5 |  | 0.0293 | 2050 | 2 | 14161 | 9106 | 23 |
| sonnet | multi-4-team/2 | kanban-2 | kanban | 7.3 | 14.8 | yes | 0.0994 | 7206 | 4 | 35783 | 14773 | 40 |
| sonnet | multi-4-team/2 | listtip | list+pomodoro+tip | 7.6 | 7.6 |  | 0.0741 | 5148 | 4 | 35118 | 12941 | 32 |
| sonnet | multi-4-team/3 | kanban-3 | kanban | 8.3 | 16.6 | yes | 0.1172 | 8427 | 5 | 52349 | 15673 | 48 |
| sonnet | multi-4-team/3 | list-2 | list | 4.7 | 4.8 |  | 0.0393 | 2678 | 3 | 23924 | 9802 | 20 |
| sonnet | multi-4-team/3 | listtip-2 | pomodoro+tip | 5.0 | 5.3 |  | 0.0390 | 2838 | 2 | 14111 | 9825 | 19 |
| sonnet | multi-4-team/4 | kanban-4 | kanban | 8.4 | 16.9 | yes | 0.1174 | 8422 | 5 | 52272 | 15805 | 49 |
| sonnet | multi-4-team/4 | list-3 | list | 4.6 | 6.2 |  | 0.0546 | 3781 | 4 | 33689 | 10735 | 46 |
| sonnet | multi-4-team/4 | smallapps | pomodoro+tip | 4.6 | 5.3 |  | 0.0421 | 3116 | 2 | 14131 | 9961 | 26 |
| sonnet | multi-4-team/5 | kanban-5 | kanban | 8.4 | 16.8 | yes | 0.1150 | 8237 | 5 | 52250 | 15590 | 47 |
| sonnet | multi-4-team/5 | listpom | list+pomodoro+tip | 7.7 | 15.7 | yes | 0.1223 | 8680 | 5 | 53523 | 16608 | 48 |
| sonnet | multi-8-team/1 | w-expenses | expenses+pomodoro+tip | 7.8 | 7.8 |  | 0.0703 | 5038 | 3 | 21953 | 12916 | 45 |
| sonnet | multi-8-team/1 | w-kanban | kanban | 8.6 | 17.4 | yes | 0.1325 | 8385 | 5 | 45622 | 15803 | 51 |
| sonnet | multi-8-team/1 | w-list | list | 5.1 | 5.3 |  | 0.0372 | 2639 | 2 | 14213 | 9872 | 57 |
| sonnet | multi-8-team/1 | w-small | dice+palette+todo | 5.8 | 6.2 |  | 0.0459 | 3420 | 2 | 14153 | 10262 | 31 |
| sonnet | multi-8-team/2 | w-kanban-2 | kanban | 7.4 | 14.9 | yes | 0.1107 | 7723 | 5 | 49992 | 15130 | 49 |
| sonnet | multi-8-team/2 | w-list-expenses | expenses+list | 9.6 | 20.7 | yes | 0.1866 | 13344 | 6 | 81381 | 21464 | 74 |
| sonnet | multi-8-team/2 | w-small-2 | dice+palette+pomodoro+tip+todo | 7.8 | 17.6 | yes | 0.1475 | 10539 | 5 | 54758 | 19166 | 59 |
| sonnet | multi-8-team/3 | w-expenses-2 | expenses | 5.4 | 5.5 |  | 0.0430 | 3100 | 2 | 14355 | 10342 | 27 |
| sonnet | multi-8-team/3 | w-kanban-tip | kanban+tip | 12.4 | 12.4 |  | 0.0929 | 6684 | 4 | 36045 | 14228 | 42 |
| sonnet | multi-8-team/3 | w-list-pomodoro | list+pomodoro | 6.2 | 6.4 |  | 0.0462 | 3345 | 2 | 14420 | 10655 | 23 |
| sonnet | multi-8-team/3 | w-palette-todo-dice | dice+palette+todo | 5.9 | 6.2 |  | 0.0457 | 3353 | 2 | 14295 | 10446 | 24 |
| sonnet | multi-8-team/4 | w-kanban-3 | kanban | 7.2 | 14.6 | yes | 0.1029 | 7289 | 5 | 50110 | 14699 | 45 |
| sonnet | multi-8-team/4 | w-list-2 | list+pomodoro+tip | 6.7 | 7.1 |  | 0.0515 | 3842 | 2 | 14275 | 10781 | 28 |
| sonnet | multi-8-team/4 | w-misc | dice+expenses+palette+todo | 10.3 | 10.6 |  | 0.0977 | 6844 | 3 | 28788 | 16110 | 41 |
| sonnet | multi-8-team/5 | w-expenses-3 | dice+expenses+palette+todo | 10.6 | 21.6 | yes | 0.1645 | 11928 | 5 | 59781 | 19991 | 65 |
| sonnet | multi-8-team/5 | w-kanban-4 | kanban | 7.7 | 15.7 | yes | 0.1081 | 7936 | 4 | 36257 | 15282 | 45 |
| sonnet | multi-8-team/5 | w-list-3 | list+pomodoro+tip | 8.2 | 4.5 |  | 0.0698 | 5122 | 3 | 23650 | 12245 | 39 |
| haiku | multi-4-team/1 | kanban | kanban | 12.7 | 12.7 |  | 0.0178 | 22146 | 10 | 224980 | 36150 | 114 |
| haiku | multi-4-team/1 | list | list | 6.1 | 6.1 |  | 0.0038 | 4682 | 5 | 71222 | 18140 | 37 |
| haiku | multi-4-team/1 | smallapps | pomodoro+tip | 4.4 | 5.8 |  | 0.0044 | 5337 | 6 | 91473 | 19136 | 37 |
| haiku | multi-4-team/2 | kanban-2 | kanban | 8.6 | 8.6 |  | 0.0068 | 9486 | 4 | 60151 | 22733 | 50 |
| haiku | multi-4-team/2 | list-2 | list | 6.9 | 6.9 |  | 0.0047 | 6725 | 3 | 39283 | 19938 | 34 |
| haiku | multi-4-team/2 | tipPomo | pomodoro+tip | 5.8 | 5.8 |  | 0.0030 | 3952 | 3 | 38718 | 17235 | 25 |
| haiku | multi-4-team/3 | kanban-3 | kanban | 9.4 | 9.4 |  | 0.0051 | 6404 | 6 | 85801 | 19743 | 29 |
| haiku | multi-4-team/3 | list-3 | list | 6.3 | 6.4 |  | 0.0051 | 6775 | 5 | 77201 | 20179 | 32 |
| haiku | multi-4-team/3 | smallapps-2 | pomodoro+tip | 4.9 | 4.9 |  | 0.0031 | 3828 | 4 | 55627 | 17301 | 18 |
| haiku | multi-4-team/4 | kanban-4 | kanban | 10.7 | 10.7 |  | 0.0046 | 6002 | 4 | 56385 | 19291 | 25 |
| haiku | multi-4-team/4 | list-4 | list | 5.5 | 5.5 |  | 0.0049 | 6397 | 5 | 77161 | 19670 | 30 |
| haiku | multi-4-team/4 | smallapps-3 | pomodoro+tip | 5.0 | 5.0 |  | 0.0031 | 3777 | 4 | 55997 | 17443 | 18 |
| haiku | multi-4-team/5 | kanban-5 | kanban | 10.4 | 10.4 |  | 0.0045 | 6048 | 4 | 53382 | 19000 | 28 |
| haiku | multi-4-team/5 | list-5 | list | 6.4 | 6.4 |  | 0.0044 | 5937 | 4 | 58055 | 19397 | 30 |
| haiku | multi-4-team/5 | smallapps-4 | pomodoro+tip | 6.4 | 6.4 |  | 0.0043 | 5428 | 5 | 76086 | 19075 | 26 |
| haiku | multi-8-team/1 | w-expenses | expenses | 8.3 | 8.5 |  | 0.0056 | 6917 | 7 | 110236 | 20769 | 44 |
| haiku | multi-8-team/1 | w-kanban | kanban | 10.1 | 10.1 |  | 0.0050 | 6218 | 6 | 85529 | 19682 | 44 |
| haiku | multi-8-team/1 | w-list | list | 5.7 | 6.1 |  | 0.0043 | 5780 | 4 | 57371 | 18941 | 39 |
| haiku | multi-8-team/1 | w-small | dice+palette+pomodoro+tip+todo | 11.4 | 11.4 |  | 0.0058 | 7927 | 4 | 61078 | 22453 | 38 |
| haiku | multi-8-team/2 | w-expenses-2 | expenses | 7.4 | 7.4 |  | 0.0047 | 5769 | 6 | 92054 | 19476 | 40 |
| haiku | multi-8-team/2 | w-kanban-2 | kanban | 10.5 | 10.5 |  | 0.0052 | 6539 | 6 | 85844 | 19784 | 34 |
| haiku | multi-8-team/2 | w-list-2 | list | 6.5 | 6.5 |  | 0.0047 | 6155 | 5 | 73919 | 19483 | 37 |
| haiku | multi-8-team/2 | w-small-2 | dice+palette+pomodoro+tip+todo | 9.7 | 9.7 |  | 0.0054 | 7165 | 4 | 60102 | 21793 | 34 |
| haiku | multi-8-team/3 | w-expenses-3 | expenses+pomodoro | 8.8 | 8.8 |  | 0.0063 | 8514 | 5 | 76953 | 22493 | 38 |
| haiku | multi-8-team/3 | w-kanban-3 | kanban | 11.7 | 11.7 |  | 0.0083 | 11690 | 5 | 77504 | 24669 | 51 |
| haiku | multi-8-team/3 | w-list-3 | list+tip | 10.0 | 10.5 |  | 0.0074 | 10655 | 4 | 62520 | 24295 | 45 |
| haiku | multi-8-team/3 | w-small-3 | dice+palette+todo | 6.8 | 6.8 |  | 0.0041 | 5388 | 4 | 57995 | 19287 | 23 |
| haiku | multi-8-team/4 | expenses-w | expenses+tip | 11.1 | 11.1 |  | 0.0058 | 7770 | 5 | 76178 | 21508 | 35 |
| haiku | multi-8-team/4 | kanban-w | kanban | 12.2 | 12.7 |  | 0.0051 | 7153 | 3 | 37582 | 19927 | 30 |
| haiku | multi-8-team/4 | list-w | list | 6.4 | 6.4 |  | 0.0041 | 5434 | 4 | 55416 | 18638 | 28 |
| haiku | multi-8-team/4 | small-w | dice+palette+pomodoro+todo | 9.6 | 9.8 |  | 0.0055 | 7348 | 4 | 59574 | 21908 | 28 |
| haiku | multi-8-team/5 | w-expenses-4 | expenses | 7.2 | 7.3 |  | 0.0039 | 5087 | 4 | 56949 | 18528 | 24 |
| haiku | multi-8-team/5 | w-kanban-4 | kanban | 11.3 | 11.3 |  | 0.0050 | 6662 | 4 | 56950 | 19875 | 31 |
| haiku | multi-8-team/5 | w-list-4 | list | 6.7 | 6.9 |  | 0.0073 | 8619 | 10 | 174552 | 22440 | 194 |
| haiku | multi-8-team/5 | w-small-4 | dice+palette+pomodoro+tip+todo | 11.9 | 11.9 |  | 0.0061 | 8371 | 4 | 61621 | 22938 | 34 |
| sonnet-low | multi-4-team/1 | kanban-dev | kanban | 6.6 | 6.7 |  | 0.0464 | 3393 | 2 | 14199 | 10537 | 27 |
| sonnet-low | multi-4-team/1 | list-dev | list | 5.3 | 5.4 |  | 0.0393 | 2827 | 2 | 14269 | 9991 | 25 |
| sonnet-low | multi-4-team/1 | small-dev | pomodoro+tip | 3.3 | 3.6 |  | 0.0288 | 2006 | 2 | 14161 | 9047 | 27 |
| sonnet-low | multi-4-team/2 | kanban | kanban | 7.7 | 15.6 | yes | 0.1093 | 7860 | 4 | 35238 | 15193 | 44 |
| sonnet-low | multi-4-team/2 | listapp | list | 4.9 | 5.2 |  | 0.0410 | 2977 | 2 | 14294 | 10057 | 21 |
| sonnet-low | multi-4-team/2 | tipandpomo | pomodoro+tip | 3.3 | 3.5 |  | 0.0301 | 2120 | 2 | 14188 | 9145 | 15 |
| sonnet-low | multi-4-team/3 | kanban-2 | kanban | 6.2 | 6.3 |  | 0.0468 | 3264 | 2 | 13219 | 10335 | 22 |
| sonnet-low | multi-4-team/3 | list | list | 4.3 | 4.4 |  | 0.0335 | 2363 | 2 | 14243 | 9524 | 18 |
| sonnet-low | multi-4-team/3 | smallapps | pomodoro+tip | 3.2 | 3.5 |  | 0.0289 | 2020 | 2 | 14156 | 9038 | 16 |
| sonnet-low | multi-4-team/4 | kanban-3 | kanban | 6.8 | 6.9 |  | 0.0492 | 3446 | 2 | 13215 | 10558 | 31 |
| sonnet-low | multi-4-team/4 | list-2 | list | 4.2 | 4.9 |  | 0.0406 | 2767 | 2 | 13278 | 9840 | 23 |
| sonnet-low | multi-4-team/4 | tiptimer | pomodoro+tip | 3.8 | 4.1 |  | 0.0348 | 2291 | 2 | 13211 | 9418 | 18 |
| sonnet-low | multi-4-team/5 | kanban-dev-2 | kanban | 7.4 | 15.1 | yes | 0.1046 | 7470 | 4 | 35065 | 14869 | 43 |
| sonnet-low | multi-4-team/5 | list-dev-2 | list | 4.3 | 4.4 |  | 0.0339 | 2400 | 2 | 14263 | 9538 | 19 |
| sonnet-low | multi-4-team/5 | small-dev-2 | pomodoro+tip | 3.2 | 3.5 |  | 0.0279 | 1924 | 2 | 14180 | 9028 | 16 |
| sonnet-low | multi-8-team/1 | w1 | dice+kanban | 6.5 | 6.7 |  | 0.0478 | 3515 | 2 | 14248 | 10612 | 29 |
| sonnet-low | multi-8-team/1 | w2 | list+pomodoro+tip | 7.2 | 14.9 | yes | 0.1183 | 8364 | 5 | 52888 | 16312 | 62 |
| sonnet-low | multi-8-team/1 | w3 | expenses+palette+todo | 7.0 | 14.4 | yes | 0.1128 | 8178 | 4 | 36549 | 16167 | 58 |
| sonnet-low | multi-8-team/2 | w-expenses | dice+expenses+palette+todo | 8.2 | 16.9 | yes | 0.1355 | 9703 | 5 | 50149 | 18086 | 54 |
| sonnet-low | multi-8-team/2 | w-kanban | kanban | 7.4 | 14.8 | yes | 0.1005 | 7333 | 4 | 35758 | 14708 | 41 |
| sonnet-low | multi-8-team/2 | w-list | list+pomodoro+tip | 7.7 | 15.8 | yes | 0.1240 | 8847 | 5 | 53473 | 16618 | 53 |
| sonnet-low | multi-8-team/3 | w-kanban-2 | kanban | 4.4 | 4.6 |  | 0.0389 | 2636 | 2 | 13141 | 9691 | 20 |
| sonnet-low | multi-8-team/3 | w-list-2 | list+pomodoro+tip | 6.3 | 6.7 |  | 0.0481 | 3566 | 2 | 14312 | 10518 | 24 |
| sonnet-low | multi-8-team/3 | w-misc | dice+expenses+palette+todo | 8.0 | 16.0 | yes | 0.1347 | 9610 | 5 | 55000 | 17754 | 59 |
| sonnet-low | multi-8-team/4 | w-expenses-2 | dice+expenses+palette+todo | 7.3 | 15.0 | yes | 0.1275 | 9020 | 5 | 54339 | 17257 | 50 |
| sonnet-low | multi-8-team/4 | w-kanban-3 | kanban | 3.9 | 4.0 |  | 0.0361 | 2406 | 2 | 13184 | 9481 | 19 |
| sonnet-low | multi-8-team/4 | w-list-3 | list+pomodoro+tip | 5.5 | 5.8 |  | 0.0491 | 3422 | 3 | 24768 | 10672 | 28 |
| sonnet-low | multi-8-team/5 | w-expenses-3 | dice+expenses+palette+todo | 7.8 | 16.1 | yes | 0.1304 | 9230 | 5 | 54775 | 17567 | 51 |
| sonnet-low | multi-8-team/5 | w-kanban-4 | kanban | 6.1 | 6.3 |  | 0.0486 | 3267 | 3 | 23318 | 10249 | 25 |
| sonnet-low | multi-8-team/5 | w-list-4 | list+pomodoro+tip | 5.7 | 6.2 |  | 0.0447 | 3264 | 2 | 14281 | 10372 | 22 |

## 2b. Worker cost model fits

Model A: USD = F + m x kch. Model B: USD = F + m x kch + c x (apps in worker - 1) (c > 0 means each extra app in the same worker costs more than its size alone). Model C: A plus a rewrite flag r. Model W (wall seconds): wall = Fw + mw x kch. SE = OLS standard error.

| arm | workers | runs | model | F (fixed USD/worker) | m (USD per k char) | extra term | R2 | resid sd |
|---|---|---|---|---|---|---|---|---|
| sonnet | 53 | 19 | A | -0.0391 ± 0.0134 | 0.0177 ± 0.0018 | - | 0.66 | 0.0268 |
| sonnet | 53 | 19 | B | -0.0389 ± 0.0136 | 0.0177 ± 0.0020 | c = 0.0004 ± 0.0035 | 0.66 | 0.0271 |
| sonnet | 53 | 19 | C | -0.0130 ± 0.0074 | 0.0105 ± 0.0011 | r = 0.0538 ± 0.0046 | 0.91 | 0.0141 |
| sonnet (no rewrite) | 28 | - | B | -0.0007 ± 0.0036 | 0.0080 ± 0.0006 | c = 0.0032 ± 0.0014 | 0.92 | 0.0061 |
| sonnet | 53 | 19 | W (s) | -1.8 ± 5.7 s | 6.07 ± 0.76 s/k | - | 0.56 | 11.3 s |
| sonnet+open | 76 | 27 | A | -0.0368 ± 0.0145 | 0.0190 ± 0.0019 | - | 0.56 | 0.0344 |
| sonnet+open | 76 | 27 | B | -0.0374 ± 0.0146 | 0.0193 ± 0.0020 | c = -0.0020 ± 0.0038 | 0.56 | 0.0345 |
| sonnet+open | 76 | 27 | C | -0.0092 ± 0.0111 | 0.0112 ± 0.0017 | r = 0.0564 ± 0.0069 | 0.77 | 0.0251 |
| sonnet+open (no rewrite) | 38 | - | B | 0.0077 ± 0.0110 | 0.0087 ± 0.0019 | c = -0.0025 ± 0.0045 | 0.40 | 0.0215 |
| sonnet+open | 76 | 27 | W (s) | 2.9 ± 8.7 s | 6.59 ± 1.17 s/k | - | 0.30 | 20.6 s |
| sonnet-low | 30 | 10 | A | -0.0532 ± 0.0137 | 0.0207 ± 0.0023 | - | 0.75 | 0.0203 |
| sonnet-low | 30 | 10 | B | -0.0462 ± 0.0119 | 0.0176 ± 0.0021 | c = 0.0108 ± 0.0032 | 0.82 | 0.0173 |
| sonnet-low | 30 | 10 | C | 0.0086 ± 0.0063 | 0.0064 ± 0.0012 | r = 0.0629 ± 0.0043 | 0.97 | 0.0069 |
| sonnet-low (no rewrite) | 20 | - | B | 0.0111 ± 0.0025 | 0.0058 ± 0.0005 | c = 0.0007 ± 0.0008 | 0.90 | 0.0026 |
| sonnet-low | 30 | 10 | W (s) | -12.5 ± 5.5 s | 7.69 ± 0.91 s/k | - | 0.72 | 8.1 s |
| haiku | 37 | 12 | A | 0.0010 ± 0.0012 | 0.0005 ± 0.0001 | - | 0.29 | 0.0021 |
| haiku | 37 | 12 | B | 0.0009 ± 0.0012 | 0.0006 ± 0.0001 | c = -0.0003 ± 0.0003 | 0.31 | 0.0021 |
| haiku | 37 | 12 | C | 0.0010 ± 0.0012 | 0.0005 ± 0.0001 | r = 0.0000 ± 0.0000 | 0.29 | 0.0021 |
| haiku (no rewrite) | 37 | - | B | 0.0009 ± 0.0012 | 0.0006 ± 0.0001 | c = -0.0003 ± 0.0003 | 0.31 | 0.0021 |
| haiku | 37 | 12 | W (s) | 25.7 ± 17.9 s | 1.66 ± 2.09 s/k | - | 0.02 | 30.5 s |

## 2c. Fixed cost measured directly (calls before the first write + calls after the last write)

| arm | workers | first-call context tokens (mean) | start calls USD (mean) | end calls USD (mean) | start+end | API calls mean |
|---|---|---|---|---|---|---|
| sonnet | 53 | 7555 | 0.0006 | 0.0199 | 0.0206 | 3.7 |
| sonnet-open | 23 | 7582 | 0.0027 | 0.0302 | 0.0329 | 6.1 |
| sonnet-low | 30 | 7557 | 0.0000 | 0.0166 | 0.0166 | 2.9 |
| haiku | 37 | 13195 | 0.0007 | 0.0014 | 0.0021 | 4.8 |

## 2d. Cost of the k-th app inside one worker (call attribution, USD per k char of that app)

Each writing call is split over the apps it writes by written chars; non-writing calls between writes go to the app last written. "k-th" = order of first write. Workers with a rewrite are excluded. Apps written in the same call share that call (no context growth between them).

| arm | position | apps | mean USD | mean USD per k char | same call as previous app |
|---|---|---|---|---|---|
| sonnet | 1 | 28 | 0.0234 | 0.0073 | |
| sonnet | 2 | 14 | 0.0108 | 0.0053 | |
| sonnet | 3 | 7 | 0.0163 | 0.0082 | |
| sonnet | 4+ | 2 | 0.0261 | 0.0058 | |
| sonnet-open | 1 | 10 | 0.0353 | 0.0076 | |
| sonnet-open | 2 | 5 | 0.0156 | 0.0067 | |
| sonnet-low | 1 | 20 | 0.0214 | 0.0066 | |
| sonnet-low | 2 | 8 | 0.0105 | 0.0077 | |
| sonnet-low | 3 | 2 | 0.0131 | 0.0056 | |
| haiku | 1 | 37 | 0.0025 | 0.0004 | |
| haiku | 2 | 13 | 0.0015 | 0.0004 | |
| haiku | 3 | 5 | 0.0008 | 0.0003 | |
| haiku | 4+ | 7 | 0.0009 | 0.0005 | |

## 2e. Context at the last call vs apps in the worker

| arm | apps in worker | workers | ctx last (mean) | API calls (mean) | USD (mean) | kch (mean) |
|---|---|---|---|---|---|---|
| sonnet | 1 | 27 | 12981 | 3.8 | 0.0811 | 6.7 |
| sonnet | 2 | 10 | 12581 | 3.1 | 0.0731 | 6.4 |
| sonnet | 3 | 11 | 14556 | 3.7 | 0.0971 | 7.9 |
| sonnet | 4 | 3 | 17200 | 4.0 | 0.1207 | 10.3 |
| sonnet | 5 | 2 | 18276 | 5.5 | 0.1460 | 8.1 |
| sonnet-open | 1 | 13 | 17703 | 7.3 | 0.1408 | 7.7 |
| sonnet-open | 2 | 8 | 13338 | 4.1 | 0.0859 | 5.8 |
| sonnet-open | 4 | 1 | 20424 | 7.0 | 0.1726 | 8.2 |
| sonnet-open | 5 | 1 | 22788 | 5.0 | 0.1962 | 10.0 |
| sonnet-low | 1 | 14 | 11041 | 2.5 | 0.0549 | 5.7 |
| sonnet-low | 2 | 6 | 9381 | 2.0 | 0.0330 | 3.9 |
| sonnet-low | 3 | 6 | 13443 | 3.5 | 0.0828 | 6.6 |
| sonnet-low | 4 | 4 | 17666 | 5.0 | 0.1320 | 7.8 |
| haiku | 1 | 24 | 20572 | 5.1 | 0.0056 | 8.3 |
| haiku | 2 | 8 | 19811 | 4.5 | 0.0047 | 7.0 |
| haiku | 3 | 1 | 19287 | 4.0 | 0.0041 | 6.8 |
| haiku | 4 | 1 | 21908 | 4.0 | 0.0055 | 9.6 |
| haiku | 5 | 3 | 22395 | 4.0 | 0.0058 | 11.0 |

## 3. Orchestrator vs number of workers

| arm | apps | workers | runs | orch USD | API calls | CLI turns (wake-ups) | output tok | brief chars | result chars read | first-turn-to-last-spawn s | last report to end s |
|---|---|---|---|---|---|---|---|---|---|---|---|
| haiku | 4 | 3 | 5 | 0.0872 | 9.2 | 3.2 | 2538 | 3306 | 3677 | 12 | 9 |
| haiku | 8 | 4 | 5 | 0.1079 | 9.2 | 3.6 | 3229 | 4861 | 5473 | 16 | 9 |
| sonnet | 2 | 2 | 3 | 0.0592 | 9.3 | 3.0 | 1634 | 1621 | 2672 | 8 | 10 |
| sonnet | 4 | 2 | 3 | 0.0528 | 8.0 | 3.0 | 1850 | 2519 | 3700 | 9 | 10 |
| sonnet | 4 | 3 | 5 | 0.0873 | 10.0 | 3.4 | 2660 | 2795 | 4960 | 10 | 16 |
| sonnet | 8 | 3 | 6 | 0.0806 | 9.3 | 3.7 | 2617 | 3904 | 6531 | 14 | 10 |
| sonnet | 8 | 4 | 2 | 0.1086 | 9.0 | 3.5 | 3164 | 4532 | 6650 | 16 | 8 |
| sonnet-low | 4 | 3 | 5 | 0.0793 | 9.0 | 2.6 | 2351 | 2910 | 4566 | 11 | 8 |
| sonnet-low | 8 | 3 | 5 | 0.0707 | 8.6 | 3.8 | 2567 | 3759 | 5530 | 12 | 10 |
| sonnet-open | 2 | 2 | 2 | 0.0361 | 6.0 | 3.0 | 1318 | 1587 | 3842 | 10 | 7 |
| sonnet-open | 4 | 3 | 3 | 0.0643 | 8.0 | 4.3 | 2339 | 3137 | 6067 | 12 | 14 |
| sonnet-open | 8 | 4 | 3 | 0.1002 | 11.3 | 6.0 | 3467 | 5361 | 9785 | 19 | 11 |

Fit: orch USD = a + b x workers + c x apps (orchestrator model is Sonnet in every arm, so the fit pools all arms; per-arm fits below).

| set | runs | a | b (per worker) | c (per app) | R2 | resid sd |
|---|---|---|---|---|---|---|
| all arms | 47 | -0.0056 ± 0.0109 | 0.0302 ± 0.0048 | -0.0011 ± 0.0013 | 0.60 | 0.0143 |
| sonnet | 19 | -0.0009 ± 0.0173 | 0.0314 ± 0.0083 | -0.0017 ± 0.0022 | 0.58 | 0.0156 |
| sonnet+open | 27 | 0.0004 ± 0.0136 | 0.0248 ± 0.0067 | 0.0007 ± 0.0019 | 0.61 | 0.0153 |
| sonnet-low | 10 | 0.0088 ± 0.0010 | 0.0264 ± 0.0031 | -0.0022 ± 0.0016 | 0.20 | 0.0103 |
| haiku | 10 | 0.0134 ± 0.0038 | 0.0265 ± 0.0065 | -0.0014 ± 0.0043 | 0.35 | 0.0169 |

- API calls: 6.3 + 1.0 (± 0.5) per worker + -0.0 (± 0.1) per app, R2 0.12, n 47
- CLI turns: 1.8 + 0.4 (± 0.3) per worker + 0.1 (± 0.1) per app, R2 0.24, n 47
- output tokens: 127.3 + 724.4 (± 133.2) per worker + 37.0 (± 36.4) per app, R2 0.64, n 47
- brief chars: -622.5 + 937.4 (± 127.5) per worker + 217.3 (± 34.9) per app, R2 0.88, n 47
- result chars: 546.1 + 922.6 (± 396.3) per worker + 344.6 (± 108.4) per app, R2 0.55, n 47

Orchestrator cost split by call type (USD, means). prefix = input side of its first call (system prompt, tools, task); spawn = calls that carry spawn tool uses (briefs as output); finish = calls with the finish tool; rest = every other call (waiting, team checks, wake-ups on results, its own checks of the files).

| arm | apps | workers | runs | prefix | spawn | spawn out tok | finish | rest | rest calls | check calls USD | ctx at last call |
|---|---|---|---|---|---|---|---|---|---|---|---|
| haiku | 4 | 3 | 5 | 0.0032 | 0.0177 | 1450 | 0.0128 | 0.0534 | 7.2 | 0.0277 | 17625 |
| haiku | 8 | 4 | 5 | 0.0039 | 0.0259 | 2195 | 0.0169 | 0.0612 | 7.2 | 0.0282 | 20780 |
| sonnet | 2 | 2 | 3 | 0.0024 | 0.0100 | 765 | 0.0112 | 0.0356 | 6.7 | 0.0240 | 13605 |
| sonnet | 4 | 2 | 3 | 0.0025 | 0.0133 | 1080 | 0.0091 | 0.0280 | 5.7 | 0.0127 | 12381 |
| sonnet | 4 | 3 | 5 | 0.0091 | 0.0218 | 1276 | 0.0119 | 0.0444 | 7.6 | 0.0308 | 15671 |
| sonnet | 8 | 3 | 6 | 0.0037 | 0.0206 | 1688 | 0.0108 | 0.0456 | 7.3 | 0.0196 | 16168 |
| sonnet | 8 | 4 | 2 | 0.0187 | 0.0395 | 2078 | 0.0118 | 0.0386 | 7.0 | 0.0171 | 18091 |
| sonnet-low | 4 | 3 | 5 | 0.0025 | 0.0156 | 1319 | 0.0128 | 0.0484 | 6.8 | 0.0255 | 16670 |
| sonnet-low | 8 | 3 | 5 | 0.0026 | 0.0188 | 1621 | 0.0132 | 0.0361 | 6.2 | 0.0130 | 14901 |
| sonnet-open | 2 | 2 | 2 | 0.0024 | 0.0110 | 860 | 0.0065 | 0.0163 | 4.0 | 0.0034 | 10434 |
| sonnet-open | 4 | 3 | 3 | 0.0037 | 0.0190 | 1530 | 0.0075 | 0.0342 | 6.0 | 0.0114 | 13447 |
| sonnet-open | 8 | 4 | 3 | 0.0048 | 0.0296 | 2480 | 0.0096 | 0.0563 | 9.3 | 0.0109 | 17012 |

Component fits over all 47 team runs (orchestrator is Sonnet everywhere):

- o_prefix: -0.0037 + 0.0033 (± 0.0021) per worker + -0.0004 (± 0.0006) per app, R2 0.06
- o_spawn: -0.0072 + 0.0083 (± 0.0020) per worker + 0.0004 (± 0.0006) per app, R2 0.49
- o_finish: 0.0051 + 0.0021 (± 0.0018) per worker + 0.0000 (± 0.0005) per app, R2 0.07
- o_rest: 0.0002 + 0.0164 (± 0.0054) per worker + -0.0011 (± 0.0015) per app, R2 0.23
- o_rest_calls: 3.5416 + 1.1702 (± 0.5089) per worker + -0.0374 (± 0.1392) per app, R2 0.17

Orchestrator model used in section 4: 0.0083 + 0.0257 (± 0.0056) per worker + -0.0011 per app (prefix 0.0045 and finish 0.0117 as constants, spawn calls -0.0081 + 0.0092/worker, rest 0.0002 + 0.0164/worker + -0.0011/app). The worker range seen is 2-4, so 1 and 8 workers are extrapolations.

## 2f. Worker fixed pieces and rewrites

prefix = input side of the first call (system prompt, tools, brief; mostly a cache read of the shared prefix). report = the last call when it has no tool use (the result text). Rewrite = the first write failed (broken Bash heredoc in every case checked) and the files were written again.

| arm | workers | prefix USD | report USD | report out tok | rewrite rate, workers with kanban | rewrite rate, workers without kanban | rewrite extra USD (model C r) |
|---|---|---|---|---|---|---|---|
| sonnet | 53 | 0.0042 | 0.0126 | 621 | 0.84 (16/19) | 0.26 (9/34) | 0.0538 |
| sonnet-open | 23 | 0.0043 | 0.0142 | 793 | 0.88 (7/8) | 0.40 (6/15) | 0.0564 |
| sonnet-low | 30 | 0.0041 | 0.0131 | 570 | 0.30 (3/10) | 0.35 (7/20) | 0.0629 |
| haiku | 37 | 0.0003 | 0.0006 | 541 | 0.00 (0/10) | 0.00 (0/27) | 0.0000 |

Clean worker fit (workers without a rewrite): USD = F + m x kch, and with the extra-app term c:

| arm | workers | runs | F | m per k char | c per extra app (model B) | R2 (A) | resid sd |
|---|---|---|---|---|---|---|---|
| sonnet | 28 | 15 | -0.0026 ± 0.0037 | 0.0088 ± 0.0006 | 0.0032 ± 0.0014 (F -0.0007, m 0.0080) | 0.90 | 0.0066 |
| sonnet+open | 38 | 19 | 0.0085 ± 0.0108 | 0.0083 ± 0.0017 | -0.0025 ± 0.0045 (F 0.0077, m 0.0087) | 0.40 | 0.0213 |
| sonnet-low | 20 | 9 | 0.0116 ± 0.0024 | 0.0058 ± 0.0005 | 0.0007 ± 0.0008 (F 0.0111, m 0.0058) | 0.89 | 0.0026 |
| haiku | 37 | 12 | 0.0010 ± 0.0012 | 0.0005 ± 0.0001 | -0.0003 ± 0.0003 (F 0.0009, m 0.0006) | 0.29 | 0.0021 |

Rewrite rate by the worker's total final size (k chars). The cause: a Sonnet worker writes its files in one Bash heredoc; in these runs every Bash heredoc of 7,000+ characters failed (47 of 48, "unexpected EOF while looking for matching quote"), against 7 of 83 below 7,000 (those 7 are mostly small non-write errors). Haiku workers never hit it (0/37).

| arm | worker kch < 6 | worker kch >= 6 |
|---|---|---|
| sonnet | 0/17 | 25/36 |
| sonnet-open | 1/8 | 12/15 |
| sonnet-low | 0/14 | 10/16 |
| haiku | 0/7 | 0/30 |

Fixed cost by direct accounting vs regression (clean workers). Model D: F = mean(prefix + report), m = least squares through the origin of (USD - F) on kch.

| arm | F direct (prefix + report) | m (model D) | F regression (model A) | m (model A) |
|---|---|---|---|---|
| sonnet | 0.0163 | 0.0061 | -0.0026 ± 0.0037 | 0.0088 |
| sonnet+open | 0.0166 | 0.0070 | 0.0085 ± 0.0108 | 0.0083 |
| sonnet-low | 0.0160 | 0.0049 | 0.0116 ± 0.0024 | 0.0058 |
| haiku | 0.0010 | 0.0005 | 0.0010 ± 0.0012 | 0.0005 |

## 4. Predicted run cost and wall time by worker count

Worker USD = clean fit F + m x kch (model A) or F + m x kch + c x (apps-1) (model B), per arm, plus the expected rewrite cost (arm rewrite rate for a worker under / over 6k chars x r from model C); model D uses the direct fixed cost; orchestrator USD = component model from section 3 (all arms pooled); apps split by size, largest first (LPT). Wall = orchestrator time to last spawn (12 s mean) + spawn-to-first-item delay (0 s) + slowest worker (Fw + mw x kch) + last report to end (10 s). App sizes are the arm's mean final sizes.

### sonnet workers

| apps | workers | split (k chars) | expected rewrite USD | workers USD (A) | orch USD | run USD (A) | run USD (B) | run USD (D) | run USD (A, no rewrites) | wall s | chosen in runs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 4 | 1 | 16.7 | 0.037 | 0.182 | 0.029 | 0.212 | 0.210 | 0.184 | 0.174 | 122 | 0/8 runs |
| 4 | 2 | 7.8 / 8.9 | 0.075 | 0.217 | 0.055 | 0.272 | 0.269 | 0.264 | 0.197 | 75 | 3/8 runs |
| 4 | 3 | 7.8 / 4.9 / 4.0 | 0.037 | 0.177 | 0.081 | 0.258 | 0.253 | 0.268 | 0.220 | 69 | 5/8 runs |
| 4 | 4 | 7.8 / 4.9 / 2.3 / 1.7 | 0.037 | 0.174 | 0.106 | 0.281 | 0.275 | 0.310 | 0.243 | 69 | 0/8 runs |
| 4 | actual (mean 2.62 workers) | | | | | 0.278 (n 8) | | | | 71 | |
| 8 | 1 | 26.8 | 0.037 | 0.271 | 0.025 | 0.296 | 0.299 | 0.241 | 0.259 | 184 | 0/8 runs |
| 8 | 2 | 13.5 / 13.4 | 0.075 | 0.306 | 0.051 | 0.357 | 0.358 | 0.320 | 0.282 | 103 | 0/8 runs |
| 8 | 3 | 9.0 / 8.9 / 8.9 | 0.112 | 0.341 | 0.076 | 0.417 | 0.418 | 0.400 | 0.305 | 76 | 6/8 runs |
| 8 | 4 | 7.8 / 6.1 / 6.6 / 6.3 | 0.150 | 0.376 | 0.102 | 0.478 | 0.477 | 0.479 | 0.328 | 69 | 2/8 runs |
| 8 | 8 | 7.8 / 4.9 / 4.5 / 2.3 / 2.3 / 2.1 / 1.7 / 1.2 | 0.037 | 0.253 | 0.205 | 0.458 | 0.451 | 0.535 | 0.421 | 69 | 0/8 runs |
| 8 | actual (mean 3.25 workers) | | | | | 0.425 (n 8) | | | | 83 | |

### sonnet+open workers

| apps | workers | split (k chars) | expected rewrite USD | workers USD (A) | orch USD | run USD (A) | run USD (B) | run USD (D) | run USD (A, no rewrites) | wall s | chosen in runs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 4 | 1 | 16.7 | 0.039 | 0.186 | 0.029 | 0.215 | 0.215 | 0.203 | 0.176 | 136 | 0/11 runs |
| 4 | 2 | 7.8 / 8.9 | 0.078 | 0.233 | 0.055 | 0.288 | 0.290 | 0.284 | 0.210 | 84 | 3/11 runs |
| 4 | 3 | 7.8 / 4.9 / 4.0 | 0.039 | 0.203 | 0.081 | 0.283 | 0.287 | 0.287 | 0.244 | 77 | 8/11 runs |
| 4 | 4 | 7.8 / 4.9 / 2.3 / 1.7 | 0.039 | 0.211 | 0.106 | 0.318 | 0.322 | 0.330 | 0.278 | 77 | 0/11 runs |
| 4 | actual (mean 2.73 workers) | | | | | 0.304 (n 11) | | | | 83 | |
| 8 | 1 | 26.8 | 0.039 | 0.269 | 0.025 | 0.294 | 0.289 | 0.270 | 0.255 | 202 | 0/11 runs |
| 8 | 2 | 13.5 / 13.4 | 0.078 | 0.317 | 0.051 | 0.367 | 0.364 | 0.351 | 0.289 | 114 | 0/11 runs |
| 8 | 3 | 9.0 / 8.9 / 8.9 | 0.118 | 0.365 | 0.076 | 0.441 | 0.439 | 0.433 | 0.323 | 85 | 6/11 runs |
| 8 | 4 | 7.8 / 6.1 / 6.6 / 6.3 | 0.157 | 0.412 | 0.102 | 0.514 | 0.514 | 0.514 | 0.357 | 77 | 5/11 runs |
| 8 | 8 | 7.8 / 4.9 / 4.5 / 2.3 / 2.3 / 2.1 / 1.7 / 1.2 | 0.039 | 0.329 | 0.205 | 0.533 | 0.540 | 0.566 | 0.494 | 77 | 0/11 runs |
| 8 | actual (mean 3.45 workers) | | | | | 0.483 (n 11) | | | | 91 | |

### sonnet-low workers

| apps | workers | split (k chars) | expected rewrite USD | workers USD (A) | orch USD | run USD (A) | run USD (B) | run USD (D) | run USD (A, no rewrites) | wall s | chosen in runs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 4 | 1 | 13.4 | 0.039 | 0.128 | 0.029 | 0.157 | 0.159 | 0.150 | 0.118 | 113 | 0/5 runs |
| 4 | 2 | 6.2 / 7.2 | 0.079 | 0.179 | 0.055 | 0.234 | 0.235 | 0.231 | 0.155 | 66 | 0/5 runs |
| 4 | 3 | 6.2 / 4.2 / 3.0 | 0.039 | 0.151 | 0.081 | 0.232 | 0.231 | 0.234 | 0.193 | 58 | 5/5 runs |
| 4 | 4 | 6.2 / 4.2 / 1.6 / 1.4 | 0.039 | 0.163 | 0.106 | 0.269 | 0.267 | 0.276 | 0.230 | 58 | 0/5 runs |
| 4 | actual (mean 3.00 workers) | | | | | 0.218 (n 5) | | | | 48 | |
| 8 | 1 | 21.3 | 0.039 | 0.174 | 0.025 | 0.198 | 0.203 | 0.185 | 0.159 | 174 | 0/5 runs |
| 8 | 2 | 10.6 / 10.7 | 0.079 | 0.224 | 0.051 | 0.275 | 0.279 | 0.266 | 0.196 | 93 | 0/5 runs |
| 8 | 3 | 7.3 / 7.4 / 6.7 | 0.118 | 0.275 | 0.076 | 0.352 | 0.354 | 0.347 | 0.234 | 67 | 5/5 runs |
| 8 | 4 | 6.2 / 5.3 / 4.9 / 4.9 | 0.039 | 0.208 | 0.102 | 0.310 | 0.311 | 0.310 | 0.271 | 58 | 0/5 runs |
| 8 | 8 | 6.2 / 4.2 / 3.4 / 1.7 / 1.7 / 1.6 / 1.4 / 1.1 | 0.039 | 0.255 | 0.205 | 0.459 | 0.456 | 0.477 | 0.420 | 58 | 0/5 runs |
| 8 | actual (mean 3.00 workers) | | | | | 0.330 (n 5) | | | | 77 | |

### haiku workers

| apps | workers | split (k chars) | expected rewrite USD | workers USD (A) | orch USD | run USD (A) | run USD (B) | run USD (D) | run USD (A, no rewrites) | wall s | chosen in runs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 4 | 1 | 22.1 | 0.000 | 0.013 | 0.029 | 0.042 | 0.042 | 0.042 | 0.042 | 85 | 0/5 runs |
| 4 | 2 | 10.8 / 11.3 | 0.000 | 0.014 | 0.055 | 0.069 | 0.069 | 0.069 | 0.069 | 67 | 0/5 runs |
| 4 | 3 | 10.8 / 6.4 / 5.0 | 0.000 | 0.015 | 0.081 | 0.096 | 0.096 | 0.096 | 0.096 | 66 | 5/5 runs |
| 4 | 4 | 10.8 / 6.4 / 2.8 / 2.2 | 0.000 | 0.016 | 0.106 | 0.122 | 0.123 | 0.122 | 0.122 | 66 | 0/5 runs |
| 4 | actual (mean 3.00 workers) | | | | | 0.103 (n 5) | | | | 68 | |
| 8 | 1 | 36.5 | 0.000 | 0.020 | 0.025 | 0.045 | 0.044 | 0.045 | 0.045 | 109 | 0/5 runs |
| 8 | 2 | 18.6 / 17.9 | 0.000 | 0.021 | 0.051 | 0.072 | 0.071 | 0.072 | 0.072 | 79 | 0/5 runs |
| 8 | 3 | 12.3 / 12.3 / 11.8 | 0.000 | 0.022 | 0.076 | 0.099 | 0.098 | 0.099 | 0.099 | 69 | 0/5 runs |
| 8 | 4 | 10.8 / 8.9 / 8.6 / 8.3 | 0.000 | 0.023 | 0.102 | 0.125 | 0.125 | 0.125 | 0.125 | 66 | 5/5 runs |
| 8 | 8 | 10.8 / 7.4 / 6.4 / 2.8 / 2.8 / 2.7 / 2.2 / 1.5 | 0.000 | 0.027 | 0.205 | 0.232 | 0.233 | 0.232 | 0.232 | 66 | 0/5 runs |
| 8 | actual (mean 4.00 workers) | | | | | 0.130 (n 5) | | | | 92 | |

## 5. Do workers with more apps cost less per app?

Per worker: USD / apps and USD / k char, bucketed by apps in the worker. kanban is always alone in Sonnet runs except 4 workers, so the 1-app bucket is mostly kanban (the largest app); USD per k char removes that size difference.

| arm | apps per worker | workers | mean USD per app | mean USD per k char | mean kch per app |
|---|---|---|---|---|---|
| sonnet | 1 | 27 | 0.0811 | 0.0116 | 6.7 |
| sonnet | 2 | 10 | 0.0365 | 0.0106 | 3.2 |
| sonnet | 3 | 11 | 0.0324 | 0.0118 | 2.6 |
| sonnet | 4+ | 5 | 0.0298 | 0.0142 | 2.2 |
| sonnet-open | 1 | 13 | 0.1408 | 0.0183 | 7.7 |
| sonnet-open | 2 | 8 | 0.0429 | 0.0142 | 2.9 |
| sonnet-open | 4+ | 2 | 0.0412 | 0.0203 | 2.0 |
| sonnet-low | 1 | 14 | 0.0549 | 0.0094 | 5.7 |
| sonnet-low | 2 | 6 | 0.0165 | 0.0086 | 2.0 |
| sonnet-low | 3 | 6 | 0.0276 | 0.0122 | 2.2 |
| sonnet-low | 4+ | 4 | 0.0330 | 0.0169 | 2.0 |
| haiku | 1 | 24 | 0.0056 | 0.0007 | 8.3 |
| haiku | 2 | 8 | 0.0023 | 0.0007 | 3.5 |
| haiku | 3 | 1 | 0.0014 | 0.0006 | 2.3 |
| haiku | 4+ | 4 | 0.0012 | 0.0005 | 2.2 |

Same, excluding kanban workers and rewrite workers:

| arm | apps per worker | workers | mean USD per app | mean USD per k char |
|---|---|---|---|---|
| sonnet | 1 | 10 | 0.0395 | 0.0083 |
| sonnet | 2 | 7 | 0.0191 | 0.0082 |
| sonnet | 3 | 6 | 0.0199 | 0.0084 |
| sonnet | 4+ | 2 | 0.0247 | 0.0098 |
| sonnet-open | 1 | 3 | 0.0992 | 0.0186 |
| sonnet-open | 2 | 6 | 0.0319 | 0.0117 |
| sonnet-low | 1 | 5 | 0.0377 | 0.0082 |
| sonnet-low | 2 | 5 | 0.0150 | 0.0089 |
| sonnet-low | 3 | 3 | 0.0158 | 0.0082 |
| haiku | 1 | 14 | 0.0048 | 0.0007 |
| haiku | 2 | 8 | 0.0023 | 0.0007 |
| haiku | 3 | 1 | 0.0014 | 0.0006 |
| haiku | 4+ | 4 | 0.0012 | 0.0005 |

Run-level check (model A applied to the actual split and actual sizes, plus the arm's orchestrator fit) vs measured run USD:

| arm | runs | mean measured | mean predicted | mean abs error | corr workers-per-run vs run USD |
|---|---|---|---|---|---|
| sonnet | 19 | 0.322 | 0.322 | 0.047 | 0.56 |
| sonnet-open | 8 | 0.433 | 0.386 | 0.094 | 0.86 |
| sonnet-low | 10 | 0.274 | 0.274 | 0.024 | nan |
| haiku | 10 | 0.116 | 0.117 | 0.012 | 0.64 |

Measured run USD by worker count chosen (same arm, same app count):

| arm | apps | workers | runs | mean run USD | mean worker USD sum | mean orch USD | rewrite workers per run |
|---|---|---|---|---|---|---|---|
| haiku | 4 | 3 | 5 | 0.103 | 0.016 | 0.087 | 0.0 |
| haiku | 8 | 4 | 5 | 0.130 | 0.022 | 0.108 | 0.0 |
| sonnet | 2 | 2 | 3 | 0.164 | 0.105 | 0.059 | 0.3 |
| sonnet | 4 | 2 | 3 | 0.271 | 0.218 | 0.053 | 1.7 |
| sonnet | 4 | 3 | 5 | 0.282 | 0.195 | 0.087 | 1.0 |
| sonnet | 8 | 3 | 6 | 0.445 | 0.364 | 0.081 | 2.2 |
| sonnet | 8 | 4 | 2 | 0.365 | 0.257 | 0.109 | 0.5 |
| sonnet-low | 4 | 3 | 5 | 0.218 | 0.139 | 0.079 | 0.4 |
| sonnet-low | 8 | 3 | 5 | 0.330 | 0.259 | 0.071 | 1.6 |
| sonnet-open | 2 | 2 | 2 | 0.217 | 0.181 | 0.036 | 1.0 |
| sonnet-open | 4 | 3 | 3 | 0.373 | 0.309 | 0.064 | 0.7 |
| sonnet-open | 8 | 4 | 3 | 0.636 | 0.536 | 0.100 | 3.0 |

