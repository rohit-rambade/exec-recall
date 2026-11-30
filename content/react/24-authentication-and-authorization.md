# Authentication & Authorization

How the Claims Portal logs users in against the ClaimsApi, where it keeps the JWT, how every request gets the token, how it refreshes an expired token without logging the user out, and how routes and buttons are shown or hidden by role.

## 1. The Auth Flow

The ClaimsApi issues a short-lived **access token** (a JWT) and a long-lived **refresh token** from `POST /api/auth/login`. The React app stores them, attaches the access token to every API call as `Authorization: Bearer <token>`, and when the API answers `401 Unauthorized` it swaps the refresh token for a new access token and retries.

```mermaid
sequenceDiagram
    participant U as User
    participant R as React app
    participant S as Redux store (authSlice)
    participant A as ClaimsApi
    U->>R: Enter email + password
    R->>A: POST /api/auth/login
    A-->>R: { accessToken, refreshToken, expiresIn }
    R->>S: dispatch(setCredentials)
    R->>A: GET /api/claims (Authorization: Bearer accessToken)
    A-->>R: 200 OK + claims
    Note over R,A: ...access token expires...
    R->>A: GET /api/claims (expired token)
    A-->>R: 401 Unauthorized
    R->>A: POST /api/auth/refresh { refreshToken }
    A-->>R: new accessToken
    R->>S: dispatch(setCredentials)
    R->>A: retry GET /api/claims
    A-->>R: 200 OK
```

**Authentication vs authorization**

| | Authentication | Authorization |
| --- | --- | --- |
| Question | Who are you? | What are you allowed to do? |
| Front end | Login page, token storage, attaching the token | Hiding routes and buttons by role |
| Back end | Validates the JWT signature and expiry | `[Authorize(Roles = "ClaimsOfficer,Admin")]`, policies |
| Failure code | `401 Unauthorized` | `403 Forbidden` |

The refresh endpoint name (`/api/auth/refresh`) is assumed here; match whatever your API exposes. The Web API section's JWT page shows the server side.

## 2. The Login Page (React Hook Form + Zod)

```ts
// src/features/auth/types.ts
export interface LoginRequest { email: string; password: string; }
export interface LoginResponse { accessToken: string; refreshToken: string; expiresIn: number; }
export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
export interface AuthUser { id: string; name: string; email: string; }
```

```tsx
// src/features/auth/LoginPage.tsx
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useLocation, useNavigate } from 'react-router';
import { useLoginMutation } from './authApi';
import { useAppDispatch } from '../../app/hooks';
import { setCredentials } from './authSlice';

const schema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(6, 'At least 6 characters'),
});
type FormValues = z.infer<typeof schema>;

export default function LoginPage() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? '/claims';
  const [login, { isLoading, error }] = useLoginMutation();

  const { register, handleSubmit, formState: { errors } } =
    useForm<FormValues>({ resolver: zodResolver(schema) });

  const onSubmit = async (values: FormValues) => {
    try {
      const tokens = await login(values).unwrap();   // throws on 4xx/5xx
      dispatch(setCredentials(tokens));
      navigate(from, { replace: true });             // back to where they were going
    } catch {
      /* error is shown from the mutation state below */
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate>
      <h1>Sign in to Claims Portal</h1>
      <label>Email <input type="email" autoComplete="username" {...register('email')} /></label>
      {errors.email && <p role="alert">{errors.email.message}</p>}

      <label>Password <input type="password" autoComplete="current-password" {...register('password')} /></label>
      {errors.password && <p role="alert">{errors.password.message}</p>}

      {error && <p role="alert">Invalid email or password.</p>}
      <button type="submit" disabled={isLoading}>{isLoading ? 'Signing in...' : 'Sign in'}</button>
    </form>
  );
}
```

```ts
// src/features/auth/authApi.ts : login endpoint injected into the shared claimsApi
import { claimsApi } from '../claims/claimsApi';
import type { LoginRequest, LoginResponse } from './types';

export const authApi = claimsApi.injectEndpoints({
  endpoints: (build) => ({
    login: build.mutation<LoginResponse, LoginRequest>({
      query: (body) => ({ url: '/api/auth/login', method: 'POST', body }),
    }),
  }),
});
export const { useLoginMutation } = authApi;
```

Never show "user not found" vs "wrong password" separately: one generic message stops account enumeration.

## 3. Where to Store Tokens

This is the most common interview question on front-end auth. There is no perfect answer, only trade-offs.

| Storage | Survives refresh? | Readable by JS (XSS risk) | Sent automatically (CSRF risk) | Notes |
| --- | --- | --- | --- | --- |
| In memory (Redux state) | No | Yes, but only while the page runs | No | Safest for the access token; lost on F5, so pair with a refresh mechanism |
| `localStorage` | Yes | Yes: any injected script can steal it | No | Simple; a single XSS bug leaks a long-lived token |
| `sessionStorage` | Per tab only | Yes | No | Same XSS risk, shorter lifetime |
| `httpOnly; Secure; SameSite` cookie | Yes | **No** | Yes | Best for the refresh token; needs CSRF protection and same-site or CORS-with-credentials setup |

**XSS (cross-site scripting):** an attacker gets script running in your page (via unescaped HTML, a compromised npm package, a third-party script). That script can read `localStorage` and anything in JS memory, and send it away. React escapes JSX output by default, but `dangerouslySetInnerHTML`, `href="javascript:..."` and third-party code are still holes.

**CSRF (cross-site request forgery):** another site makes the browser send a request to your API, and the browser attaches your cookies automatically. Bearer tokens in headers are immune; cookies need `SameSite=Lax/Strict` and/or an anti-forgery token.

**Recommended setup for the Claims Portal**

- Access token: **in memory** (Redux `authSlice`), short life (5 to 15 minutes).
- Refresh token: **httpOnly, Secure, SameSite=Strict cookie** set by the API, scoped to `/api/auth/refresh`.
- On app start, call the refresh endpoint once to get a fresh access token (the cookie is sent automatically), so a page reload does not log the user out.
- If you cannot change the API and must use `localStorage`, keep the access token short-lived and harden against XSS with a Content Security Policy.

The rest of this page keeps `refreshToken` in Redux too, because the brief's login response returns it in the body. Treat that as the simple version and the cookie as the production version.

## 4. The authSlice

> **Naming note:** this is the full version of the `authSlice` first sketched on the Redux Toolkit Basics page. Other pages in this section (Redux Toolkit Basics, Fetching Data from APIs, Testing React Apps and the Capstone) call the same actions `loggedIn` / `tokenRefreshed` / `loggedOut`; here they are `setCredentials` / `logout`. Pick one naming style in your own app and use it everywhere: the behaviour is the same.

```ts
// src/features/auth/authSlice.ts
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { jwtDecode } from 'jwt-decode';
import type { AuthUser, LoginResponse, Role } from './types';
import type { RootState } from '../../app/store';

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  roles: Role[];
  expiresAt: number | null;      // epoch ms
}

const initialState: AuthState = {
  user: null, accessToken: null, refreshToken: null, roles: [], expiresAt: null,
};

// Shape of the claims inside the ClaimsApi token (see section 7)
interface ClaimsJwt {
  sub: string; name: string; email: string; exp: number;
  role?: Role | Role[];
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setCredentials(state, action: PayloadAction<LoginResponse>) {
      const { accessToken, refreshToken } = action.payload;
      const jwt = jwtDecode<ClaimsJwt>(accessToken);
      state.accessToken = accessToken;
      state.refreshToken = refreshToken ?? state.refreshToken;
      state.user = { id: jwt.sub, name: jwt.name, email: jwt.email };
      state.roles = jwt.role ? (Array.isArray(jwt.role) ? jwt.role : [jwt.role]) : [];
      state.expiresAt = jwt.exp * 1000;
    },
    logout() {
      return initialState;
    },
  },
});

export const { setCredentials, logout } = authSlice.actions;
export default authSlice.reducer;

// Selectors
export const selectCurrentUser = (s: RootState) => s.auth.user;
export const selectAccessToken = (s: RootState) => s.auth.accessToken;
export const selectRoles = (s: RootState) => s.auth.roles;
export const selectIsAuthenticated = (s: RootState) => s.auth.accessToken !== null;
export const selectHasRole = (s: RootState, ...roles: Role[]) =>
  s.auth.roles.some((r) => roles.includes(r));
```

When logging out, also clear cached server data so the next user does not see the previous user's claims:

```ts
// src/features/auth/useLogout.ts
import { useNavigate } from 'react-router';
import { useAppDispatch } from '../../app/hooks';
import { claimsApi } from '../claims/claimsApi';
import { logout } from './authSlice';

export function useLogout() {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  return () => {
    dispatch(logout());
    dispatch(claimsApi.util.resetApiState());   // wipe RTK Query cache
    navigate('/login', { replace: true });
  };
}
```

## 5. Attaching the Token to Requests

### RTK Query: `prepareHeaders`

```ts
// src/features/claims/rawBaseQuery.ts
import { fetchBaseQuery } from '@reduxjs/toolkit/query/react';
import type { RootState } from '../../app/store';

export const rawBaseQuery = fetchBaseQuery({
  baseUrl: import.meta.env.VITE_API_URL,          // https://localhost:7080
  prepareHeaders: (headers, { getState }) => {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
  // credentials: 'include',   // only if the refresh token lives in a cookie
});
```

### Axios: request interceptor

If parts of the app use Axios (see Fetching Data from APIs), the same idea is an interceptor on the shared client:

```ts
// src/lib/apiClient.ts
import axios from 'axios';
import { store } from '../app/store';

export const apiClient = axios.create({ baseURL: import.meta.env.VITE_API_URL });

apiClient.interceptors.request.use((config) => {
  const token = store.getState().auth.accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
```

Importing the store into `apiClient.ts` can create a circular import (store -> slice -> api -> store). A common fix is an `injectStore(store)` function called from `main.tsx`, which sets a module-level variable.

**C# comparison:** this is the same job as a `DelegatingHandler` on an `HttpClient` that adds the bearer header.

## 6. Refresh Token Flow with `baseQueryWithReauth`

Wrap the raw base query: if a request returns 401, call the refresh endpoint, store the new token, and retry the original request once. If refresh also fails, log out.

**The race problem:** the Claims list page may fire three queries at once (claims, hospitals, current user). All three get 401, and without coordination all three call refresh. With refresh-token rotation, the second and third refresh calls use an already-consumed token and fail, logging the user out. A **mutex** makes only the first caller refresh; the others wait and then retry with the new token.

```bash
npm install async-mutex
```

```ts
// src/features/claims/baseQueryWithReauth.ts
import type { BaseQueryFn, FetchArgs, FetchBaseQueryError } from '@reduxjs/toolkit/query';
import { Mutex } from 'async-mutex';
import { rawBaseQuery } from './rawBaseQuery';
import { setCredentials, logout } from '../auth/authSlice';
import type { RootState } from '../../app/store';
import type { LoginResponse } from '../auth/types';

const mutex = new Mutex();

export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs, unknown, FetchBaseQueryError
> = async (args, api, extraOptions) => {
  await mutex.waitForUnlock();                       // a refresh is in progress: wait
  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status === 401) {
    if (!mutex.isLocked()) {
      const release = await mutex.acquire();
      try {
        const refreshToken = (api.getState() as RootState).auth.refreshToken;
        const refresh = await rawBaseQuery(
          { url: '/api/auth/refresh', method: 'POST', body: { refreshToken } },
          api, extraOptions,
        );
        if (refresh.data) {
          api.dispatch(setCredentials(refresh.data as LoginResponse));
          result = await rawBaseQuery(args, api, extraOptions);   // retry original
        } else {
          api.dispatch(logout());
        }
      } finally {
        release();
      }
    } else {
      await mutex.waitForUnlock();                   // someone else refreshed
      result = await rawBaseQuery(args, api, extraOptions);
    }
  }
  return result;
};
```

```ts
// src/features/claims/claimsApi.ts
import { createApi } from '@reduxjs/toolkit/query/react';
import { baseQueryWithReauth } from './baseQueryWithReauth';

export const claimsApi = createApi({
  reducerPath: 'claimsApi',
  baseQuery: baseQueryWithReauth,
  tagTypes: ['Claim', 'Hospital'],
  endpoints: () => ({}),      // endpoints defined on the RTK Query page
});
```

Notes:

- This pattern follows the "automatic re-authorization" example in the RTK Query docs, which uses `async-mutex`. Check the current docs if the API has moved; the library is small and stable (`Mutex`, `acquire`, `isLocked`, `waitForUnlock`).
- Never retry the refresh call itself on 401, or you get an infinite loop. Make sure `/api/auth/login` and `/api/auth/refresh` 401s are not treated as "expired token".
- **Axios equivalent:** a response interceptor that catches 401, keeps a single shared `refreshPromise` (same idea as the mutex), awaits it, sets the new header and calls `apiClient(originalRequest)` with a `_retry` flag to avoid loops.

## 7. Decoding the JWT for User and Roles

A JWT is three base64url parts: `header.payload.signature`. The payload is **readable by anyone**; it is signed, not encrypted. The browser only decodes it for display and UI decisions. It cannot verify the signature (it does not have the key) and does not need to: the API verifies it on every request.

```bash
npm install jwt-decode
```

```ts
import { jwtDecode } from 'jwt-decode';   // v4: named export (v3 used a default export)

const payload = jwtDecode<{ sub: string; role: string | string[]; exp: number }>(token);
const isExpired = payload.exp * 1000 < Date.now();
```

```text
Decoded payload for a claims officer:
{
  "sub": "42",
  "name": "Priya Iyer",
  "email": "priya@claims.local",
  "role": ["ClaimsOfficer"],
  "exp": 1764512345
}
```

ASP.NET Core often emits roles under the long claim type `http://schemas.microsoft.com/ws/2008/06/identity/claims/role` unless you map it to `role` when creating the token. Check the actual token at jwt.io (with a test token only) and adjust the interface.

## 8. Protected Routes and Role-Based UI

### Requiring login

```tsx
// src/components/RequireAuth.tsx
import { Navigate, Outlet, useLocation } from 'react-router';
import { useAppSelector } from '../app/hooks';
import { selectIsAuthenticated } from '../features/auth/authSlice';

export function RequireAuth() {
  const isAuthenticated = useAppSelector(selectIsAuthenticated);
  const location = useLocation();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}
```

### Requiring a role

```tsx
// src/components/RequireRole.tsx
import type { ReactNode } from 'react';
import { useAppSelector } from '../app/hooks';
import type { Role } from '../features/auth/types';

interface Props { roles: Role[]; children: ReactNode; fallback?: ReactNode; }

export function RequireRole({ roles, children, fallback = null }: Props) {
  const userRoles = useAppSelector((s) => s.auth.roles);
  const allowed = userRoles.some((r) => roles.includes(r));
  return <>{allowed ? children : fallback}</>;
}

// Hook form for logic
export function useHasRole(...roles: Role[]) {
  return useAppSelector((s) => s.auth.roles.some((r) => roles.includes(r)));
}
```

### Router configuration

```tsx
// src/app/router.tsx
import { createBrowserRouter } from 'react-router';
import { RequireAuth } from '../components/RequireAuth';
import { RequireRole } from '../components/RequireRole';
import AppLayout from '../components/AppLayout';
import LoginPage from '../features/auth/LoginPage';
import ClaimsList from '../features/claims/ClaimsList';
import ClaimDetails from '../features/claims/ClaimDetails';
import AdminPage from '../features/admin/AdminPage';
import Forbidden from '../components/Forbidden';

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage /> },
  {
    element: <RequireAuth />,                 // everything below needs login
    children: [{
      element: <AppLayout />,
      children: [
        { path: '/claims', element: <ClaimsList /> },
        { path: '/claims/:id', element: <ClaimDetails /> },
        {
          path: '/admin',
          element: <RequireRole roles={['Admin']} fallback={<Forbidden />}><AdminPage /></RequireRole>,
        },
      ],
    }],
  },
]);
```

### Hiding the Approve button for Viewers

```tsx
// inside ClaimDetails.tsx
<RequireRole roles={['ClaimsOfficer', 'Admin']}>
  {claim.status === 'Pending' && (
    <>
      <button onClick={() => approve({ id: claim.claimId, approvedAmount })}>Approve</button>
      <button onClick={() => reject(claim.claimId)}>Reject</button>
    </>
  )}
</RequireRole>
```

```text
Logged in as Viewer, claim 1002 (Pending):        no buttons
Logged in as ClaimsOfficer, claim 1002 (Pending): [Approve] [Reject]
Logged in as ClaimsOfficer, claim 1001 (Settled): no buttons
```

Hide, or disable with a tooltip ("Only claims officers can approve")? Hiding keeps the UI clean; disabling explains why. Pick one per app and be consistent.

## 9. Logging Out When the Token Expires

Three layers, from simplest to most proactive:

1. **Reactive:** `baseQueryWithReauth` logs out when refresh fails (section 6).
2. **On load:** if the stored token's `exp` is past and there is no refresh token, log out before rendering protected routes.
3. **Timer:** schedule a logout (or a silent refresh a minute early) using `expiresAt`.

```tsx
// src/features/auth/useAutoLogout.ts
import { useEffect } from 'react';
import { useAppSelector } from '../../app/hooks';
import { useLogout } from './useLogout';

export function useAutoLogout() {
  const expiresAt = useAppSelector((s) => s.auth.expiresAt);
  const hasRefresh = useAppSelector((s) => s.auth.refreshToken !== null);
  const doLogout = useLogout();

  useEffect(() => {
    if (!expiresAt || hasRefresh) return;          // refresh flow handles it
    const ms = expiresAt - Date.now();
    if (ms <= 0) { doLogout(); return; }
    const id = setTimeout(doLogout, ms);
    return () => clearTimeout(id);                 // cleanup on token change/unmount
  }, [expiresAt, hasRefresh, doLogout]);
}
```

Also consider idle timeout (log out after N minutes without activity) for an insurance back-office app, and syncing logout across tabs with the `storage` event or a `BroadcastChannel`.

## 10. The Backend Must Still Enforce Authorization

Everything in the browser can be changed by the user: Redux state in DevTools, the JS bundle, the request in Postman. Role-based UI is **a convenience, not security**.

```csharp
// ClaimsApi: the real gate
[Authorize(Roles = "ClaimsOfficer,Admin")]
[HttpPost("{id:int}/approve")]
public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest req) { ... }
```

- A Viewer who calls `POST /api/claims/1002/approve` directly must get `403 Forbidden`.
- Data-level rules (an officer can only approve claims for their region, approval limit per role) also live on the server.
- The front end should handle `403` gracefully: show "You don't have permission" rather than a crash (see Error Handling & Suspense).

## 11. OAuth / OpenID Connect, MSAL, Auth0 and the BFF Pattern

In larger companies you rarely build `/api/auth/login` yourself. Users sign in with an identity provider (IdP): Microsoft Entra ID (formerly Azure AD), Auth0, Okta, Keycloak.

- **OAuth 2.0** is for authorization (getting an access token for an API). **OpenID Connect (OIDC)** adds authentication on top (an ID token describing the user).
- SPAs use the **Authorization Code flow with PKCE**. The implicit flow is deprecated.
- The app redirects to the IdP login page, gets back a code, exchanges it for tokens. The SDK handles silent renewal.

| Library | For | Key APIs (check current docs) |
| --- | --- | --- |
| `@azure/msal-browser` + `@azure/msal-react` | Microsoft Entra ID | `PublicClientApplication`, `MsalProvider`, `useMsal`, `acquireTokenSilent`, `AuthenticatedTemplate` |
| `@auth0/auth0-react` | Auth0 | `Auth0Provider`, `useAuth0`, `loginWithRedirect`, `getAccessTokenSilently` |
| `oidc-client-ts` / `react-oidc-context` | Any OIDC provider | `AuthProvider`, `useAuth` |

```tsx
// Sketch with MSAL: getting a token for RTK Query
const { instance, accounts } = useMsal();
const result = await instance.acquireTokenSilent({
  scopes: ['api://claims-api/Claims.ReadWrite'],
  account: accounts[0],
});
// result.accessToken -> Authorization header
```

**BFF (Backend for Frontend)**

The most secure pattern keeps tokens out of the browser entirely. A small server (often ASP.NET Core with YARP, or the Duende BFF library) does the OIDC login, holds the tokens server side, and gives the browser only an httpOnly session cookie. The SPA calls `/bff/api/claims`; the BFF attaches the access token and forwards to the ClaimsApi.

```mermaid
flowchart LR
    B[Browser SPA] -- "cookie (httpOnly, SameSite)" --> F[BFF on same domain]
    F -- "Bearer access token" --> A[ClaimsApi]
    F <-- "OIDC code flow" --> I[Identity provider]
```

Benefits: no token theft via XSS, simpler SPA code. Cost: one more server to run, and CSRF protection is required because cookies are used. Current security guidance (the OAuth "browser-based apps" BCP) recommends BFF for sensitive apps.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Authentication = who you are (401); authorization = what you may do (403).
- Keep the access token short-lived and in memory; put the refresh token in an httpOnly, Secure, SameSite cookie when you control the API.
- `localStorage` is readable by any script on the page, so XSS steals it; cookies are sent automatically, so they need CSRF protection.
- Attach tokens in one place: RTK Query `prepareHeaders` or an Axios request interceptor.
- Wrap the base query to refresh on 401 and retry once; use a mutex so parallel requests trigger only one refresh.
- `jwt-decode` only decodes; it does not verify. The server verifies.
- Clear the RTK Query cache (`resetApiState`) on logout.
- Role checks in React are UX only; the API must enforce `[Authorize(Roles = ...)]`.
- For enterprise SSO use OIDC Authorization Code + PKCE via MSAL/Auth0, or a BFF to keep tokens out of the browser.

**Cheat sheet**

```ts
// store token
dispatch(setCredentials({ accessToken, refreshToken, expiresIn }));

// attach token (RTK Query)
fetchBaseQuery({ baseUrl, prepareHeaders: (h, { getState }) => {
  const t = (getState() as RootState).auth.accessToken;
  if (t) h.set('Authorization', `Bearer ${t}`);
  return h;
}});

// attach token (Axios)
apiClient.interceptors.request.use(c => { c.headers.Authorization = `Bearer ${token}`; return c; });

// refresh on 401 (shape)
let r = await raw(args, api, x);
if (r.error?.status === 401) { /* mutex -> refresh -> setCredentials -> retry, else logout */ }

// decode
const { role, exp } = jwtDecode<MyJwt>(accessToken);

// guard
<Route element={<RequireAuth />}> ... </Route>
<RequireRole roles={['ClaimsOfficer', 'Admin']}><ApproveButton /></RequireRole>

// logout
dispatch(logout()); dispatch(claimsApi.util.resetApiState());
```

**Checklist**

- [ ] Build a login form with React Hook Form + Zod that calls `/api/auth/login`
- [ ] Explain memory vs `localStorage` vs httpOnly cookie, with XSS and CSRF
- [ ] Write `authSlice` with `setCredentials` and `logout`
- [ ] Attach the bearer token with `prepareHeaders` and with an Axios interceptor
- [ ] Implement `baseQueryWithReauth` with a mutex
- [ ] Decode roles from a JWT with `jwt-decode`
- [ ] Protect routes with `RequireAuth` and redirect back after login
- [ ] Hide Approve/Reject for Viewers with `RequireRole`
- [ ] Explain why the API must still enforce roles
- [ ] Describe OIDC + PKCE and the BFF pattern

**Interview questions (short answers)**

1. **Where should a SPA store a JWT?** Access token in memory, refresh token in an httpOnly, Secure, SameSite cookie; avoid long-lived tokens in `localStorage` because XSS can read it.
2. **What is XSS and why does it matter for tokens?** Injected script running in your page; it can read `localStorage` and JS memory and exfiltrate tokens.
3. **What is CSRF and which storage is exposed to it?** A foreign site making the browser send authenticated requests; cookies are exposed because browsers attach them automatically. Mitigate with `SameSite` and anti-forgery tokens.
4. **How do you add the token to every RTK Query request?** `prepareHeaders` in `fetchBaseQuery`, reading the token from `getState()`.
5. **How does refresh-on-401 work?** A custom base query catches 401, calls the refresh endpoint, dispatches the new credentials, retries the original request, and logs out if refresh fails.
6. **Why a mutex in the reauth base query?** Parallel requests would each trigger a refresh; with rotating refresh tokens the extra calls fail. The mutex lets one refresh happen while others wait.
7. **Does `jwt-decode` validate the token?** No. It only base64-decodes the payload; signature validation happens on the server.
8. **How do you protect a route in React Router 7?** A layout route element (`RequireAuth`) that renders `<Outlet/>` or `<Navigate to="/login" state={{ from }} />`.
9. **Is hiding the Approve button enough security?** No. It is UX only; the API must enforce roles and return 403.
10. **401 vs 403?** 401: not authenticated or token invalid/expired. 403: authenticated but not allowed.
11. **What should logout do?** Clear auth state, reset the RTK Query cache, revoke the refresh token on the server if possible, and redirect to login.
12. **What is PKCE?** Proof Key for Code Exchange: the SPA sends a hashed random verifier with the authorization request and the raw verifier with the code exchange, so a stolen code is useless. Required for public clients like SPAs.
13. **What is the BFF pattern?** A server on the same site handles OIDC and holds tokens; the browser only has a session cookie and calls APIs through the BFF.
14. **Why are access tokens short-lived?** A stolen token is useful only for minutes; refresh tokens can be revoked server-side.
