# Forms & Validation in the Browser

Working with HTML forms from JavaScript: reading fields, handling submit, `FormData`, built-in validation and the Constraint Validation API, custom rules for a New Claim form, accessible error messages, and mapping server `ProblemDetails` errors back onto fields.

## 1. Form Elements and form.elements

A `<form>` groups controls. Each control with a `name` is submitted; the form gives you a live collection of its controls.

```html
<form id="new-claim" action="/api/claims" method="post" novalidate>
  <label for="policyNumber">Policy number</label>
  <input id="policyNumber" name="policyNumber" required pattern="POL-\d{6}">

  <label for="patient">Patient</label>
  <input id="patient" name="patient" required minlength="3" autocomplete="name">

  <label for="hospital">Hospital</label>
  <select id="hospital" name="hospital" required>
    <option value="">Choose...</option>
    <option>City Care</option><option>Lifeline</option><option>Apollo Plus</option>
  </select>

  <label for="amount">Amount (INR)</label>
  <input id="amount" name="amount" type="number" required min="1" step="0.01">

  <label for="claimDate">Claim date</label>
  <input id="claimDate" name="claimDate" type="date" required>

  <label for="email">Contact email</label>
  <input id="email" name="email" type="email">

  <label><input type="checkbox" name="cashless" value="yes"> Cashless</label>
  <textarea name="notes" maxlength="500"></textarea>

  <button type="submit">Submit claim</button>
</form>
```

```js
const form = document.querySelector('#new-claim');
// also: document.forms['new-claim'] or document.forms.namedItem('new-claim')

form.elements.length;               // → 9 (inputs, select, textarea, button)
form.elements.patient.value;        // by name
form.elements['policyNumber'];      // by name or id
form.elements.cashless.checked;     // checkbox: use .checked, not .value
form.elements.amount.valueAsNumber; // number input → Number (NaN if empty)
form.elements.claimDate.valueAsDate;// date input → Date at UTC midnight (or null)
form.elements.hospital.value;       // selected option's value

const input = form.elements.patient;
input.form === form;                // → true: every control knows its form
```

**Value types**: `.value` is always a **string**, even for `type="number"`. Use `valueAsNumber`, `Number(...)` or `parseFloat`. Radio buttons sharing a name give a `RadioNodeList`, whose `.value` is the checked one's value.

| Control | Read | Notes |
| --- | --- | --- |
| text / email / textarea | `.value` | string |
| number / range | `.valueAsNumber` | `NaN` when empty |
| date | `.value` (`"2026-11-30"`) or `.valueAsDate` | `valueAsDate` is UTC midnight |
| checkbox | `.checked` | unchecked boxes are **not** submitted |
| radio group | `form.elements.name.value` | `RadioNodeList` |
| select | `.value`; `select.selectedOptions` for `multiple` | |
| file | `.files` (a `FileList`) | |

## 2. Handling Submit

Listen for `submit` on the **form**, not `click` on the button. `submit` fires for button clicks *and* pressing Enter in a field.

```js
form.addEventListener('submit', async e => {
  e.preventDefault();                          // stop the full-page navigation
  const submitter = e.submitter;               // the button that triggered it (SubmitEvent)
  console.log('submitted by', submitter?.textContent);
  await saveClaim(form);
});
```

- `<button>` inside a form defaults to `type="submit"`. Use `type="button"` for buttons that should not submit.
- `form.submit()` submits **without** firing `submit` and **without** validation. `form.requestSubmit()` behaves like a user click: validates, fires `submit`. Prefer `requestSubmit()`.
- `form.reset()` restores default values and fires `reset`.

## 3. FormData

`FormData` collects every named, enabled control of a form (with the same rules the browser uses on submit).

```js
const data = new FormData(form);

data.get('patient');          // → "Ravi Kumar" (string, or File for file inputs)
data.get('cashless');         // → "yes" if checked, null if not
data.getAll('tags');          // all values for a repeated name
data.has('notes');            // → true
data.set('amount', '45000');  // replace
data.append('source', 'web'); // add (allows duplicates)
data.delete('email');

for (const [name, value] of data) console.log(name, value);
```

**Converting to a plain object** (for JSON APIs):

```js
const raw = Object.fromEntries(new FormData(form));
// → { policyNumber: "POL-123456", patient: "Ravi Kumar", hospital: "Lifeline",
//     amount: "120000", claimDate: "2026-11-30", email: "", notes: "" }
// cashless is missing when unchecked; every value is a string

const claim = {
  policyNumber: raw.policyNumber.trim(),
  patient: raw.patient.trim(),
  hospital: raw.hospital,
  amount: Number(raw.amount),
  claimDate: raw.claimDate,             // "YYYY-MM-DD" is what the API expects
  email: raw.email || null,
  cashless: raw.cashless === 'yes',
  notes: raw.notes,
};
```

`Object.fromEntries` keeps only the **last** value for a repeated name. Use `data.getAll(name)` for multi-selects and checkbox groups.

**Sending**

```js
// As JSON (typical for an ASP.NET Core [ApiController])
await fetch('https://localhost:7080/api/claims', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(claim),
});

// As multipart/form-data (needed for file uploads; maps to [FromForm] / IFormFile)
await fetch('https://localhost:7080/api/claims', {
  method: 'POST',
  body: new FormData(form),     // do NOT set Content-Type: the browser adds the boundary
});

// As application/x-www-form-urlencoded
await fetch(url, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
```

## 4. Built-in Validation Attributes

HTML validates many rules for free, before `submit` fires.

| Attribute | Applies to | Rule |
| --- | --- | --- |
| `required` | most inputs, select, textarea | must not be empty (checkbox must be checked) |
| `type="email"` / `"url"` | input | must look like an email / absolute URL |
| `min` / `max` | number, date, range, time | numeric or date bounds |
| `step` | number, date, range | value must be on a step (`step="any"` disables) |
| `minlength` / `maxlength` | text, textarea | length bounds (`minlength` checked only after user edits) |
| `pattern` | text-like inputs | regex the **whole** value must match (anchored automatically) |

```html
<input name="policyNumber" required pattern="POL-\d{6}" title="Format: POL- followed by 6 digits">
<input name="amount" type="number" min="1" max="10000000" step="0.01" required>
<input name="claimDate" type="date" required>      <!-- max set from JS to today -->
```

- `pattern` is compiled with the `v` flag in current browsers, so some characters (like `-` at the end of a class, or `|`, `(` inside `[]`) need escaping. Keep patterns simple.
- An empty optional field passes every rule except `required`.
- `novalidate` on the form turns off the browser's automatic **blocking and bubbles**, but the constraint state is still computed: you can call the API yourself and show your own messages.
- CSS hooks: `:invalid`, `:valid`, `:required`, and `:user-invalid` (only after the user interacts; newer, check browser support on caniuse / MDN).

```css
input:user-invalid { border-color: #b91c1c; }
```

## 5. The Constraint Validation API

Every form control exposes the same API.

| Member | Meaning |
| --- | --- |
| `el.checkValidity()` | `true`/`false`; fires `invalid` on failing controls; no UI |
| `el.reportValidity()` | Same, **and** shows the browser's message bubble and focuses the first invalid field |
| `el.setCustomValidity(msg)` | Mark invalid with your message; `''` clears it |
| `el.validationMessage` | The browser's (localised) message or your custom one |
| `el.validity` | A `ValidityState` object with boolean flags |
| `el.willValidate` | `false` for disabled, readonly, hidden, button controls |
| `form.checkValidity()` / `form.reportValidity()` | Run on every control |

**`ValidityState` flags**

| Flag | True when |
| --- | --- |
| `valueMissing` | `required` and empty |
| `typeMismatch` | Not a valid email / url |
| `patternMismatch` | Does not match `pattern` |
| `tooShort` / `tooLong` | `minlength` / `maxlength` broken |
| `rangeUnderflow` / `rangeOverflow` | Below `min` / above `max` |
| `stepMismatch` | Not on a `step` |
| `badInput` | Browser cannot parse the input (e.g. letters in a number field) |
| `customError` | `setCustomValidity` was given a non-empty message |
| `valid` | None of the above |

```js
const amount = form.elements.amount;
amount.value = '';
amount.validity.valueMissing;   // → true
amount.validity.valid;          // → false
amount.validationMessage;       // → "Please fill out this field." (wording varies by browser/language)

amount.value = '0';
amount.validity.rangeUnderflow; // → true (min="1")
```

**`setCustomValidity` must be cleared.** Once set to a non-empty string the field stays invalid until you set `''`. The usual pattern: clear first, then re-check, on every `input`.

## 6. Custom Validation for the New Claim Form

Rules: policy number `POL-` + 6 digits, amount > 0, claim date not in the future, patient at least 3 characters.

```js
const form = document.querySelector('#new-claim');
const { policyNumber, patient, amount, claimDate } = form.elements;

// Use the LOCAL date, not toISOString() (which is UTC and can be "yesterday"/"tomorrow")
function todayLocalIso() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}
claimDate.max = todayLocalIso();          // the native picker also blocks future dates

const rules = {
  policyNumber: el =>
    el.validity.valueMissing ? 'Policy number is required.' :
    !/^POL-\d{6}$/.test(el.value) ? 'Use the format POL-123456.' : '',
  patient: el =>
    el.value.trim().length < 3 ? 'Enter the patient’s full name (at least 3 characters).' : '',
  amount: el =>
    el.validity.valueMissing || el.validity.badInput ? 'Enter the claim amount.' :
    el.valueAsNumber <= 0 ? 'Amount must be greater than 0.' :
    el.validity.stepMismatch ? 'Use at most 2 decimal places.' : '',
  claimDate: el =>
    el.validity.valueMissing ? 'Choose the claim date.' :
    el.value > todayLocalIso() ? 'Claim date cannot be in the future.' : '',   // ISO strings compare correctly
};

function validateField(el) {
  const rule = rules[el.name];
  if (!rule) return el.checkValidity();
  el.setCustomValidity('');               // clear the previous custom error first
  const message = rule(el);
  el.setCustomValidity(message);          // '' = valid
  showError(el, message);
  return message === '';
}

function validateForm() {
  let firstInvalid = null;
  for (const el of form.elements) {
    if (!el.willValidate) continue;
    const ok = validateField(el);
    if (!ok && !firstInvalid) firstInvalid = el;
  }
  firstInvalid?.focus();
  return !firstInvalid;
}

// Validate a field once the user leaves it, then live while they fix it
form.addEventListener('focusout', e => {
  if (e.target.willValidate) { e.target.dataset.touched = 'true'; validateField(e.target); }
});
form.addEventListener('input', e => {
  if (e.target.dataset.touched) validateField(e.target);
});
```

Why rules live in JS as well as attributes: attributes give keyboard/mobile hints (`type="number"` shows a numeric keypad, `type="date"` a picker) and work without JS; the JS gives friendly, consistent messages. **The server must validate again**; client checks are for UX only.

## 7. Showing Accessible Errors

Screen-reader users need to know a field is invalid, what the message is, and that an error appeared.

```html
<div class="field">
  <label for="amount">Amount (INR)</label>
  <input id="amount" name="amount" type="number" min="1" step="0.01" required
         aria-describedby="amount-hint amount-error">
  <p id="amount-hint" class="hint">Total billed by the hospital.</p>
  <p id="amount-error" class="error" hidden></p>
</div>

<div id="form-status" role="status" aria-live="polite"></div>
<div id="form-alert" role="alert"></div>
```

```js
function showError(el, message) {
  const errorEl = document.getElementById(`${el.id}-error`);
  if (!errorEl) return;
  if (message) {
    el.setAttribute('aria-invalid', 'true');
    errorEl.textContent = message;         // textContent: never innerHTML for messages
    errorEl.hidden = false;
  } else {
    el.removeAttribute('aria-invalid');
    errorEl.textContent = '';
    errorEl.hidden = true;
  }
}

function announce(text, { urgent = false } = {}) {
  const region = document.getElementById(urgent ? 'form-alert' : 'form-status');
  region.textContent = '';                 // reset so the same text is re-announced
  requestAnimationFrame(() => { region.textContent = text; });
}
```

| Technique | Purpose |
| --- | --- |
| `<label for>` | Field has an accessible name; clicking the label focuses it |
| `aria-invalid="true"` | Screen readers say "invalid entry" |
| `aria-describedby="hint error"` | The hint and error text are read with the field |
| `role="status"` / `aria-live="polite"` | Announces "Claim submitted" without interrupting |
| `role="alert"` | Assertive announcement for a failed submit |
| Focus the first invalid field | Keyboard users land on the problem |
| Error summary at the top with links | Helps long forms |

Do not rely on colour alone (add text or an icon), and keep the live regions **in the DOM from page load**; regions inserted at the same time as their text are often not announced.

## 8. Submitting: Disable While Sending

```js
const submitBtn = form.querySelector('button[type="submit"]');

form.addEventListener('submit', async e => {
  e.preventDefault();
  if (!validateForm()) { announce('Please fix the highlighted fields.', { urgent: true }); return; }

  const raw = Object.fromEntries(new FormData(form));
  const payload = { ...raw, amount: Number(raw.amount), cashless: raw.cashless === 'yes' };

  submitBtn.disabled = true;
  form.setAttribute('aria-busy', 'true');
  const originalText = submitBtn.textContent;
  submitBtn.textContent = 'Submitting...';

  try {
    const res = await fetch('https://localhost:7080/api/claims', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload),
    });

    if (res.status === 400) {
      const problem = await res.json();
      applyServerErrors(problem);
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const created = await res.json();
    form.reset();
    announce(`Claim ${created.id} submitted.`);
  } catch (err) {
    announce('Could not submit the claim. Check your connection and try again.', { urgent: true });
    console.error(err);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = originalText;
    form.removeAttribute('aria-busy');
  }
});
```

- Disabling prevents double-submits (double-click, Enter twice).
- Disabled controls are **excluded** from `FormData`. Disable the button, not the inputs, or build `FormData` *before* disabling fields. A `<fieldset disabled>` disables all its controls at once.
- `finally` restores the button even on errors.

## 9. Mapping Server ProblemDetails Errors onto Fields

ASP.NET Core's `[ApiController]` returns `400` with a `ValidationProblemDetails` body (`application/problem+json`):

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "PolicyNumber": ["Policy POL-000999 is not active."],
    "Amount": ["Amount exceeds the policy limit of 100000."]
  },
  "traceId": "00-4bf92f..."
}
```

Keys are usually PascalCase property names (or `$.amount`-style paths for JSON binding errors), so match case-insensitively.

```js
function applyServerErrors(problem) {
  const errors = problem?.errors ?? {};
  const unmatched = [];
  let firstField = null;

  for (const [key, messages] of Object.entries(errors)) {
    const name = key.replace(/^\$\./, '');                       // "$.amount" → "amount"
    const field = [...form.elements].find(el => el.name && el.name.toLowerCase() === name.toLowerCase());
    const message = messages.join(' ');
    if (field) {
      field.setCustomValidity(message);
      showError(field, message);
      field.dataset.touched = 'true';      // next input event re-runs client rules and clears it
      firstField ??= field;
    } else {
      unmatched.push(message);             // e.g. model-level errors under "" key
    }
  }

  firstField?.focus();
  announce(unmatched.length ? unmatched.join(' ') : problem.title ?? 'Please fix the highlighted fields.', { urgent: true });
}
```

Because `validateField` calls `setCustomValidity('')` first, the server message is cleared as soon as the user edits the field.

## 10. Progressive Enhancement

Build the form so it works as plain HTML, then improve it with JS.

1. A real `<form action method>` with `name` attributes and a real submit button. Without JS (or if your script fails to load) it still posts.
2. HTML validation attributes give baseline checks and the right mobile keyboards.
3. JS adds `novalidate`, custom messages, `fetch` submit and live regions.

```js
// Only take over when the script actually runs
form.setAttribute('novalidate', '');
```

This also helps reliability: if a bundle fails to load on a slow network, users can still submit. Server-side validation is mandatory in every case.

**Coming from C#**

| ASP.NET Core / Blazor | Browser |
| --- | --- |
| `[Required]`, `[Range(1, ...)]`, `[RegularExpression]` | `required`, `min`/`max`, `pattern` |
| `ModelState.IsValid` | `form.checkValidity()` |
| `ModelState.AddModelError("Amount", msg)` | `amount.setCustomValidity(msg)` |
| `<ValidationMessage For=...>` | Error `<p>` linked via `aria-describedby` |
| Model binding | `FormData` → `Object.fromEntries` → type conversion by hand |
| `ValidationProblemDetails.Errors` | Same JSON, mapped back onto fields in JS |

## 11. Practice

**1. Read a form into a typed object.** Return `{ patient, amount: number, cashless: boolean }`.

```js
function readClaim(form) {
  const d = new FormData(form);
  return {
    patient: String(d.get('patient') ?? '').trim(),
    amount: Number(d.get('amount')),
    cashless: d.get('cashless') !== null,
  };
}
```

**2. Policy number check with `setCustomValidity`.** Show "Use POL-123456" until it matches.

```js
const policy = document.querySelector('#policyNumber');
policy.addEventListener('input', () => {
  policy.setCustomValidity(/^POL-\d{6}$/.test(policy.value) ? '' : 'Use POL-123456');
});
```

**3. List every invalid field and its reason.** Use `validity` flags.

```js
const FLAGS = ['valueMissing', 'typeMismatch', 'patternMismatch', 'tooShort', 'tooLong',
  'rangeUnderflow', 'rangeOverflow', 'stepMismatch', 'badInput', 'customError'];

function invalidFields(form) {
  return [...form.elements]
    .filter(el => el.willValidate && !el.validity.valid)
    .map(el => ({ name: el.name, reasons: FLAGS.filter(f => el.validity[f]) }));
}
// → [{ name: 'amount', reasons: ['valueMissing'] }, ...]
```

`ValidityState` flags are getters on the prototype, so `Object.keys(el.validity)` returns `[]`; that is why the flag names are listed explicitly.

**4. Prevent double submit.** Ignore a submit while one is in progress.

```js
let sending = false;
form.addEventListener('submit', async e => {
  e.preventDefault();
  if (sending) return;
  sending = true;
  try { await saveClaim(form); } finally { sending = false; }
});
```

**5. Map a ProblemDetails response.** Given `{ errors: { Amount: ['Too high'] } }`, mark the `amount` field invalid.

```js
const problem = { errors: { Amount: ['Too high'] } };
for (const [key, msgs] of Object.entries(problem.errors)) {
  const el = form.elements[key[0].toLowerCase() + key.slice(1)];
  el?.setCustomValidity(msgs.join(' '));
  el?.setAttribute('aria-invalid', 'true');
}
form.reportValidity();   // shows "Too high" on amount
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Handle `submit` on the form (covers Enter and button clicks), and call `e.preventDefault()` for JS submission.
- `form.elements.name` gives controls; `.value` is always a string; use `valueAsNumber`, `.checked`.
- `FormData(form)` collects named, enabled controls; unchecked checkboxes and disabled fields are omitted.
- `Object.fromEntries(new FormData(form))` gives an object of strings and loses repeated names; convert types yourself.
- Don't set `Content-Type` when sending `FormData`; set `application/json` when sending `JSON.stringify`.
- Built-in rules: `required`, `type`, `min`/`max`, `step`, `minlength`/`maxlength`, `pattern` (anchored to the whole value).
- `checkValidity()` = silent check; `reportValidity()` = check + browser UI; `setCustomValidity('')` clears a custom error.
- `novalidate` disables the browser's blocking UI but not the constraint API.
- Accessible errors: label, `aria-invalid`, `aria-describedby`, live regions already in the DOM, focus the first invalid field.
- Disable the submit button while sending; restore in `finally`.
- Map `ValidationProblemDetails.errors` keys case-insensitively onto field names.
- Client validation is UX; the server is the source of truth.

**Cheat sheet**

```js
const form = document.forms['new-claim'];
form.elements.amount.valueAsNumber;
form.addEventListener('submit', e => { e.preventDefault(); /* ... */ });
form.requestSubmit();                 // validates + fires submit (form.submit() does neither)

const data = new FormData(form);
data.get('patient'); data.getAll('tags'); data.set('x', '1'); data.append('y', '2');
const obj = Object.fromEntries(data);
fetch(url, { method: 'POST', body: data });                                  // multipart
fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });

el.checkValidity(); el.reportValidity();
el.setCustomValidity('Amount must be greater than 0.'); el.setCustomValidity('');
el.validity.valueMissing; el.validity.patternMismatch; el.validity.rangeUnderflow; el.validity.valid;
el.setAttribute('aria-invalid', 'true');
```

**Checklist**

- [ ] Read text, number, checkbox, radio and select values correctly
- [ ] Handle `submit` with `preventDefault` and explain `submit()` vs `requestSubmit()`
- [ ] Convert `FormData` to a typed object and send it as JSON
- [ ] Use `required`, `min`, `pattern`, `type="email"` and know when they pass
- [ ] Use `setCustomValidity` correctly (including clearing it)
- [ ] Validate "date not in the future" using the local date
- [ ] Wire `aria-invalid`, `aria-describedby` and a live region
- [ ] Disable submit while sending and restore it in `finally`
- [ ] Map ASP.NET Core `ValidationProblemDetails` errors onto fields

**Interview questions (short answers)**

1. **Why listen to `submit` instead of the button's `click`?** `submit` also fires on Enter and is the single place to validate and send.
2. **`form.submit()` vs `form.requestSubmit()`?** `submit()` skips validation and the `submit` event; `requestSubmit()` behaves like a user submit.
3. **What does `FormData` include?** Named, enabled controls; checked checkboxes/radios only; files as `File` objects.
4. **Why not set `Content-Type` when posting `FormData`?** The browser must add the multipart boundary itself.
5. **What type does `input.value` return for `type="number"`?** A string; use `valueAsNumber` or `Number()`.
6. **`checkValidity` vs `reportValidity`?** Both return a boolean; `reportValidity` also shows browser messages and focuses the field.
7. **How do you add a custom error?** `el.setCustomValidity('message')`; clear it with `''` or the field stays invalid.
8. **What is `ValidityState`?** An object of flags (`valueMissing`, `patternMismatch`, `rangeUnderflow`, `customError`, `valid`...) describing why a field is invalid.
9. **What does `novalidate` do?** Stops the browser blocking submit and showing bubbles; constraint state is still available to JS.
10. **How do you make errors accessible?** Associate them with `aria-describedby`, set `aria-invalid`, announce via a live region, focus the first invalid field.
11. **Why is client-side validation not enough?** Anyone can bypass it (DevTools, curl); the server must enforce the rules.
12. **How do you prevent double submissions?** Disable the submit button (or use a flag) while the request runs; re-enable in `finally`.
13. **How do you show ASP.NET Core model errors on the form?** Read `errors` from the 400 `ValidationProblemDetails`, match keys to field names case-insensitively, set messages on those fields.
14. **What is progressive enhancement for forms?** A working HTML form first, then JS adds richer validation and async submit on top.
15. **Why can `new Date().toISOString().slice(0, 10)` be wrong for "today"?** It is the UTC date, which can differ from the user's local date near midnight.
