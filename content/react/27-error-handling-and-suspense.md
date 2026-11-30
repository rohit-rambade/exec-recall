# Error Handling & Suspense

How the Claims Portal deals with things going wrong and things still loading: error boundaries (hand-written and with `react-error-boundary`), React Router `errorElement`, typed RTK Query errors, ProblemDetails display, toasts, Suspense for code and data, skeletons, empty states, and reporting errors to a logging service.

## 1. Kinds of Errors

| Kind | Example in Claims Portal | Caught by | How to handle |
| --- | --- | --- | --- |
| Render error | `claim.hospital.name` when `hospital` is undefined | Error boundary | Fallback UI + log |
| Event handler error | `JSON.parse` fails inside `onClick` | **Not** an error boundary | `try/catch` in the handler, toast |
| Async error in effect/promise | `fetch` rejects inside `useEffect` | **Not** an error boundary (unless you re-throw into render) | Catch, set error state, or `showBoundary` |
| API error (HTTP 4xx/5xx) | `409 Conflict` approving an already-approved claim | Your data layer (RTK Query `error`) | Show ProblemDetails, toast |
| Network error | API down, CORS, offline | Data layer (`status: 'FETCH_ERROR'`) | Retry button, offline message |
| Route error | Unknown `/claims/abc`, loader throws | React Router `errorElement` | Not-found or error page |

**C# comparison:** an error boundary is like a `try/catch` around a part of the UI tree, similar in spirit to ASP.NET Core's exception-handling middleware turning exceptions into a ProblemDetails response.

## 2. Error Boundaries: the Class Implementation

If a component throws during render, React unmounts the **whole** tree unless an error boundary above it catches the error. An error boundary is a component that implements `static getDerivedStateFromError` (to render a fallback) and/or `componentDidCatch` (to log).

```tsx
// src/components/ErrorBoundary.tsx
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props { fallback?: ReactNode; children: ReactNode; }
interface State { error: Error | null; }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };                                  // next render shows fallback
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI error', error, info.componentStack);   // send to logging service
  }

  reset = () => this.setState({ error: null });

  render() {
    if (this.state.error) {
      return this.props.fallback ?? (
        <div role="alert">
          <h2>Something went wrong.</h2>
          <button onClick={this.reset}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}
```

**Why are they still classes?** There is no hook equivalent of `getDerivedStateFromError`/`componentDidCatch`. A hook runs inside the component that is failing, but an error boundary must catch errors from its children during their render, which needs the class lifecycle. The React team has not shipped a hook version (as of React 19), so in practice everyone uses the class once, or a library that wraps it.

## 3. `react-error-boundary`

```bash
npm install react-error-boundary
```

```tsx
// src/components/ErrorFallback.tsx
import type { FallbackProps } from 'react-error-boundary';

export function ErrorFallback({ error, resetErrorBoundary }: FallbackProps) {
  return (
    <div role="alert" className="error-panel">
      <h2>Could not display this section</h2>
      <pre>{error instanceof Error ? error.message : String(error)}</pre>
      <button onClick={resetErrorBoundary}>Try again</button>
    </div>
  );
}
```

```tsx
// usage
import { ErrorBoundary } from 'react-error-boundary';
import { useParams } from 'react-router';

function ClaimDetailsPage() {
  const { id } = useParams();
  return (
    <ErrorBoundary
      FallbackComponent={ErrorFallback}
      onError={(error, info) => logError(error, info.componentStack)}
      onReset={() => { /* e.g. clear a bad filter in state */ }}
      resetKeys={[id]}                  // navigating to another claim resets the boundary
    >
      <ClaimDetails />
    </ErrorBoundary>
  );
}
```

| Prop | Purpose |
| --- | --- |
| `FallbackComponent` | Component receiving `{ error, resetErrorBoundary }` |
| `fallbackRender` | Render function alternative |
| `fallback` | Static element |
| `onError(error, info)` | Log the error |
| `onReset` | Clean up state before retrying |
| `resetKeys` | When any value changes, the boundary resets automatically |

**`useErrorBoundary`: send async errors to the nearest boundary**

```tsx
import { useErrorBoundary } from 'react-error-boundary';

function ExportClaimsButton() {
  const { showBoundary } = useErrorBoundary();
  const handleExport = async () => {
    try {
      await downloadClaimsCsv();
    } catch (err) {
      showBoundary(err);               // render the fallback, as if thrown during render
    }
  };
  return <button onClick={handleExport}>Export CSV</button>;
}
```

In recent versions (v5+/v6) the `error` in `FallbackProps` is typed as `unknown`-ish (`any` in older versions); narrow it before reading `.message`. Check the version you install.

## 4. What Error Boundaries Do Not Catch

- Errors in **event handlers** (`onClick`, `onSubmit`): they run outside rendering. Use `try/catch`.
- **Async code**: `setTimeout`, promises, `useEffect` async callbacks (unless re-thrown via `showBoundary` or by setting state and throwing in render).
- **Server-side rendering** errors (handled by the framework).
- Errors thrown **in the boundary itself** (they go to the next boundary up).

Note that React 19 Actions are an exception to the first two: if an async function passed to `startTransition` or `<form action>` throws, React shows the nearest error boundary. That is why `useActionState` examples usually **return** errors as state instead of throwing (see React 19 Features).

## 5. Where to Place Boundaries

```mermaid
flowchart TD
    Root[Root boundary: whole app crashed page] --> Layout[AppLayout: nav stays visible]
    Layout --> RouteB[Route boundary: errorElement per route]
    RouteB --> Claims[ClaimsList page]
    RouteB --> Details[ClaimDetails page]
    Details --> W1[Widget boundary: Documents panel]
    Details --> W2[Widget boundary: Audit history chart]
```

| Level | What a failure looks like | Example |
| --- | --- | --- |
| Root | Whole-page "Something went wrong, reload" | Last resort, around `<RouterProvider>` |
| Route | Navigation still works; only the page shows an error | `errorElement` on each route |
| Widget | Rest of the page keeps working | Chart, documents panel, third-party widget |

Too few boundaries and one broken chart blanks the whole portal. Too many and the screen fills with tiny error boxes. Route + a few risky widgets is a good default.

## 6. React Router `errorElement`

In data mode, React Router catches errors thrown in loaders, actions **and** route component rendering, and renders the route's `errorElement` (it acts as an error boundary).

```tsx
// src/app/router.tsx
export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    errorElement: <RootErrorPage />,             // fallback for the whole app
    children: [
      { path: '/claims', element: <ClaimsList />, errorElement: <RouteErrorPage /> },
      {
        path: '/claims/:id',
        element: <ClaimDetails />,
        errorElement: <RouteErrorPage />,
        loader: async ({ params }) => {
          if (!/^\d+$/.test(params.id!)) throw new Response('Not found', { status: 404 });
          return null;
        },
      },
      { path: '*', element: <NotFound /> },
    ],
  },
]);
```

```tsx
// src/components/RouteErrorPage.tsx
import { isRouteErrorResponse, useRouteError, Link } from 'react-router';

export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error)) {
    return (
      <div role="alert">
        <h2>{error.status === 404 ? 'Claim not found' : `Error ${error.status}`}</h2>
        <p>{error.statusText}</p>
        <Link to="/claims">Back to claims</Link>
      </div>
    );
  }
  return <div role="alert"><h2>Unexpected error</h2><p>{(error as Error)?.message}</p></div>;
}
```

React Router 7 also accepts `ErrorBoundary` (a component) instead of `errorElement` on route objects. Without any `errorElement`, React Router shows its default developer error screen.

## 7. API Errors from RTK Query

Every query/mutation hook returns `isError` and `error`. The `error` type is a union:

```ts
FetchBaseQueryError | SerializedError | undefined
```

| Type | When | Shape |
| --- | --- | --- |
| `FetchBaseQueryError` with numeric `status` | Server responded 4xx/5xx | `{ status: 409, data: ProblemDetails }` |
| `FetchBaseQueryError` with string `status` | `'FETCH_ERROR'` (network), `'PARSING_ERROR'`, `'TIMEOUT_ERROR'`, `'CUSTOM_ERROR'` | `{ status: 'FETCH_ERROR', error: string }` |
| `SerializedError` | A JS exception thrown in your code (e.g. in `transformResponse`) | `{ name?, message?, code?, stack? }` |

**Type guards**

```ts
// src/lib/apiErrors.ts
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';

export interface ProblemDetails {
  type?: string; title: string; status: number; detail?: string;
  errors?: Record<string, string[]>;           // validation errors (400)
}

export function isFetchBaseQueryError(error: unknown): error is FetchBaseQueryError {
  return typeof error === 'object' && error !== null && 'status' in error;
}

export function isProblemDetails(data: unknown): data is ProblemDetails {
  return typeof data === 'object' && data !== null && 'title' in data && 'status' in data;
}

export function getErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return '';
  if (isFetchBaseQueryError(error)) {
    if (error.status === 'FETCH_ERROR') return 'Cannot reach the server. Check your connection.';
    if (isProblemDetails(error.data)) return error.data.detail ?? error.data.title;
    return `Request failed (${error.status})`;
  }
  return error.message ?? 'Unexpected error';
}
```

**In a component**

```tsx
function ClaimsList() {
  const { data, isLoading, isError, error, refetch, isFetching } = useGetClaimsQuery({ page: 1, pageSize: 20 });

  if (isLoading) return <ClaimsTableSkeleton />;
  if (isError) return <ErrorPanel message={getErrorMessage(error)} onRetry={refetch} />;
  if (!data || data.items.length === 0) return <EmptyState />;
  return <ClaimsTable claims={data.items} busy={isFetching} />;
}
```

**Mutations:** `.unwrap()` turns the result into a promise that throws the error, ideal with `try/catch` and toasts:

```tsx
try {
  await approveClaim({ id: 1003, approvedAmount: 30000 }).unwrap();
  toast.success('Claim 1003 approved');
} catch (err) {
  toast.error(getErrorMessage(err as FetchBaseQueryError));
}
```

```text
409 response body from ClaimsApi:
{ "type": "https://httpstatuses.io/409", "title": "Conflict", "status": 409,
  "detail": "Claim 1003 is already Approved." }
Toast: "Claim 1003 is already Approved."
```

**Global handling:** an RTK listener or middleware using `isRejectedWithValue` can catch every failed request in one place (e.g. toast all 500s, redirect on 403). Keep 401 handling in `baseQueryWithReauth` (see Authentication & Authorization).

## 8. A ProblemDetails Display Component

```tsx
// src/components/ProblemDetailsAlert.tsx
import type { ProblemDetails } from '../lib/apiErrors';

export function ProblemDetailsAlert({ problem }: { problem: ProblemDetails }) {
  return (
    <div role="alert" className="alert alert-error">
      <strong>{problem.title}</strong>
      {problem.detail && <p>{problem.detail}</p>}
      {problem.errors && (
        <ul>
          {Object.entries(problem.errors).map(([field, messages]) =>
            messages.map((m) => <li key={field + m}><b>{field}</b>: {m}</li>),
          )}
        </ul>
      )}
    </div>
  );
}
```

```text
One or more validation errors occurred.
 - Amount: Amount must be greater than 0.
 - ClaimDate: Claim date cannot be in the future.
```

For forms, map `problem.errors` onto React Hook Form fields with `setError(fieldName, { message })` so errors appear beside the inputs. Watch the casing: ASP.NET Core may return `Amount` while the form field is `amount`.

## 9. Toast Notifications

Toasts are for **transient** feedback after an action (saved, failed, approved). Do not use them for errors the user must act on (use inline messages).

```bash
npm install sonner          # or: npm install react-hot-toast
```

```tsx
// src/main.tsx (or AppLayout)
import { Toaster } from 'sonner';
<Toaster richColors position="top-right" />

// anywhere
import { toast } from 'sonner';
toast.success('Claim 1002 approved');
toast.error('Could not approve claim 1002');
toast.promise(approveClaim(args).unwrap(), {
  loading: 'Approving...',
  success: 'Approved',
  error: (e) => getErrorMessage(e),
});
```

`react-hot-toast` has a nearly identical API (`<Toaster />`, `toast.success`, `toast.promise`).

## 10. Suspense for Code Splitting and Data

`<Suspense fallback>` shows the fallback while anything inside it is **suspended**: a `lazy` component loading its chunk, a `use(promise)` waiting, or a Suspense-enabled data library.

```tsx
const ReportsPage = lazy(() => import('../features/reports/ReportsPage'));

<ErrorBoundary FallbackComponent={ErrorFallback}>       {/* chunk failed to load / data failed */}
  <Suspense fallback={<PageSkeleton />}>                {/* still loading */}
    <ReportsPage />
  </Suspense>
</ErrorBoundary>
```

**Pair Suspense with an error boundary**: Suspense handles "not yet", the boundary handles "failed". A `lazy` import fails after a deployment when old chunk files are removed; the boundary can offer "A new version is available, reload".

**Nested boundaries** let parts of the page appear independently:

```tsx
<Suspense fallback={<HeaderSkeleton />}>
  <ClaimHeader claimPromise={claimPromise} />
  <Suspense fallback={<DocumentsSkeleton />}>
    <ClaimDocuments documentsPromise={docsPromise} />   {/* slower; header shows first */}
  </Suspense>
</Suspense>
```

**Data with Suspense:** `use(promise)` (React 19), TanStack Query's `useSuspenseQuery`, or framework loaders. RTK Query hooks do **not** suspend; they return `isLoading` flags, so you render skeletons yourself.

**Transitions and Suspense:** if navigation is wrapped in a transition (React Router does this), React keeps showing the old page instead of flashing back to a fallback for content that was already visible.

## 11. Skeleton Loaders and Empty States

```tsx
// src/components/ClaimsTableSkeleton.tsx
export function ClaimsTableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <table aria-busy="true" aria-label="Loading claims">
      <tbody>
        {Array.from({ length: rows }, (_, i) => (
          <tr key={i}>{Array.from({ length: 5 }, (_, j) => <td key={j}><span className="skeleton" /></td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
```

```css
.skeleton { display: block; height: 1rem; border-radius: 4px;
  background: linear-gradient(90deg, #eee 25%, #f5f5f5 50%, #eee 75%);
  background-size: 200% 100%; animation: shimmer 1.2s infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }
```

```tsx
// src/components/EmptyState.tsx
import { Link } from 'react-router';

export function EmptyState({ status }: { status?: string }) {
  return (
    <div className="empty">
      <p>No {status ? status.toLowerCase() + ' ' : ''}claims found.</p>
      <Link to="/claims/new">Create a claim</Link>
    </div>
  );
}
```

**Loading UX rules**

- Skeleton shaped like the real content beats a spinner (less layout shift).
- Avoid flashes: don't show a loader for requests under ~200 ms (delay it) and use `isFetching` (background refresh) for a subtle indicator, not a full skeleton.
- Distinguish **loading**, **error**, **empty** and **data**: four states, four UIs.

## 12. Logging Errors to a Service

Console errors in users' browsers are invisible to you. Send them to a service such as **Sentry**, Azure Application Insights, Datadog or LogRocket.

```bash
npm install @sentry/react
```

```tsx
// src/main.tsx (sketch; check Sentry docs for current options)
import * as Sentry from '@sentry/react';

Sentry.init({
  dsn: import.meta.env.VITE_SENTRY_DSN,
  environment: import.meta.env.MODE,
  tracesSampleRate: 0.1,
});

// Sentry.ErrorBoundary is an error boundary that reports automatically
<Sentry.ErrorBoundary fallback={<p>Something went wrong</p>}>
  <App />
</Sentry.ErrorBoundary>
```

Upload source maps at build time so stack traces show your TypeScript, and never log tokens or patient data.

## 13. React 19 Root Error Options

React 19 adds options on `createRoot` (and `hydrateRoot`) to observe errors centrally:

```tsx
// src/main.tsx
import { createRoot } from 'react-dom/client';

createRoot(document.getElementById('root')!, {
  onCaughtError(error, errorInfo) {
    // caught by an error boundary; boundary already shows fallback
    reportError(error, { componentStack: errorInfo.componentStack, handled: true });
  },
  onUncaughtError(error, errorInfo) {
    // no boundary caught it: React unmounts the root
    reportError(error, { componentStack: errorInfo.componentStack, handled: false });
  },
  onRecoverableError(error, errorInfo) {
    // React recovered automatically (e.g. hydration mismatch)
    console.warn('Recoverable', error);
  },
}).render(<App />);
```

Sentry offers helpers to plug into these hooks (recent `@sentry/react` versions export a `reactErrorHandler`; confirm the current name).

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Error boundaries catch errors during render, lifecycle methods and constructors of their children.
- They do not catch event handler errors, async errors, or errors in themselves; use `try/catch` or `showBoundary`.
- Boundaries are still class components; use `react-error-boundary` for `FallbackComponent`, `resetKeys`, `useErrorBoundary`.
- Place boundaries at root, route (`errorElement`) and risky widget level.
- RTK Query `error` is `FetchBaseQueryError | SerializedError`; narrow with a type guard and read ProblemDetails from `error.data`.
- Use `.unwrap()` on mutations for `try/catch` and toasts.
- Suspense = "still loading", error boundary = "failed"; use them together.
- Design four states for every data view: loading (skeleton), error (retry), empty, data.
- Report errors to a service with source maps; React 19's `onCaughtError`/`onUncaughtError` centralise it.

**Cheat sheet**

```tsx
class EB extends Component<P, S> {
  static getDerivedStateFromError(e: Error) { return { error: e }; }
  componentDidCatch(e: Error, info: ErrorInfo) { log(e, info.componentStack); }
}

<ErrorBoundary FallbackComponent={ErrorFallback} resetKeys={[id]} onError={log}>...</ErrorBoundary>
const { showBoundary } = useErrorBoundary();

{ path: '/claims/:id', element: <ClaimDetails />, errorElement: <RouteErrorPage /> }
const err = useRouteError(); isRouteErrorResponse(err);

const { isLoading, isError, error, refetch } = useGetClaimsQuery(args);
if (isFetchBaseQueryError(error) && isProblemDetails(error.data)) error.data.detail;
await approveClaim(args).unwrap();     // throws on error

toast.error(getErrorMessage(err));
<ErrorBoundary ...><Suspense fallback={<Skeleton />}><Lazy /></Suspense></ErrorBoundary>
createRoot(el, { onCaughtError, onUncaughtError, onRecoverableError });
```

**Checklist**

- [ ] Write a class error boundary with `getDerivedStateFromError` and `componentDidCatch`
- [ ] Use `react-error-boundary` with `FallbackComponent` and `resetKeys`
- [ ] Send an async error to a boundary with `useErrorBoundary`
- [ ] Add `errorElement` to routes and handle 404 with `isRouteErrorResponse`
- [ ] Write `isFetchBaseQueryError` and `getErrorMessage` helpers
- [ ] Display ProblemDetails validation errors
- [ ] Add toasts for approve/reject results
- [ ] Wrap lazy routes in Suspense + error boundary
- [ ] Build a skeleton and an empty state for the claims list
- [ ] Wire `onUncaughtError` to a logging service

**Interview questions (short answers)**

1. **What is an error boundary?** A component that catches errors thrown while rendering its children and shows a fallback instead of unmounting the whole app.
2. **Why are error boundaries class components?** They rely on `getDerivedStateFromError`/`componentDidCatch`, which have no hook equivalent.
3. **What don't error boundaries catch?** Event handler errors, async code (timers, promises), SSR errors and errors in the boundary itself.
4. **How do you get an async error into a boundary?** `showBoundary(error)` from `useErrorBoundary`, or set state and throw during render.
5. **What does `resetKeys` do?** Resets the boundary automatically when any key value changes, e.g. the route id.
6. **`getDerivedStateFromError` vs `componentDidCatch`?** The first updates state to render the fallback (pure); the second performs side effects like logging.
7. **How does React Router handle errors?** Errors in loaders, actions and route rendering show the nearest route's `errorElement`; read them with `useRouteError`.
8. **What is the type of an RTK Query error?** `FetchBaseQueryError | SerializedError`; numeric `status` means an HTTP error with `data`, string status means network/parse errors.
9. **What does `.unwrap()` do?** Returns a promise that resolves with data or throws the error, enabling `try/catch`.
10. **How do Suspense and error boundaries relate?** Suspense handles the loading state, error boundaries handle failure; wrap Suspense in a boundary.
11. **Do RTK Query hooks support Suspense?** No, they expose `isLoading`/`isFetching` flags.
12. **Toast vs inline error?** Toast for transient action feedback; inline for errors the user must fix.
13. **What are `onCaughtError` and `onUncaughtError`?** React 19 `createRoot` options to centrally report errors that boundaries caught or that went uncaught.
14. **Why skeletons over spinners?** They match the final layout, reduce perceived wait and layout shift.
