# Phase 4: click-through checklist

Open http://127.0.0.1:5173 (if it doesn't load, run `npm run dev` in C:\agent-console). Tick each item.

## Graph
- [ ] The orchestrator sits on top with the researcher below it, joined by a smooth curved line. bob (no team) sits beside them.
- [ ] Drag an agent somewhere else, reload: it stays there. The "Tidy up" button in the zoom group (bottom left; hover to see its name) puts everything back.
- [ ] The small round knob under the orchestrator folds its team into one stacked card ("1 worker · …"); click again to unfold.
- [ ] Zoom out below ~75%: cards switch to a compact form (sprite, name, status dot) that stays readable.
- [ ] Ask one agent to message another (e.g. tell the orchestrator "message the researcher: hi"). The line between them turns amber with flowing dashes and a dot travels along it; it fades ~10 s later.
- [ ] Click that line: a popover lists their messages with "Open chat" links.
- [ ] Sprites move subtly in place: working bobs, idle breathes, waiting on you blinks an amber "!".

## Finishing
- [ ] Right-click an idle agent → Session → Mark as finished. It leaves the graph and appears on the Completed shelf at the bottom; the stats tree gains "✓ 1 done".
- [ ] Click it on the shelf: the report opens (Outcome / Worked with / Decisions, plus "finished … · … tok"). Open chat shows "Finished · Revive to continue" instead of the message box.
- [ ] Revive brings it back to the graph with its whole conversation.
- [ ] Give an agent a small real task; when done it calls `finish` by itself and writes its own report.
- [ ] "Remove all" on the shelf clears it (history stays saved).

## Settings, notifications, timeline
- [ ] The sliders icon (top right) opens a Settings tab: Notifications, Agents, Permissions.
- [ ] Click "Allow desktop notifications", then "Send a test".
- [ ] Switch to another window, make an agent need your approval (permission switch on Default): a notification with a chime appears. Clicking it opens the console.
- [ ] Each agent's panel has a Timeline tab: started, milestones, messages, finished, with filter chips.
