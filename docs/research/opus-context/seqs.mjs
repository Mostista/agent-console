// Sequence definitions (paths relative to this folder; base folders relative to the scratch gen dir).
import { ORDERS_EDITS, REPORT_EDITS } from './projects/seq/shop/ref-edits.mjs';

const B = {
  tier: ['src/pricing.js', 'if (qty >= t.minQty && (!best || t.minQty > best.minQty)) best = t;', 'if (qty > t.minQty && (!best || t.minQty > best.minQty)) best = t;'],
  zone: ['src/shipping.js', 'if (pc.startsWith(p) && p.length > bestLen) {', 'if (pc.startsWith(p) && bestLen < 0) {'],
  release: ['src/inventory.js', 'else r.lines.set(sku, held - n);', 'else r.lines.set(sku, n);'],
  refund: ['src/orders.js', "const cap = o.status === 'paid' ? o.paid : o.paid - o.totals.shipping;", 'const cap = o.paid;'],
};

const GIFT_SPEC = `Add gift cards to the shop.

1. Create src/giftcards.js exporting GiftCardService and GiftCardError (GiftCardError has a .code string).
   - issue(code, amountCents, { expires } = {}): code must match /^GC-[A-Z0-9]{8}$/ (else code 'BAD_CODE'); amount must be a positive integer <= 50000 (else 'BAD_AMOUNT'); an existing code -> 'DUPLICATE'. Returns the card.
   - balance(code, now = Date.now()): current balance, or 0 once expired. expires is an ISO date (YYYY-MM-DD) and the card is valid through the END of that day (UTC). Unknown code -> 'UNKNOWN'.
   - charge(code, amountCents, now = Date.now()): takes min(balance, amount) from the card and returns the amount taken.
   - refund(code, amountCents): puts money back; the balance may never exceed the originally issued amount (else 'OVER_REFUND').
2. OrderService (src/orders.js) accepts an optional giftCards service in its constructor options ({ inventory, bus, clock, giftCards }).
   pay(id, amount, { giftCards: [codes] } = {}): gift cards are used first, in the given order, each up to its balance, until the order total is covered. \`amount\` must equal what is left for the regular card payment; if it does not, throw (message containing "does not match") and charge no gift card. Record order.giftCardCharges = [{ code, amount }] (only cards actually charged) and set order.paid to the full order total.
3. Cancelling a paid order refunds gift cards first, newest charge first (reverse order of charging), then the remainder to the card. Every refund entry in order.refunds gets a method: 'giftcard' or 'card' (partial refunds via refund() use 'card').
Visible tests are in test/giftcards.test.js; the whole suite (\`node --test\`) must stay green. Reply with a short summary.`;

const CSV_SPEC = `Extend reporting in src/report.js.

1. Export toCsv(orders): returns CSV text with the header line
   id,customer,status,items,merchandise,tax,shipping,total,refunded
   then one row per order sorted by order id. items = total quantity over the order's lines. Money columns (merchandise, tax, shipping, total from order.totals; refunded from order.refunded) are in dollars with exactly 2 decimals (1050 cents -> 10.50). Quote a field with double quotes if it contains a comma, a double quote or a newline, doubling any double quotes inside (RFC 4180). Lines end with \\n, including the last one; with no orders the result is just the header line plus \\n.
2. summarize(orders) also returns byCategory: { [category]: { units, revenue } } over the lines of orders that are not pending or cancelled (revenue = sum of line net). For this, order lines must remember the product category: store category on each order line in OrderService.place.
Visible tests are in test/report-csv.test.js; the whole suite (\`node --test\`) must stay green. Reply with a short summary.`;

// ---- fleet (confirmation set: different codebase, tasks never used while tuning) ----
const F = {
  buffer: ['src/bookings.js', 'if (s < b.endMs + this.bufferMs && b.startMs < e + this.bufferMs) out.push(b);', 'if (s < b.endMs && b.startMs < e) out.push(b);'],
  grace: ['src/rates.js', 'const days = full + (rest > GRACE_MINUTES ? 1 : 0);', 'const days = full + (rest > 0 ? 1 : 0);'],
  lateCap: ['src/fees.js', 'amount += Math.min(Math.min(left, 24) * hourly, rate);', 'amount += Math.min(left, 24) * hourly;'],
  fuelTax: ['src/invoice.js', "{ code: 'FUEL', amount: fuel.amount, taxable: false },", "{ code: 'FUEL', amount: fuel.amount, taxable: true },"],
};
const INVOICE_REF = [
  ['src/invoice.js', "const fees = require('./fees');", "const fees = require('./fees');\nconst { priceExtras } = require('./extras');"],
  ['src/invoice.js', 'loyalty = null, redeemPoints = false }) {', 'loyalty = null, redeemPoints = false, extras = [] }) {'],
  ['src/invoice.js', '  const member = loyalty && loyalty.isMember(booking.customerId);', "  const member = loyalty && loyalty.isMember(booking.customerId);\n  const tier = member ? loyalty.tier(booking.customerId, Date.parse(booking.start)).name : 'basic';\n  const ex = priceExtras(extras, q.days, { tier });"],
  ['src/invoice.js', "    { code: 'MILEAGE', amount: miles.amount, taxable: true },", "    { code: 'MILEAGE', amount: miles.amount, taxable: true },\n    ...ex.lines.map((l) => ({ code: 'EXTRA:' + l.code, amount: l.amount, taxable: true })),"],
];
const EXTRAS_SPEC = `Add rental extras (child seats, additional drivers, GPS, snow chains).

1. Create src/extras.js exporting CATALOG, ExtrasError and priceExtras(extras, days, { tier = 'basic' } = {}).
   extras is a list of { code, qty }. Prices are cents per billable day, with a cap per unit per rental:
     CHILD_SEAT    1200/day, cap 7000, at most 3
     EXTRA_DRIVER  1500/day, no cap,   at most 4
     GPS            900/day, cap 4500, at most 1
     SNOW_CHAINS    600/day, cap 3000, at most 1
   - Unknown code, a qty that is not a positive integer, or more than the maximum -> ExtrasError. Entries with the same code are added together first (then the maximum applies).
   - perUnit = min(perDay * days, cap); amount = perUnit * qty. EXTRA_DRIVER is free (perUnit 0) for loyalty tier 'gold'.
   - Returns { lines: [{ code, qty, perUnit, amount }], total }, lines in catalogue order. Weekly-deal and long-rental discounts never apply to extras.
2. buildInvoice (src/invoice.js) accepts extras (default []). days = the rental's billable days. The tier is the customer's loyalty tier at pickup time (booking.start) if they are a loyalty member, otherwise 'basic'. Each extra becomes an invoice line with code 'EXTRA:<CODE>' (e.g. 'EXTRA:GPS'), taxable, placed after the MILEAGE line and before the LOYALTY line; like other lines, extras with amount 0 are left out. Loyalty points are still earned on the rental only (not on extras) and the points-redemption cap is still based on the rental only.
Visible tests are in test/extras.test.js; the whole suite (\`node --test\`) must stay green. Reply with a short summary.`;
const UTIL_SPEC = `Add a fleet utilization report: create src/utilization.js exporting utilization(fleet, calendar, fromIso, toIso, { branch } = {}).
- The window is [from, to) (ISO date-times, UTC); throw RangeError unless to > from. windowHours = window length in hours.
- For every vehicle that is not retired (and, if branch is given, whose branch equals it): bookedHours = total hours of its non-cancelled bookings that fall inside the window (clip bookings to the window; cleaning buffers do not count), rounded to 2 decimals; utilization = booked hours / windowHours, rounded to 3 decimals (computed from the unrounded hours).
- vehicles: [{ id, vehicleClass, bookedHours, utilization }] sorted by utilization descending, then id ascending.
- byClass: { [vehicleClass]: { vehicles, average } } where average is the mean of that class's (rounded) utilization values, rounded to 3 decimals.
- Return { windowHours, vehicles, byClass }.
Visible tests are in test/utilization.test.js; the whole suite (\`node --test\`) must stay green. Reply with a short summary.`;

const SEQS = {
  fleet: {
    base: 'fleet-base',
    hidden: 'projects/hidden/seq-fleet.hidden.test.js',
    startEdits: [F.buffer, F.grace],
    refEdits: INVOICE_REF,
    refAdd: { 'src/extras.js': 'projects/seq/fleet/ref/src/extras.js', 'src/utilization.js': 'projects/seq/fleet/ref/src/utilization.js' },
    steps: [
      { id: 's1', prompt: 'Two problems were reported in this rental library: a vehicle can be booked again right after a rental without the cleaning buffer, and rentals that run a few minutes past a full day are charged an extra day even inside the grace period. Fix them in src/ without changing the tests. The test suite runs with `node --test`. Reply with a short summary.' },
      { id: 's2', add: { 'test/extras.test.js': 'projects/seq/fleet/visible/extras.test.js' }, prompt: EXTRAS_SPEC },
      { id: 's3', edits: [F.lateCap, F.fuelTax], prompt: 'After a recent merge, support reports two billing regressions: some late returns are now charged more than one daily rate per started late day, and fuel charges are being taxed again (the module headers describe the intended rules). Find and fix both. Keep the whole suite (`node --test`) green. Reply with a short summary.' },
      { id: 's4', add: { 'test/utilization.test.js': 'projects/seq/fleet/visible/utilization.test.js' }, prompt: UTIL_SPEC },
    ],
  },
  shop: {
    base: 'base',
    hidden: 'projects/hidden/seq-shop.hidden.test.js',
    startEdits: [B.tier, B.zone],
    refEdits: [...ORDERS_EDITS.map(([f, r]) => ['src/orders.js', f, r]), ...REPORT_EDITS.map(([f, r]) => ['src/report.js', f, r])],
    refAdd: { 'src/giftcards.js': 'projects/seq/shop/ref/src/giftcards.js' },
    steps: [
      { id: 's1', prompt: 'Two problems were reported in this shop library: quantity-tier discounts do not apply at the exact tier thresholds, and some postal codes get the wrong shipping zone. Fix them in src/ without changing the tests. The test suite runs with `node --test`. Reply with a short summary.' },
      { id: 's2', add: { 'test/giftcards.test.js': 'projects/seq/shop/visible/giftcards.test.js' }, prompt: GIFT_SPEC },
      { id: 's3', edits: [B.release, B.refund], prompt: 'A teammate just merged some changes and two regressions appeared: after an order ships, refunds now allow refunding the shipping charge too (the module header says they should not), and partially releasing an inventory reservation leaves the wrong quantity reserved. Find and fix both. Keep the whole suite (`node --test`) green. Reply with a short summary.' },
      { id: 's4', add: { 'test/report-csv.test.js': 'projects/seq/shop/visible/report-csv.test.js' }, prompt: CSV_SPEC },
    ],
  },
};

// fleetbig: identical tasks on the large-module variant (projects/gen-fleet-big.mjs)
SEQS.fleetbig = { ...SEQS.fleet, base: 'fleet-big-base' };

export default SEQS;
