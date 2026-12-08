# Objects in Depth

Objects are JavaScript's core data structure: everything that is not a primitive is an object. This page covers literals and shorthand syntax, property access, checking and deleting properties, the `Object.*` helpers, copying and its pitfalls, property descriptors, getters and setters, freezing, equality, optional chaining, and when to use a `Map` instead.

## 1. Object Literals

An object is a dynamic collection of **properties**: key-value pairs where keys are strings (or symbols) and values are anything.

```js
const claim = {
  id: 1002,
  patient: 'Ravi Kumar',
  hospital: 'Lifeline',
  amount: 120000,
  approved: null,
  status: 'Pending',
  'claim-type': 'Cashless',          // keys that are not valid identifiers need quotes
};

claim.remarks = 'Awaiting discharge summary';   // add at any time
claim.amount = 125000;                          // update
```

`const` stops you reassigning the variable, **not** changing the object's properties (see **Variables, Types & Values**).

**Coming from C#:** a plain object is like an anonymous type that you can extend at run time, or a `Dictionary<string, object>` with dot syntax. There is no class needed: most data in JS (API responses, config, DTOs) is plain objects. TypeScript adds compile-time shapes on top.

## 2. Shorthand Properties, Methods and Computed Keys

```js
const id = 1007;
const patient = 'Kavya Nair';
const status = 'Pending';

// Shorthand property: { id: id } → { id }
const claim = { id, patient, status, amount: 15000 };

// Method shorthand (and arrow-function property for comparison)
const service = {
  baseUrl: 'https://localhost:7080/api/claims',
  url(id) { return `${this.baseUrl}/${id}`; },      // method: has its own `this`
  urlArrow: id => `${this.baseUrl}/${id}`,         // arrow: NO own `this` (bug here)
};
service.url(1002);        // → 'https://localhost:7080/api/claims/1002'
service.urlArrow(1002);   // → 'undefined/1002' in a classic script, TypeError in an ES module (this is not service; see The this Keyword)

// Computed keys: any expression in []
const field = 'status';
const filters = { [field]: 'Pending', [`${field}Code`]: 1 };
// → { status: 'Pending', statusCode: 1 }

// Typical use: update one field generically (form handlers, reducers)
const updateField = (obj, key, value) => ({ ...obj, [key]: value });
updateField(claim, 'status', 'Approved');
```

## 3. Property Access: Dot vs Bracket

```js
claim.patient;            // dot: key is a fixed, valid identifier
claim['patient'];         // bracket: same thing
claim['claim-type'];      // bracket required: not a valid identifier
const key = 'amount';
claim[key];               // bracket required: key in a variable
claim.missing;            // → undefined (no exception)
claim.missing.length;     // TypeError: Cannot read properties of undefined
```

Keys are **always strings** (or symbols). Numbers and other values are converted:

```js
const lookup = {};
lookup[1001] = 'Settled';
Object.keys(lookup);      // → ['1001']   (string!)
lookup['1001'];           // → 'Settled'

const a = {}, b = {};
lookup[a] = 'first';      // key becomes '[object Object]'
lookup[b];                // → 'first'    (collision: use a Map for object keys)
```

**Property order:** integer-like keys come first in ascending order, then string keys in insertion order, then symbols.

```js
Object.keys({ b: 1, a: 2, 2: 'x', 1: 'y' });   // → ['1', '2', 'b', 'a']
```

## 4. Checking Properties: in vs Object.hasOwn

```js
const claim = { id: 1002, status: 'Pending', approved: null };

'status' in claim;                 // → true
'toString' in claim;               // → true   (in also checks the prototype chain)
Object.hasOwn(claim, 'status');    // → true   (ES2022: own properties only)
Object.hasOwn(claim, 'toString');  // → false
claim.hasOwnProperty('status');    // → true   (older; breaks on null-prototype objects)

// Checking the value instead of the key: different question
claim.approved !== undefined;      // → true   (exists, value null)
claim.approved != null;            // → false  (null or undefined)
claim.remarks === undefined;       // → true   (but can't tell "missing" from "set to undefined")
```

| Check | Own props | Inherited props | Works on `Object.create(null)` |
| --- | --- | --- | --- |
| `key in obj` | Yes | Yes | Yes |
| `Object.hasOwn(obj, key)` (ES2022) | Yes | No | Yes |
| `obj.hasOwnProperty(key)` | Yes | No | No (method missing) |
| `obj[key] !== undefined` | Value check | Value check | Yes |

Prefer `Object.hasOwn`. It matters for objects used as dictionaries: `'constructor' in {}` is `true`, which breaks naive counting code.

## 5. Deleting Properties

```js
const draft = { id: 1002, status: 'Pending', tempNote: 'x' };
delete draft.tempNote;          // → true; property removed
delete draft.notThere;          // → true  (no error)
draft;                          // → { id: 1002, status: 'Pending' }

// Immutable removal with rest destructuring (preferred for state)
const { tempNote, ...clean } = { id: 1002, tempNote: 'x' };
clean;                          // → { id: 1002 }
```

`delete` mutates and can make engines de-optimise the object's hidden class in hot code. Setting to `undefined` keeps the key (it still appears in `Object.keys` but is dropped by `JSON.stringify`). `delete` cannot remove variables or non-configurable properties.

## 6. Object.keys, values, entries and fromEntries

```js
const claim = { id: 1002, patient: 'Ravi Kumar', amount: 120000, status: 'Pending' };
Object.keys(claim);      // → ['id', 'patient', 'amount', 'status']
Object.values(claim);    // → [1002, 'Ravi Kumar', 120000, 'Pending']
Object.entries(claim);   // → [['id', 1002], ['patient', 'Ravi Kumar'], ...]

for (const [key, value] of Object.entries(claim)) {
  console.log(`${key}: ${value}`);
}
```

These return only **own, enumerable, string-keyed** properties. `for...in` also walks **inherited** enumerable properties, so prefer `Object.keys`/`entries` with `for...of`.

**Transforming a claims lookup**

`Object.entries` → array methods → `Object.fromEntries` is the standard way to map or filter an object.

```js
const lookup = {
  1001: { amount: 45000,  status: 'Settled' },
  1002: { amount: 120000, status: 'Pending' },
  1007: { amount: 15000,  status: 'Pending' },
};

// Filter: only pending
const pendingLookup = Object.fromEntries(
  Object.entries(lookup).filter(([, c]) => c.status === 'Pending')
);
// → { '1002': { amount: 120000, status: 'Pending' }, '1007': { amount: 15000, status: 'Pending' } }

// Map values: id → amount
const amounts = Object.fromEntries(Object.entries(lookup).map(([id, c]) => [id, c.amount]));
// → { '1001': 45000, '1002': 120000, '1007': 15000 }

// Array → lookup by id
const byId = Object.fromEntries(claimsArray.map(c => [c.id, c]));

// Query string ↔ object
Object.fromEntries(new URLSearchParams('status=Pending&page=2'));   // → { status: 'Pending', page: '2' }
new URLSearchParams({ status: 'Pending', page: 2 }).toString();      // → 'status=Pending&page=2'
```

Keys from `Object.entries` are **strings** even if they looked like numbers: `Number(id)` when you need a number.

## 7. Object.assign vs Spread, and Shallow Copies

```js
const base = { status: 'Pending', amount: 0 };
const changes = { amount: 120000 };

const merged = { ...base, ...changes, id: 1002 };     // later keys win
// → { status: 'Pending', amount: 120000, id: 1002 }

const target = { a: 1 };
const result = Object.assign(target, { b: 2 }, { a: 3 });
result === target;    // → true      Object.assign MUTATES and returns the target
target;               // → { a: 3, b: 2 }
Object.assign({}, base, changes);   // copy-style use: empty target
```

| | Spread `{ ...a, ...b }` | `Object.assign(target, a, b)` |
| --- | --- | --- |
| Creates a new object | Yes | Only if target is `{}` |
| Mutates | No | Yes, the target |
| Triggers setters on target | No (defines properties) | Yes (assigns) |
| Copies getters | Copies the **value** | Copies the **value** |
| Depth | Shallow | Shallow |

**Shallow copy pitfall:** nested objects are shared.

```js
const claim = { id: 1002, hospital: { name: 'Lifeline', city: 'Pune' } };
const copy = { ...claim };
copy.hospital.city = 'Mumbai';
claim.hospital.city;     // → 'Mumbai'   (same nested object!)

// Fix: copy each level you change
const moved = { ...claim, hospital: { ...claim.hospital, city: 'Mumbai' } };
// Or deep copy everything
const deep = structuredClone(claim);   // ES2022; see JSON & Data Handling
```

**Coming from C#:** `{ ...claim, status: 'Approved' }` is the JS version of a record `with` expression. Both are shallow.

## 8. Property Descriptors

Every property has **attributes**. Normal assignment creates `writable`, `enumerable` and `configurable` all `true`. `Object.defineProperty` defaults them all to `false`.

```js
Object.getOwnPropertyDescriptor({ id: 1002 }, 'id');
// → { value: 1002, writable: true, enumerable: true, configurable: true }

// Examples assume strict mode (ES modules and classes are always strict)
const claim = { patient: 'Ravi Kumar' };
Object.defineProperty(claim, 'id', { value: 1002 });   // all flags false
claim.id = 5;            // TypeError in strict mode (silently ignored in sloppy mode)
Object.keys(claim);      // → ['patient']   (not enumerable)
JSON.stringify(claim);   // → '{"patient":"Ravi Kumar"}'
```

| Attribute | Meaning when `false` |
| --- | --- |
| `writable` | Value cannot be changed |
| `enumerable` | Hidden from `Object.keys`, `for...in`, spread, `JSON.stringify` |
| `configurable` | Cannot be deleted or have its attributes changed |

```js
// A hidden, read-only metadata property
Object.defineProperty(claim, '_loadedAt', { value: Date.now(), enumerable: false });

// Several at once
Object.defineProperties(claim, {
  createdBy: { value: 'system', enumerable: true },
  version: { value: 1, writable: true },
});
Object.getOwnPropertyDescriptors(claim);   // all descriptors
```

Library and framework code uses this; in application code you rarely need it, but it explains how `freeze`, getters and class fields behave.

## 9. Getters and Setters

Accessor properties run a function on read or write while looking like normal properties (like C# properties with `get`/`set`).

```js
const claim = {
  amount: 120000,
  approved: 90000,
  get shortfall() {                     // computed, read-only
    return this.amount - (this.approved ?? 0);
  },
  _status: 'Pending',
  get status() { return this._status; },
  set status(value) {
    const allowed = ['Pending', 'Approved', 'Rejected', 'Settled'];
    if (!allowed.includes(value)) throw new RangeError(`Invalid status: ${value}`);
    this._status = value;
  },
};

claim.shortfall;          // → 30000   (no parentheses)
claim.status = 'Settled'; // runs the setter
claim.status = 'Lost';    // RangeError: Invalid status: Lost
claim.shortfall = 5;      // ignored (TypeError in strict mode): no setter
```

Notes:

- A getter's value is recalculated on every read; it is not cached.
- Spread and `JSON.stringify` copy the getter's **current value**, not the getter.
- The `_status` backing field is still public. For real privacy use a class with `#status` (see **Classes in Depth**) or a closure.
- `Object.defineProperty(obj, 'x', { get() {...} })` adds accessors to existing objects.

## 10. freeze, seal and preventExtensions

| Method | Add props | Delete props | Change values | Check |
| --- | --- | --- | --- | --- |
| `Object.preventExtensions` | No | Yes | Yes | `Object.isExtensible` |
| `Object.seal` | No | No | Yes | `Object.isSealed` |
| `Object.freeze` | No | No | No | `Object.isFrozen` |

```js
// Strict mode (ES modules)
const STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);
STATUSES.push('Lost');      // TypeError: Cannot add property 4, object is not extensible

const config = Object.freeze({ apiUrl: 'https://localhost:7080/api', retry: { count: 3 } });
config.apiUrl = 'x';        // TypeError: Cannot assign to read only property 'apiUrl'
config.retry.count = 10;    // WORKS: freeze is SHALLOW
config.retry.count;         // → 10

const sealed = Object.seal({ id: 1 });
sealed.id = 2;              // allowed
sealed.extra = 1;           // TypeError: Cannot add property extra, object is not extensible
delete sealed.id;           // TypeError: Cannot delete property 'id'
```

In non-strict (sloppy) scripts these violations fail **silently**; ES modules and classes are always strict, so they throw.

**Deep freeze**

```js
function deepFreeze(obj) {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) deepFreeze(value);
  }
  return Object.freeze(obj);
}
```

Freezing is a run-time guard. For compile-time immutability, TypeScript's `readonly` and `as const` are the usual choice. **Coming from C#:** `Object.freeze` is like making every field `readonly` on one instance; there is no equivalent of `ImmutableDictionary` built in.

## 11. Comparing Objects

Objects are compared by **reference**, never by content.

```js
const a = { id: 1002 };
const b = { id: 1002 };
a === b;              // → false   (different objects)
a == b;               // → false
const c = a;
a === c;              // → true    (same reference)
```

Ways to compare content:

```js
// 1. Compare the fields that matter (best: explicit and fast)
const sameClaim = (x, y) => x.id === y.id && x.status === y.status;

// 2. JSON comparison: quick but key order matters and types are lost
JSON.stringify({ a: 1, b: 2 }) === JSON.stringify({ b: 2, a: 1 });   // → false

// 3. A deep-equal helper from a library (lodash isEqual), or Node's util.isDeepStrictEqual
import { isDeepStrictEqual } from 'node:util';
isDeepStrictEqual({ a: 1, b: 2 }, { b: 2, a: 1 });   // → true
```

Reference equality is a feature: React, Redux and memoisation detect changes cheaply with `===`, which is why you create new objects instead of mutating.

**Coming from C#:** like classes (reference equality by default), not records (value equality). There is no `Equals`/`GetHashCode` override to change it.

## 12. Optional Chaining on Nested Objects

API data is often partially filled. `?.` stops and returns `undefined` when the left side is `null` or `undefined`.

```js
const claim = {
  id: 1002,
  patient: { name: 'Ravi Kumar', address: { city: 'Pune' } },
  documents: [],
};

claim.patient?.address?.city;            // → 'Pune'
claim.policy?.number;                    // → undefined   (no TypeError)
claim.policy?.number ?? 'N/A';           // → 'N/A'
claim.documents?.[0]?.fileName;          // → undefined   (bracket form)
claim.getSummary?.();                    // → undefined   (call only if the method exists)

// Destructuring with defaults for nested data
const { patient: { address: { city = 'Unknown' } = {} } = {} } = claim;
city;                                    // → 'Pune'
```

Use `?.` where `null` is a legitimate state. Do not sprinkle it everywhere: if a value must exist, let the error surface early. Details in **Operators & Type Coercion**.

## 13. Objects vs Map (Preview)

Plain objects are great for **records with known fields** (a claim, config, DTOs). For **dictionaries with dynamic keys** (counts, caches, lookups by id) a `Map` is usually better.

| | Plain object | `Map` |
| --- | --- | --- |
| Key types | Strings and symbols | Any value (numbers, objects) |
| Inherited keys | Yes (`constructor`, `toString`) | No |
| Size | `Object.keys(o).length` | `map.size` |
| Iteration order | Integer keys first, then insertion | Insertion |
| JSON | Native | Must convert |
| Frequent add/delete | Slower | Optimised |

```js
const counts = {};
counts['constructor'] ??= 0;    // does nothing: counts.constructor already exists (inherited Object function)!
const safe = Object.create(null);   // a dictionary with no prototype avoids that
const better = new Map();           // or just use a Map
```

Full coverage in **Maps, Sets, WeakMap & WeakSet**.

## 14. Practice

**1. Pick a subset of keys from an object (`pick(obj, ['id', 'status'])`).**

```js
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(obj, k)).map(k => [k, obj[k]]));
pick({ id: 1002, patient: 'Ravi Kumar', status: 'Pending' }, ['id', 'status']);
// → { id: 1002, status: 'Pending' }
```

**2. Write `omit(obj, keys)` without mutating.**

```js
const omit = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
omit({ id: 1002, token: 'secret', status: 'Pending' }, ['token']);   // → { id: 1002, status: 'Pending' }
```

**3. Approve claim 1002 immutably in a nested state object.**

```js
const state = { claims: { 1002: { id: 1002, status: 'Pending', approved: null } }, loading: false };
const next = {
  ...state,
  claims: { ...state.claims, 1002: { ...state.claims[1002], status: 'Approved', approved: 120000 } },
};
state.claims[1002].status;   // → 'Pending'   (original untouched)
next.claims[1002].status;    // → 'Approved'
```

**4. Add a read-only, non-enumerable `createdAt` to an object and show it is hidden from JSON.**

```js
const c = { id: 1007 };
Object.defineProperty(c, 'createdAt', { value: '2025-09-02', enumerable: false });
JSON.stringify(c);   // → '{"id":1007}'
c.createdAt;         // → '2025-09-02'
```

**5. Predict the output.**

```js
const frozen = Object.freeze({ h: { city: 'Pune' } });
frozen.h.city = 'Mumbai';
console.log(frozen.h.city);                  // → Mumbai (freeze is shallow)
console.log({ ...{ a: 1, b: 2 }, ...{ b: 3 } });   // → { a: 1, b: 3 }
console.log('toString' in {}, Object.hasOwn({}, 'toString'));   // → true false
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Objects are dynamic bags of string/symbol-keyed properties; `const` does not make them immutable.
- Use shorthand properties, method shorthand and computed keys `{ [key]: value }`.
- Use bracket access for dynamic or non-identifier keys; all keys become strings.
- `in` checks the prototype chain; `Object.hasOwn` (ES2022) checks own properties only.
- `Object.entries` → array methods → `Object.fromEntries` transforms objects.
- Spread and `Object.assign` are shallow; `Object.assign` mutates its target.
- Property descriptors (`writable`, `enumerable`, `configurable`) control behaviour; `defineProperty` defaults them to `false`.
- Getters/setters look like fields but run code.
- `freeze`, `seal` and `preventExtensions` are shallow; violations throw only in strict mode.
- Objects compare by reference; compare fields or use a deep-equal helper.
- Use a `Map` for dynamic dictionaries, especially with non-string keys.

**Cheat sheet**

```js
const o = { id, status, [key]: value, method() {}, get total() { return 1; } };
o.prop; o['prop-name']; o[dynamicKey]; o?.a?.b ?? 'default'; o.fn?.();
'k' in o; Object.hasOwn(o, 'k'); delete o.k;
const { k, ...rest } = o;                       // omit k immutably
Object.keys(o); Object.values(o); Object.entries(o);
Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
const copy = { ...o, changed: 1 };              // shallow
Object.assign(target, src);                      // mutates target
structuredClone(o);                              // deep copy
Object.defineProperty(o, 'id', { value: 1, writable: false, enumerable: false });
Object.freeze(o); Object.seal(o); Object.preventExtensions(o);
Object.isFrozen(o);
a === b;                                         // reference equality
```

**Checklist**

- [ ] Use shorthand properties, methods and computed keys
- [ ] Explain dot vs bracket access and that keys become strings
- [ ] Explain `in` vs `Object.hasOwn` vs `hasOwnProperty`
- [ ] Transform a lookup object with `entries` / `fromEntries`
- [ ] Explain why a spread copy shares nested objects and how to fix it
- [ ] Use `defineProperty` and explain the three descriptor flags
- [ ] Write a getter and a validating setter
- [ ] Compare `freeze`, `seal`, `preventExtensions` and write `deepFreeze`
- [ ] Explain reference equality and how to compare objects by value

**Interview questions (short answers)**

1. **What are computed property names?** Keys written as `[expression]` in an object literal, evaluated at run time.
2. **Dot vs bracket notation?** Dot needs a fixed valid identifier; brackets accept any string expression or variable.
3. **`in` vs `Object.hasOwn`?** `in` includes inherited properties; `Object.hasOwn` checks only the object's own properties.
4. **Why prefer `Object.hasOwn` over `hasOwnProperty`?** It works on null-prototype objects and cannot be shadowed by a property named `hasOwnProperty`.
5. **How do you iterate an object?** `for (const [k, v] of Object.entries(obj))`; avoid `for...in` because it includes inherited enumerable keys.
6. **Spread vs `Object.assign`?** Spread creates a new object; `Object.assign` copies into and mutates its target (and triggers setters). Both are shallow.
7. **What is a shallow copy problem?** Nested objects are shared, so changing them through the copy changes the original.
8. **What are property descriptors?** Attributes of a property: `value`/`get`/`set` plus `writable`, `enumerable`, `configurable`.
9. **`Object.freeze` vs `Object.seal`?** Freeze blocks adding, deleting and changing; seal blocks adding and deleting but allows changing values. Both are shallow.
10. **Does `const` make an object immutable?** No; it only prevents reassigning the variable.
11. **How are objects compared?** By reference; two objects with the same content are not `===`.
12. **What is optional chaining?** `?.` returns `undefined` instead of throwing when the left side is `null`/`undefined`.
13. **When use a Map instead of an object?** For dynamic keys, non-string keys, frequent add/remove, and when you need `size` and guaranteed insertion order.
14. **What does a getter do?** Runs a function when the property is read, so a computed value looks like a field.
