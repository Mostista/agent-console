# Handoff (written 2026-11-18, v1 first build)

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

- `master` holds the build: `v1` was merged into it on 2026-11-18 at the user's word (fast-forward, so `v1` and
  `master` are the same commit). Nothing was pushed.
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

## How it was checked

- Unit and integration tests against the fake CLI: shared 23, server 1,211, console-mcp 15, web 455. All pass
  (`npm test`; run the server suite alone, a few tests time out under load).
- `npm run check:live -- --all` on real agents (Sonnet orchestrator, Sonnet workers), 2026-11-18: 54 of 54 checks over
  four scenarios (a team build, Pause all and Resume all mid-run, a worker the user made, a server restart mid-run).
  A team run of a three-file web app used 72,000 to 90,000 tokens (orchestrator about 40,000 of that).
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
- **Long sessions.** The live runs were minutes long. Handoffs at 100,000 tokens of context, many hours of work and
  teams of more than three workers are covered by unit tests only.
- The model table (`shared/src/models.ts`) was verified on CLI 2.1.285; newer model ids need a live probe before they
  are added.
- Code identifiers still say `subagent` in many places (`spawnSubagent`, `subagent.ts`) where every text the user
  and the agents read says worker. Renaming them is mechanical and was left out to keep the last change small.
- When the time a worker has been waiting for its parent's answer matters (the ten-minute reminder), it is counted
  from the last server start.

## Things left on the machine for the user to decide

- `data/backup-before-phase3-merge/`, `data/smoke-2026-10-29T20-09-54-088Z/`, `data/tmp-models/`: old development
  leftovers inside the data folder. Not touched.
- `data/research-runs/`: the raw runs of the eval rounds (large). Safe to delete if the measurements are not needed.
- A playwright install in the user's own Python (`C:\VScode\Python\Lib\site-packages\playwright`) from an eval agent on
  2026-11-10.

## Next, in the order I would do it

1. Use it on a real project for a day and read `data/console.db` afterwards the way this build did: the timeline and
   the transcripts show what the guarantees missed.
2. When a usage limit hits, check that the bar says "Usage limit reached · resumes HH:MM" and that agents continue; fix
   the classifier if the message differs.
3. The two things the critic ranked highest that were not built: showing what each agent changed (files and a diff),
   and a console-run page check at `finish` whose result goes on the finish card.
