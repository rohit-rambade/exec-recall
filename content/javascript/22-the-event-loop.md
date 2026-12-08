# The Event Loop

How a single-threaded language handles timers, network calls and user input without blocking: the call stack, Web APIs and libuv, task and microtask queues, rendering, classic ordering puzzles traced step by step, Node's loop phases, and how it all compares with C# threads and `async`.

## 1. Single Thread, Concurrent Work

JavaScript runs your code on **one thread**: one call stack, one thing executing at a time. There is no `lock`, no race on a shared variable between two lines of JS. Yet a page can download data, run timers and react to clicks "at the same time". That works because the slow parts are done **outside** the JS thread by the host (browser or Node), and the results are handed back as callbacks queued for later.

| Piece | Who owns it | What it does |
| --- | --- | --- |
| Call stack | JS engine (V8, SpiderMonkey, JavaScriptCore) | Runs the current function frames |
| Heap | JS engine | Stores objects, closures |
| Web APIs / libuv | Host (browser, Node) | Timers, network, file I/O, DOM events: run off the JS thread |
| Task queue(s) | Host | Callbacks ready to run (timer fired, click happened, I/O done) |
| Microtask queue | Engine + host | Promise reactions, `queueMicrotask`, `await` continuations |
| Event loop | Host | Picks the next task when the stack is empty, then drains microtasks, then maybe renders |

**Concurrency vs parallelism:** JS is *concurrent* (many operations in progress, interleaved) but your JS code is not *parallel*. Real parallelism needs Web Workers / `worker_threads`, which have their own stacks and loops and communicate by messages.

**Coming from C#:** In .NET, `await` continuations may resume on a thread-pool thread and two requests can run your code on two cores at once. In JS, every callback runs on the same thread, one after another, to completion.

## 2. The Call Stack

Every function call pushes a frame; every return pops it. The loop only takes new work when the stack is **empty**.

```js
function fee(claim) { return claim.amount * 0.02; }
function summary(claim) {
  const f = fee(claim);               // stack: [main, summary, fee]
  return `${claim.id}: fee ${f}`;     // stack: [main, summary]
}
console.log(summary({ id: 1001, amount: 45000 }));   // → 1001: fee 900
```

```text
push main → push summary → push fee → pop fee → pop summary → console.log → pop main
```

- **Run-to-completion:** once a function starts, nothing else (no timer, no click handler) can interrupt it. That is why there are no data races, and also why a long loop freezes the page.
- **Stack overflow:** unbounded recursion throws `RangeError: Maximum call stack size exceeded`.

## 3. Web APIs, libuv and Queues

When you call `setTimeout`, `fetch` or `addEventListener`, the engine hands the work to the host and returns immediately. When the work completes, the host puts your callback in a queue.

```js
console.log('A');
setTimeout(() => console.log('timer'), 0);   // host starts a timer, returns at once
fetch('https://localhost:7080/api/claims')   // host starts the HTTP request
  .then(() => console.log('fetched'));
console.log('B');
// → A
// → B
// → timer      (very likely first: 0 ms timer vs a real network round trip)
// → fetched
```

- In browsers the "Web APIs" are implemented in C++ by the browser (timers, networking, DOM events, IndexedDB).
- In Node the equivalent is **libuv**: an event loop library with a thread pool for file system, DNS and crypto work, and OS-level async I/O for sockets.

### Two kinds of queue

| | Macrotask (task) queue | Microtask queue |
| --- | --- | --- |
| Sources | `setTimeout`, `setInterval`, I/O, UI events, `MessageChannel`, `setImmediate` (Node) | `Promise.then/catch/finally`, `await` continuations, `queueMicrotask`, `MutationObserver` |
| Taken per loop turn | **One** task | **All** of them, until empty (including ones added while draining) |
| Runs | After the stack is empty and microtasks are drained | Right after the current task (or script) finishes, before rendering |

Strictly, browsers have several task queues (timers, user input, networking) and may prioritise input, but the rule "one task, then all microtasks" holds.

## 4. One Turn of the Loop

```mermaid
flowchart TD
  T["Pick ONE task from a task queue"] --> R["Run it until the call stack is empty"]
  R --> M{"Microtask queue empty?"}
  M -- "No" --> MR["Run next microtask"]
  MR --> M
  M -- "Yes" --> P{"Time to render? (~16.7 ms at 60 Hz)"}
  P -- "Yes" --> RAF["requestAnimationFrame callbacks"]
  RAF --> SL["Style, layout, paint"]
  SL --> T
  P -- "No" --> T
```

1. Take the oldest runnable task (the initial `<script>` is itself a task).
2. Run it to completion.
3. Drain the microtask queue completely.
4. If the browser decides a frame is due: run `requestAnimationFrame` callbacks, recalculate style, layout, paint.
5. Repeat.

**Consequence:** microtasks can starve rendering. A microtask that keeps queueing microtasks blocks the page as badly as `while (true)`.

```js
function spin() { queueMicrotask(spin); }   // the page never paints again
// spin();
```

## 5. Ordering Puzzles, Traced

### Puzzle 1: sync, timeout, promise, queueMicrotask

```js
console.log('1');
setTimeout(() => console.log('2'), 0);
Promise.resolve().then(() => console.log('3'));
queueMicrotask(() => console.log('4'));
console.log('5');
```

| Step | Stack runs | Task queue | Microtask queue | Output |
| --- | --- | --- | --- | --- |
| 1 | `log('1')` | | | 1 |
| 2 | `setTimeout` registers timer | `t2` (after 0 ms) | | |
| 3 | `.then` on a resolved promise | `t2` | `p3` | |
| 4 | `queueMicrotask` | `t2` | `p3, m4` | |
| 5 | `log('5')` | `t2` | `p3, m4` | 5 |
| 6 | Script task ends, drain microtasks | `t2` | | 3, 4 |
| 7 | Next task | | | 2 |

```text
1
5
3
4
2
```

### Puzzle 2: async/await continuation

```js
async function a() {
  console.log('a1');
  await b();
  console.log('a2');               // continuation = a microtask
}
async function b() { console.log('b'); }

console.log('start');
setTimeout(() => console.log('timeout'), 0);
a();
Promise.resolve().then(() => console.log('then'));
console.log('end');
```

Trace:

1. `start` logs.
2. Timer callback queued as a task.
3. `a()` runs **synchronously** until its first `await`: logs `a1`, calls `b()` which logs `b` and returns an already-fulfilled promise. `await` schedules the rest of `a` as a microtask (`a2`) and returns to the caller.
4. `.then` queues `then` as a microtask, behind `a2`.
5. `end` logs. Script ends; microtasks drain: `a2`, `then`. Then the timer task.

```text
start
a1
b
end
a2
then
timeout
```

**Key fact:** code before the first `await` runs synchronously. `async` does not mean "runs in the background".

### Puzzle 3: timers and promises nested inside each other

```js
setTimeout(() => {
  console.log('t1');
  Promise.resolve().then(() => console.log('p-in-t1'));
}, 0);
setTimeout(() => console.log('t2'), 0);
Promise.resolve().then(() => {
  console.log('p1');
  setTimeout(() => console.log('t-in-p1'), 0);
});
```

```text
p1         ← microtask after the script task
t1         ← task 1
p-in-t1    ← microtasks drain after EACH task, before t2
t2         ← task 2
t-in-p1    ← queued last (during the microtask), runs last
```

(Node 11+ matches browsers here. Very old Node ran all expired timers before microtasks.)

### Puzzle 4: interleaved chains

```js
Promise.resolve().then(() => console.log('A1')).then(() => console.log('A2'));
Promise.resolve().then(() => console.log('B1')).then(() => console.log('B2'));
// → A1, B1, A2, B2
```

Each `.then` handler only queues the next one when it finishes, so the two chains alternate one step at a time.

### Puzzle 5 (advanced): returning a promise from `then`

```js
Promise.resolve()
  .then(() => { console.log(0); return Promise.resolve(4); })
  .then(x => console.log(x));

Promise.resolve()
  .then(() => console.log(1))
  .then(() => console.log(2))
  .then(() => console.log(3))
  .then(() => console.log(5))
  .then(() => console.log(6));
// → 0 1 2 3 4 5 6
```

Returning a promise (thenable) from a handler costs **two extra microtask ticks** (one to call its `then`, one for it to resolve the outer promise), so `4` slides behind `3`. Interview trivia; never rely on tick counts in real code.

## 6. Why Long Tasks Freeze the UI

The browser cannot paint or run click handlers while your task is on the stack. A task over **50 ms** is a "long task" (Chrome DevTools marks it red) and hurts responsiveness (INP).

```js
button.addEventListener('click', () => {
  status.textContent = 'Calculating...';   // DOM updated, but NOT painted yet
  const start = Date.now();
  while (Date.now() - start < 3000) {}     // 3 s of blocking work
  status.textContent = 'Done';             // the user never sees "Calculating..."
});
```

The text change only reaches the screen at the next render step, which comes after the handler returns. By then it says `Done`.

**Fixes:** split the work into chunks (section 9), move it to a Web Worker, or do it on the server.

## 7. `requestAnimationFrame`

`requestAnimationFrame(cb)` runs `cb` just **before the next paint**, typically 60 times a second (matches the display refresh rate, e.g. 120 Hz screens get 120 calls). It is the right place for visual updates and animations.

```js
const bar = document.querySelector('#progress');
let width = 0;

function step(timestamp) {                  // high-resolution time in ms
  width += 2;
  bar.style.width = `${width}%`;
  if (width < 100) requestAnimationFrame(step);
}
requestAnimationFrame(step);
```

| | `setTimeout(fn, 16)` | `requestAnimationFrame(fn)` |
| --- | --- | --- |
| Synced with paint | No (may fire mid-frame, drop frames) | Yes |
| Background tab | Throttled (about 1 s) | Paused |
| Use for | Delays, polling | Animations, measuring then mutating layout |

## 8. `setTimeout` Delays Are Minimums

`setTimeout(fn, 100)` means "queue `fn` **no sooner than** 100 ms from now". It runs when the timer has expired **and** the stack is free **and** earlier tasks have run.

```js
const t0 = performance.now();
setTimeout(() => console.log(`fired after ${Math.round(performance.now() - t0)} ms`), 0);
const end = Date.now() + 500;
while (Date.now() < end) {}                 // block for 500 ms
// → fired after 500 ms  (approximately; never 0)
```

| Rule | Detail |
| --- | --- |
| `0` is not immediate | Callback waits for the current task and all microtasks |
| Nesting clamp | After 5 levels of nested timers, browsers clamp to at least 4 ms (HTML spec) |
| Background tabs | Throttled to at least 1 s; Chrome can throttle hidden pages further |
| Node | `setTimeout(fn, 0)` is treated as 1 ms |
| Max delay | Above 2^31 − 1 ms (about 24.8 days) overflows and fires almost immediately |
| `setInterval` drift | Intervals do not catch up; use a recursive `setTimeout` with a computed delay for accuracy |

## 9. Breaking Up Work

Process a big job in chunks and yield to the loop between chunks so input and paint can happen.

**Chunking with `setTimeout`**

```js
function processInChunks(items, handle, chunkSize = 500) {
  return new Promise(resolve => {
    let i = 0;
    function nextChunk() {
      const end = Math.min(i + chunkSize, items.length);
      for (; i < end; i++) handle(items[i]);
      if (i < items.length) setTimeout(nextChunk, 0);   // new task: lets the browser paint
      else resolve();
    }
    nextChunk();
  });
}

await processInChunks(bigClaimList, c => validate(c));
```

**A reusable `yieldToMain`**

```js
function yieldToMain() {
  if (globalThis.scheduler?.yield) return scheduler.yield();   // check support
  return new Promise(resolve => setTimeout(resolve, 0));
}

async function validateAll(claims) {
  let last = performance.now();
  for (const c of claims) {
    validate(c);
    if (performance.now() - last > 50) {     // yield roughly every 50 ms
      await yieldToMain();
      last = performance.now();
    }
  }
}
```

- `scheduler.yield()` (part of the Prioritized Task Scheduling API) resumes your work ahead of other queued tasks. It ships in Chromium-based browsers; check browser support (caniuse / MDN) and keep the `setTimeout` fallback.
- **Do not** yield with `await Promise.resolve()`: that only queues a microtask, which runs before rendering, so the page still freezes.
- For CPU-heavy work (parsing a huge CSV, image processing) use a **Web Worker**; chunking only keeps the UI responsive, it does not make work faster.

## 10. Node's Event Loop Phases

Node's loop (libuv) runs in phases; each phase has its own FIFO queue of callbacks.

```mermaid
flowchart LR
  TM["timers: setTimeout / setInterval"] --> PC["pending callbacks"]
  PC --> PO["poll: I/O callbacks, wait for I/O"]
  PO --> CH["check: setImmediate"]
  CH --> CL["close callbacks"]
  CL --> TM
```

| Phase | Runs |
| --- | --- |
| timers | Expired `setTimeout` / `setInterval` callbacks |
| pending callbacks | Some deferred system I/O callbacks |
| poll | Most I/O callbacks (fs, sockets); waits here when idle |
| check | `setImmediate` callbacks |
| close callbacks | `'close'` events, e.g. `socket.on('close')` |

**Between every callback** (Node 11+), Node drains: first the `process.nextTick` queue, then the promise microtask queue.

```js
// main.cjs (CommonJS)
setTimeout(() => console.log('timeout'), 0);
setImmediate(() => console.log('immediate'));
Promise.resolve().then(() => console.log('promise'));
process.nextTick(() => console.log('nextTick'));
console.log('sync');
```

```text
sync
nextTick
promise
timeout      ← timeout vs immediate order is NOT guaranteed in the main module
immediate
```

- **`process.nextTick` vs microtasks:** in a CommonJS script, `nextTick` callbacks run before promise callbacks. In an ES module the module body itself runs inside promise machinery, so `promise` can log before `nextTick`. Prefer `queueMicrotask` in new code; it is standard and portable.
- **`setTimeout` vs `setImmediate`:** inside an I/O callback, `setImmediate` always runs first (check phase comes right after poll). In the main module the order depends on process timing.
- Recursive `process.nextTick` starves I/O exactly like recursive microtasks starve rendering.

## 11. Comparison with C# async and Threads

| Topic | C# / .NET | JavaScript |
| --- | --- | --- |
| Threads running your code | Many (thread pool) | One per realm (page, worker, Node process) |
| Where `await` resumes | Captured `SynchronizationContext` or a pool thread | Always the same thread, as a microtask |
| `ConfigureAwait(false)` | Matters in UI/library code | Does not exist; nothing to configure |
| Shared-state races | Yes: `lock`, `Interlocked`, concurrent collections | Not between JS statements; but logical races across `await`s still happen |
| CPU-bound parallelism | `Task.Run`, `Parallel.For`, PLINQ | Web Workers / `worker_threads` (message passing) |
| Blocking wait | `.Result`, `.Wait()` (deadlock risk) | Not possible; you can only `await` |
| UI thread | WPF/WinForms dispatcher | Browser main thread (same idea: do not block it) |
| Timers | `System.Threading.Timer`, `Task.Delay` | `setTimeout`, `setInterval` |
| "Yield to let UI update" | `await Task.Yield()` / `Dispatcher.Yield` | `await scheduler.yield()` or `setTimeout` |

**Logical race example:** each `await` is a point where other code may run and change state.

```js
let balance = 100000;
async function pay(amount) {
  const current = balance;            // read
  await saveToServer(amount);         // other handlers run here
  balance = current - amount;         // write a stale value
}
pay(30000); pay(20000);               // final balance 80000, not 50000
```

## 12. Practice

**1. Predict the output.**

```js
console.log('a');
setTimeout(() => console.log('b'), 0);
Promise.resolve().then(() => console.log('c')).then(() => console.log('d'));
queueMicrotask(() => console.log('e'));
console.log('f');
```

```js
// Solution: a, f, c, e, d, b
// c and e are queued during the script; d is queued only after c runs, so after e.
```

**2. Predict the output with async functions.**

```js
async function load() {
  console.log('load start');
  await null;
  console.log('load end');
}
console.log('x');
load();
console.log('y');
```

```js
// Solution: x, load start, y, load end
// Code before the first await is synchronous; await null still defers the rest.
```

**3. Make the "Calculating..." message visible before a blocking calculation.**

```js
// Solution: let the browser paint first, then run the work in a later task.
button.addEventListener('click', () => {
  status.textContent = 'Calculating...';
  requestAnimationFrame(() => {        // runs before the next paint
    setTimeout(() => {                 // runs after that paint
      heavyCalculation();
      status.textContent = 'Done';
    }, 0);
  });
});
```

**4. Sum 1,000,000 claim amounts without freezing the page.**

```js
// Solution
async function sumAmounts(amounts) {
  let total = 0;
  for (let i = 0; i < amounts.length; i++) {
    total += amounts[i];
    if (i % 50000 === 0) await new Promise(r => setTimeout(r, 0));  // yield as a task
  }
  return total;
}
```

**5. Node: what logs first inside an I/O callback?**

```js
const fs = require('node:fs');
fs.readFile(__filename, () => {
  setTimeout(() => console.log('timeout'), 0);
  setImmediate(() => console.log('immediate'));
});
// Solution: immediate, then timeout (check phase follows poll; timers come next turn).
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- One call stack per thread; functions run to completion and cannot be interrupted.
- Slow work (timers, network, I/O) happens in the host; callbacks come back through queues.
- Each loop turn: one task, then **all** microtasks, then possibly a render.
- Promise reactions, `await` continuations and `queueMicrotask` are microtasks; timers, I/O and UI events are tasks.
- Code in an `async` function runs synchronously until the first `await`.
- `setTimeout(fn, 0)` is a minimum delay, not "now"; browsers clamp nested timers and throttle background tabs.
- Long tasks (over 50 ms) block input and painting; chunk work, yield with a task, or use a Worker.
- `requestAnimationFrame` is for visual updates, synced with paint.
- Node runs phases (timers, poll, check...) and drains `nextTick` then promise microtasks between callbacks.
- No thread races between JS statements, but state can change across `await` points.

**Cheat sheet**

```js
// Queue types
setTimeout(fn, 0);                   // task (macrotask), min delay
setInterval(fn, 1000);               // repeating task
queueMicrotask(fn);                  // microtask
Promise.resolve().then(fn);          // microtask
requestAnimationFrame(fn);           // before next paint (browser)
setImmediate(fn);                    // Node: check phase
process.nextTick(fn);                // Node: before promise microtasks (CommonJS)

// Order: sync code → microtasks (all) → render? → next task
// Yield to the browser (allow paint/input):
const yieldToMain = () =>
  globalThis.scheduler?.yield ? scheduler.yield() : new Promise(r => setTimeout(r, 0));

// NOT a real yield (microtask, still blocks paint):
await Promise.resolve();
```

**Checklist**

- [ ] Draw the loop: stack, host APIs, task queue, microtask queue, render
- [ ] Trace the 1/5/3/4/2 puzzle without running it
- [ ] Explain why code before the first `await` is synchronous
- [ ] Explain why microtasks can starve rendering
- [ ] Use `requestAnimationFrame` for an animation
- [ ] Break a long loop into chunks with a task-based yield
- [ ] Name Node's main loop phases and where `setImmediate` runs
- [ ] Explain `process.nextTick` vs `queueMicrotask`
- [ ] Compare JS await continuations with C# thread-pool continuations

**Interview questions (short answers)**

1. **Is JavaScript single-threaded?** Your JS code runs on one thread per realm; the host (browser, libuv) uses other threads for I/O and timers, and Workers give extra JS threads.
2. **What is the event loop?** The host loop that takes one task when the stack is empty, runs it, drains microtasks, and renders when a frame is due.
3. **Task vs microtask?** Tasks (timers, I/O, events) run one per turn; microtasks (promise reactions, `await`, `queueMicrotask`) all run right after the current task, before rendering.
4. **Output of `log(1); setTimeout(log 2); Promise.then(log 3); log(4)`?** 1, 4, 3, 2.
5. **Does `setTimeout(fn, 0)` run immediately?** No; after the current task and all microtasks, and at least the clamped minimum delay.
6. **Why does a long loop freeze the page?** Run-to-completion: the browser cannot render or handle input until the stack is empty.
7. **When does code after `await` run?** As a microtask once the awaited promise settles.
8. **What is `requestAnimationFrame` for?** Running visual updates right before the next paint, synced to the display refresh rate.
9. **How do you keep the UI responsive during heavy work?** Chunk it and yield with a task (`setTimeout`, `scheduler.yield`), or move it to a Web Worker.
10. **Why is `await Promise.resolve()` not a good yield?** It queues a microtask, which runs before rendering, so the page still cannot paint.
11. **Name Node's event loop phases.** Timers, pending callbacks, (idle/prepare), poll, check, close callbacks.
12. **`process.nextTick` vs `setImmediate`?** `nextTick` runs before the loop continues (before promises in CommonJS); `setImmediate` runs in the check phase of the next iteration.
13. **`setTimeout` vs `setImmediate` in Node?** Order is random in the main module; inside an I/O callback `setImmediate` runs first.
14. **Can two JS functions race on a variable?** Not mid-statement, but state read before an `await` can be stale after it (logical race).
15. **How does this differ from C#?** C# continuations can resume on pool threads with true parallelism; JS continuations always resume on the single thread, so there is no `ConfigureAwait` and no `lock`.
