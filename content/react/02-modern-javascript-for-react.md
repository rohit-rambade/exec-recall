# Modern JavaScript for React

The JavaScript (ES2015+) features React code uses on every line: variables, arrow functions, destructuring, spread, modules, immutable array and object updates, closures, promises, async/await and fetch, with C# comparisons where they help.

## 1. let, const and Template Literals

**`const` by default, `let` when you must reassign, never `var`.**

```js
const apiUrl = 'https://localhost:7080';   // cannot be reassigned
let page = 1;                               // can be reassigned
page = 2;

const claim = { claimId: 1002, status: 'Pending' };
claim.status = 'Approved';   // allowed: const freezes the BINDING, not the object
// claim = {};               // TypeError: Assignment to constant variable
```

| Keyword | Scope | Reassign | Hoisting | Use |
| --- | --- | --- | --- | --- |
| `const` | Block | No | Temporal dead zone | Default |
| `let` | Block | Yes | Temporal dead zone | Counters, loop variables |
| `var` | Function | Yes | Hoisted as `undefined` | Legacy, avoid |

**C# note:** `const` here is like a `readonly` local reference, not C# `const` (compile-time constant).

**Template literals** (backticks) = C# interpolated strings.

```js
const name = 'Ravi Kumar';
const amount = 45000;
const msg = `Claim for ${name}: ${amount * 0.9} approved`;   // like $"Claim for {name}: ..."

const multi = `Line 1
Line 2`;                                                      // multi-line, like C# raw strings

const url = `${apiUrl}/api/claims?status=${encodeURIComponent('Pending')}&page=${page}`;
const cls = `badge badge-${claim.status.toLowerCase()}`;      // common in JSX className
```

## 2. Arrow Functions and `this`

```js
// Function declaration (hoisted)
function add(a, b) { return a + b; }

// Arrow functions (like C# lambdas)
const add2 = (a, b) => a + b;              // implicit return
const square = x => x * x;                 // single param: parentheses optional
const makeClaim = id => ({ claimId: id }); // return an object literal: wrap in ( )
const log = () => { console.log('hi'); };  // block body needs explicit return
```

**`this` difference**

| | Regular `function` | Arrow function |
| --- | --- | --- |
| `this` | Depends on how it is called (caller, `new`, `call/bind`) | Captured from surrounding scope (lexical) |
| `arguments` | Yes | No (use rest `...args`) |
| Can be used with `new` | Yes | No |

```js
const timer = {
  seconds: 0,
  startBroken() {
    setInterval(function () { this.seconds++; }, 1000);   // this = undefined/window: bug
  },
  start() {
    setInterval(() => { this.seconds++; }, 1000);         // this = timer: works
  },
};
```

**In React:** function components and hooks do not use `this` at all. Arrow functions are used everywhere for event handlers and callbacks: `onClick={() => approve(claim.claimId)}`. The `this` binding headaches (`this.handleClick = this.handleClick.bind(this)`) belonged to class components.

## 3. Destructuring

Pull values out of objects and arrays into variables. Used in every component signature and every `useState` call.

**Objects**

```js
const claim = { claimId: 1001, patientName: 'Ravi Kumar', amount: 45000, approvedAmount: 40000 };

const { claimId, amount } = claim;                  // by property name
const { patientName: name } = claim;                // rename -> name
const { status = 'Pending' } = claim;               // default if undefined
const { hospital: { name: hospitalName } = {} } = claim;   // nested with default
const { claimId: id, ...rest } = claim;             // rest: everything else

// In function parameters (this is how props are read)
function ClaimRow({ claim, onApprove, compact = false }) { /* ... */ }
```

**Arrays** (by position)

```js
const [first, second] = ['Pending', 'Approved'];
const [, , third = 'Rejected'] = ['Pending', 'Approved'];  // skip, default
const [head, ...tail] = [1001, 1002, 1003];                 // tail = [1002, 1003]

// useState returns an array, so you can name both parts
const [status, setStatus] = useState('All');

// Swap
let a = 1, b = 2;
[a, b] = [b, a];
```

**C# comparison:** array destructuring is like tuple deconstruction `var (x, y) = point;`; object destructuring is like positional records' `Deconstruct`, but by name.

## 4. Spread, Rest and Shorthand Properties

`...` means **spread** (expand) on the right-hand side and **rest** (collect) on the left or in parameters.

```js
// Spread arrays
const pending = [1002, 1007];
const all = [1001, ...pending, 1003];          // [1001, 1002, 1007, 1003]
const copy = [...pending];                      // shallow copy

// Spread objects (later keys win)
const updated = { ...claim, status: 'Approved', approvedAmount: 120000 };
const withDefaults = { page: 1, pageSize: 10, ...userFilters };

// Rest parameters (like C# params)
function sum(...nums) { return nums.reduce((t, n) => t + n, 0); }
sum(1, 2, 3);   // 6

// Passing props through
function Button({ variant, ...buttonProps }) {
  return <button className={variant} {...buttonProps} />;
}
```

**Shorthand properties and methods**

```js
const status = 'Pending';
const page = 1;
const query = { status, page };        // same as { status: status, page: page }

const key = 'sortBy';
const params = { [key]: 'claimDate' }; // computed property name -> { sortBy: 'claimDate' }

const api = {
  getClaims() { /* method shorthand */ },
};
```

## 5. Optional Chaining and Nullish Coalescing

Same operators as C#, with a JavaScript twist: `||` vs `??`.

```js
const city = claim.hospital?.address?.city;      // undefined instead of TypeError
const first = claims?.[0]?.patientName;          // optional index
user.onLogout?.();                               // call only if defined

const approved = claim.approvedAmount ?? 0;      // only null/undefined fall back
const bad = claim.approvedAmount || 'N/A';       // 0 also falls back: WRONG for claim 1004

let pageSize;
pageSize ??= 10;                                 // assign if null/undefined
```

| Operator | Falls back when left is | Example with `0` |
| --- | --- | --- |
| `a \|\| b` | Any falsy value (`0`, `''`, `false`, `NaN`, `null`, `undefined`) | `0 \|\| 10` gives `10` |
| `a ?? b` | Only `null` or `undefined` | `0 ?? 10` gives `0` |

For claim 1004 (Rejected, `approvedAmount: 0`), `??` correctly shows 0; `||` wrongly treats 0 as missing.

## 6. Modules: import and export

Each file is a module. Nothing is global unless exported.

```js
// lib/format.js
export function formatInr(amount) {               // named export
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(amount);
}
export const DATE_FORMAT = 'dd MMM yyyy';

// features/claims/ClaimsList.jsx
export default function ClaimsList() { /* ... */ }   // default export (one per file)
```

```js
import ClaimsList from './features/claims/ClaimsList';         // default: any name
import { formatInr, DATE_FORMAT } from './lib/format';           // named: exact names
import { formatInr as inr } from './lib/format';                 // rename
import * as format from './lib/format';                          // namespace: format.formatInr
import { useState, useEffect } from 'react';                     // from a package
import './ClaimsList.css';                                       // side effect only
const { ClaimDetails } = await import('./ClaimDetails');         // dynamic import (code splitting)

export { formatInr } from './format';                            // re-export (barrel index.js)
```

| | Default export | Named export |
| --- | --- | --- |
| Per file | One | Many |
| Import name | Anything | Must match (or `as`) |
| Refactoring/IDE | Weaker (names drift) | Stronger (rename tracked) |
| Common use | Page components, `React.lazy` targets | Utilities, hooks, types, most components |

**C# comparison:** a module is like a file-scoped namespace where only `export`ed members are `public`; `import` is a `using` that names exactly what you use.

## 7. Array Methods and Immutability

React compares state by **reference**. If you mutate an array in place, the reference does not change and React may not re-render. Always produce **new** arrays.

```js
const claims = [
  { claimId: 1001, patientName: 'Ravi Kumar', amount: 45000, status: 'Settled' },
  { claimId: 1002, patientName: 'Ravi Kumar', amount: 120000, status: 'Pending' },
  { claimId: 1003, patientName: 'Sunita Shah', amount: 30000, status: 'Approved' },
  { claimId: 1007, patientName: 'Kavya Nair', amount: 15000, status: 'Pending' },
];

const ids      = claims.map(c => c.claimId);                       // [1001, 1002, 1003, 1007]
const pending  = claims.filter(c => c.status === 'Pending');       // 1002, 1007
const total    = claims.reduce((sum, c) => sum + c.amount, 0);     // 210000
const c1003    = claims.find(c => c.claimId === 1003);             // object or undefined
const idx      = claims.findIndex(c => c.claimId === 1003);        // 2 or -1
const anyBig   = claims.some(c => c.amount > 100000);              // true
const allPos   = claims.every(c => c.amount > 0);                  // true
const hasId    = ids.includes(1002);                               // true
const byStatus = Object.groupBy(claims, c => c.status);            // { Settled: [...], Pending: [...] } (ES2024)
```

**Mutating vs non-mutating**

| Mutates (avoid on state) | Returns new array (use) |
| --- | --- |
| `push`, `unshift` | `[...arr, x]`, `[x, ...arr]` |
| `pop`, `shift`, `splice` | `filter`, `slice`, `toSpliced` (ES2023) |
| `arr[i] = x` | `map`, `with(i, x)` (ES2023) |
| `sort` | `toSorted` (ES2023) or `[...arr].sort()` |
| `reverse` | `toReversed` (ES2023) |

```js
// Add
const added = [...claims, newClaim];
// Remove
const removed = claims.filter(c => c.claimId !== 1007);
// Update one item
const approved = claims.map(c =>
  c.claimId === 1002 ? { ...c, status: 'Approved', approvedAmount: 120000 } : c);
// Replace by index
const replaced = claims.with(0, { ...claims[0], status: 'Settled' });
// Insert at index
const inserted = claims.toSpliced(1, 0, newClaim);
// Sort (amount desc) without touching the original
const sorted = claims.toSorted((a, b) => b.amount - a.amount);
const byName = claims.toSorted((a, b) => a.patientName.localeCompare(b.patientName));
```

**Sort gotcha:** default `sort()` compares as **strings**: `[10, 9, 100].sort()` gives `[10, 100, 9]`. Always pass a comparator for numbers.

## 8. Object Copy Patterns

```js
const claim = { claimId: 1002, amount: 120000, hospital: { name: 'Lifeline', city: 'Pune' } };

// Shallow copy: top level is new, nested objects are SHARED
const shallow = { ...claim };              // or Object.assign({}, claim)
shallow.hospital.city = 'Mumbai';          // also changes claim.hospital.city!

// Correct nested update: copy each level you change
const moved = { ...claim, hospital: { ...claim.hospital, city: 'Mumbai' } };

// Deep copy (built in; handles Dates, Maps, cycles; not functions or class instances)
const deep = structuredClone(claim);

// Old trick, loses Dates/undefined/functions: avoid
const deepOld = JSON.parse(JSON.stringify(claim));

// Remove a key immutably
const { hospital, ...withoutHospital } = claim;

// Freeze (shallow) for constants
const STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);

Object.keys(claim);     // ['claimId', 'amount', 'hospital']
Object.entries(claim);  // [['claimId', 1002], ...]
Object.fromEntries([['page', 1], ['pageSize', 10]]);   // { page: 1, pageSize: 10 }
```

**C# comparison:** `{ ...claim, status: 'Approved' }` is the JS equivalent of a record `with` expression: `claim with { Status = ClaimStatus.Approved }`. Both are shallow. Deeply nested updates get verbose; Redux Toolkit uses **Immer** so you can write "mutating" code safely (see the Redux Toolkit pages).

## 9. Truthy and Falsy Pitfalls in JSX

Falsy values: `false`, `0`, `-0`, `0n`, `''`, `null`, `undefined`, `NaN`. Everything else is truthy, including `[]`, `{}` and `'0'`.

```jsx
// BUG: when claims.length is 0, React renders "0" on the page
{claims.length && <ClaimsTable claims={claims} />}

// Fixes
{claims.length > 0 && <ClaimsTable claims={claims} />}
{!!claims.length && <ClaimsTable claims={claims} />}
{claims.length ? <ClaimsTable claims={claims} /> : <p>No claims found.</p>}

// BUG: approvedAmount 0 (claim 1004) is hidden
{claim.approvedAmount && <span>{formatInr(claim.approvedAmount)}</span>}
// Fix
{claim.approvedAmount != null && <span>{formatInr(claim.approvedAmount)}</span>}

// [] is truthy: this always renders
{claims && <ClaimsTable claims={claims} />}
```

React renders nothing for `false`, `null`, `undefined` and `true`, but it **does** render the numbers `0` and `NaN`.

**Equality:** always use `===` / `!==` (no type coercion). `== null` is the one accepted exception: it matches both `null` and `undefined`.

## 10. Closures

A closure is a function that remembers variables from the scope where it was created. Every event handler and hook callback in React is a closure.

```js
function makeCounter() {
  let count = 0;
  return () => ++count;      // remembers count
}
const next = makeCounter();
next(); next();              // 2

// In React: each render creates new closures over that render's values
function ClaimRow({ claim, onApprove }) {
  const handleClick = () => onApprove(claim.claimId);   // closes over claim
  return <button onClick={handleClick}>Approve</button>;
}
```

**Stale closure** (classic hooks bug): a callback created in an old render sees old state.

```jsx
const [count, setCount] = useState(0);
useEffect(() => {
  const id = setInterval(() => setCount(count + 1), 1000);  // count is always 0 here
  return () => clearInterval(id);
}, []);
// Fix: functional update reads the latest value
// setInterval(() => setCount(c => c + 1), 1000);
```

**C# comparison:** same as C# lambdas capturing locals (including the old `for` loop capture bug).

## 11. Promises, async/await and fetch

A **Promise** is a value that will arrive later; the JS equivalent of `Task<T>`.

```js
// Promise chaining
fetch('https://localhost:7080/api/claims/1002')
  .then(res => res.json())
  .then(claim => console.log(claim.patientName))
  .catch(err => console.error(err))
  .finally(() => console.log('done'));

// async/await (same idea as C#)
async function getClaim(id) {
  const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims/${id}`);
  if (!res.ok) {                                   // fetch does NOT throw on 404/500
    const problem = await res.json();              // ProblemDetails
    throw new Error(problem.title ?? `HTTP ${res.status}`);
  }
  return res.json();                               // Promise<Claim>
}

// POST with JSON
async function approveClaim(id, approvedAmount, token) {
  const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ approvedAmount }),
  });
  if (!res.ok) throw new Error(`Approve failed: ${res.status}`);
  return res.json();
}

// Parallel (like Task.WhenAll)
const [claims, hospitals] = await Promise.all([getClaims(), getHospitals()]);
// Promise.allSettled  -> wait for all, never rejects (like WhenAll + inspect each)
// Promise.race / any  -> first to settle / first to fulfil (like Task.WhenAny)

// Cancellation (like CancellationToken)
const controller = new AbortController();
fetch(url, { signal: controller.signal });
controller.abort();                                // rejects with AbortError
```

**fetch gotchas**

- Rejects only on network failure; check `res.ok` (status 200 to 299) yourself.
- Body is read once: `res.json()`, `res.text()` or `res.blob()`.
- Send JSON with `JSON.stringify` and the `Content-Type` header. Axios does both for you (see Fetching Data from APIs).

**C# async vs JS async**

| Concept | C# | JavaScript |
| --- | --- | --- |
| Future value | `Task<T>` | `Promise<T>` |
| Await | `await` | `await` |
| Async method | `async Task<T> M()` | `async function m()` (always returns a Promise) |
| Wait for all | `Task.WhenAll` | `Promise.all` |
| First done | `Task.WhenAny` | `Promise.race` / `Promise.any` |
| Cancel | `CancellationToken` | `AbortController` / `signal` |
| Threads | Thread pool, real parallelism | Single thread + event loop |
| Fire-and-forget errors | Unobserved task exception | Unhandled promise rejection |
| Already done | `Task.FromResult(x)` | `Promise.resolve(x)` |

**Event loop in one line:** JavaScript runs on one thread; `await` yields to the event loop, and the continuation runs later as a microtask. No `ConfigureAwait`, no locks.

## 12. JSON

```js
const json = JSON.stringify({ claimId: 1002, amount: 120000 });   // '{"claimId":1002,"amount":120000}'
const pretty = JSON.stringify(obj, null, 2);                       // indented
const obj = JSON.parse(json);                                      // back to an object

JSON.stringify({ d: new Date('2025-09-02') });   // dates become ISO strings
JSON.stringify({ a: undefined, f() {} });        // '{}': undefined and functions dropped
```

Dates come from the Claims API as strings (`"2025-09-02"`). They stay strings after `JSON.parse`; convert with `new Date(claim.claimDate)` only when formatting or comparing. ASP.NET Core serialises properties as **camelCase** by default, which is why the TS types use `claimId`, not `ClaimId`.

## 13. LINQ and Array Methods

| LINQ (C#) | JavaScript | Notes |
| --- | --- | --- |
| `Select` | `map` | |
| `Where` | `filter` | |
| `Aggregate` / `Sum` | `reduce` | No built-in `sum` |
| `FirstOrDefault(pred)` | `find` | Returns `undefined`, not `null` |
| `First(pred)` | `find` + throw if undefined | |
| `Any(pred)` | `some` | |
| `All(pred)` | `every` | |
| `Contains` | `includes` | |
| `OrderBy` / `OrderByDescending` | `toSorted((a,b) => ...)` | Comparator returns negative/0/positive |
| `GroupBy` | `Object.groupBy` / `Map.groupBy` (ES2024) or `reduce` | |
| `Skip(n).Take(m)` | `slice(n, n + m)` | |
| `SelectMany` | `flatMap` | |
| `Distinct` | `[...new Set(arr)]` | Primitives only |
| `Count(pred)` | `filter(pred).length` | |
| `ToDictionary` | `Object.fromEntries` / `new Map` | |
| `Reverse` | `toReversed` | |

**Key difference:** LINQ is **lazy** (deferred execution); JS array methods are **eager**: each call creates a new array immediately. Fine for UI-sized lists.

```js
// LINQ: claims.Where(c => c.Status == Pending).OrderByDescending(c => c.Amount).Select(c => c.ClaimId)
const pendingIds = claims
  .filter(c => c.status === 'Pending')
  .toSorted((a, b) => b.amount - a.amount)
  .map(c => c.claimId);                     // [1002, 1007]
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `const` by default, `let` when reassigning, never `var`.
- Arrow functions capture `this` lexically; function components never need `this`.
- Destructuring reads props and `useState` results; give defaults with `=`.
- Spread makes **shallow** copies; copy every nested level you change, or use `structuredClone` for a deep clone.
- Never mutate state: use `map`/`filter`/spread/`toSorted`/`with`/`toSpliced`.
- Use `??` for defaults when `0` or `''` are valid values; `||` treats them as missing.
- `{count && <X/>}` renders `0` when count is 0; use `count > 0 &&`.
- Always use `===`.
- `fetch` does not throw on HTTP errors; check `res.ok`.
- Promises are JS Tasks; `Promise.all` is `Task.WhenAll`; `AbortController` is the cancellation token.
- Named exports for most things; default exports for pages / lazy-loaded components.

**Cheat sheet**

```js
const { claimId, status = 'Pending', ...rest } = claim;          // object destructuring
const [first, ...others] = claims;                                 // array destructuring
const next = { ...claim, status: 'Approved' };                     // update object
const added = [...claims, newClaim];                               // add
const removed = claims.filter(c => c.claimId !== id);              // remove
const updated = claims.map(c => c.claimId === id ? { ...c, status } : c);  // update item
const sorted = claims.toSorted((a, b) => b.amount - a.amount);     // sort copy
const total = claims.reduce((s, c) => s + c.amount, 0);            // sum
const approved = claim.approvedAmount ?? 0;                        // nullish default
const city = claim.hospital?.city;                                 // optional chaining
const deep = structuredClone(claim);                               // deep copy

export function formatInr(n) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(n);
}

export async function getClaim(id, signal) {
  const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims/${id}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
```

**Checklist**

- [ ] Explain `const` vs `let` vs `var`
- [ ] Explain arrow functions and lexical `this`
- [ ] Destructure objects with rename, default and rest
- [ ] Add, remove, update and sort an array of claims immutably
- [ ] Do a nested object update without mutating
- [ ] Explain `??` vs `||` with the claim 1004 example
- [ ] Spot and fix the `0 &&` JSX bug
- [ ] Explain a stale closure and the functional update fix
- [ ] Write an async fetch with error handling and `AbortController`
- [ ] Map five LINQ operators to array methods

**Interview questions (short answers)**

1. **`let` vs `const` vs `var`?** `let`/`const` are block-scoped; `const` cannot be reassigned; `var` is function-scoped and hoisted. Use `const` by default.
2. **Does `const` make an object immutable?** No; it prevents reassigning the variable. Properties can still change (`Object.freeze` is shallow immutability).
3. **Arrow function vs regular function?** Arrows have lexical `this`, no `arguments`, cannot be constructors, and allow concise implicit returns.
4. **What is destructuring?** Syntax to unpack object properties or array items into variables, with renaming, defaults and rest.
5. **Spread vs rest?** Same `...` syntax: spread expands an iterable/object; rest collects remaining items or arguments.
6. **Shallow vs deep copy?** Shallow copies only the top level (nested objects shared); deep copies everything (`structuredClone`).
7. **Why immutability in React?** React detects changes by reference comparison; a mutated array keeps the same reference, so updates can be missed.
8. **`??` vs `||`?** `??` falls back only on `null`/`undefined`; `||` falls back on any falsy value, including `0` and `''`.
9. **Why does `{list.length && <X/>}` show 0?** `0 && ...` evaluates to `0`, and React renders numbers.
10. **What is a closure?** A function bundled with the variables of the scope it was created in.
11. **What is a stale closure in React?** A callback that captured state from an earlier render; fix with functional updates, correct dependency arrays or refs.
12. **Promise vs Task?** Both represent future results with `async/await`; JS runs on a single thread with an event loop, so there is no thread-pool parallelism.
13. **Does fetch throw on a 404?** No; it resolves. Check `response.ok` or `status`. It rejects only on network errors or abort.
14. **Named vs default export?** Named: many per file, imported by exact name. Default: one per file, imported under any name.
15. **`map` vs `forEach`?** `map` returns a new array (use in JSX); `forEach` returns `undefined` and is only for side effects.
