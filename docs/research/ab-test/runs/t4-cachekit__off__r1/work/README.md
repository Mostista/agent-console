# cachekit

`createCache({ capacity, ttlMs, now })` (src/cache.js) is a TTL + LRU cache with statistics, built from `src/lru.js` (LRU) and `src/ttl.js` (TTLCache).

Intended behaviour:

- LRU: capacity is a positive integer. `get` and `set` make a key the most recently used; `peek` does not. When full, `set` of a new key evicts the least recently used key. `keys()` lists keys from most to least recently used. `delete(key)` returns whether the key existed.
- TTLCache: each entry expires `ttlMs` after it was set (a per-entry ttl can be passed to `set`). An entry is expired when `now() >= expiresAt` (exactly at the expiry instant it is already expired). Expired entries are removed from the cache as soon as they are looked up with `lookup`, `get` or `has`, so they stop counting towards `size` and capacity.
- `lookup(key)` returns `{ status, value }` where status is `hit`, `miss` (never stored or deleted/evicted) or `expired`.
- `has(key)` is an existence check: it must not refresh recency, and (see stats) it does not touch statistics.
- Stats (`cache.stats()`): `hits` = lookups that found a fresh entry, `misses` = lookups for absent keys, `expired` = lookups that found an expired entry (these count as neither hit nor miss). `hitRate = hits / (hits + misses + expired)`, or 0 when there were no lookups. Only `cache.get` records statistics.
