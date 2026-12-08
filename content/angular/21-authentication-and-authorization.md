# Authentication & Authorization

How the Claims Portal signs users in against the Claims API, keeps and refreshes JWTs, protects routes, and shows or hides UI by role. It ties together the auth service, interceptor and guards that "HTTP Interceptors" and "Route Guards & Resolvers" cover in detail, and ends with OIDC libraries for real identity providers.

## 1. Authentication vs Authorization

- **Authentication (AuthN):** who are you? The user logs in and receives a token.
- **Authorization (AuthZ):** what may you do? Roles or permissions decide which routes, buttons and API calls are allowed.

In the Claims Portal there are three roles: `Admin`, `ClaimsOfficer` (can approve/reject) and `Viewer`.

**The golden rule:** everything in the browser can be read and changed by the user. Hiding a button or guarding a route is **user experience**, not security. The **Claims API must enforce authorization** on every endpoint (`[Authorize(Roles = "ClaimsOfficer")]` on `POST /api/claims/{id}/approve`). Angular only reflects what the server allows.

## 2. The Login Flow

```mermaid
sequenceDiagram
  participant U as User
  participant L as LoginComponent
  participant A as AuthService
  participant I as authInterceptor
  participant API as Claims API
  U->>L: Enter username and password
  L->>A: login(credentials)
  A->>API: POST /api/auth/login
  API-->>A: accessToken, refreshToken, expiresIn
  A->>A: Store tokens, decode roles, set currentUser
  L->>L: Navigate to returnUrl
  U->>API: Later: GET /api/claims (via I, adds Bearer token)
  API-->>I: 401 (token expired)
  I->>API: POST /api/auth/refresh
  API-->>I: New tokens
  I->>API: Retry GET /api/claims
```

The refresh endpoint is not in the Web API section's listed endpoints; this page assumes `POST /api/auth/refresh` with body `{ refreshToken }` returning the same shape as login. Adapt it to your API.

## 3. `AuthService` with Signals

```ts
// core/auth.service.ts
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
export interface LoginRequest { username: string; password: string; }
export interface TokenResponse { accessToken: string; refreshToken: string; expiresIn: number; }
export interface CurrentUser { id: string; name: string; roles: Role[]; expiresAt: number; }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  private router = inject(Router);
  private base = `${environment.apiUrl}/api/auth`;

  private accessToken: string | null = null;          // in memory (see section 4)
  private refreshToken: string | null = null;
  private readonly _user = signal<CurrentUser | null>(null);

  readonly currentUser = this._user.asReadonly();
  readonly isLoggedIn = computed(() => this._user() !== null);
  readonly roles = computed(() => this._user()?.roles ?? []);

  hasRole(...required: Role[]): boolean {
    const mine = this.roles();
    return required.some((r) => mine.includes(r));
  }

  getAccessToken() { return this.accessToken; }

  login(body: LoginRequest): Observable<TokenResponse> {
    return this.http.post<TokenResponse>(`${this.base}/login`, body).pipe(tap((t) => this.setSession(t)));
  }

  refresh(): Observable<TokenResponse> {
    return this.http.post<TokenResponse>(`${this.base}/refresh`, { refreshToken: this.refreshToken })
      .pipe(tap((t) => this.setSession(t)));
  }

  logout(reason?: 'expired') {
    this.accessToken = this.refreshToken = null;
    this._user.set(null);
    sessionStorage.removeItem('rt');
    this.router.navigate(['/login'], { queryParams: reason ? { reason } : {} });
  }

  private setSession(t: TokenResponse) {
    this.accessToken = t.accessToken;
    this.refreshToken = t.refreshToken;
    this._user.set(userFromToken(t.accessToken));
  }
}
```

Components read signals directly:

```ts
@Component({
  selector: 'app-toolbar',
  template: `
    @if (auth.currentUser(); as u) {
      <span>{{ u.name }} ({{ u.roles.join(', ') }})</span>
      <button (click)="auth.logout()">Log out</button>
    } @else {
      <a routerLink="/login">Log in</a>
    }
  `,
  imports: [RouterLink],
})
export class ToolbarComponent { auth = inject(AuthService); }
```

**Login component** (reactive form, see "Reactive Forms"):

```ts
@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <input formControlName="username" autocomplete="username" />
      <input formControlName="password" type="password" autocomplete="current-password" />
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <button [disabled]="form.invalid || busy()">Log in</button>
    </form>
  `,
})
export class LoginComponent {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  form = inject(NonNullableFormBuilder).group({ username: ['', Validators.required], password: ['', Validators.required] });
  busy = signal(false);
  error = signal<string | null>(null);

  submit() {
    this.busy.set(true);
    this.auth.login(this.form.getRawValue()).subscribe({
      next: () => this.router.navigateByUrl(this.route.snapshot.queryParamMap.get('returnUrl') ?? '/claims'),
      error: () => { this.error.set('Invalid username or password'); this.busy.set(false); },
    });
  }
}
```

Show one generic message for bad credentials; do not tell the attacker whether the username exists.

**Coming from C#:** `AuthService.currentUser` plays the role of `HttpContext.User`, and `hasRole` mirrors `User.IsInRole`. The difference is that here it is only a hint for the UI.

## 4. Token Storage Trade-offs

| Option | XSS exposure | CSRF exposure | Survives reload | Notes |
| --- | --- | --- | --- | --- |
| Memory (service field) | Lowest: only while the page runs | None | No (need silent refresh) | Pair with a refresh token cookie or re-login |
| `sessionStorage` | Readable by any injected script | None | Per tab, until tab closes | Simple; same XSS risk as localStorage |
| `localStorage` | Readable by any injected script | None | Yes, until removed | Most common in tutorials; long-lived theft risk |
| httpOnly cookie + BFF | Not readable by JS | Needs SameSite + anti-forgery token | Yes | Recommended for high-security apps |

**Backend for Frontend (BFF):** a small server (for example ASP.NET Core with YARP, or Duende BFF) handles the OIDC login, keeps tokens server-side, and gives the browser only an httpOnly, `Secure`, `SameSite=Strict` session cookie. Angular calls `/api/...` on the same origin and never sees a token. This removes token theft via XSS (although XSS can still make requests while the page is open).

A pragmatic middle ground used in this section: access token **in memory**, refresh token in `sessionStorage` (or, better, an httpOnly cookie set by the API). On app start, try a refresh to restore the session:

```ts
// app.config.ts
provideAppInitializer(() => {
  const auth = inject(AuthService);
  return firstValueFrom(auth.tryRestore()).catch(() => null);   // not logged in is fine
}),
```

`provideAppInitializer` exists from v19; older code uses the `APP_INITIALIZER` token with a factory. `tryRestore()` is a small method that reads the stored refresh token and calls `refresh()` (or returns `of(null)` if none).

## 5. Decoding the JWT for Roles

A JWT is `header.payload.signature`, each part base64url encoded. The client can **read** the payload but cannot **verify** the signature (that needs the server's key). Use it only for display and UI decisions.

```ts
// core/jwt.ts
export function decodeJwt<T = Record<string, unknown>>(token: string): T {
  const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const json = decodeURIComponent(
    atob(payload).split('').map((c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
  return JSON.parse(json) as T;
}

const ROLE_CLAIM = 'http://schemas.microsoft.com/ws/2008/06/identity/claims/role';

export function userFromToken(token: string): CurrentUser {
  const p = decodeJwt<Record<string, any>>(token);
  const raw = p['role'] ?? p['roles'] ?? p[ROLE_CLAIM] ?? [];
  return {
    id: p['sub'],
    name: p['name'] ?? p['unique_name'] ?? p['sub'],
    roles: (Array.isArray(raw) ? raw : [raw]) as Role[],
    expiresAt: p['exp'] * 1000,                       // exp is in seconds
  };
}
```

Points:

- ASP.NET Core's `JwtSecurityTokenHandler` often writes roles under the long Microsoft claim URI; the newer `JsonWebTokenHandler` or a custom setup may use `role`. Handle both.
- A single role is a string, several are an array.
- The `jwt-decode` npm package does the same in one line if you prefer a dependency.

## 6. The Auth Interceptor and Refresh Flow

Full detail is in "HTTP Interceptors". The essential shape:

```ts
// core/auth.interceptor.ts
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { environment } from '../../environments/environment';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  if (!req.url.startsWith(environment.apiUrl)) return next(req);   // never leak tokens to other hosts
  if (req.url.includes('/api/auth/')) return next(req);            // login/refresh need no bearer

  const withToken = (t: string | null) =>
    t ? req.clone({ setHeaders: { Authorization: `Bearer ${t}` } }) : req;

  return next(withToken(auth.getAccessToken())).pipe(
    catchError((err: HttpErrorResponse) => {
      if (err.status !== 401) return throwError(() => err);
      return auth.refresh().pipe(                                  // retry once
        switchMap(() => next(withToken(auth.getAccessToken()))),
        catchError((e) => { auth.logout('expired'); return throwError(() => e); }),
      );
    }),
  );
};

// app.config.ts
provideHttpClient(withInterceptors([authInterceptor]))
```

If several requests fail with 401 at the same moment, each would call `refresh()`. Share one refresh: keep an in-flight `Observable` in `AuthService` (`refresh$ ??= this.http.post(...).pipe(shareReplay(1), finalize(() => this.refresh$ = null))`). "HTTP Interceptors" shows the complete version.

**401 vs 403:** 401 means "not authenticated or token expired" (refresh or log in). 403 means "authenticated but not allowed" (show an access-denied message; refreshing will not help).

## 7. Guards: `authGuard` and `roleGuard`

Detail is in "Route Guards & Resolvers". Functional guards read the same signals:

```ts
// core/auth.guard.ts
import { CanActivateFn, Router } from '@angular/router';

export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  return auth.isLoggedIn()
    ? true
    : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

export const roleGuard = (...roles: Role[]): CanActivateFn => () => {
  const auth = inject(AuthService);
  return auth.hasRole(...roles) ? true : inject(Router).createUrlTree(['/forbidden']);
};

// app.routes.ts
{ path: 'claims', canActivate: [authGuard], loadChildren: () => import('./features/claims/claims.routes') },
{ path: 'admin', canMatch: [authGuard, roleGuard('Admin')], loadComponent: () => import('./admin/admin.component') },
```

Use `canMatch` for role-only areas so the lazy chunk is not even downloaded for users without the role.

## 8. Role-Based UI

**With control flow** (simplest):

```html
@if (auth.hasRole('ClaimsOfficer', 'Admin')) {
  <button (click)="approve(claim)">Approve</button>
  <button (click)="reject(claim)">Reject</button>
} @else {
  <span class="muted">Read-only</span>
}
```

`hasRole` reads the `roles` computed signal, so the template updates automatically after login, logout or refresh.

**With a structural directive** (preview; built fully in "Custom Directives"):

```html
<button *appHasRole="['ClaimsOfficer', 'Admin']" (click)="approve(claim)">Approve</button>
```

```ts
@Directive({ selector: '[appHasRole]' })
export class HasRoleDirective {
  private tpl = inject(TemplateRef<unknown>);
  private vcr = inject(ViewContainerRef);
  private auth = inject(AuthService);
  appHasRole = input.required<Role[]>();

  constructor() {
    effect(() => {
      this.vcr.clear();
      if (this.auth.hasRole(...this.appHasRole())) this.vcr.createEmbeddedView(this.tpl);
    });
  }
}
```

Use the directive when the same check appears in many templates; use `@if` when it is a one-off or needs an `@else`.

**Disable vs hide:** hide actions the user can never perform (Viewer never approves). Disable, with a tooltip, actions that are temporarily unavailable (claim already settled).

## 9. Logout and Token Expiry

What logout must do:

1. Clear tokens and `currentUser`.
2. Tell the server to revoke the refresh token if it supports it (`POST /api/auth/logout`).
3. Clear cached user data: reset stores (`patchState(store, initialState)` or a `reset()` method; see "State Management"), so the next user does not see the previous user's claims.
4. Navigate to `/login`.

**Proactive expiry handling.** Instead of waiting for a 401, schedule a refresh shortly before `exp`:

```ts
// inside AuthService
private refreshTimer?: ReturnType<typeof setTimeout>;

private scheduleRefresh(expiresAt: number) {
  clearTimeout(this.refreshTimer);
  const delay = Math.max(expiresAt - Date.now() - 60_000, 0);     // one minute early
  this.refreshTimer = setTimeout(() => this.refresh().subscribe({ error: () => this.logout('expired') }), delay);
}
```

Call it from `setSession`. With SSR, guard browser-only APIs (`setTimeout` loops, `sessionStorage`) with `isPlatformBrowser` or `afterNextRender` (see "Server-Side Rendering & Hydration").

**Multiple tabs.** Logging out in one tab should log out the others. Listen to the `storage` event or use a `BroadcastChannel('auth')` and call `logout()` when a "logout" message arrives.

**Idle timeout.** Some insurance and banking apps require auto-logout after N minutes of inactivity. Track `mousemove`/`keydown` with a debounced timer outside the token logic.

## 10. OIDC Libraries

For real identity providers (Microsoft Entra ID, Auth0, Okta, Keycloak, Duende IdentityServer) do not hand-roll login. Use the **Authorization Code flow with PKCE** through a certified library.

| Library | For | Notes |
| --- | --- | --- |
| `angular-auth-oidc-client` | Any OIDC provider | Standalone-friendly `provideAuth({ config })`, silent renew, `authInterceptor()`, guards |
| `@azure/msal-angular` + `@azure/msal-browser` | Microsoft Entra ID (Azure AD), B2C / External ID | `MsalService`, `MsalGuard`, `MsalInterceptor` with a protected-resource map |
| `angular-oauth2-oidc` | Any OIDC provider | Older but widely used |

Sketch with `angular-auth-oidc-client` (check the library docs for the exact config for your version):

```ts
// app.config.ts
provideAuth({
  config: {
    authority: 'https://login.example.com',
    redirectUrl: window.location.origin,
    clientId: 'claims-portal-ng',
    scope: 'openid profile offline_access claims.api',
    responseType: 'code',
    silentRenew: true,
    useRefreshToken: true,
  },
}),

// a component
private oidc = inject(OidcSecurityService);
login() { this.oidc.authorize(); }
ngOnInit() { this.oidc.checkAuth().subscribe(({ isAuthenticated, userData }) => { /* ... */ }); }
```

With MSAL, the `MsalInterceptor` attaches tokens for URLs listed in `protectedResourceMap` (for example `https://localhost:7080/api/` → `['api://claims-api/Claims.ReadWrite']`), and `MsalGuard` protects routes. Roles come from **app roles** assigned in Entra ID and appear in the token's `roles` claim.

Even with OIDC, keep a thin `AuthService` facade that exposes `currentUser`, `isLoggedIn` and `hasRole()` signals, so components do not depend on the library directly.

## 11. Backend Must Enforce Authorization

| Layer | Purpose | Can a user bypass it? |
| --- | --- | --- |
| Hidden button / `*appHasRole` | Clean UI | Yes (DevTools, edit DOM) |
| Route guard | Navigation UX | Yes (change JS, call API directly) |
| Interceptor adds token | Identifies the caller | Not a check at all |
| **API `[Authorize]` / policies** | **Real enforcement** | No (if implemented correctly) |
| Data-level checks in API | Per-record rules (only own claims) | No |

Also: the API must check that a `ClaimsOfficer` cannot approve a claim above their limit or their own claim, which the UI cannot reliably prevent. See "Security in Angular" for XSS, CSP and CSRF.

**Angular vs React:** the shape is the same as the React page "Authentication & Authorization": a context/slice there, a service with signals here; `ProtectedRoute` components there, functional guards here; an Axios/`fetchBaseQuery` wrapper there, a functional interceptor here.

## 12. Practice

**1. `hasAnyRole` vs `hasAllRoles`.** Add `hasAllRoles(...roles)`.

```ts
hasAllRoles(...required: Role[]) { const mine = this.roles(); return required.every((r) => mine.includes(r)); }
```

**2. Return URL.** A user opens `/claims/1002` while logged out. What happens? Answer: `authGuard` returns a `UrlTree` to `/login?returnUrl=%2Fclaims%2F1002`; after login, `LoginComponent` calls `navigateByUrl(returnUrl)`. Validate that `returnUrl` starts with `/` to avoid open redirects.

**3. Expired-session message.** Show "Your session expired, please log in again" on the login page.

```ts
reason = toSignal(inject(ActivatedRoute).queryParamMap.pipe(map((p) => p.get('reason'))));
// template: @if (reason() === 'expired') { <p role="status">Your session expired, please log in again.</p> }
```

**4. 403 handling.** Add to the interceptor: on 403, navigate to `/forbidden` and rethrow.

```ts
if (err.status === 403) { inject(Router).navigate(['/forbidden']); return throwError(() => err); }
```

Note: call `inject(Router)` at the top of the interceptor (in its injection context), not inside the `catchError` callback, which runs later outside it. Store it in a `const router` first.

**5. Role from token.** A token payload has `"http://schemas.microsoft.com/ws/2008/06/identity/claims/role": "Viewer"`. What does `userFromToken` return for roles? Answer: `['Viewer']`, because a single string is wrapped in an array.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- AuthN is who you are; AuthZ is what you may do. Angular only reflects authorization; the API enforces it.
- Keep auth state in a root `AuthService` with signals: `currentUser`, `isLoggedIn`, `roles`, `hasRole()`.
- Prefer access tokens in memory; localStorage is convenient but exposed to XSS; httpOnly cookies with a BFF are the most secure.
- Decode the JWT only for display; the browser cannot verify it. Handle both `role` and the Microsoft role claim URI.
- The interceptor adds the bearer token only for your API's URL and refreshes once on 401 (sharing one refresh call).
- `authGuard` redirects with a `returnUrl`; `roleGuard` with `canMatch` avoids loading chunks for unauthorised users.
- Logout clears tokens, user, cached stores, and other tabs.
- Use a certified OIDC library (angular-auth-oidc-client, MSAL Angular) for real identity providers, with Code + PKCE.

**Cheat sheet**

```ts
readonly currentUser = this._user.asReadonly();
readonly isLoggedIn = computed(() => this._user() !== null);
readonly roles = computed(() => this._user()?.roles ?? []);
hasRole = (...r: Role[]) => r.some((x) => this.roles().includes(x));

login(b) { return this.http.post<TokenResponse>(`${api}/api/auth/login`, b).pipe(tap(t => this.setSession(t))); }
const p = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));   // exp in seconds

export const authInterceptor: HttpInterceptorFn = (req, next) => { /* add Bearer; on 401 refresh + retry once */ };
export const authGuard: CanActivateFn = (_r, s) => inject(AuthService).isLoggedIn() || inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: s.url } });
export const roleGuard = (...roles: Role[]): CanActivateFn => () => inject(AuthService).hasRole(...roles) || inject(Router).createUrlTree(['/forbidden']);

provideHttpClient(withInterceptors([authInterceptor]));
provideAppInitializer(() => firstValueFrom(inject(AuthService).tryRestore()).catch(() => null));
// template: @if (auth.hasRole('ClaimsOfficer')) { <button>Approve</button> }   or   <button *appHasRole="['ClaimsOfficer']">
```

**Checklist**

- [ ] Build `AuthService` with signal-based `currentUser`, `isLoggedIn`, `roles`, `hasRole()`
- [ ] Build the login form and redirect to `returnUrl`
- [ ] Decide on token storage and write down why
- [ ] Decode roles from the JWT, handling both claim names
- [ ] Add the auth interceptor with single-flight refresh on 401
- [ ] Protect routes with `authGuard` and `roleGuard` (`canMatch` for role areas)
- [ ] Show Approve/Reject only for `ClaimsOfficer`/`Admin`
- [ ] Clear stores and tabs on logout; handle expiry proactively
- [ ] Confirm the API rejects approve calls from a `Viewer` token

**Interview questions (short answers)**

1. **Authentication vs authorization?** Authentication verifies identity; authorization decides what that identity may do.
2. **Are route guards security?** No. They improve UX; the API must enforce authorization.
3. **Where should an SPA store tokens?** Memory is safest for access tokens; httpOnly cookies via a BFF are the most secure overall; localStorage is exposed to XSS.
4. **What is a BFF?** A server-side component that handles OIDC and tokens and gives the SPA only a secure session cookie.
5. **Can Angular verify a JWT?** It can decode it but not verify the signature; only the server can.
6. **How does the interceptor handle expired tokens?** On 401 it calls refresh once, retries the request with the new token, and logs out if refresh fails.
7. **How do you prevent multiple simultaneous refresh calls?** Share one in-flight refresh observable with `shareReplay(1)` and reset it when done.
8. **401 vs 403?** 401 is unauthenticated or expired; 403 is authenticated but forbidden.
9. **Why `canMatch` for role-restricted lazy routes?** The route does not match, so its lazy chunk is never downloaded.
10. **How do you show UI by role?** `@if (auth.hasRole(...))` or a structural `*appHasRole` directive driven by signals.
11. **What must logout do?** Clear tokens and user, revoke the refresh token, reset cached data, notify other tabs and navigate to login.
12. **Why use an OIDC library?** Code + PKCE, silent renew, discovery and token validation are easy to get wrong by hand.
13. **What is MSAL Angular for?** Signing in with Microsoft Entra ID and attaching tokens to protected APIs via `MsalInterceptor`.
14. **Why only attach tokens to your API's URL?** To avoid leaking bearer tokens to third-party hosts.
