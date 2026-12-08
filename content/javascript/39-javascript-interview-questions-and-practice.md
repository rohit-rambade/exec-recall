# JavaScript Interview Questions & Practice

A revision bank for JavaScript interviews: short answers to concept questions across the whole language and platform, twenty "what does this print?" puzzles with traced explanations, and a final readiness checklist.

## 1. Concept Questions

### Types and values

1. **What are the primitive types in JavaScript?** `string`, `number`, `bigint`, `boolean`, `undefined`, `symbol` and `null`. Everything else is an object (including arrays and functions).
2. **Primitives vs objects?** Primitives are immutable and compared by value; objects are mutable and compared by reference.
3. **`null` vs `undefined`?** `undefined` means "not assigned" (missing variable value, missing property, no return); `null` is an intentional "no value". `null == undefined` is true, `===` is false.
4. **Why is `typeof null === 'object'`?** A historical bug from the first implementation, kept for backwards compatibility. Check with `value === null`.
5. **What is `NaN` and how do you test for it?** "Not a Number", the result of invalid numeric operations; it is not equal to itself. Use `Number.isNaN(x)` (not the coercing global `isNaN`).
6. **Why is `0.1 + 0.2 !== 0.3`?** Numbers are IEEE 754 doubles, which cannot represent most decimals exactly. Compare with a tolerance (`Math.abs(a - b) < Number.EPSILON`) or work in integer paise.
7. **What is `BigInt`?** An arbitrary-precision integer type (`10n`) for values beyond `Number.MAX_SAFE_INTEGER` (2^53 - 1). It cannot be mixed with `number` in arithmetic without explicit conversion.
8. **What is a Symbol?** A unique, non-string property key, used for hidden or protocol keys such as `Symbol.iterator`.

### Coercion and equality

9. **`==` vs `===`?** `===` compares without type conversion; `==` coerces types first (with rules like `null == undefined` and strings to numbers). Use `===`, except `x == null` to check both nullish values.
10. **Which values are falsy?** `false`, `0`, `-0`, `0n`, `''`, `null`, `undefined`, `NaN` (and the legacy `document.all`). Everything else, including `[]`, `{}` and `'0'`, is truthy.
11. **What does `+` do with a string and a number?** If either operand is a string (after converting objects to primitives), it concatenates: `1 + '2'` is `'12'`. Other arithmetic operators convert to numbers: `'3' - 1` is `2`.
12. **`??` vs `||`?** `||` falls back on any falsy value; `??` (ES2020) only on `null`/`undefined`, so `0` and `''` are kept.
13. **What is `Object.is`?** Like `===` but `Object.is(NaN, NaN)` is true and `Object.is(0, -0)` is false.

### Variables, scope and hoisting

14. **`var` vs `let` vs `const`?** `var` is function-scoped, hoisted and initialised to `undefined`, and can be redeclared; `let`/`const` are block-scoped and in the TDZ until declared; `const` cannot be reassigned (but objects it points to can be mutated).
15. **What is hoisting?** Declarations are processed before code runs: `var` is created as `undefined`, function declarations are fully available, `let`/`const`/`class` exist but are uninitialised.
16. **What is the Temporal Dead Zone?** The period from the start of a block until a `let`/`const`/`class` declaration runs; accessing the variable then throws a `ReferenceError`.
17. **What is lexical scope?** A function's scope is determined by where it is written in the source, not where it is called from.
18. **What is the scope chain?** When a variable is not found in the current scope, the engine looks in the enclosing scopes outwards up to the global scope.
19. **Function declaration vs function expression?** Declarations are hoisted with their body; expressions (including arrow functions assigned to variables) are only available after the assignment runs.

### Functions and closures

20. **What is a closure?** A function plus the variables of the scope where it was created, which stay alive as long as the function does.
21. **Give practical uses of closures.** Private state (counters, module pattern), function factories, memoization, debounce/throttle, event handlers remembering data.
22. **What is a common closure pitfall?** Capturing a `var` loop variable in async callbacks: all callbacks see the final value. Use `let`, which creates a new binding per iteration.
23. **Arrow functions vs regular functions?** Arrows have no own `this`, `arguments`, `super` or `new.target`, cannot be constructors, and have a concise syntax.
24. **What is a higher-order function?** A function that takes or returns a function: `map`, `filter`, `debounce`.
25. **What is an IIFE?** An Immediately Invoked Function Expression, `(() => { ... })()`, historically used to create a private scope before modules existed.
26. **What are default and rest parameters?** `function f(a = 1, ...rest)`: defaults apply when an argument is `undefined`; rest collects remaining arguments into a real array.
27. **What is currying?** Transforming `f(a, b, c)` into `f(a)(b)(c)` so arguments can be supplied one at a time.

### this

28. **How is `this` determined?** By how a function is called: `new` → the new object; `call`/`apply`/`bind` → the given value; `obj.method()` → `obj`; plain call → `undefined` in strict mode (global object in sloppy mode); arrows use the enclosing `this`.
29. **Why does `const fn = obj.method; fn()` lose `this`?** The call no longer has `obj.` in front, so it is a plain call.
30. **`call` vs `apply` vs `bind`?** `call(thisArg, a, b)` and `apply(thisArg, [a, b])` invoke immediately; `bind` returns a new function with `this` (and optionally arguments) fixed.
31. **What is `this` inside a class method used as a callback?** `undefined` (class bodies are strict). Fix with an arrow class field, `bind`, or an arrow wrapper.

### Prototypes and classes

32. **What is the prototype chain?** Each object has an internal `[[Prototype]]` link; property lookups that miss on the object follow this chain until `null`.
33. **`__proto__` vs `prototype`?** `prototype` is a property of constructor functions used as the `[[Prototype]]` of instances created with `new`; `__proto__` (better: `Object.getPrototypeOf`) is an object's actual prototype link.
34. **What does `new` do?** Creates an object whose prototype is `Constructor.prototype`, calls the constructor with `this` bound to it, and returns it (unless the constructor returns another object).
35. **Are JavaScript classes like C# classes?** They are syntax over prototypes: methods live on the prototype, there is single inheritance via `extends`, no interfaces or overloading; `#private` fields (ES2022) give real privacy.
36. **What do `static` and `#private` mean in classes?** `static` members belong to the class itself; `#name` fields and methods are accessible only inside the class body.
37. **What is `Object.create(proto)` used for?** Creating an object with a chosen prototype; `Object.create(null)` creates a dictionary with no inherited keys.
38. **`instanceof` vs `Object.hasOwn`?** `instanceof` checks if a constructor's `prototype` is in the object's chain; `Object.hasOwn(obj, key)` (ES2022) checks whether a property is the object's own.

### Objects, arrays and collections

39. **Shallow vs deep copy?** Shallow copies (`{...obj}`, `[...arr]`, `Object.assign`) copy only the top level; nested objects are shared. `structuredClone` makes a deep copy.
40. **`map` vs `forEach`?** `map` returns a new array of transformed values; `forEach` returns `undefined` and is for side effects.
41. **Which array methods mutate?** `push`, `pop`, `shift`, `unshift`, `splice`, `sort`, `reverse`, `fill`, `copyWithin`. ES2023 adds non-mutating `toSorted`, `toReversed`, `toSpliced`, `with`.
42. **Why does `[10, 9, 1].sort()` give `[1, 10, 9]`?** The default sort converts elements to strings and compares UTF-16 code units. Pass a comparator: `(a, b) => a - b`.
43. **Map vs plain object?** `Map` allows any key type, keeps insertion order, has `size`, is iterable and has no prototype key collisions; objects are better for fixed-shape records and JSON.
44. **What are WeakMap and WeakSet for?** Associating data with objects without preventing their garbage collection (caches, private metadata). Keys must be objects (or non-registered symbols) and they are not iterable.
45. **What does `Object.freeze` do?** Makes an object's own properties non-writable and non-configurable and prevents additions; it is shallow.
46. **What are `Object.groupBy` and `Map.groupBy`?** ES2024 built-ins that group iterable items by a key function into a null-prototype object or a `Map`.

### Async and the event loop

47. **What is the event loop?** The mechanism that runs one task at a time from the call stack, then drains all microtasks, then (in browsers) may render, then picks the next task (timer, I/O, event).
48. **Microtasks vs macrotasks (tasks)?** Microtasks (promise reactions, `queueMicrotask`, `await` continuations) run right after the current task and before the next one; tasks include `setTimeout`, I/O and UI events.
49. **Why does `setTimeout(fn, 0)` not run immediately?** It queues a task that can run only after the current code and all microtasks finish (and browsers clamp nested timers to at least 4 ms).
50. **What is a Promise?** An object representing a future value in one of three states: pending, fulfilled or rejected; it settles once.
51. **`Promise.all` vs `allSettled` vs `race` vs `any`?** `all` fulfils with every result or rejects on first rejection; `allSettled` waits for all and reports each outcome; `race` settles with the first settled; `any` fulfils with the first fulfilment or rejects with `AggregateError`.
52. **What does `async`/`await` do?** An `async` function always returns a promise; `await` pauses the function until a promise settles, without blocking the thread, and throws on rejection.
53. **How do you run awaits in parallel?** Start the promises first and await them together: `await Promise.all([getA(), getB()])`.
54. **What happens to an unhandled promise rejection?** Browsers log it and fire `unhandledrejection`; Node 15+ crashes the process by default.
55. **How do you cancel a fetch?** Pass an `AbortController`'s `signal` (or `AbortSignal.timeout(ms)`) and call `abort()`; the fetch rejects with an `AbortError`.

### Modules

56. **ES modules vs CommonJS?** ESM uses static `import`/`export`, loads asynchronously, supports top-level `await` and tree shaking; CommonJS uses `require`/`module.exports`, loads synchronously and is dynamic.
57. **Named vs default exports?** Named exports are imported by exact name with braces and are better for refactoring and tree shaking; a default export is imported with any name.
58. **What is a dynamic `import()`?** A function-like expression that loads a module at run time and returns a promise; bundlers use it for code splitting.
59. **Are module-level variables shared?** Yes; a module is evaluated once and every importer gets the same live bindings, so module scope works like a singleton.

### DOM, events and storage

60. **What is the DOM?** The browser's tree of objects representing the HTML document, which JavaScript reads and changes.
61. **`textContent` vs `innerHTML`?** `textContent` sets plain text safely; `innerHTML` parses HTML and is an XSS risk with untrusted data.
62. **What are event bubbling and capturing?** Events travel from the window down to the target (capture) and back up (bubble); listeners run in the bubble phase by default.
63. **What is event delegation?** Attaching one listener to a parent and using `event.target.closest(...)` to handle events from many (including future) children.
64. **`preventDefault` vs `stopPropagation`?** `preventDefault` cancels the browser's default action (form submit, link navigation); `stopPropagation` stops the event moving to other elements.
65. **localStorage vs sessionStorage vs cookies vs IndexedDB?** localStorage persists per origin (synchronous, strings, about 5 MB); sessionStorage lasts per tab; cookies are sent to the server and can be httpOnly; IndexedDB is async, large and stores structured data.
66. **Why should layout reads and writes not be interleaved?** Reading layout (e.g. `offsetHeight`) after a write forces synchronous reflow ("layout thrashing"); batch reads, then writes, or use `requestAnimationFrame`.

### Security and performance

67. **How do you prevent XSS in vanilla JS?** Use `textContent` and DOM APIs, sanitise required HTML with DOMPurify, validate URLs, avoid `eval`, and add a nonce-based CSP.
68. **What is CSRF and how is it mitigated?** A cross-site page triggering authenticated requests using the victim's cookies; mitigate with `SameSite` cookies, CSRF tokens and no state changes on GET.
69. **What is prototype pollution?** Untrusted keys like `__proto__` written onto `Object.prototype`, affecting every object; prevent with key filtering, `Map` and `Object.create(null)`.
70. **What causes memory leaks in JS apps?** Forgotten timers and listeners, growing caches or global arrays, detached DOM nodes still referenced, and closures holding large data.
71. **Debounce vs throttle?** Debounce runs once after events stop for a delay; throttle runs at most once per interval during continuous events.
72. **How do you keep the UI responsive during heavy work?** Split work into chunks (yielding with `setTimeout` or `scheduler.yield()` where supported), use Web Workers, virtualise long lists, and avoid layout thrashing.

### Node and tooling

73. **What is Node.js?** A JavaScript runtime built on V8 and libuv that provides file, network and OS APIs outside the browser.
74. **Why is Node good for I/O-bound servers but not CPU-bound work?** Its single JS thread handles many concurrent non-blocking I/O operations, but long computation blocks every request; use worker threads.
75. **What are `package.json` and `package-lock.json`?** The manifest (scripts, dependency ranges, config) and the exact resolved dependency tree for reproducible installs.
76. **`^1.2.3` vs `~1.2.3`?** Caret allows `<2.0.0`; tilde allows `<1.3.0`.
77. **What does a bundler do?** Resolves imports, transforms JSX/TS/CSS, tree shakes, splits code, minifies and fingerprints files for production.
78. **ESLint vs Prettier?** ESLint finds bugs and bad patterns; Prettier only formats.
79. **What is Vitest?** A fast, Vite-based test runner with a Jest-compatible API.

### ES2015 to ES2025 features

80. **Name key ES2015 (ES6) features.** `let`/`const`, arrow functions, classes, template literals, destructuring, default/rest/spread, modules, promises, `Map`/`Set`, symbols, iterators and generators, `for...of`.
81. **ES2016 to ES2019 highlights?** `**` and `Array.prototype.includes` (2016); `async`/`await`, `Object.entries`/`values` (2017); object rest/spread, `Promise.prototype.finally`, async iteration (2018); `flat`, `flatMap`, `Object.fromEntries` (2019).
82. **ES2020 highlights?** Optional chaining `?.`, nullish coalescing `??`, `BigInt`, `Promise.allSettled`, `globalThis`, dynamic `import()`.
83. **ES2021 and ES2022 highlights?** Logical assignment (`??=`, `||=`, `&&=`), numeric separators (`1_00_000`), `String.prototype.replaceAll`, `Promise.any` (2021); class fields and `#private`, static blocks, top-level `await`, `.at()`, `Object.hasOwn`, `Error` `cause` (2022).
84. **ES2023 and ES2024 highlights?** `findLast`/`findLastIndex` and change-array-by-copy methods `toSorted`, `toReversed`, `toSpliced`, `with` (2023); `Object.groupBy`/`Map.groupBy`, `Promise.withResolvers`, resizable `ArrayBuffer`, RegExp `v` flag (2024).
85. **ES2025 highlights?** Iterator helpers (`iterator.map/filter/take/toArray`), new `Set` methods (`union`, `intersection`, `difference`, `isSubsetOf` ...), `Promise.try`, `RegExp.escape`, JSON modules / import attributes (`with { type: 'json' }`) and `Float16Array`. Check browser support (caniuse / MDN) for the newest ones.
86. **What is Temporal?** A new, immutable date/time API replacing `Date` (time zones, calendars, durations). It is shipping in some engines but not everywhere yet; check browser support (caniuse / MDN) or use a polyfill.

## 2. What Does This Print?

Assume each snippet runs on its own as an **ES module** (strict mode) in a modern browser or Node 24 unless stated. Array output is shown the way Node's `console.log` prints it.

### 1.

```js
console.log(total);
var total = 605000;
console.log(total);
```

```text
undefined
605000
```

`var total` is hoisted and initialised to `undefined`; the assignment happens in place.

### 2.

```js
let status = 'outer';
function show() {
  console.log(status);
  let status = 'inner';
}
show();
```

```text
ReferenceError: Cannot access 'status' before initialization
```

The inner `let status` is hoisted to the top of the function block and shadows the outer one, but it is in the Temporal Dead Zone until its declaration line runs.

### 3.

```js
console.log(typeof approve);
console.log(typeof reject);
function approve() {}
var reject = function () {};
```

```text
function
undefined
```

Function declarations are hoisted with their body; `reject` is a `var` holding `undefined` until the expression is assigned.

### 4.

```js
for (var i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 0);
}
```

```text
3
3
3
```

There is one function-scoped `i`. The callbacks run after the loop finishes, when `i` is `3`.

### 5.

```js
for (let i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 0);
}
```

```text
0
1
2
```

`let` creates a fresh binding for each iteration, so each closure captures its own `i`.

### 6.

```js
const officer = {
  name: 'Asha',
  regular() { return this?.name; },
  arrow: () => typeof this,
};
const fn = officer.regular;
console.log(officer.regular());
console.log(fn());
console.log(officer.arrow());
```

```text
Asha
undefined
undefined
```

`officer.regular()` is a method call, so `this` is `officer`. `fn()` is a plain call: in strict mode `this` is `undefined`, and `?.` avoids the error. The arrow function takes `this` from the module's top level, where `this` is `undefined`, so `typeof this` is `'undefined'` (in a classic browser script it would be `'object'`, the window).

### 7.

```js
class Counter {
  count = 0;
  inc() { this.count++; return this.count; }
}
const c = new Counter();
const { inc } = c;
try {
  inc();
} catch (e) {
  console.log(e.constructor.name);
}
console.log(c.inc());
```

```text
TypeError
1
```

Destructuring detaches the method. Class bodies are strict, so `this` is `undefined` and `this.count++` throws a `TypeError`. The failed call changed nothing, so `c.inc()` returns `1`.

### 8.

```js
console.log(1 + '2');
console.log('3' - 1);
console.log('3' * '4');
console.log(true + 1);
console.log([] + []);
console.log([] + {});
console.log(null + 1);
console.log(undefined + 1);
```

```text
12
2
12
2

[object Object]
1
NaN
```

`+` concatenates when a side is a string. `-` and `*` convert to numbers. `true` becomes `1`. `[]` converts to `''`, so `[] + []` is an empty string (blank line). `{}` converts to `'[object Object]'`. `null` becomes `0`; `undefined` becomes `NaN`.

### 9.

```js
console.log(0 == '');
console.log(0 == '0');
console.log('' == '0');
console.log(null == undefined);
console.log(null == 0);
console.log(null >= 0);
console.log(NaN === NaN);
console.log([1] == 1);
```

```text
true
true
false
true
false
true
false
true
```

`''` and `'0'` both convert to `0` when compared with a number, but `'' == '0'` compares two strings. `null` is only loosely equal to `undefined`, yet relational `>=` converts `null` to `0`, so `null >= 0` is true. `NaN` never equals itself. `[1]` converts to `'1'`, then to `1`.

### 10.

```js
console.log('1');
setTimeout(() => console.log('2'), 0);
Promise.resolve().then(() => console.log('3'));
queueMicrotask(() => console.log('4'));
console.log('5');
```

```text
1
5
3
4
2
```

Synchronous code runs first (1, 5). Then all microtasks in the order they were queued (3, 4). The timer is a task and runs last (2).

### 11.

```js
async function load() {
  console.log('a1');
  await null;
  console.log('a2');
}
console.log('start');
load();
Promise.resolve().then(() => console.log('p'));
console.log('end');
```

```text
start
a1
end
a2
p
```

An async function runs synchronously until its first `await`, so `a1` prints immediately. `await null` queues the continuation as a microtask before the `.then` callback is queued, so `a2` comes before `p`, and both come after the synchronous `end`.

### 12.

```js
setTimeout(() => console.log('t1'), 0);
Promise.resolve().then(() => {
  console.log('m1');
  setTimeout(() => console.log('t2'), 0);
  Promise.resolve().then(() => console.log('m2'));
});
console.log('sync');
```

```text
sync
m1
m2
t1
t2
```

After `sync`, the microtask queue is drained completely, including the microtask `m2` added while draining. Only then do timer tasks run, in the order they were scheduled: `t1` (scheduled first) then `t2`.

### 13.

```js
console.log(typeof null);
console.log(typeof undefined);
console.log(typeof NaN);
console.log(typeof []);
console.log(typeof function () {});
console.log(typeof class {});
console.log(typeof 10n);
console.log(typeof Symbol());
console.log(typeof notDeclaredAnywhere);
```

```text
object
undefined
number
object
function
function
bigint
symbol
undefined
```

`typeof null` is the historical `'object'` bug. `NaN` is a number. Arrays are objects (use `Array.isArray`). Classes are functions. `typeof` on an undeclared identifier returns `'undefined'` instead of throwing (it would throw only for a `let`/`const` in its TDZ).

### 14.

```js
const a = { status: 'Pending' };
const b = a;
b.status = 'Approved';
const c = { ...a };
c.status = 'Rejected';
console.log(a.status, b.status, c.status);
console.log(a === b, a === c);
```

```text
Approved Approved Rejected
true false
```

`b` references the same object as `a`. Spread creates a new (shallow) copy, so changing `c` does not affect `a`.

### 15.

```js
function update(claim) {
  claim.status = 'Settled';
  claim = { status: 'Rejected' };
  return claim.status;
}
const x = { status: 'Pending' };
console.log(update(x));
console.log(x.status);
```

```text
Rejected
Settled
```

The parameter holds a copy of the reference. Mutating through it changes the caller's object; reassigning it only changes the local variable.

### 16.

```js
console.log([10, 9, 1, 100, 25].sort());
console.log([10, 9, 1, 100, 25].sort((a, b) => a - b));
console.log(['b', 'a', 'C'].sort());
```

```text
[ 1, 10, 100, 25, 9 ]
[ 1, 9, 10, 25, 100 ]
[ 'C', 'a', 'b' ]
```

Default `sort` compares string forms: `'1' < '10' < '100' < '25' < '9'`. Uppercase letters have lower code units than lowercase (`'C'` is 67, `'a'` is 97). Use a numeric comparator or `localeCompare`.

### 17.

```js
function makeCounter() {
  let count = 0;
  return { inc: () => ++count, get: () => count };
}
const c1 = makeCounter();
const c2 = makeCounter();
c1.inc();
c1.inc();
c2.inc();
console.log(c1.get(), c2.get());
```

```text
2 1
```

Each call to `makeCounter` creates a new scope with its own `count`; the returned functions close over that particular scope.

### 18.

```js
var hospital = 'City Care';
function show() {
  console.log(hospital);
  var hospital = 'Lifeline';
  console.log(hospital);
}
show();
```

```text
undefined
Lifeline
```

The local `var hospital` is hoisted to the top of `show` as `undefined`, shadowing the global one before the assignment runs.

### 19.

```js
console.log(['1', '2', '3'].map(parseInt));
```

```text
[ 1, NaN, NaN ]
```

`map` passes `(value, index)`, so the calls are `parseInt('1', 0)` (radix 0 means default 10 → 1), `parseInt('2', 1)` (radix 1 is invalid → `NaN`) and `parseInt('3', 2)` (`3` is not a binary digit → `NaN`). Use `.map(Number)` or `.map((s) => parseInt(s, 10))`.

### 20.

```js
Promise.reject(new Error('fail'))
  .then(() => console.log('then'))
  .catch((e) => {
    console.log('catch', e.message);
    return 'recovered';
  })
  .finally(() => console.log('finally'))
  .then((v) => console.log('value', v));
```

```text
catch fail
finally
value recovered
```

The rejection skips `then` and is handled by `catch`, which returns a value and so fulfils the chain. `finally` runs without receiving or changing the value (unless it throws), so the last `then` receives `'recovered'`.

## 3. Checklist

- [ ] List the primitive types and explain value vs reference semantics
- [ ] Predict the result of common coercions and `==` comparisons; default to `===`
- [ ] Explain `var`/`let`/`const`, hoisting and the Temporal Dead Zone with examples
- [ ] Explain closures and fix the `var`-in-a-loop bug
- [ ] State the four `this` binding rules plus arrow functions, and fix a lost `this`
- [ ] Draw the prototype chain for a class instance and explain what `new` does
- [ ] Know which array methods mutate and their non-mutating ES2023 versions
- [ ] Order output involving sync code, microtasks, `await` and timers
- [ ] Use `Promise.all`, `allSettled`, `race` and `any` and handle errors and cancellation
- [ ] Explain ES modules vs CommonJS, named vs default exports and dynamic `import()`
- [ ] Explain event bubbling, delegation, `preventDefault` and storage options
- [ ] Describe XSS, CSRF and prototype pollution and how to prevent each
- [ ] Explain Node's event loop model and the npm/bundler/linting toolchain
- [ ] Write debounce, throttle, deep clone, `Promise.all` and an LRU cache from memory
- [ ] Name the main features added from ES2015 to ES2025
- [ ] Work through all 20 output puzzles without looking at the answers
