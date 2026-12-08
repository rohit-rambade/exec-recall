# Destructuring, Spread & Rest in Depth

Destructuring pulls values out of arrays and objects into variables; `...` either expands values (spread) or collects them (rest). This page covers every form, the copy and merge rules, the pitfalls, and how it all maps to C# deconstruction and `with` expressions.

## 1. The Big Picture

| Syntax | Where it appears | What it does |
| --- | --- | --- |
| `const [a, b] = arr` | Left of `=`, parameters, loop heads | Array destructuring (by **position**) |
| `const { a, b } = obj` | Left of `=`, parameters, loop heads | Object destructuring (by **property name**) |
| `[...arr]`, `{ ...obj }`, `f(...args)` | Right-hand side / call arguments | **Spread**: expand into individual items or properties |
| `const [a, ...rest] = arr`, `function f(...args)` | Left-hand side / parameter list | **Rest**: collect the remaining items into a new array or object |

Rule of thumb: `...` on the **receiving** side is rest (collect); `...` on the **giving** side is spread (expand).

The data used on this page:

```js
const claims = [
  { id: 1001, patient: 'Ravi Kumar',  hospital: 'City Care',   amount: 45000,  approved: 40000,  status: 'Settled' },
  { id: 1002, patient: 'Ravi Kumar',  hospital: 'Lifeline',    amount: 120000, approved: null,   status: 'Pending' },
  { id: 1003, patient: 'Sunita Shah', hospital: 'Lifeline',    amount: 30000,  approved: 30000,  status: 'Approved' },
  { id: 1004, patient: 'Sunita Shah', hospital: 'City Care',   amount: 85000,  approved: 0,      status: 'Rejected' },
  { id: 1005, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 250000, approved: 230000, status: 'Settled' },
  { id: 1006, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 60000,  approved: 60000,  status: 'Settled' },
  { id: 1007, patient: 'Kavya Nair',  hospital: 'City Care',   amount: 15000,  approved: null,   status: 'Pending' },
];
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
```

## 2. Array Destructuring

Array destructuring works on **any iterable** (arrays, strings, Maps, Sets, generators), matching by position.

**Basics, skipping and defaults**

```js
const statuses = ['Pending', 'Approved', 'Rejected', 'Settled'];

const [first, second] = statuses;          // first = 'Pending', second = 'Approved'
const [, , third] = statuses;              // skip with holes: third = 'Rejected'
const [a, b, c, d, e = 'Unknown'] = statuses;
console.log(e);                            // → 'Unknown' (index 4 is undefined, default used)

const [x = 1, y = x * 2] = [];             // defaults can refer to earlier variables
console.log(x, y);                         // → 1 2
```

Defaults are evaluated **lazily**, only when needed:

```js
function expensive() { console.log('called'); return 0; }
const [n = expensive()] = [5];             // nothing logged: n = 5
const [m = expensive()] = [];              // logs 'called': m = 0
```

**Rest element** (must be last, no trailing comma):

```js
const [head, ...tail] = claims.map(c => c.id);
console.log(head);   // → 1001
console.log(tail);   // → [1002, 1003, 1004, 1005, 1006, 1007]

const [only, ...none] = [42];
console.log(none);   // → [] (rest is always an array, never undefined)

// const [...init, last] = arr;           // SyntaxError: rest element must be last
```

**Swapping without a temp variable**

```js
let left = 1002, right = 1007;
[left, right] = [right, left];
console.log(left, right);  // → 1007 1002
```

If the previous line has no semicolon, a line starting with `[` joins onto it. Always end the previous statement with `;` (or start the line with `;`).

**Destructuring other iterables**

```js
const [initial] = 'Ravi';                           // 'R'
const [[firstKey, firstValue]] = new Map([['page', 1]]);   // 'page', 1
const [s1, s2] = new Set(['Pending', 'Pending', 'Settled']); // 'Pending', 'Settled'

// Regex results are arrays too
const [, year, month] = /(\d{4})-(\d{2})/.exec('2026-03-15');
console.log(year, month);   // → '2026' '03'
```

**Returning multiple values** (like returning a C# tuple):

```js
function splitByStatus(list) {
  const pending = list.filter(c => c.status === 'Pending');
  const rest = list.filter(c => c.status !== 'Pending');
  return [pending, rest];
}
const [pending, others] = splitByStatus(claims);
console.log(pending.length, others.length);   // → 2 5
```

Return an **array** when the order is obvious and callers rename freely (like `useState`); return an **object** when there are more than two values or the meaning is not obvious from position.

## 3. Object Destructuring

Object destructuring matches by **property name**; order does not matter. Missing properties give `undefined`.

**Basics, renaming, defaults**

```js
const claim = claims[1];   // 1002

const { id, status } = claim;                        // id = 1002, status = 'Pending'
const { patient: name } = claim;                     // rename: name = 'Ravi Kumar' (no 'patient' variable)
const { currency = 'INR' } = claim;                  // default: property missing
const { approved: approvedAmt = 0 } = claim;         // rename + default
console.log(approvedAmt);                            // → null (default NOT used: value is null, not undefined)
```

Read `{ patient: name }` as "take `patient`, put it in `name`". It is the opposite way round from an object literal, which trips people up.

**Nested destructuring**

```js
const detailed = {
  id: 1002,
  patient: { name: 'Ravi Kumar', policy: { number: 'POL-7781', insurer: 'SafeHealth' } },
  documents: ['bill.pdf', 'discharge.pdf'],
};

const {
  patient: { name: patientName, policy: { number: policyNo } },
  documents: [firstDoc],
} = detailed;

console.log(patientName, policyNo, firstDoc);  // → 'Ravi Kumar' 'POL-7781' 'bill.pdf'
// 'patient' and 'policy' are NOT variables here: they are only paths.
```

Nested destructuring of a missing parent throws. Give the parent a default:

```js
const { hospitalInfo: { city } = {} } = claim;   // city = undefined, no error
// const { hospitalInfo: { city } } = claim;     // TypeError: Cannot read properties of undefined
```

**Rest in objects** (collects remaining **own enumerable** properties into a new plain object):

```js
const { id: claimId, status: st, ...details } = claims[0];
console.log(details);
// → { patient: 'Ravi Kumar', hospital: 'City Care', amount: 45000, approved: 40000 }
```

This is the standard way to **remove a key immutably** ("omit"):

```js
const omit = (obj, key) => { const { [key]: _, ...rest } = obj; return rest; };
omit(claims[0], 'approved');   // all props except approved
```

**Computed keys**

```js
const field = 'hospital';
const { [field]: value } = claims[0];
console.log(value);   // → 'City Care'
```

A computed key must be renamed (there is no variable name to infer).

**Destructuring primitives**: primitives are boxed, so you can pull prototype members:

```js
const { length } = 'Kavya';      // 5
const { toFixed } = 42;          // the Number.prototype.toFixed function
```

**Assigning to existing variables** needs parentheses, because a line starting with `{` is a block:

```js
let total, count;
({ amount: total, id: count } = claims[0]);   // parentheses required
// { amount: total } = claims[0];             // SyntaxError
```

You can even destructure into properties or array slots:

```js
const summary = {};
({ id: summary.id, status: summary.status } = claims[2]);
console.log(summary);   // → { id: 1003, status: 'Approved' }
```

## 4. Destructuring in Function Parameters

Parameters are just patterns, so everything above works in a signature.

**Options objects with defaults**

```js
function fetchClaims({ status = 'All', page = 1, pageSize = 10, sortBy = 'id' } = {}) {
  const params = new URLSearchParams({ status, page, pageSize, sortBy });
  return fetch(`https://localhost:7080/api/claims?${params}`);
}

fetchClaims();                              // all defaults (the "= {}" prevents a TypeError)
fetchClaims({ status: 'Pending' });         // page 1, pageSize 10
fetchClaims({ page: 3, pageSize: 50 });     // order does not matter
```

Without the trailing `= {}`, calling `fetchClaims()` destructures `undefined` and throws `TypeError: Cannot destructure property 'status' of 'undefined'`.

**Why options objects beat long positional lists**

```js
// Hard to read: what is true? what is 20?
createReport('Pending', true, 20, false);

// Self-documenting and order-free
createReport({ status: 'Pending', includeRejected: true, pageSize: 20, csv: false });
```

**Defaults per field vs default for the whole object**

```js
function a({ page = 1 } = {}) { return page; }
function b({ page } = { page: 1 }) { return page; }

a({});          // → 1         (field default applies)
b({});          // → undefined (whole-object default skipped because {} was passed)
a();            // → 1
b();            // → 1
```

Prefer style `a`: defaults on each field plus `= {}`.

**Required options** with a throwing default:

```js
const required = name => { throw new Error(`${name} is required`); };

function approveClaim({ id = required('id'), amount = required('amount') }) {
  return fetch(`https://localhost:7080/api/claims/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amount }),
  });
}
approveClaim({ id: 1002 });   // Error: amount is required
```

**Destructuring in callbacks**

```js
const labels = claims.map(({ id, patient, amount }) => `${id} ${patient}: ${inr.format(amount)}`);
console.log(labels[0]);   // → '1001 Ravi Kumar: ₹45,000.00'

const pendingTotal = claims
  .filter(({ status }) => status === 'Pending')
  .reduce((sum, { amount }) => sum + amount, 0);
console.log(pendingTotal);   // → 135000
```

## 5. Destructuring in Loops

```js
// Entries of an object
const totals = { Settled: 355000, Pending: 135000, Approved: 30000, Rejected: 85000 };
for (const [status, total] of Object.entries(totals)) {
  console.log(`${status.padEnd(8)} ${inr.format(total)}`);
}
```

```text
Settled  ₹3,55,000.00
Pending  ₹1,35,000.00
Approved ₹30,000.00
Rejected ₹85,000.00
```

```js
// Maps iterate as [key, value] pairs
const byHospital = Map.groupBy(claims, c => c.hospital);   // ES2024
for (const [hospital, list] of byHospital) {
  console.log(hospital, list.length);
}
// → City Care 3 / Lifeline 2 / Apollo Plus 2

// Arrays with index
for (const [i, { id, status }] of claims.entries()) {
  if (i < 2) console.log(i, id, status);
}
// → 0 1001 Settled
// → 1 1002 Pending

// Objects in an array
for (const { patient, amount } of claims.slice(0, 2)) {
  console.log(patient, amount);
}
// → Ravi Kumar 45000
// → Ravi Kumar 120000
```

`Object.fromEntries` reverses `Object.entries`, which makes transform-a-whole-object pipelines easy:

```js
const inLakhs = Object.fromEntries(
  Object.entries(totals).map(([k, v]) => [k, v / 100000])
);
console.log(inLakhs);   // → { Settled: 3.55, Pending: 1.35, Approved: 0.3, Rejected: 0.85 }
```

## 6. Spread

**Arrays (any iterable)**

```js
const pendingIds = [1002, 1007];
const allIds = [1001, ...pendingIds, 1003];      // [1001, 1002, 1007, 1003]
const copy = [...pendingIds];                    // shallow copy
const chars = [...'1002'];                       // ['1', '0', '0', '2']
const unique = [...new Set(claims.map(c => c.patient))];
console.log(unique);   // → ['Ravi Kumar', 'Sunita Shah', 'Arjun Mehta', 'Kavya Nair']
const mapKeys = [...new Map([['a', 1]]).keys()]; // ['a']
```

Spreading a non-iterable into an array throws: `[...{ a: 1 }]` gives `TypeError: object is not iterable`. Spreading `null`/`undefined` into an array also throws.

**Function calls**

```js
const amounts = claims.map(c => c.amount);
Math.max(...amounts);           // → 250000
Math.min(...amounts);           // → 15000

const dateParts = [2026, 2, 15];
new Date(...dateParts);         // 15 March 2026 (month is 0-based)
```

For very large arrays (hundreds of thousands of items), spreading into a call can exceed the engine's argument limit (`RangeError`). Use `reduce` or a loop instead.

**Objects** (own enumerable properties, shallow):

```js
const base = { status: 'Pending', approved: null };
const draft = { ...base, id: 1008, patient: 'Neha Rao', amount: 22000 };

const maybe = { ...null, ...undefined, ...'hi' };
console.log(maybe);   // → { '0': 'h', '1': 'i' }  (null/undefined are ignored in object spread)
```

Object spread copies **own enumerable** properties only: no prototype methods, no getters as getters (it reads the getter and copies the value), no non-enumerable properties. Spreading a class instance gives a plain object that has lost its methods.

```js
class Claim { constructor(id) { this.id = id; } describe() { return `Claim ${this.id}`; } }
const copied = { ...new Claim(1001) };
console.log(copied);              // → { id: 1001 }
// copied.describe();             // TypeError: copied.describe is not a function
```

## 7. Rest Parameters

Rest parameters collect any number of arguments into a **real array** (unlike the old `arguments` object).

```js
function logClaims(label, ...ids) {
  console.log(label, ids.length, ids);
}
logClaims('Pending:', 1002, 1007);   // → Pending: 2 [1002, 1007]
logClaims('None:');                  // → None: 0 []

const sumAll = (...nums) => nums.reduce((t, n) => t + n, 0);
sumAll(...claims.map(c => c.amount));   // → 605000
```

| | `...rest` parameter | `arguments` |
| --- | --- | --- |
| Type | Real `Array` (has `map`, `filter`) | Array-like object |
| Arrow functions | Yes | No (arrows have no own `arguments`) |
| Contents | Only the unnamed extras | All arguments |
| Use today | Yes | Legacy code only |

Rules: only one rest parameter, it must be last, and it cannot have a default. `fn.length` does not count it: `((a, ...r) => {}).length` is `1`.

**Forwarding arguments** (wrappers, decorators, logging):

```js
function withLogging(fn) {
  return (...args) => {
    console.log(`calling ${fn.name}`, args);
    return fn(...args);
  };
}
const loggedSum = withLogging(sumAll);
loggedSum(1, 2);   // logs: calling sumAll [1, 2]  → 3
```

## 8. Copying and Merging Objects

**Order of precedence: later wins**

```js
const defaults = { page: 1, pageSize: 10, status: 'All' };
const saved    = { pageSize: 25 };
const fromUrl  = { status: 'Pending', page: 2 };

const query = { ...defaults, ...saved, ...fromUrl };
console.log(query);   // → { page: 2, pageSize: 25, status: 'Pending' }

// Put fixed values LAST to force them, FIRST to let callers override them
const forced    = { ...fromUrl, status: 'Settled' };   // status is always 'Settled'
const overridable = { status: 'Settled', ...fromUrl }; // status becomes 'Pending'
```

Key order in the result follows **first appearance**, while the value comes from the **last** write: `{ ...{ a: 1, b: 2 }, a: 3 }` is `{ a: 3, b: 2 }`.

**Watch out for `undefined` overwriting**: spread copies `undefined` values, so a missing filter can wipe a default.

```js
const userFilters = { pageSize: undefined };
const q = { ...defaults, ...userFilters };
console.log(q.pageSize);   // → undefined (not 10!)

// Fix: strip undefined first
const clean = Object.fromEntries(Object.entries(userFilters).filter(([, v]) => v !== undefined));
const q2 = { ...defaults, ...clean };   // pageSize: 10
```

**Conditional properties**

```js
const includeApproved = false;
const payload = {
  id: 1002,
  ...(includeApproved && { approved: 120000 }),   // spreading false adds nothing
};
console.log(payload);   // → { id: 1002 }
```

**`Object.assign` vs spread**

| | `{ ...a, ...b }` | `Object.assign(target, a, b)` |
| --- | --- | --- |
| Creates new object | Always | Only if `target` is `{}` |
| Mutates target | No | Yes |
| Triggers setters on target | No (defines properties) | Yes (assigns) |
| Typical use | Immutable updates | Mutating an existing object, e.g. `Object.assign(this, props)` |

**Shallow vs deep**

```js
const original = { id: 1002, meta: { tags: ['urgent'] } };
const shallow = { ...original };
shallow.meta.tags.push('review');
console.log(original.meta.tags);   // → ['urgent', 'review']  (shared nested array)

const deep = structuredClone(original);   // deep copy (no functions, no class prototypes)
deep.meta.tags.push('audit');
console.log(original.meta.tags);   // → ['urgent', 'review']  (unchanged)
```

**Immutable nested update**: copy every level on the path you change.

```js
const state = { filters: { status: 'All', hospital: { name: 'Lifeline', city: 'Pune' } } };
const next = {
  ...state,
  filters: {
    ...state.filters,
    hospital: { ...state.filters.hospital, city: 'Mumbai' },
  },
};
console.log(state.filters.hospital.city, next.filters.hospital.city);   // → Pune Mumbai
```

**Immutable array updates** with spread (the ES2023 `with`/`toSpliced`/`toSorted` methods are covered in Arrays & Array Methods):

```js
const added   = [...claims, { id: 1008, status: 'Pending' }];
const removed = claims.filter(c => c.id !== 1004);
const updated = claims.map(c => (c.id === 1007 ? { ...c, status: 'Approved', approved: 15000 } : c));
```

## 9. Pitfalls

**1. Destructuring `undefined` or `null` throws**

```js
const response = undefined;
// const { data } = response;          // TypeError: Cannot destructure property 'data' of 'response' as it is undefined.
const { data } = response ?? {};       // safe: data = undefined
const [firstClaim] = response ?? [];   // safe for arrays
```

**2. Defaults apply only for `undefined`, not `null`**

```js
const { approved = 0 } = claims[1];    // claim 1002: approved is null
console.log(approved);                 // → null

// Fix: use ?? after destructuring
const amountApproved = claims[1].approved ?? 0;   // 0
```

The same rule applies to parameter defaults: `f(null)` does **not** trigger `function f(x = 5)`.

**3. Spread and rest are shallow** (see section 8). Nested objects are shared.

**4. Object spread loses prototypes, getters and methods** (see section 6). Use `structuredClone` for plain data, or a class method like `clone()` for instances.

**5. `const { a } = obj` creates a snapshot**, not a live link. Later changes to `obj.a` are not seen in `a`.

```js
const c = { status: 'Pending' };
const { status: snap } = c;
c.status = 'Approved';
console.log(snap);   // → 'Pending'
```

**6. Destructuring methods loses `this`** (see The this Keyword).

```js
const counter = { n: 0, inc() { this.n++; } };
const { inc } = counter;
// inc();   // TypeError in strict mode: Cannot read properties of undefined (reading 'n')
```

**7. Over-destructuring hurts readability.** Three levels of nested patterns with renames and defaults in one signature is hard to review. Destructure one level, then destructure again in the body.

**8. Statement starting with `{` or `[`.** `({ a } = obj);` needs parentheses; `[a, b] = [b, a]` needs a semicolon on the previous line.

## 10. Coming from C#: Deconstruction and `with`

| JavaScript | C# |
| --- | --- |
| `const [a, b] = arr` | `var (a, b) = tuple;` (tuples or types with `Deconstruct`) |
| `const [, b] = arr` | `var (_, b) = tuple;` (discard) |
| `[a, b] = [b, a]` | `(a, b) = (b, a);` |
| `const { id, status } = claim` | No direct equivalent; positional `Deconstruct` only, or property patterns in `is`/`switch` |
| `const { id: claimId } = claim` | `if (claim is { Id: var claimId })` (property pattern) |
| Defaults `{ page = 1 }` | Optional parameters `int page = 1` |
| `{ ...claim, status: 'Approved' }` | `claim with { Status = "Approved" }` (non-destructive mutation of records) |
| `function f(...ids)` | `void F(params int[] ids)` (C# 13: `params` collections) |
| `f(...arr)` | Pass the array to a `params` parameter |
| `[...a, ...b]` | Collection expressions with spread: `[.. a, .. b]` (C# 12) |
| Shallow copy | `with` is also shallow (reference-type members are shared) |

```csharp
public record Claim(int Id, string Patient, decimal Amount, string Status);

var claim = new Claim(1002, "Ravi Kumar", 120000m, "Pending");
var (id, patient, _, status) = claim;                   // positional deconstruction
var approved = claim with { Status = "Approved" };      // non-destructive mutation
int[] all = [1001, .. pendingIds, 1003];                 // C# 12 collection spread
```

Key differences: C# deconstruction is **positional** and type-checked at compile time; JavaScript object destructuring is **by name** and checked only at run time (a typo just gives `undefined`). C# `with` works only on records/structs/anonymous types; JavaScript spread works on any object but returns a plain object, not an instance of the same class.

## 11. Practice

**1. Extract and default.** From `claims[3]` (1004) get `patient` as `name`, `approved` as `approvedAmt` defaulting to `-1`, and `notes` defaulting to `'none'`. What are the values?

```js
const { patient: name, approved: approvedAmt = -1, notes = 'none' } = claims[3];
console.log(name, approvedAmt, notes);   // → 'Sunita Shah' 0 'none'
// approved is 0 (not undefined), so the default is not used.
```

**2. Options object.** Write `formatClaim(claim, { currency = true, showStatus = false } = {})` returning e.g. `'1002 Ravi Kumar ₹1,20,000.00 (Pending)'`.

```js
function formatClaim({ id, patient, amount, status }, { currency = true, showStatus = false } = {}) {
  const amt = currency ? inr.format(amount) : String(amount);
  return `${id} ${patient} ${amt}${showStatus ? ` (${status})` : ''}`;
}
formatClaim(claims[1], { showStatus: true });   // → '1002 Ravi Kumar ₹1,20,000.00 (Pending)'
formatClaim(claims[1]);                          // → '1002 Ravi Kumar ₹1,20,000.00'
```

**3. Immutable approve.** Return a new claims array where 1002 is `'Approved'` with `approved: 100000`, without mutating the original.

```js
const approveIn = (list, id, amount) =>
  list.map(c => (c.id === id ? { ...c, status: 'Approved', approved: amount } : c));

const next = approveIn(claims, 1002, 100000);
console.log(claims[1].status, next[1].status);   // → Pending Approved
console.log(claims[0] === next[0]);              // → true (unchanged items are reused)
```

**4. Pick.** Write `pick(obj, ...keys)` using rest parameters and `Object.fromEntries`.

```js
const pick = (obj, ...keys) =>
  Object.fromEntries(keys.filter(k => k in obj).map(k => [k, obj[k]]));
pick(claims[0], 'id', 'status', 'missing');   // → { id: 1001, status: 'Settled' }
```

**5. Predict the output.**

```js
const [p = 'A', q = 'B'] = [null, undefined];
const { r = 1, ...s } = { r: undefined, t: 2, u: 3 };
console.log(p, q, r, s);
```

```text
null B 1 { t: 2, u: 3 }
```

`null` is a value so `p` keeps it; `undefined` triggers both defaults; `r` is excluded from the rest object.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Array destructuring is positional and works on any iterable; object destructuring is by name.
- `...` collects on the left (rest) and expands on the right (spread).
- Defaults apply only when the value is `undefined`; `null`, `0`, `''` and `false` are kept. Use `??` to also cover `null`.
- Destructuring `null` or `undefined` throws a `TypeError`; guard with `?? {}` / `?? []` or a parameter default `= {}`.
- Rest elements and rest parameters must be last; rest is always an array (or plain object), never `undefined`.
- Spread and rest copy are **shallow**; use `structuredClone` for deep copies of plain data.
- Object spread copies own enumerable properties only: no prototype, no methods from classes, getters become values.
- In merges, later properties win; place forced values last and defaults first.
- Spread copies `undefined` values, which can overwrite defaults.
- Assignment destructuring to existing variables needs `( ... );` when it starts with `{`.

**Cheat sheet**

```js
// Arrays
const [a, , c = 3, ...rest] = arr;          // skip, default, rest
[x, y] = [y, x];                             // swap
const [first] = list ?? [];                  // safe

// Objects
const { id, patient: name, notes = '', ...others } = claim;   // rename, default, rest
const { meta: { tags = [] } = {} } = claim;  // nested with safe default
const { [key]: value } = obj;                // computed key
({ a, b } = obj);                            // assign existing vars

// Parameters
function f({ page = 1, pageSize = 10 } = {}) {}
const g = (...args) => args.length;          // rest parameter

// Loops
for (const [k, v] of Object.entries(obj)) {}
for (const [i, item] of arr.entries()) {}

// Spread
const copy   = [...arr];
const merged = { ...defaults, ...overrides };       // later wins
const next   = { ...claim, status: 'Approved' };    // immutable update
const cond   = { ...(flag && { extra: 1 }) };       // conditional prop
Math.max(...nums);
const deep   = structuredClone(obj);
const { [k]: _, ...without } = obj;                 // omit key
```

**Checklist**

- [ ] Destructure arrays with skips, defaults, rest and swap two variables
- [ ] Destructure objects with renames, defaults, nested paths and computed keys
- [ ] Write a function taking an options object with per-field defaults and `= {}`
- [ ] Iterate `Object.entries` and a `Map` with `[key, value]` destructuring
- [ ] Merge defaults with overrides and explain which value wins
- [ ] Explain why defaults do not fire for `null`
- [ ] Demonstrate the shallow-copy bug and fix it with nested spread or `structuredClone`
- [ ] Remove a key immutably with object rest
- [ ] Compare JS spread with C# `with` expressions

**Interview questions (short answers)**

1. **What is the difference between spread and rest?** Same `...` syntax; spread expands an iterable or object into elements/properties, rest collects remaining elements/arguments/properties into an array or object.
2. **When does a destructuring default apply?** Only when the value is strictly `undefined` (missing or explicitly undefined), not for `null`.
3. **How do you swap two variables?** `[a, b] = [b, a];`
4. **What happens when you destructure `undefined`?** A `TypeError`. Guard with `obj ?? {}` or a parameter default `= {}`.
5. **Is `{ ...obj }` a deep copy?** No, shallow. Nested objects are shared; use `structuredClone` for a deep copy.
6. **In `{ ...a, ...b }`, which value wins on conflicts?** The later one (`b`).
7. **How do you remove a property without mutating?** `const { unwanted, ...rest } = obj;`
8. **Rest parameters vs `arguments`?** Rest is a real array, works in arrow functions and contains only the extra arguments; `arguments` is array-like and legacy.
9. **Can you spread an object into an array?** No, plain objects are not iterable; use `Object.values`/`Object.entries` first.
10. **Why wrap `({ a } = obj)` in parentheses?** A statement starting with `{` is parsed as a block, not an object pattern.
11. **What does object spread do to a class instance?** Produces a plain object with own enumerable fields only; methods on the prototype are lost.
12. **Why use an options object instead of positional parameters?** Self-documenting calls, any order, easy defaults, and adding options doesn't break callers.
13. **Does `Math.max(...arr)` have limits?** Yes, very large arrays can exceed the maximum argument count; use `reduce` instead.
14. **C# equivalent of `{ ...claim, status: 'Approved' }`?** A record `with` expression: `claim with { Status = "Approved" }`.
