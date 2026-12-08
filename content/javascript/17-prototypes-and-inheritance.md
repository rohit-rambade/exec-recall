# Prototypes & Inheritance

JavaScript objects inherit directly from other objects through a hidden `[[Prototype]]` link. This page covers the prototype chain, `Object.create`, constructor functions, `instanceof`, shadowing, how `class` desugars to prototypes, and how this differs from C# class-based inheritance.

## 1. Every Object Has a `[[Prototype]]`

Every object has an internal slot called `[[Prototype]]` that points to another object (or `null`). When you read a property that the object does not have, JavaScript looks in the prototype, then the prototype's prototype, and so on. That is **the prototype chain**.

```js
const claim = { id: 1002, status: 'Pending' };

claim.toString();                  // → '[object Object]'   (not on claim: found on Object.prototype)
claim.hasOwnProperty('id');        // → true                 (also from Object.prototype)
Object.getPrototypeOf(claim) === Object.prototype;   // → true
Object.getPrototypeOf(Object.prototype);            // → null (end of the chain)
```

Arrays, functions, dates and so on have longer chains:

```js
const ids = [1001, 1002];
Object.getPrototypeOf(ids) === Array.prototype;                     // → true
Object.getPrototypeOf(Array.prototype) === Object.prototype;        // → true

function approve() {}
Object.getPrototypeOf(approve) === Function.prototype;              // → true
```

That is why `ids.map` works (it lives on `Array.prototype`) and why `ids.hasOwnProperty` works too (it lives one level further up, on `Object.prototype`).

**Primitives** (`'abc'`, `42`, `true`) have no properties of their own. When you call `'abc'.toUpperCase()`, the engine temporarily wraps the primitive in a `String` object whose prototype is `String.prototype`.

## 2. `__proto__` vs `Object.getPrototypeOf`

| Way | Status | Use |
| --- | --- | --- |
| `Object.getPrototypeOf(obj)` | Standard | Read the prototype |
| `Object.setPrototypeOf(obj, proto)` | Standard but **slow** (deoptimises the object) | Avoid; set the prototype at creation instead |
| `Object.create(proto)` | Standard | Create an object with a chosen prototype |
| `obj.__proto__` | Legacy accessor on `Object.prototype`, kept for web compatibility | Avoid in code; fine in the console for exploring |
| `{ __proto__: proto, ... }` in a literal | Standard literal syntax | Acceptable way to set a prototype at creation |
| `Fn.prototype` | Normal property on functions | The object that becomes `[[Prototype]]` of `new Fn()` instances |

```js
const base = { kind: 'claim' };
const c = { __proto__: base, id: 1001 };   // literal syntax: sets [[Prototype]]
c.kind;                                    // → 'claim'

const bare = Object.create(null);          // no prototype at all
bare.__proto__;                            // → undefined  (the accessor lives on Object.prototype, which bare lacks)
Object.getPrototypeOf(bare);               // → null       (the standard way always works)
```

Do not confuse the two "prototype" words:

- `obj.[[Prototype]]` (read with `Object.getPrototypeOf`): the object `obj` inherits from.
- `Fn.prototype`: a plain property on a function, used only when you call `new Fn()`.

## 3. The Prototype Chain Lookup

```js
function Claim(id, amount) {
  this.id = id;
  this.amount = amount;
  this.status = 'Pending';
}
Claim.prototype.describe = function () {
  return `Claim ${this.id}: ${this.status}`;
};

const claim = new Claim(1002, 120000);
claim.describe();     // found on Claim.prototype
claim.toString();     // found on Object.prototype
claim.missing;        // → undefined (searched the whole chain, not found)
```

```mermaid
flowchart LR
  A["claim<br/>id, amount, status"] -->|"[[Prototype]]"| B["Claim.prototype<br/>describe, constructor"]
  B -->|"[[Prototype]]"| C["Object.prototype<br/>toString, hasOwnProperty, ..."]
  C -->|"[[Prototype]]"| D["null"]
```

**Lookup rules**

1. **Reading** `obj.x`: check own properties; if missing, walk up the chain; return the first match or `undefined`.
2. **Writing** `obj.x = v`: always creates or updates an **own** property on `obj` (unless the chain has a setter for `x`, or a read-only `x`). Writes never modify the prototype.
3. **Deleting** `delete obj.x`: only removes an own property.
4. `in` checks the whole chain; `Object.hasOwn(obj, 'x')` (ES2022) checks only own properties.

```js
'describe' in claim;              // → true  (inherited)
Object.hasOwn(claim, 'describe'); // → false
Object.hasOwn(claim, 'id');       // → true
Object.keys(claim);               // → ['id', 'amount', 'status']  (own enumerable only)

for (const k in claim) console.log(k);
// → id, amount, status, describe   (for...in includes inherited enumerable properties!)
```

`describe` shows in `for...in` because a method added by assignment to `Claim.prototype` is **enumerable**. Class methods are non-enumerable, which is one reason classes are tidier. Prefer `Object.keys`/`Object.entries` over `for...in`.

**Performance note**: long chains make missing-property lookups slower, but engines cache lookups (inline caches), so normal chains of 2–4 levels are fast. Do not change an object's prototype after creation.

## 4. `Object.create`

`Object.create(proto, descriptors?)` makes a new object whose `[[Prototype]]` is `proto`. It is the purest form of prototypal inheritance: objects inheriting from objects, no constructors.

```js
const claimMethods = {
  describe() { return `Claim ${this.id}: ${this.status}`; },
  isPending() { return this.status === 'Pending'; },
};

const c1007 = Object.create(claimMethods);
c1007.id = 1007;
c1007.status = 'Pending';
c1007.describe();    // → 'Claim 1007: Pending'
c1007.isPending();   // → true

// Factory using Object.create: shared methods, per-object data
function createClaim(id, amount) {
  const c = Object.create(claimMethods);
  c.id = id;
  c.amount = amount;
  c.status = 'Pending';
  return c;
}
```

**`Object.create(null)`** makes a "dictionary" object with no inherited keys (no `toString`, no `constructor`, no `__proto__` accessor). Useful for lookup tables keyed by user input; today a `Map` is usually better.

```js
const counts = Object.create(null);
counts['constructor'] = 1;     // safe: no clash with an inherited property
'toString' in counts;          // → false
```

**Inheritance between plain objects**:

```js
const settledMethods = Object.create(claimMethods);    // chain: settledMethods → claimMethods
settledMethods.settle = function (amount) { this.approved = amount; this.status = 'Settled'; };

const s = Object.create(settledMethods);
s.id = 1001;
s.settle(40000);
s.describe();   // → 'Claim 1001: Settled'   (found two levels up)
```

## 5. Constructor Functions and `.prototype`

Before ES2015 classes, "classes" were functions called with `new`. Every normal function gets a `.prototype` object with a `constructor` property pointing back to the function.

```js
function Claim(id, patient, amount) {
  if (!new.target) throw new TypeError('Use new Claim(...)');   // guard against forgetting new
  this.id = id;
  this.patient = patient;
  this.amount = amount;
  this.status = 'Pending';
  this.approved = null;
}

Claim.prototype.approve = function (amount) {
  if (this.status !== 'Pending') throw new Error(`Claim ${this.id} is ${this.status}`);
  if (amount > this.amount) throw new RangeError('Approved amount exceeds claimed amount');
  this.approved = amount;
  this.status = 'Approved';
  return this;
};

const c = new Claim(1002, 'Ravi Kumar', 120000);
c.approve(100000).status;                 // → 'Approved'
c.constructor === Claim;                  // → true (inherited from Claim.prototype)
Claim.prototype.constructor === Claim;    // → true
```

**Why methods go on the prototype, not in the constructor**

```js
function BadClaim(id) {
  this.id = id;
  this.describe = function () { return `Claim ${this.id}`; };   // a NEW function per instance
}
new BadClaim(1).describe === new BadClaim(2).describe;   // → false (duplicated in memory)
new Claim(1).approve === new Claim(2).approve;           // → true  (shared via prototype)
```

**Inheritance with constructor functions (the old way)**

```js
function UrgentClaim(id, patient, amount, reason) {
  Claim.call(this, id, patient, amount);    // "super" call: run parent constructor on this
  this.reason = reason;
}
UrgentClaim.prototype = Object.create(Claim.prototype);   // link the prototypes
UrgentClaim.prototype.constructor = UrgentClaim;          // repair constructor

UrgentClaim.prototype.describe = function () {
  return `URGENT ${this.id}: ${this.reason}`;
};

const u = new UrgentClaim(1007, 'Kavya Nair', 15000, 'ICU admission');
u.approve(15000);           // inherited from Claim.prototype
u.describe();               // → 'URGENT 1007: ICU admission'
```

Chain: `u → UrgentClaim.prototype → Claim.prototype → Object.prototype → null`. Classes do all of this wiring for you (section 9).

## 6. How `instanceof` Works

`obj instanceof Fn` walks `obj`'s prototype chain and returns `true` if it finds `Fn.prototype` anywhere on it. It does **not** check which constructor created the object.

```js
u instanceof UrgentClaim;   // → true
u instanceof Claim;         // → true   (Claim.prototype is on the chain)
u instanceof Object;        // → true

// Roughly how it works:
function isInstance(obj, Fn) {
  let p = Object.getPrototypeOf(obj);
  while (p !== null) {
    if (p === Fn.prototype) return true;
    p = Object.getPrototypeOf(p);
  }
  return false;
}
```

**Consequences**

```js
const fake = Object.create(Claim.prototype);   // constructor never ran
fake instanceof Claim;                         // → true  (only the chain matters)
fake.id;                                       // → undefined

Object.create(null) instanceof Object;         // → false (no Object.prototype on chain)
```

- `instanceof` fails across realms (iframes, Node `vm` contexts): an array from another frame is not `instanceof Array` in this frame. Use `Array.isArray`.
- `Fn.prototype.isPrototypeOf(obj)` is the same test written the other way round.
- Classes can customise `instanceof` with `static [Symbol.hasInstance](obj)`, which enables duck-typed checks (rarely needed).
- For primitives, `instanceof` is always `false`: `'abc' instanceof String` is `false`. Use `typeof`.

## 7. Adding Methods to Prototypes and Shadowing

Changes to a prototype are **live**: every object linked to it sees them immediately, even objects created earlier.

```js
const c1 = new Claim(1003, 'Sunita Shah', 30000);
Claim.prototype.isLarge = function () { return this.amount > 100000; };
c1.isLarge();   // → false (method added after c1 was created, still visible)
```

**Shadowing**: an own property with the same name hides the inherited one.

```js
const c2 = new Claim(1005, 'Arjun Mehta', 250000);
c2.isLarge();                                // → true  (from prototype)

c2.isLarge = () => 'own version';            // own property shadows prototype method
c2.isLarge();                                // → 'own version'
delete c2.isLarge;                           // remove the own property
c2.isLarge();                                // → true   (prototype visible again)

// Calling the shadowed version explicitly
Claim.prototype.isLarge.call(c2);            // → true
```

**Shared mutable state on the prototype is a classic bug**

```js
function Batch() {}
Batch.prototype.items = [];                  // ONE array shared by every Batch

const b1 = new Batch();
const b2 = new Batch();
b1.items.push(1002);                         // mutates the shared array (reads items, then pushes)
console.log(b2.items);                       // → [1002]   bug!

// Fix: per-instance data belongs in the constructor
function GoodBatch() { this.items = []; }
```

Note that `b1.items.push(...)` **reads** `items` (found on the prototype) and mutates it. Only an **assignment** like `b1.items = []` would create an own property.

**Rule**: methods and constants on the prototype; per-instance data on the instance.

## 8. Why You Shouldn't Extend Built-ins

Adding methods to `Array.prototype`, `Object.prototype`, `String.prototype` and friends ("monkey patching") is a bad idea in application code:

```js
// DON'T
Array.prototype.sum = function () { return this.reduce((a, b) => a + b, 0); };
[45000, 120000].sum();   // works... until it doesn't
```

| Problem | Example |
| --- | --- |
| Name clashes with future standards | `Array.prototype.flatten` from MooTools blocked the standard name, so ES2019 shipped `flat` instead ("SmooshGate"); `contains` became `includes` for similar reasons |
| Clashes between libraries | Two libraries define `String.prototype.format` differently; the last one loaded wins |
| Enumerable pollution | Assigned methods are enumerable and appear in every `for...in` loop |
| Global side effects | Every module, library and test in the process is affected |
| `Object.prototype` changes | Affect nearly every object; a security risk ("prototype pollution") |

**Do instead**: write a utility function (`sum(arr)`), a subclass (`class ClaimList extends Array`), or use a module. The one legitimate case is a **polyfill**: adding a standard method exactly as specified, only if missing, usually through a well-tested library (core-js).

```js
// Acceptable polyfill pattern (spec-matching, guarded, non-enumerable)
if (!Array.prototype.at) {
  Object.defineProperty(Array.prototype, 'at', {
    value: function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; },
    writable: true, configurable: true, enumerable: false,
  });
}
```

**Prototype pollution** (see Security in JavaScript): merging untrusted JSON like `{"__proto__": {"isAdmin": true}}` with a naive recursive merge can write onto `Object.prototype`, making `({}).isAdmin` true everywhere. Defences: `Object.create(null)` maps, `Map`, skipping `__proto__`/`constructor`/`prototype` keys, `Object.freeze(Object.prototype)` in hardened apps.

## 9. How `class` Desugars to Prototypes

`class` is mostly **syntax over the same prototype machinery**, with some extra safety. Side by side:

```js
// ES2015+ class
class Claim {
  constructor(id, amount) {
    this.id = id;
    this.amount = amount;
    this.status = 'Pending';
  }
  approve(amount) {
    this.approved = amount;
    this.status = 'Approved';
  }
  static fromJson(json) {
    const d = JSON.parse(json);
    return new Claim(d.id, d.amount);
  }
}

class UrgentClaim extends Claim {
  constructor(id, amount, reason) {
    super(id, amount);
    this.reason = reason;
  }
  approve(amount) {
    super.approve(amount);
    this.fastTracked = true;
  }
}
```

```js
// Roughly equivalent ES5
function Claim(id, amount) {
  this.id = id;
  this.amount = amount;
  this.status = 'Pending';
}
Claim.prototype.approve = function (amount) {
  this.approved = amount;
  this.status = 'Approved';
};
Claim.fromJson = function (json) {
  var d = JSON.parse(json);
  return new Claim(d.id, d.amount);
};

function UrgentClaim(id, amount, reason) {
  Claim.call(this, id, amount);
  this.reason = reason;
}
UrgentClaim.prototype = Object.create(Claim.prototype);
UrgentClaim.prototype.constructor = UrgentClaim;
Object.setPrototypeOf(UrgentClaim, Claim);           // static inheritance: UrgentClaim.fromJson works
UrgentClaim.prototype.approve = function (amount) {
  Claim.prototype.approve.call(this, amount);        // super.approve(amount)
  this.fastTracked = true;
};
```

```js
typeof Claim;                                            // → 'function'
Object.getPrototypeOf(UrgentClaim.prototype) === Claim.prototype;   // → true
Object.getPrototypeOf(UrgentClaim) === Claim;            // → true (static inheritance)
```

**What `class` adds beyond sugar**

| Difference | `class` | Constructor function |
| --- | --- | --- |
| Call without `new` | `TypeError` | Runs with wrong `this` (unless guarded) |
| Strict mode | Always | Only if opted in |
| Methods enumerable | No | Yes, when assigned |
| Hoisting | TDZ: not usable before the declaration | Function declarations are hoisted |
| `super` | Built in, works with `[[HomeObject]]` | Manual `Parent.prototype.m.call(this)` |
| Private `#fields` | Yes (ES2022) | No (closures or `WeakMap` instead) |
| Extending built-ins (`Array`, `Error`, `Map`) | Works correctly | Broken or awkward in ES5 |
| Static inheritance | Automatic | Manual `setPrototypeOf` |

## 10. Prototypal vs Classical Inheritance

| | Prototypal (JavaScript) | Classical (C#, Java) |
| --- | --- | --- |
| Inherit from | Objects (live links) | Classes (blueprints) |
| Created at | Run time; links can be built dynamically | Compile time; hierarchy fixed |
| Changing behaviour later | Modify the prototype: all linked objects change instantly | Not possible without recompiling |
| Method lookup | Walk the chain at run time (cached by engines) | Vtable fixed at compile time |
| Multiple inheritance | No, but mixins (`Object.assign` onto prototypes) are easy | Single class + interfaces |
| Type checks | `instanceof` checks the chain; duck typing common | Nominal types checked by the compiler |
| Interfaces | None at run time (TypeScript adds them at compile time) | First-class |
| Private state | `#fields`, closures | `private` keyword |

**Composition over inheritance** applies even more in JavaScript: deep hierarchies are rare. Prefer small objects, functions, and mixing in behaviour:

```js
const Approvable = {
  approve(amount) { this.approved = amount; this.status = 'Approved'; },
};
const Auditable = {
  audit(msg) { (this.log ??= []).push(`${new Date().toISOString()} ${msg}`); },
};
Object.assign(Claim.prototype, Approvable, Auditable);   // mixins: copy methods onto prototype
```

## 11. Coming from C#

| C# | JavaScript |
| --- | --- |
| `class Claim { }` | `class Claim { }` (function + prototype object underneath) |
| `: BaseClaim` | `extends BaseClaim` (links prototypes) |
| `base.Approve()` | `super.approve()` |
| `virtual` / `override` | Every method is effectively virtual; overriding = shadowing on a lower prototype |
| `sealed` | No keyword; `Object.freeze(Claim.prototype)` blocks changes but not subclassing |
| `object` base class | `Object.prototype` at the end of most chains |
| `is` / `GetType()` | `instanceof` / `obj.constructor.name` (unreliable) |
| Extension methods | Adding to a prototype (avoid for built-ins); prefer plain functions |
| Reflection `GetMethods()` | `Object.getOwnPropertyNames(Claim.prototype)` |
| Types fixed at compile time | Objects and prototypes can change at run time |

Biggest mindset shift: in C# an object's type never changes and its methods are fixed. In JavaScript an object only has a **link** to another object, and both ends can be changed while the program runs.

## 12. Practice

**1. Walk the chain.** Write `chainOf(obj)` returning the constructor names along the prototype chain.

```js
function chainOf(obj) {
  const names = [];
  for (let p = Object.getPrototypeOf(obj); p !== null; p = Object.getPrototypeOf(p)) {
    names.push(p.constructor?.name ?? '(no constructor)');
  }
  return names;
}
chainOf(new UrgentClaim(1007, 15000, 'ICU'));   // → ['UrgentClaim', 'Claim', 'Object']
chainOf([]);                                    // → ['Array', 'Object']
```

**2. Implement `myInstanceOf`** without using `instanceof`.

```js
function myInstanceOf(obj, Fn) {
  if (obj === null || (typeof obj !== 'object' && typeof obj !== 'function')) return false;
  return Fn.prototype.isPrototypeOf(obj);
}
myInstanceOf(new UrgentClaim(1, 1, 'x'), Claim);   // → true
myInstanceOf(42, Number);                           // → false
```

**3. Predict the output.**

```js
const proto = { status: 'Pending', tags: [] };
const a = Object.create(proto);
const b = Object.create(proto);
a.status = 'Approved';
a.tags.push('urgent');
console.log(b.status, b.tags, Object.hasOwn(a, 'tags'));
```

```text
Pending [ 'urgent' ] false
```

Assigning `a.status` creates an own property on `a`; `push` mutates the shared array on `proto`.

**4. Object.create inheritance.** Build `baseClaim` with `describe()`, then `settledClaim` inheriting from it with `settle(amount)`, and create claim 1006.

```js
const baseClaim = { describe() { return `${this.id} ${this.status}`; } };
const settledClaim = Object.create(baseClaim, {
  settle: { value(amount) { this.approved = amount; this.status = 'Settled'; return this; } },
});
const c1006 = Object.assign(Object.create(settledClaim), { id: 1006, amount: 60000, status: 'Approved' });
c1006.settle(60000).describe();   // → '1006 Settled'
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Every object has a `[[Prototype]]` link; property reads walk the chain until found or `null`.
- Writes and deletes affect only the object's own properties (setters on the chain are the exception).
- `Object.getPrototypeOf` / `Object.create` are the standard APIs; `__proto__` is legacy; `setPrototypeOf` is slow.
- `Fn.prototype` is the object that `new Fn()` instances link to; it is not the function's own prototype.
- Put methods on the prototype (shared) and data on instances; never put mutable arrays/objects on a prototype.
- `instanceof` checks whether `Fn.prototype` is on the chain, not who constructed the object.
- `class` uses the same prototype machinery, plus strict mode, non-enumerable methods, TDZ, `super`, private fields and safe built-in subclassing.
- Don't modify built-in prototypes except for spec-compliant polyfills.
- `for...in` includes inherited enumerable keys; prefer `Object.keys`/`Object.hasOwn`.
- Prototype changes are live and affect all linked objects.

**Cheat sheet**

```js
Object.getPrototypeOf(obj);                // read [[Prototype]]
Object.create(proto);                      // new object inheriting from proto
Object.create(null);                       // no prototype at all
const o = { __proto__: proto, x: 1 };      // literal with prototype
Object.hasOwn(obj, 'k');                   // own property? (ES2022)
'k' in obj;                                // anywhere on chain?
obj instanceof Fn;                         // Fn.prototype on chain?
Fn.prototype.isPrototypeOf(obj);           // same check

function Fn(x) { this.x = x; }             // constructor function
Fn.prototype.m = function () {};           // shared method
function Sub(x) { Fn.call(this, x); }      // ES5 inheritance
Sub.prototype = Object.create(Fn.prototype);
Sub.prototype.constructor = Sub;

class Sub2 extends Fn { m() { super.m(); } }   // modern equivalent
```

**Checklist**

- [ ] Draw the prototype chain for an instance of a subclass down to `null`
- [ ] Explain the difference between `[[Prototype]]` and `Fn.prototype`
- [ ] Create objects with `Object.create` and `Object.create(null)`
- [ ] Write ES5-style inheritance with a constructor function
- [ ] Implement `instanceof` by hand
- [ ] Demonstrate shadowing and the shared-mutable-prototype bug
- [ ] Explain why extending built-ins is discouraged and what prototype pollution is
- [ ] Translate a `class` with `extends` and `super` into prototype code

**Interview questions (short answers)**

1. **What is the prototype chain?** The series of `[[Prototype]]` links JavaScript follows to find a property that an object doesn't own, ending at `null`.
2. **`__proto__` vs `prototype`?** `__proto__` (legacy accessor) exposes an object's `[[Prototype]]`; `prototype` is a property of functions used as the `[[Prototype]]` of objects created with `new`.
3. **What does `Object.create(proto)` do?** Creates a new empty object whose `[[Prototype]]` is `proto`.
4. **What is `Object.create(null)` used for?** A pure dictionary with no inherited properties.
5. **How does `instanceof` work?** It checks whether `Fn.prototype` appears anywhere in the object's prototype chain.
6. **Why put methods on the prototype?** One shared copy for all instances instead of one per instance.
7. **What is shadowing?** An own property hiding a property of the same name further up the chain.
8. **Are JavaScript classes "real" classes?** They are special functions using prototype-based inheritance, with extra rules (strict mode, `new` required, TDZ, private fields).
9. **What does `new` do?** Creates an object linked to `Fn.prototype`, runs `Fn` with `this` bound to it, returns it.
10. **Why not extend built-in prototypes?** Name clashes with future standards and other libraries, global side effects, enumerable pollution.
11. **What is prototype pollution?** An attack where untrusted input writes to `Object.prototype` (via `__proto__` keys), affecting every object.
12. **Does assigning a property ever change the prototype?** No; it creates an own property (unless an inherited setter handles it).
13. **Prototypal vs classical inheritance?** Prototypal: objects link to objects at run time; classical: classes inherit from classes at compile time.
14. **Why is `Object.setPrototypeOf` discouraged?** It deoptimises the object in engines; set the prototype at creation with `Object.create` or `class`.
