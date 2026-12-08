# Data Binding

How data flows between a component class and its template: interpolation, property, attribute, class and style bindings, event binding, template reference variables and two-way binding with `ngModel` and `model()` signals. We finish with the Claims Portal filter bar.

## 1. The Four Directions of Binding

```mermaid
flowchart LR
    C["Component class (signals, fields)"] -->|"{{ value }} interpolation"| V["Template / DOM"]
    C -->|"[property]=expr"| V
    V -->|"(event)=handler()"| C
    C <-->|"[(ngModel)] / [(value)]"| V
```

| Syntax | Direction | Example |
| --- | --- | --- |
| `{{ expr }}` | Class → view (text) | `{{ claim().patientName }}` |
| `[target]="expr"` | Class → view (property, attribute, class, style) | `[disabled]="saving()"` |
| `(event)="statement"` | View → class | `(click)="approve()"` |
| `[(target)]="state"` | Both ways | `[(ngModel)]="search"` |

Angular evaluates binding expressions during **change detection**. With signals, Angular knows which templates read which signals and refreshes only those (Signals, Change Detection).

## 2. Interpolation `{{ }}`

Interpolation evaluates an expression and inserts the result as **text**.

```ts
@Component({
  selector: 'app-claim-header',
  template: `
    <h2>Claim #{{ claim().claimId }}: {{ claim().patientName }}</h2>
    <p>{{ claim().hospitalName }} · {{ claim().claimDate }}</p>
    <p>Days open: {{ daysOpen() }}</p>
    <p>Amount: {{ claim().amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</p>
    <p>Approved: {{ claim().approvedAmount ?? 'Not yet' }}</p>
    <p>{{ claim().status === 'Pending' ? 'Awaiting review' : 'Closed' }}</p>
  `,
  imports: [CurrencyPipe],
})
export class ClaimHeaderComponent {
  readonly claim = input.required<Claim>();
  protected readonly daysOpen = computed(() =>
    Math.floor((Date.now() - new Date(this.claim().claimDate).getTime()) / 86_400_000));
}
```

- Output is **HTML-escaped**: `{{ '<b>x</b>' }}` shows the tags as text. Angular sanitises `[innerHTML]` bindings (Security in Angular).
- `null` and `undefined` render as empty strings.
- Allowed: property access, method calls, ternary, `??`, `?.`, `!`, arithmetic, comparison, pipes, template literals (v19.2+). Not allowed: assignment (`=`, `+=`), `new`, `++`, bitwise operators, global objects like `window` or `Math` (expose them on the class if needed).
- Interpolation also works inside attribute values: `<img alt="Claim {{ id }}">` is converted to a property binding.

## 3. Property Binding `[prop]`

Sets a **DOM property** (not an HTML attribute) or a **component input** to the value of an expression.

```html
<button type="button" [disabled]="saving() || !canApprove()">Approve</button>
<input [value]="search()" />
<img [src]="hospitalLogoUrl()" [alt]="claim().hospitalName" />
<app-status-badge [status]="claim().status" />
<a [routerLink]="['/claims', claim().claimId]">Open</a>
```

- `[disabled]="false"` actually enables the button (the property is set to `false`). Writing `disabled="false"` (no brackets) sets the **string** `"false"`, which the browser treats as disabled.
- Without brackets, the right side is a **literal string**: `<app-status-badge status="Pending" />` passes `'Pending'`. With brackets it is an **expression**: `[status]="'Pending'"`.
- Property names follow the DOM: `[textContent]`, `[hidden]`, `[innerHTML]`, `[tabIndex]` (camelCase), not HTML attribute names.

**Coming from React:** `[disabled]="saving()"` is `disabled={saving}`. Angular needs the brackets to know the value is an expression.

## 4. Attribute Binding `[attr.x]`

Some HTML attributes have **no matching DOM property** (ARIA attributes, `colspan` in some cases, `data-*`, SVG attributes). Use `attr.`:

```html
<td [attr.colspan]="columns().length">No claims found</td>
<button [attr.aria-expanded]="expanded()" [attr.aria-controls]="'details-' + claim().claimId">Details</button>
<tr [attr.data-claim-id]="claim().claimId"></tr>
<svg><circle [attr.r]="radius()" /></svg>
```

Binding `null` or `undefined` **removes** the attribute: `[attr.aria-describedby]="hasError() ? 'amount-error' : null"`.

## 5. Class and Style Bindings

**Single class**

```html
<tr [class.pending]="c.status === 'Pending'" [class.selected]="c.claimId === selectedId()">...</tr>
```

**Multiple classes**: `[class]` accepts a string, an array, or an object `{ className: boolean }`.

```html
<span [class]="'badge badge-' + status().toLowerCase()">...</span>
<span [class]="['badge', status().toLowerCase()]">...</span>
<div [class]="{ card: true, highlighted: isHighlighted(), compact: compact() }">...</div>
```

Static `class="..."` on the same element is **kept** and merged with bound classes.

**Single style** (with an optional unit suffix)

```html
<div class="bar" [style.width.%]="approvedPercent()"></div>
<p [style.color]="claim().status === 'Rejected' ? '#b91c1c' : null"></p>
<div [style.height.px]="rowHeight"></div>
<div [style.--accent]="accentColor()"></div>        <!-- CSS custom property -->
```

**Multiple styles**

```html
<div [style]="{ 'font-weight': bold() ? 700 : 400, 'background-color': bg() }"></div>
<div [style]="'display: flex; gap: 8px'"></div>
```

**Object identity note:** for `[class]` and `[style]` objects, Angular diffs the values, so a `computed()` returning a new object is fine. Prefer `[class.x]` for one or two classes; it is clearer and cheaper.

`ngClass` and `ngStyle` directives do the same job (older style, still common); see Built-in Control Flow & Directives.

## 6. Event Binding `(event)` and `$event`

```html
<button type="button" (click)="approve()">Approve</button>
<button type="button" (click)="reject(claim().claimId)">Reject</button>
<input (input)="onSearch($event)" />
<input (keydown.enter)="submit()" (keydown.escape)="clear()" />
<form (submit)="save(); $event.preventDefault()"></form>
<app-claim-card [claim]="c" (approve)="onApprove($event)" />
```

- The right side is a **statement**: method calls and assignments to signals via `.set()` are allowed. Multiple statements are separated by `;`.
- `$event` is the **DOM event** for native events (`MouseEvent`, `KeyboardEvent`, `InputEvent`) or the **emitted value** for component outputs (`number` for `approve`).
- **Key filters:** `(keydown.enter)`, `(keyup.escape)`, `(keydown.shift.tab)`, `(keydown.control.s)`.
- Handlers run in the component's context; `this` is the component.

Typing `$event` with `strictTemplates`:

```ts
protected onSearch(event: Event) {
  const value = (event.target as HTMLInputElement).value;   // target is EventTarget | null
  this.search.set(value);
}
```

Casting in the class is the usual approach. A template reference variable (next section) often avoids the cast entirely.

**Listening globally:** in `host: { '(window:resize)': 'onResize()', '(document:keydown.escape)': 'close()' }`.

## 7. Template Reference Variables `#name`

`#name` gives an element (or component/directive instance) a name usable elsewhere in the same template.

```html
<input #searchBox placeholder="Patient or policy" (keydown.enter)="search.set(searchBox.value)" />
<button type="button" (click)="search.set(searchBox.value); searchBox.value = ''">Search</button>
<p>Typed: {{ searchBox.value }}</p>   <!-- does NOT update while typing unless something triggers change detection -->
```

| On | `#ref` refers to |
| --- | --- |
| A plain element | The DOM element (`HTMLInputElement`) |
| A component | The component instance |
| An element with a directive using `exportAs` | `#f="ngForm"`, `#model="ngModel"`, `#menu="matMenu"` |
| `<ng-template>` | A `TemplateRef` |

Template references are scoped to the template (and its blocks). To access an element from the class, use a signal query: `searchBox = viewChild<ElementRef<HTMLInputElement>>('searchBox')` (Lifecycle Hooks covers when it is available).

Note: `searchBox.value = ''` assigns a DOM property in an event statement, which templates allow for template variables' properties. Assigning to component fields directly (`count = 5`) is allowed in event bindings but not for signals; use `count.set(5)`.

## 8. Two-Way Binding

Two-way binding `[(x)]` ("banana in a box") is sugar for a property binding plus an event binding named `xChange`:

```html
<input [(ngModel)]="search" />
<!-- is the same as -->
<input [ngModel]="search" (ngModelChange)="search = $event" />
```

**With `ngModel` (FormsModule)**

```ts
import { FormsModule } from '@angular/forms';

@Component({
  selector: 'app-claim-search',
  imports: [FormsModule],
  template: `
    <input [(ngModel)]="search" name="search" placeholder="Search patient" />
    <select [(ngModel)]="status" name="status">
      <option value="All">All</option>
      <option value="Pending">Pending</option>
      <option value="Approved">Approved</option>
    </select>
    <p>Searching "{{ search() }}" in {{ status() }}</p>
  `,
})
export class ClaimSearchComponent {
  protected readonly search = signal('');                     // ngModel works with writable signals (v17.2+)
  protected readonly status = signal<ClaimStatus | 'All'>('All');
}
```

With a `WritableSignal`, `[(ngModel)]="search"` reads `search()` and calls `search.set(...)` for you; do **not** write `[(ngModel)]="search()"`. Plain fields (`search = ''`) also work but do not notify signal-based change detection as precisely; prefer signals in new code. Template-Driven Forms covers `ngModel` validation.

**With `model()` (your own two-way inputs)**

`model()` creates a writable signal input; the parent can bind it two-way.

```ts
// src/app/shared/page-size-picker/page-size-picker.component.ts
@Component({
  selector: 'app-page-size-picker',
  template: `
    @for (size of sizes; track size) {
      <button type="button" [class.active]="size === pageSize()" (click)="pageSize.set(size)">{{ size }}</button>
    }
  `,
})
export class PageSizePickerComponent {
  readonly pageSize = model(10);          // input "pageSize" + output "pageSizeChange"
  protected readonly sizes = [5, 10, 25, 50];
}
```

```html
<!-- parent: pageSize is a signal in the parent -->
<app-page-size-picker [(pageSize)]="pageSize" />
<p>Showing {{ pageSize() }} per page</p>
```

When the child calls `pageSize.set(25)`, the parent's `pageSize` signal becomes 25. Component Communication compares `model()` with `input()` + `output()`.

**Coming from React:** React has no two-way binding; you write `value={x} onChange={e => setX(e.target.value)}`. `[(ngModel)]` and `model()` remove that boilerplate.

## 9. Binding to Signals

Signals are **functions**: call them in templates.

```ts
export class CounterDemoComponent {
  protected readonly count = signal(0);
  protected readonly doubled = computed(() => this.count() * 2);
  protected readonly claims = signal<Claim[]>([]);
  protected readonly pendingCount = computed(() => this.claims().filter((c) => c.status === 'Pending').length);
}
```

```html
<p>{{ count() }} × 2 = {{ doubled() }}</p>
<button type="button" (click)="count.set(count() + 1)">+1</button>
<button type="button" (click)="count.update(c => c - 1)">-1</button>
<span [class.warn]="pendingCount() > 0">{{ pendingCount() }} pending</span>
```

- Reading `count()` in a template registers a dependency: when `count` changes, Angular marks this view for refresh (this is what makes zoneless work).
- `{{ count }}` without parentheses prints the signal function itself (`[Signal: 0]` style output) and is flagged by an extended diagnostic (`NG8109` "signal not invoked").
- Calling **signals and `computed`** in templates is cheap: they cache. Calling **ordinary methods** is not (next sections).

## 10. Safe Navigation `?.` and Non-Null `!`

Data loaded asynchronously is often `undefined` at first:

```html
<h2>{{ claim()?.patientName }}</h2>                    <!-- empty until loaded -->
<p>{{ claim()?.approvedAmount ?? 'Pending approval' }}</p>
<p>{{ selected()!.policyNo }}</p>                       <!-- you assert it is set; throws if wrong -->
```

Better: narrow once with `@if`:

```html
@if (claim(); as c) {
  <h2>{{ c.patientName }}</h2>
  <p>{{ c.approvedAmount ?? 'Pending approval' }}</p>
} @else {
  <p>Loading...</p>
}
```

## 11. Binding Pitfalls

**Method calls in templates**

```html
<!-- Avoid: runs on every change detection pass of this view -->
<p>Total: {{ calculateTotal() }}</p>
<tr [class.overdue]="isOverdue(c)">...</tr>
```

With default change detection (and Zone.js), every click, timer or HTTP response anywhere can re-run every method in every template. A `reduce` over 1000 claims per pass adds up. Fix with `computed()` (memoised, recomputes only when its signals change) or a **pure pipe** (re-runs only when its input reference changes):

```ts
protected readonly total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));
// <p>Total: {{ total() }}</p>
```

Cheap, side-effect-free methods (`isPending(c)` comparing a string) are fine. The rule is: **no expensive work and no side effects** in template expressions.

**Other pitfalls**

| Pitfall | Symptom | Fix |
| --- | --- | --- |
| Side effects in bindings (`{{ log() }}`, changing state in a getter) | `ExpressionChangedAfterItHasBeenCheckedError` in development | Bindings must be pure; change state in events or effects |
| `attr` vs property confusion | `[colspan]` error "Can't bind to 'colspan'" | Use `[attr.colspan]` |
| String vs expression | `disabled="false"` disables | `[disabled]="false"` |
| Forgetting `()` on signals | Template shows a function | `{{ count() }}` |
| `[(ngModel)]="search()"` | Compile error | `[(ngModel)]="search"` |
| `ngModel` without `FormsModule` | `NG8002: Can't bind to 'ngModel'` | Add `FormsModule` to `imports` |
| Mutating arrays in place (`claims().push(x)`) | View does not update with `OnPush`/signals | `claims.update(list => [...list, x])` |
| `{{ obj }}` | Prints `[object Object]` | Bind a property, or use `json` pipe for debugging |

## 12. Example: The Claim Filter Bar

The filter bar sits on the claims list. It owns no data; it exposes the filter as a `model()` so the parent can bind two-way, and an output for "reset".

```ts
// src/app/features/claims/claim-filter-bar/claim-filter-bar.component.ts
import { ChangeDetectionStrategy, Component, computed, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ClaimStatus } from '../claim.model';

export interface ClaimFilter {
  search: string;
  status: ClaimStatus | 'All';
  minAmount: number | null;
}

export const EMPTY_FILTER: ClaimFilter = { search: '', status: 'All', minAmount: null };

@Component({
  selector: 'app-claim-filter-bar',
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './claim-filter-bar.component.html',
  styleUrl: './claim-filter-bar.component.scss',
})
export class ClaimFilterBarComponent {
  readonly filter = model<ClaimFilter>(EMPTY_FILTER);
  readonly cleared = output<void>();

  protected readonly statuses: (ClaimStatus | 'All')[] = ['All', 'Pending', 'Approved', 'Rejected', 'Settled'];
  protected readonly isFiltered = computed(() => {
    const f = this.filter();
    return f.search !== '' || f.status !== 'All' || f.minAmount !== null;
  });

  protected patch(change: Partial<ClaimFilter>) {
    this.filter.update((f) => ({ ...f, ...change }));        // new object: signals compare by reference
  }

  protected onSearch(event: Event) {
    this.patch({ search: (event.target as HTMLInputElement).value.trim() });
  }

  protected clear(box: HTMLInputElement) {
    box.value = '';
    this.filter.set(EMPTY_FILTER);
    this.cleared.emit();
  }
}
```

```html
<!-- claim-filter-bar.component.html -->
<div class="filter-bar" role="search" [class.active]="isFiltered()">
  <label>
    Search
    <input #searchBox type="search" placeholder="Patient or policy no."
           [value]="filter().search"
           (input)="onSearch($event)"
           (keydown.escape)="clear(searchBox)" />
  </label>

  <label>
    Status
    <select [ngModel]="filter().status" (ngModelChange)="patch({ status: $event })" name="status">
      @for (s of statuses; track s) {
        <option [value]="s">{{ s }}</option>
      }
    </select>
  </label>

  <label>
    Min amount (₹)
    <input type="number" min="0" step="1000"
           [ngModel]="filter().minAmount" (ngModelChange)="patch({ minAmount: $event })" name="minAmount" />
  </label>

  <button type="button" [disabled]="!isFiltered()" [attr.aria-disabled]="!isFiltered()"
          (click)="clear(searchBox)">
    Clear
  </button>
</div>
```

```scss
// claim-filter-bar.component.scss
.filter-bar { display: flex; gap: 1rem; align-items: end; padding: .75rem; border-bottom: 1px solid #e5e7eb; }
.filter-bar.active { background: #f8fafc; }
label { display: flex; flex-direction: column; font-size: .85rem; }
```

Until the HttpClient pages wire up the real API, the list uses the seven sample claims. This file is reused on the Signals and Testing Angular Apps pages:

```ts
// src/app/features/claims/sample-claims.ts  (also imported by tests as src/testing/sample-claims.ts)
import { Claim } from './claim.model';

export const SAMPLE_CLAIMS: Claim[] = [
  { claimId: 1001, policyNo: 'POL-1001', patientName: 'Ravi Kumar',  hospitalName: 'City Care',   claimDate: '2025-05-10', amount: 45000,  approvedAmount: 40000,  status: 'Settled' },
  { claimId: 1002, policyNo: 'POL-1001', patientName: 'Ravi Kumar',  hospitalName: 'Lifeline',    claimDate: '2025-09-02', amount: 120000, approvedAmount: null,   status: 'Pending' },
  { claimId: 1003, policyNo: 'POL-1002', patientName: 'Sunita Shah', hospitalName: 'Lifeline',    claimDate: '2025-07-15', amount: 30000,  approvedAmount: 30000,  status: 'Approved' },
  { claimId: 1004, policyNo: 'POL-1002', patientName: 'Sunita Shah', hospitalName: 'City Care',   claimDate: '2025-12-01', amount: 85000,  approvedAmount: 0,      status: 'Rejected' },
  { claimId: 1005, policyNo: 'POL-1003', patientName: 'Arjun Mehta', hospitalName: 'Apollo Plus', claimDate: '2024-03-20', amount: 250000, approvedAmount: 230000, status: 'Settled' },
  { claimId: 1006, policyNo: 'POL-1003', patientName: 'Arjun Mehta', hospitalName: 'Apollo Plus', claimDate: '2024-08-11', amount: 60000,  approvedAmount: 60000,  status: 'Settled' },
  { claimId: 1007, policyNo: 'POL-1004', patientName: 'Kavya Nair',  hospitalName: 'City Care',   claimDate: '2025-11-05', amount: 15000,  approvedAmount: null,   status: 'Pending' },
];
```

The parent binds it two-way and filters with `computed()`:

```ts
// claims-list.component.ts (excerpt)
@Component({
  selector: 'app-claims-list',
  imports: [ClaimFilterBarComponent, ClaimRowComponent],
  template: `
    <app-claim-filter-bar [(filter)]="filter" (cleared)="page.set(1)" />
    <p>{{ visible().length }} of {{ claims().length }} claims</p>
    <table>
      <tbody>
        @for (c of visible(); track c.claimId) { <tr app-claim-row [claim]="c"></tr> }
      </tbody>
    </table>
  `,
})
export class ClaimsListComponent {
  protected readonly claims = signal<Claim[]>(SAMPLE_CLAIMS);     // replaced by HTTP data later
  protected readonly filter = signal<ClaimFilter>(EMPTY_FILTER);
  protected readonly page = signal(1);

  protected readonly visible = computed(() => {
    const { search, status, minAmount } = this.filter();
    const q = search.toLowerCase();
    return this.claims().filter((c) =>
      (status === 'All' || c.status === status) &&
      (minAmount === null || c.amount >= minAmount) &&
      (q === '' || c.patientName.toLowerCase().includes(q) || c.policyNo.toLowerCase().includes(q)));
  });
}
```

With the sample data, choosing **Pending** shows 1002 (₹1,20,000) and 1007 (₹15,000); adding min amount 50000 leaves only 1002. Later pages move filtering to the API (`GET /api/claims?status=Pending`) and debounce the search box with RxJS.

## 13. Practice

1. **Task:** Show a progress bar of approved amount vs claimed amount for a claim. **Solution:** `protected readonly pct = computed(() => Math.round(((this.claim().approvedAmount ?? 0) / this.claim().amount) * 100));` and `<div class="bar" [style.width.%]="pct()" [attr.aria-valuenow]="pct()" role="progressbar"></div>`. For claim 1001 it is 89%.
2. **Task:** Disable the Approve button unless the user is a `ClaimsOfficer` and the claim is `Pending`. **Solution:** `<button [disabled]="!(isOfficer() && claim().status === 'Pending')" (click)="approve()">Approve</button>` with `isOfficer` a `computed` from the auth service.
3. **Task:** Make a `RatingComponent`-style two-way `selected` status chip group with `model()`. **Solution:** `readonly selected = model<ClaimStatus | 'All'>('All');` with buttons `(click)="selected.set(s)" [class.active]="s === selected()"`; parent uses `<app-status-chips [(selected)]="status" />`.
4. **Task:** Replace `{{ getPendingTotal() }}`, which loops over 5000 claims, with something efficient. **Solution:** `pendingTotal = computed(() => this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));` and `{{ pendingTotal() }}` (135000 for the sample data).
5. **Task:** Search when Enter is pressed, without `[(ngModel)]` or casts. **Solution:** `<input #q (keydown.enter)="search.set(q.value)" /> <button (click)="search.set(q.value)">Go</button>`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `{{ }}` renders escaped text; `[prop]` binds expressions to DOM properties and inputs; `(event)` runs statements; `[(x)]` is `[x]` + `(xChange)`.
- Brackets mean "expression"; without them the value is a literal string.
- Use `[attr.x]` for attributes with no DOM property (ARIA, `colspan`, `data-*`); `null` removes the attribute.
- Use `[class.x]`/`[style.x.unit]` for single values, `[class]`/`[style]` objects for many; static classes are kept.
- `$event` is the DOM event for native events and the emitted value for outputs.
- `#ref` names an element, component or `exportAs` directive in the template.
- `[(ngModel)]` needs `FormsModule` and works with writable signals (`[(ngModel)]="search"`).
- `model()` creates a two-way-bindable signal input.
- Call signals in templates (`count()`); avoid expensive methods, use `computed()` or pure pipes.
- Bindings must not have side effects.

**Cheat sheet**

```ts
// class
protected readonly search = signal('');
protected readonly saving = signal(false);
protected readonly total = computed(() => this.claims().reduce((s, c) => s + c.amount, 0));
readonly pageSize = model(10);             // child: [(pageSize)] in parent
readonly cleared = output<void>();

// template (inside template: `...`)
// {{ total() | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}
// <button [disabled]="saving()" (click)="save()">Save</button>
// <td [attr.colspan]="5"></td>  <tr [class.selected]="c.claimId === selectedId()"></tr>
// <div [class]="{ card: true, dim: saving() }" [style.width.%]="pct()"></div>
// <input #q (keydown.enter)="search.set(q.value)" />
// <input [(ngModel)]="search" name="search" />     (imports: [FormsModule])
// <app-page-size-picker [(pageSize)]="pageSize" />
// @if (claim(); as c) { {{ c.patientName }} }  {{ claim()?.policyNo ?? '-' }}
```

**Checklist**

- [ ] Use interpolation with pipes, ternaries and `??`
- [ ] Bind properties, attributes, classes and styles correctly
- [ ] Handle events, key filters and `$event` with proper typing
- [ ] Use a template reference variable to read an input
- [ ] Two-way bind a signal with `[(ngModel)]`
- [ ] Create a `model()` input and bind it with `[(...)]`
- [ ] Replace template method calls with `computed()`
- [ ] Build the claim filter bar and filter the list with `computed()`

**Interview questions (short answers)**

1. **What kinds of data binding does Angular have?** Interpolation, property binding, event binding and two-way binding (plus attribute, class and style bindings as forms of property binding).
2. **Property vs attribute binding?** Property binding sets a DOM property; `[attr.x]` sets an HTML attribute, needed when no property exists (ARIA, `colspan`).
3. **What does `[(ngModel)]` expand to?** `[ngModel]="x" (ngModelChange)="x = $event"`.
4. **What is `$event`?** The DOM event object for native events, or the emitted value for component outputs.
5. **What is a template reference variable?** A `#name` that refers to an element, component instance, directive (`exportAs`) or `TemplateRef` within the template.
6. **Why avoid method calls in templates?** They run on every change detection check of the view; expensive work should be in `computed()` or pure pipes.
7. **How do you bind a CSS width in percent?** `[style.width.%]="pct()"`.
8. **What does binding `null` to `[attr.x]` do?** Removes the attribute.
9. **What is `model()`?** A signal-based input that can also be written by the child, enabling `[(prop)]` two-way binding from the parent.
10. **Can `ngModel` bind to a signal?** Yes (v17.2+): `[(ngModel)]="search"` with a `WritableSignal`, without calling it.
11. **What causes `ExpressionChangedAfterItHasBeenCheckedError`?** A binding's value changing during the same change detection pass, usually from side effects in bindings or lifecycle hooks; dev-mode only check.
12. **`disabled="false"` vs `[disabled]="false"`?** The first sets the string "false" (still disabled); the second sets the boolean property `false`.
13. **Why must you call signals in templates?** A signal is a getter function; calling it returns the value and registers the dependency for change detection.
