# Cycle 5 plan: where a team pays (2026-11-10)

Inputs: docs/cycle4-plan.md (what was built), docs/evals/cycle4.md (what was measured, its Decisions table and its "Next"
section). The mode is unchanged: several approaches per goal, each behind a setting, measured on mini projects, winners become
defaults, losers are recorded with their numbers.

## 1. What cycle 4 settled and what it left open

Settled: on work that fits one context and takes under two minutes, a single agent passes every check at 20 to 45% of the cost of
an orchestrator with two workers, and faster; the console adds no cost of its own; the orchestrator already works alone unless the
request asks for a team; `scalingRules`, `workerCap`, `redFirstCheck`, `doneEvidence` and `repoDigest` stay off; `finishNudge` is new
and on. No scenario fails at baseline, five harder ones included.

Open, in order of value:

1. **The crossover.** Nothing measured says when a team is the right structure. Either there is a task size above which it wins on
   wall time, cost or quality, or the product's main structure is overhead at every size we can test.
2. **A team that costs less.** Two workers cost about $0.05 each plus the orchestrator's waiting, reading and re-checking. If teams
   are kept for large work, the per-worker overhead is the lever: what the worker is told, what it reports, what the orchestrator
   re-reads.
3. **Dead and noisy defaults** (counted with evals/tools/activations.py, docs/evals/cycle4.md): the report gate ran 0 times in
   130 runs under the cycle-3 defaults (105 times in 229 runs before them), because the orchestrator writes no `check`; the claim
   guard fired 34 times in 130 runs, and the one read so far was a progress sentence, each nudge costing a turn.
4. **Noise.** Worker tokens on one scenario spread from 94k to 410k at baseline; a 20% effect seen at n=3 vanished at n=5. Every
   cost verdict from here on needs a side-by-side baseline and n>=5.

## 2. Scenario family with a size knob (builder M1)

`multi-N` for N = 2, 4, 8: "build these N small apps, each in its own folder", made from the existing greenfield app scenarios and
their existing browser checks (no new check logic): each part is `{ folder, scenario id }`, the prompt lists the parts' specs, and
the outcome check runs each part's `interact` on its folder with the step names prefixed by the folder. Two prompt variants per size:
`multi-N` leaves the structure open, `multi-N-team` says "split the apps between workers". Needs one harness change: `checkOutcome`
in evals/subagents/run.ts runs the parts when a scenario has them (a `workCheck` has no browser). Parts in order: todo, tip,
pomodoro, palette, kanban, chain, buried, team-shared (confirm each has a prompt that works in a subfolder before fixing the list).

If N = 8 still fits one agent comfortably, add N = 16 by repeating the eight specs with different names and data.

## 3. Arms (Sonnet 5.5 orchestrator and workers at the defaults; n = 5; a baseline next to every arm)

| Block | Arms | Scenarios | Decides |
|---|---|---|---|
| A crossover | solo (`--orchestrator-tools solo`), open (`multi-N`), team (`multi-N-team`) | N = 2, 4, 8 (16 if needed) | cost, wall time and steps passed against N for each structure; whether and where the lines cross |
| B cheaper team | at the smallest N where team is within 1.5x of solo: worker model Haiku; `workerMaxTurns` lower; the orchestrator told not to re-check a reported piece | that N | the per-worker overhead that can be removed without losing steps |
| C dead defaults | each cycle-2 default switched off alone: `gate`, `briefSchema`, `ownership`, `boardAuto`, `stallRule`, `claimGuard` | team-shared, fixit, `multi-4-team` | which defaults still fire (count activations in the transcripts first, at no cost) and which can go |
| D quality at size | reviewer, evaluator | the largest N where solo or team loses a step | only if block A finds a failing baseline |

Kill criteria: an arm that loses a step in any run is out; a cost effect under 10% at n = 5 with overlapping ranges is "no effect".

## 4. Builders (Sonnet 5.5; exact files and edits in each brief; nothing committed by builders)

- **M1** the `multi-N` family (section 2): `evals/subagents/multi.ts`, its test on fixtures put together from the existing good
  fixtures, the `parts` branch in `checkOutcome`, registration.
- **A1** done on 2026-11-10: `evals/tools/activations.py` (counts in docs/evals/cycle4.md). Follow-ups for builders, each behind a
  setting: a playbook line that makes the orchestrator put a `check` in every build brief (`briefCheck`), against a gate that falls
  back to a default command; a stricter claim detector that ignores a sentence naming a worker that is still working as the subject
  of "is now" / "is still" (read 10 of the 34 nudged sentences first and fix what they show).
- **U1** only after block A: if the crossover is above everyday task sizes, log the "what a team costs" hint as a design question
  in docs/DESIGN-QUESTIONS.md with the numbers; build nothing in the UI before the mockup covers it.

## 5. Not this cycle

- Trickier small scenarios: five were built and none failed; size is the remaining lever.
- `failureLabels` (cycle-4 L1): only if block A leaves everything at the ceiling again.
- Pruners, condensers, context editing: contexts still peak far below where they act.
