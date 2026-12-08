# Dynamic Components & Deferrable Views

Load and create components only when they are needed: `@defer` blocks with triggers, placeholders, loading and error states, and prefetching (Angular 17+), then creating components from code with `ViewContainerRef.createComponent` and `NgComponentOutlet`, a notification/dialog host, and lazy loading with dynamic `import()`. The Claims Portal uses these to defer a heavy claims chart and to show notifications.

## 1. Why Defer and Create Dynamically

Most components are **static**: written in a template, bundled with the route, created when the parent renders. Two cases need more:

| Problem | Tool |
| --- | --- |
| A heavy component (chart library, rich editor, map) slows the first load but is not needed immediately | `@defer` block |
| The component to show is only known at run time (dialog content, notification type, dashboard widget from config) | `ViewContainerRef.createComponent`, `NgComponentOutlet` |
| Both: decide at run time and load code lazily | Dynamic `import()` + `createComponent` |

Route-level lazy loading (`loadComponent`, `loadChildren`) is covered in "Routing & Navigation"; this page is about **parts of a page**.

## 2. `@defer` Basics

```html
<!-- claims-dashboard.component.html -->
<h2>Claims overview</h2>
<app-claims-summary [claims]="claims()" />

@defer (on viewport) {
  <app-claims-chart [claims]="claims()" />
} @placeholder {
  <div class="chart-skeleton">Chart</div>
} @loading (after 100ms; minimum 500ms) {
  <p>Loading chart...</p>
} @error {
  <p role="alert">Could not load the chart.</p>
}
```

```ts
@Component({
  selector: 'app-claims-dashboard',
  imports: [ClaimsSummaryComponent, ClaimsChartComponent],   // listed normally
  templateUrl: './claims-dashboard.component.html',
})
export class ClaimsDashboardComponent {
  claims = inject(ClaimsStore).entities;
}
```

What happens:

1. The compiler sees `ClaimsChartComponent` is used **only inside a `@defer` block** and moves it (and its dependencies, such as the chart library) into a **separate lazy chunk**.
2. The page renders the `@placeholder` first.
3. When the trigger fires (here: the placeholder scrolls into view), Angular downloads the chunk, shows `@loading` if it takes time, then renders the main content.
4. If the download fails, `@error` renders.

| Block | When shown | Notes |
| --- | --- | --- |
| `@defer` | After trigger fires and code is loaded | Main content |
| `@placeholder` | Before the trigger | Optional `minimum` time to avoid flicker; required as the viewport/interaction/hover target |
| `@loading` | While the chunk downloads | `after` (delay before showing), `minimum` (show at least this long) |
| `@error` | If loading fails | Optional |

Dependencies in `@placeholder`, `@loading` and `@error` are **eagerly** loaded, so keep them light.

## 3. Triggers

| Trigger | Fires when | Typical use |
| --- | --- | --- |
| `on idle` (default) | Browser is idle (`requestIdleCallback`) | Below-the-fold widgets |
| `on viewport` | Placeholder (or a referenced element) enters the viewport | Charts, long page sections |
| `on interaction` | User clicks or presses a key on the placeholder / element | "Show details" panels |
| `on hover` | Mouse enters or focus on the placeholder / element | Previews, tooltips |
| `on immediate` | Right after the non-deferred content renders | Split the bundle but load at once |
| `on timer(2s)` | After the delay | Low-priority banners |
| `when expr` | A boolean expression becomes true (one-time) | Feature flags, role checks, "tab opened" |

```html
<!-- Trigger on another element via a template reference -->
<button #showHistory type="button">Show claim history</button>
@defer (on interaction(showHistory)) {
  <app-claim-history [claimId]="claimId()" />
} @placeholder { <span></span> }

<!-- Several triggers: OR'ed together -->
@defer (on viewport; on timer(5s)) { <app-claims-chart [claims]="claims()" /> }

<!-- Condition -->
@defer (when auth.hasRole('Admin')) { <app-audit-log /> }
```

Points:

- `when` is **one-way**: once true and loaded, the content stays even if the condition becomes false. To hide it again, wrap in `@if`.
- `on viewport`, `on interaction` and `on hover` without a reference use the **placeholder**, which must have **a single root element**.
- Triggers do nothing during SSR: on the server only the placeholder renders (unless incremental hydration is used; see section 6).

## 4. Prefetching

Separate **when to download** from **when to render**:

```html
@defer (on interaction; prefetch on idle) {
  <app-claim-documents-viewer [claimId]="claimId()" />
} @placeholder {
  <button type="button">View documents</button>
}
```

The chunk downloads when the browser is idle, so when the user clicks, rendering is instant. Prefetch accepts the same triggers: `prefetch on hover`, `prefetch on viewport`, `prefetch when cond`.

## 5. What Gets Lazily Loaded (Bundle Effects)

A dependency is deferred only when **all** of these hold:

- It is **standalone** (components, directives, pipes). NgModule-based dependencies are loaded eagerly.
- It is used **only** inside `@defer` blocks in that template.
- It is **not referenced elsewhere in the same file** at run time: for example, `viewChild(ClaimsChartComponent)` or `new ClaimsChartComponent()` uses the class as a value and pulls it into the main chunk. Type-only imports are fine.

Check the result with the build output:

```bash
ng build
# Lazy chunk files    | Names              | Raw size
# chunk-ABC123.js     | claims-chart-component | 210.4 kB
```

If the chart still shows in the initial chunk, look for another reference to it (another eager template, a shared barrel file that imports it, a `viewChild`).

**Nested defers** create a waterfall: an inner block can only start loading after the outer one renders. Avoid deep nesting with the same trigger; prefetch the inner one or flatten.

**Layout shift:** give the placeholder the same size as the final content (fixed height skeleton) so the page does not jump.

## 6. `@defer` with SSR and Incremental Hydration

With SSR (see "Server-Side Rendering & Hydration"):

- Without incremental hydration, the server renders the **placeholder**; the client loads the deferred content on the trigger.
- With **incremental hydration** (`provideClientHydration(withIncrementalHydration())`, stable in v20), you add `hydrate` triggers. The server renders the **real content**, and the client downloads and hydrates its code only on the trigger:

```html
@defer (hydrate on viewport) {
  <app-claims-chart [claims]="claims()" />
} @placeholder { <div class="chart-skeleton"></div> }
```

Hydrate triggers include `hydrate on idle | viewport | interaction | hover | immediate | timer(...)`, `hydrate when expr` and `hydrate never` (static content that never needs JS).

## 7. Using `@defer` for the Heavy Claims Chart

A chart library (Chart.js, ECharts, ngx-charts) can add 150–300 KB. Wrap it in its own component and defer it.

```ts
// features/claims/claims-chart.component.ts
import { Component, ElementRef, afterRenderEffect, computed, input, viewChild } from '@angular/core';
import { Chart, registerables } from 'chart.js';
import { Claim } from './claim.model';

Chart.register(...registerables);

@Component({
  selector: 'app-claims-chart',
  template: `<canvas #canvas aria-label="Claim amounts by status" role="img"></canvas>`,
  styles: `:host { display: block; height: 280px; }`,
})
export class ClaimsChartComponent {
  claims = input.required<Claim[]>();
  private canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private chart?: Chart;

  private byStatus = computed(() => {
    const totals: Record<string, number> = {};
    for (const c of this.claims()) totals[c.status] = (totals[c.status] ?? 0) + c.amount;
    return totals;                 // sample data: Settled 355000, Pending 135000, Rejected 85000, Approved 30000
  });

  constructor() {
    afterRenderEffect(() => {      // browser only; re-runs when byStatus changes
      const data = this.byStatus();
      this.chart?.destroy();
      this.chart = new Chart(this.canvas().nativeElement, {
        type: 'bar',
        data: { labels: Object.keys(data), datasets: [{ label: 'Amount (INR)', data: Object.values(data) }] },
      });
    });
  }
}
```

```html
@defer (on viewport; prefetch on idle) {
  <app-claims-chart [claims]="claims()" />
} @placeholder (minimum 300ms) {
  <div class="chart-skeleton" style="height: 280px">Claims by status</div>
} @loading (after 150ms) {
  <div class="chart-skeleton" style="height: 280px">Loading chart...</div>
} @error {
  <p role="alert">Chart unavailable. The table below shows the same totals.</p>
}
```

Because the dashboard file only uses `ClaimsChartComponent` inside `@defer`, Chart.js ends up in the lazy chunk. (`afterRenderEffect` is v19+ and was developer preview at first; `afterNextRender` plus `effect` is the older equivalent.)

**Testing:** `TestBed` defaults to `DeferBlockBehavior.Playthrough`; use `DeferBlockBehavior.Manual` with `fixture.getDeferBlocks()` and `block.render(DeferBlockState.Complete)` to test each state (see "Testing Angular Apps").

## 8. Dynamic Components with `ViewContainerRef.createComponent`

When the component type is chosen in code, create it in a `ViewContainerRef`.

```ts
import { Component, ViewContainerRef, inject, viewChild, ComponentRef } from '@angular/core';

@Component({
  selector: 'app-widget-host',
  template: `<ng-container #slot />`,
})
export class WidgetHostComponent {
  private slot = viewChild.required('slot', { read: ViewContainerRef });

  show(kind: 'pending' | 'settled') {
    const vcr = this.slot();
    vcr.clear();
    const ref: ComponentRef<PendingClaimsWidget | SettledClaimsWidget> =
      vcr.createComponent(kind === 'pending' ? PendingClaimsWidget : SettledClaimsWidget);
    ref.setInput('title', kind === 'pending' ? 'Pending claims' : 'Settled claims');   // works with input() too
  }
}
```

Key points:

- `ref.setInput(name, value)` sets inputs and marks the component for check; do not assign `ref.instance.title = ...` for signal inputs (they are read-only).
- Outputs: `ref.instance.closed.subscribe(...)` works for both `@Output` and `output()` (an `OutputEmitterRef` has `subscribe`).
- `ref.destroy()` removes it; `vcr.clear()` destroys all views in the container. Views are destroyed automatically when the host is destroyed.
- No `entryComponents` needed (that was removed with Ivy; you will still see it in very old NgModules).

**Bindings API (v20+).** Angular 20 added declarative bindings at creation time, which keep inputs in sync with signals:

```ts
import { inputBinding, outputBinding, twoWayBinding } from '@angular/core';

const message = signal('Claim 1002 approved');
vcr.createComponent(ToastComponent, {
  bindings: [
    inputBinding('message', message),                 // updates when the signal changes
    inputBinding('kind', () => 'success'),
    outputBinding('closed', () => this.remove()),
  ],
});
```

This is newer API; check that your version supports it before relying on it, and fall back to `setInput` otherwise.

**Creating outside any view container.** For something attached to `document.body` (a global toast container), use the standalone `createComponent` function:

```ts
import { ApplicationRef, EnvironmentInjector, createComponent } from '@angular/core';

const appRef = inject(ApplicationRef);
const ref = createComponent(ToastContainerComponent, { environmentInjector: inject(EnvironmentInjector) });
appRef.attachView(ref.hostView);                       // join change detection
document.body.appendChild(ref.location.nativeElement); // browser only
```

Angular CDK's Overlay and Material's `MatDialog` do exactly this for you (see "Angular Material & CDK").

## 9. `NgComponentOutlet`

The template-only way to render a component chosen at run time.

```ts
import { NgComponentOutlet } from '@angular/common';

@Component({
  selector: 'app-claim-status-panel',
  imports: [NgComponentOutlet],
  template: `<ng-container *ngComponentOutlet="panel(); inputs: { claim: claim() }" />`,
})
export class ClaimStatusPanelComponent {
  claim = input.required<Claim>();
  private panels = {
    Pending: PendingPanelComponent,
    Approved: ApprovedPanelComponent,
    Rejected: RejectedPanelComponent,
    Settled: SettledPanelComponent,
  } as const;
  panel = computed(() => this.panels[this.claim().status]);
}
```

`NgComponentOutlet` supports `inputs` (v16.2+), `injector`, `content` (projected nodes) and `ngModule`. When `inputs` change, Angular calls `setInput` for you. There is no `outputs` option; for events pass a callback input or use a shared service.

**`@switch` is often simpler** when the set of components is small and known: `@switch (claim().status) { @case ('Pending') { <app-pending-panel [claim]="claim()" /> } ... }`. Use `NgComponentOutlet` when the mapping comes from configuration.

## 10. Building a Notification Host

A service holds notifications as a signal; one host component renders them. No `ViewContainerRef` needed for simple cases.

```ts
// core/notification.service.ts
export interface Notice { id: number; text: string; kind: 'success' | 'error' | 'info'; }

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private nextId = 1;
  private readonly _items = signal<Notice[]>([]);
  readonly items = this._items.asReadonly();

  show(text: string, kind: Notice['kind'] = 'info', ms = 4000) {
    const id = this.nextId++;
    this._items.update((l) => [...l, { id, text, kind }]);
    setTimeout(() => this.dismiss(id), ms);
  }
  dismiss(id: number) { this._items.update((l) => l.filter((n) => n.id !== id)); }
}

// shared/notification-host.component.ts (placed once in app.component.html)
@Component({
  selector: 'app-notification-host',
  template: `
    <div class="toasts" aria-live="polite">
      @for (n of notes.items(); track n.id) {
        <div class="toast" [class]="n.kind">{{ n.text }}
          <button type="button" (click)="notes.dismiss(n.id)" aria-label="Dismiss">x</button>
        </div>
      }
    </div>
  `,
})
export class NotificationHostComponent { notes = inject(NotificationService); }
```

**A dialog host with arbitrary content** needs real dynamic components. Register the host's `ViewContainerRef` with a service:

```ts
@Injectable({ providedIn: 'root' })
export class DialogService {
  private vcr?: ViewContainerRef;
  register(vcr: ViewContainerRef) { this.vcr = vcr; }

  open<T>(component: Type<T>, inputs: Record<string, unknown> = {}): ComponentRef<T> {
    if (!this.vcr) throw new Error('DialogHost not registered');
    this.vcr.clear();
    const ref = this.vcr.createComponent(component);
    Object.entries(inputs).forEach(([k, v]) => ref.setInput(k, v));
    return ref;
  }
  close() { this.vcr?.clear(); }
}

@Component({ selector: 'app-dialog-host', template: `<ng-container #slot />` })
export class DialogHostComponent {
  private slot = viewChild.required('slot', { read: ViewContainerRef });
  constructor() { const d = inject(DialogService); afterNextRender(() => d.register(this.slot())); }
}

// usage
const ref = this.dialogs.open(ApproveClaimDialogComponent, { claim });
ref.instance.done.subscribe((amount) => { this.store.approve(claim.claimId, amount); this.dialogs.close(); });
```

For production, prefer `MatDialog` or CDK `Dialog`: they handle focus trapping, Escape, backdrop and scroll blocking.

## 11. Lazy Loading Components with `import()`

Combine dynamic creation with code splitting: the chunk downloads only when the code runs.

```ts
async openBulkUpload() {
  const { BulkUploadComponent } = await import('./bulk-upload/bulk-upload.component');
  const ref = this.slot().createComponent(BulkUploadComponent);
  ref.setInput('maxFiles', 20);
}
```

Each distinct `import()` path becomes its own chunk. Handle failures (`try/catch` around the `await`) and show a loading state, since this has none of `@defer`'s built-in blocks. Use this when the component type is chosen in code; use `@defer` when the template already knows the component.

With `NgComponentOutlet`, keep the loaded type in a signal:

```ts
widget = signal<Type<unknown> | null>(null);
async load() { this.widget.set((await import('./audit-widget.component')).AuditWidgetComponent); }
// <ng-container *ngComponentOutlet="widget()" />   (renders nothing while null)
```

## 12. Comparison with React `lazy` / `Suspense`

| | React | Angular |
| --- | --- | --- |
| Lazy component | `const Chart = lazy(() => import('./Chart'))` | `@defer { <app-claims-chart /> }` (compiler splits automatically) |
| Loading UI | `<Suspense fallback={...}>` | `@placeholder` / `@loading` |
| Error UI | Error boundary | `@error` |
| Trigger | When rendered | `on idle/viewport/interaction/hover/timer`, `when` |
| Prefetch | Manual (`import()` early) | `prefetch on ...` |
| Avoid flicker | Manual | `minimum` / `after` |
| Dynamic type | `const C = map[type]; <C />` | `NgComponentOutlet` / `createComponent` |
| SSR partial hydration | Server Components / frameworks | Incremental hydration `hydrate on ...` |

React treats a component as a value, so "dynamic components" are natural JSX. Angular needs `NgComponentOutlet` or `ViewContainerRef`, but `@defer` gives more control over when code loads. See the React page "Error Handling & Suspense".

## 13. Practice

**1. Defer below the fold.** The claim details page has a "Similar claims" section at the bottom. Defer it and prefetch when idle.

```html
@defer (on viewport; prefetch on idle) {
  <app-similar-claims [policyNo]="claim().policyNo" />
} @placeholder { <section style="min-height: 200px">Similar claims</section> }
```

**2. Why is it not lazy?** The chart is deferred, but `ClaimsDashboardComponent` also has `chart = viewChild(ClaimsChartComponent)`. Answer: `viewChild` uses the class as a value at run time, so the compiler must load it eagerly. Use a template reference string (`viewChild<ClaimsChartComponent>('chart')`) or drop the query.

**3. Admin-only audit panel.** Load the audit log only for admins and only once requested.

```html
@if (auth.hasRole('Admin')) {
  @defer (on interaction) { <app-audit-log /> }
  @placeholder { <button type="button">Show audit log</button> }
}
```

**4. Status panel by config.** Map status to a component and render with `NgComponentOutlet` passing `claim`. Answer: see section 9 (`*ngComponentOutlet="panel(); inputs: { claim: claim() }"`).

**5. Toast with bindings.** Create a `ToastComponent` dynamically with its `message` bound to a signal, so updating the signal updates the toast. Answer: `vcr.createComponent(ToastComponent, { bindings: [inputBinding('message', message)] })` (v20+); with older versions call `ref.setInput('message', value)` each time.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `@defer` (v17+) splits standalone dependencies used only inside the block into a lazy chunk.
- Blocks: `@placeholder` (before trigger), `@loading` (`after`, `minimum`), `@error`; their dependencies load eagerly.
- Default trigger is `on idle`; others: `viewport`, `interaction`, `hover`, `immediate`, `timer`, `when`.
- `prefetch on ...` downloads early and renders later.
- A dependency stays eager if referenced elsewhere in the file at run time (e.g. `viewChild(Type)`).
- On the server only placeholders render, unless incremental hydration with `hydrate on ...` is used.
- `ViewContainerRef.createComponent` + `setInput` creates components from code; v20+ adds `bindings` with `inputBinding`/`outputBinding`.
- `NgComponentOutlet` renders a component type from a signal, with `inputs`.
- Dynamic `import()` + `createComponent` lazy loads components chosen in code.
- For dialogs and overlays, prefer `MatDialog` / CDK Overlay over hand-written hosts.

**Cheat sheet**

```ts
// @defer
// @defer (on viewport; prefetch on idle) { <app-chart /> }
// @placeholder (minimum 300ms) { <div class="skeleton"></div> }
// @loading (after 100ms; minimum 500ms) { <p>Loading...</p> }
// @error { <p>Failed</p> }
// triggers: on idle | viewport(ref) | interaction(ref) | hover(ref) | immediate | timer(2s) ; when cond
// SSR: @defer (hydrate on viewport) { ... }   with provideClientHydration(withIncrementalHydration())

// dynamic
slot = viewChild.required('slot', { read: ViewContainerRef });
const ref = this.slot().createComponent(ToastComponent);
ref.setInput('message', 'Saved');   ref.instance.closed.subscribe(() => ref.destroy());
this.slot().createComponent(ToastComponent, { bindings: [inputBinding('message', msg), outputBinding('closed', fn)] }); // v20+
const { BulkUploadComponent } = await import('./bulk-upload.component');
// <ng-container *ngComponentOutlet="type(); inputs: { claim: claim() }" />
const r = createComponent(Comp, { environmentInjector }); appRef.attachView(r.hostView); document.body.append(r.location.nativeElement);
```

**Checklist**

- [ ] Defer the claims chart `on viewport` with a sized placeholder
- [ ] Add `@loading` with `after`/`minimum` and an `@error` block
- [ ] Add `prefetch on idle` and confirm in the Network tab
- [ ] Verify the chart library moved to a lazy chunk in `ng build` output
- [ ] Use `on interaction(ref)` with a button elsewhere on the page
- [ ] Create a component with `createComponent` and `setInput`
- [ ] Render a status-specific panel with `NgComponentOutlet`
- [ ] Build the notification service and host
- [ ] Lazy load a component with `import()` and handle errors

**Interview questions (short answers)**

1. **What is a deferrable view?** A `@defer` block whose standalone dependencies are split into a lazy chunk and rendered when a trigger fires.
2. **What is the default `@defer` trigger?** `on idle`.
3. **`@placeholder` vs `@loading`?** Placeholder shows before the trigger; loading shows while the chunk downloads after the trigger.
4. **What do `after` and `minimum` do?** `after` delays showing the loading block; `minimum` keeps a block visible for at least that long to avoid flicker.
5. **What is prefetching?** Downloading the deferred code on one trigger and rendering on another.
6. **Why might a deferred component stay in the main bundle?** It is not standalone, or it is referenced elsewhere in the file or used eagerly in another template.
7. **What renders on the server for a `@defer` block?** The placeholder, unless incremental hydration `hydrate` triggers are used.
8. **Is `when` reversible?** No; once loaded the content stays. Wrap in `@if` to hide it.
9. **How do you create a component from code?** `viewContainerRef.createComponent(Type)`, then `ref.setInput(...)`.
10. **Why `setInput` instead of assigning `instance.x`?** It works with signal inputs and marks the component for check.
11. **What is `NgComponentOutlet`?** A directive that renders a component type from an expression, with optional `inputs`, `injector` and `content`.
12. **How do you lazy load a component without a route?** `await import('./x.component')` and pass the class to `createComponent` or `NgComponentOutlet`.
13. **How does this compare to React?** `@defer` is like `lazy` + `Suspense` with built-in triggers and prefetching; dynamic types need `NgComponentOutlet` because components are not plain values in templates.
