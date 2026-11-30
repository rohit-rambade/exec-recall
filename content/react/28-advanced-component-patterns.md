# Advanced Component Patterns

Reusable patterns for building flexible components in the Claims Portal: compound components, render props, higher-order components, controlled vs uncontrolled (and "controllable") components, polymorphic `as` props, portals, refs in React 19, headless components, slots, providers and container/presentational splits, with a table of when to use each.

## 1. Compound Components

A set of components that work together and share implicit state through context, like `<select>` and `<option>`. The parent owns the state; children read it without props being threaded through.

```tsx
// src/components/Tabs.tsx
import { createContext, use, useState, type ReactNode } from 'react';

interface TabsContextValue { active: string; setActive: (id: string) => void; }
const TabsContext = createContext<TabsContextValue | null>(null);

function useTabs() {
  const ctx = use(TabsContext);
  if (!ctx) throw new Error('Tabs.* must be used inside <Tabs>');
  return ctx;
}

function Tabs({ defaultTab, children }: { defaultTab: string; children: ReactNode }) {
  const [active, setActive] = useState(defaultTab);
  return <TabsContext value={{ active, setActive }}><div className="tabs">{children}</div></TabsContext>;
}

function TabList({ children }: { children: ReactNode }) {
  return <div role="tablist">{children}</div>;
}

function Tab({ id, children }: { id: string; children: ReactNode }) {
  const { active, setActive } = useTabs();
  return (
    <button role="tab" aria-selected={active === id} onClick={() => setActive(id)}>
      {children}
    </button>
  );
}

function TabPanel({ id, children }: { id: string; children: ReactNode }) {
  const { active } = useTabs();
  return active === id ? <div role="tabpanel">{children}</div> : null;
}

// Attach as static members: <Tabs.Tab>
Tabs.List = TabList;
Tabs.Tab = Tab;
Tabs.Panel = TabPanel;
export { Tabs };
```

```tsx
// ClaimDetails.tsx
<Tabs defaultTab="summary">
  <Tabs.List>
    <Tabs.Tab id="summary">Summary</Tabs.Tab>
    <Tabs.Tab id="documents">Documents</Tabs.Tab>
    <Tabs.Tab id="history">History</Tabs.Tab>
  </Tabs.List>
  <Tabs.Panel id="summary"><ClaimSummary claim={claim} /></Tabs.Panel>
  <Tabs.Panel id="documents"><ClaimDocuments claimId={claim.claimId} /></Tabs.Panel>
  <Tabs.Panel id="history"><ClaimHistory claimId={claim.claimId} /></Tabs.Panel>
</Tabs>
```

**Why it is good:** the consumer controls layout and order (put the tab list at the bottom, add an icon) without the `Tabs` component needing a prop for every variation. Compare with a config-driven API `<Tabs tabs={[{ id, label, content }]} />`, which is simpler but rigid.

**Same idea for a DataTable:** `<DataTable data={claims}><DataTable.Column field="claimId" header="ID" /><DataTable.Column field="amount" header="Amount" format={formatInr} /></DataTable>`, where columns register themselves through context.

The `if (!ctx) throw` guard gives a clear error when someone uses `<Tabs.Tab>` outside `<Tabs>`, instead of a confusing `undefined` crash.

## 2. Render Props

A component takes a **function** prop and calls it to decide what to render, handing over its internal state.

```tsx
// src/components/DataLoader.tsx
import { useEffect, useState, type ReactNode } from 'react';

interface DataLoaderProps<T> {
  url: string;
  render: (state: { data: T | null; loading: boolean; error: string | null }) => ReactNode;
}

export function DataLoader<T>({ url, render }: DataLoaderProps<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let ignore = false;
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
      .then((d) => { if (!ignore) setData(d); })
      .catch((e) => { if (!ignore) setError(e.message); })
      .finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [url]);

  return <>{render({ data, loading, error })}</>;
}
```

```tsx
<DataLoader<Hospital[]>
  url={`${import.meta.env.VITE_API_URL}/api/hospitals`}
  render={({ data, loading, error }) =>
    loading ? <p>Loading...</p> : error ? <p>{error}</p> :
    <select>{data!.map((h) => <option key={h.hospitalId}>{h.name}</option>)}</select>}
/>
```

A variation uses `children` as the function: `<DataLoader url="...">{(state) => ...}</DataLoader>`.

**Why hooks replaced most render props:** the same logic as a custom hook is flatter and composes better.

```tsx
const { data, loading, error } = useFetch<Hospital[]>(`${apiUrl}/api/hospitals`);
```

With several render-prop components you get "callback pyramids" (`<A>{a => <B>{b => <C>{c => ...}</C>}</B>}</A>`). Render props are still useful when the **parent must control rendering at a particular place in the tree**, e.g. a virtualised list's `renderRow`, a table's `renderCell`, or libraries like Downshift and Formik's older API.

## 3. Higher-Order Components (HOCs)

A function that takes a component and returns a new component with extra behaviour. Popular before hooks (`connect()` from React-Redux, `withRouter`).

```tsx
// src/components/withRole.tsx
import type { ComponentType } from 'react';
import { useAppSelector } from '../app/hooks';
import type { Role } from '../features/auth/types';

export function withRole<P extends object>(Component: ComponentType<P>, roles: Role[]) {
  function WithRole(props: P) {
    const userRoles = useAppSelector((s) => s.auth.roles);
    if (!userRoles.some((r) => roles.includes(r))) return null;
    return <Component {...props} />;
  }
  WithRole.displayName = `withRole(${Component.displayName ?? Component.name})`;
  return WithRole;
}

// usage
const ApproveButton = withRole(BaseApproveButton, ['ClaimsOfficer', 'Admin']);
<ApproveButton claimId={1002} />
```

**Drawbacks**

| Problem | Explanation |
| --- | --- |
| Wrapper hell | `withA(withB(withC(Component)))` deep trees in DevTools |
| Prop collisions | Two HOCs inject a prop with the same name; one silently wins |
| Indirection | Hard to see where a prop came from |
| Typing | Generic prop injection/omission types get complicated |
| Static members lost | Must hoist statics manually |
| Must be created outside render | Calling `withRole(X)` inside a component creates a new type every render, remounting it |

**Prefer** a hook (`useHasRole`) or a wrapper component (`<RequireRole roles={...}>`, see Authentication & Authorization). HOCs remain fine for cross-cutting wrapping that never changes per render (e.g. `memo(Component)` is technically a HOC).

**C# comparison:** a HOC is like the decorator pattern: wrap an object implementing the same interface to add behaviour.

## 4. Controlled vs Uncontrolled and the "Controllable" Pattern

| | Controlled | Uncontrolled |
| --- | --- | --- |
| Source of truth | Parent state via `value` + `onChange` | The component itself (DOM or internal state) |
| Initial value | `value` | `defaultValue` |
| Read value | Any time from state | Via ref or `FormData` on submit |
| Good for | Validation as you type, dependent fields | Simple forms, React Hook Form, `<form action>` |

```tsx
// Controlled
const [status, setStatus] = useState<ClaimStatus>('Pending');
<select value={status} onChange={(e) => setStatus(e.target.value as ClaimStatus)}>...</select>

// Uncontrolled
<select name="status" defaultValue="Pending">...</select>
```

**Controllable:** a component that works **both** ways, like native inputs. If the parent passes `value`, it is controlled; otherwise it keeps its own state starting from `defaultValue`.

```ts
// src/hooks/useControllableState.ts
import { useCallback, useState } from 'react';

export function useControllableState<T>(opts: {
  value?: T; defaultValue: T; onChange?: (v: T) => void;
}) {
  const { value, defaultValue, onChange } = opts;
  const [internal, setInternal] = useState(defaultValue);
  const isControlled = value !== undefined;
  const current = isControlled ? value : internal;

  const setValue = useCallback((next: T) => {
    if (!isControlled) setInternal(next);
    onChange?.(next);
  }, [isControlled, onChange]);

  return [current, setValue] as const;
}
```

```tsx
// StatusFilter works controlled (from URL search params) or uncontrolled (standalone)
function StatusFilter(props: { value?: ClaimStatus | 'All'; defaultValue?: ClaimStatus | 'All';
                               onChange?: (s: ClaimStatus | 'All') => void }) {
  const [status, setStatus] = useControllableState({
    value: props.value, defaultValue: props.defaultValue ?? 'All', onChange: props.onChange,
  });
  return (
    <select value={status} onChange={(e) => setStatus(e.target.value as ClaimStatus | 'All')}>
      {['All', 'Pending', 'Approved', 'Rejected', 'Settled'].map((s) => <option key={s}>{s}</option>)}
    </select>
  );
}
```

Do not switch between controlled and uncontrolled during a component's life (`value` going from `undefined` to a string): React warns about it. Radix UI and most design systems follow exactly this `value`/`defaultValue`/`onValueChange` convention.

## 5. Polymorphic Components (`as` Prop)

A component that can render as different elements or components while keeping its styling and behaviour: a `Button` rendered as `<a>` or as a router `<Link>`.

```tsx
// src/components/Button.tsx
import type { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react';

type ButtonOwnProps<E extends ElementType> = {
  as?: E;
  variant?: 'primary' | 'secondary' | 'danger';
  children: ReactNode;
};

type ButtonProps<E extends ElementType> =
  ButtonOwnProps<E> & Omit<ComponentPropsWithoutRef<E>, keyof ButtonOwnProps<E>>;

export function Button<E extends ElementType = 'button'>(
  { as, variant = 'primary', className, ...rest }: ButtonProps<E>,
) {
  const Component = as ?? 'button';
  return <Component className={`btn btn-${variant} ${className ?? ''}`} {...rest} />;
}
```

```tsx
import { Link } from 'react-router';

<Button onClick={approve}>Approve</Button>                         {/* <button> */}
<Button as="a" href="/help/claims" target="_blank">Help</Button>     {/* <a>, href type-checked */}
<Button as={Link} to="/claims/1002" variant="secondary">Open</Button>  {/* Link, `to` required */}
// <Button as="a" to="/x" />   // type error: <a> has no `to` prop
```

The TypeScript is the tricky part: the props of `as` are merged in, so `href` is only allowed for `as="a"`. Adding refs to polymorphic components makes the types harder still; libraries such as Radix use the **`asChild`** pattern instead (`<Button asChild><Link to="/claims" /></Button>`), which merges props onto the single child element via a `Slot` component.

## 6. Portals: the ConfirmApprove Modal

`createPortal(children, domNode)` renders children into a different DOM node (usually at the end of `<body>`) while keeping them in the same **React** tree: context, state and event bubbling still follow the React tree.

Why: modals, tooltips and dropdowns inside a table cell get clipped by `overflow: hidden` or trapped under `z-index` stacking contexts. Rendering them at body level avoids that.

```tsx
// src/components/ConfirmApproveModal.tsx
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Claim } from '../features/claims/types';
import { formatInr } from '../lib/format';

interface Props { claim: Claim; open: boolean; onConfirm: () => void; onCancel: () => void; }

export function ConfirmApproveModal({ claim, open, onConfirm, onCancel }: Props) {
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    confirmRef.current?.focus();                             // move focus into the dialog
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return createPortal(
    <div className="backdrop" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="confirm-title"
           className="modal" onClick={(e) => e.stopPropagation()}>
        <h2 id="confirm-title">Approve claim {claim.claimId}?</h2>
        <p>{claim.patientName}, {claim.hospitalName}: {formatInr(claim.amount)}</p>
        <button onClick={onCancel}>Cancel</button>
        <button ref={confirmRef} onClick={onConfirm}>Approve</button>
      </div>
    </div>,
    document.body,
  );
}
```

```text
Approve claim 1002?
Ravi Kumar, Lifeline: ₹1,20,000.00
[Cancel] [Approve]
```

- A click inside the portal bubbles to React ancestors (e.g. a table row's `onClick`), even though the DOM parent is `<body>`. Stop propagation if that matters.
- The native `<dialog>` element with `showModal()` gives focus trapping, Escape handling and top-layer rendering for free; it is a good alternative. For full accessibility (focus trap, scroll lock, return focus) use Radix `Dialog` or Headless UI.

## 7. Refs: `forwardRef` History and React 19 Ref as a Prop

Before React 19, `ref` was not a normal prop: function components could not receive it without `forwardRef`.

```tsx
// React 16.3 - 18
const AmountInput = forwardRef<HTMLInputElement, InputProps>(function AmountInput(props, ref) {
  return <input ref={ref} type="number" {...props} />;
});
```

```tsx
// React 19
function AmountInput({ ref, ...props }: InputProps & { ref?: React.Ref<HTMLInputElement> }) {
  return <input ref={ref} type="number" {...props} />;
}

// parent
const amountRef = useRef<HTMLInputElement>(null);
<AmountInput ref={amountRef} />
<button onClick={() => amountRef.current?.focus()}>Edit amount</button>
```

**`useImperativeHandle`** exposes a limited API instead of the raw DOM node:

```tsx
interface ClaimFormHandle { reset: () => void; focusAmount: () => void; }

function ClaimForm({ ref }: { ref?: React.Ref<ClaimFormHandle> }) {
  const amountRef = useRef<HTMLInputElement>(null);
  const [amount, setAmount] = useState('');
  useImperativeHandle(ref, () => ({
    reset: () => setAmount(''),
    focusAmount: () => amountRef.current?.focus(),
  }), []);
  return <input ref={amountRef} value={amount} onChange={(e) => setAmount(e.target.value)} />;
}
```

Use refs as an escape hatch (focus, scroll, measuring, third-party widgets), not to read or set data that should flow through props and state. Class components still do not receive `ref` as a prop (the ref points to the instance).

## 8. Headless Components

A headless component provides **behaviour, state and accessibility** but **no styles**. You supply all markup and CSS (often Tailwind). This splits "how it works" from "how it looks".

| Library | Provides | Notes |
| --- | --- | --- |
| Radix UI Primitives | Dialog, DropdownMenu, Tabs, Popover, Tooltip, Select... | Unstyled, accessible, `asChild`; basis of shadcn/ui |
| Headless UI | Menu, Listbox, Combobox, Dialog, Switch | From the Tailwind CSS team |
| React Aria (Adobe) | Hooks and components with deep a11y and i18n | Very thorough, heavier API |
| TanStack Table | Sorting, filtering, paging, grouping logic for tables | You render `<table>` yourself |
| Downshift | Combobox/autocomplete logic | Hooks API |

```tsx
// TanStack Table: logic from the hook, markup from you
import { useReactTable, getCoreRowModel, getSortedRowModel, flexRender,
         createColumnHelper, type SortingState } from '@tanstack/react-table';

const col = createColumnHelper<Claim>();
const columns = [
  col.accessor('claimId', { header: 'ID' }),
  col.accessor('patientName', { header: 'Patient' }),
  col.accessor('amount', { header: 'Amount', cell: (c) => formatInr(c.getValue()) }),
  col.accessor('status', { header: 'Status' }),
];

function ClaimsGrid({ claims }: { claims: Claim[] }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data: claims, columns, state: { sorting }, onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  });
  return (
    <table>
      <thead>{table.getHeaderGroups().map((hg) => (
        <tr key={hg.id}>{hg.headers.map((h) => (
          <th key={h.id} onClick={h.column.getToggleSortingHandler()}>
            {flexRender(h.column.columnDef.header, h.getContext())}
          </th>))}
        </tr>))}
      </thead>
      <tbody>{table.getRowModel().rows.map((r) => (
        <tr key={r.id}>{r.getVisibleCells().map((c) => (
          <td key={c.id}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>))}
        </tr>))}
      </tbody>
    </table>
  );
}
```

Note that `onSortingChange: setSorting` is the controllable pattern from section 4 again.

**Headless as a custom hook:** the simplest headless component in your own code is a hook that returns state and prop getters, e.g. `useDisclosure()` returning `{ isOpen, open, close, toggle, getButtonProps }`.

## 9. Slots via Props

Instead of one `children`, accept several named `ReactNode` props for distinct regions. This is the React version of named slots in Vue/Web Components or `RenderFragment` parameters in Blazor.

```tsx
// src/components/Card.tsx
interface CardProps {
  title: ReactNode;
  actions?: ReactNode;     // top-right slot
  footer?: ReactNode;      // bottom slot
  children: ReactNode;     // body slot
}

export function Card({ title, actions, footer, children }: CardProps) {
  return (
    <section className="card">
      <header><h3>{title}</h3>{actions && <div className="card-actions">{actions}</div>}</header>
      <div className="card-body">{children}</div>
      {footer && <footer>{footer}</footer>}
    </section>
  );
}
```

```tsx
<Card
  title={`Claim ${claim.claimId}`}
  actions={<RequireRole roles={['ClaimsOfficer', 'Admin']}><Button>Approve</Button></RequireRole>}
  footer={<small>Submitted {claim.claimDate}</small>}
>
  <ClaimSummary claim={claim} />
</Card>
```

Slots are simpler than compound components when regions are fixed and there is no shared state.

## 10. Provider Pattern

Wrap part of the tree in a context provider and expose a custom hook. Used for theme, auth info, feature flags, a toast system, or a per-page selection.

```tsx
// src/features/claims/ClaimSelectionContext.tsx
const ClaimSelectionContext = createContext<{
  selected: Set<number>; toggle: (id: number) => void; clear: () => void;
} | null>(null);

export function ClaimSelectionProvider({ children }: { children: ReactNode }) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const value = useMemo(() => ({
    selected,
    toggle: (id: number) => setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    }),
    clear: () => setSelected(new Set()),
  }), [selected]);
  return <ClaimSelectionContext value={value}>{children}</ClaimSelectionContext>;
}

export function useClaimSelection() {
  const ctx = use(ClaimSelectionContext);
  if (!ctx) throw new Error('useClaimSelection must be used within ClaimSelectionProvider');
  return ctx;
}
```

- Memoise the `value` so consumers do not re-render on every provider render (or let the React Compiler do it).
- Split contexts that change at different rates (state vs actions).
- For app-wide, frequently updated state, Redux or Zustand scale better than context (see Context API vs Redux).
- `<Provider store={store}>` from React-Redux is itself this pattern.

## 11. Container / Presentational Revisited

The classic split (Dan Abramov, 2015): **containers** fetch data and handle logic, **presentational** components receive props and render. Abramov later said hooks make the strict split unnecessary, but the idea is still useful for testing and reuse.

```tsx
// Container: data + logic
export function PendingClaimsContainer() {
  const { data, isLoading } = useGetClaimsQuery({ status: 'Pending', page: 1, pageSize: 20 });
  const [approve] = useApproveClaimMutation();
  if (isLoading) return <ClaimsTableSkeleton />;
  return <PendingClaimsTable claims={data?.items ?? []}
           onApprove={(c) => approve({ id: c.claimId, approvedAmount: c.amount })} />;
}

// Presentational: pure props -> UI, easy to test and to show in Storybook
export function PendingClaimsTable({ claims, onApprove }:
  { claims: Claim[]; onApprove: (c: Claim) => void }) { ... }
```

Today the "container" is often just a **custom hook** (`usePendingClaims()`), and the component calls it directly. Keep presentational components free of Redux and fetch calls when you want them reusable across pages and easy to test with plain props.

## 12. When to Use Each Pattern

| Pattern | Use when | Avoid when | Example |
| --- | --- | --- | --- |
| Compound components | Related parts share state; consumers need layout freedom | Fixed layout, no shared state | `Tabs`, `Accordion`, `DataTable` columns |
| Render props | Parent must control rendering at a specific spot | Just sharing logic (use a hook) | `renderRow` in a virtual list |
| Custom hook | Sharing stateful logic | Need to inject markup | `useDebouncedValue`, `useHasRole` |
| HOC | Wrapping many components the same way, legacy code | New code where a hook works | `memo`, old `connect()`, `withRole` |
| Controlled | Parent needs the value live | Simple forms | Filter bound to URL params |
| Controllable | Building reusable library components | App-specific one-offs | `StatusFilter`, design-system inputs |
| Polymorphic `as` / `asChild` | Same styling on different elements | Simple single-element components | `Button as={Link}` |
| Portal | Escaping overflow/z-index | Content that belongs in normal flow | Modals, tooltips, toasts |
| Ref as prop / `useImperativeHandle` | Focus, scroll, measure, imperative widgets | Passing data | `AmountInput`, `ClaimForm.reset()` |
| Headless library | Need accessibility + full styling control | Off-the-shelf look is fine | Radix Dialog, TanStack Table |
| Slots | Fixed named regions | Regions share state | `Card` with `actions`, `footer` |
| Provider | Subtree-wide values | High-frequency global state | Auth info, selection, theme |
| Container/presentational | Testability, Storybook, reuse | Tiny components | `PendingClaimsTable` |

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Compound components share state through context and give consumers layout freedom; guard the context with a clear error.
- Render props pass a function that renders; hooks replaced most uses, but `renderX` props remain useful.
- HOCs wrap components (decorator pattern); drawbacks are wrapper hell, prop collisions and indirection.
- Controlled = parent owns value; uncontrolled = component/DOM owns it; controllable supports both via `value`/`defaultValue`/`onChange`.
- Polymorphic components take `as`; type them with `ElementType` and `ComponentPropsWithoutRef<E>`, or use `asChild`.
- Portals render into another DOM node but keep React context and event bubbling.
- In React 19, `ref` is a normal prop; `forwardRef` is legacy.
- Headless libraries give behaviour and accessibility without styles.
- Slots are multiple `ReactNode` props; the provider pattern is context + custom hook.
- Container/presentational still helps testing, but a custom hook is usually the "container" now.

**Cheat sheet**

```tsx
// Compound
const Ctx = createContext<V | null>(null);
function Tabs({ children }) { const [a, setA] = useState('x'); return <Ctx value={{ a, setA }}>{children}</Ctx>; }
Tabs.Tab = Tab;   // reads use(Ctx)

// Render prop
<DataLoader url={u} render={({ data, loading }) => ...} />

// HOC
const Guarded = withRole(Component, ['Admin']);

// Controllable
const [v, setV] = useControllableState({ value, defaultValue, onChange });

// Polymorphic
function Button<E extends ElementType = 'button'>({ as, ...rest }: ButtonProps<E>) {
  const C = as ?? 'button'; return <C {...rest} />;
}

// Portal
return createPortal(<div role="dialog">...</div>, document.body);

// Ref as prop (React 19)
function Input({ ref, ...p }: React.ComponentProps<'input'>) { return <input ref={ref} {...p} />; }
useImperativeHandle(ref, () => ({ focus: () => inner.current?.focus() }), []);

// Slots
<Card title="Claim 1002" actions={<Button>Approve</Button>} footer={<small/>}>body</Card>
```

**Checklist**

- [ ] Build `Tabs` as compound components with context and a guard hook
- [ ] Write a render-prop `DataLoader` and the equivalent hook
- [ ] Write `withRole` and list HOC drawbacks
- [ ] Implement `useControllableState` and a controllable `StatusFilter`
- [ ] Type a polymorphic `Button` with `as`
- [ ] Build the ConfirmApprove modal with `createPortal`
- [ ] Convert a `forwardRef` component to ref-as-prop
- [ ] Render a sortable claims table with TanStack Table
- [ ] Choose the right pattern for a given scenario using the table

**Interview questions (short answers)**

1. **What are compound components?** A group of components that share implicit state via context, like `Tabs`, `Tabs.List`, `Tabs.Tab`, `Tabs.Panel`.
2. **What is a render prop?** A function prop the component calls to render, passing its internal state.
3. **Why did hooks replace most render props and HOCs?** Hooks share logic without extra components, nesting or prop collisions, and compose naturally.
4. **What is a HOC?** A function that takes a component and returns an enhanced component, like a decorator.
5. **Drawbacks of HOCs?** Wrapper hell, prop name collisions, unclear prop origins, complex typing, must not be created during render.
6. **Controlled vs uncontrolled component?** Controlled: value comes from props/state via `value`+`onChange`. Uncontrolled: the component/DOM keeps the value, read via ref or form data.
7. **What is a controllable component?** One that is controlled if `value` is passed, otherwise uncontrolled using `defaultValue`.
8. **What is a polymorphic component?** One whose rendered element is chosen by an `as` prop, with props typed according to that element.
9. **What is a portal and why use it?** Rendering children into a different DOM node (e.g. `body`) to escape overflow/z-index, while staying in the React tree.
10. **Do events bubble out of a portal?** Yes, through the React tree, not the DOM tree.
11. **Is `forwardRef` needed in React 19?** No for function components; `ref` is a regular prop.
12. **What does `useImperativeHandle` do?** Customises what a parent's ref sees, exposing methods instead of the DOM node.
13. **What is a headless component?** Logic, state and accessibility without styling, e.g. Radix, Headless UI, TanStack Table.
14. **Slots vs compound components?** Slots are named `ReactNode` props for fixed regions; compound components share state and allow free composition.
15. **Is container/presentational still relevant?** The idea is: keep presentational components pure for testing and reuse; the container is now usually a custom hook.
