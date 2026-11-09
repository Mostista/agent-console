# stockroom

A small stock ledger for a shop. Each place that holds stock is an account: a shelf, a van or a warehouse.
Open accounts, receive stock into them, issue stock out, transfer between them, and read a report.

```js
const { createLedger, Report } = require('./src');
const ledger = createLedger();
const shelf = ledger.open('Shelf A');
ledger.receive(shelf.id, 'bolt-10', 100, 0.25);
console.log(new Report(ledger).render());
```

Run the tests with `npm test`.
