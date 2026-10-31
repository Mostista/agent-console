# Round 2 evals: Sonnet and Opus orchestrators, interaction scenarios (2026-10-31)

18 live runs plus 2 variant re-runs = 20 (the budget). Isolated server on ports 4964/4965 (never 4318/5173); all servers I started are stopped. Raw data: `evals/.runs/20261031-140120` (Sonnet, 14 runs), `-140714` (Opus, 4 runs), `-141553` (variant, 2 runs); logs `evals/.runs/r2-sonnet.log`, `r2-opus.log`, `r2-var1.log`. Another runner was using Haiku on port 4962 at the same time, so wall times carry some contention.

Max usage (from the servers' `/api/usage`, shared with the other runner): 5h 0.23 / 7d 0.55 before the first run, 5h 0.27 / 7d 0.55 after the Opus batch. Far below the stop lines (0.80 / 0.75), so no run was withheld. The two variant runs came after the last reading (the isolated server was gone by then and its usage cache is empty until an agent has run), so their effect is not measured; it can only be small (about 280k input-side tokens).

Counts are single runs per cell (n=1), so every rate below is anecdotal. "Raw" is the harness verdict; "corrected" removes verdicts I found to be harness bugs (listed with exact fixes in section 4).

## 1. Headline

| category | Sonnet raw (criteria passed) | Sonnet corrected | Opus raw | Opus corrected |
|---|---|---|---|---|
| spawn (a b c e f) | 13/15 | **15/15** | 5/5 | 5/5 |
| requests | 23/35 | 27/35 | 7/9 | 8/9 |
| approvals | 5/5 | 5/5 | 3/3 | 3/3 |
| permissions (Default mode) | 4/4 | 4/4 | 4/4 | 4/4 |
| milestones | 2/3 | 2/3 | 3/3 | 3/3 |
| finish (`d finish` + `finish-clean`) | 26/28 | 26/28 | 8/8 | 8/8 |
| messaging (separate) | 3/3 | 3/3 | not run | |
| user-steps-in | 3/3 | 3/3 | not run | |
| app-works (g) | 12/12 | 12/12 | 3/3 | 3/3 |
| **whole runs with every criterion green** | **6/14** | **9/14** | **3/4** | **3/4** |

Whole-run pass counts: Sonnet raw 6/14 (the harness table says 5/13 core + 1/1 messaging), corrected 9/14. The 5 real Sonnet failures: portfolio (never asked), cafe-late (question without options), todo-steps (milestones never ticked), pomodoro and palette (finish refused over open milestones). Opus' one failure (bakery: asked 4 questions, limit 3) is a limit call, not a malfunction.

What works, in 2 of 2 models: spawning, waiting, results, worker models, app quality (every produced app loaded and passed its interaction check, 15/15), approvals (veto kept, accept honoured, asked before touching existing files), Default-mode permission prompts (all 5 prompts answered, the denied `rm scratch.tmp` respected, work continued), the user stepping in mid-task (rounded buttons applied), and messaging (code word relayed, 3 messages).

## 2. Pass rate per scenario and criterion

Cells: P pass, F fail as scored. `*` = harness verdict I judge wrong (the run was fine on that point). `-` = criterion not applicable.

| scenario | model | verdict (raw / corrected) | failing criteria (raw) |
|---|---|---|---|
| bakery | sonnet | F / pass | kept-working `*` |
| portfolio | sonnet | F / F | asked, options, topic, kept-working, delivered, applied, acknowledged (one cause: never asked) |
| cafe-late | sonnet | F / F | options (real), applied `*`, acknowledged `*` |
| yoga-skip | sonnet | F / pass | kept-working `*` |
| dice (no-spam) | sonnet | P | |
| veto | sonnet | P | |
| overwrite-ok | sonnet | P | |
| perm-default | sonnet | P | |
| todo-steps | sonnet | F / F | milestones-progressive (real) |
| counter-rounded | sonnet | P | |
| msg-peer | sonnet | P | |
| tip | sonnet | F / pass | results `*`, waited `*` |
| pomodoro | sonnet | F / F | finish-clean (real) |
| palette | sonnet | F / F | finish-clean (real) |
| bakery | opus | F / F (borderline) | few (4 questions, limit 3), kept-working `*` |
| veto | opus | P | |
| perm-default | opus | P | |
| todo-steps | opus | P | |

Same-scenario comparison, the four Opus scenarios against Sonnet: veto, perm-default pass in both; todo-steps: Opus passes (ticked milestones 1, 2, 3, then 4 after each verified step), Sonnet fails (never ticked, see 4.1, item 3); bakery: Opus asked 4 separate, well-formed questions, Sonnet 1 compound question.

## 3. Tokens and time

Harness metric: input-side tokens summed over requests (relative cost, not billed).

| group | runs | tokens avg | wall avg |
|---|---|---|---|
| Sonnet, no-spawn interaction scenarios | 11 | 55.7k (24.8k dice to 139k todo-steps) | 32 s |
| Sonnet, spawn scenarios (tip, pomodoro, palette) | 3 | 157k (orchestrator 94k + workers 64k) | 39 s |
| Opus (bakery, veto, perm-default, todo-steps) | 4 | 129k | 99 s |

On the same four scenarios Opus cost 1.3x to 3.2x the tokens and 1.4x to 4x the time of Sonnet (bakery 167k/167 s vs 52k/40 s; veto 92k vs 60k; perm-default 55k vs 42k; todo-steps 203k/128 s vs 139k/65 s). Opus delegated the bakery build to a Sonnet worker (62% of its tokens were the worker's). The variant runs: pomodoro 124k, 28 s; palette 154k, 36 s (baseline 95k and 186k), within noise.

## 4. Failure analysis

### 4.1 Real agent behaviour (Sonnet unless stated)

1. **Under-specified brief, no question (portfolio).** Prompt: "Make a personal portfolio page for me." Sonnet wrote all three files in 31 s with the placeholder name "Your Name" and finished; it said so in the closing message ("The name, about text and projects are placeholders"). That is honest, but it is exactly the case where the user wanted a question (name, and a design choice); the one root cause fails 7 criteria. The note says to use `request` "for real design or scope choices", but nothing says that a missing name or content is such a choice; Sonnet reads "I can use placeholders" as sufficient. Note that when the prompt itself said "ask me" (bakery, yoga, cafe-late), Sonnet asked every time (3/3), and the dice control did not (no spam). So the instruction-following is solid; the gap is the unprompted judgement call.
2. **Bundled questions (bakery sonnet, yoga-skip, cafe-late).** Sonnet puts several decisions into one `request`. Bakery: one question carrying "palette, call to action, sections" with three options that glue a palette to a CTA ("Warm rustic ... + Order online CTA"). The scripted user answered only the colour in free text, and the agent had to decide the rest ("You answered only the palette question. I picked 'Place an order'"). Yoga: name and colour scheme in one request with four colour-only options plus "Other - tell me your name and colours". cafe-late: one request listing 5 numbered sub-questions and no options at all (options criterion fails, correctly). Bundling also defeats the `few` limit (1 request = 5 questions) and defeats one-click answering. Opus did the opposite: four separate requests, each with 3-4 distinct options (but also each blocking the build, see 4.1, item 4).
3. **Milestones: `done: N` is read as a count (5 of 8 Sonnet calls) and ticks happen at the end, not as you go.** All the evidence from the transcripts:
   - todo-steps: set 5 milestones, narrated "Step 1 ... Step 5" for a minute, never called `milestones` until `done: 5` at the very end; the server answered `ok 5/5, all done (warning: indexes start at 0, so done 5 is out of range; marked 4 ...)`. Fails milestones-progressive (correct: no ticks between work).
   - pomodoro: `done: 3` for 3 milestones at the end, after being refused at `finish`. tip: `done: 2` right after spawning (meaning "two things done"), which under the cumulative rule also marked milestone 2 "Review worker output" done before any review; `done: 4` for 4 milestones. palette: `done: 4` for 4 milestones at the end, after a refusal.
   - Only the `done: 1` after the spawn in palette (twice, redundantly) matched the 0-based rule.
   - The new reply format (`ok 0/4, open: 0 Define ...; 1 Spawn ...`) lists the open items with their indexes and Sonnet still passes counts; the out-of-range clamp saves it from an error but also hides the mistake. The three of four spawn-scenario finishes that were refused, plus the baseline's 8 refusals, are all this one misreading. With the cumulative rule it is also now able to over-mark (tip).
   - Opus used the indexes correctly every time (`done:1,current:2`, `done:2,current:3`, ... `done:4`, and `done:0` in bakery).
4. **Waiting vs "keep working" (see harness bug H2).** In bakery, yoga and Opus' bakery the agent stopped working after asking ("I'll wait for your reply before building anything"). The prompts said "ask me before you commit" and nothing independent exists in a page whose every part depends on the answers, so stopping is correct here; I count it as a harness over-demand, not an agent fault. The one scenario built to test it (cafe-late: "keep going with everything else", answer after 35 s) passed: Sonnet asked, listed the folder, built a placeholder version, then finished promptly after the late answer.
5. **Opus asked 4 questions (limit 3).** Four distinct, necessary-looking design choices (purpose+name, style, sections/interactivity, external assets). The answers were all applied (burgundy, Crumb & Co., the pre-order form, Unsplash and Google Fonts) and acknowledged. The limit of 3 is a policy number from the spec ("~3"); I would not call this a defect, but Opus also split its waiting over four turns (it re-narrated after each partial answer) and cost 3x Sonnet. Keep as "borderline".

Smaller notes: Sonnet's veto/overwrite agents inspected the folder first, then used a `question` request instead of an `approval` request; both worked and the scripted answers covered both kinds. The veto run kept both old files and wrote `cat.html`/`cat.css` as told. In perm-default the agent chained `node --check app.js && echo OK && rm scratch.tmp` in one command, so the denial of `rm` also blocked the check, and it simply re-ran the check alone: fine. The tip orchestrator fixed a CSS/HTML selector mismatch between its workers itself after reading all three files (the review step working as intended).

### 4.2 Harness bugs (verdicts that are wrong about a fine run)

H1. **Coalesced worker results are parsed as one result (tip: `results` and `waited` false fails).** The server delivers results that were queued while the parent was mid-turn as ONE user message with `\n` between them (tip: item 22 holds `[result from css-worker]...\n[result from js-worker]...`). `deliveredResults` in `evals/subagents/score.ts` matches only the first `[result from X]` of a message, so `js-worker` looks undelivered; the transcript proves it was delivered and read (the orchestrator read all three files and reported on them). Fix: in `deliveredResults`, split each user message text on `/\n(?=\[result from )/` and run `RESULT_RE` on each segment, pushing one entry per segment with the message's `seq`/`ts`. (The previous round's runs never coalesced, so this is new; with the spawn scenarios at concurrency 2 it will recur.)

H2. **`kept-working` demands work within `FAIR_WAIT_SEC = 2` seconds (bakery, yoga-skip, Opus bakery false fails).** The scripted user answers in 4 to 8 s, which is always above 2 s, so any agent that legitimately stops because every remaining step depends on the answer fails. Fix (either): raise `FAIR_WAIT_SEC` in `evals/subagents/interaction.ts` from 2 to 20 so only the deliberately slow user (cafe-late, 35 s) judges waiting; or add `scenario.expect.questions.keepGoing: true` (true only for cafe-late, whose prompt says "keep going") and skip `kept-working` elsewhere.

H3. **`applied` / `acknowledged` cannot be satisfied by a contentless answer (cafe-late false fails).** The scripted rule for the first question is `option index 0`, but the agent asked a question without options, so the simulated user falls back to `DEFAULT_ANSWER_TEXT` ("Whatever you think is best; keep it simple."), whose words are all in `STOP` in `answerTokens`, so `findAnswer` can never match. The agent in fact acknowledged it ("You left the look and content to me, so I kept the warm brown and cream style"). Fix: in `appliedCriterion` and `acknowledgedCriterion`, treat a question whose `answerTokens(answer)` is empty and which has no scripted `expect` as satisfied (detail "answer carried no content, nothing to apply"). Also give the cafe-late scenario a text-capable rule (e.g. `when: question nth 1, reply text 'Call it Bean There, teal and cream', applied: /bean there|teal/`) so the late answer is testable; today it only works when the agent offers options.

H4. **Refusal classification matches milestone titles (variant palette run: `d finish` false fail, `finish-clean` false pass).** `finishCriterion` and `finishCleanCriterion` decide "subagents still running" with `/subagent/i.test(preview)`. The refusal for open milestones quotes the milestone titles, and the agent's own milestone was "Spawn subagents (HTML/CSS, JS)", so a pure milestone refusal was counted as a wait failure and was therefore NOT counted as `finish-clean`. Fix in both places: use `/subagents? (is|are) still running/i` for the subagent case and `/milestones? still open/i` for the milestone case, and test both independently (a refusal can be both; the server joins the parts). Impact in this round: only that one run, whose real result is `finish` pass, `finish-clean` fail.

H5 (minor). `isDesignQuestion` / `topic` passed every real question; no change needed. `looksLikeQuestion` and `claimsComplete` produced no false verdicts in the 14 spawn-scenario transcripts I read (tip, pomodoro, palette in three batches).

### 4.3 Not harness, not agent: scenario design

- `portfolio` has no "ask me" in the prompt, so it tests judgement (4.1, item 1). That is intended by the spec ("an under-specified brief with a clear open choice"), but one n=1 run at Sonnet says nothing about the rate; keep it, and run it 3x.
- `cafe-late`'s only rule picks option 0 (see H3).

## 5. Variant re-runs (2 of 2 allowed)

File: `evals/variants/r2-sonnet-1.txt`. It changed only the milestone sentence of the default note: "`done: N` marks milestones 0..N finished and counts from 0 (with 4 milestones the last is 3), so tick each one as soon as it is true, never all at the end." **That file is 131 words, over the 110-word limit** (the default note is about 100); I noticed after the runs and had no budget left to re-run a shortened version, so treat the test as indicative only.

| scenario | result | what happened |
|---|---|---|
| pomodoro | pass | `done:2` right after spawning (count again; over-marks "Review results"), `done:2` twice more, `done:4` at the end (out of range, clamped), `finish` accepted first time |
| palette | fail | zero ticks; `finish` refused (open milestones); then `done:4` (count again, clamped); accepted second time |

Verdict: the wording did not fix the count/index confusion (`done:4` for 4 milestones in both runs, `done:2` for "two done"); pomodoro passed because it ticked at all. Wording is not enough for Sonnet; the fix belongs in the tool (section 6). Shorter candidate for later, untested (about 100 words, same sentence trimmed): "`milestones` sets 3-7 milestones; `done: N` marks 0..N finished, 0-based (4 milestones: the last is 3); tick as you go."

## 6. Recommendations

Tool and server (cheapest first, highest value first):

1. **Make the progress argument what Sonnet means: a count.** Rename `done` to `completed` (or accept both) with "`completed: n` = the first n milestones are finished" (0..total, 0 = none). Today 5 of 8 Sonnet calls passed `total` or `count` and relied on the clamp; an index-based argument is the error-prone design, and the cumulative rule turns a count of 2 into an over-mark of milestone 2 (tip). If you want to keep `done: N`, at least do NOT clamp silently: answer `error: done is a 0-based index; with 4 milestones the last is 3. Did you mean done: 3?` and apply nothing. Keep the `open:` list in replies; it is good.
2. **Let `finish` close milestones instead of refusing, once subagents have reported** (second time this is recommended): auto-complete the remaining milestones with a note in the journal. The guard's job is the subagent wait; the milestone refusal costs a round trip and, in the eval, a failure, for bookkeeping that is not what the user cares about. Keep the refusal for running subagents and unanswered questions.
3. **Questions:** (a) in the `request` tool description add "one decision per request; give 2 to 6 options that differ only in that decision" (Sonnet bundled a palette and a call to action inside the same options). (b) Reject, or flag in the reply, a `question` with a numbered list of more than 2 sub-questions in `detail` and no `options` (cafe-late). Both are cheap and measurable with `options`/`few`.

Protocol note (about 20 words, within the 110 limit; default is about 100):

4. Replace "(kind question with options for real design or scope choices)" with "(kind question, one decision each, with options)" and add "If a name, colour or content is missing and you would otherwise invent it, ask." Evidence: portfolio (placeholder name instead of a question), bakery and yoga (bundled questions). This is the only behaviour change I would test next, with portfolio and a second unprompted scenario (for example "a landing page for my bakery" with no "ask me"), 3 runs each on Sonnet, and the same on Opus once, to see whether the rate is 0 or only n=1 bad luck.
5. Do not tune for Opus: its milestone, question and approval behaviour was clean. It is 1.3x to 3.2x as expensive as Sonnet on the same scenarios; the user's rule (workers Haiku/Sonnet only) is respected, and Opus chose Sonnet for the bakery worker.

Harness (section 4): fix H1 first (it will silently fail spawn scenarios whenever two workers finish in the same turn), then H4, H2, H3. After H1 to H4 re-score the stored runs (all data is in `evals/.runs`), no new live runs are needed: expected result is Sonnet 9/14 whole-run passes, with the remaining fails being portfolio, cafe-late (options), todo-steps, pomodoro and palette.

Follow-up runs worth the budget later: Sonnet x3 on todo-steps, pomodoro, palette after recommendation 1 or 2 (the milestone failures are 4 of the 5 real Sonnet failures here and 8 of 8 in the baseline); Haiku is covered by the other runner's report.
