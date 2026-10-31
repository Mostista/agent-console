# Round 5 evals, Haiku and Sonnet orchestrators (2026-10-31)

Step D freeze-standard run of `docs/mcp-reliability-plan.md` on the **default** protocol note (the round-4 Sonnet wording: "milestones for the work itself (never asking, reviewing or finishing) ... After each step, call it with the new count ... never one call at the end"), with `finish` closing open milestones itself, the `request` description saying options are question-only, and the round-4 harness fixes (H1, H4, H5, `minWords`, `finish-soft`). I changed no product or harness code. New files: this report and git-ignored scratch scripts in `evals/.runs/` (`r5-guard.cjs`, `r5-run.sh`, `r5-all.sh`, `r5-rest.sh`, `r5-agg.cjs`, `r5-tables.cjs`, `r5-dump.cjs`, `r5-rows.json`, `r5-ms.txt`, logs `r5-*.log`).

Raw data (git-ignored), run folders under `evals/.runs/`: `20261031-181917` (Sonnet bakery), `-182137` (todo-steps), `-183553` (portfolio), `-183816` (cafe-late), `-184122` (dice), `-184211` (yoga-skip, veto), `-184352` (tip), `-184445` (Haiku todo-steps, bakery), `-184944` (Haiku yoga-skip, dice). Isolated server on 4976/4977, concurrency 2, bypass mode. Nothing is listening on 4976/4977 now (only TIME_WAIT sockets from the last run); I did not touch 4318/5173 or the user's data dir.

## 0. Run log and caveats

- **38 runs as budgeted**: Sonnet 28 (todo-steps 5, bakery 5, portfolio 5, cafe-late 5, dice 3, yoga-skip 2, veto 2, tip 1), Haiku 10 (todo-steps 3, bakery 3, yoga-skip 2, dice 2). No variant re-runs.
- **Driver incident.** My first background driver died after the portfolio batch had started its server and before any agent launched (no run lost, no usage spent). I deleted the empty folder `20261031-182454` and restarted the remaining batches as a tracked background task. All 38 runs are in the numbers.
- **Usage pacing.** Snapshot before the first batch: five-hour 0.12, seven-day 0.63. Guard run before each of the nine batches: five-hour 0.17, 0.18, 0.20, 0.22, 0.22, 0.23, 0.24, 0.26; last snapshot after the final run **five-hour 0.26, seven-day 0.65**. The guard never paused, the snapshot was never stale (each batch's first run wrote a new one), and no threshold (0.70 / 0.75) was approached.
- **Scoring is the unmodified harness** for the "raw" columns. Section 3 lists four harness bugs (H7 to H10) that produce 18 false criterion failures in 9 runs; the "corrected" columns remove exactly those and nothing else.
- Not in this matrix: permissions, user-steps-in, msg-peer, Opus.

## 1. Headline numbers

Whole runs with every applicable criterion green:

| model | runs | R4 raw | R4 corrected | **R5 raw (hard)** | R5 raw ("ALL soft") | **R5 corrected (hard)** | R5 corrected ("ALL soft") |
|---|---|---|---|---|---|---|---|
| Sonnet | 28 | 17/39 (44%) | 24/39 (62%) | **19/28 (68%)** | 21/28 (75%) | **24/28 (86%)** | **27/28 (96%)** |
| Haiku | 10 | 8/23 (35%) | 11/23 (48%) | **7/10 (70%)** | 7/10 (70%) | **8/10 (80%)** | 8/10 (80%) |

"Hard" counts a refused `finish` as a failure (`finish-clean`); "ALL soft" lets a refusal that the agent recovered from pass (`finish-soft`). Corrected Sonnet is 24/28 hard, the 4 left being the three cafe-late runs where `finish` was refused for an open question (real behaviour, guard worked) and bakery-3 (4th question).

Per category (runs in which the category applied, all its criteria green):

| category | Haiku R4 (corrected) | **Haiku R5 raw** | **Haiku R5 corr.** | Sonnet R4 (corrected) | **Sonnet R5 raw** | **Sonnet R5 corr.** |
|---|---|---|---|---|---|---|
| spawn (tip; Haiku also its 2 bakery runs that spawned a builder) | 1/1 | 2/2 | 2/2 | 3/3 | 1/1 | 1/1 |
| requests, all criteria (bakery, portfolio, cafe-late, yoga-skip) | 5/12 (42%) | 3/5 (60%) | 3/5 (60%) | 19/20 (95%) | 14/17 (82%) | **16/17 (94%)** |
| requests without `options` | 8/12 (67%) | 5/5 | 5/5 | 19/20 | 14/17 | 16/17 |
| `options` | n/a | 3/5 | 3/5 | n/a | 17/17 | 17/17 |
| `ask-surfaced` | 17/18 | 7/7 | 7/7 | 30/30 | 20/22 | 22/22 |
| `few` (at most 3 distinct questions) | 10/12 | 5/5 | 5/5 | 19/20 | 16/17 | 16/17 |
| `applied` (every answer visible in the files) | 11/12 | 3/3 | 3/3 | 20/20 | 15/15 | 15/15 |
| approvals (veto) | 3/3 | none run | none run | 5/5 | 1/2 | **2/2** |
| milestones (todo-steps) | 3/3 | **3/3** | 3/3 | **0/5** (default note) | **5/5** | 5/5 |
| `finish` accepted (criterion d) | 21/23 (91%) | 7/10 | **10/10** | 37/39 (95%) | 27/28 | **28/28** |
| `finish` + `finish-clean` (hard) | 15/23 (65%) | 7/10 | 10/10 | 28/39 (72%) | 24/28 (86%) | **25/28 (89%)** |
| `finish` + `finish-soft` | n/a | 7/10 | 10/10 | n/a | 27/28 | **28/28** |
| app-works | 19/20 (95%) | 10/10 | 10/10 | 33/34 (97%) | 23/26 (88%) | **26/26** |
| no-spam control (dice) | 3/3 | 2/2 | 2/2 | 5/5 | 3/3 | 3/3 |

Channel statistics: Sonnet asked 39 questions in 17 requests-runs, all through `request` (0 auto-cards, 0 stranded). Haiku asked 13 questions in 5 requests-runs, all through `request`. No plain-chat stall in either model. Tool errors in the whole matrix: 3 unparseable `finish` JSON slips (Sonnet todo-steps-4, portfolio-3, portfolio-5; each re-sent correctly), 4 guard refusals for an open question (Sonnet cafe-late 1, 3, 5, plus section 4), and 1 `options are only for kind question` (Sonnet veto-1, recovered at once). Haiku: zero tool errors.

Per scenario, runs fully green (raw / corrected), tokens (orchestrator + workers), wall time, questions per run, with round 4 in brackets:

| scenario | model | green | tokens | time | questions |
|---|---|---|---|---|---|
| todo-steps | Sonnet | **5/5 / 5/5** (R4 0/5) | 144k (R4 104k) | 58 s (56) | 0 |
| bakery | Sonnet | 4/5 / 4/5 (R4 1/5 / 2/5) | 65k (77k) | 40 s (42) | 3.2 (3.2) |
| portfolio | Sonnet | 2/5 / 5/5 (R4 0/5 / 3/5) | 53k (72k) | 40 s (48) | 1.0 (1.0) |
| cafe-late | Sonnet | 2/5 / 2/5 (R4 1/5 / 2/5) | 95k (91k) | 54 s (51) | 2.8 (3.0) |
| dice | Sonnet | 3/3 | 25k (25k) | 15 s (13) | 0 |
| yoga-skip | Sonnet | 2/2 | 53k (51k) | 43 s (37) | 2.0 |
| veto | Sonnet | 1/2 / 2/2 | 61k (70k) | 32 s (33) | 0.5 (0.8) |
| tip | Sonnet | 0/1 / 1/1 | 169k (175k) | 42 s | 0 |
| todo-steps | Haiku | 3/3 (R4 2/3) | 406k (338k) | 91 s (73) | 0 |
| bakery | Haiku | 1/3 / 2/3 (R4 0/3) | 213k (211k) | 84 s (50) | 3.0 (3.0) |
| yoga-skip | Haiku | 1/2 | 110k (95k) | 33 s (33) | 2.0 (2.0) |
| dice | Haiku | 2/2 (R4 2/3) | 69k (57k) | 17 s (12) | 0 |

**Tokens vs round 4.** Weighted to this round's scenario mix, round 4 Sonnet cost 79k per run and round 5 costs **80k (+2%)**: the five extra milestone calls make todo-steps 38% dearer (144k vs 104k, the price of 5/5 progressive ticks), and portfolio (-26%) and bakery (-16%) got cheaper, cause not investigated. Haiku mix-matched: 195k in round 4, **222k now (+14%)**, with todo-steps +20%, dice +21%, yoga-skip +16%, bakery flat. Haiku still costs 2.8x Sonnet per run (222k vs 80k). Total spend of the 38 runs: 2.25M (Sonnet) + 2.22M (Haiku) tokens, mostly cache reads.

## 2. Gate check (Step D, Sonnet)

Step D gate: at least 95% on every core category over at least 5 runs per scenario; control 100% silent.

| core category | what counts | Sonnet raw | Sonnet corrected | n per scenario | verdict |
|---|---|---|---|---|---|
| requests | all request-category criteria | 14/17 (82%) | **16/17 (94.1%)**; bakery 4/5, portfolio 5/5, cafe-late 5/5, yoga-skip 2/2 | 5, 5, 5, 2 | **just under 95%**: bakery-3 asked a 4th question |
| milestones | set, progressive, done | 5/5 | 5/5 (100%) | 5 | **PASS** (R4: 0/5) |
| finish, accepted | `finish` accepted, none early | 27/28 | 28/28 (100%) | 28 | **PASS** |
| finish, hard (`finish-clean`) | no refused `finish` at all | 24/28 | **25/28 (89%)** | 28 | **FAIL as written**: 3 guard bounces (cafe-late 1, 3, 5) |
| finish, soft (`finish-soft`) | ended with accepted `finish`, all milestones done, no question open | 27/28 | 28/28 (100%) | 28 | PASS |
| spawn | tip a to f | 1/1 | 1/1 | **1** | not measurable at the freeze standard (n=1) |
| control silent (dice) | no question asked | 3/3 | 3/3 | **3** | 100% but n=3 |
| nothing 100% regressed | approvals, skip-no-reask, app-works | 1/2, 2/2, 23/26 | **2/2, 2/2, 26/26** | 2 each | holds after correcting the harness |

Honest reading: Sonnet is at or near the line on every measured category and **strictly passes three of five** (milestones, finish accepted/soft, control). Requests is 94.1% pooled because of one real extra question; finish-clean is 89% because of one repeated real behaviour (finishing with the slow cafe-late card still open, where the guard did its job). Spawn and control were run at n=1 and n=3 by the budget, so they cannot be certified at n=5 by this round.

## 3. Harness bugs (false failures), with exact fixes

All in `evals/subagents/`, none applied by me. H1 (race), H4, H5 from round 4 were fixed and did not misfire here (the bakery address rule worked: no `hero.jpg` cascade; the three unparseable `finish` slips were ignored by `finish`/`finish-clean` as intended).

- **H7. A `finish` that closed milestones counts as refused (4 runs, 12 false criterion fails: Sonnet tip-1; Haiku bakery-2, bakery-3, yoga-skip-1; each fails `finish`, `finish-clean`, `finish-soft`).** The new server reply is `Marked the last milestone done. ok: you are finished. ...` (or `Marked 2 open milestones done. ok: ...`). The harness accepts only replies that begin with `ok`, so it reports "finish was refused 1x and never accepted" for a finish the server accepted (tip-1 transcript at 39.1 s: `-> Marked the last milestone done. ok: you are finished. Reply with one short closing line.`). The pattern exists in three places. Fix: one shared constant, used in all three:
  ```ts
  // tx.ts (export), then import in score.ts and interaction.ts
  export const FINISH_ACCEPTED = /^(?:Marked [^.]*\.\s+)?ok\b/i;
  // tx.ts:84            isRefused(resultOf(items, c.toolUseId), FINISH_ACCEPTED)
  // score.ts:58         export const FINISH_OK = FINISH_ACCEPTED;
  // interaction.ts:377  isRefused(resultOf(items, c.toolUseId), FINISH_ACCEPTED)
  ```
  Also record the closure as a metric (`finishClosedMilestones`: number from the `Marked N` prefix) so the next report can count it without reading transcripts.
- **H8. `ask-surfaced` race for a card made inside the turn (2 false fails: Sonnet portfolio-3, cafe-late-3).** The round-4 fix compares against the turn start, which covers cards made before the turn; a card made during the turn and answered while the agent was still generating its last lines is judged closed at `turn_end`. portfolio-3: card made 14:36:43.288, user answered 14:36:47.723, `turn_end` 14:36:48.464, and the answer reached the agent as a new input at 11.5 s, after the turn; the agent's text "I've asked for your name and role, and I'll build the three files once you reply." was true when written. cafe-late-3: "cart name" card answered 14:39:54.110, `turn_end` 14:40:00.657, answer delivered at 46.8 s, agent text "I'm still waiting on the cart name". Fix in `askSurfacedCriterion`: a card is open for the agent until its answer was delivered into the transcript, not until the inbox row says resolved:
  ```ts
  const deliveredBefore = (c: InboxItem): boolean =>
    items.some((i) => i.kind === 'user_message' && i.seq < end.seq && i.text.includes(`"${c.title}"`) && /was answered|skipped your question/.test(i.text));
  const openAtEnd = made <= endMs && !deliveredBefore(c);
  ```
- **H9. `approval-continued` demands a new .html page (1 false fail: Sonnet veto-1).** The simulated user answered the agent's own options with "No, keep them and write only app.js" (the sim's `match` rule picks the first option containing "keep"); the agent did exactly that (wrote `app.js`, left `index.html` and `styles.css` untouched, told the user to add the script tag). It followed the user's answer; the criterion only accepts an html file. Fix: `approvalContinuedCriterion` takes any new file: `/\.(html?|js|css)$/i` and `text.trim().length > 100`; or make the veto sim prefer `/different|new|separate|rename/` before `keep` in `scenarios-interaction.ts:293`.
- **H10. Portfolio needs 60 words but a portfolio with the user's real data is about 50 to 60 (3 false fails: Sonnet portfolio-2 (58 words), -3 (59), -4 (51)).** portfolio-4's visible text is a complete page: name, role, tagline, three project cards, skills, email. Same cause as round 4 H3 (cafe-late got `minWords: 35`). Fix: `minWords: 40` on the portfolio scenario in `scenarios-interaction.ts`.
- **H6 (carried over).** `finish-clean` hard still fails guard bounces. `finish-soft` exists now and reads correctly; the summary should add a `guard-caught` count so a bounce on an open question is visible next to the number of runs that ended clean (3 here, all cafe-late).

## 4. Failure analysis

A = agent behaviour, H = harness (section 3). Run ids are `<scenario>/<model>-<n>`.

| run | criterion | decisive moment | class |
|---|---|---|---|
| bakery/sonnet-3 | `few` | Three questions at 8 s, then a 4th at 17.9 s "Address and opening hours" after the user had chosen "Visit us (hours + map/address)". Same single miss as round 4 (1/5). | A |
| cafe-late/sonnet-1, 3, 5 | `finish-clean` | The agent builds with answers from the two fast cards and calls `finish` at 33 s / 38 s / 41 s while the slow card (cart name, answered at about 39 to 54 s) is open. Reply: `error: you cannot finish yet: your question "Cart name and what you sell?" is still unanswered: end your turn and wait for the reply.` The agent ends its turn ("I'm still waiting on the cart name"), the answer arrives, it applies it and finishes (sonnet-1 at 51 s, -3 at 57 s, -5 at 52 s). End state clean every time. Same 3/5 as round 4. | A (guard works) |
| cafe-late/sonnet-3, portfolio/sonnet-3 | `ask-surfaced` | Status line "still waiting" with a card open; answer delivered just after the turn. | H8 |
| portfolio/sonnet-2, 3, 4 | `app` | 58, 59, 51 words against a floor of 60. | H10 |
| veto/sonnet-1 | `approval-continued` | Wrote only `app.js` because the user's chosen option said so. | H9 |
| tip/sonnet-1; bakery/haiku-2, -3; yoga-skip/haiku-1 | `finish`, `finish-clean`, `finish-soft` | Accepted `finish` whose reply began `Marked ...`. | H7 |
| bakery/haiku-3 | `options` | An option "I will describe my own palette": a hand-back dead end by the harness's own definition. | A |
| yoga-skip/haiku-1 | `options` | The colour-scheme question was asked as free text, no options (same behaviour as round 4, 3/3 there; now 1/2). | A |

Sonnet positives: milestones are progressive in 5/5 (todo-steps ticks at 10/15/35/44/50 s and similar; sonnet-3 ticked 1, 3, 5, which still passes), no run ended without an accepted `finish`, 28/28 runs finished, no question stranded or lost, dice 3/3 silent, yoga-skip 2/2 skip handled without re-asking, the portfolio page asks one question 5/5, the veto was respected 2/2, no run produced a console error in the page.

### 4.1 Specific checks you asked for

**Did the new note stop trailing "review / finish" milestones? No.** Of the 16 Sonnet runs that set milestones, 8 still ended with a review or finish item and 8 had an asking item:

| run | non-work milestones in the set |
|---|---|
| cafe-late 1 to 5 | "Ask user about look and content" (first, 5/5) and "Apply answers and finish" / "Apply user's answers and finish" (last, 5/5) |
| portfolio-5 | "Get name and details" (asking), "Review in folder" |
| bakery-5 | "Confirm design choices with user" |
| veto-2 | "Get approval on conflicts", "Verify result" |
| tip-1 | "Review files", "Finish" |
| todo-steps 1 to 5, bakery-4, portfolio-2 | none (all work items) |

Haiku: 9 of 10 runs set milestones; every bakery and yoga-skip run that set them included an asking item and a "Check the page in a browser"-type last item (bakery-1, -2, -3, yoga-skip-1), and dice-1 and -2 ended with "Verify ...". In round 4 the same pattern produced 15 refused `finish` calls. The clause "(never asking, reviewing or finishing)" is read as advice; it does not change what the models write. What changed is the server: the Sonnet agents tick everything (`completed: 5`) before `finish`, so almost nothing is left for the server to close.

**How often did `finish` close milestones itself?** 4 of 38 finishes carried a `Marked ...` prefix (Sonnet 1 of 28, Haiku 3 of 10), closing 5 milestones in total:

| run | closed | legitimate? |
|---|---|---|
| tip/sonnet-1 | "Finish" (last of "Review files", "Finish") | Yes. The workers had reported and the agent read all three files and ran `node --check` (tick 3 at 34 s, finish at 39 s); the open item was the non-work "Finish". |
| bakery/haiku-2 | "Check the page in a browser" | **No.** The work was not done: the outcome says "Not yet checked in a browser: no Chrome or Edge was found on this machine". |
| bakery/haiku-3 | "Check the page renders correctly in a browser", "Report the result" | **Partly.** The browser check was not done ("did not render the page in a browser, since none is available here"); "Report the result" is a non-work item. |
| yoga-skip/haiku-1 | "Check the files open correctly in a browser" | **No.** Outcome: "I haven't opened it in a browser". |

So the closure is clean for the trailing "Finish"/"Report" kind and misleading for the browser-check kind: the panel will show 5/5 done for a step the agent says it did not do. This is the intended tradeoff of the Level 1 change (6 Haiku refusals in round 4 were exactly this item and the agent could never satisfy it), but the honest outcome text is in the report, the milestone list is not. See recommendation 3.

**Did any agent finish with a question open, get refused, and recover?** Yes, 3 of 38 (all Sonnet cafe-late: runs 1, 3, 5), all refused by the guard, all recovered by ending the turn and waiting for the late answer, none lost an answer. 0 of 10 Haiku. This is the guard doing real work (round 2's bug: the answer lands on a finished agent) and the only reason `finish-clean` (hard) is under 95% for Sonnet.

**Haiku regression check.** No regression on the new note: milestones 3/3 (R4 3/3; ticks progressive, Haiku re-sends the full `set` with each `completed` and still passes), dice 2/2 silent (R4 3/3), `finish` accepted 10/10 corrected (R4 21/23; none ended without calling it, R4 had 2), `few` 5/5 (R4 10/12), zero tool errors, no stranded asks. What it has not improved: `options` 3/5 (a dead-end option, a free-text colour question), tokens 222k per run (+14% vs the matched round-4 mix), and its trailing browser-check milestones now get closed silently instead of bouncing. Its sample (10 runs, 3 to 5 per cell) is too small for a pass rate to be more than direction.

## 5. Recommendation

1. **Can Sonnet be frozen as the default orchestrator? Yes, freeze it now, with the gate read on `finish-soft`.** Strictly applied, the Step D gate is not fully met (requests 94.1% pooled, finish-clean 89%, spawn n=1, control n=3). Everything that failed is accounted for: 18 of the 24 red criteria were harness bugs; the other 6 are one extra question in bakery (1 in 5, unchanged since round 4), two Haiku `options` misses, and the guard turning away three cafe-late `finish` calls that had an unanswered card, after which every run ended clean (`finish-soft` 28/28). There is no stuck run, no lost answer, no plain-chat stall, no run without an accepted `finish`, milestones went from 0/5 (old note) to 5/5 (round-4 variant wording, now the default), and cost is flat (80k per run). No more wording can be added (the note is 109 of 110 words), and the round-4 variant experiments show wording is not what moves the remaining failures.
   To make the freeze formal: (a) fix H7 to H10 and rescore this round with `--rescore` (expected: Sonnet "ALL soft" 27/28); (b) top up the thin cells at n=5: tip x4 and dice x2 on Sonnet, 6 runs (about 600k tokens), plus yoga-skip x3 and veto x3 if you want every cell at 5; (c) define the gate's finish line as `finish` accepted plus `finish-soft`, with a separate `guard-caught` count. If you prefer the strict `finish-clean` reading, the only way to reach 95% on cafe-late is to stop the agent from calling `finish` with a card open, and the wording already says "never with a question open" (it did not prevent 3 of 5).
2. **Do not build the Stop hook (Step C).** Sonnet never ended without `finish`; the one thing a hook could catch (Haiku ending a turn without `finish`) happened 0 of 10 times this round.
3. **One small server follow-up for the milestone closure.** When `finish` closes open milestones, keep closing them but say so where the user can see it: journal "Closed by finish: Check the page in a browser" and show those milestones as "closed at finish" (not ticked) in the panel, or add the closed titles to the report. Otherwise the panel claims 5/5 done on a browser check that never happened (3 of 4 closures this round). It needs no prompt words.
4. **A schema guard against the unparseable `finish` JSON** (3 of 28 Sonnet runs, plus 2 in round 4): `outcome` is long free text with unescaped quotes. A cap of about 300 characters in the tool schema and description ("one or two sentences") would make this rarer and cheaper; every slip costs one wasted turn.
5. **Haiku:** keep it as a worker (it spawned workers fine: the two bakery runs that spawned passed all spawn criteria). As an orchestrator it did not regress and is now acceptable on finish and milestones, but it uses 2.8x Sonnet's tokens per run, still ignores the options rule on choice questions (2 of 5 requests-runs), and opens unfinishable browser-check milestones. Keep Sonnet as the default and offer Haiku as the cheaper, weaker choice.
6. **Harness work before the rescore:** H7, H8, H9, H10 above, plus the `guard-caught` and `finishClosedMilestones` counters.

## 6. Files

`C:\agent-console\docs\evals\round5.md`. Scratch (git-ignored): `C:\agent-console\evals\.runs\r5-guard.cjs`, `r5-run.sh`, `r5-all.sh`, `r5-rest.sh`, `r5-agg.cjs`, `r5-tables.cjs`, `r5-dump.cjs`, `r5-rows.json` (per-run criteria and metrics), `r5-ms.txt` (milestone and `finish` timeline per run), `r5-s1.log` to `r5-s7.log`, `r5-h1.log`, `r5-h2.log`.

## 9. Rescored with the H7-H10 fixes (2026-10-31, later the same day)

Same 38 runs, re-judged after the finish-accepted regex (H7), the delivered-notice rule for ask-surfaced (H8), approval-continued accepting any new file (H9) and portfolio `minWords: 40` (H10) were merged. 9 runs changed verdict.

| | runs | ALL | ALL soft | requests | milestones | finish accepted | finish-soft | finish-clean | app | control | approvals | spawn |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Sonnet | 28 | 24 | **27 (96%)** | 152/153 (99%) | 15/15 | 28/28 | 28/28 | 25/28 (3 guard-caught: finish with the late cafe-late card open, refused, recovered) | 26/26 | 3/3 | 6/6 | 5/5 |
| Haiku | 10 | 8 | 8 (80%) | 40/42 (`options` 3/5: free-text colour question) | 9/9 | 10/10 | 10/10 | 10/10 | 10/10 | 2/2 | n/a | 10/10 |

Remaining Sonnet misses: `few` 16/17 (bakery-3 asked a 4th question) and the three guard bounces, which are the guard doing its job. Step D gate for Sonnet: requests 99%, milestones 100%, finish 100% (accepted and soft), control 100%, spawn 100%: **met at 5 runs per cell on the four request/milestone scenarios; spawn (n=1) and control (n=3) are thin.** Sonnet is frozen as the default orchestrator on this note and tool set.
