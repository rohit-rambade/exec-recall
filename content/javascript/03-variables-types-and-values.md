# Variables, Types & Values

How JavaScript declares variables (`let`, `const`, `var`), the seven primitive types plus objects, `typeof` and its quirks, value vs reference semantics, `null` vs `undefined`, `NaN`, BigInt, Symbol, and reliable type checks, compared with C# value and reference types.

## 1. Declaring Variables: `let`, `const`, `var`

```js
const apiUrl = 'https://localhost:7080/api/claims';   // cannot be reassigned
let pendingCount = 0;                                  // can be reassigned
pendingCount += 2;

var legacy = 'avoid';                                  // old, function-scoped
```

**Rule:** use `const` by default, `let` when the variable must be reassigned (counters, accumulators, loop variables), and never `var` in new code.

| | `const` | `let` | `var` |
| --- | --- | --- | --- |
| Scope | Block `{ }` | Block `{ }` | Function (or global) |
| Hoisted? | Yes, but in the temporal dead zone (TDZ) | Yes, TDZ | Yes, initialised to `undefined` |
| Use before declaration | `ReferenceError` | `ReferenceError` | `undefined` (silent bug) |
| Redeclare in same scope | `SyntaxError` | `SyntaxError` | Allowed |
| Reassign | No (`TypeError`) | Yes | Yes |
| Must initialise | Yes | No (`undefined`) | No (`undefined`) |
| Creates `window` property (classic script top level) | No | No | Yes |

```js
if (true) {
  var a = 1;
  let b = 2;
  const c = 3;
}
console.log(a);   // → 1        var ignores the block
console.log(b);   // ReferenceError: b is not defined

var x = 1;
var x = 2;        // fine with var (and that's the problem)
let y = 1;
// let y = 2;     // SyntaxError: Identifier 'y' has already been declared

const rate = 0.9;
// rate = 1;      // TypeError: Assignment to constant variable.
// const z;       // SyntaxError: Missing initializer in const declaration
```

Hoisting and the TDZ are covered fully in Scope, Hoisting & the Temporal Dead Zone.

### `const` is not immutable

`const` freezes the **binding** (which value the name points to), not the value. An object or array held in a `const` can still be changed.

```js
const claim = { id: 1002, status: 'Pending' };
claim.status = 'Approved';       // allowed: mutating the object
claim.approved = 120000;         // allowed: adding a property
// claim = { id: 1003 };         // TypeError: Assignment to constant variable.

const ids = [1001, 1002];
ids.push(1003);                  // allowed → [1001, 1002, 1003]
```

To make the object itself read-only, use `Object.freeze` (shallow):

```js
const STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);
STATUSES.push('Closed');   // TypeError: Cannot add property 4, object is not extensible

const frozen = Object.freeze({ id: 1001, hospital: { name: 'City Care' } });
frozen.id = 9;                   // ignored (TypeError in strict mode / modules)
frozen.hospital.name = 'Other';  // works: freeze is shallow
```

**Coming from C#:** JS `const` is like a `readonly` local reference, not C# `const` (a compile-time constant). `Object.freeze` is closer to an immutable type, but shallow.

### Naming

- `camelCase` for variables and functions: `approvedAmount`, `loadClaims`.
- `PascalCase` for classes: `ClaimService`.
- `UPPER_SNAKE_CASE` for true constants: `MAX_CLAIM_AMOUNT`.
- Names are case-sensitive; can contain letters, digits, `_`, `$`; cannot start with a digit; cannot be reserved words (`class`, `return`, ...).

## 2. Types: Seven Primitives and Objects

JavaScript has **8 types**: 7 primitives and `object`.

| Type | Example values | Notes |
| --- | --- | --- |
| `string` | `'Ravi Kumar'`, `"x"`, `` `Claim ${id}` `` | UTF-16 text, immutable |
| `number` | `45000`, `0.9`, `-1`, `Infinity`, `NaN` | 64-bit floating point (C# `double`) |
| `bigint` | `9007199254740993n` | Arbitrary-size integers (ES2020) |
| `boolean` | `true`, `false` | |
| `undefined` | `undefined` | "No value assigned" |
| `symbol` | `Symbol('id')` | Unique identifier (ES2015) |
| `null` | `null` | "Intentionally empty" |
| `object` | `{}`, `[]`, functions, `Date`, `Map`, `RegExp` | Everything that is not a primitive |

**Primitives** are immutable values compared by value. **Objects** are mutable and compared by reference. Arrays and functions are objects.

```js
const name = 'Ravi';
name[0] = 'X';          // ignored: strings are immutable
console.log(name);      // → Ravi
const upper = name.toUpperCase();   // methods return NEW strings: 'RAVI'
```

**Auto-boxing:** primitives have methods because the engine temporarily wraps them in an object (`String`, `Number`, `Boolean`). Never create wrappers yourself: `new String('x')` is an object, and `new Boolean(false)` is truthy.

```js
typeof 'x';                 // 'string'
typeof new String('x');     // 'object'  (don't do this)
if (new Boolean(false)) console.log('runs!');   // → runs!   (any object is truthy)
```

## 3. `typeof`

`typeof` returns a string naming the type of a value.

| Expression | Result | Note |
| --- | --- | --- |
| `typeof 'Lifeline'` | `'string'` | |
| `typeof 45000` | `'number'` | |
| `typeof NaN` | `'number'` | NaN is a number value |
| `typeof Infinity` | `'number'` | |
| `typeof 10n` | `'bigint'` | |
| `typeof true` | `'boolean'` | |
| `typeof undefined` | `'undefined'` | |
| `typeof notDeclaredAnywhere` | `'undefined'` | No error for undeclared names |
| `typeof Symbol('id')` | `'symbol'` | |
| `typeof null` | `'object'` | **Historical bug**, kept for compatibility |
| `typeof {}` | `'object'` | |
| `typeof []` | `'object'` | Use `Array.isArray` |
| `typeof new Date()` | `'object'` | |
| `typeof function () {}` | `'function'` | Functions are objects, but get their own answer |
| `typeof (() => {})` | `'function'` | |
| `typeof class Claim {}` | `'function'` | Classes are functions |

**Why `typeof null === 'object'`?** In the first implementation, values carried a type tag, and the tag for objects was 0. `null` was the null pointer (all zeros), so it read as an object. Fixing it would break the web, so it stays.

```js
// Safe "is it a real object?" check
function isObject(v) {
  return typeof v === 'object' && v !== null;
}
isObject(null);         // false
isObject({});           // true
isObject([]);           // true (arrays are objects)
```

**`typeof` on an undeclared variable** is safe (returns `'undefined'`), which is how libraries detect environments: `typeof window !== 'undefined'`. But `typeof` on a `let`/`const` in its TDZ throws `ReferenceError`.

## 4. Value vs Reference Semantics

**Primitives are copied by value.** Assigning or passing a primitive copies the value itself.

```js
let a = 45000;
let b = a;       // copy of the value
b = 50000;
console.log(a);  // → 45000   (unchanged)
```

**Objects are copied by reference.** The variable holds a reference (pointer) to the object; assigning copies the reference, so both names point to the **same** object.

```js
const c1 = { id: 1001, status: 'Settled' };
const c2 = c1;               // same object, two names
c2.status = 'Pending';
console.log(c1.status);      // → Pending   (both see the change)
```

```mermaid
flowchart LR
  subgraph Stack["Variables"]
    A["a = 45000"]
    B["b = 50000"]
    C1["c1"]
    C2["c2"]
  end
  subgraph Heap["Heap"]
    O["{ id: 1001, status: 'Pending' }"]
  end
  C1 --> O
  C2 --> O
```

### Passing to functions

JavaScript always passes **by value**, but for objects the value is the reference ("pass by sharing"). The function can mutate the object, but reassigning the parameter does not affect the caller.

```js
function approve(claim) {
  claim.status = 'Approved';    // mutates the caller's object
  claim = { status: 'X' };      // only rebinds the local parameter
}
const claim = { id: 1003, status: 'Pending' };
approve(claim);
console.log(claim.status);      // → Approved

function bump(n) { n = n + 1; }
let count = 1;
bump(count);
console.log(count);             // → 1   (primitive copied)
```

### Equality compares references for objects

```js
const x = { id: 1 };
const y = { id: 1 };
console.log(x === y);           // → false  (different objects, same content)
console.log(x === x);           // → true
console.log([1, 2] === [1, 2]); // → false
console.log('ab' === 'a' + 'b');// → true   (primitives compare by value)
```

To copy instead of share: `{ ...obj }` / `[...arr]` (shallow) or `structuredClone(obj)` (deep). See Destructuring, Spread & Rest in Depth.

### Coming from C#

| C# | JavaScript |
| --- | --- |
| Value types (`int`, `decimal`, `struct`) copied on assignment | Primitives copied on assignment |
| Reference types (`class`) share the instance | Objects (including arrays and functions) share the instance |
| `string` is a reference type with value semantics | `string` is a primitive (immutable, compared by value) |
| `ref` / `out` parameters | No equivalent; return a new value or an object |
| User-defined `struct` | None; everything you create with `{}` or `new` is a reference type |
| `record` value equality | None built in; compare fields or serialise |

## 5. `null` vs `undefined`

Both mean "no value", with different intent.

| | `undefined` | `null` |
| --- | --- | --- |
| Meaning | Not assigned / doesn't exist | Deliberately empty |
| Who sets it | The engine (usually) | You (or an API) |
| `typeof` | `'undefined'` | `'object'` (quirk) |
| In JSON | Property is dropped | Kept as `null` |
| Triggers default parameters | Yes | No |
| Arithmetic | `undefined + 1` → `NaN` | `null + 1` → `1` |

**Where `undefined` appears automatically**

```js
let x;                         // declared, not assigned → undefined
const claim = { id: 1001 };
claim.status;                  // missing property → undefined
function f(a) { return a; }
f();                           // missing argument → undefined
function g() {}
g();                           // no return → undefined
[1, 2][5];                     // out-of-range index → undefined
```

**`null` is a value you choose.** In the claims data, `approved: null` means "not decided yet", while `approved: 0` means "decided: nothing paid" (claim 1004).

```js
const c1002 = { id: 1002, approved: null };
const c1004 = { id: 1004, approved: 0 };

c1002.approved == null;   // true  (== null matches null AND undefined)
c1004.approved == null;   // false (0 is a real value)
c1002.approved ?? 'Not decided';   // 'Not decided'
c1004.approved ?? 'Not decided';   // 0
```

`x == null` is the one widely accepted use of `==`: it is true only for `null` and `undefined`. Everything else, use `===`.

**Coming from C#:** C# has one `null`. In JS, APIs and JSON mostly give you `null`, while missing properties and arguments give `undefined`. The `??` and `?.` operators treat both the same.

## 6. Numbers and `NaN`

All numbers are IEEE 754 double-precision floats (C# `double`). There is no separate `int` or `decimal`.

```js
0.1 + 0.2;                     // 0.30000000000000004
0.1 + 0.2 === 0.3;             // false
Number.MAX_SAFE_INTEGER;       // 9007199254740991  (2^53 - 1)
Number.MAX_SAFE_INTEGER + 2;   // 9007199254740992  (wrong! precision lost)
1 / 0;                         // Infinity
-1 / 0;                        // -Infinity
0 / 0;                         // NaN
```

**Money:** don't store rupees as floats when you need exact arithmetic; store paise as integers (`4500000` paise) or use a decimal library. Formatting is covered in Numbers, Math & Dates.

### `NaN` (Not a Number)

`NaN` is the result of an invalid numeric operation. It is a `number`, and it is **not equal to anything, including itself**.

```js
Number('45,000');       // NaN  (the comma makes it invalid)
parseInt('45,000');     // 45   (parses until the first invalid char)
'abc' * 2;              // NaN
Math.sqrt(-1);          // NaN
NaN === NaN;            // false
NaN + 5;                // NaN  (spreads through calculations)
```

**Checking for NaN**

| Check | `NaN` | `'abc'` | `undefined` | `42` |
| --- | --- | --- | --- | --- |
| `Number.isNaN(v)` (ES2015) | `true` | `false` | `false` | `false` |
| `isNaN(v)` (global, coerces first) | `true` | `true` | `true` | `false` |
| `Object.is(v, NaN)` | `true` | `false` | `false` | `false` |
| `v !== v` (old trick) | `true` | `false` | `false` | `false` |

Use `Number.isNaN`. The global `isNaN` converts its argument to a number first, so it answers "would this become NaN?" rather than "is this NaN?".

```js
const input = '45,000';
const amount = Number(input);
if (Number.isNaN(amount)) console.log('Invalid amount');   // → Invalid amount

Number.isFinite(45000);    // true
Number.isFinite('45000');  // false (no coercion)
Number.isInteger(45000.0); // true
```

## 7. BigInt

`bigint` (ES2020) holds integers of any size exactly. Write it with an `n` suffix or `BigInt(...)`.

**When you need it:** IDs or values beyond `Number.MAX_SAFE_INTEGER` (9,007,199,254,740,991), such as 64-bit database IDs (Twitter/X snowflake IDs, C# `long` keys from an API), cryptography, or exact large counts.

```js
const big = 9007199254740993n;            // exact
const asNumber = 9007199254740993;        // silently becomes 9007199254740992

const id = BigInt('1234567890123456789'); // from a string: exact
id + 1n;                                  // 1234567890123456790n
// id + 1;                                // TypeError: Cannot mix BigInt and other types
Number(10n) + 1;                          // 11  (explicit conversion)

7n / 2n;                                  // 3n  (integer division, truncates)
typeof 10n;                               // 'bigint'
10n === 10;                               // false (different types)
10n == 10;                                // true  (== coerces)
```

**Big IDs from an API:** `JSON.parse` turns large numbers into (imprecise) `number`s. A C# API with `long` IDs larger than 2^53 should send them as **strings**; then convert with `BigInt(idString)` if you need arithmetic, or just keep them as strings.

```js
JSON.parse('{"id": 1234567890123456789}').id;   // 1234567890123456800 (wrong)
JSON.parse('{"id": "1234567890123456789"}').id; // '1234567890123456789' (safe)
// JSON.stringify({ id: 1n });                  // TypeError: Do not know how to serialize a BigInt
```

**Limits:** no decimals, cannot mix with `number` in arithmetic, not supported by `Math` methods or `JSON.stringify`, slower than `number`.

## 8. Symbol Basics

A `symbol` (ES2015) is a unique, immutable identifier, mainly used as an object key that cannot clash with other keys.

```js
const auditId = Symbol('auditId');      // description is only for debugging
const other = Symbol('auditId');
auditId === other;                       // false: every Symbol() is unique

const claim = { id: 1001, [auditId]: 'A-77' };
claim[auditId];                          // 'A-77'
Object.keys(claim);                      // ['id']          symbol keys are hidden
JSON.stringify(claim);                   // '{"id":1001}'   and not serialised
Object.getOwnPropertySymbols(claim);     // [Symbol(auditId)]

// Global registry: same key returns the same symbol
Symbol.for('app.role') === Symbol.for('app.role');   // true
```

**Well-known symbols** let your objects hook into language features: `Symbol.iterator` (make an object work with `for...of`), `Symbol.toPrimitive` (custom coercion), `Symbol.asyncIterator`. See Iterators & Generators.

## 9. Dynamic Typing and Type Checking

A variable has no type; the **value** does. The same variable can hold different types over time, and functions accept anything.

```js
let value = 1002;        // number
value = 'CLM-1002';      // string
value = null;            // null

function total(claims) {           // nothing stops callers passing a string
  return claims.reduce((s, c) => s + c.amount, 0);
}
// total('oops');                  // TypeError: claims.reduce is not a function
```

**Checking types reliably**

| Want to know | Use | Why not |
| --- | --- | --- |
| Primitive type | `typeof v === 'string'` | |
| Is it an array? | `Array.isArray(v)` | `typeof [] === 'object'` |
| Is it `null`? | `v === null` | `typeof null === 'object'` |
| Null or undefined? | `v == null` | |
| Is it NaN? | `Number.isNaN(v)` | `NaN !== NaN`; global `isNaN` coerces |
| Is it a function? | `typeof v === 'function'` | |
| Instance of a class / built-in | `v instanceof Date`, `v instanceof ClaimError` | Fails across iframes/realms |
| Plain object? | `Object.prototype.toString.call(v) === '[object Object]'` | |
| Valid date? | `v instanceof Date && !Number.isNaN(v.getTime())` | `new Date('x')` is an invalid Date object |

```js
Array.isArray([1001, 1002]);     // true
Array.isArray('1001');           // false

const d = new Date('2025-09-02');
d instanceof Date;               // true
[] instanceof Array;             // true
[] instanceof Object;            // true  (arrays inherit from Object)
'x' instanceof String;           // false (primitive, not a String object)

Object.prototype.toString.call(null);        // '[object Null]'
Object.prototype.toString.call([]);          // '[object Array]'
Object.prototype.toString.call(new Map());   // '[object Map]'
```

**Guarding a function's input**

```js
function formatAmount(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new TypeError(`Expected a finite number, got ${amount}`);
  }
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);
}
formatAmount(45000);      // '₹45,000.00'
formatAmount('45000');    // TypeError: Expected a finite number, got 45000
```

**Coming from C#:** there is no compiler to stop wrong types. Teams use **TypeScript** (static types checked at build time, erased at run time), JSDoc type comments, linting and validation at boundaries (API responses, form input).

## 10. Practice

**1. typeof table.** What does each line print?

```js
console.log(typeof null);
console.log(typeof []);
console.log(typeof NaN);
console.log(typeof (() => 1));
console.log(typeof 5n);
console.log(typeof undefinedVariable);
```

```js
// → object
// → object
// → number
// → function
// → bigint
// → undefined
```

**2. Reference trap.** What does this print, and how do you fix it so `original` is not changed?

```js
const original = { id: 1007, status: 'Pending' };
const updated = original;
updated.status = 'Approved';
console.log(original.status);
```

```js
// → Approved  (same object)
const fixed = { ...original, status: 'Approved' };   // new object; original stays 'Pending'
```

**3. Approved display.** Write `approvedLabel(claim)` returning `'Not decided'` for `null`/`undefined`, otherwise the amount formatted in INR. Claim 1004 must show `₹0.00`.

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
function approvedLabel(claim) {
  return claim.approved == null ? 'Not decided' : inr.format(claim.approved);
}
approvedLabel({ id: 1002, approved: null });   // 'Not decided'
approvedLabel({ id: 1004, approved: 0 });      // '₹0.00'
```

**4. Safe number parse.** Write `toAmount(text)` that returns a number or throws for invalid input like `'45,000'` or `''`.

```js
function toAmount(text) {
  const n = Number(text);
  if (text.trim() === '' || Number.isNaN(n)) throw new Error(`Invalid amount: "${text}"`);
  return n;
}
toAmount('45000');     // 45000
toAmount('45,000');    // Error: Invalid amount: "45,000"
toAmount('');          // Error ('' would otherwise become 0)
```

**5. Type name.** Write `typeName(v)` that returns `'null'`, `'array'`, `'date'` or the `typeof` result.

```js
function typeName(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (v instanceof Date) return 'date';
  return typeof v;
}
typeName(null);            // 'null'
typeName([1]);             // 'array'
typeName(new Date());      // 'date'
typeName(1n);              // 'bigint'
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `const` by default, `let` when reassigning, no `var`. `let`/`const` are block-scoped and in the TDZ before their declaration.
- `const` prevents reassignment, not mutation; `Object.freeze` is shallow.
- 7 primitives (string, number, bigint, boolean, undefined, symbol, null) + object. Arrays and functions are objects.
- Primitives are immutable and copied by value; objects are shared by reference and `===` compares references.
- `typeof null === 'object'` (bug), `typeof []` is `'object'`, `typeof function` is `'function'`.
- `undefined` = not set (engine); `null` = intentionally empty (you). `x == null` catches both.
- `NaN !== NaN`; use `Number.isNaN`. All numbers are doubles; integers are exact only up to 2^53 - 1.
- BigInt for big integer IDs; can't mix with `number`; send big IDs as strings in JSON.
- Symbols are unique keys, hidden from `Object.keys` and JSON.

**Cheat sheet**

```js
const a = 1;  let b = 2;              // no var
const o = Object.freeze({ x: 1 });    // shallow read-only

typeof 'x' / 1 / 1n / true / undefined / Symbol() / null / {} / [] / (() => {})
// 'string' 'number' 'bigint' 'boolean' 'undefined' 'symbol' 'object' 'object' 'object' 'function'

Array.isArray(v);                     // arrays
v === null;                           // null only
v == null;                            // null or undefined
Number.isNaN(v);                      // NaN only (no coercion)
Number.isFinite(v); Number.isInteger(v); Number.isSafeInteger(v);
v instanceof Date;                    // class/built-in instances
Object.prototype.toString.call(v);    // '[object Type]'

const copy = { ...obj };              // shallow copy (new reference)
const deep = structuredClone(obj);    // deep copy
const id = BigInt('1234567890123456789');   // exact big integer
const key = Symbol('desc');           // unique property key
```

**Checklist**

- [ ] Fill in the `let`/`const`/`var` comparison table from memory
- [ ] Explain why `const` arrays can be pushed to
- [ ] List the 7 primitive types
- [ ] Predict `typeof` for null, arrays, functions, classes and NaN
- [ ] Draw the memory picture for two variables sharing one object
- [ ] Explain `null` vs `undefined` with the claim 1002 / 1004 example
- [ ] Check for NaN correctly and explain why `isNaN('abc')` is true
- [ ] Explain when BigInt is needed and why big IDs should be strings in JSON
- [ ] Check for arrays, dates and plain objects reliably

**Interview questions (short answers)**

1. **`let` vs `const` vs `var`?** `let`/`const` are block-scoped with a TDZ; `const` cannot be reassigned; `var` is function-scoped, hoisted as `undefined` and can be redeclared.
2. **Is a `const` object immutable?** No; the binding is constant but the object's properties can change. Use `Object.freeze` (shallow).
3. **What are the primitive types?** string, number, bigint, boolean, undefined, symbol, null.
4. **Why is `typeof null` `'object'`?** A bug in the original implementation (null's type tag matched objects), kept for backward compatibility.
5. **How do you check for an array?** `Array.isArray(value)`.
6. **`null` vs `undefined`?** `undefined` means not assigned or missing; `null` is an explicit empty value. Default parameters apply only for `undefined`.
7. **Why is `NaN === NaN` false?** IEEE 754 defines NaN as unequal to everything, including itself. Use `Number.isNaN` or `Object.is`.
8. **`isNaN` vs `Number.isNaN`?** Global `isNaN` coerces to a number first (`isNaN('abc')` is true); `Number.isNaN` is true only for the NaN value.
9. **Pass by value or by reference?** Always by value; for objects, the value is a reference, so functions can mutate the object but not rebind the caller's variable.
10. **Why is `{} === {}` false?** Objects are compared by reference, and these are two different objects.
11. **What is BigInt for?** Exact integers beyond 2^53 - 1, such as 64-bit IDs; it can't be mixed with `number` in arithmetic.
12. **What is the largest safe integer?** `Number.MAX_SAFE_INTEGER` = 9,007,199,254,740,991 (2^53 - 1).
13. **What is a Symbol?** A unique primitive used as a non-colliding property key; well-known symbols customise language behaviour.
14. **What is auto-boxing?** The engine wraps a primitive in a temporary object (`String`, `Number`) so you can call methods on it.
15. **`typeof` vs `instanceof`?** `typeof` returns the primitive type name as a string; `instanceof` checks whether an object's prototype chain includes a constructor's prototype.
