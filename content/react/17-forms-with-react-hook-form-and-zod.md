# Forms with React Hook Form & Zod

Build the Claims Portal's New Claim form with React Hook Form for state and Zod for validation: schema and inferred types, `useForm` with `zodResolver`, registering inputs, submit and form state, controlled third-party inputs, server errors, field arrays, conditional fields, accessibility, and how this compares with Formik and React 19 form actions.

## 1. Why a Form Library

A hand-written form with `useState` needs, for every field: a state variable, an `onChange` handler, a "touched" flag, validation logic, an error message and reset logic. Problems grow quickly:

| Problem with manual forms | React Hook Form's answer |
| --- | --- |
| Every keystroke re-renders the whole form (controlled inputs) | Uncontrolled inputs via refs; only fields that subscribe re-render |
| Validation code duplicated in handlers | One schema (Zod) via a resolver |
| Tracking touched/dirty/submitting by hand | `formState` |
| Submit double-clicks, async submit state | `isSubmitting`, `handleSubmit` awaits your promise |
| Dynamic lists of fields | `useFieldArray` |
| Mapping server errors to fields | `setError` |

**Zod** is a TypeScript-first schema library: you declare the shape and rules once and get both **runtime validation** and a **static type** (`z.infer`). It is similar in spirit to FluentValidation, except the validator also produces the C# class.

## 2. Installing

```bash
npm install react-hook-form zod @hookform/resolvers
```

| Package | Role |
| --- | --- |
| `react-hook-form` | Form state, registration, submit, errors |
| `zod` | Schema + types |
| `@hookform/resolvers` | Adapters that plug schema libraries (Zod, Yup, Valibot...) into RHF |

Versions: React Hook Form 7.x, Zod 4 (released 2025; Zod 3 code is almost identical for what is used here) and `@hookform/resolvers` 5.x. With Zod 4 some error-option names changed (for example `{ message }` still works, `{ error }` is the new preferred key); check the Zod changelog if you upgrade from 3.

## 3. The Zod Schema for the New Claim Form

The API's `CreateClaimRequest` is `{ policyId, hospitalId, claimDate, amount }`. Rules:

- `policyId`: required positive integer.
- `hospitalId`: chosen from a select loaded from `GET /api/hospitals`.
- `claimDate`: a valid date, not in the future.
- `amount`: greater than 0 and at most ₹10,00,000.
- `documents`: optional list of supporting documents (section 11).

```ts
// src/features/claims/newClaimSchema.ts
import { z } from 'zod';

const today = () => new Date().toISOString().slice(0, 10);   // "2026-11-30"

export const documentSchema = z.object({
  type: z.enum(['Bill', 'Prescription', 'DischargeSummary', 'Other']),
  reference: z.string().trim().min(1, 'Reference is required').max(50),
});

export const newClaimSchema = z.object({
  policyId: z.coerce.number({ message: 'Policy is required' })
    .int()
    .positive('Policy is required'),
  hospitalId: z.coerce.number().int().positive('Select a hospital'),
  claimDate: z.string()
    .min(1, 'Claim date is required')
    .refine((d) => !Number.isNaN(Date.parse(d)), 'Enter a valid date')
    .refine((d) => d <= today(), 'Claim date cannot be in the future'),
  amount: z.coerce.number({ message: 'Amount must be a number' })
    .positive('Amount must be greater than 0')
    .max(1_000_000, 'Amount cannot exceed ₹10,00,000'),
  isEmergency: z.boolean().default(false),
  emergencyNote: z.string().optional(),
  documents: z.array(documentSchema).max(10, 'At most 10 documents'),
})
.refine((v) => !v.isEmergency || (v.emergencyNote?.trim().length ?? 0) >= 10, {
  message: 'Describe the emergency (at least 10 characters)',
  path: ['emergencyNote'],                       // attach the cross-field error to this field
});

export type NewClaimInput = z.input<typeof newClaimSchema>;   // what the form holds
export type NewClaimValues = z.output<typeof newClaimSchema>; // what onSubmit receives (= z.infer)
```

**Key ideas**

- `z.coerce.number()` converts the string from an `<input>`/`<select>` into a number before validating. (Alternatively use `register('amount', { valueAsNumber: true })`.)
- `.refine` adds custom rules; on the object it does cross-field checks, and `path` puts the error on a field.
- `z.infer<typeof schema>` (same as `z.output`) gives the TypeScript type, so the type and the rules cannot drift apart. With coercion and defaults, input and output types differ; pass both to `useForm` (section 4).
- Comparing date strings works because ISO `YYYY-MM-DD` sorts lexically. `toISOString` is UTC; for strict local-date rules use a date library.

```ts
newClaimSchema.safeParse({ policyId: '1', hospitalId: '0', claimDate: '2030-01-01', amount: '0', documents: [] });
```

```text
success: false
hospitalId: Select a hospital
claimDate:  Claim date cannot be in the future
amount:     Amount must be greater than 0
```

The same schema can validate API responses or `localStorage` data; it is not tied to forms. The server still validates (data annotations / FluentValidation in the API); client validation is for user experience only.

## 4. useForm with zodResolver

```tsx
// src/features/claims/NewClaimForm.tsx
import { useForm, type SubmitHandler } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { newClaimSchema, type NewClaimInput, type NewClaimValues } from './newClaimSchema';

export function NewClaimForm({ onCreated }: { onCreated: (claimId: number) => void }) {
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting, isDirty, isValid },
    reset,
    setError,
    control,
    watch,
  } = useForm<NewClaimInput, unknown, NewClaimValues>({
    resolver: zodResolver(newClaimSchema),
    mode: 'onTouched',                 // validate a field after it loses focus, then on change
    defaultValues: {
      policyId: '' as unknown as number,
      hospitalId: '' as unknown as number,
      claimDate: '',
      amount: '' as unknown as number,
      isEmergency: false,
      emergencyNote: '',
      documents: [],
    },
  });

  const onSubmit: SubmitHandler<NewClaimValues> = async (values) => {
    // values is fully typed and validated: { policyId: number, hospitalId: number, ... }
    ...
  };

  return <form onSubmit={handleSubmit(onSubmit)} noValidate>...</form>;
}
```

The three generic parameters of `useForm` are `<TFieldValues, TContext, TTransformedValues>`: the form holds input values, `onSubmit` receives the parsed output. In simple forms with no coercion, `useForm<NewClaimValues>` alone is enough. The `'' as unknown as number` casts let numeric inputs start empty; a cleaner option is to type form values as strings and let Zod coerce.

**Validation modes**

| `mode` | Validates |
| --- | --- |
| `onSubmit` (default) | On submit, then on change for fields with errors (`reValidateMode`) |
| `onBlur` | When a field loses focus |
| `onTouched` | First blur, then every change |
| `onChange` | Every keystroke (more renders) |
| `all` | Blur and change |

## 5. register, handleSubmit and formState

`register('name')` returns `{ name, onChange, onBlur, ref }` to spread onto a native input. RHF reads values from the DOM via the ref, so typing does not re-render the form.

```tsx
<form onSubmit={handleSubmit(onSubmit)} noValidate>
  <label htmlFor="policyId">Policy ID</label>
  <input id="policyId" inputMode="numeric" {...register('policyId')}
         aria-invalid={!!errors.policyId} aria-describedby="policyId-error" />
  {errors.policyId && <p id="policyId-error" role="alert">{errors.policyId.message}</p>}

  <label htmlFor="claimDate">Claim date</label>
  <input id="claimDate" type="date" max={new Date().toISOString().slice(0, 10)} {...register('claimDate')} />
  {errors.claimDate && <p role="alert">{errors.claimDate.message}</p>}

  <label htmlFor="amount">Amount (INR)</label>
  <input id="amount" type="number" step="0.01" {...register('amount')} />
  {errors.amount && <p role="alert">{errors.amount.message}</p>}

  <button type="submit" disabled={isSubmitting}>
    {isSubmitting ? 'Submitting...' : 'Submit claim'}
  </button>
  <button type="button" onClick={() => reset()} disabled={!isDirty}>Clear</button>
</form>
```

`handleSubmit(onSubmit)`:

1. prevents the default browser submit,
2. runs the resolver,
3. if invalid, fills `errors` and focuses the first invalid field (`shouldFocusError`, default true),
4. if valid, calls `onSubmit(values)` and keeps `isSubmitting` true until its promise settles.

**Useful `formState` fields**

| Field | Meaning |
| --- | --- |
| `errors` | Object mirroring the form shape: `errors.amount?.message`, `errors.documents?.[0]?.reference` |
| `isSubmitting` | `onSubmit` promise is running (disable the button) |
| `isSubmitSuccessful` | Last submit did not throw |
| `isDirty` / `dirtyFields` | Values differ from `defaultValues` (enable Save, warn on leave) |
| `touchedFields` | Fields the user has blurred |
| `isValid` | All rules pass (computed; subscribes to validation) |
| `submitCount` | Number of submit attempts |

`formState` is a proxy: RHF only tracks and re-renders for the fields you actually read. Destructure what you need in render.

**Register options** (built-in rules, useful without Zod): `register('amount', { required: 'Required', min: { value: 1, message: '...' }, valueAsNumber: true })`. With a resolver, keep all rules in the schema.

## 6. A Hospital Select Loaded from the API

```tsx
// Hospitals from GET /api/hospitals (RTK Query hook; see the RTK Query page)
const { data: hospitals = [], isLoading: hospitalsLoading } = useGetHospitalsQuery();

<label htmlFor="hospitalId">Hospital</label>
<select id="hospitalId" {...register('hospitalId')} disabled={hospitalsLoading}>
  <option value="">{hospitalsLoading ? 'Loading hospitals...' : 'Select a hospital'}</option>
  {hospitals.map((h) => (
    <option key={h.hospitalId} value={h.hospitalId}>{h.name}</option>
  ))}
</select>
{errors.hospitalId && <p role="alert">{errors.hospitalId.message}</p>}
```

The empty option has value `""`, which coerces to `0` and fails `.positive('Select a hospital')`. Without a data library, load hospitals with the `useEffect` + Axios pattern from Fetching Data from APIs.

## 7. Controller for Third-Party Inputs

`register` needs a native input that exposes a ref and DOM events. Component libraries (MUI, react-select, a date picker) are **controlled** components with `value`/`onChange` props. Wrap them in `Controller` (or `useController`).

```tsx
import { Controller } from 'react-hook-form';
import Select from 'react-select';

<Controller
  name="hospitalId"
  control={control}
  render={({ field, fieldState }) => (
    <>
      <Select
        inputId="hospitalId"
        options={hospitals.map((h) => ({ value: h.hospitalId, label: h.name }))}
        value={hospitals.map((h) => ({ value: h.hospitalId, label: h.name })).find((o) => o.value === Number(field.value)) ?? null}
        onChange={(opt) => field.onChange(opt?.value ?? '')}
        onBlur={field.onBlur}
        ref={field.ref}
        isLoading={hospitalsLoading}
      />
      {fieldState.error && <p role="alert">{fieldState.error.message}</p>}
    </>
  )}
/>
```

`field` has `value`, `onChange`, `onBlur`, `name`, `ref`; `fieldState` has `error`, `isTouched`, `isDirty`. Build a reusable typed wrapper with `useController` when the same component appears in many forms.

## 8. Default Values and reset

**Edit form:** load an existing claim and fill the form.

```tsx
// Assumes an edit DTO that includes the ids (the list DTO `Claim` only has names)
const { data: claim } = useGetClaimForEditQuery(claimId);   // { policyId, hospitalId, claimDate, amount, ... }

useEffect(() => {
  if (claim) {
    reset({
      policyId: claim.policyId,
      hospitalId: claim.hospitalId,
      claimDate: claim.claimDate,
      amount: claim.amount,
      isEmergency: false,
      documents: [],
    });                                      // also becomes the new "clean" baseline for isDirty
  }
}, [claim, reset]);
```

Or pass `values` (reactive) instead of calling `reset`: `useForm({ values: claim ? toFormValues(claim) : undefined })` updates the form when data arrives. `defaultValues` can also be an async function: `defaultValues: async () => toFormValues(await getClaim(id))`.

| Call | Effect |
| --- | --- |
| `reset()` | Back to `defaultValues`, clears errors and dirty state |
| `reset(values)` | Set new values **and** new defaults |
| `reset(undefined, { keepValues: true })` | Keep values, clear state |
| `setValue('amount', 5000, { shouldValidate: true, shouldDirty: true })` | Set one field |
| `getValues()` | Read values without subscribing |

Always provide `defaultValues` for every field (use `''` not `undefined`) so inputs start controlled consistently and `isDirty` works.

## 9. Submitting and Mapping ProblemDetails Errors with setError

The server can still reject valid-looking data (policy expired, date outside the policy period). Map ProblemDetails `errors` onto fields and show `detail` as a form-level error.

```tsx
import { getFieldErrors, getProblem, toUserMessage } from '../../lib/problemDetails';
import { createClaim } from './claimsApi';

const onSubmit: SubmitHandler<NewClaimValues> = async (values) => {
  try {
    const { documents, isEmergency, emergencyNote, ...request } = values;   // send only CreateClaimRequest
    const claim = await createClaim(request);
    reset();
    onCreated(claim.claimId);                       // e.g. navigate(`/claims/${claim.claimId}`)
  } catch (err) {
    const fieldErrors = getFieldErrors(err);        // { amount: '...', claimDate: '...' }
    const known: (keyof NewClaimInput)[] = ['policyId', 'hospitalId', 'claimDate', 'amount'];
    let mapped = false;
    for (const [field, message] of Object.entries(fieldErrors)) {
      if (known.includes(field as keyof NewClaimInput)) {
        setError(field as keyof NewClaimInput, { type: 'server', message }, { shouldFocus: !mapped });
        mapped = true;
      }
    }
    if (!mapped) {
      setError('root.server', { type: String(getProblem(err)?.status ?? 'error'), message: toUserMessage(err) });
    }
  }
};

// In JSX, form-level error
{errors.root?.server && <div role="alert" className="form-error">{errors.root.server.message}</div>}
```

Example: the API responds 400 `{ "detail": "ClaimDate must be between 2024-01-01 and 2024-12-31." }` with no `errors` dictionary, so it appears as the root error. A 400 with `errors: { "Amount": [...] }` appears under the Amount field.

`errors.root.*` errors are not cleared by re-validation; they are cleared on the next submit or with `clearErrors('root.server')`.

## 10. watch and Conditional Fields

`watch('field')` subscribes to a value and re-renders the component when it changes. `useWatch({ control, name })` does the same but isolates the re-render in a child component.

```tsx
const isEmergency = watch('isEmergency');
const amount = watch('amount');

<label>
  <input type="checkbox" {...register('isEmergency')} /> Emergency admission
</label>

{isEmergency && (
  <>
    <label htmlFor="emergencyNote">Emergency details</label>
    <textarea id="emergencyNote" {...register('emergencyNote')} />
    {errors.emergencyNote && <p role="alert">{errors.emergencyNote.message}</p>}
  </>
)}

{Number(amount) > 500_000 && <p className="hint">Claims above ₹5,00,000 need senior officer approval.</p>}
```

The Zod `.refine` on the object makes `emergencyNote` required only when `isEmergency` is true. When a conditional field is removed from the DOM, RHF keeps its value by default; set `shouldUnregister: true` (globally or per field) if hidden fields should be dropped from the submitted values. For complex either/or shapes, a Zod `z.discriminatedUnion` is cleaner than `refine`.

## 11. Field Arrays: Claim Documents

`useFieldArray` manages a dynamic list (add, remove, reorder) with stable keys.

```tsx
import { useFieldArray } from 'react-hook-form';

const { fields, append, remove } = useFieldArray({ control, name: 'documents' });

<fieldset>
  <legend>Supporting documents</legend>
  {fields.map((field, index) => (
    <div key={field.id} className="doc-row">                {/* field.id, NOT index */}
      <select {...register(`documents.${index}.type` as const)} aria-label={`Document ${index + 1} type`}>
        <option value="Bill">Bill</option>
        <option value="Prescription">Prescription</option>
        <option value="DischargeSummary">Discharge summary</option>
        <option value="Other">Other</option>
      </select>
      <input {...register(`documents.${index}.reference` as const)} placeholder="Reference no."
             aria-label={`Document ${index + 1} reference`} />
      <button type="button" onClick={() => remove(index)}>Remove</button>
      {errors.documents?.[index]?.reference && (
        <p role="alert">{errors.documents[index]?.reference?.message}</p>
      )}
    </div>
  ))}
  <button type="button" onClick={() => append({ type: 'Bill', reference: '' })} disabled={fields.length >= 10}>
    Add document
  </button>
  {errors.documents?.root && <p role="alert">{errors.documents.root.message}</p>}
</fieldset>
```

Rules: use `field.id` as the key (RHF generates it), pass a full object to `append`, and do not stack several array actions in one handler without awaiting a render. Other helpers: `prepend`, `insert`, `move`, `swap`, `update`, `replace`. Array-level errors (like `.max(10)`) appear at `errors.documents.root`.

Uploading files is a separate concern (multipart `FormData` to an upload endpoint); the field array here holds document metadata.

## 12. Accessibility of Error Messages

- Every input needs a `<label htmlFor>` (or `aria-label` when there is no visible label).
- Mark invalid fields with `aria-invalid="true"` and link the message with `aria-describedby`.
- Render error text with `role="alert"` (or put it in an `aria-live="polite"` region) so screen readers announce it.
- Keep focus management: RHF focuses the first invalid field on submit; server errors should use `setError(..., { shouldFocus: true })`.
- Do not rely on colour alone; include text. Use `noValidate` on the form so browser tooltips do not compete with your messages, but keep correct `type`, `inputMode` and `autoComplete` attributes.
- Group related controls with `<fieldset>` and `<legend>` (the documents list).

A small reusable field component keeps this consistent:

```tsx
// src/components/FormField.tsx
export function FormField({ id, label, error, children }:
  { id: string; label: string; error?: string; children: React.ReactElement }) {
  const errorId = `${id}-error`;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {React.cloneElement(children, { id, 'aria-invalid': !!error, 'aria-describedby': error ? errorId : undefined })}
      {error && <p id={errorId} role="alert" className="field-error">{error}</p>}
    </div>
  );
}

<FormField id="amount" label="Amount (INR)" error={errors.amount?.message}>
  <input type="number" {...register('amount')} />
</FormField>
```

## 13. React Hook Form vs Formik vs React 19 Form Actions

| | React Hook Form | Formik | React 19 actions (`<form action>`, `useActionState`) |
| --- | --- | --- | --- |
| Input model | Uncontrolled (refs), opt-in controlled | Controlled | Uncontrolled, reads `FormData` |
| Re-renders per keystroke | Minimal | Whole form | None (no client state) |
| Validation | Resolvers (Zod, Yup...) or rules | Yup common, or `validate` fn | Do it yourself in the action (often Zod `safeParse`) |
| Field arrays, dirty/touched | Yes | Yes | No |
| Bundle | Small | Larger | Built into React |
| Maintenance (2026) | Active, most popular | Slower development | Part of React |
| Best for | Rich client forms, SPAs | Existing Formik codebases | Simple forms, server actions in Next.js / framework mode |

React 19 version of a tiny form, for comparison:

```tsx
import { useActionState } from 'react';

function QuickRejectForm({ claimId }: { claimId: number }) {
  const [state, formAction, isPending] = useActionState(
    async (_prev: { error?: string }, formData: FormData) => {
      const reason = String(formData.get('reason') ?? '');
      if (reason.length < 5) return { error: 'Give a reason' };
      try { await rejectClaim(claimId); return {}; }
      catch (e) { return { error: toUserMessage(e) }; }
    },
    {},
  );
  return (
    <form action={formAction}>
      <input name="reason" />
      <button disabled={isPending}>Reject</button>
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
```

React 19 resets uncontrolled form fields after a successful action. For the New Claim form (dynamic lists, live validation, conditional fields) React Hook Form + Zod remains the better fit; they can be combined, since RHF works with `<form action>` too (hedge: RHF's dedicated action integration is still evolving). See the React 19 Features page for `useActionState`, `useFormStatus` and `useOptimistic`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- React Hook Form keeps inputs uncontrolled and re-renders only what subscribes; Zod defines rules and types in one place.
- Install `react-hook-form`, `zod`, `@hookform/resolvers`; connect with `resolver: zodResolver(schema)`.
- `z.infer` (output) is the submitted type; use `z.input` for form values when coercion/defaults are involved.
- `register` for native inputs; `Controller`/`useController` for controlled third-party components.
- `handleSubmit` validates, focuses the first error and tracks `isSubmitting` for async submits.
- Always set `defaultValues`; use `reset(values)` to load edit data and reset the dirty baseline.
- Map ProblemDetails `errors` to fields with `setError`; put general errors on `root.server`.
- `useFieldArray` for lists; key by `field.id`.
- `watch`/`useWatch` for conditional UI; object-level `.refine` with `path` for cross-field rules.
- Make errors accessible: labels, `aria-invalid`, `aria-describedby`, `role="alert"`.
- Client validation is UX; the API must validate again.

**Cheat sheet**

```tsx
const schema = z.object({
  hospitalId: z.coerce.number().int().positive('Select a hospital'),
  claimDate: z.string().refine(d => d <= new Date().toISOString().slice(0, 10), 'Not in the future'),
  amount: z.coerce.number().positive().max(1_000_000),
  documents: z.array(z.object({ type: z.string(), reference: z.string().min(1) })),
});
type Values = z.infer<typeof schema>;

const { register, handleSubmit, control, reset, setError, watch,
        formState: { errors, isSubmitting, isDirty } } =
  useForm<z.input<typeof schema>, unknown, Values>({ resolver: zodResolver(schema), defaultValues });

<form onSubmit={handleSubmit(async v => { await createClaim(v); reset(); })} noValidate>
  <input {...register('amount')} aria-invalid={!!errors.amount} />
  {errors.amount && <p role="alert">{errors.amount.message}</p>}
</form>

<Controller name="hospitalId" control={control} render={({ field }) => <Select {...field} />} />
const { fields, append, remove } = useFieldArray({ control, name: 'documents' });
setError('amount', { type: 'server', message: 'Exceeds policy limit' });
setError('root.server', { message: 'Policy expired' });
```

**Checklist**

- [ ] Explain why RHF re-renders less than controlled `useState` forms
- [ ] Write the New Claim Zod schema with coercion, refine and a cross-field rule
- [ ] Derive form types with `z.infer` / `z.input`
- [ ] Wire `useForm` with `zodResolver`, `register` and `handleSubmit`
- [ ] Disable submit with `isSubmitting` and Clear with `isDirty`
- [ ] Load hospitals into a select and wrap a third-party select with `Controller`
- [ ] Map a ProblemDetails 400 onto fields with `setError`, and a 409 onto `root.server`
- [ ] Build the documents list with `useFieldArray`
- [ ] Add accessible error messages with `aria-describedby` and `role="alert"`

**Interview questions (short answers)**

1. **Why use React Hook Form?** Less boilerplate, fewer re-renders (uncontrolled inputs), built-in form state, schema validation and field arrays.
2. **Controlled vs uncontrolled inputs?** Controlled inputs keep the value in React state; uncontrolled keep it in the DOM and are read via refs. RHF prefers uncontrolled.
3. **What does `register` return?** `name`, `onChange`, `onBlur` and `ref` to spread onto a native input.
4. **When do you need `Controller`?** For controlled components that do not expose a native input ref, such as react-select or MUI pickers.
5. **What is `zodResolver`?** An adapter from `@hookform/resolvers` that runs a Zod schema as the form's validator and maps issues to `errors`.
6. **What does `z.infer` do?** Produces the TypeScript type of the schema's parsed output, so types and validation stay in sync.
7. **Why `z.coerce.number()`?** HTML inputs give strings; coercion converts them before numeric validation.
8. **How do you do a cross-field rule in Zod?** `.refine` (or `.superRefine`) on the object with a `path` to attach the error to a field.
9. **What does `handleSubmit` do?** Prevents default, validates, focuses the first error or calls your handler with typed values and tracks `isSubmitting`.
10. **How do you show server validation errors?** Parse ProblemDetails `errors` and call `setError(field, { type: 'server', message })`; use `root.server` for general errors.
11. **How do you populate an edit form?** `reset(values)` after data loads, or the reactive `values` option.
12. **What is `isDirty`?** Whether current values differ from the default values.
13. **Why use `field.id` as the key in `useFieldArray`?** Indexes change on remove/reorder; the generated id keeps inputs matched to their data.
14. **`watch` vs `useWatch`?** Both subscribe to values; `useWatch` limits re-renders to the component that calls it.
15. **RHF vs React 19 form actions?** Actions suit simple and server-driven forms; RHF suits rich client forms with live validation, dirty tracking and field arrays.
