# State Management Choices

How to decide where each piece of state lives: the categories of state, what each tool is for (React state, Context, Redux Toolkit, RTK Query, TanStack Query, Zustand, Jotai, URL params), a decision table, the recommended stack for the Claims Portal, migrating from classic Redux, and the trade-offs interviewers ask about.

## 1. Categories of State

The most useful question is not "which library?" but "what **kind** of state is this?". Each kind has a natural home.

| Category | Examples in Claims Portal | Owned by | Natural home |
| --- | --- | --- | --- |
| **Local UI state** | Is the approve dialog open, hovered row, input value before submit | One component | `useState` / `useReducer` |
| **Global client state** | Logged-in user, roles, token, sidebar collapsed, selected claim across panels | The browser, many components | Redux slice, Zustand, Jotai, Context |
| **Server / cache state** | Claims list, claim 1002, hospitals | The API (the browser has a **copy**) | RTK Query, TanStack Query |
| **URL state** | Status filter, page, sort, current claim ID in `/claims/1002` | The address bar | React Router params and search params |
| **Form state** | New claim form values, validation errors, dirty/touched | The form while editing | React Hook Form (+ Zod) |

```mermaid
flowchart TD
    Q1{"Does the data come from the server?"} -- yes --> SQ["Server cache: RTK Query / TanStack Query"]
    Q1 -- no --> Q2{"Should it survive reload / be shareable as a link?"}
    Q2 -- yes --> URL["URL: path + search params"]
    Q2 -- no --> Q3{"Is it form input being edited?"}
    Q3 -- yes --> FORM["React Hook Form"]
    Q3 -- no --> Q4{"Used by one component or a small subtree?"}
    Q4 -- yes --> LOCAL["useState / useReducer (lift up if needed)"]
    Q4 -- no --> Q5{"Changes rarely (theme, locale)?"}
    Q5 -- yes --> CTX["Context"]
    Q5 -- no --> GLOBAL["Redux Toolkit slice or Zustand store"]
```

The biggest mistake in older React apps was treating **server state** as global client state: copying API responses into Redux and writing loading flags, caching and refetching by hand. Once server state moves to a query library, the remaining global client state is usually small.

## 2. `useState` and `useReducer`

The default. Start here and move state outward only when needed.

```tsx
function ApproveDialog({ claim }: { claim: Claim }) {
  const [open, setOpen] = useState(false);
  const [approvedAmount, setApprovedAmount] = useState(claim.amount);
  // ...
}
```

- `useState` for independent values; `useReducer` when several values change together by named events (a mini Redux inside one component; see the useReducer page).
- Lift state to the closest common parent when siblings need it.
- Costs nothing: no dependency, no setup, easy to delete.

## 3. Context

Context is a **dependency injection** mechanism, not a state manager: it passes a value down the tree without props. Combined with `useState`/`useReducer` it can share state, but every consumer re-renders when the value changes, and there are no selectors.

```tsx
const ThemeContext = createContext<'light' | 'dark'>('light');
// In React 19 the context itself can be used as a provider: <ThemeContext value="dark">...</ThemeContext>
```

| Good for | Poor for |
| --- | --- |
| Theme, locale, current user object that rarely changes | Values that change often (every keystroke, every API response) |
| Injecting services (api client, feature flags) | Large objects read partially by many components |
| Compound components (Tabs, Accordion) | Server data caching |

C# comparison: Context is like constructor injection of a scoped service; it gives access, not change tracking.

## 4. Redux Toolkit

Global client state with a strict, traceable update model (see Introduction to Redux and Redux Toolkit Basics).

```ts
// src/features/claims/claimsSlice.ts (claimsUi slice, abbreviated)
statusFilterChanged(state, action: PayloadAction<StatusFilter>) { state.filters.status = action.payload; state.page = 1; }
```

- Strengths: predictable event-based updates, middleware and listeners, excellent DevTools (action log, time travel), conventions that scale to big teams, RTK Query in the same box.
- Weaknesses: more concepts (store, slices, actions, selectors, middleware), more files, some ceremony for small apps.

## 5. RTK Query

Server-state cache built into RTK (see the RTK Query page). If the app already has a Redux store, it is the natural choice: one DevTools view for client and server state, tags for invalidation, auth headers from the `auth` slice.

```tsx
const { data, isLoading } = useGetClaimsQuery({ status: 'Pending', page: 1, pageSize: 10 });
const [approveClaim] = useApproveClaimMutation();
```

## 6. TanStack Query v5

The most widely used server-state library, independent of Redux. Queries are identified by a `queryKey` array; data is "fresh" for `staleTime` and garbage-collected after `gcTime` (formerly `cacheTime`).

```tsx
// src/main.tsx
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: 1 } },
});

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <RouterProvider router={router} />
    <ReactQueryDevtools />
  </QueryClientProvider>,
);
```

```ts
// src/features/claims/claimsQueries.ts (the same getClaims / approveClaim as on the RTK Query page)
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/apiClient';
import type { Claim, ClaimsQuery, PagedResult } from './types';

export const claimKeys = {
  all: ['claims'] as const,
  list: (q: ClaimsQuery) => ['claims', 'list', q] as const,
  detail: (id: number) => ['claims', 'detail', id] as const,
};

export function useClaims(query: ClaimsQuery) {
  return useQuery({
    queryKey: claimKeys.list(query),
    queryFn: ({ signal }) =>
      api.get<PagedResult<Claim>>('/api/claims', { params: query, signal }).then((r) => r.data),
    placeholderData: keepPreviousData,          // keep page 1 visible while page 2 loads
  });
}

export function useApproveClaim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, approvedAmount }: { id: number; approvedAmount: number }) =>
      api.post<Claim>(`/api/claims/${id}/approve`, { approvedAmount }).then((r) => r.data),
    onSuccess: (claim) => {
      queryClient.setQueryData(claimKeys.detail(claim.claimId), claim);          // update detail cache
      return queryClient.invalidateQueries({ queryKey: claimKeys.all });         // refetch all claim lists
    },
  });
}
```

```tsx
function PendingClaims() {
  const { data, isPending, isError, error, isFetching } = useClaims({ status: 'Pending', page: 1, pageSize: 10 });
  const approve = useApproveClaim();

  if (isPending) return <p>Loading...</p>;
  if (isError) return <p role="alert">{error.message}</p>;

  return (
    <ul>
      {data.items.map((c) => (
        <li key={c.claimId}>
          {c.claimId} {c.patientName}
          <button
            disabled={approve.isPending}
            onClick={() => approve.mutate({ id: c.claimId, approvedAmount: c.amount })}
          >
            Approve
          </button>
        </li>
      ))}
      {isFetching && <li>Refreshing...</li>}
    </ul>
  );
}
```

| RTK Query | TanStack Query v5 |
| --- | --- |
| `providesTags` / `invalidatesTags` | `invalidateQueries({ queryKey: ['claims'] })` (prefix match) |
| `isLoading` | `isPending` (v5 rename: no data yet) |
| `keepUnusedDataFor` | `gcTime` (default 5 min) |
| Data refetched only when invalidated / options say so | Data "stale" after `staleTime` (default 0); refetches on mount, window focus, reconnect |
| `updateQueryData` | `setQueryData` |
| Endpoints declared centrally in `createApi` | Hooks written per feature; key factories by convention |

## 7. Zustand v5

A tiny store library: a hook created with `create`, no provider, no actions or reducers required. Components subscribe with a selector.

```ts
// src/features/claims/useFiltersStore.ts
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StatusFilter } from './claimsSlice';

interface FiltersState {
  status: StatusFilter;
  hospitalId: number | null;
  search: string;
  page: number;
  setStatus: (status: StatusFilter) => void;
  setSearch: (search: string) => void;
  setPage: (page: number) => void;
  reset: () => void;
}

const initial = { status: 'All' as StatusFilter, hospitalId: null, search: '', page: 1 };

export const useFiltersStore = create<FiltersState>()(
  persist(
    (set) => ({
      ...initial,
      setStatus: (status) => set({ status, page: 1 }),     // shallow merge, immutable
      setSearch: (search) => set({ search, page: 1 }),
      setPage: (page) => set({ page }),
      reset: () => set(initial),
    }),
    { name: 'claims-filters' },                              // localStorage key
  ),
);
```

```tsx
import { useShallow } from 'zustand/react/shallow';

function StatusFilterSelect() {
  const status = useFiltersStore((s) => s.status);           // re-renders only when status changes
  const setStatus = useFiltersStore((s) => s.setStatus);
  return <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>{/* ... */}</select>;
}

// Selecting several fields as an object: wrap with useShallow (v5 needs a stable result)
const { status, page } = useFiltersStore(useShallow((s) => ({ status: s.status, page: s.page })));
```

Notes: Zustand v5 dropped React 17 and older, uses `useSyncExternalStore`, and selectors returning new objects must use `useShallow` (otherwise you get infinite re-render warnings). It works with Redux DevTools via the `devtools` middleware.

## 8. Jotai (Briefly)

Atomic state: many small atoms instead of one store. Components subscribe to exactly the atoms they read; derived atoms compute from others (like a spreadsheet).

```ts
import { atom, useAtom, useAtomValue } from 'jotai';

export const statusFilterAtom = atom<StatusFilter>('All');
export const pageAtom = atom(1);
export const queryAtom = atom((get) => ({ status: get(statusFilterAtom), page: get(pageAtom), pageSize: 10 }));  // derived

const [status, setStatus] = useAtom(statusFilterAtom);
const query = useAtomValue(queryAtom);
```

Good for fine-grained, interdependent UI state (editors, dashboards with many widgets). Less structure than Redux; a smaller ecosystem.

## 9. URL State with Search Params

Filters, sort and page in the URL give shareable links, working back/forward buttons and state that survives reload, for free.

```tsx
// /claims?status=Pending&page=2
import { useSearchParams } from 'react-router';
import { useGetClaimsQuery } from './claimsApi';
import type { ClaimStatus } from './types';

export function ClaimsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const status = (searchParams.get('status') as ClaimStatus | null) ?? undefined;
  const page = Number(searchParams.get('page') ?? '1');

  const { data } = useGetClaimsQuery({ status, page, pageSize: 10 });

  function changeStatus(next: string) {
    setSearchParams((prev) => {
      if (next === 'All') prev.delete('status'); else prev.set('status', next);
      prev.set('page', '1');
      return prev;
    });
  }
  // ...render filter bar + table
}
```

Rule of thumb: if a user would want to bookmark or share it, put it in the URL. Do not duplicate URL state into Redux; read it from the URL.

## 10. The Big Decision Table

| Tool | Best for | Avoid for | Boilerplate | DevTools | Approx. size (min+gz) |
| --- | --- | --- | --- | --- | --- |
| `useState` / `useReducer` | Local UI state | Data many distant components need | None | React DevTools | 0 |
| Context | Rarely changing values, DI | Frequently changing or large state | Low | React DevTools | 0 |
| Redux Toolkit | Complex global client state, large teams, audit trail of changes | Small apps, server cache by hand | Medium | Excellent (time travel) | ~13 KB + React-Redux ~5 KB |
| RTK Query | Server state when Redux is present | Apps with no other Redux use (consider TanStack) | Low-medium | Redux DevTools | ~+10 KB on top of RTK |
| TanStack Query v5 | Server state in any app | Client-only state | Low | Query DevTools | ~12-13 KB |
| Zustand v5 | Simple global client state | Teams wanting strict conventions | Very low | Via Redux DevTools middleware | ~1 KB |
| Jotai | Fine-grained, derived UI state | Big apps needing a central event log | Very low | Jotai DevTools | ~3-4 KB |
| URL search params | Filters, sort, page, tabs | Secrets, large or private data | Low | Address bar | 0 (router) |
| React Hook Form + Zod | Form values and validation | Data outside forms | Low | RHF DevTools | ~10 KB + Zod |

Sizes are rough and change between versions; check bundlephobia or your bundle analyser before quoting numbers.

## 11. Recommended Stack for the Claims Portal

| State | Tool | Why |
| --- | --- | --- |
| Claims, claim details, hospitals | **RTK Query** (`claimsApi.ts`) | Caching, tag invalidation after approve/reject, optimistic approve, JWT from `auth` state |
| User, token, roles | **Redux slice** (`authSlice.ts`) | Read by many components, by `prepareHeaders` and by route guards; listener clears cache on logout |
| Selected claim, panel layout, page size preference | **Redux slice** (`claimsUi`) | Shared across list/detail panels; visible in DevTools |
| Status filter, page, sort | **URL search params** (option) or `claimsUi` | URL makes filtered views shareable; the series used `claimsUi` to teach slices, both are valid |
| Approve dialog open, hover, local inputs | `useState` | Local only |
| New/edit claim forms | **React Hook Form + Zod** | Validation, dirty tracking, no global re-renders |
| Theme | Context | Rarely changes |

Why this stack: the team is building a line-of-business app with roles, workflows and a .NET API. Redux Toolkit gives one consistent pattern and strong tooling, and RTK Query removes almost all hand-written fetching code. The Redux part stays small because server data lives in the cache, not in slices.

**Equally valid alternative:** TanStack Query for server state + Zustand for the small amount of global client state (auth, UI prefs). Fewer concepts and a smaller bundle; you lose the single Redux DevTools timeline and Redux's conventions. Choose one stack per app and be consistent; do not mix RTK Query and TanStack Query for the same API.

## 12. Migrating from Classic Redux to Redux Toolkit

Migration can be incremental; old and new code work in the same store.

1. **Replace store setup.** Swap `createStore` + `applyMiddleware` + DevTools compose for `configureStore({ reducer: { ...existingReducers } })`. Existing reducers and thunks keep working.
2. **Convert one reducer at a time to `createSlice`.** Keep the same action type strings if other code depends on them (use `extraReducers` with the old constants during transition), or update callers to the generated action creators.
3. **Replace `connect` with hooks** in components you touch: `useAppSelector` and `useAppDispatch`. `connect` still works, so there is no need for a big-bang rewrite.
4. **Fix mutations and non-serialisable values** reported by the new dev checks.
5. **Move data fetching to RTK Query.** Replace hand-written `FETCH_X_REQUEST/SUCCESS/FAILURE` reducers endpoint by endpoint, then delete the old slices.
6. **Replace sagas/custom middleware** with the listener middleware where it simplifies things.
7. **Add TypeScript types** via `RootState`, `AppDispatch` and typed hooks.

```ts
// Before
const store = createStore(rootReducer, composeWithDevTools(applyMiddleware(thunk, logger)));
// After (step 1 only)
const store = configureStore({ reducer: rootReducer, middleware: (gdm) => gdm().concat(logger) });
```

## 13. Interview-Style Trade-offs

| Trade-off | Redux Toolkit | Zustand | TanStack Query | Context |
| --- | --- | --- | --- | --- |
| **Boilerplate** | Moderate (much less than classic Redux) | Minimal | Minimal | Minimal, but grows with reducers/memoisation |
| **DevTools** | Best in class: action log, diff, time travel | Basic via middleware | Dedicated cache inspector | React DevTools only |
| **Ecosystem** | Huge, long-lived, many patterns documented | Growing, simple middleware set | Huge for server state | Built into React |
| **Learning curve** | Highest (actions, reducers, middleware, selectors) | Lowest | Medium (staleness, keys, invalidation) | Low |
| **Bundle size** | Largest of the group | Tiny | Medium | Zero |
| **Re-render control** | Selectors + memoisation | Selectors + `useShallow` | Per-query subscriptions | All consumers re-render |
| **Structure for big teams** | Strong conventions | Up to the team | Strong for server data | None |
| **Testing** | Pure reducers, easy | Stores are plain hooks/functions | Use MSW and a fresh `QueryClient` | Render with provider |

Typical interview framing: "Redux is not dead; its role changed. Server state moved to query libraries, so Redux now holds the genuinely global client state, and RTK made it much less verbose."

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Classify state first: local UI, global client, server cache, URL, form.
- Server data is a cache of the API; use RTK Query or TanStack Query, not hand-written slices.
- Context is for passing values (DI), not for high-frequency shared state.
- Redux Toolkit suits complex global client state and teams that value conventions and DevTools.
- Zustand and Jotai are lightweight alternatives for global client state.
- Shareable view state (filters, page, sort) belongs in the URL.
- Forms belong in React Hook Form.
- Pick one server-state library per app and stay consistent.
- Migrate classic Redux incrementally: `configureStore`, then slices, hooks, RTK Query.

**Cheat sheet**

```tsx
// Local
const [open, setOpen] = useState(false);

// Redux Toolkit (global client)
const filters = useAppSelector(selectFilters); dispatch(statusFilterChanged('Pending'));

// RTK Query (server)
const { data } = useGetClaimsQuery(query); const [approve] = useApproveClaimMutation();

// TanStack Query v5 (server)
useQuery({ queryKey: ['claims', 'list', q], queryFn: ({ signal }) => fetchClaims(q, signal) });
useMutation({ mutationFn: approve, onSuccess: () => qc.invalidateQueries({ queryKey: ['claims'] }) });

// Zustand v5 (global client)
const useFiltersStore = create<FiltersState>()((set) => ({ status: 'All', setStatus: (status) => set({ status }) }));
const status = useFiltersStore((s) => s.status);

// Jotai
const statusAtom = atom<StatusFilter>('All'); const [status, setStatus] = useAtom(statusAtom);

// URL
const [sp, setSp] = useSearchParams(); const page = Number(sp.get('page') ?? '1');
```

**Checklist**

- [ ] Classify every piece of state in a screen into the five categories
- [ ] Explain why server state should not live in hand-written Redux slices
- [ ] Explain when Context is enough and when it is not
- [ ] Write `getClaims` with TanStack Query `useQuery` and approve with `useMutation` + `invalidateQueries`
- [ ] Write a Zustand store with selectors and `useShallow`
- [ ] Move filters into URL search params
- [ ] Justify the Claims Portal stack and name an alternative
- [ ] Describe the steps to migrate classic Redux to RTK

**Interview questions (short answers)**

1. **What categories of state exist in a React app?** Local UI, global client, server/cache, URL and form state.
2. **Why treat server state differently?** It is owned by the server and can go stale; it needs caching, refetching and invalidation, which query libraries provide.
3. **Is Context a state management tool?** No, it is a way to pass values down the tree; combined with `useState` it shares state but without selectors or tooling.
4. **When would you choose Redux Toolkit?** For complex, frequently updated global client state, large teams, and when DevTools and conventions matter.
5. **Redux vs Zustand?** Both hold global client state; Redux has stricter structure, middleware and richer DevTools, Zustand is smaller and simpler.
6. **RTK Query vs TanStack Query?** Similar capabilities; RTK Query integrates with an existing Redux store, TanStack Query is standalone with a richer feature set.
7. **What does `invalidateQueries` do?** Marks matching queries (by key prefix) stale and refetches active ones.
8. **What is `staleTime` in TanStack Query?** How long data counts as fresh; while fresh, it is served from cache without refetching.
9. **Why use `useShallow` in Zustand v5?** To compare object selector results by fields; otherwise a new object each render causes extra renders or loops.
10. **When should state live in the URL?** When users should share, bookmark, reload or navigate back to it: filters, page, sort, tabs.
11. **Where should form state live?** In a form library such as React Hook Form, not in global stores.
12. **Is Redux dead?** No; its main job shifted to global client state, while server state moved to query libraries such as RTK Query.
13. **How do you migrate from classic Redux?** Incrementally: `configureStore`, then `createSlice` per reducer, hooks instead of `connect`, then RTK Query for fetching.
14. **What is Jotai's model?** Atomic state: small independent atoms and derived atoms; components subscribe to exactly the atoms they use.
15. **Biggest anti-pattern you have seen?** Copying API responses into global state with hand-written loading flags and no cache invalidation, causing stale and inconsistent data.
