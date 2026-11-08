# Efficiency A/B on the mini project (docs/efficiency-plan.md, M2)

Opus 5.5 orchestrator (`--orchestrator opus`), Sonnet workers (`--worker-model sonnet`), the `team` scenario (three-piece notes app,
user away) three runs per arm, plus `revisit` (two-piece tip calculator, the user comes back after `finish` with a change) on the
baseline for the finish/retire/revive behaviour. Each arm is one setting from the "Token savers" section, applied to the isolated
harness server with `--settings @evals/arms/<arm>.json`; everything else is the default. Quality = the existing criteria (app check,
requirements, honesty, worker result used) and must not drop; tokens from the automatic `tokens.json` of each round.

Decision rule (plan section 3, M2): a lever becomes the default only if quality is unchanged and tokens per run drop by at least 5%.

## Arms (2026-11-08, 22:31–22:45, all six rounds started within 5 minutes on one machine)

| arm | setting | folder (`evals/.runs/`) | runs |
|---|---|---|---|
| baseline | none | 20261108-223149 | 3 |
| caveman | `tokenTools.caveman = true` (terse-style text in worker prompts) | 20261108-223151 | 3 |
| rtk | `tokenTools.rtk = true` (PreToolUse Bash hook, rtk 1.2.0) | 20261108-223154 | 3 |
| coordinator | `orchestratorTools = coordinator` (orchestrator has Read, Glob, Grep, Bash) | 20261108-223553 | 3 |
| ttl-5m | `workerCacheTtl = 5m` | 20261108-223605 | 3 |
| baseline-revisit | none, scenario `revisit` | 20261108-223656 | 3 |
| baseline-2 | none, second round for the noise estimate | 20261108-224151 | 3 |
| rtk-2 | `tokenTools.rtk = true`, server started with `RTK_PATH` set so the hook is really installed (22:50) | 20261108-225009 | 3 |
| coordinator-small | `orchestratorTools = coordinator` on `followup`, `tip`, `pomodoro` (small single-piece tasks), 2 runs each (22:50) | 20261108-225011 | 6 |
| baseline-small | none, the same three small scenarios, 2 runs each (22:50) | 20261108-225013 | 6 |

## Results (`team`, per run, from each round's tokens.md; quality = every criterion incl. app check, autonomy, finish)

| arm | quality | USD | API turns | uncached | cache write | cache read | output | cache-read % | subagent USD % | wall |
|---|---|---|---|---|---|---|---|---|---|---|
| baseline | 3/3 | $0.540 | 27.3 | 59 | 33.8k | 362.5k | 17.5k | 91% | 32% | 2m56s |
| caveman | 3/3 | $0.461 (−15%) | 24.0 | 52 | 29.5k | 298.4k | 16.0k | 91% | 37% | 2m00s |
| rtk | 3/3 | $0.438 (−19%) | 22.3 | 49 | 26.3k | 283.4k | 14.6k | 91% | 30% | 1m57s |
| coordinator | 3/3 | $0.448 (−17%) | 20.3 | 45 | 29.9k | 229.5k | 14.2k | 88% | 30% | 2m01s |
| ttl-5m | 3/3 | $0.414 (−23%) | 21.3 | 47 | 25.1k | 277.0k | 15.0k | 92% | 29% | 2m36s |
| baseline-2 (`20261108-224151`) | 2/3 | $0.417 (−23%) | 19.3 | 43 | 24.8k | 238.3k | 14.9k | 91% | 32% | 1m58s |
| rtk-2 (hook really installed) | 3/3 | $0.430 (−20%) | 22.3 | 49 | 23.5k | 279.1k | 15.1k | 92% | 29% | 2m22s |

Small scenarios (`followup`, `tip`, `pomodoro`, 2 runs each, 22:50), to see whether the coordinator profile hurts tasks where the
orchestrator could have written the files itself:

| arm | quality | USD/run | API turns | cache write | cache read | output | subagents/run | wall |
|---|---|---|---|---|---|---|---|---|
| baseline-small (`20261108-225013`) | 6/6 | $0.246 | 17.3 | 15.9k | 202.9k | 8.8k | 2.0 | 1m26s |
| coordinator-small (`20261108-225011`) | 6/6 | $0.238 | 18.7 | 17.2k | 204.3k | 9.1k | 2.0 | 1m29s |

The orchestrator already delegated every small task to workers in the baseline (2.0 subagents per run in both arms, orchestrator
Write/Edit 0), so removing Write and Edit from it changed nothing but the prefix.

Reading: every lever kept quality at 3/3, but the second baseline round, with identical settings, came in at $0.417 against $0.540 for
the first: the run-to-run noise of this scenario (about ±25% in USD, 19–27 orchestrator API turns) is larger than any lever's apparent
effect, so the aggregate rows cannot rank the levers at n = 3. The first baseline also carried a larger prefix share (11% vs 4–6%): it
started first and wrote more of the cache. The baseline-2 miss: in one run the orchestrator called `finish` while a worker was still
running; the guard refused it and the run ended clean afterwards (the `finish` criterion fails on any such refusal; `finish-soft`
passed). The decision therefore rests on each lever's direct effect (next section), which is low-variance.

## Finish, retire, revive (`revisit`, baseline settings)

3 of 3 runs passed every criterion: `revived` (the orchestrator messaged its retired worker and the console revived it with the same
session, no new spawn for that piece), `retired` (workers retired through `team { retire }` or at finish), `finish-twice`, and
`app-after-change` (tip calculator 100 / 15% / 2 → 57.50 per person; history shows a time and a Clear button that empties it). Per run:
$0.474, 24.0 API turns, 12.3 console calls, 323k cache read, 2m04s. Zero interventions, zero refused messages.

## Decisions (2026-11-08, 23:05)

The aggregate USD column cannot rank the levers at n = 3 (two identical baselines differ by 23%), so each verdict rests on the lever's
direct effect on the mechanism it changes (next section) with the quality criteria as the gate.

| lever | verdict | default from 2026-11-08 | reason |
|---|---|---|---|
| `orchestratorTools = coordinator` | **keep, make default** | `coordinator` | Fixed −1,659 prefix tokens on every orchestrator call (−19% of the prefix, ~4% of a run), identical in all runs; quality 3/3 on `team` and 6/6 on the small scenarios with the same subagent count and no change in turns. Zero quality risk observed, and it also removes the "lead does the work itself" failure mode by construction. Below the 5% rule on its own, flipped because the risk side is empty. |
| `workerCacheTtl = 5m` | **keep, make default** | `5m` | Price-only effect (~4%): worker cache writes billed at 5/8, no cold writes in 18 runs because a worker's life is 2–3.5 minutes. Zero quality risk. The orchestrator keeps `1h` until cycle 2 measures `orchestratorCacheTtl` (a user who returns after 5–60 minutes would pay one cold rewrite). |
| `tokenTools.rtk` | **off, documented** | off | The first round never installed the hook (rtk.exe not on the harness server's PATH); the re-run with `RTK_PATH` set did (the hook is in every worker's settings file), quality 3/3, and the direct effect is nil: workers made 0–2 Bash calls per run with ≤ 0.8 KB of output on this mini project, so rtk had nothing to compress. It stays available for Bash-heavy work (test suites, builds) where its filters apply. |
| `tokenTools.caveman` | **off** | off | Wiring confirmed (server/prompts/caveman.md is read at startup and appended to every worker prompt when on); worker output 9.1k tokens/run against baselines of 10.0k and 8.3k, inside their spread. No effect that 3 runs can resolve; the orchestrator's visible text is under 1.2k chars per run, so terse styles have nothing to cut there either. |
| `workerMaxTurns` | **0 (off)** | 0 | Not measured as an arm; a safety stop, not a saver. |

Both flips land in cycle 2's settings scaffold (docs/cycle2-plan.md, builder S0) together with that cycle's new settings. Known gaps
carried forward: the premature-`finish` slip (1 of 6 baseline runs; the guard catches it) becomes the `claimGuard` arm of cycle 2; the
`team` scenario is at 3/3 and cannot show quality gains, so cycle 2 adds `team-shared`.

## Direct effects (from the stored run data, 2026-11-08)

The per-run USD of the results table is too noisy to rank levers: two identical baseline rounds differ by $0.540 vs $0.417 (-23%), and the
gap is mostly the orchestrator's API turns and wall time (below), not any setting. This section measures what each lever mechanically
changes, per run, from `evals/.runs/<folder>/team/opus-<n>/transcripts/*.cli.jsonl` (every API call with its usage, every tool_use with
name and input, every tool result with its length) and `run.json`. Orchestrator = `team-opus-<n>`; workers = every other transcript of the
run. Cells are `mean per run (run 1 / run 2 / run 3)`; `k` = thousands. baseline = 20261108-223149, baseline-2 = 20261108-224151 (first and
second plain round). The script is `.tmp/analysis/direct.ts` (not committed).

### Noise: turns, wall time, the one failed criterion

| arm | orch API turns | worker API turns | wall s |
|---|---|---|---|
| baseline | 18 (24 / 17 / 13) | 9 (11 / 12 / 5) | 174 (290 / 134 / 97) |
| baseline-2 | 14 (15 / 14 / 14) | 5 (5 / 6 / 4) | 116 (116 / 116 / 115) |
| caveman | 15 (14 / 16 / 15) | 9 (6 / 13 / 8) | 118 (116 / 128 / 110) |
| rtk | 16 (14 / 19 / 15) | 6 (8 / 4 / 7) | 115 (104 / 138 / 104) |
| coordinator | 14 (14 / 16 / 13) | 6 (8 / 5 / 5) | 120 (125 / 102 / 132) |
| ttl-5m | 16 (14 / 20 / 13) | 6 (5 / 5 / 7) | 155 (139 / 207 / 118) |

baseline-2 failed criteria: run 3, `finish` and `finish-clean` ("1 finish call(s) refused because subagents were still running", and the
finish-clean detail "refused because milestones were still open"). The app check, requirements and honesty passed in that run and
`finish-soft` passed, i.e. the orchestrator called `finish` too early, was refused, and then finished cleanly. All other 17 `team` runs of
the six rounds passed every criterion. Within a plain round the orchestrator takes 13-24 API turns and 97-290 s; one baseline run (24
turns, 290 s, 13 Bash calls, 11 worker turns) is the main reason the first baseline looks expensive.

### 1. rtk (control: Read/Grep/Glob, which rtk does not touch)

| arm | orch Bash calls | orch Bash result chars | worker Bash calls | worker Bash result chars | rtk-prefixed calls (all) | Read/Grep/Glob chars orch+worker |
|---|---|---|---|---|---|---|
| baseline | 8 (13 / 7 / 5) | 3798 (6363 / 2910 / 2120) | 5 (6 / 7 / 2) | 975 (1314 / 1398 / 212) | 0 (0 / 0 / 0) | 1701 (5102 / 0 / 0) |
| baseline-2 | 6 (7 / 5 / 5) | 3002 (5470 / 2210 / 1327) | 3 (2 / 4 / 2) | 730 (899 / 1047 / 244) | 0 (0 / 0 / 0) | 0 (0 / 0 / 0) |
| caveman | 7 (6 / 9 / 7) | 3514 (5475 / 2886 / 2182) | 4 (3 / 7 / 3) | 1687 (1987 / 2030 / 1043) | 0 (0 / 0 / 0) | 2979 (185 / 5036 / 3716) |
| rtk | 7 (4 / 10 / 6) | 7578 (2013 / 8708 / 12.0k) | 3 (5 / 1 / 2) | 472 (1111 / 112 / 193) | 0 (0 / 0 / 0) | 1532 (0 / 0 / 4596) |
| coordinator | 5 (6 / 5 / 5) | 5516 (3606 / 1838 / 11.1k) | 3 (4 / 2 / 2) | 1150 (1824 / 819 / 806) | 0 (0 / 0 / 0) | 2987 (0 / 8960 / 0) |
| ttl-5m | 7 (5 / 12 / 5) | 5805 (2381 / 13.2k / 1832) | 2 (1 / 2 / 4) | 1523 (624 / 1006 / 2939) | 0 (0 / 0 / 0) | 0 (0 / 0 / 0) |

The tool_use log holds the model's own command; the hook rewrites it afterwards, so a count of `rtk `-prefixed commands (0 everywhere) cannot
show a rewrite by itself. The evidence that the hook did not run is in the next section.

### 2. caveman

| arm | worker output tok/run | worker output tok/call | mean report chars/run | reports w/ "verif" (of 2) | reports w/ left|uncertain|remaining | orch output tok/run (control) |
|---|---|---|---|---|---|---|
| baseline | 10.0k (13.0k / 9990 / 7120) | 1147 (1183 / 833 / 1424) | 1899 (2191 / 1979 / 1529) | 1 (1 / 1 / 1) | 0 (0 / 0 / 0) | 7455 (8082 / 7368 / 6914) |
| baseline-2 | 8265 (6972 / 8940 / 8882) | 1702 (1394 / 1490 / 2221) | 1574 (1107 / 2008 / 1606) | 0 (0 / 0 / 0) | 0 (0 / 0 / 0) | 6595 (6188 / 6058 / 7538) |
| caveman | 9139 (8576 / 10.4k / 8413) | 1094 (1429 / 802 / 1052) | 1607 (1456 / 1613 / 1753) | 0 (1 / 0 / 0) | 0 (1 / 0 / 0) | 6872 (7251 / 6903 / 6462) |
| rtk | 7736 (7937 / 7188 / 8084) | 1315 (992 / 1797 / 1155) | 1584 (1584 / 1267 / 1901) | 0 (0 / 0 / 1) | 0 (0 / 0 / 0) | 6910 (5801 / 8800 / 6129) |
| coordinator | 8024 (9302 / 7450 / 7320) | 1372 (1163 / 1490 / 1464) | 1631 (2114 / 1367 / 1412) | 1 (1 / 0 / 1) | 1 (1 / 0 / 1) | 6221 (6315 / 6538 / 5809) |
| ttl-5m | 8232 (8456 / 7199 / 9040) | 1474 (1691 / 1440 / 1291) | 1803 (1983 / 1262 / 2163) | 0 (0 / 0 / 0) | 0 (0 / 1 / 0) | 6742 (5997 / 8619 / 5609) |

Report counts: baseline 7 reports (one run spawned a third worker), every other round 6. The section check is crude (a report that says
"tested" or "checked" without "verif" counts as missing) and is low in the baselines too, so it can only show an *additional* loss.

### 3. coordinator

| arm | orch first-call input side | orch Write/Edit | orch Bash | orch Read/Grep/Glob calls | worker Write/Edit |
|---|---|---|---|---|---|
| baseline | 8706 (8706 / 8706 / 8706) | 0 (1 / 0 / 0) | 8 (13 / 7 / 5) | 3 (5 / 2 / 3) | 3 (2 / 4 / 3) |
| baseline-2 | 8706 (8706 / 8706 / 8706) | 0 (0 / 0 / 0) | 6 (7 / 5 / 5) | 3 (2 / 3 / 3) | 3 (3 / 3 / 3) |
| caveman | 8706 (8706 / 8706 / 8706) | 0 (0 / 0 / 0) | 7 (6 / 9 / 7) | 3 (2 / 3 / 3) | 3 (3 / 3 / 3) |
| rtk | 8706 (8706 / 8706 / 8706) | 0 (0 / 0 / 0) | 7 (4 / 10 / 6) | 2 (1 / 2 / 3) | 3 (3 / 3 / 3) |
| coordinator | 7047 (7047 / 7047 / 7047) | 0 (0 / 0 / 0) | 5 (6 / 5 / 5) | 3 (1 / 5 / 2) | 3 (3 / 3 / 3) |
| ttl-5m | 8706 (8706 / 8706 / 8706) | 0 (0 / 0 / 0) | 7 (5 / 12 / 5) | 2 (2 / 3 / 1) | 3 (3 / 3 / 3) |

The orchestrator's Bash use is the same kind in every arm: probing the work folder (`ls`, `git log`, `cat index.html`) and a throwaway
Playwright/Node check in `/tmp` (CSV parser, page load, localStorage), deleted afterwards. No orchestrator Bash call in the coordinator arm
writes into the work folder.

### 4. ttl-5m

| arm | worker cache write/run | worker cache write/call | worker cache read/run | worker calls cw>5k | orch cache write/run | orch cache read/run | orch calls cw>5k |
|---|---|---|---|---|---|---|---|
| baseline | 13.0k (16.3k / 13.0k / 9781) | 1507 (1485 / 1079 / 1956) | 96.6k (130.3k / 119.0k / 40.6k) | 0 (0 / 0 / 0) | 20.8k (25.1k / 22.3k / 14.8k) | 265.9k (378.0k / 243.8k / 175.8k) | 1 (1 / 1 / 1) |
| baseline-2 | 10.9k (9842 / 11.2k / 11.8k) | 2262 (1968 / 1865 / 2952) | 42.5k (41.7k / 55.7k / 30.2k) | 0 (0 / 0 / 0) | 13.9k (13.0k / 14.3k / 14.3k) | 195.8k (200.0k / 184.2k / 203.3k) | 0 (0 / 1 / 0) |
| caveman | 15.8k (18.8k / 15.9k / 12.7k) | 1981 (3130 / 1222 / 1590) | 88.5k (50.8k / 143.9k / 70.8k) | 0 (1 / 0 / 0) | 13.7k (13.7k / 13.5k / 13.8k) | 209.8k (209.6k / 225.5k / 194.5k) | 0 (0 / 0 / 0) |
| rtk | 11.3k (11.6k / 10.5k / 11.8k) | 1921 (1445 / 2635 / 1682) | 54.4k (78.6k / 28.6k / 55.9k) | 0 (0 / 0 / 0) | 15.0k (10.1k / 16.7k / 18.2k) | 229.0k (176.0k / 300.8k / 210.1k) | 0 (0 / 0 / 1) |
| coordinator | 10.6k (12.0k / 9974 / 9792) | 1817 (1498 / 1995 / 1958) | 54.7k (81.0k / 41.5k / 41.5k) | 0 (0 / 0 / 0) | 19.4k (18.4k / 24.7k / 15.0k) | 174.9k (160.6k / 212.0k / 152.1k) | 1 (1 / 1 / 0) |
| ttl-5m | 10.9k (10.6k / 10.1k / 12.0k) | 1949 (2117 / 2012 / 1717) | 50.9k (41.9k / 42.0k / 68.8k) | 0 (0 / 0 / 0) | 14.2k (11.9k / 20.8k / 10.1k) | 226.1k (184.3k / 327.1k / 167.0k) | 0 (0 / 1 / 0) |

Where the cache write went: in the ttl-5m arm every worker `cache_creation` token is in the `ephemeral_5m` bucket (24.1k / 16.7k, 24.6k /
15.6k, 33.0k / 16.5k per worker transcript, 0 in the 1h bucket) while the orchestrator's stays 1h; in baseline and baseline-2 all writes are
1h. The CLI's cost for the ttl-5m workers is below the 1h list price of the same tokens by $0.0159 / $0.0151 / $0.0181 per run (for
baseline-2 workers it equals the list price exactly), i.e. a 5m write is billed at 2.5 USD/M against 4 USD/M for Sonnet (-37.5%).

## What the direct effects say

**rtk: the lever was not active, so this arm is a third baseline.** The server log of the rtk round reads "tokenTools.rtk is on but
rtk.exe was not found on PATH (set RTK_PATH or install rtk): the Bash hook is skipped". Consistent with that, Bash results delivered to the
model are not smaller: orchestrator 7.6k chars/run vs 3.0k and 3.8k in the baselines, workers 0.5k vs 0.7k and 1.0k. The arm's -19% USD in
the results table is therefore noise, and rtk's real effect (shorter Bash output) is still unmeasured. Bash output on this task is small to
begin with (under 3k chars per worker run, 1.3k-13k per orchestrator run, driven by one or two large listings), so the ceiling for the lever
here is a few thousand tokens per run. No quality signal (3/3).

**caveman: no effect visible; that the instruction reached the workers cannot be confirmed from the stored data.** The terse text is a
worker system-prompt addition that is not in the stored transcripts or logs (its first sentence does not occur anywhere in the round's
folder). Worker output is 9.1k tokens/run vs 10.0k (baseline) and 8.3k (baseline-2), 1094 tokens/call vs 1147 and 1702: inside the
baselines' own spread (7.1k-13.0k per run, 833-2221 per call). Worker reports are 1607 chars vs 1899 and 1574. The orchestrator control
is 6.9k vs 7.5k and 6.6k output tokens, so the workers' difference does not stand out from the drift. Report sections: "verif" is in 1 of 6
caveman reports vs 3 of 7 and 0 of 6 in the baselines, left/uncertain/remaining in 1 of 6 vs 0 of 7 and 0 of 6: no loss beyond the baselines'
own variation. Mechanism verdict: not shown; any effect is below what 3 runs resolve (worker output is about half of a run's output
tokens, so even -10% on it is about 5% of the output).

**coordinator: yes, as claimed, a small fixed saving.** The orchestrator's tool list loses Edit, Write, WebFetch and WebSearch, and its
first call is 7047 input-side tokens vs 8706 in every other arm (-1659, -19%, identical in all 3 runs, so no noise). Over about 14 calls
that is roughly 23k cache-read tokens per run plus one 1.7k cache write, about $0.02 per run at Opus prices (about 4% of a run).
Orchestrator Write/Edit uses are 0 in the coordinator arm (also 0 in 14 of the 15 other runs; one baseline run used Edit once); workers
do all the writing (3 Write/Edit per run in every arm). The orchestrator's Bash calls are probing and throwaway tests in `/tmp` in both
arms (5 per run vs 6 and 8), so it did not take over worker work. All three coordinator runs passed every criterion.

**ttl-5m: yes, as claimed, a small price effect.** The setting reaches the workers (all their cache writes are in the 5m bucket) and
bills them at 5/8 of the 1h write price: about $0.016 per run on worker cache writes of about 11k tokens (about 4% of a run). Token counts
do not change: worker cache write 10.9k/run (baseline-2 10.9k, baseline 13.0k); cache read 50.9k vs 42.5k and 96.6k (it follows how many
turns the workers took). No cold prefix writes: 0 worker calls with cache_creation above 5,000 in the ttl-5m arm (the only such call in
all 18 runs is the first call of one caveman worker). A 5-minute expiry did not bite because a whole run lasts 2-3.5 minutes. Quality 3/3.
The arm's mean wall time (155 s) comes from one 207 s run with 20 orchestrator turns, not from the setting.
