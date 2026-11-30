# Performance Optimization

How to find and fix slow spots in the Claims Portal: measuring first with the Profiler and browser tools, understanding why components re-render, memoisation (by hand and with the React Compiler), virtualising long lists, code splitting, and keeping typing and filtering responsive with `useTransition` and `useDeferredValue`.

## 1. Measure First

Most React apps are fast enough by default. Optimise only what you have measured; memoising everything "just in case" adds complexity and can even slow things down.

| Tool | What it tells you | How |
| --- | --- | --- |
| React DevTools **Profiler** | Which components rendered, how long each took, and **why** they rendered | Profiler tab -> record -> interact -> stop. Enable "Record why each component rendered" in settings |
| React DevTools **Highlight updates** | Flashes a border around components as they re-render | Components tab -> settings (gear) -> "Highlight updates when components render" |
| Chrome **Performance** panel | Long tasks (>50 ms), scripting vs layout vs paint, main-thread blocking | Record while interacting; use CPU throttling (4x) to simulate a slow laptop |
| **Lighthouse** | Load performance score, bundle size issues, unused JS, image problems | Chrome DevTools -> Lighthouse, run against a production build |
| **Web Vitals** | Real-user metrics: LCP, INP, CLS | `web-vitals` npm package, or Chrome's Performance panel live metrics |
| `rollup-plugin-visualizer` | What is inside your bundle | Section 10 |

**Core Web Vitals**

| Metric | Measures | Good |
| --- | --- | --- |
| LCP (Largest Contentful Paint) | Load speed: when the main content appears | < 2.5 s |
| INP (Interaction to Next Paint) | Responsiveness to clicks and typing (replaced FID in 2024) | < 200 ms |
| CLS (Cumulative Layout Shift) | Visual stability: things jumping around | < 0.1 |

```ts
// src/main.tsx : report real-user metrics (send to your analytics endpoint)
import { onCLS, onINP, onLCP } from 'web-vitals';
onCLS(console.log); onINP(console.log); onLCP(console.log);
```

Always profile a **production build** (`npm run build && npm run preview`). Development mode includes extra checks and StrictMode double renders, so it is much slower and misleading.

## 2. What Causes a Re-render

A component re-renders when:

1. **Its own state changes** (`useState`, `useReducer` setter called with a new value).
2. **Its parent re-renders**: by default, all children re-render, even if their props did not change.
3. **A context it consumes changes** (`useContext(X)` where the Provider's `value` changed by reference).
4. **A subscribed external store changes**: `useAppSelector` re-renders when the selected value changes by `===` reference.

Props changing is **not** itself a trigger: props only change because the parent re-rendered.

```mermaid
flowchart TD
    A[ClaimsPage state: search text changes] --> B[ClaimsPage re-renders]
    B --> C[SearchBox re-renders]
    B --> D[ClaimsTable re-renders]
    D --> E[ClaimRow x 500 re-render]
    B --> F[Sidebar re-renders]
```

Typing one character in the search box re-renders 500 rows. That is the kind of problem worth fixing.

**Re-rendering is not the same as updating the DOM.** React renders (calls your function), diffs the result, and only touches the DOM where something changed. A re-render is wasted work only when it is expensive or very frequent.

**Cheapest fixes first (no memo needed)**

- **Move state down:** keep the search text inside `SearchBox` if only it needs it.
- **Lift content up / pass children:** a component that receives `children` does not re-render those children when its own state changes, because they were created by the parent.

```tsx
// Before: Sidebar re-renders on every scroll position change
function Layout() {
  const [scrollY, setScrollY] = useState(0);
  return <div onScroll={(e) => setScrollY(e.currentTarget.scrollTop)}><Sidebar /><Main /></div>;
}

// After: ScrollTracker owns the state; Sidebar and Main are children created by App
function ScrollTracker({ children }: { children: React.ReactNode }) {
  const [scrollY, setScrollY] = useState(0);
  return <div onScroll={(e) => setScrollY(e.currentTarget.scrollTop)}>{children}</div>;
}
// <ScrollTracker><Sidebar /><Main /></ScrollTracker>
```

## 3. `React.memo`

`memo` wraps a component so it skips re-rendering when its props are shallowly equal (`Object.is` on each prop) to last time.

```tsx
// src/features/claims/ClaimRow.tsx
import { memo } from 'react';
import type { Claim } from './types';
import { formatInr } from '../../lib/format';

interface Props { claim: Claim; onSelect: (id: number) => void; }

export const ClaimRow = memo(function ClaimRow({ claim, onSelect }: Props) {
  return (
    <tr onClick={() => onSelect(claim.claimId)}>
      <td>{claim.claimId}</td>
      <td>{claim.patientName}</td>
      <td>{claim.hospitalName}</td>
      <td>{formatInr(claim.amount)}</td>
      <td>{claim.status}</td>
    </tr>
  );
});
```

**`memo` is broken by unstable props.** If the parent passes `onSelect={(id) => navigate(...)}`, that is a new function every render, so the shallow compare fails and `memo` does nothing. Same for inline objects (`style={{...}}`) and arrays. This is what `useCallback` and `useMemo` are for.

## 4. `useMemo` and `useCallback`, Used Correctly

```tsx
// src/features/claims/ClaimsTable.tsx
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';

function ClaimsTable({ claims, status }: { claims: Claim[]; status: ClaimStatus | 'All' }) {
  const navigate = useNavigate();

  // 1. Cache an expensive calculation
  const visible = useMemo(
    () => (status === 'All' ? claims : claims.filter((c) => c.status === status))
            .toSorted((a, b) => b.amount - a.amount),
    [claims, status],
  );

  // 2. Keep a stable function identity so memo(ClaimRow) can skip
  const handleSelect = useCallback((id: number) => navigate(`/claims/${id}`), [navigate]);

  return <tbody>{visible.map((c) => <ClaimRow key={c.claimId} claim={c} onSelect={handleSelect} />)}</tbody>;
}
```

**When they help**

| Use | Helps when |
| --- | --- |
| `useMemo(fn, deps)` | The calculation is measurably expensive (filter/sort thousands of items), or the result is passed to a `memo` child or used as an effect dependency |
| `useCallback(fn, deps)` | The function is passed to a `memo` child, or is a dependency of `useEffect`/another hook |
| `memo(Component)` | The component renders often with the same props and its render is not trivial |

**When they do not help**

- Memoising cheap values (`a + b`, a small array literal used locally): the dependency compare costs about the same as recomputing.
- `useCallback` on a handler passed to a plain `<button>`: DOM elements do not care about identity.
- `useCallback` passed to a child that is **not** wrapped in `memo`: the child re-renders anyway.
- Missing or wrong dependencies: stale values. Let the `react-hooks/exhaustive-deps` ESLint rule guide you.

**C# comparison:** `useMemo` is like a `Lazy<T>` that is invalidated when its inputs change; `memo` is like overriding `Equals` so the framework can skip work.

## 5. The React Compiler

The React Compiler (released as stable 1.0 in late 2025) is a build-time tool that analyses your components and hooks and **inserts memoisation automatically**: it caches JSX, computed values and callbacks at a finer grain than you would by hand. With it, most manual `useMemo`, `useCallback` and `memo` becomes unnecessary.

**What it requires:** your code must follow the Rules of React (pure render, no mutation of props/state, hooks called unconditionally). Components it cannot prove safe are skipped, not broken.

**Enabling it in Vite**

```bash
npm install -D babel-plugin-react-compiler eslint-plugin-react-hooks
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react({
      babel: {
        plugins: ['babel-plugin-react-compiler'],   // should run first in the Babel pipeline
      },
    }),
  ],
});
```

Config details move between releases, so check react.dev's "React Compiler -> Installation" page. Things that have varied: the option for gradual adoption (`compilationMode: 'annotation'` with a `'use memo'` directive per component), the `target` option for React 17/18 (which also needs the `react-compiler-runtime` package), and whether the lint rules live in `eslint-plugin-react-compiler` or have been folded into `eslint-plugin-react-hooks` (recent versions of the hooks plugin include the compiler rules in its recommended config). If you use `@vitejs/plugin-react-swc`, the Babel option is not available in the same way; check the Vite plugin docs.

**Checking it works:** React DevTools shows a "Memo ✨" badge on compiled components.

**Opting out a component:** add the `'use no memo'` directive at the top of the function while you fix the problem.

**Should you still learn `useMemo`/`useCallback`?** Yes. Existing codebases are full of them, interviewers ask about them, and they remain an escape hatch (for example, to control an effect dependency precisely).

## 6. Keys and List Stability

Keys tell React which item is which between renders.

```tsx
// Good: stable id from the data
{claims.map((c) => <ClaimRow key={c.claimId} claim={c} onSelect={handleSelect} />)}

// Bad: index as key when the list can be sorted, filtered or inserted into
{claims.map((c, i) => <ClaimRow key={i} claim={c} onSelect={handleSelect} />)}

// Very bad: a new key every render -> every row unmounts and remounts
{claims.map((c) => <ClaimRow key={crypto.randomUUID()} claim={c} onSelect={handleSelect} />)}
```

With index keys, sorting by amount makes React think row 0 is "the same row" with new props, so any row state (an expanded section, an input value) sticks to the wrong claim, and memoised rows all re-render. Random keys destroy DOM and state every render.

**Changing a key on purpose** resets a component: `<ClaimForm key={claimId} />` gives a fresh form when you move to another claim.

## 7. Virtualising Long Claim Lists

Rendering 10,000 `<tr>` elements is slow no matter how well you memoise. **Virtualisation** renders only the rows visible in the viewport (plus a small overscan) and uses spacer height for the rest.

```bash
npm install @tanstack/react-virtual
```

```tsx
// src/features/claims/VirtualClaimsList.tsx
import { useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Claim } from './types';

export function VirtualClaimsList({ claims }: { claims: Claim[] }) {
  const parentRef = useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: claims.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 48,          // row height in px
    overscan: 10,
  });

  return (
    <div ref={parentRef} style={{ height: 600, overflow: 'auto' }}>
      <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
        {virtualizer.getVirtualItems().map((row) => {
          const claim = claims[row.index];
          return (
            <div
              key={claim.claimId}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%',
                       height: row.size, transform: `translateY(${row.start}px)` }}
            >
              {claim.claimId} | {claim.patientName} | {claim.status}
            </div>
          );
        })}
      </div>
    </div>
  );
}
```

```text
10,000 claims, viewport 600px / 48px rows -> about 13 visible + 20 overscan = ~33 DOM rows
```

**Alternatives:** server-side paging (the ClaimsApi already supports `page` and `pageSize`, which is usually the better first answer for a back-office grid), infinite scroll with paging, `react-window`. Virtualise when users genuinely need to scroll through thousands of loaded rows.

## 8. Code Splitting with `React.lazy` and `Suspense`

By default Vite bundles the whole app into one JS file. A Viewer who never opens the Admin page still downloads it. `lazy` + dynamic `import()` makes Vite emit a separate chunk loaded on demand.

```tsx
// src/app/router.tsx
import { lazy, Suspense } from 'react';
import { createBrowserRouter } from 'react-router';
import AppLayout from '../components/AppLayout';
import PageSkeleton from '../components/PageSkeleton';

const ClaimsList   = lazy(() => import('../features/claims/ClaimsList'));
const ClaimDetails = lazy(() => import('../features/claims/ClaimDetails'));
const AdminPage    = lazy(() => import('../features/admin/AdminPage'));
const ReportsPage  = lazy(() => import('../features/reports/ReportsPage'));   // heavy chart library

export const router = createBrowserRouter([{
  element: <AppLayout />,
  children: [
    { path: '/claims', element: <ClaimsList /> },
    { path: '/claims/:id', element: <ClaimDetails /> },
    { path: '/admin', element: <AdminPage /> },
    { path: '/reports', element: <ReportsPage /> },
  ],
}]);

// AppLayout.tsx : one Suspense boundary around the routed content
// <main><Suspense fallback={<PageSkeleton />}><Outlet /></Suspense></main>
```

- `lazy` needs a module with a **default export** (or map it: `lazy(() => import('./X').then(m => ({ default: m.X })))`).
- React Router 7 also has a route-level `lazy` property (`{ path: '/admin', lazy: () => import('./admin/route') }`) that loads the component **and** its loader in parallel; prefer it in data mode.
- Split by route first, then by heavy widgets (charts, rich text editors, PDF viewers). Do not split tiny components: each chunk is an extra request.
- **Prefetch** likely next routes on hover: call the import function in `onMouseEnter` so the chunk is cached before the click.

## 9. Debouncing the Search Input

Searching claims by patient name should not call the API on every keystroke.

```ts
// src/hooks/useDebouncedValue.ts
import { useEffect, useState } from 'react';

export function useDebouncedValue<T>(value: T, delayMs = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(id);        // reset timer on each change
  }, [value, delayMs]);
  return debounced;
}
```

```tsx
function ClaimsSearch() {
  const [text, setText] = useState('');
  const search = useDebouncedValue(text, 300);
  const { data } = useGetClaimsQuery({ search, page: 1, pageSize: 20 }, { skip: search.length < 2 });
  return <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search patient" />;
}
```

```text
User types "Ravi" quickly -> 1 request (search=Ravi), not 4 (R, Ra, Rav, Ravi)
```

Debouncing reduces **network** work. For **render** work on data already loaded, use `useDeferredValue` (next section).

## 10. `useTransition` and `useDeferredValue`

Both use concurrent rendering: React can start an expensive render, pause it to handle urgent input, and throw it away if newer input arrives.

**`useTransition`: mark a state update as non-urgent**

```tsx
import { useState, useTransition } from 'react';

function StatusTabs({ onChange }: { onChange: (s: ClaimStatus | 'All') => void }) {
  const [tab, setTab] = useState<ClaimStatus | 'All'>('All');
  const [isPending, startTransition] = useTransition();

  const select = (s: ClaimStatus | 'All') => {
    setTab(s);                                // urgent: tab highlights instantly
    startTransition(() => onChange(s));       // non-urgent: re-filter 5,000 rows
  };

  return (
    <div style={{ opacity: isPending ? 0.6 : 1 }}>
      {(['All', 'Pending', 'Approved', 'Rejected', 'Settled'] as const).map((s) => (
        <button key={s} aria-pressed={tab === s} onClick={() => select(s)}>{s}</button>
      ))}
    </div>
  );
}
```

**`useDeferredValue`: show a lagging copy of a value**

```tsx
import { useDeferredValue, useMemo, useState } from 'react';

function LocalClaimFilter({ claims }: { claims: Claim[] }) {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);   // lags behind while typing
  const isStale = query !== deferredQuery;

  const results = useMemo(
    () => claims.filter((c) => c.patientName.toLowerCase().includes(deferredQuery.toLowerCase())),
    [claims, deferredQuery],
  );

  return (
    <>
      <input value={query} onChange={(e) => setQuery(e.target.value)} />
      <div style={{ opacity: isStale ? 0.5 : 1 }}><ClaimsTable claims={results} status="All" /></div>
    </>
  );
}
```

| | `useTransition` | `useDeferredValue` | Debounce |
| --- | --- | --- | --- |
| You control | The state setter | Only the value (e.g. from a prop) | A timer |
| Delay | None; interruptible | None; interruptible | Fixed (e.g. 300 ms) |
| Good for | Tab switches, navigation, filters | Expensive render from a fast-changing value | Reducing API calls |
| Pending flag | `isPending` | Compare `value !== deferred` | Your own |

In React 19, `startTransition` also accepts async functions (Actions); see React 19 Features.

## 11. Bundle Analysis

```bash
npm install -D rollup-plugin-visualizer
```

```ts
// vite.config.ts
import { visualizer } from 'rollup-plugin-visualizer';

export default defineConfig({
  plugins: [react(), visualizer({ open: true, gzipSize: true, filename: 'stats.html' })],
});
```

`npm run build` then opens a treemap of every module. Typical findings and fixes:

| Finding | Fix |
| --- | --- |
| Whole `lodash` included | Import per function (`lodash-es`) or use native methods |
| `moment` with all locales | Switch to `date-fns` or `dayjs`, or `Intl.DateTimeFormat` |
| Chart library in the main chunk | Lazy-load the Reports route |
| Two copies of a library | Dedupe dependency versions (`npm ls <pkg>`) |
| Icon library imported as a whole | Named imports from a tree-shakeable package |

Vite also prints chunk sizes after build and warns about chunks over 500 kB.

## 12. Images and Assets

- Use modern formats (WebP/AVIF) and correct sizes; `srcset` for responsive images.
- `loading="lazy"` for below-the-fold images; `fetchpriority="high"` for the LCP image.
- Always set `width` and `height` (or CSS aspect-ratio) to avoid layout shift (CLS).
- Inline small SVG icons; put large static files in `public/` so they are cached with long lifetimes.
- Self-host fonts with `font-display: swap`; preload the main font (see React 19 Features for `preload`).

## 13. Avoiding Expensive Selectors

`useAppSelector` runs the selector after **every** dispatched action and re-renders if the result changed by reference.

```tsx
// Bad: filter returns a NEW array every time -> re-render on every action anywhere in the app
const pending = useAppSelector((s) => s.claims.items.filter((c) => c.status === 'Pending'));
```

```ts
// Good: memoised selector with createSelector (Reselect)
import { createSelector } from '@reduxjs/toolkit';

const selectClaims = (s: RootState) => s.claims.items;
export const selectPendingClaims = createSelector(
  [selectClaims],
  (claims) => claims.filter((c) => c.status === 'Pending'),   // recomputed only when items change
);
```

- Select the smallest piece you need (`s.auth.user?.name`, not `s.auth`).
- For selectors that take arguments per component, create the selector per instance with `useMemo`.
- RTK Query: `selectFromResult` lets a component subscribe to part of a query result, e.g. a single claim from the list.
- React-Redux warns in development when a selector returns a new reference for the same input (identity function check).

See Selectors & Memoization for the full story.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Measure with the Profiler on a production build before optimising.
- Re-render triggers: own state, parent re-render, consumed context change, subscribed store change.
- Cheapest fixes: move state down, pass `children`, split contexts.
- `memo` only works if props are stable; `useCallback`/`useMemo` exist mainly to keep them stable or to cache real work.
- The React Compiler automates memoisation at build time; code must follow the Rules of React.
- Use stable ids as keys; never random keys, avoid index keys for dynamic lists.
- Virtualise thousands of rows, or better, page on the server.
- Split by route with `lazy` + `Suspense` (or React Router's route `lazy`).
- Debounce to cut API calls; `useTransition`/`useDeferredValue` to keep input responsive.
- Memoise derived Redux data with `createSelector`.

**Cheat sheet**

```tsx
const Row = memo(function Row(props: Props) { ... });                // skip if props equal
const sorted = useMemo(() => expensive(items), [items]);             // cache value
const onSelect = useCallback((id: number) => go(id), [go]);         // stable fn
const Admin = lazy(() => import('./AdminPage'));                     // code split
<Suspense fallback={<PageSkeleton />}><Admin /></Suspense>
const [isPending, startTransition] = useTransition();                // non-urgent update
startTransition(() => setFilter(s));
const deferred = useDeferredValue(query);                            // lagging value
const debounced = useDebouncedValue(text, 300);                      // fewer API calls
useVirtualizer({ count, getScrollElement, estimateSize: () => 48 }); // windowing
createSelector([selectClaims], cs => cs.filter(...));                // memo selector
// vite.config.ts: react({ babel: { plugins: ['babel-plugin-react-compiler'] } })
```

**Checklist**

- [ ] Record a Profiler session and read "why did this render"
- [ ] List the four re-render triggers
- [ ] Fix a broken `memo` by stabilising a callback prop
- [ ] Enable the React Compiler in a Vite project
- [ ] Explain index keys vs stable keys
- [ ] Virtualise a 10,000-row claim list with `@tanstack/react-virtual`
- [ ] Lazy-load the Admin and Reports routes
- [ ] Debounce search and use `useDeferredValue` for local filtering
- [ ] Inspect the bundle with `rollup-plugin-visualizer`
- [ ] Replace an inline `filter` selector with `createSelector`

**Interview questions (short answers)**

1. **What causes a component to re-render?** Its state changing, its parent re-rendering, a consumed context value changing, or a subscribed store value changing.
2. **Does a re-render always update the DOM?** No. React diffs the output and only commits actual changes.
3. **What does `React.memo` do?** Skips re-rendering when props are shallowly equal to the previous render.
4. **Why might `memo` not work?** A prop is a new object, array or function each render; stabilise with `useMemo`/`useCallback`.
5. **`useMemo` vs `useCallback`?** `useMemo` caches a computed value; `useCallback` caches a function (equivalent to `useMemo(() => fn, deps)`).
6. **Should you wrap everything in `useMemo`?** No. It has a cost and adds complexity; use it for expensive work or stable references that matter.
7. **What is the React Compiler?** A build-time Babel plugin that auto-memoises components and hooks that follow the Rules of React, reducing manual memoisation.
8. **Why not use array index as key?** On reorder/insert/delete, state and DOM attach to the wrong items and memoisation is defeated.
9. **What is list virtualisation?** Rendering only visible rows of a long list, with spacers for the rest.
10. **How do you code-split in React?** `React.lazy(() => import(...))` inside a `Suspense` boundary, usually per route.
11. **`useTransition` vs `useDeferredValue`?** `useTransition` wraps the state update you own; `useDeferredValue` defers a value you receive. Both make the render interruptible.
12. **Debounce vs `useDeferredValue`?** Debounce waits a fixed time and reduces requests; `useDeferredValue` has no fixed delay and reduces blocking renders.
13. **How do you find what makes the bundle large?** `rollup-plugin-visualizer` (or `vite-bundle-visualizer`) after a production build.
14. **What is INP?** Interaction to Next Paint, the Core Web Vital for responsiveness; under 200 ms is good.
15. **Why can a Redux selector cause extra renders?** If it returns a new reference (e.g. `filter`) every time, `useSelector` sees a change after every action; memoise with `createSelector`.
