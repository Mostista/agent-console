# Cycle 4 plan: a baseline that can fail, spawn discipline, what the console buys (2026-11-09)

Inputs: docs/cycle3-plan.md (what was built), docs/evals/cycle3.md (what was measured and its Decisions section) and the
survey docs/next-steps/cycle4-research.md (7 ranked candidates, 5 harder scenarios, supply-chain notes). The mode is
unchanged: several approaches per goal, each behind a setting, measured on mini projects, winners become defaults, losers are
recorded with their numbers (see docs/evals/cycle3.md, Decisions, for the cycle-3 outcome this plan starts from).

## 1. What cycle 3 settled and what it left open

Settled (docs/evals/cycle3.md, Decisions): see that table for the orchestrator model, orchestrator effort, finishWaits,
reviewerRuns, evaluator, workerEffort, advisorPrompt and teamShapes. The one-line version: a Sonnet orchestrator and a
low-effort Opus orchestrator each cut the run cost by about 40% with every check still passing; the verifier structures
found nothing because nothing was left to find.

Open, in order of value:

1. **Every scenario is at the quality ceiling** for both orchestrators. `kanban` (18 steps), `fixit` (4 seeded defects) and
   the hard `bugfix` (3 planted bugs across 20 files) all pass 3/3 or 5/5 at baseline. Reviewers, evaluators and test
   writers cannot show value until a baseline misses something, so the first job of cycle 4 is a scenario pack whose
   baseline fails at least 1 run in 3 for a reason that is not a harness artefact (survey section 5).
2. **We do not know what the console buys.** No control arm has ever run: Opus alone with no workers, an orchestrator with
   exactly one worker, or a plain `claude -p` with the same prompt. Opus alone fixed the hard bugfix in 38 s for $0.206 while
   a two-worker team on `team` costs about $0.40 to $0.50. The cheapest reliable shape may be smaller than the playbook's
   "one worker per piece".
3. **Spawning is the cost driver that no setting touches.** Every orchestrator spawns two Sonnet workers on every task, and
   the independent evidence (survey section 2, the Google/MIT scaling study) says multi-agent variants lose 39-70% on
   sequential work. A scaling rule in the playbook plus a hard cap is the direct lever.
4. **Gates are never tested for vacuity.** A `check` that passes at spawn time (before any work) proves nothing; a broken
   one errors silently. Nobody has counted how many of our gates were vacuous.
5. **Reliability has no metric at ceiling.** Pass/fail stops moving; failure modes per run (premature claims, ignored
   sibling input, missing verification, repeated steps) still would. Cycle 3 saw one "claimed complete before the reviewer
   reported" on Opus and one `owns` path outside the work folder on Sonnet; both are modes, not failures.
6. **Worker reads before the first edit** are the one token sink the digest tools target; untested here. Pruners and
   condensers stay out until a scenario produces contexts past 60k tokens (ours peak near 25k).

## 2. Settings added this cycle (all in the Settings pane, all off by default until measured)

| Setting | Type | Default | What it does |
|---|---|---|---|
| `scalingRules` | boolean | false | Adds the scaling table to the playbook: do it yourself under N disjoint files or when steps depend on each other; one worker when a second pair of hands reads, not writes; two or three only for disjoint file sets with independent checks |
| `workerCap` | `0 \| 1 \| 2 \| 3 \| 6` | 0 (off) | Hard cap on live workers per orchestrator; `spawn` past the cap replies "cap reached: finish or retire a worker first"; the harness flag `--max-workers N` sets it |
| `redFirstCheck` | boolean | false | On `spawn`, the server runs the brief's `check` once before the worker starts; a pass is reported back as "vacuous check (passes before any work)", an error as "broken check: <first line>", once per spawn |
| `doneEvidence` | boolean | false | The typed report must carry one evidence line per `done` bullet (command or path plus what was seen); a report without them bounces once |
| `repoDigest` | `'off' \| 'outline'` | `'off'` | Workers on a seeded repo get a one-screen outline (files, exports, test commands) in the brief instead of reading the tree first; our own script, no third-party code |
| `failureLabels` | boolean | false | After `finish`, a one-shot Sonnet judge labels the orchestrator transcript with the MAST failure modes; stored next to the evaluator result and shown in the token panel |

Control arms need no settings: `--orchestrator-tools solo` (no spawn tool), `--max-workers 1`, and `--minimal` (one `claude -p`
without the console) are harness flags only.

## 3. Builders (Sonnet 5.5; CLAUDE.md rules; owned files only; nothing committed by builders; tests required; rebuild
shared and console-mcp dist after editing them)

- **H3 Hard scenario pack.** Four fixtures and checks (survey section 5, ideas 1 to 4): `chain` (six dependent features,
  ordered Playwright steps, a break at step k zeroes the rest), `contract` (an HTTP service and a CLI client from one prose
  spec with one planted ambiguity; the check runs 10 calls), `refactor` (rename a concept across a 15-file CommonJS fixture
  and extract a helper; 40 hidden characterisation tests, grep for the old name, no test file edited) and `buried` (a one-page
  spec with 12 requirements, 4 inside rationale paragraphs, 2 contradicting a naive default; scripted probes). Each ships with
  the fixture, the check, unit tests of the check on a good and a bad build, and an Opus baseline n=3. Keep a scenario only if
  its baseline fails at least 1 of 3 for a real reason; harden once, then drop. ~900 lines.
- **C1 Control arms (harness only).** `--orchestrator-tools solo` launches the orchestrator without `spawn` and `team`;
  `--max-workers 1` caps spawns at one in the harness settings; `--minimal` runs one `claude -p` with the scenario prompt in
  the work dir, no console, and still scores the outcome. Arm files `solo`, `one-worker`, `minimal`. ~150 lines.
- **S2 Spawn discipline.** `scalingRules` playbook section (under 60 words) and `workerCap` in the spawn handler with the
  reply text; both in the Settings pane. ~120 lines.
- **G1 Gate hygiene.** `redFirstCheck` (reuse `runGate`; 60 s timeout; the result goes back to the orchestrator as one
  `[console]` line and into the worker record) and `doneEvidence` (parseReport gains an evidence list; the bounce text names
  the bullets without evidence). ~220 lines.
- **D1 Repo digest.** `scripts/outline.mjs`: files by directory with size, exported names from `module.exports` and
  `export`, test files and the test command from package.json; capped at 60 lines; rendered into the brief when
  `repoDigest=outline` and the work dir already has files. ~160 lines.
- **L1 Failure labeler.** `server/src/console/labels.ts`: one-shot `claude -p` (Sonnet, read-only) over the orchestrator's
  `.cli.jsonl` with the MAST list; JSON `{modes:[{mode, evidence}]}`; stored in data/agents/<id>/labels.json; the harness adds
  `modesPerRun` (group J) and the token panel shows the list. Calibrate on 20 cycle-3 runs labelled by hand first. ~300 lines.
- **A2 Analyst.** Direct-effect analysis of every block into docs/evals/cycle4.md, the Decisions table, and the cache-prefix
  audit (survey item 7) as a side report over the cycle-3 tokens.json files.

## 4. Measurement blocks (Sonnet 5.5 orchestrator at the cycle-3 default effort and Sonnet workers unless the arm says
otherwise; 3 runs, n>=5 where a default flips)

| Block | Arms | Scenarios | Decides |
|---|---|---|---|
| A ceiling | baseline Opus, baseline Sonnet | the four new scenarios | which scenarios can fail; harden or drop the rest before anything else |
| B controls | solo, one-worker, minimal, baseline | `team`, `team-shared`, `fixit`, `bugfix`, plus the surviving new scenarios | what the console buys over a single agent, per scenario class |
| C discipline | scalingRules, workerCap=1, workerCap=2, both | the same as B | the default scaling rule and cap; kill on any quality drop or under 10% saving on `team-shared` plus `fixit` |
| D gates | redFirstCheck, doneEvidence, both | `fixit`, `bugfix`, `contract`, `buried` | vacuous or broken checks caught; misses caught by evidence lines; kill if none seen in 30 spawns |
| E digest | repoDigest=outline | `fixit`, `bugfix`, `refactor` | worker tokens before the first edit; kill under 5% of run tokens or any stale-outline error |
| F labels | failureLabels on every arm above | all | agreement with hand labels on 20 runs (keep at 80% or more); modes per run by arm |

Decision rule as before: a default flips when quality holds on every run and the direct effect is at least 5% of the run,
or the change fixes a measured miss; zero-risk changes may flip on a smaller effect with the reasoning written down. Per-run
USD alone never decides (identical baselines differ by about 20%).

## 5. Not this cycle

- Pruners and condensers (SWE-Pruner, Squeez, SWEzze, AgentDiet, ACON): they act on contexts we do not reach; revisit if
  `refactor` or a long-file fixture pushes a worker past 60k tokens.
- Context editing, server-side compaction, programmatic tool calling: API-only features, not available to the CLI processes.
- repomix `--compress`: no independent number, and a repo's `repomix.config.*` is executable; our own outline first.
- Debate and self-consistency voting: no coding evidence, and N times the cost.
