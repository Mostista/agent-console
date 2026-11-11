# multi-N failing steps: artefact or real (2026-11-11)

Runs: `evals/.runs/20261110-170543` (one agent), `20261110-170546` (structure left open), `20261110-170549` (split between workers, `-team`).
Helper scripts: `.tmp/c5/collect.py` (list fails), `recheck.ts` (re-run one part in place and on a copy of the folder alone),
`listexport.py` + `list-expe.ts` (export mechanism, replay of the failing export), `make_patched.py` + `recheck-kanban-patched.ts`
(the kanban check with each candidate fix switchable by `KB_FIX`), `keys.py` (localStorage keys per app).

**Verdict: 29 failing steps, 29 artefacts, 0 real defects.**

## 1. Failing steps, grouped

| App | Step | Runs (steps) | Cause |
|---|---|---|---|
| list | export of the filtered view uses the edited text | 9 runs: 543 multi-4 r1, r2, r3; 543 multi-8 r3; 546 multi-8 r2, r3; 549 multi-4-team r3; 549 multi-8-team r2, r3 (9 steps) | A1 |
| kanban | add a card ... cards survive a reload (15 of 18 steps) | 549 multi-8-team r1 (15 steps) | A2 |
| kanban | edit a card title in place, plus the 3 steps that expect the edited title (due-date sort, clearing the search, survive a reload) | 543 multi-4 r1 (4 steps) | A3 |
| kanban | move a card right again and back left | 546 multi-8 r2 (1 step) | A4 |

Per arm and size (failing steps as recorded, then real after removing artefacts):

| Arm | multi-2 | multi-4 | multi-8 |
|---|---|---|---|
| one agent (170543) | 0 / 0 | 7 / 0 | 1 / 0 |
| structure open (170546) | 0 / 0 | 0 / 0 | 3 / 0 |
| team (170549) | 0 / 0 | 1 / 0 | 17 / 0 |

## 2. Cross-cutting checks

- **(a) Shared localStorage.** Not a cause. `checkApp` (app-check.ts) opens a new `browser.newContext()` per app, so every app gets an empty,
  isolated storage, whatever the other apps or the agents' own testing wrote; the agents' browsers never touch the Playwright profile.
  The kanban check does not clear storage at its start, but the fresh context makes that unnecessary; chain clears per section (`fresh()`).
  No two apps in any of the 27 work folders use the same localStorage key (`keys.py`).
- **(b) Folder copied out and checked alone.** Every failure reproduces identically alone (`recheck.ts`, `.tmp/c5/alone/`).
- **(e) Timing.** Every failure reproduces on every re-run (kanban 3 in place + 3 alone per folder; list: the full check 2 in place + 2 alone on 543 multi-4 r2, and the failing step replayed once on all 9 failing folders). None is a flake.

## 3. Per failure

### A1. list: "export of the filtered view uses the edited text" (9 steps) - ARTEFACT

- What the app does: 9 of 9 failing apps show the CSV in a text area (the spec explicitly allows it: "a download, or the CSV shown in a text area,
  is fine"). The replay (`list-expe.ts`) gives `text\nPhone Bobby` (or `item\n...`, `Item\n...`) in every one: a correct one-column CSV with a header
  and the edited, filtered item. The same apps pass `export`, `quoting` and `filtered export`.
- Why the check fails: `exportCsv` in `evals/subagents/scenarios.ts` falls back to text shown in `textarea, pre, code` only when it
  `t.includes(',') && t.includes('\n')`. A one-column CSV has no comma unless an item holds one: the earlier export steps contain
  `Pay rent, due "Friday"` (quoted, so a comma), the "phone" view does not. The correlation is exact: every list app with only a text-area
  export fails this step, every app with a blob / data link passes (`listexport.py`; the 3 single-app `chain` runs in 20261110-153826 all used blobs,
  which is why this never showed before). 549 multi-4-team r3 also built a blob link but does not click it (it only sets `href`), so it is judged by the text area.
- Fix: `scenarios.ts`, `exportCsv`: drop the comma requirement in the text fallback; accept a `textarea/pre/code` value with at least two lines
  (header + row), preferably one whose value changed with the click (snapshot the values before clicking). Optionally also read an unclicked
  `a[download]` / `blob:` link that appeared after the click.

### A2. kanban, 549 multi-8-team r1 (15 steps) - ARTEFACT

- What the app does: every card title is an always-editable `<input type=text class=title>` (edit in place = type into it, saved on blur/Enter).
  Add, move (← / → buttons), sort, search, delete, "No cards" and localStorage are all implemented correctly (read in `work/kanban/app.js`).
- Why the check fails: kanban.ts reads the page with `innerText` / `textContent` only (`bodyText` from dom.ts in `expectOnly` and the add steps;
  `KB_HELPERS` `columns()`, `columnOf()`, `markCard()`), which never contain an input's value. So the first added card "is not on the page" and every
  later step cascades. kanban.ts already accepts an always-editable title in `editTitle`/`markEditor` and hard-dom.ts's `content()` already reads
  text-box values, so the spec ("edit a card's title in place") and the harness's own conventions both allow this design.
- Proof: with only the `values` fix (page and column text include the values of visible non-search text boxes, in DOM order; `markCard` accepts an
  input holding the title) the check passes 19/19.
- Fix: `evals/subagents/kanban.ts`, `KB_HELPERS` (`columns`, `columnOf`, `markCard`) and `expectOnly` / the add steps: read text the way hard-dom.ts
  `content()` does (text nodes plus values of visible text inputs, skipping search/filter boxes), e.g. reuse `content()` instead of `bodyText`.

### A3. kanban, 543 multi-4 r1 (4 steps: edit + 3 cascades) - ARTEFACT

- What the app does: the title is a `<span contenteditable="plaintext-only">`, saved on Enter/blur. Works.
- Why the check fails: `markEditor` in `KB_HELPERS` matches only `[contenteditable=""], [contenteditable=true]`, so after the double-click it finds
  "no edit box". The title stays "Archive old files", and the three later steps that look for "Archive all old files" fail with it.
- Proof: with only the `editable` fix (`[contenteditable]` filtered by `isContentEditable`) the check passes 19/19.
- Fix: `kanban.ts` `KB_HELPERS.markEditor` (and the same selector in hard-dom.ts `HELPERS.markEditor`): select `[contenteditable]` and keep
  elements with `el.isContentEditable`.

### A4. kanban, 546 multi-8 r2, "move a card right again and back left" (1 step) - ARTEFACT

- What the app does: buttons `← Prev` / `Next →` with descriptive aria-labels `Move "Buy milk" to Doing` / `to Done`. In Done, `← Prev` reads
  `← Prev Move "Buy milk" to Doing` and moves the card back correctly.
- Why the check fails: `clickLabelled` joins innerText + aria-label + title and `moveCard` skips any button matching the opposite pattern;
  `RIGHT` contains `\bmove\b.*\b(doing|done)\b`, so the correct left button ("move ... to Doing") is skipped as a right button. The check then falls
  back to dragging onto the Doing column root and the card stays in Done (the drop listener is on the inner `<ul>`; the drag target is the centre of
  the `<section>`, probably outside it: not verified further).
- Proof: with only the `direction` fix (decide a button's direction from its visible text; use aria-label/title only when the visible text has
  no direction cue) the check passes 19/19.
- Fix: `kanban.ts` `moveCard` (with `RIGHT`/`LEFT`): judge direction on visible text first, or make the "move to <column>" rule relative to the
  card's current column (a label naming the target column is the wanted direction).

### (c)/(d) Spec vs check

All four failing requirements are in the prompt (`MULTI_PARTS[].spec`), in actionable words, and the apps meet them. None is a missing
requirement; all four are the check not recognising a valid control or display (input-valued titles, plaintext-only contenteditable, a
descriptive aria-label, a CSV text area without a comma). None assumes ids.

Regression check: the patched kanban check with all three fixes passes 19/19 on all 27 stored kanban apps (no previously passing app changes);
this does not prove the fixes stay strict on a broken app (no failing kanban app was available for a negative control).

## 4. Real defects

None. Hence no comparison with the single-app runs was needed for a defect; the only relevant comparison is A1 (the single-app `chain` runs
never built a text-area-only export, so the artefact was latent).
