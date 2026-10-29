#!/usr/bin/env node
// PostToolUse hook for the Bash tool: condense noisy command output before Claude sees it.
// Nothing is lost: the full output is saved to a log file and its path is shown to Claude.
//
// What it does (only when stdout+stderr is longer than FILTER_MIN_CHARS, default 1500):
//   1. Test-runner output (node:test, TAP, jest/vitest, mocha, pytest, go test): drops PASSING test lines.
//   2. Every output: drops Node-internal stack frames, collapses RUNS of consecutive repeated lines (lines that differ
//      only in numbers count as repeats) into one line with a "[xN]" count.
//   3. If still longer than FILTER_MAX_CHARS (default 8000), keeps the head and the tail
//      (the tail gets most of the budget because summaries/failures come last).
//   4. Appends a footer with the before/after line counts and the full-log path.
// Settings (pass with --settings):
//   {"hooks":{"PostToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"node <path>/filter-hook.mjs"}]}]}}
// Uses the documented PostToolUse field hookSpecificOutput.updatedToolOutput (Bash shape: stdout, stderr, interrupted, isImage).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIN = Number(process.env.FILTER_MIN_CHARS || 1500);
const MAX = Number(process.env.FILTER_MAX_CHARS || 8000);
const LOG_ROOT = process.env.FILTER_LOG_DIR || path.join(os.tmpdir(), 'claude-tool-logs');

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => (raw += d));
process.stdin.on('end', () => {
  try { main(JSON.parse(raw)); } catch { process.exit(0); } // never break the tool call
});

const PASS_LINE = [
  /^\s*✔ /,                         // node:test spec reporter
  /^\s*ok \d+ /,                    // TAP
  /^\s*✓ /,                         // jest / vitest / mocha
  /^\s*√ /,                         // mocha on Windows consoles
  /^\s*PASS\s/,                     // jest file-level PASS
  /PASSED\s*(\[\s*\d+%\])?\s*$/,    // pytest -v
  /^\s*--- PASS: /, /^=== RUN /,    // go test -v
  /^\s*# Subtest: /,                // TAP subtest headers
];
const TEST_MARKERS = [/^ℹ (tests|pass|fail) \d+/m, /^# (tests|pass|fail) \d+/m, /^(not )?ok \d+ /m, /Tests?:\s+\d+/, /\d+ (passed|failed)/, /^(PASS|FAIL|ok|---) /m];
const KEEP_ALWAYS = /^\s*(✖|×|✗|not ok |FAIL|FAILED|--- FAIL|test at |Error|\w*Error\b)/;
const MAX_FRAMES =Number(process.env.FILTER_MAX_FRAMES || 3);
const ASSERT_BOILERPLATE = /^\s*(generatedMessage: (true|false),|code: 'ERR_ASSERTION',|operator: '\w+',|diff: '\w+')\s*$/;
const NOISE_LINE = [/^\s*at .*\(node:[a-z_]/, /^\s*at node:[a-z_]/, /^\s*at async .*\(?node:[a-z_]/];

function condense(text, isTest) {
  const lines = text.split(/\r?\n/);
  const kept = [];
  let droppedPass = 0;
  let frames = 0;
  // node:test prints every failure twice (inline, then in a "failing tests:" section with details):
  // drop the inline copies when the detailed section exists.
  const detailAt = isTest ? lines.findIndex((l) => /^✖ failing tests:/.test(l)) : -1;
  for (const [idx, l] of lines.entries()) {
    if (detailAt > 0 && idx < detailAt && /^\s*✖ /.test(l)) continue;
    if (isTest && PASS_LINE.some((r) => r.test(l))) { droppedPass++; continue; }
    if (NOISE_LINE.some((r) => r.test(l))) continue;
    if (isTest && ASSERT_BOILERPLATE.test(l)) continue;
    // keep at most MAX_FRAMES consecutive stack frames (the top ones point at the failing code)
    if (/^\s+at /.test(l)) { if (++frames > MAX_FRAMES) continue; } else frames = 0;
    kept.push(l);
  }
  // collapse RUNS of consecutive similar lines (digits normalised), e.g. the same warning logged
  // 30 times. Failure lines are never collapsed: each one names a different failing test.
  const out = [];
  const key = (l) => l.replace(/\d+(\.\d+)?/g, '#').trim();
  for (let i = 0; i < kept.length; ) {
    const l = kept[i];
    const k = key(l);
    if (!k) { if (out.length && out[out.length - 1] !== '') out.push(''); i++; continue; }
    let j = i + 1;
    if (!KEEP_ALWAYS.test(l)) while (j < kept.length && key(kept[j]) === k) j++;
    out.push(j - i > 2 ? `${l}   [+${j - i - 1} similar lines]` : l);
    if (j - i === 2) out.push(kept[i + 1]);
    i = j;
  }
  let s = out.join('\n').trim();
  if (s.length > MAX) {
    const head = s.slice(0, Math.floor(MAX * 0.3));
    const tail = s.slice(s.length - Math.floor(MAX * 0.7));
    s = `${head}\n... [${s.length - head.length - tail.length} chars omitted; see full log] ...\n${tail}`;
  }
  return { s, droppedPass, lines: lines.length };
}

function main(input) {
  if (input.tool_name !== 'Bash') return;
  const r = input.tool_response || {};
  const stdout = typeof r.stdout === 'string' ? r.stdout : '';
  const stderr = typeof r.stderr === 'string' ? r.stderr : '';
  if (stdout.length + stderr.length < MIN) return;
  const all = stdout + '\n' + stderr;
  const isTest = TEST_MARKERS.some((re) => re.test(all));
  const a = condense(stdout, isTest);
  const b = condense(stderr, isTest);
  const before = a.lines + b.lines;
  const after = (a.s ? a.s.split('\n').length : 0) + (b.s ? b.s.split('\n').length : 0);
  if (before - after < 5 && a.s.length + b.s.length > 0.8 * all.length) return; // not worth it
  const dir = path.join(LOG_ROOT, String(input.session_id || 'nosession'));
  fs.mkdirSync(dir, { recursive: true });
  const n = fs.readdirSync(dir).length + 1;
  const file = path.join(dir, `bash-${String(n).padStart(3, '0')}.log`);
  fs.writeFileSync(file, `$ ${input.tool_input?.command ?? ''}\n--- stdout ---\n${stdout}\n--- stderr ---\n${stderr}\n`);
  const footer = `\n[output condensed by hook: ${before} -> ${after} lines` +
    (a.droppedPass + b.droppedPass ? `, ${a.droppedPass + b.droppedPass} passing-test lines removed` : '') +
    `, repeated lines collapsed. Full output: ${file.replace(/\\/g, '/')}]`;
  const updated = { stdout: a.s + footer, stderr: b.s, interrupted: !!r.interrupted, isImage: !!r.isImage };
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: updated } }));
}
