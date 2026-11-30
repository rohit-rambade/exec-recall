# Redux Toolkit Basics

Set up Redux the modern way in the Claims Portal: `configureStore`, `createSlice` with Immer, typed hooks, `<Provider>`, a `claimsUi` slice and an `auth` slice, folder structure and reducer tests.

## 1. Installing and the Big Picture

```bash
npm install @reduxjs/toolkit react-redux
```

Redux Toolkit (RTK) 2.x includes Redux core, Immer, Reselect, redux-thunk and RTK Query. React-Redux 9.x provides `<Provider>`, `useSelector` and `useDispatch`. Both ship their own TypeScript types; no `@types/*` packages needed.

The files we build on this page (and keep extending on the next pages):

```text
src/
  app/
    store.ts            configureStore, RootState, AppDispatch
    hooks.ts            useAppDispatch, useAppSelector
  features/
    auth/
      authSlice.ts      user, token, roles
    claims/
      claimsSlice.ts    claimsUi slice: filters, selected claim, page
      types.ts          Claim, ClaimStatus, PagedResult ...
  main.tsx              <Provider store={store}>
```

```mermaid
flowchart LR
    Slice1["authSlice.reducer"] --> Store["configureStore"]
    Slice2["claimsUiSlice.reducer"] --> Store
    Store --> Provider["&lt;Provider store&gt;"]
    Provider --> Hooks["useAppSelector / useAppDispatch"]
    Hooks --> Comp["Components"]
```

## 2. `configureStore`

```ts
// src/app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import authReducer from '../features/auth/authSlice';
import claimsUiReducer from '../features/claims/claimsSlice';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    claimsUi: claimsUiReducer,
  },
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
```

What `configureStore` does for you:

| Feature | Detail |
| --- | --- |
| Combines reducers | Passing an object calls `combineReducers` for you |
| Adds default middleware | `redux-thunk` (async functions), plus in development only: immutability check (throws if you mutate state) and serializability check (warns on Promises, functions, class instances in state/actions) |
| Connects DevTools | Redux DevTools extension is enabled automatically (`devTools: true` by default; set `devTools: import.meta.env.DEV` to turn it off in production) |
| Type inference | `RootState` and `AppDispatch` are inferred, including thunk support on `dispatch` |

Customising middleware (always start from the defaults; RTK 2 requires a callback, not an array):

```ts
export const store = configureStore({
  reducer: { auth: authReducer, claimsUi: claimsUiReducer },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({ serializableCheck: { ignoredActions: ['some/actionWithFile'] } }),
  devTools: import.meta.env.DEV,
  preloadedState: undefined,  // e.g. state restored from storage, or test state
});
```

C# comparison: `configureStore` is like the composition root in `Program.cs`: you register the pieces (reducers, middleware) once and the rest of the app consumes them.

## 3. `createSlice`

A **slice** is the reducer logic and actions for one feature, created in one call. You give it a `name`, an `initialState` and an object of **case reducers**.

```ts
// src/features/claims/claimsSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { ClaimStatus } from './types';

export type StatusFilter = ClaimStatus | 'All';

export interface ClaimsFilters {
  status: StatusFilter;
  hospitalId: number | null;
  search: string;
}

export interface ClaimsUiState {
  filters: ClaimsFilters;
  selectedClaimId: number | null;
  page: number;
  pageSize: number;
}

const initialState: ClaimsUiState = {
  filters: { status: 'All', hospitalId: null, search: '' },
  selectedClaimId: null,
  page: 1,
  pageSize: 10,
};

export const claimsUiSlice = createSlice({
  name: 'claimsUi',
  initialState,
  reducers: {
    statusFilterChanged(state, action: PayloadAction<StatusFilter>) {
      state.filters.status = action.payload;
      state.page = 1;                       // new filter -> back to page 1
    },
    hospitalFilterChanged(state, action: PayloadAction<number | null>) {
      state.filters.hospitalId = action.payload;
      state.page = 1;
    },
    searchChanged(state, action: PayloadAction<string>) {
      state.filters.search = action.payload;
      state.page = 1;
    },
    filtersCleared(state) {
      state.filters = initialState.filters;
      state.page = 1;
    },
    claimSelected(state, action: PayloadAction<number | null>) {
      state.selectedClaimId = action.payload;
    },
    pageChanged(state, action: PayloadAction<number>) {
      state.page = action.payload;
    },
  },
  selectors: {                              // RTK 2: selectors scoped to this slice's state
    selectFilters: (s) => s.filters,
    selectSelectedClaimId: (s) => s.selectedClaimId,
    selectPage: (s) => s.page,
  },
});

export const {
  statusFilterChanged, hospitalFilterChanged, searchChanged,
  filtersCleared, claimSelected, pageChanged,
} = claimsUiSlice.actions;

export const { selectFilters, selectSelectedClaimId, selectPage } = claimsUiSlice.selectors;

export default claimsUiSlice.reducer;
```

**What you get back**

| Property | Content |
| --- | --- |
| `claimsUiSlice.actions.statusFilterChanged` | Action creator: `statusFilterChanged('Pending')` returns `{ type: 'claimsUi/statusFilterChanged', payload: 'Pending' }` |
| `statusFilterChanged.type` | `'claimsUi/statusFilterChanged'` |
| `statusFilterChanged.match(action)` | Type guard, useful in middleware |
| `claimsUiSlice.reducer` | The slice reducer to give to the store |
| `claimsUiSlice.selectors` | Selectors that take `RootState` (they expect the slice under the key `claimsUi`, the slice name, by default) |

### Immer: "mutating" code that is actually immutable

Inside `createSlice` reducers you write `state.filters.status = action.payload`. That looks like a mutation, but RTK wraps every case reducer with **Immer**. Immer gives you a **draft** (a Proxy), records your changes and produces a brand-new immutable object with structural sharing: changed paths get new objects, untouched parts keep their old references.

```ts
// What you write
statusFilterChanged(state, action) { state.filters.status = action.payload; state.page = 1; }

// What Immer effectively produces
statusFilterChanged(state, action) {
  return { ...state, page: 1, filters: { ...state.filters, status: action.payload } };
}
```

Rules:

- Either **mutate the draft** or **return a new value**, never both in the same reducer.
- To replace the whole state, `return` it: `loggedOut: () => initialState`. Assigning `state = initialState` does nothing (it only rebinds the local variable).
- "Mutating" only works inside `createSlice` / `createReducer`. Anywhere else (components, selectors) it is a real mutation and a bug.
- `console.log(state)` shows a Proxy; use `current(state)` from RTK to log a plain snapshot.

```ts
import { current } from '@reduxjs/toolkit';
someReducer(state) { console.log(current(state)); }
```

## 4. The `auth` Slice

```ts
// src/features/auth/authSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';

export interface AuthUser {
  userName: string;
  displayName: string;
}

export interface AuthState {
  user: AuthUser | null;
  token: string | null;          // access token (JWT)
  refreshToken: string | null;
  roles: Role[];
}

const initialState: AuthState = { user: null, token: null, refreshToken: null, roles: [] };

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    loggedIn(state, action: PayloadAction<{ user: AuthUser; accessToken: string; refreshToken: string; roles: Role[] }>) {
      const { user, accessToken, refreshToken, roles } = action.payload;
      state.user = user;
      state.token = accessToken;
      state.refreshToken = refreshToken;
      state.roles = roles;
    },
    tokenRefreshed(state, action: PayloadAction<{ accessToken: string; refreshToken: string }>) {
      state.token = action.payload.accessToken;
      state.refreshToken = action.payload.refreshToken;
    },
    loggedOut: () => initialState,          // return a new value to replace state
  },
  selectors: {
    selectCurrentUser: (s) => s.user,
    selectToken: (s) => s.token,
    selectIsAuthenticated: (s) => s.token !== null,
    selectRoles: (s) => s.roles,
    selectHasRole: (s, role: Role) => s.roles.includes(role),   // selector with an argument
  },
});

export const { loggedIn, tokenRefreshed, loggedOut } = authSlice.actions;
export const { selectCurrentUser, selectToken, selectIsAuthenticated, selectRoles, selectHasRole } = authSlice.selectors;
export default authSlice.reducer;
```

Where the token comes from (`POST /api/auth/login`), where it is stored and how refresh works is covered on the Authentication & Authorization page. Keeping the token in Redux memory (not `localStorage`) is the safer default.

## 5. Typed Hooks

Plain `useSelector` does not know `RootState`, and plain `useDispatch` does not know about thunks. Create pre-typed hooks **once** and use only those in components.

```ts
// src/app/hooks.ts
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
```

`.withTypes<>()` was added in React-Redux 9.1. Older code uses `export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;`, which does the same job.

`hooks.ts` imports types only from `store.ts`, so there is no runtime circular import.

## 6. Providing the Store

```tsx
// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { RouterProvider } from 'react-router';
import { store } from './app/store';
import { router } from './app/router';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  </StrictMode>,
);
```

`<Provider>` puts the store in React context. Components below it subscribe to the store through the hooks. Only one store per app.

## 7. Using Slices in Components

```tsx
// src/features/claims/ClaimsFilterBar.tsx
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { filtersCleared, selectFilters, statusFilterChanged, searchChanged, type StatusFilter } from './claimsSlice';

const statuses: StatusFilter[] = ['All', 'Pending', 'Approved', 'Rejected', 'Settled'];

export function ClaimsFilterBar() {
  const filters = useAppSelector(selectFilters);
  const dispatch = useAppDispatch();

  return (
    <div className="flex gap-2">
      <select
        value={filters.status}
        onChange={(e) => dispatch(statusFilterChanged(e.target.value as StatusFilter))}
      >
        {statuses.map((s) => <option key={s}>{s}</option>)}
      </select>
      <input
        placeholder="Search patient or policy"
        value={filters.search}
        onChange={(e) => dispatch(searchChanged(e.target.value))}
      />
      <button onClick={() => dispatch(filtersCleared())}>Clear</button>
    </div>
  );
}
```

```tsx
// src/components/UserMenu.tsx
import { useAppDispatch, useAppSelector } from '../app/hooks';
import { loggedOut, selectCurrentUser, selectHasRole } from '../features/auth/authSlice';

export function UserMenu() {
  const user = useAppSelector(selectCurrentUser);
  const isOfficer = useAppSelector((state) => selectHasRole(state, 'ClaimsOfficer'));
  const dispatch = useAppDispatch();

  if (!user) return null;
  return (
    <div>
      {user.displayName} {isOfficer && <span className="badge">Officer</span>}
      <button onClick={() => dispatch(loggedOut())}>Log out</button>
    </div>
  );
}
```

**Rules for `useAppSelector`**

- Select the **smallest** value you need. `useAppSelector(s => s.claimsUi.filters.status)` re-renders only when the status changes.
- The component re-renders when the selected value changes by `===`. Do not return new objects or arrays from an inline selector (`s => ({ a: s.x, b: s.y })`): that is a new object every time, so it re-renders on every dispatch. Use two selectors or a memoised one (see Redux Advanced Patterns).
- Call `useAppSelector` many times rather than selecting the whole state.

## 8. Prepare Callbacks

By default an action creator takes one argument, which becomes `payload`. When you want to build the payload (generate an ID, add a timestamp, accept several arguments), use the `reducer` + `prepare` form. Keep reducers pure: non-deterministic values go in `prepare`.

```ts
import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

interface Note { id: string; claimId: number; text: string; createdAt: string; }

const claimNotesSlice = createSlice({
  name: 'claimNotes',
  initialState: [] as Note[],
  reducers: {
    noteAdded: {
      reducer(state, action: PayloadAction<Note>) {
        state.push(action.payload);
      },
      prepare(claimId: number, text: string) {
        return {
          payload: { id: nanoid(), claimId, text, createdAt: new Date().toISOString() },  // ISO string, serialisable
        };
      },
    },
  },
});

dispatch(claimNotesSlice.actions.noteAdded(1002, 'Called hospital for discharge summary'));
```

`prepare` can also return `meta` and `error` fields.

## 9. `extraReducers` Preview

`reducers` define actions **owned** by the slice. `extraReducers` lets a slice respond to actions defined **elsewhere**: another slice's actions or async thunk lifecycle actions.

```ts
import { loggedOut } from '../auth/authSlice';

export const claimsUiSlice = createSlice({
  name: 'claimsUi',
  initialState,
  reducers: { /* ...as above... */ },
  extraReducers: (builder) => {
    builder.addCase(loggedOut, () => initialState);   // reset filters when the user logs out
  },
});
```

`builder` methods: `addCase(actionCreator, reducer)`, `addMatcher(predicate, reducer)`, `addDefaultCase(reducer)`; `addCase` calls must come before `addMatcher`. The next page, Async Logic with createAsyncThunk, uses `extraReducers` heavily for `pending` / `fulfilled` / `rejected`.

## 10. Folder Structure: Feature Folders ("Ducks")

The "ducks" pattern puts action types, action creators and reducer for one feature in **one file**. `createSlice` makes that the natural default.

```text
src/features/claims/
  claimsSlice.ts       slice + actions + selectors (the "duck")
  claimsApi.ts         RTK Query endpoints (see the RTK Query page)
  ClaimsList.tsx
  ClaimDetails.tsx
  ClaimsFilterBar.tsx
  types.ts
  claimsSlice.test.ts
```

| Approach | Layout | Verdict |
| --- | --- | --- |
| By type (legacy) | `actions/`, `reducers/`, `constants/`, `containers/` | Every change touches four folders |
| Feature folders + slices | `features/claims/*` | Recommended; mirrors vertical slices in .NET |

Shared, app-wide wiring stays in `src/app/` (`store.ts`, `hooks.ts`, `router.tsx`).

## 11. Testing a Slice Reducer

A reducer is a pure function, so tests need no React, no store and no mocks.

```ts
// src/features/claims/claimsSlice.test.ts
import { describe, expect, it } from 'vitest';
import reducer, { pageChanged, statusFilterChanged, filtersCleared, type ClaimsUiState } from './claimsSlice';
import { loggedOut } from '../auth/authSlice';

const initial = reducer(undefined, { type: 'unknown' });

describe('claimsUi reducer', () => {
  it('returns the initial state', () => {
    expect(initial.filters.status).toBe('All');
    expect(initial.page).toBe(1);
  });

  it('changes the status filter and resets the page', () => {
    const before: ClaimsUiState = { ...initial, page: 4 };
    const after = reducer(before, statusFilterChanged('Pending'));
    expect(after.filters.status).toBe('Pending');
    expect(after.page).toBe(1);
    expect(before.filters.status).toBe('All');        // original untouched (immutability)
  });

  it('clears filters', () => {
    const s1 = reducer(initial, statusFilterChanged('Rejected'));
    expect(reducer(s1, filtersCleared()).filters).toEqual(initial.filters);
  });

  it('resets on logout', () => {
    const s1 = reducer(initial, pageChanged(3));
    expect(reducer(s1, loggedOut())).toEqual(initial);
  });
});
```

To test components that use the store, render them with a fresh store per test (`configureStore({ reducer, preloadedState })` wrapped in `<Provider>`). See the Testing React Apps page.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `configureStore` combines reducers, adds thunk + dev checks and connects DevTools.
- `createSlice` generates action types, action creators and the reducer from one object.
- Immer lets you write "mutating" code that produces immutable updates; either mutate the draft or return a new value.
- Export `RootState` and `AppDispatch` from `store.ts`, and use `useAppSelector` / `useAppDispatch` from `hooks.ts` everywhere.
- Wrap the app once in `<Provider store={store}>`.
- Select small values; avoid returning new objects from selectors.
- Use `prepare` for IDs, timestamps and multi-argument action creators; keep reducers pure.
- `extraReducers` responds to actions defined outside the slice.
- Organise by feature folders; one slice file per feature.

**Cheat sheet**

```ts
// store.ts
export const store = configureStore({ reducer: { auth: authReducer, claimsUi: claimsUiReducer } });
export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;

// hooks.ts
export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();

// slice
const slice = createSlice({
  name: 'claimsUi',
  initialState,
  reducers: {
    pageChanged(state, a: PayloadAction<number>) { state.page = a.payload; },
    reset: () => initialState,
    noteAdded: { reducer(s, a: PayloadAction<Note>) { s.push(a.payload); }, prepare: (t: string) => ({ payload: { id: nanoid(), t } }) },
  },
  extraReducers: (b) => { b.addCase(loggedOut, () => initialState); },
  selectors: { selectPage: (s) => s.page },
});
export const { pageChanged } = slice.actions;
export default slice.reducer;

// component
const page = useAppSelector(selectPage);
const dispatch = useAppDispatch();
dispatch(pageChanged(2));
```

**Checklist**

- [ ] Install `@reduxjs/toolkit` and `react-redux`
- [ ] Create `store.ts` with `RootState` and `AppDispatch`
- [ ] Create typed hooks with `.withTypes<>()`
- [ ] Wrap the app in `<Provider>`
- [ ] Write the `claimsUi` and `auth` slices with exported actions and selectors
- [ ] Explain what Immer does and the "mutate or return, not both" rule
- [ ] Use a `prepare` callback to add an ID and timestamp
- [ ] Reset a slice on `loggedOut` via `extraReducers`
- [ ] Write Vitest tests for a slice reducer

**Interview questions (short answers)**

1. **What does `configureStore` add over `createStore`?** Automatic `combineReducers`, thunk middleware, dev-only immutability and serializability checks, and DevTools setup.
2. **What is a slice?** The reducer, actions and selectors for one feature of the state, created with `createSlice`.
3. **How can `createSlice` reducers "mutate" state?** Immer gives a draft Proxy and produces a new immutable object from the recorded changes.
4. **Why does `state = initialState` not reset the slice?** It only reassigns the local parameter; you must `return initialState`.
5. **What is `PayloadAction<T>`?** The type of an action whose `payload` is `T`; used to type case reducer arguments.
6. **Why create typed hooks?** So `useAppSelector` knows `RootState` and `useAppDispatch` accepts thunks, without repeating types in every component.
7. **What is `useDispatch.withTypes`?** A React-Redux 9.1+ helper that returns a pre-typed `useDispatch`.
8. **When does a component using `useSelector` re-render?** When the selector result changes by strict reference (`===`) after a dispatch.
9. **What is a prepare callback?** A function that builds the action's `payload` (and `meta`) from arguments; where IDs and timestamps go.
10. **`reducers` vs `extraReducers`?** `reducers` define the slice's own actions; `extraReducers` handle external actions such as thunk lifecycles or other slices.
11. **What is the ducks pattern?** Keeping a feature's action types, creators and reducer in one file; `createSlice` implements it.
12. **How do you test a reducer?** Call it directly with a state and an action and assert on the returned state.
13. **Is `serializableCheck` active in production?** No; the dev checks run only in development builds.
14. **What are slice `selectors` in RTK 2?** Selectors defined inside `createSlice` that receive the slice state and are exported wrapped to accept `RootState`.
