# Phase 4 glitch review

Reviewer run on the mocked e2e stack (own ports 4890-4899 / 5890-5899, never 4318 / 5173).
Screenshots (`p4review-*.png`, 1280x800 and 1920x1080 unless the name says otherwise) were removed from `docs/screens` on 2026-11-04 and live in git history.
Severity: high = blocks a task or hides content; medium = visibly wrong or hard to find; low = polish.

## E2E results

| Script | Result | Checks |
|---|---|---|
| web/e2e/graph.ts (mock 4890, vite 5890) | pass, scenarios a-k | all ok, 0 console errors |
| web/e2e/shelf.ts (vite 5891) | pass, exit 0 | 93 ok, no page errors |
| web/e2e/settings.ts (vite 5892) | pass, exit 0 | 99 ok, no console errors |
| web/e2e/glitches.ts (vite 5893) | pass, exit 0 | 47 ok |
| web/e2e/inbox.ts (vite 5894) | pass, exit 0 | 37 ok, 0 errors |
| web/e2e/inbox-resize.ts (vite 5895) | pass, exit 0 | 121 ok, 0 errors |
| web/e2e/chat.ts (vite 5896) | pass, exit 0 | 45 ok, no console errors |
| web/e2e/composer.ts (live server 4897, 3 haiku runs) | pass, exit 0 | 39 ok |

No failures, so no reruns were needed. The e2e scripts overwrote the then-tracked screenshots in docs/screens; those were restored with `git checkout -- docs/screens` (the folder has since been removed, see above).

Bottom-of-graph check (zoom group, legend, shelf; inbox docked left; panel 360 and 900; 1280x800 and 1920x1080): no bounding-box overlap between the three, except the report popover case (H1) and the clipped legend at panel 900 / 1280 (H2).

Not verified: animation smoothness or frame timing. This review checked the animation names and the reduced-motion behaviour through the e2e only.

## Findings

### High

- **H1. The report popover hides the zoom controls and most of the legend.** The popover covers the zoom group in the bottom-left of the graph at both sizes. Only the end of "talking now" shows past its right edge. Where: `p4review-shelf-8-report-1280x800.png`, `p4review-shelf-8-report-1920x1080.png`.
- **H2. Panel 900 in a 1280x800 window squeezes the graph to about 312px.** The stats line (working / idle / done) and the "0 requests" pill disappear, and the legend's "talking now" is cut at the panel edge. Where: `p4review-bottom-panel900-inbox-left-1280x800.png`.

### Medium

- **M1. Panel 360 at 1280x800 pushes the team under the inbox edge.** After an agent is selected, linter, tester and builder are cut off at the inbox edge. The minimap appears, but the view stays at 40% zoom. Where: `p4review-minimap-panel360-1280x800.png`.
- **M2. Card text is too small to read at low zoom.** At 59% (team at 1280) the text is about 7px; at 40% it is about 5px. Where: `p4review-team-1280x800.png`, `p4review-minimap-panel360-1280x800.png`.
- **M3. The fold chevron is hard to find.** It is a roughly 12px grey circle sitting on the orchestrator's bottom border. Where: `p4review-team-1920x1080.png` (about x645, y498), `p4review-team-1280x800.png` (about x384, y378).
- **M4. The shelf clips its third row with no scroll cue.** With 8 finished agents at 1280x800, six show and the third row is cut by the status bar. Where: `p4review-shelf-8-1280x800.png`, bottom edge.
- **M5. The shelf's meta value changes format and has no label.** Most cards show a clock time (01:47), but older ones show a date ("30 Oct" on indexer). Nothing says the value is the finish time. Where: `p4review-shelf-8-report-1920x1080.png`, indexer card.
- **M6. The temporary curve between unlinked agents is cramped.** It is squeezed into a gap of about 25px between scout and helper, so it reads as a short dashed stub, not a curve. Where: `p4review-talking-1280x800.png` (about x860, y380-405).

### Low

- **L1. The "Open chat" links in the edge popover are low contrast.** They look disabled. Where: `p4review-edge-popover-1920x1080.png`, footer.
- **L2. The edge popover opens at the canvas centre, not beside the clicked line.** It covers the cards in between. Where: `p4review-edge-popover-1920x1080.png`.
- **L3. The Timeline filter chips wrap at 360px.** Four chips sit on the first row, and "Lifecycle" and "Errors" sit alone on the second. Where: `p4review-timeline-panel360-1280x800.png`.
- **L4. "Tidy up" is an unlabelled icon.** It is the only control in the zoom group with no text. Where: `p4review-team-1280x800.png` (about x164, y741).
- **L5. Each card repeats information.** It shows the model, ctx, used, and a status line such as "Idle · ready", so five small lines per card at 100%. Where: `p4review-team-1920x1080.png`.
- **L6. The legend is low contrast and tiny.** "reports to" and "talking now" are about 11px grey. Where: `p4review-team-1920x1080.png`, bottom-left.
- **L7. The milestones "Every [5]" value box is barely visible.** It has almost no border or contrast in the off state. Where: `p4review-settings-1280x800.png` (about x420, y576).
- **L8. The composer footer has a trailing separator.** It reads "haiku-5.5 · medium ·" with nothing after the dot. Where: `p4review-bottom-panel360-inbox-left-1280x800.png` (about x1090, y732).
- **L9. The minimap is large for a sparse graph.** About 167x110px. Where: `p4review-minimap-panel360-1280x800.png`.

### Looked fine

- Team layout at 1920x1080: no overlaps, workers in one row, unlinked agents beside the team (`p4review-team-1920x1080.png`).
- Folded team: the stacked card and its "6 workers · 2 working" label read clearly (`p4review-folded-team-1280x800.png`).
- Settings tab: sections, toggles and the permission banner are aligned at 1280 and 1920 (`p4review-settings-1280x800.png`, `p4review-settings-1920x1080.png`).
- Timeline at 360px: rows, times and the red error line are clear (`p4review-timeline-panel360-1280x800.png`).
- Shelf at 1920x1080: all 8 cards visible in two rows, with no overlap (`p4review-shelf-8-1920x1080.png`).
- Edge popover at 1920x1080: newest first, "Show more" works, and the timestamps are present (`p4review-edge-popover-1920x1080.png`).
