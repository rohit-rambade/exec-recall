# Modules

Modules split code into files with their own scope and explicit imports and exports. This page covers ES module syntax, live bindings, tree shaking, dynamic `import()`, top-level `await`, modules in the browser with import maps, CommonJS vs ESM in Node.js, circular dependencies, and how to organise a small claims app into modules.

## 1. Why Modules

Before modules, every `<script>` shared one global scope:

```html
<script src="format.js"></script>   <!-- defines global function formatInr -->
<script src="claims.js"></script>   <!-- uses formatInr; breaks if the order changes -->
<script src="vendor.js"></script>   <!-- also defines formatInr? silently overwrites it -->
```

Problems: name collisions, hidden dependencies (script order matters), no encapsulation, everything loaded up front. Workarounds were IIFEs and the "revealing module pattern" (closures returning a public object), then CommonJS in Node and AMD in browsers.

**ES modules (ESM, ES2015)** are the standard solution, now supported natively in all browsers and Node.js:

| Benefit | How |
| --- | --- |
| Encapsulation | Top-level declarations are private to the file unless exported |
| Explicit dependencies | `import` lists what a file needs; tools can build a dependency graph |
| No global pollution | Nothing leaks to `window` |
| Load once | Each module is evaluated once and cached; every importer shares the same instance |
| Static analysis | Bundlers can tree-shake unused exports; IDEs can rename safely |
| Lazy loading | `import()` loads code on demand |

**Coming from C#**: a module is like a file-scoped namespace where only `export`ed members are visible outside (roughly `public`, with non-exported = `private` to the file). `import` is like a `using` that names exactly the members you use, and module paths are resolved per file, not per assembly.

## 2. ES Module Syntax

**Named exports** (many per file):

```js
// format.js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function formatInr(amount) {         // export a declaration
  return inr.format(amount);
}
export const STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);

function pad(id) { return String(id).padStart(6, '0'); }   // private: not exported
const formatId = id => `CLM-${pad(id)}`;

export { formatId, pad as padId };          // export list, with renaming
```

**Default export** (at most one per file):

```js
// ClaimService.js
export default class ClaimService {
  constructor(baseUrl = 'https://localhost:7080/api/claims') { this.baseUrl = baseUrl; }
  async getAll() { return (await fetch(this.baseUrl)).json(); }
}
// Also valid: export default function () {}, export default 42, export default { ... }
```

**Importing**

```js
import ClaimService from './ClaimService.js';                    // default: any local name
import { formatInr, STATUSES } from './format.js';               // named: exact names
import { formatInr as inr, padId } from './format.js';           // rename on import
import * as format from './format.js';                           // namespace object
format.formatId(1002);                                           // → 'CLM-001002'
import './polyfills.js';                                         // side effects only, no bindings
import data from './claims.json' with { type: 'json' };         // import attributes (ES2025)
```

Default and named imports can be combined in one statement: `import ClaimService, { helper } from './ClaimService.js'` (when the module has both). The namespace object is read-only (you cannot add, change or delete its properties) and has a `null` prototype; its properties are live bindings (section 4).

**Re-exports** (used to build "barrel" files):

```js
// claims/index.js
export { formatInr, formatId } from './format.js';    // re-export selected names
export * from './api.js';                             // re-export all named exports (not the default)
export * as validation from './validation.js';        // re-export as a namespace (ES2020)
export { default as ClaimService } from './ClaimService.js';   // re-export a default as named
export { default } from './ClaimList.js';             // re-export a default as default
```

**Rules**

- `import` and `export` declarations must be at the **top level** of a module (not inside `if` or functions). Use `import()` for conditional loading.
- Imports are **hoisted**: they are processed before any code in the module runs, wherever they appear in the file.
- Import specifiers must be string literals (no variables, no template strings).
- In browsers and Node ESM, relative imports need the **file extension** (`'./format.js'`). Bundlers (Vite, webpack) usually let you omit it.
- Imported bindings are **read-only**: `formatInr = null` throws `TypeError: Assignment to constant variable.` (You can still mutate an imported object's properties.)

**Named vs default**

| | Named export | Default export |
| --- | --- | --- |
| Per module | Many | One |
| Import name | Must match (or use `as`) | Any name |
| Rename refactoring | IDE tracks it | Names drift between files |
| Auto-import / tree shaking | Excellent | Fine, but harder for tooling with `export default { ...object }` |
| Typical use | Utilities, constants, most code | One main class/component per file, `React.lazy` targets |

Many teams prefer **named exports everywhere** for consistency and discoverability.

## 3. Module Scope and Strict Mode by Default

```js
// counter.js
let count = 0;                         // module scope: invisible to other files and to window
var legacy = 1;                        // also module-scoped: does NOT become window.legacy
export function next() { return ++count; }

console.log(this);                     // → undefined (top-level this in a module)
```

Every ES module:

- Runs in **strict mode** automatically (no `'use strict'` needed): assigning to undeclared variables throws, `this` in plain functions is `undefined`.
- Has its own top-level scope.
- Is **evaluated once**, the first time it is imported. Later imports get the same instance, so module-level state is effectively a **singleton**:

```js
// a.js
import { next } from './counter.js';
next(); next();
// b.js
import { next } from './counter.js';
console.log(next());   // → 3 if a.js was evaluated first (shared state)
```

- Has `import.meta`, with metadata such as `import.meta.url` (the module's URL) and, in Node 20.11+, `import.meta.dirname` and `import.meta.filename`; `import.meta.resolve(specifier)` resolves a path.

## 4. Live Bindings

ES module imports are **live bindings**, not copies: an importer always sees the exporter's current value.

```js
// session.js
export let currentUser = null;
export function login(name) { currentUser = name; }
```

```js
// app.js
import { currentUser, login } from './session.js';
console.log(currentUser);   // → null
login('rohit');
console.log(currentUser);   // → 'rohit'   (live: updated by the exporting module)
// currentUser = 'x';       // TypeError: Assignment to constant variable. (read-only for importers)
```

CommonJS (section 9) is different: `require` returns the `module.exports` object, and destructured values are **copies taken at that moment**:

```js
// session.cjs
let currentUser = null;
module.exports = { currentUser, login(name) { currentUser = name; } };
// app.cjs
const { currentUser, login } = require('./session.cjs');
login('rohit');
console.log(currentUser);   // → null (a copy; it never updates)
```

Only the exporting module can reassign an export. If you want consumers to change state, export a function (`login`), as above.

## 5. Static Structure and Tree Shaking

Because `import`/`export` are static (top level, literal specifiers, fixed names), tools know the full dependency graph **without running the code**. This enables:

- **Tree shaking**: the bundler drops exports nobody imports.
- Early errors: importing a name that isn't exported fails when the module graph is linked (`SyntaxError: The requested module './format.js' does not provide an export named 'formatINR'`).
- Accurate IDE navigation, rename and auto-import.

```js
// utils.js
export const formatInr = n => inr.format(n);
export const heavyChartHelper = () => { /* 40 KB of code */ };

// app.js
import { formatInr } from './utils.js';   // production bundle excludes heavyChartHelper
```

**What defeats tree shaking**

| Pattern | Why |
| --- | --- |
| `import * as utils` then `utils[name]` dynamically | Bundler cannot know which names are used |
| `export default { a, b, c }` (an object) | The object is one value; unused properties usually stay |
| Top-level side effects (`window.x = ...`, polyfills) | The bundler must keep the module |
| CommonJS (`require`, `module.exports`) | Dynamic; hard to analyse |
| Missing `"sideEffects": false` in a library's `package.json` | Bundler keeps modules "just in case" |

Bundlers: **Vite** (Rollup/Rolldown for production), **webpack**, **esbuild**, **Rspack** (see Tooling: npm, Bundlers & Linting).

## 6. Dynamic `import()` for Code Splitting

`import(specifier)` is a function-like expression that returns a **promise** of the module namespace. It can appear anywhere, with computed specifiers, and bundlers split the imported module into a separate chunk loaded on demand.

```js
// Load the heavy reports module only when the user opens Reports
document.querySelector('#reports-btn').addEventListener('click', async () => {
  const { renderReport } = await import('./reports.js');      // separate chunk, fetched now
  renderReport(document.querySelector('#main'));
});

// Default export comes back as .default
const { default: ClaimService } = await import('./ClaimService.js');

// Conditional / computed loading
const locale = navigator.language.startsWith('hi') ? 'hi' : 'en';
const messages = await import(`./i18n/${locale}.js`);   // bundlers handle simple template patterns

// Feature detection with a fallback
const dateLib = 'Temporal' in globalThis ? null : await import('./date-fallback.js');
```

| | Static `import` | Dynamic `import()` |
| --- | --- | --- |
| Position | Top level only | Anywhere (functions, `if`, handlers) |
| Specifier | String literal | Any expression |
| Timing | Before the module runs | When the expression executes |
| Returns | Bindings | Promise of the namespace object |
| Tree shaking | Precise | Whole module (chunk) loaded |
| Use for | Normal dependencies | Routes, rarely used features, heavy libraries, conditional polyfills |

React's `lazy(() => import('./ClaimDetails.jsx'))` and route-based splitting in frameworks use this. `import()` also works in classic scripts and CommonJS files, which makes it the bridge for loading ESM from CommonJS.

## 7. Top-Level `await` (ES2022)

In ES modules you can use `await` at the top level, outside any async function.

```js
// config.js
const res = await fetch('/config.json');
export const config = await res.json();      // importers wait until this resolves

// app.js
import { config } from './config.js';         // config is ready here
console.log(config.apiBaseUrl);
```

```js
// Conditional dependency with fallback
let formatter;
try {
  formatter = (await import('./fancy-format.js')).default;
} catch {
  formatter = (await import('./basic-format.js')).default;
}
export default formatter;
```

**Caveats**

- Only in **modules** (not classic scripts, not CommonJS).
- A module with top-level `await` **blocks the evaluation of every module that imports it** (siblings that don't depend on it can still load). A slow fetch in a shared module delays app start-up.
- Modules using top-level `await` cannot be loaded with `require()` in Node (`ERR_REQUIRE_ASYNC_MODULE`).
- Use it for configuration, one-time initialisation, and scripts; avoid it in widely shared library modules.

## 8. Modules in the Browser and Import Maps

```html
<!-- Module script: deferred by default, strict mode, own scope, CORS-fetched -->
<script type="module" src="/js/main.js"></script>

<!-- Inline module -->
<script type="module">
  import { formatInr } from '/js/format.js';
  document.querySelector('#total').textContent = formatInr(605000);
</script>

<!-- Fallback for very old browsers that don't understand modules -->
<script nomodule src="/js/legacy-bundle.js"></script>
```

| | Classic `<script>` | `<script type="module">` |
| --- | --- | --- |
| Scope | Global | Module scope |
| Strict mode | Opt-in | Always |
| Loading | Blocks parsing unless `defer`/`async` | Deferred by default (`async` allowed) |
| Runs | Every time included | Once per URL, even if included twice |
| Cross-origin | Loads without CORS | Requires CORS headers |
| `file://` URLs | Work | Blocked: serve via a local server (e.g. `npx serve`, Vite) |
| Top-level `this` | `window` | `undefined` |

**Bare specifiers** like `import { format } from 'date-fns'` do not work in browsers by themselves: the browser only understands URLs and relative paths. Bundlers resolve them from `node_modules`. Without a bundler, use an **import map** (supported in all current browsers):

```html
<script type="importmap">
{
  "imports": {
    "date-fns": "https://cdn.jsdelivr.net/npm/date-fns@3.6.0/+esm",
    "@app/": "/js/"
  }
}
</script>
<script type="module">
  import { format } from 'date-fns';            // mapped to the CDN URL
  import { formatInr } from '@app/format.js';   // mapped to /js/format.js
  console.log(format(new Date(2026, 2, 15), 'dd MMM yyyy'), formatInr(15000));
  // → 15 Mar 2026 ₹15,000.00
</script>
```

The import map must appear **before** any module script that relies on it. `<link rel="modulepreload" href="/js/api.js">` tells the browser to fetch a module (and parse it) early to avoid request waterfalls in unbundled apps.

## 9. CommonJS vs ES Modules

**CommonJS (CJS)** is Node's original module system, still common in older packages and configs.

```js
// format.cjs
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
function formatInr(n) { return inr.format(n); }
module.exports = { formatInr };        // or: exports.formatInr = formatInr;

// app.cjs
const { formatInr } = require('./format.cjs');
const path = require('node:path');
console.log(formatInr(45000), __dirname);
```

Common mistake: `exports = { formatInr }` does nothing useful, because it rebinds the local `exports` variable instead of changing `module.exports`. Use `module.exports = ...` or `exports.name = ...`.

| | CommonJS | ES Modules |
| --- | --- | --- |
| Syntax | `require()`, `module.exports` | `import`, `export` |
| Loading | Synchronous | Asynchronous (graph linked before execution) |
| Structure | Dynamic: `require` anywhere, computed paths | Static declarations (+ `import()` for dynamic) |
| Bindings | Copies of values at `require` time | Live, read-only bindings |
| Tree shaking | Poor | Good |
| Top-level `await` | No | Yes |
| Strict mode | Opt-in | Always |
| Top-level `this` | `module.exports` | `undefined` |
| `__dirname`, `__filename`, `require` | Available | Not available; use `import.meta.dirname`/`filename` (Node 20.11+) or `import.meta.url` |
| File extension in imports | Optional | Required in Node (`'./format.js'`) |
| JSON | `require('./data.json')` | `import data from './data.json' with { type: 'json' }` |
| Browser support | None natively (bundlers only) | Native |
| Status | Legacy but widespread | The standard; use for new code |

## 10. Interop in Node.js

**How Node decides the module type**

| File | Treated as |
| --- | --- |
| `.mjs` | Always ESM |
| `.cjs` | Always CommonJS |
| `.js` with nearest `package.json` `"type": "module"` | ESM |
| `.js` with `"type": "commonjs"` | CommonJS |
| `.js` with no `"type"` field | CommonJS, but recent Node versions (22.7+) detect ESM syntax and load such files as ESM; be explicit instead of relying on it |

```json
{
  "name": "claims-tools",
  "type": "module",
  "exports": {
    ".": { "import": "./dist/index.js", "require": "./dist/index.cjs" }
  }
}
```

The `"exports"` field defines a package's public entry points (and can provide separate ESM and CJS builds: "dual packages").

**ESM importing CommonJS**: works. The CJS `module.exports` becomes the **default** import; Node also tries to detect named exports statically.

```js
// app.mjs
import pkg from 'some-cjs-package';           // always works (module.exports)
import { helper } from 'some-cjs-package';    // works if Node can detect it
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);   // use require inside ESM when needed
const legacy = require('./legacy.cjs');
```

**CommonJS loading ESM**:

```js
// app.cjs
// Always works (async):
const { formatInr } = await import('./format.mjs');   // inside an async function in CJS

// require(esm): synchronous require of ES modules is supported without a flag in
// recent Node (22.12+, and Node 24 LTS), as long as the ES module graph has no top-level await.
const { formatInr: f } = require('./format.mjs');     // check your Node version's docs
```

`require(esm)` was experimental in earlier releases and its details (warnings, default-export handling) changed between versions, so verify behaviour against the Node.js docs for the version you deploy. If you must support older Node versions, use `import()` from CJS.

**Recommendation for new Node projects**: `"type": "module"`, `node:` prefixes for built-ins (`import fs from 'node:fs/promises'`), explicit `.js` extensions, and `.cjs` only for tools that still demand CommonJS config files.

## 11. Circular Dependencies

A cycle happens when module A imports B and B (directly or indirectly) imports A. ESM handles cycles without crashing the loader, but a module may run **before** the other has initialised its exports.

```js
// claims.js
import { formatClaim } from './format.js';
export const DEFAULT_STATUS = 'Pending';
export function describe(c) { return formatClaim(c); }

// format.js
import { DEFAULT_STATUS } from './claims.js';
console.log(DEFAULT_STATUS);   // ReferenceError: Cannot access 'DEFAULT_STATUS' before initialization
export function formatClaim(c) { return `${c.id} ${c.status ?? DEFAULT_STATUS}`; }
```

If the entry point imports `claims.js` first, the loader evaluates its dependency `format.js` first. At that moment `claims.js` has not run, so `DEFAULT_STATUS` is still in the TDZ. Using it **inside a function** that is called later is fine; using it at the **top level** fails.

In CommonJS, the same cycle gives a **partially filled** `module.exports` (often `{}`), so values come back `undefined` instead of throwing.

**Fixes**

1. Move shared code into a third module both can import (`constants.js`), breaking the cycle. This is usually the right answer.
2. Access the imported value lazily (inside functions), not at module top level.
3. Use function declarations (hoisted) rather than `const` arrow functions for exports used across a cycle.
4. Detect cycles with tooling: `eslint-plugin-import`'s `import/no-cycle`, `madge --circular src/`.

```mermaid
flowchart LR
  A["claims.js"] --> C["constants.js"]
  B["format.js"] --> C
  A --> B
```

## 12. Organising a Project into Modules

A small vanilla claims app (see Building a Vanilla JS App):

```text
src/
  main.js          entry: wires UI events, imports the others
  api.js           all HTTP calls to the Claims API
  format.js        pure formatting helpers
  claims.js        pure business rules over claim data
  constants.js     shared constants (no imports: avoids cycles)
index.html
```

```js
// constants.js
export const API_BASE = 'https://localhost:7080/api/claims';
export const STATUSES = Object.freeze(['Pending', 'Approved', 'Rejected', 'Settled']);
```

```js
// api.js: the only module that talks to the network
import { API_BASE } from './constants.js';

async function request(path = '', options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  if (!res.ok) throw new Error(`${options.method ?? 'GET'} ${path || '/'} failed: ${res.status}`);
  return res.status === 204 ? null : res.json();
}

export const getClaims    = ()          => request();
export const getClaim     = id          => request(`/${id}`);
export const createClaim  = claim       => request('', { method: 'POST', body: JSON.stringify(claim) });
export const approveClaim = (id, amount) =>
  request(`/${id}/approve`, { method: 'POST', body: JSON.stringify({ amount }) });
```

```js
// format.js: pure, no DOM, no network
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export const formatInr = amount => inr.format(amount);
export const formatId  = id => `CLM-${id}`;
export const statusLabel = status => ({ Pending: 'Awaiting review', Approved: 'Approved',
  Rejected: 'Rejected', Settled: 'Paid' })[status] ?? status;
```

```js
// claims.js: pure business rules
export const pending = list => list.filter(c => c.status === 'Pending');
export const total   = list => list.reduce((sum, c) => sum + c.amount, 0);
export function canApprove(claim, amount) {
  return claim.status === 'Pending' && amount > 0 && amount <= claim.amount;
}
```

```js
// main.js: the impure shell
import { getClaims, approveClaim } from './api.js';
import { formatInr, formatId } from './format.js';
import { pending, total, canApprove } from './claims.js';

const claims = await getClaims();                   // top-level await (module)
document.querySelector('#pending-total').textContent = formatInr(total(pending(claims)));
// with the sample data → '₹1,35,000.00'

document.querySelector('#claims').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-approve]');
  if (!btn) return;
  const claim = claims.find(c => c.id === Number(btn.dataset.approve));
  const amount = claim.amount;
  if (!canApprove(claim, amount)) return;
  await approveClaim(claim.id, amount);
  btn.textContent = `${formatId(claim.id)} approved`;
});
```

```html
<script type="module" src="/src/main.js"></script>
```

**Guidelines**

- One responsibility per module; name files after what they export.
- Keep pure modules (format, rules) free of DOM and network code so they are trivially testable (see Testing JavaScript).
- Dependencies should point one way: `main → api/claims/format → constants`. Lower layers never import higher ones.
- Prefer named exports; use barrels (`index.js`) sparingly, because large barrels can slow builds and hide cycles.
- Avoid module-level mutable state unless you deliberately want a singleton.

## 13. Practice

**1. Fix the imports.** What is wrong?

```js
// format.js
export default function formatInr(n) { /* ... */ }
export const formatId = id => `CLM-${id}`;

// app.js
import { formatInr } from './format';
import formatId from './format.js';
```

```js
// formatInr is the default export, formatId is named; and the browser/Node need the extension.
import formatInr, { formatId } from './format.js';
```

**2. Lazy load.** Load `./export-csv.js` (default export `exportCsv(claims)`) only when the Export button is clicked.

```js
document.querySelector('#export').addEventListener('click', async () => {
  const { default: exportCsv } = await import('./export-csv.js');
  exportCsv(claims);
});
```

**3. Live binding.** Predict the output.

```js
// counter.js
export let count = 0;
export const increment = () => { count++; };

// main.js
import { count, increment } from './counter.js';
import * as counter from './counter.js';
increment(); increment();
console.log(count, counter.count);
```

```text
2 2
```

Both the named import and the namespace property are live bindings to the same variable.

**4. Convert CommonJS to ESM.**

```js
// Before (CJS)
const fs = require('fs');
const { total } = require('./claims');
module.exports = function report(path) {
  const data = JSON.parse(fs.readFileSync(path, 'utf8'));
  return total(data);
};
```

```js
// After (ESM, "type": "module")
import fs from 'node:fs';
import { total } from './claims.js';
export default function report(path) {
  const data = JSON.parse(fs.readFileSync(path, 'utf8'));
  return total(data);
}
```

**5. Break a cycle.** `api.js` imports `BASE_URL` from `main.js`, and `main.js` imports `getClaims` from `api.js`. Fix it.

```js
// constants.js
export const BASE_URL = 'https://localhost:7080/api/claims';
// api.js
import { BASE_URL } from './constants.js';
// main.js
import { getClaims } from './api.js';
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Each ES module has its own scope, runs in strict mode, and is evaluated once (a shared singleton).
- Named exports: many, imported by exact name; default export: one, imported under any name.
- `import`/`export` are static and hoisted, which enables tree shaking and early errors; `import()` is dynamic and returns a promise.
- Imports are live, read-only bindings; CommonJS `require` gives copies of values.
- Top-level `await` (ES2022) works only in modules and delays every importer.
- Browsers need `type="module"`, a server (not `file://`), file extensions, and import maps or a bundler for bare specifiers.
- Node: `.mjs` = ESM, `.cjs` = CJS, `.js` follows `"type"` in `package.json`; `require(esm)` works in recent Node (22.12+/24) for modules without top-level `await`.
- Circular imports can hit the TDZ; move shared code into a separate module.
- Keep pure modules separate from DOM and network modules, and keep dependencies one-directional.

**Cheat sheet**

```js
export const a = 1;                       // named
export function f() {}
export { a as alias, f };                 // list / rename
export default class X {}                 // default
export * from './m.js';                   // re-export all named
export * as ns from './m.js';             // re-export namespace
export { default as X } from './x.js';    // re-export default as named

import X, { a, f as g } from './m.js';    // default + named + rename
import * as m from './m.js';              // namespace
import './side-effect.js';                // side effects only
import data from './d.json' with { type: 'json' };   // ES2025 import attributes
const { default: Lazy } = await import('./lazy.js'); // dynamic + top-level await
import.meta.url;                          // module URL

// CommonJS
const x = require('./x.cjs');
module.exports = { a };
```

**Checklist**

- [ ] Write named and default exports and import them, including renames and namespaces
- [ ] Create a barrel file with re-exports
- [ ] Explain live bindings and show how CommonJS differs
- [ ] Explain why static imports enable tree shaking and what defeats it
- [ ] Use `import()` to lazy-load a feature
- [ ] Use top-level `await` and explain its cost
- [ ] Load modules in a browser with `type="module"` and an import map
- [ ] Configure a Node project with `"type": "module"` and explain `.mjs`/`.cjs`
- [ ] Diagnose and break a circular dependency
- [ ] Split a claims app into `api.js`, `format.js`, `claims.js` and `main.js`

**Interview questions (short answers)**

1. **Why use modules?** Encapsulation, explicit dependencies, no global collisions, reuse, tree shaking and lazy loading.
2. **Named vs default exports?** Named: many per module, imported by exact name; default: one per module, imported under any name.
3. **What are live bindings?** Imports reference the exporter's variable, so they see later updates; importers cannot reassign them.
4. **CommonJS vs ESM?** CJS uses synchronous, dynamic `require`/`module.exports` with copied values; ESM uses static `import`/`export`, async loading, live bindings, strict mode and supports tree shaking and top-level `await`.
5. **What is tree shaking?** Removing unused exports from a bundle, possible because ESM structure is static.
6. **What does `import()` return?** A promise for the module namespace object; used for code splitting and conditional loading.
7. **What is top-level `await`?** Using `await` at module top level (ES2022); importers wait for the module to finish.
8. **Are modules strict mode?** Yes, always.
9. **What is an import map?** A JSON `<script type="importmap">` that maps bare specifiers like `'date-fns'` to URLs in the browser.
10. **How does Node decide if a `.js` file is ESM?** The nearest `package.json` `"type"` field (`"module"` = ESM); `.mjs`/`.cjs` override it.
11. **Can CommonJS load an ES module?** Yes with `import()` always, and with `require()` in recent Node (22.12+/24) if the module has no top-level `await`.
12. **What happens with circular imports?** A module may run before the other's exports are initialised: TDZ `ReferenceError` in ESM, `undefined`/partial exports in CJS.
13. **How many times does a module's code run?** Once; the instance is cached and shared by all importers.
14. **Why doesn't `<script type="module">` work from `file://`?** Module scripts are fetched with CORS, which `file://` URLs don't support; serve the files over HTTP.
15. **What replaces `__dirname` in ESM?** `import.meta.dirname` (Node 20.11+) or `fileURLToPath(new URL('.', import.meta.url))`.
