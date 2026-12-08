# Browser Storage & APIs

Where to keep data in the browser (localStorage, sessionStorage, cookies, IndexedDB, Cache API) and the safety rules around tokens, followed by a tour of the browser APIs you use most: observers, clipboard, geolocation, notifications, history, online status, Web Workers and Service Workers.

## 1. Storage Options at a Glance

| Storage | Capacity (approx.) | Lifetime | Scope | API | Sent to server? |
| --- | --- | --- | --- | --- | --- |
| `localStorage` | ~5 MB per origin (varies by browser) | Until cleared | Origin, all tabs | Sync, strings only | No |
| `sessionStorage` | ~5 MB per origin | Until the tab closes | Origin **and** tab | Sync, strings only | No |
| Cookies | ~4 KB per cookie, limited count per domain | Session or `Expires`/`Max-Age` | Domain + path | `document.cookie` string (or Cookie Store API) | **Yes**, on every matching request |
| IndexedDB | Large: a share of free disk (often hundreds of MB or more) | Until cleared or evicted | Origin | Async, structured data, indexes, transactions | No |
| Cache API | Same quota pool as IndexedDB | Until cleared or evicted | Origin | Async, `Request` → `Response` pairs | No (used by Service Workers) |

Limits are browser-specific and change over time. Check current figures on MDN ("Storage quotas and eviction criteria") and use `navigator.storage.estimate()` at run time:

```js
const { usage, quota } = await navigator.storage.estimate();
console.log(`${(usage / 1e6).toFixed(1)} MB used of ~${(quota / 1e6).toFixed(0)} MB`);
await navigator.storage.persist();   // ask the browser not to evict this origin's data (may be denied)
```

**Choosing**

- Small UI preferences (theme, page size, last filter) → `localStorage`.
- Per-tab draft or wizard step → `sessionStorage`.
- Auth session → `HttpOnly` cookie set by the server.
- Offline data, large lists, files/blobs → IndexedDB.
- Offline copies of HTTP responses (app shell, API GETs) → Cache API in a Service Worker.

## 2. localStorage and sessionStorage

Both implement the `Storage` interface. Keys and values are **strings**; other values are coerced with `String()`.

```js
localStorage.setItem('theme', 'dark');
localStorage.getItem('theme');        // → "dark"
localStorage.getItem('missing');      // → null
localStorage.removeItem('theme');
localStorage.clear();                 // everything for this origin
localStorage.length;                  // number of keys
localStorage.key(0);                  // key name at index

localStorage.setItem('pageSize', 25);
typeof localStorage.getItem('pageSize');      // → "string" ("25")
localStorage.setItem('filter', { status: 'Pending' });
localStorage.getItem('filter');               // → "[object Object]"  (the bug JSON helpers avoid)
```

**JSON helpers with try/catch**

`setItem` can throw (`QuotaExceededError` when full; in some private/locked-down modes, or when storage is disabled by policy, even accessing `localStorage` throws a `SecurityError`). `JSON.parse` throws on corrupted data. Wrap both.

```js
export const storage = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;                       // disabled storage or bad JSON
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      console.warn(`Could not save "${key}"`, err.name);   // QuotaExceededError, SecurityError
      return false;
    }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  },
};

storage.set('claims:filters', { status: 'Pending', search: 'ravi', pageSize: 25 });
storage.get('claims:filters', { status: 'All' });   // → { status: 'Pending', search: 'ravi', pageSize: 25 }
```

Tips: prefix keys (`claims:filters`), store a version (`{ v: 2, data }`) so you can migrate, and remember `Date` objects come back as strings after `JSON.stringify` (see *JSON & Data Handling*).

**Storage is synchronous** and runs on the main thread. Reading/writing a few KB is fine; large data blocks rendering. Use IndexedDB for anything big.

## 3. Storage Events Between Tabs

When `localStorage` changes in **another** tab of the same origin, every other tab gets a `storage` event. The tab that made the change does **not**.

```js
window.addEventListener('storage', e => {
  if (e.storageArea !== localStorage) return;
  if (e.key === 'claims:filters') {
    console.log('old:', e.oldValue, 'new:', e.newValue);   // strings (or null)
    applyFilters(JSON.parse(e.newValue ?? '{}'));
  }
  if (e.key === null) console.log('storage was cleared');
});
```

Use case: log out of every tab when one logs out (write a `logout` timestamp key). For richer tab messaging, `BroadcastChannel` is cleaner:

```js
const channel = new BroadcastChannel('claims');
channel.postMessage({ type: 'claim-approved', id: 1002 });      // other tabs receive it
channel.onmessage = e => { if (e.data.type === 'claim-approved') refresh(e.data.id); };
```

## 4. Cookies

A cookie is a small name=value pair the browser stores and sends with every matching HTTP request in the `Cookie` header.

```js
document.cookie = 'claimsView=compact; Max-Age=2592000; Path=/; SameSite=Lax; Secure';
document.cookie = 'lang=en-IN; Path=/';
document.cookie;                          // → "claimsView=compact; lang=en-IN" (all readable cookies, one string)

function getCookie(name) {
  return document.cookie
    .split('; ')
    .find(part => part.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
getCookie('lang');                        // → "en-IN"

document.cookie = 'lang=; Max-Age=0; Path=/';   // delete: same name + path, expired
```

Assigning `document.cookie` sets **one** cookie; it does not replace the others. Encode values with `encodeURIComponent`.

**Attributes**

| Attribute | Effect |
| --- | --- |
| `Expires` / `Max-Age` | Persistent cookie; without them it is a session cookie |
| `Path`, `Domain` | Which URLs receive it |
| `Secure` | Only sent over HTTPS |
| `HttpOnly` | **Not readable by JavaScript** (`document.cookie` won't show it); can only be set by the server |
| `SameSite=Strict` | Not sent on any cross-site request |
| `SameSite=Lax` | Sent on top-level navigations (link clicks) but not on cross-site sub-requests; the default in modern browsers |
| `SameSite=None` | Sent cross-site; requires `Secure` |

**Why not store tokens in localStorage**

Any script running on your page can read `localStorage`. One XSS hole (an unescaped claim note rendered with `innerHTML`, a compromised npm package, a third-party script) lets an attacker read the token and use it from anywhere until it expires.

| Token in `localStorage` | Token in `HttpOnly; Secure; SameSite` cookie |
| --- | --- |
| Readable by any script → stolen by XSS | Not readable by JS → cannot be exfiltrated by XSS |
| You attach it manually (`Authorization: Bearer`) | Browser attaches it automatically |
| Not sent automatically → no CSRF | Sent automatically → protect against CSRF (`SameSite`, anti-forgery token) |

The common recommendation for browser apps is an `HttpOnly` session cookie (often via a backend-for-frontend), or keeping access tokens in memory only, with short lifetimes. XSS is still game over for the session while the page is open, so preventing XSS (`textContent`, CSP) matters most. See *Security in JavaScript*.

ASP.NET Core sets these with `CookieOptions { HttpOnly = true, Secure = true, SameSite = SameSiteMode.Lax }`. From `fetch` to a different origin, send cookies with `credentials: 'include'` (and the API must allow credentials in CORS).

## 5. IndexedDB Basics

IndexedDB is an asynchronous, transactional object database in the browser. It stores structured-cloneable values (objects, arrays, `Date`, `Blob`, `Map`...), supports indexes and works in workers.

**Concepts**: database (versioned) → object stores (like tables) → records keyed by a key path → indexes for lookups. Every read/write happens inside a transaction.

```js
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('claims-db', 1);     // name, version

    request.onupgradeneeded = () => {                   // runs on first open or version bump
      const db = request.result;
      const store = db.createObjectStore('claims', { keyPath: 'id' });
      store.createIndex('byStatus', 'status');
      store.createIndex('byPatient', 'patient');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function saveClaims(db, claims) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('claims', 'readwrite');
    const store = tx.objectStore('claims');
    for (const claim of claims) store.put(claim);       // insert or replace by id
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function getPending(db) {
  return new Promise((resolve, reject) => {
    const req = db.transaction('claims').objectStore('claims').index('byStatus').getAll('Pending');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const db = await openDb();
await saveClaims(db, claims);
const pending = await getPending(db);
console.log(pending.map(c => c.id));    // → [1002, 1007]
```

The raw API is event-based and verbose. Most apps use the tiny **`idb`** wrapper (npm `idb`, by Jake Archibald), which returns promises:

```js
import { openDB } from 'idb';

const db = await openDB('claims-db', 1, {
  upgrade(db) {
    const store = db.createObjectStore('claims', { keyPath: 'id' });
    store.createIndex('byStatus', 'status');
  },
});
await db.put('claims', { id: 1007, patient: 'Kavya Nair', amount: 15000, status: 'Pending' });
const claim = await db.get('claims', 1007);
const pending = await db.getAllFromIndex('claims', 'byStatus', 'Pending');
```

Gotcha: a transaction auto-commits when it has no pending requests at the end of a task. Do not `await` unrelated work (like `fetch`) in the middle of a transaction; it will be closed when you come back.

## 6. Observers: Intersection, Resize, Mutation

Observers replace polling and scroll handlers with efficient browser callbacks.

**IntersectionObserver**: tells you when an element enters/leaves the viewport (or a scroll container).

```js
// Infinite scroll: load the next page when the sentinel becomes visible
const sentinel = document.querySelector('#load-more-sentinel');
let page = 1;

const io = new IntersectionObserver(async entries => {
  if (!entries[0].isIntersecting) return;
  io.unobserve(sentinel);                      // avoid double loads
  const more = await fetchClaims({ page: ++page });
  appendRows(more);
  if (more.length) io.observe(sentinel);       // keep going while there is data
}, { rootMargin: '200px' });                   // start loading 200px before it appears

io.observe(sentinel);
```

```js
// Lazy-load images (native loading="lazy" covers most cases; this is for custom behaviour)
const imgObserver = new IntersectionObserver((entries, obs) => {
  for (const entry of entries) {
    if (entry.isIntersecting) {
      entry.target.src = entry.target.dataset.src;
      obs.unobserve(entry.target);
    }
  }
});
document.querySelectorAll('img[data-src]').forEach(img => imgObserver.observe(img));
```

**ResizeObserver**: fires when an element's size changes (not just the window).

```js
const ro = new ResizeObserver(entries => {
  for (const entry of entries) {
    const width = entry.contentRect.width;
    entry.target.classList.toggle('compact', width < 600);   // container-based layout
  }
});
ro.observe(document.querySelector('#claims-panel'));
```

For pure styling, CSS container queries (`@container`) now do this without JS.

**MutationObserver**: fires after DOM changes (children added/removed, attributes, text).

```js
const mo = new MutationObserver(mutations => {
  for (const m of mutations) console.log(m.type, m.addedNodes.length);
});
mo.observe(document.querySelector('#claims-table tbody'), { childList: true, subtree: false });
// later
mo.disconnect();
```

Use it for reacting to DOM you don't control (third-party widgets). In your own code, prefer calling a function when you change the DOM.

All three: call `disconnect()` (or `unobserve`) when done, or the observer keeps elements and callbacks alive.

## 7. Clipboard, Geolocation and Notifications

These need a **secure context** (HTTPS or `localhost`) and usually user permission or a user gesture.

**Clipboard API**

```js
copyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText('CLM-1002');      // requires a user gesture in most browsers
    copyBtn.textContent = 'Copied';
  } catch (err) {
    console.warn('Clipboard blocked', err);
  }
});

const text = await navigator.clipboard.readText();         // prompts for permission (or is restricted)
```

**Geolocation**

```js
if ('geolocation' in navigator) {
  navigator.geolocation.getCurrentPosition(
    pos => console.log(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy),
    err => console.warn(err.code, err.message),            // 1 = PERMISSION_DENIED, 2 = UNAVAILABLE, 3 = TIMEOUT
    { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
  );
}

// Check permission state without prompting
const status = await navigator.permissions.query({ name: 'geolocation' });
console.log(status.state);   // → "granted" | "denied" | "prompt"
```

Ask only in response to a user action ("Find nearest network hospital"), never on page load.

**Notifications**

```js
async function notifyApproved(claim) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') await Notification.requestPermission();  // call from a click
  if (Notification.permission === 'granted') {
    new Notification('Claim approved', { body: `Claim ${claim.id} for ${claim.patient} was approved.` });
  }
}
```

These are notifications while the page is open. Notifications when the site is closed need a Service Worker plus the Push API.

## 8. History API and navigator.onLine

**History API**: change the URL without reloading (the basis of client-side routers).

```js
// Show claim 1002 and update the URL
function openClaim(id) {
  renderClaimDetail(id);
  history.pushState({ claimId: id }, '', `/claims/${id}`);      // new history entry
}

// Change filters without adding entries for every keystroke
function syncFilters(filters) {
  const params = new URLSearchParams(filters);
  history.replaceState(history.state, '', `?${params}`);
}

// Back/forward buttons
window.addEventListener('popstate', e => {
  if (e.state?.claimId) renderClaimDetail(e.state.claimId);
  else renderList();
});
```

- `pushState` / `replaceState` do **not** fire `popstate`; only back/forward (and `history.back()`) do.
- The server must return the app for deep links like `/claims/1002` (SPA fallback), or a refresh gives 404.
- The newer **Navigation API** (`navigation.navigate`, `navigate` event) simplifies routing; check browser support (caniuse / MDN).

**Online status**

```js
function updateBanner() {
  document.querySelector('#offline-banner').hidden = navigator.onLine;
}
window.addEventListener('online', updateBanner);
window.addEventListener('offline', updateBanner);
updateBanner();
```

`navigator.onLine === false` reliably means offline. `true` only means a network connection exists, not that your API is reachable; still handle `fetch` failures.

## 9. Web Workers

A Web Worker runs JavaScript on a **separate thread**. It has no DOM access; it talks to the page with `postMessage`. Use it for CPU-heavy work so the UI stays responsive.

```js
// claims-worker.js (module worker)
self.addEventListener('message', e => {
  const { claims, iterations } = e.data;
  // Simulated heavy work: a risk score per claim
  const scored = claims.map(c => {
    let score = 0;
    for (let i = 0; i < iterations; i++) score += Math.sqrt(c.amount * (i % 7 + 1));
    return { id: c.id, risk: Math.round(score % 100) };
  });
  self.postMessage(scored);
});
```

```js
// main.js
const worker = new Worker(new URL('./claims-worker.js', import.meta.url), { type: 'module' });

function scoreClaims(claims) {
  return new Promise((resolve, reject) => {
    worker.addEventListener('message', e => resolve(e.data), { once: true });
    worker.addEventListener('error', reject, { once: true });
    worker.postMessage({ claims, iterations: 5_000_000 });   // data is structured-cloned (copied)
  });
}

statusEl.textContent = 'Scoring...';              // UI keeps responding while the worker runs
const scores = await scoreClaims(claims);
console.log(scores.length);                       // → 7
worker.terminate();                               // when no longer needed
```

| Point | Detail |
| --- | --- |
| Data transfer | Structured clone (copy). Large `ArrayBuffer`s can be **transferred** (zero-copy): `postMessage(buf, [buf])` |
| Available | `fetch`, timers, IndexedDB, `importScripts` (classic workers), WebSockets |
| Not available | DOM, `window`, `localStorage` |
| Types | Dedicated `Worker`, `SharedWorker` (shared between tabs), Service Worker |
| C# analogy | `Task.Run` for CPU work, but with message passing instead of shared memory |

Libraries like Comlink wrap `postMessage` in a promise-based RPC. In Node.js, the equivalent is `worker_threads` (see *Node.js Essentials*).

## 10. Service Workers (Overview)

A Service Worker is a special worker that sits **between your page and the network**. It can intercept `fetch` requests, serve from the Cache API, receive push messages and run background sync. It is the core of a **Progressive Web App (PWA)**.

```mermaid
flowchart LR
  P["Page"] -->|"fetch"| SW["Service Worker"]
  SW -->|"cache hit"| C["Cache API"]
  SW -->|"cache miss"| N["Network / API"]
  N -->|"response (copy cached)"| SW
  SW -->|"response"| P
```

```js
// main.js: register (HTTPS or localhost only)
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js');
}
```

```js
// sw.js
const CACHE = 'claims-shell-v1';
const SHELL = ['/', '/index.html', '/styles.css', '/main.js'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));   // drop old versions
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;          // let POSTs go straight to the network
  e.respondWith(
    caches.match(e.request).then(cached => cached ?? fetch(e.request)),       // cache-first
  );
});
```

**Lifecycle**: register → install (pre-cache) → waiting (until old tabs close) → activate (clean up) → controls pages and handles `fetch`.

**Strategies**: cache-first (static assets), network-first (API data that should be fresh), stale-while-revalidate (show cached, update in background). Tools like Workbox generate this code. A PWA also needs a web app manifest (`manifest.webmanifest`) for install. Be careful: a bad cache-first worker can serve stale code until it updates; version your caches.

## 11. Practice

**1. Remember the last status filter.** Save to `localStorage` on change and restore on load, safely.

```js
const select = document.querySelector('#status-filter');
try { select.value = localStorage.getItem('claims:status') ?? 'All'; } catch { /* storage disabled */ }
select.addEventListener('change', () => {
  try { localStorage.setItem('claims:status', select.value); } catch { /* ignore */ }
});
```

**2. Sync a draft between tabs.** When one tab edits `draft:notes`, others update their textarea.

```js
const notes = document.querySelector('#notes');
notes.addEventListener('input', () => localStorage.setItem('draft:notes', notes.value));
window.addEventListener('storage', e => {
  if (e.key === 'draft:notes' && e.newValue !== notes.value) notes.value = e.newValue ?? '';
});
```

**3. Read a cookie value.** Write `getCookie(name)` that decodes the value.

```js
function getCookie(name) {
  const pair = document.cookie.split('; ').find(p => p.startsWith(name + '='));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : null;
}
```

**4. Fade in rows when they scroll into view.** Use `IntersectionObserver` once per row.

```js
const io = new IntersectionObserver((entries, obs) => {
  entries.filter(e => e.isIntersecting).forEach(e => { e.target.classList.add('visible'); obs.unobserve(e.target); });
}, { threshold: 0.1 });
document.querySelectorAll('#claims-table tbody tr').forEach(tr => io.observe(tr));
```

**5. Sum amounts in a worker.** Post the claims, receive the total.

```js
// sum-worker.js
self.onmessage = e => self.postMessage(e.data.reduce((s, c) => s + c.amount, 0));

// main.js
const w = new Worker('sum-worker.js');
w.onmessage = e => console.log(e.data);   // → 605000 (for the seven sample claims)
w.postMessage(claims);
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `localStorage` persists; `sessionStorage` is per tab; both are sync, string-only, ~5 MB (browser-dependent).
- Wrap storage access and `JSON.parse` in try/catch; storage can be full, disabled or corrupted.
- The `storage` event fires in **other** tabs, not the one that wrote.
- Cookies are sent with every matching request; `HttpOnly` cookies cannot be read by JS; `SameSite` limits cross-site sending; `SameSite=None` requires `Secure`.
- Don't keep long-lived tokens in `localStorage`; XSS can read them. Prefer `HttpOnly` cookies or in-memory tokens, and prevent XSS.
- IndexedDB: async, transactional, big, structured data with indexes; use `idb` for promises.
- Observers (Intersection, Resize, Mutation) replace polling; disconnect them when done.
- Clipboard, geolocation and notifications need a secure context and permission, ideally from a user gesture.
- `pushState`/`replaceState` change the URL without reload; `popstate` fires on back/forward only.
- `navigator.onLine` true does not guarantee the API is reachable.
- Web Workers run CPU work off the main thread with `postMessage`; no DOM access.
- Service Workers intercept fetches and use the Cache API for offline/PWA.

**Cheat sheet**

```js
localStorage.setItem('k', JSON.stringify(v)); JSON.parse(localStorage.getItem('k') ?? 'null');
sessionStorage.setItem('step', '2');
addEventListener('storage', e => { e.key; e.oldValue; e.newValue; });
document.cookie = 'lang=en-IN; Max-Age=31536000; Path=/; SameSite=Lax; Secure';
await navigator.storage.estimate();

const db = await openDB('claims-db', 1, { upgrade(db) { db.createObjectStore('claims', { keyPath: 'id' }); } });
await db.put('claims', claim); await db.get('claims', 1002);

new IntersectionObserver(cb, { rootMargin: '200px' }).observe(el);
new ResizeObserver(cb).observe(el);
new MutationObserver(cb).observe(el, { childList: true, subtree: true });

await navigator.clipboard.writeText('CLM-1002');
navigator.geolocation.getCurrentPosition(ok, fail);
await Notification.requestPermission();
history.pushState({ id: 1002 }, '', '/claims/1002'); addEventListener('popstate', e => e.state);
addEventListener('offline', ...); navigator.onLine;

const w = new Worker(new URL('./w.js', import.meta.url), { type: 'module' }); w.postMessage(data); w.onmessage = e => e.data;
navigator.serviceWorker.register('/sw.js');
```

**Checklist**

- [ ] Pick the right storage for preferences, drafts, sessions and offline data
- [ ] Write safe JSON get/set helpers for `localStorage`
- [ ] Sync state across tabs with the `storage` event or `BroadcastChannel`
- [ ] Explain `HttpOnly`, `Secure` and `SameSite`
- [ ] Explain why tokens in `localStorage` are risky
- [ ] Open an IndexedDB database, create a store and read by index
- [ ] Build infinite scroll with `IntersectionObserver`
- [ ] Use `pushState` and handle `popstate`
- [ ] Move a heavy calculation into a Web Worker
- [ ] Describe the Service Worker lifecycle and a caching strategy

**Interview questions (short answers)**

1. **`localStorage` vs `sessionStorage`?** Same API; `localStorage` persists across sessions and tabs, `sessionStorage` is per tab and cleared when it closes.
2. **Can `localStorage` store objects?** Only strings; serialise with `JSON.stringify` and parse on read.
3. **When does the `storage` event fire?** In other same-origin tabs/windows when `localStorage` changes, not in the tab that changed it.
4. **What does `HttpOnly` do?** Hides the cookie from `document.cookie`, so scripts (including XSS) cannot read it.
5. **What does `SameSite` protect against?** CSRF, by limiting when cookies are sent on cross-site requests.
6. **Why not store JWTs in `localStorage`?** Any injected script can read and exfiltrate them; `HttpOnly` cookies or in-memory storage reduce that risk.
7. **When would you use IndexedDB?** Large or structured data, offline support, blobs, or when you need indexes and async access.
8. **What is the Cache API?** A store of `Request`/`Response` pairs, mainly used by Service Workers for offline responses.
9. **How do you implement infinite scroll efficiently?** Observe a sentinel element with `IntersectionObserver` and load the next page when it intersects.
10. **Does `pushState` trigger `popstate`?** No; only back/forward navigation does.
11. **Can a Web Worker access the DOM?** No; it communicates with the page via `postMessage`.
12. **How is data passed to a worker?** Structured clone (copy), or transfer of ownership for `ArrayBuffer`s and other transferables.
13. **What is a Service Worker?** A background script that proxies the page's network requests, enabling offline caching, push and background sync.
14. **Which APIs require a secure context?** Service Workers, Clipboard, Geolocation, Notifications and others; HTTPS or `localhost`.
15. **Is `navigator.onLine` reliable?** `false` means offline; `true` only means some network exists, not that your server is reachable.
