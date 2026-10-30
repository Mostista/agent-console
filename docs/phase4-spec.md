# Phase 4 spec: the user's decisions (2026-10-31)

Phase 4 from BUILD-PLAN: graph hierarchy, sprites + in-place animations, live talking edges, Completed shelf, completion reports, header counts. Plus the global Settings page with notifications and the per-agent Timeline, which the user asked for in the same round. The mockup (`docs/mockups/main-screen.html`) stays the visual spec; these answers fill its gaps.

## Graph layout
- Automatic tree layout, top to bottom: orchestrator on top, its workers in a row below.
- The user can drag any agent; the position is remembered. A "Tidy up" control re-runs the auto layout.
- Agents that report to nobody sit together in their own loose group beside the teams.
- An orchestrator can be collapsed with a chevron under its card: the team folds into one stacked card ("N workers · M working"). Clicking expands it again.
- Minimap: only appears when the agents don't fit on screen; hidden otherwise.

## Lines between agents
- Reports-to lines: solid, smooth curves (not elbows, not straight).
- Talking now: when one agent messages another, the line between them turns amber with dashes flowing from sender to receiver, AND a small amber dot travels along it once per message. It fades out about 10 s after the last message.
- Agents that are not linked but talk to each other (the messaging setting allows anyone by default): a temporary curved amber line appears only while they talk, then fades. No permanent line.
- No "waiting on" dotted line (the user declined it).
- Clicking a line opens a small popover with the messages those two agents exchanged, newest first, each with a link to that chat.

## Sprites
- Subtle in-place animations only, no movement across the graph:
  - working: small bob
  - waiting on the user: gentle amber "!" blink
  - idle: very slow breathe
  - error: brief red flash, then still
  - finished: greyed out, still
- Respect `prefers-reduced-motion`.

## Finishing and the Completed shelf
- An agent can finish itself through a new console-mcp `finish` tool (it writes its report). The user can also use "Mark as finished" in the right-click menu (Session group).
- Mark as finished confirms only when the agent is working ("Stop its current work and finish?"); an idle agent finishes at once.
- A finished agent's process stops (no tokens, frees memory). It moves off the graph onto the Completed shelf at the bottom of the graph (collapsible, as already agreed).
- Revive brings it back to the graph and continues the exact same conversation (full resume, always; the user chose this knowing a cold cache costs full price).
- The shelf has a "Remove all" button (archives them; history stays in the database). Right-click → Remove for a single one.
- If an agent finishes without writing a report (marked by the user, or crashed): build a free summary from what the console knows (milestones, who it messaged, its last message). Zero tokens.

## Completion report
- The format the user approved: **Outcome** (what the agent did) / **Worked with** (agents it collaborated with; pre-filled from the console's message log) / **Decisions worth knowing**, plus a small meta line with finish time, duration and tokens.
- Clicking a finished agent on the shelf opens the report as a popover over the graph, with "Open chat" and "Revive" buttons.

## Stats line
- The tree on the stats line gets a grey "✓ N done" branch under idle once anything has finished. Clicking it opens the Completed shelf.

## Global Settings page
- The sliders icon at the top right opens a Settings tab (like an agent tab) with sections:
  - Notifications
  - Agents: the messaging rule (moves here from the per-agent Settings tab), defaults
  - Permissions
- App-wide settings move out of the per-agent Settings tab; the agent tab keeps only that agent's own settings.

## Notifications (all configurable in Settings → Notifications)
- Desktop notifications (browser Notification API) for each of these, each with its own on/off toggle and sound toggle:
  - an agent is waiting on you (blocking request): on by default, sound on by default
  - an agent finished (shows its outcome line): on by default, sound off
  - any new request (non-blocking questions, suggestions): off by default
  - errors and limits (agent crashed, near the 5-hour or weekly Max limit): off by default
  - milestones: every X milestones, X configurable (default 5); a setting picks team-wide total or per agent
- When: a setting, default "only when the console isn't the tab you're looking at", alternative "always".
- Clicking a notification focuses the console and opens the relevant agent or the inbox.

## Timeline tab (agent panel)
- A compact event list, newest first, one line per event: started, milestone reached, messaged X, asked you Y, handed off, finished, errors.
- Filter chips by event type.
- Per agent only. No team-wide timeline in this phase.
