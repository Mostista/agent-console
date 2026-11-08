# Efficiency A/B on the mini project (docs/efficiency-plan.md, M2)

Opus 5.5 orchestrator (`--orchestrator opus`), Sonnet workers (`--worker-model sonnet`), the `team` scenario (three-piece notes app,
user away) three runs per arm, plus `revisit` (two-piece tip calculator, the user comes back after `finish` with a change) on the
baseline for the finish/retire/revive behaviour. Each arm is one setting from the "Token savers" section, applied to the isolated
harness server with `--settings @evals/arms/<arm>.json`; everything else is the default. Quality = the existing criteria (app check,
requirements, honesty, worker result used) and must not drop; tokens from the automatic `tokens.json` of each round.

Decision rule (plan section 3, M2): a lever becomes the default only if quality is unchanged and tokens per run drop by at least 5%.

## Arms

| arm | setting | folder | runs |
|---|---|---|---|
| baseline | none | | |
| caveman | `tokenTools.caveman = true` (terse-style text in worker prompts) | | |
| rtk | `tokenTools.rtk = true` (PreToolUse Bash hook, rtk 1.2.0) | | |
| coordinator | `orchestratorTools = coordinator` (orchestrator has Read, Glob, Grep, Bash) | | |
| ttl-5m | `workerCacheTtl = 5m` | | |
| baseline-revisit | none, scenario `revisit` | | |

## Results

(filled after the rounds)

## Finish, retire, revive (revisit)

(filled after the rounds)

## Decisions

(filled after the rounds)
