# HttpClient & Calling REST APIs

`HttpClient` is Angular's typed, Observable-based HTTP client. This page sets it up with `provideHttpClient`, builds the Claims Portal's `ClaimsService` against the Claims API, and covers query parameters, headers, error handling with ProblemDetails, retries, consuming results with signals, `httpResource`, cancellation, CORS and the dev proxy.

## 1. Setting Up `provideHttpClient`

```ts
// src/app/app.config.ts
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { authInterceptor } from './core/auth.interceptor';
import { errorInterceptor } from './core/error.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes, withComponentInputBinding()),
    provideHttpClient(
      withFetch(),                                       // use the Fetch API instead of XMLHttpRequest
      withInterceptors([authInterceptor, errorInterceptor]),
    ),
  ],
};
```

| Feature | Purpose |
| --- | --- |
| `withFetch()` | Use `fetch` under the hood; recommended (and expected for SSR). Upload progress events are not supported with fetch |
| `withInterceptors([...])` | Register functional interceptors (see HTTP Interceptors) |
| `withInterceptorsFromDi()` | Also run legacy class interceptors registered with `HTTP_INTERCEPTORS` |
| `withXsrfConfiguration({...})` / `withNoXsrfProtection()` | Cookie-to-header XSRF token handling |
| `withJsonpSupport()` | JSONP requests (rare) |
| `withRequestsMadeViaParent()` | Child injector's client delegates to the parent's interceptor chain |

Version note: in recent versions (v21, hedge) `HttpClient` can be injected without calling `provideHttpClient()` because a default is provided in root, and fetch is the default backend. You still call `provideHttpClient(...)` to add interceptors and other features, so keep it in `app.config.ts`.

**Older style:** `imports: [HttpClientModule]` in `AppModule` (deprecated) and `HttpClientTestingModule` in tests (use `provideHttpClient()` + `provideHttpClientTesting()` now).

## 2. Environment Configuration

```ts
// src/environments/environment.development.ts
export const environment = {
  production: false,
  apiUrl: 'https://localhost:7080',      // or '' when using the dev proxy (section 11)
};

// src/environments/environment.ts (production build)
export const environment = { production: true, apiUrl: 'https://claims-api.example.com' };
```

`ng generate environments` creates these files and the `fileReplacements` entry in `angular.json`. Values are compiled into the bundle, so never put secrets there.

## 3. A Typed `ClaimsService`

Inject `HttpClient` with `inject()`, keep all URLs in one service, and give every method a precise return type. HTTP methods return **cold Observables**: nothing is sent until someone subscribes, and each subscription sends a new request.

```ts
// src/app/features/claims/claim.model.ts
export type ClaimStatus = 'Pending' | 'Approved' | 'Rejected' | 'Settled';
export interface Claim {
  claimId: number; policyNo: string; patientName: string; hospitalName: string;
  claimDate: string; amount: number; approvedAmount: number | null; status: ClaimStatus;
}
export interface PagedResult<T> { items: T[]; page: number; pageSize: number; totalCount: number; totalPages: number; }
export interface CreateClaimRequest { policyId: number; hospitalId: number; claimDate: string; amount: number; }
export interface Hospital { hospitalId: number; hospitalName: string; }
export interface ClaimsQuery {
  status?: ClaimStatus; hospitalId?: number; page?: number; pageSize?: number;
  sortBy?: 'claimDate' | 'amount' | 'patientName'; sortDir?: 'asc' | 'desc';
}
```

```ts
// src/app/features/claims/claims.service.ts
import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Claim, ClaimsQuery, CreateClaimRequest, Hospital, PagedResult } from './claim.model';

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/api`;

  getClaims(query: ClaimsQuery = {}): Observable<PagedResult<Claim>> {
    return this.http.get<PagedResult<Claim>>(`${this.baseUrl}/claims`, { params: toParams(query) });
  }

  getClaim(id: number): Observable<Claim> {
    return this.http.get<Claim>(`${this.baseUrl}/claims/${id}`);
  }

  createClaim(request: CreateClaimRequest): Observable<Claim> {
    return this.http.post<Claim>(`${this.baseUrl}/claims`, request);   // body serialised as JSON
  }

  updateClaim(id: number, request: CreateClaimRequest): Observable<Claim> {
    return this.http.put<Claim>(`${this.baseUrl}/claims/${id}`, request);
  }

  deleteClaim(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/claims/${id}`);
  }

  approveClaim(id: number, approvedAmount: number): Observable<Claim> {
    return this.http.post<Claim>(`${this.baseUrl}/claims/${id}/approve`, { approvedAmount });
  }

  rejectClaim(id: number): Observable<Claim> {
    return this.http.post<Claim>(`${this.baseUrl}/claims/${id}/reject`, null);
  }

  getHospitals(): Observable<Hospital[]> {
    return this.http.get<Hospital[]>(`${this.baseUrl}/hospitals`);
  }
}

// drop undefined/null/'' so the API does not receive status=undefined
function toParams(query: object): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') params = params.set(key, String(value));
  }
  return params;
}
```

| Method | Signature (simplified) |
| --- | --- |
| `get<T>(url, options?)` | `Observable<T>` |
| `post<T>(url, body, options?)` | `Observable<T>` |
| `put<T>` / `patch<T>(url, body, options?)` | `Observable<T>` |
| `delete<T>(url, options?)` | `Observable<T>` |
| `request(method, url, options)` | General form |

The generic `<T>` is a **compile-time assertion**, not a check (section 12).

**Coming from C#:** this is like a typed `HttpClient` wrapper registered with `AddHttpClient<ClaimsService>()`, with `GetFromJsonAsync<T>` returning an Observable instead of a `Task<T>`.

**Angular vs React:** in React you write `fetch`/`axios` calls in a module and wrap them in RTK Query or TanStack Query. Angular's service + DI is the built-in equivalent of that module; caching is up to you (or `httpResource`, or a store).

## 4. Query Strings with `HttpParams`

`HttpParams` is **immutable**: `set`, `append` and `delete` return a new instance.

```ts
let params = new HttpParams().set('status', 'Pending').set('page', 1).set('pageSize', 10);
params = params.append('hospitalId', 2);        // append allows repeated keys: ?tag=a&tag=b
// params.set(...) without re-assigning does nothing to `params`  (common bug)

// Object shorthand: values can be string | number | boolean | arrays of those
this.http.get<PagedResult<Claim>>(url, { params: { status: 'Pending', page: 1, pageSize: 10 } });

// From a query string
new HttpParams({ fromString: 'status=Pending&page=2' });
```

The object shorthand does not accept `undefined`, which is why `toParams` filters values first. Values are URL-encoded for you.

## 5. Headers and Other Request Options

```ts
import { HttpHeaders } from '@angular/common/http';

const headers = new HttpHeaders({ 'X-Correlation-Id': crypto.randomUUID() }).set('Accept-Language', 'en-IN');
this.http.get<Claim>(url, { headers });

// Full response (status, headers) instead of just the body
this.http.get<Claim>(url, { observe: 'response' }).subscribe((res) => {
  console.log(res.status, res.headers.get('ETag'), res.body?.claimId);
});

// Download a file
this.http.get(`${this.baseUrl}/claims/1002/document`, { responseType: 'blob' });

// Progress events (XHR backend only; withFetch() does not report upload progress)
this.http.post(url, formData, { reportProgress: true, observe: 'events' });
```

| Option | Values |
| --- | --- |
| `observe` | `'body'` (default), `'response'`, `'events'` |
| `responseType` | `'json'` (default), `'text'`, `'blob'`, `'arraybuffer'` |
| `withCredentials` | `true` to send cookies cross-origin |
| `context` | `HttpContext` for interceptor flags (see HTTP Interceptors) |
| `transferCache` | Control SSR HTTP transfer cache per request |

Add the `Authorization` header in an interceptor, not in every service method.

## 6. Error Handling with `catchError` and ProblemDetails

Failed requests (non-2xx or network failure) error the Observable with an `HttpErrorResponse`. The Claims API returns **ProblemDetails** JSON (RFC 9457) for errors:

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": { "ApprovedAmount": ["Approved amount cannot exceed the claimed amount."] },
  "traceId": "00-4bf9...-01"
}
```

Map it to a small app-level error type in one place:

```ts
// src/app/core/api-error.ts
import { HttpErrorResponse } from '@angular/common/http';

export interface ApiError {
  status: number;                               // 0 = network/CORS failure
  title: string;
  detail?: string;
  fieldErrors: Record<string, string[]>;
}

export function toApiError(err: HttpErrorResponse): ApiError {
  if (err.status === 0) {
    return { status: 0, title: 'Cannot reach the Claims API. Check your connection.', fieldErrors: {} };
  }
  const p = err.error && typeof err.error === 'object' ? err.error : {};
  return {
    status: err.status,
    title: p.title ?? err.statusText ?? 'Unexpected error',
    detail: p.detail,
    fieldErrors: p.errors ?? {},
  };
}
```

```ts
// in ClaimsService
import { catchError, throwError } from 'rxjs';

approveClaim(id: number, approvedAmount: number): Observable<Claim> {
  return this.http.post<Claim>(`${this.baseUrl}/claims/${id}/approve`, { approvedAmount }).pipe(
    catchError((err: HttpErrorResponse) => throwError(() => toApiError(err))),
  );
}
```

```ts
// in the component
approve(amount: number) {
  this.saving.set(true);
  this.claims.approveClaim(this.claimId(), amount).subscribe({
    next: (updated) => { this.claim.set(updated); this.saving.set(false); },
    error: (e: ApiError) => {
      this.saving.set(false);
      this.error.set(e.fieldErrors['ApprovedAmount']?.[0] ?? e.title);
    },
  });
}
```

| Status | Typical handling |
| --- | --- |
| `0` | Network down, CORS blocked, or certificate error: show "cannot reach server" |
| `400` | Show field errors next to inputs |
| `401` | Token missing/expired: refresh or go to login (interceptor) |
| `403` | Show "not allowed" (interceptor or component) |
| `404` | Show not found |
| `409` | Concurrency conflict: reload and retry |
| `5xx` | Generic message with `traceId` for support |

Cross-cutting handling (401/403 redirects, toasts) belongs in an interceptor; screen-specific handling (field errors) belongs in the component.

## 7. Retries

RxJS `retry` re-subscribes, which re-sends the request. Retry only **idempotent** requests (GET, PUT, DELETE) and only transient errors.

```ts
import { retry, timer, throwError } from 'rxjs';

getHospitals(): Observable<Hospital[]> {
  return this.http.get<Hospital[]>(`${this.baseUrl}/hospitals`).pipe(
    retry({
      count: 3,
      delay: (error: HttpErrorResponse, retryCount) =>
        error.status === 0 || error.status >= 500
          ? timer(500 * 2 ** (retryCount - 1))      // 500ms, 1s, 2s (exponential backoff)
          : throwError(() => error),                // 4xx: do not retry
    }),
  );
}
```

Never blindly retry `POST /approve`: a timeout might mean the first call succeeded, and a retry could double-process. Use an idempotency key on the server if POST retries are required. A global retry policy can live in an interceptor (see HTTP Interceptors).

## 8. Consuming Results in Components

**Option A: `toSignal`** turns an Observable into a signal. It subscribes immediately and unsubscribes when the component is destroyed. Must be called in an injection context (field initialiser or constructor).

```ts
@Component({
  selector: 'app-hospital-select',
  template: `
    <select>
      @for (h of hospitals(); track h.hospitalId) { <option [value]="h.hospitalId">{{ h.hospitalName }}</option> }
    </select>
  `,
})
export class HospitalSelectComponent {
  readonly hospitals = toSignal(inject(ClaimsService).getHospitals(), { initialValue: [] });
}
```

**Option B: the `async` pipe** subscribes in the template and unsubscribes on destroy. Common in pre-signals code.

```ts
@Component({
  imports: [AsyncPipe],
  template: `
    @if (claims$ | async; as page) {
      @for (c of page.items; track c.claimId) { <p>{{ c.claimId }} {{ c.patientName }}</p> }
    } @else { <p>Loading...</p> }
  `,
})
export class ClaimsListComponent {
  readonly claims$ = inject(ClaimsService).getClaims({ status: 'Pending' });
}
```

**Option C: manual `subscribe`** for commands (create, approve) triggered by user actions. HTTP Observables complete after one response, so no unsubscribe is needed for leaks, but you may still want to cancel if the component is destroyed mid-request: add `takeUntilDestroyed(this.destroyRef)`.

Avoid two `async` pipes or two subscriptions on the same HTTP Observable: each one sends its own request. Share with `shareReplay` or convert once with `toSignal`.

## 9. `httpResource`: Signal-Based Fetching

`httpResource` (introduced in v19.2; **experimental** in v19/v20 and still marked experimental or developer preview depending on your exact version, check angular.dev) creates a resource that re-fetches whenever the signals it reads change. It goes through `HttpClient`, so interceptors apply.

```ts
import { Component, computed, signal } from '@angular/core';
import { httpResource } from '@angular/common/http';

@Component({
  selector: 'app-claims-list',
  template: `
    <select (change)="status.set($any($event.target).value || undefined)">
      <option value="">All</option><option>Pending</option><option>Approved</option>
    </select>

    @if (claims.isLoading()) { <p>Loading...</p> }
    @if (claims.error()) { <p class="error">Could not load claims.</p> }
    @for (c of claims.value()?.items ?? []; track c.claimId) {
      <a [routerLink]="['/claims', c.claimId]">{{ c.claimId }} {{ c.patientName }}</a>
    }
    <button (click)="page.update(p => p + 1)" [disabled]="page() >= (claims.value()?.totalPages ?? 1)">Next</button>
  `,
})
export class ClaimsListComponent {
  readonly status = signal<ClaimStatus | undefined>(undefined);
  readonly page = signal(1);

  // reactive request: changes to status or page trigger a new request (previous one is cancelled)
  readonly claims = httpResource<PagedResult<Claim>>(() => ({
    url: `${environment.apiUrl}/api/claims`,
    params: { page: this.page(), pageSize: 10, ...(this.status() ? { status: this.status()! } : {}) },
  }));

  readonly total = computed(() => this.claims.value()?.totalCount ?? 0);
}
```

- A plain string form also works: `httpResource<Claim>(() => \`${api}/claims/${this.claimId()}\`)`.
- Return `undefined` from the request function to skip the request (for example when no id is selected yet).
- Resource API: `value()`, `isLoading()`, `error()`, `status()`, `hasValue()`, `reload()`, `set()`/`update()` for local changes.
- Variants: `httpResource.text()`, `.blob()`, `.arrayBuffer()`. Some versions accept a `parse` option to validate the response (for example with Zod).
- Use `httpResource` for **reads**. Mutations (approve, create) remain normal `HttpClient` calls; afterwards call `claims.reload()`.

**Angular vs React:** `httpResource` plays the role of `useQuery` / RTK Query's `useGetClaimsQuery`, without a shared cross-component cache.

## 10. Cancellation

Unsubscribing from an HTTP Observable **aborts** the request (`AbortController` with fetch, `xhr.abort()` with XHR).

```ts
// type-ahead patient search: switchMap cancels the previous request on every new term
readonly term = signal('');
readonly results = toSignal(
  toObservable(this.term).pipe(
    debounceTime(300),
    distinctUntilChanged(),
    // searchClaims(term) is a hypothetical GET /api/claims?search=term
    switchMap((t) => (t.length < 2 ? of([]) : this.claims.searchClaims(t).pipe(map((p) => p.items)))),
  ),
  { initialValue: [] as Claim[] },
);
```

| Mechanism | Cancels when |
| --- | --- |
| `switchMap` | A new source value arrives |
| `takeUntilDestroyed()` | The component/service is destroyed |
| `async` pipe / `toSignal` | The component is destroyed (or the Observable reference changes for `async`) |
| `httpResource` / `rxResource` | The request signal changes or the owner is destroyed |
| `subscription.unsubscribe()` | Manually |

Cancelling on the client does not undo work already done on the server; it just ignores the response.

## 11. CORS and the Dev Proxy

The app runs on `http://localhost:4200`, the API on `https://localhost:7080`: different origins, so the browser enforces **CORS**. The fix is on the **server**:

```csharp
// Claims API Program.cs
builder.Services.AddCors(o => o.AddPolicy("spa", p => p
    .WithOrigins("http://localhost:4200").AllowAnyHeader().AllowAnyMethod()));
app.UseCors("spa");
```

From the Angular side, a CORS failure shows as `HttpErrorResponse` with `status: 0` and a console error; Angular cannot fix it. Alternatively, during development, use the **CLI proxy** so the browser only sees one origin:

```json
// proxy.conf.json
{
  "/api": {
    "target": "https://localhost:7080",
    "secure": false,
    "changeOrigin": true,
    "logLevel": "debug"
  }
}
```

```json
// angular.json > projects > claims-portal-ng > architect > serve > options
"proxyConfig": "proxy.conf.json"
```

Then set `apiUrl: ''` in the development environment so requests go to `/api/claims` on `localhost:4200` and the dev server forwards them. `secure: false` accepts the ASP.NET Core development certificate. The proxy exists only in `ng serve`; production needs CORS or a reverse proxy (same origin).

## 12. Typed Responses vs Runtime Validation

`http.get<Claim>(...)` tells TypeScript "trust me, it is a Claim". If the API renames `patientName` to `patient`, the code still compiles and you get `undefined` at run time. Options:

| Approach | Cost | Benefit |
| --- | --- | --- |
| Generic type only | None | Editor help; no safety at run time |
| Generate types from OpenAPI (`openapi-typescript`, NSwag, `ng-openapi-gen`) | Build step | Types stay in sync with the C# API contract |
| Validate with a schema library (Zod, Valibot) in `map()` or `httpResource`'s `parse` | Bundle size + CPU | Fails fast with a clear error on contract drift |

```ts
import { z } from 'zod';
const ClaimSchema = z.object({
  claimId: z.number(), policyNo: z.string(), patientName: z.string(), hospitalName: z.string(),
  claimDate: z.string(), amount: z.number(), approvedAmount: z.number().nullable(),
  status: z.enum(['Pending', 'Approved', 'Rejected', 'Settled']),
});

getClaim(id: number) {
  return this.http.get<unknown>(`${this.baseUrl}/claims/${id}`).pipe(map((json) => ClaimSchema.parse(json)));
}
```

Dates arrive as strings in JSON. Keep `claimDate: string` in the model and format with the `date` pipe, or convert explicitly; do not declare `Date` and assume Angular parses it (it does not).

## 13. Practice

**1. Add `getClaimsByPolicy(policyNo: string)` that calls `GET /api/claims?policyNo=...`.**

```ts
getClaimsByPolicy(policyNo: string) {
  return this.http.get<PagedResult<Claim>>(`${this.baseUrl}/claims`, { params: { policyNo } });
}
```

**2. Show "Approved amount cannot exceed the claimed amount." from a 400 ProblemDetails response under the amount input.**

Use `toApiError` and read `e.fieldErrors['ApprovedAmount']?.[0]` in the `error` callback, storing it in a signal bound in the template.

**3. Load the dashboard totals (pending and all claims) in parallel and show them as signals.**

```ts
readonly totals = toSignal(forkJoin({
  all: this.claims.getClaims({ pageSize: 1 }),
  pending: this.claims.getClaims({ status: 'Pending', pageSize: 1 }),
}).pipe(map(({ all, pending }) => ({ all: all.totalCount, pending: pending.totalCount }))));
```

**4. Convert the claim details page to `httpResource` driven by the `claimId` input.**

```ts
readonly claimId = input.required<number, unknown>({ transform: numberAttribute });
readonly claim = httpResource<Claim>(() => `${environment.apiUrl}/api/claims/${this.claimId()}`);
```

**5. Configure the dev proxy and confirm in DevTools that requests go to `localhost:4200/api/...`.**

Create `proxy.conf.json` as in section 11, add `proxyConfig`, set `apiUrl: ''`, restart `ng serve`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Register with `provideHttpClient(withFetch(), withInterceptors([...]))`; `HttpClientModule` is the deprecated style.
- `HttpClient` methods return cold, single-value Observables; nothing happens until subscribe, and each subscribe sends a request.
- Keep API calls in typed services; generics are compile-time only.
- `HttpParams` and `HttpHeaders` are immutable; reassign the result of `set`/`append`.
- Errors arrive as `HttpErrorResponse`; map ProblemDetails to an app error type; `status 0` means network or CORS.
- Retry only idempotent requests and transient errors, with backoff.
- Consume with `toSignal`, the `async` pipe, or `httpResource`; use `subscribe` for user-triggered commands.
- Unsubscribing cancels the request; `switchMap` cancels stale requests automatically.
- CORS is a server setting; the CLI proxy avoids it in development only.

**Cheat sheet**

```ts
provideHttpClient(withFetch(), withInterceptors([authInterceptor, errorInterceptor]));

private readonly http = inject(HttpClient);
this.http.get<PagedResult<Claim>>(`${api}/claims`, { params: { status: 'Pending', page: 1 } });
this.http.get<Claim>(`${api}/claims/${id}`);
this.http.post<Claim>(`${api}/claims`, body);
this.http.post<Claim>(`${api}/claims/${id}/approve`, { approvedAmount });
this.http.delete<void>(`${api}/claims/${id}`);
this.http.get<Claim>(url, { observe: 'response', headers: new HttpHeaders({ 'X-Id': '1' }) });

obs.pipe(
  retry({ count: 3, delay: (e, n) => e.status >= 500 ? timer(500 * 2 ** (n - 1)) : throwError(() => e) }),
  catchError((e: HttpErrorResponse) => throwError(() => toApiError(e))),
);

readonly hospitals = toSignal(this.claims.getHospitals(), { initialValue: [] });
readonly claim = httpResource<Claim>(() => `${api}/claims/${this.claimId()}`);   // experimental: check version
this.claims.approveClaim(id, amt).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(...);
// proxy.conf.json: { "/api": { "target": "https://localhost:7080", "secure": false } }
```

**Checklist**

- [ ] Configure `provideHttpClient` with `withFetch` and interceptors
- [ ] Create environment files with `apiUrl`
- [ ] Write `ClaimsService` with typed methods for every Claims API endpoint
- [ ] Build query strings with `HttpParams`, dropping undefined values
- [ ] Map ProblemDetails to an `ApiError` and show field errors
- [ ] Add a retry with backoff for GETs only
- [ ] Display data with `toSignal` and with `httpResource`
- [ ] Cancel stale search requests with `switchMap`
- [ ] Configure CORS on the API or the dev proxy
- [ ] Decide on generated types or runtime validation for API responses

**Interview questions (short answers)**

1. **How do you enable HttpClient in a standalone app?** `provideHttpClient()` in the application providers, with features like `withFetch()` and `withInterceptors()`.
2. **Why does HttpClient return Observables?** They are lazy, cancellable, composable with RxJS operators and can emit progress events.
3. **What happens if you never subscribe?** No request is sent; HTTP Observables are cold.
4. **Does `get<Claim>()` validate the response?** No; the generic is a compile-time assertion only.
5. **How do you add query parameters?** With `HttpParams` (immutable) or the `params` object option.
6. **What is in `HttpErrorResponse`?** `status`, `statusText`, `url`, `headers`, and `error` (the parsed body, e.g. ProblemDetails, or a ProgressEvent for network errors).
7. **What does status 0 mean?** The request never got a valid response: network failure, CORS block, or certificate problem.
8. **How do you retry safely?** Use `retry({ count, delay })` on idempotent requests with backoff, and skip 4xx errors.
9. **How do you cancel a request?** Unsubscribe; `switchMap`, `takeUntilDestroyed`, the `async` pipe and `toSignal` do it for you.
10. **`toSignal` vs `async` pipe?** Both subscribe and clean up on destroy; `toSignal` gives a signal usable in `computed` and TypeScript, the pipe works only in templates.
11. **What is `httpResource`?** A signal-based reactive HTTP read that re-fetches when the signals it reads change; experimental in early versions.
12. **What is `withFetch()`?** Switches the backend from XMLHttpRequest to the Fetch API; recommended, required for good SSR support.
13. **How do you fix CORS?** Configure the API to allow the app's origin; in development, optionally use the CLI proxy.
14. **Where should the auth header be added?** In an HTTP interceptor, not in each service method.
15. **Why not retry POST approve?** It is not idempotent; a retry after a timeout could approve twice.
