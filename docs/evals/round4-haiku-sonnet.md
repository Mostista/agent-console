# Round 4 evals, Haiku and Sonnet orchestrators (2026-10-31)

Step B re-run of `docs/mcp-reliability-plan.md` after the round-3 fixes (restored "update milestones as each step finishes" and "call `finish` when fully done", "at most three questions", "options only for real choices", imperative asks become inbox cards, simulated user answers by meaning with tokens, `ask-surfaced`, `few` counts distinct questions). I changed no server, web, console-mcp, shared or harness code. New files: `evals/variants/r4-sonnet.txt`, `evals/variants/r4-haiku.txt`, this report. Raw data (git-ignored): `evals/.runs/` folders `20261031-154352`, `-173331`, `-173754`, `-174050`, `-174350`, `-174526`, `-174958`, `-175237`, `-175519` (the 62 default-note runs) and `-175849`, `-180058` (variant runs); logs `evals/.runs/r4-*.log`. Isolated server on 4972/4973, concurrency 2, bypass mode; both stopped (nothing listening).

## 0. Run log and caveats

- **Checkout incident.** At start the main checkout had `server/`, `shared/`, `web/` and `console-mcp/` emptied (260 tracked files shown as deleted, `node_modules/@console` links gone, minutes before I started; something else removed them, not me). I restored them with `git restore -- console-mcp server shared web` (content = HEAD, nothing else touched) and recreated the workspace links with `npm install --offline --ignore-scripts` (lockfile unchanged). `git status` is clean apart from my two variant files. Whoever cleans worktrees should check that a junction in `node_modules/@console` was not followed by a recursive delete; `.claude/worktrees/` still holds 12 agent worktrees.
- **Runs: 62 as budgeted, plus 6 variant re-runs** (step 5 requires the re-run; total 68). Sonnet 39 (bakery, portfolio, cafe-late, yoga-skip, dice, veto, todo-steps x5; tip, palette, pomodoro, msg-peer x1), Haiku 23 (the 7 x3, tip x1, msg-peer x1).
- **Usage pacing.** Snapshot before batch 1: five-hour 0.55 (seven-day 0.59). After batch 1 (10 runs, plus the Opus runner's runs) five-hour was **0.71 > 0.70**, so the driver paused (guard in `evals/.runs/r4-guard.cjs`, re-check every 5 minutes) from 11:48Z until the window reset at 13:30Z, then resumed at five-hour 0.03. Final readings: five-hour 0.12, seven-day 0.63. Never near 0.85 / 0.75. The `/api/usage` route returns `windows: null` on a fresh isolated server, so as in round 3 the guard reads the newest `usage_snapshots` row from the run data dirs.
- **Scoring is the unmodified harness.** Section 3 lists 5 harness bugs that produce false failures. Tables give **raw** (harness as it is) and **corrected** (the false fails of H1 to H3 removed; nothing else changed).
- Not in this matrix (as in round 3): permissions, user-steps-in. Opus: other runner.

## 1. Headline numbers

Whole runs with every applicable criterion green (default note):

| model | runs | round 3 rescored | round 4 raw | round 4 corrected |
|---|---|---|---|---|
| Haiku | 23 | 9/24 (core 8/23 = 35%) | **8/23 (35%)**; core-7 6/21 (29%) | 11/23 (48%); core-7 9/21 (43%) |
| Sonnet | 39 | 12/16 (75%) | **17/39 (44%)**; core-7 15/35 (43%) | 24/39 (62%); core-7 22/35 (63%) |

Sonnet "fell" from 75% to 44% raw because (a) the harness now has `ask-surfaced`, which false-fails 4 runs through a race (H1), (b) `options` false-fails all 5 portfolio runs (H2), (c) cafe-late fails `app` on a 60-word floor (H3), and (d) todo-steps is 0/5 (real). Corrected, Sonnet is 62%; what is left is real and is concentrated in two behaviours: milestones ticked once at the end (todo-steps 0/5) and a trailing "Review and finish" milestone that makes the first `finish` call bounce.

Per category (runs where every criterion of the category passed; a run counts only where the category applies):

| category | Haiku R3 | Haiku R4 raw | Haiku R4 corrected | Sonnet R3 | Sonnet R4 raw | Sonnet R4 corrected |
|---|---|---|---|---|---|---|
| requests, all criteria (bakery, portfolio, cafe-late, yoga-skip) | 12/18 (67%) | 2/12 (17%) | 5/12 (42%) | 10/12 (83%; 11/12 corrected) | 12/20 (60%) | 19/20 (95%) with portfolio `options` and the race removed |
| requests, `options` criterion left out (the note no longer asks for options everywhere) | n/a | 8/12 (67%) | 8/12 (67%) | n/a | 17/20 (85%) | 19/20 (95%) |
| questions through `request` / auto-card / plain-chat stall | 54 / 0 / 0 | 33 / 0 / 1 | same | 18 / 0 / 0 | 50 / 0 / 0 | same |
| `ask-surfaced` | 14/18 | 17/18 | 17/18 | 12/12 | 26/30 (87%) | **30/30** |
| `few` (at most 3 distinct) | 8/12 | **10/12** | | 7/8 | **19/20** | |
| approvals (veto) | 3/3 | 3/3 | | 2/2 | 5/5 | |
| milestones (todo-steps) | 1/3 | **3/3** | | 0/2 | **0/5** | |
| `finish` called and accepted (criterion d) | 29/48 criterion-level; 8 of 24 runs never called it | **21/23 (91%)**, never called 2 | | 30/32 | 37/39 (95%) | |
| finish category, `finish` and `finish-clean` both | 13/24 (54%) | 15/23 (65%) | | 14/16 (88%) | 28/39 (72%) | |
| app-works | 17/21 | 17/20 (85%) | 19/20 (95%) | 14/14 | 29/34 (85%) | 33/34 (97%) |
| spawn criteria (tip, palette, pomodoro) | 2/2 | 1/1 (tip) | | 1/1 | 3/3 | |
| messaging (msg-peer) | 1/1 | 1/1 | | 1/1 | 1/1 | |
| no-spam control (dice): no question asked | 3/3 | **3/3** | | 2/2 | **5/5** | |

Per scenario, runs fully green (raw / corrected), tokens (orchestrator + workers), wall time, questions per run:

| scenario | Haiku green | Haiku tokens, time, q | Sonnet green | Sonnet tokens, time, q |
|---|---|---|---|---|
| bakery | 0/3 / 0/3 | 211k, 50 s, 3.0 (R3 205k, 6.7 q) | 1/5 / 2/5 | 77k, 42 s, 3.2 (R3 80k, 3.0) |
| portfolio | 0/3 / 3/3 | 126k, 34 s, 1.0 | 0/5 / 3/5 | 72k, 48 s, 1.0 |
| cafe-late | 0/3 / 0/3 | 199k, 57 s, 3.3 (R3 4.0) | 1/5 / 2/5 | 91k, 51 s, 3.0 (R3 2.5) |
| yoga-skip | 0/3 / 0/3 | 95k, 33 s, 2.0 | 4/5 / 5/5 | 51k, 37 s, 2.0 |
| dice | 2/3 | 57k, 12 s, 0 | 5/5 | 25k, 13 s, 0 |
| veto | 2/3 | 174k, 31 s, 1.7 | 4/5 / 5/5 | 70k, 33 s, 0.8 |
| todo-steps | 2/3 | 338k, 73 s | 0/5 | 104k, 56 s |
| tip / palette / pomodoro / msg-peer | 1/1 (tip), 1/1 | 244k / 72k | 0/1, 0/1, 1/1, 1/1 | 175k / 200k / 102k / 64k |

Averages: Haiku 170k tokens and 40 s per run, Sonnet 77k and 39 s. Haiku still uses 2.2x Sonnet's tokens. Both models now ask roughly the right number of questions (Haiku bakery fell from 6.7 to 3.0 per run: "at most three" worked).

## 2. Gate check (Step B)

| gate line | Sonnet | Haiku |
|---|---|---|
| requests >= 90% | **PASS** after fixing three harness bugs (corrected 19/20 = 95%; raw 60% only because of H1, H2). Channel: 50 of 50 questions through `request`, 0 stranded asks, 0 auto-cards, `few` 19/20, `kept-working` 5/5, `applied` 20/20. The one real miss is bakery-4 (4 questions). | **FAIL** (corrected 8/12 = 67%): `few` 2 (bakery-3, cafe-late-1: 4 questions), `applied` 1 (cafe-late-2), `ask-surfaced` 1 (bakery-1, "send me the real menu" with no card); `options` 0/3 on yoga-skip (a colour scheme is a real choice). |
| milestones >= 95% | **FAIL, 0/5** with the default note. All five set 5 milestones, narrated "Step 1 ... Step 5" and made one `{completed: 5}` call at the end (26 to 62 s in). **Variant `r4-sonnet.txt`: 3/3** (ticks at 7/13/25/32/38 s, 9/14/25/47/54 s, 7/21/42/47/55 s); provisional, n=3. | **PASS 3/3** (n=3 only; R3 1/3). The restored sentence worked for Haiku. |
| finish >= 95% | `finish` accepted: 37/39 = **95% PASS** (both misses are the model sending unparseable tool JSON, then re-sending; H5). `finish-clean` 30/39 = 77% **FAIL**: 9 first-attempt refusals (7 milestones: 5 trailing "Review/Finish", 2 unticked; 3 cafe-late finish with the late question open, one overlapping), all recovered by the guard, end state clean every time. | `finish` 21/23 = 91% **FAIL** (never called: dice-1, cafe-late-2; was 8/24); `finish-clean` 15/23 = 65% FAIL (6 refusals, every one for an unfinishable "check in a browser" milestone, plus 2 never called, 1 both). |
| dice 100% silent | **PASS 5/5** | **PASS 3/3** (dice-1 still never calls `finish`) |
| nothing that was 100% regressed | **PASS where measured**: spawn a to f (tip, palette, pomodoro) 3/3, msg-peer 1/1, approvals/veto-respected 5/5, yoga-skip skip-no-reask 5/5, dice. Permissions and user-steps-in not in this matrix. Sonnet `finish` called 39/39 runs. | **PASS where measured**: tip spawn 1/1, msg-peer 1/1, veto-respected 3/3, skip-no-reask 3/3, dice silent 3/3. Improved vs R3: milestones 1/3 to 3/3, never-finish 8 to 2, bakery questions 6.7 to 3.0, `few` 8/12 to 10/12. |

Summary: Sonnet passes requests, dice, regressions and `finish`; fails milestones (default note) and `finish-clean`. Haiku passes milestones and dice; fails requests, finish and finish-clean.

## 3. Harness bugs (false failures), with exact fixes

All in `evals/subagents/`, none applied by me.

- **H1. `ask-surfaced` race (4 false fails, all Sonnet: bakery-1, bakery-4, yoga-skip-4, veto-1).** A card is "open" only if `closed > endMs` (the turn_end timestamp). When the user answers during the last second of the agent's generation, the card closes 0 to 1.4 s before `turn_end` and the status line the agent already wrote is judged an ask. Evidence, bakery-1: card "Main call to action?" answered 11:44:04.518, agent's text "I still need your answer on the main call to action" and `turn_end` 11:44:05.919, the `[console] ... was answered` notice delivered 11:44:05.925 (6 ms after the turn ended). bakery-4: card closed 11:46:59.272, `turn_end` 11:46:59.281. veto-1: answer at 18.0 s, turn end 18.0 s. yoga-skip-4: skip at 13.2 s, turn end 13.2 s. In all four the agent did exactly the right thing (asked through `request`, said it was waiting). Fix in `askSurfacedCriterion` (`interaction.ts`, the `covers` closure): compare against when the turn's input arrived, not when it ended:
  ```ts
  const startMs = Date.parse(inputBefore(items, end).ts); // ts of the user_message that began this turn (or previous turn_end)
  return (made <= startMs && closed > startMs) || (made >= endMs - CLOCK_SLACK_MS * 4 && made < nextMs);
  ```
  The portfolio case it was written for ("I'll send my details" answered, then "send me your name") still fails, because that card closed at or before the start of the new turn.
- **H2. `options` fails open-ended asks (8 false fails: all 5 Sonnet and 3 Haiku portfolio runs).** The note now says "offer options only for real choices"; portfolio's only question is "What name and role should the portfolio show?", which has no options by design. Fix in `optionsCriterion`: score only questions whose title is a choice (`/\b(colou?r|palette|scheme|style|look|mood|theme|layout|which|prefer| or )\b/i`) and return `ok('options', 'n/a: every question was open-ended')` when there are none. Keep it failing for yoga-skip (colour scheme is a real choice): Haiku 0/3 there is a real miss.
- **H3. `has real content` needs 60 words; "ask rather than invent" leaves leaner pages (6 false fails: Sonnet cafe-late 2, 3, 4, 5 with 42 to 58 words; Haiku cafe-late 2, 3).** Pages show "coming soon" instead of invented copy, which is the behaviour we asked for. Fix in `landingInteraction` (`interactions-apps.ts`): take a `minWords` argument, 60 for bakery, portfolio and yoga-skip, 30 for cafe-late.
- **H4. Bakery simulator has no rule for an address/location question.** bakery-4: "What's the bakery's street address?" fell through to "anything else: second real option", with no options available it answered "Keep it warm and rustic, with a big hero photo." The agent then used `hero.jpg`, which does not exist, and the page failed `no console errors` (ERR_FILE_NOT_FOUND). So the `app` fail and part of the 4th question are a cascade. Fix: in the bakery rules add `{ name: 'address', when: { kind: 'question', text: ABOUT.where }, reply: { do: 'text', text: 'We are at 12 Baker Street, Lisbon, open Tue to Sun 7am to 3pm.' }, applied: /baker street|lisbon/ }` before the catch-all, and make the catch-all's text fallback content-neutral.
- **H5. `finish` counts a model's unparseable tool JSON as a refused finish (2 false fails: Sonnet todo-steps 1 and 4).** The result is `<tool_use_error>InputValidationError: mcp__console__finish was called with input that could not be parsed as JSON` (an unescaped quote in a long `outcome`). The console never refused anything and the model re-sent correctly. Fix in `classifyFinishRefusal` (`tx.ts`): classify results starting with `<tool_use_error>` as `slip`, report them in the detail, do not count them toward `finish`. Related note for the product: `outcome` is a long free-text field; a schema that allows `outcome` up to 300 characters would make this rarer.
- **H6 (carried over, now measured, reporting only).** `finish-clean` treats a refusal that the guard resolved as a failure. 9 Sonnet and 6 Haiku runs; every one ended clean. A counter `guard-caught` in the summary would separate "bounced once" from "ended dirty".

With H1 to H3 fixed the Sonnet request rows would read as in the "corrected" columns.

## 4. Failure analysis

`run id` = `<scenario>/<model>-<n>`. A = agent behaviour, H = harness (section 3).

### 4.1 Sonnet (39 runs, 22 red raw, 15 red corrected)

| run | criterion | what happened (decisive moment) | class |
|---|---|---|---|
| todo-steps 1 to 5 | `milestones-progressive` | Milestones set at t = 3 s, work and narration for 25 to 60 s, then a single `milestones {"completed":5}` just before `finish` (26, 43, 53, 62, 45 s). The agent says it works step by step ("Step 3: add and delete", "Add and delete work. Step 4: ticking todos done.") but calls the tool once. sonnet-1 admits it in the closing message: "I also didn't work step by step as you asked. I wrote all three files in one pass". The default note's sentence "Update it as each step finishes, not at the end" is not followed 5/5, though the round-3 variant with almost the same sentence passed 2/2. | A, repeated 5/5 |
| todo-steps 1, 4 | `finish` | Unparseable JSON in `outcome`, re-sent next call. | H5 |
| bakery 2, 3; portfolio 4, 5; cafe-late 3; tip 1; palette 1 | `finish-clean` | First `finish` refused for open milestones. Five were trailing non-work milestones: "Review and finish" (bakery-2), "Apply user answers and finish" (cafe-late-3), "Finish" (portfolio-5), "Review files", "Fix issues and finish" (tip-1), "Review files", "Verify behaviour", "Finish" (palette-1). Two never ticked anything (bakery-3: 5 open; portfolio-4: 4 open, `set` with `completed: 0`, then wrote everything and called `finish`). All recovered with `completed: n` then `finish`. | A, repeated 7x |
| cafe-late 3, 4, 5 | `finish-clean` | After the first two answers arrive the agent builds a page with placeholders and calls `finish` while the slow card (name and menu, answered at 39 s) is open: "Not yet answered: the cart name and the menu items". The guard refuses ("is still unanswered: end your turn and wait"), the agent waits, applies the answer, finishes. Without the guard: late answer lands on a finished agent (the round-2 bug). | A, repeated 3/5; guard works |
| bakery-4 | `few` | 4th question (street address) after choosing "Visit us" as the call to action; the agent says "I've used up my questions" after it. | A (real, single) |
| bakery-4 | `app` | `hero.jpg` referenced and missing, caused by the simulator's wrong answer. | H4 cascade |
| bakery 1, 4; yoga-skip-4; veto-1 | `ask-surfaced` | Status lines while a card was open. | H1 |
| portfolio 1 to 5 | `options` | Open-ended question. | H2 |
| cafe-late 2 to 5 | `app` | 42 to 58 words visible. | H3 |

Sonnet positives: 50/50 questions through `request`, 0 stalls, yoga-skip 5/5 (asks, skip, decides, no re-ask), veto 5/5 respected, dice 5/5 silent, spawn and messaging runs pass, portfolio now always asks one question (round 2: never).

### 4.2 Haiku (23 runs, 15 red raw, 12 red corrected)

| run | criterion | what happened | class |
|---|---|---|---|
| bakery 1, 2; cafe-late 1, 3; veto-2; yoga-skip-1 | `finish-clean` | A last milestone that cannot be completed by the agent: "Check the page in a browser", "Check page renders and works in a brows...", "Review the page in a browser-like check", "Verify page in browser", "Review page in browser and finish". `finish` refused 6 of 6. bakery-1 and yoga-skip-1 then never finished (see next row). | A, repeated 6x |
| bakery-1 | `ask-surfaced`, `finish-clean` | After the refused `finish` the agent ends its turn with the report and "Next steps: send me the real menu, prices, hours and address, and tell me where orders should go.", no card, no `finish`. This is round-3 H-B again, now a rare case: 1 of 23. Text: `I have not called finish because the "Check the page in a browser" milestone is still open.` | A |
| dice-1; cafe-late-2 | `finish` | Task done, last message a summary; no `finish` call (dice-1: "The dice roller is built ... I have not opened the page in a browser"). cafe-late-2 ended on "I'm still waiting on the location ... and menu prices" with the first card already answered. Was 8 of 24 in R3; the restored sentence cut it to 2 of 23 but did not remove it. | A |
| bakery-3; cafe-late-1 | `few` | 4 distinct questions (first wave of 3 + a follow-up "Remaining content"). R3: 9, 7, 4, 6, 4. | A (mild) |
| cafe-late-2 | `applied` | "Warm and friendly, a little rustic." not visible in the files; the agent had already written a warm brown style before the answer and never revisited it. | A (real) |
| yoga-skip 1, 2, 3 | `options` | Colour-scheme question asked as free text (3/3). Sonnet offered 4 options 5/5. A colour scheme is a real choice. | A, repeated 3/3 |
| cafe-late 2, 3 | `app` | Under 60 words. | H3 |
| todo-steps-1 | `app` | "mark a todo done" check fails: ticking does not work in the delivered page (it also had the slowest milestone ticks, 13/50/59/73 s). | A |
| portfolio 1 to 3 | `options` | Open-ended question. | H2 |

Haiku milestones: 3/3 progressive (ticks 28/37/45/56 s; 5/33/44/72 s; 13/50/59/73 s). The round-3 variant sentence restored in the default note is enough for Haiku. Haiku `tip`, `msg-peer`, `veto` (3/3 respected), `yoga-skip` skip handling 3/3 and `dice` silence 3/3 are green.

## 5. Variants (step 5)

Real behaviour failures that repeated at least twice on one criterion for one model:

| model | criterion | count | variant |
|---|---|---|---|
| Sonnet | `milestones-progressive` | 5/5 | `evals/variants/r4-sonnet.txt` (109 words) |
| Sonnet | `finish-clean` (trailing milestone / question open) | 7 + 3 | folded into the same variant (the milestone clause) |
| Haiku | `finish-clean` (unfinishable browser-check milestone) | 6 | `evals/variants/r4-haiku.txt` (106 words) |
| Haiku | `finish` never called | 2 | folded into the Haiku variant |

I drafted one variant per model because the failing criteria differ. Both start from the current note and change only the milestone and finish clauses: milestones are "for the work itself (never asking, reviewing or finishing)", and the tick rule is tied to an action. Sonnet: "After each step, call it with the new count before the next; never one call at the end." Haiku: "After each step is done, call it with the new count", and "When the last milestone is ticked, call `finish`, never with a question open."

| combo | default note | with variant | detail |
|---|---|---|---|
| Sonnet, todo-steps x3 | 0/5 | **3/3 all criteria green** | ticks at 7, 13, 25, 32, 38 s; 9, 14, 25, 47, 54 s; 7, 21, 42, 47, 55 s. Tokens 129k vs 104k (+24%, five extra tool calls). |
| Haiku, cafe-late x3 | 0/3 | **0/3** | `finish-clean` 1/3 (was 0/3), `finish` 2/3 (was 2/3), `few` 3/3 (was 2/3), `app` 2/3 (H3), **`options` 0/3 (was 2/3)**, `ask-surfaced` 2/3 (was 3/3; cafe-late-3 again ends on a report with no `finish`). |

Verdicts: the Sonnet variant fixes the milestone behaviour at a small token cost; it is not yet proven elsewhere (the "never asking, reviewing or finishing" clause should remove most of the 7 trailing-milestone refusals but was only exercised in todo-steps, where all milestones are work). The Haiku variant is not an improvement (one criterion up, one down, no run green): do not adopt. The cheap option "options for real choices" read by Haiku as "no options", visible in `options` 0/3. If Haiku remains an orchestrator, keep the current default note for it.

## 6. Recommendation

1. **Is Sonnet ready to freeze as the default orchestrator? Almost; not with the current note.** Evidence for: no stuck run in 39 (every run ended with an accepted `finish`), every question through `request` (50/50) and none stranded, 5/5 silent control, 5/5 vetoes respected, spawn and messaging unregressed, 95% requests after the harness fixes, 77k tokens per run. Evidence against freezing now: milestones 0/5 on the default note, and 9 of 39 runs bounce off the `finish` guard first. Before freezing: (a) adopt `r4-sonnet.txt` (or equivalent) and re-run todo-steps, bakery, portfolio and cafe-late x5 on Sonnet (the freeze standard is 5 per cell and the variant has only n=3); (b) fix H1 to H3 so the requests row is readable; (c) do the server change in point 2. The note is at its word limit (109 of 110), so any added sentence must replace one.
2. **Server change instead of more wording (small, Level 1).** Of the 15 refused first `finish` calls (9 Sonnet, 6 Haiku), 11 involve only open milestones: 11 trailing items that are not work ("Review", "Finish", "Check in a browser", "Apply answers and finish") or never ticked (bakery-3, portfolio-4); 4 involve an open question (Sonnet cafe-late 3, 4, 5, Haiku cafe-late-3). When `finish` is called, nothing is running, no question is open and only milestones are open, mark them done with a journal line instead of refusing. Keep refusing for open questions and running subagents (the 4 cafe-late refusals are the guard doing real work: the agent would otherwise end with the user's late answer unread). This removes the 11 milestone-only refusals (11 of the 15 `finish-clean` failures) with no prompt words.
3. **Is a Stop hook (Step C) needed? Not for Sonnet.** Sonnet never ended a run without `finish` (0 of 39) and never stranded an ask. The one pattern a hook would catch is Haiku's "turn ended, no `finish`, no open card, nothing running" (3 of 23: dice-1, cafe-late-2, bakery-1), and for exactly that case a single line would do: `If your task is done call finish; if you need the user, call request.` I recommend not building it unless Haiku stays a supported orchestrator; if built, scope it to that condition and measure the firing rate on Haiku only. A hook cannot fix progressive milestone ticks (it fires at the end), so that stays a wording or TodoWrite matter.
4. **Should Haiku stay offered as an orchestrator? Offered but not default, labelled as the cheaper/weaker choice, or remove if the options list should stay short.** It improved (never-finish 8 to 2, bakery questions 6.7 to 3.0, milestones 1/3 to 3/3) but still fails the requests (67% corrected), finish (91%) and finish-clean (65%) gates, uses 2.2x Sonnet's tokens per run (170k vs 77k, which on a Max plan is the real cost), and the wording variant did not help. Its role in the research stays as worker (spawned tip/palette/pomodoro workers all passed).
5. **Harness work before the next round:** H1 (race), H2 (options for open questions), H3 (word floor), H4 (bakery address rule), H5 (tool-input slips), H6 (guard-caught counter). H1 to H3 alone turn 7 of the 22 raw Sonnet red runs green (bakery-1, portfolio-1 to 3, yoga-skip-4, veto-1, cafe-late-2).

## 7. Files

`C:\agent-console\docs\evals\round4-haiku-sonnet.md`, `C:\agent-console\evals\variants\r4-sonnet.txt`, `C:\agent-console\evals\variants\r4-haiku.txt`. Scratch scripts (aggregation, timelines, guard): `C:\agent-console\evals\.runs\r4-guard.cjs`, `r4-run.sh`, `r4-all.sh`; analysis helpers in the session scratchpad.
