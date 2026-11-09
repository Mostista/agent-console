'use strict';

/** Pads text on the right to `width`. */
function padRight(text, width) {
  const s = String(text);
  return s.length >= width ? s : s + ' '.repeat(width - s.length);
}

/** Pads text on the left to `width`. */
function padLeft(text, width) {
  const s = String(text);
  return s.length >= width ? s : ' '.repeat(width - s.length) + s;
}

/** Renders rows (arrays of cells) as aligned text; the first column is left-aligned, the others right-aligned. */
function renderTable(header, rows) {
  const all = [header, ...rows].map((r) => r.map(String));
  const widths = header.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => (i === 0 ? padRight(c, widths[i]) : padLeft(c, widths[i]))).join('  ')).join('\n');
}

module.exports = { padRight, padLeft, renderTable };
