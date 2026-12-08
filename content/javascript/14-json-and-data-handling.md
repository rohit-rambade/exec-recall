# JSON & Data Handling

JSON is how JavaScript talks to APIs, storage and config files. This page covers JSON syntax vs JavaScript literals, `JSON.stringify` in detail (spacing, replacers, `toJSON`, what gets dropped), `JSON.parse` with revivers and error handling, copying data with `structuredClone` vs JSON vs spread, serialising Maps and Sets, large JSON, validating API data, and what to expect from ASP.NET Core APIs.

## 1. JSON Syntax vs JavaScript Object Literals

JSON (JavaScript Object Notation) looks like a JS object literal but is a **stricter text format**.

| Rule | JSON | JS object literal |
| --- | --- | --- |
| Keys | Must be double-quoted strings: `"id"` | Unquoted, single or double quotes, computed |
| Strings | Double quotes only | `'`, `"` or backticks |
| Trailing commas | Not allowed | Allowed |
| Comments | Not allowed | Allowed |
| Values | string, number, boolean, `null`, object, array | Anything: `undefined`, functions, `Date`, `Map`, `NaN`, BigInt... |
| Numbers | No `NaN`, `Infinity`, hex, leading `+`, or leading zeros | All allowed |
| Top level | Any JSON value (`1`, `"x"`, `null`, `[]`, `{}`) | n/a |

```json
{
  "id": 1002,
  "patient": "Ravi Kumar",
  "hospital": "Lifeline",
  "amount": 120000,
  "approved": null,
  "status": "Pending",
  "documents": ["discharge-summary.pdf"]
}
```

JSON is **text**. `JSON.parse` turns text into JS values; `JSON.stringify` turns JS values into text. A parsed object is a plain object: it has no methods, no class and no Dates.

**Coming from C#:** `JSON.stringify` / `JSON.parse` are `JsonSerializer.Serialize` / `Deserialize<T>`, but there is no `<T>`: the result is untyped plain data, and nothing checks the shape. That is why validation (section 9) matters.

## 2. JSON.stringify Basics and Spacing

```js
const claim = { id: 1002, patient: 'Ravi Kumar', amount: 120000, approved: null, status: 'Pending' };

JSON.stringify(claim);
// → '{"id":1002,"patient":"Ravi Kumar","amount":120000,"approved":null,"status":"Pending"}'

JSON.stringify(claim, null, 2);       // pretty print with 2 spaces (third argument)
```

```text
{
  "id": 1002,
  "patient": "Ravi Kumar",
  "amount": 120000,
  "approved": null,
  "status": "Pending"
}
```

The third argument can be a number (0 to 10 spaces) or a string such as `'\t'`. Key order follows the object's property order (see **Objects in Depth**), so `{b: 2, a: 1}` stays `{"b":2,"a":1}`.

## 3. What Gets Dropped or Changed

```js
const claim = {
  id: 1002,
  approved: null,
  submittedOn: new Date(Date.UTC(2025, 8, 2, 4, 30)),
  notes: undefined,
  print() {},
  [Symbol('internal')]: 1,
  tags: ['cashless', undefined, () => 1],
};
JSON.stringify(claim);
// → '{"id":1002,"approved":null,"submittedOn":"2025-09-02T04:30:00.000Z","tags":["cashless",null,null]}'
```

| Value | In an object property | In an array | At top level |
| --- | --- | --- | --- |
| `undefined` | **Key omitted** | `null` | returns `undefined` (not a string) |
| Function | **Key omitted** | `null` | `undefined` |
| Symbol (value or key) | Omitted | `null` | `undefined` |
| `null` | `null` | `null` | `'null'` |
| `NaN`, `Infinity`, `-Infinity` | `null` | `null` | `'null'` |
| `-0` | `0` | `0` | `'0'` |
| `Date` | ISO string (via `Date.prototype.toJSON`) | ISO string | ISO string |
| Invalid `Date` | `null` | `null` | `'null'` |
| `Map`, `Set` | `{}` (data lost) | `{}` | `'{}'` |
| Class instance | Own enumerable properties only (no class, no methods) | | |
| BigInt | **Throws** TypeError | Throws | Throws |
| Circular reference | **Throws** TypeError | | |

```js
JSON.stringify({ id: 1n });        // TypeError: Do not know how to serialize a BigInt
const a = { id: 1 }; a.self = a;
JSON.stringify(a);                 // TypeError: Converting circular structure to JSON
```

**Important consequence:** `undefined` vs `null` matters for PATCH-style APIs. `{ approved: undefined }` sends `{}` (field absent); `{ approved: null }` sends `"approved": null` (field explicitly cleared).

## 4. Replacer, toJSON and Custom Serialisation

**Replacer array:** whitelist keys (applies at every level).

```js
JSON.stringify(claim, ['id', 'amount']);   // → '{"id":1002,"amount":120000}'
```

**Replacer function:** called for every key/value, including the root (key `''`). Return the value to keep, a changed value, or `undefined` to drop the key.

```js
const user = { id: 1, name: 'Ravi', token: 'abc123', amount: 5 };
JSON.stringify(user, (key, value) => (key === 'token' ? undefined : value));
// → '{"id":1,"name":"Ravi","amount":5}'     (strip secrets before logging)

// Serialise BigInt as a string
JSON.stringify({ id: 9007199254740993n }, (k, v) => (typeof v === 'bigint' ? v.toString() : v));
// → '{"id":"9007199254740993"}'
```

**`toJSON` method:** an object controls its own representation. `Date` already has one.

```js
class Money {
  constructor(paise) { this.paise = paise; }
  toJSON() { return { amount: this.paise / 100, currency: 'INR' }; }
}
JSON.stringify({ total: new Money(4500050) });
// → '{"total":{"amount":45000.5,"currency":"INR"}}'
```

Order of operations: `toJSON` runs first, then the replacer sees its result.

## 5. JSON.parse and Revivers

```js
const json = '{"id":1002,"submittedOn":"2025-09-02T04:30:00.000Z","amount":120000}';
const data = JSON.parse(json);
typeof data.submittedOn;     // → 'string'   (JSON has no date type)
JSON.parse('1');             // → 1         (any JSON value is valid at top level)
JSON.parse('null');          // → null
```

**Reviver:** a function called bottom-up for every key/value; whatever it returns replaces the value.

```js
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function reviveDates(key, value) {
  return typeof value === 'string' && ISO_DATE.test(value) ? new Date(value) : value;
}

const claim = JSON.parse(json, reviveDates);
claim.submittedOn instanceof Date;   // → true
claim.submittedOn.getUTCDate();      // → 2
```

Cautions:

- A regex reviver converts **every** string that looks like a date, including free-text fields that happen to match. Safer: revive by key name (`key.endsWith('On') || key.endsWith('At')`) or convert explicitly after parsing.
- Date-only strings (`"2025-09-02"`, from C# `DateOnly`) are best left as strings; `new Date('2025-09-02')` is UTC midnight and shifts the day in western time zones (see **Numbers, Math & Dates**).
- Returning `undefined` from a reviver deletes the property.

**Large integers:** `JSON.parse('{"id":9007199254740993}').id` gives `9007199254740992` (precision lost). Ask the API to send big IDs as strings. Newer engines also support JSON source-text access (`JSON.rawJSON`, and a third `context` argument with `context.source` in revivers) to parse them as BigInt; this is recent, so check browser support (caniuse / MDN).

## 6. Handling Parse Errors

`JSON.parse` throws a `SyntaxError` on invalid input. Never call it on untrusted text without `try...catch`.

```js
JSON.parse("{'id': 1}");     // SyntaxError: Expected property name or '}' in JSON at position 1
JSON.parse('{"id": 1,}');    // SyntaxError: trailing comma
JSON.parse('');              // SyntaxError: Unexpected end of JSON input
JSON.parse(undefined);       // SyntaxError: "undefined" is not valid JSON
```

(Exact messages differ between engines.)

```js
function safeParse(text, fallback = null) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    return { ok: false, error: err instanceof SyntaxError ? 'Invalid JSON' : String(err), value: fallback };
  }
}

// Typical: reading saved filters from localStorage
const saved = safeParse(localStorage.getItem('claimFilters'));
const filters = saved.ok && saved.value ? saved.value : { status: 'All' };
```

**With fetch:** `await res.json()` rejects with a `SyntaxError` when the body is not JSON, e.g. an HTML error page from a proxy, or an empty `204 No Content` body. Check `res.ok`, the status, and the `Content-Type` header first (see **Fetch API & Working with REST APIs**).

```js
const res = await fetch('https://localhost:7080/api/claims/1002');
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const isJson = res.headers.get('content-type')?.includes('application/json');
const claim = isJson ? await res.json() : null;
```

## 7. Copying Data: structuredClone vs JSON vs Spread

```js
const original = {
  id: 1002,
  submittedOn: new Date(0),
  hospital: { name: 'Lifeline', city: 'Pune' },
  ids: new Set([1002, 1007]),
  byStatus: new Map([['Pending', 2]]),
  notes: undefined,
};
```

| | `{ ...obj }` / `[...arr]` | `JSON.parse(JSON.stringify(obj))` | `structuredClone(obj)` (ES2022) |
| --- | --- | --- | --- |
| Depth | Shallow (nested objects shared) | Deep | Deep |
| `Date` | Same Date object shared | Becomes a **string** | Real `Date` copy |
| `Map` / `Set` | Shared | Becomes `{}` | Real copies |
| `undefined` properties | Kept | **Dropped** | Kept |
| Functions / methods | Copied as references | Dropped | **Throws** `DataCloneError` |
| Class instances | Plain object, prototype lost | Plain object | Plain object, prototype lost |
| Circular references | Fine (shallow) | **Throws** | Handled |
| BigInt | Kept | Throws | Kept |
| `NaN` / `Infinity` | Kept | Become `null` | Kept |
| DOM nodes | Shared | `{}` | Throws |
| Speed | Fastest | Slow for big data | Good |

```js
const shallow = { ...original };
shallow.hospital === original.hospital;      // → true  (shared!)

const viaJson = JSON.parse(JSON.stringify(original));
// → { id: 1002, submittedOn: '1970-01-01T00:00:00.000Z', hospital: {...}, ids: {}, byStatus: {} }

const deep = structuredClone(original);
deep.submittedOn instanceof Date;            // → true
deep.byStatus.get('Pending');                // → 2
deep.hospital !== original.hospital;         // → true

structuredClone({ f() {} });                 // DataCloneError: f(){} could not be cloned.
```

**Which to use**

- Updating state immutably (React/Redux): **spread** each level you change (cheap, keeps unchanged parts shared, which is what change detection wants).
- Need an independent deep copy (undo buffer, form "reset to original", test fixtures): **`structuredClone`**.
- JSON round-trip: only when you actually want JSON-compatible data (e.g. to strip everything non-serialisable). Not as a general deep copy anymore.

`structuredClone` is available in all current browsers and Node 17+. It is the same algorithm used by `postMessage`, Web Workers and IndexedDB.

## 8. Deep vs Shallow Copy Pitfalls

```js
// 1. Nested mutation through a shallow copy
const state = { filters: { status: 'Pending' }, page: 1 };
const next = { ...state };
next.filters.status = 'Settled';
state.filters.status;               // → 'Settled'  (original changed: a bug in React)

// Fix: copy the nested level too
const fixed = { ...state, filters: { ...state.filters, status: 'Settled' } };

// 2. Arrays of objects: copying the array does not copy the objects
const claimsCopy = [...claims];
claimsCopy[0].status = 'Rejected';  // also changes claims[0]
const updated = claims.map(c => (c.id === 1001 ? { ...c, status: 'Rejected' } : c));   // correct

// 3. Deep copying when you did not need to: breaks reference-equality optimisations
const wasteful = structuredClone(state);   // every nested object is new → every memoised child re-renders

// 4. Class instances lose their methods with structuredClone / JSON
class Claim { constructor(d) { Object.assign(this, d); } isPending() { return this.status === 'Pending'; } }
const c = new Claim({ id: 1002, status: 'Pending' });
structuredClone(c).isPending;       // → undefined   (plain object now)
new Claim(structuredClone({ ...c }));   // re-wrap if you need the class
```

## 9. Serialising Maps and Sets

`JSON.stringify` turns `Map` and `Set` into `{}`. Convert explicitly.

```js
const counts = new Map([['City Care', 3], ['Lifeline', 2]]);
const ids = new Set([1002, 1007]);

JSON.stringify(Object.fromEntries(counts));   // → '{"City Care":3,"Lifeline":2}'   (string keys only)
JSON.stringify([...counts]);                  // → '[["City Care",3],["Lifeline",2]]' (keeps non-string keys)
JSON.stringify([...ids]);                     // → '[1002,1007]'

new Map(Object.entries(JSON.parse('{"City Care":3}')));
new Set(JSON.parse('[1002,1007]'));
```

**Generic replacer + reviver pair** (tagged values)

```js
const replacer = (key, value) =>
  value instanceof Map ? { __type: 'Map', entries: [...value] } :
  value instanceof Set ? { __type: 'Set', values: [...value] } :
  value;

const reviver = (key, value) =>
  value?.__type === 'Map' ? new Map(value.entries) :
  value?.__type === 'Set' ? new Set(value.values) :
  value;

const text = JSON.stringify({ byHospital: new Map([['City Care', 3]]), ids: new Set([1002, 1007]) }, replacer);
// → '{"byHospital":{"__type":"Map","entries":[["City Care",3]]},"ids":{"__type":"Set","values":[1002,1007]}}'

const back = JSON.parse(text, reviver);
back.byHospital.get('City Care');   // → 3
back.ids.has(1007);                 // → true
```

Use this for your own storage (localStorage, files). For an API, agree on plain JSON shapes (objects and arrays) instead.

## 10. Large JSON and Streaming (Briefly)

- `JSON.parse` and `JSON.stringify` are **synchronous**: a 50 MB payload blocks the main thread (frozen UI) for hundreds of milliseconds and needs several times its size in memory.
- Best fix: do not send it. Paginate on the server (`GET /api/claims?page=2&pageSize=50`), filter server-side, or return only needed fields.
- Move heavy parsing to a **Web Worker** (or a worker thread in Node) to keep the UI responsive.
- **NDJSON / JSON Lines** (one JSON object per line) lets you process records as they arrive: read `res.body` as a stream, split on newlines and `JSON.parse` each line. In Node, libraries such as `stream-json` parse huge files incrementally.
- `res.json()` buffers the entire body before parsing; streaming requires reading `res.body` yourself (see **Fetch API & Working with REST APIs**).

```js
// Process an NDJSON stream line by line (browser or Node 18+)
async function* readNdjson(url) {
  const res = await fetch(url);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split('\n');
    buffer = lines.pop();                         // keep the incomplete last line
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
  if (buffer.trim()) yield JSON.parse(buffer);
}
```

## 11. Validating API Data Shape

`JSON.parse` gives you whatever the server (or attacker, or a stale cache) sent. TypeScript types are erased at run time and do **not** check it. Validate at the boundary: when data enters your app.

**Manual checks**

```js
const STATUSES = new Set(['Pending', 'Approved', 'Rejected', 'Settled']);

function parseClaim(data) {
  const errors = [];
  if (typeof data !== 'object' || data === null) return { ok: false, errors: ['Not an object'] };
  if (!Number.isInteger(data.id)) errors.push('id must be an integer');
  if (typeof data.patient !== 'string' || !data.patient.trim()) errors.push('patient is required');
  if (typeof data.amount !== 'number' || !(data.amount > 0)) errors.push('amount must be positive');
  if (data.approved !== null && typeof data.approved !== 'number') errors.push('approved must be number or null');
  if (!STATUSES.has(data.status)) errors.push(`unknown status ${data.status}`);
  return errors.length
    ? { ok: false, errors }
    : { ok: true, value: { id: data.id, patient: data.patient.trim(), amount: data.amount, approved: data.approved, status: data.status } };
}

parseClaim({ id: 1002, patient: 'Ravi Kumar', amount: 120000, approved: null, status: 'Pending' }).ok;   // → true
parseClaim({ id: '1002', amount: -5, status: 'Lost' }).errors;
// → ['id must be an integer', 'patient is required', 'amount must be positive', 'approved must be number or null', 'unknown status Lost']
```

Note that returning a **new object with only known fields** also strips unexpected properties.

**Schema libraries:** for real apps use a schema library such as **Zod** (also Valibot, Yup, ArkType). One schema gives run-time validation, clear error messages and (in TypeScript) the static type.

```js
import { z } from 'zod';

const ClaimSchema = z.object({
  id: z.number().int(),
  patient: z.string().min(1),
  hospital: z.string(),
  amount: z.number().positive(),
  approved: z.number().nullable(),
  status: z.enum(['Pending', 'Approved', 'Rejected', 'Settled']),
});

const res = await fetch('https://localhost:7080/api/claims');
const result = z.array(ClaimSchema).safeParse(await res.json());
if (!result.success) console.error(result.error.issues);
else render(result.data);
```

**Coming from C#:** this is the client-side equivalent of model binding + DataAnnotations / FluentValidation. Validate on the server too: client validation is for UX, server validation is for security.

## 12. camelCase from .NET APIs

ASP.NET Core's `System.Text.Json` uses **camelCase** property names by default in web APIs (`JsonSerializerDefaults.Web`):

```csharp
public record Claim(int Id, string Patient, string Hospital, decimal Amount, decimal? Approved, ClaimStatus Status, DateTime SubmittedOn);
```

```json
{ "id": 1002, "patient": "Ravi Kumar", "hospital": "Lifeline", "amount": 120000, "approved": null, "status": 0, "submittedOn": "2025-09-02T10:00:00Z" }
```

What to expect in JavaScript:

- Property names are camelCase: `claim.id`, `claim.submittedOn`, not `claim.Id`.
- **Enums are numbers** by default (`"status": 0`). Ask the API to add `JsonStringEnumConverter` so you get `"Pending"`, which is far easier to read and safer than magic numbers.
- `decimal` arrives as a JSON number and becomes a JS double (fine for display; keep the server authoritative for money).
- `DateTime` / `DateTimeOffset` arrive as ISO strings; `DateOnly` as `"2025-09-02"`; `TimeSpan` as `"01:30:00"`. They stay strings after `JSON.parse`.
- `long` IDs above 2^53 lose precision: use strings for them on the API side.
- Errors arrive as **ProblemDetails** (`application/problem+json`): `{ type, title, status, detail, errors }`.
- Sending data: `JSON.stringify` your camelCase object; model binding in ASP.NET Core is case-insensitive by default, so it binds to `PascalCase` properties.

```js
const res = await fetch('https://localhost:7080/api/claims/1002/approve', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ approvedAmount: 120000 }),
});
if (!res.ok) {
  const problem = await res.json();          // ProblemDetails
  console.error(problem.title, problem.errors);
}
```

## 13. Practice

**1. Pretty-print a claim without the `patient` field (for logging).**

```js
JSON.stringify(claim, (k, v) => (k === 'patient' ? undefined : v), 2);
```

**2. Predict the output.**

```js
JSON.stringify({ a: undefined, b: null, c: NaN, d: [undefined], e: () => 1 });
// → '{"b":null,"c":null,"d":[null]}'
```

**3. Parse a list of claims and revive only `submittedOn` into a Date.**

```js
const list = JSON.parse(text, (key, value) => (key === 'submittedOn' && value ? new Date(value) : value));
```

**4. Save and restore a `Set` of selected claim IDs in localStorage.**

```js
const selected = new Set([1002, 1007]);
localStorage.setItem('selected', JSON.stringify([...selected]));

const restored = new Set(safeParse(localStorage.getItem('selected')).value ?? []);
restored.has(1007);   // → true
```

**5. Make a deep copy of a draft (with a Date and a Map) for a "Reset" button, and explain why not JSON.**

```js
const draft = { id: 1007, submittedOn: new Date(), docs: new Map([['bill.pdf', 2048]]) };
const pristine = structuredClone(draft);
// JSON would turn submittedOn into a string and docs into {}.
```

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- JSON is a strict text format: double-quoted keys and strings, no comments, no trailing commas, no `undefined`/functions/`NaN`.
- `JSON.stringify` drops `undefined`, functions and symbols in objects (they become `null` in arrays), turns Dates into ISO strings, Maps/Sets into `{}`, and throws on BigInt and cycles.
- Use the replacer (array or function) and `toJSON` to control output; the third argument pretty-prints.
- `JSON.parse` returns plain data; Dates stay strings unless you use a reviver or convert explicitly.
- Wrap `JSON.parse` of untrusted text in `try...catch`.
- `structuredClone` (ES2022) is the correct deep copy; spread is shallow; the JSON round-trip loses types.
- Validate API data at the boundary (manual checks or Zod); TypeScript types do not exist at run time.
- ASP.NET Core sends camelCase JSON, enums as numbers by default, dates as ISO strings, errors as ProblemDetails.

**Cheat sheet**

```js
JSON.stringify(value);                          // compact
JSON.stringify(value, null, 2);                 // pretty
JSON.stringify(value, ['id', 'amount']);        // whitelist keys
JSON.stringify(value, (k, v) => (k === 'token' ? undefined : v));   // drop a key
JSON.stringify({ id: 1n }, (k, v) => (typeof v === 'bigint' ? String(v) : v));
class M { toJSON() { return { custom: true }; } }

JSON.parse(text);
JSON.parse(text, (k, v) => (k.endsWith('On') && v ? new Date(v) : v));   // revive dates
try { JSON.parse(text); } catch (e) { if (e instanceof SyntaxError) { /* bad JSON */ } }

const copy = structuredClone(obj);              // deep (Dates, Maps, Sets, cycles)
const shallow = { ...obj };                     // shallow
JSON.stringify([...map]); new Map(JSON.parse(text));     // Map
JSON.stringify([...set]); new Set(JSON.parse(text));     // Set
```

**Checklist**

- [ ] List the differences between JSON and a JS object literal
- [ ] Predict what `JSON.stringify` does with `undefined`, functions, `NaN`, Dates, Maps, BigInt and cycles
- [ ] Use a replacer array, a replacer function and `toJSON`
- [ ] Revive date strings with a reviver (by key name)
- [ ] Handle `JSON.parse` and `res.json()` errors safely
- [ ] Choose between spread, JSON round-trip and `structuredClone`
- [ ] Serialise and restore Maps and Sets
- [ ] Validate an API response manually and with Zod
- [ ] Explain camelCase, numeric enums and ProblemDetails from ASP.NET Core

**Interview questions (short answers)**

1. **Is JSON the same as a JavaScript object?** No. JSON is a text format with stricter syntax; parsing it produces plain JS objects.
2. **What does `JSON.stringify` do with `undefined` and functions?** Omits them as object properties and writes `null` for them in arrays.
3. **How are Dates serialised?** As ISO 8601 strings via `Date.prototype.toJSON`; they come back as strings.
4. **How do you get Dates back as Date objects?** Use a reviver in `JSON.parse` or convert the specific fields after parsing.
5. **What is a replacer?** The second argument to `JSON.stringify`: a key whitelist array or a function that transforms or drops values.
6. **What is `toJSON`?** A method an object can define to return the value that should be serialised in its place.
7. **What happens with circular references?** `JSON.stringify` throws a TypeError; `structuredClone` handles cycles.
8. **Why does `JSON.stringify(1n)` throw?** JSON has no BigInt type; convert to a string with a replacer or `toJSON`.
9. **How do you deep copy an object?** `structuredClone(obj)`; it keeps Dates, Maps, Sets and cycles but cannot clone functions or keep class prototypes.
10. **Why not `JSON.parse(JSON.stringify(obj))`?** It loses Dates, `undefined`, Maps, Sets, `NaN` and throws on BigInt and cycles.
11. **How do you handle invalid JSON?** Wrap `JSON.parse` in `try...catch` and check for `SyntaxError`; for fetch, check `res.ok` and the content type first.
12. **How do you serialise a Map?** `JSON.stringify([...map])` or `Object.fromEntries(map)`; restore with `new Map(...)`.
13. **Why validate API responses if you use TypeScript?** Types are erased at run time; only run-time checks (e.g. Zod) catch bad data.
14. **What casing does ASP.NET Core use for JSON?** camelCase by default, and it binds incoming JSON case-insensitively.
15. **How do you handle very large JSON?** Paginate on the server, parse in a Web Worker, or stream NDJSON instead of one huge document.
