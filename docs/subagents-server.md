# Subagents: server notes (2026-10-31)

How `docs/subagents-spec.md` is implemented on the server side, and the decisions taken where the spec was silent.

## Flow
1. A top-level agent calls `spawn {name, task, model?}` (console-mcp → `POST /api/console/spawn` → `ConsoleService.spawn` → `AgentManager.spawnSubagent`).
2. The subagent is a normal agent row (`spawned_by` = parent, `reports_to` = parent, role worker, lean mode, Haiku/low or Sonnet/medium, the parent's working folder, an automatic sprite) and gets `task` as its first user message. Same concurrency queue as every agent.
3. When its FIRST turn ends (`result` event) the manager sends `[result from <name>]\n<final text>` to the parent as an ordinary automated message (queued/injected if the parent is mid-turn, a new turn if idle), logs it as an agent message (graph edge) and timeline entries, then finishes the subagent (process stopped, report `{outcome: text trimmed to 600 chars, workedWith: [parent], decisions: [], source: 'agent'}`).
4. A turn that ends in error sends `[result from <name>] failed: <first line>` and leaves the subagent in the `error` state (process stopped, not finished).

## Decisions
- **Persistence:** migration 8 adds `agents.spawned_by` and `agents.result_sent`. `result_sent` is what makes "only the first completed turn reports" survive a restart and revival.
- **"Running" subagent** (the limit of 6 and the `finish` guard) = spawned by the parent, first turn not reported, not finished, and not stopped/errored. A queued subagent counts.
- **Subagents that never produce a result** also tell the parent, once: crash (`failed: <last stderr line>`), the user stopping/deleting/marking it finished while it works (`failed: it was stopped before it finished`), or stopped while still queued (`failed: it was stopped before it started`). Without this a parent that waits would wait forever. Not sent during server shutdown. After a server restart a subagent that was mid-turn stays stopped and nobody is told (the parent died too).
- **Parent finished** (user "Mark as finished"): the result is not delivered; a quiet `system` inbox note on the parent is written (`<child> finished after <parent> had finished`, first 300 chars of the result). The subagent still finishes normally. **Parent deleted:** result dropped (logged). Children are never stopped by their parent going away.
- **Working folder:** the subagent copies the parent's `cwd` override (null = follows the same global workspace folder as the parent).
- **Subagent prompt:** only the short subagent note (plus a prompt the user typed for it); no worker role prompt, no console note. The parent's name in it is frozen when the subagent is made, so renaming/deleting the parent never makes a mid-turn subagent look outdated.
- **MCP:** a subagent's server (`CONSOLE_SUBAGENT=1`) lists only the worker `request` tool (kind question or approval, routed to its parent as `[request from <name>]`, answered with `message`; docs/autonomy-plan.md T3), plus `approve` outside Bypass. The server refuses every other console tool from a subagent token. (Before T3 a subagent had no `--mcp-config` at all in Bypass.)
- **Forged prefixes:** result text goes through `neutralizeAgentText` plus an extra escape of `[result from` at any line start (server-local, `agent/subagent.ts`; `shared` is untouched). The same extra escape is applied to ordinary `message` texts. The task sent to the subagent is escaped the same way.
- **`finish` guard:** `error: you cannot finish yet: <n> milestone(s) still open (...): finish them, then set completed: <total>. <n> subagent(s) still running (...): end your turn and wait for .... your question "<title>" is still unanswered: end your turn and wait for the reply.` `finish` from a subagent is refused. The user's "Mark as finished" is not guarded.
- `reportsTo` of a subagent may be a non-orchestrator (the parent). Duplicating a subagent makes a normal agent with no `reportsTo`.

## Protocol note and the eval override
`server/src/console/protocol.ts` holds the parent's note in ONE constant (`PROTOCOL_NOTE`, 105 words; the test limit was raised from 90 to 110 for the spawn guidance and the questions-with-options clause).

Eval runs only: set `CONSOLE_PROTOCOL_VARIANT_FILE=<path to a text file>` in the environment of the console SERVER process. The file's text (trimmed) replaces the whole note for every top-level agent launched by that server; "You report to <name>." is still appended. It is read once per server process and throws if the file is empty or missing, so a typo cannot silently run the default. Variants are not held to the word limit. Never set it for the user's normal server.

## Cost (live, Haiku 5.5, lean, ENABLE_TOOL_SEARCH=false, first request input-side tokens)
`npx tsx server/scripts/overhead.ts` (3 live runs): before 11516; + `spawn` tool only 11662 (**+146**); + the new note (spawn guidance, 87 → 89 words) 11666 (+4 more). After the questions-with-options change (`request` gets an `options` property, note 105 words; 1 more live run, `--only-after`): **11709, so +193 tokens per request in total** for every top-level agent (spawn tool +146, note and request changes +47). Subagents carry none of this.

## Live check
`npx tsx server/scripts/subagent-live.ts` (2 claude processes, port 4941): a Haiku parent spawned "adder", the subagent answered `42`, the parent got `[result from adder]\n42`, the subagent was finished with report outcome `42`.

## Questions with options (docs/interaction-spec.md)
- `request` takes optional `options` (2 to 6 different one-line strings, each clipped to 80 chars; only for kind question, else a short error). Stored as JSON in `inbox_items.options` (migration 9, with `answer`). A request routed to an orchestrator carries them as an `Options: a / b` line.
- `POST /api/inbox/:id/resolve` accepts `answer` (only with accept on a question, else 400). Delivery: `[console] Your question "<title>" was answered: <answer>` (+ ` Comment: ...`); veto on a question: `[console] The user skipped your question "<title>"; decide yourself.`; everything else unchanged, including a question accepted with no answer. Title and answer are one line with forged prefixes escaped (`console/question.ts`).

## Round 2 fixes: milestones and chat questions (2026-10-31)
- **`milestones`**: `set` (3-7 labels) and `completed: n`, the number of milestones finished counting from the first (0 = none, the item count = all). It sets the progress, never clamps: out of range is an error. `done` is refused with a pointer to `completed`; a count sent as digits in a string is accepted. Replies list the open labels (`ok 2/5, open: Review; Ship`). Native TodoWrite was measured at +3,420 first-request tokens (it needs CLAUDE_CODE_ENABLE_TASKS=0 in this CLI, otherwise the Task* tools replace it), so it was not adopted.
- **Chat questions become cards**: when a top-level agent's turn ends, nothing else is queued for it, and its final message asks the user something (`console/chat-question.ts`, pure), the console creates a normal question item with `source: 'chat'` (title = the question sentence, detail = the rest of that paragraph, options from a list, "A, B, or C" or Yes/No). Not for subagents or when the agent already has a question/approval open. Answering the card sends the answer as a plain user message (`Warm`, plus `(answering: <question>)` only if the agent has moved on); skipping sends "Skip that question and decide yourself."; the user typing in the agent's chat resolves the card as `answer: "(replied in chat)"` with nothing sent. `finish` expires a pending chat card.

## Persistent workers (docs/workers-spec.md, 2026-10-31)
Replaces the one-shot parts above (step 3 of the flow, "Persistence", the `finish` wording for subagents); everything else stands.
- A worker **stays alive after reporting**. Every turn end sends `[result from <name>]\n<text>` to the parent, bumps `reports` (migration 11, `agents.reports`) and leaves the worker idle on the graph; `AgentSummary.reported` is true when `reports > 0` and nothing is owed or running (both fields are optional in `shared`, so older fixtures keep type-checking).
- `result_sent` now means "nothing owed": cleared whenever a message reaches the worker (the task, the parent's follow-up, or the user typing in its chat), set when the result or a failure notice is delivered. A failed turn is not a report.
- **Follow-up**: the parent's `message` to its own worker is delivered as a plain user message (no `[message from ...]` prefix; forged `[result from` prefixes still escaped); routing already allows parent to child under every policy.
- **"Running" worker** (limit of 6 and the `finish` guard) = spawned by the parent, not finished, not stopped or errored, and with a turn owed or in flight. An idle worker that reported is not running. The refusal wording is unchanged.
- **Retire**: when the parent's `finish` is accepted the manager (`retireWorkers`) stops each idle worker that has reported and shelves it with `{ outcome: its last report (600 chars), workedWith: [parent], decisions: [], source: 'agent' }`; the timeline line on the worker is `Retired by <parent>` (kind `finished`). Errored workers and workers that never reported stay on the graph. Revive = resume as before; a revived worker's next turn reports again (to a finished parent that is the quiet inbox note).
- **Worker note** (agent/subagent.ts, 54 words with a one-word parent name) and the `spawn` tool's `task` description carry the "full brief" guidance; the protocol note's spawn sentence is `` `spawn` starts a worker: end your turn; its report arrives as "[result from <name>]". `` (the note stays at 110 words).
- **Tools**: `LEAN_TOOLS` is `Read,Write,Edit,Bash,Glob,Grep,WebSearch,WebFetch` for every lean and ultra agent.
- Live check: `npx tsx server/scripts/worker-live.ts` (ports 4990/4991).
