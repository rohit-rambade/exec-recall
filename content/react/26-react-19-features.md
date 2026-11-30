# React 19 Features

What changed in React 19 and how it simplifies the Claims Portal: Actions and the new form hooks (`useActionState`, `useFormStatus`, `useOptimistic`), the `use()` API, ref as a prop, `<Context>` as a provider, document metadata, resource preloading, better error reporting, and what to watch for when upgrading from React 18.

## 1. Overview

React 19.0 shipped in December 2024; 19.1 and 19.2 followed in 2025 with smaller additions (for example `<Activity>` and `useEffectEvent` in 19.2). The headline theme is **Actions**: first-class support for async updates (pending state, errors, optimistic updates, forms).

| Feature | Package | One-line summary |
| --- | --- | --- |
| Actions (async transitions) | `react` | `startTransition(async () => ...)` tracks pending state for async work |
| `useActionState` | `react` | Runs an action, returns `[state, dispatch, isPending]` (replaced canary `useFormState`) |
| `useFormStatus` | `react-dom` | A child of a `<form>` reads its pending state |
| `useOptimistic` | `react` | Show the expected result immediately, roll back automatically |
| `<form action={fn}>` | `react-dom` | Pass a function as a form action; form resets after success |
| `use(promise / context)` | `react` | Read a promise (suspends) or context, even conditionally |
| ref as a prop | `react` | Function components receive `ref` like any prop; `forwardRef` not needed |
| Ref cleanup functions | `react-dom` | A ref callback can return a cleanup |
| `<Context value>` as provider | `react` | `<ThemeContext value="dark">` instead of `.Provider` |
| Document metadata | `react-dom` | `<title>`, `<meta>`, `<link>` rendered anywhere are hoisted to `<head>` |
| Stylesheets with `precedence`, async scripts | `react-dom` | React orders and dedupes stylesheets and scripts |
| `preload`, `preinit`, `prefetchDNS`, `preconnect` | `react-dom` | Resource hints from components |
| Better errors and hydration diffs | `react-dom` | One log per error, `onCaughtError`/`onUncaughtError` |
| Server Components and Server Actions | framework | Stable in React 19, used through frameworks like Next.js |
| React Compiler | separate | Not part of React 19 itself, but designed for it |

## 2. Actions: Async Functions in Transitions

Before React 19 you managed `isPending`, `error` and the request yourself for every button:

```tsx
// React 18 style
const [isPending, setIsPending] = useState(false);
const [error, setError] = useState<string | null>(null);
async function handleApprove() {
  setIsPending(true);
  setError(null);
  try { await approveClaim(claim.claimId, amount); }
  catch (e) { setError((e as Error).message); }
  finally { setIsPending(false); }
}
```

In React 19, a function passed to `startTransition` may be **async**. React keeps `isPending` true until it settles. Such a function is called an **Action**.

```tsx
import { useTransition } from 'react';

function ApproveButton({ claimId, amount }: { claimId: number; amount: number }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const approve = () => {
    startTransition(async () => {
      const err = await approveClaim(claimId, amount);    // returns error message or null
      if (err) { setError(err); return; }
      navigate(`/claims/${claimId}`);
    });
  };

  return (
    <>
      <button onClick={approve} disabled={isPending}>{isPending ? 'Approving...' : 'Approve'}</button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
```

`approveClaim` here is a small helper in `src/lib/claimsActions.ts` that calls `POST /api/claims/{id}/approve` and returns the ProblemDetails `detail` on failure. In a Redux app you can equally `await dispatch(...).unwrap()` or an RTK Query mutation's `.unwrap()` inside the action.

State updates made **after** an `await` inside a transition may need wrapping in another `startTransition` to be treated as part of the transition; this is a known limitation called out in the React docs.

## 3. `useActionState`: the Approve-Claim Form

```ts
const [state, formAction, isPending] = useActionState(actionFn, initialState);
// actionFn(previousState, formData) => newState  (can be async)
```

```tsx
// src/features/claims/ApproveClaimForm.tsx
import { useActionState } from 'react';
import { useApproveClaimMutation } from './claimsApi';
import type { Claim } from './types';

interface ApproveState { error: string | null; success: boolean; }

export function ApproveClaimForm({ claim }: { claim: Claim }) {
  const [approveClaim] = useApproveClaimMutation();

  const [state, formAction, isPending] = useActionState<ApproveState, FormData>(
    async (_prev, formData) => {
      const approvedAmount = Number(formData.get('approvedAmount'));
      if (!approvedAmount || approvedAmount <= 0) return { error: 'Enter an amount', success: false };
      if (approvedAmount > claim.amount) return { error: 'Cannot exceed claimed amount', success: false };
      try {
        await approveClaim({ id: claim.claimId, approvedAmount }).unwrap();
        return { error: null, success: true };
      } catch (e: any) {
        return { error: e?.data?.detail ?? 'Approval failed', success: false };
      }
    },
    { error: null, success: false },
  );

  return (
    <form action={formAction}>
      <label>
        Approved amount (claimed {claim.amount})
        <input name="approvedAmount" type="number" defaultValue={claim.amount} />
      </label>
      <SubmitButton label="Approve" />
      {state.error && <p role="alert">{state.error}</p>}
      {state.success && <p>Claim {claim.claimId} approved.</p>}
      {isPending && <p>Saving...</p>}
    </form>
  );
}
```

```text
Claim 1002 (Pending, 120000). Enter 150000 -> "Cannot exceed claimed amount"
Enter 100000 -> button shows "Saving...", then "Claim 1002 approved."
```

**Notes**

- The action receives the **previous state** first, then the form data. This is like a reducer that can be async.
- `useActionState` was called `useFormState` (in `react-dom`) during the canary period; that name is deprecated.
- For complex forms with field-level validation, React Hook Form + Zod is still the better tool (see Forms with React Hook Form). `useActionState` shines for small forms and progressive enhancement with Server Actions.
- When an action is passed to `<form action>`, uncontrolled fields are **reset after a successful submission**. Use `defaultValue`, and keep values in state if you need them after submit.

## 4. `useFormStatus`: Submit Button Pending State

`useFormStatus` reads the status of the **parent** `<form>`, so a reusable button can know whether its form is submitting without prop drilling.

```tsx
// src/components/SubmitButton.tsx
import { useFormStatus } from 'react-dom';

export function SubmitButton({ label }: { label: string }) {
  const { pending, data, method, action } = useFormStatus();
  return (
    <button type="submit" disabled={pending}>
      {pending ? `${label}...` : label}
    </button>
  );
}
```

- Imported from **`react-dom`**, not `react`.
- Must be called from a component rendered **inside** the `<form>`; calling it in the component that renders the form returns `pending: false` always.
- `data` is the `FormData` being submitted, handy for showing "Approving 100000...".

## 5. `useOptimistic`: Optimistic Approve

Show the claim as Approved the moment the user clicks; if the API fails, React reverts automatically when the action finishes.

```tsx
// src/features/claims/ClaimStatusCard.tsx
import { useOptimistic, useTransition } from 'react';

export function ClaimStatusCard({ claim }: { claim: Claim }) {
  const [approveClaim] = useApproveClaimMutation();
  const [isPending, startTransition] = useTransition();

  const [optimisticClaim, setOptimisticClaim] = useOptimistic(
    claim,
    (current, approvedAmount: number) => ({ ...current, status: 'Approved' as const, approvedAmount }),
  );

  const approve = () =>
    startTransition(async () => {
      setOptimisticClaim(claim.amount);                     // UI flips immediately
      try {
        await approveClaim({ id: claim.claimId, approvedAmount: claim.amount }).unwrap();
      } catch {
        toast.error(`Could not approve claim ${claim.claimId}`);
      }
      // when the transition ends, optimistic state is dropped and `claim` (from the cache) shows
    });

  return (
    <div>
      <p>Status: {optimisticClaim.status}{isPending && ' (saving)'}</p>
      {optimisticClaim.status === 'Pending' && <button onClick={approve}>Approve</button>}
    </div>
  );
}
```

- The optimistic setter must be called inside a transition or form action.
- The real value (`claim`) must update after success (RTK Query invalidates the `Claim` tag and refetches), otherwise the UI snaps back.
- RTK Query also has its own optimistic pattern via `onQueryStarted` + `updateQueryData` that patches the cache; use that when many components show the same claim. `useOptimistic` is local to one component.

## 6. `<form action>` Integration

```tsx
<form action={async (formData: FormData) => {
  await rejectClaim({ id: claim.claimId, reason: String(formData.get('reason')) }).unwrap();
}}>
  <textarea name="reason" required />
  <SubmitButton label="Reject" />
</form>
```

- `action` (and `formAction` on a `<button>`) can be a function. React calls it in a transition with the `FormData`.
- No `e.preventDefault()` needed.
- `requestFormReset(form)` from `react-dom` resets a form manually (hedge: check docs for usage).
- With Server Actions in Next.js, the same `<form action>` works before JavaScript loads (progressive enhancement).

## 7. The `use()` API

`use` reads the value of a **resource**: a promise or a context. Unlike hooks it can be called inside `if` statements and loops (but still only during render of a component or hook).

**Reading a promise (suspends until resolved)**

```tsx
import { Suspense, use } from 'react';

function HospitalList({ hospitalsPromise }: { hospitalsPromise: Promise<Hospital[]> }) {
  const hospitals = use(hospitalsPromise);         // suspends; throws to error boundary on reject
  return <ul>{hospitals.map((h) => <li key={h.hospitalId}>{h.name}</li>)}</ul>;
}

// Parent: create the promise ONCE (not during each render)
const hospitalsPromise = fetch(`${import.meta.env.VITE_API_URL}/api/hospitals`).then((r) => r.json());

<Suspense fallback={<p>Loading hospitals...</p>}>
  <HospitalList hospitalsPromise={hospitalsPromise} />
</Suspense>
```

The promise must be **stable** (created outside render, in a loader, by a cache, or passed from a Server Component). Creating `fetch()` inside the component that calls `use` makes a new promise every render and loops. In a client-only app, a React Router loader or TanStack Query/RTK Query is usually the better data source; `use` is most useful with Server Components and framework loaders.

**Reading context conditionally**

```tsx
function ApproveHint({ show }: { show: boolean }) {
  if (!show) return null;
  const { roles } = use(AuthContext);              // allowed after an early return; useContext is not
  return roles.includes('Viewer') ? <small>Viewers cannot approve</small> : null;
}
```

## 8. ref as a Prop and Ref Cleanup

**ref as a prop:** function components now receive `ref` as a normal prop.

```tsx
// React 19
function AmountInput({ ref, ...props }: React.ComponentProps<'input'>) {
  return <input ref={ref} type="number" {...props} />;
}

// React 18 needed:
// const AmountInput = forwardRef<HTMLInputElement, Props>((props, ref) => <input ref={ref} {...props} />);
```

`forwardRef` still works but is expected to be deprecated in a future version; a codemod exists to migrate. See Advanced Component Patterns.

**Ref callback cleanup:** a callback ref can return a cleanup function, called when the element is removed (instead of being called again with `null`).

```tsx
<div ref={(node) => {
  const observer = new ResizeObserver(() => { /* measure */ });
  observer.observe(node!);
  return () => observer.disconnect();     // new in React 19
}} />
```

With TypeScript, implicit returns from ref callbacks are now rejected (`ref={(n) => (instance = n)}`), because the returned value could be mistaken for a cleanup. Use a block body.

## 9. `<Context>` as Provider

```tsx
export const AuthContext = createContext<AuthInfo>({ roles: [] });

// React 19
<AuthContext value={{ roles }}>
  <App />
</AuthContext>

// Older (still works, expected to be deprecated)
<AuthContext.Provider value={{ roles }}>...</AuthContext.Provider>
```

## 10. Document Metadata, Stylesheets and Scripts

React 19 hoists `<title>`, `<meta>` and `<link>` rendered anywhere in the tree into `<head>`. For many apps this replaces `react-helmet`.

```tsx
function ClaimDetails() {
  const { data: claim } = useGetClaimQuery(Number(useParams().id));
  if (!claim) return null;
  return (
    <>
      <title>{`Claim ${claim.claimId} - Claims Portal`}</title>
      <meta name="description" content={`Claim for ${claim.patientName}`} />
      <h1>Claim {claim.claimId}</h1>
      ...
    </>
  );
}
```

**Stylesheets:** `<link rel="stylesheet" href="..." precedence="default" />` lets React insert the stylesheet in the right order, dedupe it, and (with Suspense) wait for it to load before revealing content.

**Async scripts:** `<script async src="https://maps.example.com/sdk.js" />` can be rendered in any component; React dedupes it if rendered in several places.

A `<title>` child must be a single string; use a template literal rather than `Claim {id}` (which is two children).

## 11. Preloading APIs

```tsx
import { preload, preinit, preconnect, prefetchDNS } from 'react-dom';

function AppShell() {
  preconnect(import.meta.env.VITE_API_URL);                               // open connection early
  prefetchDNS('https://cdn.example.com');
  preload('/fonts/Inter.woff2', { as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' });
  preinit('/vendor/analytics.js', { as: 'script' });                      // load and execute
  return <Outlet />;
}
```

| API | Does |
| --- | --- |
| `prefetchDNS(href)` | DNS lookup only |
| `preconnect(href)` | DNS + TCP + TLS |
| `preload(href, { as })` | Download, do not execute |
| `preinit(href, { as })` | Download and execute/apply (script or stylesheet) |
| `preloadModule` / `preinitModule` | Same for ES modules |

## 12. Error Reporting and Hydration Errors

- React 19 logs **one** error per caught/uncaught error instead of the duplicate logs React 18 produced.
- New root options: `onCaughtError` (caught by an error boundary), `onUncaughtError` (not caught), `onRecoverableError`. See Error Handling & Suspense.
- Hydration mismatch errors now show a single diff of server vs client HTML.
- Third-party scripts and browser extensions that inject elements into `<head>`/`<body>` no longer cause hydration failures as often.

```tsx
createRoot(document.getElementById('root')!, {
  onUncaughtError: (error, info) => reportToSentry(error, info.componentStack),
  onCaughtError: (error, info) => reportToSentry(error, info.componentStack),
}).render(<App />);
```

## 13. React Compiler and React 19

The React Compiler is a separate build tool (see Performance Optimization). It works best with React 19 (it uses a cache hook built into React 19's runtime), and can target 17/18 with the `react-compiler-runtime` package. Together, Actions + Compiler remove much of the `useState`-for-loading and `useMemo`/`useCallback` boilerplate common in React 18 code.

## 14. Server Components and Server Actions

React 19 makes **React Server Components (RSC)** and **Server Actions** (`'use server'` functions callable from the client) stable at the React level. You do not use them in a plain Vite SPA; they need a framework with a bundler and server integration, mainly **Next.js App Router** (also React Router framework mode support is evolving). The directives:

- `'use client'` marks a file as a client component boundary.
- `'use server'` marks functions as Server Actions.

See the Server-Side Rendering & Next.js page for the Claims Portal rebuilt with Server Components.

## 15. Upgrading from React 18

```bash
npm install react@^19 react-dom@^19
npm install -D @types/react@^19 @types/react-dom@^19
npx codemod@latest react/19/migration-recipe        # check current codemod name in the upgrade guide
```

**Removed or changed (check the official React 19 Upgrade Guide for the full list)**

| Removed / changed | Replacement |
| --- | --- |
| `propTypes` checks (silently ignored) | TypeScript |
| `defaultProps` on function components | ES default parameters: `function Badge({ status = 'Pending' })` |
| String refs (`ref="input"`) | `useRef` / callback refs |
| Legacy context (`contextTypes`, `getChildContext`) | `createContext` |
| `ReactDOM.render`, `ReactDOM.hydrate` | `createRoot`, `hydrateRoot` |
| `unmountComponentAtNode` | `root.unmount()` |
| `ReactDOM.findDOMNode` | Refs |
| `react-test-renderer/shallow` | React Testing Library |
| `act` from `react-dom/test-utils` | `act` from `react` |
| `useFormState` (canary) | `useActionState` |
| Module pattern factories, `createFactory` | JSX |

**TypeScript changes:** `useRef` now requires an argument (`useRef<HTMLDivElement>(null)`), refs are mutable by default, the global `JSX` namespace moved to `React.JSX`, and `ReactElement` props default to `unknown` instead of `any`. A `types-react-codemod` package automates most of it.

**Behaviour changes:** errors in render are no longer re-thrown (they go to `onUncaughtError`/`window.reportError`), and StrictMode reuses memoised results during the double render.

**Upgrade path:** move to React 18.3 first (it adds deprecation warnings for everything removed in 19), fix the warnings, then upgrade.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- An Action is an async function run in a transition; React tracks its pending state.
- `useActionState(fn, initial)` returns `[state, dispatch, isPending]`; `fn(prevState, payload)` can be async.
- `useFormStatus` comes from `react-dom` and must be used in a component inside the form.
- `useOptimistic` shows a temporary value during a transition and drops it when the transition ends.
- `<form action={fn}>` calls `fn(formData)` in a transition and resets uncontrolled fields on success.
- `use()` reads promises (with Suspense) and context, and may be called conditionally; the promise must be stable.
- `ref` is a regular prop for function components; ref callbacks can return cleanup.
- `<Context value>` replaces `<Context.Provider>`.
- `<title>`, `<meta>`, `<link>` are hoisted to `<head>`.
- Upgrade via 18.3, fix warnings, run codemods; `propTypes`, function `defaultProps`, string refs and legacy context are gone.

**Cheat sheet**

```tsx
const [isPending, startTransition] = useTransition();
startTransition(async () => { await save(); });                       // Action

const [state, formAction, pending] = useActionState(
  async (prev: S, fd: FormData) => ({ ...prev, error: null }), initial);
<form action={formAction}>...</form>

const { pending } = useFormStatus();                                   // react-dom, inside form

const [optimistic, addOptimistic] = useOptimistic(claim, (c, amt: number) => ({ ...c, status: 'Approved' }));

const data = use(promise);                                             // suspends
const auth = use(AuthContext);                                         // conditional OK

function Input({ ref, ...p }: React.ComponentProps<'input'>) { return <input ref={ref} {...p} />; }
<AuthContext value={auth}>...</AuthContext>
<title>{`Claim ${id}`}</title>
preload('/fonts/Inter.woff2', { as: 'font' });
createRoot(el, { onCaughtError, onUncaughtError });
```

**Checklist**

- [ ] Rewrite a loading/error button with an async transition
- [ ] Build the approve-claim form with `useActionState`
- [ ] Write a reusable `SubmitButton` with `useFormStatus`
- [ ] Add optimistic approve with `useOptimistic`
- [ ] Read a stable promise with `use()` inside `Suspense`
- [ ] Replace a `forwardRef` component with ref as a prop
- [ ] Use `<Context value>` and render `<title>` from a page
- [ ] List APIs removed in React 19 and their replacements
- [ ] Explain where Server Components and Server Actions fit

**Interview questions (short answers)**

1. **What is an Action in React 19?** An async function used in a transition (or passed to `<form action>`); React manages its pending state, errors and optimistic updates.
2. **What does `useActionState` return?** `[state, dispatchAction, isPending]`, where state is whatever the action last returned.
3. **Where does `useFormStatus` come from and where must it be used?** `react-dom`; in a component rendered inside the `<form>`.
4. **How does `useOptimistic` roll back?** The optimistic value only lives for the duration of the transition; afterwards the real state is shown, so if the real state did not change, the UI reverts.
5. **How is `use` different from hooks?** It can be called conditionally and in loops, and accepts a promise or context.
6. **Why must the promise passed to `use` be stable?** A new promise each render would suspend again forever.
7. **Is `forwardRef` still needed?** Not for function components in React 19; `ref` is a normal prop.
8. **What is new about ref callbacks?** They can return a cleanup function.
9. **How do you set the page title in React 19 without a library?** Render `<title>` in the component; React hoists it to `<head>`.
10. **What did React 19 remove?** `propTypes` checks, function-component `defaultProps`, string refs, legacy context, `ReactDOM.render`/`hydrate`, `findDOMNode`, `unmountComponentAtNode` and some test utilities.
11. **How should you upgrade from 18?** Go to 18.3, fix deprecation warnings, upgrade packages and types, run the codemods.
12. **What are `onCaughtError` and `onUncaughtError`?** `createRoot` options for centrally reporting errors caught by boundaries or not caught.
13. **Can you use Server Components in a Vite SPA?** Not out of the box; they need a framework such as Next.js App Router.
14. **Does `<form action>` reset the form?** Yes, uncontrolled fields are reset after a successful action.
