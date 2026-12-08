# RxJS Essentials for Angular

RxJS is the library of Observables and operators that `HttpClient`, the router and reactive forms are built on. This page covers what you need day to day in the Claims Portal: creating and subscribing to Observables, cleaning up, Subjects, the key operators (with marble diagrams), the four flattening operators, and how RxJS and signals work together.

## 1. Observables vs Promises

An **Observable** is a lazy stream of zero or more values over time, which may complete or error. A **Promise** is a single future value that starts immediately.

| | Promise | Observable |
| --- | --- | --- |
| Values | Exactly one (or rejection) | Zero, one or many |
| Starts | Eagerly, when created | Lazily, on `subscribe` (cold) |
| Cancellable | No (needs `AbortController`) | Yes, `unsubscribe()` |
| Multiple consumers | Share one result | Cold: each subscriber re-runs the producer |
| Operators | `then`/`catch` only | 100+ composable operators |
| Sync or async | Always async (microtask) | Can emit synchronously |
| Angular uses it for | Router navigation results, `firstValueFrom` | HTTP, router events/params, form `valueChanges`, `EventEmitter` |

```ts
import { Observable, firstValueFrom, lastValueFrom } from 'rxjs';

// Convert when you need a Promise (e.g. inside async/await code)
const claim = await firstValueFrom(this.claims.getClaim(1002));
```

**Coming from C#:** an Observable is `IObservable<T>` from Rx.NET; operators are like LINQ over events (`Select` = `map`, `Where` = `filter`). A Promise is like `Task<T>`.

**Angular vs React:** React apps rarely use RxJS; async state lives in hooks or RTK Query. In Angular it is part of the framework APIs, though signals now cover most synchronous UI state.

## 2. Creating Observables

```ts
import { of, from, interval, timer, fromEvent, EMPTY, throwError, Observable } from 'rxjs';

of(1001, 1002, 1003);                       // emits each value, then completes
from([1001, 1002]);                         // from an array
from(fetch('/api/claims'));                 // from a Promise
interval(30_000);                           // 0, 1, 2 ... every 30 s (never completes)
timer(2000);                                // one value after 2 s, then completes
timer(0, 30_000);                           // immediately, then every 30 s
fromEvent<KeyboardEvent>(document, 'keydown');
EMPTY;                                      // completes immediately with no values
throwError(() => new Error('boom'));        // errors immediately

// By hand: the producer function runs per subscriber; return teardown logic
const clock$ = new Observable<Date>((subscriber) => {
  const id = setInterval(() => subscriber.next(new Date()), 1000);
  return () => clearInterval(id);           // runs on unsubscribe
});
```

Naming convention: a trailing `$` (`claims$`) marks an Observable variable.

**Marble notation** used on this page: time flows left to right, `-` is a time frame, letters/numbers are emitted values, `|` is complete, `#` is error.

```text
of(1,2,3):      (123|)
interval(10):   -0-1-2-3-4-...
timer(20):      --0|
```

## 3. Subscribing and Unsubscribing

```ts
const sub = this.claims.getClaims().subscribe({
  next: (page) => console.log(page.totalCount),
  error: (err) => console.error(err),
  complete: () => console.log('done'),
});
sub.unsubscribe();
```

**Do I need to unsubscribe?**

| Source | Completes by itself? | Unsubscribe needed? |
| --- | --- | --- |
| `HttpClient` call | Yes, after one response | Not for leaks; do it to cancel if the component may be destroyed mid-request |
| `interval`, `fromEvent`, `Subject`s in services | No | **Yes** |
| `route.paramMap`, `form.valueChanges` | Lives with the component | Recommended (harmless and consistent) |
| `router.events`, store selectors (singletons) | No | **Yes** |

**Ways to clean up (best first)**

```ts
import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';

export class DashboardComponent {
  private readonly destroyRef = inject(DestroyRef);

  // 1. toSignal: subscribes now, unsubscribes on destroy
  readonly ticks = toSignal(interval(30_000), { initialValue: 0 });

  constructor() {
    // 2. takeUntilDestroyed() with no argument works in an injection context (constructor/field)
    interval(30_000).pipe(takeUntilDestroyed()).subscribe(() => this.refresh());
  }

  startPolling() {
    // 3. outside an injection context, pass the DestroyRef
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.refresh());
  }
  refresh() { /* ... */ }
}
```

4. The `async` pipe in templates (`claims$ | async`) subscribes and unsubscribes automatically.

**Older style:** a `private destroy$ = new Subject<void>()`, `takeUntil(this.destroy$)` in every pipe, and `ngOnDestroy() { this.destroy$.next(); this.destroy$.complete(); }`. Still correct, just more code. Put `takeUntil`/`takeUntilDestroyed` **last** in the pipe so later operators cannot re-subscribe past it.

## 4. Subjects

A **Subject** is both an Observable and an observer: you can push values into it with `next()` and many subscribers receive them (it is **hot** and multicast).

| Type | New subscriber receives | Typical use |
| --- | --- | --- |
| `Subject<T>` | Only future values | Event bus, "approve clicked" stream |
| `BehaviorSubject<T>` | The current value immediately, then future values (needs an initial value; `.value` getter) | State in a service (pre-signals) |
| `ReplaySubject<T>(n)` | The last `n` values, then future values | Cache last results for late subscribers |
| `AsyncSubject<T>` | Only the last value, on completion | Rare |

```ts
// Older-style state service with BehaviorSubject (very common in existing apps)
@Injectable({ providedIn: 'root' })
export class SelectedClaimService {
  private readonly selected = new BehaviorSubject<Claim | null>(null);
  readonly selected$ = this.selected.asObservable();   // expose read-only
  select(c: Claim) { this.selected.next(c); }
  get current() { return this.selected.value; }
}

// Modern equivalent with a signal
@Injectable({ providedIn: 'root' })
export class SelectedClaimStore {
  private readonly _selected = signal<Claim | null>(null);
  readonly selected = this._selected.asReadonly();
  select(c: Claim) { this._selected.set(c); }
}
```

Expose Subjects as Observables (`asObservable()`) so other code cannot call `next()`. For new state, prefer signals (see Signals and State Management); keep Subjects for **event streams** that need time-based operators.

## 5. Basic Operators: `map`, `filter`, `tap`

Operators are functions passed to `pipe()`. Each returns a new Observable; the source is never mutated.

```text
source:          --1001--1002--1003--|
map(id => 'C'+id) --C1001-C1002-C1003-|
filter(id > 1001) --------1002--1003--|
```

```ts
import { map, filter, tap } from 'rxjs';

this.claims.getClaims({ pageSize: 100 }).pipe(
  map((page) => page.items),                                         // PagedResult<Claim> -> Claim[]
  map((items) => items.filter((c) => c.status === 'Pending')),       // Array.filter inside map
  tap((pending) => console.debug('pending', pending.length)),        // side effect, value unchanged
);

this.route.paramMap.pipe(
  map((p) => Number(p.get('claimId'))),
  filter((id) => !Number.isNaN(id)),                                 // RxJS filter drops emissions
);
```

Do not confuse the RxJS `filter` operator (drops whole emissions) with `Array.prototype.filter` inside `map` (filters items within one emitted array).

## 6. Flattening Operators: `switchMap`, `mergeMap`, `concatMap`, `exhaustMap`

When each value triggers another Observable (usually an HTTP call), you need a **flattening** operator. They differ only in what happens if a new outer value arrives while an inner Observable is still running.

```text
outer:        --a-----b--c---------|
inner(x):     x takes 4 frames: ---X|

switchMap:    ------------C---|        (a's and b's inner cancelled when the next arrives)
mergeMap:     ------A---B--C---|       (all run in parallel; order by finish time)
concatMap:    ------A---B---C--|       (queued; one at a time, in order)
exhaustMap:   ------A------C---|       (b ignored while a was running)
```

| Operator | On a new value while busy | Claims Portal example |
| --- | --- | --- |
| `switchMap` | **Cancel** the previous inner, start the new one | Patient search type-ahead; loading claim details when `claimId` changes; filter changes on the list |
| `mergeMap` | Run **in parallel** | Approving several selected claims at once (limit with `mergeMap(fn, 3)`) |
| `concatMap` | **Queue** and run in order | Saving draft notes in order; bulk updates that must not overlap |
| `exhaustMap` | **Ignore** new values until the current one finishes | Approve button double-click; login submit; "Refresh" button spam |

```ts
// exhaustMap: a double-clicked Approve sends ONE request
private readonly approveClicks = new Subject<number>();

constructor() {
  this.approveClicks.pipe(
    exhaustMap((amount) => this.claims.approveClaim(this.claimId(), amount)),
    takeUntilDestroyed(),
  ).subscribe((updated) => this.claim.set(updated));
}

approve(amount: number) { this.approveClicks.next(amount); }
```

```ts
// mergeMap with concurrency: approve selected claims, max 3 requests at a time
from(selectedIds).pipe(
  mergeMap((id) => this.claims.approveClaim(id, amounts[id]), 3),
  toArray(),                                                     // collect results when all finish
).subscribe((results) => this.toast.info(`${results.length} claims approved`));
```

Rule of thumb: **reads → `switchMap`, writes → `concatMap` or `exhaustMap`, independent parallel work → `mergeMap`.** Avoid `switchMap` for writes: cancelling the client request does not cancel the server work, so you lose the response without undoing the change.

Avoid nested `subscribe` calls inside `subscribe`; that is what flattening operators replace.

## 7. Search with `debounceTime` and `distinctUntilChanged`

```text
keys:                 -R-a-v-i-----------K-u------
debounceTime(300):    -----------Ravi---------Ku--   (emit after 300 ms of silence)
distinctUntilChanged: suppress if same as previous emission
switchMap(search):    cancel the request for 'Ravi' if 'Ku' arrives before it returns
```

```ts
@Component({
  selector: 'app-patient-search',
  imports: [ReactiveFormsModule],
  template: `
    <input [formControl]="term" placeholder="Search patient" />
    @for (c of results(); track c.claimId) { <p>{{ c.claimId }} {{ c.patientName }}</p> }
  `,
})
export class PatientSearchComponent {
  private readonly claims = inject(ClaimsService);
  readonly term = new FormControl('', { nonNullable: true });

  readonly results = toSignal(
    this.term.valueChanges.pipe(
      map((t) => t.trim()),
      debounceTime(300),
      distinctUntilChanged(),
      switchMap((t) =>
        t.length < 2
          ? of([] as Claim[])
          : this.claims.searchClaims(t).pipe(               // hypothetical ?search= endpoint
              map((p) => p.items),
              catchError(() => of([] as Claim[])),          // keep the stream alive on error
            ),
      ),
    ),
    { initialValue: [] as Claim[] },
  );
}
```

Note `catchError` is **inside** the `switchMap`. If it were on the outer pipe, the first failed request would complete the whole stream and search would stop working.

## 8. Combining Streams: `combineLatest`, `forkJoin`

```text
status$:        -P-----------A------
page$:          ---1-----2----------
combineLatest:  ---[P,1]-[P,2]-[A,2]-   (needs one value from each, then emits on any change)

getClaims$:     -----X|
getHospitals$:  ---H|
forkJoin:       -----[X,H]|             (waits for ALL to complete, emits last values once)
```

```ts
// combineLatest: list query from route query params + a page size signal
const query$ = combineLatest([this.route.queryParamMap, toObservable(this.pageSize)]).pipe(
  map(([qp, size]) => ({ status: qp.get('status') ?? undefined, page: Number(qp.get('page') ?? 1), pageSize: size })),
);

// forkJoin: load dashboard data in parallel, render once all arrive
forkJoin({
  pending: this.claims.getClaims({ status: 'Pending', pageSize: 1 }),
  all: this.claims.getClaims({ pageSize: 1 }),
  hospitals: this.claims.getHospitals(),
}).subscribe(({ pending, all, hospitals }) => { /* 2 pending of 7, 3 hospitals */ });
```

| Operator | Emits | Completes | Use for |
| --- | --- | --- | --- |
| `combineLatest` | Every time any source emits (after all emitted once) | When all complete | Live inputs: filters, params |
| `forkJoin` | Once, with last values | When all complete (errors if any errors) | Parallel HTTP calls |
| `zip` | Pairs by index | When any completes | Rare |
| `withLatestFrom` | When the main source emits, with the latest of the other | With main | "On click, read current filter" |
| `merge` | Every value from any source | When all complete | Merging event streams |

Warning: `forkJoin` never emits if a source never completes (e.g. `interval`), and `combineLatest` never emits if a source never emits.

## 9. Errors and Cleanup: `catchError`, `retry`, `finalize`

```ts
this.claims.getClaim(id).pipe(
  retry({ count: 2, delay: 500 }),                    // re-subscribe on error (resend request)
  catchError((err: HttpErrorResponse) => {
    this.error.set(err.status === 404 ? 'Claim not found' : 'Could not load claim');
    return of(null);                                  // replace the error with a fallback value
  }),
  finalize(() => this.loading.set(false)),            // runs on complete, error or unsubscribe
).subscribe((c) => this.claim.set(c));
```

```text
source:         --a--#
retry(1):       --a----a--#          (resubscribes once, then errors)
catchError(()=>of(x)): --a--(x|)
```

`catchError` must return an Observable: `of(fallback)`, `EMPTY` (complete silently) or `throwError(() => mapped)` (rethrow). An error **terminates** the stream; to keep a long-lived stream alive, catch inside the flattening operator.

## 10. Sharing: `shareReplay`

HTTP Observables are cold: two subscribers = two requests. `shareReplay` makes the source shared and replays the latest value to late subscribers.

```ts
@Injectable({ providedIn: 'root' })
export class HospitalsService {
  private readonly http = inject(HttpClient);
  // one request for the app's lifetime; every subscriber gets the cached list
  readonly hospitals$ = this.http.get<Hospital[]>(`${environment.apiUrl}/api/hospitals`).pipe(
    shareReplay({ bufferSize: 1, refCount: false }),
  );
}
```

- `refCount: true` unsubscribes from the source when the last subscriber leaves (re-fetches next time); `false` keeps the cached value forever.
- An error is not cached by `shareReplay`; the next subscriber retries.
- `share()` multicasts without replay; late subscribers miss earlier values.
- For caching with invalidation, a store or `httpResource` is usually clearer (see State Management).

## 11. RxJS and Signals Interop

`@angular/core/rxjs-interop` bridges the two worlds.

```ts
import { toSignal, toObservable, rxResource } from '@angular/core/rxjs-interop';

// Observable -> Signal (subscribes immediately, unsubscribes on destroy; injection context required)
readonly queryParams = toSignal(this.route.queryParamMap);
readonly hospitals = toSignal(this.claims.getHospitals(), { initialValue: [] as Hospital[] });
readonly clock = toSignal(interval(1000), { requireSync: false });

// Signal -> Observable (emits asynchronously when the signal changes, via an effect)
readonly status = signal<ClaimStatus | undefined>(undefined);
readonly page$ = toObservable(this.status).pipe(
  debounceTime(200),
  switchMap((s) => this.claims.getClaims({ status: s })),
);

// rxResource: signal params -> Observable loader -> resource signals (value, isLoading, error)
readonly claim = rxResource({ params: () => this.claimId(), stream: ({ params }) => this.claims.getClaim(params) });
```

- `toSignal` without `initialValue` gives `T | undefined`; with `requireSync: true` the source must emit synchronously (e.g. a `BehaviorSubject`).
- `toSignal` errors are rethrown when the signal is read; catch them in the pipe.
- `outputFromObservable` / `outputToObservable` bridge component outputs.

**When to use which**

| Use signals for | Use RxJS for |
| --- | --- |
| Component and app state (selected claim, filters, form flags) | Events over time: typing, clicks, websockets, polling |
| Derived values (`computed` totals, counts) | Time operators: `debounceTime`, `throttleTime`, `delay`, `retry` with backoff |
| Template bindings (no `async` pipe, works zoneless) | Cancellation and concurrency (`switchMap`, `exhaustMap`) |
| Simple data loading (`httpResource`, `resource`) | Combining several async sources (`combineLatest`, `forkJoin`) |
| Synchronous reads anywhere | Interceptors, router events, legacy APIs that return Observables |

A common modern pattern: **RxJS in the plumbing, signals at the edge**. Do the time-based work in a pipe, then `toSignal` the result for the template.

## 12. Practice

**1. Poll the pending count every 30 seconds, starting immediately, cancelling any slow previous request.**

```ts
readonly pendingCount = toSignal(
  timer(0, 30_000).pipe(
    switchMap(() => this.claims.getClaims({ status: 'Pending', pageSize: 1 })),
    map((p) => p.totalCount),
  ),
  { initialValue: 0 },
);
```

**2. Which operator for a "Reject" button the user might double-click?** `exhaustMap`: ignore clicks while the reject request is in flight.

**3. Load a claim and the hospital list in parallel and combine them.**

```ts
forkJoin([this.claims.getClaim(1002), this.claims.getHospitals()]).pipe(
  map(([claim, hospitals]) => ({ claim, hospital: hospitals.find((h) => h.hospitalName === claim.hospitalName) })),
);
```

**4. Fix this leak:** `ngOnInit() { this.router.events.subscribe(e => this.log(e)); }`

```ts
constructor() { inject(Router).events.pipe(takeUntilDestroyed()).subscribe((e) => this.log(e)); }
```

**5. Turn a `status` signal into a debounced request stream and back into a signal.**

```ts
readonly result = toSignal(toObservable(this.status).pipe(
  debounceTime(200), switchMap((s) => this.claims.getClaims({ status: s }))));
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Observables are lazy, cancellable streams of many values; Promises are eager single values.
- HTTP Observables are cold and complete after one response; each subscribe sends a request.
- Clean up long-lived subscriptions with `toSignal`, the `async` pipe, or `takeUntilDestroyed`.
- `Subject` for events, `BehaviorSubject` for current-value state (legacy), `ReplaySubject` for replaying history; expose via `asObservable()`.
- `switchMap` cancels (reads/search), `mergeMap` parallel, `concatMap` queue (ordered writes), `exhaustMap` ignore (double-click).
- `debounceTime` + `distinctUntilChanged` + `switchMap` is the standard search pipeline.
- `combineLatest` for live combinations, `forkJoin` for parallel one-shot calls.
- Put `catchError` inside the flattening operator to keep outer streams alive; `finalize` for cleanup.
- `shareReplay(1)` to avoid duplicate HTTP calls for shared data.
- Use signals for state and templates, RxJS for time and concurrency; bridge with `toSignal`/`toObservable`.

**Cheat sheet**

```ts
of(1, 2); from([1, 2]); interval(1000); timer(0, 30_000); fromEvent(el, 'click');
const s = new Subject<number>(); const b = new BehaviorSubject<Claim | null>(null);

src$.pipe(map(x => x * 2), filter(x => x > 0), tap(console.log));
term$.pipe(debounceTime(300), distinctUntilChanged(), switchMap(t => api.search(t).pipe(catchError(() => of([])))));
clicks$.pipe(exhaustMap(() => api.approve(id, amt)));
ids$.pipe(concatMap(id => api.save(id)));
from(ids).pipe(mergeMap(id => api.approve(id, 0), 3), toArray());
combineLatest([a$, b$]).pipe(map(([a, b]) => ({ a, b })));
forkJoin({ claims: api.getClaims(), hospitals: api.getHospitals() });
http$.pipe(retry({ count: 2, delay: 500 }), catchError(() => of(null)), finalize(() => loading.set(false)));
http$.pipe(shareReplay({ bufferSize: 1, refCount: true }));

obs$.pipe(takeUntilDestroyed()).subscribe();        // in constructor/field
obs$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
const sig = toSignal(obs$, { initialValue: [] });
const obs = toObservable(sig);
const value = await firstValueFrom(http$);
```

**Checklist**

- [ ] Explain Observable vs Promise and cold vs hot
- [ ] Create Observables with `of`, `from`, `interval`, `timer`, `fromEvent`
- [ ] Clean up with `takeUntilDestroyed`, `toSignal` and the `async` pipe
- [ ] Use `BehaviorSubject` and the equivalent signal for shared state
- [ ] Pick the right flattening operator for search, approve, ordered saves and bulk actions
- [ ] Build a debounced patient search with error handling inside `switchMap`
- [ ] Load dashboard data with `forkJoin`
- [ ] Cache hospitals with `shareReplay`
- [ ] Convert between signals and Observables
- [ ] Read a marble diagram

**Interview questions (short answers)**

1. **Observable vs Promise?** Observables are lazy, can emit many values, can be cancelled and composed with operators; Promises are eager and resolve once.
2. **Cold vs hot Observable?** Cold starts a new producer per subscriber (HTTP); hot shares one producer among subscribers (Subjects, DOM events).
3. **Do you need to unsubscribe from HttpClient calls?** Not for leaks because they complete, but unsubscribing cancels an in-flight request.
4. **What does `takeUntilDestroyed` do?** Completes the stream when the surrounding component, directive or service is destroyed.
5. **Subject vs BehaviorSubject?** A BehaviorSubject has a current value, requires an initial value and gives it to new subscribers; a Subject only emits future values.
6. **`switchMap` vs `mergeMap`?** `switchMap` cancels the previous inner Observable; `mergeMap` runs all concurrently.
7. **When use `concatMap`?** When inner operations must run one at a time in order, such as sequential saves.
8. **When use `exhaustMap`?** To ignore new triggers while one is running, e.g. a double-clicked submit button.
9. **Why `debounceTime` and `distinctUntilChanged` in search?** To wait for typing to pause and skip repeated identical terms, reducing requests.
10. **`combineLatest` vs `forkJoin`?** `combineLatest` emits on every change after all emitted once; `forkJoin` emits once when all complete.
11. **Why put `catchError` inside `switchMap`?** An error terminates a stream; catching inside keeps the outer stream (e.g. search input) alive.
12. **What does `shareReplay(1)` do?** Shares one subscription to the source and replays the latest value to new subscribers.
13. **What does `finalize` do?** Runs a callback when the stream completes, errors or is unsubscribed.
14. **How do you convert between RxJS and signals?** `toSignal(obs$)` and `toObservable(signal)` from `@angular/core/rxjs-interop`.
15. **Signals or RxJS?** Signals for state and derived values; RxJS for events over time, cancellation, concurrency and combining async sources.
