# Claude Code headless overhead, MCP tool design and stream-json protocol: measured results

> **Read with care (note added for v1, 2026-11-16).** Part 2 (the stream-json event shapes) is what the parser in
> `server/src/agent/parser.ts` and the types in `shared/src/cli-events.ts` follow. The token counts in Part 1 were measured on
> Haiku 4.5 with single-turn prompts: the per-flag differences hold, the absolute numbers differ per model. The scripts it
> mentions (`mcp-test/`) are in git under the tag `research-archive`.


Measured 2026-10-29 with Claude Code CLI 2.1.285 on Windows 11, Max subscription (`claude auth status`: loggedIn true, authMethod claude.ai, subscriptionType max), model `haiku` (claude-haiku-4-5-20251001), cwd = the `mcp-test` folder (not a git repo, no CLAUDE.md anywhere). Every run used a clean environment (all CLAUDE*/ANTHROPIC* vars stripped by `run.sh`; no API key; no `--bare`). About 36 claude runs in total. This report supersedes the earlier auth-blocked one. Raw outputs live in the original `mcp-test/raw/` (not copied to the repo; the scripts in `mcp-test/` next to this file reproduce everything).

Token numbers below are the input-side usage the API reports: `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` ("sum"). All Part 1 runs are single-turn, so the first main-loop `assistant` event and `result.usage` gave identical input/cache numbers (checked programmatically for all 24 runs). Run 1 vs run 2 shows the cache effect: the sum is the same, but run 2 reads everything from cache (cache_creation 0). Run 1's split between creation and read depends on which earlier runs warmed the shared prefix (cache entries here are 1-hour TTL, `ephemeral_1h`), so compare sums, not the split.

## PART 1: token table (haiku, prompt "Reply with just: OK")

| Run | Config | Tools in init | Run 1: input / cache_creation / cache_read = sum | Run 2: input / cache_creation / cache_read = sum |
|---|---|---|---|---|
| A | default, user's global MCP servers | 98 | 10 / 5338 / 22058 = 27406 | 10 / 0 / 27396 = 27406 |
| B | `--strict-mcp-config`, no servers | 32 | 10 / 3695 / 22058 = 25763 | 10 / 0 / 25753 = 25763 |
| C | B + our server, verbose (6 tools) | 38 | 10 / 3752 / 22058 = 25820 | 10 / 0 / 25810 = 25820 |
| D | B + our server, terse (6 tools) | 38 | 10 / 3750 / 22058 = 25818 | 10 / 0 / 25808 = 25818 |
| E | B + our server, single tool | 33 | 10 / 3702 / 22058 = 25770 | 10 / 0 / 25760 = 25770 |
| F | E + `--tools "Read,Write,Edit,Bash,Glob,Grep,ToolSearch"` | 8 | 10 / 13866 / 0 = 13876 | 10 / 0 / 13866 = 13876 |
| F0 | E + `--tools ""` | 1 | 10 / 7566 / 0 = 7576 | 10 / 0 / 7566 = 7576 |
| G | F + `--system-prompt` (one short sentence) | 8 | 10 / 7675 / 0 = 7685 | 10 / 0 / 7675 = 7685 |
| H | G + `--setting-sources ""` | 8 | 10 / 0 / 7675 = 7685 | 10 / 0 / 7675 = 7685 |
| I | F + env (DISABLE_CLAUDE_MDS, DISABLE_AUTO_MEMORY, DISABLE_GIT_INSTRUCTIONS) + `--exclude-dynamic-system-prompt-sections` + `--disable-slash-commands` | 8 | 10 / 8995 / 0 = 9005 | 10 / 0 / 8995 = 9005 |
| J | I + G's system prompt + `--setting-sources ""` | 8 | 10 / 5963 / 0 = 5973 | 10 / 0 / 5963 = 5973 |
| TSoff | D with `ENABLE_TOOL_SEARCH=false` | 37 | 10 / 40939 / 0 = 40949 | 10 / 0 / 40939 = 40949 |

(`--disable-slash-commands` and `--exclude-dynamic-system-prompt-sections` both exist in `claude --help` 2.1.285. `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS` is not in help; its effect is only visible in the measurement below.)

Single-flag attribution runs (one run each, F-style base, sums):

| Run | Change vs F (13876) | Sum |
|---|---|---|
| Ia | only `--disable-slash-commands` | 13876 (no change) |
| Ib | only the 3 env vars | 9173 |
| Ib_mem | only `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` | 10885 |
| Ic | only `--exclude-dynamic-system-prompt-sections` | 13763 |
| Lv_TSoff | verbose server, `ENABLE_TOOL_SEARCH=false`, `--tools "Read,Write,Edit,Bash,Glob,Grep"` (no ToolSearch) | 15330 |

Real-call runs (lean J-style config + terse server, see Part 2): first request 6033 with tool search on, 5926 with `ENABLE_TOOL_SEARCH=false`.

### Deltas (sums, steady state)

| Component | Delta | Notes |
|---|---|---|
| User's global MCP servers (A - B) | +1643 | 66 extra tool names listed as deferred; schemas not loaded. The user's global set has changed since the first attempt (98 tools vs 59 before) |
| Our server, 6 verbose tools, tool search on (C - B) | +57 | only deferred tool names are listed |
| Our server, 6 terse tools, tool search on (D - B) | +55 | verbose vs terse differs by 2 tokens while deferred |
| Our server, 1 tool, tool search on (E - B) | +7 | |
| Built-ins beyond Read/Write/Edit/Bash/Glob/Grep/ToolSearch (F - E) | -11894 | the other ~24 built-ins (names, plus text tied to them) |
| The 7 built-in tool definitions themselves (F - F0) | +6300 | `--tools ""` leaves only the MCP tool |
| Replacing the default system prompt (G - F) | -6191 | default prompt is about 6.2K tokens with these tools |
| `--setting-sources ""` (H - G) | 0 | no CLAUDE.md or project settings exist in cwd, so nothing to drop; not tested with a CLAUDE.md present |
| `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` alone | -2991 | biggest single env switch |
| All 3 env vars (Ib - F) | -4703 | so DISABLE_CLAUDE_MDS + DISABLE_GIT_INSTRUCTIONS together = -1712 (not separated; cwd has no CLAUDE.md and is not a git repo, so this saving is unexplained) |
| `--exclude-dynamic-system-prompt-sections` | -113 | its real benefit is cache-prefix stability across cwd/date, not size |
| `--disable-slash-commands` | 0 | no token effect |
| I total (I - F) | -4871 | env + exclude-dynamic (single-flag pieces sum to -4816) |
| J vs I (replace system prompt, `--setting-sources ""`) | -3032 | |
| J vs default B | -19790 | 25763 -> 5973 |
| Tool search off, everything else default (TSoff - D) | +15131 | confounded: `ENABLE_TOOL_SEARCH=false` also loads all built-in tool schemas upfront, so this is mostly built-ins, not our MCP tools |
| Tool search off vs on, lean config, terse 6 tools (first request) | -107 | 5926 vs 6033: eager terse schemas are cheaper than ToolSearch plus the deferred list |
| Verbose 6 tools eager, lean tools, no ToolSearch (Lv_TSoff - F) | +1454 | confounded (ToolSearch removed, 1 single tool replaced by 6 verbose); the pure verbose schema cost is roughly 1.5-2K tokens. `sizes.txt` counted 7255 JSON chars verbose vs 1144 terse (chars, not tokens) |

Cost is a separate picture: cache writes here are 1-hour TTL (billed above plain input), cache reads are cheap. `total_cost_usd` examples: J run 1 $0.0121 vs run 2 $0.0008; B run 1 $0.0098 vs run 2 $0.0028; TSoff run 1 $0.0821 vs run 2 $0.0044.

### Leanest config that keeps Read/Write/Edit/Bash/Glob/Grep and our MCP tools

Config J: 5973 input-side tokens per request (A was 27406, so about 78% less). With a small terse server, tool search off is slightly smaller still (5926) and avoids an extra turn (Part 2.1), so I recommend that for 6 or fewer terse tools.

Caveats:
- J replaces Claude Code's default system prompt, which removes its coding guidance. I measured tokens and one tool call, not output quality. The compatible alternative is config I (9005 tokens): default prompt kept, all other savings applied. To add dashboard rules use `--append-system-prompt`, not `--system-prompt`.
- `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` and `--setting-sources ""` turn off memory and project settings/CLAUDE.md. Fine for dashboard-managed agents; keep `--setting-sources project` (and drop DISABLE_CLAUDE_MDS) if agents must follow the repo's CLAUDE.md. That variant was not measured.
- `--tools` MUST include `ToolSearch` if tool search stays on. Without it tool search is silently disabled and all MCP schemas load upfront (confirmed by the earlier debug-log run).

### Recommended lean launch command

```bash
# env: start from a clean environment, i.e. NO inherited CLAUDE*/ANTHROPIC* vars, no API key
env -i <PATH etc., minus CLAUDE*/ANTHROPIC*> \
  CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1 \
  ENABLE_TOOL_SEARCH=false \
  claude -p --model haiku \
    --input-format stream-json --output-format stream-json --verbose --replay-user-messages \
    --strict-mcp-config --mcp-config <per-agent.json> \
    --tools "Read,Write,Edit,Bash,Glob,Grep" \
    --exclude-dynamic-system-prompt-sections --disable-slash-commands \
    --system-prompt "<short agent prompt>" \
    --setting-sources "" \
    --permission-mode bypassPermissions
# to keep the default prompt (+3K tokens): use --append-system-prompt "<rules>" instead of --system-prompt
```

Variant with tool search on (use when the MCP set is large or verbose): drop `ENABLE_TOOL_SEARCH=false` and use `--tools "Read,Write,Edit,Bash,Glob,Grep,ToolSearch"`. That variant is exactly `lean.sh` (`LEAN_ENV`/`LEAN_ARGS`) and is what the Part 2 call test used. Add `--no-session-persistence` if sessions need not be resumable. On Windows from Node, spawn `claude.exe` directly without `shell: true`: an empty-string argument such as `--setting-sources ""` is silently dropped through the shell and swallows the next flag.

`ENABLE_TOOL_SEARCH=false` removes the `ToolSearch` tool from the tool list (init showed 12 tools with it off vs 13 on) even if `--tools` names it. The exact command above (tool search off, `--tools` without ToolSearch) was not run verbatim; the measured off-run (CALL_off) named ToolSearch in `--tools`, and Lv_TSoff measured off with `--tools` lacking ToolSearch.

## MCP tool design recommendations

1. With tool search on (the default), MCP tools are deferred, so the number and verbosity of tools hardly matters to the first request (+7 to +57 tokens, names only). It matters on first use: the model must call `ToolSearch` first (one extra turn, see 2.1).
2. For a small fixed set (the 6 console tools), disable tool search and keep schemas terse. The 6-tool terse set costs less than ToolSearch plus the deferred list (5926 vs 6033), saves a request and about 1.65 s in the call test, and makes a first-turn tool call predictable.
3. One short sentence per description; drop per-property descriptions and enums the name already conveys. The verbose set is about 6x the characters of the terse one (7255 vs 1144) and roughly 1.5-2K tokens eager.
4. A single multiplexed `console` tool with an `action` enum is the smallest, but harder for a small model to fill. Prefer 4-6 specific tools with 1-3 required fields; the terse set was called correctly first time.
5. Return tiny results (`ok`); the model replies on the next turn anyway.
6. Names appear as `mcp__<server>__<tool>`; keep server and tool names short. `--allowedTools` is unnecessary with `bypassPermissions`.
7. If tool search stays on for a large server, name the tools in the system prompt so the model can issue `select:mcp__console__<name>` directly (it did that unprompted here, and the ToolSearch turn resolved in one go).

## PART 2: verified answers

### 2.1 Real tool call through claude (works)

Config: lean J-style with the terse server, `--permission-mode bypassPermissions`, `--max-turns 3`, prompt "Call the set_milestones tool once with milestones ['a','b'], then reply DONE." The server-side log confirmed the call arrived in both runs: `{"name":"set_milestones","args":{"milestones":["a","b"]}}`.

Event sequence (tool search on, `raw/CALL_on.jsonl`): `system/init`, then one `assistant` event per content block of each API response, with `user` tool_result events between:

1. `assistant` thinking block; `assistant` tool_use `ToolSearch` with `{"query":"select:mcp__console__set_milestones","max_results":1}`
2. `user` with `tool_result` content `[{"type":"tool_reference","tool_name":"mcp__console__set_milestones"}]` and top-level `tool_use_result` `{"matches":[...],"query":...,"total_deferred_tools":6}`
3. `assistant` thinking; `assistant` tool_use `mcp__console__set_milestones`
4. `user` tool_result `[{"type":"text","text":"ok"}]`
5. `assistant` thinking; `assistant` text "DONE."
6. `rate_limit_event`, then `result`.

Also seen: `system/thinking_tokens` (`estimated_tokens`, `estimated_tokens_delta`), `system/commands_changed` (before init, large, ignorable), `rate_limit_event`.

Where things live:
- `model`: `system/init.model` and each `assistant.message.model` (`claude-haiku-4-5-20251001`).
- `session_id`: on every event.
- `usage`: per API response in `assistant.message.usage`; per turn in `result.usage` (summed over all API calls of that turn; input_tokens 28 = 10+10+8). `result.usage.iterations` held only the last request.
- `total_cost_usd` and `modelUsage` (per model: `inputTokens`, `outputTokens`, `cacheReadInputTokens`, `cacheCreationInputTokens`, `costUSD`, `contextWindow`, `maxOutputTokens`, `canonicalModel`): on `result`. In a long-lived process these two are cumulative for the whole process while `result.usage` is per turn (2.3).
- Other `result` fields: `subtype` ("success"), `is_error`, `result` (final text), `num_turns`, `duration_ms`, `duration_api_ms`, `ttft_ms`, `stop_reason`, `terminal_reason` ("completed"), `permission_denials`, `uuid`.
- Each content block of one API response arrives as its own `assistant` event with the same `message.id` and identical `usage` (the `output_tokens` there is partial, e.g. 6 or 1; the final count is in `result`). Dedupe by `message.id` when summing.
- Content blocks: `{"type":"thinking","thinking":"","signature":"..."}` (thinking text empty for haiku here), `{"type":"tool_use","id":"toolu_...","name":"mcp__console__set_milestones","input":{...},"caller":{"type":"direct"}}`, `{"type":"text","text":"DONE."}`. tool_use events also carry `wire_tool_inputs`, `tool_use_meta` (`display_name`, `server_display_name`), `request_id`, `timestamp`, `uuid`; `parent_tool_use_id` is null for the main loop (set for subagent events).

Sample events (trimmed; `signature` omitted):

```json
{"type":"system","subtype":"init","session_id":"cbf125b9-...","model":"claude-haiku-4-5-20251001","permissionMode":"bypassPermissions","tools":["Bash","Edit","Glob","Grep","Read","ToolSearch","Write","mcp__console__handoff_note","mcp__console__send_message","mcp__console__set_milestones","mcp__console__suggest","mcp__console__ws_read","mcp__console__ws_write"],"mcp_servers":[{"name":"console","status":"connected","source":"dynamic"}],"apiKeySource":"none","claude_code_version":"2.1.285","skills":[],"slash_commands":[]}
{"type":"assistant","message":{"model":"claude-haiku-4-5-20251001","id":"msg_011CgWMBmAeeUTid285TGTgj","role":"assistant","content":[{"type":"tool_use","id":"toolu_01J2uebt9bBwZaszFi5S9mqC","name":"mcp__console__set_milestones","input":{"milestones":["a","b"]},"caller":{"type":"direct"}}],"usage":{"input_tokens":10,"cache_creation_input_tokens":323,"cache_read_input_tokens":6023,"output_tokens":1,"service_tier":"standard"}},"parent_tool_use_id":null,"session_id":"cbf125b9-...","uuid":"02100b26-...","timestamp":"2026-10-29T10:11:46.203Z"}
{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_01J2uebt9bBwZaszFi5S9mqC","type":"tool_result","content":[{"type":"text","text":"ok"}]}]},"parent_tool_use_id":null,"session_id":"cbf125b9-...","uuid":"be991c97-...","tool_use_result":[{"type":"text","text":"ok"}]}
{"type":"result","subtype":"success","is_error":false,"result":"DONE.","num_turns":3,"stop_reason":"end_turn","terminal_reason":"completed","session_id":"cbf125b9-...","total_cost_usd":0.0065795,"duration_ms":4397,"duration_api_ms":4267,"ttft_ms":1502,"usage":{"input_tokens":28,"cache_creation_input_tokens":1584,"cache_read_input_tokens":17285,"output_tokens":331},"modelUsage":{"claude-haiku-4-5-20251001":{"inputTokens":28,"outputTokens":331,"cacheReadInputTokens":17285,"cacheCreationInputTokens":1584,"costUSD":0.0065795,"contextWindow":200000,"maxOutputTokens":32000}},"permission_denials":[]}
```

Tool search extra turn: yes. With tool search on, the model first calls `ToolSearch`, then the real tool: 3 requests (num_turns 3) vs 2 with `ENABLE_TOOL_SEARCH=false`. Same lean config and terse server:

| | tool search on (CALL_on) | tool search off (CALL_off) |
|---|---|---|
| requests / num_turns | 3 | 2 |
| first request sum | 6033 | 5926 |
| per-request sums | 6033, 6356, 6508 | 5926, 6084 |
| result.usage total input-side | 18897 | 12010 |
| duration_ms / duration_api_ms | 4397 / 4267 | 2744 / 2617 |
| total_cost_usd | 0.0065795 | 0.0134866 (cold cache write; not comparable) |

The extra turn costs one more request, +6887 input-side tokens (almost all cache reads; about 323 tokens of new content for the ToolSearch round trip and the expanded tool definition) and about 1.65 s wall time. Cost per run is not comparable because CALL_off paid a cold 1-hour cache write; I did not repeat it warm.

### 2.2 Context measurement (confirmed)

The 3-request run gave main-loop assistant sums of 6033, 6356, 6508. The last assistant event's `input_tokens + cache_creation_input_tokens + cache_read_input_tokens` (6508) is the context sent on the final request (add that response's `output_tokens` for the context the next request starts from). `result.usage` is the sum over all requests: 28 + 1584 + 17285 = 18897 = 6033 + 6356 + 6508 exactly. So `result.usage` over-counts context by roughly the number of requests; use the last main-loop `assistant` event (deduped by `message.id`, `parent_tool_use_id == null`) for context size. The window comes from `result.modelUsage[model].contextWindow`.

### 2.3 `--input-format stream-json`: multi-message session (works)

One process: `claude -p --input-format stream-json --output-format stream-json --verbose --replay-user-messages ...` with no prompt argument (driver `stream.mjs`; timeline in `raw/STREAM.timeline.jsonl`). Stdin takes one JSON object per line:

```json
{"type":"user","message":{"role":"user","content":"What was the secret word? One word answer."}}
```

`content` may be a plain string (used here) or an array of content blocks (not tested). No session_id is needed. The process stays alive until stdin is closed; after `stdin.end()` it finished and exited 0.

Turn done signal: a `result` event (`subtype: "success"`) per turn. Observed:
- Every turn emits its own `system/init` (new `uuid`, same `session_id`) at its start; do not treat init as "process started". The first init arrived about 1.1 s after the first message was written.
- With `--replay-user-messages`, each stdin message is echoed as a `user` event with `isReplay: true` and its own `uuid`, emitted when that message's turn starts, not when received.
- Sequential messages: message 2 (sent after result 1) was answered with memory retained (PINEAPPLE).
- A second message sent while the first was running (300 ms later) was queued, not merged or rejected. Turn 1 ended with its own `result`, then turn 2 ran with its own init/replay/assistant/result. So write whenever you like; the n-th message gets the n-th `result` (`result.queued_turn_count` and `result_index` exist for this).
- `result.usage` is per turn (input_tokens 10 each). `result.modelUsage` and `result.total_cost_usd` are cumulative for the process (inputTokens 10, 20, 30, 40; cost 0.0030, 0.0041, 0.0051, 0.0061).
- `rate_limit_event` is emitted per turn.

### 2.4 `/compact` in stream-json input mode (works)

Sending `{"type":"user","message":{"role":"user","content":"/compact keep only the goal"}}` after 4 turns (context 6349 tokens) worked and took about 8.5 s. Events:

```json
{"type":"system","subtype":"status","status":"compacting"}
{"type":"system","subtype":"status","status":null,"compact_result":"success"}
{"type":"system","subtype":"init", ...}
{"type":"system","subtype":"compact_boundary","compact_metadata":{"trigger":"manual","pre_tokens":6349,"post_tokens":839,"cumulative_dropped_tokens":5510,"duration_ms":8547,"preserved_segment":{...},"preserved_messages":{...}}}
{"type":"user","message":{"role":"user","content":"This session is being continued from a previous conversation ... Summary: ..."}}
{"type":"user","message":{"role":"user","content":"<local-command-stdout>Compacted </local-command-stdout>"},"isReplay":true}
{"type":"result","subtype":"success","result":"","local_command":"compact","num_turns":0,"duration_api_ms":0,"usage":{"input_tokens":0,"cache_creation_input_tokens":0,"cache_read_input_tokens":0,"output_tokens":0},"total_cost_usd":0.01248105,"modelUsage":{"claude-haiku-4-5-20251001":{"inputTokens":1522,"...":"..."}}}
```

The compaction's own spend is NOT in `result.usage` (zeros); it shows only in the cumulative `modelUsage` / `total_cost_usd` (cost 0.00608 -> 0.01248, about $0.0064 for the summary request). `compact_metadata.pre_tokens/post_tokens` give before/after context. Detect compaction by `system/compact_boundary` or `result.local_command == "compact"`. The next message still answered PINEAPPLE, and its first request had `diagnostics.cache_miss_reason {"type":"messages_changed","cache_missed_input_tokens":1256}` (sum 6693: cache_creation 1760, cache_read 4923). The generated summary framed the conversation oddly (it treated the "keep only the goal" instruction as part of the request), so check summaries before trusting them. Only a tiny context was tested.

### 2.5 `--resume` and `--fork-session` and the cache

Same lean flags as the original run (`CALL_on`, session `cbf125b9-...`), prompt "Reply with just: OK", about 12 minutes later (TTL is 1 hour):

| Run | session_id | input / cache_creation / cache_read | sum |
|---|---|---|---|
| FORK (`--resume <id> --fork-session`) | new id (15d92eb6-...) | 10 / 88 / 6500 | 6598 |
| RESUME (`--resume <id>`) | same id | 10 / 0 / 6588 | 6598 |

Both get cache reads on the first request (99% and 99.8% of the prefix), provided flags (tools, system prompt, MCP config, env) are identical to the original. Caveat: `total_cost_usd` on a resumed/forked run appears to include the prior session's cost (0.00739 and 0.00755 vs 0.0065795 for the original alone); inferred from the numbers, not documented.

### 2.6 Context window / model id

- haiku: `claude-haiku-4-5-20251001`; `modelUsage.contextWindow` 200000, `maxOutputTokens` 32000.
- opus (one trivial run, `--model opus`, 5598 input-side tokens, $0.0449 with a cold cache): resolved to `claude-opus-5-5`, `contextWindow` 1000000, `maxOutputTokens` 128000. Opus tokenizes the same prompt in fewer tokens (5598 vs 6033), so do not compare token counts across models.
- The init event shows only `model`; the window size appears in `result.modelUsage[model].contextWindow`, i.e. only after the first result. Keep a per-model table in the dashboard and refresh it from that field.

## What failed or was not measured

- Splitting `CLAUDE_CODE_DISABLE_CLAUDE_MDS` from `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS` (-1712 combined, unexplained given no CLAUDE.md and no git repo).
- `--setting-sources project` vs `""` with an actual CLAUDE.md present; the tested cwd had none.
- Tool-search-off cost with the verbose server on a clean comparable base (only the confounded Lv_TSoff number exists).
- Warm-cache cost of tool search on vs off (CALL_off paid a cold cache write).
- Output quality of J's replaced system prompt.
- Compaction and context behavior beyond a ~6K-token session; array-form `content` on stdin.
- First stream-json driver attempt hung for 150 s because `shell: true` dropped the empty `--setting-sources ""` argument; fixed by spawning `claude.exe` directly (no tokens spent).
- The `mcp-*.json` files contain absolute paths to `server.mjs` from the original scratchpad; edit them when running from the copied folder.
