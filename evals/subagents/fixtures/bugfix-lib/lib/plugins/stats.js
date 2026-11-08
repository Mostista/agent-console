'use strict';

// Adds mean(...) and median(...).
module.exports = {
  name: 'stats',
  install(registry) {
    registry.addFunction('mean', (a) => (a.length === 0 ? NaN : a.reduce((s, x) => s + x, 0) / a.length));
    registry.addFunction('median', (a) => {
      if (a.length === 0) return NaN;
      const sorted = [...a].sort((x, y) => x - y);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    });
  },
};
