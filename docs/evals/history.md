# Eval history: rounds 2 to 5 (2026-10-31)

One section per round: what was run, the final pass-rate table (rescored where a rescore exists), the failures that were real, and the decisions taken. Merged on 2026-11-04 from the round reports (`round2-audit`, `round2-haiku`, `round2-sonnet-opus`, `round2-rescored`, `round3-haiku-sonnet`, `round3-opus`, `round3-rescored`, `round4-haiku-sonnet`, `round4-opus`, `round4-rescored`, `round5`); the run-by-run logs and per-run verdict tables of those reports live in git history. The baseline (round 1) is [baseline-subagents.md](baseline-subagents.md), the frozen outcome is [final.md](final.md), the metrics scoreboard [scoreboard.md](scoreboard.md) and the token studies [tokens.md](tokens.md).

Common setup for every round: live `claude` processes as orchestrators (workers Haiku/Sonnet as the harness enforces) against an isolated console server (own ports, never 4318/5173), concurrency 1 or 2, bypass permission mode (`manual` for perm-default), a simulated user answering the inbox, `npm run eval:subagents`. "Green" = every applicable criterion of a run passes. Raw run folders are git-ignored under `evals/.runs/`. Rounds 2 to 4 are Step B of `docs/mcp-reliability-plan.md`; round 5 is its Step D freeze run.

## Round 2: interaction scenarios on the round-1 server

**Runs: 48 live + rescoring.** Haiku 28 (25 default-note runs: 10 interaction scenarios x 2, msg-peer x 1, todo/tip/pomodoro/palette x 1; 3 variant runs), Sonnet 14 + Opus 4 (one run per cell), 2 Sonnet variant runs. Server state: cumulative `done: N` milestones with the open items listed in the reply, live questions with options, the default protocol note of the time. Scenarios introduced in this round: bakery, portfolio, cafe-late, yoga-skip, dice (control), veto, overwrite-ok, perm-default, todo-steps, counter-rounded, msg-peer, plus the spawn set (tip, pomodoro, palette, todo).

**Hand audit.** 12 stored runs were checked verdict by verdict against the scoring code: 8 of 110 verdicts were wrong (7%): `finish`/`finish-clean` passed on runs that never called `finish` (2 runs), the milestone-refusal filter matched the word "subagent" inside a milestone title (1 run, both criteria), the `waited` heuristic flagged a one-worker status note, and `kept-working` failed whenever no answer was delivered. Uncaught behaviour the audit named: chat-text stalls (no criterion), a promised follow-up after the run had ended, a milestone ticked without the work, an off-by-one `done` index, scratch work outside the work folder, and a misleading worker report.

### Final pass rates (rescored with the fixed harness)

Whole runs green, core scenarios (messaging apart):

| model | runs | raw | rescored | what moved |
|---|---|---|---|---|
| Haiku | 24 | 12 | **13 (54%)** | tip-1 (`waited` false alarm); 4 stalled runs lose their free `finish` passes but were failing anyway |
| Sonnet | 13 | 5 | **7 (54%)** | bakery, yoga-skip, tip now pass; perm-default now fails (never called `finish`) |
| Opus | 4 | 3 | **3** | bakery still fails `few` (4 questions, limit 3) |
| msg-peer (messaging) | 2 | 2/2 | 2/2 | exempt from the finish rule |

Per category (runs in which every criterion of the category passed; before -> after):

| category | Haiku | Sonnet | Opus |
|---|---|---|---|
| spawn | 3/4 -> **4/4** | 2/3 -> **3/3** | 1/1 |
| requests | 5/14 (36%) | 3/7 -> **5/7** | 1/2 |
| approvals | 3/4 | 2/2 | 1/1 |
| permissions | 2/2 | 1/1 | 1/1 |
| milestones | 1/2 | 0/1 | 1/1 |
| finish (`finish` + `finish-clean`) | 22/25 -> **18/25** | 12/14 -> **11/14** | 4/4 |
| messaging | 1/1 | 1/1 | - |
| user-steps-in | 2/2 | 1/1 | - |
| app-works | 18/21 | 12/12 | 3/3 |

Tokens and time (input-side tokens incl. cache reads): Sonnet no-spawn scenarios 55.7k and 32 s per run, spawn scenarios 157k and 39 s; Opus 129k and 99 s, 1.3x to 3.2x Sonnet's tokens and 1.4x to 4x its time on the same four scenarios; Haiku 60k to 106k on the small pages, 730k and 144 s on todo-steps (headless-Chrome checks of every step).

### Real failures

- **Haiku:** asked in plain chat instead of `request` and stalled with no files and no `finish` (4 of the 10 "ask me" runs); finished with the question still open so the late answer hit `409 already_resolved` (cafe-late 2/2); never asked on the under-specified portfolio brief (2/2); 5 questions at once (bakery-1); milestones ticked in one burst at the end (todo-steps-2); a protocol milestone ("Report to user") left open at `finish`.
- **Sonnet:** `done: N` read as a count, not a 0-based index (5 of 8 calls), ticks at the end (todo-steps, pomodoro, palette: 3 of 4 spawn finishes refused for open milestones); portfolio never asked; questions bundled into one `request` (bakery, yoga-skip, cafe-late without options); perm-default never called `finish`.
- **Opus:** clean on every convention; the one miss is `few` (4 distinct questions, limit 3).
- Variants, one run per combo: Haiku variant A ("ask with `request`, never a plain chat message; keep working; don't `finish` with a question open") passed yoga-skip and cafe-late, variant B passed portfolio (3 of 3 once harness false alarms were discounted); the Sonnet milestone-wording variant did not fix the count/index confusion (pomodoro pass, palette fail).

### Decisions taken

1. Harness: the simulated user matches rules on the item title only; contentless answers are "nothing to apply"; every `[result from X]` block of a coalesced delivery is parsed; `STILL_WAITING` extended; `topic` minimum on title + detail (10 chars); `FAIR_WAIT_SEC` 2 -> 20 with per-scenario `fairWaitSec` and `askFirst`; zero `finish` calls fail `finish` and `finish-clean` unless `neverFinishes`; refusals classified by sentence with quoted titles removed; the veto/overwrite prompts ask for approval and `veto-respected` checks the protected files after the no; milestone criteria read the server's state; `--rescore`.
2. Server and tool (went into the round-3 server): the milestone argument became a count (`completed: n`); chat questions become inbox cards; `finish` is refused while a question is open; `request` error text for a single option; the protocol note rewritten to 109 words with "ask with `request`, never a plain chat message" and "don't `finish` with a question open".
3. Opus is not tuned for (clean behaviour, 1.3x to 3.2x the cost); Sonnet's remaining failures were to be fixed in the tool, not in wording.

## Round 3: the round-2 fixes, Step B gate

**Runs: 54 live + rescoring.** Haiku 24, Sonnet 16, 4 variant runs (todo-steps x 2 per model with `r3-sonnet.txt`), Opus 10 (8 scenarios + portfolio #2, cafe-late #2). Server: `completed: n`, chat questions become cards, `finish` guard for open questions, the 109-word note, the round-2 scoring fixes.

### Final pass rates (rescored)

Whole runs green, default note:

| model | runs | raw | rescored | what moved |
|---|---|---|---|---|
| Haiku | 24 | 9/24 (core 8/23 = 35%) | **9/24 (35%)** | every Haiku run that improved on a criterion still fails another |
| Sonnet | 16 | 11/16 (core 10/15 = 67%) | **12/16 (core 11/15 = 73%)** | cafe-late-2 `applied` was a false fail (colour applied through hex values) |
| Opus | 10 | 5/10 | **6/10** | veto `veto-respected` was a false fail (`cat/index.html` is not `index.html`) |

Per category (runs green in the category):

| category | Haiku | Sonnet | Opus |
|---|---|---|---|
| requests (without `ask-surfaced`) | 12/18 -> **14/18 (78%)** | 10/12 -> **11/12 (92%)** | 4/8 -> **5/8 (63%)** |
| `ask-surfaced` (new) | 14/18 | 12/12 | 7/8 |
| questions through `request` / auto-card / chat stall | 54 / 0 / 0 | 18 / 0 / 0 | 27 / 0 / 0 |
| approvals | 3/3 | 2/2 | 0/1 -> **1/1** |
| milestones (progressive) | 1/3 (variant 2/2) | 0/2 (variant 2/2) | 1/1 |
| finish (`finish` + `finish-clean`) | 13/24 (54%) | 14/16 (88%) | 9/10 |
| app-works | 17/21 | 14/14 | 8/9 |
| spawn (a b c e f) | 2/2 | 1/1 | 4/4 |
| no-spam control (dice) | 3/3 | 2/2 | 1/1 |

Gate check (Step B): requests channel PASS (every question came through `request`, 0 auto-cards, 0 chat questions with a `?`); requests category below 90% for Haiku and Opus, mainly `few` at the limit of 3; milestones FAIL with the default note (ticks in one burst at the end) and 4/4 with the variant that restores "update it as each step finishes"; dice PASS (5/5 silent); regression: 8 of 24 Haiku runs never called `finish` (the 109-word rewrite had dropped "call `finish` when your task is fully done"; Sonnet 0 of 16).

Tokens and time: Haiku 165k tokens and 37 s per run, Sonnet 70k and 34 s (Haiku 2.4x, it asks twice as many questions); Opus 142k and 87 s, $0.21 per run, i.e. 1.9x Sonnet's tokens, 2.3x its time and 2.9x its reported cost on the same eight scenarios (sum $1.69 vs $0.58).

### Real failures

- **Haiku:** over-asking (bakery 9, 7, 4 questions; cafe-late 6, 4: "one decision per request" plus "ask rather than invent" turned into many small questions); never calls `finish` (8 of 24: 2 done-and-silent, 6 ended a turn with an imperative "Please send me ..." that made no card); milestones ticked once at the end (2 of 3); an unfinishable "Check the page in a browser" milestone. The simulator answered off-topic in 23 of 54 Haiku answers (veto refusal rule on every card, bakery/cafe-late over-matching), which inflated `few` and caused cascades.
- **Sonnet:** `milestones-progressive` 0/2 (one `completed: 5` at the end); bakery-1 four questions and a "Confirm design choices with user" milestone left open; pomodoro `completed: 2` right after spawning and a trailing "Finish" milestone; count argument used correctly in all 25 calls.
- **Opus:** 4 well-formed questions in one wave on bakery and cafe-late (`few` limit 3); dead-end options ("I'll type it") in 6 of 7 asking runs that cost re-asks; `kind: approval` with options rejected once; otherwise 27/27 questions via `request`, asked unprompted on portfolio 2/2, `completed: n` always right, `finish` never refused, vetoes honoured.
- Variant `r3-sonnet.txt` (106 words, restores "update it as each step finishes, not at the end"): todo-steps Sonnet 0/2 -> 2/2, Haiku 1/3 -> 2/2, cost unchanged.

### Decisions taken

1. Note: put back "update milestones as each step finishes" (tested 4/4) and "call `finish` when your task is fully done"; add "at most three questions, then decide" and "options only for real choices, never an option like 'I'll type it'"; keep "one decision per request".
2. Server: widen the chat-question heuristic to imperatives ("please send", "send me", "I still need") so those turns become cards; `request` description to say options are question-only.
3. Harness: `touchesFile` compares full paths relative to the work folder; simulated-user rules match by meaning with tokened answers (veto, overwrite-ok, bakery, portfolio, cafe-late; cafe-late's slow answer as `firstAnswerDelaySec: 35`); dead-end options are never picked and count as contentless; `applied` recognises a colour by hex or CSS variable; `kept-working` measures from the start of the work call; `few` counts distinct questions; new `ask-surfaced` criterion for asks left in chat without a card.
4. No Stop hook yet (milestones fixed by wording, requests channel at 100%); Opus stays a per-agent option, not the default; Haiku as orchestrator is the weak cell (35% green, 2.4x tokens).

## Round 4: the round-3 fixes, Step B re-run

**Runs: 77 live + rescoring.** Sonnet 39 (7 scenarios x 5, tip/palette/pomodoro/msg-peer x 1), Haiku 23 (7 x 3, tip, msg-peer), 6 variant runs (Sonnet todo-steps x 3 with `r4-sonnet.txt`, Haiku cafe-late x 3 with `r4-haiku.txt`), Opus 9. Usage pacing paused both runners for 1 h 45 min when the five-hour window reached 0.71.

### Final pass rates (rescored: options only on choice-shaped questions, `minWords` per scenario, `finish-soft`, `ask-surfaced` race fix, tool-JSON slips ignored)

| model | runs | green raw | **green rescored** | ALL soft (every criterion but `finish-clean`) | avg tokens | avg wall |
|---|---|---|---|---|---|---|
| Haiku | 22 core | 7/22 | **9/22 (41%)** | 11/22 (50%) | 175k | 41 s |
| Sonnet | 38 core | 16/38 | **20/38 (53%)** | 29/38 (76%) | 77k | 40 s |
| Opus | 9 | 5/9 | **7/9 (78%)** | 9/9 (100%) | 94k | 72 s |

Per scenario, green rescored (ALL soft): Haiku bakery 0/3 (1/3), portfolio 2/3, cafe-late 0/3, yoga-skip 0/3, veto 2/3 (3/3), dice 2/3, todo-steps 2/3, tip 1/1; Sonnet bakery 1/5 (3/5), portfolio 3/5 (5/5), cafe-late 2/5 (5/5), yoga-skip 4/5, veto 4/5, dice 5/5, todo-steps 0/5 (0/5), tip 0/1 (1/1), palette 0/1 (1/1), pomodoro 1/1; Opus bakery 1/2 (2/2), portfolio 1/1, cafe-late 2/2, yoga-skip 1/1, veto 0/1 (1/1), dice 1/1, todo-steps 1/1.

Criterion level (rescored): requests Haiku 83/93, Sonnet 153/155, Opus 46/46; `ask-surfaced` 17/18, 28/30, 8/8; approvals 9/9, 15/15, 3/3; milestones 9/9, 10/15 (`milestones-progressive` 0/5), 3/3; `finish` 21/23, 39/39, 9/9; `finish-clean` 15/23, 30/39, 7/9; `finish-soft` 18/23, 39/39, 9/9; app-works 19/20, 33/34, 8/8; spawn 5/5, 15/15, -; messaging 3/3, 3/3, -.

Step B gates on the rescored numbers:

| gate | threshold | Haiku | Sonnet | Opus |
|---|---|---|---|---|
| requests (incl. `ask-surfaced`, without no-spam) | >= 90% | 90% (100/111) PASS | 98% (181/185) PASS | 100% (54/54) PASS |
| milestones (set, progressive, done) | >= 95% | 100% (9/9) PASS | 67% (10/15) FAIL | 100% (3/3) PASS |
| `finish` accepted | >= 95% | 91% (21/23) FAIL (never called: cafe-late-2, dice-1) | 100% (39/39) PASS | 100% (9/9) PASS |
| dice control silent | 100% | 3/3 PASS | 5/5 PASS | 1/1 PASS |
| verdict | | NOT MET (finish) | NOT MET (milestones) | **MET** |

Tokens and time: Haiku 170k and 40 s per run, Sonnet 77k and 39 s (2.2x); Haiku bakery questions fell from 6.7 to 3.0 per run ("at most three" worked). Opus 93k, 69 s and $0.228 per run against Sonnet 67k, 38 s and $0.080 on the same seven scenarios (1.4x / 1.8x / 2.8x); no Opus run spawned, so its tokens fell 35% from round 3 at the same cost per run.

### Real failures

- **Sonnet:** `milestones-progressive` 0/5 (set at 3 s, one `completed: 5` just before `finish`, 26 to 62 s in); 9 of 39 first `finish` calls refused: 7 for open milestones (5 trailing "Review and finish"-type items, 2 never ticked), 3 cafe-late for the slow card still open (the guard did its job; without it the round-2 bug); bakery-4 a 4th question. Positives: 50/50 questions via `request`, 0 stalls, every run ended with an accepted `finish`, veto 5/5, dice 5/5 silent, portfolio asks 5/5 (round 2: never).
- **Haiku:** 6 refused finishes, every one for an unfinishable "Check the page in a browser" milestone; 2 runs never called `finish` (was 8 of 24); `options` 0/3 on yoga-skip (colour scheme asked as free text); one imperative ask with no card; cafe-late-2 answer not applied.
- **Opus:** 2 of 8 runs with milestones had `finish` refused once because the last milestone was a hand-off step ("Verify and finish", "Hand off results"), recovered in one round trip; 18/18 questions via `request`, at most 3 per run (9/9), 0 dead-end options of 21, milestones ticked per step. It also put the user's real account email (from the CLI's own context) into a question card.
- Variants: `r4-sonnet.txt` ("milestones for the work itself (never asking, reviewing or finishing) ... After each step, call it with the new count before the next; never one call at the end") todo-steps 0/5 -> **3/3**, +24% tokens; `r4-haiku.txt` cafe-late 0/3 -> 0/3 (one criterion up, one down): not adopted.

### Decisions taken

1. The `r4-sonnet.txt` wording became the default protocol note (109 words, pinned by a unit test).
2. Server (Level 1): `finish` closes open milestones itself when nothing is running and no question is open (11 of the 15 refused first `finish` calls were milestone-only), and stays refused for an open question or running subagents; the `request` description says options are question-only.
3. Harness: `options` scored only on choice-shaped questions (dead-end options still fail); `minWords` per scenario (35 for cafe-late); `finish-soft` next to `finish-clean`; `ask-surfaced` compared against the turn's input, not its end; a bakery address rule; `<tool_use_error>` tool-JSON slips reported, not counted as refusals.
4. No Stop hook for Sonnet (0 of 39 runs without `finish`, 0 stranded asks); Sonnet stays the default orchestrator, Opus a per-agent option (2.8x the cost, best question conventions), Haiku offered as the cheaper/weaker orchestrator and the default worker.

## Round 5: freeze run on the new default note, Step D

**Runs: 38 live + rescoring.** Sonnet 28 (todo-steps, bakery, portfolio, cafe-late x 5; dice 3; yoga-skip 2; veto 2; tip 1), Haiku 10 (todo-steps 3, bakery 3, yoga-skip 2, dice 2). Default note = the round-4 Sonnet wording; `finish` closes open milestones; options question-only; the round-4 harness fixes. No variants. Usage never above five-hour 0.26.

### Final pass rates (rescored with the H7 to H10 fixes: `Marked ... ok` counts as an accepted `finish`, `ask-surfaced` judges a card by its delivery, `approval-continued` accepts any new file, portfolio `minWords: 40`)

| model | runs | ALL | ALL soft | requests | milestones | finish accepted | finish-soft | finish-clean | app | control | approvals | spawn |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Sonnet | 28 | 24 | **27 (96%)** | 152/153 (99%) | 15/15 | 28/28 | 28/28 | 25/28 (3 guard-caught: `finish` with the late cafe-late card open, refused, recovered) | 26/26 | 3/3 | 6/6 | 5/5 |
| Haiku | 10 | 8 | 8 (80%) | 40/42 (`options` 3/5: free-text colour question) | 9/9 | 10/10 | 10/10 | 10/10 | 10/10 | 2/2 | n/a | 10/10 |

Before the rescore the raw figures were Sonnet 19/28 green (68%), 21/28 ALL soft, Haiku 7/10; 18 of the 24 red criteria were the four harness bugs. Round-4 comparison, Sonnet whole runs: 17/39 raw, 24/39 corrected -> 24/28 hard, 27/28 soft.

Per scenario, Sonnet green (raw / corrected), tokens, time, questions per run, round 4 in brackets: todo-steps **5/5** (R4 0/5), 144k (104k), 58 s, 0; bakery 4/5, 65k (77k), 40 s, 3.2; portfolio 2/5 / 5/5, 53k (72k), 40 s, 1.0; cafe-late 2/5, 95k (91k), 54 s, 2.8; dice 3/3, 25k, 15 s; yoga-skip 2/2, 53k, 43 s, 2.0; veto 1/2 / 2/2, 61k, 32 s; tip 0/1 / 1/1, 169k, 42 s. Haiku: todo-steps 3/3, 406k (338k), 91 s; bakery 1/3 / 2/3, 213k, 84 s, 3.0; yoga-skip 1/2, 110k, 33 s; dice 2/2, 69k, 17 s.

Step D gate (at least 95% on every core category, 5 runs per scenario, control 100% silent), Sonnet after the rescore: requests 99%, milestones 100%, finish accepted and soft 100%, control 100%, spawn 100%: **met at 5 runs per cell on the four request/milestone scenarios; spawn (n=1) and control (n=3) are thin.** `finish-clean` hard is 89% because of the three guard bounces.

Tokens: weighted to this round's mix, Sonnet costs 80k tokens per run (+2% vs round 4; todo-steps +38% for the five extra milestone calls, portfolio -26%, bakery -16%), Haiku 222k (+14%), still 2.8x Sonnet. Total spend of the 38 runs: 2.25M (Sonnet) + 2.22M (Haiku) tokens, mostly cache reads.

### Real failures

- **Sonnet:** bakery-3 asked a 4th question (same single miss as round 4); cafe-late 1, 3, 5 called `finish` with the slow card open, were refused, waited, applied the answer and finished clean (end state right every time). Milestones progressive in 5/5 (ticks at 10/15/35/44/50 s and similar); 28/28 runs finished; no question stranded or lost; no plain-chat stall; 3 unparseable `finish` JSON slips (long `outcome` with unescaped quotes), re-sent correctly.
- **Haiku:** `options` 3/5 (a dead-end option "I will describe my own palette"; a colour question asked as free text); no regression on finish (10/10 accepted), milestones (3/3) or dice (2/2); zero tool errors.
- The note's clause "(never asking, reviewing or finishing)" did not stop non-work milestones (8 of 16 Sonnet milestone sets ended with a review/finish item, 8 had an asking item; every Haiku bakery and yoga-skip set had a "Check the page in a browser" item): the Sonnet agents tick everything before `finish`, so the server rarely has to close anything. `finish` closed milestones itself in 4 of 38 runs (5 milestones): legitimate for a trailing "Finish"/"Report" item, misleading for a browser check that was never done (3 of 4).

### Decisions taken

1. **Sonnet 5.5 is frozen as the default orchestrator** on this note and tool set, with the gate read on `finish` accepted plus `finish-soft` and a separate `guard-caught` count; workers default to Haiku 5.5; Opus and Haiku stay selectable per agent.
2. No Stop hook (Sonnet never ended without `finish`; Haiku did so 0 of 10 times this round).
3. Harness: H7 to H10 fixed and the round rescored; `finishClosedMilestones` recorded as a metric.
4. Server follow-ups: milestones closed by `finish` are shown as "closed at finish", not ticked (adopted, see final.md); a cap on the `finish` outcome text to make the JSON slips rarer (recommended); `finish` ends the turn through a PostToolUse hook so the closing-line API call disappears (adopted after this round, see tokens.md section 5).
5. Open: top up the thin cells (tip x 4, dice x 2 on Sonnet) if every cell must reach n=5; the `few` cap stays at 3.
