# RTK Query

RTK Query is the data fetching and caching layer built into Redux Toolkit. This page defines the whole Claims API in `src/features/claims/claimsApi.ts`, uses the generated hooks, and covers caching, tags, polling, conditional fetching, optimistic updates and code splitting.

## 1. What RTK Query Is

On the Async Logic with createAsyncThunk page we wrote status flags, race handling, abort logic and manual list patching for one endpoint. RTK Query replaces all of that with **endpoint definitions**. From them it generates:

- React hooks per endpoint (`useGetClaimsQuery`, `useApproveClaimMutation`)
- A normalised-by-arguments **cache** in the Redux store (one entry per endpoint + argument)
- Request deduplication, loading/fetching/error flags, refetching, polling, cache expiry
- Tag-based invalidation (mutations automatically refetch affected queries)
- Utilities for optimistic updates and manual cache writes

It ships inside `@reduxjs/toolkit` (no extra install) and is UI-agnostic; the React hooks come from the `/query/react` entry point.

| Term | Meaning |
| --- | --- |
| **Query** | Reads data (`GET`); cached, can be shared by many components |
| **Mutation** | Changes data on the server (`POST`, `PUT`, `DELETE`); not cached |
| **Cache entry** | Result of one query with one argument, e.g. `getClaims({status:'Pending',page:1,pageSize:10})` |
| **Subscription** | A mounted component using a cache entry; entries with zero subscribers are removed after `keepUnusedDataFor` |
| **Tag** | A label (`{ type: 'Claim', id: 1002 }`) linking queries to the mutations that make them stale |

C# comparison: think of `createApi` as a typed `HttpClient` wrapper (like a Refit interface) combined with `IMemoryCache` and cache-dependency invalidation, all generated from one declaration.

## 2. `createApi` with `fetchBaseQuery`

```ts
// src/features/claims/types.ts (additions used on this page)
export interface Hospital { hospitalId: number; hospitalName: string; }
export interface ApproveClaimRequest { id: number; approvedAmount: number; }
```

```ts
// src/features/claims/claimsApi.ts
import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { RootState } from '../../app/store';
import type {
  Claim, ClaimsQuery, CreateClaimRequest, Hospital, PagedResult, ApproveClaimRequest,
} from './types';

export const claimsApi = createApi({
  reducerPath: 'claimsApi',                      // key in the Redux state
  baseQuery: fetchBaseQuery({
    baseUrl: `${import.meta.env.VITE_API_URL}/api`,   // https://localhost:7080/api
    prepareHeaders: (headers, { getState }) => {
      const token = (getState() as RootState).auth.token;
      if (token) headers.set('Authorization', `Bearer ${token}`);
      return headers;
    },
  }),
  tagTypes: ['Claim', 'Hospital'],
  keepUnusedDataFor: 60,                         // seconds (default 60)
  endpoints: (build) => ({
    getClaims: build.query<PagedResult<Claim>, ClaimsQuery>({
      query: (params) => ({ url: '/claims', params }),   // undefined params are dropped
      providesTags: (result) =>
        result
          ? [
              ...result.items.map(({ claimId }) => ({ type: 'Claim' as const, id: claimId })),
              { type: 'Claim' as const, id: 'LIST' },
            ]
          : [{ type: 'Claim' as const, id: 'LIST' }],
    }),

    getClaim: build.query<Claim, number>({
      query: (id) => `/claims/${id}`,
      providesTags: (_result, _error, id) => [{ type: 'Claim', id }],
    }),

    getHospitals: build.query<Hospital[], void>({
      query: () => '/hospitals',
      providesTags: ['Hospital'],
      keepUnusedDataFor: 3600,                   // reference data: keep for an hour
    }),

    createClaim: build.mutation<Claim, CreateClaimRequest>({
      query: (body) => ({ url: '/claims', method: 'POST', body }),
      invalidatesTags: [{ type: 'Claim', id: 'LIST' }],
    }),

    approveClaim: build.mutation<Claim, ApproveClaimRequest>({
      query: ({ id, approvedAmount }) => ({
        url: `/claims/${id}/approve`,
        method: 'POST',
        body: { approvedAmount },
      }),
      invalidatesTags: (_result, _error, { id }) => [{ type: 'Claim', id }, { type: 'Claim', id: 'LIST' }],
    }),

    rejectClaim: build.mutation<Claim, number>({
      query: (id) => ({ url: `/claims/${id}/reject`, method: 'POST' }),
      invalidatesTags: (_result, _error, id) => [{ type: 'Claim', id }, { type: 'Claim', id: 'LIST' }],
    }),

    deleteClaim: build.mutation<void, number>({
      query: (id) => ({ url: `/claims/${id}`, method: 'DELETE' }),
      invalidatesTags: (_result, _error, id) => [{ type: 'Claim', id }, { type: 'Claim', id: 'LIST' }],
    }),
  }),
});

export const {
  useGetClaimsQuery,
  useGetClaimQuery,
  useGetHospitalsQuery,
  useLazyGetClaimsQuery,
  useCreateClaimMutation,
  useApproveClaimMutation,
  useRejectClaimMutation,
  useDeleteClaimMutation,
} = claimsApi;
```

Notes:

- `build.query<ResultType, ArgType>` and `build.mutation<ResultType, ArgType>`; use `void` for no argument.
- `query` returns a URL string or a `FetchArgs` object (`url`, `method`, `body`, `params`, `headers`). `body` objects are JSON-serialised automatically.
- `fetchBaseQuery` is a thin wrapper over `fetch`. It returns `{ data }` or `{ error: { status, data } }`; it never throws. You can use Axios instead with a custom `baseQuery`, but most teams keep `fetchBaseQuery`.
- `import type { RootState }` from `store.ts` is type-only, so there is no runtime circular import.

## 3. Adding the API to the Store

```ts
// src/app/store.ts
import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import authReducer from '../features/auth/authSlice';
import claimsUiReducer from '../features/claims/claimsSlice';
import { claimsApi } from '../features/claims/claimsApi';

export const store = configureStore({
  reducer: {
    auth: authReducer,
    claimsUi: claimsUiReducer,
    [claimsApi.reducerPath]: claimsApi.reducer,       // the cache
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(claimsApi.middleware),   // subscriptions, expiry, polling, invalidation
});

setupListeners(store.dispatch);                        // enables refetchOnFocus / refetchOnReconnect

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
```

With RTK Query handling server data, the hand-written `claims` data slice and `fetchClaims`/`approveClaim` thunks from the previous page can be **deleted**. `claimsSlice.ts` goes back to holding only the `claimsUi` client state (filters, selected claim, page). Forgetting the middleware is a common bug: queries load once but never refetch or expire (RTK 2 logs a warning in development).

## 4. Using the Generated Hooks

**List page**

```tsx
// src/features/claims/ClaimsList.tsx
import { useAppSelector } from '../../app/hooks';
import { useGetClaimsQuery } from './claimsApi';
import { selectFilters, selectPage } from './claimsSlice';
import { getErrorMessage } from '../../lib/rtkErrors';

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export function ClaimsList() {
  const filters = useAppSelector(selectFilters);
  const page = useAppSelector(selectPage);

  const { data, error, isLoading, isFetching, isError, refetch } = useGetClaimsQuery({
    status: filters.status === 'All' ? undefined : filters.status,
    hospitalId: filters.hospitalId ?? undefined,
    page,
    pageSize: 10,
  });

  if (isLoading) return <p>Loading claims...</p>;                 // first load, no data yet
  if (isError) return <p role="alert">{getErrorMessage(error)} <button onClick={refetch}>Retry</button></p>;

  return (
    <div style={{ opacity: isFetching ? 0.6 : 1 }}>              {/* background refetch: keep old rows */}
      <table>
        <tbody>
          {data?.items.map((c) => (
            <tr key={c.claimId}>
              <td>{c.claimId}</td><td>{c.patientName}</td><td>{c.hospitalName}</td>
              <td>{inr.format(c.amount)}</td><td>{c.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>{data?.totalCount} claims, page {data?.page} of {data?.totalPages}</p>
    </div>
  );
}
```

The argument object is compared by **value** (serialised), so creating a new object each render is fine: it maps to the same cache entry.

**Mutation**

```tsx
// src/features/claims/ApproveButton.tsx
import { toast } from 'sonner';
import { useApproveClaimMutation } from './claimsApi';
import { getErrorMessage } from '../../lib/rtkErrors';

export function ApproveButton({ id, approvedAmount }: { id: number; approvedAmount: number }) {
  const [approveClaim, { isLoading }] = useApproveClaimMutation();

  async function onClick() {
    try {
      const claim = await approveClaim({ id, approvedAmount }).unwrap();
      toast.success(`Claim ${claim.claimId} approved`);
    } catch (err) {
      toast.error(getErrorMessage(err));        // e.g. "Claim 1002 is Approved; only Pending claims can be approved."
    }
  }

  return <button disabled={isLoading} onClick={onClick}>{isLoading ? 'Approving...' : 'Approve'}</button>;
}
```

**Error helper (ProblemDetails aware)**

```ts
// src/lib/rtkErrors.ts
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';

export function isFetchBaseQueryError(e: unknown): e is FetchBaseQueryError {
  return typeof e === 'object' && e !== null && 'status' in e;
}

export function getErrorMessage(e: unknown): string {
  if (isFetchBaseQueryError(e)) {
    if (typeof e.status === 'number') {
      const pd = e.data as { title?: string; detail?: string } | undefined;
      return pd?.detail ?? pd?.title ?? `HTTP ${e.status}`;
    }
    return 'error' in e ? e.error : 'Network error';      // FETCH_ERROR, PARSING_ERROR, TIMEOUT_ERROR
  }
  return (e as SerializedError | undefined)?.message ?? 'Unknown error';
}
```

## 5. Query Flags Explained

| Flag | True when |
| --- | --- |
| `isUninitialized` | Query has not started (e.g. skipped) |
| `isLoading` | First request in flight and **no data yet** |
| `isFetching` | Any request in flight, including background refetches |
| `isSuccess` | Has data from a successful request |
| `isError` | Last request failed |
| `data` | Latest successful data for the **last** argument used by this hook (kept while a new argument loads) |
| `currentData` | Data for the **current** argument only (`undefined` while a new argument loads) |
| `refetch()` | Force a refetch of this entry |

Use `isLoading` for full-page spinners and `isFetching` for subtle "updating" indicators. When paging, `data` keeps page 1 visible while page 2 loads (no flicker); use `currentData` if showing stale rows would be misleading.

Mutation result: `[trigger, { isLoading, isSuccess, isError, data, error, reset }]`.

## 6. Cache Lifetime

```mermaid
stateDiagram-v2
    [*] --> Fetching: first component subscribes
    Fetching --> Cached: response stored
    Cached --> Cached: more components subscribe (no new request)
    Cached --> Fetching: invalidated / refetch / arg change
    Cached --> Unused: last subscriber unmounts
    Unused --> Cached: resubscribed within keepUnusedDataFor
    Unused --> [*]: keepUnusedDataFor (60s) passes, entry removed
```

- Two components calling `useGetClaimQuery(1002)` at the same time cause **one** request.
- Navigating away and back within 60 seconds shows cached data instantly (no request unless you ask for one).
- `refetchOnMountOrArgChange: true` (or a number of seconds) forces a refresh when a component mounts if data is older than that.

## 7. Tags: Automatic Refetching After Mutations

`providesTags` labels what a query contains; `invalidatesTags` labels what a mutation makes stale. When a mutation succeeds, every cached query with a matching tag and at least one subscriber refetches.

| Endpoint | Tags | Effect |
| --- | --- | --- |
| `getClaims(...)` | provides `Claim:1001..`, `Claim:LIST` | Every list page carries the IDs it shows plus `LIST` |
| `getClaim(1002)` | provides `Claim:1002` | |
| `createClaim` | invalidates `Claim:LIST` | All list pages refetch; detail pages do not |
| `approveClaim({id:1002})` | invalidates `Claim:1002`, `Claim:LIST` | Detail 1002 refetches; lists refetch (status filter results change, e.g. 1002 leaves the Pending list) |
| `deleteClaim(1002)` | invalidates `Claim:1002`, `Claim:LIST` | |

`'LIST'` is just a convention: a fake ID meaning "the collection". Invalidating only `{ type: 'Claim', id }` would refetch lists that **contain** that claim, which is not enough when a create adds a new row or a status change moves a row between filtered lists.

You can also invalidate from anywhere: `dispatch(claimsApi.util.invalidateTags([{ type: 'Claim', id: 'LIST' }]))`, and wipe the cache on logout: `dispatch(claimsApi.util.resetApiState())`.

## 8. Polling and Refetch on Focus / Reconnect

```tsx
// Dashboard tile: pending claims, refreshed every 30 seconds while visible
const { data } = useGetClaimsQuery(
  { status: 'Pending', page: 1, pageSize: 5 },
  {
    pollingInterval: 30_000,
    skipPollingIfUnfocused: true,      // RTK 2: pause polling in background tabs
    refetchOnFocus: true,              // needs setupListeners(store.dispatch)
    refetchOnReconnect: true,
  },
);
```

These options can be set per hook, per endpoint or globally in `createApi`.

## 9. Conditional Fetching: `skip` and `skipToken`

```tsx
// src/features/claims/ClaimDetails.tsx
import { useParams } from 'react-router';
import { skipToken } from '@reduxjs/toolkit/query/react';
import { useGetClaimQuery } from './claimsApi';
import { useAppSelector } from '../../app/hooks';
import { selectHasRole } from '../auth/authSlice';
import { ApproveButton } from './ApproveButton';

export function ClaimDetails() {
  const { claimId } = useParams();
  const id = Number(claimId);
  const canApprove = useAppSelector((s) => selectHasRole(s, 'ClaimsOfficer'));

  // skipToken: do not run the query, and the arg type stays `number` (no undefined)
  const { data: claim, isLoading } = useGetClaimQuery(Number.isInteger(id) ? id : skipToken);

  if (isLoading) return <p>Loading...</p>;
  if (!claim) return <p>Claim not found</p>;

  return (
    <article>
      <h2>Claim {claim.claimId}: {claim.patientName}</h2>
      <p>{claim.hospitalName}, {claim.claimDate}, status {claim.status}</p>
      {canApprove && claim.status === 'Pending' && <ApproveButton id={claim.claimId} approvedAmount={claim.amount} />}
    </article>
  );
}
```

The older form is `useGetClaimQuery(id, { skip: !id })`, which still needs a dummy `id` value for typing. `skipToken` is preferred in TypeScript.

**Lazy queries** run only when you call the trigger: `const [trigger, result] = useLazyGetClaimsQuery(); trigger({ page: 1, pageSize: 10 });` (useful for "Search" buttons).

**`selectFromResult`** picks part of the result so the component re-renders only when that part changes:

```tsx
const { claim } = useGetClaimsQuery(query, {
  selectFromResult: ({ data }) => ({ claim: data?.items.find((c) => c.claimId === 1002) }),
});
```

## 10. Optimistic Updates for Approve

Tag invalidation waits for the server round trip. For a snappier UI, update the cache **immediately** and roll back if the request fails. `onQueryStarted` runs when the mutation starts; `updateQueryData` applies an Immer recipe to a cache entry and returns a patch you can `undo()`.

```ts
// inside endpoints in claimsApi.ts (replaces the earlier approveClaim)
approveClaim: build.mutation<Claim, ApproveClaimRequest>({
  query: ({ id, approvedAmount }) => ({ url: `/claims/${id}/approve`, method: 'POST', body: { approvedAmount } }),
  async onQueryStarted({ id, approvedAmount }, { dispatch, getState, queryFulfilled }) {
    const patches = [];

    // 1. Detail cache entry for this claim (no-op if not cached)
    patches.push(
      dispatch(claimsApi.util.updateQueryData('getClaim', id, (draft) => {
        draft.status = 'Approved';
        draft.approvedAmount = approvedAmount;
      })),
    );

    // 2. Every cached list page (each filter/page combination) that contains it
    for (const args of claimsApi.util.selectCachedArgsForQuery(getState(), 'getClaims')) {
      patches.push(
        dispatch(claimsApi.util.updateQueryData('getClaims', args, (draft) => {
          const c = draft.items.find((x) => x.claimId === id);
          if (c) { c.status = 'Approved'; c.approvedAmount = approvedAmount; }
        })),
      );
    }

    try {
      const { data: saved } = await queryFulfilled;               // server copy
      dispatch(claimsApi.util.upsertQueryData('getClaim', id, saved));   // "pessimistic" correction
    } catch {
      patches.forEach((p) => p.undo());                           // roll back on 409/403/network error
    }
  },
  invalidatesTags: (_r, _e, { id }) => [{ type: 'Claim', id: 'LIST' }],   // lists re-sync in the background
}),
```

```mermaid
sequenceDiagram
    participant UI
    participant Cache as RTK Query cache
    participant API as ClaimsApi
    UI->>Cache: approveClaim({id:1002, approvedAmount:100000})
    Cache->>Cache: patch: 1002 -> Approved (UI updates instantly)
    Cache->>API: POST /api/claims/1002/approve
    alt 200 OK
        API-->>Cache: updated claim, keep patch, refetch LIST
    else 409 / error
        API-->>Cache: ProblemDetails, patch.undo()
    end
```

Optimistic updates suit actions that almost always succeed. For approve with validation rules (409 when already approved), keep the toast in the component so the user sees why the change was undone. `selectCachedArgsForQuery` is available in recent RTK versions (1.9+/2.x); older code used `selectInvalidatedBy` to find affected entries.

## 11. Transforming Responses and Errors

```ts
getClaims: build.query<PagedResult<Claim>, ClaimsQuery>({
  query: (params) => ({ url: '/claims', params }),
  transformResponse: (res: PagedResult<Claim>) => ({
    ...res,
    items: res.items.map((c) => ({ ...c, patientName: c.patientName.trim() })),
  }),
  transformErrorResponse: (err) => err.data as ProblemDetails,   // components receive ProblemDetails directly
}),
```

Keep the cached shape close to the API shape. Derived values (totals by status, formatted amounts) are better in selectors or components.

## 12. Re-Authentication `baseQuery` (Preview)

When the access token expires, the API returns `401`. Wrap `fetchBaseQuery` to refresh once and retry. The full flow (refresh token storage, mutex for concurrent 401s, logout on failure) is on the Authentication & Authorization page.

```ts
import { fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import { loggedOut, tokenRefreshed } from '../auth/authSlice';

const rawBaseQuery = fetchBaseQuery({ baseUrl: `${import.meta.env.VITE_API_URL}/api`, prepareHeaders: /* as above */ });

const baseQueryWithReauth: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (args, api, extra) => {
  let result = await rawBaseQuery(args, api, extra);
  if (result.error?.status === 401) {
    const refreshToken = (api.getState() as RootState).auth.refreshToken;
    const refresh = await rawBaseQuery({ url: '/auth/refresh', method: 'POST', body: { refreshToken } }, api, extra);
    if (refresh.data) {
      api.dispatch(tokenRefreshed(refresh.data as { accessToken: string; refreshToken: string }));
      result = await rawBaseQuery(args, api, extra);      // retry original request
    } else {
      api.dispatch(loggedOut());
    }
  }
  return result;
};

// createApi({ baseQuery: baseQueryWithReauth, ... })
```

(The refresh endpoint path depends on your API; the Web API section's JWT page defines it.)

## 13. Code Splitting with `injectEndpoints`

One `createApi` per base URL is the rule. In large apps, define a base API with no endpoints and let each feature inject its own, so code for rarely used screens loads only when needed.

```ts
// src/app/baseApi.ts
export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Claim', 'Hospital'],
  endpoints: () => ({}),
});

// src/features/hospitals/hospitalsApi.ts (loaded lazily with the admin screens)
export const hospitalsApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getHospitals: build.query<Hospital[], void>({ query: () => '/hospitals', providesTags: ['Hospital'] }),
  }),
});
export const { useGetHospitalsQuery } = hospitalsApi;
```

The store registers `baseApi.reducer` and `baseApi.middleware` once; injected endpoints share the same cache and tags. For the Claims Portal, one `claimsApi` file is small enough; split when the file grows.

## 14. RTK Query vs createAsyncThunk vs TanStack Query

| Aspect | createAsyncThunk + slice | RTK Query | TanStack Query v5 |
| --- | --- | --- | --- |
| Purpose | General async logic | Server-state cache inside Redux | Server-state cache, no Redux |
| Caching / dedupe | Write it yourself | Built in, keyed by endpoint + arg | Built in, keyed by `queryKey` |
| Invalidation | Manual re-dispatch | Tags (`providesTags`/`invalidatesTags`) | `queryClient.invalidateQueries({ queryKey })` |
| Loading flags | Manual `status` | `isLoading`, `isFetching` | `isPending`, `isFetching` |
| Optimistic updates | Manual | `updateQueryData` + `undo()` | `setQueryData` / `onMutate` rollback |
| Polling, focus refetch | Manual | Options | Options (focus refetch on by default) |
| Infinite scroll | Manual | `build.infiniteQuery` (RTK 2.6+) | `useInfiniteQuery` (mature) |
| DevTools | Redux DevTools | Redux DevTools (cache visible in state) | TanStack Query DevTools |
| Definition style | Imperative per call | Centralised API definition | Per-hook `queryFn` |
| Best when | Workflows, uploads, orchestration | App already uses Redux | App without Redux, or mostly server data |

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- RTK Query generates hooks, a cache and refetch logic from endpoint definitions in `createApi`.
- Add both `api.reducer` (under `reducerPath`) and `api.middleware` to the store; call `setupListeners` for focus/reconnect.
- Queries are cached per endpoint + serialised argument and shared by all subscribers; unused entries expire after `keepUnusedDataFor` (60 s).
- `isLoading` is the first load; `isFetching` is any request.
- Tags connect queries and mutations; use `{ type: 'Claim', id }` for items and `'LIST'` for collections.
- Use `skipToken` for conditional queries; `useLazy...Query` for on-demand calls.
- Optimistic updates: `onQueryStarted` + `updateQueryData`, `undo()` on failure.
- Put the JWT in `prepareHeaders`; handle 401 refresh in a wrapping `baseQuery`.
- One API slice per base URL; split with `injectEndpoints`.

**Cheat sheet**

```ts
export const claimsApi = createApi({
  reducerPath: 'claimsApi',
  baseQuery: fetchBaseQuery({ baseUrl: `${import.meta.env.VITE_API_URL}/api`,
    prepareHeaders: (h, { getState }) => { const t = (getState() as RootState).auth.token; if (t) h.set('Authorization', `Bearer ${t}`); return h; } }),
  tagTypes: ['Claim'],
  endpoints: (b) => ({
    getClaims: b.query<PagedResult<Claim>, ClaimsQuery>({ query: (params) => ({ url: '/claims', params }),
      providesTags: (r) => [...(r?.items.map((c) => ({ type: 'Claim' as const, id: c.claimId })) ?? []), { type: 'Claim', id: 'LIST' }] }),
    approveClaim: b.mutation<Claim, { id: number; approvedAmount: number }>({
      query: ({ id, approvedAmount }) => ({ url: `/claims/${id}/approve`, method: 'POST', body: { approvedAmount } }),
      invalidatesTags: (_r, _e, { id }) => [{ type: 'Claim', id }, { type: 'Claim', id: 'LIST' }] }),
  }),
});
// store: reducer { [claimsApi.reducerPath]: claimsApi.reducer }, middleware gdm().concat(claimsApi.middleware); setupListeners(store.dispatch)

const { data, isLoading, isFetching, error } = useGetClaimsQuery(query, { pollingInterval: 30_000 });
const { data: claim } = useGetClaimQuery(id ?? skipToken);
const [approve, { isLoading: saving }] = useApproveClaimMutation();
await approve({ id, approvedAmount }).unwrap();
dispatch(claimsApi.util.updateQueryData('getClaim', id, (d) => { d.status = 'Approved'; }));   // returns patch with undo()
dispatch(claimsApi.util.resetApiState());                                                         // on logout
```

**Checklist**

- [ ] Define `claimsApi` with `fetchBaseQuery`, `baseUrl` from `VITE_API_URL` and `prepareHeaders`
- [ ] Write query and mutation endpoints for all Claims API routes
- [ ] Register reducer + middleware and call `setupListeners`
- [ ] Render loading, background-fetching and error states correctly
- [ ] Use `providesTags` / `invalidatesTags` with item IDs and `'LIST'`
- [ ] Use `skipToken` for a route param that may be missing
- [ ] Add polling to a dashboard widget
- [ ] Implement an optimistic approve with rollback
- [ ] Explain when you would still use `createAsyncThunk`

**Interview questions (short answers)**

1. **What is RTK Query?** A data fetching and caching tool built into Redux Toolkit that generates hooks and cache logic from endpoint definitions.
2. **Query vs mutation?** Queries read and are cached; mutations change server data and are not cached.
3. **Why add the API middleware?** It manages subscriptions, cache expiry, polling, refetching and tag invalidation.
4. **`isLoading` vs `isFetching`?** `isLoading` is the first fetch with no data; `isFetching` is true for any in-flight request including refetches.
5. **How does RTK Query cache entries?** By endpoint name plus serialised argument; components with the same argument share one entry.
6. **What is `keepUnusedDataFor`?** Seconds to keep an entry after its last subscriber unmounts (default 60).
7. **How do tags work?** Queries declare tags with `providesTags`; mutations declare `invalidatesTags`; matching subscribed queries refetch.
8. **Why use a `'LIST'` tag?** So creating or changing items refetches collection queries even when the item was not in them.
9. **How do you skip a query?** Pass `skipToken` as the argument (or `{ skip: true }`).
10. **How do you add the JWT to requests?** In `fetchBaseQuery`'s `prepareHeaders`, reading the token from `getState()`.
11. **How do you do an optimistic update?** In `onQueryStarted`, call `updateQueryData` to patch the cache, await `queryFulfilled` and call `undo()` on failure.
12. **What does `unwrap()` do on a mutation?** Returns a promise that resolves with data or throws the error, for try/catch in components.
13. **How do you handle 401 refresh?** Wrap `fetchBaseQuery` in a custom `baseQuery` that refreshes the token and retries once.
14. **What is `injectEndpoints`?** Adding endpoints to an existing API slice from another file, for code splitting.
15. **RTK Query or TanStack Query?** RTK Query if the app already uses Redux; TanStack Query if it does not or needs its richer feature set.
