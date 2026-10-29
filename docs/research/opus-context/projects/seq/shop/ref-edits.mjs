// Reference-solution edits for the shop sequence (applied to base to build the grading reference).
export const ORDERS_EDITS = [
  ['constructor({ inventory, bus = null, clock = () => Date.now() }) {\n    this.inventory = inventory;',
    'constructor({ inventory, bus = null, clock = () => Date.now(), giftCards = null }) {\n    this.inventory = inventory;\n    this.giftCards = giftCards;'],
  ['lines: totals.lines.map((l) => ({ sku: l.sku, variant: l.variant, qty: l.qty, net: l.net })),',
    'lines: totals.lines.map((l) => ({ sku: l.sku, variant: l.variant, category: l.category, qty: l.qty, net: l.net })),'],
  [`  pay(id, amount) {
    const o = this._get(id);
    if (amount !== o.totals.total) throw new OrderError(\`payment \${amount} does not match total \${o.totals.total}\`, 'BAD_AMOUNT');
    this._transition(o, 'paid');
    o.paid = amount;`,
  `  pay(id, amount, { giftCards = [] } = {}) {
    const o = this._get(id);
    if (!TRANSITIONS[o.status].includes('paid')) throw new OrderError(\`cannot go from \${o.status} to paid\`, 'BAD_TRANSITION');
    let remaining = o.totals.total;
    const plan = [];
    const now = this.clock();
    for (const code of giftCards) {
      if (!this.giftCards) throw new OrderError('gift cards not supported', 'NO_GIFTCARDS');
      const n = Math.min(this.giftCards.balance(code, now), remaining);
      if (n > 0) { plan.push({ code, amount: n }); remaining -= n; }
    }
    if (amount !== remaining) throw new OrderError(\`payment \${amount} does not match total due \${remaining}\`, 'BAD_AMOUNT');
    for (const p of plan) this.giftCards.charge(p.code, p.amount, now);
    o.giftCardCharges = plan;
    this._transition(o, 'paid');
    o.paid = o.totals.total;`],
  [`      const amount = o.paid - o.refunded;
      if (amount > 0) this._recordRefund(o, amount, 'cancellation');`,
  `      let amount = o.paid - o.refunded;
      for (const c of [...(o.giftCardCharges || [])].reverse()) {
        if (amount <= 0) break;
        const n = Math.min(c.amount, amount);
        this.giftCards.refund(c.code, n);
        this._recordRefund(o, n, 'cancellation', 'giftcard');
        amount -= n;
      }
      if (amount > 0) this._recordRefund(o, amount, 'cancellation', 'card');`],
  [`  _recordRefund(o, amount, reason) {
    o.refunded += amount;
    o.refunds.push({ amount, reason, at: this.clock() });`,
  `  _recordRefund(o, amount, reason, method = 'card') {
    o.refunded += amount;
    o.refunds.push({ amount, reason, method, at: this.clock() });`],
];

export const REPORT_EDITS = [
  [`  const bySku = new Map();`, `  const bySku = new Map();\n  const byCategory = {};`],
  [`      bySku.set(l.sku, s);`, `      bySku.set(l.sku, s);\n      const c = (byCategory[l.category] = byCategory[l.category] || { units: 0, revenue: 0 });\n      c.units += l.qty;\n      c.revenue += l.net;`],
  [`    top,\n`, `    top,\n    byCategory,\n`],
  [`module.exports = { summarize, netRevenue };`, `const dollars = (c) => (c / 100).toFixed(2);
function csvField(v) {
  const s = String(v);
  return /[",\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(orders) {
  const head = 'id,customer,status,items,merchandise,tax,shipping,total,refunded';
  const rows = [...orders].sort((a, b) => a.id.localeCompare(b.id)).map((o) => [
    o.id, o.customerId, o.status, o.lines.reduce((a, l) => a + l.qty, 0),
    dollars(o.totals.merchandise), dollars(o.totals.tax), dollars(o.totals.shipping), dollars(o.totals.total), dollars(o.refunded),
  ].map(csvField).join(','));
  return [head, ...rows].join('\\n') + '\\n';
}

module.exports = { summarize, netRevenue, toCsv };`],
];
