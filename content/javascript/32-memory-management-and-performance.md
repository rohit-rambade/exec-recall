# Memory Management & Performance

How JavaScript frees memory, the usual ways front-end code leaks it and how to find leaks in DevTools, then the performance toolkit: debounce and throttle, layout thrashing, `requestAnimationFrame`, virtual lists, Web Workers, measuring, Core Web Vitals and bundle size.

## 1. How Garbage Collection Works

JavaScript has automatic memory management. You allocate by creating values; the engine's **garbage collector (GC)** frees memory that can no longer be reached. There is no `free`, `delete` for objects, or `Dispose` for memory.

**Reachability**

A value is kept alive if it is reachable from a **root**:

- Global object (`window`, `globalThis`) and module-level variables
- The current call stack (local variables and parameters of running functions)
- Closures captured by reachable functions
- Things the browser holds: DOM tree, active timers, event listeners on live targets, pending promises' callbacks, observers

```js
let claim = { id: 1002, history: new Array(1_000_000).fill(0) };
let alias = claim;      // two references
claim = null;           // still reachable through alias
alias = null;           // unreachable now: eligible for collection (at some later time)
```

`delete obj.prop` removes a property; it does not free memory directly. Memory is freed only when the value becomes unreachable and the GC runs.

**Mark-and-sweep**

```mermaid
flowchart LR
  R["Roots"] --> A["claims array"]
  A --> B["claim 1002"]
  A --> C["claim 1007"]
  X["old filter result"] --> Y["detached rows"]
```

1. **Mark**: start from roots and mark everything reachable (`claims array`, `claim 1002`, `claim 1007`).
2. **Sweep**: everything not marked (`old filter result`, `detached rows`) is freed.

Cycles are not a problem: two objects referencing each other but unreachable from roots are both collected. (Old reference-counting collectors in IE leaked on DOM/JS cycles; modern engines don't.)

**Generational idea**

Most objects die young (temporary arrays from `map`/`filter`, event objects). V8 splits the heap:

| Space | Contents | Collection |
| --- | --- | --- |
| Young generation (nursery) | New objects | Frequent, fast "scavenges" (copying survivors out) |
| Old generation | Objects that survived a few scavenges | Less frequent mark-sweep-compact, mostly incremental and concurrent |

GC work is mostly done in parallel threads or in small increments, but it still costs main-thread time. Allocating huge numbers of short-lived objects in a hot loop (or per animation frame) causes GC pressure and jank.

**Coming from C#**: the .NET GC is also generational (Gen 0/1/2) and tracing. Differences: JS has no way to free memory deterministically (the newer `using` declarations from Explicit Resource Management dispose *resources* such as handles, like C# `using`, not memory; they ship in recent Chromium and Node 24, so check browser support on caniuse / MDN), no `GC.Collect()`, no finalizers you should rely on (`FinalizationRegistry` exists but callbacks are not guaranteed), and no value types/structs.

## 2. Common Leaks and Their Fixes

A leak in JS = memory that is **still reachable** but no longer needed. The GC can't help because, from its point of view, you might still use it.

**1. Forgotten event listeners on long-lived targets**

```js
// LEAK: each time the claim panel opens, a new resize listener captures the panel + data
function openPanel(claim) {
  const panel = buildPanel(claim);
  window.addEventListener('resize', () => layout(panel, claim));
}

// FIX: tie listeners to the component's lifetime with AbortController
function openPanel(claim) {
  const panel = buildPanel(claim);
  const controller = new AbortController();
  window.addEventListener('resize', () => layout(panel, claim), { signal: controller.signal });
  return function close() {
    panel.remove();
    controller.abort();          // removes every listener registered with this signal
  };
}
```

**2. Timers that never stop**

```js
// LEAK: polling continues after leaving the dashboard; closure keeps rows alive
const id = setInterval(() => refresh(rows), 5000);

// FIX: clear it when done (and don't start twice)
let pollId = null;
function startPolling() {
  if (pollId !== null) return;
  pollId = setInterval(refresh, 5000);
}
function stopPolling() {
  clearInterval(pollId);
  pollId = null;
}
document.addEventListener('visibilitychange', () => (document.hidden ? stopPolling() : startPolling()));
```

**3. Closures holding big data**

```js
// LEAK-ish: the returned function only needs a count, but captures the whole report
function makeCounter(report) {           // report: 50 MB of rows
  return () => report.rows.length;
}

// FIX: capture only what you need
function makeCounter(report) {
  const count = report.rows.length;
  return () => count;                    // report can be collected
}
```

Engines can share one closure context between functions created in the same scope, so a big variable used by *any* inner function can be retained by *all* of them. Keeping large data out of long-lived closures avoids surprises.

**4. Detached DOM nodes**

A node removed from the document but still referenced from JS (and everything under it) cannot be collected.

```js
// LEAK: cache of rows keeps old table rows alive after re-render
const rowCache = [];
function renderRows(claims) {
  tbody.replaceChildren(...claims.map(c => {
    const tr = buildRow(c);
    rowCache.push(tr);                   // grows forever and holds detached <tr>s
    return tr;
  }));
}

// FIX: don't keep references, or key them by the live object with WeakMap
const rowFor = new WeakMap();            // claim object -> <tr>; entry disappears with the claim
```

**5. Growing caches and global Maps**

```js
// LEAK: unbounded memo cache keyed by search term
const cache = new Map();
async function search(term) {
  if (!cache.has(term)) cache.set(term, await fetchResults(term));
  return cache.get(term);
}

// FIX A: bound it (simple LRU using Map insertion order)
const MAX = 50;
function remember(key, value) {
  cache.delete(key);
  cache.set(key, value);                         // most recent at the end
  if (cache.size > MAX) cache.delete(cache.keys().next().value);   // drop the oldest
}

// FIX B: if the key is an object whose lifetime defines the entry, use WeakMap
const metadata = new WeakMap();
metadata.set(claimObject, { lastViewed: Date.now() });   // freed when claimObject is unreachable
```

| Leak | Fix |
| --- | --- |
| Listener on `window`/`document`/store | `{ signal }` + `controller.abort()`, `removeEventListener`, `{ once: true }` |
| `setInterval`/`setTimeout` loops | `clearInterval`/`clearTimeout` on teardown |
| Observers | `observer.disconnect()` |
| Closures over big data | Capture only what's needed |
| Detached DOM | Drop references; `WeakMap`/`WeakRef` for associations |
| Unbounded `Map`/array caches | Size limit (LRU), TTL, or `WeakMap` |
| Accidental globals | Modules and strict mode (assigning an undeclared variable throws) |
| `console.log(bigObject)` | DevTools keeps logged objects alive while the console is open |

`WeakMap` keys must be objects (or non-registered symbols, ES2023); entries don't keep keys alive and the map is not iterable. See *Maps, Sets, WeakMap & WeakSet*.

## 3. Finding Leaks with DevTools

Chrome/Edge DevTools → **Memory** panel.

**Heap snapshot comparison (the main technique)**

1. Load the page, do the action once (warm-up), click the trash-can icon (collect garbage).
2. Take **Snapshot 1**.
3. Repeat the suspect action several times (open and close the claim panel 10 times).
4. Collect garbage, take **Snapshot 2**.
5. In Snapshot 2, choose **Comparison** view against Snapshot 1. Sort by **# Delta** or **Size Delta**.
6. Look for counts that grew by ~10 (one per repetition): `Detached HTMLTableRowElement`, your own class names, `(closure)`, arrays.
7. Select an object and read the **Retainers** pane bottom-up: it shows the reference path keeping it alive (for example `Window → listeners → (closure) → context → panel`).

Type `Detached` into the class filter to list detached DOM trees directly.

**Allocation instrumentation on timeline**

Records allocations over time as blue bars; bars that stay blue after GC are objects still alive. Good for "what is allocated when I click this?".

**Other tools**

| Tool | Use |
| --- | --- |
| Performance panel with the Memory checkbox | JS heap, DOM node and listener counts over time; a sawtooth that keeps climbing = leak |
| `performance.memory` (Chromium only, non-standard) | Rough heap size in code |
| Task Manager (Shift+Esc in Chrome) | Memory per tab |
| Node.js: `node --inspect` + Chrome DevTools, `--heapsnapshot-signal`, `process.memoryUsage()` | Same snapshots for servers |

Memory going up is normal; memory that keeps going up after repeated, identical actions and forced GC is a leak.

## 4. Debouncing and Throttling

Both limit how often a function runs in response to rapid events.

| | Debounce | Throttle |
| --- | --- | --- |
| Runs | Once, after events **stop** for N ms | At most once every N ms **while** events continue |
| Good for | Search box, autosave, resize end | Scroll position, `pointermove`, analytics |
| Rapid input for 1 s, N = 200 | 1 call (at ~1.2 s) | ~5 calls |

**Debounce (with cancel and flush)**

```js
function debounce(fn, wait = 250) {
  let timer = null;
  let lastArgs, lastThis;

  function debounced(...args) {
    lastArgs = args;
    lastThis = this;
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn.apply(lastThis, lastArgs); }, wait);
  }
  debounced.cancel = () => { clearTimeout(timer); timer = null; };
  debounced.flush = () => {
    if (timer !== null) { clearTimeout(timer); timer = null; fn.apply(lastThis, lastArgs); }
  };
  return debounced;
}

const saveDraft = debounce(draft => localStorage.setItem('claim-draft', JSON.stringify(draft)), 500);
window.addEventListener('pagehide', () => saveDraft.flush());   // don't lose the last edit
```

**Throttle (leading + trailing call)**

```js
function throttle(fn, wait = 100) {
  let last = 0;
  let timer = null;
  let lastArgs, lastThis;

  return function throttled(...args) {
    lastArgs = args;
    lastThis = this;
    const now = performance.now();
    const remaining = wait - (now - last);

    if (remaining <= 0) {                 // enough time passed: run now (leading)
      clearTimeout(timer);
      timer = null;
      last = now;
      fn.apply(lastThis, lastArgs);
    } else if (timer === null) {          // schedule one trailing call with the latest args
      timer = setTimeout(() => {
        last = performance.now();
        timer = null;
        fn.apply(lastThis, lastArgs);
      }, remaining);
    }
  };
}

window.addEventListener('scroll', throttle(() => {
  header.classList.toggle('shadow', window.scrollY > 0);
}, 100), { passive: true });
```

For visual updates tied to scrolling or pointer movement, throttling to animation frames (section 6) is often better than a fixed interval.

## 5. Avoiding Layout Thrashing

The browser renders in stages: **JS → Style → Layout → Paint → Composite**. Changing styles invalidates layout; *reading* a layout property (`offsetHeight`, `getBoundingClientRect()`, `scrollTop`, `clientWidth`, `getComputedStyle`) forces the browser to compute layout **synchronously** if it is dirty.

Alternating writes and reads in a loop forces a layout on every iteration: **layout thrashing** (forced synchronous layout).

```js
// BAD: read → write → read → write... one forced layout per row
for (const row of rows) {
  const h = row.offsetHeight;             // READ (forces layout because the previous write dirtied it)
  row.style.height = `${h + 10}px`;       // WRITE
}

// GOOD: batch all reads, then all writes → one layout
const heights = rows.map(row => row.offsetHeight);           // reads
rows.forEach((row, i) => { row.style.height = `${heights[i] + 10}px`; });   // writes
```

**Other rendering tips**

- Build many nodes in a `DocumentFragment` (or a detached element) and insert once; `replaceChildren(...)` replaces in one go.
- Toggle a class instead of setting many inline styles.
- Animate `transform` and `opacity` (compositor-only) rather than `top`, `left`, `width`, `height` (layout).
- `content-visibility: auto` on long off-screen sections lets the browser skip their rendering work.
- DevTools Performance panel marks forced reflows with a red triangle and "Forced reflow is a likely performance bottleneck".

## 6. requestAnimationFrame

`requestAnimationFrame(cb)` runs `cb` right before the next repaint (usually 60 times a second, more on high-refresh screens). It pauses in background tabs.

```js
// Animate a progress bar to the approved percentage
function animateBar(bar, toPercent, duration = 600) {
  const start = performance.now();
  function frame(now) {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - (1 - t) ** 3;                           // ease-out cubic
    bar.style.transform = `scaleX(${(eased * toPercent) / 100})`;
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
animateBar(document.querySelector('.bar'), (360000 / 605000) * 100);   // ≈ 59.5%
```

```js
// rAF-throttle: at most one DOM update per frame, however many pointermove events arrive
let pending = null;
document.addEventListener('pointermove', e => {
  const firstInFrame = pending === null;
  pending = { x: e.clientX, y: e.clientY };
  if (firstInFrame) {
    requestAnimationFrame(() => {
      tooltip.style.transform = `translate(${pending.x}px, ${pending.y}px)`;
      pending = null;
    });
  }
});
```

Use `setTimeout` for "later", `requestAnimationFrame` for "before the next paint", and CSS transitions/animations when possible (they can run off the main thread). Cancel with `cancelAnimationFrame(id)`.

## 7. Virtualising Long Lists

Rendering 50,000 claim rows creates 50,000+ DOM nodes: slow first render, heavy memory, slow style recalculation. **Virtualisation (windowing)** renders only the rows visible in the viewport plus a small buffer, and positions them inside a tall spacer.

```js
function virtualList(container, items, { rowHeight = 36, overscan = 5, renderRow }) {
  const spacer = document.createElement('div');
  spacer.style.cssText = `position:relative;height:${items.length * rowHeight}px`;
  container.replaceChildren(spacer);
  container.style.overflowY = 'auto';

  function update() {
    const first = Math.max(0, Math.floor(container.scrollTop / rowHeight) - overscan);
    const visibleCount = Math.ceil(container.clientHeight / rowHeight) + overscan * 2;
    const last = Math.min(items.length, first + visibleCount);

    const fragment = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      const row = renderRow(items[i]);                         // must use textContent
      row.style.cssText = `position:absolute;top:${i * rowHeight}px;left:0;right:0;height:${rowHeight}px`;
      fragment.append(row);
    }
    spacer.replaceChildren(fragment);
  }

  let scheduled = false;
  container.addEventListener('scroll', () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; update(); });
  }, { passive: true });

  update();
}
// 50,000 items, 600px tall container → ~27 rows in the DOM at any time
```

Trade-offs: fixed row heights are simplest (variable heights need measuring); Ctrl+F can't find off-screen rows; screen readers see only rendered rows (set `aria-rowcount`/`aria-rowindex` on table-like grids). Alternatives: pagination (see *Building a Vanilla JS App*), infinite scroll, or libraries such as TanStack Virtual.

## 8. Web Workers for CPU Work

JavaScript on the page runs on one main thread, which also handles input and rendering. Any task over ~50 ms is a **long task** that delays clicks and typing. Move CPU-heavy work (parsing a big CSV of claims, scoring, image processing, crypto) to a worker.

```js
// stats-worker.js
self.onmessage = ({ data: claims }) => {
  const byHospital = {};
  for (const c of claims) {
    const h = (byHospital[c.hospital] ??= { count: 0, amount: 0 });
    h.count++;
    h.amount += c.amount;
  }
  self.postMessage(byHospital);
};

// main.js
const worker = new Worker(new URL('./stats-worker.js', import.meta.url), { type: 'module' });
worker.onmessage = e => console.log(e.data);
worker.postMessage(claims);
// → { 'City Care': { count: 3, amount: 145000 }, Lifeline: { count: 2, amount: 150000 },
//     'Apollo Plus': { count: 2, amount: 310000 } }
```

If a worker is overkill, **break up the work** so the browser can handle input between chunks:

```js
async function processInChunks(items, fn, chunkSize = 500) {
  for (let i = 0; i < items.length; i += chunkSize) {
    items.slice(i, i + chunkSize).forEach(fn);
    await (globalThis.scheduler?.yield?.() ?? new Promise(r => setTimeout(r, 0)));   // yield to the event loop
  }
}
```

`scheduler.yield()` is newer (Chromium first); the `setTimeout` fallback works everywhere. See *Browser Storage & APIs* for worker details and *The Event Loop* for tasks and microtasks.

## 9. Measuring: performance.now() and the Performance Panel

**Rule one: measure before optimising.** Guesses about what is slow are usually wrong.

```js
const t0 = performance.now();                 // high-resolution ms since page start (monotonic)
const result = sortClaims(bigList, { key: 'amount', dir: 'desc' });
const t1 = performance.now();
console.log(`sort took ${(t1 - t0).toFixed(1)} ms`);

// Named marks and measures show up in the DevTools Performance panel timeline
performance.mark('render-start');
render(state, dom);
performance.mark('render-end');
performance.measure('render', 'render-start', 'render-end');
console.log(performance.getEntriesByName('render')[0].duration);

console.time('filter'); applyFilters(); console.timeEnd('filter');   // → filter: 3.2 ms (example)
```

Use `performance.now()`, not `Date.now()`: it is monotonic (not affected by clock changes) and sub-millisecond (browsers coarsen it slightly for security).

**Performance panel workflow**

1. Open DevTools → Performance. Enable CPU throttling (4x slowdown) to mimic a mid-range phone.
2. Record, perform the slow interaction, stop.
3. Look at the **Main** track: long tasks have a red corner. Click one, open **Bottom-Up** or **Call Tree** to see which functions took the time.
4. Purple blocks = style/layout, green = paint. Lots of purple inside JS = layout thrashing.
5. Fix, re-record, compare.

**Lighthouse** (DevTools tab) gives a lab audit with Core Web Vitals and suggestions. For real users, collect field data with the `web-vitals` library or `PerformanceObserver`.

## 10. Core Web Vitals

Google's user-centred metrics. Thresholds below are the "good" values at the 75th percentile of page loads, as published on web.dev (check there for current values).

| Metric | Measures | Good | Common fixes |
| --- | --- | --- | --- |
| **LCP** Largest Contentful Paint | Loading: when the biggest visible element (hero image, main heading, big table) is rendered | ≤ 2.5 s | Faster server/CDN, preload the LCP image, avoid render-blocking JS/CSS, don't lazy-load the LCP image |
| **INP** Interaction to Next Paint | Responsiveness: delay from a click/tap/key to the next frame, worst-ish interaction of the visit | ≤ 200 ms | Break up long tasks, yield, move work to workers, smaller handlers, less DOM |
| **CLS** Cumulative Layout Shift | Visual stability: unexpected movement of content | ≤ 0.1 | Set `width`/`height` or `aspect-ratio` on images, reserve space for banners/ads, avoid inserting content above existing content |

INP replaced FID (First Input Delay) as a Core Web Vital in March 2024.

```js
// Field measurement with the web-vitals library (npm i web-vitals)
import { onLCP, onINP, onCLS } from 'web-vitals';
const send = metric => navigator.sendBeacon('/api/vitals', JSON.stringify({ name: metric.name, value: metric.value }));
onLCP(send); onINP(send); onCLS(send);
```

```js
// Observe long tasks directly (Chromium)
new PerformanceObserver(list => {
  for (const entry of list.getEntries()) console.warn('Long task', Math.round(entry.duration), 'ms');
}).observe({ type: 'longtask', buffered: true });
```

## 11. Bundle Size and Lazy Loading

Every KB of JavaScript must be downloaded, parsed, compiled and executed, which hurts LCP and INP on slower devices.

**Measure**: your bundler's report (`vite build` output, `rollup-plugin-visualizer`, `webpack-bundle-analyzer`), DevTools **Coverage** tab (unused bytes), and bundlephobia.com before adding a dependency.

**Reduce**

- Import only what you use from ES-module libraries so **tree shaking** can drop the rest: `import { debounce } from 'lodash-es'`, not `import _ from 'lodash'`.
- Prefer platform features over libraries: `Intl` instead of moment.js, `fetch` instead of axios for simple cases, `structuredClone` instead of a deep-clone package.
- Minify and compress (Brotli/gzip) on the server.

**Lazy load with dynamic `import()`**

```js
// The PDF export code (and its big library) loads only when the user asks for it
exportBtn.addEventListener('click', async () => {
  exportBtn.disabled = true;
  try {
    const { exportClaimsPdf } = await import('./export-pdf.js');   // separate chunk
    await exportClaimsPdf(store.get().claims);
  } finally {
    exportBtn.disabled = false;
  }
});
```

```html
<img src="hospital-map.png" loading="lazy" width="800" height="400" alt="Network hospitals">
<script type="module" src="main.js"></script>     <!-- deferred: doesn't block parsing -->
<link rel="modulepreload" href="api.js">          <!-- fetch a module early -->
```

Bundlers turn each dynamic `import()` into a separate chunk (route-based splitting in React is the same idea with `React.lazy`). See *Modules* and *Tooling: npm, Bundlers & Linting*.

## 12. Practice

**1. Fix the leak.** This module adds a listener every time `showToast` is called.

```js
// Before
function showToast(msg) {
  const toast = createToast(msg);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') toast.remove(); });
}

// After
function showToast(msg) {
  const toast = createToast(msg);
  const ac = new AbortController();
  const close = () => { toast.remove(); ac.abort(); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); }, { signal: ac.signal });
  setTimeout(close, 5000);
}
```

**2. Bounded cache.** Write `memoize(fn, max)` that keeps at most `max` results (LRU).

```js
function memoize(fn, max = 100) {
  const cache = new Map();
  return arg => {
    if (cache.has(arg)) {
      const v = cache.get(arg);
      cache.delete(arg); cache.set(arg, v);      // mark as recently used
      return v;
    }
    const v = fn(arg);
    cache.set(arg, v);
    if (cache.size > max) cache.delete(cache.keys().next().value);
    return v;
  };
}
```

**3. Remove layout thrashing.** Set every card's width to the widest card's width.

```js
const cards = [...document.querySelectorAll('.card')];
const widest = Math.max(...cards.map(c => c.offsetWidth));   // all reads first
cards.forEach(c => { c.style.width = `${widest}px`; });     // then all writes
```

**4. Time two implementations.** Compare `filter().map()` against a single loop on 1,000,000 claims.

```js
function time(label, fn) {
  const t0 = performance.now();
  const r = fn();
  console.log(label, (performance.now() - t0).toFixed(1), 'ms');
  return r;
}
time('filter+map', () => big.filter(c => c.status === 'Pending').map(c => c.amount));
time('loop', () => { const out = []; for (const c of big) if (c.status === 'Pending') out.push(c.amount); return out; });
// Run several times; the first run includes JIT warm-up. Differences are often small: prefer readability.
```

**5. Lazy-load a chart module.** Load `./chart.js` only when the "Show chart" details element opens.

```js
document.querySelector('#chart-section').addEventListener('toggle', async e => {
  if (!e.target.open || e.target.dataset.loaded) return;
  const { drawChart } = await import('./chart.js');
  drawChart(e.target.querySelector('canvas'), claims);
  e.target.dataset.loaded = 'true';
});
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- GC frees unreachable values; reachability starts from globals, the stack, closures and browser-held references.
- Mark-and-sweep handles cycles; V8 is generational (young objects collected often and cheaply).
- A JS leak is memory that is still reachable but unused: listeners, timers, observers, closures, detached DOM, unbounded caches.
- `AbortController` signals, `clearInterval`, `disconnect()` and `WeakMap` are the standard fixes.
- Find leaks by comparing heap snapshots after repeating an action, then reading the retainers path.
- Debounce = run after a pause; throttle = run at most every N ms; rAF-throttle for visual updates.
- Batch DOM reads before writes to avoid forced synchronous layout.
- Animate `transform`/`opacity`; use `requestAnimationFrame` for per-frame JS.
- Virtualise very long lists; paginate where it suits the UX.
- Keep tasks under ~50 ms: chunk and yield, or use a Web Worker.
- Measure with `performance.now()`, marks/measures and the Performance panel before optimising.
- Core Web Vitals: LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 (check web.dev for current guidance).
- Smaller bundles: tree-shakeable imports, platform APIs, dynamic `import()` for rarely used features.

**Cheat sheet**

```js
const ac = new AbortController(); target.addEventListener('x', fn, { signal: ac.signal }); ac.abort();
clearInterval(id); observer.disconnect(); const meta = new WeakMap();

const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const throttle = (fn, ms) => { let last = 0; return (...a) => { const n = performance.now(); if (n - last >= ms) { last = n; fn(...a); } }; };

const hs = els.map(e => e.offsetHeight); els.forEach((e, i) => (e.style.height = hs[i] + 'px'));  // read, then write
requestAnimationFrame(t => { /* one visual update */ });

const t0 = performance.now(); work(); console.log(performance.now() - t0);
performance.mark('a'); work(); performance.mark('b'); performance.measure('work', 'a', 'b');
await (globalThis.scheduler?.yield?.() ?? new Promise(r => setTimeout(r)));

const { heavy } = await import('./heavy.js');
```

**Checklist**

- [ ] Explain reachability and mark-and-sweep
- [ ] Name five common front-end leaks and the fix for each
- [ ] Find a detached DOM leak with heap snapshot comparison
- [ ] Implement debounce and throttle from memory
- [ ] Spot and fix layout thrashing
- [ ] Use `requestAnimationFrame` to batch visual updates
- [ ] Describe how list virtualisation works
- [ ] Move a CPU-heavy task to a worker or chunk it with yielding
- [ ] Define LCP, INP and CLS with their "good" thresholds
- [ ] Split rarely used code with dynamic `import()`

**Interview questions (short answers)**

1. **How does JavaScript garbage collection work?** A tracing GC marks everything reachable from roots (globals, stack, closures) and frees the rest; V8 adds generations and incremental/concurrent marking.
2. **Can circular references leak?** Not in modern engines; unreachable cycles are collected by mark-and-sweep.
3. **What is a memory leak in JavaScript?** Memory still reachable from a root but no longer needed, so the GC can't free it.
4. **Common causes of leaks in SPAs?** Listeners on `window`/`document`, uncleared intervals, observers, closures over big data, detached DOM nodes, unbounded caches.
5. **What is a detached DOM node?** An element removed from the document but still referenced from JS, keeping it and its subtree in memory.
6. **Why use `WeakMap` for caches keyed by objects?** Entries don't keep keys alive; when the key object is unreachable the entry goes away.
7. **How do you find a leak?** Repeat an action, force GC, compare heap snapshots, inspect retainers of objects whose count grew.
8. **Debounce vs throttle?** Debounce runs once after events stop; throttle runs at a fixed maximum rate while events continue.
9. **What is layout thrashing?** Interleaving DOM writes and layout reads so the browser recalculates layout repeatedly; fix by batching reads then writes.
10. **Why use `requestAnimationFrame` over `setTimeout` for animation?** It syncs with the display refresh, avoids wasted frames and pauses in background tabs.
11. **What is list virtualisation?** Rendering only visible rows of a long list inside a full-height spacer, updating them on scroll.
12. **What is a long task and why does it matter?** A main-thread task over 50 ms; it blocks input and rendering, hurting INP.
13. **What are the Core Web Vitals?** LCP (loading, ≤ 2.5 s), INP (responsiveness, ≤ 200 ms), CLS (visual stability, ≤ 0.1).
14. **Why `performance.now()` instead of `Date.now()` for timing?** It is monotonic and high-resolution.
15. **How do you reduce bundle size?** Tree-shakeable imports, fewer/lighter dependencies, platform APIs, code splitting with dynamic `import()`, minification and compression.
