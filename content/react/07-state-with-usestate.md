# State with useState

How a component remembers data between renders: `useState`, how updates trigger re-renders, state as a snapshot, functional updates and batching, immutable updates of objects and arrays, lifting state up, derived state and resetting state with `key`.

## 1. What State Is

**State** is data a component owns and can change over time. When state changes, React re-renders the component (and its children) so the UI matches the new data. In the Claims Portal, examples are: the selected status filter, the search text, which claim rows are ticked, whether a dialog is open.

A normal local variable is not enough, because:

1. Local variables are re-created on every render (the function runs again from the top), so changes are lost.
2. Changing a local variable does not tell React to re-render.

```tsx
// WRONG: count resets to 0 on every render and the UI never updates
export function BrokenCounter() {
  let count = 0;
  return <button onClick={() => { count++; }}>Clicked {count} times</button>;
}
```

`useState` fixes both: React stores the value outside the function (attached to that component's position in the tree) and gives you a setter that schedules a re-render.

**C# comparison:** think of a component as a class whose `Render()` method is called repeatedly. State is like a private field that survives between calls, and the setter is like a property setter that also raises `PropertyChanged` so the view refreshes (similar to `INotifyPropertyChanged` in WPF/MAUI).

## 2. State vs Props

| | Props | State |
| --- | --- | --- |
| Who owns it | The parent | The component itself |
| Can the component change it? | No (read-only) | Yes, through its setter |
| Passed how | As JSX attributes `<ClaimRow claim={c} />` | Created with `useState` inside the component |
| Change causes re-render? | Yes, when the parent re-renders with new props | Yes, when the setter is called with a new value |
| Typical use | Configuration and data from above | Interactive data: input text, toggles, selections |
| C# analogy | Constructor/method parameters | Private mutable fields |

A value is often state in one component and a prop in its child: `ClaimsPage` owns `statusFilter` as state and passes it to `ClaimsTable` as a prop.

## 3. useState Syntax and Types

```tsx
import { useState } from 'react';

export function StatusFilter() {
  const [status, setStatus] = useState<ClaimStatus | 'All'>('All');
  //     ^ current value  ^ setter          ^ type        ^ initial value

  return (
    <select value={status} onChange={e => setStatus(e.target.value as ClaimStatus | 'All')}>
      <option>All</option>
      <option>Pending</option>
      <option>Approved</option>
      <option>Rejected</option>
      <option>Settled</option>
    </select>
  );
}
```

**Type inference**

TypeScript infers the type from the initial value, so you only write the generic when inference is too narrow or the initial value is `null`/empty.

```tsx
const [search, setSearch] = useState('');                        // string (inferred)
const [page, setPage] = useState(1);                             // number (inferred)
const [isOpen, setIsOpen] = useState(false);                     // boolean (inferred)

const [selected, setSelected] = useState<Claim | null>(null);    // must annotate: null alone infers 'null'
const [claims, setClaims] = useState<Claim[]>([]);               // must annotate: [] infers never[]
const [ids, setIds] = useState<Set<number>>(() => new Set());     // generic + lazy initialiser
```

**Rules of Hooks (apply to every hook)**

- Call hooks only at the top level of a component or custom hook: never inside `if`, loops or nested functions.
- Call them only from React function components or custom hooks (functions named `useXxx`).
- React identifies each `useState` by its **call order**, which is why the order must be the same on every render. The `eslint-plugin-react-hooks` rule `rules-of-hooks` enforces this.

## 4. Updating State Triggers a Re-render

Calling the setter does three things: stores the new value, marks the component as needing a render, and later (after your event handler finishes) React calls the component function again. The new render sees the new value.

```tsx
export function ClaimCounter() {
  const [count, setCount] = useState(0);
  console.log('render with', count);
  return <button onClick={() => setCount(count + 1)}>Claims reviewed: {count}</button>;
}
```

```text
render with 0
(click)
render with 1
(click)
render with 2
```

**Bail-out:** if you set the same value (compared with `Object.is`), React skips re-rendering the children. `setCount(0)` when `count` is already `0` does nothing visible. For objects and arrays, "same" means the same reference, which is why mutating an object and setting it again does **not** re-render (see section 7).

## 5. State as a Snapshot

Within one render, a state variable is a **constant**. The setter does not change the variable you are holding; it asks for a new render where the variable will have the new value.

```tsx
export function SnapshotDemo() {
  const [count, setCount] = useState(0);

  function handleClick() {
    setCount(count + 1);
    console.log(count);          // still 0: this render's snapshot
    setTimeout(() => alert(count), 3000);  // alerts 0, even if you clicked again since
  }

  return <button onClick={handleClick}>{count}</button>;
}
```

Event handlers and timeouts "close over" the values from the render in which they were created. This is the root of many "stale state" bugs, and the reason functional updates exist.

## 6. Functional Updates and Batching

**The problem**

```tsx
function addThree() {
  setCount(count + 1);   // count is 0 -> queue "set to 1"
  setCount(count + 1);   // count is still 0 -> queue "set to 1"
  setCount(count + 1);   // queue "set to 1"
}
// Result: 1, not 3
```

**The fix: pass an updater function**

```tsx
function addThree() {
  setCount(c => c + 1);  // 0 -> 1
  setCount(c => c + 1);  // 1 -> 2
  setCount(c => c + 1);  // 2 -> 3
}
// Result: 3
```

React queues the updaters and runs them in order during the next render, each receiving the result of the previous one. Use the updater form whenever the new value depends on the old value, especially inside async code, timers and callbacks that may hold a stale snapshot.

Convention: name the parameter after the first letter of the state (`c` for `count`) or `prev`.

**Batching**

React groups multiple state updates into a single re-render. Since **React 18, batching is automatic everywhere**: event handlers, `setTimeout`, promises, native event listeners. Before React 18 only React event handlers were batched.

```tsx
async function refresh() {
  const data = await fetchClaims();
  setClaims(data);        // }
  setIsLoading(false);    // } one re-render, not three
  setError(null);         // }
}
```

If you ever truly need a synchronous DOM update between two state changes (rare: measuring layout, third-party integration), `flushSync` from `react-dom` forces it.

```tsx
import { flushSync } from 'react-dom';
flushSync(() => setClaims(next));   // DOM updated before the next line runs
listRef.current?.lastElementChild?.scrollIntoView();
```

## 7. Updating Objects Immutably

Treat state as **read-only**. To change an object, create a new object with the changes. React compares references: if you mutate and pass the same object back, React sees no change.

```tsx
const [claim, setClaim] = useState<Claim>(sampleClaims[1]);

// WRONG: mutation, same reference, no re-render (and corrupts the snapshot)
claim.status = 'Approved';
setClaim(claim);

// RIGHT: spread copies the fields into a new object
setClaim({ ...claim, status: 'Approved', approvedAmount: 110000 });

// RIGHT, updater form
setClaim(prev => ({ ...prev, status: 'Approved' }));
```

**Nested objects:** spread every level you change.

```tsx
interface ClaimDraft { patient: { name: string; policyNo: string }; amount: number; }

setDraft(prev => ({
  ...prev,
  patient: { ...prev.patient, name: 'Kavya Nair' },
}));
```

If nesting gets deep, flatten the state shape or use **Immer** (`useImmer`, or `produce`). Redux Toolkit uses Immer internally, which is why you can "mutate" inside `createSlice` reducers (see the Redux Toolkit Basics page).

**C# comparison:** this is the `record` + `with` expression pattern: `claim with { Status = "Approved" }` returns a new instance and leaves the original untouched.

## 8. Updating Arrays Immutably

Avoid methods that mutate in place (`push`, `pop`, `splice`, `sort`, `reverse`, assigning `arr[i] = x`). Use methods that return a new array.

| Operation | Avoid (mutates) | Use (returns new) |
| --- | --- | --- |
| Add | `push`, `unshift` | `[...arr, item]`, `[item, ...arr]` |
| Remove | `splice`, `pop`, `shift` | `filter` |
| Replace/update | `arr[i] = x` | `map`, `with(i, x)` (ES2023) |
| Sort | `sort`, `reverse` | `toSorted`, `toReversed` (ES2023), or `[...arr].sort()` |
| Insert at index | `splice` | `[...arr.slice(0, i), x, ...arr.slice(i)]`, `toSpliced` |

**Add, update and remove a claim**

```tsx
const [claims, setClaims] = useState<Claim[]>(sampleClaims);

function addClaim(newClaim: Claim) {
  setClaims(prev => [...prev, newClaim]);
}

function approveClaim(claimId: number, approvedAmount: number) {
  setClaims(prev =>
    prev.map(c =>
      c.claimId === claimId ? { ...c, status: 'Approved', approvedAmount } : c
    )
  );
}

function removeClaim(claimId: number) {
  setClaims(prev => prev.filter(c => c.claimId !== claimId));
}

function sortByAmountDesc() {
  setClaims(prev => prev.toSorted((a, b) => b.amount - a.amount));
}
```

**Toggling selection (checkbox per row)**

Store the **ids** of selected rows, not copies of the claim objects. A `Set` works, but you must create a new `Set` each time.

```tsx
const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());

function toggleSelected(claimId: number) {
  setSelectedIds(prev => {
    const next = new Set(prev);             // copy
    if (next.has(claimId)) next.delete(claimId);
    else next.add(claimId);
    return next;
  });
}

function selectAll(visible: Claim[]) {
  setSelectedIds(new Set(visible.map(c => c.claimId)));
}

function clearSelection() {
  setSelectedIds(new Set());
}

// in the row
<input
  type="checkbox"
  checked={selectedIds.has(claim.claimId)}
  onChange={() => toggleSelected(claim.claimId)}
/>
```

A plain array of ids also works: `prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]`.

## 9. Lazy Initial State

The argument to `useState` is only used on the first render, but the **expression** is evaluated on every render. If the initial value is expensive, pass a function instead.

```tsx
// Runs JSON.parse on EVERY render (result ignored after the first)
const [filters, setFilters] = useState(loadFiltersFromStorage());

// Runs only once, on mount
const [filters, setFilters] = useState(() => loadFiltersFromStorage());
const [filters, setFilters] = useState(loadFiltersFromStorage);   // same thing, no call

function loadFiltersFromStorage(): ClaimFilters {
  try {
    const raw = localStorage.getItem('claims.filters');
    return raw ? (JSON.parse(raw) as ClaimFilters) : { status: 'All', search: '' };
  } catch {
    return { status: 'All', search: '' };
  }
}
```

Note the trap: `useState(loadFilters)` passes the function (lazy), `useState(loadFilters())` calls it every render. If you want to store a **function** as state, wrap it: `useState(() => myFn)`.

## 10. Lifting State Up

When two sibling components need the same data, move the state to their **closest common parent** and pass it down as props, with a callback to change it. This keeps a single source of truth.

```mermaid
flowchart TD
  P["ClaimsPage<br/>state: filter"] -->|"filter, onFilterChange"| F[ClaimsFilter]
  P -->|"claims, filter"| T[ClaimsTable]
  F -->|"onFilterChange(next)"| P
```

```tsx
// src/features/claims/ClaimsPage.tsx
import { useState } from 'react';
import type { Claim, ClaimStatus } from './types';
import { sampleClaims } from './sampleClaims';

export interface ClaimFilters { status: ClaimStatus | 'All'; search: string; }

export function ClaimsPage() {
  const [filters, setFilters] = useState<ClaimFilters>({ status: 'All', search: '' });

  return (
    <>
      <ClaimsFilter value={filters} onChange={setFilters} />
      <ClaimsTable claims={sampleClaims} filters={filters} />
    </>
  );
}

// src/features/claims/ClaimsFilter.tsx
interface ClaimsFilterProps {
  value: ClaimFilters;
  onChange: (next: ClaimFilters) => void;
}

export function ClaimsFilter({ value, onChange }: ClaimsFilterProps) {
  return (
    <div className="filters">
      <input
        placeholder="Search patient or policy"
        value={value.search}
        onChange={e => onChange({ ...value, search: e.target.value })}
      />
      <select
        value={value.status}
        onChange={e => onChange({ ...value, status: e.target.value as ClaimFilters['status'] })}
      >
        {['All', 'Pending', 'Approved', 'Rejected', 'Settled'].map(s => (
          <option key={s} value={s}>{s}</option>
        ))}
      </select>
    </div>
  );
}
```

`ClaimsFilter` is now a **controlled component**: it has no state of its own and renders whatever the parent gives it. When state grows or must be shared across distant parts of the tree, see the useContext & Context API and Redux Toolkit Basics pages.

## 11. Derived State: Don't Store What You Can Compute

If a value can be calculated from props or existing state, **calculate it during render**. Storing it in another `useState` creates two sources of truth that can drift apart, and usually needs an effect to sync them (an extra render and a bug magnet).

```tsx
// WRONG: duplicated state kept in sync with an effect
const [filtered, setFiltered] = useState<Claim[]>([]);
useEffect(() => {
  setFiltered(claims.filter(c => matches(c, filters)));
}, [claims, filters]);

// RIGHT: derive it
export function ClaimsTable({ claims, filters }: { claims: Claim[]; filters: ClaimFilters }) {
  const term = filters.search.trim().toLowerCase();
  const visible = claims.filter(c =>
    (filters.status === 'All' || c.status === filters.status) &&
    (term === '' ||
      c.patientName.toLowerCase().includes(term) ||
      c.policyNo.toLowerCase().includes(term))
  );

  const totalAmount = visible.reduce((sum, c) => sum + c.amount, 0);
  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

  return (
    <table>
      <tbody>
        {visible.map(c => (
          <tr key={c.claimId}>
            <td>{c.claimId}</td>
            <td>{c.patientName}</td>
            <td>{c.status}</td>
            <td>{inr.format(c.amount)}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={3}>{visible.length} claims</td><td>{inr.format(totalAmount)}</td></tr>
      </tfoot>
    </table>
  );
}
```

With all 7 sample claims and status `Pending`, the footer shows:

```text
2 claims    ₹1,35,000.00
```

Other things to derive rather than store: `isAllSelected = visible.every(c => selectedIds.has(c.claimId))`, `selectedCount = selectedIds.size`, `canSubmit = amount > 0 && !isSubmitting`, the selected claim object from a stored `selectedId`. If the calculation is genuinely expensive, wrap it in `useMemo` (see useRef, useMemo & useCallback), but still do not store it in state.

**Store ids, not copies.** Store `selectedClaimId` rather than `selectedClaim`; look the object up during render (`claims.find(c => c.claimId === selectedClaimId)`) so it always reflects the latest data.

## 12. Resetting State with key

React keeps a component's state as long as the **same component type stays at the same position** in the tree. Changing props does **not** reset state. To force a fresh instance (fresh state), give it a different `key`.

```tsx
// ClaimNotes keeps its draft text when you switch claims: probably a bug
<ClaimNotes claimId={selectedId} />

// New key = new component instance = state reset to initial values
<ClaimNotes key={selectedId} claimId={selectedId} />
```

```tsx
function ClaimNotes({ claimId }: { claimId: number }) {
  const [draft, setDraft] = useState('');   // resets whenever key changes
  return <textarea value={draft} onChange={e => setDraft(e.target.value)} aria-label={`Notes for claim ${claimId}`} />;
}
```

The same mechanism explains why list `key`s matter: with index keys, deleting row 0 makes row 1's state move to the wrong claim. Use stable ids (`claimId`).

Also note: state is preserved when the **position** is the same, even across different conditions. `{isAdmin ? <Panel /> : <Panel />}` keeps the same state; add different keys if you want them separate.

## 13. Common Mistakes

| Mistake | Symptom | Fix |
| --- | --- | --- |
| Mutating state (`claims.push(x); setClaims(claims)`) | UI does not update, or updates later unexpectedly | Create a new array/object (`[...claims, x]`) |
| Reading state right after setting it | Old value logged | State is a snapshot; use the value you computed, or an effect for after-render work |
| `setCount(count + 1)` several times | Increments once | Use updater: `setCount(c => c + 1)` |
| Storing derived data in state | Out-of-sync values, extra renders | Compute during render (or `useMemo`) |
| Copying props into state (`useState(props.claim)`) | State ignores later prop changes | Use the prop directly, or reset with `key` |
| `useState<Claim[]>()` with no initial value | Type is `Claim[] \| undefined`, `.map` errors | Give an initial value: `useState<Claim[]>([])` |
| `useState(expensive())` | Slow renders | Lazy init: `useState(() => expensive())` |
| Calling a hook inside `if`/loop | "Rendered more hooks than during the previous render" | Hooks at top level only |
| Calling the setter during render unconditionally | "Too many re-renders" infinite loop | Set state in event handlers/effects, or guard the condition |
| `onClick={setOpen(true)}` | Runs during render, infinite loop | `onClick={() => setOpen(true)}` |
| Index as list key with stateful rows | State attaches to the wrong row after delete/sort | Use a stable id as `key` |
| One giant state object for unrelated values | Verbose spread updates | Split into several `useState` calls, or use `useReducer` |

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- State is component memory that survives re-renders; changing it via the setter schedules a re-render.
- Props are read-only input from the parent; state is owned and changed by the component.
- Each render sees a snapshot: the variable does not change after calling the setter.
- Use the updater form (`setX(prev => ...)`) whenever the next value depends on the previous one.
- React 18+ batches all updates automatically, including inside promises and timeouts.
- Never mutate state: copy objects with spread and arrays with `map`/`filter`/`toSorted`.
- Lazy initial state (`useState(() => ...)`) avoids re-running expensive initialisers.
- Lift state to the closest common parent when siblings share it; pass value + onChange down.
- Do not store what you can compute; derive filtered lists and totals during render.
- A different `key` creates a fresh component instance with fresh state.
- `useState` relies on call order: hooks only at the top level.

**Cheat sheet**

```tsx
const [value, setValue] = useState('');                        // inferred string
const [claim, setClaim] = useState<Claim | null>(null);        // annotate nullable
const [items, setItems] = useState<Claim[]>([]);               // annotate empty array
const [cfg, setCfg] = useState(() => loadConfig());           // lazy init

setCount(c => c + 1);                                          // functional update
setClaim(prev => prev && { ...prev, status: 'Approved' });     // object update
setItems(prev => [...prev, newClaim]);                         // add
setItems(prev => prev.map(c => c.claimId === id ? { ...c, ...changes } : c)); // update
setItems(prev => prev.filter(c => c.claimId !== id));         // remove
setIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; }); // toggle

const visible = claims.filter(c => filter === 'All' || c.status === filter); // derived
<Editor key={claimId} claimId={claimId} />                    // reset state
```

**Checklist**

- [ ] Explain why a local variable cannot replace `useState`
- [ ] Type `useState` for `null` and empty-array initial values
- [ ] Demonstrate the snapshot behaviour with a `console.log` after a setter
- [ ] Fix a triple-increment bug with functional updates
- [ ] Add, update, remove and sort claims immutably
- [ ] Implement row selection with a `Set` of ids
- [ ] Lift the filter state from `ClaimsFilter` into `ClaimsPage`
- [ ] Replace a "filtered list in state + effect" with a derived value
- [ ] Reset a form's state when the selected claim changes using `key`

**Interview questions (short answers)**

1. **What is state in React?** Data owned by a component that persists across renders; updating it through the setter triggers a re-render.
2. **State vs props?** Props are passed in by the parent and read-only; state is created and changed inside the component.
3. **Why doesn't `console.log(count)` show the new value after `setCount`?** State is a snapshot for that render; the new value is available in the next render.
4. **What is a functional update and when do you need it?** Passing a function `prev => next` to the setter; needed when the new value depends on the previous one, especially with multiple updates or async callbacks.
5. **What is batching?** React groups several state updates into one re-render. Since React 18 it is automatic everywhere, not only in event handlers.
6. **Why must state be immutable?** React detects changes by reference (`Object.is`); mutation keeps the same reference, so React may skip the render, and old snapshots get corrupted.
7. **How do you update one item in an array in state?** `setItems(prev => prev.map(x => x.id === id ? { ...x, ...changes } : x))`.
8. **What is lazy initial state?** Passing a function to `useState` so the initial value is computed only on the first render.
9. **What does "lifting state up" mean?** Moving shared state to the nearest common parent and passing it down with callbacks, so siblings stay in sync.
10. **What is derived state and why avoid storing it?** Values computable from existing props/state; storing them duplicates the source of truth and causes sync bugs.
11. **How do you reset a component's state when a prop changes?** Give it a `key` based on that prop; a new key mounts a fresh instance.
12. **Why can't hooks be called conditionally?** React matches hooks to their state by call order; changing the order breaks the mapping.
13. **What happens if you call the setter with the same value?** React compares with `Object.is` and bails out of re-rendering children.
14. **When would you use `useReducer` instead of `useState`?** When state has many related fields or the next state depends on complex actions; it centralises update logic in a pure reducer.
15. **What is `flushSync`?** A `react-dom` function that forces state updates inside it to be applied to the DOM synchronously; rarely needed.
