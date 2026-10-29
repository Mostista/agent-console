'use strict';
// Normalise a raw event feed.
function normalize(events) {
  const byId = new Map();
  for (const e of events) byId.set(e.id, e);
  return [...byId.values()].sort((a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0));
}

module.exports = { normalize };
