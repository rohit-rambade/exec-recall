# Setup & Tools

Everything you need to write, run and debug JavaScript: browser DevTools, the `console` API, Node.js 24 LTS and npm, the Node REPL, VS Code with ESLint, Prettier and the debugger, strict mode, a minimal project and online playgrounds.

## 1. Browser DevTools

Open with **F12** or **Ctrl+Shift+I** (Cmd+Option+I on Mac). Chrome and Edge share the same DevTools (both are Chromium); Firefox and Safari have equivalents.

| Panel | What it is for | Typical task |
| --- | --- | --- |
| **Console** | Run JS against the current page; see logs and errors | Try an expression, inspect an object, read an error stack |
| **Elements** | Live DOM and CSS | Check that your script added the right element and class |
| **Sources** | Files, breakpoints, step debugging | Pause inside a function and inspect variables |
| **Network** | Every HTTP request with headers, body, timing | Check the `POST /api/claims` payload and the response status |
| **Performance** | Record a timeline of scripting, rendering, painting | Find a long task freezing the UI |
| **Memory** | Heap snapshots | Find a memory leak (detached DOM nodes) |
| **Application** | `localStorage`, `sessionStorage`, IndexedDB, cookies, service workers | Clear a saved token, inspect cached data |

### Console tricks

```js
$0                         // the element currently selected in Elements
$('#total')                // like document.querySelector (Console only)
$$('tr')                   // like querySelectorAll, but returns a real array
copy(claims)               // copies a value to the clipboard as JSON
monitorEvents(window, 'click')   // log events (Chrome)
```

Press **Up** to recall previous commands. Expressions are evaluated eagerly as you type (preview shown in grey). Top-level `await` works in the Console: `await fetch('/api/claims').then(r => r.json())`.

### Sources: the debugger

1. Open **Sources**, find your file (Ctrl+P to search by name).
2. Click a line number to set a **breakpoint**.
3. Trigger the code. Execution pauses on that line.
4. Inspect **Scope** (local, closure, module, global variables), the **Call Stack**, and hover over variables.
5. Step with the toolbar: **F8** resume, **F10** step over, **F11** step into, **Shift+F11** step out.

**Other breakpoint types**

| Type | How | When useful |
| --- | --- | --- |
| Line | Click the line number | Normal case |
| Conditional | Right-click line number > Add conditional breakpoint: `claim.id === 1004` | Pause only for one item in a loop |
| Logpoint | Right-click > Add logpoint: `'amount', claim.amount` | Log without editing code |
| `debugger;` statement | Write `debugger;` in code | Pauses when DevTools is open |
| DOM breakpoint | Elements > right-click node > Break on > subtree modifications | "Who changed this element?" |
| XHR/fetch | Sources > XHR/fetch Breakpoints > URL contains `api/claims` | Pause when a request is sent |
| Event listener | Sources > Event Listener Breakpoints > Mouse > click | Find which handler runs |
| Exceptions | Pause on uncaught / caught exceptions toggle | Stop exactly where an error is thrown |

```js
function approve(claim, amount) {
  if (amount > claim.amount) {
    debugger;                    // pauses here while DevTools is open
    throw new Error('Approved amount exceeds claimed amount');
  }
  return { ...claim, approved: amount, status: 'Approved' };
}
```

Remove `debugger;` before committing (ESLint's `no-debugger` rule catches it).

### Network, Performance, Application

- **Network:** filter by `Fetch/XHR`; click a request to see Headers, Payload, Preview, Response and Timing. "Preserve log" keeps requests across reloads; "Disable cache" avoids stale files. Throttling simulates slow 3G. Right-click > Copy as fetch / cURL to reproduce a call.
- **Performance:** click Record, do the slow action, Stop. Long yellow blocks are scripting; red corners mark long tasks (over 50 ms). The bottom-up tab shows which function took the time.
- **Application:** view and edit storage per origin; "Clear site data" resets everything for the page.

## 2. The `console` API

The `console` object is available in browsers and Node.js.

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

### log, info, warn, error, debug

```js
console.log('Claims loaded:', claims.length);   // → Claims loaded: 7
console.info('info');      // same as log in most consoles (blue "i" in some)
console.warn('Pending claims need review');     // yellow, with a stack in browsers
console.error('Failed to load claims');         // red; goes to stderr in Node
console.debug('verbose detail');                // hidden unless "Verbose" level is on

// Pass objects as separate arguments, not concatenated
console.log('claim ' + claims[0]);   // → claim [object Object]   (useless)
console.log('claim', claims[0]);     // → claim {id: 1001, patient: 'Ravi Kumar', ...}

// Wrap in braces to log names and values together
const total = 605000, pending = 135000;
console.log({ total, pending });     // → { total: 605000, pending: 135000 }
```

**Live object gotcha (browsers):** the console shows a reference. If you expand a logged object after it changed, you see the **new** values. Log a snapshot when it matters: `console.log(structuredClone(claim))` or `JSON.stringify(claim)`.

### console.table

```js
console.table(claims, ['id', 'patient', 'amount', 'status']);
```

```text
┌─────────┬──────┬───────────────┬────────┬────────────┐
│ (index) │ id   │ patient       │ amount │ status     │
├─────────┼──────┼───────────────┼────────┼────────────┤
│ 0       │ 1001 │ 'Ravi Kumar'  │ 45000  │ 'Settled'  │
│ 1       │ 1002 │ 'Ravi Kumar'  │ 120000 │ 'Pending'  │
│ 2       │ 1003 │ 'Sunita Shah' │ 30000  │ 'Approved' │
│ 3       │ 1004 │ 'Sunita Shah' │ 85000  │ 'Rejected' │
│ 4       │ 1005 │ 'Arjun Mehta' │ 250000 │ 'Settled'  │
│ 5       │ 1006 │ 'Arjun Mehta' │ 60000  │ 'Settled'  │
│ 6       │ 1007 │ 'Kavya Nair'  │ 15000  │ 'Pending'  │
└─────────┴──────┴───────────────┴────────┴────────────┘
```

The second argument picks columns. In browsers the table is sortable by clicking a header.

### group, time, count, assert, dir, trace

```js
console.group('Pending claims');
for (const c of claims.filter(c => c.status === 'Pending')) {
  console.log(c.id, c.patient);
}
console.groupEnd();
```

```text
Pending claims
  1002 Ravi Kumar
  1007 Kavya Nair
```

`console.groupCollapsed()` starts the group collapsed (browsers).

```js
console.time('sum');
const sum = claims.reduce((s, c) => s + c.amount, 0);
console.timeEnd('sum');                 // → sum: 0.042ms   (time varies)
// console.timeLog('sum') prints an intermediate time without stopping

for (const c of claims) console.count(c.hospital);
// → City Care: 1
// → Lifeline: 1
// → Lifeline: 2   ... counts per label

console.assert(sum === 605000, 'total mismatch');   // prints nothing: assertion holds
console.assert(sum === 600000, 'total mismatch');   // → Assertion failed: total mismatch

console.dir(document.body);     // browsers: shows the element as a JS object (properties), not HTML
console.dir(claims[0], { depth: 0 });   // Node: control nesting depth

function approve() { console.trace('approve called'); }
approve();
// → Trace: approve called
//       at approve (...)
//       at ...  (the call stack)
```

| Method | Purpose |
| --- | --- |
| `log`/`info`/`warn`/`error`/`debug` | Messages at different levels |
| `table(data, columns?)` | Arrays of objects as a table |
| `group`/`groupCollapsed`/`groupEnd` | Indent related messages |
| `time`/`timeLog`/`timeEnd` | Measure elapsed time by label |
| `count`/`countReset` | Count calls by label |
| `assert(cond, ...msg)` | Log an error only if `cond` is falsy (does not throw) |
| `dir(obj, options?)` | Object property view (DOM nodes as objects; Node depth control) |
| `trace(...msg)` | Print the current call stack |
| `clear()` | Clear the console |

**Format specifiers:** `console.log('%s has %d claims', 'Ravi', 2)` and `%o` (object), `%c` (CSS in browsers): `console.log('%cWarning', 'color: red; font-weight: bold')`.

## 3. Installing Node.js 24 LTS

Node.js runs JavaScript outside the browser. Use the **LTS** (long-term support) line for work; Node 24 is the current LTS. Even-numbered releases become LTS; odd ones are short-lived.

Use a **version manager** so you can switch versions per project instead of installing one global Node.

**fnm (Fast Node Manager): Windows, macOS, Linux**

```bash
# Windows: winget install Schniz.fnm      macOS: brew install fnm
fnm install 24
fnm use 24
fnm default 24
node --version     # v24.x.x
npm --version
```

**nvm (macOS/Linux) and nvm-windows**

```bash
nvm install 24
nvm use 24
nvm alias default 24     # nvm (macOS/Linux) only
```

Pin the version for a project with an `.nvmrc` (or `.node-version`) file containing `24`. `fnm use` and `nvm use` read it.

**Coming from .NET:** `fnm`/`nvm` are like having multiple .NET SDKs plus `global.json` to choose one per repo.

## 4. npm Basics

**npm** (Node Package Manager) ships with Node. It installs packages from the npm registry into `node_modules` and records them in `package.json`. Full detail is in Tooling: npm, Bundlers & Linting.

```bash
npm init -y                     # create package.json with defaults
npm install date-fns            # runtime dependency  -> "dependencies"
npm install -D eslint prettier  # dev-only tool       -> "devDependencies"
npm install                     # install everything listed (after cloning)
npm ci                          # clean, exact install from package-lock.json (CI servers)
npm run test                    # run a script from package.json
npm uninstall date-fns
npm outdated                    # what has newer versions
npx eslint .                    # run a package's CLI without a global install
```

| npm | .NET equivalent |
| --- | --- |
| `package.json` | `.csproj` package references |
| `package-lock.json` | `packages.lock.json` |
| `node_modules/` | NuGet package folder |
| `npm install x` | `dotnet add package X` |
| `npm run build` | `dotnet build` (via a script) |
| `npx tool` | `dotnet tool run` |

Commit `package.json` and `package-lock.json`; never commit `node_modules` (add it to `.gitignore`).

## 5. Running Scripts with Node and the REPL

```js
// hello.js
const name = process.argv[2] ?? 'world';
console.log(`Hello, ${name}!`);
```

```bash
node hello.js            # → Hello, world!
node hello.js Rohit      # → Hello, Rohit!
node --watch hello.js    # rerun on file change (Node 22+ stable)
node --env-file=.env app.js   # load environment variables from a file (Node 20.6+)
node -e "console.log(2 ** 10)"   # → 1024
node --run test          # run a package.json script without npm overhead (Node 22+)
```

Node 24 can also run `.ts` files that only use erasable type syntax directly (type stripping). For full TypeScript use `tsc` or a tool like `tsx`.

### The REPL

Run `node` with no file to get the **REPL** (Read-Eval-Print Loop):

```text
$ node
Welcome to Node.js v24.x.x.
> 0.1 + 0.2
0.30000000000000004
> [1, 2, 3].map(n => n * 2)
[ 2, 4, 6 ]
> _ .length
3
> .editor
// Entering editor mode (Ctrl+D to finish, Ctrl+C to cancel)
function add(a, b) {
  return a + b;
}
add(2, 3)
5
> .exit
```

| REPL command | Does |
| --- | --- |
| `_` | Last result |
| `_error` | Last error |
| `.editor` | Multi-line editing mode |
| `.load file.js` | Load and run a file into the session |
| `.save file.js` | Save the session's commands |
| `.help` | List commands |
| `.exit` or Ctrl+D (twice Ctrl+C) | Quit |
| Tab | Autocomplete (`claims.` + Tab shows properties) |

Top-level `await` works in the REPL.

## 6. VS Code Setup

VS Code has built-in JavaScript IntelliSense (powered by the TypeScript language service) and a Node debugger.

**Extensions**

| Extension | Purpose |
| --- | --- |
| **ESLint** (Microsoft) | Shows lint errors as you type |
| **Prettier** | Formats code consistently on save |
| **Error Lens** (optional) | Shows errors inline at the end of the line |
| **Live Server** or use Vite | Serve HTML locally for module scripts |

### ESLint (flat config)

ESLint finds bugs and bad patterns. Current ESLint uses a **flat config** file `eslint.config.js`.

```bash
npm install -D eslint @eslint/js globals
```

```js
// eslint.config.js
import js from '@eslint/js';
import globals from 'globals';

export default [
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      eqeqeq: ['error', 'always', { null: 'ignore' }],   // force === (allow == null)
      'prefer-const': 'error',
      'no-var': 'error',
      'no-unused-vars': 'warn',
      'no-console': 'off',
    },
  },
];
```

```bash
npx eslint .          # report
npx eslint . --fix    # auto-fix what it can
```

### Prettier

Prettier formats; ESLint finds problems. Let Prettier own formatting so ESLint rules don't fight it.

```json
{
  "semi": true,
  "singleQuote": true,
  "trailingComma": "all",
  "printWidth": 100
}
```

That goes in `.prettierrc`. Then in VS Code settings (`.vscode/settings.json`):

```json
{
  "editor.formatOnSave": true,
  "editor.defaultFormatter": "esbenp.prettier-vscode",
  "editor.codeActionsOnSave": { "source.fixAll.eslint": "explicit" }
}
```

### Debugging in VS Code

Set breakpoints by clicking left of a line number, then press **F5**. For quick runs, use **JavaScript Debug Terminal** (Command Palette): any `node` command started in it is debugged automatically.

```json
{
  "version": "0.2.0",
  "configurations": [
    {
      "type": "node",
      "request": "launch",
      "name": "Run current file",
      "program": "${file}",
      "skipFiles": ["<node_internals>/**"]
    },
    {
      "type": "chrome",
      "request": "launch",
      "name": "Debug page in Chrome",
      "url": "http://localhost:5173",
      "webRoot": "${workspaceFolder}"
    }
  ]
}
```

That is `.vscode/launch.json`. The keys are the same as Visual Studio: F5 start, F9 toggle breakpoint, F10 step over, F11 step into.

## 7. Strict Mode (`"use strict"`)

Strict mode (ES5) turns silent mistakes into errors and removes some confusing features. Enable it with a directive at the top of a script or function:

```js
'use strict';

function demo() {
  'use strict';   // or for one function only
}
```

**You usually get it automatically:** ES modules (`type="module"`, `import`/`export`, `"type": "module"` in Node) and all code inside `class` bodies are always strict. Only classic scripts and CommonJS files need the directive.

| Behaviour | Sloppy (non-strict) mode | Strict mode |
| --- | --- | --- |
| Assign to an undeclared variable | Creates a global silently | `ReferenceError: x is not defined` |
| `this` in a plain function call `f()` | `globalThis` (window) | `undefined` |
| Assign to a read-only property (frozen object, `NaN`) | Silently ignored | `TypeError` |
| Delete a non-deletable property | Returns `false` | `TypeError` |
| Duplicate parameter names `f(a, a)` | Allowed | `SyntaxError` |
| Legacy octal `010` | Means 8 | `SyntaxError` (use `0o10`) |
| `with` statement | Allowed | `SyntaxError` |
| `arguments` linked to parameters | Yes (changing one changes the other) | No |
| `eval` creates variables in the caller's scope | Yes | No (own scope) |
| Future reserved words (`implements`, `package`, ...) as names | Allowed | `SyntaxError` |

```js
'use strict';
function loadClaims() {
  totl = 605000;          // typo for "total"
}
loadClaims();             // ReferenceError: totl is not defined  (sloppy mode: silently creates a global)

const claim = Object.freeze({ id: 1001, status: 'Settled' });
claim.status = 'Pending'; // TypeError: Cannot assign to read only property 'status' of object
```

## 8. A Minimal Project

```bash
mkdir claims-js && cd claims-js
npm init -y
```

```json
{
  "name": "claims-js",
  "version": "1.0.0",
  "type": "module",
  "scripts": {
    "start": "node src/index.js",
    "dev": "node --watch src/index.js",
    "lint": "eslint ."
  },
  "engines": { "node": ">=24" },
  "devDependencies": {
    "eslint": "^9.0.0",
    "prettier": "^3.0.0"
  }
}
```

`"type": "module"` makes `.js` files ES modules (use `import`/`export`, strict by default). Without it, Node treats `.js` as CommonJS (`require`/`module.exports`). You can also use `.mjs` (always ESM) and `.cjs` (always CommonJS).

```js
// src/format.js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = amount => inr.format(amount);
```

```js
// src/index.js
import { formatInr } from './format.js';     // the .js extension is required in Node ESM

const claims = [
  { id: 1002, amount: 120000, status: 'Pending' },
  { id: 1007, amount: 15000, status: 'Pending' },
];
const pending = claims.reduce((sum, c) => sum + c.amount, 0);
console.log(`Pending: ${formatInr(pending)}`);
```

```bash
npm start
# → Pending: ₹1,35,000.00
```

**Folder layout**

```text
claims-js/
├── .vscode/
│   ├── launch.json
│   └── settings.json
├── src/
│   ├── format.js
│   └── index.js
├── .gitignore          (node_modules)
├── .nvmrc              (24)
├── .prettierrc
├── eslint.config.js
├── package.json
└── package-lock.json
```

For browser projects, use **Vite** (`npm create vite@latest`) to get a dev server with hot reload; see Tooling: npm, Bundlers & Linting.

## 9. Online Playgrounds

| Tool | Best for |
| --- | --- |
| **Browser Console** | One-line experiments, against any page |
| **Node REPL** | Quick language checks offline |
| **JSFiddle** | Small HTML + CSS + JS snippets, shareable links |
| **CodePen** | Front-end demos, UI experiments |
| **StackBlitz** | Full projects (Vite, Node) running in the browser (WebContainers) |
| **CodeSandbox** | Full projects, templates for React/Vue |
| **TypeScript Playground** | See how TS/modern JS compiles down |

Never paste secrets (tokens, real patient data) into public playgrounds; they are often public by default.

## 10. Practice

**1. Table of pending claims.** Show only pending claims, with columns id, patient and amount.

```js
console.table(claims.filter(c => c.status === 'Pending'), ['id', 'patient', 'amount']);
```

**2. Time two approaches.** Measure `reduce` vs a `for...of` loop for summing amounts.

```js
console.time('reduce');
const a = claims.reduce((s, c) => s + c.amount, 0);
console.timeEnd('reduce');

console.time('for-of');
let b = 0;
for (const c of claims) b += c.amount;
console.timeEnd('for-of');

console.assert(a === b && a === 605000, 'sums differ');   // silent when correct
```

**3. Spot the strict mode errors.** Which lines throw in a module?

```js
function f(a, a) {}            // 1
count = 1;                     // 2
const o = Object.freeze({ x: 1 });
o.x = 2;                       // 3
console.log(this);             // 4 (top level of a module)
```

```js
// 1: SyntaxError (duplicate parameter name) - the whole module fails to load
// 2: ReferenceError: count is not defined
// 3: TypeError: Cannot assign to read only property 'x'
// 4: no error; logs undefined (module top-level this is undefined)
```

**4. Group by hospital.** Print a console group per hospital with its claim ids.

```js
for (const hospital of new Set(claims.map(c => c.hospital))) {
  console.group(hospital);
  claims.filter(c => c.hospital === hospital).forEach(c => console.log(c.id));
  console.groupEnd();
}
```

```text
City Care
  1001
  1004
  1007
Lifeline
  1002
  1003
Apollo Plus
  1005
  1006
```

**5. Script with an argument.** Write `claim.js` so `node claim.js 1003` prints the patient of claim 1003, or `Not found`.

```js
// claim.js  (package.json has "type": "module")
const id = Number(process.argv[2]);
const claim = claims.find(c => c.id === id);
console.log(claim ? claim.patient : 'Not found');   // node claim.js 1003 → Sunita Shah
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DevTools: Console (run code), Sources (breakpoints, stepping), Network (requests), Performance (long tasks), Application (storage).
- Use conditional breakpoints and logpoints instead of littering code with `console.log`.
- Log objects as separate arguments (`console.log('claim', c)`), not string concatenation.
- Browser consoles show live references; log a copy if values change later.
- Install Node 24 LTS with a version manager (fnm or nvm); pin with `.nvmrc`.
- Commit `package.json` and `package-lock.json`, ignore `node_modules`; use `npm ci` in CI.
- `"type": "module"` makes `.js` files ES modules; relative imports need the `.js` extension in Node.
- Modules and classes are strict automatically; strict mode turns silent errors into thrown errors.
- ESLint finds problems, Prettier formats; enable both on save.

**Cheat sheet**

```js
console.log('label', value);           console.table(rows, ['id', 'status']);
console.group('x'); console.groupEnd(); console.time('t'); console.timeEnd('t');
console.assert(cond, 'msg');           console.trace('here');
console.dir(obj, { depth: null });     console.count('label');
debugger;                              // pause when DevTools is open

// Terminal
// fnm install 24 && fnm use 24
// npm init -y | npm i pkg | npm i -D tool | npm ci | npm run script | npx tool
// node file.js | node --watch file.js | node --env-file=.env file.js | node (REPL)

// package.json
// { "type": "module", "scripts": { "start": "node src/index.js" } }

'use strict';   // only needed in classic scripts / CommonJS
```

**Checklist**

- [ ] Set a conditional breakpoint and a logpoint in Sources
- [ ] Inspect a request's payload and response in the Network panel
- [ ] Use `console.table`, `group`, `time` and `assert`
- [ ] Install Node 24 with fnm or nvm and pin it with `.nvmrc`
- [ ] Create a project with `"type": "module"` and run it with `node --watch`
- [ ] Use the Node REPL including `.editor` and `_`
- [ ] Configure ESLint (flat config) and Prettier with format on save
- [ ] Debug a Node script with F5 in VS Code
- [ ] List four things strict mode changes

**Interview questions (short answers)**

1. **How do you debug JavaScript in the browser?** DevTools Sources panel: breakpoints (line, conditional, DOM, fetch, exceptions), step through, inspect Scope and Call Stack; or a `debugger;` statement.
2. **What does `console.table` do?** Prints an array of objects (or an object) as a table; an optional second argument selects columns.
3. **What does `console.assert` do?** Logs "Assertion failed" with the message when the condition is falsy; it does not throw.
4. **Why might a logged object show different values than at log time?** Browser consoles keep a live reference and evaluate it when expanded.
5. **What is Node.js?** A JavaScript runtime built on V8 with APIs for files, network and processes, used for servers and tooling.
6. **What is LTS?** Long-term support release: even-numbered Node versions maintained for about 30 months; use them in production.
7. **`npm install` vs `npm ci`?** `install` resolves and may update the lock file; `ci` deletes `node_modules` and installs exactly what the lock file says.
8. **`dependencies` vs `devDependencies`?** Needed at run time vs only for development/build (linters, test runners, bundlers).
9. **What is `npx`?** Runs a package's binary from local `node_modules` (or downloads it temporarily) without a global install.
10. **What does `"type": "module"` do?** Makes Node treat `.js` files as ES modules instead of CommonJS.
11. **What is strict mode?** An opt-in (ES5) restricted mode that throws on silent errors (undeclared assignment, read-only writes), makes `this` undefined in plain calls and bans `with`.
12. **Do you need `"use strict"` in modules?** No; ES modules and class bodies are always strict.
13. **ESLint vs Prettier?** ESLint analyses code for bugs and bad patterns; Prettier only formats.
14. **What is the REPL?** Read-Eval-Print Loop: an interactive prompt (`node`) to run JavaScript line by line.
