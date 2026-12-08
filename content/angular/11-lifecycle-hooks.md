# Lifecycle Hooks

Angular creates, updates and destroys components, and calls hook methods at each stage. This page explains the order, what each hook is for, the modern signal-based alternatives, cleanup with `DestroyRef`, DOM work with `afterNextRender`, and common mistakes.

## 1. The Lifecycle at a Glance

A component's life: Angular instantiates the class, sets inputs, renders the template, checks it on every change detection pass, and finally destroys it (for example when `@if` turns false or the route changes).

```mermaid
flowchart TD
    A["constructor"] --> B["ngOnChanges (if inputs bound)"]
    B --> C["ngOnInit (once)"]
    C --> D["ngDoCheck"]
    D --> E["ngAfterContentInit (once)"]
    E --> F["ngAfterContentChecked"]
    F --> G["ngAfterViewInit (once)"]
    G --> H["ngAfterViewChecked"]
    H --> R["afterNextRender / afterEveryRender callbacks"]
    R -->|"next change detection"| B2["ngOnChanges (if an input changed)"]
    B2 --> D2["ngDoCheck"]
    D2 --> F2["ngAfterContentChecked"]
    F2 --> H2["ngAfterViewChecked"]
    H2 --> R
    H2 -->|"removed from DOM"| Z["ngOnDestroy / DestroyRef callbacks"]
```

**First pass:** constructor, `ngOnChanges`, `ngOnInit`, `ngDoCheck`, `ngAfterContentInit`, `ngAfterContentChecked`, `ngAfterViewInit`, `ngAfterViewChecked`.
**Every later pass:** `ngOnChanges` (only if a bound input changed), `ngDoCheck`, `ngAfterContentChecked`, `ngAfterViewChecked`.
**End:** `ngOnDestroy`.

Hooks are optional. Implement the matching interface (`OnInit`, `OnDestroy`, ...) so the compiler catches typos like `ngOninit`.

```ts
import { Component, OnInit, OnDestroy } from '@angular/core';

export class ClaimsListComponent implements OnInit, OnDestroy {
  ngOnInit() { /* ... */ }
  ngOnDestroy() { /* ... */ }
}
```

## 2. What Each Hook Is For

| Hook | Runs | Use for | Modern alternative |
| --- | --- | --- | --- |
| `constructor` | Once, when the class is created | `inject()`, field initialisers, creating signals/effects | Same |
| `ngOnChanges(changes)` | Before `ngOnInit` and whenever a bound input changes | Reacting to input changes | `computed`/`effect` on signal inputs |
| `ngOnInit` | Once, after first `ngOnChanges` | Initial work that needs inputs (start loading) | Constructor + signal inputs, or `httpResource` |
| `ngDoCheck` | Every change detection pass | Custom change detection (rare) | Signals; avoid |
| `ngAfterContentInit` | Once, after projected content is initialised | Reading `@ContentChild` results | `contentChild()` signal |
| `ngAfterContentChecked` | After each check of projected content | Rare | Avoid |
| `ngAfterViewInit` | Once, after the view and child views are created | Reading `@ViewChild` results | `viewChild()` + `afterNextRender` |
| `ngAfterViewChecked` | After each check of the view | Rare | Avoid |
| `ngOnDestroy` | Once, before destruction | Cleanup: unsubscribe, clear timers, detach listeners | `DestroyRef.onDestroy`, `takeUntilDestroyed` |

The "Checked" hooks and `ngDoCheck` run very often. Keep them empty or trivial; heavy code there slows the whole app.

Directives have the same hooks except the view-related ones (they have no template of their own). Services have only `ngOnDestroy`.

## 3. `ngOnChanges` and `SimpleChanges`

`ngOnChanges` receives a map of the inputs that changed, with previous and current values.

```ts
import { Component, Input, OnChanges, SimpleChanges } from '@angular/core';

@Component({
  selector: 'app-claim-summary-legacy',
  template: `<p>{{ claim.patientName }}: {{ label }}</p>`,
})
export class ClaimSummaryLegacyComponent implements OnChanges {
  @Input({ required: true }) claim!: Claim;
  @Input() showApproved = false;
  label = '';

  ngOnChanges(changes: SimpleChanges) {
    if (changes['claim']) {
      const { previousValue, currentValue, firstChange } = changes['claim'];
      console.log(firstChange ? 'first claim' : `claim ${previousValue.claimId} -> ${currentValue.claimId}`);
    }
    // recompute derived value whenever either input changes
    this.label = this.showApproved && this.claim.approvedAmount != null
      ? `approved ${this.claim.approvedAmount}`
      : `claimed ${this.claim.amount}`;
  }
}
```

Key facts:

- Only fires for **input bindings set by the parent template**. Setting a field in code or mutating the object (`claim.status = 'Approved'`) does not trigger it; the reference must change.
- `SimpleChanges` is typed loosely (`changes['claim']`). Recent versions accept a generic `SimpleChanges<this>` for typed keys (hedge by version).
- It does fire for signal inputs too, but you rarely need it with them.

**Modern alternative: signal inputs + `computed`/`effect`**

```ts
@Component({
  selector: 'app-claim-summary',
  template: `<p>{{ claim().patientName }}: {{ label() }}</p>`,
})
export class ClaimSummaryComponent {
  claim = input.required<Claim>();
  showApproved = input(false);

  label = computed(() => {
    const c = this.claim();
    return this.showApproved() && c.approvedAmount != null ? `approved ${c.approvedAmount}` : `claimed ${c.amount}`;
  });

  constructor() {
    effect(() => console.log('claim changed to', this.claim().claimId));   // side effect on change
  }
}
```

No `SimpleChanges` bookkeeping, no `!` definite-assignment, and the derived value updates whenever either input changes. If you need the previous value, use `linkedSignal` with `source`/`computation` (the computation receives `previous`).

## 4. `ngOnInit` vs Constructor

| | Constructor | `ngOnInit` |
| --- | --- | --- |
| Called by | JavaScript `new` (via Angular) | Angular, after first `ngOnChanges` |
| Decorator inputs (`@Input`) available | No (still default values) | Yes |
| Signal inputs readable | No: reading `input.required()` throws `NG0950` | Yes |
| `inject()` allowed | Yes | No (outside injection context) |
| Typical content | `inject()`, signals, `computed`, `effect`, `toSignal` | Start work that needs input values |

```ts
export class ClaimDetailsComponent implements OnInit {
  private claimsService = inject(ClaimsService);          // constructor phase: fine
  claimId = input.required<number>();
  claim = signal<Claim | null>(null);

  // constructor() { this.claimsService.getClaim(this.claimId()) }  // NG0950: input not set yet

  ngOnInit() {
    this.claimsService.getClaim(this.claimId()).subscribe(c => this.claim.set(c));   // inputs ready
  }
}
```

That component only loads once; if the route reuses it with a different `claimId`, it will not reload. The reactive version handles changes automatically:

```ts
claim = httpResource<Claim>(() => `${environment.apiUrl}/api/claims/${this.claimId()}`);   // reloads on change
```

**Coming from C#:** keep the constructor for dependencies (like ASP.NET Core constructors) and avoid calling APIs there. `ngOnInit` is closer to Blazor's `OnInitializedAsync` / `OnParametersSet`.

## 5. Cleanup: `ngOnDestroy`, `DestroyRef`, `takeUntilDestroyed`

Anything that outlives the component unless stopped must be cleaned up: subscriptions to long-lived Observables, `setInterval`, `addEventListener` on `window`/`document`, WebSocket connections, third-party widgets.

**Classic `ngOnDestroy`**

```ts
export class PendingTickerComponent implements OnInit, OnDestroy {
  private sub?: Subscription;
  private timer?: ReturnType<typeof setInterval>;

  ngOnInit() {
    this.sub = this.claimsService.pendingChanges$.subscribe(n => this.count.set(n));
    this.timer = setInterval(() => this.refresh(), 30_000);
  }

  ngOnDestroy() {
    this.sub?.unsubscribe();
    clearInterval(this.timer);
  }
}
```

**`DestroyRef.onDestroy`** registers cleanup next to the setup code, and works in services, directives and plain functions:

```ts
import { DestroyRef, inject } from '@angular/core';

export class PendingTickerComponent {
  constructor() {
    const id = setInterval(() => this.refresh(), 30_000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
  }
}
```

**`takeUntilDestroyed`** (from `@angular/core/rxjs-interop`) completes an Observable when the component is destroyed:

```ts
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

export class ClaimsListComponent {
  private claimsService = inject(ClaimsService);
  private destroyRef = inject(DestroyRef);

  constructor() {
    // in an injection context: no argument needed
    this.claimsService.pendingChanges$.pipe(takeUntilDestroyed()).subscribe(n => this.count.set(n));
  }

  ngOnInit() {
    // outside an injection context: pass the DestroyRef
    interval(30_000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.refresh());
  }
}
```

**Which subscriptions need cleanup?**

| Source | Leaks if not cleaned? |
| --- | --- |
| `HttpClient` requests | No (complete after one response), but cancel if you want to abort on navigation |
| `async` pipe, `toSignal` | No (auto) |
| `interval`, `fromEvent`, `Subject`/`BehaviorSubject` in a root service | Yes |
| Router events, `ActivatedRoute` params | Activated route ones are cleaned by the router; `router.events` should be cleaned |
| Form `valueChanges` on the component's own form | Usually no (dies with the form), but cleaning is harmless |
| `effect()` created in the component | No (auto) |

Rule: prefer `async`/`toSignal`/`httpResource`; when you must `subscribe`, add `takeUntilDestroyed()`.

## 6. `afterNextRender` and `afterEveryRender` for DOM Work

Angular may run on the server (SSR) where there is no DOM, and it updates the DOM during change detection. The render hooks run **after Angular has finished updating the DOM**, and **only in the browser**.

```ts
import { Component, ElementRef, afterNextRender, afterEveryRender, viewChild, input } from '@angular/core';

@Component({
  selector: 'app-claims-chart',
  template: `<canvas #chart width="400" height="200"></canvas>`,
})
export class ClaimsChartComponent {
  claims = input.required<Claim[]>();
  canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('chart');
  private chart?: ChartLike;

  constructor() {
    // once, after first render: create the third-party widget
    afterNextRender({
      write: () => { this.chart = createChart(this.canvas().nativeElement, this.claims()); },
    });

    // after every render: measure (read phase) - use sparingly
    afterEveryRender({
      read: () => console.log('canvas width', this.canvas().nativeElement.offsetWidth),
    });
  }
}
```

**`afterRenderEffect`** combines the two: it runs after render, but only when the signals it reads change.

```ts
constructor() {
  afterRenderEffect(() => {
    this.chart?.update(this.claims());       // reruns when claims() changes, after the DOM is updated
  });
}
```

- Phases `earlyRead`, `write`, `mixedReadWrite`, `read` let Angular batch DOM reads and writes to avoid layout thrashing. Prefer `read` and `write` over `mixedReadWrite`.
- Must be called in an injection context (constructor).
- They are not tied to a specific component's checks; they run after the whole app renders.

**Version hedge:** `afterRender` and `afterNextRender` arrived in v16.2 (developer preview). In v19 the phase API moved to the object form shown above. In v20 `afterRender` was **renamed to `afterEveryRender`**, and `afterRenderEffect` and the render hooks were marked stable. Older docs and code use `afterRender(fn, { phase: AfterRenderPhase.Write })`.

`ngAfterViewInit` still works for reading view queries, but it also runs on the server, so DOM APIs there can crash SSR.

## 7. Common Mistakes

**1. Touching the DOM too early**

```ts
searchBox = viewChild<ElementRef>('search');
constructor() { this.searchBox()?.nativeElement.focus(); }   // undefined: view not created yet
ngOnInit() { this.searchBox()?.nativeElement.focus(); }      // still not rendered (unless static legacy query)
// Fix
constructor() { afterNextRender(() => this.searchBox()?.nativeElement.focus()); }
```

**2. Leaking subscriptions**

```ts
ngOnInit() {
  this.notifications.claimUpdated$.subscribe(c => this.replace(c));   // root Subject: lives forever
}
// every visit to the page adds another subscriber; handlers run on destroyed components
// Fix: .pipe(takeUntilDestroyed(this.destroyRef)) or toSignal(...)
```

**3. Expecting `ngOnChanges` for mutations**

```ts
this.claim.status = 'Approved';                      // child's ngOnChanges does not fire
this.claim = { ...this.claim, status: 'Approved' };  // fires: new reference
```

**4. Changing bound state in `ngAfterViewInit`**

```ts
ngAfterViewInit() { this.title = 'Loaded'; }   // dev mode: NG0100 ExpressionChangedAfterItHasBeenCheckedError
```

The view was already checked with the old value. Set it earlier (constructor/`ngOnInit`), use a signal (which schedules another render), or move it into `afterNextRender` with a signal write.

**5. Heavy work in `ngDoCheck` / `ngAfterViewChecked`**: they run on every change detection pass app-wide. Use signals or OnPush instead.

**6. Using `inject()` inside `ngOnInit`**: throws `NG0203`. Inject in field initialisers.

**7. Assuming `ngOnDestroy` runs on browser refresh or tab close**: it does not. Use `window` `beforeunload` / `pagehide` for that.

## 8. Lifecycle with Parents and Children

For a `ClaimsListComponent` containing `ClaimsTableComponent`:

```text
ClaimsList ngOnInit
ClaimsList ngDoCheck
ClaimsList ngAfterContentInit
ClaimsList ngAfterContentChecked
  ClaimsTable ngOnChanges   (claims input)
  ClaimsTable ngOnInit
  ClaimsTable ngDoCheck
  ClaimsTable ngAfterContentInit
  ClaimsTable ngAfterContentChecked
  ClaimsTable ngAfterViewInit
  ClaimsTable ngAfterViewChecked
ClaimsList ngAfterViewInit      (after all children's views are ready)
ClaimsList ngAfterViewChecked
on destroy: ClaimsTable ngOnDestroy, then ClaimsList ngOnDestroy
```

Constructors run when each view is created, which is before any hook of that component; do not rely on exact constructor ordering between parent and child. The parent's `ngAfterViewInit` runs after its children are fully initialised, which is why view queries are ready there. Children created inside `@if` or `@defer` are initialised later, when the block renders.

## 9. Angular Hooks vs React `useEffect`

| Angular | React | Notes |
| --- | --- | --- |
| `constructor` | Function body (first render) | Angular runs it once; React runs the body every render |
| `ngOnInit` | `useEffect(() => {...}, [])` | Angular's runs before first render; React's after |
| `ngOnChanges` / `effect` on inputs | `useEffect(() => {...}, [prop])` | Signals track deps automatically |
| `computed` | `useMemo` | |
| `ngOnDestroy` / `DestroyRef.onDestroy` | Cleanup returned from `useEffect(..., [])` | |
| `afterNextRender` | `useLayoutEffect` / `useEffect` with `[]` | Both run after DOM commit; Angular's skip SSR |
| `afterRenderEffect` | `useEffect` with deps touching the DOM | |
| `ngAfterViewInit` + `viewChild` | `useRef` + `useEffect` | |
| No equivalent needed | Strict Mode double-invoking effects in dev | Angular does not double-run hooks |

The biggest difference: a React component function re-runs on every render, so effects need dependency arrays. An Angular class is instantiated once; hooks run at defined points, and signals handle "re-run when X changes".

## 10. Practice

**1. Log the order.** Implement all hooks in a `HookLoggerComponent` with `console.log` and place it inside `@if (show())`. Toggle `show` and record the output.

```ts
export class HookLoggerComponent implements OnChanges, OnInit, DoCheck, AfterContentInit,
  AfterContentChecked, AfterViewInit, AfterViewChecked, OnDestroy {
  name = input('logger');
  constructor() { console.log('constructor'); }
  ngOnChanges() { console.log('ngOnChanges'); }
  ngOnInit() { console.log('ngOnInit'); }
  ngDoCheck() { console.log('ngDoCheck'); }
  ngAfterContentInit() { console.log('ngAfterContentInit'); }
  ngAfterContentChecked() { console.log('ngAfterContentChecked'); }
  ngAfterViewInit() { console.log('ngAfterViewInit'); }
  ngAfterViewChecked() { console.log('ngAfterViewChecked'); }
  ngOnDestroy() { console.log('ngOnDestroy'); }
}
```

**2. Replace `ngOnChanges`.** Convert a legacy component computing `isHighValue = claim.amount > 100000` in `ngOnChanges` to signals.

```ts
claim = input.required<Claim>();
isHighValue = computed(() => this.claim().amount > 100000);    // true for 1002 and 1005
```

**3. Auto-refresh with cleanup.** Refresh the pending count every 30 seconds without leaking.

```ts
constructor() {
  interval(30_000).pipe(takeUntilDestroyed()).subscribe(() => this.claimsService.getClaims({ status: 'Pending' }).subscribe());
}
```

**4. Focus after render.** Focus the patient name field on the New Claim page, SSR-safe.

```ts
name = viewChild.required<ElementRef<HTMLInputElement>>('patient');
constructor() { afterNextRender(() => this.name().nativeElement.focus()); }
```

**5. Window listener.** Track window width in a signal and remove the listener on destroy.

```ts
width = signal(0);
constructor() {
  const destroyRef = inject(DestroyRef);             // inject here, not inside the callback
  afterNextRender(() => {
    const onResize = () => this.width.set(window.innerWidth);
    onResize();
    window.addEventListener('resize', onResize);
    destroyRef.onDestroy(() => window.removeEventListener('resize', onResize));
  });
}
// Simpler alternative: host: { '(window:resize)': 'width.set($any($event.target).innerWidth)' }
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Order: constructor, `ngOnChanges`, `ngOnInit`, `ngDoCheck`, `ngAfterContentInit`, `ngAfterContentChecked`, `ngAfterViewInit`, `ngAfterViewChecked`, `ngOnDestroy`.
- `ngOnChanges` fires only when a parent rebinds an input with a new value/reference.
- Signal inputs + `computed`/`effect` replace most `ngOnChanges` and much `ngOnInit` logic.
- Constructor: `inject()` and reactive setup. `ngOnInit`: first point where inputs are readable.
- Clean up with `DestroyRef.onDestroy` or `takeUntilDestroyed()`; prefer `async`/`toSignal` to manual subscriptions.
- DOM work goes in `afterNextRender` / `afterEveryRender` / `afterRenderEffect`, which run only in the browser after rendering.
- `afterRender` was renamed `afterEveryRender` in v20; older code uses the `phase` option.
- Avoid heavy logic in `ngDoCheck` and the `*Checked` hooks.
- Children initialise before the parent's `ngAfterViewInit`; children are destroyed before parents.

**Cheat sheet**

```ts
export class ClaimDetailsComponent implements OnInit {
  private svc = inject(ClaimsService);
  private destroyRef = inject(DestroyRef);
  claimId = input.required<number>();
  label = computed(() => `Claim ${this.claimId()}`);                 // instead of ngOnChanges
  box = viewChild<ElementRef<HTMLInputElement>>('box');

  constructor() {
    effect(() => console.log('id', this.claimId()));
    this.svc.updates$.pipe(takeUntilDestroyed()).subscribe();
    const t = setInterval(() => {}, 30_000);
    this.destroyRef.onDestroy(() => clearInterval(t));
    afterNextRender({ write: () => this.box()?.nativeElement.focus() });
    afterRenderEffect(() => this.chart?.update(this.claimId()));
  }

  ngOnInit() { /* inputs ready; no inject() here */ }
  ngOnChanges(c: SimpleChanges) { if (c['claimId'] && !c['claimId'].firstChange) { /* legacy */ } }
  private chart?: { update(id: number): void };
}
```

**Checklist**

- [ ] Recite the hook order for first render and later passes
- [ ] Use `SimpleChanges` in a legacy component and convert it to `computed`
- [ ] Explain why reading a required signal input in the constructor throws
- [ ] Clean up an interval with `DestroyRef.onDestroy`
- [ ] Use `takeUntilDestroyed()` with and without an injection context
- [ ] Focus an element with `afterNextRender`
- [ ] Update a third-party widget with `afterRenderEffect`
- [ ] Reproduce and fix `ExpressionChangedAfterItHasBeenCheckedError`

**Interview questions (short answers)**

1. **What is the order of lifecycle hooks?** constructor, ngOnChanges, ngOnInit, ngDoCheck, ngAfterContentInit, ngAfterContentChecked, ngAfterViewInit, ngAfterViewChecked, ngOnDestroy.
2. **Constructor vs `ngOnInit`?** Constructor for DI and setup; `ngOnInit` runs after inputs are set.
3. **When does `ngOnChanges` run?** Before `ngOnInit` and whenever a template-bound input gets a new value/reference.
4. **Does mutating an input object trigger `ngOnChanges`?** No; only a new reference does.
5. **What replaces `ngOnChanges` with signal inputs?** `computed` for derived values and `effect` for side effects.
6. **`ngAfterContentInit` vs `ngAfterViewInit`?** Content = projected `<ng-content>` children; view = the component's own template children.
7. **Why avoid `ngDoCheck`?** It runs on every change detection pass; expensive code there hurts performance.
8. **How do you avoid subscription leaks?** `async` pipe, `toSignal`, or `takeUntilDestroyed()`; otherwise unsubscribe in `ngOnDestroy`.
9. **What is `DestroyRef`?** An injectable handle whose `onDestroy` registers cleanup when the component, directive, service or injector is destroyed.
10. **Why use `afterNextRender` instead of `ngAfterViewInit` for DOM work?** It runs only in the browser after rendering, so it is SSR-safe and supports read/write phases.
11. **What is `afterRenderEffect`?** A render hook that reruns after render only when the signals it reads change.
12. **What was `afterRender` renamed to?** `afterEveryRender` (v20).
13. **What causes NG0100 (ExpressionChanged...)?** Changing a bound value after it was checked in the same pass, e.g. in `ngAfterViewInit`; dev-mode only check.
14. **Is `ngOnDestroy` called when the tab closes?** No; use `beforeunload`/`pagehide` for that.
15. **How does `ngOnInit` compare to React's `useEffect(..., [])`?** Both run once, but `ngOnInit` runs before the first render while `useEffect` runs after the commit.
