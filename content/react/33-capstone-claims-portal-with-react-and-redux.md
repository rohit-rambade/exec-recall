# Capstone: Claims Portal with React & Redux

An end-to-end build of the Claims Portal that ties the whole section together: Vite, TypeScript and Tailwind, React Router 7, Redux Toolkit with RTK Query, JWT auth with token refresh, URL-synced filters, role-based actions, validated forms, a dashboard, error handling, tests and deployment against the .NET Claims API from the Web API section.

## 1. Features and Screens

| Screen | Route | Who | What it does |
| --- | --- | --- | --- |
| Login | `/login` | Everyone | Email + password, calls `POST /api/auth/login`, stores tokens, redirects to the page you came from |
| Dashboard | `/` | Signed in | Totals and amounts by status (Pending, Approved, Rejected, Settled) |
| Claims list | `/claims` | Signed in | Table with status/hospital filters, sorting, pagination, all reflected in the URL |
| Claim details | `/claims/:claimId` | Signed in | Full claim, Approve (with amount) / Reject for `ClaimsOfficer` and `Admin` |
| New claim | `/claims/new` | `ClaimsOfficer`, `Admin` | React Hook Form + Zod, hospital dropdown, server validation errors mapped to fields |
| Not found / error | any | Everyone | Route error boundary with retry |

**Non-functional goals:** typed end to end, cached server data with automatic refetch after mutations, accessible markup, loading skeletons, toasts for actions, tests at three levels, one-command deploy.

## 2. Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser: claims-portal (Vite + React 19)"]
        UI["Components<br/>ClaimsList, ClaimDetails, NewClaimForm"]
        RR["React Router 7<br/>createBrowserRouter"]
        ST["Redux store<br/>auth, ui slices"]
        RQ["RTK Query claimsApi<br/>cache + tags"]
        BQ["baseQueryWithReauth<br/>Bearer token, refresh on 401"]
        UI --> RR
        UI -- "useAppSelector / dispatch" --> ST
        UI -- "useGetClaimsQuery ..." --> RQ
        RQ --> BQ
        BQ -- "reads token" --> ST
    end
    BQ -- "HTTPS JSON" --> API[".NET Claims API<br/>ASP.NET Core, JWT, ProblemDetails"]
    API -- "EF Core" --> DB[("SQL Server<br/>Claims, Policies, Hospitals")]
```

**Who owns which state**

| State | Owner | Why |
| --- | --- | --- |
| Claims, hospitals (server data) | RTK Query cache | Caching, deduping, refetch, invalidation |
| Current user, tokens | `authSlice` | Needed globally and by the base query |
| Toasts | `uiSlice` | Triggered from anywhere, rendered once |
| Filters, sort, page | URL search params | Shareable, survives refresh, back button works |
| Form values | React Hook Form | Local, high-frequency |
| Dialog open, input drafts | `useState` | Local to one component |

This matches the guidance in State Management Choices: do not copy server data into slices.

## 3. Final Folder Tree

```text
claims-portal/
├── public/
│   ├── config.json                 # optional runtime config (Building & Deploying)
│   └── staticwebapp.config.json
├── e2e/
│   └── approve-claim.spec.ts
├── src/
│   ├── app/
│   │   ├── store.ts                # setupStore, RootState, AppDispatch
│   │   ├── hooks.ts                # useAppDispatch, useAppSelector
│   │   ├── router.tsx              # createBrowserRouter
│   │   └── AppLayout.tsx           # header, nav, <Outlet/>, <Toaster/>
│   ├── features/
│   │   ├── auth/
│   │   │   ├── authSlice.ts
│   │   │   ├── authApi.ts          # login endpoint injected into claimsApi
│   │   │   ├── LoginPage.tsx
│   │   │   └── RequireAuth.tsx     # RequireAuth + RequireRole
│   │   ├── claims/
│   │   │   ├── types.ts
│   │   │   ├── claimsApi.ts
│   │   │   ├── ClaimsList.tsx
│   │   │   ├── ClaimsFilters.tsx
│   │   │   ├── ClaimDetails.tsx
│   │   │   ├── ApproveDialog.tsx
│   │   │   ├── NewClaimPage.tsx
│   │   │   ├── NewClaimForm.tsx
│   │   │   ├── newClaimSchema.ts
│   │   │   └── *.test.tsx
│   │   ├── dashboard/
│   │   │   └── DashboardPage.tsx
│   │   └── ui/
│   │       ├── uiSlice.ts          # toasts
│   │       └── Toaster.tsx
│   ├── components/                 # StatusBadge, Pagination, TableSkeleton, ErrorPanel, ConfirmDialog, RouteError
│   ├── hooks/                      # useDebounce
│   ├── lib/
│   │   ├── baseQuery.ts            # baseQueryWithReauth
│   │   ├── problemDetails.ts       # error helpers
│   │   ├── format.ts               # formatInr, formatDate
│   │   └── env.ts
│   ├── test/                       # setup.ts, server.ts, handlers.ts, test-utils.tsx
│   ├── index.css                   # @import "tailwindcss";
│   └── main.tsx
├── .env.development
├── .env.production
├── vite.config.ts
└── package.json
```

## 4. Milestone 1: Vite, TypeScript and Tailwind

```bash
npm create vite@latest claims-portal -- --template react-ts
cd claims-portal
npm install @reduxjs/toolkit react-redux react-router react-hook-form zod @hookform/resolvers jwt-decode
npm install -D tailwindcss @tailwindcss/vite vitest jsdom @testing-library/react @testing-library/dom \
  @testing-library/jest-dom @testing-library/user-event msw @playwright/test eslint-plugin-jsx-a11y
```

```ts
// vite.config.ts
/// <reference types="vitest/config" />
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  server: { port: 5173 },
  test: { environment: 'jsdom', globals: true, setupFiles: './src/test/setup.ts' },
});
```

```css
/* src/index.css (Tailwind v4: no tailwind.config.js needed) */
@import "tailwindcss";
```

```bash
# .env.development
VITE_API_URL=https://localhost:7080
```

```ts
// src/lib/format.ts
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
export const formatInr = (n: number | null) => (n == null ? '-' : inr.format(n));
export const formatDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });
```

Add `"paths": { "@/*": ["src/*"] }` and `"strict": true` to `tsconfig.app.json`. The .NET API must allow `http://localhost:5173` in its CORS policy. See Project Setup with Vite and Styling in React.

**Types** (`src/features/claims/types.ts`):

```ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';
export interface Claim { claimId: number; policyNo: string; patientName: string; hospitalName: string; claimDate: string; amount: number; approvedAmount: number | null; status: ClaimStatus; }
export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number; }
export interface CreateClaimRequest { policyId: number; hospitalId: number; claimDate: string; amount: number; }
export interface Hospital { hospitalId: number; name: string; }
export interface ClaimsQuery {
  status?: ClaimStatus; hospitalId?: number; page: number; pageSize: number;
  sortBy?: 'claimDate' | 'amount' | 'claimId'; sortDir?: 'asc' | 'desc';
}
```

## 5. Milestone 2: Router with Layout and Protected Routes

```tsx
// src/app/router.tsx
import { createBrowserRouter, Navigate } from 'react-router';
import { AppLayout } from './AppLayout';
import { RequireAuth, RequireRole } from '@/features/auth/RequireAuth';
import { LoginPage } from '@/features/auth/LoginPage';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { ClaimsList } from '@/features/claims/ClaimsList';
import { RouteError } from '@/components/RouteError';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,                     // gate: redirects to /login when signed out
    errorElement: <RouteError />,
    children: [
      {
        element: <AppLayout />,                   // header + nav + <Outlet/>
        errorElement: <RouteError />,             // errors render inside the layout
        children: [
          { index: true, element: <DashboardPage /> },
          { path: 'claims', element: <ClaimsList /> },
          {
            path: 'claims/new',
            element: <RequireRole roles={['ClaimsOfficer', 'Admin']} />,
            children: [
              {
                index: true,
                lazy: async () => ({ Component: (await import('@/features/claims/NewClaimPage')).NewClaimPage }),
              },
            ],
          },
          {
            path: 'claims/:claimId',
            lazy: async () => ({ Component: (await import('@/features/claims/ClaimDetails')).ClaimDetails }),
          },
        ],
      },
    ],
  },
  { path: '*', element: <Navigate to="/" replace /> },
]);
```

```tsx
// src/features/auth/RequireAuth.tsx
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAppSelector } from '@/app/hooks';
import { selectCurrentUser, selectHasRole, type Role } from './authSlice';

export function RequireAuth() {
  const user = useAppSelector(selectCurrentUser);
  const location = useLocation();
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

export function RequireRole({ roles }: { roles: Role[] }) {
  const allowed = useAppSelector(state => selectHasRole(state, roles));
  if (!allowed) return <p role="alert" className="p-6">You do not have permission to view this page.</p>;
  return <Outlet />;
}
```

```tsx
// src/app/AppLayout.tsx (essentials)
export function AppLayout() {
  const user = useAppSelector(selectCurrentUser)!;
  const dispatch = useAppDispatch();
  const signOut = () => { dispatch(loggedOut()); dispatch(claimsApi.util.resetApiState()); };   // drop cached data too

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="flex justify-between border-b bg-white px-6 py-3">
        <span className="font-semibold">Claims Portal</span>
        <span>{user.name} ({user.roles.join(', ')}) <button onClick={signOut}>Sign out</button></span>
      </header>
      <div className="flex">
        <nav aria-label="Main" className="w-52 p-4">
          <NavLink to="/" end>Dashboard</NavLink>
          <NavLink to="/claims" end>Claims</NavLink>
          <NavLink to="/claims/new">New claim</NavLink>
        </nav>
        <main id="main" tabIndex={-1} className="flex-1 p-6"><Outlet /></main>
      </div>
      <Toaster />
    </div>
  );
}
```

Hiding the route is UX; the .NET API's `[Authorize(Roles = "ClaimsOfficer,Admin")]` is the real check. See React Router and Authentication & Authorization.

## 6. Milestone 3: Store, Typed Hooks and authSlice

```ts
// src/features/auth/authSlice.ts
import { createSlice, createSelector, type PayloadAction } from '@reduxjs/toolkit';
import type { RootState } from '@/app/store';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
export interface User { name: string; email?: string; roles: Role[]; }
export interface AuthState { user: User | null; accessToken: string | null; refreshToken: string | null; }

const initialState: AuthState = { user: null, accessToken: null, refreshToken: null };

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    loggedIn: (_state, action: PayloadAction<{ user: User; accessToken: string; refreshToken: string | null }>) => action.payload,
    tokenRefreshed: (state, action: PayloadAction<{ accessToken: string; refreshToken: string | null }>) => {
      state.accessToken = action.payload.accessToken;
      state.refreshToken = action.payload.refreshToken;
    },
    loggedOut: () => initialState,
  },
});

export const { loggedIn, tokenRefreshed, loggedOut } = authSlice.actions;
export default authSlice.reducer;

export const selectCurrentUser = (s: RootState) => s.auth.user;
export const selectAccessToken = (s: RootState) => s.auth.accessToken;
export const selectHasRole = createSelector(
  [selectCurrentUser, (_s: RootState, roles: Role[]) => roles],
  (user, roles) => !!user && user.roles.some(r => roles.includes(r)),
);
```

`uiSlice` (`src/features/ui/uiSlice.ts`) holds `toasts: Toast[]` (`{ id, kind: 'success' | 'error', message }`) with two reducers: `toastAdded` (a `prepare` callback generates the id with `nanoid()`, so you dispatch `toastAdded('success', 'Claim 1002 approved')`) and `toastDismissed(id)`.

**The full `store.ts`**

```ts
// src/app/store.ts
import { combineReducers, configureStore, createListenerMiddleware, isAnyOf } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import authReducer, { loggedIn, loggedOut, tokenRefreshed, type AuthState } from '@/features/auth/authSlice';
import uiReducer, { toastAdded, toastDismissed } from '@/features/ui/uiSlice';
import { claimsApi } from '@/features/claims/claimsApi';

const rootReducer = combineReducers({
  auth: authReducer,
  ui: uiReducer,
  [claimsApi.reducerPath]: claimsApi.reducer,
});
export type RootState = ReturnType<typeof rootReducer>;

const AUTH_KEY = 'claims-portal.auth';

// Side effects that react to actions: persist auth, auto-dismiss toasts
const listener = createListenerMiddleware();

listener.startListening({
  matcher: isAnyOf(loggedIn, tokenRefreshed, loggedOut),
  effect: (_action, api) => {
    const { auth } = api.getState() as RootState;
    try {
      if (auth.user) localStorage.setItem(AUTH_KEY, JSON.stringify(auth));
      else localStorage.removeItem(AUTH_KEY);
    } catch { /* storage unavailable: stay signed in for this tab only */ }
  },
});

listener.startListening({
  actionCreator: toastAdded,
  effect: async (action, api) => {
    await api.delay(action.payload.kind === 'error' ? 8000 : 4000);
    api.dispatch(toastDismissed(action.payload.id));
  },
});

function loadAuth(): AuthState | undefined {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    return raw ? (JSON.parse(raw) as AuthState) : undefined;
  } catch {
    return undefined;
  }
}

export function setupStore(preloadedState?: Partial<RootState>) {
  const store = configureStore({
    reducer: rootReducer,
    preloadedState,
    middleware: getDefault => getDefault().prepend(listener.middleware).concat(claimsApi.middleware),
  });
  setupListeners(store.dispatch);   // refetchOnFocus / refetchOnReconnect
  return store;
}

export const store = setupStore({ auth: loadAuth() });

export type AppStore = ReturnType<typeof setupStore>;
export type AppDispatch = AppStore['dispatch'];
```

`setupStore` is a factory so tests get a fresh store each time (see Testing React Apps). Storing tokens in `localStorage` is a pragmatic choice here; Authentication & Authorization discusses the in-memory + `httpOnly` refresh cookie alternative.

```ts
// src/app/hooks.ts
import { useDispatch, useSelector } from 'react-redux';
import type { AppDispatch, RootState } from './store';

export const useAppDispatch = useDispatch.withTypes<AppDispatch>();
export const useAppSelector = useSelector.withTypes<RootState>();
```

```tsx
// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { RouterProvider } from 'react-router';
import { store } from '@/app/store';
import { router } from '@/app/router';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  </StrictMode>,
);
```

## 7. Milestone 4: Login and JWT Handling with a Reauth Base Query

**Base query with token refresh.** Every request gets `Authorization: Bearer <accessToken>`. On a 401 it tries one refresh, retries the request, and logs out if refresh fails. A shared promise stops five parallel 401s from triggering five refreshes. The refresh endpoint name depends on your API (the Web API section's JWT page); `POST /api/auth/refresh` is assumed here.

```ts
// src/lib/baseQuery.ts
import { fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { RootState } from '@/app/store';
import { loggedOut, tokenRefreshed } from '@/features/auth/authSlice';

const rawBaseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL,
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

let refreshing: Promise<boolean> | null = null;

export const baseQueryWithReauth: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (args, api, extra) => {
  if (refreshing) await refreshing;                 // wait for an in-flight refresh first
  let result = await rawBaseQuery(args, api, extra);

  if (result.error?.status === 401) {
    const refreshToken = (api.getState() as RootState).auth.refreshToken;
    if (!refreshToken) { api.dispatch(loggedOut()); return result; }

    refreshing ??= (async () => {
      const r = await rawBaseQuery({ url: '/api/auth/refresh', method: 'POST', body: { refreshToken } }, api, extra);
      if (r.data) {
        const { accessToken, refreshToken: next } = r.data as { accessToken: string; refreshToken: string };
        api.dispatch(tokenRefreshed({ accessToken, refreshToken: next }));
        return true;
      }
      api.dispatch(loggedOut());
      return false;
    })().finally(() => { refreshing = null; });

    if (await refreshing) result = await rawBaseQuery(args, api, extra);   // retry once
  }
  return result;
};
```

**Login endpoint** injected into the same API so it shares the base query:

```ts
// src/features/auth/authApi.ts
import { jwtDecode } from 'jwt-decode';
import { claimsApi } from '@/features/claims/claimsApi';
import { loggedIn, type Role, type User } from './authSlice';

interface LoginRequest { email: string; password: string; }
interface LoginResponse { accessToken: string; refreshToken: string; expiresIn: number; }
interface JwtPayload { name?: string; email?: string; role?: string | string[]; [k: string]: unknown; }

const MS_ROLE = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role';

function userFromToken(token: string): User {
  const p = jwtDecode<JwtPayload>(token);           // decode only; the API verifies signatures
  const raw = p.role ?? (p[MS_ROLE] as string | string[] | undefined) ?? [];
  return { name: p.name ?? p.email ?? 'User', email: p.email, roles: (Array.isArray(raw) ? raw : [raw]) as Role[] };
}

export const authApi = claimsApi.injectEndpoints({
  endpoints: build => ({
    login: build.mutation<LoginResponse, LoginRequest>({
      query: body => ({ url: '/api/auth/login', method: 'POST', body }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        const { data } = await queryFulfilled;
        dispatch(loggedIn({ user: userFromToken(data.accessToken), accessToken: data.accessToken, refreshToken: data.refreshToken }));
      },
    }),
  }),
});

export const { useLoginMutation } = authApi;
```

```tsx
// src/features/auth/LoginPage.tsx (essentials; full form markup as in Forms with React Hook Form & Zod)
const loginSchema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
type LoginValues = z.infer<typeof loginSchema>;

export function LoginPage() {
  const [login, { isLoading, error }] = useLoginMutation();
  const navigate = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from ?? '/';
  const { register, handleSubmit, formState: { errors } } = useForm<LoginValues>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: LoginValues) => {
    try {
      await login(values).unwrap();          // onQueryStarted has already dispatched loggedIn
      navigate(from, { replace: true });     // back to the page that redirected here
    } catch { /* shown below */ }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      {/* Email + Password inputs with labels, autoComplete="username" / "current-password" */}
      {error && <p role="alert">{getErrorMessage(error)}</p>}
      <button disabled={isLoading}>{isLoading ? 'Signing in...' : 'Sign in'}</button>
    </form>
  );
}
```

```ts
// src/lib/problemDetails.ts
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';

export interface ProblemDetails { type?: string; title?: string; status?: number; detail?: string; errors?: Record<string, string[]>; }

export function isProblemDetails(x: unknown): x is ProblemDetails {
  return typeof x === 'object' && x !== null && ('title' in x || 'detail' in x);
}

export function getErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return '';
  if ('status' in error) {
    if (error.status === 'FETCH_ERROR') return 'Cannot reach the Claims API. Check your connection.';
    if (error.status === 401) return 'Invalid email or password.';
    if (isProblemDetails(error.data)) return error.data.detail ?? error.data.title ?? 'Request failed';
    return `Request failed (${error.status})`;
  }
  return error.message ?? 'Unexpected error';
}
```

## 8. Milestone 5: claimsApi with RTK Query

Tags drive refetching: lists provide `{ type: 'Claim', id: 'LIST' }` plus one tag per claim; mutations invalidate what they change. Approve is **optimistic**: the details page shows "Approved" immediately and rolls back if the API refuses.

**The full `claimsApi.ts`**

```ts
// src/features/claims/claimsApi.ts
import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from '@/lib/baseQuery';
import type { Claim, ClaimsQuery, CreateClaimRequest, Hospital, PagedResult } from './types';

export const claimsApi = createApi({
  reducerPath: 'claimsApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Claim', 'Hospital'],
  keepUnusedDataFor: 60,              // seconds to keep cache after the last subscriber unmounts
  refetchOnFocus: true,
  endpoints: build => ({
    getClaims: build.query<PagedResult<Claim>, ClaimsQuery>({
      query: q => ({ url: '/api/claims', params: q }),   // undefined params are dropped
      providesTags: result => [
        { type: 'Claim', id: 'LIST' },
        ...(result?.items.map(c => ({ type: 'Claim' as const, id: c.claimId })) ?? []),
      ],
    }),

    getClaim: build.query<Claim, number>({
      query: id => `/api/claims/${id}`,
      providesTags: (_r, _e, id) => [{ type: 'Claim', id }],
    }),

    createClaim: build.mutation<Claim, CreateClaimRequest>({
      query: body => ({ url: '/api/claims', method: 'POST', body }),
      invalidatesTags: [{ type: 'Claim', id: 'LIST' }],
    }),

    approveClaim: build.mutation<Claim, { claimId: number; approvedAmount: number }>({
      query: ({ claimId, approvedAmount }) => ({
        url: `/api/claims/${claimId}/approve`, method: 'POST', body: { approvedAmount },
      }),
      async onQueryStarted({ claimId, approvedAmount }, { dispatch, queryFulfilled }) {
        const patch = dispatch(
          claimsApi.util.updateQueryData('getClaim', claimId, draft => {
            draft.status = 'Approved';
            draft.approvedAmount = approvedAmount;
          }),
        );
        try {
          await queryFulfilled;
        } catch {
          patch.undo();                 // roll back the optimistic change
        }
      },
      invalidatesTags: (_r, _e, { claimId }) => [{ type: 'Claim', id: claimId }, { type: 'Claim', id: 'LIST' }],
    }),

    rejectClaim: build.mutation<Claim, { claimId: number; reason?: string }>({
      query: ({ claimId, reason }) => ({ url: `/api/claims/${claimId}/reject`, method: 'POST', body: { reason } }),
      invalidatesTags: (_r, _e, { claimId }) => [{ type: 'Claim', id: claimId }, { type: 'Claim', id: 'LIST' }],
    }),

    getHospitals: build.query<Hospital[], void>({
      query: () => '/api/hospitals',
      providesTags: ['Hospital'],
      keepUnusedDataFor: 3600,          // reference data changes rarely
    }),
  }),
});

export const {
  useGetClaimsQuery,
  useGetClaimQuery,
  useCreateClaimMutation,
  useApproveClaimMutation,
  useRejectClaimMutation,
  useGetHospitalsQuery,
} = claimsApi;
```

The optimistic update only patches `getClaim(id)`; lists are refreshed by the `LIST` tag after success. To patch every cached list too, loop over `claimsApi.util.selectInvalidatedBy(getState(), [{ type: 'Claim', id: claimId }])` and call `updateQueryData('getClaims', originalArgs, ...)` for each (see RTK Query and Redux Advanced Patterns).

## 9. Milestone 6: Claims List with URL-Synced Filters, Sorting and Pagination

All list state lives in the URL: `/claims?status=Pending&hospitalId=2&sortBy=amount&sortDir=desc&page=2`. A shared link reproduces the exact view, and the RTK Query cache key follows automatically.

**The full `ClaimsList.tsx`**

```tsx
// src/features/claims/ClaimsList.tsx
import { Link, useSearchParams } from 'react-router';
import { useGetClaimsQuery, useGetHospitalsQuery } from './claimsApi';
import type { ClaimStatus, ClaimsQuery } from './types';
import { StatusBadge } from '@/components/StatusBadge';
import { Pagination } from '@/components/Pagination';
import { TableSkeleton } from '@/components/TableSkeleton';
import { ErrorPanel } from '@/components/ErrorPanel';
import { formatDate, formatInr } from '@/lib/format';

const STATUSES: ClaimStatus[] = ['Pending', 'Approved', 'Rejected', 'Settled'];
const PAGE_SIZE = 10;
type SortBy = NonNullable<ClaimsQuery['sortBy']>;

function readQuery(sp: URLSearchParams): ClaimsQuery {
  const status = sp.get('status');
  const hospitalId = Number(sp.get('hospitalId'));
  const sortBy = sp.get('sortBy');
  return {
    status: STATUSES.includes(status as ClaimStatus) ? (status as ClaimStatus) : undefined,
    hospitalId: hospitalId > 0 ? hospitalId : undefined,
    page: Math.max(1, Number(sp.get('page')) || 1),
    pageSize: PAGE_SIZE,
    sortBy: sortBy === 'amount' || sortBy === 'claimId' ? sortBy : 'claimDate',
    sortDir: sp.get('sortDir') === 'asc' ? 'asc' : 'desc',
  };
}

export function ClaimsList() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = readQuery(searchParams);
  const { data, isLoading, isFetching, error, refetch } = useGetClaimsQuery(query);
  const { data: hospitals = [] } = useGetHospitalsQuery();

  // Update one or more params; filter changes reset to page 1
  const update = (changes: Record<string, string | undefined>, resetPage = true) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k);
      if (resetPage) next.delete('page');
      return next;
    });
  };

  const toggleSort = (column: SortBy) =>
    update({ sortBy: column, sortDir: query.sortBy === column && query.sortDir === 'desc' ? 'asc' : 'desc' });

  const ariaSort = (column: SortBy) =>
    query.sortBy === column ? (query.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';

  return (
    <section aria-labelledby="claims-heading" className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 id="claims-heading" className="text-2xl font-semibold">Claims</h1>
        <Link to="/claims/new" className="rounded bg-cyan-700 px-3 py-2 text-white">New claim</Link>
      </div>

      <div className="flex flex-wrap gap-4" role="search" aria-label="Filter claims">
        <label className="flex flex-col text-sm">
          Status
          <select value={query.status ?? ''} onChange={e => update({ status: e.target.value || undefined })} className="rounded border p-2">
            <option value="">All statuses</option>
            {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex flex-col text-sm">
          Hospital
          <select value={query.hospitalId ?? ''} onChange={e => update({ hospitalId: e.target.value || undefined })} className="rounded border p-2">
            <option value="">All hospitals</option>
            {hospitals.map(h => <option key={h.hospitalId} value={h.hospitalId}>{h.name}</option>)}
          </select>
        </label>
        {(query.status || query.hospitalId) && (
          <button type="button" onClick={() => setSearchParams({})} className="self-end underline">Clear filters</button>
        )}
      </div>

      {isLoading ? (
        <TableSkeleton rows={5} label="Loading claims" />
      ) : error ? (
        <ErrorPanel error={error} onRetry={refetch} />
      ) : !data || data.items.length === 0 ? (
        <p className="rounded border bg-white p-6 text-center">No claims match these filters.</p>
      ) : (
        <>
          <div role="region" aria-label="Claims table" tabIndex={0} className="overflow-x-auto rounded border bg-white">
            <table className="w-full text-left text-sm" aria-busy={isFetching}>
              <caption className="sr-only">Claims</caption>
              <thead className="bg-slate-100">
                <tr>
                  <th scope="col" aria-sort={ariaSort('claimId')} className="p-2">
                    <button type="button" onClick={() => toggleSort('claimId')}>Claim #</button>
                  </th>
                  <th scope="col" className="p-2">Policy</th>
                  <th scope="col" className="p-2">Patient</th>
                  <th scope="col" className="p-2">Hospital</th>
                  <th scope="col" aria-sort={ariaSort('claimDate')} className="p-2">
                    <button type="button" onClick={() => toggleSort('claimDate')}>Date</button>
                  </th>
                  <th scope="col" aria-sort={ariaSort('amount')} className="p-2 text-right">
                    <button type="button" onClick={() => toggleSort('amount')}>Amount</button>
                  </th>
                  <th scope="col" className="p-2">Status</th>
                  <th scope="col" className="p-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className={isFetching ? 'opacity-60' : undefined}>
                {data.items.map(c => (
                  <tr key={c.claimId} className="border-t">
                    <th scope="row" className="p-2 font-medium">{c.claimId}</th>
                    <td className="p-2">{c.policyNo}</td>
                    <td className="p-2">{c.patientName}</td>
                    <td className="p-2">{c.hospitalName}</td>
                    <td className="p-2">{formatDate(c.claimDate)}</td>
                    <td className="p-2 text-right">{formatInr(c.amount)}</td>
                    <td className="p-2"><StatusBadge status={c.status} /></td>
                    <td className="p-2">
                      <Link to={`/claims/${c.claimId}`} aria-label={`View claim ${c.claimId}`} className="underline">View</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={data.page}
            totalPages={data.totalPages}
            totalCount={data.totalCount}
            onPageChange={p => update({ page: String(p) }, false)}
          />
        </>
      )}
    </section>
  );
}
```

```text
Claims                                                    [New claim]
Status [Pending v]  Hospital [All hospitals v]  Clear filters
Claim # | Policy   | Patient     | Hospital  | Date        | Amount       | Status
1007    | POL-1004 | Kavya Nair  | City Care | 5 Nov 2025  | ₹15,000.00   | Pending
1002    | POL-1001 | Ravi Kumar  | Lifeline  | 2 Sept 2025 | ₹1,20,000.00 | Pending
Showing 1-2 of 2 claims                                  < Prev  1  Next >
```

`isLoading` is true only for the first load; `isFetching` is true on every refetch, so the old page stays visible (dimmed) while the next page loads. For a patient-name search box, debounce the input with `useDebounce` before writing it to the URL (see Custom Hooks).

## 10. Milestone 7: Claim Details with Role-Based Approve/Reject

```tsx
// src/features/claims/ClaimDetails.tsx
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { useApproveClaimMutation, useGetClaimQuery, useRejectClaimMutation } from './claimsApi';
import { useAppDispatch, useAppSelector } from '@/app/hooks';
import { selectHasRole } from '@/features/auth/authSlice';
import { toastAdded } from '@/features/ui/uiSlice';
import { ApproveDialog } from './ApproveDialog';
import { StatusBadge } from '@/components/StatusBadge';
import { ErrorPanel } from '@/components/ErrorPanel';
import { formatDate, formatInr } from '@/lib/format';
import { getErrorMessage } from '@/lib/problemDetails';

export function ClaimDetails() {
  const claimId = Number(useParams().claimId);
  const { data: claim, isLoading, error, refetch } = useGetClaimQuery(claimId, { skip: !claimId });
  const [approve, approveState] = useApproveClaimMutation();
  const [reject, rejectState] = useRejectClaimMutation();
  const canDecide = useAppSelector(s => selectHasRole(s, ['ClaimsOfficer', 'Admin']));
  const dispatch = useAppDispatch();
  const [dialogOpen, setDialogOpen] = useState(false);

  if (isLoading) return <div role="status" aria-label="Loading claim" className="h-40 animate-pulse rounded bg-slate-200" />;
  if (error || !claim) return <ErrorPanel error={error} onRetry={refetch} />;

  const onApprove = async (approvedAmount: number) => {
    setDialogOpen(false);
    try {
      await approve({ claimId, approvedAmount }).unwrap();
      dispatch(toastAdded('success', `Claim ${claimId} approved`));
    } catch (e) {
      dispatch(toastAdded('error', getErrorMessage(e as never)));
    }
  };

  const onReject = async () => {
    if (!window.confirm(`Reject claim ${claimId}?`)) return;
    try {
      await reject({ claimId }).unwrap();
      dispatch(toastAdded('success', `Claim ${claimId} rejected`));
    } catch (e) {
      dispatch(toastAdded('error', getErrorMessage(e as never)));
    }
  };

  const busy = approveState.isLoading || rejectState.isLoading;

  return (
    <article className="max-w-2xl space-y-4">
      <Link to="/claims" className="underline">Back to claims</Link>
      <h1 className="text-2xl font-semibold">Claim {claim.claimId} <StatusBadge status={claim.status} /></h1>
      <dl className="grid grid-cols-2 gap-2 rounded border bg-white p-4">
        <dt>Policy</dt><dd>{claim.policyNo}</dd>
        <dt>Patient</dt><dd>{claim.patientName}</dd>
        <dt>Hospital</dt><dd>{claim.hospitalName}</dd>
        <dt>Claim date</dt><dd>{formatDate(claim.claimDate)}</dd>
        <dt>Amount</dt><dd>{formatInr(claim.amount)}</dd>
        <dt>Approved amount</dt><dd>{formatInr(claim.approvedAmount)}</dd>
      </dl>

      {canDecide && claim.status === 'Pending' && (
        <div className="flex gap-3">
          <button disabled={busy} onClick={() => setDialogOpen(true)} className="rounded bg-green-700 px-4 py-2 text-white">Approve</button>
          <button disabled={busy} onClick={onReject} className="rounded bg-red-700 px-4 py-2 text-white">Reject</button>
        </div>
      )}

      <ApproveDialog open={dialogOpen} claim={claim} onConfirm={onApprove} onClose={() => setDialogOpen(false)} />
    </article>
  );
}
```

`ApproveDialog` is the native `<dialog>` pattern from Accessibility & Best Practices: `showModal()` when `open` becomes true (focus moves in, background becomes inert, Esc closes), a labelled number input defaulting to `claim.amount`, validation that the amount is greater than 0 and not above the claimed amount, and a **Confirm approval** button that calls `onConfirm(amount)`.

Because of the optimistic update in `claimsApi`, the badge switches to Approved the instant the officer confirms; if the API returns 409 (for example, already decided by someone else) it flips back and an error toast shows the ProblemDetails `detail`.

## 11. Milestone 8: New Claim Form with React Hook Form, Zod and Server Errors

```ts
// src/features/claims/newClaimSchema.ts
import { z } from 'zod';

export const newClaimSchema = z.object({
  policyId: z.number({ message: 'Policy is required' }).int().positive('Policy is required'),
  hospitalId: z.number({ message: 'Choose a hospital' }).int().positive('Choose a hospital'),
  claimDate: z.string().min(1, 'Claim date is required')
    .refine(d => new Date(d) <= new Date(), 'Claim date cannot be in the future'),
  amount: z.number({ message: 'Amount must be greater than 0' }).positive('Amount must be greater than 0')
    .max(10_000_000, 'Amount looks too large'),
});

export type NewClaimValues = z.infer<typeof newClaimSchema>;   // same shape as CreateClaimRequest
```

`NewClaimForm` is the React Hook Form component from Forms with React Hook Form & Zod: `useForm<NewClaimValues>({ resolver: zodResolver(newClaimSchema) })`, inputs registered with `valueAsNumber` for numbers, each error linked with `aria-describedby`/`aria-invalid`, and `errors.root?.server` shown in a `role="alert"` paragraph. Its `onSubmit` prop is typed `(values: NewClaimValues, setError: UseFormSetError<NewClaimValues>) => Promise<void>` and is called as `handleSubmit(v => onSubmit(v, setError))`, so the page can push server errors back into the form.

**Mapping ASP.NET Core validation errors** (`errors: { "Amount": ["..."] }`, PascalCase keys) to form fields:

```tsx
// src/features/claims/NewClaimPage.tsx
import { useNavigate } from 'react-router';
import type { UseFormSetError } from 'react-hook-form';
import { useCreateClaimMutation, useGetHospitalsQuery } from './claimsApi';
import { NewClaimForm } from './NewClaimForm';
import type { NewClaimValues } from './newClaimSchema';
import { useAppDispatch } from '@/app/hooks';
import { toastAdded } from '@/features/ui/uiSlice';
import { isProblemDetails } from '@/lib/problemDetails';

const camel = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function NewClaimPage() {
  const { data: hospitals = [] } = useGetHospitalsQuery();
  const [createClaim] = useCreateClaimMutation();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();

  const handleSubmit = async (values: NewClaimValues, setError: UseFormSetError<NewClaimValues>) => {
    try {
      const created = await createClaim(values).unwrap();
      dispatch(toastAdded('success', `Claim ${created.claimId} created`));
      navigate(`/claims/${created.claimId}`);
    } catch (err) {
      const data = (err as { data?: unknown }).data;
      if (isProblemDetails(data) && data.errors) {
        for (const [key, messages] of Object.entries(data.errors)) {
          const name = camel(key.replace(/^\$\./, '')) as keyof NewClaimValues;
          setError(name, { type: 'server', message: messages[0] });
        }
      } else {
        setError('root.server', { type: 'server', message: isProblemDetails(data) ? data.detail ?? data.title ?? 'Could not create claim' : 'Could not create claim' });
      }
    }
  };

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">New claim</h1>
      <NewClaimForm hospitals={hospitals} onSubmit={handleSubmit} />
    </section>
  );
}
```

Client-side Zod gives instant feedback; the server's FluentValidation/DataAnnotations remain the source of truth (for example "Policy 99 does not exist" can only come from the server). See Forms with React Hook Form & Zod.

## 12. Milestone 9: Dashboard with Totals by Status

**Option A: derive totals with `createSelector`** from a cached query. Fine for small data sets; it loads one large page.

```tsx
// src/features/dashboard/DashboardPage.tsx
import { createSelector } from '@reduxjs/toolkit';
import { useGetClaimsQuery } from '@/features/claims/claimsApi';
import type { Claim, ClaimStatus } from '@/features/claims/types';
import { formatInr } from '@/lib/format';
import { ErrorPanel } from '@/components/ErrorPanel';

type Totals = Record<ClaimStatus, { count: number; amount: number }>;
const empty = (): Totals => ({ Pending: { count: 0, amount: 0 }, Approved: { count: 0, amount: 0 }, Rejected: { count: 0, amount: 0 }, Settled: { count: 0, amount: 0 } });

const selectTotals = createSelector(
  [(items: Claim[] | undefined) => items],
  items => (items ?? []).reduce((t, c) => {
    t[c.status].count += 1;
    t[c.status].amount += c.amount;
    return t;
  }, empty()),
);

export function DashboardPage() {
  const { totals, isLoading, error, refetch } = useGetClaimsQuery(
    { page: 1, pageSize: 1000 },
    { selectFromResult: r => ({ ...r, totals: selectTotals(r.data?.items) }) },   // memoised: stable reference
  );

  if (error) return <ErrorPanel error={error} onRetry={refetch} />;

  return (
    <section>
      <h1 className="mb-4 text-2xl font-semibold">Dashboard</h1>
      <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {(Object.keys(totals) as ClaimStatus[]).map(status => (
          <li key={status} className="rounded border bg-white p-4">
            <h2 className="text-sm text-slate-600">{status}</h2>
            {isLoading ? <div className="h-8 animate-pulse rounded bg-slate-200" /> : (
              <>
                <p className="text-3xl font-semibold">{totals[status].count}</p>
                <p>{formatInr(totals[status].amount)}</p>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
```

```text
Pending          Approved         Rejected         Settled
2                1                1                3
₹1,35,000.00     ₹30,000.00       ₹85,000.00       ₹3,55,000.00
```

**Option B (better at scale): a stats endpoint.** Add `GET /api/claims/stats` to the .NET API (a `GROUP BY Status` query) and a `getClaimStats` query that `providesTags: [{ type: 'Claim', id: 'LIST' }]`, so approving or creating a claim refreshes the dashboard too. Aggregating in SQL Server beats downloading every claim.

## 13. Milestone 10: Error Boundaries, Toasts and Skeletons

```tsx
// src/components/RouteError.tsx
import { isRouteErrorResponse, Link, useRouteError } from 'react-router';

export function RouteError() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error) ? `${error.status} ${error.statusText}`
    : error instanceof Error ? error.message : 'Something went wrong';
  return (
    <div role="alert" className="space-y-2 p-6">
      <h1 className="text-xl font-semibold">Sorry, this page failed to load</h1>
      <p>{message}</p>
      <button onClick={() => window.location.reload()} className="underline">Reload</button> <Link to="/">Go to dashboard</Link>
    </div>
  );
}
```

```tsx
// src/components/ErrorPanel.tsx
import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';
import { getErrorMessage } from '@/lib/problemDetails';

export function ErrorPanel({ error, onRetry }: { error: FetchBaseQueryError | SerializedError | undefined; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded border border-red-300 bg-red-50 p-4">
      <p>{getErrorMessage(error) || 'Not found'}</p>
      {onRetry && <button onClick={onRetry} className="mt-2 underline">Try again</button>}
    </div>
  );
}
```

`TableSkeleton` renders a `role="status"` container with an `aria-label` ("Loading claims") and a few pulsing bars. `Toaster` maps `state.ui.toasts` into two pre-mounted live regions, `role="status"` for success and `role="alert"` for errors, each toast with a Dismiss button dispatching `toastDismissed` (the code is on Accessibility & Best Practices).

Route `errorElement`s catch render and lazy-loading errors; RTK Query errors are values (`error`) handled by `ErrorPanel`; action failures become toasts. For non-route parts, use `react-error-boundary` (see Error Handling & Suspense). The toast containers are mounted once in `AppLayout`, so screen readers announce new messages (see Accessibility & Best Practices).

## 14. Milestone 11: Tests

**Unit:** `authSlice` reducer, `newClaimSchema`, `formatInr`, `selectTotals`. **Component + MSW:** `ClaimsList` (loading, data, filter from URL, error), `ClaimDetails` (Viewer has no Approve; officer approves optimistically), `NewClaimForm` (validation, server error mapping). **E2E:** one Playwright journey. Setup, handlers and `renderWithProviders` are on Testing React Apps.

```tsx
// src/features/claims/ClaimDetails.test.tsx
import { screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/test-utils';
import { ClaimDetails } from './ClaimDetails';
import { Toaster } from '@/features/ui/Toaster';

const page = <><ClaimDetails /><Toaster /></>;   // toasts render outside the page in the real layout
const officer = { auth: { user: { name: 'Priya', roles: ['ClaimsOfficer' as const] }, accessToken: 't', refreshToken: 'r' } };

it('approves a pending claim optimistically', async () => {
  const { user } = renderWithProviders(page, { route: '/claims/1002', path: '/claims/:claimId', preloadedState: officer });

  await user.click(await screen.findByRole('button', { name: 'Approve' }));
  await user.clear(screen.getByLabelText(/approved amount/i));
  await user.type(screen.getByLabelText(/approved amount/i), '110000');
  await user.click(screen.getByRole('button', { name: /confirm approval/i }));

  expect(await screen.findByText('Approved')).toBeInTheDocument();
  expect(await screen.findByRole('status')).toHaveTextContent('Claim 1002 approved');
});

```

jsdom does not fully implement `<dialog>`, so add a small stub to `src/test/setup.ts`: `HTMLDialogElement.prototype.showModal = function () { this.open = true; }` and `HTMLDialogElement.prototype.close = function () { this.open = false; }`. A second test overrides the approve handler with `server.use(...)` to return a 409 ProblemDetails and asserts that the badge returns to Pending and the error toast shows `detail`. The Playwright login → open 1002 → approve flow is shown in full on Testing React Apps.

## 15. Milestone 12: Build and Deploy

1. **API first:** deploy the .NET Claims API (Azure App Service or Container Apps) with SQL Server/Azure SQL, and note its URL, for example `https://claims-api.azurewebsites.net`.
2. **Configure the SPA:** `.env.production` with `VITE_API_URL=https://claims-api.azurewebsites.net` (or empty when using the SWA linked backend / same origin).
3. **CORS:** allow the portal's origin on the API (`https://claims-portal.vercel.app` or the SWA domain).
4. **Host:**
   - **Vercel:** import repo, framework Vite, env var `VITE_API_URL`, `vercel.json` rewrite to `/index.html`.
   - **Azure Static Web Apps:** portal creates a GitHub Actions workflow; add `public/staticwebapp.config.json` with `navigationFallback`; optionally link the API so `/api/*` is same-origin.
5. **CI:** lint, `tsc -b`, `vitest run`, `vite build`, Playwright against a staging API, then deploy.
6. **Smoke test** on the live URL: sign in as a test officer, filter Pending, approve 1007, create a claim, refresh on `/claims/1007` (fallback works), sign out.
7. **Monitor:** Sentry or Application Insights, web vitals.

Full configs (Vercel, Netlify, SWA, nginx Docker, ASP.NET `wwwroot`, GitHub Actions) are on Building & Deploying.

## 16. Milestones Mapped to Pages

| Milestone | Builds on |
| --- | --- |
| 1. Vite + TS + Tailwind | Project Setup with Vite, TypeScript for React, Styling in React |
| 2. Router, layout, protected routes | React Router, Components & Props |
| 3. Store, typed hooks, authSlice | Introduction to Redux, Redux Toolkit Basics, Redux Advanced Patterns |
| 4. Login, JWT, reauth base query | Authentication & Authorization, RTK Query |
| 5. claimsApi, tags, optimistic approve | RTK Query, Fetching Data from APIs, Redux Advanced Patterns |
| 6. Claims list with URL state | State with useState, React Router, Custom Hooks, Performance Optimization |
| 7. Claim details, role-based actions | useRef, useMemo & useCallback, Accessibility & Best Practices |
| 8. New claim form | Handling Events & Forms, Forms with React Hook Form & Zod |
| 9. Dashboard totals | Redux Advanced Patterns (`createSelector`), State Management Choices |
| 10. Error boundaries, toasts, skeletons | Error Handling & Suspense, React 19 Features, Accessibility & Best Practices |
| 11. Tests | Testing React Apps |
| 12. Build and deploy | Building & Deploying, Server-Side Rendering & Next.js (alternative) |

**Possible extensions:** claim edit (`PUT`) and delete with confirm, document upload, real-time status updates with SignalR, a patient-name search with debounce, dark mode, React Compiler for automatic memoisation, i18n, and a Next.js version of the portal.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Server data lives in the RTK Query cache; only auth and UI state live in slices; filters live in the URL.
- `setupStore(preloadedState)` is a factory so tests and the app share wiring but not state.
- Typed hooks (`useAppDispatch`, `useAppSelector`) remove casts from every component.
- `baseQueryWithReauth` attaches the Bearer token, refreshes once on 401, and logs out on failure.
- Tags (`Claim`, `LIST`) make mutations refetch exactly the affected queries.
- Optimistic approve: `updateQueryData` in `onQueryStarted`, `patch.undo()` on failure.
- Protect routes with `RequireAuth`/`RequireRole` layouts, but rely on the .NET API for real authorisation.
- Map ProblemDetails `errors` to form fields with `setError`; show `detail` for other failures.
- Consistent loading (skeletons), error (`ErrorPanel` / route `errorElement`) and success (toasts in live regions).
- Ship with tests at three levels and an SPA fallback on the host.

**Cheat sheet**

```ts
// store
export const store = setupStore({ auth: loadAuth() });
export const useAppSelector = useSelector.withTypes<RootState>();

// API
getClaims: build.query<PagedResult<Claim>, ClaimsQuery>({ query: q => ({ url: '/api/claims', params: q }), providesTags: [...] })
approveClaim: build.mutation({ ..., onQueryStarted: optimisticPatch, invalidatesTags: (_r, _e, { claimId }) => [{ type: 'Claim', id: claimId }] })

// components
const [sp, setSp] = useSearchParams();
const { data, isLoading, isFetching, error } = useGetClaimsQuery(readQuery(sp));
const [approve] = useApproveClaimMutation();
await approve({ claimId, approvedAmount }).unwrap();

// router
createBrowserRouter([{ path: '/login', element: <LoginPage /> },
  { element: <RequireAuth />, children: [{ element: <AppLayout />, children: [/* pages */] }] }]);
```

**Checklist**

- [ ] Scaffold the Vite + TS + Tailwind project with the `@` alias
- [ ] Build the router with `RequireAuth`, `RequireRole`, layout and lazy routes
- [ ] Create `store.ts`, typed hooks, `authSlice` and `uiSlice`
- [ ] Implement login and `baseQueryWithReauth`
- [ ] Write `claimsApi` with tags and optimistic approve
- [ ] Build `ClaimsList` with URL-synced filters, sorting and pagination
- [ ] Build `ClaimDetails` with role-based approve/reject and toasts
- [ ] Build `NewClaimForm` with Zod and server error mapping
- [ ] Add the dashboard, error boundaries, tests and deploy to Vercel or Azure SWA

**Interview questions (short answers)**

1. **How did you split state in the Claims Portal?** Server data in RTK Query, auth and toasts in slices, filters in the URL, form values in React Hook Form, local UI in `useState`.
2. **Why put filters and pagination in the URL?** Links are shareable, refresh and back/forward work, and the query args derive from one source of truth.
3. **How does the app attach and refresh JWTs?** `prepareHeaders` adds the Bearer token; a wrapping base query catches 401, refreshes once (shared promise), retries, or logs out.
4. **How do tags work in your claimsApi?** Queries provide `Claim` tags per id plus `LIST`; mutations invalidate the ids/LIST they change, triggering refetches.
5. **How did you implement optimistic approve?** `onQueryStarted` patches the cached claim with `updateQueryData`, then `undo()` if `queryFulfilled` rejects.
6. **How are protected routes implemented with React Router 7?** Pathless layout routes (`RequireAuth`, `RequireRole`) render `<Outlet/>` or `<Navigate to="/login" state={{ from }} />`.
7. **Is hiding the Approve button enough security?** No; the API enforces roles. The UI check only improves UX.
8. **How do you show server-side validation errors in the form?** Read ProblemDetails `errors`, convert keys to camelCase and call `setError` per field; other errors go to `root.server`.
9. **`isLoading` vs `isFetching`?** First load with no data vs any in-flight request, including background refetches.
10. **How do you compute dashboard totals?** A memoised `createSelector` over cached claims via `selectFromResult`, or preferably a server stats endpoint tagged with `LIST`.
11. **Why `setupStore` instead of a single exported store only?** Tests need a fresh store per test with preloaded state; the app uses one instance.
12. **How do you test RTK Query components?** Render with a real store via `renderWithProviders` and mock the API with MSW handlers.
13. **What must the static host do for the SPA?** Rewrite unknown paths to `index.html` and serve hashed assets with long cache headers.
14. **What would you change for a larger app?** Stats and search endpoints, code-split routes further, entity adapters for normalised lists, real-time updates, and possibly SSR if public pages appear.
