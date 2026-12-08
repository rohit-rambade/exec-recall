# Closures

A closure is a function bundled with the variables of the scope it was created in. This page covers how closures work, how to use them for private state, factories, partial application, memoisation and `once`, and the classic traps: loops, stale closures and memory.

## 1. What a Closure Is

Every function in JavaScript keeps a hidden reference to the **lexical environment** (the scope) where it was **defined**, not where it is called. When the function runs later, it can still read and write those variables, even if the outer function has already returned. That pairing of *function + its lexical environment* is the closure.

```js
function greet(prefix) {
  return function (name) {          // inner function "closes over" prefix
    return `${prefix}, ${name}`;
  };
}

const hello = greet('Hello');       // greet has returned...
console.log(hello('Ravi'));         // → Hello, Ravi   ...but prefix is still alive
```

**Key facts**

- Closures capture **variables (bindings)**, not values. If the variable changes later, the closure sees the new value.
- Every function in JavaScript is technically a closure; the term matters when a function **outlives** the scope it was created in (returned, stored, passed as a callback).
- The captured scope is kept alive by the garbage collector as long as the inner function is reachable.

```js
let rate = 0.1;
const tax = amount => amount * rate;   // captures the variable rate, not 0.1
console.log(tax(1000));                // → 100
rate = 0.18;
console.log(tax(1000));                // → 180
```

Lexical scope itself (scope chain, hoisting, TDZ) is covered in **Scope, Hoisting & the Temporal Dead Zone**; this page builds on it.

## 2. Step by Step: A Counter Closure

```js
function createCounter() {
  let count = 0;                     // lives in createCounter's environment
  return {
    increment() { return ++count; },
    decrement() { return --count; },
    get value() { return count; },
  };
}

const a = createCounter();
const b = createCounter();

a.increment();                       // → 1
a.increment();                       // → 2
b.increment();                       // → 1   (b has its own count)
console.log(a.value, b.value);       // → 2 1
```

**What happens**

1. `createCounter()` is called. The engine creates a new environment record `{ count: 0 }`.
2. The three methods are created inside it, so each gets a hidden `[[Environment]]` pointer to that record.
3. `createCounter` returns. Its stack frame is gone, but the environment record is **still referenced** by the methods, so it is not collected.
4. `a.increment()` runs; it looks up `count`, does not find it locally, follows `[[Environment]]` and finds it in the record. It updates it to 1.
5. The second call to `createCounter()` creates a **separate** record for `b`.

```mermaid
flowchart LR
  A["a.increment / a.decrement"] --> EA["Env A: count = 2"]
  B["b.increment / b.decrement"] --> EB["Env B: count = 1"]
  EA --> G["Global env: createCounter, a, b"]
  EB --> G
```

**Coming from C#:** the compiler turns captured locals into fields of a hidden "display class"; the lambda becomes a method on it. JavaScript does the equivalent at run time with environment records. The mental model is identical: captured variables are **shared, mutable storage**, not copies.

## 3. Private State and the Module Pattern

Before `#private` class fields (ES2022), closures were the only way to get true privacy. They still are the simplest way for small, function-based modules.

```js
function createClaimCounter() {
  const counts = { Pending: 0, Approved: 0, Rejected: 0, Settled: 0 };   // private

  return {
    record(status) {
      if (!(status in counts)) throw new Error(`Unknown status: ${status}`);
      counts[status]++;
    },
    get(status) { return counts[status]; },
    snapshot() { return { ...counts }; },        // return a copy, never the original
  };
}

const counter = createClaimCounter();
['Settled', 'Pending', 'Approved', 'Rejected', 'Settled', 'Settled', 'Pending']
  .forEach(s => counter.record(s));

console.log(counter.get('Settled'));   // → 3
console.log(counter.snapshot());       // → { Pending: 2, Approved: 1, Rejected: 1, Settled: 3 }
console.log(counter.counts);           // → undefined  (no way in from outside)
```

**Module pattern (IIFE)**: an immediately-invoked function creates one private scope and returns a public API. This was how libraries were written before ES modules.

```js
const ClaimsStore = (function () {
  const claims = [];                       // private
  let nextId = 1001;                       // private

  function add(patient, amount) {
    const claim = { id: nextId++, patient, amount, status: 'Pending' };
    claims.push(claim);
    return claim.id;
  }

  return {
    add,
    count: () => claims.length,
    findById: id => claims.find(c => c.id === id),
  };
})();

ClaimsStore.add('Ravi Kumar', 45000);      // → 1001
ClaimsStore.add('Kavya Nair', 15000);      // → 1002
console.log(ClaimsStore.count());          // → 2
```

Today an ES module file gives you the same thing: top-level variables that are not `export`ed are private to the module (see **Modules**). Classes with `#fields` are the other modern option (see **Classes in Depth**).

| Privacy technique | Truly private | Notes |
| --- | --- | --- |
| Closure / module pattern | Yes | One set of functions per instance (more memory for many instances) |
| ES module top-level variable | Yes | One per module, effectively a singleton |
| Class `#field` (ES2022) | Yes | Methods shared on the prototype; best for many instances |
| `_underscore` convention | No | Just a naming hint |

## 4. Function Factories

A factory returns a new function configured by the arguments it captured.

```js
function makeFormatter(locale, currency) {
  const fmt = new Intl.NumberFormat(locale, { style: 'currency', currency });  // created once
  return amount => fmt.format(amount);
}

const inr = makeFormatter('en-IN', 'INR');
const usd = makeFormatter('en-US', 'USD');

console.log(inr(120000));   // → ₹1,20,000.00
console.log(usd(120000));   // → $120,000.00

// Validators built from configuration
const minAmount = min => claim => claim.amount >= min;
const isLarge = minAmount(100000);
console.log(isLarge({ amount: 250000 }));   // → true
console.log(isLarge({ amount: 15000 }));    // → false
```

Creating the `Intl.NumberFormat` once and capturing it is also a small performance win: construction is the expensive part.

## 5. Partial Application and Currying

**Partial application** fixes some arguments now and supplies the rest later. `bind` can do it, but a closure is clearer.

```js
function applyCopay(percent, amount) {
  return amount - (amount * percent) / 100;
}

// Closure-based partial application
const partial = (fn, ...preset) => (...rest) => fn(...preset, ...rest);

const tenPercentCopay = partial(applyCopay, 10);
console.log(tenPercentCopay(45000));    // → 40500

// bind also works (first argument is this; null when unused)
const twentyPercent = applyCopay.bind(null, 20);
console.log(twentyPercent(30000));      // → 24000
```

**Currying** turns `f(a, b, c)` into `f(a)(b)(c)`. It is useful for building pipelines (see **Functional Programming in JavaScript**).

```js
const curry = fn =>
  function curried(...args) {
    return args.length >= fn.length
      ? fn(...args)
      : (...more) => curried(...args, ...more);
  };

const between = curry((min, max, value) => value >= min && value <= max);
const midSize = between(20000)(100000);
console.log([45000, 120000, 30000].filter(midSize));   // → [45000, 30000]
```

## 6. Memoisation

`memoize` caches results of a pure function. The cache lives in the closure, so it is private and persists between calls.

```js
function memoize(fn) {
  const cache = new Map();                      // private to this memoised function
  return function (arg) {
    if (cache.has(arg)) return cache.get(arg);
    const result = fn(arg);
    cache.set(arg, result);
    return result;
  };
}

let calls = 0;
const slowPremium = age => { calls++; return 5000 + age * 120; };
const premium = memoize(slowPremium);

premium(30);   // → 8600 (computed)
premium(30);   // → 8600 (from cache)
premium(45);   // → 10400 (computed)
console.log(calls);   // → 2
```

**Multi-argument key**: build a key, e.g. `JSON.stringify(args)` or `args.join('|')` for primitives.

```js
function memoizeMany(fn) {
  const cache = new Map();
  return (...args) => {
    const key = args.join('|');
    if (!cache.has(key)) cache.set(key, fn(...args));
    return cache.get(key);
  };
}
```

**Caveats**

- Only memoise **pure** functions (same input → same output, no side effects).
- The cache grows forever. For object keys use a `WeakMap` (see **Maps, Sets, WeakMap & WeakSet**), or cap the size (LRU).
- Objects as keys compare by reference: two equal-looking objects are different keys.

## 7. once()

Run a function at most once, e.g. initialising a connection or submitting a form only once.

```js
function once(fn) {
  let done = false;
  let result;
  return function (...args) {
    if (!done) {
      done = true;
      result = fn.apply(this, args);
      fn = null;                 // drop the reference so fn can be garbage collected
    }
    return result;
  };
}

const initApi = once(() => { console.log('Connecting...'); return { baseUrl: 'https://localhost:7080/api' }; });
initApi();               // logs "Connecting..." → { baseUrl: ... }
initApi();               // no log → same object
console.log(initApi() === initApi());   // → true
```

For DOM events, `addEventListener('click', handler, { once: true })` does this for you.

## 8. Closures in Event Handlers and Timers

Every callback you pass to `addEventListener`, `setTimeout`, `fetch().then` or a React hook is a closure over the variables around it.

```js
function wireApproveButtons(claims) {
  for (const claim of claims) {
    const btn = document.createElement('button');
    btn.textContent = `Approve ${claim.id}`;
    btn.addEventListener('click', () => {
      // claim is captured: each button remembers its own claim
      console.log(`Approving ${claim.id} for ${claim.patient}`);
    });
    document.body.append(btn);
  }
}

// Debounce: the timer id lives in the closure
function debounce(fn, ms) {
  let timerId;
  return (...args) => {
    clearTimeout(timerId);
    timerId = setTimeout(() => fn(...args), ms);
  };
}
const search = debounce(term => console.log('Search', term), 300);
// typing "Ravi" quickly logs only once: "Search Ravi"
```

## 9. Closures in Loops: var vs let

The famous interview question. `var` is function-scoped, so all callbacks share **one** variable. `let` in a `for` loop creates a **new binding per iteration**.

```js
for (var i = 0; i < 3; i++) {
  setTimeout(() => console.log('var', i), 0);
}
// → var 3
// → var 3
// → var 3

for (let j = 0; j < 3; j++) {
  setTimeout(() => console.log('let', j), 0);
}
// → let 0
// → let 1
// → let 2
```

**Why:** the timeouts run after the loop finishes. With `var`, there is one `i`, which is `3` by then. With `let`, each iteration has its own `j`.

**Pre-ES2015 fix** (you will see it in old code): an IIFE creates a scope per iteration.

```js
for (var i = 0; i < 3; i++) {
  (function (k) {
    setTimeout(() => console.log(k), 0);   // → 0, 1, 2
  })(i);
}
```

**Coming from C#:** C# 5 changed `foreach` so each iteration gets a fresh variable, but a classic `for (int i...)` loop still shares one `i`, so lambdas capturing it all see the final value. JavaScript `let` in `for` behaves like the *fixed* behaviour for both kinds of loop; `var` behaves like the old bug.

## 10. Stale Closures (React Preview)

A closure sees the variables of the **call that created it**. If the function is kept and called later, after newer values exist in a *different* scope, it still sees the old ones. This is the stale closure.

```js
function createLogger() {
  let message = 'initial';
  const log = () => console.log(message);   // captures message variable: fine
  const update = m => { message = m; };
  return { log, update };
}
const l = createLogger();
l.update('changed');
l.log();          // → changed  (same variable, so no staleness)
```

Staleness appears when each "render" creates a **new** scope with a **new** variable, and an old callback is kept:

```js
// Simulating React renders: each call is a new scope with its own count
function render(count) {
  return () => console.log('count is', count);
}
const fromRender1 = render(0);
const fromRender2 = render(1);
fromRender1();    // → count is 0   (stale: kept from the first render)
fromRender2();    // → count is 1
```

```jsx
// The hooks bug: the effect runs once and keeps render 1's closure
const [count, setCount] = useState(0);
useEffect(() => {
  const id = setInterval(() => setCount(count + 1), 1000);   // count is always 0
  return () => clearInterval(id);
}, []);
// Fix: functional update, or list count in the dependency array
// setInterval(() => setCount(c => c + 1), 1000);
```

Fixes in general: read from a mutable holder (`useRef` in React), use functional updates, or recreate the callback when its inputs change (dependency arrays).

## 11. Memory Implications

A closure keeps its whole captured scope reachable. Usually fine; occasionally a leak.

```js
function attachHandler() {
  const hugeReport = new Array(1_000_000).fill('row');   // ~8 MB
  const total = hugeReport.length;
  document.getElementById('btn').addEventListener('click', () => {
    console.log(total);         // only uses total...
  });
}
// Modern engines only keep variables the closure actually references (total),
// but do not rely on it: any eval or a sibling closure using hugeReport keeps it alive.
```

**Common leak sources**

- Event listeners never removed on elements that live forever (`window`, `document`) holding big data.
- `setInterval` callbacks never cleared.
- Caches in closures (memoize) that grow without bound.
- Sibling closures: engines often share **one** environment between all closures created in the same scope. If one closure uses `hugeReport`, it stays alive for all of them.

**Guidelines:** remove listeners (`removeEventListener` or `AbortController` signal), clear timers, set large captured variables to `null` when done, use `WeakMap` for per-object caches. Deeper coverage in **Memory Management & Performance**.

## 12. Closures vs C# Lambdas

| Aspect | JavaScript closure | C# lambda |
| --- | --- | --- |
| What is captured | Variables (bindings) | Variables (hoisted into a display class) |
| Mutation visible to both sides | Yes | Yes |
| Loop capture | `let`: fresh per iteration; `var`: shared | `foreach`: fresh (C# 5+); `for`: shared |
| Prevent capture | No syntax; just don't reference | `static` lambdas (C# 9) forbid capture |
| Private state | Closure / module pattern / `#field` | `private` fields |
| Lifetime | Until the function is unreachable (GC) | Same (display class is GC'd) |
| Cost | Environment object per scope | Allocation of display class + delegate |

```csharp
// C# equivalent of createCounter
Func<int> CreateCounter() { int count = 0; return () => ++count; }
var next = CreateCounter();
next(); next();   // 2
```

## 13. Practice

**1. Write `createIdGenerator(prefix, start)` that returns a function producing `POL-1001`, `POL-1002`, ...**

```js
function createIdGenerator(prefix, start) {
  let n = start;
  return () => `${prefix}-${n++}`;
}
const nextPolicy = createIdGenerator('POL', 1001);
nextPolicy();   // → 'POL-1001'
nextPolicy();   // → 'POL-1002'
```

**2. Predict the output.**

```js
const fns = [];
for (var i = 0; i < 3; i++) fns.push(() => i * 10);
console.log(fns.map(f => f()));   // → [30, 30, 30]
// Change var to let → [0, 10, 20]
```

**3. Write `limit(fn, n)` that allows `fn` to run at most `n` times, then returns the last result.**

```js
function limit(fn, n) {
  let count = 0, last;
  return (...args) => {
    if (count < n) { count++; last = fn(...args); }
    return last;
  };
}
const approve = limit(id => `approved ${id}`, 2);
approve(1001); approve(1002);
approve(1003);   // → 'approved 1002'
```

**4. Build a running-total tracker for claim amounts with `add(amount)` and `total()`, with the total not reachable from outside.**

```js
function createTotals() {
  let total = 0;
  return {
    add(amount) { total += amount; return this; },
    total: () => total,
  };
}
const t = createTotals();
t.add(45000).add(120000).add(30000);
t.total();   // → 195000
```

**5. Memoise a function with two arguments `(hospital, status)`.**

```js
const countBy = memoizeMany((hospital, status) =>
  claims.filter(c => c.hospital === hospital && c.status === status).length);
countBy('Apollo Plus', 'Settled');   // → 2 (cached on next call)
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A closure = function + the lexical environment where it was **defined**.
- Closures capture **variables**, not values; later changes are visible.
- Each call of the outer function creates a **new** environment, so each returned closure has its own state.
- Closures give real privacy: module pattern, factories, `createClaimCounter`.
- `let` in a `for` loop creates a fresh binding per iteration; `var` shares one.
- Stale closures happen when an old callback, created in an old scope, is kept and called later.
- Captured scopes stay alive while the closure is reachable: remove listeners and clear timers.
- memoize, once, debounce, partial application and currying are all closures.

**Cheat sheet**

```js
// Counter / private state
const makeCounter = () => { let n = 0; return () => ++n; };

// Module pattern
const Store = (() => { const items = []; return { add: x => items.push(x), size: () => items.length }; })();

// Factory
const minAmount = min => c => c.amount >= min;

// Partial application
const partial = (fn, ...a) => (...b) => fn(...a, ...b);

// Memoize
const memoize = fn => { const m = new Map(); return x => m.has(x) ? m.get(x) : (m.set(x, fn(x)), m.get(x)); };

// once
const once = fn => { let done = false, r; return (...a) => done ? r : (done = true, r = fn(...a)); };

// debounce
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

// Loops: use let
for (let i = 0; i < 3; i++) setTimeout(() => console.log(i));   // 0 1 2
```

**Checklist**

- [ ] Define a closure in one sentence and explain "captures variables, not values"
- [ ] Trace a counter closure and explain why two counters do not share state
- [ ] Write a module pattern / `createClaimCounter` with private state
- [ ] Write `memoize`, `once` and `debounce` from memory
- [ ] Explain the `var` vs `let` loop output and the IIFE fix
- [ ] Explain a stale closure and two ways to fix it in React
- [ ] Name three ways closures cause memory leaks and how to avoid them
- [ ] Compare JS closures with C# lambda capture

**Interview questions (short answers)**

1. **What is a closure?** A function together with references to the variables of the scope it was defined in, which stay available after that scope has returned.
2. **Does a closure capture values or variables?** Variables. If the variable changes, the closure sees the new value.
3. **When is a closure created?** Every time a function is created; each call of the outer function creates a new environment and new closures.
4. **How do you create private state without classes?** Return functions that close over local variables (module pattern or factory).
5. **Why does `for (var i...)` with `setTimeout` print the same number?** `var` is function-scoped, so all callbacks share one `i`, which has its final value when they run.
6. **How does `let` fix it?** A `for` loop with `let` creates a new binding for each iteration.
7. **What is a stale closure?** A callback that holds variables from an older scope (e.g. an old React render) and so reads outdated values.
8. **How do you fix stale closures in React?** Functional state updates, correct dependency arrays, or `useRef` for the latest value.
9. **What is memoisation and how do closures help?** Caching results by input; the cache lives privately in the closure.
10. **Can closures cause memory leaks?** Yes: the captured scope stays alive while the function is reachable, e.g. unremoved listeners, uncleared intervals, unbounded caches.
11. **What is the module pattern?** An IIFE that keeps variables private and returns a public object API; ES modules replaced it.
12. **What is partial application vs currying?** Partial application fixes some arguments of a function; currying turns an n-argument function into a chain of single-argument functions.
13. **How are JS closures similar to C# lambdas?** Both capture variables by reference into a heap object; both had loop-capture bugs (`var` in JS, `for` in C#).
14. **Implement `once`.** Keep a `done` flag and the result in the closure; call `fn` only the first time.
