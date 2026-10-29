'use strict';
// Normalise a raw event feed: drop duplicate ids (first occurrence wins), then order by
// instant (ts may carry any UTC offset), then by seq, then by original position.
function normalize(events) {
  const seen = new Set();
  const unique = [];
  for (const e of events) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    unique.push(e);
  }
  return unique
    .map((e, i) => ({ e, t: Date.parse(e.ts), i }))
    .sort((a, b) => a.t - b.t || (a.e.seq ?? 0) - (b.e.seq ?? 0) || a.i - b.i)
    .map((x) => x.e);
}

module.exports = { normalize };
