# Template-Driven Forms

Template-driven forms build the form model from directives in the template (`ngModel`, `ngForm`), with validation declared as HTML attributes. This page builds the Claims Portal's login form and a claim note form, shows how to display errors from control state, submit and reset, write a custom validator directive, and when to switch to reactive forms.

## 1. Two Form Approaches in Angular

Angular has two classic form APIs (plus experimental Signal Forms in v21, covered on Reactive Forms).

| | Template-driven (`FormsModule`) | Reactive (`ReactiveFormsModule`) |
| --- | --- | --- |
| Where the model is defined | Implicitly, by directives in the template | Explicitly, in TypeScript (`FormGroup`, `FormControl`) |
| Data binding | Two-way `[(ngModel)]` to component properties/signals | Controls own the values; read via `form.value` |
| Validation | Attributes (`required`, `minlength`) and validator directives | Validator functions in code |
| Model creation | Asynchronous (after the view renders) | Synchronous |
| Best for | Small, simple forms | Complex, dynamic or heavily tested forms |

Both are built on the same base classes (`FormControl`, `FormGroup`, `AbstractControl`). Template-driven forms just create them for you behind the directives.

**Angular vs React:** template-driven forms feel like controlled inputs in React (`value` + `onChange`) with validation built in. Reactive forms resemble React Hook Form with a schema.

**Coming from C#:** template-driven forms are close to Razor Pages/MVC forms where `asp-for` binds an input to a model property and data annotations (`[Required]`) drive validation, except validation attributes live on the input instead of the model.

## 2. `FormsModule`, `ngModel` and `name`

Import `FormsModule` in the standalone component. It activates `NgForm` on every `<form>` automatically and provides `NgModel`.

```ts
// src/app/core/login.component.ts
import { Component, inject, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { AuthService } from './auth.service';

interface LoginModel { userName: string; password: string; rememberMe: boolean; }

@Component({
  selector: 'app-login',
  imports: [FormsModule],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  model: LoginModel = { userName: '', password: '', rememberMe: false };
  readonly submitting = signal(false);
  readonly serverError = signal<string | null>(null);

  onSubmit(form: NgForm) { /* section 6 */ }
}
```

```html
<!-- login.component.html (first version) -->
<form>
  <label for="userName">User name</label>
  <input id="userName" name="userName" [(ngModel)]="model.userName" />

  <label for="password">Password</label>
  <input id="password" name="password" type="password" [(ngModel)]="model.password" />

  <label><input type="checkbox" name="rememberMe" [(ngModel)]="model.rememberMe" /> Remember me</label>
</form>
```

- `[(ngModel)]` is two-way binding: `[ngModel]` (value in) + `(ngModelChange)` (value out).
- **`name` is required** on every `ngModel` inside a `<form>`. It becomes the control's key in the form (`form.value.userName`). Without it Angular throws an error.
- For a control outside the form model (e.g. a filter box inside a form), use `[ngModelOptions]="{ standalone: true }"`.
- `[ngModelOptions]="{ updateOn: 'blur' }"` updates the model and runs validation on blur instead of every keystroke.

**`ngModel` with signals.** `[(ngModel)]` can bind to a writable signal in recent versions (v17.2+ supports two-way binding to signals; hedge on your version):

```ts
readonly note = signal('');
// template: <textarea name="note" [(ngModel)]="note"></textarea>   (note: no parentheses)
```

## 3. `NgForm` and Template Reference Variables

Each `<form>` gets an `NgForm` directive that tracks the whole form's value and validity. Export it to a template variable with `#form="ngForm"`. Similarly, `#userName="ngModel"` exports a single control.

```html
<form #loginForm="ngForm" (ngSubmit)="onSubmit(loginForm)" novalidate>
  <input name="userName" [(ngModel)]="model.userName" #userName="ngModel" required />

  <p>Form valid: {{ loginForm.valid }} | value: {{ loginForm.value | json }}</p>
  <p>User name touched: {{ userName.touched }} | errors: {{ userName.errors | json }}</p>

  <button type="submit" [disabled]="loginForm.invalid || submitting()">Sign in</button>
</form>
```

| Expression | Meaning |
| --- | --- |
| `#f="ngForm"` | `f` is the `NgForm` (`f.value`, `f.valid`, `f.form` = underlying `FormGroup`) |
| `#c="ngModel"` | `c` is the `NgModel` for one input (`c.errors`, `c.touched`) |
| `#el` (no value) | `el` is the raw DOM element, **not** the form control (common mistake) |
| `(ngSubmit)` | Fires on submit; prevents the browser's full-page post |
| `novalidate` | Disables browser validation bubbles so Angular's messages are used (Angular adds it by default; `ngNativeValidate` opts back in) |

Group related controls into a nested object with `ngModelGroup`:

```html
<div ngModelGroup="address" #address="ngModelGroup">
  <input name="city" [(ngModel)]="model.city" />
  <input name="pin" [(ngModel)]="model.pin" />
</div>
<!-- form.value = { ..., address: { city, pin } } -->
```

## 4. Built-in Validators as Attributes

| Attribute | Error key | Notes |
| --- | --- | --- |
| `required` | `required` | On a checkbox, `required` means it must be ticked (see below) |
| `minlength="3"` | `minlength` (`{ requiredLength, actualLength }`) | Empty value passes (combine with `required`) |
| `maxlength="500"` | `maxlength` | |
| `pattern="POL-\d{4}"` | `pattern` (`{ requiredPattern, actualValue }`) | Anchored automatically when given as a string |
| `email` | `email` | Loose check; server must validate too |
| `min="1"` / `max="500000"` | `min` / `max` (`{ min, actual }`) | On `type="number"` inputs; built-in directives exist from Angular 12 (hedge: check your version; older apps needed a custom directive) |
| `[required]="isOfficer()"` | `required` | Bind to make a validator conditional |

**Checkbox that must be ticked:** put `required` on the checkbox. Angular applies `CheckboxRequiredValidator` (the template-driven equivalent of `Validators.requiredTrue`), which treats `false` as missing.

```html
<label><input type="checkbox" name="declaration" [(ngModel)]="model.declaration" required />
  I confirm the details are correct</label>
```

Validators produce a `ValidationErrors` object (`{ required: true }`, `{ minlength: { requiredLength: 3, actualLength: 1 } }`) on the control, or `null` when valid.

## 5. Showing Errors with Control State and CSS Classes

Each control tracks three pairs of state. Show errors only after the user has interacted, or after a submit attempt.

| State | Opposite | Becomes true when | CSS class added |
| --- | --- | --- | --- |
| `touched` | `untouched` | The control loses focus (blur) | `ng-touched` / `ng-untouched` |
| `dirty` | `pristine` | The user changes the value | `ng-dirty` / `ng-pristine` |
| `valid` | `invalid` | All validators pass | `ng-valid` / `ng-invalid` |
| `pending` | | An async validator is running | `ng-pending` |

The form itself also has `submitted` (on `NgForm`) and the same classes on the `<form>`.

```html
<!-- login.component.html (final) -->
<form #loginForm="ngForm" (ngSubmit)="onSubmit(loginForm)" class="login-form">
  <h1>Claims Portal sign in</h1>

  <div class="field">
    <label for="userName">User name</label>
    <input id="userName" name="userName" [(ngModel)]="model.userName" #userName="ngModel"
           required minlength="3" autocomplete="username"
           [attr.aria-invalid]="userName.invalid && (userName.touched || loginForm.submitted)"
           aria-describedby="userName-error" />
    @if (userName.invalid && (userName.touched || loginForm.submitted)) {
      <small id="userName-error" class="error">
        @if (userName.hasError('required')) { User name is required. }
        @if (userName.hasError('minlength')) {
          At least {{ userName.getError('minlength').requiredLength }} characters.
        }
      </small>
    }
  </div>

  <div class="field">
    <label for="password">Password</label>
    <input id="password" name="password" type="password" [(ngModel)]="model.password" #password="ngModel"
           required autocomplete="current-password" />
    @if (password.invalid && (password.touched || loginForm.submitted)) {
      <small class="error">Password is required.</small>
    }
  </div>

  <label><input type="checkbox" name="rememberMe" [(ngModel)]="model.rememberMe" /> Remember me</label>

  @if (serverError()) { <p class="error" role="alert">{{ serverError() }}</p> }

  <button type="submit" [disabled]="submitting()">{{ submitting() ? 'Signing in...' : 'Sign in' }}</button>
</form>
```

```scss
// login.component.scss: style from Angular's state classes
input.ng-invalid.ng-touched,
form.ng-submitted input.ng-invalid {
  border-color: #b91c1c;
  background: #fef2f2;
}
input.ng-valid.ng-dirty { border-color: #15803d; }
.error { color: #b91c1c; font-size: 0.85rem; }
```

**Disable the submit button or not?** Disabling it while invalid gives no feedback about *why*. A friendlier pattern is to keep it enabled, show all errors on submit (`loginForm.submitted`), and disable it only while submitting.

## 6. Submitting and Resetting

```ts
// login.component.ts
onSubmit(form: NgForm) {
  if (form.invalid) {
    form.control.markAllAsTouched();             // reveal every error message
    return;
  }
  this.submitting.set(true);
  this.serverError.set(null);

  this.auth.login(this.model.userName, this.model.password).subscribe({
    next: () => {
      const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
      this.router.navigateByUrl(returnUrl?.startsWith('/') && !returnUrl.startsWith('//') ? returnUrl : '/');
    },
    error: () => {
      this.serverError.set('Invalid user name or password.');
      this.submitting.set(false);
      form.resetForm({ userName: this.model.userName, password: '', rememberMe: this.model.rememberMe });
    },
  });
}
```

| Method | Effect |
| --- | --- |
| `form.resetForm(value?)` | Resets values (optionally to `value`), clears `touched`/`dirty` **and** `submitted` |
| `form.reset(value?)` | Same, but does not clear `submitted` |
| `form.control.markAllAsTouched()` | Show all errors |
| `form.setValue({...})` | Set every control (must match the shape exactly) |
| `form.form.patchValue({...})` | Set some controls |

Read values either from your bound model (`this.model`) or from `form.value`. They match, except `form.value` excludes disabled controls.

Timing caveat: template-driven controls are created **asynchronously** after the view renders. Calling `form.setValue()` in `ngOnInit` fails because the controls do not exist yet; set the bound model properties instead.

## 7. A Claim Note Form

Claims officers add notes to a claim on the details page. The form has a required category, a note with length limits, and an optional follow-up date.

```ts
// src/app/features/claims/claim-details/claim-note-form.component.ts
import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { ClaimsService } from '../claims.service';

export interface ClaimNote { category: 'Query' | 'Document' | 'Decision'; text: string; followUpOn: string | null; }

@Component({
  selector: 'app-claim-note-form',
  imports: [FormsModule],
  template: `
    <form #noteForm="ngForm" (ngSubmit)="save(noteForm)">
      <fieldset>
        <legend>Add note to claim {{ claimId() }}</legend>

        <label for="category">Category</label>
        <select id="category" name="category" [(ngModel)]="note.category" #category="ngModel" required>
          <option [ngValue]="null" disabled>Choose...</option>
          @for (c of categories; track c) { <option [ngValue]="c">{{ c }}</option> }
        </select>
        @if (category.invalid && (category.touched || noteForm.submitted)) {
          <small class="error">Choose a category.</small>
        }

        <label for="text">Note</label>
        <textarea id="text" name="text" rows="4" [(ngModel)]="note.text" #text="ngModel"
                  required minlength="10" maxlength="500"></textarea>
        <small>{{ note.text.length }}/500</small>
        @if (text.invalid && (text.touched || noteForm.submitted)) {
          <small class="error">
            @if (text.hasError('required')) { Note is required. }
            @else if (text.hasError('minlength')) { Write at least 10 characters. }
          </small>
        }

        <label for="followUpOn">Follow up on (optional)</label>
        <input id="followUpOn" name="followUpOn" type="date" [(ngModel)]="note.followUpOn" />

        <button type="submit" [disabled]="saving()">Add note</button>
        <button type="button" (click)="noteForm.resetForm(emptyNote())">Clear</button>
      </fieldset>
    </form>
  `,
})
export class ClaimNoteFormComponent {
  readonly claimId = input.required<number>();
  readonly added = output<ClaimNote>();
  readonly saving = signal(false);
  readonly categories = ['Query', 'Document', 'Decision'] as const;

  note = this.emptyNote();

  emptyNote() {
    return { category: null as ClaimNote['category'] | null, text: '', followUpOn: null as string | null };
  }

  save(form: NgForm) {
    if (form.invalid) { form.control.markAllAsTouched(); return; }
    const value = { ...this.note } as ClaimNote;
    this.added.emit(value);                     // parent calls the API (or call a service here)
    form.resetForm(this.emptyNote());
  }
}
```

- `[ngValue]` keeps the real value type (objects, `null`); `[value]` always produces strings.
- `<fieldset [disabled]="saving()">` is a quick way to disable every control during a save.
- `type="date"` binds an ISO `yyyy-MM-dd` string, which matches the API's `claimDate` format.

## 8. Custom Validator Directives

Template-driven forms find validators through the `NG_VALIDATORS` multi-provider. A custom validator is a directive that implements `Validator` and registers itself there.

**Policy number format** (`POL-` followed by 4 digits), with a reusable validator function:

```ts
// src/app/shared/validators/policy-no.validator.ts
import { Directive } from '@angular/core';
import { AbstractControl, NG_VALIDATORS, ValidationErrors, Validator, ValidatorFn } from '@angular/forms';

export const policyNoValidator: ValidatorFn = (control: AbstractControl): ValidationErrors | null => {
  const value = (control.value ?? '') as string;
  if (!value) return null;                                  // let `required` handle empty
  return /^POL-\d{4}$/.test(value) ? null : { policyNo: { actual: value } };
};

@Directive({
  selector: '[appPolicyNo][ngModel]',
  providers: [{ provide: NG_VALIDATORS, useExisting: PolicyNoValidatorDirective, multi: true }],
})
export class PolicyNoValidatorDirective implements Validator {
  validate(control: AbstractControl): ValidationErrors | null {
    return policyNoValidator(control);
  }
}
```

```html
<input name="policyNo" [(ngModel)]="model.policyNo" #policyNo="ngModel" required appPolicyNo />
@if (policyNo.hasError('policyNo')) { <small class="error">Use the format POL-1234.</small> }
```

**Parameterised validator: amount not above a limit** (e.g. approved amount cannot exceed the claimed amount):

```ts
@Directive({
  selector: '[appMaxAmount][ngModel]',
  providers: [{ provide: NG_VALIDATORS, useExisting: MaxAmountDirective, multi: true }],
})
export class MaxAmountDirective implements Validator {
  readonly appMaxAmount = input.required<number>();
  private onChange?: () => void;

  constructor() {
    // re-validate when the limit changes
    effect(() => { this.appMaxAmount(); this.onChange?.(); });
  }

  validate(c: AbstractControl): ValidationErrors | null {
    const v = Number(c.value);
    return c.value != null && v > this.appMaxAmount() ? { maxAmount: { max: this.appMaxAmount(), actual: v } } : null;
  }
  registerOnValidatorChange(fn: () => void) { this.onChange = fn; }
}
```

```html
<input type="number" name="approvedAmount" [(ngModel)]="approvedAmount" #amt="ngModel"
       required min="1" [appMaxAmount]="claim().amount" />
@if (amt.hasError('maxAmount')) {
  <small class="error">Cannot exceed {{ amt.getError('maxAmount').max | currency: 'INR' : 'symbol' : '1.0-0' : 'en-IN' }}.</small>
}
```

**Async validators** (e.g. "policy exists" calling the API) register with `NG_ASYNC_VALIDATORS` and return `Observable<ValidationErrors | null>`; the control is `pending` meanwhile. Debounce manually; template-driven async validators run on every change unless `updateOn: 'blur'`.

**Cross-field validation** (e.g. follow-up date after claim date) goes on the form or an `ngModelGroup` with a directive on that element; it is awkward in template-driven forms and a common reason to switch to reactive forms.

## 9. Limitations vs Reactive Forms

| Need | Template-driven | Reactive |
| --- | --- | --- |
| Simple fields with standard validation | Easy | Easy |
| Strong typing of the form value | Weak (whatever your model type says) | Typed `FormGroup<{...}>` (v14+) |
| Dynamic fields (add/remove rows, `FormArray`) | Awkward | Built in |
| Cross-field validation | Needs a directive on a group | A validator function on the group |
| Reacting to value changes (`valueChanges` + RxJS) | Possible via `ngModelChange` / `form.valueChanges`, timing tricky | First-class |
| Setting values in `ngOnInit` | Controls not ready yet (async creation) | Synchronous |
| Unit testing logic without the DOM | Hard: logic lives in template | Easy: test the `FormGroup` |
| Custom validators | Need a directive per validator | Plain functions |
| Readability for tiny forms | Very high | More boilerplate |

## 10. When Template-Driven Forms Are Enough

Use template-driven forms when:

- The form is small (login, a note, a search box, a settings toggle).
- Validation is attribute-level (`required`, length, pattern, min/max).
- The shape is fixed and you do not need to react to value streams.
- You are binding straight to an existing model or signal.

Switch to **reactive forms** (see Reactive Forms) for the New Claim form: it has dependent dropdowns (policy → hospitals), cross-field rules (claim date within policy period), dynamic document rows and needs thorough unit tests. Do not mix `ngModel` and `formControlName` on the same control; mixing them is deprecated and confusing.

## 11. Practice

**1. Add a required `email` field to a profile form that shows "Enter a valid email" only after blur.**

```html
<input name="email" type="email" [(ngModel)]="model.email" #email="ngModel" required email />
@if (email.touched && email.hasError('email')) { <small class="error">Enter a valid email.</small> }
```

**2. Validate a hospital-reported amount between 1 and 500000 in a template-driven form.**

```html
<input type="number" name="amount" [(ngModel)]="model.amount" #amount="ngModel" required min="1" max="500000" />
@if (amount.hasError('max')) { <small>Maximum is 5,00,000.</small> }
```

**3. Show all errors when the user clicks submit on an untouched form.**

In the submit handler: `if (form.invalid) { form.control.markAllAsTouched(); return; }`, or use `form.submitted` in the error conditions.

**4. Write a `noWhitespace` validator directive that rejects notes made only of spaces.**

```ts
@Directive({ selector: '[appNoWhitespace][ngModel]',
  providers: [{ provide: NG_VALIDATORS, useExisting: NoWhitespaceDirective, multi: true }] })
export class NoWhitespaceDirective implements Validator {
  validate(c: AbstractControl) { return c.value && !String(c.value).trim() ? { whitespace: true } : null; }
}
```

**5. Why does `this.form.setValue({...})` in `ngOnInit` throw "There are no form controls registered"?** Template-driven controls are registered asynchronously after the view renders; set the bound model properties instead, or use reactive forms.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Import `FormsModule`; every `<form>` gets `NgForm` automatically; inputs use `[(ngModel)]` plus a unique `name`.
- Export state with `#f="ngForm"` and `#c="ngModel"`; a bare `#c` is just the DOM element.
- Validators are attributes: `required`, `minlength`, `maxlength`, `pattern`, `email`, `min`/`max` (number inputs, recent versions).
- Show errors when `invalid && (touched || form.submitted)`; use `hasError` / `getError`.
- Angular adds `ng-valid`/`ng-invalid`, `ng-touched`/`ng-untouched`, `ng-dirty`/`ng-pristine` classes for styling.
- Submit with `(ngSubmit)`; `markAllAsTouched()` to reveal errors; `resetForm()` clears state including `submitted`.
- Controls are created asynchronously; do not call `setValue` in `ngOnInit`.
- Custom validators are directives registered with `NG_VALIDATORS` (`multi: true`).
- Prefer reactive forms for dynamic, cross-field or heavily tested forms.

**Cheat sheet**

```ts
@Component({
  imports: [FormsModule],
  template: `
    <form #f="ngForm" (ngSubmit)="save(f)">
      <input name="userName" [(ngModel)]="model.userName" #u="ngModel" required minlength="3" />
      @if (u.invalid && (u.touched || f.submitted)) {
        @if (u.hasError('required')) { Required. }
        @if (u.hasError('minlength')) { Min {{ u.getError('minlength').requiredLength }}. }
      }
      <input type="number" name="amount" [(ngModel)]="model.amount" min="1" max="500000" />
      <input name="policyNo" [(ngModel)]="model.policyNo" pattern="POL-\\d{4}" appPolicyNo />
      <select name="category" [(ngModel)]="model.category" required>
        @for (c of cats; track c) { <option [ngValue]="c">{{ c }}</option> }
      </select>
      <button type="submit">Save</button>
    </form>`,
})
export class Example {
  save(f: NgForm) {
    if (f.invalid) { f.control.markAllAsTouched(); return; }
    console.log(f.value);
    f.resetForm();
  }
}

// custom validator directive
@Directive({ selector: '[appPolicyNo][ngModel]',
  providers: [{ provide: NG_VALIDATORS, useExisting: PolicyNoValidatorDirective, multi: true }] })
export class PolicyNoValidatorDirective implements Validator {
  validate(c: AbstractControl) { return !c.value || /^POL-\d{4}$/.test(c.value) ? null : { policyNo: true }; }
}
```

**Checklist**

- [ ] Import `FormsModule` and bind inputs with `[(ngModel)]` and `name`
- [ ] Export `ngForm` and `ngModel` to template variables
- [ ] Add `required`, `minlength`, `pattern` and `min`/`max` validators
- [ ] Show error messages after touch or submit, using `hasError`
- [ ] Style invalid controls with `ng-invalid.ng-touched`
- [ ] Submit with `(ngSubmit)`, handle server errors, and reset with `resetForm`
- [ ] Build the claim note form with `[ngValue]` options
- [ ] Write a custom validator directive with `NG_VALIDATORS`
- [ ] Explain when to switch to reactive forms

**Interview questions (short answers)**

1. **What is a template-driven form?** A form whose model is created by directives (`ngModel`, `ngForm`) in the template, with attribute validators.
2. **What module do you need?** `FormsModule`, imported in the standalone component.
3. **Why is `name` required with `ngModel` in a form?** It is the key under which the control is registered in the parent `NgForm`.
4. **What does `[(ngModel)]` expand to?** `[ngModel]="x" (ngModelChange)="x = $event"`.
5. **What does `#f="ngForm"` give you?** A reference to the `NgForm` directive with `value`, `valid`, `submitted` and `form`.
6. **`touched` vs `dirty`?** `touched` after blur; `dirty` after the value changes.
7. **Which CSS classes does Angular add?** `ng-valid`/`ng-invalid`, `ng-touched`/`ng-untouched`, `ng-dirty`/`ng-pristine`, `ng-pending`, and `ng-submitted` on the form.
8. **How do you show all errors on submit?** `form.control.markAllAsTouched()` or check `form.submitted`.
9. **`reset` vs `resetForm`?** `resetForm` also resets the `submitted` flag.
10. **How do you write a custom validator for template-driven forms?** A directive implementing `Validator`, provided with `NG_VALIDATORS` and `multi: true`.
11. **Why can't you `setValue` in `ngOnInit`?** Controls are registered asynchronously after the template renders.
12. **`[value]` vs `[ngValue]` on options?** `[value]` binds strings; `[ngValue]` binds any type, including objects and `null`.
13. **Limitations of template-driven forms?** Weak typing, awkward dynamic fields and cross-field validation, harder unit testing.
14. **When are they enough?** Small, fixed-shape forms with attribute-level validation, like login or a note.
15. **Is client-side validation enough?** No; it is UX. The API must validate again (ProblemDetails 400 on failure).
