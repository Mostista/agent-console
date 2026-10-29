# router specification

A small URL path router.

```js
const { Router, RouteError } = require('router');
const r = new Router();
r.add('/users/:id(\\d+)', 'user').add('/users/me', 'me').add('/files/*path', 'files');
r.match('/users/42?tab=1'); // { name: 'user', params: { id: '42' } }
```

## API

- `new Router({ caseSensitive = false, strictSlash = false })`
- `router.add(pattern, name)` registers a route and returns the router (chainable). An invalid pattern throws
  `RouteError` (`name === 'RouteError'`, extends `Error`).
- `router.match(path)` returns `{ name, params }` for the best matching route, or `null`. `params` is a plain
  object of strings.

## Patterns

A pattern starts with `/` and is split on `/` into segments. `'/'` alone has no segments.

| Segment | Meaning |
|---|---|
| `users` | static text |
| `:id` | parameter: matches exactly one non-empty segment |
| `:id(regex)` | constrained parameter: the regex must match the **whole** decoded segment |
| `:id?` | optional parameter: zero or one segment; **only allowed as the last segment**; when absent, the key is not present in `params` |
| `*name` / `*` | wildcard: zero or more remaining segments, **only allowed last**; value is the remaining decoded segments joined with `/` (`''` when none); bare `*` uses the key `wildcard` |

- Parameter and wildcard names match `[A-Za-z_][A-Za-z0-9_]*`.
- `RouteError` for: a pattern not starting with `/`; a bad parameter/wildcard name; an optional parameter or
  wildcard that is not the last segment; a constrained optional parameter (`:a(\\d+)?`); an invalid regex;
  the same name used twice in one pattern; an empty segment (`/a//b`); a static segment containing any of
  `: * ( ) ?`.
- Unless `strictSlash` is true, one trailing slash on a pattern is ignored (`/a/` is the same as `/a`).

## Matching a path

1. Everything from the first `?` or `#` is removed.
2. A path that does not start with `/` matches nothing.
3. Unless `strictSlash` is true, one trailing slash is ignored (`/a/` matches `/a`). With `strictSlash`, `/a/`
   and `/a` are different paths, and a pattern ending with `/` only matches paths ending with `/`.
4. The path is split into segments. A path containing an empty segment (`/a//b`) matches nothing (apart from the
   trailing empty segment of a `strictSlash` path ending in `/`).
5. Each segment is percent-decoded (`decodeURIComponent`). If any segment is not valid percent-encoding the path
   matches nothing. A decoded `/` stays inside its segment: `/files/a%2Fb` matches `/files/:name` with
   `name === 'a/b'`.
6. Static segments compare with the decoded path segment, case-insensitively unless `caseSensitive` is true.
   Parameter values keep their original (decoded) case.

## Choosing between several matching routes

Each pattern segment has a rank: static 5, constrained parameter 4, parameter 3, optional parameter 2,
wildcard 1. Compare two matching routes segment by segment from the left; the first position where the ranks
differ decides (higher wins). If one route runs out of segments first, the shorter route wins (for `/a`, `/a` beats `/a/:x?`).
If they are still tied, the route added first wins.

Examples: for `/users/me`, `/users/me` beats `/users/:id`. For `/a/b`, `/a/:x` beats `/:y/b`. For `/a`,
`/a/:x?` beats `/a/*`.
