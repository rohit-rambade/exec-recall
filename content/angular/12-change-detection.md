# Change Detection

Change detection is how Angular keeps the DOM in sync with component state. This page explains Zone.js-based detection, the component tree check, `OnPush`, `ChangeDetectorRef`, zoneless Angular with signals, profiling with Angular DevTools and the most common performance pitfalls.

## 1. What Change Detection Is

A template binds expressions: `{{ claim.patientName }}`, `[disabled]="saving()"`, `@for (c of claims(); ...)`. When state changes, the DOM must be updated. Angular does this in two steps:

1. **Scheduling:** something tells Angular "state may have changed, run a check".
2. **Checking (refresh):** Angular walks the component tree, re-evaluates each template's bindings, compares with the previous values, and updates only the DOM nodes whose values differ.

```ts
@Component({
  selector: 'app-claim-status',
  template: `<p>Claim {{ claim.claimId }} is {{ claim.status }}</p>
             <button (click)="approve()">Approve</button>`,
})
export class ClaimStatusComponent {
  claim: Claim = { claimId: 1002, status: 'Pending' } as Claim;
  approve() { this.claim = { ...this.claim, status: 'Approved' }; }   // after the click, a check runs and the <p> updates
}
```

There is no virtual DOM. Angular's compiler turns each template into instructions that store the last value of every binding and update the real DOM node directly when it changes.

The two big questions are **when** a check runs (Zone.js or signals/explicit notifications) and **which** components get checked (Default or OnPush).

## 2. Zone.js-Based Change Detection

Until zoneless became the default for new apps, every Angular app loaded **Zone.js**. Zone.js monkey-patches async browser APIs (`addEventListener`, `setTimeout`, `setInterval`, `Promise.then`, `XMLHttpRequest`/`fetch`) so that Angular learns when any async task finishes.

```mermaid
sequenceDiagram
    participant User
    participant Zone as Zone.js (patched APIs)
    participant NgZone
    participant App as ApplicationRef
    User->>Zone: click / timer / HTTP response
    Zone->>Zone: run the callback (your handler)
    Zone->>NgZone: task done, microtask queue empty
    NgZone->>App: onMicrotaskEmpty
    App->>App: tick(): check the component tree from the root
```

- Any event, timer or HTTP response inside Angular's zone triggers a **full app check** (`ApplicationRef.tick()`), whether or not anything changed.
- Code run with `inject(NgZone).runOutsideAngular(() => ...)` does not trigger checks; used for high-frequency events (mousemove, scroll, animation loops).
- Third-party callbacks that Zone.js cannot see (some WebSocket libraries, code loaded before Zone.js) leave the UI stale until something else triggers a check.

Zone.js made Angular "just work" with plain mutable fields, at the cost of bundle size (around 30 KB+), extra checks, harder stack traces, and incompatibility with native `async`/`await` (the CLI downlevels async functions for zone-based apps).

## 3. Checking the Component Tree

In the Default strategy, every check visits **every component**, top to bottom.

```mermaid
flowchart TD
    App["AppComponent (checked)"] --> Header["HeaderComponent (checked)"]
    App --> List["ClaimsListComponent (checked)"]
    List --> Table["ClaimsTableComponent (checked)"]
    Table --> R1["ClaimRow 1001 (checked)"]
    Table --> R2["ClaimRow 1002 (checked)"]
    Table --> R3["... 1007 (checked)"]
    App --> Footer["FooterComponent (checked)"]
```

Properties of the check:

- **Top-down, one direction.** Data flows parent to child within a pass (unidirectional data flow).
- **Dev mode double check.** In development, Angular runs a second verification pass; if a binding's value changed between passes it throws `NG0100: ExpressionChangedAfterItHasBeenCheckedError`. This catches code that changes parent state while children are being checked.
- **Cost = number of bindings x number of checks.** Checking is fast per binding, but a large table with thousands of bindings checked on every mouse click adds up.

## 4. `ChangeDetectionStrategy.OnPush`

OnPush tells Angular: **skip this component (and its subtree) unless it is marked dirty.**

```ts
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

@Component({
  selector: 'tr[app-claim-row]',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <td>{{ claim().claimId }}</td><td>{{ claim().patientName }}</td><td>{{ claim().status }}</td>
    <td><button (click)="approve.emit(claim().claimId)">Approve</button></td>
  `,
})
export class ClaimRowComponent {
  claim = input.required<Claim>();
  approve = output<number>();
}
```

**What marks an OnPush component dirty (so it is checked on the next pass)**

| Trigger | Example |
| --- | --- |
| An input gets a new value (by reference, `Object.is`) | Parent passes a new `claim` object |
| An event bound in its template (or a host listener) fires | `(click)="approve.emit(...)"` |
| The `async` pipe in its template receives a value | `claims$ \| async` emits |
| A signal read in its template changes | `claims()` updated with `set`/`update` |
| `ChangeDetectorRef.markForCheck()` is called | After a callback Angular cannot see |
| A child marks itself dirty | Dirtiness propagates to ancestors so the path is checked |

**What does NOT trigger an OnPush check**

- Mutating an input object (`claim.status = 'Approved'`): same reference.
- A `setTimeout` or `subscribe` callback setting a plain field (with Zone.js the app ticks, but this component is skipped because it was not marked).
- Changes in a service unless exposed via signals, `async`, or `markForCheck`.

```mermaid
flowchart TD
    App["AppComponent (Default: checked)"] --> List["ClaimsList (OnPush: dirty, checked)"]
    App --> Header["Header (OnPush: not dirty, skipped)"]
    List --> Table["ClaimsTable (OnPush: new input, checked)"]
    Table --> R1["Row 1001 (OnPush: same input, skipped)"]
    Table --> R2["Row 1002 (OnPush: new object, checked)"]
```

With signals, Angular goes further: when a signal changes, only components whose templates read it are marked for refresh, and ancestors are traversed but not re-checked ("local change detection", v17+).

**Recommendation:** use OnPush for every component (set it as the CLI default with `"@schematics/angular:component": { "changeDetection": "OnPush" }` in `angular.json`). It pairs naturally with signals and immutable data.

## 5. Immutability with OnPush

OnPush compares input references, so updates must create new objects or arrays.

```ts
// Parent: ClaimsListComponent (approving 1002)

// WRONG: mutation; ClaimsTable and Row 1002 keep the same references -> skipped, UI stale
const c = this.claims.find(x => x.claimId === 1002)!;
c.status = 'Approved';

// RIGHT: new array, new object for the changed claim, same objects for the rest
this.claims = this.claims.map(x => x.claimId === 1002 ? { ...x, status: 'Approved', approvedAmount: 120000 } : x);

// RIGHT with signals
this.claims.update(list => list.map(x => x.claimId === 1002 ? { ...x, status: 'Approved' as const, approvedAmount: 120000 } : x));
```

Only the table (new array) and row 1002 (new object) are checked; the other six rows keep their references and are skipped. Combined with `@for (...; track c.claimId)`, Angular also reuses the DOM rows instead of recreating them.

**Coming from C#:** think of records with `with` expressions: `claim with { Status = "Approved" }` creates a new instance; equality checks become cheap reference comparisons.

## 6. `ChangeDetectorRef`

Inject `ChangeDetectorRef` to control checks for one component.

```ts
import { ChangeDetectorRef, inject } from '@angular/core';

export class LegacyTickerComponent {
  private cdr = inject(ChangeDetectorRef);
  lastUpdated = '';

  constructor() {
    thirdPartySocket.on('claimUpdated', () => {
      this.lastUpdated = new Date().toLocaleTimeString('en-IN');
      this.cdr.markForCheck();              // OnPush / zoneless: schedule a check of this component and ancestors
    });
  }
}
```

| Method | What it does | When |
| --- | --- | --- |
| `markForCheck()` | Marks this component and its ancestors dirty; checked on the next pass (and in zoneless, schedules one) | Plain field changed in a callback Angular cannot see |
| `detectChanges()` | Synchronously checks this component and its children now | Rare: need DOM updated before the next line runs; tests |
| `detach()` | Removes the component from the tree's checks | Very high-frequency data you refresh manually |
| `reattach()` | Re-includes a detached component | Undo `detach` |
| `checkNoChanges()` | Dev-mode verification pass | Rarely used directly |

`ApplicationRef.tick()` checks the whole app. With signals you rarely need any of these: writing to a signal read by the template does what `markForCheck()` does.

## 7. Zoneless Change Detection

Zoneless Angular removes Zone.js. Angular schedules change detection only when it is **notified**:

- A signal read in a template changes
- `ChangeDetectorRef.markForCheck()` is called (the `async` pipe does this internally)
- A template or host event listener runs
- A component is attached/created (`ComponentRef.setInput`, view attached to `ApplicationRef`)

**Status (hedge by version):** experimental in v18 (`provideExperimentalZonelessChangeDetection`), developer preview in v20.0 and stable during v20 as `provideZonelessChangeDetection()`; in **v21 new projects are zoneless by default** (no `zone.js` in `polyfills`). Existing apps keep Zone.js until migrated.

**Enabling it**

```ts
// src/app/app.config.ts
import { ApplicationConfig, provideZonelessChangeDetection } from '@angular/core';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
  ],
};
```

```json
// angular.json (build and test targets): remove zone.js
"polyfills": []
```

To keep Zone.js but make it more efficient, use `provideZoneChangeDetection({ eventCoalescing: true })`.

**What breaks without Zone.js**

| Pattern | Why it breaks | Fix |
| --- | --- | --- |
| `setTimeout(() => this.msg = 'Saved', 1000)` with a plain field | Nothing notifies Angular | Use a signal: `this.msg.set('Saved')` |
| `this.http.get(...).subscribe(r => this.claims = r)` with a plain field | Same | Signal, `toSignal`, `async`, or `httpResource` |
| `NgZone.onStable` / `onMicrotaskEmpty` / `isStable` | Never emit | `afterNextRender` / `afterEveryRender` |
| Tests with `fakeAsync`/`tick` from zone testing | Need Zone.js | Real async / `await fixture.whenStable()`, Vitest fake timers |
| Libraries relying on Zone.js for updates | Same | Update library or wrap callbacks with signals/`markForCheck` |
| SSR waiting for Zone stability before serialising | Angular must know about pending work | `PendingTasks` service, `HttpClient` already registers its requests |

`NgZone.run` and `runOutsideAngular` still exist and are harmless no-ops for scheduling purposes, so library code using them keeps working.

**Migration path:** make components OnPush-compatible (signals, `async`, immutable inputs) first; an app that works fully with OnPush everywhere generally works zoneless. Then switch the provider and remove `zone.js`.

## 8. How Signals Schedule Updates

```mermaid
flowchart LR
    W["claims.update(...)"] --> N["Reactive graph: find consumers"]
    N --> T["Template of ClaimsTable marked for refresh"]
    N --> C["computed pendingCount marked stale"]
    C --> H["Header template marked for refresh"]
    T --> S["Scheduler: one change detection pass (batched)"]
    H --> S
    S --> R["Refresh only marked views; run effects; afterRender hooks"]
```

- Each template is a **reactive consumer**. Reading `claims()` inside it registers a dependency.
- Writing a signal marks the consuming views dirty and asks the scheduler to run a pass (in zoneless apps the scheduler uses a microtask/`requestAnimationFrame`-style race, so several writes in one handler produce **one** render).
- The pass refreshes only marked views; ancestors are traversed to reach them but not re-checked if they are OnPush and unchanged.
- Component effects run as part of that pass; `afterRender` hooks run after it.

This is why signals + OnPush + zoneless is the target architecture: Angular does work proportional to what changed, not to the size of the app.

## 9. Debugging with Angular DevTools

Install **Angular DevTools** (Chrome/Firefox extension). Run the app in development mode.

- **Components tab:** inspect the tree, see inputs/outputs/signals, edit values, see the change detection strategy of each component.
- **Profiler tab:** click Record, interact (filter claims, approve), stop. You get a bar per change detection cycle showing:
  - what triggered it (event, timer, signal)
  - time spent per component and per hook
  - which components were checked
- **Injector tree** (v17+) and **signal graph** view (newer versions, hedge) help debug DI and reactive dependencies.

Things to look for: cycles triggered by `mousemove`/`scroll`, components checked on every cycle that never change (candidates for OnPush), and single components taking many milliseconds (expensive template expressions).

Quick console check in dev mode: `ng.getComponent($0)` returns the component instance for the selected element; `ng.applyChanges(comp)` triggers a check.

## 10. Common Performance Pitfalls

**1. Function calls in templates**

```html
<!-- runs on every check of this component -->
<td>{{ formatAmount(c.amount) }}</td>
<p>{{ getPendingTotal() }}</p>
```

Fix: pure pipes for formatting (`| inr`), `computed()` for derived values. Calling **signals** (`claims()`) is fine; they are cached getters.

**2. Large lists without proper `track`**

```html
@for (c of claims(); track $index) { ... }       <!-- reorders/refreshes recreate rows -->
@for (c of claims(); track c) { ... }            <!-- object identity: new objects from API recreate all rows -->
@for (c of claims(); track c.claimId) { ... }    <!-- stable id: DOM rows reused -->
```

For thousands of rows, also paginate (the API supports `page`/`pageSize`) or use CDK virtual scrolling (Angular Material & CDK page).

**3. Default strategy everywhere with Zone.js**: every `mousemove` listener re-checks the whole app. Use OnPush, `runOutsideAngular` for high-frequency events, or go zoneless.

**4. Mutating inputs with OnPush**: UI looks "stuck"; developers then add `detectChanges()` everywhere. Fix the data flow with immutable updates instead.

**5. Impure pipes and getters doing work**: `get visibleClaims() { return this.claims.filter(...) }` runs every check. Use `computed`.

**6. Calling `detectChanges()` in loops or `ngDoCheck`**: forces extra synchronous checks.

**7. Too many subscriptions setting fields**: each emission is a separate tick with Zone.js. Combine streams, or use `toSignal` so writes are batched.

## 11. Angular vs React Re-rendering

| Aspect | Angular | React |
| --- | --- | --- |
| Unit of update | Template bindings of a component view | Component function re-execution |
| Diffing | Compares previous binding values, updates DOM nodes directly | Builds a new virtual DOM tree and reconciles |
| Trigger (classic) | Zone.js after any async task | `setState` / store update |
| Trigger (modern) | Signal writes, events, `markForCheck` | `setState` / store update |
| Default scope | Whole tree (Default) / marked path (OnPush) | Component and all descendants |
| Opt-out | `OnPush`, signals | `React.memo`, `useMemo`, `useCallback`, React Compiler |
| Reference equality matters | OnPush inputs | `memo` props, hook dependency arrays |
| Lists | `@for ... track c.claimId` | `key={c.claimId}` |
| Dev-mode safety check | NG0100 second pass | Strict Mode double render |

OnPush is roughly Angular's `React.memo`, applied per component with a reference check on inputs. Signals go further than React's model: instead of re-running a component and diffing, Angular knows exactly which bindings depend on the changed value.

## 12. Practice

**1. Spot the stale row.** A ClaimsTable with OnPush rows does not update after approval. The parent does `claim.status = 'Approved'`. Fix it.

```ts
this.claims.update(list => list.map(c => c.claimId === id ? { ...c, status: 'Approved' as const } : c));
```

**2. Zoneless toast.** This message never appears in a zoneless app. Fix it.

```ts
// before
message = '';
save() { this.svc.create(req).subscribe(() => { this.message = 'Claim saved'; }); }
// after
message = signal('');
save() { this.svc.create(req).subscribe(() => this.message.set('Claim saved')); }
```

**3. Third-party callback.** A charting library calls back on hover with a plain field update. Make it render in an OnPush component without converting to signals.

```ts
private cdr = inject(ChangeDetectorRef);
chart.onHover(p => { this.hovered = p.label; this.cdr.markForCheck(); });
```

**4. High-frequency events.** Track mouse position over a canvas without checking the app on every move; update the UI only on click.

```ts
private zone = inject(NgZone);
constructor() {
  afterNextRender(() => this.zone.runOutsideAngular(() =>
    this.canvas().nativeElement.addEventListener('mousemove', e => this.last = { x: e.offsetX, y: e.offsetY })));
}
onClick() { this.point.set(this.last); }     // signal write: one render
```

**5. Replace template work.** Convert `{{ getPendingTotal() | currency:'INR' }}` to cached logic.

```ts
pendingTotal = computed(() => this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0)); // 135000
// {{ pendingTotal() | inr }}
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Change detection re-evaluates template bindings and updates changed DOM nodes; no virtual DOM.
- With Zone.js, any async task triggers a full app check; `runOutsideAngular` avoids that for noisy events.
- Default strategy checks every component; OnPush checks only components marked dirty.
- OnPush triggers: new input reference, template/host events, `async` pipe emissions, signal changes, `markForCheck()`.
- OnPush requires immutable updates; mutating objects leaves the UI stale.
- `markForCheck` schedules a check; `detectChanges` runs one synchronously; `detach`/`reattach` remove/restore a component from checks.
- Zoneless: `provideZonelessChangeDetection()` (stable in v20; default for new apps in v21), remove `zone.js` from polyfills; plain-field updates in callbacks stop rendering.
- Signals mark only consuming views dirty and batch updates into one pass.
- Use Angular DevTools Profiler to find what triggers cycles and which components are slow.
- Avoid heavy template functions, impure pipes and missing/poor `track` keys.

**Cheat sheet**

```ts
@Component({ changeDetection: ChangeDetectionStrategy.OnPush, /* ... */ })
export class ClaimsTableComponent {
  claims = input.required<Claim[]>();
  private cdr = inject(ChangeDetectorRef);
  private zone = inject(NgZone);
  refreshFromCallback() { this.cdr.markForCheck(); }
  syncNow() { this.cdr.detectChanges(); }
  noisy() { this.zone.runOutsideAngular(() => window.addEventListener('scroll', () => {})); }
}

// immutable update
claims.update(l => l.map(c => c.claimId === 1002 ? { ...c, status: 'Approved' as const } : c));

// app.config.ts
provideZonelessChangeDetection();                           // v20+ stable; v21 default for new apps
provideZoneChangeDetection({ eventCoalescing: true });      // if keeping Zone.js

// template
// @for (c of claims(); track c.claimId) { <tr app-claim-row [claim]="c"></tr> }
// {{ total() | inr }}   not   {{ calcTotal() }}

// angular.json schematics default
// "@schematics/angular:component": { "changeDetection": "OnPush" }
```

**Checklist**

- [ ] Explain scheduling vs checking
- [ ] Describe how Zone.js triggers `ApplicationRef.tick()`
- [ ] Convert components to OnPush and list its triggers
- [ ] Fix a stale OnPush UI with immutable updates
- [ ] Use `markForCheck()` for a third-party callback
- [ ] Enable zoneless and remove `zone.js` from polyfills
- [ ] Fix plain-field updates that stop rendering without Zone.js
- [ ] Record a profile in Angular DevTools and identify the trigger
- [ ] Replace template method calls with pipes or `computed`
- [ ] Use `track c.claimId` for claim lists

**Interview questions (short answers)**

1. **What is change detection?** The process of re-evaluating template bindings and updating the DOM when state changes.
2. **What does Zone.js do?** Patches async APIs so Angular knows when tasks finish and can run `ApplicationRef.tick()`.
3. **What is the Default strategy?** Every component is checked on every change detection pass.
4. **What does OnPush do?** Skips a component and its subtree unless it is marked dirty by input reference change, events, `async`, signals or `markForCheck`.
5. **Why does mutating an input not update an OnPush child?** The reference is unchanged, so the child is not marked dirty.
6. **`markForCheck` vs `detectChanges`?** `markForCheck` marks the component and ancestors dirty for the next pass; `detectChanges` checks the component and children immediately.
7. **What is NG0100?** ExpressionChangedAfterItHasBeenChecked: a binding changed between the check and the dev-mode verification pass.
8. **What is zoneless change detection?** Running without Zone.js; Angular schedules checks on signal changes, events and `markForCheck`. Enabled with `provideZonelessChangeDetection()`.
9. **What breaks when going zoneless?** Plain-field updates in timers/subscriptions, `NgZone.onStable` usage, `fakeAsync` tests and libraries relying on zones.
10. **How do signals improve change detection?** They mark only the views that read them as dirty and batch updates, so work scales with what changed.
11. **When use `runOutsideAngular`?** For high-frequency events or loops that should not trigger checks (zone-based apps).
12. **How do you profile change detection?** Angular DevTools Profiler: record interactions and inspect cycles, triggers and per-component time.
13. **Why avoid method calls in templates?** They run on every check of the component.
14. **Why does `track` matter?** It lets Angular reuse DOM rows by key instead of recreating them.
15. **How does Angular differ from React here?** Angular updates bindings in place without a virtual DOM and, with signals, only refreshes dependent views; React re-runs component functions and reconciles.
