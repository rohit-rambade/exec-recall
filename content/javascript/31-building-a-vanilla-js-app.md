# Building a Vanilla JS App

A step-by-step build of a small Claims Dashboard with plain HTML, CSS and JavaScript modules (no framework): fetching with a fallback, a tiny store, safe rendering, filters, debounced search, sorting, pagination, an optimistic approve with rollback, summary cards and URL sync.

## 1. What We Are Building

**Features**

- Summary cards: total claimed (₹6,05,000.00), pending (₹1,35,000.00), number of claims, approved payout.
- A claims table loaded from `GET https://localhost:7080/api/claims`, falling back to sample data if the API is unreachable.
- Filter by status, search by patient (debounced), sort by ID / date / amount via column headers, 5 rows per page.
- An **Approve** button on pending claims: the UI updates immediately (optimistic), then rolls back if the server refuses.
- Loading, empty and error states; filters, sort and page kept in the URL query string; keyboard and screen-reader friendly.

**Data flow**: one store holds all state; every change notifies one `render` function. Events never touch the DOM directly; they update the store.

```mermaid
flowchart LR
  U["User event"] --> M["main.js handlers"]
  M -->|"store.set()"| S["state.js store"]
  A["api.js fetch"] --> M
  S -->|"notify"| R["render.js"]
  R --> D["DOM"]
  S -->|"notify"| Q["URL query string"]
```

This is the same one-way data flow as React + Redux (see the React section), written by hand so you can see every moving part.

## 2. Project Structure and Running It

```text
claims-dashboard/
├── index.html     markup and static structure
├── styles.css     layout, table, cards, states
├── main.js        entry point: wiring, events, URL sync, actions
├── api.js         fetch calls + sample data fallback
├── state.js       store (get/set/subscribe) + selectors
└── render.js      pure-ish DOM rendering with textContent
```

ES modules (`<script type="module">`) do not load from `file://`. Serve the folder over HTTP:

```bash
npx serve .            # or: python -m http.server 5500, or VS Code "Live Server"
```

For the live API, the ASP.NET Core app must allow your origin in CORS (for example `http://localhost:3000`) and its dev certificate must be trusted (`dotnet dev-certs https --trust`). If either fails, the app quietly switches to sample data.

## 3. index.html

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Claims Dashboard</title>
  <link rel="stylesheet" href="styles.css">
  <script type="module" src="main.js"></script>   <!-- modules are deferred automatically -->
</head>
<body>
  <a class="skip-link" href="#claims-table">Skip to claims table</a>

  <header class="app-header">
    <h1>Claims Dashboard</h1>
    <p id="data-source" class="muted"></p>
  </header>

  <main>
    <section class="cards" aria-label="Summary">
      <article class="card"><h2>Total claimed</h2><p id="card-total">–</p></article>
      <article class="card"><h2>Pending</h2><p id="card-pending">–</p></article>
      <article class="card"><h2>Claims</h2><p id="card-count">–</p></article>
      <article class="card"><h2>Approved payout</h2><p id="card-payout">–</p></article>
    </section>

    <form id="filters" class="filters" role="search">
      <div>
        <label for="search">Search patient</label>
        <input id="search" name="q" type="search" autocomplete="off" placeholder="e.g. Ravi">
      </div>
      <div>
        <label for="status">Status</label>
        <select id="status" name="status">
          <option>All</option><option>Pending</option><option>Approved</option>
          <option>Settled</option><option>Rejected</option>
        </select>
      </div>
    </form>

    <div id="error" class="banner banner-error" role="alert" hidden>
      <span id="error-text"></span>
      <button type="button" id="retry">Retry</button>
    </div>

    <p id="result-count" class="muted" role="status" aria-live="polite"></p>

    <div class="table-wrap">
      <table id="claims-table" tabindex="-1">
        <caption class="visually-hidden">Insurance claims, sortable by ID, date and amount</caption>
        <thead>
          <tr>
            <th scope="col" data-sort-key="id"><button type="button" data-sort="id">ID</button></th>
            <th scope="col" data-sort-key="claimDate"><button type="button" data-sort="claimDate">Date</button></th>
            <th scope="col">Patient</th>
            <th scope="col">Hospital</th>
            <th scope="col" class="num" data-sort-key="amount"><button type="button" data-sort="amount">Amount</button></th>
            <th scope="col" class="num">Approved</th>
            <th scope="col">Status</th>
            <th scope="col"><span class="visually-hidden">Actions</span></th>
          </tr>
        </thead>
        <tbody></tbody>
      </table>
    </div>

    <nav id="pagination" class="pagination" aria-label="Claims pages"></nav>
  </main>
</body>
</html>
```

Notes: the live regions (`role="status"`, `role="alert"`) exist from page load so screen readers announce later changes; sortable headers contain real `<button>`s so they work with the keyboard; `scope="col"` ties cells to headers.

## 4. styles.css

```css
:root {
  --bg: #f8fafc; --surface: #ffffff; --text: #0f172a; --muted: #64748b;
  --border: #e2e8f0; --accent: #1d4ed8; --danger: #b91c1c; --ok: #15803d; --warn: #a16207;
  font-family: system-ui, sans-serif; color: var(--text); background: var(--bg);
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0f172a; --surface: #1e293b; --text: #e2e8f0; --muted: #94a3b8; --border: #334155; --accent: #93c5fd; }
}
body { margin: 0; padding: 1rem; max-width: 1100px; margin-inline: auto; }
.muted { color: var(--muted); }
.visually-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.skip-link { position: absolute; left: -999px; }
.skip-link:focus { left: 1rem; top: 1rem; background: var(--surface); padding: .5rem; }

.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; margin-block: 1rem; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: .5rem; padding: .75rem 1rem; }
.card h2 { font-size: .85rem; font-weight: 500; color: var(--muted); margin: 0; }
.card p { font-size: 1.4rem; font-weight: 600; margin: .25rem 0 0; font-variant-numeric: tabular-nums; }

.filters { display: flex; flex-wrap: wrap; gap: 1rem; align-items: end; }
.filters label { display: block; font-size: .85rem; margin-bottom: .25rem; }
input, select, button { font: inherit; padding: .4rem .6rem; }

.banner { padding: .6rem 1rem; border-radius: .4rem; margin-block: .75rem; }
.banner-error { border: 1px solid var(--danger); color: var(--danger); }

.table-wrap { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; background: var(--surface); }
th, td { padding: .5rem .6rem; border-bottom: 1px solid var(--border); text-align: left; white-space: nowrap; }
.num { text-align: right; font-variant-numeric: tabular-nums; }
th button { all: unset; cursor: pointer; font-weight: 600; }
th button:focus-visible, button:focus-visible, tr:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
th[aria-sort="ascending"] button::after { content: " ▲"; }
th[aria-sort="descending"] button::after { content: " ▼"; }
tr.is-busy { opacity: .6; }

.badge { padding: .1rem .5rem; border-radius: 999px; font-size: .8rem; border: 1px solid currentColor; }
.badge-Pending { color: var(--warn); } .badge-Approved { color: var(--accent); }
.badge-Settled { color: var(--ok); }   .badge-Rejected { color: var(--danger); }

.pagination { display: flex; gap: .5rem; align-items: center; margin-top: .75rem; }
```

## 5. api.js: Fetch with a Sample-Data Fallback

The sample data adds a `claimDate` so the date sort has something to work with.

```js
// api.js
const BASE_URL = 'https://localhost:7080/api/claims';

export const SAMPLE_CLAIMS = Object.freeze([
  { id: 1001, claimDate: '2026-09-14', patient: 'Ravi Kumar',  hospital: 'City Care',   amount: 45000,  approved: 40000,  status: 'Settled' },
  { id: 1002, claimDate: '2026-11-20', patient: 'Ravi Kumar',  hospital: 'Lifeline',    amount: 120000, approved: null,   status: 'Pending' },
  { id: 1003, claimDate: '2026-10-02', patient: 'Sunita Shah', hospital: 'Lifeline',    amount: 30000,  approved: 30000,  status: 'Approved' },
  { id: 1004, claimDate: '2026-08-27', patient: 'Sunita Shah', hospital: 'City Care',   amount: 85000,  approved: 0,      status: 'Rejected' },
  { id: 1005, claimDate: '2026-07-11', patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 250000, approved: 230000, status: 'Settled' },
  { id: 1006, claimDate: '2026-10-18', patient: 'Arjun Mehta', hospital: 'Apollo Plus', amount: 60000,  approved: 60000,  status: 'Settled' },
  { id: 1007, claimDate: '2026-11-28', patient: 'Kavya Nair',  hospital: 'City Care',   amount: 15000,  approved: null,   status: 'Pending' },
]);

// Normalise whatever the API returns into the shape the UI expects
function toClaim(raw) {
  return {
    id: Number(raw.id),
    claimDate: String(raw.claimDate ?? '').slice(0, 10),   // "2026-11-20T00:00:00" -> "2026-11-20"
    patient: String(raw.patient ?? ''),
    hospital: String(raw.hospital ?? ''),
    amount: Number(raw.amount ?? 0),
    approved: raw.approved ?? null,
    status: String(raw.status ?? 'Pending'),
  };
}

/** Returns { claims, source } where source is 'api' or 'sample'. */
export async function fetchClaims({ signal } = {}) {
  try {
    // Give up on a hung API after 5 s (AbortSignal.any: 2024+ browsers, Node 20+)
    const combined = AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(5000)]);
    const res = await fetch(BASE_URL, { signal: combined, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error('Unexpected response shape');
    return { claims: data.map(toClaim), source: 'api' };
  } catch (err) {
    if (signal?.aborted) throw err;                        // caller cancelled: don't fall back
    console.warn('Claims API unavailable, using sample data:', err.message);
    return { claims: structuredClone(SAMPLE_CLAIMS), source: 'sample' };
  }
}

/** POST /api/claims/{id}/approve. Resolves with the updated claim, or null for 204. */
export async function approveClaim(id, { sample = false, amount = 0 } = {}) {
  if (sample) return simulateApprove(amount);

  const res = await fetch(`${BASE_URL}/${id}/approve`, { method: 'POST', headers: { Accept: 'application/json' } });
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try { detail = (await res.json()).title ?? detail; } catch { /* body was not JSON */ }
    throw new Error(detail);
  }
  return res.status === 204 ? null : toClaim(await res.json());
}

// Offline demo: succeed after a delay, but refuse big claims so the rollback path can be seen
function simulateApprove(amount) {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      if (amount > 100000) reject(new Error('amount is above the auto-approval limit (sample mode)'));
      else resolve(null);
    }, 600);
  });
}
```

Points: `res.ok` must be checked (fetch only rejects on network errors); `structuredClone` gives a fresh mutable copy of the frozen sample; the `toClaim` mapper keeps API quirks out of the rest of the app (an anti-corruption layer, in C# terms a DTO-to-view-model mapping).

## 6. state.js: A Tiny Store and Selectors

```js
// state.js
export const STATUSES = ['All', 'Pending', 'Approved', 'Settled', 'Rejected'];
export const SORT_KEYS = ['id', 'claimDate', 'amount'];

export const initialState = {
  claims: [],
  source: null,                 // 'api' | 'sample'
  loading: true,
  error: null,                  // string shown in the error banner
  filters: { status: 'All', search: '' },
  sort: { key: 'id', dir: 'asc' },
  page: 1,
  pageSize: 5,
  busyIds: [],                  // claims with a request in flight
};

export function createStore(initial) {
  let state = initial;
  const listeners = new Set();

  return {
    get: () => state,
    set(update) {
      const patch = typeof update === 'function' ? update(state) : update;
      state = { ...state, ...patch };                // new object every time: never mutate
      for (const listener of listeners) listener(state);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);       // unsubscribe function
    },
  };
}

export const store = createStore(initialState);

// ---- selectors: derive data, never store it twice ----

export function selectFiltered({ claims, filters }) {
  const q = filters.search.trim().toLowerCase();
  return claims.filter(c =>
    (filters.status === 'All' || c.status === filters.status) &&
    (q === '' || c.patient.toLowerCase().includes(q)));
}

export function sortClaims(rows, { key, dir }) {
  const factor = dir === 'asc' ? 1 : -1;
  return rows.toSorted((a, b) => {                   // ES2023: returns a new array
    const x = a[key], y = b[key];
    const cmp = typeof x === 'number' ? x - y : String(x).localeCompare(String(y));
    return cmp * factor || a.id - b.id;              // stable tie-break by id
  });
}

export function selectPage(state) {
  const sorted = sortClaims(selectFiltered(state), state.sort);
  const totalPages = Math.max(1, Math.ceil(sorted.length / state.pageSize));
  const page = Math.min(Math.max(1, state.page), totalPages);
  const start = (page - 1) * state.pageSize;
  return {
    rows: sorted.slice(start, start + state.pageSize),
    total: sorted.length,
    from: sorted.length ? start + 1 : 0,
    to: Math.min(start + state.pageSize, sorted.length),
    page,
    totalPages,
  };
}

export function selectSummary({ claims }) {
  const sumAmount = list => list.reduce((sum, c) => sum + c.amount, 0);
  return {
    total: sumAmount(claims),
    pending: sumAmount(claims.filter(c => c.status === 'Pending')),
    count: claims.length,
    payout: claims.reduce((sum, c) => sum + (c.approved ?? 0), 0),
  };
}
```

With the sample data:

```js
selectSummary({ claims: SAMPLE_CLAIMS });
// → { total: 605000, pending: 135000, count: 7, payout: 360000 }
//   payout = 40000 + 30000 + 0 + 230000 + 60000 (nulls count as 0)

selectPage({ ...initialState, claims: SAMPLE_CLAIMS, sort: { key: 'amount', dir: 'desc' } }).rows.map(c => c.id);
// → [1005, 1002, 1004, 1006, 1001]   (page 1 of 2)
```

**Why derived data is not stored**: filtered/sorted/paged rows and summary totals are computed from `claims` on each render. Storing them would mean keeping copies in sync, the classic source of stale-UI bugs. For seven (or a few thousand) rows, recomputing is cheap.

## 7. render.js: Safe Rendering

Every value from the API goes into the DOM through `textContent` (or attributes via properties), never `innerHTML`. A patient name like `<img src=x onerror=alert(1)>` is shown as text, not executed.

```js
// render.js
import { selectPage, selectSummary } from './state.js';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const dateFmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' });

export const formatInr = n => inr.format(n);                       // 605000 → "₹6,05,000.00"
export const formatDate = iso => (iso ? dateFmt.format(new Date(iso)) : '—');
// "2026-11-20" parses as UTC midnight, so format in UTC too: "20 Nov 2026" in every time zone

const COLUMN_COUNT = 8;

function td(text, className) {
  const cell = document.createElement('td');
  cell.textContent = text;
  if (className) cell.className = className;
  return cell;
}

function messageRow(text) {
  const row = document.createElement('tr');
  const cell = td(text, 'muted');
  cell.colSpan = COLUMN_COUNT;
  row.append(cell);
  return row;
}

function claimRow(claim, isBusy) {
  const row = document.createElement('tr');
  row.dataset.id = claim.id;
  row.tabIndex = -1;                                 // focusable from script, not in Tab order
  row.classList.toggle('is-busy', isBusy);
  if (isBusy) row.setAttribute('aria-busy', 'true');

  const badge = document.createElement('span');
  badge.className = `badge badge-${claim.status}`;
  badge.textContent = claim.status;
  const statusCell = document.createElement('td');
  statusCell.append(badge);

  const actionCell = document.createElement('td');
  if (claim.status === 'Pending' || isBusy) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.action = 'approve';
    button.disabled = isBusy;
    button.textContent = isBusy ? 'Approving…' : 'Approve';
    button.setAttribute('aria-label', `Approve claim ${claim.id} for ${claim.patient}`);
    actionCell.append(button);
  }

  row.append(
    td(String(claim.id)),
    td(formatDate(claim.claimDate)),
    td(claim.patient),
    td(claim.hospital),
    td(formatInr(claim.amount), 'num'),
    td(claim.approved === null ? '—' : formatInr(claim.approved), 'num'),
    statusCell,
    actionCell,
  );
  return row;
}

function renderTable(dom, state, view) {
  if (state.loading) return dom.tbody.replaceChildren(messageRow('Loading claims…'));
  if (view.total === 0) return dom.tbody.replaceChildren(messageRow('No claims match the current filters.'));

  const fragment = document.createDocumentFragment();       // build off-DOM, insert once
  for (const claim of view.rows) fragment.append(claimRow(claim, state.busyIds.includes(claim.id)));
  dom.tbody.replaceChildren(fragment);
}

function renderSortHeaders(dom, { key, dir }) {
  for (const th of dom.thead.querySelectorAll('th[data-sort-key]')) {
    const active = th.dataset.sortKey === key;
    th.setAttribute('aria-sort', active ? (dir === 'asc' ? 'ascending' : 'descending') : 'none');
  }
}

function renderSummary(dom, state) {
  const s = selectSummary(state);
  const blank = state.loading;
  dom.cardTotal.textContent = blank ? '–' : formatInr(s.total);
  dom.cardPending.textContent = blank ? '–' : formatInr(s.pending);
  dom.cardCount.textContent = blank ? '–' : String(s.count);
  dom.cardPayout.textContent = blank ? '–' : formatInr(s.payout);
}

function renderPagination(dom, view) {
  const prev = document.createElement('button');
  prev.type = 'button';
  prev.dataset.page = String(view.page - 1);
  prev.textContent = 'Previous';
  prev.disabled = view.page <= 1;

  const label = document.createElement('span');
  label.textContent = `Page ${view.page} of ${view.totalPages}`;

  const next = document.createElement('button');
  next.type = 'button';
  next.dataset.page = String(view.page + 1);
  next.textContent = 'Next';
  next.disabled = view.page >= view.totalPages;

  dom.pagination.replaceChildren(prev, label, next);
}

function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;       // avoid re-announcing identical text
}

function renderStatus(dom, state, view) {
  dom.error.hidden = !state.error;
  setText(dom.errorText, state.error ?? '');
  setText(dom.source, state.source === 'sample'
    ? 'API unreachable: showing sample data.'
    : state.source === 'api' ? 'Live data from the Claims API.' : '');
  setText(dom.resultCount, state.loading ? 'Loading…'
    : view.total ? `Showing ${view.from}–${view.to} of ${view.total} claims`
    : 'No matching claims');
}

export function render(state, dom) {
  const view = selectPage(state);
  renderSummary(dom, state);
  renderSortHeaders(dom, state.sort);
  renderTable(dom, state, view);
  renderPagination(dom, view);
  renderStatus(dom, state, view);
}
```

**Trade-off**: re-creating all rows on every change is simple and fast for small tables. It loses focus inside the table and would get slow with thousands of rows; that is what keyed diffing (React, lit-html) or virtualisation (see *Memory Management & Performance*) solves. Here we restore focus manually in `main.js`.

## 8. main.js: Wiring It Together

```js
// main.js
import { store, STATUSES, SORT_KEYS } from './state.js';
import { render } from './render.js';
import { fetchClaims, approveClaim } from './api.js';

const $ = sel => document.querySelector(sel);
const dom = {
  tbody: $('#claims-table tbody'),
  thead: $('#claims-table thead'),
  table: $('#claims-table'),
  pagination: $('#pagination'),
  filters: $('#filters'),
  search: $('#search'),
  status: $('#status'),
  error: $('#error'),
  errorText: $('#error-text'),
  retry: $('#retry'),
  resultCount: $('#result-count'),
  source: $('#data-source'),
  cardTotal: $('#card-total'),
  cardPending: $('#card-pending'),
  cardCount: $('#card-count'),
  cardPayout: $('#card-payout'),
};

// ---------- helpers ----------
function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

function focusRowOrTable(id) {
  // After a re-render the old button is gone; put focus somewhere sensible
  const row = dom.tbody.querySelector(`tr[data-id="${id}"]`);
  (row ?? dom.table).focus();
}

// ---------- URL <-> state ----------
function readUrl() {
  const p = new URLSearchParams(location.search);
  const status = p.get('status');
  const sortKey = p.get('sort');
  return {
    filters: { status: STATUSES.includes(status) ? status : 'All', search: p.get('q') ?? '' },
    sort: { key: SORT_KEYS.includes(sortKey) ? sortKey : 'id', dir: p.get('dir') === 'desc' ? 'desc' : 'asc' },
    page: Math.max(1, Number.parseInt(p.get('page') ?? '1', 10) || 1),
  };
}

function writeUrl(state) {
  const p = new URLSearchParams();
  if (state.filters.status !== 'All') p.set('status', state.filters.status);
  if (state.filters.search) p.set('q', state.filters.search);
  if (state.sort.key !== 'id' || state.sort.dir !== 'asc') {
    p.set('sort', state.sort.key);
    p.set('dir', state.sort.dir);
  }
  if (state.page > 1) p.set('page', String(state.page));

  const search = p.size ? `?${p}` : '';                       // URLSearchParams.size: 2023+ browsers
  if (search !== location.search) {
    history.replaceState(null, '', `${location.pathname}${search}`);   // no new history entry per keystroke
  }
}

// ---------- actions ----------
let loadController = null;

async function loadClaims() {
  loadController?.abort();                                    // cancel an older load
  loadController = new AbortController();
  store.set({ loading: true, error: null });
  try {
    const { claims, source } = await fetchClaims({ signal: loadController.signal });
    store.set({ claims, source, loading: false });
  } catch (err) {
    if (err.name === 'AbortError') return;                    // superseded by a newer load
    store.set({ loading: false, error: `Could not load claims: ${err.message}` });
  }
}

async function approve(id) {
  const { claims, busyIds, source } = store.get();
  const previous = claims.find(c => c.id === id);
  if (!previous || previous.status !== 'Pending' || busyIds.includes(id)) return;

  // 1. Optimistic update: the UI changes now
  store.set(s => ({
    claims: s.claims.map(c => (c.id === id ? { ...c, status: 'Approved', approved: c.amount } : c)),
    busyIds: [...s.busyIds, id],
    error: null,
  }));
  focusRowOrTable(id);

  try {
    // 2. Confirm with the server
    const updated = await approveClaim(id, { sample: source === 'sample', amount: previous.amount });
    if (updated) store.set(s => ({ claims: s.claims.map(c => (c.id === id ? updated : c)) }));
  } catch (err) {
    // 3. Roll back to the exact previous object and tell the user
    store.set(s => ({
      claims: s.claims.map(c => (c.id === id ? previous : c)),
      error: `Could not approve claim ${id}: ${err.message}`,
    }));
  } finally {
    store.set(s => ({ busyIds: s.busyIds.filter(x => x !== id) }));
  }
}

// ---------- events (all delegated, all update the store) ----------
const onSearch = debounce(value => {
  store.set(s => ({ filters: { ...s.filters, search: value }, page: 1 }));
}, 250);

dom.search.addEventListener('input', e => onSearch(e.target.value));

dom.status.addEventListener('change', e => {
  store.set(s => ({ filters: { ...s.filters, status: e.target.value }, page: 1 }));
});

dom.filters.addEventListener('submit', e => e.preventDefault());   // Enter in the search box

dom.thead.addEventListener('click', e => {
  const button = e.target.closest('button[data-sort]');
  if (!button) return;
  const key = button.dataset.sort;
  store.set(s => ({
    sort: {
      key,
      dir: s.sort.key === key ? (s.sort.dir === 'asc' ? 'desc' : 'asc')    // same column: toggle
        : key === 'id' ? 'asc' : 'desc',                                   // new column: biggest/newest first
    },
    page: 1,
  }));
  dom.thead.querySelector(`button[data-sort="${key}"]`).focus();          // header buttons are not re-created
});

dom.pagination.addEventListener('click', e => {
  const button = e.target.closest('button[data-page]');
  if (!button || button.disabled) return;
  store.set({ page: Number(button.dataset.page) });
  dom.table.focus();                                                      // move focus to the new page's content
});

dom.tbody.addEventListener('click', e => {
  const button = e.target.closest('button[data-action="approve"]');
  if (!button) return;
  approve(Number(button.closest('[data-id]').dataset.id));
});

dom.retry.addEventListener('click', loadClaims);

// ---------- start ----------
const fromUrl = readUrl();
store.set(fromUrl);
dom.search.value = fromUrl.filters.search;          // reflect URL state in the controls
dom.status.value = fromUrl.filters.status;

store.subscribe(state => render(state, dom));
store.subscribe(writeUrl);
render(store.get(), dom);                            // first paint: loading state
loadClaims();
```

**Why one listener per region**: the table body is rebuilt on every render, so listeners on individual buttons would be lost each time. Delegation on the stable `tbody`, `thead` and `nav` survives re-renders (see *Events in Depth*).

**Why the page is not clamped in the store**: `selectPage` clamps when reading, so a stale `?page=9` in the URL shows the last page instead of an empty table. `writeUrl` writes the raw value back; clamping in the store too is a reasonable refinement.

## 9. Walkthroughs of the Tricky Parts

**Optimistic approve with rollback (sample mode)**

```mermaid
sequenceDiagram
  participant U as User
  participant S as Store
  participant A as api.js
  U->>S: click Approve 1002
  S-->>U: render: status Approved, button disabled (Approving)
  S->>A: approveClaim(1002)
  A-->>S: reject (above auto-approval limit)
  S-->>U: render: status Pending again, error banner
```

Approving 1007 (₹15,000) in sample mode succeeds: Pending card drops from ₹1,35,000.00 to ₹1,20,000.00 immediately, and Approved payout rises from ₹3,60,000.00 to ₹3,75,000.00. Approving 1002 (₹1,20,000) flips for ~600 ms, then rolls back with the message "Could not approve claim 1002: amount is above the auto-approval limit (sample mode)".

Rollback restores the saved `previous` object for that one claim, so other claims changed in the meantime are untouched. Busy IDs stop a double-click from sending two requests.

**URL sync**

| Action | URL |
| --- | --- |
| Load | `/` |
| Status = Pending | `/?status=Pending` |
| Type "ravi" | `/?status=Pending&q=ravi` (after the 250 ms debounce) |
| Sort by amount | `/?status=Pending&q=ravi&sort=amount&dir=desc` |
| Reload or share link | Same view restored by `readUrl()` |

`replaceState` keeps Back meaning "previous page", not "previous keystroke". If you want Back to undo filter changes, use `pushState` for discrete changes (status, page) and add a `popstate` listener that calls `store.set(readUrl())`.

**Accessibility touches**

| Feature | How |
| --- | --- |
| Sortable headers | Real buttons inside `<th>`, `aria-sort` on the `<th>` |
| Result count | `role="status"` live region, text set only when it changes |
| Errors | `role="alert"` banner with a Retry button |
| Approve buttons | `aria-label="Approve claim 1002 for Ravi Kumar"` (the visible "Approve" alone is ambiguous) |
| Busy rows | `aria-busy="true"`, disabled button |
| Focus | Restored to the row, header or table after re-renders |
| Skip link, caption, `scope="col"` | Faster navigation and table semantics |
| Colour | Badges show text, not colour alone |

## 10. Coming from C# / Frameworks

| Here | Equivalent |
| --- | --- |
| `createStore` + `subscribe` | Redux store, `INotifyPropertyChanged`, Blazor `StateHasChanged` |
| Selectors (`selectPage`, `selectSummary`) | Redux selectors, LINQ queries over a view model |
| `render(state)` | React components / Razor views (but without diffing) |
| `toClaim` mapper | DTO → view-model mapping |
| Delegated events → `store.set` | Commands / actions |
| Optimistic update + rollback | RTK Query `onQueryStarted` + `patchResult.undo()` |

Building it by hand once makes it clear what frameworks add: keyed diffing, component-scoped state and cleanup, and less wiring code.

## 11. Practice

**1. Add a hospital filter.** Add `hospital` to `filters` and a `<select>`; update `selectFiltered`.

```js
export function selectFiltered({ claims, filters }) {
  const q = filters.search.trim().toLowerCase();
  return claims.filter(c =>
    (filters.status === 'All' || c.status === filters.status) &&
    (filters.hospital === 'All' || c.hospital === filters.hospital) &&
    (q === '' || c.patient.toLowerCase().includes(q)));
}
// initialState.filters: { status: 'All', hospital: 'All', search: '' }
```

**2. Remember page size in localStorage.** Read it on start, write it when it changes.

```js
const saved = Number(localStorage.getItem('claims:pageSize'));
if ([5, 10, 25].includes(saved)) store.set({ pageSize: saved });
store.subscribe(s => { try { localStorage.setItem('claims:pageSize', String(s.pageSize)); } catch {} });
```

**3. Add a Reject action with rollback.** Same pattern as approve, setting `approved: 0`.

```js
async function reject(id) {
  const previous = store.get().claims.find(c => c.id === id);
  if (previous?.status !== 'Pending') return;
  store.set(s => ({ claims: s.claims.map(c => (c.id === id ? { ...c, status: 'Rejected', approved: 0 } : c)) }));
  try {
    const res = await fetch(`https://localhost:7080/api/claims/${id}/reject`, { method: 'POST' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    store.set(s => ({ claims: s.claims.map(c => (c.id === id ? previous : c)), error: err.message }));
  }
}
```

**4. Batch renders.** Several `store.set` calls in one task cause several renders. Schedule one render per frame.

```js
let scheduled = false;
store.subscribe(() => {
  if (scheduled) return;
  scheduled = true;
  requestAnimationFrame(() => { scheduled = false; render(store.get(), dom); });
});
```

**5. Export the visible rows as CSV.** Use the selectors so the export matches the screen.

```js
import { selectFiltered, sortClaims } from './state.js';
function exportCsv() {
  const s = store.get();
  const rows = sortClaims(selectFiltered(s), s.sort);
  const esc = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const csv = ['id,date,patient,hospital,amount,status', ...rows.map(c =>
    [c.id, c.claimDate, c.patient, c.hospital, c.amount, c.status].map(esc).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: 'claims.csv' }).click();
  URL.revokeObjectURL(url);
}
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Split by responsibility: `api.js` (I/O), `state.js` (data + selectors), `render.js` (DOM), `main.js` (wiring).
- One-way flow: events → `store.set` → subscribers → `render`. Handlers do not touch the DOM directly.
- Never mutate state; create new objects so changes are explicit and rollback is trivial.
- Store raw data only; derive filtered, sorted, paged and summary values with selectors.
- Render with `textContent` and DOM properties; never put API data into `innerHTML`.
- Check `res.ok`; fall back to sample data on network errors; don't fall back when the user cancelled.
- Debounce search input; reset to page 1 when filters or sort change.
- Optimistic update: save the previous value, update, call the server, restore on failure, track busy IDs.
- Sync filters to the URL with `URLSearchParams` + `replaceState`; read them back on load.
- Use delegation on stable containers because rows are re-created on each render.
- Restore focus after re-rendering and use live regions for status messages.
- ES modules need an HTTP server, not `file://`.

**Cheat sheet**

```js
// store
const store = createStore(initialState);
store.set(s => ({ filters: { ...s.filters, status: 'Pending' }, page: 1 }));
const unsubscribe = store.subscribe(state => render(state, dom));

// selectors
claims.filter(...).toSorted((a, b) => (a.amount - b.amount) * factor).slice(start, start + size);

// safe render
const td = document.createElement('td'); td.textContent = claim.patient;
tbody.replaceChildren(fragment);

// money and dates
new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(605000);  // "₹6,05,000.00"
new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date('2026-11-20'));

// URL
const p = new URLSearchParams(location.search); p.get('status');
history.replaceState(null, '', `${location.pathname}?${p}`);

// optimistic
const prev = find(id); set(optimistic); try { await api(id); } catch { set(restore(prev)); }
```

**Checklist**

- [ ] Explain the responsibility of each module and the data flow
- [ ] Write a store with `get`, `set` and `subscribe` from memory
- [ ] Derive filtered, sorted and paged rows with selectors
- [ ] Render a table safely with `textContent`
- [ ] Debounce a search input and reset paging on filter change
- [ ] Implement sorting with `aria-sort` on headers
- [ ] Implement an optimistic update with rollback and busy tracking
- [ ] Sync filters to the query string and restore them on load
- [ ] Show loading, empty and error states with live regions
- [ ] Serve ES modules locally and handle an unreachable API

**Interview questions (short answers)**

1. **Why keep a single store instead of reading state from the DOM?** One source of truth; rendering becomes a function of state, which is easier to reason about and test.
2. **What does `subscribe` return and why?** An unsubscribe function, so listeners can be removed and don't leak.
3. **Why not store the filtered list in state?** It is derived data; storing it creates two copies that can drift apart. Compute it with selectors.
4. **Why `textContent` instead of `innerHTML` for table cells?** It treats data as text, preventing XSS from values like patient names.
5. **What is an optimistic update?** Updating the UI before the server confirms, then rolling back on failure; it makes the app feel instant.
6. **How do you roll back safely?** Keep the previous object for the changed item and restore only that item if the request fails.
7. **How do you prevent double-approve?** Track in-flight IDs (`busyIds`), disable the button and ignore repeat clicks.
8. **Why use event delegation in this app?** Rows are re-created on every render; a listener on the stable `tbody` keeps working.
9. **`pushState` vs `replaceState` for filters?** `replaceState` updates the URL without creating history entries for each keystroke; `pushState` makes Back undo the change.
10. **Why debounce the search box?** To avoid re-filtering (or calling the API) on every keystroke; run once after the user pauses.
11. **Why do ES modules fail from `file://`?** Module scripts are fetched with CORS rules, and `file://` URLs have an opaque origin, so browsers block them.
12. **How do you avoid losing focus when re-rendering?** Restore focus to an equivalent element (row, header, table) after render, or use a diffing renderer.
13. **What does `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` produce for 135000?** `"₹1,35,000.00"`, using Indian digit grouping.
14. **When would you move from vanilla JS to a framework?** When you need many components, keyed diffing, shared state across views, routing and a team-wide structure.
