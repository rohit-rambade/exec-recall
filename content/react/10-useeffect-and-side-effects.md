# useEffect & Side Effects

How React components synchronise with things outside React: what side effects are, `useEffect` and its dependency array, cleanup, fetching data safely with `AbortController`, StrictMode double invocation, the exhaustive-deps rule, when you do not need an effect, `useLayoutEffect`, and the bugs effects most often cause.

## 1. What Side Effects Are

A component's render must be **pure**: given the same props and state, return the same JSX and change nothing outside itself. Anything that reaches outside is a **side effect**:

- Fetching data from the Claims API
- Subscribing to a WebSocket, `window` event or browser API
- Starting timers (`setInterval`, `setTimeout`)
- Manually changing the DOM (focus, scroll, third-party widgets like charts or maps)
- Writing to `localStorage`, setting `document.title`, logging analytics

Side effects belong in two places:

1. **Event handlers**, when the effect is caused by a specific user action (clicking Approve calls the API). This is the first choice.
2. **`useEffect`**, when the effect is caused by **rendering itself**: "while this component is on screen, keep X in sync with Y".

**C# comparison:** an effect with cleanup is like implementing `IDisposable` for something you set up: subscribe in the effect, unsubscribe in the returned cleanup, just as you would `+=` an event handler in `OnInitialized` and `-=` it in `Dispose` in Blazor.

## 2. useEffect Syntax

```tsx
import { useEffect } from 'react';

useEffect(() => {
  // setup: runs after React has committed the render to the DOM (and the browser usually painted)
  return () => {
    // cleanup (optional): runs before the next setup and when the component unmounts
  };
}, [/* dependencies */]);
```

```tsx
export function ClaimDetailsTitle({ claim }: { claim: Claim }) {
  useEffect(() => {
    document.title = `Claim ${claim.claimId} - ${claim.patientName}`;
  }, [claim.claimId, claim.patientName]);

  return <h1>Claim {claim.claimId}</h1>;
}
```

Key facts:

- Effects run **after** render and commit, so the DOM is up to date inside them.
- The effect function must return either nothing or a cleanup function. It **cannot be `async`** (an async function returns a Promise). Define an async function inside and call it.
- Each render has its own effect closure, which sees that render's props and state.

## 3. The Dependency Array

| Form | When the effect runs | Typical use |
| --- | --- | --- |
| `useEffect(fn)` (no array) | After **every** render | Rare; debugging, syncing something cheap with every change |
| `useEffect(fn, [])` | Once after mount (cleanup on unmount) | One-time subscriptions, initialising a third-party widget |
| `useEffect(fn, [a, b])` | After mount and whenever `a` or `b` changed (compared with `Object.is`) | Fetching when `claimId` changes, syncing to props |

```tsx
useEffect(() => { console.log('every render'); });
useEffect(() => { console.log('mounted'); return () => console.log('unmounted'); }, []);
useEffect(() => { console.log('claimId is now', claimId); }, [claimId]);
```

```text
(mount, claimId = 1001)
every render
mounted
claimId is now 1001
(select claim 1002)
every render
claimId is now 1002
```

**Dependencies are not a choice.** Every reactive value (props, state, and anything derived from them inside the component) that the effect reads must be listed. You do not pick dependencies to control *when* it runs; you write the effect so that running it whenever those values change is correct.

## 4. Cleanup Functions

Cleanup undoes what the setup did. React calls it **before re-running** the effect (with old values) and **on unmount**.

**Timer: auto-refresh claim counts every 30 seconds**

```tsx
useEffect(() => {
  const id = setInterval(() => {
    setLastRefreshed(new Date());
  }, 30_000);
  return () => clearInterval(id);
}, []);
```

**Window event listener: keyboard shortcut "/" focuses search**

```tsx
useEffect(() => {
  function handleKeyDown(e: KeyboardEvent) {
    if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      searchRef.current?.focus();
    }
  }
  window.addEventListener('keydown', handleKeyDown);
  return () => window.removeEventListener('keydown', handleKeyDown);   // same function reference
}, []);
```

**Subscription: live claim status updates (SignalR hub on the .NET side)**

```tsx
useEffect(() => {
  const connection = new signalR.HubConnectionBuilder()
    .withUrl(`${import.meta.env.VITE_API_URL}/hubs/claims`)
    .build();

  connection.on('ClaimStatusChanged', (claimId: number, status: ClaimStatus) => {
    setClaims(prev => prev.map(c => (c.claimId === claimId ? { ...c, status } : c)));
  });
  connection.start().catch(console.error);

  return () => { connection.stop(); };
}, []);
```

Without cleanup you get memory leaks, duplicate listeners (each handler fires twice, three times...), and `setState` calls on components that no longer exist.

**Sequence when `claimId` changes from 1001 to 1002:**

```text
render with 1002 -> DOM updated -> cleanup(1001) -> setup(1002)
```

## 5. Fetching Data in an Effect

Early pages use hard-coded claims; this is the pattern you would use without a data library (later pages replace it with RTK Query).

```tsx
import { useEffect, useState } from 'react';
import type { Claim } from './types';

export function ClaimDetails({ claimId }: { claimId: number }) {
  const [claim, setClaim] = useState<Claim | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setIsLoading(true);
      setError(null);
      try {
        const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims/${claimId}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          const problem = await res.json().catch(() => null);
          throw new Error(problem?.title ?? `HTTP ${res.status}`);
        }
        setClaim((await res.json()) as Claim);
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;   // cancelled: ignore
        setError((err as Error).message);
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }

    load();
    return () => controller.abort();   // cancel the request if claimId changes or we unmount
  }, [claimId]);

  if (isLoading) return <p>Loading claim {claimId}...</p>;
  if (error) return <p role="alert">Could not load claim: {error}</p>;
  if (!claim) return null;
  return <h2>{claim.patientName}: {claim.status}</h2>;
}
```

**The race condition this prevents**

The user clicks claim 1001, then quickly 1002. If the request for 1001 is slower, it can finish **last** and overwrite the screen with the wrong claim.

```mermaid
sequenceDiagram
  participant UI
  participant API
  UI->>API: GET /api/claims/1001
  UI->>API: GET /api/claims/1002
  API-->>UI: 1002 (fast)
  API-->>UI: 1001 (slow) overwrites 1002 without cleanup
```

Cleanup fixes it: when `claimId` changes, the previous effect's cleanup aborts request 1001, so its result is never applied. If the API you call cannot be aborted, use an `ignore` flag:

```tsx
useEffect(() => {
  let ignore = false;
  getClaim(claimId).then(data => { if (!ignore) setClaim(data); });
  return () => { ignore = true; };
}, [claimId]);
```

**Why data libraries are better**

Hand-written fetching effects lack: caching (going back to a page refetches), request de-duplication (two components fetching the same claim make two calls), background refresh, retries, pagination helpers, cache invalidation after a mutation, and SSR support. They also produce "waterfalls" when parents and children each fetch after rendering. **RTK Query** (see the RTK Query page) and **TanStack Query** (see Fetching Data from APIs) solve all of these with a hook like `useGetClaimQuery(claimId)`. Frameworks and React Router loaders fetch before rendering instead. React 19's `use()` with Suspense is another option for promise-based data. Use effect-based fetching for learning, tiny apps, or one-off cases.

## 6. StrictMode Runs Effects Twice in Development

The Vite template wraps the app in `<StrictMode>`. In **development only**, React mounts every component, immediately **unmounts** it (running cleanup), and **mounts it again**:

```text
setup -> cleanup -> setup        (development, StrictMode)
setup                             (production)
```

**Why:** it is a stress test for your cleanup. In real use, components are unmounted and remounted often (navigating away and back, Fast Refresh, and features like `<Activity>`/offscreen rendering that preserve state while hiding UI). If your effect breaks when run twice, it has a missing or wrong cleanup.

Symptoms and fixes:

| Symptom in development | Real problem | Fix |
| --- | --- | --- |
| Two network requests in DevTools | Normal if the first is aborted/ignored | Abort in cleanup (or use a data library that dedupes) |
| Duplicate chat messages / event handlers | Missing unsubscribe | Return a cleanup that unsubscribes |
| Analytics "page view" sent twice | Acceptable in dev | Ignore, or send from the router/event instead |
| Something "must run once" (e.g. app init) | Effect is the wrong place | Run at module level or guard with a module variable |

Do **not** "fix" it with a `useRef` flag to skip the second run or by removing StrictMode: that hides real bugs. Render functions and state initialisers are also called twice in StrictMode development to surface impure rendering.

## 7. The exhaustive-deps Lint Rule

`eslint-plugin-react-hooks` (included in the Vite React template's ESLint config) has the `react-hooks/exhaustive-deps` rule. It warns when an effect reads a reactive value that is not in the dependency array.

```tsx
useEffect(() => {
  fetchClaims({ status, page });       // warning: missing dependency 'page'
}, [status]);
```

Treat its warnings as errors. Suppressing it (`// eslint-disable-next-line`) is almost always a bug that shows up later as stale data. Instead of lying about dependencies, **change the code** so fewer dependencies are needed:

- Move a function that the effect uses **inside** the effect.
- Move constants and pure helpers **outside** the component (non-reactive).
- Use a functional update (`setCount(c => c + 1)`) so state is not read.
- Depend on primitive fields (`claim.claimId`) instead of whole objects.
- For a "latest value without re-running" need, React 19.2 adds `useEffectEvent` (hedge: check your React version; it was experimental before that).

```tsx
import { useEffectEvent } from 'react';

const onConnected = useEffectEvent(() => {
  showToast(`Connected as ${user.name}`);     // reads latest user, not a dependency
});

useEffect(() => {
  const conn = connect(hubUrl);
  conn.onopen = () => onConnected();
  return () => conn.close();
}, [hubUrl]);                                 // user changes do not reconnect
```

## 8. You Might Not Need an Effect

Effects are an escape hatch for syncing with **external systems**. Many effects in real code are unnecessary and cause extra renders and bugs. (The React docs have a full page with this title; it is worth reading.)

**1. Derived data: compute during render**

```tsx
// Unnecessary effect + state
const [visible, setVisible] = useState<Claim[]>([]);
useEffect(() => { setVisible(claims.filter(c => c.status === status)); }, [claims, status]);

// Just compute it (useMemo if genuinely expensive)
const visible = claims.filter(c => c.status === status);
```

**2. Resetting state when a prop changes: use `key`**

```tsx
// Effect resets notes after the first render with the wrong data (flicker)
useEffect(() => { setNotes(''); }, [claimId]);

// Parent gives a new key: fresh component, fresh state, no extra render
<ClaimNotes key={claimId} claimId={claimId} />
```

**3. Responding to an event: put it in the handler**

```tsx
// Effect watching a flag set by a click
useEffect(() => {
  if (approved) { approveClaim(claimId); showToast('Approved'); }
}, [approved]);

// Do it where it happens
async function handleApprove() {
  await approveClaim(claimId);
  showToast('Approved');
}
```

**4. Notifying the parent about a change: call both setters in the handler**

```tsx
function handleToggle(next: boolean) {
  setExpanded(next);
  onExpandedChange?.(next);     // not an effect that watches 'expanded'
}
```

**5. Chains of effects** (effect sets A, another effect watches A and sets B...) collapse into one calculation in the event handler.

**Rule of thumb:** if the code runs **because the user did something**, it belongs in an event handler. If it runs **because the component is displayed** and must stay in sync with something outside React, use an effect.

## 9. useLayoutEffect (Briefly)

`useLayoutEffect` has the same signature but runs **synchronously after the DOM is updated and before the browser paints**. Use it only when you must measure layout and adjust before the user sees the frame, to avoid a visible flicker (positioning a tooltip, scrolling a list to keep position).

```tsx
import { useLayoutEffect, useRef, useState } from 'react';

function Tooltip({ anchor }: { anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(anchor.bottom);

  useLayoutEffect(() => {
    const height = ref.current!.getBoundingClientRect().height;
    if (anchor.bottom + height > window.innerHeight) setTop(anchor.top - height);  // flip above
  }, [anchor]);

  return <div ref={ref} style={{ position: 'fixed', top, left: anchor.left }}>Approved by officer</div>;
}
```

It blocks painting, so prefer `useEffect`. It does nothing during server rendering. `useInsertionEffect` also exists, but only for CSS-in-JS library authors.

## 10. Lifecycle Mapping from Class Components

Class components are legacy, but you may maintain them or be asked in interviews. Think "synchronisation", not "lifecycle", but the mapping helps:

| Class component | Function component equivalent |
| --- | --- |
| `constructor` (init state) | `useState(initial)` / lazy init `useState(() => ...)` |
| `componentDidMount` | `useEffect(fn, [])` |
| `componentDidUpdate(prevProps)` (when `id` changed) | `useEffect(fn, [id])` |
| `componentWillUnmount` | Cleanup returned from `useEffect` |
| `shouldComponentUpdate` / `PureComponent` | `React.memo` |
| `getDerivedStateFromProps` | Compute during render, or reset with `key` |
| `getSnapshotBeforeUpdate` | `useLayoutEffect` (approximate) |
| `componentDidCatch` / `getDerivedStateFromError` | No hook equivalent: still needs a class error boundary (or `react-error-boundary`) |
| `this.forceUpdate()` | No direct equivalent; use state |

A single `useEffect` often replaces logic spread across `componentDidMount`, `componentDidUpdate` and `componentWillUnmount`, which is one of the main reasons hooks are easier to reason about.

## 11. Common Bugs

**Infinite loop: setting state the effect depends on**

```tsx
// Effect sets 'claims', which is in its deps, every run creates a new array -> runs again forever
useEffect(() => {
  setClaims(claims.filter(c => c.status !== 'Rejected'));
}, [claims]);
```

Fix: derive the value in render instead of storing it. Another variant: no dependency array at all plus a `setState` inside.

**Infinite loop: object or function dependencies**

```tsx
function ClaimsList({ status }: { status: ClaimStatus }) {
  const query = { status, pageSize: 20 };          // new object every render
  useEffect(() => { fetchClaims(query).then(setClaims); }, [query]);  // runs every render -> setClaims -> render -> ...
}
```

Fixes: depend on primitives (`[status]` and build the object inside the effect), move constants outside the component, or memoise with `useMemo`/`useCallback` (see useRef, useMemo & useCallback).

**Stale closure**

```tsx
const [count, setCount] = useState(0);
useEffect(() => {
  const id = setInterval(() => setCount(count + 1), 1000);   // always sees count = 0 -> stuck at 1
  return () => clearInterval(id);
}, []);                                                       // lint warns: missing 'count'
```

Fix: functional update `setCount(c => c + 1)` so the effect does not read `count` at all.

**Async effect function**

```tsx
useEffect(async () => { ... }, []);   // error: effect must not return a Promise
```

Fix: declare an async function inside and call it.

**Missing cleanup**: duplicate listeners, intervals that keep running after navigating away, "Can't perform a state update on an unmounted component"-style issues (the warning itself was removed in React 18, but the leak remains).

**Effect for every event**: using effects to react to user actions instead of handlers, leading to effect chains, double firing and extra renders.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Rendering must be pure; side effects go in event handlers first, `useEffect` second.
- `useEffect` runs after the commit; its cleanup runs before the next run and on unmount.
- No array = every render; `[]` = mount/unmount; `[deps]` = when any dependency changes.
- List every reactive value the effect reads; change the code, not the dependency list, to reduce runs.
- Effects cannot be `async`; call an inner async function.
- Abort fetches in cleanup (`AbortController`) to prevent race conditions and wasted requests.
- StrictMode runs setup, cleanup, setup in development to expose missing cleanup; production runs once.
- Prefer RTK Query/TanStack Query/router loaders for data fetching in real apps.
- Do not use effects for derived data, resetting state (use `key`) or handling user events.
- `useLayoutEffect` runs before paint; use it only for measuring layout.
- Object/array/function dependencies created during render change every time and cause loops.

**Cheat sheet**

```tsx
useEffect(() => { /* every render */ });
useEffect(() => { /* mount */ return () => { /* unmount */ }; }, []);
useEffect(() => { /* when id changes */ }, [id]);

useEffect(() => {
  const controller = new AbortController();
  (async () => {
    try {
      const res = await fetch(url, { signal: controller.signal });
      setData(await res.json());
    } catch (e) { if ((e as Error).name !== 'AbortError') setError(e as Error); }
  })();
  return () => controller.abort();
}, [url]);

useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
useEffect(() => { window.addEventListener('resize', onResize); return () => window.removeEventListener('resize', onResize); }, []);
useLayoutEffect(() => { /* measure DOM before paint */ }, [deps]);
```

**Checklist**

- [ ] List five kinds of side effects and say whether each belongs in a handler or an effect
- [ ] Predict when an effect runs for no array, `[]` and `[deps]`
- [ ] Write cleanup for a timer, a window listener and a subscription
- [ ] Fetch a claim with `AbortController` and explain the race condition
- [ ] Explain StrictMode's setup-cleanup-setup in development
- [ ] Fix an exhaustive-deps warning without disabling the rule
- [ ] Replace three unnecessary effects (derived data, reset, event) with better code
- [ ] Map class lifecycle methods to hooks
- [ ] Diagnose an infinite loop caused by an object dependency

**Interview questions (short answers)**

1. **What is a side effect in React?** Any work that affects something outside the component's render output: network, DOM, timers, subscriptions, storage.
2. **When does `useEffect` run?** After React commits the render to the DOM; then again when dependencies change; cleanup before re-runs and on unmount.
3. **Difference between no dependency array and `[]`?** No array runs after every render; `[]` runs once after mount (and cleanup on unmount).
4. **Why return a cleanup function?** To undo the setup (unsubscribe, clear timers, abort requests) and avoid leaks, duplicates and stale updates.
5. **Why can't the effect callback be async?** It must return nothing or a cleanup function; an async function returns a Promise.
6. **How do you avoid race conditions when fetching in an effect?** Abort the previous request with `AbortController` or set an `ignore` flag in cleanup.
7. **Why do effects run twice in development?** StrictMode mounts, unmounts and remounts components to verify cleanup is correct; it does not happen in production.
8. **What does the exhaustive-deps rule do?** Warns when an effect uses reactive values missing from its dependency array, preventing stale closures.
9. **What is a stale closure?** A callback capturing values from an old render; fix with correct dependencies, functional updates or `useEffectEvent`.
10. **Why does an object in the dependency array cause infinite loops?** A new object is created each render, so `Object.is` sees a change every time.
11. **When do you not need an effect?** For data derivable from props/state, for handling user events, and for resetting state on prop change (use `key`).
12. **`useEffect` vs `useLayoutEffect`?** `useEffect` runs after paint (non-blocking); `useLayoutEffect` runs before paint for synchronous DOM measurement.
13. **Which class lifecycle methods does `useEffect` replace?** `componentDidMount`, `componentDidUpdate` and `componentWillUnmount`.
14. **Why prefer RTK Query or TanStack Query over effects for fetching?** They add caching, de-duplication, retries, background refresh, invalidation and loading/error state with less code.
