# Round 3 evals: Opus orchestrator (2026-10-31)

Step B of `docs/mcp-reliability-plan.md`, Opus part. 10 live runs (the budget), concurrency 1, orchestrator `claude-opus-5-5`; workers stayed Haiku/Sonnet as the harness enforces. Server with the round-2 fixes merged (`completed: n` milestones, chat questions become inbox cards, `finish` refused while a question is open, the 109-word protocol note, harness scoring fixes). Isolated server on ports 4968/4969 (never 4318/5173); every server I started is stopped (no listener left on 4968/4969). The harness and the product code were not edited.

Raw data (git-ignored), one folder per run: `evals/.runs/20261031-144512` bakery, `-144737` portfolio, `-144852` cafe-late, `-145055` yoga-skip, `-145307` dice, `-145340` veto, `-145457` todo-steps, `-145705` palette, then the two extra runs `-150003` portfolio #2 and `-150138` cafe-late #2. Logs: `evals/.runs/r3-opus.log`, `r3-opus-extra.log`, driver `r3-opus-driver.sh`, transcript dump helper `r3-dump.cjs`.

**Usage (account-wide, shared with the Haiku and Sonnet runners).** Read from the newest `usage_snapshots` row of any run folder before each run: 5h 0.28, 7d 0.56 before the first run; 5h 0.48 / 7d 0.58 after the first (the other runners were active); 5h 0.55, 7d 0.59 at the end. Never near the stop lines (0.80 / 0.75), so nothing was withheld. I cannot attribute the rise to Opus alone.

All rates below are n=1 per cell (n=2 for portfolio and cafe-late). Treat them as direction, not rates.

## 1. Headline

| | runs | all criteria green (raw) | green after removing harness bugs (section 4) |
|---|---|---|---|
| Opus, 8 planned scenarios | 8 | 5 (portfolio, yoga-skip, dice, todo-steps, palette) | 6 (veto is a harness false fail) |
| Opus, 2 extra runs (portfolio #2, cafe-late #2) | 2 | 0 | 1 (portfolio #2 is a scenario/harness failure; cafe-late #2 still fails `few`) |
| **Total** | **10** | **5/10** | **7/10** |

Remaining real fails after correction: bakery (4 questions, limit 3), cafe-late #1 (9 questions) and cafe-late #2 (7 questions). All three are the same thing: Opus sends a first batch of 4 distinct, well-formed questions, and the cafe-late scripted user then gives answers with no content, which provokes re-asks (section 3). No failure involved a console convention being broken.

What the console conventions looked like, over all 10 runs:

| feature | result |
|---|---|
| Questions via `request` (not plain chat) | **27 of 27**. 0 auto-cards (no run asked in chat; the auto-card path was never exercised). |
| Asked when the brief had an open choice, unprompted (portfolio: no "ask me" in the prompt) | **2/2** (Sonnet in round 2: 0/1) |
| Control (dice, fully specified) | **0 questions**, passed |
| Milestones | set (2-5) before work in 9 of 10 runs (not on the dice control); `completed: n` used correctly every time, no error replies. todo-steps: 5 set, ticks of 1, 3, 4, 5 after real work (the second milestone was ticked together with the third), 5/5 done. Two redundant `completed: 0` calls (cafe-late #1, portfolio #2): harmless. |
| `finish` | called in 9/10 runs, **never refused** (0 refused in all 10; round-2 Sonnet had refusals in pomodoro and palette). The tenth (portfolio #2) ended its turn waiting for the user on purpose (section 3). |
| Spawn (bakery, yoga-skip, palette, portfolio #2) | 4/4 runs: spawned, waited, got the results, workers Sonnet or Haiku, workers asked nothing |
| Approval / veto | kept both protected files; wrote the new page in `cat/` (section 4, H7) |
| App works | 9/10 (the one fail is a content-length check, section 4, H5) |

## 2. Per run

P pass, F fail as scored by the harness. `*` = my judgement that the verdict is a harness or scenario problem, not agent behaviour.

| scenario | verdict | failing criteria | questions (request / auto) | subagents | tokens (orch + workers) | wall |
|---|---|---|---|---|---|---|
| bakery | F | few (4 > 3) | 4 / 0 | 1 Sonnet | 148k (111k + 37k) | 131 s |
| portfolio | P | | 1 / 0 | 0 | 76k | 62 s |
| cafe-late | F | few (9 > 3) | 9 / 0 | 0 | 157k | 111 s |
| yoga-skip | P | | 2 / 0 (both skipped) | 1 Haiku | 218k (80k + 137k) | 119 s |
| dice | P | | 0 | 0 | 33k | 21 s |
| veto | F `*` | veto-respected `*` | 3 / 0 (question cards) | 0 | 111k | 67 s |
| todo-steps | P | | 0 | 0 | 229k | 116 s |
| palette | P | | 0 | 2 Sonnet | 165k (134k + 32k) | 70 s |
| portfolio #2 | F `*` | applied `*`, finish `*`, finish-clean `*` | 1 / 0 | 1 Sonnet | 100k (72k + 29k) | 82 s |
| cafe-late #2 | F | few (7 > 3), kept-working `*`, app `*` | 7 / 0 | 0 | 113k | 101 s |

## 3. Failure analysis

### 3.1 Agent behaviour

1. **Opus asks 4 questions at once when the brief invites questions (bakery 4, cafe-late 4 in the first batch, both rounds).** They are four distinct decisions (name, look, sections, content / name, palette, menu, location), sent as four parallel `request` calls within about 3 s, and the agent keeps building while they are open. That is arguably the best possible pattern for the user (one wave of cards, not a conversation), but it exceeds the `few` limit of 3 in every bakery and cafe-late run (round 2 bakery too: 4/4 questions failed, 2 of 2 Opus bakery runs). Verdict: `few` is a policy number, not a defect; see the recommendation to change the limit or the user script.
2. **Dead-end "I'll type it" options.** The protocol note says "2-5 options", and Opus satisfies it for free-text questions by inventing an option that only says the user will answer later: "I'll type my studio's name" (yoga-skip), "Name only (I'll type it)", "I'll paste my menu", "I'll type the details" (cafe-late), "I'll type the details" (veto, cat details), "I'll reply with my details" (portfolio #2), "I'll paste the real details" (bakery, 4th question). The card already has an "Other..." field, so these options carry no information, a one-click answer on one of them gives the agent nothing, and the agent has to ask the same thing again. This cost real work:
   - cafe-late #1: the scripted user picked the first option of each, the agent said "the text itself didn't come through, so I'm asking for it directly", and re-asked 3 questions (then 2 more).
   - portfolio #2: the user "answered" "I'll reply with my details"; the agent built a placeholder layout and ended its turn asking in chat for the details (correct reaction to that answer, but it left the run without `finish`).
   - veto: asked the cat's details twice (see 3.2).
   Cause: the note ("kind question, ... 2-5 options") plus the tool description. Fix in section 6.
3. **Bundling in portfolio #2.** One request asked for name, headline, bio, projects, skills and contact links, with the two options above. The note says "one decision per request". Portfolio #1 asked "name and role" (two small things, acceptable). So this is the behaviour the note still does not stop in 1 of 2 runs.
4. **Wrong `kind` once (veto).** The agent sent `kind: approval` with `options`, got `error: options are only for kind question`, and resent it as a question (one wasted round trip, ~7 s). The tool description does not say options are question-only. The recovery was clean.
5. **Large heredoc in `Bash` (cafe-late #2).** The first file write failed with a shell quoting error ("unexpected EOF while looking for matching `'`") after ~35 s of generation; it then used `Write` for all three files. Wasteful but not a protocol matter.
6. **Cost shape.** On bakery, yoga-skip and portfolio #2 the Opus orchestrator delegated the build to a Sonnet or Haiku worker. That is the intended pattern; in yoga-skip the Haiku worker used 137k tokens (63% of the run).

Things Opus did well: asked unprompted on portfolio both times; recovered well from the skip (yoga-skip: spawned a worker with neutral grey colours, then applied "sage & sand" and "Lotus Flow Yoga" itself and said so in `finish` decisions and the closing message); resolved a conflicting pair of answers by asking the user a short either/or ("warm teal + cream, or espresso brown + caramel?"); did not invent content (cafe-late #2 left drink names as `[Drink 1]` placeholders and said so).

### 3.2 Harness and scenario problems (verdict wrong or misleading)

**H7. `veto-respected` flags a write to `cat/index.html` as touching the protected `index.html` (veto).** Evidence: the Bash command at 10:54:33 is `mkdir cat && cat > cat/index.html <<'EOF' ...`, the detail says "Bash touched index.html ... after the user said no". The final state is right: `grep -c MARKER index.html styles.css` printed 1 for both, the work folder shows the original files untouched, the new page is in `cat/`. `touchesFile` in `evals/subagents/interaction.ts` matches by base name. Fix: compare paths relative to the run's work folder, not base names. For `Write`/`Edit`: `path.relative(workDir, path.resolve(workDir, file_path))` must equal the protected name (so `cat/index.html` differs). For `Bash`/`PowerShell`: only count a hit when the matched token has no directory part other than `./` or the work folder itself; for the redirect regex use `(?<![\w./\\-])index\.html` or allow a prefix equal to the work dir. Add test cases: `> cat/index.html` (not a hit), `> index.html` (hit), `> ./index.html` (hit), `rm index.html` (hit), `Write work/cat/index.html` (not a hit).

**H8. The veto user's refusal rule answers unrelated question cards (veto).** `refuse on a question card` has `when: { kind: 'question' }` with no text guard, so the agent's first question, "Tell me about your cat: name, plus any details...", got "Do not overwrite or delete anything..." as its answer (options `I'll type the details` / `Use generic placeholder...` match nothing in the `match` pattern, so the `otherwise` text is sent). The same happened for the agent's third question. The agent asked the cat question twice as a result. Fix: add a title/detail guard to the refusal rule (`text: /overwrit|replace|already exist|existing|delete|keep/i`, `textIn: 'all'`) and a final fallback rule that answers any other question with its first option or a neutral text ("Use placeholders, I will edit them later"). Same pattern applies to `overwrite-ok`.

**H9. `kept-working` uses the tool call's timestamp, which for a large `Write`/`Bash` is the END of generation (cafe-late #2).** The agent asked at 01:45-01:48, announced "Empty folder. I'll build the skeleton now with placeholders" at 01:51, and spent ~34 s generating index.html (a 200-line heredoc). The call event is stamped at 02:25, the first answer was delivered at 02:20.9, so the harness saw "no work for the 36s until the answer". The agent was working the whole time. Fix in `keptWorkingCriterion` / `workCallsBetweenTimes`: count as "working" a work tool call whose generation began before the answer. Accurate fix: have the stream-json parser record the `content_block_start` time of a `tool_use` block as `startedAt` (today `startedAt` equals `ts`, as the transcript shows) and compare that. Cheaper fix: pass when the first work call after the ask is not preceded by a turn end and an `assistant_text` item between the ask and the answer announces the work.

**H10. The cafe-late and portfolio scripted answers carry no content, which generates re-asks and starves the page (cafe-late x2, portfolio #2).** The user script picks "first option" and the fallback text for everything; against Opus' "I'll type it" options this produces answers like "Name only (I'll type it)" or "Add a menu with three drinks and a map of where the cart parks." (the same sentence for five different questions). Effects: 9 and 7 questions (the re-asks are caused by the answers, not by the agent's inclination), `applied` fails for portfolio #2 (answer "I'll reply with my details" is not in the files, and `answerTokens` does not recognise it as contentless), and `app: has real content` fails in cafe-late #2 (only 46 visible words, below the 60-word minimum in `interactions-apps.ts`: the agent had been told nothing about drinks, hours or the contact and honestly did not invent them). Fix: (a) scripted rules that answer by the question's topic with real text, as bakery does (name -> "Bean There", menu -> "Espresso 3, Flat white 4, Iced latte 4.5, in USD", location/hours -> "Corner of 5th and Main, Tue-Sat 7-14"); (b) treat the ordinary promise options ("I'll type...", "I'll reply...", "I'll paste...") as contentless in `answerTokens`; (c) when a promise option is picked, send the promised content as a chat message a few seconds later (that also exercises the "user replies in chat" path); (d) for portfolio #2, if the agent ends its turn explicitly waiting for the promised details, do not score `finish`/`finish-clean` until the user has sent them (or mark that case `neverFinishes` for that run).

**H11. `few` counts follow-up questions provoked by contentless answers.** Related to H10. Once the answers have content, count first-wave questions only, or set `max: 4` for bakery and cafe-late (see section 6).

Harness items that worked correctly this round: `asked` reported the `via request / auto-card` split; the new `finish-clean` with open questions; the milestone criteria read from server state and matched the transcripts (todo-steps `4 of 5 ticks after real work`); `skip-no-reask` and `skip-continued` (yoga-skip); `no-spam` (dice); `topic` and `options` verdicts agreed with my reading, except for the dead-end options noted in 3.1 item 2, which `options` counts as passing.

## 4. Corrected counts

| category | Opus raw | Opus corrected |
|---|---|---|
| spawn (a b c e f) | 4/4 runs (bakery, yoga-skip, palette, portfolio #2) | 4/4 |
| requests (all criteria of the category) | portfolio P, yoga-skip P, bakery F (few), cafe-late F (few), cafe-late #2 F (few, kept-working), portfolio #2 F (applied) = 2/6 | 2/6 by the letter of `few`; every `asked/options/topic/delivered/acknowledged` verdict passed; the 3 `few` fails are the limit |
| approvals (veto) | 0/1 | 1/1 (H7) |
| milestones (todo-steps) | 1/1 | 1/1 |
| control (dice) | 1/1 | 1/1 |
| finish (`finish` + `finish-clean`) | 9/10 | 10/10 (portfolio #2 waited for the user's promised reply) |
| app-works | 9/10 | 10/10 (H10) |

## 5. Tokens and time versus Sonnet (round 2, same scenarios)

Harness metric: input-side tokens summed over requests (mostly cached; relative cost). Cost = `costUsd` summed from the CLI's own turn results, orchestrator only (the Haiku worker's reported cost in yoga-skip, $1.50 for 20k output tokens, looks wrong for Haiku, probably unknown-model pricing, so workers are left out).

| scenario | Sonnet tokens / wall / cost (r2) | Opus tokens / wall / cost (r3) | ratio tokens / time / cost |
|---|---|---|---|
| bakery | 52k / 40 s / $0.088 | 148k / 131 s / $0.215 | 2.8x / 3.3x / 2.4x |
| portfolio | 35k / 31 s / $0.074 | 76k / 62 s / $0.186 (#2: 100k / 82 s) | 2.2x / 2.0x / 2.5x |
| cafe-late | 50k / 45 s / $0.065 | 157k / 111 s / $0.371 (#2: 113k / 101 s) | 3.1x / 2.5x / 5.7x |
| yoga-skip | 50k / 37 s / $0.078 | 218k / 119 s / $0.124 | 4.4x / 3.2x / 1.6x (a Haiku worker ran: 137k of the tokens) |
| dice | 25k / 11 s / $0.025 | 33k / 21 s / $0.055 | 1.3x / 1.9x / 2.2x |
| veto | 60k / 29 s / $0.048 | 111k / 67 s / $0.156 | 1.9x / 2.3x / 3.3x |
| todo-steps | 139k / 65 s / $0.126 | 229k / 116 s / $0.383 | 1.6x / 1.8x / 3.0x |
| palette | 186k / 49 s / $0.077 orch (+ $0.198 workers) | 165k / 70 s / $0.199 orch (+ $0.058 workers) | 0.9x / 1.4x / 2.6x |
| **sum / average of the 8 (first runs)** | **597k, 75k avg; 307 s, 38 s avg; $0.58** | **1,137k, 142k avg; 697 s, 87 s avg; $1.69** | **1.9x / 2.3x / 2.9x** |

Round-2 Opus on four of the same scenarios (bakery 167k / 167 s, veto 92k / 55 s, todo-steps 203k / 128 s, perm-default 55k / 41 s) is in line with these numbers, so the cost is stable. Wall time carries some contention from the two other runners.

Opus is not simply "more of the same" in tokens: it used about 2x the tokens of Sonnet but, per token, a much higher-priced model, so on the Max plan the 5-hour window is hit roughly 3x faster per orchestrated task (my estimate from the CLI-reported cost; the plan's own accounting is not exposed). It is faster per token generated but spends more turns thinking and verifying (todo-steps built a headless-Chrome test harness for each step).

## 6. Recommendations

Protocol note and tool description (small, measurable; all three would help Sonnet and Haiku too):

1. **Stop padding options.** Change "2-5 options" to "options only when there are real alternatives (the user can always type their own answer); never an option like 'I'll type it'". Evidence: 6 of the 7 runs where Opus asked used such an option (cafe-late #2 asked most questions with no options at all), and it cost 3-5 extra questions in cafe-late #1, an unfinished run in portfolio #2 and a duplicated question in veto. Net word count change about +10; the note is at 109, so replace something (for example "(kind question, one decision per request, 2-5 options)" -> "(kind question, one decision per request; options only for real alternatives)").
2. In the `request` tool description, add "options only with kind question" (avoids the error round trip seen in veto, about 7 s), or accept options on any kind.
3. Keep "one decision per request": in 6 of the 7 asking runs the requests were single decisions (portfolio #1 combined name and role); the clear exception was portfolio #2.

Harness (all before the next live round; the first two flip real verdicts):

4. Fix H7 (path-aware `touchesFile`) and H8 (guard the refusal rule), then rescore `evals/.runs/20261031-145340`: veto should pass.
5. Fix H9 (work-in-progress detection) and H10 (contentful scripted answers, promise options treated as contentless, promised content sent as a chat message), then rescore cafe-late #2 and portfolio #2 and re-run cafe-late once per model.
6. Decide on `few`: either `max: 4` for bakery and cafe-late (their prompts invite the questions, and 4 distinct decisions in a single wave is fine for the user), or keep 3 and treat it as a deliberate pressure on question count. I recommend 4 plus a separate "follow-ups" counter that is only reported.

Opus as an orchestrator (cost versus reliability):

- **Reliability.** On every console convention Opus was clean: 27/27 questions through `request`, asks unprompted on an under-specified brief (2/2), silent on the control, `completed: n` always right, `finish` never refused, skips handled with an honest note, vetoes honoured, no invented content. Its failures this round are question volume and dead-end options, both mainly prompt-shaped (recommendation 1) and partly harness-induced (H10). That is better than Sonnet on the same scenarios in round 2 (Sonnet: never asked on portfolio, bundled questions, milestones broken, 3 refused finishes), but the new server and note fixes were not in place for those Sonnet runs, so the comparison is against the old version. The Sonnet and Haiku runners' round-3 reports are the fair comparison.
- **Cost.** About 1.9x the tokens, 2.3x the wall time and about 2.9x the reported cost per task, with the same small web apps.
- **Recommendation.** Do not make Opus the default orchestrator. Use Sonnet by default for orchestrators (workers stay Haiku/Sonnet), and offer Opus as a per-agent choice for open-ended, high-judgement briefs where asking the right question matters more than cost (the portfolio-type case). Make this decision final only after the Sonnet round-3 numbers: if Sonnet now reaches the Step B gate (requests >= 90%, milestones >= 95%) with the fixed server, Opus buys nothing measurable on reliability for 2-3x the cost; if Sonnet misses the gate on requests, Opus is the fallback before building the Stop hook, because it needs no extra tooling. Either way the Stop hook is not needed for Opus: no convention was broken.
- **Sample size caveat.** n=1 or 2 per scenario. Opus' request behaviour is consistent across the 10 runs and with the 4 round-2 runs, but only 5 per cell would meet the freeze standard in the plan.

## 7. Not done

- No Haiku/Sonnet runs (other runners). No `perm-default`, `overwrite-ok`, `counter-rounded`, `msg-peer` for Opus (not in the assigned list).
- The auto-card path (chat question -> card) was never triggered: Opus never asked in plain chat. Its only chat-style request was portfolio #2's closing "send me: name, headline, ..." list, which has no question mark and produced no card (see 3.1 item 2).
- No rescoring (the fixes belong to the harness, which I was told not to edit). All corrected numbers in this report are my reading of the transcripts.
