# Node.js Essentials

JavaScript outside the browser: what Node.js is, running scripts, ES modules, the core built-in modules, `process` and environment variables, a small HTTP server for the claims data, `fetch`, streams, the built-in test runner and watch mode, and how Node compares with the browser and ASP.NET Core.

## 1. What Node.js Is

Node.js is a **JavaScript runtime** built from:

- **V8**: Google's JavaScript engine (the same one in Chrome). It compiles and runs your JS.
- **libuv**: a C library that provides the **event loop**, a thread pool and asynchronous I/O (files, network, timers, DNS) across operating systems.
- **Node APIs**: built-in modules (`fs`, `http`, `path`, `crypto`, ...) written in JS and C++ that expose OS features to JavaScript.

```mermaid
flowchart TD
  A["Your JS code"] --> B["Node APIs (node:fs, node:http ...)"]
  B --> C["V8 (runs JS)"]
  B --> D["libuv (event loop, thread pool, async I/O)"]
  D --> E["Operating system"]
```

**Key idea:** your JavaScript runs on **one main thread**. Slow I/O (reading a file, waiting for a database) is handed to the OS or libuv's thread pool, and the callback/promise continuation is queued back onto the event loop. That makes Node very good at many concurrent I/O-bound requests and poor at long CPU-bound work on the main thread (use `worker_threads` for that). The event loop itself is covered in "The Event Loop".

**Typical uses:** web APIs and BFFs, build tools (Vite, ESLint, TypeScript compiler all run on Node), CLIs, scripts, server-side rendering (Next.js), real-time apps (WebSockets).

## 2. Installing and Versions

Node releases a new major every six months. **Even-numbered** majors become **LTS** (Long-Term Support); use LTS for production. As of late 2026, **Node 24** is the Active LTS line (Node 22 is in maintenance).

| Tool | Purpose |
| --- | --- |
| nodejs.org installer | Simplest, one global version |
| **nvm** (macOS/Linux), **nvm-windows**, **fnm**, **Volta** | Switch versions per project |
| `.nvmrc` / `engines` in `package.json` | Record the version a project expects |

```bash
node --version          # v24.x.x
npm --version           # npm ships with Node
nvm install 24          # install the Node 24 line
nvm use 24
echo "24" > .nvmrc      # project pin
```

## 3. Running Scripts and the REPL

```js
// hello.js
const claims = [{ id: 1001, amount: 45000 }, { id: 1002, amount: 120000 }];
const total = claims.reduce((sum, c) => sum + c.amount, 0);
console.log(`Total: ${total}`);
```

```bash
node hello.js            # Total: 165000
node                     # starts the REPL (Read-Eval-Print Loop)
node -e "console.log(2 ** 10)"   # evaluate one expression: 1024
node --watch hello.js    # re-run on file change (section 13)
```

**REPL tips:** `.help`, `.exit` (or Ctrl+C twice), `.load file.js`, `_` holds the last result, top-level `await` works, Tab autocompletes. Useful for quick experiments, like C# Interactive / `dotnet script`.

## 4. ES Modules in Node

Node supports two module systems:

| | CommonJS (CJS) | ES Modules (ESM) |
| --- | --- | --- |
| Syntax | `const fs = require('fs')`, `module.exports = ...` | `import fs from 'node:fs'`, `export ...` |
| Loading | Synchronous | Asynchronous, static analysis |
| Top-level `await` | No | Yes |
| `__dirname`, `__filename` | Available | Use `import.meta.dirname` / `import.meta.filename` (Node 20.11+) |
| File extension in imports | Optional | **Required** for relative files (`./db.js`) |

**How Node decides:** `.mjs` is always ESM, `.cjs` is always CJS, and `.js` follows the nearest `package.json` `"type"` field (`"module"` = ESM). Recent Node versions (22.12+/24) can also `require()` synchronous ES modules and detect ESM syntax in ambiguous files, but setting `"type": "module"` explicitly is clearest.

```json
{
  "name": "claims-tools",
  "type": "module",
  "engines": { "node": ">=24" }
}
```

```js
// lib/money.js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = (n) => inr.format(n);

// main.js
import { formatInr } from './lib/money.js';     // extension required
import { readFile } from 'node:fs/promises';    // node: prefix for built-ins
console.log(formatInr(605000));                 // → ₹6,05,000.00
```

Use the `node:` prefix for built-ins: it is explicit and cannot be confused with an npm package of the same name. Module syntax in general is covered in "Modules".

## 5. Built-in Modules

### `node:fs/promises`: reading and writing a claims JSON file

```js
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const file = new URL('./data/claims.json', import.meta.url);   // path relative to this module

async function loadClaims() {
  try {
    const text = await readFile(file, 'utf8');
    return JSON.parse(text);
  } catch (err) {
    if (err.code === 'ENOENT') return [];      // file does not exist yet
    throw err;
  }
}

async function saveClaims(claims) {
  await mkdir(new URL('./data/', import.meta.url), { recursive: true });
  await writeFile(file, JSON.stringify(claims, null, 2), 'utf8');
}

const claims = await loadClaims();                 // top-level await (ESM)
claims.push({ id: 1008, patient: 'Meera Iyer', hospital: 'Lifeline', amount: 20000, approved: null, status: 'Pending' });
await saveClaims(claims);
console.log(`Saved ${claims.length} claims`);
```

| API style | Example | Use |
| --- | --- | --- |
| Promise | `import { readFile } from 'node:fs/promises'` | Default choice |
| Callback | `fs.readFile(path, cb)` | Older code |
| Sync | `fs.readFileSync(path)` | Startup scripts and CLIs only; blocks the event loop |

Other useful calls: `readdir`, `stat`, `rm(path, { recursive: true })`, `rename`, `appendFile`, `access`, `cp`.

### `node:path`

```js
import path from 'node:path';

path.join('data', 'claims', '1001.json');      // → 'data/claims/1001.json' (backslashes on Windows)
path.resolve('data', 'claims.json');           // absolute path from the current working directory
path.basename('/data/claims.json');            // → 'claims.json'
path.extname('report.pdf');                    // → '.pdf'
path.dirname('/data/claims.json');             // → '/data'
path.join(import.meta.dirname, 'data');        // folder next to this module (Node 20.11+)
```

Always build paths with `path.join`/`path.resolve` rather than string concatenation, so code works on Windows and Linux (like `Path.Combine` in C#).

### `node:os` and `node:url`

```js
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

os.platform();       // 'win32' | 'linux' | 'darwin'
os.cpus().length;    // number of logical CPUs
os.totalmem();       // bytes
os.homedir();        // e.g. 'C:\\Users\\rohit'
os.EOL;              // '\r\n' on Windows, '\n' elsewhere

const here = fileURLToPath(import.meta.url);   // file:///... → normal path
pathToFileURL('/tmp/a.json').href;             // → 'file:///tmp/a.json'
new URL('/api/claims?status=Pending', 'https://localhost:7080').searchParams.get('status'); // → 'Pending'
```

### `node:events`: EventEmitter

Much of Node (streams, HTTP server, process) is built on `EventEmitter`, the Node equivalent of C# events.

```js
import { EventEmitter, once } from 'node:events';

class ClaimQueue extends EventEmitter {
  submit(claim) {
    this.emit('submitted', claim);
    if (claim.amount > 100000) this.emit('highValue', claim);
  }
}

const queue = new ClaimQueue();
queue.on('submitted', (c) => console.log(`Submitted ${c.id}`));
queue.once('highValue', (c) => console.log(`Review needed: ${c.id}`));   // runs once

queue.submit({ id: 1002, amount: 120000 });
queue.submit({ id: 1005, amount: 250000 });
// → Submitted 1002
// → Review needed: 1002
// → Submitted 1005

const [claim] = await once(queue, 'submitted');   // await the next event as a promise
```

**Points:** listeners run **synchronously** in registration order during `emit`; emitting `'error'` with no listener throws (crashes the process); `off`/`removeListener` to unsubscribe; default max 10 listeners per event before a leak warning.

### `node:crypto`

```js
import { randomUUID, createHash, randomBytes } from 'node:crypto';

randomUUID();                                         // 'c3d1e8b2-...' (also global crypto.randomUUID())
createHash('sha256').update('claim-1001').digest('hex');
randomBytes(32).toString('base64url');               // random token
```

For passwords use `scrypt` (or a library such as argon2), never a plain hash.

## 6. `process`: Arguments, Environment and Exit Codes

`process` is a global object describing the running Node process.

```js
// report.js: node report.js Pending --json
const [, , status = 'All', ...flags] = process.argv;   // argv[0] = node, argv[1] = script path
const asJson = flags.includes('--json');

console.log(process.platform, process.version, process.pid, process.cwd());

if (!['All', 'Pending', 'Settled'].includes(status)) {
  console.error(`Unknown status: ${status}`);           // stderr
  process.exitCode = 1;                                  // preferred: let the process finish naturally
} else {
  console.log(asJson ? JSON.stringify({ status }) : `Status: ${status}`);
}
```

For real CLIs, `util.parseArgs` (built in) parses flags:

```js
import { parseArgs } from 'node:util';
const { values, positionals } = parseArgs({
  options: { json: { type: 'boolean' }, limit: { type: 'string', short: 'l' } },
  allowPositionals: true,
});
```

| Exit code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | General error / uncaught exception |
| Non-zero | Failure; CI and shell scripts check this |

- `process.exitCode = 1` sets the code but lets pending I/O finish; `process.exit(1)` stops immediately (may cut off output).
- Events: `process.on('uncaughtException')`, `process.on('unhandledRejection')` (Node crashes on unhandled rejections by default since v15), `process.on('SIGINT')` for graceful shutdown.

## 7. Environment Variables and `--env-file`

```js
const port = Number(process.env.PORT ?? 3000);    // all env values are strings (or undefined)
const apiUrl = process.env.CLAIMS_API_URL ?? 'https://localhost:7080/api/claims';
const isProd = process.env.NODE_ENV === 'production';
```

Since **Node 20.6** you can load a `.env` file without the `dotenv` package:

```text
# .env  (do not commit; commit a .env.example instead)
PORT=4000
CLAIMS_API_URL=https://localhost:7080/api/claims
NODE_ENV=development
```

```bash
node --env-file=.env server.js
node --env-file-if-exists=.env server.js     # no error if missing (Node 22.9+)
```

Also `process.loadEnvFile()` (Node 21.7+) loads it from code. Real environment variables take precedence over values in the file. **Coming from C#:** this replaces `appsettings.json` + environment variables + user secrets; there is no built-in hierarchical config, so validate env vars at startup.

## 8. A Tiny HTTP Server with `node:http`

```js
// server.js
import { createServer } from 'node:http';

const claims = [
  { id: 1001, patient: 'Ravi Kumar', hospital: 'City Care', amount: 45000, approved: 40000, status: 'Settled' },
  { id: 1002, patient: 'Ravi Kumar', hospital: 'Lifeline', amount: 120000, approved: null, status: 'Pending' },
  { id: 1007, patient: 'Kavya Nair', hospital: 'City Care', amount: 15000, approved: null, status: 'Pending' },
];

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/api/claims') {
    const status = url.searchParams.get('status');
    return sendJson(res, 200, status ? claims.filter((c) => c.status === status) : claims);
  }

  const match = url.pathname.match(/^\/api\/claims\/(\d+)$/);
  if (req.method === 'GET' && match) {
    const claim = claims.find((c) => c.id === Number(match[1]));
    return claim ? sendJson(res, 200, claim) : sendJson(res, 404, { error: 'Not found' });
  }

  sendJson(res, 404, { error: 'Not found' });
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => console.log(`Listening on http://localhost:${port}`));
```

```bash
node --env-file-if-exists=.env server.js
curl "http://localhost:3000/api/claims?status=Pending"
```

Reading a JSON body for `POST` with the raw module:

```js
async function readJson(req) {
  let body = '';
  for await (const chunk of req) body += chunk;    // req is a readable stream
  return JSON.parse(body || '{}');
}
```

You can see why frameworks exist: routing, body parsing, validation and error handling are all manual here (section 15).

## 9. Built-in `fetch`

Node 18+ has the same global `fetch`, `Request`, `Response`, `Headers`, `FormData`, `AbortController` as browsers (implemented by undici).

```js
const res = await fetch('https://localhost:7080/api/claims', {
  signal: AbortSignal.timeout(5000),           // give up after 5 s
});
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const claims = await res.json();
const pending = claims.filter((c) => c.status === 'Pending');
console.log(pending.reduce((s, c) => s + c.amount, 0));   // → 135000
```

Differences from the browser: no CORS (there is no origin to protect), no cookies jar by default, and a self-signed local dev certificate (like the ASP.NET Core dev cert on `localhost:7080`) may need `NODE_EXTRA_CA_CERTS` pointing to the exported cert. Do **not** set `NODE_TLS_REJECT_UNAUTHORIZED=0` outside a throwaway experiment.

## 10. Streams Basics

Streams process data in chunks instead of loading it all into memory: essential for large files and HTTP bodies.

| Type | Example |
| --- | --- |
| Readable | `fs.createReadStream`, `req` in an HTTP server |
| Writable | `fs.createWriteStream`, `res` |
| Duplex | TCP socket |
| Transform | `zlib.createGzip()` |

**Reading a large file line by line** (e.g. a 2 GB claims export in CSV):

```js
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const rl = createInterface({
  input: createReadStream('claims-export.csv', 'utf8'),
  crlfDelay: Infinity,                   // treat \r\n as one line break
});

let count = 0;
let pendingTotal = 0;
for await (const line of rl) {
  if (count++ === 0) continue;           // skip header
  const [id, patient, hospital, amount, status] = line.split(',');
  if (status === 'Pending') pendingTotal += Number(amount);
}
console.log({ rows: count - 1, pendingTotal });
```

**Piping with backpressure handled** (copy and gzip):

```js
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream } from 'node:fs';
import { createGzip } from 'node:zlib';

await pipeline(createReadStream('claims-export.csv'), createGzip(), createWriteStream('claims-export.csv.gz'));
```

Use `pipeline` rather than `.pipe()`: it propagates errors and closes all streams. **Coming from C#:** like `Stream`, `StreamReader.ReadLineAsync` and `IAsyncEnumerable`.

## 11. The Built-in Test Runner (`node --test`)

Node 20+ ships a stable test runner, so small projects need no test framework.

```js
// money.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { formatInr } from './lib/money.js';

describe('formatInr', () => {
  test('formats lakhs with Indian grouping', () => {
    assert.equal(formatInr(605000), '₹6,05,000.00');
  });

  test('handles zero', () => {
    assert.equal(formatInr(0), '₹0.00');
  });
});
```

```bash
node --test                          # finds *.test.js, *_test.js, test/**/*.js etc.
node --test --watch                  # re-run on changes
node --test --experimental-test-coverage
```

It supports `describe`/`it`, hooks (`before`, `afterEach`), mocking (`t.mock.fn()`, `mock.timers`), snapshots and reporters. Full testing coverage is in "Testing JavaScript".

## 12. Useful Built-ins at a Glance

| Module | Use |
| --- | --- |
| `node:fs`, `node:fs/promises` | Files and directories |
| `node:path`, `node:url` | Paths and URLs |
| `node:http`, `node:https` | Servers and low-level clients |
| `node:events` | EventEmitter |
| `node:stream`, `node:readline`, `node:zlib` | Streaming, line reading, compression |
| `node:crypto` | Hashes, random, encryption |
| `node:child_process` | Run other programs (`execFile`, `spawn`) |
| `node:worker_threads` | CPU-bound work on other threads |
| `node:util` | `parseArgs`, `promisify`, `inspect`, `styleText` |
| `node:timers/promises` | `await setTimeout(1000)` |
| `node:test`, `node:assert` | Testing |
| `node:sqlite` | Built-in SQLite (Node 22.5+, still marked experimental/release candidate; check the docs) |

## 13. Watch Mode (`node --watch`)

```bash
node --watch server.js                          # restart when server.js or its imports change (Node 18.11+, stable in 22)
node --watch-path=./src --env-file=.env server.js
```

This replaces `nodemon` for most projects. **Coming from C#:** like `dotnet watch`. Node 22.6+ can also run TypeScript files directly by stripping types (`node app.ts` is on by default in Node 23.6+/24 for erasable syntax); check the docs for which TS features are supported.

## 14. Node vs Browser

| Topic | Browser | Node.js |
| --- | --- | --- |
| Global object | `window` (and `globalThis`) | `global` (and `globalThis`) |
| DOM, `document` | Yes | No (use jsdom for tests) |
| File system | No (only File API / OPFS) | `node:fs` |
| Modules | ESM via `<script type="module">` | ESM and CommonJS |
| `fetch` | Yes, with CORS and cookies | Yes (18+), no CORS |
| Storage | `localStorage`, IndexedDB | Files, databases |
| Security model | Sandboxed per origin | Full OS access as the user (permission model `--permission` is opt-in) |
| Timers | Return numbers | Return `Timeout` objects (`.unref()`) |
| Event loop | HTML spec (tasks, microtasks, rendering) | libuv phases (timers, poll, check ...) + `process.nextTick` |
| Environment | URL, `navigator` | `process.env`, `process.argv` |
| Version control | Whatever the user's browser is | You choose the exact version |

## 15. When to Use Express or Fastify

Raw `node:http` is fine for learning and tiny tools. For a real API use a framework.

| Framework | Notes |
| --- | --- |
| **Express** (v5 is current) | Most popular, huge middleware ecosystem, simple; v5 handles rejected promises from async handlers |
| **Fastify** | Faster, built-in JSON schema validation and serialisation, plugin system, good TypeScript support |
| **Hono** | Small, Web-standard `Request`/`Response`, runs on Node, Bun, Deno, edge |
| **NestJS** | Opinionated, decorators and DI; feels closest to ASP.NET Core |

```js
// The same endpoint in Express 5
import express from 'express';
const app = express();
app.use(express.json());

app.get('/api/claims', (req, res) => {
  const { status } = req.query;
  res.json(status ? claims.filter((c) => c.status === status) : claims);
});

app.post('/api/claims/:id/approve', async (req, res) => {
  const claim = claims.find((c) => c.id === Number(req.params.id));
  if (!claim) return res.status(404).json({ error: 'Not found' });
  claim.status = 'Approved';
  res.json(claim);
});

app.listen(3000);
```

## 16. Node vs ASP.NET Core

| Topic | Node.js (Express/Fastify) | ASP.NET Core |
| --- | --- | --- |
| Language | JavaScript / TypeScript | C# |
| Concurrency | One JS thread + event loop; async I/O | Thread pool; `async/await` frees threads |
| CPU-heavy work | Blocks the loop; use worker threads | Naturally parallel across threads |
| Typing | Dynamic (TypeScript optional) | Static, compiled |
| DI | Manual or via NestJS / libraries | Built in |
| Config | `process.env`, `--env-file` | `appsettings.json`, options pattern |
| ORM | Prisma, Drizzle, TypeORM, Sequelize | Entity Framework Core |
| Packages | npm (huge, variable quality) | NuGet |
| Startup | Very fast, small images | Fast, AOT available |
| Strength | Same language as front end, quick to build, SSR, tooling | Performance, type safety, enterprise features, mature framework |

Many teams use both: ASP.NET Core for the Claims API, Node for the front-end build, SSR or a lightweight BFF.

## 17. Practice

**1. Print the total of all claims in a JSON file passed as an argument.**

```js
// node total.js data/claims.json
import { readFile } from 'node:fs/promises';

const [, , file] = process.argv;
if (!file) {
  console.error('Usage: node total.js <file>');
  process.exitCode = 1;
} else {
  const claims = JSON.parse(await readFile(file, 'utf8'));
  const total = claims.reduce((s, c) => s + c.amount, 0);
  console.log(new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(total));
}
```

**2. Add `GET /api/claims/summary` to the http server** returning count and total per status.

```js
if (req.method === 'GET' && url.pathname === '/api/claims/summary') {
  const summary = {};
  for (const c of claims) {
    summary[c.status] ??= { count: 0, total: 0 };
    summary[c.status].count++;
    summary[c.status].total += c.amount;
  }
  return sendJson(res, 200, summary);
}
// put this check before the /api/claims/:id regex (the regex only matches digits, so order is a habit, not a bug here)
```

**3. Emit an event when a claim is settled**, and log it once.

```js
import { EventEmitter } from 'node:events';
const bus = new EventEmitter();
bus.once('settled', (c) => console.log(`Settled ${c.id} for ${c.approved}`));
bus.emit('settled', { id: 1006, approved: 60000 });   // → Settled 1006 for 60000
bus.emit('settled', { id: 1005, approved: 230000 });  // no output: listener already removed
```

**4. Count lines in a large file without loading it into memory.**

```js
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

let lines = 0;
for await (const _ of createInterface({ input: createReadStream(process.argv[2]), crlfDelay: Infinity })) lines++;
console.log(lines);
```

**5. Write a test with `node:test`** for a `pendingTotal(claims)` function.

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';

const pendingTotal = (claims) => claims.filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0);

test('sums only pending claims', () => {
  const claims = [
    { amount: 120000, status: 'Pending' },
    { amount: 45000, status: 'Settled' },
    { amount: 15000, status: 'Pending' },
  ];
  assert.equal(pendingTotal(claims), 135000);
});
```

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Node = V8 (runs JS) + libuv (event loop, async I/O, thread pool) + built-in modules.
- JS runs on a single thread; never block it with sync I/O or long CPU loops in a server.
- Use LTS (even) versions; Node 24 is the current LTS. Pin with `.nvmrc` and `engines`.
- Prefer ESM: `"type": "module"`, `node:` prefixed built-ins, file extensions in relative imports, `import.meta.dirname`.
- Use `fs/promises`, `path.join` and `new URL(..., import.meta.url)` for file work.
- `process.argv`, `process.env` (strings only) and `process.exitCode` are the CLI basics; `--env-file` loads `.env` without packages (20.6+).
- `fetch`, `AbortSignal.timeout`, `structuredClone`, `crypto.randomUUID` are global, same as in browsers.
- Use streams (`readline`, `pipeline`) for large data.
- `node --test` and `node --watch` remove the need for extra tools in small projects.
- Use Express/Fastify/NestJS for real APIs; raw `http` is for learning and tiny tools.

**Cheat sheet**

```js
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const data = JSON.parse(await readFile(path.join(import.meta.dirname, 'claims.json'), 'utf8'));
await writeFile('out.json', JSON.stringify(data, null, 2));
const [, , arg] = process.argv;
const port = Number(process.env.PORT ?? 3000);
process.exitCode = 1;                                   // fail without abrupt exit
const id = randomUUID();
const bus = new EventEmitter(); bus.on('x', console.log); bus.emit('x', 1);
createServer((req, res) => res.end('ok')).listen(port);
const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
// node --env-file=.env --watch server.js
// node --test
```

**Checklist**

- [ ] Explain V8, libuv and the single-threaded event loop
- [ ] Install and pin a Node LTS version with nvm/fnm and `.nvmrc`
- [ ] Set up an ESM project with `"type": "module"` and `node:` imports
- [ ] Read and write a JSON file with `fs/promises` and handle `ENOENT`
- [ ] Use `process.argv`, `process.env` and exit codes in a CLI
- [ ] Load configuration with `--env-file`
- [ ] Build a small `node:http` server returning JSON
- [ ] Read a large file line by line with streams
- [ ] Write and run tests with `node --test`
- [ ] Compare Node with the browser and with ASP.NET Core

**Interview questions (short answers)**

1. **What is Node.js?** A JavaScript runtime built on V8 and libuv that runs JS outside the browser with access to files, network and OS.
2. **Is Node single-threaded?** Your JS runs on one main thread, but libuv uses a thread pool and OS async I/O, and `worker_threads` can run JS on other threads.
3. **Why is Node good for I/O-heavy servers?** Non-blocking I/O lets one thread handle many concurrent connections while waiting on network and disk.
4. **What blocks the event loop?** Synchronous I/O (`readFileSync`), heavy CPU work, huge `JSON.parse`, synchronous crypto, long loops.
5. **CommonJS vs ESM?** CJS uses `require`/`module.exports` and loads synchronously; ESM uses `import`/`export`, is static, supports top-level await and is the standard.
6. **How does Node decide whether a `.js` file is ESM?** The nearest `package.json` `"type"` field; `.mjs`/`.cjs` override it.
7. **Why use the `node:` prefix?** It makes built-in imports explicit and avoids clashes with npm packages.
8. **How do you replace `__dirname` in ESM?** `import.meta.dirname` (Node 20.11+) or `fileURLToPath(new URL('.', import.meta.url))`.
9. **`process.exit(1)` vs `process.exitCode = 1`?** `exit` terminates immediately; `exitCode` sets the code and lets the process finish pending work.
10. **How do you load a `.env` file without dotenv?** `node --env-file=.env app.js` (Node 20.6+) or `process.loadEnvFile()`.
11. **What is an EventEmitter?** A class for publishing named events with `on`/`once`/`emit`/`off`; listeners run synchronously in order.
12. **Why use streams?** To process data in chunks with constant memory and backpressure instead of loading everything at once.
13. **What is LTS?** Long-Term Support releases (even majors) with extended bug and security fixes, recommended for production.
14. **Does Node have `fetch`?** Yes, globally since Node 18, with no CORS restrictions.
15. **Node vs ASP.NET Core in one line?** Node shares the front-end language and excels at I/O and tooling; ASP.NET Core offers static typing, multi-threaded performance and a richer built-in framework.
