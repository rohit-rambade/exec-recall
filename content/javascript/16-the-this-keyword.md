# The this Keyword

In JavaScript, `this` is decided by **how a function is called**, not where it is written (arrow functions are the exception). This page covers the four binding rules, their precedence, arrow functions, the "lost `this`" bug and its fixes, `this` in classes and DOM handlers, `globalThis`, and output puzzles.

## 1. Why `this` Confuses C# Developers

In C#, `this` inside an instance method is **always** the object the method belongs to. It is fixed at compile time.

In JavaScript, a function is just a value. The same function can be attached to many objects, passed as a callback, or called on its own. So `this` is a hidden parameter filled in **at call time**:

```js
function describe() {
  return `Claim ${this.id} is ${this.status}`;
}

const c1 = { id: 1002, status: 'Pending', describe };
const c2 = { id: 1003, status: 'Approved', describe };

c1.describe();   // → 'Claim 1002 is Pending'
c2.describe();   // → 'Claim 1003 is Approved'   (same function, different this)
```

Think of every regular function call as `fn.call(thisValue, ...args)`. The rules below decide what `thisValue` is.

| Call form | `this` is |
| --- | --- |
| `fn()` | `undefined` (strict mode) or `globalThis` (sloppy mode) |
| `obj.fn()` | `obj` |
| `fn.call(x)`, `fn.apply(x)`, `fn.bind(x)()` | `x` |
| `new Fn()` | The newly created object |
| Arrow function | `this` of the enclosing scope (lexical), never changes |

## 2. Default Binding

A plain call with nothing before the dot.

```js
'use strict';
function whoAmI() { return this; }
whoAmI();   // → undefined
```

```js
// Sloppy (non-strict) script
function whoAmI() { return this; }
whoAmI() === globalThis;   // → true (window in browsers, global in Node CommonJS)
```

**Strict mode is on automatically** inside ES modules (`import`/`export`, `<script type="module">`) and inside `class` bodies. Most modern code therefore gets `undefined`, which turns silent bugs (writing to `window`) into loud `TypeError`s:

```js
'use strict';
function setStatus(s) { this.status = s; }
setStatus('Approved');   // TypeError: Cannot set properties of undefined (setting 'status')
```

Top-level `this` also differs:

| Context | Top-level `this` |
| --- | --- |
| Browser classic script | `window` |
| Browser module (`type="module"`) | `undefined` |
| Node CommonJS file | `module.exports` (an empty object `{}` at first) |
| Node ES module | `undefined` |

## 3. Implicit Binding (Method Call)

When a function is called as `obj.method()` (or `obj['method']()`), `this` is the object **immediately before the dot** at the time of the call.

```js
const claim = {
  id: 1002,
  amount: 120000,
  approved: null,
  approve(amount) {
    this.approved = amount;
    return this;          // returning this allows chaining
  },
};
claim.approve(100000).approved;   // → 100000
```

Only the **last** object in the chain matters:

```js
const repo = {
  name: 'repo',
  claim: {
    name: 'claim',
    whoAmI() { return this.name; },
  },
};
repo.claim.whoAmI();   // → 'claim'   (not 'repo')
```

The binding comes from the call site, not from where the function was defined. Copying the method out of the object loses it:

```js
const fn = claim.approve;
fn(5000);   // strict: TypeError (this is undefined)
```

This is **implicit binding loss**, the source of most `this` bugs (section 7).

## 4. Explicit Binding: `call`, `apply`, `bind`

You choose `this` yourself.

```js
function describe(prefix, suffix) {
  return `${prefix} ${this.id} (${this.status})${suffix}`;
}
const claim1007 = { id: 1007, status: 'Pending' };

describe.call(claim1007, 'Claim', '!');        // → 'Claim 1007 (Pending)!'   args listed
describe.apply(claim1007, ['Claim', '?']);     // → 'Claim 1007 (Pending)?'   args as array

const bound = describe.bind(claim1007, 'Claim');   // new function, this fixed, 'Claim' pre-filled
bound('.');                                        // → 'Claim 1007 (Pending).'
```

| Method | Calls immediately? | Arguments | Returns |
| --- | --- | --- | --- |
| `call(thisArg, a, b)` | Yes | Listed | Function's result |
| `apply(thisArg, [a, b])` | Yes | Array | Function's result |
| `bind(thisArg, a)` | No | Partially applied | New bound function |

Memory aid: **A**pply takes an **A**rray; **C**all takes **C**ommas.

`apply` was the old way to spread an array into a call: `Math.max.apply(null, amounts)`. Today write `Math.max(...amounts)`.

**`bind` is permanent.** A bound function ignores later `call`, `apply` and `bind` attempts at changing `this`:

```js
const b1 = describe.bind({ id: 1, status: 'A' });
const b2 = b1.bind({ id: 2, status: 'B' });   // has no effect on this
b2('#', '');   // → '# 1 (A)'
```

**Borrowing methods**:

```js
function legacy() {
  return Array.prototype.slice.call(arguments, 1);   // arguments is array-like
}
legacy(1, 2, 3);   // → [2, 3]
// Modern: Array.from(arguments) or rest parameters
```

In strict mode, `call(null)` gives `this === null`; in sloppy mode `null`/`undefined` are replaced with `globalThis`, and primitives are boxed.

## 5. `new` Binding

Calling a function with `new`:

1. Creates a new empty object.
2. Sets its `[[Prototype]]` to `Fn.prototype`.
3. Calls `Fn` with `this` = the new object.
4. Returns the new object (unless `Fn` explicitly returns another **object**).

```js
function Claim(id, amount) {
  this.id = id;
  this.amount = amount;
  this.status = 'Pending';
}
const c = new Claim(1008, 22000);
console.log(c.status);   // → 'Pending'

function Odd() { this.a = 1; return { b: 2 }; }
new Odd();               // → { b: 2 }   (an object return replaces this)
function Odd2() { this.a = 1; return 42; }
new Odd2();              // → { a: 1 }   (primitive returns are ignored)
```

Class constructors work the same way (see Classes in Depth). Calling a class without `new` throws `TypeError: Class constructor Claim cannot be invoked without 'new'`.

## 6. Precedence and Arrow Functions

When more than one rule could apply, the highest wins:

| Priority | Rule | Example |
| --- | --- | --- |
| 1 (highest) | Arrow function: lexical `this`, nothing overrides it | `() => this` |
| 2 | `new` binding | `new Fn()` |
| 3 | Explicit binding (`bind` > `call`/`apply`) | `fn.call(obj)` |
| 4 | Implicit binding | `obj.fn()` |
| 5 (lowest) | Default binding | `fn()` |

```js
function setId(id) { this.id = id; }

const target = {};
const bound = setId.bind(target);
const made = new bound(1009);        // new beats bind
console.log(target.id, made.id);     // → undefined 1009

const obj = { setId };
obj.setId.call(target, 1010);        // explicit beats implicit
console.log(target.id, obj.id);      // → 1010 undefined
```

**Arrow functions capture `this` lexically**

An arrow function has **no own `this`**. It uses `this` from the scope where it was **created**, exactly like a closure captures a variable. `call`, `apply`, `bind` and the dot cannot change it, and arrows cannot be used with `new`.

```js
const queue = {
  ids: [1002, 1007],
  label: 'Pending',
  printRegular() {
    this.ids.forEach(function (id) {
      console.log(this?.label, id);      // this = undefined: regular callback, default binding
    });
  },
  printArrow() {
    this.ids.forEach(id => {
      console.log(this.label, id);       // this = queue: inherited from printArrow
    });
  },
};
queue.printRegular();   // → undefined 1002 / undefined 1007
queue.printArrow();     // → Pending 1002 / Pending 1007
```

(`forEach`, `map` and `filter` also accept a second `thisArg` argument: `ids.forEach(fn, this)`, but an arrow is clearer.)

**Do not use arrows as object methods** when you need `this`:

```js
const badClaim = {
  id: 1003,
  describe: () => `Claim ${this.id}`,   // this = outer scope (module: undefined)
};
// badClaim.describe();   // TypeError in a module: Cannot read properties of undefined (reading 'id')
```

**Decision flowchart**

```mermaid
flowchart TD
  A["How is the function called?"] --> B{"Is it an arrow function?"}
  B -- Yes --> R1["this = this of the enclosing scope"]
  B -- No --> C{"Called with new?"}
  C -- Yes --> R2["this = the new object"]
  C -- No --> D{"Bound via bind, or called via call/apply?"}
  D -- Yes --> R3["this = the given object"]
  D -- No --> E{"Called as obj.method()?"}
  E -- Yes --> R4["this = obj"]
  E -- No --> F{"Strict mode? (modules, classes)"}
  F -- Yes --> R5["this = undefined"]
  F -- No --> R6["this = globalThis"]
```

## 7. Losing `this` in Callbacks (and the Fixes)

Whenever you **pass** a method as a value (to `setTimeout`, `addEventListener`, `then`, `map`, a React prop), the receiver calls it as a plain function. The dot is gone, so implicit binding is gone.

```js
class ClaimPoller {
  constructor(id) {
    this.id = id;
    this.checks = 0;
  }
  check() {
    this.checks++;
    console.log(`checking ${this.id}, attempt ${this.checks}`);
  }
}

const poller = new ClaimPoller(1002);

[1, 2].forEach(poller.check);
// TypeError: Cannot read properties of undefined (reading 'checks')   (class bodies are strict)

fetch('https://localhost:7080/api/claims/1002')
  .then(r => r.json())
  .then(poller.check);              // same TypeError: promise callbacks get this = undefined

setTimeout(poller.check, 1000);
// No TypeError, but still wrong: browsers call timer callbacks with this = window,
// Node with this = the Timeout object. Logs 'checking undefined, attempt NaN'.
```

**Fix 1: wrap in an arrow at the call site**

```js
setTimeout(() => poller.check(), 1000);   // called as poller.check(): implicit binding
```

**Fix 2: `bind`**

```js
setTimeout(poller.check.bind(poller), 1000);

// Or bind once in the constructor (common in older React class components)
class ClaimPoller2 {
  constructor(id) {
    this.id = id;
    this.check = this.check.bind(this);   // own property shadows the prototype method
  }
  check() { console.log(this.id); }
}
```

**Fix 3: arrow function class field** (ES2022)

```js
class ClaimPoller3 {
  id;
  constructor(id) { this.id = id; }
  check = () => {                          // created per instance, this captured at construction
    console.log(`checking ${this.id}`);
  };
}
const p3 = new ClaimPoller3(1007);
setTimeout(p3.check, 0);                   // → 'checking 1007'
```

| Fix | Pros | Cons |
| --- | --- | --- |
| Arrow at call site `() => obj.m()` | Clear, no class changes | New function each time (fine almost always) |
| `obj.m.bind(obj)` | Works anywhere | Each `bind` creates a new function, so `removeEventListener(fn.bind(...))` does not remove it |
| Bind in constructor | One bound copy per instance | Boilerplate |
| Arrow class field | Concise, always bound | One function per instance (not on prototype), not overridable via `super.m()`, harder to spy on in tests |

**Event listener removal gotcha**

```js
// WRONG: bind returns a new function each time, so remove does nothing
button.addEventListener('click', poller.check.bind(poller));
button.removeEventListener('click', poller.check.bind(poller));

// RIGHT: keep a reference
const onClick = () => poller.check();
button.addEventListener('click', onClick);
button.removeEventListener('click', onClick);
```

## 8. `this` in Classes and Event Handlers

**In classes**

- Constructor: `this` is the new instance.
- Instance methods: `this` is whatever the call site gives (usually the instance via `instance.method()`).
- Static methods: `this` is the **class itself** (`Claim.create()` gives `this === Claim`), which makes `new this()` useful for subclass-aware factories.
- Arrow class fields: `this` is always the instance.
- Class bodies are strict, so lost `this` gives `undefined`, never `window`.

```js
class Claim {
  static count = 0;
  static create(id) { this.count++; return new this(id); }   // this = Claim (or subclass)
  constructor(id) { this.id = id; }
}
class UrgentClaim extends Claim {}
const u = UrgentClaim.create(1002);
console.log(u instanceof UrgentClaim);   // → true
console.log(UrgentClaim.count);          // → 1 (this.count++ created an own static on UrgentClaim)
console.log(Claim.count);                // → 0
```

**In DOM event handlers**

With a **regular function** listener, `this` is the element the listener is attached to (`event.currentTarget`). With an **arrow**, `this` is the outer scope.

```html
<button id="approve-1002" data-id="1002">Approve</button>
```

```js
const btn = document.querySelector('#approve-1002');

btn.addEventListener('click', function (event) {
  console.log(this === event.currentTarget);   // → true
  console.log(this.dataset.id);                // → '1002'
});

btn.addEventListener('click', event => {
  console.log(this);                           // module: undefined (outer this)
  console.log(event.currentTarget.dataset.id); // → '1002'   use the event instead
});
```

Best practice: use `event.currentTarget` (the element with the listener) or `event.target` (the element actually clicked) instead of relying on `this`. Then regular functions and arrows behave the same. See Events in Depth.

Inline HTML handlers (`onclick="approve(this)"`) pass the element as `this` inside the attribute code; avoid inline handlers in modern code.

**Objects implementing `handleEvent`**: passing an object as a listener calls `obj.handleEvent(event)` with `this = obj`.

```js
const approver = {
  count: 0,
  handleEvent(e) { this.count++; console.log('approve clicked', this.count); },
};
btn.addEventListener('click', approver);   // this = approver
```

## 9. `globalThis`

`globalThis` (ES2020) is the standard name for the global object in every environment.

| Environment | Global object | `globalThis` |
| --- | --- | --- |
| Browser main thread | `window` | `window` |
| Web Worker | `self` | `self` |
| Node.js | `global` | `global` |

```js
globalThis.setTimeout === setTimeout;   // → true
```

Use it for feature detection (`if ('fetch' in globalThis)`), not for storing app state. Prefer module-scoped variables.

## 10. Output Puzzles

Assume each snippet runs in an **ES module** (strict mode, top-level `this` is `undefined`) unless stated.

**Puzzle 1**

```js
const claim = {
  id: 1001,
  getId() { return this.id; },
};
const getId = claim.getId;
console.log(claim.getId());
console.log(getId?.call({ id: 9 }));
try { console.log(getId()); } catch (e) { console.log(e.constructor.name); }
```

```text
1001
9
TypeError
```

**Puzzle 2**

```js
const repo = {
  name: 'ClaimRepo',
  regular() { return [1].map(function () { return typeof this; })[0]; },
  arrow()   { return [1].map(() => this.name)[0]; },
};
console.log(repo.regular());
console.log(repo.arrow());
```

```text
undefined
ClaimRepo
```

Inside the regular callback `this` is `undefined`, so `typeof this` is the string `'undefined'`.

**Puzzle 3**

```js
const obj = {
  id: 1002,
  outer() {
    const inner = () => this.id;
    return inner.call({ id: 9999 });
  },
};
console.log(obj.outer());
```

```text
1002
```

`call` cannot change an arrow's `this`.

**Puzzle 4**

```js
function show() { return this.id; }
const a = { id: 'a', show };
const b = { id: 'b', show: show.bind(a) };
console.log(a.show());
console.log(b.show());
console.log(b.show.call({ id: 'c' }));
```

```text
a
a
a
```

The bound function ignores both implicit (`b.`) and explicit (`call`) binding.

**Puzzle 5**

```js
const counter = {
  count: 0,
  inc: () => { this.count++; },   // arrow at module top level: this is undefined
};
try { counter.inc(); } catch (e) { console.log(e instanceof TypeError); }
console.log(counter.count);
```

```text
true
0
```

**Puzzle 6**

```js
class Claim {
  constructor(id) { this.id = id; }
  regular() { return this?.id; }
  arrow = () => this.id;
}
const c = new Claim(1007);
const { regular, arrow } = c;
console.log(regular());
console.log(arrow());
```

```text
undefined
1007
```

**Puzzle 7** (sloppy classic script in a browser, not a module)

```js
var label = 'Global';
const holder = {
  label: 'Pending',
  show() { return this.label; },
};
const f = holder.show;
console.log(f());
```

```text
Global
```

Sloppy mode default binding gives `window`, and a top-level `var label` in a classic script becomes `window.label`. In a module the call throws instead (`this` is `undefined`, and `var` does not create a global property anyway).

## 11. Coming from C#

| Topic | C# | JavaScript |
| --- | --- | --- |
| What `this` is | Always the containing instance | Decided per call (except arrows) |
| Method group as delegate | `Action a = poller.Check;` captures the instance | `const a = poller.check;` loses the instance |
| Static members | No `this` | `this` = the class (constructor) |
| Lambdas | Capture `this` of the enclosing instance | Arrows capture `this` lexically (same idea) |
| Changing `this` | Impossible | `call`, `apply`, `bind` |
| Extension methods | `this` parameter is explicit | `call` is the closest analogue: `fn.call(obj)` |

The biggest trap: in C#, `button.Click += poller.Check;` works because a delegate stores both the method **and** the target object. In JavaScript, `addEventListener('click', poller.check)` stores only the function. Use an arrow or `bind` to bring the target along.

## 12. Practice

**1. Fix the timer.** This logs `Follow up undefined` (the timer calls the callback with `this` = `window` in browsers, a `Timeout` object in Node). Fix it two ways.

```js
const reminder = {
  claimId: 1007,
  start() { setTimeout(function () { console.log(`Follow up ${this.claimId}`); }, 100); },
};
```

```js
// Fix A: arrow captures this from start()
const reminderA = {
  claimId: 1007,
  start() { setTimeout(() => console.log(`Follow up ${this.claimId}`), 100); },
};
// Fix B: bind
const reminderB = {
  claimId: 1007,
  start() { setTimeout(function () { console.log(`Follow up ${this.claimId}`); }.bind(this), 100); },
};
reminderA.start();   // → 'Follow up 1007'
```

**2. Implement `myBind`.** Write `Function.prototype.myBind` supporting partial arguments (ignore the `new` case). Do this as an exercise only; never extend built-ins in real code.

```js
Function.prototype.myBind = function (thisArg, ...preset) {
  const fn = this;                                // the function myBind was called on
  return function (...later) {
    return fn.apply(thisArg, [...preset, ...later]);
  };
};
function total(tax) { return this.amount + tax; }
total.myBind({ amount: 45000 })(500);   // → 45500
```

**3. Borrow a method.** Use `call` to run `claimSummary` against `claims[6]` without adding it to the object.

```js
function claimSummary() { return `${this.id} ${this.patient} ${this.status}`; }
claimSummary.call(claims[6]);   // → '1007 Kavya Nair Pending'
```

**4. Predict.**

```js
const app = {
  name: 'Claims',
  handlers: {
    name: 'Handlers',
    onLoad() { return this.name; },
    onSave: () => typeof this,
  },
};
console.log(app.handlers.onLoad(), app.handlers.onSave());
```

```text
Handlers undefined
```

`onLoad` is called on `app.handlers`; `onSave` is an arrow defined at module top level, so `this` is `undefined` and `typeof` returns `'undefined'`.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `this` is set at **call time** by the call form; the definition location does not matter (except for arrows).
- Four rules, from highest to lowest: `new` > explicit (`bind` > `call`/`apply`) > implicit (`obj.fn()`) > default.
- Default binding is `undefined` in strict mode (modules, classes) and `globalThis` in sloppy scripts.
- Arrow functions have no own `this`; they use the enclosing scope's `this` and ignore `call`/`apply`/`bind`.
- Passing a method as a callback drops the object; fix with an arrow wrapper, `bind`, or an arrow class field.
- `bind` returns a new function each time; keep a reference if you need to remove a listener.
- In a regular DOM listener, `this` is `event.currentTarget`; prefer the event object.
- In static methods `this` is the class, enabling `new this()` factories.
- `globalThis` is the portable global object.
- Don't use arrow functions as object-literal methods or prototype methods that need `this`.

**Cheat sheet**

```js
fn();                          // undefined (strict) / globalThis (sloppy)
obj.fn();                      // obj
fn.call(o, a, b);              // o, args listed
fn.apply(o, [a, b]);           // o, args array
const g = fn.bind(o, a);       // new function, this = o forever
new Fn();                      // fresh object
const arrow = () => this;      // outer this, cannot be changed

setTimeout(() => obj.m(), 0);  // fix lost this
setTimeout(obj.m.bind(obj), 0);
class C { m = () => this; }    // always-bound field

el.addEventListener('click', function (e) { this === e.currentTarget; });
el.addEventListener('click', e => e.currentTarget);   // prefer this
globalThis;                    // window / self / global
```

**Checklist**

- [ ] State the four binding rules and their precedence
- [ ] Explain why `const f = obj.method; f()` breaks
- [ ] Use `call`, `apply` and `bind`, and say how they differ
- [ ] Explain how arrow functions treat `this`, and when not to use them
- [ ] Fix a lost `this` in `setTimeout` three different ways
- [ ] Explain `this` in a regular vs arrow DOM event listener
- [ ] Remove an event listener that used a bound function
- [ ] Explain `this` inside a static method
- [ ] Solve the output puzzles without running them

**Interview questions (short answers)**

1. **What determines `this` in a regular function?** How it is called: `new`, `call`/`apply`/`bind`, `obj.fn()`, or a plain call.
2. **What is `this` in a plain function call?** `undefined` in strict mode, `globalThis` in sloppy mode.
3. **How do arrow functions handle `this`?** They have no own `this`; they capture it lexically from the enclosing scope, and it cannot be changed.
4. **Difference between `call`, `apply` and `bind`?** `call` and `apply` invoke immediately (args listed vs array); `bind` returns a new function with `this` (and optionally args) fixed.
5. **Can you rebind a bound function?** No. Later `bind`/`call`/`apply` cannot change its `this` (only `new` can override it).
6. **What does `new` do?** Creates an object linked to `Fn.prototype`, calls `Fn` with `this` set to it, and returns it unless an object is returned explicitly.
7. **Why does `setTimeout(obj.method, 0)` lose `this`?** Only the function is passed; it is later called without a receiver.
8. **How do you fix it?** `setTimeout(() => obj.method())`, `obj.method.bind(obj)`, or define the method as an arrow class field.
9. **What is `this` inside a DOM event handler?** The element the listener is attached to (`currentTarget`) for regular functions; the outer `this` for arrows.
10. **Why avoid arrows as object methods?** They don't get the object as `this`; they use the outer scope's `this`.
11. **What is `this` in a static method?** The class (constructor function) it was called on, including subclasses.
12. **What is `globalThis`?** A standard reference to the global object in all environments (ES2020).
13. **Why are classes and modules safer for `this`?** They run in strict mode, so lost `this` is `undefined` and fails fast instead of touching the global object.
14. **Downside of arrow class fields?** One function per instance, not on the prototype, so they can't be called with `super` and use more memory.
