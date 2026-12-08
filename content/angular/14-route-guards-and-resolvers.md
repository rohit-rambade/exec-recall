# Route Guards & Resolvers

Guards decide whether a navigation may happen; resolvers fetch data before a route activates. This page writes the Claims Portal's functional `authGuard`, a `roleGuard` factory, an unsaved-changes guard and a claim resolver, then covers redirects with `UrlTree`/`RedirectCommand`, error handling, legacy class-based guards and why the backend must still enforce every rule.

## 1. Where Guards and Resolvers Run

During a navigation the router matches routes, runs guards, runs resolvers, and only then activates components. Any guard can cancel or redirect the navigation.

```mermaid
flowchart LR
  url["URL change"] --> match["Match routes (canMatch)"]
  match --> deact["canDeactivate (leaving component)"]
  deact --> act["canActivateChild / canActivate"]
  act --> res["Resolvers"]
  res --> render["Activate components"]
  act -- "false / UrlTree" --> stop["Cancel or redirect"]
```

| Guard type | Question it answers | Typical use |
| --- | --- | --- |
| `CanMatchFn` | Should this route config even be considered? | Role-based areas, feature flags, choosing between two routes with the same path; lazy code is not downloaded if it fails |
| `CanActivateFn` | May the user enter this route? | Login required |
| `CanActivateChildFn` | May the user enter any child of this route? | One guard on a parent protecting all children |
| `CanDeactivateFn<T>` | May the user leave the current component? | Unsaved form changes |
| `ResolveFn<T>` | (Not a guard) What data should be ready first? | Prefetch a claim |

**Return values** (for all guards): `true` continue, `false` cancel, a `UrlTree` redirect, a `RedirectCommand` redirect with options (v18+), or an `Observable`/`Promise` of any of these. Observables are subscribed and the **first** emitted value is used.

**Coming from C#:** guards are like ASP.NET Core authorization filters / `[Authorize]` attributes on controllers, but they run in the browser and only control the UI.

## 2. Functional Guards with `inject()`

Since v15 guards are plain functions. They run in an **injection context**, so `inject()` works inside them. Class-based guards are deprecated in favour of functions (section 9).

```ts
// src/app/core/auth.service.ts (parts used by the guards)
import { Injectable, computed, signal } from '@angular/core';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
interface CurrentUser { name: string; roles: Role[]; }

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly user = signal<CurrentUser | null>(null);
  readonly isLoggedIn = computed(() => this.user() !== null);
  readonly userName = computed(() => this.user()?.name ?? '');

  hasRole(...roles: Role[]): boolean {
    const u = this.user();
    return !!u && u.roles.some((r) => roles.includes(r));
  }
  // login(), logout(), token handling: see Authentication & Authorization
}
```

## 3. `authGuard` with a `returnUrl`

```ts
// src/app/core/auth.guard.ts
import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

export const authGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  if (auth.isLoggedIn()) return true;

  // redirect: /login?returnUrl=%2Fclaims%2F1002
  return router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};
```

```ts
// app.routes.ts
{ path: '', component: ShellComponent, canActivate: [authGuard], children: [ ... ] }
```

After a successful login, send the user back, but only to a **relative** URL to avoid open-redirect attacks:

```ts
// src/app/core/login.component.ts (submit handler)
onLoggedIn() {
  const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  const safe = returnUrl && returnUrl.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/';
  this.router.navigateByUrl(safe);
}
```

**Why return a `UrlTree` rather than call `router.navigate()` and return `false`?** Returning a `UrlTree` lets the router cancel the current navigation and start the redirect as one operation, with correct priority when several guards redirect. Calling `navigate` inside a guard can race with the ongoing navigation.

If the auth state is loaded asynchronously (for example checking a refresh token on startup), return an observable:

```ts
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.ensureSession().pipe(            // Observable<boolean>, completes after the check
    map((ok) => ok || router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } })),
  );
};
```

## 4. A `roleGuard` Factory

Guards are functions, so a function that **returns** a guard gives you parameters. Only `ClaimsOfficer` and `Admin` may open the approve screen.

```ts
// src/app/core/role.guard.ts
import { inject } from '@angular/core';
import { CanActivateFn, CanMatchFn, Router } from '@angular/router';
import { AuthService, Role } from './auth.service';

export function roleGuard(allowed: Role[]): CanActivateFn & CanMatchFn {
  return () => {
    const auth = inject(AuthService);
    const router = inject(Router);
    if (!auth.isLoggedIn()) return router.createUrlTree(['/login']);
    return auth.hasRole(...allowed) || router.createUrlTree(['/forbidden']);
  };
}
```

```ts
// claims.routes.ts
{
  path: ':claimId/approve',
  canActivate: [roleGuard(['ClaimsOfficer', 'Admin'])],
  loadComponent: () => import('./approve-claim/approve-claim.component').then((m) => m.ApproveClaimComponent),
  title: 'Approve claim',
},
```

The parameter-free signature `() => ...` is fine because route and state are optional arguments. An alternative is to read the roles from route data: `canActivate: [roleGuard]` with `data: { roles: [...] }` and `route.data['roles']` inside the guard. The factory is more type-safe.

**`canMatch` for whole areas.** For an admin section, `canMatch` is better than `canActivate`: if it fails, the router treats the route as non-existent, keeps matching (usually landing on `**`), and does **not** download the lazy chunk.

```ts
{
  path: 'admin',
  canMatch: [roleGuard(['Admin'])],
  loadChildren: () => import('./features/admin/admin.routes'),
},
```

Two routes with the same path and different `canMatch` guards let you show different components per role, for example an officer dashboard and a viewer dashboard both at `''`.

**`canActivateChild`** protects every child with one declaration:

```ts
export const officerChildGuard: CanActivateChildFn = (childRoute) =>
  inject(AuthService).hasRole('ClaimsOfficer', 'Admin');

{ path: 'review', canActivateChild: [officerChildGuard], children: [ /* queue, approve, reject */ ] }
```

## 5. `canDeactivate` for Unsaved New Claim Changes

`CanDeactivateFn<T>` receives the component instance being left, so the guard can ask the component whether it is dirty.

```ts
// src/app/core/unsaved-changes.guard.ts
import { CanDeactivateFn } from '@angular/router';

export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
}

export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component) =>
  component.hasUnsavedChanges()
    ? confirm('You have unsaved changes on this claim. Leave without saving?')
    : true;
```

```ts
// new-claim.component.ts
export class NewClaimComponent implements HasUnsavedChanges {
  private readonly fb = inject(NonNullableFormBuilder);
  private saved = false;
  readonly form = this.fb.group({ policyId: 0, hospitalId: 0, claimDate: '', amount: 0 });

  hasUnsavedChanges() {
    return this.form.dirty && !this.saved;
  }
  // after a successful save: this.saved = true; then navigate
}

// claims.routes.ts
{ path: 'new', loadComponent: ..., canDeactivate: [unsavedChangesGuard] }
```

- `confirm()` is synchronous and ugly; a nicer version opens a Material dialog and returns `dialogRef.afterClosed()` as `Observable<boolean>`.
- `canDeactivate` covers in-app navigation only. For closing the tab or refreshing, also handle the browser event: `@HostListener('window:beforeunload', ['$event'])` and call `event.preventDefault()` when dirty.
- Set the "saved" flag **before** navigating after a successful save, or the guard will prompt.

## 6. `UrlTree` and `RedirectCommand`

`router.createUrlTree(...)` or `router.parseUrl('/login')` give a `UrlTree`, which the router treats as "cancel and redirect".

From **Angular 18**, guards (and resolvers) can return a `RedirectCommand`, which wraps a `UrlTree` with `NavigationBehaviorOptions` such as `skipLocationChange` or `replaceUrl`. A handy use is showing a "forbidden" page while keeping the original URL in the address bar:

```ts
import { RedirectCommand } from '@angular/router';

export const officerGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  if (auth.hasRole('ClaimsOfficer', 'Admin')) return true;
  return new RedirectCommand(router.parseUrl('/forbidden'), { skipLocationChange: true });
};
```

If you are on Angular 17 or earlier, return a `UrlTree` and accept the default options. Check the version-specific API docs if unsure.

## 7. Resolvers: Prefetching a Claim

A resolver runs after guards pass and before the component is created. The navigation waits until it completes; its value is placed in route `data` under the key you choose.

```ts
// src/app/features/claims/claim.resolver.ts
import { inject } from '@angular/core';
import { ResolveFn, Router, RedirectCommand } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { ClaimsService } from './claims.service';
import { Claim } from './claim.model';

export const claimResolver: ResolveFn<Claim> = (route) => {
  const claims = inject(ClaimsService);
  const router = inject(Router);
  const id = Number(route.paramMap.get('claimId'));

  return claims.getClaim(id).pipe(
    catchError((err: HttpErrorResponse) => {
      const target = err.status === 404 ? '/not-found' : '/error';
      return of(new RedirectCommand(router.parseUrl(target)));   // v18+: resolvers may redirect
    }),
  );
};
```

```ts
// claims.routes.ts
{
  path: ':claimId',
  resolve: { claim: claimResolver },
  loadComponent: () => import('./claim-details/claim-details.component').then((m) => m.ClaimDetailsComponent),
}
```

```ts
// claim-details.component.ts: with withComponentInputBinding() the resolved value arrives as an input
export class ClaimDetailsComponent {
  readonly claim = input.required<Claim>();          // key 'claim' in resolve
}

// without input binding
readonly claim = toSignal(inject(ActivatedRoute).data.pipe(map((d) => d['claim'] as Claim)));
```

**Resolver error handling options**

| Approach | Effect |
| --- | --- |
| Let the error propagate | Navigation fails with `NavigationError`; the user stays on the old page with no feedback unless you handle it |
| `catchError` → `RedirectCommand` (v18+) | Redirect to a not-found or error page |
| `catchError` → `EMPTY` | Completing without a value **cancels** the navigation |
| `catchError` → `of(null)` | Navigation continues; the component must handle `null` |
| `withNavigationErrorHandler(fn)` in `provideRouter` | One central place to log errors and redirect |

**Re-running resolvers.** By default resolvers run when path params change (`/claims/1002` → `/claims/1003`). Use `runGuardsAndResolvers: 'paramsOrQueryParamsChange'` or `'always'` on the route if query params should also trigger a reload.

## 8. Resolvers vs Loading in the Component

| | Resolver | Load in the component (`httpResource`, `rxResource`, `toSignal`) |
| --- | --- | --- |
| When data loads | Before the route activates | After the component renders |
| What the user sees | Old page stays until data arrives (feels frozen on slow APIs) | New page immediately with a skeleton/spinner |
| Component code | Simpler: data is always present (`input.required`) | Must render loading and error states |
| Errors | Handle in resolver or router error handler | Handle locally next to the UI |
| Good for | Small, fast, required data; redirect on 404 before rendering; SSR | Most screens, lists, slow data, partial rendering |

Modern Angular leans towards **loading in the component** with signals (`httpResource` or `rxResource`, see HttpClient & Calling REST APIs and Signals), using resolvers when "no data, no page" is truly the rule. If you use resolvers, show a global progress bar by listening to router events (`NavigationStart` → show, `NavigationEnd`/`NavigationCancel`/`NavigationError` → hide) so the app does not look stuck.

**Angular vs React:** resolvers are similar to React Router's `loader` functions; component-level loading is like `useQuery`/RTK Query hooks.

## 9. Legacy Class-Based Guards

Before v15 guards were injectable classes implementing `CanActivate`, `CanDeactivate<T>`, `Resolve<T>` and so on. These interfaces are deprecated; you will still meet them in older code.

```ts
// Older style (deprecated)
@Injectable({ providedIn: 'root' })
export class AuthGuard implements CanActivate {
  constructor(private auth: AuthService, private router: Router) {}

  canActivate(route: ActivatedRouteSnapshot, state: RouterStateSnapshot): boolean | UrlTree {
    return this.auth.isLoggedIn() || this.router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
  }
}

// { path: 'claims', canActivate: [AuthGuard] }
```

To use an existing class guard in a functional route config during a migration:

```ts
import { mapToCanActivate } from '@angular/router';
{ path: 'claims', canActivate: mapToCanActivate([AuthGuard]) }
// or inline: canActivate: [() => inject(AuthGuard).canActivate(...)]
```

| Class style | Functional style |
| --- | --- |
| `implements CanActivate` | `CanActivateFn` |
| `implements CanLoad` (removed in favour of `canMatch`) | `CanMatchFn` |
| `implements Resolve<T>` | `ResolveFn<T>` |
| Constructor injection | `inject()` inside the function |
| Parameters via route `data` | Factory functions (`roleGuard([...])`) |

## 10. The Backend Must Still Enforce Authorization

Guards run in the user's browser. Anyone can open DevTools, change a signal, edit the JavaScript, or call `POST /api/claims/1002/approve` directly with curl. Guards are **UX**: they hide screens the user cannot use and give friendly redirects. **Security** lives in the API:

```csharp
// Claims API (ASP.NET Core): the real check
[Authorize(Roles = "ClaimsOfficer,Admin")]
[HttpPost("{id}/approve")]
public async Task<IActionResult> Approve(int id, ApproveClaimRequest request) { ... }
```

- Always handle `401` and `403` from the API even on guarded routes (token expired, role removed); see HTTP Interceptors.
- Do not ship secrets or hidden data in lazy chunks behind a `canMatch` guard; the chunk URL can still be downloaded directly.
- Roles read from a JWT in the browser are for display only; the server validates the token signature.

## 11. Practice

**1. Write `guestGuard` so a logged-in user visiting `/login` is sent to the dashboard.**

```ts
export const guestGuard: CanActivateFn = () =>
  inject(AuthService).isLoggedIn() ? inject(Router).createUrlTree(['/']) : true;
// { path: 'login', component: LoginComponent, canActivate: [guestGuard] }
```

**2. Protect `/claims/:claimId/reject` with the same roles as approve.**

```ts
{ path: ':claimId/reject', canActivate: [roleGuard(['ClaimsOfficer', 'Admin'])], loadComponent: ... }
```

**3. Make `unsavedChangesGuard` use a dialog service that returns `Observable<boolean>`.**

```ts
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (c) =>
  !c.hasUnsavedChanges() || inject(ConfirmDialogService).ask('Discard unsaved changes?');
```

**4. Add a `hospitalsResolver` for the New Claim page and receive the list as an input.**

```ts
export const hospitalsResolver: ResolveFn<Hospital[]> = () => inject(ClaimsService).getHospitals();
// route: resolve: { hospitals: hospitalsResolver }
// component: readonly hospitals = input.required<Hospital[]>();
```

**5. Write a feature-flag `canMatch` guard that hides `/reports` unless `environment.features.reports` is true.**

```ts
export const reportsEnabled: CanMatchFn = () => environment.features.reports;
// { path: 'reports', canMatch: [reportsEnabled], loadComponent: ... }
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Guards are functions (`CanActivateFn`, `CanMatchFn`, `CanActivateChildFn`, `CanDeactivateFn<T>`) using `inject()`; class guards are deprecated.
- Return `true`, `false`, a `UrlTree`, a `RedirectCommand` (v18+), or an Observable/Promise of these; redirect by returning, not by calling `navigate`.
- Pass the attempted URL as `returnUrl` and validate it is a relative path before navigating back.
- Use factory functions for parameterised guards (`roleGuard(['ClaimsOfficer','Admin'])`).
- `canMatch` hides a route entirely and prevents its lazy chunk from loading; `canActivate` runs after matching.
- `canDeactivate` gets the component instance; pair it with `beforeunload` for tab close.
- Resolvers delay activation until data is ready; handle errors with `catchError` (redirect, `EMPTY`, or `null`).
- Prefer loading data in the component with signals for most screens; use resolvers for small required data.
- Guards are UX, not security; the API must enforce `[Authorize]` and roles.

**Cheat sheet**

```ts
export const authGuard: CanActivateFn = (_r, state) =>
  inject(AuthService).isLoggedIn() ||
  inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

export const roleGuard = (roles: Role[]): CanActivateFn & CanMatchFn => () =>
  inject(AuthService).hasRole(...roles) || inject(Router).createUrlTree(['/forbidden']);

export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (c) =>
  !c.hasUnsavedChanges() || confirm('Leave without saving?');

export const claimResolver: ResolveFn<Claim> = (route) => {
  const router = inject(Router);                 // capture before any async callback
  return inject(ClaimsService).getClaim(Number(route.paramMap.get('claimId'))).pipe(
    catchError(() => of(new RedirectCommand(router.parseUrl('/not-found')))));
};

const routes: Routes = [
  { path: '', canActivate: [authGuard], component: ShellComponent, children: [
    { path: 'claims/new', canDeactivate: [unsavedChangesGuard], loadComponent: ... },
    { path: 'claims/:claimId', resolve: { claim: claimResolver }, loadComponent: ... },
    { path: 'claims/:claimId/approve', canActivate: [roleGuard(['ClaimsOfficer', 'Admin'])], loadComponent: ... },
    { path: 'admin', canMatch: [roleGuard(['Admin'])], loadChildren: () => import('./admin/admin.routes') },
  ]},
];
// inject() only works synchronously in the guard/resolver body, never inside pipe callbacks.
```

**Checklist**

- [ ] Write a functional `authGuard` that redirects to `/login` with `returnUrl`
- [ ] Validate `returnUrl` after login to avoid open redirects
- [ ] Write a `roleGuard` factory and protect the approve route
- [ ] Use `canMatch` for an admin-only lazy area and confirm the chunk is not downloaded
- [ ] Add `canDeactivate` to the New Claim form plus a `beforeunload` handler
- [ ] Write a `claimResolver` that redirects on 404
- [ ] Receive resolved data via component input binding
- [ ] Explain when to choose a resolver vs `httpResource` in the component
- [ ] Convert one legacy class-based guard to a function
- [ ] Confirm the API rejects an approve call from a `Viewer` token

**Interview questions (short answers)**

1. **What is a route guard?** A function the router runs during navigation to allow, cancel or redirect it.
2. **List the guard types.** `canMatch`, `canActivate`, `canActivateChild`, `canDeactivate`; resolvers are related but load data.
3. **Why functional guards over class guards?** Less boilerplate, composable, easy to parameterise with factories; class guard interfaces are deprecated.
4. **How can a guard use services?** Call `inject()` in the guard body, which runs in an injection context.
5. **How do you redirect from a guard?** Return a `UrlTree` (`router.createUrlTree`/`parseUrl`) or, in v18+, a `RedirectCommand`.
6. **`canMatch` vs `canActivate`?** `canMatch` decides whether the route is matched at all (and stops lazy loading); `canActivate` runs after a match.
7. **How do you pass parameters to a guard?** Write a factory that returns a guard function, or read `route.data`.
8. **What does `canDeactivate` receive?** The component instance, current route, current state and next state.
9. **Does `canDeactivate` stop tab close?** No; handle `window:beforeunload` too.
10. **What is a resolver?** A function that fetches data before activation; its result goes into route data (and inputs with input binding).
11. **What happens if a resolver errors?** The navigation fails with `NavigationError` unless you catch it and redirect, cancel or return a fallback.
12. **Resolver or load in the component?** Resolver for small, required data or redirect-before-render; component loading for responsive UIs with loading states.
13. **What does returning an Observable from a guard do?** The router subscribes and uses the first emitted value.
14. **What is `RedirectCommand`?** A v18+ return type that redirects with navigation options like `skipLocationChange`.
15. **Are guards a security feature?** No; they are client-side UX. The server must authorise every request.
