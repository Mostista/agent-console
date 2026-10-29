# confkit specification

`confkit` parses an INI-like configuration format into a plain nested object.

```js
const { parse, ConfigError } = require('confkit');
const cfg = parse(text, { env: process.env, prefix: 'APP' });
```

- `parse(text, { env = {}, prefix = 'APP' } = {})` returns a plain object. A non-string `text` throws `TypeError`.
- `ConfigError` extends `Error`, `name === 'ConfigError'`, and has `line`: the 1-based line number where the
  problem is. Every error described below is a `ConfigError` thrown by `parse`.

## Lines

- The text is split on `\n`; a trailing `\r` on a line is ignored. Leading and trailing whitespace of each line
  is ignored.
- Blank lines are ignored. A line whose first character is `#` or `;` is a comment.
- Every other line is a section header, a key line, or an error (`Expected key = value`).

## Sections

- `[name]` opens a section. The name is trimmed and consists of one or more segments `[A-Za-z0-9_-]+`
  separated by dots: `[db]`, `[db.primary]`. `[db.primary]` creates nested objects `{ db: { primary: {} } }`.
  An empty name or an empty segment (`[]`, `[a..b]`, `[ .a]`) is an error.
- After the closing `]` only whitespace or a comment (`#` / `;`) may follow.
- Keys before the first header go into the root object.
- A section header may appear more than once; later key lines add to the same object.
- A section whose name is already used by a key (`x = 1` then `[x]`) is an error at the header line.

## Keys

- `key = value`: the key is everything before the first `=`, trimmed, and must match `[A-Za-z0-9_-]+`.
- A key may appear only once per section object, even if the section header is repeated: a second occurrence is
  a `Duplicate key` error at the second line. A key whose name is already a sub-section of the current section
  is also an error.

## Values

The value is everything after the first `=`, trimmed. Its first character decides its kind.

1. **Double-quoted** `"..."`: escapes `\\`, `\"`, `\n`, `\t`, `\$`; any other escape is an error.
   References `${...}` are interpolated (see below); `\$` produces a literal `$` that never starts a reference.
   The result is always a string.
2. **Single-quoted** `'...'`: taken literally, no escapes and no references. Always a string.
3. For both quoted kinds: a missing closing quote is an error, and after the closing quote only whitespace or a
   comment (`#` / `;`) may follow (`"a" b` is an error).
4. **Array** `[...]`: items are separated by commas; a trailing comma is allowed (`[1, 2,]`); `[]` is an empty
   array; an empty item (`[1,,2]`) is an error. Commas inside quoted items do not split. Quoted items are strings
   (same quoting rules as above); unquoted items are trimmed and converted with the scalar rules below. Items
   must not contain references (`${`): error. A comment may follow the closing `]`.
5. **Unquoted** (anything else):
   - An inline comment starts at a `#` or `;` that is preceded by whitespace (`url = http://x/#top` keeps the
     `#top`). The comment and surrounding whitespace are removed.
   - **Line continuation:** if the value then ends with `\`, the backslash is removed and the next line (trimmed,
     inline comment removed) is appended, separated by a single space. This repeats while the joined value ends
     with `\`.
   - `$$` stands for a literal `$`. `${...}` references are interpolated.
   - **Scalar conversion** of the final text: `true` / `false` (any case) become booleans; `null` (any case)
     becomes `null`; integers `-?(0|[1-9][0-9]*)` and decimals `-?(0|[1-9][0-9]*).[0-9]+` become numbers;
     anything else stays a string. So `007`, `1e3`, `+1` and `.5` are strings. An empty value is the empty string.
   - If the whole unquoted value is exactly one reference (`port = ${base.port}`), the result is the referenced
     value itself with its type (number, boolean, null, string, or a copy of an array).
   - Otherwise conversion applies to the text after interpolation: `port = ${p}1` with `p = 80` is the number 801.

## References

- `${name}` with no dot looks up `name` in the current section first, then in the root. `${a.b.c}` is always an
  absolute path from the root. Whitespace inside the braces is ignored.
- A reference may point to a key defined later in the file.
- Inside text (quoted strings, or unquoted values that are not a single whole reference) the referenced value is
  inserted as text: numbers as written by `String()`, booleans as `true` / `false`, `null` as `null`.
  Referencing an array there, or referencing a section anywhere, is an error.
- An unknown reference is an error at the line of the value that contains it.
- Circular references (`a = ${b}`, `b = ${a}`) are an error whose message contains `Circular`.

## Environment overrides

- After the file is parsed and **before** references are resolved, every entry of `env` whose name starts with
  `<prefix>__` overrides one existing key. The rest of the name is split on `__` into a path of sections and a
  final key: `APP__DB__MAX_CONN` targets key `max-conn` (or `max_conn`) in section `[db]`.
- Matching of each path segment against existing names is case-insensitive and treats `-` and `_` as the same.
- Overrides never create sections or keys: if the path does not lead to an existing key, the entry is ignored.
  An entry that targets a section is ignored too.
- The override value is converted with the scalar rules (no references, no `$$` processing) and replaces the
  key's value, so references to that key see the overridden value.
