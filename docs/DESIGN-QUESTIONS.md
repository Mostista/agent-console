# Design questions

Log here any UI situation the mockup ([mockups/main-screen.html](mockups/main-screen.html)) does not cover.
Do not invent UI to fill the gap: implement the closest mockup pattern, add an entry, and move on.
The lead resolves entries and updates the mockup.

## Template

```
### <short title>
- Phase / file:
- What the mockup doesn't cover:
- What I did meanwhile (closest mockup pattern):
- Options I see:
- Status: open | resolved (answer)
```

## Open

### Agent panel tabs: Requests / Timeline / Milestones
- Phase / file: phase 2 / AgentPanel.tsx
- What the mockup doesn't cover: The mockup panel has five tabs; this phase has data for two.
- What I did meanwhile (closest mockup pattern): Showed only Chat and Settings. The other three are omitted rather than shown disabled, so nothing looks broken. They come with phases 3, 4 and 5.
- Options I see: (a) omit until built (current); (b) show them greyed out with a "soon" tooltip.
- Status: open
- Phase 3 update: Requests and Milestones tabs are built (Chat, Requests, Milestones, Settings). Timeline is still omitted; it needs phase 5 data.
- Phase 4 update: the Timeline tab is built (Chat, Requests, Milestones, Timeline, Settings). The agent's Settings tab now holds only that agent's own settings; the app-wide ones moved to the global Settings tab.

### New agent form
- Phase / file: phase 2 / NewAgentModal.tsx
- What the mockup doesn't cover: There is no design for creating an agent.
- What I did meanwhile (closest mockup pattern): A centred modal (520px) built from the mockup's popover and panel patterns: panel background, border-hi hairline, 8px radius, the .pop shadow, .set-sec rows, the same select/segmented/sprite-grid controls as Settings, and a .btn footer. Fields: name, role (worker default), model, effort, token mode, sprite, prompt. Choosing a role also moves the model and sprite to the server's role defaults unless you already picked them. The primary button is the light "solid" style from the send button (not amber). On success the new agent opens in its own tab.
- Options I see: (a) modal (current); (b) a slide-over like the agent panel; (c) an inline card on the Graph.
- Status: open

### Token mode: plain-language rows
- Phase / file: phase 2 / SettingsPane.tsx
- What the mockup doesn't cover: The mockup's mode hints are terse mono lines ("~9k � keeps default system prompt").
- What I did meanwhile (closest mockup pattern): Kept the mockup's segmented control and clickable hint rows, but each row now carries the full plain-language explanation as sans text (12px), with a small mono "recommended" / "experimental" tag under the name. Label column widened from 68px to 88px. Numbers follow the brief (26k / 6k / 5k), not the mockup (27k / 9k / 6k).
- Options I see: Keep as is, or decide whether the figures in the mockup should be updated.
- Status: open

### Handoff slider range and default
- Phase / file: phase 2 / SettingsPane.tsx
- What the mockup doesn't cover: The mockup slider runs 50k to 400k with 200k default; the brief and server default say 50k to 300k, 100k default.
- What I did meanwhile (closest mockup pattern): Used the brief: 50k to 300k, ticks "50k / 100k default / 300k", step 10k. The value shown in mono, and the hint "Hands off to a fresh session at this size to keep each step cheap." sits under the ticks.
- Options I see: Update the mockup, or confirm the range.
- Status: open

### Graph tab layout (placeholder until phase 4)
- Phase / file: phase 2 / GraphView.tsx
- What the mockup doesn't cover: Phase 4 draws the hierarchy with edges. Until then there is no layout data.
- What I did meanwhile (closest mockup pattern): Node cards from the mockup in a centred, wrapping row, 28/32px gaps, no edges, no milestone bar, no request chips, no inbox column, no zoom controls, no Completed shelf. Opening the slide-over shifts the cards left by half the panel width (the mockup shifts 90px, but its cards fill more of the canvas). Header summary reads "N agents � W working � I idle" and appends "E errors" only when there are some, so the parts always add up to the total.
- Options I see: Replaced wholesale by phase 4.
- Status: open
- Phase 3 update: the inbox column, request chips, the amber "!" and milestone bars are built. Edges, legend and the Completed shelf are still phase 4.

### Status vocabulary and dot colours
- Phase / file: phase 2 / agentView.ts
- What the mockup doesn't cover: The mockup has Working and Idle only; the server has six states.
- What I did meanwhile (closest mockup pattern): working and starting: green dot, "Working" / "Starting". idle and waiting (process alive between turns): muted dot, "Idle" with the qualifier "not started" or "ready". stopped: muted, "Stopped". error: danger-red dot, "Error" plus the first line of the stderr tail. The tab dot follows the same colours. Amber is never used for status, since nothing needs attention yet (phase 3 requests will).
- Options I see: Confirm; decide whether an agent that finished a turn should read "Idle" or "Waiting for you".
- Status: open
- Phase 3 update: amber is now used for one status only: a tab or panel dot turns amber while that agent has a pending blocking approval (its tool call is waiting for you).

### Chat extras the mockup does not show
- Phase / file: phase 2 / chat/*
- What the mockup doesn't cover: Mockup transcript has only a streaming agent message, tool cards and a composer.
- What I did meanwhile (closest mockup pattern): Closest patterns: turn boundaries and session lines reuse the mockup's .fin-note (mono 11px between hairlines; danger colour for a failed turn); an optimistic user message is dimmed with a mono "sending" / "queued" tag next to the time; a failed send shows danger text with Retry / Dismiss link buttons; a "Jump to latest" pill (raised background, border-hi, 26px high) appears when scrolled up; a Stop button (.btn, 22px, in the composer footer) shows only while working; a tool still running shows a muted "running" pill and a failed one a danger "error" pill; errors are a danger-bordered mono block; a toast (raised background, danger hairline) reports failed saves.
- Options I see: Confirm or restyle.
- Status: open

### Panel header sprite size
- Phase / file: phase 2 / AgentPanel.tsx
- What the mockup doesn't cover: Mockup header uses a 48px sprite; the brief asks for 32px.
- What I did meanwhile (closest mockup pattern): 32px, vertically centred with the name and status lines.
- Options I see: Confirm.
- Status: open

### Permission "Default" mapping
- Phase / file: phase 2 / TabStrip.tsx
- What the mockup doesn't cover: The control says Default; the CLI/server value is `manual`.
- What I did meanwhile (closest mockup pattern): Bypass = bypassPermissions, Default = manual, Accept edits = acceptEdits, Plan = plan. Until phase 3 adds the permission prompt tool, non-bypass modes make tool calls that need approval fail inside the agent, so the control is functional but not yet useful beyond Bypass.
- Options I see: Phase 3.
- Status: open
- Phase 3 update: done. Outside Bypass the agents get `--permission-prompt-tool mcp__console__approve`; a blocking approval card appears in the inbox.

### Governor vs reviewer
- Phase / file: phase 2 feedback / roles
- What the mockup doesn't cover: The user added a "reviewer" role (reviews everyone's work). The plan also has a governor that periodically reviews the team.
- What I did meanwhile (closest mockup pattern): Kept 'governor' in the role type for internal use (phase 5) and hid it from every picker and from API input. Reviewer is a normal role with a default prompt.
- Options I see: Governor vs reviewer: should the periodic team review (add/remove agents) become a reviewer duty, so there is one reviewing role instead of two?
- Status: open

### Composer chips and menus
- Phase / file: phase 2 feedback / chat/Composer.tsx, Menu.tsx
- What the mockup doesn't cover: The mockup has one popover (usage) and no per-message model, effort or token-mode controls.
- What I did meanwhile (closest mockup pattern): Three mono muted chips in the composer footer (hover: raised background). Each opens a popover above it, styled like the usage popover (panel background, border-hi, 8px radius, .pop shadow, uppercase 11px group headings, hairline separators). Model rows are one line each (name, mono id, context window, check); effort and mode rows have a muted sub-line. A choice PATCHes at once and closes the menu. Esc closes the menu, not the panel.
- Options I see: Keep, or move model/effort/mode into one combined menu.
- Status: open

### Composer: Stop replaces Send, attachments, @ and / menus
- Phase / file: phase 3 fix / chat/Composer.tsx, styles/composer.css
- What the mockup doesn't cover: A stop control in the composer, attached images and files, and suggestion lists above the box. The mockup's composer is a textarea, a chip line and one send button.
- What I did meanwhile (closest mockup pattern): The "Enter to send / Shift+Enter" hint and the separate "Stop" text button are gone. While the agent works and the box is empty, the 26px send button (same spot, same fill) turns into a stop button with a square icon, accessible name "Stop", tooltip "Stop this agent's current work". If you type while it works, the slot is Send again (the message queues, as before) and a second 26px outlined stop button appears to its left, so stop stays one click away. (Claude Code desktop does the same; the alternative, "send when there is text, stop when empty", hides stop whenever a draft exists.) A paperclip (same 26px size, muted, raised on hover) sits left of it. Pasted or dropped images are 52px thumbnails (border-hi, 6px radius) with a small round x on the corner; other files are mono xs chips with the name (cut with an ellipsis), the size or "uploading…", and an x. They sit above the text inside the box. Dropping shows the box with the accent border and tint and a mono "Drop to attach". Errors are one inline danger-coloured line at the top of the box with a dismiss x, gone after 7 s. Typing @ or / opens a list above the box, as wide as the box, in the chip menus' surface (panel background, border-hi, 8px radius, menu shadow); rows are a mono name with a muted folder or description; the highlighted row uses --raised. Up/Down move, Enter or Tab choose, Esc closes. The bar wraps instead of overlapping if it ever runs out of room (it fits at 360px, also with Resume).
- Options I see: show the stop icon in --danger; a visible "queued" hint on the send button while the agent works; list recently attached files.
- Status: open

### Slash commands offered in the composer
- Phase / file: phase 3 fix / lib/composer.ts
- What the mockup doesn't cover: Which commands the `/` list shows.
- What I did meanwhile (closest mockup pattern): Only /compact, because it is the one verified over stream-json (docs/research/mcp-overhead.md 2.4) and the console already shows its result. /context needs a terminal, /clear would desync the console's generation bookkeeping (use "Fresh session" in the agent menu), /model and /effort are the chips under the box.
- Options I see: add /status-style commands once the server can answer them itself.
- Status: open

### Graph zoom controls and navigation
- Phase / file: phase 2 feedback / GraphCanvas.tsx
- What the mockup doesn't cover: Edges and the legend arrive in phase 4. The mockup puts zoom controls bottom-left beside the legend.
- What I did meanwhile (closest mockup pattern): The mockup's zoom group (minus, percent, plus, fit) bottom-left, without the legend. Percent resets to 100%; fit frames every card up to 100% zoom. The dot grid is React Flow's Background in the mockup's colour (20px grid). Opening the slide-over pans the view just enough to keep the chosen card out from under the panel. Cards can be dragged; the position is remembered per agent in localStorage.
- Options I see: Keep.
- Status: open

### Role shown in the panel header
- Phase / file: phase 2 feedback / AgentPanel.tsx
- What the mockup doesn't cover: The mockup does not show an agent's role on the panel header.
- What I did meanwhile (closest mockup pattern): The role name (the custom name for role "none", for example "Scribe") is the first item of the header's sub line, before the model, separated by the same dot. The Settings tab has a Role row (read-only for the three real roles; a text field for "none").
- Options I see: Also show it on the graph node, or only in the panel.
- Status: open

### Pause all feedback
- Phase / file: phase 2 feedback / UsageBar.tsx
- What the mockup doesn't cover: Only the button exists in the mockup.
- What I did meanwhile (closest mockup pattern): While the request runs the button shows a small spinner and "Pausing..." and is disabled. Then a muted mono result ("Stopped 3 agents" or "Nothing to pause", danger colour for an error) sits left of the button for 4 seconds.
- Options I see: Show the result as a toast instead.
- Status: open

### Fast mode wording and billing
- Phase / file: phase 2 feedback / SettingsPane.tsx
- What the mockup doesn't cover: No fast mode control.
- What I did meanwhile (closest mockup pattern): A toggle row (the mockup's .tg switch), shown only for models that support fast mode (Opus 5.5, Opus 5, Opus 4.8). The docs say that on subscription plans fast mode is billed from usage credits, not from the plan allowance, so the hint reads "Faster replies on Opus. Billed from your usage credits, not your plan allowance." instead of "uses your allowance faster". If the CLI reports fast mode off (for example usage credits are off on the account), an amber line under the toggle says why. On this account the probe returned fast_mode_state "off" with reason extra_usage_disabled, so fast mode needs usage credits turned on in claude.ai Settings > Usage.
- Options I see: Keep the corrected wording.
- Status: open

### Approve / Deny instead of Accept / Veto on permission prompts
- Phase / file: phase 3 / InboxCard.tsx
- What the mockup doesn't cover: Cards only have Accept and Veto. The user decided that a blocking permission prompt reads Approve / Deny.
- What I did meanwhile (closest mockup pattern): Same two buttons (amber primary, ghost secondary), labels Approve / Deny, only for the blocking card. Everything else keeps Accept / Veto.
- Options I see: keep; or Accept / Veto everywhere.
- Status: open

### Blocking approval card
- Phase / file: phase 3 / InboxCard.tsx
- What the mockup doesn't cover: A card for a tool call that is waiting. The mockup note is "tester keeps working while you decide".
- What I did meanwhile (closest mockup pattern): The Bash request card (tool pill, command block) with the note "<agent> is waiting for this" and an amber 6px dot (.sdot.wait). The verb in the head reads "needs approval" in amber (the mockup defines .c-verb.amb but never uses it). The sprite on the node gets the amber "!".
- Options I see: keep the verb grey like the others.
- Status: open

### Card verbs for questions, and system notes
- Phase / file: phase 3 / lib/inbox.ts
- What the mockup doesn't cover: Only "requests" and "suggests" exist. The request tool also has kind "question" (and "approval", a non-blocking request for a yes/no).
- What I did meanwhile (closest mockup pattern): approval = "requests", question = "asks", suggestion = "suggests", blocking = "needs approval". A rate-limited message leaves a quiet note (kind system) that never shows in the pending list: it goes straight to History with a "Note" tag and its explanation in the comment line. It is stored with status expired because nothing can be answered.
- Options I see: show system notes as quiet cards in the inbox like the mockup's "decided on its own" card (phase 5).
- Status: open

### Empty inbox and empty History
- Phase / file: phase 3 / InboxColumn.tsx
- What the mockup doesn't cover: An inbox with nothing pending.
- What I did meanwhile (closest mockup pattern): The Requests-tab empty box (dashed border, 12px muted): "Nothing needs you right now." above History. An empty History reads "Nothing handled yet."
- Options I see: wording only.
- Status: open

### History rows: the comment text
- Phase / file: phase 3 / InboxColumn.tsx
- What the mockup doesn't cover: The mockup history row says "with comment" but does not show it. The user asked for the comment to show.
- What I did meanwhile (closest mockup pattern): A third line in the row using the Requests tab's past-comment style (1px left border, 11px muted, "You: ...", one line with ellipsis, full text in the tooltip).
- Options I see: show only "with comment" as in the mockup.
- Status: open

### Graph header "N requests" at zero
- Phase / file: phase 3 / GraphView.tsx
- What the mockup doesn't cover: The mockup keeps "0 requests" (grey) in the header. The brief says to add it in amber only when > 0.
- What I did meanwhile (closest mockup pattern): The divider and "N requests" appear only when N > 0.
- Options I see: always show it, grey at zero.
- Status: open

### "used ... tok" line on node cards
- Phase / file: phase 3 / GraphCanvas.tsx
- What the mockup doesn't cover: The node has no total-tokens line. The user asked for one under the context line.
- What I did meanwhile (closest mockup pattern): A fourth mono 11px muted line "used 53.9k tok" in the text column. The card grows from 106px to 114px (row 58px to 66px; NODE_H in graphLayout.ts). The sprite and milestone bar keep their place at the top of the left column.
- Options I see: keep; or drop the "ctx" line and show the two on one row.
- Status: open

### Milestone bar: current segment and reduced motion
- Phase / file: phase 3 / MilestonesPane.tsx, inbox.css
- What the mockup doesn't cover: The mockup pulses the current segment, defines a still variant (.still) it never uses, and shows no current segment on an idle node.
- What I did meanwhile (closest mockup pattern): The current segment pulses only while the agent is working. With prefers-reduced-motion it becomes the .still look (transparent, 1px success ring) so it stays different from a pending segment. An idle agent shows done and pending segments only.
- Options I see: always show the current segment.
- Status: open

### Milestones tab: no times
- Phase / file: phase 3 / MilestonesPane.tsx
- What the mockup doesn't cover: Each row shows a clock time (14:02). The milestones tool does not record when an item was finished.
- What I did meanwhile (closest mockup pattern): The right-hand label reads "done", "in progress" or "pending".
- Options I see: record a timestamp per finished item (small change in milestones.ts and the store).
- Status: open

### Messages from other agents in the chat
- Phase / file: phase 3 / chat/ChatItems.tsx
- What the mockup doesn't cover: Any message that is not from the user or the agent.
- What I did meanwhile (closest mockup pattern): A quiet card (background --bg, 1px --border, 6px radius) beside the sender's 32px sprite (dimmed). Head line "message from <16px sprite> <name>" with the time on the right, then the text at 85% opacity. A worker's routed request reads "Request (question) ...". The console's answer to a request ("[console] Your request ... was ACCEPTED") uses the same card headed "console" with the Graph icon in the 32px square.
- Options I see: show the answer as a plain divider line instead.
- Status: open

### Reports to
- Phase / file: phase 3 / ReportsToSelect.tsx, AgentPanel.tsx
- What the mockup doesn't cover: Which orchestrator an agent reports to.
- What I did meanwhile (closest mockup pattern): A select in Settings and in the New agent form (the same select as Model), listing "None" and the orchestrators (not the agent itself). The panel header shows plain muted text "Reports to <name>" on its own line under the sub line, because the sub line is already full at 520px.
- Options I see: put it in the sub line on wide tabs.
- Status: open

### Agent tool cards for the console tools
- Phase / file: phase 3 / lib/format.ts
- What the mockup doesn't cover: How an MCP tool is named on a tool card.
- What I did meanwhile (closest mockup pattern): "console.message" instead of "mcp__console__message", with a one-line summary ("to scraper: ...", "question: ...", "set 4 milestones").
- Options I see: keep the raw name.
- Status: open

### Name field in an agent's Settings
- Phase / file: phase 3 review fixes / components/SettingsPane.tsx
- What the mockup doesn't cover: Renaming an agent. Names must now be unique, and the review asked for the 409 error to show in Settings, which had no name field.
- What I did meanwhile (closest mockup pattern): A "Name" text field at the top of Settings, built like the custom role field (saved on blur or Enter). A refused name shows the server message in red under the field.
- Options I see: leave renaming to the API only.
- Status: open

### Permission card: long command warning and "agent says"
- Phase / file: phase 3 review fixes / components/InboxCard.tsx
- What the mockup doesn't cover: A command too long to show in full, and the agent's own description of a tool call.
- What I did meanwhile (closest mockup pattern): The tool name is the title (the .tool-pill). A long command shows its start and end in the .cmd box, which gets a red border, with a red one-line "Long command, read carefully" above it. The agent's description is a muted line under the box starting "agent says:".
- Options I see: a modal with the full command.
- Status: open

### Failed delivery card and a resume control
- Phase / file: phase 3 review fixes / components/InboxCard.tsx, UsageBar.tsx
- What the mockup doesn't cover: An accepted or vetoed card whose answer did not reach the agent; ending a pause-all without sending a message.
- What I did meanwhile (closest mockup pattern): A pending-style card with a red line and a primary "Delivery failed — retry" button. For the pause, the server has POST /api/agents/resume and any message you send also ends the pause, but there is no resume button yet. Agent messages sent during a pause show in that agent's chat as a "queued while paused" divider.
- Options I see: a "Resume" button replacing "Pause all" while paused.

### Right-click menus (agent, batch, canvas)
- Phase / file: phase 3 / ContextMenu.tsx, menu.css, lib/menuDefs.ts
- What the mockup doesn't cover: Any context menu or submenu.
- What I did meanwhile (closest mockup pattern): The composer chip menu / usage popover look: --panel background, 1px --border-hi, 8px radius, 13px Inter, the same shadow. Rows are 6px/8px padded, hover and focus --raised, a muted 11px hint at the right, a chevron for submenus, a check column only in radio-like lists (Reports to). Model / Effort / Mode submenus are the composer's own menu bodies. Only Delete is --danger. Disabled rows are muted with the reason as a tooltip. Submenus open on hover (130ms grace) or ArrowRight, one level per Esc.
- Options I see: add icons per row; a "safe triangle" for diagonal hover.
- Status: open

### Dialogs opened by the menus
- Phase / file: phase 3 / MenuDialogs.tsx
- What the mockup doesn't cover: Small confirm and input dialogs.
- What I did meanwhile (closest mockup pattern): The New agent modal's shell at 440px (scrim, 40px head, hairline footer, .btn / .btn.solid). Delete uses a --danger solid button; nothing else is red. The agent picker in Talk is a bordered list with the sprite, name and a "not allowed" tag; the routing rule's reason shows in a --danger hairline box under it and disables Send.
- Options I see: none.
- Status: open

### Multi-select, paused agents and the status bubble on the graph
- Phase / file: phase 3 / GraphCanvas.tsx, NodeExtras.tsx, menu.css
- What the mockup doesn't cover: A selected node, a paused node, an inline answer.
- What I did meanwhile (closest mockup pattern): Selected nodes get --accent-line border, --accent-bg fill and a 1px ring (the panel-open node keeps its solid --accent border); the shift-drag box uses the same colours; the top bar counts "N selected". A paused node shows the pause glyph (muted) and "Paused" in --muted instead of the status dot, with "finishing turn" and "N held" as the detail; its tab dot is two short bars. "Ask for a status update" opens a --panel bubble with a tail above the node (below the tab for a tab), with a 3-dot "Asking" state and a dismiss x; it goes away after 14 seconds.
- Options I see: show held messages as a count badge on the node.
- Status: open

### Resizable panel, header splitter, clamped agent messages
- Phase / file: phase 3 fix / AgentPanel.tsx, panel.css, ChatItems.tsx
- What the mockup doesn't cover: A drag handle on the slide-over's left edge, a splitter between the header and the tabs, and a folded long message.
- What I did meanwhile (closest mockup pattern): Both handles are invisible 2px lines that show in --border-hi on hover and focus and turn --accent while dragging (a vertical one on the panel's left edge, a horizontal one under the context meter); double-click resets, arrow keys nudge. The header has three stops it snaps to: header only, header + context bar (the new default, so the chat is taller), and everything. Below "everything" the header uses tighter padding and hides the "Reports to" line. With the header-only stop the context meter is not visible at all. A message from another agent is cut at 6 lines with a fade to --bg and a muted "Expand" / "Collapse" link-btn under it.
- Options I see: a thin context bar under the header at the header-only stop; a visible grip on the handles.
- Status: open

### Global Settings tab (phase 4)
- Phase / file: phase 4 / GlobalSettings.tsx, settings.css, TabStrip.tsx
- What the mockup doesn't cover: The mockup has the sliders icon but no Settings page.
- What I did meanwhile (closest mockup pattern): The icon opens a "Settings" tab in the tab strip (sliders glyph, close x, middle-click closes, Ctrl+N like an agent tab, remembered across reloads; the icon shows pressed while it is open). The page is a centred 640px column of three sections (Notifications, Agents, Permissions), each a small uppercase heading over a --panel card with --border hairlines, rows of label + one-line hint + control, using the existing .seg, .tg, .txt and .btn controls. Notifications is a table (event | Notify switch | Sound switch) with one "When" segmented row under it; the sound switch is disabled while its event is off; turning a sound on plays the chime as a preview. The milestone "every [N] milestones" field and its Team-wide / Per agent control sit under the Milestones row and stay visible (dimmed) while it is off. Permissions are four radio rows with one plain line each (the top-bar switch stays). Agents holds the messaging rule (moved from the agent tab), the workspace folder (path + "Change..." which opens the existing "Working folder for all agents" dialog) and "Agents working at once" (1 to 32).
- Options I see: put the sliders page in a modal instead of a tab; add "default model/effort for new agents" (nothing stores it yet, so it is not built).
- Status: open

### Browser permission banner and silent system sound (phase 4)
- Phase / file: phase 4 / GlobalSettings.tsx, notificationsRuntime.ts
- What the mockup doesn't cover: How to ask for the browser's notification permission, and what to show when it is blocked.
- What I did meanwhile (closest mockup pattern): A banner row at the top of the Notifications card, never shown as a popup and never requested on page load. Not asked yet: --accent-bg row with a solid "Allow desktop notifications" button. Allowed: a muted row with a green check and a "Send a test" button. Blocked: amber text saying how to re-enable it in the address bar's site settings, no button. Notifications are created `silent` so the system sound never doubles the console's own chime or ignores the sound switch; the chime (two soft sine notes from the Web Audio API) also plays when the browser has not allowed notifications.
- Options I see: because "waiting on you" and "finished" are on by default but do nothing until the browser permission is granted, a one-time quiet hint (for example on the first pending request) could point to Settings -> Notifications. Not built, since the user asked for no prompt on load.
- Status: open

### Timeline tab (phase 4)
- Phase / file: phase 4 / TimelinePane.tsx, settings.css
- What the mockup doesn't cover: The mockup timeline is a plain list of time + text with a dotted spine; the user asked for filter chips, glyphs, relative times and links to other agents.
- What I did meanwhile (closest mockup pattern): A sticky row of filter chips (All, Milestones, Messages, Requests, Lifecycle, Errors; pill buttons using --border / --raised like the segmented control) above one compact row per event: a 13px line glyph (green for milestone and finished, amber for requests, red for errors, muted otherwise), the text, and a mono relative time on the right (the exact time on hover). The mockup's dotted spine is dropped in favour of hairline separators like the Milestones list. The other agent's name in a message event is underlined in --border-hi and opens its chat tab. Empty: "No events yet." A filter with no matches: "Nothing under <chip>."
- Options I see: restore the spine; group events by day once a timeline spans several days.
- Status: open

### Notification counters reset on page load (phase 4)
- Phase / file: phase 4 / notifications.ts
- What the mockup doesn't cover: Whether "every X milestones" keeps counting across reloads.
- What I did meanwhile: The count lives in memory and starts at 0 when the page opens (only milestone events that arrive while the page is open count). Nothing that already existed when the page opened (pending requests, finished or crashed agents, a usage window already above 90%) notifies.
- Options I see: persist the counters in localStorage.
- Status: open

## Resolved

(none yet)

### One pause model (pause-all and per-agent pause)
- Phase / file: phase 3 merge / manager.ts, UsageBar.tsx, menuDefs.ts
- What the mockup doesn't cover: How "Pause all" in the usage bar relates to Pause / Resume in the right-click menu.
- What I did meanwhile (closest mockup pattern): Both set the same per-agent paused state, so every paused agent shows the Paused node and the composer Resume button. Pause all in the usage bar also stops running work (as before). A message you send to any agent ends a usage-bar pause for everyone. A message to an agent you paused from the menu is held until you resume it. Held messages are delivered in order.
- Options I see: a "Resume all" button in the usage bar while a pause-all is on (the canvas menu already has Resume all).
- Status: open

### Movable inbox, Requests button, purpose-first approval cards
- Phase / file: phase 3 fix / InboxColumn.tsx, InboxCard.tsx, GraphView.tsx, inbox.css
- What the mockup doesn't cover: A draggable or collapsible inbox, a clickable "N requests" item in the stats line, and permission cards that lead with the agent's description instead of the command.
- What I did meanwhile (closest mockup pattern): The inbox keeps the mockup's docked column by default and is still drawn from the same card and header rules. Dragging the header (six quiet dots at its left, grab cursor) floats it as a card with the menu's border, radius and shadow, and it snaps to the nearest side on release; dropping it at the top edge docks it again. A small chevron in the header collapses it to the header alone. "N requests" in the stats line is plain mono text like its neighbours: dimmed at zero, --accent when something waits, a --raised hover. After a click the inbox gets a 1.4 s --accent inset ring. Permission cards show the tool pill and a muted "agent's description" label (or "summary of the command" when the console derived the line), the purpose in the card's title style, and the command behind a "Show command" link-button that reuses the existing .cmd block.
- Options I see: a count badge on the collapsed inbox header that pulses when a new blocking request arrives; a "Resume docked" menu item instead of drop-at-the-top-edge.
- Status: open

### Resizable inbox, agent header at narrow widths
- Phase / file: phase 3 fix round / InboxColumn.tsx, inbox.css, AgentPanel.tsx, panel.css
- What the mockup doesn't cover: A resizable inbox, and how the agent header behaves when the panel is narrow.
- What I did meanwhile (closest mockup pattern): The inbox uses the agent panel's resize handle: a 9px grab strip straddling its inner edge (the one facing the middle of the screen), a 2px --border-hi line on hover or focus, --accent while dragging. A floating inbox also has one on its bottom edge. Width 280 to 640 px (also limited so 240 px of graph stays visible beside it and the open panel), floating height 200 px up to the window; double-click or Home resets, arrow keys nudge. In the header the name truncates first, the gen badge never wraps, and the meta line drops the role, then the model, as whole parts (the status always stays and ends in an ellipsis). "Open in tab" shows only its icon (tooltip + aria-label) while the header is 540 px or narrower.
- Options I see: show the role in the tooltip of the name when it is dropped from the meta line.

### Chat extras: clickable files, code blocks, tables, images, copy, jump button
- Phase / file: phase 3 fix / Markdown.tsx, chat/ChatItems.tsx, chat/Transcript.tsx, chat/Images.tsx, chat.css
- What the mockup doesn't cover: Files and folders as links, a code block header with a copy button, syntax colours, tables that scroll, image thumbnails and a lightbox, a copy button on messages, and a round "jump to latest" button.
- What I did meanwhile (closest mockup pattern): A path is plain text with a muted 12px file or folder glyph in front and an underline in --accent-line (--accent-hi on hover); a path in code keeps the inline code chip. A small --raised chip with a folder-arrow glyph floats above the path on hover or keyboard focus ("Show in folder"), so it takes no room in the line. Code blocks use the tool card's surface (--bg, --border, --r-md) with a 24px --panel header holding the lowercase language (--muted, mono) and a muted mono "Copy" that turns --success and says "Copied" for 1.5 s. Syntax colours use only tokens: keywords --accent, strings --success, numbers and attributes --accent-hi, comments --muted italic, titles --text medium weight. Tables sit in a --border box with a --panel header row and scroll sideways inside it. Thumbnails are --bg tiles with a --border outline (140px max height, filename in mono --muted when it is a file). The lightbox is an 82% black scrim with the image in a --border-hi frame and a close button. The message "Copy" button is the same mono chip as the code one, shown on hover in the header row. The jump button is a 28px circle in the old pill's colours with an --accent dot when new messages arrived. A queued message has an --accent outlined "queued" tag and 60% opacity.
- Options I see: a file-type glyph per extension; image zoom beyond the lightbox's fit-to-screen; a message "Copy as markdown" next to plain copy.
- Status: open

### Completed shelf: Remove all, report popover, "N done" row, finished chat bar
- Phase / file: phase 4 / CompletedShelf.tsx, ReportPopover.tsx, FinishedBar.tsx, GraphView.tsx, shelf.css
- What the mockup doesn't cover: A "Remove all" button and its confirm, the report card, the grey "done" branch in the stats line, what the shelf does with 8 or more agents, and what happens next to the open panel and the inbox.
- What I did meanwhile (closest mockup pattern): The shelf is the mockup's .shelf / .fin, newest first, in a wrapping grid two rows tall that then scrolls. "Remove all" is a muted text button at the right of the header; it opens a small .pop-style card ("Remove 3 finished agents? Their history stays saved." with Cancel and a danger button). The report is a .pop-style card (--panel, --border-hi, 8px radius, the same shadow) just above the shelf, over the clicked item, with .pop's small uppercase section labels; its footer holds the "Summary by the console" note (left) and Open chat (outline) / Revive (solid) (right). The "done" row is the third (or fourth) row of the stats tree: a grey check, the count and "done", --text on hover. The shelf stops where the open panel (and the inbox that moves beside it) begin. The finished chat bar is the mockup's .ro-bar.
- Options I see: a count badge on the collapsed shelf header; horizontal scrolling instead of the wrapping grid; letting the report open beside the panel instead of over the graph.
- Status: open

### Finished agents in the other pickers
- Phase / file: phase 4 / ReportsToSelect.tsx, NewAgentModal.tsx, TabStrip.tsx
- What the mockup doesn't cover: A finished agent is off the graph but still in the agent list, so pickers built outside the right-click menus still list it.
- What I did meanwhile (closest mockup pattern): The right-click menus (Reports to, Talk to another agent, batch and canvas actions, Select all) skip finished agents. The Reports to select in the agent form and New agent form (ReportsToSelect.tsx) still lists a finished orchestrator until it filters on `finished`.
- Options I see: one shared selector for "agents that are on the graph" in the store.

### Phase 3 glitch fixes: shared window width, quiet card details, scroll fades
- Phase / file: phase 3 glitch review / layoutPrefs.ts, InboxCard.tsx, inbox.css, Markdown.tsx, chat.css, panel.css
- What the mockup doesn't cover: How the agent panel and the inbox share a small window, a quiet "who wrote this" marker on permission cards, an icon-only "add comment", and a hint that a code block or table scrolls.
- What I did meanwhile (closest mockup pattern): The panel and an expanded inbox always leave 300 px of graph between them (plus the inbox's 12 px edge gap): the panel gives way first down to 360 px, then the inbox down to 280 px; the picked sizes are kept and come back when the window grows. The top bar spans only the free canvas; "New agent" never shrinks, the tree of states hides below 430 px, all stats below 300 px. A card header lets the agent name wrap (at the hyphens) before it is cut, and the verb drops below it. The purpose is the card title with the tool pill in front and a 13 px muted "i" (tooltip "Written by the agent. Check the command before approving." or "Summary of the command"). The "is waiting for this" line is gone (the amber "needs approval" verb says it); "add comment" is a 26 px muted speech-bubble icon button at the end of the action row (amber while the note box is open). A path wraps only after \ / . - _ (a file extension stays with its name). Tables keep 10ch columns and, like code blocks, fade the edge that has more content (32 px mask). The icon-only "Open in tab" keeps a --border-hi outline.
- Options I see: a count of hidden stats in the top bar when they are collapsed; a real popover for the "i" instead of a native tooltip.

### Graph phase 4: tree layout, fold, tidy up, lines, line popover, overview map
- Phase / file: phase 4 graph / GraphCanvas.tsx, GraphEdges.tsx, EdgePopover.tsx, graphLayout.ts, graph-edges.css
- What the mockup doesn't cover: how the tree is laid out, the fold control and the folded card, the Tidy up button, the temporary line between unlinked agents, the line popover, and the overview map.
- What I did meanwhile (closest mockup pattern): Cards are the mockup's. Reports-to lines are 1.5px solid curves in --border-hi with the mockup's small end dots; talking lines reuse the mockup's amber dash style (5 4, 1s flow) with a --accent-hi dot that travels once per message. The fold control is a 20px round knob (--panel, --border-hi) centred on the card's bottom edge, where the lines leave the card; it shows a chevron pointing down (open) or right (folded). A folded team is one card the size of a node card with two more cards peeking out behind it (hard shadows in --panel / --bg with --border outlines), up to four 32px sprites, "N workers · M working" and a muted "Click to show". Tidy up is the fourth button of the zoom cluster (tree glyph, tooltip "Tidy up: put every agent back in the automatic layout"). The legend sits right of the zoom cluster with only the two line types that exist ("reports to", "talking now"). The popover uses the status-bubble look (--panel, --border-hi, --r-lg, the menu shadow), mono sender line, 3-line clamp with "Show more", and one "Open chat · name" link per agent with the agent's 16px sprite. The overview map is a 168x112 --panel card (--border-hi, menu shadow) with an --accent view frame, bottom right of the free canvas.
- Layout rules I chose: workers in one row (never wrapped, so lines never cross cards); agents that report to nobody and lead nobody sit in a column (1 to 3 agents), two columns (4 to 8) or three (more) to the right of the last team, from the top; with no team at all they use the old square grid. Automatic fits never zoom below 40%: a team too wide for that keeps the open agent in the middle and the overview map shows the rest. The Fit button and menu "Fit view" fit everyone down to 25%.
- Lines between unlinked agents: bottom to top when one card is clearly above the other, right to left when side by side, an arc under (else over) both when a card is in the way.
- Options I see: wrap very wide teams into two rows with the lines routed around the first row; a "Not in a team" caption above the loose group; dragging a leader could move its whole team with it (now only that card moves; shift-select moves several).
- Status: open

### Subagents UI: spawn card, result card, "sub" tag, subagent note
- Phase / file: subagents / ChatItems.tsx, Transcript.tsx, Composer.tsx, NodeExtras.tsx, TimelinePane.tsx, ReportPopover.tsx, chat.css, graph.css
- What the mockup doesn't cover: how a `spawn` tool call, a subagent's result, "this is a subagent" and a subagent's parent are shown.
- What I did meanwhile (closest mockup pattern): A spawn call is a compact bordered card in the tool-card family (--bg, --border, --r-md): the subagent's 16px sprite, muted "Started", bold name, a small mono model chip (the same chip look as the "g2" generation tag), a chevron, and the first line of the task in muted 11.5px. It opens that subagent's chat (panel on the graph, or its tab). If the subagent is gone it is the same card, not clickable. A refused spawn ("Could not start", red border, the tool's one line in red). A result is the existing "message from" note card: 32px sprite, "Result from <name>" (name clickable), the markdown body clamped to about 6 lines with the same fade and Expand / Collapse; a failure gets a red border, a small red "failed" tag and the reason in red. The graph card shows a small muted "sub" tag after the name (the look of the "g2" tag); cards below 75% zoom (sprite + name only) do not show it. The note above a subagent's composer is one muted 11.5px line "Subagent of <parent> · its reply goes back to <parent>" (the first name is a link). The timeline "spawned" glyph is a line that branches to a second dot. The report popover gets a second meta line "Subagent of <parent>" under the "finished ..." line (one line did not fit at 360 px).
- Options I see: with a very long parent name the note is cut with ellipses (the second mention could become "to it"); show a subagent's live state (dot) on its spawn card; show subagents as smaller cards on the graph; a "Subagents · 3" chip on the parent's node.
- Status: open

### Question cards: options, "Other…", Skip
- Phase / file: interaction / InboxCard.tsx, InboxColumn.tsx, RequestsPane.tsx, inbox.css, lib/inbox.ts
- What the mockup doesn't cover: a card that asks a question with choices (the mockup has only Accept / Veto and a comment box), the compact "answered" card for it, and how History shows an answer.
- What I did meanwhile (closest mockup pattern): The card is the usual one (head "<name> asks", title as the question, muted 12px detail as light Markdown clamped to five lines with the "Expand" / "Collapse" link-btn and the same bottom fade as a relayed message). Each option is a full-width row in the command-block look (--bg, --border-hi, --r-md, 12.5px text that wraps, a muted mono digit 1-6 in front); hover tints it with --accent-bg and --accent-line, and one click answers. "Other…" is the same row with a dashed --border outline and muted text; it opens a 2-row textarea in the comment-box style plus a primary Send button and the muted hint "Enter to send" (Shift+Enter is a new line, Escape closes it again). Without options the textarea is there at once. "Skip — let the agent decide" is a quiet link-btn at the bottom. A question has no comment button (the answer is the comment). Number keys 1-6 pick an option while the card (or one of its buttons) has focus, not while typing. The compact "answered" card reads "Answered" with the chosen answer on its second line (instead of "<agent>: <title>", which was just on screen); a skip reads "Skipped". History tags read Answered / Skipped; the answer is quoted under the row in the comment-line style (one line, a click shows all of it). The Requests tab Past rows read "Your answer: <text>". A failed send brings the card back with the error and the typed text, and puts the cursor back in the field.
- Options I see: show the digits only while the card has focus; a comment box on questions too (the contract allows one, the UI does not offer it); a larger answer box for long free-text answers.
- Status: open

### Milestones closed by `finish`
- Phase / file: round 5 follow-up / MilestonesPane.tsx, ReportPopover.tsx, inbox.css, lib/milestones.ts
- What the mockup doesn't cover: how a milestone the agent never ticked, closed by `finish` instead, differs from a ticked one.
- What I did meanwhile (closest mockup pattern): in the Milestones tab the box is the mockup's round box but hollow with a dashed --muted ring and a muted check, the row text and the right-hand label ("closed at finish") are --muted, and the row's hover title reads "closed at finish, not ticked by the agent". On a node's bar the segment is a 1px --success outline instead of a fill (the look the reduced-motion "current" segment already uses). The count still reads n/n. The completion report popover adds a "Closed at finish" list of those titles when there are any.
- Options I see: a different glyph (a dash or a clock) instead of the muted check; a warning tint instead of muted; showing the list on the node's tooltip too.
- Status: open

### Board tab and bar (T8, docs/looping-plan.md 3.1)
- Phase / file: looping T8 / MilestonesPane.tsx, GraphCanvas.tsx, inbox.css, lib/board.ts
- What the mockup doesn't cover: the Milestones tab and bar show a fixed list that only fills up. The board adds items at any time, has blocked and dropped items, a one-line note per item and an owner (the agent or one of its workers).
- What I did meanwhile (closest mockup pattern): the tab is labelled "Board" (the mockup says "Milestones"; same tab, same place). The list keeps the mockup's rows (round box, title, mono label on the right) and adds: a muted mono summary line above it ("2 of 5 done, 1 blocked"); a blocked row in --accent (amber, the colour the mockup already uses for "waiting on the user") with an amber dot in its box and its note under the title in 11.5px; the owner as a 16px sprite plus name in --muted before the label (the chip pattern of the report popover); a dropped row muted with the title struck through and a dashed box, kept at its place as history. The node bar gets one segment per active item (dropped items take none), so it can grow; a blocked segment is --accent; done, current and closed-at-finish segments look as before. The bar's hover text reads "2 of 5 done, 1 blocked".
- Options I see: a separate "Dropped" group at the bottom instead of struck-through rows in place; a small amber count on the node when something is blocked; a timeline kind for blocked items so the Timeline tab shows them.
- Status: open

### Handoff chain popover: "view transcript" per generation, placement
- Phase / file: autonomy T4 (threshold handoff) / GenPill.tsx, AgentPanel.tsx, panel.css, lib/generations.ts, lib/transcript.ts
- What the mockup doesn't cover: the mockup's chain rows end in a "view transcript" button that switches the chat to a read-only transcript of that generation. The console keeps one continuous transcript per agent across generations (the old session's items stay in the same chat, separated by the "handoff" and "session started" lines), so there is no per-generation transcript view to switch to. The mockup also places the popover inside the header, which in the app is height-clamped and clips its overflow.
- What I did meanwhile (closest mockup pattern): the pill is the mockup's `.gen-pill` button ("gen 3", hover and expanded states), the popover is the mockup's `.genpop` (344px, "Handoff chain" heading, one `gp-row` per generation: "11:40 → 12:55 / handed off at 201k ctx", "memory cleared" for a fresh session, "since 14:02 / current · 42.1k ctx now" for the current one, current row's number in --text) without the "view transcript" button. It is fixed-positioned under the name row (same left edge, 10px below, kept inside the window). Esc and a click outside close it; Esc closes only the popover. The chat shows the handoff as a status divider ("handoff · context 198k · gen 2 continues on a new session") followed by the new session's "session started" line, and the note arrives as a console note card.
- Options I see: a "view transcript" that scrolls the chat to that generation's first item (the transcript already carries both); a mono "handoff" glyph in the Timeline tab (it reuses the lifecycle glyph now).
- Status: open

### Reported and retired workers
- Phase / file: phase 5 part 1 (docs/workers-spec.md) / lib/agentView.ts, lib/shelfLogic.ts, CompletedShelf.tsx, GraphCanvas.tsx, AgentPanel.tsx
- What the mockup doesn't cover: how a persistent worker that delivered a report and sits idle looks, where its report count shows, and how a worker retired by its parent differs from a finished agent on the shelf.
- What I did meanwhile (closest mockup pattern): the status reads "Reported" with the idle (grey) dot, same as "Idle", nothing new on the card face. The count ("1 report", "3 reports") is the hover title of the node's status row and sits in the panel header's status line ("Reported - 2 reports"), also while a follow-up is running. A shelf card of a worker shows "retired by <parent>" where finished agents show "12 min ago - 180k tok"; its hover title keeps the date ("Retired 31 Oct 2026, 01:47"). The popover is unchanged (it already says "Subagent of <parent>").
- Options I see: a small count chip on the node instead of a tooltip; "retired by <parent> - 12 min ago" on the card; a distinct icon instead of the check on retired cards.
- Status: open
### Weekly cutoff: slider, red bar, "cut off" chip (T2)
- Phase / file: autonomy plan T2 / UsageBar.tsx, CutoffSlider.tsx, TabStrip.tsx, GlobalSettings.tsx, app.css
- What the mockup doesn't cover: a "stop everything at N% of the week" control, a usage bar that is past that line, and a header state for "the console is cut off". The mockup's usage bar has a "Team controls" popover with "Auto-pause at 90% · pauses all agents" (a number field and a switch), which is the same idea with different mechanics; and its week cell reads "62% · resets Mon".
- What I did meanwhile (closest mockup pattern): The popover is built as the mockup draws it (the chevron icon button at the right of the bar, the .pop card above it, "Team limits" heading), but its one row is the brief's slider: "Stop everything at 96% of the week" as the label, a range control 50% to 100%, ticks "50% / 96% default / 100%", and a one-line hint. The same slider sits in Settings > Agents under "Agents working at once" (as the permission switch is in both the tab strip and Settings). The week cell keeps the mockup's "N% · resets ..." shape but shows the reset part only past the cutoff, with the fill and the percent in --danger (the mockup has no red state). The header chip is the request chip's pill (mono 10.5px, 18px high) in --danger, in the tab strip's right group before "Permissions": "cut off · resets Tue 10 Nov 14:00", with the explanation as its tooltip. The reset date format "Tue 10 Nov 14:00" (local) is the console's own; the mockup only shows "Mon".
- Options I see: drop one of the two slider placements; always show "· resets ..." in the week cell as the mockup does; an amber state between 90% and the cutoff.
- Status: open
### Settings pane: "Team cost" section (cycle 5)
- Phase / file: cycle 5 / GlobalSettings.tsx
- What the mockup doesn't cover: where seven new on/off settings that lower the cost of a team run go (workers write with Write, workers use the check helper, short worker reports, verify once, retire at the end, batch worker reports, attach the request to briefs).
- What I did meanwhile (closest mockup pattern): a new section "Team cost" after "Spawn discipline", built from the same Section, Row and Toggle parts as its neighbours, one row per setting with a one-line hint. No new styling.
- Options I see: fold the winners into "Token savers" once measured and drop the rows of settings that lose; one "Lean team" switch for all of them.
- Status: open (decided alone, 2026-11-11)
