# Round 4 evals: Opus orchestrator (2026-10-31)

Opus part of round 4: the protocol note now says "offer options only for real choices" and "at most three questions per task, then decide", the finish/milestone sentences are restored, imperative asks become cards, the simulated user answers by meaning with tokened answers, and `few` counts distinct questions. 9 live runs (the budget), concurrency 1, orchestrator `claude-opus-5-5`, workers Haiku/Sonnet as the harness enforces. Isolated server on 4974/4975 (never 4318/5173); no listener is left on those ports. No product or harness code was edited. `console-mcp/dist` and `shared/dist` were built by the other runner before my first run (I did not build).

Raw data (git-ignored), one folder per run: `evals/.runs/20261031-154346` bakery #1, `-154526` cafe-late #1, `-154658` portfolio, `-173345` yoga-skip, `-173516` dice, `-173552` veto, `-173646` todo-steps, `-173827` bakery #2, `-173951` cafe-late #2. Driver `evals/.runs/r4-opus-driver.sh`, log `r4-opus.log`, helpers `r4-usage.cjs` (usage guard) and `r4-qs.cjs` (questions per run).

## 0. Usage pacing (what happened)

Read before every run from the newest `usage_snapshots` row of any run folder (the fallback in the brief). I did not read `GET /api/usage` itself: my isolated server only lives during a run and has no window until an agent has produced a rate-limit event, so the snapshot was the only source.

| moment | 5h | 7d |
|---|---|---|
| before run 1 (stale snapshot, 40 min old) | 0.55 | 0.59 |
| after run 1 (other runners active) | 0.69 | 0.61 |
| after run 2 / run 3 | 0.70 / 0.71 | 0.61 |
| paused (> 0.70) from 15:48 to 17:33 local | 0.71, frozen | 0.61 |
| after the window reset at 13:30Z (17:30 local) | 0.00 -> 0.05 | 0.62 |

Runs 1-3 ran on 15:43-15:48, then the guard paused me at 0.71 until after `resetsAt`, 1 h 45 min. The window then restarted at 0 and runs 4-9 took 8 minutes (0.05 at the end). Never above 0.85, 7d never above 0.62. One process issue: the Sonnet runner's guard read the same snapshot (mine), so both guards waited on a number nobody was refreshing. A guard that waits should refresh its reading some other way (a one-token Haiku call reports the window), or the two runners should not both block on one stale row.

## 1. Headline

| | runs | all criteria green (raw) | green after removing harness problems (section 4) |
|---|---|---|---|
| Opus round 4 (9 runs, 7 scenarios) | 9 | 5 (bakery #1, yoga-skip, dice, todo-steps, cafe-late #2) | **7** (portfolio and cafe-late #1 are harness failures) |
| Opus round 3 rescored (10 runs, 8 scenarios) | 10 | 6 | 7 |

Real behaviour failures in round 4: **2 of 9**, both the same thing: `finish` refused once because the last milestone was still open (veto, bakery #2), recovered in one round trip. No question-volume failure, no dead-end option, no chat question, no invented content.

## 2. Did the new wording land?

| target | round 3 (rescored) | round 4 | verdict |
|---|---|---|---|
| Distinct questions per run, scenarios that invite questions | bakery 4, cafe-late 5 and 6 (9 and 7 raw), portfolio 1, 1 | bakery **3, 3**, cafe-late **3, 3**, portfolio 2, yoga-skip 2, veto 2, dice 0, todo-steps 0 | **"At most three" landed: 9 of 9 runs at or under 3, 18 questions in total, none re-asked.** The three-question runs sit exactly at the cap (bakery 2/2, cafe-late 2/2), i.e. Opus asks the maximum it is allowed when the prompt invites questions. |
| Dead-end options ("I'll type it") | 6 of the 7 asking runs offered one | **0 of 21 options** | **Landed.** 6 of the 18 questions had options (bakery x2: 4 each, cafe-late x2: 3 each, yoga-skip: 4, veto: 3); all are real alternatives (colour schemes, "leave the files alone / overwrite / keep and extend"). The other 12 questions are free text with no options (names, menu, content, details). |
| Questions through `request` vs chat vs cards | 27 of 27 via request, 0 auto-cards | **18 of 18 via request, 0 chat asks, 0 auto-cards** | Unchanged. The imperative-ask-to-card path was again never exercised by Opus (`ask-surfaced` 9/9 because no turn ended asking in plain chat). |
| One decision per question | 6 of 7 asking runs (portfolio #2 bundled six things) | Mostly single topics, but the cap makes Opus pack related items into one question: bakery Q1 "name, and what should the page say about it" (tagline, address, hours, contact), bakery Q3 "sections and interactive features", cafe-late #2 Q3 "Menu, location/hours and contact details?", portfolio Q2 "projects (name, description, link) and skills" plus links and a blurb | A side effect of "at most three": the questions got wider, not fewer in content. Acceptable here (all free-text, one answer covers it), but the "one decision per request" rule is bent in 4 of 9 runs. |
| Wrong `kind` + options error | 1 of 10 (veto) | 1 of 9 (veto again: `kind: approval` with options -> `error: options are only for kind question`, resent as a question, ~1.5 s) | Not fixed: the tool description still does not say options are question-only. |
| `finish` refused (open milestones) | 0 of 10 | **2 of 8** runs with milestones (veto: last milestone "Verify and finish"; bakery #2: last milestone "Hand off results") | New regression-like signal, see 3.1. |
| Milestones | set 9/10, `completed: n` always right | set 9 of 9 (even in dice, which re-set them once); `completed: n` always correct; todo-steps 5 set, ticks 1,2,3,4,5 each after real work (jsdom checks in between) | Clean. The restored "update it as each step finishes, not at the end" sentence works: this is the first Opus todo-steps run with one tick per step. |

## 3. Per run

P pass, F fail as scored. `*` = harness problem, not agent behaviour.

| scenario | verdict | failing criteria | questions (request / chat) | tokens | wall | cost (orch) |
|---|---|---|---|---|---|---|
| bakery #1 | P | | 3 / 0 | 89k | 88 s | $0.262 |
| cafe-late #1 | F `*` | app: 46 words < 60 `*` | 3 / 0 | 89k | 80 s | $0.253 |
| portfolio | F `*` | options `*` | 2 / 0 | 99k | 87 s | $0.239 |
| yoga-skip | P | | 2 / 0 (both skipped) | 95k | 78 s | $0.337 |
| dice | P | | 0 | 44k | 23 s | $0.075 |
| veto | F | finish-clean (1 refused) | 2 / 0 | 98k | 44 s | $0.148 |
| todo-steps | P | | 0 | 129k | 89 s | $0.245 |
| bakery #2 | F | finish-clean (1 refused) | 3 / 0 | 117k | 72 s | $0.250 |
| cafe-late #2 | P | | 3 / 0 | 80k | 85 s | $0.333 |

No run spawned a subagent (nothing in these prompts needs one; in round 3 Opus delegated in bakery and yoga-skip). That is why tokens fall from round 3 (bakery 148k -> 103k avg, yoga-skip 218k -> 95k): the Haiku/Sonnet worker's share is gone, and so are the re-asks.

### 3.1 Failures: behaviour

**veto and bakery #2: `finish-clean`, `finish` refused because a milestone was still open.**
- What the agent did: it ticked every step it had done, then called `finish` with one milestone open and the server refused ("1 milestone still open ('Hand off results'): finish it, then set completed: 4"). It ticked it (`completed: 4`) and called `finish` again. Veto: milestones were "Gather cat details / Write index.html, styles.css, app.js / Verify and finish"; it ticked only 1 of 3 before `finish` (the writing step was done but never ticked) and was told "2 milestones still open".
- Why: the last milestone is a hand-off step ("Hand off results", "Verify and finish") whose natural completion is the `finish` call itself, so the model calls `finish` first. The guard did its job (Level 1) and the recovery cost one round trip (about 1.5 to 2 s, a few hundred tokens). This is behaviour, not harness. It is the same pattern as Sonnet's finish refusals in this round (8 of 17 Sonnet runs so far in bakery, portfolio, cafe-late, todo-steps), so it is a property of the milestone convention, not of Opus.
- Fix options (small): (a) in `finish`, if exactly the last milestone is open and its title mentions finish/hand-off/verify/review, tick it automatically and say so in the reply; (b) or add to the note "tick the last milestone, then `finish`". (a) needs no tokens and no model memory. The cheap alternative is to keep the refusal and accept the single retry (the data shows it always recovers).

### 3.2 Smaller behaviour observations (not scored as failures)

- **The agent put the user's real account email into a question card** (portfolio Q1 detail: "Your email (199915173+Mostista@users.noreply.github.com) is known; tell me if it should appear as the contact link"). This comes from the Claude Code CLI's own account context, which the child process receives; the console strips `CLAUDE*`/`ANTHROPIC*` variables but not that context. It is local (the card is in the user's own inbox) but a spawned worker could repeat it into files. Worth a look separately from evals.
- **Three tiny turns in bakery #2**: after each answer Opus ended its turn with a status line ("I'm still waiting on your style and sections answers") instead of staying idle. About 100 tokens each; harmless.
- **Questions asked at the cap**: Opus uses all three whenever the prompt says "ask me", and widens the questions to fit them (3.1 table row above). If three-and-done is the policy, this is the intended outcome.
- **Opus did not invent content**: cafe-late #2 and bakery #2 left address, phone and hours as marked placeholders and said so in the closing message; yoga-skip (both questions skipped) chose "Stillwater Yoga" and the earthy scheme itself and listed both under `decisions` in `finish`.

## 4. Harness problems (verdict wrong or misleading), with fixes

**H12. The `options` criterion contradicts the new "options only for real choices" note.** `optionsCriterion` in `evals/subagents/interaction.ts` (line 393) fails a run in which no question has 2 or more options. Portfolio asked two free-text questions (name/headline, projects/skills): correct behaviour under the new note, scored as a failure. The same fault fails **Sonnet portfolio 5 of 5** in this round (all five Sonnet portfolio fails are `options`, plus `finish-clean` twice). Fix: apply `options` only when at least one question is choice-shaped (its title or detail mentions colour, palette, style, look, scheme, layout, theme or "which of"), or when the scenario flags `expect.choiceQuestion`. Keep the dead-end check (`isDeadEndOption`) as the real test of the new wording: fail when any option is a promise to type later. With that, portfolio passes and bakery, cafe-late, yoga-skip and veto still require real options on their look question.

**H13. `app: has real content` needs 60 words, but the cafe-late scenario only gives the agent three drinks, one place and an Instagram name.** `interactions-apps.ts` line 27. Opus cafe-late #1 built an honest page with 46 words (8 sections, every given fact used, nothing invented), and cafe-late #2 got 78 with more filler. The same cause fails **Sonnet cafe-late 4 of 5** (`app`). A page that uses all the facts the user gave and invents none should not fail. Fix: make the minimum per scenario (`minWords: 35` for cafe-late; keep 60 for bakery and portfolio) or count words from the DOM including `alt`/`aria-label` text; an agent told to avoid inventing content should not be punished for it.

**H14. The portfolio script's "name" rule fires on the projects question.** Q2's title is "Which projects (name, one-line description, link) and skills should be listed?"; the word "name" in the parentheses matched `ABOUT.name`, so both questions got the same all-in-one answer ("Mira Voss, ... Projects: Harbor App ... Skills: Figma, TypeScript ..."). Scoring was unaffected (`applied` found tokens), but the simulation did not answer Q2 by meaning, and a re-ask would have been provoked in a stricter agent. Fix: order `projects`/`skills` before `name` in the portfolio and cafe-late rule lists, or strip text inside parentheses before matching the topic.

**H15. `finish-clean` treats "refused once, fixed immediately" as a fail.** That is deliberate (it measures the guard firing), and I did not change the verdict. For a pass-rate that tracks the user's experience, report `finish-clean` hard (any refusal) and soft (the run ended clean) separately; with the hard count both Opus fails stay, with the soft count they pass. See 3.1 for why the underlying pattern is common across models.

Checked and correct: `asked` source split (18 request, 0 chat), `few` (distinct, no folds needed), `kept-working` (cafe-late both runs: 2 work calls during the 35 s wait), `skip-no-reask` and `skip-continued` (yoga-skip), `no-spam` (dice), `veto-respected` (both protected files untouched, new files `cat.html`/`cat.css`/`app.js`: the H7 path-aware fix works), `milestones-progressive` (todo-steps: 5 of 5 ticks after real work), `ask-surfaced`.

## 5. Corrected counts

| category | raw | corrected |
|---|---|---|
| requests (asked, ask-surfaced, options, topic, few, kept-working, delivered, applied, acknowledged, skip-*) | 6/7 runs with questions (only portfolio fails, on options) | 7/7 once H12 is fixed (options applies to choice-shaped questions only) |
| approvals (veto) | 1/1 | 1/1 (veto-respected, approval-asked, approval-continued green; only finish-clean fails) |
| milestones (todo-steps) | 1/1 | 1/1 |
| control (dice) | 1/1 | 1/1 (0 questions) |
| finish (`finish`) | 9/9 | 9/9; `finish-clean` 7/9 (2 refusals, section 3.1) |
| app-works | 8/9 | 9/9 after H13 |
| spawn | not exercised (no subagent was needed) | n/a |

## 6. Tokens, time, cost versus Sonnet (same server, same round)

The Sonnet figures are from the other runner's round-4 folders at the time of writing (`20261031-154352`, `-173331`, `-173754`, `-174050`; bakery, portfolio, cafe-late, yoga-skip, dice, veto at n=5; todo-steps only n=2 so far, still running). Tokens = harness total (input-side, mostly cached); cost = `costUsd` of the orchestrator turns from the CLI.

| scenario | Sonnet tokens / wall / cost | Opus tokens / wall / cost | Opus / Sonnet |
|---|---|---|---|
| bakery | 77k / 42 s / $0.096 | 103k / 80 s / $0.256 (n=2) | 1.3x / 1.9x / 2.7x |
| cafe-late | 91k / 51 s / $0.100 | 85k / 83 s / $0.293 (n=2) | 0.9x / 1.6x / 2.9x |
| portfolio | 72k / 48 s / $0.126 | 99k / 87 s / $0.239 | 1.4x / 1.8x / 1.9x |
| yoga-skip | 51k / 37 s / $0.079 | 95k / 78 s / $0.337 | 1.9x / 2.1x / 4.3x |
| dice | 25k / 13 s / $0.024 | 44k / 23 s / $0.075 | 1.8x / 1.8x / 3.1x |
| veto | 70k / 33 s / $0.051 | 98k / 44 s / $0.148 | 1.4x / 1.3x / 2.9x |
| todo-steps | 84k / 45 s / $0.085 (n=2) | 129k / 89 s / $0.245 | 1.5x / 2.0x / 2.9x |
| **average of the 7** | **67k / 38 s / $0.080** | **93k / 69 s / $0.228** | **1.4x / 1.8x / 2.8x** |

Opus in round 3 on the same scenarios averaged 142k tokens, 87 s and $0.21 per run; the token drop (-35%) comes from no worker spawns and no re-asks, the cost per run is about the same ($0.23). The 5-hour window per orchestrated task is therefore about 2.8x Sonnet's (my estimate from the CLI cost; the plan does not expose its own accounting).

Reliability side by side (raw, harness faults included; Sonnet partial): Opus 5/9 whole runs, 7/9 corrected; Sonnet 15/27 whole runs (bakery 1/5, portfolio 0/5, cafe-late 1/5, yoga-skip 4/5, dice 5/5, veto 4/5, todo-steps 0/2), of which the visible harness faults are `options` x5 (H12) and `app` x4 (H13). On the real behaviour signals: finish refusals Opus 2 of 8 runs with milestones, Sonnet 8 of 17; chat asks without a card (`ask-surfaced`) Opus 0 of 9, Sonnet 4 of 27 (bakery 2, yoga-skip 1, veto 1).

## 7. Recommendation on Opus as an orchestrator

- **Reliability.** With the new wording, Opus is clean on every console convention that matters for the user: all 18 questions through `request`, none in chat, at most three per run (9 of 9), no dead-end options (0 of 21), real options on the look question only, milestones ticked per step, vetoes honoured, skips handled with an honest note, no invented content. Its only real defect is closing the last milestone via `finish` (2 of 8), which the existing guard already turns into a one-step retry. This is the best behaviour of the three models in this round on the question conventions; the two failures that are not harness faults are shared with Sonnet and are fixable on the server side.
- **Cost.** About 1.4x the tokens, 1.8x the wall time, 2.8x the cost per task of Sonnet for the same small apps. Opus' extra care shows in the work (todo-steps verified each step in jsdom) but the user-visible protocol outcome is close to what the new note now gets from Sonnet except for chat asks (4 of 27 Sonnet runs) and finish refusals (8 of 17).
- **Recommendation.** Keep **Sonnet as the default orchestrator** (workers Haiku/Sonnet); offer **Opus as a per-agent option** for open-ended, high-stakes briefs where the questions asked matter more than 2.8x the window spend. Opus is the right fallback for a project that sees Sonnet ask in chat despite the card path, because it needs no extra tooling. **No Stop hook is needed for Opus**: no convention was broken apart from the guarded `finish`.
- **Before the next round (all small):** fix H12 and H13 (they currently mask 9 Sonnet and 2 Opus runs), H14, then either auto-tick a trailing hand-off milestone in `finish` (3.1 a) or add the one-line note; make the `request` tool description say "options only with kind question" (veto error, seen in round 3 and 4); consider whether the receivers of the real account email in question text need scrubbing (section 3.2).
- **Sample size.** n=1 per cell (n=2 bakery, cafe-late). The question-count result is consistent with the 2 + 2 scenarios that invite questions (all four exactly 3) and with the round-3 pattern, but only 5 per cell would meet the freeze standard in the plan.

## 8. Not done

- No `perm-default`, `overwrite-ok`, `counter-rounded`, `msg-peer`, `palette` runs (not assigned) and no spawn scenario for Opus this round; the spawn path is as verified in round 3.
- `GET /api/usage` was not read directly (section 0). No rescoring was run, and no code was changed; all corrected numbers are my reading of the transcripts.
- The Sonnet numbers in section 6 are a snapshot of another runner's in-progress round.
