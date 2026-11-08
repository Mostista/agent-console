# Cycle 3 measurement (2026-11-09)

Running notes for docs/cycle3-plan.md; the analyst's tables follow in later sections. Defaults as in cycle 2 plus the cycle-2 flips
(boardAuto, textFirstChecks, briefSchema, gate=report, ownership=block, stallRule, claimGuard); Opus 5.5 orchestrator and Sonnet 5.5
workers unless the arm says otherwise.

## Block A: can the new scenarios fail at baseline?

First round (folders `20261109-003641` fixit Opus, `20261109-003709` kanban Opus, `20261109-003752` fixit Sonnet n=5, `20261109-003643`
the old `bugfix`):

| scenario | orch | ALL | app / tests | what failed | verdict |
|---|---|---|---|---|---|
| fixit | Opus | 0/3 | 3/3, all 4 defects fixed | criterion `spawned`: every run had 2 refused spawn calls (`kind: review` and `kind: tests` while both settings are off) | harness artefact, see below; quality at ceiling |
| fixit | Sonnet | 0/5 | 5/5 | the same refusals (1-2 per run) | same |
| kanban | Opus | 0/3 | 0/3 | step "search survives a reload" in 3/3, "empty-state text" in 1/3: neither was in the prompt | unfair check: the prompt now states both (requirements 4 and 7) |
| bugfix (old 12-file lib) | Opus | 3/3 | 3/3, 20 s, $0.066 | nothing | too easy: Opus alone reads two files and fixes it |

Two things changed before the second round:

1. **Disabled kinds are no longer listed.** The spawn schema advertised `kind: build | review | tests` whatever the settings, and the
   fixit prompt ("review this app with a team") made both orchestrators reach for `review` first, then `tests`, and lose a turn to each
   refusal ("error: review workers are off ..."). The console now writes `CONSOLE_KINDS` (the kinds that are on) into the orchestrator's
   mcp.json; console-mcp lists `kind` only for those (no field at all by default), and the kinds are part of the launch signature so a
   settings change relaunches the orchestrator. Worker servers never get the field. Cost: zero tokens by default (the field is gone),
   about 20 fewer tokens than before with one kind on.
2. **Hard bugfix (H2).** `bugfix` is now a 20-file CommonJS library with 59 tests in 8 files and three planted defects (a stale scope
   cache, a plugin missing from the defaults, an off-by-one in `splitEvery` that drops the last character of 17- and 33-character
   input); 11 tests fail at the seed, 9 of them owned by one defect each, 2 need two fixes. The direct unit tests of each buggy
   function pass, so a fix needs reading across 3-5 files. The old library is `bugfix-easy`. `defectsFixed` reports as a share of the
   seeded defects (4 in fixit, 3 in bugfix).

Second round: `fixit-baseline2` (`20261109-005027`), `kanban-baseline2` (`20261109-005029`), `bugfix-hard-baseline` (`20261109-005031`);
results below when they land.
