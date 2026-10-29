# Review notes (draft for REPORT section a)

Verified / correct:
- Haiku 5.5 price $0.10/$0.50 and 5x tier above 100K prompt tokens: correct (pricing page). Tier applies to the whole request incl. cache reads/writes and output; per request.
- `--effort` exists in 2.1.285 help (low..max). CLI default medium for Opus/Sonnet/Haiku 5.5 (model-config). Precedence: env CLAUDE_CODE_EFFORT_LEVEL / --effort / /effort > settings > model default.
- 1h TTL on subscription for main conversation: correct; measured: ephemeral_1h on all main writes; resume after 11 min idle = 154,448 cache-read, 0 creation. Subagents/compaction 5m.
- Lean flag set works; first-request ~6K.

Wrong / imprecise:
1. Cache-read price: token-saving.md says reads "0.1x base input ... Sonnet $2 -> $0.10". Sonnet 5.5 / Opus 5.5 reads are 0.05x (pricing page footnote 2). Haiku 0.1x, Fable 0.025x. Number $0.10 right, multiplier wrong.
2. "Stop/scope snippet ~ -33% cost, no quality change" (quality-vs-tokens C4 #4, A11 table, BUILD-PLAN 2.1): Anthropic's -1/3 figure is for a DIFFERENT snippet ("don't start extra rounds of review ... reviewer sub-agents") measured at MAX effort. The "Keep working until ... done" snippet that BUILD-PLAN appends makes low/medium sessions run LONGER and cost MORE (Anthropic, Sonnet 5.5 guide). Only the second paragraph ("When the work ... is done ... Don't add features ...") is scope-limiting.
3. BUILD-PLAN open question 2 "CLI doesn't expose Max %": wrong. Every stream-json run emits `rate_limit_event.rate_limit_info.unifiedWindows.{five_hour,seven_day}.utilization` (0..1) plus resetsAt. Seen in all prior A/B streams.
4. `total_cost_usd` for Haiku 5.5 on CLI 2.1.285 is wrong: modelUsage costBasis "unknown", priced at ~$5/$25 (Opus-4.x-like fallback), ~50x too high; contextWindow reported 200000 (real 1M). Haiku 5.5 needs CLI >= 2.1.293 per docs. The A/B harness and BUILD-PLAN "spawn cost estimate" must use own price table.
5. mcp-overhead.md token numbers were measured on haiku-4-5 (alias), not Haiku 5.5; tokenizer differs (Haiku 5.5 counts ~30% more). Lean "~6K/step" for Sonnet came from ab-test (5.95K) so OK.
6. "Off" baseline in ab-test includes user's global MCP servers/connectors (56-94 tools), so the 76% saving is specific to this machine's config; versus a clean default it is smaller (mcp-overhead: B 25.8K vs A 27.4K, i.e. the user's MCP adds only 1.6K with tool search on). The Off overhead is mostly built-in tools + system prompt + auto memory, not MCP.
7. "Ultra saves 24% of total input-side tokens / 4% cost" - fine, but Ultra prompt also drops `--setting-sources ""` effects; not separable.
8. A/B quality claims: 21/21 at ceiling; quality-vs-tokens acknowledges it. Effort was not passed (default medium) - OK.
9. Cost weighting: dollars at list price. Max weighting unpublished (still true). Note Sonnet reads 0.05x makes cache reads ~1/40 of output per token; output and cache writes dominate list cost.
10. quality-vs-tokens A2: "Changing effort keeps cache on 5.5" - correct per prompt-caching page (subscription/API key; not Bedrock).
11. handoff.md: "/compact works in stream-json" later verified in mcp-overhead. OK.
12. token-saving #1: "Sonnet = 20x Haiku" correct for input/output; cache reads only 10x.
13. Anthropic support: "Opus costs several times more per turn than Sonnet" while list is 2x -> per-turn token volume differs too.
