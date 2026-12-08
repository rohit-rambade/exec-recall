# Maps, Sets, WeakMap & WeakSet

The keyed collections added in ES2015: `Map` for dictionaries with any key type, `Set` for unique values (with the new ES2025 set operations), and their weak versions `WeakMap` and `WeakSet` for attaching data to objects without leaking memory. Also a brief, cautious look at `WeakRef` and `FinalizationRegistry`, and a comparison with C# `Dictionary` and `HashSet`.

Examples use the claims array from **Arrays & Array Methods** (`id`, `patient`, `hospital`, `amount`, `approved`, `status`).

## 1. Map vs Plain Object

Objects were used as dictionaries for years, but they were designed as records. `Map` is a real hash map.

| | Plain object `{}` | `Map` |
| --- | --- | --- |
| Key types | Strings and symbols only (numbers become strings) | **Any** value: numbers, objects, functions, `NaN` |
| Inherited keys | Yes: `constructor`, `toString`, `__proto__` can collide | None |
| Order | Integer-like keys first (ascending), then insertion order | Pure insertion order |
| Size | `Object.keys(obj).length` (O(n)) | `map.size` (O(1)) |
| Iteration | `Object.entries(obj)` first | Directly iterable: `for (const [k, v] of map)` |
| Frequent add/delete | Not optimised; `delete` can slow objects | Optimised for it |
| JSON | `JSON.stringify` works | Serialises to `{}`: convert first |
| Syntax | `obj.key`, literals, destructuring | `get` / `set` / `has` / `delete` |
| Best for | Records with known fields, JSON data | Dictionaries, caches, counts, lookups by id |

```js
const byObject = {};
byObject[1001] = 'Settled';
byObject['1001'];                 // → 'Settled'   (1001 became the string '1001')

const byMap = new Map();
byMap.set(1001, 'Settled');
byMap.get(1001);                  // → 'Settled'
byMap.get('1001');                // → undefined   (number and string keys are different)
```

**Coming from C#:** `Map` is `Dictionary<TKey, TValue>` (but untyped and ordered); `Set` is `HashSet<T>` (ordered too). See the comparison table in section 8.

## 2. Map Methods and Iteration

```js
const statusById = new Map([          // from an array of [key, value] pairs
  [1001, 'Settled'],
  [1002, 'Pending'],
]);

statusById.set(1007, 'Pending').set('1001', 'string key');   // set returns the map: chainable
statusById.size;            // → 4
statusById.get(1001);       // → 'Settled'
statusById.get('1001');     // → 'string key'
statusById.has(1003);       // → false
statusById.get(1003);       // → undefined   (no KeyNotFoundException)
statusById.delete(1002);    // → true
statusById.delete(9999);    // → false
statusById.size;            // → 3
// statusById.clear();      // remove everything
```

**Iteration** (always insertion order)

```js
for (const [id, status] of statusById) {
  console.log(id, status);
}
// → 1001 Settled
// → 1007 Pending
// → 1001 string key

[...statusById.keys()];      // → [1001, 1007, '1001']
[...statusById.values()];    // → ['Settled', 'Pending', 'string key']
[...statusById.entries()];   // → [[1001, 'Settled'], [1007, 'Pending'], ['1001', 'string key']]
statusById.forEach((value, key) => { /* note: value first */ });
```

`keys()`, `values()` and `entries()` return **iterators**, not arrays. Spread them or use `Array.from` to get array methods (or the ES2025 iterator helpers, see **Iterators & Generators**).

**Converting**

```js
new Map(Object.entries({ a: 1, b: 2 }));            // object → Map (keys stay strings)
Object.fromEntries(statusById);                     // Map → object
// → { '1001': 'string key', '1007': 'Pending' }   (1001 and '1001' collide: last wins)
new Map(claims.map(c => [c.id, c]));                // array → lookup by id
```

**Keys are compared with SameValueZero:** like `===`, except `NaN` equals `NaN`. Objects are compared by **reference**:

```js
const key = { id: 1 };
const m = new Map([[key, 'a']]);
m.get(key);          // → 'a'
m.get({ id: 1 });    // → undefined  (different object)
new Map([[NaN, 1]]).get(NaN);   // → 1
```

## 3. Counting and Indexing with Map

**Claims per hospital**

```js
const countByHospital = new Map();
for (const c of claims) {
  countByHospital.set(c.hospital, (countByHospital.get(c.hospital) ?? 0) + 1);
}
countByHospital;
// → Map(3) { 'City Care' => 3, 'Lifeline' => 2, 'Apollo Plus' => 2 }
```

**Amount per hospital, sorted highest first**

```js
const amountByHospital = new Map();
for (const { hospital, amount } of claims) {
  amountByHospital.set(hospital, (amountByHospital.get(hospital) ?? 0) + amount);
}
[...amountByHospital].toSorted((a, b) => b[1] - a[1]);
// → [['Apollo Plus', 310000], ['Lifeline', 150000], ['City Care', 145000]]
```

**Grouping (ES2024)**

```js
const claimsByHospital = Map.groupBy(claims, c => c.hospital);
claimsByHospital.get('Lifeline').map(c => c.id);   // → [1002, 1003]
```

**Fast lookup by id** instead of `find` in a loop (O(1) per lookup instead of O(n)):

```js
const claimById = new Map(claims.map(c => [c.id, c]));
claimById.get(1005).patient;   // → 'Arjun Mehta'
```

**Memoisation cache** (see **Closures**):

```js
const cache = new Map();
async function getClaim(id) {
  if (!cache.has(id)) {
    cache.set(id, fetch(`https://localhost:7080/api/claims/${id}`).then(r => r.json()));   // cache the promise
  }
  return cache.get(id);
}
```

## 4. Set: Unique Values

A `Set` holds each value at most once (SameValueZero comparison), in insertion order.

```js
const patients = new Set(claims.map(c => c.patient));
patients.size;                   // → 4
[...patients];                   // → ['Ravi Kumar', 'Sunita Shah', 'Arjun Mehta', 'Kavya Nair']
patients.has('Kavya Nair');      // → true    (O(1), vs array.includes O(n))
patients.add('Kavya Nair');      // already present: no change
patients.size;                   // → 4
patients.delete('Kavya Nair');   // → true

new Set([NaN, NaN, 0, -0]).size;      // → 2   (NaN once, 0 and -0 equal)
new Set([{ a: 1 }, { a: 1 }]).size;   // → 2   (different object references)
```

**Common uses**

```js
// Distinct values (LINQ Distinct)
const hospitals = [...new Set(claims.map(c => c.hospital))];   // → ['City Care', 'Lifeline', 'Apollo Plus']

// Fast membership tests in a filter
const closed = new Set(['Settled', 'Rejected']);
claims.filter(c => !closed.has(c.status)).map(c => c.id);    // → [1002, 1003, 1007]

// Track selected rows in a UI (toggle)
const selected = new Set();
const toggle = id => (selected.has(id) ? selected.delete(id) : selected.add(id));

// Distinct objects by key: use a Map
const uniqueByPatient = [...new Map(claims.map(c => [c.patient, c])).values()];   // last claim per patient
```

Iteration works like `Map`: `for...of`, `forEach`, `values()` (and `keys()`, which is the same as `values()` for a Set).

## 5. Set Operations (ES2025)

ES2025 added set algebra methods directly on `Set.prototype`. They are supported in current Chrome, Edge, Firefox and Safari and in Node 22+; check browser support (caniuse / MDN) if you target older browsers, and use the array fallbacks below there.

```js
const settledPatients = new Set(claims.filter(c => c.status === 'Settled').map(c => c.patient));
// → Set { 'Ravi Kumar', 'Arjun Mehta' }
const pendingPatients = new Set(claims.filter(c => c.status === 'Pending').map(c => c.patient));
// → Set { 'Ravi Kumar', 'Kavya Nair' }
const allPatients = new Set(claims.map(c => c.patient));

settledPatients.union(pendingPatients);                // → Set { 'Ravi Kumar', 'Arjun Mehta', 'Kavya Nair' }
settledPatients.intersection(pendingPatients);         // → Set { 'Ravi Kumar' }
settledPatients.difference(pendingPatients);           // → Set { 'Arjun Mehta' }
settledPatients.symmetricDifference(pendingPatients);  // → Set { 'Arjun Mehta', 'Kavya Nair' }
settledPatients.isSubsetOf(allPatients);               // → true
allPatients.isSupersetOf(pendingPatients);             // → true
settledPatients.isDisjointFrom(new Set(['Sunita Shah']));   // → true
```

All of them return **new** sets; the originals are unchanged. The argument can be any "set-like" (has `size`, `has`, `keys`), so a `Map` works too.

| Method | Meaning | C# `HashSet<T>` |
| --- | --- | --- |
| `a.union(b)` | In a or b | `UnionWith` (mutates) |
| `a.intersection(b)` | In both | `IntersectWith` |
| `a.difference(b)` | In a, not b | `ExceptWith` |
| `a.symmetricDifference(b)` | In exactly one | `SymmetricExceptWith` |
| `a.isSubsetOf(b)` | Every a is in b | `IsSubsetOf` |
| `a.isSupersetOf(b)` | Every b is in a | `IsSupersetOf` |
| `a.isDisjointFrom(b)` | No overlap | `!Overlaps` |

**Fallbacks for older environments**

```js
const union = new Set([...a, ...b]);
const intersection = new Set([...a].filter(x => b.has(x)));
const difference = new Set([...a].filter(x => !b.has(x)));
```

## 6. WeakMap and WeakSet

`WeakMap` and `WeakSet` hold their keys **weakly**: if nothing else references a key object, the garbage collector may remove it and its entry. They exist to attach data to objects **without keeping those objects alive**.

**Rules**

- Keys must be **objects** (or non-registered symbols, ES2023). Primitives throw: `new WeakMap().set('id', 1)` → `TypeError: Invalid value used as weak map key`.
- **No iteration, no `size`, no `clear`.** Only `get`, `set`, `has`, `delete` (WeakSet: `add`, `has`, `delete`). Because entries can vanish at any time, enumerating them would be non-deterministic.
- Values in a WeakMap are held strongly, but only as long as the key is alive.

| | `Map` | `WeakMap` |
| --- | --- | --- |
| Key types | Anything | Objects (and non-registered symbols) |
| Keeps keys alive | Yes | No |
| Iterable / `size` | Yes | No |
| Typical use | Dictionaries, caches | Metadata about objects you do not own |

### Use case: private data per instance

Before `#private` fields, WeakMaps were the standard way to keep private state for class instances. Still useful for associating data with objects from other code.

```js
const secrets = new WeakMap();

class ClaimForm {
  constructor(claim) {
    secrets.set(this, { original: structuredClone(claim), dirty: false });
    this.claim = claim;
  }
  markDirty() { secrets.get(this).dirty = true; }
  isDirty() { return secrets.get(this).dirty; }
}
// When a ClaimForm instance is no longer used, its secrets entry can be collected too.
```

### Use case: cache per DOM element

```js
const rowData = new WeakMap();

function renderRow(claim) {
  const tr = document.createElement('tr');
  tr.textContent = `${claim.id} ${claim.patient}`;
  rowData.set(tr, claim);              // attach the claim to the element
  return tr;
}

table.addEventListener('click', e => {
  const tr = e.target.closest('tr');
  const claim = rowData.get(tr);       // look it up on click
  if (claim) console.log('Clicked', claim.id);
});
// If the row is removed from the DOM and dropped, the entry disappears: no leak.
// A Map here would keep every removed <tr> and its claim alive forever.
```

### Use case: memoising by object

```js
const totals = new WeakMap();
function totalAmount(claimList) {             // claimList is an array (an object)
  if (!totals.has(claimList)) totals.set(claimList, claimList.reduce((s, c) => s + c.amount, 0));
  return totals.get(claimList);
}
totalAmount(claims);   // → 605000 (computed once per array instance)
```

This works well with immutable data: a new array means a new key, the old cached result goes away with the old array.

### WeakSet: tagging objects

```js
const visited = new WeakSet();
function walk(node) {
  if (visited.has(node)) return;     // avoid cycles in an object graph
  visited.add(node);
  for (const child of node.children ?? []) walk(child);
}

const validated = new WeakSet();     // remember which objects passed validation
```

## 7. WeakRef and FinalizationRegistry (Briefly)

ES2021 added lower-level tools. **Avoid them in application code** unless you have measured a real need: garbage collection timing is unpredictable, differs between engines, and may never happen.

```js
// WeakRef: a reference that does not keep the target alive
let report = { rows: new Array(1_000_000).fill(0) };
const ref = new WeakRef(report);
report = null;
const maybe = ref.deref();          // the object, or undefined if it has been collected
if (maybe) console.log(maybe.rows.length);

// FinalizationRegistry: callback some time after an object is collected (maybe never)
const registry = new FinalizationRegistry(heldValue => {
  console.log(`Cleaned up ${heldValue}`);
});
registry.register(someObject, 'claim-1002-preview');
```

**Warnings (from the spec authors themselves)**

- Never rely on finalisers for correctness (closing files, saving data). Use explicit cleanup, `try...finally`, or `using` / `Symbol.dispose` where supported (check support).
- `deref()` may return the object long after you dropped it, or not; code must handle both.
- Legitimate uses are rare: large caches of expensive, re-creatable objects, or cleaning up WebAssembly memory.

**Coming from C#:** `WeakRef` is `WeakReference<T>`; `FinalizationRegistry` resembles a finaliser (`~Class()`), with the same "do not depend on it" advice. `WeakMap` is like `ConditionalWeakTable<TKey, TValue>`.

## 8. Comparison with C# Collections

| C# | JavaScript | Notes |
| --- | --- | --- |
| `Dictionary<TKey, TValue>` | `Map` | JS Map keeps insertion order; no key-type safety without TypeScript |
| `dict[key]` (throws if missing) | `map.get(key)` | Returns `undefined` instead of throwing |
| `TryGetValue(key, out v)` | `map.has(key)` / `map.get(key) ?? fallback` | |
| `dict.Count` | `map.size` | Property, not method |
| `ContainsKey` | `has` | |
| `Remove` | `delete` | Returns boolean in both |
| `foreach (var (k, v) in dict)` | `for (const [k, v] of map)` | |
| `HashSet<T>` | `Set` | Insertion-ordered |
| `set.Add(x)` returns bool | `set.add(x)` returns the set | Check `has` first if you need to know |
| `UnionWith`, `IntersectWith`, `ExceptWith` (mutating) | `union`, `intersection`, `difference` (ES2025, return new sets) | |
| `SortedDictionary`, `SortedSet` | None built in | Sort the entries when needed |
| `ConditionalWeakTable` | `WeakMap` | |
| `WeakReference<T>` | `WeakRef` | |
| Custom `IEqualityComparer<T>` | Not supported | Keys use SameValueZero (reference for objects); use a string key like `` `${a}|${b}` `` |

The last row is the biggest practical difference: you cannot make two different objects with equal content count as the same key. Build a primitive key instead.

```js
const byPatientHospital = new Map();
for (const c of claims) {
  const key = `${c.patient}|${c.hospital}`;
  byPatientHospital.set(key, (byPatientHospital.get(key) ?? 0) + c.amount);
}
byPatientHospital.get('Arjun Mehta|Apollo Plus');   // → 310000
```

## 9. Serialising Maps and Sets

```js
JSON.stringify(new Map([[1001, 'Settled']]));   // → '{}'   (data silently lost!)
JSON.stringify(new Set([1, 2]));                // → '{}'

// Convert first
JSON.stringify(Object.fromEntries(statusMap));  // Map → object (keys become strings)
JSON.stringify([...statusMap]);                 // Map → array of pairs (keeps key types)
JSON.stringify([...idSet]);                     // Set → array

// And back
new Map(JSON.parse(pairsJson));
new Set(JSON.parse(arrayJson));
```

More in **JSON & Data Handling**.

## 10. Practice

**1. Count claims per status using a Map, then convert to an object.**

```js
const byStatus = new Map();
for (const { status } of claims) byStatus.set(status, (byStatus.get(status) ?? 0) + 1);
Object.fromEntries(byStatus);   // → { Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }
```

**2. Find patients who have claims at more than one hospital.**

```js
const hospitalsByPatient = new Map();
for (const c of claims) {
  if (!hospitalsByPatient.has(c.patient)) hospitalsByPatient.set(c.patient, new Set());
  hospitalsByPatient.get(c.patient).add(c.hospital);
}
[...hospitalsByPatient].filter(([, set]) => set.size > 1).map(([p]) => p);
// → ['Ravi Kumar', 'Sunita Shah']
```

**3. Given IDs selected in the UI and IDs already approved, find the ones still to approve.**

```js
const selected = new Set([1002, 1003, 1007]);
const alreadyApproved = new Set([1003]);
[...selected.difference(alreadyApproved)];   // → [1002, 1007]
// Fallback: [...selected].filter(id => !alreadyApproved.has(id))
```

**4. Remove duplicate claims (same id) from a merged list, keeping the latest version.**

```js
const merged = [...claims, { ...claims[1], status: 'Approved' }];
const deduped = [...new Map(merged.map(c => [c.id, c])).values()];
deduped.length;                               // → 7
deduped.find(c => c.id === 1002).status;      // → 'Approved'
```

**5. Why would this leak, and how do you fix it?**

```js
const tooltipFor = new Map();
function attachTooltip(el, text) { tooltipFor.set(el, text); }
// Removed elements stay referenced by the Map forever.
// Fix: const tooltipFor = new WeakMap();
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `Map` takes any key type, keeps insertion order, has `size` and no inherited keys: use it for dictionaries.
- Plain objects remain best for records and JSON.
- Map and Set keys use SameValueZero: objects by reference, `NaN` equals `NaN`.
- `Set` gives O(1) membership and easy de-duplication: `[...new Set(arr)]`.
- ES2025 added `union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`; they return new sets. Check support for older browsers.
- `WeakMap`/`WeakSet` keys must be objects, are held weakly, and cannot be iterated or sized.
- Use `WeakMap` for per-object metadata (DOM elements, instances) to avoid leaks.
- `WeakRef` and `FinalizationRegistry` are unpredictable; avoid relying on them.
- `JSON.stringify` turns Maps and Sets into `{}`: convert them first.

**Cheat sheet**

```js
const m = new Map([[k, v]]); m.set(k, v).get(k); m.has(k); m.delete(k); m.size; m.clear();
for (const [k, v] of m) {}  [...m.keys()]; [...m.values()]; [...m.entries()];
new Map(Object.entries(obj)); Object.fromEntries(m); new Map(arr.map(x => [x.id, x]));
m.set(key, (m.get(key) ?? 0) + 1);                  // counting
Map.groupBy(arr, x => x.hospital);                  // ES2024

const s = new Set(arr); s.add(x); s.has(x); s.delete(x); s.size; [...s];
a.union(b); a.intersection(b); a.difference(b); a.symmetricDifference(b);   // ES2025
a.isSubsetOf(b); a.isSupersetOf(b); a.isDisjointFrom(b);

const wm = new WeakMap(); wm.set(objKey, data); wm.get(objKey);   // no size, no iteration
const ws = new WeakSet(); ws.add(obj); ws.has(obj);
const ref = new WeakRef(obj); ref.deref();          // may be undefined
JSON.stringify([...m]); JSON.stringify([...s]);     // serialise
```

**Checklist**

- [ ] Fill in the Map vs object table (keys, order, size, iteration, prototype keys)
- [ ] Use `get`/`set`/`has`/`delete` and iterate with `for...of`
- [ ] Count claims per hospital with a Map
- [ ] Replace `find` in a loop with a `Map` lookup by id
- [ ] De-duplicate with `Set` and use `has` for fast filtering
- [ ] Use the ES2025 set methods and know the fallbacks
- [ ] Explain why WeakMap keys must be objects and why it is not iterable
- [ ] Give two real WeakMap use cases (private data, per-DOM-element data)
- [ ] Serialise and restore a Map and a Set with JSON

**Interview questions (short answers)**

1. **Map vs object?** Map allows any key type, keeps insertion order, has `size`, no prototype keys, and is optimised for frequent changes; objects suit fixed-shape records and JSON.
2. **How does Map compare keys?** SameValueZero: like `===` but `NaN` equals `NaN`; objects by reference.
3. **How do you remove duplicates from an array?** `[...new Set(arr)]` for primitives.
4. **Set `has` vs array `includes`?** `has` is O(1) hashing; `includes` is a linear O(n) scan.
5. **What set operations exist natively?** ES2025: `union`, `intersection`, `difference`, `symmetricDifference`, `isSubsetOf`, `isSupersetOf`, `isDisjointFrom`.
6. **What is a WeakMap?** A map whose object keys are held weakly; when a key is no longer referenced elsewhere, its entry can be garbage collected.
7. **Why can't you iterate a WeakMap?** Entries can disappear at any time during GC, so iteration or `size` would be non-deterministic.
8. **Why must WeakMap keys be objects?** Primitives have no identity/lifetime to track; only objects (and non-registered symbols) can be collected.
9. **When would you use a WeakMap?** Private per-instance data, metadata or caches tied to DOM elements or objects you don't own, without causing leaks.
10. **What is a WeakSet for?** Marking objects (visited, validated, processed) without keeping them alive.
11. **What is `WeakRef`?** A weak reference whose `deref()` returns the object or `undefined` once collected; rarely needed.
12. **What happens when you `JSON.stringify` a Map?** You get `{}`; convert with `Object.fromEntries` or `[...map]` first.
13. **How do you use a composite key in a Map?** Build a primitive key such as `` `${a}|${b}` `` because objects compare by reference.
14. **Map vs C# Dictionary?** Same idea; JS Map is ordered, untyped, returns `undefined` for missing keys and has no custom equality comparer.
