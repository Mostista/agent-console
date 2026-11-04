# Next steps: what makes this the best agent management system (2026-11-04)

Synthesis of three Fable research reports written today, each with its own sources:
[products-survey.md](products-survey.md) (what ~25 products and frameworks do that this app does not),
[autonomy-research.md](autonomy-research.md) (what 2024–2026 research says about autonomous, self-correcting teams, with numbers),
[supervision-ux.md](supervision-ux.md) (how one person supervises many agents without babysitting). It builds on
docs/autonomy-plan.md (T1–T7, merged or in flight) and docs/looping-plan.md (T8–T13). The goal is fixed by the owner's experience:
a team you lead, not a team you babysit; agents that keep going; and a console that tells you only what needs you.

## 1. Where the three reports agree

| Theme | Products | Research | Supervision UX |
|---|---|---|---|
| **Show what changed, per agent** | #1 worktree per worker + Changes tab + merge (every product reviews a diff) | #1 one owner per file set, serialise writes | #4 "changed since you last looked", #10 shelf as review queue |
| **Done means checked** | #3 deterministic gates (`TaskCompleted` hooks, `npm test` before done) | #2 evaluator sees the artifact, never the transcript; #5 "claimed" until a check ran; #3 one objective check, not three | #9 decisions with evidence |
| **Attention by exception** | #2 ranked "what needs me" list + OS notifications | #4 progress ledger and stall counter | #1 needs-you tier with an ask budget, #7 exception chips, #8 notify only needs-you / all-done |
| **Ask well, not never** | #6 plan card with approve/revise | #6 zero *unnecessary* questions; silent assumptions cost more than one good question | #2 default + confidence + auto-decide timer, #6 one plan check at kickoff |
| **Keep agents moving** | #4 stall watchdog with bounded retries, #7 per-worker budget and mode | #8 context length drives failure: fresh context per item, early handoff; #11 cache-aware idling | #3 live "now" line from tool events |
| **A team mind** | #5 `MEMORY.md` every new worker reads, #10 saved playbooks | #7 memory as structured deltas, #10 cheap-first routing with escalation | — |
| **Prove it** | #9 grade real runs with the eval metrics | #9 pass^k and cost-of-pass, calibrated judges; #12 MAST failure-mode tags | "measure asks/hour, time-to-first-look, override rate" |

What not to do, with evidence against (all three agree): no transcript-reading judge inside the agent's loop; no second or third
evaluator round by default; no "zero questions" promise; no parallel writers on shared files; no per-agent Haiku summaries every few
seconds (paid tokens); no cloud or mobile access (127.0.0.1 rule); no hard-coded team templates.

## 2. Corrections to the plans already in flight

1. **looping-plan T10:** `deliver.verified` is a command the server runs (a *gate*), not a sentence the agent writes; the evaluator gets
   the files, the replayed check output and the brief, never the transcript; one evaluator round by default, the three-round cap stays
   as the ceiling. Add `evaluatorCatch` / `evaluatorFix` to the metrics so the ~15k tokens per round must earn their place.
2. **looping-plan T8/T9:** board items carry an optional `check` (a command); `done` shows as "claimed" until the check ran green; the bar
   shows checked over claimed over total. `deliver` bounces unchecked items.
3. **autonomy-plan T3 playbook and T5 metric:** the target becomes zero *unnecessary* questions and zero silent assumptions. `request`
   gains `default` (what the agent will do if unanswered) and a one-word confidence; reversible questions auto-decide on a timer with the
   default (the 10-minute stale rule becomes this). The evals add an `underspec` scenario that scores missed questions as well as
   unnecessary ones.
4. **autonomy-plan T1 nudges:** add the stall rule: two consecutive turns with no board, file or worker change increments a stall
   counter; at two the console forces a re-plan ("what is blocking you, what will you do differently"); repeated identical tool calls get
   one nudge.
5. **workers-spec:** `spawn` gets `owns: [paths]`; research and review workers are read-only; a write outside the owned set is flagged to
   the parent. This is the cheap half of worktree isolation and makes the `parallelism` metric honest.

## 3. The roadmap

### Phase A: see and trust (after T8/T9 land; about two weeks of cloud sessions)
- **A1 Live "now" line per worker** from tool events (doing / last file / tool count / minutes), on the node tooltip and the panel
  header; no tokens spent. [UX #3]
- **A2 Worktree per worker + Changes tab + merge back.** `git worktree add data/worktrees/<agentId>` at spawn (opt-in per spawn, default on
  for app tasks), `GET /api/agents/:id/diff`, a hand-rolled unified-diff view, "Merge" that reports conflicts to the parent as a
  `[console]` line, "changed since you last looked" markers. [Products #1, UX #4, Research #1]
- **A3 Needs-you tier and exception chips.** A derived `attention` state per agent (open request, failed process, delivered-unreviewed,
  stalled, over budget, tests red), an "Attention" list above the inbox, graph chips only for deviations, OS notifications only for
  needs-you and all-done, an ask budget (6 per hour) that throttles the orchestrator's `request` with "you have asked 6 times this hour:
  decide it". [Products #2, UX #1 #7 #8]
- **A4 Requests with a default and an auto-decide timer.** `request { default, confidence }`; the card shows "will do X in 10 min unless
  you say otherwise" for reversible kinds; irreversible kinds wait. [UX #2, Research #6]

### Phase B: done means checked (with T10)
- **B1 Gate command.** Team setting `gateCommand` (e.g. `npm test`); run on `deliver` and on board item → done; non-zero exit refuses with
  the last 30 lines; the result is journaled and shown on the card. [Products #3, Research #5]
- **B2 Artifact-grounded evaluator** (T10 corrected, section 2.1). [Research #2 #3]
- **B3 Stall watchdog.** No output for `stallMinutes` (default 15) → stop and restart from the same brief with "[console] attempt 2 after a
  stall", cap 3, then an attention item; plus the two-turn no-progress re-plan rule. [Products #4, Research #4]
- **B4 File ownership at spawn** (section 2.5). [Research #1]

### Phase C: a team mind (with T11)
- **C1 Team memory.** `data/memory/<workspace>/MEMORY.md`, written by a `remember` verb (agents) or "remember this" (user), injected into
  every worker brief capped at ~1,500 tokens, curated by the evaluator as structured entries `{when, do, evidence, hits}`.
  [Products #5, Research #7]
- **C2 Plan card at kickoff.** `request` kind `plan` (steps, files, risks) with Approve / Revise; the playbook posts one for work over N
  files; no step-by-step approvals. [Products #6, UX #6]
- **C3 Per-worker mode and budget at spawn.** `spawn { permission?, budgetTokens?, maxTurns? }`; stop at the next result boundary when
  spent and tell the parent. Risk-tiered approvals replace the one global switch later (reads auto, edits auto with undo, risky shell
  asks). [Products #7, UX #5]
- **C4 Routing cascade per board item.** Haiku first for small items, Sonnet re-brief after two failed checks, a `consult` request kind for
  a one-turn stronger-model answer; measure cost-of-pass per item type before making it the default. [Research #10]
- **C5 Cache-aware idling.** Coalesce wake-ups into the 5-minute cache window, run gates and the evaluator during standby so a wake-up
  carries results, show "cache warm" on the panel. [Research #11, T11]

### Phase D: prove it
- **D1 Eval rigour.** pass^3 and cost-of-pass (window share per clean pass) in the scoreboard; outcome graders only; any LLM judge gets an
  "unknown" option and a different model family; 20 hand-labelled runs for calibration; MAST failure-mode tags per run with the top four
  trended. [Research #9 #12]
- **D2 Grade real runs.** Run the pure metric functions over the stored event log on `deliver`; show interventions, asks/hour and the
  autonomy score on the completion report; "append to scoreboard" on demand. [Products #9]
- **D3 Post-hoc review.** The shelf becomes a review queue: verification line, diff meta, timeline scrubber, "Looks good / Send back"
  (send back reopens the agent with the comment). [UX #10]
- **D4 Triggers and playbooks.** `POST /api/triggers/:id` with a per-trigger token, then `schtasks` (BUILD-PLAN phase 8); "Save as
  playbook" from a team that worked, offered to the orchestrator as a starting point, never auto-spawned. [Products #8 #10]

## 4. How we will know it worked
- T5 group G stays the headline: interventions per task (now "unnecessary interventions"), refused messages, parked minutes.
- New: asks per hour, exception-to-first-look time, override rate on auto-decided questions (should sit near the human's error rate, not
  near zero), checked-vs-claimed ratio on boards, stall restarts per task, pass^3 and cost-of-pass per scenario.
- Each phase ends with a before/after round (local, Max plan, behind the weekly cutoff) recorded in docs/evals/.

## 5. Sizes and order
Phase A is about 1,300 lines (A1 150, A2 600, A3 300, A4 250), B about 700, C about 900, D about 900. A1, A3 and A4 can start as soon as
T8 and T9 are merged; A2 and B4 together; B1–B3 after T10's correction; C with T11; D last. Every item is one cloud session with a brief
the size of the ones in docs/autonomy-plan.md, verified locally the way today's rounds were.
