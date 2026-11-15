# Handoff for the next session (rewritten 2026-11-16, cycle 5 in progress)

Read this first, then CLAUDE.md, then docs/evals/cycle5.md. Everything below was checked against the tree on 2026-11-16,
not copied from memory.

## 1. What the user wants and how they want it done

The project is a local web app that runs a team of real `claude` CLI processes on the user's Max plan (no API key, ever).
Since 2026-11-08 the standing instruction is an improvement loop, in the user's words: "keep making a cycle of next steps
then improvement next steps then improvement", and "dont just write it, after writing it execute on it".

- **The goal since 2026-11-11: make the TEAM cheaper at the same quality.** The user rejected the cycle-4 headline ("one agent is
  cheaper than a team") as a cop-out: "of course running 1 agent is cheaper than running 2 ... i want you to find the best agent
  cost reductiomn not just finding out using 1 agent is better". The team stays. Single-agent runs are a reference line only and
  never the reported result.
- "make as much agents as possible and give them tasks ... make the agents all opus 5.5": run many builder and investigator
  agents in parallel, each on `model: opus`. (Read as: the agents the session spawns to build and investigate. The eval's own
  orchestrator and workers keep the product defaults unless an arm says otherwise.)
- Give every builder a specific coding task: named files, the exact change, what not to touch, the command that proves it is
  done. Never an open-ended one. Do the diagnosis yourself first. Report progress to the user as you go.
- Never one approach only: research many, build each behind a setting, measure on mini projects, keep winners, record losers
  with numbers, write the next plan and start it at once.
- Do not ask about design choices. Decide alone, as long as the feature is modular and can be switched off in the Settings
  pane. The mockup (docs/mockups/main-screen.html) is the visual spec; anything it does not cover is logged in
  docs/DESIGN-QUESTIONS.md.
- Third-party tools may be tried if they are not malware; test that quality holds. Do not install unreviewed code.
- Nothing has ever been pushed to GitHub and the user has not asked for it. Commit locally after each step.
- The user sometimes says "stop, we continue later" or interrupts. Then stop every agent and harness process, commit, update
  this file.
- The user asked "how are you checking the quality of the outputs?" on 2026-11-11. The answer given, and the promise made: check
  scripts today, and a blind Opus-judge review of the built apps before any default flips (section 5, step 4).
- The memory folder (`C:\Users\me\.claude\projects\C--agent-console\memory\`) holds the same preferences; keep it current.

## 2. The loop, concretely

| Cycle | Plan | Results | Status |
|---|---|---|---|
| 1 | docs/efficiency-plan.md | docs/evals/efficiency.md | closed |
| 2 | docs/cycle2-plan.md | docs/evals/cycle2.md | closed |
| 3 | docs/cycle3-plan.md | docs/evals/cycle3.md | closed 2026-11-09, decisions final |
| 4 | docs/cycle4-plan.md | docs/evals/cycle4.md | closed 2026-11-10, decisions final |
| 5 | docs/cycle5-plan.md (framing superseded, see section 1) | docs/evals/cycle5.md | three rounds measured, no default flipped yet |

Cycle-5 investigation reports (ten, read-only, 11 November): docs/next-steps/cycle5/ (anatomy, orchestrator-audit, worker-audit,
prefix-audit, knobs, research, multi-failures, haiku-vs-sonnet, team-shape, plan-usage).

Decision rule used in every cycle: a default flips when quality holds on every run and the direct effect is at least 5% of
the run, or the change fixes a measured miss. A cost verdict needs a baseline run side by side with the arm and n>=5 (a 20%
saving seen at n=3 was gone at n=5). Judge by direct effect (the metric the lever aims at), not by per-run USD alone:
identical baselines differ by 10 to 20%.

## 3. Cycle 5 so far

**Where a team run's money goes** (`multi-4-team` at defaults, $0.28 a run): workers 72%, orchestrator 28%. Avoidable inside
that: long Bash commands that fail and are written again (17 to 25% of the run), worker code 1.1 to 1.9 times larger than one
agent writes, reports of 1,640 characters, an orchestrator turn for every report, the orchestrator re-checking verified work,
workers hunting for a browser, briefs that restate the request, one or two workers more than the cheapest split. The cache is
healthy and is not a lever.

**Root cause of the failed commands (proven with 14 live Haiku runs):** on Windows the CLI runs `bash.exe -c "... eval '<cmd>'
..."` and Git Bash's MSYS2 runtime cuts a quoted argument at 8,186 UTF-16 characters (each single quote counts as 5). The fix
is a PreToolUse hook that moves the command into a file and sources it (`server/hooks/long-bash-hook.mjs`).

**Measured (every arm with a baseline beside it; check steps in brackets):**

| arm | n | mean USD per run | mean tokens | quality |
|---|---|---|---|---|
| v2 (`evals/arms/c5-v2.json`) against base, Round 3 | 5 | $0.191 against $0.301 (-37%) | 168k against 271k (-38%) | 800 of 800 steps, both arms |
| `longBashFix` alone, Round 3 | 5 | $0.241 (-20%) | 223k (-18%) | 800 of 800 |
| all nine settings, Round 1 | 4 | $0.244 against $0.309 (-21%) | -19% | all steps |
| all nine + low-effort workers, Round 1 | 4 | $0.222 (-28%) | -22% | all steps |
| all settings + Haiku workers, Round 2 | 4 | $0.083 (-73%) | 432k (+62%) | 616 of 616 |
| Haiku workers alone, first arms | 5 | -63 to -67% | +73 to +82% | 718 of 718 |
| low-effort workers alone, first arms | 5 | -16 to -21% | -10 to -19% | 703 of 703 |
| `verifyOnce` alone, Round 2 | 4 | +7% | +19% | 616 of 616; re-check calls unchanged |
| `leanTeam` alone, Round 2 | 4 | +1% | +4% | 594 of 616: one run shipped a broken list app |

v2 = `longBashFix`, `workerCheckHint`, `briefReports`, `reportBatch`, `lateRetire`, `briefAttach`, `workerEffort=low`.
Scenarios: `multi-4-team`, `multi-8-team`, `fixit-live`. By scenario v2 saves 42%, 35% and 28%.

**Verdicts so far** (table in docs/evals/cycle5.md section 4): the v2 settings are the candidates to flip on, after the
confirmation round and the blind review; `verifyOnce`, `leanTeam` and `workerWriteHint` stay off; Haiku workers stay a user
choice (the `workerModel` setting), because the saving is at list price and the plan-usage effect is unknown.

**The one real defect of the cycle:** in the `leanTeam` arm a list app named a variable `history` (that is `window.history` in a
page script) and every add threw. The worker reported it verified; the orchestrator's final check did not open that app. So
the orchestrator's finish check is not waste to be deleted; it has to be made cheap and complete instead.

## 4. Biggest open problems, and how each is to be solved

1. **Quality is judged by check scripts only.** They use the app as a user would (15 to 90 steps a run) and cannot see code
   quality, layout, or behaviour outside the script. Three of the v2 levers make workers write less. Solve: the blind review
   (section 5 step 4) before any flip.
2. **The benchmarks are narrow.** Three scenarios, all small web apps, and the levers were tuned on them. Solve: confirmation
   round of v2 against base on `kanban`, `fixit`, `bugfix`, `team`, `revisit`, `contract`, `chain`, n=5 (section 5 step 3).
3. **The page check helper's `--script` hangs.** 7 of the 16 failed worker calls in v2 end in `script timed out after 30s`
   and 2 in `Cannot find module` for the script path. A wrong selector waits Playwright's default 30 s and the error names
   no selector. Solve: in `server/hooks/console-check.mjs` set `page.setDefaultTimeout(3000)` for script runs, resolve the
   script path against the working folder, and put the failing Playwright message (it names the selector) in `script.error`;
   add tests in server/src/console/check-helper.test.ts.
4. **Workers patch files with throwaway Python or Node scripts instead of Edit** (`fixit-live`, 6 failed calls in 5 runs;
   `python3` is not on the PATH). Solve: one worker prompt sentence behind a setting ("change existing files with Edit, not
   with a script"), measured on `fixit-live` and `fixit`.
5. **The orchestrator re-checks and over-staffs, and prompt sentences did not move either.** Re-check calls 1.6 to 1.9 in v2,
   workers 2.67 to 2.93. Solve structurally, not by wording: (a) the console runs the page check helper itself on every
   `index.html` under the work folder when the last report arrives (no tokens) and puts one line per page in the batched
   report message, so the orchestrator starts its check from evidence; (b) `reuseWorkers` (research candidate 3): the spawn
   reply and playbook steer the next piece to a worker that already reported, by `message`, instead of a new spawn.
6. **What a dollar means.** USD is CLI list price; the Max plan bills in 5-hour and weekly windows read from
   `rate_limit_event` at 1% resolution, and the weighting by model is not documented. Token-removing levers save in every
   metric. Haiku workers use 1.6 to 1.9 times the tokens. Solve: the protocol in docs/next-steps/cycle5/plan-usage.md (8 blocks
   of 6 runs, S H H S S H H S, window read before and after each). It needs a quiet account, so the user has to pick the time.
7. **The orchestrator's share grows as workers get cheaper** (23% of the run at base in Round 3, 29% in v2, more with Haiku
   workers). Untried knobs
   from docs/next-steps/cycle5/knobs.md section 7: the protocol note's "mark each item as you go" (one board call per item),
   MCP tool lists that never get used, the playbook sentence that asks the orchestrator to re-verify everything.

**Built and not measured yet:** `workerLeanCode` (arm `evals/arms/c5-lean-code.json`, and `c5-v3.json` = v2 plus it); the
helper's `--script` and `--viewport` with the orchestrator's CHECK_RULE (Round 3 ran after they were built; the time-outs in
item 3 are their first result); the `workerModel` setting itself (the override was measured through the harness flag).

**Not built:** the blind judge; `reuseWorkers`; the console-side finish check (5a); the Edit hint (4); report by reference with
a server-made diffstat; a `scout` (read-only, plan-returning) worker kind; `workerMode=ultra` (short system prompt for workers);
the failure-mode labeler carried over from cycle 4.

## 5. What to do next, in order

1. Builder (Opus): fix the check helper (problem 3). Files: server/hooks/console-check.mjs, server/src/console/check-helper.test.ts.
   Done when the new tests pass and a script with a wrong selector fails in under 5 s with the selector in the error.
2. Builders (Opus, in parallel, disjoint files): the Edit hint (problem 4; subagent.ts WorkerPromptOptions plus the usual
   plumbing, pattern in `.tmp/c5/plumb4.py`), the console-side finish check (5a; manager.ts `flushReports`), `reuseWorkers`
   (5b; roles.ts and the spawn reply in service.ts). Each behind a setting, off, in the "Team cost" section.
3. Confirmation round: v2 against base, n=5, on the scenarios of problem 2, three chains at once. Then Round 4 on the three
   cycle-5 scenarios for the new pieces (`c5-v3`, the fixed helper, each new setting alone and together).
4. Blind review: for about 10 pairs (same scenario and run number, base and v2), give an Opus judge the two work folders and
   `app.png` unlabelled and in random order; scores for correctness beyond the script, code quality and look, plus a forced
   preference. A harness script (evals/tools/ or evals/subagents/) should build the pairs and hide the arm.
5. Flip the defaults that pass both, write the Decisions table, update this file and the memory, write the next plan.

Open questions carried over: the evaluator's USD is missing from tokens.json; `finalAnswer` in run.json is sometimes a mid-run
sentence; evals/subagents/tokens-folder.ts (about line 269) still prices cache writes at the table rate in its report table
while tokens.ts prices them by TTL.

## 6. Exact state of the code

Branch master, nothing pushed. Last commits: `f55ce62` (nine team-cost settings, long-command hook, check fixes, anatomy tools)
and the commit that carries this file (workerModel and workerLeanCode settings, the npm guard, Rounds 2 and 3 written up).

Verified on 2026-11-16: `npm run typecheck` 0 errors; shared 23, server 1312, console-mcp 15, web 428, evals 686. Run the
server suite and the evals suite one after the other, never at once and never beside a harness run: under load a different
handful of server tests hits the 5 s vitest time-out each time (six, then one, then nine in three loaded runs; 1312 of 1312
alone), and the evals browser close hook in buried.test.ts can time out. The evaluator time-out bug is fixed (evaluator.ts
waits for the killed process to exit).

Settings of cycle 5, all in the Settings pane section "Team cost", all off unless noted:

| setting | what it does | where |
|---|---|---|
| `workerModel` (`auto`, `sonnet`, `haiku`; default `auto`) | overrides the model the orchestrator asks for | service.ts `spawn()` |
| `longBashFix` | PreToolUse hook: a Bash command over 7,400 characters is moved into a file and sourced | server/hooks/long-bash-hook.mjs, launch.ts `buildLongBashHookEntry` |
| `workerWriteHint` | worker prompt: files with Write and Edit, never a heredoc | subagent.ts `WRITE_HINT` |
| `workerCheckHint` | build workers and the orchestrator get the page check helper and are told to use it | subagent.ts `CHECK_HINT`, roles.ts `CHECK_RULE` |
| `briefReports` | report as Done, Verified, Open | subagent.ts `BRIEF_REPORT_ASK` |
| `reportBatch` | reports held while siblings work (at most 120 s), delivered as one message | server/src/agent/report-batch.ts, manager.ts `flushReports` |
| `lateRetire` | playbook: do not retire workers as they report | roles.ts `LATE_RETIRE_RULE` |
| `briefAttach` | the console appends the user's request to each brief | service.ts `startWorker`, roles.ts `BRIEF_ATTACH_RULE` |
| `verifyOnce` | playbook: check the whole once | roles.ts `VERIFY_ONCE_RULE` |
| `leanTeam` | playbook: as few workers as keeps files disjoint | roles.ts `LEAN_SIZE_RULE` |
| `workerLeanCode` | worker prompt: the smallest code that meets the brief | subagent.ts `LEAN_CODE_HINT` |
| `finishNudge` (on, from cycle 4) | an agent that worked alone and did not call `finish` is nudged once | nudges.ts `unfinishedCheck` |

Also in the code: the claim guard ignores "still waiting on" sentences; the page check helper takes `--viewport WxH` and
`--script steps.mjs`; scenarios `multi-2/4/8` and `multi-2/4/8-team` (evals/subagents/multi.ts) and `fixit-live`; the harness
writes a `package.json` into each run folder so an agent's `npm i` cannot land in `evals/`.

Left on the machine, for the user to decide: an eval agent ran `pip install playwright` into the user's Python
(`C:\VScode\Python\Lib\site-packages\playwright`) on 2026-11-10; it is still there. `evals/node_modules` holds 28 jsdom-related
packages from another agent's `npm i` (git-ignored; safe to delete).

## 7. How to run and read measurements

One arm (each concurrent invocation needs its own two ports; 5071 to 5076 are the usual ones; never 5060 or 5061, fetch()
refuses them and the harness rejects them):

```bash
EVAL_SERVER_PORT=5071 EVAL_WEB_PORT=5072 npm run eval:subagents -- --scenarios multi-4-team,multi-8-team,fixit-live --orchestrator sonnet --worker-model sonnet --runs 5 --concurrency 2 --arm c5-v2 --settings @evals/arms/c5-v2.json > .tmp/ab/c5-v2.log 2>&1
```

- Scenarios: `npm run eval:subagents -- --list`. Arms are JSON settings files in evals/arms/ (`c5-*.json` are this cycle's).
- Output: `.tmp/ab/<arm>.log`, and evals/.runs/<stamp>/ with summary.md, results.json, tokens.json and per run
  <scenario>/<orch>-<n>/ (transcripts/*.cli.jsonl, outcome.json, run.json, app.png, work/).
- `python evals/tools/anatomy.py --compare base=<folder> arm=<folder> ...`: cost and the direct-effect metrics per scenario
  (folders by name under evals/.runs or by path).
- `python evals/tools/armtable.py base=<stamp> arm=<stamp>`: runs, check steps passed, workers, USD, tokens (folder names only).
- `python evals/tools/failed_calls.py <folder> ...`: every failed tool call with its error. Read it beside anatomy's
  "failed heredoc writes", which also counts a write-and-check command that failed on the check.
- `python evals/tools/activations.py`, `digest.py`, `errs.py`: mechanism counts, log digest, console refusals.
- Re-judge a stored run after fixing a check: `npx tsx evals/subagents/recheck.ts <run folder>`.
- Three chains at once at most (four caused headless-Chrome start-up stalls). Start chains a few seconds apart.
- The Max plan has a 5-hour usage limit. When it hits, harness runs and builder agents die mid-way: stop them, delete the
  partial folders under evals/.runs/ and rerun after the reset.
- Round folders of this cycle: first arms `20261111-153640/-153643/-153647`; Round 1 `-161457/-161500/-161503`; Round 2
  `-163400/-163404/-163407`; Round 3 `-165727/-165730/-165733`.

## 8. Rules that bite (all from CLAUDE.md or learned the hard way)

- Bind 127.0.0.1 only. Spawn `claude.exe` with no shell. Strip every `CLAUDE*` and `ANTHROPIC*` variable. Never an API key,
  never `--bare`. Explicit model ids only (`claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`).
- Live CLI tests inside builders use `claude-haiku-5-5` and trivial prompts, about 20 per phase. The eval harness is the
  place for real Opus and Sonnet runs.
- After editing shared/ or console-mcp/ rebuild them (`npm run build -w shared`, `npm run build -w console-mcp`). Never do
  that, and never start `npm run dev`, while a harness run is live: agents load console-mcp/dist at spawn.
- Most source files are CRLF, some docs and newer eval files are LF. Use the Edit tool or a replacement that detects the
  file's line ending (pattern: `.tmp/c5/plumb4.py`); never rewrite an existing source file wholesale.
- Bash heredocs in this tool mangle backslashes and fail on long text with apostrophes: write scripts with the Write tool.
- A new setting touches six places: shared/src/api.ts, server/src/validate.ts (`CYCLE2_FLAG_KEYS`), manager.ts
  (`getSettings` and where it is read), web/src/components/GlobalSettings.tsx (`TeamCostSection`), web/e2e/settings.ts, and
  the launch signature in manager.ts if it changes how an agent is started.
- Do not edit docs/research/ or docs/BUILD-PLAN.md. UI questions go to docs/DESIGN-QUESTIONS.md.
- Give each builder a disjoint set of files and say which files other builders own.
- server/test/helpers.ts pins product defaults off unless `makeRuntime({ productDefaults: true })`; a test that needs a
  setting must switch it on.
- Read the failing transcript or app before believing a failure: every failing check step in the first multi-N runs was a
  harness artefact. And the reverse: the `leanTeam` failure looked like an artefact and was a real bug.
- The harness criterion `spawned` fails by construction in arms that avoid spawns: judge by check steps.
- Eval agents run with bypass permissions and can change the machine (the pip and npm installs above). The harness sets
  `PLAYWRIGHT_SKIP_BROWSER_GC=1`; if server tests in check-helper.test.ts fail with mode `syntax-only`, repair with
  `PLAYWRIGHT_SKIP_BROWSER_GC=1 npx playwright-core install chromium-headless-shell` in the repo.
- Two harness chains must not share ports, and two started in the same second used to share a folder (fixed in cli.ts).
- The dev servers: `npm run dev` (server 4318, web 5173). Preview through .claude/launch.json, never a shell-started server.
