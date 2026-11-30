# Redux Advanced Patterns

Patterns you need once a Redux app grows: normalised state with `createEntityAdapter`, memoised selectors, re-render control, custom middleware, the listener middleware for side effects, persistence, DevTools in depth, lazy-loaded slices with `combineSlices`, and the Style Guide rules as a do/don't table.

## 1. Normalising State

An array of claims is easy to render but awkward to update and look up:

```ts
// Array shape: O(n) lookups, and the same claim may be copied into several lists
{ items: [ { claimId: 1001, ... }, { claimId: 1002, ... } ] }

// Normalised shape: one copy per claim, O(1) lookup by ID, order kept separately
{
  ids: [1001, 1002, 1003],
  entities: {
    1001: { claimId: 1001, patientName: 'Ravi Kumar', status: 'Settled', ... },
    1002: { claimId: 1002, patientName: 'Ravi Kumar', status: 'Pending', ... },
    1003: { claimId: 1003, patientName: 'Sunita Shah', status: 'Approved', ... },
  },
}
```

| Why normalise | Detail |
| --- | --- |
| Single copy | Approving 1002 updates one object; every view sees it |
| Fast lookups | `entities[1002]` instead of `items.find(...)` |
| Cheap updates | Changing one entity does not create a new array for unrelated rows |
| Relations | Store IDs (`hospitalId`) instead of nested objects, like foreign keys in SQL |

This is the same idea as database normalisation: tables keyed by primary key, references by ID. RTK Query does not normalise (it caches per query); you normalise when you keep entities in your own slice, for example an offline work queue or the thunk-based version from the Async Logic with createAsyncThunk page.

## 2. `createEntityAdapter` for Claims

`createEntityAdapter` generates the `{ ids, entities }` state shape, CRUD case reducers and selectors.

```ts
// src/features/claims/claimsSlice.ts (claims data slice, thunk-based version)
import { createEntityAdapter, createSlice, type EntityState } from '@reduxjs/toolkit';
import type { Claim } from './types';
import type { ProblemDetails } from '../../lib/apiClient';
import type { RootState } from '../../app/store';
import { fetchClaims, approveClaim } from './claimsThunks';   // the thunks from the Async Logic page, moved to their own file

const claimsAdapter = createEntityAdapter({
  selectId: (c: Claim) => c.claimId,                          // default is `id`; ours is `claimId`
  sortComparer: (a, b) => b.claimDate.localeCompare(a.claimDate),   // newest first; keeps ids sorted
});

interface ClaimsDataState extends EntityState<Claim, number> {
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: ProblemDetails | null;
}

const initialState: ClaimsDataState = claimsAdapter.getInitialState({ status: 'idle', error: null });

const claimsDataSlice = createSlice({
  name: 'claims',
  initialState,
  reducers: {
    claimUpserted: claimsAdapter.upsertOne,                   // adapter methods ARE case reducers
    claimRemoved: claimsAdapter.removeOne,
    claimsCleared: claimsAdapter.removeAll,
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchClaims.pending, (state) => { state.status = 'loading'; })
      .addCase(fetchClaims.fulfilled, (state, action) => {
        state.status = 'succeeded';
        claimsAdapter.setAll(state, action.payload.items);    // replace current page
      })
      .addCase(approveClaim.fulfilled, (state, action) => {
        claimsAdapter.updateOne(state, {
          id: action.payload.claimId,
          changes: { status: action.payload.status, approvedAmount: action.payload.approvedAmount },
        });
      });
  },
});

export const { claimUpserted, claimRemoved, claimsCleared } = claimsDataSlice.actions;
export const claimsReducer = claimsDataSlice.reducer;

export const {
  selectAll: selectAllClaims,          // Claim[] in sorted order (memoised)
  selectById: selectClaimById,         // (state, id) => Claim | undefined
  selectIds: selectClaimIds,
  selectEntities: selectClaimEntities,
  selectTotal: selectClaimCount,
} = claimsAdapter.getSelectors((state: RootState) => state.claims);
```

**Adapter CRUD methods** (each works as a case reducer or inside one with `(state, arg)`)

| Method | Effect |
| --- | --- |
| `addOne` / `addMany` | Add if ID not present |
| `setOne` / `setMany` | Add or fully replace |
| `setAll` | Replace all entities |
| `upsertOne` / `upsertMany` | Add, or shallow-merge into existing |
| `updateOne` / `updateMany` | Merge `changes` into an existing entity (`{ id, changes }`) |
| `removeOne` / `removeMany` / `removeAll` | Remove |

C# comparison: the adapter is like a `Dictionary<int, Claim>` plus a sorted key list, with the CRUD operations of a repository already written.

## 3. Memoised Selectors with `createSelector`

A selector that returns a **new** array or object every time (`filter`, `map`, object literal) makes `useSelector` think the data changed on **every** dispatch, causing needless re-renders. `createSelector` (Reselect, re-exported by RTK) caches the result and recomputes only when its inputs change by reference.

```ts
// src/features/claims/claimsSelectors.ts
import { createSelector } from '@reduxjs/toolkit';
import type { RootState } from '../../app/store';
import { selectAllClaims } from './claimsSlice';
import type { Claim, ClaimStatus } from './types';

const selectFilters = (s: RootState) => s.claimsUi.filters;

// 1. Filtered claims: recomputes only when claims or filters change
export const selectFilteredClaims = createSelector(
  [selectAllClaims, selectFilters],
  (claims, filters) => {
    const q = filters.search.trim().toLowerCase();
    return claims.filter(
      (c) =>
        (filters.status === 'All' || c.status === filters.status) &&
        (q === '' || c.patientName.toLowerCase().includes(q) || c.policyNo.toLowerCase().includes(q)),
    );
  },
);

// 2. Totals by status: a derived object, memoised
export const selectTotalsByStatus = createSelector([selectAllClaims], (claims) => {
  const totals: Record<ClaimStatus, { count: number; amount: number }> = {
    Pending: { count: 0, amount: 0 }, Approved: { count: 0, amount: 0 },
    Rejected: { count: 0, amount: 0 }, Settled: { count: 0, amount: 0 },
  };
  for (const c of claims) {
    totals[c.status].count += 1;
    totals[c.status].amount += c.amount;
  }
  return totals;
});

// 3. Selector composed from another selector
export const selectPendingCount = createSelector([selectTotalsByStatus], (t) => t.Pending.count);
```

With the sample data (1001 to 1007), `selectTotalsByStatus` returns:

```text
Pending  { count: 2, amount: 135000 }   (1002, 1007)
Approved { count: 1, amount: 30000 }    (1003)
Rejected { count: 1, amount: 85000 }    (1004)
Settled  { count: 3, amount: 355000 }   (1001, 1005, 1006)
```

**Selectors with parameters**

```ts
// a) Extra argument: fine when every caller passes the same value, or values change rarely
export const selectClaimsByHospital = createSelector(
  [selectAllClaims, (_s: RootState, hospitalName: string) => hospitalName],
  (claims, hospitalName) => claims.filter((c) => c.hospitalName === hospitalName),
);
// useAppSelector((s) => selectClaimsByHospital(s, 'Lifeline'))

// b) Selector factory: one memoised instance per component, so two components with
//    different arguments do not keep invalidating each other's cache
export const makeSelectClaimsForPolicy = () =>
  createSelector(
    [selectAllClaims, (_s: RootState, policyNo: string) => policyNo],
    (claims, policyNo): Claim[] => claims.filter((c) => c.policyNo === policyNo),
  );

function PolicyClaims({ policyNo }: { policyNo: string }) {
  const selectForPolicy = useMemo(makeSelectClaimsForPolicy, []);
  const claims = useAppSelector((s) => selectForPolicy(s, policyNo));
  return <ul>{claims.map((c) => <li key={c.claimId}>{c.claimId}: {c.status}</li>)}</ul>;
}
```

Reselect 5 (in RTK 2) uses `weakMapMemoize` by default, which caches more than one argument combination, so factories are needed less often than before. They are still the clearest choice for per-component parameters.

**Selecting from RTK Query**: every endpoint exposes a selector factory: `claimsApi.endpoints.getClaims.select(args)(state)` returns the same result object as the hook. Combine it with `createSelector` to derive totals from cached server data.

**Rules**

- Input selectors should be simple lookups (`s => s.claims`); put the work in the output function.
- Never write an output function that just returns its input (`x => x`); that is pointless memoisation.
- Do not memoise selectors that return primitives or existing references; plain functions are fine.

## 4. Avoiding Unnecessary Re-Renders

`useSelector` runs the selector after **every** dispatch and re-renders the component only if the result is different by `===`.

| Pattern | Re-renders | Fix |
| --- | --- | --- |
| `useAppSelector(s => s)` | On every action | Select only what you need |
| `useAppSelector(s => s.claims.items.filter(...))` | Every action (new array) | `createSelector` |
| `useAppSelector(s => ({ page: s.claimsUi.page, size: s.claimsUi.pageSize }))` | Every action (new object) | Two `useAppSelector` calls, or `shallowEqual` |
| `useAppSelector(s => s.claimsUi.page)` | Only when page changes | Already correct |

```tsx
import { shallowEqual } from 'react-redux';

const { page, pageSize } = useAppSelector(
  (s) => ({ page: s.claimsUi.page, pageSize: s.claimsUi.pageSize }),
  shallowEqual,                     // compares each field instead of the object reference
);
```

Other techniques:

- Pass IDs to list rows and let each row select its own claim (`selectClaimById(s, id)`), then wrap the row in `memo` (or rely on the React Compiler). Editing one claim re-renders one row, not the whole table.
- React-Redux 9 warns in development when a selector returns a different reference for the same input (`stabilityCheck`) or returns the whole state (`identityFunctionCheck`). Read those warnings; they point at exactly these bugs.

## 5. Middleware Explained

Middleware wraps `dispatch`. Every action passes through the chain before reaching the reducers, so middleware can log, transform, delay, block or react to actions. Thunks and RTK Query are both middleware.

```mermaid
flowchart LR
    D["dispatch(action)"] --> M1["listener"] --> M2["thunk"] --> M3["logger"] --> M4["analytics"] --> M5["claimsApi"] --> R["reducers"]
```

The signature is three nested functions: `storeApi => next => action => result`.

**Logging middleware**

```ts
// src/app/middleware/logger.ts
import { isAction, type Middleware } from '@reduxjs/toolkit';
import type { RootState } from '../store';

export const loggerMiddleware: Middleware<{}, RootState> = (storeApi) => (next) => (action) => {
  if (!isAction(action)) return next(action);         // RTK 2: action is `unknown` (could be a thunk)
  console.groupCollapsed(action.type);
  console.log('prev state', storeApi.getState());
  console.log('action', action);
  const result = next(action);                        // pass to the next middleware / reducers
  console.log('next state', storeApi.getState());
  console.groupEnd();
  return result;
};
```

**Analytics middleware**

```ts
// src/app/middleware/analytics.ts
import type { Middleware } from '@reduxjs/toolkit';
import { claimsApi } from '../../features/claims/claimsApi';
import { statusFilterChanged } from '../../features/claims/claimsSlice';
import { analytics } from '../../lib/analytics';      // your tracking wrapper

export const analyticsMiddleware: Middleware = () => (next) => (action) => {
  const result = next(action);                        // let state update first
  if (claimsApi.endpoints.approveClaim.matchFulfilled(action)) {
    analytics.track('claim_approved', { claimId: action.payload.claimId, amount: action.payload.approvedAmount });
  } else if (statusFilterChanged.match(action)) {
    analytics.track('claims_filtered', { status: action.payload });
  }
  return result;
};
```

**Registering**

```ts
middleware: (getDefaultMiddleware) => {
  const m = getDefaultMiddleware().concat(claimsApi.middleware, analyticsMiddleware);
  return import.meta.env.DEV ? m.concat(loggerMiddleware) : m;
},
```

C# comparison: Redux middleware is the same pattern as ASP.NET Core middleware or MediatR pipeline behaviours: each piece calls `next` and can run code before and after.

Write custom middleware rarely. For "when X happens, do Y" logic, the listener middleware below is simpler and supports async workflows.

## 6. `createListenerMiddleware` for Side Effects

The listener middleware runs **effect** callbacks after matching actions have reached the reducers. It replaces most uses of sagas and observables.

```ts
// src/app/listenerMiddleware.ts
import { createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit';
import { toast } from 'sonner';
import type { AppDispatch, RootState } from './store';
import { claimsApi } from '../features/claims/claimsApi';
import { statusFilterChanged, hospitalFilterChanged, searchChanged, filtersCleared } from '../features/claims/claimsSlice';
import { loggedOut } from '../features/auth/authSlice';

export const listenerMiddleware = createListenerMiddleware();
export const startAppListening = listenerMiddleware.startListening.withTypes<RootState, AppDispatch>();

// 1. Toast when a claim is approved (from any screen)
startAppListening({
  matcher: claimsApi.endpoints.approveClaim.matchFulfilled,
  effect: (action) => {
    toast.success(`Claim ${action.payload.claimId} approved`);
  },
});

// 2. Sync filters to localStorage, debounced
startAppListening({
  matcher: isAnyOf(statusFilterChanged, hospitalFilterChanged, searchChanged, filtersCleared),
  effect: async (_action, listenerApi) => {
    listenerApi.cancelActiveListeners();      // cancel the previous run (debounce)
    await listenerApi.delay(300);             // throws if cancelled during the wait
    localStorage.setItem('claims.filters', JSON.stringify(listenerApi.getState().claimsUi.filters));
  },
});

// 3. Clear cached server data on logout
startAppListening({
  actionCreator: loggedOut,
  effect: (_action, { dispatch }) => {
    dispatch(claimsApi.util.resetApiState());
    localStorage.removeItem('claims.filters');
  },
});
```

```ts
// src/app/store.ts (middleware part)
middleware: (getDefaultMiddleware) =>
  getDefaultMiddleware()
    .prepend(listenerMiddleware.middleware)   // prepend: listeners see actions before other middleware
    .concat(claimsApi.middleware),
```

Reading the saved filters back: `createSlice` accepts a function for `initialState` (lazy initialiser), so `claimsUiSlice` can read `localStorage` once at startup:

```ts
initialState: (): ClaimsUiState => {
  try {
    const saved = localStorage.getItem('claims.filters');
    return saved ? { ...defaults, filters: { ...defaults.filters, ...JSON.parse(saved) } } : defaults;
  } catch { return defaults; }
},
```

**Listener options and API**

| Option | Use |
| --- | --- |
| `actionCreator` | One specific action |
| `matcher` | `isAnyOf(...)`, RTK Query `matchFulfilled`, etc. |
| `predicate(action, currentState, previousState)` | Run on any state change you can express, e.g. `cur.auth.token !== prev.auth.token` |
| `type` | Match a string type |

`listenerApi` gives `dispatch`, `getState`, `getOriginalState`, `delay`, `condition` (wait for a future state), `take` (wait for a future action), `cancelActiveListeners`, `fork` (child tasks) and `signal`. Errors in effects are caught and logged, not thrown into `dispatch`.

## 7. Persisting State

| Option | How | Notes |
| --- | --- | --- |
| Manual (recommended for small needs) | Listener or `store.subscribe` writes chosen fields; lazy `initialState` or `preloadedState` reads them | Full control, no dependency, persist only what you need |
| `redux-persist` | `persistReducer(config, rootReducer)` + `persistStore(store)` + `<PersistGate>` | Popular but little active development; needs `serializableCheck.ignoredActions` for its `FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER` actions |
| Server / URL | Keep filters in search params, user prefs on the server | Often better: shareable links, works across devices |

```ts
// redux-persist sketch (only if you need it)
import { persistReducer, persistStore, FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER } from 'redux-persist';
import storage from 'redux-persist/lib/storage';

const persisted = persistReducer({ key: 'root', storage, whitelist: ['claimsUi'] }, rootReducer);
export const store = configureStore({
  reducer: persisted,
  middleware: (gdm) => gdm({ serializableCheck: { ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER] } }),
});
export const persistor = persistStore(store);
```

**Never persist** access tokens to `localStorage` without understanding the XSS risk, and never persist the RTK Query cache blindly (it has its own expiry rules). See the Authentication & Authorization page.

## 8. Redux DevTools Deep Dive

```ts
export const store = configureStore({
  reducer: rootReducer,
  devTools: import.meta.env.DEV && {
    name: 'Claims Portal',
    trace: true,                 // record a stack trace for each action
    traceLimit: 25,
    actionsDenylist: ['claimsApi/subscriptions'],          // hide noisy actions (pattern varies by RTK version)
    stateSanitizer: (state: any) => ({ ...state, auth: { ...state.auth, token: '<redacted>', refreshToken: '<redacted>' } }),
  },
});
```

| Feature | Use it to |
| --- | --- |
| **Action list + filter** | Find `claimsApi/executeMutation/fulfilled` for approve 1002 |
| **Diff tab** | See exactly what changed: `claimsApi.queries["getClaim(1002)"].data.status` |
| **State tab / tree / chart** | Inspect the RTK Query cache, entity adapter `ids`/`entities` |
| **Trace tab** | Jump to the component line that dispatched the action (needs `trace: true`) |
| **Time travel (slider, Jump)** | Rewind the UI to before the approve to reproduce a bug |
| **Skip** | Toggle an action off and see the state as if it never happened |
| **Pin / Lock / Persist** | Keep state across reloads while editing code |
| **Dispatch** | Fire `{ type: 'claimsUi/statusFilterChanged', payload: 'Rejected' }` by hand |
| **Export / Import** | Attach a state + action log to a bug report and replay it on another machine |

Time travel works because reducers are pure: the DevTools replay actions from the start. It only replays state, not side effects (no API calls are repeated).

## 9. Code Splitting Reducers with `combineSlices`

RTK 2 added `combineSlices`, which builds the root reducer from slices (using each slice's `name` or `reducerPath` as the key) and lets slices be **injected later** when their code is loaded. Ideal for screens behind lazy routes, such as an admin reports area.

```ts
// src/app/store.ts
import { combineSlices, configureStore } from '@reduxjs/toolkit';
import { authSlice } from '../features/auth/authSlice';
import { claimsUiSlice } from '../features/claims/claimsSlice';
import { claimsApi } from '../features/claims/claimsApi';
import { listenerMiddleware } from './listenerMiddleware';

// Lazy slices add themselves to this interface via declaration merging
export interface LazyLoadedSlices {}

export const rootReducer = combineSlices(authSlice, claimsUiSlice, claimsApi)
  .withLazyLoadedSlices<LazyLoadedSlices>();

export const store = configureStore({
  reducer: rootReducer,
  middleware: (gdm) => gdm().prepend(listenerMiddleware.middleware).concat(claimsApi.middleware),
});

export type RootState = ReturnType<typeof rootReducer>;
export type AppDispatch = typeof store.dispatch;
```

```ts
// src/features/reports/reportsSlice.ts (imported only by the lazy Reports route)
import { createSlice, type PayloadAction, type WithSlice } from '@reduxjs/toolkit';
import { rootReducer } from '../../app/store';

const reportsSlice = createSlice({
  name: 'reports',
  initialState: { from: '2025-01-01', to: '2025-12-31', groupBy: 'hospital' as 'hospital' | 'status' },
  reducers: {
    rangeChanged(state, action: PayloadAction<{ from: string; to: string }>) {
      state.from = action.payload.from;
      state.to = action.payload.to;
    },
  },
  selectors: { selectReportRange: (s) => ({ from: s.from, to: s.to }) },
});

declare module '../../app/store' {
  export interface LazyLoadedSlices extends WithSlice<typeof reportsSlice> {}
}

const injectedReportsSlice = reportsSlice.injectInto(rootReducer);   // registers the reducer now
export const { rangeChanged } = reportsSlice.actions;
export const { selectReportRange } = injectedReportsSlice.selectors; // safe even before first action
```

When the user opens `/reports`, React Router lazy-loads the route module, which imports `reportsSlice.ts`, which injects the reducer. `RootState['reports']` is typed as optional until injected. (The `selectReportRange` above returns a new object; wrap it in `createSelector` if used with `useSelector`.) The older way was `store.replaceReducer` with a hand-maintained reducer registry.

## 10. Immutability and Serializability Checks

Both are **development-only** middleware added by `configureStore`.

| Check | Catches | Typical fix |
| --- | --- | --- |
| Immutability | Mutating state outside Immer: `const items = useAppSelector(selectAllClaims); items.sort(...)` | Copy first: `[...items].sort(...)` or `items.toSorted(...)` |
| Serializability | `Date`, `Map`, `Set`, class instances, Promises, functions, `File` in state or actions | Store ISO strings and plain objects; keep files/handles outside Redux |

```ts
getDefaultMiddleware({
  serializableCheck: { ignoredActions: ['upload/fileSelected'], ignoredPaths: ['uploads.currentFile'] },
  immutableCheck: { warnAfter: 64 },   // ms; large states can make the check slow in dev
});
```

Turn a check off only for a specific path or action, never globally. Non-serialisable state breaks DevTools, persistence and server rendering.

## 11. Redux Style Guide: Do / Don't

| Do | Don't |
| --- | --- |
| Use Redux Toolkit (`configureStore`, `createSlice`) | Hand-write action constants, `switch` reducers, `createStore` |
| Use Immer "mutating" syntax inside slices | Mutate state anywhere else (components, selectors) |
| Keep reducers pure | Make API calls, use `Date.now()` / `Math.random()` in reducers |
| Store serialisable plain data | Store Promises, class instances, `Date`, functions |
| One store per app | Create several stores |
| Feature folders with single-file slices | Split by type (`actions/`, `reducers/`) |
| Model actions as events (`claimApproved`) | Model actions as setters (`setClaimStatus`) |
| Put logic in reducers and thunks | Put business logic in components and dispatch "set" actions |
| Keep minimal state; derive with memoised selectors | Store derived data (`pendingCount`, `filteredClaims`) |
| Normalise collections (`createEntityAdapter`) | Duplicate the same entity in several places |
| Use RTK Query (or TanStack Query) for server data | Hand-write loading flags and caches for every endpoint |
| Select small pieces with many `useSelector` calls | Select the whole state or return new objects from selectors |
| Use typed hooks (`useAppSelector`, `useAppDispatch`) | Annotate `RootState` in every component |
| Use the listener middleware for reactive side effects | Write custom middleware for every "when X then Y" |
| Keep form state and local UI state in components | Put every input keystroke into Redux |

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Normalise collections as `{ ids, entities }`; `createEntityAdapter` generates the shape, CRUD reducers and selectors.
- Use `createSelector` whenever a selector returns a new array or object; use factories for per-component parameters.
- `useSelector` re-renders on `===` change; select small values or pass `shallowEqual`.
- Middleware wraps dispatch (`storeApi => next => action`); thunk, RTK Query and listeners are middleware.
- `createListenerMiddleware` handles "when this action happens, do that" side effects with async support, debounce and cancellation.
- Persist only what you need; manual persistence via listeners is often enough.
- DevTools: diff, trace, time travel, skip, export; sanitise tokens.
- `combineSlices` + `injectInto` lazy-load reducers with lazy routes.
- Dev checks catch mutations and non-serialisable values; fix the cause rather than disabling them.

**Cheat sheet**

```ts
const adapter = createEntityAdapter({ selectId: (c: Claim) => c.claimId, sortComparer: (a, b) => a.claimId - b.claimId });
const initialState = adapter.getInitialState({ status: 'idle' as const });
reducers: { claimUpserted: adapter.upsertOne }   // or adapter.setAll(state, items) inside a reducer
export const { selectAll, selectById } = adapter.getSelectors((s: RootState) => s.claims);

const selectFiltered = createSelector([selectAll, (s: RootState) => s.claimsUi.filters],
  (claims, f) => claims.filter((c) => f.status === 'All' || c.status === f.status));

const logger: Middleware<{}, RootState> = (api) => (next) => (action) => { const r = next(action); return r; };

export const listenerMiddleware = createListenerMiddleware();
export const startAppListening = listenerMiddleware.startListening.withTypes<RootState, AppDispatch>();
startAppListening({ matcher: claimsApi.endpoints.approveClaim.matchFulfilled, effect: (a) => toast.success('Approved') });
// store: middleware: (gdm) => gdm().prepend(listenerMiddleware.middleware).concat(claimsApi.middleware)

export const rootReducer = combineSlices(authSlice, claimsUiSlice, claimsApi).withLazyLoadedSlices<LazyLoadedSlices>();
const injected = reportsSlice.injectInto(rootReducer);

useAppSelector((s) => ({ a: s.x, b: s.y }), shallowEqual);
```

**Checklist**

- [ ] Explain why and how to normalise state
- [ ] Build a claims slice with `createEntityAdapter` and `getSelectors`
- [ ] Write memoised selectors for filtered claims and totals by status
- [ ] Write a selector factory used with `useMemo`
- [ ] Spot and fix a selector that causes re-renders on every action
- [ ] Write a logging middleware and register it in development only
- [ ] Add listeners for an approve toast and debounced filter persistence
- [ ] Use DevTools trace and time travel to debug a state change
- [ ] Lazy-inject a slice with `combineSlices`

**Interview questions (short answers)**

1. **What does normalising state mean?** Storing each entity once in a lookup table by ID (`entities`) with an ordered `ids` array, referencing others by ID.
2. **What does `createEntityAdapter` provide?** The `{ ids, entities }` shape, CRUD case reducers (`addOne`, `upsertMany`, `updateOne`, ...) and memoised selectors.
3. **Why use `createSelector`?** To memoise derived data so selectors return the same reference until inputs change, preventing re-renders and recomputation.
4. **What is a selector factory?** A function that creates a new memoised selector instance, used per component when selectors take different parameters.
5. **When does `useSelector` cause a re-render?** When the selector's result is not `===` to the previous result after a dispatch.
6. **What is `shallowEqual` for?** Comparing selected objects field by field so a new object with the same values does not trigger a re-render.
7. **What is Redux middleware?** A function wrapping `dispatch` (`storeApi => next => action`) that can log, transform or react to actions.
8. **Middleware vs listener middleware?** Custom middleware is low-level and synchronous by design; listeners run effects after reducers with async helpers, cancellation and typed matchers.
9. **How do you debounce with listeners?** Call `cancelActiveListeners()` then `await delay(ms)` at the start of the effect.
10. **How would you persist filters?** A listener that writes them to storage, and a lazy `initialState` (or `preloadedState`) that reads them back.
11. **How does time-travel debugging work?** DevTools replay recorded actions through pure reducers to reconstruct any earlier state.
12. **What is `combineSlices`?** An RTK 2 helper that builds the root reducer from slices and supports injecting lazy-loaded slices later.
13. **What do the dev-mode checks catch?** Accidental state mutation and non-serialisable values in state or actions.
14. **Why not store derived data in state?** It can go out of sync with the source; derive it with memoised selectors instead.
15. **Thunks, sagas or listeners?** Thunks for imperative async calls, listeners for reactive side effects; sagas are rarely needed in new code.
