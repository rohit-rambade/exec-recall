# Fetching Data from APIs

Connect the Claims Portal to the real Claims API: fetch vs Axios, a typed API client, loading/error/empty states, turning ProblemDetails into user messages, cancellation and race conditions, pagination, CORS, polling, and why server-state libraries exist.

## 1. fetch vs Axios

Both send HTTP requests from the browser. `fetch` is built in; Axios is a library with conveniences on top of `XMLHttpRequest`/`fetch`.

| Feature | `fetch` | Axios |
| --- | --- | --- |
| Install | Built in | `npm install axios` |
| JSON body | `JSON.stringify` + set header yourself | Automatic |
| Parse response | `await res.json()` | `res.data` already parsed |
| HTTP errors (4xx/5xx) | **Resolves**; you must check `res.ok` | **Rejects** with `AxiosError` |
| Base URL, default headers | Write a wrapper | `axios.create({ baseURL, headers })` |
| Timeout | `AbortSignal.timeout(ms)` | `timeout` option |
| Interceptors (auth token, refresh) | Write a wrapper | Built in |
| Cancellation | `AbortController` | `AbortController` (`signal`) |
| Upload progress | Not available (streams only) | `onUploadProgress` |
| Bundle size | 0 KB | ~13 KB gzip |

The classic `fetch` mistake:

```ts
const res = await fetch('/api/claims/9999');
const data = await res.json();          // 404 does NOT throw; data is a ProblemDetails object
if (!res.ok) throw new Error(...);       // you must check this yourself
```

**C# analogy:** `fetch` is like raw `HttpClient.SendAsync` (no exception on 404 unless you call `EnsureSuccessStatusCode()`); Axios is like a typed client from `IHttpClientFactory` with a `DelegatingHandler` for auth.

This page uses Axios; the patterns are the same with a small `fetch` wrapper. RTK Query's `fetchBaseQuery` uses `fetch` internally.

## 2. The API Client

**Environment variable.** Vite exposes variables prefixed with `VITE_` on `import.meta.env`. They are baked into the bundle at build time, so never put secrets there.

```bash
# .env.development
VITE_API_URL=https://localhost:7080
# .env.production
VITE_API_URL=https://api.claims.example
```

```ts
// src/vite-env.d.ts
interface ImportMetaEnv { readonly VITE_API_URL: string }
interface ImportMeta { readonly env: ImportMetaEnv }
```

```ts
// src/lib/apiClient.ts
import axios from 'axios';
import { store } from '../app/store';

export const apiClient = axios.create({
  baseURL: `${import.meta.env.VITE_API_URL}/api`,
  timeout: 15_000,
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
});

// Attach the JWT to every request
apiClient.interceptors.request.use((config) => {
  const token = store.getState().auth.accessToken;
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

// Central handling of 401 (token expired)
apiClient.interceptors.response.use(
  (res) => res,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      store.dispatch({ type: 'auth/loggedOut' });
    }
    return Promise.reject(error);
  },
);
```

Token refresh logic is covered on the authentication pages. Keep one client instance so base URL, timeout and headers live in one place.

## 3. Typed Requests to the Claims API

```ts
// src/features/claims/claimsApi.ts
import { apiClient } from '../../lib/apiClient';
import type { Claim, ClaimStatus, CreateClaimRequest, PagedResult } from './types';

export interface GetClaimsParams {
  status?: ClaimStatus;
  hospitalId?: number;
  page?: number;
  pageSize?: number;
  sortBy?: 'claimDate' | 'amount' | 'claimId';
  sortDir?: 'asc' | 'desc';
}

export async function getClaims(params: GetClaimsParams, signal?: AbortSignal): Promise<PagedResult<Claim>> {
  const { data } = await apiClient.get<PagedResult<Claim>>('/claims', { params, signal });
  return data;
}

export async function getClaim(claimId: number, signal?: AbortSignal): Promise<Claim> {
  const { data } = await apiClient.get<Claim>(`/claims/${claimId}`, { signal });
  return data;
}

export async function createClaim(body: CreateClaimRequest): Promise<Claim> {
  const { data } = await apiClient.post<Claim>('/claims', body);   // 201 Created
  return data;
}

export async function approveClaim(claimId: number, approvedAmount: number): Promise<Claim> {
  const { data } = await apiClient.post<Claim>(`/claims/${claimId}/approve`, { approvedAmount });
  return data;
}

export async function rejectClaim(claimId: number): Promise<Claim> {
  const { data } = await apiClient.post<Claim>(`/claims/${claimId}/reject`);
  return data;
}
```

`apiClient.get<T>` only **asserts** the type; nothing checks the JSON at run time. That is usually acceptable for your own API. For third-party or critical data, validate with Zod (`ClaimSchema.parse(data)`). Tools like `openapi-typescript` or Orval can generate these types and functions from the API's OpenAPI document, so they never drift from the C# DTOs.

**Mapping to the C# DTOs:** `DateOnly ClaimDate` serialises as `"2025-09-02"` (a string in TypeScript), `decimal Amount` becomes `number`, `decimal? ApprovedAmount` becomes `number | null`, and System.Text.Json's default camelCase gives `claimId`, `policyNo`, etc.

## 4. Loading, Error and Empty States

Every data view has at least four states. Model them explicitly so the UI never shows a blank screen.

```tsx
// src/features/claims/ClaimsList.tsx
import { useEffect, useState } from 'react';
import { getClaims, type GetClaimsParams } from './claimsApi';
import { toUserMessage } from '../../lib/problemDetails';
import type { Claim, PagedResult } from './types';

type State =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'success'; result: PagedResult<Claim> };

export function ClaimsList({ params }: { params: GetClaimsParams }) {
  const [state, setState] = useState<State>({ status: 'loading' });
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    getClaims(params, controller.signal)
      .then((result) => setState({ status: 'success', result }))
      .catch((err) => {
        if (controller.signal.aborted) return;
        setState({ status: 'error', message: toUserMessage(err) });
      });
    return () => controller.abort();
  }, [params.status, params.page, params.pageSize, retry]);

  if (state.status === 'loading') return <ClaimsTableSkeleton rows={5} />;
  if (state.status === 'error')
    return (
      <div role="alert">
        <p>{state.message}</p>
        <button onClick={() => setRetry((r) => r + 1)}>Try again</button>
      </div>
    );
  if (state.result.items.length === 0) return <p>No claims match these filters.</p>;
  return <ClaimsTable claims={state.result.items} />;
}
```

A reusable wrapper keeps every page consistent:

```tsx
// src/components/AsyncView.tsx
interface AsyncViewProps<T> {
  isLoading: boolean;
  error?: string | null;
  data?: T;
  isEmpty?: (data: T) => boolean;
  onRetry?: () => void;
  children: (data: T) => React.ReactNode;
}

export function AsyncView<T>({ isLoading, error, data, isEmpty, onRetry, children }: AsyncViewProps<T>) {
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox message={error} onRetry={onRetry} />;
  if (data === undefined || isEmpty?.(data)) return <EmptyState />;
  return <>{children(data)}</>;
}
```

| State | Show |
| --- | --- |
| Loading (first time) | Skeleton rows matching the table shape (less layout jump than a spinner) |
| Refetching (data already shown) | Keep old data, show a small indicator |
| Error | Human message + Retry; log details to the console/telemetry |
| Empty | Explain why and what to do ("No pending claims. Clear filters?") |
| Success | The data |

## 5. Handling ProblemDetails Errors

The API returns RFC 9457 ProblemDetails (`application/problem+json`) for errors. Validation errors (400) include an `errors` dictionary.

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "Amount": ["Amount must be greater than 0."],
    "ClaimDate": ["ClaimDate cannot be in the future."]
  }
}
```

```json
{ "title": "Conflict", "status": 409, "detail": "Claim 1002 is Approved; only Pending claims can be approved." }
```

```ts
// src/lib/problemDetails.ts
import axios from 'axios';

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  errors?: Record<string, string[]>;
  traceId?: string;
}

export function getProblem(err: unknown): ProblemDetails | null {
  if (axios.isAxiosError(err) && err.response?.data && typeof err.response.data === 'object') {
    return err.response.data as ProblemDetails;
  }
  return null;
}

export function toUserMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    if (err.code === 'ECONNABORTED') return 'The server took too long to respond. Please try again.';
    if (!err.response) return 'Cannot reach the server. Check your connection.';   // network/CORS
    const p = getProblem(err);
    switch (err.response.status) {
      case 401: return 'Your session has expired. Please sign in again.';
      case 403: return 'You do not have permission to do this.';
      case 404: return p?.detail ?? 'That item was not found.';
      case 409: return p?.detail ?? 'This item was changed by someone else.';
      case 400: return p?.detail ?? p?.title ?? 'Please correct the highlighted fields.';
      default:  return p?.title ?? 'Something went wrong on the server.';
    }
  }
  return 'Unexpected error.';
}

// Field errors: ASP.NET Core uses PascalCase keys ("Amount"); forms use camelCase
export function getFieldErrors(err: unknown): Record<string, string> {
  const errors = getProblem(err)?.errors ?? {};
  return Object.fromEntries(
    Object.entries(errors).map(([key, msgs]) => [key.charAt(0).toLowerCase() + key.slice(1), msgs[0]]),
  );
}
```

```tsx
async function handleApprove(claim: Claim) {
  try {
    const updated = await approveClaim(claim.claimId, claim.amount);
    toast.success(`Claim ${updated.claimId} approved`);
  } catch (err) {
    toast.error(toUserMessage(err));   // "Claim 1002 is Approved; only Pending claims can be approved."
  }
}
```

`getFieldErrors` is used by the form page to show messages under each field (see Forms with React Hook Form & Zod). Do not show raw stack traces or `traceId` to users; log them.

## 6. Cancellation with AbortController

Cancel requests whose results you no longer need: the component unmounted, the user changed filters, or typed another character.

```ts
const controller = new AbortController();
apiClient.get('/claims', { signal: controller.signal });
controller.abort();          // request rejects with axios CanceledError (fetch: DOMException 'AbortError')
```

Checking for cancellation:

```ts
catch (err) {
  if (axios.isCancel(err)) return;                             // Axios
  if (err instanceof DOMException && err.name === 'AbortError') return;   // fetch
}
```

Useful combinations:

```ts
AbortSignal.timeout(10_000);                                   // auto-abort after 10 s
AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);   // either one
```

In React Router loaders, pass `request.signal`; the router aborts it when the user navigates away. **C# comparison:** `AbortSignal` is the browser's `CancellationToken`, and `AbortController` is `CancellationTokenSource`.

Note: aborting only stops the browser waiting. If the server already received a `POST`, it may still complete. Cancel reads freely; be careful with writes.

## 7. Race Conditions

User selects claim 1002, then quickly 1003. If the 1002 response arrives **after** 1003's, the screen shows the wrong claim.

```text
t=0   request A: GET /claims/1002 (slow)
t=50  request B: GET /claims/1003 (fast)
t=120 B resolves -> show 1003
t=300 A resolves -> show 1002   <- wrong, user selected 1003
```

Fixes, best first:

1. **Abort** the previous request in the effect cleanup (section 4). Aborted requests never call `setState`.
2. **Ignore flag** when the API cannot be aborted:

```ts
useEffect(() => {
  let ignore = false;
  getClaim(id).then((c) => { if (!ignore) setClaim(c); });
  return () => { ignore = true; };
}, [id]);
```

3. Use a library (RTK Query, TanStack Query) that keys results by request arguments, so a late response for 1002 goes to the 1002 cache entry, not the screen showing 1003.

Strict Mode in development mounts, unmounts and re-mounts components, so effects run twice and you will see two requests (the first aborted). That is intended; it proves your cleanup works.

## 8. Pagination and Query Parameters

The API takes `page`, `pageSize`, `status`, `hospitalId`, `sortBy`, `sortDir` and returns `PagedResult<Claim>`.

```ts
// Axios serialises params and skips undefined values
apiClient.get('/claims', { params: { status: 'Pending', page: 2, pageSize: 20, sortBy: 'claimDate', sortDir: 'desc' } });
// GET /api/claims?status=Pending&page=2&pageSize=20&sortBy=claimDate&sortDir=desc
```

With `fetch`, build the query with `URLSearchParams` (never concatenate user input):

```ts
const qs = new URLSearchParams({ status: 'Pending', page: '2' });
fetch(`${import.meta.env.VITE_API_URL}/api/claims?${qs}`);
```

```tsx
// src/components/Pager.tsx
export function Pager({ page, totalPages, onChange }: { page: number; totalPages: number; onChange: (p: number) => void }) {
  return (
    <nav aria-label="Pagination">
      <button disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button>
      <span>Page {page} of {totalPages}</span>
      <button disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Next</button>
    </nav>
  );
}
```

Keep `page` and filters in the URL (`useSearchParams`, see React Router and the `useClaimsFilters` hook on Custom Hooks) and derive request params from it. When the filter changes, reset `page` to 1. To avoid flashing a spinner between pages, keep showing the previous page until the next arrives (TanStack Query's `placeholderData: keepPreviousData`; RTK Query keeps `data` while `isFetching`).

## 9. CORS from the Front-End Side

The portal runs at `http://localhost:5173` and the API at `https://localhost:7080`: different **origins** (scheme + host + port). Browsers block JavaScript from reading cross-origin responses unless the server opts in with CORS headers.

```mermaid
sequenceDiagram
  participant B as Browser (localhost:5173)
  participant A as ClaimsApi (localhost:7080)
  B->>A: OPTIONS /api/claims (preflight: Origin, Access-Control-Request-Headers: authorization, content-type)
  A-->>B: 204 Access-Control-Allow-Origin: http://localhost:5173, Allow-Headers, Allow-Methods
  B->>A: POST /api/claims (Authorization: Bearer ...)
  A-->>B: 201 + Access-Control-Allow-Origin
```

What the front-end developer should know:

- The error appears in the browser console ("blocked by CORS policy"); Axios sees a network error with **no `response`**. Postman and curl are not affected, because CORS is a browser rule.
- `Authorization` headers and `Content-Type: application/json` trigger a **preflight** `OPTIONS` request.
- CORS is fixed on the **server**, never in React code. Adding `Access-Control-Allow-Origin` to a request does nothing.

The .NET side (covered fully on the Web API section's API Security Essentials page):

```csharp
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins("http://localhost:5173", "https://portal.claims.example")
    .AllowAnyHeader()
    .AllowAnyMethod()));
// ...
app.UseCors("ClaimsPortal");   // before UseAuthentication/UseAuthorization
```

**Alternative in development: the Vite proxy.** Call a relative `/api` URL; Vite forwards it server-side, so the browser sees the same origin and no CORS is involved.

```ts
// vite.config.ts
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'https://localhost:7080', changeOrigin: true, secure: false },  // secure:false for the dev cert
    },
  },
});
```

Then set `VITE_API_URL=` (empty) in development so `baseURL` becomes `/api`. In production, either configure CORS or host the SPA and API on the same origin (reverse proxy or `MapFallbackToFile`).

## 10. Polling

For data that changes on the server (a claim moving from Pending to Approved by another officer), refetch on an interval.

```ts
useEffect(() => {
  const controller = new AbortController();
  const load = () => getClaim(claimId, controller.signal).then(setClaim).catch(() => {});
  load();
  const id = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000);
  return () => { clearInterval(id); controller.abort(); };
}, [claimId]);
```

Libraries make it one option: RTK Query `pollingInterval: 30000`, TanStack Query `refetchInterval: 30000`. Stop polling when the tab is hidden and when the claim reaches a final status. For true push updates use SignalR (`@microsoft/signalr`) from the .NET side.

## 11. Why Server-State Libraries Exist

Data from the API is **server state**: owned remotely, can go stale, shared by many screens. Hand-written `useEffect` + `useState` fetching repeats the same work on every page and still lacks key features.

| Concern | Manual (`useEffect` + Axios) | RTK Query / TanStack Query |
| --- | --- | --- |
| Loading / error / data state | Write per component | `isLoading`, `isError`, `data` built in |
| Caching | None; every mount refetches | Cached by query key/args |
| Deduplication | Two components = two requests | One request shared |
| Race conditions | Abort or ignore flag by hand | Handled by keying |
| Refetch on focus / reconnect | Write listeners | Option flag |
| Invalidate after a mutation | Manually refetch every affected list | Tags / `invalidateQueries` |
| Optimistic updates + rollback | Complex | Supported pattern |
| Polling, pagination helpers | Hand-rolled | Options |
| Retries with backoff | Hand-rolled | Built in (TanStack; RTK Query via `retry`) |
| DevTools | No | Yes |
| Code per endpoint | 20–40 lines | 3–5 lines |

The same claims list with RTK Query (details on the RTK Query page):

```tsx
const { data, isLoading, isFetching, error, refetch } = useGetClaimsQuery({ status: 'Pending', page: 1, pageSize: 20 });
```

**Rule of thumb:** server state goes in a server-state library; client state (filters, UI toggles, wizard steps) stays in `useState`, `useReducer`, Redux slices or the URL. Use the manual approach to understand the mechanics and for one-off calls; use a library for an app. In a Redux app, RTK Query is the natural choice; otherwise TanStack Query.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `fetch` does not reject on 4xx/5xx: check `res.ok`. Axios rejects with `AxiosError`.
- Create one Axios instance with `baseURL` from `VITE_API_URL`, a timeout and interceptors for the token.
- `VITE_` variables are public and baked in at build time; no secrets.
- Type API functions (`Promise<PagedResult<Claim>>`); generic type arguments are not runtime validation.
- Model loading, error, empty and success explicitly; offer Retry on errors.
- Parse ProblemDetails: `detail`/`title` for messages, `errors` for fields (convert PascalCase keys).
- Cancel stale requests with `AbortController` / `signal`; it prevents races and updates after unmount.
- Build query strings with Axios `params` or `URLSearchParams`; reset page to 1 when filters change.
- CORS is a browser rule fixed on the server (`AddCors` + `UseCors`), or avoided in dev with the Vite proxy.
- Use RTK Query or TanStack Query for server state in real apps.

**Cheat sheet**

```ts
export const apiClient = axios.create({ baseURL: `${import.meta.env.VITE_API_URL}/api`, timeout: 15000 });
apiClient.interceptors.request.use(c => { c.headers.Authorization = `Bearer ${token}`; return c; });

const { data } = await apiClient.get<PagedResult<Claim>>('/claims', { params: { status, page }, signal });
await apiClient.post<Claim>(`/claims/${id}/approve`, { approvedAmount });

useEffect(() => {
  const c = new AbortController();
  getClaims(params, c.signal).then(setData).catch(e => { if (!axios.isCancel(e)) setError(toUserMessage(e)); });
  return () => c.abort();
}, [params.status, params.page]);

const p = (err as AxiosError<ProblemDetails>).response?.data;   // { title, detail, errors }

// fetch: const r = await fetch(url, { signal }); if (!r.ok) throw await r.json();
// vite proxy: server: { proxy: { '/api': { target: 'https://localhost:7080', secure: false } } }
```

**Checklist**

- [ ] Explain why `fetch` needs a `res.ok` check
- [ ] Create `apiClient` with `baseURL`, timeout and a bearer-token interceptor
- [ ] Write typed `getClaims`, `getClaim`, `createClaim`, `approveClaim`
- [ ] Render loading skeleton, error with retry, empty and success states
- [ ] Convert a ProblemDetails 400 and 409 into user messages and field errors
- [ ] Cancel requests in effect cleanup and explain the race it prevents
- [ ] Drive pagination and filters from URL search params
- [ ] Diagnose a CORS error and fix it with `AddCors` or the Vite proxy
- [ ] List what RTK Query/TanStack Query add over manual fetching

**Interview questions (short answers)**

1. **Does `fetch` throw on a 404?** No; it only rejects on network failure. Check `res.ok` or `res.status`.
2. **Why use Axios?** Automatic JSON, rejects on HTTP errors, instances with base URL, timeouts, interceptors and upload progress.
3. **How do you configure the API URL per environment in Vite?** `.env.[mode]` files with `VITE_API_URL`, read via `import.meta.env`.
4. **Are Vite env variables secret?** No; they are embedded in the JavaScript bundle.
5. **What is ProblemDetails?** The RFC 9457 standard JSON error format (`type`, `title`, `status`, `detail`, `errors`) ASP.NET Core returns.
6. **How do you show server validation errors on fields?** Read `errors`, map keys to field names and set them on the form (`setError`).
7. **Why cancel requests?** To avoid updating unmounted components, wasted bandwidth and stale responses overwriting newer ones.
8. **What is a fetch race condition?** An older slow response arriving after a newer one and replacing the correct data.
9. **What is CORS?** A browser mechanism where the server must allow a different origin to read its responses via `Access-Control-*` headers.
10. **Can you fix CORS in React code?** No; configure the server, or use a same-origin proxy (Vite dev proxy, reverse proxy).
11. **What triggers a preflight?** Non-simple requests, e.g. an `Authorization` header, `application/json` body, or methods like PUT/DELETE.
12. **What is server state vs client state?** Server state is owned by the backend and can go stale; client state is UI-only and owned by the app.
13. **Why not fetch in `useEffect` everywhere?** No caching, dedupe, invalidation or retries; lots of repeated code and race bugs.
14. **How do you implement polling?** `setInterval` with cleanup and visibility checks, or `pollingInterval`/`refetchInterval` in a library.
