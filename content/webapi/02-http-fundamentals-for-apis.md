# HTTP Fundamentals for APIs

The HTTP knowledge every API developer needs: the shape of requests and responses, methods and their safety/idempotency, status codes and when to use each, the important headers, content negotiation, JSON conventions and REST URL design. Examples use the ClaimsApi routes.

## 1. Request and Response Anatomy

HTTP is a text-based request/response protocol. The client sends a **request**; the server answers with exactly one **response**.

**Request** = request line + headers + blank line + optional body

```http
POST /api/claims?notify=true HTTP/1.1
Host: localhost:5080
Content-Type: application/json
Accept: application/json
Authorization: Bearer eyJhbGciOiJIUzI1NiIs...
Content-Length: 75

{"policyId":1,"hospitalId":1,"claimDate":"2025-10-01","amount":18000}
```

| Part | Example | Notes |
| --- | --- | --- |
| Method | `POST` | What to do |
| Path | `/api/claims` | Which resource |
| Query string | `?notify=true` | Optional key/value options after `?`, joined with `&` |
| Version | `HTTP/1.1` | HTTP/2 and HTTP/3 use binary framing but keep the same semantics |
| Headers | `Content-Type: application/json` | Metadata, case-insensitive names |
| Body | JSON | Present on POST/PUT/PATCH; normally absent on GET/DELETE |

**Response** = status line + headers + blank line + optional body

```http
HTTP/1.1 201 Created
Content-Type: application/json; charset=utf-8
Location: http://localhost:5080/api/claims/1008
Date: Sat, 29 Nov 2025 10:15:00 GMT

{"claimId":1008,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"City Care","claimDate":"2025-10-01","amount":18000,"approvedAmount":null,"status":"Pending"}
```

**URL parts**

```text
https://api.example.com:443/api/claims/1001?include=policy#top
\___/   \_____________/\__/\______________/\_____________/\__/
scheme       host      port      path           query     fragment (never sent to server)
```

In ASP.NET Core all of this is available on `HttpContext.Request` (`Method`, `Path`, `Query`, `Headers`, `Body`) and `HttpContext.Response` (`StatusCode`, `Headers`, `Body`), though controllers and minimal APIs usually hide it behind model binding and result types.

## 2. HTTP Methods Mapped to Claims Operations

| Method | ClaimsApi route | Operation | Body in | Typical success |
| --- | --- | --- | --- | --- |
| `GET` | `/api/claims` | List claims (with filters) | No | 200 + array |
| `GET` | `/api/claims/1001` | Get one claim | No | 200 + object |
| `POST` | `/api/claims` | Create a claim | `CreateClaimRequest` | 201 + `Location` + object |
| `PUT` | `/api/claims/1002` | Replace the editable fields | `UpdateClaimRequest` | 204 (or 200 + object) |
| `PATCH` | `/api/claims/1002` | Change some fields | JSON Patch / partial JSON | 204 (or 200) |
| `DELETE` | `/api/claims/1002` | Delete a claim | No | 204 |
| `POST` | `/api/claims/1002/approve` | Business action (not CRUD) | `ApproveClaimRequest` | 200 + object |
| `HEAD` | `/api/claims/1001` | Same as GET but headers only | No | 200, no body |
| `OPTIONS` | `/api/claims` | Which methods are allowed; CORS preflight | No | 204 + `Allow` / CORS headers |

**PUT vs PATCH**

- **PUT** replaces the resource's state with the body you send. Missing fields mean "set to default", so clients must send everything.
- **PATCH** applies a partial change. Two common formats: **JSON Patch** (`application/json-patch+json`, a list of operations) and **JSON Merge Patch** (`application/merge-patch+json`, a partial object).

```http
PATCH /api/claims/1002
Content-Type: application/json-patch+json

[ { "op": "replace", "path": "/amount", "value": 110000 } ]
```

**POST for actions:** approving or rejecting a claim is a state transition with rules, not a field edit. `POST /api/claims/1002/approve` is clearer and safer than letting clients `PATCH` the `status` field directly.

**HEAD and OPTIONS:** ASP.NET Core does not auto-answer `HEAD` for controllers; add `[HttpHead]` if needed. `OPTIONS` is mostly seen as the browser's **CORS preflight**, handled by the CORS middleware.

## 3. Safe and Idempotent Methods

- **Safe:** does not change server state (read-only). Clients, crawlers and caches may call it freely.
- **Idempotent:** calling it N times has the same effect on the server as calling it once. Clients and proxies may **retry** it safely after a timeout.

| Method | Safe | Idempotent | Cacheable | Why |
| --- | --- | --- | --- | --- |
| GET | Yes | Yes | Yes | Read only |
| HEAD | Yes | Yes | Yes | Read only, no body |
| OPTIONS | Yes | Yes | No | Read only |
| PUT | No | **Yes** | No | Setting claim 1002 to the same state twice leaves the same result |
| DELETE | No | **Yes** | No | After the first call it is gone; later calls change nothing (may return 404) |
| POST | No | **No** | Rarely | Two POSTs create two claims (1008 and 1009) |
| PATCH | No | Not guaranteed | No | `{"op":"replace"}` is idempotent; an "increment" operation is not |

Idempotency is about **server state**, not the response: a second `DELETE /api/claims/1002` may return 404 instead of 204 and still be idempotent.

**Making POST safe to retry:** accept an `Idempotency-Key` header, store the key with the result, and return the stored result if the same key arrives again. Payment and claims-submission APIs commonly do this.

## 4. Status Codes

The three-digit status tells the client what happened before it reads the body.

| Family | Meaning | Who is at fault |
| --- | --- | --- |
| 1xx | Informational (`100 Continue`, `101 Switching Protocols` for WebSockets) | n/a |
| 2xx | Success | n/a |
| 3xx | Redirection or "use your cache" | n/a |
| 4xx | Client error: fix the request before retrying | Client |
| 5xx | Server error: the request may be fine; retry later may help | Server |

### The codes you must know

| Code | Name | When to use in ClaimsApi |
| --- | --- | --- |
| **200** | OK | Successful GET; PUT/PATCH/action that returns the updated claim |
| **201** | Created | POST created claim 1008; include `Location: /api/claims/1008` and the new object |
| **202** | Accepted | Request queued for background processing (e.g. bulk claim import); return a status URL |
| **204** | No Content | Successful DELETE, or PUT/PATCH when you return nothing |
| **301** | Moved Permanently | Resource URL changed for good (rare in APIs) |
| **302** | Found | Temporary redirect; mostly for browsers (login pages), avoid in APIs |
| **304** | Not Modified | Conditional GET with `If-None-Match` and the ETag still matches: no body sent |
| **400** | Bad Request | Malformed JSON, wrong types, validation failures (`amount: -5`) |
| **401** | Unauthorized | Not authenticated: missing, expired or invalid token. Really means "unauthenticated" |
| **403** | Forbidden | Authenticated but not allowed: a `Viewer` tries to approve a claim |
| **404** | Not Found | `GET /api/claims/9999`; also used to hide resources the user may not see |
| **405** | Method Not Allowed | `DELETE /api/claims` (route exists, method does not); include `Allow` header |
| **406** | Not Acceptable | Client `Accept`s only a format you cannot produce (if enabled) |
| **409** | Conflict | Request conflicts with current state: approving a claim that is already `Settled`; duplicate policy number; ETag concurrency clash (some APIs use 412) |
| **412** | Precondition Failed | `If-Match` ETag does not match the current version |
| **415** | Unsupported Media Type | Body sent as `text/plain` or XML when the endpoint only reads JSON |
| **422** | Unprocessable Content | Syntax fine but semantically invalid: `approvedAmount` greater than `amount`. Some teams use 400 for all validation |
| **429** | Too Many Requests | Rate limit hit; include `Retry-After` |
| **500** | Internal Server Error | Unhandled exception. Never leak stack traces in production |
| **502** | Bad Gateway | A gateway/proxy got a bad response from upstream |
| **503** | Service Unavailable | Overloaded, in maintenance, or a dependency (database) down; add `Retry-After` |
| **504** | Gateway Timeout | Proxy timed out waiting for the API |

**401 vs 403 (classic interview question)**

```http
POST /api/claims/1002/approve                    (no Authorization header)
HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer

POST /api/claims/1002/approve
Authorization: Bearer <token for a Viewer>
HTTP/1.1 403 Forbidden
```

**400 vs 422 vs 409**

- **400:** the request itself is wrong (bad JSON, missing required field, wrong type). ASP.NET Core's automatic validation returns 400.
- **422:** request is well-formed but a business rule rejects it. Optional; many APIs just use 400.
- **409:** the request is valid but clashes with the current **state** of the resource.

**What not to do:** return `200 OK` with `{"success": false, "error": "..."}`. Clients, monitoring and retries all rely on the status code.

## 5. Important Headers

| Header | Direction | Purpose | Example |
| --- | --- | --- | --- |
| `Content-Type` | Both | Format of the body being sent | `application/json; charset=utf-8` |
| `Accept` | Request | Formats the client can read | `application/json` |
| `Authorization` | Request | Credentials | `Bearer eyJ...` |
| `Location` | Response | URL of a newly created resource (201) or redirect target (3xx) | `/api/claims/1008` |
| `ETag` | Response | Version identifier of the representation | `W/"a1b2c3"` or `"a1b2c3"` |
| `If-None-Match` | Request | "Send only if changed" (GET); server answers 304 if ETag matches | `"a1b2c3"` |
| `If-Match` | Request | "Update only if still this version" (PUT/PATCH); 412 if not | `"a1b2c3"` |
| `Cache-Control` | Response | Caching rules | `no-store`, `private, max-age=60` |
| `Allow` | Response | Methods supported (with 405 or OPTIONS) | `GET, PUT, DELETE` |
| `Retry-After` | Response | Seconds (or date) to wait (429, 503) | `30` |
| `WWW-Authenticate` | Response | Auth scheme expected (with 401) | `Bearer error="invalid_token"` |
| `X-Correlation-Id` / `traceparent` | Both | Trace one request across services | W3C Trace Context |

**ETag and optimistic concurrency** (preview of a later page):

```http
GET /api/claims/1002
HTTP/1.1 200 OK
ETag: "v5"

PUT /api/claims/1002
If-Match: "v5"
Content-Type: application/json

{"hospitalId":2,"claimDate":"2025-09-02","amount":110000}

HTTP/1.1 412 Precondition Failed      (someone else updated it first, now "v6")
```

**Cache-Control values**

| Value | Meaning |
| --- | --- |
| `no-store` | Never cache (sensitive data such as claims and patient details) |
| `no-cache` | Cache but revalidate with the server every time (ETag) |
| `private, max-age=60` | Only the browser may cache, for 60 s |
| `public, max-age=3600` | Any cache (CDN, proxy) may cache for an hour (e.g. the hospitals list) |

## 6. Content Negotiation

The client says what it can read with `Accept`; the server picks a format it supports and declares it with `Content-Type`.

```http
GET /api/claims/1001
Accept: application/xml

HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8     (XML not configured: falls back to JSON)
```

- **Controllers:** output formatters decide. JSON (System.Text.Json) is the only one registered by default. Add XML with `builder.Services.AddControllers().AddXmlSerializerFormatters();`
- To return **406** instead of falling back to JSON: `AddControllers(o => o.ReturnHttpNotAcceptable = true)`.
- **Minimal APIs** always write JSON; no content negotiation is built in.
- **Request side:** `Content-Type` tells the server how to read the body. With `[ApiController]`, a body in an unsupported format gets **415**.
- `[Produces("application/json")]` and `[Consumes("application/json")]` restrict formats per controller or action.

## 7. JSON Conventions

ASP.NET Core uses **System.Text.Json** with the **web defaults**:

| Setting | Web default | Effect |
| --- | --- | --- |
| Property naming | camelCase | `ClaimId` → `"claimId"` |
| Property name matching on read | Case-insensitive | `"CLAIMID"` still binds |
| Numbers from strings | Allowed on read | `"amount":"45000"` binds to `decimal` |
| Enums | Numbers by default | `Status = Settled` → `3` unless you add `JsonStringEnumConverter` |
| Null values | Written | `"approvedAmount": null` |

Conventions ClaimsApi follows:

- camelCase property names; enums as **strings** (`"status":"Pending"`), configured on the **Model Binding** page.
- Dates as ISO 8601: `DateOnly` → `"2025-05-10"`, `DateTimeOffset` → `"2025-05-10T09:30:00+05:30"`. Prefer UTC or offsets over local `DateTime`.
- Money as JSON numbers (`45000`, `45000.50`) mapped to `decimal`; never `double`.
- Collections as top-level arrays for simple lists, or wrapped for paging:

```json
{
  "items": [ { "claimId": 1002, "status": "Pending" }, { "claimId": 1007, "status": "Pending" } ],
  "page": 1,
  "pageSize": 20,
  "totalCount": 2
}
```

- Errors as **ProblemDetails** (`application/problem+json`, RFC 9457):

```json
{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.5.1",
  "title": "One or more validation errors occurred.",
  "status": 400,
  "errors": { "Amount": [ "Amount must be greater than 0." ] },
  "traceId": "00-7d1c...-00"
}
```

## 8. REST URL Design Rules

| Rule | Good | Bad |
| --- | --- | --- |
| Use nouns, not verbs | `GET /api/claims` | `GET /api/getClaims` |
| Plural collection names | `/api/claims/1001` | `/api/claim/1001` |
| Lowercase, hyphens for multi-word | `/api/claim-documents` | `/api/ClaimDocuments`, `/api/claim_documents` |
| Hierarchy with nesting (one level) | `/api/policies/1/claims` | `/api/patients/101/policies/1/claims/1001/documents` |
| Filtering, sorting, paging in the query | `/api/claims?status=Pending&sort=-amount&page=2` | `/api/claims/pending/sorted-by-amount/page/2` |
| The method expresses the action | `DELETE /api/claims/1002` | `POST /api/claims/1002/delete` |
| Business actions as sub-resources | `POST /api/claims/1002/approve` | `PUT /api/claims/1002?action=approve` |
| No file extensions | `/api/claims/1001` + `Accept` | `/api/claims/1001.json` |
| Version explicitly | `/api/v1/claims` or header | Breaking changes with no version |

**Nesting guideline:** nest when the child only makes sense within the parent (`/api/policies/{policyId}/claims`). Keep a flat route for direct access too (`/api/claims/{id}`), because a claim ID is unique on its own.

**Query parameters for collections in ClaimsApi**

```text
GET /api/claims?status=Pending                       filter
GET /api/claims?status=Pending&status=Approved       multi-value filter
GET /api/claims?minAmount=50000&from=2025-01-01      range filters
GET /api/claims?sortBy=amount&desc=true              sorting
GET /api/claims?page=2&pageSize=20                   paging
```

## 9. HTTP/2 and HTTP/3 Briefly

| Version | Transport | Key features |
| --- | --- | --- |
| HTTP/1.1 | TCP, text | One request at a time per connection (browsers open ~6 connections) |
| HTTP/2 | TCP + TLS, binary frames | Multiplexing many requests on one connection, header compression (HPACK), required by gRPC |
| HTTP/3 | QUIC over UDP | No TCP head-of-line blocking, faster connection setup, better on mobile networks |

- Methods, status codes and headers are the same in every version; your controller code does not change.
- Kestrel supports all three. HTTP/1.1 and HTTP/2 are enabled by default on HTTPS endpoints; HTTP/3 needs TLS and is configured on the endpoint:

```csharp
builder.WebHost.ConfigureKestrel(k =>
    k.ListenAnyIP(7080, o =>
    {
        o.Protocols = HttpProtocols.Http1AndHttp2AndHttp3;
        o.UseHttps();
    }));
```

- Browsers only use HTTP/2 over TLS; that is one more reason to use HTTPS everywhere.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A request is method + URL + headers + optional body; a response is status + headers + optional body.
- GET reads, POST creates, PUT replaces, PATCH partially updates, DELETE removes; use POST for business actions like approve.
- Safe = no state change (GET, HEAD, OPTIONS). Idempotent = same effect if repeated (GET, PUT, DELETE, plus the safe ones). POST is neither.
- 2xx success, 4xx client error, 5xx server error. Never return 200 with an error inside.
- 201 + `Location` for creation; 204 for delete; 404 for missing; 409 for state conflicts.
- 401 means not authenticated; 403 means authenticated but not allowed.
- `Content-Type` describes the body you send; `Accept` says what you want back.
- JSON in ASP.NET Core is camelCase by default; errors use ProblemDetails (`application/problem+json`).
- URLs use plural nouns; filtering, sorting and paging go in the query string.

**Cheat sheet**

```text
GET    /api/claims                       200  list (filters in query)
GET    /api/claims/{id}                  200 / 404
POST   /api/claims                       201 + Location / 400
PUT    /api/claims/{id}                  204 / 400 / 404 / 412
PATCH  /api/claims/{id}                  204 / 400 / 404
DELETE /api/claims/{id}                  204 / 404 / 409
POST   /api/claims/{id}/approve          200 / 400 / 404 / 409 / 403

Safe:        GET HEAD OPTIONS
Idempotent:  GET HEAD OPTIONS PUT DELETE
Not either:  POST (PATCH depends)

Headers:  Content-Type  Accept  Authorization  Location  ETag  If-None-Match  If-Match
          Cache-Control  Allow  Retry-After  WWW-Authenticate
```

**Checklist**

- [ ] Draw the parts of an HTTP request and response
- [ ] Map each HTTP method to a ClaimsApi operation
- [ ] Explain safe vs idempotent with examples, and why POST is not idempotent
- [ ] Choose the right status code for create, delete, not found, validation error and conflict
- [ ] Explain 401 vs 403 and 400 vs 422 vs 409
- [ ] Explain `Content-Type` vs `Accept` and what happens with an unsupported format
- [ ] Use ETag with `If-None-Match` (304) and `If-Match` (412)
- [ ] Design URLs with plural nouns, nesting and query-string filters
- [ ] Describe what HTTP/2 and HTTP/3 add

**Interview questions (short answers)**

1. **What is the difference between PUT and PATCH?** PUT replaces the whole resource with the body; PATCH applies a partial change.
2. **What does idempotent mean?** Repeating the request has the same effect on server state as sending it once.
3. **Which methods are idempotent?** GET, HEAD, OPTIONS, PUT and DELETE. POST is not; PATCH is not guaranteed.
4. **What is a safe method?** One that does not modify server state: GET, HEAD, OPTIONS.
5. **What status code should a successful POST return?** 201 Created, with a `Location` header pointing to the new resource and usually its representation.
6. **401 vs 403?** 401: not authenticated (no or invalid credentials). 403: authenticated but lacking permission.
7. **When do you return 204?** Success with no body, typically DELETE or a PUT that returns nothing.
8. **When do you use 409 Conflict?** When the request clashes with the current state, e.g. approving an already settled claim or a duplicate unique value.
9. **What is 415?** Unsupported Media Type: the request body's `Content-Type` cannot be processed.
10. **What is content negotiation?** The server choosing the response format from the client's `Accept` header and the formatters it supports.
11. **What is an ETag used for?** Caching (conditional GET returning 304) and optimistic concurrency (conditional PUT returning 412).
12. **Why should URLs use nouns?** The HTTP method already expresses the action; the URL identifies the resource.
13. **How do you model a non-CRUD action like approving a claim?** As a POST to a sub-resource: `POST /api/claims/{id}/approve`.
14. **Is DELETE still idempotent if the second call returns 404?** Yes; idempotency concerns server state, not the response code.
15. **What does HTTP/2 improve over HTTP/1.1?** Multiplexing many requests over one connection and header compression; HTTP/3 moves to QUIC over UDP.
