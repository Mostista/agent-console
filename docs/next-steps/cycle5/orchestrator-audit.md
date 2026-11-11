# Orchestrator audit: where the orchestrator's turns and tokens go (cycle 5)

Data: 34 orchestrators (the brief said about 40; that is every run in the four folders): multi-2/4/8-team (170549), chain/contract/buried (153826), team-shared and fixit (154721), fixit-live and fixit (163004). Sonnet 5.5 orchestrator at low effort, Sonnet workers.
Method: each orchestrator transcript (`<run>.json`) split into turns (user_message to turn_end). Each turn matched by order to the `result`-delimited segment of `<run>.cli.jsonl`; turn counts matched in all 34 runs. API calls are deduped by `message.id`. Input, cache-write and cache-read tokens come from `message_start`; output tokens from the final `message_delta`. The assistant events in the stream hold only partial output counts.
Prices come from the turn_end `costUsd` values: input $2, 1h cache write $4, cache read $0.20, output $10 per Mtok. Run-level USD comes from `tokens.json`.
Scripts: `.tmp/c5/orch_load.py`, `orch_calls.py`, `orch_audit.py` (writes `audit.json`), `orch_report.py`, `orch_avoid.py`. Raw outputs: `report.txt`, `avoid.txt`, `dump.txt` (every call of every run).

## Scale first

| scenario | runs | orch USD/run | team USD/run | orch share | turns/run | API calls/run | orch output tok/run |
|---|---|---|---|---|---|---|---|
| multi-2-team | 3 | 0.0592 | 0.1638 | 36% | 3.0 | 9.3 | 1634 |
| multi-4-team | 3 | 0.0720 | 0.2814 | 26% | 3.3 | 9.3 | 2186 |
| multi-8-team | 3 | 0.0935 | 0.4758 | 20% | 4.0 | 10.3 | 2809 |
| chain | 3 | 0.0715 | 0.1837 | 39% | 3.7 | 10.7 | 2460 |
| contract | 3 | 0.0454 | 0.1363 | 33% | 3.3 | 8.3 | 1372 |
| buried | 3 | 0.0665 | 0.1339 | 50% | 2.0 | 7.3 | 2632 |
| team-shared | 3 | 0.0762 | 0.1750 | 44% | 3.7 | 10.3 | 2665 |
| fixit (154721) | 3 | 0.1129 | 0.2124 | 53% | 2.7 | 15.7 | 3633 |
| fixit (163004) | 5 | 0.0777 | 0.1801 | 43% | 2.6 | 12.0 | 2418 |
| fixit-live | 5 | 0.0794 | 0.2390 | 33% | 3.2 | 8.8 | 2682 |

The orchestrator's context stays small (7k to 20k tokens). Its cost is the number of API calls times the cache read of that context, plus the spawn briefs (output). It never comes from a long context. A typical call costs $0.002 to $0.004. Each "wake up, do one console call, say one sentence" turn is 2 calls.

## 1. Turn classes per scenario (turns / tokens / USD, summed over runs)

A turn is put in its highest-priority class, in this order: fix-self, integration, recheck, plan-spawn, nudge-reply, then waiting. "waiting" means the turn only did team/board/finish bookkeeping and wrote a sentence. A "recheck" turn also holds the final `finish` call when the finish happened in the same turn.

| scenario (runs) | plan-spawn | waiting (retire/board + sentence) | recheck | recheck-browser | integration | fix-self | nudge-reply | finish only |
|---|---|---|---|---|---|---|---|---|
| multi-2-team (3) | 3 / 76k / $0.055 |  | 6 / 212k / $0.123 |  |  |  |  |  |
| multi-4-team (3) | 3 / 84k / $0.080 | 3 / 63k / $0.024 | 4 / 183k / $0.112 |  |  |  |  |  |
| multi-8-team (3) | 3 / 75k / $0.102 | 2 / 49k / $0.020 | 7 / 306k / $0.158 |  |  |  |  |  |
| chain (3) | 3 / 111k / $0.092 | 3 / 61k / $0.024 | 1 / 38k / $0.032 |  | 2 / 88k / $0.055 |  | 2 / 42k / $0.012 |  |
| contract (3) | 3 / 95k / $0.066 | 3 / 60k / $0.024 |  |  | 3 / 68k / $0.041 |  | 1 / 20k / $0.005 |  |
| buried (3) | 2 / 67k / $0.065 | 1 / 21k / $0.008 |  |  | 3 / 152k / $0.127 |  |  |  |
| team-shared (3) | 3 / 93k / $0.094 | 3 / 60k / $0.022 |  |  | 2 / 72k / $0.050 | 1 / 86k / $0.054 | 2 / 30k / $0.008 |  |
| fixit@154721 (3) | 4 / 169k / $0.119 |  | 3 / 135k / $0.061 |  |  | 1 / 324k / $0.159 |  |  |
| fixit@163004 (5) | 7 / 294k / $0.182 | 1 / 24k / $0.009 | 1 / 26k / $0.014 |  |  | 3 / 351k / $0.174 |  | 1 / 13k / $0.010 |
| fixit-live (5) | 5 / 212k / $0.224 | 5 / 148k / $0.057 |  | 5 / 170k / $0.113 |  |  | 1 / 14k / $0.004 |  |
| **all (34)** | 36 / 1277k / $1.080 | 21 / 485k / $0.188 | 22 / 901k / $0.500 | 5 / 170k / $0.113 | 10 / 380k / $0.272 | 5 / 761k / $0.386 | 6 / 106k / $0.028 | 1 / 13k / $0.010 |

Per API call, all 34 runs. Each call is charged its own input, cache-read and output tokens, plus the cache write that the next call pays to take in this call's output and tool result. "trigger-ingest" is the cache write for the incoming message: the task, a report or a nudge.

| call class | API calls | tokens | USD | USD/run |
|---|---|---|---|---|
| plan-spawn (incl. pre-reads, `message` relays) | 72 | 678k | $0.888 | $0.0261 |
| recheck (read/re-run worker output) | 41 | 537k | $0.362 | $0.0107 |
| fix-self | 39 | 597k | $0.287 | $0.0084 |
| trigger-ingest | (0) | 64k | $0.257 | $0.0075 |
| finish (accepted) | 34 | 477k | $0.212 | $0.0062 |
| waiting-text (sentence-only call) | 66 | 707k | $0.158 | $0.0046 |
| integration | 13 | 152k | $0.099 | $0.0029 |
| team retire | 21 | 235k | $0.081 | $0.0024 |
| board | 21 | 204k | $0.071 | $0.0021 |
| team status (`team {}`) | 21 | 214k | $0.060 | $0.0018 |
| recheck-browser (fixit-live) | 5 | 74k | $0.052 | $0.0015 |
| early finish ("waiting: N workers still running") | 7 | 64k | $0.025 | $0.0007 |
| nudge-reply | 6 | 64k | $0.015 | $0.0004 |
| waiting-poll (`sleep 20/30`) | 2 | 26k | $0.011 | $0.0003 |

Classification is a heuristic (see `classify_call` in `orch_audit.py`). Integration means grepping ids or `<script>` across files written by different workers (chain, buried, team-shared), or running server and client together (contract). Recheck means reading a file a worker wrote, `node --check`, or grepping one worker's own files. In multi-N every read counts as a recheck because the apps share no code.

## 2. Avoidable cost per run (ledger)

- A = worker-report wake-ups that are not the last report and did no spawn, fix or integration work. The whole turn counts, minus the one cache write needed to take in the report.
- B = turns started by a `[console]` claim nudge that only replied.
- C = recheck calls after a report that had a Verified section.
- D = `team {}` status calls, early `finish` calls, `sleep` polls, and extra sentence calls that did not end the turn.
- E = board updates. They are listed but not counted, because the board is a UI feature.

| scenario | orch USD/run | A wake-ups | B nudges | C rechecks | D status/early finish | E board | **A+B+C+D USD/run** | tokens/run | % of orch | % of team |
|---|---|---|---|---|---|---|---|---|---|---|
| multi-2-team | 0.0592 | 0.0132 (32k) | 0 | 0.0185 (24k) | 0.0018 (5k) | 0.0009 | **0.0335** | 62k | 57% | 20.5% |
| multi-4-team | 0.0720 | 0.0174 (42k) | 0 | 0.0157 (23k) | 0.0030 (9k) | 0 | **0.0361** | 74k | 50% | 12.8% |
| multi-8-team | 0.0935 | 0.0333 (83k) | 0 | 0.0108 (17k) | 0.0011 (3k) | 0 | **0.0451** | 102k | 48% | 9.5% |
| chain | 0.0715 | 0.0065 (20k) | 0.0040 (14k) | 0.0165 (21k) | 0.0027 (9k) | 0.0031 | **0.0297** | 64k | 42% | 16.2% |
| contract | 0.0454 | 0.0062 (20k) | 0.0017 (7k) | 0 | 0.0016 (6k) | 0 | **0.0095** | 32k | 21% | 7.0% |
| buried | 0.0665 | 0 | 0 | 0.0047 (4k) | 0.0026 (7k) | 0.0041 | **0.0073** | 11k | 11% | 5.4% |
| team-shared | 0.0762 | 0.0059 (20k) | 0.0026 (10k) | 0.0118 (13k) | 0.0016 (6k) | 0.0020 | **0.0219** | 49k | 29% | 12.5% |
| fixit@154721 | 0.1129 | 0 | 0 | 0.0045 (13k) | 0.0060 (16k) | 0 | **0.0105** | 30k | 9% | 4.9% |
| fixit@163004 | 0.0777 | 0.0014 (5k) | 0 | 0.0030 (8k) | 0 | 0.0013 | **0.0044** | 13k | 6% | 2.4% |
| fixit-live | 0.0794 | 0.0090 (29k) | 0.0007 (3k) | 0.0012 (3k) | 0 | 0.0008 | **0.0109** | 35k | 14% | 4.6% |

Not in the ledger:
- fixit self-fixing. In 3 of 8 fixit runs the orchestrator patched `app.js` itself with sed: $0.148 in 154721/sonnet-2 (18 calls), $0.091 in 163004/sonnet-2 (12 calls), $0.020 in 163004/sonnet-1. 163004/sonnet-4 spawned nobody and fixed alone ($0.025).
- fixit-live browser re-runs ($0.0105/run). The user asked for a check at two screen sizes and both workers had already run one.
- Brief slimming (suspect d).

## 3. The five suspects

### (a) Worker reports arrive one at a time and each one wakes the orchestrator
- In 34 runs, 33 report-triggered turns were not the last report. They average 2.6 API calls, 29.6k cache read, 181 output tokens and $0.0134 per wake-up.
- 20 of them did nothing but `team {retire}` (or a board update) plus "still waiting on X". Those average 2.05 calls, 22.2k cache read, 101 output tokens and $0.0090 each. The other 13 re-read the reporter's files (C) or relayed reviewer findings to the fixer in fixit, which is real work.
- Per scenario: multi-4 has 4 such turns over 3 runs (cr 30.3k, out 186, $0.0150 each); multi-8 has 6 (cr 39.4k, out 216, $0.0189); fixit-live has 5 (cr 28.4k, out 136, $0.0113).
- Reports merged into a running turn ("mid" messages) happened only 9 times, mostly in buried and fixit. That is the only batching there is now.
- The second call of each wake-up exists only because the turn calls `team` to retire the worker, and the CLI must call the model again after a tool result to end the turn.

### (b) `[console]` lines
- All 7 console-triggered turns were the claim guard: `[console] <worker> is still working: do not tell the user it is done`. They were in chain ×2, contract, buried, team-shared ×2 and fixit-live.
- Every trigger was a false positive. The turn before always said "X is done. I'm still waiting on Y" (for example "Markup is done. I'm still waiting on the logic worker.").
- 6 turns only replied: 11 calls, 106k tokens, $0.028 in total, $0.0047 each. In the 7th (buried s1) the last report arrived during the nudge turn, so that turn did the real final work.
- No stall, idle-team, silent-worker or finish nudge fired in these runs.
- **Already fixed in the source after these runs.** `STILL_WAITING = /\bwaiting (?:on|for)\b/i` was added in `server/src/console/nudges.ts:253` and is used in `claimCheck` at `nudges.ts:275` (commit d3dfdd5, 2026-11-11). All 7 trigger texts contain "waiting on/for", so the current code should not send any of them. I checked this against the regex but did not run it.

### (c) Re-verification of work the worker reported as verified
- 55 of 72 delivered reports had a `**Verified**` section, and 66 of 72 used "verified/tested/ran/checked". Every multi-N report and every chain, contract, buried, team-shared and fixit-live report had one.
- Even so, the orchestrator read worker-written files or re-ran checks in 22 of 34 runs: 41 recheck calls, 537k tokens, $0.362 (cache write it caused included).
- multi-N: every run re-checked, with 2.3 to 3 calls per run at $0.011 to $0.025 per run. Typical commands were `Read kanban/app.js` (5.2k to 6.3k chars, followed by a 2.3k to 2.8k cache write), `node --check` on all app.js files, and `grep -o 'id="..."' index.html`.
- These rechecks led to one real fix: team-shared s1, a CSS `display:block` edit by sed. Two more were cosmetic: the fixit BOM regex rewritten from a literal BOM to `﻿`. No multi-N recheck changed anything.
- In multi-2 and multi-8 the orchestrator re-read each app.js as each report arrived ("Tip looks fine. Waiting on kanban."), so suspects (a) and (c) add up.

### (d) Brief size
- The `task` field is 90 to 98% of every spawn input. `owns` is 1 to 9%.
- Mean brief sizes: multi-2 763 chars per brief and 1,525 per run, against a 1,139-char request; multi-4 970 per brief and 2,587 per run, against 2,369; multi-8 1,328 and 3,985, against 4,636; chain 1,334 and 2,669, against 1,374; buried 1,634 and 3,268, against 1,838; team-shared 1,418 and 2,837, against 921; fixit-live 946 and 1,891, against 254.
- Verbatim reuse of the user's words is low: 4-word shingle overlap of 0 to 4%, and 13% in multi-8. The orchestrator **paraphrases the whole spec** into the briefs and adds its decisions ("cards without date last", "1-based pages", the DOM id contract). It does not paste it.
- The spawn call is the most expensive single call in every run: 1,091 to 1,807 output tokens, which is $0.011 to $0.018 and 15 to 25% of orchestrator cost. Roughly 70 to 80% of that output re-expresses spec text the user already wrote.
- In single-app team scenarios (chain, buried, team-shared) the briefs are 2 to 3× the request, because the DOM contract is written out in both briefs.

### (e) Text nobody needs
- Prose is tiny: 3.3 to 5.7 text blocks per run, 160 to 440 chars, about 40 to 110 tokens. The accepted `finish` JSON is 520 to 1,000 chars (about 130 to 250 tokens). That is user-facing and needed.
- Thinking is 36 to 916 tokens per run (fixit 154721 is the highest).
- The real cost is not the words. It is the **66 sentence-only API calls** ("Waiting for the workers to report."). Each one re-reads the whole context to emit 11 to 45 tokens: $0.158 in total, $0.0046 per run, and $0.0086 per run in multi-4.
- Restating the plan does not cost much in tokens. Long final summaries are not a problem: one closing line is allowed, and after `finish` the agent is stopped.

## 4. Worked examples (turn by turn)

**multi-4-team/sonnet-3** (orchestrator $0.094, team $0.292; avoidable $0.059: A $0.033, C $0.022, D $0.003)
- T0 task: 3 spawns (1,261 out), early `finish` → "waiting: 3 workers still running", sentence. 3 calls, $0.026.
- T1 report from list-dev (small-dev merged mid-turn): Read list/app.js, Read pomodoro + tip app.js, early `finish` again, `team {}`, "Still working; I'll wait". 5 calls, cr 61k, $0.036. Avoidable.
- T2 report from kanban-dev: Read kanban/app.js (6.3k chars → 2.8k cache write), grep ids of kanban and list, `finish`. 3 calls, $0.032. Only `finish` is needed.

**chain/sonnet-1** (orchestrator $0.083, team $0.175)
- T0 task: plan text and 2 spawns (1,565 out), `board add`, `team {}`, "Waiting for the workers' reports." 4 calls, $0.032. The board and team calls are extra.
- T1 report from markup: `team {retire markup}`, "Markup is done. I'm still waiting on the logic worker." 2 calls, $0.008. Avoidable.
- T2 `[console] logic is still working: do not tell the user it is done`: `board update`, "Waiting for `[result from logic]`." 2 calls, $0.006. A false positive, now fixed.
- T3 report from logic: `ls` plus jsdom probe, Read app.js (8.4k chars → 3.6k cache write), grep ids/src/href in index.html, `finish`. 4 calls, $0.036. The id grep is real integration; the full Read is not needed.

**fixit/sonnet-2 (154721)** (orchestrator $0.192 = 80% of the $0.241 team)
- T0 task: `git ls-files`, `ls`, `cat app.js index.html styles.css`, then 2 *read-only reviewers* ("I'll apply the fixes myself"). 5 calls, $0.033.
- T1 report from reviewer-logic (reviewer-csv merged mid-turn): **18 Bash calls** of sed, node -e, heredocs and `cat -A`, fighting Git Bash escaping of `\r\n` and BOM regexes ("Python isn't installed", "a stray raw CR character from my earlier sed"), then `finish`. 19 calls, cr 308k, out 5.7k, $0.159.
- The same pattern appears in fixit/163004 sonnet-2: the fixer was retired at T1, so the orchestrator applied the reviewer's findings itself in 12 calls ($0.091).

## 5. Where the behaviour comes from (top three avoidable items)

**1. One wake-up per report, each with a `team` retire call (A + D, about $0.017 to $0.033 per multi-N run)**
- `server/src/agent/manager.ts:2184-2201` `deliverReport`: each worker report is formatted, the roster line is appended (lines 2195-2199, `rosterReminders`), and it is sent at once.
- `server/src/agent/manager.ts:2255` `reportToParent` → `this.sendMessage(parent.config.id, message, { automated: true })`. Delivery is immediate and per report, with no hold while siblings are still working, so every report starts an orchestrator turn.
- `server/src/agent/roles.ts:63` (playbook): "Retire a worker with `team` when its piece is done and you have no more work for it; …". The model does this on every wake-up, which is the first call of the 2-call wait turn. Retiring on report could be automatic.
- `server/src/agent/roles.ts:64`: "Report progress to the user in one short message per step, not per worker result." The model still writes one line per result.
- `server/src/console/protocol.ts:18`: "`spawn` starts a worker: end your turn; its report arrives as \"[result from <name>]\"."
- `protocol.ts:19`: "`team` shows your workers and retires them." This line, together with `roles.ts:60` ("When a worker is silent, check `team` …"), invites the 21 `team {}` status calls. 11 of the 21 were in T0, right after the spawn reply had already printed the roster (`service.ts:807-809`).

**2. Re-checking work that arrived with a Verified section (C, $0.011 to $0.025 per multi-N run)**
- `server/src/agent/roles.ts:55`: "Finish only after every worker has reported and you have checked the deliverable the way the user will use it (open the app, run the tests) and fixed what fails."
- The model reads this as "re-read each worker's app.js". It even announces it at T0 ("I'll check each app when they report back") and acts on it per report.
- Nothing in the playbook says to trust a report's Verified section, or to limit itself to cross-worker seams: ids and script tags between markup and logic, or server plus client.
- The same sentence's "and fixed what fails", together with the retire rule at `roles.ts:63`, leads to the fixit self-patching. The fixer is retired before the reviewer reports, so the orchestrator fixes the findings itself (163004/sonnet-2).

**3. Claim-guard false positives (B, about $0.004 per affected run; already fixed) and early finishes and status calls (D)**
- `server/src/console/service.ts:665-667` `onAgentTurnEnd` → `claimCheck(...)` → `CLAIM_NUDGE` (`nudges.ts:202`: "`[console] ${name} is still working: do not tell the user it is done`").
- The fix is `STILL_WAITING` at `nudges.ts:253`, checked at `nudges.ts:275` (commit d3dfdd5, after these runs).
- Early `finish`: `protocol.ts:20` says "Call `finish` when the request is fully done, every worker has reported …", yet 7 early finishes happened. `service.ts:1068` (finishWaits) answers them softly with "waiting: N workers still running …; finish again when they report". It costs nothing but an extra call each time, so there is no pressure against it.
- Board calls: `protocol.ts:14`: "mark each `doing`/`done` as you go (never one update at the end)". That is 21 board calls ($0.071) in total, with the most in chain, buried and fixit-live.

Smaller item, not in the top three: briefs (suspect d). This is model behaviour with no single code line. The playbook does not tell the orchestrator that the worker can see the user's request. If the console attached the request, or the relevant section, to each brief, the spawn call could shrink from about 1,200 to about 300 output tokens (about $0.009 per run).

## What I could not determine
- Quality impact. I did not test whether batching reports or dropping rechecks changes scores. Rechecks found 1 real bug in 22 recheck turns, but that is too few to say they are useless in general. Per-report wake-ups are also what lets fixit relay reviewer findings to a still-running fixer, so batching must not hold reports while a sibling depends on them.
- Exact token attribution inside an API call (thinking versus text versus tool input). Only per-message totals exist. The 4 chars per token estimate for text is approximate.
- Whether the 170549 multi-N runs already had the `STILL_WAITING` fix: the folder predates commit d3dfdd5, but no claim nudge fired there either way.
- How much later cache reads shrink when earlier turns disappear. I did not count this, so A is a slight underestimate.
- The claim that the current claim guard suppresses all 7 nudges is inferred from the regex and the texts; I did not run it.
