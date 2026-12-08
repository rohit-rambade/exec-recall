# Iterators & Generators

The iteration protocol is what makes `for...of`, spread and destructuring work on arrays, strings, Maps, Sets and your own objects. This page covers the protocol, a custom `ClaimPages` paginator, generators, lazy infinite sequences, async iteration over a paged API, ES2025 iterator helpers, and the comparison with C# `IEnumerable` and `yield return`.

## 1. The Iteration Protocol

Two small contracts:

| Protocol | Requirement |
| --- | --- |
| **Iterable** | Has a method at key `Symbol.iterator` that returns an iterator |
| **Iterator** | Has a `next()` method returning `{ value, done }` |

```js
const statuses = ['Pending', 'Approved'];
const it = statuses[Symbol.iterator]();   // ask the iterable for an iterator

it.next();   // → { value: 'Pending', done: false }
it.next();   // → { value: 'Approved', done: false }
it.next();   // → { value: undefined, done: true }
it.next();   // → { value: undefined, done: true }   (stays done)
```

`for...of` does exactly this for you:

```js
for (const s of statuses) console.log(s);

// is roughly
const iter = statuses[Symbol.iterator]();
let step;
while (!(step = iter.next()).done) {
  const s = step.value;
  console.log(s);
}
```

**Optional methods**: `return()` is called when a consumer stops early (`break`, `return`, `throw` inside `for...of`, or destructuring that does not consume everything), so the iterator can clean up. `throw()` is used by generators.

**Built-in iterables**: `Array`, `String` (by code point, so emoji are not split), `Map` (`[key, value]` pairs), `Set`, `TypedArray`, `arguments`, `NodeList`, the results of `map.keys()`/`values()`/`entries()`, `array.entries()`, `string.matchAll()`, and generator objects.

**Plain objects are not iterable**: `for (const x of { a: 1 })` throws `TypeError: {(intermediate value)} is not iterable`. Use `Object.keys/values/entries`.

**What consumes iterables**

```js
for (const x of iterable) {}            // loop
[...iterable];                          // spread into array
const [a, b] = iterable;                // destructuring
Array.from(iterable, mapFn);            // array with optional map
new Map(iterable); new Set(iterable);   // collections
Promise.all(iterable);                  // promise combinators
Object.fromEntries(iterable);           // object from [k, v] pairs
yield* iterable;                        // delegation inside generators
```

## 2. A Custom Iterable: `ClaimPages`

A paginator that yields one page (array) of claims at a time.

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

class ClaimPages {
  constructor(items, pageSize = 3) {
    this.items = items;
    this.pageSize = pageSize;
  }

  [Symbol.iterator]() {
    let index = 0;                                  // state lives in the iterator, not the iterable
    const { items, pageSize } = this;
    return {
      next() {
        if (index >= items.length) return { value: undefined, done: true };
        const page = items.slice(index, index + pageSize);
        index += pageSize;
        return { value: page, done: false };
      },
      return() {                                    // optional: called on early exit
        console.log('paginator closed early');
        return { value: undefined, done: true };
      },
      [Symbol.iterator]() { return this; },         // make the iterator itself iterable (convention)
    };
  }
}

const pages = new ClaimPages(claims, 3);

for (const page of pages) {
  console.log(page.map(c => c.id));
}
// → [1001, 1002, 1003]
// → [1004, 1005, 1006]
// → [1007]

console.log([...pages].length);   // → 3   (a fresh iterator each time: the iterable is reusable)

for (const page of pages) {
  console.log('first page only', page.length);
  break;                          // triggers return()
}
// → first page only 3
// → paginator closed early
```

**Iterable vs iterator**: an **iterable** (like an array or `ClaimPages`) can be iterated many times because each `[Symbol.iterator]()` call creates a fresh iterator. An **iterator** is a one-shot cursor. Generator objects are both, and are therefore single-use.

## 3. Generators

A **generator function** (`function*`) returns a generator object, which is an iterator **and** iterable. Its body runs lazily: execution pauses at each `yield` and resumes on the next `next()` call.

```js
function* statusFlow() {
  console.log('start');
  yield 'Pending';
  console.log('after Pending');
  yield 'Approved';
  yield 'Settled';
  return 'done';           // return value: sets done: true
}

const gen = statusFlow();  // nothing runs yet: no 'start' logged
gen.next();   // logs 'start'          → { value: 'Pending', done: false }
gen.next();   // logs 'after Pending'  → { value: 'Approved', done: false }
gen.next();   //                       → { value: 'Settled', done: false }
gen.next();   //                       → { value: 'done', done: true }
gen.next();   //                       → { value: undefined, done: true }
```

**`for...of` and spread ignore the return value** (they stop when `done` is `true`):

```js
[...statusFlow()];   // logs start/after Pending → ['Pending', 'Approved', 'Settled']   (no 'done')
```

**Generators make custom iterables trivial**. `ClaimPages` rewritten:

```js
class ClaimPages {
  constructor(items, pageSize = 3) { this.items = items; this.pageSize = pageSize; }

  *[Symbol.iterator]() {                         // generator method
    for (let i = 0; i < this.items.length; i += this.pageSize) {
      yield this.items.slice(i, i + this.pageSize);
    }
  }
}
[...new ClaimPages(claims, 4)].map(p => p.length);   // → [4, 3]
```

Early exit cleanup in a generator uses `try...finally` (the `finally` runs when the consumer calls `return()`):

```js
function* readClaims() {
  try {
    for (const c of claims) yield c;
  } finally {
    console.log('cleanup (close file/connection)');
  }
}
for (const c of readClaims()) { if (c.id === 1002) break; }
// → cleanup (close file/connection)
```

**`yield*` delegates** to another iterable or generator:

```js
function* pending() { yield* claims.filter(c => c.status === 'Pending').map(c => c.id); }
function* settled() { yield* claims.filter(c => c.status === 'Settled').map(c => c.id); }

function* worklist() {
  yield 'Pending:';
  yield* pending();
  yield 'Settled:';
  const result = yield* settled();   // yield* evaluates to the delegate's return value (undefined here)
}
[...worklist()];
// → ['Pending:', 1002, 1007, 'Settled:', 1001, 1005, 1006]
```

**Recursive generators** for trees:

```js
function* walk(node, depth = 0) {
  yield `${'  '.repeat(depth)}${node.name}`;
  for (const child of node.children ?? []) yield* walk(child, depth + 1);
}
const tree = { name: 'Hospitals', children: [{ name: 'City Care' }, { name: 'Lifeline', children: [{ name: 'Ward 3' }] }] };
console.log([...walk(tree)].join('\n'));
```

```text
Hospitals
  City Care
  Lifeline
    Ward 3
```

**Syntax notes**: `function* name()`, `const g = function* () {}`, methods `*name() {}`, and `async function*`. There are **no arrow generators**.

## 4. Lazy Infinite Sequences

Because generators produce values on demand, they can describe infinite sequences safely, as long as the consumer stops.

```js
function* idSequence(start = 1008) {
  let id = start;
  while (true) yield id++;          // infinite, but lazy
}

const ids = idSequence();
ids.next().value;   // → 1008
ids.next().value;   // → 1009

// Take a few without ever building an infinite array
function* take(iterable, n) {
  if (n <= 0) return;
  for (const x of iterable) {
    yield x;
    if (--n === 0) return;           // return() closes the source too
  }
}
[...take(idSequence(2001), 3)];      // → [2001, 2002, 2003]

// [...idSequence()];                // never finishes: out of memory
```

**Lazy pipelines** do the minimum work, unlike eager array chains:

```js
function* filter(iterable, pred) { for (const x of iterable) if (pred(x)) yield x; }
function* map(iterable, fn)      { for (const x of iterable) yield fn(x); }

let checks = 0;
const firstBig = take(
  filter(claims, c => { checks++; return c.amount > 100000; }),
  1,
);
console.log([...firstBig].map(c => c.id), 'checks:', checks);   // → [1002] checks: 2
// An array .filter(...)[0] would have checked all 7 claims.
```

ES2025 iterator helpers (section 7) provide these `map`/`filter`/`take` methods natively.

## 5. Two-Way Communication with `next(value)`

`yield` is an expression: the value passed to the **next** `next(value)` call becomes the result of the paused `yield`. The first `next()` only starts the generator, so a value passed to it is ignored.

```js
function* approvalConversation() {
  const amount = yield 'How much to approve for 1002?';
  const note = yield `Approving ${amount}. Any note?`;
  return `Approved ${amount} (${note})`;
}

const conv = approvalConversation();
conv.next().value;              // → 'How much to approve for 1002?'
conv.next(100000).value;        // → 'Approving 100000. Any note?'
conv.next('docs verified');     // → { value: 'Approved 100000 (docs verified)', done: true }
```

`gen.throw(error)` resumes with an exception at the paused `yield`; `gen.return(value)` finishes it early (running `finally` blocks).

This mechanism powered libraries such as co and redux-saga, and it is how `async/await` was first emulated (await = yield a promise, resume with its result). Today, prefer `async/await` (see Async/Await) for async flows; use two-way generators rarely.

## 6. Async Iterators and `for await...of`

An **async iterator**'s `next()` returns a **promise** of `{ value, done }`. Async iterables use `Symbol.asyncIterator`, and `async function*` creates them easily. Consume with `for await...of` (inside an async function or module top level).

**Paging through `GET /api/claims?page=n`**

Assume the API returns `{ items: [...], page: 1, totalPages: 3 }`.

```js
async function* fetchClaimPages(baseUrl = 'https://localhost:7080/api/claims', { pageSize = 50, signal } = {}) {
  let page = 1;
  let totalPages = 1;
  do {
    const res = await fetch(`${baseUrl}?page=${page}&pageSize=${pageSize}`, { signal });
    if (!res.ok) throw new Error(`GET page ${page} failed: ${res.status}`);
    const body = await res.json();
    totalPages = body.totalPages;
    yield body.items;                 // one page at a time; the next request starts only when asked
    page++;
  } while (page <= totalPages);
}

// Flatten pages into individual claims
async function* fetchAllClaims(options) {
  for await (const items of fetchClaimPages(undefined, options)) {
    yield* items;                     // yield* on a sync iterable inside an async generator works
  }
}

// Consumer: stops fetching as soon as it finds what it needs
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
let pendingTotal = 0;
for await (const claim of fetchAllClaims({ pageSize: 2 })) {
  if (claim.status === 'Pending') pendingTotal += claim.amount;
  if (claim.id === 1004) break;       // breaks out: no more pages are requested
}
console.log(inr.format(pendingTotal));   // with the sample data → '₹1,20,000.00' (only 1002 seen before 1004)
```

**Benefits**: pages are requested **lazily** and **in sequence**, memory holds only one page, and the consumer controls when to stop. Add an `AbortController` signal to cancel an in-flight request.

**Other async iterables you will meet**

```js
// Streams: a fetch response body (browsers and Node 18+)
const res = await fetch('https://localhost:7080/api/claims/export');
for await (const chunk of res.body) { /* Uint8Array chunks */ }   // async iteration of ReadableStream: Node yes, check browser support (MDN)

// Node: read a file line by line
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: createReadStream('claims.csv') })) { /* ... */ }

// Node event streams
import { on } from 'node:events';
// for await (const [event] of on(emitter, 'claim')) { ... }
```

**`for await` also works over sync iterables of promises**, awaiting each in order. For parallel work, use `Promise.all` instead:

```js
const ids = [1001, 1002, 1003];
// Awaited one by one, in order (note: map has already started ALL requests):
for await (const claim of ids.map(id => fetch(`https://localhost:7080/api/claims/${id}`).then(r => r.json()))) {
  // if one rejects while you are still awaiting an earlier one, you can get an unhandled rejection
}
// Parallel and simple:
const all = await Promise.all(ids.map(id => fetch(`https://localhost:7080/api/claims/${id}`).then(r => r.json())));
```

`Array.fromAsync(asyncIterable)` (ES2024) collects an async iterable into an array: `await Array.fromAsync(fetchAllClaims())`.

## 7. ES2025 Iterator Helpers

ES2025 added a global `Iterator` and helper methods on `Iterator.prototype`, so every built-in iterator (array iterators, Map/Set iterators, generators) gets **lazy** `map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray`, `forEach`, `some`, `every` and `find`. Supported in current Chrome/Edge, Firefox and Safari and in Node 22+; check browser support (caniuse / MDN) if you target older browsers. **Async** iterator helpers are a separate, later proposal and not yet standard.

```js
function* idSequence(start = 1008) { let id = start; while (true) yield id++; }

idSequence()
  .filter(id => id % 2 === 0)
  .map(id => `CLM-${id}`)
  .take(3)
  .toArray();
// → ['CLM-1008', 'CLM-1010', 'CLM-1012']     (works on an infinite source because it is lazy)

claims.values()                                // array → iterator
  .filter(c => c.status === 'Settled')
  .drop(1)                                     // skip the first match
  .map(c => c.id)
  .toArray();
// → [1005, 1006]

new Map([[1002, 'Pending'], [1007, 'Pending'], [1003, 'Approved']])
  .keys()
  .some(id => id > 1005);                      // → true

claims.values().reduce((sum, c) => sum + c.amount, 0);   // → 605000
```

**`Iterator.from(obj)`** wraps any iterator or iterable (including ones that don't inherit from `Iterator.prototype`, like the hand-written iterator in section 2) so the helpers are available:

```js
Iterator.from(new ClaimPages(claims, 3))       // any iterable
  .map(page => page.length)
  .toArray();                                  // → [3, 3, 1]

Iterator.from({                                // a bare iterator object with next()
  n: 0,
  next() { return this.n < 3 ? { value: this.n++, done: false } : { value: undefined, done: true }; },
}).toArray();                                  // → [0, 1, 2]
```

| | Array methods | Iterator helpers |
| --- | --- | --- |
| Evaluation | Eager: each step builds an array | Lazy: one item flows through all steps at a time |
| Infinite sources | No | Yes (with `take`/`find`/`some`) |
| Result | Array | Iterator (call `toArray()` to materialise) |
| Reusable | Yes | No: an iterator is consumed once |
| Index argument in callbacks | Yes (`(x, i, arr)`) | Counter `(x, i)`; no array |
| Like C# | `ToList()` after every step | LINQ deferred execution |

## 8. Generators vs Arrays: Memory and Performance

```js
// Eager: builds a 1,000,000-element array, then a filtered array, then a mapped array
const eager = Array.from({ length: 1_000_000 }, (_, i) => i)
  .filter(n => n % 2 === 0)
  .map(n => n * 2)
  .slice(0, 5);

// Lazy: touches only the first 9 numbers, holds no big arrays
function* range(start, end) { for (let i = start; i < end; i++) yield i; }
const lazy = range(0, 1_000_000)
  .filter(n => n % 2 === 0)
  .map(n => n * 2)
  .take(5)
  .toArray();
// both → [0, 4, 8, 12, 16]
```

| Use arrays when | Use generators/iterators when |
| --- | --- |
| Data is small and already in memory | Data is large, streamed, paged or infinite |
| You need random access, `length`, sorting, reuse | You process items once, in order |
| You need maximum raw speed over every element (tight loops over arrays are highly optimised) | You may stop early and want to skip unnecessary work |
| Several consumers read the same data | You want to produce items on demand (ids, pages, tree walks) |

Generators have per-item overhead (each `next()` is a function call creating a result object), so a lazy pipeline over a small in-memory array is usually **slower** than `filter`/`map`. Choose laziness for memory, early exit and streams, not for speed on small data.

## 9. Coming from C#

| C# | JavaScript |
| --- | --- |
| `IEnumerable<T>` | Iterable (`[Symbol.iterator]()`) |
| `IEnumerator<T>` with `MoveNext()` + `Current` | Iterator with `next()` returning `{ value, done }` |
| `foreach` | `for...of` |
| `yield return x;` | `yield x;` |
| `yield break;` | `return;` |
| Iterator method returning `IEnumerable<T>` | `function*` |
| `IDisposable` on enumerator, `finally` runs on early exit | `return()` on iterator, `finally` runs on early exit |
| Deferred LINQ (`Where`, `Select`, `Take`) | ES2025 iterator helpers (`filter`, `map`, `take`) |
| `ToList()` / `ToArray()` | `toArray()`, `[...it]`, `Array.from(it)` |
| `IAsyncEnumerable<T>` + `await foreach` | Async iterable + `for await...of` |
| `async IAsyncEnumerable<T>` method with `yield return` | `async function*` |
| `[EnumeratorCancellation] CancellationToken` | `AbortSignal` passed in |
| Re-enumerating an iterator method re-runs it | Calling the generator function again creates a new run; a single generator object is one-shot |

```csharp
public async IAsyncEnumerable<Claim> GetAllClaims([EnumeratorCancellation] CancellationToken ct = default)
{
    for (var page = 1; ; page++)
    {
        var result = await _http.GetFromJsonAsync<PagedResult<Claim>>($"api/claims?page={page}", ct);
        foreach (var c in result!.Items) yield return c;
        if (page >= result.TotalPages) yield break;
    }
}
await foreach (var c in GetAllClaims()) { /* ... */ }
```

The JavaScript `fetchAllClaims` in section 6 is a line-for-line match of this pattern.

## 10. Practice

**1. Iterable range.** Make `range(start, end, step = 1)` return an object that is iterable many times (not a one-shot generator).

```js
const range = (start, end, step = 1) => ({
  *[Symbol.iterator]() { for (let i = start; i < end; i += step) yield i; },
});
const r = range(1001, 1008, 2);
console.log([...r], [...r]);   // → [1001, 1003, 1005, 1007] [1001, 1003, 1005, 1007]
```

**2. Chunk generator.** Write `chunk(iterable, size)` that yields arrays of `size` items from any iterable.

```js
function* chunk(iterable, size) {
  let batch = [];
  for (const x of iterable) {
    batch.push(x);
    if (batch.length === size) { yield batch; batch = []; }
  }
  if (batch.length) yield batch;
}
[...chunk(claims.map(c => c.id), 3)];
// → [[1001, 1002, 1003], [1004, 1005, 1006], [1007]]
```

**3. Predict.**

```js
function* g() {
  const x = yield 1;
  const y = yield x * 2;
  return x + y;
}
const it = g();
console.log(it.next(5).value, it.next(10).value, it.next(3).value, it.next().done);
```

```text
1 20 13 true
```

The first `next(5)` value is ignored (it only starts the generator); `x = 10`, so the second yield is 20; `y = 3`, so the return is 13.

**4. Iterator helpers.** Using `Iterator.prototype` helpers, get the patients of the first two claims above ₹50,000.

```js
claims.values()
  .filter(c => c.amount > 50000)
  .map(c => c.patient)
  .take(2)
  .toArray();
// → ['Ravi Kumar', 'Sunita Shah']   (1002 and 1004)
```

**5. Async generator.** Write `poll(id, intervalMs)` that yields the status of a claim from `GET /api/claims/{id}` until it is no longer `'Pending'`.

```js
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function* poll(id, intervalMs = 5000) {
  while (true) {
    const res = await fetch(`https://localhost:7080/api/claims/${id}`);
    const { status } = await res.json();
    yield status;
    if (status !== 'Pending') return;
    await sleep(intervalMs);
  }
}
// for await (const status of poll(1002)) console.log(status);
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Iterable = has `[Symbol.iterator]()`; iterator = has `next()` returning `{ value, done }`.
- `for...of`, spread, destructuring, `Array.from`, `Map`/`Set` constructors and `Promise.all` all consume iterables.
- Plain objects are not iterable; use `Object.entries`.
- Generators (`function*`) pause at `yield`, run lazily, and are one-shot iterators; their `return` value is ignored by `for...of`.
- `yield*` delegates to another iterable and evaluates to its return value.
- Early exit calls `return()`; put cleanup in `try...finally` inside generators.
- Infinite generators are safe only with a consumer that stops (`take`, `break`, `find`).
- `async function*` + `for await...of` is the clean way to page through APIs and read streams.
- ES2025 iterator helpers add lazy `map`/`filter`/`take`/`drop`/`toArray`; `Iterator.from` adapts any iterable. Async helpers are not standard yet.
- Laziness saves memory and allows early exit, but has per-item overhead; arrays win for small in-memory data.

**Cheat sheet**

```js
const it = arr[Symbol.iterator](); it.next();        // { value, done }

const iterable = { *[Symbol.iterator]() { yield 1; yield 2; } };

function* gen() { const x = yield 1; yield* other(); return 'end'; }
const g = gen(); g.next(); g.next(42); g.return(); g.throw(new Error());

function* ids(n = 1) { while (true) yield n++; }    // infinite, lazy

ids().filter(n => n % 2).map(n => n * 10).take(3).toArray();   // ES2025 helpers
Iterator.from(iterable).drop(1).toArray();

async function* pages(url) { /* await fetch ...; yield items; */ }
for await (const page of pages(url)) { if (done) break; }
const all = await Array.fromAsync(pages(url));       // ES2024
```

**Checklist**

- [ ] Explain the iterable and iterator protocols
- [ ] Call `next()` manually and describe each result
- [ ] Build `ClaimPages` with a hand-written iterator and with a generator
- [ ] Use `try...finally` to clean up when a consumer breaks early
- [ ] Use `yield*` to delegate and to walk a tree recursively
- [ ] Create an infinite id generator and take a few values safely
- [ ] Page through `GET /api/claims?page=n` with an async generator and `for await`
- [ ] Use ES2025 iterator helpers and `Iterator.from`
- [ ] Map each JS concept to C# `IEnumerable`, `yield return` and `IAsyncEnumerable`

**Interview questions (short answers)**

1. **What makes an object iterable?** A `[Symbol.iterator]` method returning an iterator with a `next()` method.
2. **What does `next()` return?** An object `{ value, done }`.
3. **Iterable vs iterator?** An iterable produces iterators (and can be iterated repeatedly); an iterator is a one-time cursor.
4. **What is a generator?** A function declared with `function*` that returns an iterator and pauses at each `yield`.
5. **What does `yield*` do?** Delegates to another iterable or generator, yielding all its values.
6. **Does `for...of` see a generator's return value?** No; it stops when `done` is `true` and ignores that value.
7. **How does a generator clean up on `break`?** `for...of` calls `return()`, which runs the generator's `finally` blocks.
8. **What does `next(value)` do?** Resumes the generator, making `value` the result of the paused `yield` expression.
9. **Why use generators for infinite sequences?** They compute values lazily, so only what is consumed is created.
10. **What is an async iterator?** One whose `next()` returns a promise; consumed with `for await...of`, created with `async function*`.
11. **How would you page through a REST API lazily?** An `async function*` that fetches page n, yields its items, and continues while pages remain.
12. **What are ES2025 iterator helpers?** Lazy `map`, `filter`, `take`, `drop`, `flatMap`, `reduce`, `toArray` and others on `Iterator.prototype`, plus `Iterator.from`.
13. **Are plain objects iterable?** No; iterate `Object.keys`, `values` or `entries`.
14. **Generators vs arrays?** Generators save memory and allow early exit and infinite data; arrays are faster for small in-memory data and support random access and reuse.
15. **C# equivalent of `function*` and `yield`?** An iterator method returning `IEnumerable<T>` with `yield return`; `async function*` maps to `IAsyncEnumerable<T>`.
