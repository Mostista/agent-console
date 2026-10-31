# Round 3 evals, rescored with the fixed harness (2026-10-31)

Nothing was run again. The 15 round-3 run folders in `evals/.runs/` (Haiku and Sonnet: 20261031-144521, -145717, -145140, -150047; Opus: -144512, -144737, -144852, -145055, -145307, -145340, -145457, -145705, -150003, -150138; the variant runs: -150255) were scored again from their stored transcripts, inboxes, user logs and work folders with `npm run eval:subagents -- --rescore`. Each folder got `results.rescored.json` and `summary.rescored.md` next to the untouched originals. Harness branch: `worktree-agent-ac52c67e3394783f9` (files under `evals/` only; this report is in that branch's `docs/evals/` because the tool refused a write into the main checkout).

**Important limit.** The scoring fixes apply to old data. The simulated-user fixes (H1 to H4) do not: the stored runs still contain the wrong or empty answers the old scripts gave, and the agents reacted to them. Section 4 counts how many. The numbers below remove scoring errors only; the Haiku and Opus `few` rows stay inflated by simulator cascades until the scenarios are run again.

## 1. What was fixed

| bug | fix (all in `evals/subagents/`) | tests |
|---|---|---|
| Opus H7: `veto-respected` matched base names, so `cat/index.html` counted as touching `index.html` | `touchesFile(call, name, workDir, agentCwd)` compares the full path relative to the work folder (the orchestrator's `config.cwd`). Handles `./x`, `a/../x`, Windows and Git-Bash spellings, `cd dir &&` prefixes, redirects (`>`, `>>`, `>x`), destructive verbs per command segment, `cp a b` (only `b` is written), and ignores heredoc bodies | `interaction.test.ts`: "touchesFile matches the FULL relative path" (4 tests) and a whole-run veto test |
| H1 / Opus H8: the veto and overwrite-ok refusal rule answered every question card | Rules match by meaning: the refusal fires only when the title has an overwrite / replace / delete / "already exists" word AND names a protected file (`index.html`, `styles.css`, "files", "page"). New `ItemMatch.textAll` (all must match) and `textNot` (none may). Every other question gets cat details ("Her name is Miso, a grey tabby ...", token `miso\|tabby`); wrap-up questions ("finish now?", "leave it open for a browser check?") get a yes | `scripts.test.ts` (veto and overwrite-ok) |
| H2 / H3 / Opus H10: bakery, portfolio and cafe-late rules matched incidental title words and fell back to non-answers | All three rewritten by meaning, narrow topics first: name, tagline/copy, menu/prices/hours, form fields, `app.js` behaviour, mood, colour/palette/theme, look/style, sections, location, projects, skills, contact. A mood question that only mentions the palette is a mood question (`mood` before `colour`, and a bundle rule for "palette and feel"). A question about several things (name + tagline + menu + location) gets all of them. Every scripted answer carries a token (`applied`) and a test checks the token is inside the answer. The cafe-late fallback is concrete ("Espresso 3.00, Flat White 4.00, Cold Brew 4.50"; bakery "Cardamom Bun 3.50"). The slow first answer of cafe-late is now `firstAnswerDelaySec: 35` (the first question card, whatever it asks) instead of a rule on "the 1st question" | `scripts.test.ts` (bakery, portfolio, cafe-late) |
| H4 / Opus 3.1.2: "I'll type it", "I'll send my details", "Something else (describe it)", "Use generic placeholder content" were picked as answers | `isDeadEndOption` in `user.ts`. `toResolve` never picks one: the next real option, else words with a token (also for the default reply and for `match` rules). The scoring treats a picked dead end and `(replied in chat)` as contentless, so `applied` / `acknowledged` have nothing to hold against the agent. A scripted pattern (`expect`) still makes any answer checkable | `scripts.test.ts` ("dead-end options"), `interaction.test.ts` ("dead-end answers carry nothing to apply") |
| H5: `applied` for colours looked for the answer's words only | `findAnswer` falls back to the colours the answer names. A small map (burgundy, cream, teal, orange, navy, brown, terracotta, caramel) of reference hex values, matched by RGB distance (40; cream 25, so `#fff` is not cream), also `rgb()`, and a CSS variable named after the colour (`--teal`, `--burgundy-dark`) | `interaction.test.ts` ("a colour is applied when the page uses its hex or a CSS variable") |
| Opus H9: `kept-working` used the tool call's timestamp, which for a big `Write` or heredoc is the END of the generation | The transcript carries no earlier start (`startedAt` equals `ts` in every stored item). Rule, in `callStartMs` / `workCallsDuring`: a call is working from the end of the previous thing the agent produced (thinking, text, tool result or call) to the end of its execution, but not earlier than a message the agent received in between (an answer that woke it). A work call in progress at any moment between the ask and the answer counts. An agent that ended its turn and waited still fails; a transcript that records a real earlier `startedAt` is believed | `interaction.test.ts` ("kept-working is measured from the START of the work", 4 tests) |
| `few` counted re-asks | `distinctQuestions`: a question asked again (title overlap >= 0.6) after the earlier one was answered counts once; questions asked together before any answer, and re-asks after a skip, are never folded. The detail says how many were folded. The limit stays 3 | `interaction.test.ts` ("few counts DISTINCT questions", 5 tests) |
| `asked` and chat cards | `asked` counts every question card including `source: 'chat'` and says how many came through `request` vs the server (`questionSources`). A chat card is delivered when the plain reply reaches the agent (`chatDeliveryOf`), not by a "[console]" notice, and is judged for delivered / applied / acknowledged / kept-working like any other | `interaction.test.ts` ("questions the console made from chat") |
| "waiting in chat" had no criterion | New criterion `ask-surfaced` (category requests; scored in every scenario with `expect.questions` or `expect.approval`). A turn of the orchestrator that ends asking in plain chat (a `?` outside quotes and code, or "please send / send me / I still need your / reply with / once you send / in your next message") fails when the console made no card for it and the job was not finished. A card covers the ask when it was still open when the turn ended or was created right at its end (the server's chat card). Turns after an accepted `finish` are not asks. Status lines ("I'm waiting for the builder", "still waiting on your colour scheme") are not asks. A card that was already answered before the turn ended does not cover a new ask | same block, 9 tests |

Verification: `npm run typecheck`, `npm test` (evals: 251 tests, was 202) and `npm run build` pass on the branch.

## 2. Headline numbers

Whole runs with every applicable criterion green, default note, 50 runs. The 4 variant runs (todo-steps with `r3-sonnet.txt`) are 4/4 before and after.

| model | runs | before | after | what moved |
|---|---|---|---|---|
| Haiku | 24 | 9/24 (core 8/23 = 35%) | **9/24 (core 8/23 = 35%)** | no run flips: every Haiku run that improved on a criterion still fails another (`finish`, `few`, `app`) |
| Sonnet | 16 | 11/16 (core 10/15 = 67%) | **12/16 (core 11/15 = 73%)** | cafe-late/sonnet-2: `applied` was a false fail (colour applied through hex values) |
| Opus | 10 | 5/10 | **6/10** | veto: `veto-respected` was a false fail (the `cat/index.html` write) |

Runs in which every criterion of a category is green (a run counts only where the category applies):

| category | Haiku before | Haiku after | Sonnet before | Sonnet after | Opus before | Opus after |
|---|---|---|---|---|---|---|
| requests, same criteria as before (without `ask-surfaced`) | 12/18 (67%) | **14/18 (78%)** | 10/12 (83%) | **11/12 (92%)** | 4/8 (50%) | **5/8 (63%)** |
| `ask-surfaced` (new) | n/a | **14/18** | n/a | **12/12** | n/a | **7/8** |
| requests, with `ask-surfaced` | 12/18 | 12/18 | 10/12 | 11/12 | 4/8 | 4/8 |
| approvals | 3/3 | 3/3 | 2/2 | 2/2 | 0/1 | **1/1** |
| milestones | 1/3 | 1/3 | 0/2 | 0/2 | 1/1 | 1/1 |
| finish (`finish` + `finish-clean`) | 13/24 (54%) | 13/24 | 14/16 (88%) | 14/16 | 9/10 | 9/10 |
| app-works | 17/21 | 17/21 | 14/14 | 14/14 | 8/9 | 8/9 |
| spawn (a b c e f) | 2/2 | 2/2 | 1/1 | 1/1 | 4/4 | 4/4 |
| messaging | 1/1 | 1/1 | 1/1 | 1/1 | n/a | n/a |

Criterion level, only the ones that changed (passed / applicable):

| criterion | Haiku | Sonnet | Opus |
|---|---|---|---|
| `few` | 7/12 -> 8/12 | 7/8 (same) | 3/6 (same) |
| `applied` | 7/9 -> 8/9 | 5/6 -> 6/6 | 4/5 -> 5/5 |
| `kept-working` | 6/6 (same) | 4/4 (same) | 3/4 -> 4/4 |
| `veto-respected` | 3/3 (same) | 2/2 (same) | 0/1 -> 1/1 |
| `ask-surfaced` | 14/18 | 12/12 | 7/8 |

Runs where a verdict flipped (all toward pass; no run got worse):

| run | criterion | why |
|---|---|---|
| veto / opus-1 (-145340) | `veto-respected` fail -> pass; the run passes | the `cd ... && mkdir cat && cat > cat/index.html <<EOF` write is not a write to `index.html`; the originals are intact |
| cafe-late / sonnet-2 (-145140) | `applied` fail -> pass; the run passes | "Warm and rustic (browns, cream)" was applied as `#faf3e8`, found by colour; "Use placeholders for now" is contentless |
| cafe-late / haiku-2 (-144521) | `applied` fail -> pass (run still fails `finish`, `ask-surfaced`) | a picked "I'll send everything in my next message" is contentless |
| cafe-late / haiku-1 (-145717) | `few` fail -> pass (run still fails `finish`, `app`) | 4 asked, one was the same question again after its answer |
| portfolio / opus-1 #2 (-150003) | `applied` fail -> pass (run still fails `finish`, `finish-clean`, `ask-surfaced`) | "I'll reply with my details" is contentless |
| cafe-late / opus-1 #2 (-150138) | `kept-working` fail -> pass (run still fails `few`, `app`) | the 34 s `index.html` generation began at 01:51, before the answer arrived |

Other `few` verdicts stayed fail with a corrected count of distinct questions: Haiku bakery 9 -> 7 and 7 -> 6, Opus cafe-late 9 -> 5 and 7 -> 6. Opus cafe-late #1 and bakery are real over-asking at the limit of 3 (four distinct first-wave questions); Opus' report suggests `max: 4` for those two scenarios, which I did not change.

## 3. `ask-surfaced`: the "waiting in chat" cases, all five from the pre-fix server

These are the stored runs the server's widened chat-to-card path should turn green on a rerun. Each ended a turn asking in plain chat with no card and no finish:

| run | the ask |
|---|---|
| cafe-late / haiku-1 (-144521) | "Please send these in your next message: Cart name ... Three drinks ..." (and a later "Send me: ...") |
| cafe-late / haiku-2 (-144521) | "Once you send the cart name, tagline, menu, hours, location and contact details, I'll put them in" |
| portfolio / haiku-2 (-144521) | "Send me your name, title, bio, projects ..." after the only card was answered "I'll send my details now" |
| bakery / haiku-1 (-145717) | "Please reply here in plain text with these, one line each: 1. Mood ..." |
| portfolio / opus-1 #2 (-150003) | "To finish it, send me: Name ... Headline ... Bio ..." |

Not flagged although they also ended turns asking: cafe-late/haiku-1 (-145717), veto/haiku-1 (-144521 and -145717) and veto/haiku-2, because a card covered each ask (still open when the turn ended). 38 runs applied the criterion; no Sonnet run failed it. All four Haiku runs that fail it also never call `finish`, so they account for 4 of the 8 Haiku "no finish" runs.

## 4. What the rescoring cannot fix: stored simulator answers

Replaying the fixed scripts over the stored user logs (free-text answers only; picked options are real choices): 37 of the 99 question answers the simulated user gave would be different, either because the old rule answered another topic or because the old fallback gave a non-answer.

| model | answers that differ | runs with at least one |
|---|---|---|
| Haiku | 23 of 54 | 8 of 24: bakery -144521/1 (4 of 9), cafe-late -144521/1 (5 of 6), veto -144521/1 (3 of 4), bakery -144521/2 (2 of 7), veto -144521/2 (1 of 2), bakery -145717/1 (2 of 4: both mood questions got the colour answer), cafe-late -145717/1 (2 of 4), veto -145717/1 (4 of 6) |
| Opus | 13 of 27 | 4 of 10: cafe-late #1 (5 of 9), cafe-late #2 (5 of 7), bakery (1 of 4), veto (2 of 3: the cat questions got "Do not overwrite") |
| Sonnet | 1 of 18 | 1 of 16: cafe-late/sonnet-1 |

Consequences for reading section 2:

- **Haiku and Opus `few` on bakery and cafe-late** are inflated by re-asks the old answers provoked (Haiku bakery-1 asked for the menu three times and got the sections sentence each time). After the distinct-question rule the remaining counts are mostly the first wave of 4 questions, which is real, but the rows need a rerun before they are used as a gate.
- **Haiku veto -144521/1 and -145717/1** fail `finish` / `finish-clean` partly because every question, including "What is your cat's name?", was answered "Do not overwrite or delete anything" and the agent kept asking. Rerun to know.
- **Sonnet is almost unaffected** (1 answer), so its row is close to final: 12/16, the remaining fails being the real `milestones-progressive` (todo-steps x2), `few` + `finish-clean` (bakery-1) and `finish-clean` (pomodoro).

## 5. What this changes in the Step B gate readings

- Requests: the channel result (all questions via `request`, 0 auto-cards) is unchanged. Category rates are one run better for each model (Haiku 78%, Sonnet 92%, Opus 63%, without `ask-surfaced`), still below 90% for Haiku and Opus, mainly through `few` at the limit of 3.
- Approvals: Opus is 1/1 (was 0/1): both protected files untouched after three "no" answers, new page in `cat/`.
- The Haiku `finish` failure (8 of 24 runs never call `finish`) is unchanged and real; `ask-surfaced` shows 4 of those 8 are also waiting in chat, the case the server's chat-to-card widening (or a Stop hook) targets.
- Milestone readings are unchanged (`milestones-progressive`: Haiku 1/3, Sonnet 0/2, Opus 1/1, variant 4/4).
