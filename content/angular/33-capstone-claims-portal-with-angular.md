# Capstone: Claims Portal with Angular

An end-to-end build of the Claims Portal that ties the section together: Angular 20/21 with standalone components, zoneless change detection, Angular Material, lazy routes with guards, JWT auth with token refresh, an NgRx SignalStore with optimistic updates, URL-synced tables, role-based actions, a validated form, a deferred dashboard chart, tests and deployment against the .NET Claims API from the Web API section.

## 1. Features and Screens

| Screen | Route | Who | What it does |
| --- | --- | --- | --- |
| Login | `/login` | Everyone | Email + password, `POST /api/auth/login`, returns to the page you came from |
| Dashboard | `/` | Signed in | Totals by status (total 605000, pending 135000 with the sample data), deferred chart |
| Claims list | `/claims` | Signed in | `MatTable` with status/hospital filters, sorting and paging, all in the URL |
| Claim details | `/claims/:id` | Signed in | Full claim; Approve (with amount) / Reject for `ClaimsOfficer` and `Admin` |
| New claim | `/claims/new` | `ClaimsOfficer`, `Admin` | Typed reactive form, async policy check, server errors mapped to fields |
| Forbidden / Not found | `/forbidden`, `**` | Everyone | Friendly pages with a link home |

## 2. Architecture

```mermaid
flowchart LR
    subgraph Browser["Browser: claims-portal-ng (Angular 20/21)"]
        UI["Standalone components<br/>ClaimsList, ClaimDetails, NewClaim"]
        RT["Router<br/>lazy routes, guards, resolver"]
        ST["ClaimsStore<br/>NgRx SignalStore"]
        SV["ClaimsService / AuthService"]
        HC["HttpClient<br/>authInterceptor, errorInterceptor"]
        UI --> RT
        UI -- "signals" --> ST
        ST --> SV
        SV --> HC
    end
    HC -- "HTTPS JSON + Bearer JWT" --> API[".NET Claims API<br/>ASP.NET Core, ProblemDetails"]
    API -- "EF Core" --> DB[("SQL Server<br/>Claims, Policies, Hospitals")]
```

State ownership: the current page of claims lives in the route-scoped `ClaimsStore`; user and roles in `AuthService` signals; filters, sort and page in the URL; dashboard data in an `httpResource`; form values in reactive forms; toasts in a `ToastService` (MatSnackBar).

## 3. Final Folder Tree

```text
claims-portal-ng/
├── e2e/approve-claim.spec.ts
├── public/staticwebapp.config.json
├── src/
│   ├── environments/environment.ts, environment.development.ts
│   ├── app/
│   │   ├── core/        auth.service.ts, auth.interceptor.ts, auth.guard.ts (authGuard + roleGuard),
│   │   │                error.interceptor.ts, problem-details.ts, toast.service.ts
│   │   ├── layout/      shell.component.ts, forbidden.component.ts, not-found.component.ts
│   │   ├── features/
│   │   │   ├── auth/login.component.ts
│   │   │   ├── dashboard/dashboard.component.ts, status-chart.component.ts
│   │   │   └── claims/  claim.model.ts, claims.service.ts, claims.store.ts (+ .spec.ts),
│   │   │                claims.routes.ts, claim.resolver.ts,
│   │   │                claims-list/, claim-details/, new-claim/
│   │   ├── shared/      status-badge.component.ts, inr.pipe.ts
│   │   ├── app.config.ts, app.routes.ts, app.ts
│   ├── main.ts
│   └── styles.scss
├── angular.json, playwright.config.ts, package.json
```

## 4. Milestone 1: Project, Material, Zoneless

```bash
ng new claims-portal-ng --style=scss --routing --ssr=false
cd claims-portal-ng
ng add @angular/material            # theme, typography, fonts
npm install @ngrx/signals @ngrx/operators
ng generate environments
ng add angular-eslint
npm install -D @playwright/test && npx playwright install chromium
```

```ts
// src/environments/environment.development.ts
export const environment = { production: false, apiUrl: 'https://localhost:7080' };
```

**Zoneless:** new v21 projects are zoneless by default (hedge). On v20, add `provideZonelessChangeDetection()` (Milestone 2) and remove `"zone.js"` from `polyfills` in `angular.json` for both build and test targets. Because every piece of state below is a signal (or goes through the async pipe / Material's own change detection), nothing relies on Zone.js.

**Material or Tailwind?** This build uses Angular Material for components (table, paginator, sort, form fields, snack bar). If the team also wants Tailwind utilities, Tailwind v4 does not process `.scss` files; add a separate `src/tailwind.css` with `@import "tailwindcss";` to the `styles` array and keep Material theming in `styles.scss` (Styling & Theming).

## 5. Milestone 2: `app.config.ts` and Routes

```ts
// src/app/app.config.ts
import {
  ApplicationConfig, LOCALE_ID, provideBrowserGlobalErrorListeners, provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter, withComponentInputBinding, withInMemoryScrolling, withViewTransitions } from '@angular/router';
import { provideHttpClient, withFetch, withInterceptors } from '@angular/common/http';
import { registerLocaleData } from '@angular/common';
import localeEnIn from '@angular/common/locales/en-IN';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { errorInterceptor } from './core/error.interceptor';

registerLocaleData(localeEnIn);

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),           // v20+: report uncaught errors to ErrorHandler
    provideZonelessChangeDetection(),               // stable in v20; default in new v21 apps
    provideRouter(
      routes,
      withComponentInputBinding(),                  // route params, query params, resolved data -> input()
      withInMemoryScrolling({ scrollPositionRestoration: 'top' }),
      withViewTransitions(),
    ),
    provideHttpClient(
      withFetch(),
      withInterceptors([authInterceptor, errorInterceptor]),   // order matters: auth runs first
    ),
    { provide: LOCALE_ID, useValue: 'en-IN' },
    { provide: MAT_FORM_FIELD_DEFAULT_OPTIONS, useValue: { appearance: 'outline' } },
  ],
};
```

Older Material versions also need `provideAnimationsAsync()`; recent versions no longer depend on `@angular/animations` (check your version).

```ts
// src/app/app.routes.ts
import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { ShellComponent } from './layout/shell.component';

export const routes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    loadComponent: () => import('./features/auth/login.component').then(m => m.LoginComponent),
  },
  {
    path: '',
    component: ShellComponent,
    canActivate: [authGuard],
    canActivateChild: [authGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        title: 'Dashboard',
        loadComponent: () => import('./features/dashboard/dashboard.component').then(m => m.DashboardComponent),
      },
      {
        path: 'claims',
        loadChildren: () => import('./features/claims/claims.routes').then(m => m.CLAIMS_ROUTES),
      },
      // { path: 'forbidden', loadComponent: ... } same shape
    ],
  },
  {
    path: '**',
    title: 'Not found',
    loadComponent: () => import('./layout/not-found.component').then(m => m.NotFoundComponent),
  },
];
```

```ts
// src/app/features/claims/claims.routes.ts
import { Routes } from '@angular/router';
import { roleGuard } from '../../core/auth.guard';
import { ClaimsStore } from './claims.store';
import { claimResolver } from './claim.resolver';

export const CLAIMS_ROUTES: Routes = [
  {
    path: '',
    providers: [ClaimsStore],                       // one store instance for the claims feature
    children: [
      {
        path: '',
        title: 'Claims',
        loadComponent: () => import('./claims-list/claims-list.component').then(m => m.ClaimsListComponent),
      },
      {
        path: 'new',                                // before ':id' so 'new' is not read as an id
        title: 'New claim',
        canActivate: [roleGuard(['Admin', 'ClaimsOfficer'])],
        loadComponent: () => import('./new-claim/new-claim.component').then(m => m.NewClaimComponent),
      },
      {
        path: ':id',
        title: 'Claim details',
        resolve: { claim: claimResolver },
        loadComponent: () => import('./claim-details/claim-details.component').then(m => m.ClaimDetailsComponent),
      },
    ],
  },
];
```

Every screen is a lazy chunk, and the store lives in the route's environment injector, so it is created when the user first opens a claims route and shared by list, details and new claim.

## 6. Milestone 3: AuthService, Login and Refreshing Interceptor

```ts
// src/app/core/auth.service.ts
import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, finalize, map, shareReplay, tap } from 'rxjs';
import { environment } from '../../environments/environment';

export type Role = 'Admin' | 'ClaimsOfficer' | 'Viewer';
export interface CurrentUser { name: string; email: string; roles: Role[]; }
interface TokenResponse { accessToken: string; refreshToken: string; expiresIn: number; }

const STORAGE_KEY = 'claims.tokens';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly tokens = signal<TokenResponse | null>(
    JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null'));
  private refresh$: Observable<string> | null = null;

  readonly accessToken = computed(() => this.tokens()?.accessToken ?? null);
  readonly currentUser = computed<CurrentUser | null>(() => {
    const t = this.accessToken();
    return t ? decodeUser(t) : null;
  });
  readonly isLoggedIn = computed(() => this.currentUser() !== null);
  readonly roles = computed(() => this.currentUser()?.roles ?? []);

  hasRole(...roles: Role[]): boolean {
    return roles.some(r => this.roles().includes(r));
  }

  login(email: string, password: string): Observable<void> {
    return this.http.post<TokenResponse>(`${environment.apiUrl}/api/auth/login`, { email, password })
      .pipe(tap(t => this.setTokens(t)), map(() => undefined));
  }

  /** One shared refresh request, however many calls failed with 401 at the same time. */
  refresh(): Observable<string> {
    this.refresh$ ??= this.http
      .post<TokenResponse>(`${environment.apiUrl}/api/auth/refresh`,     // adjust to your API's refresh route
        { refreshToken: this.tokens()?.refreshToken })
      .pipe(
        tap(t => this.setTokens(t)),
        map(t => t.accessToken),
        finalize(() => (this.refresh$ = null)),
        shareReplay(1),
      );
    return this.refresh$;
  }

  canRefresh(): boolean { return !!this.tokens()?.refreshToken; }

  logout(): void {
    this.setTokens(null);
    this.router.navigate(['/login']);
  }

  private setTokens(t: TokenResponse | null): void {
    this.tokens.set(t);
    if (t) sessionStorage.setItem(STORAGE_KEY, JSON.stringify(t));
    else sessionStorage.removeItem(STORAGE_KEY);
  }
}

function decodeUser(jwt: string): CurrentUser | null {
  try {
    const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.exp * 1000 < Date.now()) return null;        // treat expired as logged out (refresh still possible)
    const roleClaim = payload.role ?? payload['http://schemas.microsoft.com/ws/2008/06/identity/claims/role'] ?? [];
    return { name: payload.name, email: payload.email, roles: [].concat(roleClaim) };
  } catch {
    return null;
  }
}
```

Token storage trade-offs (memory vs `sessionStorage` vs an HttpOnly refresh cookie) are discussed in Authentication & Authorization and Security in Angular; `sessionStorage` keeps this build simple.

```ts
// src/app/core/auth.interceptor.ts
import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, switchMap, throwError } from 'rxjs';
import { environment } from '../../environments/environment';
import { AuthService } from './auth.service';

const withBearer = (req: HttpRequest<unknown>, token: string | null) =>
  token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const isApi = req.url.startsWith(environment.apiUrl);
  const isAuthCall = req.url.includes('/api/auth/');
  if (!isApi || isAuthCall) return next(req);                 // never send tokens to other hosts

  return next(withBearer(req, auth.accessToken())).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse && err.status === 401 && auth.canRefresh()) {
        return auth.refresh().pipe(
          switchMap(token => next(withBearer(req, token))),   // retry once with the new token
          catchError(refreshErr => {
            auth.logout();
            return throwError(() => refreshErr);
          }),
        );
      }
      return throwError(() => err);
    }),
  );
};
```

```ts
// src/app/core/auth.guard.ts
import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService, Role } from './auth.service';

export const authGuard: CanActivateFn = (_route, state) =>
  inject(AuthService).isLoggedIn()
    || inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });

export const roleGuard = (roles: Role[]): CanActivateFn => () =>
  inject(AuthService).hasRole(...roles) || inject(Router).createUrlTree(['/forbidden']);
```

The login page is a small reactive form; the interesting part is the return URL, bound from `?returnUrl=` by `withComponentInputBinding`:

```ts
// src/app/features/auth/login.component.ts (logic only)
export class LoginComponent {
  readonly returnUrl = input<string>();
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly error = signal<string | null>(null);
  protected readonly form = inject(NonNullableFormBuilder).group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', Validators.required],
  });

  submit(): void {
    const { email, password } = this.form.getRawValue();
    this.auth.login(email, password).subscribe({
      next: () => this.router.navigateByUrl(this.returnUrl() ?? '/'),
      error: () => this.error.set('Email or password is incorrect.'),
    });
  }
}
```

## 7. Milestone 4: Models and `ClaimsService`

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
  status?: ClaimStatus; hospitalId?: number; page: number; pageSize: number;
  sortBy?: string; sortDir?: 'asc' | 'desc';
}
```

```ts
// src/app/features/claims/claims.service.ts
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Claim, ClaimsQuery, CreateClaimRequest, Hospital, PagedResult } from './claim.model';

@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.apiUrl}/api`;

  getClaims(query: ClaimsQuery): Observable<PagedResult<Claim>> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params = params.set(key, value as string | number);
    }
    return this.http.get<PagedResult<Claim>>(`${this.base}/claims`, { params });
  }
  getClaim(id: number) { return this.http.get<Claim>(`${this.base}/claims/${id}`); }
  createClaim(body: CreateClaimRequest) { return this.http.post<Claim>(`${this.base}/claims`, body); }
  approveClaim(id: number, approvedAmount: number) {
    return this.http.post<Claim>(`${this.base}/claims/${id}/approve`, { approvedAmount });
  }
  rejectClaim(id: number) { return this.http.post<Claim>(`${this.base}/claims/${id}/reject`, {}); }
  getHospitals() { return this.http.get<Hospital[]>(`${this.base}/hospitals`); }
}
```

```ts
// src/app/core/problem-details.ts
import { HttpErrorResponse } from '@angular/common/http';

export interface ProblemDetails {
  type?: string; title?: string; status?: number; detail?: string;
  errors?: Record<string, string[]>;               // ValidationProblemDetails
}

export function problemMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    if (err.status === 0) return 'Cannot reach the server. Check your connection.';
    const p = err.error as ProblemDetails | null;
    return p?.detail ?? p?.title ?? `Request failed (${err.status}).`;
  }
  return 'Something went wrong.';
}
```

## 8. Milestone 5: `ClaimsStore` with SignalStore

```ts
// src/app/features/claims/claims.store.ts
import { computed, inject } from '@angular/core';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { firstValueFrom, pipe, switchMap, tap } from 'rxjs';
import { ToastService } from '../../core/toast.service';
import { problemMessage } from '../../core/problem-details';
import { Claim, ClaimsQuery } from './claim.model';
import { ClaimsService } from './claims.service';

interface ClaimsState {
  claims: Claim[];
  totalCount: number;
  query: ClaimsQuery;
  loading: boolean;
  error: string | null;
  busyIds: number[];                                 // claims with an approve/reject in flight
}

const initialState: ClaimsState = {
  claims: [], totalCount: 0, query: { page: 1, pageSize: 10 },
  loading: false, error: null, busyIds: [],
};

export const ClaimsStore = signalStore(
  withState(initialState),

  withComputed(({ claims, totalCount, query }) => ({
    isEmpty: computed(() => claims().length === 0),
    totalPages: computed(() => Math.max(1, Math.ceil(totalCount() / query().pageSize))),
    pageAmount: computed(() => claims().reduce((sum, c) => sum + c.amount, 0)),
  })),

  withMethods((store, api = inject(ClaimsService), toast = inject(ToastService)) => {
    const replace = (id: number, fn: (c: Claim) => Claim) =>
      patchState(store, s => ({ claims: s.claims.map(c => (c.claimId === id ? fn(c) : c)) }));
    const setBusy = (id: number, busy: boolean) =>
      patchState(store, s => ({ busyIds: busy ? [...s.busyIds, id] : s.busyIds.filter(x => x !== id) }));

    /** Optimistic update: patch now, confirm with the server, roll back that one claim on failure. */
    async function decide(id: number, optimistic: Partial<Claim>, call: () => Promise<Claim>, label: string) {
      const original = store.claims().find(c => c.claimId === id);
      setBusy(id, true);
      replace(id, c => ({ ...c, ...optimistic }));
      try {
        const updated = await call();
        replace(id, () => updated);
        toast.success(`Claim ${id} ${label}.`);
        return updated;
      } catch (err) {
        if (original) replace(id, () => original);
        toast.error(problemMessage(err));
        return null;
      } finally {
        setBusy(id, false);
      }
    }

    return {
      /** Accepts a value or a signal; with a signal it reloads whenever the query changes. */
      loadClaims: rxMethod<ClaimsQuery>(
        pipe(
          tap(query => patchState(store, { query, loading: true, error: null })),
          switchMap(query =>                                   // cancels the previous request
            api.getClaims(query).pipe(
              tapResponse({
                next: page => patchState(store, { claims: page.items, totalCount: page.totalCount, loading: false }),
                error: err => patchState(store, { loading: false, error: problemMessage(err) }),
              }),
            ),
          ),
        ),
      ),

      reload(): void {
        this.loadClaims({ ...store.query() });
      },

      approve(id: number, approvedAmount: number): Promise<Claim | null> {
        return decide(id, { status: 'Approved', approvedAmount },
          () => firstValueFrom(api.approveClaim(id, approvedAmount)), 'approved');
      },

      reject(id: number): Promise<Claim | null> {
        return decide(id, { status: 'Rejected', approvedAmount: 0 },
          () => firstValueFrom(api.rejectClaim(id)), 'rejected');
      },
    };
  }),
);
```

Notes:

- `tapResponse` comes from `@ngrx/operators` (older NgRx versions exported it from `@ngrx/component-store`).
- `rxMethod` called in a component's injection context with a signal stops tracking when that component is destroyed.
- Rolling back only the affected claim (not the whole array) keeps concurrent approvals of different claims correct.
- The store is not `providedIn: 'root'`; it is provided on the claims route (Milestone 2). See State Management for `withEntities`, `withHooks` and custom features.

**Angular vs React:** this is the counterpart of the React capstone's RTK Query `claimsApi` with `onQueryStarted` + `updateQueryData` (React section, RTK Query). RTK Query gives caching by argument and tag invalidation for free; the SignalStore gives you explicit, readable state you shape yourself.

## 9. Milestone 6: Claims List with MatTable, Sort and Paginator Synced to the URL

```ts
// src/app/features/claims/claims-list/claims-list.component.ts
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Params, Router, RouterLink } from '@angular/router';
import { MatTableModule } from '@angular/material/table';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
// + MatSelectModule, MatFormFieldModule, MatProgressBarModule, MatButtonModule from their entry points
import { AuthService } from '../../../core/auth.service';
import { StatusBadgeComponent } from '../../../shared/status-badge.component';
import { InrPipe } from '../../../shared/inr.pipe';
import { ClaimsService } from '../claims.service';
import { ClaimsStore } from '../claims.store';
import { ClaimStatus, ClaimsQuery } from '../claim.model';

@Component({
  selector: 'app-claims-list',
  imports: [
    DatePipe, RouterLink, MatTableModule, MatSortModule, MatPaginatorModule, MatSelectModule,
    MatFormFieldModule, MatProgressBarModule, MatButtonModule, StatusBadgeComponent, InrPipe,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './claims-list.component.html',
})
export class ClaimsListComponent {
  protected readonly store = inject(ClaimsStore);
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  protected readonly statuses: ClaimStatus[] = ['Pending', 'Approved', 'Rejected', 'Settled'];
  protected readonly columns = ['claimId', 'patientName', 'hospitalName', 'claimDate', 'amount', 'status'];
  protected readonly hospitals = toSignal(inject(ClaimsService).getHospitals(), { initialValue: [] });

  /** The URL is the source of truth for filters, sort and paging. */
  private readonly params = toSignal(this.route.queryParamMap, { requireSync: true });
  protected readonly query = computed<ClaimsQuery>(() => {
    const p = this.params();
    return {
      status: (p.get('status') as ClaimStatus | null) ?? undefined,
      hospitalId: p.has('hospitalId') ? Number(p.get('hospitalId')) : undefined,
      page: Number(p.get('page') ?? 1),
      pageSize: Number(p.get('pageSize') ?? 10),
      sortBy: p.get('sortBy') ?? 'claimDate',
      sortDir: (p.get('sortDir') as 'asc' | 'desc' | null) ?? 'desc',
    };
  });

  constructor() {
    this.store.loadClaims(this.query);            // reloads on every query change, cancels stale requests
  }

  protected updateQuery(patch: Params): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: patch, queryParamsHandling: 'merge' });
  }

  protected onSort(sort: Sort): void {
    this.updateQuery({ sortBy: sort.direction ? sort.active : null, sortDir: sort.direction || null, page: 1 });
  }

  protected onPage(e: PageEvent): void {
    this.updateQuery({ page: e.pageIndex + 1, pageSize: e.pageSize });
  }
}
```

```html
<!-- claims-list.component.html -->
<header class="toolbar">
  <h1>Claims</h1>
  @if (auth.hasRole('Admin', 'ClaimsOfficer')) {
    <a mat-flat-button routerLink="new">New claim</a>
  }
</header>

<section class="filters" aria-label="Filters">
  <mat-form-field>
    <mat-label>Status</mat-label>
    <mat-select [value]="query().status ?? ''"
                (selectionChange)="updateQuery({ status: $event.value || null, page: 1 })">
      <mat-option value="">All</mat-option>
      @for (s of statuses; track s) { <mat-option [value]="s">{{ s }}</mat-option> }
    </mat-select>
  </mat-form-field>

  <mat-form-field>
    <mat-label>Hospital</mat-label>
    <mat-select [value]="query().hospitalId ?? ''"
                (selectionChange)="updateQuery({ hospitalId: $event.value || null, page: 1 })">
      <mat-option value="">All</mat-option>
      @for (h of hospitals(); track h.hospitalId) {
        <mat-option [value]="h.hospitalId">{{ h.hospitalName }}</mat-option>
      }
    </mat-select>
  </mat-form-field>
</section>

@if (store.loading()) { <mat-progress-bar mode="indeterminate" /> }

@if (store.error(); as error) {
  <div role="alert" class="error">
    {{ error }} <button mat-button (click)="store.reload()">Retry</button>
  </div>
}

<table mat-table [dataSource]="store.claims()" matSort
       [matSortActive]="query().sortBy ?? ''" [matSortDirection]="query().sortDir ?? ''"
       (matSortChange)="onSort($event)">

  <ng-container matColumnDef="claimId">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Claim</th>
    <td mat-cell *matCellDef="let c"><a [routerLink]="[c.claimId]">{{ c.claimId }}</a></td>
  </ng-container>

  <ng-container matColumnDef="patientName">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Patient</th>
    <td mat-cell *matCellDef="let c">{{ c.patientName }} <small>{{ c.policyNo }}</small></td>
  </ng-container>

  <!-- hospitalName column: same shape, no sort header -->

  <ng-container matColumnDef="claimDate">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Date</th>
    <td mat-cell *matCellDef="let c">{{ c.claimDate | date: 'mediumDate' }}</td>
  </ng-container>

  <ng-container matColumnDef="amount">
    <th mat-header-cell *matHeaderCellDef mat-sort-header arrowPosition="before" class="num">Amount</th>
    <td mat-cell *matCellDef="let c" class="num">{{ c.amount | inr }}</td>
  </ng-container>

  <ng-container matColumnDef="status">
    <th mat-header-cell *matHeaderCellDef mat-sort-header>Status</th>
    <td mat-cell *matCellDef="let c"><app-status-badge [status]="c.status" /></td>
  </ng-container>

  <tr mat-header-row *matHeaderRowDef="columns"></tr>
  <tr mat-row *matRowDef="let row; columns: columns"></tr>
  <tr class="mat-mdc-row" *matNoDataRow>
    <td class="mat-mdc-cell" [attr.colspan]="columns.length">No claims match these filters.</td>
  </tr>
</table>

<mat-paginator [length]="store.totalCount()" [pageIndex]="query().page - 1"
               [pageSize]="query().pageSize" [pageSizeOptions]="[5, 10, 25]"
               (page)="onPage($event)" aria-label="Claims pages" />
```

Sorting and paging are **server-side**: `MatSort` and `MatPaginator` only emit events, which become query params, which change `query()`, which the store's `rxMethod` turns into a request. Back/forward and shared links restore the exact view. The `*matHeaderCellDef`-style microsyntax is Material's own table API and stays even in control-flow-only code.

## 10. Milestone 7: Claim Details with Role-Based Approve/Reject

```ts
// src/app/features/claims/claim.resolver.ts
export const claimResolver: ResolveFn<Claim> = route => {
  const router = inject(Router);
  return inject(ClaimsService).getClaim(Number(route.paramMap.get('id'))).pipe(
    catchError(() => of(new RedirectCommand(router.parseUrl('/not-found')))),   // v18+
  );
};
```

```ts
// src/app/features/claims/claim-details/claim-details.component.ts
@Component({
  selector: 'app-claim-details',
  imports: [DatePipe, RouterLink, MatButtonModule, MatFormFieldModule, MatInputModule, StatusBadgeComponent, InrPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let c = current();
    <a routerLink="..">Back to claims</a>
    <h1>Claim {{ c.claimId }} <app-status-badge [status]="c.status" /></h1>
    <dl>
      <dt>Policy</dt><dd>{{ c.policyNo }}</dd>
      <dt>Patient</dt><dd>{{ c.patientName }}</dd>
      <dt>Hospital</dt><dd>{{ c.hospitalName }}, {{ c.claimDate | date: 'longDate' }}</dd>
      <dt>Amount</dt><dd>{{ c.amount | inr }}</dd>
      <dt>Approved</dt><dd>{{ c.approvedAmount === null ? '-' : (c.approvedAmount | inr) }}</dd>
    </dl>

    @if (canDecide()) {
      <section aria-label="Decision" class="decision">
        <mat-form-field>
          <mat-label>Approved amount</mat-label>
          <input matInput type="number" min="1" [max]="c.amount"
                 [value]="approvedAmount()" (input)="approvedAmount.set($any($event.target).valueAsNumber)" />
          @if (amountError(); as msg) { <mat-error>{{ msg }}</mat-error> }
        </mat-form-field>
        <button mat-flat-button (click)="approve()" [disabled]="busy() || !!amountError()">Approve</button>
        <button mat-stroked-button (click)="reject()" [disabled]="busy()">Reject</button>
      </section>
    }
  `,
})
export class ClaimDetailsComponent {
  readonly claim = input.required<Claim>();                     // resolved data, via withComponentInputBinding
  private readonly store = inject(ClaimsStore);
  private readonly auth = inject(AuthService);

  protected readonly current = linkedSignal(() => this.claim());          // local copy, resets on navigation
  protected readonly approvedAmount = linkedSignal(() => this.claim().amount);
  protected readonly busy = computed(() => this.store.busyIds().includes(this.current().claimId));
  protected readonly canDecide = computed(() =>
    this.current().status === 'Pending' && this.auth.hasRole('Admin', 'ClaimsOfficer'));
  protected readonly amountError = computed(() => {
    const v = this.approvedAmount();
    if (!v || v <= 0) return 'Enter an amount greater than 0';
    return v > this.current().amount ? 'Cannot exceed the claimed amount' : null;
  });

  async approve(): Promise<void> {
    const before = this.current();
    const amount = this.approvedAmount();
    this.current.set({ ...before, status: 'Approved', approvedAmount: amount });   // optimistic
    this.current.set((await this.store.approve(before.claimId, amount)) ?? before);
  }

  async reject(): Promise<void> {
    const before = this.current();
    this.current.set({ ...before, status: 'Rejected', approvedAmount: 0 });
    this.current.set((await this.store.reject(before.claimId)) ?? before);
  }
}
```

The buttons are hidden for `Viewer`, but the **API must still enforce** the `ClaimsOfficer`/`Admin` policy; UI checks are convenience, not security (Authentication & Authorization).

## 11. Milestone 8: New Claim Form with Async Validator and ProblemDetails Mapping

```ts
// src/app/features/claims/new-claim/new-claim.component.ts
const notInFuture: ValidatorFn = c =>
  c.value && new Date(c.value) > new Date() ? { future: true } : null;

/** Assumes a policy lookup endpoint (GET /api/policies/{id}); drop it if your API has none. */
function policyExists(http: HttpClient): AsyncValidatorFn {
  return control => timer(400).pipe(                         // debounce: timer restarts on each value
    switchMap(() => http.get(`${environment.apiUrl}/api/policies/${control.value}`)),
    map(() => null),
    catchError(() => of({ policyNotFound: true })),
  );
}

@Component({
  selector: 'app-new-claim',
  imports: [ReactiveFormsModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './new-claim.component.html',
})
export class NewClaimComponent {
  private readonly api = inject(ClaimsService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);
  protected readonly hospitals = toSignal(this.api.getHospitals(), { initialValue: [] });
  protected readonly saving = signal(false);
  protected readonly formError = signal<string | null>(null);

  protected readonly form = inject(NonNullableFormBuilder).group({
    policyId: [0, { validators: [Validators.required, Validators.min(1)],
                    asyncValidators: [policyExists(inject(HttpClient))], updateOn: 'blur' }],
    hospitalId: [0, [Validators.required, Validators.min(1)]],
    claimDate: ['', [Validators.required, notInFuture]],
    amount: [0, [Validators.required, Validators.min(1), Validators.max(10_000_000)]],
  });

  submit(): void {
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.saving.set(true);
    this.formError.set(null);
    this.api.createClaim(this.form.getRawValue()).subscribe({
      next: claim => {
        this.toast.success(`Claim ${claim.claimId} created.`);
        this.form.markAsPristine();
        this.router.navigate(['/claims', claim.claimId]);
      },
      error: (err: unknown) => {
        this.saving.set(false);
        this.applyServerErrors(err);
      },
    });
  }

  /** Maps ValidationProblemDetails { errors: { Amount: ['...'] } } onto form controls. */
  private applyServerErrors(err: unknown): void {
    const problem = err instanceof HttpErrorResponse ? (err.error as ProblemDetails | null) : null;
    if (err instanceof HttpErrorResponse && err.status === 400 && problem?.errors) {
      for (const [key, messages] of Object.entries(problem.errors)) {
        const name = key.charAt(0).toLowerCase() + key.slice(1);          // Amount -> amount
        const control = this.form.get(name);
        if (control) { control.setErrors({ server: messages[0] }); control.markAsTouched(); }
        else this.formError.set(messages[0]);
      }
    } else {
      this.formError.set(problemMessage(err));
    }
  }
}
```

In the template, show `Checking policy...` while `form.controls.policyId.pending`, a `<mat-error>` for `hasError('policyNotFound')`, and `@if (form.controls.amount.getError('server'); as msg)` for server messages; disable submit while `saving() || form.pending`.

Signal Forms (`@angular/forms/signals`) are experimental in v21; reactive forms are the stable choice here (Reactive Forms).

## 12. Milestone 9: Dashboard with Computed Totals and a Deferred Chart

```ts
// src/app/features/dashboard/dashboard.component.ts
@Component({
  selector: 'app-dashboard',
  imports: [InrPipe, StatusChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Dashboard</h1>
    @if (data.isLoading()) { <p>Loading totals...</p> }
    @else if (data.error()) { <p role="alert">Could not load totals. <button (click)="data.reload()">Retry</button></p> }
    @else {
      <section class="tiles">
        <article><h2>Total claimed</h2><p>{{ total() | inr }}</p></article>
        <article><h2>Pending</h2><p>{{ pending() | inr }}</p></article>
        <article><h2>Claims</h2><p>{{ claims().length }}</p></article>
      </section>

      @defer (on viewport; prefetch on idle) {
        <app-status-chart [data]="byStatus()" />
      } @placeholder {
        <div class="chart-skeleton" aria-hidden="true"></div>
      } @loading (minimum 300ms) {
        <p>Loading chart...</p>
      }
    }
  `,
})
export class DashboardComponent {
  // httpResource: v19.2+, experimental/developer preview depending on version. Uses HttpClient, so interceptors apply.
  protected readonly data = httpResource<PagedResult<Claim>>(
    () => `${environment.apiUrl}/api/claims?page=1&pageSize=100`);

  protected readonly claims = computed(() => this.data.value()?.items ?? []);
  protected readonly total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));   // 605000
  protected readonly byStatus = computed(() =>
    (['Pending', 'Approved', 'Rejected', 'Settled'] as const).map(status => {
      const items = this.claims().filter(c => c.status === status);
      return { status, count: items.length, amount: items.reduce((s, c) => s + c.amount, 0) };
    }));
  protected readonly pending = computed(() => this.byStatus().find(s => s.status === 'Pending')!.amount); // 135000
}
```

With the sample data: Pending 2 claims / 135000, Approved 1 / 30000, Rejected 1 / 85000, Settled 3 / 355000, total 605000. On a version without `httpResource`, use `rxResource({ stream: () => api.getClaims({ page: 1, pageSize: 100 }) })` (the option was `loader` before v20) or `toSignal`.

The chart component (with its charting library) is in a separate chunk that downloads only when the placeholder scrolls into view (Dynamic Components & Deferrable Views).

## 13. Milestone 10: Error Handling and Toasts

```ts
// src/app/core/toast.service.ts
@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly snack = inject(MatSnackBar);
  success(msg: string) { this.snack.open(msg, 'OK', { duration: 3000 }); }
  error(msg: string) { this.snack.open(msg, 'Dismiss', { duration: 6000, panelClass: 'toast-error', politeness: 'assertive' }); }
}
```

```ts
// src/app/core/error.interceptor.ts
export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const toast = inject(ToastService);
  const router = inject(Router);
  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 0 || err.status >= 500) toast.error(problemMessage(err));   // global
        if (err.status === 403) router.navigate(['/forbidden']);
        // 400 (validation), 404, 409 are left to the calling component/store
      }
      return throwError(() => err);
    }),
  );
};
```

Layers: network/5xx → interceptor toast; 401 → refresh and retry, then logout; 403 → `/forbidden`; 400 → form controls; 409 → store rollback + toast with `detail`; resolver failure → `RedirectCommand`; uncaught exceptions → `ErrorHandler` (wire Sentry/App Insights, Building & Deploying).

## 14. Milestone 11: Tests

```ts
// src/app/features/claims/claims.store.spec.ts
const pending: Claim = { claimId: 1002, policyNo: 'POL-1001', patientName: 'Ravi Kumar', hospitalName: 'Lifeline',
  claimDate: '2025-09-02', amount: 120000, approvedAmount: null, status: 'Pending' };

describe('ClaimsStore', () => {
  it('rolls back an optimistic approve when the API fails', async () => {
    const api = {
      getClaims: vi.fn(() => of({ items: [pending], page: 1, pageSize: 10, totalCount: 1, totalPages: 1 })),
      approveClaim: vi.fn(() => throwError(() =>
        new HttpErrorResponse({ status: 409, error: { title: 'Claim already decided' } }))),
    };
    const toast = { success: vi.fn(), error: vi.fn() };
    TestBed.configureTestingModule({
      providers: [ClaimsStore, { provide: ClaimsService, useValue: api }, { provide: ToastService, useValue: toast }],
    });
    const store = TestBed.inject(ClaimsStore);

    store.loadClaims({ page: 1, pageSize: 10 });
    const result = await store.approve(1002, 100000);

    expect(result).toBeNull();
    expect(store.claims()[0].status).toBe('Pending');
    expect(toast.error).toHaveBeenCalledWith('Claim already decided');
    expect(store.busyIds()).toEqual([]);
  });
});
```

```ts
// e2e/approve-claim.spec.ts  (Playwright, against ng serve + a seeded test API)
import { expect, test } from '@playwright/test';

test('claims officer approves a pending claim', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(process.env.E2E_OFFICER_EMAIL!);
  await page.getByLabel('Password').fill(process.env.E2E_OFFICER_PASSWORD!);
  await page.getByRole('button', { name: 'Sign in' }).click();

  await page.goto('/claims?status=Pending');
  await page.getByRole('link', { name: '1002' }).click();
  await page.getByLabel('Approved amount').fill('100000');
  await page.getByRole('button', { name: 'Approve' }).click();

  await expect(page.getByText('Claim 1002 approved.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
});
```

A `ClaimsService` spec with `provideHttpClientTesting()` and `HttpTestingController` (checking that only defined query params are sent) follows HttpClient & Calling REST APIs. Run unit tests with `ng test` (Vitest is the default runner in new v21 projects; hedge) and E2E with `npx playwright test`. Component tests (claims list renders rows, Viewer sees no "New claim" button) follow Testing Angular Apps.

## 15. Milestone 12: Build and Deploy

```bash
ng build      # -> dist/claims-portal-ng/browser
```

Two supported targets (details in Building & Deploying):

- **Azure Static Web Apps:** `public/staticwebapp.config.json` with `"navigationFallback": { "rewrite": "/index.html" }`, GitHub Actions workflow running lint, `ng test`, `ng build`, then `Azure/static-web-apps-deploy@v1`. Configure CORS on the Claims API for the SWA origin, or link the API.
- **ASP.NET Core `wwwroot`:** `"outputPath": { "base": "../ClaimsApi/wwwroot", "browser": "" }`, then `UseStaticFiles()` and `MapFallbackToFile("index.html")` after `MapControllers()`. Same origin, so `environment.apiUrl` can be `''` and no CORS is needed.

Before go-live: budgets pass, deep links work after refresh, `index.html` not cached, error monitoring wired to the `ErrorHandler`, smoke test as each role.

## 16. Milestones Mapped to Pages

| Milestone | Builds on |
| --- | --- |
| 1. Project, Material, zoneless | Setup & the Angular CLI, Angular Material & CDK, Styling & Theming, Change Detection |
| 2. `app.config.ts`, lazy routes, guards | Routing & Navigation, Route Guards & Resolvers, Services & Dependency Injection |
| 3. AuthService, login, refreshing interceptor | Authentication & Authorization, HTTP Interceptors, Signals, RxJS Essentials for Angular |
| 4. Models and ClaimsService | TypeScript for Angular, HttpClient & Calling REST APIs |
| 5. ClaimsStore | State Management, Signals, RxJS Essentials for Angular |
| 6. Claims list with URL state | Angular Material & CDK, Routing & Navigation, Built-in Control Flow & Directives, Pipes |
| 7. Claim details, role-based actions | Component Communication, Signals, Route Guards & Resolvers, Security in Angular |
| 8. New claim form | Reactive Forms, HttpClient & Calling REST APIs |
| 9. Dashboard | Signals, Dynamic Components & Deferrable Views, Performance Optimization |
| 10. Errors and toasts | HTTP Interceptors, Accessibility & Internationalization |
| 11. Tests | Testing Angular Apps |
| 12. Build and deploy | Building & Deploying, Server-Side Rendering & Hydration (alternative) |

**Possible extensions:** edit (`PUT`) and delete with a CDK confirm dialog, a debounced patient search, document upload with progress events, real-time status with SignalR, `@angular/localize` for Hindi, SSR with incremental hydration for the dashboard, and the same portal in React for comparison (Angular vs React Side by Side).

## 17. Practice

1. **Task:** Add a "Reset filters" button to the claims list.
   **Solution:** `<button mat-button (click)="router.navigate([], { relativeTo: route })">Reset</button>` (make `router`/`route` protected), or `updateQuery({ status: null, hospitalId: null, page: 1 })`. Navigating without query params resets `query()`, and the store reloads automatically.

2. **Task:** Show "Approving..." on the button while the request is in flight.
   **Solution:** `{{ busy() ? 'Approving...' : 'Approve' }}`; `busy` is already a `computed` over `store.busyIds()`.

3. **Task:** Add `approvedTotal` (sum of `approvedAmount`) to the dashboard.
   **Solution:** `approvedTotal = computed(() => this.claims().reduce((s, c) => s + (c.approvedAmount ?? 0), 0));` gives 360000 with the sample data.

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Everything is standalone, lazy-loaded and signal-driven, which makes zoneless change detection safe.
- `app.config.ts` wires router (with component input binding), HttpClient with functional interceptors, locale and Material defaults.
- `authInterceptor` adds the bearer token only for the API, refreshes once on 401 with a shared request, and logs out if refresh fails.
- Guards are functions; `roleGuard(['Admin','ClaimsOfficer'])` is a guard factory.
- The URL owns filters, sort and paging; the store's `rxMethod` reloads when the query signal changes and `switchMap` cancels stale requests.
- `ClaimsStore` is provided on the claims route so it is created lazily and shared by the feature.
- Optimistic updates patch immediately and roll back only the affected claim on failure.
- Forms map ValidationProblemDetails errors to controls; global errors go through an interceptor and toasts.
- The dashboard derives totals with `computed` (605000 total, 135000 pending) and defers the chart chunk.
- UI role checks are for UX; the .NET API enforces authorization.

**Cheat sheet**

```ts
provideRouter(routes, withComponentInputBinding());                       // app.config.ts
provideHttpClient(withFetch(), withInterceptors([authInterceptor, errorInterceptor]));
{ path: '', providers: [ClaimsStore], children: [...] }                    // route-scoped store
{ path: 'new', canActivate: [roleGuard(['Admin', 'ClaimsOfficer'])], loadComponent: ... }
{ path: ':id', resolve: { claim: claimResolver }, loadComponent: ... }     // claim = input.required<Claim>()
loadClaims: rxMethod<ClaimsQuery>(pipe(tap(...), switchMap(q => api.getClaims(q).pipe(tapResponse({...})))));
this.store.loadClaims(this.query);                                         // query = computed from queryParamMap
catchError(e => e.status === 401 ? auth.refresh().pipe(switchMap(t => next(withBearer(req, t)))) : throwError(() => e));
data = httpResource<PagedResult<Claim>>(() => `${api}/api/claims?pageSize=100`);
```

**Checklist**

- [ ] Create the project with Material, SignalStore and environments; run zoneless
- [ ] Write `app.config.ts` and lazy routes with `authGuard` and `roleGuard`
- [ ] Implement `AuthService` signals, login and a refreshing `authInterceptor`
- [ ] Implement `ClaimsService` and the shared models
- [ ] Build `ClaimsStore` with `rxMethod` loading and optimistic approve/reject
- [ ] Build the claims list with MatTable, sort and paginator synced to query params
- [ ] Build claim details with resolver input and role-based actions
- [ ] Build the new claim form with async validation and ProblemDetails mapping
- [ ] Build the dashboard with computed totals and a deferred chart
- [ ] Add service, store and Playwright tests, then deploy

**Interview questions (short answers)**

1. **Why provide `ClaimsStore` on a route instead of root?** It is created only when the feature loads, shared by its pages, and can be destroyed with the route's injector.
2. **How does the list stay in sync with the URL?** Query params are converted to a `query` computed signal; UI events navigate with new params; the store reloads when the signal changes.
3. **Why `switchMap` in `loadClaims`?** It cancels the previous request so a slow old response cannot overwrite newer results.
4. **How do you avoid multiple refresh calls when several requests get 401?** Share one in-flight refresh observable (`shareReplay(1)`, reset in `finalize`).
5. **Why skip the token for non-API URLs?** To avoid leaking the JWT to third-party hosts.
6. **How does the details page get its claim?** A resolver loads it, and `withComponentInputBinding` binds it to `claim = input.required<Claim>()`.
7. **Why `linkedSignal` for the current claim?** It is writable for optimistic updates but resets when the input changes (navigating to another claim).
8. **How is the optimistic update rolled back?** The store keeps the original claim and restores it if the API call throws.
9. **How are server validation errors shown?** ValidationProblemDetails keys are camel-cased and set as `server` errors on matching controls.
10. **Why is the chart in `@defer`?** Its code and charting library load only when needed, shrinking the initial bundle.
11. **Where are 5xx errors handled?** In `errorInterceptor`, which shows a toast and rethrows.
12. **What makes this app safe to run zoneless?** All template state is signals or async-pipe/Material-driven; no plain fields mutated in callbacks.
13. **How would you deploy it with the .NET API on one origin?** Build into `wwwroot` and use `MapFallbackToFile("index.html")`.
14. **How do you test the optimistic rollback?** Provide a fake `ClaimsService` whose `approveClaim` throws, call `store.approve`, and assert the claim is still Pending.
