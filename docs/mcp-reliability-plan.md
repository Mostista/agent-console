# Making agents work with the console reliably (2026-10-31)

The worry: models don't interact well with the MCP (they ask in chat instead of `request`, confuse milestone indexes, finish early), and more broadly that the MCP layer could stop models from working properly with each other.

This plan says what the evidence shows, what the root cause is, which methods fix it in order of reliability, and how we execute and measure it.

## 1. What the evals showed (58 live runs so far)

Three rounds: baseline (15 runs), round 2 Haiku (28), round 2 Sonnet + Opus (20). Each run builds a real small web app with a simulated user answering the inbox.

| Feature | Result | What it depends on |
|---|---|---|
| Spawning subagents, waiting, getting results back | **100%** (Haiku, Sonnet, Opus) | The console delivers results automatically; the model only has to call `spawn` |
| Permission prompts (approve / deny) | **100%** | The CLI raises them, not the model |
| Approvals before risky actions, vetoes respected | **~95%** | One clear sentence in the prompt + inbox |
| The user stepping in mid-task | **100%** | Plain chat message |
| Agent-to-agent `message` | **100%** (3/3) | A tool shaped like sending a message |
| The app actually works in a browser | **93–100%** | Normal Claude Code ability |
| Milestones | Haiku ✅ after fix; Sonnet ❌ reads `done: N` as a count | A console-specific convention the model must remember |
| Requests: using `request` instead of asking in chat | Haiku 36%, Sonnet ~75%, Opus ~90% | Same |
| One decision per question, with options | Sonnet bundles 2–5 into one | Same |
| Not finishing with a question still open | Haiku fails on late answers | Same |
| Asking instead of inventing placeholders | Sonnet writes "Your Name" | Judgement + wording |

**The pattern is clear.** Everything that mirrors what Claude already does on its own, or that the console does for the model, is at 95–100%. Everything that asks the model to remember a console-specific rule fails 10–60% of the time, more on smaller models.

## 2. Answer to the big doubt: does the MCP get in the way of models working together?

No, and the data says so: the collaboration paths (spawn → result → combine, message → reply) are the most reliable parts of the whole system. The MCP is only a transport; the console does the delivery.

What *does* get in the way is any convention that lives only in the system prompt. Models treat the protocol note as advice, not as rules, and advice is followed probabilistically. So the plan is not "write better instructions"; it is "stop needing them".

## 3. The methods, in order of reliability

Use the highest level that fits each feature. Lower levels only as backup.

**Level 0: Capture instead of instruct.** The model behaves like normal Claude; the console reads its stream and does the bookkeeping. Nothing to remember, zero failure modes, zero extra tokens.
- Subagent results: the final reply *is* the result (done, 100%).
- Milestones from Claude's native to-do list (`TodoWrite`) instead of a `milestones` tool, if the measured token cost is small (being measured now).
- A question at the end of a turn becomes an inbox card automatically, options parsed from the text (being built now). The model can ask in chat, as it naturally would, and the user still gets a card with buttons.
- "Worked with" on reports from the message log (done).

**Level 1: Make the tool impossible to misuse.** Where a tool is still needed, it validates itself and its reply tells the model what to do next.
- `finish` refused while milestones are open, subagents are running, or a question is unanswered. The refusal names them (done / being built).
- Milestone progress as an unambiguous count (`completed: n`) with an explicit error instead of clamping, if TodoWrite is too expensive.
- `request` with options: validated 2–6; one decision per call enforced by refusing titles with several question marks or "and" joins of two questions (cheap heuristic, tested).

**Level 2: CLI hooks (the model can't skip them).** A Stop hook runs each time an agent tries to end its turn. It asks the console whether anything is left undone and, at most once per check, sends the agent back with one line. Zero tokens when nothing is wrong.
- Only if Levels 0–1 leave a feature under 95%. Candidate: "ended the turn without `finish` or a question, with all milestones done".

**Level 3: Prompt wording.** Last. One sentence per rule, measured with A/B runs, kept under 110 words total. The evals showed wording alone moved Haiku from 36% to ~70% on requests, never to 95%.

**Not doing:** long instruction blocks, "ALWAYS/NEVER" shouting, per-model prompts, retries that burn tokens.

## 4. Execution plan

Each step has a gate. Nothing moves to the next step before the gate passes on the eval harness.

### Step A (running now)
- Server fixer: TodoWrite measurement and decision; chat-question → inbox card; `finish` guard for open questions; protocol note rewritten to ≤110 words with the three findings (use `request`, one decision per question with options, ask instead of inventing).
- Scoring fixer: the 9 harness bugs; `--rescore` of all stored runs so we know the true round-2 numbers.
- Haiku auditor: 12 runs checked by hand against the automated verdicts; uncaught behaviour problems listed.
- Gate: all three merged, tests green, rescored report written.

### Step B: Round 3 live evals (next)
- Haiku, Sonnet, Opus orchestrators; the request and milestone scenarios × 3 runs each; the no-questions control (dice) × 3; spawn apps × 1 per model as regression.
- ~45 runs, run by two Sonnet runners in parallel with the usage guard (stop above 80% of the 5-hour or 75% of the weekly window).
- A Haiku auditor re-checks 10 runs by hand.
- Gate: requests ≥ 90% and milestones ≥ 95% on all three models; control 100% silent; nothing that was 100% regresses.

### Step C: Decide on the Stop hook
- If any core category is still under 95% after Step B, build the Stop hook (Level 2) for exactly that gap, measure its firing rate and token cost, re-run only the failing scenarios.
- If everything is ≥ 95%, skip it. A hook that never needs to fire is dead weight.

### Step D: Prompt polish and freeze
- One A/B round on wording only for anything between 90% and 95%.
- Freeze the protocol note and the tool descriptions. Record final pass rates and the per-request token cost in docs/evals/final.md.
- Gate: ≥ 95% on every core category on Haiku, Sonnet and Opus over ≥ 5 runs per scenario; control 100%.

### Step E: Hand over for your verification
- A click-through checklist: create an agent, give it a real small project, watch it spawn, answer a design question from the inbox, watch the result land, see the report on the shelf.
- Then phase 5 proper (orchestrator playbook, governor) builds on a lifecycle we know works.

## 5. How we measure (so this is evidence, not hope)

- The harness runs real `claude` processes on isolated servers, never your data, with a simulated user answering the inbox from a script.
- Every run is scored per criterion; every failure is read from the transcript and classified as *agent behaviour* or *harness bug* before anything is changed.
- A Haiku auditor spot-checks verdicts by hand each round, so the harness itself is tested.
- Budget per round ~45 runs ≈ 10–12M input tokens, mostly cached. The usage guard stops runs before they bite your limits.
- Sample size: 3 runs per cell gives direction; 5 per cell is the freeze standard.

## 6. Risks and what we do about them

| Risk | Mitigation |
|---|---|
| TodoWrite costs too many tokens per request | Measured first; fall back to `completed: n` |
| Auto-cards from chat questions fire on rhetorical questions | Tested heuristic with many negative examples; cards auto-resolve when you reply in chat; no cost if wrong |
| Haiku never reaches 95% on requests | Level 2 Stop hook; or default orchestrators to Sonnet while workers stay Haiku (the research already recommends Haiku workers, not Haiku orchestrators) |
| Over-asking after "ask instead of inventing" | The dice control scenario is in every round; the ≤3 questions criterion stays |
| Evals pass but real use differs | Step E is your own verification on a real project before phase 5 |

## 7. What I need from you

Nothing right now. Two decisions may come up after Step B:
1. If Haiku orchestrators stay under 95% on requests: build the Stop hook, or recommend Sonnet for orchestrators?
2. If TodoWrite is borderline on tokens (say 1,000–2,000 per request before caching): use it anyway for naturalness, or keep the leaner tool?
