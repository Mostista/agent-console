# Handoff (written 2026-11-26, v1 first build, v1.1 and v1.2)

Read this, then `docs/ARCHITECTURE.md` (what the console guarantees), then `CONTRIBUTING.md` (rules for changing the code).

## What the user asked for

On 2026-11-16 the user ended the measurement cycles and asked for the first build: it has to work reliably ("I don't want
stuff happening some of the times"), be easy to use, show clearly what the agents are doing, make managing agents easier,
be optimized, have no redundant or over-engineered code, and leave the working folder organized. Research that says "use
a weaker model because it is cheaper" is bogus in their words and was to be critiqued and removed. The bar: the best agent
management software there is; test critically, and have an agent critique the decisions.

Standing preferences that still hold: decide design questions alone; give builder agents specific coding tasks (named
files, the exact change, the command that proves it is done); report progress while working; when a session hits the
5-hour usage limit, continue by yourself after the reset.

## Where things are

- `master` holds the first build: `v1` was merged into it on 2026-11-18 at the user's word (fast-forward, so `v1` and
  `master` are the same commit).
- `v1.1` (what the user asked for next: "choose what the next most important things are and do them", see "What v1.1
  adds") was merged into `master` the same day at the user's word, also fast-forward.
- `master` was pushed to `origin` on 2026-11-18 at the user's word (with v1 and v1.1).
- `v1.2` (what the user reported after trying the app on a real project of their own, see "What v1.2 changes") was
  merged into `master` on 2026-11-26 at the user's word, fast-forward. Those three commits are not pushed.
- The repository was made public on 2026-12-06 at the user's word, with an MIT licence, a README with screenshots
  (`docs/images/`, taken from a demo team with `.tmp/v1/shoot-*.mjs`) and `CONTRIBUTING.md`. Before that the commit
  authors were rewritten to the owner's GitHub no-reply address and the Windows user name was taken out of tests and
  fixtures, so every commit hash changed on that day. `CLAUDE.md` is not in the repository any more (it had been removed
  from the whole history on GitHub before this); its rules are in `CONTRIBUTING.md`, and a local untracked copy is kept.
- Tag `research-archive` (`82f5e26`, master before the build) holds everything that was removed: the eval harness (`evals/`), the
  cycle plans and eval write-ups, the raw research runs, the old specs. The raw run data of the eval rounds was never in
  git; it is in `data/research-runs/`.
- `docs/FINDINGS.md` is the critical summary of the token research: what held up, what was wrong (the Haiku "savings"
  were the price ratio; in tokens Haiku used 1.6 to 3.4 times more), what is not known.

## What v1 is

53 settings became 8. Measured winners are fixed behaviour; losers and never-used switches are deleted with their code.
The server enforces the guarantees listed in `docs/ARCHITECTURE.md`: a persisted message queue, one meaning for pause,
interrupted turns that resume (pause, usage limit, server restart, stall, first API error), a usage limit that is waited
out, results that go to whoever started the turn, team membership for agents the user creates, required file ownership,
a write guard on shell commands, one truthful work state per agent. `npm start` serves the app on one port.

## What v1.1 adds

(v1.2 renamed the agents' `finish` to `deliver`: where this section says "finish", read "delivery".)

- **What each agent changed.** A Files tab on every agent: the files it wrote or edited, an orchestrator's workers
  included, each change as a line diff. Read from the Write and Edit calls in the transcripts (`server/src/agent/changes.ts`),
  so no git repository is needed. Scratch files in the temp folder are left out.
- **The console checks the pages itself at `finish`** (guarantee 13): it opens the changed pages in a headless browser;
  errors refuse the finish once, and what the next finish finds is on the finish card. The card also lists the files of
  the run.
- **A refused console tool call no longer reads "ok" in the chat** (it reads "refused" or "waiting").
- **The "waiting" reply of `finish` tells the agent to end its turn.** A live run showed an orchestrator sleeping 20
  seconds in Bash to poll for a worker.
- **Two more live scenarios**: `bigteam` (five workers at the same time) and `handoff` (the orchestrator passes its
  handoff point while a worker is out).
- **One name in the code**: the `subagent` identifiers are `worker` now.

## What v1.2 changes

The user built a hum-to-piano app with an Opus orchestrator and reported two things; reading that session in
`data/console.db` showed two more.

- **Agents deliver, they do not finish** (the user: "orchestrators should not finish by design, they should keep finding
  what's next to do"). In their session the orchestrator finished three minutes in, was shelved, and its second finish
  killed the local server it had just started for them. The tool `finish` is now `deliver`: the report is a card in the
  chat, the agent stays on the graph with its process alive, nothing queued for it is dropped. Only "Mark as finished"
  shelves an agent.
- **An orchestrator goes on by itself, as far as the user allows** (guarantee 14). `deliver` carries `next`. The
  console sends the orchestrator on with its first next step, up to "Rounds on its own" rounds in a row (Settings,
  default 3, 0 to 10). A message from the user starts the count again and withdraws a "go on" line that is still
  waiting. A chain starts only from a round that did work; a delivery whose turn was cut short does not go on. After the
  last round it rests in the state "Delivered" and the card offers its next steps as buttons.
- **Every message says who wrote it** (the user: "a message from an agent appears as from you"). The chat guessed the
  sender from a text prefix, and a parent's task to its worker has none. The server now stores the sender with every
  message an agent takes up (`stampSources` in the manager).
- **A parent can give its worker more files** (`message` with `owns`), and `owns` accepts absolute paths inside the
  work folder. In the session a worker was told to add a file and then blocked from writing it, and the orchestrator's
  first two `spawn` calls were refused for absolute paths that were inside the work folder.
- **Nudges to deliver go out only when a delivery is owed** (a file changed, a worker was used, or the console started
  the round). A turn that only answered the user is left alone.

- **A sign-out or a lost connection holds the team instead of failing agents** (added 2026-11-26, guarantee 4). The
  user's CLI was signed out ("Failed to authenticate: OAuth session expired and could not be refreshed"); the console
  retried once and marked the orchestrator failed, on every message. A week earlier a short internet drop had failed a
  worker and the orchestrator the same way. Both are now kinds of the limit state (`signed_out`, `offline`): agents
  are interrupted with cause `outage`, their processes are stopped so the continued turn starts with the new sign-in,
  the bar says what to do (`claude auth login`), and the console checks by itself (`claude auth status`, a DNS
  lookup) and continues. "Try now" on the bar makes the agents try at once.

The bound on unattended work (the rounds setting) is my decision, not the user's request: they asked for an orchestrator
that keeps going. If they say it stops too early or runs too long, change the default.

## How it was checked

- Unit and integration tests against the fake CLI: shared 23, server 1,258, console-mcp 15, web 469. All pass
  (`npm test`; run the server suite alone, a few tests time out under load).
- `npm run check:live -- --all` on real agents (Sonnet orchestrator, Sonnet workers), 2026-11-18 on `v1.1`: 82 of 82
  checks over six scenarios (a team build, Pause all and Resume all mid-run, a worker the user made, a server restart
  mid-run, five workers at once, a handoff mid-run). A team run of a three-file web app used 79,000 to 99,000 tokens
  (orchestrator about 40,000 of that); five workers building five pages used 243,000; a run with one handoff 123,000.
  Two checks were added to every scenario after that run (the finish report lists the changed files; the console
  opened every changed page at finish) and run on the team and five-worker scenarios only: 28 of 28.
- v1.1 by hand in the browser with an Opus orchestrator and two workers: the Files tab filling in while they worked, a
  page with a planted console error refusing the first `finish`, and the finish card showing the files and the error.
- By hand in the browser, with an Opus orchestrator: a build, a follow-up to a finished orchestrator, pause and resume, a
  killed server, a user-made worker, an approval in non-bypass mode, the Settings page.
- v1.2, 2026-11-18: tests shared 23, console-mcp 15, web 487, server 1,301, all passing. `check:live --all` (seven
  scenarios now, `rounds` is new): 124 of 131; the 7 failures were two checks in the script itself (one looked before
  the workers had been retired, one read only the last round's report), corrected and re-run on the team, five-worker
  and rounds scenarios: 58 of 58. In `rounds` (limit 1) the orchestrator delivered, went on once by itself with a
  reviewer, delivered again and rested; a second request from the user did the same again. Tokens: a three-file app
  74,000; five workers 230,000 to 312,000; the rounds scenario (four deliveries) 270,000 to 408,000, so a round of its
  own costs about as much as the request it follows.
- v1.2 by hand in the browser (Sonnet orchestrator, limit 1): the worker's task shown as a message from its lead, the
  delivery card with files, page check and next steps, the round on its own with a reviewer whose findings went back to
  the builder, the second card with next steps as buttons, and a button sending its step.
- The sign-out hold, 2026-11-26: tests shared 23, console-mcp 15, web 500, server 1,323, all passing; one real agent
  against the really signed-out CLI; the bar and "Try now" in the browser. No live check run (it needs a signed-in CLI).
- v1.2 was reviewed by an independent critic after the build: 9 findings, 7 fixed with tests S1 to S8 in
  `server/src/console/deliver.test.ts` (a user's redirect could be overridden by a waiting "go on" line; an accepted
  delivery was lost when the process stopped before the turn ended; the last delivery of a chain did not notify; the
  status button reset the rounds count; a round of its own could end silently). Not changed: see the limits below.
- An independent critic reviewed the design before the build (18 findings, most accepted: it found that the user's
  six-day stall was a half-on Pause all, not a restart) and the finished build afterwards (15 findings, 4 of them
  blockers that the live check had not caught: three ways a team could stop with nothing left to wake it, and `finish`
  deleting unread reports). All 15 were fixed and are covered by tests in `server/src/agent/reliability.test.ts`.

## Not verified, and known limits

- **A real usage limit has not hit a running team.** The handling is unit-tested against the real message text found in
  the user's Claude logs ("You've hit your session limit · resets 10:50am (...) (error type rate_limit, HTTP 429, ...)").
  The first real limit is the test; if the CLI reports it in a shape the classifier misses, the agent's turn is treated
  as an API error (retried once after a minute, then reported as failed).
- **The write guard is not a sandbox.** It refuses redirects, `tee`, `sed -i`, `perl -i`, `patch` and starting another
  Claude. A script the agent runs (`node -e`, `python -c`, `bash -c "..."`) can still write a file.
- **Quality was not re-measured.** The fixed behaviours come from cycle 5, where every arm passed every check; the blind
  review of built apps that was planned there was never done.
- **Long sessions.** The live runs were minutes long. A handoff was forced live by setting the handoff point to 1,000
  tokens and five workers ran at once, but hours of work, a handoff at a real 100,000 tokens of context and teams of
  more than five are covered by unit tests only.
- **The return from a sign-out was not seen with a real sign-in.** Entering the hold was checked against the really
  signed-out CLI (the agent is held, not failed; the bar and the inbox note; "Try now" tries and the hold comes back),
  and the real probe answered "not signed in" in 0.3 s. That the team continues once `claude auth status` says
  "loggedIn": true is tested with the fake CLI only. Why it expired: the CLI's stored sign-in (`~/.claude/.credentials.json`) had empty
  tokens and `loginEnded: "time_limit"`, so a sign-in lasts a limited time and will end again. After
  `claude auth login` in a terminal, `claude auth status` said "loggedIn": true and a real turn ran.
- **An outage is not kept across a server restart** (like a plan limit): the agents are continued 20 seconds after the
  start, fail the same way, and the hold is entered again.
- **Rounds on its own spend tokens with nobody watching.** Up to three rounds after every request by default, each
  about the cost of the request. A "go on" line held by a usage limit runs when the limit lifts. The bound is the
  setting; there is no check that a round was worth it.
- **An agent that delivers in every turn never hands off.** The handoff is asked at a turn end, and not at one that
  completes a delivery, so an agent whose rounds are one turn long keeps growing its context until the CLI compacts it.
  Orchestrators with workers end turns inside a round and hand off there.
- **An answer given on an inbox card is not shown as "You"** in the agent's chat (it is the console's line about the
  answer) and does not start the rounds count again.
- **The write guard refuses `sed -i` on scratch files in the temp folder too** (seen three times in the user's
  session; the agents rewrote the file with Write).
- **The Files tab only sees the file tools.** A file changed by a script or a shell command is not listed.
- **The page check at a delivery opens static pages.** It serves the page's folder and loads the file; an app that needs
  its own server or a build step is not started by the console.
- The model table (`shared/src/models.ts`) was verified on CLI 2.1.285; newer model ids need a live probe before they
  are added.
- When the time a worker has been waiting for its parent's answer matters (the ten-minute reminder), it is counted
  from the last server start.

## Things left on the machine for the user to decide

- `data/backup-before-phase3-merge/`, `data/smoke-2026-10-29T20-09-54-088Z/`, `data/tmp-models/`: old development
  leftovers inside the data folder. Not touched.
- `data/research-runs/`: the raw runs of the eval rounds (large). Safe to delete if the measurements are not needed.
- A playwright install in the user's own Python (site-packages) from an eval agent on 2026-11-10.

## Next, in the order I would do it

1. Use it on a real project for a day and read `data/console.db` afterwards the way this build did: the timeline and
   the transcripts show what the guarantees missed.
2. When a usage limit hits, check that the bar says "Usage limit reached · resumes HH:MM" and that agents continue; fix
   the classifier if the message differs.
3. Ask the user how the rounds feel after a day: whether three is right, and whether the next steps it picks are what
   they would have picked.
4. What I would build after that: a link to open what was built (the user asked their orchestrator to "turn it on and
   give me the link"; the console could serve the workspace on a second local port), a check command of the user's own
   choosing at a delivery for projects that are not
   static pages (a test command per workspace is a real choice, so it may be a setting), and a real sandbox for the write
   guard if the user wants agents confined to the workspace.
