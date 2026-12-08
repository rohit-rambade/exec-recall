# JavaScript Coding Challenges

Twenty-five classic "implement it yourself" interview problems with clean solutions, explanations and complexity: timing utilities, cloning and equality, functional helpers, promise utilities, data structures, polyfills and small metaprogramming tasks.

## 1. How to Approach These

1. **Clarify**: inputs, edge cases (empty, `null`, cycles, errors), whether to preserve `this`, sync vs async.
2. **State the signature** and a quick example before coding.
3. **Write the simple correct version first**, then mention improvements (cancel, flush, limits).
4. **Test out loud** with one normal and one edge case.
5. **Give complexity** and trade-offs.

**Coming from C#:** many of these exist in .NET out of the box (`Task.WhenAll`, `Lazy<T>`, `MemoryCache`, `SemaphoreSlim`, events). Interviewers want to see that you understand closures, `this`, the event loop and promises well enough to build them.

## 2. Timing and Function Utilities

### 1. Debounce

**Problem:** return a function that delays calling `fn` until `wait` ms have passed since the last call (e.g. search-as-you-type on patient name).

```js
function debounce(fn, wait) {
  let timerId;
  function debounced(...args) {
    clearTimeout(timerId);
    timerId = setTimeout(() => fn.apply(this, args), wait);
  }
  debounced.cancel = () => clearTimeout(timerId);
  return debounced;
}

const search = debounce((q) => console.log('search', q), 300);
search('Ra'); search('Rav'); search('Ravi');
// after 300 ms → search Ravi
```

**Explanation:** the closure keeps `timerId`; every call cancels the pending timer and starts a new one, so only the last call in a burst runs. A regular `function` (not an arrow) for `debounced` preserves the caller's `this`. Extensions: `leading` option (fire on the first call), `flush()`. **Complexity:** O(1) per call.

### 2. Throttle

**Problem:** call `fn` at most once every `wait` ms (e.g. scroll or resize handlers), including a trailing call with the latest arguments.

```js
function throttle(fn, wait) {
  let last = 0;
  let timerId = null;
  let pendingArgs = null;

  return function throttled(...args) {
    const now = Date.now();
    const remaining = wait - (now - last);
    if (remaining <= 0) {
      last = now;
      fn.apply(this, args);
    } else {
      pendingArgs = args;
      if (!timerId) {
        timerId = setTimeout(() => {
          last = Date.now();
          timerId = null;
          fn.apply(this, pendingArgs);
        }, remaining);
      }
    }
  };
}
```

**Explanation:** the first call runs immediately; calls inside the window only store the latest arguments and schedule one trailing call at the end of the window. **Debounce vs throttle:** debounce waits for a pause (fires once after the burst); throttle fires regularly during the burst. **Complexity:** O(1) per call.

### 3. Curry

**Problem:** `curry(fn)` lets you call `fn(a, b, c)` as `f(a)(b)(c)`, `f(a, b)(c)` or `f(a)(b, c)`.

```js
function curry(fn) {
  return function curried(...args) {
    if (args.length >= fn.length) return fn.apply(this, args);
    return (...more) => curried.apply(this, [...args, ...more]);
  };
}

const claimLabel = (hospital, id, status) => `${hospital}#${id} (${status})`;
const label = curry(claimLabel);
label('City Care')(1001)('Settled');    // → 'City Care#1001 (Settled)'
label('Lifeline', 1002)('Pending');     // → 'Lifeline#1002 (Pending)'
```

**Explanation:** collect arguments until the count reaches `fn.length` (number of declared parameters). Caveat: `fn.length` ignores default and rest parameters, so curry works only with fixed-arity functions. **Complexity:** O(n) argument copying per partial call.

### 4. Compose and Pipe

**Problem:** `pipe(f, g, h)(x)` = `h(g(f(x)))`; `compose(f, g, h)(x)` = `f(g(h(x)))`.

```js
const pipe = (...fns) => (input) => fns.reduce((acc, fn) => fn(acc), input);
const compose = (...fns) => (input) => fns.reduceRight((acc, fn) => fn(acc), input);

const pendingOnly = (cs) => cs.filter((c) => c.status === 'Pending');
const amounts = (cs) => cs.map((c) => c.amount);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

pipe(pendingOnly, amounts, sum)(claims);   // → 135000
compose(sum, amounts, pendingOnly)(claims); // → 135000
```

**Explanation:** pipe reads left to right (like LINQ chaining or the proposed `|>` operator); compose follows mathematical order. Async version: `(x) => fns.reduce((p, fn) => p.then(fn), Promise.resolve(x))`. **Complexity:** O(number of functions).

### 5. Memoize

**Problem:** cache results of an expensive pure function by its arguments.

```js
function memoize(fn, keyFn = (...args) => JSON.stringify(args)) {
  const cache = new Map();
  return function memoized(...args) {
    const key = keyFn(...args);
    if (cache.has(key)) return cache.get(key);
    const result = fn.apply(this, args);
    cache.set(key, result);
    return result;
  };
}

const slowFib = (n) => (n < 2 ? n : fastFib(n - 1) + fastFib(n - 2));
const fastFib = memoize(slowFib);
fastFib(50);   // → 12586269025, instantly (recursive calls go through the cache)
```

**Explanation:** `Map` + key function. `JSON.stringify` keys fail for functions, `undefined` vs missing, and object identity; pass a custom `keyFn` (or use a `WeakMap` for single object arguments). Only memoize **pure** functions. Unbounded caches leak memory; combine with the LRU cache (challenge 17) for a bound. **Complexity:** O(1) lookup plus key cost; O(n) memory.

### 6. Once

**Problem:** `once(fn)` runs `fn` only on the first call and returns the same result afterwards (e.g. initialise the claims cache).

```js
function once(fn) {
  let called = false;
  let result;
  return function (...args) {
    if (!called) {
      called = true;
      result = fn.apply(this, args);
      fn = null;                 // release the reference for GC
    }
    return result;
  };
}

const init = once(() => { console.log('loading'); return 42; });
init(); init();   // logs 'loading' once; both return 42
```

**Explanation:** set `called` **before** calling `fn` so a re-entrant call does not run it twice. **Complexity:** O(1).

### 7. Sleep

**Problem:** `await sleep(ms)`.

```js
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// with cancellation
const sleepAbortable = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(id); reject(signal.reason); }, { once: true });
  });

await sleep(500);
```

**Explanation:** wrap the callback API in a promise. Node also has `import { setTimeout } from 'node:timers/promises'`. It does not block the thread; only the current async function waits.

## 3. Cloning, Equality and Flattening

### 8. Deep Clone (Date, Map, Set, cycles)

**Problem:** deep copy a value including nested objects, arrays, `Date`, `Map`, `Set` and circular references.

```js
function deepClone(value, seen = new WeakMap()) {
  if (value === null || typeof value !== 'object') return value;   // primitives and functions
  if (seen.has(value)) return seen.get(value);                     // cycle: reuse the copy

  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);

  if (value instanceof Map) {
    const copy = new Map();
    seen.set(value, copy);
    for (const [k, v] of value) copy.set(deepClone(k, seen), deepClone(v, seen));
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set();
    seen.set(value, copy);
    for (const v of value) copy.add(deepClone(v, seen));
    return copy;
  }

  const copy = Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const key of Reflect.ownKeys(value)) {          // includes symbol keys
    copy[key] = deepClone(value[key], seen);
  }
  return copy;
}

const claim = { id: 1001, submitted: new Date('2026-03-01'), tags: new Set(['cashless']) };
claim.self = claim;
const copy = deepClone(claim);
copy.self === copy;                    // → true (cycle preserved)
copy.submitted !== claim.submitted;    // → true
```

**Explanation:** recursion with a `WeakMap` of original → copy handles cycles and shared references. The copy is registered **before** recursing into children. In real code prefer the built-in `structuredClone(value)` (handles Date, Map, Set, cycles, typed arrays; throws on functions and DOM nodes; drops prototypes/class identity). `JSON.parse(JSON.stringify(x))` loses Dates, Maps, `undefined` and fails on cycles. **Complexity:** O(n) time and space for n nodes.

### 9. Deep Equal

**Problem:** structural equality for primitives, arrays, plain objects, Dates, Maps and Sets.

```js
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;                     // handles NaN, same reference
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;

  if (a instanceof Date) return a.getTime() === b.getTime();
  if (a instanceof Map) {
    if (a.size !== b.size) return false;
    for (const [k, v] of a) if (!b.has(k) || !deepEqual(v, b.get(k))) return false;
    return true;
  }
  if (a instanceof Set) {
    if (a.size !== b.size) return false;
    for (const v of a) if (!b.has(v)) return false;     // primitive members; object members need a deeper search
    return true;
  }

  const keysA = Reflect.ownKeys(a);
  const keysB = Reflect.ownKeys(b);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]));
}

deepEqual({ id: 1, tags: ['a'] }, { id: 1, tags: ['a'] });   // → true
deepEqual([1, 2], { 0: 1, 1: 2 });                            // → false (different prototypes)
deepEqual(NaN, NaN);                                          // → true
```

**Explanation:** fast path with `Object.is`, then type and prototype checks, then compare key sets and recurse. Arrays work through the object branch (indexes and `length` are own keys). To support cycles, track visited pairs in a `WeakMap`. **Complexity:** O(n) over all nested values.

### 10. Flatten Array (recursive and iterative)

**Problem:** implement `flat(arr, depth = Infinity)`.

```js
// Recursive
function flatten(arr, depth = Infinity) {
  const result = [];
  for (const item of arr) {
    if (Array.isArray(item) && depth > 0) result.push(...flatten(item, depth - 1));
    else result.push(item);
  }
  return result;
}

// Iterative with an explicit stack (no recursion limit, full depth)
function flattenIterative(arr) {
  const stack = [...arr];
  const result = [];
  while (stack.length) {
    const item = stack.pop();
    if (Array.isArray(item)) stack.push(...item);
    else result.push(item);
  }
  return result.reverse();     // popping from the end reverses order
}

flatten([1, [2, [3, [4]]]]);          // → [1, 2, 3, 4]
flatten([1, [2, [3, [4]]]], 1);       // → [1, 2, [3, [4]]]
flattenIterative([1, [2, [3, [4]]]]); // → [1, 2, 3, 4]
```

**Explanation:** built-in equivalent is `arr.flat(depth)` (ES2019). The iterative version avoids stack overflow on very deep nesting. Note `push(...big)` can hit argument limits for huge arrays; use a loop then. **Complexity:** O(n) total elements.

### 11. Flatten Object Keys

**Problem:** turn nested objects into dot-path keys.

```js
function flattenObject(obj, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date)) {
      flattenObject(value, path, out);
    } else {
      out[path] = value;
    }
  }
  return out;
}

flattenObject({ id: 1002, patient: { name: 'Ravi Kumar', address: { city: 'Pune' } }, tags: ['urgent'] });
// → { id: 1002, 'patient.name': 'Ravi Kumar', 'patient.address.city': 'Pune', tags: ['urgent'] }
```

**Explanation:** depth-first recursion carrying the path. Decide with the interviewer how to treat arrays (keep as-is, or index paths like `tags.0`) and empty objects (they disappear here). Useful for form field names and CSV export. **Complexity:** O(n) keys.

## 4. Promise Utilities

### 12. `Promise.all` Polyfill

**Problem:** resolve with all results in input order, or reject on the first rejection.

```js
function promiseAll(iterable) {
  return new Promise((resolve, reject) => {
    const items = [...iterable];
    const results = new Array(items.length);
    let remaining = items.length;
    if (remaining === 0) return resolve([]);

    items.forEach((item, index) => {
      Promise.resolve(item).then((value) => {
        results[index] = value;                 // keep input order, not completion order
        if (--remaining === 0) resolve(results);
      }, reject);                               // first rejection wins; later calls are ignored
    });
  });
}

const [a, b] = await promiseAll([fetchClaim(1001), fetchClaim(1002)]);
```

**Explanation:** `Promise.resolve(item)` accepts non-promise values; store by index; a counter (not `results.length`) tracks completion. Calling `resolve`/`reject` more than once is a no-op, which gives "first rejection wins" for free. Related: `allSettled` stores `{status, value|reason}` and never rejects; `any` resolves on first success and rejects with `AggregateError` when all fail. **Complexity:** O(n).

### 13. `Promise.race` Polyfill

```js
function promiseRace(iterable) {
  return new Promise((resolve, reject) => {
    for (const item of iterable) Promise.resolve(item).then(resolve, reject);
  });
}
```

**Explanation:** the first settled promise (fulfilled or rejected) settles the result. An empty iterable returns a promise that stays pending forever (same as the built-in). **Complexity:** O(n).

### 14. Promise with Timeout

**Problem:** reject if a promise does not settle within `ms`.

```js
function withTimeout(promise, ms, message = `Timed out after ${ms} ms`) {
  let timerId;
  const timeout = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timerId));
}

await withTimeout(fetch('https://localhost:7080/api/claims'), 5000);
```

**Explanation:** race the work against a timer, and clear the timer either way so it does not keep Node alive. The original work is **not cancelled**; for `fetch`, prefer `fetch(url, { signal: AbortSignal.timeout(5000) })`, which actually aborts the request. **Complexity:** O(1).

### 15. Retry with Exponential Backoff

**Problem:** retry an async operation up to `retries` times, waiting longer each time.

```js
async function retry(fn, { retries = 3, baseMs = 200, factor = 2, shouldRetry = () => true } = {}) {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) throw err;
      const delay = baseMs * factor ** attempt;
      const jitter = Math.random() * delay * 0.2;            // avoid many clients retrying in sync
      await new Promise((r) => setTimeout(r, delay + jitter));
      attempt++;
    }
  }
}

const claims = await retry(async () => {
  const res = await fetch('https://localhost:7080/api/claims');
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}, { retries: 4, shouldRetry: (e) => !e.status || e.status >= 500 });   // do not retry 4xx
```

**Explanation:** delays 200, 400, 800, 1600 ms (+ jitter). `return await` inside `try` is essential: without `await`, a rejection would bypass the `catch`. Only retry idempotent or safe operations (GET, not a non-idempotent POST). **Coming from C#:** this is what Polly does. **Complexity:** O(retries) attempts.

### 16. Concurrency-Limited Async Pool

**Problem:** run many async tasks with at most `limit` running at once, returning results in input order (e.g. download 500 claim documents, 5 at a time).

```js
async function asyncPool(limit, items, iteratorFn) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const index = next++;                       // claim an index synchronously: no race
      results[index] = await iteratorFn(items[index], index);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

const ids = [1001, 1002, 1003, 1004, 1005, 1006, 1007];
const docs = await asyncPool(3, ids, (id) => fetch(`/api/claims/${id}`).then((r) => r.json()));
```

**Explanation:** start `limit` workers; each loops, taking the next index. Because JS is single-threaded, `next++` between awaits is safe. If any task rejects, `Promise.all` rejects (other workers keep running until they finish their current task; add an "aborted" flag if needed). **Coming from C#:** `SemaphoreSlim` + `Task.WhenAll`, or `Parallel.ForEachAsync` with `MaxDegreeOfParallelism`. **Complexity:** O(n) tasks, at most `limit` in flight.

## 5. Data Structures

### 17. LRU Cache with Map

**Problem:** a fixed-capacity cache that evicts the least recently used entry; `get` and `put` in O(1).

```js
class LRUCache {
  #capacity;
  #map = new Map();

  constructor(capacity) { this.#capacity = capacity; }

  get(key) {
    if (!this.#map.has(key)) return undefined;
    const value = this.#map.get(key);
    this.#map.delete(key);          // move to the end = most recently used
    this.#map.set(key, value);
    return value;
  }

  put(key, value) {
    if (this.#map.has(key)) this.#map.delete(key);
    this.#map.set(key, value);
    if (this.#map.size > this.#capacity) {
      const oldestKey = this.#map.keys().next().value;   // first key = least recently used
      this.#map.delete(oldestKey);
    }
  }

  get size() { return this.#map.size; }
}

const cache = new LRUCache(2);
cache.put(1001, 'Ravi'); cache.put(1002, 'Ravi');
cache.get(1001);                 // 1001 becomes most recent
cache.put(1003, 'Sunita');       // evicts 1002
cache.get(1002);                 // → undefined
```

**Explanation:** `Map` keeps insertion order, so delete + set moves a key to the end, and the first key is the oldest. The classic language-agnostic answer is a hash map + doubly linked list; mention it. **Complexity:** O(1) for `get` and `put`.

### 18. EventEmitter (on / off / emit / once)

```js
class EventEmitter {
  #events = new Map();     // name → array of listeners

  on(name, listener) {
    if (!this.#events.has(name)) this.#events.set(name, []);
    this.#events.get(name).push(listener);
    return () => this.off(name, listener);          // unsubscribe function
  }

  off(name, listener) {
    const list = this.#events.get(name);
    if (!list) return this;
    const i = list.findIndex((l) => l === listener || l.original === listener);
    if (i !== -1) list.splice(i, 1);
    if (list.length === 0) this.#events.delete(name);
    return this;
  }

  once(name, listener) {
    const wrapper = (...args) => {
      this.off(name, wrapper);
      listener.apply(this, args);
    };
    wrapper.original = listener;                    // so off(name, listener) still works
    return this.on(name, wrapper);
  }

  emit(name, ...args) {
    const list = this.#events.get(name);
    if (!list) return false;
    for (const listener of [...list]) listener.apply(this, args);   // copy: listeners may unsubscribe
    return true;
  }
}

const bus = new EventEmitter();
bus.on('approved', (c) => console.log('email', c.id));
bus.once('approved', (c) => console.log('first approval', c.id));
bus.emit('approved', { id: 1003 });   // → email 1003, first approval 1003
bus.emit('approved', { id: 1006 });   // → email 1006
```

**Explanation:** a `Map` of arrays; iterate over a **copy** so `once` listeners removing themselves do not skip the next listener. `on` returning an unsubscribe function is a nice touch (React effects use the same pattern). **Complexity:** `on` O(1), `off` O(k), `emit` O(k) for k listeners.

### 19. Observable / Reactive Object with Proxy

**Problem:** create an object that notifies subscribers whenever a property changes (the idea behind Vue's reactivity and MobX).

```js
function reactive(target, onChange) {
  const handler = {
    get(obj, key, receiver) {
      const value = Reflect.get(obj, key, receiver);
      return value && typeof value === 'object' ? new Proxy(value, handler) : value;   // deep, lazily
    },
    set(obj, key, value, receiver) {
      const old = obj[key];
      const ok = Reflect.set(obj, key, value, receiver);
      if (ok && !Object.is(old, value)) onChange({ key, old, value });
      return ok;
    },
    deleteProperty(obj, key) {
      const had = Object.hasOwn(obj, key);
      const ok = Reflect.deleteProperty(obj, key);
      if (had && ok) onChange({ key, old: undefined, value: undefined, deleted: true });
      return ok;
    },
  };
  return new Proxy(target, handler);
}

const claim = reactive({ id: 1002, status: 'Pending', approved: null, notes: [] }, (change) =>
  console.log(`${String(change.key)}: ${change.old} → ${change.value}`),
);
claim.status = 'Approved';      // → status: Pending → Approved
claim.approved = 110000;        // → approved: null → 110000
claim.status = 'Approved';      // no log (value unchanged)
claim.notes.push('checked');    // → 0: undefined → checked   (then length: 1 → 1 is skipped: unchanged)
```

**Explanation:** `set` trap intercepts writes, `Reflect.set` performs the default behaviour, and `Object.is` avoids notifications for no-op writes. Nested objects are wrapped on access (real libraries cache proxies in a `WeakMap` so the same nested object returns the same proxy). Note for `push`: the array sets index `0` (logged) then `length`, which is already 1 by then, so it is unchanged and not logged. See "Proxy, Reflect & Metaprogramming". **Complexity:** O(1) overhead per access.

## 6. Polyfills

### 20. `Array.prototype.myMap` and `myReduce`

```js
Object.defineProperty(Array.prototype, 'myMap', {
  value: function (callback, thisArg) {
    if (typeof callback !== 'function') throw new TypeError(`${callback} is not a function`);
    const result = new Array(this.length);
    for (let i = 0; i < this.length; i++) {
      if (i in this) result[i] = callback.call(thisArg, this[i], i, this);   // skip holes like the real map
    }
    return result;
  },
  writable: true,
  configurable: true,          // enumerable: false by default, so it does not appear in for...in
});

Object.defineProperty(Array.prototype, 'myReduce', {
  value: function (callback, ...init) {
    if (typeof callback !== 'function') throw new TypeError(`${callback} is not a function`);
    let i = 0;
    let acc;
    if (init.length > 0) {
      acc = init[0];
    } else {
      while (i < this.length && !(i in this)) i++;       // find the first real element
      if (i >= this.length) throw new TypeError('Reduce of empty array with no initial value');
      acc = this[i++];
    }
    for (; i < this.length; i++) {
      if (i in this) acc = callback(acc, this[i], i, this);
    }
    return acc;
  },
  writable: true,
  configurable: true,
});

[45000, 120000, 30000].myMap((n) => n / 1000);        // → [45, 120, 30]
[45000, 120000, 30000].myReduce((s, n) => s + n, 0);  // → 195000
[].myReduce((s, n) => s + n);                          // TypeError
```

**Explanation:** key details interviewers check: callback signature `(value, index, array)`, `thisArg`, skipping holes, distinguishing "no initial value" from `undefined` (`...init` rest parameter), and the empty-array TypeError. Using `defineProperty` keeps the method non-enumerable. **Do not** patch built-in prototypes in production code. **Complexity:** O(n).

### 21. `Function.prototype.myBind`

```js
Function.prototype.myBind = function (thisArg, ...boundArgs) {
  const target = this;
  if (typeof target !== 'function') throw new TypeError('Bind must be called on a function');

  function bound(...callArgs) {
    // When called with `new`, ignore thisArg and construct normally
    if (new.target) return new target(...boundArgs, ...callArgs);
    return target.apply(thisArg, [...boundArgs, ...callArgs]);
  }
  if (target.prototype) bound.prototype = Object.create(target.prototype);
  return bound;
};

const officer = { name: 'Asha', approve(id, amount) { return `${this.name} approved ${id} for ${amount}`; } };
const approve = officer.approve.myBind(officer, 1002);
approve(110000);              // → 'Asha approved 1002 for 110000'
setTimeout(approve, 0, 5);    // still has the right `this`
```

**Explanation:** capture the target function and bound `this`; combine partial arguments with call-time arguments; handle `new` (the real `bind` ignores the bound `this` when used as a constructor). Related: `call(thisArg, ...args)` and `apply(thisArg, argsArray)` invoke immediately; `bind` returns a new function. See "The this Keyword". **Complexity:** O(args).

## 7. Array and Object Helpers

### 22. Group By

```js
function groupBy(items, keyFn) {
  const groups = {};
  for (const item of items) {
    const key = typeof keyFn === 'function' ? keyFn(item) : item[keyFn];
    (groups[key] ??= []).push(item);
  }
  return groups;
}

groupBy(claims, 'status');
// → { Settled: [1001, 1005, 1006 claims], Pending: [1002, 1007], Approved: [1003], Rejected: [1004] }

// Built-in (ES2024):
Object.groupBy(claims, (c) => c.hospital);    // null-prototype object
Map.groupBy(claims, (c) => c.patient);        // Map, keys can be any value
```

**Explanation:** `??=` creates the bucket on first use. A plain `{}` is vulnerable to keys like `__proto__` from user data; use `Object.create(null)` or a `Map` (the built-ins already do). **Coming from C#:** LINQ `GroupBy` / `ToLookup`. **Complexity:** O(n).

### 23. Chunk Array

```js
function chunk(arr, size) {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('size must be a positive integer');
  const result = [];
  for (let i = 0; i < arr.length; i += size) result.push(arr.slice(i, i + size));
  return result;
}

chunk([1001, 1002, 1003, 1004, 1005, 1006, 1007], 3);
// → [[1001, 1002, 1003], [1004, 1005, 1006], [1007]]
```

**Explanation:** step by `size` and slice; the last chunk may be shorter. Useful for batching API calls. **Coming from C#:** LINQ `Chunk(3)` (.NET 6+). **Complexity:** O(n).

### 24. Unique By Key

```js
function uniqueBy(items, keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

uniqueBy(claims, (c) => c.patient).map((c) => c.id);   // → [1001, 1003, 1005, 1007] (first claim per patient)

// Last occurrence wins instead:
const lastPerPatient = [...new Map(claims.map((c) => [c.patient, c])).values()].map((c) => c.id);
// → [1002, 1004, 1006, 1007]
```

**Explanation:** a `Set` gives O(1) membership checks; `filter` keeps the first occurrence and original order. The `Map` trick keeps the last value per key but the first key position. For primitives, `[...new Set(arr)]` is enough. **Coming from C#:** LINQ `DistinctBy` (.NET 6+). **Complexity:** O(n).

### 25. Simple Template Engine

**Problem:** render `'Claim {{ id }} for {{ patient.name }}: {{ amount }}'` from data, with HTML escaping.

```js
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function render(template, data, { escape = true } = {}) {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path) => {
    const value = path.split('.').reduce((obj, key) => (obj == null ? undefined : obj[key]), data);
    if (value == null) return '';
    return escape ? escapeHtml(value) : String(value);
  });
}

render('Claim {{ id }} for {{ patient.name }} at {{hospital}}', {
  id: 1002,
  patient: { name: 'Ravi <b>Kumar</b>' },
  hospital: 'Lifeline',
});
// → 'Claim 1002 for Ravi &lt;b&gt;Kumar&lt;/b&gt; at Lifeline'
```

**Explanation:** a global regex with a replacer function; the capture group is the dotted path, resolved with `reduce` and null-safe access. Escaping by default prevents XSS (see "Security in JavaScript"). Never implement templates with `new Function` or `eval`. Tagged template literals are the built-in alternative when the template is in code, not data. **Complexity:** O(template length + path depth).

## 8. Practice

**1. Write `debounceAsync`** that returns a promise resolving with the result of the last call.

```js
function debounceAsync(fn, wait) {
  let timerId;
  let pending = [];
  return (...args) =>
    new Promise((resolve, reject) => {
      clearTimeout(timerId);
      pending.push({ resolve, reject });
      timerId = setTimeout(async () => {
        const waiters = pending;
        pending = [];
        try {
          const result = await fn(...args);
          waiters.forEach((w) => w.resolve(result));
        } catch (err) {
          waiters.forEach((w) => w.reject(err));
        }
      }, wait);
    });
}
```

**2. Implement `Promise.allSettled`.**

```js
const allSettled = (items) =>
  Promise.all([...items].map((p) =>
    Promise.resolve(p).then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    ),
  ));
```

**3. Implement `partition(arr, predicate)`** returning `[pass, fail]`.

```js
const partition = (arr, pred) =>
  arr.reduce(([pass, fail], x) => (pred(x) ? [[...pass, x], fail] : [pass, [...fail, x]]), [[], []]);
// O(n^2) because of copying; the O(n) version pushes into two arrays:
function partitionFast(arr, pred) {
  const pass = [], fail = [];
  for (const x of arr) (pred(x) ? pass : fail).push(x);
  return [pass, fail];
}
partitionFast(claims, (c) => c.status === 'Pending').map((g) => g.length);   // → [2, 5]
```

**4. Implement `get(obj, 'a.b[0].c', defaultValue)`.**

```js
function get(obj, path, defaultValue) {
  const keys = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  let current = obj;
  for (const key of keys) {
    if (current == null) return defaultValue;
    current = current[key];
  }
  return current === undefined ? defaultValue : current;
}
get({ claims: [{ id: 1001 }] }, 'claims[0].id');        // → 1001
get({ claims: [] }, 'claims[0].id', 'none');            // → 'none'
```

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Debounce waits for a pause; throttle limits the rate. Both rely on closures over timer state.
- Preserve `this` and arguments with `function` + `fn.apply(this, args)` in wrappers.
- Deep clone needs a `WeakMap` for cycles; in real code use `structuredClone`.
- `Promise.all` must keep input order (store by index) and count completions.
- Timeouts via `Promise.race` do not cancel work; use `AbortSignal` where possible.
- Retry only idempotent operations, use exponential backoff with jitter, and `return await` inside `try`.
- A concurrency pool is N workers pulling from a shared index; safe because JS is single-threaded.
- `Map` keeps insertion order, which makes an O(1) LRU cache easy.
- Polyfills must match spec details: holes, `thisArg`, initial value, `new` with bind.
- Use `Map`/`Set` for lookups, and escape output in anything that builds HTML.

**Cheat sheet**

```js
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const once = (fn) => { let done = false, r; return (...a) => (done ? r : ((done = true), (r = fn(...a)))); };
const pipe = (...fns) => (x) => fns.reduce((v, f) => f(v), x);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const uniqueBy = (a, k) => [...new Map(a.map((x) => [k(x), x])).values()];   // last wins
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const clone = structuredClone(value);                    // built-in deep clone
Object.groupBy(items, (x) => x.key);                     // ES2024
// LRU: map.delete(k); map.set(k, v); evict map.keys().next().value
```

**Checklist**

- [ ] Write debounce and throttle from memory and explain the difference
- [ ] Implement curry, compose/pipe, memoize and once with correct `this` handling
- [ ] Deep clone with cycles and special types; deep equal with `Object.is`
- [ ] Flatten arrays recursively and iteratively; flatten object keys
- [ ] Implement `Promise.all`, `Promise.race`, timeout and retry with backoff
- [ ] Build a concurrency-limited async pool
- [ ] Build an EventEmitter with `once` and an LRU cache with `Map`
- [ ] Write `myMap`, `myReduce` and `myBind` polyfills matching spec edge cases
- [ ] Build a Proxy-based reactive object and an escaping template engine

**Interview questions (short answers)**

1. **Why use a regular function instead of an arrow inside debounce's returned function?** So the wrapper receives the caller's `this` and can forward it with `fn.apply(this, args)`.
2. **When would you use debounce vs throttle?** Debounce for "after the user stops" (search box, autosave); throttle for steady updates during continuous events (scroll, resize, drag).
3. **Why does memoize need a key strategy?** Arguments are objects or multiple values; `JSON.stringify` is simple but slow and wrong for functions, `undefined` and identity, so custom keys or `WeakMap` may be needed.
4. **How do you handle circular references in deep clone?** Keep a `WeakMap` from original to copy, register the copy before recursing, and return the existing copy when an object is seen again.
5. **Why store `Promise.all` results by index?** Promises resolve in any order, but results must match input order.
6. **Does `Promise.race` with a timeout cancel the original operation?** No; it only stops waiting. Use `AbortController` to cancel fetch.
7. **Why add jitter to backoff?** To spread retries from many clients and avoid synchronised retry storms.
8. **Why is `next++` safe in the async pool?** JavaScript runs one task at a time, and the increment happens synchronously between awaits.
9. **Why is a `Map` good for LRU?** It preserves insertion order with O(1) delete and set, so the first key is always the least recently used.
10. **Why copy the listener array in `emit`?** `once` listeners remove themselves during iteration, which would otherwise skip the next listener.
11. **What edge cases must a `reduce` polyfill handle?** No initial value (use first element), empty array without initial value (TypeError), sparse arrays, and `undefined` as an explicit initial value.
12. **How does `bind` behave with `new`?** The bound `this` is ignored and a new instance of the target is created, with bound arguments still prepended.
13. **Why not patch built-in prototypes in real code?** It can clash with future standard methods and other libraries (e.g. the `Array.prototype.flatten` / "smooshgate" issue).
14. **Trade-off of `structuredClone` vs a custom deep clone?** `structuredClone` is fast and handles cycles and many built-ins but drops prototypes and throws on functions; a custom clone can preserve classes but is more code to maintain.
