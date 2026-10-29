# Token-saving catalog for a headless Claude Code agent console (Max subscription)

Research date: 2026-10-29. Installed CLI: 2.1.285 (confirmed with `claude --version` and `claude --help`). No prompts were run.

## 0. Ground rules and caveats (read first)

1. **Max limits are not metered in dollars and the weighting is unpublished.** Anthropic's support pages say usage depends on conversation length, model, effort level, tools and connectors, and that long chats that trigger context management use more. They do NOT publish per-model weights, nor whether cache-read tokens count and at what rate. Community evidence is contradictory (one bug report claims cache reads count at full rate and drained a Max 5x quota in 1.5 h; another telemetry analysis fits cache reads at about 0x). **UNVERIFIED.** So every "$" figure below is API list price used as a proxy; real Max savings are probably directionally similar but not proven. Treat the dashboard's cost number as an estimate (Anthropic itself says `total_cost_usd` is a client-side estimate).
   - Source: https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work, https://code.claude.com/docs/en/agent-sdk/cost-tracking
2. **`--bare` does NOT work on a Max subscription.** It is the official "minimal mode" for scripted `-p` calls, but it never reads OAuth/keychain; it requires `ANTHROPIC_API_KEY` or `apiKeyHelper`. The `claude --help` text confirms this. The Max-compatible way is to assemble the same effect from individual flags/env vars (Section 4). `--safe-mode` (disables CLAUDE.md, skills, plugins, hooks, MCP, custom agents, output styles but keeps auth/built-in tools) looks like a Max-compatible alternative but is documented as a troubleshooting flag; whether it combines with `-p`/stream-json is **UNVERIFIED** and should be tested once by the user (check the `system/init` event).
   - Source: https://code.claude.com/docs/en/headless#start-faster-with-bare-mode, local `claude --help`
3. **Version gating (installed 2.1.285).** Features that need a newer CLI than the one installed: `idleCompaction` setting (2.1.290), `CLAUDE_CODE_DISABLE_FILE_MENTIONS` (2.1.299), `200k`/`500k` suffixes in `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (2.1.304; use plain numbers like `200000`), per-invocation subagent `effort` (2.1.292), `ultrathink` raising to xhigh (2.1.311). Everything else listed below is at or below 2.1.285 per the docs' "requires vX" notes.
4. The docs fetched reflect the current model lineup: `opus`=Opus 5.5, `sonnet`=Sonnet 5.5, `haiku`=Haiku 5.5, plus Fable 5.1 (via `fable`). On Opus 5.5/Sonnet 5.5/Haiku 5.5/Fable, **thinking cannot be turned off** and `MAX_THINKING_TOKENS` / `CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING` do not apply; effort is the lever.

## Ranked catalog (by expected impact)

Impact scale: HIGH = plausibly >30% of an agent's usage; MED = 10-30%; LOW = <10% or situational.

---

### 1. Route every agent to the cheapest model that can do the job  [HIGH]

**What:** Pick the model per agent/task. Haiku for mechanical work (lookup, grep-and-summarize, formatting, simple edits, high-volume scripted runs), Sonnet as default, Opus/Fable only for hard planning/debugging.

**How (CLI):**
- Per process: `claude -p --model haiku|sonnet|opus|fable` (aliases) or a full ID such as `claude-sonnet-5-5`. Env alternative: `ANTHROPIC_MODEL`. `ANTHROPIC_DEFAULT_{HAIKU,SONNET,OPUS,FABLE}_MODEL` re-point aliases.
- Plan-with-big/execute-with-small: `--model opusplan` (Opus in plan mode, Sonnet otherwise). Caveat: each plan-mode toggle is a model switch and rebuilds the cache.
- Subagents: set `model:` in the subagent definition (`--agents '<json>'` works with `-p`), or force all subagents with `CLAUDE_CODE_SUBAGENT_MODEL=haiku` + `CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1` (needs 2.1.257+; OK on 2.1.285). Note: the built-in Explore subagent inherits the main model (not Haiku) unless you define your own `Explore` with `model: haiku`.
- Do NOT switch models mid-session (see #6): Anthropic's own advice is to use a subagent for the cheaper model instead.

**Evidence:**
- API list prices per MTok (input / cache-read / output): Haiku 5.5 $0.10 / $0.01 / $0.50 (prompts up to 100K; $0.50 / $0.05 / $2.50 above 100K); Sonnet 5.5 $2 / $0.10 / $10; Opus 5.5 $4 / $0.20 / $20; Fable 5.1 $10 / $0.25 / $50. So list-price ratios are Opus 5.5 = 2x Sonnet 5.5, Sonnet = 20x Haiku (for under-100K prompts), Fable = 5x Sonnet. Source: https://platform.claude.com/docs/en/about-claude/pricing
- Anthropic support: Opus "costs several times more per turn than Sonnet, and Sonnet costs more than Haiku", Haiku recommended for "high-volume scripted runs"; no exact multipliers given for subscription quota. Source: https://support.claude.com/en/articles/14552983-models-usage-and-limits-in-claude-code
- Max has a **separate weekly limit for Fable** in addition to the general weekly limit, so Fable use can be capped independently. Source: https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan
- Third-party claims "routing cuts cost up to 75%" and "starting on Sonnet cuts ~40%" are unmeasured self-reports (firecrawl, systemprompt.io articles). Treat as estimates.

**Trade-offs/risks:** Haiku quality limits; Haiku 5.5 costs 5x more per token above 100K prompt tokens, so keep Haiku agents' context small (see #3). Quota weighting per model on Max is unpublished, so the true multiplier is unknown (UNVERIFIED), but the direction (smaller model = less quota) is stated by Anthropic.

**Sources:** https://code.claude.com/docs/en/model-config, https://code.claude.com/docs/en/sub-agents (model selection and "Run every subagent on one model"), https://code.claude.com/docs/en/costs#choose-the-right-model

---

### 2. Lower the effort level (the only thinking lever on current models)  [HIGH for reasoning-heavy agents]

**What:** Thinking tokens are billed as output. Adaptive reasoning on current models scales with effort.

**How:**
- `claude -p --effort low|medium|high|xhigh|max`, or `CLAUDE_CODE_EFFORT_LEVEL=low` (highest precedence; also overrides subagent frontmatter `effort`). In-stream: `/effort low` works in `-p`.
- Defaults: `medium` on Opus 5.5 / Sonnet 5.5 / Haiku 5.5; `high` on most other models. So the cheap default is already medium; the savings come from NOT going to xhigh/max and from dropping to `low` for routine agents.
- `maxEffortLevel` setting (via `--settings` JSON) caps any higher request; useful as a guardrail in a UI (needs 2.1.267+, OK).
- Subagent/skill frontmatter `effort: low` for utility agents.
- On models before the 5.5 generation, `MAX_THINKING_TOKENS=8000` caps fixed budgets; ignored by adaptive-reasoning models.
- Avoid the word `ultrathink` in prompts (raises the turn's effort; needs 2.1.311+ so not active on 2.1.285 anyway).

**Evidence:** Anthropic's cost page says to lower effort for simpler tasks and that the default thinking budget "can be tens of thousands of tokens per request"; the Pro/Max usage article lists "Lower the effort level for routine tasks" and "Turn off extended thinking" as first tips. No official percentage. Third-party "20-40% on simple tasks" and "30-40% from capping thinking" are **estimates/self-reports, unmeasured**. 

**Cache note:** On Opus 5.5, Sonnet 5.5, Haiku 5.5 and Fable 5.1 (subscription or API key), changing effort mid-session does NOT invalidate the cache; on older models it does. Source: https://code.claude.com/docs/en/prompt-caching#changing-effort-level

**Trade-offs:** Lower accuracy on hard planning/debugging; expose as a per-agent setting with sensible per-role defaults.

**Sources:** https://code.claude.com/docs/en/model-config#adjust-effort-level, https://code.claude.com/docs/en/costs#adjust-extended-thinking, https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work

---

### 3. Keep each agent's context small: short sessions, lower auto-compact window, no 1M windows  [HIGH]

**What:** Claude Code re-sends the full conversation on every request (and again after every tool result). Even with caching, a one-line follow-up in a huge session draws usage for the whole history. Docs name "Long context" first among reasons usage climbs. Current models (Sonnet 5+, Haiku 5.5, Fable, Opus 4.7+) default to a **1M-token window**, so auto-compact does not fire until very late (Haiku 5.5 default about 967K) unless you lower it.

**How:**
- Per process: `claude --autocompact 150000` (flag exists in 2.1.285 `--help`; range 100k-1M) or env `CLAUDE_CODE_AUTO_COMPACT_WINDOW=150000` (overrides everything; plain numbers on 2.1.285). `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE=<1-100>` can only lower the threshold. `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` treats 1M-default models as 200K.
- For Haiku agents specifically, set the window to 100000 so prompts stay under the 100K tier where Haiku 5.5 is 5x cheaper.
- Prefer a fresh `claude -p` session per task (or `/clear` between unrelated tasks) over one never-ending stream-json process. The `/clear` command works through stream-json input; costs reset per the SDK docs.
- Run `/compact` at natural task breaks (with a focus string, e.g. `/compact Focus on test output and code changes`) instead of letting auto-compact fire mid-task. Compaction itself is a large request but reads the warm cache, so it is cheap while warm and expensive after the cache has expired (e.g. resuming old sessions).
- `/rewind` to an earlier turn rather than compacting when abandoning a path: it re-hits an existing cached prefix.
- Add compaction guidance in CLAUDE.md under "Compact instructions" if you do keep CLAUDE.md.

**Evidence:** Qualitative from Anthropic (costs page "Why usage climbs in a long session"; context-window page). Anthropic's own engineering post recommends compaction, tool-result clearing and note-taking. No percentage; savings scale with how long sessions would otherwise run (estimate: large for long-running agents, near zero for short ones). Setting the window low trades compaction frequency (each compaction is a ~20K-token summary-sized rebuild per Anthropic's caching post) against smaller per-request context.

**Trade-offs:** Summaries lose detail; too-low window causes frequent compaction (each one invalidates the conversation-layer cache). Version note: `idleCompaction` (auto-compacts idle 1h-TTL conversations) needs 2.1.290, so on 2.1.285 it is not available.

**Sources:** https://code.claude.com/docs/en/costs#why-usage-climbs-in-a-long-session, https://code.claude.com/docs/en/model-config (auto-compact window, 1M context), https://code.claude.com/docs/en/context-window, https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents

---

### 4. Strip the fixed per-session overhead (CLAUDE.md, memory, skills, MCP, hooks, built-in tools, system prompt)  [HIGH for many short agents; MED otherwise]

**What:** Every agent process starts with a fixed prefix: Claude Code system prompt, built-in tool definitions, CLAUDE.md files, auto memory, skill listings, MCP names/instructions, git status. A fleet of one-process-per-agent pays this per agent. Reports put the fixed overhead at roughly 20-30K tokens (one GitHub issue: a "hi" prompt used ~31K; **reported, single source**). One community source reports trimming ~25K to ~8K by disabling unused built-in tools (**single source, unverified**). Because this prefix is cached, the steady-state cost is cache-read, but it is paid on every request, and every first request of each new agent is a cache write.

**How (Max-compatible replacement for `--bare`):**

| Goal | Flag / env / setting | Note |
|---|---|---|
| Fewer built-in tools | `--tools "Read,Grep,Glob,Bash"` (allowlist; `""` disables all). Also `--disallowedTools` | `--tools` removes definitions from the prompt; `--allowedTools` only auto-approves and does NOT shrink the prompt |
| No MCP servers | `--strict-mcp-config` with no `--mcp-config` (or with only the one config the agent needs) | Per-agent MCP JSON via `--mcp-config` |
| No project/user settings | `--setting-sources user` / `project` / `local` (comma list) | Whether an empty value is accepted is UNVERIFIED; test it |
| No CLAUDE.md anywhere | `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` (also stops auto memory) | |
| No auto memory | `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` or setting `autoMemoryEnabled:false` | |
| No skills/commands | `--disable-slash-commands` (all skills); `CLAUDE_CODE_DISABLE_BUNDLED_SKILLS=1`; per-skill `disable-model-invocation: true` removes the description from context; `skillOverrides` `"off"`/`"name-only"` | `/skill-doctor` reports each skill's context cost |
| No git instructions/status | `CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1` or `includeGitInstructions:false` | Removes the commit/PR instructions in the Bash tool description and the git snapshot |
| No attachments/skill list nudges | `CLAUDE_CODE_DISABLE_ATTACHMENTS=1` | Also turns `@file` mentions into plain text |
| No hooks | `--settings '{"disableAllHooks":true}'` | |
| No plugins | don't pass `--plugin-dir`; omit user plugins via setting sources | |
| Replace the system prompt | `--system-prompt "<short role>"` or `--system-prompt-file` | Biggest single cut but loses Claude Code's tool-use guidance and safety text; also drops the git snapshot; `--append-system-prompt` keeps the default and adds to it |
| Shorter built-in system prompt | `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT` (docs mention a "shorter system prompt" and that `=0` selects the full prompt) | Exact semantics/which models UNVERIFIED |

- CLAUDE.md hygiene if you keep it: under about 200 lines (Anthropic), move workflow-specific instructions into skills (loaded on demand). One vendor benchmark (systemprompt.io) cut a 3,847-token CLAUDE.md to 312 tokens with "no quality regression" (**single, vendor-published**). Claimed `.claudeignore` 85.5% context reduction has no source (**unverified**).
- Per-agent allowlists are a UI-friendly "agent profile": e.g. Researcher = `Read,Grep,Glob,WebFetch`; Coder = `Read,Edit,Write,Bash,Grep,Glob`.

**Trade-offs:** Fewer tools = fewer capabilities (watch for the agent flailing with Bash instead of Grep, which can cost more). Replacing the system prompt removes guardrails. Dropping CLAUDE.md means the agent no longer knows project conventions, so inject only what that agent needs through `--append-system-prompt-file`. Changing the tool set between runs changes the cache prefix (no problem across separate processes, only within a session).

**Sources:** local `claude --help` (2.1.285), https://code.claude.com/docs/en/cli-reference, https://code.claude.com/docs/en/env-vars, https://code.claude.com/docs/en/agent-sdk/modifying-system-prompts (table "Turn off the context your agent replaces"), https://code.claude.com/docs/en/costs#move-instructions-from-claudemd-to-skills, https://code.claude.com/docs/en/skills, https://www.firecrawl.dev/blog/claude-code-token-efficiency, https://systemprompt.io/guides/claude-code-cost-optimisation

---

### 5. Keep MCP tool-definition overhead near zero  [MED to HIGH when MCP is used]

**What:** MCP tool schemas used to be loaded in full every request. Now **tool search is on by default**: only tool names and server instructions load at start; Claude fetches schemas on demand via the `ToolSearch` tool. So the main wins now are (a) not connecting servers an agent does not need, (b) tight descriptions, (c) preferring CLIs.

**How:**
- Per-agent allowlist: `--strict-mcp-config --mcp-config agent-mcp.json`.
- Keep `ENABLE_TOOL_SEARCH` unset/`true` (default, all MCP tools deferred). `auto` or `auto:5` = load upfront if definitions total under that percent of the window (default 10%), otherwise defer. `false` loads everything upfront (avoid). `alwaysLoad: true` per server or per tool only for a handful of must-have tools.
- Description caps: `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` (default 4,096 chars upfront / 16,384 for deferred tools; needs 2.1.280, OK). Server instructions also capped at 4,096 chars. Put critical words first.
- Output caps: `MAX_MCP_OUTPUT_TOKENS` (default 25,000; warning at 10,000 fixed; results over 50,000 chars are saved to a file).
- Prefer `gh`, `aws`, `gcloud`, etc. via Bash over MCP servers (Anthropic: no per-tool listing at all).
- For your own MCP servers: fewer, coarser, self-contained tools with terse descriptions and token-efficient outputs (Anthropic context-engineering post).
- "Code execution with MCP" pattern (present MCP servers as a filesystem of code APIs; agent writes code that filters data before it reaches the model).

**Evidence (Anthropic, measured on their examples):**
- Five-server, 58-tool setup consumed about 55K tokens before the conversation; Jira alone about 17K; tool definitions up to 134K seen internally. Tool Search Tool: 77K -> 8.7K tokens (their text says 85% reduction; the arithmetic is closer to 89%, so quote the raw numbers). Accuracy: Opus 4 49% -> 74%, Opus 4.5 79.5% -> 88.1% on MCP evals. Programmatic tool calling: 43,588 -> 27,297 tokens (-37%) on complex research tasks. Source: https://www.anthropic.com/engineering/advanced-tool-use
- Code execution with MCP: 150,000 -> 2,000 tokens (98.7%) in Anthropic's illustrative example (a worked example, not a benchmark across workloads); requires a secure sandbox, resource limits and monitoring. Source: https://www.anthropic.com/engineering/code-execution-with-mcp
- Since deferral is already the default in current Claude Code, the incremental gain over a default setup is small; the gain is large versus any setup with `ENABLE_TOOL_SEARCH=false` or pre-deferral guidance still found in third-party articles (e.g. "10-20K tokens per server" is outdated for current versions).

**Trade-offs:** Deferred tools cost one extra ToolSearch round-trip when first used; code-execution pattern is a build project with security cost.

**Sources:** https://code.claude.com/docs/en/mcp#scale-with-mcp-tool-search, https://code.claude.com/docs/en/costs#reduce-mcp-server-overhead

---

### 6. Protect the prompt cache (stable prefix, no mid-session changes, right TTL)  [HIGH value because it multiplies everything else]

**What:** The API caches by exact prefix. Cache reads are billed at 0.1x base input (Anthropic caching post: "one tenth"; pricing table agrees: Sonnet 5.5 $2 -> $0.10). Anything that changes the prefix rebuilds the whole conversation uncached.

**What breaks the cache (official list):** switching models (each model has its own cache); changing effort on older models (not on the 5.5-generation/Fable 5.1); turning fast mode on/off; adding/removing tool definitions (MCP connect/remove when tool search is off; denying an entire tool when tool search is off); enabling/disabling plugins with MCP servers; compaction (by design, but system-prompt and project-context layers stay cached); accumulating many images (batches of oldest are dropped); upgrading Claude Code; a changed system prompt (e.g. different `--append-system-prompt`) on a NEW session. Actions that keep the cache: editing CLAUDE.md mid-session (it simply does not apply until /clear, /compact or restart), permission-mode changes, output-style changes (mid-session), skills/commands, `/rewind`, spawning a subagent, `/recap`.

**How to apply in the console:**
1. Choose model/effort/tools/system prompt/MCP per agent at spawn time and never change them mid-process. To change, start a new agent (hand-off via file, see #8).
2. Keep per-agent configs deterministic and identical across runs of the same role (same flags, same `--append-system-prompt-file` text, same tool order) so parallel/sequential agents of the same role can share the prefix. Cache scope in Claude Code is per machine + directory; "Sessions you run in parallel in the same directory build matching prefixes and can read each other's cache. Sequential sessions share the prefix only when the git status snapshot matches."
3. `--exclude-dynamic-system-prompt-sections` (in `--help`; "Improves prompt-cache reuse across users and machines"; only with the default system prompt, ignored with `--system-prompt`): moves cwd/env/memory paths/git status into the first user message. Useful when agents run in different worktrees. Marginally weaker adherence to that moved text.
4. TTL: on a Claude subscription within plan usage, the **main conversation (including `-p` and stream-json turns) already gets the 1-hour TTL**; subagents, compaction, forks and titles get **5 minutes** by default. Once you spill into usage credits, the main conversation drops to 5m. Overrides: `CLAUDE_CODE_PROMPT_CACHE_TTL=1h|5m`, `CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL`, settings `promptCacheTtl` / `subagentPromptCacheTtl`, `ENABLE_PROMPT_CACHING_1H=1` (both buckets), `FORCE_PROMPT_CACHING_5M=1` (needs 2.1.242+; OK). 1h writes are 2x base input vs 1.25x for 5m, so 1h only pays if the agent idles 5-60 min between turns.
5. A long-lived stream-json process keeps its prefix warm only while turns arrive within the TTL. An agent idle more than 1 h (or 5 m for subagents) pays a full uncached re-read on its next turn. Prefer finishing and discarding idle agents over leaving them open; or `--resume` knowingly.
6. Don't disable caching (`DISABLE_PROMPT_CACHING*`); it's only for debugging.
7. Dashboard feature: show per-agent cache hit ratio. Claude Code's `/usage` "Prompt cache (main)" line (needs 2.1.251+; likely-cause text needs 2.1.260+) reports hit share, misses and warm/cold; or compute from `usage.cache_read_input_tokens` vs `cache_creation_input_tokens`. Confirm TTL actually used via `claude -p "hello" --output-format json` and read `usage.cache_creation.ephemeral_1h_input_tokens`.

**Evidence:** Anthropic engineering (Thariq's "Prompt caching is everything" post): Claude Code treats cache hit rate like uptime and declares incidents when it drops; ordering static-first; "at 100k tokens into an Opus conversation, switching to Haiku for an easy question costs more than letting Opus answer" because the Haiku cache must be rebuilt; use a subagent instead. No hit-rate target published.

**Trade-offs:** None for stability; the cost is design discipline (immutable agent configs).

**Sources:** https://code.claude.com/docs/en/prompt-caching, https://claude.dev/blog/lessons-from-building-claude-code-prompt-caching-is-everything/ (redirect from https://claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything), https://platform.claude.com/docs/en/about-claude/pricing

---

### 7. Cap loops and output: turns, budget, output size, concise style, structured output  [MED]

**How:**
- `--max-turns N` (print mode; exits with an error when reached) or `CLAUDE_CODE_MAX_TURNS`. Pick per role (e.g. 8 for lookups, 30 for coders). With stream-json input, a queued message still starts a new turn with its own limit.
- `--max-budget-usd X` (print mode only). On Max the dollar figure is a local estimate at list price, still a usable proxy cap. Note the cap stops background work too.
- Output: `CLAUDE_CODE_MAX_OUTPUT_TOKENS` (per-request cap; model-dependent default, 32,000 for unrecognised IDs; whether thinking counts toward it is UNVERIFIED so test before relying on it), `BASH_MAX_OUTPUT_LENGTH` (default 30,000 chars, max 150,000; lower to e.g. 10,000), `CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS` (default 25,000), `bashOutputMaxChars` setting.
- Concise output: built-in **Concise** output style (v2.1.237+; "leads with the result, no preamble/narration/recaps; answers simple questions in 1-3 sentences", keeps full length for errors/safety). Apply via `--settings '{"outputStyle":"Concise"}'` (value is case-sensitive) or `/output-style concise` (works in `-p`, needs 2.1.269+). Or put a one-line brevity rule in `--append-system-prompt`.
- Structured results: `--json-schema` with `--output-format json` returns a `structured_output` field; use it for agent-to-agent handoffs to avoid prose.
- Avoid the Explanatory and Learning styles (longer by design).

**Evidence:** Anthropic gives no percentage for Concise. Third-party "caveman" prompt compression: measured -43% output tokens in "ultra" mode on one task (computingforgeeks; single task, single run) and total -37% to -38% on that task, with the author warning the total is inflated by task structure; the repo's own average is 65% output reduction over 10 prompts (vendor). A 619-byte CLAUDE.md of 11 brevity rules measured -40% total tokens on the same single run, but it adds input tokens every turn so it only pays off for output-heavy work. **All single-run, low confidence.** Output tokens are the most expensive per token (5x input at list price), so shortening replies is plausibly worthwhile, but magnitudes are unproven for agentic coding where most tokens are input.

**Trade-offs:** `--max-turns` hard-stops can leave work half-done; output caps can truncate; terse style hurts readability of audit trails (consider keeping full style only for the final report).

**Sources:** https://code.claude.com/docs/en/cli-reference, https://code.claude.com/docs/en/output-styles, https://code.claude.com/docs/en/env-vars, https://computingforgeeks.com/reduce-claude-code-token-usage-tools/

---

### 8. Multi-agent design: fewer agents, compact hand-offs via files, subagents for noisy work  [HIGH if you would otherwise run many agents]

**What and evidence:**
- Anthropic's multi-agent research system: agents use about 4x more tokens than chat; multi-agent about 15x. Token use explained about 80% of performance variance on BrowseComp. They say multi-agent is a poor fit for work with shared context or many dependencies, "such as most coding tasks". Agent teams in Claude Code: about 7x tokens when teammates run in plan mode (Anthropic costs page). Source: https://www.anthropic.com/engineering/multi-agent-research-system, https://code.claude.com/docs/en/costs#manage-agent-team-costs
- Each additional agent process pays the fixed overhead (#4) and builds its own cache (#6). So the cheapest default for the console is ONE agent per coherent task, parallel agents only for genuinely independent work.
- Scale effort to complexity (Anthropic): simple fact-finding = 1 agent, 3-10 tool calls; comparisons = 2-4 subagents, 10-15 calls each; early agents wasted tokens spawning 50 subagents for simple queries. Put an explicit rule in the lead's prompt.
- Subagents (within one process) for verbose operations: tests, log processing, doc fetching keep raw output in their own context and return a summary. Anthropic: subagents should return condensed summaries of about 1,000-2,000 tokens. Subagents still count against usage; they don't read the parent's cache (their own 5m cache), but forks do inherit the parent's prefix.
- Pass files, not transcripts: have each agent write its result to a shared workspace file (NOTES.md, results/<agent>.md, JSON) and pass only the path plus a 5-10 line summary to the next agent. Anthropic describes this as avoiding "game of telephone" losses and the token overhead of copying large outputs through conversation history. Structured note-taking (NOTES.md/to-do) lets an agent restart with a clean context and reload only notes.
- Dashboard implication: build "handoff = short summary + file path" as the default and keep the full transcript in the UI only (never re-feed it).
- Use `--agents` JSON to define cheap read-only specialists (`model: haiku`, `tools: Read, Grep, Glob`, `maxTurns`), and `--append-subagent-system-prompt(-file)` (print mode only) to give them brevity rules.

**Trade-offs:** Compaction of context into summaries loses nuance; files need a convention and locking when multiple agents write.

**Sources:** URLs above plus https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents, https://code.claude.com/docs/en/sub-agents (context isolation, frontmatter)

---

### 9. Filter tool output before it reaches the model (hooks, targeted prompts)  [MED, situational]

**What:** Large Bash/log/test output is re-sent on every later request until compaction. A `PreToolUse` hook can rewrite the command (`hookSpecificOutput.updatedInput`) so only failures/ERROR lines come back; Anthropic's example turns "tens of thousands of tokens" into "hundreds". Also: give specific prompts naming files/functions rather than "improve this codebase" (avoids broad scanning); give verification targets; use plan mode before big changes to avoid rework; point at file paths instead of pasting; trim pasted logs to roughly 20-30 lines.

**How:** hook example is in the costs page (matcher `Bash`, script rewriting `npm test|pytest|go test` into `... | grep -A 5 -E '(FAIL|ERROR|error:)' | head -100`). Pass via `--settings <file>`. Note: with `--setting-sources`/`disableAllHooks` you must still load this one hook through `--settings`. Code-intelligence (LSP) plugins replace grep+read chains with go-to-definition (Anthropic: "reducing unnecessary file reads").

**Evidence:** Anthropic describes the effect qualitatively. Third-party "RTK" (output compressor) claims 60-90% on noisy output, but the computingforgeeks benchmark measured about 0% on a short task (so the claim only holds for noisy commands; **unverified**). Systemprompt.io claims "50,000+ tokens per task" saved by specific prompts (**self-reported example, unmeasured**).

**Trade-offs:** Over-filtering hides errors; a hook that breaks commands wastes turns. Keep filters scoped to known test runners.

**Sources:** https://code.claude.com/docs/en/costs#offload-processing-to-hooks-and-skills, https://code.claude.com/docs/en/best-practices

---

### 10. Switch off auxiliary/background model calls and chatty features  [LOW each, cheap to do]

- Prompt suggestions: `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false` (or `promptSuggestionEnabled:false`). In print mode `--prompt-suggestions` is opt-in, so just don't pass it. Anthropic: reuses the cache, "mostly cache reads plus a few output tokens".
- Session titles: `CLAUDE_CODE_DISABLE_TERMINAL_TITLE=1` skips the background small-model title request.
- Session recap: `CLAUDE_CODE_ENABLE_AWAY_SUMMARY=0` (interactive).
- `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` (telemetry/updates; not a token saver but removes noise; any non-empty value enables it, including `0`).
- No `/loop`, scheduled tasks, goal check-ins in agents: each fires a full-context request even while idle. `CLAUDE_CODE_GOAL_CHECKIN_MINUTES=0` turns off idle goal check-ins. Hold cross-session messages with `crossSessionInbound: "hold"`.
- `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` to stop agents spawning background shells/subagents that keep consuming.
- Anthropic's number: background summarization for `--resume` typically under $0.04 per session. `--no-session-persistence` / `CLAUDE_CODE_SKIP_PROMPT_HISTORY=1` avoid disk writes but also forfeit `--resume`; only for throwaway agents.
- Avoid fast mode (higher rate, separate cache) unless latency matters.

**Source:** https://code.claude.com/docs/en/costs#background-token-usage, https://code.claude.com/docs/en/env-vars

---

## Observability the UI should surface (enables the savings above)

- Every `result` message carries `usage`, `total_cost_usd` and `modelUsage` (per-model, includes subagents). **`usage` excludes subagents; use `modelUsage`/`total_cost_usd` for whole-tree accounting.** Per-step `output_tokens` in assistant messages is a placeholder; read output tokens from the result. Deduplicate assistant messages by `message.id` (parallel tool calls share one). In streaming input mode each turn emits a result; `total_cost_usd`/`modelUsage` are running totals for the call (don't sum them), `usage` is per turn; `/clear` resets totals. Resumed sessions already include earlier spend. Source: https://code.claude.com/docs/en/agent-sdk/cost-tracking
- Use `modelUsage[model].cacheReadInputTokens / (cacheRead + cacheCreation + input)` as the per-agent cache hit ratio.
- `/usage` on Max shows plan-limit bars and an attribution breakdown (share of recent usage by skill/subagent/plugin/MCP server) plus recommendations ("Trim ~/code/api/CLAUDE.md", "Switch from max to high effort"). Approximate and local to the machine. Source: https://code.claude.com/docs/en/costs#plan-usage-breakdown
- `/context` lists what occupies the window; `/skill-doctor` lists skill context cost.
- `system/init` event lists model, tools, MCP servers and loaded plugins: a free (post-hoc) check that a profile actually removed what you meant it to.

## Things that do NOT help (or are traps) in this setup

- `--bare`: needs an API key, not available on Max (see section 0).
- Switching model mid-session to "save money" (rebuilds the cache; see #6). Same for toggling `opusplan` plan mode and fast mode.
- `--allowedTools` as a prompt-trimmer: it only pre-approves permissions; `--tools` is the one that removes tools.
- Leaving 1M-window models unconstrained (#3).
- `MAX_THINKING_TOKENS` / disabling thinking on 5.5-generation and Fable models: no effect; use effort.
- Running many agents "for parallelism" on coding tasks (#8).
- Third-party token-saving plugins (token-savior -43%, caveman -37%, token-optimizer -18..23%, code-review-graph -5%, rtk about 0%): one task, one run each (sindresorhus/ky, Claude Code 2.1.116, Sonnet 4.5), with vendor-written ranges that are explicitly estimates; several have licensing limits. Not recommended as UI options without the user's own A/B measurement. Source: https://computingforgeeks.com/reduce-claude-code-token-usage-tools/

## Suggested UI option set (all backed above)

Per-agent: model (haiku/sonnet/opus/fable) | effort (low/medium/high) | tool profile (allowlist via `--tools`) | MCP servers (strict config) | load CLAUDE.md/memory/skills (on/off each) | git instructions (on/off) | system prompt mode (default / append / replace) | auto-compact window (100k/150k/200k/auto) | max turns | max budget | output style (default/Concise) | max output tokens | cache TTL (5m/1h) | disable background features (suggestions, titles, tasks). Global: shared-workspace-files handoff mode; "fresh session per task" vs "keep session"; subagent model force; live cache-hit-ratio and per-agent token meter (from `modelUsage`).

## Unverified / could not confirm (explicit list)

1. How Max quota weights models and cache-read/cache-write tokens (no official figure; community reports conflict).
2. Real-world % savings from effort=low, Concise style, `--tools` allowlists, `--strict-mcp-config`, and a replaced system prompt. Only qualitative or single-source numbers exist.
3. The "~20-30K fixed overhead" and "25K -> 8K by disabling built-in tools" figures (single community sources).
4. Whether `--safe-mode` works with `-p`/stream-json on Max and whether an empty `--setting-sources` value is accepted.
5. `CLAUDE_CODE_SIMPLE_SYSTEM_PROMPT` semantics (mentioned in output-styles docs; no definition found); `CLAUDE_CODE_SIMPLE` described by an unofficial site as collapsing the system prompt to about three lines.
6. Whether `CLAUDE_CODE_MAX_OUTPUT_TOKENS` also bounds thinking.
7. Anthropic's "85%" tool-search claim does not match its own numbers (77K -> 8.7K is about 89%); quote raw numbers.
8. 1M-context pricing/limits on Max for specific models were only partially read (model-config page truncated at 100K chars; the last 29K chars unread).
9. The settings-reference page (442K chars) was only read for the first 100K chars; defaults for `autoMemoryEnabled`, `claudeMdExcludes`, `bashOutputMaxChars`, `skillListing*` were not confirmed from it.

## Source list

Official docs: https://code.claude.com/docs/en/costs ; /prompt-caching ; /model-config ; /env-vars ; /cli-reference ; /headless ; /mcp ; /sub-agents ; /context-window ; /output-styles ; /skills ; /best-practices ; /tools-reference ; /settings-reference ; /agent-sdk/cost-tracking ; /agent-sdk/modifying-system-prompts
API pricing: https://platform.claude.com/docs/en/about-claude/pricing
Support: https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan ; https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work ; https://support.claude.com/en/articles/14552983-models-usage-and-limits-in-claude-code
Anthropic engineering: https://www.anthropic.com/engineering/advanced-tool-use ; /code-execution-with-mcp ; /effective-context-engineering-for-ai-agents ; /multi-agent-research-system ; https://claude.dev/blog/lessons-from-building-claude-code-prompt-caching-is-everything/
Practitioner: https://computingforgeeks.com/reduce-claude-code-token-usage-tools/ ; https://www.firecrawl.dev/blog/claude-code-token-efficiency ; https://systemprompt.io/guides/claude-code-cost-optimisation ; https://github.com/Piebald-AI/claude-code-system-prompts (prompt/tool token counts per version; not fetched in detail)
