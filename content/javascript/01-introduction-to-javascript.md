# Introduction to JavaScript

What JavaScript is, where it came from, how new features get into the language, which engines run it and where, how a web page loads scripts, and how it differs from C#. The last part explains how this section is organised.

## 1. What JavaScript Is

JavaScript (JS) is the programming language of the web. Every browser ships a JavaScript engine, and the same language runs on servers (Node.js, Deno, Bun), at the edge (Cloudflare Workers, Vercel Edge) and in desktop and mobile apps (Electron, React Native).

**Five words that describe it**

| Property | Meaning | Practical effect |
| --- | --- | --- |
| **Dynamic** | Types belong to values, not variables. A variable can hold a number now and a string later. | No compile-time type errors; bugs surface at run time (TypeScript adds static types on top). |
| **Interpreted + JIT-compiled** | Source is shipped as text; the engine parses, interprets and then compiles hot code to machine code. | No build step needed to run it, but tooling (bundlers, TypeScript) is common. |
| **Single-threaded** | Your code runs on one main thread with one call stack. | No locks or data races in normal code; long loops freeze the page. |
| **Event-driven** | Work is triggered by events (clicks, timers, network responses) queued and run by the **event loop**. | Asynchronous code with callbacks, promises and `async`/`await`. |
| **Prototype-based** | Objects inherit directly from other objects through a prototype chain; `class` is syntax over this. | Objects can be created and extended at run time. |

It is also **multi-paradigm**: you can write procedural, object-oriented and functional code, and most real code mixes all three.

```js
let value = 42;          // number
value = 'forty-two';     // now a string: allowed (dynamic typing)

const claim = { id: 1001, patient: 'Ravi Kumar', amount: 45000 };
claim.status = 'Settled'; // add a property at run time

setTimeout(() => console.log('later'), 0);   // queued: runs after current code
console.log('now');
// → now
// → later
```

**JavaScript is not Java.** The name was a 1995 marketing decision. The languages share some C-style syntax and nothing else.

## 2. A Short History

| Year | Event |
| --- | --- |
| 1995 | Brendan Eich writes the first version at Netscape in about 10 days (called Mocha, then LiveScript, then JavaScript). |
| 1997 | Standardised by Ecma International as **ECMAScript** (ECMA-262). "JavaScript" is the trademarked name; "ECMAScript" is the spec. |
| 1999 | ES3: regular expressions, `try/catch`. The baseline for a decade. |
| 2008 | ES4 abandoned (too ambitious). Google releases Chrome with the **V8** engine; JS gets fast. |
| 2009 | ES5: strict mode, JSON, `Array.prototype.map/filter/reduce`, `Object.defineProperty`. Node.js released. |
| 2015 | **ES2015 (ES6)**: the big modernisation release. |
| 2016 onward | Yearly releases (ES2016, ES2017, ...) with smaller sets of features. |

### ECMAScript editions and headline features

| Edition | Headline features |
| --- | --- |
| ES5 (2009) | `"use strict"`, `JSON.parse/stringify`, `forEach`/`map`/`filter`/`reduce`, `Object.keys`, getters/setters, `Function.prototype.bind` |
| **ES2015 (ES6)** | `let`/`const`, arrow functions, classes, modules (`import`/`export`), template literals, destructuring, default/rest/spread, Promises, `Map`/`Set`/`WeakMap`, Symbols, iterators and generators, `for...of`, Proxy/Reflect |
| ES2016 | `Array.prototype.includes`, exponent operator `**` |
| ES2017 | `async`/`await`, `Object.values`/`Object.entries`, `padStart`/`padEnd`, `SharedArrayBuffer`/`Atomics` |
| ES2018 | Object rest/spread, async iteration (`for await...of`), `Promise.prototype.finally`, regex named groups and lookbehind |
| ES2019 | `Array.prototype.flat`/`flatMap`, `Object.fromEntries`, optional `catch` binding, `trimStart`/`trimEnd` |
| ES2020 | `BigInt`, `??` nullish coalescing, `?.` optional chaining, `Promise.allSettled`, `globalThis`, dynamic `import()` |
| ES2021 | `String.prototype.replaceAll`, `Promise.any`, logical assignment `||=` `&&=` `??=`, numeric separators `1_000_000`, `WeakRef` |
| ES2022 | Class fields and `#private` members, static blocks, top-level `await` (modules), `.at()`, `Object.hasOwn`, `Error` `cause` |
| ES2023 | Change-array-by-copy: `toSorted`, `toReversed`, `toSpliced`, `with`; `findLast`/`findLastIndex`; hashbang `#!` |
| ES2024 | `Object.groupBy`/`Map.groupBy`, `Promise.withResolvers`, resizable `ArrayBuffer`, regex `/v` flag, `String.prototype.isWellFormed` |
| ES2025 | Iterator helpers (`.map/.filter/.take` on iterators), new `Set` methods (`union`, `intersection`, `difference`, ...), import attributes and JSON modules, `RegExp.escape`, `Promise.try`, `Float16Array`, regex modifiers |

**Interview tip:** "ES6" and "ES2015" are the same thing. After 2015 the editions are named by year.

**Coming later (not yet in a finished edition):** Temporal (a modern date/time API), decorators, explicit resource management (`using`). Some are already shipping in some engines; check browser support (caniuse / MDN) before using them without a polyfill or transpiler.

## 3. The TC39 Process

New features are designed by **TC39** (Technical Committee 39 of Ecma International): browser vendors, companies and invited experts. Every proposal moves through stages.

| Stage | Name | Meaning |
| --- | --- | --- |
| 0 | Strawperson | An idea, not yet formally considered. |
| 1 | Proposal | Committee agrees the problem is worth solving; a champion owns it. |
| 2 | Draft | Syntax and semantics described in spec language; design is expected to change little. |
| 2.7 | Approved in principle | Spec text complete; waiting for tests and implementation feedback (stage added in 2024). |
| 3 | Candidate | Engines implement and ship it (often behind flags first). Only changes for critical issues. |
| 4 | Finished | Two compatible shipping implementations plus tests (test262); included in the next yearly edition. |

**Practical rule:** stage 3 features may work in current browsers but can still change; stage 4 is safe. Proposals live at `github.com/tc39/proposals`.

## 4. Engines and JIT Compilation

An **engine** parses and runs JavaScript. The language is the same; the engine determines speed and which new features are available.

| Engine | Used by | Notes |
| --- | --- | --- |
| **V8** | Chrome, Edge, Opera, Node.js, Deno, Electron | Written in C++ by Google. Ignition (interpreter) + Sparkplug/Maglev/TurboFan (compilers). |
| **SpiderMonkey** | Firefox | The original engine (Mozilla). |
| **JavaScriptCore** (JSC, "Nitro") | Safari, all iOS browsers, Bun | Apple's engine. |

**How a modern engine runs code (simplified)**

```mermaid
flowchart LR
  S["Source code"] --> P["Parser"]
  P --> A["AST"]
  A --> I["Interpreter: bytecode"]
  I -->|"hot code + type feedback"| J["Optimising JIT: machine code"]
  J -->|"assumption broken"| I
```

1. The **parser** turns source text into an abstract syntax tree (AST).
2. The **interpreter** generates bytecode and starts running immediately (fast startup).
3. While running, the engine records **type feedback** ("this `+` always sees two numbers").
4. **Hot** functions are compiled to optimised machine code by the **JIT** (just-in-time) compiler, based on those observations.
5. If an assumption breaks (a string arrives where only numbers were seen), the engine **deoptimises** back to bytecode.

**Takeaway for writing fast code:** keep object shapes and argument types consistent. A function that always receives claims with the same properties in the same order optimises well. Details are in Memory Management & Performance.

**Coming from C#:** .NET also JIT-compiles (IL to machine code, with tiered compilation). The difference is that C# is already type-checked and compiled to IL ahead of time; JavaScript engines must guess types at run time.

## 5. Where JavaScript Runs

| Runtime | Engine | What it adds | Typical use |
| --- | --- | --- | --- |
| **Browser** | V8 / SpiderMonkey / JSC | DOM, `fetch`, `localStorage`, events, Web APIs | UI, SPAs (React, Angular, Vue) |
| **Node.js** | V8 | File system, HTTP server, processes, npm ecosystem | APIs, CLIs, build tools (Vite, ESLint) |
| **Deno** | V8 | Secure by default (permission flags), built-in TypeScript, web-standard APIs | Scripts, servers, edge |
| **Bun** | JavaScriptCore | Very fast startup, bundler, test runner and package manager in one binary | Tooling, servers |
| **Edge runtimes** | V8 isolates | Run close to users with web-standard APIs (`fetch`, `Request`, `Response`) | Cloudflare Workers, Vercel/Netlify Edge functions |

The **language** (ECMAScript) is the same everywhere. What differs is the **host APIs**: `document` exists only in browsers; `fs` and `process` exist only in Node.js-compatible runtimes.

```js
// Works everywhere (language features + widely shared web APIs)
const total = [45000, 120000].reduce((sum, n) => sum + n, 0);
const res = await fetch('https://localhost:7080/api/claims');   // fetch is in browsers and Node 18+

// Browser only
document.querySelector('#total').textContent = total;

// Node only
import { readFile } from 'node:fs/promises';
const text = await readFile('./claims.json', 'utf8');
```

This section targets **current browsers** and **Node.js 24 LTS**.

## 6. How a Web Page Runs JavaScript

### The `<script>` element

```html
<!-- Inline script -->
<script>
  console.log('runs as soon as the parser reaches this line');
</script>

<!-- External classic script: parsing STOPS until it is downloaded and executed -->
<script src="app.js"></script>

<!-- Deferred: downloads in parallel, runs after HTML is parsed, in document order -->
<script src="app.js" defer></script>

<!-- Async: downloads in parallel, runs as soon as it arrives, order NOT guaranteed -->
<script src="analytics.js" async></script>

<!-- Module: deferred by default, strict mode, own scope, can use import/export -->
<script type="module" src="main.js"></script>

<!-- Fallback for very old browsers that don't support modules -->
<script nomodule src="legacy-bundle.js"></script>
```

### Loading strategies compared

| Attribute | Blocks HTML parsing? | Runs when | Order kept? | Use for |
| --- | --- | --- | --- | --- |
| none (in `<head>`) | Yes (download + run) | Immediately | Yes | Almost never now |
| none (end of `<body>`) | Only at the end | After the HTML above it is parsed | Yes | Old-school pattern |
| `defer` | No | After parsing, before `DOMContentLoaded` | Yes | App scripts that need the DOM |
| `async` | No (pauses only to execute) | As soon as downloaded | No | Independent scripts (analytics, ads) |
| `type="module"` | No (deferred by default) | After parsing | Yes | Modern apps; add `async` to run ASAP |

```mermaid
flowchart LR
  H["HTML parsing"] --> D["Script with defer runs"]
  D --> E["DOMContentLoaded event"]
  E --> L["load event: images and CSS done"]
```

**Module scripts differ from classic scripts:**

- Strict mode is on automatically.
- Top-level variables are **module-scoped**, not global (`window.x` is not created).
- `import`/`export` and top-level `await` are allowed.
- Loaded with CORS, so opening `index.html` from `file://` usually fails: use a local dev server.
- Each module runs once, no matter how many times it is imported.

### A minimal page

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Claims</title>
  <script type="module" src="./main.js"></script>
</head>
<body>
  <h1>Claims</h1>
  <p>Total claimed: <span id="total"></span></p>
</body>
</html>
```

```js
// main.js
const claims = [
  { id: 1001, amount: 45000 },
  { id: 1002, amount: 120000 },
  { id: 1003, amount: 30000 },
];
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const total = claims.reduce((sum, c) => sum + c.amount, 0);
document.querySelector('#total').textContent = inr.format(total);   // ₹1,95,000.00
```

The script is in `<head>` but works, because module scripts are deferred until the DOM is parsed.

## 7. JavaScript vs C#

| Topic | C# | JavaScript |
| --- | --- | --- |
| Typing | Static, checked at compile time | Dynamic, checked at run time (TypeScript adds static checks) |
| Type of a variable | Fixed (`int x`) | Any value at any time |
| Compilation | Compiled to IL ahead of time, JIT to machine code | Shipped as source; parsed and JIT-compiled by the engine |
| Numbers | `int`, `long`, `decimal`, `double`, ... | One `number` type (64-bit float) plus `bigint` |
| Money | `decimal` | No decimal type: store paise as integers or use a library |
| Threading | Thread pool, `Task.Run`, locks, real parallelism | One main thread + event loop; Web Workers / worker threads for parallel work |
| Async | `Task<T>`, `async`/`await` | `Promise<T>`, `async`/`await` |
| OOP model | Classes, interfaces, sealed types | Prototypes; `class` is syntax sugar; no interfaces (duck typing) |
| Missing values | `null` (and `Nullable<T>`) | Two: `undefined` (not set) and `null` (set to nothing) |
| Equality | `==` is type-safe | `==` coerces types; use `===` |
| Collections | `List<T>`, `Dictionary<K,V>`, LINQ | `Array`, `Map`, `Set`; eager array methods |
| Access modifiers | `public`, `private`, `protected`, `internal` | `#private` class members, module `export` |
| Overloading | Method overloading by signature | None; last definition wins, check arguments yourself |
| Standard library | Huge BCL | Small; npm for the rest |
| Entry point | `Main` / top-level statements | Top of the script or module |

```js
// C#:  decimal? approved = claim.Approved;  var shown = approved ?? 0m;
const approved = claim.approved ?? 0;   // same idea, but undefined counts as well as null

// C#:  int x = "5";  // compile error
let x = '5' * 2;    // 10: JS coerces the string silently
```

**Mindset shift:** in C# the compiler catches type mistakes; in JavaScript you rely on strict equality, linting, tests and (often) TypeScript.

## 8. How This Section Is Organised

| Part | Pages | What you learn |
| --- | --- | --- |
| **Foundations** | 01 Introduction to JavaScript, 02 Setup & Tools, 03 Variables, Types & Values, 04 Operators & Type Coercion, 05 Control Flow & Loops | Syntax, types, coercion, flow |
| **Functions and scope** | 06 Functions, 07 Scope, Hoisting & the Temporal Dead Zone, 08 Closures | How code is organised and how names resolve |
| **Built-in data** | 09 Strings & Template Literals, 10 Numbers, Math & Dates, 11 Arrays & Array Methods, 12 Objects in Depth, 13 Maps, Sets, WeakMap & WeakSet, 14 JSON & Data Handling, 15 Destructuring, Spread & Rest in Depth | Working with data day to day |
| **Objects and OOP** | 16 The this Keyword, 17 Prototypes & Inheritance, 18 Classes in Depth, 19 Functional Programming in JavaScript, 20 Iterators & Generators, 21 Modules | The object model and code structure |
| **Asynchronous JS** | 22 The Event Loop, 23 Callbacks & Promises, 24 Async/Await, 25 Fetch API & Working with REST APIs, 26 Error Handling | Async code against the Claims API |
| **Browser** | 27 The DOM, 28 Events in Depth, 29 Forms & Validation in the Browser, 30 Browser Storage & APIs, 31 Building a Vanilla JS App | Building UI without a framework |
| **Advanced** | 32 Memory Management & Performance, 33 Proxy, Reflect & Metaprogramming, 34 Security in JavaScript | How things work underneath |
| **Ecosystem** | 35 Node.js Essentials, 36 Tooling: npm, Bundlers & Linting, 37 Testing JavaScript | Server-side JS and the toolchain |
| **Interview prep** | 38 JavaScript Coding Challenges, 39 JavaScript Interview Questions & Practice | Revision and practice |

**Running example:** most pages use the same claims data so you can focus on the language, not the domain.

```js
const claims = [
  { id: 1001, patient: 'Ravi Kumar',  hospital: 'City Care',   amount: 45000,  approved: 40000,  status: 'Settled' },
  { id: 1002, patient: 'Ravi Kumar',  hospital: 'Lifeline',    amount: 120000, approved: null,   status: 'Pending' },
  { id: 1003, patient: 'Sunita Shah', hospital: 'Lifeline',    amount: 30000,  approved: 30000,  status: 'Approved' },
  { id: 1004, patient: 'Sunita Shah', hospital: 'City Care',   amount: 85000,  approved: 0,      status: 'Rejected' },
  { id: 1005, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 250000, approved: 230000, status: 'Settled' },
  { id: 1006, patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 60000,  approved: 60000,  status: 'Settled' },
  { id: 1007, patient: 'Kavya Nair',  hospital: 'City Care',   amount: 15000,  approved: null,   status: 'Pending' },
];
```

Total claimed is ₹6,05,000; the two pending claims (1002 and 1007) total ₹1,35,000. Note claim 1004: `approved: 0` (rejected, nothing paid) is different from `approved: null` (not decided yet). That difference drives several examples about `??` vs `||`.

Async pages use the Claims API from the Web API section at `https://localhost:7080/api/claims`.

**Relation to the React section:** Modern JavaScript for React is a fast tour of the features React uses. This section goes deeper into the same topics and covers the rest of the language.

## 9. Practice

**1. Name the edition.** Which ECMAScript edition introduced each: `??`, `async`/`await`, `toSorted`, arrow functions, `Object.groupBy`?

```js
// ??            -> ES2020
// async/await   -> ES2017
// toSorted      -> ES2023
// arrow funcs   -> ES2015 (ES6)
// Object.groupBy -> ES2024
```

**2. Fix the script tag.** This page throws `Cannot set properties of null` because the element doesn't exist yet. Fix it without moving the tag.

```html
<head>
  <script src="app.js"></script>   <!-- app.js does document.querySelector('#total').textContent = ... -->
</head>
```

```html
<head>
  <script src="app.js" defer></script>          <!-- runs after the HTML is parsed -->
  <!-- or: <script type="module" src="app.js"></script> (modules are deferred) -->
</head>
```

**3. Predict the order.** What does this print?

```js
console.log('A');
setTimeout(() => console.log('B'), 0);
console.log('C');
```

```js
// → A
// → C
// → B   (the timer callback is queued; it runs only after the current script finishes)
```

**4. Runtime check.** Write code that logs `'browser'`, `'node'` or `'unknown'` depending on where it runs.

```js
const where =
  typeof window !== 'undefined' && typeof document !== 'undefined' ? 'browser'
  : typeof process !== 'undefined' && process.versions?.node ? 'node'
  : 'unknown';
console.log(where);
```

**5. Total in rupees.** Using the claims array above, log the total claimed formatted in INR.

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
console.log(inr.format(claims.reduce((sum, c) => sum + c.amount, 0)));   // → ₹6,05,000.00
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- JavaScript is dynamic, single-threaded, event-driven and prototype-based; it is JIT-compiled by the engine at run time.
- ECMAScript is the standard; JavaScript is the implementation. ES2015 (ES6) was the big modernisation; since then there is one edition per year.
- Features go through TC39 stages 0 to 4; stage 4 means finished and safe.
- Main engines: V8 (Chrome, Edge, Node, Deno), SpiderMonkey (Firefox), JavaScriptCore (Safari, Bun).
- The language is the same everywhere; host APIs differ (DOM in browsers, `fs`/`process` in Node).
- Use `defer` or `type="module"` for app scripts; `async` only for independent scripts.
- Module scripts are strict, deferred, module-scoped and need a server (not `file://`).
- Coming from C#: no compile-time types, one `number` type, two empty values (`null`, `undefined`), `==` coerces, one main thread.

**Cheat sheet**

```js
// Script loading (in HTML)
// <script src="app.js" defer></script>         after parse, in order
// <script src="x.js" async></script>           ASAP, any order
// <script type="module" src="main.js"></script> deferred, strict, import/export

// Edition landmarks
// ES5 2009: strict mode, JSON, map/filter/reduce
// ES2015:   let/const, arrows, classes, modules, promises, destructuring
// ES2017:   async/await          ES2020: ?. ?? BigInt globalThis
// ES2022:   #private, top-level await, .at()
// ES2023:   toSorted/with        ES2024: Object.groupBy
// ES2025:   iterator helpers, Set methods, JSON modules

// Detect environment
const isBrowser = typeof window !== 'undefined';
const isNode = typeof process !== 'undefined' && !!process.versions?.node;

// Money formatting used across the section
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
inr.format(605000);   // '₹6,05,000.00'
```

**Checklist**

- [ ] Describe JavaScript in one sentence using dynamic, single-threaded, event-driven, prototype-based
- [ ] Explain ECMAScript vs JavaScript
- [ ] Name five ES2015 features and one feature from each of ES2020 to ES2025
- [ ] List the TC39 stages and what stage 3 and 4 mean
- [ ] Name the three main engines and where each is used
- [ ] Explain what JIT compilation and deoptimisation are
- [ ] Compare `defer`, `async` and `type="module"`
- [ ] List five differences between JavaScript and C#

**Interview questions (short answers)**

1. **What is JavaScript?** A dynamic, single-threaded, event-driven, prototype-based language standardised as ECMAScript, running in browsers, servers and edge runtimes.
2. **ECMAScript vs JavaScript?** ECMAScript is the specification (ECMA-262); JavaScript is the most common implementation of it.
3. **What is ES6?** The 2015 edition (ES2015), which added `let`/`const`, arrows, classes, modules, promises, destructuring and more.
4. **What is TC39?** The Ecma committee that evolves the language through a staged proposal process (0 to 4).
5. **What does stage 3 mean?** The design is complete and engines are implementing it; only critical changes are expected.
6. **Is JavaScript interpreted or compiled?** Both: engines interpret bytecode first and JIT-compile hot code to machine code.
7. **What is V8?** Google's JavaScript engine, used in Chrome, Edge, Node.js and Deno.
8. **If JS is single-threaded, how does it do async work?** The host (browser/Node) does I/O and timers in the background and queues callbacks; the event loop runs them when the call stack is empty.
9. **`defer` vs `async`?** Both download in parallel. `defer` runs after parsing in document order; `async` runs as soon as downloaded, in any order.
10. **What is special about `type="module"` scripts?** Deferred by default, strict mode, module scope, `import`/`export`, top-level `await`, CORS loading.
11. **Is JavaScript related to Java?** No; the name was marketing. Different languages with different designs.
12. **Name a few runtimes besides the browser.** Node.js, Deno, Bun and edge runtimes like Cloudflare Workers.
13. **Is JavaScript object-oriented?** Yes, through prototypes rather than classes; `class` syntax sits on top of prototypes. It also supports functional style.
14. **Biggest differences from C#?** Dynamic typing, one number type, `null` and `undefined`, coercing `==`, single thread with an event loop, prototypes instead of classes.
