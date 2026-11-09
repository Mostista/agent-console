exports.clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
exports.sum = (xs) => xs.reduce((a, b) => a + b, 0);
