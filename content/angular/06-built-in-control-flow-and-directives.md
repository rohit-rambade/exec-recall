# Built-in Control Flow & Directives

Angular's template blocks for conditionals, loops and switches (`@if`, `@for`, `@switch`, `@let`, plus a first look at `@defer`), the older `*ngIf`/`*ngFor`/`ngSwitch` directives you will meet in existing code and how to migrate, and the `ngClass`/`ngStyle` attribute directives. We render the full claims table with them.

## 1. Built-in Control Flow at a Glance

Angular 17 introduced **block syntax** for control flow, compiled directly by the template compiler. Blocks start with `@`, need **no imports**, and add **no DOM elements** of their own.

| Block | Purpose | Since |
| --- | --- | --- |
| `@if` / `@else if` / `@else` | Conditional rendering | v17 (stable v18) |
| `@for` / `@empty` | Loops with required `track` | v17 (stable v18) |
| `@switch` / `@case` / `@default` | Choose one branch by value | v17 (stable v18) |
| `@let` | Declare a template variable | v18.1 (stable v19) |
| `@defer` / `@placeholder` / `@loading` / `@error` | Lazy-load part of a template | v17 (stable v18) |

Why blocks replaced the structural directives:

- **Better type narrowing** (`@if (claim.approvedAmount !== null)` narrows the type inside).
- **Faster loops:** a new diffing algorithm and mandatory `track`; benchmarks showed large speed-ups for big lists.
- **No imports, less boilerplate** (`@else` instead of `<ng-template #elseBlock>`).
- **Works without Zone.js** and fits the signals model.
- Smaller bundles: no `CommonModule` directives needed.

Because `@` and `}` now have meaning in templates, write a literal `@` as `&#64;` and literal braces as `&#123;` / `&#125;` (or `{{ '{' }}`).

## 2. `@if`, `@else if`, `@else`

```html
@if (loading()) {
  <p>Loading claims...</p>
} @else if (error()) {
  <p role="alert">{{ error() }}</p>
} @else if (claims().length === 0) {
  <p>No claims match the filter.</p>
} @else {
  <app-claims-table [claims]="claims()" />
}
```

**Aliasing with `as`:** evaluate once, store the result, and narrow the type.

```html
@if (selectedClaim(); as claim) {
  <!-- claim is Claim here, not Claim | undefined -->
  <h2>#{{ claim.claimId }} {{ claim.patientName }}</h2>
  <app-status-badge [status]="claim.status" />
} @else {
  <p>Select a claim to see details.</p>
}
```

**Narrowing:**

```html
@if (claim().approvedAmount !== null) {
  <!-- approvedAmount is number here (strictTemplates) -->
  <p>Approved {{ claim().approvedAmount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</p>
}
```

Note: `as` only works on the main `@if` expression (and on `@else if` in recent versions); it captures the **value** of the expression, so a falsy value like `0` or `''` goes to `@else`. For "show zero amounts", compare explicitly (`@if (amount() !== null)`).

`@if` **destroys** the content when the condition becomes false (component instances are destroyed, state is lost). To keep content alive but hidden, use `[hidden]="!show()"` or a CSS class.

## 3. `@for` with `track`

```html
<ul>
  @for (claim of claims(); track claim.claimId) {
    <li>{{ claim.claimId }} – {{ claim.patientName }} – {{ claim.status }}</li>
  } @empty {
    <li>No claims.</li>
  }
</ul>
```

**`track` is required.** It tells Angular how to identify each item so that when the array changes it can **move, insert and remove** DOM nodes instead of recreating them.

| `track` expression | When |
| --- | --- |
| `track claim.claimId` | Items have a unique, stable ID (the normal case) |
| `track claim` | Items are primitives (strings/numbers) or the same object references are reused |
| `track $index` | Static lists that never reorder, insert or delete; or no identity exists |

**Why `track claim.claimId`, not `$index`:**

- After a **refetch**, the API returns new objects for the same claims. Tracking by ID reuses the existing rows; tracking by object identity would recreate every row.
- When you **sort** or **filter**, `$index` maps "row 0" to a different claim, so Angular updates every row's content in place, and any per-row state (an expanded panel, an input's focus, a child component's signals) **stays on the wrong row**.
- When you **insert at the top** (a new claim), `$index` tracking re-renders every row; ID tracking inserts one.

Duplicate keys log a development warning (`NG0955`), and a tracking expression that recreates the whole collection on every change logs `NG0956`. Both point to a wrong `track`.

**Coming from React:** `track` is the `key` prop. Same rule: stable IDs, not indexes.

## 4. `@for` Contextual Variables

| Variable | Meaning |
| --- | --- |
| `$index` | Zero-based index |
| `$first` | `true` for the first item |
| `$last` | `true` for the last item |
| `$even` / `$odd` | Index parity |
| `$count` | Number of items in the collection |

Use them directly or alias with `let` (needed in nested loops to reach the outer values):

```html
<table>
  <tbody>
    @for (claim of claims(); track claim.claimId; let i = $index, last = $last, even = $even) {
      <tr [class.striped]="even" [class.last-row]="last">
        <td>{{ i + 1 }} / {{ $count }}</td>
        <td>{{ claim.patientName }}</td>
      </tr>
    }
  </tbody>
</table>
```

Nested loops: an inner `$index` hides the outer one, so alias the outer: `@for (group of groups(); track group.key; let gi = $index) { @for (c of group.claims; track c.claimId) { {{ gi }}.{{ $index }} } }`.

`@for` iterates any **iterable**: arrays, `Map` entries, `Set`, strings. For object keys use the `keyvalue` pipe: `@for (entry of totals() | keyvalue; track entry.key) { ... }`.

## 5. `@empty`

`@empty` renders when the collection is empty (`[]`), or `null`/`undefined`.

```html
@for (claim of pendingClaims(); track claim.claimId) {
  <app-claim-card [claim]="claim" />
} @empty {
  <p class="muted">No pending claims. Nice work.</p>
}
```

## 6. `@switch`, `@case`, `@default`

`@switch` compares with `===` and renders the first matching `@case`. There is **no fall-through** and no `break`.

```html
@switch (claim().status) {
  @case ('Pending') {
    <span class="badge badge-warning" title="Awaiting review">Pending</span>
  }
  @case ('Approved') {
    <span class="badge badge-info">Approved</span>
  }
  @case ('Rejected') {
    <span class="badge badge-danger">Rejected</span>
  }
  @case ('Settled') {
    <span class="badge badge-success">Settled</span>
  }
  @default {
    <span class="badge">Unknown</span>
  }
}
```

Use `@switch` when each case renders **different markup** (different icons, actions or child components). When only a class or label changes, a lookup map in the class is shorter:

```ts
protected readonly badgeCss: Record<ClaimStatus, string> = {
  Pending: 'badge-warning', Approved: 'badge-info', Rejected: 'badge-danger', Settled: 'badge-success',
};
// <span class="badge" [class]="badgeCss[claim().status]">{{ claim().status }}</span>
```

A realistic `@switch`: different action areas per status on the details page.

```html
@switch (claim().status) {
  @case ('Pending') {
    @if (isOfficer()) {
      <button type="button" (click)="approve()">Approve</button>
      <button type="button" (click)="reject()">Reject</button>
    } @else {
      <p>Waiting for a claims officer.</p>
    }
  }
  @case ('Approved') { <p>Approved, awaiting settlement.</p> }
  @case ('Settled') { <p>Settled. No further action.</p> }
  @case ('Rejected') { <p>Rejected. The policyholder may appeal.</p> }
}
```

## 7. `@let`: Template Variables

`@let` (v18.1+, stable from v19) declares a **read-only local variable** in the template. It re-evaluates whenever its dependencies change.

```html
@let c = claim();
@let paid = c.approvedAmount ?? 0;
@let shortfall = c.amount - paid;

<p>Claimed {{ c.amount }}, paid {{ paid }}</p>
@if (shortfall > 0 && c.status === 'Settled') {
  <p class="warn">Shortfall {{ shortfall }}</p>       <!-- 1001: 5000 -->
}

@let user = auth.user();
<p>Signed in as {{ user?.name ?? 'guest' }}</p>
```

Rules:

- Declare before use; scope is the current view and nested blocks.
- Cannot be reassigned from the template (`@let` is like `const`).
- Good for avoiding repeated long expressions and for unwrapping async values once: `@let claims = claims$ | async;`.
- Keep business logic in `computed()` in the class; `@let` is for readability.

## 8. `@defer` Preview

`@defer` lazy-loads a block: the components, directives and pipes used **only** inside it are split into a separate JavaScript chunk and loaded when a trigger fires.

```html
@defer (on viewport) {
  <app-claims-chart [claims]="claims()" />          <!-- heavy charting library loads only when scrolled into view -->
} @placeholder {
  <div class="chart-placeholder">Chart</div>
} @loading (minimum 300ms) {
  <p>Loading chart...</p>
} @error {
  <p>Could not load the chart.</p>
}
```

Triggers include `on idle` (default), `on viewport`, `on interaction`, `on hover`, `on timer(2s)`, `on immediate` and `when condition`. With SSR, `hydrate on ...` enables incremental hydration. The full story (prefetching, testing, dynamic components) is on the Dynamic Components & Deferrable Views page.

## 9. Legacy Structural Directives: `*ngIf`, `*ngFor`, `[ngSwitch]`

Code written before v17 (and many tutorials) uses **structural directives** from `CommonModule`. The `*` is sugar for wrapping the element in an `<ng-template>`. They still work but are **deprecated as of v20** in favour of blocks (removal is planned for a future major; check the deprecation notes for your version).

```html
<!-- *ngIf with else -->
<p *ngIf="loading; else loaded">Loading...</p>
<ng-template #loaded>
  <app-claims-table [claims]="claims" />
</ng-template>

<!-- *ngIf with as -->
<div *ngIf="selectedClaim$ | async as claim">{{ claim.patientName }}</div>

<!-- *ngFor with trackBy and exported values -->
<tr *ngFor="let c of claims; trackBy: trackById; let i = index; let last = last">
  <td>{{ i + 1 }}</td><td>{{ c.patientName }}</td>
</tr>

<!-- ngSwitch -->
<ng-container [ngSwitch]="claim.status">
  <span *ngSwitchCase="'Pending'">Pending</span>
  <span *ngSwitchCase="'Approved'">Approved</span>
  <span *ngSwitchDefault>Other</span>
</ng-container>
```

```ts
// trackBy needed a method on the class
trackById(index: number, claim: Claim) { return claim.claimId; }
```

| Legacy | Modern | Difference |
| --- | --- | --- |
| `*ngIf="x; else tpl"` + `<ng-template #tpl>` | `@if (x) { } @else { }` | No template refs needed |
| `*ngIf="obs$ \| async as v"` | `@if (obs$ \| async; as v)` or a signal | Same idea |
| `*ngFor="let c of list; trackBy: fn"` | `@for (c of list; track c.claimId)` | `track` required, expression not method |
| `let i = index` | `$index` or `let i = $index` | `$` prefix |
| (no equivalent) | `@empty` | Built in |
| `[ngSwitch]` + `*ngSwitchCase` | `@switch` + `@case` | No wrapper element |
| One structural directive per element | Blocks nest freely | No `<ng-container>` juggling |
| Import `NgIf`, `NgFor` or `CommonModule` | No import | |

**Migrating automatically:**

```bash
ng generate @angular/core:control-flow
```

The schematic asks for a path (or the whole project), rewrites templates to blocks, converts `trackBy` functions into `track` expressions, and removes now-unused `NgIf`/`NgFor`/`CommonModule` imports where it can. Review the diff: check `track` choices (it may produce `track $index` where no `trackBy` existed) and `else` template references used in several places.

## 10. Built-in Attribute Directives: `ngClass` and `ngStyle`

**Attribute directives** change the appearance or behaviour of an element without adding or removing it (Custom Directives shows how to write your own). The two built-ins you will see most:

```ts
import { NgClass, NgStyle } from '@angular/common';

@Component({
  selector: 'app-claim-amount-cell',
  imports: [NgClass, NgStyle],
  template: `
    <span [ngClass]="{ high: claim().amount >= 100000, rejected: claim().status === 'Rejected' }">
      {{ claim().amount }}
    </span>
    <span [ngClass]="['badge', 'badge-' + claim().status.toLowerCase()]">{{ claim().status }}</span>
    <div [ngStyle]="{ 'width.%': pct(), 'background-color': barColor() }"></div>
  `,
})
export class ClaimAmountCellComponent { /* ... */ }
```

Since Angular's native `[class]` and `[style]` bindings accept objects and arrays too (Data Binding), the **native bindings are preferred** in new code: no import, and slightly faster.

| Directive | Native equivalent |
| --- | --- |
| `[ngClass]="{ a: x, b: y }"` | `[class]="{ a: x, b: y }"` or `[class.a]="x"` |
| `[ngClass]="['a', b]"` | `[class]="['a', b]"` |
| `[ngStyle]="{ 'width.px': w }"` | `[style.width.px]="w"` or `[style]="{ width: w + 'px' }"` |

One subtle difference: `ngClass` accepts space-separated keys like `{ 'badge active': on }`; native `[class]` objects also handle this in current versions, but prefer one class per key for clarity.

Other built-ins you will meet: `ngTemplateOutlet` (Components & Templates), `ngComponentOutlet` (Dynamic Components & Deferrable Views), `ngModel` (Template-Driven Forms), `routerLink`/`routerLinkActive` (Routing & Navigation).

## 11. Example: Rendering the Claims Table

The table on `/claims`, using everything on this page. Data comes from an input here; later pages load it with `HttpClient` and a store.

```ts
// src/app/features/claims/claims-table/claims-table.component.ts
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Claim, ClaimStatus } from '../claim.model';
import { StatusBadgeComponent } from '../../../shared/status-badge/status-badge.component';

type SortKey = 'claimId' | 'patientName' | 'claimDate' | 'amount';

@Component({
  selector: 'app-claims-table',
  imports: [CurrencyPipe, DatePipe, RouterLink, StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './claims-table.component.html',
  styleUrl: './claims-table.component.scss',
})
export class ClaimsTableComponent {
  readonly claims = input.required<Claim[]>();
  readonly loading = input(false);
  readonly canApprove = input(false);
  readonly approve = output<Claim>();
  readonly reject = output<Claim>();

  protected readonly sortKey = signal<SortKey>('claimDate');
  protected readonly sortDir = signal<'asc' | 'desc'>('desc');

  protected readonly sorted = computed(() => {
    const key = this.sortKey();
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...this.claims()].sort((a, b) => {
      const av = a[key], bv = b[key];
      const cmp = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv));
      return cmp * dir;                                 // ISO dates sort correctly as strings
    });
  });

  protected readonly total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));

  protected sortBy(key: SortKey) {
    if (this.sortKey() === key) this.sortDir.update((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { this.sortKey.set(key); this.sortDir.set('asc'); }
  }

  protected ariaSort(key: SortKey) {
    return this.sortKey() === key ? (this.sortDir() === 'asc' ? 'ascending' : 'descending') : 'none';
  }

  protected isActionable(status: ClaimStatus) { return status === 'Pending'; }
}
```

```html
<!-- claims-table.component.html -->
@let columns = 6;

<table class="claims">
  <caption>Claims ({{ claims().length }})</caption>
  <thead>
    <tr>
      <th [attr.aria-sort]="ariaSort('claimId')"><button type="button" (click)="sortBy('claimId')">#</button></th>
      <th [attr.aria-sort]="ariaSort('patientName')"><button type="button" (click)="sortBy('patientName')">Patient</button></th>
      <th>Hospital</th>
      <th [attr.aria-sort]="ariaSort('claimDate')"><button type="button" (click)="sortBy('claimDate')">Date</button></th>
      <th [attr.aria-sort]="ariaSort('amount')" class="num"><button type="button" (click)="sortBy('amount')">Amount</button></th>
      <th>Status</th>
    </tr>
  </thead>

  <tbody>
    @if (loading()) {
      <tr><td [attr.colspan]="columns">Loading claims...</td></tr>
    } @else {
      @for (c of sorted(); track c.claimId; let even = $even) {
        <tr [class.striped]="even" [class.pending]="c.status === 'Pending'">
          <td><a [routerLink]="['/claims', c.claimId]">{{ c.claimId }}</a></td>
          <td>
            {{ c.patientName }}
            <small class="muted">{{ c.policyNo }}</small>
          </td>
          <td>{{ c.hospitalName }}</td>
          <td>{{ c.claimDate | date: 'dd MMM yyyy' }}</td>
          <td class="num">
            {{ c.amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}
            @if (c.approvedAmount !== null && c.approvedAmount !== c.amount) {
              <small class="muted">paid {{ c.approvedAmount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</small>
            }
          </td>
          <td>
            <app-status-badge [status]="c.status" />
            @if (canApprove() && isActionable(c.status)) {
              <button type="button" (click)="approve.emit(c)">Approve</button>
              <button type="button" class="danger" (click)="reject.emit(c)">Reject</button>
            }
          </td>
        </tr>
      } @empty {
        <tr><td [attr.colspan]="columns">No claims match the current filter.</td></tr>
      }
    }
  </tbody>

  @if (!loading() && claims().length > 0) {
    <tfoot>
      <tr>
        <td colspan="4">Total</td>
        <td class="num">{{ total() | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td>
        <td></td>
      </tr>
    </tfoot>
  }
</table>
```

```scss
// claims-table.component.scss
:host { display: block; overflow-x: auto; }
.claims { width: 100%; border-collapse: collapse; }
th, td { padding: .5rem .75rem; border-bottom: 1px solid #e5e7eb; text-align: left; }
th button { all: unset; cursor: pointer; font-weight: 600; }
.num { text-align: right; }
.striped { background: #fafafa; }
.pending td:first-child { border-left: 3px solid #f59e0b; }
.muted { display: block; color: #6b7280; font-size: .8em; }
```

With all seven sample claims, the footer shows **₹6,05,000**; sorted by date descending, 1004 (2025-12-01) is first and 1005 (2024-03-20) last. `isActionable(c.status)` is a cheap string comparison, so calling it per row is acceptable; the sort and total are `computed()` so they run only when inputs change.

## 12. Angular vs React (JSX)

| Task | Angular template | React JSX |
| --- | --- | --- |
| Conditional | `@if (loading()) { <p>Loading</p> }` | `{loading && <p>Loading</p>}` |
| If/else | `@if (x) { A } @else { B }` | `{x ? <A /> : <B />}` |
| Alias + narrow | `@if (claim(); as c) { {{ c.patientName }} }` | `{claim && <p>{claim.patientName}</p>}` |
| Loop | `@for (c of claims(); track c.claimId) { <Row /> }` | `{claims.map(c => <Row key={c.claimId} />)}` |
| Empty state | `@empty { ... }` | `{claims.length === 0 && <Empty />}` |
| Switch | `@switch (s) { @case ('A') { ... } }` | Object map or a `switch` in a helper function |
| Local variable | `@let total = sum();` | `const total = sum();` before `return` |
| Lazy section | `@defer (on viewport) { <Chart /> }` | `lazy()` + `<Suspense>` + an intersection observer |

Pitfalls that differ: in JSX, `{count && <p/>}` renders `0` when `count` is 0; Angular's `@if` never renders the condition value. In Angular, forgetting `track` is a **compile error**; in React a missing `key` is only a console warning.

## 13. Practice

1. **Task:** Show "Loading", an error message, or the claim details, narrowing the claim type. **Solution:**
   ```html
   @if (loading()) { <p>Loading...</p> }
   @else if (error(); as msg) { <p role="alert">{{ msg }}</p> }
   @else if (claim(); as c) { <h2>{{ c.patientName }}</h2> }
   ```
2. **Task:** List hospitals (strings) with numbering and commas between items but not after the last. **Solution:** `@for (h of hospitals(); track h; let i = $index, last = $last) { {{ i + 1 }}. {{ h }}@if (!last) {, } }`.
3. **Task:** Convert `<li *ngFor="let c of claims; trackBy: byId; let i = index">{{ i }} {{ c.patientName }}</li>` with an empty message. **Solution:** `@for (c of claims; track c.claimId; let i = $index) { <li>{{ i }} {{ c.patientName }}</li> } @empty { <li>None</li> }` and delete `byId` and the `NgFor` import (or run `ng g @angular/core:control-flow`).
4. **Task:** Render a different icon per status using `@switch`. **Solution:** `@switch (status()) { @case ('Pending') { <i class="icon icon-clock" aria-hidden="true"></i> } @case ('Approved') { <i class="icon icon-check" aria-hidden="true"></i> } @case ('Rejected') { <i class="icon icon-cross" aria-hidden="true"></i> } @default { <i class="icon icon-coins" aria-hidden="true"></i> } }`, followed by the visible status text so screen readers still get the meaning.
5. **Task:** A user expands row 1002's details panel, then sorts by amount, and the expanded panel now shows under a different claim. Why, and the fix? **Solution:** The loop uses `track $index`, so row state stays with the position, not the claim. Use `track c.claimId`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `@if`, `@for`, `@switch`, `@let`, `@defer` are compiled blocks: no imports, no extra DOM.
- `@if (expr; as x)` evaluates once and narrows; `@else if` and `@else` chain.
- `@for` requires `track`; use a stable unique ID (`track c.claimId`), not `$index`, for dynamic lists.
- Contextual variables: `$index`, `$first`, `$last`, `$even`, `$odd`, `$count`; alias with `let`.
- `@empty` handles empty, null and undefined collections.
- `@switch` uses `===`, no fall-through; use a lookup map when only a class/label differs.
- `@let` declares read-only template variables (v18.1+).
- `*ngIf`, `*ngFor`, `ngSwitch` are legacy (deprecated in v20); migrate with `ng generate @angular/core:control-flow`.
- Prefer native `[class]`/`[style]` bindings over `ngClass`/`ngStyle`.

**Cheat sheet**

```ts
// Template blocks (inside template: `...`)
// @if (claim(); as c) { {{ c.patientName }} } @else if (loading()) { ... } @else { ... }
// @for (c of claims(); track c.claimId; let i = $index, last = $last) { ... } @empty { ... }
// $index $first $last $even $odd $count
// @switch (c.status) { @case ('Pending') { ... } @default { ... } }
// @let paid = c.approvedAmount ?? 0;
// @defer (on viewport) { <app-chart /> } @placeholder { ... } @loading (minimum 300ms) { ... } @error { ... }
// Literal @ or braces: &#64;  &#123;  &#125;

// Legacy -> modern
// *ngIf="x; else t"           -> @if (x) { } @else { }
// *ngFor="let c of l; trackBy: f; let i = index" -> @for (c of l; track c.claimId; let i = $index) { }
// [ngSwitch] / *ngSwitchCase   -> @switch / @case
// [ngClass]="{ a: x }"         -> [class]="{ a: x }" or [class.a]="x"
// [ngStyle]="{ 'width.%': p }" -> [style.width.%]="p"
// Migration: ng generate @angular/core:control-flow

const badgeCss: Record<ClaimStatus, string> = { Pending: 'warn', Approved: 'info', Rejected: 'danger', Settled: 'ok' };
```

**Checklist**

- [ ] Write `@if`/`@else if`/`@else` with `as` aliasing
- [ ] Write `@for` with `track c.claimId` and `@empty`
- [ ] Use `$index`, `$first`, `$last`, `$even`, `$count` and aliases in nested loops
- [ ] Render status badges with `@switch` and with a lookup map
- [ ] Use `@let` to simplify a template
- [ ] Explain what `@defer` does and name three triggers
- [ ] Read and convert `*ngIf`, `*ngFor` and `ngSwitch` code
- [ ] Run the control-flow migration schematic and review the result
- [ ] Replace `ngClass`/`ngStyle` with native bindings
- [ ] Build the sortable claims table with totals

**Interview questions (short answers)**

1. **What is built-in control flow?** Template block syntax (`@if`, `@for`, `@switch`) introduced in v17, compiled by Angular, replacing structural directives.
2. **Why is `track` required in `@for`?** So Angular can identify items across changes and reuse DOM nodes; making it mandatory prevents slow re-rendering.
3. **Why not `track $index`?** On sort, filter or insert, items shift positions, so Angular updates every row and per-row state sticks to the wrong item.
4. **What does `@empty` do?** Renders content when the iterated collection is empty, null or undefined.
5. **What contextual variables does `@for` provide?** `$index`, `$first`, `$last`, `$even`, `$odd`, `$count`.
6. **What does `as` do in `@if`?** Stores the condition value in a local variable with a narrowed type.
7. **Does `@switch` fall through?** No; the first matching `@case` renders, with no `break` needed.
8. **What is `@let`?** A read-only template variable declaration (v18.1+).
9. **What is the `*` in `*ngIf`?** Syntactic sugar that wraps the element in an `<ng-template>` for a structural directive.
10. **How do you migrate to the new control flow?** Run `ng generate @angular/core:control-flow` and review the output, especially `track` expressions.
11. **`ngClass` vs `[class]`?** Same result; native `[class]` binding needs no import and is preferred.
12. **Does `@if` hide or destroy content?** Destroys it; use `[hidden]` or CSS to keep it alive but hidden.
13. **What is `@defer`?** A block that lazy-loads its dependencies into a separate chunk and renders on a trigger like `on viewport` or `on idle`.
14. **How do you write a literal `@` in a template?** Use the HTML entity `&#64;`.
