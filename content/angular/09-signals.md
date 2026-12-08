# Signals

Signals are Angular's reactive primitive: values that notify the framework when they change, so only the parts of the UI that depend on them update. This page covers `signal`, `computed`, `effect`, `untracked`, `linkedSignal`, async `resource` APIs, RxJS interop, and when to choose signals or RxJS.

## 1. Why Signals

Before signals, Angular found changes by **checking everything**: Zone.js patched browser APIs, and after any click, timer or HTTP response Angular walked the component tree comparing template values (see Change Detection). That works, but it is coarse: Angular does not know *what* changed, only that *something might have*.

A signal is a wrapper around a value that **tracks who reads it**. When it changes, Angular knows exactly which templates, computed values and effects depend on it.

| Benefit | What it means |
| --- | --- |
| Fine-grained reactivity | Only components whose templates read a changed signal are marked for refresh |
| Zoneless apps | Signals tell Angular when to render, so Zone.js is no longer needed (zoneless is stable in v20) |
| Derived state is easy | `computed()` caches and recomputes only when its dependencies change |
| Synchronous and glitch-free | Reading a signal always gives the current value; no subscribe/unsubscribe |
| Simpler than RxJS for state | No `BehaviorSubject`, `async` pipe, or manual teardown for plain values |

**Status by version (hedged; check the docs for your version):** `signal`, `computed` stable since v17; signal `input`/`output`/`model`/queries stable in v19; `effect`, `linkedSignal`, `toSignal`, `toObservable` stable in v20; `resource`, `rxResource` and `httpResource` were experimental in v19–v20 and are moving toward stable in later versions.

## 2. `signal()`: Writable State

```ts
import { signal } from '@angular/core';

const count = signal(0);          // WritableSignal<number>
count();                          // read: 0
count.set(5);                     // replace
count.update(n => n + 1);         // derive from previous: 6

const readonlyCount = count.asReadonly();   // Signal<number>, no set/update
```

In a component:

```ts
// src/app/features/claims/claims-list/claims-list.component.ts
import { Component, signal } from '@angular/core';
import { Claim, ClaimStatus } from '../claim.model';

@Component({
  selector: 'app-claims-list',
  template: `
    <select [value]="statusFilter()" (change)="statusFilter.set($any($event.target).value)">
      <option>All</option><option>Pending</option><option>Approved</option>
      <option>Rejected</option><option>Settled</option>
    </select>
    <p>{{ claims().length }} claims loaded</p>
  `,
})
export class ClaimsListComponent {
  claims = signal<Claim[]>([]);
  statusFilter = signal<ClaimStatus | 'All'>('All');

  addClaim(c: Claim) {
    this.claims.update(list => [...list, c]);       // new array: immutable update
  }
  markApproved(id: number, approvedAmount: number) {
    this.claims.update(list =>
      list.map(c => (c.claimId === id ? { ...c, status: 'Approved', approvedAmount } : c)));
  }
}
```

**Do not mutate in place.** `this.claims().push(c)` changes the array but not the reference; the signal does not know, and nothing updates. Always `set` or `update` with a new value.

**Coming from C#:** a signal is like a property that raises `INotifyPropertyChanged` automatically, and `computed` is like a cached calculated property that knows its own dependencies.

## 3. `computed()`: Derived State

```ts
import { computed } from '@angular/core';

export class ClaimsDashboardComponent {
  claims = signal<Claim[]>(SAMPLE_CLAIMS);              // the 7 sample claims

  total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));          // 605000

  pending = computed(() => this.claims().filter(c => c.status === 'Pending'));
  pendingCount = computed(() => this.pending().length);                             // 2
  pendingTotal = computed(() => this.pending().reduce((s, c) => s + c.amount, 0));  // 135000

  statusFilter = signal<ClaimStatus | 'All'>('All');
  visible = computed(() => {
    const f = this.statusFilter();
    return f === 'All' ? this.claims() : this.claims().filter(c => c.status === f);
  });
}
```

```html
<p>Total claimed: {{ total() | inr }}</p>                       <!-- ₹6,05,000 -->
<p>{{ pendingCount() }} pending ({{ pendingTotal() | inr }})</p> <!-- 2 pending (₹1,35,000) -->
```

How `computed` behaves:

- **Lazy:** the function runs the first time someone reads it.
- **Memoised:** later reads return the cached value until a dependency changes.
- **Dynamic dependencies:** only signals actually read during the last run are tracked. In `cond() ? a() : b()`, `b` is not a dependency while `cond()` is true.
- **Read-only:** no `set`. Must be pure (no side effects, no HTTP calls).
- Computed values can depend on other computed values (`pendingCount` depends on `pending`).

```mermaid
flowchart LR
    claims["claims (signal)"] --> total["total (computed)"]
    claims --> pending["pending (computed)"]
    pending --> pc["pendingCount"]
    pending --> pt["pendingTotal"]
    filter["statusFilter (signal)"] --> visible["visible (computed)"]
    claims --> visible
    total --> tpl["Template"]
    pc --> tpl
    pt --> tpl
    visible --> tpl
```

## 4. `effect()`: Side Effects

An effect runs a function whenever the signals it reads change. It always runs at least once, asynchronously, as part of change detection.

```ts
import { Component, effect, signal, inject } from '@angular/core';

export class ClaimsListComponent {
  statusFilter = signal<ClaimStatus | 'All'>(
    (localStorage.getItem('claims.filter') as ClaimStatus | 'All') ?? 'All');

  constructor() {
    effect(() => {
      localStorage.setItem('claims.filter', this.statusFilter());   // sync to storage
    });

    effect((onCleanup) => {
      const id = setInterval(() => console.log('polling', this.statusFilter()), 30_000);
      onCleanup(() => clearInterval(id));       // runs before the next execution and on destroy
    });
  }
}
```

- Create effects in an **injection context** (constructor, field initialiser) or pass `{ injector }`.
- Effects created in a component are destroyed with the component; in a root service they live for the app.
- Two kinds since v19/v20: component effects run during change detection before the component's view is checked; root effects (created in services) run before components. You rarely need to think about this.

**Good uses:** logging and analytics, syncing to `localStorage`, calling a non-Angular library (chart, map) with new data, manual DOM work that cannot be expressed in a template.

**When not to use `effect`:**

```ts
// BAD: copying one signal into another
effect(() => this.pendingCount.set(this.claims().filter(c => c.status === 'Pending').length));

// GOOD: derive it
pendingCount = computed(() => this.claims().filter(c => c.status === 'Pending').length);
```

- Do not use effects to derive state: use `computed` or `linkedSignal`.
- Do not use effects to fetch data on change: use `resource`/`httpResource` or RxJS.
- Writing to signals inside effects is allowed since v19 (the `allowSignalWrites` flag was removed), but it is often a sign of a missing `computed` and can cause extra render passes or loops.

## 5. `untracked`: Read Without Subscribing

Inside `computed` or `effect`, every signal read becomes a dependency. `untracked` reads a value without creating that link.

```ts
import { effect, untracked } from '@angular/core';

constructor() {
  effect(() => {
    const filter = this.statusFilter();                 // tracked: effect reruns when filter changes
    const user = untracked(() => this.auth.user());     // not tracked
    this.analytics.track('filter_changed', { filter, user: user?.name });
  });
}
```

Also wrap calls into services or third-party code in `untracked(() => ...)` when you are not sure what signals they read internally; otherwise the effect may rerun unexpectedly.

## 6. `linkedSignal`: Writable State That Resets

Sometimes state is **mostly derived** but the user can also change it. Example: the selected claim defaults to the first claim in the list; the user can pick another; when the list changes (new filter), the selection should reset if the selected claim is no longer present.

```ts
import { linkedSignal } from '@angular/core';

export class ClaimsMasterDetailComponent {
  claims = signal<Claim[]>([]);

  // Short form: resets to the first claim whenever claims() changes
  selected = linkedSignal(() => this.claims()[0] ?? null);

  // Long form: keep the previous selection if it is still in the new list
  selectedKeep = linkedSignal<Claim[], Claim | null>({
    source: this.claims,
    computation: (list, previous) =>
      list.find(c => c.claimId === previous?.value?.claimId) ?? list[0] ?? null,
  });

  select(c: Claim) {
    this.selectedKeep.set(c);         // writable like a normal signal
  }
}
```

| | `computed` | `linkedSignal` | `signal` + `effect` |
| --- | --- | --- | --- |
| Derived from others | Yes | Yes | Manually |
| Writable | No | Yes | Yes |
| Resets when source changes | Always recomputes | Yes | Only if you code it |
| Recommended | Pure derivation | Derived default + user override | Avoid for this |

`linkedSignal` was developer preview in v19 and is stable in v20. Signal **inputs** are read-only, so `linkedSignal(() => this.claim().amount)` is also the standard way to make an editable local copy of an input.

## 7. Async Data: `resource`, `rxResource`, `httpResource`

Signals are synchronous. For async loading driven by signals, Angular adds resource APIs that expose `value()`, `isLoading()`, `error()`, `status()` and `reload()` as signals.

**Hedge:** these APIs were **experimental** in v19 and v20 and have changed shape between releases (for example `request` was renamed to `params`, and `loader` to `stream` for `rxResource`, around v20). Check the docs for your exact version before relying on them in production code.

**`httpResource` (v19.2+): reactive GET via `HttpClient`**

```ts
import { httpResource } from '@angular/common/http';

export class ClaimDetailsComponent {
  claimId = input.required<number>();       // from the route with withComponentInputBinding()

  claim = httpResource<Claim>(() => `${environment.apiUrl}/api/claims/${this.claimId()}`);
  // reruns automatically when claimId() changes; previous request is cancelled
}
```

```html
@if (claim.isLoading()) { <p>Loading...</p> }
@else if (claim.error()) { <p role="alert">Could not load claim</p> }
@else if (claim.hasValue()) {
  <h2>Claim {{ claim.value().claimId }}: {{ claim.value().patientName }}</h2>
}
```

Because `httpResource` goes through `HttpClient`, interceptors (auth token, error handling) still apply. Use it for **reads**; do mutations (POST approve) with `HttpClient` methods.

**`resource` with a Promise loader**

```ts
import { resource } from '@angular/core';

claims = resource({
  params: () => ({ status: this.statusFilter(), page: this.page() }),   // 'request' in v19
  loader: async ({ params, abortSignal }) => {
    const qs = new URLSearchParams({ page: String(params.page), pageSize: '10' });
    if (params.status !== 'All') qs.set('status', params.status);
    const res = await fetch(`${environment.apiUrl}/api/claims?${qs}`, { signal: abortSignal });
    return (await res.json()) as PagedResult<Claim>;
  },
});
```

**`rxResource` with an Observable loader**

```ts
import { rxResource } from '@angular/core/rxjs-interop';

claims = rxResource({
  params: () => ({ status: this.statusFilter(), page: this.page() }),
  stream: ({ params }) => this.claimsService.getClaims(params),    // 'loader' in v19
});
```

| API | Loader | Package |
| --- | --- | --- |
| `resource` | `async` function / Promise (`fetch`) | `@angular/core` |
| `rxResource` | Observable (existing `HttpClient` services) | `@angular/core/rxjs-interop` |
| `httpResource` | URL or request function, uses `HttpClient` | `@angular/common/http` |

The HttpClient & Calling REST APIs page compares these with the classic `subscribe` approach.

## 8. Signal Inputs, Outputs and Queries (Recap)

Covered on Component Communication; all of them are signals (outputs are not signals but use the same function style):

```ts
claim = input.required<Claim>();                    // InputSignal<Claim>
pageSize = model(10);                               // ModelSignal<number>, writable
approve = output<number>();                         // OutputEmitterRef<number>
searchBox = viewChild<ElementRef>('search');        // Signal<ElementRef | undefined>
rows = viewChildren(ClaimRowComponent);             // Signal<readonly ClaimRowComponent[]>

isPending = computed(() => this.claim().status === 'Pending');   // derive from inputs
```

Because inputs are signals, you rarely need `ngOnChanges` any more (see Lifecycle Hooks).

## 9. Interop with RxJS: `toSignal` and `toObservable`

Angular's HTTP, router and forms APIs still return Observables. The `@angular/core/rxjs-interop` package bridges the two worlds.

**Observable to signal**

```ts
import { toSignal } from '@angular/core/rxjs-interop';

export class ClaimsListComponent {
  private claimsService = inject(ClaimsService);
  private route = inject(ActivatedRoute);

  claims = toSignal(this.claimsService.getAll(), { initialValue: [] as Claim[] });   // Signal<Claim[]>
  statusParam = toSignal(this.route.queryParamMap.pipe(map(p => p.get('status'))));  // Signal<string | null | undefined>
}
```

- Subscribes immediately and unsubscribes when the injection context (component) is destroyed.
- Without `initialValue` the type includes `undefined` until the first emission. Use `{ requireSync: true }` for sources that emit synchronously (e.g. `BehaviorSubject`).
- Errors from the Observable are thrown when the signal is read; handle them with `catchError` first.
- Must be called in an injection context (or pass `{ injector }`).

**Signal to Observable**

```ts
import { toObservable } from '@angular/core/rxjs-interop';

searchTerm = signal('');

results = toSignal(
  toObservable(this.searchTerm).pipe(
    debounceTime(300),
    distinctUntilChanged(),
    switchMap(term => this.claimsService.search(term)),
  ),
  { initialValue: [] as Claim[] },
);
```

`toObservable` emits asynchronously (via an effect), and only the latest value if the signal changes several times synchronously. This "signal in, RxJS in the middle, signal out" pattern is common for debounced search.

## 10. Equality Functions

A signal notifies dependents only when the new value is **not equal** to the old one. The default check is `Object.is` (reference equality for objects).

```ts
const filter = signal({ status: 'Pending', page: 1 });
filter.set({ status: 'Pending', page: 1 });    // new object: dependents rerun

const filterDeep = signal(
  { status: 'Pending', page: 1 },
  { equal: (a, b) => a.status === b.status && a.page === b.page },
);
filterDeep.set({ status: 'Pending', page: 1 }); // equal: no notification
```

`computed` accepts the same `equal` option, which helps when a computed returns a new array with the same contents. Do not use deep-equality libraries on large objects in hot paths; the comparison itself costs time.

## 11. Signals vs RxJS: When to Use Which

| Need | Use | Why |
| --- | --- | --- |
| Component UI state (filter, selected tab, open dialog) | Signal | Synchronous, simple |
| Derived values (totals, filtered list) | `computed` | Cached, automatic |
| State shared through a service | Signals in the service | No subscriptions to manage |
| Single HTTP GET driven by inputs | `httpResource` / `rxResource` (or `toSignal`) | Loading/error signals included |
| Debounce, throttle, retry, polling | RxJS | Time-based operators |
| Cancelling in-flight requests on new input | RxJS `switchMap` (or resource) | Built-in cancellation |
| Combining event streams (websocket + HTTP) | RxJS | Streams of events, not state |
| Router events, form `valueChanges` | RxJS, convert with `toSignal` if needed | APIs are Observable-based |

Rule of thumb: **signals for state, RxJS for events over time**. Convert at the boundary. RxJS Essentials for Angular covers operators in detail.

## 12. Angular Signals vs React Hooks

| Angular | React | Difference |
| --- | --- | --- |
| `signal(0)` / `.set()` / `.update()` | `useState(0)` / `setX` | Signals can live anywhere (services, files); hooks only in components |
| Read `count()` | Read `count` | Signal read is a function call that tracks dependencies |
| `computed(() => ...)` | `useMemo(() => ..., [deps])` | No dependency array; tracking is automatic |
| `effect(() => ...)` | `useEffect(() => ..., [deps])` | No deps array; cleanup via `onCleanup` |
| `linkedSignal` | `useState` + reset with `key` or effect | Built-in "reset when source changes" |
| `httpResource` | TanStack Query / RTK Query hooks | Simpler, no cache sharing across components |
| Change re-renders | Only dependents of that signal | Whole component function re-runs, children too (unless memoised) |

React re-executes the component function on every state change and relies on memoisation to skip work. Angular components are created once; signals update only the bindings that read them. There are no stale closures and no rules-of-hooks ordering constraints.

## 13. Practice

**1. Totals.** Given `claims = signal<Claim[]>(SAMPLE)`, add computed `settledTotal` (expected 355000) and `approvedPayout` (sum of non-null `approvedAmount`, expected 360000).

```ts
settledTotal = computed(() => this.claims().filter(c => c.status === 'Settled').reduce((s, c) => s + c.amount, 0));
approvedPayout = computed(() => this.claims().reduce((s, c) => s + (c.approvedAmount ?? 0), 0));
```

**2. Immutable approve.** Approve claim 1007 for 15000 without mutating.

```ts
this.claims.update(list => list.map(c =>
  c.claimId === 1007 ? { ...c, status: 'Approved' as const, approvedAmount: 15000 } : c));
// pendingTotal() now 120000
```

**3. Persist the page size.** Save `pageSize` to `localStorage` whenever it changes.

```ts
pageSize = signal(Number(localStorage.getItem('pageSize') ?? 10));
constructor() { effect(() => localStorage.setItem('pageSize', String(this.pageSize()))); }
```

**4. Editable copy of an input.** In `ApproveFormComponent`, let the officer edit an amount that defaults to the claim amount and resets when a different claim is passed.

```ts
claim = input.required<Claim>();
amount = linkedSignal(() => this.claim().amount);
// <input type="number" [value]="amount()" (input)="amount.set(+$any($event.target).value)" />
```

**5. Debounced search.** Turn a `query` signal into a debounced results signal.

```ts
query = signal('');
results = toSignal(toObservable(this.query).pipe(
  debounceTime(300), switchMap(q => this.claimsService.search(q))), { initialValue: [] });
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A signal holds a value and tracks readers; read with `()`, write with `set`/`update`.
- Update immutably: new arrays/objects, never `push` into a signal's value.
- `computed` is lazy, cached and read-only; dependencies are tracked automatically.
- `effect` is for side effects (storage, logging, third-party APIs), not for deriving state.
- `untracked` reads a signal without making it a dependency.
- `linkedSignal` is writable state derived from a source that resets when the source changes (stable v20).
- `resource`, `rxResource`, `httpResource` load async data driven by signals; experimental in v19–v20, API names changed, so check your version.
- `toSignal` and `toObservable` bridge RxJS and signals; call them in an injection context.
- Default equality is `Object.is`; supply `equal` to suppress needless updates.
- Signals for state, RxJS for event streams and time-based operations.

**Cheat sheet**

```ts
const claims = signal<Claim[]>([]);
claims.set(list); claims.update(l => [...l, c]); claims();          // read
const ro = claims.asReadonly();
const total = computed(() => claims().reduce((s, c) => s + c.amount, 0));
effect((onCleanup) => { save(filter()); onCleanup(() => {/* teardown */}); });
untracked(() => user());
const selected = linkedSignal(() => claims()[0] ?? null);
const keep = linkedSignal<Claim[], Claim | null>({ source: claims,
  computation: (list, prev) => list.find(c => c.claimId === prev?.value?.claimId) ?? list[0] ?? null });
const claim = httpResource<Claim>(() => `${api}/api/claims/${id()}`);   // value(), isLoading(), error(), reload()
const res = rxResource({ params: () => ({ page: page() }), stream: ({ params }) => svc.getClaims(params) });
const fromObs = toSignal(obs$, { initialValue: [] });
const toObs = toObservable(searchTerm);
const f = signal({ page: 1 }, { equal: (a, b) => a.page === b.page });
```

**Checklist**

- [ ] Create writable signals and update them immutably
- [ ] Derive totals (605000) and pending total (135000) with `computed`
- [ ] Write an effect with cleanup and explain why it is not for derived state
- [ ] Use `untracked` to avoid an unwanted dependency
- [ ] Implement a selected-claim `linkedSignal` that survives list refreshes
- [ ] Load a claim with `httpResource` and render loading/error/value states
- [ ] Convert an Observable with `toSignal` and a signal with `toObservable`
- [ ] Add a custom `equal` function to a signal
- [ ] Decide signals vs RxJS for a given requirement

**Interview questions (short answers)**

1. **What is a signal?** A reactive value wrapper that notifies dependents when it changes; read by calling it.
2. **`set` vs `update`?** `set` replaces the value; `update` computes the new value from the previous one.
3. **Why doesn't `claims().push(x)` update the UI?** The reference is unchanged and no `set`/`update` was called, so no notification happens.
4. **How is `computed` different from a method?** It is cached and recomputes only when its tracked signals change; a method runs on every call.
5. **When should you use `effect`?** For side effects that leave the signal graph: storage, logging, imperative third-party APIs.
6. **Why not set signals inside effects to derive state?** It adds extra cycles and risks loops; `computed`/`linkedSignal` are synchronous and declarative.
7. **What does `untracked` do?** Reads signals without registering them as dependencies of the current computed/effect.
8. **What problem does `linkedSignal` solve?** Writable state with a derived default that resets when its source changes, e.g. a selected item.
9. **What are `resource` and `httpResource`?** Signal-based async loaders exposing `value`, `isLoading`, `error`, `reload`; experimental in v19–v20.
10. **How do you convert an Observable to a signal?** `toSignal(obs$, { initialValue })` in an injection context; it auto-unsubscribes.
11. **How do signals enable zoneless Angular?** Writing a signal read by a template schedules change detection, so Angular does not need Zone.js to guess.
12. **What equality does a signal use?** `Object.is` by default; customise with the `equal` option.
13. **Signals or RxJS for debounced search?** RxJS for debounce/switchMap, wrapped with `toObservable`/`toSignal` at the edges.
14. **Signals vs React `useState`?** Signals work outside components, track dependencies automatically, and update only dependent bindings instead of re-running the component.
15. **Do computed signals need a dependency list like `useMemo`?** No; dependencies are discovered at runtime from the signals read.
