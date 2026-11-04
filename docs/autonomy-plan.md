# Autonomy plan: agents that lead instead of waiting to be told (2026-11-04)

The user's experience after real use: "the agents can't think for themselves and I have to micromanage everything"; the orchestrator should
decide on its own when to build or change its team, ask only when it must, and keep the work moving. A screenshot of a real run shows the
mechanics behind it: an orchestrator whose messages to its own team "keep coming back rate-limited", so it parks and waits for the user.

## 1. Why it feels like micromanagement (root causes, from the code)

1. **No playbook.** The orchestrator's prompt is the frozen 110-word protocol note (server/src/console/protocol.ts): it says how to call
   the tools, not how to lead. Nothing tells it to size the team itself, decide defaults, check on workers, or retire them.
2. **The loop guards assume the user is the hub** (server/src/console/service.ts `refuse`): any sender gets 6 messages per 5 minutes, any pair
   is blocked after 3 round trips "until the user writes to either of them", any recipient is cut off after 10 inbound messages. A parent
   briefing four workers trips all three, and the refusal says nothing about when it lifts.
3. **Nothing wakes a parked orchestrator.** When a message is refused, a worker goes quiet, or a question stays unanswered, the orchestrator
   ends its turn and nothing happens until the user types. (The stale-question skip at `finish` is the only self-driving rule so far.)
4. **Workers cannot escalate.** They have no console tools (kept at 101 tokens on purpose), so a blocked worker can only put it in its report.
5. **Asking is free and deciding is not rewarded.** The evals score whether a `request` is well-formed, not whether it was necessary.

## 2. Routes considered

| Route | What it is | Verdict |
|---|---|---|
| A. Playbook in the role prompt | A ~250-word leadership playbook in the orchestrator's role prompt (cached per process; the protocol note stays frozen) | **Core.** Cheapest lever, biggest behavioural change |
| B. Self-driving loop in the server | Guards scoped to the team, refused messages tell when they lift, nudges when a worker is silent or a question is stale, auto-retry | **Core.** Removes the need for the user to unblock anything |
| C. Governor (periodic Haiku review) | A short fresh run every N milestones / X minutes that reviews a team summary and proposes add/remove/nothing | **Safety net, second.** Already agreed in the feature list; it is how "suggest agents" becomes natural without the orchestrator being told |
| D. Workers get `request` (routed to the parent) | One extra tool (~150 tokens) so a worker can ask its parent instead of guessing | **Core, small.** |
| E. Score interventions in the evals | New metric: user interventions per task (requests + messages the user had to send to finish), plus refused messages | **Core.** Otherwise we cannot tell whether A–D worked |
| F. Fine-tune by more tool schema text | Longer tool descriptions | Rejected: every token is paid on every request; the note is frozen at 110 words for a reason |
| G. Hard-code team templates | Spawn a fixed team per task type | Rejected: that is the micromanagement, moved into code |

Chosen: A + B + D + E now, C right after (same branch family, separate session). Plus the two items the user asked for directly:
the 96% weekly cutoff and the threshold handoff.

## 3. Tasks (each one session; the brief is the task text)

### T1 Team-scoped guards and self-driving nudges (server) — cloud, Sonnet
Files: server/src/console/service.ts (`refuse`, the guard counters), service tests, server/src/agent/manager.ts (idle announce), shared/src/inbox.ts if a new note kind is needed.
- Guards: a parent → its own worker, and a worker → its parent, are never rate-limited or loop-blocked. Peer pairs keep the loop guard, but it
  lifts by itself after 10 minutes, not only when the user writes. The per-sender limit becomes per pair (6 per 5 min) and the inbound cap
  excludes the recipient's own parent/children. Every refusal says when it lifts ("rate limited: try again after 14:32").
- Nudges (console-written `[console]` lines to the parent, at most one per cause per 10 minutes): a worker silent for 10 minutes in a turn
  ("still working, 34 tool calls, 10 min"); a worker that ended its turn without a report; a `request` to the user unanswered for 10 minutes
  ("decide it yourself and continue unless it is irreversible"). A message refused by a guard is retried once when the guard lifts, and the
  sender gets "[console] your message to X was delivered now".
- Tests for every rule (pure functions where possible). `npm run typecheck && npm test` green.
Done when: a parent can brief 6 workers in a minute and exchange 10 messages with each; the tests show each nudge and the retry.

### T2 Weekly cutoff at 96% (server + web) — cloud, Sonnet
Files: server/src/agent/manager.ts (`updateWindows`, `pauseAll`), server/src/settings or wherever global settings live, shared/src/usage.ts,
shared/src/settings, web/src/components/UsageBar.tsx and the settings pane.
- Setting `weeklyCutoff` (default 0.96, range 0.5–1.0, slider in the global settings next to the usage bar, label "Stop everything at N% of
  the week").
- When any `rate_limit_event` reports `seven_day.utilization >= weeklyCutoff`: stop every running agent immediately (process stop, not
  pause-at-boundary), mark the console "cut off until <resetsAt>", refuse every start/message/spawn with "weekly cutoff: usage is at 97%,
  resets <date>", and write one system note in the inbox. New messages are held like pause-all and released when a later event shows
  utilization below the cutoff or `resetsAt` has passed.
- The usage bar turns red past the cutoff with the reset time; the header shows a "cut off" chip.
- Tests on parser fixtures (a rate_limit_event at 0.97) for the stop, the refusals, the hold and the release.
Done when: a fixture run crosses 96% and every agent stops; the UI shows the state; the tests cover it.

### T3 Orchestrator playbook + worker `request` (prompt, mcp, server) — cloud for the code, local for the live runs
Files: server/src/agent/roles.ts (orchestrator role prompt), server/src/console/protocol.ts (do not change the note: a test pins it),
console-mcp/src/server.ts (`request` for workers), server/src/agent/subagent.ts (worker note), server/src/console/service.ts (routing of a
worker's request to its parent as "[request from <name>]", answered with `message`).
- Playbook (~250 words, in the role prompt, not the note): you lead the team; size it yourself from the task (one worker per independent piece,
  none for coupled work); spawn directly and tell the user what you did, do not ask permission for team changes under 3 workers; decide every
  default yourself (names, layout, library choices, formats) and record it in `finish` decisions; ask with `request` only when the answer is
  irreversible, expensive, or changes the goal, and never more than 2 open questions at a time; while a question is open keep working on what
  does not depend on it; check `team` when a worker is silent and send a follow-up before replacing it; a refused or failed message is not a
  reason to stop, carry on and retry later; retire workers by finishing; report progress to the user in one short message per milestone,
  not per worker result.
- Workers get `request` (kind question/approval only), routed to their parent; the parent answers with `message`. Worker note gains one
  sentence: "Ask your parent with `request` only when you cannot proceed."
- Keep the subagent fixed overhead under 300 tokens and the orchestrator role prompt under 400 tokens (measure with evals/subagents/tokens.ts).
Done when: the typecheck and tests pass, the token measurements are in the PR description, and the playbook text is in the role prompt.

### T4 Threshold handoff (server + web) — cloud, Sonnet
Files: server/src/agent/manager.ts (`onProcessStatus` waiting branch, `freshSession` as the model), server/src/console/service.ts
(`handoffNote` already stores notes), web/src/components/AgentPanel.tsx (gen pill), docs/BUILD-PLAN.md §2.3 and docs/research/handoff.md §5
(read-only).
- At a turn end (status `waiting`) with `contextTokens >= handoffThreshold` and the agent not finished/external/paused: send one automated
  message asking for the handoff note (console agents: "call handoff_note with goal, done, in progress, next steps, decisions, key files, how
  to verify"; workers without console tools: "reply with that note as text"). At the next turn end: take the note written since the ask (or
  the last assistant text), end the session with reason `handoff`, start gen N+1 on a new session id with milestones kept, and send as its
  first message "You are continuing your own work after a context handoff (gen N+1). Your note: …". Journal `handoff`; transcript status line.
- Gen pill in the panel header ("gen 2") with the chain popover from the mockup (start, end, context at handoff per gen).
- Tests with the fake CLI: forced low threshold → gen 2 starts with the note; no second handoff right after; external/finished agents never.
Done when: `server/scripts/worker-live.ts`-style fake run shows gen 2 continuing, and the tests cover the rules.

### T5 Interventions metric and the autonomy scenario (evals) — cloud for the code, local for the runs (Max plan)
Files: evals/subagents/metrics.ts (group G), scenarios.ts, report.ts, scoreboard.ts, docs/evals/metrics.md.
- Group G "autonomy": user interventions per task (requests the user had to answer + user messages after the brief), requests that were
  unnecessary (answered with the default or skipped as stale), refused messages, nudges fired, minutes the orchestrator spent parked (turn
  ended, work outstanding, nothing happening). Targets: 0 interventions on app tasks, 0 refused messages.
- Scenario `team`: a three-piece app (e.g. a notes app with sync-free storage, a CSV import and a settings page) where the brief says "build it
  with a team and only ask me if you must"; the user model answers nothing for 15 minutes; score = finished with all pieces present and
  interventions = 0.
- Run `team`, `followup`, `tip` x3 on Sonnet before and after T1+T3 (local, about 12 runs), and put the before/after in docs/evals/autonomy.md.
Done when: the metric is in the scoreboard and the before/after table exists.

### T6 Governor (server + mcp) — cloud, Sonnet, after T1/T3 merge
Per docs/BUILD-PLAN.md §2.4: a short fresh Haiku run every N completed milestones or X minutes (both settings, plus "review now"), reading a
server-written team summary (`team` output + milestones + open requests + last user message), answering with one `review` call
(add / remove / nothing, with reasons) that becomes an inbox suggestion card and a `[console]` line to the orchestrator. Never runs while the
cutoff is active. Tests on a fixed summary.

## 4. Order and places
- Cloud (credits, expire 2026-11-05): T1, T2, T4 in parallel today; T3 and T5 code in parallel; T6 after T1/T3 land.
- Local (Max plan, behind the 96% cutoff): the live runs of T5 and the final live check of T3/T4.
- Each cloud session works on its own branch from `master`, opens a PR, and the coordinator session merges locally after `npm run typecheck
  && npm test && npm run build`.

## Status (2026-11-04)

T1 (team-scoped guards, nudges), T2 (weekly cutoff, default 96%), T3 (playbook, worker `request`), T4 (threshold handoff), T5 (autonomy
evals) and T7 (cleanup) are merged on master. Measured locally the same day (docs/evals/autonomy.md, docs/evals/autonomy-scoreboard.md):
group G is zero before and after on every scenario, because the short scenarios never trip the guards; what changed is the behaviour
the user complained about: `team` spawned a team in 1 of 3 runs before and 5 of 5 after (Sonnet; 5 of 5 on Opus), and the three-piece app
passed its browser check 0 of 3 before and 5 of 5 after. The playbook needed two rewrites to get there: "do small tasks alone" and any
"tightly coupled" wording let Sonnet build a three-file app alone; the rule that worked is an action ("spawn at least two workers before
you write any file yourself"). T6 (governor) is not started; docs/next-steps/plan.md section 2 lists the corrections to T1/T3/T5 that
come next (stall counter, requests with a default and a timer, an `underspec` scenario).
