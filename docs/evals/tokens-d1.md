# D1: fixed per-request overhead of the console (2026-10-31)

Re-measure of the research's Part 1 (docs/research/mcp-overhead.md) with the current console tools and protocol note. Plan: docs/evals/token-plan.md, direction D1. No repo code and no docs/research file was changed; the dev server (4318/5173) and the data dir were not touched. Raw stream-json output, the run script and the parser are in the session scratchpad (`...\scratchpad\d1\`), not in the repo.

Token numbers are the input-side usage the API reports: `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` ("sum"). Output was 4 tokens in every run (from `result.usage`).

## Setup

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

## Results

| Run | Config | Tools in init (of which MCP) | Run 1: input / cache_creation / cache_read = sum | Run 2: input / cache_creation / cache_read = sum | Run 2 cost (USD) |
|---|---|---|---|---|---|
| A | lean, no MCP, no note | 6 (0) | 2 / 10811 / 0 = **10813** | 2 / 0 / 10811 = **10813** | 0.00552 |
| B | A + console MCP, 6 tools eager | 12 (6) | 2 / 11543 / 0 = **11545** | 2 / 0 / 11543 = **11545** | 0.00588 |
| C | B + protocol note | 12 (6) | 2 / 11757 / 0 = **11759** | 2 / 0 / 11757 = **11759** | 0.00599 |
| D | subagent note + subagent-mode MCP (0 tools) | 6 (0) | 2 / 1575 / 9337 = **10914** | 2 / 0 / 10912 = **10914** | 0.00557 |
| S | subagent note, no MCP (server default) | 6 (0) | 2 / 0 / 10912 = **10914** | 2 / 0 / 10912 = **10914** | 0.00557 |

Notes on the cold column: run 1 of A, B and C wrote a new 1-hour cache entry (cache_creation about 10.8K to 11.8K, cost about $0.11 each). D1 was partly cold (it shares the prefix of A). S1 and S2 both read a prefix that D had already cached. The sums are identical whether the prefix was written or read, so the per-request size is deterministic.

Built-in tools in init: Bash, Edit, Glob, Grep, Read, Write. MCP tools: finish, handoff_note, message, milestones, request, spawn (top-level); none in subagent mode.

## Deltas (sums, steady state)

| Component | Delta (tokens) | Basis |
|---|---|---|
| MCP server init with no tools | 0 | D2 vs S2 (identical prompts) |
| 6 console tool schemas, eager | **+732** | B2 - A2 (about 122 per tool). Eager because ENABLE_TOOL_SEARCH=false, as the server sets it |
| Protocol note (109 words, 660 chars) | **+214** | C2 - B2 (about 0.32 tokens per char) |
| **Console overhead per top-level request** | **+946** | C2 - A2 (MCP init + schemas + note) |
| Subagent note, no console tools | +101 | S2 - A2 (317 chars). D2 - A2 is also +101 |
| Top-level agent vs subagent, per request | +845 | C2 - S2 |

USD, run 2 (warm): A 0.00552, B 0.00588 (+6.6%), C 0.00599 (+8.6% vs A), S 0.00557 (+0.9% vs A). Cold run 1: A 0.108, B 0.116, C 0.118, which is the 1-hour cache write.

## Compared with 2026-10-29

Same CLI version, different model. Absolute sums are not comparable across the two (the research used `claude-haiku-4-5-20251001`).

| Item | 2026-10-29 (Haiku 4.5) | 2026-10-31 (Haiku 5.5) | Comment |
|---|---|---|---|
| Lean baseline, no MCP | 9005 (config I, ToolSearch in tools, tool search on) | 10813 (A) | +1808 (+20%). Model and tool set both changed; not separable here |
| Our 6 tools, tool search on | +55 (names only) | n/a | Deferred names only; not the current setting |
| Our 6 tools, eager | +1454 (verbose set, confounded) | +732 (current set) | The research's estimate was 1.5 to 2K for the verbose set; the current set is about half that |
| Protocol note | not measured (old 90-word note) | +214 (109 words) | New measurement |
| Subagent note / config | not measured | +101 | New measurement |

## Target

Target: fixed overhead per request <= 1,000 input tokens (cached after the first call). **Holds: 946 tokens** (732 for the schemas, 214 for the note, 0 for MCP init), with a margin of 54 tokens. The first call writes these tokens to the cache; later calls read them.

The margin is thin. At about 0.32 tokens per character, the note can grow by roughly 170 characters before the target fails, and each added tool costs about 120 tokens.

## Caveats

- One trivial prompt, one request per run. The console delta is per request; a multi-request turn repeats the same prefix from cache.
- Schemas are counted eager (ENABLE_TOOL_SEARCH=false, as the server sets it). With tool search on, the 6 tools would cost only their names plus an extra ToolSearch turn (see the research, section 2.1).
- The role prompt of a real orchestrator is not included (C is the protocol note alone). Any role prompt adds tokens on top of C.
- The subagent parent name "orchestrator" is the seeded default agent's name; a different name changes a few tokens at most.
- The read-guard hook in `--settings` was included to mirror the server. It adds no prompt tokens because no Read call was made.
- The protocol note is the default constant (no CONSOLE_PROTOCOL_VARIANT_FILE). Its text was taken from server/src/console/protocol.ts at HEAD (109 words, checked by the script).
- Ten `claude` runs in total, within the about-20-runs limit for live CLI tests in CLAUDE.md.
