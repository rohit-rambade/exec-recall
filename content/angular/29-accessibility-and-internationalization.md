# Accessibility & Internationalization

Building a Claims Portal that everyone can use and that speaks the user's language: semantic templates, ARIA bindings, focus management, keyboard support, accessible forms and status badges, CDK a11y tools and axe testing; then `@angular/localize`, `en-IN` formatting with lakh grouping, `LOCALE_ID`, runtime translation libraries and RTL basics.

## 1. Why Accessibility (a11y) Matters

Claims officers may use screen readers, keyboard-only navigation, high zoom or high-contrast modes. Accessibility is also a legal requirement in many places (WCAG 2.1/2.2 AA is the usual target; India's GIGW guidelines and the Rights of Persons with Disabilities Act apply to many public-facing portals).

**WCAG in four words (POUR):** Perceivable, Operable, Understandable, Robust.

Angular does not make an app accessible on its own, but it does not get in the way: templates are plain HTML, and the CDK provides focus and announcement tools. The built-in lint rules (`@angular-eslint/template/accessibility` rules) catch many mistakes at build time.

## 2. Semantic HTML in Templates

The cheapest accessibility win is using the right element.

```html
<!-- Bad: div soup, not focusable, no role, no keyboard -->
<div class="btn" (click)="approve()">Approve</div>

<!-- Good -->
<button type="button" (click)="approve()">Approve</button>
```

```html
<!-- claims-list.component.html -->
<main id="main">
  <h1>Claims</h1>

  <nav aria-label="Claim filters">...</nav>

  <table>
    <caption>Claims for {{ hospitalName() }} ({{ total() }} results)</caption>
    <thead>
      <tr>
        <th scope="col">Claim</th>
        <th scope="col">Patient</th>
        <th scope="col">Amount</th>
        <th scope="col">Status</th>
      </tr>
    </thead>
    <tbody>
      @for (c of claims(); track c.claimId) {
        <tr>
          <th scope="row"><a [routerLink]="['/claims', c.claimId]">{{ c.claimId }}</a></th>
          <td>{{ c.patientName }}</td>
          <td>{{ c.amount | currency: 'INR' }}</td>
          <td><app-status-badge [status]="c.status" /></td>
        </tr>
      }
    </tbody>
  </table>
</main>
```

| Need | Use | Not |
| --- | --- | --- |
| Action | `<button>` | `<div (click)>` |
| Navigation | `<a routerLink>` | `<span (click)="router.navigate()">` |
| Page structure | `<header>`, `<nav>`, `<main>`, `<footer>` | Generic `<div>`s |
| Headings | One `<h1>` per page, then `h2`/`h3` in order | Bold text |
| Tabular data | `<table>` with `<th scope>` and `<caption>` | A grid of divs |
| Lists | `<ul>`/`<ol>` | Line breaks |

**Host elements:** a component's host (`<app-status-badge>`) is an unknown element with no role. If a component acts like a button, either wrap a real `<button>` inside it, or use an attribute selector on a native element: `selector: 'button[appPrimaryButton]'`.

## 3. ARIA Bindings

ARIA attributes are **attributes**, not DOM properties, so bind with `attr.`:

```html
<button type="button"
        [attr.aria-label]="'Approve claim ' + claim().claimId"
        [attr.aria-expanded]="detailsOpen()"
        [attr.aria-controls]="'details-' + claim().claimId"
        (click)="toggleDetails()">
  <app-icon name="chevron" aria-hidden="true" />
</button>

<section [id]="'details-' + claim().claimId" [hidden]="!detailsOpen()">...</section>
```

- Binding `[attr.aria-x]` to `null` removes the attribute.
- Since v20 you can often write `[aria-label]="..."` directly and Angular binds the attribute (hedge: check your version; `[attr.aria-label]` always works).
- **First rule of ARIA:** do not use ARIA if a native element does the job. `role="button"` on a div still needs `tabindex="0"` and Enter/Space handlers.
- Icon-only buttons need an accessible name (`aria-label`) and the icon should be `aria-hidden="true"`.

In component metadata:

```ts
@Component({
  selector: 'app-claim-card',
  host: { role: 'article', '[attr.aria-labelledby]': 'titleId' },
  template: `<h3 [id]="titleId">Claim {{ claim().claimId }}</h3> ...`,
})
export class ClaimCardComponent {
  claim = input.required<Claim>();
  protected titleId = `claim-title-${crypto.randomUUID()}`;
}
```

## 4. Focus Management

**On route change.** In a single-page app, navigating does not move focus or announce the new page. Screen reader users are left on the old link.

```ts
// src/app/app.component.ts
import { Component, inject } from '@angular/core';
import { Router, NavigationEnd, RouterOutlet } from '@angular/router';
import { LiveAnnouncer } from '@angular/cdk/a11y';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    <a class="skip-link" href="#main">Skip to main content</a>
    <app-header />
    <router-outlet />
  `,
})
export class AppComponent {
  private router = inject(Router);
  private announcer = inject(LiveAnnouncer);

  constructor() {
    this.router.events
      .pipe(filter((e) => e instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe(() => {
        const h1 = document.querySelector<HTMLElement>('main h1');
        if (h1) {
          h1.setAttribute('tabindex', '-1');      // focusable by script only
          h1.focus();
        }
        this.announcer.announce(document.title, 'polite');
      });
  }
}
```

Set route `title`s (`{ path: 'claims', title: 'Claims | Claims Portal' }`) so `document.title` is meaningful. Use `afterNextRender` or a short delay if the heading renders after `NavigationEnd` (lazy data). In SSR apps guard `document` access (see Server-Side Rendering & Hydration).

**In dialogs.** A modal must trap focus inside, return focus to the trigger on close, and close on Escape. Material's `MatDialog` and CDK `Dialog` do all of this. For a custom overlay, use the CDK `cdkTrapFocus` directive:

```ts
import { A11yModule } from '@angular/cdk/a11y';

@Component({
  selector: 'app-reject-dialog',
  imports: [A11yModule],
  template: `
    <div role="dialog" aria-modal="true" aria-labelledby="reject-title"
         cdkTrapFocus [cdkTrapFocusAutoCapture]="true" (keydown.escape)="cancel.emit()">
      <h2 id="reject-title">Reject claim {{ claimId() }}?</h2>
      <label for="reason">Reason</label>
      <textarea id="reason" cdkFocusInitial></textarea>
      <button type="button" (click)="cancel.emit()">Cancel</button>
      <button type="button" (click)="confirm.emit()">Reject</button>
    </div>
  `,
})
export class RejectDialogComponent {
  claimId = input.required<number>();
  cancel = output<void>();
  confirm = output<void>();
}
```

`cdkTrapFocusAutoCapture` moves focus in on open and restores it to the previously focused element on destroy.

**`LiveAnnouncer`** speaks messages via an ARIA live region: use it for results that appear without a focus change.

```ts
this.announcer.announce(`Claim ${id} approved`, 'polite');
this.announcer.announce('Approval failed: amount exceeds claim', 'assertive');
```

## 5. Keyboard Navigation

- Everything clickable must be reachable with Tab and activated with Enter (and Space for buttons). Native elements do this for free.
- Visible focus: never `outline: none` without a replacement. Use `:focus-visible`:

```scss
:focus-visible { outline: 2px solid var(--primary); outline-offset: 2px; }
```

- Logical tab order follows DOM order; avoid positive `tabindex` values.
- Composite widgets (menus, listboxes, tab lists) use arrow keys with one tab stop. CDK `ListKeyManager` / `FocusKeyManager` / `ActiveDescendantKeyManager` implement this:

```ts
// Inside a custom status filter listbox
private keyManager = new FocusKeyManager(this.options()).withWrap().withVerticalOrientation();

onKeydown(event: KeyboardEvent) {
  this.keyManager.onKeydown(event);   // ArrowUp/Down/Home/End move focus
}
```

- Key event bindings: `(keydown.enter)`, `(keydown.escape)`, `(keydown.arrowdown)`, `(keydown.shift.tab)`.
- A skip link (section 4) lets keyboard users jump past the header.

## 6. Accessible Forms and Error Messages

```html
<form [formGroup]="form" (ngSubmit)="submit()" novalidate>
  <div class="field">
    <label for="amount">Claim amount (INR)</label>
    <input id="amount" type="number" formControlName="amount"
           [attr.aria-invalid]="amount.invalid && amount.touched"
           [attr.aria-describedby]="amount.invalid && amount.touched ? 'amount-error' : 'amount-hint'" />
    <p id="amount-hint" class="hint">Enter the total billed amount.</p>
    @if (amount.invalid && amount.touched) {
      <p id="amount-error" class="error">
        @if (amount.hasError('required')) { Amount is required. }
        @if (amount.hasError('min')) { Amount must be at least ₹1. }
      </p>
    }
  </div>

  <fieldset>
    <legend>Claim type</legend>
    <label><input type="radio" formControlName="type" value="cashless" /> Cashless</label>
    <label><input type="radio" formControlName="type" value="reimbursement" /> Reimbursement</label>
  </fieldset>

  <button type="submit">Submit claim</button>
</form>
```

**Rules**

- Every input has a `<label for>` (placeholders are not labels).
- Errors are text, linked with `aria-describedby`, and flagged with `aria-invalid`.
- On submit with errors, move focus to the first invalid field and/or show an error summary with links.

```ts
private host = inject<ElementRef<HTMLElement>>(ElementRef);

submit() {
  if (this.form.invalid) {
    this.form.markAllAsTouched();
    this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  // save
}
```

- Group radios/checkboxes in `<fieldset>` with `<legend>`.
- Angular Material form fields (`mat-form-field`, `mat-error`) wire labels and `aria-describedby` for you.
- Do not disable the submit button as the only feedback; users cannot discover why. Allow submit and show errors, or explain next to the button.

## 7. Status Badges Must Not Rely on Colour

About 1 in 12 men have some colour vision deficiency, and screen readers do not read colours. A green vs red dot alone is not enough (WCAG 1.4.1).

```html
<!-- Bad: colour only -->
<span class="dot green"></span>

<!-- Good: visible text, optional icon, enough contrast -->
<app-status-badge [status]="c.status" />   <!-- renders "Approved" with a coloured background -->
```

- Always show the status **text** ("Pending", "Approved", "Rejected", "Settled").
- Optionally add a distinct icon shape per status (clock, tick, cross, coin), `aria-hidden` because the text already says it.
- Text contrast at least 4.5:1 against the badge background (3:1 for large text and UI component boundaries). Check both light and dark themes.
- In tables, a column header "Status" gives context for the badge text.

## 8. Angular CDK a11y and Angular Aria

**CDK a11y (`@angular/cdk/a11y`)** is stable and widely used:

| Tool | Purpose |
| --- | --- |
| `LiveAnnouncer` | Announce messages to screen readers |
| `cdkTrapFocus` / `FocusTrapFactory` | Keep focus inside a region |
| `FocusMonitor` | Know if focus came from keyboard, mouse, touch or program |
| `ListKeyManager` family | Arrow-key navigation in lists and menus |
| `cdkAriaLive` | Declarative live region on an element |
| `InteractivityChecker` | Is an element focusable / visible / tabbable |
| `HighContrastModeDetector` | Detect Windows high contrast mode |

**Angular Aria (`@angular/aria`)**: a newer package of headless, accessible directives (listbox, combobox, tabs, menu, tree, grid, accordion) introduced around v21 as developer preview (hedge: check status and API names before use). It provides the keyboard and ARIA behaviour while you supply all the styling, similar to React Aria / Radix in the React world.

**Angular vs React:** React relies on libraries (React Aria, Radix, Headless UI) for this; Angular's CDK has shipped equivalent primitives for years.

## 9. Testing with axe

Automated tools catch roughly a third of issues (missing labels, contrast, invalid ARIA). Combine with manual keyboard testing and a screen reader pass (NVDA on Windows, VoiceOver on macOS).

```ts
// Playwright + @axe-core/playwright
import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('claims list has no detectable a11y violations', async ({ page }) => {
  await page.goto('http://localhost:4200/claims');
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toEqual([]);
});
```

```ts
// Unit-level with axe-core (in a jsdom/browser test)
import axe from 'axe-core';

it('status badge is accessible', async () => {
  const f = TestBed.createComponent(StatusBadgeComponent);
  f.componentRef.setInput('status', 'Pending');
  f.detectChanges();
  const r = await axe.run(f.nativeElement);
  expect(r.violations).toHaveLength(0);
});
```

Also: Lighthouse accessibility audit, the axe DevTools extension, and `@angular-eslint` template accessibility rules (`alt-text`, `label-has-associated-control`, `click-events-have-key-events`, `interactive-supports-focus`).

## 10. Internationalization (i18n) with `@angular/localize`

Angular's built-in i18n works at **build time**: you mark text in templates and code, extract it to translation files, and build one bundle per locale.

```bash
ng add @angular/localize
```

**Mark text in templates**

```html
<h1 i18n="Page title for the claims list|@@claimsTitle">Claims</h1>

<button type="button" i18n="@@approveButton">Approve</button>

<input i18n-placeholder placeholder="Search by patient name" />

<!-- ICU plural -->
<p i18n>{count, plural, =0 {No pending claims} =1 {One pending claim} other {{{count}} pending claims}}</p>

<!-- ICU select -->
<span i18n>{status, select, Pending {Pending} Approved {Approved} Rejected {Rejected} other {Settled}}</span>
```

Format: `i18n="meaning|description@@customId"`. Custom IDs keep translations stable when the source text changes.

**Mark text in code with `$localize`**

```ts
this.announcer.announce($localize`:@@claimApproved:Claim ${id}:claimId: approved`);
```

**Extract and translate**

```bash
ng extract-i18n --output-path src/locale          # creates messages.xlf (XLIFF 1.2 by default)
# copy to messages.hi.xlf and add <target> elements (or send to translators)
```

```xml
<trans-unit id="approveButton" datatype="html">
  <source>Approve</source>
  <target>स्वीकृत करें</target>
</trans-unit>
```

**Configure locales and build**

```json
// angular.json
"projects": {
  "claims-portal-ng": {
    "i18n": {
      "sourceLocale": "en-IN",
      "locales": {
        "hi": "src/locale/messages.hi.xlf",
        "mr": "src/locale/messages.mr.xlf"
      }
    },
    "architect": {
      "build": { "options": { "localize": true } }
    }
  }
}
```

```bash
ng build                           # dist/.../browser/en-IN/, /hi/, /mr/ (one app per locale)
ng serve --configuration=hi        # needs a "hi" configuration with "localize": ["hi"]
```

Each locale is a separate, fully compiled app (fast at runtime, no translation lookups). The server routes `/hi/` to the Hindi build. Switching language means reloading at a different URL.

## 11. Locale Data for `en-IN`: Currency, Numbers and Dates

Angular's pipes use locale data. Indian formatting groups digits in lakhs and crores: `1,20,000` not `120,000`.

```ts
// src/app/app.config.ts
import { ApplicationConfig, LOCALE_ID, DEFAULT_CURRENCY_CODE } from '@angular/core';
import { registerLocaleData } from '@angular/common';
import localeEnIn from '@angular/common/locales/en-IN';

registerLocaleData(localeEnIn);     // not needed when using @angular/localize with en-IN as a build locale

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'en-IN' },
    { provide: DEFAULT_CURRENCY_CODE, useValue: 'INR' },
    // ...
  ],
};
```

```html
{{ 120000 | currency: 'INR' }}                 <!-- ₹1,20,000.00 -->
{{ 120000 | currency: 'INR' : 'symbol' : '1.0-0' }}   <!-- ₹1,20,000 -->
{{ 605000 | number }}                          <!-- 6,05,000 -->
{{ 0.875 | percent: '1.0-1' }}                 <!-- 87.5% -->
{{ '2025-09-02' | date }}                      <!-- 2 Sept 2025 (exact abbreviations depend on CLDR data) -->
{{ '2025-09-02' | date: 'dd/MM/yyyy' }}        <!-- 02/09/2025 -->
{{ '2025-09-02' | date: 'longDate' }}          <!-- 2 September 2025 -->
```

Sample totals with `en-IN`: all claims `₹6,05,000.00`, pending `₹1,35,000.00`, claim 1005 `₹2,50,000.00`.

**In TypeScript** use the same locale:

```ts
import { formatCurrency, formatDate, getCurrencySymbol } from '@angular/common';

const locale = inject(LOCALE_ID);
formatCurrency(45000, locale, getCurrencySymbol('INR', 'narrow'), 'INR');   // ₹45,000.00
formatDate('2025-05-10', 'mediumDate', locale);                             // 10 May 2025

// Or the platform API
new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(120000); // ₹1,20,000.00
```

**Notes**

- `LOCALE_ID` is fixed at bootstrap; changing it at runtime requires reloading the app.
- Store dates as ISO strings (`2025-09-02`) or UTC timestamps from the API; format only in the view.
- Date-only strings like `'2025-09-02'` are parsed as UTC midnight by JavaScript; with an IST browser that is still the same day, but be careful for users in negative-offset time zones.

## 12. Runtime Translation Libraries vs Built-in i18n

| | `@angular/localize` (built-in) | Transloco | ngx-translate |
| --- | --- | --- | --- |
| When translated | Build time | Runtime | Runtime |
| Switch language without reload | No | Yes | Yes |
| Output | One bundle per locale | One bundle + JSON per language | One bundle + JSON per language |
| Runtime cost | None | Small lookup | Small lookup |
| Translation format | XLIFF / XMB / JSON / ARB | JSON (lazy-loaded per scope) | JSON |
| Plurals / ICU | Yes | Via plugin (MessageFormat) | Via plugin |
| Maintained by | Angular team | Community (active) | Community (maintenance has varied; hedge) |
| Good for | Public sites, SEO, fixed language per URL | Apps with an in-app language switcher | Existing projects already using it |

```ts
// Transloco example (runtime)
@Component({
  imports: [TranslocoDirective],
  template: `
    <ng-container *transloco="let t">
      <h1>{{ t('claims.title') }}</h1>
      <button type="button" (click)="lang.setActiveLang('hi')">हिन्दी</button>
    </ng-container>
  `,
})
export class ClaimsHeaderComponent {
  lang = inject(TranslocoService);
}
```

For a Claims Portal used by officers who pick a language in their profile, a runtime library is often more practical. For a public, SEO-sensitive site, the built-in approach is leaner.

**Angular vs React:** React apps almost always use runtime libraries (react-i18next, FormatJS). Angular is unusual in offering compile-time i18n out of the box.

## 13. RTL Basics

Arabic, Urdu and Hebrew read right to left.

- Set `dir` on `<html>` (`<html lang="ur" dir="rtl">`). With built-in i18n, set it per locale build; at runtime, bind it from a service.
- Use CSS **logical properties** so layouts flip automatically: `margin-inline-start` instead of `margin-left`, `padding-inline-end`, `inset-inline-start`, `text-align: start`.
- CDK `Directionality` (`inject(Directionality).value` is `'ltr'` or `'rtl'`) is read by Material components and overlays.
- Mirror direction-implying icons (back/forward arrows), but not logos or numbers.
- Tailwind has `rtl:` / `ltr:` variants and logical utilities (`ms-4`, `pe-2`).

```scss
.claim-card {
  border-inline-start: 4px solid var(--primary);   // left in LTR, right in RTL
  padding-inline: 1rem;
  text-align: start;
}
```

## 14. Practice

**1. Fix this template for accessibility.**

```html
<div (click)="delete(c.claimId)"><img src="trash.svg"></div>
```

```html
<button type="button" (click)="delete(c.claimId)" [attr.aria-label]="'Delete claim ' + c.claimId">
  <img src="trash.svg" alt="" />
</button>
```

**2. Announce the number of results after filtering.**

```ts
effect(() => this.announcer.announce(`${this.visible().length} claims shown`, 'polite'));
```

**3. Format the pending total for India without decimals.**

```html
{{ pendingTotal() | currency: 'INR' : 'symbol' : '1.0-0' }}   <!-- ₹1,35,000 -->
```

**4. Mark the "Submit claim" button for translation with a stable id and extract.**

```html
<button type="submit" i18n="@@submitClaim">Submit claim</button>
```

```bash
ng extract-i18n --output-path src/locale
```

**5. Make a sidebar layout RTL-safe.** Replace `margin-left: 240px` with `margin-inline-start: 240px` and `float: left` with a flex/grid layout.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use native elements first; ARIA only fills gaps.
- Bind ARIA with `[attr.aria-*]`; `null` removes the attribute.
- Move focus and announce on route change; trap and restore focus in dialogs.
- Everything must work with the keyboard and show a visible `:focus-visible` style.
- Labels for every input; errors as text linked by `aria-describedby`.
- Status badges show text, not just colour, with 4.5:1 contrast.
- CDK a11y gives `LiveAnnouncer`, `cdkTrapFocus`, `FocusMonitor`, key managers; `@angular/aria` is newer.
- Automate with axe, and still test manually with keyboard and a screen reader.
- `@angular/localize` translates at build time: `i18n` attributes, `$localize`, `ng extract-i18n`, one build per locale.
- `en-IN` gives lakh grouping: `₹1,20,000.00`. Set `LOCALE_ID` and register locale data.
- Runtime libraries (Transloco, ngx-translate) allow switching language without reload.
- Use CSS logical properties and `dir` for RTL.

**Cheat sheet**

```ts
// a11y
// <button type="button" [attr.aria-label]="'Approve claim ' + id" [attr.aria-expanded]="open()">
// <div role="dialog" aria-modal="true" cdkTrapFocus [cdkTrapFocusAutoCapture]="true">
inject(LiveAnnouncer).announce('Claim approved', 'polite');
// :focus-visible { outline: 2px solid var(--primary); }
// <input id="amount" [attr.aria-invalid]="c.invalid" aria-describedby="amount-error">
const results = await new AxeBuilder({ page }).analyze();
// i18n
// ng add @angular/localize   |   ng extract-i18n --output-path src/locale
// <h1 i18n="meaning|description@@id">Claims</h1>   <input i18n-placeholder placeholder="Search">
const msg = $localize`:@@claimApproved:Claim ${id}:claimId: approved`;
registerLocaleData(localeEnIn);
providers: [{ provide: LOCALE_ID, useValue: 'en-IN' }, { provide: DEFAULT_CURRENCY_CODE, useValue: 'INR' }];
// {{ 120000 | currency: 'INR' }} -> ₹1,20,000.00   {{ d | date: 'dd/MM/yyyy' }}
// <html lang="ur" dir="rtl">  margin-inline-start: 1rem;
```

**Checklist**

- [ ] Replace clickable divs with buttons and links
- [ ] Add a skip link, landmarks and one `h1` per page
- [ ] Move focus to the page heading and announce on navigation
- [ ] Use `cdkTrapFocus` or `MatDialog` for the reject dialog
- [ ] Link form errors with `aria-describedby` and focus the first invalid field
- [ ] Make status badges show text with sufficient contrast in both themes
- [ ] Add an axe check to the Playwright suite
- [ ] Set `LOCALE_ID` to `en-IN` and verify `₹1,20,000.00`
- [ ] Mark text with `i18n` and extract an XLIFF file
- [ ] Choose built-in i18n or Transloco and justify it

**Interview questions (short answers)**

1. **How do you bind an ARIA attribute?** `[attr.aria-label]="expr"`, because ARIA attributes are not DOM properties.
2. **What is the first rule of ARIA?** Do not use ARIA when a native HTML element already provides the semantics.
3. **Why manage focus on route change?** SPAs don't reload, so screen reader users get no cue that the page changed.
4. **How do you trap focus in a custom dialog?** CDK `cdkTrapFocus` (with auto-capture) or `FocusTrapFactory`; Material dialogs do it automatically.
5. **What is `LiveAnnouncer`?** A CDK service that announces text through an ARIA live region.
6. **How do you make form errors accessible?** Visible text errors linked via `aria-describedby`, `aria-invalid`, and focus moved to the first error.
7. **Why can't status rely on colour?** Colour-blind and screen reader users can't perceive it; WCAG requires another indicator such as text.
8. **What does axe catch?** Automatically detectable issues like missing labels, low contrast and invalid ARIA, not everything.
9. **How does Angular's built-in i18n work?** Text marked with `i18n`/`$localize` is extracted, translated and compiled into a separate build per locale.
10. **What is a custom i18n ID for?** Keeping translation units stable when source text changes.
11. **How do you get `₹1,20,000.00`?** Register `en-IN` locale data, set `LOCALE_ID` to `en-IN`, and use `currency: 'INR'`.
12. **Can you change `LOCALE_ID` at runtime?** No, it is set at bootstrap; reload the app or use a different locale build.
13. **Built-in i18n vs Transloco?** Built-in is compile-time with no runtime cost but needs a reload to switch; Transloco switches at runtime.
14. **How do you support RTL?** Set `dir="rtl"`, use CSS logical properties, and rely on CDK `Directionality` for components.
15. **What are ICU expressions?** Plural and select message formats inside `i18n` text, such as `{count, plural, =1 {...} other {...}}`.
