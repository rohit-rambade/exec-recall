# HTTP Interceptors

Interceptors are middleware for every request made through `HttpClient`. This page writes the Claims Portal's functional interceptors: auth header, loading indicator, error toasts and redirects, GET retries and a refresh-token flow with a single in-flight refresh, plus ordering, `HttpContext` opt-outs and the legacy class-based style.

## 1. What Interceptors Are

An interceptor sits between your code and the network. It can change the outgoing request (headers, URL), observe or transform the response, handle errors, retry, or short-circuit with a cached response. Interceptors form a **chain**: each one calls `next(req)` to pass the request on.

```mermaid
flowchart LR
  svc["ClaimsService.getClaims()"] --> a["authInterceptor"]
  a --> l["loadingInterceptor"]
  l --> r["retryInterceptor"]
  r --> e["errorInterceptor"]
  e --> be["HttpBackend (fetch)"]
  be --> api["Claims API"]
  api -. "response flows back through the chain in reverse" .-> svc
```

```text
request:  service -> auth -> loading -> retry -> error -> backend -> server
response: service <- auth <- loading <- retry <- error <- backend <- server
```

Requests are **immutable** (`HttpRequest`), so an interceptor uses `req.clone({...})` to make a modified copy.

**Coming from C#:** this is the same idea as a `DelegatingHandler` in an `HttpClient` pipeline (`AddHttpMessageHandler<AuthHandler>()`), or ASP.NET Core middleware on the client side.

**Angular vs React:** Axios interceptors (`axios.interceptors.request.use(...)`) do the same job; with `fetch` you write a wrapper function; RTK Query uses a custom `baseQuery`.

| | Angular `HttpInterceptorFn` | Axios interceptor | .NET `DelegatingHandler` |
| --- | --- | --- | --- |
| Shape | `(req, next) => Observable<HttpEvent>` | `use(onFulfilled, onRejected)` separately for request and response | `SendAsync(request, ct)` override |
| Modify request | `req.clone({ setHeaders })` | Mutate `config` | Mutate `HttpRequestMessage` |
| Handle response | RxJS operators on `next(req)` | Response interceptor | Code after `await base.SendAsync` |
| Ordering | Array order in `withInterceptors` | Request: reverse registration; response: registration order | Registration order |
| DI | `inject()` inside the function | None | Constructor injection |

## 2. Functional `HttpInterceptorFn`

```ts
import { HttpInterceptorFn } from '@angular/common/http';

export const loggingInterceptor: HttpInterceptorFn = (req, next) => {
  const started = performance.now();
  return next(req).pipe(
    tap({
      next: (event) => {
        if (event.type === HttpEventType.Response) {
          console.debug(`${req.method} ${req.urlWithParams} ${event.status} in ${Math.round(performance.now() - started)}ms`);
        }
      },
      error: (err) => console.debug(`${req.method} ${req.urlWithParams} failed`, err.status),
    }),
  );
};
```

```ts
// app.config.ts
provideHttpClient(
  withFetch(),
  withInterceptors([authInterceptor, loadingInterceptor, retryInterceptor, errorInterceptor, loggingInterceptor]),
),
```

- Signature: `(req: HttpRequest<unknown>, next: HttpHandlerFn) => Observable<HttpEvent<unknown>>`.
- Runs in an injection context: `inject()` works at the top of the function (not inside async callbacks, so capture services first).
- `next(req)` returns a stream of `HttpEvent`s (`Sent`, maybe progress, then `Response`); filter with `event.type === HttpEventType.Response` or `event instanceof HttpResponse`.
- Interceptors apply only to requests made through `HttpClient` (including `httpResource`), not to `fetch()` you call directly.

Generate one with `ng generate interceptor core/auth` (functional by default in recent CLI versions).

## 3. `authInterceptor`: Adding the Bearer Token

```ts
// src/app/core/auth.interceptor.ts
import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';
import { SKIP_AUTH } from './http-context';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AuthService).accessToken();     // signal<string | null>

  const isApiCall = req.url.startsWith(`${environment.apiUrl}/api`);
  if (!token || !isApiCall || req.context.get(SKIP_AUTH)) {
    return next(req);
  }

  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};
```

**Only attach the token to your own API.** Without the URL check, a call to a third-party URL (maps, analytics, a CDN) would leak the user's token. With the dev proxy (`apiUrl: ''`), check `req.url.startsWith('/api')` instead.

| `clone` option | Use |
| --- | --- |
| `setHeaders: { ... }` | Add or replace headers |
| `headers: req.headers.delete('X')` | Full control over headers |
| `setParams: { ... }` | Add query params |
| `url: ...` | Rewrite the URL (e.g. prefix base URL) |
| `body: ...` | Replace the body |
| `withCredentials: true` | Send cookies |
| `context: ...` | Replace the `HttpContext` |

## 4. `HttpContext` Tokens: Opting Out per Request

`HttpContext` carries typed, per-request metadata to interceptors **without** sending anything to the server.

```ts
// src/app/core/http-context.ts
import { HttpContextToken } from '@angular/common/http';

export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);        // default value factory
export const SKIP_LOADING = new HttpContextToken<boolean>(() => false);
export const SKIP_ERROR_TOAST = new HttpContextToken<boolean>(() => false);
export const RETRY_COUNT = new HttpContextToken<number>(() => 2);
```

```ts
// src/app/core/auth.service.ts (login and refresh skip the auth header and the global error toast)
login(userName: string, password: string) {
  return this.http.post<LoginResponse>(`${environment.apiUrl}/api/auth/login`, { userName, password }, {
    context: new HttpContext().set(SKIP_AUTH, true).set(SKIP_ERROR_TOAST, true),
  });
}

// Background polling should not flash the global spinner
this.http.get<PagedResult<Claim>>(url, { context: new HttpContext().set(SKIP_LOADING, true) });
```

Context tokens are better than custom headers like `X-Skip-Auth`, which would be sent to the server unless removed.

## 5. Loading-Indicator Interceptor with a Signal Counter

A **counter** (not a boolean) handles overlapping requests: the spinner hides only when all have finished.

```ts
// src/app/core/loading.service.ts
import { Injectable, computed, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class LoadingService {
  private readonly pending = signal(0);
  readonly isLoading = computed(() => this.pending() > 0);
  start() { this.pending.update((n) => n + 1); }
  stop()  { this.pending.update((n) => Math.max(0, n - 1)); }
}
```

```ts
// src/app/core/loading.interceptor.ts
import { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';

export const loadingInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.context.get(SKIP_LOADING)) return next(req);
  const loading = inject(LoadingService);
  loading.start();
  return next(req).pipe(finalize(() => loading.stop()));   // runs on success, error AND cancellation
};
```

```ts
// app.component.ts
@Component({
  selector: 'app-root',
  imports: [RouterOutlet, MatProgressBarModule],
  template: `
    @if (loading.isLoading()) { <mat-progress-bar mode="indeterminate" class="top-progress" /> }
    <router-outlet />
  `,
})
export class AppComponent {
  protected readonly loading = inject(LoadingService);
}
```

`finalize` is essential: `tap` on complete would miss errors and unsubscribes (for example `switchMap` cancelling a search), leaving the counter stuck above zero. To avoid flicker for very fast requests, delay showing the bar (e.g. derive a debounced signal in the component).

## 6. Error Interceptor: Toasts and 401/403 Redirects

```ts
// src/app/core/error.interceptor.ts
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { ToastService } from './toast.service';
import { AuthService } from './auth.service';
import { SKIP_ERROR_TOAST } from './http-context';

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  const router = inject(Router);
  const auth = inject(AuthService);
  const silent = req.context.get(SKIP_ERROR_TOAST);

  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && !silent) {
        switch (err.status) {
          case 0:
            toast.error('Cannot reach the Claims API. Check your connection.');
            break;
          case 401:
            auth.logout();
            router.navigate(['/login'], { queryParams: { returnUrl: router.url } });
            break;
          case 403:
            toast.error('You do not have permission to do that.');
            break;
          case 400:
          case 404:
          case 409:
          case 422:
            break;                                  // let the component show field-level messages
          default:
            if (err.status >= 500) toast.error(`Server error. Reference: ${err.error?.traceId ?? 'n/a'}`);
        }
      }
      return throwError(() => err);                 // always rethrow so callers can react
    }),
  );
};
```

- **Rethrow** after handling; swallowing (returning `EMPTY`) would leave the calling component waiting forever with its loading state on.
- If you use the refresh-token interceptor (section 8), a 401 reaching this interceptor means refresh already failed.
- Keep business messages (validation, conflict) in components; the interceptor handles cross-cutting concerns.

## 7. Retry Interceptor for Idempotent GETs

```ts
// src/app/core/retry.interceptor.ts
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { retry, throwError, timer } from 'rxjs';
import { RETRY_COUNT } from './http-context';

const RETRYABLE = new Set([0, 502, 503, 504]);

export const retryInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next(req);   // never retry POST /approve

  return next(req).pipe(
    retry({
      count: req.context.get(RETRY_COUNT),
      delay: (err: unknown, attempt) =>
        err instanceof HttpErrorResponse && RETRYABLE.has(err.status)
          ? timer(300 * 2 ** (attempt - 1))         // 300ms, 600ms, ...
          : throwError(() => err),
    }),
  );
};
```

Place it **before** the error interceptor in the array so the user only sees a toast after the final failed attempt (see ordering below). Disable for a call with `new HttpContext().set(RETRY_COUNT, 0)`.

## 8. Refresh-Token Interceptor with a Single In-Flight Refresh

When the access token expires, several requests may get `401` at once (dashboard widgets, list, hospitals). Without coordination each would call `/api/auth/refresh`, and with rotating refresh tokens all but the first would fail. The fix: **share one refresh Observable** among all waiting requests. (The example assumes the Claims API also exposes `POST /api/auth/refresh` taking `{ refreshToken }` and returning the same shape as login.)

```ts
// src/app/core/auth.service.ts (refresh parts)
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { Observable, finalize, map, shareReplay, tap } from 'rxjs';

interface TokenResponse { accessToken: string; refreshToken: string; expiresIn: number; }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  readonly accessToken = signal<string | null>(null);
  private refreshToken: string | null = null;
  private refresh$: Observable<string> | null = null;      // the single in-flight refresh

  refreshAccessToken(): Observable<string> {
    if (!this.refresh$) {
      this.refresh$ = this.http
        .post<TokenResponse>(`${environment.apiUrl}/api/auth/refresh`, { refreshToken: this.refreshToken }, {
          context: new HttpContext().set(SKIP_AUTH, true).set(SKIP_ERROR_TOAST, true),
        })
        .pipe(
          tap((t) => { this.accessToken.set(t.accessToken); this.refreshToken = t.refreshToken; }),
          map((t) => t.accessToken),
          finalize(() => (this.refresh$ = null)),          // next expiry starts a fresh refresh
          shareReplay(1),                                   // late subscribers get the same result
        );
    }
    return this.refresh$;
  }

  logout() { this.accessToken.set(null); this.refreshToken = null; }
}
```

```ts
// src/app/core/refresh.interceptor.ts
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';

export const refreshInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);

  return next(req).pipe(
    catchError((err: unknown) => {
      const canRefresh =
        err instanceof HttpErrorResponse && err.status === 401 && !req.context.get(SKIP_AUTH);
      if (!canRefresh) return throwError(() => err);

      return auth.refreshAccessToken().pipe(
        // retry the original request once with the new token
        switchMap((token) => next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }))),
        catchError((refreshErr) => {
          auth.logout();
          return throwError(() => refreshErr);               // errorInterceptor redirects to /login
        }),
      );
    }),
  );
};
```

```mermaid
sequenceDiagram
  participant A as Request A
  participant B as Request B
  participant I as refreshInterceptor
  participant S as AuthService
  participant API as Claims API
  A->>API: GET /api/claims (expired token)
  B->>API: GET /api/hospitals (expired token)
  API-->>I: 401 (A)
  I->>S: refreshAccessToken()
  S->>API: POST /api/auth/refresh
  API-->>I: 401 (B)
  I->>S: refreshAccessToken() again, gets the same shared refresh
  API-->>S: new tokens
  S-->>I: token (to A and B)
  I->>API: retry A and B with new token
```

**Alternative subject pattern** (common in older code): a `refreshing` boolean plus a `BehaviorSubject<string | null>`; while refreshing, other requests wait with `refreshSubject.pipe(filter(t => t !== null), take(1), switchMap(...))`. The `shareReplay` version is shorter and has fewer edge cases.

Notes:

- Mark the refresh call with `SKIP_AUTH` so a 401 from the refresh endpoint does not try to refresh again (infinite loop).
- Some apps refresh **proactively** shortly before `expiresIn` elapses, which avoids most 401s; the reactive interceptor remains the safety net.
- Where tokens are stored (memory vs storage vs HttpOnly cookie) is covered in Authentication & Authorization and Security in Angular.

## 9. Ordering of Interceptors

Interceptors run **in array order for the request** and **reverse order for the response**. The first interceptor in the array is the outermost: it sees the request first and the response (or error) last.

```ts
withInterceptors([
  loadingInterceptor,   // outermost: counts the whole operation incl. retries and refresh
  errorInterceptor,     // sees only the final error after retry and refresh have given up
  refreshInterceptor,   // handles 401 before error interceptor sees it
  retryInterceptor,     // retries transient failures close to the network
  authInterceptor,      // innermost: adds the CURRENT token to every attempt, including retries
])
```

| Rule | Reason |
| --- | --- |
| Loading outermost | One start/stop per logical call, not per retry |
| Error handler outside retry and refresh | Toast/redirect only after recovery attempts fail |
| Auth innermost (or after refresh) | Each retried attempt picks up the latest token |
| Caching before network-dependent ones | A cache hit short-circuits without auth, retries or spinner |

Ordering is the most common interceptor bug. Draw the chain before changing it. (Earlier examples on this page show a simpler order; the list above is the recommended full chain.)

## 10. Legacy Class-Based Interceptors

Before functional interceptors (v15), interceptors were classes implementing `HttpInterceptor`, registered as a multi-provider. Still common in existing apps:

```ts
// Older style
@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  constructor(private auth: AuthService) {}

  intercept(req: HttpRequest<unknown>, next: HttpHandler): Observable<HttpEvent<unknown>> {
    const token = this.auth.accessToken();
    return next.handle(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
  }
}

// AppModule providers (NgModule apps)
providers: [{ provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true }]

// Standalone app still using class interceptors
provideHttpClient(withInterceptorsFromDi()),
{ provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true },
```

| Class style | Functional style |
| --- | --- |
| `implements HttpInterceptor` | `HttpInterceptorFn` |
| `next.handle(req)` | `next(req)` |
| `HTTP_INTERCEPTORS` multi-provider, order = provider order | `withInterceptors([...])`, order = array order |
| Constructor injection | `inject()` |

Functional interceptors are recommended: ordering is explicit and they tree-shake better. Mixing both works (`withInterceptorsFromDi()` plus `withInterceptors`); the relative order follows the order of the features passed to `provideHttpClient` (check the docs for your version). Avoid mixing long term.

## 11. Practice

**1. Add a `correlationIdInterceptor` that sets `X-Correlation-Id` on API calls.**

```ts
export const correlationIdInterceptor: HttpInterceptorFn = (req, next) =>
  next(req.clone({ setHeaders: { 'X-Correlation-Id': crypto.randomUUID() } }));
```

**2. Make the hospitals call skip the global spinner.**

```ts
getHospitals() {
  return this.http.get<Hospital[]>(`${this.baseUrl}/hospitals`, { context: new HttpContext().set(SKIP_LOADING, true) });
}
```

**3. Cache `GET /api/hospitals` in an interceptor for 10 minutes.**

```ts
const cache = new Map<string, { at: number; res: HttpResponse<unknown> }>();
export const cacheInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET' || !req.url.endsWith('/api/hospitals')) return next(req);
  const hit = cache.get(req.urlWithParams);
  if (hit && Date.now() - hit.at < 600_000) return of(hit.res.clone());
  return next(req).pipe(tap((e) => { if (e instanceof HttpResponse) cache.set(req.urlWithParams, { at: Date.now(), res: e }); }));
};
```

**4. Why does a loading counter get stuck when using `tap({ complete })` instead of `finalize`?** Errors and unsubscriptions (cancelled requests) never fire `complete`, so `stop()` is not called. `finalize` runs in all three cases.

**5. Write a unit test showing the auth interceptor adds the header.**

```ts
TestBed.configureTestingModule({
  providers: [provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
});
TestBed.inject(AuthService).accessToken.set('abc');
TestBed.inject(HttpClient).get(`${environment.apiUrl}/api/claims`).subscribe();
const req = TestBed.inject(HttpTestingController).expectOne(`${environment.apiUrl}/api/claims`);
expect(req.request.headers.get('Authorization')).toBe('Bearer abc');
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Interceptors are a middleware chain around every `HttpClient` request; register functional ones with `withInterceptors([...])`.
- Requests are immutable: use `req.clone({ setHeaders, setParams, url })`.
- Use `inject()` at the top of the interceptor; capture services before async callbacks.
- Attach the bearer token only to your own API's URLs.
- Use `HttpContextToken`s for per-request flags (skip auth, skip spinner, retry count) instead of fake headers.
- Loading counters must decrement in `finalize`.
- Error interceptors should rethrow after handling, and handle only cross-cutting cases.
- Retry only idempotent methods and transient statuses.
- Refresh tokens with one shared in-flight Observable (`shareReplay(1)` + `finalize` reset); skip auth on the refresh call to avoid loops.
- Order matters: array order on the way out, reverse on the way back.

**Cheat sheet**

```ts
provideHttpClient(withFetch(), withInterceptors([loadingInterceptor, errorInterceptor, refreshInterceptor, retryInterceptor, authInterceptor]));

export const SKIP_AUTH = new HttpContextToken<boolean>(() => false);

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AuthService).accessToken();
  return token && !req.context.get(SKIP_AUTH)
    ? next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }))
    : next(req);
};

export const loadingInterceptor: HttpInterceptorFn = (req, next) => {
  const l = inject(LoadingService); l.start();
  return next(req).pipe(finalize(() => l.stop()));
};

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  return next(req).pipe(catchError((e: HttpErrorResponse) => { if (e.status >= 500) toast.error('Server error'); return throwError(() => e); }));
};

this.http.post(url, body, { context: new HttpContext().set(SKIP_AUTH, true) });
// legacy: { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true } + withInterceptorsFromDi()
```

**Checklist**

- [ ] Write and register a functional `authInterceptor` limited to the API URL
- [ ] Define `HttpContextToken`s and skip auth on login/refresh
- [ ] Add a loading interceptor with a signal counter and `finalize`
- [ ] Add an error interceptor that toasts 0/403/5xx and redirects on 401, then rethrows
- [ ] Add a retry interceptor for GETs with backoff
- [ ] Implement refresh with a single shared in-flight request
- [ ] Choose and document the interceptor order
- [ ] Test an interceptor with `provideHttpClientTesting`
- [ ] Recognise and migrate a class-based `HTTP_INTERCEPTORS` interceptor

**Interview questions (short answers)**

1. **What is an HTTP interceptor?** A function in the `HttpClient` pipeline that can inspect or modify requests and responses for every call.
2. **How do you register functional interceptors?** `provideHttpClient(withInterceptors([a, b]))`.
3. **How do you modify a request?** Clone it: `req.clone({ setHeaders: { ... } })`; requests are immutable.
4. **In what order do interceptors run?** Array order for requests, reverse order for responses.
5. **How do you skip an interceptor for one request?** Set an `HttpContextToken` on the request and check it in the interceptor.
6. **Why not add the token to all URLs?** It would leak credentials to third-party hosts.
7. **Why use `finalize` in a loading interceptor?** It runs on success, error and cancellation, so the counter never gets stuck.
8. **Should an error interceptor swallow errors?** No; handle cross-cutting cases and rethrow so callers can update their state.
9. **How do you avoid multiple simultaneous refresh calls?** Share one refresh Observable with `shareReplay(1)` and reset it in `finalize`, or use a subject that waiting requests listen to.
10. **How do you prevent an infinite refresh loop?** Exclude the refresh (and login) request from the refresh logic with a context flag.
11. **Which requests should be retried automatically?** Idempotent ones (GET/HEAD) on transient errors such as 0, 502, 503, 504.
12. **How were interceptors registered before v15?** Classes implementing `HttpInterceptor` provided via `HTTP_INTERCEPTORS` with `multi: true`.
13. **Can class and functional interceptors coexist?** Yes, with `withInterceptorsFromDi()` alongside `withInterceptors()`; avoid relying on their relative order.
14. **Do interceptors affect `fetch()` calls?** No, only requests made through `HttpClient` (including `httpResource`).
15. **What is the .NET equivalent?** A `DelegatingHandler` in the `HttpClient` message handler pipeline.
