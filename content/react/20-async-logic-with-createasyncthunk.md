# Async Logic with createAsyncThunk

Where API calls go in a Redux app: thunks, `createAsyncThunk` for loading and approving claims, the pending/fulfilled/rejected lifecycle, status flags, ProblemDetails errors, cancellation, `unwrap()` in components, and the limits that lead to RTK Query.

## 1. Why Reducers Cannot Do Async Work

Reducers must be **pure**: same state + same action = same result, no side effects. An API call is a side effect (network, time, failure), and a reducer must return the next state **synchronously**. So this is wrong:

```ts
// WRONG: never do this
reducers: {
  claimsRequested(state) {
    fetch('/api/claims').then(r => r.json()).then(data => { state.items = data; }); // draft is already finalised
  },
}
```

By the time the promise resolves, Immer has finished and the draft is revoked. Async logic must live **outside** reducers and dispatch plain actions when it has results:

```mermaid
sequenceDiagram
    participant C as Component
    participant T as Thunk
    participant API as ClaimsApi
    participant S as Store/Reducers
    C->>T: dispatch(fetchClaims(query))
    T->>S: dispatch(claims/fetchClaims/pending)
    T->>API: GET /api/claims?status=Pending&page=1
    API-->>T: 200 PagedResult<Claim>
    T->>S: dispatch(claims/fetchClaims/fulfilled, payload)
    S-->>C: new state -> re-render
```

## 2. What Is a Thunk?

A **thunk** is a function you dispatch instead of an action object. The thunk middleware (included by `configureStore`) sees a function, calls it with `(dispatch, getState, extraArgument)` and does not pass it to reducers.

```ts
// A hand-written thunk: "thunk action creator" returns the thunk function
import type { AppThunk } from '../../app/store';
import { claimSelected, pageChanged } from './claimsSlice';

export const openClaimFromSearch =
  (claimId: number): AppThunk =>
  (dispatch, getState) => {
    if (getState().claimsUi.selectedClaimId === claimId) return;   // read state
    dispatch(claimSelected(claimId));                                // dispatch plain actions
    dispatch(pageChanged(1));
  };

dispatch(openClaimFromSearch(1002));
```

```ts
// src/app/store.ts (type for hand-written thunks)
import type { ThunkAction, UnknownAction } from '@reduxjs/toolkit';
export type AppThunk<R = void> = ThunkAction<R, RootState, ThunkExtra, UnknownAction>;
```

C# comparison: a thunk is like an application-service method. It can read state, call I/O and then raise domain events (actions) that the pure state model (reducers) applies.

## 3. Wiring: Api Client as the `extra` Argument

Instead of importing the Axios instance into every thunk, inject it through the thunk middleware. Tests can then pass a fake client. The Axios instance (`src/lib/apiClient.ts`) is described on the Fetching Data from APIs page; here is the part we rely on:

```ts
// src/lib/apiClient.ts (excerpt)
import axios, { AxiosError } from 'axios';

export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL });  // https://localhost:7080

export interface ProblemDetails {
  type?: string;
  title: string;
  status: number;
  detail?: string;
  errors?: Record<string, string[]>;   // validation errors from ValidationProblemDetails
}

export function toProblemDetails(err: unknown): ProblemDetails {
  if (err instanceof AxiosError && err.response?.data?.title) return err.response.data as ProblemDetails;
  if (err instanceof AxiosError) return { title: err.message, status: err.response?.status ?? 0 };
  return { title: 'Unexpected error', status: 0 };
}
```

```ts
// src/app/store.ts
import { configureStore, type ThunkAction, type UnknownAction } from '@reduxjs/toolkit';
import type { AxiosInstance } from 'axios';
import { api } from '../lib/apiClient';
import authReducer from '../features/auth/authSlice';
import claimsUiReducer, { claimsReducer } from '../features/claims/claimsSlice';

export interface ThunkExtra { api: AxiosInstance; }

export const store = configureStore({
  reducer: {
    auth: authReducer,
    claimsUi: claimsUiReducer,
    claims: claimsReducer,            // new: server data for claims
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({ thunk: { extraArgument: { api } satisfies ThunkExtra } }),
});

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
export type AppThunk<R = void> = ThunkAction<R, RootState, ThunkExtra, UnknownAction>;
```

Add a pre-typed `createAsyncThunk` next to the typed hooks so every thunk knows the state, dispatch, extra and error types:

```ts
// src/app/hooks.ts
import { useDispatch, useSelector } from 'react-redux';
import { createAsyncThunk } from '@reduxjs/toolkit';
import type { AppDispatch, RootState, ThunkExtra } from './store';
import type { ProblemDetails } from '../lib/apiClient';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();

export const createAppAsyncThunk = createAsyncThunk.withTypes<{
  state: RootState;
  dispatch: AppDispatch;
  extra: ThunkExtra;
  rejectValue: ProblemDetails;
}>();
```

## 4. `createAsyncThunk`: `fetchClaims` and `approveClaim`

`createAsyncThunk(typePrefix, payloadCreator, options?)` generates a thunk that dispatches three actions around your async function.

```ts
// src/features/claims/types.ts (addition)
export interface ClaimsQuery {
  status?: ClaimStatus;
  hospitalId?: number;
  page: number;
  pageSize: number;
  sortBy?: 'claimDate' | 'amount';
  sortDir?: 'asc' | 'desc';
}
```

```ts
// src/features/claims/claimsSlice.ts (claims data part, added below the claimsUi slice)
import { createSlice } from '@reduxjs/toolkit';
import { createAppAsyncThunk } from '../../app/hooks';
import { toProblemDetails, type ProblemDetails } from '../../lib/apiClient';
import type { Claim, ClaimsQuery, PagedResult } from './types';

export const fetchClaims = createAppAsyncThunk(
  'claims/fetchClaims',
  async (query: ClaimsQuery, { extra, signal, rejectWithValue }) => {
    try {
      const res = await extra.api.get<PagedResult<Claim>>('/api/claims', { params: query, signal });
      return res.data;                                   // becomes fulfilled.payload
    } catch (err) {
      return rejectWithValue(toProblemDetails(err));     // becomes rejected.payload
    }
  },
  {
    // Skip if the same query is already loading (StrictMode double effects, double clicks)
    condition: (query, { getState }) => {
      const { status, lastQueryKey } = getState().claims;
      if (status === 'loading' && lastQueryKey === JSON.stringify(query)) return false;
    },
  },
);

export const approveClaim = createAppAsyncThunk(
  'claims/approveClaim',
  async ({ id, approvedAmount }: { id: number; approvedAmount: number }, { extra, rejectWithValue }) => {
    try {
      const res = await extra.api.post<Claim>(`/api/claims/${id}/approve`, { approvedAmount });
      return res.data;                                   // the updated claim
    } catch (err) {
      return rejectWithValue(toProblemDetails(err));     // e.g. 409: "Claim 1002 is Approved; only Pending claims can be approved."
    }
  },
);
```

**The generated action types**

| Action | `type` | Contents |
| --- | --- | --- |
| pending | `claims/fetchClaims/pending` | `meta.arg` (the query), `meta.requestId` |
| fulfilled | `claims/fetchClaims/fulfilled` | `payload` = returned value, `meta.arg`, `meta.requestId` |
| rejected | `claims/fetchClaims/rejected` | `payload` = `rejectWithValue` value (if used), `error` = serialised error, `meta.aborted`, `meta.condition` |

**Payload creator `thunkAPI` fields:** `dispatch`, `getState`, `extra`, `requestId`, `signal` (AbortSignal), `rejectWithValue`, `fulfillWithValue`.

## 5. Handling the Lifecycle in `extraReducers`

Use a single `status` field instead of separate `isLoading` / `isError` booleans, so impossible combinations (loading **and** failed) cannot exist.

```ts
type RequestStatus = 'idle' | 'loading' | 'succeeded' | 'failed';

interface ClaimsDataState {
  items: Claim[];
  totalCount: number;
  totalPages: number;
  status: RequestStatus;
  error: ProblemDetails | null;
  lastQueryKey: string | null;
  currentRequestId: string | null;
  approvingIds: number[];              // per-item busy flags for buttons
}

const initialDataState: ClaimsDataState = {
  items: [], totalCount: 0, totalPages: 0,
  status: 'idle', error: null, lastQueryKey: null, currentRequestId: null, approvingIds: [],
};

const claimsDataSlice = createSlice({
  name: 'claims',
  initialState: initialDataState,
  reducers: {},
  extraReducers: (builder) => {
    builder
      .addCase(fetchClaims.pending, (state, action) => {
        state.status = 'loading';
        state.error = null;
        state.lastQueryKey = JSON.stringify(action.meta.arg);
        state.currentRequestId = action.meta.requestId;
      })
      .addCase(fetchClaims.fulfilled, (state, action) => {
        if (state.currentRequestId !== action.meta.requestId) return;   // ignore stale responses
        state.status = 'succeeded';
        state.items = action.payload.items;
        state.totalCount = action.payload.totalCount;
        state.totalPages = action.payload.totalPages;
      })
      .addCase(fetchClaims.rejected, (state, action) => {
        if (action.meta.aborted || state.currentRequestId !== action.meta.requestId) return;
        state.status = 'failed';
        state.error = action.payload ?? { title: action.error.message ?? 'Failed', status: 0 };
      })
      .addCase(approveClaim.pending, (state, action) => {
        state.approvingIds.push(action.meta.arg.id);
      })
      .addCase(approveClaim.fulfilled, (state, action) => {
        const i = state.items.findIndex((c) => c.claimId === action.payload.claimId);
        if (i >= 0) state.items[i] = action.payload;                   // replace with server copy
        state.approvingIds = state.approvingIds.filter((id) => id !== action.meta.arg.id);
      })
      .addCase(approveClaim.rejected, (state, action) => {
        state.approvingIds = state.approvingIds.filter((id) => id !== action.meta.arg.id);
      });
  },
  selectors: {
    selectClaimItems: (s) => s.items,
    selectClaimsStatus: (s) => s.status,
    selectClaimsError: (s) => s.error,
    selectIsApproving: (s, id: number) => s.approvingIds.includes(id),
  },
});

export const claimsReducer = claimsDataSlice.reducer;
export const { selectClaimItems, selectClaimsStatus, selectClaimsError, selectIsApproving } = claimsDataSlice.selectors;
```

**Why the `requestId` check?** If the user changes the filter from Pending to Approved quickly, two requests are in flight. Without the check, a slow "Pending" response arriving last would overwrite the "Approved" results (a race condition).

**Matchers for shared handling**

```ts
import { isPending, isRejected } from '@reduxjs/toolkit';

builder.addMatcher(isRejected(fetchClaims, approveClaim), (state, action) => {
  console.warn('claims request failed', action.type, action.payload);
});
```

`addMatcher` must come after all `addCase` calls. Other helpers: `isFulfilled`, `isAnyOf`, `isAllOf`, `isAsyncThunkAction`.

## 6. `rejectWithValue` and ProblemDetails

Without `rejectWithValue`, a thrown error is converted to a `SerializedError` (`{ name, message, stack, code }`) in `action.error`, and the useful server body (title, detail, validation `errors`) is lost. With it, the ClaimsApi ProblemDetails body arrives in `action.payload`:

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.10",
  "title": "Conflict",
  "status": 409,
  "detail": "Claim 1002 is Approved; only Pending claims can be approved."
}
```

Rules:

- Always `return rejectWithValue(...)` (return, not throw).
- Pass serialisable data only. An `AxiosError` object is not serialisable, which is why `toProblemDetails` copies the fields.
- Type it once via `rejectValue` in `createAppAsyncThunk`.

## 7. Dispatching in `useEffect` and Aborting

```tsx
// src/features/claims/ClaimsList.tsx
import { useEffect } from 'react';
import { createSelector } from '@reduxjs/toolkit';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import type { RootState } from '../../app/store';
import { fetchClaims, selectClaimItems, selectClaimsError, selectClaimsStatus, claimSelected } from './claimsSlice';
import type { ClaimsQuery } from './types';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

// Memoised so the query object keeps the same reference until filters/page change
const selectClaimsQuery = createSelector(
  [(s: RootState) => s.claimsUi.filters, (s: RootState) => s.claimsUi.page, (s: RootState) => s.claimsUi.pageSize],
  (filters, page, pageSize): ClaimsQuery => ({
    status: filters.status === 'All' ? undefined : filters.status,
    hospitalId: filters.hospitalId ?? undefined,
    page,
    pageSize,
  }),
);

export function ClaimsList() {
  const dispatch = useAppDispatch();
  const query = useAppSelector(selectClaimsQuery);
  const claims = useAppSelector(selectClaimItems);
  const status = useAppSelector(selectClaimsStatus);
  const error = useAppSelector(selectClaimsError);

  useEffect(() => {
    const promise = dispatch(fetchClaims(query));
    return () => promise.abort();          // cancel when query changes or component unmounts
  }, [dispatch, query]);

  if (status === 'loading' && claims.length === 0) return <p>Loading claims...</p>;
  if (status === 'failed') return <p role="alert">{error?.title}: {error?.detail}</p>;

  return (
    <table>
      <tbody>
        {claims.map((c) => (
          <tr key={c.claimId} onClick={() => dispatch(claimSelected(c.claimId))}>
            <td>{c.claimId}</td><td>{c.patientName}</td><td>{c.hospitalName}</td>
            <td>{inr.format(c.amount)}</td><td>{c.status}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
```

How cancellation works:

1. `dispatch(thunk)` returns a promise with an `.abort()` method (plus `requestId` and `arg`).
2. `abort()` fires the `signal`; Axios cancels the HTTP request because we passed `signal` to it.
3. The thunk rejects immediately with `meta.aborted: true` and `error.name: 'AbortError'`; our rejected reducer ignores it.

In development, React StrictMode runs effects twice (mount, unmount, mount). The first request is aborted by the cleanup and the second one wins, so you see one result. The `condition` option also prevents duplicate fetches when another component dispatches the same query.

**`condition` details:** return `false` to cancel before anything is dispatched (no `pending` action at all). Pass `{ dispatchConditionRejection: true }` in options if you want a `rejected` action with `meta.condition: true` in that case.

## 8. `unwrap()` in Components

`dispatch(thunk)` always **resolves** with the final action, even on failure. `.unwrap()` turns it back into a normal promise: resolves with the payload, or throws the `rejectWithValue` payload (or the serialised error).

```tsx
// src/features/claims/ApproveClaimForm.tsx
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import { approveClaim, selectIsApproving } from './claimsSlice';
import type { ProblemDetails } from '../../lib/apiClient';

export function ApproveClaimForm({ claimId, amount }: { claimId: number; amount: number }) {
  const [approvedAmount, setApprovedAmount] = useState(amount);
  const isApproving = useAppSelector((s) => selectIsApproving(s, claimId));
  const dispatch = useAppDispatch();
  const navigate = useNavigate();

  async function handleApprove() {
    try {
      const claim = await dispatch(approveClaim({ id: claimId, approvedAmount })).unwrap();
      toast.success(`Claim ${claim.claimId} approved`);
      navigate('/claims');                                   // only after success
    } catch (err) {
      const problem = err as ProblemDetails;
      toast.error(problem.detail ?? problem.title);          // 409 / 400 / 403 from the API
    }
  }

  return (
    <div>
      <input type="number" value={approvedAmount} onChange={(e) => setApprovedAmount(Number(e.target.value))} />
      <button disabled={isApproving} onClick={handleApprove}>
        {isApproving ? 'Approving...' : 'Approve'}
      </button>
    </div>
  );
}
```

(`sonner` is just one toast library; any works.) Keep `approvedAmount` in local state while typing: form input is not global state.

**Unwrap vs checking the action**

```ts
const result = await dispatch(approveClaim(args));
if (approveClaim.fulfilled.match(result)) { /* result.payload is Claim */ }
else { /* result.payload is ProblemDetails | undefined */ }
```

## 9. `getState` and Thunk Composition

Thunks can read current state and dispatch other thunks:

```ts
export const refreshClaimsIfStale = createAppAsyncThunk(
  'claims/refreshIfStale',
  async (_: void, { dispatch, getState }) => {
    const { claims, claimsUi } = getState();
    if (claims.status === 'loading') return;
    await dispatch(
      fetchClaims({
        status: claimsUi.filters.status === 'All' ? undefined : claimsUi.filters.status,
        page: claimsUi.page,
        pageSize: claimsUi.pageSize,
      }),
    ).unwrap();
  },
);
```

Using `getState` inside thunks is fine. Avoid passing the whole state as an argument from components.

**Testing a thunk with a fake `extra`**

```ts
import { configureStore } from '@reduxjs/toolkit';
import { claimsReducer, fetchClaims } from './claimsSlice';

it('loads claims', async () => {
  const fakeApi = { get: vi.fn().mockResolvedValue({ data: { items: [{ claimId: 1002 }], page: 1, pageSize: 10, totalCount: 1, totalPages: 1 } }) };
  const store = configureStore({
    reducer: { claims: claimsReducer },
    middleware: (gdm) => gdm({ thunk: { extraArgument: { api: fakeApi } } }),
  });
  await store.dispatch(fetchClaims({ page: 1, pageSize: 10 }) as any);
  expect(store.getState().claims.items).toHaveLength(1);
});
```

(For full component tests, mocking HTTP with MSW is usually nicer; see Testing React Apps.)

## 10. The Limits: Why RTK Query Exists

Look at how much code we wrote for **one** list and **one** mutation: status, error, request IDs, race handling, abort, `condition`, busy flags, and manually patching the list after approve. Still missing:

| Missing feature | Effort with thunks |
| --- | --- |
| Caching per query (Pending page 1 vs Approved page 2) | Store a map keyed by query, expire entries by hand |
| Deduplicating identical requests from several components | `condition` per thunk |
| Refetch after a mutation (approve changes totals, other pages) | Dispatch `fetchClaims` again manually everywhere |
| Refetch on window focus / reconnect, polling | Hand-written listeners and timers |
| Garbage-collecting unused data | Not handled at all |
| Optimistic updates with rollback | Hand-written per mutation |
| Loading vs background refetching flags | Extra fields per request |

This is **server state**: a cache of data owned by the API. RTK Query (next page) generates all of this from endpoint definitions. Use `createAsyncThunk` for async workflows that are not simple data fetching: multi-step login, file uploads with progress, orchestrating several calls, or when you must keep a manual normalised cache.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Reducers are pure and synchronous; async logic lives in thunks.
- A thunk is a function dispatched to the store; the thunk middleware calls it with `dispatch`, `getState` and `extra`.
- `createAsyncThunk` dispatches `pending`, `fulfilled` and `rejected` actions; handle them in `extraReducers`.
- Use a `status` union instead of several booleans.
- Use `rejectWithValue` to carry ProblemDetails in `action.payload`.
- Guard against stale responses with `meta.requestId`; abort on cleanup with `promise.abort()` and pass `signal` to Axios.
- `condition` prevents a thunk from running (e.g. duplicate fetches).
- `unwrap()` lets components `await` success and `catch` failure (navigate, toast).
- Inject the Axios client via `extraArgument` for testability.
- For plain data fetching and caching, prefer RTK Query.

**Cheat sheet**

```ts
export const createAppAsyncThunk = createAsyncThunk.withTypes<{ state: RootState; dispatch: AppDispatch; extra: ThunkExtra; rejectValue: ProblemDetails }>();

export const fetchClaims = createAppAsyncThunk('claims/fetchClaims',
  async (q: ClaimsQuery, { extra, signal, rejectWithValue }) => {
    try { return (await extra.api.get<PagedResult<Claim>>('/api/claims', { params: q, signal })).data; }
    catch (e) { return rejectWithValue(toProblemDetails(e)); }
  },
  { condition: (q, { getState }) => getState().claims.status !== 'loading' });

builder
  .addCase(fetchClaims.pending,   (s, a) => { s.status = 'loading'; s.currentRequestId = a.meta.requestId; })
  .addCase(fetchClaims.fulfilled, (s, a) => { s.status = 'succeeded'; s.items = a.payload.items; })
  .addCase(fetchClaims.rejected,  (s, a) => { if (!a.meta.aborted) { s.status = 'failed'; s.error = a.payload ?? null; } });

useEffect(() => { const p = dispatch(fetchClaims(query)); return () => p.abort(); }, [dispatch, query]);
try { await dispatch(approveClaim({ id, approvedAmount })).unwrap(); navigate('/claims'); }
catch (e) { toast.error((e as ProblemDetails).detail); }

getDefaultMiddleware({ thunk: { extraArgument: { api } } });
```

**Checklist**

- [ ] Explain why API calls cannot be inside reducers
- [ ] Write a hand-written thunk with `dispatch` and `getState`
- [ ] Create `createAppAsyncThunk` with `.withTypes`
- [ ] Write `fetchClaims` and `approveClaim` with `rejectWithValue`
- [ ] Handle pending/fulfilled/rejected with a `status` field
- [ ] Ignore stale responses using `requestId`
- [ ] Abort a fetch in a `useEffect` cleanup
- [ ] Use `unwrap()` to navigate on success and toast on error
- [ ] Inject the api client through `extraArgument` and fake it in a test
- [ ] List what RTK Query does that thunks do not

**Interview questions (short answers)**

1. **What is a thunk?** A function dispatched instead of an action; the thunk middleware calls it with `dispatch`, `getState` and an extra argument so it can do async work.
2. **Why can't reducers make API calls?** They must be pure and synchronous; side effects break predictability, testing and time travel.
3. **What does `createAsyncThunk` generate?** A thunk action creator plus `pending`, `fulfilled` and `rejected` action creators with a shared type prefix.
4. **Where do you handle thunk actions?** In a slice's `extraReducers` with `builder.addCase` or `addMatcher`.
5. **What is `rejectWithValue` for?** Returning a custom, serialisable error payload (like ProblemDetails) in the rejected action.
6. **What does `unwrap()` do?** Converts the dispatched thunk's result into a promise that resolves with the payload or throws the error.
7. **How do you cancel a thunk?** Call `.abort()` on the promise returned by `dispatch`; pass `thunkAPI.signal` to fetch/Axios to cancel the HTTP call.
8. **What is the `condition` option?** A function run before the thunk; returning `false` skips it, used to avoid duplicate requests.
9. **Why use a `status` string instead of `isLoading`/`isError` booleans?** It makes impossible states unrepresentable and simplifies rendering.
10. **How do you prevent a slow old response from overwriting newer data?** Store `meta.requestId` on pending and ignore fulfilled actions with a different ID (or abort old requests).
11. **What is the `extra` argument?** A value injected into every thunk via `thunk.extraArgument`, such as an API client; useful for testing.
12. **Does `dispatch(thunk)` reject on failure?** No, it resolves with the rejected action; use `unwrap()` or `.match()` to detect failure.
13. **When is `createAsyncThunk` still the right choice over RTK Query?** Multi-step workflows, uploads, orchestration and non-cache async logic.
14. **Is `redux-thunk` included in RTK?** Yes, `configureStore` adds it by default.
