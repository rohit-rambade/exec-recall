# Async/Await

Writing asynchronous code that reads like synchronous code: what `async` functions return, how `await` suspends, error handling, sequential vs parallel awaits, loops, concurrency limits, top-level await, cancellation with `AbortController`, async iteration, retries with backoff, and the differences from C# `async/await`.

## 1. `async` Functions Always Return Promises

Marking a function `async` does two things: it lets you use `await` inside it, and it **wraps whatever it returns in a promise**.

```js
async function getFee() { return 900; }
getFee();                         // → Promise { 900 }   (not 900)
getFee().then(v => console.log(v));   // → 900

async function fail() { throw new Error('nope'); }
fail();                           // → Promise { <rejected> Error: nope }   (does not throw synchronously)

async function passThrough() { return fetch('/api/claims'); }   // returns the promise's eventual Response
```

| Inside the `async` function | Caller receives |
| --- | --- |
| `return value` | Promise fulfilled with `value` |
| `return somePromise` | Promise that follows `somePromise` |
| `throw err` | Promise rejected with `err` |
| No return | Promise fulfilled with `undefined` |

All function forms can be async:

```js
async function load() {}
const load2 = async () => {};
const api = { async load() {} };
class ClaimService { async load() {} static async create() {} }
```

## 2. What `await` Does

`await expr`:

1. Converts `expr` to a promise (`Promise.resolve(expr)`), so awaiting a non-promise works (`await 5` → `5`).
2. **Suspends** the async function and returns control to the caller. The thread is free; nothing blocks.
3. When the promise settles, schedules the rest of the function as a **microtask** (see The Event Loop).
4. Resumes with the fulfilled value, or **throws** the rejection reason at the `await` line.

```js
const delay = (ms, v) => new Promise(r => setTimeout(() => r(v), ms));

async function demo() {
  console.log('1: before await');
  const v = await delay(100, 'value');
  console.log('3: after await', v);
}
demo();
console.log('2: caller continues');
// → 1: before await
// → 2: caller continues
// → 3: after await value
```

`await` is the same as `.then`, written top to bottom:

```js
// Promise chain
function getApproved(id) {
  return getClaim(id).then(claim => claim.approved ?? 0);
}
// async/await
async function getApproved(id) {
  const claim = await getClaim(id);
  return claim.approved ?? 0;
}
```

## 3. Error Handling

### `try/catch/finally` inside the function

```js
async function approveClaim(id) {
  setBusy(true);
  try {
    const claim = await getClaim(id);
    if (claim.status !== 'Pending') throw new Error(`Claim ${id} is ${claim.status}`);
    return await postApprove(id);           // await HERE so the catch below sees its errors
  } catch (err) {
    showError(err.message);
    throw err;                              // re-throw if the caller must know
  } finally {
    setBusy(false);                         // always runs
  }
}
```

**`return await` inside `try`:** `return postApprove(id)` (without `await`) hands the promise back *before* it settles, so a rejection skips this `catch` and `finally` runs too early. Outside a `try`, `return await` is just redundant.

### `.catch` on the call

```js
const claim = await getClaim(9999).catch(() => null);   // default value on failure
if (!claim) showNotFound();

approveClaim(1002).catch(logError);   // fire-and-forget, but handled
```

### A Go-style helper

```js
async function to(promise) {
  try { return [null, await promise]; }
  catch (err) { return [err, undefined]; }
}

const [err, claims] = await to(getClaims());
if (err) return showError(err);
```

**Rule:** every promise must end up `await`ed inside a `try` or have a `.catch`. Otherwise you get an unhandled rejection (Node 15+ crashes; see Error Handling).

## 4. Sequential vs Parallel

Each `await` waits before the next line starts. Independent work should start together.

```js
const delay = ms => new Promise(r => setTimeout(r, ms));
const getClaim = async id => { await delay(1000); return { id }; };   // each takes 1 s

// Sequential: about 3 s
console.time('sequential');
const a = await getClaim(1001);
const b = await getClaim(1002);
const c = await getClaim(1003);
console.timeEnd('sequential');          // → sequential: ~3000 ms

// Parallel: about 1 s
console.time('parallel');
const [x, y, z] = await Promise.all([getClaim(1001), getClaim(1002), getClaim(1003)]);
console.timeEnd('parallel');            // → parallel: ~1000 ms
```

**Start first, await later** also works:

```js
const claimsP = getClaims();            // both requests start now
const hospitalsP = getHospitals();
const claims = await claimsP;
const hospitals = await hospitalsP;
```

Caution: if `hospitalsP` rejects while you are still awaiting `claimsP`, it is briefly unhandled (Node may warn or crash). `Promise.all` avoids this; prefer it.

| Need | Use |
| --- | --- |
| Step B needs result of A | Sequential `await` |
| Independent, all must succeed | `Promise.all` |
| Independent, want every outcome | `Promise.allSettled` |
| Many items, limited server capacity | Concurrency limit (section 6) |

## 5. Loops: `for...of` vs `forEach`

`forEach` ignores the promises returned by an async callback. It does not wait, and errors become unhandled rejections.

```js
const ids = [1001, 1002, 1003];

// Wrong
ids.forEach(async id => {
  const c = await getClaim(id);
  console.log('loaded', c.id);
});
console.log('all done?');
// → all done?            (logs FIRST)
// → loaded 1001 ... (later, ~1 s, all three together)

// Sequential, in order
for (const id of ids) {
  const c = await getClaim(id);
  console.log('loaded', c.id);
}
console.log('all done');               // after ~3 s, really done

// Parallel, wait for all
const claims = await Promise.all(ids.map(id => getClaim(id)));
console.log('all done');               // after ~1 s
```

Same trap: `map(async ...)` returns an **array of promises** (wrap in `Promise.all`); `filter(async ...)` keeps everything because a promise is truthy; `reduce(async ...)` needs `await acc` each step.

```js
// Async filter done right
const flags = await Promise.all(claims.map(c => isFlaggedAsync(c)));
const flagged = claims.filter((_, i) => flags[i]);
```

## 6. Concurrency Limits

`Promise.all` over 5,000 ids fires 5,000 requests at once. Limit how many run together.

```js
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next++;                    // safe: single thread, no await between read and increment
      results[i] = await fn(items[i], i);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, worker);
  await Promise.all(workers);              // rejects on the first error (others stop picking new items soon after)
  return results;                          // same order as items
}

const claims = await mapWithConcurrency(ids, 4, id => getClaim(id));   // at most 4 in flight
```

Libraries such as `p-limit` and `p-map` do the same with more options.

## 7. Top-Level Await (ES2022)

In **ES modules** you can `await` at the top level, outside any function.

```js
// config.js (module)
const res = await fetch('/config.json');
export const config = await res.json();

// main.js
import { config } from './config.js';    // waits until config.js finishes
console.log(config.apiUrl);
```

- Works in `<script type="module">`, `.mjs` files, and Node files when `"type": "module"` is set. Not in classic scripts or CommonJS.
- A module using it delays **every module that imports it**; keep it for startup work like config or a DB connection.
- Handy in Node scripts: `const data = JSON.parse(await readFile('claims.json', 'utf8'));`

## 8. Cancellation with `AbortController`

JavaScript has no `CancellationToken`, but `AbortController` / `AbortSignal` fill the role and are supported by `fetch`, `addEventListener`, many Node APIs and timers in `node:timers/promises`.

```js
const controller = new AbortController();

async function search(term, signal) {
  const res = await fetch(`/api/claims?patient=${encodeURIComponent(term)}`, { signal });
  return res.json();
}

const p = search('Ravi', controller.signal);
controller.abort();                        // fetch rejects
try { await p; }
catch (err) { console.log(err.name); }     // → AbortError
```

**Timeouts and combining signals**

```js
// Abort after 5 s (rejects with a DOMException named "TimeoutError")
const res = await fetch('/api/claims', { signal: AbortSignal.timeout(5000) });

// Abort on user cancel OR timeout (AbortSignal.any: Node 20+, current browsers)
const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
```

**Making your own function cancellable**

```js
function sleep(ms, { signal } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const id = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(id);
      reject(signal.reason);               // AbortError or TimeoutError
    }, { once: true });
  });
}

async function pollStatus(id, signal) {
  while (true) {
    const claim = await getClaim(id, { signal });
    if (claim.status !== 'Pending') return claim;
    await sleep(2000, { signal });
  }
}
```

**Search-as-you-type:** abort the previous request when the user types again.

```js
let current;
input.addEventListener('input', async () => {
  current?.abort();
  current = new AbortController();
  try {
    render(await search(input.value, current.signal));
  } catch (err) {
    if (err.name !== 'AbortError') showError(err);   // ignore our own cancels
  }
});
```

## 9. Async Iteration Recap

`for await...of` consumes **async iterables**: streams, paginated APIs, async generators (see Iterators & Generators).

```js
async function* claimPages(pageSize = 50) {
  let page = 1;
  while (true) {
    const res = await fetch(`/api/claims?page=${page}&pageSize=${pageSize}`);
    const items = await res.json();
    if (items.length === 0) return;
    yield* items;                          // one claim at a time
    page++;
  }
}

for await (const claim of claimPages()) {
  if (claim.status === 'Pending') console.log(claim.id);
  if (claim.id > 2000) break;              // stops the generator; no more fetches
}
```

- `for await` also works on an array of promises (awaits each in order), but `Promise.all` is usually clearer.
- `Array.fromAsync(asyncIterable)` (ES2024) collects everything into an array: `const all = await Array.fromAsync(claimPages());`
- Node streams and `readline` interfaces are async iterable: `for await (const line of rl) { ... }`.

## 10. Retry with Exponential Backoff

Retry transient failures (network errors, 429, 503) with growing delays plus random jitter so clients don't retry in lockstep.

```js
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function retry(fn, { retries = 3, baseMs = 300, maxMs = 5000, shouldRetry = () => true } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !shouldRetry(err)) throw err;
      const backoff = Math.min(maxMs, baseMs * 2 ** attempt);   // 300, 600, 1200...
      const jitter = Math.random() * backoff * 0.3;
      await sleep(backoff + jitter);
    }
  }
}

const claims = await retry(
  async () => {
    const res = await fetch('https://localhost:7080/api/claims');
    if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
    return res.json();
  },
  { retries: 4, shouldRetry: err => !err.status || [429, 502, 503, 504].includes(err.status) },
);
```

Only retry **idempotent** operations (GET, PUT, DELETE) unless the API supports idempotency keys; retrying `POST /api/claims/1002/approve` blindly could approve twice. This is the JS version of what Polly does in .NET.

## 11. Comparison with C# async/await

| Topic | C# | JavaScript |
| --- | --- | --- |
| Return type | `Task`, `Task<T>`, `ValueTask<T>`, `void` (events) | Always a `Promise` |
| Declaring | `async Task<Claim> GetAsync()` | `async function getClaim()` |
| Naming | `Async` suffix convention | No suffix convention |
| Where it resumes | Captured context or thread pool | Same single thread, as a microtask |
| `ConfigureAwait(false)` | Needed in libraries/UI | Does not exist |
| Thread pool / `Task.Run` | Yes, for CPU work | No; use Web Workers / `worker_threads` |
| Blocking | `.Result`, `.Wait()` (deadlock risk) | Impossible; must `await` or `.then` |
| Cancellation | `CancellationToken` parameter | `AbortSignal` parameter / option |
| Timeout | `CancelAfter`, `WaitAsync(timeout)` | `AbortSignal.timeout(ms)` |
| Parallel | `Task.WhenAll` | `Promise.all` |
| Async streams | `IAsyncEnumerable<T>` + `await foreach` | Async generator + `for await...of` |
| Top-level | Top-level statements with `await` | Top-level await in modules |
| Exceptions in `WhenAll` | `await` throws first; `.Exception` holds all | `all` rejects with first; use `allSettled` for all |
| Fire-and-forget failure | Unobserved task exception | Unhandled rejection (Node crashes) |
| Retry library | Polly | Hand-written helper or a library like `p-retry` |

## 12. Practice

**1. Predict the output.**

```js
async function f() {
  console.log('f1');
  await undefined;
  console.log('f2');
  return 'f3';
}
console.log('start');
f().then(console.log);
console.log('end');
```

```js
// Solution
// → start
// → f1
// → end
// → f2
// → f3
```

**2. Fix the loop so "saved all" logs after every save finishes.**

```js
claims.forEach(async c => await saveClaim(c));
console.log('saved all');
```

```js
// Solution (parallel)
await Promise.all(claims.map(c => saveClaim(c)));
console.log('saved all');
// or sequential: for (const c of claims) await saveClaim(c);
```

**3. Load a claim and its hospital details; the two requests after `getClaim` are independent.**

```js
// Solution
async function claimDetails(id) {
  const claim = await getClaim(id);                         // needed first
  const [hospital, history] = await Promise.all([
    getHospital(claim.hospital),
    getHistory(claim.patient),
  ]);
  return { claim, hospital, history };
}
```

**4. Fetch claims with a 3-second timeout and a friendly message.**

```js
// Solution
async function getClaimsWithTimeout() {
  try {
    const res = await fetch('https://localhost:7080/api/claims', { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (err.name === 'TimeoutError') throw new Error('The claims server is slow, try again');
    throw err;
  }
}
```

**5. Approve the pending claims (1002, 1007) at most 2 at a time and collect failures.**

```js
// Solution
const pending = [1002, 1007];
const outcomes = await mapWithConcurrency(pending, 2, id =>
  approveClaim(id).then(() => ({ id, ok: true }), err => ({ id, ok: false, error: err.message })));
const failed = outcomes.filter(o => !o.ok);
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- An `async` function always returns a promise; `return` fulfils it, `throw` rejects it.
- Code before the first `await` runs synchronously; `await` suspends without blocking the thread.
- An awaited rejection throws at the `await` line, so plain `try/catch/finally` works.
- Use `return await` inside `try` blocks so the local `catch`/`finally` cover the operation.
- Independent operations: start together and `Promise.all` them; consecutive `await`s add up.
- `forEach` does not wait for async callbacks; use `for...of` or `Promise.all(map(...))`.
- Limit concurrency for large batches with a worker-pool helper.
- Top-level await works only in ES modules and delays importers.
- Cancel with `AbortController`; time out with `AbortSignal.timeout`; combine with `AbortSignal.any`.
- Retry only idempotent operations, with exponential backoff and jitter.

**Cheat sheet**

```js
async function load(id, { signal } = {}) {
  try {
    const res = await fetch(`/api/claims/${id}`, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    /* cleanup */
  }
}

const [a, b] = await Promise.all([load(1), load(2)]);        // parallel
for (const id of ids) await load(id);                        // sequential
const results = await Promise.allSettled(ids.map(id => load(id)));
const x = await load(9).catch(() => null);                   // default on error

const ctrl = new AbortController(); ctrl.abort();            // cancel
fetch(url, { signal: AbortSignal.timeout(5000) });           // timeout
AbortSignal.any([ctrl.signal, AbortSignal.timeout(5000)]);   // either

for await (const item of asyncIterable) { /* ... */ }
const all = await Array.fromAsync(asyncIterable);            // ES2024
```

**Checklist**

- [ ] Explain what an `async` function returns in each case (value, promise, throw)
- [ ] Trace output when code runs before and after an `await`
- [ ] Handle errors with `try/catch` and with `.catch` on the call
- [ ] Explain why `return await` matters inside `try`
- [ ] Convert three sequential awaits into a parallel `Promise.all`
- [ ] Explain and fix the `forEach(async ...)` pitfall
- [ ] Write a concurrency-limited map
- [ ] Cancel a fetch with `AbortController` and add a timeout
- [ ] Write a retry helper with exponential backoff
- [ ] Contrast JS and C# async (threads, `ConfigureAwait`, blocking)

**Interview questions (short answers)**

1. **What does an `async` function return?** Always a promise: fulfilled with the return value or rejected with the thrown error.
2. **Does `await` block the thread?** No; it suspends that function and returns control to the event loop.
3. **When does code after `await` run?** As a microtask after the awaited promise settles.
4. **How do you handle errors with async/await?** `try/catch` around `await`, or `.catch()` on the returned promise.
5. **Why use `return await` inside `try`?** So a rejection is caught by that `try` and `finally` runs after the operation completes.
6. **How do you run async calls in parallel?** Start them all, then `await Promise.all([...])`.
7. **Why doesn't `forEach` work with `await`?** It ignores the callback's returned promise, so it neither waits nor reports errors.
8. **How do you limit concurrency?** A worker pool: N async workers pulling from a shared index, or a library like `p-limit`.
9. **What is top-level await?** `await` at module scope in ES modules (ES2022); importers wait for the module.
10. **How do you cancel an async operation?** Pass an `AbortSignal`; call `controller.abort()`; the operation rejects with `AbortError`.
11. **How do you add a timeout to `fetch`?** `{ signal: AbortSignal.timeout(ms) }`; it rejects with `TimeoutError`.
12. **What is `for await...of`?** A loop over async iterables such as async generators and streams.
13. **What is exponential backoff?** Retrying with delays that double each attempt (plus jitter) to avoid hammering a struggling server.
14. **Is there a `ConfigureAwait` in JS?** No; there is only one thread, so there is no context to capture.
15. **Can you call an async function without await?** Yes; it starts running and returns a promise, but you must still handle its rejection.
