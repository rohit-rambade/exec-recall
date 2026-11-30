# React & Redux Interview Questions & Practice

A revision bank for React and Redux interviews: short concept answers across the whole section, coding exercises with TypeScript solutions based on the Claims Portal, output and bug-spotting snippets, and a final checklist.

## 1. Concept Questions

**JavaScript and TypeScript basics**

1. **What is a closure and why does it matter in React?** A function that remembers variables from the scope where it was created. Every render creates new closures, so event handlers and effects see the props and state of the render they were created in (the cause of stale closures).
2. **`==` vs `===`?** `===` compares without type coercion; always use it.
3. **What do spread and destructuring give you in React?** Immutable updates (`{ ...claim, status: 'Approved' }`, `[...items, x]`) and concise props (`function Badge({ status })`).
4. **`map`, `filter`, `reduce` in React?** `map` renders lists, `filter` derives subsets, `reduce` computes totals; all return new values without mutating.
5. **What is optional chaining / nullish coalescing?** `a?.b` stops at `null`/`undefined`; `x ?? y` falls back only for `null`/`undefined` (unlike `||`, which also treats `0` and `''` as missing).
6. **`type` vs `interface` in TypeScript?** Both describe object shapes; interfaces can be merged and extended, types can express unions, intersections and mapped types. Teams usually pick one for props consistently.
7. **How do you type component props and children?** `function Card({ title, children }: { title: string; children: React.ReactNode })`; event handlers as `(e: React.ChangeEvent<HTMLInputElement>) => void`.
8. **What is a discriminated union and where is it useful?** A union with a common literal field (`{ status: 'loading' } | { status: 'success'; data: Claim[] }`); TypeScript narrows on it, ideal for request states and reducer actions.

**JSX, components, props and state**

9. **What is JSX?** Syntax that compiles to `jsx()` calls (formerly `React.createElement`) producing React elements: plain objects describing UI.
10. **Why must component names start with a capital letter?** Lowercase tags are treated as DOM elements (`div`); capitalised ones as components.
11. **Props vs state?** Props are inputs passed by the parent and read-only; state is data owned by the component that changes over time and triggers re-renders.
12. **What triggers a re-render?** A state change (`setState`, dispatch), a parent re-render, or a context value change the component consumes.
13. **What is "lifting state up"?** Moving shared state to the closest common parent and passing it down with callbacks.
14. **Controlled vs uncontrolled inputs?** Controlled: value driven by React state with `onChange`. Uncontrolled: DOM keeps the value, read via ref or `FormData` (React Hook Form uses mostly uncontrolled inputs for performance).
15. **Why must state be updated immutably?** React compares references (`Object.is`); mutating the same object means React may skip the re-render and memoisation breaks.
16. **When should you use the functional updater `setCount(c => c + 1)`?** When the new state depends on the previous one, especially with multiple updates in one event or inside async code.
17. **What is batching?** React 18+ groups multiple state updates (in events, promises, timeouts) into one render.
18. **What are fragments?** `<>...</>` groups children without adding a DOM node; use `<Fragment key>` in lists.
19. **What is prop drilling and how do you avoid it?** Passing props through components that don't use them; fix with composition (children), context, or a store.

**Hooks**

20. **What are the rules of hooks?** Call hooks only at the top level of components or custom hooks, never in conditions, loops or after early returns, so React can match them by call order.
21. **`useState` initial value computed expensively?** Use lazy initialisation: `useState(() => readFromStorage())`.
22. **What does `useEffect` do?** Synchronises a component with something outside React (network, subscriptions, timers, DOM APIs) after render.
23. **Explain the dependency array.** No array: runs after every render. `[]`: after mount (and cleanup on unmount). `[a, b]`: when `a` or `b` change by `Object.is`.
24. **What is the cleanup function for?** Undo the effect (unsubscribe, clear timers, abort fetches) before re-running and on unmount.
25. **Why do effects run twice in development?** `StrictMode` mounts, unmounts and remounts components to reveal missing cleanups; it does not happen in production.
26. **When do you not need an effect?** Deriving data from props/state (compute during render), handling user events (do it in the handler), resetting state on prop change (use a `key`).
27. **`useRef` uses?** Holding DOM nodes (focus, measure) and mutable values that persist across renders without causing re-renders (timer ids, previous values).
28. **`useMemo` vs `useCallback`?** `useMemo` caches a computed value; `useCallback` caches a function reference. Both recompute when dependencies change.
29. **When is memoisation worth it?** Expensive calculations, or stable references passed to `memo` children or used as effect dependencies. With React Compiler most manual memoisation becomes unnecessary.
30. **What does `React.memo` do?** Skips re-rendering a component when its props are shallowly equal to the previous props.
31. **`useReducer` vs `useState`?** `useReducer` suits complex state with several related transitions handled by one pure reducer; `useState` suits independent simple values.
32. **What is `useContext` and its main drawback?** Reads the nearest Provider's value; every consumer re-renders when the value changes, so it suits low-frequency data (theme, current user).
33. **What makes a custom hook?** A function starting with `use` that calls other hooks to share stateful logic (not state itself) between components.
34. **What is `useId` for?** Generating unique, SSR-safe ids to link labels, hints and errors.
35. **`useLayoutEffect` vs `useEffect`?** Layout effects run synchronously after DOM mutation before paint (for measuring); normal effects run after paint.

**Rendering, keys and reconciliation**

36. **What is the virtual DOM / reconciliation?** React renders a new element tree, diffs it with the previous one and applies the minimal DOM changes.
37. **Why are keys needed in lists?** They identify items across renders so React can keep state and DOM for the right item when the list reorders, inserts or deletes.
38. **Why is the array index a bad key?** When items are reordered or removed, state and inputs stick to the wrong rows; use a stable id like `claimId`.
39. **How do you reset a component's state?** Change its `key`; React unmounts the old instance and mounts a fresh one.
40. **Render phase vs commit phase?** Render calls components to compute the tree (must be pure); commit applies DOM changes and runs effects.

**Routing and forms**

41. **How does React Router 7 data mode work?** `createBrowserRouter` defines nested routes with elements, loaders, actions and error elements, rendered by `<RouterProvider>`; layouts render children via `<Outlet/>`.
42. **`useNavigate`, `useParams`, `useSearchParams`?** Programmatic navigation, reading `:claimId` route params, and reading/writing the query string.
43. **How do you protect routes?** A layout route that checks auth and renders `<Outlet/>` or `<Navigate to="/login" replace state={{ from }} />`.
44. **Why React Hook Form + Zod?** RHF minimises re-renders with uncontrolled inputs and handles form state; Zod defines a schema once for validation and TypeScript types (`z.infer`).

**Redux core, Redux Toolkit and thunks**

45. **What are Redux's three principles?** Single source of truth (one store), state is read-only (change via actions), changes are made by pure reducers.
46. **Describe the Redux data flow.** UI dispatches an action → middleware → reducer computes new state → store notifies subscribers → `useSelector` components re-render if their selected value changed.
47. **What is a reducer and its rules?** `(state, action) => newState`; pure, no side effects, no mutation of the input (RTK's Immer lets you write "mutating" code safely), no async.
48. **What does `createSlice` generate?** Action creators, action types and a reducer from one object of case reducers, using Immer.
49. **What does `configureStore` add over `createStore`?** Combined reducers, thunk middleware, Redux DevTools, and dev checks for mutations and non-serialisable values.
50. **Why typed hooks (`useAppDispatch`, `useAppSelector`)?** They carry `AppDispatch` and `RootState` types so components don't repeat type annotations; created with `.withTypes<>()`.
51. **What is middleware?** A function wrapping `dispatch` to intercept actions for logging, async logic, API calls or analytics.
52. **What is a thunk?** A function dispatched instead of an action; it receives `dispatch` and `getState` and can run async code.
53. **What does `createAsyncThunk` do?** Wraps an async function and dispatches `pending`, `fulfilled` and `rejected` actions handled in `extraReducers`; `rejectWithValue` returns typed error payloads.
54. **What is `createEntityAdapter`?** Helpers to store collections normalised as `{ ids, entities }` with CRUD reducers and memoised selectors.
55. **What is `createListenerMiddleware` for?** Running side effects in response to actions or state changes (persisting, auto-dismissing toasts), a lighter alternative to sagas.
56. **What belongs in Redux and what doesn't?** Global client state shared widely (auth, preferences, UI flags). Server data belongs in RTK Query or TanStack Query; form and local UI state stay local.

**RTK Query, selectors and memoisation**

57. **What is RTK Query?** Redux Toolkit's data fetching and caching layer: define endpoints with `createApi`, get generated hooks with loading/error state, caching, deduping and invalidation.
58. **How does RTK Query caching work?** Each endpoint + serialised args is a cache entry shared by subscribers; it is removed `keepUnusedDataFor` seconds (default 60) after the last subscriber unmounts.
59. **Explain `providesTags` and `invalidatesTags`.** Queries label their data with tags; mutations invalidate tags, and any active query providing those tags refetches.
60. **`isLoading` vs `isFetching`?** `isLoading`: first fetch with no data yet. `isFetching`: any request in flight, including refetches.
61. **How do you do an optimistic update in RTK Query?** In `onQueryStarted`, `dispatch(api.util.updateQueryData(...))`, then `patch.undo()` if `queryFulfilled` rejects.
62. **What does `.unwrap()` do?** Returns a promise that resolves with the payload or throws the error, so you can `try/catch` a mutation.
63. **What is `createSelector` and why use it?** Reselect's memoised selector: recomputes only when inputs change and returns the same reference otherwise, preventing unnecessary re-renders.
64. **Why can `useSelector(s => s.claims.filter(...))` hurt performance?** It returns a new array every time, so the component re-renders on every store update; memoise with `createSelector`.
65. **RTK Query vs TanStack Query?** Both cache server state; RTK Query integrates with the Redux store and DevTools, TanStack Query is store-independent with a richer standalone feature set. Pick one per app.

**Performance**

66. **How do you find performance problems?** React DevTools Profiler, "Highlight updates", Chrome Performance panel, and Web Vitals; measure before optimising.
67. **What is code splitting?** Loading parts of the bundle on demand with `React.lazy`/`import()` or route `lazy`, reducing initial JS.
68. **How do you render long lists efficiently?** Pagination or virtualisation (`@tanstack/react-virtual`), stable keys, and memoised rows.
69. **What is the React Compiler?** A build-time tool that automatically memoises components and values, reducing the need for `memo`, `useMemo` and `useCallback`.
70. **What do `useTransition` and `useDeferredValue` do?** Mark updates as non-urgent so typing stays responsive while expensive renders happen in the background.

**React 19, errors, SSR and RSC**

71. **Name key React 19 features.** Actions with `useActionState`, `useFormStatus`, `useOptimistic`, the `use()` API, `ref` as a regular prop, document metadata tags, and stable React Compiler support.
72. **What does `use()` do?** Reads a promise (suspending until it resolves) or a context; unlike hooks it can be called conditionally.
73. **What is an error boundary?** A class component (or `react-error-boundary`) that catches render errors in its subtree and shows a fallback; it does not catch errors in event handlers or async code.
74. **What is Suspense?** A boundary that shows a fallback while children wait for code (`lazy`) or data (`use`, suspense-enabled libraries).
75. **What are React Server Components?** Components that run only on the server, can await data directly and ship no JS; interactive parts opt in with `'use client'`.
76. **CSR vs SSR vs SSG?** Rendered in the browser, on the server per request, or at build time.

**Testing, accessibility and security**

77. **How do you test React components?** Vitest + React Testing Library: render, query by role/label, interact with `userEvent`, assert on the DOM; mock the network with MSW.
78. **`getBy` vs `queryBy` vs `findBy`?** Throws when missing; returns null; waits asynchronously.
79. **How do you make a form accessible?** Labels on every input, errors linked with `aria-describedby`, `aria-invalid`, focus on the first error, native elements.
80. **Is React vulnerable to XSS?** JSX escapes values, but `dangerouslySetInnerHTML`, `javascript:` URLs and untrusted third-party scripts can introduce XSS; sanitise with DOMPurify.
81. **Where should JWTs be stored?** Ideally the access token in memory and the refresh token in an `httpOnly`, `Secure` cookie; `localStorage` is simpler but readable by injected scripts.
82. **Are environment variables in a Vite app secret?** No; `VITE_*` values are compiled into the public bundle.

## 2. Coding Exercises

### 1. Counter with useReducer

**Task:** A counter with increment, decrement, reset and a configurable step, using `useReducer` and typed actions.

```tsx
import { useReducer } from 'react';

type State = { count: number; step: number };
type Action =
  | { type: 'increment' }
  | { type: 'decrement' }
  | { type: 'reset' }
  | { type: 'setStep'; step: number };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'increment': return { ...state, count: state.count + state.step };
    case 'decrement': return { ...state, count: state.count - state.step };
    case 'reset':     return { ...state, count: 0 };
    case 'setStep':   return { ...state, step: action.step };
  }
}

export function Counter() {
  const [state, dispatch] = useReducer(reducer, { count: 0, step: 1 });
  return (
    <div>
      <p aria-live="polite">Count: {state.count}</p>
      <label>Step <input type="number" value={state.step}
        onChange={e => dispatch({ type: 'setStep', step: e.target.valueAsNumber || 1 })} /></label>
      <button onClick={() => dispatch({ type: 'decrement' })}>-</button>
      <button onClick={() => dispatch({ type: 'increment' })}>+</button>
      <button onClick={() => dispatch({ type: 'reset' })}>Reset</button>
    </div>
  );
}
```

**Explanation:** the discriminated union makes `action.step` available only on `setStep`, and the exhaustive `switch` means TypeScript errors if a new action type is not handled. The reducer is pure and testable in isolation, the same idea as a Redux slice.

### 2. Debounced Search Hook

**Task:** `useDebounce(value, delay)` and use it to search claims by patient name without calling the API on every keystroke.

```tsx
import { useEffect, useState } from 'react';

export function useDebounce<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);          // cancel if value changes before delay
  }, [value, delay]);
  return debounced;
}

export function PatientSearch() {
  const [term, setTerm] = useState('');
  const debounced = useDebounce(term.trim(), 400);
  const { data } = useGetClaimsQuery(
    { page: 1, pageSize: 10, patientName: debounced } as ClaimsQuery,
    { skip: debounced.length < 2 },
  );
  return (
    <>
      <label htmlFor="q">Patient name</label>
      <input id="q" value={term} onChange={e => setTerm(e.target.value)} />
      <ul>{data?.items.map(c => <li key={c.claimId}>{c.claimId} {c.patientName}</li>)}</ul>
    </>
  );
}
```

**Explanation:** each keystroke resets the timer through the effect cleanup, so the debounced value only updates after the user pauses. `skip` avoids queries for very short terms. (Assumes the API accepts a `patientName` filter.)

### 3. Todo List with a Redux Toolkit Slice

**Task:** A todos slice with add, toggle and remove, plus a component using typed hooks.

```ts
// todosSlice.ts
import { createSlice, nanoid, type PayloadAction } from '@reduxjs/toolkit';

export interface Todo { id: string; text: string; done: boolean; }

const todosSlice = createSlice({
  name: 'todos',
  initialState: [] as Todo[],
  reducers: {
    todoAdded: {
      reducer: (state, action: PayloadAction<Todo>) => { state.push(action.payload); },  // Immer
      prepare: (text: string) => ({ payload: { id: nanoid(), text, done: false } }),
    },
    todoToggled: (state, action: PayloadAction<string>) => {
      const todo = state.find(t => t.id === action.payload);
      if (todo) todo.done = !todo.done;
    },
    todoRemoved: (state, action: PayloadAction<string>) => state.filter(t => t.id !== action.payload),
  },
});

export const { todoAdded, todoToggled, todoRemoved } = todosSlice.actions;
export default todosSlice.reducer;
```

```tsx
// TodoList.tsx
export function TodoList() {
  const todos = useAppSelector(s => s.todos);
  const dispatch = useAppDispatch();
  const [text, setText] = useState('');

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim()) dispatch(todoAdded(text.trim()));
    setText('');
  };

  return (
    <form onSubmit={add}>
      <label htmlFor="todo">New task</label>
      <input id="todo" value={text} onChange={e => setText(e.target.value)} />
      <button>Add</button>
      <ul>
        {todos.map(t => (
          <li key={t.id}>
            <label><input type="checkbox" checked={t.done} onChange={() => dispatch(todoToggled(t.id))} /> {t.text}</label>
            <button type="button" onClick={() => dispatch(todoRemoved(t.id))} aria-label={`Remove ${t.text}`}>×</button>
          </li>
        ))}
      </ul>
    </form>
  );
}
```

**Explanation:** `prepare` generates the id outside the reducer so the reducer stays pure. Case reducers either mutate the Immer draft or return a new value, never both.

### 4. Fetch with Cancellation

**Task:** Load a claim by id with `fetch`, cancelling the request when the id changes or the component unmounts.

```tsx
import { useEffect, useState } from 'react';
import type { Claim } from './types';

export function useClaim(claimId: number) {
  const [state, setState] = useState<{ data?: Claim; error?: string; loading: boolean }>({ loading: true });

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true });

    fetch(`${import.meta.env.VITE_API_URL}/api/claims/${claimId}`, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error((await res.json()).detail ?? `HTTP ${res.status}`);
        return res.json() as Promise<Claim>;
      })
      .then(data => setState({ data, loading: false }))
      .catch(err => {
        if (err.name !== 'AbortError') setState({ error: err.message, loading: false });
      });

    return () => controller.abort();        // cancels the in-flight request
  }, [claimId]);

  return state;
}
```

**Explanation:** without aborting, a slow response for claim 1001 could arrive after the response for 1002 and overwrite it (a race condition). `AbortController` is the same idea as a `CancellationToken` in .NET. In real apps, RTK Query or TanStack Query handle this for you.

### 5. Pagination Component

**Task:** A reusable, accessible pagination control.

```tsx
interface PaginationProps { page: number; totalPages: number; totalCount: number; onPageChange: (page: number) => void; }

export function Pagination({ page, totalPages, totalCount, onPageChange }: PaginationProps) {
  if (totalPages <= 1) return <p>{totalCount} claims</p>;

  const pages = Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter(p => p === 1 || p === totalPages || Math.abs(p - page) <= 1);   // 1 … 4 5 6 … 20

  return (
    <nav aria-label="Pagination" className="flex items-center gap-1">
      <button disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</button>
      {pages.map((p, i) => (
        <span key={p}>
          {i > 0 && p - pages[i - 1] > 1 && <span aria-hidden="true">…</span>}
          <button aria-current={p === page ? 'page' : undefined} onClick={() => onPageChange(p)}>{p}</button>
        </span>
      ))}
      <button disabled={page === totalPages} onClick={() => onPageChange(page + 1)}>Next</button>
    </nav>
  );
}
```

**Explanation:** the component is stateless; the parent (or the URL, as in the Claims List) owns the page. `aria-current="page"` announces the current page and the `nav` landmark is labelled.

### 6. useLocalStorage Hook

**Task:** A typed hook that works like `useState` but persists to `localStorage`.

```ts
import { useEffect, useState } from 'react';

export function useLocalStorage<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored !== null ? (JSON.parse(stored) as T) : initialValue;
    } catch {
      return initialValue;                   // private mode, corrupt JSON
    }
  });

  useEffect(() => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* quota or blocked */ }
  }, [key, value]);

  return [value, setValue] as const;
}

// usage
const [pageSize, setPageSize] = useLocalStorage('claims.pageSize', 10);
```

**Explanation:** lazy initialisation reads storage once, not on every render. `as const` returns a tuple type like `useState`. Wrap storage access in try/catch because it can throw.

### 7. Fix a Stale-Closure Bug

**Task:** This auto-refresh counter always shows 1. Fix it.

```tsx
// Buggy
function RefreshTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds(seconds + 1), 1000);   // seconds is always 0 here
    return () => clearInterval(id);
  }, []);
  return <p>Last refresh {seconds}s ago</p>;
}
```

```tsx
// Fixed
function RefreshTimer() {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSeconds(s => s + 1), 1000);     // functional update
    return () => clearInterval(id);
  }, []);
  return <p>Last refresh {seconds}s ago</p>;
}
```

**Explanation:** the interval callback closed over `seconds` from the first render (0), so it kept setting 1. The functional updater receives the latest state. Alternatives: add `seconds` to dependencies (recreates the interval each second) or keep the latest value in a ref. The `react-hooks/exhaustive-deps` lint rule flags the original.

### 8. Fix an Infinite useEffect Loop

**Task:** This component hammers the API. Find and fix the loop.

```tsx
// Buggy
function HospitalClaims({ hospitalId }: { hospitalId: number }) {
  const [claims, setClaims] = useState<Claim[]>([]);
  const filters = { hospitalId, status: 'Pending' };           // new object every render

  useEffect(() => {
    api.getClaims(filters).then(r => setClaims(r.items));       // setState -> re-render -> new filters -> effect again
  }, [filters]);

  return <ClaimsTable claims={claims} />;
}
```

```tsx
// Fixed: depend on primitives
function HospitalClaims({ hospitalId }: { hospitalId: number }) {
  const [claims, setClaims] = useState<Claim[]>([]);

  useEffect(() => {
    let ignore = false;
    api.getClaims({ hospitalId, status: 'Pending' }).then(r => { if (!ignore) setClaims(r.items); });
    return () => { ignore = true; };
  }, [hospitalId]);

  return <ClaimsTable claims={claims} />;
}

// Better: let RTK Query own it
const { data } = useGetClaimsQuery({ hospitalId, status: 'Pending', page: 1, pageSize: 20 });
```

**Explanation:** objects and arrays created during render are new references each time, so `Object.is` sees a change on every render. Build them inside the effect, depend on primitive values, or `useMemo` them. The `ignore` flag prevents setting state from an outdated response.

### 9. Memoise an Expensive List

**Task:** The claims table re-sorts 10,000 rows whenever an unrelated "dark mode" toggle changes. Fix it.

```tsx
import { memo, useMemo, useState } from 'react';

const ClaimRow = memo(function ClaimRow({ claim }: { claim: Claim }) {
  return <tr><td>{claim.claimId}</td><td>{claim.patientName}</td><td>{formatInr(claim.amount)}</td></tr>;
});

export function BigClaimsTable({ claims }: { claims: Claim[] }) {
  const [sortBy, setSortBy] = useState<'amount' | 'claimDate'>('amount');
  const [dark, setDark] = useState(false);

  const sorted = useMemo(
    () => [...claims].sort((a, b) =>
      sortBy === 'amount' ? b.amount - a.amount : b.claimDate.localeCompare(a.claimDate)),
    [claims, sortBy],                       // not recomputed when `dark` changes
  );

  return (
    <div className={dark ? 'bg-slate-900 text-white' : ''}>
      <button onClick={() => setDark(d => !d)}>Toggle theme</button>
      <button onClick={() => setSortBy(s => (s === 'amount' ? 'claimDate' : 'amount'))}>Sort by {sortBy}</button>
      <table><tbody>{sorted.map(c => <ClaimRow key={c.claimId} claim={c} />)}</tbody></table>
    </div>
  );
}
```

**Explanation:** `useMemo` caches the sorted copy (note `[...claims]`: `sort` mutates), and `memo` lets unchanged rows skip rendering. For 10,000 rows, pagination or virtualisation matters more than memoisation. With React Compiler enabled, much of this is done automatically.

### 10. Optimistic Update with RTK Query

**Task:** Make rejecting a claim update the details page instantly and roll back on failure.

```ts
rejectClaim: build.mutation<Claim, { claimId: number; reason?: string }>({
  query: ({ claimId, reason }) => ({ url: `/api/claims/${claimId}/reject`, method: 'POST', body: { reason } }),
  async onQueryStarted({ claimId }, { dispatch, queryFulfilled }) {
    const patch = dispatch(
      claimsApi.util.updateQueryData('getClaim', claimId, draft => {
        draft.status = 'Rejected';
        draft.approvedAmount = 0;
      }),
    );
    try {
      await queryFulfilled;
    } catch {
      patch.undo();
    }
  },
  invalidatesTags: (_r, _e, { claimId }) => [{ type: 'Claim', id: claimId }, { type: 'Claim', id: 'LIST' }],
}),
```

**Explanation:** `updateQueryData` applies an Immer patch to the cached `getClaim(claimId)` entry and returns an object with `undo()`. If the request fails, the inverse patch restores the old value. Invalidation afterwards syncs lists with the server. A *pessimistic* alternative updates the cache only after `queryFulfilled` resolves.

### 11. Protected Route

**Task:** Protect `/claims/new` so only signed-in `ClaimsOfficer` or `Admin` users can open it, and return users to where they were after login.

```tsx
import { Navigate, Outlet, useLocation } from 'react-router';

export function ProtectedRoute({ roles }: { roles?: Role[] }) {
  const user = useAppSelector(s => s.auth.user);
  const location = useLocation();

  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  if (roles && !user.roles.some(r => roles.includes(r))) return <Navigate to="/forbidden" replace />;
  return <Outlet />;
}

// router.tsx
createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <ProtectedRoute />,
    children: [
      { path: '/claims', element: <ClaimsList /> },
      { element: <ProtectedRoute roles={['ClaimsOfficer', 'Admin']} />, children: [{ path: '/claims/new', element: <NewClaimPage /> }] },
    ],
  },
]);

// LoginPage after success:
navigate((location.state as { from?: string } | null)?.from ?? '/', { replace: true });
```

**Explanation:** pathless layout routes act as guards for every child. `replace` keeps the login page out of history so Back doesn't loop. The API must still enforce roles; this is UX.

### 12. Form with Zod Validation

**Task:** An approve form: approved amount required, positive, not more than the claimed amount; optional remarks up to 200 characters.

```tsx
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const makeSchema = (claimed: number) => z.object({
  approvedAmount: z.number({ message: 'Enter an amount' })
    .positive('Must be greater than 0')
    .max(claimed, `Cannot exceed ${claimed.toLocaleString('en-IN')}`),
  remarks: z.string().max(200, 'Max 200 characters').optional(),
});
type ApproveValues = z.infer<ReturnType<typeof makeSchema>>;

export function ApproveForm({ claim, onApprove }: { claim: Claim; onApprove: (v: ApproveValues) => Promise<void> }) {
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<ApproveValues>({
    resolver: zodResolver(makeSchema(claim.amount)),
    defaultValues: { approvedAmount: claim.amount },
  });

  return (
    <form onSubmit={handleSubmit(onApprove)} noValidate>
      <label htmlFor="approvedAmount">Approved amount</label>
      <input id="approvedAmount" type="number" aria-invalid={!!errors.approvedAmount}
        aria-describedby="amt-err" {...register('approvedAmount', { valueAsNumber: true })} />
      <p id="amt-err">{errors.approvedAmount?.message}</p>

      <label htmlFor="remarks">Remarks</label>
      <textarea id="remarks" {...register('remarks')} />
      <p>{errors.remarks?.message}</p>

      <button disabled={isSubmitting}>Approve</button>
    </form>
  );
}
```

**Explanation:** the schema factory captures the claimed amount; `z.infer` keeps form values typed from the same schema; `valueAsNumber` converts input strings so Zod's number checks work.

### 13. Selector with createSelector

**Task:** Write a memoised selector for pending claims over 50,000 from an entity-adapter slice.

```ts
import { createSelector } from '@reduxjs/toolkit';

const selectAllClaims = claimsAdapter.getSelectors((s: RootState) => s.claims).selectAll;

export const selectHighValuePending = createSelector(
  [selectAllClaims, (_s: RootState, min: number) => min],
  (claims, min) => claims.filter(c => c.status === 'Pending' && c.amount > min),
);

// usage
const urgent = useAppSelector(s => selectHighValuePending(s, 50000));   // 1002 (₹1,20,000)
```

**Explanation:** the output function reruns only when the claims array or `min` change; otherwise the same array reference is returned, so `useSelector` doesn't trigger re-renders.

## 3. Output & Bug-Spotting Questions

**1. What does this log after one click?**

```tsx
function Counter() {
  const [count, setCount] = useState(0);
  const handle = () => { setCount(count + 1); setCount(count + 1); console.log(count); };
  return <button onClick={handle}>{count}</button>;
}
```

**Answer:** logs `0` and the button shows `1`. Both updates use `count` from the same render (0), and state is a snapshot: `count` doesn't change until the next render. Use `setCount(c => c + 1)` twice to get 2.

**2. What renders?**

```tsx
const total = 0;
return <div>{total && <span>Total: {total}</span>}</div>;
```

**Answer:** `<div>0</div>`. `0 && x` evaluates to `0`, and React renders numbers. Use `total > 0 && ...` or a ternary.

**3. What's wrong?**

```tsx
function ClaimsTable({ claims }: { claims: Claim[] }) {
  const [rows, setRows] = useState(claims);
  return <table>{rows.map(c => <ClaimRow key={c.claimId} claim={c} />)}</table>;
}
```

**Answer:** state initialised from props ignores later prop changes, so the table never updates after a refetch. Use `claims` directly (derive, don't copy), or reset with a `key` if local editing is truly needed.

**4. Why doesn't the list re-render?**

```ts
approveLocally: (state, action: PayloadAction<number>) => {
  const claim = state.items.find(c => c.claimId === action.payload)!;
  claim.status = 'Approved';
  return state.items;            // returns a value AND mutated the draft
},
```

**Answer:** Immer throws an error ("An immer producer returned a new value *and* modified its draft"); moreover the return value would replace the whole slice state with an array. Either mutate the draft and return nothing, or return a completely new state.

**5. What's the bug?**

```tsx
{claims.map((c, index) => <ClaimRow key={index} claim={c} />)}
// ClaimRow has an <input> for remarks with local state
```

**Answer:** with index keys, deleting or re-sorting rows makes React reuse row state by position, so typed remarks appear on the wrong claim. Use `key={c.claimId}`.

**6. How many times does "effect" log in development and why?**

```tsx
useEffect(() => { console.log('effect'); return () => console.log('cleanup'); }, []);
```

**Answer:** `effect`, `cleanup`, `effect` on mount under `<StrictMode>` in development (React simulates unmount/remount). In production it logs `effect` once.

**7. What's wrong with this selector usage?**

```tsx
const { pending, approved } = useAppSelector(s => ({
  pending: s.claims.items.filter(c => c.status === 'Pending'),
  approved: s.claims.items.filter(c => c.status === 'Approved'),
}));
```

**Answer:** it returns a new object (and new arrays) on every call, so the component re-renders after every dispatched action (React-Redux also warns in development). Use separate selectors, `createSelector`, or `shallowEqual` for the object.

**8. Why does the API get called on every render?**

```tsx
const { data } = useGetClaimsQuery({ page, pageSize: 10, sortBy: undefined, from: new Date().toISOString() });
```

**Answer:** `from` changes every render (new timestamp), so the serialised cache key changes and RTK Query starts a new request each time, which re-renders and repeats. Compute volatile arguments once (`useState(() => ...)`, `useMemo`) or round them (for example to the day). Plain object args with the same values are fine because RTK Query serialises them.

**9. What happens when this component unmounts mid-request?**

```tsx
useEffect(() => {
  fetch(`/api/claims/${id}`).then(r => r.json()).then(setClaim);
}, [id]);
```

**Answer:** the request finishes and calls `setClaim` on an unmounted component (ignored in React 18+, but wasted work), and when `id` changes quickly an older response can overwrite a newer one (race condition). Use an `AbortController` or an `ignore` flag in cleanup, or RTK Query.

**10. What's the security issue?**

```tsx
<div dangerouslySetInnerHTML={{ __html: claim.remarks }} />
<a href={claim.documentUrl}>Open document</a>
```

**Answer:** unsanitised HTML from users enables XSS, and a `javascript:` URL in `documentUrl` can execute script. Render remarks as text (or sanitise with DOMPurify), and validate URLs to `https:` only.

**11. Why is the button always disabled after the first approval?**

```tsx
const [approve, { isLoading, isSuccess }] = useApproveClaimMutation();
<button disabled={isLoading || isSuccess} onClick={() => approve({ claimId, approvedAmount })}>Approve</button>
```

**Answer:** `isSuccess` stays `true` for that hook instance, even after navigating to another claim in the same mounted component. Disable on `isLoading` and on the claim's status (`claim.status !== 'Pending'`), or call `reset()` / give the component `key={claimId}`.

## 4. Checklist

- [ ] Explain closures, immutability and why state is a snapshot per render
- [ ] Type props, events, children and discriminated-union actions in TypeScript
- [ ] Explain the rules of hooks and when each hook (`useState`, `useEffect`, `useRef`, `useMemo`, `useCallback`, `useContext`, `useReducer`, `useId`) is the right tool
- [ ] Spot and fix stale closures, infinite effect loops, index keys and copied props
- [ ] Describe reconciliation, keys and how to reset state with `key`
- [ ] Build nested routes, layouts and protected routes with React Router 7
- [ ] Build a form with React Hook Form + Zod and map server errors
- [ ] Draw the Redux data flow and write a slice, thunk, entity adapter and memoised selector
- [ ] Write a `createApi` with tags, invalidation and an optimistic update
- [ ] Choose between local state, context, Redux, RTK Query and URL state
- [ ] Profile and fix a slow render; explain code splitting and React Compiler
- [ ] Explain React 19 Actions, `use()`, error boundaries and Suspense
- [ ] Compare CSR, SSR, SSG and React Server Components
- [ ] Write component tests with Testing Library and MSW, and one Playwright flow
- [ ] Apply accessibility basics (labels, focus, live regions) and security basics (XSS, token storage, public env vars)
- [ ] Build and deploy the Claims Portal with an SPA fallback and correct caching headers
