# What the token research found, and what it is worth

Between 29 October and 16 November 2026 this project ran about 1,000 measured agent runs to find out how to make a team of
Claude agents use fewer tokens at the same quality. This file is the critical summary: what held up, what did not, and what
was wrong. The raw runs, harness and per-cycle write-ups are in git under the tag `research-archive`.

## How far to trust any of it

Three limits apply to every number below.

1. **Quality was at ceiling.** In nearly every experiment every arm passed every check (21 of 21, 29 of 29, 718 of 718). A
   test that nothing fails cannot show that a change is harmless, only that it is not catastrophic. Quality was judged by
   scripts that click through the built app; nobody compared the code or the look of the results.
2. **Dollars are list price.** The account is a Max plan, billed in 5-hour and weekly usage windows, not per token. How the
   plan weights models and cache writes is not published and was never measured here. A result stated in dollars is a
   statement about the API price list. Results stated in tokens are the ones that hold on the plan.
3. **Run-to-run noise is 10 to 20%.** Two identical baselines differed by 23% in cycle 1. A saving seen at 3 runs
   disappeared at 5 runs more than once.

## Wrong: "use a cheaper model"

Several documents ranked "run workers on Haiku" as the top saving, with figures from 63% to 85%. Every one of those
figures is the price ratio between two models and nothing else. Measured in tokens, Haiku used more in every experiment:

| experiment | Haiku tokens against Sonnet |
|---|---|
| stored runs, 31 October | 2.1 times |
| overhead study, tuning tasks | 2.8 times |
| overhead study, confirmation tasks | 3.4 times |
| cycle 5, per worker | 1.9 times |
| cycle 5, per run | 1.6 to 1.9 times |

The one comparison in plan usage (window percentage before and after) put Haiku at about the same cost per run as Sonnet,
and that measurement was itself too noisy to conclude anything. The Haiku arm in cycle 5 also ran at a lower effort level
than the Sonnet arm it was compared with, wrote 36% more code for the same app, and made the orchestrator spend 22% more
reviewing it. As an orchestrator, Haiku led 35 to 41% of runs to a clean result where Sonnet led 96%.

A weaker model costing less per token is a price list entry, not a finding, and it was presented as one. The app therefore
has no default that rests on it. Which model a role runs on is the user's choice in Settings.

The earlier claim in the opposite direction ("Haiku costs 3.2 times Sonnet") was also wrong: the CLI of that week did not
know Haiku 5.5 and priced it as an older model.

## Wrong or overstated

| claim | where it came from | what later measurement showed |
|---|---|---|
| Lean mode saves 76% | 21 small tasks on one machine | The fixed prompt shrinks from about 27,000 to about 6,000 tokens per request (26,300 measured on Sonnet in these runs). That is real. On longer tasks the saving was about 20% of input tokens, because the task's own content dominates |
| A "stop when done" prompt snippet saves 33% | a vendor page | The snippet tested was a different one, and it raised cost at low and medium effort |
| Hand off to a fresh session at 200,000 tokens | reasoning, no runs | Sessions peaked at 27,000 to 49,000; the product uses 100,000 |
| A 5-minute prompt cache for workers saves 4% | cycle 1 | Tokens were unchanged; the saving is the price of a cache write, and it only exists while no pause is longer than 5 minutes. v1 uses the default 1-hour cache for every agent |
| A reviewer agent, an evaluator agent, a test-writer agent raise quality | literature | 0 real defects caught in 6 reviewer runs, 0 in the evaluator runs; cost rose 6 to 18% |
| "Verify once" and "smaller teams" prompt rules | cycle 5 candidates | No effect on what they aimed at; the smaller-team rule shipped the only broken app of the cycle |
| Caveman-style terse prompts, the rtk command filter | third-party tools | No measurable effect |
| Opus advisor for a Sonnet orchestrator | vendor feature | Never called in 12 runs unless forced |

## What held up (same model, a clear mechanism, quality checks passed)

These are built into v1 as fixed behaviour. Each one moved the thing it was aimed at, not just the run's total.

| finding | evidence | effect |
|---|---|---|
| Long Bash commands fail on Windows. Git Bash cuts a quoted argument at 8,186 characters, so a file written through a long heredoc fails and is written again | 14 live probes found the limit; 64 of 64 commands sorted cleanly around it | 17 to 25% of a team run was spent on failed commands. A hook moves long commands into a file: failed calls 1.8 to 0.2 per run, run cost -20% (5 runs) |
| Deliver worker reports together | cycle 5, two rounds | Orchestrator turns started by a report: 2.2 to 1.0 |
| Append the user's request to each brief instead of having the orchestrator restate it | cycle 5, two rounds | Brief length -38 to -41% |
| Short reports (done, verified, open) | cycle 5, two rounds | Report length -37 to -39% |
| Give agents a ready page-check command | cycle 5, two rounds | Calls spent looking for a browser: 1.1 to 1.5 down to 0 |
| Lean launch flags (a tool allowlist, no auto-memory, no CLAUDE.md, no git instructions) | per-flag attribution, deterministic | Fixed prompt about 27,000 to about 6,000 tokens per request (27,400 measured on Haiku 4.5, 26,300 on Sonnet) |
| Coordinator tool list for orchestrators | cycle 1, deterministic | 1,659 fewer prompt tokens per orchestrator request |
| Read guard: a whole-file Read of a large file is capped and the agent is told to read a range | 5 runs per arm, p about 0.008 | -24% uncached tokens on work in an existing codebase. No effect when agents write new files |
| The console itself costs nothing extra | cycle 4 control arms | One agent with the console costs the same as plain `claude -p` |
| The prompt cache is healthy | 2,206 calls, 0 misses | No further saving available there |
| Resuming after the cache expired costs about 33 times a warm turn | 4 probes | Hand off to a fresh session instead of resuming a large stale one |
| Extra workers buy wall time, not savings | 48 runs, 143 workers | Each extra worker adds a brief, a report and an orchestrator turn |
| Check with text before screenshots | cycle 2 | Screenshots per run 2.0 to 1.0 |

The five team levers together (long-command hook, batched reports, attached request, short reports, page-check command,
with late retirement) measured -21% in dollars and -19% in tokens at 4 runs. With low-effort workers added the set measured
-37% in dollars and -38% in tokens at 5 runs across three scenarios, with every check passing. Low effort is a quality
trade that the checks could not see, so in v1 it is a setting (medium by default) and not a fixed behaviour.

## Not known

- How the Max plan weights models, cache writes and effort levels. A protocol to measure it exists in the archive
  (`docs/next-steps/cycle5/plan-usage.md` at the git tag `research-archive`); it needs a quiet account for about four hours and was never run.
- Whether the levers above keep quality on tasks harder than small web apps. All tuning happened on three scenarios.
- Whether a team ever beats one agent on quality. On every task measured, one agent passed the same checks at 20 to 45% of
  the team's cost. A team is for work too large for one context, for parallel wall time, and for keeping each piece
  visible and steerable; the measurements do not show a quality gain.

## What is kept in the repository

- `docs/research/mcp-overhead.md`: the measured CLI flags and the stream-json event shapes the parser follows.
- `docs/research/handoff.md`: the context-size formula and the handoff note design.
- `docs/research/read-guard.md`: the read-guard experiment (was `opus-context/REPORT.md`).
