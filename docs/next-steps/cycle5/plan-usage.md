# Plan usage by model: what is known, and how to measure it (cycle 5, 2026-11-11)

Question: on the Max plan, what does a Haiku 5.5 worker cost compared with a Sonnet 5.5 worker, measured against the 5-hour and weekly windows rather than list-price USD?

Labels used below: **[official]** means Anthropic documentation. **[measured-3p]** means a third party measured it. **[spec]** means speculation or unverifiable. **[repo]** means this repo's own data or code.

## Part 1. This repo's evidence

### Where the app reads usage [repo]

- Source: the stream-json event `rate_limit_event` from each `claude` child. The field is `rate_limit_info.unifiedWindows.{five_hour,seven_day}.{utilization,resetsAt}`. Other fields on the event: `status`, `rateLimitType` ("five_hour"), `resetsAt`, `overageStatus`, `isUsingOverage`. The type is in `shared/src/cli-events.ts:128-145`, the parser in `server/src/agent/parser.ts:583-591`, and the stored form in `shared/src/usage.ts`.
- Example from the fixture `server/test/fixtures/ab-lean-invoice.jsonl:3`: `"unifiedWindows":{"five_hour":{"utilization":0.02,"resetsAt":1793302200},"seven_day":{"utilization":0.36,"resetsAt":1793793600}}`.
- `utilization` is a fraction from 0 to 1. Every recorded value has **two decimals**, so one step is 1% of a window. A new reading arrives once per turn of any agent.
- `manager.updateWindows` (`server/src/agent/manager.ts:2395`) writes a `usage_snapshots` row only when a value changes. The row holds the time, the agent id, the utilization and the reset time for both windows (`server/src/store.ts:886`). The UsageBar text ("Week 23% / 5h 18%") is these two numbers.
- **There are no per-model windows.** The recorded events and fixtures carry only `five_hour` and `seven_day`. A search of the repo for `seven_day_opus`, `seven_day_sonnet` and per-model `rateLimitType` values found nothing. The parser would ignore extra keys anyway: the type allows them, but `onRateLimit` reads only the two windows.

### What was measured before (D7, `docs/evals/tokens.md` §4.4, 2026-10-31; summarised in `docs/evals/final.md` §3-4)

- **Setup:** 7 harness blocks with 34 runs in total, each a single agent or a small console task (todo-steps plus dice, about 88k tokens per Sonnet run and 188k per Haiku run). Concurrency was 2. The readings were the `usage_snapshots` rows before and after each block.
- **5-hour deltas:**

  | Arm | Blocks | Runs | 5h delta | Per run | Per million tokens |
  |---|---|---|---|---|---|
  | Sonnet | B1, B2, B7 | 18 | +0.05 | 0.0028 | 0.032 |
  | Haiku | B3, B4 | 8 | +0.02 | 0.0025 | 0.013 |

  The individual block deltas were +0.03, +0.01, +0.01 for Sonnet, and +0.02 and 0.00 for Haiku.
- **Conclusion drawn then:** a Haiku run costs "about the same" window as a Sonnet run. The stated range is 0.4x to 1.7x per run.
- **How far it can be trusted: weakly.**
  1. A single run is about 0.3 of one 0.01 step, so whole blocks moved by 0 to 3 steps. The rounding error at both ends is as large as the signal.
  2. **Other usage on the account was not controlled.** The 5h window rose 0.10 in the 20 minutes before B1 and 0.02 during B6 with almost none of the runs' own traffic. Every block delta has an unknown positive bias of the same size as the signal.
  3. The arms were not interleaved. Sonnet ran at 19:09-19:14 and 19:30, Haiku at 19:16-19:24, so outside use that drifted over time lands in one arm.
  4. The arms ran different task mixes: Haiku had no bakery block. Code also changed under the runs.
  5. The 5-hour limit itself may have changed since then (see Part 2).

  **What survives:** Haiku is not 4x Sonnet per run, which is what the CLI's USD says. Nothing finer is supported. The per-million-token ratio of 0.42x is fully compatible with outside use filling the Haiku blocks, so it does **not** rule out much cheaper Haiku tokens.
- **Pricing note [repo vs official]:**
  - `LIST_PRICES` in `evals/subagents/tokens.ts:61-63` uses Haiku 5.5 at $5 / $10 / $0.50 / $25 (uncached input, cache write, cache read, output) and Sonnet 5.5 at $2 / $4 / $0.20 / $10. These were fitted to the CLI's `costUsd`. The CLI misprices Haiku 5.5, whose id it does not recognise.
  - Anthropic's current API list prices (claude-api reference, cached 2026-11-03) are much lower for Haiku:

    | Model | Input $/MTok | Output $/MTok | Cache read $/MTok |
    |---|---|---|---|
    | Sonnet 5.5 | 2 | 10 | 0.10 |
    | Haiku 5.5, prompts up to 100K | 0.10 | 0.50 | not listed |
    | Haiku 5.5, prompts over 100K | 0.50 | 2.50 | not listed |

  - So the "Haiku cuts a team run by 65% at list price" figure depends on which price table produced it. Check that before quoting it.
  - If the plan meters by true API price, Haiku tokens would cost about 0.05x Sonnet's per token (0.25x above 100K prompts). D7 cannot tell this apart from 0.4x.

## Part 2. Public information

### Official (Anthropic help centre; the pages show only "updated this week / over a week ago")

- **[official]** Pro and Max have a five-hour session limit and a weekly limit. The weekly limit "applies across all models". Claude.ai, Claude Code and Desktop count against the same limits. Max is "five times the Pro plan's usage every five hours and every week". **Max and Ultra also have a separate weekly limit for Fable.** No page now mentions a separate Opus or Sonnet weekly limit.
  - https://support.claude.com/en/articles/11049741-what-is-the-max-plan
  - https://support.claude.com/en/articles/11145838-using-claude-code-with-your-pro-or-max-plan
- **[official]** Usage depends on conversation length and complexity, features and tools, "which Claude model you're chatting with" and the effort level. **No weights per model or per token type are published, and limits are not related to tokens or API price.** The five-hour period "starts with your first message" and resets five hours later. It is a fixed segment, not a rolling window. Anthropic may adjust limits at its discretion.
  - https://support.claude.com/en/articles/11647753-understanding-usage-and-length-limits
- **[official] Status line fields** (https://code.claude.com/docs/en/statusline):
  - `rate_limits.five_hour.used_percentage` and `rate_limits.seven_day.used_percentage`: 0 to 100.
  - `rate_limits.{five_hour,seven_day}.resets_at`: Unix epoch seconds.
  - These appear only for Pro, Max and Ultra, and only after the session's first response. A window can be absent and is dropped after its reset time.
  - The doc's example shows 23.5, which suggests sub-percent precision there **[unverified]**.
  - There is no per-model field.
- **[official]** stream-json `rate_limit_event`: not described in public docs. The shape above comes from this repo's captures.

### Third party

- **[measured-3p, unofficial endpoint and headers]** Claude Code reads `anthropic-ratelimit-unified-*` response headers, for example `anthropic-ratelimit-unified-5h-utilization: 0.07`, a 0 to 1 fraction.
  - The unofficial endpoint `GET https://api.anthropic.com/api/oauth/usage` returns `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `seven_day_oauth_apps` and `extra_usage`, with `utilization` in percent. The per-model windows are optional and absent on many accounts.
  - Sources: open-source client code indexed on docs.rs (cship `usage_limits.rs`, claude-usage `types.rs`, about 2026) and https://www.claudecodecamp.com/p/i-tried-to-reverse-engineer-claude-code-s-usage-limits (2026-04-01).
  - Whether this account's response carries a Fable or other per-model field today is **unverified**.
- **[measured-3p]** claudecodecamp, 2026-04-01. Max 20x, one user, one week, 25k calls, about 95% cache reads.
  - The author **assumed** utilization is priced at API rates. He did not derive it. His supporting observation is that utilization "barely moved" in cache-heavy sessions.
  - Median 5h window ≈ $164 API-equivalent (P25-P75 $104-$272). 7-day window ≈ $1,378. The 7-day Sonnet window was ≈ $843 from one session.
  - No per-model weights are given, and the 5h-window figure varies by a factor of 2.6.
- **[measured-3p, contradictory]** anthropics/claude-code #49302 (Max $100, 2026-04-15/16): about 186M tokens in 5 hours on Opus 4.6 (98% cache reads) did not hit the 5h limit. About 30M tokens on Opus 4.7 hit 100%.
  - The reporter claims cache reads were then charged at near-input weight. A commenter thinks cache reads are discounted in the 5h window but not in the weekly one.
  - There was no maintainer reply, and a bot closed the issue as stale.
  - Source: https://github.com/anthropics/claude-code/issues/49302
  - Similar reports: #24147, #54750, #86024 and #95222. None has an official answer.
  - Reading: cache-read weighting has **changed over time or differs by model**. It is not a stable published rule.
- **[spec]** Blogs claim usage is "cost-based" and that "Haiku barely dents it", for example https://usagebar.com/blog/claude-weekly-limit-all-models-explained and https://limitededitionjonathan.substack.com/p/why-you-keep-hitting-claudes-usage. None shows a measurement.
  - Issue #52502 (via claudeissues.com, not reachable) reports an Opus orchestrator with Haiku subagents using 22% of the 5h window in about 40 minutes.

**Bottom line:**
- Model weighting is **not officially documented**.
- The only documented model-specific limit is the separate weekly **Fable** limit, which is not relevant to Haiku or Sonnet.
- The best third-party evidence is consistent with weighting by API price but does not measure it.
- Cache-read weight is disputed and has apparently changed.
- **This has to be measured on this account.**

## Part 3. Measurement protocol (one page)

**Arms.**
- **S:** Sonnet orchestrator with Sonnet workers.
- **H:** Sonnet orchestrator with Haiku workers.
- Both arms use the same scenario, a team task of 150-400k tokens with fixed settings, the same `--plain`/console mode and the same effort.
- Keep per-model token counts per run from `tokens.json` (uncached, cache write, cache read, output, split by model).

**Validity conditions. If any fails, the block is void.**
1. **No other use of the account during the session.** That means no interactive Claude Code, no claude.ai, no other agents, and no researcher sessions like this one.
   - Check this with a null block: take a probe reading, idle 10 minutes, then probe again. The two readings must be equal. Repeat the null block at the end.
   - Today this condition is not met, so schedule the session when the user agrees to stop everything else.
2. All blocks lie inside **one 5h segment**: `five_hour.resetsAt` is identical in every reading. Start right after a reset, when the window reads at most 0.05, so that 100% is not approached.
3. The weekly `seven_day.utilization` stays below the cutoff. `overageStatus` and `isUsingOverage` must not change.
4. Same CLI version, settings and scenario. The harness code is frozen: do not merge during the session.

**Readings.**
- A *probe* is one `claude -p "ok" --model claude-haiku-5-5` in lean mode. It costs about 12k cache-read tokens, which is negligible. Record the last `rate_limit_event` it emits: `unifiedWindows.five_hour.utilization`, `.resetsAt`, `seven_day.utilization`, plus the full raw `rate_limit_info` so that any new per-model keys are kept.
- Take a probe before and after every block, as well as the `usage_snapshots` rows.
- **Once, as a check:** look at the statusline `rate_limits.five_hour.used_percentage` during a probe, or the unofficial `/api/oauth/usage`. If either has finer than 1% steps, use it as the reading. This is not verified.

**Size and order.**
- **Expected signal:**
  - Sonnet: about 0.032 of the 5h window per million tokens (D7, an upper bound). A team run of about 250k tokens is then about 0.008.
  - Haiku: between about 0.0005 per run (if priced at API rates) and 0.008 per run.
- **Resolution:** with 1% steps, each reading carries a rounding error of sd ≈ 0.003.
- **Design:** use 4 blocks per arm of 6 runs each, in the order **S H H S S H H S** (ABBA). This cancels linear drift and any warm-cache order effect.
  - Total: 48 runs, about 60-90 minutes, about 0.25-0.4 of the 5h window.
  - Per arm, the 8 boundary readings give an error sd of √8 × 0.003 ≈ 0.008 against an S total of about 0.19 (4%). For H the error is ±0.008 absolute.
  - That is enough to tell API-price weighting (H ≈ 0.6 × S per run, since only the orchestrator's share stays on Sonnet) from token weighting (H ≈ 1.7 × S).
- Run blocks back to back. Probes are the only gap.

**Arithmetic.**
- For block *b*: Δ5h_b = probe_after − probe_before, minus the null-block drift rate × duration (should be 0).
- **Window share per run** for arm A: W_A = Σ Δ5h_b / Σ runs_b over A's blocks.
- **Window share per million tokens** for arm A: W_A / mean tokens per run, both raw and list-price weighted.
- **Per model:**
  1. Each block gives one equation: Δ5h_b = w_S · T_S,b + w_H · T_H,b, where T is tokens per model in that block, either raw or weighted by type at the API price ratios (input 1, cache write 1.25-2, cache read 0.1, output 5).
  2. Solve for w_S and w_H by least squares over the 8 blocks. The blocks differ in their Sonnet/Haiku mix, so the system is solvable.
  3. Report w_H/w_S together with its bootstrap interval over blocks.
  4. Compare that ratio with the hypotheses: 0.05 (API price, prompts up to 100K), 0.25 (API price, prompts over 100K), 1.0 (raw tokens), 2.5 (the CLI's fitted price).
- **Weekly window:** record `seven_day` the same way. Expect a delta of only about 0.02-0.05 for the whole session, which is coarse, so report it only as a check that the weekly weighting is the same as the 5h one.
