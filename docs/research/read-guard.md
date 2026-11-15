# Opus research: in-session token reduction (context, tool output, handoffs)

> **Read with care (note added for v1, 2026-11-16).** The read guard (section 0) is in the product as
> `server/hooks/read-guard-hook.mjs`. Its measured gain (24% fewer uncached tokens, 5 runs per arm) is for work in an
> existing codebase with large files; in runs where agents wrote new files it never fired. Every arm passed every check, so
> "no quality loss" means no gross failure. Sections that refer to a build plan, a harness or other reports point at files
> that are in git under the tag `research-archive`. See `docs/FINDINGS.md`.


The researcher could not write files, so the coordinator saved this from its final report. About 60 Sonnet 5.5 test runs back it.

## 0. Winner

**Read guard**: `hooks/read-guard-hook.mjs`, a PreToolUse hook with matcher `Read`.

- **Trigger:** a Read with no offset/limit on a text file over 300 lines (`READ_GUARD_LINES`).
- **What the agent gets:** `updatedInput {...input, limit: 120}`, plus `additionalContext` giving the line count, an outline (symbol:line) and how to read more.
- **Second read:** guarded paths are stored in `FILTER_LOG_DIR/<session>/read-guard.json`. A second whole-file read of the same file passes untouched, so the agent can always see everything.
- **Cost:** 0 prompt tokens, about 50 ms per guarded read.

```json
{"hooks":{"PreToolUse":[{"matcher":"Read","hooks":[{"type":"command","command":"node \"<console>/hooks/read-guard-hook.mjs\""}]}]}}
```

**Confirmation design ("fleetbig").**
- **Codebase:** a car-rental library of about 4,000 lines that was never used for tuning. Modules are 400–450 lines, and the relevant code sits below line 340.
- **Per run:** one stream-json process does 4 tasks: fix 2 bugs, implement a feature from a spec, fix 2 regressions injected between turns, and implement a second feature.
- **Grading:** held-out tests for each step.
- **Runs:** 5 per arm, with arm order rotated.

| (mean ± SD) | Lean | Lean + hooks |
|---|---|---|
| Steps passed | 20/20 | 20/20 |
| Input-side tokens | 566.4K ± 19.7K | 465.1K ± 76.6K (−18%) |
| Uncached tokens | 38.8K ± 2.9K | 29.5K ± 2.8K (−24%) |
| Output tokens | 6.5K | 7.9K |
| Requests | 17.0 | 19.6 |
| Peak context | 44.5K | 35.1K |
| Estimated cost | $0.326 ± 0.019 | $0.284 ± 0.029 (−13%) |
| Read characters | ≈47K | ≈22K |

- **Statistics:** Mann-Whitney U=0 on uncached and input-side tokens (p≈0.008). On those two measures, every hook run was lower than every baseline run.
- **Behaviour:** the guard fired 1–2 times per run. Agents then made 4–6 ranged reads, against 0–2 in the baseline.

**Other datasets:**
- **shop (dev, n=2):** uncached 35.8K → 26.9K and cost $0.325 → $0.281, with 8/8 steps passed in both arms.
- **fleet (small modules, n=5):** the guard never fired. Uncached was 22.0K vs 22.7K and cost $0.206 vs $0.220 (noise), with 20/20 passed in both.
- **Single-prompt `-p` runs:** agents read files with `cat`, so the guard never fires there.

### Bash condenser (opt-in)

The parts are `bash-wrap-hook.mjs`, `bash-filter-cli.mjs` and `condense.mjs`.

- **Wrapper (PreToolUse):** `{ CMD\n} > LOG 2>&1; __ec=$?; node bash-filter-cli.mjs LOG $__ec; (exit $__ec)`.
- **Pass-through:** output under 1,500 characters, and output that isn't test output, is left unchanged.
- **Test output:** it drops passing lines, collapses repeated runs, keeps at most 3 stack frames, caps the result at 8,000 characters, and prints the path of the full log.
- **Measured gain on Sonnet:** none. Sonnet already pipes 100% of its test runs through grep or tail.

## 1. Review of the Sonnet work

**What holds:**
- Lean overhead of about 6.0K tokens per request (measured 5,986).
- The context formula, the stream-json event shapes, and deduping by `message.id`.
- The 1h cache TTL on Max (`ephemeral_1h_input_tokens`).
- "Cache-hit % is misleading."
- The ceiling-effect caveat.

**Errors:**
1. **The PostToolUse output filter cannot catch failing commands.** A Bash command that exits non-zero fires `PostToolUseFailure`, not `PostToolUse`; a hook that dumped every event verified this. Wrapping the command at PreToolUse with `updatedInput` works.
2. **The `/compact` fallback does nothing under Lean.** `--disable-slash-commands` makes it reply "isn't available" (2 of 2 runs). The earlier test in mcp-overhead.md §2.4 used `stream.mjs`, which didn't pass the Lean flags.
3. **"The Complexity Trap" is overstated.** Masking halves cost compared with the raw agent and roughly matches summarization. However:
   - Solve rate fell for Qwen3-32B (17.0 → 15.0%) and for Gemini Flash with thinking (40.4 → 36.4%).
   - The paper's costs exclude prompt caching.
   - The CLI has no way to edit past tool results.
4. **The 200K handoff threshold is unsupported.** Sessions peaked at 27–49K.
5. **Lowering `BASH_MAX_OUTPUT_LENGTH` loses failure details**, because the CLI cuts out the middle of long output.

**Weak:**
- The ceiling effect was repeated.
- The "filter output" lever was overrated for Sonnet.
- Third-party numbers are self-reported: rtk (bytes/4, no benchmark), claude-context (about 40%, no method), Serena (no numbers).

**Gaps:**
- Read volume, which is 40–60% of tool-result characters.
- Cache-write vs cache-read economics.
- Behaviour in stream-json mode vs `-p` mode.

## 2. Catalog (ranked)

1. **Read guard** (the winner, above). Evidence: in SWE-agent's ablation a 100-line file viewer scored 18.0%, against 12.7% for showing the full file. Our runs: −24% uncached tokens, −18% input-side tokens, −13% cost, with quality held. The cost is +15% requests and +21% output tokens.
2. **Hand off at a task boundary at about 100K.**
   - Evidence: Chroma's context-rot study and ACON (search snippet only).
   - Handing off after every task: −23 to −28% input-side tokens, but +27 to +84% uncached tokens and +9 to +27% cost, with quality held. So don't hand off after every task.
3. **Idle handoff after the cache expires** (see §3).
4. **Bash condenser:** opt-in.
5. **Auto-compact as a backstop only.** Running `/compact` between tasks cost +90% uncached tokens, +108% output tokens and +50% cost, the worst option tested.
6. **Guidance prompt:** no gain.
7. **Repo map:** adds about 1.5K tokens to every request. Not recommended.

- **Not possible in the CLI:** masking past tool results.
- **Needs user approval to test (third-party code):** LLMLingua, claude-context, Serena.

## 3. Handoff economics

- **Cost of one handoff (measured):** 3.7–8.3K uncached tokens plus 0.3–0.5K output tokens, about $0.02–0.035.
- **Saving on each later request:** $0.10/M × (C − C₀), where C is the context before the handoff and C₀ ≈ 15–30K is the context after it.
- **Break-even:** 8–14 requests at 40K context, 3–5 at 100K, and 1–2 at 200K.
- **Idle agent with an expired cache:** resuming rewrites the whole context at $4/M, so a handoff wins once context is above about 15–20K.

## 4. BUILD-PLAN changes

1. **2.1 Lean:** add the read guard for every agent, and remove `--disable-slash-commands`.
2. **2.3 Output filter:** use the PreToolUse wrapper instead of a PostToolUse filter, as an opt-in.
3. **Handoff thresholds:**
   - Soft threshold 100K, hard threshold 150K.
   - Auto-compact window 300K.
   - Idle handoff from 20–30K.
   - The handoff note is the agent's final report plus git state; 2,000 characters was enough.
4. **Token panel:**
   - Uncached tokens, and the cache-write vs cache-read split.
   - The number of guarded reads.
   - `unifiedWindows` utilization as the Max gauge.
5. **Don't:** run `/compact` routinely, put a repo map in the prompt, or add hygiene prompts.
6. **Test hooks in stream-json mode,** not `-p`.

## 5. Unproven

- How Max weights cache reads.
- Haiku and Opus behaviour.
- Other languages and toolchains.
- Read-guard quality on ambiguous code (only n=10).
- Sessions longer than 100K.
- The CLI's internal microcompaction.
- Interactions with effort levels.

## 6. Sources read

- **Claude Code docs:** hooks, context-window, env-vars.
- **Papers:** arXiv 2508.21433 (tables), arXiv 2405.15793 (ablation), Chroma Context Rot.
- **Anthropic:** context-management blog post.
- **READMEs:** rtk, aider repo-map, claude-context, Serena.
- **Not verified:** finisky.github.io.
- **Search snippets only:** ACON, CAT, Focus.

## 7. Reproduce

```
node harness.mjs gen && node seq.mjs gen && node projects/gen-fleet-big.mjs <scratch>/gen && node seq.mjs gen fleetbig
node seq.mjs run --seq fleetbig --arms cont,cont+hooks --reps 5 --conc 4
node summarize.mjs results/seq-results.jsonl
```

**Disclosed grading change:** step 4 of the fleet tasks now accepts `byClass.vehicles` as either a count or a list. The spec was ambiguous, and the change applies to all arms. Before the change, both arms failed that step in the same way.
