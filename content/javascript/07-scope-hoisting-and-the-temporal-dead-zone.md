# Scope, Hoisting & the Temporal Dead Zone

How JavaScript decides which variable a name refers to: the four kinds of scope, lexical scoping and the scope chain, hoisting of `var`, functions, `let`, `const` and `class`, the temporal dead zone, shadowing, `globalThis` and accidental globals, the classic `var`-in-a-loop bug, and execution contexts explained simply.

## 1. The Four Kinds of Scope

**Scope** is the region of code where a name (variable, function, class) is visible.

| Scope | Created by | Holds |
| --- | --- | --- |
| **Global** | The runtime (one per page / Node process) | Built-ins (`console`, `Math`), classic-script top-level `var`/functions, and top-level `let`/`const` of classic scripts |
| **Module** | Each ES module file | Top-level declarations of that file; invisible to other files unless exported |
| **Function** | Every function call | Parameters, `var`, `let`, `const` and inner functions declared in the function |
| **Block** | Any `{ }`: `if`, `for`, `while`, `switch`, `try`, bare blocks | `let`, `const`, `class` (and functions in strict mode); **not** `var` |

```js
// module scope (main.js with type="module")
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function summarise(claims) {                 // function scope
  let total = 0;
  for (const c of claims) {                  // block scope (loop body; c is per-iteration)
    total += c.amount;
    if (c.status === 'Pending') {            // block scope
      const note = `Pending: ${c.id}`;
      var seen = true;                       // var ignores blocks: function-scoped
      console.log(note);
    }
  }
  console.log(seen);                         // → true (var leaked out of the if block)
  // console.log(note);                      // ReferenceError: note is not defined
  return inr.format(total);
}
```

## 2. Lexical Scoping and the Scope Chain

JavaScript is **lexically** (statically) scoped: a function's access to variables is decided by **where it is written** in the source, not where it is called from.

When code uses a name, the engine looks it up in the current scope, then the enclosing scope, and so on outward until the global scope. That path is the **scope chain**. If the name isn't found, it's a `ReferenceError`.

```js
// module scope
const currency = 'INR';

function report(claims) {
  // function scope
  const label = 'Approved total';

  if (claims.length > 0) {
    // block scope
    const approvedTotal = claims.reduce((s, c) => s + (c.approved ?? 0), 0);
    console.log(`${label}: ${approvedTotal} ${currency}`);
    // approvedTotal: found in block
    // label:         not in block → found in function scope
    // currency:      not in block or function → found in module scope
    // console:       found in global scope
  }
}
```

```mermaid
flowchart BT
  B["Block scope: approvedTotal"] --> F["Function scope report: claims, label"]
  F --> M["Module scope: currency, report"]
  M --> G["Global scope: console, Math, globalThis"]
```

Lookup goes **outward only**. Outer scopes cannot see inner variables.

**Lexical, not dynamic**

```js
const status = 'module';

function printStatus() {
  console.log(status);            // looks up where printStatus is WRITTEN
}

function caller() {
  const status = 'caller';
  printStatus();                  // calling from here doesn't matter
}
caller();                         // → module
```

This is what makes closures work: an inner function keeps access to its lexical scope even after the outer function returns (see Closures). Note that `this` is the exception: in regular functions it depends on the call site (see The this Keyword).

**Coming from C#:** the same lexical rules as C# blocks and lambdas, except `var` (function-scoped) and that JS allows shadowing that C# forbids (section 6).

## 3. Hoisting

Before any code in a scope runs, the engine scans it and creates bindings for all declarations in that scope. This is called **hoisting**: declarations behave as if they were moved to the top of their scope. What differs is **what the binding is initialised to**.

| Declaration | Hoisted to | Initial value before its line runs | Access before declaration |
| --- | --- | --- | --- |
| `var x` | Top of function (or global/module) | `undefined` | Returns `undefined` |
| `function f() {}` | Top of scope (block-scoped in strict mode) | The whole function | Works: can be called |
| `let x` | Top of block | Uninitialised (TDZ) | `ReferenceError` |
| `const x` | Top of block | Uninitialised (TDZ) | `ReferenceError` |
| `class C` | Top of block | Uninitialised (TDZ) | `ReferenceError` |
| `const f = () => {}` / function expression | Like `const`/`var` | TDZ / `undefined` | `ReferenceError` / `TypeError: f is not a function` |
| `import` | Top of module | Already linked before the module runs | Works |

### `var`: hoisted and initialised to `undefined`

```js
console.log(total);   // → undefined   (no error!)
var total = 605000;
console.log(total);   // → 605000

// What the engine effectively does:
// var total;              (creation: total = undefined)
// console.log(total);
// total = 605000;         (assignment stays in place)
```

### Function declarations: hoisted with their body

```js
console.log(formatId(1002));   // → CLM-1002   (works before the declaration)

function formatId(id) {
  return `CLM-${id}`;
}
```

This is why you can put helper functions at the bottom of a file and call them from the top.

### Function expressions and arrows: only the variable is hoisted

```js
// With var: the variable exists but is undefined
console.log(typeof approve);   // → undefined
// approve(1002);              // TypeError: approve is not a function
var approve = function (id) { return id; };

// With const: TDZ
// reject(1004);               // ReferenceError: Cannot access 'reject' before initialization
const reject = (id) => id;
```

### `let`, `const`, `class`: hoisted but uninitialised

```js
// console.log(pending);       // ReferenceError: Cannot access 'pending' before initialization
let pending = 135000;

// new ClaimService();         // ReferenceError: Cannot access 'ClaimService' before initialization
class ClaimService {}
```

**Proof that `let` is hoisted:** if it weren't, the inner `console.log` would find the outer variable.

```js
const status = 'outer';
{
  // console.log(status);      // ReferenceError, NOT 'outer'
  const status = 'inner';      // the inner binding exists from the start of the block
}
```

**Function declarations inside blocks:** in strict mode (modules, classes) they are block-scoped. In sloppy mode, browsers apply legacy rules that make them partly visible outside the block. Avoid declaring functions inside `if` blocks; use `const f = () => {}` instead.

## 4. The Temporal Dead Zone (TDZ)

The **TDZ** is the period between entering a scope and the line where a `let`/`const`/`class` is declared. Accessing the binding during that time throws `ReferenceError`. It is "temporal" because it is about **time** (execution order), not position in the file.

```js
{
  // TDZ for `rate` starts here
  // console.log(rate);        // ReferenceError
  const calc = () => rate * 2; // fine: defining the function doesn't read rate
  // calc();                   // ReferenceError: still in the TDZ
  const rate = 0.9;            // TDZ ends
  calc();                      // 1.8: works now, even though calc was written above
}
```

### `typeof` doesn't protect you in the TDZ

```js
typeof undeclaredName;   // 'undefined' (safe for names that don't exist at all)

{
  // typeof token;       // ReferenceError: token is in the TDZ
  let token = 'abc';
}
```

### Self-reference

```js
// let x = x + 1;          // ReferenceError: x is in its TDZ on the right-hand side
const claim = { id: 1001, self: claim };   // ReferenceError for the same reason
```

### Default parameters have their own TDZ

Parameters are initialised left to right. A default can use **earlier** parameters, not later ones.

```js
function range(start, end = start + 10) {     // OK: start is initialised
  return [start, end];
}
range(5);   // [5, 15]

function broken(a = b, b = 1) {               // b is in the TDZ when a's default runs
  return [a, b];
}
// broken();         // ReferenceError: Cannot access 'b' before initialization
broken(3);          // [3, 1]: fine, a's default isn't evaluated

function selfRef(x = x) {}
// selfRef();        // ReferenceError: Cannot access 'x' before initialization
```

### Why the TDZ exists

- Catches bugs: using a variable before it's set is almost always a mistake; `var` hides it as `undefined`.
- Makes `const` meaningful: a `const` should never be observed with two different values (`undefined` then the real one).
- Gives `let`/`const` the same "declare before use" feel as C#.

## 5. Execution Contexts: Creation vs Execution Phase

An **execution context** is the environment the engine creates to run a piece of code. There is one **global** context (or one per module), and a new **function** context for every function call. They are stacked on the **call stack**.

Each context is set up in two phases.

**1. Creation phase** (before any line of that code runs)

- Create the scope (an "environment record") for this code.
- Hoist declarations into it:
  - `var` → `undefined`
  - function declarations → the full function
  - `let` / `const` / `class` → created but **uninitialised** (TDZ)
  - parameters → argument values (defaults evaluated in order)
- Link to the **outer** scope (where the function was written): this forms the scope chain.
- Determine `this` (for regular functions, based on how it was called).

**2. Execution phase**

- Run the code line by line: assignments happen, `let`/`const` become initialised when their line runs, functions are called (each call pushes a new context).

**Walk-through**

```js
var label = 'Total';
const claims = [45000, 120000];

function sum(list) {
  var result = 0;
  for (const n of list) result += n;
  return result;
}

console.log(label, sum(claims));   // → Total 165000
```

```text
Global creation phase:
  label  = undefined          (var)
  claims = <uninitialised>    (const, TDZ)
  sum    = function sum(...)  (function declaration)

Global execution phase:
  label  = 'Total'
  claims = [45000, 120000]
  call sum(claims)  ──► new function context pushed on the call stack

  sum creation phase:
    list   = [45000, 120000]  (parameter)
    result = undefined        (var)
    outer  = global scope     (where sum was written)
  sum execution phase:
    result = 0 → 45000 → 165000
    return 165000  ──► context popped

  console.log('Total', 165000)
```

```mermaid
flowchart BT
  S["sum() context: list, result"] --> GC["Global context: label, claims, sum"]
```

**Interview phrasing:** "Hoisting isn't code moving. During the creation phase of an execution context, the engine registers all declarations in that scope; `var` is initialised to `undefined`, function declarations to the function, and `let`/`const`/`class` stay uninitialised until their line runs, which is the TDZ."

## 6. Shadowing

An inner scope can declare a name that already exists in an outer scope. The inner one **shadows** (hides) the outer one inside that scope.

```js
const status = 'All';

function filterClaims(claims, status) {         // parameter shadows module-level status
  return claims.filter(c => c.status === status);
}

for (const c of claims) {
  const status = c.status.toUpperCase();         // shadows within the loop body
  console.log(status);
}
console.log(status);                             // → All (outer unchanged)
```

**Rules**

- `let`/`const` can shadow any outer variable.
- You **can't** redeclare in the **same** scope: `let x; let x;` is a `SyntaxError`.
- "Illegal shadowing": a `var` inside a block can't redeclare a `let` from an enclosing block of the same function, because `var` hoists to the function scope and would clash.

```js
function f() {
  let x = 1;
  {
    // var x = 2;    // SyntaxError: Identifier 'x' has already been declared
    let x = 2;       // fine: block-scoped shadow
  }
}
```

**Coming from C#:** C# forbids a local in a nested block from having the same name as a local in an enclosing scope (CS0136). JS allows it. It's legal but confusing; ESLint `no-shadow` warns about it.

## 7. `globalThis` and Accidental Globals

### The global object

| Environment | Global object name |
| --- | --- |
| Browser (main thread) | `window` (also `self`, `frames`) |
| Web Worker | `self` |
| Node.js | `global` |
| Everywhere (ES2020) | **`globalThis`** |

```js
globalThis.setTimeout === setTimeout;   // true
globalThis.appConfig = { apiUrl: 'https://localhost:7080' };   // explicit global (use sparingly)
```

### What becomes a property of the global object

In a **classic script** (not a module):

```js
var a = 1;              // creates window.a
function b() {}         // creates window.b
let c = 3;              // global, but NOT window.c
const d = 4;            // global, but NOT window.d
console.log(window.a, window.c);   // → 1 undefined
```

In an **ES module** none of these are global; they are module-scoped. Node CommonJS files are wrapped in a function, so their top-level variables are module-local too.

All classic `<script>` tags on a page share one global scope, so two scripts declaring the same top-level `let` throw `SyntaxError: Identifier 'x' has already been declared`. That kind of collision is one reason modules exist.

### Accidental globals

In sloppy mode, assigning to an undeclared name **creates a global variable**.

```js
function calculateTotal(claims) {
  totl = 0;                              // typo: no declaration
  for (const c of claims) totl += c.amount;
  return totl;
}
calculateTotal([{ amount: 45000 }]);
console.log(window.totl);                // → 45000 in sloppy mode: leaked global
```

In **strict mode** (all ES modules and classes, or `'use strict'`), the same code throws `ReferenceError: totl is not defined`. Another source of accidental globals: `let a = b = 0;` declares `a` but assigns an undeclared `b`.

**Prevent them:** use modules (strict by default), declare everything with `const`/`let`, and enable ESLint `no-undef`.

## 8. The Classic `var` in a Loop with `setTimeout` Bug

```js
for (var i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 100);
}
// → 3
// → 3
// → 3
```

**Why:** `var i` is a **single** function-scoped variable shared by all iterations. The callbacks run after the loop has finished (event loop), and by then `i` is 3. All three closures reference the same `i`.

### Fix 1: `let` (the modern fix)

```js
for (let i = 0; i < 3; i++) {
  setTimeout(() => console.log(i), 100);
}
// → 0
// → 1
// → 2
```

`let` in a `for` header creates a **fresh binding per iteration** (the engine copies the value into each new iteration's scope), so each callback closes over its own `i`.

### Fix 2: IIFE (pre-ES2015)

```js
for (var i = 0; i < 3; i++) {
  (function (j) {
    setTimeout(() => console.log(j), 100);   // j is a new variable per call
  })(i);
}
// → 0
// → 1
// → 2
```

### Fix 3: pass the value as an argument

```js
for (var i = 0; i < 3; i++) {
  setTimeout((j) => console.log(j), 100, i);   // extra setTimeout args go to the callback
}
// → 0
// → 1
// → 2
```

### Real-world version: event handlers

```js
const buttons = document.querySelectorAll('.approve');   // one per claim row
const ids = [1002, 1007];
for (var k = 0; k < ids.length; k++) {
  buttons[k].addEventListener('click', () => approve(ids[k]));   // BUG: k is 2 → ids[2] undefined
}
// Fix: for (let k = 0; ...) or ids.forEach((id, k) => buttons[k].addEventListener('click', () => approve(id)))
```

**Coming from C#:** C# 5 fixed the same problem for `foreach` (each iteration gets a fresh variable), but a classic `for (int i...)` loop capturing `i` in a lambda still shares one variable. JS `let` gives a fresh binding even in a classic `for`.

## 9. Practice

**1. Predict the output.**

```js
console.log(a);
console.log(typeof b);
console.log(c());
var a = 1;
var b = function () {};
function c() { return 'c'; }
```

```js
// → undefined      (var hoisted as undefined)
// → undefined      (b is undefined until its assignment line)
// → c              (function declaration hoisted with its body)
```

**2. TDZ or not?** Which calls throw?

```js
function show() { return limit; }
// show();                // (A)
const limit = 100000;
show();                   // (B)
```

```js
// (A) throws ReferenceError: limit is still in the TDZ when show() reads it.
// (B) returns 100000: by then limit is initialised. Defining show earlier is fine.
```

**3. Fix the loop.** Make it log the claim ids 1001, 1002, 1003 after one second, without changing `var` to `let`.

```js
const ids = [1001, 1002, 1003];
for (var i = 0; i < ids.length; i++) {
  setTimeout(() => console.log(ids[i]), 1000);   // logs undefined three times
}
```

```js
for (var i = 0; i < ids.length; i++) {
  ((index) => setTimeout(() => console.log(ids[index]), 1000))(i);   // IIFE
}
// or: ids.forEach(id => setTimeout(() => console.log(id), 1000));
```

**4. Shadowing.** What does this print?

```js
let status = 'Pending';
function update() {
  let status = 'Approved';
  if (true) {
    let status = 'Settled';
    console.log(status);
  }
  console.log(status);
}
update();
console.log(status);
```

```js
// → Settled
// → Approved
// → Pending
```

**5. Default parameter TDZ.** Which call throws, and why?

```js
function fees(amount, rate = defaultRate(amount), extra = rate * 100) {
  return amount * rate + extra;
}
function defaultRate(amount) { return amount > 100000 ? 0.01 : 0.02; }
fees(45000);
```

```js
// No error: parameters initialise left to right, and defaultRate is a hoisted declaration.
// rate = 0.02, extra = 2 → 45000 * 0.02 + 2 = 902
// It WOULD throw if rate's default referred to extra (still in its TDZ).
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Four scopes: global, module, function, block. `var` ignores blocks; `let`/`const`/`class` respect them.
- Scoping is lexical: lookup follows where code is written, outward through the scope chain.
- All declarations are hoisted; `var` starts as `undefined`, function declarations as the function, `let`/`const`/`class` uninitialised (TDZ).
- The TDZ lasts from the start of the scope until the declaration line executes; it's about time, not position.
- `typeof` on a TDZ variable throws; on an undeclared name it returns `'undefined'`.
- Defaults are evaluated left to right; a default can't use a later parameter.
- Shadowing is legal in JS (unlike C#) but confusing; you can't redeclare in the same scope.
- Use `globalThis` for the global object; modules don't create globals.
- Sloppy-mode assignment to undeclared names creates globals; strict mode throws.
- `var` in a loop is one shared binding; `let` creates one per iteration.

**Cheat sheet**

```js
// Hoisting
console.log(v);   // undefined          var v = 1;
f();              // works              function f() {}
// l;             // ReferenceError     let l = 1;   (TDZ)
// g();           // TypeError          var g = () => {};
// h();           // ReferenceError     const h = () => {};

// TDZ in defaults
function ok(a, b = a) {}        // fine
function bad(a = b, b) {}       // bad() → ReferenceError

// Block scope
{ let x = 1; var y = 2; }       // x gone, y still visible in the function

// Loops
for (let i = 0; i < 3; i++) setTimeout(() => console.log(i));   // 0 1 2
for (var i = 0; i < 3; i++) setTimeout(() => console.log(i));   // 3 3 3

// Global
globalThis;                     // window / global / self
'use strict';                   // undeclared assignment → ReferenceError (default in modules)
```

**Checklist**

- [ ] Name the four scopes and what each holds
- [ ] Draw the scope chain for a nested block inside a function inside a module
- [ ] Explain lexical vs dynamic scoping with an example
- [ ] State how `var`, function declarations and `let`/`const`/`class` are hoisted
- [ ] Explain the TDZ and show it with `typeof` and default parameters
- [ ] Describe the creation and execution phases of an execution context
- [ ] Explain shadowing and illegal shadowing
- [ ] Explain why `var` creates `window` properties and `let` doesn't
- [ ] Fix the `var` + `setTimeout` loop three ways

**Interview questions (short answers)**

1. **What is scope?** The region where a name is accessible: global, module, function or block.
2. **What is lexical scoping?** Variable access is determined by where code is written, not where it's called.
3. **What is the scope chain?** The sequence of nested scopes searched outward from the current one to resolve a name.
4. **What is hoisting?** Declarations are registered at the start of their scope during the creation phase, so they exist before their line runs.
5. **Are `let` and `const` hoisted?** Yes, but they stay uninitialised until their declaration runs; accessing them earlier throws (TDZ).
6. **What is the temporal dead zone?** The time between entering a scope and executing a `let`/`const`/`class` declaration, during which access throws `ReferenceError`.
7. **Function declaration vs expression hoisting?** Declarations are hoisted with their body; expressions only hoist the variable (`undefined` for `var`, TDZ for `let`/`const`).
8. **Why does `for (var i...)` with `setTimeout` print 3, 3, 3?** One shared function-scoped `i`; callbacks run after the loop ends when `i` is 3. `let` creates a fresh binding per iteration.
9. **What is an execution context?** The environment for running code (global/module or per function call), with a scope, an outer reference and `this`, created in a creation phase then run in an execution phase.
10. **What is shadowing?** An inner-scope declaration hiding an outer variable with the same name.
11. **What is `globalThis`?** A standard reference to the global object in every environment (`window`, `global`, `self`).
12. **How do accidental globals happen?** Assigning to an undeclared variable in sloppy mode; strict mode throws a `ReferenceError` instead.
13. **Does `typeof` on an undeclared variable throw?** No, it returns `'undefined'`; but `typeof` on a `let`/`const` in its TDZ does throw.
14. **Can a default parameter refer to another parameter?** Only to earlier ones; later parameters are still in their TDZ.
15. **Do top-level `let`/`const` create `window` properties?** No; only `var` and function declarations in classic scripts do. In modules nothing at top level is global.
