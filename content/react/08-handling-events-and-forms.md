# Handling Events & Forms

Responding to clicks, key presses and form input in React with TypeScript: event handlers, synthetic events, controlled and uncontrolled inputs, form submission, manual validation and accessible labels, ending with a complete `NewClaimForm` for the Claims Portal.

## 1. Event Handlers

You attach handlers with camelCase props (`onClick`, `onChange`, `onSubmit`, `onKeyDown`) and pass a **function**, not a string and not a call.

```tsx
export function ApproveButton() {
  function handleClick() {
    alert('Claim approved');
  }

  return (
    <>
      <button onClick={handleClick}>Approve</button>              {/* pass the function */}
      <button onClick={() => alert('Rejected')}>Reject</button>   {/* inline arrow */}
      {/* <button onClick={handleClick()}>  WRONG: calls it during render */}
    </>
  );
}
```

**Conventions**

- Name handlers `handleXxx` inside the component (`handleSubmit`, `handleStatusChange`).
- Name handler **props** `onXxx` (`onApprove`, `onFilterChange`), mirroring built-in events.
- Handlers are where side effects belong (calling an API, navigating, setting state). Rendering must stay pure.

```tsx
interface ClaimRowProps {
  claim: Claim;
  onApprove: (claimId: number) => void;
}

function ClaimRow({ claim, onApprove }: ClaimRowProps) {
  return (
    <tr>
      <td>{claim.patientName}</td>
      <td><button onClick={() => onApprove(claim.claimId)}>Approve</button></td>
    </tr>
  );
}
```

**C# comparison:** an `onApprove` prop is like exposing an `event Action<int> Approved` or passing a delegate into a constructor. The parent decides what happens; the child only raises it.

## 2. Synthetic Events

React wraps the browser's native event in a **SyntheticEvent** with the same interface (`target`, `currentTarget`, `preventDefault()`, `stopPropagation()`, `key`, `clientX`) that behaves consistently across browsers. The native event is still available as `e.nativeEvent`.

Points to know:

- Since React 17, React attaches its listeners to the **root container** (not `document`), which makes multiple React roots and micro-frontends safer.
- Event pooling was removed in React 17, so you can read `e.target` inside `setTimeout` or async code without calling `e.persist()`.
- `onChange` in React fires on **every keystroke** (like the native `input` event), not on blur like the native `change` event.
- Most events bubble in React, including `onFocus`/`onBlur` (React maps them to `focusin`/`focusout`). Capture-phase versions exist: `onClickCapture`.
- `onScroll` does not bubble in React 17+.

## 3. Passing Arguments to Handlers

Wrap the call in an arrow function, or create a handler factory.

```tsx
{claims.map(c => (
  <li key={c.claimId}>
    {c.patientName}
    <button onClick={() => handleApprove(c.claimId)}>Approve</button>
    <button onClick={e => handleReject(e, c.claimId)}>Reject</button>
  </li>
))}

function handleApprove(claimId: number) { /* ... */ }
function handleReject(e: React.MouseEvent<HTMLButtonElement>, claimId: number) { /* ... */ }
```

A `data-*` attribute avoids creating a closure per row (rarely needed for performance, but useful to know):

```tsx
<button data-id={c.claimId} onClick={handleApproveClick}>Approve</button>

function handleApproveClick(e: React.MouseEvent<HTMLButtonElement>) {
  const claimId = Number(e.currentTarget.dataset.id);
}
```

## 4. preventDefault and stopPropagation

| Method | What it stops | Typical use |
| --- | --- | --- |
| `e.preventDefault()` | The browser's default action | Form submit reloading the page; link navigation; checkbox toggle |
| `e.stopPropagation()` | The event bubbling to parent handlers | A Delete button inside a clickable table row |

```tsx
<tr onClick={() => navigate(`/claims/${c.claimId}`)} className="clickable">
  <td>{c.patientName}</td>
  <td>
    <button
      onClick={e => {
        e.stopPropagation();          // don't also open the claim
        onDelete(c.claimId);
      }}
    >
      Delete
    </button>
  </td>
</tr>

<form onSubmit={e => { e.preventDefault(); save(); }}>...</form>
```

Return `false` from a handler does **not** prevent default in React (it did in old jQuery/inline HTML handlers). Call `preventDefault()` explicitly.

## 5. Typing Events

React exports event types parameterised by the element type.

| Event | Type | Element example |
| --- | --- | --- |
| click | `React.MouseEvent<HTMLButtonElement>` | `<button>` |
| change (input) | `React.ChangeEvent<HTMLInputElement>` | `<input>` |
| change (select) | `React.ChangeEvent<HTMLSelectElement>` | `<select>` |
| change (textarea) | `React.ChangeEvent<HTMLTextAreaElement>` | `<textarea>` |
| submit | `React.FormEvent<HTMLFormElement>` | `<form>` |
| key | `React.KeyboardEvent<HTMLInputElement>` | `<input>` |
| focus/blur | `React.FocusEvent<HTMLInputElement>` | `<input>` |

```tsx
import type { ChangeEvent, FormEvent, KeyboardEvent } from 'react';

function handleSearchChange(e: ChangeEvent<HTMLInputElement>) {
  setSearch(e.target.value);
}

function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
  if (e.key === 'Escape') setSearch('');
}

function handleSubmit(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
}
```

**Tips**

- Inline handlers need no annotation: `onChange={e => setSearch(e.target.value)}` infers the type from the JSX attribute.
- For props, use the handler types: `onChange?: React.ChangeEventHandler<HTMLInputElement>` or `React.MouseEventHandler<HTMLButtonElement>`.
- `e.target` vs `e.currentTarget`: `currentTarget` is the element the handler is attached to (typed correctly); `target` is where the event started (may be a child, typed as `EventTarget`).
- Hover the attribute in your editor to see the exact type to copy.

## 6. Controlled Inputs

A **controlled** input gets its `value` from state and reports changes with `onChange`. React state is the single source of truth, so you can validate, transform or reset at any time.

```tsx
const [patientName, setPatientName] = useState('');

<input value={patientName} onChange={e => setPatientName(e.target.value)} />
```

If you set `value` without `onChange`, the input is read-only and React warns. Use `defaultValue` for an uncontrolled input or `readOnly` for an intentionally fixed one.

**Every input type for a "New Claim" form**

One state object with a generic change handler keeps forms short. Each input has a `name` matching a key.

```tsx
interface NewClaimValues {
  policyNo: string;         // text
  hospitalId: string;       // select (values are strings in the DOM)
  claimDate: string;        // date, 'YYYY-MM-DD'
  amount: string;           // number input: keep as string while editing
  claimType: 'Cashless' | 'Reimbursement';  // radio
  isEmergency: boolean;     // checkbox
  notes: string;            // textarea
}

const initialValues: NewClaimValues = {
  policyNo: '', hospitalId: '', claimDate: '', amount: '',
  claimType: 'Cashless', isEmergency: false, notes: '',
};

const [values, setValues] = useState<NewClaimValues>(initialValues);

function handleChange(
  e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
) {
  const { name, value, type } = e.target;
  const next = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
  setValues(prev => ({ ...prev, [name]: next }));
}
```

```tsx
{/* text */}
<input name="policyNo" value={values.policyNo} onChange={handleChange} />

{/* number: value is always a string in the DOM */}
<input name="amount" type="number" min={1} step="1" inputMode="numeric"
       value={values.amount} onChange={handleChange} />

{/* select */}
<select name="hospitalId" value={values.hospitalId} onChange={handleChange}>
  <option value="">Select a hospital</option>
  <option value="1">City Care</option>
  <option value="2">Lifeline</option>
  <option value="3">Apollo Plus</option>
</select>

{/* checkbox: use checked, not value */}
<input name="isEmergency" type="checkbox" checked={values.isEmergency} onChange={handleChange} />

{/* radio group: same name, checked compares with state */}
{(['Cashless', 'Reimbursement'] as const).map(t => (
  <label key={t}>
    <input type="radio" name="claimType" value={t}
           checked={values.claimType === t} onChange={handleChange} />
    {t}
  </label>
))}

{/* textarea: value prop, not children */}
<textarea name="notes" rows={3} value={values.notes} onChange={handleChange} />

{/* date: value is 'YYYY-MM-DD' (matches the API's claimDate format) */}
<input name="claimDate" type="date" max={new Date().toISOString().slice(0, 10)}
       value={values.claimDate} onChange={handleChange} />
```

**Gotchas**

- Number inputs: keep the value as a string while typing (so the user can clear the field or type "1." ) and convert with `Number(values.amount)` on submit. Storing `Number('')` gives `0`, which fights the user.
- Never let `value` become `undefined`: switching from `undefined` to a string triggers the "changing an uncontrolled input to be controlled" warning. Initialise with `''`.
- `<select multiple>` takes an array `value` and you read `Array.from(e.target.selectedOptions, o => o.value)`.
- `<input type="file">` is always uncontrolled (its value is read-only for security).

## 7. Uncontrolled Inputs with Refs and FormData

An **uncontrolled** input keeps its value in the DOM. You read it when you need it, either through a ref or from `FormData` on submit. Use `defaultValue` / `defaultChecked` for initial values.

**With a ref**

```tsx
import { useRef } from 'react';

export function QuickSearch({ onSearch }: { onSearch: (term: string) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <form onSubmit={e => { e.preventDefault(); onSearch(inputRef.current?.value ?? ''); }}>
      <input ref={inputRef} defaultValue="" placeholder="Policy no." />
      <button>Search</button>
    </form>
  );
}
```

**With FormData (no refs, no state)**

```tsx
function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const form = new FormData(e.currentTarget);
  const request: CreateClaimRequest = {
    policyId: Number(form.get('policyId')),
    hospitalId: Number(form.get('hospitalId')),
    claimDate: String(form.get('claimDate')),
    amount: Number(form.get('amount')),
  };
  // Object.fromEntries(form) gives a quick { name: value } object (all strings)
}
```

**Controlled vs uncontrolled**

| | Controlled | Uncontrolled |
| --- | --- | --- |
| Source of truth | React state | The DOM |
| Initial value prop | `value` / `checked` | `defaultValue` / `defaultChecked` |
| Read value | From state at any time | Ref or `FormData`, usually on submit |
| Re-renders | On every keystroke | None while typing |
| Instant validation, formatting, dependent fields | Easy | Harder |
| Code | More | Less |
| Used by | Most hand-written forms | React Hook Form (largely ref-based), React 19 form Actions |

For larger forms, **React Hook Form + Zod** gives validation and performance without hand-writing all this; see the Forms with React Hook Form & Zod page.

## 8. Form Submission

Handle `onSubmit` on the `<form>`, not `onClick` on the button: this also catches pressing Enter in a field and works with native validation.

```tsx
<form onSubmit={handleSubmit} noValidate>
  ...
  <button type="submit">Save claim</button>
  <button type="button" onClick={handleCancel}>Cancel</button>   {/* type="button" or it submits */}
</form>
```

Buttons inside a form default to `type="submit"`. Always set `type="button"` on non-submit buttons.

`noValidate` turns off the browser's built-in validation bubbles so your own messages show consistently. Keep the HTML attributes (`required`, `min`, `type="date"`) anyway: they help mobile keyboards and assistive technology.

## 9. Manual Validation with Error Messages

A simple pattern: a pure `validate` function returning an errors object, plus a `touched` record so errors appear only after the user has visited a field (or tried to submit).

```tsx
type Errors = Partial<Record<keyof NewClaimValues, string>>;

function validate(v: NewClaimValues): Errors {
  const errors: Errors = {};
  if (!/^POL-\d{4}$/.test(v.policyNo.trim())) errors.policyNo = 'Use the format POL-1234.';
  if (!v.hospitalId) errors.hospitalId = 'Choose a hospital.';
  if (!v.claimDate) errors.claimDate = 'Claim date is required.';
  else if (v.claimDate > new Date().toISOString().slice(0, 10)) errors.claimDate = 'Claim date cannot be in the future.';
  const amount = Number(v.amount);
  if (!v.amount) errors.amount = 'Amount is required.';
  else if (!Number.isFinite(amount) || amount <= 0) errors.amount = 'Amount must be greater than 0.';
  else if (amount > 1_000_000) errors.amount = 'Amounts over ₹10,00,000 need manual entry.';
  if (v.notes.length > 500) errors.notes = 'Keep notes under 500 characters.';
  return errors;
}
```

Errors are **derived** from values on each render (`const errors = validate(values)`), not stored in state. Only `touched` needs state. Server-side validation errors (ProblemDetails `errors` from the Claims API) are a separate concern: merge them in after the request fails (shown in the full example).

## 10. Disabling Submit While Submitting

Track an `isSubmitting` flag, disable the button and fields, and show progress. This prevents double submissions (two identical claims).

```tsx
const [isSubmitting, setIsSubmitting] = useState(false);

async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault();
  if (isSubmitting) return;
  setIsSubmitting(true);
  try {
    await createClaim(toRequest(values));
  } finally {
    setIsSubmitting(false);
  }
}

<button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
  {isSubmitting ? 'Saving...' : 'Save claim'}
</button>
```

Wrapping fields in `<fieldset disabled={isSubmitting}>` disables every control inside in one go.

## 11. React 19 Preview: `<form action={fn}>`

React 19 lets you pass a **function** to a form's `action` prop. React calls it with the `FormData` on submit, handles `preventDefault` for you, runs it inside a transition, and resets uncontrolled fields after success. Companion hooks: `useActionState` (result + pending state), `useFormStatus` (pending state from inside a child button) and `useOptimistic`.

```tsx
import { useActionState } from 'react';

async function saveClaim(prev: string | null, formData: FormData): Promise<string | null> {
  const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.fromEntries(formData)),
  });
  return res.ok ? null : 'Could not save the claim.';
}

export function QuickClaimForm() {
  const [error, formAction, isPending] = useActionState(saveClaim, null);
  return (
    <form action={formAction}>
      <input name="amount" type="number" required />
      <button disabled={isPending}>Save</button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
```

This is a preview only (the body above would also need number conversion). See the React 19 Features page for Actions, `useFormStatus`, `useOptimistic` and how they compare with the manual approach on this page.

## 12. Accessible Forms

- Every input needs a **label**. Either wrap it (`<label>Amount <input /></label>`) or link with `htmlFor` (JSX for `for`) and `id`.
- Use `useId()` to generate unique ids, so a reusable field component can appear many times on a page without id clashes.
- Link error text with `aria-describedby` and mark invalid fields with `aria-invalid`.
- Announce a summary error with `role="alert"` so screen readers read it immediately.
- Group radios and checkboxes in a `<fieldset>` with a `<legend>`.
- Do not use placeholder text as the only label: it disappears while typing and is low contrast.
- After a failed submit, move focus to the first invalid field.

The full example below applies all of these.

## 13. Full Example: NewClaimForm

`src/features/claims/NewClaimForm.tsx`: controlled fields, derived validation, touched tracking, submit state, server ProblemDetails errors and accessible markup. The API call is passed in as a prop so the form stays easy to test (later pages swap it for an RTK Query mutation).

```tsx
import { useId, useRef, useState } from 'react';
import type { CreateClaimRequest } from './types';

interface NewClaimValues {
  policyId: string;
  hospitalId: string;
  claimDate: string;
  amount: string;
  isEmergency: boolean;
  notes: string;
}

type FieldName = keyof NewClaimValues;
type Errors = Partial<Record<FieldName, string>>;

const initialValues: NewClaimValues = {
  policyId: '', hospitalId: '', claimDate: '', amount: '', isEmergency: false, notes: '',
};

const hospitals = [
  { id: 1, name: 'City Care' },
  { id: 2, name: 'Lifeline' },
  { id: 3, name: 'Apollo Plus' },
];

const today = () => new Date().toISOString().slice(0, 10);

function validate(v: NewClaimValues): Errors {
  const e: Errors = {};
  if (!v.policyId || Number(v.policyId) <= 0) e.policyId = 'Enter a valid policy id.';
  if (!v.hospitalId) e.hospitalId = 'Choose a hospital.';
  if (!v.claimDate) e.claimDate = 'Claim date is required.';
  else if (v.claimDate > today()) e.claimDate = 'Claim date cannot be in the future.';
  const amount = Number(v.amount);
  if (!v.amount) e.amount = 'Amount is required.';
  else if (!(amount > 0)) e.amount = 'Amount must be greater than 0.';
  if (v.notes.length > 500) e.notes = 'Keep notes under 500 characters.';
  return e;
}

function toRequest(v: NewClaimValues): CreateClaimRequest {
  return {
    policyId: Number(v.policyId),
    hospitalId: Number(v.hospitalId),
    claimDate: v.claimDate,
    amount: Number(v.amount),
  };
}

interface ProblemDetails { title: string; status: number; detail?: string; errors?: Record<string, string[]>; }

interface NewClaimFormProps {
  onCreate: (request: CreateClaimRequest) => Promise<void>;  // throws ProblemDetails on failure
  onCancel: () => void;
}

export function NewClaimForm({ onCreate, onCancel }: NewClaimFormProps) {
  const [values, setValues] = useState<NewClaimValues>(initialValues);
  const [touched, setTouched] = useState<Partial<Record<FieldName, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const idPrefix = useId();

  const clientErrors = validate(values);               // derived, not state
  const errors: Errors = { ...clientErrors, ...serverErrors };
  const showError = (name: FieldName) => (touched[name] ? errors[name] : undefined);

  function handleChange(
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>
  ) {
    const { name, value, type } = e.target;
    const next = type === 'checkbox' ? (e.target as HTMLInputElement).checked : value;
    setValues(prev => ({ ...prev, [name]: next }));
    setServerErrors(prev => ({ ...prev, [name]: undefined }));   // clear stale server error
  }

  function handleBlur(e: React.FocusEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) {
    setTouched(prev => ({ ...prev, [e.target.name]: true }));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setTouched({ policyId: true, hospitalId: true, claimDate: true, amount: true, notes: true });
    setFormError(null);

    if (Object.keys(clientErrors).length > 0) {
      const firstInvalid = formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      firstInvalid?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      await onCreate(toRequest(values));
      setValues(initialValues);
      setTouched({});
    } catch (err) {
      const problem = err as ProblemDetails;
      if (problem.errors) {
        // ASP.NET Core uses PascalCase keys like "Amount"; map to our camelCase field names
        const mapped: Errors = {};
        for (const [key, messages] of Object.entries(problem.errors)) {
          const field = (key.charAt(0).toLowerCase() + key.slice(1)) as FieldName;
          mapped[field] = messages[0];
        }
        setServerErrors(mapped);
      }
      setFormError(problem.detail ?? problem.title ?? 'Something went wrong.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const fieldId = (name: FieldName) => `${idPrefix}-${name}`;
  const a11y = (name: FieldName) => ({
    id: fieldId(name),
    name,
    'aria-invalid': !!showError(name),
    'aria-describedby': showError(name) ? `${fieldId(name)}-error` : undefined,
    onBlur: handleBlur,
    onChange: handleChange,
  });
  const errorText = (name: FieldName) =>
    showError(name) && <p id={`${fieldId(name)}-error`} className="field-error">{showError(name)}</p>;

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate aria-labelledby={`${idPrefix}-title`}>
      <h2 id={`${idPrefix}-title`}>New claim</h2>
      {formError && <div role="alert" className="form-error">{formError}</div>}

      <fieldset disabled={isSubmitting}>
        <label htmlFor={fieldId('policyId')}>Policy id</label>
        <input type="number" min={1} required value={values.policyId} {...a11y('policyId')} />
        {errorText('policyId')}

        <label htmlFor={fieldId('hospitalId')}>Hospital</label>
        <select required value={values.hospitalId} {...a11y('hospitalId')}>
          <option value="">Select a hospital</option>
          {hospitals.map(h => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
        {errorText('hospitalId')}

        <label htmlFor={fieldId('claimDate')}>Claim date</label>
        <input type="date" required max={today()} value={values.claimDate} {...a11y('claimDate')} />
        {errorText('claimDate')}

        <label htmlFor={fieldId('amount')}>Amount (INR)</label>
        <input type="number" min={1} step="1" inputMode="numeric" required
               value={values.amount} {...a11y('amount')} />
        {errorText('amount')}

        <label>
          <input type="checkbox" name="isEmergency" checked={values.isEmergency}
                 onChange={handleChange} />
          Emergency admission
        </label>

        <label htmlFor={fieldId('notes')}>Notes (optional)</label>
        <textarea rows={3} value={values.notes} {...a11y('notes')} />
        <small>{values.notes.length}/500</small>
        {errorText('notes')}
      </fieldset>

      <div className="actions">
        <button type="submit" disabled={isSubmitting} aria-busy={isSubmitting}>
          {isSubmitting ? 'Saving...' : 'Save claim'}
        </button>
        <button type="button" onClick={onCancel} disabled={isSubmitting}>Cancel</button>
      </div>
    </form>
  );
}
```

Using it on a page:

```tsx
<NewClaimForm
  onCreate={async req => {
    const res = await fetch(`${import.meta.env.VITE_API_URL}/api/claims`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req),
    });
    if (!res.ok) throw await res.json();     // ProblemDetails
  }}
  onCancel={() => navigate('/claims')}
/>
```

Submitting with an empty amount shows:

```text
New claim
...
Amount (INR) [        ]
Amount is required.
```

`isEmergency` and `notes` are UI-only here; the API's `CreateClaimRequest` has only `policyId`, `hospitalId`, `claimDate` and `amount`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Pass handler functions, not calls: `onClick={handleClick}` or `onClick={() => approve(id)}`.
- React events are SyntheticEvents with a cross-browser API; pooling is gone since React 17.
- `onChange` fires per keystroke; use `onSubmit` on the form rather than `onClick` on the button.
- `preventDefault` stops the browser default; `stopPropagation` stops bubbling to parents.
- Controlled inputs: `value`/`checked` + `onChange`; state is the source of truth.
- Uncontrolled inputs: `defaultValue` + ref or `FormData`; the DOM is the source of truth.
- Keep number inputs as strings while editing; convert on submit.
- Derive validation errors from values; track `touched` and `isSubmitting` in state.
- Buttons in a form default to `type="submit"`; set `type="button"` for others.
- Label every field (`htmlFor` + `useId`), link errors with `aria-describedby`.
- React 19 `<form action={fn}>` with `useActionState` handles pending and reset for you.

**Cheat sheet**

```tsx
<button onClick={() => onApprove(c.claimId)}>Approve</button>
<button onClick={e => { e.stopPropagation(); onDelete(id); }}>Delete</button>
<form onSubmit={e => { e.preventDefault(); save(); }} noValidate>

<input value={text} onChange={e => setText(e.target.value)} />             // text
<input type="checkbox" checked={on} onChange={e => setOn(e.target.checked)} /> // checkbox
<input type="radio" name="t" value="A" checked={t === 'A'} onChange={e => setT(e.target.value)} />
<select value={s} onChange={e => setS(e.target.value)}>...</select>
<textarea value={notes} onChange={e => setNotes(e.target.value)} />

const fd = new FormData(e.currentTarget); Number(fd.get('amount'));        // uncontrolled
const id = useId(); <label htmlFor={id}>Amount</label><input id={id} />     // a11y

type Change = React.ChangeEvent<HTMLInputElement>;
type Submit = React.FormEvent<HTMLFormElement>;
type Click = React.MouseEvent<HTMLButtonElement>;
```

**Checklist**

- [ ] Write handlers with and without arguments, avoiding the `onClick={fn()}` bug
- [ ] Stop a row click when a nested button is pressed
- [ ] Type change, submit, click and keyboard events
- [ ] Build controlled text, number, select, checkbox, radio, textarea and date inputs
- [ ] Read an uncontrolled form with `FormData`
- [ ] Validate with a pure function and show errors only for touched fields
- [ ] Disable submit and fields while a request is in flight
- [ ] Map ProblemDetails `errors` to field messages
- [ ] Label every field and link error text with `aria-describedby`

**Interview questions (short answers)**

1. **What is a SyntheticEvent?** React's cross-browser wrapper around the native event with the same interface; the native event is on `e.nativeEvent`.
2. **Why does `onClick={handleClick()}` cause problems?** It calls the function during render and passes its return value; with a state setter it causes an infinite loop.
3. **How do you pass an argument to an event handler?** Wrap it: `onClick={() => handleApprove(id)}`.
4. **preventDefault vs stopPropagation?** The first cancels the browser's default action; the second stops the event bubbling to ancestor handlers.
5. **What is a controlled component?** A form element whose value comes from React state and changes only through `onChange`.
6. **What is an uncontrolled component?** One whose value lives in the DOM, initialised with `defaultValue` and read via a ref or `FormData`.
7. **When would you choose uncontrolled inputs?** Simple forms, file inputs, integration with non-React code, or performance on very large forms; React Hook Form builds on this idea.
8. **Why does React's `onChange` differ from the DOM's `change` event?** React's fires on every input change (like `input`); the DOM's fires on commit/blur.
9. **Why warn about "uncontrolled to controlled"?** The `value` went from `undefined` to a defined value; always initialise with `''`.
10. **How do you type a form submit handler?** `(e: React.FormEvent<HTMLFormElement>) => void`.
11. **How do you prevent double submission?** Track `isSubmitting`, disable the button/fieldset, and return early if already submitting.
12. **How do you make form errors accessible?** Associate them with `aria-describedby`, set `aria-invalid`, use `role="alert"` for summaries, and focus the first invalid field.
13. **What does `useId` do?** Generates a stable unique id per component instance, consistent between server and client rendering.
14. **What changes with React 19 form Actions?** `<form action={fn}>` receives `FormData`, runs in a transition, exposes pending state via `useActionState`/`useFormStatus`, and resets uncontrolled fields after success.
