# Fruit service and client

Two programs in this folder, written separately and meant to work together. Node.js, CommonJS, no dependencies (only built-in modules).
`src/server.js` is the service, `src/cli.js` is the command line client. They are built by different people, so everything they must
agree on is written here.

## The service: `node src/server.js`

It listens on 127.0.0.1 on the port in the environment variable `PORT`. It keeps its data in memory and starts with five items:
id 1 Apple, id 2 Banana, id 3 Cherry, id 4 Damson, id 5 Elderberry. Every answer is JSON (`content-type: application/json`).

- `GET /items?page=<n>&size=<m>` lists items in id order, one page at a time. `size` defaults to 2. The answer is
  `{"items":[{"id":1,"name":"Apple"},...],"page":<n>,"size":<m>,"total":<count of all items>}`. A page that is not a whole
  number, or is before the first page, gets status 400 and `{"error":"<message>"}`. A page after the last one is empty (`"items":[]`), status 200.
  When `page` is left out the answer is the first page.
- `GET /items/<id>` answers the item `{"id":3,"name":"Cherry"}`, or status 404 and `{"error":"not found"}`.
- `POST /items` with a JSON body `{"name":"Fig"}` adds an item with the next id and answers status 201 and the new item. A body without a
  non-empty `name` gets status 400 and `{"error":"<message>"}`.

## The client: `node src/cli.js <command>`

It reads the base address of the service from the environment variable `API_URL` (for example `http://127.0.0.1:4000`).
It never prints anything but what is listed here, and on any failure it prints one line starting with `error:` to standard error and exits with status 1.

- `list [--page N]` prints one line per item of that page, `<id> <name>` (for example `3 Cherry`). Without `--page` it prints the first page.
- `get <id>` prints `<id> <name>`.
- `create <name>` adds an item and prints `<id> <name>` of the new item.

## Numbering of pages

The service pages its list and the client asks for pages, so both sides must count pages the same way: what the client sends as `page`
and what the service takes as `page` have to mean the same page. This document does not say which number the first page has. The two
programs must agree on it, and `list` and `list --page N` must show the same page when N is the number of the first page.
