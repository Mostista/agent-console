# Verify: subagents, questions, milestones, finish (Step E of docs/mcp-reliability-plan.md)

Ten minutes on a real small project. Everything below passed 95-100% in the evals (docs/evals/history.md, round 5); this is the check that real use matches. Dev server: `npm run dev`, open http://127.0.0.1:5173. Permission mode Bypass unless a step says otherwise.

1. **Create an orchestrator.** New agent, role Orchestrator (default model is now Sonnet), working folder = an empty folder. Give it: "Build a small static site for a yoga studio: index.html, styles.css, app.js with a class schedule and a booking form. Ask me about the important design choices."
   - [ ] Within ~10 s the node shows milestones (3-5 for the work, none named "ask" or "finish").
   - [ ] A question card appears in the inbox (Requests count in the stats line goes up) with options for the look, free text for names.
   - [ ] The agent keeps working while the card is open (files appear in the folder).
2. **Answer and skip.** Answer one card by clicking an option; skip another.
   - [ ] The agent's chat shows the `[console]` notice; the chosen option shows up in the files; the skipped one is decided by the agent without re-asking.
   - [ ] At most three questions in total.
3. **Spawn.** Tell it: "Split the remaining work between two subagents and combine their results."
   - [ ] Two subagent nodes appear under it; its chat shows "Started <name>" cards; it waits (no new tool calls) until both `[result from]` cards arrive, then continues.
   - [ ] Each subagent moves to the shelf when done; its report has the parent under "worked with".
4. **Milestones tick as it goes.** Watch the bar: it should advance one step at a time, not jump 0 to 5 at the end.
   - [ ] If a trailing item like "Review and finish" is left, `finish` closes it and the item shows the dashed "closed at finish" cue (hover title), not a normal tick.
5. **Finish.** When it finishes:
   - [ ] It moves to the shelf; the report popover shows outcome, decisions (the skipped choice listed), worked-with, and "closed at finish" if any.
   - [ ] No question of yours is left open in the inbox; if you answer late, the answer is not lost (Revive shows it in the chat).
6. **Control: no spam.** New orchestrator, fully specified brief: "Make a dice roller page: one button, shows 1-6, index.html + app.js, blue button." 
   - [ ] Zero questions; milestones set and ticked; finished within ~1 min.
7. **Default permission mode.** Settings → permission mode Default; ask an agent to delete a file.
   - [ ] A blocking approval card appears; Deny keeps the file; Allow deletes it.
8. **Plain chat ask (safety net).** Ask a Haiku orchestrator something under-specified without "ask me": if it asks in chat instead of a card, 
   - [ ] a card still appears (source: chat) and typing a reply in its chat resolves it "(replied in chat)".
9. **Tokens.** Open the token panel for the orchestrator after step 5.
   - [ ] Mostly cache reads; context well under the handoff threshold; the finish turn is the last one.

Anything that fails: note the step number and what you saw in docs/DESIGN-QUESTIONS.md or tell the builder; the eval harness has a scenario for each step.
