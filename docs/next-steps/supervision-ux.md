# Supervision UX: leading the team instead of babysitting it (2026-11-04)

Research note for the console. Companion to docs/autonomy-plan.md (the agents decide more) and docs/looping-plan.md (the board, deliver/stand by). This one is about the **person's side**: how one supervisor runs many autonomous agents without reading everything. Owner's complaints it answers: "I have to micromanage everything" (A), "agents feel superficial" (B), "milestones make them linear: finish and delete myself" (C), "I can't tell what a worker is doing while it runs" (D).

## What the evidence says, in one paragraph

How many agents one person can run is bounded by *fan-out* = how long an agent can be left alone before it degrades divided by how long it takes to re-task it (Olsen & Goodrich; Olsen & Wood). Raising neglect tolerance (agents that keep going sensibly) and cutting interaction time (fast to see, fast to steer) is the whole game. Humans cannot watch a quiet display for more than about half an hour (Bainbridge 1983), and under multi-task load they miss automation failures after about 20 minutes when the automation is reliably good (Parasuraman, Molloy & Singh 1993; Parasuraman & Manzey 2010), so monitoring must be done by the system and the person is paged only on exceptions. Paging has a budget: pages must be urgent, actionable and need judgment (Google SRE); process-control standards put the manageable long-term rate at about 6 alarms an hour, 12 at most, and call more than 10 in 10 minutes a flood (ISA-18.2 / EEMUA 191). Approval prompts do not add safety at volume: users accept 93% of Claude Code permission prompts, and "approval fatigue" was the user-side cause in 80 of 290 real agent file-damage reports (Anthropic; YoloFS study). Making the person edit every plan raised cognitive load and did **not** raise trust or outcomes in a 248-person CHI 2025 study; plan *quality* did (1.8% execution accuracy for poor plans vs 66.7% for good ones). And reading raw traces is the slow path: a structured activity feed and timeline cut the time to answer questions about an agent run by 38% (AgentGUI). The ten changes below follow from this.

## The ten changes

### 1. A "Needs you" tier with a rate budget, instead of a newest-first inbox
**Problem (A).** Every card looks equally urgent, so the person reads all of them, and the agents learn that asking is free.
**Pattern.** Three tiers, like pages / tickets / logs: *Needs you* (blocked, irreversible, or goal-changing: a page), *Later* (FYI, "decided on its own", worker reports: batched), *Log* (history). A visible rate meter ("5 asks in the last hour"); when the rate crosses the budget (default 6 an hour, flood at 10 per 10 minutes) the server tells the orchestrator to decide more itself (the T3 playbook already caps it at 2 open questions).
**Evidence.** SRE paging rules (urgent, actionable, requires judgment; email alerts "fill with noise", use a dashboard for subcritical problems); ISA-18.2 alarm rates; Horvitz's attention-sensitive alerting (defer when the cost of interruption exceeds the cost of delay).
**Fit.** Inbox header gets a tier segment (Needs you / Later / Log) and a rate chip next to the badge. The grey "decided on its own" cards and worker reports go to *Later*. Each *Needs you* card gets one "why now" line ("blocks scraper and tester", "irreversible: drops a table"). The header count "3 requests" becomes "2 need you".

### 2. Ask with a default, and auto-decide reversible questions on a timer
**Problem (A).** A `request` parks work on the person. The T1 nudge ("decide it yourself after 10 minutes") exists, but the person never sees the default.
**Pattern.** Every request carries the agent's recommended answer, a first-person confidence ("fairly sure" / "unsure"), the reversibility, and for reversible ones a deadline: "I'll go with X at 14:32 unless you say otherwise." Irreversible or goal-changing ones wait. Answers become data: the T5 interventions metric counts "defaulted" vs "answered".
**Evidence.** Devin 2.1 asks clarifying questions only at low confidence and waits for sign-off only when unsure; its green-confidence tasks were twice as likely to merge as red. First-person uncertainty ("I'm not sure, but...") reduced over-reliance and raised accuracy in a 404-person experiment (Kim et al. 2024). Linear's SDK: "ask only when needed", with elicitation as a distinct activity type.
**Fit.** Request card: title, "Suggests: X · fairly sure · auto-accepts in 9m", Accept / Veto / Comment. The node's `rq-chip` shows the countdown. History shows "defaulted (X)" in grey so the person can audit what was decided for them.

### 3. A live "now" line per worker, derived from tool events, not self-reported
**Problem (D).** "Working · running tests" in the mockup is a static label. The person opens the transcript to find out what a worker is really doing.
**Pattern.** The server derives a three-part live line from stream-json `tool_use` events and the board: *doing* (current board item), *now* (tool plus argument summary: `Bash npm test`, `Edit src/x.ts`), *last change* (file, seconds ago), plus counts ("34 tool calls, 11 min in this turn"). Transient: each event replaces the last.
**Evidence.** Linear marks `thought` and `action` activities ephemeral (replaced by the next) so the issue shows what the agent is doing without a feed of noise. AgentGUI splits traces into reasoning / generation / tool calls with visual cues; in its study participants answered questions about runs in 90 s vs 145 s (38% faster, p = 0.023) with accuracy up from 80% to 93%. Claude Code's agent panel keeps one live row per teammate and collapses idle ones.
**Fit.** Graph node `.n-status` becomes the live line; hover shows the last three tool calls. The panel header subtitle mirrors it. The Timeline tab gets rollups ("Bash x12, Edit x5 in the last 10 min") instead of one row per call.

### 4. A "Changed since you last looked" diff per agent
**Problem (D, B).** The chat is the only window on the work, so agents read as talk. The output (files) is invisible until the end.
**Pattern.** Track writes per agent (Edit/Write events plus `git status` in the workspace) and show a Changes view: per-file diffs, a marker at the person's last visit, and line comments that are sent to the agent as one batch. Net summary on the node: "+120 -14 · 6 files".
**Evidence.** Claude Code desktop's Changes card (`+12 -1`) opens a diff where line comments are submitted together and Claude answers with a new diff; Cursor 2.0 and the Codex app review each agent's diff in its own worktree; GitHub Mission Control shows session logs and files changed in one view; YoloFS shows a net-change summary (added / modified / deleted / renamed) staged for one keep-or-discard decision. Review is the bottleneck for agent work: in the AIDev corpus of 456k agent PRs, roughly 70% faced longer review, no review, or rejection.
**Fit.** New panel tab *Changes* next to Timeline; the node gets a `+n -m` meta under the model; shelf entries get the same meta for post-hoc review (change 10).

### 5. Risk-tiered approvals: allow, classify, ask; batch the reversible, interrupt the irreversible, undo the rest
**Problem (A).** The global segment is all-or-nothing: Default floods the person, Bypass makes them blind.
**Pattern.** Per-tier policy instead of one switch: reads auto; in-workspace edits auto **with a checkpoint and a Rewind**; shell commands on a deny list (delete outside the workspace, `git push`, network, secrets) always ask; everything else through `--permission-mode auto` (classifier) where the CLI offers it, or a Haiku classifier of our own. Approvals batch into one card ("scraper wants to run 3 commands") with per-item toggles. Escalate to a real prompt after repeated blocks, as auto mode does (3 in a row, 20 total).
**Evidence.** Anthropic's auto mode post: 93% of prompts are accepted; read-only tools are allowlisted, in-project edits skip the classifier, only the rest is classified; "approval fatigue, where people stop paying close attention". YoloFS: 290 incident reports, 80 caused by fatigue auto-approval and 31 by uninformative prompts; staged mutations cut interactions to 0.4 per task vs 0.9 while keeping success. Mitchell, Ghosh & Passi: predefine bounded autonomy, "group related actions into reviewable batches or diffs". Claude Code checkpoints keep 100 per session and rewind code, conversation or both (Bash writes are not tracked, so our Rewind must snapshot the workspace itself).
**Fit.** The Permissions segment becomes a popover: *Reads auto · Edits auto + undo · Shell: ask on risk · Classifier on/off*, with a per-agent override in Settings. The node menu gains "Rewind to 14:02". Approval cards in *Needs you* show the command's effect (paths touched), not just the command.

### 6. One plan check at kickoff, not step approval; overview first, detail on demand
**Problem (A, B).** Today the person either trusts the orchestrator blind or interrogates it in chat. Neither is a review.
**Pattern.** At spawn and at each re-plan, the orchestrator posts one *Plan* card: goal, pieces and owners (the initial board items), what it will decide itself, what is risky, its confidence, and the questions it still has (at most 2). Accept means go; the person edits items inline only on red flags. No further per-step gates.
**Evidence.** Plan-then-execute (CHI 2025, n = 248): making users edit plans raised mental demand and frustration and did not improve trust or outcomes; plan quality did (1.8% vs 66.7% execution accuracy); the authors ask for "overviews and interactive detail-on-demand". Devin's interactive planning treats the plan as the review checkpoint and skips sign-off when confidence is high; Claude Code agent teams auto-approve teammate plans and let the lead review them.
**Fit.** A `plan` card type in the inbox (Needs you tier when confidence is low, Later tier otherwise), rendered from the board; the Milestones/Board pane shows the same items with "decided by orchestrator" tags from the `finish` / `deliver` decisions.

### 7. Management by exception on the graph: colour only what deviates
**Problem (A, D).** All nodes glow "Working". The person has to look at each one to know whether anything is wrong.
**Pattern.** The server computes exception signals per agent, the dashboard equivalent of neglect tolerance: silent > 10 min in a turn, same tool failing three times, no board movement in 20 min, tokens per hour over budget, tests red, blocked on a question, handoff imminent. One amber or red chip with the reason; everything else stays calm. Signals are tuned so that a quiet graph genuinely means "nothing to do".
**Evidence.** Air-traffic guidance assigns the controller a supervisory role, "intervening only by exception", with alerts that pull attention back and are never suppressed without the controller's input (FAA/DOT human factors guidance). NASA's m:N work: attention limits make supervision of many agents poor unless the system directs it. Bainbridge: monitoring for rare abnormalities must be automatic. Devin Desktop's command center groups every session by status (in progress / blocked / ready for review). The T1 nudges already detect most of these; this surfaces them to the person.
**Fit.** Generalise `.rq-chip` into an exception chip ("stuck · 3 failed Bash", "silent 12m", "ctx 92%"); the legend gains "needs attention"; the canvas stats line shows "2 need attention" and the tab-strip dot turns amber for those agents only.

### 8. Team reports on a cadence; OS notifications only for "needs you" and "all done"
**Problem (A, B).** Per-worker messages arrive one by one; the person lives in the inbox and still has no narrative of progress.
**Pattern.** The orchestrator's user-facing output becomes a *Team report* card: done / in progress / blocked / decisions made / what I need from you, posted on each delivery and every 30 minutes while workers are active (the T11 check-in writes it). Browser or OS notifications fire only for the Needs-you tier and for "team idle, nothing open". A "quiet until" control holds non-urgent cards.
**Evidence.** Batching notifications to three fixed times a day made people more attentive and less stressed than continuous delivery; hourly batching changed nothing and switching off entirely raised anxiety (Fitz et al. 2019, n = 237). Claude Code desktop notifies only when a session finishes while you are not viewing it, or "needs your approval". Anthropic's team guidance: check in and steer, and "three focused teammates often outperform five scattered ones".
**Fit.** `team-report` card in the Later tier with collapsible sections and links to agents; "Quiet until 15:00" next to Pause all in the usage bar; the Graph tab badge counts only Needs-you.

### 9. Decisions with reasons and evidence, plus override metrics and spot checks, so trust stays calibrated
**Problem (B, and the risk behind A).** Once agents decide more, the person either rubber-stamps or distrusts everything. The grey "decided on its own" card has a Reasoning link but no evidence and no feedback loop.
**Pattern.** Every autonomous decision shows the one-line reason and the evidence it rests on (files read, tests run, the board item), with a right / wrong thumb. The History header shows override stats ("you reversed 3 of 41 decisions this week; 2 reversals were right"). One in N autonomous decisions is surfaced as a 10-second *Spot check* card so attention never fully switches off.
**Evidence.** Amershi et al.'s guidelines: "make clear why the system did what it did", "support efficient correction". Mitchell, Ghosh & Passi propose exactly these monitors: review duration against approval rate, override rates, canary tasks, and auditing the agent's narrative against the raw action log. Override rate and override accuracy are the calibration metrics in an Academy of Management trust routine. Variable rather than constant reliability keeps human detection up (Parasuraman 1993), which is what a spot check simulates. Caution from "Beyond Accuracy": dumping full procedural traces pushes overseers toward false alarms; show the evidence, not the transcript.
**Fit.** `.q-why` grows an evidence list and the thumb; the History header shows the stats; a `spot-check` card type with Looks right / Reverse.

### 10. Post-hoc review as a first-class moment: timeline, replay and blame; the shelf becomes a review queue
**Problem (C, B).** Finishing moves the agent to a shelf with a token count; its work is never looked at as work. With T9 (stand by instead of finish) the shelf becomes "Retired", which still needs a review step.
**Pattern.** A delivered or standing-by agent shows "delivered 14:02 · verified: npm test 42 pass · 6 files · 2 open board items". Opening it gives a Timeline with a scrubber that replays the diff over time, tool-call rollups, decisions, requests and handoffs, and a per-file "who last touched this" view across agents. Two actions: *Looks good* (marks reviewed) and *Send back* (wakes the agent with the comment, per T9).
**Evidence.** GitHub Mission Control centres review on session logs plus files changed; Linear keeps the agent's activity on the issue; AgentGUI's overview timeline is what made trace questions 38% faster; YoloFS's net-change summary at the end of a task is the review surface its users commit from.
**Fit.** Shelf items gain verification and diff meta and an unreviewed dot; the Timeline tab gains the scrubber and rollups; the panel's read-only bar becomes "Standing by · send a follow-up"; the Graph legend adds "unreviewed".

## Order and how to tell it worked

Do 3, 4 and 7 first (they fix D directly and cost no model tokens), then 1, 2 and 8 (interruptions), then 5 (approvals), then 6, 9 and 10. Measure with the T5 group plus three supervision numbers: asks per hour reaching the person, minutes from an exception to the person's first look, and override rate / override accuracy. The target is the fan-out formula read backwards: more agents per person at the same number of interventions.

## Sources

1. Olsen & Goodrich, *Metrics for evaluating human-robot interactions* (PERMIS 2003): https://faculty.cs.byu.edu/~mike/mikeg/papers/OlsenGoodrichPERMIS2003.pdf ; Olsen & Wood, *Fan-out: measuring human control of multiple robots* (CHI 2004): https://hci.rwth-aachen.de/materials/conferences/CHI2004/1p231.pdf
2. Bainbridge, *Ironies of automation* (Automatica 1983): https://gwern.net/doc/sociology/technology/1983-bainbridge.pdf
3. Parasuraman, Molloy & Singh 1993 (NASA NTRS): https://ntrs.nasa.gov/citations/19930055574 ; Parasuraman & Manzey 2010, *Complacency and bias in human use of automation*: https://pubmed.ncbi.nlm.nih.gov/21077562/
4. NASA, *A theoretical approach to management of limited attention* (m:N operations): https://ntrs.nasa.gov/api/citations/20230015664/downloads/AttentionAAM_CMF_ec.pdf
5. FAA/DOT, *Human factors guidance for AI/ML decision support in ATC*: https://rosap.ntl.bts.gov/view/dot/86694/dot_86694_DS1.pdf
6. ISA-18.2 / EEMUA 191 alarm rates (Yokogawa summary): https://www.yokogawa.com/cn/library/resources/media-publications/implementing-alarm-management-per-the-ansi-isa-182-standard-control-engineering/ ; Emerson, *Alarm management by numbers*: https://d1-live.emerson.com/documents/automation/article-alarm-management-by-numbers-deltav-en-38292.pdf
7. Google SRE book, *Monitoring distributed systems*: https://sre.google/sre-book/monitoring-distributed-systems/
8. Horvitz, Jacobs & Hovel, *Attention-sensitive alerting* (UAI 1999): https://arxiv.org/abs/1301.6707
9. Fitz et al., *Batching smartphone notifications can improve well-being* (Computers in Human Behavior 2019): https://communities.springernature.com/posts/batching-notifications-can-improve-attention-well-being-and-productivity
10. Anthropic, *Claude Code auto mode* (engineering post): https://www.anthropic.com/engineering/claude-code-auto-mode
11. *Don't let AI agents YOLO your files* (YoloFS, 290 incident reports): https://arxiv.org/abs/2604.13536
12. Mitchell, Ghosh & Passi, *AI agents push humans out of the loop* (NeurIPS 2026 poster): https://arxiv.org/abs/2608.23642
13. He, Demartini & Gadiraju, *Plan-then-execute* (CHI 2025): https://arxiv.org/abs/2502.01390
14. Kim et al., *"I'm not sure, but..."* (FAccT 2024): https://arxiv.org/abs/2405.00623
15. *Adjust for trust* (trust-adaptive explanations, up to 38% less inappropriate reliance): https://arxiv.org/abs/2502.13321
16. Chen et al., *Beyond accuracy: how procedural traces shift the decision criterion of LLM overseers*: https://arxiv.org/pdf/2609.18204
17. Amershi et al., *Guidelines for human-AI interaction* (CHI 2019): https://www.microsoft.com/en-us/research/project/guidelines-for-human-ai-interaction/
18. Academy of Management Perspectives, *When should your team override AI? A trust calibration routine*: https://journals.aom.org/doi/10.5465/amp.2025.0019
19. Zhao et al., *AgentGUI: an interface for observing and steering long-running AI agents* (EMNLP 2026 demo): https://arxiv.org/abs/2607.26300
20. AIDev, agentic pull requests on GitHub: https://arxiv.org/abs/2507.15003 ; review-burden follow-up: https://arxiv.org/html/2601.19287
21. Linear, agent interaction SDK: https://linear.app/developers/agent-interaction and https://linear.app/blog/our-approach-to-building-the-agent-interaction-sdk
22. Claude Code docs: agent teams https://code.claude.com/docs/en/agent-teams ; desktop app https://code.claude.com/docs/en/desktop ; checkpointing https://code.claude.com/docs/en/checkpointing
23. Cognition, *Devin 2.1* (confidence scores): https://cognition.ai/blog/devin-2-1 ; Devin Desktop agent command center: https://docs.devin.ai/desktop/agent-command-center
24. Cursor 2.0 multi-agent interface (SD Times): https://sdtimes.com/ai/cursor-2-0-enables-eight-agents-to-work-in-parallel-without-interfering-with-each-other
25. OpenAI Codex app (threads, worktrees, diffs; secondary write-up): https://intuitionlabs.ai/articles/openai-codex-app-ai-coding-agents
26. GitHub Agent HQ / Mission Control (Visual Studio Magazine): https://visualstudiomagazine.com/articles/2025/10/28/github-introduces-agent-hq-to-orchestrate-any-agent-any-way-you-work.aspx
27. Karpathy, *Software 3.0* (autonomy slider, generation-verification loop): https://www.latent.space/p/s3
28. Google DeepMind *AI agent traps* (human-in-the-loop traps, approval fatigue), as summarised in the 2026 Singapore Consensus: https://arxiv.org/pdf/2608.14611
