# React Router

Add pages and URLs to the Claims Portal with React Router 7 in data mode: the router setup, nested layouts, links, URL parameters and search params, loaders and actions, protected and role-based routes, lazy loading, 404 handling and how to deploy an SPA so deep links work.

## 1. Client-Side Routing

In a traditional server-rendered site (MVC with Razor views) every link is a full HTTP request and the server returns a new HTML page. In a **single-page application (SPA)** the server returns one `index.html` once; after that, JavaScript:

1. intercepts link clicks,
2. updates the address bar with the History API (`history.pushState`),
3. renders the component that matches the new URL,
4. listens for back/forward (`popstate`) and re-renders.

```mermaid
sequenceDiagram
  participant U as User
  participant R as React Router
  participant B as Browser history
  U->>R: click <Link to="/claims/1002">
  R->>B: pushState('/claims/1002')
  R->>R: match route claims/:claimId
  R-->>U: render ClaimDetails (no page reload)
```

| | Server routing (MVC) | Client routing (React Router) |
| --- | --- | --- |
| Who matches the URL | ASP.NET Core routing | JavaScript in the browser |
| Navigation cost | Full page load | Re-render only the changed part |
| State on navigation | Lost | Kept (store, layout) |
| Deep link / refresh | Always works | Server must return `index.html` for every path (section 13) |

**C# analogy:** route definitions look like attribute routes (`[Route("claims/{claimId:int}")]`), nested layouts are like `_Layout.cshtml` with `@RenderBody()`, and loaders are like a controller action that loads the model before the view renders.

## 2. Installing React Router 7

```bash
npm install react-router
```

In v7, `react-router-dom` was merged into `react-router`. Import everything (including DOM pieces like `RouterProvider` and `Link`) from `react-router`. `react-router-dom` still exists only as a re-export for migration.

React Router 7 has three modes:

| Mode | Setup | Gives you |
| --- | --- | --- |
| Declarative | `<BrowserRouter>` + `<Routes>`/`<Route>` | Matching, links, params (the classic v5/v6 style) |
| **Data** (this page) | `createBrowserRouter` + `<RouterProvider>` | Above + loaders, actions, error elements, pending UI, lazy routes |
| Framework | Vite plugin `@react-router/dev`, file-based route modules | Above + SSR, code splitting, type generation (formerly Remix) |

Data mode is a good fit for a Vite SPA that talks to a separate .NET API.

## 3. The Router for the Claims Portal

```tsx
// src/app/router.tsx
import { createBrowserRouter } from 'react-router';
import { AppLayout } from '../components/AppLayout';
import { LoginPage } from '../features/auth/LoginPage';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { ClaimsList } from '../features/claims/ClaimsList';
import { ClaimDetails } from '../features/claims/ClaimDetails';
import { NewClaimPage } from '../features/claims/NewClaimPage';
import { NotFoundPage } from '../components/NotFoundPage';
import { RouteErrorPage } from '../components/RouteErrorPage';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    path: '/',
    element: <AppLayout />,              // header + nav + <Outlet/>
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <DashboardPage /> },          // "/"
      { path: 'claims', element: <ClaimsList /> },          // "/claims"
      { path: 'claims/new', element: <NewClaimPage /> },    // "/claims/new"
      { path: 'claims/:claimId', element: <ClaimDetails /> },// "/claims/1002"
    ],
  },
  { path: '*', element: <NotFoundPage /> },
]);
```

```tsx
// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { Provider } from 'react-redux';
import { store } from './app/store';
import { router } from './app/router';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  </StrictMode>,
);
```

**Route matching notes**

- Child paths are relative (no leading `/`).
- Static segments beat dynamic ones, so `claims/new` wins over `claims/:claimId` regardless of order (ranking, not first match).
- `index: true` is the default child rendered at the parent's exact path.
- `*` matches anything not matched elsewhere.
- Params are always strings; convert `claimId` with `Number()` and validate.

| URL | Renders |
| --- | --- |
| `/login` | `LoginPage` (no layout) |
| `/` | `AppLayout` > `DashboardPage` |
| `/claims?status=Pending` | `AppLayout` > `ClaimsList` |
| `/claims/new` | `AppLayout` > `NewClaimPage` |
| `/claims/1002` | `AppLayout` > `ClaimDetails` (`claimId = "1002"`) |
| `/abc` | `NotFoundPage` |

## 4. Nested Routes, Layouts and Outlet

A parent route renders shared chrome and an `<Outlet/>` where the matched child appears.

```tsx
// src/components/AppLayout.tsx
import { NavLink, Outlet, useNavigation } from 'react-router';

export function AppLayout() {
  const navigation = useNavigation();               // 'idle' | 'loading' | 'submitting'
  return (
    <div className="layout">
      <header>
        <h1>Claims Portal</h1>
        <nav>
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/claims" end>Claims</NavLink>
          <NavLink to="/claims/new">New claim</NavLink>
        </nav>
      </header>
      {navigation.state === 'loading' && <div className="progress-bar" />}
      <main>
        <Outlet />
      </main>
    </div>
  );
}
```

```mermaid
flowchart TD
  RP[RouterProvider] --> L[AppLayout]
  L --> O[Outlet]
  O --> D[DashboardPage at /]
  O --> C[ClaimsList at /claims]
  O --> CD[ClaimDetails at /claims/:claimId]
  O --> N[NewClaimPage at /claims/new]
```

Layouts can nest further, for example a `claims` parent with a sidebar and its own `<Outlet/>`. A route with no `path` (a **layout route**) wraps children without adding a URL segment; that is how the protected section in section 9 works. `<Outlet context={value} />` plus `useOutletContext()` passes data from layout to child.

## 5. Link and NavLink

```tsx
import { Link, NavLink } from 'react-router';

<Link to="/claims/1002">View claim 1002</Link>
<Link to={`/claims/${claim.claimId}`} state={{ from: 'dashboard' }}>Open</Link>
<Link to="..">Back to list</Link>                     {/* relative to the route hierarchy */}
<Link to="/claims?status=Pending">Pending claims</Link>
<Link to="/claims" replace>Claims</Link>             {/* replace history entry */}
```

`<Link>` renders a real `<a href>`, so Ctrl+click, open in new tab and accessibility work. Never use `<a href>` for internal links: it triggers a full reload and loses state.

`<NavLink>` knows whether it is active and adds `class="active"` and `aria-current="page"` by default. Customise with functions:

```tsx
<NavLink
  to="/claims"
  end                                                 // active only on exactly /claims, not /claims/1002
  className={({ isActive, isPending }) =>
    isActive ? 'nav-link nav-link--active' : isPending ? 'nav-link nav-link--pending' : 'nav-link'}
>
  Claims
</NavLink>
```

```css
.nav-link--active { font-weight: 600; border-bottom: 2px solid currentColor; }
```

Without `end`, `/` would be active on every page because every path starts with `/`.

## 6. useParams

```tsx
// src/features/claims/ClaimDetails.tsx
import { useParams } from 'react-router';

export function ClaimDetails() {
  const { claimId } = useParams<{ claimId: string }>();   // always string | undefined
  const id = Number(claimId);
  if (!Number.isInteger(id)) return <p>Invalid claim id.</p>;

  // fetch with RTK Query: const { data } = useGetClaimQuery(id);
  return <h2>Claim {id}</h2>;
}
```

Route constraints like `{claimId:int}` in ASP.NET Core do not exist in React Router; validate in the component or loader. Optional segments use `?`: `path: 'claims/:status?'`.

## 7. useNavigate: Programmatic Navigation

Use `useNavigate` after something happens in code, such as a successful create. Prefer `<Link>` for anything the user clicks to go somewhere.

```tsx
// src/features/claims/NewClaimPage.tsx
import { useNavigate } from 'react-router';
import { createClaim } from './claimsApi';

export function NewClaimPage() {
  const navigate = useNavigate();

  async function handleCreated(values: CreateClaimRequest) {
    const claim = await createClaim(values);                     // POST /api/claims -> 201
    navigate(`/claims/${claim.claimId}`, { replace: true, state: { justCreated: true } });
  }

  return <NewClaimForm onSubmit={handleCreated} onCancel={() => navigate(-1)} />;
}
```

| Call | Effect |
| --- | --- |
| `navigate('/claims')` | Push a new entry |
| `navigate('/claims/1008', { replace: true })` | Replace current entry (back does not return to the form) |
| `navigate(-1)` | Go back one entry |
| `navigate('..', { relative: 'path' })` | Up one URL segment |
| `navigate(to, { state })` | Pass non-URL state; read with `useLocation().state` |

`replace: true` after a form submit prevents the user pressing Back and landing on a stale form. Outside components (for example in an Axios interceptor on 401), call `router.navigate('/login')` on the router object.

## 8. useSearchParams for Filters and Pagination

```tsx
import { useSearchParams } from 'react-router';

export function ClaimsList() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'All';
  const page = Number(params.get('page') ?? '1');

  function changeStatus(next: string) {
    setParams((prev) => {
      const p = new URLSearchParams(prev);
      next === 'All' ? p.delete('status') : p.set('status', next);
      p.set('page', '1');
      return p;
    });
  }

  return (
    <>
      <select value={status} onChange={(e) => changeStatus(e.target.value)}>
        {['All', 'Pending', 'Approved', 'Rejected', 'Settled'].map((s) => <option key={s}>{s}</option>)}
      </select>
      <button disabled={page <= 1} onClick={() => setParams((p) => { p.set('page', String(page - 1)); return p; })}>Prev</button>
      <span>Page {page}</span>
      <button onClick={() => setParams((p) => { p.set('page', String(page + 1)); return p; })}>Next</button>
    </>
  );
}
```

`URLSearchParams` is the browser's query-string API (like `QueryHelpers`/`Request.Query` in .NET). Everything is a string. The Custom Hooks page wraps this in a typed `useClaimsFilters` hook.

## 9. Loaders, Actions and Error Elements (Data Mode)

**Loaders** fetch data **before** the route renders, in parallel for all matched routes, which avoids "render, then fetch in `useEffect`" waterfalls.

```tsx
// src/app/router.tsx (claims routes with loaders)
import { getClaim, getClaims, createClaim } from '../features/claims/claimsApi';
import { redirect, type LoaderFunctionArgs, type ActionFunctionArgs } from 'react-router';

async function claimsLoader({ request }: LoaderFunctionArgs) {
  const url = new URL(request.url);
  return getClaims({
    status: url.searchParams.get('status') ?? undefined,
    page: Number(url.searchParams.get('page') ?? 1),
    pageSize: 20,
  }, request.signal);                                  // aborted if the user navigates away
}

async function claimLoader({ params }: LoaderFunctionArgs) {
  const id = Number(params.claimId);
  if (!Number.isInteger(id)) throw new Response('Bad claim id', { status: 400 });
  return getClaim(id);                                 // a 404 from the API is thrown -> errorElement
}

async function newClaimAction({ request }: ActionFunctionArgs) {
  const form = await request.formData();
  const claim = await createClaim({
    policyId: Number(form.get('policyId')),
    hospitalId: Number(form.get('hospitalId')),
    claimDate: String(form.get('claimDate')),
    amount: Number(form.get('amount')),
  });
  return redirect(`/claims/${claim.claimId}`);
}

// children:
{ path: 'claims', element: <ClaimsList />, loader: claimsLoader },
{ path: 'claims/new', element: <NewClaimPage />, action: newClaimAction },
{ path: 'claims/:claimId', element: <ClaimDetails />, loader: claimLoader, errorElement: <ClaimErrorPage /> },
```

**Reading loader data**

```tsx
import { useLoaderData, Form, useNavigation } from 'react-router';

export function ClaimDetails() {
  const claim = useLoaderData<typeof claimLoader>();      // typed as Claim
  return <h2>{claim.claimId}: {claim.patientName} ({claim.status})</h2>;
}

export function NewClaimPage() {
  const navigation = useNavigation();
  return (
    <Form method="post">                                   {/* posts to the route action, no full reload */}
      <input name="policyId" />
      {/* ... */}
      <button disabled={navigation.state === 'submitting'}>Create</button>
    </Form>
  );
}
```

After an action completes, React Router **revalidates** (re-runs) loaders on the page so lists stay fresh. `useFetcher()` runs actions/loaders without navigating (for example an Approve button in a table row).

**Error elements**

```tsx
// src/components/RouteErrorPage.tsx
import { isRouteErrorResponse, useRouteError, Link } from 'react-router';

export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error)) {
    return <section><h2>{error.status} {error.statusText}</h2><p>{String(error.data)}</p><Link to="/">Home</Link></section>;
  }
  return <section><h2>Something went wrong</h2><p>{(error as Error).message}</p></section>;
}
```

Any error thrown in a loader, action or render bubbles to the nearest `errorElement`, like an exception filter. The layout stays visible if the error element is on a child route.

**Loaders vs a data library.** Loaders give fetch-before-render and revalidation but no shared cache across components. Many teams use RTK Query or TanStack Query for server state and keep routes simple; a common combination is a loader that only **prefetches** into the query cache (`store.dispatch(api.endpoints.getClaim.initiate(id))`). Pick one approach per app and be consistent.

## 10. Protected Routes and Role Checks

Wrap authenticated routes in a layout route that checks auth and redirects.

```tsx
// src/features/auth/RequireAuth.tsx
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAppSelector } from '../../app/hooks';
import { selectCurrentUser } from './authSlice';

export function RequireAuth({ roles }: { roles?: Array<'Admin' | 'ClaimsOfficer' | 'Viewer'> }) {
  const user = useAppSelector(selectCurrentUser);
  const location = useLocation();

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;     // remember where they were going
  }
  if (roles && !roles.some((r) => user.roles.includes(r))) {
    return <p role="alert">You do not have permission to view this page.</p>;  // or <Navigate to="/forbidden" />
  }
  return <Outlet />;
}
```

```tsx
// router.tsx
{ path: '/login', element: <LoginPage /> },
{
  path: '/',
  element: <AppLayout />,
  errorElement: <RouteErrorPage />,
  children: [
    {
      element: <RequireAuth />,                                    // pathless layout route
      children: [
        { index: true, element: <DashboardPage /> },
        { path: 'claims', element: <ClaimsList /> },
        { path: 'claims/:claimId', element: <ClaimDetails /> },
        {
          element: <RequireAuth roles={['Admin', 'ClaimsOfficer']} />,
          children: [
            { path: 'claims/new', element: <NewClaimPage /> },
            { path: 'claims/:claimId/approve', element: <ApproveClaimPage /> },
          ],
        },
      ],
    },
  ],
},
```

After login, send the user back:

```tsx
const location = useLocation();
const from = (location.state as { from?: Location })?.from?.pathname ?? '/';
navigate(from, { replace: true });
```

In data mode you can also guard in a loader: `if (!isLoggedIn()) throw redirect('/login');`. That runs before any data loads.

**Important:** client-side guards are only UX. Anyone can edit JavaScript. The API must enforce `[Authorize(Roles = "ClaimsOfficer")]` on `POST /api/claims/{id}/approve` (see the Web API section's Authorization page).

## 11. Lazy-Loaded Routes

Split rarely used pages into separate chunks so the initial bundle is smaller.

```tsx
// Data-mode lazy: module exports Component (and optionally loader, action, ErrorBoundary)
{
  path: 'reports',
  lazy: async () => {
    const m = await import('../features/reports/ReportsPage');
    return { Component: m.ReportsPage, loader: m.reportsLoader };
  },
},
```

Or with `React.lazy` + `Suspense` for any component:

```tsx
const ReportsPage = lazy(() => import('../features/reports/ReportsPage'));   // needs a default export
{ path: 'reports', element: <Suspense fallback={<Spinner />}><ReportsPage /></Suspense> }
```

Vite emits a separate `ReportsPage-[hash].js` chunk that downloads only when the user first visits `/reports`. The route `lazy` form also lets the router load code and data in parallel.

## 12. The 404 Page

```tsx
// src/components/NotFoundPage.tsx
import { Link, useLocation } from 'react-router';

export function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <section>
      <h2>Page not found</h2>
      <p>No page exists at <code>{pathname}</code>.</p>
      <Link to="/">Go to dashboard</Link>
    </section>
  );
}
```

Two kinds of "not found":

| Case | Handled by |
| --- | --- |
| No route matches the URL (`/abc`) | `path: '*'` route (or the root `errorElement` gets a 404) |
| Route matches but the record does not exist (`/claims/9999`) | Loader throws `new Response('Not found', { status: 404 })` or the component shows a not-found state |

Put a `*` route inside the layout's children too if you want the 404 to keep the header and nav.

## 13. Deploying an SPA: Rewrite Rules

The server only has `index.html` and asset files. A refresh on `https://portal.example/claims/1002` asks the server for `/claims/1002`, which does not exist, so you get a **404 from the host**. Configure a fallback that serves `index.html` for unknown paths; React Router then renders the right page.

**Vercel** (`vercel.json`)

```json
{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
```

**Netlify** (`public/_redirects`)

```text
/*    /index.html   200
```

**Azure Static Web Apps** (`staticwebapp.config.json`)

```json
{
  "navigationFallback": {
    "rewrite": "/index.html",
    "exclude": ["/assets/*", "/*.{png,jpg,svg,ico,css,js}"]
  }
}
```

**Served by ASP.NET Core** (SPA in `wwwroot`)

```csharp
app.UseStaticFiles();
app.MapControllers();
app.MapFallbackToFile("index.html");   // after API routes
```

Other notes: the dev server (Vite) already does this fallback. If the app is hosted under a sub-path, set `base` in `vite.config.ts` and `basename` in `createBrowserRouter(routes, { basename: '/portal' })`. `createHashRouter` (`/#/claims`) needs no server config but gives ugly URLs; use it only when you cannot configure the host.

## 14. Framework Mode (Briefly)

React Router 7 framework mode is the continuation of **Remix**: file-based route modules (`app/routes/claims.$claimId.tsx`) exporting `loader`, `action`, `default` component and `ErrorBoundary`, with server-side rendering, automatic code splitting and generated route types (`Route.LoaderArgs`). It competes with Next.js. For a portal sitting in front of an existing ASP.NET Core API, data mode in a Vite SPA is simpler; consider framework mode if you need SSR/SEO.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- React Router 7: install `react-router` and import everything from it (`react-router-dom` is merged in).
- Data mode: `createBrowserRouter([...])` + `<RouterProvider router={router} />`.
- Child paths are relative; a parent renders `<Outlet/>`; `index: true` is the default child.
- Use `<Link>` / `<NavLink>` for navigation, `useNavigate` after events like a successful create.
- `NavLink` adds `active` and `aria-current`; use `end` on `/` and parent links.
- `useParams` returns strings; convert and validate.
- `useSearchParams` makes filters and pagination part of the URL.
- Loaders fetch before render; actions handle `<Form>` submissions and trigger revalidation; errors go to `errorElement`.
- Protect routes with a pathless layout route that redirects to `/login`; the API must still enforce authorisation.
- Lazy-load rarely used routes with `lazy` or `React.lazy`.
- Production hosts need a rewrite to `index.html` for deep links.

**Cheat sheet**

```tsx
import { createBrowserRouter, RouterProvider, Outlet, Link, NavLink, Navigate,
         useParams, useNavigate, useSearchParams, useLoaderData, redirect } from 'react-router';

const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  { path: '/', element: <AppLayout />, errorElement: <RouteErrorPage />, children: [
    { element: <RequireAuth />, children: [
      { index: true, element: <DashboardPage /> },
      { path: 'claims', element: <ClaimsList />, loader: claimsLoader },
      { path: 'claims/new', element: <NewClaimPage />, action: newClaimAction },
      { path: 'claims/:claimId', element: <ClaimDetails />, loader: claimLoader },
    ]},
  ]},
  { path: '*', element: <NotFoundPage /> },
]);
<RouterProvider router={router} />

const { claimId } = useParams();                  // "1002"
const navigate = useNavigate(); navigate(`/claims/${id}`, { replace: true });
const [params, setParams] = useSearchParams();    // ?status=Pending&page=2
const claim = useLoaderData<typeof claimLoader>();
<NavLink to="/claims" end className={({ isActive }) => isActive ? 'active' : ''}>Claims</NavLink>
```

**Checklist**

- [ ] Explain how client-side routing differs from server routing
- [ ] Set up `createBrowserRouter` with the six Claims Portal routes
- [ ] Build `AppLayout` with `<Outlet/>` and `NavLink` active styles
- [ ] Read `claimId` with `useParams` and validate it
- [ ] Navigate to the new claim after create with `replace: true`
- [ ] Keep status and page in the URL with `useSearchParams`
- [ ] Write a loader, an action and an `errorElement`
- [ ] Protect routes with `RequireAuth` including a role check
- [ ] Lazy-load a route and confirm a separate chunk in the build
- [ ] Add an SPA fallback rewrite for the target host

**Interview questions (short answers)**

1. **What is client-side routing?** JavaScript maps URLs to components and updates the address bar with the History API without reloading the page.
2. **What changed in React Router 7 imports?** `react-router-dom` was merged into `react-router`; import everything from `react-router`.
3. **`createBrowserRouter` vs `<BrowserRouter>`?** The former enables data APIs (loaders, actions, error elements, lazy); the latter is declarative-only.
4. **What does `<Outlet/>` do?** Renders the matched child route inside a parent layout.
5. **`Link` vs `NavLink`?** `NavLink` knows whether it is active and can style itself and set `aria-current`.
6. **Why `end` on a NavLink?** So it is active only on an exact match, not for every nested path.
7. **When use `useNavigate` instead of `Link`?** After non-click events such as a successful form submit or logout.
8. **What type does `useParams` return?** Strings (or undefined); you must parse and validate.
9. **Why keep filters in search params?** Shareable, bookmarkable, refresh-safe and back-button friendly.
10. **What is a loader?** A function that loads data for a route before it renders, read with `useLoaderData`.
11. **What is an action?** A function that handles a `<Form>` submission or fetcher for a route; loaders revalidate afterwards.
12. **How do you protect a route?** A wrapper/layout route that checks auth and renders `<Navigate to="/login" />` or `<Outlet />`; the server must also authorise.
13. **Why do deep links 404 in production?** The host looks for a file at that path; configure a rewrite to `index.html`.
14. **How do you code-split routes?** Route `lazy` or `React.lazy` with dynamic `import()`, which Vite turns into separate chunks.
15. **What is framework mode?** React Router's Remix-derived mode with file-based routes and SSR via a Vite plugin.
