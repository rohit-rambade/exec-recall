# Fetch API & Working with REST APIs

Calling the Claims API from the browser and Node with `fetch`: GET and parsing JSON, checking `response.ok`, POST/PUT/DELETE, query strings, bearer tokens, ASP.NET Core ProblemDetails errors, timeouts, retries, file uploads, CORS from the browser side, a small `apiClient` module, fetch vs Axios, and streaming responses.

## 1. `fetch` Basics

`fetch(url, options?)` starts an HTTP request and returns a `Promise<Response>`. It is built into every browser and into Node 18+ (stable since Node 21), so no package is needed.

```js
const res = await fetch('https://localhost:7080/api/claims');   // GET by default
console.log(res.status);                  // → 200
console.log(res.ok);                      // → true (status 200-299)
console.log(res.headers.get('content-type'));   // → application/json; charset=utf-8

const claims = await res.json();          // second await: reads and parses the body
console.log(claims.length);               // → 7
```

Two awaits, two stages:

```mermaid
flowchart LR
  A["fetch(url)"] --> B["Response: status + headers arrived"]
  B --> C["res.json() / text() / blob(): body read"]
  C --> D["JavaScript value"]
```

**The `Response` object**

| Member | What it gives |
| --- | --- |
| `status`, `statusText` | `404`, `"Not Found"` |
| `ok` | `true` if status is 200-299 |
| `headers` | `Headers` object: `get`, `has`, iterable |
| `url`, `redirected` | Final URL after redirects |
| `json()` | Promise of parsed JSON (rejects with `SyntaxError` if invalid) |
| `text()`, `blob()`, `arrayBuffer()`, `formData()` | Body in other formats |
| `body` | `ReadableStream` for streaming |
| `bodyUsed` | `true` once read: a body can be read **only once** |
| `clone()` | Copy so you can read the body twice |

**Coming from C#:** `fetch` is `HttpClient.GetAsync` plus `ReadFromJsonAsync`, but without `EnsureSuccessStatusCode` being implied: you check `ok` yourself.

## 2. `fetch` Does Not Reject on 404 or 500

The promise rejects **only** on network-level failure: DNS error, server unreachable, CORS block, abort, invalid URL. Any HTTP response, including 404 and 500, **fulfils**.

```js
const res = await fetch('https://localhost:7080/api/claims/9999');
console.log(res.ok, res.status);          // → false 404   (no exception!)

// Always check
async function getClaim(id) {
  const res = await fetch(`https://localhost:7080/api/claims/${id}`);
  if (!res.ok) throw new Error(`GET claim ${id} failed: ${res.status}`);
  return res.json();
}
```

| Situation | `fetch` promise | `res.ok` |
| --- | --- | --- |
| 200 OK | Fulfils | `true` |
| 204 No Content | Fulfils | `true` (but `res.json()` would fail: empty body) |
| 400 / 401 / 404 / 500 | Fulfils | `false` |
| Server down / DNS failure | Rejects `TypeError: Failed to fetch` | - |
| CORS blocked | Rejects `TypeError` (details only in DevTools console) | - |
| `controller.abort()` | Rejects `AbortError` | - |

## 3. Parsing JSON Safely

```js
async function readJson(res) {
  if (res.status === 204) return null;                          // no body
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('json')) return res.text();                // e.g. HTML error page from a proxy
  return res.json();
}
```

Formatting what came back:

```js
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const claims = await getClaims();
const pending = claims.filter(c => c.status === 'Pending');
console.log(inr.format(pending.reduce((s, c) => s + c.amount, 0)));   // → ₹1,35,000.00
```

JSON has no `Date` type: dates from ASP.NET Core arrive as ISO strings (`"2026-03-14T10:30:00Z"`) and need `new Date(str)` (see JSON & Data Handling).

## 4. POST, PUT, DELETE

Send JSON with `JSON.stringify` and a `Content-Type` header. Without that header ASP.NET Core returns **415 Unsupported Media Type**.

```js
const API = 'https://localhost:7080/api/claims';

// POST: create
const res = await fetch(API, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
  body: JSON.stringify({ patient: 'Kavya Nair', hospital: 'City Care', amount: 15000 }),
});
if (res.status !== 201) throw new Error(`Create failed: ${res.status}`);
const created = await res.json();
console.log(res.headers.get('location'));       // → https://localhost:7080/api/claims/1008

// POST action: approve
await fetch(`${API}/1002/approve`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ approvedAmount: 110000 }),
});

// PUT: replace (if the API supports it)
await fetch(`${API}/1007`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ ...claim, amount: 18000 }),
});

// DELETE
const del = await fetch(`${API}/1007`, { method: 'DELETE' });
console.log(del.status);                        // → 204
```

**Common `fetch` options**

| Option | Values | Notes |
| --- | --- | --- |
| `method` | `'GET'`, `'POST'`, `'PUT'`, `'PATCH'`, `'DELETE'` | Default `GET` |
| `headers` | Object or `Headers` | |
| `body` | String, `FormData`, `Blob`, `URLSearchParams`, stream | Not allowed on GET/HEAD |
| `signal` | `AbortSignal` | Cancellation / timeout |
| `credentials` | `'same-origin'` (default), `'include'`, `'omit'` | Cookies on cross-origin requests |
| `mode` | `'cors'` (default), `'same-origin'`, `'no-cors'` | `no-cors` gives an unreadable "opaque" response |
| `cache` | `'default'`, `'no-store'`, `'reload'`, ... | HTTP cache behaviour |
| `keepalive` | `true` | Lets small requests (analytics) finish after the page unloads |

## 5. Query Strings with `URLSearchParams`

Never build query strings by hand: values need encoding (`&`, spaces, non-ASCII).

```js
const url = new URL('https://localhost:7080/api/claims');
url.searchParams.set('status', 'Pending');
url.searchParams.set('patient', 'Ravi Kumar');
url.searchParams.append('hospital', 'City Care');
url.searchParams.append('hospital', 'Lifeline');     // repeated key → list binding in ASP.NET Core

console.log(url.toString());
// → https://localhost:7080/api/claims?status=Pending&patient=Ravi+Kumar&hospital=City+Care&hospital=Lifeline

const res = await fetch(url);                       // fetch accepts URL objects

// From an object, skipping empty filters
const filters = { status: 'Pending', hospital: '', minAmount: 20000 };
const qs = new URLSearchParams(
  Object.entries(filters).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]),
);
console.log(qs.toString());                          // → status=Pending&minAmount=20000
```

For a single path segment use `encodeURIComponent`: `` `/api/claims/${encodeURIComponent(id)}` ``.

## 6. Auth: Bearer Tokens

APIs protected with JWT bearer auth (`[Authorize]` + `AddJwtBearer`) expect an `Authorization` header.

```js
async function getClaimsAuthed(token) {
  const res = await fetch('https://localhost:7080/api/claims', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) { redirectToLogin(); return []; }   // missing or expired token
  if (res.status === 403) throw new Error('You are not allowed to view claims');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
```

- **401 Unauthorized** = not authenticated (no/expired token). **403 Forbidden** = authenticated but lacks the role/policy.
- Where to keep the token is a security decision (see Security in JavaScript and Browser Storage & APIs): an in-memory variable is safest against XSS; `localStorage` is readable by any injected script; an `HttpOnly` cookie needs `credentials: 'include'` and CSRF protection.
- Never put tokens in the URL (`?token=...`): they end up in logs and history.

## 7. Handling ProblemDetails Errors

ASP.NET Core returns errors as **ProblemDetails** (RFC 9457, `application/problem+json`). Validation failures (`[ApiController]` model validation) add an `errors` dictionary.

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": {
    "Amount": ["The field Amount must be between 1 and 10000000."],
    "Patient": ["The Patient field is required."]
  },
  "traceId": "00-84c1fd4063c38d9f3900d06e56542d48-85d1d4-00"
}
```

```js
class ApiError extends Error {
  constructor(status, problem) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;                    // full ProblemDetails, may be null
    this.fieldErrors = problem?.errors ?? {};  // { Amount: [...], Patient: [...] }
  }
}

async function throwIfNotOk(res) {
  if (res.ok) return res;
  let problem = null;
  const type = res.headers.get('content-type') ?? '';
  if (type.includes('json')) {
    try { problem = await res.json(); } catch { /* body was not valid JSON */ }
  }
  throw new ApiError(res.status, problem);
}

// Showing field errors next to form inputs
try {
  await throwIfNotOk(await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: 0 }) }));
} catch (err) {
  if (err instanceof ApiError && err.status === 400) {
    for (const [field, messages] of Object.entries(err.fieldErrors)) {
      showFieldError(field.toLowerCase(), messages.join(' '));
    }
  } else throw err;
}
```

Field names in `errors` follow the C# property names (`Amount`) unless the server configures camelCase for dictionary keys, so normalise them on the client. More on custom error classes in Error Handling.

## 8. Timeouts and Cancellation

`fetch` has **no default timeout**: a hung server leaves the promise pending for minutes (browser/OS limits). Pass a signal.

```js
// Timeout
try {
  const res = await fetch(API, { signal: AbortSignal.timeout(5000) });
} catch (err) {
  if (err.name === 'TimeoutError') showError('Server took too long');
  else if (err.name === 'AbortError') { /* cancelled by us */ }
  else showError('Network error');                 // TypeError
}

// User cancel + timeout together (AbortSignal.any: Node 20+, current browsers)
const ctrl = new AbortController();
cancelButton.onclick = () => ctrl.abort();
await fetch(API, { signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]) });
```

Aborting also cancels reading the body: a pending `res.json()` rejects too. See Async/Await for search-as-you-type cancellation.

## 9. Retries

Retry network errors and transient statuses (408, 429, 502, 503, 504) for **idempotent** requests only. Respect `Retry-After` on 429/503.

```js
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RETRYABLE = new Set([408, 429, 502, 503, 504]);

async function fetchWithRetry(url, options = {}, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, options);
      if (!RETRYABLE.has(res.status) || attempt >= retries) return res;
      const retryAfter = Number(res.headers.get('retry-after'));        // seconds, if numeric
      await sleep(retryAfter > 0 ? retryAfter * 1000 : 300 * 2 ** attempt);
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError' || attempt >= retries) throw err;
      await sleep(300 * 2 ** attempt);                                  // network error: back off
    }
  }
}
```

Note: when the overall `signal` is an `AbortSignal.timeout`, it covers all attempts together, which is usually what you want.

## 10. Uploading Files with `FormData`

```html
<form id="upload">
  <input type="file" name="document" accept=".pdf,.jpg,.png" multiple />
  <button>Upload</button>
</form>
```

```js
document.querySelector('#upload').addEventListener('submit', async e => {
  e.preventDefault();
  const form = new FormData(e.currentTarget);      // picks up all named fields and files
  form.append('claimId', '1002');

  const res = await fetch('https://localhost:7080/api/claims/1002/documents', {
    method: 'POST',
    body: form,                                    // do NOT set Content-Type yourself
  });
  await throwIfNotOk(res);
});
```

- The browser sets `Content-Type: multipart/form-data; boundary=...`. Setting it manually drops the boundary and the server cannot parse the body.
- On the server: `IFormFile document` / `IFormFileCollection`, or `[FromForm]` on a DTO. Kestrel's default request body limit is about 30 MB.
- `fetch` has no upload progress events; use `XMLHttpRequest` (`xhr.upload.onprogress`) or Axios if you need a progress bar.

## 11. CORS from the Browser Side

A page on `http://localhost:5173` (Vite) calling `https://localhost:7080` is **cross-origin** (different port and scheme). The browser sends the request but only lets your JS read the response if the server says so via CORS headers.

```mermaid
sequenceDiagram
  participant B as Browser localhost:5173
  participant S as API localhost:7080
  B->>S: OPTIONS /api/claims (preflight) Origin, Access-Control-Request-Method: POST
  S-->>B: 204 Access-Control-Allow-Origin, -Methods, -Headers
  B->>S: POST /api/claims (real request)
  S-->>B: 201 + Access-Control-Allow-Origin
```

**When is a preflight sent?** For anything not a "simple request": methods other than GET/HEAD/POST, a `Content-Type` other than form/text types (so `application/json` triggers it), or custom headers such as `Authorization`. In practice: almost every API call from a SPA.

**Credentials (cookies):** `fetch(url, { credentials: 'include' })` requires the server to send `Access-Control-Allow-Credentials: true` and an explicit origin (not `*`).

**Reading CORS errors:** the failure appears as `TypeError: Failed to fetch` in JS; the reason ("No 'Access-Control-Allow-Origin' header...") is only in the DevTools console. CORS is enforced by the **browser**; Postman, curl and server-to-server calls ignore it. It is not a security feature for your API, it protects users' browsers.

**The matching ASP.NET Core setup**

```csharp
builder.Services.AddCors(options =>
    options.AddPolicy("Frontend", policy => policy
        .WithOrigins("http://localhost:5173")    // exact origin, no trailing slash
        .AllowAnyHeader()                        // Content-Type, Authorization
        .AllowAnyMethod()
        .AllowCredentials()));                   // only if you use cookies

var app = builder.Build();
app.UseCors("Frontend");                         // before UseAuthentication/UseAuthorization and endpoints
```

In development, a Vite proxy (`server.proxy` in `vite.config.js`) avoids CORS entirely by making the call same-origin.

## 12. A Small `apiClient` Module

```js
// apiClient.js
const BASE_URL = 'https://localhost:7080/api';
let token = null;
export const setToken = t => { token = t; };

export class ApiError extends Error {
  constructor(status, problem) {
    super(problem?.detail ?? problem?.title ?? `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }
}

async function request(path, { method = 'GET', body, query, signal, timeoutMs = 10000 } = {}) {
  const url = new URL(BASE_URL + path);
  if (query) for (const [k, v] of Object.entries(query)) if (v != null && v !== '') url.searchParams.set(k, v);

  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const isForm = body instanceof FormData;
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';

  const signals = [AbortSignal.timeout(timeoutMs), signal].filter(Boolean);
  const res = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
    signal: AbortSignal.any(signals),
  });

  const type = res.headers.get('content-type') ?? '';
  const data = res.status === 204 ? null : type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, typeof data === 'object' ? data : { title: data });
  return data;
}

export const api = {
  get:  (path, opts)       => request(path, opts),
  post: (path, body, opts) => request(path, { ...opts, method: 'POST', body }),
  put:  (path, body, opts) => request(path, { ...opts, method: 'PUT', body }),
  del:  (path, opts)       => request(path, { ...opts, method: 'DELETE' }),
};

// claimsApi.js
import { api } from './apiClient.js';
export const getClaims    = (filters, opts) => api.get('/claims', { ...opts, query: filters });
export const getClaim     = id => api.get(`/claims/${id}`);
export const createClaim  = claim => api.post('/claims', claim);
export const approveClaim = (id, approvedAmount) => api.post(`/claims/${id}/approve`, { approvedAmount });
```

```js
// usage
import { getClaims, approveClaim } from './claimsApi.js';
import { ApiError } from './apiClient.js';

try {
  const pending = await getClaims({ status: 'Pending' });
  await approveClaim(1002, 110000);
} catch (err) {
  if (err instanceof ApiError && err.status === 404) showError('Claim not found');
  else throw err;
}
```

This mirrors a typed `HttpClient` service in .NET: one place for base URL, auth, timeouts and error mapping.

## 13. fetch vs Axios

| Feature | `fetch` | Axios |
| --- | --- | --- |
| Install | Built in (browser, Node 18+) | `npm i axios` (about 13 KB gzipped) |
| Rejects on 4xx/5xx | No, check `res.ok` | Yes (configurable `validateStatus`) |
| JSON body | `JSON.stringify` + header | Automatic |
| JSON response | `await res.json()` | `res.data` already parsed |
| Timeout | `AbortSignal.timeout` | `timeout` option |
| Interceptors | Write a wrapper | Built in (request/response) |
| Upload progress | No | Yes (`onUploadProgress`, via XHR in browsers) |
| Streaming | Yes (`res.body`) | Limited in browsers |
| Base URL / instances | Write a wrapper | `axios.create({ baseURL })` |

Both are fine. A 50-line wrapper like section 12 covers most of what Axios adds; React projects often use Axios or a data library on top (TanStack Query).

## 14. Streaming Responses (Briefly)

`res.body` is a `ReadableStream`, so you can process data as it arrives: large downloads, NDJSON, or LLM-style token streams.

```js
const res = await fetch('https://localhost:7080/api/claims/export');   // e.g. NDJSON, one claim per line
const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
let buffer = '';
while (true) {
  const { value, done } = await reader.read();
  if (done) break;
  buffer += value;
  const lines = buffer.split('\n');
  buffer = lines.pop();                         // keep the incomplete last line
  for (const line of lines) if (line) renderRow(JSON.parse(line));
}
```

`for await (const chunk of res.body)` also works in Node and Firefox; check browser support (caniuse / MDN) before relying on it elsewhere. Server-sent events (`EventSource`) are an alternative for server push.

## 15. Practice

**1. Write `getPendingTotal()` that fetches claims and returns the pending total formatted in INR.**

```js
// Solution
async function getPendingTotal() {
  const res = await fetch('https://localhost:7080/api/claims');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const claims = await res.json();
  const total = claims.filter(c => c.status === 'Pending').reduce((s, c) => s + c.amount, 0);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(total);
}
// → "₹1,35,000.00" with the sample data
```

**2. Why does this never show "Not found"? Fix it.**

```js
try {
  const claim = await fetch('/api/claims/9999').then(r => r.json());
} catch { showError('Not found'); }
```

```js
// Solution: fetch fulfils on 404; check ok and status.
const res = await fetch('/api/claims/9999');
if (res.status === 404) showError('Not found');
else if (!res.ok) showError(`Error ${res.status}`);
else render(await res.json());
```

**3. Build the URL for `status=Settled` and `hospital=Apollo Plus`.**

```js
// Solution
const url = new URL('https://localhost:7080/api/claims');
url.search = new URLSearchParams({ status: 'Settled', hospital: 'Apollo Plus' });
console.log(url.href);   // → https://localhost:7080/api/claims?status=Settled&hospital=Apollo+Plus
```

**4. The upload returns 400 "missing boundary". What is wrong?**

```js
fetch(url, { method: 'POST', headers: { 'Content-Type': 'multipart/form-data' }, body: formData });
```

```js
// Solution: remove the Content-Type header; the browser adds it with the boundary.
fetch(url, { method: 'POST', body: formData });
```

**5. Approve claim 1002 with a 5-second timeout and map ProblemDetails to a message.**

```js
// Solution
async function approve(id, approvedAmount) {
  const res = await fetch(`https://localhost:7080/api/claims/${id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ approvedAmount }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const problem = await res.json().catch(() => null);
    throw new Error(problem?.detail ?? problem?.title ?? `HTTP ${res.status}`);
  }
  return res.json();
}
```

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `fetch` returns a promise of a `Response`; reading the body (`json()`, `text()`) is a second async step, allowed once.
- `fetch` rejects only on network failure, CORS or abort; always check `res.ok` / `res.status`.
- Send JSON with `JSON.stringify` and `Content-Type: application/json`; for `FormData` let the browser set the header.
- Build query strings with `URL` / `URLSearchParams`, path segments with `encodeURIComponent`.
- Send `Authorization: Bearer <token>`; 401 means log in again, 403 means not allowed.
- Parse ASP.NET Core ProblemDetails (`title`, `detail`, `status`, `errors`) into a custom `ApiError`.
- There is no default timeout: use `AbortSignal.timeout`.
- Retry only idempotent requests and transient statuses, with backoff and `Retry-After`.
- CORS is enforced by the browser; JSON and `Authorization` trigger preflights; configure `AddCors` + `UseCors` on the API.
- Centralise base URL, headers, timeouts and error mapping in one `apiClient` module.

**Cheat sheet**

```js
const res = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify(data),
  signal: AbortSignal.timeout(5000),
  credentials: 'include',            // only if cookies are needed cross-origin
});
if (!res.ok) throw new ApiError(res.status, await res.json().catch(() => null));
const json = res.status === 204 ? null : await res.json();

const u = new URL('/api/claims', 'https://localhost:7080');
u.searchParams.set('status', 'Pending');

const form = new FormData(formEl); fetch(url, { method: 'POST', body: form });

// Errors: TypeError (network/CORS), AbortError, TimeoutError, SyntaxError (bad JSON)
```

**Checklist**

- [ ] GET and parse claims, checking `res.ok`
- [ ] Explain which situations make `fetch` reject
- [ ] POST JSON with the right headers and handle 201 + `Location`
- [ ] Build a query string with `URLSearchParams`
- [ ] Add a bearer token and handle 401 vs 403
- [ ] Turn a ProblemDetails response into field errors on a form
- [ ] Add a timeout and a user cancel with `AbortSignal.any`
- [ ] Upload a file with `FormData` without setting `Content-Type`
- [ ] Explain a CORS preflight and configure `AddCors` / `UseCors`
- [ ] Write an `apiClient` wrapper

**Interview questions (short answers)**

1. **Does `fetch` reject on a 404?** No; it fulfils with `ok: false`. It rejects only on network errors, CORS failures and aborts.
2. **Why are there two awaits?** The first resolves when headers arrive; the body is read and parsed separately by `json()`/`text()`.
3. **Can you read a response body twice?** No; use `res.clone()` before the first read.
4. **How do you send JSON?** `body: JSON.stringify(obj)` with `Content-Type: application/json`.
5. **Why not set `Content-Type` for `FormData`?** The browser must add the multipart boundary itself.
6. **How do you add a timeout?** `signal: AbortSignal.timeout(ms)`; it rejects with a `TimeoutError`.
7. **What is ProblemDetails?** ASP.NET Core's standard error body (RFC 9457) with `type`, `title`, `status`, `detail`, and `errors` for validation.
8. **401 vs 403?** 401: not authenticated (missing/expired token). 403: authenticated but not permitted.
9. **What is a CORS preflight?** An `OPTIONS` request the browser sends before non-simple requests to ask the server which origins, methods and headers are allowed.
10. **Why does Postman work when the browser gets a CORS error?** CORS is enforced only by browsers.
11. **What does `credentials: 'include'` require on the server?** `Access-Control-Allow-Credentials: true` and a specific allowed origin, not `*`.
12. **Which requests are safe to retry?** Idempotent ones (GET, PUT, DELETE) on network errors or 408/429/5xx-gateway statuses.
13. **fetch vs Axios?** fetch is built in and lower level; Axios adds auto-JSON, rejection on HTTP errors, interceptors, timeouts and upload progress.
14. **How do you stream a response?** Read `res.body` (a `ReadableStream`) with a reader, optionally piped through `TextDecoderStream`.
