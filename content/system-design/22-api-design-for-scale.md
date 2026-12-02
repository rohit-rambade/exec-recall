# API Design for Scale

An API is a contract that outlives the code behind it, so the decisions you make about its shape decide how far the system can scale and change. This page covers choosing REST, gRPC or GraphQL, resource modelling, pagination at scale, idempotency keys, versioning, API gateways and the BFF pattern, long-running operations, bulk endpoints, payload size and the rules for staying backwards compatible.

## 1. REST vs gRPC vs GraphQL

Most systems use more than one style: REST at the public edge, gRPC between internal services, and sometimes GraphQL for a rich front end.

| Aspect | REST (JSON over HTTP) | gRPC (Protobuf over HTTP/2) | GraphQL |
| --- | --- | --- | --- |
| Contract | OpenAPI (optional, often drifts) | `.proto` file, strongly typed, code-generated | Schema (SDL), strongly typed |
| Payload | JSON text, human-readable | Binary Protobuf, small and fast to parse | JSON, shaped by the client query |
| Transport | HTTP/1.1 or HTTP/2 | HTTP/2 required (streams, multiplexing) | Usually HTTP POST to one endpoint |
| Streaming | Not native (SSE, WebSockets bolt-ons) | Unary, server, client and bidirectional streaming | Subscriptions (usually WebSockets) |
| Caching | Excellent: HTTP caches, CDNs, ETags | Poor: POST-like, no HTTP caching | Hard: one URL, varied queries (persisted queries help) |
| Over/under-fetching | Common (fixed resource shapes) | Fixed messages | Client asks for exactly the fields it needs |
| Browser support | Native | Needs gRPC-Web proxy | Native |
| Best for | Public APIs, CRUD, cacheable reads | Internal service-to-service, low latency, polyglot | Aggregating many sources for varied UIs |
| Main risks | Chatty clients, versioning drift | Debuggability, load balancing of long-lived HTTP/2 connections | Expensive queries (need depth/cost limits), N+1 resolvers |

**Rule of thumb for interviews:** "REST for public and partner APIs because it is cacheable and universally understood; gRPC internally where latency and strong contracts matter; GraphQL only if many clients need different shapes of the same data." See the "gRPC Services" and "GraphQL with Hot Chocolate" pages in the Web API section for implementation detail.

## 2. Resource Modelling

Good resource design makes an API predictable, cacheable and easy to evolve.

- **Nouns, not verbs.** `POST /claims`, not `POST /createClaim`. Actions that don't fit CRUD become sub-resources or state transitions: `POST /claims/1007/approval`.
- **Plural collections, stable IDs.** `/claims/{claimId}`. Prefer opaque IDs (`clm_01HZX...`) over sequential integers on public APIs so they are not guessable and you can change the generator later.
- **Shallow nesting.** `/policies/POL-1001/claims` is fine; `/members/7/policies/POL-1001/claims/1007/documents/3` is not. After one level, address the child directly: `/documents/3`.
- **Use HTTP semantics.** `GET` safe and cacheable, `PUT`/`DELETE` idempotent, `POST` neither (unless you add idempotency keys, Section 5), `PATCH` for partial updates.
- **Model state machines explicitly.** A claim moves `Submitted -> UnderReview -> Approved -> Settled`. Expose transitions as actions that validate the current state, not a free-form `PATCH { "status": "Settled" }`.
- **Design for the client's use case, not the table.** One endpoint returning a claim with its line items avoids three round trips; the database shape is an implementation detail.

```http
GET /v1/claims/clm_01HZX4 HTTP/1.1
Accept: application/json

HTTP/1.1 200 OK
ETag: "c-42"
Content-Type: application/json

{
  "id": "clm_01HZX4",
  "policyId": "POL-1001",
  "status": "UnderReview",
  "amount": { "value": 1250.00, "currency": "INR" },
  "submittedAt": "2026-11-30T09:15:00Z",
  "links": { "approve": "/v1/claims/clm_01HZX4/approval" }
}
```

Money as a value plus currency (or minor units as an integer), timestamps in UTC ISO 8601, and enums as strings are small choices that prevent large bugs.

## 3. Pagination at Scale

Any endpoint that returns a list must be paginated from day one. Adding pagination later is a breaking change.

### Offset pagination

```http
GET /v1/claims?offset=40000&limit=20
```

```sql
SELECT * FROM Claims ORDER BY SubmittedAt DESC, ClaimId DESC
OFFSET 40000 ROWS FETCH NEXT 20 ROWS ONLY;
```

The database still reads and discards the first 40,000 rows, so deep pages get slower. Rows inserted while the user pages cause duplicates or skipped items. It is fine for admin screens with small data and "jump to page 7" UIs.

### Cursor (keyset) pagination

The cursor encodes the sort key of the last item seen. The next query seeks directly to it using an index.

```sql
-- cursor decodes to (SubmittedAt = '2026-11-30T09:15:00Z', ClaimId = 1007)
SELECT TOP (20) * FROM Claims
WHERE SubmittedAt < @lastSubmittedAt
   OR (SubmittedAt = @lastSubmittedAt AND ClaimId < @lastClaimId)
ORDER BY SubmittedAt DESC, ClaimId DESC;
```

```json
{
  "items": [ "...20 claims..." ],
  "nextCursor": "eyJzIjoiMjAyNi0xMS0zMFQwOToxNTowMFoiLCJpZCI6MTAwN30",
  "hasMore": true
}
```

| Aspect | Offset | Cursor (keyset) |
| --- | --- | --- |
| Cost of page N | O(offset + limit), grows with depth | O(log n + limit) with an index on the sort key |
| Stable under inserts | No (duplicates/skips) | Yes |
| Jump to arbitrary page | Yes | No (next/previous only) |
| Total count | Easy but expensive (`COUNT(*)`) | Usually omitted or approximated |
| Works across shards | Painful | Natural (cursor per shard, or a global sort key) |

Rules: always include a unique tie-breaker (the ID) in the sort; make cursors opaque (Base64 of JSON, optionally signed) so clients don't build them; cap `limit` on the server (for example max 100). The "Filtering, Sorting & Pagination" page in the Web API section shows the ASP.NET Core implementation.

## 4. Filtering, Sorting and Partial Responses

```http
GET /v1/claims?status=UnderReview&policyId=POL-1001&submittedAfter=2026-11-01&sort=-submittedAt&fields=id,status,amount
```

- **Allow-list filters and sort fields.** Each one must be backed by an index (see "Indexing & Storage Engines"), otherwise a single query can scan the table.
- **Partial responses** (`fields=`) cut payload size for mobile clients. GraphQL makes this the default; in REST it is opt-in.
- **Expansion** (`expand=lineItems`) lets clients fetch related data in one call without making it the default.
- **Search is a different system.** Full-text and faceted queries belong in a search index ("Search Systems"), not in ever-more-complex SQL filters.

## 5. Idempotency Keys for POST

Networks fail after the server has done the work but before the client sees the response. The client retries, and without protection you create two claims or charge a card twice. `GET`, `PUT` and `DELETE` are idempotent by definition; `POST` is not, so you make it idempotent with a client-generated key.

```mermaid
sequenceDiagram
    participant C as Client
    participant API as API
    participant R as Redis
    participant DB as Database
    C->>API: POST /claims, Idempotency-Key: k1
    API->>R: SET idem:k1 "in-progress" NX EX 86400
    R-->>API: OK (first time)
    API->>DB: insert claim
    API->>R: SET idem:k1 {201, body}
    API--xC: response lost
    C->>API: retry POST /claims, Idempotency-Key: k1
    API->>R: GET idem:k1
    R-->>API: stored 201 + body
    API-->>C: 201 (same body, no new claim)
```

**Rules**

- Key is a client-generated UUID per logical operation, sent in an `Idempotency-Key` header.
- Store the key with a hash of the request body. Same key with a different body returns `422` (or `409`): the client has a bug.
- If the first request is still running, return `409 Conflict` (or wait briefly) instead of running it twice.
- Keep keys for a bounded window (24 hours is common) using a TTL.
- Scope keys per client/tenant so one caller cannot replay another's result.
- The strongest form stores the key in the **same database transaction** as the business write (a unique index on `IdempotencyKey`). Redis is fast but is a separate store, so there is a tiny window where the DB commit succeeds and the Redis write fails.

**C# middleware sketch (Redis)**

```csharp
public sealed class IdempotencyMiddleware(RequestDelegate next, IConnectionMultiplexer redis)
{
    private static readonly TimeSpan Ttl = TimeSpan.FromHours(24);

    public async Task InvokeAsync(HttpContext ctx)
    {
        if (!HttpMethods.IsPost(ctx.Request.Method) ||
            !ctx.Request.Headers.TryGetValue("Idempotency-Key", out var key))
        {
            await next(ctx);
            return;
        }

        var tenant = ctx.User.FindFirst("tenant_id")?.Value ?? "anon";
        var redisKey = $"idem:{tenant}:{key}";
        var db = redis.GetDatabase();

        ctx.Request.EnableBuffering();
        var bodyHash = Convert.ToHexString(await SHA256.HashDataAsync(ctx.Request.Body));
        ctx.Request.Body.Position = 0;

        // Claim the key atomically. Only the first request wins.
        var claimed = await db.StringSetAsync(redisKey,
            JsonSerializer.Serialize(new StoredResult("in-progress", bodyHash, 0, null)),
            Ttl, When.NotExists);

        if (!claimed)
        {
            var existing = JsonSerializer.Deserialize<StoredResult>((string)(await db.StringGetAsync(redisKey))!)!;
            if (existing.BodyHash != bodyHash) { ctx.Response.StatusCode = 422; return; }
            if (existing.State == "in-progress") { ctx.Response.StatusCode = 409; return; }

            ctx.Response.StatusCode = existing.StatusCode;       // replay the stored response
            ctx.Response.ContentType = "application/json";
            ctx.Response.Headers["Idempotent-Replayed"] = "true";
            await ctx.Response.WriteAsync(existing.Body ?? "");
            return;
        }

        // Capture the response so we can store it.
        var original = ctx.Response.Body;
        using var buffer = new MemoryStream();
        ctx.Response.Body = buffer;
        try
        {
            await next(ctx);
            buffer.Position = 0;
            var body = await new StreamReader(buffer).ReadToEndAsync();

            if (ctx.Response.StatusCode < 500)                   // don't cache server errors: allow retry
                await db.StringSetAsync(redisKey, JsonSerializer.Serialize(
                    new StoredResult("done", bodyHash, ctx.Response.StatusCode, body)), Ttl);
            else
                await db.KeyDeleteAsync(redisKey);

            buffer.Position = 0;
            await buffer.CopyToAsync(original);
        }
        catch
        {
            await db.KeyDeleteAsync(redisKey);                   // release so the client can retry
            throw;
        }
        finally { ctx.Response.Body = original; }
    }

    private sealed record StoredResult(string State, string BodyHash, int StatusCode, string? Body);
}
```

This is a sketch: production code also stores response headers (such as `Location`), limits body size, and handles the in-progress entry outliving a crashed instance (a shorter TTL for the in-progress state).

## 6. Versioning Strategies

| Strategy | Example | Pros | Cons |
| --- | --- | --- | --- |
| URL path | `/v1/claims` | Obvious, easy routing and caching, easy to test in a browser | Version is part of the resource URL |
| Query string | `/claims?api-version=2026-11-01` | Easy to add; Azure uses date-based versions this way | Easy to forget; caches must include the query |
| Header | `Api-Version: 2` | Clean URLs | Invisible, harder to test and cache (`Vary`) |
| Media type | `Accept: application/vnd.acme.claim.v2+json` | Per-representation versioning, purist REST | Complex for clients and tooling |

Practical guidance:

- **Avoid breaking changes so you rarely need a new version.** Additive changes (new optional fields, new endpoints) don't need one.
- When you must break, run v1 and v2 side by side, publish a deprecation date, send `Deprecation` and `Sunset` headers, and measure who still calls v1 before removing it.
- Version the **contract**, not each service deployment. Internal gRPC services evolve the `.proto` compatibly instead (never reuse field numbers).

The "API Versioning" page in the Web API section covers `Asp.Versioning` setup.

## 7. API Gateway and Backend for Frontend (BFF)

An **API gateway** is the single entry point in front of many services. It handles cross-cutting concerns so each service does not reimplement them.

| Responsibility | What it does |
| --- | --- |
| Routing | `/claims/*` to Claims service, `/policies/*` to Policy service; canary and blue-green splits |
| Authentication | Validates JWTs/API keys once at the edge, forwards identity claims |
| Rate limiting and quotas | Per API key, per tenant (see "Rate Limiting & Throttling") |
| TLS termination | Offloads certificates from services |
| Aggregation | Calls several services and merges responses for one client request |
| Transformation | Header/payload rewriting, protocol translation (REST to gRPC) |
| Observability | Access logs, metrics, trace ID injection |
| Caching and compression | Response caching for public GETs, gzip/Brotli |

Options: Azure API Management, Azure Application Gateway (L7 load balancing plus WAF, not a full gateway), YARP (a .NET reverse proxy library), Kong, AWS API Gateway, Envoy, NGINX.

**Gateway pitfalls:** it becomes a bottleneck and single point of failure if not scaled horizontally, and it becomes a "smart pipe" monolith if business logic leaks into it. Keep business rules in services.

A **BFF** is a gateway per client type. The mobile app, the web portal and partner integrations need different shapes and different auth flows, so each gets its own thin backend owned by that front-end team.

```mermaid
graph LR
    Mobile["Mobile app"] --> BFFM["Mobile BFF"]
    Web["Web portal"] --> BFFW["Web BFF"]
    Partner["Partner systems"] --> GW["Public API gateway"]
    BFFM --> Claims["Claims service"]
    BFFM --> Policy["Policy service"]
    BFFW --> Claims
    BFFW --> Policy
    BFFW --> Docs["Document service"]
    GW --> Claims
    GW --> Policy
```

The Web BFF can also hold the session cookie and exchange it for tokens, keeping access tokens out of the browser (a common security pattern for SPAs).

## 8. Long-Running Operations

Never hold an HTTP request open for work that takes more than a few seconds (OCR of claim documents, report generation, bulk imports). Timeouts at the load balancer, gateway and client will cut it off, and the caller will retry.

**Pattern: 202 Accepted + status endpoint**

```mermaid
sequenceDiagram
    participant C as Client
    participant API as API
    participant Q as Queue
    participant W as Worker
    C->>API: POST /v1/claims/clm_1/assessments
    API->>Q: enqueue job op_9
    API-->>C: 202 Accepted, Location: /v1/operations/op_9
    W->>Q: dequeue op_9
    W->>W: process (minutes)
    C->>API: GET /v1/operations/op_9
    API-->>C: 200 status=running, Retry-After: 5
    W->>API: mark op_9 succeeded
    C->>API: GET /v1/operations/op_9
    API-->>C: 200 status=succeeded, resultUrl
```

```http
HTTP/1.1 202 Accepted
Location: /v1/operations/op_9
Retry-After: 5

{ "id": "op_9", "status": "queued", "createdAt": "2026-12-02T10:00:00Z" }
```

**Webhooks** remove polling: the client registers a callback URL and the server POSTs when the job finishes. Webhook rules: sign payloads (HMAC with a shared secret) so receivers can verify them, include an event ID so receivers can deduplicate, retry with backoff on failure, and still offer the status endpoint as a fallback because webhooks get lost.

Other options: Server-Sent Events or WebSockets/SignalR for live progress in a UI.

## 9. Bulk Endpoints

One request per item does not scale for partners uploading 10,000 claims.

```text
10,000 items, one request each, 50 ms round trip, sequential:
  10,000 x 50 ms = 500,000 ms = 500 s (over 8 minutes)
Batches of 500 items:
  10,000 / 500 = 20 requests; 20 x (50 ms + ~200 ms processing) = 5,000 ms = 5 s
```

Design rules:

- Cap the batch size (for example 500 items or 5 MB) and reject larger batches with `413`.
- Return **per-item results**; a batch is rarely all-or-nothing.
- Make large batches asynchronous (Section 8) and accept a file upload to blob storage plus a job ID for very large imports.
- Use an idempotency key per batch, or per item.

```json
{
  "results": [
    { "index": 0, "status": 201, "id": "clm_01" },
    { "index": 1, "status": 422, "error": { "code": "POLICY_EXPIRED", "message": "Policy POL-2002 expired on 2026-10-01" } }
  ]
}
```

HTTP has `207 Multi-Status` for this; many APIs simply return `200` with per-item statuses. Be consistent and document it.

## 10. Compression and Payload Size

- **Compress responses** with Brotli or gzip (`Accept-Encoding`). JSON typically compresses by 70 to 90 percent. Skip tiny responses (CPU cost exceeds the saving) and already-compressed content (images, video).
- **Beware compression over TLS with secrets in the body** (BREACH-style attacks); avoid compressing responses that mix secrets with attacker-controlled input.
- **Set request size limits** at the gateway and server; reject oversized uploads early.
- **Don't send files through the API.** Issue a pre-signed URL (SAS token on Azure Blob Storage, presigned URL on S3) and let the client upload directly (see "Blob & Object Storage").
- **Trim payloads:** partial responses, pagination, no null-padding, short but clear field names. For internal high-volume calls, Protobuf can be 3 to 10 times smaller than JSON (varies by data).

```text
A list endpoint returns 100 items x 2 KB = 200 KB uncompressed.
At 1,000 requests/s that is 200 KB x 1,000 = 200,000 KB/s = ~200 MB/s = ~1.6 Gbit/s egress.
With 80% compression: 40 KB per response, ~40 MB/s = ~320 Mbit/s.
```

## 11. Backwards Compatibility Rules

Clients you don't control (mobile apps that never update, partner integrations) will call your API for years.

**Safe (non-breaking) changes**

- Adding a new endpoint.
- Adding an optional request field or query parameter with a sensible default.
- Adding a response field (clients must ignore unknown fields: the "tolerant reader" rule).
- Adding a new value to an enum **only if** clients were told to handle unknown values.
- Relaxing validation (accepting more).

**Breaking changes (need a new version or a migration plan)**

- Removing or renaming a field, endpoint or query parameter.
- Changing a field's type or format (`"amount": 1250` to `"amount": "1250.00"`).
- Making an optional field required, or tightening validation.
- Changing default behaviour, sort order, or pagination semantics.
- Changing error codes clients branch on.
- Changing the meaning of a field without changing its name (the worst kind: it silently corrupts data).

Use **contract tests** (consumer-driven contracts such as Pact, or OpenAPI diff tools in CI) to catch breaking changes before release.

## 12. Errors and Consistency Across the API

- Use one error format everywhere: RFC 9457 Problem Details (`application/problem+json`) with a stable machine-readable `code`.
- Return the right status: `400` malformed, `401` unauthenticated, `403` forbidden, `404` not found, `409` conflict/state, `412` ETag mismatch, `422` validation, `429` rate limited, `503` overloaded (with `Retry-After`).
- Use **ETags and `If-Match`** for optimistic concurrency on updates, so two adjusters editing the same claim don't overwrite each other.
- Include a correlation/trace ID in every response so support can find the request in logs (see "Observability & Reliability").

```json
{
  "type": "https://api.example.com/errors/policy-expired",
  "title": "Policy has expired",
  "status": 422,
  "code": "POLICY_EXPIRED",
  "traceId": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
}
```

**Related Web API pages:** "Controllers & Routing", "Returning Responses & Status Codes", "Error Handling", "Filtering, Sorting & Pagination", "API Versioning", "Rate Limiting", "Caching", "gRPC Services", "GraphQL with Hot Chocolate", "Performance".

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- REST at the edge (cacheable, universal), gRPC internally (fast, typed), GraphQL for client-shaped aggregation.
- Model resources around client use cases and explicit state transitions, not database tables.
- Paginate every list from day one; prefer cursor (keyset) pagination for large or changing data.
- Make `POST` safe to retry with idempotency keys; store the result and replay it.
- Most changes should be additive; a new version is a last resort with a deprecation plan.
- Gateways own cross-cutting concerns (auth, rate limits, routing); keep business logic in services.
- Long work returns `202 Accepted` with a status URL; webhooks are an optimisation, not a replacement.
- Bulk endpoints return per-item results and have size caps.
- Files go to blob storage via pre-signed URLs, not through the API.

**Cheat sheet**

```text
Style        : public = REST, internal = gRPC, varied UIs = GraphQL (+ cost limits)
Lists        : cursor = base64(lastSortKey, lastId); max limit 100; index the sort
Retry safety : GET/PUT/DELETE idempotent; POST + Idempotency-Key (24h TTL, body hash)
Versioning   : additive changes free; breaking -> /v2 + Deprecation/Sunset headers
Gateway      : routing, authN, rate limit, TLS, aggregation; no business rules
BFF          : one thin backend per client type, owned by that front-end team
Long jobs    : 202 + Location: /operations/{id} + Retry-After; webhooks signed (HMAC)
Bulk         : cap size, per-item results, async for large, idempotency per batch
Payload      : Brotli/gzip, fields=, pre-signed URLs for files, request size limits
Errors       : Problem Details + stable code + traceId; 409/412/422/429/503 used precisely
```

**Checklist**

- [ ] Compare REST, gRPC and GraphQL and pick one for a given scenario
- [ ] Explain why offset pagination degrades and write a keyset query
- [ ] Describe the idempotency key flow including the in-progress and mismatched-body cases
- [ ] List safe vs breaking API changes
- [ ] Name five API gateway responsibilities and two gateway pitfalls
- [ ] Draw the BFF pattern and explain when it is worth it
- [ ] Design a 202 Accepted + status endpoint flow
- [ ] Design a bulk endpoint response with per-item errors
- [ ] Explain pre-signed URLs for uploads

**Interview questions (short answers)**

1. **When would you choose gRPC over REST?** For internal service-to-service calls needing low latency, streaming and strongly typed contracts across languages; REST stays at the public edge.
2. **What is wrong with offset pagination at scale?** The database scans and discards all skipped rows, so deep pages are slow, and concurrent inserts cause duplicates or gaps.
3. **How does cursor pagination work?** The cursor encodes the last row's sort key plus ID; the next query uses `WHERE (key, id) < (last)` with an index, so each page costs the same.
4. **How do you make POST idempotent?** Client sends an `Idempotency-Key`; the server atomically records it, processes once, stores the response, and replays it for retries with the same key.
5. **What if the same idempotency key arrives with a different body?** Reject it (422 or 409); it is a client bug, not a retry.
6. **Which versioning strategy do you prefer?** URL path versioning for public APIs because it is explicit and cache-friendly, combined with avoiding breaking changes so versions are rare.
7. **Name some breaking changes.** Removing/renaming fields, changing types, making a field required, changing defaults or error codes.
8. **What does an API gateway do?** Routing, authentication, rate limiting, TLS termination, aggregation, transformation and observability at a single entry point.
9. **What is a BFF?** A backend per client type (mobile, web) that shapes data and auth for that client, owned by the front-end team.
10. **How do you handle a request that takes five minutes?** Return `202 Accepted` with a status URL, process in a background worker from a queue, and optionally notify by webhook.
11. **How do you secure webhooks?** HMAC-sign payloads, include timestamps to block replays, use HTTPS, and include event IDs so receivers can deduplicate.
12. **How would you design a bulk create endpoint?** Cap the batch size, validate per item, return per-item statuses, go async for large batches, and use idempotency keys.
13. **How do you reduce payload size?** Compression, partial responses, pagination, Protobuf internally, and pre-signed URLs for files.
14. **What is the tolerant reader principle?** Clients ignore unknown fields and handle unknown enum values, so servers can add fields without breaking them.
