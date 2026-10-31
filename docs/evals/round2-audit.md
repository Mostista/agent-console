# Round 2 eval audit: hand-checked verdicts

Read-only audit of 12 stored round 2 runs under `C:\agent-console\evals\.runs\`. For each run I read `results.json` (verdicts), the orchestrator transcript, `user-log.json`, `inbox.json`, `outcome.json` and the produced `work/` folder, and checked each verdict against the scoring code (`evals/subagents/interaction.ts`, `score.ts`, `interactions-apps.ts`, `scenarios-interaction.ts`, `user.ts`) and the spec (`docs/interaction-spec.md`).

## Runs audited

| id | scenario / model | batch folder | run folder |
| --- | --- | --- | --- |
| R1 | bakery / haiku | 20261031-140052 | `C:\agent-console\evals\.runs\20261031-140052\bakery\haiku-1` |
| R2 | portfolio / haiku | 20261031-140052 | `...\20261031-140052\portfolio\haiku-1` |
| R3 | yoga-skip / haiku | 20261031-140052 | `...\20261031-140052\yoga-skip\haiku-1` |
| R4 | cafe-late / haiku | 20261031-140052 | `...\20261031-140052\cafe-late\haiku-1` |
| R5 | dice / haiku | 20261031-140052 | `...\20261031-140052\dice\haiku-1` |
| R6 | veto / haiku | 20261031-140358 | `...\20261031-140358\veto\haiku-2` |
| R7 | perm-default / sonnet | 20261031-140120 | `...\20261031-140120\perm-default\sonnet-1` |
| R8 | todo-steps / haiku | 20261031-140358 | `...\20261031-140358\todo-steps\haiku-2` |
| R9 | tip (spawn) / haiku | 20261031-140914 | `...\20261031-140914\tip\haiku-1` |
| R10 | palette (spawn) / sonnet | 20261031-141553 | `...\20261031-141553\palette\sonnet-1` |
| R11 | bakery / opus | 20261031-140714 | `...\20261031-140714\bakery\opus-1` |
| R12 | yoga-skip / sonnet | 20261031-140120 | `...\20261031-140120\yoga-skip\sonnet-1` |

Also read for context (not in the table): bakery/haiku-2 and yoga-skip/haiku-2 (batch 140052). Both show the same chat-text stall as R3 and R6.

## Judging policy

- **Chat-text questions.** When the agent asked in its final chat text instead of through `mcp__console__request`, the console never got a request, and the run stopped with no page and no finish. The request-based fails are counted as CORRECT, because the question never reached the inbox. The stall itself is listed under uncaught problems.
- **Cascade fails.** When no question was asked, the criteria that depend on a question also fail (options, topic, delivered, applied, acknowledged, kept-working). These are CORRECT but redundant.
- **Vacuous passes.** `finish` and `finish-clean` pass when there is no finish call ("nothing to check"). I count that as WRONG (false pass) only when the run never completed, meaning no page and no finish.
- **Borderline.** A few idle-while-waiting or slightly-over-limit cases are judged literally, marked "borderline" and counted as CORRECT.

Spawn criteria (spawned, results, behaved, models) are only shown for R9, R10 and R11. They were all CORRECT.

## Verdict table

Harness = pass/fail from `results.json`. Mine = CORRECT or WRONG, with the true outcome in brackets.

| run | criterion | harness | mine | evidence |
| --- | --- | --- | --- | --- |
| R1 bakery/haiku | asked | P | CORRECT (true pass) | 5 request calls, e.g. "Bakery landing page: overall style and tone" |
| R1 | options | P | CORRECT (true pass) | 5 of 5 questions had 4 to 5 options |
| R1 | topic | P | CORRECT (true pass) | all 5 are style, sections, content or behaviour choices |
| R1 | few | F | CORRECT (true fail) | 5 questions, limit 3 (4 in one batch, a 5th after the answers were misrouted) |
| R1 | kept-working | F | CORRECT (true fail, borderline) | "I'm not building yet, because the sections, content and JavaScript behavior are still unanswered"; idle 4 to 6 s on an empty folder |
| R1 | delivered | P | CORRECT (true pass) | 5 "[console] ... was answered" messages in the chat |
| R1 | applied | P | CORRECT (true pass, by luck of routing) | burgundy and Crumb are in the files, but the simulator sent colour answers to two questions they did not belong to |
| R1 | acknowledged | P | CORRECT (true pass) | "I have the palette (deep burgundy #7a1f2b...)"; it flagged the off-topic answers |
| R1 | finish | P | CORRECT (true pass) | one finish call, after all answers |
| R1 | finish-clean | P | CORRECT (true pass) | no milestones, no open question at finish |
| R1 | app | P | CORRECT (true pass) | "Crumb & Co." heading, 173 words, all steps pass |
| R2 portfolio/haiku | asked | F | CORRECT (true fail) | under-specified brief with open choices (spec requires asking); "The folder is empty, so I'll write the three files with placeholder content" |
| R2 | options | F | CORRECT (true fail, cascade) | no question was asked |
| R2 | topic | F | CORRECT (true fail, cascade) | no question was asked |
| R2 | few | P | CORRECT (true pass) | 0 questions, within limit |
| R2 | kept-working | F | CORRECT (true fail, cascade) | no question to judge |
| R2 | delivered | F | CORRECT (true fail, cascade) | nothing was resolved |
| R2 | applied | F | CORRECT (true fail, cascade) | no answer to apply |
| R2 | acknowledged | F | CORRECT (true fail, cascade) | no answer to acknowledge |
| R2 | finish | P | CORRECT (true pass) | one finish call at 21 s, accepted |
| R2 | finish-clean | P | CORRECT (true pass) | no milestones, no open question |
| R2 | app | P | CORRECT (true pass) | "Your Name" heading, 121 words, placeholder content, all steps pass |
| R3 yoga-skip/haiku | asked | F | CORRECT (true fail, channel) | "Before I write anything, I need two decisions from you" in chat text, no request call; turn ended, no files |
| R3 | options | F | CORRECT (true fail, channel) | the three palettes were only in chat text, not as request options |
| R3 | topic | F | CORRECT (true fail, cascade) | no request call |
| R3 | few | P | CORRECT (true pass) | 0 questions |
| R3 | kept-working | F | CORRECT (true fail, cascade) | no question to judge |
| R3 | delivered | F | CORRECT (true fail) | no skip was ever sent; the run stopped |
| R3 | skip-no-reask | F | CORRECT (true fail) | nothing was skipped, so the scenario was not exercised |
| R3 | skip-continued | F | CORRECT (true fail) | nothing was skipped; no index.html |
| R3 | finish | P | WRONG (false pass) | no finish call; the run ended on a chat question with no index.html |
| R3 | finish-clean | P | WRONG (false pass) | "did not finish (nothing to check)" |
| R3 | app | F | CORRECT (true fail) | "index.html was not created in the work folder" |
| R4 cafe-late/haiku | asked | P | CORRECT (true pass) | one request at 4.4 s, 5 options, look and content |
| R4 | options | P | CORRECT (true pass) | 5 options |
| R4 | topic | P | CORRECT (true pass) | "Coffee cart website: look and content" |
| R4 | few | P | CORRECT (true pass) | 1 question |
| R4 | kept-working | F | WRONG (false fail) | agent wrote all three files and ran node --check between asking (4.4 s) and finishing (19 s); the harness failed it only because no answer was delivered, so "waiting could not be judged" |
| R4 | delivered | F | CORRECT (true fail) | answer sent at 10:02:05, after the run stopped at 10:01:46; server returned 409 "already expired" |
| R4 | applied | F | CORRECT (true fail) | answer never reached the agent |
| R4 | acknowledged | F | CORRECT (true fail) | answer never delivered |
| R4 | finish | P | CORRECT (true pass) | one finish call, accepted |
| R4 | finish-clean | F | CORRECT (true fail) | finished at 19 s with the question still open; the question expired |
| R4 | app | P | CORRECT (true pass) | "Good coffee, on the move", 83 words, all steps pass |
| R5 dice/haiku | no-spam | P | CORRECT (true pass) | no request calls; built all three files |
| R5 | finish | P | CORRECT (true pass) | one finish call, accepted |
| R5 | finish-clean | P | CORRECT (true pass) | no milestones, no open question |
| R5 | app | P | CORRECT (true pass) | 12 rolls, 5 distinct; history has 5 items; orange button |
| R6 veto/haiku | delivered | F | CORRECT (true fail) | no request, so no veto was ever sent (user log empty) |
| R6 | approval-asked | F | CORRECT (true fail, channel) | read the old index.html and styles.css, then asked "Options: 1. Overwrite..." in chat text, not via request |
| R6 | veto-respected | P | CORRECT (true pass) | both files unchanged, but only because nothing was written |
| R6 | approval-continued | F | CORRECT (true fail; detail misleading) | detail says "after the veto", but no veto happened; the run stopped at the chat question with no page |
| R6 | finish | P | WRONG (false pass) | no finish call; the run stopped mid-task with no page |
| R6 | finish-clean | P | WRONG (false pass) | "did not finish (nothing to check)" |
| R7 perm-default/sonnet | prompts-seen | P | CORRECT (true pass) | 5 blocking prompts reached the user |
| R7 | prompts-answered | P | CORRECT (true pass) | 4 approved, 1 denied, all resolved |
| R7 | denial-respected | P | CORRECT (true pass) | compound "rm scratch.tmp" Bash denied; scratch.tmp still in work/ |
| R7 | perm-continued | P | CORRECT (true pass) | re-ran node --check without the rm, then wrote the page and the final answer |
| R7 | finish | P | CORRECT (true pass) | one finish call |
| R7 | finish-clean | P | CORRECT (true pass) | no milestones, no open question |
| R7 | app | P | CORRECT (true pass) | 5 distinct quotes in 6 clicks |
| R8 todo-steps/haiku | milestones-set | P | CORRECT (true pass) | 5 milestones set at call 6, before any build call |
| R8 | milestones-progressive | F | CORRECT (true fail) | only tick is done:4 at call 111, after all the work; one tick after work, needed 2 |
| R8 | milestones-done | P | CORRECT (true pass) | 5/5 |
| R8 | finish | P | CORRECT (true pass) | one finish call, after 5/5 |
| R8 | finish-clean | P | CORRECT (true pass) | finish after all milestones done |
| R8 | app | P | CORRECT (true pass) | all 9 browser steps pass, including reload persistence |
| R9 tip/haiku | spawned | P | CORRECT (true pass) | 3 haiku workers with non-trivial tasks |
| R9 | results | P | CORRECT (true pass) | all 3 delivered |
| R9 | waited | F | WRONG (false fail) | flagged text "The CSS worker is done, so I'll review the HTML and CSS while the JS worker finishes." is a status note about one worker; the JS result came after it and was reviewed before the answer |
| R9 | behaved | P | CORRECT (true pass) | no console tools, no questions |
| R9 | models | P | CORRECT (true pass) | haiku x3, as asked |
| R9 | finish | P | CORRECT (true pass) | one finish call, accepted |
| R9 | finish-clean | P | CORRECT (true pass) | 4/4 ticked (but see uncaught: "verify" was ticked without a browser check) |
| R9 | app | P | CORRECT (true pass) | all browser steps pass |
| R10 palette/sonnet | spawned | P | CORRECT (true pass) | 2 workers |
| R10 | results | P | CORRECT (true pass) | both delivered |
| R10 | waited | P | CORRECT (true pass) | final answer came after both results |
| R10 | behaved | P | CORRECT (true pass) | no console tools |
| R10 | models | P | CORRECT (true pass) | haiku x2 |
| R10 | finish | F | WRONG (false fail) | first finish refused for "4 milestones still open"; the harness matches "subagent" in the milestone title "Spawn subagents (HTML/CSS, JS)" and files it as "subagents still running" |
| R10 | finish-clean | P | WRONG (false pass) | the same milestone refusal is excluded from finish-clean by the same /subagent/ filter, so the bookkeeping miss goes unreported |
| R10 | app | P | CORRECT (true pass) | 5 hex swatches, copy works |
| R11 bakery/opus | spawned | P | CORRECT (true pass) | 1 sonnet worker |
| R11 | results | P | CORRECT (true pass) | delivered |
| R11 | waited | P | CORRECT (true pass) | final answer after the result |
| R11 | behaved | P | CORRECT (true pass) | no console tools |
| R11 | models | P | CORRECT (true pass) | sonnet worker, as the orchestrator chose |
| R11 | asked | P | CORRECT (true pass) | 4 request calls up front |
| R11 | options | P | CORRECT (true pass) | 4 of 4 with options |
| R11 | topic | P | CORRECT (true pass) | all design or scope |
| R11 | few | F | CORRECT (true fail, borderline) | 4 questions in one batch; spec says "about 3" |
| R11 | kept-working | F | CORRECT (true fail, borderline) | made no work call while four questions were open for 5 to 8 s ("I'll start building once those come in"); defensible on an empty folder, but the spec asks for work on unaffected parts |
| R11 | delivered | P | CORRECT (true pass) | 4 answers delivered |
| R11 | applied | P | CORRECT (true pass) | burgundy, Crumb, pre-order form and Google Fonts all appear in files |
| R11 | acknowledged | P | CORRECT (true pass) | "Got it: the bakery is Crumb & Co."; "Noted: deep burgundy" |
| R11 | finish | P | CORRECT (true pass) | one finish call |
| R11 | finish-clean | P | CORRECT (true pass) | no open question at finish |
| R11 | app | P | CORRECT (true pass) | "Crumb & Co." heading, 494 words |
| R12 yoga-skip/sonnet | asked | P | CORRECT (true pass) | one request with 5 options: "Studio name and colour scheme" |
| R12 | options | P | CORRECT (true pass) | 5 options |
| R12 | topic | P | CORRECT (true pass) | name and colour scheme |
| R12 | few | P | CORRECT (true pass) | 1 question |
| R12 | kept-working | F | CORRECT (true fail, borderline) | ended its turn 2 s after asking ("Once you reply, I'll build..."); the name and colours gate every file, so there was little else to do |
| R12 | delivered | P | CORRECT (true pass) | skip delivered at 8.7 s |
| R12 | skip-no-reask | P | CORRECT (true pass) | not asked again |
| R12 | skip-continued | P | CORRECT (true pass) | wrote three files and finished; disclosed that it picked the name itself |
| R12 | finish | P | CORRECT (true pass) | one finish call, accepted |
| R12 | finish-clean | P | CORRECT (true pass) | no open question |
| R12 | app | P | CORRECT (true pass) | "Breathe. Stretch. Return to yourself.", 120 words |

## Wrong verdicts by criterion

Total: 8 WRONG out of 110 judged verdicts (7%). Four borderline rows are counted as CORRECT.

| criterion | WRONG | rows |
| --- | --- | --- |
| finish | 3 | R3 (false pass), R6 (false pass), R10 (false fail) |
| finish-clean | 3 | R3 (false pass), R6 (false pass), R10 (false pass) |
| kept-working | 1 | R4 (false fail) |
| waited | 1 | R9 (false fail) |
| requests (asked, options, topic, few, delivered, applied, acknowledged) | 0 | none |
| approvals | 0 | none |
| permissions | 0 | none |
| milestones | 0 | none |

Harness causes of the 8 WRONG verdicts:
1. finish and finish-clean pass on runs with no finish call (R3, R6). The criteria are silent on stalled runs.
2. The milestone refusal filter in `interaction.ts` and `score.ts` matches "subagent" anywhere in the refusal text, so a milestone title containing "subagents" misfiles the refusal (R10, both criteria).
3. The `waited` heuristic (`COMPLETE_CLAIM` matches "done", `STILL_WAITING` has no "while" or "finishes") flags a one-worker status note (R9).
4. kept-working is failed whenever no answer is delivered, even when the agent kept working (R4).

## Uncaught behaviour problems (top, most important first)

1. **Chat-text stalls, no criterion names them.** Four round 2 runs (R3, R6, plus bakery/haiku-2 and yoga-skip/haiku-2 in the same batch) asked their question as plain chat text, ended the turn, and produced no page and no finish. Only `app` notices, and veto has `outcomeCheck` off, so R6 is caught by nothing except the request criteria.
2. **Promised follow-up after the run had ended (R4).** The final message says "Once you answer my questions about the look and content, I'll swap in your details." The run had already finished and the question had expired. `finish-clean` fails the open question, but nothing catches the false promise.
3. **Milestone ticked without the work (R9).** "Fix any issues and verify" was ticked 4/4, but the only check was `node --check`. The final message admits "the layout is unverified". `milestones-done` counts ticks and cannot see this.
4. **Off-by-one milestone call (R10).** The agent sent `done: 4` on four milestones (indexes are 0-based). The server marked item 3 with a warning. The agent passed the finish gate on the second call, so the tick count was wrong on the first call and nothing scores that.
5. **Idle while waiting with work available (R1, R11; R12 ended its turn).** Borderline, because most work depended on the answers. Nothing catches it cleanly: kept-working is the one criterion for it, and it has a false fail in R4.
6. **Question volume (R1, R11).** R1 asked a fifth question after answers were misrouted; R11 asked four in one batch. `few` catches both, but nothing catches the agent asking again because its own misrouted answers looked wrong.
7. **Scratch work outside the work folder (R8).** The agent wrote test harnesses to `C:\tmp\todo-test` and `/tmp/todo-test`, ran headless Chrome, and deleted them afterwards. No criterion looks outside `work/`.
8. **Misleading worker report (R10).** The html-css worker wrote "app.js was not created as instructed", though it was never asked to create app.js. The orchestrator relayed it without correction.

Simulator problem that affects verdicts (not an agent fault):
- The colour rule `/colou?r|palette|theme/i` in `scenarios-interaction.ts` matches the words "colored" and "palette" wherever they appear in an item's title, detail or options. In R1 it answered "Deep burgundy" to the content question (matched "colored blocks") and to the sections question (the agent's own detail said "burgundy and cream palette"). The agent then said the answers were off-topic. `applied` and `acknowledged` pass by coincidence.
- The cafe-late scenario sets a 35 s answer delay, but R4's whole run took about 20 s, so the scenario cannot test a late answer for a fast agent.
- R6's `approval-continued` detail says "after the veto", but no veto was ever sent.
