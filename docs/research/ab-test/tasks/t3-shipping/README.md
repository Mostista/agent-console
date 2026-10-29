# shipping

`quote(carrier, weightKg, zone)` in `src/shipping.js` returns a price in dollars rounded to cents.

Task:
1. Refactor `src/shipping.js`: the per-carrier copy-paste and the `switch` must go. Use a single data-driven table of carriers (base, per-kg rate, zone multipliers, max weight, optional minimum charge, ...) and one shared calculation path. Existing behaviour must not change.
2. Add a new carrier `dhl` and a new export `listCarriers()` (sorted array of carrier names).

DHL rules:
- base 7.00 + 1.50 per kg, multiplied by the zone multiplier (zone 1 = 1, zone 2 = 1.25, zone 3 = 1.6, zone 4 = 2.0).
- max weight 40 kg.
- if weightKg > 20, add a flat 10.00 surcharge AFTER applying the zone multiplier.
- round to cents at the end.
- Zone 4 exists only for dhl; other carriers still throw `RangeError` for zone 4.

Error behaviour (unchanged for the existing carriers): non-positive or NaN weight -> `RangeError`; over max weight -> `RangeError`; unsupported zone -> `RangeError`; unknown carrier -> `Error('Unknown carrier: <name>')`.
