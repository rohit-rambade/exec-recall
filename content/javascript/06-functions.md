# Functions

Functions are values in JavaScript. This page covers the three ways to define them, parameters (defaults, rest, spread), return values, higher-order functions and callbacks, IIFEs, pure functions, recursion, function properties and how all of it maps to C# delegates and lambdas.

## 1. Declarations, Expressions and Arrow Functions

```js
// 1. Function declaration: hoisted, has its own this
function total(claims) {
  return claims.reduce((sum, c) => sum + c.amount, 0);
}

// 2. Function expression: a function value assigned to a variable
const totalExpr = function (claims) {
  return claims.reduce((sum, c) => sum + c.amount, 0);
};

// 3. Arrow function (ES2015): shorter, lexical this
const totalArrow = (claims) => claims.reduce((sum, c) => sum + c.amount, 0);
```

| | Declaration | Expression | Arrow |
| --- | --- | --- | --- |
| Hoisted (callable before the line) | Yes, whole function | No (variable rules: TDZ for `const`/`let`) | No (same) |
| Own `this` | Yes, set by how it's called | Yes | No: uses `this` of the surrounding scope |
| Own `arguments` object | Yes | Yes | No |
| Can be used with `new` | Yes | Yes | No (`TypeError: ... is not a constructor`) |
| Has `prototype` property | Yes | Yes | No |
| Can be a generator (`function*`) | Yes | Yes | No |
| Implicit return | No | No | Yes (expression body) |
| Typical use | Top-level named functions | Conditional definitions, callbacks (older code) | Callbacks, short helpers, preserving `this` |

```js
greet('Ravi');                    // works: declaration hoisted
function greet(name) { return `Hello ${name}`; }

// sayHi('Ravi');                 // ReferenceError: Cannot access 'sayHi' before initialization
const sayHi = (name) => `Hi ${name}`;

const Claim = (id) => ({ id });
// new Claim(1);                  // TypeError: Claim is not a constructor
```

**Arrow syntax variants**

```js
const noArgs = () => 'x';
const oneArg = id => id * 2;               // parentheses optional for one simple param
const twoArgs = (a, b) => a + b;
const withBody = (c) => {                  // block body: explicit return needed
  const net = c.amount - (c.approved ?? 0);
  return net;
};
const asyncFn = async (id) => (await fetch(`/api/claims/${id}`)).json();
```

**Which to use:** function declarations for named top-level functions (readable, hoisted), arrows for callbacks and inline functions, methods with shorthand syntax on objects/classes. Avoid arrows as object methods that need `this` (see The this Keyword).

```js
const service = {
  baseUrl: 'https://localhost:7080/api/claims',
  urlFor(id) { return `${this.baseUrl}/${id}`; },     // method shorthand: this = service
  broken: (id) => `${this.baseUrl}/${id}`,             // this is NOT service
};
service.urlFor(1002);   // 'https://localhost:7080/api/claims/1002'
service.broken(1002);   // wrong: this is the outer scope's this, not service
```

In an ES module, `this` at the top level is `undefined`, so `service.broken(1002)` throws `TypeError: Cannot read properties of undefined (reading 'baseUrl')`. In a classic browser script, `this` is `window`, so it returns `'undefined/1002'`. Either way it is wrong.

## 2. Parameters and Defaults

JavaScript doesn't check argument counts. Missing arguments are `undefined`; extra ones are ignored (but available via rest or `arguments`).

```js
function describe(id, status) {
  return `${id}: ${status}`;
}
describe(1002);                        // '1002: undefined'
describe(1002, 'Pending', 'extra');    // '1002: Pending'
```

### Default parameters (ES2015)

```js
function getClaims(page = 1, pageSize = 20, status = 'All') {
  return `/api/claims?page=${page}&pageSize=${pageSize}&status=${status}`;
}
getClaims();                       // page=1&pageSize=20&status=All
getClaims(2);                      // page=2&pageSize=20&status=All
getClaims(undefined, 50);          // page=1&pageSize=50  (undefined triggers default)
getClaims(null, 50);               // page=null&pageSize=50 (null does NOT)
getClaims(0);                      // page=0 (0 is a real value)
```

**Rules**

- A default applies only when the argument is `undefined` (missing or passed explicitly).
- Defaults are evaluated **at call time**, every call (unlike Python). `function add(item, list = [])` gets a fresh array each call.
- Later defaults can refer to earlier parameters: `function range(start, end = start + 10)`.
- Defaults can call functions: `function f(id = required('id'))`.

```js
function required(name) { throw new Error(`${name} is required`); }

function approve(id = required('id'), amount = 0, approvedAt = new Date()) {
  return { id, amount, approvedAt };
}
approve();   // Error: id is required
```

### Options objects (named parameters)

JS has no named arguments. Pass an object and destructure it with defaults:

```js
function searchClaims({ status = 'All', hospital, minAmount = 0, page = 1 } = {}) {
  return { status, hospital, minAmount, page };
}
searchClaims({ hospital: 'Lifeline', minAmount: 50000 });
// { status: 'All', hospital: 'Lifeline', minAmount: 50000, page: 1 }
searchClaims();   // works thanks to "= {}"
```

**Coming from C#:** this is the JS equivalent of named and optional arguments. C# defaults must be compile-time constants; JS defaults can be any expression.

## 3. Rest Parameters and Spread Arguments

**Rest (`...name` in a parameter list)** collects remaining arguments into a real array. Must be last. Like C# `params`.

```js
function sumAmounts(...amounts) {
  return amounts.reduce((s, n) => s + n, 0);
}
sumAmounts(45000, 120000, 30000);   // 195000
sumAmounts();                        // 0

function log(level, ...messages) {
  console.log(`[${level}]`, ...messages);
}
log('INFO', 'Claim', 1002, 'loaded');   // → [INFO] Claim 1002 loaded
```

**Spread (`...iterable` in a call)** expands an array into separate arguments.

```js
const amounts = [45000, 120000, 30000, 85000];
Math.max(...amounts);               // 120000
Math.max(amounts);                  // NaN (one array argument)
sumAmounts(...amounts, 15000);      // 295000
```

### The old `arguments` object

Regular functions get an array-like `arguments` object. Prefer rest parameters: they're real arrays, explicit, and work in arrows.

```js
function oldStyle() {
  console.log(arguments.length);            // number of arguments passed
  return Array.from(arguments).join(', ');  // convert to array first
}
oldStyle(1, 2, 3);   // → 3, returns '1, 2, 3'
```

## 4. Return Values and Implicit Returns

- Without a `return` statement (or a bare `return;`), a function returns `undefined`.
- `return` ends the function immediately.
- To return several values, return an object or array and destructure.

```js
function splitAmount(claim) {
  const approved = claim.approved ?? 0;
  return { approved, shortfall: claim.amount - approved };
}
const { approved, shortfall } = splitAmount({ amount: 45000, approved: 40000 });
// approved = 40000, shortfall = 5000

function minMax(nums) {
  return [Math.min(...nums), Math.max(...nums)];
}
const [lo, hi] = minMax([45000, 120000, 15000]);   // lo = 15000, hi = 120000
```

### Arrow implicit returns

An arrow with an **expression body** (no braces) returns that expression.

```js
const double = n => n * 2;              // returns n * 2
const doubleBlock = n => { n * 2; };    // block body, no return → undefined
```

**Object literal gotcha:** braces after `=>` are read as a block, not an object.

```js
const toRow = c => { id: c.id, status: c.status };    // SyntaxError (or label nonsense)
const toRowOk = c => ({ id: c.id, status: c.status }); // wrap in parentheses

const toId = c => { id: c.id };   // valid but returns undefined: `id:` is a label
toId({ id: 1001 });               // → undefined
```

**ASI trap:** `return` followed by a newline returns `undefined` (see Operators & Type Coercion). Keep the expression on the same line.

## 5. First-Class and Higher-Order Functions

**First-class:** functions are values. You can store them in variables, arrays and objects, pass them as arguments and return them.

```js
const isPending = c => c.status === 'Pending';
const rules = [isPending, c => c.amount > 100000];   // array of functions
const actions = { approve: c => ({ ...c, status: 'Approved' }) };
```

**Higher-order function:** a function that takes and/or returns a function. `map`, `filter`, `reduce`, `sort`, `setTimeout` and `addEventListener` are all higher-order.

```js
// Takes a function
const pending = claims.filter(isPending);

// Returns a function (a function factory)
function statusIs(status) {
  return c => c.status === status;
}
const settled = claims.filter(statusIs('Settled'));    // 1001, 1005, 1006

function minAmount(limit) {
  return c => c.amount >= limit;
}
claims.filter(minAmount(100000)).map(c => c.id);       // [1002, 1005]

// Combine predicates
const and = (...preds) => x => preds.every(p => p(x));
claims.filter(and(statusIs('Settled'), minAmount(50000))).map(c => c.id);   // [1005, 1006]
```

Returned functions remember the variables of the function that created them (`status`, `limit`). That is a closure; see Closures.

## 6. Callbacks

A **callback** is a function passed to another function to be called later: once per item (synchronous) or when something finishes (asynchronous).

```js
// Synchronous callback: called during the map call
const ids = claims.map(c => c.id);

// Asynchronous callback: called later by the event loop
setTimeout(() => console.log('Reminder: 2 claims pending'), 1000);
button.addEventListener('click', () => approve(1002));

// Your own function accepting a callback
function eachPending(claims, callback) {
  for (const c of claims) {
    if (c.status === 'Pending') callback(c);
  }
}
eachPending(claims, c => console.log(c.id));
// → 1002
// → 1007
```

**Pass the function, don't call it**

```js
setTimeout(showReminder, 1000);      // correct: passes the function
setTimeout(showReminder(), 1000);    // BUG: calls now, passes its return value
setTimeout(() => showReminder('Ravi'), 1000);   // wrap to pass arguments
```

**`map(parseInt)` gotcha:** `map` passes `(value, index, array)`, and `parseInt` takes `(string, radix)`.

```js
['10', '10', '10'].map(parseInt);           // [10, NaN, 2]  (radix 0, 1, 2)
['10', '10', '10'].map(s => parseInt(s, 10)); // [10, 10, 10]
['10', '10', '10'].map(Number);             // [10, 10, 10]
```

Asynchronous callbacks and "callback hell" are covered in Callbacks & Promises.

## 7. IIFE (Immediately Invoked Function Expression)

A function defined and called in one go. Before modules and block scope, it was the way to create a private scope.

```js
(function () {
  const secret = 'only visible here';
  console.log('runs immediately');
})();

(() => {
  // arrow version
})();

const counter = (function () {
  let count = 0;                  // private state
  return { next: () => ++count };
})();
counter.next();   // 1
counter.next();   // 2
```

The wrapping parentheses make the parser treat `function` as an expression (a statement starting with `function` would be a declaration and can't be called immediately).

**Today:** modules give each file its own scope and `{ }` blocks scope `let`/`const`, so IIFEs are rarer. Still used for: async code at the top level of a classic script (`(async () => { await ... })();`), one-off initialisation, and in older code/libraries (the "module pattern").

## 8. Pure Functions vs Side Effects

A **pure function**: (1) same inputs always give the same output, (2) no side effects (doesn't change anything outside itself).

```js
// Pure
const netPayable = (claim) => (claim.approved ?? 0);
const withStatus = (claim, status) => ({ ...claim, status });   // returns a new object

// Impure: mutates its argument
function approveInPlace(claim) {
  claim.status = 'Approved';         // side effect on the caller's object
}

// Impure: depends on / changes outside state
let processed = 0;
function markProcessed() { processed++; }          // changes outer variable
function isRecent(claim) { return Date.now() - claim.createdAt < 86400000; } // depends on time
```

**Side effects include:** mutating arguments or outer variables, logging, network calls, DOM updates, writing storage, reading the current time or random numbers.

**Why prefer pure functions:** easy to test (no setup), easy to reason about, safe to cache (memoize), and required for React state updates and Redux reducers. Programs need side effects; keep them at the edges (event handlers, API layer) and the core logic pure. See Functional Programming in JavaScript.

## 9. Recursion

A function that calls itself, with a **base case** that stops it.

```js
function factorial(n) {
  if (n <= 1) return 1;              // base case
  return n * factorial(n - 1);       // recursive case
}
factorial(5);   // 120

// Natural fit: tree-shaped data
const hospitalTree = {
  name: 'Group',
  claims: 2,
  children: [
    { name: 'City Care', claims: 3, children: [] },
    { name: 'Lifeline', claims: 2, children: [{ name: 'Lifeline East', claims: 1, children: [] }] },
  ],
};

function countClaims(node) {
  return node.claims + node.children.reduce((sum, child) => sum + countClaims(child), 0);
}
countClaims(hospitalTree);   // 8  (2 + 3 + 2 + 1)
```

**Stack limit:** each call adds a stack frame. Deep recursion (roughly 10,000+ frames, engine dependent) throws `RangeError: Maximum call stack size exceeded`. Proper tail calls are in the spec but only Safari implements them; V8 (Chrome, Node) does not. For deep or unbounded data, use a loop with an explicit stack.

```js
function countClaimsIterative(root) {
  let total = 0;
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    total += node.claims;
    stack.push(...node.children);
  }
  return total;
}
countClaimsIterative(hospitalTree);   // 8
```

## 10. Function Properties and Named Function Expressions

Functions are objects with properties.

```js
function approve(id, amount, note = '') {}
approve.name;      // 'approve'
approve.length;    // 2  (params before the first default/rest)

const reject = (id) => {};
reject.name;       // 'reject'  (inferred from the variable)
reject.length;     // 1

((...args) => {}).length;   // 0
(function (a, b = 1, c) {}).length;   // 1

const bound = approve.bind(null, 1002);
bound.name;        // 'bound approve'
bound.length;      // 1

// You can attach your own properties (rarely needed)
approve.calls = 0;
```

**Named function expressions** give a function expression its own name, visible only inside it. Useful for recursion and for stack traces.

```js
const fact = function inner(n) {
  return n <= 1 ? 1 : n * inner(n - 1);   // safe even if "fact" is reassigned
};
// inner(3);   // ReferenceError: inner is not defined (name is local to the function)

// Stack traces show names; anonymous callbacks show "<anonymous>"
claims.forEach(function logClaim(c) {
  if (c.amount < 0) throw new Error('negative');   // trace shows "at logClaim"
});
```

Modern engines infer names for `const f = () => {}` and object methods, so traces are usually readable. Inline anonymous callbacks (`.map(c => ...)`) are the ones that show as anonymous.

**Other members:** `call`, `apply` and `bind` (control `this`, see The this Keyword), and `toString()` returns the source text.

## 11. Comparison with C# Delegates and Lambdas

| C# | JavaScript |
| --- | --- |
| `Func<Claim, bool> isPending = c => c.Status == "Pending";` | `const isPending = c => c.status === 'Pending';` |
| `Action<string> log = msg => Console.WriteLine(msg);` | `const log = msg => console.log(msg);` |
| Delegate types (`Func<>`, `Action<>`, `Predicate<>`) | No types: any function is a value |
| `params int[] amounts` | `...amounts` |
| Optional parameters (compile-time constants) | Default parameters (any expression, evaluated per call) |
| Named arguments `Approve(id: 1, amount: 5)` | Options object `approve({ id: 1, amount: 5 })` |
| Method overloading | None: one function checks its arguments |
| Local functions | Nested function declarations |
| `static` lambda / no capture | Arrow functions always can capture (closures) |
| Multicast delegates, `event` | `EventTarget`/`addEventListener`, or an array of callbacks |
| `ref` / `out` | Return an object or array |
| Extension methods | Plain functions taking the object (or prototype changes: avoid) |
| Expression-bodied members `=>` | Arrow implicit return |
| `async Task<T>` | `async function` returning `Promise<T>` |

```js
// No overloading: last definition wins
function format(amount) { return `₹${amount}`; }
function format(amount, currency) { return `${currency} ${amount}`; }
format(45000);   // 'undefined 45000'

// Do it with a default or a type check instead
function formatAmount(amount, currency = 'INR') {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency }).format(amount);
}
formatAmount(45000);          // '₹45,000.00'
```

## 12. Practice

**1. Fix the arrow.** Why does this return `[undefined, undefined]`? Fix it.

```js
const rows = [{ id: 1001, status: 'Settled' }, { id: 1002, status: 'Pending' }]
  .map(c => { id: c.id });
```

```js
// The braces are a block with a label "id:"; nothing is returned.
const rows = [{ id: 1001, status: 'Settled' }, { id: 1002, status: 'Pending' }]
  .map(c => ({ id: c.id }));   // [{ id: 1001 }, { id: 1002 }]
```

**2. Default and rest.** Write `fee(amount, rate = 0.02, ...extras)` returning `amount * rate` plus the sum of `extras`.

```js
function fee(amount, rate = 0.02, ...extras) {
  return amount * rate + extras.reduce((s, n) => s + n, 0);
}
fee(45000);               // 900
fee(45000, 0.01, 100, 50);// 600
fee(45000, undefined, 100); // 1000  (undefined → default rate)
```

**3. Function factory.** Write `hospitalIs(name)` returning a predicate, and use it to list ids for City Care.

```js
const hospitalIs = name => c => c.hospital === name;
claims.filter(hospitalIs('City Care')).map(c => c.id);   // [1001, 1004, 1007]
```

**4. Make it pure.** Rewrite so the original claim is not changed.

```js
function reject(claim) {
  claim.status = 'Rejected';
  claim.approved = 0;
  return claim;
}
```

```js
const reject = claim => ({ ...claim, status: 'Rejected', approved: 0 });
```

**5. Recursive sum.** Sum all numbers in an arbitrarily nested array like `[45000, [120000, [30000]], 15000]`.

```js
function deepSum(items) {
  let sum = 0;
  for (const item of items) {
    sum += Array.isArray(item) ? deepSum(item) : item;
  }
  return sum;
}
deepSum([45000, [120000, [30000]], 15000]);   // 210000
// One-liner alternative: arr.flat(Infinity).reduce((s, n) => s + n, 0)
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Three forms: declarations (hoisted), expressions and arrows (not hoisted, follow `let`/`const` rules).
- Arrows have no own `this`, `arguments` or `prototype` and can't be used with `new`.
- Missing arguments are `undefined`; defaults apply only for `undefined` and are evaluated on every call.
- Use an options object for named/optional parameters.
- Rest collects into a real array; spread expands an iterable into arguments. Prefer rest over `arguments`.
- Arrow returning an object literal needs `({ ... })`.
- Functions are first-class values; higher-order functions take or return functions.
- Pass callbacks without calling them: `setTimeout(fn, 1000)`, not `setTimeout(fn(), 1000)`.
- Prefer pure functions for logic; keep side effects at the edges.
- Recursion needs a base case; V8 has no tail-call optimisation, so use loops for deep data.
- No overloading in JS: later declarations replace earlier ones.

**Cheat sheet**

```js
function decl(a, b = 1, ...rest) { return a + b; }       // hoisted
const expr = function named(a) { return named.length; };  // named function expression
const arrow = (a, b) => a + b;                            // implicit return
const obj = () => ({ id: 1 });                            // return object literal
const opts = ({ page = 1, size = 20 } = {}) => [page, size];   // named params
Math.max(...amounts);                                     // spread arguments
const make = status => c => c.status === status;          // function factory
(() => { /* IIFE */ })();
fn.name; fn.length;                                       // properties
setTimeout(fn, 0);  setTimeout(() => fn(x), 0);           // pass, don't call
```

**Checklist**

- [ ] Fill in the declaration/expression/arrow comparison table
- [ ] Explain when a default parameter applies (`undefined` vs `null`)
- [ ] Use an options object with destructured defaults
- [ ] Use rest parameters and spread arguments
- [ ] Return an object literal from an arrow
- [ ] Write a higher-order function that returns a predicate
- [ ] Explain why `['10','10','10'].map(parseInt)` is wrong
- [ ] Write an IIFE and explain why it's rarer now
- [ ] Identify side effects in a function and make it pure
- [ ] Write a recursive function and its iterative version

**Interview questions (short answers)**

1. **Function declaration vs expression?** Declarations are hoisted with their body and can be called before the line; expressions are values assigned to variables and exist only after that line runs.
2. **Arrow vs regular function?** Arrows have lexical `this`, no `arguments`, no `prototype`, can't be constructors, and allow implicit returns.
3. **When do default parameters apply?** When the argument is `undefined` (missing or passed as `undefined`), not for `null`.
4. **Rest vs `arguments`?** Rest is a real array of the remaining arguments and works in arrows; `arguments` is array-like, includes all arguments and only exists in regular functions.
5. **What is a higher-order function?** A function that takes a function as an argument or returns one (`map`, `filter`, function factories).
6. **What is a callback?** A function passed to another function to be called later, synchronously or asynchronously.
7. **What is an IIFE and why was it used?** A function expression invoked immediately; used to create private scope before ES modules and block scoping.
8. **What is a pure function?** Same output for the same input and no side effects.
9. **Why does `c => { id: c.id }` return `undefined`?** The braces are parsed as a block, `id:` as a label; wrap object literals in parentheses.
10. **What is `function.length`?** The number of declared parameters before the first default or rest parameter.
11. **Does JavaScript support function overloading?** No; a later function with the same name replaces the earlier one. Check arguments or use defaults/options objects.
12. **What does "functions are first-class" mean?** Functions are values: assignable, passable, returnable and storable in data structures.
13. **What is a named function expression good for?** Self-reference (recursion) that survives reassignment, and readable stack traces.
14. **Does JS optimise tail calls?** Only Safari implements proper tail calls; V8 doesn't, so deep recursion can overflow the stack.
15. **How do JS functions compare to C# delegates?** Any JS function is like a delegate instance with no declared type; arrows are like lambdas; rest is `params`; options objects replace named arguments.
