# Phase 3 UI: mockup-fidelity checklist

Reviewer ticks each item (`- [ ]`) against screenshots of the built app.

**Sources:** `docs/mockups/main-screen.html` (CSS cited as "L###" with line numbers), `main-screen.png`, `main-screen-agent.png`, `main-screen-requests.png`, and `web/src/styles/tokens.css`.

**Capture:** 1440 x 900, browser zoom 100%, dark colour scheme. Take three captures that match the mockup PNGs: (a) Graph with the panel closed, (b) orchestrator panel on Chat, (c) tester panel on Requests (tester has one pending request). Use DevTools computed styles for px and colour values.

**[gap]** marks a point the mockup does not cover. Build the closest mockup pattern named there and log the question in `docs/DESIGN-QUESTIONS.md`. The last section lists every gap.

## Colour and type

Token names follow `tokens.css`. The mockup name is in brackets where it differs.

| Token | Hex | Use |
|---|---|---|
| --bg | #16171a | canvas, quiet cards, command and cost boxes |
| --panel | #1e2024 | tab bar, inbox, node cards, agent panel, usage bar |
| --raised | #24262b | cards, hover fills, inline code |
| --border | #2c2f35 | dividers, card and node borders |
| --border-hi | #3b3e45 | hover borders, tags, pill outlines, pending milestone segments |
| --text | #e8e6e1 | primary text |
| --muted | #8a8d93 | secondary text |
| --accent | #e0a84a [--amber] | attention only (see items 3 and 4) |
| --accent-hi | #ecb85f [--amber-hi] | primary button hover |
| --accent-line | rgba(224,168,74,.38) [--amber-line] | comment textarea focus border |
| --on-accent | #1a1405 | text on amber (literal in the mockup) |
| --success | #6cc49a [--ok] | working dot, done milestones, check marks |
| --danger | #e06c5f | "Destructive" text, Vetoed tag |

Off-token values used by the mockup: #c9c7c2 (quiet card title, L159) and #b4b2ad (completed-shelf name, L347). Use the literal values and log them.

**Fonts:** Inter (--sans) for UI text. JetBrains Mono (--mono) for times, numbers, model ids, pills, tags, and stats. Load Inter 400/500/600 and JetBrains Mono 400/500 only. Base is 13px / 1.4.

**Font sizes in use:** 10.5, 11, 11.5, 12, 12.5, 13, 15px. The 10.5px size is not in `tokens.css` (`--fs-2xs` is 10px). Use the literal value and log it.

**Radii:** 3px (gen chip, "ok" tag), 4px (tags, tool pill, cost box), 6px (buttons, textareas, command block, user avatar), 7px (segmented controls, tabs, zoom group), 8px (cards, nodes, panel boxes, history box), 9px (count badges, request chip, gen pill).

---

## A. Frame and amber rule

- [ ] **1. Frame.** Tab bar 40px high, background --panel, 1px --border bottom edge. Usage bar 32px high at the bottom. Body min-width 1280px. No horizontal page scroll at 1440px. (L21, L43, L46, L295)
  *Check:* measure both bars in DevTools; confirm no horizontal scrollbar at 1440px.

- [ ] **2. Columns.** Canvas fills the left column. Inbox is a fixed 340px column on the right with a 1px --border left edge. Agent panel is 520px wide and slides over the right side of the canvas when open. (L72, L129, L185)
  *Check:* computed width of the inbox is 340px and of the panel is 520px.

- [ ] **3. Amber is for attention only.** Amber (--accent) may appear only on these: inbox count badge (6), pending-card left stripe (9), Accept button (20), graph request chip (33), amber "!" on 48px sprites with a pending tool or command request (34), graph header "N requests" (29), Requests tab count (46). Nothing else in the Graph, inbox, panel, or chat.
  *Check:* sweep all three captures for amber; any amber outside this list fails, except the items in 4.

- [ ] **4. Amber the mockup uses that is not attention.** Keep these as the mockup shows them and let the reviewer decide: selected node border and 1px ring (L99, item 30); selected completed-shelf card border (L344); usage bar fill (L298); keyboard focus outline (L24); comment textarea focus border (L152, item 19); "talking now" edge, end dots, and label (L321, L324, L325, item 39).
  *Check:* each appears exactly as in the mockup and no other non-attention element is amber.

## B. Inbox column

- [ ] **5. Header.** Height 40px, padding 0 14px, gap 8px, 1px --border bottom edge. "Inbox" 13px weight 600. "Newest first" 11.5px --muted, pushed to the right edge. (L130-133)
  *Check:* header height is 40px; "Newest first" is flush right.

- [ ] **6. Count badge.** Amber fill, text --on-accent, min-width 18px, height 18px, padding 0 6px, radius 9px, JetBrains Mono 500 11px / line-height 18px, centred. Shows the number of pending items (3 in the mockup), 8px after "Inbox". Hidden when the count is 0. (L132)
  *Check:* badge reads 3 in the mockup state; resolve all three and the badge disappears.

- [ ] **7. List order and spacing.** Padding 12px. Cards separated by 6px gap. Scrolls vertically with a thin scrollbar. Order: pending cards (newest first), then the decided-on-its-own card, then History. (L134)
  *Check:* order matches the mockup: tester, orchestrator, governor, decided-on-its-own, History.

- [ ] **8. Card shell.** Background --raised, 1px --border, radius 8px, padding 6px 12px 10px. Hover border --border-hi. (L135-136)
  *Check:* computed padding and radius on any card.

- [ ] **9. Pending stripe.** Pending cards have an inset 2px amber stripe on the left edge, inside the border. Quiet cards have none. (L137)
  *Check:* zoom on a pending card's left edge; a 2px amber line is present.

- [ ] **10. Card header.** Row height 32px, gap 8px. In order: 32px sprite (s32, class working or idle); agent name 12.5px weight 600; kind label 12px --muted, which is "requests" for tool or command requests and "suggests" for suggestions; relative time 11.5px --muted, pushed right, nowrap (e.g. "1m ago", "11m ago"). Kind label is never amber. (L139-143)
  *Check:* text sizes in DevTools; the kind label is grey.

- [ ] **11. Idle sprite.** A sprite whose agent is idle has opacity 0.55. A working sprite bobs (item 64). (L34-35)
  *Check:* the governor card sprite is dimmer than the tester sprite.

- [ ] **12. Title and tool pill.** Title 13px weight 500, line-height 1.38, margin-top 6px, wraps to two lines. Request titles start with a tool pill: height 18px, padding 0 6px, 1px --border-hi border, radius 4px, JetBrains Mono 500 11px, 6px gap after. (L144, L154)
  *Check:* "Bash" pill sits before "Wants to clear dist/ and rebuild".

- [ ] **13. Command block.** Request cards only. Margin-top 8px, padding 8px 10px, background --bg, 1px --border, radius 6px, JetBrains Mono 12px / 1.5, pre-wrap. "$ " prefix in --muted and not selectable. (L155-156)
  *Check:* the tester command reads "$ rm -rf dist && npm run build" with the "$" muted.

- [ ] **14. Meta line.** Margin-top 6px, 11.5px --muted. "Destructive" in --danger. Request cards only. (L157-158)
  *Check:* "Destructive" is red and "deletes ./dist · cwd web/" is grey.

- [ ] **15. Why line.** Suggestion cards only. Margin 4px 0 0, 12px / 1.45, --muted. (L145)
  *Check:* sits between the title and the cost box.

- [ ] **16. Cost box.** Suggestion cards only. Margin-top 6px, height 22px, padding 0 8px, 1px --border, radius 4px, background --bg, JetBrains Mono 11.5px --muted, nowrap. Model name in weight 500 --text, e.g. "est. ~9k tok/turn · sonnet-5.5". (L146-147)
  *Check:* box is 22px high; model name is brighter than the rest.

- [ ] **17. Waiting note (non-blocking).** Margin-top 6px, gap 6px, 11.5px --muted, with a 6px --success dot. Mockup text: "tester keeps working while you decide". (L352, L109)
  *Check:* dot is green; text is grey.

- [ ] **18. Blocking approvals [gap].** The mockup has no blocking variant and no Approve or Deny buttons. Use Accept (20) and Veto (21), and the item 17 note with an amber 6px dot (`.sdot.wait`, L110) and placeholder copy "waiting on you". The brief asks for Approve and Deny labels; the mockup says Accept and Veto. Use Accept and Veto until the label question is answered.
  *Check:* a blocking card shows Accept and Veto with the amber-dot note. Log the question.

- [ ] **19. Add comment.** Link button under the note: margin-top 6px, margin-left -6px, height 22px, padding 0 6px, 12px --muted; hover background --raised and text --text. Label "+ add comment", which becomes "− remove comment" (U+2212) when open. Opens a textarea: height 56px, padding 7px 9px, background --bg, 1px --border-hi border, radius 6px, 12px / 1.45, no resize. Focus border --accent-line. Placeholder names the agent, e.g. "Add a note for tester". Text is mirrored to the same request's copy in the Requests tab. (L150-153, L161, L351)
  *Check:* click the link; textarea is 56px high. Type a note, open the panel's Requests tab, and confirm the same text is there.

- [ ] **20. Accept (primary).** Height 26px, padding 0 9px, radius 6px, background --accent, 1px --accent border, text --on-accent, 12px weight 500. Hover background --accent-hi. Button row: flex, gap 6px, margin-top 4px. (L77, L79-80, L148-149)
  *Check:* fill is #e0a84a; on hover it becomes #ecb85f.

- [ ] **21. Veto (ghost).** Same size as Accept. Transparent background and border, text --muted. Hover: background --raised, text --text. (L81-82)
  *Check:* at rest no fill and grey text; on hover a grey fill appears.

- [ ] **22. Decided-on-its-own card.** Background --bg (quiet), no stripe. Header: 32px sprite, "orchestrator", "decided on its own" in --muted, time ("26m ago"). Title at weight 400 in #c9c7c2. Footer row, space-between: "Reasoning" link with a 12px chevron that rotates 90 degrees when open, and "View agent" with an arrow icon on the right (margin-right -6px). Reasoning reveals a body with a 1px --border-hi left border, padding 8px 10px, 12px / 1.5 --muted, and a mono line in 11.5px --text at 80% opacity. (L138, L159-167, L540-541)
  *Check:* click Reasoning; chevron rotates and the body appears under the footer.

- [ ] **23. Resolved state.** On Accept or Veto the card immediately becomes a quiet row: background --bg, no sprite, no stripe. Line 1: "Accepted" or "Vetoed" in weight 500 --text, with " · with comment" added if a comment was typed. Line 2: "tester: <request title>", 11.5px, one line with ellipsis. Right: "Moving to History" (inbox) or "Moving to Past" (panel), 11px, nowrap. Row padding 5px 0 3px, gap 10px, 12px --muted. The badge count drops at once. After about 1.3s the card fades to opacity 0 over 0.25s. At about 1.6s it is removed and appears in History with "just now". (L168, L353-357)
  *Check:* click Accept and time the fade (about 1.3s) and removal (about 1.6s). The badge drops immediately.

- [ ] **24. History toggle.** Full-width button, height 30px, padding 0 8px, radius 6px, 12px --muted; hover background --raised and text --text. Label "History · N handled", where N is the count of resolved items (7 in the mockup). 12px chevron on the left rotates 90 degrees when open. Collapsed by default. (L171-174, L548)
  *Check:* label reads "History · 7 handled"; chevron rotates on click.

- [ ] **25. History box.** When open: margin-top 4px, 1px --border, radius 8px, overflow hidden. Newest first. (L175)
  *Check:* rounded corners clip the row dividers.

- [ ] **26. History row.** Padding 8px 10px. Grid 16px | 1fr | auto, column-gap 10px. 1px --border divider between rows. Hover background --raised. Contents: 16px sprite; title 12px, one line with ellipsis; second line 11px --muted "agent · 1h ago", plus " · with comment" when a comment exists; tag on the right. (L176-180)
  *Check:* seven rows in the mockup state; dividers present; comment text appears only on rows that have a comment.

- [ ] **27. Tags.** Height 18px, padding 0 6px, 1px --border-hi border, radius 4px, 11px / 16px --text. "Accepted" uses this default. "Vetoed" uses --danger text and a rgba(224,108,95,.4) border. (L181-182)
  *Check:* Vetoed tag is red-outlined; Accepted is neutral.

- [ ] **28. Inbox empty state [gap].** The mockup has no empty inbox. Use the Requests-tab empty pattern (item 50): dashed 1px --border box, radius 8px, padding 10px 12px, 12px --muted, text "Nothing pending." Show it above History when no pending items remain. Log the question. (L380, L851)
  *Check:* resolve all pending items; the dashed box appears and the badge (6) is hidden.

## C. Graph and node cards

- [ ] **29. Graph header summary.** Top 12px, left 12px, 11.5px JetBrains Mono --muted: "**5** agents · **4** working · **1** idle", then a 1px x 12px divider in --border-hi (margin 0 10px), then "**3** requests" in amber, with the number and the word both amber. Numbers in --text weight 500. At 0 requests the last segment turns --muted and reads "0 requests". (L76, L85-87, L328, L434)
  *Check:* only the last segment is amber; resolve all pending items and it turns grey.

- [ ] **30. Node frame.** 176 x 106px. Padding 14px 12px 0. Background --panel. 1px --border. Radius 8px. Grid columns 48px | 1fr, column-gap 12px, rows 58px auto. Hover background --raised and border --border-hi. Selected: border --accent plus a 0 0 0 1px --accent ring (exception in item 4). (L97-99)
  *Check:* measure one node; select the orchestrator node and confirm the amber ring.

- [ ] **31. Node text.** Name: 13px weight 500, line-height 18px, one line with ellipsis. Model: 11px / 16px JetBrains Mono, --text at 80% opacity. Context: 11px / 16px JetBrains Mono --muted, e.g. "ctx 42.1k". Status row spans both columns: margin-top 8px, gap 6px, 12px / 16px --muted. It holds a 6px dot (--success if working, --muted if idle), then "Working" in weight 500 --text, then "· delegating". (L101-107)
  *Check:* compare line by line with the mockup node text.

- [ ] **32. Generation chip.** On the context line, right-aligned: height 14px, padding 0 4px, 1px --border-hi border, radius 3px, JetBrains Mono 10px / 12px --muted. Mockup shows it only on orchestrator ("g3") and tester ("g2"). Governor, scraper, and researcher are gen 1 and show no chip. (L330, L462, L476)
  *Check:* chips appear on the two nodes only.

- [ ] **33. Request chip.** Absolutely positioned: top -9px, right 10px. Height 18px, padding 0 7px, radius 9px, background --accent, text --on-accent, JetBrains Mono 500 10.5px / 18px, nowrap, no pointer events. Text "1 request" or "N requests". Shown on any node with a pending item of either kind: orchestrator (suggestion), governor (suggestion), tester (request). Hidden on scraper and researcher. (L331)
  *Check:* three chips in the mockup state; each straddles the node's top border.

- [ ] **34. Request bang.** Only on 48px node sprites and the panel header sprite, and only when the agent has a pending tool or command request, not a suggestion. A pixel "!" in --accent: 6px wide bar, 9px tall, then 3px gap, then a 3px square dot; 15px total. Positioned left 21px and top -12px from the sprite box. Blinks: visible for the first 60% of a 2s cycle, hidden for the rest. Mockup shows it on tester only. Orchestrator and governor (suggestions) show none. 32px card sprites never show it. (L36-37, L39)
  *Check:* zoom on the tester sprite to see the "!"; orchestrator and governor sprites have none.

- [ ] **35. Milestone bar.** Under the sprite: margin-top 6px, height 4px, spans the 48px column, gap 2px, six equal segments (flex 1, about 6.3px each), radius 1px. Colours: done --success; pending --border-hi; current --success at 55% opacity. Tooltip "N of 6 milestones". Done counts in the mockup: orchestrator 4, governor 3, tester 3, scraper 2, researcher 1. A current segment shows only on working nodes; the idle governor has none. (L112-116, L461-489)
  *Check:* count segments per node against the list above; hover one bar for the tooltip.

- [ ] **36. Current-segment pulse.** Current segment opacity animates between 0.55 and 0.18 with ease-in-out over 1.8s, infinite (keyframes `seg`). (L40, L115)
  *Check:* record 2s of a node; the current segment dims and brightens.

- [ ] **37. Reduced motion for the milestone bar [gap].** Under `prefers-reduced-motion: reduce`, all animation stops (L390-392). The current segment stays at 0.55 opacity and does not pulse. The mockup also defines a `.still` variant (transparent fill, 1px --success inset ring, opacity 1; L116), but no script applies it. Decide whether to use `.still`, and log the choice.
  *Check:* emulate reduced motion; the current segment is static and still visibly different from a pending segment.

- [ ] **38. Node "used" line [gap].** The mockup node card has no "used ... tok" line, and 106px leaves no room for one. The "used so far" line exists only in the panel (item 44). Do not add it to nodes unless the question is logged.
  *Check:* a node shows only name, model, context, status, and the milestone bar.

- [ ] **39. Edges and legend.** Delegation lines: 1px --muted at 50% opacity. End dots: r 2.5, fill --bg, 1px --muted stroke at 80%. "Waiting on" edge: dotted 1.5px --muted with round caps and a 1.25px arrowhead; label 10.5px JetBrains Mono --muted. "Talking now" edge: dashed amber 1.5px (dash 5 4), animates 1s linear; label amber. Legend under the zoom group: 11.5px --muted, gap 14px, 24 x 8 swatches. (L92-95, L321-326, L504-506)
  *Check:* tester to scraper is a grey dotted line with an arrow; scraper to researcher is a dashed amber line.

- [ ] **40. Zoom group.** Bottom-left at 12px from the edge. Buttons 28px high, min-width 28px, 1px --border border, radius 7px, background --panel. Percentage in the centre: 11.5px JetBrains Mono, min-width 52px. Shows 100% in the mockup. (L118-123)
  *Check:* group sits bottom-left and reads 100%.

## D. Agent panel

- [ ] **41. Panel frame.** Width 520px, anchored right, full height, background --panel, 1px --border-hi left edge. Closed: translated off-screen and hidden. Opens with a 0.22s slide (cubic-bezier(.2,.8,.2,1)). Esc closes it. Selecting a node opens it. (L185-186)
  *Check:* panel is 520px wide; Esc closes it.

- [ ] **42. Header.** Padding 16px 12px 12px 20px, gap 12px, flex. Left: 48px sprite with margin-top 8px. Name 15px / 20px weight 600. Gen pill to the right of the name, gap 8px: height 18px, padding 0 7px, 1px --border-hi border, radius 9px, JetBrains Mono 500 11px / 16px --muted, text "gen 3"; when open, background --raised and text --text. Right: "Open in tab" button (26px, external-link icon) and a 28px close icon button. (L187-190, L194, L358-360, L564-565)
  *Check:* measure the name, gen pill, and buttons against these values.

- [ ] **43. Sub-line.** Margin-top 2px, gap 8px, 12px --muted, nowrap. Contents in order: model id in JetBrains Mono 11.5px at 85% --text ("opus-5.5"); a 2 x 2px muted dot; a 6px status dot (green if working); status text "Working · delegating". Finished agents show a 12px green check instead of the dot. (L191-193, L560)
  *Check:* model id is monospace; working status has a green dot.

- [ ] **44. Context block and "used" line.** Padding 0 20px 14px. Row, 11px JetBrains Mono --muted: "context 42.1k / handoff at 200k", with the percentage on the right (e.g. "21%"). Values are plain, not bold. Bar: margin-top 6px, height 3px, background --border, radius 2px. The fill is --text at 75% opacity, width = context / handoff. The fill is light, not amber. Below the bar, margin-top 7px, 11px mono --muted: "used so far 1.26M tok · this gen 318k". (L195-199, L371)
  *Check:* at 42.1k of 200k the fill is 21% of the bar width; the fill is light grey; the "used so far" line is present.

- [ ] **45. Tabs.** Padding 0 20px, gap 18px, 1px --border bottom edge. Each tab 36px high, 13px --muted, hover --text. Active tab: --text weight 500 with a 2px --text underline at bottom -1px (not amber). Order: Chat, Requests, Timeline, Milestones, Settings. (L200-204, L574)
  *Check:* the active underline is light grey; tab order matches.

- [ ] **46. Requests count.** Inside the Requests tab label: margin-left 6px, min-width 16px, height 16px, padding 0 5px, radius 8px, background --accent, text --on-accent, JetBrains Mono 500 10.5px / 16px, vertical-align 1px. Shows this agent's pending count: 1 for orchestrator, governor, and tester in the mockup. Hidden at 0. (L372, JS L869-870)
  *Check:* tester's Requests tab shows "1"; scraper's shows no badge.

## E. Requests tab

- [ ] **47. Pane padding and sections.** Pane padding 16px 20px 24px. Two sections (Pending, Past) separated by 22px. (L376-377)
  *Check:* spacing between sections measures 22px.

- [ ] **48. Section headings.** "PENDING" and "PAST": 11px weight 500, uppercase, letter-spacing .06em, --muted, margin 0 0 8px, gap 8px. Count follows in JetBrains Mono 11px, letter-spacing 0, --text at 80%. Mockup for tester: "PENDING 1", "PAST 2". (L378-379)
  *Check:* heading and count match these values.

- [ ] **49. Pending cards.** Same card shell as the inbox (items 8, 9, 12-17, 19-21), with two differences: the header shows the label "Request" or "Suggestion" (12.5px weight 600, no sprite) and the relative time on the right. Cards stack with 6px gap. (L378; JS panel variant)
  *Check:* tester's pending card header reads "Request" with "1m ago" and no sprite.

- [ ] **50. Pending empty state.** Dashed 1px --border box, radius 8px, padding 10px 12px, 12px --muted: "Nothing pending. <agent> has no open requests." (L380, L851)
  *Check:* open the Requests tab for an agent with no pending items (scraper).

- [ ] **51. Past list.** Border 1px --border, radius 8px, overflow hidden. Each row padding 10px 12px, 1px --border divider between rows. Title 12.5px / 18px, flex 1. Tag on the right, top-aligned. Time below the title: 11px --muted, margin-top 1px. Newest first. (L381-386)
  *Check:* tester shows two past rows, newest first.

- [ ] **52. Past comment.** Under the time: margin-top 6px, padding 2px 0 2px 10px, 1px --border-hi left border, 12px / 1.5 --muted. Starts with "You:" in weight 500, --text at 85%. Shown only on rows that have a comment. (L387-388)
  *Check:* the vetoed "git push --force" row shows "You: Never force-push main."

- [ ] **53. Past tags.** Same tag as item 27. "Bash: npm test -- --run" is Accepted (neutral). "Bash: git push --force origin main" is Vetoed (red).
  *Check:* the two tags use the colours above.

- [ ] **54. Past empty state.** Dashed box as in item 50, text "No past requests." (L380, L855)
  *Check:* open an agent with no resolved requests.

## F. Milestones tab

- [ ] **55. List.** Padding 12px 20px. Each row height 34px, gap 10px, 13px text, 1px --border bottom edge. Six rows in the mockup. (L284-287)
  *Check:* six rows, each 34px high.

- [ ] **56. Milestone boxes.** 16px circle with a 1px --border-hi border. Done: filled --success, check mark in --bg (10px, stroke 2.2), border --success. Current: border --success with a 6px --success dot at 55% opacity, pulsing as in item 36. Pending: empty border --border-hi, row text --muted. Done and current rows use --text. (L286-291)
  *Check:* 4 done, 1 current, 1 pending, matching the bar counts in item 35.

- [ ] **57. Milestone rows.** Right-aligned time or status: margin-left auto, 11px JetBrains Mono --muted. Mockup content: "Scope the billing migration" 14:02 (done); "Draft workstream plan" 14:02 (done); "Spawn scraper and tester" 14:05 (done); "Delegate fixture crawl" 14:05 (done); "Assign owner for schema workstream" "in progress" (current); "Merge and verify on staging" "pending" (pending). (L648-653, L292)
  *Check:* text and right-hand labels match exactly.

## G. Message-from-agent blocks in chat

- [ ] **58. Agent message block.** Grid 32px | 1fr, column-gap 12px, padding 0 20px, margin-top 18px. Left: 32px sprite with class working or idle. Right: name line (12.5px weight 600, line-height 18px, gap 8px, baseline-aligned) followed by an 11px JetBrains Mono --muted time; then body text 13px / 1.55 --text, margin-top 2px. (L209, L211-213)
  *Check:* the orchestrator's 14:02 message spacing matches these values.

- [ ] **59. User message block.** Same grid. Left: 32px square avatar with a 1px --border-hi border, radius 6px, person icon in --muted. Name line "You" with time. (L210)
  *Check:* the avatar is a square, not a sprite.

- [ ] **60. Inline code.** 12px JetBrains Mono, background --raised, padding 1px 5px, radius 4px. (L214)
  *Check:* "scraper" in the orchestrator message uses this style.

- [ ] **61. Thinking toggle.** Height 20px, 12px italic --muted, gap 4px. Chevron rotates 90 degrees when open. Body: 1px --border-hi left border, padding 2px 0 2px 10px, 12px / 1.5 italic --muted. (L216-220)
  *Check:* "Thinking · 6s" opens its body.

- [ ] **62. Tool call block.** Margin-top 8px, 1px --border, radius 6px, background --bg. Header 28px high, padding 0 10px 0 8px: 12px --muted chevron; name in 12px JetBrains Mono 500; argument 11.5px mono --muted with ellipsis; duration 11px mono --muted; "ok" in 11px mono --text, 1px --border-hi box, radius 3px, padding 0 5px, line-height 16px. Expanded body: 1px --border top edge, padding 8px 10px 2px. "INPUT" and "OUTPUT" labels 10.5px, uppercase, letter-spacing .06em, --muted. Output 11.5px / 1.5 mono, max-height 112px, scrolls. (L221-233)
  *Check:* expand the Grep block; labels, "ok" box, and output height match.

- [ ] **63. No amber in the transcript.** Chat text, tool blocks, and thinking blocks contain no amber. Streaming caret: 6 x 13px bar in --text at 80%, blinking every 1.1s. (L215)
  *Check:* sweep the chat pane for amber; none.

## H. Motion

- [ ] **64. Working sprite bob.** 1.2s, steps(1,end), infinite. translateY from 0 to -(size/16): -3px at 48px, -2px at 32px. (L34, L38)
  *Check:* two frames 0.6s apart show the sprite at different heights.

- [ ] **65. Request blink.** 2s, steps(1,end), infinite. The "!" is visible for 0-60% of the cycle and hidden for 61-100%. (L37, L39)
  *Check:* record the tester sprite; the "!" blinks.

- [ ] **66. Transition timings.** Hover colour and border: 0.12s. Panel slide: 0.22s. Resolved-card fade: 0.25s, starting at 1.3s, removal at 1.6s (item 23). (L48, L98, L185, L357)
  *Check:* hover a node and time the transition; time a resolve as in item 23.

- [ ] **67. Reduced motion.** With `prefers-reduced-motion: reduce`, no animation or transition runs. Sprites stop bobbing, the "!" stays solid, the milestone pulse and the talking-now dash stop, the caret stops, the panel appears without sliding, and a resolved card disappears without fading. (L390-392)
  *Check:* DevTools > Rendering > emulate prefers-reduced-motion; screenshot the Graph and confirm the "!" is visible and nothing moves.

---

## Gaps and open questions

Each item below must be logged in `docs/DESIGN-QUESTIONS.md`. This checklist does not write that file.

| # | Gap | Items | Interim behaviour |
|---|---|---|---|
| 1 | Brief says Approve and Deny; mockup says Accept and Veto | 18, 20, 21 | Accept and Veto |
| 2 | No blocking-approval variant or waiting copy | 18 | Note with amber dot, placeholder "waiting on you" |
| 3 | No empty inbox state | 28 | Dashed box, "Nothing pending." |
| 4 | Node cards have no "used ... tok" line; the mockup puts it in the panel | 38, 44 | Panel only |
| 5 | Mockup uses amber for non-attention items; brief says attention only | 4 | Keep mockup; reviewer decides |
| 6 | `.still` milestone variant is defined but never applied; reduced-motion look undefined | 37 | Static 0.55 opacity |
| 7 | Off-token colours #c9c7c2 and #b4b2ad; 10.5px font size not in tokens.css | 22, 33, 48, 62 | Literal values |
| 8 | Token names differ: mockup --amber, --ok, --amber-hi vs tokens.css --accent, --success, --accent-hi | Colour table | Use tokens.css names |
