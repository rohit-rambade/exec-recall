# Performance Optimization

How to find and fix slow Angular code: measuring with the right tools, OnPush and zoneless change detection, signals, list tracking, lazy loading and `@defer`, bundle budgets and analysis, optimised images, virtual scrolling, running heavy code outside Angular, and avoiding memory leaks.

## 1. Measure First

Do not guess. Most Angular apps are fast enough; the slow parts are usually one big list, one heavy third-party library, or a huge initial bundle. Find which before changing code.

| Tool | Answers | How |
| --- | --- | --- |
| **Angular DevTools** (browser extension) | Which components run change detection, how long each takes, what triggered it | Profiler tab → Record → interact → Stop; also shows the component tree, signal graph and injector tree (newer versions) |
| **Chrome DevTools Performance panel** | Long tasks, scripting vs layout vs paint, INP problems | Record while interacting; look for red long-task markers over 50 ms |
| **Lighthouse** | Load performance: LCP, CLS, TBT, bundle size warnings | DevTools → Lighthouse, use a production build |
| **Network panel** | Bundle and chunk sizes, waterfall, caching | Filter JS; check lazy chunks load only when needed |
| **Bundle analyser** | What is inside each bundle | Section 7 |

**Rules for measuring**

- Always measure a **production build** (`ng build` then serve `dist/`), not `ng serve`. Dev mode runs extra checks (such as the second "checkNoChanges" pass) and is slower.
- Use CPU throttling (4x slowdown) in Chrome to see what a mid-range laptop or phone experiences.
- Fix the biggest measured problem, then measure again.

**Core Web Vitals to watch:** LCP (Largest Contentful Paint, load speed), INP (Interaction to Next Paint, responsiveness), CLS (Cumulative Layout Shift, visual stability).

## 2. OnPush Everywhere, and Zoneless

Change Detection covered the mechanics. The performance summary:

- **Default strategy (Zone.js apps):** after any event, timer or HTTP response, Angular checks every component in the tree.
- **OnPush:** a component is checked only when an input reference changes, an event fires inside it, a signal it reads changes, an `async` pipe emits, or it is marked dirty. Whole subtrees get skipped.
- **Zoneless:** no Zone.js monkey-patching at all. Angular refreshes only when something notifies it (signals, `markForCheck`, events in templates, `async` pipe). Stable in v20; new projects in v21 are zoneless by default (hedge: check your CLI version).

```ts
// Every component
@Component({
  selector: 'app-claims-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './claims-list.component.html',
})
export class ClaimsListComponent {}
```

```ts
// src/app/app.config.ts: opting in to zoneless on an existing app
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),   // v20+ name; v18-19 used provideExperimentalZonelessChangeDetection()
    // ...
  ],
};
// Then remove "zone.js" from "polyfills" in angular.json
```

**Benefits of zoneless:** smaller bundle (no Zone.js, roughly 30 KB raw), no patched async APIs, fewer pointless checks, clearer stack traces.

**Requirements:** components must already be OnPush-compatible: state in signals or `async` pipe, no mutating objects and expecting the view to update.

Set OnPush as the default for generated components:

```json
// angular.json
"schematics": {
  "@schematics/angular:component": { "changeDetection": "OnPush" }
}
```

## 3. Signals for Fine-Grained Updates

Signals tell Angular exactly which views read the changed value. With OnPush or zoneless, only those views are refreshed.

```ts
export class ClaimsListComponent {
  private store = inject(ClaimsStore);

  claims = this.store.claims;                       // Signal<Claim[]>
  statusFilter = signal<ClaimStatus | 'All'>('All');

  visible = computed(() => {                        // memoised: recomputes only when inputs change
    const f = this.statusFilter();
    return f === 'All' ? this.claims() : this.claims().filter((c) => c.status === f);
  });

  pendingTotal = computed(() =>
    this.claims().filter((c) => c.status === 'Pending').reduce((s, c) => s + c.amount, 0),
  );                                                // 135000 for the sample data
}
```

- `computed` caches its value, so reading `visible()` ten times in a template does one filter.
- Immutable updates (`update(list => [...list, x])`) are required; mutating an array inside a signal does not notify readers.
- Use `untracked()` inside `effect`/`computed` to read a value without depending on it.

**Angular vs React:** a `computed` is like `useMemo` with automatic dependency tracking; there is no dependency array to get wrong. And no component re-renders: only the bindings that read the signal update.

## 4. `@for` with a Proper `track`

`track` tells Angular how to identify items so it can reuse DOM nodes when the array changes.

```html
@for (c of visible(); track c.claimId) {
  <tr>
    <td>{{ c.claimId }}</td>
    <td>{{ c.patientName }}</td>
    <td><app-status-badge [status]="c.status" /></td>
  </tr>
} @empty {
  <tr><td colspan="3">No claims</td></tr>
}
```

| `track` expression | Effect when the list is refetched |
| --- | --- |
| `track c.claimId` | Rows with the same id are reused; only changed rows update. Best. |
| `track $index` | Fine for static lists; wrong for reordering or inserting, and can keep stale state in rows |
| `track c` (object identity) | After a refetch every object is new, so every row is destroyed and recreated |

Older code: `*ngFor="let c of claims; trackBy: trackById"` with a `trackBy` function. Without `trackBy`, `*ngFor` tracks by identity and rebuilds all rows after a refetch.

## 5. Avoid Function Calls in Templates

A plain method call in a template runs on **every** change detection pass for that component.

```html
<!-- Bad: runs formatAmount for every row on every check -->
<td>{{ formatAmount(c.amount) }}</td>
<td>{{ getTotal() }}</td>
```

```html
<!-- Good: a pure pipe runs only when its input changes -->
<td>{{ c.amount | inr }}</td>

<!-- Good: a computed signal is cached -->
<td>{{ total() }}</td>
```

- Calling a **signal** (`total()`) is fine: it just returns a cached value.
- **Pure pipes** (the default) are memoised by input reference.
- Cheap getters (`isAdmin()` returning a field) are harmless; the problem is work like filtering, sorting, date formatting or regex inside a method.
- With OnPush the cost is smaller (fewer checks), but still pay attention in big tables.

**Coming from C#:** think of a template method call as a property getter that WPF re-evaluates on every binding refresh; move expensive logic to a cached value.

## 6. Lazy-Loaded Routes and `@defer`

**Lazy routes** split each feature into its own chunk, loaded only when the user navigates there.

```ts
// src/app/app.routes.ts
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'claims' },
  { path: 'login', loadComponent: () => import('./core/login/login.component').then((m) => m.LoginComponent) },
  {
    path: 'claims',
    canActivate: [authGuard],
    loadChildren: () => import('./features/claims/claims.routes').then((m) => m.CLAIMS_ROUTES),
  },
  {
    path: 'reports',
    loadComponent: () => import('./features/reports/reports.component').then((m) => m.ReportsComponent),
  },
];
```

```ts
// Optional: preload lazy chunks after the app is idle
provideRouter(routes, withPreloading(PreloadAllModules));
```

**`@defer`** (v17+) lazy-loads part of a template. The deferred components, directives and pipes go into a separate chunk.

```html
<!-- Charting library loads only when the panel scrolls into view -->
@defer (on viewport; prefetch on idle) {
  <app-claims-chart [claims]="claims()" />
} @placeholder (minimum 300ms) {
  <div class="chart-skeleton"></div>
} @loading (after 150ms) {
  <p>Loading chart...</p>
}
```

| Trigger | Loads when |
| --- | --- |
| `on idle` (default) | Browser is idle |
| `on viewport` | Placeholder enters the viewport |
| `on interaction` / `on hover` | User clicks or hovers the placeholder |
| `on timer(2s)` | After a delay |
| `when cond()` | A condition becomes true |

Good candidates: charts, rich text editors, maps, PDF viewers, admin-only panels, anything below the fold. Details are on the Dynamic Components & Deferrable Views page.

## 7. Bundle Budgets and Bundle Analysis

**Budgets** fail or warn the build when bundles grow past limits.

```json
// angular.json → projects.claims-portal-ng.architect.build.configurations.production
"budgets": [
  { "type": "initial", "maximumWarning": "500kB", "maximumError": "1MB" },
  { "type": "anyComponentStyle", "maximumWarning": "4kB", "maximumError": "8kB" },
  { "type": "anyLazyChunk", "maximumWarning": "200kB" }
]
```

| Budget type | Measures |
| --- | --- |
| `initial` | JS + CSS needed to boot the app |
| `anyComponentStyle` | Each component's stylesheet |
| `anyScript` / `any` | Each script / each file |
| `anyLazyChunk` | Each lazy chunk (hedge: check support in your version) |
| `bundle` | A named bundle |

Sizes are measured before compression; Gzip/Brotli on the server typically shrinks JS to 25-35%.

**Analysing what is in the bundle**

```bash
# esbuild-based builder (application builder, default since v17)
ng build --stats-json
# produces dist/claims-portal-ng/stats.json (esbuild metafile)
# Upload it to https://esbuild.github.io/analyze/ (runs in the browser)

# Alternative: source-map-explorer
ng build --source-map
npx source-map-explorer "dist/claims-portal-ng/browser/*.js"
```

Common findings and fixes:

| Finding | Fix |
| --- | --- |
| `moment` with all locales | Use `date-fns` or the built-in `DatePipe` / `Intl` |
| Whole `lodash` | Import single functions (`lodash-es/debounce`) or write native code |
| Chart library in `main` | Move into `@defer` or a lazy route |
| Material modules everywhere | Import only the components used (standalone imports do this naturally) |
| Polyfills not needed | Remove from `polyfills` (including `zone.js` when zoneless) |
| CommonJS warnings | Find an ES module alternative; CommonJS blocks tree-shaking |

## 8. `NgOptimizedImage`

`NgOptimizedImage` (the `ngSrc` directive) enforces image best practices: width/height to prevent layout shift, lazy loading by default, priority hints for the LCP image, and `srcset` generation.

```ts
import { NgOptimizedImage } from '@angular/common';

@Component({
  selector: 'app-header',
  imports: [NgOptimizedImage],
  template: `
    <!-- Above the fold: LCP candidate -->
    <img ngSrc="/assets/logo.png" width="160" height="40" priority alt="Claims Portal" />

    <!-- Hospital photo: lazy by default, responsive -->
    <img ngSrc="/assets/hospitals/city-care.jpg" width="800" height="450"
         sizes="(max-width: 768px) 100vw, 50vw" alt="City Care Hospital" />

    <!-- Fill mode: size from the parent (parent must be position: relative) -->
    <div class="banner"><img ngSrc="/assets/banner.jpg" fill alt="" /></div>
  `,
})
export class HeaderComponent {}
```

- `priority` sets `fetchpriority="high"` and eager loading; Angular warns in dev mode if the LCP image lacks it.
- `width`/`height` are required (or `fill`); they reserve space and stop CLS.
- With an image CDN loader (`provideImgixLoader`, `provideCloudinaryLoader`, etc.) it generates resized `srcset` URLs.
- Use `placeholder` for a blurred preview (v17+, works best with a loader).

## 9. Virtual Scrolling for Long Lists

Rendering 5,000 claim rows creates 5,000 DOM rows. Virtual scrolling renders only the rows in view plus a small buffer.

```ts
import { ScrollingModule } from '@angular/cdk/scrolling';

@Component({
  selector: 'app-claims-virtual-list',
  imports: [ScrollingModule, StatusBadgeComponent, InrPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <cdk-virtual-scroll-viewport itemSize="48" class="viewport">
      <div *cdkVirtualFor="let c of claims(); trackBy: trackById" class="row">
        <span>{{ c.claimId }}</span>
        <span>{{ c.patientName }}</span>
        <span>{{ c.amount | inr }}</span>
        <app-status-badge [status]="c.status" />
      </div>
    </cdk-virtual-scroll-viewport>
  `,
  styles: `
    .viewport { height: 600px; }
    .row { height: 48px; display: grid; grid-template-columns: 80px 1fr 140px 100px; align-items: center; }
  `,
})
export class ClaimsVirtualListComponent {
  claims = input.required<Claim[]>();
  trackById = (_: number, c: Claim) => c.claimId;
}
```

- `itemSize` must match the real row height in pixels (fixed-size strategy).
- The viewport needs an explicit height.
- `*cdkVirtualFor` still uses the structural directive syntax (there is no `@for` equivalent yet).
- Alternatives: server-side **pagination** (the Claims API already supports `page`/`pageSize`) is often simpler and better for users who need to find a specific claim. Use virtual scrolling for long scrolling feeds or pickers.
- Native HTML tables do not virtualise easily; use a grid of divs with ARIA roles, or paginate.

## 10. `runOutsideAngular` for Heavy Third-Party Code

In **Zone.js apps**, every `setTimeout`, `requestAnimationFrame`, `mousemove` or `scroll` listener triggers change detection. A charting or map library that fires these constantly can cause hundreds of pointless checks per second.

```ts
import { Component, ElementRef, NgZone, afterNextRender, inject, viewChild, signal } from '@angular/core';

@Component({
  selector: 'app-claims-map',
  template: `<div #map class="map"></div><p>Selected: {{ selected() ?? 'none' }}</p>`,
})
export class ClaimsMapComponent {
  private zone = inject(NgZone);
  private mapEl = viewChild.required<ElementRef<HTMLDivElement>>('map');
  selected = signal<string | null>(null);

  constructor() {
    afterNextRender(() => {
      this.zone.runOutsideAngular(() => {
        const map = createHeavyMap(this.mapEl().nativeElement);   // its listeners won't trigger CD
        map.on('marker-click', (name: string) => {
          this.zone.run(() => this.selected.set(name));            // re-enter only when state changes
        });
      });
    });
  }
}
```

- `runOutsideAngular`: code and its async callbacks do not notify Angular.
- `zone.run`: re-enter when you need the view to update. With signals in OnPush/zoneless apps, setting a signal already schedules an update, so `zone.run` matters mostly in Default-strategy components.
- In **zoneless apps** this is unnecessary: third-party events do not trigger change detection at all.
- `afterNextRender` runs only in the browser (not during SSR), which is right for DOM libraries.

## 11. Memory Leaks from Subscriptions

A component that subscribes to a long-lived observable and never unsubscribes keeps itself (and its DOM) alive after it is destroyed, and keeps running callbacks.

```ts
// Leaky: interval keeps running after navigation away
ngOnInit() {
  interval(30_000).pipe(switchMap(() => this.api.getClaims())).subscribe((r) => this.claims.set(r.items));
}
```

**Fixes, in order of preference**

```ts
// 1. Don't subscribe: use toSignal or the async pipe (auto cleanup)
claims = toSignal(
  timer(0, 30_000).pipe(switchMap(() => this.api.getClaims())),
  { initialValue: null },
);

// 2. takeUntilDestroyed (v16+), in an injection context or with a DestroyRef
private destroyRef = inject(DestroyRef);
ngOnInit() {
  this.route.paramMap
    .pipe(takeUntilDestroyed(this.destroyRef))
    .subscribe((p) => this.load(+p.get('id')!));
}

// 3. Older style: a Subject + takeUntil in ngOnDestroy
```

**Other leak sources**

- `addEventListener` on `window`/`document` without removal: use `(window:resize)` host listeners or `Renderer2.listen` (returns an unlisten function) or `DestroyRef.onDestroy`.
- `setInterval` without `clearInterval`.
- Root services that store references to components or DOM elements.
- `effect`s created with `{ manualCleanup: true }` or outside an injection context and never destroyed.

`HttpClient` observables complete after one response, so a single `get().subscribe()` does not leak, but it can still set state on a destroyed component if the response arrives late.

**Finding leaks:** Chrome DevTools → Memory → take a heap snapshot, navigate away and back several times, take another, and search for `ClaimsListComponent`: the count should not keep growing.

## 12. SSR and Hydration for First Paint (Pointer)

For public, content-heavy pages, server-side rendering sends real HTML, so users see content before JavaScript loads, which improves LCP. Hydration then attaches Angular to that HTML without re-rendering it. Incremental hydration (`@defer (hydrate on viewport)`) delays even the JavaScript for parts of the page. See Server-Side Rendering & Hydration. For an internal, login-only claims portal, lazy loading and a small initial bundle usually matter more.

## 13. Performance Checklist

| Area | Check | Typical win |
| --- | --- | --- |
| Change detection | OnPush on every component; consider zoneless | Fewer checks per event |
| State | Signals and `computed` for derived values | Fine-grained updates |
| Lists | `track` by id; paginate or virtual scroll big lists | Fewer DOM operations |
| Templates | No heavy method calls; pure pipes / computed | Less CPU per check |
| Loading | Lazy routes, `@defer` for heavy widgets, preloading | Smaller initial bundle |
| Bundle | Budgets in `angular.json`; analyse with stats JSON | Catch regressions early |
| Dependencies | Replace heavy libraries; avoid CommonJS | Smaller bundle |
| Images | `NgOptimizedImage`, `priority` on LCP image | Better LCP, no CLS |
| Third-party code | `runOutsideAngular` (Zone apps) or zoneless | No CD storms |
| Memory | `toSignal` / `async` / `takeUntilDestroyed` | No leaks |
| HTTP | Cache reference data (hospitals), debounce search, cancel with `switchMap` | Fewer requests |
| Server | Gzip/Brotli, long cache headers for hashed files, HTTP/2 | Faster downloads |

## 14. Practice

**1. The claims search fires a request on every keystroke. Fix it.**

```ts
search = signal('');
private search$ = toObservable(this.search).pipe(debounceTime(300), distinctUntilChanged());
results = toSignal(this.search$.pipe(switchMap((q) => this.api.searchClaims(q))), { initialValue: [] });
```

**2. Replace `{{ getPendingCount() }}` (filters 5,000 claims) with a cached value.**

```ts
pendingCount = computed(() => this.claims().filter((c) => c.status === 'Pending').length);
```

```html
<span>{{ pendingCount() }}</span>
```

**3. A refetch makes every row flicker and lose its expanded state. Why, and fix?** The loop tracks by object identity (`track c` or no `trackBy`), so new objects mean new rows. Use `track c.claimId`.

**4. Add a budget that warns when any component stylesheet exceeds 6 kB.**

```json
{ "type": "anyComponentStyle", "maximumWarning": "6kB" }
```

**5. Load the reports chart only when the user clicks "Show chart".**

```html
@defer (on interaction(showBtn)) {
  <app-claims-chart [claims]="claims()" />
} @placeholder {
  <p>Chart not loaded</p>
}
<button #showBtn type="button">Show chart</button>
```

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Measure a production build with Angular DevTools, the Performance panel and Lighthouse before optimising.
- OnPush everywhere; zoneless (`provideZonelessChangeDetection`, stable in v20) removes Zone.js entirely.
- Signals and `computed` give cached, fine-grained updates.
- Always `track` by a stable id in `@for`.
- Template method calls run every check; use pure pipes or `computed`.
- Lazy routes and `@defer` keep the initial bundle small.
- Budgets in `angular.json` catch size regressions; analyse with `ng build --stats-json`.
- `NgOptimizedImage` with `priority` on the LCP image and width/height everywhere.
- Virtual scroll or paginate long lists.
- In Zone apps, run noisy third-party code with `runOutsideAngular`.
- Prevent leaks with `toSignal`, `async` pipe and `takeUntilDestroyed`.

**Cheat sheet**

```ts
@Component({ changeDetection: ChangeDetectionStrategy.OnPush })
provideZonelessChangeDetection();                        // app.config.ts (v20+)
total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));
// @for (c of claims(); track c.claimId) { ... }
// @defer (on viewport; prefetch on idle) { <app-chart /> } @placeholder { ... }
{ path: 'reports', loadComponent: () => import('./reports.component').then(m => m.ReportsComponent) }
provideRouter(routes, withPreloading(PreloadAllModules));
// "budgets": [{ "type": "initial", "maximumWarning": "500kB", "maximumError": "1MB" }]
// ng build --stats-json  ->  esbuild.github.io/analyze
// <img ngSrc="/logo.png" width="160" height="40" priority />
// <cdk-virtual-scroll-viewport itemSize="48"> <div *cdkVirtualFor="let c of claims()">
this.zone.runOutsideAngular(() => heavyLib.init());      // Zone apps only
obs$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe();
data = toSignal(obs$, { initialValue: null });
```

**Checklist**

- [ ] Profile the claims list with Angular DevTools in a production build
- [ ] Set OnPush as the schematic default and on all existing components
- [ ] Try `provideZonelessChangeDetection` and remove `zone.js` from polyfills
- [ ] Replace template method calls with `computed` or pure pipes
- [ ] Use `track c.claimId` in every claims loop
- [ ] Lazy-load feature routes and `@defer` heavy widgets
- [ ] Configure budgets and inspect `stats.json` in the esbuild analyser
- [ ] Convert images to `ngSrc` with `priority` on the LCP image
- [ ] Remove manual subscriptions or add `takeUntilDestroyed`

**Interview questions (short answers)**

1. **What is the first step in optimising an Angular app?** Measure a production build to find the real bottleneck.
2. **What does OnPush do?** Checks a component only on input reference changes, its own events, signal changes, `async` emissions or explicit marking.
3. **What does zoneless change detection remove?** Zone.js and its patching of async APIs; Angular updates only when notified (signals, events, `markForCheck`).
4. **Why are signals good for performance?** Angular knows which views read a signal and updates only those; `computed` values are cached.
5. **Why does `track` matter?** It lets Angular reuse DOM nodes for unchanged items instead of recreating rows.
6. **Why avoid method calls in templates?** They run on every change detection pass; pure pipes and computed signals are memoised.
7. **What does `@defer` do?** Splits template parts and their dependencies into lazy chunks loaded on a trigger.
8. **What are bundle budgets?** Size thresholds in `angular.json` that warn or fail the build.
9. **How do you analyse bundle contents?** `ng build --stats-json` and the esbuild analyser, or `source-map-explorer` with source maps.
10. **What does `NgOptimizedImage` give you?** Required dimensions, lazy loading, priority hints, `srcset` and dev warnings.
11. **When use virtual scrolling?** For very long lists rendered at once; otherwise paginate.
12. **What does `runOutsideAngular` do?** Runs code so its async callbacks don't trigger change detection in Zone-based apps.
13. **How do you avoid subscription leaks?** Prefer `async`/`toSignal`; otherwise `takeUntilDestroyed`.
14. **Why measure production builds?** Dev mode adds extra checks and unoptimised code, giving misleading numbers.
15. **What is preloading?** Downloading lazy route chunks in the background after startup so later navigation is instant.
