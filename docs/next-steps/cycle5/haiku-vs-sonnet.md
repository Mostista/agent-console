# Cheaper workers: Haiku 5.5 and low-effort Sonnet against the baseline (2026-11-11)

Runs: baseline `evals/.runs/20261111-153640` (Sonnet 5.5 workers, effort medium), Haiku `20261111-153643`, low effort `20261111-153647`.
Each arm ran `multi-4-team` and `multi-8-team` 5 times, always with a Sonnet 5.5 orchestrator. That is 10 runs, 60 apps and 725 checked steps per arm.
Helper scripts are in `.tmp/c5/haiku/`. `analyze.py` writes `data.json`, and `summarize.py`, `thinking.py`, `bloat.py`, `hdsize.py`, `merged.py` and `extra.py` print the tables below.

**Haiku workers also ran at low effort.** `manager.ts:945` stores `effort: 'low'` for every `model: 'haiku'` spawn, so all 35 Haiku workers have `effort: "low"`.
The Haiku arm therefore compares Haiku at low effort with Sonnet at medium. Low-effort Sonnet workers have `effort: null` in their config and get `low` from the `workerEffort` setting (`launch.ts:196`).

## 1. Quality (app checks)

Artefacts are any failing `kanban` step, plus the list step "export of the filtered view uses the edited text".

| | baseline | Haiku | low effort |
|---|---|---|---|
| steps passed, raw (both scenarios) | 718 / 725 | 718 / 725 | 703 / 725 |
| artefact failures | 7 (list export x7) | 7 (list export x4, kanban 3 steps in 1 run) | 22 (list export x7, kanban 15 steps in 1 run) |
| steps passed without artefacts | **718 / 718** | **718 / 718** | **703 / 703** |
| multi-4-team, raw / without artefacts | 270/275, 270/270 | 272/275, 272/272 | 257/275, 257/257 |
| multi-8-team, raw / without artefacts | 448/450, 448/448 | 446/450, 446/446 | 446/450, 446/446 |
| remaining failing steps (real defects) | 0 | 0 | 0 |
| runs with every app passing (score `app`) | 3 / 10 | 6 / 10 | 3 / 10 |

No failing step remains once the artefacts are removed, so there is nothing to list. I opened the two kanban cases anyway:
- **Haiku, multi-8-team r4: 3 steps (delete, empty state after delete, survives reload). Not a defect.** The Delete button runs `if (window.confirm('Delete card "…"?')) deleteCard(id)` (`work/kanban/app.js:178`). Playwright dismisses dialogs by default, so `confirm` returns false and the card stays. A user who clicks OK does delete it.
  - This is a new artefact type that `multi-failures.md` does not list (A5: a confirm dialog on delete). The spec does not forbid a confirmation for kanban.
- **Low effort, multi-4-team r3: 15 steps. Not a defect.** Every card title is an always-editable `<input type=text class=title>` (`app.js:60-66`). This is the known A2 artefact: the check reads only `innerText`.
- **The list export failures:** all 18 have the detail "clicking Export produced no download, blob / data link or visible CSV text". That is the known A1 pattern, and I did not re-open them one by one.

## 2. Rework by the orchestrator

| per run (mean of 10) | baseline | Haiku | low effort |
|---|---|---|---|
| `message` to a worker after its first report | 0 (0 in 10 runs) | 0 | 0 |
| orchestrator Write/Edit/Bash fixing an app file | 0 | 0 | 0 |
| replacement spawns after the first report | 0 | 0 | 0 |
| orchestrator turns ending after the first report | 2.3 | 2.4 | 2.2 |
| orchestrator tokens after the first report | 83.9k | 103.9k | 81.0k |
| of which output | 1,030 | 986 | 895 |
| orchestrator USD after the first report | $0.0457 | $0.0634 | $0.0464 |
| orchestrator USD, whole run | $0.0799 | $0.0975 | $0.0750 |
| review calls after the first report (10 runs total): Read / Bash | 6 / 18 | 23 / 13 | 19 / 8 |
| refused `finish` calls | 0 | 0 | 3 (finish called right after spawning: "waiting: N workers still running") |

No arm needed any rework. Haiku workers cost the orchestrator **+$0.018 per run (+22%)** in review: it read Haiku's larger files more (23 Reads against 6), and in multi-8 it had one worker more.

## 3. Worker behaviour (means per worker)

| | baseline (30 workers) | Haiku (35) | low effort (30) |
|---|---|---|---|
| API calls | 3.6 | 4.9 | 2.9 |
| output tokens | 6,060 | 7,088 | 4,716 |
| of which thinking | 108 (1.8%) | 1,821 (25.7%) | 60 (1.3%) |
| all tokens (input + cache + output) | 47.2k | 90.4k | 35.8k |
| first-call context (same tools, same prompt) | 7.6k | 13.2k | 7.6k |
| largest context | 13.5k | 20.7k | 12.1k |
| USD (tokens.json) | $0.0852 | $0.0054 | $0.0664 |
| tool calls | 5.7 | 8.4 | 4.6 |
| by tool | Write 3.53, Bash 2.13 | Write 5.09, Bash 2.94, Edit 0.29, board 0.09 | Write 2.80, Bash 1.77 |
| wrote every file in one Bash heredoc call (no Write) | 13 / 30 | 0 / 35 | 20 / 30 |
| used a Bash heredoc at all | 26 / 30 | 1 / 35 | 30 / 30 |
| failed tool calls | 0.67 (13 workers) | 0.17 (5 workers) | 0.43 (10 workers) |
| what failed | 13 heredoc parse errors, 5 `ls` of a folder not yet made, 1 owns-guard block on a /tmp test file, 1 own test assertion | 4 `ls` of a folder not yet made, 1 owns-guard block on a /tmp test file, 1 `board` error | 10 heredoc parse errors, 3 `ls` of a folder not yet made |
| code files written (on disk at the end) | 6.0 | 5.1 | 6.0 |
| files written twice (Write then Edit) | 0 | 10 (8 workers) | 0 |
| product code chars written / final chars (all workers) | 322k / 216k = **1.49x** | 294k / 293k = **1.00x** | 249k / 174k = **1.43x** |
| of which heredocs that failed and were rewritten with Write | 107k chars | 0 | 75k chars |
| output tokens per 1k chars of final code | 842 | 848 | 815 |
| report length (chars, as delivered) | 1,638 | 1,117 | 1,511 |
| ran `node --check` | 26 / 30 | 35 / 35 | 25 / 30 |
| ran a behaviour test (node script, jsdom or browser) | 9 / 30 | 12 / 35 | 7 / 30 |
| ran no executable check | 0 | 0 | 2 |
| kanban-only worker: output / API calls / final chars | 7,945 / 4.8 / 7.9k | 8,835 / 5.2 / 10.8k | 4,564 / 2.8 / 6.3k |

**Why the heredocs failed.** A worker Bash call carrying heredocs succeeded whenever the command was ≤7,096 chars (41 of 41 calls) and failed whenever it was ≥7,347 chars (23 of 23 calls). The error was `unexpected EOF while looking for matching '`, nothing was written, and the worker then wrote every file again with Write.
This is a property of the Windows Bash path, not of the model. Sonnet hits it because it likes one big `mkdir && cat > a <<'EOF' … EOF` call. Haiku writes file by file with Write and never hits it.

**Haiku's extra tokens come from two places:**
- **A larger fixed context.** The same tools and system setup count as 13.2k tokens on the first call, against 7.6k for Sonnet.
- **More calls:** 4.9 against 3.6.

Its output per char of code is the same as the baseline's, even though a quarter of that output is thinking at "low" effort.

## 4. Product

Mean characters of index.html + styles.css + app.js (with app.js alone in brackets):

| app | baseline | Haiku | low effort |
|---|---|---|---|
| kanban (n=10) | 8,022 (js 5,642) | 10,756 (js 7,252) | 6,177 (js 4,302) |
| list (n=10) | 4,698 (js 3,561) | 6,355 (js 4,486) | 4,236 (js 3,322) |
| expenses (n=5) | 4,708 (js 2,680) | 7,374 (js 3,495) | 3,386 (js 1,946) |
| tip (n=10) | 1,977 (js 874) | 2,764 (js 1,059) | 1,562 (js 677) |
| pomodoro (n=10) | 1,707 (js 996) | 2,198 (js 997) | 1,428 (js 855) |
| todo (n=5) | 2,100 (js 1,254) | 2,836 (js 1,460) | 1,735 (js 1,121) |
| palette (n=5) | 2,317 (js 1,463) | 2,653 (js 1,464) | 1,695 (js 1,053) |
| dice (n=5) | 1,231 (js 492) | 1,536 (js 575) | 1,090 (js 444) |
| all 60 apps, total chars | 215,820 | 292,720 (**+36%**) | 173,557 (**-20%**) |
| lines per app | 98 | 219 | 75 |
| `<meta name=viewport>` | 45 / 60 | 60 / 60 | 41 / 60 |

**Against the request** (keyword reads of every app, beyond what the checks cover):
- No app is missing a file or has extra files.
- All 10 kanban apps in every arm have drag-and-drop and a "No cards" text.
- All 5 dice apps have the title "Dice Roller", `#0b1d3a` and `#ff8a00`.
- All 5 expenses apps have "Undo delete", and no expenses app asks before deleting.
- No app builds `innerHTML` from data.
- The only deviation is in Haiku: 1 kanban (multi-8 r4) asks `confirm()` before a delete and uses `alert()`. The spec allows this, but it trips the check (section 1).

Haiku apps are bigger and spread over more lines. Low-effort apps are smaller and denser. Neither difference shows up as a missing feature.

## 5. Malformed traffic

| | baseline | Haiku | low effort |
|---|---|---|---|
| worker reports | 30 | 35 | 30 |
| reports missing a heading (Done / Verified / Files / Open / For siblings) | 0 | 0 | 0 |
| console bounces ("no Verified section", "gate failed") | 0 | 0 | 0 |
| result messages carrying two reports | 0 | 1 (w-list-3 + w-kanban-3, multi-8 r3) | 0 |
| failed or refused console tool calls | 1: the orchestrator called a bare `team` ("No such tool available") | 1: a worker's `board` update ("no item multi-4-team-sonnet-1") | 3 refused `finish` (early) + 1 "[console] w2 is still working" |
| unasked worker console calls | 0 | 3 `board` calls by 2 workers (score `behaved` failed in multi-4 r1) | 0 |
| owns-guard false block of a scratch test file in /tmp | 1 | 1 | 0 |

Heading forms vary ("Done;", "**Done**", "Verified (each command, then its result)"), but every report has all five headings.

## 6. Team shape

| | baseline | Haiku | low effort |
|---|---|---|---|
| workers per run, multi-4 | 2.6 (3,2,3,3,2) | 3.0 (all 3) | 3.0 (all 3) |
| workers per run, multi-8 | 3.4 (4,3,4,3,3) | 4.0 (all 4) | 3.0 (all 3) |
| apps per worker, multi-4 / multi-8 | 1.54 / 2.35 | 1.33 / 2.00 | 1.33 / 2.67 |
| kanban given its own worker | 9 / 10 | 10 / 10 | 9 / 10 |
| expenses given its own worker (multi-8) | 0 / 5 | 3 / 5 | 0 / 5 |
| typical multi-8 split | kanban; list(+pomodoro/tip); 3-4 small apps | kanban; list; expenses; one worker with 4-5 small apps | kanban; list+pomodoro+tip; expenses+palette+todo+dice |

**The split did change with the model.**
- With Haiku workers, the orchestrator always used the maximum shape of 3 / 4 workers and isolated the three spec-heavy apps (kanban, list, expenses).
- It then gave one Haiku worker 5 small apps in 3 of 5 runs.
- Low-effort Sonnet got exactly 3 workers in all 10 runs.
- Spawn briefs were the same length: 978, 1,016 and 978 chars.

## What a builder should know

1. **Quality was the same in all three arms.** Each passed every non-artefact step (718/718, 718/718, 703/703), with 0 real defects and 0 rework in 30 runs.
2. **Haiku workers are low effort by design** (`manager.ts:945`). Even so, 25.7% of their output is thinking, against under 2% for Sonnet. They make 4.9 API calls against 3.6, and their first-call context is 13.2k tokens against 7.6k.
   - That is why they use 1.9x the worker tokens (90k against 47k) while costing $0.0054 against $0.085 per worker.
3. **Haiku writes 36% more code per app** (219 lines against 98 per app). The Sonnet orchestrator then spends +22% reviewing it ($0.0975 against $0.0799 per run, with 23 Reads against 6), which eats part of the worker saving.
4. **Low effort cuts Sonnet worker output by 22%** (4,716 against 6,060) and API calls by 19% (2.9 against 3.6).
   - Apps come out 20% smaller, with fewer viewport metas (41/60 against 45/60).
   - 2 of 30 workers ran no executable check at all.
5. **Sonnet loses about 1/3 of its written code to one environment bug.** Every Bash heredoc command over about 7.3k chars fails to parse (23/23), and every one under 7.1k succeeds (41/41). This hit 13/30 baseline workers and 10/30 low-effort workers, with 107k and 75k chars rewritten. Haiku avoids it by using Write (0/35).
6. **Haiku shows small protocol drift but no format failures.**
   - 3 unasked `board` calls, which failed `behaved` once.
   - 1 `confirm()` on kanban delete, which trips the check harness.
   - 0 missing report headings and 0 bounces. Reports are 32% shorter (1,117 against 1,638 chars).
