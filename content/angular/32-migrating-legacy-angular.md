# Migrating Legacy Angular

How to move an older Angular codebase (NgModules, `*ngIf`, `@Input()` decorators, constructor injection, class guards, Zone.js, Karma) to modern Angular 20/21, using `ng update` and the official migration schematics, with a step-by-step plan for a large app and a note on AngularJS.

## 1. Why Migrate

| Reason | What you get |
| --- | --- |
| Support | Each major is actively supported for 6 months, then LTS (security fixes) for 12 more; after ~18 months a version is unsupported |
| Security | Fixes for XSS sanitisation, dependency CVEs (Node, TypeScript, RxJS) only land in supported versions |
| Build speed | esbuild/Vite-based application builder (v17+) builds several times faster than webpack |
| Runtime performance | Signals, OnPush by default thinking, zoneless change detection, `@defer`, hydration |
| Less code | Standalone components remove most NgModules; functional guards and interceptors are a few lines |
| Hiring and libraries | Current docs, tutorials and libraries (Material, NgRx) target recent versions |

Old code keeps working: NgModules, `*ngIf`, decorators and constructor injection are still supported. Migration can therefore be **incremental**; you do not need a rewrite.

**Coming from C#:** think of it like moving from .NET Framework 4.8 to .NET 8: upgrade the runtime first (version by version), then adopt the new idioms (minimal APIs, records) gradually where they pay off.

## 2. The Upgrade Path: One Major at a Time

Use the official guide at **update.angular.dev**: pick "from" and "to" versions and app complexity, and it lists the manual steps.

```bash
# check where you are
ng version

# see what can be updated
ng update

# upgrade one major at a time, e.g. 16 -> 17
ng update @angular/core@17 @angular/cli@17
ng update @angular/material@17        # if used
ng update @ngrx/store@17              # third-party packages with schematics

# then 17 -> 18, 18 -> 19 ... each followed by build + test + commit
```

Rules:

- **One major per step.** `ng update` runs migrations written for that version; skipping majors skips migrations.
- Start from a clean git working tree and commit after each major (`ng update` refuses a dirty tree unless forced).
- Upgrade **Node.js** and **TypeScript** to what each version requires (the CLI tells you).
- Update third-party libraries (Material, NgRx, PrimeNG, ngx-*) to the matching major at the same step. A library stuck on an old version is the most common blocker; check them first.
- Run `ng build`, unit tests and E2E tests after every step.

```mermaid
flowchart LR
    A["v14 app"] --> B["ng update to 15"]
    B --> C["build + test + commit"]
    C --> D["ng update to 16"]
    D --> E["..."]
    E --> F["v20/21"]
    F --> G["opt-in schematics: standalone, control flow, inject, signals"]
    G --> H["zoneless, Vitest"]
```

## 3. Automated Migration Schematics

After the version upgrade, opt-in schematics modernise the code. Exact names and options change between versions; run `ng generate @angular/core:` and press Tab, or check angular.dev > Migrations, for the list in your version.

| Goal | Command (v20/21 names, hedge) | Since |
| --- | --- | --- |
| NgModules → standalone | `ng generate @angular/core:standalone` | v15.2 |
| `*ngIf`/`*ngFor`/`*ngSwitch` → `@if`/`@for`/`@switch` | `ng generate @angular/core:control-flow` | v17 |
| Constructor injection → `inject()` | `ng generate @angular/core:inject` | v19 |
| `@Input()` → `input()` | `ng generate @angular/core:signal-input-migration` | v19 |
| `@Output()` → `output()` | `ng generate @angular/core:output-migration` | v19 |
| `@ViewChild`/`@ContentChild` → `viewChild()`/`contentChild()` | `ng generate @angular/core:signal-queries-migration` | v19 |
| All three signal migrations | `ng generate @angular/core:signals` | v19 |
| `<app-x></app-x>` → `<app-x />` | `ng generate @angular/core:self-closing-tag` | v19 |
| Eager routes → lazy `loadComponent` | `ng generate @angular/core:route-lazy-loading` | v19 |
| Remove unused standalone imports | `ng generate @angular/core:cleanup-unused-imports` | v19 |

Tips:

- Most schematics accept `--path src/app/features/claims` to migrate one folder at a time; review diffs in small PRs.
- Signal migrations skip inputs they cannot convert safely (for example inputs written to inside the component); some offer a `--best-effort-mode` (hedge) and leave TODO comments.
- Run the formatter (Prettier) and the build after each schematic.
- Commit after each schematic so you can revert one cleanly.

## 4. NgModules to Standalone, Step by Step

The standalone schematic runs in three modes, in this order:

```bash
ng generate @angular/core:standalone     # prompts for mode
# 1. Convert all components, directives and pipes to standalone
# 2. Remove unnecessary NgModule classes
# 3. Bootstrap the application using standalone APIs
```

**Before (NgModule style, older code)**

```ts
// claims.module.ts
@NgModule({
  declarations: [ClaimsListComponent, ClaimDetailsComponent, StatusBadgeComponent, InrPipe],
  imports: [CommonModule, ReactiveFormsModule, MatTableModule, ClaimsRoutingModule],
})
export class ClaimsModule {}

// claims-list.component.ts
@Component({
  selector: 'app-claims-list',
  templateUrl: './claims-list.component.html',
})
export class ClaimsListComponent {
  constructor(private claimsService: ClaimsService) {}
}

// app.module.ts
@NgModule({
  declarations: [AppComponent],
  imports: [BrowserModule, HttpClientModule, AppRoutingModule],
  providers: [{ provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true }],
  bootstrap: [AppComponent],
})
export class AppModule {}

// main.ts
platformBrowserDynamic().bootstrapModule(AppModule);
```

**After (standalone, modern)**

```ts
// claims-list.component.ts (no module)
@Component({
  selector: 'app-claims-list',
  imports: [MatTableModule, StatusBadgeComponent, InrPipe],   // standalone: true is the default in v19+
  templateUrl: './claims-list.component.html',
})
export class ClaimsListComponent {
  private readonly claimsService = inject(ClaimsService);
}

// claims.routes.ts (replaces ClaimsRoutingModule + ClaimsModule)
export const CLAIMS_ROUTES: Routes = [
  { path: '', component: ClaimsListComponent },
  { path: ':id', loadComponent: () => import('./claim-details/claim-details.component')
      .then(m => m.ClaimDetailsComponent) },
];

// app.config.ts (replaces AppModule)
export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};

// main.ts
bootstrapApplication(AppComponent, appConfig);
```

Manual follow-ups the schematic may leave:

- `forRoot()` modules from libraries → their `provideX()` functions (`provideAnimationsAsync()`, `provideStore()`, `provideTranslateService()` etc.).
- `HttpClientModule` → `provideHttpClient(...)`; class interceptors need `withInterceptorsFromDi()` until converted (section 8).
- `CommonModule` imports → remove after control flow migration; import individual pipes (`DatePipe`) if still used.
- Shared modules re-exporting 20 things: replace with a `const SHARED = [StatusBadgeComponent, InrPipe] as const;` array imported where needed, or just import directly.
- Lazy `loadChildren: () => import('./claims/claims.module').then(m => m.ClaimsModule)` → `loadChildren: () => import('./claims/claims.routes').then(m => m.CLAIMS_ROUTES)`.

## 5. `*ngIf` / `*ngFor` to `@if` / `@for`

```bash
ng generate @angular/core:control-flow --path src/app
```

```html
<!-- Before -->
<div *ngIf="claims$ | async as claims; else loading">
  <tr *ngFor="let c of claims; trackBy: trackById; let i = index">
    <td>{{ i + 1 }}</td>
    <td [ngSwitch]="c.status">
      <span *ngSwitchCase="'Pending'">Waiting</span>
      <span *ngSwitchDefault>{{ c.status }}</span>
    </td>
  </tr>
</div>
<ng-template #loading>Loading...</ng-template>
```

```html
<!-- After -->
@if (claims$ | async; as claims) {
  @for (c of claims; track c.claimId; let i = $index) {
    <tr>
      <td>{{ i + 1 }}</td>
      <td>
        @switch (c.status) {
          @case ('Pending') { <span>Waiting</span> }
          @default { <span>{{ c.status }}</span> }
        }
      </td>
    </tr>
  } @empty {
    <tr><td colspan="2">No claims</td></tr>
  }
} @else {
  Loading...
}
```

Check after migration: `trackBy` functions become `track trackById($index, c)`; replace with `track c.claimId` by hand. `ngClass`/`ngStyle` still work, but `[class.x]` and `[style.x]` bindings are preferred (v21 may offer schematics for these; hedge).

## 6. `@Input()` / `@Output()` to `input()` / `output()`

```ts
// Before
export class StatusBadgeComponent implements OnChanges {
  @Input({ required: true }) status!: ClaimStatus;
  @Input() compact = false;
  @Output() clicked = new EventEmitter<ClaimStatus>();
  @ViewChild('label') label?: ElementRef<HTMLSpanElement>;
  cssClass = '';
  ngOnChanges() { this.cssClass = `badge-${this.status.toLowerCase()}`; }
}

// After
export class StatusBadgeComponent {
  readonly status = input.required<ClaimStatus>();
  readonly compact = input(false);
  readonly clicked = output<ClaimStatus>();
  readonly label = viewChild<ElementRef<HTMLSpanElement>>('label');
  readonly cssClass = computed(() => `badge-${this.status().toLowerCase()}`);   // replaces ngOnChanges
}
```

Template reads change from `status` to `status()`; the schematic updates templates and host bindings. Parents do not change (`<app-status-badge [status]="c.status" (clicked)="..." />`). Two-way `@Input() x` + `@Output() xChange` pairs become `model()`.

## 7. RxJS `BehaviorSubject` State to Signals

A very common legacy pattern is the "service with a subject":

```ts
// Before
@Injectable({ providedIn: 'root' })
export class ClaimsStateService {
  private readonly claimsSubject = new BehaviorSubject<Claim[]>([]);
  readonly claims$ = this.claimsSubject.asObservable();
  readonly pendingTotal$ = this.claims$.pipe(
    map(cs => cs.filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0)));

  constructor(private api: ClaimsService) {}

  load() { this.api.getClaims({ page: 1, pageSize: 50 }).subscribe(r => this.claimsSubject.next(r.items)); }
  approve(id: number, amount: number) {
    this.claimsSubject.next(this.claimsSubject.value.map(c =>
      c.claimId === id ? { ...c, status: 'Approved', approvedAmount: amount } : c));
  }
}
```

```ts
// After
@Injectable({ providedIn: 'root' })
export class ClaimsStateService {
  private readonly api = inject(ClaimsService);
  private readonly _claims = signal<Claim[]>([]);
  readonly claims = this._claims.asReadonly();
  readonly pendingTotal = computed(() =>
    this._claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));  // 135000

  load() { this.api.getClaims({ page: 1, pageSize: 50 }).subscribe(r => this._claims.set(r.items)); }
  approve(id: number, amount: number) {
    this._claims.update(cs => cs.map(c =>
      c.claimId === id ? { ...c, status: 'Approved' as const, approvedAmount: amount } : c));
  }
}
```

- Templates: `{{ pendingTotal$ | async | inr }}` → `{{ pendingTotal() | inr }}`.
- Bridge during migration with `toSignal(obs$)` and `toObservable(sig)` from `@angular/core/rxjs-interop`.
- Keep RxJS for event streams (debounced search, websockets, retry); use signals for state. For larger features, move to NgRx SignalStore (State Management).
- Classic NgRx Store (`@ngrx/store`) does not need to be ripped out; `store.selectSignal(selector)` gives signals from existing selectors.

## 8. Class Guards and Interceptors to Functional

```ts
// Before: class guard (CanActivate interface is deprecated)
@Injectable({ providedIn: 'root' })
export class AuthGuard implements CanActivate {
  constructor(private auth: AuthService, private router: Router) {}
  canActivate(): boolean | UrlTree {
    return this.auth.isLoggedIn() ? true : this.router.parseUrl('/login');
  }
}
// route: { path: 'claims', canActivate: [AuthGuard], ... }

// After
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  return auth.isLoggedIn() ? true
    : inject(Router).createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};
// route: { path: 'claims', canActivate: [authGuard], ... }
```

```ts
// Before: class interceptor
@Injectable()
export class AuthInterceptor implements HttpInterceptor {
  constructor(private auth: AuthService) {}
  intercept(req: HttpRequest<unknown>, next: HttpHandler) {
    const token = this.auth.accessToken();
    return next.handle(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
  }
}
// providers: [{ provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true }]

// After
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AuthService).accessToken();
  return next(token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req);
};
// provideHttpClient(withInterceptors([authInterceptor]))
```

While converting, both can coexist: `provideHttpClient(withInterceptors([authInterceptor]), withInterceptorsFromDi())`. Functional interceptors run first, in array order. As a quick bridge, `mapToCanActivate([AuthGuard])` wraps an old class guard for the new API.

## 9. Zone.js to Zoneless Checklist

Zoneless change detection is stable in v20 (`provideZonelessChangeDetection()`; v18–19 used `provideExperimentalZonelessChangeDetection()`) and new v21 apps are zoneless by default (hedge). See Change Detection.

- [ ] Finish signal and OnPush adoption first: components that rely on Zone.js to notice mutated fields will stop updating.
- [ ] Set `changeDetection: ChangeDetectionStrategy.OnPush` on all components and fix what breaks; this is the best rehearsal.
- [ ] Replace mutable fields updated in `setTimeout`, `subscribe` callbacks or third-party callbacks with signals (or call `markForCheck()`).
- [ ] Remove `NgZone.onStable` / `onMicrotaskEmpty` / `isStable` usage; use `afterNextRender` / `afterEveryRender` (named `afterRender` before v20).
- [ ] Remove `NgZone.run`/`runOutsideAngular` that existed only for performance (harmless, but unnecessary).
- [ ] Add `provideZonelessChangeDetection()` to `app.config.ts`.
- [ ] Remove `zone.js` from `polyfills` in `angular.json` (build and test targets) and uninstall it.
- [ ] Tests: drop `fakeAsync`/`tick` where they depended on zone; use `await fixture.whenStable()`.
- [ ] Check third-party libraries (older UI kits may assume Zone.js).
- [ ] Measure: smaller polyfills bundle, fewer change detection cycles.

## 10. Karma to Vitest (or Jest)

Karma is deprecated, and v21 makes Vitest the default runner for new projects through the `@angular/build:unit-test` builder (hedge; check your version's docs).

```json
// angular.json (v21 style, hedge)
"test": {
  "builder": "@angular/build:unit-test",
  "options": { "runner": "vitest", "tsConfig": "tsconfig.spec.json" }
}
```

Steps:

1. Upgrade to v21 (or add the builder per the docs for v20, where it was experimental).
2. Switch the `test` target builder; remove `karma.conf.js`, `src/test.ts` and Karma/Jasmine packages.
3. Convert Jasmine APIs: `jasmine.createSpyObj` → `vi.fn()` objects, `spyOn(x, 'm').and.returnValue(v)` → `vi.spyOn(x, 'm').mockReturnValue(v)`, `toHaveBeenCalledOnceWith` → `toHaveBeenCalledExactlyOnceWith`. A refactoring schematic for Jasmine → Vitest exists in v21 (`ng g @schematics/angular:refactor-jasmine-vitest`, experimental; hedge).
4. `TestBed`, `ComponentFixture` and `HttpTestingController` are unchanged.
5. Jest is an alternative via community builders (`jest-preset-angular`), common in Nx workspaces.

## 11. AngularJS (1.x) Note

AngularJS is a different framework (controllers, `$scope`, two-way digest loop) and reached **end of life on 31 December 2021**; it gets no security fixes. There is no `ng update` path.

Options:

- **Rewrite** feature by feature into a new Angular app, routing old URLs to the old app until each feature moves (strangler fig pattern at the reverse proxy).
- **Hybrid** with `@angular/upgrade` (`UpgradeModule`, `downgradeComponent`, `upgradeComponent`): both frameworks run in one page. Useful for huge apps but adds complexity and still depends on NgModules.
- For small apps, a full rewrite in Angular (or React) is usually cheaper than a hybrid.

## 12. Migration Plan for a Large App

Example: a 300-component claims back-office on Angular 14 with NgModules, NgRx Store, Karma and a custom UI library.

| Phase | Work | Exit criteria |
| --- | --- | --- |
| 0. Prepare | Raise test coverage on critical flows, add Playwright smoke tests, inventory third-party libs and their supported versions | Green CI; dependency upgrade map |
| 1. Versions | `ng update` 14 → 15 → … → 20, one PR per major, fix breaking changes, upgrade Node/TS | App builds and passes tests on v20 |
| 2. Builder | Switch to the application builder (esbuild), fix CommonJS warnings | Faster builds; budgets still met |
| 3. Standalone | Run standalone schematic per feature folder; convert `forRoot` to `provideX`; `bootstrapApplication` | No feature NgModules left |
| 4. Templates | Control flow, self-closing tags, cleanup unused imports | No `*ngIf`/`*ngFor` |
| 5. DI and APIs | `inject()` migration; functional guards, resolvers, interceptors | No class guards; `withInterceptorsFromDi` removed |
| 6. Signals | Signal inputs/outputs/queries; BehaviorSubject services → signals or SignalStore; `selectSignal` for NgRx | New code is signal-first |
| 7. Change detection | OnPush everywhere, then zoneless; remove zone.js | No zone.js in polyfills |
| 8. Tests | Karma → Vitest | Karma removed from CI |
| 9. Keep current | Schedule `ng update` every 6 months | Never more than one major behind |

Principles: small PRs per folder, migrate code you are touching anyway first, keep the app shippable after every step, and agree on "new code uses the new style" in the team's lint rules (angular-eslint has rules such as `prefer-standalone`, `prefer-signals`, `prefer-control-flow`; hedge on exact names).

## 13. Practice

1. **Task:** A team is on Angular 15 and wants v20. Write the sequence of commands for the core packages.
   **Solution:** `ng update @angular/core@16 @angular/cli@16`, build/test/commit, then repeat for 17, 18, 19, 20. Update Material/NgRx at the same steps.

2. **Task:** Convert `*ngFor="let h of hospitals; trackBy: byId"` to the new syntax.
   **Solution:** `@for (h of hospitals; track h.hospitalId) { ... }`.

3. **Task:** Convert this class to signals: `@Input() amount = 0; @Output() changed = new EventEmitter<number>();`
   **Solution:** `readonly amount = input(0); readonly changed = output<number>();` and read `amount()` in the template.

4. **Task:** Replace `{ provide: HTTP_INTERCEPTORS, useClass: LoggingInterceptor, multi: true }` without converting the class yet.
   **Solution:** `provideHttpClient(withInterceptorsFromDi())` keeps the DI-registered class interceptor working; convert it to a `HttpInterceptorFn` later and use `withInterceptors([...])`.

5. **Task:** List three things to check before adding `provideZonelessChangeDetection()`.
   **Solution:** Components use signals or OnPush-safe patterns; no `NgZone.onStable` dependencies; zone.js removed from polyfills and tests no longer rely on `fakeAsync` with zone.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Legacy APIs (NgModules, `*ngIf`, decorators) still work, so migrate incrementally.
- Upgrade one major at a time with `ng update` and follow update.angular.dev.
- Upgrade Node, TypeScript and third-party libraries in step with Angular.
- Opt-in schematics convert to standalone, control flow, `inject()` and signal inputs/outputs/queries.
- The standalone schematic runs in three passes: convert, prune modules, bootstrap.
- `forRoot` modules become `provideX()` functions; `HttpClientModule` becomes `provideHttpClient()`.
- `BehaviorSubject` state maps cleanly to `signal` + `computed`; bridge with `toSignal`/`toObservable`.
- Functional guards/interceptors replace classes; `withInterceptorsFromDi()` bridges.
- Zoneless needs OnPush-safe code first; then remove zone.js.
- AngularJS is end of life; there is no upgrade path, only rewrite or hybrid.

**Cheat sheet**

```ts
// ng update @angular/core@20 @angular/cli@20
// ng generate @angular/core:standalone
// ng generate @angular/core:control-flow
// ng generate @angular/core:inject
// ng generate @angular/core:signals          // inputs + outputs + queries (v19+)
// ng generate @angular/core:self-closing-tag

// before                                   -> after
// @Input() x!: T                           -> x = input.required<T>()
// @Output() y = new EventEmitter<T>()      -> y = output<T>()
// @ViewChild('r') r!: ElementRef           -> r = viewChild.required<ElementRef>('r')
// constructor(private s: S) {}             -> private s = inject(S)
// BehaviorSubject<T> + asObservable()      -> signal<T>() + asReadonly()
// class AuthGuard implements CanActivate   -> const authGuard: CanActivateFn
// HTTP_INTERCEPTORS multi provider         -> provideHttpClient(withInterceptors([fn]))
// platformBrowserDynamic().bootstrapModule -> bootstrapApplication(App, appConfig)
// zone.js                                  -> provideZonelessChangeDetection()
```

**Checklist**

- [ ] Run `ng version` and map the upgrade path on update.angular.dev
- [ ] Upgrade one major with `ng update` and fix the build
- [ ] Run the standalone schematic on one feature folder
- [ ] Run the control flow migration and replace `trackBy` with `track` expressions
- [ ] Convert a component to `input()`, `output()` and `viewChild()`
- [ ] Turn a `BehaviorSubject` service into a signal service
- [ ] Convert a class guard and a class interceptor to functions
- [ ] Make a feature OnPush-safe and try zoneless
- [ ] Move one spec file from Karma/Jasmine to Vitest
- [ ] Write a phased migration plan for your own app

**Interview questions (short answers)**

1. **Why upgrade one major at a time?** `ng update` migrations are written per version; skipping majors skips them and breaks code.
2. **What does `ng update` do?** Updates package versions and runs the packages' migration schematics to rewrite code.
3. **Do you have to remove NgModules to upgrade?** No; they are still supported. Standalone is the recommended style for new code.
4. **What are the standalone migration's modes?** Convert declarations to standalone, remove unnecessary NgModules, switch to `bootstrapApplication`.
5. **What replaces `RouterModule.forRoot(routes)`?** `provideRouter(routes)` in `app.config.ts`.
6. **What replaces `HttpClientModule` and `HTTP_INTERCEPTORS`?** `provideHttpClient(withInterceptors([...]))`; `withInterceptorsFromDi()` keeps class interceptors working.
7. **What does the control flow migration do?** Rewrites `*ngIf`, `*ngFor`, `*ngSwitch` to `@if`, `@for`, `@switch` blocks.
8. **Why does `@for` require `track`?** To identify items across changes so DOM nodes are reused instead of recreated.
9. **How do you replace `ngOnChanges` when moving to signal inputs?** Use `computed()` for derived values and `effect()` for side effects.
10. **How do you migrate a BehaviorSubject store?** `signal` for state, `computed` for derived values, `update`/`set` for changes; `toSignal` to bridge observables.
11. **What must be true before going zoneless?** State changes must notify Angular (signals, `markForCheck`, async pipe, events); no reliance on zone hooks.
12. **What replaces Karma?** Vitest via the unit-test builder (default in new v21 apps), or Jest via community builders.
13. **Can AngularJS be upgraded with `ng update`?** No; it is a different framework and end of life. Rewrite, or run a hybrid with `@angular/upgrade`.
14. **What is the biggest practical blocker in upgrades?** Third-party libraries that have not released a compatible version.
15. **How do you keep a migration safe?** Good tests first, small PRs per folder, commit after each schematic, and keep the app releasable.
