# Token accounting of the stored eval runs (2026-10-31)

Plan: `docs/evals/token-plan.md`, directions D2, D5, D6, D8, D9, measured on what the harness already stored. No agent was run for this. Tool: `npm run eval:subagents -- --tokens DIR[,DIR...]` (`evals/subagents/tokens.ts` is the pure accounting, `tokens-folder.ts` the disk access and tables, tests in `tokens.test.ts` and `tokens-folder.test.ts`). It writes `tokens.json` and `tokens.md` into every folder it reads and prints the combined summary; the per-round tables at the end of this file are its output, grouped by round.

## 1. What data existed, and what was added

- **Per CLI result: stored.** Every transcript has `turn_end` items with `usage` (input, cacheCreation, cacheRead, output) and `costUsd`. One `turn_end` covers all API calls of one user message, so it is a per-turn figure, not a per-API-call one.
- **Per API call: NOT in the per-run folders.** It is only in the CLI's own stream-json log, which the console server keeps in the round folder, `<round>/data/logs/<agentId>/<sessionId>.jsonl` (shared by all runs of the round; present in all 57 folders). Two traps when reading it: the `assistant` events carry a stale `output_tokens` (the count at block start, e.g. 24 for a call that ends at 544), the final count is in the stream `message_delta`; and one API call is spread over several `assistant` events with the same `message.id`. `parseCliLog` handles both.
- **Added to the harness** (`run.ts`, 3 lines): after the transcripts are written, each agent's log is copied to `<run>/transcripts/<agent>.cli.jsonl` with the per-character stream deltas dropped (`slimCliLog`, about 10% of the size, everything the accounting needs stays). A run folder is now self-contained; `--tokens` prefers that copy and falls back to the round-level log, then to the transcript alone (totals and call counts, no per-call buckets). Old rounds are read from `data/logs`.
- **Check.** Over all 329 agents of the 237 stored runs (2,206 API calls) the per-call sums equal the transcripts' `turn_end` sums exactly (0 mismatches), and equal the harness' `tokensTotal` (0.00%). No agent needed the transcript fallback. Window shares (`usage_snapshots` deltas) were not computed.

### How to read the numbers

- Tokens: uncached input, cache write, cache read, output, as the API reports them. "Tokens" in the older reports are uncached + write + read.
- USD is the CLI's `costUsd`, split over API calls by list price scaled to the CLI total (prices fitted to the stored costs, see `LIST_PRICES`: Sonnet 5.5 $2 / $4 / $0.20 / $10 per million for uncached / cache write / cache read / output, Opus 5.5 $4 / $8 / $0.20 / $20, Haiku 5.5 $5 / $10 / $0.50 / $25; Sonnet and Opus fit the CLI costs exactly).
- **Haiku caveat.** The CLI prices Haiku 5.5 like an expensive model (CLAUDE.md: it does not recognise the id; the fitted prices are 2.5x Sonnet's, and in some folders the CLI's cost is up to 1.8x above even that) and Haiku's tokenizer counts the same prefix about 1.7x higher (first call 11.8k tokens against 6.9k for Sonnet). Haiku USD and token figures are therefore the CLI's estimates, not what the Max plan's windows charge. D7 (window share) has to settle that.
- **A call "owns" what it adds.** The API bills the cache write of a call's output and tool results on the NEXT call. The buckets (prefix, console-only, console+work, tiny, work) give each call its own reads, its output and the write of what it added, so they add up to the agent's usage and USD exactly (tested). The first call of a session is split: its input side is the fixed "prefix" (system prompt, tool schemas, protocol note, first prompt), the rest is its own.
- console-only = an API call whose tool uses were all console calls (the extra turn the console causes by itself); console+work = a call that mixed a console call with other tools (milestone tick next to a `Write`); tiny = an answer under 150 output tokens with no tool call (closing line after `finish`, "waiting" line after `spawn`/`request`, other); waste = a call whose every tool use was an `error:` reply, a `<tool_use_error>`, a refused `finish` or a repeat of an earlier successful console call.
- Evals ran back to back, so the shared cache prefix was warm for 92% of the orchestrators' first calls (see D5). Real first tasks after an idle hour cost more than the numbers below.

### Rounds and folders

| Round | Folders (`evals/.runs/20261031-...`) | Source |
|---|---|---|
| baseline | 133752 (Haiku x10), 134234 (Sonnet x5); variants 134440, 134601 (Haiku v1, v2), 134724 (Sonnet v1) | `baseline-subagents.md` |
| round 2 | 140052, 140358, 140914 (Haiku x25), 140120 (Sonnet x14), 140714 (Opus x4); variants 141232, 141345, 141553 | `round2-haiku.md`, `round2-sonnet-opus.md` |
| round 3 | 144521, 145717 (Haiku x24), 145140, 150047 (Sonnet x16), 144512, 144737, 144852, 145055, 145307, 145340, 145457, 145705, 150003, 150138 (Opus x10); variant 150255 | `round3-haiku-sonnet.md`, `round3-opus.md` |
| round 4 | 154352, 173331, 173754, 174050, 174350 (Sonnet x39), 174526, 174958, 175237, 175519 (Haiku x23), 154346, 154526, 154658, 173345, 173516, 173552, 173646, 173827, 173951 (Opus x9); variants 175849, 180058 | `round4-haiku-sonnet.md`, `round4-opus.md` |
| round 5 (partial, no report yet) | 181917, 182137, 183553, 183816, 184122, 184211, 184352 (Sonnet x28), 184445, 184944 (Haiku x10): run after "Finish closes all open milestones" and the round-4 protocol note | the r5 driver logs |

Variant runs (a protocol-note variant file) are listed as separate rows `model [file]` and left out of every pooled figure below. Default-note runs: 217; variant runs: 20.

## 2. Headline numbers per model (default note, per task)

| model | runs | uncached | cache write | cache read | output | USD | API turns |
|---|---|---|---|---|---|---|---|
| Sonnet, rounds 4-5 | 67 | 16 | 7.1k | 66.5k | 4.5k | $0.093 | 7.4 |
| Haiku, rounds 4-5 | 33 | 21 | 10.5k | 167.5k | 7.8k | $0.369 | 10.5 |
| Opus, rounds 4-5 | 9 | 18 | 10.6k | 76.0k | 6.9k | $0.238 | 7.9 |
| Sonnet, all rounds | 102 | 17 | 7.1k | 67.6k | 4.3k | $0.095 | 7.6 |
| Haiku, all rounds | 92 | 21 | 9.8k | 162.5k | 6.4k | $0.374 | 10.5 |
| Opus, all rounds | 23 | 21 | 13.1k | 95.9k | 8.8k | $0.312 | 9.4 |

Same nine scenarios (portfolio, bakery, cafe-late, dice, yoga-skip, veto, todo-steps, msg-peer, tip; rounds 4-5), per task: **Haiku 173.5k tokens and $0.343, Sonnet 81.0k tokens and $0.107** (10.2 against 7.7 API turns, 7.0k against 4.1k output). Opus on the seven scenarios it ran: 93.4k tokens, $0.227.

Where Sonnet's $0.093 goes (rounds 4-5): output 52%, cache write 33%, cache read 15%, uncached 0%. By call type: the agent's own work calls 45%, console+work calls 23%, console-only calls 16%, fixed prefix 11% (warm), tiny answers 6%. Output is mostly file content: 2.7 `Write` calls per task, 0.03 rewrites of the same file.

## 3. Findings per direction

**D2, per-tool cost (Sonnet, rounds 4-5, n=67, $0.093 a task).** A console call is tiny in tokens: 1,473 characters of call arguments a task (about 420 output tokens, $0.006) and replies of 6 to 84 characters on average (milestones 64, request 15, spawn 84, finish 80, message 6). What costs is the API call it causes when nothing else is in that call, because that call re-reads the whole context. `milestones`: 1.9 calls and 0.93 console-only calls a task, $0.0081 per console-only call (7.4k tokens read, 434 output because `request` calls ride along), $0.0075 a task (8.0%). `finish`: 1.25 calls (727 characters each, about 330 output tokens), 1.24 console-only calls at $0.0070 (10.8k tokens read), $0.0087 a task (9.3%); 17 of its 84 calls were refused or malformed. `request`: 1.48 calls in 0.79 API calls, 0.70 console-only at $0.0063, $0.0044 (4.7%). `spawn`: 0.15 a task, but $0.018 per console-only call (923 characters of task text). `message`: 0.03 a task. Altogether the console-only calls are 2.2 a task and 16% of the USD; add the 1.6 tiny answers (6%) and the console costs a Sonnet task about a fifth of its USD in turns the model would not take without it (the plan's target for D3 is 25%; the live A/B has to confirm). Haiku pays the same turns at about 3.7x the price per turn ($0.030 per `milestones`-only call, $0.026 per `finish`-only call). The new progressive-milestone note (round 5) shows the price of a tick: Sonnet todo-steps went from 3.4 to 6.8 `milestones` calls, from 9.4 to 12.4 API turns and from $0.100 to $0.124 (about $0.007 per extra tick).

**D5, cache efficiency (default runs, rounds 2-5).** Cache reads are 90.5% of the input side for Sonnet, 94.4% for Haiku, 88.0% for Opus, and uncached input is 2 tokens a call. **None of the 2,206 calls lost its cache prefix** (a call whose read fell below half of the previous call's cached context: 0 for every model). Calls that wrote more than 2,000 tokens after the first call: 0.66 a task for Sonnet over rounds 2-5 (0.77 Haiku, 1.00 Opus; in rounds 4-5 they are 17-18% of Sonnet's USD); in 57 of 64 Sonnet cases the write is the previous call's own output (a `Write` of a file), in 0 cases a tool result, in 0 a `[console]` notice or `[result from]` delivery, 7 unexplained. Injected messages are appended after the cached prefix and written once, they break nothing; the cost is one write of their size, and they are small (D6). The fixed prefix is the real cache lever: 92% of the orchestrators' first calls (146 of 159) read an already cached prefix (7.6k read, 1.0k written, $0.0051 for Sonnet) because the runs followed each other; a cold first call writes the whole 6.9k tokens, $0.028 for Sonnet, so the first task of a window costs about $0.022 (+24%) more than the tables show. The prefix is 20% of the cache writes of a Sonnet task even warm.

**D6, delivery sizes.** `[console]` notices: 260, average 155 characters, largest 450. `[result from ...]`: 70 deliveries, average 736 characters, **largest 2,958 (37% of the 8,000 cap), 0 cut**; `[message from ...]`: 12, average 73 characters. A delivery stays in the context and is re-read by every later call: on average 1,313 cache-read tokens per `[result from]` (about $0.0003 on Sonnet), 184 per `[console]` notice, so deliveries cost almost nothing next to the review reads the orchestrator makes afterwards (its `Read` of each worker file brings the same text in again, 3.3k characters for an `app.js`). Replies of the tools: `finish` 80 characters ("ok: you are finished. Reply with one short closing line."), `milestones` 64, `spawn` 84, `request` 15. The protocol note is 660 characters (about 165 tokens, cached) and the subagent note 317. The cap is not a token lever; it never triggered.

**D8, waste (default runs).** Calls whose every tool use failed or repeated cost at most 2.4% of a model's USD in any round (Haiku 2.3% in the baseline; Sonnet 1.6% in round 4, 0.7% in round 5; Haiku 1.8% in round 4, 0.0% in round 5): **below the 5% target in every round**. Refused `finish` calls a task, Sonnet: baseline 1.00, round 2 0.14, round 3 0.13, round 4 0.23 (9 of 39 runs), round 5 0.11 (3 of 28 runs, the first round with "finish closes all open milestones"); console errors (`request` options wording, `message` to a finished worker) 0.00, 0.00, 0.19, 0.13, 0.04; malformed tool JSON (slips) in rounds 3, 4, 5: 0.06, 0.05, 0.11. Round 5 on Haiku: 0 wasted calls in 10 runs. Tiny turns are the category that is not under 5%: 5.4% (round 5) to 5.6% (round 4) of a Sonnet task and 4.2% of Haiku's in round 5, mostly the closing line after `finish` (0.91 a task in rounds 4-5, 12.1k tokens read each, $0.0030 or 3.2%) and the "waiting" line after `spawn`/`request` (0.42 a task, $0.0010). Haiku also spends 2.8 read-only turns (Bash/Read/Glob checks) and 2.5 `Edit` fixes a task against Sonnet's 1.0 and 1.4; those read-only turns are 16% of Haiku's USD (6% of Sonnet's).

**D9, subagent economics (34 spawn runs: Sonnet orchestrators 12, Haiku 17, Opus 5).** A Sonnet orchestrator that spawns costs $0.212 and 154k tokens a task, against $0.09 to $0.11 for the non-spawn app builds (no equal task was stored, so this is the nearest comparison, not a controlled one): orchestrator $0.072 (96k tokens), 2.3 workers $0.140 (58k tokens, 66% of the USD). The 28 workers of those runs cost $0.060 and 24.9k tokens each for 1.3k tokens of output: the rest is the worker's own prefix (first call 9.7k tokens, $0.0164) and its 2.3 calls re-reading it. By worker model over all 71 workers: Sonnet workers (34) $0.050, 22.2k tokens, 3.0k output, first call 6.5k tokens; Haiku workers (37) $0.112, 30.2k tokens, 1.8k output, first call 11.2k tokens (CLI estimate, caveat in section 1). On the orchestrator side a Sonnet-led spawn run adds the `spawn` call ($0.015, about 920 characters of task text), 3.2 console-only `milestones` calls ($0.0235, 23.6k tokens: the orchestrator ticks while it waits) and the review turns ($0.022, 29.6k tokens). Writing the same pieces inline would cost the orchestrator about $0.045 (3.0k output tokens at output plus cache-write price plus a few re-reads) against $0.140 for the workers: spawning these small pieces costs about $0.10 (45%) and 40k tokens more than doing them inline, in exchange for wall time that this accounting does not measure. Opus orchestrators that spawn Opus-priced workers are the extreme: one yoga-skip run spent $1.50 in its worker alone.

## 4. The three biggest token sinks, ranked by tokens saved per task

| # | Sink | Saved per affected task | Suggestion |
|---|---|---|---|
| 1 | Haiku as the working model: 2.1x the tokens and 3.2x the CLI cost of Sonnet on the same nine scenarios (173.5k against 81.0k tokens, $0.343 against $0.107); its workers cost $0.112 against $0.050 | about 92k tokens (-53%) and $0.24 (-69%) per Haiku-led task; about 8k tokens and $0.06 per Haiku worker replaced by a Sonnet worker (30.2k against 22.2k tokens) | Product: default orchestrator and default `spawn` model to Sonnet; keep Haiku for the cheap live-test runs only if D7's window share shows it is cheaper there. Haiku needs more turns (10.2 against 7.7), more output and 2.8 read-only check turns a task, and its prefix counts 1.7x more tokens. CLAUDE.md says live tests use Haiku to save budget: by the CLI's own cost that is the expensive choice. Confirm with window deltas before acting on the USD figure. |
| 2 | Spawning small pieces: a Sonnet spawn task costs $0.212 and 154k tokens, workers 66% of it, each worker 25k tokens for about 1.3k to 3.0k output | about 40k tokens and $0.10 per spawn task when the work is done inline instead (spawn runs are 34 of 217 here) | Prompt (protocol note): "`spawn` only for pieces that are each at least about 150 lines or run long; write small files yourself." Product: let `spawn` (and `request`) carry `completed: n`, so the tick rides on a call the orchestrator makes anyway instead of 3.2 console-only tick calls (23.6k tokens, $0.0235) while it waits. |
| 3 | Console-only calls on every task: the `finish` handshake (one console-only call plus the closing line, 24.8k tokens, $0.0117, 12.5% of a Sonnet task) and `milestones` calls that sit alone in an API call (0.93 a task, 7.3k tokens, $0.0075) | closing line alone 11.1k tokens and $0.0030 (3.2%; Haiku 15.2k and $0.0093); ticks up to 6k tokens and $0.006 per ordinary task, 24k tokens and $0.029 per spawn task | Product: end the agent's turn right after an accepted `finish` (a PostToolUse hook that returns `continue: false`, or the server stopping the process) and show `finish.outcome` as the closing message; a live run has to confirm the hook stops the loop. Prompt: "put the `milestones` call in the same message as the next file or `spawn` call, never alone". Neither changes what the user sees. |

Not a sink, checked: `[result from]` and `[console]` deliveries (D6, at most about 750 tokens each), cache breaks (D5, none), refused `finish` retries (D8, 0.1 a task after the auto-close change), the 8,000-character cap (never reached), file rewrites (0.03 a task).

## 5. Not done, and what would change these numbers

- D3 and D4 (console against plain `claude`, old against new note) need live A/B runs; the plan's 25% target for the console's share is only estimated here from turn costs (about a fifth for Sonnet, see D2), not measured. D7 needs the `usage_snapshots` deltas around each run.
- No inline run of the same spawn task is stored, so D9's inline cost is an estimate from output prices.
- Round 5 is partial (38 runs, 9 folders at the time of writing); regenerate with the command at the end after it completes.
- The shares are of the CLI's USD; for Haiku see the caveat in section 1.

## 6. Per-round summaries

One block per round: tokens per run by kind and the CLI's USD, then where the USD goes (ALL rows and the scenarios that spawn; the other scenarios are in each folder's `tokens.md`), deliveries, waste. `ALL` = all scenarios of that model in the round. Per-run averages; `c.read %` = cache reads over uncached + write + read.

### baseline

Folders: 133752 (haiku; tip,pomodoro,todo,control,palette; 10); 134234 (sonnet; todo,tip,pomodoro,control,palette; 5); 134440 (haiku; todo,palette; 2; variant v1.txt); 134601 (haiku; todo,palette; 2; variant v2.txt); 134724 (sonnet; tip; 1; variant v1.txt)

| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |
|---|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 30 | 14.1k | 213.7k | 7.2k | $0.371 | 14.8 | 7.3 | 94% |
| sonnet | ALL | 5 | 26 | 11.5k | 108.1k | 4.3k | $0.171 | 12.0 | 6.8 | 90% |
| haiku [v1.txt] | ALL | 2 | 36 | 17.9k | 263.6k | 9.7k | $0.470 | 18.0 | 8.5 | 94% |
| sonnet [v1.txt] | ALL | 1 | 32 | 13.6k | 137.4k | 5.8k | $0.235 | 14.0 | 10.0 | 91% |
| haiku [v2.txt] | ALL | 2 | 32 | 16.8k | 215.1k | 9.2k | $0.421 | 16.0 | 10.5 | 93% |
| haiku | control | 2 | 2 | 333 | 11.4k | 12 | $0.009 | 1.0 | 0.0 | 97% |
| haiku | palette | 2 | 44 | 19.6k | 360.2k | 10.5k | $0.552 | 22.0 | 8.5 | 95% |
| haiku | pomodoro | 2 | 29 | 13.8k | 181.1k | 6.6k | $0.308 | 14.5 | 8.5 | 93% |
| haiku | tip | 2 | 36 | 17.6k | 250.7k | 9.1k | $0.528 | 18.0 | 10.0 | 93% |
| haiku | todo | 2 | 37 | 18.9k | 265.4k | 9.8k | $0.456 | 18.5 | 9.5 | 93% |
| sonnet | control | 1 | 4 | 560 | 13.2k | 74 | $0.006 | 2.0 | 1.0 | 96% |
| sonnet | palette | 1 | 32 | 9.8k | 129.5k | 4.7k | $0.197 | 14.0 | 9.0 | 93% |
| sonnet | pomodoro | 1 | 34 | 8.6k | 117.6k | 4.1k | $0.099 | 15.0 | 9.0 | 93% |
| sonnet | tip | 1 | 34 | 21.6k | 175.3k | 8.2k | $0.333 | 17.0 | 12.0 | 89% |
| sonnet | todo | 1 | 26 | 16.8k | 104.7k | 4.4k | $0.219 | 12.0 | 3.0 | 86% |
| haiku [v1.txt] | palette | 1 | 36 | 18.0k | 263.8k | 9.8k | $0.469 | 18.0 | 9.0 | 94% |
| haiku [v1.txt] | todo | 1 | 36 | 17.9k | 263.5k | 9.6k | $0.470 | 18.0 | 8.0 | 94% |
| sonnet [v1.txt] | tip | 1 | 32 | 13.6k | 137.4k | 5.8k | $0.235 | 14.0 | 10.0 | 91% |
| haiku [v2.txt] | palette | 1 | 32 | 17.2k | 213.3k | 9.6k | $0.429 | 16.0 | 11.0 | 93% |
| haiku [v2.txt] | todo | 1 | 32 | 16.4k | 217.0k | 8.9k | $0.413 | 16.0 | 10.0 | 93% |

**Where the USD goes**

| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |
|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 9% | 47% | 30% | 6% | 8% | 2% | 23% |
| sonnet | ALL | 5 | 23% | 55% | 16% | 0% | 6% | 2% | 64% |
| haiku [v1.txt] | ALL | 2 | 7% | 46% | 25% | 14% | 8% | 0% | 12% |
| sonnet [v1.txt] | ALL | 1 | 20% | 45% | 16% | 9% | 9% | 0% | 67% |
| haiku [v2.txt] | ALL | 2 | 8% | 46% | 28% | 11% | 6% | 0% | 14% |
| haiku | palette | 2 | 4% | 58% | 23% | 8% | 7% | 3% | 11% |
| haiku | pomodoro | 2 | 8% | 32% | 40% | 8% | 12% | 0% | 18% |
| haiku | tip | 2 | 13% | 43% | 28% | 7% | 10% | 3% | 46% |
| haiku | todo | 2 | 8% | 51% | 34% | 1% | 6% | 2% | 16% |
| sonnet | palette | 1 | 20% | 53% | 18% | 0% | 10% | 5% | 72% |
| sonnet | pomodoro | 1 | 15% | 40% | 32% | 0% | 13% | 0% | 44% |
| sonnet | tip | 1 | 23% | 62% | 15% | 0% | 0% | 2% | 65% |
| sonnet | todo | 1 | 29% | 56% | 6% | 1% | 8% | 0% | 66% |
| haiku [v1.txt] | palette | 1 | 7% | 41% | 31% | 14% | 6% | 0% | 13% |
| haiku [v1.txt] | todo | 1 | 7% | 51% | 19% | 15% | 9% | 0% | 12% |
| sonnet [v1.txt] | tip | 1 | 20% | 45% | 16% | 9% | 9% | 0% | 67% |
| haiku [v2.txt] | palette | 1 | 8% | 39% | 25% | 18% | 9% | 0% | 14% |
| haiku [v2.txt] | todo | 1 | 8% | 53% | 32% | 4% | 3% | 0% | 13% |

**Deliveries and subagents**

| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |
|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 0.0 (-) | 1.8 | 830 / 2744 | 0 | 23% | 3.6 |
| sonnet | ALL | 5 | 0.0 (-) | 1.8 | 407 / 824 | 0 | 64% | 3.8 |
| haiku [v1.txt] | ALL | 2 | 0.0 (-) | 2.0 | 1234 / 1356 | 0 | 12% | 4.0 |
| sonnet [v1.txt] | ALL | 1 | 0.0 (-) | 3.0 | 29 / 30 | 0 | 67% | 6.0 |
| haiku [v2.txt] | ALL | 2 | 0.0 (-) | 2.0 | 1216 / 1333 | 0 | 14% | 4.0 |
| haiku | palette | 2 | 0.0 (-) | 2.0 | 1153 / 1327 | 0 | 11% | 4.0 |
| haiku | pomodoro | 2 | 0.0 (-) | 2.0 | 716 / 944 | 0 | 18% | 4.0 |
| haiku | tip | 2 | 0.0 (-) | 3.0 | 121 / 205 | 0 | 46% | 6.0 |
| haiku | todo | 2 | 0.0 (-) | 2.0 | 1686 / 2744 | 0 | 16% | 4.0 |
| sonnet | palette | 1 | 0.0 (-) | 2.0 | 231 / 278 | 0 | 72% | 4.0 |
| sonnet | pomodoro | 1 | 0.0 (-) | 2.0 | 417 / 431 | 0 | 44% | 4.0 |
| sonnet | tip | 1 | 0.0 (-) | 3.0 | 650 / 824 | 0 | 65% | 6.0 |
| sonnet | todo | 1 | 0.0 (-) | 2.0 | 207 / 231 | 0 | 66% | 5.0 |
| haiku [v1.txt] | palette | 1 | 0.0 (-) | 2.0 | 1234 / 1302 | 0 | 13% | 4.0 |
| haiku [v1.txt] | todo | 1 | 0.0 (-) | 2.0 | 1235 / 1356 | 0 | 12% | 4.0 |
| sonnet [v1.txt] | tip | 1 | 0.0 (-) | 3.0 | 29 / 30 | 0 | 67% | 6.0 |
| haiku [v2.txt] | palette | 1 | 0.0 (-) | 2.0 | 1285 / 1333 | 0 | 14% | 4.0 |
| haiku [v2.txt] | todo | 1 | 0.0 (-) | 2.0 | 1146 / 1197 | 0 | 13% | 4.0 |

**Waste, tiny turns, cache**

| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |
|---|---|---|---|---|---|---|---|---|
| haiku | 10 | 0.60 (0.50 / 0.10 / 0.00 / 0.00) | 2% | 3.00 (0.70 / 0.50 / 1.80) | 8% | 0.60 | 6% | 0.00 |
| sonnet | 5 | 1.20 (1.00 / 0.00 / 0.00 / 0.20) | 2% | 2.60 (0.40 / 0.60 / 1.60) | 6% | 0.20 | 4% | 0.00 |
| haiku [v1.txt] | 2 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 2.50 (1.00 / 0.50 / 1.00) | 8% | 0.50 | 3% | 0.00 |
| sonnet [v1.txt] | 1 | 1.00 (1.00 / 0.00 / 0.00 / 0.00) | 0% | 5.00 (0.00 / 1.00 / 4.00) | 9% | 1.00 | 8% | 0.00 |
| haiku [v2.txt] | 2 | 0.50 (0.50 / 0.00 / 0.00 / 0.00) | 0% | 2.00 (0.50 / 0.00 / 1.50) | 6% | 1.00 | 14% | 0.00 |

### round 2

Folders: 140052 (haiku; portfolio,bakery,yoga-skip,cafe-late,dice; 10); 140120 (sonnet; portfolio,bakery,cafe-late,yoga-skip,dice,veto,overwrite-ok,counter-rounded,msg-peer,todo-steps,tip,pomodoro,palette,perm-default; 14); 140358 (haiku; veto,overwrite-ok,counter-rounded,todo-steps,perm-default; 10); 140714 (opus; bakery,veto,todo-steps,perm-default; 4); 140914 (haiku; msg-peer,tip,todo,pomodoro,palette; 5); 141232 (haiku; yoga-skip,cafe-late; 2; variant r2-haiku-a.txt); 141345 (haiku; portfolio; 1; variant r2-haiku-b.txt); 141553 (sonnet; pomodoro,palette; 2; variant r2-sonnet-1.txt)

| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |
|---|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 25 | 18 | 8.4k | 146.3k | 5.0k | $0.274 | 8.9 | 2.5 | 95% |
| opus | ALL | 4 | 23 | 15.4k | 104.4k | 9.4k | $0.269 | 10.5 | 4.5 | 87% |
| sonnet | ALL | 14 | 17 | 5.8k | 67.8k | 3.9k | $0.094 | 7.7 | 2.9 | 92% |
| haiku [r2-haiku-a.txt] | ALL | 2 | 13 | 8.2k | 87.4k | 5.9k | $0.274 | 6.5 | 4.0 | 91% |
| haiku [r2-haiku-b.txt] | ALL | 1 | 12 | 14.8k | 96.1k | 9.9k | $0.444 | 6.0 | 6.0 | 87% |
| sonnet [r2-sonnet-1.txt] | ALL | 2 | 32 | 10.8k | 122.8k | 5.2k | $0.161 | 14.0 | 7.0 | 92% |
| haiku | bakery | 2 | 10 | 10.5k | 62.4k | 4.3k | $0.245 | 5.0 | 3.0 | 86% |
| haiku | cafe-late | 2 | 10 | 4.7k | 66.8k | 3.8k | $0.175 | 5.0 | 2.0 | 93% |
| haiku | counter-rounded | 2 | 11 | 4.9k | 74.5k | 3.9k | $0.183 | 5.5 | 1.0 | 94% |
| haiku | dice | 2 | 9 | 2.6k | 55.8k | 1.8k | $0.099 | 4.5 | 1.0 | 96% |
| haiku | msg-peer | 1 | 12 | 1.4k | 69.9k | 286 | $0.056 | 6.0 | 2.0 | 98% |
| haiku | overwrite-ok | 2 | 15 | 4.6k | 97.7k | 3.4k | $0.180 | 7.5 | 2.5 | 96% |
| haiku | palette | 1 | 40 | 21.0k | 314.0k | 12.3k | $0.592 | 20.0 | 6.0 | 94% |
| haiku | perm-default | 2 | 12 | 3.5k | 77.7k | 2.4k | $0.134 | 6.0 | 1.0 | 96% |
| haiku | pomodoro | 1 | 28 | 12.4k | 177.1k | 5.9k | $0.332 | 14.0 | 7.0 | 93% |
| haiku | portfolio | 2 | 9 | 10.7k | 53.5k | 4.4k | $0.244 | 4.5 | 1.0 | 83% |
| haiku | tip | 1 | 32 | 14.2k | 223.6k | 7.1k | $0.432 | 16.0 | 7.0 | 94% |
| haiku | todo | 1 | 42 | 21.6k | 355.5k | 14.0k | $0.653 | 21.0 | 9.0 | 94% |
| haiku | todo-steps | 2 | 56 | 25.3k | 688.8k | 15.9k | $0.995 | 28.0 | 3.5 | 96% |
| haiku | veto | 2 | 11 | 2.8k | 70.2k | 2.2k | $0.119 | 5.5 | 1.0 | 96% |
| haiku | yoga-skip | 2 | 2 | 371 | 11.4k | 425 | $0.020 | 1.0 | 0.0 | 97% |
| opus | bakery | 1 | 30 | 32.6k | 113.1k | 21.7k | $0.463 | 12.0 | 9.0 | 78% |
| opus | perm-default | 1 | 12 | 9.8k | 42.5k | 2.3k | $0.133 | 6.0 | 1.0 | 81% |
| opus | todo-steps | 1 | 28 | 14.5k | 177.8k | 10.4k | $0.360 | 14.0 | 6.0 | 92% |
| opus | veto | 1 | 22 | 4.8k | 84.3k | 3.2k | $0.119 | 10.0 | 2.0 | 95% |
| sonnet | bakery | 1 | 12 | 5.9k | 40.3k | 5.6k | $0.088 | 5.0 | 2.0 | 87% |
| sonnet | cafe-late | 1 | 12 | 4.7k | 41.7k | 3.8k | $0.065 | 5.0 | 2.0 | 90% |
| sonnet | counter-rounded | 1 | 8 | 3.5k | 32.1k | 2.5k | $0.046 | 4.0 | 1.0 | 90% |
| sonnet | dice | 1 | 6 | 2.1k | 21.6k | 1.2k | $0.025 | 3.0 | 1.0 | 91% |
| sonnet | msg-peer | 1 | 16 | 3.0k | 60.8k | 408 | $0.053 | 7.0 | 3.0 | 95% |
| sonnet | overwrite-ok | 1 | 16 | 3.0k | 53.1k | 2.2k | $0.045 | 7.0 | 2.0 | 95% |
| sonnet | palette | 1 | 38 | 11.8k | 167.1k | 7.6k | $0.275 | 17.0 | 8.0 | 93% |
| sonnet | perm-default | 1 | 10 | 2.5k | 37.7k | 1.6k | $0.034 | 5.0 | 0.0 | 94% |
| sonnet | pomodoro | 1 | 26 | 8.5k | 82.1k | 4.6k | $0.097 | 11.0 | 6.0 | 91% |
| sonnet | portfolio | 1 | 6 | 5.1k | 25.0k | 4.8k | $0.074 | 3.0 | 1.0 | 83% |
| sonnet | tip | 1 | 36 | 13.1k | 170.8k | 6.4k | $0.259 | 17.0 | 8.0 | 93% |
| sonnet | todo-steps | 1 | 24 | 9.5k | 123.5k | 6.3k | $0.126 | 12.0 | 3.0 | 93% |
| sonnet | veto | 1 | 16 | 3.5k | 53.7k | 2.4k | $0.048 | 7.0 | 2.0 | 94% |
| sonnet | yoga-skip | 1 | 12 | 5.6k | 39.3k | 4.8k | $0.078 | 5.0 | 2.0 | 88% |
| haiku [r2-haiku-a.txt] | cafe-late | 1 | 12 | 6.2k | 81.0k | 3.9k | $0.201 | 6.0 | 4.0 | 93% |
| haiku [r2-haiku-a.txt] | yoga-skip | 1 | 14 | 10.3k | 93.8k | 7.9k | $0.347 | 7.0 | 4.0 | 90% |
| haiku [r2-haiku-b.txt] | portfolio | 1 | 12 | 14.8k | 96.1k | 9.9k | $0.444 | 6.0 | 6.0 | 87% |
| sonnet [r2-sonnet-1.txt] | palette | 1 | 32 | 11.2k | 136.9k | 5.7k | $0.213 | 14.0 | 6.0 | 92% |
| sonnet [r2-sonnet-1.txt] | pomodoro | 1 | 32 | 10.4k | 108.7k | 4.7k | $0.110 | 14.0 | 8.0 | 91% |

**Where the USD goes**

| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |
|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 25 | 8% | 69% | 16% | 2% | 5% | 1% | 5% |
| opus | ALL | 4 | 13% | 61% | 12% | 12% | 2% | 0% | 24% |
| sonnet | ALL | 14 | 11% | 71% | 14% | 1% | 3% | 2% | 32% |
| haiku [r2-haiku-a.txt] | ALL | 2 | 8% | 64% | 18% | 4% | 6% | 0% | 0% |
| haiku [r2-haiku-b.txt] | ALL | 1 | 5% | 10% | 5% | 76% | 3% | 0% | 0% |
| sonnet [r2-sonnet-1.txt] | ALL | 2 | 15% | 63% | 18% | 0% | 4% | 3% | 57% |
| haiku | palette | 1 | 4% | 68% | 21% | 0% | 7% | 0% | 9% |
| haiku | pomodoro | 1 | 12% | 46% | 32% | 6% | 3% | 0% | 29% |
| haiku | tip | 1 | 13% | 50% | 29% | 0% | 8% | 0% | 36% |
| haiku | todo | 1 | 3% | 64% | 27% | 3% | 2% | 10% | 9% |
| opus | bakery | 1 | 14% | 61% | 18% | 3% | 4% | 0% | 57% |
| sonnet | palette | 1 | 11% | 73% | 14% | 0% | 2% | 5% | 72% |
| sonnet | pomodoro | 1 | 12% | 50% | 28% | 0% | 10% | 8% | 49% |
| sonnet | tip | 1 | 16% | 68% | 12% | 3% | 1% | 0% | 70% |
| sonnet [r2-sonnet-1.txt] | palette | 1 | 16% | 68% | 14% | 0% | 2% | 3% | 65% |
| sonnet [r2-sonnet-1.txt] | pomodoro | 1 | 14% | 53% | 27% | 0% | 6% | 3% | 41% |

**Deliveries and subagents**

| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |
|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 25 | 0.3 (152) | 0.4 | 604 / 1277 | 0 | 5% | 0.7 |
| opus | ALL | 4 | 1.0 (181) | 0.3 | 2958 / 2958 | 0 | 24% | 0.8 |
| sonnet | ALL | 14 | 0.4 (152) | 0.4 | 848 / 976 | 0 | 32% | 1.2 |
| haiku [r2-haiku-a.txt] | ALL | 2 | 1.5 (117) | 0.0 | - | 0 | 0% | 0.0 |
| haiku [r2-haiku-b.txt] | ALL | 1 | 2.0 (85) | 0.0 | - | 0 | 0% | 0.0 |
| sonnet [r2-sonnet-1.txt] | ALL | 2 | 0.0 (-) | 2.0 | 615 / 782 | 0 | 57% | 4.0 |
| haiku | palette | 1 | 0.0 (-) | 2.0 | 768 / 988 | 0 | 9% | 4.0 |
| haiku | pomodoro | 1 | 0.0 (-) | 2.0 | 763 / 842 | 0 | 29% | 4.0 |
| haiku | tip | 1 | 0.0 (-) | 3.0 | 115 / 119 | 0 | 36% | 6.0 |
| haiku | todo | 1 | 0.0 (-) | 2.0 | 1015 / 1277 | 0 | 9% | 4.0 |
| opus | bakery | 1 | 3.0 (165) | 1.0 | 2958 / 2958 | 0 | 57% | 3.0 |
| sonnet | palette | 1 | 0.0 (-) | 2.0 | 807 / 961 | 0 | 72% | 7.0 |
| sonnet | pomodoro | 1 | 0.0 (-) | 2.0 | 902 / 970 | 0 | 49% | 4.0 |
| sonnet | tip | 1 | 0.0 (-) | 2.0 | 836 / 976 | 0 | 70% | 6.0 |
| sonnet [r2-sonnet-1.txt] | palette | 1 | 0.0 (-) | 2.0 | 511 / 709 | 0 | 65% | 4.0 |
| sonnet [r2-sonnet-1.txt] | pomodoro | 1 | 0.0 (-) | 2.0 | 719 / 782 | 0 | 41% | 4.0 |

**Waste, tiny turns, cache**

| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |
|---|---|---|---|---|---|---|---|---|
| haiku | 25 | 0.12 (0.04 / 0.08 / 0.00 / 0.00) | 1% | 1.20 (0.72 / 0.08 / 0.40) | 5% | 0.68 | 13% | 0.00 |
| opus | 4 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 1.00 (0.50 / 0.50 / 0.00) | 2% | 0.25 | 7% | 0.00 |
| sonnet | 14 | 0.21 (0.14 / 0.00 / 0.00 / 0.07) | 2% | 1.07 (0.36 / 0.29 / 0.43) | 3% | 0.43 | 9% | 0.00 |
| haiku [r2-haiku-a.txt] | 2 | 0.50 (0.00 / 0.50 / 0.00 / 0.00) | 0% | 1.50 (1.00 / 0.50 / 0.00) | 6% | 1.00 | 22% | 0.00 |
| haiku [r2-haiku-b.txt] | 1 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 1.00 (1.00 / 0.00 / 0.00) | 3% | 3.00 | 61% | 0.00 |
| sonnet [r2-sonnet-1.txt] | 2 | 1.00 (0.50 / 0.00 / 0.00 / 0.50) | 3% | 2.00 (0.00 / 0.50 / 1.50) | 4% | 0.00 | 0% | 0.00 |

### round 3

Folders: 144512 (opus; bakery; 1); 144521 (haiku; portfolio,bakery,cafe-late,yoga-skip,dice,veto,todo-steps; 14); 144737 (opus; portfolio; 1); 144852 (opus; cafe-late; 1); 145055 (opus; yoga-skip; 1); 145140 (sonnet; portfolio,bakery,cafe-late,yoga-skip,dice,veto,todo-steps; 14); 145307 (opus; dice; 1); 145340 (opus; veto; 1); 145457 (opus; todo-steps; 1); 145705 (opus; palette; 1); 145717 (haiku; portfolio,bakery,yoga-skip,cafe-late,dice,veto,todo-steps,tip,msg-peer,palette; 10); 150003 (opus; portfolio; 1); 150047 (sonnet; msg-peer,pomodoro; 2); 150138 (opus; cafe-late; 1); 150255 (sonnet,haiku; todo-steps; 4; variant r3-sonnet.txt)

| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |
|---|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 24 | 21 | 8.6k | 151.0k | 5.7k | $0.488 | 10.3 | 4.5 | 95% |
| opus | ALL | 10 | 22 | 14.4k | 110.3k | 10.2k | $0.395 | 10.3 | 6.9 | 88% |
| sonnet | ALL | 16 | 16 | 6.5k | 59.5k | 4.1k | $0.080 | 6.9 | 3.8 | 90% |
| haiku [r3-sonnet.txt] | ALL | 2 | 36 | 15.1k | 319.9k | 11.2k | $0.940 | 18.0 | 4.5 | 95% |
| sonnet [r3-sonnet.txt] | ALL | 2 | 20 | 7.9k | 93.7k | 5.4k | $0.105 | 10.0 | 4.5 | 92% |
| haiku | bakery | 3 | 27 | 11.6k | 187.3k | 6.5k | $0.606 | 13.7 | 7.3 | 94% |
| haiku | cafe-late | 3 | 15 | 7.9k | 114.8k | 6.1k | $0.492 | 7.7 | 6.0 | 94% |
| haiku | dice | 3 | 7 | 2.1k | 39.8k | 1.5k | $0.127 | 3.3 | 0.3 | 95% |
| haiku | msg-peer | 1 | 12 | 2.9k | 68.3k | 354 | $0.093 | 6.0 | 2.0 | 96% |
| haiku | palette | 1 | 36 | 14.3k | 250.7k | 7.9k | $0.571 | 18.0 | 7.0 | 95% |
| haiku | portfolio | 3 | 10 | 9.9k | 67.2k | 4.9k | $0.462 | 5.0 | 2.3 | 87% |
| haiku | tip | 1 | 38 | 14.9k | 273.9k | 7.3k | $0.729 | 19.0 | 7.0 | 95% |
| haiku | todo-steps | 3 | 36 | 14.1k | 320.4k | 10.8k | $0.901 | 18.0 | 3.7 | 96% |
| haiku | veto | 3 | 26 | 6.3k | 189.4k | 4.9k | $0.419 | 13.0 | 7.7 | 97% |
| haiku | yoga-skip | 3 | 14 | 6.4k | 91.7k | 5.6k | $0.430 | 7.0 | 3.3 | 93% |
| opus | bakery | 1 | 28 | 26.7k | 104.7k | 16.2k | $0.388 | 12.0 | 9.0 | 80% |
| opus | cafe-late | 2 | 16 | 14.0k | 109.9k | 11.0k | $0.354 | 8.0 | 11.5 | 89% |
| opus | dice | 1 | 8 | 2.5k | 29.2k | 1.5k | $0.055 | 4.0 | 1.0 | 92% |
| opus | palette | 1 | 34 | 15.9k | 141.5k | 7.8k | $0.257 | 15.0 | 6.0 | 90% |
| opus | portfolio | 2 | 20 | 10.2k | 70.2k | 7.9k | $0.194 | 8.5 | 4.5 | 87% |
| opus | todo-steps | 1 | 30 | 16.1k | 202.1k | 10.7k | $0.383 | 15.0 | 6.0 | 93% |
| opus | veto | 1 | 24 | 6.3k | 100.0k | 4.3k | $0.156 | 11.0 | 8.0 | 94% |
| opus | yoga-skip | 1 | 28 | 28.4k | 165.8k | 23.5k | $1.618 | 13.0 | 7.0 | 85% |
| sonnet | bakery | 2 | 20 | 10.0k | 64.4k | 5.9k | $0.112 | 7.5 | 5.5 | 87% |
| sonnet | cafe-late | 2 | 14 | 6.0k | 56.1k | 4.6k | $0.081 | 6.0 | 7.0 | 90% |
| sonnet | dice | 2 | 6 | 1.9k | 21.7k | 1.2k | $0.024 | 3.0 | 1.0 | 92% |
| sonnet | msg-peer | 1 | 14 | 1.7k | 62.4k | 503 | $0.043 | 7.0 | 4.0 | 97% |
| sonnet | pomodoro | 1 | 32 | 9.8k | 113.2k | 5.0k | $0.112 | 14.0 | 8.0 | 92% |
| sonnet | portfolio | 2 | 9 | 10.0k | 38.4k | 4.9k | $0.097 | 4.5 | 2.0 | 79% |
| sonnet | todo-steps | 2 | 20 | 9.1k | 101.3k | 6.4k | $0.120 | 10.0 | 3.0 | 92% |
| sonnet | veto | 2 | 18 | 3.8k | 62.9k | 2.7k | $0.055 | 8.0 | 3.0 | 94% |
| sonnet | yoga-skip | 2 | 14 | 5.3k | 43.2k | 4.6k | $0.076 | 5.5 | 3.0 | 89% |
| haiku [r3-sonnet.txt] | todo-steps | 2 | 36 | 15.1k | 319.9k | 11.2k | $0.940 | 18.0 | 4.5 | 95% |
| sonnet [r3-sonnet.txt] | todo-steps | 2 | 20 | 7.9k | 93.7k | 5.4k | $0.105 | 10.0 | 4.5 | 92% |

**Where the USD goes**

| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |
|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 24 | 7% | 57% | 19% | 10% | 6% | 1% | 3% |
| opus | ALL | 10 | 5% | 70% | 11% | 13% | 1% | 0% | 47% |
| sonnet | ALL | 16 | 9% | 54% | 18% | 13% | 7% | 2% | 4% |
| haiku [r3-sonnet.txt] | ALL | 2 | 3% | 72% | 4% | 18% | 3% | 1% | 0% |
| sonnet [r3-sonnet.txt] | ALL | 2 | 4% | 64% | 7% | 21% | 3% | 0% | 0% |
| haiku | palette | 1 | 5% | 46% | 36% | 3% | 10% | 0% | 8% |
| haiku | tip | 1 | 13% | 47% | 30% | 3% | 7% | 7% | 35% |
| opus | bakery | 1 | 16% | 57% | 23% | 3% | 1% | 0% | 45% |
| opus | palette | 1 | 8% | 61% | 20% | 7% | 4% | 0% | 23% |
| opus | portfolio | 2 | 5% | 38% | 16% | 36% | 4% | 0% | 31% |
| opus | yoga-skip | 1 | 4% | 92% | 3% | 1% | 1% | 0% | 92% |
| sonnet | pomodoro | 1 | 11% | 49% | 32% | 0% | 9% | 10% | 42% |

**Deliveries and subagents**

| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |
|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 24 | 2.3 (146) | 0.2 | 389 / 898 | 0 | 3% | 0.4 |
| opus | ALL | 10 | 2.5 (156) | 0.5 | 1394 / 1939 | 0 | 47% | 1.3 |
| sonnet | ALL | 16 | 1.1 (119) | 0.1 | 878 / 886 | 0 | 4% | 0.3 |
| haiku [r3-sonnet.txt] | ALL | 2 | 0.0 (-) | 0.0 | - | 0 | 0% | 0.0 |
| sonnet [r3-sonnet.txt] | ALL | 2 | 0.0 (-) | 0.0 | - | 0 | 0% | 0.0 |
| haiku | palette | 1 | 0.0 (-) | 2.0 | 763 / 898 | 0 | 8% | 4.0 |
| haiku | tip | 1 | 0.0 (-) | 3.0 | 139 / 143 | 0 | 35% | 6.0 |
| opus | bakery | 1 | 2.0 (291) | 1.0 | 1939 / 1939 | 0 | 45% | 2.0 |
| opus | palette | 1 | 0.0 (-) | 2.0 | 904 / 954 | 0 | 23% | 4.0 |
| opus | portfolio | 2 | 1.0 (101) | 0.5 | 1503 / 1503 | 0 | 31% | 1.0 |
| opus | yoga-skip | 1 | 2.0 (101) | 1.0 | 1719 / 1719 | 0 | 92% | 5.0 |
| sonnet | pomodoro | 1 | 0.0 (-) | 2.0 | 878 / 886 | 0 | 42% | 4.0 |

**Waste, tiny turns, cache**

| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |
|---|---|---|---|---|---|---|---|---|
| haiku | 24 | 0.46 (0.13 / 0.21 / 0.13 / 0.00) | 1% | 1.79 (0.63 / 0.58 / 0.58) | 6% | 0.71 | 13% | 0.00 |
| opus | 10 | 0.10 (0.00 / 0.10 / 0.00 / 0.00) | 0% | 1.00 (0.30 / 0.40 / 0.30) | 1% | 1.10 | 22% | 0.00 |
| sonnet | 16 | 0.50 (0.13 / 0.19 / 0.06 / 0.13) | 2% | 1.75 (0.94 / 0.38 / 0.44) | 7% | 0.50 | 14% | 0.00 |
| haiku [r3-sonnet.txt] | 2 | 0.50 (0.00 / 0.00 / 0.50 / 0.00) | 1% | 1.00 (1.00 / 0.00 / 0.00) | 3% | 0.00 | 0% | 0.00 |
| sonnet [r3-sonnet.txt] | 2 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 1.00 (1.00 / 0.00 / 0.00) | 3% | 0.00 | 0% | 0.00 |

### round 4

Folders: 154346 (opus; bakery; 1); 154352 (sonnet; bakery,portfolio; 10); 154526 (opus; cafe-late; 1); 154658 (opus; portfolio; 1); 173331 (sonnet; yoga-skip,cafe-late; 10); 173345 (opus; yoga-skip; 1); 173516 (opus; dice; 1); 173552 (opus; veto; 1); 173646 (opus; todo-steps; 1); 173754 (sonnet; dice,veto; 10); 173827 (opus; bakery; 1); 173951 (opus; cafe-late; 1); 174050 (sonnet; todo-steps; 5); 174350 (sonnet; tip,palette,msg-peer,pomodoro; 4); 174526 (haiku; portfolio,bakery,cafe-late; 9); 174958 (haiku; dice,yoga-skip,veto; 9); 175237 (haiku; todo-steps; 3); 175519 (haiku; msg-peer,tip; 2); 175849 (sonnet; todo-steps; 3; variant r4-sonnet.txt); 180058 (haiku; cafe-late; 3; variant r4-haiku.txt)

| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |
|---|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 23 | 20 | 9.3k | 154.0k | 7.0k | $0.346 | 9.8 | 5.7 | 94% |
| opus | ALL | 9 | 18 | 10.6k | 76.0k | 6.9k | $0.238 | 7.9 | 6.8 | 88% |
| sonnet | ALL | 39 | 16 | 7.5k | 64.7k | 4.4k | $0.095 | 7.3 | 4.6 | 90% |
| haiku [r4-haiku.txt] | ALL | 3 | 25 | 13.5k | 225.1k | 9.3k | $0.480 | 12.7 | 8.0 | 94% |
| sonnet [r4-sonnet.txt] | ALL | 3 | 23 | 9.4k | 113.8k | 6.1k | $0.122 | 11.3 | 7.0 | 92% |
| haiku | bakery | 3 | 24 | 12.0k | 189.8k | 9.3k | $0.448 | 12.0 | 8.7 | 94% |
| haiku | cafe-late | 3 | 20 | 12.0k | 178.1k | 9.1k | $0.436 | 10.0 | 7.7 | 94% |
| haiku | dice | 3 | 9 | 2.3k | 53.4k | 1.7k | $0.092 | 4.3 | 0.7 | 96% |
| haiku | msg-peer | 1 | 12 | 1.5k | 69.8k | 369 | $0.059 | 6.0 | 2.0 | 98% |
| haiku | portfolio | 3 | 14 | 9.9k | 107.9k | 7.8k | $0.347 | 7.0 | 5.7 | 92% |
| haiku | tip | 1 | 32 | 16.8k | 218.3k | 8.5k | $0.491 | 16.0 | 8.0 | 93% |
| haiku | todo-steps | 3 | 35 | 14.2k | 313.0k | 10.9k | $0.571 | 17.7 | 6.0 | 96% |
| haiku | veto | 3 | 23 | 6.6k | 162.4k | 5.0k | $0.272 | 11.3 | 7.7 | 96% |
| haiku | yoga-skip | 3 | 11 | 8.2k | 80.1k | 7.2k | $0.302 | 5.7 | 4.3 | 91% |
| opus | bakery | 2 | 23 | 12.1k | 83.7k | 7.1k | $0.256 | 9.0 | 8.0 | 87% |
| opus | cafe-late | 2 | 12 | 12.3k | 63.6k | 9.1k | $0.293 | 6.0 | 7.0 | 84% |
| opus | dice | 1 | 10 | 3.3k | 38.8k | 2.0k | $0.075 | 5.0 | 4.0 | 92% |
| opus | portfolio | 1 | 18 | 9.6k | 82.5k | 7.2k | $0.239 | 8.0 | 6.0 | 90% |
| opus | todo-steps | 1 | 22 | 10.1k | 112.2k | 7.1k | $0.245 | 11.0 | 7.0 | 92% |
| opus | veto | 1 | 22 | 6.4k | 87.9k | 4.0k | $0.148 | 10.0 | 8.0 | 93% |
| opus | yoga-skip | 1 | 16 | 17.0k | 68.3k | 9.4k | $0.337 | 7.0 | 6.0 | 80% |
| sonnet | bakery | 5 | 19 | 7.6k | 64.4k | 5.3k | $0.096 | 7.4 | 7.4 | 89% |
| sonnet | cafe-late | 5 | 18 | 8.4k | 77.0k | 5.1k | $0.100 | 7.8 | 8.0 | 90% |
| sonnet | dice | 5 | 6 | 1.8k | 21.9k | 1.2k | $0.024 | 3.0 | 1.0 | 93% |
| sonnet | msg-peer | 1 | 16 | 13.0k | 50.7k | 357 | $0.148 | 7.0 | 3.0 | 80% |
| sonnet | palette | 1 | 40 | 22.1k | 171.7k | 5.7k | $0.318 | 18.0 | 7.0 | 89% |
| sonnet | pomodoro | 1 | 28 | 13.5k | 84.6k | 4.0k | $0.111 | 12.0 | 6.0 | 86% |
| sonnet | portfolio | 5 | 10 | 10.5k | 54.3k | 7.3k | $0.126 | 5.2 | 4.6 | 84% |
| sonnet | tip | 1 | 32 | 14.7k | 153.6k | 6.9k | $0.266 | 15.0 | 10.0 | 91% |
| sonnet | todo-steps | 5 | 19 | 7.4k | 91.1k | 5.3k | $0.100 | 9.4 | 3.4 | 92% |
| sonnet | veto | 5 | 18 | 3.3k | 64.0k | 2.5k | $0.051 | 8.2 | 3.6 | 95% |
| sonnet | yoga-skip | 5 | 13 | 6.5k | 39.7k | 4.5k | $0.079 | 5.2 | 3.0 | 86% |
| haiku [r4-haiku.txt] | cafe-late | 3 | 25 | 13.5k | 225.1k | 9.3k | $0.480 | 12.7 | 8.0 | 94% |
| sonnet [r4-sonnet.txt] | todo-steps | 3 | 23 | 9.4k | 113.8k | 6.1k | $0.122 | 11.3 | 7.0 | 92% |

**Where the USD goes**

| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |
|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 23 | 4% | 43% | 14% | 35% | 4% | 2% | 2% |
| opus | ALL | 9 | 8% | 30% | 11% | 49% | 2% | 0% | 0% |
| sonnet | ALL | 39 | 14% | 48% | 16% | 17% | 6% | 2% | 13% |
| haiku [r4-haiku.txt] | ALL | 3 | 4% | 46% | 8% | 38% | 4% | 0% | 0% |
| sonnet [r4-sonnet.txt] | ALL | 3 | 5% | 33% | 8% | 52% | 3% | 0% | 0% |
| haiku | tip | 1 | 13% | 37% | 26% | 14% | 10% | 0% | 35% |
| sonnet | palette | 1 | 40% | 43% | 10% | 0% | 7% | 3% | 73% |
| sonnet | pomodoro | 1 | 29% | 43% | 20% | 0% | 8% | 0% | 57% |
| sonnet | tip | 1 | 20% | 48% | 17% | 7% | 8% | 4% | 67% |

**Deliveries and subagents**

| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |
|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 23 | 1.4 (149) | 0.1 | 101 / 103 | 0 | 2% | 0.3 |
| opus | ALL | 9 | 1.9 (199) | 0.0 | - | 0 | 0% | 0.0 |
| sonnet | ALL | 39 | 1.3 (158) | 0.2 | 385 / 819 | 0 | 13% | 0.4 |
| haiku [r4-haiku.txt] | ALL | 3 | 3.0 (157) | 0.0 | - | 0 | 0% | 0.0 |
| sonnet [r4-sonnet.txt] | ALL | 3 | 0.0 (-) | 0.0 | - | 0 | 0% | 0.0 |
| haiku | tip | 1 | 0.0 (-) | 3.0 | 101 / 103 | 0 | 35% | 6.0 |
| sonnet | palette | 1 | 0.0 (-) | 2.0 | 171 / 236 | 0 | 73% | 6.0 |
| sonnet | pomodoro | 1 | 0.0 (-) | 2.0 | 762 / 819 | 0 | 57% | 4.0 |
| sonnet | tip | 1 | 0.0 (-) | 3.0 | 276 / 401 | 0 | 67% | 6.0 |

**Waste, tiny turns, cache**

| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |
|---|---|---|---|---|---|---|---|---|
| haiku | 23 | 0.61 (0.26 / 0.17 / 0.04 / 0.13) | 2% | 1.22 (0.65 / 0.13 / 0.43) | 4% | 0.87 | 18% | 0.00 |
| opus | 9 | 0.44 (0.22 / 0.22 / 0.00 / 0.00) | 0% | 1.11 (0.33 / 0.56 / 0.22) | 2% | 1.22 | 29% | 0.00 |
| sonnet | 39 | 0.46 (0.23 / 0.13 / 0.05 / 0.05) | 2% | 1.62 (0.90 / 0.31 / 0.41) | 6% | 0.74 | 18% | 0.00 |
| haiku [r4-haiku.txt] | 3 | 1.33 (0.33 / 0.00 / 0.33 / 0.67) | 0% | 1.33 (0.33 / 0.67 / 0.33) | 4% | 2.00 | 24% | 0.00 |
| sonnet [r4-sonnet.txt] | 3 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 1.00 (1.00 / 0.00 / 0.00) | 3% | 0.33 | 5% | 0.00 |

### round 5

Folders: 181917 (sonnet; bakery; 5); 182137 (sonnet; todo-steps; 5); 183553 (sonnet; portfolio; 5); 183816 (sonnet; cafe-late; 5); 184122 (sonnet; dice; 3); 184211 (sonnet; veto,yoga-skip; 4); 184352 (sonnet; tip; 1); 184445 (haiku; todo-steps,bakery; 6); 184944 (haiku; dice,yoga-skip; 4)

| model | scenario | runs | uncached | c.write | c.read | output | USD | API turns | console calls | c.read % |
|---|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 24 | 13.2k | 198.6k | 9.7k | $0.424 | 12.0 | 6.0 | 94% |
| sonnet | ALL | 28 | 17 | 6.7k | 69.0k | 4.6k | $0.091 | 7.5 | 5.1 | 91% |
| haiku | bakery | 3 | 25 | 18.7k | 181.8k | 12.6k | $0.425 | 12.7 | 8.0 | 91% |
| haiku | dice | 2 | 10 | 3.2k | 63.6k | 2.2k | $0.120 | 5.0 | 4.0 | 95% |
| haiku | todo-steps | 3 | 39 | 18.2k | 373.6k | 13.9k | $0.716 | 19.3 | 6.7 | 95% |
| haiku | yoga-skip | 2 | 14 | 7.6k | 96.1k | 6.6k | $0.289 | 7.0 | 4.0 | 93% |
| sonnet | bakery | 5 | 18 | 8.6k | 50.8k | 5.2k | $0.097 | 6.6 | 5.2 | 86% |
| sonnet | cafe-late | 5 | 17 | 8.3k | 80.7k | 5.8k | $0.107 | 7.6 | 8.2 | 91% |
| sonnet | dice | 3 | 6 | 1.9k | 21.7k | 1.2k | $0.024 | 3.0 | 1.0 | 92% |
| sonnet | portfolio | 5 | 13 | 4.8k | 43.6k | 4.0k | $0.068 | 5.4 | 3.4 | 90% |
| sonnet | tip | 1 | 30 | 13.2k | 149.9k | 6.0k | $0.255 | 15.0 | 8.0 | 92% |
| sonnet | todo-steps | 5 | 25 | 8.8k | 128.4k | 6.3k | $0.124 | 12.4 | 6.8 | 94% |
| sonnet | veto | 2 | 17 | 2.6k | 56.5k | 1.8k | $0.040 | 7.5 | 3.5 | 96% |
| sonnet | yoga-skip | 2 | 14 | 5.3k | 43.2k | 4.6k | $0.076 | 5.5 | 3.0 | 89% |

**Where the USD goes**

| model | scenario | runs | prefix % | work % | console-only % | console+work % | tiny % | (waste %) | subagents % |
|---|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 3% | 57% | 15% | 21% | 4% | 0% | 8% |
| sonnet | ALL | 28 | 7% | 40% | 16% | 32% | 5% | 1% | 7% |
| haiku | bakery | 3 | 4% | 58% | 32% | 0% | 5% | 0% | 26% |
| sonnet | tip | 1 | 21% | 60% | 16% | 2% | 1% | 0% | 73% |

**Deliveries and subagents**

| model | scenario | runs | [console] per run (avg chars) | [result from] per run | result avg / max chars | capped | subagent USD % | subagent API turns/run |
|---|---|---|---|---|---|---|---|---|
| haiku | ALL | 10 | 1.1 (167) | 0.2 | 1999 / 2106 | 0 | 8% | 0.9 |
| sonnet | ALL | 28 | 1.3 (161) | 0.1 | 598 / 617 | 0 | 7% | 0.3 |
| haiku | bakery | 3 | 2.3 (203) | 0.7 | 1999 / 2106 | 0 | 26% | 3.0 |
| sonnet | tip | 1 | 0.0 (-) | 3.0 | 598 / 617 | 0 | 73% | 7.0 |

**Waste, tiny turns, cache**

| model | runs | waste calls/run (finish / console err / slip / resent) | waste USD % | tiny turns/run (closing / waiting / other) | tiny USD % | big writes/run | big-write USD % | cache misses/run |
|---|---|---|---|---|---|---|---|---|
| haiku | 10 | 0.00 (0.00 / 0.00 / 0.00 / 0.00) | 0% | 1.40 (0.90 / 0.50 / 0.00) | 4% | 0.90 | 14% | 0.00 |
| sonnet | 28 | 0.25 (0.11 / 0.04 / 0.11 / 0.00) | 1% | 1.64 (0.93 / 0.57 / 0.14) | 5% | 0.75 | 17% | 0.00 |

## 7. Reproduce

```
npm run eval:subagents -- --tokens evals/.runs/20261031-173331          # one folder: writes tokens.json and tokens.md there
npm run eval:subagents -- --tokens evals/.runs/20261031-181917,evals/.runs/20261031-182137   # combined summary on stdout
```

The round blocks above are `renderTotalsTable`, `renderSplitTable`, `renderDeliveryTable` and `renderWasteTable` of `tokens-folder.ts` over the folders of each round in the table of section 1. Folders of a run that is still going (no `results.json` yet) are skipped with a message.
