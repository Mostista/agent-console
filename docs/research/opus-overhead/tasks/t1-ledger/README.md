# ledger

A small multi-currency ledger. It takes a raw feed of account events, applies them to accounts and
produces monthly statements. This README is the specification.

## Amounts

- Amounts in events are decimal strings with at most 2 decimals (`"12.34"`, `"7"`, `"-0.5"`).
- Internally everything is integer cents. `toCents("12.3") === 1230`.
- `fromCents(c)` formats cents as a string with exactly two decimals and a leading `-` for negatives:
  `fromCents(105) === "1.05"`, `fromCents(-5) === "-0.05"`, `fromCents(0) === "0.00"`.

## Exchange rates

- `new RateTable(rows)`, rows are `{ date: 'YYYY-MM-DD', currency, perUSD }` where `perUSD` is a decimal
  string with up to 4 decimals: how many units of `currency` one US dollar buys.
- The rate in effect on a day is the row with the latest date on or before that day (a row dated
  the same day applies). No such row: `RangeError`. USD always has rate 1.
- Rows may be given in any order.

## Event feed

Each event has `id`, `type`, `ts` (ISO-8601 timestamp, any UTC offset, e.g. `2026-03-01T01:30:00+02:00`)
and an integer `seq`. The feed is normalised before it is applied:

1. Duplicates: the feed may repeat an `id` (redelivery). The first occurrence wins; later ones are ignored.
2. Order: events are applied in order of the actual instant of `ts` (so offsets matter),
   ties broken by `seq` ascending, then by position in the feed.

## Applying events

`new Ledger({ accounts: [{ id, currency }], rates })`, then `ledger.apply(events)`.
Accepted events become postings (`ledger.postings`); rejected ones go to `ledger.rejected` as
`{ id, reason }` and change nothing. `ledger.balance(id)` returns the balance in cents.

- `deposit { account, amount, currency }`: credits the account.
- `withdraw { account, amount, currency }`: debits the account; rejected with `insufficient_funds` if the
  balance (in the account's currency) is lower than the amount.
- `transfer { from, to, amount, currency }`: debits `from` and credits `to`; same funds check on `from`.
- `refund { ref, amount }`: returns money for an earlier accepted withdraw `ref` to the same account;
  `amount` is in the account's currency. Partial refunds are allowed, but the total refunded for a
  withdrawal may never exceed the withdrawn amount: `exceeds_refundable`. Unknown or non-withdraw `ref`:
  `unknown_ref`.
- Unknown account: `unknown_account`. Unknown type: `unknown_type`.

### Currency conversion

When the event currency differs from the account currency, the amount is converted with the rates in
effect on the event's UTC date: `cents_account = cents_event * rate(account) / rate(event)`, rounded to
whole cents with round half to even (banker's rounding: 62.5 -> 62, 63.5 -> 64).
For a transfer, the debit and the credit are each converted directly from the event amount.

## Monthly statement

`monthlyStatement(ledger, accountId, 'YYYY-MM')`. Months are UTC calendar months (a posting at
`2026-03-01T01:30:00+02:00` belongs to February).

- `opening`: sum of the account's postings before the month; `lines`: the account's postings in the month
  (`{ id, type, amount }`, amount signed, formatted with `fromCents`).
- `fees`: the first 3 accepted withdrawals in a month are free; each further accepted withdrawal in
  that month costs a fee of 1.00 (in the account's currency). Fees are reported, not posted.
- `closing = opening + sum(lines) - fees`. All money fields are `fromCents` strings.
