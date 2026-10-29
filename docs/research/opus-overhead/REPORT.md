# Token efficiency: per-request and per-agent decisions (Opus researcher)

Researched 2026-10-29. The researcher couldn't write files, so the coordinator saved this report from its final message.

- **Setup:** CLI 2.1.285, Max subscription (OAuth), Windows 11.
- **Scope:** fixed per-request overhead, model routing, effort, prompt methods, cache economics, and multi-agent structure.
- **Test runs:** 59 claude runs plus 7 probes, about $6.4 at list price.
- **Files:** the harness, tasks and hidden tests are in this folder.

## 0. Winner

**Lean-Haiku-SA workers**

```
claude.exe -p --input-format stream-json --output-format stream-json --verbose
  --model claude-haiku-5-5 --effort medium
  --tools "Read,Write,Edit,Bash,Glob,Grep" --strict-mcp-config [--mcp-config <agent>.json]
  --exclude-dynamic-system-prompt-sections
  --append-system-prompt "<role text> Treat the task description and any spec/README as the source of truth; visible tests are often incomplete. Before finishing, go through each stated requirement and confirm the code meets it, then run the tests. When the work the user asked for is done and checked, stop and report. Don't add features, tests, files, docs or refactors that weren't asked for."
env (CLAUDE*/ANTHROPIC* stripped): ENABLE_TOOL_SEARCH=false CLAUDE_CODE_DISABLE_CLAUDE_MDS=1
  CLAUDE_CODE_DISABLE_AUTO_MEMORY=1 CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS=1 CLAUDE_CODE_PROMPT_CACHE_TTL=5m
```

**Confirmation tasks.** Neither was used for tuning:
- C1 inventory: a multi-file bug hunt.
- C2 router: a spec implementation.

Each arm ran 4 times per task. A pass means both the visible tests and the held-out hidden tests pass.

| arm | pass | input-side/run | output/run | list $/run |
|---|---|---|---|---|
| Sonnet 5.5 Lean medium (the plan) | 8/8 | 57.8K ± 28.0K | 4.1K ± 2.5K | $0.075 ± 0.037 |
| Winner | 8/8 | 218.7K ± 167.2K | 15.6K ± 11.2K | $0.012 ± 0.008 |
| ratio | equal | 3.4x | 3.5x | **0.15x** |

**Pass rates across all six tasks:**
- Haiku with the audit line: 11/11.
- Plain Haiku: 8/9. The one miss broke the spec while the visible tests still passed.
- Sonnet: 29/29.

**Caveat:** the winner only wins if Max weights usage roughly like API price. That weighting is unpublished, and the meter test in §2.9 was inconclusive. If raw tokens count instead, the best Sonnet-only setup is Lean plus the Ultra-lean v2 prompt (0.81x list cost, 4/4).

**Quality toggle:** a Sonnet review pass costs 0.41–0.71x of Sonnet alone, and it fixed the one miss.

| role | config |
|---|---|
| Worker | As above. The "quality" toggle adds a Sonnet review. Escalate to Sonnet on red tests, error_max_turns, a help request, or context over ~85K |
| Orchestrator | Opus 5.5, medium effort (Sonnet as "economy"). Tools: Read,Glob,Grep + console-mcp. 1h TTL. Delegate only independent packages. Summaries of 10 lines or fewer |
| Governor | Haiku 5.5, low effort. --tools "", --system-prompt, --setting-sources "", the `review` tool only. 5m TTL. A fresh process each review |

## 1. Test design

**Tuning tasks:**
- **T1 ledger:** 8 bugs, 4 of them only findable from the README.
- **T2 filterql:** a query-language spec with 13 hidden tests.
- **T3 jobqueue:** retries, backoff, timeouts, pause and onIdle, under a fake clock.
- **T4 confkit:** a rule-dense INI parser with 14 hidden tests.

**Confirmation tasks:**
- **C1 inventory:** 9 bugs, 6 of them only findable from the README.
- **C2 router:** 13 hidden tests.

**Grading:**
- Every task has a validated reference solution.
- Hidden tests are copied in after the agent exits, with the visible tests restored first.
- Tampering is recorded; none occurred.

**Metrics:**
- Input-side tokens (input + cache_creation + cache_read, whole tree), uncached tokens, output, and thinking.
- Requests, duration, the hidden-test fraction, and whether the agent ran tests.
- Max utilization.
- Cost, computed from list prices, with 1h and 5m cache writes priced separately.

**Harness:** claude.exe spawned directly, a clean environment, explicit model ids, --effort, bypassPermissions, and --max-turns 60.

**Ceiling effect:** Sonnet never failed. The 95% lower bound on the true pass rate is ~69% for 8/8 and ~76% for 11/11.

**Incidents:**
- Two runs were killed by a runner crash and re-run.
- One re-grade briefly touched four work folders that were still running. Their transcripts never referenced the hidden test, and grading now skips unfinished runs.

## 2. Results

In the tables, "x" means the ratio to Sonnet Lean medium on the same tasks.

### 2.1 Model

| config (T1–T4) | runs | pass | input x | output x | list $ x |
|---|---|---|---|---|---|
| Sonnet Lean medium | 8 | 8/8 | 1 | 1 | 1 |
| Haiku Lean medium | 9 | 8/9 | 2.80 | 2.77 | 0.14 |
| Haiku + audit, 5m TTL | 3 | 3/3 | 2.24 | 2.54 | 0.12 |
| Haiku Lean low | 2 | 2/2 | 2.06 | 1.90 | 0.10 |

- **Haiku's 100K line:** the largest Haiku request was 62K. Above 100K, Haiku bills the whole request at 5x, cache reads included.
- **Wrong numbers on CLI 2.1.285:**
  - Haiku 5.5 shows costBasis "unknown" and is priced at ~$5/$25, about 50x too high.
  - The reported window is 200K instead of 1M.
  - The `unrecognized_model` warning on stderr is harmless.

### 2.2 Cascade and review

**Escalating on red visible tests never catches a spec miss.** Every Haiku run passed its visible tests, including the one that broke the spec, so a cascade gated on visible tests would have shipped that miss (simulated T2 quality: 0.67).

**A Sonnet review pass (review.mjs) does catch it:**

| task | before review | after review | review cost | pipeline cost | Sonnet alone |
|---|---|---|---|---|---|
| T2 | 12/13 | 13/13 | $0.049 | $0.068 (0.41x) | $0.166 |
| T4 | 14/14 | 14/14 | $0.128 | $0.164 (0.71x) | $0.232 |

This is consistent with arXiv 2505.20182, where a strong-weak pipeline matched the strong model at 40% lower cost.

**Advisor tool:** not tested. It needs CLI 2.1.293+ to work with a Haiku 5.5 main model. Anthropic reports that Sonnet 4.6 with an Opus advisor scored +2.7 points at −11.9% cost.

### 2.3 Effort

- **Sonnet low:** 6/6 passed at 0.90x list cost. It was cheaper on T1 ($0.041 vs $0.072) but more expensive on T4 ($0.306 vs $0.232). Thinking is only 23% of Sonnet's output, so effort has little to cut.
- **Haiku low:** 2/2 passed at ~0.7x the cost of Haiku medium (T2 output 14.1K vs 24.3K). This is the next candidate, but Anthropic warns it may stop early on long prompts.
- **High and above:** not run, because Sonnet was already at the ceiling.

### 2.4 Fixed overhead

| Sonnet medium | runs | pass | input x | uncached x | output x | list $ x |
|---|---|---|---|---|---|---|
| Off | 2 | 2/2 | 1.19 | 1.40 | 0.75 | 0.99 |
| Lean | 8 | 8/8 | 1 | 1 | 1 | 1 |
| Ultra-lean v2 | 4 | 4/4 | 0.97 | 0.94 | 0.71 | 0.81 |

- **Where Sonnet's list cost goes on long tasks:** 59% output, 35% cache writes, 6% cache reads.
- **Lean saving:** on long tasks Lean saves ~20% of input tokens but ~0% of list cost. On short tasks the earlier −76% still stands.
- **Lean quality:** 43 of 44 Lean runs passed.

**Ultra-lean v2 prompt** (used with --system-prompt and --setting-sources ""):

> You are a coding agent working in the current directory with Read, Write, Edit, Bash, Glob and Grep tools. Read the spec/README and the relevant code before editing. Make minimal, correct changes. Treat the task description and any spec/README as the source of truth; visible tests are often incomplete. Before finishing, go through each stated requirement and confirm the code meets it, then run the tests. Do not edit tests unless asked. Keep working until everything the user asked for is done, and only stop to ask when you can't go on without the user or before a risky step. When the work the user asked for is done and checked, stop and report. Don't add features, tests, files, docs or refactors that weren't asked for. End with a brief summary of what changed.

**First-request prefix (Sonnet):**

| setup | tokens |
|---|---|
| Lean (6 tools) | 5,862 |
| Read,Glob,Grep only | 4,100 |
| no tools + a one-line system prompt | 507 |
| Off | ~26K |

Haiku's tokenizer counts 5,919 tokens with just the Read tool.

### 2.5 Prompt methods

- **The spec-audit line** took Haiku from 8/9 to 11/11, at +0–20% cost.
- **Two different stop/scope snippets:**
  - Anthropic's "keep working" paragraph RAISES cost at low and medium effort.
  - The "−1/3 cost, no quality change" result belongs to a different snippet ("don't start extra rounds of review … reviewer sub-agents"), and it was measured at max effort.
  - So keep only the scope paragraph. Add the review-rounds line only at xhigh or max effort.
- **"Think less" in the prompt** does not reliably reduce thinking. Use effort instead.

### 2.6 Cache

- **TTL:** main-conversation writes are ephemeral_1h. A resume after 11 minutes idle read 154,448 tokens and wrote 0. The 5m override is verified.
- **Write prices:** 1h writes cost 2x the base input price; 5m writes cost 1.25x. A 5m TTL saves ~11–13% of list cost for workers and the governor. Keep 1h for the orchestrator.
- **Cold resume:** after 62 minutes idle, a resume wrote 149,144 tokens (~$0.60). Warm, the same resume wrote 810 and read 153,638 (~$0.02). That's ~33x, so hand off instead of resuming a cold agent.
- **What breaks the cache:** a model switch, toggling fast mode, changing the tool set with tool search off, compaction, and a CLI upgrade.
- **What doesn't break it:** an effort change, on the 5.5 models with a subscription.
- **Parallel agents:** same-role agents with identical flags plus --exclude-dynamic-system-prompt-sections can share a prefix. Stagger their spawns by a few seconds; Claude Code's own fan-outs hold ~5 s.

### 2.7 Multi-agent

| T4 | pass | input-side | output | list $ |
|---|---|---|---|---|
| Single Sonnet (2 runs) | 2/2 | 134K | 14.5K | $0.232 |
| Sonnet orchestrator + 2 workers (1 run) | 1/1 | 298K | 20.1K | $0.445 (1.9x) |

Outside evidence:
- Kim et al. (arXiv 2512.08296): +80.8% on decomposable tasks, but down to −70% on sequential ones.
- Anthropic's research system used ~15x the tokens of a chat.
- Agent teams use ~7x.

### 2.8 Role overhead

- **Governor:** a 507-token prefix, versus 5.9K for Lean and ~26K for Off.
- **Orchestrator:** read-only tools save ~1.8K tokens per request.
- Quality on review work was not measured.

### 2.9 How Max weights usage

The meter is rate_limit_event.unifiedWindows.{five_hour,seven_day}.utilization.

| period | list $ | 5-hour meter | duration |
|---|---|---|---|
| Haiku block | $0.10 | 0.11 → 0.14 | 3.6 min |
| Sonnet block | $0.60 | 0.14 → 0.17 | 2.9 min |
| idle, no runs of mine | – | 0.17 → 0.18 | 44 s |

Background use was ~1%/min, about the same size as the test blocks, so the test was inconclusive. The long-running Opus sessions appear to dominate Max use.

## 3. Recommendations

### 3.1 Role defaults

Use the per-role settings in §0. Hand Haiku workers off at ~85K, not 100K.

### 3.2 Token panel

- **Cost-weighted usage** from the console's own price table, shown next to raw tokens.
- **The real Max meter** from rate_limit_event.
- **Self-calibration:** regress meter changes on per-model output, uncached and cache-read tokens.
- **Per agent:**
  - prefix size
  - the uncached / read / output split
  - context size against Haiku's 100K line
  - TTL and warm/cold state
  - whether it ran tests
- **Controls:**
  - model
  - effort (xhigh and max labelled "measured only")
  - mode (Lean default, Off, and Ultra-lean as experimental)
  - the review toggle
  - automatic TTL
  - escalation

### 3.3 BUILD-PLAN changes

1. **§2.1:** use only the scope paragraph, and add the audit line for workers.
2. **TTL:** 5m for workers and the governor, 1h for the orchestrator.
3. **§2.4:** set the role defaults from §0.
4. **Usage bar:** drive it from rate_limit_event.
5. **Spawn-cost estimates:** use the console's own price table, never total_cost_usd.
6. **CLI:** update to 2.1.293+ (needs the user's approval).
7. **Open question 3:** answered; explicit model ids are accepted.
8. **Orchestrator rules:** note that coupled work costs ~2x, and add a spawn cap.
9. **Builder tests:** use Haiku, with the console's own cost math.

### 3.4 Conflicts with recent build changes

- **Read guard:** no conflict.
- **Dropping --disable-slash-commands:** Lean doesn't block user settings, so the user's skills might appear in the worker prefix. **The coordinator checked this on 2026-10-30:** with --tools limited to the six core tools, the first-request token count was identical (10,805 tokens on Haiku 5.5) whether 28, 18, 12 or 2 skills were listed. The skill listing is not sent when the Skill tool is absent, so no change is needed.
- **Handoff threshold:** 100K is fine for Sonnet and Opus. For Haiku, use ~85K, because of the 5x tier above 100K.

## 4. Review of prior work

**What holds:**
- Lean as the default.
- --effort exists and defaults to medium.
- The 1h TTL on a subscription.
- Haiku pricing, including the 5x tier above 100K.
- Explicit model ids, direct spawning, and dedupe by message.id.
- Cache-% is a misleading measure.

**What's wrong:**
1. The stop/scope "−33%" is attributed to the wrong snippet.
2. "The CLI doesn't expose Max %" is false.
3. Cache reads for Sonnet and Opus 5.5 cost 0.05x the base input price, not 0.1x.
4. On CLI 2.1.285, Haiku 5.5's cost and context window are reported wrong.
5. The Haiku advice was too pessimistic: Haiku passed 21 of 22 runs, including 2/2 at low effort.
6. The mcp-overhead numbers were measured on Haiku 4.5.
7. The A/B test's "Off" baseline is specific to this machine.

**What's weak:**
- The A/B quality result was 21/21, at the ceiling.
- Sonnet config differences are within noise (SD 50–90%).
- All dollar figures are list-price proxies.
- Ultra-lean rests on 7 + 4 runs.
- The effort savings come from third-party claims.
- FrugalGPT and RouteLLM were measured on question-answering, not coding agents.

## 5. Ranked catalog

| # | Method | Measured / supported effect |
|---|---|---|
| 1 | Haiku 5.5 workers + audit line | −85% list cost, +240% raw tokens, equal quality |
| 2 | Lean | −20% to −76% input tokens |
| 3 | Role-shaped tool sets | prefix of 507 / 4,100 / 5,862 tokens |
| 4 | 5m TTL | ~−11–13% list cost |
| 5 | Avoid multi-agent on coupled work | splitting cost 1.9x |
| 6 | Hand off rather than cold-resume | avoids ~33x |
| 7 | Ultra-lean v2 | 0.81x list cost |
| 8 | Sonnet review toggle | 0.41–0.71x of Sonnet alone |
| 9 | Medium effort (Haiku low next) | Haiku low ~−30% |
| 10 | Scope paragraph only | avoids the cost increase from "keep working" |
| 11 | Cascade on visible tests | safety net only |
| 12 | Staggered spawns | not measured |

**Needs the user's approval to test:** claude-code-router, prompt-compression plugins, and the advisor tool on a newer CLI.

## 6. Unproven

1. How Max weights models and token types.
2. Quality on long-horizon work.
3. Quality differences among Sonnet configs.
4. Haiku at low effort combined with the audit line.
5. Orchestrator and governor quality.
6. The advisor tool.
7. The 5m TTL on Max.
8. Multi-agent (n=1).

## Files and sources

- **Harness:** exp.mjs, analyze.mjs, review.mjs, cold.mjs, prefix.mjs.
- **Tasks:** tasks/, ref/, hidden/, tasks.json.
- **Results:** results/ (all.jsonl, pipeline.jsonl, cold-results.jsonl, prefix-results.jsonl, explore-summary.md, confirm-summary.md).
- **Notes:** notes/.
- **Read in full:**
  - Anthropic's pricing page.
  - Claude Code docs: model-config, prompt-caching, costs, advisor.
  - Prompting Sonnet 5.5, and the advisor-strategy blog post.
  - Support article 14552983.
  - arXiv abstracts 2512.08296, 2503.13657, 2604.22750, 2305.05176, 2406.18665, 2505.20182 and 2407.01502, plus the alphaxiv summary of 2608.25399.
  - The latitude.so blog post on effort.
  - The READMEs of ccusage, claude-code-router and Piebald claude-code-system-prompts.
- **Search snippets only:** GitHub issue 45756, arXiv 2405.15842, and blog posts on multi-agent cost.
