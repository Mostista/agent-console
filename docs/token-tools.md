# Token-saving tools: vetting and wiring

Vetted 2026-11-08 for T5 in `docs/efficiency-plan.md`. Sources: GitHub API (stars, license, last push), the raw README and LICENSE
files at the versions named below, and the local rtk install. Anything not read in a file or run here is marked **unverified**.
Nothing here was installed globally; the only install was rtk via winget. No `rtk init` was run, and `~/.claude` was not touched.

Files: `docs/token-tools/caveman-SKILL.md` (caveman v4.1.0, untrusted text, read only), `docs/token-tools/caveman-LICENSE`,
`caveman-LICENSE-MIT`, `caveman-LICENSING.md`, `squeez-LICENSE`, `context-mode-LICENSE`.

---

## rtk

- **Repo:** https://github.com/rtk-ai/rtk. **Stars:** 85,909 (GitHub API, 2026-11-08).
- **License:** the `rtk` CLI is Apache-2.0. The compression engine (`engine/`) and the RTK Proxy daemon are BUSL-1.1, which is
  source-available. Production use is free; offering RTK to third parties as a commercial product needs a licence from the vendor.
  The README also ships an Apache-only edition, `rtk-oss`, which has no engine. The winget package is `rtk` (edition not verified;
  see the last section).
- **Install on Windows:** `winget install rtk-ai.rtk` (used here). The README also lists `curl ... install.sh | sh` for other
  platforms. Not used.
- **What it installs:** `rtk init -g` (not run) writes a PreToolUse hook for Claude Code. Per the README, the hook fires only on
  the **Bash** tool. `Read`, `Grep` and `Glob` are not covered. Observed: `rtk hook claude` takes the PreToolUse JSON on stdin and
  prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecisionReason":"RTK auto-rewrite","updatedInput":{"command":"rtk git status"}}}`.
  The rewrite is delivered as `updatedInput`, not as a plain printed command. No MCP server. No CLAUDE.md edits described in the
  README for Claude Code (`rtk init` writes an awareness file: **unverified**, not run).
- **Telemetry and network:** README: collects no command or file content; telemetry is anonymous and off by default, enabled only
  by `rtk telemetry enable`. The local `rtk gain` dashboard is local tracking.
- **Vendor savings claim and baseline:** "up to 90% smaller" bash output. The README says the baseline is bash output bytes only, not
  the bill, and the token counts are estimated as bytes / 4. The README says the percentages are reliable and the absolute token
  counts approximate.
- **Known limits:** Bash only (see above). An unrelated observation from this check: `rtk hook claude` on `npm test` printed
  nothing and exited 0 (no rewrite), even though the README table lists `npm test` as a filtered command. `rtk rewrite "npm test"`
  also returned exit 1 with no rewrite. I did not determine the cause.
- **Safety flags:** none from the install itself. winget verified the installer hash, and the download came from
  github.com/rtk-ai/rtk/releases. The alternate `curl ... | sh` install is a remote script piped to a shell and was not used.
- **Wiring decision (efficiency-plan 2.6):** per-agent PreToolUse Bash hook `rtk hook claude`, written only when `rtk.exe` resolves
  on PATH. Never `rtk init -g` (global). Caveat: the hook covers Bash only, so the benefit is limited to Bash output.

## caveman

- **Repo:** https://github.com/JuliusBrussee/caveman. **Stars:** 118,307 (GitHub API, 2026-11-08). Pinned for this review at
  v4.1.0.
- **License:** Apache-2.0 (GitHub API `spdx_id`). The repo carries `LICENSE` (Apache-2.0), `LICENSE-MIT`, and `LICENSING.md`, which
  says everything in the repo is Apache-2.0 from v3.0.0 on and that the hosted Caveman Cloud service is separate commercial software
  not covered by the licence. Saved in `docs/token-tools/`.
- **Install on Windows:** README lists `irm .../install.ps1 | iex` (a remote script run in PowerShell), `npx @caveman-ai/cli@latest`,
  `npx skills add JuliusBrussee/caveman -g`, and the Claude Code plugin (`claude plugin marketplace add JuliusBrussee/caveman`
  then `claude plugin install caveman@caveman`). Not used.
- **What it installs:** the Claude Code plugin "auto-starts every interactive session, subagents too" (README). The plugin ships a
  `hooks/` folder containing `hooks-cursor.json` and `plugin.json` (listing read via API; the Claude hook entries were **not read**).
  The README also mentions a Claude Code statusline badge and an `install.sh` that sets up every agent. The CLI puts caveman into
  agents via npm; whether it edits CLAUDE.md or settings.json for Claude Code was **not verified** (the installer was read only in
  part). No MCP server was described for the skill itself.
- **Telemetry and network:** the skill "runs on your machine and sends nothing", except `/caveman-compress`, which sends the file
  to the model provider. The CLI sends usage stats by default (command names, token counts, a random install ID, OS, IP; not
  prompts, code or paths). Off with `caveman telemetry off` or `DO_NOT_TRACK=1`. The optional **Auto** mode sends each ask and
  reply to Caveman Cloud once you sign in and choose it. Not used by us.
- **Vendor savings claim and baseline:** "65% of tokens" (repo description). README numbers: 33.2% fewer input tokens across
  whole Claude Code sessions (54 runs, 18 of 18 answers right, run on an older engine, August 2026); a 63 to 20 token answer
  example (one question, tiktoken o200k); the README's own honesty note says "be concise" is the real baseline and caveman adds about
  3% more at the median on top of it. The skill itself costs about 1,160 tokens of input per the README.
- **Known limits:** the README's own comparison shows caveman saves little on output once a model is already told to be concise.
  Its rules forbid changing code, paths, commands and errors, so it does not affect payload.
- **Safety flags:** `install.sh` and `install.ps1` are remote scripts run through `curl | bash` or `irm | iex`. The CLI and
  installers pull from npm (`@caveman-ai/cli`) and from `github:JuliusBrussee/caveman`. Install is pinned to v4.1.0 in the README
  commands. Usage stats are on by default in the CLI.
- **Skill size:** `docs/token-tools/caveman-SKILL.md` is 4,678 bytes total, 55 lines, ASCII only. The body after the frontmatter is
  **4,431 characters** (`awk` strip of the `---` frontmatter, then `wc -c`; `wc -m` gives the same). The efficiency plan caps the
  core text at 1,100 characters (T-wave 2), so the worker prompt needs a trimmed version, not the full body.
- **Core rules, quoted from the skill (untrusted, read only):**
  1. "Answer first. Pattern: `[thing] [action] [reason]. [next step].`"
  2. "Kill ceremony. No greeting, hedging, pleasantries, recap, or closer."
  3. "Articles optional, meaning never. ... Never drop not/never/no/only/except. Numbers and units exact."
  4. "Payload verbatim. Code blocks unchanged. Commands, paths, API names exact. Errors quoted exact."
  5. "Tool runs: bounded status. No text between routine calls."
  6. "Never perform caveman. No 'caveman mode on', no 'Caveman:' prefix."
  7. "When to break the rules: security warning, irreversible action, step order, user confusion, anything persisted outside chat (code, comments, commits, docs, PRs)."
- **Wiring decision (efficiency-plan 2.6):** core text appended to the worker prompt (`server/prompts/caveman.md`), only when
  `tokenTools.caveman` is on. The text must be the core rules only, at most 1,100 characters, with the payload and persistence
  exceptions kept. The plugin and CLI are not installed.

## squeez

- **Repo:** https://github.com/claudioemmanuel/squeez. **Stars:** 228 (GitHub API, 2026-11-08). Last push 2026-10-30.
- **License:** Apache-2.0 (GitHub API; `LICENSE` and `NOTICE` saved in `docs/token-tools/squeez-LICENSE`).
- **Install on Windows:** the recommended route is `curl -fsSL https://raw.githubusercontent.com/claudioemmanuel/squeez/main/install.sh | sh`,
  run inside **Git Bash** only (the README says PowerShell and CMD are not supported). Also `npm install -g squeez` and `cargo install squeez`
  (needs MSVC build tools). Not used.
- **What the installer does (read in `install.sh`):** downloads a binary from `github.com/claudioemmanuel/squeez/releases/latest/download`
  to `~/.claude/squeez/bin/`, downloads `checksums.sha256` from the same release, and then the `squeez setup` step patches
  `~/.claude/settings.json` and injects text into `~/.claude/CLAUDE.md` (and the other hosts' memory files). The README table lists the
  Claude Code memory file as `~/.claude/CLAUDE.md`. Hooks per the README: PreToolUse (Bash wrap, Read/Grep/Glob limits, Agent prompt
  compression), PostToolUse (Read/Grep/Glob/Monitor output rewrite), SubagentStop, PreCompact/PostCompact, SessionStart (session memory).
  MCP server: yes, `squeez mcp` exposes 18 tools over stdio.
- **Telemetry and network:** no telemetry statement found in the README. The installer makes network calls to GitHub releases.
  Session state stays in `~/.claude/squeez`.
- **Vendor savings claim and baseline:** "compresses bash output up to 95%" (README). Baseline is not stated in the README excerpt
  read. A cross-tool table in the README rates rtk at "60-90% on 100+ commands". **Unverified** as a comparison.
- **Known limits:** Git Bash only on Windows. Its own README says hook-based tools cannot reach MCP tool calls, Agent return values,
  or skill and system prompt construction. The sub-agent return path is not covered.
- **Safety flags:** `curl ... | sh` remote script. It writes to `~/.claude/settings.json` and `~/.claude/CLAUDE.md` and runs
  hooks on every Bash, Read, Grep and Glob call. The checksum file comes from the same release as the binary, so it does not
  protect against a compromised release. It also writes `/tmp/squeez-checksums.sha256`.
- **Wiring decision (efficiency-plan 2.6):** documented, **not wired**. Reason: its installer edits the global `~/.claude` settings and
  CLAUDE.md, which the plan forbids. It is also a remote script piped to a shell, and it needs Git Bash.

## context-mode

- **Repo:** https://github.com/mksglu/context-mode. **Stars:** 33,687 (GitHub API, 2026-11-08; the README says 33K).
- **License:** Elastic License 2.0 (ELv2). The GitHub API reports `NOASSERTION`; the `LICENSE` file says "Elastic License 2.0 (ELv2)",
  copyright 2026 Mert Koseoglu (saved in `docs/token-tools/context-mode-LICENSE`). ELv2 forbids providing the software as a hosted
  service to third parties and bars circumventing license-key controls. It is not an OSI-approved licence.
- **Install on Windows:** `claude plugin marketplace add mksglu/context-mode` then `claude plugin install context-mode@context-mode`,
  or `npm i -g context-mode`. Requires Node 24.15.0 or later and Git for Windows (shell tools run in Git Bash). Not used.
- **What it installs (Claude Code):** the plugin "hooks ✓ (package) · MCP ✓ · Skills ✓". The hook denies large Reads and WebFetch
  and redirects them to the sandbox (PreToolUse, per the README's flow section); other hook events are described in the README but
  were not read in full. MCP server: yes, **9 tools** (`ctx_execute`, `ctx_batch`, `ctx_index`, `ctx_search`, `ctx_resume`,
  `ctx_stats`, `ctx_doctor`, `ctx_upgrade`, `ctx_purge`). CLAUDE.md edits: not described in the README; **unverified**.
- **Telemetry and network:** README says "zero telemetry". Four network calls are listed: fetching a URL for `ctx_index`; reading
  npm dist-tags and `git ls-remote` on `context-mode doctor`; `npm i -g` or `gh issue create` on `context-mode upgrade` or the debug
  report key press; and the agent's own install command. Data stays in `~/.context-mode/` (one SQLite database per project).
- **Vendor savings claim and baseline:** "99.4% of output bytes saved" (median of 36 rows of 10 KB or more of raw output, bench
  2026-11-01). Baseline is the raw tool output size in bytes, not tokens or the bill. Per-tool rows in the README range from 93.2%
  to 99.96%. These are the vendor's own benchmarks; not reproduced here.
- **Known limits:** `ctx_execute` runs code on the host as the user, with the user's files, network and environment. The README
  says to keep the agent's own permission prompts on. It needs Node 24.15 or later and Git Bash on Windows. Nine extra MCP tools add
  schema tokens to every request (the efficiency plan's concern, which the README does not quantify).
- **Safety flags:** unsandboxed code execution (stated in the README). ELv2 licence. Its own file-level network list is the
  authority; no remote script is piped to a shell in the documented install.
- **Wiring decision (efficiency-plan 2.6):** documented, **not wired**. Reason: ELv2 licence; 9 MCP tools of schema cost on every
  request; `ctx_execute` runs unsandboxed code; its install touches the global Claude plugin set, which the plan forbids.

---

## rtk on this machine

- **Version:** `rtk 1.2.0` (`rtk --version`).
- **Install location:** `C:\Users\me\AppData\Local\Microsoft\WinGet\Packages\rtk-ai.rtk_Microsoft.Winget.Source_8wekyb3d8bbwe\rtk.exe`.
  winget created a shim at `C:\Users\me\AppData\Local\Microsoft\WinGet\Links\rtk.exe` (`where.exe rtk` resolves to the shim).
  The winget installer added the Links folder to the **user** PATH (verified in the registry). An already-running shell does not see
  it until restarted: a PowerShell started before the install did not resolve `rtk`.
- **winget output:** "Successfully verified installer hash"; download from
  `github.com/rtk-ai/rtk/releases/download/v1.2.0/rtk-x86_64-pc-windows-msvc.zip`; "Command line alias added: rtk".
  The package edition (full with engine, or oss) was **not verified**.
- **`rtk hook claude` output** (stdin: the PreToolUse JSON for each command; all three exit 0):
  - `git status` prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecisionReason":"RTK auto-rewrite","updatedInput":{"command":"rtk git status"}}}`
  - `ls` prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecisionReason":"RTK auto-rewrite","updatedInput":{"command":"rtk ls"}}}`
  - `npm test` prints nothing and exits 0 (no rewrite).
  So the output is a JSON `updatedInput` rewrite, not a printed command. The hook can be run without `rtk init`.
- **`rtk gain`:** exit 0, prints `[warn] No hook installed — run rtk init -g for automatic token savings` and "No tracking data yet".
  Expected, because `rtk init` was not run.
- **`rtk rewrite "npm test"`:** exit 1, no rewrite, plus the same "No hook installed" warning. `rtk rewrite "git status"` exits 3 and
  prints `rtk git status`. This matches the hook output.
- **Test inputs:** the three PreToolUse JSON payloads were written to a scratch folder and deleted after the run. Each was the
  shape `{"session_id":"t","hook_event_name":"PreToolUse","tool_name":"Bash","tool_input":{"command":"<cmd>"}}`.
- **Not done:** no `rtk init` (global hook not installed), so `rtk gain` has no data. `~/.claude` untouched.

---

## Advisor (orchestratorAdvisor)

Checked 2026-11-08 for cycle 2 T-A against Claude Code 2.1.285. `claude --help` does not list an advisor flag, but the docs
(https://code.claude.com/docs/en/advisor) and the installed binary agree it exists: `advisorModel` is a settings key (the bundled
schema describes it as "Advisor model for the server-side advisor tool") and `--advisor <model>` is a hidden flag (the binary's
error text says "change or unset the advisorModel setting (or the --advisor flag)"). The docs say `/advisor` also works with `-p`.
**Available in 2.1.285 headless.** The console writes `"advisorModel": "claude-opus-5-5"` into the per-agent `--settings` file when the
setting is `opus`, the agent is top-level (not a worker) and its own model is not Opus. Pairing rule: a Sonnet 5.5 or Haiku 5.5 main
accepts an Opus 5 or later advisor.

Live check (one run, `claude -p ... --model claude-sonnet-5-5 --settings '{"advisorModel":"claude-opus-5-5"}' --output-format json`,
prompt asking for one advisor call): the result's `usage.iterations` held an `advisor_message` entry for `claude-opus-5-5`
(40,388 input, 161 output, nothing cached) and `modelUsage` had a `claude-opus-5-5` entry next to `claude-sonnet-5-5`. Cost note:
the advisor re-reads the whole transcript uncached on every call (the docs say the same), so each call is billed in full at Opus rates.
Not tested here: whether the model calls it unprompted.
