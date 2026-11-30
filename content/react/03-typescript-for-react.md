# TypeScript for React

The TypeScript you need for React apps: basic and union types, interfaces vs type aliases, generics, utility types, narrowing and discriminated unions, and how to type props, children, events, hooks and API results in the Claims Portal, with C# comparisons throughout.

## 1. Why TypeScript

TypeScript is JavaScript plus a **static type system**. The compiler (`tsc`, or Vite via esbuild) checks types and then **erases** them: the browser runs plain JavaScript.

| Benefit | Example in the Claims Portal |
| --- | --- |
| Catch errors before running | `claim.patientname` (typo) fails at compile time |
| IntelliSense and safe refactoring | Rename `approvedAmount` across every component |
| Documents component contracts | `ClaimCardProps` says exactly what a component needs |
| Models the API | `Claim`, `PagedResult<Claim>` mirror the .NET DTOs |
| Exhaustive checks | Forgetting the `'Settled'` case in a switch is an error |

**C# vs TypeScript at a glance**

| | C# | TypeScript |
| --- | --- | --- |
| Typing | Nominal (names matter) | **Structural** (shape matters) |
| At runtime | Types exist (reflection) | Types erased; no runtime checks |
| Null safety | Nullable reference types | `strictNullChecks` |
| Checked by | Compiler, always | Compiler; `any` turns checking off |

**Structural typing** means any object with the right shape fits, regardless of declared type name:

```ts
interface HasId { claimId: number }
const c = { claimId: 1001, status: 'Settled' };
const x: HasId = c;   // OK: c has claimId. In C# this needs an explicit interface implementation.
```

**Important:** types are erased, so data from `fetch` is **not** validated at run time. If the API returns something different, TypeScript will not notice. Use a runtime validator like **Zod** for untrusted input (see the Forms pages).

## 2. Basic Types

```ts
let claimId: number = 1001;           // all numbers (no int/decimal split): use number
let policyNo: string = 'POL-1001';
let isActive: boolean = true;
let notSet: null = null;
let missing: undefined = undefined;
let big: bigint = 9007199254740993n;

let ids: number[] = [1001, 1002];     // or Array<number>
let pair: [number, string] = [1001, 'Settled'];   // tuple

let amount = 45000;                   // inferred as number: prefer inference for locals

function total(amounts: number[]): number {        // parameter and return types
  return amounts.reduce((s, a) => s + a, 0);
}

function log(msg: string): void { console.log(msg); }
function fail(msg: string): never { throw new Error(msg); }   // never returns

const lookup: { [policyNo: string]: number } = {};             // index signature
```

| C# | TypeScript |
| --- | --- |
| `int`, `long`, `double`, `decimal` | `number` (64-bit float) |
| `string`, `bool` | `string`, `boolean` |
| `int[]`, `List<int>` | `number[]` / `Array<number>` |
| `(int, string)` | `[number, string]` |
| `void` | `void` |
| `object` / `dynamic` | `unknown` / `any` |
| `Dictionary<string, int>` | `Record<string, number>` / `Map<string, number>` |

**Money note:** `number` is a double. For display and simple sums of INR amounts it is fine; do authoritative money maths on the server (C# `decimal`).

## 3. Type Aliases vs Interfaces

Both describe object shapes.

```ts
// Interface
export interface Claim {
  claimId: number;
  policyNo: string;
  patientName: string;
  hospitalName: string;
  claimDate: string;
  amount: number;
  approvedAmount: number | null;
  status: ClaimStatus;
}

// Type alias
export type ClaimSummary = {
  claimId: number;
  status: ClaimStatus;
};

// Extending
interface ClaimWithNotes extends Claim { notes: string[] }
type ClaimWithNotes2 = Claim & { notes: string[] };       // intersection
```

| | `interface` | `type` |
| --- | --- | --- |
| Object shapes | Yes | Yes |
| Unions, tuples, primitives, mapped types | No | Yes (`type Status = 'A' \| 'B'`) |
| Extend | `extends` | `&` intersection |
| Declaration merging | Yes (two declarations merge) | No (duplicate is an error) |
| Error messages | Often clearer | Fine |

**Rule of thumb used in this section:** `interface` for object shapes (props, DTOs), `type` for unions, function types and anything computed. Consistency matters more than the choice.

## 4. Union and Literal Types

A **literal type** is a type with exactly one value; a **union** (`|`) allows one of several types.

```ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';
export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
type SortDir = 'asc' | 'desc';

let s: ClaimStatus = 'Pending';
// s = 'Closed';         // Error: '"Closed"' is not assignable to type 'ClaimStatus'

type StatusFilter = ClaimStatus | 'All';           // extend a union
type Id = number | string;
type ApprovedAmount = number | null;
```

**C# comparison:** `ClaimStatus` is like `enum ClaimStatus { Pending, Approved, Rejected, Settled }`, but the values *are* the strings, which is exactly what the API sends if you add `JsonStringEnumConverter` on the .NET side. Without that converter, .NET sends enums as numbers (0 to 3), so configure the API to send strings.

## 5. Optional, Readonly and Null

```ts
interface ClaimQuery {
  status?: ClaimStatus;          // optional: ClaimStatus | undefined
  hospitalId?: number;
  page: number;
  pageSize: number;
  sortBy?: keyof Claim;          // 'claimId' | 'policyNo' | ... | 'status'
  sortDir?: SortDir;
}

interface Hospital {
  readonly hospitalId: number;   // cannot be reassigned after creation
  name: string;
  city: string;
}

const ids: readonly number[] = [1001, 1002];   // or ReadonlyArray<number>
// ids.push(1003);                              // Error: no push on readonly array

function show(c: Claim) {
  const approved = c.approvedAmount ?? 0;       // number | null -> number
  const len = c.patientName!.length;            // ! non-null assertion: "trust me" (avoid)
}
```

| C# | TypeScript |
| --- | --- |
| `decimal? ApprovedAmount` | `approvedAmount: number \| null` |
| Optional parameter `int page = 1` | `page = 1` or `page?: number` |
| `readonly` field / `init` | `readonly` property |
| `IReadOnlyList<T>` | `readonly T[]` |
| `x!` (null-forgiving) | `x!` |

`?` (optional) means the property may be **absent** (`undefined`); `| null` means it is present but empty. The API sends `"approvedAmount": null`, so use `number | null` there.

## 6. Generics

Same idea as C# generics (see the C# Generics page): write a type or function once for any `T`.

```ts
export interface PagedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
}

const result: PagedResult<Claim> = {
  items: [/* claims */],
  page: 1, pageSize: 10, totalCount: 7, totalPages: 1,
};

// Generic function
async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json() as Promise<T>;            // the cast is unchecked at runtime
}
const page = await getJson<PagedResult<Claim>>(`${import.meta.env.VITE_API_URL}/api/claims?page=1`);

// Constraints (like where T : ...)
function byId<T extends { claimId: number }>(items: T[], id: number): T | undefined {
  return items.find(i => i.claimId === id);
}

// keyof constraint: a type-safe sort
function sortBy<T, K extends keyof T>(items: T[], key: K, dir: SortDir = 'asc'): T[] {
  const m = dir === 'asc' ? 1 : -1;
  return items.toSorted((a, b) => (a[key] < b[key] ? -m : a[key] > b[key] ? m : 0));
}
sortBy(claims, 'amount', 'desc');
// sortBy(claims, 'amout');                   // Error: not a key of Claim

// Default type parameter
interface ApiResponse<T = unknown> { data: T; status: number }
```

| C# | TypeScript |
| --- | --- |
| `class PagedResult<T>` | `interface PagedResult<T>` |
| `where T : IHasId` | `T extends HasId` |
| `where T : class` | No direct equivalent (`T extends object`) |
| `Task<T>` | `Promise<T>` |
| `default(T)` | No equivalent (types are erased) |

## 7. Utility Types

Built-in generic types that transform other types.

```ts
type ClaimPatch     = Partial<Claim>;                              // all props optional
type ClaimKeyInfo   = Pick<Claim, 'claimId' | 'status' | 'amount'>; // only these
type NewClaimForm   = Omit<Claim, 'claimId' | 'status' | 'approvedAmount'>; // all except
type StrictClaim    = Required<ClaimQuery>;                          // all required
type FrozenClaim    = Readonly<Claim>;                               // all readonly
type StatusColors   = Record<ClaimStatus, string>;                   // map every key
type NonNullAmount  = NonNullable<Claim['approvedAmount']>;          // number
type OpenStatus     = Exclude<ClaimStatus, 'Settled' | 'Rejected'>;  // 'Pending' | 'Approved'
type Closed         = Extract<ClaimStatus, 'Settled' | 'Rejected'>;  // 'Settled' | 'Rejected'
type ClaimAmount    = Claim['amount'];                               // indexed access: number

const statusColors: StatusColors = {
  Pending: '#b45309',
  Approved: '#047857',
  Rejected: '#b91c1c',
  Settled: '#1d4ed8',          // leaving one out is a compile error
};

function updateClaim(id: number, changes: Partial<Claim>) { /* ... */ }

// Types from values and functions
function createInitialFilters() { return { status: 'All' as StatusFilter, page: 1 }; }
type Filters      = ReturnType<typeof createInitialFilters>;          // { status: StatusFilter; page: number }
type FetchArgs    = Parameters<typeof getJson>;                       // [url: string]
type ClaimsPage   = Awaited<ReturnType<typeof fetchClaims>>;          // unwrap Promise
```

`ReturnType<typeof store.getState>` is exactly how Redux Toolkit derives `RootState` (see the Redux Toolkit pages).

## 8. Narrowing and Discriminated Unions

**Narrowing** = TypeScript refines a union type inside an `if`.

```ts
function display(value: number | string | null) {
  if (value === null) return '-';                // null removed
  if (typeof value === 'number') return formatInr(value);   // number
  return value.toUpperCase();                    // string
}

if (Array.isArray(x)) { /* x is an array */ }
if ('errors' in problem) { /* problem has errors */ }
if (err instanceof Error) { console.error(err.message); }

// Custom type guard (like C# pattern 'is')
function isClaim(x: unknown): x is Claim {
  return typeof x === 'object' && x !== null && 'claimId' in x && 'status' in x;
}
```

**Discriminated union**: each member has a common literal field (the **discriminant**). The best way to model async request state.

```ts
export type RequestState<T> =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'success'; data: T }
  | { status: 'error'; error: string };

function ClaimsView({ state }: { state: RequestState<Claim[]> }) {
  switch (state.status) {
    case 'idle':    return null;
    case 'loading': return <p>Loading claims...</p>;
    case 'error':   return <p role="alert">{state.error}</p>;            // error available only here
    case 'success': return <ClaimsTable claims={state.data} />;         // data available only here
  }
}
```

This makes impossible states unrepresentable: you cannot have `loading: true` and `data` and `error` at once, which happens with three separate booleans.

**Exhaustiveness check with `never`**

```ts
function statusLabel(s: ClaimStatus): string {
  switch (s) {
    case 'Pending':  return 'Awaiting review';
    case 'Approved': return 'Approved, payment due';
    case 'Rejected': return 'Rejected';
    case 'Settled':  return 'Paid';
    default: {
      const unreachable: never = s;    // compile error if a new status is added and not handled
      return unreachable;
    }
  }
}
```

**C# comparison:** like a `switch` expression over a sealed record hierarchy with pattern matching, where the compiler warns about missing cases.

## 9. `unknown` vs `any`

| | `any` | `unknown` |
| --- | --- | --- |
| Assign anything to it | Yes | Yes |
| Use it without checks | Yes (no type checking at all) | No: must narrow first |
| Safety | Off | On |
| C# analogy | `dynamic` | `object` |

```ts
function parseError(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Unknown error';
}

try { await approveClaim(1002, 120000); }
catch (err) {                   // err is unknown in strict mode (useUnknownInCatchVariables)
  setError(parseError(err));
}

const data: unknown = await res.json();
// data.items;                  // Error: narrow or validate first (e.g. Zod schema.parse(data))
```

Rule: **never `any` in app code**. Use `unknown` and narrow. ESLint's `@typescript-eslint/no-explicit-any` enforces it.

## 10. Typing Props and Children

```tsx
import type { PropsWithChildren, ReactNode } from 'react';
import type { Claim } from './types';

interface ClaimCardProps {
  claim: Claim;
  compact?: boolean;                               // optional prop
  onApprove?: (claimId: number) => void;           // callback prop
  onSelect: (claim: Claim) => void;
}

export function ClaimCard({ claim, compact = false, onApprove, onSelect }: ClaimCardProps) {
  return (
    <article onClick={() => onSelect(claim)}>
      <h3>{claim.patientName}</h3>
      {!compact && <p>{claim.hospitalName}</p>}
      {onApprove && claim.status === 'Pending' && (
        <button onClick={() => onApprove(claim.claimId)}>Approve</button>
      )}
    </article>
  );
}

// children: explicit
interface CardProps {
  title: string;
  children: ReactNode;            // anything renderable: JSX, string, number, null, arrays
  footer?: ReactNode;             // "slot" props are also ReactNode
}

// children: via helper
type PanelProps = PropsWithChildren<{ title: string }>;   // adds children?: ReactNode

// Extend native element props
interface ButtonProps extends React.ComponentProps<'button'> {
  variant?: 'primary' | 'danger';
}
function Button({ variant = 'primary', ...rest }: ButtonProps) {
  return <button className={`btn btn-${variant}`} {...rest} />;
}
```

**Avoid `React.FC`.** `const ClaimCard: React.FC<Props> = ...` works, but plain functions with typed parameters are the community default and give better generics support. `JSX.Element` is the return type of a component; `ReactNode` is the wider "anything renderable" type for props.

## 11. Event Types

```tsx
import type { ChangeEvent, FormEvent, MouseEvent, KeyboardEvent } from 'react';

function ClaimSearch({ onSearch }: { onSearch: (term: string) => void }) {
  const [term, setTerm] = useState('');

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => setTerm(e.target.value);
  const handleSelect = (e: ChangeEvent<HTMLSelectElement>) => console.log(e.target.value);
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    onSearch(term);
  };
  const handleKey = (e: KeyboardEvent<HTMLInputElement>) => { if (e.key === 'Escape') setTerm(''); };
  const handleClick = (e: MouseEvent<HTMLButtonElement>) => e.stopPropagation();

  return (
    <form onSubmit={handleSubmit}>
      <input value={term} onChange={handleChange} onKeyDown={handleKey} />
      <button type="submit" onClick={handleClick}>Search</button>
    </form>
  );
}
```

**Tip:** write the handler inline first (`onChange={e => ...}`), hover `e` in VS Code to see its type, then extract it. All of these are React's **synthetic event** types (imported from `react`), not the DOM's own `Event` types.

| Event | Type |
| --- | --- |
| Text input change | `ChangeEvent<HTMLInputElement>` |
| Select change | `ChangeEvent<HTMLSelectElement>` |
| Textarea change | `ChangeEvent<HTMLTextAreaElement>` |
| Form submit | `FormEvent<HTMLFormElement>` |
| Button click | `MouseEvent<HTMLButtonElement>` |
| Key press | `KeyboardEvent<HTMLInputElement>` |
| Focus/blur | `FocusEvent<HTMLInputElement>` |
| Handler prop type | `React.ChangeEventHandler<HTMLInputElement>` |

## 12. Typing Hooks

```tsx
// useState: inferred from the initial value
const [page, setPage] = useState(1);                              // number
const [status, setStatus] = useState<StatusFilter>('All');        // widen the literal
const [claims, setClaims] = useState<Claim[]>([]);                // [] alone infers never[]
const [selected, setSelected] = useState<Claim | null>(null);     // null initial needs the union
const [state, setState] = useState<RequestState<Claim[]>>({ status: 'idle' });

// useRef: DOM ref (initial null, React fills it) vs mutable value
const inputRef = useRef<HTMLInputElement>(null);    // RefObject<HTMLInputElement | null>
inputRef.current?.focus();
const timerRef = useRef<number | undefined>(undefined);   // React 19 types require an argument
timerRef.current = window.setTimeout(() => {}, 500);

// useReducer with a discriminated union of actions
type FilterState = { status: StatusFilter; page: number; search: string };
type FilterAction =
  | { type: 'setStatus'; status: StatusFilter }
  | { type: 'setSearch'; search: string }
  | { type: 'nextPage' }
  | { type: 'reset' };

const initialFilters: FilterState = { status: 'All', page: 1, search: '' };

function filterReducer(state: FilterState, action: FilterAction): FilterState {
  switch (action.type) {
    case 'setStatus': return { ...state, status: action.status, page: 1 };
    case 'setSearch': return { ...state, search: action.search, page: 1 };
    case 'nextPage':  return { ...state, page: state.page + 1 };
    case 'reset':     return initialFilters;
  }
}

const [filters, dispatch] = useReducer(filterReducer, initialFilters);
dispatch({ type: 'setStatus', status: 'Pending' });
// dispatch({ type: 'setStatus' });   // Error: status is required

// Context
const AuthContext = createContext<AuthContextValue | null>(null);
```

## 13. `as const`, Enums vs Unions

**`as const`** makes a value deeply readonly with literal types, so you can derive types from data:

```ts
export const CLAIM_STATUSES = ['Pending', 'Approved', 'Rejected', 'Settled'] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];   // 'Pending' | 'Approved' | ...

// Now the dropdown options and the type can never drift apart
<select>{CLAIM_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}</select>

const ROUTES = { claims: '/claims', login: '/login' } as const;
type RoutePath = (typeof ROUTES)[keyof typeof ROUTES];       // '/claims' | '/login'
```

**Enums vs union types**

```ts
enum ClaimStatusEnum { Pending = 'Pending', Approved = 'Approved' }   // generates runtime JS object
type ClaimStatusUnion = 'Pending' | 'Approved';                         // zero runtime cost
```

| | `enum` | String-literal union |
| --- | --- | --- |
| Runtime code | Yes (an object) | None |
| Works with `erasableSyntaxOnly` / Node type stripping | No | Yes |
| JSON from API matches directly | Only string enums | Yes |
| Iterate values | `Object.values(Enum)` | Use an `as const` array |
| Familiar to C# devs | Yes | Less so |

Modern React codebases prefer **unions + `as const` arrays**. Vite's `react-ts` template enables `erasableSyntaxOnly` in newer versions, which flags enums.

## 14. tsconfig Strict Mode

Vite's template splits config into `tsconfig.json` (references), `tsconfig.app.json` (your `src`) and `tsconfig.node.json` (`vite.config.ts`). Key options in `tsconfig.app.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2023", "DOM", "DOM.Iterable"],
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "strict": true,
    "noUnusedLocals": true,
    "noUnusedParameters": true,
    "noFallthroughCasesInSwitch": true,
    "noUncheckedIndexedAccess": true,
    "verbatimModuleSyntax": true,
    "noEmit": true,
    "baseUrl": ".",
    "paths": { "@/*": ["src/*"] }
  },
  "include": ["src"]
}
```

| Option | Effect |
| --- | --- |
| `strict` | Turns on `strictNullChecks`, `noImplicitAny`, `strictFunctionTypes`, `useUnknownInCatchVariables` and more. Always on |
| `strictNullChecks` | `null`/`undefined` are separate types (like C# nullable reference types with warnings as errors) |
| `noImplicitAny` | Parameters without types are errors |
| `noUncheckedIndexedAccess` | `claims[0]` is `Claim \| undefined` (optional, recommended) |
| `verbatimModuleSyntax` | Type-only imports must use `import type` |
| `noEmit` | `tsc` only type-checks; Vite does the transpiling |

**Vite does not type-check during `npm run dev`**; it strips types for speed. Errors show in the editor and in `npm run build` (which runs `tsc -b` first).

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- TypeScript types are erased at compile time; API data is not validated at runtime unless you use something like Zod.
- TypeScript is structural: shape matters, not the declared name.
- Use `interface` for object shapes, `type` for unions and computed types.
- Model fixed values with string-literal unions (`ClaimStatus`), prefer them over `enum`.
- `?` means may be absent; `| null` means present but empty. Match what the API sends.
- Discriminated unions (`RequestState<T>`) remove impossible states; `never` checks exhaustiveness.
- Prefer `unknown` to `any`, and narrow before use.
- Type props with an interface and destructure in the parameter list; `children: ReactNode`.
- `useState<Claim[]>([])` and `useState<Claim | null>(null)` need explicit generics.
- Keep `strict: true`. Vite dev does not type-check; `npm run build` does.

**Cheat sheet**

```tsx
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';
export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number }
export type RequestState<T> =
  | { status: 'idle' } | { status: 'loading' }
  | { status: 'success'; data: T } | { status: 'error'; error: string };

type NewClaim   = Omit<Claim, 'claimId' | 'status' | 'approvedAmount'>;
type ClaimPatch = Partial<Claim>;
type Colors     = Record<ClaimStatus, string>;
type RootState  = ReturnType<typeof store.getState>;

interface ClaimCardProps { claim: Claim; onApprove?: (id: number) => void; children?: React.ReactNode }
function ClaimCard({ claim, onApprove, children }: ClaimCardProps) { /* ... */ }

const onChange = (e: React.ChangeEvent<HTMLInputElement>) => setTerm(e.target.value);
const onSubmit = (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); };

const [claims, setClaims] = useState<Claim[]>([]);
const inputRef = useRef<HTMLInputElement>(null);
const STATUSES = ['Pending', 'Approved', 'Rejected', 'Settled'] as const;
function assertNever(x: never): never { throw new Error(`Unexpected: ${x}`); }
```

**Checklist**

- [ ] Write the `Claim`, `ClaimStatus` and `PagedResult<T>` types from memory
- [ ] Explain interface vs type alias
- [ ] Use `Partial`, `Pick`, `Omit`, `Record` and `ReturnType`
- [ ] Model request state as a discriminated union and switch on it
- [ ] Add an exhaustive `never` check
- [ ] Type a component's props, including callbacks and children
- [ ] Type change and submit event handlers
- [ ] Type `useState`, `useRef` and `useReducer` correctly
- [ ] Explain `unknown` vs `any`
- [ ] Explain why enums are often avoided in favour of unions

**Interview questions (short answers)**

1. **Why use TypeScript with React?** Compile-time error checking, IntelliSense, safe refactoring and self-documenting component contracts.
2. **Does TypeScript check types at runtime?** No; types are erased. Validate external data with a runtime library like Zod.
3. **Interface vs type alias?** Both describe shapes; interfaces support declaration merging and `extends`; types support unions, tuples and mapped/conditional types.
4. **What is structural typing?** Compatibility is decided by shape, not by name or explicit implementation.
5. **What is a discriminated union?** A union of object types sharing a literal property used to narrow to one member, e.g. `status: 'loading' | 'success'`.
6. **`unknown` vs `any`?** `any` disables checking; `unknown` accepts anything but must be narrowed before use.
7. **What do `Partial`, `Pick` and `Omit` do?** Make all properties optional; keep only listed properties; keep all except listed properties.
8. **How do you type children?** `children: React.ReactNode`, or wrap props with `PropsWithChildren<P>`.
9. **How do you type an input change handler?** `(e: React.ChangeEvent<HTMLInputElement>) => void`.
10. **Why does `useState([])` cause problems?** It infers `never[]`; write `useState<Claim[]>([])`.
11. **What does `as const` do?** Makes a value readonly with literal types, so you can derive union types from arrays or objects.
12. **Enum or union type?** Unions: no runtime code, match JSON strings directly, work with type-stripping tools. Enums generate runtime objects.
13. **What is the `never` type used for?** Values that cannot exist: exhaustiveness checks and functions that always throw.
14. **What does `strict` enable?** `strictNullChecks`, `noImplicitAny`, `strictFunctionTypes`, `useUnknownInCatchVariables` and other strict checks.
15. **Should you use `React.FC`?** Not needed; typed function parameters are simpler and the common convention.
