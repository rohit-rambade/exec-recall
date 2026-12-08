# State Management

Where state lives in an Angular app and which tool fits: plain services with signals, NgRx SignalStore (the modern default when you need a store), and classic NgRx Store for the many existing codebases that use it. The running example is a `ClaimsStore` that loads claims and approves them with an optimistic update.

## 1. Kinds of State

Before picking a library, sort the state by kind. Most "state management" problems come from putting state in the wrong place.

| Kind | Example in the Claims Portal | Where it belongs |
| --- | --- | --- |
| Local UI state | Is the filter panel open? Selected row | Component `signal()` |
| Form state | New Claim form values, errors | Reactive form (see "Reactive Forms") |
| URL state | `?status=Pending&page=2`, `/claims/1002` | Router (query params, route params) |
| Server cache | List of claims, hospitals | Service/store that fetches and caches |
| Shared client state | Logged-in user, theme, notifications | Root service with signals or a store |

```mermaid
flowchart LR
  A["Component signals (local)"] --> B["Feature service / SignalStore (shared)"]
  B --> C["HttpClient (server)"]
  D["Router (URL state)"] --> A
  E["Reactive form (form state)"] --> A
```

Rules of thumb:

- Keep state **as local as possible**; lift it to a service only when two unrelated components need it.
- Anything a user might bookmark or share (filters, page number, selected claim) goes in the **URL**.
- Server data is a **cache**, not app-owned truth: it needs loading/error flags, refetching and invalidation.

**Angular vs React:** Angular has dependency injection, so a singleton service with signals already gives you a shared store without Context or a library. That is why many Angular apps need less "state management" than equivalent React apps.

## 2. The Service-with-Signals Pattern

A root-provided service holds **private writable signals**, exposes **read-only signals** and **computed** values, and offers **methods** as the only way to change state. This is enough for most small and medium apps.

```ts
// features/claims/claims-state.service.ts
import { Injectable, computed, inject, signal } from '@angular/core';
import { ClaimsService } from './claims.service';
import { Claim, ClaimStatus } from './claim.model';

@Injectable({ providedIn: 'root' })
export class ClaimsStateService {
  private api = inject(ClaimsService);

  // private writable state
  private readonly _claims = signal<Claim[]>([]);
  private readonly _loading = signal(false);
  private readonly _error = signal<string | null>(null);
  private readonly _filter = signal<ClaimStatus | 'All'>('All');

  // public read-only state
  readonly claims = this._claims.asReadonly();
  readonly loading = this._loading.asReadonly();
  readonly error = this._error.asReadonly();
  readonly filter = this._filter.asReadonly();

  // derived state
  readonly visible = computed(() => {
    const f = this._filter();
    return f === 'All' ? this._claims() : this._claims().filter((c) => c.status === f);
  });
  readonly pendingTotal = computed(() =>
    this._claims().filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));

  // methods (the only way to change state)
  setFilter(f: ClaimStatus | 'All') { this._filter.set(f); }

  load() {
    this._loading.set(true);
    this._error.set(null);
    this.api.getClaims({ page: 1, pageSize: 50 }).subscribe({
      next: (r) => { this._claims.set(r.items); this._loading.set(false); },
      error: () => { this._error.set('Could not load claims'); this._loading.set(false); },
    });
  }

  approve(id: number, approvedAmount: number) {
    const before = this._claims();
    this._claims.update((list) =>                                   // optimistic
      list.map((c) => (c.claimId === id ? { ...c, status: 'Approved', approvedAmount } : c)));
    this.api.approve(id, approvedAmount).subscribe({
      error: () => { this._claims.set(before); this._error.set(`Approve failed for ${id}`); },  // rollback
    });
  }
}
```

With the sample data, `pendingTotal()` is 135000 (claims 1002 and 1007).

```ts
@Component({
  selector: 'app-claims-list',
  template: `
    @if (state.loading()) { <p>Loading...</p> }
    <p>Pending: {{ state.pendingTotal() | currency: 'INR' }}</p>
    @for (c of state.visible(); track c.claimId) { <app-claim-row [claim]="c" /> }
  `,
  imports: [CurrencyPipe, ClaimRowComponent],
})
export class ClaimsListComponent {
  state = inject(ClaimsStateService);
  constructor() { this.state.load(); }
}
```

**When this is enough:** a handful of features, few cross-feature interactions, a team that agrees on the pattern. **When to move on:** many stores repeating the same loading/error/entity boilerplate, a need for plugins (devtools, persistence), or a team that wants an enforced structure.

**Older style:** before signals, the same pattern used a `BehaviorSubject` with `asObservable()` and the `async` pipe. You will see that in v12–v16 code; it works, but signals are simpler for synchronous state. Server fetching can also use `resource()` / `rxResource()` / `httpResource()` (see "Signals"; still marked experimental or developer preview depending on version).

**Coming from C#:** this is a scoped/singleton service with private setters and public getters, plus computed properties.

## 3. NgRx SignalStore

`@ngrx/signals` gives you a **functional, signal-based store** built from features. It removes the boilerplate of section 2 while keeping the same mental model.

```bash
npm install @ngrx/signals @ngrx/operators
```

| Feature | Adds |
| --- | --- |
| `withState({...})` | State slices, each exposed as a signal (`store.loading()`) |
| `withComputed((store) => ({...}))` | Derived signals |
| `withMethods((store) => ({...}))` | Methods that update state with `patchState` |
| `rxMethod<T>(pipe(...))` | A method backed by an RxJS pipeline (from `@ngrx/signals/rxjs-interop`) |
| `withHooks({ onInit, onDestroy })` | Lifecycle hooks |
| `withEntities<T>()` | Normalised collection: `ids()`, `entityMap()`, `entities()` (from `@ngrx/signals/entities`) |
| `withProps(...)` | Non-state properties such as injected services (newer versions) |

State is **protected by default** (since v18 of the library): only the store's own methods can call `patchState`. Components call methods.

### Building `ClaimsStore`

```ts
// features/claims/claims.store.ts
import { computed, inject } from '@angular/core';
import { signalStore, withState, withComputed, withMethods, withHooks, patchState, type } from '@ngrx/signals';
import { withEntities, entityConfig, setAllEntities, updateEntity } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { firstValueFrom, pipe, switchMap, tap } from 'rxjs';
import { ClaimsService, ClaimsQuery } from './claims.service';
import { Claim, ClaimStatus } from './claim.model';

const claimConfig = entityConfig({
  entity: type<Claim>(),
  selectId: (c) => c.claimId,                // our id is claimId, not id
});

type ClaimsState = {
  query: ClaimsQuery;
  totalCount: number;
  loading: boolean;
  error: string | null;
  filter: ClaimStatus | 'All';
};

const initialState: ClaimsState = {
  query: { page: 1, pageSize: 20 },
  totalCount: 0,
  loading: false,
  error: null,
  filter: 'All',
};

export const ClaimsStore = signalStore(
  { providedIn: 'root' },
  withEntities(claimConfig),
  withState(initialState),

  withComputed(({ entities, filter }) => ({
    visible: computed(() =>
      filter() === 'All' ? entities() : entities().filter((c) => c.status === filter())),
    pendingTotal: computed(() =>
      entities().filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0)),
  })),

  withMethods((store, api = inject(ClaimsService)) => ({
    setFilter(filter: ClaimStatus | 'All') {
      patchState(store, { filter });
    },

    load: rxMethod<ClaimsQuery>(
      pipe(
        tap((query) => patchState(store, { query, loading: true, error: null })),
        switchMap((query) =>
          api.getClaims(query).pipe(
            tapResponse({
              next: (r) => patchState(store, setAllEntities(r.items, claimConfig),
                                      { totalCount: r.totalCount, loading: false }),
              error: () => patchState(store, { loading: false, error: 'Could not load claims' }),
            }),
          ),
        ),
      ),
    ),

    async approve(id: number, approvedAmount: number) {
      const before = store.entityMap()[id];
      patchState(store, updateEntity({ id, changes: { status: 'Approved', approvedAmount } }, claimConfig));
      try {
        await firstValueFrom(api.approve(id, approvedAmount));
      } catch {
        patchState(store,
          updateEntity({ id, changes: { status: before.status, approvedAmount: before.approvedAmount } }, claimConfig),
          { error: `Approve failed for claim ${id}` });
      }
    },
  })),

  withHooks({
    onInit(store) {
      store.load(store.query);      // passing a signal: re-runs whenever query changes
    },
  }),
);
```

**Using it in a component**

```ts
@Component({
  selector: 'app-claims-list',
  imports: [CurrencyPipe],
  template: `
    @if (store.loading()) { <p>Loading...</p> }
    @if (store.error(); as e) { <p role="alert">{{ e }}</p> }
    <p>Pending total: {{ store.pendingTotal() | currency: 'INR' }}</p>
    @for (c of store.visible(); track c.claimId) {
      <div>{{ c.claimId }} {{ c.patientName }} {{ c.status }}
        @if (c.status === 'Pending') {
          <button (click)="store.approve(c.claimId, c.amount)">Approve</button>
        }
      </div>
    }
  `,
})
export class ClaimsListComponent {
  readonly store = inject(ClaimsStore);
}
```

Points:

- `rxMethod` accepts a **plain value, a signal or an observable**. Passing a signal (as in `onInit`) makes the store reload whenever it changes; `switchMap` cancels the stale request.
- `tapResponse` (from `@ngrx/operators`) handles `next`/`error` and keeps the outer stream alive after an error. A bare `catchError` that returns `EMPTY` at the wrong level would kill the method.
- **Optimistic update:** patch first, call the API, restore the previous values on failure. Show a snackbar on rollback (see "Angular Material & CDK").
- **Scope:** `{ providedIn: 'root' }` makes it a singleton. Omit it and list `ClaimsStore` in a route's or component's `providers` to get a store per feature or per component instance (destroyed with it).
- `signalMethod` (newer versions) is a signal-only counterpart to `rxMethod` for side effects that do not need RxJS operators.
- Custom features (`signalStoreFeature`) let you package reusable behaviour, such as a `withRequestStatus()` that adds `loading`/`error` to any store.
- Devtools: the community `@angular-architects/ngrx-toolkit` adds `withDevtools('claims')` for Redux DevTools.

The exact API surface of `@ngrx/signals` (for example `withProps`, `withLinkedState`, events plugin) has grown across 19.x and 20.x; check the NgRx docs for the version you install.

## 4. Classic NgRx Store (for Legacy Codebases)

Many enterprise Angular apps (v8–v16 era) use `@ngrx/store`: a Redux implementation with actions, reducers, selectors and effects. You need to read it even if you would not start a new app with it.

```mermaid
flowchart LR
  C["Component"] -->|dispatch| A["Action"]
  A --> R["Reducer"]
  R --> S["Store state"]
  S -->|select| C
  A --> E["Effect"]
  E -->|HTTP| API["Claims API"]
  E -->|"success/failure action"| R
```

**Actions** with `createActionGroup`:

```ts
import { createActionGroup, emptyProps, props } from '@ngrx/store';

export const ClaimsPageActions = createActionGroup({
  source: 'Claims Page',
  events: {
    'Opened': emptyProps(),
    'Approve Clicked': props<{ id: number; approvedAmount: number }>(),
  },
});

export const ClaimsApiActions = createActionGroup({
  source: 'Claims API',
  events: {
    'Load Success': props<{ claims: Claim[] }>(),
    'Load Failure': props<{ error: string }>(),
    'Approve Failure': props<{ id: number; previous: Claim }>(),
  },
});
// usage: ClaimsPageActions.opened(), ClaimsPageActions.approveClicked({ id, approvedAmount })
```

**Reducer and selectors** with `createFeature` (generates a selector per state key):

```ts
import { createFeature, createReducer, createSelector, on } from '@ngrx/store';

interface State { claims: Claim[]; loading: boolean; error: string | null; }
const initial: State = { claims: [], loading: false, error: null };

export const claimsFeature = createFeature({
  name: 'claims',
  reducer: createReducer(
    initial,
    on(ClaimsPageActions.opened, (s) => ({ ...s, loading: true })),
    on(ClaimsApiActions.loadSuccess, (s, { claims }) => ({ ...s, claims, loading: false })),
    on(ClaimsApiActions.loadFailure, (s, { error }) => ({ ...s, error, loading: false })),
    on(ClaimsPageActions.approveClicked, (s, { id, approvedAmount }) => ({
      ...s, claims: s.claims.map((c) => c.claimId === id ? { ...c, status: 'Approved' as const, approvedAmount } : c),
    })),
    on(ClaimsApiActions.approveFailure, (s, { previous }) => ({
      ...s, claims: s.claims.map((c) => c.claimId === previous.claimId ? previous : c),
    })),
  ),
  extraSelectors: ({ selectClaims }) => ({
    selectPendingTotal: createSelector(selectClaims, (cs) =>
      cs.filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0)),
  }),
});
```

**Effects** (functional style, v15+):

```ts
import { inject } from '@angular/core';
import { Actions, createEffect, ofType } from '@ngrx/effects';
import { catchError, exhaustMap, map, mergeMap, of } from 'rxjs';

export const loadClaims = createEffect(
  (actions$ = inject(Actions), api = inject(ClaimsService)) =>
    actions$.pipe(
      ofType(ClaimsPageActions.opened),
      exhaustMap(() => api.getClaims({ page: 1, pageSize: 50 }).pipe(
        map((r) => ClaimsApiActions.loadSuccess({ claims: r.items })),
        catchError(() => of(ClaimsApiActions.loadFailure({ error: 'Could not load claims' }))),
      )),
    ),
  { functional: true },
);
```

**Registration and use**

```ts
// app.config.ts
providers: [provideStore(), provideState(claimsFeature), provideEffects({ loadClaims }), provideStoreDevtools()]

// component
store = inject(Store);
claims = this.store.selectSignal(claimsFeature.selectClaims);     // signal (v16+)
claims$ = this.store.select(claimsFeature.selectClaims);          // observable (older code)
ngOnInit() { this.store.dispatch(ClaimsPageActions.opened()); }
```

Older code you may meet: `createAction('[Claims] Load')` one by one, class-based effects with `@Injectable()` and `this.actions$`, `StoreModule.forRoot()` / `EffectsModule.forFeature()` in NgModules, and `@ngrx/entity`'s `EntityAdapter`.

## 5. Other Libraries

- **NGXS:** class-based store with decorators (`@State`, `@Action`, `@Selector`); less boilerplate than classic NgRx. Still maintained; found in some enterprise apps.
- **Akita:** entity-store library from Datorama; **no longer actively maintained**. Plan migrations away from it.
- **Elf:** the Akita authors' successor, functional and RxJS based.
- **TanStack Query for Angular** (`@tanstack/angular-query-experimental`): server-cache library like React's TanStack Query; signal-based, still labelled experimental.
- **`resource()` / `httpResource()`:** Angular's built-in async primitives cover simple fetch-and-display cases without any library.

## 6. Decision Table

| Situation | Choose |
| --- | --- |
| State used by one component | `signal()` in the component |
| Filters, paging, selected id | Router query/route params |
| Shared state in a small/medium app | Root service with signals |
| Many features, repeated loading/entity logic, want structure | NgRx SignalStore |
| Per-feature or per-component state with its own lifetime | SignalStore provided in route/component `providers` |
| Existing app on NgRx Store | Keep NgRx Store; add SignalStore for new features gradually |
| Strict event log, time-travel debugging, large team discipline | Classic NgRx Store (or SignalStore events plugin) |
| Heavy server-cache needs (dedupe, stale-while-revalidate) | TanStack Query for Angular, or a store with explicit caching |

## 7. Comparison with Redux Toolkit / RTK Query

| Concern | React section | Angular |
| --- | --- | --- |
| Shared client state | Redux Toolkit `createSlice` + `useSelector` | Service with signals or SignalStore `withState` |
| Derived data | `createSelector` (Reselect) | `computed()` / `withComputed` |
| Async logic | `createAsyncThunk`, listener middleware | `rxMethod`, async methods, NgRx effects |
| Server cache | RTK Query (`createApi`, tags) | No direct built-in equivalent; `httpResource`, a store, or TanStack Query |
| Optimistic update | `updateQueryData` + `undo()` | `patchState` then rollback |
| Classic Redux shape | Actions + reducers | Classic NgRx Store is almost identical |
| Devtools | Redux DevTools | Redux DevTools via NgRx (`provideStoreDevtools`) or toolkit |

Classic NgRx Store and Redux Toolkit share concepts nearly one to one: `createActionGroup` ~ slice action creators, `createReducer` ~ slice reducers, `createFeature` selectors ~ `createSelector`, effects ~ listener middleware/thunks. SignalStore is closer to a Zustand store with signals. See the React pages "Redux Toolkit Basics", "RTK Query" and "State Management Choices".

## 8. Practice

**1. Read-only exposure.** Why does `ClaimsStateService` expose `claims` with `asReadonly()`? Answer: components can read the signal but cannot call `set`/`update`, so all changes go through methods, which keeps updates predictable and easy to find.

**2. Add a selected claim.** Add `selectedId` and a `selected` computed to `ClaimsStore`.

```ts
withState({ selectedId: null as number | null }),
withComputed(({ entityMap, selectedId }) => ({
  selected: computed(() => { const id = selectedId(); return id == null ? null : entityMap()[id] ?? null; }),
})),
withMethods((store) => ({ select(id: number | null) { patchState(store, { selectedId: id }); } })),
```

**3. Paging.** Make the list reload when the page changes.

```ts
// in withMethods
setPage(page: number) { patchState(store, (s) => ({ query: { ...s.query, page } })); }
// onInit already calls store.load(store.query): changing query triggers a reload
```

**4. Per-route store.** Give the claims feature its own store instance that is destroyed when leaving the route. Answer: remove `{ providedIn: 'root' }` and add `providers: [ClaimsStore]` to the `claims` route (or the list component).

**5. Read classic NgRx.** In section 4, which action triggers the HTTP call, and why `exhaustMap`? Answer: `ClaimsPageActions.opened`; `exhaustMap` ignores new "opened" actions while a load is in flight, so double navigation does not fire two requests.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Classify state first: local, form, URL, server cache, shared client.
- A root service with private writable signals, read-only exposure, `computed` and methods is enough for many apps.
- NgRx SignalStore builds stores from `withState`, `withComputed`, `withMethods`, `withHooks`, `withEntities`; state is protected so only store methods call `patchState`.
- `rxMethod` takes a value, signal or observable; combine with `switchMap` and `tapResponse`.
- Optimistic update: patch, call the API, roll back on error and tell the user.
- Provide a store in `root` for a singleton or in route/component `providers` for scoped instances.
- Classic NgRx Store (actions, reducers, selectors, effects) is still common in existing apps; `selectSignal` bridges it to signals.
- Akita is unmaintained; NGXS is an alternative; TanStack Query for Angular targets server cache.
- Put shareable view state (filters, page) in the URL.

**Cheat sheet**

```ts
// service with signals
private _claims = signal<Claim[]>([]); readonly claims = this._claims.asReadonly();
readonly pending = computed(() => this._claims().filter(c => c.status === 'Pending'));

// SignalStore
export const ClaimsStore = signalStore({ providedIn: 'root' },
  withEntities(claimConfig),                                  // entityConfig({ entity: type<Claim>(), selectId: c => c.claimId })
  withState({ loading: false, error: null as string | null }),
  withComputed(({ entities }) => ({ count: computed(() => entities().length) })),
  withMethods((store, api = inject(ClaimsService)) => ({
    load: rxMethod<ClaimsQuery>(pipe(tap(() => patchState(store, { loading: true })),
      switchMap(q => api.getClaims(q).pipe(tapResponse({
        next: r => patchState(store, setAllEntities(r.items, claimConfig), { loading: false }),
        error: () => patchState(store, { loading: false, error: 'failed' }) }))))),
  })),
  withHooks({ onInit: (store) => store.load({ page: 1, pageSize: 20 }) }));
patchState(store, updateEntity({ id, changes: { status: 'Approved' } }, claimConfig));

// classic NgRx
const A = createActionGroup({ source: 'Claims Page', events: { Opened: emptyProps() } });
const feature = createFeature({ name: 'claims', reducer: createReducer(initial, on(A.opened, s => ({ ...s, loading: true }))) });
const fx = createEffect((a$ = inject(Actions)) => a$.pipe(ofType(A.opened), /* ... */), { functional: true });
provideStore(); provideState(feature); provideEffects({ fx }); store.selectSignal(feature.selectClaims);
```

**Checklist**

- [ ] List the state in your app by kind and move filters/paging to the URL
- [ ] Build `ClaimsStateService` with private signals and read-only exposure
- [ ] Install `@ngrx/signals` and build `ClaimsStore` with entities
- [ ] Load with `rxMethod` + `switchMap` + `tapResponse`
- [ ] Implement optimistic approve with rollback
- [ ] Provide a store at route level and confirm it is recreated
- [ ] Read a classic NgRx action/reducer/effect/selector set and explain the flow
- [ ] Use `selectSignal` in a legacy NgRx component
- [ ] Map each Angular option to its Redux Toolkit / RTK Query counterpart

**Interview questions (short answers)**

1. **What kinds of state exist in a front-end app?** Local UI, form, URL, server cache and shared client state.
2. **Why is a service often enough in Angular?** DI gives singleton services, and signals make their state reactive, so no extra library is needed for simple sharing.
3. **Why expose `asReadonly()` signals?** So only the service's methods can change state.
4. **What is NgRx SignalStore?** A functional, signal-based store from `@ngrx/signals` composed from features like `withState`, `withComputed`, `withMethods`.
5. **What does `patchState` do?** Immutably merges partial state (or updater results) into a SignalStore.
6. **What is `rxMethod`?** A store method backed by an RxJS pipeline that accepts a value, signal or observable as input.
7. **Why use `tapResponse`?** It handles success and error inside the inner observable so an error does not complete the outer stream.
8. **What does `withEntities` give you?** Normalised `ids`, `entityMap`, `entities` signals and updaters like `setAllEntities`, `updateEntity`, `removeEntity`.
9. **How do you scope a SignalStore to a feature?** Omit `providedIn: 'root'` and list it in a route's or component's `providers`.
10. **What is an optimistic update?** Updating the UI before the server confirms and rolling back if the request fails.
11. **Classic NgRx building blocks?** Actions, reducers, selectors, effects and the `Store` service.
12. **Why `createActionGroup`?** Defines related actions with one source and generates typed creators with less boilerplate.
13. **What are effects for?** Side effects such as HTTP calls, triggered by actions and dispatching new actions.
14. **NgRx Store vs Redux Toolkit?** Same Redux concepts; NgRx uses RxJS for effects and selectors, RTK uses thunks/listeners and Immer.
15. **What would you use for heavy server caching?** TanStack Query for Angular, or explicit caching in a store; Angular has no direct RTK Query equivalent built in.
