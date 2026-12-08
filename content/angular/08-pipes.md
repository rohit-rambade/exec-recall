# Pipes

Pipes format and transform values inside templates: dates, Indian rupee amounts, percentages, text case and Observables. This page covers the built-in pipes, Indian locale setup, custom standalone pipes for the Claims Portal, pure vs impure pipes, and when a `computed` signal is a better choice.

## 1. What Pipes Are

A pipe is a small class that takes a value (and optional parameters) and returns a display value. You apply it in a template with the `|` operator.

```html
<td>{{ claim.claimDate | date: 'dd MMM yyyy' }}</td>          <!-- 02 Sep 2025 -->
<td>{{ claim.amount | currency: 'INR' }}</td>                  <!-- ₹1,20,000.00 with en-IN -->
<td>{{ claim.status | uppercase }}</td>                         <!-- PENDING -->
```

- Pipes only change what is **displayed**; the underlying value is untouched.
- They are used in interpolation, property bindings (`[title]="x | date"`) and control flow expressions (`@if (claims$ | async; as claims)`).
- Pipes cannot be used in event bindings' assignment targets, and are not available in TypeScript code unless you inject or instantiate them (use formatting functions like `formatCurrency` instead, section 3).

**Importing pipes in standalone components.** Every pipe used in a template must be in the component's `imports` array.

```ts
import { Component, input } from '@angular/core';
import { CurrencyPipe, DatePipe, UpperCasePipe } from '@angular/common';

@Component({
  selector: 'app-claim-summary',
  imports: [CurrencyPipe, DatePipe, UpperCasePipe],
  template: `
    <p>{{ claim().patientName }}: {{ claim().amount | currency: 'INR' }}
       on {{ claim().claimDate | date: 'mediumDate' }} ({{ claim().status | uppercase }})</p>
  `,
})
export class ClaimSummaryComponent {
  claim = input.required<Claim>();
}
```

Older NgModule apps got all common pipes by importing `CommonModule`. In standalone code you can still import `CommonModule`, but importing individual pipes is clearer and tree-shakes better.

**Angular vs React:** React has no pipe concept; you call functions such as `Intl.NumberFormat(...).format(x)` or `date-fns` inside JSX. Angular pipes are declarative and, when pure, automatically memoised per binding.

## 2. Built-in Pipes

| Pipe | Class | Example | Output (en-IN) |
| --- | --- | --- | --- |
| `date` | `DatePipe` | `'2025-09-02' \| date: 'dd/MM/yyyy'` | `02/09/2025` |
| `currency` | `CurrencyPipe` | `120000 \| currency: 'INR'` | `₹1,20,000.00` |
| `number` | `DecimalPipe` | `605000 \| number` | `6,05,000` |
| `percent` | `PercentPipe` | `0.223 \| percent: '1.0-1'` | `22.3%` |
| `uppercase` | `UpperCasePipe` | `'pending' \| uppercase` | `PENDING` |
| `lowercase` | `LowerCasePipe` | `'Pending' \| lowercase` | `pending` |
| `titlecase` | `TitleCasePipe` | `'ravi kumar' \| titlecase` | `Ravi Kumar` |
| `json` | `JsonPipe` | `claim \| json` | Pretty JSON (debugging) |
| `slice` | `SlicePipe` | `claims \| slice: 0 : 3` | First 3 items |
| `keyvalue` | `KeyValuePipe` | `totals \| keyvalue` | `[{ key, value }]` array |
| `async` | `AsyncPipe` | `claims$ \| async` | Latest emitted value |
| `i18nPlural` | `I18nPluralPipe` | `count \| i18nPlural: map` | `2 claims` |
| `i18nSelect` | `I18nSelectPipe` | `role \| i18nSelect: map` | Label per role |

**`date`**

```html
{{ claim.claimDate | date }}                          <!-- Sep 2, 2025 (mediumDate) -->
{{ claim.claimDate | date: 'dd MMM yyyy' }}           <!-- 02 Sep 2025 -->
{{ claim.claimDate | date: 'fullDate' : '' : 'en-IN' }}   <!-- Tuesday, 2 September 2025 -->
{{ now | date: 'HH:mm' : '+0530' }}                   <!-- time in IST -->
```

Parameters: `date: format : timezone : locale`. The input can be a `Date`, an ISO string (`'2025-09-02'`) or a timestamp number. Named formats include `short`, `medium`, `long`, `full`, `shortDate`, `mediumDate`, `longDate`, `fullDate`, `shortTime`. Default format and timezone can be set app-wide with the `DATE_PIPE_DEFAULT_OPTIONS` token.

**`number`, `percent` and the digits string**

`'minIntegerDigits.minFractionDigits-maxFractionDigits'`:

```html
{{ 605000 | number }}                   <!-- 6,05,000 (en-IN) / 605,000 (en-US) -->
{{ 1234.5 | number: '1.2-2' }}          <!-- 1,234.50 -->
{{ 135000 / 605000 | percent: '1.0-1' }}  <!-- 22.3% pending share -->
```

**`slice`, `keyvalue`, `json`**

```html
@for (c of claims() | slice: 0 : 3; track c.claimId) { <li>{{ c.patientName }}</li> }

@for (entry of totalsByStatus() | keyvalue; track entry.key) {
  <li>{{ entry.key }}: {{ entry.value | currency: 'INR' }}</li>
}

<pre>{{ claim() | json }}</pre>
```

`keyvalue` sorts entries by key by default. Pass a compare function to change the order (recent versions also accept `null` to keep insertion order; check your version).

## 3. Currency in Rupees and the `en-IN` Locale

The `currency` pipe uses the app's locale for grouping and symbol placement. The default locale is `en-US`, which groups as `120,000`. Indian grouping (`1,20,000`) needs `en-IN` locale data.

**Step 1: register the locale data** (only `en-US` is bundled by default).

```ts
// src/main.ts
import { bootstrapApplication } from '@angular/platform-browser';
import { registerLocaleData } from '@angular/common';
import localeEnIn from '@angular/common/locales/en-IN';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';

registerLocaleData(localeEnIn);   // makes 'en-IN' available to pipes

bootstrapApplication(AppComponent, appConfig).catch(err => console.error(err));
```

**Step 2 (optional): make it the default locale and currency.**

```ts
// src/app/app.config.ts
import { ApplicationConfig, LOCALE_ID, DEFAULT_CURRENCY_CODE } from '@angular/core';

export const appConfig: ApplicationConfig = {
  providers: [
    { provide: LOCALE_ID, useValue: 'en-IN' },
    { provide: DEFAULT_CURRENCY_CODE, useValue: 'INR' },
    // provideRouter(...), provideHttpClient(...)
  ],
};
```

**Using it**

```html
<!-- with LOCALE_ID = en-IN and DEFAULT_CURRENCY_CODE = INR -->
{{ 120000 | currency }}                                   <!-- ₹1,20,000.00 -->
{{ 120000 | currency: 'INR' : 'symbol' : '1.0-0' }}       <!-- ₹1,20,000 -->
{{ 120000 | currency: 'INR' : 'code' }}                   <!-- INR 1,20,000.00 -->

<!-- without changing LOCALE_ID, pass the locale per use -->
{{ 605000 | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}   <!-- ₹6,05,000 -->
```

Parameters: `currency: currencyCode : display : digitsInfo : locale`. `display` can be `'symbol'` (₹), `'narrow'`, `'code'` (INR) or a custom string.

If you pass `'en-IN'` without registering the data, Angular throws `Missing locale data for the locale "en-IN"`. With the Angular i18n tooling (`ng add @angular/localize` and `i18n.sourceLocale`), locale data for configured locales is included automatically (Accessibility & Internationalization page).

**In TypeScript code** use the formatting functions instead of pipes:

```ts
import { formatCurrency, formatDate, formatNumber } from '@angular/common';

formatCurrency(135000, 'en-IN', '₹', 'INR', '1.0-0');   // '₹1,35,000'
formatDate('2025-09-02', 'dd MMM yyyy', 'en-IN');      // '02 Sep 2025'
```

## 4. Chaining and Parameters

Pipes chain left to right. Parameters follow colons.

```html
{{ claim.patientName | slice: 0 : 10 | uppercase }}          <!-- RAVI KUMAR -->
{{ claim.claimDate | date: 'MMM yyyy' | uppercase }}          <!-- SEP 2025 -->
{{ (claims$ | async)?.length ?? 0 }} claims                   <!-- parentheses for precedence -->
```

- The pipe operator has **lower precedence** than most expression operators but higher than the ternary `?:`. Use parentheses when mixing: `{{ (amount | currency: 'INR') + ' approved' }}`.
- Parameters can be expressions: `| date: dateFormat()`, `| slice: 0 : pageSize()`.
- Each pipe gets the previous pipe's output, so order matters (`| uppercase | slice: 0 : 3` vs `| slice: 0 : 3 | uppercase` give the same result for text, but not for every pair).

## 5. Creating Custom Standalone Pipes

Generate with the CLI:

```bash
ng generate pipe shared/inr          # creates src/app/shared/inr.pipe.ts (+ spec)
```

Pipes are standalone by default (v19+), implement `PipeTransform`, and are decorated with `@Pipe({ name })`.

**`inr`: a shorthand for rupee formatting**

```ts
// src/app/shared/inr.pipe.ts
import { Pipe, PipeTransform } from '@angular/core';

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
});

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 });

@Pipe({ name: 'inr' })
export class InrPipe implements PipeTransform {
  transform(value: number | null | undefined, mode: 'full' | 'lakh' = 'full'): string {
    if (value == null) return '-';
    if (mode === 'lakh') return `₹${(value / 100000).toFixed(2)} L`;
    return inrFormatter.format(value);
  }
}
```

```html
{{ 605000 | inr }}             <!-- ₹6,05,000 -->
{{ 605000 | inr: 'lakh' }}     <!-- ₹6.05 L -->
{{ claim.approvedAmount | inr }}   <!-- '-' when null (claims 1002, 1007) -->
```

Using `Intl.NumberFormat` directly avoids registering locale data and keeps the formatter in one place. Creating the formatter once (module scope) is cheaper than per call.

**`claimStatusLabel`: map a code to friendly text**

```ts
// src/app/shared/claim-status-label.pipe.ts
import { Pipe, PipeTransform } from '@angular/core';
import { ClaimStatus } from '../features/claims/claim.model';

const LABELS: Record<ClaimStatus, string> = {
  Pending: 'Awaiting review',
  Approved: 'Approved, payment due',
  Rejected: 'Rejected',
  Settled: 'Paid to hospital',
};

@Pipe({ name: 'claimStatusLabel' })
export class ClaimStatusLabelPipe implements PipeTransform {
  transform(status: ClaimStatus): string {
    return LABELS[status] ?? status;
  }
}
```

**`daysAgo`: relative dates (with dependency injection)**

```ts
// src/app/shared/days-ago.pipe.ts
import { Pipe, PipeTransform, inject, LOCALE_ID } from '@angular/core';

@Pipe({ name: 'daysAgo' })
export class DaysAgoPipe implements PipeTransform {
  private locale = inject(LOCALE_ID);
  private rtf = new Intl.RelativeTimeFormat(this.locale, { numeric: 'auto' });

  transform(value: string | Date, today: Date = new Date()): string {
    const ms = new Date(today).setHours(0, 0, 0, 0) - new Date(value).setHours(0, 0, 0, 0);
    const days = Math.round(ms / 86_400_000);
    return this.rtf.format(-days, 'day');        // "yesterday", "5 days ago", "today"
  }
}
```

```ts
@Component({
  selector: 'app-claim-card',
  imports: [InrPipe, ClaimStatusLabelPipe, DaysAgoPipe],
  template: `
    <h3>Claim {{ claim().claimId }}</h3>
    <p>{{ claim().amount | inr }} ({{ claim().status | claimStatusLabel }})</p>
    <small>Filed {{ claim().claimDate | daysAgo }}</small>
  `,
})
export class ClaimCardComponent {
  claim = input.required<Claim>();
}
```

Notes:

- Pipes can `inject()` services (here `LOCALE_ID`) just like components.
- `daysAgo` is **pure**: it recomputes only when `claimDate` changes, so "2 days ago" will not tick over at midnight on a page left open. That is usually fine; if not, pass a `today` signal value as a parameter (`| daysAgo: today()`) and update it on a timer.
- Pipe names are camelCase by convention. Prefix shared library pipes (`appInr`) to avoid clashes with third-party ones.

**Coming from C#:** a pipe is like an `IValueConverter` in WPF or a custom format provider: a reusable, one-way display conversion.

## 6. Pure vs Impure Pipes

```ts
@Pipe({ name: 'inr' })                    // pure: true is the default
@Pipe({ name: 'filterByStatus', pure: false })   // impure
```

| | Pure (default) | Impure |
| --- | --- | --- |
| Runs when | Input value or a parameter changes **by reference** (primitives by value) | On **every** change detection cycle |
| Instances | One shared instance can serve many bindings | One instance per binding |
| Cost | Very low (memoised) | Can be high; runs constantly |
| Mutated arrays/objects | Not detected (`claims.push(x)` keeps same reference) | Detected |
| Examples | `date`, `currency`, `uppercase`, your `inr` | `async`, `json`, `keyvalue`, `slice` |

The built-in impure pipes are impure on purpose: `async` must check for new emissions, and `json`, `keyvalue` and `slice` must notice mutated objects and arrays. They are written to be cheap (for example `keyvalue` uses a differ), which your own impure pipes usually are not.

**The mutation trap**

```ts
@Pipe({ name: 'pendingOnly' })                 // pure
export class PendingOnlyPipe implements PipeTransform {
  transform(claims: Claim[]) { return claims.filter(c => c.status === 'Pending'); }
}
```

```ts
// template: @for (c of claims | pendingOnly; track c.claimId) { ... }
this.claims.push(newClaim);                    // same array reference: pure pipe does NOT rerun
this.claims = [...this.claims, newClaim];      // new reference: pipe reruns
```

The fix is immutable updates (which signals and OnPush encourage anyway), **not** making the pipe impure. An impure filter pipe over a 1,000-row list runs the filter on every click, keypress and timer anywhere in the app.

**Rules of thumb**

- Keep pipes pure and side-effect free.
- Do not do HTTP calls or heavy work in `transform`.
- Avoid filter/sort pipes over large lists; Angular deliberately has no built-in `filter` or `orderBy` pipe for this reason. Use a `computed` signal instead (section 8).

## 7. The `async` Pipe

`async` subscribes to an Observable (or Promise), returns the latest value, marks the component for check when a new value arrives, and **unsubscribes automatically** when the component is destroyed or the source changes.

```ts
@Component({
  selector: 'app-claims-list',
  imports: [AsyncPipe, InrPipe],
  template: `
    @if (claims$ | async; as claims) {
      <ul>
        @for (c of claims; track c.claimId) {
          <li>{{ c.patientName }}: {{ c.amount | inr }}</li>
        }
      </ul>
    } @else {
      <p>Loading claims...</p>
    }
  `,
})
export class ClaimsListComponent {
  private http = inject(HttpClient);
  claims$ = this.http
    .get<PagedResult<Claim>>(`${environment.apiUrl}/api/claims`)
    .pipe(map(r => r.items));
}
```

Pitfalls:

- Each `| async` is a **separate subscription**. Using `claims$ | async` twice fires two HTTP requests. Use one `@if (...; as x)` alias, or `shareReplay`.
- `@if (count$ | async; as n)` hides the block when the value is `0` (falsy). Wrap in an object or use signals.
- Before the first emission the value is `null`, so types become `T | null`.

**Why signals reduce `async` use.** With `toSignal()` (Signals page) or `httpResource`, the template reads `claims()` directly: no `null` before first emission if you give an `initialValue`, no duplicate subscriptions, and values can be combined with `computed()`.

```ts
claims = toSignal(this.claims$, { initialValue: [] as Claim[] });
// template: @for (c of claims(); track c.claimId) { ... }
```

`async` remains handy for Observables you do not want to convert, and it is everywhere in existing code.

## 8. Pipes vs Computed Signals vs Methods in Templates

```ts
export class ClaimsDashboardComponent {
  claims = input.required<Claim[]>();

  // computed: runs only when claims() changes, result cached
  pendingTotal = computed(() =>
    this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0));   // 135000

  // method: runs on EVERY change detection of this component
  getPendingTotal() {
    return this.claims().filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0);
  }
}
```

```html
<p>Pending: {{ pendingTotal() | inr }}</p>       <!-- good: computed + pure pipe -->
<p>Pending: {{ getPendingTotal() | inr }}</p>    <!-- works, but recalculated every check -->
```

| | Pure pipe | `computed()` signal | Method call in template |
| --- | --- | --- | --- |
| Recalculates | When inputs change (reference) | When signals it read change | Every change detection pass |
| Reusable across components | Yes (import the pipe) | No (component-specific), unless in a service | No |
| Can use component state | Only via parameters | Yes, any signal | Yes |
| Typical use | Formatting (`inr`, `date`, labels) | Derived data (totals, filtered lists, flags) | Event handlers; trivial getters |
| Testability | Unit-test the class | Test the component/service | Test the component |
| Performance risk | Low (unless impure) | Low | High for heavy logic |

Guideline: **format with pipes, derive with `computed`, and keep template method calls trivial.** Calling a signal (`claims()`) in a template is fine; it is a cheap getter, not a method doing work.

## 9. Practice

**1. Indian locale.** Register `en-IN` and show the portfolio total as `₹6,05,000` with no decimals.

```ts
registerLocaleData(localeEnIn);      // main.ts
// template: {{ 605000 | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}
```

**2. `claimAge` pipe.** Write a pure pipe returning `'New'` for claims under 7 days old, `'Ageing'` under 30, otherwise `'Old'`.

```ts
@Pipe({ name: 'claimAge' })
export class ClaimAgePipe implements PipeTransform {
  transform(date: string, today = new Date()): 'New' | 'Ageing' | 'Old' {
    const days = (today.getTime() - new Date(date).getTime()) / 86_400_000;
    return days < 7 ? 'New' : days < 30 ? 'Ageing' : 'Old';
  }
}
```

**3. Approval ratio.** Show approved amount over claimed amount for claim 1005 (230000 / 250000) as a percentage with one decimal.

```html
{{ c.approvedAmount! / c.amount | percent: '1.1-1' }}   <!-- 92.0% -->
```

**4. Fix the double request.** A template uses `{{ (claims$ | async)?.length }}` and `@for (c of claims$ | async; ...)`. Fix it.

```html
@if (claims$ | async; as claims) {
  <p>{{ claims.length }} claims</p>
  @for (c of claims; track c.claimId) { ... }
}
<!-- or: claims = toSignal(this.claims$, { initialValue: [] }) and read claims() -->
```

**5. Replace a filter pipe.** Replace an impure `| statusFilter: selected` pipe with a computed signal.

```ts
selected = signal<ClaimStatus | 'All'>('All');
visible = computed(() => this.selected() === 'All'
  ? this.claims()
  : this.claims().filter(c => c.status === this.selected()));
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Pipes transform values for display with `value | pipe: arg1 : arg2`, and can be chained.
- In standalone components, import each pipe (or `CommonModule`) in `imports`.
- `currency`, `number`, `percent` and `date` depend on locale; register `en-IN` with `registerLocaleData(localeEnIn)` and optionally set `LOCALE_ID` and `DEFAULT_CURRENCY_CODE`.
- Custom pipes: `@Pipe({ name })` + `PipeTransform.transform()`; standalone by default; may `inject()` services.
- Pure pipes (default) rerun only when inputs change by reference; impure pipes run every change detection.
- Mutating arrays does not retrigger pure pipes; update immutably.
- `async` subscribes, updates and unsubscribes automatically; each usage is a separate subscription.
- Prefer `computed()` for derived data and filtering; pipes for formatting; avoid heavy template methods.
- Use `formatCurrency`/`formatDate` (or `Intl`) in TypeScript code.

**Cheat sheet**

```ts
// main.ts
registerLocaleData(localeEnIn);
// app.config.ts
providers: [{ provide: LOCALE_ID, useValue: 'en-IN' }, { provide: DEFAULT_CURRENCY_CODE, useValue: 'INR' }]

// template
// {{ c.amount | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}   ₹1,20,000
// {{ c.claimDate | date: 'dd MMM yyyy' }}                           02 Sep 2025
// {{ 0.223 | percent: '1.0-1' }}   {{ 605000 | number }}   {{ name | titlecase }}
// @for (e of map | keyvalue; track e.key) { }   {{ obj | json }}   {{ list | slice: 0 : 3 }}
// @if (claims$ | async; as claims) { }

@Pipe({ name: 'inr' })
export class InrPipe implements PipeTransform {
  private fmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  transform(v: number | null | undefined): string { return v == null ? '-' : this.fmt.format(v); }
}
@Pipe({ name: 'liveClock', pure: false }) export class LiveClockPipe { /* runs every CD: avoid */ }

formatCurrency(135000, 'en-IN', '₹', 'INR', '1.0-0');   // in TS code
```

**Checklist**

- [ ] Register `en-IN` locale data and format amounts as `₹1,20,000`
- [ ] Use `date` with a custom format and a named format
- [ ] Use `percent` and `number` with a digits-info string
- [ ] Iterate an object with `keyvalue`
- [ ] Write and import the `inr`, `claimStatusLabel` and `daysAgo` pipes
- [ ] Explain why `claims.push()` does not update a pure pipe
- [ ] Render an Observable with one `async` subscription and an `as` alias
- [ ] Replace a filtering pipe or heavy template method with `computed()`

**Interview questions (short answers)**

1. **What is a pipe?** A class with a `transform` method used in templates to format or transform a value for display.
2. **How do you use a pipe in a standalone component?** Add the pipe class to the component's `imports` and apply it with `|` in the template.
3. **How do you pass parameters?** After colons: `value | currency: 'INR' : 'symbol' : '1.0-0'`.
4. **Why does `currency: 'INR' : ... : 'en-IN'` throw "Missing locale data"?** Only `en-US` is bundled; call `registerLocaleData(localeEnIn)` first.
5. **What is `LOCALE_ID`?** An injection token setting the default locale for pipes; `DEFAULT_CURRENCY_CODE` sets the default currency.
6. **How do you create a custom pipe?** `@Pipe({ name: 'inr' })` on a class implementing `PipeTransform`; generate with `ng g pipe`.
7. **Pure vs impure pipe?** Pure reruns only when inputs change by reference and is memoised; impure runs every change detection cycle.
8. **Why doesn't my pure pipe update after `push`?** The array reference is unchanged; create a new array.
9. **Is `async` pure?** No, it is impure because it must check the latest emitted value every cycle.
10. **What does the `async` pipe do?** Subscribes to an Observable/Promise, returns the latest value, marks for check on emission, unsubscribes on destroy.
11. **Why are there no `filter`/`orderBy` pipes?** They would need to be impure or would miss mutations, and were a major performance problem in AngularJS.
12. **Pipe vs computed signal?** Pipes for reusable formatting; `computed` for component-specific derived state, cached per signal change.
13. **Why avoid method calls in templates?** They run on every change detection pass; heavy work there slows the app.
14. **Can a pipe use DI?** Yes, with `inject()` in the class, e.g. `LOCALE_ID` or a translation service.
15. **How do you format currency in TypeScript code?** `formatCurrency` / `formatNumber` / `formatDate` from `@angular/common`, or `Intl.NumberFormat`.
