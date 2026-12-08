# Callbacks & Promises

From callbacks to promises: inversion of control, callback hell and Node's error-first style, promise states and chaining, error propagation, promisifying, the combinators (`all`, `allSettled`, `race`, `any`, `withResolvers`, `try`), common mistakes, and how a Promise compares with a C# `Task`.

## 1. Callbacks

A **callback** is a function you pass to another function to be called later. Synchronous callbacks (`map`, `filter`, `sort`) run immediately; asynchronous callbacks (`setTimeout`, event listeners, Node I/O) run on a later turn of the event loop (see The Event Loop).

```js
// Synchronous callback
[45000, 120000].map(a => a * 0.02);          // → [900, 2400]

// Asynchronous callback
function loadClaim(id, onDone) {
  setTimeout(() => onDone({ id, patient: 'Ravi Kumar', amount: 45000 }), 300);
}
loadClaim(1001, claim => console.log(claim.patient));
console.log('requested');
// → requested
// → Ravi Kumar
```

### Inversion of control

When you pass a callback, you hand control of *your* continuation to someone else's code. You trust it to:

- call the callback **exactly once** (not zero times, not twice),
- call it **asynchronously and consistently** (not sometimes sync, sometimes async),
- pass errors properly instead of swallowing them.

```js
// A buggy third-party library: you cannot stop it calling you twice
thirdParty.charge(amount, () => {
  markClaimPaid(1001);       // runs twice → double payment logged
});
```

Promises fix this: a promise settles **once**, its handlers always run asynchronously, and errors have a dedicated channel.

## 2. Callback Hell and Error-First Callbacks

### Node's error-first convention

Node's classic APIs take a callback as the **last argument** with the signature `(err, result)`. `err` is `null` on success.

```js
const fs = require('node:fs');

fs.readFile('claims.json', 'utf8', (err, text) => {
  if (err) {                              // always check first
    console.error('Read failed:', err.message);
    return;                               // and return
  }
  const claims = JSON.parse(text);        // a throw here is NOT passed to err
  console.log(claims.length);
});
```

### Callback hell (the pyramid of doom)

```js
getClaim(1002, (err, claim) => {
  if (err) return handle(err);
  getPolicy(claim.policyId, (err, policy) => {
    if (err) return handle(err);
    checkLimit(policy, claim.amount, (err, ok) => {
      if (err) return handle(err);
      approve(claim.id, ok, (err, result) => {
        if (err) return handle(err);
        notify(claim.patient, result, err => {
          if (err) return handle(err);
          console.log('done');
        });
      });
    });
  });
});
```

Problems: deep nesting, repeated error checks, no `try/catch` across steps, hard to run steps in parallel, easy to forget a `return`.

## 3. Promise Basics

A **Promise** is an object representing a value that will be available later (or an error). It is always in one of three states:

```mermaid
flowchart LR
  P["pending"] -- "resolve(value)" --> F["fulfilled"]
  P -- "reject(error) or throw" --> R["rejected"]
```

| State | Meaning | Settled? |
| --- | --- | --- |
| pending | Not finished yet | No |
| fulfilled | Finished with a value | Yes |
| rejected | Failed with a reason (usually an `Error`) | Yes |

- Once settled, a promise **never changes** again. Extra `resolve`/`reject` calls are ignored.
- "Resolved" means "locked in": a promise resolved with another promise follows that promise's outcome.

### Creating with `new Promise`

```js
function delay(ms, value) {
  return new Promise(resolve => setTimeout(() => resolve(value), ms));
}

function loadClaim(id) {
  return new Promise((resolve, reject) => {     // executor runs synchronously
    setTimeout(() => {
      if (id < 1001) reject(new Error(`Claim ${id} not found`));
      else resolve({ id, patient: 'Ravi Kumar', amount: 45000 });
    }, 300);
  });
}

loadClaim(1001).then(c => console.log(c.patient));   // → Ravi Kumar
loadClaim(42).catch(e => console.log(e.message));    // → Claim 42 not found
```

- The **executor** runs immediately and synchronously inside `new Promise`.
- A `throw` inside the executor rejects the promise.
- Shortcuts: `Promise.resolve(x)` (already fulfilled; returns `x` itself if it is a native promise), `Promise.reject(err)` (already rejected).

```js
console.log('a');
new Promise(resolve => { console.log('b'); resolve(); }).then(() => console.log('d'));
console.log('c');
// → a, b, c, d
```

## 4. Chaining with `then`, `catch`, `finally`

`then(onFulfilled, onRejected)` **returns a new promise**. What that new promise becomes depends on what your handler does:

| Handler does | Next promise |
| --- | --- |
| Returns a plain value `v` | Fulfilled with `v` |
| Returns a promise `p` | Follows `p` (waits for it) |
| Throws `e` | Rejected with `e` |
| Returns nothing | Fulfilled with `undefined` |

```js
loadClaim(1002)
  .then(claim => claim.amount)                 // plain value
  .then(amount => delay(200, amount * 0.02))   // promise: chain waits for it
  .then(fee => {
    console.log('Fee:', fee);                  // → Fee: 900
    if (fee > 500) throw new Error('Fee too high');
  })
  .catch(err => console.log('Caught:', err.message))   // → Caught: Fee too high
  .finally(() => console.log('cleanup'));               // → cleanup
```

(`loadClaim` above returns amount 45000 for any valid id, so fee is 900.)

- **`catch(fn)`** is `then(undefined, fn)`. It handles a rejection from *any* earlier step and returns a new promise; if `fn` returns normally, the chain **recovers** and continues fulfilled.
- **`finally(fn)`** runs on both outcomes, receives no argument, and passes the original value or error through (unless `fn` throws or returns a rejected promise).

```js
Promise.reject(new Error('boom'))
  .catch(err => 'fallback')                    // recovered
  .then(v => console.log(v));                  // → fallback

Promise.resolve(5)
  .finally(() => 99)                           // return value ignored
  .then(v => console.log(v));                  // → 5
```

### Callback hell rewritten

```js
getClaim(1002)
  .then(claim => getPolicy(claim.policyId).then(policy => ({ claim, policy })))
  .then(({ claim, policy }) => checkLimit(policy, claim.amount).then(ok => approve(claim.id, ok)))
  .then(result => notify(result))
  .then(() => console.log('done'))
  .catch(handle);                              // ONE error handler for every step
```

Better still with `async/await` (see Async/Await), but the mechanics underneath are these chains.

## 5. Error Propagation

A rejection skips every `then` success handler until it reaches a `catch` (or a `then` with a second argument).

```js
Promise.resolve(1)
  .then(v => { throw new Error('step 2 failed'); })
  .then(v => console.log('skipped'))           // not called
  .then(v => console.log('skipped too'))       // not called
  .catch(e => console.log(e.message))          // → step 2 failed
  .then(() => console.log('after catch'));     // → after catch
```

**`then(ok, fail)` vs `then(ok).catch(fail)`**

```js
p.then(ok, fail);         // fail does NOT see errors thrown inside ok
p.then(ok).catch(fail);   // fail sees errors from p AND from ok  (usually what you want)
```

**Re-throw to keep the chain rejected**

```js
fetchClaims()
  .catch(err => {
    logError(err);
    throw err;                       // still rejected for the caller
  });
```

**Unhandled rejections:** a rejected promise with no handler triggers the `unhandledrejection` event in browsers and, in Node 15+, **crashes the process** by default. Always end a chain with `catch` or `await` it inside `try/catch` (see Error Handling).

## 6. Promisifying Callback APIs

### Manually

```js
function readFileAsync(path) {
  return new Promise((resolve, reject) => {
    fs.readFile(path, 'utf8', (err, text) => (err ? reject(err) : resolve(text)));
  });
}
```

### `util.promisify` (Node)

```js
const { promisify } = require('node:util');
const fs = require('node:fs');

const readFile = promisify(fs.readFile);       // works for any (err, result) callback API
const text = await readFile('claims.json', 'utf8');
```

### Prefer built-in promise APIs

```js
import { readFile } from 'node:fs/promises';   // Node 10+
import { setTimeout as sleep } from 'node:timers/promises';

const claims = JSON.parse(await readFile('claims.json', 'utf8'));
await sleep(500);
```

Browser equivalents already return promises: `fetch`, `navigator.clipboard`, `crypto.subtle`, Web Locks, etc.

## 7. Combinators

| Method | Resolves when | Rejects when | Result | C# analogue |
| --- | --- | --- | --- | --- |
| `Promise.all(ps)` | All fulfil | **First** rejection (fail fast) | Array of values, input order | `Task.WhenAll` |
| `Promise.allSettled(ps)` (ES2020) | All settle | Never | Array of `{status, value}` / `{status, reason}` | `WhenAll` + inspect each |
| `Promise.race(ps)` | First **settles** (either way) | First settles rejected | That value or reason | `Task.WhenAny` |
| `Promise.any(ps)` (ES2021) | First **fulfils** | All reject | Value, or `AggregateError` | `WhenAny` ignoring faults |

Empty input: `all([])` and `allSettled([])` fulfil with `[]`; `any([])` rejects with `AggregateError`; `race([])` stays pending forever.

### `Promise.all`: parallel, fail fast

```js
const ids = [1001, 1002, 1003];
const claims = await Promise.all(ids.map(id => getClaim(id)));   // all start together
console.log(claims.map(c => c.id));                             // → [1001, 1002, 1003]
```

If one rejects, `all` rejects immediately with that error. The **other requests keep running** (promises are not cancellable); their results are just ignored.

### `Promise.allSettled`: get every outcome

```js
const results = await Promise.allSettled([getClaim(1001), getClaim(9999)]);
// → [ { status: 'fulfilled', value: {...} },
//     { status: 'rejected',  reason: Error: Claim 9999 not found } ]

const ok = results.filter(r => r.status === 'fulfilled').map(r => r.value);
const failed = results.filter(r => r.status === 'rejected').map(r => r.reason.message);
```

Use it for dashboards and batch jobs where one failure should not hide the rest.

### `Promise.race`: timeouts

```js
function timeout(ms) {
  return new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms));
}

const claim = await Promise.race([getClaim(1002), timeout(2000)]);
```

The slow request is not cancelled; for real cancellation use `AbortController` / `AbortSignal.timeout` (see Async/Await).

### `Promise.any`: first success wins

```js
const mirrors = ['https://a.example/claims', 'https://b.example/claims'];
try {
  const res = await Promise.any(mirrors.map(url => fetch(url).then(r => {
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return r;
  })));
} catch (err) {
  console.log(err instanceof AggregateError);   // → true (all failed)
  console.log(err.errors.map(e => e.message));  // each individual failure
}
```

### `Promise.withResolvers` (ES2024)

Returns `{ promise, resolve, reject }` so you can settle a promise from outside the executor. Node 22+, all current browsers.

```js
// Wait for the user to confirm in a modal dialog
function askConfirm(dialog) {
  const { promise, resolve } = Promise.withResolvers();
  dialog.querySelector('.yes').onclick = () => { dialog.close(); resolve(true); };
  dialog.querySelector('.no').onclick  = () => { dialog.close(); resolve(false); };
  dialog.showModal();
  return promise;
}

if (await askConfirm(approveDialog)) await approveClaim(1002);

// Older equivalent
let resolve, reject;
const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
```

### `Promise.try` (ES2025)

`Promise.try(fn, ...args)` calls `fn` immediately and always returns a promise: sync return values fulfil it, sync throws **reject** it instead of escaping. Shipped in current Chrome, Firefox, Safari and Node 24; check browser support (caniuse / MDN) for older targets.

```js
function parseClaim(text) { return JSON.parse(text); }   // may throw synchronously

Promise.try(parseClaim, '{bad json')
  .then(c => console.log(c))
  .catch(e => console.log(e.name));            // → SyntaxError

// Without it: Promise.resolve().then(() => parseClaim(text)) works but runs a tick later
```

## 8. Common Mistakes

**1. Forgetting to `return` inside `then`**

```js
getClaim(1002)
  .then(claim => { getPolicy(claim.policyId); })   // no return: next step gets undefined
  .then(policy => console.log(policy));            // → undefined, and errors are lost

getClaim(1002)
  .then(claim => getPolicy(claim.policyId))        // fixed: arrow without braces returns
  .then(policy => console.log(policy.id));
```

**2. Nesting `then`s (promise hell)**

```js
// Bad: rebuilds the pyramid
getClaim(1002).then(claim => {
  getPolicy(claim.policyId).then(policy => {
    approve(claim, policy).then(r => console.log(r));
  });
});

// Good: flat chain (or async/await)
getClaim(1002)
  .then(claim => getPolicy(claim.policyId).then(policy => approve(claim, policy)))
  .then(r => console.log(r))
  .catch(handle);
```

**3. Unhandled rejections**

```js
saveClaim(claim);                    // fire-and-forget: rejection is unhandled
saveClaim(claim).catch(logError);    // handled
```

**4. The explicit-construction anti-pattern**

```js
// Bad: wrapping something that is already a promise
function getClaims() {
  return new Promise((resolve, reject) => {
    fetch('/api/claims').then(r => r.json()).then(resolve).catch(reject);
  });
}
// Good
const getClaims = () => fetch('/api/claims').then(r => r.json());
```

**5. Sequential when it could be parallel**

```js
const a = await getClaim(1001);      // waits
const b = await getClaim(1002);      // then waits again
const [c, d] = await Promise.all([getClaim(1001), getClaim(1002)]);   // together
```

**6. Expecting a sync value**

```js
const claim = getClaim(1002);
console.log(claim.patient);          // → undefined (claim is a Promise)
```

## 9. Promise vs C# `Task`

| Topic | C# `Task<T>` | JS `Promise<T>` |
| --- | --- | --- |
| Starts | Hot (already running) | Hot: work starts when created |
| Get result | `await`, `.Result` (blocks) | `await`, `.then` (never blocks) |
| States | Created, Running, RanToCompletion, Faulted, Canceled | pending, fulfilled, rejected |
| Cancellation | Built in (`CancellationToken`, Canceled state) | Not built in; `AbortSignal` rejects with `AbortError` |
| Continuation | `ContinueWith`, `await` | `then`, `await` |
| Completed value | `Task.FromResult(x)` | `Promise.resolve(x)` |
| Manual completion | `TaskCompletionSource<T>` | `Promise.withResolvers()` / `new Promise` |
| All | `Task.WhenAll` (throws first, `.Exception` has all) | `Promise.all` (first) / `allSettled` (all) |
| Any | `Task.WhenAny` (returns the task) | `Promise.race` / `Promise.any` (returns the value) |
| Unobserved failure | `TaskScheduler.UnobservedTaskException` | `unhandledrejection` event; Node crashes |
| Thread | May run on pool threads | Always the one JS thread |
| Callback style | APM `BeginX/EndX`, EAP events | Error-first callbacks |

## 10. Practice

**1. Promisify this callback function.**

```js
function getHospital(id, cb) {
  setTimeout(() => (id ? cb(null, { id, name: 'Lifeline' }) : cb(new Error('No id'))), 100);
}
```

```js
// Solution
const getHospitalAsync = id =>
  new Promise((resolve, reject) =>
    getHospital(id, (err, h) => (err ? reject(err) : resolve(h))));

getHospitalAsync(7).then(h => console.log(h.name));   // → Lifeline
```

**2. Predict the output.**

```js
Promise.resolve(10)
  .then(x => x * 2)
  .then(x => { throw new Error(String(x)); })
  .then(x => console.log('then', x))
  .catch(e => { console.log('catch', e.message); return 1; })
  .finally(() => console.log('finally'))
  .then(x => console.log('end', x));
```

```js
// Solution
// → catch 20
// → finally
// → end 1
```

**3. Load three claims in parallel and report which ones failed.**

```js
// Solution
async function loadMany(ids) {
  const results = await Promise.allSettled(ids.map(getClaim));
  return {
    loaded: results.filter(r => r.status === 'fulfilled').map(r => r.value),
    failed: ids.filter((_, i) => results[i].status === 'rejected'),
  };
}
```

**4. Write `withTimeout(promise, ms)`.**

```js
// Solution
function withTimeout(promise, ms) {
  let timer;
  const t = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, t]).finally(() => clearTimeout(timer));
}
```

**5. Write `once(emitter, event)` using `Promise.withResolvers`.**

```js
// Solution
function once(target, type) {
  const { promise, resolve } = Promise.withResolvers();
  target.addEventListener(type, resolve, { once: true });
  return promise;
}
const click = await once(document.querySelector('#approve'), 'click');
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Callbacks give control of your continuation to other code (inversion of control); promises settle exactly once and always call handlers asynchronously.
- Node's classic APIs use error-first callbacks `(err, result)`; prefer `fs/promises` or `util.promisify`.
- A promise is pending, then fulfilled or rejected, and never changes after settling.
- The `new Promise` executor runs synchronously; throwing inside it rejects.
- `then`/`catch`/`finally` always return a **new** promise; return values and promises flow down the chain.
- A rejection skips success handlers until a `catch`; a `catch` that returns normally recovers the chain.
- Always `return` inside `then`, keep chains flat, and handle every rejection.
- `all` fails fast, `allSettled` never rejects, `race` takes the first settled, `any` the first fulfilled.
- Promises are not cancellable; losing promises in `all`/`race` keep running.
- `Promise.withResolvers` (ES2024) and `Promise.try` (ES2025) are the newest helpers.

**Cheat sheet**

```js
const p = new Promise((resolve, reject) => { /* sync executor */ });
Promise.resolve(v); Promise.reject(new Error('x'));

p.then(v => next(v))          // return value/promise → next step
 .catch(err => fallback)      // handle any earlier rejection (recovers)
 .finally(() => cleanup());   // both outcomes, value passes through

await Promise.all([a(), b()]);            // all or first error
await Promise.allSettled([a(), b()]);     // [{status, value|reason}]
await Promise.race([work(), timeout(2000)]);
await Promise.any([m1(), m2()]);          // AggregateError if all fail

const { promise, resolve, reject } = Promise.withResolvers();   // ES2024
Promise.try(fnThatMayThrow, arg);                               // ES2025

const readFile = require('node:util').promisify(require('node:fs').readFile);
```

**Checklist**

- [ ] Explain inversion of control with callbacks
- [ ] Write and consume an error-first callback correctly
- [ ] Create a promise with `new Promise` and with `Promise.withResolvers`
- [ ] Predict what a chain returns when a handler returns a value, a promise, or throws
- [ ] Explain `then(ok, fail)` vs `then(ok).catch(fail)`
- [ ] Promisify a callback API manually and with `util.promisify`
- [ ] Pick the right combinator for fail-fast, all-results, timeout and first-success
- [ ] Spot the missing-`return` and nested-`then` mistakes
- [ ] Map Promise concepts to C# `Task`

**Interview questions (short answers)**

1. **What is callback hell?** Deeply nested async callbacks with repeated error handling; hard to read, compose and debug.
2. **What is inversion of control?** Passing your continuation to someone else's code and trusting them to call it correctly once.
3. **What is an error-first callback?** Node convention: last argument is `(err, result)`, with `err` null on success.
4. **What are the states of a promise?** Pending, fulfilled, rejected; fulfilled and rejected are "settled" and final.
5. **Does the `new Promise` executor run synchronously?** Yes; only the `then` handlers run later (as microtasks).
6. **What does `then` return?** A new promise resolved with the handler's return value, following a returned promise, or rejected if the handler throws.
7. **How do errors propagate in a chain?** A rejection skips success handlers until the next `catch` or rejection handler.
8. **`Promise.all` vs `allSettled`?** `all` rejects on the first failure; `allSettled` waits for all and reports each outcome.
9. **`race` vs `any`?** `race` settles with the first promise to settle either way; `any` fulfils with the first success and rejects with `AggregateError` only if all fail.
10. **How do you add a timeout to a promise?** `Promise.race` with a rejecting timer, or `AbortSignal.timeout` for cancellable APIs like `fetch`.
11. **What is `Promise.withResolvers`?** ES2024 helper returning `{ promise, resolve, reject }`, like `TaskCompletionSource`.
12. **What does `finally` receive and return?** No argument; it passes the original value or error through unless it throws.
13. **What happens to an unhandled rejection in Node?** Since Node 15 it crashes the process by default.
14. **What does `util.promisify` do?** Wraps an error-first callback function so it returns a promise.
15. **How does a Promise differ from a C# Task?** No built-in cancellation, no blocking `.Result`, and continuations always run on the single JS thread.
