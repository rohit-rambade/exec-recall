# Reactive Forms

Build forms in TypeScript instead of the template: `FormControl`, `FormGroup`, `FormArray`, `FormBuilder`, strictly typed forms, built-in, custom, cross-field and async validators, mapping API ProblemDetails errors back onto controls, and a preview of the experimental Signal Forms. The running example is the Claims Portal's New Claim form.

## 1. What Reactive Forms Are

In a reactive form the **model lives in the component class**. You create a tree of control objects (`FormGroup` → `FormControl` / `FormArray`), then bind template elements to them with directives. The template only displays; the class owns values, validation and state.

| Building block | Represents | Example |
| --- | --- | --- |
| `FormControl<T>` | One value | `amount` |
| `FormGroup<{...}>` | Named set of controls (an object) | The whole New Claim form |
| `FormArray<C>` | Ordered list of controls (an array) | Supporting documents |
| `FormRecord<C>` | Dynamic keys, same control type | Rarely needed |
| `FormBuilder` | Shorthand factory for the above | `fb.group({...})` |

Every control (including groups and arrays) extends `AbstractControl` and exposes the same state: `value`, `status` (`VALID`, `INVALID`, `PENDING`, `DISABLED`), `errors`, `valid` / `invalid` / `pending`, `touched` / `untouched`, `dirty` / `pristine`, plus the observables `valueChanges` and `statusChanges`.

**Setup:** import `ReactiveFormsModule` into the standalone component. There is no app-level provider.

```ts
import { Component } from '@angular/core';
import { ReactiveFormsModule, FormControl } from '@angular/forms';

@Component({
  selector: 'app-search-box',
  imports: [ReactiveFormsModule],
  template: `<input [formControl]="search" placeholder="Search patient" /> {{ search.value }}`,
})
export class SearchBoxComponent {
  search = new FormControl('');          // FormControl<string | null>
}
```

**Angular vs React:** reactive forms are close to React Hook Form: the form state lives outside the JSX/template, validation is declared once, and you read errors from a form object. Angular ships this in the framework; React needs a library (see the React page "Forms with React Hook Form & Zod").

**Coming from C#:** think of the `FormGroup` as a view model with validation attributes, except the validators are functions you attach when you build the control.

## 2. Strictly Typed Forms (v14+)

Since Angular 14 forms are **typed**. The type is inferred from the initial value.

```ts
const amount = new FormControl(0);                   // FormControl<number | null>
amount.setValue('abc');                              // compile error
amount.reset();                                      // value becomes null (hence "| null")

const policyId = new FormControl(0, { nonNullable: true });   // FormControl<number>
policyId.reset();                                    // resets to 0, never null
```

Why `| null`? `reset()` on a normal control sets it to `null`. Use `nonNullable: true` (or `NonNullableFormBuilder`) so `reset()` goes back to the initial value and the type stays clean.

**Getting the value**

- `form.value` is `Partial<...>`: **disabled controls are excluded**, so every key is optional.
- `form.getRawValue()` includes disabled controls and has the full type. Use it when submitting.

**Legacy note:** `UntypedFormControl`, `UntypedFormGroup` and `UntypedFormBuilder` are what `ng update` inserted when migrating pre-v14 code. They behave like the old `any`-typed forms. Replace them gradually.

## 3. The New Claim Form with `NonNullableFormBuilder`

`FormBuilder` saves you writing `new FormControl(...)` repeatedly. `NonNullableFormBuilder` (or `inject(FormBuilder).nonNullable`) makes every control non-nullable.

**Rules for the form**

- `policyId`: required, must exist (async check against the API).
- `hospitalId`: required, chosen from a `<select>` loaded from `GET /api/hospitals`.
- `claimDate`: required, not in the future.
- `amount`: required, greater than 0 and at most 10,00,000.
- `documents`: a `FormArray` of `{ docType, fileName }`; at least one document when amount exceeds 50,000 (cross-field rule).

```ts
// features/claims/new-claim/new-claim.component.ts
import { Component, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ClaimsService } from '../claims.service';
import { environment } from '../../../../environments/environment';
import { notFutureDate, documentsForHighAmount, policyExistsValidator } from './claim-validators';

interface Hospital { hospitalId: number; name: string; }

@Component({
  selector: 'app-new-claim',
  imports: [ReactiveFormsModule],
  templateUrl: './new-claim.component.html',
})
export class NewClaimComponent {
  private fb = inject(NonNullableFormBuilder);
  private http = inject(HttpClient);
  private claims = inject(ClaimsService);
  private router = inject(Router);

  hospitals = toSignal(this.http.get<Hospital[]>(`${environment.apiUrl}/api/hospitals`), { initialValue: [] });
  submitting = signal(false);
  serverError = signal<string | null>(null);
  today = new Date().toISOString().slice(0, 10);

  form = this.fb.group(
    {
      policyId: this.fb.control(0, {
        validators: [Validators.required, Validators.min(1)],
        asyncValidators: [policyExistsValidator()],
        updateOn: 'blur',
      }),
      hospitalId: this.fb.control(0, [Validators.required, Validators.min(1)]),
      claimDate: this.fb.control(this.today, [Validators.required, notFutureDate]),
      amount: this.fb.control(0, [Validators.required, Validators.min(1), Validators.max(1_000_000)]),
      documents: this.fb.array([this.newDocument()]),
    },
    { validators: [documentsForHighAmount(50_000)] },
  );

  get documents() { return this.form.controls.documents; }

  newDocument() {
    return this.fb.group({
      docType: this.fb.control('Bill', Validators.required),
      fileName: this.fb.control('', Validators.required),
    });
  }

  addDocument() { this.documents.push(this.newDocument()); }
  removeDocument(i: number) { this.documents.removeAt(i); }

  submit() { /* section 11 */ }
}
```

Note `Validators.min(1)` on the selects: with a non-nullable number control the "nothing chosen" value is `0`, so `required` alone would pass.

The inferred type of `this.form.getRawValue()` is:

```ts
{
  policyId: number; hospitalId: number; claimDate: string; amount: number;
  documents: { docType: string; fileName: string }[];
}
```

## 4. Binding the Template

| Directive | Use on | Binds to |
| --- | --- | --- |
| `[formGroup]` | `<form>` | Root `FormGroup` instance |
| `formControlName` | Inputs inside a group | Child control by name |
| `formGroupName` | Element wrapping a nested group | Child group by name or index |
| `formArrayName` | Element wrapping an array | Child `FormArray` by name |
| `[formControl]` | A standalone input | A `FormControl` instance |
| `(ngSubmit)` | `<form>` | Submit handler |

```html
<!-- new-claim.component.html -->
<form [formGroup]="form" (ngSubmit)="submit()" novalidate>
  <label>Policy ID <input type="number" formControlName="policyId" /></label>
  @if (form.controls.policyId.pending) { <small>Checking policy...</small> }

  <label>Hospital
    <select formControlName="hospitalId">
      <option [ngValue]="0" disabled>Select a hospital</option>
      @for (h of hospitals(); track h.hospitalId) {
        <option [ngValue]="h.hospitalId">{{ h.name }}</option>
      }
    </select>
  </label>

  <label>Claim date <input type="date" formControlName="claimDate" [max]="today" /></label>
  <label>Amount (INR) <input type="number" formControlName="amount" /></label>

  <fieldset formArrayName="documents">
    <legend>Documents</legend>
    @for (doc of documents.controls; track doc; let i = $index) {
      <div [formGroupName]="i">
        <select formControlName="docType">
          <option value="Bill">Hospital bill</option>
          <option value="Discharge">Discharge summary</option>
          <option value="Prescription">Prescription</option>
        </select>
        <input formControlName="fileName" placeholder="File name" />
        <button type="button" (click)="removeDocument(i)">Remove</button>
      </div>
    }
    <button type="button" (click)="addDocument()">Add document</button>
  </fieldset>

  @if (serverError()) { <p class="error" role="alert">{{ serverError() }}</p> }
  <button type="submit" [disabled]="form.invalid || form.pending || submitting()">Submit claim</button>
</form>
```

Points:

- Use `[ngValue]` (not `value`) on `<option>` when the value is a number or object; `value` always gives a string.
- `track doc` tracks the control instance itself, which is stable across add/remove.
- `novalidate` stops browser bubbles; Angular adds it automatically for `<form>` with `ReactiveFormsModule`, but writing it is harmless.

## 5. Built-in Validators

| Validator | Error key | Error value |
| --- | --- | --- |
| `Validators.required` | `required` | `true` |
| `Validators.requiredTrue` | `required` | `true` (checkbox must be checked) |
| `Validators.min(n)` / `max(n)` | `min` / `max` | `{ min, actual }` / `{ max, actual }` |
| `Validators.minLength(n)` / `maxLength(n)` | `minlength` / `maxlength` | `{ requiredLength, actualLength }` |
| `Validators.pattern(re)` | `pattern` | `{ requiredPattern, actualValue }` |
| `Validators.email` | `email` | `true` |
| `Validators.nullValidator` | none | No-op |
| `Validators.compose([...])` | combined | Merges several into one |

Note the lower-case `minlength` / `maxlength` keys: a frequent bug is checking `errors?.['minLength']`.

Add or remove validators at runtime with `addValidators`, `removeValidators`, `setValidators`, `clearValidators`, then call `updateValueAndValidity()`:

```ts
const amount = this.form.controls.amount;
amount.addValidators(Validators.max(500_000));      // e.g. a lower limit for a basic policy
amount.updateValueAndValidity();
```

## 6. Custom Sync Validators

A validator is a function `(control: AbstractControl) => ValidationErrors | null`. Return `null` when valid; return an object whose keys are error names when invalid.

```ts
// features/claims/new-claim/claim-validators.ts
import { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';

export function notFutureDate(control: AbstractControl<string>): ValidationErrors | null {
  if (!control.value) return null;                       // let 'required' handle empty
  const today = new Date().toISOString().slice(0, 10);   // 'yyyy-MM-dd' compares as a string
  return control.value > today ? { futureDate: { max: today, actual: control.value } } : null;
}

// A factory when the validator needs parameters
export function maxInr(limit: number): ValidatorFn {
  return (c) => (typeof c.value === 'number' && c.value > limit ? { maxInr: { limit } } : null);
}
```

Rules of thumb:

- Return `null` for empty values and leave emptiness to `required`. This keeps validators composable.
- Keep validators pure: no HTTP, no side effects. Anything async goes in an async validator.
- Use a factory (`maxInr(limit)`) when the rule takes parameters.

**Coming from C#:** this is the same idea as a custom `ValidationAttribute` or a FluentValidation rule, written as a plain function.

## 7. Cross-Field Validators on the Group

When a rule involves several controls, put the validator on the **parent group**. The error then appears on `form.errors`, not on a control.

```ts
import { FormArray } from '@angular/forms';

export function documentsForHighAmount(threshold: number): ValidatorFn {
  return (group) => {
    const amount = group.get('amount')?.value as number;
    const docs = group.get('documents') as FormArray;
    return amount > threshold && docs.length === 0
      ? { documentsRequired: { threshold } }
      : null;
  };
}
```

```html
@if (form.errors?.['documentsRequired']; as e) {
  <p class="error">Attach at least one document for claims above {{ e.threshold }}.</p>
}
```

Other common cross-field rules: "end date after start date", "password and confirm match", "approved amount not more than claimed amount". If you want the message beside a specific input, either show the group error there or have the group validator also call `setErrors` on the child (simpler to just show the group error).

## 8. Async Validators (with Debounce)

An async validator returns `Observable<ValidationErrors | null>` (or a Promise). While it runs, the control's status is `PENDING`. Async validators only run **after all sync validators pass**.

Check that the policy exists. The Web API section's list does not include a policy endpoint, so assume `GET /api/policies/{id}` that returns 200 or 404 (add it to the API or adapt to your own).

```ts
import { inject } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { AsyncValidatorFn } from '@angular/forms';
import { catchError, map, of, switchMap, timer } from 'rxjs';
import { environment } from '../../../../environments/environment';

export function policyExistsValidator(): AsyncValidatorFn {
  const http = inject(HttpClient);                     // must be called in an injection context
  return (control) =>
    timer(400).pipe(                                   // debounce: Angular unsubscribes the previous run
      switchMap(() => http.get(`${environment.apiUrl}/api/policies/${control.value}`)),
      map(() => null),
      catchError((err: HttpErrorResponse) =>
        of(err.status === 404 ? { policyNotFound: true } : null)),   // don't block on network errors
    );
}
```

Why `timer(400)` works as a debounce: on every value change Angular **unsubscribes** from the previous async validator observable and calls the function again. Fast typing cancels the pending timer before any HTTP request goes out. A plain `debounceTime` inside the function does not help, because each call gets a fresh observable with one value.

Further ways to reduce calls:

- `updateOn: 'blur'` on that control (used in the New Claim form), so validation runs when the user leaves the field.
- Cache results in a `Map<number, boolean>` inside the factory.

Important: call `inject()` in the factory, which runs in the component's field initializer (an injection context). Calling the factory from `ngOnInit` would throw.

## 9. Displaying Errors

Show errors only after the user has interacted (`touched` or `dirty`), otherwise a fresh form is covered in red.

```html
@let amount = form.controls.amount;
<label>Amount (INR) <input type="number" formControlName="amount" /></label>
@if (amount.invalid && (amount.touched || amount.dirty)) {
  <ul class="error" role="alert">
    @if (amount.hasError('required')) { <li>Amount is required.</li> }
    @if (amount.hasError('min')) { <li>Amount must be more than 0.</li> }
    @if (amount.hasError('max')) { <li>Amount cannot exceed 10,00,000.</li> }
    @if (amount.hasError('server')) { <li>{{ amount.getError('server') }}</li> }
  </ul>
}
```

(`@let` is available from Angular 18.1.)

On submit, mark everything touched so all errors appear at once:

```ts
if (this.form.invalid) { this.form.markAllAsTouched(); return; }
```

To avoid repeating the error list for every field, write a small `app-field-error` component that takes a control (`input.required<AbstractControl>()`) and a message map. Angular also adds CSS classes automatically: `ng-valid`, `ng-invalid`, `ng-pending`, `ng-touched`, `ng-untouched`, `ng-dirty`, `ng-pristine`.

```scss
input.ng-invalid.ng-touched { border-color: #b91c1c; }
```

## 10. `valueChanges`, `statusChanges` and Updating Values

**Observables.** `valueChanges` emits on each change; `statusChanges` emits `'VALID' | 'INVALID' | 'PENDING' | 'DISABLED'`. Both are on every control, group and array.

```ts
import { DestroyRef } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { debounceTime, distinctUntilChanged } from 'rxjs';

constructor() {
  // React to hospital change: clear amount for a non-network hospital, for example
  this.form.controls.hospitalId.valueChanges
    .pipe(distinctUntilChanged(), takeUntilDestroyed())
    .subscribe((id) => this.loadHospitalLimit(id));
}

// Or bridge to signals for the template
amountValue = toSignal(this.form.controls.amount.valueChanges, { initialValue: 0 });
formStatus = toSignal(this.form.statusChanges, { initialValue: this.form.status });
```

Angular 18 added a unified `control.events` observable that emits `ValueChangeEvent`, `StatusChangeEvent`, `TouchedChangeEvent`, `PristineChangeEvent`, `FormSubmittedEvent` and `FormResetEvent`. It is handy when you need touched/pristine changes, which `valueChanges` does not report.

**`setValue` vs `patchValue` vs `reset`**

| Method | Needs every key? | Typical use |
| --- | --- | --- |
| `setValue(v)` | Yes, throws if a key is missing or extra | Replace the whole value from a known complete object |
| `patchValue(v)` | No, updates the keys given | Edit form loaded from `GET /api/claims/{id}` |
| `reset(v?)` | No | Clear after submit; resets touched/dirty too |

```ts
this.form.patchValue({ hospitalId: 2, amount: 45000 });
this.form.controls.amount.setValue(50000, { emitEvent: false });   // don't trigger valueChanges
```

For a `FormArray`, `patchValue` only fills existing entries. To load three documents, first make the array the right length (`documents.clear()` then push three groups), then patch.

**`updateOn`.** Default is `'change'`. `'blur'` updates value and validity when the input loses focus; `'submit'` only on submit. Set it per control (as on `policyId`) or for the whole group: `this.fb.group({...}, { updateOn: 'blur' })`.

**Disable/enable.** `control.disable()` excludes it from `value` and validation; use `getRawValue()` to include it. Prefer `disable()` in code over `[disabled]` on an input bound with `formControlName` (Angular warns about the latter).

## 11. Submitting and Mapping ProblemDetails Errors

The API returns ASP.NET Core `ValidationProblemDetails` for 400 responses:

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "Amount": ["Amount exceeds the policy's remaining sum insured."],
    "ClaimDate": ["Claim date is before the policy start date."]
  }
}
```

Keys are usually PascalCase property names (sometimes camelCase, depending on the API's JSON options). Map them onto controls with `setErrors`, and put anything unmatched on the form.

```ts
submit() {
  if (this.form.invalid || this.form.pending) { this.form.markAllAsTouched(); return; }
  const { documents, ...body } = this.form.getRawValue();   // CreateClaimRequest shape
  this.submitting.set(true);
  this.serverError.set(null);

  this.claims.create(body).subscribe({
    next: (created) => this.router.navigate(['/claims', created.claimId]),
    error: (err: HttpErrorResponse) => {
      this.submitting.set(false);
      if (err.status === 400 && err.error?.errors) this.applyServerErrors(err.error.errors);
      else this.serverError.set(err.error?.title ?? 'Could not save the claim. Try again.');
    },
  });
}

private applyServerErrors(errors: Record<string, string[]>) {
  for (const [key, messages] of Object.entries(errors)) {
    const name = key.charAt(0).toLowerCase() + key.slice(1);   // Amount -> amount
    const control = this.form.get(name);
    if (control) {
      control.setErrors({ ...control.errors, server: messages.join(' ') });
      control.markAsTouched();
    } else {
      this.serverError.set(messages.join(' '));
    }
  }
}
```

Points:

- A server error set with `setErrors` is **cleared on the next value change**, because Angular re-runs the validators. That is usually what you want: once the user edits the amount, the old server message goes.
- Nested keys like `Documents[0].FileName` need a small path conversion (`documents.0.fileName`); `form.get('documents.0.fileName')` accepts dot paths.

**Disabling submit while pending.** The button binding `[disabled]="form.invalid || form.pending || submitting()"` covers three cases: client errors, an async validator still running, and a request in flight (prevents double submits). Alternatively keep the button enabled and call `markAllAsTouched()` on click, which some UX guidelines prefer because a disabled button does not explain itself.

**Leaving with unsaved changes.** Combine `form.dirty` with a `canDeactivate` guard (see "Route Guards & Resolvers").

## 12. Signal Forms (Experimental, v21): the Future Direction

Angular 21 introduced **Signal Forms** in `@angular/forms/signals` as an **experimental** API. The model is a `signal` you own; `form()` builds a tree of field state from it, and a schema function declares validation. The API names have already changed between releases, so treat the code below as a sketch and check angular.dev before using it.

```ts
import { Component, signal } from '@angular/core';
import { form, Field, required, min, max, validate } from '@angular/forms/signals';

@Component({
  selector: 'app-new-claim-signal',
  imports: [Field],
  template: `
    <input type="number" [field]="claimForm.amount" />
    @if (claimForm.amount().touched() && claimForm.amount().invalid()) {
      @for (e of claimForm.amount().errors(); track e.kind) { <small>{{ e.message }}</small> }
    }
    <button [disabled]="claimForm().invalid()">Submit</button>
  `,
})
export class NewClaimSignalComponent {
  claim = signal({ policyId: 0, hospitalId: 0, claimDate: '', amount: 0 });

  claimForm = form(this.claim, (p) => {
    required(p.policyId);
    min(p.amount, 1, { message: 'Amount must be more than 0' });
    max(p.amount, 1_000_000, { message: 'Max 10,00,000' });
    validate(p.claimDate, ({ value }) =>
      value() > new Date().toISOString().slice(0, 10) ? { kind: 'futureDate', message: 'Date is in the future' } : null);
  });
}
```

Ideas to take away (more stable than the exact names):

- The **data is a plain signal**; the form reads and writes it. No separate value copy to keep in sync.
- Each field is callable and returns state signals: `value()`, `valid()`, `errors()`, `touched()`, `dirty()`, `disabled()`.
- Validation is declared in a **schema** that can be reused across forms; async validation and server-error mapping are part of the design (`validateHttp`/`submit` helpers in the v21 preview).
- In v21.0 the binding directive was `Field` with `[field]`; later releases renamed it (for example to `FormField` / `[formField]`). Expect more renames until it is stable.

For production code in 2026, keep using reactive forms; plan to migrate when Signal Forms become stable.

## 13. Reactive vs Template-Driven vs Signal Forms

| | Template-driven | Reactive | Signal Forms (experimental) |
| --- | --- | --- | --- |
| Module/directive | `FormsModule`, `ngModel` | `ReactiveFormsModule`, `formControlName` | `Field` directive (v21) |
| Source of truth | Template (directives create controls) | Control tree in class | A signal holding the model |
| Typing | Weak | Strong (v14+) | Strong, inferred from the signal |
| Validation | Attributes + custom directives | Validator functions | Schema functions |
| Dynamic fields | Awkward | `FormArray`, `addControl` | Arrays in the model |
| Reactivity | Events/`ngModelChange` | Observables | Signals |
| Testing | Needs the template | Test the class without DOM | Test the class without DOM |
| Best for | Login box, simple settings | Most business forms today | New code once stable |

See "Template-Driven Forms" for the first column.

## 14. Practice

**1. Typed control.** Create a `remarks` control that is a non-nullable string with max length 500, and show a character count.

```ts
remarks = this.fb.control('', Validators.maxLength(500));
remarksLength = toSignal(this.remarks.valueChanges.pipe(map((v) => v.length)), { initialValue: 0 });
// template: {{ remarksLength() }}/500  and  @if (remarks.hasError('maxlength')) {...}
```

**2. Policy number pattern.** Add a `policyNo` control that must match `POL-` followed by 4 digits.

```ts
policyNo = this.fb.control('', [Validators.required, Validators.pattern(/^POL-\d{4}$/)]);
// error key: 'pattern'
```

**3. Approved amount rule.** On an approve form with `claimedAmount` (disabled) and `approvedAmount`, add a group validator so approved cannot exceed claimed.

```ts
const notAboveClaimed: ValidatorFn = (g) => {
  const { claimedAmount, approvedAmount } = (g as FormGroup).getRawValue();
  return approvedAmount > claimedAmount ? { aboveClaimed: true } : null;
};
form = this.fb.group({
  claimedAmount: this.fb.control({ value: 120000, disabled: true }),
  approvedAmount: this.fb.control(0, [Validators.required, Validators.min(1)]),
}, { validators: notAboveClaimed });
```

Note `getRawValue()`: `g.value` would omit the disabled `claimedAmount`.

**4. Edit form.** Load claim 1002 and fill the form, including its documents (assume the details DTO returns a `documents` array).

```ts
this.claims.getById(1002).subscribe((c) => {
  this.documents.clear();
  c.documents.forEach(() => this.addDocument());   // make the array the right length
  this.form.patchValue(c);                          // then patch
});
```

**5. Server error mapping.** The API returns `errors: { "HospitalId": ["Hospital is not in network."] }`. What shows, and when does it disappear? Answer: `applyServerErrors` sets `{ server: 'Hospital is not in network.' }` on `hospitalId` and marks it touched, so the message shows under the select; it disappears as soon as the user picks another hospital, because validators re-run on change.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Reactive forms keep the model in the class: `FormGroup` / `FormControl` / `FormArray`, bound with `[formGroup]`, `formControlName`, `formArrayName`.
- Forms are strictly typed since v14; use `NonNullableFormBuilder` so `reset()` returns to initial values instead of `null`.
- `value` omits disabled controls; `getRawValue()` includes them.
- Validators return `null` (valid) or an errors object; leave empty values to `required`.
- Cross-field rules go on the group; errors appear on `form.errors`.
- Async validators run after sync ones pass, set `PENDING`, and can be debounced with `timer()` because Angular unsubscribes the previous run.
- Show errors after `touched`/`dirty`; call `markAllAsTouched()` on a failed submit.
- Map ProblemDetails `errors` onto controls with `setErrors`; they clear on the next edit.
- Disable submit while `invalid`, `pending` or a request is in flight.
- Signal Forms (v21) are experimental; use reactive forms for production code now.

**Cheat sheet**

```ts
import { NonNullableFormBuilder, Validators, ReactiveFormsModule, ValidatorFn, AsyncValidatorFn } from '@angular/forms';

fb = inject(NonNullableFormBuilder);
form = this.fb.group({
  policyId: this.fb.control(0, { validators: [Validators.required, Validators.min(1)], asyncValidators: [policyExistsValidator()], updateOn: 'blur' }),
  amount: [0, [Validators.required, Validators.min(1), Validators.max(1_000_000)]],
  documents: this.fb.array([this.fb.group({ docType: 'Bill', fileName: '' })]),
}, { validators: [documentsForHighAmount(50_000)] });

const notFutureDate: ValidatorFn = (c) => c.value && c.value > today() ? { futureDate: true } : null;
const asyncV: AsyncValidatorFn = (c) => timer(400).pipe(switchMap(() => api.check(c.value)), map(ok => ok ? null : { notFound: true }));

form.controls.amount.hasError('max');   form.errors?.['documentsRequired'];
form.patchValue({ amount: 5000 });      form.setValue(full);     form.reset();
form.getRawValue();                     form.markAllAsTouched(); form.pending;
control.setErrors({ server: 'msg' });   control.valueChanges.pipe(takeUntilDestroyed());
documents.push(group); documents.removeAt(i); documents.clear();
// <form [formGroup]="form" (ngSubmit)="submit()"> <input formControlName="amount"> <div formArrayName="documents"><div [formGroupName]="i">
```

**Checklist**

- [ ] Build the New Claim form with `NonNullableFormBuilder` and typed controls
- [ ] Load hospitals into a `<select>` with `[ngValue]`
- [ ] Write `notFutureDate` and a cross-field group validator
- [ ] Add an async policy check with `timer` debounce and `updateOn: 'blur'`
- [ ] Add/remove documents with a `FormArray`
- [ ] Show errors only after touch; `markAllAsTouched()` on submit
- [ ] Submit with `getRawValue()` and map ProblemDetails `errors` with `setErrors`
- [ ] Disable submit while invalid, pending or saving
- [ ] Explain `setValue` vs `patchValue`
- [ ] Read the current Signal Forms docs and note what changed

**Interview questions (short answers)**

1. **Reactive vs template-driven forms?** Reactive forms build the control tree in the class and are explicit, typed and easy to test; template-driven forms create controls from `ngModel` directives in the template.
2. **What does `FormBuilder` do?** It is a shorthand factory for `FormControl`, `FormGroup` and `FormArray`; it adds no behaviour.
3. **What are typed forms?** Since v14 controls carry a value type inferred from the initial value, so wrong assignments fail at compile time.
4. **Why is a control's type `T | null`?** Because `reset()` sets it to `null` unless the control is `nonNullable`.
5. **`value` vs `getRawValue()`?** `value` excludes disabled controls; `getRawValue()` includes them.
6. **How do you write a custom validator?** A function taking an `AbstractControl` and returning `null` or a `ValidationErrors` object; a factory if it needs parameters.
7. **Where do cross-field validators go?** On the parent `FormGroup`; the error is on the group's `errors`.
8. **When do async validators run?** After all sync validators pass; status is `PENDING` until they finish.
9. **How do you debounce an async validator?** Return `timer(ms).pipe(switchMap(...))`; Angular unsubscribes the previous observable on each change, cancelling the timer.
10. **`setValue` vs `patchValue`?** `setValue` requires the full shape and throws otherwise; `patchValue` updates only provided keys.
11. **What does `updateOn: 'blur'` do?** Updates value and runs validation when the control loses focus instead of on every keystroke.
12. **How do you show API validation errors on fields?** Map ProblemDetails `errors` keys to control names and call `control.setErrors({ server: msg })`.
13. **What is a `FormArray` for?** A variable-length list of controls, such as documents or line items.
14. **How do you avoid memory leaks with `valueChanges`?** Use `takeUntilDestroyed()`, `toSignal`, or the `async` pipe.
15. **What are Signal Forms?** An experimental v21 forms API where a signal holds the model and `form()` derives signal-based field state and schema validation.
