# inventory

Stock levels, time-limited reservations, multi-warehouse allocation, tiered pricing and a low-stock report.
This README is the specification.

## Stock

`new Stock()`; `set(warehouse, sku, qty)`, `add(warehouse, sku, delta)`, `get(warehouse, sku)` (0 if unknown).
This is the physical on-hand quantity.

## Reservations

`new Reservations({ stock, now = () => Date.now(), ttlMs = 900000 })`.

- A reservation holds `qty` units of a sku in one warehouse until it expires, is released or is committed.
- A reservation made at time `t` expires at `t + ttlMs`. It is **active** while it is not released/committed and
  `now() < expiresAt`; at exactly `expiresAt` it is already expired.
- `reserved(warehouse, sku)`: total quantity of **active** reservations.
- `available(warehouse, sku)`: on-hand minus `reserved(...)`.
- `reserve(warehouse, sku, qty)`: `qty` must be a positive integer (`RangeError`). If `qty` is more than
  `available(...)` it throws `InsufficientStock` (with `sku`, `requested`, `available`). Otherwise it returns a new
  reservation id.
- `release(id)`: cancels an **active** reservation and returns `true`. For an unknown id, or a reservation that is
  no longer active (released, committed or expired) it returns `false` and changes nothing.
- `commit(id)`: turns an **active** reservation into a sale: on-hand stock goes down by `qty` and the reservation
  stops being active; returns `true`. For an unknown or no-longer-active reservation it returns `false` and
  changes nothing.

## Allocation

`allocate(reservations, warehouses, sku, qty, { allowPartial = false })`, warehouses are `{ id, priority }`.

- Warehouses are used in order of `priority` ascending (1 before 2); equal priorities are ordered by `id`
  (string order).
- Take as much as is available from each warehouse in that order until `qty` is covered (an order may be split).
- If the warehouses together cannot cover `qty` and `allowPartial` is false, throw `InsufficientStock` and
  **reserve nothing** (the call has no effect). With `allowPartial: true`, reserve what is available.
- Returns `[{ warehouse, qty, reservation }]` in the order used.

## Pricing

`lineTotal(unitCents, qty, tiers)`, tiers are `{ minQty, percentOff }`.

- The tier that applies is the one with the highest `minQty` that is `<= qty` (a tier with `minQty: 10` applies
  to 10 units). No tier: no discount.
- `discount = gross * percentOff / 100`, rounded to whole cents **half up** (0.5 rounds up); the line total is
  `gross - discount`.

## Low-stock report

`lowStock(reservations, items)`, items are `{ warehouse, sku, reorderPoint }`.

- An item is low when its **available** quantity (on-hand minus active reservations) is **at or below** its
  `reorderPoint`.
- Returns `[{ warehouse, sku, available }]` sorted by `available` ascending, then by `sku`.
