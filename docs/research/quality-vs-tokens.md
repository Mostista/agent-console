# Token savings vs. quality: evidence review, a small A/B test, and recommendations

Date: 2026-10-29. CLI under test: Claude Code 2.1.285, model `claude-sonnet-5-5`, Windows 11, Max subscription (OAuth, no API key, no `--bare`).
Goal (user's words): "the best methods for decreasing token usage while KEEPING QUALITY", with evidence rather than assumptions.

Contents: [Summary](#summary) | [Part A: evidence per method](#part-a-evidence-per-method) | [Part B: A/B test](#part-b-ab-test-off-vs-lean-vs-ultra-lean) | [Part C: recommendations](#part-c-recommendations) | [Sources](#sources)

Evidence labels used throughout:
- **measured (ours)** = we ran it in Part B or in `mcp-overhead.md`.
- **measured (vendor)** = Anthropic's own published numbers; not independently reproduced.
- **measured (paper)** = peer-reviewed or arXiv study with a benchmark.
- **anecdotal** = blog, interview, single run, or "vibes".
- **none** = I found no controlled evidence.
"Fetched" means I read the primary page this session; "snippet" means I only saw search-result text (flagged as secondary).

---

## Summary

1. **Fixed-overhead trimming (Lean) is the one method with strong evidence on both axes in our setup.** Across 21 real runs, Lean cut input-side tokens by about 76% (131K to 31K per task) and the list-price cost estimate by about 62%, and **all 21 runs passed both the visible and the held-out tests under all three modes**. The token result is robust (the gap is about 4 standard deviations). The quality result is weak: the tasks were too easy to discriminate (ceiling effect), n is small, and nothing here exercised long horizons, web access, subagents, or Skills.
2. **Ultra-lean saves very little over Lean** (about 1,050 tokens per request, about 17% of Lean's per-request overhead; about 24% of total input-side tokens; about 4% of estimated cost) in exchange for dropping Claude Code's default system prompt, whose quality effect on hard tasks nobody has measured. Ship it, if at all, as an opt-in experimental profile, not a default.
3. **Fixed overhead is about 91% of all input-side tokens in the Off mode** on small tasks (26.3K per request times about 4.6 requests). Long-horizon tasks shift the weight to accumulated context, where the literature supports short sessions, observation masking and early handoff.
4. **The most reliable "free" quality-neutral savings that Anthropic has measured itself are prompt-level scope/stop rules and effort calibration**, not terse-output instructions. Terse-output instructions have mixed evidence and, in our runs, visible output is a tiny share of tokens.
5. **Methods that cost tokens to buy quality** (multi-agent, high effort, extra verification) are real quality levers; the dashboard should treat them as paid upgrades, not as waste to eliminate.
6. **Unresolved gaps:** Haiku routing quality in our setup was not tested; Max quota weighting of tokens is unpublished (the dollar numbers are list-price proxies); and every claim about quality at long context is from synthetic or non-coding benchmarks plus vendor statements.

---

## Part A: evidence per method

### A1. Model routing by task difficulty

- **Evidence quality:** measured (paper) for chat/QA routing, **none** for coding-agent routing in a CLI; vendor guidance qualitative.
- **Quality impact:** Routing works when a cheap model is *verified* or *escalated*; it fails when a small model is trusted on long, multi-step work.
  - FrugalGPT (cascade of LLMs, stop when a scorer accepts the answer): matches the best single model (GPT-4) with up to 98% less cost, or +4% accuracy at equal cost. The 98% is the best case on its benchmarks (abstract; snippet).
  - RouteLLM (router trained on preference data): over 2x cost reduction on MMLU/MT-Bench without substantially lowering quality (paper abstract; snippet). A "85% cheaper at 95% quality" figure circulating in a blog was not found in the paper excerpts, so treat it as unverified.
  - Anthropic's own Haiku 5.5 guide (fetched): *"In long agent prompts, the model is more likely to skip a search, stop early, or skip a check at [low effort]."* "With a long coding-agent system prompt at `low` effort, it sometimes stops early and hands the task back"; moving low to medium "roughly halved early stopping" but "more than doubled the output tokens". Sonnet 5.5 guide (fetched): "For the hardest long-horizon work, an Opus model is the better choice." Haiku 5.5 is positioned for "classification, routing, extraction, and subagent tasks".
  - Anthropic multi-agent post (fetched): upgrading the model gave a larger gain than doubling the token budget (Sonnet 3.7 to Sonnet 4). Model choice is one of three factors explaining 95% of BrowseComp variance (tokens alone 80%).
  - Bai et al. 2026, 8 frontier models on SWE-bench Verified (fetched abstract): models differ greatly in tokens per task (two models used over 1.5M more tokens than GPT-5 on average), accuracy "often peaks at intermediate cost", and humans' difficulty ratings align only weakly with token cost. So price per token is not cost per solved task; and difficulty cannot be predicted cheaply (models predict their own cost with correlation up to 0.39).
- **Token impact:** list-price ratios (fetched, Haiku 5.5 page): Fable 5.1 $10/$50, Opus 5.5 $4/$20, Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50 per MTok in/out (Haiku is 5x dearer above 100K-token prompts; Haiku 5.5's tokenizer counts about 30% more tokens than Haiku 4.5's). Max quota weights per model are unpublished.
- **How to apply:** pick the model at spawn time with the full id (`--model claude-sonnet-5-5`; `haiku` alias resolves to an older model on 2.1.285). Never switch inside a running process (cache is per model; Anthropic's caching post says switching to Haiku at 100K Opus context costs more than letting Opus answer). Use a **cascade at the dashboard level**: cheap model plus an objective gate (tests/lint/schema); on gate failure or turn-cap, re-run with the next model or higher effort. Keep Haiku contexts under 100K tokens. Do not use Haiku at `low` effort for multi-step coding.
- **Gap:** I did not A/B Haiku vs Sonnet; no data on where Haiku 5.5 fails on our task types.

### A2. Effort levels

- **Evidence quality:** measured (vendor) for Opus 4.5 era; vendor guidance for the 5.5 family; **none** independent.
- **Quality impact:** Anthropic (Opus 4.5 launch, fetched): medium effort "matches Sonnet 4.5's best score on SWE-bench Verified, but uses 76% fewer output tokens"; at highest effort Opus 4.5 exceeds Sonnet 4.5 by 4.3 points using 48% fewer tokens. For Sonnet 5.5 (effort doc, fetched): "For agentic coding and multistep tool use, start at `medium` for well-specified tasks and move to `high` for harder or longer ones." At `low` Sonnet 5.5 "can skip verifying a change"; adding Anthropic's verification paragraph makes skipped checks "rare, with no measurable change in task quality and only a slightly higher cost per task". At `low`/`medium` on long agentic tasks it is "more likely to stop and check in". `xhigh`/`max` "much longer" thinking; for Opus 4.7 "max ... can lead to overthinking". Separate Anthropic-fellows paper ("Inverse Scaling in Test-Time Compute", snippet): on constructed tasks with distractors, longer reasoning made Claude models *worse*, so more thinking is not monotonically better.
- **Token impact:** effort scales every output token (thinking, text, tool arguments), not input. In our Part B runs output was only 1.6% (Off) to 5-7% (Lean/Ultra) of input-side tokens, but about 21% (Off) to 39-43% (Lean/Ultra) of the list-price cost estimate, because output costs 5x per token and the cache-read input is cheap. Anthropic notes asking the model in the prompt to "think less" "doesn't reliably reduce its thinking", so effort is the lever, not wording.
- **How to apply:** `--effort <level>` or `CLAUDE_CODE_EFFORT_LEVEL`. Claude Code's own default for Sonnet 5.5/Opus 5.5/Haiku 5.5 is `medium` (Claude Code model-config page, fetched); the raw API default for Sonnet 5.5 is `high`, so **always pass effort explicitly** so the dashboard is deterministic. Part B ran at the CLI default (I did not verify the exact effort sent; treat as medium). Presets: mechanical/subagent `low` (with verification text), default `medium`, hard debugging `high`, `xhigh`/`max` only after the dashboard's own eval shows a gain. Changing effort mid-session keeps the cache on 5.5-family models (per earlier survey).

### A3. Fixed-overhead trimming (the Lean modes)

- **Evidence quality:** measured (ours) for tokens; quality is measured (ours) but only on 4 easy/medium tasks; supporting measured (vendor/paper) evidence that *less tool surface does not by itself hurt and can help*.
- **Token impact (ours):** first-request input-side tokens: Off 26.3K (24.7K cold start; the user's global MCP servers and Skills are included), Lean 5.95K (-77%), Ultra-lean 4.90K (-81%). Per task (mean over runs): Off 131K, Lean 31K (-76%), Ultra 23.6K (-82%). The planned figures (27.4K / 9.0K / 6.0K) came from a haiku-4.5 run that also kept ToolSearch and one MCP tool, so the Lean/Ultra absolute numbers differ here; the direction and ratio hold.
- **Quality impact:**
  - Ours: 21/21 pass (see Part B). No sign of harm; no test file was modified by any agent.
  - Anthropic advanced-tool-use post (numbers as recorded in `token-saving.md`, not re-fetched): moving from loading all tool schemas to on-demand search raised MCP tool-selection accuracy 49% to 74% (Opus 4) and 79.5% to 88.1% (Opus 4.5) while cutting 77K to 8.7K tokens. RAG-MCP (arXiv 2505.03275, snippet): with many tools in the prompt, tool-selection accuracy was 13.6% vs 43.1% with retrieval-selected tools. Bloat hurts.
  - mini-SWE-agent (swebench.com "bash only" track, snippet): an agent with *only a bash tool* and ~100 lines of scaffold scores competitively on SWE-bench Verified (about 65% early with Sonnet 4, over 74% later; sources and versions disagree, and I found no same-harness comparison with a tool-rich scaffold). Suggestive (no head-to-head against a tool-rich scaffold was found) that a minimal tool set is sufficient.
  - Risk: Lean removes WebFetch/WebSearch/Task(subagents)/Skill/NotebookEdit/Cron etc., turns off CLAUDE.md, auto-memory and git context. Tasks that need any of these silently lose capability; this is a capability change, not a "quality at equal capability" change.
- **How to apply:** exactly the planned Lean flags (see Part B) via direct `claude.exe` spawn with an args array (a shell drops the empty `--setting-sources ""`). Offer tool-profile add-ons (Web, MCP server X, Subagents) instead of falling back to Off.

### A4. Early handoff vs. long context (context rot)

- **Evidence quality:** measured (paper) but mostly synthetic or non-coding; vendor statements conflict on severity; **none** on Claude Code sessions specifically.
- **Quality impact:**
  - Chroma "Context Rot" (July 2025, 18 models incl. Claude 4, GPT-4.1, Gemini 2.5; snippet): reliability drops as input grows even on simple tasks; distractors and position matter.
  - Du et al. (arXiv 2510.05381, snippet): accuracy fell 13.9%-85% as input length grew within claimed limits, even with perfect retrieval and even when irrelevant tokens were replaced by whitespace; reciting the evidence first mitigated it (up to +4% for GPT-4o on RULER).
  - Liu et al. "Lost in the Middle" (TACL; snippet): accuracy is best when evidence is at the start/end and drops in the middle; performance falls as context lengthens (older models).
  - Counter-evidence: Anthropic's Opus 5 guide (fetched) says its "instruction following, tool calling, and reasoning stay consistent throughout the window" (1M); no numbers. Anthropic's own harness moved from context resets (Sonnet 4.5) to compaction-only with Opus 4.5 (per `handoff.md`). So severity for current Claude models is unmeasured.
  - Cost side: Bai et al. (fetched abstract) find input tokens, not output, drive agentic coding cost; the 154:1 input:output ratio quoted by a secondary article is unverified. Accuracy saturates at higher cost.
- **Token impact:** every request re-reads the whole context (at 0.1x cache-read price when warm). In our runs the *fixed* prefix alone was 91% of Off's input-side tokens; for long sessions the *accumulated* history takes over, so total cost grows roughly quadratically with turns.
- **How to apply:** per `handoff.md`: soft handoff about 200K tokens at a turn boundary, hard about 350-400K, auto-compact as backstop. Treat the thresholds as heuristics (no published optimum). Our A/B did not exercise long contexts, so none of our data supports or contradicts them.

### A5. Compact tool outputs and output filtering

- **Evidence quality:** measured (paper) for observation masking; measured (vendor) for concise tool responses; anecdotal for hook filters.
- **Quality impact:**
  - JetBrains "The Complexity Trap" (arXiv 2508.21433; NeurIPS 2025; snippet): on SWE-agent/SWE-bench Verified, masking old tool observations halves cost vs the raw agent with *equal* solve rate vs LLM summarization (Qwen3-Coder 480B: 53.8% to 54.8% with masking); a hybrid saves a further 7%/11%.
  - Anthropic context editing (clearing old tool results; fetched): in a 100-turn web-search eval it cut tokens by 84% and made otherwise-failing workflows finish; context editing alone gave +29% and with the memory tool +39% on an internal agentic-search set (internal, no sample sizes, API feature not exposed in the CLI).
  - SWE-agent ACI paper (arXiv 2405.15793, snippet): purpose-built interface (concise search results, guarded edit with linting) gave 18.0% vs 11.0% for a shell-only agent on SWE-bench Lite with GPT-4 Turbo (+64% relative). A summary of the ablations reports efficient search and compact editing as essential and lint guardrails as helping recovery from bad edits (I could not see the ablation table).
  - Anthropic "Writing tools for agents" (fetched): a `response_format` concise mode used about one third of the tokens (206 vs 72 in the Slack example); Claude Code caps tool responses at 25,000 tokens; if you truncate, steer the agent with actionable messages. No accuracy numbers.
- **Token impact:** large when raw outputs are big (test logs, `git log`, greps); negligible on small tasks.
- **How to apply:** `BASH_MAX_OUTPUT_LENGTH` (lower, e.g. 10,000), `CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS`, a `PreToolUse` hook (pass with `--settings`) that rewrites known test commands to print failures only and writes the full log to a file whose path is printed (so nothing is lost). Over-filtering is the main quality risk; scope filters to known test runners.

### A6. Subagent summaries instead of transcripts

- **Evidence quality:** measured (vendor) for research tasks; anecdotal and contested for coding.
- **Quality impact:** Anthropic (fetched): a lead agent with subagents beat single-agent Opus 4 by 90.2% on an internal research eval, but multi-agent used about 15x chat tokens (agents about 4x), and the post names "most coding tasks" as a poor fit because of shared context and dependencies. Cognition ("Don't Build Multi-Agents", snippet) argues subagents given summaries make conflicting implicit decisions and that full traces should be shared. Anthropic's Opus 5 guide (fetched): delegation "multiplies cost and time when applied to small tasks"; "do not delegate work you can finish yourself in a handful of tool calls"; cap spawn depth/concurrency with `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH`, `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (check they exist on 2.1.285; the guide says older versions lack them).
- **Token impact:** helps only when the subagent's exploration is large and the main agent needs just the conclusion (keeps main context small); otherwise adds a second fixed overhead (own system prompt/tools, 5-minute cache TTL). Anthropic's context-engineering post advises condensed returns of about 1-2K tokens (figure from the earlier survey; not re-confirmed this session).
- **How to apply:** Lean has no Task tool. Offer Subagents as an add-on for read-only research agents; define a cheap `Explore` agent (`--agents` JSON) and have it write findings to a file, passing only the path plus a short summary (Anthropic: filesystem handoff "reduces token overhead from copying large outputs through conversation history"). Do not default to multi-agent for coupled code changes.

### A7. Caching stability

- **Evidence quality:** measured (paper) plus our own numbers; no quality effect (pure cost/latency).
- **Evidence:** Lumer et al. "Don't Break the Cache" (arXiv 2601.06007, snippet): across OpenAI/Anthropic/Google, caching cut API cost 41-80% and time-to-first-token 13-31% in 500+ agent sessions; keeping dynamic content at the end and excluding dynamic tool results beat naive full-context caching. Ours: cache-read share of input-side tokens was 72-92% per run; `mcp-overhead.md` showed resume/fork hits 99% reads when flags are identical.
- **Token/quality impact:** same quality, lower billed cost, lower latency. Caveat from our data: **cache-read percentage is a misleading KPI**; Lean/Ultra had a *lower* share (about 85%/82% vs 89%) yet 62-64% lower estimated cost, because the prefix is smaller and per-run content is a bigger share. Show absolute uncached tokens, not just a ratio.
- **How to apply:** immutable per-agent config (model, effort, tools, system prompt, MCP) for the process lifetime; identical flags across same-role agents; `--exclude-dynamic-system-prompt-sections` when worktrees differ; do not hot-swap the tool set. Details in `token-saving.md` section 6.

### A8. Concise-output instructions

- **Evidence quality:** mixed measured (paper/benchmark) on non-agentic tasks; **none** for agentic coding.
- **For:** Chain of Draft (Xu et al. 2025, snippet): matches or beats CoT with as little as 7.6% of the tokens on arithmetic/commonsense/symbolic tasks (GPT-4o, Claude 3.5 Sonnet). TALE (Han et al., ACL 2024, snippet): about 67-68% fewer output tokens with under 3-5% accuracy loss when a per-problem token budget is put in the prompt.
- **Against / caveats:** the same TALE reporting shows tiny budgets backfire ("token elasticity": the model overshoots) and a blunt "be concise" cost GPT-3.5 about 28% on math (secondary reporting). Giskard's Phare benchmark (snippet, vendor): short-answer instructions lowered hallucination resistance by up to about 20% on several models; whether Claude models were affected is reported inconsistently. Anthropic (fetched): on Opus 5, effort "controls thinking volume, not visible response length", so a short conciseness instruction is the way to shorten *visible* text; but a prompt that tells the model to think less "doesn't reliably reduce its thinking" (Sonnet 5.5, Haiku 5.5 guides).
- **Token impact:** only the visible text is affected. In Part B all output tokens (thinking, tool arguments and text together) were 1.6-7% of input-side tokens; most of that is hidden thinking and tool arguments, which brevity prompts do not reliably shrink.
- **How to apply / verdict:** low priority. If used, restrict to the final report ("lead with the outcome, at most N lines") and leave reasoning and tool use unconstrained; Anthropic's suggested wording for Opus 5 is "Keep responses focused, brief, and concise. ..." Do not call it quality-safe without an A/B on your tasks.

### A9. Plan-then-execute

- **Evidence quality:** anecdotal/mixed. Papers show planning helps long-horizon web tasks but without a clean ablation; no token-accounting study for Claude Code plan mode.
- **Evidence:** Plan-and-Act (Erdogan et al., ICML 2025, snippet): planner plus executor reached 57.58% on WebArena-Lite (v2 reported 54%); gains are confounded with synthetic training data, and no plan-free ablation was visible. Agentless (arXiv 2407.01489, snippet): a fixed localize-then-repair pipeline reached 27.33% on SWE-bench Lite at $0.34 per issue (v1), later 32.00% at $0.70 with patch validation: cheap, but a different design, not an ablation of planning. Anthropic best practices (per earlier survey) recommend plan mode before big changes to avoid rework. Anthropic's Opus 5 guide: the model "performs best when given the complete task specification up front and left to run".
- **Token impact:** planning adds tokens up front; it pays back only if it prevents rework on large or ambiguous tasks. On well-specified small tasks (Part B) it would be pure overhead; our agents solved them in 3-6 requests. `opusplan` mixes models, so each plan-mode toggle rebuilds the cache.
- **How to apply:** make it an optional per-task toggle ("plan first") for multi-file or ambiguous work; have the plan written to a file; execute in a fresh session reading that file (a cheap handoff). Not a default.

### A10. Retrieval vs. stuffing files

- **Evidence quality:** measured (paper) in QA; anecdotal for code agents.
- **Evidence:** Li et al. (EMNLP 2024 Industry, snippet): long-context models beat RAG on average when compute is sufficient, but RAG is much cheaper; the Self-Route hybrid keeps near long-context quality at lower cost. Du et al. (above): long inputs hurt even with perfect retrieval, so dumping files is not free. Claude Code switched from embedding RAG to agentic grep/glob; the engineer said the evidence was "vibes" plus some internal benchmarks (interview via secondary article). Anthropic's context-engineering post recommends "just-in-time" retrieval via paths, grep and glob.
- **Token impact:** reading by path/range instead of whole files or pre-pasting repositories keeps requests small; unquantified here.
- **How to apply:** give the agent file paths and function names in the task prompt (it then needs fewer Glob/Grep/Read calls; in Part B none of the prompts named files and Lean still solved every task in 3-5 requests, but those projects have 2-4 source files, so this says nothing about repo-scale search); avoid `@`-mentioning large files; keep CLAUDE.md short; let it `Read` with offset/limit.

### A11. Methods not in the original list

| Method | Evidence | Quality impact | Token impact | Apply |
|---|---|---|---|---|
| Stop-when-done / no-extra-review prompt | measured (vendor, fetched, Sonnet 5.5 guide) | at max effort, "cut session cost by about a third, with no change in quality" | about -33% (max-effort coding) | add "When the work ... is done and its checks pass, stop and report. Don't start extra rounds of review ..." to the appended prompt |
| Remove redundant verify/re-check instructions on Opus 5 | measured (vendor) | "no loss in quality" | fewer wasted tokens | do not add "double-check" boilerplate for Opus 5.5 |
| Verification paragraph (run real tests before "done") | measured (vendor) | prevents skipped checks at low effort | slightly more tokens | add for `low` effort and Haiku |
| Observation masking / tool-result clearing | measured (paper + vendor) | neutral to positive | about -50% (SWE-agent) / -84% (web search) | CLI has no switch; approximate with output caps, filter hooks, short sessions |
| Prompt compression (LLMLingua family) | measured on prose, **none** on code agents | risk: breaks paths/line numbers (vendor opinion) | up to about 20x on prose | do not ship |
| Hard caps (`--max-turns`, budget) | n/a | can truncate work | prevents runaway (Bai: up to 30x run-to-run variance on one task) | safety net only; surface "hit the cap" as a failure, not success |
| Test-gated cascade (escalate on failure) | measured (paper) analog: FrugalGPT | protects quality | pays only on failures | dashboard-level; see Part C |

---

## Part B: A/B test, Off vs Lean vs Ultra-lean

### Method

- Harness: `C:/agent-console/docs/research/ab-test/harness.mjs` (`validate`, `run`, `summarize`). Tasks in `tasks/`, reference solutions in `ref/`, held-out tests in `hidden/`, raw streams and results in `runs/` (`results.jsonl`, per-run `stream.jsonl`, `result.json`, final `work/`). No `node_modules` anywhere. Working copies were run under the scratchpad `ab-test/runs/`; the repo copy is identical.
- Every invocation: `claude.exe` spawned directly (no shell), environment stripped of every `CLAUDE*`/`ANTHROPIC*`/`AI_AGENT`/`BAGGAGE` variable, no API key, no `--bare`, `--model claude-sonnet-5-5`, `--permission-mode bypassPermissions`, `--max-turns 40`, `--no-session-persistence`, `-p "<prompt>"` with `--output-format stream-json --verbose`, a fresh copy of the task folder per run, cwd = that copy. Same prompt text per task in all modes. Effort was the CLI default (not overridden).
- Modes:
  - **Off**: no extra flags. This is the user's real default environment: global MCP servers (Roblox Studio etc.), 29 Skills, 56-94 tools (Roblox Studio plus, in some runs, claude.ai Docs/Drive/Gmail/Calendar connectors), user CLAUDE.md/memory if any.
  - **Lean**: `--strict-mcp-config --tools "Read,Write,Edit,Bash,Glob,Grep" --exclude-dynamic-system-prompt-sections --disable-slash-commands` with `ENABLE_TOOL_SEARCH=false CLAUDE_CODE_DISABLE_CLAUDE_MDS=1 CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1`. Default system prompt kept.
  - **Ultra-lean**: Lean plus `--system-prompt "<short prompt below>" --setting-sources ""` (empty value passed intact; init showed 6 tools and no MCP).
- Tasks (each a tiny Node project with a failing `node --test` suite; `validate` confirms each fails initially and that the reference solution passes visible and held-out tests):
  - **t1-invoice**: fix subtle bugs across `money.js` and `invoice.js` (floor vs round in cents, tax on the wrong base, missing clamp/qty default). 3/9 visible tests pass initially.
  - **t2-duration**: implement `parseDuration`/`formatDuration` from `SPEC.md` (units, `ms` vs `m`, sign, rounding half away from zero, no `-0`, error classes). 0/7 initially; the held-out suite has 11 stricter tests covering spec edge cases that the visible tests do not.
  - **t3-shipping**: refactor a switch plus three copy-pasted rate functions into a data table and add a new `dhl` carrier plus `listCarriers()`. The held-out suite also fails the run if a `switch` or per-carrier function remains. 5/9 initially.
  - **t4-cachekit** (added after the first 18 runs to get a harder bug hunt, 1 rep): five interacting bugs across `lru.js` (tail pointer on unlink), `ttl.js` (`>` vs `>=` expiry, expired entries not removed, `has` refreshing recency) and `cache.js` (expired counted as hit). 4/11 initially.
- Grading: after the run I restore the original visible test file (recording whether the agent changed it: none did), then run visible and held-out tests myself with `node --test`. "Pass" requires both.
- Metrics: from the stream. Input-side tokens = sum over distinct main-loop API requests (dedupe by `message.id`, `parent_tool_use_id == null`) of `input + cache_creation + cache_read`; verified equal to `result.usage` sum in all 21 runs. Output tokens, `num_turns`, `duration_ms`, `total_cost_usd` from the `result` event.
- Spend: 21 `claude` runs (18 planned + 3 for t4), total list-price estimate about $1.24.

### Results by run

| run | pass | visible | held-out | turns | API req | input-side tok | out tok | cache-read % | duration s | cost $ |
|---|---|---|---|---|---|---|---|---|---|---|
| t1-invoice off r1 | PASS | 9/9 | 4/4 | 4 | 4 | 111,605 | 634 | 88.2 | 16.5 | 0.0787 |
| t1-invoice off r2 | PASS | 9/9 | 4/4 | 6 | 5 | 144,249 | 1,115 | 90.3 | 17.4 | 0.0929 |
| t1-invoice lean r1 | PASS | 9/9 | 4/4 | 4 | 4 | 31,110 | 628 | 71.9 | 16.7 | 0.0457 |
| t1-invoice lean r2 | PASS | 9/9 | 4/4 | 4 | 4 | 30,819 | 626 | 89.2 | 10.5 | 0.0250 |
| t1-invoice ultra r1 | PASS | 9/9 | 4/4 | 4 | 4 | 25,487 | 572 | 71.6 | 9.6 | 0.0383 |
| t1-invoice ultra r2 | PASS | 9/9 | 4/4 | 4 | 4 | 25,247 | 636 | 90.0 | 21.3 | 0.0210 |
| t2-duration off r1 | PASS | 7/7 | 11/11 | 6 | 4 | 112,192 | 2,990 | 87.3 | 27.1 | 0.1066 |
| t2-duration off r2 | PASS | 7/7 | 11/11 | 6 | 4 | 111,864 | 2,827 | 87.4 | 26.1 | 0.1044 |
| t2-duration lean r1 | PASS | 7/7 | 11/11 | 5 | 4 | 30,128 | 2,507 | 84.1 | 21.1 | 0.0493 |
| t2-duration lean r2 | PASS | 7/7 | 11/11 | 5 | 4 | 30,127 | 2,482 | 87.5 | 24.5 | 0.0452 |
| t2-duration ultra r1 | PASS | 7/7 | 11/11 | 5 | 4 | 25,389 | 2,247 | 85.1 | 26.6 | 0.0419 |
| t2-duration ultra r2 | PASS | 7/7 | 11/11 | 4 | 3 | 19,189 | 2,154 | 82.5 | 19.4 | 0.0382 |
| t3-shipping off r1 | PASS | 9/9 | 6/6 | 10 | 5 | 148,596 | 3,220 | 89.6 | 29.4 | 0.1206 |
| t3-shipping off r2 | PASS | 9/9 | 6/6 | 8 | 4 | 115,770 | 2,797 | 87.2 | 24.2 | 0.1075 |
| t3-shipping lean r1 | PASS | 9/9 | 6/6 | 5 | 5 | 40,593 | 1,917 | 90.5 | 30.4 | 0.0419 |
| t3-shipping lean r2 | PASS | 9/9 | 6/6 | 3 | 3 | 22,188 | 1,619 | 85.9 | 12.9 | 0.0325 |
| t3-shipping ultra r1 | PASS | 9/9 | 6/6 | 7 | 3 | 20,693 | 2,313 | 77.5 | 19.4 | 0.0449 |
| t3-shipping ultra r2 | PASS | 9/9 | 6/6 | 7 | 3 | 20,792 | 2,359 | 78.8 | 19.3 | 0.0445 |
| t4-cachekit off r1 | PASS | 11/11 | 7/7 | 6 | 6 | 172,458 | 1,067 | 91.9 | 18.9 | 0.0983 |
| t4-cachekit lean r1 | PASS | 11/11 | 7/7 | 4 | 4 | 33,544 | 732 | 87.1 | 18.6 | 0.0305 |
| t4-cachekit ultra r1 | PASS | 11/11 | 7/7 | 5 | 4 | 28,581 | 784 | 85.0 | 11.7 | 0.0298 |

(`turns` is the result event's `num_turns`; `API req` is the count of distinct main-loop requests. Tables regenerate with `node harness.mjs summarize`; the same output is saved in `ab-test/summary.md`.)

### Results by mode (means over 7 runs each: 2+2+2+1 tasks)

| mode | pass (visible + held-out) | mean API req | input-side tok / task | first-request tok | out tok / task | cache-read % | duration s | est. cost $ / task |
|---|---|---|---|---|---|---|---|---|
| Off | 7/7 | 4.6 | 130,962 | 26,084 (24.7K with 56 tools, 26.3K with 94) | 2,093 | 88.8 | 22.8 | 0.1013 |
| Lean | 7/7 | 4.0 | 31,216 (-76%) | 5,954 (-77%) | 1,502 | 85.2 | 19.2 | 0.0386 (-62%) |
| Ultra-lean | 7/7 | 3.6 | 23,625 (-82%) | 4,898 (-81%) | 1,581 | 81.5 | 18.2 | 0.0369 (-64%) |

Spread (SD across the 7 runs): input-side tokens Off 22.5K, Lean 5.0K, Ultra 3.2K; output tokens about 800-1,000 in all modes. Fixed prefix share of input-side tokens (first-request tokens times requests / total): Off 91%, Lean 77%, Ultra 74%. Tool calls per run: Off 5.6, Lean 3.3, Ultra 4.1 (Off did more Glob/Read/Write; this bought no extra passes).

### How to read this (honestly)

- **Tokens:** the Off-vs-Lean gap is large relative to run-to-run noise (about 131K +/- 22K vs 31K +/- 5K), and it follows directly from the per-request overhead, so it will generalize to similar short tasks. For long sessions the absolute savings per request persist, but the *relative* savings shrink as accumulated context dominates.
- **Quality:** 21/21 passes, including the stricter held-out tests. With 7 runs per mode, a perfect score only rules out a true pass rate below about 65% (one-sided 95% bound) for each mode. So this test **cannot detect a modest quality loss**; it detects only a gross one. The tasks were also easy for Sonnet 5.5 (3-6 requests), a ceiling effect that hides the differences you would expect to appear under pressure: long contexts, ambiguous specs, many files, web access, subagents, or Skills.
- **Indicative, not conclusive.** Not covered: Haiku, Opus, other effort levels, repo-scale tasks, runs longer than about 6 requests, CLAUDE.md-dependent repos (Lean disables CLAUDE.md), tasks needing tools Lean removes, and repeated trials per task. The Off numbers depend on the user's own global MCP servers and Skills (the tool count varied 56 vs 94 between runs as MCP servers connected). Dollar costs are list-price proxies; Max quota weighting is unpublished.
- **Cache note:** cache-creation tokens per task averaged 14.2K (Off), 4.6K (Lean), 4.3K (Ultra); the first run of each mode paid the cold write, so costs reflect a lightly warmed state.
- Held-out tests include a few that depend on spec-literal behaviour (for example `quote('toString', ...)` must raise "Unknown carrier"); every run passed them.

---

## Part C: Recommendations

### C1. Modes to offer

| Mode | Offer? | Default? | Notes |
|---|---|---|---|
| **Lean** | yes | **yes (default)** | Measured -76% tokens, no pass-rate loss on our tasks; keeps Claude Code's default system prompt. Label what is removed (web, subagents, Skills, MCP, CLAUDE.md, memory, git context) and provide one-click add-ons (Web, selected MCP servers, CLAUDE.md on, Subagents). |
| **Off ("Full Claude Code")** | yes | no | For tasks that need the removed capabilities, or as the control in the dashboard's own A/B runs. Show the overhead (26K per request here) next to it. |
| **Ultra-lean** | yes, as **opt-in, experimental** | no | Only about 1.05K tokens per request (17% of Lean's overhead; 24% of total here; 4% of cost) beyond Lean. Quality risk is unmeasured outside four easy tasks, and the default prompt carries behaviours that Anthropic's guides say matter (verification, stopping, tool etiquette). Restrict to agents whose output is gated by tests/lint/schema. |

Should Ultra-lean ship at all? Yes, but gated: badge it "experimental", show a measured token/cost delta vs Lean, and keep a one-click rerun in Lean. If you want the saving without the risk, a cheaper alternative is Lean plus `--append-system-prompt` for role rules (about the same size, keeps the default guidance).

### C2. Ultra-lean system prompt (verbatim, as tested in Part B)

```
You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob and Grep tools. Read the relevant files before editing. Make minimal, correct changes that satisfy the task, its spec and its tests. Always run the tests to verify before finishing and fix any failure. Do not edit tests unless asked. When done, reply with a brief summary of what changed.
```

Candidate v2 (NOT tested; adds Anthropic's own scope/stop text, about +60 tokens; test before shipping): the line above plus
`Keep working until everything the user asked for is done, and only stop to ask when you can't go on without the user or before a risky step. When the work the user asked for is done and checked, stop and report. Don't add features, tests, files, docs or refactors that weren't asked for.`
(Source: Anthropic's Sonnet 5.5 and Haiku 5.5 prompting guides; they report this reduces mid-task check-ins at low/medium effort and cuts extra work.)
Note that `--setting-sources ""` also stops project settings, hooks and project permission rules from loading; pass anything the agent needs through `--settings`.

### C3. Defaults and guardrails

Defaults for new agents: model `claude-sonnet-5-5` (explicit id), effort `medium` set explicitly, Lean, `--max-turns 40`, auto-compact backstop, handoff at about 200K tokens.

Guardrails:
1. **Objective gate + cascade:** run the project's test/lint command at the end (or a Stop-hook check); if it fails, or the turn cap hits, offer one-click escalation (higher effort, then next model). This turns routing risk into a bounded cost.
2. **Never downgrade silently:** Haiku and `low` effort only on agents tagged mechanical/read-only, with contexts under 100K, and with the verification paragraph appended.
3. **No mid-process changes** to model, effort, tools, system prompt (cache breaks); change by spawning a new agent with a handoff file.
4. **Flag capability loss:** warn when a task prompt mentions web/URLs, Skills, MCP or `CLAUDE.md` while the mode lacks them.
5. **Treat cap hits as failures** (`error_max_turns`, `error_max_budget_usd`), never as success.
6. **Cap delegation:** if Subagents are enabled, set `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` and `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS` (verify on 2.1.285) and add Anthropic's "delegate only for large independent tasks" sentence.
7. **Output caps scoped:** lower `BASH_MAX_OUTPUT_LENGTH`, filter only known test commands, always save the full log to disk and tell the agent the path.
8. **Built-in A/B:** let the user rerun a finished task in Off/Lean/Ultra from this harness (it is already scripted) and record pass/fail plus tokens. Evidence on the user's own tasks beats all the literature above.
9. **Never gate quality on the Max-quota assumption:** display tokens and the list-price estimate as an estimate.

### C4. Ranked recommendations (evidence strength x size of saving x quality safety)

1. **Lean as default** (measured: -76% tokens, 21/21 pass). Add tool-profile add-ons.
2. **Session hygiene: short sessions, handoff at about 200K, backstop compaction** (supported by context-rot papers and masking results; thresholds are heuristic and untested here).
3. **Effort explicit and calibrated** (`medium` default, `low` only for mechanical agents with verification text; `xhigh`/`max` only after an eval) (vendor-measured).
4. **Stop/scope prompt snippet** appended to all coding agents (vendor-measured: about -33% cost at max effort, no quality change; verify at medium).
5. **Test-gated escalation cascade** instead of static big-model routing (FrugalGPT-style; protects quality).
6. **Cache-stable immutable configs and per-agent absolute token meter** (no quality cost; show uncached tokens rather than hit-rate %).
7. **Tool-output filtering for known noisy commands** plus output caps (measured for masking; scope carefully).
8. **Subagents/multi-agent only as an opt-in research profile** with file handoffs and spawn caps (costs tokens to buy quality).
9. **Plan-first toggle for large/ambiguous tasks** (optional; not a saver on small tasks).
10. **Concise-final-report line** (low value; do not market as quality-safe).
Do not ship: prompt-compression tools, third-party "token saver" plugins without the user's own A/B, `MAX_THINKING_TOKENS` tricks on 5.5-family models (no effect), `--bare` (needs API key).

### C5. Additional quality-safe items worth adding to the token panel

- **Fixed-overhead meter:** first-request input-side tokens and "overhead share" (91% in Off here) per agent, with what each flag removes.
- **Uncached tokens** (input + cache_creation) alongside the cache-read share.
- **Context size over time** (last main-loop request) with the handoff threshold marked.
- **Effort and model badge plus escalation button**, and the cascade history of a task.
- **Verification evidence:** did the agent run tests before finishing? (flag low-effort runs with no test command in the transcript.)
- **Capability-gap warnings** (above) and **tool-profile chips** (Web / MCP / Subagents / CLAUDE.md).
- **Subagent count and spawn cap** per agent, plus subagent token share (from `modelUsage`).
- **Run-to-run variance warning:** Bai et al. report up to 30x token variation on the same task; show ranges over repeated runs, not single numbers.
- **Cap-hit and cold-cache indicators** (resume of an idle session after cache TTL).
- **"Rerun in another mode" A/B button** using `harness.mjs`.

---

## Sources

Fetched (primary, read this session):
- Anthropic effort doc: https://platform.claude.com/docs/en/build-with-claude/effort
- Prompting Sonnet 5.5: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-sonnet-5-5
- Prompting Haiku 5.5: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-haiku-5-5
- Prompting Opus 5: https://platform.claude.com/docs/en/build-with-claude/prompt-engineering/prompting-claude-opus-5
- Haiku 5.5 overview (pricing, tokenizer): https://platform.claude.com/docs/en/models/haiku-5-5/overview
- Claude Code model config (default effort): https://code.claude.com/docs/en/model-config
- Opus 4.5 announcement (effort numbers): https://www.anthropic.com/news/claude-opus-4-5
- Context management (context editing numbers): https://claude.com/blog/context-management
- Multi-agent research system: https://www.anthropic.com/engineering/multi-agent-research-system
- Writing tools for agents: https://www.anthropic.com/engineering/writing-tools-for-agents
- Bai et al., token consumption in agentic coding: https://arxiv.org/abs/2604.22750

Search snippets only (secondary text; figures not checked against full papers):
- The Complexity Trap (observation masking): https://arxiv.org/abs/2508.21433 ; https://neurips.cc/virtual/2025/131688
- Chroma Context Rot: https://research.trychroma.com/context-rot
- Context Length Alone Hurts LLM Performance: https://arxiv.org/abs/2510.05381
- Lost in the Middle: https://arxiv.org/abs/2307.03172
- Don't Break the Cache: https://arxiv.org/abs/2601.06007
- Chain of Draft: https://arxiv.org/abs/2502.18600
- TALE token-budget-aware reasoning: https://arxiv.org/abs/2412.18547
- Giskard Phare short-answer study (via TechCrunch): https://techcrunch.com/2025/05/08/asking-chatbots-for-short-answers-can-increase-hallucinations-study-finds/
- RouteLLM: https://arxiv.org/abs/2406.18665
- FrugalGPT: https://arxiv.org/abs/2305.05176
- RAG-MCP: https://arxiv.org/abs/2505.03275
- SWE-agent ACI: https://arxiv.org/abs/2405.15793
- SWE-bench bash-only (mini-SWE-agent): https://swebench.com/bash-only.html
- Agentless: https://arxiv.org/abs/2407.01489
- Plan-and-Act: https://arxiv.org/abs/2503.09572
- RAG vs long context: https://arxiv.org/abs/2407.16833
- Inverse scaling in test-time compute: https://arxiv.org/abs/2507.14417
- Cognition, Don't Build Multi-Agents: https://cognition.com/blog/dont-build-multi-agents
- Claude Code agentic search vs RAG (interview via secondary report): https://officechai.com/ai/claude-researcher-explains-how-agentic-search-performed-better-than-rag-for-code-generation/

Local: `docs/research/token-saving.md`, `docs/research/handoff.md`, `docs/research/mcp-overhead.md`, `docs/research/ab-test/` (harness, tasks, raw results).

Search results that disagree or look unreliable and were not relied on: third-party pages quoting SWE-bench scores for Sonnet 5/Opus 5 of 80-97% (conflicting, saturated-benchmark claims); the "85% cost reduction" RouteLLM blog figure; the "154:1 input:output" ratio from a secondary write-up.
