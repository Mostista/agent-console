# Context handoff for long-lived headless Claude Code agents: research and recommendation

> **Read with care (note added for v1, 2026-11-16).** This is a reading of the documentation; no agent runs back it. The code
> uses its context-size formula (section 3.1), the note template and the fallback order (section 5). Its thresholds are
> superseded: measured sessions peaked at 27,000 to 49,000 tokens and the product hands off at 100,000, not 200,000. The
> `/compact` fallback does not work when slash commands are disabled. See `docs/FINDINGS.md`.


Research date: 2026-10-29. Local CLI checked: Claude Code 2.1.285. Docs fetched are the current code.claude.com / platform.claude.com pages.
No `claude` prompts were run (no usage spent). Only `claude --help` and `--version`.

Confidence tags used below: [DOC] = stated in official docs; [BLOG] = Anthropic engineering post; [PRAC] = practitioner/third party; [INFER] = my inference; [VERIFY] = could not confirm from docs, test empirically before relying on it.

---------------------------------------------------------------------------------------------------

## 1. Bottom line

There is no benchmark that proves one handoff method is best, and Anthropic's own position has shifted over time:

- Early harness (Sonnet 4.5): compaction alone was not enough because of "context anxiety", so Anthropic used context RESETS with structured handoff artifacts (progress file, feature list JSON, git, init.sh). [BLOG]
- Opus 4.5 and later: Anthropic dropped resets and ran one continuous session with the Agent SDK's automatic compaction. With Opus 4.6 it also removed sprint decomposition. [BLOG: harness-design-long-running-apps]
- Anthropic's Claude Code docs now say that with a 1M window "you'll rarely run out of context", and that the cost problem is paying for context you do not need on every turn. [DOC best-practices]

So the "best proven" approach for current models (Opus/Sonnet/Haiku 5.5) is a layered one, not a single trick:

1. Durable file-based state (notes + git), updated continuously. This is Anthropic's "structured note-taking" and the "claude-progress.txt + git" pattern. It is the only layer that survives every failure mode.
2. A dashboard-controlled handoff to a fresh session at a chosen, much-lower-than-1M threshold, at a turn boundary, using a structured handoff document plus deterministic state (git, event log).
3. Built-in auto-compact kept ON as a backstop (window set above your handoff threshold), not as the primary mechanism.

The reasons to hand off well below the 967K auto-compact point are cost and quality, not window capacity: every turn re-reads the whole context (cached reads are cheaper but still count against Max limits), cache expiry makes big stale sessions expensive to resume, and recall degrades as context grows ("context rot", Anthropic).

---------------------------------------------------------------------------------------------------

## 2. Strategy comparison

### 2.1 Built-in auto-compact

How it works [DOC context-window, prompt-caching, model-config]:
- Claude Code summarizes history with a separate model request (same system prompt, tools, history, plus a summarization instruction) and replaces history with the summary.
- After compaction it re-injects: system prompt/output style, project CLAUDE.md and unscoped rules, auto memory, skill descriptions, fresh git status, plan-mode plan. It re-reads up to 5 recently touched files (files over 5,000 tokens come back as path references only), re-injects invoked skill bodies (capped 5,000 tokens each, 25,000 total). Background commands/subagents keep running. SessionStart hooks with matcher `compact` run and add output to the compacted context.
- Lost: everything else in the conversation, including path-scoped rules and nested CLAUDE.md that loaded mid-session, tool outputs, and the reasoning chain. Anthropic: "Overly aggressive compaction can drop subtle details". [BLOG context-engineering]
- Default trigger: models with native 1M window (Fable, Sonnet 5+, Haiku 5.5, Opus 4.7+) auto-compact at about 967K tokens by default. 200K-window models compact at the 200K boundary. [DOC model-config]
- Also "idle compaction": on a 1-hour TTL, a session past about 200K tokens (`CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`, default 200000) that sits idle is compacted shortly before cache expiry (setting `idleCompaction`, v2.1.290+). This matters for a dashboard with idle agents. [DOC best-practices, env-vars]

Reliability/quality:
- Works unattended and is the thing Anthropic uses in its own long runs with Opus 4.5/4.6. [BLOG]
- Practitioners report lost file-edit state, forgotten constraints, dropped skills after auto-compact in constraint-heavy multi-file work. These are anecdotes, not measurements. [PRAC ianlpaterson.com; anti-compact project]
- Fires at an arbitrary moment (mid-task) and you cannot steer the summary at all: `custom_instructions` is `null` for auto. [DOC hooks]

Tokens/cost:
- One extra big request. Warm cache: reads the prefix from cache, "a fraction of what the context size suggests", most time spent generating the summary. Cold cache (after TTL): reprocesses everything uncached. [DOC prompt-caching]
- Next turn rebuilds the conversation cache for only the short summary.

CLI-driven dashboard implementation:
- Nothing to do; observe it. Stream emits `system` event subtype `compact_boundary` with `compact_metadata: { trigger: "manual"|"auto", pre_tokens }` AFTER completion. [DOC agent-sdk/typescript] A third-party issue says the stream goes silent for 1 to 3+ minutes during compaction with no "started" event (request closed "not planned"). [PRAC claudeissues.com #48740] Dashboard should show "compacting?" if an agent is silent while context is huge.
- PostCompact hook receives `compact_summary` (the generated summary text), useful to log. [DOC hooks]

Verdict: keep as safety net, do not make it the plan.

### 2.2 Manual `/compact` with custom instructions, triggered by the dashboard

How it works: same engine as auto-compact, but you choose the moment and the focus text: `/compact keep the API changes and the test commands`. Also configurable permanently via a "Compact instructions" section in CLAUDE.md. [DOC costs, best-practices]. PreCompact hook receives `trigger: "manual"` and `custom_instructions`. [DOC hooks]

Quality: better than auto because (a) done at a natural boundary, (b) focus text can pin goal, decisions, next steps. Still a lossy in-place summary; "it doesn't give the agent a clean slate" so context anxiety/degraded reasoning can persist. [BLOG harness-design] Anthropic's guidance on tuning compaction: maximize recall first, then trim for precision. [BLOG context-engineering]

Tokens: same as 2.1. Cheapest if cache is warm (do it right after a turn finishes, not after an idle gap).

Implementation: with `--input-format stream-json`, write a user message whose text is `/compact <instructions>`. Docs list which slash commands work under `-p` (user-invoked skills, `/model`, `/effort`, `/mcp`, `/config key=value`, `/output-style`, ...) but do not list `/compact` explicitly. A third-party wrapper's docs say slash strings in stream-json input are interpreted by the CLI. [VERIFY with a real test; this is the main thing to test before relying on 2.2 as a fallback.] Watch for `compact_boundary` with `trigger: "manual"` to confirm success, then read the next assistant `usage` to confirm context dropped.

Verdict: good fallback and a good "cheap handoff" for short-horizon continuity. Not a clean reset.

### 2.3 Structured handoff document + fresh session

How it works: the agent writes a state file (goal, decisions, done, next steps, key files, how to verify); the dashboard starts a NEW session whose first message points at that file; git and workspace carry the code state. This is the pattern in Anthropic's "Effective harnesses for long-running agents": initializer agent creates `init.sh`, `claude-progress.txt`, a JSON feature list (each with `passes` flag, agents may only flip `passes`), and an initial git commit. Every later session starts with: `pwd`, read git log + progress file, read feature list and pick the highest-priority failing item, run `init.sh`, run a basic end-to-end test, then work on ONE feature, commit and update the progress file at the end. [BLOG effective-harnesses] The Claude API memory-tool docs describe the same "multisession software development pattern" (progress log, feature checklist, startup script; update the log before the session ends). [DOC memory-tool]

Reliability/quality:
- Clean slate: removes context rot and context anxiety. Anthropic: reset's tradeoff is that the handoff artifact must carry enough state, and it adds "orchestration complexity, token overhead, and latency". [BLOG harness-design]
- Quality depends on the writer. If the doc is written at 900K by a degraded session, it is only as good as that session. Mitigation: hand off at a low threshold, and add deterministic state the dashboard collects itself (git status/HEAD/diff stat, last results, todo list, user messages from its own event log).
- JSON was used for the feature list because models overwrite it less than Markdown. [BLOG]
- Anthropic's own recent finding: for Opus 4.5+, resets were no longer needed for quality in their harness. So treat reset as a cost/hygiene/robustness tool, not a proven quality win. [BLOG harness-design]

Tokens:
- Write step: one turn inside the big context (cache warm = cheap reads + a few thousand output tokens), or on a fork (see 2.5).
- New session: starts at roughly system prompt + CLAUDE.md + handoff (maybe 15 to 40K), cache cold for that small prefix only. Every later turn is cheap versus staying at 200K+. After about 5 to 10 turns it is net-positive versus continuing in a big context. [INFER]
- Avoids the worst case: resuming a stale 800K session after the cache expired (full uncached reprocess). SessionStart(resume) even tells you `context_tokens`, `prompt_cache_likely_expired`, `estimated_cache_write_usd`. [DOC hooks]

Implementation: section 5.

Verdict: primary mechanism.

### 2.4 External memory files / notes that persist across sessions

How it works: the agent regularly writes notes outside the context window and re-reads them later ("structured note-taking"; Claude Code's todo list and a NOTES.md are the examples; Claude playing Pokemon kept maps and notes across context resets). [BLOG context-engineering]

Claude Code specifics [DOC context-window]: project-root CLAUDE.md, unscoped rules and auto memory are re-injected from disk after compaction and loaded at every session start. So a per-agent `STATE.md` referenced from CLAUDE.md (or `@import`) is automatically present in any fresh session, with no "read the handoff" prompt needed. Content in CLAUDE.md is cached as part of the prefix and edits mid-session do not apply until `/clear`, `/compact`, or restart (so write the live notes in a normal file, not CLAUDE.md, and have CLAUDE.md say "read STATE.md first"). [DOC prompt-caching]

The API-level memory tool (`memory_20250818`) and context editing (`clear_tool_uses_20250919`, `clear_thinking_20251015`) and server-side compaction (`compact-2026-09-04`, `compact_20260112`) are Messages API features. Claude Code does not expose them to you; they only matter if the dashboard ever drives the API directly instead of the CLI. The memory-tool docs recommend using memory plus compaction together for long-running agents: "compaction keeps the active context small... memory preserves the information that must survive summarization." The memory-tool system prompt snippet is a good model for your agent prompt: "ASSUME INTERRUPTION: Your context window might be reset at any moment, so you risk losing any progress that is not recorded". [DOC memory-tool]

Reliability: only as good as the agent's discipline in updating it. Enforce with prompt rules and a hook (see section 4). Cost: near zero. Verdict: always on, under everything else.

### 2.5 `--fork-session` and related variants

- `--resume <id> --fork-session` (or `--continue --fork-session`) copies the transcript to a NEW session id; original untouched. It does NOT reduce context: the fork carries the full history. "Allow for this session" permission grants are not carried into a new process. [DOC sessions]
- Uses: (a) safe handoff-writing: fork the big session, ask the fork to write the handoff doc, so the original stays clean if the attempt goes wrong; the prefix is identical so the cache may be hit (cache is keyed to model/prefix/dir; sequential sessions in the same dir share the prefix only if the startup git-status snapshot matches) [INFER, VERIFY]; (b) speculative branches/what-if; (c) parallel exploration.
- Other related mechanisms: `/clear` (new empty session; old one resumable); subagents (own clean context, return a summary of about 1 to 2K tokens, keep big reads out of the main context; Anthropic reports a substantial gain on complex research); `/rewind` + "Summarize from here" (partial compaction, interactive); `--resume` of a compacted session loads only the last summary plus later messages. [DOC sessions, BLOG context-engineering]
- Sessions created with `-p`/SDK are hidden from the picker and `--continue` but resumable by explicit ID (`claude --resume <id>` from any dir). [DOC sessions]

Verdict: a tool inside strategy 2.3, not a strategy by itself.

### Comparison table

| Strategy | Context after | Quality loss | Extra tokens | Control | Best use |
|---|---|---|---|---|---|
| Auto-compact | summary (+5 files, skills) | medium, unsteerable | 1 big request, any time | none | backstop |
| Manual `/compact <focus>` | summary | medium-low | 1 big request, you pick time | focus text | fallback, short-horizon |
| Handoff doc + new session | tiny, clean | low if doc good; fully inspectable | 1 write turn + small startup | full | primary |
| Notes/memory files | n/a | n/a | tiny | agent discipline | always on |
| `--fork-session` | full (no reduction) | none | cache-shared copy | n/a | safe doc-writing, branching |

---------------------------------------------------------------------------------------------------

## 3. Concrete answers

### 3.1 Measuring current context size from stream-json

Use the `usage` object on the LAST main-loop `assistant` message (the most recent API call), not the `result` event.

```
context_tokens = usage.input_tokens
               + usage.cache_creation_input_tokens
               + usage.cache_read_input_tokens
```

Evidence: Claude Code's own status line defines `context_window.total_input_tokens` as exactly this sum and `used_percentage` as this input-only sum divided by the window; "If you calculate context percentage manually from `current_usage`, use the same input-only formula". [DOC statusline]. The API compaction docs say the same for estimating the next request: add `input_tokens` and `output_tokens` of the last response, and with caching also add the two cache fields (because `input_tokens` counts only tokens after the last cache breakpoint). [DOC compaction-on-demand]. So:
- For "how full is the window now" use the three input fields (matches Claude Code's percentage).
- For "how big is the next request" you may add that message's `output_tokens`, but see the caveat below: in stream events output_tokens is a placeholder. The difference is small relative to 200K+ thresholds; ignore it or add the result-event output.

Pitfalls [DOC agent-sdk/cost-tracking]:
1. Parallel tool calls produce several `assistant` events with the same `message.id` and identical usage. Dedupe by id (or just take the latest; do not sum).
2. Skip events with `parent_tool_use_id != null` (subagent messages, when forwarded). The main context is only the main loop.
3. Per-step `output_tokens` is a placeholder (value at message_start). Real output tokens are on the `result` event.
4. `result.usage` is cumulative for the whole `query()` / turn (all steps) and excludes subagents. It is for cost accounting, NOT context size. Summing `cache_read_input_tokens` across steps would count the same prefix many times. `modelUsage` includes subagents and compaction and is the right field for whole-tree cost.
5. After a compaction the next assistant message's usage reflects the new, smaller context. (`current_usage` in the status line is `null` right after `/compact` until the next API call.)
6. `total_cost_usd` is a client-side estimate. On a Max subscription it is not billing.

Window size for the denominator: `/context`-style window is 1M for the 5.x models (next section). The SDK `ModelUsage` in the `result` event is documented to carry a context window per model; I could not confirm the exact field name (`contextWindow`) in the docs fetched [VERIFY]. Practical approach: hardcode per-model windows in dashboard config and cross-check against `modelUsage` once.

Event shape. The official docs describe the TypeScript SDK message types (stream-json uses the same objects) but I did not find a raw stream-json example of an assistant event in the docs. The shape below is assembled from the documented fields (message.id, message.usage with the four token fields, parent_tool_use_id, session_id) and the usual API usage object; the values and the nested `cache_creation` breakdown are illustrative [VERIFY once against real output, e.g. `claude -p ... --output-format stream-json --verbose` in a throwaway session]:

```json
{"type":"assistant",
 "message":{"id":"msg_01ABC...","role":"assistant","model":"claude-opus-5-5",
   "content":[{"type":"text","text":"..."}],
   "usage":{"input_tokens":8,
            "cache_creation_input_tokens":1450,
            "cache_read_input_tokens":182340,
            "cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":1450},
            "output_tokens":1}},
 "parent_tool_use_id":null,
 "session_id":"00893aaf-19fa-41d2-8238-13269b9b3ca0",
 "uuid":"..."}
```
Context here = 8 + 1450 + 182340 = 183,798 tokens.

Documented status-line `current_usage` example (same four fields, for reference): `{"input_tokens":8500,"output_tokens":1200,"cache_creation_input_tokens":5000,"cache_read_input_tokens":2000}`, giving `total_input_tokens` 15500, `used_percentage` 8 (against a 200000 window). [DOC statusline]

Documented result event (success arm) fields: `type:"result"`, `subtype:"success"`, `session_id`, `num_turns`, `result`, `stop_reason`, `total_cost_usd`, `usage`, `modelUsage`, `permission_denials`, `duration_ms`, `is_error`, `terminal_reason?`. Error subtypes: `error_max_turns`, `error_during_execution`, `error_max_budget_usd`, `error_max_structured_output_retries`. [DOC agent-sdk/typescript]. Use `session_id` from the first `system/init` event or any message to track the id.

Alternative exact method: the SDK documents that sending `/context` as a prompt attaches an `SDKContextUsage` payload as `context_usage` on the assistant message (Agent SDK v0.3.232+), and `SDKControlGetContextUsageResponse.apiUsage` has the four fields. This gives a category breakdown but costs a turn-ish round trip and a third-party doc says `/context` does not work headless; use the free per-message usage method instead. [DOC typescript; PRAC]

Another source: the transcript `.jsonl` at `~/.claude/projects/<project>/<session-id>.jsonl` (format internal and may change between versions; do not build on it). [DOC sessions]. Hooks also give `transcript_path` and `session_id`, and SessionStart(resume) supplies `context_tokens` directly. [DOC hooks]

### 3.2 Context window sizes and the handoff threshold

Windows [DOC model-config.md]:
- Sonnet 5 and later (so Sonnet 5.5): 1M by default.
- Haiku 5.5 (`claude-haiku-5-5`): 1M on the Anthropic API on every plan (prompts over 100K tokens cost more per token on the API).
- Opus 4.7 and later: 1M by default. The page does not name Opus 5.5 in that list, but 5.5 is later than 4.7, so 1M is inferred [INFER]. The same doc's version history says the `opus` alias resolves to Opus 5.5 from v2.1.280, `sonnet` to Sonnet 5.5 from v2.1.284, `haiku` to Haiku 5.5 from v2.1.293. Your local CLI is 2.1.285, so `haiku` may still resolve to an older model locally; pass full model IDs.
- Older: Opus 4.6 / Sonnet 4.6 are 200K unless `[1m]` (Sonnet 4.6 1M needs usage credits even on Max).
- `CLAUDE_CODE_DISABLE_1M_CONTEXT=1` forces 200K for 1M-native models.
- `exceeds_200k_tokens` in the status line is a fixed 200K check regardless of window.

Default auto-compact: about 967K tokens for 1M-native models. [DOC model-config]

Suggested handoff thresholds (my recommendation, heuristic, make configurable and tune from telemetry):
- Soft trigger: 200K tokens (about 20% of 1M). Mark agent "handoff due"; execute at the next turn boundary (after `result`, before sending the next prompt), or when the agent reaches a natural task end. Rationale: (a) Anthropic's context-rot finding that recall degrades as context fills, and its guidance to keep context small; (b) 200K is where Claude Code itself starts treating a session as big (idle-compaction default, `exceeds_200k_tokens`) and was the standard window all prior models worked in; (c) cost/limits: every turn re-sends the full context, and a stale >200K session pays a large uncached rebuild after cache expiry; (d) on Max, long contexts burn the 5-hour/weekly allowance faster [DOC costs "Why usage climbs in a long session"].
- Hard trigger: 350K to 400K (about 35 to 40%): hand off immediately after the current turn finishes, even if mid-task, with the "in progress" section filled in.
- Backstop: set Claude Code's own auto-compact window above that (e.g. 500K) so it only fires if the dashboard fails.
- Also trigger on: agent idle > cache TTL with context > ~100K (rather than resuming it; main-conversation TTL is 1 hour on a subscription within plan usage, 5 minutes otherwise), explicit user request, model switch (cache is per-model, a switch reads the whole history uncached), or a `compact_boundary` with `trigger:"auto"` (means the backstop fired; follow with a full handoff).
There is no published "best percentage"; Anthropic's own tests were at the old 200K window, where the Agent SDK compacted automatically. Treat 20% / 35-40% as starting points.

### 3.3 Can auto-compact be disabled or tuned? Yes. [DOC model-config, env-vars, commands]

- `DISABLE_AUTO_COMPACT=1` (env): disables automatic compaction (and idle compaction); manual `/compact` still works. Overrides the `autoCompactEnabled` setting.
- `autoCompactEnabled` (settings, any file; also `/config` toggle): turns auto compaction off/on.
- `DISABLE_COMPACT=1`: disables ALL compaction including `/compact`.
- Window tuning (not disable):
  - `--autocompact <auto|tokens>` CLI flag (confirmed present in local `claude --help`; "100k to 1M tokens"). One launch only.
  - `CLAUDE_CODE_AUTO_COMPACT_WINDOW` env, 100000 to 1000000; highest precedence; use plain numbers (suffixes like `200k` need v2.1.304+, local is 2.1.285). Caveat: with it set, the status line `used_percentage` is no longer relative to the compaction point.
  - `autoCompactWindow` settings key; `modelSettings.<model>.autoCompactWindow` per model (v2.1.288+); `/autocompact <n>` command.
  - `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` (1 to 100): percent of the window at which auto-compaction triggers; can only lower the threshold, not raise it.
  - `idleCompaction` setting (false to stop idle compaction, v2.1.290+); `CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS`.
  - `CLAUDE_CODE_MAX_CONTEXT_TOKENS`, `CLAUDE_CODE_DISABLE_UNKNOWN_MODEL_WINDOW_ENFORCEMENT` for gateway/unknown model IDs (not needed on the direct API).
- Recommendation: do not disable. Set the window as a backstop (e.g. `CLAUDE_CODE_AUTO_COMPACT_WINDOW=500000`) and `idleCompaction=false` (or leave it, but then idle-compact events will surprise the dashboard; with handoffs you want deterministic behavior, so disable). If you disable everything and your handoff logic fails, a runaway agent will hit the hard limit. Practitioners disable auto-compact to control timing [PRAC], but the 1M window plus the backstop makes that unnecessary.
- Pass these per agent process via `env` on spawn. Note `--bare` ignores hooks/CLAUDE.md and never reads OAuth/keychain, so it cannot be used with a Max subscription login (it requires `ANTHROPIC_API_KEY`). [DOC headless]

### 3.4 Hooks usable to automate a handoff [DOC hooks]

Hooks run in `-p` sessions (unless `--bare`) and come from user/project settings or `--settings <json>` per spawn. Hook events can be streamed with `--include-hook-events` (confirmed in `--help`). HTTP hooks POST the same JSON input to a URL, so the dashboard can be the receiver [DOC hooks, brief mention].

- Common input to every hook: `session_id`, `transcript_path` (written asynchronously, may lag the current turn), `cwd`, `permission_mode`, `hook_event_name`.
- `SessionStart`: `source` in `startup | resume | clear | compact | fork`. Can return `hookSpecificOutput.additionalContext` (wrapped in a system reminder at the start of the conversation; over 10,000 chars is saved to a file and Claude gets the path plus a 2,000-char preview; write as factual statements, imperative command-style text can trigger prompt-injection defenses) and, with `-p`, `initialUserMessage`, `sessionTitle`. Cannot block. On `resume`/`fork` it also gets `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired`, `estimated_cache_write_usd` (v2.1.251+). Use: (1) inject the handoff document into the NEW session (source `startup`) so it is present without a prompt turn; (2) after a compaction (source `compact`) re-inject a pinned "mission card"; (3) on `resume` warn the dashboard that this agent should be handed off instead of resumed.
- `PreCompact`: matcher `manual | auto`; input `trigger`, `custom_instructions`; exit code 2 / decision blocks compaction (it can block). `systemMessage`/`continue` discarded. Use: on `auto`, notify dashboard (and optionally block while the dashboard performs a handoff). Careful: blocking auto-compact near the hard limit risks a hard failure.
- `PostCompact`: input `trigger`, `compact_summary`; no decision control. Use: capture the summary, update agent card, schedule a handoff.
- `Stop`: fires when the main agent finishes responding (not on user interrupt; API errors fire `StopFailure`). Input includes `last_assistant_message`, `stop_hook_active`. Returning `decision:"block"` + `reason` (or exit 2) keeps the agent working and feeds `reason` back as the next instruction. This is the natural turn-boundary hook: check context size there (via transcript or the dashboard's own stream tally) and either let the dashboard drive the handoff, or block with "write HANDOFF.md now" (guard with `stop_hook_active` to avoid loops). Also use it to enforce "update STATE.md before stopping".
- `SessionEnd`: input `reason`; no control; default timeout 1.5 s (so only for quick archiving of the transcript path).
- `UserPromptSubmit` / `PostToolBatch` / `PreToolUse`: can inject context or log tool use; optional.
- `PreModelSwitch`/`PostModelSwitch` exist (can confirm or react to cache-invalidating model switches).
- `/goal` is a built-in prompt-based Stop-hook shortcut. Not needed here.

The dashboard already sees the whole stream, so hooks are optional for triggering. Their main value is `SessionStart` injection and `PostCompact` summary capture.

### 3.5 Recommended handoff-document template

Based on: Claude Code compaction priorities ("architectural decisions, unresolved bugs, and implementation details" while discarding redundant outputs) [BLOG context-engineering]; the long-running-agent harness artifacts (progress log, feature list with pass/fail status, init script, git history, one-feature-at-a-time, verify end-to-end before marking done) [BLOG effective-harnesses]; the memory-tool multisession pattern (progress log + checklist + startup script, update at end) [DOC memory-tool]; the compaction API's guidance to "say what the summary must retain" (e.g. entity names, the user's latest open request) [DOC compaction-on-demand]; and practitioner suggestions (completed work, in-progress state, decisions with rationale, next steps) [PRAC]. Keep to about 2 to 3K tokens; write facts not commands; verify claims against git.

```markdown
# Handoff <N> for <agent name> (<ISO timestamp>)

## 0. Meta
- Agent id / handoff number / predecessor session id and transcript path (for just-in-time lookup only)
- Reason for handoff (context tokens, trigger) and model
- Repo path, branch, HEAD sha, uncommitted changes summary (dashboard-appended, deterministic)

## 1. Goal and definition of done
- Original request, verbatim
- Success criteria / acceptance checks (commands that must pass)

## 2. Current status (state at the moment of handoff)
- 3-6 sentence summary; what the agent was doing in its last turn

## 3. Completed work
- Bullet list with commit shas and files touched; what was verified and how

## 4. In progress / uncommitted
- Exactly what is half-done, files with partial edits, failing tests and their error text
- Any background processes, ports, servers, scheduled loops still running

## 5. Next steps (ordered)
- 1..n concrete actions; step 1 is the first thing to do on resume

## 6. Decisions and rationale
- Decision, why, alternatives rejected (so they are not re-litigated)

## 7. Constraints and user instructions that must persist
- Style/scope rules, "do not touch X", approvals given or withheld, corrections the user made

## 8. Open questions, blockers, known bugs

## 9. Key files and entry points
- path: why it matters (include names of key functions/entities)

## 10. How to run and verify
- Setup/start commands (init script), test commands, expected output, env quirks

## 11. Task / feature checklist
- Pointer to tasks.json (items with status; only status field may be changed; never delete items)

## 12. Do-not-redo list and where details live
- Already explored dead ends; location of logs, notes (STATE.md), prior transcript
```

Handoff prompt rules: file must be written to a known path (e.g. `.agent/handoffs/NNN.md`), then `git add` + commit (or WIP commit) of work and notes; end the turn with the file path only. The dashboard validates required headings and non-trivial length before launching the successor.

---------------------------------------------------------------------------------------------------

## 4. Always-on layer (do this regardless of handoff)

- Per-agent workspace contains `STATE.md` (living progress log), `tasks.json` (feature/task list with `status`), and uses git commits at milestones. Add to the agent system prompt (`--append-system-prompt`) text modeled on the memory-tool protocol: read STATE.md first; assume interruption; update STATE.md after each milestone; commit; work one task at a time; verify end-to-end before marking done.
- Keep stable instructions in CLAUDE.md (re-injected from disk after any compaction and at every session start); keep volatile state in STATE.md (edits to CLAUDE.md mid-session do not apply until `/clear`, `/compact`, or restart).
- Beware `--append-system-prompt` on resume: a resumed conversation keeps its original recorded system prompt (`--system-prompt-snapshot on` default) until compacted. [DOC cli help, prompt-caching]
- Optionally a `Stop` hook that blocks once if STATE.md is older than the last N tool calls.

---------------------------------------------------------------------------------------------------

## 5. Recommended implementation, step by step

Spawn (per agent, per session):
```
claude -p --input-format stream-json --output-format stream-json --verbose \
  [--include-partial-messages] [--include-hook-events] \
  --model <full-model-id> --permission-mode <...> \
  --session-id <uuid>         # dashboard-chosen id; or resume with --resume <id> [--fork-session]
  --append-system-prompt "<state-file protocol>"
env: CLAUDE_CODE_AUTO_COMPACT_WINDOW=500000   (backstop)
     (plain integer; v2.1.285 does not accept "500k")
settings: idleCompaction=false (via --settings JSON)
cwd: the agent workspace
```
Do not use `--bare` on Max (no OAuth). Keep stdin open to feed turns.

Per event:
1. On every `assistant` event with `parent_tool_use_id == null`: dedupe by `message.id`; compute `ctx = input + cache_creation + cache_read`; store with timestamp; show % of the model window in the UI.
2. On `result`: turn is done = safe boundary. Record `session_id`, cost, `terminal_reason`.
3. On `system/compact_boundary`: log `trigger`, `pre_tokens`. If `trigger=="auto"`, the backstop fired: schedule an immediate handoff.
4. If agent is silent while the last known ctx is large (>300K), show "possibly compacting/rebuilding" and do not treat as hung for several minutes (no "started" event exists).

Trigger logic:
- At a `result` boundary with `ctx >= SOFT (200K)` and no user message queued: start handoff. If a user prompt is queued, deliver it first only if `ctx < HARD (400K)`.
- Also handoff when idle time since last response > main TTL and `ctx > 100K` before the next resume (avoids a full uncached reload), or when switching model.

Handoff procedure:
1. Quiesce: no in-flight turn; note background tasks (`BashOutput`/monitors) running; stop or record them.
2. Ask for the document. Option A (simple): send the handoff prompt (template + rules) as the next user message in the same session. Option B (safer, preferred if cache sharing holds): start a short-lived process `claude -p --resume <old> --fork-session ...` with the handoff prompt; kill it when the file exists. If the write fails, the original session is unchanged. [VERIFY cost/cache behavior of B once]
3. Validate the file: exists, required headings, size within 1K to 6K tokens, no secrets (grep for key patterns), and that `HEAD` sha in it matches `git rev-parse HEAD`. Append dashboard-collected appendix (git status, `git diff --stat`, recent commits, TODO/task list, the last 3 to 5 user messages and last result text from the dashboard's own event log).
4. Commit work (WIP commit or stash policy per agent) so code state is not lost.
5. Spawn the successor: new process, fresh `--session-id`, same cwd/flags/env. First stream-json user message: "You are continuing the work of <agent>. Context was reset. Read <handoff path> and STATE.md, check `git status`/`git log -5`, run the init/test commands from section 10, then restate the goal and your first next step in 3 lines and proceed." Alternative: have a SessionStart(startup) hook inject the handoff via `additionalContext` (keep under 10K chars; phrase as facts).
6. Acceptance check: successor's first reply must mention goal + first next step; run the "how to verify" command (e.g. tests); if the dashboard sees large tool output/exploration restarting (agent re-reading the whole repo), flag handoff quality as poor.
7. Bookkeeping: agent identity = stable dashboard agent id; session chain = list of session ids; keep the old session resumable (`--resume <old>`; retention default 30 days `cleanupPeriodDays`), link its transcript path inside the handoff for grep-style lookups. Do not parse the transcript format for logic.
8. Record telemetry (ctx at handoff, doc size, tokens used by handoff, whether the successor had to ask clarifying questions) to tune thresholds.

Fallbacks, in order:
1. Handoff write fails or times out (>3 to 5 min): in the same session run `/compact <focus: goal, decisions, next steps, key files, open bugs>` (if `/compact` works via stream-json [VERIFY]); confirm via `compact_boundary` trigger `manual` and a drop in ctx.
2. `/compact` unsupported or fails: let the auto-compact backstop run (window 500K); after `compact_boundary`, write STATE.md from the new session and continue.
3. Session wedged / "prompt too long" / crash: build a deterministic handoff entirely from the dashboard's event log (user messages, final results, todo state) + `git` + `STATE.md` + `tasks.json`, and start a fresh session with it. This is why the always-on notes/git layer matters.
4. Successor quality poor: re-run with the old transcript path given as a lookup resource, or fork the old session (`--resume <old> --fork-session`) and have it answer targeted questions (costs a cold reload if cache expired).
5. Emergency/simple mode: fresh session + `STATE.md` only.

Open items to test cheaply before building (each is one small session):
- Real stream-json assistant event shape and whether `usage` appears as expected; field name/value for the model window in `result.modelUsage`.
- Whether `/compact [instructions]` works as a stream-json user message in `-p` mode and what events it emits.
- Whether `--fork-session` of a large session hits the prompt cache (watch `cache_read_input_tokens` vs `cache_creation_input_tokens` on its first turn).
- Whether PreCompact exit 2 on `auto` behaves cleanly in `-p` mode.
- Opus 5.5's window as reported in `/status`/`modelUsage` (docs only imply 1M).

---------------------------------------------------------------------------------------------------

## 6. Evidence and caveats

What is firm [DOC/BLOG]: the usage-sum formula; window sizes for Sonnet 5+/Haiku 5.5 and ~967K default compaction; the env/settings/flag knobs; hook events/fields; compaction mechanics and what it re-injects; fork/resume semantics; Anthropic's two-stage story (resets for Sonnet 4.5; compaction sufficient from Opus 4.5 on); harness/memory patterns.

What is weak: all "compaction loses details" evidence beyond Anthropic's one-line warning is anecdotal [PRAC]; the 200K/400K thresholds and the claim that a handoff beats compaction on quality for 5.5-class models are my judgment, not measured. Anthropic's own current guidance suggests compaction is adequate quality-wise for Opus-class models; the case for hand-offs here is cost, limit consumption, cache economics, controllability, auditability, and robustness.

Version notes: local CLI 2.1.285. Features used here that need newer versions: `CLAUDE_CODE_AUTO_COMPACT_WINDOW` suffixes (2.1.304), `modelSettings.autoCompactWindow` (2.1.288), `idleCompaction` (2.1.290), SessionStart resume fields (2.1.251, ok). Consider `claude update` before building, which also advances the `haiku` alias to 5.5 (2.1.293).

---------------------------------------------------------------------------------------------------

## 7. Sources

Official Claude Code docs:
- Context window and what survives compaction: https://code.claude.com/docs/en/context-window.md
- Model config, windows, auto-compact window and thresholds: https://code.claude.com/docs/en/model-config.md
- Env vars (DISABLE_AUTO_COMPACT, DISABLE_COMPACT, CLAUDE_AUTOCOMPACT_PCT_OVERRIDE, CLAUDE_CODE_AUTO_COMPACT_WINDOW, ...): https://code.claude.com/docs/en/env-vars.md
- Prompt caching (compaction cost, TTL, cache invalidation): https://code.claude.com/docs/en/prompt-caching.md
- Costs / reduce token usage / why usage climbs: https://code.claude.com/docs/en/costs.md
- Best practices (keep cost and context down): https://code.claude.com/docs/en/best-practices.md
- Sessions (resume, fork, transcripts): https://code.claude.com/docs/en/sessions.md
- Headless / `-p` (stream-json, bare mode, resume): https://code.claude.com/docs/en/headless.md
- Status line (context_window, current_usage, used_percentage formula): https://code.claude.com/docs/en/statusline.md
- Hooks (SessionStart, PreCompact, PostCompact, Stop, SessionEnd): https://code.claude.com/docs/en/hooks.md
- Commands (/compact, /autocompact, /clear, /branch, /fork): https://code.claude.com/docs/en/commands.md
- Agent SDK TypeScript (SDKResultMessage, SDKCompactBoundaryMessage): https://code.claude.com/docs/en/agent-sdk/typescript.md
- Agent SDK cost tracking (usage per step, dedupe, result.usage scope): https://code.claude.com/docs/en/agent-sdk/cost-tracking.md

Anthropic engineering blog:
- Effective context engineering for AI agents: https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- Effective harnesses for long-running agents: https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents
- Harness design for long-running application development: https://www.anthropic.com/engineering/harness-design-long-running-apps
- How we built our multi-agent research system: https://www.anthropic.com/engineering/multi-agent-research-system (context truncation at 200K, plan saved to memory, fresh subagents with handoffs, filesystem artifacts)

Claude API docs:
- Context editing: https://platform.claude.com/docs/en/build-with-claude/context-editing
- Compaction overview: https://platform.claude.com/docs/en/build-with-claude/compaction
- Compaction on demand (custom instructions, usage estimation): https://platform.claude.com/docs/en/build-with-claude/compaction-on-demand
- Memory tool and multisession pattern: https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool

Practitioner / third party (anecdotal):
- https://ianlpaterson.com/blog/stop-claude-code-from-lobotomizing-itself-mid-task/
- https://joeblackwaslike.github.io/lessons-learned/user-guide/anti-compact/
- https://gautamkhorana.com/blog/claude-code-context-window-large-repos/
- https://claudeissues.com/issue/48740-emit-compact-started-event-in-stream-json-output-before-compaction-begins
- https://dev.to/rigby_/what-actually-happens-when-you-run-compact-in-claude-code-3kl9
