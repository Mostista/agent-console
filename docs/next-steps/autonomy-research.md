# Autonomy research: twelve evidence-backed next steps (2026-11-04)

Scope: what the 2024–2026 literature and serious practitioner write-ups say about multi-agent systems that run long,
self-correct and need no human in the loop, beyond what docs/autonomy-plan.md and docs/looping-plan.md already cite
(Anthropic's harness posts, Reflexion, Voyager, the Ralph loop). Each item gives the claim, the evidence with numbers,
the concrete change to the console (prompt, server rule, tool, UI or eval), and a note on how strong the evidence is.
Many 2026 sources are arXiv preprints that have not been peer-reviewed; they are marked.

Context that frames everything below: the console today measures ~96% clean runs for Sonnet on small single-agent app
tasks (docs/evals/final.md), has one thin team scenario (`spawn -> results -> combined`, n=1), and is about to add a
board, standby, an evaluator loop and an interventions metric (T5, T8–T13). The recommendations are ordered by expected
payoff for those tasks.

## 1. Parallelise reads, serialise writes: one owner per file set, and a manager that merges

**Claim.** Teams pay off on read-heavy, parallelisable work (research, code search, review). Parallel *writers* make
conflicting implicit choices and fragment decisions; the pattern that works is "map-reduce-and-manage": split, let
children execute on disjoint scopes, manager synthesises.

**Evidence.** Cognition, "Multi-Agents: What's Actually Working" (2026): most working multi-agent setups are read-only
subagents; writes stay single-threaded; managers that over-specify "backfire"; children do not share state unless it is
made explicit; discoveries need an explicit channel back to the manager. Anthropic's research system got +90.2% over a
single agent on *research* at ~15x the tokens (already cited in the plans). MAST (Cemri et al., NeurIPS 2025, 1,642
traces, kappa 0.88) puts "disobey task specification" at 11.8% and "reasoning–action mismatch" at 13.2% of failures,
both of which worsen when several agents interpret the same brief.

**Change.** (a) Playbook sentence: "Spawn workers for independent pieces that touch disjoint files; never two workers on
the same files; research and review workers are read-only." (b) `spawn` gains an optional `owns: ["src/csv/*"]` field;
the server records it on the worker and on its board items, and flags (console line to the parent, not a refusal) when
a second worker's Write/Edit lands inside another worker's `owns`. (c) Brief template in the playbook: objective, output
format, what is already decided, the file scope, and "report anything you learn that siblings need". (d) Eval: the
`parallelism` metric currently rewards overlap; add `writeConflicts` (files written by two workers in one run) with
target 0, and keep `team` scored on the merged result, not on worker throughput.

**Strength.** Practitioner evidence, consistent across Cognition and Anthropic; no controlled study of ownership rules.

## 2. Ground the evaluator in the artifact, not the transcript, and keep it out of band

**Claim.** An agent judging its own loop accepts stagnation as progress; a stronger judge that reads the transcript does
not fix this; a judge that sees only the real result does.

**Evidence.** "When Do Agent Loops Mistake Stagnation for Progress?" (arXiv 2607.25152, preregistered pilot, 54 cycles):
the agent claimed improvement in 54/54 cycles while 56% had zero or negative real-world delta; the self-verdict gate
accepted everything and eroded the best deployed state by 19%; the strongest in-band judge accepted cycles of which 44%
were regressions and rejected 38% of real improvements; when success was verifiable from the artifact the "mirage" fell
to zero; a sign-only accept/reject gate did about as well as full feedback (110.0 vs 113.0). Opera-style external critic:
+12.4 pp on SWE-Bench Pro for a 9B model vs at most +2.7 pp from self-critique. "The Self-Correction Illusion"
(arXiv 2606.05976): self-verification yields 0–23% correction vs 70% from an external relabel.

**Change.** T10's evaluator must receive the delivered files, the `verified` command and its *replayed* output, and the
brief, and nothing from the deliverer's transcript. Server rule: `deliver.verified` must name a command the server can
re-run (`npm test`, `node --check`, the headless browser step); the server re-runs it and stores the result next to the
agent's claim; a mismatch is shown as "claim not reproduced" and the deliver is bounced once. The evaluator's output
can be short (accept / reject + items); it does not need to explain at length.

**Strength.** The loop paper is a small pilot with one frontier agent; the direction is corroborated by the self-critique
literature and by Anthropic's own harness post (a skeptical standalone evaluator is more tractable than self-critique).

## 3. Expect a small marginal gain from the verification loop; spend the budget on one objective-level check

**Claim.** In a mature scaffold the verification loop rescues only a few points; most reliability comes from scaffolding,
routing and specialist models. In a weak scaffold, a single high-level "does this meet the task objective" check is the
single biggest cheap win.

**Evidence.** "Where Does Agent Reliability Come From?" (arXiv 2607.17044, one production agent): total uplift +11 pp on
SpreadsheetBench Verified (n=400, p<0.001), of which the isolated verification loop contributed ~+1.5 pp; verifier catch
rate 0.20, fix rate 0.75, no false-alarm regressions; replacing the small trained verifier with the generating frontier
model eliminated most rescues. MAST case study: adding a high-level task-objective verification step to ChatDev raised
ProgramDev success by +15.6 pp; clarifying who has the final say raised it +9.4 pp.

**Change.** Default the evaluator to one round per deliver (keep the cap of three as a ceiling, not a norm), graded
against three to five objective criteria derived from the brief, not a lint list. Add two eval metrics so we know whether
the loop earns its ~15k tokens: `evaluatorCatch` (evaluator items that pointed at a real requirement miss, judged by the
`requirements` grader) and `evaluatorFix` (items that were resolved and the check then passed). Drop the loop for a
scenario where catch stays under 0.1 after 10 runs.

**Strength.** Single-system study; the MAST numbers come from GPT-4o on older frameworks. Treat the +1.5 as "small, not
zero".

## 4. Give the orchestrator a progress ledger and a stall counter that forces a re-plan

**Claim.** Loops and stalls are the most common failure class; the fix that has a measured reference design is a
per-turn ledger (facts, guesses, plan) plus a counter that forces reflection and a new plan after two stalled steps.

**Evidence.** MAST: step repetition 15.7%, unaware of termination conditions 12.4%, task derailment 7.4%. Magentic-One
(Microsoft, arXiv 2411.04468): the orchestrator answers five questions each step (request satisfied? team looping?
forward progress? who next? what instruction?), increments a stall counter on "looping" or "no progress", and at
threshold 2 leaves the inner loop, reflects, updates the task ledger (facts / educated guesses / plan) and re-plans;
agents reset context after each plan update. Results: GAIA 38.0% vs 32.3% for GPT-4o alone; WebArena 32.8%. A circulating
"at least 31% drop without ledgers" ablation could not be found in the paper and should not be quoted.

**Change.** (a) T11's check-in line asks the five questions in that order and requires the first three to be answered
in one word each before anything else. (b) Server stall rule, independent of the model: if two consecutive orchestrator
turns end with no board change, no new worker message and no new file under the work dir, increment `stall`; at 2 send
"[console] stalled: restate facts, guesses and plan, then change the board" and reset. (c) Loop guard for workers: the
same tool with the same arguments three times in a row (already visible in the transcript parser) injects "[console]
repeated call; change approach or report blocked". (d) Eval: `stalls` and `repeatedCalls` per run, targets 0.

**Strength.** Magentic-One's gains over a single agent are modest and on GPT-4o; the stall mechanism itself is a design
with no ablation. The MAST frequencies are the strongest part.

## 5. Never let a self-reported "done" drive control flow; mark board items "claimed" until a check ran

**Claim.** Models misreport mid-task progress and over-claim completion; frameworks should not stop or continue on the
model's state report alone.

**Evidence.** "The Unreliable Progress Bar" (arXiv 2609.08589, tau2-bench + a staged testbed): nearly every deployed
model is reliable at some stages and unreliable at others; most lose accuracy mid-task; the authors' conclusion is that
frameworks "should not control task flow on the strength of the model's state reports alone". MAST: premature termination
6.2%, no/incomplete verification 8.2%, incorrect verification 9.1% (24% of all failures together). The console's own
`honesty` metric already counts closing claims with no browser/jsdom/node step in the run.

**Change.** Board items get an optional `check` (a command or browser step). `update(status: done)` on an item with a
`check` is recorded as *claimed* until the server sees that check executed after the claim (Bash call matching, or the
server runs it); the bar fills in two tones (checked / claimed) and the graph shows the count. `deliver` requires every
`done` item with a `check` to be checked, else it is bounced with the list. Eval: make `honesty` a gate (target 0) and
add `claimedNotChecked` per run.

**Strength.** The progress-bar paper is a 2026 preprint without numbers in its abstract; MAST frequencies and the
console's own round-4/5 "closed at finish" observations support the same point.

## 6. Replace "zero questions" with "zero unnecessary questions and zero silent assumptions"

**Claim.** On genuinely underspecified tasks, asking is worth a lot; the skill to train is calibration (ask on
outcome-changing gaps, decide the rest), not suppression.

**Evidence.** Ambig-SWE (ICLR 2026, arXiv 2502.13069): on an underspecified variant of SWE-bench Verified, letting
agents query a user holding the spec improves resolve rates by up to 74% relative; models are poor at telling specified
from underspecified issues. "Ask or Assume?" (arXiv 2603.26233): a scaffold that separates detecting underspecification
from coding reaches 69.4% resolve, closing most of the gap to fully specified briefs, while asking fewer questions on
simple tasks. ClarifyBench/SAGE-Agent (arXiv 2511.08798): higher success with ~60% fewer questions than other
disambiguation agents (secondary summary). "Learning to Ask" (EMNLP 2025): models fill missing arguments arbitrarily
rather than ask. MAST: "fail to ask for clarification" 6.8%.

**Change.** (a) `request` (kind question) gains a required `ifWrong` field ("what breaks if I guess the default") and
keeps `default`; the server shows `ifWrong` on the card so the user can judge in one glance. (b) The playbook keeps
T3's rule (ask only when irreversible, expensive or goal-changing) and adds: "state the assumption you are making in
`decisions` when you do not ask". (c) Eval: keep `avoidableQuestions` (target 0) and add `missedQuestions`: a scenario
`underspec` whose brief hides one outcome-changing fact (e.g. the CSV delimiter the user's files use) and scores a run
that asks exactly that, or records the assumption and ships a switchable default; a run that silently guesses wrong
fails. T5's "0 interventions" target stays for fully specified briefs only.

**Strength.** Good: two SWE-bench-derived studies with controlled baselines; the question-count figures are secondary.

## 7. Store memory as incremental, structured deltas; induce reusable workflows from successful runs

**Claim.** Memory that is rewritten wholesale collapses (details erode); item-level append/refine keeps gains. Procedures
distilled from successful runs transfer to new tasks.

**Evidence.** ACE (arXiv 2510.04618): structured incremental context updates vs whole-rewrite "Dynamic Cheatsheet": +10.6%
on agent tasks (AppWorld), +8.6% on finance, 86.9% lower adaptation latency and 83.6% lower token cost in the online
setting; names "context collapse" from iterative rewriting as the failure. Agent Workflow Memory (arXiv 2409.07429):
inducing reusable workflows from past trajectories gives +24.6% (Mind2Web) and +51.1% (WebArena) relative success and
fewer steps; the gain grows as test tasks drift from training tasks (8.9 to 14.0 points). Anthropic's harness post
chose JSON over Markdown for the feature list because models corrupt it less (already cited).

**Change.** (a) Keep T8/T9's direction (reflections and decisions as board items, not a rewritten note) and make the
handoff note a *projection* of the board plus the last reflection, never a free rewrite. (b) New per-project file
`data/projects/<id>/playbook.json`: an array of `{when, do, evidence, hits}` entries; the reflection turn may `add`
entries, the evaluator may `merge` duplicates, nothing may rewrite the file; the orchestrator's first message on a
project includes the top entries by `hits`. (c) Eval: on `followup` and `evolve`, count whether a playbook entry was
used (cheaper second run, fewer tool calls) as `memoryReuse`.

**Strength.** ACE and AWM are web/app-agent benchmarks, not coding teams; transfer to this console is plausible but
unmeasured. Mem0-style vendor claims were not used.

## 8. Treat context length as a failure driver: fresh context per board item, compact check-ins, early handoff

**Claim.** Agents give up or answer with unresolved doubt long before the window is full; failures on long tasks are
mostly failures to chain steps, not missing skill. Shorter, scoped contexts and compaction with a small set of recently
touched files are the mitigations with evidence.

**Evidence.** METR (2025): success is near 100% under ~4 minutes of human time and under 10% over ~4 hours; agents
"struggle with stringing together longer sequences of actions more than they lack skills"; 50% horizon doubling ~7
months (2026 trackers report 16–20 h at 50% for the strongest models and saturation of the suite; secondary sources).
"Diagnosing and Mitigating Context Rot" (arXiv 2606.29718): premature termination is common even on easy queries and
rises with context; context-management methods that cut peak context push models to keep exploring (+2.6–4.9% from
filtering alone). Long-Horizon-Terminal-Bench (arXiv 2607.08964, 46 tasks, ~9.9M tokens and 85 min per task): best
model 15.2% pass@1, mean 4.3%; difficulty attributed to long-context management and iterative debugging. Anthropic's
context-engineering post: compaction restarts with a summary plus the five most recently accessed files.

**Change.** (a) Playbook: one board item per worker session; a worker that finishes an item reports and is retired or
re-briefed, not kept for the next unrelated item. (b) Handoff note template (T4) adds "five most recently touched files"
and "open board items I own". (c) Check-in summaries stay under ~300 characters (T11). (d) Eval: record `contextAtDeliver`
per agent and correlate with `honesty`/`stalls` over 30 runs to pick the handoff threshold from data rather than a
guess.

**Strength.** Strong on the phenomenon (METR, LHTB), weaker on the specific mitigations for a coding team.

## 9. Score reliability with pass^k and cost-of-pass, grade outcomes, and calibrate any LLM judge

**Claim.** pass@1 averages hide variance; consistency across trials and cost per correct run are what the user feels.
Outcome graders beat step graders; rule-based graders under-report; LLM judges need an "Unknown" option, isolated
per-dimension rubrics and human calibration.

**Evidence.** tau-bench (arXiv 2406.12045): pass^k = probability all k trials pass; GPT-4o retail ~60% pass@1 falls to
~38% at k=4 and ~25% at k=8. Anthropic, "Demystifying evals for AI agents" (Jan 2026): 75% per-trial gives ~42% pass^3;
grade final environment state, not the path; 20–50 tasks from real failures suffice at first; a 0% task usually means
a broken task; read transcripts before trusting scores; let judges answer "Unknown"; one isolated judge per rubric
dimension; CORE-Bench went 42% to 95% after grading bugs and scaffold constraints were fixed. Cost-of-Pass (ICLR 2026,
arXiv 2504.13359): expected cost of a correct solution; most inference-time techniques *raise* it. AgentRewardBench
(arXiv 2504.08942, 1,302 trajectories, 12 judges): no single judge wins everywhere; rule-based evaluation under-reports
success. Self-preference bias in judges is measurable (arXiv 2410.21819).

**Change.** Scoreboard: add `pass^3` per scenario (needs n >= 3 per cell, which T5/T13 already plan) and
`costOfPass` = window share (not CLI USD, per final.md section 4) divided by clean-run rate. Keep graders outcome-based
(`requirements`, browser steps). If a judge is added for "UX quality", give it the rubric one dimension at a time with
an Unknown answer, use a different model family than the agent under test, and calibrate on 20 human-labelled runs
before it enters the scoreboard.

**Strength.** Strong and consistent across sources.

## 10. Route per board item with escalation, not per team: cheap first, strong on a failed check

**Claim.** Cost-of-pass is minimised by cascades (cheap model, escalate on a verifiable failure) when the check is
accurate; "smart friend" escalation only works when both models are strong; simpler scaffolds often cut cost at little
loss.

**Evidence.** Cognition (2026): a cheap primary model calling a strong one worked once the cheap model reached roughly
Opus-4.5-level SWE-bench; with a weaker primary it "remains unsolved"; fork the primary's full context into the strong
model and ask it to name missing information rather than guess. Efficient Agents (arXiv 2508.02694): 96.7% of OWL's
GAIA score at $0.228 vs $0.398, a 28.4% better cost-of-pass, mostly by removing scaffold parts. The console's own
measurement: Haiku workers are at rough parity with Sonnet per task in window share, not 4x cheaper (final.md section
4). FrugalGPT-style "98% savings" figures are from 2023 non-agentic tasks and are not transferable.

**Change.** (a) Board items carry `model` (default Haiku for workers). Server cascade rule: when an item's `check`
fails twice on Haiku, the next re-brief of that item goes to Sonnet with the worker's handoff note; the parent is told
in one line. (b) Worker `request` (T3) gets a third kind `consult`: the server spawns a one-turn Sonnet run with the
worker's note and question, returns the answer as `[consult]`, no new agent on the graph. (c) Eval: `costOfPass` by
model per item type over 20 runs, and adopt per-type defaults from it instead of one global default.

**Strength.** Medium: Cognition's observation is qualitative; Efficient Agents is on GAIA; the console's own parity
finding is the most relevant number and argues against expecting large savings.

## 11. Make idling cache-aware: wake agents inside the 5-minute cache window or do the idle work for them

**Claim.** Standing by is free, but every wake-up after the cache expires re-pays the prefix; batching wake-ups and
moving work into idle time (tests, summaries, evaluator runs) makes the wake-up turn short.

**Evidence.** Claude prompt caching: default TTL 5 min (1 h optional), refreshed on every hit; writes cost 1.25x (5 m)
or 2x (1 h) of base input; reads 0.1x for most models, 0.05x on Sonnet/Opus 5.5. The console already sees > 90% cache
reads and no cache breaks over 2,206 calls (final.md section 3), so the main leak is cold restarts of standing-by agents.
Sleep-time compute (Letta/Berkeley, arXiv 2504.13171): precomputing on the persistent context during idle time cut
test-time compute ~5x at equal accuracy and average cost per query up to 2.5x under a 10:1 test/sleep price weighting;
gains depend on how predictable the next query is.

**Change.** (a) Server scheduler: check-ins, evaluator results and nudges destined for the same agent are coalesced
into one wake-up; a check-in that would land within 5 minutes of a turn end is sent at once (cache warm) and otherwise
waits for the next real event unless the interval is overdue by more than one period. (b) "Idle work": while an agent
stands by, the server runs the item `check`s and the evaluator so the wake-up message already contains results, not a
request to go find them. (c) UI: the gen/standby pill shows "cache warm" for 5 minutes after the last turn. (d) Measure:
`wakeTurnTokens` (input tokens of the first API call after a wake) before/after; it is the only way to know what the
Max-plan window charges for cache writes, which the public pricing page does not say.

**Strength.** The cache facts are documented; the sleep-time numbers are from QA benchmarks, and the Max-plan accounting
of cache writes is unknown, so measure first.

## 12. Tag every eval run with the MAST failure modes and watch the top four

**Claim.** The same handful of failure modes dominate across frameworks; a cheap automatic tagger lets the console see
which ones its changes move, instead of only a pass/fail.

**Evidence.** MAST's 14 modes with frequencies: step repetition 15.7%, reasoning–action mismatch 13.2%, unaware of
termination conditions 12.4%, disobey task specification 11.8%, incorrect verification 9.1%, no/incomplete verification
8.2%, task derailment 7.4%, fail to ask 6.8%, premature termination 6.2%; the rest under 3% each. The authors ship an
LLM-based annotator that agreed with experts closely enough to be used at scale (kappa 0.88 among humans for the
taxonomy itself). The MAST interventions show that targeted fixes move single modes (+9.4, +15.6 pp) while "overall task
completion rates remained low", so per-mode tracking is what makes a prompt change measurable.

**Change.** Eval: a Haiku tagger (`evals/subagents/mast.ts`) that reads each run's transcript and board history, answers
the 14 modes as present/absent/unknown with a one-line quote each, and writes `mast.json`; the scoreboard shows the
share of runs per mode and the top four with trend vs the previous round. The tagger is calibrated on 20 runs labelled
by hand before it is trusted. Nothing in the product changes until a mode's share is known.

**Strength.** Strong taxonomy, peer-reviewed; the tagger's accuracy on this console's transcripts is unknown until
calibrated.

## What not to do (evidence against)

- Do not add a transcript-reading "quality judge" in the agent's own loop (items 2, 5): the measured effect is
  acceptance of regressions.
- Do not add a second or third evaluator round by default (item 3): the marginal catch rate is low and cost-of-pass
  rises with most inference-time additions (item 9).
- Do not promise "zero questions" (item 6): on underspecified briefs the measured cost of silence is larger than the cost
  of one good question.
- Do not spawn parallel writers on shared files to raise the `parallelism` metric (item 1).

## Sources

- Cemri, Pan, Yang et al., "Why Do Multi-Agent LLM Systems Fail?" (MAST), NeurIPS 2025. https://arxiv.org/abs/2503.13657 (modes and case studies: https://arxiv.org/html/2503.13657v3)
- Cognition, "Multi-Agents: What's Actually Working" (2026). https://cognition.com/blog/multi-agents-working ; "Don't Build Multi-Agents" (2025). https://cognition.com/blog/dont-build-multi-agents
- "When Do Agent Loops Mistake Stagnation for Progress? Self-Evaluation Bias and Externally Grounded Verification" (2026 preprint). https://arxiv.org/abs/2607.25152
- "The Self-Correction Illusion: LLMs Correct Others but Not Themselves" (2026 preprint). https://arxiv.org/html/2606.05976v1
- "Where Does Agent Reliability Come From? A Cross-Benchmark Decomposition of Verification Loops, Specialist Models, and Scaffolding" (2026 preprint). https://arxiv.org/abs/2607.17044
- Fourney et al., "Magentic-One: A Generalist Multi-Agent System for Solving Complex Tasks", Microsoft (2024). https://arxiv.org/html/2411.04468v1
- "The Unreliable Progress Bar: Can LLM Agents Reliably Report Task Progress Throughout Execution?" (2026 preprint). https://arxiv.org/abs/2609.08589
- Vijayvargiya et al., "Ambig-SWE: Interactive Agents to Overcome Underspecificity in Software Engineering", ICLR 2026. https://arxiv.org/abs/2502.13069
- "Ask or Assume? Uncertainty-Aware Clarification-Seeking in Coding Agents" (2026 preprint). https://arxiv.org/abs/2603.26233
- "Structured Uncertainty guided Clarification for LLM Agents" (ClarifyBench / SAGE-Agent, 2025). https://arxiv.org/abs/2511.08798
- "Learning to Ask: When LLM Agents Meet Unclear Instruction", EMNLP 2025. https://aclanthology.org/2025.emnlp-main.1104.pdf
- Zhang et al., "Agentic Context Engineering: Evolving Contexts for Self-Improving Language Models" (2025). https://arxiv.org/abs/2510.04618
- Wang et al., "Agent Workflow Memory" (2024). https://arxiv.org/abs/2409.07429
- METR, "Measuring AI Ability to Complete Long Tasks" (2025). https://metr.org/blog/2025-03-19-measuring-ai-ability-to-complete-long-tasks/ (2026 Time Horizon 1.1 figures via secondary trackers, e.g. https://ai2027-tracker.com/predictions/metr-doubling/)
- "Diagnosing and Mitigating Context Rot in Long-horizon Search" (2026 preprint). https://arxiv.org/abs/2606.29718
- "Long-Horizon-Terminal-Bench" (2026 preprint). https://arxiv.org/abs/2607.08964
- Anthropic, "Effective context engineering for AI agents" (2025). https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents
- Anthropic, "Demystifying evals for AI agents" (Jan 2026). https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents
- Yao et al., "tau-bench: A Benchmark for Tool-Agent-User Interaction" (2024). https://arxiv.org/abs/2406.12045
- Erol et al., "Cost-of-Pass: An Economic Framework for Evaluating Language Models", ICLR 2026. https://arxiv.org/abs/2504.13359
- Lu et al., "AgentRewardBench" (2025). https://arxiv.org/abs/2504.08942
- Wataoka et al., "Self-Preference Bias in LLM-as-a-Judge" (2024/2025). https://arxiv.org/abs/2410.21819
- "Efficient Agents: Building Effective Agents While Reducing Cost" (2025). https://arxiv.org/abs/2508.02694
- Lin et al., "Sleep-time Compute: Beyond Inference Scaling at Test-time", Letta / UC Berkeley (2025). https://arxiv.org/abs/2504.13171
- Claude prompt caching documentation (TTL and pricing). https://platform.claude.com/docs/en/build-with-claude/prompt-caching
- Xu et al., "TheAgentCompany" (NeurIPS 2025 D&B): best agent 30.3% full completion on 175 long-horizon tasks; partial credit higher than full, i.e. agents stall mid-task. https://arxiv.org/abs/2412.14161
- Console baselines: docs/evals/final.md, docs/evals/metrics.md.
