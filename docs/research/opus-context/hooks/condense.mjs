// Shared output condenser used by the Bash output filter.
// Lossless in practice: callers always keep the full output in a log file and print its path.
//   1. Test-runner output (node:test, TAP, jest/vitest, mocha, pytest, go test): drops PASSING test lines,
//      and node:test's inline duplicate failure lines when the detailed "failing tests:" section exists.
//   2. Drops runtime-internal stack frames (node:internal...) and keeps at most 3 consecutive frames.
//   3. Collapses RUNS of consecutive similar lines (digits ignored), e.g. a warning logged 30 times,
//      into one line plus "[+N similar lines]". Failure/error lines are never collapsed.
//   4. Test output only: if still longer than maxChars, keeps 30% head + 70% tail (summaries/failures come last).
//      Non-test output (cat, grep, logs) is never truncated here; only repeated-line runs are collapsed.
export const PASS_LINE = [
  /^\s*✔ /, /^\s*ok \d+ /, /^\s*✓ /, /^\s*√ /, /^\s*PASS\s/, /PASSED\s*(\[\s*\d+%\])?\s*$/, /^\s*--- PASS: /, /^=== RUN /, /^\s*# Subtest: /,
];
const TEST_MARKERS = [/^ℹ (tests|pass|fail) \d+/m, /^# (tests|pass|fail) \d+/m, /^(not )?ok \d+ /m, /Tests?:\s+\d+/, /\d+ (passed|failed)/, /^(PASS|FAIL) \S/m];
const KEEP_ALWAYS = /^\s*(✖|×|✗|not ok |FAIL|FAILED|--- FAIL|test at |Error|\w*Error\b)/;
const ASSERT_BOILERPLATE = /^\s*(generatedMessage: (true|false),|code: 'ERR_ASSERTION',|operator: '\w+',|diff: '\w+')\s*$/;
const NOISE_LINE = [/^\s*at .*\(node:[a-z_]/, /^\s*at node:[a-z_]/, /^\s*at async .*\(?node:[a-z_]/];

export function condense(text, { maxChars = 8000, maxFrames = 3 } = {}) {
  const isTest = TEST_MARKERS.some((re) => re.test(text));
  const lines = text.split(/\r?\n/);
  const kept = [];
  let droppedPass = 0;
  let frames = 0;
  const detailAt = isTest ? lines.findIndex((l) => /^✖ failing tests:/.test(l)) : -1;
  for (const [idx, l] of lines.entries()) {
    if (detailAt > 0 && idx < detailAt && /^\s*✖ /.test(l)) continue;
    if (isTest && PASS_LINE.some((r) => r.test(l))) { droppedPass++; continue; }
    if (NOISE_LINE.some((r) => r.test(l))) continue;
    if (isTest && ASSERT_BOILERPLATE.test(l)) continue;
    if (/^\s+at /.test(l)) { if (++frames > maxFrames) continue; } else frames = 0;
    kept.push(l);
  }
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
  let truncated = false;
  if (isTest && s.length > maxChars) { // never truncate non-test output (e.g. cat of source files)
    const head = s.slice(0, Math.floor(maxChars * 0.3));
    const tail = s.slice(s.length - Math.floor(maxChars * 0.7));
    s = `${head}\n... [${s.length - head.length - tail.length} chars omitted; see full log] ...\n${tail}`;
    truncated = true;
  }
  return { text: s, isTest, droppedPass, linesBefore: lines.length, linesAfter: s ? s.split('\n').length : 0, truncated };
}
