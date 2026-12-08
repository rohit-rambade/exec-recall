# Routing & Navigation

The Angular Router maps URLs to components in a single-page app. This page builds the Claims Portal route table with `provideRouter`, covers links, route and query parameters (including binding them straight to signal inputs), programmatic navigation, nested layouts, lazy loading, titles, preloading, redirects, scroll restoration and hosting.

## 1. Setting Up the Router

A new project created with `ng new claims-portal-ng --routing` already has `app.routes.ts` and calls `provideRouter` in `app.config.ts`. Everything is configured with **provider functions** plus optional **features** (`withXxx()`), not with an NgModule.

```ts
// src/app/app.config.ts
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';
import {
  provideRouter, withComponentInputBinding, withInMemoryScrolling,
  withPreloading, PreloadAllModules, withRouterConfig,
} from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(
      routes,
      withComponentInputBinding(),                       // route params -> component inputs
      withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }),
      withPreloading(PreloadAllModules),                 // preload lazy routes after start-up
      withRouterConfig({ paramsInheritanceStrategy: 'always' }),  // children see parent params
    ),
    provideHttpClient(withFetch(), withInterceptors([authInterceptor])),
  ],
};
```

```ts
// src/main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { AppComponent } from './app/app.component';
import { appConfig } from './app/app.config';

bootstrapApplication(AppComponent, appConfig).catch((err) => console.error(err));
```

| Feature function | What it enables |
| --- | --- |
| `withComponentInputBinding()` | Path params, query params, route `data` and resolver results bound to component inputs by name |
| `withInMemoryScrolling({...})` | Scroll to top on navigation, restore position on back, `#fragment` scrolling |
| `withPreloading(strategy)` | Load lazy chunks in the background |
| `withRouterConfig({...})` | Options such as `paramsInheritanceStrategy`, `onSameUrlNavigation` |
| `withHashLocation()` | `/#/claims` URLs (no server fallback needed; rarely used today) |
| `withViewTransitions()` | Browser View Transitions API animation between routes (v17+) |
| `withNavigationErrorHandler(fn)` | Central handler for navigation errors (e.g. resolver failures) |
| `withDebugTracing()` | Logs every router event to the console (development only) |

**Older style:** `RouterModule.forRoot(routes, { bindToComponentInputs: true })` inside `AppModule` imports, and `RouterModule.forChild(routes)` in feature modules. You will see it in existing apps; it does the same job.

## 2. The Claims Portal Route Config

A route is an object with a `path` (no leading slash) and something to render: `component`, `loadComponent`, `children`, `loadChildren` or `redirectTo`.

```ts
// src/app/app.routes.ts
import { Routes } from '@angular/router';
import { ShellComponent } from './core/shell.component';
import { LoginComponent } from './core/login.component';
import { DashboardComponent } from './features/dashboard/dashboard.component';
import { NotFoundComponent } from './core/not-found.component';
import { authGuard } from './core/auth.guard';

export const routes: Routes = [
  { path: 'login', component: LoginComponent, title: 'Sign in' },
  {
    path: '',
    component: ShellComponent,                 // layout with header + side nav + <router-outlet>
    canActivate: [authGuard],
    children: [
      { path: '', component: DashboardComponent, title: 'Dashboard' },
      {
        path: 'claims',
        loadChildren: () => import('./features/claims/claims.routes').then((m) => m.CLAIMS_ROUTES),
      },
    ],
  },
  { path: 'home', redirectTo: '', pathMatch: 'full' },
  { path: '**', component: NotFoundComponent, title: 'Not found' },  // wildcard: must be last
];
```

```ts
// src/app/features/claims/claims.routes.ts
import { Routes } from '@angular/router';

export const CLAIMS_ROUTES: Routes = [
  {
    path: '',
    loadComponent: () => import('./claims-list/claims-list.component').then((m) => m.ClaimsListComponent),
    title: 'Claims',
  },
  {
    path: 'new',                               // must come before ':claimId'
    loadComponent: () => import('./new-claim/new-claim.component').then((m) => m.NewClaimComponent),
    title: 'New claim',
  },
  {
    path: ':claimId',
    loadComponent: () => import('./claim-details/claim-details.component').then((m) => m.ClaimDetailsComponent),
    title: 'Claim details',
  },
];
```

**How matching works**

- The router walks the array **top to bottom, first match wins**. Put specific paths (`claims/new`) before parameter paths (`claims/:claimId`), and `**` last.
- `pathMatch: 'prefix'` (default) matches when the URL *starts with* the path; `'full'` requires the whole remaining URL to match. Empty-path redirects need `'full'`, otherwise every URL matches `''`.
- `:claimId` is a **path parameter**; its value is always a string.

```mermaid
flowchart TD
  root["/ (ShellComponent)"] --> dash["'' DashboardComponent"]
  root --> claims["claims (lazy CLAIMS_ROUTES)"]
  claims --> list["'' ClaimsListComponent"]
  claims --> newc["new NewClaimComponent"]
  claims --> det[":claimId ClaimDetailsComponent"]
  login["/login LoginComponent"]
  nf["** NotFoundComponent"]
```

**Angular vs React:** this is the same idea as React Router's `createBrowserRouter([...])` with nested `children` and `lazy`. Angular's config is pure data; React Router also lets you use JSX `<Route>` elements.

## 3. `<router-outlet>`, `routerLink` and `routerLinkActive`

`<router-outlet>` is the placeholder where the matched component is rendered. `RouterLink` builds hrefs and navigates without a full page reload; `RouterLinkActive` adds a CSS class when the link's route is active.

```ts
// src/app/core/shell.component.ts
import { Component, inject } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive } from '@angular/router';
import { AuthService } from './auth.service';

@Component({
  selector: 'app-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <header class="top-bar">
      <a routerLink="/" class="brand">Claims Portal</a>
      <span>{{ auth.userName() }}</span>
    </header>
    <nav class="side-nav">
      <a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Dashboard</a>
      <a routerLink="/claims" routerLinkActive="active" ariaCurrentWhenActive="page">Claims</a>
      @if (auth.hasRole('ClaimsOfficer')) {
        <a [routerLink]="['/claims']" [queryParams]="{ status: 'Pending' }" routerLinkActive="active">Pending queue</a>
      }
      <a routerLink="/claims/new" routerLinkActive="active">New claim</a>
    </nav>
    <main>
      <router-outlet />
    </main>
  `,
})
export class ShellComponent {
  protected readonly auth = inject(AuthService);
}
```

| Syntax | Result |
| --- | --- |
| `routerLink="/claims"` | Absolute link |
| `routerLink="new"` | Relative to the current route (`/claims` + `new`) |
| `[routerLink]="['/claims', claim.claimId]"` | Link parameters array → `/claims/1002` |
| `[routerLink]="['..']"` | Up one level |
| `[queryParams]="{ page: 2 }"` | Adds `?page=2` |
| `fragment="notes"` | Adds `#notes` |
| `routerLinkActive="active"` | Adds `active` class when the URL matches |
| `[routerLinkActiveOptions]="{ exact: true }"` | Only active on an exact match (needed for `/`, which prefixes everything) |
| `ariaCurrentWhenActive="page"` | Sets `aria-current="page"` for screen readers |

Always import `RouterLink` in a standalone component that uses it. Without the import, `routerLink` is just an unknown attribute and the `<a>` has no href (a common bug).

## 4. Route Parameters: Input Binding vs `ActivatedRoute`

**Modern way: component input binding.** With `withComponentInputBinding()`, a parameter named `claimId` is delivered to an input named `claimId`. Combined with signal inputs this is the cleanest option.

```ts
// src/app/features/claims/claim-details/claim-details.component.ts
import { Component, computed, inject, input, numberAttribute } from '@angular/core';
import { rxResource } from '@angular/core/rxjs-interop';
import { ClaimsService } from '../claims.service';
import { StatusBadgeComponent } from '../../../shared/status-badge.component';
import { InrPipe } from '../../../shared/inr.pipe';

@Component({
  selector: 'app-claim-details',
  imports: [StatusBadgeComponent, InrPipe],
  template: `
    @if (claim.isLoading()) { <p>Loading claim {{ claimId() }}...</p> }
    @if (claim.error()) { <p class="error">Could not load claim.</p> }
    @if (claim.value(); as c) {
      <h1>Claim {{ c.claimId }} <app-status-badge [status]="c.status" /></h1>
      <p>{{ c.patientName }} - {{ c.hospitalName }} - {{ c.amount | inr }}</p>
    }
  `,
})
export class ClaimDetailsComponent {
  private readonly claims = inject(ClaimsService);

  // '1002' from the URL is converted to 1002 by the transform
  readonly claimId = input.required<number, unknown>({ transform: numberAttribute });

  // re-fetches automatically when claimId changes (/claims/1002 -> /claims/1003 reuses the component)
  readonly claim = rxResource({
    params: () => ({ id: this.claimId() }),
    stream: ({ params }) => this.claims.getClaim(params.id),
  });
}
```

`rxResource` option names changed across versions (`request`/`loader` in v19, `params`/`stream` from v20); check the version you use. See the Signals page.

**Classic way: `ActivatedRoute`.** Still common and needed when you want the whole snapshot, or in services.

```ts
import { ActivatedRoute } from '@angular/router';
import { map, switchMap } from 'rxjs';
import { toSignal } from '@angular/core/rxjs-interop';

export class ClaimDetailsComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly claims = inject(ClaimsService);

  // Observable: emits again when the param changes while the component stays alive
  readonly claim = toSignal(
    this.route.paramMap.pipe(
      map((p) => Number(p.get('claimId'))),
      switchMap((id) => this.claims.getClaim(id)),     // cancels the previous request
    ),
  );

  // Snapshot: a one-time read. Goes stale if the router reuses the component.
  readonly initialId = Number(this.route.snapshot.paramMap.get('claimId'));
}
```

| Approach | Pros | Cons |
| --- | --- | --- |
| Input binding + `input()` | Simple, testable (set the input in tests), reacts to changes, works with signals | Requires `withComponentInputBinding()`; name collisions between path/query/data |
| `route.paramMap` observable | Always correct on param change; full control | More code, RxJS required |
| `route.snapshot` | One line | Stale when navigating `/claims/1002` → `/claims/1003` (same component instance is reused) |

Input binding precedence when names clash: route `data`/resolver results, then path params, then query params (later sources override earlier). Keep names distinct to avoid surprises. By default only the route's own params are bound; to see parent params in a child use `paramsInheritanceStrategy: 'always'`.

**Coming from C#:** like ASP.NET Core model binding where `{claimId}` in the route template binds to an action parameter named `claimId`.

## 5. Query Parameters for Filters and Pagination

Filters, sorting and paging belong in the **query string** so the list can be bookmarked, shared and survives refresh. `/claims?status=Pending&page=2&pageSize=10`.

```ts
// src/app/features/claims/claims-list/claims-list.component.ts (routing parts)
import { Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ClaimStatus } from '../claim.model';

@Component({
  selector: 'app-claims-list',
  imports: [RouterLink],
  template: `
    <select [value]="status() ?? ''" (change)="setStatus($any($event.target).value)">
      <option value="">All</option>
      <option>Pending</option><option>Approved</option><option>Rejected</option><option>Settled</option>
    </select>

    <!-- keep current filters, only change page -->
    <a [routerLink]="[]" [queryParams]="{ page: pageNo() + 1 }" queryParamsHandling="merge">Next</a>
  `,
})
export class ClaimsListComponent {
  private readonly router = inject(Router);

  // bound from ?status=...&page=... (undefined when absent)
  readonly status = input<ClaimStatus | undefined>();
  readonly page = input<string | undefined>();
  readonly pageNo = computed(() => Number(this.page() ?? 1));

  setStatus(status: string) {
    this.router.navigate([], {
      queryParams: { status: status || null, page: 1 },  // null removes the key
      queryParamsHandling: 'merge',                      // keep pageSize, sortBy...
      replaceUrl: true,                                  // do not add a history entry per filter change
    });
  }
}
```

| `queryParamsHandling` | Behaviour |
| --- | --- |
| `''` (default) | Replace query params with the new ones |
| `'merge'` | Merge new params into the current ones (`null` deletes a key) |
| `'preserve'` | Keep current params, ignore new ones |

Without input binding, read them with `route.queryParamMap` (observable) or `route.snapshot.queryParamMap`.

## 6. Programmatic Navigation

Inject `Router` and call `navigate` (link-parameter array, can be relative) or `navigateByUrl` (a full URL string or `UrlTree`, always absolute). Both return `Promise<boolean>`.

```ts
export class NewClaimComponent {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly claims = inject(ClaimsService);

  save(request: CreateClaimRequest) {
    this.claims.createClaim(request).subscribe((created) => {
      this.router.navigate(['/claims', created.claimId]);              // /claims/1008
    });
  }

  cancel() {
    this.router.navigate(['..'], { relativeTo: this.route });          // back to /claims
  }
}

// Elsewhere
router.navigateByUrl('/login?returnUrl=%2Fclaims');
router.navigateByUrl(router.createUrlTree(['/claims'], { queryParams: { status: 'Pending' } }));
router.navigate(['/claims', 1002], { state: { from: 'dashboard' } });   // history state, read via router.getCurrentNavigation()?.extras.state
```

| Option | Meaning |
| --- | --- |
| `relativeTo: route` | Resolve relative commands (`'..'`, `'new'`) against a route |
| `queryParams`, `fragment` | Build the query string and `#hash` |
| `queryParamsHandling` | `'merge'` / `'preserve'` |
| `replaceUrl: true` | Replace the current history entry |
| `skipLocationChange: true` | Navigate without changing the address bar |
| `state: {...}` | Pass non-URL data in history state |

Use `Location` (`inject(Location).back()`) for a "Back" button that follows browser history.

**Angular vs React:** `router.navigate([...])` is React Router's `useNavigate()`; `routerLink` is `<Link>`; `routerLinkActive` is `<NavLink>`.

## 7. Nested Routes, Layouts and Child Outlets

A parent route with `children` renders its component, and that component contains its own `<router-outlet>` for the child. This is how the Claims Portal keeps a header and side nav around every authenticated page while `/login` has no chrome.

```mermaid
flowchart TD
  app["AppComponent: router-outlet"] --> shell["ShellComponent: header, nav, router-outlet"]
  app --> login["LoginComponent (no layout)"]
  shell --> dash["DashboardComponent"]
  shell --> details["ClaimDetailsComponent: tabs + router-outlet"]
  details --> overview["ClaimOverviewComponent"]
  details --> docs["ClaimDocumentsComponent"]
```

Child tabs under a claim:

```ts
{
  path: ':claimId',
  loadComponent: () => import('./claim-details/claim-details.component').then((m) => m.ClaimDetailsComponent),
  children: [
    { path: '', redirectTo: 'overview', pathMatch: 'full' },
    { path: 'overview', loadComponent: () => import('./claim-overview.component').then((m) => m.ClaimOverviewComponent) },
    { path: 'documents', loadComponent: () => import('./claim-documents.component').then((m) => m.ClaimDocumentsComponent) },
  ],
},
```

```html
<!-- inside ClaimDetailsComponent template -->
<nav class="tabs">
  <a routerLink="overview" routerLinkActive="active">Overview</a>
  <a routerLink="documents" routerLinkActive="active">Documents</a>
</nav>
<router-outlet />
```

**Componentless parent routes** group children to share a guard, resolver or `data` without adding a component: `{ path: 'admin', canActivateChild: [roleGuard(['Admin'])], children: [...] }`.

**Named (secondary) outlets** such as `<router-outlet name="panel" />` with `{ path: 'help', outlet: 'panel', component: HelpComponent }` give URLs like `/claims(panel:help)`. They exist but are rarely needed; a dialog service is usually simpler.

## 8. Lazy Loading

Lazy loading splits a route's code into a separate JavaScript chunk that is downloaded only when the route is first visited. With standalone components there are two forms:

```ts
// One component
{ path: 'reports', loadComponent: () => import('./features/reports/reports.component').then((m) => m.ReportsComponent) }

// A whole route array (feature area)
{ path: 'claims', loadChildren: () => import('./features/claims/claims.routes').then((m) => m.CLAIMS_ROUTES) }

// With a default export the .then() can be dropped
// claims.routes.ts: export default [ ... ] satisfies Routes;
{ path: 'claims', loadChildren: () => import('./features/claims/claims.routes') }
```

- Never import a lazily loaded component statically anywhere else, or the bundler pulls it back into the main bundle.
- Route-level `providers: [ClaimsStore]` create an **environment injector** for that route subtree, so a feature-scoped service lives only with the lazy feature (see Services & Dependency Injection).
- `ng build` output lists lazy chunk files separately, which is the quickest way to check it worked.

**Older style:** `loadChildren: () => import('./claims/claims.module').then(m => m.ClaimsModule)` with a `ClaimsRoutingModule`.

**Angular vs React:** `loadComponent` is the equivalent of `React.lazy(() => import(...))` plus `<Suspense>`, or React Router's `lazy` route property. For lazy loading *inside* a template, Angular has `@defer` (see Dynamic Components & Deferrable Views).

## 9. Route Data, Titles and `TitleStrategy`

**Static data:** `data` carries arbitrary values (breadcrumb labels, required roles) that guards and components read.

```ts
{ path: 'claims/:claimId/approve', component: ApproveClaimComponent,
  data: { breadcrumb: 'Approve', roles: ['ClaimsOfficer', 'Admin'] } }

// read it
readonly breadcrumb = input<string>();                         // via input binding
inject(ActivatedRoute).snapshot.data['roles'];                 // or the snapshot
```

**Titles:** the `title` property sets `document.title` after navigation. It can be a string or a `ResolveFn<string>`.

```ts
import { ResolveFn } from '@angular/router';

const claimTitle: ResolveFn<string> = (route) => `Claim ${route.paramMap.get('claimId')}`;

{ path: ':claimId', loadComponent: ..., title: claimTitle }
```

**Custom `TitleStrategy`** adds a suffix to every title in one place:

```ts
// src/app/core/claims-title.strategy.ts
import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

@Injectable()
export class ClaimsTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const pageTitle = this.buildTitle(snapshot);      // deepest route's title
    this.title.setTitle(pageTitle ? `${pageTitle} | Claims Portal` : 'Claims Portal');
  }
}

// app.config.ts
providers: [{ provide: TitleStrategy, useClass: ClaimsTitleStrategy }]
```

Titles matter for accessibility: screen readers announce the new title, and it is the only cue that the "page" changed.

## 10. Preloading Strategies

Preloading downloads lazy chunks in the background after the app is stable, so the first click on Claims is instant.

| Strategy | Behaviour |
| --- | --- |
| `NoPreloading` (default) | Load chunks only on navigation |
| `PreloadAllModules` | Preload every lazy route (name is historical; works for `loadComponent` too) |
| Custom `PreloadingStrategy` | Your rule, e.g. only routes with `data: { preload: true }` |
| `ngx-quicklink` (third-party) | Preload routes whose links are visible on screen |

```ts
import { Injectable } from '@angular/core';
import { PreloadingStrategy, Route } from '@angular/router';
import { Observable, of, timer, switchMap } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class FlaggedPreloading implements PreloadingStrategy {
  preload(route: Route, load: () => Observable<unknown>): Observable<unknown> {
    return route.data?.['preload'] ? timer(2000).pipe(switchMap(() => load())) : of(null);
  }
}

// provideRouter(routes, withPreloading(FlaggedPreloading))
// { path: 'claims', loadChildren: ..., data: { preload: true } }
```

Routes protected by `canMatch` guards are not preloaded until the guard allows them, which is one reason to prefer `canMatch` for role-restricted areas (see Route Guards & Resolvers).

## 11. Redirects

```ts
{ path: '', redirectTo: 'dashboard', pathMatch: 'full' },        // empty path
{ path: 'claim/:id', redirectTo: 'claims/:id' },                 // keep params when renaming URLs
{ path: 'old-claims', redirectTo: '/claims?status=Pending' },    // absolute (leading slash)
```

From **v18** `redirectTo` can also be a function, which can use `inject()` and the route's params and query params:

```ts
{
  path: 'my-queue',
  redirectTo: ({ queryParams }) => {
    const auth = inject(AuthService);
    return auth.hasRole('ClaimsOfficer') ? '/claims?status=Pending' : '/claims';
  },
},
```

Keep redirect chains short and avoid redirect loops (`a` → `b` → `a`); the router has limits on how redirects are re-applied, and long chains are hard to debug. For conditional redirects that depend on auth state, a guard returning a `UrlTree` is often clearer (see Route Guards & Resolvers).

## 12. Scroll Restoration

By default the router keeps the scroll position when navigating, which feels wrong when you open a claim from the bottom of a long list. `withInMemoryScrolling` fixes this:

```ts
withInMemoryScrolling({
  scrollPositionRestoration: 'enabled',  // top on new navigation, previous position on back/forward
  anchorScrolling: 'enabled',            // /claims/1002#notes scrolls to id="notes"
})
```

`'top'` always scrolls to the top. For a fixed header, set `ViewportScroller.setOffset([0, 64])`. If the content loads asynchronously, the restored position may be applied before the list is tall enough; in that case listen for `Scroll` router events and restore after data arrives.

## 13. Hosting: Fallback to `index.html`

The router uses the HTML5 History API (`/claims/1002`, no `#`). If the user refreshes on `/claims/1002`, the **server** receives that path. A static host has no such file, so it must be configured to return `index.html` for unknown paths and let Angular route on the client.

| Host | Fallback config |
| --- | --- |
| `ng serve` | Built in |
| Nginx | `location / { try_files $uri $uri/ /index.html; }` |
| IIS | URL Rewrite rule to `/index.html` for non-file requests (in `web.config`) |
| Azure Static Web Apps | `staticwebapp.config.json`: `"navigationFallback": { "rewrite": "/index.html" }` |
| ASP.NET Core hosting the SPA | `app.MapFallbackToFile("index.html");` |
| Netlify | `_redirects`: `/*  /index.html  200` |

Also set `<base href="/">` in `index.html` (or `ng build --base-href /portal/` when the app lives in a sub-path). Exclude `/api` from the fallback so API 404s stay real 404s. With SSR the server renders the route itself (see Server-Side Rendering & Hydration).

## 14. Practice

**1. Add a `/claims/:claimId/edit` route that lazy loads `EditClaimComponent` and receives `claimId` as a number input.**

```ts
{ path: ':claimId/edit', title: 'Edit claim',
  loadComponent: () => import('./edit-claim/edit-claim.component').then((m) => m.EditClaimComponent) }

// edit-claim.component.ts
readonly claimId = input.required<number, unknown>({ transform: numberAttribute });
```

Place it before `:claimId` or after; both work because `:claimId/edit` has two segments, but keeping specific routes first is a good habit.

**2. Make the "Claims" nav link active for `/claims` and all sub-routes, but "Dashboard" only on `/`.**

```html
<a routerLink="/" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">Dashboard</a>
<a routerLink="/claims" routerLinkActive="active">Claims</a>
```

**3. Add a page-size selector that keeps the status filter but resets to page 1.**

```ts
setPageSize(size: number) {
  this.router.navigate([], { queryParams: { pageSize: size, page: 1 }, queryParamsHandling: 'merge' });
}
```

**4. Show "Claim 1002 | Claims Portal" as the browser title on the details page.**

Use a title resolver `(route) => \`Claim ${route.paramMap.get('claimId')}\`` and the `ClaimsTitleStrategy` from section 9.

**5. Configure Nginx to serve the built app from `dist/claims-portal-ng/browser` with deep links working.**

```text
server {
  root /var/www/claims-portal-ng/browser;
  location /api/ { proxy_pass https://localhost:7080; }
  location / { try_files $uri $uri/ /index.html; }
}
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Configure routing with `provideRouter(routes, ...features)` in `app.config.ts`; `RouterModule.forRoot` is the older NgModule style.
- Routes match top to bottom, first match wins; specific paths before `:param`, `**` last, `pathMatch: 'full'` on empty-path redirects.
- Import `RouterOutlet`, `RouterLink`, `RouterLinkActive` in every standalone component that uses them.
- `withComponentInputBinding()` binds path params, query params, `data` and resolver results to inputs with the same name; use `input()` with `numberAttribute` for numeric IDs.
- `route.snapshot` is stale when the same component is reused for a new param; use input binding or `paramMap`.
- Keep filters and paging in query params; use `queryParamsHandling: 'merge'` to change one without losing the rest.
- `navigate` takes commands and can be relative; `navigateByUrl` takes an absolute URL or `UrlTree`.
- Lazy load with `loadComponent` and `loadChildren`; never import lazy code statically.
- Titles via the `title` property and a custom `TitleStrategy`; preload with `withPreloading`.
- Production hosts need an `index.html` fallback for deep links.

**Cheat sheet**

```ts
provideRouter(routes, withComponentInputBinding(), withPreloading(PreloadAllModules),
  withInMemoryScrolling({ scrollPositionRestoration: 'enabled', anchorScrolling: 'enabled' }));

const routes: Routes = [
  { path: 'login', component: LoginComponent, title: 'Sign in' },
  { path: '', component: ShellComponent, canActivate: [authGuard], children: [
    { path: '', component: DashboardComponent, title: 'Dashboard' },
    { path: 'claims', loadChildren: () => import('./features/claims/claims.routes').then(m => m.CLAIMS_ROUTES) },
  ]},
  { path: '**', component: NotFoundComponent },
];

// template: <router-outlet /> <a routerLink="/claims" routerLinkActive="active">Claims</a>
// <a [routerLink]="['/claims', c.claimId]">{{ c.claimId }}</a>
// <a [routerLink]="[]" [queryParams]="{ page: 2 }" queryParamsHandling="merge">2</a>

readonly claimId = input.required<number, unknown>({ transform: numberAttribute });  // :claimId
readonly status = input<string>();                                                   // ?status=
inject(ActivatedRoute).paramMap.pipe(map(p => p.get('claimId')));

const router = inject(Router);
router.navigate(['/claims', id]);
router.navigate(['..'], { relativeTo: route });
router.navigate([], { queryParams: { page: 1 }, queryParamsHandling: 'merge', replaceUrl: true });
router.navigateByUrl('/login?returnUrl=%2Fclaims');
```

**Checklist**

- [ ] Configure `provideRouter` with input binding, scrolling and preloading features
- [ ] Build the Claims Portal route table with a shell layout and a wildcard route
- [ ] Use `routerLink`, `routerLinkActive` and exact matching for the root link
- [ ] Read `:claimId` as a numeric signal input
- [ ] Read the same param with `ActivatedRoute.paramMap` and explain when the snapshot is stale
- [ ] Drive filters and paging from query params with `queryParamsHandling: 'merge'`
- [ ] Navigate programmatically after saving a claim
- [ ] Lazy load the claims feature with `loadChildren` and confirm a separate chunk in the build output
- [ ] Add a custom `TitleStrategy`
- [ ] Configure an `index.html` fallback on your host

**Interview questions (short answers)**

1. **How do you configure routing in a standalone app?** `provideRouter(routes, ...features)` in the application config passed to `bootstrapApplication`.
2. **What does `<router-outlet>` do?** Marks where the component for the matched route is rendered; nested routes need nested outlets.
3. **Why does route order matter?** The router uses the first matching route, so specific paths go before parameter paths and `**` goes last.
4. **What is `pathMatch: 'full'`?** It requires the whole remaining URL to match; needed for empty-path redirects.
5. **How do you read a route parameter?** Via component input binding (`withComponentInputBinding()` plus an input named like the param) or `ActivatedRoute.paramMap`.
6. **Why can `route.snapshot` be wrong?** When navigating between two URLs that use the same component, the instance is reused and the snapshot is not updated.
7. **`navigate` vs `navigateByUrl`?** `navigate` takes a commands array and supports `relativeTo`; `navigateByUrl` takes a full URL string or `UrlTree`.
8. **What does `queryParamsHandling: 'merge'` do?** Merges new query params into existing ones instead of replacing them.
9. **`loadComponent` vs `loadChildren`?** `loadComponent` lazy loads one standalone component; `loadChildren` lazy loads a route array (or a legacy NgModule).
10. **What does `routerLinkActive` do?** Adds CSS classes to an element when its link's route is active; use `exact: true` for `/`.
11. **What is a preloading strategy?** A rule for downloading lazy chunks in the background after start-up, e.g. `PreloadAllModules` or a custom flag-based one.
12. **How do you set page titles?** With the route `title` property (string or resolver) and optionally a custom `TitleStrategy`.
13. **How do you restore scroll position?** `withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })`.
14. **Why does refresh give 404 in production?** The server does not know client routes; configure it to return `index.html` for unknown non-API paths.
15. **Angular vs React Router?** Same concepts: route config objects, outlets (`<Outlet>`), links (`<Link>`/`<NavLink>`), `useNavigate` (`Router.navigate`), lazy routes (`lazy`/`loadComponent`).
