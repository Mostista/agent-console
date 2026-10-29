# Literature notes (sources actually read = fetched page; "snippet" = search result only)

Fetched:
- Pricing page (platform.claude.com/docs/en/about-claude/pricing): Sonnet 5.5 $2 in / $2.50 5m write / $4 1h write / $0.10 read / $10 out; Opus 5.5 $4/$5/$8/$0.20/$20; Haiku 5.5 <=100K prompt $0.10/$0.125/$0.20/$0.01/$0.50, >100K $0.50/$0.625/$1/$0.05/$2.50 (whole request, incl. cache reads). Reads 0.05x base for Sonnet/Opus 5.5. 1h write = 2x base, 5m = 1.25x.
- CC model-config: default effort medium for Opus/Sonnet/Haiku 5.5; high elsewhere; xhigh default Opus 4.7. Thinking cannot be off on 5.5. Haiku 5.5 needs CLI >= 2.1.293. ultrathink -> xhigh needs 2.1.311.
- CC prompt-caching: subscription main conversation 1h TTL, subagents/compaction/forks 5m; CLAUDE_CODE_PROMPT_CACHE_TTL / CLAUDE_CODE_SUBAGENT_PROMPT_CACHE_TTL (2.1.242+). Effort change keeps cache on 5.5 (subscription/API key). Workflow fan-outs hold siblings 5s to share prefix. Cache scope = machine+directory (cwd announcement), parallel same-dir sessions share.
- CC costs page: agent teams ~7x tokens in plan mode; subagent requests draw usage; "Opus several times more per turn" (support page); model-specific limits exist ("You've hit your Opus limit").
- CC advisor page: server-side advisor tool, subscription-available, experimental; Sonnet main + Opus advisor; advisor reads full transcript uncached each call; needs feature-flag fetching; Haiku 5.5 main needs 2.1.293.
- Advisor blog (claude.com/blog/the-advisor-strategy, Apr 2026): Sonnet 4.6 + Opus 4.6 advisor: +2.7 pts SWE-bench Multilingual, -11.9% cost/task vs Sonnet alone; Haiku 4.5 + Opus advisor BrowseComp 19.7% -> 41.2%; vs Sonnet alone -29% score, -85% cost.
- Sonnet 5.5 prompting guide: effort calibration (medium for well-specified agentic coding, high for harder/longer); low can skip verification; "keep working" snippet makes low/medium sessions run LONGER and cost MORE; the "don't start extra rounds of review / reviewer sub-agents" snippet cut cost ~1/3 at MAX effort with no quality change; verification paragraph at low: rare skipped checks, "slightly higher cost".
- Kim et al. 2512.08296 "Towards a Science of Scaling Agent Systems" (abstract page): 260 configs, 5 architectures; +80.8% on decomposable financial reasoning to -70.0% on sequential planning; centralized verification limits error propagation; capability saturation (diminishing returns when single-agent baseline is high; snippet: ~45%); predictor picks best architecture 87%.
- MAST 2503.13657 (abstract): MAS gains on benchmarks "often minimal"; 14 failure modes (system design, inter-agent misalignment, task verification).
- Bai et al. 2604.22750 (abstract): agentic coding ~1000x tokens of code chat; input tokens dominate cost; up to 30x run-to-run variance; accuracy peaks at intermediate cost; models predict own cost poorly (r<=0.39).
- Smékal 2608.25399 (alphaxiv summary): Kimi K3, 5 SWE-bench Verified tasks, ~2,700 runs: output 2.7% of tokens but 51.1% of dollar cost at 96.3% cache hit; fresh input 13.4%; within-setting geometric SD x1.34; reducing turns is the bigger lever than trimming input context; minimal spec +29.7% tokens; removing acceptance scenarios +7% turns.
- Latitude blog (reasoning effort only matters without tests): Opus 5, 155 runs: with tests 18/18 at all effort levels; hidden-tests single task 0/13 low ... 8/13 max. Ceiling + one task, but trend significant.
- FrugalGPT 2305.05176 (abstract): cascade matches GPT-4 with up to 98% cost reduction or +4% accuracy at equal cost.
- RouteLLM 2406.18665 (abstract): >2x cost reduction in certain cases without quality loss.
- Strong-weak collaboration 2505.20182 (abstract): best strategy matches strong model at -40% cost; pipeline and context-based methods most efficient; weak-only underperforms (snippet).
- AI Agents That Matter 2407.01502 (abstract): accuracy-only leaderboards produce needlessly costly agents; jointly optimize cost and accuracy.
- ccusage README: local JSONL logs, LiteLLM prices, 5-hour block view; no Max-limit model.
- claude-code-router README: local proxy gateway (127.0.0.1:3456) to other providers with API keys; no savings/quality evidence; not applicable to Max-subscription CLI without changing ANTHROPIC_BASE_URL (and would break Max auth/advisor). Needs user approval to test.
- Piebald-AI/claude-code-system-prompts: tracks prompt strings up to v2.1.312; per-piece token counts (e.g. Explore subagent 862 tokens).

Snippets only:
- Max quota weighting for cache reads: unresolved; GitHub issue 45756 (full-rate claim) vs telemetry fits (~0x). No official statement.
- Model Cascading for Code 2405.15842: test-generation-gated escalation for code completion.
- Inverse scaling in test-time compute 2507.14417.
