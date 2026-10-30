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

### New agent form
- Phase / file: phase 2 / NewAgentModal.tsx
- What the mockup doesn't cover: There is no design for creating an agent.
- What I did meanwhile (closest mockup pattern): A centred modal (520px) built from the mockup's popover and panel patterns: panel background, border-hi hairline, 8px radius, the .pop shadow, .set-sec rows, the same select/segmented/sprite-grid controls as Settings, and a .btn footer. Fields: name, role (worker default), model, effort, token mode, sprite, prompt. Choosing a role also moves the model and sprite to the server's role defaults unless you already picked them. The primary button is the light "solid" style from the send button (not amber). On success the new agent opens in its own tab.
- Options I see: (a) modal (current); (b) a slide-over like the agent panel; (c) an inline card on the Graph.
- Status: open

### Token mode: plain-language rows
- Phase / file: phase 2 / SettingsPane.tsx
- What the mockup doesn't cover: The mockup's mode hints are terse mono lines ("~9k · keeps default system prompt").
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
- What I did meanwhile (closest mockup pattern): Node cards from the mockup in a centred, wrapping row, 28/32px gaps, no edges, no milestone bar, no request chips, no inbox column, no zoom controls, no Completed shelf. Opening the slide-over shifts the cards left by half the panel width (the mockup shifts 90px, but its cards fill more of the canvas). Header summary reads "N agents · W working · I idle" and appends "E errors" only when there are some, so the parts always add up to the total.
- Options I see: Replaced wholesale by phase 4.
- Status: open

### Status vocabulary and dot colours
- Phase / file: phase 2 / agentView.ts
- What the mockup doesn't cover: The mockup has Working and Idle only; the server has six states.
- What I did meanwhile (closest mockup pattern): working and starting: green dot, "Working" / "Starting". idle and waiting (process alive between turns): muted dot, "Idle" with the qualifier "not started" or "ready". stopped: muted, "Stopped". error: danger-red dot, "Error" plus the first line of the stderr tail. The tab dot follows the same colours. Amber is never used for status, since nothing needs attention yet (phase 3 requests will).
- Options I see: Confirm; decide whether an agent that finished a turn should read "Idle" or "Waiting for you".
- Status: open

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

## Resolved

(none yet)
