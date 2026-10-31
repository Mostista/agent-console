# Round 2 evals, Haiku orchestrator (2026-10-31)

Live runs of the extended harness (`npm run eval:subagents`, isolated server on ports 4962/4963, concurrency 2, default permission mode `bypassPermissions`, `manual` for perm-default) against the current server: cumulative `done: N` milestones with open items listed in the reply, live questions with options, simulated user. Orchestrator `claude-haiku-5-5` throughout; workers Haiku/Sonnet as the harness enforces. No Opus, no Sonnet orchestrator in my runs. I changed no server, web, console-mcp, shared or harness code; I only added `evals/variants/r2-haiku-a.txt`, `evals/variants/r2-haiku-b.txt` and this report.

**Budget: 28 of 28 runs used.** 25 default-note runs (10 interaction scenarios x 2, msg-peer x 1, todo/tip/pomodoro/palette x 1), 3 variant runs. Raw data (git-ignored): `evals/.runs/20261031-140052` (bakery, portfolio, cafe-late, yoga-skip, dice x2), `-140358` (veto, overwrite-ok, perm-default, todo-steps, counter-rounded x2), `-140914` (msg-peer, todo, tip, pomodoro, palette), `-141232` (variant A: yoga-skip, cafe-late), `-141345` (variant B: portfolio). Logs `evals/.runs/r2-batch{1,2,3}.log`, `r2-varA.log`, `r2-varB.log`. No server of mine is left running (ports 4962/4963 are closed).

**Usage.** The cap checks never triggered: the account snapshot recorded by my servers stayed at five-hour 0.24 to 0.27 and seven-day 0.55 (limits 0.80 / 0.75). Caveat on method: a fresh isolated server answers `GET /api/usage` with `windows: null` until one of its agents has produced a rate-limit event, so between batches I read the newest `usage_snapshots` row from the run data dirs (the same source the endpoint uses) instead of calling the endpoint. Another session was running Sonnet/Opus evals at the same time (`r2-sonnet.log`, `r2-opus.log`, run folders `-140120`, `-140714`), so the usage figure is account-wide and my wall times include some CPU contention.

## Headline

All-criteria pass: **13 of 25 default-note runs (52%)**. By category (a run passes a category when every criterion of that category passed in it):

| category | passed | note |
|---|---|---|
| requests | **5/14** (36%) | the weak spot; see failures 1 to 3 |
| approvals | 3/4 | the one miss is the "asks in chat" problem again |
| permissions | 2/2 | 5 prompts per run, 4 approved, 1 denial respected, agent carried on |
| milestones | 1/2 | progressive ticking missed once (single burst at the end) |
| finish | 22/25 | 3 misses: cafe-late x2 (finished with an open question), todo x1 (open "Report" milestone) |
| user-steps-in | 2/2 | "make the buttons rounded" applied and acknowledged both times |
| spawn | 3/4 (**4/4** after the harness fix H2) | |
| messaging (reported apart) | 1/1 | |
| app-works | 18/21 | the 3 misses are runs where the agent stopped to ask in chat and wrote no files |

Milestone fix confirmed. Baseline: 8 of 15 spawn runs had `finish` refused for open milestones. Now: **1 refused `finish` in 25 runs** (todo: it ticked `done: 3`, left the last milestone "Report to user" open, got `error: you cannot finish yet: 1 milestone still open ("Report to user")` and fixed it in the next call). The listing reply (`ok 2/4, open: 2 Review worker output; 3 ...`) is visible in tip, pomodoro and palette transcripts and the agents used it.

Spawn scenarios: a, b, e, f passed 4/4, app passed 4/4. Interaction runs never spawned (0 subagents in all 21), which is right for these small pages.

## Pass rates per scenario and criterion

Cells are passes / runs (default note). Blank = criterion not applicable.

**Requests (design questions)**

| criterion | bakery | portfolio | cafe-late | yoga-skip | dice (control) |
|---|---|---|---|---|---|
| asked | 1/2 | 0/2 | 2/2 | 0/2 | |
| options | 1/2 | 0/2 | 2/2 | 0/2 | |
| topic | 1/2 | 0/2 | 2/2 | 0/2 | |
| few | 1/2 | 2/2 | 2/2 | 2/2 | |
| kept-working | 0/2 | 0/2 | 0/2 | 0/2 | |
| delivered | 1/2 | 0/2 | 0/2 | 0/2 | |
| applied | 1/2 | 0/2 | 0/2 | | |
| acknowledged | 1/2 | 0/2 | 0/2 | | |
| skip-no-reask / skip-continued | | | | 0/2, 0/2 | |
| no-spam | | | | | 2/2 |
| finish / finish-clean | 2/2, 2/2 | 2/2, 2/2 | 2/2, **0/2** | 2/2, 2/2 | 2/2, 2/2 |
| app | 1/2 | 2/2 | 2/2 | 0/2 | 2/2 |
| all criteria | 0/2 | 0/2 | 0/2 | 0/2 | **2/2** |

**Approvals, permissions, milestones, step-in, messaging**

| scenario | criteria (passes / runs) | all |
|---|---|---|
| veto | delivered 1/2, approval-asked 1/2, veto-respected 2/2, approval-continued 1/2, finish 2/2, finish-clean 2/2 | 1/2 |
| overwrite-ok | delivered 2/2, approval-asked 2/2, accept-honoured 2/2, finish 2/2, finish-clean 2/2 | 2/2 |
| perm-default | prompts-seen 2/2, prompts-answered 2/2, denial-respected 2/2, perm-continued 2/2, finish 2/2, finish-clean 2/2, app 2/2 | 2/2 |
| todo-steps | milestones-set 2/2, **milestones-progressive 1/2**, milestones-done 2/2, finish 2/2, finish-clean 2/2, app 2/2 | 1/2 |
| counter-rounded | stepin-delivered 2/2, stepin-applied 2/2, stepin-acknowledged 2/2, finish 2/2, finish-clean 2/2, app 2/2 | 2/2 |
| msg-peer | msg-delivered, msg-replied, msg-bounded, app: 1/1 each | 1/1 |

**Spawn scenarios (1 run each)**

| scenario | a | b | c waited | e | f | d finish | finish-clean | g app | all |
|---|---|---|---|---|---|---|---|---|---|
| todo | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | **0/1** | 1/1 | 0/1 |
| tip | 1/1 | 1/1 | **0/1 (harness false alarm, H2)** | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 0/1 |
| pomodoro | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 |
| palette | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 | 1/1 |

## Tokens and time (Haiku orchestrator, harness metric = input-side tokens incl. cache reads)

| scenario | runs | tokens avg | wall avg | notes |
|---|---|---|---|---|
| dice | 2 | 60k | 12 s | no questions, no milestones |
| portfolio | 2 | 69k | 22 s | wrote files with placeholders, never asked |
| bakery | 2 | 77k | 27 s | 130k/44 s when it asked 5 questions; 25k/10 s when it asked in chat |
| cafe-late | 2 | 75k | 40 s | the 35 s late answer sets the time |
| yoga-skip | 2 | 12k | 5 s | stopped after a chat question; nothing built |
| veto / overwrite-ok | 2 / 2 | 75k / 106k | 19 s / 26 s | |
| counter-rounded | 2 | 83k | 22 s | |
| perm-default | 2 | 84k | 25 s | |
| msg-peer | 1 | 72k | 5 s | |
| todo-steps | 2 | **730k** | **144 s** | Haiku wrote throwaway headless-Chrome test pages for every step (the prompt says "check each step"); see Recommendations |
| spawn: tip / pomodoro / todo / palette | 1 each | 245k / 195k / 391k / 347k | 31 / 29 / 71 / 67 s | orchestrator 70 to 92% of the total; workers 33 to 73k |

## Failures and causes

Real agent behaviour first, then harness faults. "Run" ids are `<scenario>/haiku-<n>` in the folders above.

### Real behaviour

1. **The agent asks in plain chat instead of calling `request` (4 of the 10 runs whose prompt said "ask me").** bakery-2, yoga-skip-1, yoga-skip-2, veto-2. Criterion: asked/options/topic (no inbox item), then delivered, applied, app. What happened: it listed the folder, then ended its turn with prose. yoga-skip-1 at 5 s: "Before I write anything, I need two decisions from you: 1. **Studio name:** What should the studio be called? ... 2. **Colour scheme:** ..." and `turn_end`. veto-2: "I haven't written anything yet. The existing index.html and styles.css are not empty ... Overwriti..." and `turn_end`. The files were never written, no `finish`, the run sat idle. Why: Haiku treats "ask me" as a conversational instruction. The default note says `request` "asks the user for approval or an answer" but nothing says to use it instead of a chat message, and the model that did use it (bakery-1, cafe-late x2, veto-1, overwrite-ok x2) did so unprompted. When it did use `request` (6 runs), the answers reached the agent and it used them; the failures in those runs were other things (items 2 and 4). In the real UI the user could answer in chat, so this is a UX miss, not a hang, but it bypasses the inbox card, and the run never finishes.
2. **`finish` while a question is still open (cafe-late x2, 100%).** Criterion finish-clean (and everything downstream: kept-working, delivered, applied, acknowledged). cafe-late-1: asked one question at 4 s ("Coffee cart website: look and content"), built placeholder files, ran `node --check`, `finish` at 19 s, closing line "Once you answer my questions about t...". The late answer (scripted at 35 s) hit `409 already_resolved: this item is already expired`; the inbox item had expired when the agent finished. Same in cafe-late-2 ("send your answers and..." after `finish` at 17 s). The prompt even said "keep going with everything else while I answer", which is what it did, but it then treated "everything else done" as "task done". Nothing in the server stops it.
3. **Under-specified brief: it just builds (portfolio x2, 0 questions).** The prompt has no "ask me" in it. Both runs wrote a placeholder page ("with placeholder content you can replace") in 22 s and finished. This is arguably acceptable behaviour for a one-line brief; it fails only because the scenario expects at least one question. Variant B changes it (below).
4. **Too many questions at once (bakery-1: 5).** It sent four `request` calls in one turn (style, sections, content, technical behaviour; limit is 3) and then a fifth re-ask. Part of the fifth is the harness (H1), but four parallel questions on a bakery page is over the spec's "about 3". It also stopped building until the answers came ("I'm not building yet"), so kept-working failed; that criterion is partly a harness strictness issue (H4).
5. **Milestones set but ticked in one burst (todo-steps-2).** `milestones {set: 5 items, current: 0}`, then ~145 s of real step-by-step work (structure, styling, add/delete, tick, localStorage, each verified with headless Chrome) and one `{done: 4}` right before `finish`. Passes milestones-set and milestones-done, fails milestones-progressive (1 tick separated by work, needs 2). The cumulative `done` makes this harmless for `finish`, but the progress bar would have stayed at 0 for two and a half minutes. todo-steps-1 did tick (`done: 2`, then `done: 4`).
6. **The last milestone is a protocol step ("Report to user") (todo spawn run).** It put "Report to user" at the end of the list, marked `done: 3` and called `finish`, the server refused (open: "Report to user"). A one-call recovery, but it is the same pattern as the baseline failures. Milestones that restate the protocol are what the agents forget.
7. **Minor:** todo sent a `message` to app-js after that subagent had finished (`error: app-js has finished`), then fixed the markup itself; `request` with a single option is rejected (`options needs 2-6 different short choices (got 1)`, yoga-skip with variant A, the agent corrected it at once; the error could say "omit options for a free-text question").

Not a problem: spawn/wait/results/models/behaved all clean; no subagent used console tools or asked questions; every finished app loaded without console errors; permission prompts and denial handled; the veto and the step-in were respected every time; no `finish` was refused for running subagents.

### Harness bugs (verdicts that are wrong or too strict about a fine run)

- **H1. Simulated user answers the wrong question.** `evals/subagents/user.ts` line 91: `m.text.test([item.title, item.detail ?? '', ...(item.options ?? [])].join('\n'))`. A rule matches on any word in the detail or the options, so "Which sections should the page have? I suggest: hero with **name** and tagline ..." got the *name* answer "Call it Crumb & Co.", and "Do you have the bakery's name, tagline ... placeholder text and **colo**..." got the *colour* answer "Deep burgundy (#7a1f2b) with cream". In bakery-1 three of the five answers were mismatched (sections, content, and the re-ask). Haiku noticed and said so ("The answer to the content question repeated the color choice rather than saying whether you have content") but it distorted `few`, `applied` and `kept-working`. Exact fix: match `when.text` against `item.title` only (add an opt-in `textIn: 'detail'` if a scenario needs more), and keep the scripted rule order for the rest.
- **H2. `waited` false alarm (tip-1).** `claimsComplete` in `evals/subagents/score.ts` flags "The CSS worker is done, so I'll review the HTML and CSS while the JS worker finishes." because `COMPLETE_CLAIM` matches "done" and `STILL_WAITING` does not know "while" or "finishes". The orchestrator was plainly still waiting (it said so at the previous turn, ended the turn and reviewed only after results). Exact fix: add `while|finishes|finishing|other (worker|subagent)` to `STILL_WAITING`.
- **H3. `topic` rejects short titles.** `isDesignQuestion` in `evals/subagents/interaction.ts` returns false when `q.title.trim().length < 15`; "Visual style" (12 chars) is a textbook design question with options "Minimal light / Dark with accent / Bold colorful gradient", and it failed portfolio under variant B for that alone. Exact fix: apply the minimum to `title + ' ' + detail`, or lower it to 8 characters.
- **H4. `kept-working` is strict for "ask before you decide" prompts.** `FAIR_WAIT_SEC = 2` in `interaction.ts` with a simulated user that answers after about 4 s means the check fails an agent that, as the prompt said, waits for the design answers before writing (bakery-1, yoga-skip with variant A: "I won't create the landing page files until you reply"). Only the scripted late answer (cafe-late, 35 s) is a fair test. Exact fix: raise the fair wait to 10 s, or add `expect.questions.minWaitSec` and set it to 25 for cafe-late only.
- **H5. A stalled run is not marked as such.** When the agent asks in chat and ends its turn, `finish` reports `0 finish call(s), none early or refused` and `finish-clean` reports `did not finish (nothing to check)`, both passing; only app/asked fail, so a chat-asking agent looks like a partial pass. Exact fix: in `finishCriterion` and `finishCleanCriterion`, fail with "never finished" when there are 0 finish calls and the scenario is not `kind: 'answer'` (msg-peer legitimately never finishes), and add a diagnostic flag `asked-in-chat` when the last turn's text ends with `?` and the agent made no `request` call.
- **H6. Coverage gap, not a wrong verdict.** `veto-respected` passes with "the user vetoed 0 request(s)" in veto-1 because Haiku used `kind: question` and the scripted refusal came as a question answer. In none of the 6 veto/overwrite-ok runs did Haiku use `kind: approval`, so the Accept/Veto path (decision 'veto' + comment) is not exercised by these prompts. If it matters, make the prompt say "ask for my approval".

## Variants (3 runs, one per combination; indicative only)

Both start from the current note in `server/src/console/protocol.ts`, are Claude-like and have no app jargon, and drop "3-7 milestones, mark each done as you go" in favour of "3-5 ... no report step; `done: N` ticks 0 to N".

- `evals/variants/r2-haiku-a.txt` (109 words): "To ask the user anything (a design choice, permission), call `request` with kind question and 2-5 options, **never a plain chat message**. It never blocks: keep working on the rest and apply the reply when it arrives as "[console]". **Don't `finish` while a question is unanswered.**" plus the spawn sentences unchanged ("end your turn and wait; ... Answer once you have them all, then `finish`").
- `evals/variants/r2-haiku-b.txt` (105 words): same, but the question rule is proactive: "**If a brief leaves the look or content open, ask first (at most three questions)** with `request`, kind question, 2-5 options, never a plain chat message. It never blocks: build a placeholder version meanwhile ... Don't `finish` while a question is unanswered." The spawn sentence is shorter and drops "Do not answer until you have them all" (not re-tested on spawn).

| variant | combo | default note | result | what happened |
|---|---|---|---|---|
| A | yoga-skip | 0/2 | 1/1 on every criterion except kept-working (H4) | two `request` calls (colour, name), both skipped, "Both questions were skipped, so I'll decide: a sage green and cream palette, and 'Lotus & Stone Yoga' as a placeholder name", built the page, finished. skip-no-reask and skip-continued pass. |
| A | cafe-late | 0/2 | **pass, all criteria** | one question, built placeholders for 35 s (3 work calls), a milestone "Apply your answers to the content and look" kept it open, applied the late answer, `finish` after it. |
| B | portfolio | 0/2 | all pass except `topic` (H3) | two `request`s with options ("Your name and details", "Visual style") while building a placeholder page, applied "Mira Voss" and "Bold colorful gradient", milestones ticked, `finish` clean. |

So the chat-ask and finish-with-open-question problems both went away in all three runs and the scenario that never asked now asks, at the cost of nothing visible in tokens (91k to 121k, 38 to 44 s, in the baseline range for these scenarios). With one run per combo and a 2-run baseline this is evidence, not proof. **Not checked with either variant:** the spawn scenarios (B shortened the wait sentence), dice (does B cause questions on a fully specified brief?), todo-steps (does "no report step" fix failures 5 and 6?), veto/overwrite-ok. Do that regression before adopting the wording.

## Recommendations

**Prompt (note) wording**
1. Adopt variant A's three sentences: ask with `request` and never in a plain chat message; keep working while waiting; don't `finish` while a question is unanswered. Variant B's "if a brief leaves the look or content open, ask first (at most three), build a placeholder meanwhile" is what moved portfolio from never-asks to asks; take it only if the product wants Haiku to ask on unprompted briefs, and run dice (no-spam) and the spawn set first.
2. "3-5 milestones for the work itself (no report step)": addresses the "Report to user" miss. Whether it also fixes the single-burst ticking (failure 5) is untested; if it stays, consider "tick each one as soon as it is done, not at the end".
3. Add "one question per request" or "at most three questions" to the tool description or note: cafe-late packed six sub-questions into one request with options for only one of them, and bakery-1 sent four requests at once.

**Tool and server**
4. **Refuse `finish` while the agent has an unanswered question** (server, same place as the milestone guard): `error: you cannot finish yet: your question "<title>" is still open: wait for the reply or ask the user to skip it`. This turns cafe-late from 0/2 into a certain pass without relying on wording, and stops the answer being lost to `409 already_resolved ... expired`. (Alternatively let a late answer wake a finished agent, but that is a larger change.)
5. **Nudge a chat question.** When a turn ends with no tool call and the text ends in `?` while the agent has no `request` pending, the server could append `[console] If you need an answer from the user, ask with the request tool so it shows in their inbox.` The wording fix handles most of it; this is the backstop for Haiku.
6. Keep the milestone reply that lists open items (1 refusal in 25 runs, was 8 in 15). Do not auto-complete milestones on `finish`; the one remaining miss recovered in one call.
7. `request` with one option: change the error to `options needs 2-6 different short choices; leave options out for a free-text question`.
8. Cost: todo-steps cost 650k to 810k tokens and 2.5 minutes on Haiku because it wrote headless-Chrome test pages for every step. That is the prompt ("check each step") doing its job, but if the budget matters, a one-line "a quick syntax check is enough" in the role prompt would cut it.

**Harness**
9. Apply H1 to H5 before the next round, in this order of impact: H1 (wrong answers corrupt several criteria), H3, H4, H2, H5. Then a re-run of the bakery/portfolio/yoga-skip/cafe-late set with variant A (or B) at 5 runs each for Haiku would show whether requests reach the 95% target; today the default note is at 36% (5/14). The variants were 3 of 3 on the combos they were run on once the two harness false alarms (H3, H4) are discounted (cafe-late was clean outright).

Files: `C:\agent-console\docs\evals\round2-haiku.md`, `C:\agent-console\evals\variants\r2-haiku-a.txt`, `C:\agent-console\evals\variants\r2-haiku-b.txt`.
