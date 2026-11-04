# Phase 3 UI glitch review

Mocked data (2 agents plus one named `research-assistant-for-literature-review`, a transcript with a long message from another agent, a code block, a table, a long Windows path, and the agent panel open). Viewports 1280x800 and 1920x1080, panel 360px and 900px, inbox snapped left and right. Screenshots (`review-*.png`) were removed from `docs/screens` on 2026-11-04 and live in git history.

Severity: high = hides or cuts off content or a control; medium = clearly visible, hurts reading or finding things; low = polish.

## Findings

1. **high**: Graph node name runs past its card border and under the inbox. The name `research-assistant-for-literature-review` is not truncated inside the node. (`review-1920x1080-panel360-inbox-right.png`)
2. **high**: At 1280x800 with the 900px panel, the inbox covers the graph. "New agent" is cut to "+ New agen", the zoom controls are squeezed, and only about 60 to 100px of canvas is left. (`review-1280x800-panel900-inbox-left.png`, `review-1280x800-panel900-inbox-right.png`)
3. **medium**: Agents sit outside the visible graph. At 1280x800 with the 360px panel, the third agent (research-assistant, reports to Bo) is not visible. At 1920x1080 with the 900px panel, only Ada is visible. The graph does not refit when the panel width changes, so the agents are behind the panel. (`review-1280x800-panel360-inbox-left.png`, `review-1920x1080-panel900-inbox-left.png`)
4. **medium**: Inbox card agent names truncate hard. At a 280px inbox the name shows as "rese...", at 340px as "research-assi...", so the card does not show who is asking. (`review-1280x800-panel900-inbox-right.png`, `review-1920x1080-panel360-inbox-right.png`)
5. **medium**: Grey labels "summary of the command" and "agent's description" sit beside the tool tag on each approval card and read like unfilled placeholders. (`review-1920x1080-panel900-inbox-left.png`)
6. **medium**: A Windows path splits inside a word at 360px: "annotated" breaks across two lines ("annot" / "ated"). (`review-1920x1080-panel360-inbox-right.png`)
7. **medium**: At 360px the table is cramped. The first column wraps one word per line and the DOI column runs to the panel edge, with no visible scroll cue. (`review-1920x1080-panel360-inbox-right.png`, `review-1280x800-panel360-inbox-left.png`)
8. **low**: Each approval card repeats "X is waiting for this", "+ add comment" and "Show command" under the buttons. This is clutter when several cards stack. (`review-1280x800-panel360-inbox-left.png`)
9. **low**: The code block's PowerShell line is cut at the panel edge with no scroll hint, at both 360px and 900px. (`review-1280x800-panel360-inbox-left.png`, `review-1920x1080-panel900-inbox-left.png`)
10. **low**: At 360px the "message from <long name>" label stacks onto two lines and crowds the timestamp. (`review-1280x800-panel360-inbox-right.png`)
11. **low**: At 360px the agent header's "Open in tab" action collapses to an icon with no label, so it is harder to find. (`review-1280x800-panel360-inbox-left.png`)

Checked and clean: no page-level horizontal overflow in any of the 8 captures, no unexpected scrollbars in the transcript or inbox, and no overlap between the inbox and the agent panel (overlap 0 px in every capture). The inbox and panel meet cleanly at all four combinations.

## E2E results (own instance, ports 4888 / 5888, data dir outside the repo)

| Script | Result | Notes |
|---|---|---|
| `web/e2e/inbox.ts` | PASS | exit 0 |
| `web/e2e/inbox-resize.ts` | PASS | exit 0 |
| `web/e2e/chat.ts` | PASS on rerun (45 checks) | First run failed one check: the thumbnail count read before the missing image's lazy-load 404 had fired. Looks like a timing race in the test, not a UI bug. Not reproduced on rerun. |
| `web/e2e/composer.ts` | PASS (39 checks) | Needed a fixture folder (`COMPOSER_WS`). The first attempt failed only because the fixture PNG was 64px and the script expects 16px. Made 3 live `claude-haiku-5-5` runs. |
| `web/e2e/msg-policy.ts` | PASS on rerun (11 checks) | First run timed out on the wide pass waiting for the "Anyone" radio, after the screenshot. Not reproduced on rerun; could be a flaky re-render, worth a look if it recurs. |
