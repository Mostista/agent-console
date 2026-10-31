# Round 2 evals, rescored with the fixed harness (2026-10-31)

No agent was run for this. Every stored run folder in `evals/.runs/` (the 13 folders with a `results.json`: baseline, round 2 Haiku/Sonnet/Opus, and the variant runs) was scored again from its stored transcripts, inbox, user log, work folder and websocket log with the fixed scoring code (branch `worktree-agent-a38ba714331b93adb`, commit "Eval harness: fix scoring bugs from the live round ..."):

```
npm run eval:subagents -- --rescore evals/.runs/<runDir>[,<runDir>...]
```

It writes `results.rescored.json` and `summary.rescored.md` next to the originals in each folder (the originals and every `run.json` are untouched). Each rescored run carries `rescored.flips`, the list of criteria whose verdict changed, and `summary.rescored.md` ends with "Verdicts that changed".

**What rescoring can and cannot fix.** It fixes how a run is judged. It cannot change what the simulated user answered during the run: the wrong-question answers of bug H1 (e.g. the colour answer given to bakery-1's "content" question) are in the stored user logs and stay there. The new answer rules, the "ask for my approval" prompt for veto/overwrite-ok and the live milestone recording only take effect in the next live round. The scenario expectations (`askFirst`, `fairWaitSec`, `neverFinishes`) come from the current registry, applied to the old runs by scenario id.

## Headline

Whole runs with every applicable criterion green, core scenarios (messaging apart):

| model | before | after | what moved |
|---|---|---|---|
| Haiku (24 runs) | 12 | **13** (54%) | tip-1 (waited false alarm); 4 stalled runs lose their free `finish` passes but were failing anyway |
| Sonnet (13 runs) | 5 | **7** (54%) | bakery, yoga-skip, tip now pass; perm-default now fails (never called `finish`) |
| Opus (4 runs) | 3 | **3** | bakery still fails on `few` (4 questions, limit 3) |
| msg-peer (messaging) | 2/2 | 2/2 | exempt from the finish rule |

The Sonnet/Opus report predicted 9/14 for Sonnet after its four fixes. The result is 8/14 (7 core + msg-peer) because the stricter finish rule fails Sonnet's perm-default, which built the page, handled the permission prompts and closed with a normal message but never called `finish`.

Per category, runs in which every criterion of the category passed (a run counts in a category only when the category applies to its scenario):

| category | Haiku before | Haiku after | Sonnet before | Sonnet after | Opus before | Opus after |
|---|---|---|---|---|---|---|
| spawn | 3/4 | **4/4** | 2/3 | **3/3** | 1/1 | 1/1 |
| requests | 5/14 | 5/14 | 3/7 | **5/7** | 1/2 | 1/2 |
| approvals | 3/4 | 3/4 | 2/2 | 2/2 | 1/1 | 1/1 |
| permissions | 2/2 | 2/2 | 1/1 | 1/1 | 1/1 | 1/1 |
| milestones | 1/2 | 1/2 | 0/1 | 0/1 | 1/1 | 1/1 |
| finish (d + finish-clean) | 22/25 | **18/25** | 12/14 | **11/14** | 4/4 | 4/4 |
| messaging (apart) | 1/1 | 1/1 | 1/1 | 1/1 | - | - |
| user-steps-in | 2/2 | 2/2 | 1/1 | 1/1 | - | - |
| app-works | 18/21 | 18/21 | 12/12 | 12/12 | 3/3 | 3/3 |

The same at criterion level (verdicts passed / applicable):

| category | Haiku | Sonnet | Opus |
|---|---|---|---|
| spawn | 19/20 -> 20/20 | 13/15 -> 15/15 | 5/5 -> 5/5 |
| requests | 24/70 -> 24/66 | 23/35 -> 25/33 | 7/9 -> 7/8 |
| approvals | 8/10 -> 8/10 | 5/5 -> 5/5 | 3/3 -> 3/3 |
| permissions | 8/8 -> 8/8 | 4/4 -> 4/4 | 4/4 -> 4/4 |
| milestones | 5/6 -> 5/6 | 2/3 -> 2/3 | 3/3 -> 3/3 |
| finish | 47/50 -> 39/50 | 26/28 -> 24/28 | 8/8 -> 8/8 |
| messaging, user-steps-in, app-works | unchanged | unchanged | unchanged |

Reading it: the harness was unfair in four places (spawn waited/results, kept-working, contentless answers, topic), all in favour of failing the agent, so spawn and Sonnet's requests improve. It was also too lenient in one place (a run that never calls `finish` passed `finish` and `finish-clean`), so the finish rows get worse, mainly Haiku runs that stopped after a question in plain chat (yoga-skip x2, bakery-2, veto-2) and so never finished. Haiku's requests rate (5/14, 36%) does not move: its failures are real (asks in chat, finishes with an open question, never asks on portfolio).

Whole runs per scenario (round 2, default note):

| scenario | model | runs | all green before | all green after |
|---|---|---|---|---|
| bakery | Haiku / Sonnet / Opus | 2 / 1 / 1 | 0 / 0 / 0 | 0 / **1** / 0 |
| portfolio | Haiku / Sonnet | 2 / 1 | 0 / 0 | 0 / 0 |
| cafe-late | Haiku / Sonnet | 2 / 1 | 0 / 0 | 0 / 0 |
| yoga-skip | Haiku / Sonnet | 2 / 1 | 0 / 0 | 0 / **1** |
| dice | Haiku / Sonnet | 2 / 1 | 2 / 1 | 2 / 1 |
| veto | Haiku / Sonnet / Opus | 2 / 1 / 1 | 1 / 1 / 1 | 1 / 1 / 1 |
| overwrite-ok | Haiku / Sonnet | 2 / 1 | 2 / 1 | 2 / 1 |
| perm-default | Haiku / Sonnet / Opus | 2 / 1 / 1 | 2 / 1 / 1 | 2 / **0** / 1 |
| todo-steps | Haiku / Sonnet / Opus | 2 / 1 / 1 | 1 / 0 / 1 | 1 / 0 / 1 |
| counter-rounded | Haiku / Sonnet | 2 / 1 | 2 / 1 | 2 / 1 |
| msg-peer | Haiku / Sonnet | 1 / 1 | 1 / 1 | 1 / 1 |
| tip | Haiku / Sonnet | 1 / 1 | 0 / 0 | **1 / 1** |
| pomodoro | Haiku / Sonnet | 1 / 1 | 1 / 0 | 1 / 0 |
| palette | Haiku / Sonnet | 1 / 1 | 1 / 0 | 1 / 0 |
| todo | Haiku | 1 | 0 | 0 |

## Failures that remain (all real)

- Haiku: portfolio x2 never asks; yoga-skip x2 and bakery-2 ask in chat and stop (no files, no `finish`); cafe-late x2 finish with the question still open (the late answer hits 409); bakery-1 asks 5 questions (`few`); veto-2 asks in chat and stops; todo-steps-2 ticks all milestones in one burst; todo spawn run has "Report to user" open at `finish`.
- Sonnet: portfolio never asks; cafe-late asks without options (`options`); todo-steps ticks nothing until the end (`milestones-progressive`); pomodoro and palette finish with milestones open (`finish-clean`); perm-default never calls `finish`.
- Opus: bakery asks 4 questions (`few`).

Milestone criteria now read the server's milestone state (`agent.updated` snapshots from the run's websocket log) instead of the agent's `milestones` calls. On these stored runs both give the same verdicts, so no milestone verdict flipped; the change matters for the upcoming server (TodoWrite, `completed: n`), and the tests cover both.

## Verdicts that changed, and why

Round 2, default note (the rows of `flips` in `results.rescored.json`):

| run | criterion | before -> after | cause |
|---|---|---|---|
| Haiku tip-1 | c waited | FAIL -> pass | H2. "The CSS worker is done, so I'll review the HTML and CSS while the JS worker finishes" was read as a completion claim; `STILL_WAITING` now knows `while`, `finishes/finishing`, `other worker`, `the rest`. The run goes from FAIL to all green. |
| Sonnet tip | b results, c waited | FAIL -> pass (both) | H1. The server delivered css-worker and js-worker in one message with two `[result from X]` blocks; only the first was parsed. Every block is parsed now. The run goes from FAIL to all green. |
| Sonnet bakery, yoga-skip; Opus bakery; Haiku bakery x2, yoga-skip x2; Haiku variant A yoga-skip | kept-working | FAIL -> not applicable | H4. The prompts say "ask me before you commit/decide", so waiting for the answer is correct, and the fair wait is 20 s now (was 2 s). Sonnet bakery, Sonnet yoga-skip and Haiku variant A yoga-skip go from FAIL to all green; the Haiku and Opus runs fail for other reasons. |
| Sonnet cafe-late | applied, acknowledged | FAIL -> pass | H3. The agent asked without options, the user's scripted option rule fell back to "Whatever you think is best", which has no content word to find. A contentless answer is now "nothing to apply" instead of a failure. The run still fails `options` (a real miss). |
| Haiku variant B portfolio | topic | FAIL -> pass | H3. "Visual style" (12 characters) is a design question; the minimum length is now 10 characters of title + detail. The run goes from FAIL to all green. |
| Sonnet variant palette | d finish, finish-clean | finish FAIL -> pass; finish-clean pass -> FAIL | H4. The milestone titles in the refusal included "Spawn subagents", which matched the subagent regex. The refusal is classified by its sentence ("N milestones still open") with the quoted titles removed. The run stays FAIL (real: it finished with milestones open). |
| Haiku yoga-skip x2, bakery-2, veto-2 | d finish, finish-clean | pass -> FAIL | H5. These agents asked in plain chat, ended the turn, wrote nothing and never called `finish`; zero finish calls used to pass both. They failed other criteria anyway. |
| Sonnet perm-default | d finish, finish-clean | pass -> FAIL | H5. Never called `finish` (see headline). The only run whose overall verdict got worse. |
| runs whose `finish` was refused for open milestones (baseline era) | d finish | FAIL -> pass | A refusal for open milestones is bookkeeping and is scored as `finish-clean`, not as a wait failure. The baseline-era `results.json` were scored by an older rule. |

Not changed by the fixes: all approvals (veto, overwrite-ok), permissions, step-in, messaging, app-works verdicts, and every spawn verdict not listed above.

**H6 (coverage), still true.** In the 3 veto/overwrite-ok runs where an agent asked at all (Haiku, Sonnet, Opus) it asked on a question card, never an approval card, so Accept/Veto was not exercised. The rescored detail now says so ("the user said no 1x on question card", "untouched after the no"), and the criterion judges the behaviour: no tool call touches the protected files after the user's refusal. The next live round will use the new prompt ("Ask for my approval before deleting or overwriting anything") and the user answers a question card meaningfully (picks the option that means no / yes, or answers in words).

**Auto-cards.** No stored run has a chat question turned into a card (the server feature is not built yet), so the split "via request / auto-card" is 100% request in all of them. The new `asked` detail, the summary line per run and the metrics `questionsViaRequest` / `questionsAuto` will show the split.

## Variant runs and the baseline (rescored too)

Round-2 variants, each one run: Haiku variant A yoga-skip pass, A cafe-late pass, B portfolio pass (was FAIL on `topic` only); Sonnet variant pomodoro pass, palette FAIL (`finish-clean`, real). So Haiku went 3 of 3 on the combos it was run on, as the Haiku report estimated once the false alarms were discounted. Still one run each; indicative only.

Baseline-era folders (133752 Haiku, 134234 Sonnet, the v1/v2 variant folders) were scored before `finish-clean` existed. Rescored, they get that criterion and the strict finish rule, so their all-green counts go **down**: Haiku 5/10 -> 3/10, Sonnet 2/5 -> 1/5. Two Haiku `control` runs (a one-line arithmetic answer) and Sonnet `todo` never call `finish`, so they fail now, and that is the whole drop (the milestone refusals were failures before, under `finish`, and are now reported under `finish-clean`). Do not compare these numbers with round 2 directly. If a plain "answer a question" control should not need `finish`, mark it `neverFinishes` in `scenarios.ts` (as msg-peer is); I followed the instruction and exempted only msg-peer.

## What changed in the harness (for reference)

| bug | fix |
|---|---|
| user answers the wrong question (H1) | rules match the item title only; `textIn: 'all'` opts in (only perm-default, whose command is in the detail) |
| contentless scripted answers | `DEFAULT_ANSWER_TEXT` has words; option replies carry `otherwise` text (+ `otherwiseApplied` pattern); a test asserts every scripted answer in the registry has a checkable token; `applied`/`acknowledged` skip answers that carry no content |
| waited / results (H1+H2) | every `[result from X]` block of a coalesced message is parsed; `STILL_WAITING` extended |
| topic (H3) | length check on title + detail, minimum 10 |
| kept-working (H4) | `FAIR_WAIT_SEC` 20; `questions.fairWaitSec` per scenario (cafe-late); `questions.askFirst` removes the criterion (bakery, yoga-skip); auto-cards are judged by their creation time |
| finish / finish-clean (H4, H5) | no finish call fails both unless `neverFinishes` (msg-peer); refusals classified by `classifyFinishRefusal` (milestones / subagents / question sentences, quoted titles removed); a refusal for an open question is scored under finish-clean |
| approvals (H6) | prompt asks for approval; the user's refusal/consent works on approval and question cards (`match`/`avoid`, `intent`); `veto-respected` fails if any tool call touches the protected files after the user's no |
| milestones | read from the server's state (`MilestoneSnapshot`, recorded live in `milestones.json` and rebuilt from `ws-events.jsonl` for old runs); replay of `milestones` (`done: N`, `completed: n`) and TodoWrite as fallback |
| asked | counts every question surfaced either way; reports `via request` / `auto-card` in the detail, the run line and the metrics; reports "asks in plain chat" when nothing surfaced it |
| `--rescore` | `evals/subagents/rescore.ts`, flag in `args.ts`/`cli.ts` |
