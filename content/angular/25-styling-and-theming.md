# Styling & Theming

How Angular scopes component styles, the special selectors (`:host`, `:host-context`, `::ng-deep`), global styles and SCSS, theming with CSS custom properties, a dark mode toggle driven by a signal, Tailwind CSS, and how to organise styles in a larger Claims Portal.

## 1. Component Styles

Every component can carry its own styles, either inline or in a separate file. The Claims Portal was created with `--style=scss`, so component styles are `.scss` files.

```ts
// src/app/features/claims/claims-list/claims-list.component.ts
import { Component } from '@angular/core';

@Component({
  selector: 'app-claims-list',
  templateUrl: './claims-list.component.html',
  styleUrl: './claims-list.component.scss',     // single file (v17+); older code: styleUrls: [...]
})
export class ClaimsListComponent {}
```

```ts
// Inline styles for small components
@Component({
  selector: 'app-empty-state',
  template: `<p class="empty">No claims found.</p>`,
  styles: `
    .empty { color: #6b7280; padding: 2rem; text-align: center; }
  `,                                            // a string is allowed (v17+); older code: styles: ['...']
})
export class EmptyStateComponent {}
```

**Key idea:** a `.empty` rule in this component affects only this component's template, not every `.empty` on the page. That is **view encapsulation**.

**Angular vs React:** React has no built-in scoping. You choose CSS Modules, styled-components, Tailwind or plain global CSS. Angular scopes component styles by default with no extra tooling.

## 2. View Encapsulation

The `encapsulation` option on `@Component` controls how styles are scoped.

| Mode | How it works | Styles leak out? | Global styles leak in? |
| --- | --- | --- | --- |
| `ViewEncapsulation.Emulated` (default) | Adds unique attributes to elements and rewrites selectors | No | Yes |
| `ViewEncapsulation.ShadowDom` | Uses the browser's native Shadow DOM | No | No (except inherited properties and CSS variables) |
| `ViewEncapsulation.None` | Styles are added to the document as-is | Yes, they become global | Yes |

**Emulated: what the compiler actually does**

```scss
/* You write */
.row { padding: 8px; }
```

```html
<!-- Rendered DOM -->
<app-claims-list _nghost-ng-c1234>
  <table>
    <tr class="row" _ngcontent-ng-c1234>...</tr>
  </table>
</app-claims-list>
```

```css
/* Emitted CSS */
.row[_ngcontent-ng-c1234] { padding: 8px; }
```

Each component gets a unique id. Elements in its template get `_ngcontent-<id>` and the host element gets `_nghost-<id>`. Selectors are rewritten to require the attribute, so they only match this component's elements.

**Consequences**

- Styles do **not** reach into child components' templates (a child has a different id).
- Content projected with `<ng-content>` belongs to the parent that wrote it, so it is styled by the parent's styles.
- Global styles from `styles.scss` still apply everywhere, because they have no attribute requirement.

**Choosing a mode**

```ts
import { Component, ViewEncapsulation } from '@angular/core';

@Component({
  selector: 'app-print-layout',
  template: `<ng-content />`,
  styles: `.page-break { page-break-after: always; }`,
  encapsulation: ViewEncapsulation.None,       // rules become global: use a unique prefix
})
export class PrintLayoutComponent {}
```

- Keep `Emulated` for almost everything.
- Use `None` sparingly for styles that genuinely must be global (a print layout, a third-party widget wrapper), and prefix selectors (`.cp-print-...`) to avoid collisions.
- `ShadowDom` suits Angular Elements (web components) that must be isolated from the host page. It also blocks your global styles and utility classes, which is usually not what you want inside the app.

## 3. `:host`, `:host-context` and `::ng-deep`

**`:host` styles the component's own element**

```scss
// status-badge.component.scss
:host {
  display: inline-block;          // custom elements are display: inline by default
  font-size: 0.75rem;
}

:host(.large) {                    // when the host has class "large"
  font-size: 1rem;
}

:host([disabled]) {                // when the host has a disabled attribute
  opacity: 0.5;
}
```

```html
<app-status-badge class="large" [status]="claim.status" />
```

**`:host-context` reacts to an ancestor**

```scss
// Applies when any ancestor (e.g. <body> or <html>) has class "dark"
:host-context(.dark) {
  --badge-bg-pending: #78350f;
}
```

`:host-context` only works with emulated encapsulation and is not part of the CSS standard. A cleaner modern approach is to have global theme variables (section 6) so components do not need to know about the theme at all.

**`::ng-deep` pierces encapsulation (deprecated)**

```scss
// Style an element inside a child component or a third-party component
:host ::ng-deep .mat-mdc-paginator-range-label {
  font-weight: 600;
}
```

`::ng-deep` disables the attribute rewrite for everything after it. It has been marked deprecated for years but still works, because there is no exact replacement. If you must use it, always prefix with `:host` so the rule stays limited to elements under this component; without `:host` it becomes a global rule.

**Alternatives to `::ng-deep`**

| Need | Better option |
| --- | --- |
| Customise a child you own | Expose inputs, or CSS custom properties the child reads |
| Customise Angular Material | Use Material's token-based overrides (`mat.*-overrides` mixins) or documented CSS variables |
| Style third-party markup | A global stylesheet with a specific wrapper class |
| Style projected content | Style it from the parent that projects it, or use `::slotted` with ShadowDom |

**CSS variables cross the boundary**: custom properties inherit through the DOM, including through emulated encapsulation and Shadow DOM, which is why they are the preferred way to let a parent theme a child.

## 4. Global Styles and SCSS

`src/styles.scss` is listed in `angular.json` under `styles` and is included once for the whole app. Put resets, typography, theme variables and utility classes there.

```json
// angular.json (excerpt)
"architect": {
  "build": {
    "options": {
      "styles": ["src/styles.scss"],
      "stylePreprocessorOptions": { "includePaths": ["src/styles"] }
    }
  }
}
```

`includePaths` lets components write `@use 'mixins'` instead of long relative paths.

**SCSS features you will use**

```scss
// src/styles/_tokens.scss
$radius: 6px;
$breakpoint-md: 768px;

// src/styles/_mixins.scss
@use 'tokens' as t;

@mixin card {
  border-radius: t.$radius;
  box-shadow: 0 1px 3px rgb(0 0 0 / 0.12);
  padding: 1rem;
}

@mixin md-up {
  @media (min-width: t.$breakpoint-md) { @content; }
}
```

```scss
// claim-details.component.scss
@use 'mixins' as m;

.summary {
  @include m.card;
  display: grid;
  grid-template-columns: 1fr;

  @include m.md-up {
    grid-template-columns: 1fr 1fr;
  }

  &__amount {                       // BEM-style nesting: .summary__amount
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  &:hover { background: var(--surface-hover); }
}
```

- Use `@use` / `@forward`, not the deprecated `@import`. Dart Sass is phasing `@import` out and prints warnings.
- SCSS variables (`$radius`) are compile-time only; they cannot change at runtime. For runtime theming use CSS custom properties.
- Mixins included in many component files are copied into each component's CSS. Keep them small; put shared runtime values in CSS variables instead.

**Coming from C#:** SCSS variables are like `const` values (fixed at build time). CSS custom properties are more like configuration read at runtime.

## 5. Class and Style Bindings (Recap)

Covered on the Data Binding page; the forms you use most for styling:

```html
<!-- Single class toggle -->
<tr [class.overdue]="isOverdue(claim)">

<!-- Several classes: object, string or array -->
<div [class]="{ card: true, selected: claim.claimId === selectedId() }">

<!-- Single style, with unit suffix -->
<div [style.width.%]="progress()"></div>

<!-- Set a CSS custom property -->
<div [style.--accent]="accentColor()"></div>

<!-- Several styles -->
<div [style]="{ 'font-weight': bold() ? 600 : 400, color: textColor() }"></div>
```

- `[class.x]` and `[style.x]` merge with static `class="..."` attributes; they do not replace them.
- Prefer these bindings over `NgClass` / `NgStyle` in new code. Those directives still work and you will see them in older code (`[ngClass]="{ ... }"`).
- Binding to `[style.--name]` is the simplest way to pass a dynamic value into CSS without writing many style rules.

## 6. Theming with CSS Custom Properties

Define design tokens once as CSS custom properties, then switch values by changing a class or attribute on `<html>`. Components only ever read variables.

```scss
// src/styles/_theme.scss
:root {
  --bg: #ffffff;
  --surface: #f9fafb;
  --surface-hover: #f3f4f6;
  --text: #111827;
  --text-muted: #6b7280;
  --border: #e5e7eb;
  --primary: #1d4ed8;

  --status-pending-bg: #fef3c7;   --status-pending-fg: #92400e;
  --status-approved-bg: #dbeafe;  --status-approved-fg: #1e40af;
  --status-rejected-bg: #fee2e2;  --status-rejected-fg: #991b1b;
  --status-settled-bg: #dcfce7;   --status-settled-fg: #166534;

  color-scheme: light;
}

:root.dark {
  --bg: #0b1220;
  --surface: #111827;
  --surface-hover: #1f2937;
  --text: #f9fafb;
  --text-muted: #9ca3af;
  --border: #374151;
  --primary: #60a5fa;

  --status-pending-bg: #78350f;   --status-pending-fg: #fde68a;
  --status-approved-bg: #1e3a8a;  --status-approved-fg: #bfdbfe;
  --status-rejected-bg: #7f1d1d;  --status-rejected-fg: #fecaca;
  --status-settled-bg: #14532d;   --status-settled-fg: #bbf7d0;

  color-scheme: dark;              // native scrollbars, form controls follow
}
```

```scss
// src/styles.scss
@use 'theme';

body {
  margin: 0;
  background: var(--bg);
  color: var(--text);
  font-family: system-ui, sans-serif;
}
```

Any component can now write `color: var(--text-muted)` and it will update instantly when the theme class changes, with no change detection involved.

**Why not SCSS variables for themes?** They are resolved at build time, so a runtime switch would need two complete stylesheets. CSS variables switch at runtime and cost nothing extra.

## 7. Dark Mode Toggle with a Signal

A `ThemeService` holds the preference in a signal, respects the OS setting via `prefers-color-scheme`, persists the choice, and writes the class to `<html>` in an `effect`.

```ts
// src/app/core/theme.service.ts
import { Injectable, signal, computed, effect, inject, DOCUMENT } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  private document = inject(DOCUMENT);              // DOCUMENT from @angular/core (v20+); older: @angular/common
  private media = this.document.defaultView?.matchMedia('(prefers-color-scheme: dark)');

  readonly mode = signal<ThemeMode>(
    (this.document.defaultView?.localStorage.getItem('theme') as ThemeMode) ?? 'system',
  );
  private systemDark = signal(this.media?.matches ?? false);

  readonly isDark = computed(() =>
    this.mode() === 'system' ? this.systemDark() : this.mode() === 'dark',
  );

  constructor() {
    // React to OS changes while the app is open
    this.media?.addEventListener('change', (e) => this.systemDark.set(e.matches));

    effect(() => {
      const root = this.document.documentElement;
      root.classList.toggle('dark', this.isDark());
      this.document.defaultView?.localStorage.setItem('theme', this.mode());
    });
  }

  toggle(): void {
    this.mode.set(this.isDark() ? 'light' : 'dark');
  }
}
```

```ts
// src/app/core/theme-toggle.component.ts
import { Component, inject } from '@angular/core';
import { ThemeService } from './theme.service';

@Component({
  selector: 'app-theme-toggle',
  template: `
    <button type="button" (click)="theme.toggle()"
            [attr.aria-pressed]="theme.isDark()">
      {{ theme.isDark() ? 'Light mode' : 'Dark mode' }}
    </button>
  `,
})
export class ThemeToggleComponent {
  protected theme = inject(ThemeService);
}
```

**Notes**

- `DOCUMENT` is used instead of the global `document` so the service also works during server-side rendering, where `defaultView` and `localStorage` do not exist (hence the `?.`). See Server-Side Rendering & Hydration.
- To avoid a light "flash" before Angular boots, add a tiny inline script in `index.html` that reads `localStorage` and sets the class before the app loads.
- A pure-CSS fallback without JavaScript: `@media (prefers-color-scheme: dark) { :root:not(.light) { ... } }`.

```html
<!-- src/index.html, in <head> -->
<script>
  (function () {
    var m = localStorage.getItem('theme') || 'system';
    var dark = m === 'dark' || (m === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    if (dark) document.documentElement.classList.add('dark');
  })();
</script>
```

If you use a strict Content Security Policy, an inline script needs a nonce or hash (see Security in Angular).

## 8. Status Badge Styling

The shared `StatusBadgeComponent` combines `:host`, a host class binding and the theme variables.

```ts
// src/app/shared/status-badge/status-badge.component.ts
import { Component, computed, input } from '@angular/core';
import { ClaimStatus } from '../../features/claims/claim.model';

@Component({
  selector: 'app-status-badge',
  template: `<span class="dot" aria-hidden="true"></span>{{ status() }}`,
  styleUrl: './status-badge.component.scss',
  host: {
    '[class]': 'cssClass()',        // e.g. "badge badge--pending"
  },
})
export class StatusBadgeComponent {
  status = input.required<ClaimStatus>();
  protected cssClass = computed(() => `badge badge--${this.status().toLowerCase()}`);
}
```

```scss
// status-badge.component.scss
:host {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
  padding: 0.125rem 0.5rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 600;
  background: var(--badge-bg);
  color: var(--badge-fg);
}

:host(.badge--pending)  { --badge-bg: var(--status-pending-bg);  --badge-fg: var(--status-pending-fg); }
:host(.badge--approved) { --badge-bg: var(--status-approved-bg); --badge-fg: var(--status-approved-fg); }
:host(.badge--rejected) { --badge-bg: var(--status-rejected-bg); --badge-fg: var(--status-rejected-fg); }
:host(.badge--settled)  { --badge-bg: var(--status-settled-bg);  --badge-fg: var(--status-settled-fg); }

.dot {
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: currentColor;
}
```

- The `host` metadata property is preferred over `@HostBinding` (older style, still works).
- The badge always shows the status **text**, so it does not depend on colour alone (see Accessibility & Internationalization).
- Dark mode works automatically because the status variables are redefined under `:root.dark`.

## 9. Tailwind CSS with Angular

Tailwind works well with Angular: utility classes in templates, no encapsulation issues (utilities are global), and only used classes are emitted.

**Setup (Tailwind v4, hedge: check the current Tailwind Angular guide, steps have changed between versions)**

```bash
npm install tailwindcss @tailwindcss/postcss postcss
```

```json
// .postcssrc.json (project root)
{
  "plugins": { "@tailwindcss/postcss": {} }
}
```

```css
/* src/styles.css (Tailwind v4 is configured in CSS, not tailwind.config.js) */
@import "tailwindcss";

@theme {
  --color-brand: #1d4ed8;
}

@custom-variant dark (&:where(.dark, .dark *));   /* class-based dark mode */
```

- Tailwind v4 recommends a plain `.css` file for the Tailwind entry, because Sass and Tailwind v4 do not mix well. You can keep `.scss` for component files, or move fully to CSS.
- Tailwind v3 setups (`tailwind.config.js` with `content: ['./src/**/*.{html,ts}']` and `@tailwind base; @tailwind components; @tailwind utilities;`) are still common in existing projects.
- Recent Angular CLI versions may offer Tailwind during `ng new` or via `ng add tailwindcss` (hedge: availability depends on CLI version).

```html
<tr class="border-b border-gray-200 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-800">
  <td class="px-4 py-2 font-mono">{{ claim.policyNo }}</td>
  <td class="px-4 py-2 text-right tabular-nums">{{ claim.amount | currency: 'INR' }}</td>
</tr>
```

**Dynamic Tailwind classes:** Tailwind scans source text, so it cannot see a class built from string concatenation like `'bg-' + color + '-100'`. Map to full class names instead:

```ts
const statusClasses: Record<ClaimStatus, string> = {
  Pending: 'bg-amber-100 text-amber-800',
  Approved: 'bg-blue-100 text-blue-800',
  Rejected: 'bg-red-100 text-red-800',
  Settled: 'bg-green-100 text-green-800',
};
```

**Angular vs React:** identical usage, with `class` instead of `className`, and `[class]` bindings instead of `clsx`.

## 10. Angular Material Theming (Pointer)

Angular Material (v17+ with Material 3) is themed with Sass mixins that output CSS variables (system tokens). Details are on the Angular Material & CDK page; the essentials:

```scss
// src/styles.scss
@use '@angular/material' as mat;

html {
  color-scheme: light dark;            // light-dark() picks the right values
  @include mat.theme((
    color: mat.$azure-palette,
    typography: Roboto,
    density: 0,
  ));
}

html.dark { color-scheme: dark; }
```

- `mat.theme` (v19+) replaced the longer `mat.define-theme` + `mat.all-component-themes` setup (hedge: older projects use the older API).
- Override single components with token mixins such as `mat.button-overrides((...))` instead of `::ng-deep`.
- Your own CSS variables and Material's `--mat-sys-*` variables can live side by side; you can even point yours at Material's (`--primary: var(--mat-sys-primary)`).

## 11. Organising Styles in a Larger App

```text
src/
  styles.scss                 // entry: @use theme, base, utilities
  styles/
    _tokens.scss              // SCSS constants: breakpoints, spacing scale
    _theme.scss               // CSS custom properties, light + dark
    _base.scss                // resets, body, headings, links
    _utilities.scss           // a few global helpers (.sr-only, .tabular)
    _mixins.scss              // card, md-up, focus-ring
  app/
    shared/status-badge/status-badge.component.scss
    features/claims/claims-list/claims-list.component.scss
```

**Guidelines**

- Global: tokens, theme, base element styles, a few utilities. Everything else in component files.
- Components should consume variables, never hard-coded colours, so theming stays central.
- Avoid deep selector chains. Encapsulation already scopes rules, so `.title` is fine inside a component.
- Avoid `ViewEncapsulation.None` and `::ng-deep` except for documented cases; leave a comment explaining why.
- Keep the component style budget in `angular.json` (`anyComponentStyle`) to catch accidental large mixin output (see Performance Optimization).
- Pick one approach for layout utilities: Tailwind, or your own small utility set. Mixing both gets confusing.

```mermaid
flowchart TD
  T["_theme.scss (CSS variables)"] --> G["styles.scss (global)"]
  K["_tokens.scss / _mixins.scss"] --> G
  K --> C["component .scss files"]
  G --> D["Document"]
  C --> D
  S["ThemeService (signal)"] -->|"toggles .dark on html"| D
```

## 12. Practice

**1. Make the claims table rows compact on small screens using a mixin.**

```scss
@use 'mixins' as m;
td { padding: 0.25rem 0.5rem; }
@include m.md-up { td { padding: 0.5rem 1rem; } }
```

**2. Let a parent change the badge size without `::ng-deep`.**

```scss
// status-badge.component.scss
:host { font-size: var(--badge-size, 0.75rem); }
```

```html
<app-status-badge [status]="c.status" style="--badge-size: 1rem" />
```

**3. Highlight the selected row with a class binding.**

```html
<tr [class.selected]="c.claimId === selectedId()" (click)="selectedId.set(c.claimId)">
```

```scss
tr.selected { background: var(--surface-hover); outline: 2px solid var(--primary); }
```

**4. Add a "system" option to the theme toggle as a select.**

```ts
template: `
  <select [value]="theme.mode()" (change)="theme.mode.set($any($event.target).value)">
    <option value="system">System</option>
    <option value="light">Light</option>
    <option value="dark">Dark</option>
  </select>`
```

**5. Explain why `.row` in `ClaimsListComponent` does not style `.row` in `ClaimDetailsComponent`.** Emulated encapsulation rewrites the selector to `.row[_ngcontent-<listId>]`; elements in the details template carry a different `_ngcontent` id, so the rule does not match.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Component styles are scoped by default (`ViewEncapsulation.Emulated`) using generated attributes.
- `ShadowDom` uses native shadow roots and blocks global styles; `None` makes styles global.
- `:host` styles the component element; `:host(.x)` reacts to host classes; `:host-context(.x)` to an ancestor.
- `::ng-deep` is deprecated but still works; always scope it with `:host`, and prefer CSS variables or token overrides.
- `styles.scss` is global: tokens, theme, base and a few utilities.
- Use `@use`/`@forward` in SCSS; `@import` is deprecated.
- Runtime theming = CSS custom properties switched by a class on `<html>`.
- A signal-based `ThemeService` with `effect` keeps the class, `localStorage` and OS preference in sync.
- Tailwind v4 is configured in CSS (`@import "tailwindcss"`); build full class names, not concatenated ones.
- Material 3 theming uses `mat.theme` and system CSS variables; override with token mixins.

**Cheat sheet**

```ts
@Component({
  selector: 'app-x',
  styleUrl: './x.component.scss',          // or styles: `...`
  encapsulation: ViewEncapsulation.Emulated, // default | ShadowDom | None
  host: { '[class.active]': 'active()', '[style.--accent]': 'accent()' },
})
// SCSS
// :host { display: block; }   :host(.large) {}   :host-context(.dark) {}
// :host ::ng-deep .third-party {}            // deprecated, last resort
// @use 'mixins' as m;  @include m.card;
// :root { --text: #111; }  :root.dark { --text: #f9fafb; }   color: var(--text, #000);
// Template
// [class.selected]="isSel()"  [class]="{ a: x, b: y }"  [style.width.px]="w()"  [style.--accent]="c()"
// Theme
// effect(() => document.documentElement.classList.toggle('dark', isDark()));
// matchMedia('(prefers-color-scheme: dark)').matches
```

**Checklist**

- [ ] Explain the `_nghost` / `_ngcontent` attributes in emulated encapsulation
- [ ] Style a component's host with `:host` and `:host(.modifier)`
- [ ] Replace a `::ng-deep` rule with a CSS variable
- [ ] Split global styles into tokens, theme, base and utilities partials
- [ ] Use `@use` and a mixin from `includePaths`
- [ ] Define light and dark themes with CSS custom properties
- [ ] Build a `ThemeService` with a signal, `computed`, `effect` and `prefers-color-scheme`
- [ ] Style the status badge using host classes and theme variables
- [ ] Set up Tailwind and avoid dynamically built class names

**Interview questions (short answers)**

1. **What is view encapsulation?** Angular's scoping of component styles so they apply only to that component's template.
2. **How does emulated encapsulation work?** It adds unique `_ngcontent`/`_nghost` attributes to elements and rewrites selectors to require them.
3. **When would you use `ShadowDom`?** For fully isolated widgets such as Angular Elements embedded in other sites.
4. **What does `ViewEncapsulation.None` do?** Adds the component's styles to the document unscoped, so they are global.
5. **What does `:host` select?** The component's own host element.
6. **What is `:host-context`?** A selector that applies styles when an ancestor of the host matches a selector.
7. **Is `::ng-deep` safe to use?** It is deprecated but works; scope it with `:host` and prefer CSS variables or library override APIs.
8. **Do component styles affect child components?** No, each child has its own encapsulation id; only inherited properties and CSS variables pass down.
9. **Who styles projected content?** The component that declares the content in its template (the parent).
10. **SCSS variables vs CSS custom properties?** SCSS variables are compile-time constants; CSS custom properties exist at runtime, inherit and can be changed by class or JS.
11. **How do you implement dark mode?** Define variables under `:root` and `:root.dark`, toggle the class from a signal-driven service, and default to `prefers-color-scheme`.
12. **Why use `DOCUMENT` instead of `document`?** It is injectable and safe during SSR and in tests.
13. **Why can't Tailwind see `'bg-' + color`?** It scans source text for complete class names at build time.
14. **`[ngClass]` or `[class]`?** Prefer `[class]`/`[class.x]` bindings in new code; `ngClass` is older style but still works.
15. **How do you customise Angular Material without `::ng-deep`?** Use Material's Sass override mixins or its documented CSS variables.
