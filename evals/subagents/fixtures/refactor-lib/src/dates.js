'use strict';

/** The calendar day of a Date as YYYY-MM-DD (UTC). */
function isoDay(date) {
  return date.toISOString().slice(0, 10);
}

/** The month of a YYYY-MM-DD day as YYYY-MM. */
function monthOf(day) {
  return day.slice(0, 7);
}

module.exports = { isoDay, monthOf };
