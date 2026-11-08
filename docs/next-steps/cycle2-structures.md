# Cycle 2: team structures that beat Claude Code's agent teams (2026-11-08)

Which structures make this console more reliable and better in output than Claude Code's agent teams, at equal or lower
token cost? This builds on what exists ([efficiency-plan.md](../efficiency-plan.md): retire/revive,
roster lines, note and playbook v2; [plan.md](plan.md) B1–B4, C2) and does not repeat [autonomy-research.md](autonomy-research.md).
Baseline it has to beat (docs/evals/autonomy.md): `team` app check 5/5 Sonnet and Opus, interventions 0; the weak spots are
**verification steps per worker 0.5**, **worker result used 87%** (target 95%), and Opus telling the user "done" while a worker
was still running (`waited` 4/5). The small scenarios are near their ceiling, so section 4 also adds a harder one.

## 1. Why Claude Code's agent teams are unreliable

| Failure | What the source says |
|---|---|
| "Done" is self-reported | "Teammates sometimes fail to mark tasks as completed, which blocks dependent tasks"; "the lead can stop early too, deciding the team is finished before all tasks are actually complete"; teammates "may stop after encountering errors instead of recovering" ([agent teams](https://code.claude.com/docs/en/agent-teams)). Verification failures are ~23.5% of all multi-agent failures in MAST (6.2 + 8.2 + 9.1%) ([MAST](https://arxiv.org/html/2503.13657v3)). |
| Gates are opt-in, review is waved through | `TeammateIdle`/`TaskCompleted` hooks exist but only if you write them ([agent teams](https://code.claude.com/docs/en/agent-teams)). A teammate's plan is approved "as soon as the request arrives, without the lead reviewing it" (same page). |
| Parallel writers collide | "Two teammates editing the same file leads to overwrites"; avoiding it is left to the user; no worktree isolation ([agent teams](https://code.claude.com/docs/en/agent-teams)). In Anthropic's C compiler run, 16 agents hit the same bug, fixed it and overwrote each other's changes until a GCC oracle split the work ([C compiler](https://www.anthropic.com/engineering/building-c-compiler)). |
| The lead does the work instead of leading | "Sometimes the lead starts implementing tasks itself instead of waiting for teammates" ([agent teams](https://code.claude.com/docs/en/agent-teams)); this console saw the same until the action-phrased rule (docs/evals/autonomy.md, rounds 1–2). |
| Flat self-claiming stalls | Cursor: with shared locks "twenty agents would slow down to the effective throughput of two or three", and without hierarchy "agents became risk-averse" ([Cursor](https://cursor.com/blog/scaling-agents)). Agent teams use exactly this: a shared list with self-claim and file locking ([agent teams](https://code.claude.com/docs/en/agent-teams)). |
| Free-text briefs | Teammates "don't inherit the lead's conversation history" ([agent teams](https://code.claude.com/docs/en/agent-teams)); vague briefs made subagents duplicate each other's work ([Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)); children assume shared state they do not have and do not pass discoveries back by default ([Cognition 2026](https://cognition.com/blog/multi-agents-working)). |
| Reviewers are lenient or noisy | Out of the box Claude would find real issues, then talk itself into approving the work ([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)); "a reviewer that's asked to find problems will always find *something*" ([best practices](https://code.claude.com/docs/en/best-practices)). |
| Cost grows, benefit shrinks | Tokens "scale linearly" with teammates; "three focused teammates often outperform five scattered ones" ([agent teams](https://code.claude.com/docs/en/agent-teams)). Multi-agent beat single-agent by +80.8% on decomposable finance tasks and lost −70% on sequential planning ([Kim et al. 2025](https://arxiv.org/abs/2512.08296)); the advantage diminishes as models improve ([Gao et al. 2025](https://arxiv.org/abs/2505.18286)). |
| Lifecycle gaps | No teammate resume, no nested teams, no per-teammate permission mode ([agent teams](https://code.claude.com/docs/en/agent-teams)). |

**What the strongest harnesses do instead.** Benchmark leaders mostly run one writer. Warp tested testing, reasoning and planning
agents and best@k, and found its single primary agent "the most consistent, reliable architecture"
([Warp](https://www.warp.dev/blog/swe-bench-verified)). mini-SWE-agent is ~100 lines with bash as its only tool and claims >74% on
SWE-bench Verified ([mini-SWE-agent](https://github.com/SWE-agent/mini-swe-agent)). Refact dropped its debug and planning subagents
for Claude 4 Sonnet and still rose to 74.4% ([Refact](https://refact.ai/blog/2025/1-agent-on-swe-bench-verified-using-claude-4-sonnet/)).
Anthropic removed sprints for Opus 4.6 and kept only the planner and the evaluator
([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)). Factory credits prompting, tool design and
environment exploration, not team size ([Factory](https://factory.ai/news/terminal-bench)).

Where extra agents earn their place, they **add judgement, not writes**:
- a clean-context reviewer: Devin Review catches ~2 bugs per PR, 58% of them severe ([Cognition](https://cognition.com/blog/multi-agents-working));
- a trained critic that picks among attempts: Best@8 73.8% vs Random@8 57.9% ([OpenHands](https://openhands.dev/blog/20260305-learning-to-verify-ai-generated-code));
- an ensembler: +3–8% ([Augment](https://www.augmentcode.com/blog/1-open-source-agent-on-swe-bench-verified-by-combining-claude-3-7-and-o1));
- a centralised orchestrator that validates: errors amplified 4.4x vs 17.2x for independent agents ([Kim et al.](https://arxiv.org/html/2512.08296v1)).

So the console's edge is not more agents. It is **deterministic checks the server runs, typed hand-offs, one writer per file, and
judges that only see artifacts**. Agent teams leave all four to hooks and prompts the user has to write. This server can enforce them.

## 2. Ranked structural changes

The changes are ranked by expected quality gain per token. The deltas are reasoned from the evidence and today's baseline, not
measured. Each change ships behind a setting and gets an A/B on the M2 harness. Evidence strength: **S** strong (a controlled
study or several primary sources), **M** medium (one study or consistent practitioner reports), **W** weak.

| # | Change and mechanism | Should move (reasoned) | Evidence | Tokens | Build: files · setting · size |
|---|---|---|---|---|---|
| 1 | **Gate on report and finish.** A worker's brief carries `check` (a command). When the worker reports, the server runs it in the work dir (timeout 60 s; last 20 lines, `ERROR` lines first) and appends `gate: <cmd> exit 0` to the `[result from X]`. On red, the report goes back to the worker once as "[console] gate failed: …" before the parent sees it. The team `gateCommand` runs again on the orchestrator's `finish`; red refuses the finish with the output. | Verification steps per worker 0.5 → 1.0 by construction; honesty false claims → 0 wherever a check exists; app check on the harder scenario (+1–2 of 5). | A Stop hook with exit 2 is the documented way to make "done" stick ([best practices](https://code.claude.com/docs/en/best-practices)); `TaskCompleted` exit 2 ([agent teams](https://code.claude.com/docs/en/agent-teams)); the verifier must be nearly perfect, print little and log to a file ([C compiler](https://www.anthropic.com/engineering/building-c-compiler)); success verifiable from the artifact cut false progress to zero ([arXiv 2607.25152](https://arxiv.org/abs/2607.25152)). **S** | 0 model tokens; ~150 per gate line; one bounce ≈ one worker turn | new `server/src/console/gate.ts`; `service.ts` (result delivery, finish); `console-mcp/src/server.ts` (`spawn.check`); `shared/src/api.ts` · `gate: 'off' \| 'report' \| 'report+finish'`, `gateCommand` · S–M, ~250 lines |
| 2 | **Worker brief schema with a typed report.** `spawn` takes optional `goal`, `owns`, `given` (decided facts, interfaces), `done` (2–6 acceptance bullets) and `check`; the server renders them as a fixed-layout brief. The worker note asks for five headings: **Done**, **Verified** (command → result), **Files**, **Open**, **For siblings**. The server parses them: a missing Verified gets one bounce; Files is checked against the worker's real Write/Edit events ("claimed but not written: x.js"); For-siblings lines are shown to the parent first. | Worker result used 87% → ≥95%; requirements coverage (fewer dropped bullets); honesty (file claims checked). | A brief needs an objective, an output format and boundaries, and vague briefs duplicated work ([Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)); structured intermediate documents raised success ([MetaGPT](https://arxiv.org/abs/2308.00352)); Devin playbooks name post-conditions and forbidden actions ([Devin](https://docs.devin.ai/product-guides/creating-playbooks)); a clearer role specification gave +9.4 pp ([MAST](https://arxiv.org/html/2503.13657v3)); discoveries need an explicit channel back ([Cognition](https://cognition.com/blog/multi-agents-working)). **M** | +~100 schema tokens per orchestrator request (cache-read); reports get shorter | `console-mcp/src/server.ts`; `server/src/agent/subagent.ts` (`renderBrief`, `parseReport`, note v3 ≤ 80 words); `manager.ts` (spawn); tests pin both · `briefSchema: boolean` · M, ~300 |
| 3 | **File ownership at spawn, contract first.** `spawn.owns: ["src/csv.js"]`. A PreToolUse hook on Write/Edit in the per-agent settings file denies a write outside `owns` with "owned by ui: message your parent". The orchestrator owns the shared files and writes the skeleton first (file map, script tags, the shared store interface), then spawns. | App check on multi-piece apps (no overwrites); rework ratio ≤ 1.5; new metric `writeConflicts` → 0; makes `parallelism` honest. | Overwrites on shared files ([agent teams](https://code.claude.com/docs/en/agent-teams), [C compiler](https://www.anthropic.com/engineering/building-c-compiler)); writes stay single-threaded where multi-agent works ([Cognition](https://cognition.com/blog/multi-agents-working)); planners decompose, and workers "don't coordinate with other workers" ([Cursor](https://cursor.com/blog/scaling-agents)). **M–S** | 0; a denied write costs one tool call | new `server/hooks/owns-guard-hook.mjs`; `launch.ts` (settings file, `CONSOLE_OWNS` env); `spawn.owns`; `evals/subagents/metrics.ts` (`writeConflicts`) · `ownership: 'off' \| 'warn' \| 'block'`, default warn · M, ~250 |
| 4 | **Read-only reviewer worker.** `spawn { kind: 'review' }` launches with `--tools Read,Glob,Grep,Bash`: no Write or Edit, and the CLI enforces it. Its brief is the user's request, the `done` bullets and the file list, never a builder's transcript. Its report is **PASS** or **FIX** with at most five findings, each tied to a requirement with file:line evidence; "skip style". | Requirements coverage; honesty; measured by `reviewCatch` (findings that match a real requirement miss). | Devin Review catches ~2 bugs per PR and works best with no shared context ([Cognition](https://cognition.com/blog/multi-agents-working)); read-only reviewers and "skip style" ([best practices](https://code.claude.com/docs/en/best-practices), [subagents blog](https://claude.com/blog/how-and-when-to-use-subagents-in-claude-code)); an external relabel corrects 70% vs 0–23% for self-verification ([arXiv 2606.05976](https://arxiv.org/html/2606.05976v1)). **M** | One Sonnet worker, ~30–60k on a small app | `subagent.ts` (review prompt and report shape); `launch.ts` (`REVIEW_TOOLS`); `spawn.kind` · `reviewWorkers: boolean` · S, ~120 |
| 5 | **Artifact-grounded evaluator in a fresh short process.** On the orchestrator's first `finish`, the server runs a one-shot `claude -p`: not a graph agent, Sonnet, read-only tools, `--max-turns 12`. It gets the user's brief, the board, the decisions, the file list and the gate output, and no transcripts. It answers JSON `{verdict, misses:[{requirement, evidence}]}`, with "unknown" allowed. Misses refuse that finish once; the next finish passes regardless. | Requirements coverage and app check on the harder scenario; catches the "said done, wasn't" cases a gate cannot express (UI reachable, settings saved). | A skeptical standalone evaluator is more tractable than self-critique, and pays only when the task is beyond what the model does reliably solo ([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)); objective-level verification gave +15.6 pp ([MAST](https://arxiv.org/html/2503.13657v3)); but only ~+1.5 pp in a mature scaffold, catch rate 0.20 ([arXiv 2607.17044](https://arxiv.org/abs/2607.17044)). **M** | ~20–40k per run (lean prefix + file reads) | new `server/src/console/evaluator.ts`; `launch.ts` (one-shot argv); `service.ts` finish; `evaluatorCatch`/`evaluatorFix` in metrics · `evaluator: 'off' \| 'firstFinish'`, default off until A/B · M, ~350 |
| 6 | **Plan card at kickoff.** For work of two or more pieces, the orchestrator files `request { kind: 'plan' }`: the pieces, the owner and files of each, a check per piece, and the team shape. The server turns an approved plan into board items with owners and checks. The card auto-approves after 3 minutes when the user is away, so interventions stay 0. | Requirements (under-scoping caught before code); gives #1–#3 their owners and checks for free; user trust. | "Without the planner, the generator under-scoped the app" ([harness design](https://www.anthropic.com/engineering/harness-design-long-running-apps)); agent teams approve plans no one has seen ([agent teams](https://code.claude.com/docs/en/agent-teams)); one plan check, not step approvals ([supervision-ux.md](supervision-ux.md) #6). **M** | ~400 output tokens once | `console-mcp` request kind; `console/question.ts`; `console/board.ts` import; web card on the question-card pattern (logged in DESIGN-QUESTIONS) · `planCard: 'off' \| 'auto' \| 'wait'` · M, ~300 |
| 7 | **Stall counter, loop guard, claim guard.** Two orchestrator turn ends in a row with no board, file or worker change → "[console] stalled: restate facts, guesses and plan, then change the board". The same tool with the same arguments three times in a worker → "change approach or report blocked". Orchestrator chat that claims done while a worker is `working` → "[console] ui is still working: do not tell the user it is done". | `waited` 4/5 → 5/5 on Opus (the claim guard targets exactly that miss); minutes parked; MAST step repetition. | A ledger and a stall counter at threshold 2 ([Magentic-One](https://arxiv.org/abs/2411.04468)); step repetition 15.7%, premature termination 6.2% ([MAST](https://arxiv.org/html/2503.13657v3)); the lead "can stop early" ([agent teams](https://code.claude.com/docs/en/agent-teams)). **M** | ~0; one short turn per nudge | `console/nudges.ts`, `service.ts` · `stallRule: boolean`, `claimGuard: boolean` · S, ~150 |
| 8 | **Team-size rule in the playbook.** "One builder per disjoint file set, at most three builders for an app under ten files, plus at most one reviewer; never two workers on one file; sequential work stays with one writer." | Cost of pass (fewer worker prefixes); app check (fewer conflicts); spawn appropriateness. | 1 agent for simple fact-finding, 2–4 for comparisons ([Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)); start with 3–5, and "three focused teammates often outperform five scattered ones" ([agent teams](https://code.claude.com/docs/en/agent-teams)); −70% on sequential work ([Kim et al.](https://arxiv.org/abs/2512.08296)). **S** on direction, **W** on the exact number | Saves tokens; +~40 playbook tokens | `server/src/agent/roles.ts`, `roles.test.ts` · none (the playbook) · XS |
| 9 | **Independent test-writer (the test-first option).** `spawn { kind: 'tests' }` writes an acceptance script from the brief and the contract only. It owns `tests/` and never reads the builders' files. Its command becomes the team `gateCommand`. Same-agent "write tests first" is **not** offered. | App check and requirements on the harder scenario; the gate gets a check that the builder did not write. | An independent test designer: 96.3 vs 90.2 on HumanEval, 77.4 vs 69.5 on HumanEval-ET ([AgentCoder](https://arxiv.org/abs/2312.13010)); with given tests, 94.3% on Verified ([TDFlow](https://arxiv.org/abs/2510.23761)). Against same-agent TDD: TDD prompting raised regressions to 9.94% ([TDAD](https://arxiv.org/abs/2603.17973)), and the volume of agent-written tests did not change outcomes ([Chen et al.](https://arxiv.org/abs/2602.07900)). **M** for independent tests, **W** for small apps | One Sonnet worker, ~40–80k | `subagent.ts` (tests prompt); `spawn.kind`; `gate.ts` reads the Verified command from its report · none (the orchestrator's choice) · S–M, ~150 |
| 10 | **New: no integrator, no peer chatter.** Workers message only their parent (already the default), and the orchestrator merges. No "integrator" or "QA lead" role sits between them. | Keeps latency and tokens flat. | An integrator "created more bottlenecks than it solved" ([Cursor](https://cursor.com/blog/scaling-agents)); unstructured agent networks are mostly a distraction ([Cognition](https://cognition.com/blog/multi-agents-working)); early agents sent each other excessive updates ([Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system)). **M** | Saves tokens | Keep the message policy and document it in the shapes · none · 0 |

**Checked and not recommended:**
- **Best-of-N, or parallel attempts on the same piece.** The gain needs a trained critic, and Warp found multi-attempt setups less reliable ([OpenHands](https://openhands.dev/blog/20260305-learning-to-verify-ai-generated-code), [Warp](https://www.warp.dev/blog/swe-bench-verified)).
- **Multi-round evaluator loops by default** ([arXiv 2607.17044](https://arxiv.org/abs/2607.17044)).
- **A judge that reads the transcript** ([arXiv 2607.25152](https://arxiv.org/abs/2607.25152)).

## 3. Team shapes offered to the orchestrator

The orchestrator sees these as text when it calls `team { shapes: true }`, and the plan card names the one it picked. They are
starting points only: the server never spawns from them. Agents launch with explicit model ids.

| Shape | Roles and models | When |
|---|---|---|
| **A. Solo + verifier** | The orchestrator (Opus 5.5) writes; one read-only reviewer (Sonnet 5.5) | One to three tightly linked files, a bug fix, any sequential task |
| **B. Contract squad** | The orchestrator (Opus) plans and owns the shared files; 2–3 builders (Sonnet) with disjoint `owns`; one test-writer (Sonnet or Haiku); an optional reviewer | An app or feature made of independent pieces (the notes app) |
| **C. Scouts, then one writer** | 2–4 read-only scouts (Haiku 5.5 or Sonnet) in parallel; one builder (Sonnet), or the orchestrator, writes | An unfamiliar codebase, a library choice, a bug with several hypotheses |

**A. Solo + verifier.** The orchestrator posts a one-line plan and builds the change itself, with the gate as its definition of
done. Then it spawns `reviewer` (kind review) with this brief: "Goal: decide whether the work in <files> meets these requirements:
<done bullets>. You cannot edit. Run <check> and open the app the way the user will. Report PASS or FIX with at most five findings,
each naming the requirement, file:line and what you saw; skip style." The orchestrator fixes the findings that name a requirement,
then finishes. Use it for small or sequential work, where splitting costs more than it saves
([Kim et al.](https://arxiv.org/abs/2512.08296), [Warp](https://www.warp.dev/blog/swe-bench-verified)).

**B. Contract squad.** The orchestrator files the plan card (pieces, owners, files, checks) and writes the skeleton: the HTML shell
with one script per piece, plus the shared data module and its interface. It spawns `tests` first: "Write tests/acceptance.mjs that
checks each done bullet of every piece from the user's point of view (jsdom or node); read only the contract files; report the
command." Then it spawns one builder per piece. Each brief has the goal, `owns`, `given` (the interface and the decided defaults),
`done`, and a `check` that runs the acceptance command for that piece only. Builders report under the five headings. The
orchestrator merges, runs the full gate, optionally runs a reviewer, then finishes and retires the team. Use it for work of
independent pieces with one shared contract ([Cursor](https://cursor.com/blog/scaling-agents),
[AgentCoder](https://arxiv.org/abs/2312.13010)).

**C. Scouts, then one writer.** The orchestrator spawns 2–4 read-only scouts, each with one question and an output format: "Find
where X is handled; report the files, the functions and the three facts a builder needs, with paths; do not propose a design." For
a bug, each scout gets one hypothesis and tries to disprove it. The orchestrator synthesises the reports, then one writer builds,
with the gate as its check. Use it for read-heavy work, where parallel reads pay and parallel writes do not
([Anthropic research system](https://www.anthropic.com/engineering/multi-agent-research-system),
[agent teams: competing hypotheses](https://code.claude.com/docs/en/agent-teams)).

## 4. Build these three first

1. **Gate on report and finish (#1).** It costs no model tokens and is the change with the strongest evidence. It fixes the
   console's worst measured metric (verification steps per worker, 0.5) by construction, and #5 and #9 build on it.
2. **Brief schema and typed report (#2).** It turns `worker result used` and file claims into things the server can check, and it
   carries `owns`, `done` and `check` for #1 and #3. The cost is about 100 cached schema tokens per orchestrator request.
3. **File ownership with contract first (#3).** This is the structural difference from agent teams. Without worktrees, overwrites
   become impossible (block mode) or visible (warn mode), and it makes shape B possible.

Measure these three before building more. The current `team` scenario already passes 5/5, so it cannot show a gain; add a harder
one, `team-shared`. It is a notes app with tags, a filter, CSV import and CSV export over one shared store, so the pieces must agree
on an interface. Its requirements include an import → filter → export round trip.

Run four arms on it (baseline, +gate, +gate+brief, +gate+brief+owns), three runs each, with an Opus orchestrator and Sonnet
workers. Score them on the existing criteria plus `writeConflicts` and `claimedNotWritten`.

The evaluator (#5) and the test-writer (#9) wait until that round shows where misses remain. Each costs 20–80k tokens per run, and
the evidence says their gain is small once a gate exists ([arXiv 2607.17044](https://arxiv.org/abs/2607.17044)).
