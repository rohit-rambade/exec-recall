# useRef, useMemo & useCallback

Three hooks for things state cannot do well: `useRef` for DOM access and mutable values that should not re-render, `useMemo` for caching calculations and object identities, and `useCallback` for stable functions, plus when memoisation is wasted and how the React Compiler changes the picture.

## 1. useRef Basics

`useRef(initial)` returns a plain object `{ current: initial }` that React keeps for the whole life of the component. You can read and write `ref.current` freely, and **changing it does not trigger a re-render**.

```tsx
import { useRef } from 'react';

const renderCount = useRef(0);
renderCount.current += 1;     // allowed, but see the rule below
```

**Rule:** do not read or write `ref.current` during rendering (except lazy initialisation). Refs are for event handlers and effects. Reading a ref in JSX gives stale output because changing it does not re-render.

**C# comparison:** a ref is like a private field on a class instance that is not data-bound to the view: you can change it at any time and the UI does not care.

## 2. useRef for DOM Access: Focus the Search Box

Pass a ref object to an element's `ref` prop; React sets `ref.current` to the DOM node after mounting and back to `null` on unmount.

```tsx
import { useEffect, useRef } from 'react';

export function ClaimsSearch({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();          // focus on mount
  }, []);

  return (
    <div>
      <input
        ref={inputRef}
        type="search"
        value={value}
        onChange={e => onChange(e.target.value)}
        aria-label="Search claims"
      />
      <button type="button" onClick={() => { onChange(''); inputRef.current?.focus(); }}>
        Clear
      </button>
    </div>
  );
}
```

**Typing:** `useRef<HTMLInputElement>(null)` gives `RefObject<HTMLInputElement | null>` in React 19 types (`current` may be `null` before mount, so use `?.`). Other common types: `HTMLDivElement`, `HTMLTableRowElement`, `HTMLFormElement`, `HTMLDialogElement`.

Other DOM uses: scroll a row into view (`rowRef.current?.scrollIntoView({ block: 'nearest' })`), measure size, open a native `<dialog>` (`dialogRef.current?.showModal()`), integrate a chart library that needs a container element.

**Ref callbacks** handle lists or need to run code when a node attaches. In React 19 a ref callback can return a cleanup function:

```tsx
<tr
  ref={node => {
    if (node && c.claimId === highlightId) node.scrollIntoView({ block: 'center' });
    return () => { /* runs when the node detaches (React 19) */ };
  }}
/>
```

## 3. useRef for Mutable Values That Do Not Re-render

**Timer id (debounced search)**

```tsx
export function useDebouncedCallback<T extends unknown[]>(fn: (...args: T) => void, delay = 300) {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);  // clear on unmount

  return (...args: T) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => fn(...args), delay);
  };
}
```

The timer id is needed between renders but never shown on screen, so it is a ref, not state.

**Previous value**

```tsx
export function usePrevious<T>(value: T): T | undefined {
  const ref = useRef<T | undefined>(undefined);
  useEffect(() => {
    ref.current = value;       // updated after render, so during render it still holds the old value
  }, [value]);
  return ref.current;
}

// Usage: highlight when a claim's status changed
const prevStatus = usePrevious(claim.status);
const justChanged = prevStatus !== undefined && prevStatus !== claim.status;
```

Note: this classic hook reads a ref during render, which the React docs discourage and which the React Compiler may flag. A render-safe alternative stores the previous value in **state** and compares during render:

```tsx
const [prev, setPrev] = useState(claim.status);
if (prev !== claim.status) {
  setPrev(claim.status);     // allowed: setting state during render for the same component
  // react to the change here, e.g. setHighlight(true)
}
```

Other good ref uses: an `AbortController` for the current request, a "has the user edited this form" flag that does not affect rendering, a WebSocket instance, the latest callback for an interval.

## 4. Ref vs State

| | `useState` | `useRef` |
| --- | --- | --- |
| Returns | `[value, setValue]` | `{ current }` |
| Changing it re-renders | Yes | No |
| Mutable | No (replace via setter) | Yes (`ref.current = x`) |
| Value updated | On next render (snapshot) | Immediately |
| Read during render | Yes | Avoid (except DOM refs in effects/handlers) |
| Use for | Anything shown in the UI | DOM nodes, timer ids, instances, values only handlers/effects need |

**Question to ask:** "Does the screen need to change when this value changes?" Yes: state. No: ref.

## 5. Ref as a Prop in React 19 (No forwardRef)

Before React 19, a function component could not receive `ref` as a normal prop; you had to wrap it in `forwardRef`. In React 19, `ref` is an ordinary prop for function components.

```tsx
// React 19: src/components/TextInput.tsx
import type { ComponentProps } from 'react';

type TextInputProps = ComponentProps<'input'> & { label: string };   // includes ref

export function TextInput({ label, ref, ...rest }: TextInputProps) {
  return (
    <label className="field">
      {label}
      <input ref={ref} {...rest} />
    </label>
  );
}

// Parent
const searchRef = useRef<HTMLInputElement>(null);
<TextInput label="Search" ref={searchRef} />
```

```tsx
// React 18 and earlier (legacy, still works in 19 but planned for deprecation)
import { forwardRef } from 'react';

export const TextInput = forwardRef<HTMLInputElement, { label: string }>(
  ({ label, ...rest }, ref) => <input ref={ref} {...rest} />
);
```

You will still see `forwardRef` in older code and component libraries that support React 18. A codemod exists to migrate.

## 6. useImperativeHandle (Briefly)

Exposes a **custom, limited API** through a ref instead of the raw DOM node. Useful for reusable widgets (a form exposing `reset()`, a dialog exposing `open()`/`close()`), but prefer props for most communication.

```tsx
import { useImperativeHandle, useRef, type Ref } from 'react';

export interface SearchBoxHandle { focus(): void; clear(): void; }

export function SearchBox({ ref, onChange }: { ref?: Ref<SearchBoxHandle>; onChange: (v: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(ref, () => ({
    focus: () => inputRef.current?.focus(),
    clear: () => { if (inputRef.current) inputRef.current.value = ''; onChange(''); },
  }), [onChange]);

  return <input ref={inputRef} onChange={e => onChange(e.target.value)} />;
}

// Parent
const boxRef = useRef<SearchBoxHandle>(null);
<button onClick={() => boxRef.current?.clear()}>Reset filters</button>
```

**C# comparison:** like exposing an interface (`ISearchBox`) rather than the concrete class.

## 7. useMemo for Expensive Calculations

`useMemo(fn, deps)` runs `fn` during render and **caches the result**, re-running only when a dependency changes (by `Object.is`).

```tsx
import { useMemo } from 'react';

interface StatusTotal { status: ClaimStatus; count: number; amount: number; }

export function ClaimsSummary({ claims }: { claims: Claim[] }) {
  const totals = useMemo<StatusTotal[]>(() => {
    const map = new Map<ClaimStatus, StatusTotal>();
    for (const c of claims) {
      const t = map.get(c.status) ?? { status: c.status, count: 0, amount: 0 };
      t.count += 1;
      t.amount += c.amount;
      map.set(c.status, t);
    }
    return [...map.values()].toSorted((a, b) => b.amount - a.amount);
  }, [claims]);

  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  return (
    <ul>
      {totals.map(t => (
        <li key={t.status}>{t.status}: {t.count} claims, {inr.format(t.amount)}</li>
      ))}
    </ul>
  );
}
```

With the seven sample claims:

```text
Settled: 3 claims, ₹3,55,000
Pending: 2 claims, ₹1,35,000
Rejected: 1 claims, ₹85,000
Approved: 1 claims, ₹30,000
```

For seven claims this is cheap and `useMemo` is unnecessary. It starts paying off with thousands of rows, sorting/grouping on every keystroke, or heavy computations (charts, fuzzy search). If the `claims` array is recreated on every render (new reference), the memo never hits: make sure the input itself is stable (state, Redux selector, query result).

**Not a semantic guarantee:** React may throw the cache away (for example in development or future features). Code must work correctly without `useMemo`; it is only a performance hint.

## 8. useMemo for Stable Object Identities

The second reason for `useMemo`: keep an object or array **the same reference** between renders so that something comparing by reference does not see a change.

```tsx
// New object every render: the effect re-runs every render and the memo'd child always re-renders
const query = { status, page, pageSize: 20 };

// Same reference until status or page changes
const query = useMemo(() => ({ status, page, pageSize: 20 }), [status, page]);

useEffect(() => { fetchClaims(query); }, [query]);
<ClaimsTable query={query} />          // ClaimsTable wrapped in React.memo
```

Also common: the `value` object passed to a Context provider (see useContext & Context API), and options objects for third-party hooks.

Often a simpler fix exists: depend on primitives (`[status, page]`) or move constant objects outside the component.

## 9. useCallback for Stable Function Identity

Functions declared in a component are new objects every render. `useCallback(fn, deps)` returns the **same function** until a dependency changes. It is exactly `useMemo(() => fn, deps)`.

It only helps when something **compares** the function by reference:

1. A child wrapped in `React.memo` receiving the function as a prop.
2. A dependency array of `useEffect`/`useMemo`/another hook.

```tsx
import { memo, useCallback, useState } from 'react';

interface ClaimRowProps {
  claim: Claim;
  isSelected: boolean;
  onToggle: (claimId: number) => void;
}

const ClaimRow = memo(function ClaimRow({ claim, isSelected, onToggle }: ClaimRowProps) {
  console.log('render row', claim.claimId);
  return (
    <tr>
      <td><input type="checkbox" checked={isSelected} onChange={() => onToggle(claim.claimId)} /></td>
      <td>{claim.patientName}</td>
      <td>{claim.status}</td>
    </tr>
  );
});

export function ClaimsTable({ claims }: { claims: Claim[] }) {
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

  const handleToggle = useCallback((claimId: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(claimId)) next.delete(claimId); else next.add(claimId);
      return next;
    });
  }, []);                     // no deps thanks to the functional update

  return (
    <table><tbody>
      {claims.map(c => (
        <ClaimRow key={c.claimId} claim={c} isSelected={selectedIds.has(c.claimId)} onToggle={handleToggle} />
      ))}
    </tbody></table>
  );
}
```

Ticking claim 1003:

```text
without useCallback: render row 1001 ... render row 1007   (all 7 rows)
with useCallback:    render row 1003                       (only the changed row)
```

**`React.memo`** skips re-rendering a component when all its props are shallowly equal (`Object.is` per prop) to last time. It is useless if any prop is a new object/function every render, which is why `memo`, `useMemo` and `useCallback` usually come together. A custom comparison can be passed as the second argument to `memo`, but it is rarely worth it.

## 10. When Memoisation Is Wasted

Memoising has a cost: extra code, dependency arrays to maintain (and get wrong), memory, and the comparison itself. It is wasted when:

- The calculation is cheap (filtering tens or hundreds of items, string formatting).
- The function is passed to a plain DOM element (`<button onClick={...}>`): DOM elements do not compare props.
- The child is not wrapped in `memo`, so it re-renders anyway.
- A dependency changes on every render (e.g. an inline object), so the cache never hits.
- The component re-renders rarely.
- The memo'd child receives `children` JSX, which is a new object every render.

**Cheaper fixes often beat memoisation:**

- **Move state down:** keep the search text inside the search component so typing does not re-render the whole page.
- **Lift content up / pass children:** a component that changes state but renders `{children}` does not re-render those children (they were created by the parent).
- **Avoid unnecessary effects and derived state** (see useEffect & Side Effects).
- **Virtualise** long lists (TanStack Virtual, react-window) instead of memoising thousands of rows.

## 11. The React Compiler

The **React Compiler** (formerly "React Forget") is a build-time tool that analyses components and hooks and **automatically inserts memoisation**, roughly equivalent to wrapping values in `useMemo`, functions in `useCallback`, and JSX in `memo`, but at a finer grain. It reached a stable 1.0 release in 2025.

**Setup with Vite** (via the Babel plugin; check the React docs for the current recommended setup, which has been evolving):

```bash
npm install -D babel-plugin-react-compiler
```

```ts
// vite.config.ts
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react({ babel: { plugins: ['babel-plugin-react-compiler'] } }),
  ],
});
```

**What it means for you**

- In compiled code, most manual `useMemo`, `useCallback` and `memo` become unnecessary. New code can usually be written without them.
- It only works on code that follows the **Rules of React** (pure render, no mutation of props/state, hooks at top level, no reading refs during render). Code that breaks the rules is skipped, not miscompiled. The ESLint plugin (`eslint-plugin-react-hooks` recommended rules include the compiler checks in recent versions) reports violations.
- Existing `useMemo`/`useCallback` still work alongside it; you do not need to remove them, though leaving them adds noise.
- Manual memoisation is still useful as an **escape hatch**: controlling exactly when an effect dependency changes, or in libraries and codebases not using the compiler.
- You can opt in incrementally (per directory or with a `'use memo'` directive) and opt out per function with `'use no memo'`.

**Adoption hedge:** as of late 2026 the compiler is stable and used in large production apps and enabled by default in some framework templates (Expo, Next.js support), but many existing codebases have not enabled it. In interviews, know both: how to memoise by hand and that the compiler automates it.

## 12. Measure Before Optimising

Do not add memoisation on suspicion. Measure first:

1. **React DevTools Profiler**: record an interaction, see which components rendered, how long each took and *why* ("props changed: onToggle"). Enable "Highlight updates when components render" for a quick visual.
2. **Production build**: development mode is slower (StrictMode double renders, extra checks); measure with `npm run build && npm run preview`.
3. **Browser Performance panel**: long tasks, layout thrashing, and React's own performance tracks (added in React 19.2; hedge on availability in your browser/DevTools).
4. **CPU throttling** in DevTools (4x or 6x slowdown) to simulate real devices.
5. `console.time('totals')` around a suspicious calculation: if it takes under about 1 ms, `useMemo` will not help noticeably.

**Order of fixes:** remove unnecessary work (effects, derived state) -> restructure (move state down, children) -> virtualise long lists -> memoise the specific hot spot -> enable the compiler for broad gains.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `useRef` returns a persistent `{ current }` box; changing it does not re-render.
- Use refs for DOM nodes, timer ids, controllers and other values the UI does not display.
- Do not read or write refs during render; use them in effects and handlers.
- React 19 passes `ref` as a normal prop to function components; `forwardRef` is legacy.
- `useImperativeHandle` exposes a small custom API through a ref; prefer props when possible.
- `useMemo` caches a calculated value; `useCallback` caches a function; both depend on correct dependency arrays.
- Memoisation matters only when something compares by reference: `memo` children or hook dependencies.
- `React.memo` does a shallow prop comparison; new objects/functions/children defeat it.
- The React Compiler (stable since 2025) automates memoisation for code that follows the Rules of React.
- Measure with the React DevTools Profiler in a production build before optimising.

**Cheat sheet**

```tsx
const inputRef = useRef<HTMLInputElement>(null);         // DOM ref
<input ref={inputRef} />; inputRef.current?.focus();
const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);  // mutable value

function TextInput({ ref, ...rest }: ComponentProps<'input'>) { return <input ref={ref} {...rest} />; } // React 19

useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

const totals = useMemo(() => computeTotals(claims), [claims]);           // expensive value
const query = useMemo(() => ({ status, page }), [status, page]);         // stable object
const onToggle = useCallback((id: number) => setSel(s => toggle(s, id)), []); // stable function
const Row = memo(function Row(props: RowProps) { /* ... */ });          // skip equal-prop renders
```

**Checklist**

- [ ] Focus the search box on mount and after Clear using a DOM ref
- [ ] Store a timer id in a ref and clear it on unmount
- [ ] Explain ref vs state with the "does the screen change?" test
- [ ] Write a component that accepts `ref` as a prop (React 19) and the `forwardRef` equivalent
- [ ] Compute claim totals by status with `useMemo` and explain when it is worth it
- [ ] Stabilise a callback with `useCallback` so a `memo` row does not re-render
- [ ] List four situations where memoisation is wasted
- [ ] Explain what the React Compiler does and its requirements
- [ ] Profile a slow interaction with the React DevTools Profiler

**Interview questions (short answers)**

1. **What is `useRef`?** A hook returning a mutable `{ current }` object that persists across renders without causing re-renders.
2. **Ref vs state?** State changes re-render and are snapshots; refs are mutable, update immediately and never re-render.
3. **How do you access a DOM element in React?** Create a ref with `useRef<HTMLElement>(null)`, pass it to the element's `ref` prop and use `ref.current` in effects or handlers.
4. **Why shouldn't you read `ref.current` during render?** Changes to it do not trigger a render, so the output can be stale and the component impure.
5. **What changed with refs in React 19?** Function components receive `ref` as a regular prop, so `forwardRef` is no longer needed; ref callbacks can return cleanup functions.
6. **What is `useImperativeHandle` for?** Exposing a custom imperative API (like `focus()` or `reset()`) through a ref instead of the raw DOM node.
7. **What does `useMemo` do?** Caches the result of a calculation between renders and recomputes only when dependencies change.
8. **`useMemo` vs `useCallback`?** `useMemo` caches a value; `useCallback` caches a function (`useCallback(fn, deps)` equals `useMemo(() => fn, deps)`).
9. **What is `React.memo`?** A wrapper that skips re-rendering a component if its props are shallowly equal to the previous props.
10. **Why might `useCallback` have no effect?** The child is not memoised, the function goes to a DOM element, or another prop changes every render anyway.
11. **When should you use `useMemo`?** For measurably expensive calculations or to keep object identity stable for memoised children or hook dependencies.
12. **What is the React Compiler?** A build-time tool that automatically memoises components and hooks that follow the Rules of React, making most manual `useMemo`/`useCallback`/`memo` unnecessary.
13. **Should you wrap everything in `useMemo`?** No; it adds overhead and complexity. Measure first and fix structure before memoising.
14. **How do you find unnecessary re-renders?** React DevTools Profiler ("why did this render"), highlight updates, and profiling a production build.
