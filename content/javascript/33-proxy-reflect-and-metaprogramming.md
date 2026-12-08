# Proxy, Reflect & Metaprogramming

Code that inspects or changes how other code behaves: `Proxy` traps for validation, defaults, read-only views and simple reactivity, the `Reflect` API that traps should forward to, and well-known symbols as protocol hooks. Ends with caveats and a comparison with C# reflection and `DispatchProxy`.

## 1. What Metaprogramming Is

Metaprogramming is writing code that works on **the program itself**: its objects, properties, functions and the operations on them, rather than on business data.

| Level | What you do | JavaScript tools |
| --- | --- | --- |
| **Introspection** | Look at structure at run time | `Object.keys`, `Object.getOwnPropertyDescriptors`, `typeof`, `instanceof`, `Reflect.ownKeys` |
| **Self-modification** | Change structure at run time | `Object.defineProperty`, getters/setters, `Object.setPrototypeOf`, `Object.freeze` |
| **Intercession** | Redefine what operations *mean* | `Proxy` (intercept get, set, `in`, `delete`, calls, `new`) |
| **Protocols** | Plug into built-in language behaviour | Well-known symbols: `Symbol.iterator`, `Symbol.toPrimitive`... |

Where you meet it in practice: Vue 3 reactivity (Proxy), MobX and Immer (Proxy), ORMs and validation libraries, test mocks, and any class that works with `for...of` or `${template}`.

```js
// Introspection you already use
const claim = { id: 1002, patient: 'Ravi Kumar', amount: 120000, status: 'Pending' };
Object.keys(claim);                                   // → ['id', 'patient', 'amount', 'status']
Object.getOwnPropertyDescriptor(claim, 'amount');
// → { value: 120000, writable: true, enumerable: true, configurable: true }
```

## 2. Proxy Basics and Handler Traps

`new Proxy(target, handler)` creates an object that stands in front of `target`. Every fundamental operation on the proxy goes to a **trap** on the handler if one exists; otherwise it is forwarded to the target unchanged.

```js
const target = { id: 1007, amount: 15000 };
const proxy = new Proxy(target, {});      // empty handler: transparent pass-through
proxy.amount = 16000;
console.log(target.amount);               // → 16000 (the write went to the target)
console.log(proxy === target);            // → false (different identity)
```

```mermaid
flowchart LR
  C["Your code: proxy.amount = 0"] --> P["Proxy"]
  P -->|"handler.set exists"| H["set trap: validate"]
  H -->|"Reflect.set"| T["Target object"]
  P -->|"no trap"| T
```

**All 13 traps**

| Trap | Intercepts | Must return |
| --- | --- | --- |
| `get(target, prop, receiver)` | `proxy.x`, `proxy[x]` | any value |
| `set(target, prop, value, receiver)` | `proxy.x = v` | `true` on success (`false` throws in strict mode) |
| `has(target, prop)` | `prop in proxy` | boolean |
| `deleteProperty(target, prop)` | `delete proxy.x` | boolean |
| `apply(target, thisArg, args)` | `proxy(...)`, `.call`, `.apply` (target must be a function) | any value |
| `construct(target, args, newTarget)` | `new proxy(...)` | an object |
| `ownKeys(target)` | `Object.keys`, `Reflect.ownKeys`, `for...in` | array of keys |
| `getOwnPropertyDescriptor` | `Object.getOwnPropertyDescriptor` | descriptor or `undefined` |
| `defineProperty` | `Object.defineProperty` | boolean |
| `getPrototypeOf` / `setPrototypeOf` | prototype reads/writes, `instanceof` | object / boolean |
| `isExtensible` / `preventExtensions` | `Object.isExtensible`, `Object.preventExtensions` | boolean |

`prop` is always a **string or symbol**: `proxy[0]` arrives as `'0'`.

**get, set, has, deleteProperty together**

```js
const log = [];
const tracked = new Proxy({ id: 1002, status: 'Pending' }, {
  get(target, prop, receiver) {
    log.push(`get ${String(prop)}`);
    return Reflect.get(target, prop, receiver);
  },
  set(target, prop, value, receiver) {
    log.push(`set ${String(prop)}=${value}`);
    return Reflect.set(target, prop, value, receiver);
  },
  has(target, prop) {
    log.push(`has ${String(prop)}`);
    return Reflect.has(target, prop);
  },
  deleteProperty(target, prop) {
    log.push(`delete ${String(prop)}`);
    return Reflect.deleteProperty(target, prop);
  },
});

tracked.status = 'Approved';
'status' in tracked;
tracked.status;
delete tracked.status;
console.log(log);
// → ['set status=Approved', 'has status', 'get status', 'delete status']
```

**Invariants**: the engine enforces consistency with the target. For example, a `get` trap cannot report a different value for a non-writable, non-configurable property, and `has` cannot hide a non-configurable property. Breaking an invariant throws a `TypeError`. This matters for frozen targets.

## 3. Use Case: Validation Proxy for a Claim

```js
const STATUSES = ['Pending', 'Approved', 'Settled', 'Rejected'];

function validatedClaim(claim) {
  return new Proxy(claim, {
    set(target, prop, value, receiver) {
      if (prop === 'amount' && !(typeof value === 'number' && Number.isFinite(value) && value > 0)) {
        throw new RangeError(`amount must be a positive number, got ${value}`);
      }
      if (prop === 'status' && !STATUSES.includes(value)) {
        throw new TypeError(`Unknown status "${value}"`);
      }
      if (prop === 'id' && 'id' in target) {
        throw new TypeError('id cannot be changed');
      }
      return Reflect.set(target, prop, value, receiver);
    },
    deleteProperty(target, prop) {
      if (prop === 'id' || prop === 'amount') throw new TypeError(`Cannot delete ${prop}`);
      return Reflect.deleteProperty(target, prop);
    },
  });
}

const c = validatedClaim({ id: 1003, patient: 'Sunita Shah', amount: 30000, status: 'Approved' });
c.amount = 32000;             // OK
c.status = 'Settled';         // OK

try { c.amount = -500; } catch (e) { console.log(e.message); }
// → amount must be a positive number, got -500
try { c.amount = '30000'; } catch (e) { console.log(e.message); }
// → amount must be a positive number, got 30000   (a string is rejected)
try { c.status = 'Paid'; } catch (e) { console.log(e.message); }
// → Unknown status "Paid"
```

Note: the original `claim` object is still writable directly. Validation only applies to code that goes through the proxy, so hand out the proxy and keep the target private. A class with private fields and setters often does the same job with less magic; proxies shine when the property set is dynamic.

## 4. Use Cases: Defaults, Negative Indices, Read-only Views

**Default values**

```js
function withDefault(target, defaultValue) {
  return new Proxy(target, {
    get(t, prop, receiver) {
      return prop in t ? Reflect.get(t, prop, receiver) : defaultValue;
    },
  });
}

const counts = withDefault({}, 0);
for (const c of claims) counts[c.status]++;           // undefined + 1 would be NaN without the default
console.log({ ...counts });
// → { Settled: 3, Pending: 2, Approved: 1, Rejected: 1 }
```

Careful: *every* missing property returns the default, including ones code probes for, such as `then` (an object with a `then` is treated as a thenable by `await`) and `toJSON`. Restrict the trap to string keys you expect, or use a `Map` with `get(k) ?? 0`, which is usually clearer.

**Negative array indices (like Python)**

```js
function withNegativeIndex(arr) {
  return new Proxy(arr, {
    get(target, prop, receiver) {
      if (typeof prop === 'string' && /^-\d+$/.test(prop)) {
        prop = String(target.length + Number(prop));
      }
      return Reflect.get(target, prop, receiver);
    },
  });
}

const ids = withNegativeIndex([1001, 1002, 1003, 1007]);
ids[-1];          // → 1007
ids[-2];          // → 1003
ids[0];           // → 1001
ids.length;       // → 4 (everything else passes through)
```

Built-in alternative since ES2022: `arr.at(-1)`. Use that in real code.

**Read-only views**

```js
const readonlyCache = new WeakMap();

function readonly(obj) {
  if (typeof obj !== 'object' || obj === null) return obj;
  if (readonlyCache.has(obj)) return readonlyCache.get(obj);    // same view each time

  const view = new Proxy(obj, {
    get(target, prop, receiver) {
      return readonly(Reflect.get(target, prop, receiver));     // deep: wrap nested objects lazily
    },
    set(target, prop) { throw new TypeError(`Cannot set "${String(prop)}": read-only view`); },
    deleteProperty(target, prop) { throw new TypeError(`Cannot delete "${String(prop)}": read-only view`); },
    defineProperty(target, prop) { throw new TypeError(`Cannot define "${String(prop)}": read-only view`); },
  });
  readonlyCache.set(obj, view);
  return view;
}

const state = { filters: { status: 'Pending' }, claims };
const view = readonly(state);
view.filters.status;                       // → "Pending"
try { view.filters.status = 'All'; } catch (e) { console.log(e.message); }
// → Cannot set "status": read-only view
state.filters.status = 'All';              // the owner can still change it
view.filters.status;                       // → "All" (a live view, not a copy)
```

Compared with `Object.freeze`: freeze is shallow, permanent and affects every holder; a read-only proxy is deep, live, and only restricts code holding the view. Do not wrap an already-frozen object this way: the `get` invariant forbids returning a wrapped value for non-writable, non-configurable properties.

**Hiding "internal" properties with has and ownKeys**

```js
const claimView = new Proxy({ id: 1002, amount: 120000, _riskScore: 87 }, {
  has: (t, k) => (typeof k === 'string' && k.startsWith('_') ? false : Reflect.has(t, k)),
  ownKeys: t => Reflect.ownKeys(t).filter(k => typeof k !== 'string' || !k.startsWith('_')),
});
'_riskScore' in claimView;        // → false
Object.keys(claimView);           // → ['id', 'amount']
JSON.stringify(claimView);        // → '{"id":1002,"amount":120000}'
claimView._riskScore;             // → 87  (get is not trapped: this is not security)
```

Use real private fields (`#riskScore`) or closures for actual privacy.

## 5. Use Cases: Logging, Function Proxies and Observable Objects

**apply: wrap a function**

```js
function logged(fn) {
  return new Proxy(fn, {
    apply(target, thisArg, args) {
      console.log(`${target.name}(${args.join(', ')})`);
      const result = Reflect.apply(target, thisArg, args);
      console.log('→', result);
      return result;
    },
  });
}

const coPay = logged(function coPay(amount, rate) { return amount * rate; });
coPay(45000, 0.1);
```

```text
coPay(45000, 0.1)
→ 4500
```

A plain higher-order function (`(...args) => { log(); return fn(...args); }`) does the same and is simpler. The proxy version keeps `fn.name`, `fn.length` and other properties intact, which some tools rely on.

**construct: intercept `new`**

```js
class Claim {
  constructor(id, amount) { this.id = id; this.amount = amount; }
}

let created = 0;
const CheckedClaim = new Proxy(Claim, {
  construct(target, args, newTarget) {
    const [, amount] = args;
    if (!(amount > 0)) throw new RangeError('amount must be positive');
    created++;
    return Reflect.construct(target, args, newTarget);
  },
});

const a = new CheckedClaim(1008, 22000);
a instanceof Claim;                       // → true
created;                                  // → 1
try { new CheckedClaim(1009, 0); } catch (e) { console.log(e.message); }   // → amount must be positive
```

**Observable object: simple reactivity (how Vue 3 works, in miniature)**

The `get` trap records *which effect read which property*; the `set` trap re-runs exactly those effects.

```js
let activeEffect = null;
const deps = new WeakMap();                 // target -> Map(prop -> Set(effect))

function track(target, prop) {
  if (!activeEffect) return;
  let byProp = deps.get(target);
  if (!byProp) deps.set(target, (byProp = new Map()));
  let effects = byProp.get(prop);
  if (!effects) byProp.set(prop, (effects = new Set()));
  effects.add(activeEffect);
}

function trigger(target, prop) {
  deps.get(target)?.get(prop)?.forEach(effect => effect());
}

function reactive(obj) {
  return new Proxy(obj, {
    get(target, prop, receiver) {
      track(target, prop);
      return Reflect.get(target, prop, receiver);
    },
    set(target, prop, value, receiver) {
      const old = target[prop];
      const ok = Reflect.set(target, prop, value, receiver);
      if (ok && !Object.is(old, value)) trigger(target, prop);   // only on real changes
      return ok;
    },
  });
}

function effect(fn) {
  const run = () => {
    activeEffect = run;
    try { fn(); } finally { activeEffect = null; }
  };
  run();
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const summary = reactive({ total: 605000, pending: 135000 });

effect(() => console.log('Pending:', inr.format(summary.pending)));
summary.pending = 120000;           // claim 1007 approved
summary.pending = 120000;           // same value: no re-run
summary.total = 605000;             // not read by the effect: no re-run
```

```text
Pending: ₹1,35,000.00
Pending: ₹1,20,000.00
```

Real libraries add nested reactivity, effect clean-up, batching and scheduling, but the core idea is exactly this. Before ES2015 proxies, Vue 2 used `Object.defineProperty` getters/setters, which could not detect new properties or array index writes; proxies can.

## 6. Revocable Proxies

`Proxy.revocable` returns a proxy plus a `revoke` function. After revoking, **every** operation on the proxy throws. Use it to hand out temporary access (a plugin, a callback) that you can cut off.

```js
const claim = { id: 1005, patient: 'Arjun Mehta', amount: 250000 };
const { proxy, revoke } = Proxy.revocable(claim, {});

function runPlugin(plugin) {
  plugin.onClaim(proxy);
}

proxy.amount;                       // → 250000
revoke();
try { proxy.amount; } catch (e) { console.log(e.message); }
// → Cannot perform 'get' on a proxy that has been revoked   (V8 wording)
```

Revoking also drops the proxy's references to the target and handler, so they can be garbage collected even if the plugin keeps the proxy.

## 7. The Reflect API

`Reflect` is a namespace object with one static method per trap, with the same name and arguments. It performs the **default** behaviour of that operation.

| Reflect method | Equivalent to | Difference from the older way |
| --- | --- | --- |
| `Reflect.get(t, k, receiver)` | `t[k]` | Lets you pass the `receiver` (`this` for getters) |
| `Reflect.set(t, k, v, receiver)` | `t[k] = v` | Returns `true`/`false` instead of throwing/ignoring |
| `Reflect.has(t, k)` | `k in t` | A function, not an operator |
| `Reflect.deleteProperty(t, k)` | `delete t[k]` | A function returning boolean |
| `Reflect.ownKeys(t)` | `Object.getOwnPropertyNames` + `getOwnPropertySymbols` | Strings **and** symbols, including non-enumerable |
| `Reflect.defineProperty(t, k, d)` | `Object.defineProperty` | Returns `false` instead of throwing |
| `Reflect.apply(fn, thisArg, args)` | `fn.apply(thisArg, args)` | Works even if `fn.apply` was overwritten |
| `Reflect.construct(C, args, newTarget)` | `new C(...args)` | Can set `new.target` |
| `Reflect.getPrototypeOf(t)` / `setPrototypeOf` | `Object.getPrototypeOf` / `setPrototypeOf` | `setPrototypeOf` returns boolean |

**Why traps should use Reflect (with the receiver)**

Forward with `Reflect.x(...arguments)` so default behaviour is preserved exactly. The classic bug is getters and inheritance:

```js
const base = {
  _amount: 45000,
  get amount() { return this._amount; },
};

const naive = new Proxy(base, { get: (t, k) => t[k] });                   // `this` = target
const correct = new Proxy(base, { get: (t, k, r) => Reflect.get(t, k, r) }); // `this` = receiver

const child1 = Object.create(naive);   child1._amount = 99;
const child2 = Object.create(correct); child2._amount = 99;

child1.amount;      // → 45000  (getter ran with this = base: wrong)
child2.amount;      // → 99     (getter ran with this = child2: correct)
```

The `receiver` is the object the property access started on (the proxy, or an object inheriting from it). `Reflect.set` returning a boolean also matches what the `set` trap must return, so `return Reflect.set(...)` is the idiomatic last line.

**Reflect for plain introspection**

```js
const sym = Symbol('audit');
const claimObj = { id: 1001, [sym]: 'checked' };
Object.defineProperty(claimObj, 'internal', { value: 1, enumerable: false });

Object.keys(claimObj);          // → ['id']
Reflect.ownKeys(claimObj);      // → ['id', 'internal', Symbol(audit)]
```

## 8. Symbols as Protocol Hooks

**Well-known symbols** are built-in `Symbol` values that the language looks up on your objects. Defining a method under one of these keys plugs your object into a language feature: the JavaScript version of implementing an interface.

**`Symbol.iterator`: make an object work with `for...of` and spread**

```js
class ClaimBook {
  #claims;
  constructor(claims) { this.#claims = claims; }

  *[Symbol.iterator]() {                         // generator method
    for (const c of this.#claims) if (c.status !== 'Rejected') yield c;
  }
}

const book = new ClaimBook(claims);
[...book].map(c => c.id);       // → [1001, 1002, 1003, 1005, 1006, 1007]
for (const c of book) { /* ... */ }
const [first] = book;           // destructuring uses the iterator too: first.id → 1001
```

**`Symbol.asyncIterator`: `for await...of` over pages from an API**

```js
// Assumes the API supports ?page=N&pageSize=M and returns [] past the end
const allClaims = {
  async *[Symbol.asyncIterator]() {
    for (let page = 1; ; page++) {
      const res = await fetch(`https://localhost:7080/api/claims?page=${page}&pageSize=50`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = await res.json();
      if (items.length === 0) return;
      yield* items;
    }
  },
};

for await (const claim of allClaims) {
  if (claim.status === 'Pending') console.log(claim.id);
}
```

See *Iterators & Generators* for the protocol details.

**`Symbol.toPrimitive`: control conversion to number/string**

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

class Money {
  constructor(amount) { this.amount = amount; }
  [Symbol.toPrimitive](hint) {                 // hint: 'number' | 'string' | 'default'
    return hint === 'string' ? inr.format(this.amount) : this.amount;
  }
  get [Symbol.toStringTag]() { return 'Money'; }
}

const m = new Money(45000);
+m;                                   // → 45000          (hint 'number')
`${m}`;                               // → "₹45,000.00"   (hint 'string')
String(m);                            // → "₹45,000.00"
m + 5000;                             // → 50000          (hint 'default': + uses default)
m > 40000;                            // → true           (hint 'number')
Object.prototype.toString.call(m);    // → "[object Money]" (Symbol.toStringTag)
```

Without `Symbol.toPrimitive`, JS falls back to `valueOf()` then `toString()` (see *Operators & Type Coercion*).

**`Symbol.hasInstance`: customise `instanceof`**

```js
class PendingClaim {
  static [Symbol.hasInstance](obj) { return obj?.status === 'Pending'; }
}
claims.filter(c => c instanceof PendingClaim).map(c => c.id);   // → [1002, 1007]
```

Clever, but surprising for readers; prefer a plain predicate function in real code.

**Well-known symbols table**

| Symbol | Used by | Lets you |
| --- | --- | --- |
| `Symbol.iterator` | `for...of`, spread, destructuring, `Array.from`, `new Map(iterable)` | Make an object iterable |
| `Symbol.asyncIterator` | `for await...of` | Make an object async-iterable |
| `Symbol.toPrimitive` | `+obj`, `${obj}`, `obj + x`, comparisons | Control type conversion |
| `Symbol.toStringTag` | `Object.prototype.toString` | Set the `[object Name]` tag |
| `Symbol.hasInstance` | `instanceof` | Customise instance checks |
| `Symbol.species` | `map`, `filter`, `then` on subclasses | Choose the constructor for derived results |
| `Symbol.isConcatSpreadable` | `Array.prototype.concat` | Control whether an object is flattened |
| `Symbol.match`, `matchAll`, `replace`, `search`, `split` | String methods | Make objects act like regexes |
| `Symbol.unscopables` | `with` statement | Hide properties from `with` (legacy) |
| `Symbol.dispose`, `Symbol.asyncDispose` | `using` / `await using` declarations | Resource clean-up (newer: check browser support on caniuse / MDN) |

Your own symbols (`Symbol('audit')`) are useful as collision-free property keys for metadata; `Symbol.for('app.audit')` gives a shared, global registry symbol.

## 9. Performance and Debugging Caveats

| Caveat | Detail |
| --- | --- |
| **Speed** | Every trapped operation is a function call; engines optimise proxies far less than plain objects. Fine for state objects and APIs, bad in hot loops over large arrays. |
| **Identity** | `proxy !== target`. A `Set`/`Map` containing the target won't find the proxy; `===` checks break. Vue exposes `toRaw()` for this. |
| **Private fields** | Methods using `#fields` called through a proxy get `this = proxy` and throw `TypeError: Cannot read private member #x from an object whose class did not declare it`. |
| **Built-ins with internal slots** | `new Proxy(new Map(), {}).get('a')` throws `Method Map.prototype.get called on incompatible receiver`. Same for `Date`, `Set`, typed arrays. Fix: bind functions in the `get` trap to the target. |
| **structuredClone / postMessage** | Proxies can't be cloned: `DataCloneError: #<Object> could not be cloned.` Clone the raw target instead. |
| **Invariants** | Traps that lie about non-configurable or frozen properties throw `TypeError`. |
| **Debugging** | DevTools shows `Proxy` with `[[Handler]]` and `[[Target]]`. Logging the proxy inside its own `get` trap can recurse (the console reads properties). Stack traces include trap frames. |
| **Surprise** | Readers can't see from `obj.x = 1` that validation or side effects happen. Document proxies, keep handlers small. |

```js
// Making a Map work through a proxy
const mapProxy = new Proxy(new Map([[1002, 'Pending']]), {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, target);       // receiver = target for internal-slot getters like size
    return typeof value === 'function' ? value.bind(target) : value;
  },
});
mapProxy.get(1002);       // → "Pending"
mapProxy.size;            // → 1
```

**Rule of thumb**: reach for getters/setters, classes or plain functions first. Use a proxy when the set of properties is open-ended (any key), or when you need to intercept operations that nothing else can (`in`, `delete`, `new`, arbitrary property reads).

## 10. Coming from C#

| C# / .NET | JavaScript |
| --- | --- |
| `System.Reflection`: `GetType().GetProperties()`, `PropertyInfo.GetValue` | `Reflect.ownKeys(obj)`, `Object.getOwnPropertyDescriptors`, `obj[key]` |
| `MethodInfo.Invoke(target, args)` | `Reflect.apply(fn, thisArg, args)` |
| `Activator.CreateInstance(type, args)` | `Reflect.construct(Class, args)` |
| `DispatchProxy` / Castle DynamicProxy (intercept interface/virtual method calls) | `Proxy` with `get` returning wrapped functions, or `apply` on functions |
| `DynamicObject.TryGetMember` / `TrySetMember`, `ExpandoObject` | `get` / `set` traps (closest match) |
| `INotifyPropertyChanged` | `set` trap that notifies, as in the reactive example |
| Attributes (`[Required]`) read via reflection | Decorators (Stage 3; TypeScript supports them; check browser support on caniuse / MDN) or metadata in symbols/WeakMaps |
| Implementing `IEnumerable<T>`, `IAsyncEnumerable<T>` | `[Symbol.iterator]`, `[Symbol.asyncIterator]` |
| `implicit operator` / `IConvertible` / `ToString()` override | `[Symbol.toPrimitive]`, `toString()` |
| Reflection is slow; cache `PropertyInfo` | Proxies are slow-ish; avoid in hot paths |

A logging `DispatchProxy` and its JavaScript twin:

```csharp
public class LoggingProxy<T> : DispatchProxy where T : class
{
    public T Target { get; set; } = default!;
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        Console.WriteLine($"Calling {method!.Name}");
        return method.Invoke(Target, args);
    }
}
// var svc = DispatchProxy.Create<IClaimService, LoggingProxy<IClaimService>>();
```

```js
function loggingProxy(service) {
  return new Proxy(service, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return function (...args) {
        console.log(`Calling ${String(prop)}`);
        return value.apply(target, args);
      };
    },
  });
}
const claimService = loggingProxy({ approve(id) { return `approved ${id}`; } });
claimService.approve(1002);    // logs "Calling approve", returns "approved 1002"
```

Key difference: `DispatchProxy` works only for interfaces and needs a separate type; a JS proxy wraps any object at run time, with no compile-time contract.

## 11. Practice

**1. Typed record.** Create `strict(obj)` that throws when setting a property to a different `typeof` than its current value.

```js
function strict(obj) {
  return new Proxy(obj, {
    set(t, k, v, r) {
      if (k in t && typeof t[k] !== typeof v) throw new TypeError(`${String(k)} must be ${typeof t[k]}`);
      return Reflect.set(t, k, v, r);
    },
  });
}
const s = strict({ amount: 1000 });
s.amount = 2000;            // OK
// s.amount = '2000';       // TypeError: amount must be number
```

**2. Unknown property guard.** Throw on reading a property that doesn't exist (catches typos like `claim.ammount`).

```js
function noTypos(obj) {
  return new Proxy(obj, {
    get(t, k, r) {
      if (typeof k === 'string' && !(k in t)) throw new ReferenceError(`No property "${k}"`);
      return Reflect.get(t, k, r);
    },
  });
}
const claim = noTypos({ id: 1001, amount: 45000 });
claim.amount;               // → 45000
// claim.ammount;           // ReferenceError: No property "ammount"
```

Symbol keys pass through so `console.log`, `JSON.stringify` and iteration probes keep working.

**3. Change log.** Record every change as `{ prop, from, to }`.

```js
function withHistory(obj, history = []) {
  const proxy = new Proxy(obj, {
    set(t, k, v, r) {
      history.push({ prop: k, from: t[k], to: v });
      return Reflect.set(t, k, v, r);
    },
  });
  return [proxy, history];
}
const [claim, history] = withHistory({ id: 1007, status: 'Pending' });
claim.status = 'Approved';
history;    // → [{ prop: 'status', from: 'Pending', to: 'Approved' }]
```

**4. Iterable range.** Make `range(1001, 1004)` usable with spread.

```js
function range(from, to) {
  return { *[Symbol.iterator]() { for (let i = from; i <= to; i++) yield i; } };
}
[...range(1001, 1004)];     // → [1001, 1002, 1003, 1004]
```

**5. Percent with `Symbol.toPrimitive`.** `new Percent(0.15)` prints as `"15%"` and multiplies as `0.15`.

```js
class Percent {
  constructor(value) { this.value = value; }
  [Symbol.toPrimitive](hint) { return hint === 'string' ? `${this.value * 100}%` : this.value; }
}
const p = new Percent(0.15);
`${p}`;            // → "15%"
120000 * p;        // → 18000
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Metaprogramming = introspection, self-modification and intercession; `Proxy` is JavaScript's intercession tool.
- A proxy forwards everything to the target unless a trap handles it; `proxy !== target`.
- Traps: `get`, `set`, `has`, `deleteProperty`, `apply`, `construct`, `ownKeys`, `defineProperty` and more (13 total).
- `set` must return `true`; returning `false` throws in strict mode (modules and classes are strict).
- Forward with `Reflect` and pass the `receiver` so getters/setters and inheritance behave correctly.
- Use cases: validation, defaults, negative indices, read-only views, logging, observable state (Vue 3, MobX, Immer).
- `Proxy.revocable` lets you cut off access later.
- Invariants stop traps lying about non-configurable/frozen properties.
- Proxies break private fields and built-ins with internal slots, can't be `structuredClone`d, and are slower.
- Well-known symbols (`iterator`, `asyncIterator`, `toPrimitive`, `toStringTag`, `hasInstance`) are protocol hooks, like implementing interfaces.
- Prefer simple tools (getters/setters, classes, `arr.at(-1)`, `Map`) unless you need to intercept arbitrary operations.

**Cheat sheet**

```js
const p = new Proxy(target, {
  get(t, k, r) { return Reflect.get(t, k, r); },
  set(t, k, v, r) { /* validate */ return Reflect.set(t, k, v, r); },
  has(t, k) { return Reflect.has(t, k); },
  deleteProperty(t, k) { return Reflect.deleteProperty(t, k); },
  ownKeys(t) { return Reflect.ownKeys(t); },
});
const fnProxy = new Proxy(fn, { apply(t, thisArg, args) { return Reflect.apply(t, thisArg, args); } });
const ClassProxy = new Proxy(Cls, { construct(t, args, nt) { return Reflect.construct(t, args, nt); } });
const { proxy, revoke } = Proxy.revocable(obj, {}); revoke();

Reflect.ownKeys(obj);            // strings + symbols, incl. non-enumerable
Reflect.defineProperty(obj, 'x', { value: 1 });   // → boolean

class C {
  *[Symbol.iterator]() { yield 1; }
  async *[Symbol.asyncIterator]() { yield 1; }
  [Symbol.toPrimitive](hint) { return hint === 'string' ? 'C' : 42; }
  get [Symbol.toStringTag]() { return 'C'; }
  static [Symbol.hasInstance](x) { return 'id' in x; }
}
```

**Checklist**

- [ ] Explain introspection vs intercession with examples
- [ ] List the main proxy traps and what triggers each
- [ ] Write a validation proxy that rejects non-positive amounts
- [ ] Write a deep read-only view and explain how it differs from `Object.freeze`
- [ ] Build a tiny reactive object with `track`/`trigger`
- [ ] Explain why traps should call `Reflect` with the `receiver`
- [ ] Use `Proxy.revocable` to give temporary access
- [ ] Implement `Symbol.iterator` and `Symbol.toPrimitive` on a class
- [ ] Name three proxy pitfalls (private fields, Map/Date, identity, cloning, speed)

**Interview questions (short answers)**

1. **What is a Proxy?** An object that wraps a target and lets handler traps intercept fundamental operations like property get/set, `in`, `delete`, calls and `new`.
2. **What happens if a handler has no trap for an operation?** It is forwarded to the target with default behaviour.
3. **What is `Reflect` for?** It exposes the default behaviour of each trappable operation as functions, ideal for forwarding from traps.
4. **Why pass `receiver` to `Reflect.get`?** So getters run with `this` set to the object the access started on (the proxy or an inheriting object), not the raw target.
5. **What must a `set` trap return?** `true` on success; `false` causes a `TypeError` in strict mode.
6. **Give real-world uses of proxies.** Vue 3 and MobX reactivity, Immer drafts, validation layers, API clients with dynamic methods, test mocks, logging.
7. **What is a revocable proxy?** A proxy created with `Proxy.revocable`; after `revoke()`, every operation on it throws.
8. **What are proxy invariants?** Engine-enforced rules that traps can't contradict the target's non-configurable/non-extensible state; violations throw.
9. **Why does a proxy around a `Map` fail?** Map methods need the real Map's internal slots, but are called with `this = proxy`; bind methods to the target in the `get` trap.
10. **Do private class fields work through a proxy?** No; `#field` access on `this = proxy` throws because the proxy doesn't have the private slot.
11. **How does `Object.freeze` differ from a read-only proxy?** Freeze is shallow and affects everyone permanently; a proxy view can be deep, live and only restricts holders of the proxy.
12. **What are well-known symbols?** Built-in symbols like `Symbol.iterator` and `Symbol.toPrimitive` that the language looks up to customise behaviour.
13. **How do you make an object usable in `for...of`?** Implement `[Symbol.iterator]()` returning an iterator, usually as a generator method.
14. **What does `Symbol.toPrimitive` receive?** A hint: `'number'`, `'string'` or `'default'`, describing the requested conversion.
15. **How do proxies compare to C# `DispatchProxy`?** Both intercept calls at run time; `DispatchProxy` only works with interfaces and method calls, while a JS proxy can wrap any object and intercept property access, `in`, `delete` and `new` too.
