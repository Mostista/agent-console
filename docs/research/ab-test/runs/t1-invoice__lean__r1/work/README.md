# invoice

`computeInvoice(items, { discountPct, taxPct })` (src/invoice.js) returns `{ subtotal, discount, tax, total }` in dollars.

Rules:
- Items are `{ price, qty }`; `price` is in dollars, `qty` defaults to 1 when omitted. Items with qty 0 contribute nothing.
- All arithmetic is done in integer cents; the price is converted to cents with proper rounding (19.99 is exactly 1999 cents).
- `discountPct` (default 0) is clamped to the range 0..100 and is applied to the subtotal.
- `taxPct` (default 0) is applied to the DISCOUNTED subtotal (subtotal - discount), not to the original subtotal.
- Discount and tax are each rounded half-up to a whole cent.
- total = subtotal - discount + tax.
