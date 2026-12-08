# Error Handling

Throwing and catching errors in JavaScript: what you can throw, exact `try/catch/finally` semantics, built-in error types, custom error classes with `instanceof`, `Error.cause`, async errors, global handlers in browsers and Node, a preview of React error boundaries, logging to a service, and how this differs from C# exceptions.

## 1. `throw`: Any Value, but Prefer `Error`

`throw` accepts **any value**, unlike C# where only `Exception` types can be thrown.

```js
throw 'Claim not found';                 // legal, but no stack trace, no name
throw { code: 404 };                     // legal, same problems
throw 42;                                // legal
throw new Error('Claim 1009 not found'); // do this
```

Why `Error` objects:

| Property | Example | Notes |
| --- | --- | --- |
| `name` | `"Error"`, `"TypeError"` | Set on the prototype; override in subclasses |
| `message` | `"Claim 1009 not found"` | Human-readable text |
| `stack` | `"Error: Claim 1009...\n    at getClaim (claims.js:12:11)"` | Non-standard but in every engine; captured where the Error is **created** |
| `cause` | Another error | ES2022, see section 5 |

```js
const err = new Error('Claim 1009 not found');
console.log(err.name);                    // → Error
console.log(String(err));                 // → Error: Claim 1009 not found
console.log(err instanceof Error);        // → true
```

Linters (`no-throw-literal`, TypeScript's `useUnknownInCatchVariables`) push you to throw `Error`s and treat caught values as `unknown`, because a `catch` can receive anything.

## 2. `try/catch/finally` Semantics

```js
function parseClaim(json) {
  try {
    const claim = JSON.parse(json);
    if (!claim.id) throw new Error('Claim has no id');
    return claim;
  } catch (err) {
    console.log(`${err.name}: ${err.message}`);
    return null;
  } finally {
    console.log('parse attempted');       // always runs
  }
}

parseClaim('{"id":1001}');   // → parse attempted          (returns the claim)
parseClaim('{bad');          // → SyntaxError: ... JSON ...  then  parse attempted   (returns null)
parseClaim('{}');            // → Error: Claim has no id    then  parse attempted   (returns null)
```

**Rules**

- `catch` takes one binding; there is no typed `catch (TypeError e)`. Filter inside the block (section 4).
- The binding is optional (ES2019): `try { ... } catch { ... }`.
- `finally` runs after `try` (and `catch`) whether they completed normally, returned, threw, `break`ed or `continue`d.
- `try/finally` without `catch` is fine: cleanup runs and the error keeps propagating.
- Only **synchronous** errors in the `try` block are caught, plus rejections you `await` there (section 6). A callback that throws later (inside `setTimeout`) is not.

### `finally` and `return`: the tricky cases

```js
function a() {
  try { return 'try'; }
  finally { console.log('finally runs'); }
}
a();                         // → finally runs   (returns 'try')

function b() {
  try { return 'try'; }
  finally { return 'finally'; }           // overrides the try's return
}
b();                         // → 'finally'

function c() {
  try { throw new Error('lost'); }
  finally { return 'swallowed'; }         // the error disappears
}
c();                         // → 'swallowed'   (no exception!)

function d() {
  let x = 1;
  try { return x; }                       // value 1 is computed now
  finally { x = 2; }                      // too late to change the result
}
d();                         // → 1
```

Never `return` or `throw` from `finally` unless you mean to replace the outcome (ESLint: `no-unsafe-finally`). C# forbids `return` in `finally`; JS allows it.

## 3. Built-in Error Types

| Type | Thrown when | Example | Message (V8) |
| --- | --- | --- | --- |
| `TypeError` | Wrong type of value for the operation | `null.patient` | `Cannot read properties of null (reading 'patient')` |
| | Calling a non-function | `claim.approve()` (undefined) | `claim.approve is not a function` |
| | Assigning to a `const` | `const x = 1; x = 2;` | `Assignment to constant variable.` |
| `ReferenceError` | Undeclared variable, or TDZ access | `console.log(totl)` | `totl is not defined` |
| `RangeError` | Value outside allowed range | `new Array(-1)`, `(1).toFixed(101)`, infinite recursion | `Invalid array length` |
| `SyntaxError` | Invalid code (at parse time) or invalid JSON at run time | `JSON.parse('{bad')` | `Expected property name or '}' in JSON at position 1` |
| `URIError` | Malformed URI | `decodeURIComponent('%')` | `URI malformed` |
| `AggregateError` (ES2021) | Several errors at once | `Promise.any` when all reject | `All promises were rejected` (`.errors` holds each) |
| `EvalError` | Legacy, not thrown by modern engines | | |

Also common in browsers: **`DOMException`** with a `name` such as `AbortError`, `TimeoutError`, `NotFoundError`, `QuotaExceededError`. Check `err.name`, not `instanceof`, for these.

Messages differ between engines (V8, SpiderMonkey, JavaScriptCore); never branch on `message` text, branch on type or a `code` property.

```js
const agg = new AggregateError([new Error('mirror A down'), new Error('mirror B down')], 'All mirrors failed');
console.log(agg.errors.length);           // → 2
```

## 4. Custom Error Classes

Extend `Error` to give failures a type you can check and extra data you can use.

```js
class ValidationError extends Error {
  constructor(field, message, options) {
    super(message, options);              // options may carry { cause }
    this.name = 'ValidationError';
    this.field = field;
  }
}

class ApiError extends Error {
  constructor(status, problem, options) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`, options);
    this.name = 'ApiError';
    this.status = status;                 // 400, 404, 500...
    this.problem = problem;               // ASP.NET Core ProblemDetails or null
  }
  get isClientError() { return this.status >= 400 && this.status < 500; }
}

class NotFoundError extends ApiError {
  constructor(resource, id) {
    super(404, { title: `${resource} ${id} not found` });
    this.name = 'NotFoundError';
  }
}
```

Using them:

```js
function validateClaim(claim) {
  if (!claim.patient?.trim()) throw new ValidationError('patient', 'Patient name is required');
  if (!(claim.amount > 0)) throw new ValidationError('amount', 'Amount must be positive');
}

try {
  validateClaim({ patient: 'Kavya Nair', amount: 0 });
} catch (err) {
  if (err instanceof ValidationError) {
    showFieldError(err.field, err.message);   // → amount: Amount must be positive
  } else if (err instanceof NotFoundError) {  // check subclasses before base classes
    showNotFound();
  } else if (err instanceof ApiError) {
    showError(`Server error ${err.status}`);
  } else {
    throw err;                                 // not ours: re-throw, don't swallow
  }
}
```

**Notes**

- Set `this.name` (or `static name` tricks) so stack traces and `String(err)` show `ValidationError: ...`. A common shortcut is `this.name = new.target.name`, which breaks if code is minified with name mangling.
- `instanceof` fails across realms (an error from an iframe or `vm` context has a different `Error`). Duck-typing on `name` or a `code` field is more robust. `Error.isError(value)` is a newer standard check (ES2026); check browser support (caniuse / MDN).
- Prefer a `code` property (`'CLAIM_LIMIT_EXCEEDED'`) when the UI needs to branch; messages are for people.
- `Error.captureStackTrace(this, Ctor)` (V8 only) can hide constructor frames; not needed with `class extends Error`.

## 5. `Error.cause` (ES2022)

Wrap a low-level error in a meaningful one without losing the original, like `InnerException` in C#.

```js
async function loadClaimsFile(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (err) {
    throw new Error(`Could not load claims from ${path}`, { cause: err });
  }
}

try {
  await loadClaimsFile('claims.json');
} catch (err) {
  console.log(err.message);               // → Could not load claims from claims.json
  console.log(err.cause.name);            // → SyntaxError (or Error with code ENOENT)
}
```

- Node and browser DevTools print the cause chain (`[cause]: SyntaxError: ...`).
- Custom classes pass it through: `super(message, options)`.
- Walk the chain when logging:

```js
function causeChain(err) {
  const out = [];
  for (let e = err; e; e = e.cause) out.push(`${e.name}: ${e.message}`);
  return out;
}
```

## 6. Async Errors

### Callbacks escape `try/catch`

```js
try {
  setTimeout(() => { throw new Error('later'); }, 0);   // thrown on a different task
} catch (err) {
  console.log('never reached');
}
// → Uncaught Error: later   (goes to the global handler)
```

### Promises: `await` in `try/catch` or `.catch`

```js
async function showClaim(id) {
  try {
    const claim = await getClaim(id);     // a rejection throws here
    render(claim);
  } catch (err) {
    if (err instanceof NotFoundError) renderNotFound(id);
    else throw err;
  }
}

// Missing await: the try cannot see the rejection
async function broken(id) {
  try {
    getClaim(id);                         // no await → unhandled rejection
  } catch { /* never runs */ }
}
```

### Unhandled rejections

A rejected promise with no handler by the end of the current microtask checkpoint is "unhandled":

| Environment | What happens |
| --- | --- |
| Browser | `unhandledrejection` event on `window`, then a console error `Uncaught (in promise)` |
| Node 15+ | Prints the error and **exits the process** with code 1 (`--unhandled-rejections=throw` default) |
| Handler attached later | Browser fires `rejectionhandled`; Node fires `rejectionHandled` |

`Promise.all` rejects with the first error; errors from the other promises are handled by `all` internally and are not reported. Use `allSettled` to see them all (see Callbacks & Promises).

## 7. Global Handlers

Global handlers are a **last line of defence for logging**, not a way to recover.

### Browser

```js
// Uncaught synchronous errors (and errors in timers / event handlers)
window.addEventListener('error', event => {
  reportError(event.error ?? new Error(event.message), {
    source: event.filename, line: event.lineno, col: event.colno,
  });
});

// Unhandled promise rejections
window.addEventListener('unhandledrejection', event => {
  reportError(event.reason, { kind: 'unhandledrejection' });
  // event.preventDefault();   // suppresses the default console message
});

// Older style: return true to suppress the default console error
window.onerror = (message, source, lineno, colno, error) => { /* ... */ return false; };
```

- Scripts from another origin report only `"Script error."` unless served with CORS headers and loaded with `<script crossorigin>`.
- Failed resource loads (`<img>`, `<script>`) fire `error` on the element and do not bubble; listen on `window` with `{ capture: true }` to catch them.

### Node

```js
process.on('unhandledRejection', (reason, promise) => {
  logger.error({ err: reason }, 'Unhandled rejection');
  process.exitCode = 1;                   // keep the default "crash" behaviour explicit
  throw reason;                           // becomes an uncaught exception
});

process.on('uncaughtException', (err, origin) => {
  logger.fatal({ err, origin }, 'Uncaught exception, shutting down');
  // State may be corrupt: flush logs, close servers, then exit. Do NOT keep serving.
  server.close(() => process.exit(1));
  setTimeout(() => process.exit(1), 5000).unref();
});
```

Let a process manager (systemd, Docker restart policy, Kubernetes, PM2) restart the process. In Express 5 / Fastify, use the framework's error middleware for request errors.

## 8. Error Boundaries Preview (React)

React catches rendering errors with an **error boundary**: a class component that renders a fallback instead of unmounting the whole app.

```js
class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }   // render fallback
  componentDidCatch(error, info) { reportError(error, { componentStack: info.componentStack }); }
  render() {
    return this.state.error ? <p>Could not load claims.</p> : this.props.children;
  }
}

// <ErrorBoundary><ClaimsTable /></ErrorBoundary>
```

Boundaries catch errors during **rendering, lifecycle methods and constructors** below them. They do **not** catch errors in event handlers, `setTimeout`, or async code (use `try/catch` there). The `react-error-boundary` package gives a function-friendly wrapper. Covered in the React section.

## 9. Logging Errors to a Service

```js
const seen = new Set();

function reportError(err, context = {}) {
  const error = err instanceof Error ? err : new Error(String(err));
  const key = `${error.name}:${error.message}`;
  if (seen.has(key)) return;              // dedupe noisy repeats
  seen.add(key);

  const payload = JSON.stringify({
    name: error.name,
    message: error.message,
    stack: error.stack,
    causes: causeChain(error).slice(1),
    url: location.pathname,               // path only: no query strings with ids/tokens
    release: '2026.12.1',
    ...context,
  });

  // sendBeacon survives page unload; fetch keepalive is the fallback
  if (!navigator.sendBeacon?.('/api/client-errors', payload)) {
    fetch('/api/client-errors', { method: 'POST', body: payload, keepalive: true,
      headers: { 'Content-Type': 'application/json' } }).catch(() => {});
  }
}
```

- In practice use a service such as Sentry, Application Insights or Datadog; upload **source maps** so minified stacks are readable.
- **Never log personal data**: patient names, amounts linked to people, tokens. Log claim ids and error codes instead.
- Sample high-volume errors, include the release version, and never let the logger itself throw.

## 10. Defensive Patterns vs Over-Catching

**Good**

```js
// Validate inputs at the boundary, fail fast with a clear error
function approve(claim, amount) {
  if (claim.status !== 'Pending') throw new ValidationError('status', `Claim ${claim.id} is ${claim.status}`);
  if (amount > claim.amount) throw new RangeError(`Approved ${amount} exceeds claimed ${claim.amount}`);
  return { ...claim, approved: amount, status: 'Approved' };
}

// Handle expected absence without exceptions
const hospital = claim.hospital ?? 'Unknown';
const approved = claim.approved ?? 0;
const first = claims.find(c => c.id === 9999);      // undefined, no throw

// Catch where you can do something useful (show message, retry, fall back)
```

**Bad**

```js
// Swallowing: the bug disappears and the UI shows stale data
try { saveClaim(claim); } catch (e) {}

// Over-catching: hides bugs (a typo becomes "Network error")
try {
  const res = await fetch(url);
  const data = await res.json();
  renderTabel(data);                      // ReferenceError reported as a network error!
} catch {
  showError('Network error');
}

// Try/catch around every line, or catch-log-rethrow at every level (duplicate logs)
```

**Guidelines**

- Catch errors you **expect and can handle**; re-throw everything else.
- Keep `try` blocks small so you know what failed.
- Log once, at the top (global handler, request middleware), not at every layer.
- Use return values (`null`, `{ ok, error }`) for expected outcomes like "not found" in hot paths; use exceptions for exceptional ones.
- Clean up in `finally` (spinners, locks, open handles). `using` declarations for automatic disposal (explicit resource management, like C# `using`) are newly shipping; check browser support (caniuse / MDN).

## 11. Comparison with C# Exceptions

| Topic | C# | JavaScript |
| --- | --- | --- |
| What can be thrown | Only `Exception` subclasses | Any value (prefer `Error`) |
| Typed catch | `catch (SqlException ex)` | One `catch (err)`; use `instanceof` / `name` inside |
| Exception filters | `catch (ApiException ex) when (ex.Status == 404)` | `if` inside `catch`, else `throw err` |
| Re-throw keeping stack | `throw;` (not `throw ex;`) | `throw err;` keeps the stack (captured at creation) |
| Inner error | `InnerException` | `cause` (ES2022) |
| Many errors | `AggregateException` | `AggregateError` |
| `return` in `finally` | Compile error | Allowed; overrides result or swallows error |
| Checked exceptions | No | No |
| Async errors | `await` rethrows; unobserved task exceptions | `await` rethrows; unhandled rejection (Node exits) |
| Global handler | `AppDomain.UnhandledException`, middleware | `window` `error`/`unhandledrejection`, `process.on(...)` |
| Disposal | `using` / `IDisposable` | `try/finally`; `using` declarations newly shipping |
| Cost | Throwing is expensive; avoid for flow control | Also relatively costly; same advice |
| Stack trace | `ex.StackTrace` | `err.stack` (format differs per engine) |

## 12. Practice

**1. What does each call return or log?**

```js
function f1() { try { return 1; } finally { console.log('f'); } }
function f2() { try { throw new Error('x'); } catch { return 2; } finally { return 3; } }
function f3() { try { null.id; } catch (e) { return e.name; } }
```

```js
// Solution
f1();   // logs "f", returns 1
f2();   // returns 3 (finally overrides catch's return)
f3();   // returns "TypeError"
```

**2. Write a `ClaimLimitError` that carries the claim id and limit, and show its message.**

```js
// Solution
class ClaimLimitError extends Error {
  constructor(claimId, limit, options) {
    super(`Claim ${claimId} exceeds the limit of ${limit}`, options);
    this.name = 'ClaimLimitError';
    this.claimId = claimId;
    this.limit = limit;
    this.code = 'CLAIM_LIMIT_EXCEEDED';
  }
}
const e = new ClaimLimitError(1005, 200000);
console.log(String(e));   // → ClaimLimitError: Claim 1005 exceeds the limit of 200000
```

**3. Wrap a JSON parse failure with context but keep the original.**

```js
// Solution
function parseClaims(text) {
  try { return JSON.parse(text); }
  catch (err) { throw new Error('Claims file is not valid JSON', { cause: err }); }
}
```

**4. Why is the error not caught? Fix it.**

```js
async function save(claim) {
  try { return postClaim(claim); }
  catch (err) { showError(err.message); }
}
```

```js
// Solution: the promise is returned before it settles; await it inside try.
async function save(claim) {
  try { return await postClaim(claim); }
  catch (err) { showError(err.message); }
}
```

**5. Emulate a C# exception filter for 404 only.**

```js
// Solution
try {
  await getClaim(9999);
} catch (err) {
  if (!(err instanceof ApiError && err.status === 404)) throw err;
  renderNotFound(9999);
}
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- You can throw anything, but throw `Error` objects for `name`, `message`, `stack` and `cause`.
- `finally` always runs; a `return` or `throw` in `finally` replaces the try/catch outcome.
- `catch` has no type filter; branch with `instanceof` or `name`, and re-throw what you cannot handle.
- Know the built-ins: `TypeError`, `ReferenceError`, `RangeError`, `SyntaxError`, `URIError`, `AggregateError`, plus `DOMException` names like `AbortError`.
- Custom classes: `extends Error`, call `super(message, options)`, set `name`, add fields like `status`, `field`, `code`.
- Wrap low-level errors with `new Error(msg, { cause })` (ES2022).
- `try/catch` catches async errors only for promises you `await` inside it; callbacks run later escape it.
- Unhandled rejections fire `unhandledrejection` in browsers and crash Node 15+.
- Global handlers are for logging and graceful shutdown, not recovery.
- Do not swallow errors, keep `try` blocks small, log once, and never log personal data.

**Cheat sheet**

```js
throw new Error('msg', { cause: original });

try { risky(); }
catch (err) {
  if (err instanceof ValidationError) handle(err);
  else throw err;                          // C# "when" filter equivalent
}
finally { cleanup(); }

class ApiError extends Error {
  constructor(status, problem, options) {
    super(problem?.title ?? `HTTP ${status}`, options);
    this.name = 'ApiError'; this.status = status; this.problem = problem;
  }
}

try { await doAsync(); } catch (e) { /* async rejection */ }
doAsync().catch(report);                   // fire-and-forget, handled

window.addEventListener('error', e => report(e.error));
window.addEventListener('unhandledrejection', e => report(e.reason));
process.on('uncaughtException', err => { log(err); process.exit(1); });
process.on('unhandledRejection', reason => { throw reason; });
```

**Checklist**

- [ ] Explain why throwing strings is a bad idea
- [ ] Predict results when `finally` contains `return`
- [ ] Name five built-in error types and a trigger for each
- [ ] Write `ValidationError` and `ApiError` classes and check them with `instanceof`
- [ ] Wrap an error with `cause` and print the chain
- [ ] Catch an awaited rejection and explain why a missing `await` escapes `try`
- [ ] Register browser and Node global handlers
- [ ] Explain what React error boundaries do and do not catch
- [ ] Spot swallowing and over-catching in a code review

**Interview questions (short answers)**

1. **Can you throw a non-Error in JS?** Yes, any value, but you lose the stack trace and a consistent shape; always throw `Error` objects.
2. **Does `finally` run if `try` returns?** Yes; and a `return` inside `finally` overrides the `try`'s return value.
3. **Can you catch a specific error type?** Not syntactically; use `instanceof` or `name` checks inside one `catch` and re-throw the rest.
4. **TypeError vs ReferenceError?** TypeError: wrong type for an operation (e.g. reading a property of `null`). ReferenceError: an undeclared or TDZ variable.
5. **How do you create a custom error?** `class X extends Error`, call `super(message, options)`, set `this.name` and extra fields.
6. **What is `Error.cause`?** ES2022 option `new Error(msg, { cause })` that links the original error, like C# `InnerException`.
7. **Why doesn't `try/catch` catch an error thrown in `setTimeout`?** The callback runs in a later task, after the `try` block has finished.
8. **How do you catch a rejected promise?** `await` it inside `try/catch`, or attach `.catch()`.
9. **What is an unhandled rejection?** A rejected promise with no handler; browsers fire `unhandledrejection`, Node 15+ exits.
10. **What does `window.onerror` catch?** Uncaught runtime errors from scripts, timers and handlers; not promise rejections or resource load errors (unless capturing on `window`).
11. **Should Node keep running after `uncaughtException`?** No; log, clean up and exit, letting a supervisor restart it.
12. **What is an AggregateError?** An error holding several errors in `.errors`, e.g. from `Promise.any` when all reject.
13. **What don't React error boundaries catch?** Errors in event handlers, async code, server rendering, and the boundary itself.
14. **How is re-throwing different from C#?** JS `throw err` keeps the original stack because it is captured at creation; C# needs `throw;`.
15. **What is over-catching?** Wide `try` blocks or blanket catches that hide unrelated bugs behind a generic message.
