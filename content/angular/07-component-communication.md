# Component Communication

How Angular components pass data down, send events up, share two-way state, project content and reach into each other. The examples build a `ClaimsTable` that renders `ClaimRow` children and reacts when a row emits `approve`.

## 1. The Options at a Glance

Components rarely live alone. The Claims Portal list page has a table, each table has rows, each row has a status badge and an approve button. Data and events have to move between them.

```mermaid
flowchart TD
    P["ClaimsListComponent (page)"] -->|"[claims] input"| T["ClaimsTableComponent"]
    T -->|"[claim] input"| R["ClaimRowComponent"]
    R -->|"(approve) output"| T
    T -->|"(approve) output"| P
    P -.->|"inject()"| S["ClaimsService"]
    T -.->|"inject()"| S
```

| Direction | Modern API (v17+ / stable v19) | Older style you will still meet |
| --- | --- | --- |
| Parent to child | `input()`, `input.required()` | `@Input()` |
| Child to parent | `output()` | `@Output() x = new EventEmitter<T>()` |
| Two-way | `model()` with `[(x)]` | `@Input() x` + `@Output() xChange` |
| Parent reads child | `viewChild()`, `viewChildren()` | `@ViewChild`, `@ViewChildren` |
| Read projected content | `contentChild()`, `contentChildren()` | `@ContentChild`, `@ContentChildren` |
| Pass markup in | `<ng-content>` | same |
| Unrelated components | Shared service (signals or RxJS) | same |

## 2. Parent to Child with `input()`

`input()` declares a **signal input**. The parent binds with `[name]="value"`; inside the child you read it by calling it: `claim()`.

```ts
// src/app/features/claims/claim-row/claim-row.component.ts
import { Component, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { Claim } from '../claim.model';

@Component({
  selector: 'tr[app-claim-row]',          // attribute selector keeps <table> markup valid
  imports: [CurrencyPipe],
  template: `
    <td>{{ claim().claimId }}</td>
    <td>{{ claim().patientName }}</td>
    <td>{{ claim().hospitalName }}</td>
    <td>{{ claim().amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td>
    <td>{{ claim().status }}</td>
    @if (showActions()) { <td>...</td> }
  `,
})
export class ClaimRowComponent {
  claim = input.required<Claim>();          // InputSignal<Claim>; must be bound
  showActions = input(false);               // InputSignal<boolean>; default false
}
```

```html
<!-- parent template -->
<tr app-claim-row [claim]="c" [showActions]="canApprove()"></tr>
```

**Key facts**

- `input<T>(default)` returns `InputSignal<T>`. Without a default the type is `T | undefined`.
- `input.required<T>()` has no default; the compiler errors if a parent forgets to bind it (template type-checking).
- Inputs are **read-only** from inside the child: there is no `.set()`. Use `model()` (section 5) or a local `linkedSignal` if the child needs to change it.
- Because inputs are signals, derived values are just `computed()`:

```ts
isPending = computed(() => this.claim().status === 'Pending');
```

**Transforms and aliases**

```ts
import { booleanAttribute, numberAttribute, input } from '@angular/core';

export class StatusBadgeComponent {
  // <app-status-badge compact>  -> true (attribute present, value '')
  compact = input(false, { transform: booleanAttribute });

  // <app-claims-table pageSize="10"> -> 10 (number, not '10')
  pageSize = input(10, { transform: numberAttribute });

  // public name differs from the property name
  status = input.required<ClaimStatus>({ alias: 'claimStatus' });
}
```

```html
<app-status-badge compact claimStatus="Pending" />
```

Use aliases sparingly; they make it harder to search for usages. Transforms should be pure and cheap: they run each time the bound value changes.

**Coming from C#:** an input is like a constructor parameter or init-only property that the parent supplies, except it can change over time and the child reacts automatically.

## 3. Legacy `@Input()`

Older code (and many libraries) uses decorators on plain fields.

```ts
import { Component, Input, booleanAttribute } from '@angular/core';

@Component({ selector: 'app-claim-row-legacy', template: `{{ claim.patientName }}` })
export class ClaimRowLegacyComponent {
  @Input({ required: true }) claim!: Claim;                 // required: v16+
  @Input({ transform: booleanAttribute }) compact = false;  // transform: v16.1+
  @Input('claimStatus') status?: ClaimStatus;               // alias

  // React to changes with a setter or ngOnChanges (see Lifecycle Hooks)
  private _amount = 0;
  @Input() set amount(v: number) { this._amount = Math.max(0, v); }
  get amount() { return this._amount; }
}
```

Differences from signal inputs: the value is a plain field (no `()`), derived values need `ngOnChanges` or setters, and OnPush components only update when the reference changes. Signal inputs are the recommended default in v19+, and `ng generate @angular/core:signal-input-migration` converts most of them automatically.

## 4. Child to Parent with `output()`

`output<T>()` returns an `OutputEmitterRef<T>`. The child calls `.emit(value)`; the parent listens with `(name)="handler($event)"`.

```ts
// claim-row.component.ts (actions added)
import { Component, computed, input, output } from '@angular/core';

export interface ApproveEvent { claimId: number; approvedAmount: number; }

@Component({
  selector: 'tr[app-claim-row]',
  imports: [CurrencyPipe],
  template: `
    <td>{{ claim().claimId }}</td>
    <td>{{ claim().patientName }}</td>
    <td>{{ claim().amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td>
    <td>{{ claim().status }}</td>
    <td>
      @if (isPending()) {
        <button type="button" (click)="onApprove()">Approve</button>
        <button type="button" (click)="reject.emit(claim().claimId)">Reject</button>
      }
    </td>
  `,
})
export class ClaimRowComponent {
  claim = input.required<Claim>();
  approve = output<ApproveEvent>();
  reject = output<number>();

  isPending = computed(() => this.claim().status === 'Pending');

  onApprove() {
    const c = this.claim();
    this.approve.emit({ claimId: c.claimId, approvedAmount: c.amount });
  }
}
```

**Output names:** use a verb or past-tense event name (`approve`, `selected`, `pageChange`), not `onApprove`. Do not name outputs after native DOM events like `click` unless you intend to shadow them.

**`outputFromObservable`** turns an existing Observable into an output, and `outputToObservable` lets code subscribe to another component's output as a stream (both in `@angular/core/rxjs-interop`).

```ts
import { outputFromObservable } from '@angular/core/rxjs-interop';
searchChange = outputFromObservable(this.searchControl.valueChanges.pipe(debounceTime(300)));
```

**Legacy `@Output()` with `EventEmitter`**

```ts
import { Output, EventEmitter } from '@angular/core';

export class ClaimRowLegacyComponent {
  @Output() approve = new EventEmitter<ApproveEvent>();
  onApprove() { this.approve.emit({ claimId: this.claim.claimId, approvedAmount: this.claim.amount }); }
}
```

`EventEmitter` extends RxJS `Subject`, which is why old code sometimes subscribes to it directly. `output()` is lighter, is not an Observable, and cleans up automatically when the component is destroyed. The parent's template syntax `(approve)="..."` is identical for both.

**Angular events do not bubble.** `(approve)` only fires on the direct parent that bound it. To reach the page, the table re-emits (section 6) or you use a service.

## 5. Two-Way Binding with `model()`

`model()` is a **writable** input. The child can `.set()` or `.update()` it, and Angular emits an implicit `<name>Change` output so the parent can use banana-in-a-box `[( )]`.

```ts
// src/app/shared/page-size-picker.component.ts
import { Component, model } from '@angular/core';

@Component({
  selector: 'app-page-size-picker',
  template: `
    @for (size of [5, 10, 25]; track size) {
      <button type="button" [class.active]="size === pageSize()" (click)="pageSize.set(size)">
        {{ size }}
      </button>
    }
  `,
})
export class PageSizePickerComponent {
  pageSize = model(10);                 // ModelSignal<number>
}
```

```ts
// parent
@Component({
  imports: [PageSizePickerComponent],
  template: `
    <app-page-size-picker [(pageSize)]="pageSize" />
    <p>Showing {{ pageSize() }} per page</p>
  `,
})
export class ClaimsListComponent {
  pageSize = signal(10);                // bind a signal: Angular keeps both in sync
}
```

- The parent can bind a writable `signal` (recommended) or a plain field.
- `[(pageSize)]="x"` expands to `[pageSize]="x" (pageSizeChange)="x = $event"`.
- `model.required<T>()` exists too.
- Legacy equivalent: `@Input() pageSize = 10; @Output() pageSizeChange = new EventEmitter<number>();`.

Use `model()` for small UI controls (toggles, pickers, tabs). For form fields, prefer forms APIs (Reactive Forms page) or implement `ControlValueAccessor`.

## 6. Worked Example: ClaimsTable and ClaimRow

The table receives claims from the page, renders a row per claim, and re-emits `approve` upward. The page calls the service.

```ts
// src/app/features/claims/claims-table/claims-table.component.ts
import { Component, computed, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { Claim } from '../claim.model';
import { ApproveEvent, ClaimRowComponent } from '../claim-row/claim-row.component';

@Component({
  selector: 'app-claims-table',
  imports: [ClaimRowComponent, CurrencyPipe],
  template: `
    <table>
      <thead>
        <tr><th>ID</th><th>Patient</th><th>Amount</th><th>Status</th><th></th></tr>
      </thead>
      <tbody>
        @for (c of claims(); track c.claimId) {
          <tr app-claim-row [claim]="c" (approve)="approve.emit($event)" (reject)="reject.emit($event)"></tr>
        } @empty {
          <tr><td colspan="5">No claims</td></tr>
        }
      </tbody>
      <tfoot>
        <tr><td colspan="2">Total</td><td>{{ total() | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td></tr>
      </tfoot>
    </table>
  `,
})
export class ClaimsTableComponent {
  claims = input.required<Claim[]>();
  approve = output<ApproveEvent>();
  reject = output<number>();

  total = computed(() => this.claims().reduce((sum, c) => sum + c.amount, 0));
}
```

```ts
// src/app/features/claims/claims-list/claims-list.component.ts
import { Component, inject } from '@angular/core';
import { ClaimsTableComponent } from '../claims-table/claims-table.component';
import { ClaimsService } from '../claims.service';
import { ApproveEvent } from '../claim-row/claim-row.component';

@Component({
  selector: 'app-claims-list',
  imports: [ClaimsTableComponent],
  template: `
    <h2>Claims</h2>
    <app-claims-table [claims]="claims()" (approve)="onApprove($event)" (reject)="onReject($event)" />
  `,
})
export class ClaimsListComponent {
  private claimsService = inject(ClaimsService);
  claims = this.claimsService.claims;          // a signal exposed by the service

  onApprove(e: ApproveEvent) {
    this.claimsService.approve(e.claimId, e.approvedAmount);   // POST /api/claims/{id}/approve
  }
  onReject(id: number) {
    this.claimsService.reject(id);
  }
}
```

With the seven sample claims the footer shows **₹6,05,000**. Clicking Approve on row 1002 emits `{ claimId: 1002, approvedAmount: 120000 }` from the row, the table re-emits it, and the page calls the service.

**Design rule:** keep the table and row **presentational** (inputs in, outputs out, no service calls). The page is the **container** that talks to services. Presentational components are easy to test and reuse, and work well with OnPush (see Change Detection).

## 7. Content Projection with `<ng-content>`

Inputs pass data; projection passes **markup**. The parent puts elements between the child's tags, and the child decides where they appear.

**Single slot**

```ts
@Component({
  selector: 'app-card',
  template: `
    <section class="card">
      <ng-content />
    </section>
  `,
})
export class CardComponent {}
```

```html
<app-card>
  <h3>Pending claims</h3>
  <p>2 claims, ₹1,35,000</p>
</app-card>
```

**Multi-slot with `select`**

```ts
@Component({
  selector: 'app-panel',
  template: `
    <header><ng-content select="[panel-title]" /></header>
    <div class="body"><ng-content /></div>                <!-- everything else -->
    <footer><ng-content select="app-panel-actions, .actions" /></footer>
  `,
})
export class PanelComponent {}
```

```html
<app-panel>
  <h3 panel-title>Claim 1002</h3>
  <p>Ravi Kumar, Lifeline, ₹1,20,000</p>
  <div class="actions"><button>Approve</button></div>
</app-panel>
```

- `select` accepts CSS selectors: element names, `[attribute]`, `.class`, and comma lists.
- Elements that match no slot go to the default `<ng-content>` (one without `select`). If there is no default slot they are dropped.
- `<ng-content>` cannot be inside `@if` or `@for` to show content conditionally. Content is always created by the parent, even if the slot is hidden. For conditional or repeated content, accept an `<ng-template>` and render it with `ngTemplateOutlet` (Dynamic Components & Deferrable Views page).
- `ngProjectAs="[panel-title]"` on an `<ng-container>` lets it match a selector it would not otherwise match.
- Fallback content inside `<ng-content>` (shown when nothing is projected) is supported in v18+.

**Angular vs React:** `<ng-content>` is like `props.children`; multiple slots are like passing several named props containing JSX (`header={...}`, `footer={...}`).

## 8. Signal Queries: `viewChild`, `viewChildren`, `contentChild`

Queries give a component a reference to elements or components in its own template (view queries) or in projected content (content queries). Signal queries (stable in v19) return signals that update automatically.

```ts
import { Component, ElementRef, afterNextRender, input, viewChild, viewChildren } from '@angular/core';

@Component({
  selector: 'app-claims-search',
  imports: [ClaimRowComponent],
  template: `
    <input #search placeholder="Search patient" />
    <table>
      @for (c of claims(); track c.claimId) {
        <tr app-claim-row [claim]="c"></tr>
      }
    </table>
  `,
})
export class ClaimsSearchComponent {
  claims = input.required<Claim[]>();

  searchBox = viewChild.required<ElementRef<HTMLInputElement>>('search');   // by template ref
  rows = viewChildren(ClaimRowComponent);                                  // Signal<readonly ClaimRowComponent[]>

  constructor() {
    afterNextRender(() => this.searchBox().nativeElement.focus());          // DOM exists after first render
  }
}
```

```ts
@Component({
  selector: 'app-panel',
  template: `<ng-content select="[panel-title]" /><ng-content />`,
})
export class PanelComponent {
  title = contentChild<ElementRef>('title');               // matches <h3 #title panel-title>
  actions = contentChildren(ActionButtonDirective);        // all projected action buttons
}
```

| Query | Looks in | Returns |
| --- | --- | --- |
| `viewChild(locator)` | Own template | `Signal<T \| undefined>` |
| `viewChild.required(locator)` | Own template | `Signal<T>` (throws if read before available) |
| `viewChildren(locator)` | Own template | `Signal<readonly T[]>` |
| `contentChild(locator)` | Projected content | `Signal<T \| undefined>` |
| `contentChildren(locator, { descendants })` | Projected content | `Signal<readonly T[]>` |

- The locator is a template reference name (`'search'`) or a component/directive class.
- `{ read: ElementRef }` reads a different token from the matched node, e.g. the host element of a component.
- View query results are available after the view is created; read them in `computed`, `effect`, `afterNextRender`, or event handlers, not in the constructor.

**Legacy decorators**

```ts
@ViewChild('search', { static: true }) searchBox!: ElementRef<HTMLInputElement>;  // ready in ngOnInit
@ViewChild(ClaimRowComponent) firstRow?: ClaimRowComponent;                       // ready in ngAfterViewInit
@ViewChildren(ClaimRowComponent) rows!: QueryList<ClaimRowComponent>;            // rows.changes is an Observable
@ContentChild('title') title?: ElementRef;
```

`static: true` resolves the query before change detection runs (only for elements not inside control flow). Signal queries remove the need for `static` and `QueryList.changes`.

**Use queries sparingly.** Calling methods on a child (`rows()[0].highlight()`) couples parent and child tightly. Prefer inputs and outputs; use queries for DOM focus, measuring, or third-party widgets.

## 9. Sharing State Through a Service

When components are siblings or far apart (header badge and list page both need the pending count), passing inputs through every level ("prop drilling") gets messy. Put the state in an injectable service and inject it where needed.

```ts
// src/app/features/claims/claims.service.ts (excerpt)
@Injectable({ providedIn: 'root' })
export class ClaimsService {
  private readonly _claims = signal<Claim[]>([]);
  readonly claims = this._claims.asReadonly();
  readonly pendingCount = computed(() => this._claims().filter(c => c.status === 'Pending').length);
}
```

```ts
// header component, anywhere in the tree
pending = inject(ClaimsService).pendingCount;   // template: {{ pending() }} pending
```

How services are created and scoped is covered on the Services & Dependency Injection page; larger shared state (NgRx SignalStore) is on the State Management page.

## 10. Comparison of Techniques

| Technique | Use when | Coupling | Notes |
| --- | --- | --- | --- |
| `input()` | Parent owns data the child displays | Low | Default choice; read-only in child |
| `output()` | Child reports a user action | Low | Does not bubble |
| `model()` | Child UI control edits a parent value | Low | Use with `[(x)]` |
| `<ng-content>` | Parent supplies markup/layout | Low | Content always instantiated |
| `ng-template` + outlet | Conditional/repeated parent markup | Low | More flexible than `ng-content` |
| `viewChild()` | Parent needs a DOM node or child API | High | Focus, scroll, third-party widgets |
| `contentChild()` | Wrapper inspects projected content | Medium | Tabs, accordions |
| Service with signals | Siblings or distant components | Medium | Shared state, caching |
| Router params / state | Data tied to the URL | Low | Routing & Navigation page |
| Store (NgRx) | App-wide complex state | Medium | State Management page |

## 11. Angular vs React

| Concept | Angular | React |
| --- | --- | --- |
| Pass data down | `[claim]="c"` + `claim = input.required<Claim>()` | `<ClaimRow claim={c} />` + `props.claim` |
| Read the value | `this.claim()` (signal) | `props.claim` |
| Event up | `approve = output<ApproveEvent>()`, parent `(approve)="..."` | `onApprove` callback prop |
| Two-way | `model()` + `[(x)]` | Value prop + `onChange` prop (controlled) |
| Children | `<ng-content>` / multi-slot `select` | `children`, named JSX props |
| Ref to child | `viewChild()` | `useRef` + `forwardRef`/ref prop (React 19) |
| Context | Services + DI | Context API / Redux |
| Required props | `input.required()` (compile-time check) | TypeScript required prop |

The biggest mental shift: in React, events are just function props. In Angular, outputs are declared separately from inputs and the parent subscribes with `( )` event binding syntax. Callback inputs (`onApprove = input<() => void>()`) technically work in Angular but are not idiomatic.

## 12. Practice

**1. Required input with a transform.** Create `StatusBadgeComponent` with a required `status` input and a boolean `compact` input usable as a bare attribute.

```ts
@Component({
  selector: 'app-status-badge',
  template: `<span class="badge" [class]="status().toLowerCase()" [class.compact]="compact()">{{ status() }}</span>`,
})
export class StatusBadgeComponent {
  status = input.required<ClaimStatus>();
  compact = input(false, { transform: booleanAttribute });
}
// <app-status-badge [status]="c.status" compact />
```

**2. Emit a selection.** Make `ClaimRowComponent` emit `selected` with the claim when the row is clicked, and show the selected patient in the page.

```ts
// row
selected = output<Claim>();
host: { '(click)': 'selected.emit(claim())' }      // in @Component metadata

// page
selectedClaim = signal<Claim | null>(null);
// <tr app-claim-row [claim]="c" (selected)="selectedClaim.set($event)"></tr>
// <p>Selected: {{ selectedClaim()?.patientName }}</p>
```

**3. Two-way status filter.** Build `StatusFilterComponent` with `status = model<ClaimStatus | 'All'>('All')` and buttons for each status; bind it from the list page with `[(status)]`.

```ts
export class StatusFilterComponent {
  status = model<ClaimStatus | 'All'>('All');
  options: (ClaimStatus | 'All')[] = ['All', 'Pending', 'Approved', 'Rejected', 'Settled'];
}
// template: @for (o of options; track o) { <button (click)="status.set(o)">{{ o }}</button> }
// page: filter = signal<ClaimStatus | 'All'>('All'); <app-status-filter [(status)]="filter" />
```

**4. Multi-slot card.** Create `app-card` with `[card-title]`, default and `[card-footer]` slots.

```ts
template: `
  <div class="title"><ng-content select="[card-title]" /></div>
  <div class="body"><ng-content /></div>
  <div class="footer"><ng-content select="[card-footer]" /></div>
`
```

**5. Focus with `viewChild`.** On the New Claim page, focus the amount input after the first render.

```ts
amount = viewChild.required<ElementRef<HTMLInputElement>>('amount');
constructor() { afterNextRender(() => this.amount().nativeElement.focus()); }
```

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `input()` / `input.required()` are signal inputs: read with `()`, read-only in the child, derive with `computed()`.
- `transform` (e.g. `booleanAttribute`, `numberAttribute`) converts bound values; `alias` changes the public name.
- `output()` + `.emit()` sends events up; the parent listens with `(name)="...($event)"`. Events do not bubble.
- `model()` is a writable input that enables `[(name)]` two-way binding.
- `<ng-content>` projects markup; `select` creates named slots; unmatched content goes to the default slot.
- `viewChild`/`viewChildren` query the own template; `contentChild`/`contentChildren` query projected content. Results are signals.
- Keep presentational components (inputs/outputs) separate from containers (services, routing).
- For siblings or distant components, share state through a service.
- Legacy `@Input`, `@Output` + `EventEmitter`, `@ViewChild` still work and are common in older code.

**Cheat sheet**

```ts
// child
claim = input.required<Claim>();
compact = input(false, { transform: booleanAttribute });
status = input<ClaimStatus>('Pending', { alias: 'claimStatus' });
approve = output<{ claimId: number; approvedAmount: number }>();
pageSize = model(10);
searchBox = viewChild.required<ElementRef<HTMLInputElement>>('search');
rows = viewChildren(ClaimRowComponent);
title = contentChild<ElementRef>('title');
isPending = computed(() => this.claim().status === 'Pending');
onApprove() { this.approve.emit({ claimId: this.claim().claimId, approvedAmount: this.claim().amount }); }

// parent template
// <tr app-claim-row [claim]="c" (approve)="onApprove($event)"></tr>
// <app-page-size-picker [(pageSize)]="pageSize" />
// <app-panel><h3 panel-title>Claim 1002</h3><p>Body</p></app-panel>

// legacy
@Input({ required: true }) claimLegacy!: Claim;
@Output() approveLegacy = new EventEmitter<number>();
@ViewChild('search') searchLegacy?: ElementRef;
```

**Checklist**

- [ ] Declare required and optional signal inputs and bind them from a parent
- [ ] Use `booleanAttribute` so `<app-x compact>` works
- [ ] Emit an event with `output()` and handle `$event` in the parent
- [ ] Re-emit a child event through an intermediate component
- [ ] Build a two-way control with `model()` and `[( )]`
- [ ] Create a multi-slot component with `<ng-content select>`
- [ ] Use `viewChild` + `afterNextRender` to focus an input
- [ ] Share a value between siblings through a service
- [ ] Recognise and convert legacy `@Input`/`@Output`/`@ViewChild` code

**Interview questions (short answers)**

1. **How does a parent pass data to a child?** Property binding `[name]="value"` to a child `input()` (or legacy `@Input()`).
2. **What is the difference between `input()` and `input.required()`?** `input()` can have a default and may be unbound; `input.required()` must be bound, checked at compile time.
3. **Can a child change its input?** Not a signal input; use `model()` for two-way, or copy it into a local/linked signal.
4. **What does `booleanAttribute` do?** Converts attribute-style values (`''`, `'true'`) to `true`, so a bare attribute enables the flag.
5. **How does a child notify a parent?** Declare `output<T>()`, call `.emit(value)`; the parent binds `(name)="handler($event)"`.
6. **`output()` vs `EventEmitter`?** `output()` is lighter, not an Observable, and auto-cleaned; `EventEmitter` is an RxJS Subject used with `@Output()`.
7. **Do Angular component events bubble?** No. Only the direct parent can listen; re-emit or use a service.
8. **How does `[(x)]` work?** It is `[x]="v" (xChange)="v = $event"`; `model()` creates the `xChange` output for you.
9. **What is content projection?** Passing markup between a component's tags and rendering it with `<ng-content>`, optionally into named slots via `select`.
10. **Why can't you wrap `<ng-content>` in `@if` to avoid creating content?** Projected content is created by the parent regardless; use `ng-template` + `ngTemplateOutlet` for lazy content.
11. **`viewChild` vs `contentChild`?** `viewChild` searches the component's own template; `contentChild` searches content projected into it.
12. **When are view query results available?** After the view is created: in `afterNextRender`, effects, `ngAfterViewInit` (legacy), or event handlers, not in the constructor.
13. **What does `static: true` mean on `@ViewChild`?** Resolve before first change detection so it is ready in `ngOnInit`; only for nodes not inside control flow.
14. **How do two sibling components share data?** Through a common parent (input/output) or, better for distant components, an injected service holding signals.
15. **Presentational vs container components?** Presentational take inputs and emit outputs only; containers inject services and handle data and routing.
