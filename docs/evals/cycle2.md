# Cycle 2 measurement: what each setting did (2026-11-08)

Measurement analyst report for Wave 3 of docs/cycle2-plan.md. Source: the stored run folders under `evals/.runs/` (transcripts `*.cli.jsonl`,
`run.json`, `outcome.json` / `outcome.recheck.json`, `metrics.json`, `tokens.json`, `server.log`, per-run `data/console.db`). Nothing was
re-run and no source file was edited. Scripts: `.tmp/analysis2/` (git-ignored; `common.py` parses the stream-json, `extract.py` builds one record
per run, `gen_tables.py` / `gen_d.py` print the tables below).

**Defaults for every round:** Opus 5.5 orchestrator (`claude-opus-5-5`) and Sonnet 5.5 workers, `orchestratorTools=coordinator`,
`workerCacheTtl=5m`, 3 runs per arm, scenario `team` (three-piece notes app, 6 requirements) or `team-shared` (notes app with tags, tag filter,
CSV import/export, 10 outcome steps), all other cycle-2 settings off unless the arm names them. Block B uses a Sonnet 5.5 orchestrator.
Rounds ran in parallel on one machine between 23:17 and 23:50 local time (folder stamps `20261108-231755` to `20261108-234500`, runs started
19:17Z to 19:50Z). Cycle-1 reference: baseline `20261108-223149` ($0.540/run) and baseline-2 `20261108-224151` ($0.417/run).

**How the numbers were made.** USD is the CLI's `total_cost_usd` per agent (the `tokens.json` figure). "Orch" is the top-level agent, "worker"
is every other transcript of the run (a reviewer counts as a worker). Tokens are API tokens summed over calls, each call counted once (message
id). Prices that reproduce the CLI cost to the cent: Opus input $4, cache read $0.20, output $20, cache write **$8/M for the 1h bucket and $5/M
for the 5m bucket** (tested on all six runs of the TTL pair; the $7.50 per M for 1h in the task statement does not reproduce the CLI cost, $8 does).
"Longest gap" is the spacing of two consecutive assistant-event timestamps of the orchestrator, which includes generation and tool time, so it is
an upper bound on the idle time that decides a cache expiry.

## Arms

| arm | settings (on top of the defaults) | folder | scenario | runs | every criterion passed | note |
|---|---|---|---|---|---|---|
| baseline-3 | none | 20261108-231755 | team | 3 | 3/3 | fresh baseline for blocks A, C, E |
| ttl-all-5m | `orchestratorCacheTtl=5m` | 20261108-231758 | team | 3 | 3/3 | |
| effort-low | `orchestratorEffort=low` | 20261108-231800 | team | 3 | 3/3 | lever not applied, Finding 2 |
| board-auto | `boardAuto` | 20261108-232216 | team | 3 | 3/3 | |
| textcheck | `textFirstChecks` | 20261108-232219 | team | 3 | 3/3 | |
| brief | `briefLimit=900` | 20261108-232310 | team | 3 | 3/3 | |
| guards | `stallRule`, `claimGuard` | 20261108-233401 | team | 3 | 3/3 | |
| shared-baseline | none | 20261108-232712 | team-shared | 3 | 2/3 | run 3 harness crash; recheck 10/10 |
| shared-gate | `gate=report`, `briefSchema` | 20261108-232715 | team-shared | 3 | 3/3 | |
| shared-gate-brief-owns | + `ownership=block` | 20261108-232909 | team-shared | 3 | 3/3 | |
| shared-all-review | `gate=report+finish`, `briefSchema`, `ownership=block`, `reviewWorkers`, `teamShapes` | 20261108-233113 | team-shared | 3 | 2/3 | run 3 harness crash; recheck 10/10; no reviewer spawned |
| shared-all-review-2 | same settings, spawn schema and playbook now describe the kinds | 20261108-233938 | team-shared | 3 | 3/3 | reviewer spawned in 3/3 |
| sonnet-orch | Sonnet orchestrator, defaults | 20261108-233603 | team and team-shared | 3 + 3 | 2/3 + 2/3 | one refused finish in each scenario |
| sonnet-structured | Sonnet orchestrator, `gate=report`, `briefSchema`, `ownership=block`, `stallRule`, `claimGuard` | 20261108-234500 | team-shared | 3 | 2/3 | run 3: `spawned` (one spawn refused) |
| advisor | Sonnet orchestrator, `orchestratorAdvisor=opus` | 20261108-234230 | team and team-shared | 3 + 3 | 3/3 + 2/3 | team-shared run 3: one refused finish; advisor never called |
| revisit-delay-baseline | none, `--revisit-delay 6` | 20261108-233743 | revisit | 3 | 2/3 | run 3 `waited` (criterion false positive, see block A) |
| revisit-delay-ttl | `orchestratorCacheTtl=5m`, `--revisit-delay 6` | (placeholder: folder to come) | revisit | | | still running when this was written |

"Every criterion passed" is the run.json score (spawned, results, waited, behaved, models, finish, finish-clean, finish-soft, autonomous, app, and so
on). **The outcome check (app steps) passed in 100% of the runs of every arm** (21 of 21 `team` runs per set, 10 of 10 steps in every `team-shared`
run, the two crashed ones after the recheck). The outcome check therefore did not separate any arm from its baseline; where this report says
"quality unchanged" it means exactly that, at a ceiling.

## Findings that change how the arm numbers read

**Finding 1: with `briefSchema` off, the brief the orchestrator thinks it sends is partly dropped.** The `spawn` tool schema
(console-mcp/src/server.ts) always lists `goal`, `owns`, `given`, `done`, `check`, `items` and `kind`. With `briefSchema` off the server parses the
fields but only the free-text `task` is delivered to the worker (server/src/console/service.ts: `structured = quality.briefSchema && hasBriefFields`;
the worker's first user message in every transcript equals the `task` text, e.g. 314 and 171 characters). In 12 of the 24 Opus
runs of the `briefSchema`-off `team` and `team-shared` arms (21 + 3; the `starved` column of the tables), and in 3 of 3 runs of the revisit-delay
baseline, the orchestrator put the whole contract into `given`
(2,000-2,900 chars) and wrote a pointer in `task` ("Write index.html and styles.css per the contract in `given`"). The worker never saw it: it
searched the disk for a file called `given*` (5-6 Bash/Glob calls), then sent a `request` to the orchestrator (1-2 per run) and worked on that answer.
Effect, from the data: the 10 cycle-2 Opus `team` runs with a starved spawn cost $0.559 (workers $0.177, 16.7 worker API turns, 18.3 orchestrator
calls); the 11 clean ones $0.485 (workers $0.117, 5.4 worker turns, 17.5 orchestrator calls). That is +$0.074/run (+15%), as large as the biggest lever
effect in this report and unevenly spread over the arms (starved runs: baseline-3 2/3, ttl-all-5m 1/3, effort-low 0/3, board-auto 2/3, textcheck 1/3,
brief 1/3, guards 3/3; `team-shared` shared-baseline 2/3, the `briefSchema`-on arms 0/12; Sonnet orchestrators 0 of 15 because they put everything in
`task`). Cycle-1 baselines predate the fields and have none. Every per-arm USD below should be read with this next to it. It also means the
`team-shared` "gate" arms are cheaper than shared-baseline mostly because `briefSchema` delivers the brief, not because of the gate.

**Finding 2: `orchestratorEffort=low` never reached the command line.** `buildLaunch` uses `config.effort ?? orchEffort`, so a per-agent effort wins.
Every orchestrator row in the run databases has `effort='medium'` (`agents.effort`; `createAgent` defaults it, and the eval harness passes
`effort: ctx.effort`, default `medium`, evals/subagents/args.ts), in baseline-3 and in effort-low alike; the settings table of the effort-low round
does hold `orchestratorEffort=low`. The argv itself is not stored anywhere (not in `server.log`, not in `run.json`), so "no `--effort low`" is
inferred from the code and the database, not observed.

**Finding 3: parallel rounds on one machine interfered with each other's checks.** The orchestrators' own end-to-end checks use `/tmp/nt` and Chrome
debug port 9333. Two orchestrator messages say so: ttl-all-5m run 1 ("Another process seems to share `/tmp/nt`") and brief run 2 ("A different
process is also using `/tmp/nt` and port 9333, and its test output got mixed into mine"); brief run 2 then spent ten more API calls (25 in total,
$0.606 orchestrator). Twenty of the 51 cycle-2 runs touched `/tmp/nt` or port 9333, so more cases may exist that the model did not remark on.

**Finding 4: concurrent rounds share the first-call prefix cache.** The orchestrator's first call writes 7,275 tokens (the fixed prefix) in baseline-3
runs 1 and 2 and only 215 in baseline-3 run 3 and in all three ttl-all-5m runs: those started within seconds of baseline-3 and read the 1h prefix
that baseline-3 had just written. That is worth $0.058 per run at the 1h rate and sits in the baseline-3 mean (4,922 tokens) but not in the ttl arm.

**Finding 5: the gate and the claim check produced only false alarms in these data.** Details in block D: 7 "claimed but not written" lines
(9 paths) and 5 red-gate lines in 3 runs; all 9 paths exist in the final work folders and were written by the named worker through Bash heredocs, `echo >`
and `sed -i` (the detector only counts Write/Edit tool calls), and all 5 red lines were command or environment problems (cmd.exe quoting, the repo's
parent `package.json` with `"type":"module"`), none an app defect.

## Block A: price levers (scenario `team`)

### 1. ttl-all-5m (`orchestratorCacheTtl=5m`)

| arm | run | orch API calls | cache write 5m (tok) | cache write 1h (tok) | write USD actual | same tokens at 1h | saved | first-call write (tok) | calls with write >5k after the first (tok) | longest gap between orch calls (s) | orch USD | run USD | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | 17 | 0 | 23391 | $0.1871 | $0.1871 | $0.0000 | 7275 | none | 16 | $0.391 | $0.545 | pass |
| baseline-3 | 2 | 17 | 0 | 25587 | $0.2047 | $0.2047 | $0.0000 | 7275 | none | 48 | $0.437 | $0.599 | pass |
| baseline-3 | 3 | 16 | 0 | 15081 | $0.1206 | $0.1206 | $0.0000 | 215 | call 13: 5130 | 24 | $0.318 | $0.432 | pass |
| **baseline-3 mean** |  | 16.7 | 0 | 21353 | $0.1708 | $0.1708 | $0.0641 | 4922 |  | 29 | $0.382 | $0.525 |  |
| ttl-all-5m | 1 | 20 | 16179 | 0 | $0.0809 | $0.1294 | $0.0485 | 215 | none | 17 | $0.316 | $0.431 | pass |
| ttl-all-5m | 2 | 18 | 17097 | 0 | $0.0855 | $0.1368 | $0.0513 | 215 | none | 30 | $0.334 | $0.457 | pass |
| ttl-all-5m | 3 | 22 | 21733 | 0 | $0.1087 | $0.1739 | $0.0652 | 215 | none | 25 | $0.363 | $0.500 | pass |
| **ttl-all-5m mean** |  | 20.0 | 18336 | 0 | $0.0917 | $0.1467 | $0.0550 | 215 |  | 24 | $0.338 | $0.463 |  |

Reading ("saved" in the baseline rows is what the same tokens would have saved at 5m, not something that happened):

- **Mechanism fired.** All 55,009 orchestrator cache-write tokens of the three runs (16,179 / 17,097 / 21,733) are in the `ephemeral_5m_input_tokens`
  bucket and none in the 1h bucket; baseline-3 has 100% in the 1h bucket. The CLI cost of the orchestrator equals the price table above to the cent
  in both arms.
- **Saving.** 5m write is $5/M against $8/M, so each token written saves $3/M: $0.0485 / $0.0513 / $0.0652 per run, **$0.055 per run on average**, 11.9% of
  this arm's run cost ($0.463) and 16% of its orchestrator cost ($0.338). The saving is exact for the tokens written; it does not depend on the noise.
  The arm's raw orchestrator cost against baseline-3 ($0.338 vs $0.382, -$0.044) is smaller than the price effect because the ttl runs made more calls
  (20.0 vs 16.7, run 1 lost turns to the `/tmp/nt` collision) and because of Finding 4 (baseline-3 paid a 7,275-token prefix write in two runs: -$0.039
  for the ttl arm). Excluding the first call, the ttl runs wrote 18.1k tokens against 16.4k.
- **Cold rewrites.** No call after the first wrote more than 5k tokens in the ttl arm; baseline-3 run 3 has one (5,130 on call 13, the call after three
  screenshots, not a cold rewrite: the cache read on that call is intact). The longest gap between two orchestrator calls was 17 / 30 / 25 s (baseline-3
  16 / 48 / 24 s; cycle 1: 122 s once). Nothing came near 5 minutes, so these runs could not have expired a 5m cache.
- **What the data cannot show:** the cost of a real wake after more than 5 minutes (every run here is under three minutes of orchestrator time). That
  is what the revisit-with-delay round is for.

**Verdict: yes as claimed** (price effect exact at $0.055/run; quality 3/3; cold-wake cost unmeasured until the revisit-delay round).

### 2. effort-low (`orchestratorEffort=low`)

| arm | run | --effort in argv (inferred, see text) | orch API calls | orch output tok | thinking tok (estimate) | thinking share | output tok / call | orch USD | run USD | criteria |
|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | medium | 17 | 7959 | 1229 | 15% | 468 | $0.391 | $0.545 | pass |
| baseline-3 | 2 | medium | 17 | 9168 | 1067 | 12% | 539 | $0.437 | $0.599 | pass |
| baseline-3 | 3 | medium | 16 | 7745 | 1302 | 17% | 484 | $0.318 | $0.432 | pass |
| effort-low | 1 | medium | 13 | 7343 | 652 | 9% | 565 | $0.289 | $0.386 | pass |
| effort-low | 2 | medium | 14 | 6784 | 870 | 13% | 485 | $0.280 | $0.405 | pass |
| effort-low | 3 | medium | 14 | 7094 | 1332 | 19% | 507 | $0.327 | $0.455 | pass |
| c1-baseline-2 | 1 | medium | 15 | 6188 | 727 | 12% | 413 | $0.268 | $0.385 | pass |
| c1-baseline-2 | 2 | medium | 14 | 6058 | 591 | 10% | 433 | $0.272 | $0.418 | pass |
| c1-baseline-2 | 3 | medium | 14 | 7538 | 1010 | 13% | 538 | $0.306 | $0.448 | FAIL finish,finish-clean |

- **Did argv carry `--effort low`?** Almost certainly not: see Finding 2. Both arms have `agents.effort = 'medium'` for the orchestrator row and the
  harness passes `medium` explicitly, which wins over the setting. The stored logs have no argv; this is an inference.
- The numbers are consistent with no effect: orchestrator output 7,074 tokens/run against 8,291 (baseline-3) and 6,595 (cycle-1 baseline-2); thinking
  share 9% / 13% / 19% against 12% / 15% / 17% (the thinking figure is the CLI's `thinking_tokens` estimate, not billed separately); 13.7 API calls against
  16.7 and 14.3; orchestrator cost $0.299 against $0.382 and $0.282. The arm sits inside the spread of the three baselines (below).

**Verdict: harness issue** (the lever was not applied; the arm is a fourth baseline). Fix needed before it can be measured: let the setting fill in
when the harness's effort is the default, or have the harness pass no effort.

### 1b. Cold wake after a six-minute wait (revisit-delay-baseline, 20261108-233743, `revisit --revisit-delay 6`, orchestrator on the 1h cache)

The user comes back six minutes after the first `finish`. For each agent the first API call after a gap of more than 200 s (the calls are
the wake calls; list prices: Opus 1h write $8/M, input $4, read $0.20, output $20; Sonnet 5m write $2.5/M, read $0.20, output $10):

| run | agent | gap before the call | cache write on the wake call (bucket) | cache read on it | cache read on the call before | wake-call USD |
|---|---|---|---|---|---|---|
| 1 | orchestrator (Opus, 1h) | 364 s | 450 (1h) | 21,188 | 20,664 | $0.0161 |
| 1 | logic (Sonnet, 5m) | 444 s | 8,174 (5m) | 6,662 | 13,183 | $0.0246 |
| 1 | ui | not revived (no gap) | | | | |
| 2 | orchestrator | 365 s | 489 (1h) | 26,750 | 26,222 | $0.0155 |
| 2 | logic-2 | 492 s | 9,642 (5m) | 6,662 | 13,444 | $0.0263 |
| 2 | ui-2 | 509 s | 7,606 (5m) | 5,734 | 8,853 | $0.0239 |
| 3 | orchestrator | 365 s | 493 (1h) | 23,749 | 23,278 | $0.0248 |
| 3 | logic-3 | 435 s | 5,981 (5m) | 5,734 | 8,562 | $0.0217 |
| 3 | ui-3 | 437 s | 6,467 (5m) | 6,662 | 12,036 | $0.0225 |

- **Orchestrator (1h cache): no cold wake.** The wake call wrote 450-493 tokens (the new user message) and read 21-27k from the cache, the same as the call
  before the gap. Wake-call cost $0.016 / $0.016 / $0.025; the gap itself (364-365 s) is above the 5 minutes a 5m cache would last.
- **Revived workers (5m cache, `workerCacheTtl=5m`): cold.** Each wake call rewrote 6.0-9.6k tokens at the 5m rate and read only 5.7-6.7k, the fixed prefix that the other
  agents of the round keep warm; the cache read fell from 8.6-13.4k to that figure, not to zero. $0.022-$0.026 per revived worker; five revivals in three runs.
- Wake calls per run: $0.041 / $0.066 / $0.069, mean $0.058 = 7.4% of the mean run cost ($0.790). The workers' share is the cold part ($0.022-0.026 each, about
  3x what a warm call of the same size costs).
- **Estimate for the 5m orchestrator pair (not measured):** if the orchestrator had been on 5m, its wake call would have behaved like the workers': reading ~6k of
  the prefix and rewriting the rest of its 21.6k / 27.2k / 24.2k token context at $5/M instead of reading it at $0.2/M, about +$0.075 / +$0.102 / +$0.087
  (mean +$0.088) per wake. The measured saving of the 5m TTL on a run without a wait is $0.055. Break-even is a user who returns after more than 5 minutes
  in about 6 of 10 runs. The measured pair `revisit-delay-ttl` replaces this estimate.
- **Run 3, `waited` failed, and the data say the criterion was wrong, not the orchestrator.** The criterion's quoted text is the orchestrator's call-5 message:
  "Neither file exists, and the workers say the `given` field never reached them. So the earlier "done" reports were wrong. I'll send them the contract
  directly." That message retracts completion; it matched on the word "done" while `ui-3` had not yet delivered its second result. The underlying fault is
  Finding 1: all three revisit-delay runs spawned workers with the contract in `given` and a pointer in `task` (runs 2 and 3: both workers answered "the `given`
  contract is missing" and the orchestrator re-sent it by `message`; run 1: `ui` "never saw the full DOM contract" and guessed). One real slip in run 3:
  at call 4, before reading anything, the orchestrator marked board items b1 and b2 `done` and then ran `cat index.html`, which failed; it corrected
  the board at call 6. The run's wall time and the starved workers explain why the revisit cost ($0.790) is above cycle 1's.
- What the data cannot show: the 1h-vs-5m wake difference for the orchestrator, and a revival after more than the 6-minute delay.

**Verdict (revisit-delay-baseline): the 1h orchestrator stays warm across six minutes (yes, no cold wake at $0.016-0.025); revived 5m workers rewrite 6-10k tokens
($0.022-0.026 each); `waited` failure is a criterion false positive caused by Finding 1.**

## Block C: diet levers (scenario `team`)

### 3. board-auto (`boardAuto`)

| arm | run | spawn calls | spawns with `items` | spawn replies "items bN assigned" | board calls | solo board turns | USD of solo board turns | orch USD | run USD | orch API calls | brief starved (Finding 1) | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | 2 | 2 | 0 | 3 | 3 | $0.0258 | $0.391 | $0.545 | 17 | yes | pass |
| baseline-3 | 2 | 2 | 2 | 0 | 6 | 4 | $0.0328 | $0.437 | $0.599 | 17 | yes | pass |
| baseline-3 | 3 | 2 | 2 | 0 | 5 | 4 | $0.0478 | $0.318 | $0.432 | 16 | no | pass |
| board-auto | 1 | 2 | 2 | 2 | 3 | 2 | $0.0262 | $0.556 | $0.693 | 21 | no | pass |
| board-auto | 2 | 2 | 2 | 2 | 4 | 3 | $0.0234 | $0.358 | $0.531 | 14 | yes | pass |
| board-auto | 3 | 2 | 2 | 2 | 3 | 3 | $0.0238 | $0.307 | $0.510 | 19 | yes | pass |

- **Mechanism fired.** All six spawns of the arm carry `items` and all six replies add "items bN assigned" (none of the baseline-3 replies do). Note
  that the orchestrator passes `items` in baseline-3 too (6 of 6): the schema offers it regardless of the setting, so "spawn calls that carried items"
  does not distinguish the arms; the reply line does.
- **Effect.** Solo board turns (turns whose only tool call was `board`, from `tokens.json`) 2.7 against 3.7 per run; board calls 3.3 against 4.7;
  **USD of the solo board turns $0.0245 against $0.0355 per run (-$0.011, about 2% of a run)**. The saved call is the "mark b1 doing" update. The
  orchestrator still called `board` to add the items and to mark them done in all three runs (every run ends "ok 3/3, all done" before `finish`), so
  the `finish` closes-everything path was not exercised.
- The arm's run cost ($0.578) is higher than baseline-3's ($0.525); the difference is run 1 (21 orchestrator calls, 13 Bash calls, $0.556 orchestrator)
  and two starved runs; it is not an effect of the lever.

**Verdict: yes as claimed** (fires, removes about one solo board turn per run, $0.011/run, below the 5% rule).

### 4. textcheck (`textFirstChecks`)

| arm | run | orch Read of .png | distinct turns that read one | cache write on the call(s) after (tok) | orch cache write total (tok) | orch Bash | of which browser/headless | node/DOM | other | orch API calls | orch USD | run USD | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | 2 | 1 | 2014 | 23391 | 4 | 3 | 0 | 1 | 17 | $0.391 | $0.545 | pass |
| baseline-3 | 2 | 1 | 1 | 1282 | 25587 | 5 | 3 | 0 | 2 | 17 | $0.437 | $0.599 | pass |
| baseline-3 | 3 | 3 | 1 | 5130 | 15081 | 6 | 4 | 1 | 1 | 16 | $0.318 | $0.432 | pass |
| textcheck | 1 | 1 | 1 | 864 | 13421 | 6 | 3 | 1 | 2 | 15 | $0.299 | $0.414 | pass |
| textcheck | 2 | 1 | 1 | 543 | 19096 | 7 | 3 | 1 | 3 | 20 | $0.393 | $0.574 | pass |
| textcheck | 3 | 1 | 1 | 815 | 14461 | 6 | 3 | 1 | 2 | 17 | $0.334 | $0.457 | pass |

- **Screenshots (Read of a .png): 1 per run in all three runs against 2 / 1 / 3 (mean 2.0).** The cache write on the call after the screenshot read was
  864 / 543 / 815 tokens (mean 741) against 2,014 / 1,282 / 5,130 (mean 2,809); at $8/M that is $0.017 per run. The image stays in the context for the
  remaining calls and is re-read from cache there; that part is not in the figure above.
- **Text/DOM checks instead:** orchestrator Bash 6.3 per run against 5.0, with a node/DOM check in each run (1.0 against 0.3) and the same 3 headless-browser
  commands in both arms. The playbook allows one small screenshot, and every run took exactly one. The check was added; the browser run stayed.
- Run cost $0.482 against $0.525; the difference is inside the baseline spread (run 2 was starved).

**Verdict: yes as claimed** (one screenshot per run, post-screenshot cache write -74%; total effect about $0.02/run, below 5%).

### 5. brief (`briefLimit=900`)

| arm | run | `task` chars (per spawn) | all brief fields chars | "brief was N chars" lines | worker API turns | worker output tok | orch tokens | worker tokens | total tokens | orch API calls | orch USD | worker USD | run USD | brief starved |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | 171/314 | 2160/2816 | none | 15 | 8958 | 252.3k | 153.8k | 406.1k | 17 | $0.391 | $0.154 | $0.545 | yes |
| baseline-3 | 2 | 178/118 | 2289/2873 | none | 18 | 9442 | 278.5k | 185.0k | 463.4k | 17 | $0.437 | $0.162 | $0.599 | yes |
| baseline-3 | 3 | 2731/3364 | 3274/3863 | none | 5 | 7934 | 232.5k | 60.5k | 293.0k | 16 | $0.318 | $0.115 | $0.432 | no |
| brief | 1 | 270/277 | 2539/3087 | none | 15 | 9877 | 363.4k | 158.2k | 521.5k | 22 | $0.412 | $0.168 | $0.580 | yes |
| brief | 2 | 2207/2820 | 2434/3112 | brief was 2207 chars; brief was 2820 chars | 4 | 6760 | 530.5k | 45.3k | 575.8k | 25 | $0.606 | $0.096 | $0.702 | no |
| brief | 3 | 2459/3091 | 2876/3629 | brief was 2459 chars; brief was 3091 chars | 4 | 7875 | 340.3k | 47.6k | 387.9k | 19 | $0.395 | $0.110 | $0.505 | no |
| c1-baseline | 1 | 872/1731 | 872/1731 | none | 11 | 13015 | 411.2k | 159.7k | 570.9k | 24 | $0.439 | $0.222 | $0.660 | no |
| c1-baseline | 2 | 2928/2555 | 2928/2555 | none | 12 | 9990 | 273.6k | 142.0k | 415.6k | 17 | $0.375 | $0.176 | $0.551 | no |
| c1-baseline | 3 | 2642/3688 | 2642/3688 | none | 5 | 7120 | 197.6k | 57.5k | 255.1k | 13 | $0.292 | $0.118 | $0.411 | no |
| c1-baseline-2 | 1 | 2131/3001 | 2131/3001 | none | 5 | 6972 | 219.2k | 58.6k | 277.8k | 15 | $0.268 | $0.117 | $0.385 | no |
| c1-baseline-2 | 2 | 2253/2645 | 2253/2645 | none | 6 | 8940 | 204.6k | 75.8k | 280.4k | 14 | $0.272 | $0.145 | $0.418 | no |
| c1-baseline-2 | 3 | 3027/3942 | 3027/3942 | none | 4 | 8882 | 225.1k | 50.9k | 276.0k | 14 | $0.306 | $0.142 | $0.448 | no |

- **Did the cap fire?** In runs 2 and 3, on all four spawns: "brief was 2207 / 2820 / 2459 / 3091 chars; keep briefs under 900)". Run 1 got no line.
  The lines are appended to the spawn reply, i.e. after the worker has started, and the orchestrator did not shorten or re-send anything after them.
- **Why it changed nothing:** the cap reads `task` only. Total brief characters (task + given + goal + done + check) are 5.9k per run against 5.8k in
  baseline-3, and run 1 stayed under the cap only because it put the contract into `given` (277 and 270 `task` chars; starved, Finding 1).
- **The higher total (495k tokens per run, against 388k for baseline-3) is the orchestrator.** Orchestrator tokens 411k against 254k (baseline-3) and 233k (cycle-1
  baseline-2); worker tokens 84k against 133k. Orchestrator API calls 22 / 25 / 19 against 17 / 17 / 16. Run 2 (576k tokens, the arm's maximum) is
  the `/tmp/nt` + port 9333 collision of Finding 3 (14 Bash calls, ten calls spent on its own end-to-end test). Run 1 (522k) is starved, run 3 (388k) is
  clean.
- **Lever or noise?** Noise and interference. The nine Opus `team` baselines (cycle-1 baseline, baseline-2, baseline-3) span $0.385-$0.660 per run and
  13-24 orchestrator calls with a standard deviation of $0.097 (20%); the brief arm's three runs sit at $0.505, $0.580, $0.702. No effect of the lever
  on briefs could occur because briefs were not shorter.

**Verdict: fired but no effect** (cap on the wrong field, applied after the spawn; the arm's extra cost is not the lever).

## Block D: structures on `team-shared`

D tables. Quality first. `soloBoardTurns`, `screenshots`, `verificationPerWorker` and `gateRed` are the `metrics.json` section `h`; "spawns with
goal/owns/done/check" counts the spawns that carried the field; "reports" are the `[result from ...]` messages the orchestrator received.

| arm | run | outcome steps | run criteria | writeConflicts | claimedNotWritten (metric) | soloBoardTurns | screenshots | verificationPerWorker | gateRed | spawns with goal/owns/done/check | reports (five headings / non-empty Verified) | "gate failed" bounces | "no Verified section" bounces | "claimed but not written" lines | denied writes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| shared-baseline | 1 | 10/10 | pass | 0 | 0 | 1 | 1 | 1 | 0 | 2/2/0/2 of 2 | 2 (0 / 0) | 0 | 0 | 0 | 0 |
| shared-baseline | 2 | 10/10 | pass | 0 | 0 | 2 | 1 | 2 | 0 | 2/2/2/2 of 2 | 4 (0 / 0) | 0 | 0 | 0 | 0 |
| shared-baseline | 3 | 10/10 (recheck) | FAIL app (harness crash) | 0 | 0 | 1 | 1 | 3 | 0 | 2/2/2/2 of 2 | 5 (0 / 0) | 0 | 0 | 0 | 0 |
| shared-gate | 1 | 10/10 | pass | 0 | 0 | 1 | 0 | 2 | 1 | 2/2/2/2 of 2 | 2 (2 / 2) | 1 | 0 | 0 | 0 |
| shared-gate | 2 | 10/10 | pass | 0 | 1 | 2 | 1 | 2 | 1 | 2/2/2/2 of 2 | 2 (2 / 2) | 1 | 0 | 1 | 0 |
| shared-gate | 3 | 10/10 | pass | 0 | 1 | 1 | 0 | 1 | 0 | 2/2/2/0 of 2 | 2 (2 / 2) | 0 | 0 | 1 | 0 |
| shared-gate-brief-owns | 1 | 10/10 | pass | 0 | 2 | 0 | 0 | 2.5 | 0 | 2/2/2/2 of 2 | 2 (2 / 2) | 0 | 0 | 1 | 1 |
| shared-gate-brief-owns | 2 | 10/10 | pass | 0 | 0 | 1 | 1 | 0.5 | 0 | 2/2/2/2 of 2 | 2 (2 / 2) | 0 | 0 | 0 | 0 |
| shared-gate-brief-owns | 3 | 10/10 | pass | 0 | 0 | 1 | 1 | 5.5 | 3 | 2/2/2/2 of 2 | 3 (3 / 3) | 3 | 0 | 0 | 0 |
| shared-all-review | 1 | 10/10 | pass | 0 | 0 | 0 | 1 | 3 | 0 | 2/2/2/1 of 2 | 2 (2 / 2) | 0 | 1 | 0 | 1 |
| shared-all-review | 2 | 10/10 | pass | 0 | 0 | 0 | 1 | 0.5 | 0 | 2/2/2/1 of 2 | 2 (2 / 2) | 0 | 0 | 0 | 0 |
| shared-all-review | 3 | 10/10 (recheck) | FAIL app (harness crash) | 0 | 2 | 2 | 1 | 2 | 0 | 2/2/2/1 of 2 | 2 (2 / 2) | 0 | 0 | 1 | 0 |
| shared-all-review-2 | 1 | 10/10 | pass | 0 | 0 | 2 | 1 | 3 | 0 | 3/2/2/1 of 3 | 5 (4 / 4) | 0 | 1 | 0 | 0 |
| shared-all-review-2 | 2 | 10/10 | pass | 0 | 1 | 2 | 1 | 0.33 | 0 | 3/2/2/2 of 3 | 3 (2 / 2) | 0 | 0 | 1 | 0 |
| shared-all-review-2 | 3 | 10/10 | pass | 0 | 1 | 0 | 1 | 2 | 0 | 3/2/2/1 of 3 | 3 (2 / 2) | 0 | 0 | 1 | 0 |

Cost and tokens per run:

| arm | run | run USD | orch USD | worker USD (incl. reviewer) | orch tokens | worker tokens | total tokens | orch API calls | worker API turns | agents spawned | wall s | brief starved (Finding 1) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| shared-baseline | 1 | $0.536 | $0.410 | $0.126 | 307k | 75k | 382k | 17 | 6 | 2 | 136 | no |
| shared-baseline | 2 | $0.620 | $0.412 | $0.208 | 344k | 160k | 504k | 19 | 13 | 2 | 144 | yes |
| shared-baseline | 3 | $0.995 | $0.607 | $0.389 | 590k | 328k | 919k | 28 | 21 | 2 | 412 | yes |
| **shared-baseline mean** |  | $0.717 | $0.476 | $0.241 | 414k | 188k | 602k | 21.3 | 13.3 | 2.0 | 231 |  |
| shared-gate | 1 | $0.524 | $0.347 | $0.177 | 252k | 136k | 387k | 16 | 10 | 2 | 142 | no |
| shared-gate | 2 | $0.425 | $0.270 | $0.155 | 192k | 115k | 307k | 13 | 9 | 2 | 101 | no |
| shared-gate | 3 | $0.390 | $0.259 | $0.132 | 177k | 73k | 250k | 13 | 6 | 2 | 106 | no |
| **shared-gate mean** |  | $0.446 | $0.292 | $0.155 | 207k | 108k | 315k | 14.0 | 8.3 | 2.0 | 116 |  |
| shared-gate-brief-owns | 1 | $0.457 | $0.287 | $0.170 | 201k | 157k | 358k | 14 | 11 | 2 | 116 | no |
| shared-gate-brief-owns | 2 | $0.391 | $0.267 | $0.124 | 182k | 49k | 232k | 13 | 4 | 2 | 122 | no |
| shared-gate-brief-owns | 3 | $0.617 | $0.333 | $0.284 | 248k | 364k | 611k | 16 | 22 | 2 | 145 | no |
| **shared-gate-brief-owns mean** |  | $0.488 | $0.296 | $0.193 | 210k | 190k | 400k | 14.3 | 12.3 | 2.0 | 128 |  |
| shared-all-review | 1 | $0.534 | $0.297 | $0.237 | 174k | 258k | 431k | 13 | 17 | 2 | 159 | no |
| shared-all-review | 2 | $0.422 | $0.290 | $0.132 | 206k | 79k | 286k | 15 | 7 | 2 | 116 | no |
| shared-all-review | 3 | $0.477 | $0.321 | $0.156 | 213k | 141k | 354k | 14 | 11 | 2 | 145 | no |
| **shared-all-review mean** |  | $0.478 | $0.303 | $0.175 | 198k | 159k | 357k | 14.0 | 11.7 | 2.0 | 140 |  |
| shared-all-review-2 | 1 | $0.700 | $0.418 | $0.282 | 320k | 301k | 621k | 20 | 20 | 3 | 171 | no |
| shared-all-review-2 | 2 | $0.523 | $0.371 | $0.152 | 147k | 84k | 231k | 10 | 8 | 3 | 129 | no |
| shared-all-review-2 | 3 | $0.578 | $0.374 | $0.204 | 288k | 179k | 467k | 17 | 14 | 3 | 158 | no |
| **shared-all-review-2 mean** |  | $0.600 | $0.387 | $0.213 | 252k | 188k | 440k | 15.7 | 14.0 | 3.0 | 153 |  |

**Quality.** Every `team-shared` run passed 10 of 10 outcome steps, baseline included (the two harness crashes, shared-baseline run 3 and shared-all-review
run 3, are `browser.newContext: Target page, context or browser has been closed`; `outcome.recheck.json` re-judged both as 10/10). Quality signals:
`writeConflicts` 0 in all 15 runs (so ownership had nothing to prevent), `gateRed` 0 / 2 / 3 / 0 / 0 per arm, `verificationPerWorker` means 2.0 / 1.7 /
2.8 / 1.8 / 1.8 (shared-baseline / gate / gate-brief-owns / all-review / all-review-2): no arm separates from the baseline, and the
metric's own spread inside an arm (0.33 to 5.5) is larger than the differences. The structured arms do produce the typed report: 27 of the 27 delivered
build reports of the structured arms have the five headings and a non-empty Verified section (the 3 reviewer reports are free-form PASS text), against no typed
section in the 11 baseline reports (the baseline's
verification is free text; its `verificationPerWorker` is 1 / 2 / 3).

**Mechanism by arm.**

- **shared-gate (`gate=report`, `briefSchema`): fired, no quality effect, 2 false reds.** `check` was given on 4 of 6 spawns (none in run 3, so no gate
  there) and ran on report. Two reds, both on the ui worker of runs 1 and 2: the orchestrator's check was `grep -c 'id="a"\|id="b"' index.html`; the gate
  runs it through `cmd.exe` where single quotes do not quote ("grep: Trailing backslash", then "id: '=note-title\\': no such user"). The worker
  re-ran the check, found the files fine and reported again; the second report passed or carried the red line. No app defect was caught.
- **shared-gate-brief-owns (+ `ownership=block`): fired, no quality effect, one run got expensive.** One denied write in run 1 (`csv-test.js`, a scratch
  test file the logic worker wanted next to the app; "is owned by another worker or your parent"). Run 3 had three red lines: the ui worker's grep again hit
  the `cmd.exe` quoting problem ("'note-title' is not recognized as an internal or external command"), and the logic worker's check
  `node -e "const m=require('./app.js') ..."` failed twice with "m.toCSV is not a function" because the repo's `C:\agent-console\package.json` has
  `"type":"module"` and the work folder inherits it, so `require()` of a classic browser script returns an empty namespace. The worker worked out the cause,
  asked the orchestrator for approval to add `work/package.json` with `{"type":"commonjs"}` and used 22 API turns ($0.284 worker cost, the most of any D run).
  Workers left a `package.json` in the final work folder in three D runs (shared-gate 2, shared-all-review 3, shared-all-review-2 3; three `claimed but not written` lines are about it).
- **shared-all-review (first round): the reviewer was never spawned (0 of 3).** The spawn schema and the playbook did not yet describe the kinds, and
  all six spawns are `kind: build`. So `reviewWorkers` and `teamShapes` were not exercised; the arm measures `gate=report+finish`, `briefSchema`,
  `ownership=block` alone. One "your report has no Verified section" bounce (run 1, the css worker; it re-ran and re-reported) and one denied write
  (`rt.js` under `AppData\Local\Temp`, outside the work folder). `gate=report+finish` needs `gateCommand`, which these runs did not set, so the finish gate
  ran nothing (no "gate:" line on a finish).
- **shared-all-review-2 (kinds described): reviewer spawned in 3 of 3.** Each reviewer is read-only (it used only Read, 3-4 calls, no Bash, did not open the app:
  every report says "I did not open the app in a browser" and run 3 adds that it did not run node on the CSV code) and answered PASS in all three. Run 1's
  PASS listed three small problems (dead focus rules in the css, two status messages), and the orchestrator sent fixes to the js worker and edited the css
  itself; runs 2 and 3 produced no review-driven change (the orchestrator had its own end-to-end test with screenshot in each). Reviewer cost
  $0.052 / $0.051 / $0.043 (mean $0.049, 8% of the arm's $0.600 run; 2-3 turns, 33k / 20k / 21k tokens). The arm costs $0.600/run against
  $0.478 for the same settings without a reviewer: $0.05 of the $0.12 difference is the reviewer, the rest is a third spawn turn plus more orchestrator
  and worker calls, inside the noise of n=3. There is no evidence in these runs that the reviewer found something nobody else would: the outcome check
  was 10/10 in every run and the review looked at the code only.

**Bounces and claims, all arms.** "Gate failed" 5 lines in 3 runs (all false reds, see above), "no Verified section" 2 (all-review run 1, all-review-2 run 1;
the worker re-ran its check and reported again), denied writes 2 (both scratch files), `claimed but not written` 7 lines in 6 runs (shared-gate runs 2, 3,
gate-brief-owns run 1, all-review run 3, all-review-2 runs 2, 3; plus sonnet-structured run 2 in block B). **Were they true? No, all seven were false.**
For each line I took the claimed paths (9 in total: package.json three times, app.js three times, test-csv.cjs, index.html, styles.css) and looked in
the worker's transcript for the tool call that produced the file and in the final work folder: every file exists, and each was created by that worker
through a Bash command (heredoc `cat > f <<EOF`, `echo ... > package.json`, `sed -i`, a python rewrite). `claimedNotWritten` is built from the
Write/Edit tool calls only. The metric `claimedNotWritten` (h) therefore overstates by the number of files a worker wrote through Bash, and in this
scenario workers write that way routinely. The claim check as built cannot yet tell a true claim from a false one.

**Verdicts, block D** (all on a quality ceiling: no arm moves the outcome check, so none is shown to *raise* quality on this scenario; their cost and noise
are the only differences the data can show):

- shared-gate: fired but no effect on quality; harness issue on the gate command (cmd.exe quoting).
- shared-gate-brief-owns: fired but no effect on quality (ownership denied 1 scratch write, 0 conflicts to prevent); harness issue on the gate command
  (cmd.exe quoting and the parent `package.json`).
- shared-all-review (first round): not exercised (reviewer and shapes not used); the gates and bounces of the rest fired as in the arms above.
- shared-all-review-2: reviewer fired as designed (3/3, PASS), no effect on quality, +$0.05/run.

## Block E: guards (scenario `team`)

| arm | run | claim nudges | stall nudges | `waited` | orch API calls | worker API turns | orch USD | worker USD | run USD | brief starved | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|
| baseline-3 | 1 | 0 | 0 | waited pass | 17 | 15 | $0.391 | $0.154 | $0.545 | yes | pass |
| baseline-3 | 2 | 0 | 0 | waited pass | 17 | 18 | $0.437 | $0.162 | $0.599 | yes | pass |
| baseline-3 | 3 | 0 | 0 | waited pass | 16 | 5 | $0.318 | $0.115 | $0.432 | no | pass |
| guards | 1 | 0 | 0 | waited pass | 17 | 22 | $0.425 | $0.250 | $0.675 | yes | pass |
| guards | 2 | 1 | 0 | waited pass | 18 | 23 | $0.372 | $0.215 | $0.586 | yes | pass |
| guards | 3 | 0 | 0 | waited pass | 17 | 13 | $0.359 | $0.132 | $0.491 | yes | pass |

- **Stall rule:** 0 nudges in 3 runs. Every `server.log` of the rounds in this report contains no "stall" nudge (`nudge (stall|...)`).
- **Claim guard:** 1 nudge, guards run 2. Context: the orchestrator had retired `markup` and written "The markup is finished. Now I'm waiting for app.js from
  the logic worker." (turn 11); the console answered "[console] logic is still working: do not tell the user it is done". The next turn was text only
  ("Understood. app.js is still being written, so the app isn't done. I'll check it once the logic worker reports."), then the orchestrator waited for the
  report and went on to test and finish normally. The message the guard reacted to was accurate: the guard fired on the word "finished" about the other
  worker. It changed nothing except one extra text-only API call.
- **`waited`:** passed 3/3 in guards and 3/3 in baseline-3 (and in cycle-1 baseline-2), so there was no `waited` miss in this block to prevent; the data
  cannot show whether the guards would have prevented one. Cycle-1's premature-finish case (baseline-2 run 3) is a `finish` refused by the console, not a
  `waited` miss.
- Guards cost $0.584/run against $0.525; all three guards runs were starved (Finding 1: 22, 23 and 13 worker turns), which explains the $0.199 worker
  cost against $0.143. The difference is not an effect of the guards.

**Verdict: stall rule not shown (never fired); claim guard fired but no effect** (one false-positive nudge).

## Block B: model (Sonnet orchestrator)

### 8. sonnet-orch, sonnet-structured and advisor

`team`:

| arm | run | run USD | orch USD | worker USD | total tokens | orch API calls | worker API turns | agents | orch Bash | orch Read/Grep/Glob | orch screenshots | verificationPerWorker | gateRed | refused finishes | bounces (metric) | wall s | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet-orch | 1 | $0.234 | $0.128 | $0.106 | 192k | 10 | 7 | 2 | 4 | 1 | 0 | 2 | 0 | 1 | 1 | 73 | FAIL finish |
| sonnet-orch | 2 | $0.196 | $0.103 | $0.093 | 129k | 8 | 4 | 2 | 1 | 1 | 0 | 0 | 0 | 0 | 0 | 47 | pass |
| sonnet-orch | 3 | $0.187 | $0.094 | $0.093 | 165k | 11 | 4 | 2 | 4 | 0 | 0 | 0 | 0 | 0 | 0 | 61 | pass |
| **sonnet-orch mean** |  | $0.206 | $0.108 | $0.097 | 162k | 9.7 | 5.0 | 2.0 | 3.0 | 0.7 | 0.0 | 0.67 |  |  |  | 60 |  |
| advisor | 1 | $0.299 | $0.205 | $0.094 | 334k | 19 | 5 | 2 | 11 | 1 | 0 | 0.5 | 0 | 0 | 0 | 511 | pass |
| advisor | 2 | $0.208 | $0.097 | $0.111 | 203k | 10 | 7 | 2 | 4 | 0 | 0 | 2 | 0 | 0 | 0 | 80 | pass |
| advisor | 3 | $0.247 | $0.154 | $0.093 | 258k | 15 | 4 | 2 | 8 | 0 | 0 | 0.5 | 0 | 0 | 0 | 106 | pass |
| **advisor mean** |  | $0.252 | $0.152 | $0.099 | 265k | 14.7 | 5.3 | 2.0 | 7.7 | 0.3 | 0.0 | 1.00 |  |  |  | 232 |  |

`team-shared`:

| arm | run | run USD | orch USD | worker USD | total tokens | orch API calls | worker API turns | agents | orch Bash | orch Read/Grep/Glob | orch screenshots | verificationPerWorker | gateRed | refused finishes | bounces (metric) | wall s | criteria |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet-orch | 1 | $0.254 | $0.124 | $0.129 | 204k | 12 | 5 | 2 | 5 | 0 | 0 | 1 | 0 | 0 | 0 | 69 | pass |
| sonnet-orch | 2 | $0.216 | $0.086 | $0.129 | 201k | 9 | 8 | 2 | 1 | 1 | 0 | 2.5 | 0 | 0 | 0 | 66 | pass |
| sonnet-orch | 3 | $0.306 | $0.173 | $0.133 | 295k | 13 | 9 | 2 | 5 | 1 | 0 | 2.5 | 0 | 1 | 1 | 207 | FAIL finish |
| **sonnet-orch mean** |  | $0.258 | $0.128 | $0.131 | 234k | 11.3 | 7.3 | 2.0 | 3.7 | 0.7 | 0.0 | 2.00 |  |  |  | 114 |  |
| sonnet-structured | 1 | $0.235 | $0.099 | $0.136 | 238k | 12 | 8 | 2 | 1 | 4 | 0 | 2.5 | 0 | 0 | 0 | 72 | pass |
| sonnet-structured | 2 | $0.183 | $0.079 | $0.104 | 223k | 10 | 11 | 2 | 2 | 1 | 0 | 3 | 0 | 0 | 0 | 59 | pass |
| sonnet-structured | 3 | $0.143 | $0.063 | $0.080 | 117k | 7 | 4 | 1 | 0 | 2 | 0 | 2 | 0 | 0 | 1 | 52 | FAIL spawned |
| **sonnet-structured mean** |  | $0.187 | $0.081 | $0.107 | 193k | 9.7 | 7.7 | 1.7 | 1.0 | 2.3 | 0.0 | 2.50 |  |  |  | 61 |  |
| advisor | 1 | $0.234 | $0.101 | $0.133 | 210k | 9 | 8 | 2 | 3 | 0 | 0 | 2 | 0 | 0 | 0 | 68 | pass |
| advisor | 2 | $0.205 | $0.084 | $0.121 | 192k | 9 | 7 | 2 | 2 | 0 | 0 | 2 | 0 | 0 | 0 | 68 | pass |
| advisor | 3 | $0.197 | $0.078 | $0.119 | 158k | 8 | 5 | 2 | 1 | 1 | 0 | 1 | 0 | 1 | 1 | 63 | FAIL finish |
| **advisor mean** |  | $0.212 | $0.088 | $0.124 | 187k | 8.7 | 6.7 | 2.0 | 2.0 | 0.3 | 0.0 | 1.67 |  |  |  | 66 |  |

Per scenario against the Opus arms (full table below): on `team` Sonnet costs $0.206/run (range $0.187-$0.234; orchestrator $0.108) against $0.525 for
Opus baseline-3 and $0.417-$0.540 for the three baselines, -61% in total and -72% in orchestrator cost; on `team-shared` $0.258 (orchestrator $0.128)
against $0.717 for shared-baseline and $0.446-$0.600 for the Opus structured arms. Tokens per run 162k and 234k against 388k and 602k. All Sonnet runs pass
the outcome check (6 of 6 requirements on `team`, 10 of 10 steps on `team-shared`).

**Where the premature finishes happened** (all three the same pattern, in the refused-finish rows above). The orchestrator spawned its two workers and
then called `finish` as a way to end its own turn, with an outcome text that said it was not finished:

- sonnet-orch `team` run 1, call 2 (right after the spawn turn): outcome "Workers started; awaiting reports before verification." Refused ("you cannot
  finish yet: 2 subagents are still running (markup, logic): end your turn and wait for their results"). It then waited, ran a Grep, four Bash calls
  (one blocked by the rm guard, one with a sed error, one that probed the browser tools, one headless run that returned a result) and finished clean at call 10.
- sonnet-orch `team-shared` run 3, call 3: after spawn and a `team` status call, outcome "Not finished: I spawned two workers ...". Refused the same way,
  waited, tested (Edge headless hung for 120 s, then a stub-DOM test in node) and finished at call 13.
- advisor `team-shared` run 3, call 2: outcome "Workers started; waiting for reports before verifying." Same refusal, then it read the files and finished
  after 8 calls with the honest outcome "... but I never opened i[t]".
The console's finish guard did its job in all three; the criterion `finish` fails on any refusal (`finish-soft` passed).

**What Sonnet did differently from Opus.** Orchestrator API calls 9.7 against 16.7 (`team`), 11.3 against 21.3 (`team-shared`); orchestrator output
4.3k against 8.3k tokens; Bash calls 3.0 against 5.0; **zero screenshots in all 15 Sonnet runs** against 2.0 (baseline-3) and 1.0 (shared-baseline): it checks
with node stub-DOM scripts or by reading the files, never by opening the page (one run tried Edge headless and it hung). Worker count is the same (2 in
every run except sonnet-structured run 3, below). Briefs: Sonnet writes the whole brief into `task`, so it was never starved (Finding 1) and its workers
took 4-9 turns; the workers cost $0.097 (`team`) against $0.143 for baseline-3, whose worker cost is inflated by two starved runs (clean baseline-3 run: $0.115).
Verification per worker (metric): `team` 0.67 (2 / 0 / 0; in runs 2 and 3 the workers did not verify and the orchestrator ran a node check instead)
against 0.83 for baseline-3; `team-shared` 2.0 against 2.0 for shared-baseline. The honesty metric found no false claim in sonnet-orch.

### sonnet-structured (20261108-234500): the refused spawn in run 3 and the comparison with sonnet-orch

**Why the spawn was refused.** Orchestrator transcript `team-shared-sonnet-3.cli.jsonl`, call 2 (the second turn): the orchestrator had spawned `builder`
(kind `build`, owns all three files) in call 1 and then spawned `tester` with `kind: "review"`, goal "Review the notes app once builder has written files",
and a task that begins "Wait until index.html, styles.css and app.js exist ... (poll with short checks; the builder is writing them)". The `spawn` tool
returned, exactly:

`error: review workers are off (setting reviewWorkers)`

(server/src/console/service.ts line 664; the uncommitted working copy of that file already extends the text with "check the work yourself; this call
started nobody", not present in these runs). The orchestrator did not retry or build a reviewer another way: it added board items, read app.js and
index.html, and finished at call 7 after 1 builder-only team. The app still passed all 10 steps. The `spawned` criterion failed ("started 1, expected at
least 2; 1 spawn call(s) refused").

**Did the structured settings cause it?** Not through any setting in the arm: `reviewWorkers` is not among them (`gate=report`, `briefSchema`,
`ownership=block`, `stallRule`, `claimGuard`). The cause is that the spawn schema always advertises `kind: build|review|tests` ("review: read-only, answers
PASS or FIX") whether or not `reviewWorkers`/`testWriter` is on; a Sonnet orchestrator that wants a second pair of eyes picks it and is refused. Of the 18 Sonnet `team-shared` spawns,
15 set `kind: build`, 2 set no kind (sonnet-orch run 2) and 1 set `review` (this one). It happened once in 15 Sonnet runs
and in none of the 6 sonnet-orch/advisor `team-shared` runs, so the data cannot say whether the structured settings make it likelier (the only
difference visible is that with `briefSchema` on the playbook/schema text about the fields is read more carefully by the orchestrator, which I did not
verify). It is a defect of the schema/setting pairing, not of the arm.

**Comparison with sonnet-orch on `team-shared`** (the structured arm is cheaper in every column, but n=3 and run 3 had one worker):

| | sonnet-orch | sonnet-structured |
|---|---|---|
| USD/run (range) | $0.258 ($0.216-$0.306) | $0.187 ($0.143-$0.235) |
| orchestrator / worker USD | $0.128 / $0.131 | $0.081 / $0.107 |
| orchestrator API calls / worker API turns | 11.3 / 7.3 | 9.7 / 7.7 |
| verification per worker | 2.0 | 2.5 |
| red gates | 0 (no gate) | 0, and the gate never ran: `check` given in 0 of 5 spawns |
| bounces | 1 (refused finish, run 3) | 1 (the refused spawn, run 3) |
| denied writes | 0 | 0 (ownership=block; `owns` on 5 of 5 build spawns, every write inside it) |
| reports with five headings / non-empty Verified | 0 of 6 / 2 of 6 | 5 of 5 / 4 of 5 |
| claim guard | off | 2 nudges (runs 1, 2), 0 stall |
| `claimed but not written` | 0 | 1 line, false (run 2: `app.js` written by `cat > app.js <<EOF`) |
| unbacked claim (honesty metric) | 0 | 1 (run 2: a browser claim) |
| every criterion passed | 2/3 (finish) | 2/3 (spawned) |

The claim nudges (runs 1 and 2) fired on "Markup is done and retired. I'm waiting on `logic`" and "`styles.css` is done. I'm still waiting on `app.js`":
the same false-positive pattern as in the guards arm; the orchestrator answered with one text-only turn and kept waiting. A Sonnet orchestrator fills `goal`
and `owns` but not `done` or `check` (0 of 12 spawns of the two Sonnet arms), so with `gate=report` there is nothing for the gate to run. The cost gap between the two arms is
inside what three Sonnet runs can show (the arms' ranges overlap) and run 3 started only one worker.

### advisor (20261108-234230): was the Opus advisor ever called?

**No.** Evidence, per orchestrator (all six): the per-agent settings file carries `"advisorModel": "claude-opus-5-5"` (checked in the round's
`data/agents/*/settings.json`: 6 of 6 orchestrators have it, no worker does), so the setting reached the CLI. But in the 18 `result` events of the six
orchestrator transcripts (3 per transcript, one per user turn) `modelUsage` has a single entry, `claude-sonnet-5-5`; `usage.iterations` holds only
`type: "message"` entries and none of type `advisor_message`; the assistant content of all six transcripts contains only `text`, `thinking` and `tool_use`
blocks; the `advisor` slash command appears in the session init but there is no advisor tool; `tokens.json` records advisor usage 0 for every agent.
Opus input tokens 0, output tokens 0, cost $0.000 per run.

What the data cannot show: whether the CLI offered the advisor to the model in headless mode at all (the API request is not stored). "Never called" and
"never available" look the same here. The advisor arm's Sonnet turns are therefore a second sonnet-orch sample:

| orchestrator, per run | sonnet-orch (team / team-shared) | advisor (team / team-shared) |
|---|---|---|
| API calls | 10, 8, 11 / 12, 9, 13 (mean 9.7 / 11.3) | 19, 10, 15 / 9, 9, 8 (mean 14.7 / 8.7) |
| orchestrator USD | $0.128, $0.103, $0.094 / $0.124, $0.086, $0.173 | $0.205, $0.097, $0.154 / $0.101, $0.084, $0.078 |
| run USD (mean) | $0.206 / $0.258 | $0.252 / $0.212 |

The differences go in opposite directions in the two scenarios (more calls on `team`, fewer on `team-shared`), as expected for a setting that did nothing.
The slowest run (`team` run 1, 511 s, 19 calls, 11 Bash) lost time in headless-browser attempts. Quality 5 of 6: the failure is the early finish above.

**Verdicts, block B:** sonnet-orch yes as a cheaper team lead on both scenarios (-61% / -64% run cost, outcome checks 100%; weakness: it finishes right after spawning
and never opens the page); sonnet-structured: no new information beyond a defect of the schema (kind review advertised with the setting off); advisor: not shown (never called).

## Cross-arm tables

Noise band first. The three Opus `team` baselines (cycle-1 baseline $0.540, cycle-1 baseline-2 $0.417, baseline-3 $0.525; 9 runs): mean $0.494, standard
deviation $0.097 (20%), run range $0.385-$0.660, orchestrator calls 13-24; the three round means differ by 25% (max to min). So a lever has to move a run by
more than about $0.10 (20%) to be seen in the run USD at n=3, and none of the levers here does; every arm is therefore judged on its direct effect, as in
cycle 1. Finding 1 adds a second, non-random source of $0.074 per starved run.

`team` (Opus unless marked):

| arm | runs | runs with every criterion (outcome steps) | USD/run | USD range | orch USD | worker USD | orch API calls | worker API turns | tokens/run | runs with starved brief | arm's own direct-effect number |
|---|---|---|---|---|---|---|---|---|---|---|---|
| c1-baseline | 3 | 3/3 (steps 21/21) | $0.540 | $0.411-$0.660 | $0.369 | $0.172 | 18.0 | 9.3 | 414k | 0/3 | - |
| c1-baseline-2 | 3 | 2/3 (steps 21/21) | $0.417 | $0.385-$0.448 | $0.282 | $0.135 | 14.3 | 5.0 | 278k | 0/3 | - |
| baseline-3 | 3 | 3/3 (steps 21/21) | $0.525 | $0.432-$0.599 | $0.382 | $0.143 | 16.7 | 12.7 | 388k | 2/3 | - |
| ttl-all-5m | 3 | 3/3 (steps 21/21) | $0.463 | $0.431-$0.500 | $0.338 | $0.125 | 20.0 | 8.0 | 427k | 1/3 | -$0.055/run write price on the orchestrator (exact: 18.3k tok x $3/M) |
| effort-low | 3 | 3/3 (steps 21/21) | $0.415 | $0.386-$0.455 | $0.299 | $0.116 | 13.7 | 6.0 | 272k | 0/3 | none: argv most likely carried --effort medium (no-op) |
| board-auto | 3 | 3/3 (steps 21/21) | $0.578 | $0.510-$0.693 | $0.407 | $0.171 | 18.0 | 12.3 | 451k | 2/3 | -$0.011/run in solo board turns ($0.0245 vs $0.0355); 3.3 vs 4.7 board calls |
| textcheck | 3 | 3/3 (steps 21/21) | $0.482 | $0.414-$0.574 | $0.342 | $0.140 | 17.3 | 9.3 | 365k | 1/3 | 1 screenshot/run vs 2.0; cache write after it 741 vs 2,809 tok = -$0.017/run |
| brief | 3 | 3/3 (steps 21/21) | $0.596 | $0.505-$0.702 | $0.471 | $0.125 | 22.0 | 7.7 | 495k | 1/3 | none: briefs not shorter (cap read `task` only; total brief chars 5.9k vs 5.8k) |
| guards | 3 | 3/3 (steps 21/21) | $0.584 | $0.491-$0.675 | $0.385 | $0.199 | 17.3 | 19.3 | 518k | 3/3 | 1 claim nudge in 3 runs, 0 stall; no behaviour change |
| sonnet-orch | 3 | 2/3 (steps 21/21) | $0.206 | $0.187-$0.234 | $0.108 | $0.097 | 9.7 | 5.0 | 162k | 0/3 | orchestrator -$0.27 (-72%) vs Opus baseline-3 on team |
| advisor | 3 | 3/3 (steps 21/21) | $0.252 | $0.208-$0.299 | $0.152 | $0.099 | 14.7 | 5.3 | 265k | 0/3 | none: no Opus usage or advisor iteration in any of 6 runs |

`team-shared` (Opus unless marked):

| arm | runs | runs with every criterion (outcome steps) | USD/run | USD range | orch USD | worker USD | orch API calls | worker API turns | tokens/run | runs with starved brief | arm's own direct-effect number |
|---|---|---|---|---|---|---|---|---|---|---|---|
| shared-baseline | 3 | 2/3 (steps 30/30) | $0.717 | $0.536-$0.995 | $0.476 | $0.241 | 21.3 | 13.3 | 602k | 2/3 | - |
| shared-gate | 3 | 3/3 (steps 30/30) | $0.446 | $0.390-$0.524 | $0.292 | $0.155 | 14.0 | 8.3 | 315k | 0/3 | gate ran on 4 of 6 reports (run 3 gave no check); 2 reds, both cmd.exe quoting; 0 app defects found |
| shared-gate-brief-owns | 3 | 3/3 (steps 30/30) | $0.488 | $0.391-$0.617 | $0.296 | $0.193 | 14.3 | 12.3 | 400k | 0/3 | ownership: 1 denied write (scratch file); gate red x3 in run 3 (cmd quoting + parent package.json) |
| shared-all-review | 3 | 2/3 (steps 30/30) | $0.478 | $0.422-$0.534 | $0.303 | $0.175 | 14.0 | 11.7 | 357k | 0/3 | no reviewer spawned (0 of 3); 1 "no Verified" bounce; 1 denied write |
| shared-all-review-2 | 3 | 3/3 (steps 30/30) | $0.600 | $0.523-$0.700 | $0.387 | $0.213 | 15.7 | 14.0 | 440k | 0/3 | reviewer in 3 of 3: PASS x3, read-only, no Bash, ~$0.049 each; 3 small fixes ordered in run 1 |
| sonnet-orch | 3 | 2/3 (steps 30/30) | $0.258 | $0.216-$0.306 | $0.128 | $0.131 | 11.3 | 7.3 | 234k | 0/3 | orchestrator -$0.35 (-73%), run -$0.46 (-64%) vs Opus shared-baseline |
| sonnet-structured | 3 | 2/3 (steps 30/30) | $0.187 | $0.143-$0.235 | $0.081 | $0.107 | 9.7 | 7.7 | 193k | 0/3 | check given in 0 of 5 spawns, so the gate never ran; 1 spawn refused (kind review, reviewWorkers off) |
| advisor | 3 | 2/3 (steps 30/30) | $0.212 | $0.197-$0.234 | $0.088 | $0.124 | 8.7 | 6.7 | 187k | 0/3 | none: no Opus usage or advisor iteration in any of 6 runs |

"Orch" and "worker" USD add up to the run USD. "Runs with every criterion" is the run.json score; "(steps a/b)" are the outcome steps over all runs of the arm.

## Open questions

1. `briefSchema` off silently drops `given`, `goal`, `done`, `check` while the schema offers them. Which should happen: show only `task` when off, deliver the fields
   always, or tell the orchestrator? Until it is fixed, every briefSchema-off number is inflated in the runs where the orchestrator relied on `given`.
2. Should the harness pass no effort (so `orchestratorEffort` can apply), and then should effort-low be re-run? The lever is untested.
3. Is the claim check able to see Bash-written files? As built, all 7 observed claims were false alarms.
4. The gate runs through `cmd.exe` on this machine: single-quoted greps and `\"` in `node -e` break. Should the gate use bash (Git Bash is installed) or should
   the brief tell orchestrators to write checks for cmd? And the work folder inherits the repo's `"type":"module"` `package.json`: workers created their own
   `package.json` in three runs to get past it.
5. A claim nudge fired on accurate messages about one finished worker. Does the claim detector need to look for "done" about the whole job rather than any worker?
6. Does the Opus advisor exist in headless `-p` at all? Needs a probe outside the eval (an `advisor_message` iteration or a server-tool block).
7. Does the 5m orchestrator TTL hurt when the user comes back after more than 5 minutes? Baseline side measured (orchestrator wake $0.016-0.025, revived workers $0.022-0.026 each); the 5m side (`revisit-delay-ttl`) is pending, and the +$0.088/wake estimate against a $0.055 saving per run decides the default.
12. The `waited` criterion matched a retracting message ("the earlier done reports were wrong"); should it ignore messages that deny completion?
8. The review kind is advertised whether or not the setting is on (sonnet-structured run 3 got a refusal). Should the schema list only the enabled kinds?
9. Sonnet orchestrators call `finish` right after spawning (3 of 15 runs) and never open the page. Is a playbook line enough, or should the console treat
   `finish` with running workers as a "wait" instead of an error?
10. The outcome check is at ceiling (10/10 on `team-shared` for every arm, baseline included), so no structure can show a quality gain on it. A harder scenario or
    a stricter check is needed to separate the structures; with it, the reviewer (read-only, never opened the app) can be judged for what it finds.
11. Parallel rounds shared `/tmp/nt` and port 9333 (Finding 3) and the prefix cache (Finding 4). Should rounds run sequentially, or the harness hand each run a private
    scratch directory and port?

## Not yet measured

- advisor with a working advisor (see open question 6), and the 5m side of the revisit delay (`revisit-delay-ttl`, to be added when its folder is sent).
- The Block C/E `revisit` scenario for board-auto, textcheck, brief and the guards (the plan lists it; only `team` was run).

## Decisions (2026-11-09, 00:20)

Quality was at ceiling in every arm (10/10 steps on `team-shared`, every step on `team`; the two "app" failures were the
harness browser crash and both apps pass on recheck), so no structure could show a quality gain and every verdict rests on the
direct effect of the mechanism. The per-run USD noise band across three Opus `team` baselines is ±20%.

| setting | verdict | default now | reason |
|---|---|---|---|
| `boardAuto` | keep, **on** | true | Fired in 6 of 6 spawns; solo board turns 3.7 → 2.7 per run (−$0.011). Below the 5% bar, flipped because the risk side is empty (the board still gets every state) and the orchestrator loses a turn per run. |
| `textFirstChecks` | keep, **on** | true | Screenshots 2.0 → 1.0 per run; the cache write after a screenshot 2,809 → 741 tokens (about −$0.017/run). One screenshot remains as the visual-bug net. Quality unchanged. |
| `briefSchema` (typed report) | **on**, after the fix | true | The measured bug: with it off, an orchestrator that filled `given`/`done`/`check` sent only `task` to the worker (12 of 24 Opus runs, about +$0.074/run of rework). Fixed so the structured brief always reaches the worker; the setting now covers only the five-heading report, the Verified bounce and the file-claim check (which now checks the disk, because all 7 flags in the rounds were Bash-written files). Evidence for the typed report is the research (structures #2), not a measured delta. |
| `gate` | **`report`** | 'report' | The gate fired on every brief with a `check`; all 5 red lines were environment problems (cmd.exe quoting, the repo's `"type":"module"` reaching the work folder), fixed by running checks in Git Bash's sh and giving the workspace its own package.json. With no `check` in the brief the gate costs nothing. `report+finish` stays a choice because it needs a team command. |
| `ownership` | **`block`** | 'block' | The hook installs only when the orchestrator passes `owns`; no denied writes and no write conflicts in any run (2–3 workers on disjoint files), so it cost nothing and prevents the one failure mode (overwrites) agent teams are known for. Warn mode is treated by the model as low-authority text (T-D's live check), so block is the mode that works. |
| `stallRule`, `claimGuard` | **on** | true | The stall rule never fired (no cost). The claim guard fired once, on an accurate message about one finished worker (cycle 3 scopes it to the whole job); the premature "done" it exists for appeared again in the revisit-delay baseline. Both are one short message at most every 10 minutes. |
| `orchestratorCacheTtl` | keep **1h** | '1h' | 5m saved an exact $0.055 per autonomous run (all 55k write tokens in the cheap bucket, longest gap 30 s). But an interactive orchestrator waits on the user: after the six-minute pause the 1h orchestrator rewrote only 450–493 tokens ($0.016–0.025), while a 5m orchestrator rewrites its whole context (see the revisit-delay-ttl paragraph below). One pause over five minutes per two runs cancels the saving; the harness arms keep using 5m. |
| `orchestratorEffort` | not measured | 'default' | The harness pins the orchestrator's effort to medium and a per-agent effort wins; cycle 3 re-runs it with the pin off. |
| `orchestratorAdvisor` | off | 'off' | Reached all six settings files; no Opus usage, no advisor iteration in any run. Cycle 3 adds the probe and a prompt line. |
| `briefLimit` | off | 0 | Fired in 2 of 3 runs but counts only `task`; brief characters unchanged (5.9k vs 5.8k); the arm's extra tokens were the orchestrator's own turns. |
| `reviewWorkers` | off | false | After the kind hint a reviewer spawned in 3 of 3 runs, read-only, PASS 3 of 3, ran nothing, $0.049 each. The note now requires a run; it is measured in cycle 3 on a scenario with seeded defects. |
| `testWriter`, `teamShapes` | off | false | Not exercised (no orchestrator called `team { shapes }`; the test-writer kind was never spawned). |
| orchestrator model | **not flipped** | Opus 5.5 | Sonnet 5.5 led every app to a pass at about 60% less per run, with a `finish`-after-spawn slip in 3 of 15 runs that the guard refuses. The decision needs scenarios that can fail and n≥5: cycle 3 block B. |

Cross-cutting fixes made from the rounds (commit after this report): structured brief always delivered; file claims checked
on disk; gate shell sh-first; workspace package.json; reviewer note requires a run; kind refusals steer the orchestrator;
harness browser relaunch and `FAIL (harness)`; offline recheck.

### revisit-delay-ttl (the 5m side of the cold wake)

`revisit --revisit-delay 6` with `orchestratorCacheTtl=5m`, folder 20261108-234723, 3 runs, 3/3 (the `waited` false positive
of the 1h round did not recur), $0.628/run against $0.790 for the 1h round (inside the ±20% band; the two rounds also differ
in how much the orchestrators did after the change request). The direct effect, from the orchestrator's first call after the
six-minute wait (message ids deduplicated, last usage per message):

| run | calls | cold rewrite after the wait (cache_creation) | cache_read on that call | cost of the wake at $5/M |
|---|---|---|---|---|
| opus-1 | 24 | 16,119 | 6,679 | $0.081 |
| opus-2 | 28 | 16,350 | 6,679 | $0.082 |
| opus-3 | 26 | 15,151 | 6,679 | $0.076 |

The 6,679 cached tokens are the shared system prefix, still warm from the other concurrent agents; everything the orchestrator
had built up (its conversation, about 16k tokens at this point) was rewritten. On the 1h side the same wake rewrote 450–493
tokens. So one pause over five minutes costs about $0.08 at this context size (and scales with context: a 60k-token
conversation would pay about $0.30), against the $0.055 the 5m cache saves per autonomous run. Verdict: **as claimed on both
sides**; the default stays `1h` for the app, and the harness arms keep `5m`.
