# Components & Templates

What an Angular component is, every important `@Component` option, standalone components and the `imports` array, and the template building blocks. We build `ClaimCardComponent` and `StatusBadgeComponent` for the Claims Portal and map out its component tree.

## 1. What a Component Is

A component is the unit of UI in Angular. It has three parts:

| Part | What it is | Where |
| --- | --- | --- |
| Class | State and behaviour (TypeScript) | `claim-card.component.ts` |
| Template | The HTML it renders, with Angular syntax | `template:` or `claim-card.component.html` |
| Styles | CSS scoped to this component | `styles:` or `claim-card.component.scss` |

The `@Component` decorator ties them together and gives the component a **selector**, the custom HTML tag other templates use to place it.

```ts
// src/app/shared/hello/hello.component.ts
import { Component, signal } from '@angular/core';

@Component({
  selector: 'app-hello',
  template: `<p>Hello, {{ name() }}!</p> <button (click)="name.set('Sunita')">Change</button>`,
  styles: `p { font-weight: 600; }`,
})
export class HelloComponent {
  protected readonly name = signal('Ravi');
}
```

Use it from another component's template as `<app-hello />` after adding `HelloComponent` to that component's `imports`.

## 2. `@Component` Metadata

| Option | Type | Purpose |
| --- | --- | --- |
| `selector` | string | CSS selector that matches the host element: `'app-claim-card'` (element), `'[appX]'` (attribute), `'.x'` (class, rare) |
| `template` | string | Inline template |
| `templateUrl` | string | Path to an external `.html` file |
| `styles` | string or string[] | Inline styles (a single string is allowed since v17) |
| `styleUrl` / `styleUrls` | string / string[] | External stylesheet(s); `styleUrl` (singular) since v17 |
| `imports` | array | Components, directives and pipes this template uses |
| `changeDetection` | `ChangeDetectionStrategy.OnPush` or `Default` | When the view is checked (Change Detection page) |
| `encapsulation` | `ViewEncapsulation.Emulated` (default), `None`, `ShadowDom` | How styles are scoped |
| `host` | object | Bindings and listeners on the host element |
| `providers` | array | Services scoped to this component and its children |
| `viewProviders` | array | Services visible to the view but not to projected content |
| `standalone` | boolean | `true` by default since v19; `false` only for components declared in an NgModule |
| `exportAs` | string | Name for template reference variables (`#menu="appMenu"`) |
| `hostDirectives` | array | Apply directives to the host (directive composition API) |
| `animations` | array | Animation triggers (`@angular/animations`) |
| `preserveWhitespaces` | boolean | Keep template whitespace (default `false`) |

Only `selector` (for components used in templates) and a template are needed in practice. Routed components do not even need a selector, but it is still conventional to give one.

**`OnPush` everywhere:** with signals and zoneless change detection, `changeDetection: ChangeDetectionStrategy.OnPush` is the recommended default for new components; the CLI can generate it via the schematic option `"changeDetection": "OnPush"`. Examples on this page include it where it matters.

## 3. Standalone Components and the `imports` Array

A **standalone** component declares its own template dependencies in `imports`. Since v19 every component is standalone unless you say `standalone: false`.

```ts
import { Component } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { StatusBadgeComponent } from '../../../shared/status-badge/status-badge.component';

@Component({
  selector: 'app-claim-card',
  imports: [StatusBadgeComponent, RouterLink, CurrencyPipe, DatePipe],   // everything the template uses
  templateUrl: './claim-card.component.html',
})
export class ClaimCardComponent {}
```

Rules:

- If the template uses `<app-status-badge>`, `routerLink`, `| currency` or `[(ngModel)]`, the matching class (`StatusBadgeComponent`, `RouterLink`, `CurrencyPipe`, `FormsModule`) must be in `imports`.
- **Built-in control flow** (`@if`, `@for`, `@switch`, `@defer`, `@let`) needs **no** import.
- You can import NgModules too (`FormsModule`, `ReactiveFormsModule`, Material modules) and they bring their exported directives.
- Forgetting an import produces a compile error such as `NG8001: 'app-status-badge' is not a known element` or `NG8004: No pipe found with name 'currency'`. The Language Service offers a quick fix.
- Unused imports produce a warning (v19+), so the list stays accurate.

**Older style (NgModules):** components were declared in an `@NgModule({ declarations: [...], imports: [...] })`, and the module, not the component, decided what a template could use. You will see `standalone: true` in v14-v18 code; it is redundant from v19.

## 4. Building `StatusBadgeComponent`

A small, reusable, **presentational** component: takes a status, shows a coloured pill.

```ts
// src/app/shared/status-badge/status-badge.component.ts
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ClaimStatus } from '../../features/claims/claim.model';

@Component({
  selector: 'app-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `{{ status() }}`,
  host: {
    class: 'badge',                         // static class on <app-status-badge>
    '[class]': 'cssClass()',                // dynamic class binding on the host
    '[attr.aria-label]': '"Status: " + status()',
  },
  styles: `
    :host { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 0.8rem; font-weight: 600; }
    :host(.badge-pending)  { background: #fff4ce; color: #7a5b00; }
    :host(.badge-approved) { background: #dbeafe; color: #1e40af; }
    :host(.badge-rejected) { background: #fde2e2; color: #9b1c1c; }
    :host(.badge-settled)  { background: #dcfce7; color: #166534; }
  `,
})
export class StatusBadgeComponent {
  readonly status = input.required<ClaimStatus>();
  protected readonly cssClass = computed(() => `badge-${this.status().toLowerCase()}`);
}
```

Usage: `<app-status-badge [status]="claim.status" />` renders `<app-status-badge class="badge badge-pending">Pending</app-status-badge>`.

Notes:

- `input.required<ClaimStatus>()` is a **signal input** (Component Communication covers inputs in depth). Read it as `status()`.
- `host` bindings style the component's own element, so no wrapper `<span>` is needed. Static `class: 'badge'` and the `[class]` binding merge.
- `:host` in styles targets the host element.

## 5. Building `ClaimCardComponent`

A card for one claim, used on a mobile-friendly list and the dashboard.

```ts
// src/app/features/claims/claim-card/claim-card.component.ts
import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Claim } from '../claim.model';
import { StatusBadgeComponent } from '../../../shared/status-badge/status-badge.component';

@Component({
  selector: 'app-claim-card',
  imports: [StatusBadgeComponent, RouterLink, CurrencyPipe, DatePipe],
  templateUrl: './claim-card.component.html',
  styleUrl: './claim-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ClaimCardComponent {
  readonly claim = input.required<Claim>();
  readonly canApprove = input(false);              // optional input with default
  readonly approve = output<number>();             // emits claimId

  protected readonly isPending = computed(() => this.claim().status === 'Pending');
}
```

```html
<!-- claim-card.component.html -->
<article class="card">
  <header>
    <a [routerLink]="['/claims', claim().claimId]">#{{ claim().claimId }}</a>
    <app-status-badge [status]="claim().status" />
  </header>

  <h3>{{ claim().patientName }}</h3>
  <p class="muted">{{ claim().policyNo }} · {{ claim().hospitalName }}</p>
  <p>{{ claim().claimDate | date: 'dd MMM yyyy' }}</p>
  <p class="amount">{{ claim().amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</p>

  @if (claim().approvedAmount !== null) {
    <p>Approved: {{ claim().approvedAmount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</p>
  }

  @if (canApprove() && isPending()) {
    <button type="button" (click)="approve.emit(claim().claimId)">Approve</button>
  }
</article>
```

```scss
// claim-card.component.scss
.card { border: 1px solid #e5e7eb; border-radius: 8px; padding: 1rem; }
header { display: flex; justify-content: space-between; align-items: center; }
.muted { color: #6b7280; }
.amount { font-size: 1.25rem; font-weight: 700; }
```

The `en-IN` locale must be registered once for the currency pipe to group as `₹1,20,000` (`registerLocaleData(localeEnIn)` in `main.ts`; see Pipes).

Using the card from a parent:

```ts
@Component({
  selector: 'app-claims-grid',
  imports: [ClaimCardComponent],
  template: `
    @for (c of claims(); track c.claimId) {
      <app-claim-card [claim]="c" [canApprove]="true" (approve)="onApprove($event)" />
    }
  `,
})
export class ClaimsGridComponent {
  readonly claims = input.required<Claim[]>();
  protected onApprove(id: number) { console.log('approve', id); }
}
```

## 6. Template Syntax Overview

Each construct has its own page; this is the map.

| Syntax | Example | Meaning | Page |
| --- | --- | --- | --- |
| Interpolation | `{{ claim().patientName }}` | Render a value as text | Data Binding |
| Property binding | `[disabled]="saving()"` | Set a DOM/component property | Data Binding |
| Attribute binding | `[attr.aria-label]="label"` | Set an HTML attribute | Data Binding |
| Class / style binding | `[class.active]="x"`, `[style.width.%]="pct"` | Toggle classes and styles | Data Binding |
| Event binding | `(click)="save()"` | Listen to an event | Data Binding |
| Two-way binding | `[(ngModel)]="search"`, `[(value)]="v"` | Property + event pair | Data Binding |
| Template reference | `#searchBox` | Name an element in the template | Data Binding |
| Control flow | `@if`, `@for`, `@switch` | Conditionals and loops | Built-in Control Flow & Directives |
| Local variable | `@let total = sum();` | Template variable | Built-in Control Flow & Directives |
| Pipes | `amount \| currency: 'INR'` | Format values | Pipes |
| Deferred loading | `@defer (on viewport) { ... }` | Lazy-load a block | Dynamic Components & Deferrable Views |
| Content projection | `<ng-content />` | Insert parent-provided markup | Component Communication |

Templates are **not** JavaScript: no `new`, no assignments with `=` in interpolation, no `window`/`console` globals (expose what you need on the class). Newer versions accept more operators: template literals (v19.2+), `typeof`, `in`, exponent `**`, `void` (v20). Keep expressions short and move logic to `computed()`.

## 7. The Claims Portal Component Tree

```mermaid
flowchart TD
    APP["App (app-root)"] --> HDR["HeaderComponent"]
    APP --> OUT["router-outlet"]
    OUT --> LOGIN["LoginComponent /login"]
    OUT --> LIST["ClaimsListComponent /claims"]
    OUT --> DET["ClaimDetailsComponent /claims/:id"]
    OUT --> NEW["NewClaimComponent /claims/new"]
    LIST --> FILTER["ClaimFilterBarComponent"]
    LIST --> SUMMARY["ClaimsSummaryComponent"]
    LIST --> TABLE["ClaimsTableComponent"]
    TABLE --> BADGE1["StatusBadgeComponent"]
    LIST --> PAGER["PagerComponent"]
    DET --> CARD["ClaimCardComponent"]
    CARD --> BADGE2["StatusBadgeComponent"]
    DET --> ACTIONS["ApproveRejectComponent"]
```

- **Smart (container) components** (`ClaimsListComponent`, `ClaimDetailsComponent`) inject services, load data and handle actions.
- **Presentational components** (`StatusBadgeComponent`, `ClaimCardComponent`, `ClaimsTableComponent`) receive data via inputs and emit events via outputs. They are easy to reuse and test.

## 8. Host Element and Selectors

The **host element** is the element that matches the selector (`<app-claim-card>`). Angular renders the template **inside** it. By default a custom element is `display: inline`; set `:host { display: block; }` in styles for block components.

**Selector forms**

```ts
selector: 'app-claim-card'                 // element: <app-claim-card />
selector: '[appClaimCard]'                 // attribute: <div appClaimCard></div> (common for directives)
selector: 'tr[app-claim-row]'              // attribute on a specific element: <tr app-claim-row ...></tr>
```

The attribute form matters for tables: `<tbody>` may contain only `<tr>`, so a row component uses `selector: 'tr[app-claim-row]'` and renders `<td>` cells:

```ts
@Component({
  selector: 'tr[app-claim-row]',
  imports: [StatusBadgeComponent, CurrencyPipe],
  template: `
    <td>{{ claim().claimId }}</td>
    <td>{{ claim().patientName }}</td>
    <td>{{ claim().amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}</td>
    <td><app-status-badge [status]="claim().status" /></td>
  `,
})
export class ClaimRowComponent { readonly claim = input.required<Claim>(); }
// <tbody> @for (c of claims(); track c.claimId) { <tr app-claim-row [claim]="c"></tr> } </tbody>
```

**Host bindings and listeners** go in the `host` object (preferred over `@HostBinding`/`@HostListener`, which are older style):

```ts
@Component({
  selector: 'app-claim-tile',
  template: `...`,
  host: {
    role: 'button',
    tabindex: '0',
    '[class.selected]': 'selected()',
    '(click)': 'toggle()',
    '(keydown.enter)': 'toggle()',
  },
})
export class ClaimTileComponent {
  protected readonly selected = signal(false);
  protected toggle() { this.selected.update((s) => !s); }
}
```

**Self-closing tags:** since v15.1, `<app-status-badge [status]="s" />` is allowed for custom elements. Native void elements (`<input>`, `<br>`) work as usual.

## 9. View Encapsulation

| Mode | How styles apply | Use when |
| --- | --- | --- |
| `Emulated` (default) | Angular adds unique attributes (`_ngcontent-abc`, `_nghost-abc`) and rewrites selectors so styles affect only this component's template | Almost always |
| `None` | Styles become global | Theming overrides, third-party widget styling (use carefully) |
| `ShadowDom` | Uses the browser's Shadow DOM; global styles do not reach inside | Web components, strict isolation |

```ts
import { ViewEncapsulation } from '@angular/core';

@Component({
  selector: 'app-legacy-widget',
  encapsulation: ViewEncapsulation.None,
  styles: `app-legacy-widget .x-grid-row { height: 32px; }`,   // prefix selectors yourself
  template: `...`,
})
export class LegacyWidgetComponent {}
```

- `:host` styles the host element; `:host(.selected)` when it has a class; `:host-context(.dark-theme)` when an ancestor has a class.
- `::ng-deep` pierces encapsulation into child components. It is **deprecated** (but still works); prefer CSS custom properties (`--badge-bg`) that children read, or global styles. Styling & Theming covers this.

## 10. File Naming Conventions

| Era | Files | Class |
| --- | --- | --- |
| Up to v19 CLI default | `claim-card.component.ts/.html/.scss/.spec.ts` | `ClaimCardComponent` |
| v20+ CLI default (new style guide) | `claim-card.ts/.html/.scss/.spec.ts` | `ClaimCard` |
| This section | `claim-card.component.*` | `ClaimCardComponent` |

The v20 style guide says names should describe what the thing **is for**, and the `.component` suffix is noise. Many teams still prefer suffixes, and the CLI can be configured either way (Setup & the Angular CLI). Other conventions that do not change:

- kebab-case file names; one component per file.
- Selector prefix (`app-`, or a team prefix like `cp-` for Claims Portal) to avoid clashes with native and third-party elements.
- Keep the `.ts`, `.html`, `.scss` and `.spec.ts` of a component together in its own folder.

## 11. Inline vs External Templates

| | Inline (`template`, `styles`) | External (`templateUrl`, `styleUrl`) |
| --- | --- | --- |
| Best for | Small components (< ~20 lines of HTML), examples | Larger templates |
| Editor support | Good with the Language Service (syntax highlighting inside backticks) | Full HTML tooling |
| Reviews | One file to read | Clear separation of markup |
| Generate with | `ng g c x --inline-template --inline-style` | Default |

Both compile to the same output; there is no runtime difference.

## 12. `ng-container` and `ng-template`

**`<ng-container>`** groups elements **without adding a DOM element**. Useful for applying a directive without a wrapper, or as a host for `ngTemplateOutlet`.

```html
<dl>
  @for (c of claims(); track c.claimId) {
    <ng-container>                 <!-- no extra element inside <dl> -->
      <dt>{{ c.patientName }}</dt>
      <dd>{{ c.amount }}</dd>
    </ng-container>
  }
</dl>
```

(With `@for` the container is not even needed, because the block itself adds no element. It remains common with legacy `*ngIf`/`*ngFor`, which need an element to sit on.)

**`<ng-template>`** defines a chunk of template that is **not rendered** until something instantiates it. Render it with `ngTemplateOutlet`, pass context with `let-` variables.

```ts
import { NgTemplateOutlet } from '@angular/common';

@Component({
  selector: 'app-claims-panel',
  imports: [NgTemplateOutlet],
  template: `
    <ng-template #row let-claim let-i="index">
      <p>{{ i + 1 }}. {{ claim.patientName }} ({{ claim.status }})</p>
    </ng-template>

    <h3>Pending</h3>
    @for (c of pending(); track c.claimId; let i = $index) {
      <ng-container *ngTemplateOutlet="row; context: { $implicit: c, index: i }" />
    }

    <h3>Settled</h3>
    @for (c of settled(); track c.claimId; let i = $index) {
      <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: c, index: i }" />
    }
  `,
})
export class ClaimsPanelComponent {
  readonly claims = input.required<Claim[]>();
  protected readonly pending = computed(() => this.claims().filter((c) => c.status === 'Pending'));
  protected readonly settled = computed(() => this.claims().filter((c) => c.status === 'Settled'));
}
```

- `$implicit` is the value bound by `let-claim` (no name on the right); `let-i="index"` reads the `index` key.
- Templates passed as inputs (`input<TemplateRef<unknown>>()`) let parents customise how a child renders rows: the Angular version of React "render props".

## 13. Angular vs React Components

| Aspect | Angular | React |
| --- | --- | --- |
| Definition | Class + `@Component` metadata | Function returning JSX |
| Markup | HTML template (separate language, compiled) | JSX (JavaScript expressions) |
| Using a child | Add to `imports`, use `<app-claim-card>` | `import` and use `<ClaimCard />` |
| Props | `input()` / `input.required()` | Function parameters |
| Events | `output()` + `(approve)="..."` | Callback props `onApprove={...}` |
| Local state | `signal()` fields | `useState` |
| Derived state | `computed()` | `useMemo` or compute during render |
| Styles | Scoped by default (emulated encapsulation) | Global unless CSS Modules / CSS-in-JS |
| Fragments | `<ng-container>` / control-flow blocks | `<>...</>` |
| Render props / slots | `ng-template` + `ngTemplateOutlet`, `<ng-content>` | Function props, `children` |
| Re-render model | Signal-driven, fine-grained view updates | Re-run the function, diff the virtual DOM |
| Host element | Yes (`<app-claim-card>` exists in the DOM) | No wrapper element |

The host element is a frequent surprise for React developers: CSS layouts (flex/grid children, table rows) must account for it, which is why attribute selectors like `tr[app-claim-row]` exist.

## 14. Practice

1. **Task:** Create a `HospitalChipComponent` that shows a hospital name in a rounded chip, styled on the host. **Solution:**
   ```ts
   @Component({
     selector: 'app-hospital-chip',
     template: `{{ name() }}`,
     host: { class: 'chip' },
     styles: `:host { display: inline-block; padding: 2px 8px; border-radius: 12px; background: #eef2ff; }`,
   })
   export class HospitalChipComponent { readonly name = input.required<string>(); }
   ```
2. **Task:** A template using `<app-status-badge>` fails with `NG8001`. Fix it. **Solution:** Add `StatusBadgeComponent` to the using component's `imports` array (and import the class at the top of the file).
3. **Task:** Render claim rows as a component inside a native `<table>`. **Solution:** Use an attribute selector `selector: 'tr[app-claim-row]'`, render `<td>` cells, and use `<tr app-claim-row [claim]="c"></tr>` inside `<tbody>`.
4. **Task:** Make `ClaimCardComponent` highlight itself when `selected` input is true, without a wrapper element. **Solution:** Add `readonly selected = input(false);` and `host: { '[class.selected]': 'selected()' }` with `:host(.selected) { outline: 2px solid #2563eb; }`.
5. **Task:** Show "No claims" via a reusable template passed from the parent. **Solution:** In the child: `readonly emptyTemplate = input<TemplateRef<unknown>>();` and `@if (claims().length === 0) { <ng-container [ngTemplateOutlet]="emptyTemplate() ?? null" /> }` (import `NgTemplateOutlet`). In the parent: `<ng-template #none><p>No claims</p></ng-template> <app-claims-table [claims]="list()" [emptyTemplate]="none" />`.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A component = class + template + styles, wired by `@Component` metadata.
- Components are standalone by default (v19+); list everything the template uses in `imports`.
- Control flow blocks need no imports; pipes, components and directives do.
- Use `host: {}` for host bindings and listeners; `@HostBinding`/`@HostListener` are older style.
- Styles are scoped with emulated encapsulation by default; `:host` styles the host element.
- `<ng-container>` adds no DOM; `<ng-template>` is not rendered until instantiated.
- v20 CLI drops the `.component` suffix by default; choose and configure a convention.
- Prefer `OnPush` and signal inputs; split smart and presentational components.

**Cheat sheet**

```ts
@Component({
  selector: 'app-claim-card',
  imports: [StatusBadgeComponent, CurrencyPipe, DatePipe, RouterLink],
  templateUrl: './claim-card.component.html',
  styleUrl: './claim-card.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.selected]': 'selected()', '(click)': 'select()' },
})
export class ClaimCardComponent {
  readonly claim = input.required<Claim>();
  readonly selected = input(false);
  readonly approve = output<number>();
  protected readonly isPending = computed(() => this.claim().status === 'Pending');
  protected select() { /* ... */ }
}
// styles: :host { display: block } :host(.selected) { ... } :host-context(.dark) { ... }
// <ng-template #row let-c> ... </ng-template> <ng-container *ngTemplateOutlet="row; context: { $implicit: claim }" />
// encapsulation: ViewEncapsulation.Emulated | None | ShadowDom
```

**Checklist**

- [ ] Create a component with inline template and styles
- [ ] Create a component with external template and SCSS
- [ ] Add child components and pipes to `imports`
- [ ] Build `StatusBadgeComponent` with host class bindings
- [ ] Build `ClaimCardComponent` with inputs and an output
- [ ] Use an attribute selector for a table row component
- [ ] Explain the three view encapsulation modes
- [ ] Use `ng-container` and `ng-template` with `ngTemplateOutlet`
- [ ] Draw the Claims Portal component tree
- [ ] Explain the v20 file-naming change

**Interview questions (short answers)**

1. **What is a component?** A class with `@Component` metadata that controls a part of the UI through a template and styles.
2. **What is a standalone component?** One that lists its own dependencies in `imports` and needs no NgModule; the default since v19.
3. **What goes in `imports`?** The components, directives, pipes or NgModules that the template uses.
4. **What is the host element?** The element matched by the component's selector; the template renders inside it.
5. **How do you bind to the host element?** With the `host` metadata object (`'[class.x]'`, `'(click)'`), or older `@HostBinding`/`@HostListener`.
6. **What view encapsulation modes exist?** `Emulated` (default, attribute-scoped), `None` (global), `ShadowDom` (native shadow root).
7. **What does `:host` do?** Targets the component's host element from inside its styles.
8. **`ng-container` vs `ng-template`?** `ng-container` groups content without a DOM element and renders immediately; `ng-template` defines content that renders only when instantiated.
9. **How do you render an `ng-template`?** With `ngTemplateOutlet` (and `ngTemplateOutletContext`), or via `ViewContainerRef.createEmbeddedView`.
10. **Why use an attribute selector for a component?** When the HTML structure requires a native element, e.g. `tr[app-claim-row]` inside `<tbody>`.
11. **Inline vs external template?** Same output; inline suits small components, external suits larger ones.
12. **What changed in file naming in v20?** The CLI stopped adding the `.component` suffix and `Component` class suffix by default.
13. **What is a smart vs presentational component?** Smart components fetch data and handle actions via services; presentational ones only use inputs and outputs.
14. **How does an Angular component differ from a React component?** Class plus compiled HTML template, scoped styles, a real host element, and signal-driven updates instead of re-running a render function.
