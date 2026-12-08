# Functional Programming in JavaScript

Functional programming (FP) builds programs from small pure functions and immutable data, combined with higher-order functions, composition and currying. This page covers the core ideas, implements `compose`, `pipe` and `curry`, builds a declarative pipeline over the claims data, and discusses where FP helps and where it hurts readability.

## 1. Why FP in JavaScript

JavaScript functions are **first-class values**: you can store them in variables, pass them as arguments and return them from other functions. Together with closures (see Closures) and the array methods (see Arrays & Array Methods), this makes FP natural in everyday JavaScript, and it is the style React, Redux and RxJS are built on.

| Imperative | Declarative / functional |
| --- | --- |
| Says **how**: loops, counters, mutation | Says **what**: filter, map, reduce |
| State changes step by step | Data flows through transformations |
| Harder to test in isolation | Pure functions are trivial to test |
| Familiar, often faster in hot loops | Shorter, composable, fewer bugs from shared state |

The claims data used on this page:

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

## 2. Pure Functions

A **pure function**:

1. Returns the same output for the same input (deterministic).
2. Has no **side effects**: does not modify its arguments, globals, the DOM, files or network, and does not depend on mutable outside state.

```js
// Pure
const pendingTotal = list =>
  list.filter(c => c.status === 'Pending').reduce((sum, c) => sum + c.amount, 0);
pendingTotal(claims);   // → 135000, every time

// Impure: depends on and mutates outside state
let runningTotal = 0;
function addClaim(c) { runningTotal += c.amount; return runningTotal; }   // different result each call

// Impure: mutates its argument
function approveInPlace(claim, amount) { claim.status = 'Approved'; claim.approved = amount; }

// Impure: non-deterministic
const stamp = c => ({ ...c, checkedAt: Date.now() });
```

**Make impure code purer by passing dependencies in**:

```js
const stampAt = (c, now) => ({ ...c, checkedAt: now });   // pure; caller supplies Date.now()
```

**Benefits**: easy to test (no mocks), safe to cache (memoise), safe to run in parallel or reorder, easy to reason about ("referential transparency": you can replace a call with its result).

Programs still need side effects (fetching claims, updating the DOM). FP's approach is to **push effects to the edges**: a thin impure shell (fetch, render, log) around a pure core (calculations, transformations, validation).

```js
// Pure core
const summarise = list => ({ count: list.length, total: list.reduce((s, c) => s + c.amount, 0) });

// Impure shell
async function showSummary() {
  const res = await fetch('https://localhost:7080/api/claims');   // effect
  const data = await res.json();
  const { count, total } = summarise(data);                       // pure
  document.querySelector('#summary').textContent = `${count} claims, ${inr.format(total)}`;   // effect
}
```

## 3. Immutability

Never change data in place; create new versions instead. This prevents "spooky action at a distance" when two parts of the program share a reference, and it is what lets React and Redux detect changes with a cheap `===` check.

**Objects and arrays with spread**

```js
const approve = (claim, amount) => ({ ...claim, status: 'Approved', approved: amount });

const before = claims[6];
const after = approve(before, 15000);
console.log(before.status, after.status, before === after);   // → Pending Approved false

const addClaim    = (list, c) => [...list, c];
const removeClaim = (list, id) => list.filter(c => c.id !== id);
const updateClaim = (list, id, fn) => list.map(c => (c.id === id ? fn(c) : c));
```

**Immutable array methods (ES2023)**: copying versions of the mutating methods.

| Mutating | Non-mutating (ES2023) |
| --- | --- |
| `sort(fn)` | `toSorted(fn)` |
| `reverse()` | `toReversed()` |
| `splice(i, n, ...items)` | `toSpliced(i, n, ...items)` |
| `arr[i] = x` | `with(i, x)` |

```js
const amounts = claims.map(c => c.amount);
const sorted = amounts.toSorted((a, b) => a - b);
console.log(amounts[0], sorted[0]);   // → 45000 15000  (original untouched)
```

Other pure helpers: `map`, `filter`, `reduce`, `slice`, `concat`, `flat`, `flatMap`, `Object.entries`/`fromEntries`, `structuredClone`, `Object.groupBy` (ES2024).

**`Object.freeze`** makes an object's own properties read-only. It is **shallow**:

```js
const config = Object.freeze({ currency: 'INR', limits: { max: 500000 } });
config.currency = 'USD';      // ignored in sloppy mode, TypeError in strict mode (modules)
config.limits.max = 1;        // allowed! nested object is not frozen

const deepFreeze = obj => {
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) deepFreeze(value);
  }
  return Object.freeze(obj);
};
```

`const` is **not** immutability: `const list = []; list.push(1)` is allowed. `const` only stops reassignment of the variable.

**Immutable updates of nested data** get verbose. Libraries like **Immer** let you write "mutating" code against a draft and produce an immutable result (Redux Toolkit uses it internally):

```js
// import { produce } from 'immer';
const next = produce(state, draft => { draft.claims[1].status = 'Approved'; });
```

## 4. First-Class and Higher-Order Functions

A **higher-order function (HOF)** takes a function as an argument, returns a function, or both.

```js
// Takes a function
const byStatus = status => c => c.status === status;     // returns a predicate (a function)
claims.filter(byStatus('Settled')).length;               // → 3

// Returns a function: configurable behaviour
const above = limit => c => c.amount > limit;
claims.filter(above(100000)).map(c => c.id);             // → [1002, 1005]

// Wraps a function: adds behaviour (like a C# decorator/middleware)
const withTiming = fn => (...args) => {
  const start = performance.now();
  const result = fn(...args);
  console.log(`${fn.name} took ${(performance.now() - start).toFixed(2)} ms`);
  return result;
};
const timedTotal = withTiming(function pendingTotal(list) {
  return list.filter(byStatus('Pending')).reduce((s, c) => s + c.amount, 0);
});

// Memoisation: cache results of a pure function
const memoize = fn => {
  const cache = new Map();
  return arg => {
    if (!cache.has(arg)) cache.set(arg, fn(arg));
    return cache.get(arg);
  };
};
const slowSquare = n => { console.log('computing'); return n * n; };
const fastSquare = memoize(slowSquare);
fastSquare(4); fastSquare(4);   // logs 'computing' once, both calls return 16
```

**Coming from C#**: `Func<Claim, bool>` is a predicate, LINQ's `Where`/`Select`/`Aggregate` are HOFs, and lambdas capturing variables are closures. JavaScript simply has no delegate types; any function fits anywhere.

| LINQ | JavaScript |
| --- | --- |
| `Where` | `filter` |
| `Select` | `map` |
| `SelectMany` | `flatMap` |
| `Aggregate` | `reduce` |
| `OrderBy` | `toSorted` |
| `Any` / `All` | `some` / `every` |
| `First` / `FirstOrDefault` | `find` (returns `undefined`) |
| `GroupBy` | `Object.groupBy` / `Map.groupBy` (ES2024) |
| `Take` / `Skip` | `slice` (or iterator helpers `take`/`drop`, ES2025) |

Unlike LINQ, array methods are **eager**: each step creates a full intermediate array. For lazy pipelines see Iterators & Generators.

## 5. Composition: `compose` and `pipe`

Composition builds a new function from smaller ones: the output of one becomes the input of the next.

- `compose(f, g, h)(x)` = `f(g(h(x)))` — runs **right to left** (mathematical order).
- `pipe(f, g, h)(x)` = `h(g(f(x)))` — runs **left to right** (reading order; usually preferred).

```js
const compose = (...fns) => x => fns.reduceRight((acc, fn) => fn(acc), x);
const pipe    = (...fns) => x => fns.reduce((acc, fn) => fn(acc), x);

const trim  = s => s.trim();
const upper = s => s.toUpperCase();
const exclaim = s => `${s}!`;

pipe(trim, upper, exclaim)('  pending ');      // → 'PENDING!'
compose(exclaim, upper, trim)('  pending ');   // → 'PENDING!'  (same result, reversed list)
```

**Composing claim helpers**

```js
const onlyPending = list => list.filter(c => c.status === 'Pending');
const totalAmount = list => list.reduce((s, c) => s + c.amount, 0);
const formatInr   = n => inr.format(n);

const pendingReport = pipe(onlyPending, totalAmount, formatInr);
pendingReport(claims);   // → '₹1,35,000.00'
```

Each function takes **one** argument and returns one value, so they snap together. Functions that need configuration are made unary with currying or partial application (next section).

**Async pipe**: if steps return promises, await each one.

```js
const pipeAsync = (...fns) => x => fns.reduce(async (acc, fn) => fn(await acc), x);

const loadPendingReport = pipeAsync(
  url => fetch(url),
  res => res.json(),
  onlyPending,
  totalAmount,
  formatInr,
);
// await loadPendingReport('https://localhost:7080/api/claims');
```

## 6. Currying and Partial Application

**Partial application**: fix some arguments now, supply the rest later. `bind` and arrow wrappers do this.

```js
const isStatus = (status, claim) => claim.status === status;

const isPending = claim => isStatus('Pending', claim);     // manual partial application
const isSettled = isStatus.bind(null, 'Settled');          // via bind

claims.filter(isSettled).length;   // → 3
```

**Currying**: transform a function of N arguments into N nested functions of one argument each: `f(a, b, c)` becomes `f(a)(b)(c)`.

```js
// Manually curried
const hasStatus = status => claim => claim.status === status;
claims.filter(hasStatus('Pending')).map(c => c.id);   // → [1002, 1007]
```

**A general `curry`**: collect arguments until there are as many as the function's declared parameters (`fn.length`).

```js
function curry(fn) {
  return function curried(...args) {
    if (args.length >= fn.length) return fn.apply(this, args);
    return (...more) => curried.apply(this, [...args, ...more]);
  };
}

const between = curry((min, max, claim) => claim.amount >= min && claim.amount <= max);

between(20000, 100000)(claims[2]);        // → true   (30000)
between(20000)(100000)(claims[4]);        // → false  (250000)
between(20000, 100000, claims[6]);        // → false  (15000) all at once also works

const midRange = between(20000, 100000);  // reusable predicate
claims.filter(midRange).map(c => c.id);   // → [1001, 1003, 1004, 1006]
```

`fn.length` ignores default and rest parameters, so `curry` does not work well with them. Put the **data last** (the claim, the list) and configuration first; that ordering is what makes curried functions composable.

| | Partial application | Currying |
| --- | --- | --- |
| What | Fix some args, get a function for the rest | Turn N-arg function into a chain of 1-arg functions |
| Result arity | Remaining args at once | One at a time (general `curry` allows groups) |
| Tools | `bind`, arrow wrappers | `curry` helper, writing `a => b => ...` |
| Typical use | Callbacks with preset config | Building pipelines of unary functions |

## 7. Point-Free Style (With Caution)

**Point-free** (tacit) style defines functions without naming their arguments, by composing other functions.

```js
// Pointed
const pendingIds = list => list.filter(c => c.status === 'Pending').map(c => c.id);

// Point-free with small helpers
const prop   = key => obj => obj[key];
const filter = pred => list => list.filter(pred);
const map    = fn => list => list.map(fn);

const pendingIds2 = pipe(filter(hasStatus('Pending')), map(prop('id')));
pendingIds2(claims);   // → [1002, 1007]
```

**Cautions**

- Too much point-free code becomes a puzzle; name the data when it helps the reader.
- Passing functions directly to `map` can pass extra arguments: `['1', '2', '3'].map(parseInt)` gives `[1, NaN, NaN]` because `map` passes `(value, index)` and `parseInt` takes `(string, radix)`. Write `map(s => parseInt(s, 10))` or use `Number`.
- Passing methods loses `this` (see The this Keyword): `ids.forEach(console.log)` happens to work, but `list.map(obj.method)` often does not.
- Stack traces of deeply composed anonymous functions are harder to read.

## 8. Avoiding Shared Mutable State

Shared mutable state is the main source of bugs FP tries to eliminate: two pieces of code holding the same reference, one changes it, the other breaks.

```js
// Bug: module-level state is shared by every importer
const cache = [];
export function addToCache(c) { cache.push(c); return cache; }   // every caller gets the SAME array

// Bug: sorting a shared array in a "getter"
function getTopClaims(list) {
  return list.sort((a, b) => b.amount - a.amount).slice(0, 3);   // mutates the caller's array!
}
const shared = [...claims];          // imagine this is app state other code relies on
getTopClaims(shared);
console.log(shared[0].id);   // → 1005  (shared is now reordered: surprise)
```

**Fixes**

```js
const getTopClaims2 = list => list.toSorted((a, b) => b.amount - a.amount).slice(0, 3);

// Encapsulate necessary state behind a pure-ish API (closure), return copies
function createStore(initial) {
  let state = initial;
  const listeners = new Set();
  return {
    getState: () => state,
    dispatch(update) {
      state = update(state);                       // update is a pure (state) => newState function
      listeners.forEach(l => l(state));
    },
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
  };
}

const store = createStore({ claims });
store.subscribe(s => console.log('pending:', s.claims.filter(c => c.status === 'Pending').length));
store.dispatch(s => ({ ...s, claims: updateClaim(s.claims, 1007, c => approve(c, 15000)) }));
// → pending: 1
```

This is the core of Redux: state changes only through pure reducer functions, and old states are never mutated.

## 9. `reduce` as a General Tool

`reduce` folds a list into **any** single value: a number, object, Map, array or even a function. Many other operations can be written with it.

```js
// Sum
const total = claims.reduce((sum, c) => sum + c.amount, 0);   // → 605000

// Group into an object (Object.groupBy does this natively in ES2024)
const byHospital = claims.reduce((acc, c) => {
  (acc[c.hospital] ??= []).push(c.id);
  return acc;
}, {});
// → { 'City Care': [1001, 1004, 1007], Lifeline: [1002, 1003], 'Apollo Plus': [1005, 1006] }

// Totals per status
const totalsByStatus = claims.reduce(
  (acc, { status, amount }) => ({ ...acc, [status]: (acc[status] ?? 0) + amount }), {});
// → { Settled: 355000, Pending: 135000, Approved: 30000, Rejected: 85000 }

// Index by id (lookup table)
const byId = claims.reduce((m, c) => m.set(c.id, c), new Map());
byId.get(1004).patient;   // → 'Sunita Shah'

// Max
const largest = claims.reduce((max, c) => (c.amount > max.amount ? c : max));
largest.id;   // → 1005

// map and filter written with reduce
const mapR = (list, fn) => list.reduce((acc, x) => [...acc, fn(x)], []);
const filterR = (list, pred) => list.reduce((acc, x) => (pred(x) ? [...acc, x] : acc), []);

// pipe is a reduce over functions (section 5)
```

**Cautions**

- Always pass an initial value; without it, `reduce` on an empty array throws `TypeError: Reduce of empty array with no initial value`.
- `[...acc, x]` / `{ ...acc }` inside `reduce` copies on each step: O(n²) for big lists. Mutating the accumulator **you created** (`acc.push`, `acc[k] = ...`) is fine: it is local, not shared state.
- If a plain `map`/`filter`/`Object.groupBy` expresses the intent, use it; a clever `reduce` is often harder to read.

## 10. Declarative Pipelines over the Claims

Task: take the pending claims, sort by amount (largest first), and produce summary lines.

**Imperative**

```js
const pendingSorted = [];
for (const c of claims) {
  if (c.status === 'Pending') pendingSorted.push(c);
}
pendingSorted.sort((a, b) => b.amount - a.amount);
const lines = [];
for (const c of pendingSorted) {
  lines.push(`${c.id} ${c.patient} ${inr.format(c.amount)}`);
}
```

**Declarative chain**

```js
const summaries = claims
  .filter(c => c.status === 'Pending')
  .toSorted((a, b) => b.amount - a.amount)
  .map(({ id, patient, hospital, amount }) => ({
    id,
    label: `${id} ${patient} (${hospital})`,
    amount: inr.format(amount),
  }));

console.log(summaries);
```

```text
[
  { id: 1002, label: '1002 Ravi Kumar (Lifeline)', amount: '₹1,20,000.00' },
  { id: 1007, label: '1007 Kavya Nair (City Care)', amount: '₹15,000.00' }
]
```

`filter` already returns a new array, so `.sort()` would also be safe here; `toSorted` makes the intent explicit.

**Same pipeline with reusable pieces and `pipe`**

```js
const where   = pred => list => list.filter(pred);
const sortBy  = (key, dir = 'asc') => list =>
  list.toSorted((a, b) => (dir === 'asc' ? a[key] - b[key] : b[key] - a[key]));
const select  = fn => list => list.map(fn);
const toSummary = ({ id, patient, amount }) => `${id} ${patient}: ${inr.format(amount)}`;

const pendingSummary = pipe(
  where(hasStatus('Pending')),
  sortBy('amount', 'desc'),
  select(toSummary),
);

pendingSummary(claims);
// → ['1002 Ravi Kumar: ₹1,20,000.00', '1007 Kavya Nair: ₹15,000.00']
```

Each piece is tiny, pure and independently testable, and the pipeline reads as a specification. Another example, patients with the most settled money:

```js
const settledByPatient = pipe(
  where(hasStatus('Settled')),
  list => Map.groupBy(list, c => c.patient),
  groups => [...groups].map(([patient, cs]) => ({ patient, settled: cs.reduce((s, c) => s + c.approved, 0) })),
  sortBy('settled', 'desc'),
);
settledByPatient(claims);
// → [{ patient: 'Arjun Mehta', settled: 290000 }, { patient: 'Ravi Kumar', settled: 40000 }]
```

## 11. Recursion vs Loops

Recursion is the functional alternative to loops: a function calls itself on a smaller problem until a base case.

```js
// Sum of nested amounts (tree of claim groups)
const group = {
  name: 'All',
  claims: [{ amount: 45000 }],
  children: [
    { name: 'Lifeline', claims: [{ amount: 120000 }, { amount: 30000 }], children: [] },
    { name: 'City Care', claims: [{ amount: 15000 }], children: [] },
  ],
};

const sumTree = node =>
  node.claims.reduce((s, c) => s + c.amount, 0) +
  node.children.reduce((s, child) => s + sumTree(child), 0);

sumTree(group);   // → 210000
```

| | Recursion | Loop |
| --- | --- | --- |
| Best for | Trees, nested data, divide and conquer | Flat lists, counting, large iterations |
| Readability | Natural for recursive structures | Natural for sequences |
| Stack | Each call uses a stack frame; ~10k deep can throw `RangeError: Maximum call stack size exceeded` | No stack growth |
| Tail-call optimisation | In the ES2015 spec, but **only Safari implements it**; don't rely on it | N/A |

For deep or unbounded data, convert to a loop with an explicit stack:

```js
function sumTreeIterative(root) {
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    for (const c of node.claims) total += c.amount;
    stack.push(...node.children);
  }
  return total;
}
sumTreeIterative(group);   // → 210000
```

## 12. FP Libraries and the Pipeline Operator

**Libraries** (use when the team agrees; the built-ins cover most needs):

| Library | What it offers |
| --- | --- |
| **Ramda** | Every function auto-curried and data-last: `R.pipe(R.filter(R.propEq('Pending', 'status')), R.pluck('id'))` |
| **lodash/fp** | lodash's utilities in auto-curried, data-last, immutable form: `fp.flow(fp.filter({ status: 'Pending' }), fp.map('id'))` |
| **Immer** | Immutable updates with mutable-looking syntax |
| **Immutable.js** | Persistent data structures (`List`, `Map`) with structural sharing; less popular now |
| **fp-ts / Effect** | Typed FP (Option, Either, Task) for TypeScript; steep learning curve |

**Pipeline operator `|>` (proposal)**: a TC39 proposal (stage 2 at the time of writing, Hack-style with a `%` topic token) that would let you write left-to-right pipelines without a `pipe` helper. It is **not** in any standard or shipped engine; it can only be tried through Babel. Do not use it in production code.

```js
// Proposal syntax only — does not run without Babel
const report = claims
  |> onlyPending(%)
  |> totalAmount(%)
  |> inr.format(%);
```

## 13. Trade-offs and Readability

| FP strength | Watch out for |
| --- | --- |
| Pure functions are easy to test and reason about | Real apps need effects; isolate them, don't hide them |
| Immutability prevents shared-state bugs | Copying large structures costs memory and time; use Immer or structural sharing |
| Chains read like a spec | Each `map`/`filter` allocates an array; for huge data, one loop or lazy iterators are faster |
| Composition reuses tiny functions | Over-abstraction (`compose(map(prop('x')), ...)` everywhere) hurts readability for the team |
| Currying enables configuration | Debugging curried and point-free code is harder (anonymous stack frames) |

Practical guidance for a C#/.NET team:

- Use `map`/`filter`/`reduce`, spread and `toSorted` by default; they are idiomatic, like LINQ.
- Keep business rules in pure functions; keep `fetch`, DOM and logging in a thin shell.
- Name intermediate steps when a chain grows beyond 4–5 steps.
- Use a plain `for...of` loop when it is clearer or measurably faster (hot paths, early exit with `break`).
- Introduce Ramda-style currying only if the team is comfortable with it.

## 14. Practice

**1. Pure update.** Write `rejectClaim(list, id)` that returns a new list where that claim has `status: 'Rejected'` and `approved: 0`, without mutating.

```js
const rejectClaim = (list, id) =>
  list.map(c => (c.id === id ? { ...c, status: 'Rejected', approved: 0 } : c));
const next = rejectClaim(claims, 1007);
console.log(claims[6].status, next[6].status);   // → Pending Rejected
```

**2. Implement `pipe` and use it.** Build `topPatientName` = pipe(sort by amount desc, take first, get patient).

```js
const pipe = (...fns) => x => fns.reduce((acc, fn) => fn(acc), x);
const topPatientName = pipe(
  list => list.toSorted((a, b) => b.amount - a.amount),
  list => list[0],
  c => c?.patient,
);
topPatientName(claims);   // → 'Arjun Mehta'
topPatientName([]);       // → undefined
```

**3. Curry.** Using `curry`, make `fee(rate, cap, amount)` = `min(amount * rate, cap)` and derive `standardFee = fee(0.02, 2000)`.

```js
const fee = curry((rate, cap, amount) => Math.min(amount * rate, cap));
const standardFee = fee(0.02, 2000);
claims.map(c => standardFee(c.amount));
// → [900, 2000, 600, 1700, 2000, 1200, 300]
```

**4. reduce.** Count claims per patient into an object.

```js
const countByPatient = claims.reduce((acc, { patient }) => {
  acc[patient] = (acc[patient] ?? 0) + 1;
  return acc;
}, {});
// → { 'Ravi Kumar': 2, 'Sunita Shah': 2, 'Arjun Mehta': 2, 'Kavya Nair': 1 }
```

**5. Spot the impurity.** What is wrong, and fix it.

```js
function topThree(list) { return list.sort((a, b) => b.amount - a.amount).slice(0, 3); }
```

```js
// sort mutates the caller's array. Fix:
const topThree = list => list.toSorted((a, b) => b.amount - a.amount).slice(0, 3);
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Pure functions: same input, same output, no side effects. Push effects (fetch, DOM, logging) to the edges.
- Immutability: create new objects/arrays with spread and ES2023 `toSorted`/`toReversed`/`toSpliced`/`with`; `Object.freeze` is shallow; `const` is not immutability.
- Functions are first-class; HOFs take or return functions (`map`, `filter`, `memoize`, `withTiming`).
- `pipe` runs left to right, `compose` right to left; both are a `reduce` over functions.
- Currying turns `f(a, b, c)` into `f(a)(b)(c)`; put configuration first and data last.
- Point-free style is fine in small doses; watch for `map(parseInt)` and lost `this`.
- `reduce` can build anything, but prefer clearer built-ins when they exist; always give an initial value.
- Array method chains are eager; use iterators/generators for lazy pipelines.
- Recursion suits trees; JS engines (except Safari) have no tail-call optimisation, so convert deep recursion to loops.
- The pipeline operator `|>` is only a proposal.

**Cheat sheet**

```js
const pipe    = (...fns) => x => fns.reduce((v, f) => f(v), x);
const compose = (...fns) => x => fns.reduceRight((v, f) => f(v), x);
const curry   = fn => function c(...a) {
  return a.length >= fn.length ? fn.apply(this, a) : (...b) => c.apply(this, [...a, ...b]);
};
const memoize = fn => { const m = new Map(); return x => (m.has(x) ? m.get(x) : (m.set(x, fn(x)), m.get(x))); };

const by = key => val => obj => obj[key] === val;           // curried predicate
const update = (list, id, fn) => list.map(x => (x.id === id ? fn(x) : x));
const next = { ...obj, status: 'Approved' };                 // immutable object update
const sorted = arr.toSorted((a, b) => a - b);                // ES2023
const grouped = Object.groupBy(arr, x => x.status);          // ES2024
const frozen = Object.freeze(obj);                           // shallow
```

**Checklist**

- [ ] Define a pure function and list three kinds of side effects
- [ ] Update an object and an array immutably, including a nested field
- [ ] Use ES2023 non-mutating array methods
- [ ] Write a higher-order function that returns a configured predicate
- [ ] Implement `pipe`, `compose` and `curry` from memory
- [ ] Explain the difference between currying and partial application
- [ ] Use `reduce` to group, index and total the claims
- [ ] Build the pending → sorted → summary pipeline declaratively
- [ ] Convert a recursive function to a loop with an explicit stack

**Interview questions (short answers)**

1. **What is a pure function?** One whose output depends only on its inputs and that causes no side effects.
2. **What is a side effect?** Any observable change outside the function: mutating arguments or globals, I/O, DOM updates, logging, randomness, time.
3. **What is a higher-order function?** A function that takes a function as an argument or returns one.
4. **Why does immutability matter in React/Redux?** They detect changes by reference (`===`); mutating in place keeps the same reference, so updates are missed.
5. **Is `Object.freeze` deep?** No, only the object's own properties; nested objects stay mutable.
6. **`compose` vs `pipe`?** Same idea; `compose` applies functions right to left, `pipe` left to right.
7. **What is currying?** Converting a function of N arguments into a sequence of N unary functions.
8. **Currying vs partial application?** Currying always yields one-argument steps; partial application fixes some arguments and returns a function for the rest.
9. **Why "data last"?** So configured functions (`filter(pred)`) can be composed and receive the data at the end of a pipeline.
10. **What is point-free style?** Defining functions by composition without naming their arguments.
11. **Why does `['1','2','3'].map(parseInt)` give `[1, NaN, NaN]`?** `map` passes the index as `parseInt`'s radix.
12. **What is memoisation?** Caching a pure function's results by input to avoid recomputation.
13. **Does JavaScript have tail-call optimisation?** It is in the spec but only Safari implements it; don't rely on it.
14. **Are array method chains lazy like LINQ?** No, each step builds a new array eagerly; generators and iterator helpers give laziness.
15. **When is FP style a bad idea?** When it obscures intent (over-composed, point-free puzzles) or in hot paths where allocations matter.
