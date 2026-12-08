# Operators & Type Coercion

JavaScript's operators and the implicit type conversions behind them: `==` vs `===`, truthy and falsy values, how `+` and `-` coerce, `Object.is`, short-circuiting, `??` vs `||`, optional chaining, logical assignment, precedence traps and a "what does this print" quiz.

## 1. Arithmetic and Assignment Operators

| Operator | Meaning | Example | Result |
| --- | --- | --- | --- |
| `+` | Add (or concatenate strings) | `45000 + 120000` | `165000` |
| `-` `*` `/` | Subtract, multiply, divide | `7 / 2` | `3.5` (no integer division) |
| `%` | Remainder (sign follows the left operand) | `-7 % 3` | `-1` |
| `**` | Exponent (ES2016) | `2 ** 10` | `1024` |
| `++` / `--` | Increment / decrement | `i++` vs `++i` | Postfix returns old value, prefix new |
| unary `-` / `+` | Negate / convert to number | `+'42'` | `42` |

```js
let i = 5;
console.log(i++);   // → 5   (returns old value, then i = 6)
console.log(++i);   // → 7   (increments first)

Math.trunc(7 / 2);  // 3   integer division
7 % 2;              // 1   odd check: n % 2 !== 0 (works for negatives, unlike n % 2 === 1)
```

**Assignment operators:** `=`, `+=`, `-=`, `*=`, `/=`, `%=`, `**=`, plus the bitwise ones (`<<=`, `&=`, ...) and the logical ones (`||=`, `&&=`, `??=`, section 9).

```js
let total = 0;
total += 45000;          // total = total + 45000
let label = 'Claim ';
label += 1001;           // 'Claim 1001' (string concatenation)
```

## 2. Comparison and Logical Operators

| Operator | Meaning |
| --- | --- |
| `===` / `!==` | Strict equality: same type **and** value, no conversion |
| `==` / `!=` | Loose equality: converts types first |
| `<` `>` `<=` `>=` | Relational; numbers numerically, two strings by UTF-16 code units |
| `&&` | AND: returns the first falsy operand, or the last one |
| `\|\|` | OR: returns the first truthy operand, or the last one |
| `!` | NOT: converts to boolean and inverts |
| `??` | Nullish coalescing: right side only if left is `null`/`undefined` |

```js
'apple' < 'banana';   // true
'Zebra' < 'apple';    // true  (uppercase letters have lower code units)
'10' < '9';           // true  (both strings: compared character by character)
'10' < 9;             // false (one number: '10' → 10)
```

Use `localeCompare` for human sorting of names: `'Ravi'.localeCompare('arjun')`.

## 3. `==` vs `===`

`===` (strict) never converts types. `==` (loose) applies the **abstract equality** rules:

1. Same type: compare like `===`.
2. `null == undefined` is `true`; `null`/`undefined` equal nothing else.
3. Number vs string: convert the string to a number.
4. Boolean vs anything: convert the boolean to a number first (`true` → 1, `false` → 0).
5. Object vs primitive: convert the object to a primitive (`valueOf`, then `toString`; for arrays that means `join(',')`).
6. BigInt vs number/string: compare mathematical values.

### Coercion table

| Expression | `==` | `===` | Why (for `==`) |
| --- | --- | --- | --- |
| `1 == '1'` | `true` | `false` | `'1'` → 1 |
| `'' == 0` | `true` | `false` | `''` → 0 |
| `'0' == 0` | `true` | `false` | `'0'` → 0 |
| `'' == '0'` | `false` | `false` | Both strings: compared as strings |
| `null == undefined` | `true` | `false` | Special rule |
| `null == 0` | `false` | `false` | `null` equals only `undefined` |
| `undefined == 0` | `false` | `false` | Same |
| `null == false` | `false` | `false` | `false` → 0, and `null` equals only `undefined` |
| `true == 1` | `true` | `false` | `true` → 1 |
| `true == '1'` | `true` | `false` | `true` → 1, `'1'` → 1 |
| `'true' == true` | `false` | `false` | `true` → 1, `'true'` → NaN |
| `[] == false` | `true` | `false` | `false` → 0, `[]` → `''` → 0 |
| `[] == ![]` | `true` | `false` | `![]` is `false` (arrays are truthy), then as above |
| `[0] == false` | `true` | `false` | `[0]` → `'0'` → 0 |
| `[1, 2] == '1,2'` | `true` | `false` | Array joined to `'1,2'` |
| `({}) == '[object Object]'` | `true` | `false` | Object to string |
| `NaN == NaN` | `false` | `false` | NaN equals nothing |
| `0 == -0` | `true` | `true` | Numerically equal |
| `10n == 10` | `true` | `false` | Same mathematical value |

Notice `'' == 0` and `'0' == 0` are both true but `'' == '0'` is false: `==` is not transitive.

**Relational operators coerce too, with a different rule set:**

```js
null >= 0;   // true   (relational: null → 0, 0 >= 0)
null > 0;    // false
null == 0;   // false  (equality: null only equals undefined)
```

**Rule:** always use `===` and `!==`. The single accepted exception is `x == null` to test for "`null` or `undefined`". ESLint `eqeqeq: ['error', 'always', { null: 'ignore' }]` enforces exactly this.

**Coming from C#:** C#'s `==` never converts between unrelated types (`1 == "1"` doesn't compile). JS `===` is the operator that behaves like C# `==` for primitives; for objects both compare references (unless C# overloads `==`).

## 4. Truthy and Falsy

In a boolean context (`if`, `while`, `!`, `&&`, `||`, `? :`), every value converts to `true` or `false`.

**The complete falsy list (8 values):**

| Value | Type |
| --- | --- |
| `false` | boolean |
| `0`, `-0` | number |
| `0n` | bigint |
| `''` (empty string) | string |
| `null` | null |
| `undefined` | undefined |
| `NaN` | number |

(Plus the legacy `document.all` in browsers.) **Everything else is truthy**, including:

```js
Boolean('0');          // true   non-empty string
Boolean('false');      // true
Boolean(' ');          // true   a space
Boolean([]);           // true   empty array
Boolean({});           // true   empty object
Boolean(-1);           // true
Boolean(Infinity);     // true
Boolean(new Date());   // true
Boolean(function(){}); // true
```

**Convert explicitly:** `Boolean(x)` or `!!x`.

```js
const claims = [];
if (claims) console.log('runs: [] is truthy');      // → runs: [] is truthy
if (claims.length) console.log('never runs');       // length 0 is falsy
if (claims.length > 0) console.log('clearer');      // preferred
```

**Bug pattern:** a truthiness check hides legitimate `0` and `''` values.

```js
const c1004 = { id: 1004, approved: 0 };
if (c1004.approved) { /* skipped! 0 is falsy */ }
if (c1004.approved != null) { /* correct: runs for 0 */ }
```

## 5. Implicit Coercion Rules

### `+` with strings

Binary `+` first converts both operands to primitives. **If either is a string, it concatenates**; otherwise it adds numbers. Evaluation is left to right.

```js
1 + 2;           // 3
'1' + 2;         // '12'
1 + '2';         // '12'
1 + 2 + '3';     // '33'   (1 + 2 = 3, then 3 + '3')
'1' + 2 + 3;     // '123'  ('12' + 3)
'Total: ' + 45000 + 120000;     // 'Total: 45000120000' (bug)
'Total: ' + (45000 + 120000);   // 'Total: 165000'
`Total: ${45000 + 120000}`;     // 'Total: 165000' (template literal: clearest)

true + 1;        // 2     (true → 1)
null + 1;        // 1     (null → 0)
undefined + 1;   // NaN   (undefined → NaN)
[] + [];         // ''    (both → '')
[] + {};         // '[object Object]'
[1, 2] + [3];    // '1,23'
```

### Other arithmetic operators always convert to numbers

`-`, `*`, `/`, `%`, `**` have no string meaning, so strings are converted to numbers.

```js
'10' - 2;        // 8
'10' * '2';      // 20
'10' / 'x';      // NaN
'5' - - '2';     // 7    ('5' - (-2))
'5' + - '2';     // '5-2' (unary - makes -2, then string concatenation)
```

### Unary `+`

Unary `+` converts to a number, the same as `Number(x)`:

| Expression | Result |
| --- | --- |
| `+'42'` | `42` |
| `+' 42 '` | `42` (whitespace trimmed) |
| `+''` | `0` |
| `+'4px'` | `NaN` |
| `+'0x1F'` | `31` |
| `+true` / `+false` | `1` / `0` |
| `+null` | `0` |
| `+undefined` | `NaN` |
| `+[]` | `0` |
| `+[5]` | `5` |
| `+{}` | `NaN` |
| `+new Date(0)` | `0` (timestamp) |

```js
const input = '120000';          // form inputs always give strings
input + 5000;                    // '1200005000'   (bug)
Number(input) + 5000;            // 125000
+input + 5000;                   // 125000
parseInt('120000px', 10);        // 120000 (parses leading digits)
```

**How objects convert:** the engine calls `obj[Symbol.toPrimitive]` if present, otherwise `valueOf()` then `toString()` (string hint tries `toString` first). Dates prefer strings with `+`, which is why `new Date() + 1` gives a date string followed by `1`.

## 6. `Object.is`

`Object.is(a, b)` is like `===` except for two edge cases:

| Comparison | `===` | `Object.is` |
| --- | --- | --- |
| `NaN`, `NaN` | `false` | `true` |
| `0`, `-0` | `true` | `false` |
| Everything else | Same | Same |

```js
Object.is(NaN, NaN);   // true
Object.is(0, -0);      // false
Object.is('a', 'a');   // true
Object.is({}, {});     // false (still references)
```

React uses `Object.is` to decide whether state changed. `Array.prototype.includes` uses "SameValueZero" (NaN equals NaN, `0` equals `-0`): `[NaN].includes(NaN)` is `true` but `[NaN].indexOf(NaN)` is `-1`.

## 7. Short-Circuit Evaluation

`&&` and `||` stop evaluating as soon as the result is known, and they return **one of the operands**, not necessarily a boolean.

```js
'Ravi' || 'Guest';      // 'Ravi'     first truthy
'' || 'Guest';          // 'Guest'
0 || null || 'x';       // 'x'
null || undefined;      // undefined  (last operand when none truthy)

'Ravi' && 'Kumar';      // 'Kumar'    last operand when all truthy
0 && 'never';           // 0          first falsy
null && null.length;    // null       right side never evaluated
```

**Common uses**

```js
const user = session.user || anonymousUser;          // default (careful with 0/'')
isAdmin && showApproveButton();                      // run only if true
const name = claim && claim.patient;                 // old-style guard (prefer ?.)
```

Avoid `cond && doSomething()` as a statement in shared code; an `if` is clearer. In JSX it is common, with the `0` gotcha from Modern JavaScript for React.

## 8. `??` vs `||` and Optional Chaining

### Nullish coalescing `??` (ES2020)

`a ?? b` returns `b` **only** when `a` is `null` or `undefined`. `a || b` returns `b` for **any** falsy `a`.

```js
const claims = [
  { id: 1003, approved: 30000 },
  { id: 1004, approved: 0 },       // Rejected: nothing paid
  { id: 1007, approved: null },    // Pending: not decided
];

for (const c of claims) {
  console.log(c.id, c.approved || 'Not decided', c.approved ?? 'Not decided');
}
// → 1003 30000 30000
// → 1004 Not decided 0          || wrongly treats the rejected claim's 0 as missing
// → 1007 Not decided Not decided
```

| Left value | `left \|\| 'D'` | `left ?? 'D'` |
| --- | --- | --- |
| `0` | `'D'` | `0` |
| `''` | `'D'` | `''` |
| `false` | `'D'` | `false` |
| `NaN` | `'D'` | `NaN` |
| `null` | `'D'` | `'D'` |
| `undefined` | `'D'` | `'D'` |
| `30000` | `30000` | `30000` |

**Rule:** use `??` for defaults when `0`, `''` or `false` are valid values (amounts, counts, page numbers, toggles). Use `||` only when every falsy value should fall back.

**Mixing:** `a ?? b || c` is a `SyntaxError`; add parentheses: `(a ?? b) || c`.

### Optional chaining `?.` (ES2020)

`?.` stops and returns `undefined` if the value on its left is `null` or `undefined`, instead of throwing.

```js
const claim = { id: 1002, hospital: { name: 'Lifeline' }, approved: null };

claim.hospital?.name;              // 'Lifeline'
claim.patientInfo?.address?.city;  // undefined (no TypeError)
claim.approved?.toFixed(2);        // undefined (approved is null)
claims?.[0]?.id;                   // optional index access
claim.onApprove?.();               // call only if it exists

claim.hospital?.name ?? 'Unknown hospital';   // combine with ??
```

**Short-circuits the whole chain:** in `a?.b.c.d`, if `a` is nullish, the result is `undefined` and `.c.d` is never evaluated. But if `a.b` itself is undefined, `.c` still throws: use `?.` at every level that can be missing.

**Don't overuse it:** `?.` on something that must exist hides bugs. Also, you can't assign through it: `claim?.status = 'x'` is a `SyntaxError`.

## 9. Logical Assignment: `||=`, `&&=`, `??=` (ES2021)

| Operator | Equivalent | Assigns when left is |
| --- | --- | --- |
| `a \|\|= b` | `a \|\| (a = b)` | Falsy |
| `a &&= b` | `a && (a = b)` | Truthy |
| `a ??= b` | `a ?? (a = b)` | `null` or `undefined` |

They only assign when needed (no assignment otherwise, so setters don't fire).

```js
const options = { pageSize: 0, status: '' };
options.pageSize ||= 10;      // 10  (0 was falsy: probably a bug)
options.status ??= 'All';     // ''  (unchanged: '' isn't nullish)
options.sort ??= 'amount';    // 'amount' (was undefined)

const claim = { id: 1002, approved: 120000 };
claim.approved &&= Math.round(claim.approved * 0.9);   // 108000 (only if truthy)

const cache = {};
(cache[1002] ??= []).push('viewed');   // lazy init then push
```

## 10. Other Operators

**Exponent `**` (ES2016)**

```js
2 ** 10;        // 1024   same as Math.pow(2, 10)
2 ** 3 ** 2;    // 512    right-associative: 2 ** 9
(-2) ** 2;      // 4
// -2 ** 2;     // SyntaxError: unary operator before ** needs parentheses
2 ** -1;        // 0.5
```

**Comma operator** evaluates each expression and returns the last. Mostly seen in minified code and `for` headers.

```js
let x = (1, 2, 3);                          // 3
for (let i = 0, j = 10; i < j; i++, j--) {} // two loop variables
```

**`void`** evaluates an expression and returns `undefined`.

```js
void 0;                            // undefined (old safe way to get undefined)
// <a href="javascript:void(0)">   // legacy "do nothing" link: use a <button> instead
button.onclick = () => void save();// arrow that deliberately returns undefined
```

**Others you'll meet:** `typeof`, `instanceof`, `in` (`'status' in claim`), `delete` (`delete claim.temp`), `new`, ternary `? :` (Control Flow & Loops), spread `...` (not technically an operator), bitwise `& | ^ ~ << >> >>>` (rare; `~~x` and `x | 0` truncate to 32-bit integers, prefer `Math.trunc`).

## 11. Precedence Gotchas

From high to low (simplified): grouping `()` > member `.` `[]` `?.` call `()` > `new` > postfix `++` > unary `! ~ + - typeof void delete` prefix `++` > `**` > `* / %` > `+ -` > `< > <= >= in instanceof` > `== != === !==` > `&&` > `||` `??` > `? :` > assignment `= += ...` > comma.

| Code | What it actually means | Fix |
| --- | --- | --- |
| `!claim instanceof Object` | `(!claim) instanceof Object` → always `false` | `!(claim instanceof Object)` |
| `!'status' in claim` | `(!'status') in claim` → `'false' in claim` | `!('status' in claim)` |
| `typeof x === 'string' \|\| 'number'` | Second operand is just the truthy string | `typeof x === 'string' \|\| typeof x === 'number'` |
| `a + b * c` | `a + (b * c)` | Parentheses if you mean otherwise |
| `'Total: ' + a + b` | Concatenates `a` then `b` | `'Total: ' + (a + b)` |
| `a ?? b \|\| c` | `SyntaxError` | `(a ?? b) \|\| c` |
| `-2 ** 2` | `SyntaxError` | `(-2) ** 2` or `-(2 ** 2)` |
| `1 < 2 < 3` | `(true) < 3` → `1 < 3` → `true` | `1 < 2 && 2 < 3` |
| `3 > 2 > 1` | `(true) > 1` → `1 > 1` → `false` | `3 > 2 && 2 > 1` |
| `x = y = 0` | Right-associative: `x = (y = 0)` | Fine, but often accidental |

**Automatic Semicolon Insertion (ASI) trap**

```js
function getStatus() {
  return
    { status: 'Pending' };
}
getStatus();   // → undefined  (a semicolon is inserted after return)
```

Keep the returned expression on the same line as `return`.

## 12. "What Does This Print?" Quiz

Try each before reading the answer.

```js
console.log(1 + '2');                 // → 12           (string)
console.log('3' - 1);                 // → 2
console.log('3' * '4');               // → 12           (number)
console.log(true + true);             // → 2
console.log([] + []);                 // → (empty string)
console.log([] + {});                 // → [object Object]
console.log(1 + 2 + '3');             // → 33
console.log('1' + 2 + 3);             // → 123
console.log(+'');                     // → 0
console.log(+'4px');                  // → NaN
console.log(null + 1);                // → 1
console.log(undefined + 1);           // → NaN
console.log(typeof NaN);              // → number
console.log(0.1 + 0.2 === 0.3);       // → false
console.log('b' + 'a' + +'a' + 'a');  // → baNaNa
console.log([10, 1, 3].sort());       // → [ 1, 10, 3 ]  (string sort)
console.log(!!'false');               // → true
console.log(0 || 'default');          // → default
console.log(0 ?? 'default');          // → 0
console.log(null == 0, null >= 0);    // → false true
console.log([] == ![]);               // → true
console.log(NaN === NaN, Object.is(NaN, NaN));  // → false true
console.log(Math.max());              // → -Infinity
console.log('5' + - '2');             // → 5-2
console.log(3 > 2 > 1);               // → false
```

**Why `'b' + 'a' + +'a' + 'a'` is `'baNaNa'`:** `+'a'` is unary plus on `'a'` → `NaN`; then `'ba' + NaN` → `'baNaN'`; then `+ 'a'` → `'baNaNa'`.

## 13. Practice

**1. Fix the total.** The form gives strings. Fix so `total` is `165000`.

```js
const a = '45000', b = '120000';
const total = a + b;   // '45000120000'
```

```js
const total = Number(a) + Number(b);   // 165000
```

**2. Approved label.** Show approved amount or `'Pending decision'`. Claim 1004 (approved `0`) must show `0`.

```js
const label = c => c.approved ?? 'Pending decision';
label({ approved: 0 });      // 0
label({ approved: null });   // 'Pending decision'
```

**3. Safe deep read.** Return the hospital city or `'Unknown'` without throwing for any of these: `{}`, `{ hospital: null }`, `{ hospital: { address: { city: 'Pune' } } }`.

```js
const cityOf = c => c?.hospital?.address?.city ?? 'Unknown';
cityOf({});                                        // 'Unknown'
cityOf({ hospital: null });                        // 'Unknown'
cityOf({ hospital: { address: { city: 'Pune' } } }); // 'Pune'
```

**4. Predict.** What does each line print?

```js
console.log('' == 0, '0' == 0, '' == '0');
console.log([1] == 1, [1, 2] == '1,2');
console.log(Boolean([]), Boolean(''), Boolean('0'));
```

```js
// → true true false
// → true true
// → true false true
```

**5. Defaults with logical assignment.** Given `const opts = { page: 0 }`, set `page` to 1 only if missing and `pageSize` to 20 only if missing.

```js
const opts = { page: 0 };
opts.page ??= 1;        // stays 0 (0 is not nullish; ||= would wrongly overwrite it)
opts.pageSize ??= 20;   // 20
console.log(opts);      // → { page: 0, pageSize: 20 }
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Always use `===`/`!==`; `== null` is the only common exception.
- `==` converts: strings and booleans to numbers, objects to primitives; `null` equals only `undefined`; NaN equals nothing.
- Falsy: `false`, `0`, `-0`, `0n`, `''`, `null`, `undefined`, `NaN`. Everything else (including `[]`, `{}`, `'0'`) is truthy.
- `+` concatenates if either side is a string; `- * / %` always convert to numbers.
- Convert explicitly with `Number()`, `String()`, `Boolean()`; form values are strings.
- `&&`/`||` return operands, not booleans, and short-circuit.
- `??` falls back only for `null`/`undefined`; `||` for any falsy value. Claim 1004's `approved: 0` needs `??`.
- `?.` returns `undefined` instead of throwing on `null`/`undefined`; it short-circuits the rest of the chain.
- `Object.is` differs from `===` only for `NaN` and `-0`.

**Cheat sheet**

```js
a === b;  a !== b;                 // strict comparisons
x == null;                         // null or undefined
Number(s); +s; parseInt(s, 10); parseFloat(s);   // to number
String(n); `${n}`;                 // to string
Boolean(v); !!v;                   // to boolean
Object.is(NaN, NaN);               // true
v ?? fallback;                     // only null/undefined
v || fallback;                     // any falsy
obj?.a?.b; arr?.[0]; fn?.();       // optional chaining
a ||= b; a &&= b; a ??= b;         // logical assignment
2 ** 10;                           // 1024
(a ?? b) || c;                     // parentheses required when mixing
// Falsy: false 0 -0 0n '' null undefined NaN
```

**Checklist**

- [ ] Explain the `==` algorithm steps
- [ ] Recite the 8 falsy values
- [ ] Explain why `'' == 0` and `'0' == 0` but `'' != '0'`
- [ ] Predict `1 + 2 + '3'` and `'1' + 2 + 3`
- [ ] Explain `??` vs `||` with claim 1004
- [ ] Use `?.` for property, index and call access
- [ ] Use `??=` for lazy defaults
- [ ] Explain `Object.is` vs `===`
- [ ] Spot the `!x instanceof Y` and `return` newline bugs

**Interview questions (short answers)**

1. **`==` vs `===`?** `===` compares type and value without conversion; `==` converts operands using the abstract equality rules first.
2. **What are the falsy values?** `false`, `0`, `-0`, `0n`, `''`, `null`, `undefined`, `NaN`.
3. **Is `[]` truthy?** Yes; all objects are truthy, including empty arrays and objects.
4. **Why is `[] == ![]` true?** `![]` is `false`; `false` → 0; `[]` → `''` → 0; `0 == 0`.
5. **What is `1 + '2'` and `'3' - 1`?** `'12'` (concatenation) and `2` (numeric subtraction).
6. **What does `null == undefined` return?** `true`; but `null === undefined` is `false`.
7. **`??` vs `||`?** `??` falls back only on `null`/`undefined`; `||` on any falsy value, including `0` and `''`.
8. **What does optional chaining do?** Returns `undefined` instead of throwing when accessing through `null`/`undefined`, and skips the rest of the chain.
9. **What do `&&` and `||` return?** One of their operands: `||` the first truthy (or last), `&&` the first falsy (or last).
10. **What is `Object.is`?** Same-value comparison: like `===` but `NaN` equals `NaN` and `0` differs from `-0`.
11. **What is type coercion?** Automatic conversion of a value to another type by an operator (implicit) or by `Number()`/`String()`/`Boolean()` (explicit).
12. **How do you convert a string to a number?** `Number(s)` or unary `+s` (whole string must be numeric), or `parseInt(s, 10)`/`parseFloat(s)` (parse a leading number).
13. **What does `a ??= b` do?** Assigns `b` to `a` only if `a` is `null` or `undefined`.
14. **Why is `0.1 + 0.2 !== 0.3`?** Binary floating point can't represent those decimals exactly; compare with a tolerance (`Math.abs(a - b) < Number.EPSILON`) or use integers.
15. **Why does `3 > 2 > 1` return false?** It evaluates `(3 > 2)` → `true`, then `true > 1` → `1 > 1` → `false`.
