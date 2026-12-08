# Angular Interview Questions & Practice

A revision bank for Angular interviews: short concept answers across the whole section, coding and debugging exercises with TypeScript solutions based on the Claims Portal, and a final checklist.

## 1. Concept Questions

**Fundamentals and components**

1. **What is Angular?** A TypeScript framework from Google for building SPAs, with a component model, router, HttpClient, forms, DI, testing tools and a CLI included.
2. **What is a standalone component?** A component that declares its own dependencies in `imports` without an NgModule. It is the default since v19 (`standalone: true` no longer needs to be written).
3. **What does `@Component` contain?** `selector`, `template`/`templateUrl`, `styles`/`styleUrl`, `imports`, `changeDetection`, `providers`, `host` bindings.
4. **How is an Angular app bootstrapped today?** `bootstrapApplication(App, appConfig)` in `main.ts`, with providers such as `provideRouter` and `provideHttpClient` in `app.config.ts`.
5. **How are component styles scoped?** Emulated view encapsulation adds attribute selectors so styles apply only to that component's template; `ShadowDom` and `None` are alternatives.
6. **What is content projection?** Passing markup from parent into a child's `<ng-content>` slots (optionally with `select="..."`), like `children` in React.
7. **`ng-template` vs `ng-container`?** `ng-template` defines a template that is not rendered until instantiated; `ng-container` is a grouping element that renders no DOM node.
8. **What is `@let`?** A template-local variable declaration (v18.1+), for example `@let total = claims().length;`.

**Templates and data binding**

9. **Name the four binding types.** Interpolation `{{ x }}`, property `[prop]="x"`, event `(event)="f()"`, two-way `[(ngModel)]` / `[(value)]`.
10. **Attribute vs property binding?** `[value]` sets the DOM property; `[attr.aria-label]` sets the HTML attribute (needed for ARIA, `colspan`, SVG).
11. **How do you bind classes and styles?** `[class.active]="isActive()"`, `[class]="classes()"`, `[style.width.px]="w()"`; preferred over `ngClass`/`ngStyle`.
12. **What is a template reference variable?** `#amount` on an element gives the template a reference to the element or directive instance.
13. **How does two-way binding work?** `[(x)]="v"` is sugar for `[x]="v" (xChange)="v = $event"`; with signals, `model()` on the child and a writable signal in the parent.
14. **What is the safe navigation operator?** `claim?.patientName` avoids errors when the value is null or undefined.

**Built-in control flow and directives**

15. **What replaced `*ngIf` and `*ngFor`?** The built-in blocks `@if`, `@for`, `@switch` (v17+), compiled into the template with no imports.
16. **Why is `track` required in `@for`?** It identifies items so Angular reuses DOM nodes when the list changes; without it, re-rendering is expensive and state (focus, inputs) is lost.
17. **What contextual variables does `@for` provide?** `$index`, `$first`, `$last`, `$even`, `$odd`, `$count`.
18. **What does `@empty` do?** Renders content when the `@for` collection is empty.
19. **Structural vs attribute directives?** Structural directives change DOM structure (`*ngIf`, custom `*appHasRole`); attribute directives change appearance or behaviour of an element (`ngClass`, custom `appHighlight`).

**Component communication**

20. **How do you declare inputs and outputs today?** `input()`, `input.required<T>()`, `output<T>()` and `model<T>()`; older code uses `@Input()`/`@Output()` with `EventEmitter`.
21. **How can a parent call a child's method?** `viewChild(ChildComponent)` (or older `@ViewChild`) and call it after the view is initialised.
22. **How do unrelated components share data?** Through a service (signals or RxJS) or a store, injected in both.
23. **What is an input `transform`?** A function converting the bound value, for example `input(false, { transform: booleanAttribute })`.

**Signals**

24. **What is a signal?** A reactive value container read by calling it (`count()`), changed with `set`/`update`, which notifies dependents.
25. **What is `computed`?** A read-only signal derived from other signals, lazily evaluated and cached until a dependency changes.
26. **What is `effect`?** A function that re-runs when signals it reads change; used for side effects such as logging or `localStorage`, not to derive state.
27. **What is `linkedSignal`?** A writable signal whose value resets from a source computation when the source changes, for example a selected item that resets when the list changes.
28. **What are `resource`, `rxResource` and `httpResource`?** Signal-based async data loaders exposing `value()`, `isLoading()`, `error()`, `reload()`; they refetch when their reactive params change (still experimental/preview in some versions).
29. **How do you convert between signals and observables?** `toSignal(obs$)` and `toObservable(sig)` from `@angular/core/rxjs-interop`.
30. **What does `untracked` do?** Reads a signal inside a reactive context without creating a dependency.

**Dependency injection**

31. **What is DI in Angular?** The framework creates and supplies dependencies from injectors; components ask with `inject(Service)` (or constructor parameters).
32. **What does `providedIn: 'root'` mean?** One app-wide singleton, tree-shakable if unused.
33. **What are the injector hierarchies?** Environment injectors (root, lazy routes) and element injectors (component/directive `providers`); lookup goes up the tree.
34. **What are `useClass`, `useValue`, `useFactory`, `useExisting`?** Provider recipes: a class to instantiate, a fixed value, a factory function, or an alias to another token.
35. **What is an `InjectionToken`?** A typed token for non-class dependencies such as configuration: `new InjectionToken<AppConfig>('APP_CONFIG')`.
36. **Where can `inject()` be called?** In an injection context: field initialisers, constructors, factory functions, guards, interceptors, resolvers, or inside `runInInjectionContext`.

**Lifecycle**

37. **Order of the main lifecycle hooks?** `ngOnChanges` → `ngOnInit` → `ngDoCheck` → `ngAfterContentInit` → `ngAfterContentChecked` → `ngAfterViewInit` → `ngAfterViewChecked` → `ngOnDestroy`.
38. **Constructor vs `ngOnInit`?** Constructor creates the instance and injects services; `ngOnInit` runs after the first input values are set (less needed with signal inputs).
39. **What is `DestroyRef`?** An injectable that lets you register cleanup (`destroyRef.onDestroy(...)`); used by `takeUntilDestroyed()`.
40. **What are `afterNextRender` / `afterEveryRender`?** Callbacks after the DOM is rendered, for DOM measurements or third-party libraries; browser-only (`afterRender` was renamed `afterEveryRender` in v20).

**Change detection and zoneless**

41. **What is change detection?** The process of checking component bindings and updating the DOM when state changes.
42. **What does Zone.js do?** Patches async APIs (events, timers, promises, XHR) to tell Angular when to run change detection.
43. **What is OnPush?** A strategy that checks a component only when its inputs change by reference, an event fires inside it, an async pipe emits, a signal it reads changes, or it is marked dirty.
44. **What is zoneless change detection?** Running without Zone.js; Angular schedules checks from signal changes, `markForCheck`, async pipe and template events. Stable via `provideZonelessChangeDetection()` in v20 and the default for new v21 apps.
45. **What is `ExpressionChangedAfterItHasBeenCheckedError`?** A dev-mode error when a binding's value changes during the same check (for example a child updating parent state in `ngAfterViewInit`).
46. **`markForCheck` vs `detectChanges`?** `markForCheck` marks the component and ancestors to be checked in the next cycle; `detectChanges` runs a check synchronously for that component subtree.

**Routing and guards**

47. **How do you lazy-load a route?** `loadComponent: () => import('./x').then(m => m.X)` or `loadChildren` for a routes file.
48. **How do you read route params?** `withComponentInputBinding()` with `input()`, or `ActivatedRoute.paramMap`.
49. **What are functional guards?** Functions such as `CanActivateFn` that return `boolean | UrlTree | RedirectCommand` (or Observable/Promise of these) using `inject()`.
50. **Name the guard types.** `canActivate`, `canActivateChild`, `canDeactivate`, `canMatch`, plus `resolve` for resolvers.
51. **`canMatch` vs `canActivate`?** `canMatch` decides whether the route is even considered (lets another route match, and prevents lazy loading); `canActivate` runs after matching.
52. **What is a resolver?** A function that loads data before activation and exposes it through route data or component inputs.
53. **`routerLink` vs `router.navigate`?** `routerLink` is declarative in templates; `router.navigate([...], { queryParams })` is programmatic.

**HttpClient and interceptors**

54. **How do you set up HttpClient?** `provideHttpClient(withInterceptors([...]), withFetch())` in `app.config.ts`.
55. **Are HttpClient observables hot or cold?** Cold: nothing is sent until you subscribe, and each subscription sends a new request.
56. **What is an interceptor?** Middleware for HTTP: a `HttpInterceptorFn` that can modify requests (auth header), handle responses and errors, retry or log.
57. **Why clone the request in an interceptor?** `HttpRequest` is immutable; use `req.clone({ setHeaders })`.
58. **How do you handle a 401 with refresh?** In an interceptor: catch 401, call a shared refresh observable, retry the request once with the new token, log out on failure.
59. **How do you test HTTP code?** `provideHttpClient()` + `provideHttpClientTesting()`, then `HttpTestingController.expectOne(...).flush(...)` and `verify()`.

**RxJS**

60. **`switchMap` vs `mergeMap` vs `concatMap` vs `exhaustMap`?** Cancel previous (search); run in parallel; queue in order; ignore new while busy (submit button).
61. **What does `debounceTime` do?** Emits a value only after a silence period; used for search inputs.
62. **Subject vs BehaviorSubject vs ReplaySubject?** Subject has no initial value; BehaviorSubject holds the current value for new subscribers; ReplaySubject replays N past values.
63. **How do you avoid subscription leaks?** Use the async pipe, `toSignal`, `takeUntilDestroyed()`, or unsubscribe in `ngOnDestroy`.
64. **What does `shareReplay(1)` do?** Shares one subscription among subscribers and replays the latest value.

**Forms**

65. **Template-driven vs reactive forms?** Template-driven uses `ngModel` in templates; reactive defines `FormGroup`/`FormControl` in code, is typed and easier to test.
66. **What are typed forms?** Since v14, form controls infer value types; `NonNullableFormBuilder` avoids `null` after reset.
67. **How do you write a cross-field validator?** A `ValidatorFn` on the `FormGroup` that reads several controls and returns an error object or `null`.
68. **What is an async validator?** A validator returning an Observable/Promise of errors, used for server checks; the control is `pending` meanwhile.
69. **What are Signal Forms?** An experimental signal-based forms API in v21 (`@angular/forms/signals`); reactive forms remain the stable choice.

**State management**

70. **Where should state live?** Local signals in components, shared state in services or a store, server cache in a data layer, filters in the URL.
71. **What is NgRx SignalStore?** A lightweight store built from `signalStore(withState, withComputed, withMethods, withHooks)` that exposes signals and methods.
72. **When use classic NgRx Store?** Large apps needing strict action/reducer patterns, effects, and Redux DevTools time travel.

**SSR and hydration**

73. **What does `@angular/ssr` do?** Renders pages on the server (or prerenders at build time) for faster first paint and SEO.
74. **What is hydration?** Reusing server-rendered DOM on the client instead of recreating it; enabled with `provideClientHydration()`.
75. **What is incremental hydration?** Hydrating `@defer` blocks only when triggered (`hydrate on viewport/interaction`), reducing JS work on load.
76. **What breaks in SSR?** Direct use of `window`, `document`, `localStorage` during rendering; guard with `isPlatformBrowser` or `afterNextRender`.

**Testing**

77. **What is TestBed?** Angular's testing utility that configures providers and creates components with DI.
78. **How do you set a signal input in tests?** `fixture.componentRef.setInput('status', 'Pending')`.
79. **Which runner is default in new projects?** Vitest in v21 (Karma is deprecated); Jest is a community option.
80. **How do you test a guard?** `TestBed.runInInjectionContext(() => authGuard(route, state))` with fake services.

**Security**

81. **How does Angular prevent XSS?** It treats bound values as untrusted and sanitises HTML, styles and URLs; interpolation escapes HTML.
82. **When is `bypassSecurityTrustHtml` acceptable?** Only for content you fully control or have sanitised on the server; it disables Angular's protection.
83. **Does Angular protect against CSRF?** HttpClient supports the XSRF cookie/header pattern for same-origin requests; JWT bearer APIs are not vulnerable in the same way.
84. **Are route guards security?** No; they are UX. The API must authorise every request.

**Performance**

85. **Top performance techniques?** Lazy routes, `@defer`, OnPush/signals/zoneless, `track` in `@for`, virtual scrolling (CDK), image optimisation with `NgOptimizedImage`, avoiding function calls with heavy work in templates.
86. **Why are pure pipes efficient?** They re-run only when input references change.
87. **What does `NgOptimizedImage` do?** Enforces width/height, lazy loading by default, priority hints and responsive `srcset`.

**Standalone vs NgModules and version changes**

88. **Why standalone over NgModules?** Fewer files, explicit dependencies per component, simpler lazy loading and better tree-shaking.
89. **Can standalone and NgModule code coexist?** Yes; standalone components can import NgModules and vice versa.
90. **Key changes by version?** v14 typed forms and standalone preview; v15 standalone stable, functional guards; v16 signals preview, `takeUntilDestroyed`; v17 control flow, `@defer`, new builder; v18 zoneless experimental, `@let`; v19 standalone default, `linkedSignal`, `resource`, incremental hydration preview; v20 zoneless and many signal APIs stable; v21 Vitest default, zoneless default for new apps, Signal Forms experimental (check release notes for exact status).

## 2. Coding & Debugging Exercises

### 1. Counter with Signals

**Task:** A counter with increment, decrement (not below 0), reset, and a computed "is even" label.

```ts
@Component({
  selector: 'app-counter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p>Count: {{ count() }} ({{ parity() }})</p>
    <button (click)="dec()" [disabled]="count() === 0">-</button>
    <button (click)="inc()">+</button>
    <button (click)="count.set(0)">Reset</button>
  `,
})
export class CounterComponent {
  protected readonly count = signal(0);
  protected readonly parity = computed(() => (this.count() % 2 === 0 ? 'even' : 'odd'));
  inc() { this.count.update(c => c + 1); }
  dec() { this.count.update(c => Math.max(0, c - 1)); }
}
```

**Explanation:** `update` derives from the previous value; `computed` caches the label. With signals the component works under OnPush and zoneless without extra calls.

### 2. Debounced Search with `switchMap`

**Task:** Search claims by patient name as the user types, waiting 300 ms, ignoring repeats, cancelling stale requests.

```ts
@Component({
  selector: 'app-claim-search',
  imports: [ReactiveFormsModule],
  template: `
    <input [formControl]="term" placeholder="Patient name" aria-label="Search by patient" />
    @for (c of results(); track c.claimId) { <p>{{ c.claimId }} {{ c.patientName }}</p> }
  `,
})
export class ClaimSearchComponent {
  private readonly http = inject(HttpClient);
  protected readonly term = new FormControl('', { nonNullable: true });

  protected readonly results = toSignal(
    this.term.valueChanges.pipe(
      debounceTime(300),
      map(t => t.trim()),
      distinctUntilChanged(),
      switchMap(t => t.length < 2
        ? of([])
        : this.http.get<Claim[]>(`${environment.apiUrl}/api/claims/search`, { params: { q: t } }).pipe(
            catchError(() => of([])))),
    ),
    { initialValue: [] as Claim[] },
  );
}
```

**Explanation:** `switchMap` unsubscribes from the previous HTTP call so an old response cannot overwrite a newer one. `catchError` inside the inner observable keeps the outer stream alive after an error. (`/search` is an illustrative endpoint.)

### 3. Typed Reactive Form with a Cross-Field Validator

**Task:** Approval form where `approvedAmount` must not exceed `claimedAmount`.

```ts
const approvedNotAboveClaimed: ValidatorFn = group => {
  const claimed = group.get('claimedAmount')?.value as number;
  const approved = group.get('approvedAmount')?.value as number;
  return approved > claimed ? { approvedTooHigh: { claimed, approved } } : null;
};

@Component({
  selector: 'app-approve-form',
  imports: [ReactiveFormsModule],
  template: `
    <form [formGroup]="form" (ngSubmit)="submit()">
      <input type="number" formControlName="approvedAmount" aria-label="Approved amount" />
      @if (form.hasError('approvedTooHigh')) {
        <p role="alert">Approved amount cannot exceed {{ form.getError('approvedTooHigh').claimed }}</p>
      }
      <button [disabled]="form.invalid">Approve</button>
    </form>
  `,
})
export class ApproveFormComponent {
  readonly claim = input.required<Claim>();
  readonly approved = output<number>();
  protected readonly form = inject(NonNullableFormBuilder).group(
    { claimedAmount: [0], approvedAmount: [0, [Validators.required, Validators.min(1)]] },
    { validators: approvedNotAboveClaimed },
  );

  constructor() {
    effect(() => this.form.patchValue({ claimedAmount: this.claim().amount, approvedAmount: this.claim().amount }));
  }

  submit() { this.approved.emit(this.form.getRawValue().approvedAmount); }   // typed as number
}
```

**Explanation:** Group-level validators see all controls; the error sits on the group, not a control. `NonNullableFormBuilder` makes `getRawValue()` return `{ claimedAmount: number; approvedAmount: number }`.

### 4. Functional Auth Guard

**Task:** Redirect unauthenticated users to `/login?returnUrl=...`, and a role guard factory.

```ts
export const authGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.isLoggedIn() || router.createUrlTree(['/login'], { queryParams: { returnUrl: state.url } });
};

export const roleGuard = (roles: Role[]): CanActivateFn => () =>
  inject(AuthService).hasRole(...roles) || inject(Router).createUrlTree(['/forbidden']);

// { path: 'claims/new', canActivate: [authGuard, roleGuard(['Admin', 'ClaimsOfficer'])], loadComponent: ... }
```

**Explanation:** Returning a `UrlTree` redirects cleanly (better than calling `navigate` and returning `false`). `inject()` works because guards run in an injection context.

### 5. Auth Interceptor

**Task:** Add the bearer token to API requests only.

```ts
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const token = inject(AuthService).accessToken();
  if (!token || !req.url.startsWith(environment.apiUrl)) return next(req);
  return next(req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }));
};

// app.config.ts
provideHttpClient(withInterceptors([authInterceptor]));
```

**Explanation:** Requests are immutable, so `clone`. Restricting to the API origin prevents leaking tokens to third parties. Add 401 refresh handling as in Capstone: Claims Portal with Angular.

### 6. Custom `inr` Pipe

**Task:** Format numbers as Indian rupees (`₹1,20,000`), showing `-` for null.

```ts
@Pipe({ name: 'inr' })
export class InrPipe implements PipeTransform {
  private static readonly fmt = new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  });

  transform(value: number | null | undefined): string {
    return value === null || value === undefined ? '-' : InrPipe.fmt.format(value);
  }
}
// {{ 120000 | inr }} -> ₹1,20,000      {{ claim.approvedAmount | inr }} -> -
```

**Explanation:** Pipes are pure by default, so they run only when the input changes. Reusing one `Intl.NumberFormat` avoids creating a formatter per call. The built-in alternative is `currency:'INR'` with `en-IN` locale data registered.

### 7. Structural Directive `*appHasRole`

**Task:** Render content only if the user has one of the given roles, reacting to login/logout.

```ts
@Directive({ selector: '[appHasRole]' })
export class HasRoleDirective {
  readonly appHasRole = input.required<Role[]>();
  private readonly auth = inject(AuthService);
  private readonly tpl = inject(TemplateRef<unknown>);
  private readonly vcr = inject(ViewContainerRef);
  private shown = false;

  constructor() {
    effect(() => {
      const allowed = this.auth.hasRole(...this.appHasRole());
      if (allowed && !this.shown) { this.vcr.createEmbeddedView(this.tpl); this.shown = true; }
      else if (!allowed && this.shown) { this.vcr.clear(); this.shown = false; }
    });
  }
}
// <button *appHasRole="['Admin', 'ClaimsOfficer']" (click)="approve()">Approve</button>
```

**Explanation:** The `*` sugar wraps the host in an `ng-template`; the directive decides whether to stamp it. The effect re-runs when either the input or the user's roles signal changes. Often `@if (auth.hasRole(...))` is simpler.

### 8. Bug: OnPush View Does Not Update

**Task:** Find and fix the bug: clicking Approve changes the data but the table still shows Pending.

```ts
@Component({
  selector: 'app-claims-table',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@for (c of claims; track c.claimId) { <app-status-badge [status]="c.status" /> }`,
})
export class ClaimsTableComponent {
  @Input() claims: Claim[] = [];
}

// parent
approve(id: number) {
  const c = this.claims.find(x => x.claimId === id)!;
  c.status = 'Approved';                    // BUG: mutation, same array and object references
}
```

**Fix:**

```ts
// parent with a signal and immutable update
readonly claims = signal<Claim[]>([]);
approve(id: number) {
  this.claims.update(cs => cs.map(c => (c.claimId === id ? { ...c, status: 'Approved' as const } : c)));
}
// template: <app-claims-table [claims]="claims()" />
```

**Explanation:** OnPush checks a child when an input reference changes. Mutating the object keeps the same reference, so the child is skipped (and in a zoneless app nothing schedules a check at all). Immutable updates through a signal fix both.

### 9. Bug: Memory Leak from a Subscription

**Task:** The dashboard keeps polling after you navigate away. Fix it.

```ts
// Buggy
export class DashboardComponent implements OnInit {
  private readonly api = inject(ClaimsService);
  totals: PagedResult<Claim> | null = null;
  ngOnInit() {
    interval(30_000).pipe(switchMap(() => this.api.getClaims({ page: 1, pageSize: 100 })))
      .subscribe(r => (this.totals = r));    // never unsubscribed
  }
}
```

**Fix:**

```ts
export class DashboardComponent {
  private readonly api = inject(ClaimsService);
  protected readonly totals = toSignal(
    timer(0, 30_000).pipe(switchMap(() => this.api.getClaims({ page: 1, pageSize: 100 }))),
  );
}
// or keep subscribe(...) with .pipe(takeUntilDestroyed()) in the constructor,
// or takeUntilDestroyed(this.destroyRef) inside ngOnInit
```

**Explanation:** `interval` never completes, so the subscription outlives the component. `toSignal` and `takeUntilDestroyed` unsubscribe when the injection context is destroyed. HttpClient calls complete on their own, but streams like `interval`, `valueChanges` and store selectors do not.

### 10. Bug: `@for` with a Poor `track` Causes Re-Renders

**Task:** Every refresh of the claims list re-creates all rows, and typed text in row inputs disappears.

```html
<!-- Buggy -->
@for (c of claims(); track c) {
  <tr><td>{{ c.claimId }}</td><td><input [value]="c.patientName" /></td></tr>
}
<!-- or: track $index when rows can be inserted, removed or reordered -->
```

**Fix:**

```html
@for (c of claims(); track c.claimId) {
  <tr><td>{{ c.claimId }}</td><td><input [value]="c.patientName" /></td></tr>
}
```

**Explanation:** Each refresh from the API returns new objects, so tracking by object identity treats every row as new and destroys/recreates the DOM. `$index` reuses the wrong rows when order changes. Track by a stable unique ID.

### 11. Bug: `ExpressionChangedAfterItHasBeenCheckedError`

**Task:** Explain and fix the dev-mode error.

```ts
// Buggy: child updates parent state during the parent's check
@Component({ selector: 'app-claims-page', template: `<h1>{{ title }}</h1><app-claims-summary (loaded)="title = $event" />` })
export class ClaimsPageComponent { title = 'Claims'; }

@Component({ selector: 'app-claims-summary', template: `...` })
export class ClaimsSummaryComponent implements AfterViewInit {
  @Output() loaded = new EventEmitter<string>();
  ngAfterViewInit() { this.loaded.emit('Claims (7)'); }   // parent binding already checked
}
```

**Fix options:**

```ts
// 1. Signals: state change schedules a fresh check instead of changing a checked binding mid-cycle
export class ClaimsPageComponent { readonly title = signal('Claims'); }
// template: <h1>{{ title() }}</h1> <app-claims-summary (loaded)="title.set($event)" />

// 2. Better: compute the title in the parent from data it owns
readonly claims = input.required<Claim[]>();
readonly title = computed(() => `Claims (${this.claims().length})`);
```

**Explanation:** In development Angular checks bindings twice; if a value changes between the check and the verification, it throws because the view would be inconsistent. Do not "fix" it with `setTimeout`; move the state so data flows one way (parent → child), or derive it with `computed`.

### 12. Lazy-Loaded Route with a Resolver

**Task:** Load claim details lazily and fetch the claim before the page shows; redirect to `/claims` if it does not exist.

```ts
// claim.resolver.ts
export const claimResolver: ResolveFn<Claim> = route => {
  const router = inject(Router);
  return inject(ClaimsService).getClaim(Number(route.paramMap.get('id'))).pipe(
    catchError(() => of(new RedirectCommand(router.parseUrl('/claims')))),   // v18+
  );
};

// claims.routes.ts
export const CLAIMS_ROUTES: Routes = [
  { path: '', loadComponent: () => import('./claims-list.component').then(m => m.ClaimsListComponent) },
  {
    path: ':id',
    resolve: { claim: claimResolver },
    loadComponent: () => import('./claim-details.component').then(m => m.ClaimDetailsComponent),
  },
];

// app.routes.ts: { path: 'claims', canActivate: [authGuard], loadChildren: () => import('./features/claims/claims.routes').then(m => m.CLAIMS_ROUTES) }
// app.config.ts: provideRouter(routes, withComponentInputBinding())

// claim-details.component.ts
export class ClaimDetailsComponent {
  readonly claim = input.required<Claim>();   // bound from resolved data key 'claim'
}
```

**Explanation:** `loadChildren` and `loadComponent` create separate chunks. The resolver blocks navigation until data arrives (show a global progress bar using router events), and component input binding passes the result straight to the input.

### 13. Signal Input with `computed` Instead of `ngOnChanges`

**Task:** Convert this component to signal inputs.

```ts
// Before
export class ClaimSummaryComponent implements OnChanges {
  @Input() claims: Claim[] = [];
  pendingTotal = 0;
  ngOnChanges() { this.pendingTotal = this.claims.filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0); }
}
```

```ts
// After
export class ClaimSummaryComponent {
  readonly claims = input<Claim[]>([]);
  readonly pendingTotal = computed(() =>
    this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));   // 135000 for sample data
}
```

**Explanation:** `computed` replaces manual recalculation in `ngOnChanges`, is cached, and works with OnPush and zoneless.

## 3. Checklist

- [ ] Explain standalone components, `bootstrapApplication` and `app.config.ts`
- [ ] Use every binding type, including `[attr.x]`, `[class.x]` and `model()` two-way binding
- [ ] Write `@if`, `@for` (with a correct `track`), `@switch`, `@defer` and `@let`
- [ ] Use `input()`, `output()`, `model()`, `viewChild()` and content projection
- [ ] Use `signal`, `computed`, `effect`, `linkedSignal` and a resource API
- [ ] Explain DI scopes, `providedIn: 'root'`, route/component providers and `InjectionToken`
- [ ] Describe lifecycle hooks, `DestroyRef` and `afterNextRender`
- [ ] Explain Default vs OnPush vs zoneless change detection and fix an OnPush bug
- [ ] Configure lazy routes, functional guards, `canMatch` and resolvers
- [ ] Call the Claims API with HttpClient, typed models and `HttpParams`
- [ ] Write auth and error interceptors, including 401 refresh
- [ ] Pick the right flattening operator and prevent subscription leaks
- [ ] Build typed reactive forms with sync, async and cross-field validators
- [ ] Build a SignalStore with optimistic updates
- [ ] Explain SSR, hydration and incremental hydration and what breaks on the server
- [ ] Test components, services (HttpTestingController) and guards with TestBed and Vitest
- [ ] Explain Angular's XSS sanitisation and why guards are not security
- [ ] List performance techniques: lazy loading, `@defer`, OnPush, `track`, virtual scroll, `NgOptimizedImage`
- [ ] Summarise what changed in v17 to v21 and how to migrate legacy code
- [ ] Build, deploy and monitor the Claims Portal
