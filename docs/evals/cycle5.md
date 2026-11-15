# Cycle 5 measurement: a cheaper team (started 2026-11-11)

The goal changed on 2026-11-11: cycle 4 showed that one agent is cheaper than a team on small work, which is true and not the
point. The team stays; this cycle finds what a TEAM run spends that it does not need to, and removes it. Single-agent runs are a
reference line only. Product defaults unless an arm says otherwise (Sonnet 5.5 orchestrator at low effort, Sonnet 5.5 workers at
medium effort). Benchmarks: `multi-4-team` and `multi-8-team` (4 or 8 small apps split between workers) and `fixit-live` (two
workers fix an app whose defects only show in a browser). Tables are made with
`python evals/tools/anatomy.py --compare base=<folder> <arm>=<folder> ...`.

USD is the CLI's list-price cost. The Max plan is not billed in USD: see "What a dollar means here" at the end.

## 1. Where a team run's money goes (investigation, no new runs)

Seven read-only investigations over the stored team runs of 10 and 11 November (reports in `docs/next-steps/cycle5/`, tool
`evals/tools/anatomy.py`). For `multi-4-team` at the defaults, $0.281 a run:

| line item | USD/run | share |
|---|---|---|
| worker output tokens | $0.148 | 52% |
| worker cache writes | $0.035 | 13% |
| orchestrator output on console, waiting and closing turns | $0.018 | 6% |
| orchestrator cache writes | $0.014 | 5% |
| worker cache reads | $0.014 | 5% |

Workers are about 72% of the run, the orchestrator 28%. What is avoidable inside that:

1. **Failed long commands: about $0.05 a run (17 to 25%).** Sonnet workers write whole files in one Bash heredoc. Every command
   over about 7,000 characters fails (47 of 48) and the worker writes the files again; a third of all code Sonnet workers wrote was
   thrown away. Cause, proven with 14 live Haiku runs: on Windows the CLI runs `bash.exe -c "... eval '<cmd>' ..."`, and Git Bash's
   MSYS2 runtime cuts a quoted process argument at 8,186 UTF-16 characters (each single quote in the command counts as 5). Not
   cmd.exe, not CreateProcess, not a CLI limit, not specific to heredocs. No flag or environment variable lifts it; a PreToolUse
   hook that moves the command into a file and sources it works.
2. **Workers write more than a single agent does for the same app**: 3.7k output tokens per app against 1.9k. Of the gap, 35% is
   the failed command above, 36% is bigger code (worker apps are 1.1 to 1.9 times the size; workers run at medium effort, the
   orchestrator at low), 17% the report.
3. **Reports: 1,640 characters on average**, 14% of worker cost; the five-heading format asks for it.
4. **Every report wakes the orchestrator: $0.017 a run.** 33 wake-ups before the last report in 34 runs, $0.013 each; 20 of them
   only retired the worker (the playbook says to) and said "still waiting". `finish` retires idle workers by itself.
5. **The orchestrator re-checks what workers verified: $0.016 a run** (22 of 34 runs, 41 calls, one real bug found).
6. **Hunting for a browser.** In `fixit-live` 40% of worker cost is finding Playwright or Chrome and writing throwaway scripts
   (40 scripts in 5 runs); the console's check helper was offered to reviewers only.
7. **Briefs restate the request**: the spawn call is the dearest orchestrator call, 1,100 to 1,800 output tokens.
8. **Team size**: each worker beyond the second adds about $0.03 to $0.04 (a brief, a report, a turn of the orchestrator) and
   saves a few seconds; the orchestrator picks one or two more than the cheapest split.

What is NOT a lever: the cache. The fixed prefix is about 7.3k tokens per agent, workers of a run share it (later workers read
6.7k and write under 1.1k), there was no cache miss in any run, and no gap between calls exceeded five minutes. Unused tools in the
worker's list (WebSearch, WebFetch, Grep, `board`, `request`) cost about $0.002 a run.

Also found: all 29 failing check steps of the first `multi-N` runs were harness artefacts (four ways of building a kanban or a list
that the checks did not recognise, plus a delete that asks for confirmation); fixed, with a fixture and a test each. And the token
accounting priced worker cache writes at the 1-hour rate instead of the 5-minute rate (9 points of worker cost moved from output to
cache write in the split; totals were right); fixed.

## 2. The levers (all settings, all off by default, section "Team cost" in the Settings pane)

| setting | what it changes | aimed at |
|---|---|---|
| `workerWriteHint` | worker prompt: create files with Write and Edit, never through a Bash heredoc | item 1 |
| `longBashFix` | PreToolUse hook: a Bash command too long for Git Bash is moved into a file and sourced | item 1, for every agent |
| `briefReports` | worker report: Done, Verified, Open, one to three lines each | item 3 |
| `reportBatch` | reports are held while siblings still work (at most 120 s) and delivered as one message | item 4 |
| `lateRetire` | playbook: do not retire workers as they report; `finish` does it | item 4 |
| `verifyOnce` | playbook: check the finished whole once; do not re-run what a report lists under Verified; send failures back | item 5 |
| `workerCheckHint` | build workers get the page check helper and are told to use it; the orchestrator too | item 6 |
| `briefAttach` | the console appends the user's request to each brief; the playbook says to write only the worker's part | item 7 |
| `leanTeam` | playbook: as few workers as keeps files disjoint, two for up to eight small pieces, at most three | item 8 |
| `workerEffort=low` (existing) | workers at low effort | item 2 |
| worker model Haiku (existing harness flag) | Haiku 5.5 workers (always at low effort) | item 2 |

Also changed outright (a fix, no setting): the claim guard no longer nudges on "X is done. I'm still waiting on Y." (34 false
nudges in 130 runs, each a wasted orchestrator turn).

## 3. Results

### First arms (existing knobs only, n=5 side by side; folders `20261111-153640` base, `-153643` Haiku workers, `-153647` low-effort workers)

| scenario | base | Haiku workers | low-effort workers |
|---|---|---|---|
| multi-4-team USD | $0.276 | $0.103 (-63%) | $0.218 (-21%) |
| multi-4-team tokens | 226k | 391k (+73%) | 183k (-19%) |
| multi-8-team USD | $0.395 | $0.130 (-67%) | $0.330 (-16%) |
| multi-8-team tokens | 275k | 501k (+82%) | 247k (-10%) |

Quality, with the check artefacts removed: base 718 of 718 steps, Haiku 718 of 718, low effort 703 of 703; no worker was sent
back, no orchestrator fix, no replacement spawn in any of the 30 runs. Haiku workers write file by file and never hit the long
command failure; their apps are 36% larger and a quarter of their output is thinking; the orchestrator reads their code more
(+22% orchestrator cost). Low-effort Sonnet apps are 20% smaller.

### Round 1: all levers together (n=4 side by side; `20261111-161457` base, `-161500` all nine settings, `-161503` all plus low-effort workers)

Every check step passed in every run of every arm (15 of 15, 55 of 55, 90 of 90 per run).

| scenario | base | all levers | all + low-effort workers |
|---|---|---|---|
| multi-8-team | $0.442, 313k tokens | $0.288 (-35%), 188k (-40%) | $0.293 (-34%), 236k (-24%) |
| multi-4-team | $0.278, 235k | $0.238 (-15%), 204k (-13%) | $0.187 (-33%), 163k (-31%) |
| fixit-live | $0.206, 252k | $0.205 (-1%), 256k (+2%) | $0.186 (-10%), 227k (-10%) |
| mean of the three | $0.309, 266k | $0.244 (-21%), 216k (-19%) | $0.222 (-28%), 209k (-22%) |

Direct effects, mean of the three scenarios (base, all levers):

| metric | base | all levers | lever |
|---|---|---|---|
| worker output in failed calls | 4.2k tokens (20% of worker output) | 0 | workerWriteHint |
| report length per worker | 1,681 chars | 1,054 (-37%) | briefReports |
| orchestrator turns started by a report | 2.1 | 1.1 (-48%) | reportBatch |
| brief length per spawn | 1,056 chars | 650 (-38%) | briefAttach |
| orchestrator output on spawn calls | 1.4k tokens | 0.94k (-34%) | briefAttach |
| worker calls looking for a browser | 1.1 | 0 | workerCheckHint |
| workers per run | 2.67 | 2.42 | leanTeam |
| orchestrator read/run calls after the first report | 2.6 | 4.2 (+65%) | verifyOnce did not work |

The one that went the wrong way: in `fixit-live` the orchestrator's own cost rose 32% and ate the workers' saving. Reading the
transcripts: its final browser check now takes six or seven Bash calls (looking for Playwright, reading the helper's source,
patching an ad-hoc script with sed), where the baseline wrote one Python Playwright script (the package an eval agent
pip-installed on 10 November). The orchestrator was never told about the check helper, and the helper could not click, type or
resize, which that check needs. Being fixed: the helper gets `--script` and `--viewport`, and both roles are told.

### Round 2: single levers and Haiku (n=4; base is Round 1's `20261111-161457`; `-163400` verifyOnce, `-163404` leanTeam, `-163407` all levers with Haiku workers)

| arm | mean USD | mean tokens | check steps | note |
|---|---|---|---|---|
| base | $0.309 | 266k | 616 of 616 | |
| `verifyOnce` alone | $0.330 (+7%) | 318k (+19%) | 616 of 616 | orchestrator re-check calls 2.6 against 2.6: the sentence changes nothing |
| `leanTeam` alone | $0.311 (+1%) | 277k (+4%) | 594 of 616 | workers 2.67 to 2.42; one `multi-8-team` run shipped a broken list app |
| all levers + Haiku workers | $0.083 (-73%) | 432k (+62%) | 616 of 616 | re-check calls 2.6 to 2.2 |

The lost steps in the `leanTeam` arm are a real defect, not a check artefact: the list app named a variable `history`, which is
`window.history` in a page script, so every add threw `history.push is not a function` (22 of 90 steps of that run). The worker
reported it verified and the orchestrator's final check did not open that app. One run in twelve; the baseline had none in this
round. `leanTeam` stays off; the miss is the first real one this cycle and the reason the finish check must not be cut blindly.

### Round 3: the candidate set (n=5 side by side; `20261111-165727` base, `-165730` longBashFix alone, `-165733` v2)

v2 = `longBashFix`, `workerCheckHint`, `briefReports`, `reportBatch`, `lateRetire`, `briefAttach`, workers at low effort
(`evals/arms/c5-v2.json`). Left out against Round 1: `workerWriteHint` (the hook replaces it), `verifyOnce`, `leanTeam`.
Every check step passed in all 45 runs.

| scenario | base | longBashFix alone | v2 |
|---|---|---|---|
| multi-8-team | $0.425, 299k tokens | $0.266 (-37%), 201k (-33%) | $0.244 (-42%), 189k (-37%) |
| multi-4-team | $0.253, 205k | $0.213 (-16%), 166k (-19%) | $0.165 (-35%), 140k (-32%) |
| fixit-live | $0.227, 310k | $0.242 (+7%), 300k (-3%) | $0.162 (-28%), 174k (-44%) |
| mean of the three | $0.301, 271k | $0.241 (-20%), 223k (-18%) | $0.191 (-37%), 168k (-38%) |

USD ranges of v2 and base do not overlap on `multi-4-team` and `multi-8-team`; they overlap on `fixit-live`.

Direct effects of v2, mean of the three scenarios:

| metric | base | v2 |
|---|---|---|
| worker output tokens | 15.6k | 8.1k (-48%) |
| worker USD | $0.232 | $0.136 (-42%) |
| orchestrator USD | $0.069 | $0.055 (-21%) |
| orchestrator turns | 3.2 | 2.0 |
| orchestrator turns started by a report | 2.2 | 1.0 |
| report length per worker | 1,784 chars | 1,091 (-39%) |
| brief length per spawn | 983 chars | 577 (-41%) |
| worker calls looking for a browser | 1.5 | 0 |
| workers per run | 2.67 | 2.93 (+10%) |
| orchestrator read/run calls after the first report | 1.6 | 1.9 (+17%) |
| failed worker calls per run | 1.8 | 1.1 |

`longBashFix` alone removes the truncated commands (failed calls 1.8 to 0.2 a run) and is worth 20% by itself on the build
scenarios; it does nothing for `fixit-live`, which has no long commands.

What is still wrong in v2 (read with `python evals/tools/failed_calls.py <folder>`):

1. **The page check helper's `--script` times out.** Of the 16 failed worker calls in the 15 runs, 7 end in `script timed out
   after 30s` (6 of the 9 in the build runs) and 2 more in `Cannot find module` for the script path: the worker's script waits
   on a selector that is not there, Playwright waits its default 30 s, the helper kills the script and names no selector. The
   worker then guesses and retries. The files were written (the write and the check are one command), so nothing is
   rewritten, but it is 30 s of wall time and one or two extra calls each time.
2. **Workers patch files with throwaway scripts instead of Edit** (`fixit-live`, 6 failed calls in 5 runs): `python3 - <<'E'`
   with an exact-match replace that asserts, or a Node script; `python3` is not on the PATH, and the match fails on a regex
   literal that contains a line break. `workerWriteHint` covered this and is not in v2.
3. **The orchestrator still re-checks** (1.9 calls after the first report, up from 1.6) and **spawns more workers** (2.93
   against 2.67). Neither prompt sentence built so far (`verifyOnce`, `leanTeam`) moved its number without a cost.
4. The metric "failed heredoc writes" in `anatomy.py` now over-counts: it counts a write-and-check command that failed on the
   check. Read `failed_calls.py` beside it.

## 4. Decisions so far (defaults not flipped yet)

| setting | verdict | why |
|---|---|---|
| `longBashFix` | flip on after the confirmation round | -20% alone at n=5, removes a measured failure, no prompt text |
| `briefReports`, `reportBatch`, `lateRetire`, `briefAttach` | flip on after the confirmation round | each moved its own metric by 37 to 55% in two rounds, all steps passed |
| `workerCheckHint` | flip on after the helper fix | browser hunting to 0; the `--script` time-out must be fixed first |
| `workerEffort=low` | flip on after the blind review | -21% alone (first arms), apps 20% smaller; the check scripts cannot see code quality |
| `workerWriteHint` | off | the hook does the same with no prompt text; revisit only for the Edit part (item 2 above) |
| `verifyOnce` | off | no effect on re-check calls in two rounds |
| `leanTeam` | off | no saving, and the one real defect of the cycle shipped in this arm |
| `workerModel=haiku` | stays a user choice | -63 to -73% at list price with 1.6 to 1.9 times the tokens; plan-usage effect unknown |
| `workerLeanCode` | not measured | built 2026-11-11, arm `evals/arms/c5-lean-code.json` |

Before any flip: a confirmation round of v2 against base on scenarios the levers were not tuned on (`kanban`, `fixit`, `bugfix`,
`team`, `revisit`, `contract`, `chain`), n=5, and the blind review below.

## 5. Quality: what the check scripts do not see

Every number above rests on Playwright check scripts (15 to 90 steps a run) that use the app as a user would. They do not judge
code quality, layout, or behaviour outside the script. Planned and not done: a blind review, where an Opus judge gets the same
app built by base and by v2 as an unlabelled pair (files and a screenshot) and scores correctness beyond the script,
code quality and look. No default that makes workers write less (`workerEffort=low`, `workerLeanCode`, Haiku) flips before it.

## What a dollar means here

USD in these tables is the CLI's list-price cost. The user pays in Max-plan usage: a 5-hour window and a weekly limit, read from
the CLI's `rate_limit_event` at a resolution of 1% of a window. Anthropic does not document how usage is weighted by model or by
token type. The only measurement in this repo (31 October, 34 runs, not interleaved, with other sessions on the account moving the
window by 10% during the test) put a Haiku run at about the same window share as a Sonnet run. So:

- Levers that remove tokens (failed commands, shorter reports and briefs, fewer wake-ups, fewer workers) save in every metric.
- Haiku workers save 63 to 67% at list price while using 1.7 to 1.8 times the tokens. Whether they save plan usage is unknown
  until the protocol in `docs/next-steps/cycle5/plan-usage.md` is run on a quiet account: 8 blocks of 6 runs in the order S H H S S H H S, the
  window read before and after each block.
