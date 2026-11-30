# Custom Hooks

Extract reusable stateful logic out of components into your own `useSomething` functions: the rules of hooks, a set of typed hooks for the Claims Portal (toggle, local storage, debounce, fetch, media query, click outside, URL-synced filters), design choices, composition and testing with `renderHook`.

## 1. What a Custom Hook Is

A **custom hook** is a plain JavaScript function whose name starts with `use` and which calls other hooks. It lets you reuse **stateful logic** (state + effects + refs), not markup.

```tsx
function useOnline(): boolean {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}
```

Key facts:

- Each component that calls a hook gets its **own independent state**. Hooks share logic, not data. To share data, use Context, Redux or a store.
- A custom hook can return anything: a value, a tuple, an object, functions.
- It is not a React feature as such; it is a convention that works because hooks compose.

| Reuse mechanism | Shares | Use for |
| --- | --- | --- |
| Component | Markup + behaviour | UI pieces |
| Custom hook | Stateful logic | Behaviour without UI |
| Utility function | Pure logic | Formatting, calculations (no hooks inside) |
| Context / store | Data | One value seen by many components |

Older patterns that hooks replaced: higher-order components (`withAuth(Component)`) and render props. You will still see them in legacy code.

**C# analogy:** a custom hook is like an extension method or a small reusable service, except it is bound to a component's lifecycle (it can hold state and subscribe/unsubscribe like `IDisposable`).

## 2. The Rules of Hooks

1. **Only call hooks at the top level** of a component or custom hook. Not inside conditions, loops, nested functions or after an early `return`.
2. **Only call hooks from React functions**: components or other custom hooks, not from plain utilities, classes or event handlers.

Why: React identifies each hook by its **call order** in the render. A conditional hook shifts the order and state ends up attached to the wrong hook.

```tsx
// WRONG
function ClaimBadge({ claim }: { claim: Claim | null }) {
  if (!claim) return null;
  const [open, setOpen] = useState(false);   // called only sometimes
  ...
}

// RIGHT: hook first, condition after
function ClaimBadge({ claim }: { claim: Claim | null }) {
  const [open, setOpen] = useState(false);
  if (!claim) return null;
  ...
}
```

The ESLint plugin `eslint-plugin-react-hooks` enforces both rules and checks effect dependency arrays (`exhaustive-deps`); the Vite React template includes it. The one exception is React 19's `use()`, which may be called conditionally.

**Naming:** the `use` prefix is required so the linter (and React Compiler) know the function follows hook rules. A function that calls no hooks should **not** be named `useX`; make it a normal function.

## 3. Extracting Logic from a Component

Start with logic tangled into a component:

```tsx
function ClaimsSearch() {
  const [text, setText] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const id = setTimeout(() => setDebounced(text), 400);
    return () => clearTimeout(id);
  }, [text]);
  // ... use debounced for filtering
}
```

Extract the part that is about "a value that settles after a delay":

```tsx
function ClaimsSearch() {
  const [text, setText] = useState('');
  const debounced = useDebounce(text, 400);
  // ...
}
```

The component now reads like a description of **what** it does. Extract when the same logic appears twice, when a component's effects obscure its purpose, or when you want to test the logic alone. Put hooks in `src/hooks/` (generic) or next to the feature (`src/features/claims/useClaimsFilters.ts`).

## 4. useToggle

```ts
// src/hooks/useToggle.ts
import { useCallback, useState } from 'react';

export function useToggle(initial = false) {
  const [on, setOn] = useState(initial);
  const toggle = useCallback(() => setOn((v) => !v), []);
  const setTrue = useCallback(() => setOn(true), []);
  const setFalse = useCallback(() => setOn(false), []);
  return [on, { toggle, setTrue, setFalse }] as const;
}
```

```tsx
const [showFilters, filters] = useToggle();
<button onClick={filters.toggle}>{showFilters ? 'Hide' : 'Show'} filters</button>
```

`as const` makes the return type a readonly **tuple** `[boolean, {...}]` instead of `(boolean | {...})[]`. Without it, destructuring loses the types.

The `useCallback` wrappers keep function identities stable for memoised children. With React Compiler enabled they are unnecessary, but harmless.

## 5. `useLocalStorage<T>`

Persist a value (for example the claims list page size or a theme) across reloads.

```ts
// src/hooks/useLocalStorage.ts
import { useCallback, useEffect, useState } from 'react';

export function useLocalStorage<T>(key: string, initialValue: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw !== null ? (JSON.parse(raw) as T) : initialValue;
    } catch {
      return initialValue;            // storage blocked or bad JSON
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* quota exceeded or private mode */ }
  }, [key, value]);

  // Keep tabs in sync: the 'storage' event fires in OTHER tabs
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === key && e.newValue !== null) setValue(JSON.parse(e.newValue) as T);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const remove = useCallback(() => {
    localStorage.removeItem(key);
    setValue(initialValue);
  }, [key, initialValue]);

  return [value, setValue, remove] as const;
}
```

```tsx
const [pageSize, setPageSize] = useLocalStorage<number>('claims.pageSize', 20);
```

Notes:

- The lazy initialiser `useState(() => ...)` reads storage only once.
- The generic `T` is inferred from `initialValue`, or passed explicitly. `JSON.parse` returns `any`, so the `as T` is a trust boundary; validate with Zod if the data matters.
- Do not store tokens here (XSS risk); see the authentication pages.
- In server rendering (Next.js) `localStorage` does not exist; guard with `typeof window !== 'undefined'`.

## 6. `useDebounce<T>` for the Claims Search Box

```ts
// src/hooks/useDebounce.ts
import { useEffect, useState } from 'react';

export function useDebounce<T>(value: T, delayMs = 400): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);       // a new keystroke cancels the pending update
  }, [value, delayMs]);
  return debounced;
}
```

```tsx
// src/features/claims/ClaimsSearch.tsx
export function ClaimsSearch({ claims }: { claims: Claim[] }) {
  const [text, setText] = useState('');
  const term = useDebounce(text.trim().toLowerCase(), 300);

  const results = useMemo(
    () => claims.filter((c) =>
      c.patientName.toLowerCase().includes(term) || c.policyNo.toLowerCase().includes(term)),
    [claims, term],
  );

  return (
    <>
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search patient or policy" />
      <p>{results.length} claims</p>
    </>
  );
}
```

Typing `sunita` quickly triggers one filter (or one API call) 300 ms after the last key, not six.

```text
s -> su -> sun -> suni -> sunit -> sunita   (keystrokes)
                                    |--300ms--> term = "sunita" -> 2 claims (1003, 1004)
```

**Debounce vs throttle:** debounce waits for a pause (search boxes); throttle runs at most once per interval (scroll, resize). React 19's `useDeferredValue` is a related tool: it defers rendering, not the value, and has no fixed delay, so it does not reduce API calls.

## 7. `useFetch<T>` with Abort, Loading and Error

A simple data-fetching hook shows effects, cleanup and generics together.

```ts
// src/hooks/useFetch.ts
import { useEffect, useState } from 'react';

type FetchState<T> =
  | { status: 'loading'; data: null; error: null }
  | { status: 'success'; data: T; error: null }
  | { status: 'error'; data: null; error: Error };

export function useFetch<T>(url: string | null) {
  const [state, setState] = useState<FetchState<T>>({ status: 'loading', data: null, error: null });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    setState({ status: 'loading', data: null, error: null });

    fetch(url, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as T;
      })
      .then((data) => setState({ status: 'success', data, error: null }))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;   // ignore cancelled
        setState({ status: 'error', data: null, error: err as Error });
      });

    return () => controller.abort();   // unmount or url change cancels the old request
  }, [url, reloadKey]);

  return { ...state, reload: () => setReloadKey((k) => k + 1) };
}
```

```tsx
const { status, data, error, reload } =
  useFetch<PagedResult<Claim>>(`${import.meta.env.VITE_API_URL}/api/claims?status=Pending`);

if (status === 'loading') return <Spinner />;
if (status === 'error') return <p role="alert">{error.message} <button onClick={reload}>Retry</button></p>;
return <ClaimsTable claims={data.items} />;
```

Because `FetchState<T>` is a discriminated union, `data` is typed as `PagedResult<Claim>` (not `null`) inside the success branch.

**Abort** solves two problems: no `setState` after unmount, and no race where a slow old response overwrites a newer one.

**But for real apps use a library.** A hand-written `useFetch` has no caching, de-duplication, background refetch, retries, pagination helpers or cache invalidation after a mutation. RTK Query or TanStack Query handle all of that (see Fetching Data from APIs and the RTK Query page). The React docs themselves recommend a framework or library for data fetching.

## 8. useMediaQuery

```ts
// src/hooks/useMediaQuery.ts
import { useSyncExternalStore } from 'react';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,   // client snapshot
    () => false,                              // server snapshot (SSR)
  );
}
```

```tsx
const isMobile = useMediaQuery('(max-width: 640px)');
return isMobile ? <ClaimCards claims={claims} /> : <ClaimsTable claims={claims} />;
```

`useSyncExternalStore` is the correct hook for subscribing to anything outside React (browser APIs, third-party stores). It avoids "tearing" in concurrent rendering. A `useState` + `useEffect` version also works but renders once with the wrong value. Prefer CSS media queries when only styling changes; use this hook when the **component tree** must differ.

## 9. useOnClickOutside

Close a dropdown or the claim actions menu when the user clicks elsewhere.

```ts
// src/hooks/useOnClickOutside.ts
import { useEffect, type RefObject } from 'react';

export function useOnClickOutside<T extends HTMLElement>(
  ref: RefObject<T | null>,
  handler: (event: MouseEvent | TouchEvent) => void,
) {
  useEffect(() => {
    const listener = (event: MouseEvent | TouchEvent) => {
      const el = ref.current;
      if (!el || el.contains(event.target as Node)) return;   // click inside: ignore
      handler(event);
    };
    document.addEventListener('mousedown', listener);
    document.addEventListener('touchstart', listener);
    return () => {
      document.removeEventListener('mousedown', listener);
      document.removeEventListener('touchstart', listener);
    };
  }, [ref, handler]);
}
```

```tsx
function ClaimActionsMenu() {
  const [open, menu] = useToggle();
  const ref = useRef<HTMLDivElement>(null);
  useOnClickOutside(ref, menu.setFalse);
  return (
    <div ref={ref}>
      <button onClick={menu.toggle} aria-expanded={open}>Actions</button>
      {open && <ul role="menu">...</ul>}
    </div>
  );
}
```

`menu.setFalse` is stable (from `useCallback`), so the effect does not re-subscribe each render. If you pass an inline arrow, the effect re-runs every render; that is correct but wasteful. A "latest ref" pattern (store `handler` in a ref) avoids it; React's experimental `useEffectEvent` targets the same problem.

## 10. useClaimsFilters: Syncing Filters with the URL

Putting filters in the URL (`/claims?status=Pending&page=2`) makes them shareable, bookmarkable and survive refresh. React Router's `useSearchParams` reads and writes the query string (full coverage in React Router).

```ts
// src/features/claims/useClaimsFilters.ts
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import type { ClaimStatus } from './types';

export interface ClaimsFilters {
  status: ClaimStatus | 'All';
  hospitalId: number | null;
  page: number;
  pageSize: number;
}

const statuses = ['All', 'Pending', 'Approved', 'Rejected', 'Settled'] as const;

export function useClaimsFilters() {
  const [params, setParams] = useSearchParams();

  const filters = useMemo<ClaimsFilters>(() => {
    const s = params.get('status');
    return {
      status: statuses.includes(s as ClaimsFilters['status']) ? (s as ClaimsFilters['status']) : 'All',
      hospitalId: params.get('hospitalId') ? Number(params.get('hospitalId')) : null,
      page: Math.max(1, Number(params.get('page') ?? 1)),
      pageSize: Number(params.get('pageSize') ?? 20),
    };
  }, [params]);

  const setFilters = useCallback(
    (patch: Partial<ClaimsFilters>) => {
      setParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === 'All' || v === undefined) next.delete(k);
          else next.set(k, String(v));
        }
        if (!('page' in patch)) next.set('page', '1');   // changing a filter resets paging
        return next;
      }, { replace: true });
    },
    [setParams],
  );

  return { filters, setFilters };
}
```

```tsx
const { filters, setFilters } = useClaimsFilters();
<select value={filters.status} onChange={(e) => setFilters({ status: e.target.value as ClaimsFilters['status'] })}>...</select>
<button onClick={() => setFilters({ page: filters.page + 1 })}>Next</button>
```

```text
URL after choosing Pending, then Next:  /claims?status=Pending&page=2
```

The URL is the **single source of truth**: no duplicated `useState`, and the back button works. `replace: true` avoids one history entry per filter change. Values from the URL are untrusted strings, so parse and validate them.

## 11. Design Choices: Naming, Tuples vs Objects, Composition

**Return a tuple** when there are one or two values the caller will usually rename (like `useState`):

```ts
const [isOpen, toggleOpen] = useToggle();
const [pageSize, setPageSize] = useLocalStorage('claims.pageSize', 20);
```

**Return an object** when there are three or more values, or callers only need some:

```ts
const { data, status, error, reload } = useFetch<Claim>(url);
```

| Guideline | Example |
| --- | --- |
| Name for the purpose, not the implementation | `useClaimsFilters`, not `useSearchParamsWrapper` |
| Accept options objects when there are many parameters | `useFetch(url, { enabled, headers })` |
| Return stable functions (`useCallback`) if consumers memoise | toggle helpers |
| Return discriminated unions for status | `status: 'loading' \| 'success' \| 'error'` |
| Keep hooks small; compose bigger ones from smaller | below |
| Do not hide important effects behind innocent names | `useClaims()` that silently POSTs is a surprise |

**Composing hooks:** hooks can call hooks, so build feature hooks from generic ones.

```ts
// src/features/claims/useClaimsSearch.ts
export function useClaimsSearch() {
  const { filters, setFilters } = useClaimsFilters();
  const [text, setText] = useState('');
  const term = useDebounce(text, 300);
  const query = new URLSearchParams({ status: filters.status === 'All' ? '' : filters.status,
                                      page: String(filters.page), search: term });
  const result = useFetch<PagedResult<Claim>>(`${import.meta.env.VITE_API_URL}/api/claims?${query}`);
  return { text, setText, filters, setFilters, ...result };
}
```

```mermaid
flowchart TD
  CS[useClaimsSearch] --> CF[useClaimsFilters]
  CS --> DB[useDebounce]
  CS --> UF[useFetch]
  CF --> SP[useSearchParams]
  UF --> E[useEffect + AbortController]
```

## 12. Testing Hooks with renderHook

React Testing Library's `renderHook` renders a hidden test component that calls your hook and exposes the latest return value in `result.current`. Wrap state changes in `act`.

```ts
// src/hooks/useToggle.test.ts
import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { useToggle } from './useToggle';
import { useDebounce } from './useDebounce';

describe('useToggle', () => {
  it('toggles', () => {
    const { result } = renderHook(() => useToggle());
    expect(result.current[0]).toBe(false);
    act(() => result.current[1].toggle());
    expect(result.current[0]).toBe(true);
  });
});

describe('useDebounce', () => {
  it('updates after the delay', () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ v }) => useDebounce(v, 300), { initialProps: { v: 'a' } });
    rerender({ v: 'ab' });
    expect(result.current).toBe('a');           // not yet
    act(() => vi.advanceTimersByTime(300));
    expect(result.current).toBe('ab');
    vi.useRealTimers();
  });
});
```

Hooks that need a router or store need a `wrapper`:

```tsx
import { MemoryRouter } from 'react-router';

const { result } = renderHook(() => useClaimsFilters(), {
  wrapper: ({ children }) => <MemoryRouter initialEntries={['/claims?status=Pending&page=3']}>{children}</MemoryRouter>,
});
expect(result.current.filters).toMatchObject({ status: 'Pending', page: 3 });
```

For `useFetch`, mock the network with MSW rather than mocking `fetch` (see the testing pages). `renderHook` lives in `@testing-library/react` (the old `@testing-library/react-hooks` package is deprecated).

## 13. Hook Libraries

Before writing a hook, check whether a well-tested one exists.

| Library | Notes |
| --- | --- |
| **usehooks-ts** | TypeScript-first: `useLocalStorage`, `useDebounceValue`, `useMediaQuery`, `useOnClickOutside`, `useToggle`, `useEventListener` |
| **@uidotdev/usehooks** | Similar collection, React 18+ |
| **react-use** | Large, older collection |
| **ahooks** | Large collection, popular in Asia |
| TanStack Query / RTK Query | Server state (replaces `useFetch`) |
| React Hook Form | Form state (`useForm`, `useFieldArray`) |

Writing the small ones yourself is still a common interview task and a good way to understand effects and cleanup.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A custom hook is a `use`-prefixed function that calls other hooks; it shares logic, not state.
- Rules: call hooks only at the top level, and only from components or other hooks; the order must be the same every render.
- Use `as const` to return typed tuples; return objects for three or more values.
- Every effect that subscribes, times out or fetches needs cleanup (remove listener, `clearTimeout`, `abort()`).
- `useSyncExternalStore` is the right primitive for browser/external subscriptions.
- `useDebounce` cuts API calls for search boxes; `useDeferredValue` defers rendering instead.
- Filters in the URL (`useSearchParams`) are shareable and survive refresh; parse and validate them.
- A hand-written `useFetch` is a learning tool; use RTK Query or TanStack Query for real server state.
- Test hooks with `renderHook`, `act`, fake timers and a `wrapper` for providers.

**Cheat sheet**

```ts
export function useToggle(init = false) {
  const [on, set] = useState(init);
  return [on, useCallback(() => set(v => !v), [])] as const;      // tuple
}

export function useDebounce<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

useEffect(() => {                                                  // fetch with abort
  const c = new AbortController();
  fetch(url, { signal: c.signal }).then(r => r.json()).then(setData).catch(() => {});
  return () => c.abort();
}, [url]);

const [params, setParams] = useSearchParams();                    // URL state
const { result } = renderHook(() => useToggle());                 // test
act(() => result.current[1]());
```

**Checklist**

- [ ] State the two rules of hooks and why order matters
- [ ] Extract a debounce effect from a component into `useDebounce<T>`
- [ ] Write `useLocalStorage<T>` with lazy init and error handling
- [ ] Write `useFetch<T>` with `AbortController` and a discriminated-union state
- [ ] Use `useSyncExternalStore` for `useMediaQuery`
- [ ] Build `useClaimsFilters` on top of `useSearchParams`
- [ ] Choose tuple vs object return and type it correctly
- [ ] Test a hook with `renderHook`, `act` and fake timers
- [ ] Explain why a server-state library beats a custom `useFetch`

**Interview questions (short answers)**

1. **What is a custom hook?** A function starting with `use` that calls other hooks to package reusable stateful logic.
2. **Do two components using the same custom hook share state?** No; each call has its own state. Use Context or a store to share data.
3. **What are the rules of hooks?** Call hooks only at the top level (no conditions/loops) and only from React components or custom hooks.
4. **Why must hooks be called in the same order?** React matches hook state to hooks by call order on each render.
5. **Why must custom hook names start with `use`?** So the linter and React Compiler can apply hook rules to them.
6. **Why `as const` on a returned tuple?** It keeps the element types and length; otherwise TypeScript infers a union array.
7. **Tuple or object return?** Tuple for 1–2 values callers rename; object for more values or optional use.
8. **How does `useDebounce` work?** An effect sets a timeout to copy the value; cleanup clears the timer when the value changes first.
9. **Why use `AbortController` in a fetch hook?** To cancel stale requests on unmount or input change, avoiding race conditions and wasted work.
10. **What is `useSyncExternalStore` for?** Subscribing to external stores or browser APIs safely under concurrent rendering, with an SSR snapshot.
11. **Why keep filters in the URL?** Shareable links, refresh-safe, back button works, single source of truth.
12. **How do you test a custom hook?** `renderHook` from React Testing Library, `act` for updates, a `wrapper` for providers.
13. **Why not use a custom `useFetch` in production?** No caching, dedupe, retries, invalidation or background refetch; libraries provide these.
14. **What did custom hooks replace?** Higher-order components and render props for sharing logic.
