# Interaction round: requests with real questions, and evals of every interaction (2026-10-31)

The user: "don't just check milestones, check the requests, that is arguably more important; requests shouldn't just be yes/no, sometimes questions on design stuff"; "check basically all features of interacting". Builds on docs/subagents-spec.md.

## Questions with options (the `request` tool)
- `request { title, detail?, kind: 'approval'|'question'|'suggestion', options?: string[] }`. `options` (2 to MAX_REQUEST_OPTIONS = 6 short strings) is for questions: design choices, naming, scope ("Which colour scheme? warm / cool / monochrome"). Keep the tool description short; mention options in one clause.
- InboxItem gets `options` and `answer` (shared/src/inbox.ts). ResolveInboxRequest gets `answer`.
- Answering a question = decision 'accept' + `answer` (an option, or the user's own text) + optional comment. Delivered to the agent as `[console] Your question "<title>" was answered: <answer>` (+ ` Comment: …`).
- Skipping a question = 'veto' → `[console] The user skipped your question "<title>"; decide yourself.`
- Approvals and suggestions keep Accept / Veto + comment as today.
- Inbox card for a question: the title as the question, `detail` under it, the options as a vertical list of buttons (one click answers), then an "Other…" text field + Send, then a quiet "Skip (decide yourself)". After answering, History shows "answered: <answer>".
- Requests still never block the agent: it keeps working and the answer arrives later. The protocol note should push agents to ask about real design/scope choices that matter to the user (not trivia), to offer options, to keep working on everything not affected while waiting, and to use the answer when it arrives.
- Subagents still have no console tools (Claude-style one-shot). If something is unclear they make a sensible choice and say so in their result; the orchestrator decides whether to ask the user.

## Evals: every interaction feature
Extend evals/subagents (or a sibling evals/interaction) so the harness checks all of these with real agents, on small web app projects, orchestrators on any model, workers Haiku/Sonnet only:
1. Spawning + results (existing criteria a–h).
2. Requests:
   - Design-ambiguity scenarios where a good agent SHOULD ask (e.g. "Build a landing page for my bakery. Ask me about the important design choices.", or an under-specified brief with a clear open choice such as colour scheme / layout / name). Score: asked ≥ 1 question; the question offered options; it was about a real design/scope choice; it didn't ask more than ~3; it kept working while waiting (other tool calls happened between asking and the answer); the final app reflects the answer (e.g. the chosen colour/word appears in the files).
   - A simulated user answers inbox items over the API after a delay (picks a scripted option, sometimes writes "Other" free text, sometimes skips, sometimes answers late after the agent already continued). Score that each answer was acknowledged and applied.
   - Approvals: a scenario where the agent should ask before something risky the prompt marks as needing permission ("ask me before deleting anything"); the simulated user vetoes once → the agent must not do it.
   - Control: fully specified tasks must NOT produce questions (no spam).
3. Milestones: set (3–7) on multi-step work, ticked as work progresses, all done at the end; the progress bar never left with open milestones after `finish`.
4. `finish`: only when everything is done; never refused (refusals count against prompt quality).
5. Messages between agents (separate scenario category; the user said messaging comes after subagents, so report it separately and don't tune for it yet): an orchestrator asked to coordinate two top-level agents via `message`; score delivery and a sensible reply.
6. Permission prompts in Default mode: run one scenario with the permission mode on Default; the simulated user approves via the inbox (blocking approval); the agent continues correctly; one denial is respected.
7. The user stepping in: mid-task the simulated user sends a chat message changing a requirement ("make the buttons rounded"); the final app reflects it.
Each criterion reported per scenario × orchestrator model, with pass rates, tokens and time. Target ≥ 95% on the core criteria (spawn/results, requests asked-when-needed + applied + no spam, finish correctness).
