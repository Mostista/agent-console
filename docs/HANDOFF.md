# Handoff (written 2026-11-18, v1 first build and v1.1)

Read this, then `docs/ARCHITECTURE.md` (what the console guarantees), then `CLAUDE.md` (rules for changing the code).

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
  `master` are the same commit). Nothing was pushed.
- Branch `v1.1` (three commits on top of master, not merged) holds what the user asked for next ("choose what the next
  most important things are and do them"): see "What v1.1 adds".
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
- **The Files tab only sees the file tools.** A file changed by a script or a shell command is not listed.
- **The page check at `finish` opens static pages.** It serves the page's folder and loads the file; an app that needs
  its own server or a build step is not started by the console.
- The model table (`shared/src/models.ts`) was verified on CLI 2.1.285; newer model ids need a live probe before they
  are added.
- When the time a worker has been waiting for its parent's answer matters (the ten-minute reminder), it is counted
  from the last server start.

## Things left on the machine for the user to decide

- `data/backup-before-phase3-merge/`, `data/smoke-2026-10-29T20-09-54-088Z/`, `data/tmp-models/`: old development
  leftovers inside the data folder. Not touched.
- `data/research-runs/`: the raw runs of the eval rounds (large). Safe to delete if the measurements are not needed.
- A playwright install in the user's own Python (`C:\VScode\Python\Lib\site-packages\playwright`) from an eval agent on
  2026-11-10.

## Next, in the order I would do it

1. Merge `v1.1` into `master` once the user has looked at it.
2. Use it on a real project for a day and read `data/console.db` afterwards the way this build did: the timeline and
   the transcripts show what the guarantees missed.
3. When a usage limit hits, check that the bar says "Usage limit reached · resumes HH:MM" and that agents continue; fix
   the classifier if the message differs.
4. What I would build after that: a check command of the user's own choosing at `finish` for projects that are not
   static pages (a test command per workspace is a real choice, so it may be a setting), and a real sandbox for the write
   guard if the user wants agents confined to the workspace.
