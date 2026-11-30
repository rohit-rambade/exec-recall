# Components & Props

Building the Claims Portal from small function components: naming and file conventions, typed read-only props, defaults, callback props, `children` and composition, the component hierarchy, splitting by responsibility, presentational vs container components, a first look at prop drilling, and a reusable `StatusBadge`.

## 1. Function Components

A component is a **function that takes one argument (props) and returns JSX**. React calls it whenever it needs to render.

```tsx
// Simplest component
function PortalTitle() {
  return <h1>Claims Portal</h1>;
}

// Arrow function form (equivalent)
const PortalTitle2 = () => <h1>Claims Portal</h1>;

// Using it
function App() {
  return (
    <main>
      <PortalTitle />
      <PortalTitle />      {/* reusable: two independent instances */}
    </main>
  );
}
```

**Rules**

- Name starts with a **capital letter** (`ClaimRow`, not `claimRow`): JSX treats lowercase as an HTML tag.
- Returns JSX, a string, a number, `null` (render nothing) or an array.
- Must be **pure** with respect to props and state: same inputs, same output; no side effects during render.
- Define components at the **top level** of a module, never inside another component (a nested definition is a new type every render, so React remounts it and loses its state).

```tsx
function ClaimsPage() {
  // BAD: Row is re-created on every render -> remounts every time, inputs lose focus
  const Row = ({ claim }: { claim: Claim }) => <tr><td>{claim.claimId}</td></tr>;
  return <table><tbody>{claims.map(c => <Row key={c.claimId} claim={c} />)}</tbody></table>;
}
```

**Class components (legacy)**: `class ClaimRow extends React.Component { render() { ... } }`. Still supported, but hooks only work in function components and all new code uses functions. You may meet them in old codebases and interviews (`componentDidMount` maps roughly to `useEffect(..., [])`).

**C# comparison:** a function component is closer to a static method returning a view model than to a class. There is no instance you `new` up; React manages instances (and their state) internally.

## 2. Naming and File Conventions

| Thing | Convention | Example |
| --- | --- | --- |
| Component | PascalCase | `ClaimRow`, `StatusBadge` |
| Component file | Same name, `.tsx` | `ClaimRow.tsx` |
| Props interface | `<Component>Props` | `ClaimRowProps` |
| Event handler prop | `on` + Event | `onApprove`, `onStatusChange` |
| Handler function inside | `handle` + Event | `handleApproveClick` |
| Hook | `use` + Name, `.ts` | `useClaims.ts` |
| Non-component module | camelCase `.ts` | `format.ts`, `claimsSlice.ts` |
| Boolean props | `is`/`has`/`show` or adjective | `isSelected`, `compact`, `disabled` |

**One main component per file**, named export (or default for route pages). Small private helpers used only by that component can live in the same file.

```text
src/components/
├─ StatusBadge.tsx
├─ StatusBadge.module.css
├─ StatusBadge.test.tsx
├─ Card.tsx
└─ PageLayout.tsx
```

Some teams use a folder per component with an `index.ts` barrel; it adds files and can hurt tree-shaking and build speed, so keep it simple unless the team standard says otherwise.

## 3. Props: Read-Only Inputs

Props are the arguments a parent passes to a child, written like HTML attributes. React collects them into one object.

```tsx
<ClaimRow claim={claim} isSelected={claim.claimId === selectedId} compact />
// React calls: ClaimRow({ claim: claim, isSelected: false, compact: true })
```

| Prop value | JSX |
| --- | --- |
| String | `title="Claims"` |
| Number, boolean, object, array, function | `pageSize={10}`, `compact={false}`, `claim={claim}`, `onApprove={handleApprove}` |
| `true` shorthand | `compact` equals `compact={true}` |
| Spread an object | `{...claim}` (passes every property as a prop; use sparingly) |

**Props are read-only.** A component must never change its props.

```tsx
function ClaimRow({ claim }: ClaimRowProps) {
  claim.status = 'Approved';     // NEVER: mutates the parent's data, React will not know
  // To change data: call a callback prop; the owner of the state updates it
}
```

| Props | State |
| --- | --- |
| Passed in by the parent | Owned by the component |
| Read-only in the child | Changed with its setter |
| Like method parameters | Like private fields |
| Changing them means the parent re-renders with new values | Changing it re-renders this component |

## 4. Typing Props with Interfaces

```tsx
// src/features/claims/ClaimRow.tsx
import type { Claim } from './types';
import { StatusBadge } from '@/components/StatusBadge';
import { formatDate, formatInr, formatAmountOrDash } from '@/lib/format';

export interface ClaimRowProps {
  claim: Claim;
  isSelected?: boolean;
  onSelect: (claimId: number) => void;
}

export function ClaimRow({ claim, isSelected = false, onSelect }: ClaimRowProps) {
  return (
    <tr
      className={isSelected ? 'row-selected' : undefined}
      onClick={() => onSelect(claim.claimId)}
    >
      <td>{claim.claimId}</td>
      <td>{claim.patientName}</td>
      <td>{claim.hospitalName}</td>
      <td>{formatDate(claim.claimDate)}</td>
      <td className="num">{formatInr(claim.amount)}</td>
      <td className="num">{formatAmountOrDash(claim.approvedAmount)}</td>
      <td><StatusBadge status={claim.status} /></td>
    </tr>
  );
}
```

Now TypeScript checks every usage:

```tsx
<ClaimRow claim={claim} onSelect={setSelectedId} />          // OK
<ClaimRow claim={claim} />                                   // Error: 'onSelect' is missing
<ClaimRow claim={claim} onSelect={setSelectedId} colour="red" />   // Error: unknown prop
<ClaimRow claim={{ claimId: 1 }} onSelect={setSelectedId} /> // Error: missing Claim properties
```

**Pass the object or its fields?** Passing `claim` is simple and keeps the signature short. Passing only what is needed (`patientName`, `amount`) makes the component more reusable and easier to test. Both are fine; be consistent.

## 5. Default Values with Destructuring

Use JavaScript default parameters. (`defaultProps` on function components was removed in React 19.)

```tsx
interface ClaimsTableProps {
  claims: Claim[];
  pageSize?: number;
  emptyMessage?: string;
  showApproved?: boolean;
}

export function ClaimsTable({
  claims,
  pageSize = 10,
  emptyMessage = 'No claims found.',
  showApproved = true,
}: ClaimsTableProps) {
  if (claims.length === 0) return <p className="empty">{emptyMessage}</p>;
  const page = claims.slice(0, pageSize);
  // ...
}
```

Defaults apply only when the prop is `undefined` (not passed), not when it is `null`.

**Gotcha:** an object or array default literal is a **new reference every render**: `filters = {}` or `items = []`. Harmless for display, but if you put it in a `useEffect` dependency array the effect runs every render. Hoist such constants to module level: `const EMPTY: Claim[] = [];`.

## 6. Passing Callbacks as Props

Children cannot change parent state directly; the parent passes a **function**, the child calls it. This is how events flow "up".

```tsx
// Child: knows nothing about how approval works
interface ApproveButtonProps {
  claim: Claim;
  onApprove: (claimId: number, approvedAmount: number) => void;
  disabled?: boolean;
}

export function ApproveButton({ claim, onApprove, disabled = false }: ApproveButtonProps) {
  if (claim.status !== 'Pending') return null;
  return (
    <button disabled={disabled} onClick={() => onApprove(claim.claimId, claim.amount)}>
      Approve {formatInr(claim.amount)}
    </button>
  );
}

// Parent: owns the data and decides what "approve" means
function ClaimsPage() {
  const [claims, setClaims] = useState<Claim[]>(sampleClaims);

  const handleApprove = (claimId: number, approvedAmount: number) => {
    setClaims(prev =>
      prev.map(c => (c.claimId === claimId ? { ...c, status: 'Approved', approvedAmount } : c)),
    );
  };

  return claims.map(c => <ApproveButton key={c.claimId} claim={c} onApprove={handleApprove} />);
}
```

**Common mistakes**

```tsx
<button onClick={onApprove(claim.claimId)}>        // BUG: calls it during render, passes the result
<button onClick={() => onApprove(claim.claimId)}>  // OK: passes a function
<button onClick={onCancel}>                          // OK when no extra arguments are needed
```

**C# comparison:** a callback prop is like passing an `Action<int>` / `Func<...>` delegate, or a component exposing an `EventCallback<T>` in Blazor.

## 7. `children` and Composition

Anything between a component's opening and closing tags arrives as the **`children`** prop. This is React's main reuse mechanism: **composition over inheritance**. (React has no component inheritance; never `extends ClaimRow`.)

**A Card**

```tsx
// src/components/Card.tsx
import type { ReactNode } from 'react';

interface CardProps {
  title?: string;
  actions?: ReactNode;          // a "slot" for buttons in the header
  children: ReactNode;
}

export function Card({ title, actions, children }: CardProps) {
  return (
    <section className="card">
      {(title || actions) && (
        <header className="card-header">
          {title && <h2>{title}</h2>}
          {actions}
        </header>
      )}
      <div className="card-body">{children}</div>
    </section>
  );
}
```

```tsx
<Card title="Claim 1002" actions={<StatusBadge status="Pending" />}>
  <p>Ravi Kumar, Lifeline</p>
  <p>Claimed {formatInr(120000)}</p>
</Card>
```

**A PageLayout**

```tsx
// src/components/PageLayout.tsx
import type { ReactNode } from 'react';

interface PageLayoutProps {
  title: string;
  toolbar?: ReactNode;
  children: ReactNode;
}

export function PageLayout({ title, toolbar, children }: PageLayoutProps) {
  return (
    <div className="page">
      <div className="page-heading">
        <h1>{title}</h1>
        {toolbar && <div className="page-toolbar">{toolbar}</div>}
      </div>
      <div className="page-content">{children}</div>
    </div>
  );
}
```

```tsx
<PageLayout title="Claims" toolbar={<button>New claim</button>}>
  <ClaimsFilter value={status} onChange={setStatus} />
  <ClaimsTable claims={visible} />
</PageLayout>
```

**Composition patterns**

| Pattern | Example | Use |
| --- | --- | --- |
| `children` | `<Card>...</Card>` | Wrappers: cards, layouts, modals |
| Named slots (props of type `ReactNode`) | `actions={...}`, `toolbar={...}` | Several placeholders |
| Specialisation | `function DangerButton(p) { return <Button variant="danger" {...p} /> }` | Instead of inheritance |
| Render function prop | `renderRow={(c) => <ClaimRow claim={c} />}` | Child decides data, parent decides markup |

**.NET comparison:** `children` is like `@RenderBody()` in a Razor layout or `ChildContent` (`RenderFragment`) in Blazor; named slots are like `@RenderSection`.

Composition also avoids prop drilling: if `ClaimsPage` passes `<ClaimRow ...>` elements as `children` into a layout, the layout never needs to know about claims.

## 8. The Claims Portal Component Hierarchy

```mermaid
flowchart TD
    App[App] --> Layout[Layout<br/>header, nav, user menu]
    Layout --> ClaimsPage[ClaimsPage<br/>state: claims, statusFilter, selectedId]
    ClaimsPage --> PageLayout[PageLayout]
    PageLayout --> ClaimsFilter[ClaimsFilter<br/>props: value, onChange]
    PageLayout --> ClaimsSummary[ClaimsSummary<br/>props: claims]
    PageLayout --> ClaimsTable[ClaimsTable<br/>props: claims, selectedId, onSelect]
    ClaimsTable --> ClaimRow[ClaimRow x N<br/>props: claim, isSelected, onSelect]
    ClaimRow --> StatusBadge[StatusBadge<br/>props: status]
    ClaimsSummary --> StatusBadge2[StatusBadge]
```

Put the hierarchy together (still with hard-coded data):

```tsx
// src/features/claims/ClaimsFilter.tsx
import type { ClaimStatus } from './types';

export type StatusFilter = ClaimStatus | 'All';
const OPTIONS: StatusFilter[] = ['All', 'Pending', 'Approved', 'Rejected', 'Settled'];

interface ClaimsFilterProps {
  value: StatusFilter;
  onChange: (value: StatusFilter) => void;
}

export function ClaimsFilter({ value, onChange }: ClaimsFilterProps) {
  return (
    <label>
      Status{' '}
      <select value={value} onChange={e => onChange(e.target.value as StatusFilter)}>
        {OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
    </label>
  );
}
```

```tsx
// src/features/claims/ClaimsTable.tsx
import type { Claim } from './types';
import { ClaimRow } from './ClaimRow';

interface ClaimsTableProps {
  claims: Claim[];
  selectedId: number | null;
  onSelect: (claimId: number) => void;
}

export function ClaimsTable({ claims, selectedId, onSelect }: ClaimsTableProps) {
  if (claims.length === 0) return <p>No claims match the filter.</p>;
  return (
    <table className="claims-table">
      <thead>
        <tr>
          <th>Claim</th><th>Patient</th><th>Hospital</th><th>Date</th>
          <th className="num">Amount</th><th className="num">Approved</th><th>Status</th>
        </tr>
      </thead>
      <tbody>
        {claims.map(c => (
          <ClaimRow key={c.claimId} claim={c} isSelected={c.claimId === selectedId} onSelect={onSelect} />
        ))}
      </tbody>
    </table>
  );
}
```

```tsx
// src/features/claims/ClaimsList.tsx (the ClaimsPage container)
import { useState } from 'react';
import { PageLayout } from '@/components/PageLayout';
import { ClaimsFilter, type StatusFilter } from './ClaimsFilter';
import { ClaimsTable } from './ClaimsTable';
import { sampleClaims } from './sampleClaims';

export default function ClaimsList() {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('All');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const visible =
    statusFilter === 'All' ? sampleClaims : sampleClaims.filter(c => c.status === statusFilter);

  return (
    <PageLayout
      title="Claims"
      toolbar={<ClaimsFilter value={statusFilter} onChange={setStatusFilter} />}
    >
      <p>{visible.length} of {sampleClaims.length} claims</p>
      <ClaimsTable claims={visible} selectedId={selectedId} onSelect={setSelectedId} />
    </PageLayout>
  );
}
```

```text
Claims                                  Status [Pending v]
2 of 7 claims
Claim  Patient     Hospital   Date          Amount         Approved  Status
1002   Ravi Kumar  Lifeline   02 Sept 2025  ₹1,20,000.00   -         [Pending]
1007   Kavya Nair  City Care  05 Nov 2025   ₹15,000.00     -         [Pending]
```

Note `visible` is **derived** during render, not stored in state. Store the minimum (the filter); compute the rest.

## 9. Splitting Components

**When to extract a component**

- It has a single, nameable responsibility (`StatusBadge`, `ClaimsFilter`).
- The same markup appears in two or more places.
- The parent's JSX is long enough that you scroll to understand it (rough guide: over 100 to 150 lines).
- A part re-renders often and you want to isolate its state.
- You want to test a piece on its own.

**When not to:** a one-off `<div>` with two lines does not need a component. Over-splitting creates "prop plumbing" through many tiny files.

**Single responsibility check**

| Component | Responsibility |
| --- | --- |
| `ClaimsList` (page) | Owns filter/selection state, wires children |
| `ClaimsFilter` | Shows status options, reports changes |
| `ClaimsTable` | Lays out the table, handles the empty case |
| `ClaimRow` | Displays one claim, reports selection |
| `StatusBadge` | Maps a status to a coloured label |
| `formatInr` (function, not component) | Formatting logic needs no JSX |

If a component name needs "And" (`ClaimsTableAndFilter`), split it.

## 10. Presentational vs Container Components

| | Presentational ("dumb") | Container ("smart") |
| --- | --- | --- |
| Concern | How things look | How things work |
| Data | Receives everything via props | Fetches data, holds state, reads Redux |
| Side effects | None | API calls, dispatches |
| Reusability | High | Tied to a feature |
| Testing | Render with props, assert output | Needs store/API mocks |
| Claims Portal | `ClaimsTable`, `ClaimRow`, `StatusBadge`, `Card` | `ClaimsList`, `ClaimDetails` |

```tsx
// Container: knows where data comes from (later: RTK Query hook instead of sample data)
export default function ClaimsList() {
  const { data, isLoading } = useGetClaimsQuery({ page: 1, pageSize: 10 });   // see the RTK Query page
  if (isLoading) return <p>Loading...</p>;
  return <ClaimsTable claims={data?.items ?? []} selectedId={null} onSelect={() => {}} />;
}

// Presentational: works with any claims array, easy to test and reuse
export function ClaimsTable({ claims, selectedId, onSelect }: ClaimsTableProps) { /* ... */ }
```

With hooks, the strict split is no longer a rule (any component can call a hook), but it is still a good default: keep data access in page-level components and custom hooks, and keep leaf components pure. It mirrors **controllers vs views** in MVC.

## 11. Prop Drilling Preview

**Prop drilling** = passing a prop through components that do not use it, only to reach a deep child.

```mermaid
flowchart TD
    App["App<br/>currentUser"] -- currentUser --> Layout
    Layout -- currentUser --> ClaimsPage
    ClaimsPage -- currentUser --> ClaimsTable
    ClaimsTable -- currentUser --> ClaimRow
    ClaimRow -- "currentUser.role" --> ApproveButton["ApproveButton<br/>(only real user)"]
```

```tsx
// Every level must accept and forward currentUser, even though only ApproveButton needs the role
<ClaimsTable claims={claims} currentUser={currentUser} />
<ClaimRow claim={c} currentUser={currentUser} />
<ApproveButton claim={c} canApprove={currentUser.role !== 'Viewer'} />
```

**Problems:** noisy signatures, every intermediate component changes when the data shape changes, refactoring is painful.

**Solutions (later pages)**

| Solution | When |
| --- | --- |
| **Composition** (pass elements/children instead of data) | Often the simplest fix; try first |
| **Context** (`createContext` + `use`/`useContext`) | App-wide, rarely changing values: current user, theme, locale |
| **Redux Toolkit** (`useAppSelector`) | Shared, frequently changing app state; complex updates; DevTools |
| **Zustand** | Lightweight global store |
| **RTK Query / TanStack Query** | Server data (claims, hospitals): any component can call the query hook |

Two or three levels of props is normal and explicit; do not reach for global state just to avoid one level.

## 12. A Reusable `StatusBadge`

```tsx
// src/components/StatusBadge.tsx
import type { CSSProperties } from 'react';
import type { ClaimStatus } from '@/features/claims/types';

type BadgeSize = 'sm' | 'md';

interface StatusBadgeProps {
  status: ClaimStatus;
  size?: BadgeSize;
  showDot?: boolean;
}

const VARIANTS: Record<ClaimStatus, { label: string; bg: string; fg: string }> = {
  Pending:  { label: 'Pending',  bg: '#fef3c7', fg: '#92400e' },   // amber
  Approved: { label: 'Approved', bg: '#d1fae5', fg: '#065f46' },   // green
  Rejected: { label: 'Rejected', bg: '#fee2e2', fg: '#991b1b' },   // red
  Settled:  { label: 'Settled',  bg: '#dbeafe', fg: '#1e40af' },   // blue
};

const SIZES: Record<BadgeSize, CSSProperties> = {
  sm: { fontSize: 11, padding: '1px 6px' },
  md: { fontSize: 13, padding: '2px 10px' },
};

export function StatusBadge({ status, size = 'md', showDot = false }: StatusBadgeProps) {
  const v = VARIANTS[status];
  return (
    <span
      className="status-badge"
      data-status={status}
      style={{
        ...SIZES[size],
        backgroundColor: v.bg,
        color: v.fg,
        borderRadius: 999,
        fontWeight: 600,
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
      }}
    >
      {showDot && <span aria-hidden="true" style={{ width: 6, height: 6, borderRadius: '50%', background: v.fg }} />}
      {v.label}
    </span>
  );
}
```

```tsx
<StatusBadge status="Pending" />
<StatusBadge status="Settled" size="sm" showDot />
{claims.map(c => <StatusBadge key={c.claimId} status={c.status} />)}
```

**Why it is a good reusable component**

- `Record<ClaimStatus, ...>` forces a variant for every status: add `'UnderReview'` to `ClaimStatus` and this file fails to compile until you add a colour.
- No data fetching, no global state: pure function of props.
- Text label plus colour (colour alone is not accessible for colour-blind users).
- `data-status` gives tests and CSS a stable hook. In the Styling pages the inline styles move to CSS Modules or Tailwind classes (`className={styles[status.toLowerCase()]}`).

## 13. Component Libraries

You rarely hand-build every button, dialog and date picker in a business app.

| Library | Style | Notes |
| --- | --- | --- |
| **MUI (Material UI)** | Material Design | Very complete, data grid (MUI X), common in enterprise |
| **Ant Design** | Enterprise, dense | Strong tables and forms |
| **shadcn/ui** | Tailwind + Radix | Copy components into your repo, full control |
| **Radix UI / React Aria** | Unstyled, accessible primitives | Build your own design system |
| **Chakra UI / Mantine** | Themed component sets | Quick to build with |
| **Fluent UI** | Microsoft design | Fits Microsoft-ecosystem apps |
| **TanStack Table / AG Grid** | Data grids | Sorting, paging, virtualisation for large claim lists |

Even with a library, wrap its components in your own (`StatusBadge` over a library `Chip`) so the rest of the app depends on your API, not the vendor's.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A component is a function of props returning JSX; names are PascalCase; define components at module top level.
- Props are read-only; to change data, call a callback prop so the state owner updates it.
- Type props with an `interface XxxProps`; destructure in the parameter list with defaults (`defaultProps` is gone for function components in React 19).
- Event props are named `onX`; handlers inside are `handleX`. Pass functions, do not call them (`onClick={() => f(id)}`).
- `children` and `ReactNode` slot props enable composition; React uses composition, not inheritance.
- Derive values (filtered lists, totals) during render instead of storing them in state.
- Split components by single responsibility; keep leaves presentational and pages as containers.
- Prop drilling: try composition first, then Context, Redux or a query library.
- Use `Record<ClaimStatus, ...>` maps so every status has a variant.
- Wrap third-party UI components in your own.

**Cheat sheet**

```tsx
import type { ReactNode } from 'react';

interface ClaimRowProps {
  claim: Claim;
  isSelected?: boolean;
  onSelect: (claimId: number) => void;
}
export function ClaimRow({ claim, isSelected = false, onSelect }: ClaimRowProps) {
  return (
    <tr className={isSelected ? 'selected' : undefined} onClick={() => onSelect(claim.claimId)}>
      <td>{claim.patientName}</td>
      <td><StatusBadge status={claim.status} /></td>
    </tr>
  );
}

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return <section className="card"><h2>{title}</h2>{children}</section>;
}

// Parent owns state, passes data down and callbacks up
const [selectedId, setSelectedId] = useState<number | null>(null);
<Card title="Claims">
  {claims.map(c => (
    <ClaimRow key={c.claimId} claim={c} isSelected={c.claimId === selectedId} onSelect={setSelectedId} />
  ))}
</Card>
```

**Checklist**

- [ ] Write a typed function component with optional props and defaults
- [ ] Explain why props are read-only and how a child requests a change
- [ ] Pass and call a callback prop correctly (`() => onApprove(id)`)
- [ ] Build `Card` and `PageLayout` using `children` and slot props
- [ ] Draw the Claims Portal component tree
- [ ] Split a large component into `ClaimsFilter`, `ClaimsTable`, `ClaimRow`
- [ ] Explain presentational vs container components
- [ ] Explain prop drilling and three ways to avoid it
- [ ] Build `StatusBadge` with a `Record<ClaimStatus, ...>` variant map

**Interview questions (short answers)**

1. **What is a component?** A reusable function that takes props and returns a description of UI (JSX).
2. **What are props?** Read-only inputs passed from parent to child, like function arguments.
3. **Props vs state?** Props come from the parent and cannot be changed by the child; state is owned and updated by the component itself.
4. **Can a child modify its props?** No. It calls a callback prop so the parent updates its state and re-renders.
5. **How do you set default prop values?** Default values in parameter destructuring: `({ pageSize = 10 })`.
6. **What is `children`?** The prop containing whatever is nested between a component's tags; used for wrappers and layouts.
7. **Composition vs inheritance in React?** React recommends composition (children, slot props, specialised wrappers); component inheritance is not used.
8. **Why must component names be capitalised?** JSX treats lowercase tags as DOM elements and capitalised ones as component references.
9. **Why not define a component inside another component?** It becomes a new type every render, so React remounts it and loses its state.
10. **Presentational vs container components?** Presentational components only render props; containers fetch data, hold state and pass it down.
11. **What is prop drilling?** Passing props through intermediate components that do not need them just to reach a deep child.
12. **How do you avoid prop drilling?** Composition, Context, a state library like Redux Toolkit or Zustand, or query hooks for server data.
13. **How do you type children in TypeScript?** `children: React.ReactNode` or `PropsWithChildren<Props>`.
14. **Why is `onClick={handle(id)}` a bug?** It calls `handle` during render and passes its return value; use `onClick={() => handle(id)}`.
15. **When should you split a component?** When a part has its own responsibility, is reused, makes the parent hard to read, or needs isolated state or tests.
