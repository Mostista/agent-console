# duration utilities

Implement both functions in `src/duration.js` and export them (CommonJS): `module.exports = { parseDuration, formatDuration }`.

## parseDuration(input) -> integer milliseconds

- `input` must be a string, otherwise throw `TypeError`.
- Surrounding whitespace is ignored. The remaining text must be an optional sign followed by one or more segments.
- A sign is a single leading `+` or `-` (optionally followed by whitespace); it applies to the whole duration.
- A segment is `<number><unit>` with NO whitespace between number and unit. Segments may be separated by optional whitespace (or none): `"1h30m"` and `"1h 30m"` are both fine.
- `<number>` is digits with an optional fractional part: `\d+(\.\d+)?`. So `1.5` is valid but `.5`, `1.` and `1e3` are not.
- Units (case-insensitive): `d` = 86400000 ms, `h` = 3600000, `m` = 60000, `s` = 1000, `ms` = 1. Note `5ms` means milliseconds, not minutes + "s".
- Segments may appear in any order, but each unit may appear at most once (`"1h 2h"` is an error).
- The total is rounded to the nearest integer millisecond (halves round away from zero, e.g. `"0.5ms"` -> 1 and `"-0.5ms"` -> -1). The result must never be `-0` (`"-0s"` -> 0).
- If the result is not a safe integer, throw `RangeError`.
- Anything else (empty or whitespace-only string, bare number such as `"10"`, unknown unit, stray characters, sign without segments, duplicate units) throws `RangeError` whose message starts with `Invalid duration`.

## formatDuration(ms) -> string

- `ms` must be an integer number (use `Number.isInteger`), otherwise throw `TypeError`.
- Break the absolute value into days, hours, minutes, seconds, milliseconds (largest units first), omit zero components, join with a single space: `90061001` -> `"1d 1h 1m 1s 1ms"`, `3600000` -> `"1h"`, `1500` -> `"1s 500ms"`.
- Hours < 24, minutes < 60, seconds < 60, ms < 1000 (days are unbounded).
- Zero is `"0ms"`.
- Negative values get a single leading `-` (no space): `-90000` -> `"-1m 30s"`.
- Round trip: `parseDuration(formatDuration(x)) === x` for every safe integer x.
