# Arrays & Array Methods

Arrays are the workhorse of JavaScript data handling. This page covers creating arrays, which methods mutate and which return new arrays, the full set of iteration methods with claims examples, sorting correctly, the ES2023 immutable methods, grouping (ES2024), readability and performance, and a LINQ-to-array-methods map for C# developers.

All examples use this data:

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

## 1. What a JavaScript Array Is

A JS array is an **ordered, dynamically sized, zero-indexed list that can hold mixed types**. Under the hood it is an object with integer-like keys and a magic `length` property; engines optimise it into a real contiguous array when you use it like one.

```js
const mixed = [1, 'two', { three: 3 }, [4], null];   // allowed (but avoid in practice)
typeof [];                 // → 'object'
Array.isArray([]);         // → true   (the correct check)
const arr = [10, 20, 30];
arr[5] = 60;               // no IndexOutOfRangeException: creates holes
arr.length;                // → 6
arr;                       // → [10, 20, 30, <2 empty items>, 60]
arr[99];                   // → undefined (no exception)
arr.length = 2;            // truncates!
arr;                       // → [10, 20]
```

**Coming from C#:** a JS array is closer to `List<object>` than to `T[]`: it grows, shrinks and does no bounds checking. For typed numeric buffers there are typed arrays (`Float64Array`, `Uint8Array`), which are fixed-length like C# arrays.

## 2. Creating Arrays

```js
const a = [1, 2, 3];                              // literal: use this by default
const ids = Array.from({ length: 5 }, (_, i) => 1001 + i);   // → [1001, 1002, 1003, 1004, 1005]
const zeros = Array(3).fill(0);                   // → [0, 0, 0]
const chars = Array.from('abc');                  // → ['a', 'b', 'c']   (any iterable)
const unique = Array.from(new Set([1, 1, 2]));    // → [1, 2]
const one = Array.of(7);                          // → [7]
const seven = Array(7);                           // → length 7, all holes (the Array(n) trap)
const copy = [...a];                              // shallow copy
```

**Traps**

```js
new Array(3).map(() => 1);         // → [ <3 empty items> ]   map skips holes
[...Array(3)].map((_, i) => i);    // → [0, 1, 2]             spread turns holes into undefined
Array.from({ length: 3 }, (_, i) => i);   // → [0, 1, 2]      clearest

// fill with an object shares ONE reference
const grid = Array(2).fill([]);
grid[0].push('x');
grid;                               // → [['x'], ['x']]  (same array twice)
const grid2 = Array.from({ length: 2 }, () => []);   // separate arrays
```

## 3. Mutating vs Non-Mutating Methods

Knowing which methods change the original array is essential, especially in React and Redux where state must never be mutated.

| Mutates the original | Returns a new array / value (original untouched) |
| --- | --- |
| `push`, `pop` | `concat`, `[...arr, x]` |
| `unshift`, `shift` | `slice` |
| `splice` | `toSpliced` (ES2023) |
| `sort` | `toSorted` (ES2023) |
| `reverse` | `toReversed` (ES2023) |
| `arr[i] = x` | `with(i, x)` (ES2023) |
| `fill`, `copyWithin` | `map`, `filter`, `flat`, `flatMap` |
| `length = n` | `reduce`, `find`, `some`, `every`, `includes`, `join` |

```js
const nums = [1, 2, 3, 4, 5];
nums.slice(1, 3);            // → [2, 3]          nums unchanged
nums.splice(1, 2);           // → [2, 3]          nums is now [1, 4, 5]
[3, 1, 2].push(4);           // → 4               push returns the NEW LENGTH, not the array
[1, 2].concat([3], [4, [5]]);   // → [1, 2, 3, 4, [5]]   (flattens one level of arguments)
```

## 4. Iteration Methods

### map: transform each item

```js
const ids = claims.map(c => c.id);                     // → [1001, 1002, ..., 1007]
const rows = claims.map(c => ({ id: c.id, label: `${c.patient} (${c.status})` }));
// Note the parentheses around an object literal returned from an arrow function
```

### filter: keep matching items

```js
const pending = claims.filter(c => c.status === 'Pending');
pending.map(c => c.id);                                // → [1002, 1007]
const bigOnes = claims.filter(c => c.amount > 50000).length;   // → 4
```

### reduce: fold to a single value

```js
const total = claims.reduce((sum, c) => sum + c.amount, 0);
total;                       // → 605000
inr.format(total);           // → '₹6,05,000.00'

const pendingTotal = claims
  .filter(c => c.status === 'Pending')
  .reduce((sum, c) => sum + c.amount, 0);   // → 135000

const approvedTotal = claims.reduce((sum, c) => sum + (c.approved ?? 0), 0);   // → 360000
```

**Always pass the initial value.** Without it, `reduce` uses the first element as the accumulator and throws on an empty array:

```js
[].reduce((a, b) => a + b, 0);   // → 0
[].reduce((a, b) => a + b);      // TypeError: Reduce of empty array with no initial value
```

**Totals per hospital with reduce**

```js
const byHospital = claims.reduce((acc, c) => {
  acc[c.hospital] = (acc[c.hospital] ?? 0) + c.amount;
  return acc;                                 // must return the accumulator
}, {});
// → { 'City Care': 145000, Lifeline: 150000, 'Apollo Plus': 310000 }
```

**Approved ratio**

```js
// By count: claims approved or settled out of all claims
const okCount = claims.filter(c => ['Approved', 'Settled'].includes(c.status)).length;   // → 4
const pct = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
pct.format(okCount / claims.length);          // → '57.1%'

// By amount: approved rupees out of claimed rupees, for decided claims only
const decided = claims.filter(c => c.approved !== null);           // 5 claims
const claimedDecided = decided.reduce((s, c) => s + c.amount, 0);  // → 470000
pct.format(approvedTotal / claimedDecided);                        // → '76.6%'
```

Watch the `approved: 0` on 1004 (rejected): `c.approved ?? 0` keeps the 0, and `c.approved !== null` counts it as decided. Using `||` or a truthiness check would treat 0 like null.

### find, findIndex, findLast, findLastIndex

```js
claims.find(c => c.amount > 100000)?.id;          // → 1002   (first match)
claims.find(c => c.id === 9999);                  // → undefined (no exception, unlike LINQ First)
claims.findIndex(c => c.id === 1004);             // → 3      (-1 when not found)
claims.findLast(c => c.status === 'Settled').id;  // → 1006   (ES2023, searches from the end)
claims.findLastIndex(c => c.status === 'Pending');   // → 6   (ES2023)
```

### some, every

```js
claims.some(c => c.amount > 200000);     // → true   (stops at the first true)
claims.every(c => c.amount > 10000);     // → true   (stops at the first false)
[].every(x => false);                    // → true   (vacuous truth, same as LINQ All)
```

### includes, indexOf

```js
const statuses = claims.map(c => c.status);
statuses.includes('Rejected');          // → true
statuses.indexOf('Pending');            // → 1
[NaN].includes(NaN);                    // → true
[NaN].indexOf(NaN);                     // → -1    (indexOf uses ===)
claims.includes({ id: 1001 });          // → false (objects compare by reference; use some/find)
```

### flat and flatMap

```js
[[1, 2], [3, [4, [5]]]].flat();            // → [1, 2, 3, [4, [5]]]   (one level by default)
[[1, 2], [3, [4, [5]]]].flat(Infinity);    // → [1, 2, 3, 4, 5]

['City Care, Lifeline', 'Apollo Plus'].flatMap(s => s.split(', '));
// → ['City Care', 'Lifeline', 'Apollo Plus']

// flatMap as filter + map in one pass: return [] to drop, [x] to keep
claims.flatMap(c => (c.status === 'Settled' ? [c.approved] : []));   // → [40000, 230000, 60000]
```

### forEach

`forEach` runs a function per item and returns `undefined`. You **cannot** `break` out of it, and it does **not** wait for `async` callbacks. Prefer `for...of` when you need `break`, `continue` or `await` (see **Control Flow & Loops** and **Async/Await**).

### Callback signature

Every iteration callback receives `(element, index, array)`. That is why `['1', '2', '3'].map(parseInt)` gives `[1, NaN, NaN]`: the index is passed as the radix.

## 5. Sorting

`sort()` with no comparator converts elements to **strings** and sorts by UTF-16 code units. It also **mutates** the array and returns the same reference.

```js
[10, 9, 100, 1].sort();                 // → [1, 10, 100, 9]   (lexicographic!)
[-1, -2, 3].sort();                     // → [-1, -2, 3]
[10, 9, 100, 1].sort((a, b) => a - b);  // → [1, 9, 10, 100]   ascending
[10, 9, 100, 1].sort((a, b) => b - a);  // → [100, 10, 9, 1]   descending
```

**Comparator contract:** return a negative number if `a` comes first, positive if `b` comes first, 0 if equal. Sort is **stable** (equal items keep their order) since ES2019.

**Sorting objects**

```js
// By amount, descending
claims.toSorted((a, b) => b.amount - a.amount).map(c => c.id);
// → [1005, 1002, 1004, 1006, 1001, 1003, 1007]

// By text: localeCompare
claims.toSorted((a, b) => a.hospital.localeCompare(b.hospital));

// Multiple keys: patient A-Z, then amount high-low (|| falls through when the first is 0)
claims.toSorted((a, b) => a.patient.localeCompare(b.patient) || b.amount - a.amount).map(c => c.id);
// → [1005, 1006, 1007, 1002, 1001, 1004, 1003]

// Dates (ISO strings or Date objects)
items.toSorted((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
```

Never write `(a, b) => a > b` as a comparator: it returns a boolean (`true`/`false` coerce to 1/0) and never a negative number, so results are engine-dependent.

## 6. ES2023 Immutable Methods

ES2023 added copying versions of the mutating methods. Supported in all current browsers and Node 20+.

```js
const a = [1, 2, 3];
a.toSorted((x, y) => y - x);   // → [3, 2, 1]
a.toReversed();                // → [3, 2, 1]
a.toSpliced(1, 1);             // → [1, 3]       remove at index 1
a.toSpliced(1, 0, 9);          // → [1, 9, 2, 3] insert at index 1
a.with(1, 20);                 // → [1, 20, 3]   replace at index (negative index allowed)
a;                             // → [1, 2, 3]    untouched
```

Before ES2023 you wrote `[...a].sort(...)`; that still works and is common in older code.

## 7. Grouping: Object.groupBy and Map.groupBy (ES2024)

```js
const byStatus = Object.groupBy(claims, c => c.status);
Object.keys(byStatus);           // → ['Settled', 'Pending', 'Approved', 'Rejected']
byStatus.Pending.map(c => c.id); // → [1002, 1007]

// Counts per group
Object.fromEntries(Object.entries(byStatus).map(([status, list]) => [status, list.length]));
// → { Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }

// Map.groupBy keeps keys of any type and gives Map methods
const byHospital = Map.groupBy(claims, c => c.hospital);
[...byHospital.keys()];               // → ['City Care', 'Lifeline', 'Apollo Plus']
byHospital.get('Apollo Plus').length; // → 2

// Group into ranges
Object.groupBy(claims, c => (c.amount >= 100000 ? 'large' : 'small'));
```

Notes: these are **static** methods (`Object.groupBy(arr, fn)`, not `arr.groupBy`). The object returned by `Object.groupBy` has a **null prototype**, so it has no `hasOwnProperty`; use `Object.hasOwn` or `in`. Supported in current browsers and Node 21+; use the `reduce` version above for older targets.

## 8. at(): Negative Indexing (ES2022)

```js
claims.at(0).id;    // → 1001
claims.at(-1).id;   // → 1007   (last)
claims.at(-2).id;   // → 1006
claims[claims.length - 1].id;   // the old way
claims[-1];         // → undefined (bracket access does not support negatives)
```

## 9. Chaining and Readability

Chaining reads like a pipeline. Keep each step simple and give non-obvious steps names.

```js
// "Pending claims over 10,000, largest first, formatted for a dropdown"
const options = claims
  .filter(c => c.status === 'Pending')
  .filter(c => c.amount > 10000)
  .toSorted((a, b) => b.amount - a.amount)
  .map(c => ({ value: c.id, label: `${c.id} · ${c.patient} · ${inr.format(c.amount)}` }));
// → [{ value: 1002, label: '1002 · Ravi Kumar · ₹1,20,000.00' }, { value: 1007, label: '1007 · Kavya Nair · ₹15,000.00' }]

// Named predicates read better than long inline lambdas
const isPending = c => c.status === 'Pending';
const isLarge = c => c.amount >= 100000;
claims.filter(c => isPending(c) && isLarge(c));
```

**Guidelines**

- One operation per line; align the dots.
- `reduce` is powerful but often hard to read; prefer `filter` + `map`, `Object.groupBy`, or a plain `for...of` loop when the reduce body gets long.
- Do not use `map` for side effects (use `forEach` or `for...of`); do not mutate inside `map`/`filter`.

## 10. Performance Notes

- Each `map` / `filter` allocates a new array and walks the data again. For UI-sized lists (hundreds or a few thousand items) this does not matter; write the clearest code.
- For very large arrays (100k+ items) in hot paths, avoid repeated passes: combine `filter` + `map` + `reduce` into one `for...of` loop or one `reduce`.
- Repeated lookups by ID with `find` inside a loop are O(n²). Build a `Map` once (see **Maps, Sets, WeakMap & WeakSet**).
- `Math.max(...hugeArray)` can throw "Maximum call stack size exceeded" for very large arrays; use a loop or `reduce`.
- `includes` on an array is O(n); use a `Set` for repeated membership checks.

```js
// O(n²): find inside map
payments.map(p => ({ ...p, claim: claims.find(c => c.id === p.claimId) }));

// O(n): build an index first
const claimById = new Map(claims.map(c => [c.id, c]));
payments.map(p => ({ ...p, claim: claimById.get(p.claimId) }));

// One pass instead of three for a huge array
let count = 0, sum = 0;
for (const c of hugeClaims) {
  if (c.status !== 'Pending') continue;
  count++;
  sum += c.amount;
}
```

## 11. LINQ ↔ Array Methods

| LINQ (C#) | JavaScript | Notes |
| --- | --- | --- |
| `Select(x => ...)` | `map(x => ...)` | Index is the 2nd argument in both |
| `Where` | `filter` | |
| `Sum(x => x.Amount)` | `reduce((s, x) => s + x.amount, 0)` | No built-in `sum` |
| `Aggregate` | `reduce` | |
| `Count(pred)` | `filter(pred).length` | |
| `First(pred)` | `find(pred)` + throw if `undefined` | |
| `FirstOrDefault(pred)` | `find(pred)` | Returns `undefined` |
| `LastOrDefault(pred)` | `findLast(pred)` (ES2023) | |
| `Any(pred)` / `All(pred)` | `some` / `every` | |
| `Contains(x)` | `includes(x)` | Reference equality for objects |
| `OrderBy(...).ThenBy(...)` | `toSorted((a, b) => cmp1 \|\| cmp2)` | |
| `Reverse()` | `toReversed()` | |
| `GroupBy` | `Object.groupBy` / `Map.groupBy` (ES2024) | Eager, returns object / Map |
| `SelectMany` | `flatMap` | |
| `Distinct()` | `[...new Set(arr)]` | Primitives only |
| `DistinctBy(x => x.Id)` | `[...new Map(arr.map(x => [x.id, x])).values()]` | Keeps the last duplicate |
| `Skip(n).Take(m)` | `slice(n, n + m)` | |
| `Max(x => x.Amount)` | `Math.max(...arr.map(x => x.amount))` | |
| `MaxBy(x => x.Amount)` | `reduce((m, x) => (x.amount > m.amount ? x : m))` | |
| `ToDictionary(x => x.Id)` | `new Map(arr.map(x => [x.id, x]))` or `Object.fromEntries` | |
| `ToList()` | `[...arr]` / `Array.from(iterable)` | |
| `Zip` | `a.map((x, i) => [x, b[i]])` | |

**Key difference:** LINQ is **lazy** (deferred execution, nothing runs until you enumerate). Array methods are **eager**: every step runs immediately and creates a new array. For lazy pipelines use generators or the ES2025 iterator helpers (`iterator.filter().map().take()`), covered in **Iterators & Generators**.

```js
// LINQ: claims.Where(c => c.Status == "Settled").OrderByDescending(c => c.Approved).Select(c => c.Id).Take(2)
claims
  .filter(c => c.status === 'Settled')
  .toSorted((a, b) => b.approved - a.approved)
  .map(c => c.id)
  .slice(0, 2);                     // → [1005, 1006]
```

## 12. Array-Likes and Array.from(arguments)

An **array-like** has a `length` and indexed elements but no array methods: `arguments`, `NodeList` (from `querySelectorAll`), `HTMLCollection`, strings, `{ 0: 'a', 1: 'b', length: 2 }`. An **iterable** works with `for...of` and spread.

```js
function legacySum() {
  // arguments is array-like: arguments.reduce is not a function
  return Array.from(arguments).reduce((s, x) => s + x, 0);
}
legacySum(1, 2, 3);                          // → 6

// Modern code uses rest parameters instead (a real array)
const sum = (...nums) => nums.reduce((s, x) => s + x, 0);

Array.from({ 0: 'a', 1: 'b', length: 2 });  // → ['a', 'b']
Array.from(document.querySelectorAll('tr.pending'), row => row.dataset.id);   // map while converting

// NodeList has forEach, but HTMLCollection (element.children) has none: convert first
[...document.querySelector('ul').children].map(li => li.textContent);
```

`Array.from` accepts both array-likes and iterables; spread `[...x]` accepts only iterables.

## 13. Practice

**1. Return the IDs of claims for a given patient, sorted by amount descending.**

```js
const idsFor = name => claims
  .filter(c => c.patient === name)
  .toSorted((a, b) => b.amount - a.amount)
  .map(c => c.id);
idsFor('Arjun Mehta');   // → [1005, 1006]
```

**2. Count claims per status without `Object.groupBy`.**

```js
const counts = claims.reduce((acc, c) => ({ ...acc, [c.status]: (acc[c.status] ?? 0) + 1 }), {});
// → { Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }
// (Spreading in every step is O(n²); mutating acc is fine and faster here: acc is local)
```

**3. Find the claim with the highest amount.**

```js
const top = claims.reduce((max, c) => (c.amount > max.amount ? c : max));
top.id;   // → 1005
```

**4. Unique patient names, A to Z.**

```js
[...new Set(claims.map(c => c.patient))].toSorted((a, b) => a.localeCompare(b));
// → ['Arjun Mehta', 'Kavya Nair', 'Ravi Kumar', 'Sunita Shah']
```

**5. Paginate: page 2 with page size 3.**

```js
const page = (arr, n, size) => arr.slice((n - 1) * size, n * size);
page(claims, 2, 3).map(c => c.id);   // → [1004, 1005, 1006]
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Arrays are dynamic, untyped, zero-indexed objects; check with `Array.isArray`.
- Know which methods mutate (`push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`, `fill`) and use the non-mutating versions for state.
- `map` transforms, `filter` selects, `reduce` folds (always give an initial value).
- `find` returns `undefined`, `findIndex` returns `-1`; `findLast` / `findLastIndex` are ES2023.
- Default `sort` is lexicographic and mutating; pass a comparator and prefer `toSorted`.
- ES2023 added `toSorted`, `toReversed`, `toSpliced`, `with`; ES2024 added `Object.groupBy` / `Map.groupBy`.
- `includes` handles `NaN`; `indexOf` does not; both use reference equality for objects.
- Array methods are eager, unlike LINQ; build a `Map` index instead of `find` in a loop.
- Convert array-likes with `Array.from` or spread (iterables only).

**Cheat sheet**

```js
Array.from({ length: n }, (_, i) => i);   Array.isArray(x);   arr.at(-1);
arr.map(f); arr.filter(p); arr.reduce((acc, x) => ..., init);
arr.find(p); arr.findIndex(p); arr.findLast(p); arr.some(p); arr.every(p);
arr.includes(x); arr.flat(depth); arr.flatMap(x => [..]);
arr.toSorted((a, b) => a - b); arr.toSorted((a, b) => a.name.localeCompare(b.name));
arr.toReversed(); arr.toSpliced(i, del, ...items); arr.with(i, value);
Object.groupBy(arr, x => x.status); Map.groupBy(arr, x => x.hospital);
[...new Set(arr)];                          // distinct
new Map(arr.map(x => [x.id, x]));           // index by id
arr.slice((page - 1) * size, page * size);  // paging
claims.reduce((s, c) => s + c.amount, 0);   // 605000
```

**Checklist**

- [ ] Create arrays with `Array.from` and avoid the `Array(n)` / `fill([])` traps
- [ ] List the mutating methods and their immutable alternatives
- [ ] Compute total (605000), pending total (135000) and totals per hospital
- [ ] Explain why `[10, 9, 100].sort()` is wrong and write numeric and multi-key comparators
- [ ] Use `toSorted`, `toSpliced`, `with` and `findLast`
- [ ] Group claims by status with `Object.groupBy` and count them
- [ ] Translate common LINQ queries into array methods
- [ ] Replace `find` inside a loop with a `Map` index

**Interview questions (short answers)**

1. **`map` vs `forEach`?** `map` returns a new array of results; `forEach` returns `undefined` and is for side effects.
2. **Why pass an initial value to `reduce`?** Without it the first element is the accumulator, types can be wrong, and an empty array throws.
3. **Why does `[10, 9, 100].sort()` give `[10, 100, 9]`?** The default sort compares elements as strings.
4. **Does `sort` mutate?** Yes, and it returns the same array; use `toSorted` (ES2023) or copy first.
5. **`slice` vs `splice`?** `slice` returns a portion without changing the array; `splice` removes/inserts in place and returns the removed items.
6. **`find` vs `filter`?** `find` returns the first matching element (or `undefined`); `filter` returns an array of all matches.
7. **`includes` vs `indexOf`?** `includes` returns a boolean and finds `NaN`; `indexOf` returns the index and cannot find `NaN`.
8. **How do you remove duplicates?** `[...new Set(arr)]` for primitives; a `Map` keyed by id for objects.
9. **How do you group an array?** `Object.groupBy(arr, fn)` or `Map.groupBy` (ES2024), or `reduce` into an object.
10. **How do you check if something is an array?** `Array.isArray(x)`; `typeof` returns `'object'`.
11. **What is an array-like?** An object with `length` and indexed properties but no array methods (e.g. `arguments`, `NodeList`); convert with `Array.from`.
12. **What is `flatMap`?** `map` followed by `flat(1)`; also used to filter and map in one pass.
13. **How do JS array methods differ from LINQ?** They are eager and allocate a new array per step; LINQ is lazy.
14. **How do you update one item immutably?** `arr.map(x => x.id === id ? { ...x, ...changes } : x)` or `arr.with(index, newItem)`.
15. **What does `at(-1)` do?** Returns the last element (ES2022); bracket access with `-1` returns `undefined`.
