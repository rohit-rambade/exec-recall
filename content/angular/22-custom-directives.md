# Custom Directives

Add behaviour to existing elements without wrapping them in a component: attribute directives with `host` bindings, `ElementRef` and `Renderer2`, structural directives with `TemplateRef` and `ViewContainerRef`, signal inputs and outputs, and directive composition with `hostDirectives`. Examples come from the Claims Portal: highlighting overdue pending claims, autofocus, click-outside and a role-based `*appHasRole`.

## 1. What a Directive Is

A **directive** is a class that attaches behaviour to an element in a template. A **component** is a directive that also has its own template.

| Kind | Changes | Examples |
| --- | --- | --- |
| Component | Renders its own view | `<app-claims-list>` |
| Attribute directive | Appearance or behaviour of the host element | `ngClass`, `ngModel`, `routerLink`, `appHighlightOverdue` |
| Structural directive | Adds/removes DOM by creating views from a template | `*ngIf`, `*ngFor` (legacy), `*appHasRole` |

Since Angular 17 the built-in control flow (`@if`, `@for`, `@switch`) replaces most uses of `*ngIf`/`*ngFor` (see "Built-in Control Flow & Directives"), but custom structural directives are still useful for reusable rules like role checks.

**Standalone by default.** Since v19, directives are standalone unless you set `standalone: false`. Import them in the `imports` array of each component that uses them. In NgModule-era code you will see them listed in a module's `declarations`.

```bash
ng generate directive shared/highlight-overdue      # creates highlight-overdue.directive.ts (+ spec)
```

## 2. A First Attribute Directive

```ts
// shared/highlight-overdue.directive.ts
import { Directive, computed, input } from '@angular/core';
import { ClaimStatus } from '../features/claims/claim.model';

const DAY_MS = 24 * 60 * 60 * 1000;

@Directive({
  selector: '[appHighlightOverdue]',
  host: {
    '[class.overdue]': 'isOverdue()',
    '[attr.title]': 'isOverdue() ? "Pending for more than " + days() + " days" : null',
  },
})
export class HighlightOverdueDirective {
  status = input.required<ClaimStatus>();
  claimDate = input.required<string>();
  days = input(30);                                     // threshold, default 30

  isOverdue = computed(() => {
    if (this.status() !== 'Pending') return false;
    const age = Date.now() - new Date(this.claimDate()).getTime();
    return age > this.days() * DAY_MS;
  });
}
```

```ts
@Component({
  selector: 'app-claims-table',
  imports: [HighlightOverdueDirective],
  template: `
    @for (c of claims(); track c.claimId) {
      <tr appHighlightOverdue [status]="c.status" [claimDate]="c.claimDate">
        <td>{{ c.claimId }}</td><td>{{ c.patientName }}</td><td>{{ c.status }}</td>
      </tr>
    }
  `,
  styles: `tr.overdue { background: #fef3c7; }`,
})
export class ClaimsTableComponent { claims = input.required<Claim[]>(); }
```

With the sample data and today's date, both pending claims (1002 from 2025-09-02, 1007 from 2025-11-05) are more than 30 days old, so both rows get the `overdue` class. Approved or settled rows never do.

**Selector conventions**

- Attribute selector in brackets: `[appHighlightOverdue]`.
- Use a project prefix (`app`) to avoid clashing with built-ins and libraries; the CLI and ESLint enforce it.
- Selectors can be narrower: `input[appAutofocus]`, `button[appConfirm]`.

## 3. `host` Metadata (Instead of `@HostBinding` / `@HostListener`)

The `host` object in `@Directive` / `@Component` binds properties, attributes, classes, styles and events on the host element. The Angular style guide now recommends it over the decorators.

| `host` key | Meaning | Older decorator |
| --- | --- | --- |
| `'class': 'chip'` | Static attribute/class | none |
| `'[class.active]': 'isActive()'` | Class binding | `@HostBinding('class.active')` |
| `'[style.borderColor]': 'color()'` | Style binding | `@HostBinding('style.borderColor')` |
| `'[attr.aria-expanded]': 'open()'` | Attribute binding | `@HostBinding('attr.aria-expanded')` |
| `'(click)': 'toggle()'` | Event on host | `@HostListener('click')` |
| `'(keydown.enter)': 'toggle()'` | Key event | `@HostListener('keydown.enter')` |
| `'(document:click)': 'onDoc($event)'` | Global target (`document`, `window`, `body`) | `@HostListener('document:click', ['$event'])` |

The same directive in the **older decorator style**, which you will see in most existing code:

```ts
@Directive({ selector: '[appHighlightOverdue]' })
export class HighlightOverdueDirective {
  @Input({ required: true }) status!: ClaimStatus;
  @Input({ required: true }) claimDate!: string;
  @HostBinding('class.overdue') get isOverdue() { /* same check */ return false; }
  @HostListener('mouseenter') onEnter() { /* ... */ }
}
```

Both work. `host` keeps bindings in one place, works with signals naturally and is easier to read in reviews.

## 4. `ElementRef` and `Renderer2`

Sometimes you need the actual DOM element.

```ts
import { Directive, ElementRef, Renderer2, inject, effect, input } from '@angular/core';

@Directive({ selector: '[appStatusColor]' })
export class StatusColorDirective {
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  private renderer = inject(Renderer2);
  appStatusColor = input.required<ClaimStatus>();

  private colors: Record<ClaimStatus, string> = {
    Pending: '#b45309', Approved: '#15803d', Rejected: '#b91c1c', Settled: '#1d4ed8',
  };

  constructor() {
    effect(() => {
      this.renderer.setStyle(this.el.nativeElement, 'color', this.colors[this.appStatusColor()]);
    });
  }
}
// <span [appStatusColor]="c.status">{{ c.status }}</span>
```

**Why `Renderer2`?** It goes through Angular's rendering layer instead of touching the DOM directly, so it works with SSR (no `document` on the server), web workers and custom renderers. Methods: `setStyle`, `removeStyle`, `addClass`, `removeClass`, `setAttribute`, `removeAttribute`, `setProperty`, `listen` (returns an unlisten function), `createElement`, `appendChild`.

Prefer, in order:

1. `host` bindings (declarative, no DOM access).
2. `Renderer2` for imperative changes.
3. `el.nativeElement` directly only for read-only measurement or calling DOM methods like `focus()`, and only in the browser.

**Security:** never use `nativeElement.innerHTML = userValue`; it bypasses Angular's sanitisation (see "Security in Angular").

## 5. Example: `appAutofocus`

Focus an input when it appears, for example the search box or the first field of the New Claim form.

```ts
import { Directive, ElementRef, afterNextRender, inject, input, booleanAttribute } from '@angular/core';

@Directive({ selector: 'input[appAutofocus], textarea[appAutofocus], select[appAutofocus]' })
export class AutofocusDirective {
  private el = inject<ElementRef<HTMLInputElement>>(ElementRef);
  appAutofocus = input(true, { transform: booleanAttribute });   // <input appAutofocus> or [appAutofocus]="cond"

  constructor() {
    afterNextRender(() => {                                       // browser only, after the DOM exists
      if (this.appAutofocus()) this.el.nativeElement.focus();
    });
  }
}
```

Points:

- `afterNextRender` runs only in the browser, after rendering, so it is SSR-safe. Older code used `ngAfterViewInit` with `setTimeout`.
- `booleanAttribute` lets you write the attribute with no value (`<input appAutofocus>`), which arrives as `''` and becomes `true`.
- The HTML `autofocus` attribute only works on initial page load, not for elements added later by Angular; that is why the directive exists.

## 6. Example: `appClickOutside`

Close a dropdown or the filter panel when the user clicks anywhere else.

```ts
import { Directive, ElementRef, inject, output } from '@angular/core';

@Directive({
  selector: '[appClickOutside]',
  host: { '(document:click)': 'onDocumentClick($event)' },
})
export class ClickOutsideDirective {
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  appClickOutside = output<MouseEvent>();

  onDocumentClick(event: MouseEvent) {
    const target = event.target as Node | null;
    if (target && !this.el.nativeElement.contains(target)) this.appClickOutside.emit(event);
  }
}
```

```ts
@Component({
  selector: 'app-filter-menu',
  imports: [ClickOutsideDirective],
  template: `
    <div class="menu" (appClickOutside)="open.set(false)">
      <button (click)="open.set(!open())" [attr.aria-expanded]="open()">Filter</button>
      @if (open()) {
        <ul role="menu">
          @for (s of statuses; track s) { <li role="menuitem" (click)="pick(s)">{{ s }}</li> }
        </ul>
      }
    </div>
  `,
})
export class FilterMenuComponent {
  open = signal(false);
  statuses: ClaimStatus[] = ['Pending', 'Approved', 'Rejected', 'Settled'];
  picked = output<ClaimStatus>();
  pick(s: ClaimStatus) { this.picked.emit(s); this.open.set(false); }
}
```

Note the output name equals the selector, so `(appClickOutside)="..."` both applies the directive and listens to it.

**Performance:** every instance listens to every document click. With zone.js, that triggers change detection on each click; in zoneless apps (default for new apps in v21) only signal changes schedule rendering, so the cost is small. For many instances, a shared service with one listener is better. Angular CDK's overlay already handles outside clicks for menus (see "Angular Material & CDK").

## 7. Structural Directives: `TemplateRef` + `ViewContainerRef`

The `*` is shorthand. Angular rewrites

```html
<button *appHasRole="['ClaimsOfficer']">Approve</button>
```

into

```html
<ng-template [appHasRole]="['ClaimsOfficer']">
  <button>Approve</button>
</ng-template>
```

So the directive sits on an `<ng-template>`. It receives:

- `TemplateRef`: the template content (the button), not yet rendered.
- `ViewContainerRef`: the location where views can be inserted.

The directive decides whether and how many times to call `vcr.createEmbeddedView(tpl)`.

```ts
// shared/has-role.directive.ts
import { Directive, TemplateRef, ViewContainerRef, effect, inject, input } from '@angular/core';
import { AuthService, Role } from '../core/auth.service';

@Directive({ selector: '[appHasRole]' })
export class HasRoleDirective {
  private tpl = inject(TemplateRef<unknown>);
  private vcr = inject(ViewContainerRef);
  private auth = inject(AuthService);

  appHasRole = input.required<Role[]>();                     // *appHasRole="[...]"
  appHasRoleElse = input<TemplateRef<unknown> | null>(null); // *appHasRole="[...]; else readOnly"

  private shown: 'main' | 'else' | null = null;

  constructor() {
    effect(() => {
      const allowed = this.auth.hasRole(...this.appHasRole());   // reads roles signal: re-runs on login/logout
      const want = allowed ? 'main' : this.appHasRoleElse() ? 'else' : null;
      if (want === this.shown) return;                           // avoid recreating the same view
      this.vcr.clear();
      if (want === 'main') this.vcr.createEmbeddedView(this.tpl);
      if (want === 'else') this.vcr.createEmbeddedView(this.appHasRoleElse()!);
      this.shown = want;
    });
  }
}
```

```html
<button *appHasRole="['ClaimsOfficer', 'Admin']; else readOnly" (click)="approve(claim)">Approve</button>
<ng-template #readOnly><span class="muted">You can view this claim only.</span></ng-template>
```

**How the microsyntax maps to inputs:** `*appHasRole="X; else Y"` sets input `appHasRole` to `X` and input `appHasRoleElse` to `Y` (the directive's selector name + capitalised keyword).

**Template context.** A structural directive can pass data into the view, like `@for` exposes `$index`:

```ts
interface RoleCtx { $implicit: Role[]; }
this.vcr.createEmbeddedView(this.tpl, { $implicit: this.auth.roles() });
// <div *appHasRole="['Admin']; let myRoles">{{ myRoles.join(', ') }}</div>

static ngTemplateContextGuard(_d: HasRoleDirective, ctx: unknown): ctx is RoleCtx { return true; }   // typing in templates
```

**Reminder:** hiding a button is UX, not security; the API must reject unauthorised calls (see "Authentication & Authorization").

**Coming from C#:** a structural directive is a little like a Razor tag helper that decides whether to output its child content (`SuppressOutput()`), but it can also repeat it.

## 8. Directive Inputs and Outputs with Signals

Directives use the same signal APIs as components (see "Component Communication"):

| API | Use |
| --- | --- |
| `input<T>(default)` | Optional input, read as `this.x()` |
| `input.required<T>()` | Must be bound; error if missing |
| `input(def, { alias: 'appX' })` | Public name differs from property |
| `input(def, { transform: numberAttribute })` | Convert attribute strings |
| `output<T>()` | Event, `emit(value)` |
| `model<T>()` | Two-way binding `[(x)]` |

A common pattern: make the main input share the selector name so it can be used as `appTooltip="text"`:

```ts
@Directive({ selector: '[appTooltip]', host: { '[attr.title]': 'appTooltip()', '[attr.aria-label]': 'appTooltip()' } })
export class TooltipDirective { appTooltip = input.required<string>(); }
// <button appTooltip="Approve this claim">Approve</button>
```

**`exportAs`** lets a template grab the directive instance:

```ts
@Directive({ selector: '[appToggle]', exportAs: 'appToggle', host: { '(click)': 'toggle()' } })
export class ToggleDirective { open = signal(false); toggle() { this.open.update((v) => !v); } }
// <button appToggle #t="appToggle">Details</button> @if (t.open()) { <app-claim-details /> }
```

## 9. Composition with `hostDirectives`

`hostDirectives` (v15+) attaches directives to a component or directive **from the inside**, so consumers do not need to add them. It is composition instead of inheritance.

```ts
@Component({
  selector: 'app-claim-chip',
  hostDirectives: [
    { directive: TooltipDirective, inputs: ['appTooltip: hint'] },         // expose as [hint]
    { directive: ClickOutsideDirective, outputs: ['appClickOutside: dismissed'] },
  ],
  host: { class: 'chip', tabindex: '0' },
  template: `<ng-content />`,
})
export class ClaimChipComponent {}
// <app-claim-chip hint="Pending 45 days" (dismissed)="close()">1002</app-claim-chip>
```

Rules:

- Host directives must be standalone.
- Their inputs/outputs are **not exposed** unless listed; you can rename them (`'appTooltip: hint'`).
- They are instantiated before the host and can be injected into it (`inject(TooltipDirective)`).
- Angular CDK uses this pattern heavily (for example `CdkMenuItem`, `CdkDrag` can be composed into your own components).

**Angular vs React:** React has no directives; you would write a custom hook (`useClickOutside(ref, cb)`) or a wrapper component. Directives are closest to custom hooks that are applied by attribute rather than by calling a function.

## 10. Directive or Component?

| Need | Use |
| --- | --- |
| Add behaviour/styling to an existing element (`<tr>`, `<input>`, `<button>`) | Attribute directive |
| Conditionally render or repeat a template with a reusable rule | Structural directive |
| Own markup and styles | Component |
| Reuse behaviour across several components | Directive + `hostDirectives` |
| One-off condition in one template | `@if` / `@for`, no directive |
| Keep native element semantics (a real `<button>`, form control) | Attribute directive on that element |

A good test: if you are tempted to wrap a native `<input>` in a component just to add behaviour, a directive is usually better because it keeps the native element, its accessibility and form integration.

## 11. Testing a Directive (Quick Look)

Test through a small host component (see "Testing Angular Apps"):

```ts
@Component({
  imports: [HighlightOverdueDirective],
  template: `<div appHighlightOverdue status="Pending" claimDate="2025-01-01"></div>`,
})
class HostComponent {}

it('adds overdue class for old pending claims', async () => {
  const fixture = TestBed.createComponent(HostComponent);
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelector('div').classList).toContain('overdue');
});
```

## 12. Practice

**1. Overdue threshold.** Make claims pending for more than 15 days highlighted on a dashboard. Answer: bind the optional input: `<tr appHighlightOverdue [status]="c.status" [claimDate]="c.claimDate" [days]="15">`.

**2. Select on focus.** Write `appSelectOnFocus` that selects all text when an amount input gets focus.

```ts
@Directive({ selector: 'input[appSelectOnFocus]', host: { '(focus)': 'select()' } })
export class SelectOnFocusDirective {
  private el = inject<ElementRef<HTMLInputElement>>(ElementRef);
  select() { this.el.nativeElement.select(); }
}
```

**3. Confirm click.** Write `appConfirm="Approve claim 1002?"` that emits `confirmed` only if the user accepts.

```ts
@Directive({ selector: '[appConfirm]', host: { '(click)': 'onClick($event)' } })
export class ConfirmDirective {
  appConfirm = input.required<string>();
  confirmed = output<void>();
  onClick(e: Event) { e.preventDefault(); if (window.confirm(this.appConfirm())) this.confirmed.emit(); }
}
// <button appConfirm="Approve claim 1002?" (confirmed)="approve(1002)">Approve</button>
```

(A real app would open a `MatDialog`; see "Angular Material & CDK".)

**4. Repeat directive.** Write `*appRepeat="3"` that renders its content three times with the index.

```ts
@Directive({ selector: '[appRepeat]' })
export class RepeatDirective {
  private tpl = inject(TemplateRef<{ $implicit: number }>);
  private vcr = inject(ViewContainerRef);
  appRepeat = input.required<number>();
  constructor() {
    effect(() => { this.vcr.clear(); for (let i = 0; i < this.appRepeat(); i++) this.vcr.createEmbeddedView(this.tpl, { $implicit: i }); });
  }
}
// <div *appRepeat="3; let i">Skeleton row {{ i }}</div>
```

**5. Desugar.** Rewrite `<span *appHasRole="['Admin']">Delete</span>` without the star. Answer: `<ng-template [appHasRole]="['Admin']"><span>Delete</span></ng-template>`.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Components have templates; attribute directives change an existing element; structural directives create or remove views.
- Directives are standalone by default (v19+); import them where used.
- Prefer `host` metadata over `@HostBinding` / `@HostListener`; global events use `document:`/`window:` prefixes.
- Use `Renderer2` for imperative DOM changes; touch `nativeElement` only for browser-only reads or calls like `focus()`.
- Use `afterNextRender` for DOM work after rendering; it is SSR-safe.
- `*dir="..."` desugars to `<ng-template [dir]="...">`; the directive uses `TemplateRef` and `ViewContainerRef`.
- Microsyntax keywords map to inputs named selector + Keyword (`appHasRoleElse`).
- Signal inputs/outputs work in directives; an `effect` re-renders a structural directive when its signals change.
- `hostDirectives` composes behaviour into components without inheritance.
- Role directives are UX only; the API enforces permissions.

**Cheat sheet**

```ts
@Directive({
  selector: '[appX]',
  host: { '[class.on]': 'on()', '[attr.aria-pressed]': 'on()', '(click)': 'toggle()', '(document:keydown.escape)': 'off()' },
  exportAs: 'appX',
})
export class XDirective {
  appX = input('');                          on = signal(false);   changed = output<boolean>();
  private el = inject<ElementRef<HTMLElement>>(ElementRef);  private r = inject(Renderer2);
  constructor() { afterNextRender(() => this.el.nativeElement.focus()); }
}

// structural
private tpl = inject(TemplateRef<unknown>); private vcr = inject(ViewContainerRef);
cond = input.required<boolean>({ alias: 'appIf' });
constructor() { effect(() => { this.vcr.clear(); if (this.cond()) this.vcr.createEmbeddedView(this.tpl, { $implicit: 1 }); }); }

// composition
@Component({ hostDirectives: [{ directive: TooltipDirective, inputs: ['appTooltip: hint'] }] })
```

**Checklist**

- [ ] Generate a directive with the CLI and import it into a standalone component
- [ ] Write `appHighlightOverdue` with signal inputs and `host` class binding
- [ ] Use `Renderer2` for a style change and explain why
- [ ] Write `appAutofocus` with `afterNextRender` and `booleanAttribute`
- [ ] Write `appClickOutside` with a `document:click` host listener and `output()`
- [ ] Write `*appHasRole` with an `else` template driven by `AuthService` signals
- [ ] Desugar a `*` directive to `<ng-template>`
- [ ] Compose a tooltip into a component with `hostDirectives`
- [ ] Recognise `@HostBinding`/`@HostListener`/`@Input` in legacy code

**Interview questions (short answers)**

1. **Component vs directive?** A component is a directive with a template; a directive adds behaviour to an existing element.
2. **Attribute vs structural directive?** Attribute directives change an element's appearance or behaviour; structural ones add or remove DOM by creating views.
3. **What does the `*` do?** It is sugar that wraps the element in an `<ng-template>` and binds the expression to the directive's input.
4. **What are `TemplateRef` and `ViewContainerRef`?** The un-rendered template content, and the place where views can be created from it.
5. **Why use `host` instead of `@HostBinding`?** One declarative place for bindings and listeners, recommended by the style guide, works naturally with signals.
6. **Why `Renderer2` instead of `nativeElement`?** It abstracts the platform, so code works with SSR and custom renderers, and avoids unsafe direct DOM access.
7. **How do you listen to document clicks in a directive?** `host: { '(document:click)': 'handler($event)' }`.
8. **How do microsyntax keywords map to inputs?** `*appX="a; else b"` sets `appX` and `appXElse`.
9. **What is `ngTemplateContextGuard`?** A static method that tells the compiler the type of the template context for type-checking.
10. **What are `hostDirectives`?** Directives applied to a host from its own metadata, with selected inputs/outputs exposed and optionally renamed.
11. **Why `afterNextRender` for focus?** It runs after the DOM is rendered and only in the browser, so it is safe with SSR.
12. **When should you write a directive instead of a component?** When you add behaviour to an existing element and want to keep its native semantics.
13. **Is a role directive enough to secure an action?** No; it only hides UI, the API must enforce authorization.
