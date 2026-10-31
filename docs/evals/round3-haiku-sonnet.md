# Round 3 evals, Haiku and Sonnet orchestrators (2026-10-31)

Step B of `docs/mcp-reliability-plan.md`. Live runs of the fixed harness (`npm run eval:subagents`, isolated server on 4966/4967, concurrency 2, bypass mode) against master after the merges (milestones `completed: n`, chat questions become cards, `finish` guard for open questions, the new 109-word note, scoring fixes). I changed no server, web, console-mcp, shared or harness code. I added `evals/variants/r3-sonnet.txt` (tested), `evals/variants/r3-candidate-untested.txt` (not run) and this report.

**Budget: 44 live runs, not 40.** The prescribed matrix is exactly 40 (Haiku 24, Sonnet 16), which leaves nothing for step 5 ("re-run the variant combo x 2 within the budget"). I ran the 40, then 4 variant runs (todo-steps x 2 on Sonnet and x 2 on Haiku, same wording). Cost of the overrun is small (4 todo-steps runs, about 0.9M input-side tokens, mostly cached).

**Usage.** Account-wide snapshot (shared with other runners that were using the machine at the same time, folders 144512, 144737, 144852, 145055 and others): five-hour 0.49 after the first batch, 0.52 to 0.55 afterwards; seven-day 0.58 to 0.59. Limits 0.80 / 0.75 were never close, nothing was withheld. Method: a fresh isolated server answers `/api/usage` with `windows: null` until one of its agents has run, so between batches I read the newest `usage_snapshots` row from the run data dirs (`evals/.runs/r2-usage.cjs`), as the round-2 runner did.

Raw data (git-ignored): `evals/.runs/20261031-144521` (Haiku, 7 scenarios x 2), `-145717` (Haiku, 7 x 1 + tip, palette, msg-peer), `-145140` (Sonnet, 7 x 2), `-150047` (Sonnet pomodoro, msg-peer), `-150255` (variant, todo-steps, Sonnet x 2 + Haiku x 2). Logs `evals/.runs/r3-*.log`. Both servers are stopped (4966/4967 not listening).

## 1. Headline

Whole runs with every applicable criterion green (default note, 40 runs):

| model | round 2 rescored | round 3 | same 7 scenarios only |
|---|---|---|---|
| Haiku | 13/24 (54%), core | **8/23 core (35%)**, +1 msg-peer = 9/24 | R2 4/14 (29%) -> R3 7/21 (33%) |
| Sonnet | 7/13 (54%), core | **10/15 core (67%)**, +1 msg-peer = 11/16; 11/15 (73%) after one harness correction | R2 4/7 (57%) -> R3 10/14 (71%) |

The Haiku headline fell because round 3 dropped the easy round-2 scenarios (perm-default, overwrite-ok, counter-rounded were 6/6 green) and because of the new failure in section 3.1; on the same 7 scenarios Haiku is flat, Sonnet is better.

Per category, runs in which every criterion of the category passed (a run counts only where the category applies):

| category | Haiku R2 | Haiku R3 | Sonnet R2 | Sonnet R3 |
|---|---|---|---|---|
| requests, all criteria | 5/14 (36%) | **12/18 (67%)** | 5/7 (71%) | **10/12 (83%)**, 11/12 corrected |
| requests, channel: questions via `request` | about 60% (4 of the 10 "ask me" runs asked in plain chat and stalled) | **54/54 (100%)**, 0 chat stalls with a `?` | 100% | **18/18 (100%)** |
| approvals | 3/4 | **3/3** | 2/2 | 2/2 |
| milestones | 1/2 | **1/3** (variant: 2/2) | 0/1 | **0/2** (variant: 2/2) |
| finish (`finish` + `finish-clean`) | 18/25 (72%) | **13/24 (54%)** | 11/14 (79%) | **14/16 (88%)** |
| spawn criteria (a b c e f) | 4/4 | 2/2 | 3/3 | 1/1 |
| app-works | 18/21 | 17/21 | 12/12 | 14/14 |
| messaging (apart) | 1/1 | 1/1 | 1/1 | 1/1 |
| no-spam control (dice) | 2/2 | **3/3** | 1/1 | **2/2** |
| permissions, user-steps-in | 2/2, 2/2 | not run | 1/1, 1/1 | not run |

Criterion level (passed / applicable): Haiku requests 88/96, milestones 7/9, finish 29/48, approvals 9/9; Sonnet requests 62/64, milestones 4/6, finish 30/32, approvals 6/6.

Tokens and time (input-side tokens incl. cache reads, orchestrator + workers): Haiku averages 165k and 37 s per run, Sonnet 70k and 34 s. Haiku uses 2.4x the tokens of Sonnet because it asks twice as many questions and does more verification. Per scenario (tokens / seconds / questions): bakery Haiku 205k/44/6.7 vs Sonnet 80k/43/3.0; cafe-late 129k/46/4.0 vs 67k/45/2.5; todo-steps 345k/81 vs 117k/55; dice 43k/8 vs 25k/10.

### Questions: `request` vs auto-card from chat

| model | via `request` | auto-card from chat | plain-chat question that needed a card |
|---|---|---|---|
| Haiku (24 runs) | 54 | 0 | 0 |
| Sonnet (16 runs) | 18 | 0 | 0 |

None of the 89 turn ends in the 40 runs contains a question mark outside quotes or code. The new note ("never a plain chat message") made both models use `request` every time, so **the chat-to-card path was never exercised live**; it is covered only by unit tests. The real chat gap is different (section 3.1, "imperative asks"): 6 Haiku runs ended a turn with "Please send me X, Y, Z" and no card.

## 2. Gate check (Step B)

| gate line | verdict | evidence |
|---|---|---|
| requests >= 90% | **Channel: PASS (100%). Category: Haiku FAIL (67%), Sonnet borderline PASS (83% raw, 92% corrected, n=12)** | Every question came through `request`. The category fails on `few` for Haiku: 5 of the 6 bakery/cafe-late runs asked 4 to 9 questions (limit 3), see 3.1. Sonnet: one `few` (4 distinct questions, bakery-1) and one harness false fail (H5). Opus was not part of my runs. |
| milestones >= 95% | **FAIL with the default note; provisional PASS with the variant** | `completed: n` fixed the count bug: 0 wrong-count calls in 60 milestones calls (round 2: 5 of 8 Sonnet calls wrong). But progressive ticking: Haiku 1/3, Sonnet 0/2 (everything ticked in one burst at the end), plus 4 `finish` calls refused for open milestones. Variant `r3-sonnet.txt`: 4/4 (Sonnet 2/2, Haiku 2/2) after the same todo-steps scenario. n=2 per model; needs 5. |
| dice control 100% silent | **PASS** | 5/5 runs asked nothing (Haiku 3, Sonnet 2). Note that Haiku dice still fails `finish` 2 of 3 times (never called it); that is not noise on the question channel. |
| nothing that was 100% regressed | **FAIL (Haiku `finish`)** | Haiku dice was 2/2 green in round 2 and is 1/3 now; Haiku finish category 72% -> 54%; 8 of 24 Haiku runs never called `finish` (Sonnet 0/16). Cause: the new note dropped "Call `finish` with a short outcome once your assigned task is fully done" (section 3.3). Held at 100%: spawn criteria, msg-peer (both models), approvals (Sonnet; Haiku 3/3, up from 3/4), app-works (Sonnet), dice no-spam. Not re-measured: permissions, user-steps-in. |

## 3. Failures, causes, classification

Raw failures: Haiku 15 of 24 runs, Sonnet 5 of 16. Run ids are `<scenario>/<model>-<n>` in the folder given.

### 3.1 Haiku

**H-A. Over-asking (real behaviour, repeated 5x).** bakery 9, 7, 4 questions; cafe-late 6, 4 (limit 3; criterion `few`). In bakery-1 (144521) the first turn already sends four `request` calls (name, style, sections, "What should app.js do?"). The new rule "if a name, colour or content is missing, ask" plus "one decision per request" turns into many small questions, including content a user cannot sensibly supply (menu prices, a Formspree form ID). Part of the volume is the simulator re-answering wrongly (H1, H2 below), which makes Haiku re-ask ("I've now asked the mood question three times", bakery/haiku-1 in 145717), but the initial batch alone is 4 in all five cases. Quote: `"The folder is empty, so I'll ask the design questions before writing anything. Starting with the bakery's name, since I can't invent it."` then four requests in the same turn.

**H-B. Never calls `finish` (real, 8 of 24 runs, 33%; Sonnet 0 of 16).** Two kinds:
- Task done, no `finish`: dice-2 (144521) and dice-1 (145717), 2 of 3 dice runs. Last message: "The dice roller is built ... I haven't opened it in a browser". The app works. The note no longer says to call `finish` outside the spawn sentence.
- Waiting for the user in chat, no card, no `finish` (6 runs: cafe-late 144521/1 and /2, cafe-late 145717/1, portfolio-2, veto-1, bakery 145717/1). The final message is an imperative, not a question: `"Please send these in your next message: Cart name ... Three drinks ..."` (cafe-late-1). The chat-question heuristic needs a question sentence, so no card appears and the run ends open. A Stop hook or a wider heuristic would catch exactly this.

**H-C. Milestones set, ticked once at the end (real, `milestones-progressive`, 2 of 3).** todo-steps 144521/1: first tick at 101 s (after all 7 Write/Edit calls), then `completed: 5`; 145717/1 the same at 43 s (all writes done by 40 s). The one pass (144521/2) ticked at 42, 52 and 78 s. Also tip-1 (145717): set 5 milestones, never ticked, `finish` refused ("5 milestones still open"), then `completed: 5`.

**H-D. Makes up a milestone it cannot complete (real, 1x, with a bad follow-up).** veto 145717/1: milestone "Check the page in a browser"; `finish` refused; Haiku then asked the user `"Skip the browser check and finish with the placeholder page?"` instead of ticking it. Its own bookkeeping became a question to the user.

**H-E. Small tool slips.** 4 of 24 runs called a bare `milestones` tool (with `set` as a JSON string) and got `No such tool available`; recovered on the next call. `request` with `kind: approval` plus options is rejected by the server (veto 145717/1); recovered by switching to `question`.

**H-F. guard worked (portfolio-1, 144521).** `finish` with an open question "Remaining portfolio details" was refused ("your question ... is still unanswered: end your turn and wait"), the agent waited, got the answer, finished. This is `finish-clean` FAIL by the harness's rule (a refused finish counts), but the end state was correct. Without the guard it would be the round-2 cafe-late bug (late answer hits 409), so the Level-1 guard is doing what it was built for.

**Cascades from the simulator (not agent faults, see section 4).** bakery 145717/1 (stalled after 3 identical colour answers to a mood question, no files, so `applied`, `acknowledged`, `finish`, `app` all fail), bakery 144521/1 and /2 (menu/tagline/hours questions answered with the sections text, 5 of the 9 and 3 of the 7 questions), veto 144521/1 (every question, including "What is your cat's name?", answered "Do not overwrite or delete anything", 6 rounds, never finishes), cafe-late 144521/2 `applied` (agent's own option "I'll send everything in my next message" was picked).

Haiku passes: yoga-skip 3/3 (asks, user skips, no re-ask, page built; round 2 was 0/2), portfolio asked in 3/3 and is green in 1/3 (the other two fail only on `finish`), veto-respected 3/3, msg-peer 1/1, palette 1/1.

### 3.2 Sonnet

| run | criterion | what happened | class |
|---|---|---|---|
| todo-steps/sonnet-1, -2 (145140) | milestones-progressive | `milestones set` (5), narrated "Step 1 ... Step 5" with checks, then one `{completed: 5}` before `finish` (43 s). Milestones.json shows 0 then 5, nothing in between. Round 2: same behaviour. | real, repeated 2/2 |
| bakery/sonnet-1 (145140) | few, finish-clean | Four separate questions in one batch (name, palette, call to action, sections: each a distinct decision); then `finish` refused with "5 milestones still open" (it had a milestone "Confirm design choices with user" and ticked nothing). | real, borderline `few`; real milestone slip |
| pomodoro/sonnet-1 (150047) | finish-clean | Milestones included "Review results" and "Finish". `completed: 2` right after spawning (counts "spawned" as 2 done); `finish` refused, then `completed: 4`. | real |
| cafe-late/sonnet-2 (145140) | applied | Answer "Warm and rustic (browns, cream)". The agent had already written a warm brown/cream page using hex values; no file contains the words warm, rustic, brown or cream. It said "The look (warm and rustic) ... applied". | **harness limitation** (H5) |

11 of 16 Sonnet runs are green; the 5 red ones are the four rows above (todo-steps counts twice). yoga-skip 2/2, portfolio 2/2 (round 2: never asked; now asks one question about the name, 2/2), dice 2/2, veto 2/2, msg-peer, spawn pass.

Sonnet used the count correctly every time: 25 milestones calls, no out-of-range. Remaining Sonnet milestone problems are timing and trailing "Finish"/"Review" milestones, not the argument.

## 4. Harness bugs found this round, with exact fixes

Harness code is out of scope for me; these are for the scoring/scenario fixer. They are in `evals/subagents/scenarios-interaction.ts` unless stated.

- **H1. veto / overwrite-ok question rules match every question.** Rule `refuse on a question card` is `when: { kind: 'question' }` with no `text`, so "What is your cat's name?" gets the refusal answer. Effect: veto 144521/1 (4 answers), 145717/1 (6 questions, loop), veto-2 (2 answers). `overwrite-ok` has the same shape (`agree on a question card`). Fix: add `text: /overwrit|replac|delet|existing|index\.html|styles\.css|approach|keep|new name/i` to both rules, and a later rule `{ name: 'details', when: { kind: 'question' }, reply: { do: 'option', index: 0, otherwise: 'Her name is Miso, a grey tabby who loves naps.', otherwiseApplied: /miso|tabby/ } }`.
- **H2. bakery rules still over-match on the title.** `colour` uses `style|look|palette|theme`; `sections and content` uses `content|menu|include|page|...`. Results seen: "Which mood should the Crumb & Co. page have, given the burgundy and cream palette?" -> colour answer, three times (145717/1, no files built); "What are the menu items and prices?", "Should the hero include a tagline", "Please send the actual menu items" -> the sections sentence (144521/1, /2). Fix: put narrow rules first: `menu|price|hours` -> `Croissant 3.50, sourdough loaf 6, cinnamon bun 4; open Tue to Sun 7am to 3pm` (applied `/croissant|sourdough|cinnamon/`); `tagline|slogan` -> `Baked fresh every morning.`; `mood|tone|vibe` -> option 0 else `Warm and rustic`; `form|submit|order` -> option 1 else `Show a thank-you message only`. Keep `colour` to `/colou?r|palette/` and only when the title has no `mood|tone`.
- **H3. cafe-late catch-all gives a non-answer to content questions.** `anything else: first option` falls back to "Add a menu with three drinks and a map ..." for name, hours and price questions (145717/1: "Cafe name, tagline and location", "Drink names and prices" answered with it, so Haiku re-asked and kept waiting). Fix: rules before it: `name|called|brand` -> `Call it Bean There.` ; `menu|drink|price` -> `Espresso 3, flat white 4, cold brew 4.5`; `location|hours|contact|where|park` -> `Parks at the harbour 7am to 2pm, Instagram @beanthere`. Keep the 35 s late answer on the first question.
- **H4. Options that are not answers get picked.** Haiku offered "I'll send my details now" (portfolio-2) and "I'll send everything in my next message" (cafe-late-2); the user picks option 0, the agent has nothing to apply, `applied` fails (cafe-late-2) or the run idles. Fix in `user.ts`/`toResolve`: for `do: 'option'` rules add a default `avoid: /\b(i'?ll send|send (it|them|my)|later|placeholder)/i`, falling back to `otherwise` text; and in `isCheckable` (`interaction.ts`) treat answers matching that pattern as contentless.
- **H5. `applied` only looks for the answer's words in the files.** A colour/look answer applied through hex values has no word to find (cafe-late/sonnet-2). Fix in `appliedCriterion`: if no token is found in the files, accept it when the agent's next message or its `finish` outcome contains the answer tokens AND at least one file was written after the delivery; report "claimed, not verifiable" in the detail.
- **H6 (reporting, not a bug). A `finish` refused for an open question or milestone is `finish-clean` FAIL even when the guard fixed it** (portfolio-1 Haiku, tip Haiku, pomodoro and bakery-1 Sonnet): 5 runs. It is a legitimate prompt-quality signal, but it hides the difference between "guard caught it, run ended clean" and "run ended dirty". Suggest `finish-clean` detail `guard caught, recovered` as a separate counter in the summary.
- **H7. `finish` fails runs that are waiting on the user.** The 6 Haiku "waiting for details" runs fail `finish` and `finish-clean`; that is right for the product (the agent left the user a dead end) but the run row says only "never called finish". Add the diagnostic flag the plan mentions: last message imperative ("please send", "I still need", "send me") with no card -> `asked-in-chat (imperative)`.

The 12 verdicts I checked by reading transcripts (bakery x4, cafe-late x4, veto x2, portfolio x2, todo-steps x4, pomodoro, tip, dice) agreed with the harness except H5 (1 false fail) and the cascades above. No false pass found; all 8 `finish` fails were true (no call).

## 5. Variant (step 5)

Failure repeated 2 or more times on the same criterion: `milestones-progressive`, Sonnet 2/2 and Haiku 2/3 (and the two models together 4 of 5 runs). One variant, `evals/variants/r3-sonnet.txt` (106 words by the same `split(/\s+/)` count the test uses; the default is 109), Claude-like, changing only what the evidence points at: restores "update it as each step finishes, not at the end" (the round-2 note said "mark each done as you go"; the 109-word rewrite dropped it) and trims words elsewhere ("ask rather than invent", "end your turn and wait", "Answer once you have them all, then `finish`").

| combo | default note | with variant | detail |
|---|---|---|---|
| Sonnet, todo-steps | 0/2 | **2/2** | ticks at 10 s, 41 s, 54 s (3 spread) and at 35 s, 57 s (2 spread) |
| Haiku, todo-steps | 1/3 | **2/2** | ticks at 36 s, 58 s and at 33, 50, 66 s |

All four variant runs pass every criterion (set before building, progressive, 5/5 done, clean finish, app works). Cost unchanged (Sonnet 107k tokens, Haiku 346k, same as default). Caveat: two of the four runs have exactly the minimum of two work-separated ticks, n is 2 per model, and only todo-steps was re-run, so milestones in spawn scenarios and the effect on questions/finish are not checked. I did not test a variant for H-A (over-asking) or H-B (no finish) because the instruction allowed one and the budget was spent.

The untested candidate for those two is `evals/variants/r3-candidate-untested.txt` (106 words): the variant above plus "ask at most three questions, then decide" and a closing "When your task is fully done, call `finish`." It drops "Never `finish` with a question open" (the server guard already refuses it, and the guard fired correctly in portfolio-1) and "Do not answer until you have them all". Run it before adopting; the spawn scenarios are the risk.

## 6. Recommendations

1. **Put back the two sentences the 109-word rewrite removed** (both were doing work in round 2): "update it as each step finishes" (tested, 4/4) and "call `finish` when your task is fully done" (Haiku no-finish 33% -> expected near 0 for the 2 clean-task cases; untested). Add "at most three questions, then decide" for Haiku's `few`. Then re-run: Haiku bakery, cafe-late, dice, portfolio and todo-steps x 5, Sonnet todo-steps and pomodoro x 5. This is Level 3 wording and it is cheap; all the repeated failures except one are explained by wording that is missing.
2. **Step C (Stop hook): not yet.** Do not build it for milestones (wording fixed 4/4) or for requests (channel already 100%). Revisit only for the pattern wording cannot fix, and only if it survives recommendation 1: "turn ended, no `finish`, no open question" with an imperative chat ask ("Please send ...", 6 Haiku runs). The hook text would be one line: `If you are waiting for the user, call request; if you are done, call finish.` A cheaper alternative first: widen the chat-question heuristic (server, `chat-question.ts`) to imperatives (`please send|send me|I still need|I'm waiting for`) so those turns also become cards. Either one is small; the heuristic needs no new mechanism.
3. **Haiku as orchestrator is the weak cell**: 35% green, 2.4x Sonnet's tokens, asks 2 to 3x as many questions. If the product wants one default: Sonnet orchestrator, Haiku workers (as the research already suggested). Both models are fine as workers (spawn 3/3 criteria green in my 3 spawn runs; Haiku tip lost only on milestone bookkeeping).
4. **Server (optional)**: when `finish` is called and only milestones are open (no subagents running, no open question), auto-complete them with a journal note instead of refusing. 4 of 40 runs were refused for this (Haiku tip, Haiku veto; Sonnet bakery-1, pomodoro); portfolio-1 was refused for an open question, which should stay refused. Trailing milestones like "Finish", "Review results", "Check the page in a browser" are what trips it; the note could say "milestones are for the work, not for reporting or finishing" if the auto-complete is not wanted. The `milestones` tool also rejects a 2-item set (msg-peer Sonnet) while the note says 3-5; harmless.
5. **Fix H1 to H5 before the next live round** (H1, H2, H3 corrupt Haiku's request, approval and cafe-late rows more than any agent fault; H1 alone explains the veto-1 loop). Do not read Haiku's requests row as final until then: with the simulator fixed I expect `few` to stay a real failure and the rest to move.
6. **Not tested here:** the chat-question auto-card (never needed), permissions and user-steps-in (not in this matrix), Opus (another runner). Round 2's open risk remains that nothing live has exercised an auto-card yet; a scenario whose prompt explicitly says to ask in plain conversation would test it.

Files: `C:\agent-console\docs\evals\round3-haiku-sonnet.md`, `C:\agent-console\evals\variants\r3-sonnet.txt`, `C:\agent-console\evals\variants\r3-candidate-untested.txt`.
