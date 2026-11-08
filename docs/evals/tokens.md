# Token efficiency: plan, measurements and conclusions (2026-10-31)

Five studies merged into one file on 2026-11-04 (they were `token-plan.md`, `tokens-d1.md`, `tokens-stored.md`, `tokens-ab.md` and `tokens-cadence.md`; every number and conclusion is kept, only headings and cross-references were renumbered). The summary is in [final.md](final.md), section 3.

| section | was | what it answers |
|---|---|---|
| 1 | token-plan.md | the directions D1 to D9, the tooling and the targets |
| 2 | tokens-d1.md | D1: fixed per-request overhead of the console (live, Haiku, 10 runs) |
| 3 | tokens-stored.md | D2, D5, D6, D8, D9 from the 237 stored runs of the baseline and rounds 2 to 5 |
| 4 | tokens-ab.md | D3, D4, D7: console vs plain, old vs new note, window share (live, 34 runs) |
| 5 | tokens-cadence.md | lever 1 of section 4: two milestone-cadence wordings (live, 10 runs) |
| A | tokens-stored.md section 6 | per-round token tables of the stored runs |

## 1. Token efficiency: what we measure and how (2026-10-31)

The user: "test token efficiency and all of that, in all round directions". Token cost is a top priority for this project (Max plan: the real cost is the share of the 5-hour and 7-day windows). This plan lists every direction and how each is measured. The evidence is in sections 2 to 5 below; the summary is in docs/evals/final.md.

### Metrics (per run and per turn, from the CLI's stream-json usage events)
- input uncached, cache write, cache read, output tokens; API turns; `costUsd` from the CLI's result event.
- Window share: the delta of the `usage_snapshots` rows (5h, 7d) around a run, where the snapshots exist.
- "Tokens" in earlier reports = input-side sum (uncached + cache write + cache read), mostly cache reads. Always show the split from now on: cache reads are ~10x cheaper than uncached input, output is the expensive part.

### Directions
| # | Direction | Question | Method |
|---|---|---|---|
| D1 | Fixed overhead per request | What does the console add to every API call (note + 6 tool schemas + MCP init)? | Re-measure the research's Part 1 table with the current note and tools: one trivial prompt, console on vs off, Haiku; cached and uncached. |
| D2 | Per-tool-call cost | What does each `milestones` tick, `request`, `finish`, `spawn`, `message` cost (call + reply + the extra API turn it causes)? | From stored transcripts: tokens of the turn containing the call minus the same turn without it; the reply sizes. |
| D3 | Per-task overhead, console vs plain Claude | On the same task, how much more does an orchestrated run cost than a bare `claude` run with no console MCP and no note? | Live A/B: 3 scenarios (todo-steps, bakery, dice) x Sonnet x 3 runs x {console, plain}; Haiku on todo-steps and dice x 2. Same simulated user (plain mode answers in chat). Compare uncached/cached/output/USD and app-works. |
| D4 | Old note vs new note | The progressive-milestone note measured +24% input-side on todo-steps; what is it in uncached + output + USD, and on tasks without steps? | Live A/B: todo-steps and dice x Sonnet x 3 runs with `CONSOLE_PROTOCOL_VARIANT_FILE` = the old note vs the default. |
| D5 | Cache efficiency | What share of input is cache read? What breaks the cache (`[console]` notices, result deliveries, user messages mid-turn)? | From stored runs of rounds 2-5: per-turn cache write vs read; count turns whose cache write > 2k. |
| D6 | Delivery sizes | `[result from]` sizes vs the 8,000-char cap, `[console]` notices, the subagent note, the finish reply. | From stored transcripts; averages and maxima. |
| D7 | Model comparison | Haiku vs Sonnet vs Opus per task: tokens, USD, wall time, window share, and reliability from the same runs. | Rounds 4-5 data plus the A/B above. |
| D8 | Waste | How much goes to refused `finish` retries, re-asks, error resends, tool-JSON slips, status-line "tiny turns", idle wake-ups? | From stored transcripts: classify turns; sum their tokens; before vs after the round-4 fixes (finish auto-close, options wording). |
| D9 | Subagent economics | Spawn overhead (subagent system prompt + MCP-less init) vs doing the work inline; Haiku vs Sonnet workers. | tip/palette/pomodoro runs: orchestrator vs worker split; a plain inline run of the same task for comparison. |

### Tooling
- `evals/subagents/tokens.ts` + `--tokens DIR[,DIR...]` on the eval CLI: per-run and per-turn accounting over stored run folders, a markdown table and a JSON file next to the results. Pure, tested.
- Harness `--plain`: run the same scenario with no console MCP and no protocol note (the agent is a bare `claude` process on the isolated server; the simulated user answers questions in chat). Scores app-works, tokens and time only.
- Live runs go through the usage guard as before (pause above 0.70 / 0.75 of the windows).

### Targets
- Fixed overhead per request <= 1,000 input tokens (cached after the first call).
- Console overhead per task (D3) <= 25% of the plain run's USD on Sonnet; subagent delivery never truncated in practice (D6).
- No waste category (D8) above 5% of a run's tokens after the round-4 fixes.

## 2. D1: fixed per-request overhead of the console (2026-10-31)

Re-measure of the research's Part 1 (docs/research/mcp-overhead.md) with the current console tools and protocol note. Plan: section 1, direction D1. No repo code and no docs/research file was changed; the dev server (4318/5173) and the data dir were not touched. Raw stream-json output, the run script and the parser are in the session scratchpad (`...\scratchpad\d1\`), not in the repo.

Token numbers are the input-side usage the API reports: `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` ("sum"). Output was 4 tokens in every run (from `result.usage`).

### Setup

- CLI 2.1.285 (same version as 2026-10-29), Windows 11, Max subscription, model `claude-haiku-5-5` (explicit id). The `[claude-code:unrecognized_model]` stderr line is ignored.
- Prompt "Reply with just: OK", sent as one stream-json user message on stdin, as the server does.
- Flags mirror `buildLaunch` (server/src/agent/launch.ts) and the manager's settings and MCP wiring for a top-level agent in the default bypassPermissions mode: `-p --input-format stream-json --output-format stream-json --verbose --replay-user-messages --include-partial-messages --strict-mcp-config --model claude-haiku-5-5 --permission-mode bypassPermissions --session-id <uuid> --tools Read,Write,Edit,Bash,Glob,Grep --exclude-dynamic-system-prompt-sections --settings <read-guard hook>`, plus `--mcp-config` and `--allowedTools mcp__console` where a console server is attached.
- Env: every CLAUDE* / ANTHROPIC* variable removed (case-insensitive), no API key, no `--bare`; then `ENABLE_TOOL_SEARCH=false`, `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1`, `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`, `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1`, `CLAUDE_CODE_AUTO_COMPACT_WINDOW=300000`.
- The console MCP server is `console-mcp/dist/index.js` with fake AGENT_ID, CONSOLE_URL and AGENT_TOKEN. Listing tools is local, so no console call happens.

Conditions (2 runs each, run 2 = warm cache):

| Cond. | What it is |
|---|---|
| A | Lean, no MCP config, no appended note |
| B | A + console MCP (top-level mode: 6 tools) |
| C | B + `--append-system-prompt` = PROTOCOL_NOTE (protocol.ts, default, 109 words, 660 chars) |
| D | Subagent note (subagent.ts, 317 chars, parent name "orchestrator") + MCP in subagent mode (CONSOLE_SUBAGENT=1, 0 tools). Requested config; the server does not launch this in bypass mode |
| S | Subagent note, no MCP at all. This is what the server launches for a subagent in the default bypass mode (writeMcpConfig returns null) |

### Results

| Run | Config | Tools in init (of which MCP) | Run 1: input / cache_creation / cache_read = sum | Run 2: input / cache_creation / cache_read = sum | Run 2 cost (USD) |
|---|---|---|---|---|---|
| A | lean, no MCP, no note | 6 (0) | 2 / 10811 / 0 = **10813** | 2 / 0 / 10811 = **10813** | 0.00552 |
| B | A + console MCP, 6 tools eager | 12 (6) | 2 / 11543 / 0 = **11545** | 2 / 0 / 11543 = **11545** | 0.00588 |
| C | B + protocol note | 12 (6) | 2 / 11757 / 0 = **11759** | 2 / 0 / 11757 = **11759** | 0.00599 |
| D | subagent note + subagent-mode MCP (0 tools) | 6 (0) | 2 / 1575 / 9337 = **10914** | 2 / 0 / 10912 = **10914** | 0.00557 |
| S | subagent note, no MCP (server default) | 6 (0) | 2 / 0 / 10912 = **10914** | 2 / 0 / 10912 = **10914** | 0.00557 |

Notes on the cold column: run 1 of A, B and C wrote a new 1-hour cache entry (cache_creation about 10.8K to 11.8K, cost about $0.11 each). D1 was partly cold (it shares the prefix of A). S1 and S2 both read a prefix that D had already cached. The sums are identical whether the prefix was written or read, so the per-request size is deterministic.

Built-in tools in init: Bash, Edit, Glob, Grep, Read, Write. MCP tools: finish, handoff_note, message, milestones, request, spawn (top-level); none in subagent mode.

### Deltas (sums, steady state)

| Component | Delta (tokens) | Basis |
|---|---|---|
| MCP server init with no tools | 0 | D2 vs S2 (identical prompts) |
| 6 console tool schemas, eager | **+732** | B2 - A2 (about 122 per tool). Eager because ENABLE_TOOL_SEARCH=false, as the server sets it |
| Protocol note (109 words, 660 chars) | **+214** | C2 - B2 (about 0.32 tokens per char) |
| **Console overhead per top-level request** | **+946** | C2 - A2 (MCP init + schemas + note) |
| Subagent note, no console tools | +101 | S2 - A2 (317 chars). D2 - A2 is also +101 |
| Top-level agent vs subagent, per request | +845 | C2 - S2 |

USD, run 2 (warm): A 0.00552, B 0.00588 (+6.6%), C 0.00599 (+8.6% vs A), S 0.00557 (+0.9% vs A). Cold run 1: A 0.108, B 0.116, C 0.118, which is the 1-hour cache write.

### Compared with 2026-10-29

Same CLI version, different model. Absolute sums are not comparable across the two (the research used `claude-haiku-4-5-20251001`).

| Item | 2026-10-29 (Haiku 4.5) | 2026-10-31 (Haiku 5.5) | Comment |
|---|---|---|---|
| Lean baseline, no MCP | 9005 (config I, ToolSearch in tools, tool search on) | 10813 (A) | +1808 (+20%). Model and tool set both changed; not separable here |
| Our 6 tools, tool search on | +55 (names only) | n/a | Deferred names only; not the current setting |
| Our 6 tools, eager | +1454 (verbose set, confounded) | +732 (current set) | The research's estimate was 1.5 to 2K for the verbose set; the current set is about half that |
| Protocol note | not measured (old 90-word note) | +214 (109 words) | New measurement |
| Subagent note / config | not measured | +101 | New measurement |

### Target

Target: fixed overhead per request <= 1,000 input tokens (cached after the first call). **Holds: 946 tokens** (732 for the schemas, 214 for the note, 0 for MCP init), with a margin of 54 tokens. The first call writes these tokens to the cache; later calls read them.

The margin is thin. At about 0.32 tokens per character, the note can grow by roughly 170 characters before the target fails, and each added tool costs about 120 tokens.

### Caveats

- One trivial prompt, one request per run. The console delta is per request; a multi-request turn repeats the same prefix from cache.
- Schemas are counted eager (ENABLE_TOOL_SEARCH=false, as the server sets it). With tool search on, the 6 tools would cost only their names plus an extra ToolSearch turn (see the research, section 2.1).
- The role prompt of a real orchestrator is not included (C is the protocol note alone). Any role prompt adds tokens on top of C.
- The subagent parent name "orchestrator" is the seeded default agent's name; a different name changes a few tokens at most.
- The read-guard hook in `--settings` was included to mirror the server. It adds no prompt tokens because no Read call was made.
- The protocol note is the default constant (no CONSOLE_PROTOCOL_VARIANT_FILE). Its text was taken from server/src/console/protocol.ts at HEAD (109 words, checked by the script).
- Ten `claude` runs in total, within the about-20-runs limit for live CLI tests in CLAUDE.md.

## 2b. D1 re-measured (2026-11-08)

The D1 procedure of section 2 repeated on the current tree (efficiency-plan task M1). No repo code was changed. Raw stream-json, the run script, the exact args and the prompt texts are in the session scratchpad (`...\scratchpad\d1\`), not in the repo. Sums are `input + cache_creation + cache_read`; output was 4 tokens in every run except A1 (87, thinking).

Setup as in section 2 with these differences: CLI 2.1.285, model `claude-haiku-5-5`, `--tools` is now `Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch`; the top-level settings file holds the read-guard (PreToolUse) and finish-stop (PostToolUse) hooks, the worker's only the read guard. The flags of `buildLaunch` were mirrored in the script by hand (launch.ts in the working tree held another process's unfinished edit and did not parse; HEAD's version was mirrored). Console MCP: `console-mcp/dist/index.js`, fake env, `--strict-mcp-config --allowedTools mcp__console`. Conditions: A lean, no MCP, no note; B = A + console MCP (top-level, 7 tools); C1 = B + PROTOCOL_NOTE (654 chars, 110 words); C2 = B + orchestrator playbook + PROTOCOL_NOTE (2084 chars, 368 words; the real order, role prompt then note); S = worker, `subagentPrompt('', 'orchestrator')` (357 chars) + MCP with `CONSOLE_SUBAGENT=1`. 2 runs each, run 2 = warm cache. Live runs used: 10.

### Results

| Run | Config | Tools in init (of which MCP) | Run 1: input / cache_creation / cache_read = sum | Run 2: input / cache_creation / cache_read = sum | Run 2 cost (USD) |
|---|---|---|---|---|---|
| A | lean, no MCP, no note | 8 (0) | 2 / 12391 / 0 = **12393** | 2 / 0 / 12391 = **12393** | 0.00257 |
| B | A + console MCP, 7 tools eager | 15 (7) | 2 / 13398 / 0 = **13400** | 2 / 0 / 13398 = **13400** | 0.00277 |
| C1 | B + protocol note | 15 (7) | 2 / 13611 / 0 = **13613** | 2 / 0 / 13611 = **13613** | 0.00281 |
| C2 | B + playbook + protocol note (orchestrator) | 15 (7) | 2 / 2158 / 11865 = **14025** | 2 / 0 / 14023 = **14025** | 0.00289 |
| S | worker: subagent note + MCP in subagent mode | 10 (2) | 2 / 12795 / 0 = **12797** | 2 / 0 / 12795 = **12797** | 0.00265 |

Built-in tools in init: Bash, Edit, Glob, Grep, Read, WebFetch, WebSearch, Write. MCP tools, top-level: board, finish, handoff_note, message, request, spawn, team. MCP tools, worker: board, request. C2 run 1 was partly cold (it read the prefix cached by B and wrote 2158 new tokens); sums are the same whether written or read.

### Deltas (sums, steady state)

| Component | 2026-11-08 | 2026-10-31 | Basis |
|---|---|---|---|
| Console tool schemas, eager | **+1007** (7 tools, about 144 each) | +732 (6 tools, about 122 each) | B2 - A2 |
| Protocol note | **+213** (654 chars) | +214 (660 chars) | C1 - B1 |
| Orchestrator playbook (role prompt) | **+412** (1428 chars) | not measured | C2 - C1 |
| **Orchestrator prefix, note only** | **+1220** | +946 | C1 - A |
| **Orchestrator prefix, note + playbook (what an orchestrator gets)** | **+1632** | n/a | C2 - A |
| Worker: 2 tools + subagent note (357 chars) | **+404** | +101 (note only, 0 tools) | S - A. The note is about 117 tokens at 0.33 per char, so the 2 worker tools (board, request) are about 290; not measured separately |
| Lean baseline A | 12393 | 10813 | +1580; WebSearch and WebFetch were added to the tool list (about +250 per docs/workers-spec.md), the rest was not isolated |

Run 2 cost (USD): A 0.00257, B 0.00277 (+7.8%), C1 0.00281 (+9.3%), C2 0.00289 (+12.5%), S 0.00265 (+3.1%). These are about half the 2026-10-31 values for the same token counts, so the per-token price or cache billing differs from that day; compare the token columns, not the USD columns, across the two sections.

### Target

Target: fixed overhead per request <= 1,000 input tokens. **No longer holds.** The orchestrator prefix is 1220 tokens with the note alone (misses by 220, 22%) and 1632 with the playbook (misses by 632). The seventh tool (`board` replaced `milestones`, `team` was added) took the schemas from 732 to 1007 (+275, +38%), which alone exceeds 1,000; the note is unchanged in size. A worker pays 404, within the target.

### Caveats

- One trivial prompt and one request per run; a multi-request turn repeats the same prefix from cache. Schemas are counted eager (ENABLE_TOOL_SEARCH=false, as the server sets it).
- The playbook is counted as the orchestrator's role prompt; a user-typed role prompt replaces it and costs its own size.
- The parent name in the worker note is "orchestrator". The worker was measured with `CONSOLE_SUBAGENT=1` and no `CONSOLE_APPROVE`.
- Two earlier script launches failed before any request was sent (a stdin line-ending bug of mine, no output, no API call) and are not counted.

### Playbook with the cycle 2 lines (2026-11-08, builder T-C)

The orchestrator playbook after docs/cycle2-plan.md T-C: the always-on team-size rule (30 words) and the two optional lines (`textFirstChecks`, 18 words; `teamShapes`, 10 words). Measured as the difference of a trivial `claude -p` run with `--append-system-prompt <playbook>`, `claude-haiku-5-5`, `--tools ""`, `--strict-mcp-config`, `--setting-sources ""`, CLAUDE*/ANTHROPIC* stripped, one run each (3 live runs). Sums are `input + cache_creation + cache_read`; the prefix without any playbook was not run, so only the differences between rows are meaningful.

| Playbook | Chars | Run sum | Delta vs old | Playbook tokens (old = 412 from C2 - C1 above) |
|---|---|---|---|---|
| Old (HEAD before T-C) | 1428 | 10587 | 0 | 412 |
| New, default options (team-size rule) | 1591 | 10635 | +48 | about 460 |
| New, `textFirstChecks` and `teamShapes` on | 1743 | 10685 | +98 | about 510 |

The always-on rule costs 48 tokens (0.29 per character), so an orchestrator on defaults pays about 460 playbook tokens per call instead of 412 (about +12%); both optional lines together add 50 more. The 412 baseline came from a different harness (MCP, protocol note) so the 460 and 510 are the baseline plus the measured delta. A single run per row has a few tokens of noise (the cached portion was identical, 3396, in all three runs).

## 3. Token accounting of the stored eval runs (2026-10-31)

Plan: section 1, directions D2, D5, D6, D8, D9, measured on what the harness already stored. No agent was run for this. Tool: `npm run eval:subagents -- --tokens DIR[,DIR...]` (`evals/subagents/tokens.ts` is the pure accounting, `tokens-folder.ts` the disk access and tables, tests in `tokens.test.ts` and `tokens-folder.test.ts`). It writes `tokens.json` and `tokens.md` into every folder it reads and prints the combined summary; the per-round tables in appendix A are its output, grouped by round.

### 3.1 What data existed, and what was added

- **Per CLI result: stored.** Every transcript has `turn_end` items with `usage` (input, cacheCreation, cacheRead, output) and `costUsd`. One `turn_end` covers all API calls of one user message, so it is a per-turn figure, not a per-API-call one.
- **Per API call: NOT in the per-run folders.** It is only in the CLI's own stream-json log, which the console server keeps in the round folder, `<round>/data/logs/<agentId>/<sessionId>.jsonl` (shared by all runs of the round; present in all 57 folders). Two traps when reading it: the `assistant` events carry a stale `output_tokens` (the count at block start, e.g. 24 for a call that ends at 544), the final count is in the stream `message_delta`; and one API call is spread over several `assistant` events with the same `message.id`. `parseCliLog` handles both.
- **Added to the harness** (`run.ts`, 3 lines): after the transcripts are written, each agent's log is copied to `<run>/transcripts/<agent>.cli.jsonl` with the per-character stream deltas dropped (`slimCliLog`, about 10% of the size, everything the accounting needs stays). A run folder is now self-contained; `--tokens` prefers that copy and falls back to the round-level log, then to the transcript alone (totals and call counts, no per-call buckets). Old rounds are read from `data/logs`.
- **Check.** Over all 329 agents of the 237 stored runs (2,206 API calls) the per-call sums equal the transcripts' `turn_end` sums exactly (0 mismatches), and equal the harness' `tokensTotal` (0.00%). No agent needed the transcript fallback. Window shares (`usage_snapshots` deltas) were not computed.

#### How to read the numbers

- Tokens: uncached input, cache write, cache read, output, as the API reports them. "Tokens" in the older reports are uncached + write + read.
- USD is the CLI's `costUsd`, split over API calls by list price scaled to the CLI total (prices fitted to the stored costs, see `LIST_PRICES`: Sonnet 5.5 $2 / $4 / $0.20 / $10 per million for uncached / cache write / cache read / output, Opus 5.5 $4 / $8 / $0.20 / $20, Haiku 5.5 $5 / $10 / $0.50 / $25; Sonnet and Opus fit the CLI costs exactly).
- **Haiku caveat.** The CLI prices Haiku 5.5 like an expensive model (CLAUDE.md: it does not recognise the id; the fitted prices are 2.5x Sonnet's, and in some folders the CLI's cost is up to 1.8x above even that) and Haiku's tokenizer counts the same prefix about 1.7x higher (first call 11.8k tokens against 6.9k for Sonnet). Haiku USD and token figures are therefore the CLI's estimates, not what the Max plan's windows charge. D7 (window share) has to settle that.
- **A call "owns" what it adds.** The API bills the cache write of a call's output and tool results on the NEXT call. The buckets (prefix, console-only, console+work, tiny, work) give each call its own reads, its output and the write of what it added, so they add up to the agent's usage and USD exactly (tested). The first call of a session is split: its input side is the fixed "prefix" (system prompt, tool schemas, protocol note, first prompt), the rest is its own.
- console-only = an API call whose tool uses were all console calls (the extra turn the console causes by itself); console+work = a call that mixed a console call with other tools (milestone tick next to a `Write`); tiny = an answer under 150 output tokens with no tool call (closing line after `finish`, "waiting" line after `spawn`/`request`, other); waste = a call whose every tool use was an `error:` reply, a `<tool_use_error>`, a refused `finish` or a repeat of an earlier successful console call.
- Evals ran back to back, so the shared cache prefix was warm for 92% of the orchestrators' first calls (see D5). Real first tasks after an idle hour cost more than the numbers below.

#### Rounds and folders

| Round | Folders (`evals/.runs/20261031-...`) | Source |
|---|---|---|
| baseline | 133752 (Haiku x10), 134234 (Sonnet x5); variants 134440, 134601 (Haiku v1, v2), 134724 (Sonnet v1) | `baseline-subagents.md` |
| round 2 | 140052, 140358, 140914 (Haiku x25), 140120 (Sonnet x14), 140714 (Opus x4); variants 141232, 141345, 141553 | `round2-haiku.md`, `round2-sonnet-opus.md` |
| round 3 | 144521, 145717 (Haiku x24), 145140, 150047 (Sonnet x16), 144512, 144737, 144852, 145055, 145307, 145340, 145457, 145705, 150003, 150138 (Opus x10); variant 150255 | `round3-haiku-sonnet.md`, `round3-opus.md` |
| round 4 | 154352, 173331, 173754, 174050, 174350 (Sonnet x39), 174526, 174958, 175237, 175519 (Haiku x23), 154346, 154526, 154658, 173345, 173516, 173552, 173646, 173827, 173951 (Opus x9); variants 175849, 180058 | `round4-haiku-sonnet.md`, `round4-opus.md` |
| round 5 (partial, no report yet) | 181917, 182137, 183553, 183816, 184122, 184211, 184352 (Sonnet x28), 184445, 184944 (Haiku x10): run after "Finish closes all open milestones" and the round-4 protocol note | the r5 driver logs |

Variant runs (a protocol-note variant file) are listed as separate rows `model [file]` and left out of every pooled figure below. Default-note runs: 217; variant runs: 20.

### 3.2 Headline numbers per model (default note, per task)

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

### 3.3 Findings per direction

**D2, per-tool cost (Sonnet, rounds 4-5, n=67, $0.093 a task).** A console call is tiny in tokens: 1,473 characters of call arguments a task (about 420 output tokens, $0.006) and replies of 6 to 84 characters on average (milestones 64, request 15, spawn 84, finish 80, message 6). What costs is the API call it causes when nothing else is in that call, because that call re-reads the whole context. `milestones`: 1.9 calls and 0.93 console-only calls a task, $0.0081 per console-only call (7.4k tokens read, 434 output because `request` calls ride along), $0.0075 a task (8.0%). `finish`: 1.25 calls (727 characters each, about 330 output tokens), 1.24 console-only calls at $0.0070 (10.8k tokens read), $0.0087 a task (9.3%); 17 of its 84 calls were refused or malformed. `request`: 1.48 calls in 0.79 API calls, 0.70 console-only at $0.0063, $0.0044 (4.7%). `spawn`: 0.15 a task, but $0.018 per console-only call (923 characters of task text). `message`: 0.03 a task. Altogether the console-only calls are 2.2 a task and 16% of the USD; add the 1.6 tiny answers (6%) and the console costs a Sonnet task about a fifth of its USD in turns the model would not take without it (the plan's target for D3 is 25%; the live A/B has to confirm). Haiku pays the same turns at about 3.7x the price per turn ($0.030 per `milestones`-only call, $0.026 per `finish`-only call). The new progressive-milestone note (round 5) shows the price of a tick: Sonnet todo-steps went from 3.4 to 6.8 `milestones` calls, from 9.4 to 12.4 API turns and from $0.100 to $0.124 (about $0.007 per extra tick).

**D5, cache efficiency (default runs, rounds 2-5).** Cache reads are 90.5% of the input side for Sonnet, 94.4% for Haiku, 88.0% for Opus, and uncached input is 2 tokens a call. **None of the 2,206 calls lost its cache prefix** (a call whose read fell below half of the previous call's cached context: 0 for every model). Calls that wrote more than 2,000 tokens after the first call: 0.66 a task for Sonnet over rounds 2-5 (0.77 Haiku, 1.00 Opus; in rounds 4-5 they are 17-18% of Sonnet's USD); in 57 of 64 Sonnet cases the write is the previous call's own output (a `Write` of a file), in 0 cases a tool result, in 0 a `[console]` notice or `[result from]` delivery, 7 unexplained. Injected messages are appended after the cached prefix and written once, they break nothing; the cost is one write of their size, and they are small (D6). The fixed prefix is the real cache lever: 92% of the orchestrators' first calls (146 of 159) read an already cached prefix (7.6k read, 1.0k written, $0.0051 for Sonnet) because the runs followed each other; a cold first call writes the whole 6.9k tokens, $0.028 for Sonnet, so the first task of a window costs about $0.022 (+24%) more than the tables show. The prefix is 20% of the cache writes of a Sonnet task even warm.

**D6, delivery sizes.** `[console]` notices: 260, average 155 characters, largest 450. `[result from ...]`: 70 deliveries, average 736 characters, **largest 2,958 (37% of the 8,000 cap), 0 cut**; `[message from ...]`: 12, average 73 characters. A delivery stays in the context and is re-read by every later call: on average 1,313 cache-read tokens per `[result from]` (about $0.0003 on Sonnet), 184 per `[console]` notice, so deliveries cost almost nothing next to the review reads the orchestrator makes afterwards (its `Read` of each worker file brings the same text in again, 3.3k characters for an `app.js`). Replies of the tools: `finish` 80 characters ("ok: you are finished. Reply with one short closing line."), `milestones` 64, `spawn` 84, `request` 15. The protocol note is 660 characters (about 165 tokens, cached) and the subagent note 317. The cap is not a token lever; it never triggered.

**D8, waste (default runs).** Calls whose every tool use failed or repeated cost at most 2.4% of a model's USD in any round (Haiku 2.3% in the baseline; Sonnet 1.6% in round 4, 0.7% in round 5; Haiku 1.8% in round 4, 0.0% in round 5): **below the 5% target in every round**. Refused `finish` calls a task, Sonnet: baseline 1.00, round 2 0.14, round 3 0.13, round 4 0.23 (9 of 39 runs), round 5 0.11 (3 of 28 runs, the first round with "finish closes all open milestones"); console errors (`request` options wording, `message` to a finished worker) 0.00, 0.00, 0.19, 0.13, 0.04; malformed tool JSON (slips) in rounds 3, 4, 5: 0.06, 0.05, 0.11. Round 5 on Haiku: 0 wasted calls in 10 runs. Tiny turns are the category that is not under 5%: 5.4% (round 5) to 5.6% (round 4) of a Sonnet task and 4.2% of Haiku's in round 5, mostly the closing line after `finish` (0.91 a task in rounds 4-5, 12.1k tokens read each, $0.0030 or 3.2%) and the "waiting" line after `spawn`/`request` (0.42 a task, $0.0010). Haiku also spends 2.8 read-only turns (Bash/Read/Glob checks) and 2.5 `Edit` fixes a task against Sonnet's 1.0 and 1.4; those read-only turns are 16% of Haiku's USD (6% of Sonnet's).

**D9, subagent economics (34 spawn runs: Sonnet orchestrators 12, Haiku 17, Opus 5).** A Sonnet orchestrator that spawns costs $0.212 and 154k tokens a task, against $0.09 to $0.11 for the non-spawn app builds (no equal task was stored, so this is the nearest comparison, not a controlled one): orchestrator $0.072 (96k tokens), 2.3 workers $0.140 (58k tokens, 66% of the USD). The 28 workers of those runs cost $0.060 and 24.9k tokens each for 1.3k tokens of output: the rest is the worker's own prefix (first call 9.7k tokens, $0.0164) and its 2.3 calls re-reading it. By worker model over all 71 workers: Sonnet workers (34) $0.050, 22.2k tokens, 3.0k output, first call 6.5k tokens; Haiku workers (37) $0.112, 30.2k tokens, 1.8k output, first call 11.2k tokens (CLI estimate, caveat in section 3.1). On the orchestrator side a Sonnet-led spawn run adds the `spawn` call ($0.015, about 920 characters of task text), 3.2 console-only `milestones` calls ($0.0235, 23.6k tokens: the orchestrator ticks while it waits) and the review turns ($0.022, 29.6k tokens). Writing the same pieces inline would cost the orchestrator about $0.045 (3.0k output tokens at output plus cache-write price plus a few re-reads) against $0.140 for the workers: spawning these small pieces costs about $0.10 (45%) and 40k tokens more than doing them inline, in exchange for wall time that this accounting does not measure. Opus orchestrators that spawn Opus-priced workers are the extreme: one yoga-skip run spent $1.50 in its worker alone.

### 3.4 The three biggest token sinks, ranked by tokens saved per task

| # | Sink | Saved per affected task | Suggestion |
|---|---|---|---|
| 1 | Haiku as the working model: 2.1x the tokens and 3.2x the CLI cost of Sonnet on the same nine scenarios (173.5k against 81.0k tokens, $0.343 against $0.107); its workers cost $0.112 against $0.050 | about 92k tokens (-53%) and $0.24 (-69%) per Haiku-led task; about 8k tokens and $0.06 per Haiku worker replaced by a Sonnet worker (30.2k against 22.2k tokens) | Product: default orchestrator and default `spawn` model to Sonnet; keep Haiku for the cheap live-test runs only if D7's window share shows it is cheaper there. Haiku needs more turns (10.2 against 7.7), more output and 2.8 read-only check turns a task, and its prefix counts 1.7x more tokens. CLAUDE.md says live tests use Haiku to save budget: by the CLI's own cost that is the expensive choice. Confirm with window deltas before acting on the USD figure. |
| 2 | Spawning small pieces: a Sonnet spawn task costs $0.212 and 154k tokens, workers 66% of it, each worker 25k tokens for about 1.3k to 3.0k output | about 40k tokens and $0.10 per spawn task when the work is done inline instead (spawn runs are 34 of 217 here) | Prompt (protocol note): "`spawn` only for pieces that are each at least about 150 lines or run long; write small files yourself." Product: let `spawn` (and `request`) carry `completed: n`, so the tick rides on a call the orchestrator makes anyway instead of 3.2 console-only tick calls (23.6k tokens, $0.0235) while it waits. |
| 3 | Console-only calls on every task: the `finish` handshake (one console-only call plus the closing line, 24.8k tokens, $0.0117, 12.5% of a Sonnet task) and `milestones` calls that sit alone in an API call (0.93 a task, 7.3k tokens, $0.0075) | closing line alone 11.1k tokens and $0.0030 (3.2%; Haiku 15.2k and $0.0093); ticks up to 6k tokens and $0.006 per ordinary task, 24k tokens and $0.029 per spawn task | Product: end the agent's turn right after an accepted `finish` (a PostToolUse hook that returns `continue: false`, or the server stopping the process) and show `finish.outcome` as the closing message; a live run has to confirm the hook stops the loop. Prompt: "put the `milestones` call in the same message as the next file or `spawn` call, never alone". Neither changes what the user sees. |

Not a sink, checked: `[result from]` and `[console]` deliveries (D6, at most about 750 tokens each), cache breaks (D5, none), refused `finish` retries (D8, 0.1 a task after the auto-close change), the 8,000-character cap (never reached), file rewrites (0.03 a task).

### 3.5 Not done, and what would change these numbers

- D3 and D4 (console against plain `claude`, old against new note) need live A/B runs; the plan's 25% target for the console's share is only estimated here from turn costs (about a fifth for Sonnet, see D2), not measured. D7 needs the `usage_snapshots` deltas around each run.
- No inline run of the same spawn task is stored, so D9's inline cost is an estimate from output prices.
- Round 5 is partial (38 runs, 9 folders at the time of writing); regenerate with the command in section 3.7 after it completes.
- The shares are of the CLI's USD; for Haiku see the caveat in section 3.1.

### 3.6 Per-round summaries

Moved to appendix A (one block per round, the output of `--tokens` grouped by round).

### 3.7 Reproduce

```
npm run eval:subagents -- --tokens evals/.runs/20261031-173331          # one folder: writes tokens.json and tokens.md there
npm run eval:subagents -- --tokens evals/.runs/20261031-181917,evals/.runs/20261031-182137   # combined summary on stdout
```

The round blocks above are `renderTotalsTable`, `renderSplitTable`, `renderDeliveryTable` and `renderWasteTable` of `tokens-folder.ts` over the folders of each round in the table of section 3.1. Folders of a run that is still going (no `results.json` yet) are skipped with a message.

## 4. Token A/B: console vs plain, old vs new note, Haiku vs Sonnet window share (2026-10-31)

Plan: section 1, directions D3, D4, D7. Stored-run baseline: section 3. No product or harness code was changed. New files: this report, `evals/variants/r3-default.txt` (the old note, see D4) and git-ignored scratch scripts and logs in `evals/.runs/` (`tab-*.sh`, `tab-*.cjs`, `tab-*.log`, `tab-rows.json`, `tab-tables.md`, `tab-blocks.jsonl`).

### 4.0 What was run, and what to trust

Run folders (`evals/.runs/20261031-...`), one harness invocation ("block") each, isolated server on 4982/4983, concurrency 2, bypass mode, default effort. Nothing is listening on 4982/4983 now; the user's 4318/5173 and `data/` were not touched.

| block | folder | what | runs |
|---|---|---|---|
| B1 | 190924 | Sonnet, console, default note, todo-steps + dice x3 | 6 |
| B2 | 191331 | Sonnet, `--plain`, todo-steps + dice x3 | 6 |
| B3 | 191630 | Haiku, console, todo-steps + dice x2 | 4 |
| B4 | 192225 | Haiku, `--plain`, todo-steps + dice x2 | 4 |
| B5 | 192424 | Sonnet, console, bakery x3 | 3 |
| B6 | 192940 | Sonnet, `--plain`, bakery x3 | 3 (not usable, see below) |
| B7 | 193014 | Sonnet, console, OLD note (`--variant evals/variants/r3-default.txt`), todo-steps + dice x3 | 6 |

34 runs, all counted. Token figures are `--tokens` over the seven folders (per-call sums equal the transcripts' `turn_end` sums, harness total vs accounting 0.00%); the tables below are my aggregation of the `tokens.json` and `results.json` files (the built-in summary pools console and plain runs of the same model and scenario into one row, so it was not used for the comparison).

Things that limit what the numbers can say:

1. **n is 3 per Sonnet cell and 2 per Haiku cell.** Run-to-run spread is large (Sonnet console todo-steps $0.120 to $0.232, one run did 22 `Bash` checks, two others 6 and 14). Means and medians are both shown; every ratio below has an error bar of tens of percent.
2. **Bakery cannot be compared (B6).** In `--plain` the harness answers a question only when the last paragraph of the agent's message is a question (`detectChatQuestion`). All three plain Sonnet bakery agents instead sent ONE message with 6 to 8 numbered questions and ended with a statement ("You can reply with short answers, or say 'your call'..."), so the simulated user never replied and the run ended after 8 s with no app (0/3 app-works, $0.0085, 1 API call, 566 output tokens). Their behaviour is still informative: a bare Sonnet asks 6 to 8 questions at once; the console note caps it at 3, one decision each. Harness fix (not made, I was told not to edit it): treat a numbered list of questions followed by an invitation to reply as one ask, or look at the last two paragraphs. The bakery plain cell is excluded from D3 and from the pooled figures.
3. **Cache temperature.** The first console run of the session (dice-1 and todo-steps-1 of B1, started together) found the console prefix cold and wrote 6,985 tokens (about $0.022 more each; $0.0477 for a dice run that otherwise costs $0.022). The plain prefix is the stock Claude Code prefix and was warm for every plain run. A console prefix is cold only for the first task after about five idle minutes; the "warm-only" and median figures remove it, the means keep it.
4. **Code moved under the run.** Other agents merged to the main checkout while the blocks ran (HEAD 091032a when B1 started at 19:09, merges at 19:11 and 19:12, roles default at 19:13 and 4f84d98 at 19:14 before B3, e11428a at 19:27 before the B6 restart; `cli.ts` was in a conflicted state for a few seconds at 19:26, which killed my first B6 attempt before any agent started; I restarted B6 and B7 from `tab-rest.sh`). The product change in that window is the orchestrator role default (`roles.ts`, which the harness overrides with an explicit model); the harness changes are metrics and scoring. No effect on the token numbers is expected.
5. **Usage was shared with the user's other sessions** (see D7): the 5-hour utilisation rose 0.10 in the 20 minutes before B1 without my runs, and 0.02 in the 5 minutes before B6. Window deltas are upper bounds.

### 4.1 Cells

Per run averages. Tokens are API tokens of every agent of the run (workers included). USD is the CLI's `costUsd` (exact for Sonnet; for Haiku 5.5 it prices the model like an expensive one, see section 3.1). "Questions" is the harness metric: for console runs the `request` questions, for plain runs the questions detected in chat. Window column: block delta of the 5-hour fraction over the number of runs in the block (B1 and B2 each cover both scenarios, so the two rows of a block show the same figure; quantum 0.01, see D7).

| model | scenario | condition | n | uncached | cache write | cache read | output | USD | API turns | wall s | app-works | questions | window d5h / runs (block) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet | todo-steps | console | 3 | 34 | 13.2k | 213.8k | 7.7k | $0.1725 | 17.0 | 117 | 3/3 | 0 | +0.03 / 6 (B1) |
| sonnet | todo-steps | plain | 3 | 22 | 8.0k | 98.2k | 5.6k | $0.1083 | 11.0 | 73 | 3/3 | 0 | +0.01 / 6 (B2) |
| sonnet | todo-steps | old note | 3 | 21 | 7.7k | 103.4k | 5.2k | $0.1039 | 10.7 | 61 | 3/3 | 0 | +0.01 / 6 (B7) |
| sonnet | dice | console | 3 | 5 | 3.9k | 17.0k | 1.2k | $0.0310 | 2.7 | 13 | 3/3 | 0 | +0.03 / 6 (B1) |
| sonnet | dice | plain | 3 | 5 | 1.9k | 13.9k | 1.2k | $0.0228 | 2.3 | 13 | 3/3 | 0 | +0.01 / 6 (B2) |
| sonnet | dice | old note | 3 | 6 | 2.0k | 21.5k | 1.1k | $0.0236 | 3.0 | 12 | 3/3 | 0 | +0.01 / 6 (B7) |
| sonnet | bakery | console | 3 | 18 | 6.5k | 54.4k | 5.6k | $0.0928 | 6.7 | 47 | 3/3 | 3.0 (request) | +0.01 / 3 (B5) |
| sonnet | bakery | plain | 3 | 2 | 432 | 5.5k | 566 | $0.0085 | 1.0 | 8 | 0/3 | 0 detected; 6 to 8 asked in one message | n/a (B6, ~$0.025 in all) |
| haiku | todo-steps | console | 2 | 49 | 30.6k | 275.2k | 13.3k | $0.4997 | 24.5 | 211 | 1/2 | 0 | +0.02 / 4 (B3) |
| haiku | todo-steps | plain | 2 | 37 | 14.9k | 311.0k | 11.7k | $0.5960 | 18.5 | 80 | 2/2 | 0 | 0.00 / 4 (B4) |
| haiku | dice | console | 2 | 9 | 2.8k | 56.3k | 1.9k | $0.1039 | 4.5 | 13 | 2/2 | 0 | +0.02 / 4 (B3) |
| haiku | dice | plain | 2 | 6 | 1.9k | 32.7k | 1.5k | $0.0717 | 3.0 | 9 | 2/2 | 0 | 0.00 / 4 (B4) |

Other facts of the cells: all 21 non-bakery Sonnet runs passed app-works; console todo-steps 3/3 `milestones-progressive` (new note), old note 1/3 (runs 1 and 3 ticked only twice); the one Haiku console failure is todo-steps-1 (`app`, 5 workers spawned, 36 API turns, 344 s, $0.73). Haiku console todo-steps spawned workers in both runs (5 and 1); no Sonnet run spawned. First-call input side (the fixed prefix): Sonnet console 6.9k tokens, plain 6.0k (+950, matches D1's 946); Haiku console 11.9k, plain 10.9k (+1.0k) on the tasks that did not spawn.

### 4.2 D3: console against plain

Console / plain ratio of the per-run means (medians in brackets), per scenario and pooled over todo-steps + dice (equal weight per scenario; bakery excluded, section 4.0).

#### Sonnet (n=3 per cell)

| metric | todo-steps | dice | pooled |
|---|---|---|---|
| uncached input | 1.55x (1.60x) | 1.14x (1.50x) | 1.48x (1.58x) |
| cache write | 1.64x (1.85x) | 2.05x (1.09x) | 1.72x (1.71x) |
| cache read | 2.18x (2.26x) | 1.22x (1.28x) | 2.06x (2.14x) |
| **output** | 1.36x (1.49x), **+2,045 tokens** | 0.96x (0.95x), -46 | 1.29x (1.40x), **+1,000 tokens** |
| input side (all three) | 2.14x (2.21x), +120.8k | 1.32x (1.77x), +5.1k | 2.03x (2.16x), +62.9k |
| **USD** | 1.59x (1.73x), **+$0.064** | 1.36x (0.97x), **+$0.008** | **1.55x (1.58x), +$0.036** |
| API turns | 1.55x (1.60x), +6.0 | 1.14x (1.50x), +0.4 | 1.48x (1.58x), +3.1 |
| wall time | 1.59x (2.07x), +43 s | 1.06x, +1 s | 1.51x (1.91x), +22 s |

Pooled USD: console $0.1018 against plain $0.0655 per task (medians $0.0948 against $0.0599). On dice the mean is inflated by the one cold-prefix run; without it (warm runs 2 and 3) dice is $0.0226 against $0.0228 (0.99x). On todo-steps the warm-only mean is worse ($0.1989 against $0.1083, because the 22-`Bash` run is one of the two warm runs), so no "clean" subset removes the todo-steps gap.

#### Haiku (n=2 per cell, so mean = median)

| metric | todo-steps | dice | pooled |
|---|---|---|---|
| uncached input | 1.32x | 1.50x | 1.35x |
| cache write | 2.06x | 1.48x | 1.99x |
| cache read | 0.88x | 1.72x | 0.96x |
| **output** | 1.14x, **+1,649 tokens** | 1.31x, +458 | 1.16x, **+1,053 tokens** |
| input side | 0.94x, -20.0k | 1.71x, +24.5k | 1.01x, +2.2k |
| **USD (CLI estimate)** | 0.84x, **-$0.096** | 1.45x, **+$0.032** | 0.90x, **-$0.032** |
| API turns | 1.32x, +6.0 | 1.50x, +1.5 | 1.35x, +3.7 |
| wall time | 2.64x, +131 s | 1.44x, +4 s | 2.51x, +68 s |

Haiku todo-steps is not a console-versus-plain comparison in the usual sense: with the console the agent spawned workers (5 and 1), and the work then ran in small worker contexts instead of one growing orchestrator context that is re-read each turn. The cheaper run was the one with 1 worker ($0.269); the 5-worker run was the dearest ($0.731). Plain Haiku was steady ($0.597 and $0.595). Only 2 runs per cell: no conclusion beyond "spawning swings Haiku's cost by 2.7x".

#### Where the extra turns come from (mean API turns per run)

| model | scenario | condition | API turns | work-only | console + work | console-only | closing line | "waiting" line | other tiny | `milestones` calls | `finish` | `request` | `spawn` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| sonnet | todo-steps | console | 17.0 | 10.7 | 5.0 | 1.0 | 0.33 | 0 | 0 | 6.0 | 1.0 | 0 | 0 |
| sonnet | todo-steps | plain | 11.0 | 11.0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| sonnet | dice | console | 2.7 | 0.7 | 0.3 | 0.7 | 1.00 | 0 | 0 | 0.7 | 1.0 | 0 | 0 |
| sonnet | dice | plain | 2.3 | 2.3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| sonnet | bakery | console | 6.7 | 1.3 | 0.3 | 2.3 | 0.33 | 1.33 | 1.00 | 1.0 | 1.0 | 3.0 | 0 |
| haiku | todo-steps | console | 24.5 | 16.0 | 0.5 | 4.0 | 1.00 | 3.00 | 0 | 4.0 | 1.0 | 0 | 3.0 |
| haiku | todo-steps | plain | 18.5 | 18.5 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| haiku | dice | console | 4.5 | 1.5 | 1.0 | 1.0 | 1.00 | 0 | 0 | 1.5 | 1.0 | 0 | 0 |
| haiku | dice | plain | 3.0 | 2.5 | 0 | 0 | 0 | 0 | 0.50 | 0 | 0 | 0 | 0 |

("console + work" = a turn that mixes a console call with another tool; "console-only" = a turn whose tool uses were all console calls; "closing line" = the short text answer after an accepted `finish`.)

**Sonnet todo-steps, +6.0 turns (11.0 to 17.0), +$0.064:**
- `milestones` ticks: 6.0 calls a run, but only 1.0 console-only turn (and it is the same turn as the final `finish`: the last tick and `finish` go in one message). The other 5.0 ticks ride on work calls (the "console + work" column), so ticks as such add almost no turns: the note's "in the same message as the next call" behaviour is already what Sonnet does (new note: 5 of 6 ticks ride along; the old note: 1.7 of 2.7).
- `finish`: 1.0 console-only turn (shared with the last tick) + 0.33 closing line. Together the console-only turns and the closing line cost $0.0085 + $0.0012 = **$0.0097 a run (9% of plain)**.
- `request`: none. `[console]` notices: none (no questions on this task).
- The remaining +4.7 turns are work-bearing turns, not console turns: the console runs made **14.0 `Bash` checks a run (6, 22, 14) against 9.7 for plain (13, 7, 9) and 7.0 for the old note (6, 9, 6)**. The scenario says "check each step works before you move to the next", and the new note says "after each step, call [milestones] with the new count before the next": the agent turns every step into its own verify-then-tick turn instead of batching. That is a behavioural effect of the note's cadence, with n=3 it cannot be separated from sampling noise (plain's range alone is 7 to 13), but it is where $0.05 of the $0.064 sits.
- Structural (attributable) overhead, bottom-up: console-only turns + closing $0.0097, tool-call arguments 798 characters (about 200 output tokens) $0.002, the +950-token prefix re-read on 17 turns $0.003: **about $0.015, 14% of plain**. Add $0.022 for the first task after the cache has gone cold.

**Sonnet dice, +0.4 turns, +$0.008 on the mean but -$0.001 warm:** one console-only `finish` turn (0.67) and one closing line (1.00) against plain's separate Write/Bash turns; structural cost $0.0018 + $0.0023 (+ about $0.001 of arguments and prefix) = **about $0.005, 22% of plain**.

**Haiku:** the extra turns are spawn bookkeeping (3.0 `spawn` calls, 3.0 "waiting" lines after them, 3.5 console-only turns) on todo-steps and the finish handshake (1 console-only turn + 1 closing line + tick) on dice.

**Sonnet bakery (console only):** 6.7 turns, $0.0928, 3 questions through `request` (1.33 "waiting" lines after `request`, 3.0 `[console]` replies of 114 characters on average).

#### Target check: console overhead <= 25% of plain USD on Sonnet

- Measured whole-task difference: **+55% (mean) and +58% (median)**, +$0.036 on a $0.066 task. Not met.
- Structural overhead (what the console's own turns, arguments and prefix cost): **+14% todo-steps, +22% dice**, inside the target; but it is a bottom-up estimate. The difference between the two (todo-steps: $0.064 measured against $0.015 structural) is the verification cadence (more `Bash` checks), which the new note's tick cadence appears to cause, plus run-to-run noise.
- Dice (a task without steps): the console is free within noise warm (0.99x; median 0.97x), +36% only through the cold prefix.
- Fixed overhead per request: +950 tokens (Sonnet), +1.0k (Haiku): target <= 1,000 holds.

### 4.3 D4: old note against new note (Sonnet, n=3 each)

Old note = the text of `PROTOCOL_NOTE` at commit 51c55f7, saved as `evals/variants/r3-default.txt` (110 words, "Update it as each step finishes, not at the end"); new note = the current default (D3 console runs). Only the note differs: tool descriptions, `finish` closing open milestones and the rest are the current code in both.

| | todo-steps new | todo-steps old | delta | dice new | dice old | delta |
|---|---|---|---|---|---|---|
| USD mean (median) | $0.1725 ($0.1663) | $0.1039 ($0.0977) | **+$0.0686 (+66%)** (+$0.0686, +70%) | $0.0310 ($0.0233) | $0.0236 ($0.0222) | +$0.0074 (+31%); warm only $0.0226 against $0.0236, **-4%** |
| output tokens | 7,689 | 5,242 | **+2,447 (+47%)** | 1,190 | 1,120 | +70 |
| cache read | 213.8k | 103.4k | +110.4k (2.07x) | 17.0k | 21.5k | -4.5k |
| cache write | 13.2k | 7.7k | +5.5k | 3.9k | 2.0k | +1.9k (cold run) |
| API turns | 17.0 | 10.7 | +6.3 | 2.7 | 3.0 | -0.3 |
| `milestones` calls | 6.0 | 2.7 | +3.3 | 0.7 | 0 | +0.7 |
| `Bash` checks | 14.0 | 7.0 | +7.0 | | | |
| wall s | 117 | 61 | +56 | 13 | 12 | +1 |
| `milestones-progressive` | **3/3** | 1/3 | | n/a | n/a | |
| app-works | 3/3 | 3/3 | | 3/3 | 3/3 | |

- **Progressive ticks cost $0.0686 on todo-steps** (+66%), i.e. $0.021 per extra tick (3.3 more calls) on the means; leaving out the 22-`Bash` outlier run the new note's mean is $0.143 and the delta $0.039 ($0.012 a tick). The stored-data estimate in section 3.3 (about $0.007 per tick) was low: the tick itself is cheap, the cadence it forces (an extra verify-and-tick turn per step) is not.
- The old note on todo-steps costs the same as plain: $0.1039 against $0.1083 (0.96x), 10.7 against 11.0 turns. It also is not progressive: 2 of 3 runs ticked twice, at the start and the end. The new note buys the 3/3 progressive pass (which the milestone view shows live) for roughly +$0.04 to +$0.07 a task with steps.
- **Tasks without steps (dice): no difference.** Warm, new $0.0226 against old $0.0236, same output (1.19k against 1.12k), same finish handshake (1 console-only turn + 1 closing line in both). The cold-prefix run is the whole mean difference.

### 4.4 D7: window share, Haiku against Sonnet

Method: the newest `usage_snapshots` row (5-hour and 7-day fractions, `resetsAt`) read before and after every block, and all rows of each block's data dir. Snapshots exist only when a value changes and the CLI reports **two decimals (0.01 = 1% of the 5-hour window)**; the in-block deltas of the whole matrix sum to 0.08, so a single run (about 0.003) is below the resolution. Per-run deltas are therefore impossible; the table gives block deltas. The windows never approached the pause thresholds: 5-hour 0.36 to 0.46, 7-day 0.66 to 0.67 (resets 18:30Z and 2026-11-04T12:00Z), the guard never paused, every block started with a snapshot at most 4 minutes old.

| block | runs | CLI USD | tokens | window d5h (first row of the block, or the previous block's last row, to the block's last row) |
|---|---|---|---|---|
| B1 Sonnet console (todo-steps, dice) | 6 | $0.611 | 771k | 0.36 to 0.39 = **+0.03** |
| B2 Sonnet plain | 6 | $0.393 | 387k | 0.39 to 0.40 = **+0.01** |
| B7 Sonnet old note | 6 | $0.383 | 423k | 0.45 to 0.46 = **+0.01** |
| B5 Sonnet console bakery | 3 | $0.278 | 200k | 0.42 to 0.43 = **+0.01** |
| B3 Haiku console (todo-steps, dice) | 4 | $1.207 | 760k | 0.40 to 0.42 = **+0.02** |
| B4 Haiku plain | 4 | $1.335 | 747k | 0.42 to 0.42 = **0.00** |
| B6 Sonnet plain bakery (stopped) | 3 | $0.025 | 20k | 0.43 to 0.45 = +0.02 in 4.7 minutes with ~no runs of mine: **outside usage** |

Same task mix (half todo-steps, half dice):

| | runs | CLI USD / run | tokens / run | window d5h | per run | per CLI dollar | per million tokens |
|---|---|---|---|---|---|---|---|
| Sonnet (B1+B2+B7) | 18 | $0.077 | 88k | +0.05 | 0.0028 | 0.036 | 0.032 |
| Haiku (B3+B4) | 8 | $0.318 | 188k | +0.02 | 0.0025 | 0.0079 | 0.013 |

- **What the window charged a Haiku run was about the same as a Sonnet run** (0.0025 against 0.0028), although the CLI says the Haiku run costs 4.1x ($0.318 against $0.077) and the token count says 2.1x. Per CLI dollar, Haiku used **0.22x** Sonnet's window (per million tokens 0.42x). That fits a plan that prices tokens by the model's real rate, so Haiku 5.5's CLI USD, which is priced like an expensive model, overstates its window cost by roughly 2.5x to 10x.
- **Error bar.** The block deltas are rounded to 0.01 at both ends, so Sonnet 0.05 is 0.04 to 0.06 and Haiku 0.02 is 0.01 to 0.03; the per-run ratio Haiku/Sonnet is therefore somewhere between 0.4x and 1.7x, per CLI dollar between 0.1x and 0.4x. Outside use of the account (0.10 in the 20 minutes before B1, 0.02 before B6) adds an unknown positive term to every block. So: **Haiku is not 4x Sonnet on the window, and it is not clearly cheaper per task either**; the data supports "somewhere between 0.4x and 1.7x per task".
- **To settle it** a dedicated block is needed that is large enough to span many 0.01 steps: for example 8 Haiku and 8 Sonnet runs of todo-steps `--plain`, back to back (expected +0.04 and +0.04 to +0.08), started right after a fresh snapshot. About 16 runs, 10 minutes, under 0.1 of the window. Not run: outside the 34-run budget I was given.
- Other things Haiku costs that the window does not show: wall time (plain todo-steps 80 s against Sonnet's 73 s, but console todo-steps 211 s against 117 s because of spawn round trips), reliability (1 of 2 console todo-steps failed app-works and the other needed a worker), and `Bash` checks.

### 4.5 Ranked levers (per Sonnet task unless stated)

| # | Lever | Estimated saving | Basis | Cost of the change |
|---|---|---|---|---|
| 1 | **Soften the milestone cadence** so a tick does not turn each step into its own verify turn: for example "set `completed` in the same message as the first call of the next step; do not add checks the task does not ask for", or fewer milestones (3 instead of 3-5) | $0.04 to $0.07 (25 to 40%) and 2,000 output tokens on a task with steps; $0 on tasks without steps | D4: new note +$0.069 (mean and median) against old, `Bash` checks 14 against 7 | Needs a live re-test: the old note gives only 1/3 progressive. The target is both: 3/3 progressive at the old note's cost |
| 2 | **Haiku to Sonnet** as the default for orchestrators, workers and live tests | CLI USD -76% (-$0.24 a task), 2.1x fewer tokens, 1.7x faster in console runs (65 s against 112 s); window effect unresolved, between 0.4x and 1.7x per task (D7) | D3/D7 above; stored data (Haiku 3.2x USD, 2.1x tokens) | A config change; settle the window share first with the 16-run block if the aim is the Max plan, not USD |
| 3 | **End the process right after an accepted `finish`** (show `finish.outcome` as the closing message) | $0.0012 to $0.0023 a task (4% on a short task, 1% on a long one) and about 12k fewer cache-read tokens | closing line cost in B1: $0.0012 todo-steps, $0.0023 dice (stored: $0.0030) | A stop hook or the server stopping the process; needs a live check that it ends cleanly |
| 4 | **Tick in the same message as the next work call, and put the last tick with `finish`** | Up to $0.008 where a tick sits alone (Sonnet todo-steps: 1 solo tick a run, and it is shared with `finish`; Haiku todo-steps: 3.5 solo ticks and $0.15 a run in console-only turns) | Sonnet already does it (5 of 6 ticks ride along); Haiku does not | Prompt only; helps Haiku most |
| 5 | **Spawn only for large pieces** (Haiku todo-steps spawned 1 and 5 workers: $0.27 and $0.73, against $0.60 plain) | $0.10 a task on Sonnet when small pieces are done inline (stored D9); 2.7x swing on Haiku | section 3.3 (D9) plus the Haiku cells here | Prompt line in the note or the `spawn` description |
| 6 | **Keep the console prefix warm** (a cold first call writes 6,985 tokens) | $0.022 on the first task after an idle gap (+20 to 35% on a $0.065 to $0.10 task) | B1 runs 1 | Nothing to change in code; only shrinking the +950-token console prefix helps (about $0.0002 a turn) |

The three that matter: (1) cadence of the progressive tick, (2) the model default, (3) ending after `finish`; the others are below $0.01 a task.

### 4.6 Summary of answers

- **D3, Sonnet:** console costs 1.55x plain on average over todo-steps and dice (+$0.036, +1,000 output tokens, +62.9k input-side tokens per task); todo-steps 1.59x (+$0.064, +2,045 output), dice 1.36x on the mean and 0.99x warm (+$0.008 / -$0.0002, -46 output). Target of 25% not met on the measured difference, met on the structural part (14% and 22%). Haiku: 0.90x on the CLI's estimate (0.84x todo-steps because of spawning, 1.45x dice, +$0.032), +1,053 output tokens.
- **D4:** the new note costs +$0.069 (+66%, +2,447 output tokens, +3.3 ticks, +7 `Bash` checks) on todo-steps against the old note and nothing on dice; it buys 3/3 progressive milestones against 1/3.
- **D7:** per run Haiku used 0.0025 of the 5-hour window and Sonnet 0.0028 on the same mix, resolution 0.01 per block; per CLI dollar Haiku used about 0.22x Sonnet's window. The CLI's USD for Haiku overstates its window cost by a factor between 2.5 and 10; a 16-run block would pin it down.

### 4.7 Reproduce

`evals/.runs/tab-all.sh` and `tab-rest.sh` (blocks with a usage guard before each, snapshots before and after in `tab-blocks.jsonl`), `node evals/.runs/tab-agg.cjs` for the rows (`tab-rows.json`), `npm run eval:subagents -- --tokens evals/.runs/20261031-190924,...,evals/.runs/20261031-193014` for the per-folder `tokens.md` and `tokens.json`.

## 5. Milestone cadence wording: can ticking stay progressive and cost less? (2026-10-31)

Lever 1 of section 4.5. The current note's clause "After each step, call it with the new count before the next; never one call at the end." gives 3/3 progressive ticks on todo-steps but (in the A/B) a verify turn per step. Two replacement clauses were tried, nothing else in the note changed. No product or harness code was edited.

### 5.0 What was run

- Files added: `evals/variants/cadence-v1-same-message.txt`, `evals/variants/cadence-v2-no-verify.txt` (both are `evals/variants/r4-sonnet.txt`, i.e. the current default note, with only the clause below replaced), this report, and git-ignored scratch in `evals/.runs/` (`cad-*.sh`, `cad-agg.cjs`, `cad-rows.json`, `cad-tokens.md`, `cad-blocks.jsonl`, `cad-b*.log`).
- v1 "same message": `Tick it in the same message as your next edit, not in a turn of its own; never one call at the end.` **114 words**, not 110: the clause is 4 words longer than the one it replaces and the rest of the current note is already 109 words. I kept the clause verbatim rather than trim something else (that would confound the test). Had v1 won, 4 words would have to go elsewhere before it could be the default (the unit test holds the default note to 110).
- v2 "no verify": `After each step, update the count (no need to re-check the step first); never one call at the end.` 110 words.
- Live runs: Claude Sonnet (`claude-sonnet-5-5`), console, default effort, bypass mode, concurrency 2, isolated server on 4986/4987, via `npx tsx evals/subagents/cli.ts --variant FILE`. 10 runs: todo-steps x3 and dice x2 per variant, four harness invocations (blocks), `--tokens` over every folder.

| block | folder (`evals/.runs/20261031-...`) | what |
|---|---|---|
| v1 todo-steps x3 | `194122` | v1 |
| v2 todo-steps x3 | `200258` | v2 |
| v1 dice x2 | `200525` | v1 |
| v2 dice x2 | `200550` | v2 |

- Incident: my first attempt at the v2 todo-steps block exited with code 127 three seconds after starting the server, before any agent ran (no usage spent; cause not found, nothing of mine was running afterwards). I deleted its empty folder and re-ran that block and the two dice blocks. All 10 runs are in the numbers.
- Pacing: usage guard before every block. Five-hour fraction 0.46 before the first block, **0.50 after the last**, seven-day 0.67 to 0.68; thresholds 0.70/0.75 never approached, guard never paused. The 10 runs cost $0.80 (848k tokens). Nothing is listening on 4986/4987 now (only TIME_WAIT sockets), 4318/5173 and the user's data dir untouched.

Baselines (all the current note, Sonnet, console, todo-steps unless said):
- **R5**: `20261031-182137` (n=5; dice: `184122`, n=3). Before the `finish` hook, so each run had a closing-line turn (1.00 a run, about $0.004).
- **A/B**: `20261031-190924` (n=3; dice n=3, one of them the cold-prefix run) and its old-note block `193014` (n=3), section 4.3. Closing line 0.33 a run ($0.0012).
- The runs here are on HEAD 55b3d20 (hook active: no closing line, 0 API calls after `finish`). So the baselines carry $0.001 to $0.004 a run, and 0.3 to 1.0 turns, that the variants cannot have. I did not re-run the current note on HEAD (outside the 10 runs asked for), so this is a bias in favour of the variants of about 1 to 3%.

### 5.1 Results, todo-steps (per-run means, Sonnet)

| | n | USD mean (median) | output tokens | API turns | `Bash` calls | `milestones` calls | tick-only turns | `milestones-progressive` | whole run green | wall s |
|---|---|---|---|---|---|---|---|---|---|---|
| current note, R5 | 5 | $0.1236 ($0.1248) | 6,266 | 12.4 | 8.8 | 5.6 | 0.80 | 5/5 | 5/5 | 58 |
| current note, A/B | 3 | $0.1725 ($0.1663) | 7,689 | 17.0 | 14.0 | 6.0 | 1.00 | 3/3 | 3/3 | 117 |
| **current note, both (n=8)** | 8 | **$0.1421 ($0.1290)** | 6,799 | 14.1 | 10.8 | 5.75 | 0.88 | 8/8 | 8/8 | 80 |
| old note, A/B | 3 | $0.1039 ($0.0977) | 5,242 | 10.7 | 7.0 | 2.7 | 1.00 | 1/3 | 1/3 | 61 |
| **v1 same message** | 3 | **$0.1277 ($0.1274)** | 6,510 | 11.7 | 9.3 | 4.0 | 0.67 | **3/3** | 3/3 | 71 |
| **v2 no verify** | 3 | **$0.1118 ($0.0983)** | 5,454 | 11.0 | 8.7 | 2.3 | 1.00 | **1/3** | 1/3 | 72 |

(`Bash` counts include the opening `ls`/`which node`; "tick-only turns" = turns whose only tool uses were `milestones` calls, from `tokens.json`; "whole run green" = every applicable criterion.)

USD against the current note:

| | vs R5 (n=5) | vs A/B (n=3) | vs both (n=8), mean | vs both, median |
|---|---|---|---|---|
| v1 | +3% | -26% | -10% | -1% |
| v2 | -10% | -35% | -21% | -24% |

Per run:

| run | USD | output | turns | `Bash` | ticks (`milestones` calls) | milestone state over time (done count @ seconds after the set) | progressive |
|---|---|---|---|---|---|---|---|
| v1-1 | $0.1178 | 6,256 | 9 | 8 | 3 | 0@0 3@39 5@62 | pass (2 of 5 ticks after work, needs 2) |
| v1-2 | $0.1380 | 6,679 | 14 | 10 | 3 | 0@0 3@46 5@70 | pass (2 of 5, needs 2) |
| v1-3 | $0.1274 | 6,595 | 12 | 10 | 6 | 0@0 1@11 2@21 3@42 4@56 5@62 | pass (5 of 5) |
| v2-1 | $0.1474 | 6,731 | 14 | 11 | 2 | 0@0 5@85 | **fail** (set, then one call at the end) |
| v2-2 | $0.0983 | 4,884 | 10 | 7 | 3 | 0@0 3@34 5@53 | pass (2 of 5, needs 2) |
| v2-3 | $0.0896 | 4,748 | 9 | 8 | 2 | 0@0 5@60 | **fail** (same) |

For comparison, tick patterns of the current note: R5 4 of 5 runs ticked every step (`0 1 2 3 4 5`, ticks at 6 to 8 s, 13 to 23 s, 32 to 43 s, 40 to 50 s, 46 to 55 s) and 1 run skipped (`0 1 3 5`); A/B 3 of 3 every step. Old note: `0 5` twice and `0 3 4 5` once.

### 5.2 Results, dice (the control: no questions, no extra calls)

| | n | USD | output | API turns | `Bash` | `milestones` | questions | green |
|---|---|---|---|---|---|---|---|---|
| current note, R5 | 3 | $0.0242 | 1,207 | 3.0 | 0 | 0 | 0 | 3/3 |
| current note, A/B | 3 | $0.0310 ($0.0226 warm) | 1,190 | 2.7 | 0 | 0.7 | 0 | 3/3 |
| v1 | 2 | $0.0212 | 1,089 | 2.0 | 0 | 0 | 0 | 2/2 |
| v2 | 2 | $0.0208 | 1,064 | 2.0 | 0 | 0 | 0 | 2/2 |

Every dice run: `Write` x3 then `finish`, no `request`, no `milestones`, no console notices. Unchanged by either clause; the 0.3 to 1 turn and about $0.002 to $0.003 under the baselines are the removed closing line.

### 5.3 Reading it

- **v1 passes the harness criterion 3/3 but it is a thin pass.** The criterion needs only 2 ticks separated by work for a 5-step task. Two of the three v1 runs ticked `0 -> 3 -> 5` (three steps batched into one call at the middle, one at the end); only run 3 ticked every step. That is less progressive than the current note (7 of its 8 runs ticked every step; the eighth, R5 run 3, went `0 1 3 5`), and the live view would have shown the bar jump. Cost is flat against the R5 baseline ($0.1277 against $0.1236, +3%), and under the A/B baseline only because that one included a 22-`Bash` outlier. `Bash` checks did not drop (9.3, against 8.8 in R5 and 14.0 in the A/B). Tick-only turns went from 0.80 to 0.67, i.e. the ticks already rode along on work calls in most runs.
- **v2 is cheaper but loses the progressive ticks.** Two of three runs made one call at the end (`0 -> 5`), exactly the old note's failure; the clause "no need to re-check the step first" appears to be read as licence to batch everything. Its cost ($0.1118 mean, $0.0983 median) is the old note's ($0.1039) plus noise: it buys back the cost by giving up the feature. Only one run (v2-2, `0 3 5`) was as progressive as a v1 run.
- **The "+7 `Bash` checks, +$0.069" of the A/B did not reproduce.** The current note's R5 runs had 8.8 `Bash` calls and cost $0.1236, 19% above the old note's $0.1039 instead of 66%. The A/B's mean is carried by one run with 22 `Bash` calls ($0.2315, 144 s) and another with 14 ($0.1663). With n=8 on the current note the spread is $0.107 to $0.232 (sd about $0.04), so the 3-run cells here (v1 $0.118 to $0.138; v2 $0.090 to $0.147) cannot separate a 15% effect from noise; a 15% saving would need roughly 8 to 10 runs per arm to detect.
- Output tokens tell the same story as USD: v1 6.5k, v2 5.5k, current note 6.3k (R5) to 7.7k (A/B), old note 5.2k.
- Neither clause affected the control (dice) or any other criterion (app-works, finish, finish-soft all green in all 10 runs).

### 5.4 Verdict

**Neither variant wins.** The bar was progressive 3/3 and USD down at least 15% on todo-steps with dice unchanged.

- **v1 (same message):** progressive 3/3 by the criterion (but 2 of 3 runs batched `0 -> 3 -> 5`), USD +3% against R5, -10% against all eight current-note runs (mean), -1% on the median: **not a 15% saving.** It is also 114 words, over the 110 limit.
- **v2 (no verify):** USD -21% (mean, n=8; -10% against R5), but progressive **1/3**: fails the first condition. It reproduces the old note's behaviour.
- Dice unchanged for both (no questions, no extra calls, green).

Recommendation: keep the current clause. The cost the lever was meant to remove is mostly run-to-run variance in the number of verification `Bash` turns (8.8 in R5 against 14.0 in the A/B, same note), not the tick clause; wording that keeps per-step ticks (v1) did not cut `Bash` checks, and wording that cut cost (v2) cut the ticks. If this lever is pursued, the next candidates are not wording of this clause but (a) "do not add checks the task does not ask for" (the scenario itself says "check each step works", so this may be unreachable for a todo-steps test) and (b) fewer milestones (3 instead of 3-5, which also shrinks the number of ticks), each tested at n >= 8 per arm; and the criterion `milestones-progressive` should arguably require one tick per step (or at least 3 distinct values) before a pass is read as "progressive".

### 5.5 Reproduce

`evals/.runs/cad-block.sh LABEL <cli args>` (usage guard, snapshots in `cad-blocks.jsonl`), `cad-all.sh` / `cad-rest.sh` for the four blocks, `npx tsx evals/subagents/cli.ts --tokens evals/.runs/20261031-194122,...` for `tokens.json`, `node evals/.runs/cad-agg.cjs r5cur=20261031-182137 abcur=20261031-190924 v1=20261031-194122 v2=20261031-200258 ...` for the tables above (`cad-rows.json`).

## Appendix A. Per-round token tables of the stored runs

One block per round: tokens per run by kind and the CLI's USD, then where the USD goes (ALL rows and the scenarios that spawn; the other scenarios are in each folder's `tokens.md`), deliveries, waste. `ALL` = all scenarios of that model in the round. Per-run averages; `c.read %` = cache reads over uncached + write + read.

### A: baseline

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

### A: round 2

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

### A: round 3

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

### A: round 4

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

### A: round 5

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
