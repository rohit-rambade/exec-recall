# Control Flow & Loops

Making decisions and repeating work: `if`/`else`, the ternary operator, `switch` and its pitfalls, lookup objects instead of `switch`, every loop form (`for`, `while`, `do...while`, `for...of`, `for...in`, `forEach`), `break`/`continue`/labels, guard clauses and common loop bugs.

The examples use the claims array:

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
```

## 1. `if` / `else`

```js
function riskBand(amount) {
  if (amount >= 200000) {
    return 'High';
  } else if (amount >= 50000) {
    return 'Medium';
  } else {
    return 'Low';
  }
}
riskBand(250000);   // 'High'
riskBand(85000);    // 'Medium'
riskBand(15000);    // 'Low'
```

**Points**

- The condition is converted to a boolean using truthy/falsy rules (Operators & Type Coercion). `if (claims.length)` works, but `if (claims.length > 0)` is clearer.
- Always use braces, even for one line. Without them, only the next statement belongs to the `if`.
- There is no `elif`; `else if` is just an `else` whose body is another `if`.

```js
// Bug without braces
if (claim.status === 'Pending')
  notifyReviewer(claim);
  markSeen(claim);          // ALWAYS runs: indentation means nothing
```

**Coming from C#:** same syntax, but C# requires a `bool`; JS accepts any value. `if (count = 0)` compiles in JS (assigns 0, falsy) and is a classic typo; ESLint `no-cond-assign` catches it.

## 2. The Ternary Operator

`condition ? valueIfTrue : valueIfFalse` is an **expression**, so it produces a value.

```js
const label = claim.approved == null ? 'Not decided' : `₹${claim.approved}`;
const badge = `badge-${claim.status === 'Rejected' ? 'danger' : 'ok'}`;
```

Nested ternaries can be readable when formatted as a chain, but stop at two or three levels:

```js
const band =
  amount >= 200000 ? 'High'
  : amount >= 50000 ? 'Medium'
  : 'Low';
```

Don't use a ternary just for side effects (`ok ? save() : warn()`); use `if`.

## 3. `switch`

```js
function statusColor(status) {
  switch (status) {
    case 'Pending':
      return 'orange';
    case 'Approved':
    case 'Settled':              // grouped cases: intentional fall-through
      return 'green';
    case 'Rejected':
      return 'red';
    default:
      return 'grey';
  }
}
```

### `switch` uses strict comparison (`===`)

```js
const code = '1';            // e.g. from a query string
switch (code) {
  case 1:
    console.log('number one');
    break;
  default:
    console.log('no match'); // → no match   ('1' !== 1)
}
```

### Fall-through

Without `break` (or `return`/`throw`), execution continues into the next case.

```js
const status = 'Pending';
switch (status) {
  case 'Pending':
    console.log('needs review');
  case 'Approved':
    console.log('awaiting payment');
  default:
    console.log('done');
}
// → needs review
// → awaiting payment
// → done
```

C# forbids this (every non-empty section must end with `break`/`return`/`goto`); JS allows it silently. ESLint `no-fallthrough` flags it unless you comment `// falls through`.

### Block scope in cases

All cases share one block, so `let`/`const` with the same name in two cases is a `SyntaxError`. Wrap case bodies in braces:

```js
switch (action) {
  case 'approve': {
    const msg = 'Approved';
    log(msg);
    break;
  }
  case 'reject': {
    const msg = 'Rejected';     // fine: separate block
    log(msg);
    break;
  }
}
```

### The `switch (true)` pattern

For range checks, `switch (true)` runs the first case whose expression is `true`:

```js
function riskBand(amount) {
  switch (true) {
    case amount >= 200000: return 'High';
    case amount >= 50000:  return 'Medium';
    default:               return 'Low';
  }
}
```

It works, but many teams consider an `if`/`else if` chain clearer. Know it for reading other people's code.

**Coming from C#:** there is no pattern-matching `switch` expression in JS (no `x switch { > 100 => ... }`). Use `if` chains, ternaries or lookup tables.

## 4. Lookup Objects Instead of `switch`

When a `switch` only maps a value to another value (or to a function), an object or `Map` is shorter and data-driven.

```js
const STATUS_COLORS = {
  Pending: 'orange',
  Approved: 'green',
  Settled: 'green',
  Rejected: 'red',
};
const color = STATUS_COLORS[claim.status] ?? 'grey';   // default case
```

**Mapping to behaviour**

```js
const handlers = {
  approve: (c) => ({ ...c, status: 'Approved', approved: c.amount }),
  reject:  (c) => ({ ...c, status: 'Rejected', approved: 0 }),
  settle:  (c) => ({ ...c, status: 'Settled' }),
};

function apply(action, claim) {
  const handler = handlers[action];
  if (!handler) throw new Error(`Unknown action: ${action}`);
  return handler(claim);
}
apply('reject', claims[1]);   // { id: 1002, ..., approved: 0, status: 'Rejected' }
```

**Gotcha:** plain objects inherit keys like `toString` and `constructor`. `handlers['toString']` returns a function. For user-controlled keys, use `Object.hasOwn(handlers, action)`, an object created with `Object.create(null)`, or a `Map`.

```js
const LIMITS = new Map([
  ['City Care', 100000],
  ['Lifeline', 150000],
  ['Apollo Plus', 300000],
]);
LIMITS.get('Lifeline');         // 150000
LIMITS.get('toString');         // undefined (no inherited keys)
```

## 5. `for`, `while`, `do...while`

### Classic `for`

```js
for (let i = 0; i < claims.length; i++) {
  console.log(i, claims[i].id);
}
// Backwards (useful when removing items by index)
for (let i = claims.length - 1; i >= 0; i--) { /* ... */ }
```

Use it when you need the index, a custom step, or to iterate two indexes at once. Always declare the counter with `let` (see section 10 and Scope, Hoisting & the Temporal Dead Zone for the `var` bug).

### `while`

Repeat while a condition is true; good when you don't know the number of iterations.

```js
// Fetch pages until the API returns an empty page
let page = 1;
let batch;
while ((batch = await getClaimsPage(page)).length > 0) {
  process(batch);
  page++;
}
```

### `do...while`

Body runs **at least once**, then the condition is checked.

```js
let attempt = 0;
let ok;
do {
  attempt++;
  ok = await trySave();
} while (!ok && attempt < 3);
```

**Infinite loops** freeze the browser tab (the single thread never gets back to the event loop). Make sure something in the body moves toward the exit condition.

## 6. `for...of` vs `for...in`

### `for...of` (ES2015): iterate **values** of an iterable

Works with arrays, strings, `Map`, `Set`, `arguments`, `NodeList`, generators, and anything with `Symbol.iterator`.

```js
for (const claim of claims) {
  console.log(claim.id);           // 1001, 1002, ...
}

// Need the index too? Use entries()
for (const [i, claim] of claims.entries()) {
  console.log(i, claim.patient);
}

// Strings: iterates characters (Unicode code points, so emojis stay whole)
for (const ch of 'INR') console.log(ch);   // I, N, R

// Map: [key, value] pairs
const limits = new Map([['City Care', 100000], ['Lifeline', 150000]]);
for (const [hospital, limit] of limits) {
  console.log(`${hospital}: ${limit}`);
}
// → City Care: 100000
// → Lifeline: 150000

// Set
for (const status of new Set(claims.map(c => c.status))) console.log(status);
// → Settled, Pending, Approved, Rejected (insertion order)
```

Plain objects are **not** iterable: `for (const x of { a: 1 })` throws `TypeError: {} is not iterable`. Use `Object.keys/values/entries`:

```js
const totals = { Settled: 355000, Pending: 135000 };
for (const [status, total] of Object.entries(totals)) {
  console.log(status, total);
}
```

### `for...in`: iterate **enumerable string keys** of an object

```js
const claim = { id: 1001, patient: 'Ravi Kumar', status: 'Settled' };
for (const key in claim) {
  console.log(key, claim[key]);
}
// → id 1001
// → patient Ravi Kumar
// → status Settled
```

**Why not `for...in` on arrays**

```js
const ids = [1001, 1002];
ids.note = 'test';                       // arrays are objects; extra props are possible

for (const i in ids) console.log(i, typeof i);
// → 0 string
// → 1 string
// → note string                         extra property included

for (const id of ids) console.log(id);
// → 1001
// → 1002                                values only
```

1. Keys are **strings** (`'0'`, not `0`), so `i + 1` gives `'01'`.
2. It includes **extra and inherited enumerable properties** (from the prototype chain, e.g. if a library patched `Array.prototype`).
3. It is designed for objects, not ordered collections.

| | `for...of` | `for...in` |
| --- | --- | --- |
| Gives | Values | Keys (strings) |
| Works on | Iterables (arrays, strings, Map, Set) | Any object |
| Plain objects | No (`TypeError`) | Yes |
| Inherited properties | n/a | Included (enumerable ones) |
| Use for | Arrays and collections | Rarely; prefer `Object.keys/entries` |
| C# equivalent | `foreach` | Reflection over properties |

**Order of object keys:** integer-like keys first in ascending order, then string keys in insertion order, then symbols (skipped by `for...in`).

## 7. `forEach` vs `for...of`

```js
claims.forEach((claim, index) => {
  console.log(index, claim.id);
});
```

| | `forEach` | `for...of` |
| --- | --- | --- |
| `break` / early exit | Not possible (`return` only skips to the next item) | `break`, `return` from enclosing function |
| `continue` | `return` inside the callback | `continue` |
| `await` inside | Does **not** wait: all callbacks start, `forEach` returns immediately | Waits for each in sequence |
| Index | Second callback argument | `arr.entries()` |
| Works on | Arrays, Map, Set, NodeList | Any iterable |
| Returns | `undefined` | n/a (statement) |
| Style | Functional chains | Plain loops, async, early exit |

**The `await` trap**

```js
// BUG: forEach doesn't wait. "All approved" prints before any request finishes,
// and errors become unhandled rejections.
claims.forEach(async (c) => {
  await approveClaim(c.id);
});
console.log('All approved');

// Sequential: one at a time
for (const c of pending) {
  await approveClaim(c.id);
}

// Parallel: all at once, then wait
await Promise.all(pending.map(c => approveClaim(c.id)));
```

**Can't break out of `forEach`**

```js
// Find the first claim over 1 lakh: forEach keeps going after the match
let found;
claims.forEach(c => { if (!found && c.amount > 100000) found = c; });

// Better
const first = claims.find(c => c.amount > 100000);   // stops at the match: 1002
// or
for (const c of claims) {
  if (c.amount > 100000) { console.log(c.id); break; }  // → 1002
}
```

`some` and `every` also stop early: `claims.some(c => c.status === 'Rejected')`.

## 8. `break`, `continue` and Labels

```js
for (const c of claims) {
  if (c.status !== 'Pending') continue;   // skip to the next claim
  if (c.amount > 100000) {
    console.log('Escalate', c.id);        // → Escalate 1002
    break;                                // leave the loop entirely
  }
}
```

**Labels** let `break`/`continue` target an outer loop. Use rarely; extracting a function with `return` is usually cleaner.

```js
const batches = [[1001, 1002], [1003, 9999, 1004], [1005]];

outer: for (const batch of batches) {
  for (const id of batch) {
    if (id === 9999) {
      console.log('Invalid id found, stopping all batches');
      break outer;                 // exits both loops
    }
    console.log('processing', id);
  }
}
// → processing 1001
// → processing 1002
// → processing 1003
// → Invalid id found, stopping all batches
```

`continue outer;` would skip to the next batch instead.

## 9. Early Returns and Guard Clauses

Handle invalid or special cases first and `return`; the main logic stays un-nested.

```js
// Nested
function approve(claim, amount) {
  if (claim) {
    if (claim.status === 'Pending') {
      if (amount <= claim.amount) {
        return { ...claim, status: 'Approved', approved: amount };
      } else {
        throw new Error('Amount exceeds claim');
      }
    } else {
      throw new Error('Only pending claims can be approved');
    }
  } else {
    throw new Error('Claim required');
  }
}

// Guard clauses
function approve(claim, amount) {
  if (!claim) throw new Error('Claim required');
  if (claim.status !== 'Pending') throw new Error('Only pending claims can be approved');
  if (amount > claim.amount) throw new Error('Amount exceeds claim');

  return { ...claim, status: 'Approved', approved: amount };
}
```

Same idea in loops: `continue` early for items you skip.

## 10. Iterating the Claims: Counting Statuses

Four ways to count claims per status. All produce `{ Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }`.

```js
// 1. for...of with an object
const counts = {};
for (const { status } of claims) {
  counts[status] = (counts[status] ?? 0) + 1;
}
console.log(counts);
// → { Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }

// 2. Map (safe for any key, keeps insertion order)
const countMap = new Map();
for (const c of claims) {
  countMap.set(c.status, (countMap.get(c.status) ?? 0) + 1);
}
console.log(countMap.get('Settled'));   // → 3

// 3. reduce
const viaReduce = claims.reduce((acc, c) => {
  acc[c.status] = (acc[c.status] ?? 0) + 1;
  return acc;
}, {});

// 4. Object.groupBy (ES2024), then lengths
const grouped = Object.groupBy(claims, c => c.status);
const viaGroupBy = Object.fromEntries(
  Object.entries(grouped).map(([status, list]) => [status, list.length]),
);
```

**Totals per status with a classic loop**

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const totals = {};
for (let i = 0; i < claims.length; i++) {
  const { status, amount } = claims[i];
  totals[status] = (totals[status] ?? 0) + amount;
}
for (const [status, total] of Object.entries(totals)) {
  console.log(`${status.padEnd(9)} ${inr.format(total)}`);
}
```

```text
Settled   ₹3,55,000.00
Pending   ₹1,35,000.00
Approved  ₹30,000.00
Rejected  ₹85,000.00
```

(Settled = 45000 + 250000 + 60000 = 355000; Pending = 120000 + 15000 = 135000.)

## 11. Common Bugs

| Bug | Example | Fix |
| --- | --- | --- |
| Off-by-one | `for (let i = 0; i <= arr.length; i++)` reads `arr[arr.length]` → `undefined` | `i < arr.length` |
| `var` counter captured by callbacks | `for (var i...) setTimeout(() => log(i))` logs the final value | `let i` |
| Modifying an array while looping forward | `splice` inside `for` skips the next item | Loop backwards, or `filter` into a new array |
| `for...in` on arrays | String indexes, extra keys | `for...of` |
| `await` in `forEach` | Doesn't wait | `for...of` or `Promise.all` |
| Missing `break` in `switch` | Falls through | `break`/`return`, or lookup object |
| Assignment in condition | `if (status = 'Pending')` always truthy | `===` |
| Infinite `while` | Counter never updated | Update the variable; add a max-iterations guard |
| Comparing floats in loop condition | `for (let x = 0; x !== 1; x += 0.1)` never ends | Use `<` or integers |
| Truthiness hides 0 | `if (c.approved)` skips claim 1004 | `c.approved != null` |

**Removing while iterating**

```js
const ids = [1002, 1007, 1003];
for (let i = 0; i < ids.length; i++) {
  if (ids[i] === 1002 || ids[i] === 1007) ids.splice(i, 1);   // BUG
}
console.log(ids);   // → [ 1007, 1003 ]   1007 was skipped after 1002 was removed

const kept = [1002, 1007, 1003].filter(id => id !== 1002 && id !== 1007);
console.log(kept);  // → [ 1003 ]
```

## 12. Practice

**1. FizzBuzz on IDs.** For ids 1001 to 1015, print `Fizz` for multiples of 3, `Buzz` for multiples of 5, `FizzBuzz` for both, else the id.

```js
for (let id = 1001; id <= 1015; id++) {
  const out = (id % 3 === 0 ? 'Fizz' : '') + (id % 5 === 0 ? 'Buzz' : '');
  console.log(out || id);
}
// 1001, Fizz (1002), 1003, 1004, FizzBuzz (1005), Fizz (1008), Buzz (1010),
// Fizz (1011), Fizz (1014), Buzz (1015); other ids print as numbers
```

**2. First large pending claim.** Find the first pending claim over ₹1,00,000 with a loop that stops at the match.

```js
let match = null;
for (const c of claims) {
  if (c.status === 'Pending' && c.amount > 100000) {
    match = c;
    break;
  }
}
console.log(match?.id);   // → 1002
```

**3. Replace a switch.** Rewrite with a lookup table, defaulting to `'Unknown'`.

```js
function label(code) {
  switch (code) {
    case 'P': return 'Pending';
    case 'A': return 'Approved';
    case 'R': return 'Rejected';
    case 'S': return 'Settled';
    default: return 'Unknown';
  }
}
```

```js
const LABELS = { P: 'Pending', A: 'Approved', R: 'Rejected', S: 'Settled' };
const label = code => (Object.hasOwn(LABELS, code) ? LABELS[code] : 'Unknown');
label('A');          // 'Approved'
label('toString');   // 'Unknown' (hasOwn ignores inherited keys)
```

**4. Claims per patient.** Using `for...of` and a `Map`, count claims per patient.

```js
const perPatient = new Map();
for (const { patient } of claims) {
  perPatient.set(patient, (perPatient.get(patient) ?? 0) + 1);
}
for (const [name, n] of perPatient) console.log(name, n);
// → Ravi Kumar 2
// → Sunita Shah 2
// → Arjun Mehta 2
// → Kavya Nair 1
```

**5. Predict the output.**

```js
for (const i in ['a', 'b']) console.log(i + 1);
```

```js
// → 01
// → 11      (for...in keys are strings, so + concatenates)
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Conditions use truthy/falsy rules; prefer explicit comparisons (`length > 0`, `!= null`).
- Always use braces with `if`/loops.
- `switch` compares with `===` and falls through without `break`; wrap case bodies in `{}` when declaring variables.
- Lookup objects or `Map`s replace value-mapping `switch`es; guard against inherited keys.
- `for...of` for values of iterables; `for...in` for object keys (not arrays); `Object.entries` for key/value pairs.
- `forEach` can't `break` and doesn't wait for `await`; use `for...of`, `find`, `some` or `Promise.all`.
- Labels let `break`/`continue` target an outer loop.
- Guard clauses keep code flat.
- Don't `splice` while looping forward; use `filter`.

**Cheat sheet**

```js
if (a) {} else if (b) {} else {}
const v = cond ? x : y;
switch (s) { case 'A': case 'B': doX(); break; default: doY(); }
const color = MAP[status] ?? 'grey';                 // lookup instead of switch

for (let i = 0; i < arr.length; i++) {}
while (cond) {}
do {} while (cond);
for (const item of arr) {}                           // values
for (const [i, item] of arr.entries()) {}            // index + value
for (const [k, v] of Object.entries(obj)) {}         // object pairs
for (const [k, v] of map) {}                         // Map
for (const key in obj) {}                            // object keys (strings)
arr.forEach((item, i) => {});                        // no break, no await
outer: for (...) { for (...) { break outer; } }      // labels

counts[k] = (counts[k] ?? 0) + 1;                    // counting idiom
for (const c of items) await save(c);                // sequential async
await Promise.all(items.map(save));                  // parallel async
```

**Checklist**

- [ ] Write an `if`/`else if` chain and the equivalent ternary chain
- [ ] Explain strict comparison and fall-through in `switch`
- [ ] Use `switch (true)` and explain why `if` is often clearer
- [ ] Replace a `switch` with a lookup object safely
- [ ] Explain `for...of` vs `for...in` and why `for...in` is bad for arrays
- [ ] Explain why `forEach` + `async` doesn't wait
- [ ] Use a label to break out of nested loops
- [ ] Refactor nested `if`s into guard clauses
- [ ] Count claims per status in two different ways

**Interview questions (short answers)**

1. **`for...of` vs `for...in`?** `for...of` iterates values of an iterable; `for...in` iterates enumerable string keys of an object, including inherited ones.
2. **Why avoid `for...in` on arrays?** Keys are strings, it includes extra and inherited enumerable properties, and it's meant for objects.
3. **Can you `break` out of `forEach`?** No. Use `for...of`, `some`/`every`/`find`, or throw (not recommended).
4. **Does `await` inside `forEach` wait?** No; `forEach` ignores returned promises. Use `for...of` for sequential or `Promise.all` for parallel.
5. **What comparison does `switch` use?** Strict equality (`===`).
6. **What is fall-through?** Without `break`/`return`, execution continues into the next `case`.
7. **What is the `switch (true)` pattern?** Using boolean expressions as cases so the first true case runs; an alternative to `if`/`else if` for ranges.
8. **Why use a lookup object instead of `switch`?** Less code, data-driven, easy to extend; watch for inherited keys (`Object.hasOwn` or `Map`).
9. **Are plain objects iterable?** No; iterate `Object.keys/values/entries(obj)`.
10. **`while` vs `do...while`?** `do...while` runs the body at least once before checking the condition.
11. **What are labels?** Names on loops so `break label`/`continue label` can target an outer loop.
12. **What is a guard clause?** An early `return`/`throw` for invalid cases at the top of a function to avoid nesting.
13. **What does `continue` do?** Skips the rest of the current iteration and moves to the next one.
14. **How do you get the index in `for...of`?** `for (const [i, item] of arr.entries())`.
