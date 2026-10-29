# filterql specification

`filterql` compiles a small filter language into a predicate over plain JavaScript records.

```js
const { compile, FilterSyntaxError } = require('filterql');
const isAdultBob = compile("age >= 18 AND name ~ 'bob'");
isAdultBob({ name: 'Bobby', age: 30 }); // true
```

## API

- `compile(source: string) => (record) => boolean`. All syntax errors are thrown by `compile` (never by the
  returned predicate). A non-string `source` throws `TypeError`.
- `FilterSyntaxError` extends `Error`, has `name === 'FilterSyntaxError'` and a numeric `position`: the
  0-based index into `source` where the problem is (see "Error positions").

## Lexical rules

- Whitespace (space, tab, `\n`, `\r`) separates tokens and is otherwise ignored.
- **Keywords** are case-insensitive: `AND OR NOT IS NULL IN TRUE FALSE`.
- **Field paths**: an identifier `[A-Za-z_][A-Za-z0-9_]*`, optionally followed by more `.identifier`
  segments with no whitespace around the dots (`user.address.city`). The first segment must not be a
  keyword (a bare keyword is always the keyword); later segments may be anything (`meta.in` is a path).
  A dot that is not followed by an identifier (`a.`, `a.1`) is an error at the dot.
- **Numbers**: `-?digits` or `-?digits.digits` (`3`, `-12`, `0.5`, `007`). The minus sign must be
  directly attached to the digits; `1.` and `.5` are invalid (error at the start of the number for `1.`;
  `.5` is an unexpected character at the dot).
- **Strings**: single- or double-quoted. Escapes: `\\`, `\'`, `\"`, `\n`, `\t`. Any other escape is an
  error at the backslash. A string without its closing quote is an error at the opening quote.
- **Operators**: `=`, `!=`, `<`, `<=`, `>`, `>=`, `~`, and the punctuation `(`, `)`, `,`.
- Any other character is an error at that character.

## Grammar (lowest to highest precedence)

```
expr      := orExpr
orExpr    := andExpr ( OR andExpr )*
andExpr   := notExpr ( AND notExpr )*
notExpr   := NOT notExpr | primary
primary   := '(' expr ')' | predicate
predicate := path op value
           | path IS [NOT] NULL
           | path [NOT] IN '(' value ( ',' value )* ')'
op        := '=' | '!=' | '<' | '<=' | '>' | '>=' | '~'
value     := number | string | TRUE | FALSE
```

So `NOT` binds tighter than `AND`, which binds tighter than `OR`:
`NOT a = 1 AND b = 2 OR c = 3` means `((NOT a = 1) AND b = 2) OR c = 3`.
There is no `NULL` literal: null checks only use `IS [NOT] NULL`. An `IN` list must have at least one value.

## Semantics

- **Field lookup** walks the path through nested objects using **own properties only**
  (`Object.prototype.hasOwnProperty`). If any step is missing, or a step's value is not an object, the
  field is *missing*. Inherited properties such as `toString` or `constructor` count as missing.
- **Null**: a field is *null* if it is missing or its value is `null` or `undefined`.
  - `IS NULL` is true exactly for null fields; `IS NOT NULL` is the opposite.
  - Every other predicate (`=`, `!=`, `<`, `<=`, `>`, `>=`, `~`, `IN`, `NOT IN`) is **false** when the
    field is null. (So `x != 1` is false when `x` is missing.)
- **Types**: only numbers, strings and booleans are compared. A comparison is **false** whenever the field
  value and the literal have different types, for every operator, including `!=`
  (`x != 'a'` is false when `x` is `5`). Fields holding objects or arrays make every comparison false.
  - `=` / `!=`: strict equality of same-typed values.
  - `<`, `<=`, `>`, `>=`: numeric order for numbers, UTF-16 code-unit order for strings; always false for
    booleans.
  - `~`: strings only; true if the literal occurs in the field value, case-insensitively
    (compare lower-cased values).
  - `IN (v1, v2, ...)`: true if the field equals (as `=`) at least one list value.
    `NOT IN (...)`: true if the field is a number, string or boolean that equals none of them.
- `AND`, `OR` and `NOT` are ordinary two-valued boolean operators: `NOT x = 1` is true when `x` is missing.

## Error positions

- An unexpected token: the position of that token's first character.
- Input that ends where something is still required (including the empty string): `source.length`.
- Extra input after a complete expression: the position of the first extra token.
- Lexical errors: as described under "Lexical rules".

Examples: `compile("a = ")` → position 4; `compile("a = 1 b")` → position 6; `compile("(a = 1")` →
position 6; `compile("a = 'x")` → position 4; `compile("a = 'x\\q'")` → position 6.
