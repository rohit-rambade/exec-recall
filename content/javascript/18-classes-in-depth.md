# Classes in Depth

Modern JavaScript classes give you constructors, fields, true private members, statics, accessors and inheritance on top of prototypes. This page covers the full syntax up to ES2022+, builds a `Claim` class and a `ClaimRepository`, and compares everything with C# classes.

## 1. Class Syntax Basics

```js
class Claim {
  constructor(id, patient, amount) {   // runs on `new Claim(...)`
    this.id = id;
    this.patient = patient;
    this.amount = amount;
    this.status = 'Pending';
  }

  describe() {                          // instance method (on Claim.prototype)
    return `Claim ${this.id} for ${this.patient}: ${this.status}`;
  }
}

const c = new Claim(1002, 'Ravi Kumar', 120000);
c.describe();          // → 'Claim 1002 for Ravi Kumar: Pending'
typeof Claim;          // → 'function'   (a class is a special function)
```

**Rules that differ from functions**

- Must be called with `new`: `Claim(1)` throws `TypeError: Class constructor Claim cannot be invoked without 'new'`.
- The whole body is **strict mode**.
- Methods are **non-enumerable** and live on `Claim.prototype` (see Prototypes & Inheritance).
- Methods are not separated by commas (unlike object literals).
- Only one `constructor`; there is no overloading. Use default parameters or static factories instead.
- If you omit `constructor`, an empty one is generated (`constructor(...args) { super(...args); }` for subclasses).

**Class expressions** also exist, like function expressions:

```js
const Entity = class { constructor(id) { this.id = id; } };
const make = Base => class extends Base {};   // classes are values: used for mixins (section 10)
```

## 2. Fields: Public and Private

**Public instance fields** (ES2022) declare properties at the top of the class. They are created on each instance before the constructor body runs (or right after `super()` in subclasses).

```js
class Claim {
  status = 'Pending';             // field with initializer
  approved = null;
  documents = [];                 // a NEW array per instance (safe, unlike prototype properties)
  createdAt = new Date();         // initializers can be any expression, evaluated per instance

  constructor(id, amount) {
    this.id = id;
    this.amount = amount;
  }
}
const c = new Claim(1007, 15000);
Object.keys(c);   // → ['status', 'approved', 'documents', 'createdAt', 'id', 'amount']
```

**Private fields and methods** (ES2022) start with `#`. They are truly private: not accessible outside the class body, not visible to `Object.keys`, `JSON.stringify`, `for...in`, `Proxy` or reflection. Accessing them outside the class is a **syntax error**, not just `undefined`.

```js
class BankAccount {
  #balance = 0;                         // private field
  static #instances = 0;                // private static field

  constructor(opening) {
    this.#deposit(opening);
    BankAccount.#instances++;
  }

  #deposit(amount) {                    // private method
    if (amount <= 0) throw new RangeError('Amount must be positive');
    this.#balance += amount;
  }

  get balance() { return this.#balance; }
  static get count() { return BankAccount.#instances; }
}

const acc = new BankAccount(5000);
acc.balance;                 // → 5000
// acc.#balance;             // SyntaxError: Private field '#balance' must be declared in an enclosing class
acc['#balance'];             // → undefined   ('#balance' as a string is just a normal, missing key)
JSON.stringify(acc);         // → '{}'
```

**Brand checks with `#x in obj`** (ES2022) safely test whether an object was constructed by this class (has the private field), without throwing:

```js
class Claim {
  #id;
  constructor(id) { this.#id = id; }
  static isClaim(obj) { return #id in obj; }    // true only for real Claim instances
  equals(other) { return Claim.isClaim(other) && this.#id === other.#id; }
}
Claim.isClaim(new Claim(1));          // → true
Claim.isClaim({ id: 1 });             // → false (duck-typed lookalike rejected)
```

Accessing `other.#id` on an object without that field throws `TypeError`, which is why the brand check comes first.

| Privacy option | Truly private? | Notes |
| --- | --- | --- |
| `#field` | Yes (language-enforced) | ES2022; the modern choice |
| `_field` naming convention | No | Just a hint; still enumerable and writable |
| Closure variables in constructor | Yes | Methods must be created per instance |
| `WeakMap` keyed by instance | Yes | Pre-2022 pattern, used by transpilers |
| TypeScript `private` | Compile time only | Plain property at run time |

Private fields are **not inherited in an accessible way**: a subclass cannot read the parent's `#balance`. There is no `protected`; use a `_` convention or a getter.

## 3. Static Members and Static Initialisation Blocks

`static` members belong to the class (constructor function), not to instances. In a static method `this` is the class.

```js
class Claim {
  static STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);
  static #nextId = 1001;

  static create(patient, amount) {            // factory method
    return new this(this.#nextId++, patient, amount);   // `this` = Claim (or a subclass)
  }

  static compareByAmount(a, b) { return a.amount - b.amount; }

  constructor(id, patient, amount) {
    Object.assign(this, { id, patient, amount, status: 'Pending' });
  }
}

Claim.create('Ravi Kumar', 45000).id;       // → 1001
Claim.create('Ravi Kumar', 120000).id;      // → 1002
Claim.STATUSES.includes('Settled');         // → true
// new Claim(1, 'x', 1).create             // → undefined (statics are not on instances)
```

Static private `#nextId` accessed through `this.#nextId` works when called as `Claim.create`, but throws if a **subclass** calls it (`UrgentClaim.create`) because the subclass constructor does not have the private static field. Use `Claim.#nextId` explicitly when subclasses may call the method.

**Static initialisation blocks** (ES2022) run once when the class is evaluated. Use them for multi-statement static setup or to share private access with outside code:

```js
class StatusCodes {
  static byName = new Map();
  static {
    for (const [i, name] of ['Pending', 'Approved', 'Rejected', 'Settled'].entries()) {
      this.byName.set(name, i);
    }
  }
}
StatusCodes.byName.get('Rejected');   // → 2
```

## 4. Getters and Setters

Accessors look like properties to callers but run code. They are defined on the prototype.

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

class Claim {
  #amount = 0;

  constructor(id, amount) {
    this.id = id;
    this.amount = amount;          // goes through the setter: validated
  }

  get amount() { return this.#amount; }
  set amount(value) {
    if (!Number.isFinite(value) || value <= 0) throw new RangeError(`Invalid amount: ${value}`);
    this.#amount = value;
  }

  get formattedAmount() { return inr.format(this.#amount); }   // computed, read-only
}

const c = new Claim(1003, 30000);
c.formattedAmount;         // → '₹30,000.00'
c.amount = 32000;          // setter runs
// c.amount = -5;          // RangeError: Invalid amount: -5
c.formattedAmount = 'x';   // getter without setter: TypeError in strict code (silently ignored in sloppy code)
```

Keep accessors cheap and side-effect free (callers assume property access is fast). Heavy work belongs in a method.

## 5. Inheritance with `extends` and `super`

```js
class Claim {
  constructor(id, patient, amount) {
    this.id = id;
    this.patient = patient;
    this.amount = amount;
    this.status = 'Pending';
  }
  describe() { return `${this.id} ${this.patient} (${this.status})`; }
  static kind() { return 'claim'; }
}

class CashlessClaim extends Claim {
  hospitalApproved = false;                      // subclass field: created right after super() returns

  constructor(id, patient, amount, hospital) {
    super(id, patient, amount);                  // MUST call super before using this
    this.hospital = hospital;
  }

  describe() {                                   // override
    return `${super.describe()} at ${this.hospital}`;   // call parent version
  }

  static kind() { return `cashless ${super.kind()}`; }   // super works in statics too
}

const cc = new CashlessClaim(1005, 'Arjun Mehta', 250000, 'Apollo Plus');
cc.describe();            // → '1005 Arjun Mehta (Pending) at Apollo Plus'
CashlessClaim.kind();     // → 'cashless claim'
cc instanceof Claim;      // → true
```

**`super` rules**

- In a subclass constructor, `this` is uninitialised until `super(...)` returns. Touching `this` before it throws `ReferenceError: Must call super constructor in derived class before accessing 'this'`.
- A derived constructor must call `super()` or return an object.
- `super.method()` calls the parent prototype's method with the current `this`.
- Arrow functions inside methods can use `super` (it is lexical, like `this`).

**Field initialisation order gotcha**: parent constructors run before subclass fields are set.

```js
class Base {
  constructor() { this.init(); }
  init() {}
}
class Child extends Base {
  items = [];
  init() { this.items.push('x'); }   // called from Base's constructor, BEFORE items = [] runs
}
// new Child();   // TypeError: Cannot read properties of undefined (reading 'push')
```

Avoid calling overridable methods from constructors (same advice as C#, where virtual calls in constructors are also risky).

**Extending built-ins** works properly with classes:

```js
class ClaimError extends Error {
  constructor(message, claimId, options) {
    super(message, options);                    // options.cause (ES2022)
    this.name = 'ClaimError';
    this.claimId = claimId;
  }
}
class ClaimList extends Array {
  get total() { return this.reduce((s, c) => s + c.amount, 0); }
}
const list = ClaimList.from([{ amount: 45000 }, { amount: 120000 }]);
list.total;                              // → 165000
list.filter(c => c.amount > 50000) instanceof ClaimList;   // → true (array methods use the subclass)
```

## 6. Overriding and Abstract-like Patterns

JavaScript has no `abstract`, `virtual`, `override`, `sealed` or interfaces. Every method can be overridden. To simulate an abstract base:

```js
class Notifier {
  constructor() {
    if (new.target === Notifier) {                     // new.target = the class actually called with new
      throw new TypeError('Notifier is abstract; extend it');
    }
  }
  send(claim) { throw new Error(`${this.constructor.name} must implement send()`); }   // "abstract method"
  notifyApproved(claim) {                              // template method using the "abstract" one
    return this.send({ ...claim, message: `Claim ${claim.id} approved` });
  }
}

class EmailNotifier extends Notifier {
  send(payload) { return `email: ${payload.message}`; }
}
class SmsNotifier extends Notifier {}                    // forgot send()

new EmailNotifier().notifyApproved({ id: 1003 });       // → 'email: Claim 1003 approved'
// new Notifier();                                       // TypeError: Notifier is abstract; extend it
// new SmsNotifier().notifyApproved({ id: 1003 });       // Error: SmsNotifier must implement send()
```

The error appears only at run time, when the method is called. TypeScript's `abstract class` and `abstract` methods move this check to compile time.

## 7. `instanceof` and Type Checks

```js
cc instanceof CashlessClaim;   // → true
cc instanceof Claim;           // → true
cc.constructor === CashlessClaim;   // → true
cc.constructor.name;           // → 'CashlessClaim' (beware: minifiers can rename classes)
```

- `instanceof` checks the prototype chain (see Prototypes & Inheritance), so it fails for objects from another realm (iframe) or after `JSON.parse` (plain objects have no class).
- For data from APIs, validate shape (duck typing or a schema library such as Zod) rather than relying on `instanceof`.
- Inside the class, `#field in obj` (section 2) is the most reliable "is this really mine" check.

## 8. Classes Are Not Hoisted (TDZ)

Class declarations are hoisted like `let`: the name exists but is in the **temporal dead zone** until the declaration runs (see Scope, Hoisting & the Temporal Dead Zone).

```js
// const c = new Claim(1);   // ReferenceError: Cannot access 'Claim' before initialization
class Claim { constructor(id) { this.id = id; } }
const ok = new Claim(1);     // fine

// Function declarations, by contrast, are fully hoisted:
make();                      // works
function make() {}
```

`extends` expressions and static fields are also evaluated at class definition time, in order, so a class cannot extend another that is declared further down the file.

## 9. Worked Example: `Claim` and `ClaimRepository`

**The `Claim` class** with approval rules: only `Pending` claims can be approved, and the approved amount must be positive and not exceed the claimed amount.

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

class ClaimError extends Error {
  constructor(message, claimId) {
    super(message);
    this.name = 'ClaimError';
    this.claimId = claimId;
  }
}

class Claim {
  static STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);

  #status;
  #approved;

  constructor({ id, patient, hospital, amount, approved = null, status = 'Pending' }) {
    if (!Claim.STATUSES.includes(status)) throw new ClaimError(`Unknown status ${status}`, id);
    this.id = id;
    this.patient = patient;
    this.hospital = hospital;
    this.amount = amount;
    this.#status = status;
    this.#approved = approved;
  }

  get status() { return this.#status; }        // read-only from outside
  get approved() { return this.#approved; }
  get isPending() { return this.#status === 'Pending'; }

  approve(amount) {
    if (this.#status !== 'Pending') {
      throw new ClaimError(`Claim ${this.id} is ${this.#status}; only Pending claims can be approved`, this.id);
    }
    if (!(amount > 0)) throw new ClaimError(`Approved amount must be positive`, this.id);
    if (amount > this.amount) {
      throw new ClaimError(
        `Approved ${inr.format(amount)} exceeds claimed ${inr.format(this.amount)}`, this.id);
    }
    this.#approved = amount;
    this.#status = 'Approved';
    return this;
  }

  reject() {
    if (this.#status !== 'Pending') throw new ClaimError(`Claim ${this.id} is ${this.#status}`, this.id);
    this.#approved = 0;
    this.#status = 'Rejected';
    return this;
  }

  toJSON() {                                    // used by JSON.stringify (private fields are otherwise invisible)
    return { id: this.id, patient: this.patient, hospital: this.hospital,
             amount: this.amount, approved: this.#approved, status: this.#status };
  }

  toString() { return `Claim ${this.id} ${this.patient} ${inr.format(this.amount)} [${this.#status}]`; }
}
```

**The `ClaimRepository`** (in-memory, the same API shape as a C# repository; swap the internals for `fetch` later, see Fetch API & Working with REST APIs):

```js
class ClaimRepository {
  #claims = new Map();          // id → Claim

  constructor(seed = []) {
    for (const data of seed) this.add(new Claim(data));
  }

  add(claim) {
    if (!(claim instanceof Claim)) throw new TypeError('Expected a Claim');
    if (this.#claims.has(claim.id)) throw new ClaimError(`Duplicate id ${claim.id}`, claim.id);
    this.#claims.set(claim.id, claim);
    return claim;
  }

  getById(id) {
    const claim = this.#claims.get(id);
    if (!claim) throw new ClaimError(`Claim ${id} not found`, id);
    return claim;
  }

  getAll() { return [...this.#claims.values()]; }
  getByStatus(status) { return this.getAll().filter(c => c.status === status); }
  totalAmount(status) {
    return (status ? this.getByStatus(status) : this.getAll()).reduce((s, c) => s + c.amount, 0);
  }

  approve(id, amount) { return this.getById(id).approve(amount); }

  get size() { return this.#claims.size; }

  *[Symbol.iterator]() { yield* this.#claims.values(); }   // makes the repo iterable (see Iterators & Generators)
}
```

**Using it**

```js
const repo = new ClaimRepository([
  { id: 1001, patient: 'Ravi Kumar',  hospital: 'City Care',   amount: 45000,  approved: 40000,  status: 'Settled' },
  { id: 1002, patient: 'Ravi Kumar',  hospital: 'Lifeline',    amount: 120000, approved: null,   status: 'Pending' },
  { id: 1003, patient: 'Sunita Shah', hospital: 'Lifeline',    amount: 30000,  approved: 30000,  status: 'Approved' },
  { id: 1004, patient: 'Sunita Shah', hospital: 'City Care',   amount: 85000,  approved: 0,      status: 'Rejected' },
  { id: 1005, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 250000, approved: 230000, status: 'Settled' },
  { id: 1006, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 60000,  approved: 60000,  status: 'Settled' },
  { id: 1007, patient: 'Kavya Nair',  hospital: 'City Care',   amount: 15000,  approved: null,   status: 'Pending' },
]);

console.log(repo.size, repo.totalAmount(), repo.totalAmount('Pending'));   // → 7 605000 135000

repo.approve(1002, 100000);
console.log(String(repo.getById(1002)));   // → 'Claim 1002 Ravi Kumar ₹1,20,000.00 [Approved]'

const attempts = [[1002, 50000], [1007, 20000], [1007, 15000], [9999, 1]];
for (const [id, amount] of attempts) {
  try {
    repo.approve(id, amount);
    console.log(`${id}: approved ${amount}`);
  } catch (e) {
    if (e instanceof ClaimError) console.log(`${id}: ${e.message}`);
    else throw e;
  }
}
console.log(JSON.stringify(repo.getById(1007)));
```

```text
1002: Claim 1002 is Approved; only Pending claims can be approved
1007: Approved ₹20,000.00 exceeds claimed ₹15,000.00
1007: approved 15000
9999: Claim 9999 not found
{"id":1007,"patient":"Kavya Nair","hospital":"City Care","amount":15000,"approved":15000,"status":"Approved"}
```

```js
for (const claim of repo) if (claim.status === 'Settled') console.log(claim.id);
// → 1001, 1005, 1006
// claim.status = 'Settled';   // TypeError: Cannot set property status of #<Claim> which has only a getter
```

## 10. Mixins

A class can extend only one class. To share behaviour across unrelated classes, use **mixins**: functions that take a base class and return a subclass.

```js
const Timestamped = Base => class extends Base {
  createdAt = new Date();
  touch() { this.updatedAt = new Date(); return this; }
};

const Auditable = Base => class extends Base {
  #log = [];
  audit(message) { this.#log.push(message); return this; }
  get history() { return [...this.#log]; }
};

class AuditedClaim extends Auditable(Timestamped(Claim)) {
  approve(amount) {
    super.approve(amount);
    return this.audit(`approved ${amount}`).touch();
  }
}

const ac = new AuditedClaim({ id: 1008, patient: 'Neha Rao', hospital: 'Lifeline', amount: 22000 });
ac.approve(20000).history;           // → ['approved 20000']
ac instanceof Claim;                 // → true
```

Simpler alternative: copy methods onto the prototype with `Object.assign(Claim.prototype, mixinObject)` (see Prototypes & Inheritance). Keep mixins small; prefer composition (an object **has** a notifier) when behaviour needs its own state.

## 11. Decorators (Stage 3, Hedged)

Decorators are functions applied with `@` to classes and class members to wrap or annotate them. The TC39 proposal is at **stage 3**; as of late 2026 native support is still arriving in engines, so check browser support (caniuse / MDN) before using them without a build step. TypeScript 5.0+ implements the standard (stage 3) decorators, and Babel has a plugin.

```js
// Standard (stage 3) decorator: wraps a method to log calls
function logged(method, context) {
  return function (...args) {
    console.log(`${String(context.name)}(${args.join(', ')})`);
    return method.apply(this, args);
  };
}

class Claim {
  constructor(id, amount) { this.id = id; this.amount = amount; this.status = 'Pending'; }
  @logged
  approve(amount) { this.status = 'Approved'; this.approved = amount; return this; }
}
new Claim(1002, 120000).approve(100000);   // logs: approve(100000)
```

**TypeScript usage**: Angular, NestJS and TypeORM use the older "experimental" decorators (`"experimentalDecorators": true` in `tsconfig.json`), which have a different signature and support parameter decorators and metadata. Don't mix the two styles; follow your framework's setting. Coming from C#, decorators feel like attributes (`[Authorize]`), but they are **functions that run** and can replace the member, closer to an attribute plus an interceptor.

## 12. Classes vs Factory Functions

```js
// Factory function with closure privacy
function createClaim({ id, amount }) {
  let status = 'Pending';                      // private via closure
  return Object.freeze({
    id, amount,
    get status() { return status; },
    approve(value) {
      if (status !== 'Pending') throw new Error(`Claim ${id} is ${status}`);
      if (value > amount) throw new RangeError('Too much');
      status = 'Approved';
    },
  });
}
const f = createClaim({ id: 1007, amount: 15000 });
f.approve(15000);
f.status;   // → 'Approved'
```

| | Class | Factory function |
| --- | --- | --- |
| Syntax | `new Claim()` | `createClaim()` |
| Methods | Shared on prototype (memory efficient) | New copies per object (unless using `Object.create`) |
| Privacy | `#fields` | Closures |
| `this` issues | Yes, when passing methods as callbacks | None (methods use closed-over variables) |
| `instanceof` | Works | Does not (no prototype to check) |
| Inheritance | `extends`, `super` | Composition: spread/combine objects |
| Familiar to C# devs and tooling | Very | Less |
| Best for | Many instances, domain models, extending `Error`, frameworks expecting classes | Small modules, closures, avoiding `this`, functional style |

Both are valid. React moved from classes to functions; Angular, NestJS and most domain-model code use classes.

## 13. Coming from C#

| Feature | C# | JavaScript |
| --- | --- | --- |
| Declaration | `public class Claim` | `class Claim` (export it to make it "public") |
| Constructor | `public Claim(int id)` | `constructor(id)` (only one, no overloads) |
| Primary constructor | `class Claim(int id)` (C# 12) | None; use parameter destructuring |
| Fields | `private decimal _amount;` | `#amount;` (private) / `amount;` (public) |
| Properties | `public decimal Amount { get; private set; }` | `get amount()` + private `#amount` |
| Auto-properties | `{ get; set; }` | Public fields |
| Static | `static` members, static constructor | `static` members, `static { }` block |
| Access modifiers | `public`, `private`, `protected`, `internal` | Public by default, `#` private; no `protected`/`internal` (module exports act like `internal`) |
| Inheritance | `: Base`, `base(...)`, `base.M()` | `extends Base`, `super(...)`, `super.m()` |
| Virtual/override | Explicit `virtual`/`override` | All methods overridable; no keywords |
| Abstract | `abstract class`, `abstract` methods | Throw in base (`new.target`), or TypeScript `abstract` |
| Interfaces | `interface IRepo` | None at run time; duck typing, TypeScript interfaces |
| Sealed | `sealed` | No equivalent |
| Overloading | Yes | No; check arguments at run time |
| Multiple inheritance | Interfaces only | Mixins |
| Attributes | `[Obsolete]` | Decorators (stage 3) |
| Records / value equality | `record` with `==` by value | None built in; write `equals()`; objects compare by reference |
| Hoisting | Types usable anywhere | TDZ: define before use |

## 14. Practice

**1. Private counter.** Create `IdGenerator` with a private `#next` starting at a given number, a `next()` method, and a `peek` getter.

```js
class IdGenerator {
  #next;
  constructor(start = 1001) { this.#next = start; }
  next() { return this.#next++; }
  get peek() { return this.#next; }
}
const ids = new IdGenerator(1008);
ids.next(); ids.next();
ids.peek;   // → 1010
```

**2. Subclass with override.** Create `ReimbursementClaim extends Claim` (the section 9 `Claim`) whose `approve` also requires a `documents` array with at least one item.

```js
class ReimbursementClaim extends Claim {
  constructor(data) {
    super(data);
    this.documents = data.documents ?? [];
  }
  approve(amount) {
    if (this.documents.length === 0) throw new ClaimError('Documents required', this.id);
    return super.approve(amount);
  }
}
const r = new ReimbursementClaim({ id: 1009, patient: 'Neha Rao', hospital: 'Lifeline', amount: 9000 });
try { r.approve(9000); } catch (e) { console.log(e.message); }   // → 'Documents required'
```

**3. Static factory.** Add `static fromApi(json)` to a class that accepts the API shape and returns an instance, rejecting unknown statuses.

```js
class ClaimDto {
  static fromApi({ id, status, amount }) {
    if (!['Pending', 'Approved', 'Rejected', 'Settled'].includes(status)) {
      throw new TypeError(`Bad status ${status}`);
    }
    return Object.assign(new this(), { id, status, amount });
  }
}
ClaimDto.fromApi({ id: 1007, status: 'Pending', amount: 15000 }) instanceof ClaimDto;   // → true
```

**4. Predict the output.**

```js
class A {
  name = 'A';
  constructor() { console.log(this.name, this.describe()); }
  describe() { return 'from A'; }
}
class B extends A {
  name = 'B';
  describe() { return 'from B'; }
}
new B();
```

```text
A from B
```

`A`'s constructor runs before `B`'s field initialisers, so `name` is still `'A'`; but the prototype chain is already `B`'s, so `describe` resolves to `B.prototype.describe`.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Classes are functions plus prototypes, with strict mode, mandatory `new`, non-enumerable methods and TDZ hoisting.
- Public fields are created per instance; private `#` members are language-enforced and invisible to reflection and JSON.
- `#x in obj` is a safe brand check (ES2022).
- In static methods `this` is the class; static blocks run once at definition time.
- In a subclass, call `super()` before touching `this`; parent constructors run before subclass field initialisers.
- No abstract/interface/protected/overloading; simulate with `new.target` checks, throws and conventions, or use TypeScript.
- Mixins (`Base => class extends Base {}`) provide multiple-behaviour composition.
- Implement `toJSON` when private fields must be serialised.
- Decorators are stage 3: check support or use TypeScript/Babel.
- Choose classes for many instances and domain models; factories for small closures and `this`-free code.

**Cheat sheet**

```js
class Claim extends Base {
  static COUNT = 0;                  // static field
  static #secret = 1;                // private static
  static { /* runs once */ }         // static block
  status = 'Pending';                // public field
  #approved = null;                  // private field

  constructor(id) { super(id); this.id = id; }
  get approved() { return this.#approved; }        // getter
  set approved(v) { this.#approved = v; }          // setter
  approve(a) { super.approve?.(a); return this; }  // method calling parent
  #validate() {}                                   // private method
  static isClaim(o) { return #approved in o; }     // brand check
  static create(id) { return new this(id); }       // factory, subclass-aware
  toJSON() { return { id: this.id, approved: this.#approved }; }
}

const Mixin = B => class extends B { extra() {} };
if (new.target === Abstract) throw new TypeError('abstract');
```

**Checklist**

- [ ] Write a class with public fields, private fields, a getter/setter and a static factory
- [ ] Use `#x in obj` for a brand check
- [ ] Use a static initialisation block
- [ ] Subclass with `extends`, call `super()` and `super.method()`
- [ ] Explain the field-initialisation-order gotcha with parent constructors
- [ ] Simulate an abstract class with `new.target`
- [ ] Build the `Claim` + `ClaimRepository` example with approval rules
- [ ] Write a mixin and apply two of them
- [ ] Compare classes and factory functions

**Interview questions (short answers)**

1. **Are JavaScript classes just syntactic sugar?** Mostly over prototypes, but they add real differences: `new` is required, strict mode, non-enumerable methods, TDZ, `super`, private fields and correct built-in subclassing.
2. **How do you make a truly private field?** Prefix it with `#` (ES2022); access outside the class is a syntax error.
3. **What does `#field in obj` do?** Checks whether `obj` has that private field, i.e. was constructed by this class, without throwing.
4. **What is `this` inside a static method?** The class it was called on.
5. **Why must you call `super()` before using `this`?** In a derived class the parent constructor creates and initialises the object; `this` doesn't exist until it returns.
6. **Are classes hoisted?** Declared but in the TDZ; using one before its declaration throws `ReferenceError`.
7. **How do you create an abstract class?** Throw in the constructor when `new.target === Base`, and throw in "abstract" methods; or use TypeScript's `abstract`.
8. **Does JavaScript support method overloading?** No; the last definition wins. Check arguments at run time or use options objects.
9. **What is a mixin?** A function that takes a base class and returns a subclass with extra behaviour, used to compose features.
10. **Why might `JSON.stringify(instance)` miss data?** Private fields and getters on the prototype are not serialised; implement `toJSON`.
11. **What are static initialisation blocks?** `static { ... }` blocks that run once when the class is defined, for complex static setup.
12. **Getter vs method?** Getter is accessed like a property and should be cheap and side-effect free; methods signal work.
13. **What are decorators?** Stage 3 functions applied with `@` that wrap or replace classes and members; available through TypeScript and Babel, with native support still arriving.
14. **When prefer a factory function over a class?** When you want closure privacy, no `this` problems, and composition rather than inheritance.
15. **Is there `protected` in JavaScript?** No; use a naming convention, a getter, or TypeScript's compile-time `protected`.
