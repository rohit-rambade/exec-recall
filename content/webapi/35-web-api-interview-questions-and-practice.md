# Web API Interview Questions & Practice

A revision page for the whole ASP.NET Core Web API section: short concept questions with answers, then realistic scenario questions built on ClaimsApi with model answers and code, and a final self-check list.

## 1. Concept Questions

**REST and HTTP**

1. **What is REST?** An architectural style for APIs built on resources identified by URLs, manipulated with standard HTTP methods, using stateless requests and representations such as JSON.
2. **What does "stateless" mean for a REST API?** Each request carries everything needed to process it (including auth); the server keeps no client session between requests.
3. **Which HTTP methods are safe and which are idempotent?** Safe (no state change): GET, HEAD, OPTIONS. Idempotent (repeat has the same effect): GET, HEAD, OPTIONS, PUT, DELETE. POST and PATCH are neither by default.
4. **PUT vs PATCH?** PUT replaces the whole resource with the representation sent; PATCH applies a partial change (e.g. JSON Patch or JSON Merge Patch).
5. **Which status code for a successful POST that creates a claim?** 201 Created with a `Location` header pointing to `/api/claims/{id}` and usually the created body.
6. **400 vs 422?** 400 for malformed or invalid input; 422 Unprocessable Content when the syntax is fine but semantics fail. ASP.NET Core uses 400 for validation by default.
7. **401 vs 403?** 401: not authenticated (missing/invalid token). 403: authenticated but not allowed.
8. **404 vs 409?** 404: resource does not exist. 409 Conflict: request conflicts with current state, e.g. approving an already approved claim.
9. **What does 204 No Content mean?** Success with no body, typical for DELETE or an update that returns nothing.
10. **How should URLs be designed?** Plural nouns for collections (`/api/claims`), ids for items (`/api/claims/1001`), nesting for relationships (`/api/policies/1/claims`), verbs only for actions that are not CRUD (`/approve`).

**Controllers, minimal APIs, routing and binding**

11. **Controllers vs minimal APIs?** Controllers group actions in classes with MVC features (filters, model binding conventions, `[ApiController]`); minimal APIs map lambdas or methods directly with less ceremony and slightly less overhead. Both are fully supported.
12. **What does `[ApiController]` do?** Requires attribute routing, returns automatic 400 ProblemDetails for invalid model state, infers binding sources (`[FromBody]` for complex types) and enables ProblemDetails for error codes.
13. **What is a route constraint?** A rule on a route parameter such as `{id:int}` that must match for the route to be selected; it is not input validation.
14. **Where does model binding look for values?** Route values, query string, headers, body (JSON), form and services, controlled by `[FromRoute]`, `[FromQuery]`, `[FromHeader]`, `[FromBody]`, `[FromForm]`, `[FromServices]`.
15. **`IActionResult` vs `ActionResult<T>` vs `TypedResults`?** `IActionResult` is untyped; `ActionResult<T>` lets you return `T` or a result and documents the type; `TypedResults` with `Results<T1,T2>` gives typed minimal API results that OpenAPI and tests can inspect.
16. **How do you organise minimal API endpoints?** Extension methods per feature (`MapClaimEndpoints`) and `MapGroup("/api/claims")` with shared metadata like `.RequireAuthorization()`.

**DI, middleware, filters, configuration**

17. **What are the DI lifetimes?** Singleton (one per app), Scoped (one per request), Transient (new every resolve).
18. **What lifetime does `DbContext` get by default?** Scoped, via `AddDbContext`.
19. **What is a captive dependency?** A longer-lived service holding a shorter-lived one (singleton holding a scoped `DbContext`), which then lives too long and can be shared across requests. Scope validation in Development throws for it.
20. **What are keyed services?** (.NET 8+) Multiple registrations of the same interface distinguished by a key, resolved with `[FromKeyedServices("key")]`.
21. **What is middleware?** Components in the request pipeline that each can handle the request, call `next`, and act on the response.
22. **Why does middleware order matter?** Each runs in registration order on the way in and reverse order on the way out; e.g. `UseAuthentication` must come before `UseAuthorization`, CORS before auth, exception handling first.
23. **Middleware vs filters?** Middleware sees every request and knows nothing about MVC; filters run inside MVC (or endpoint filters for minimal APIs) around specific actions with access to action arguments and results.
24. **Name the MVC filter types in order.** Authorization, resource, action, exception, result (exception filters handle exceptions from actions and action filters).
25. **What is the Options pattern?** Binding configuration sections to classes and injecting `IOptions<T>` (singleton snapshot), `IOptionsSnapshot<T>` (per request, reloads) or `IOptionsMonitor<T>` (singleton with change notifications).
26. **Configuration precedence?** appsettings.json, then appsettings.{Environment}.json, user secrets (Development), environment variables, command-line args; later sources win.

**EF Core and data**

27. **What is change tracking?** EF Core remembers loaded entities and their original values so `SaveChanges` can generate UPDATE/INSERT/DELETE for what changed.
28. **When use `AsNoTracking`?** For read-only queries: less memory and CPU, no accidental updates.
29. **What is the N+1 problem and how do you fix it?** One query for a list plus one per item for related data; fix with projection to DTOs, `Include`, or a single join.
30. **What are migrations?** Versioned C# classes describing schema changes, generated from model changes (`dotnet ef migrations add`) and applied with `database update`, scripts or bundles.
31. **Why use DTOs instead of returning entities?** Decouple the API contract from the database schema, avoid over-posting and cycles, hide internal fields, shape exactly what the client needs.
32. **What is over-posting?** A client sets properties it should not (e.g. `Status`) because the API binds directly to the entity; DTOs prevent it.
33. **How do you handle concurrent updates in EF Core?** Optimistic concurrency with a `rowversion` concurrency token; `SaveChanges` throws `DbUpdateConcurrencyException`, which you map to 409.

**Validation, errors, logging**

34. **How do you validate requests?** Data annotations with `[ApiController]`, FluentValidation, or built-in minimal API validation (`AddValidation()`, .NET 10), plus business-rule checks in services.
35. **What is ProblemDetails?** The RFC 9457 standard JSON error format (`type`, `title`, `status`, `detail`, `instance`, extensions) with content type `application/problem+json`.
36. **How do you handle exceptions globally?** `AddProblemDetails()` plus `UseExceptionHandler()` and an `IExceptionHandler` (.NET 8+) that maps exception types to status codes.
37. **What is structured logging?** Logging message templates with named placeholders (`"Claim {ClaimId} approved"`) so values are stored as searchable fields, not just text.
38. **Why not log with string interpolation?** It loses structure and always allocates; templates keep fields and are cheap when the level is disabled.

**Paging, OpenAPI, async**

39. **How do you paginate?** Query parameters (`page`, `pageSize` capped at a maximum, or a cursor), stable ordering, and metadata (total count or next link) in the body or headers.
40. **How is OpenAPI generated in .NET 9+?** Built in: `builder.Services.AddOpenApi()` and `app.MapOpenApi()`; add Scalar or Swagger UI separately if you want a UI.
41. **Why use async in an API?** Async I/O frees threads while waiting on the database or network, so the server handles more concurrent requests.
42. **Why pass `CancellationToken`?** To stop work (e.g. SQL queries) when the client disconnects or the request times out.

**Security**

43. **What is a JWT?** A signed token (header.payload.signature) carrying claims; the API validates issuer, audience, lifetime and signature without a database lookup.
44. **Role-based vs policy-based authorization?** Roles check membership (`[Authorize(Roles = "Admin")]`); policies combine requirements (roles, claims, custom handlers) under a name like `"CanApproveClaims"`.
45. **What is resource-based authorization?** Deciding access using the specific resource (e.g. the claim's hospital) via `IAuthorizationService.AuthorizeAsync(user, claim, policy)`.
46. **What is CORS?** A browser mechanism that lets a server allow cross-origin JavaScript calls via `Access-Control-Allow-*` headers; it does not protect non-browser clients.
47. **What is rate limiting and which algorithms exist?** Limiting requests per client/time to protect the service; built-in fixed window, sliding window, token bucket and concurrency limiters; rejections return 429.

**Versioning, caching, background work, HTTP clients**

48. **How do you version an API?** URL segment (`/api/v2/claims`), query string, header or media type, usually with the `Asp.Versioning` packages; version only for breaking changes.
49. **Output caching vs response caching vs HybridCache?** Response caching sets HTTP cache headers for clients/proxies; output caching stores responses on the server with tag-based invalidation; HybridCache (GA in .NET 9) caches data in memory plus a distributed cache with stampede protection.
50. **How do you run background work?** `BackgroundService`/`IHostedService` for long-running loops, creating a scope per unit of work for scoped services; a queue (Channel) for work triggered by requests.
51. **Why use `IHttpClientFactory`?** It pools handlers to avoid socket exhaustion and stale DNS, and centralises configuration and resilience (retries, timeouts, circuit breakers).

**Testing, health, deployment**

52. **What is `WebApplicationFactory`?** A test host that runs the real app in memory and gives an `HttpClient` for integration tests.
53. **Liveness vs readiness probes?** Liveness: is the process alive (restart if not). Readiness: can it serve traffic now, including dependencies (remove from load balancer if not).
54. **What are the three pillars of observability?** Logs, metrics and traces, correlated by trace id, typically collected with OpenTelemetry.
55. **How should migrations be applied in production?** Via an idempotent script or a migration bundle in the pipeline, not `Migrate()` at startup.
56. **What port does a .NET 8+ container listen on?** 8080 by default, running as a non-root user.
57. **Why configure forwarded headers?** Behind a proxy, so the app sees the real client IP and HTTPS scheme.

## 2. Scenario Questions

### 1. Design the claims approval endpoint

**Question:** Design `POST /api/claims/{id}/approve`. Only Pending claims can be approved; the approved amount must be > 0 and ≤ the claim amount; only Claims Officers or Admins may approve.

**Model answer:** Use an action-style sub-resource (approval is not a simple field update), a request DTO, the `CanApproveClaims` policy, and clear status codes: 200 with the updated claim, 400 for invalid amount, 404 for unknown claim, 409 for wrong state, 401/403 for auth.

```csharp
[HttpPost("{id:int}/approve")]
[Authorize(Policy = "CanApproveClaims")]
[ProducesResponseType<ClaimDto>(StatusCodes.Status200OK)]
[ProducesResponseType(StatusCodes.Status404NotFound)]
[ProducesResponseType(StatusCodes.Status409Conflict)]
public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request, CancellationToken ct)
{
    var result = await claimService.ApproveAsync(id, request, ct);
    return result switch
    {
        { IsNotFound: true }   => NotFound(),
        { IsConflict: true }   => Problem(statusCode: 409, title: "Claim is not Pending", detail: result.Error),
        { IsInvalid: true }    => ValidationProblem(new ValidationProblemDetails(result.Errors)),
        _                      => Ok(result.Value)
    };
}
```

```http
POST /api/claims/1002/approve
Authorization: Bearer <officer token>
Content-Type: application/json

{ "approvedAmount": 100000 }

HTTP/1.1 200 OK
{"claimId":1002,"policyNo":"POL-1001","patientName":"Ravi Kumar","hospitalName":"Lifeline","claimDate":"2025-09-02","amount":120000,"approvedAmount":100000,"status":"Approved"}
```

Mention: the rule lives in the service or entity (unit tested), concurrency is handled with a rowversion (scenario 10), an audit log records who approved, and a SignalR notification is sent after the commit.

### 2. Fix an N+1 query

**Question:** `GET /api/claims` takes 3 seconds with 500 claims. The SQL log shows hundreds of queries. The code:

```csharp
var claims = await db.Claims.ToListAsync(ct);
return claims.Select(c => new ClaimDto(c.ClaimId,
    db.Policies.Find(c.PolicyId)!.PolicyNo,
    db.Policies.Include(p => p.Patient).First(p => p.PolicyId == c.PolicyId).Patient!.Name,
    db.Hospitals.Find(c.HospitalId)!.Name,
    c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString())).ToList();
```

**Model answer:** It runs one query for claims plus up to three per claim (N+1, synchronous too). Project in a single query, add `AsNoTracking`-style read semantics (projection is untracked anyway) and paginate:

```csharp
return await db.Claims
    .OrderBy(c => c.ClaimId)
    .Skip((page - 1) * pageSize).Take(pageSize)
    .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
        c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
    .ToListAsync(ct);
```

EF Core translates the navigations into JOINs; one round trip. Verify with SQL logging and check indexes on `PolicyId` and `HospitalId`.

### 3. Endpoint returns 500 instead of 404

**Question:** `GET /api/claims/9999` returns 500 with a `NullReferenceException`. Why, and how do you fix it properly?

**Model answer:** The code assumes the claim exists (`FirstAsync`, or `FindAsync(...)` followed by property access). Fix: use `FirstOrDefaultAsync`/`FindAsync`, check for null and return 404. Then make errors consistent:

```csharp
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct) =>
    await claimService.GetByIdAsync(id, ct) is { } dto ? Ok(dto) : NotFound();
```

```csharp
builder.Services.AddProblemDetails();
builder.Services.AddExceptionHandler<GlobalExceptionHandler>();   // maps NotFoundException -> 404, etc.
app.UseExceptionHandler();
app.UseStatusCodePages();
```

Also: never return stack traces to clients in production; log the exception with its trace id and return a generic 500 ProblemDetails for truly unexpected errors. Add an integration test asserting 404 and `application/problem+json`.

### 4. Officers should see only their hospital's claims

**Question:** Claims Officers must see and approve only claims for their own hospital. Admins see everything. How do you secure this?

**Model answer:** Authentication proves who the user is; this is **data-level authorization**. Put the hospital id in the token (a `hospital_id` claim) and enforce it in two places: filter queries, and check the specific resource before changes.

```csharp
// Filter lists in the query
public IQueryable<Claim> VisibleClaims(ClaimsPrincipal user)
{
    if (user.IsInRole("Admin")) return db.Claims;
    var hospitalId = int.Parse(user.FindFirst("hospital_id")!.Value);
    return db.Claims.Where(c => c.HospitalId == hospitalId);
}
```

```csharp
// Resource-based authorization for single claims
public class SameHospitalRequirement : IAuthorizationRequirement;

public class SameHospitalHandler : AuthorizationHandler<SameHospitalRequirement, Claim>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx,
        SameHospitalRequirement req, Claim claim)
    {
        if (ctx.User.IsInRole("Admin") ||
            ctx.User.FindFirst("hospital_id")?.Value == claim.HospitalId.ToString())
            ctx.Succeed(req);
        return Task.CompletedTask;
    }
}

// In the controller or service
var auth = await authorizationService.AuthorizeAsync(User, claim, "SameHospital");
if (!auth.Succeeded) return NotFound();   // or Forbid(); 404 avoids revealing the claim exists
```

An EF Core global query filter using an injected current-user service is an alternative for the list side. Test with the fake auth handler for each role.

### 5. API is slow under load

**Question:** At 300 requests/second, p95 latency jumps from 80 ms to 4 seconds. CPU is at 25%. What do you check?

**Model answer:** High latency with low CPU points to **waiting**, not computing:

1. **Thread pool starvation:** look for `.Result`, `.Wait()`, `Thread.Sleep`, synchronous I/O. `dotnet-counters` shows a growing thread pool queue length.
2. **Database:** traces show slow SQL spans; check for missing indexes, N+1, blocking/locks, the connection pool (default max 100) being exhausted ("timeout obtaining a connection").
3. **External calls** without timeouts: an `HttpClient` call to a slow dependency; add timeouts and circuit breakers via `AddStandardResilienceHandler`.
4. **Lock contention** in app code (`lock` around I/O).
5. **Logging** synchronously to a slow sink at Debug level.

Fix the cause, then add caching for hot reads, concurrency limiting to protect the database, and scale out. Prove the fix with the same load test.

### 6. Add caching to hospitals safely

**Question:** `GET /api/hospitals` is called on every page load; hospitals change maybe once a month. Add caching without serving stale data for long after an admin edits a hospital.

**Model answer:** Cache with an expiry and invalidate on writes. With HybridCache (.NET 9+), it works across instances when backed by Redis and prevents stampedes:

```csharp
builder.Services.AddHybridCache();

public class HospitalService(ClaimsDbContext db, HybridCache cache)
{
    public async Task<List<HospitalDto>> GetAllAsync(CancellationToken ct) =>
        await cache.GetOrCreateAsync("hospitals:all",
            async token => await db.Hospitals.AsNoTracking()
                .OrderBy(h => h.Name).Select(h => new HospitalDto(h.HospitalId, h.Name, h.City))
                .ToListAsync(token),
            new HybridCacheEntryOptions { Expiration = TimeSpan.FromHours(1) },
            tags: ["hospitals"], cancellationToken: ct);

    public async Task UpdateAsync(int id, UpdateHospitalRequest req, CancellationToken ct)
    {
        // ... update and SaveChanges ...
        await cache.RemoveByTagAsync("hospitals", ct);   // invalidate after the write
    }
}
```

Alternatively, output caching with `.CacheOutput(p => p.Expire(TimeSpan.FromHours(1)).Tag("hospitals"))` and `IOutputCacheStore.EvictByTagAsync`. Do not cache per-user responses under a shared key, and remember an in-memory cache on several instances needs a distributed layer or short expiry.

### 7. Version a breaking change to ClaimDto

**Question:** The mobile team wants `PatientName` split into `FirstName` and `LastName` and `Amount` renamed `ClaimedAmount`. Existing clients must keep working.

**Model answer:** This is a breaking change, so introduce v2 and keep v1:

```csharp
builder.Services.AddApiVersioning(o =>
{
    o.DefaultApiVersion = new ApiVersion(1, 0);
    o.AssumeDefaultVersionWhenUnspecified = true;
    o.ReportApiVersions = true;                  // api-supported-versions header
}).AddMvc();

public record ClaimDtoV2(int ClaimId, string PolicyNo, string PatientFirstName, string PatientLastName,
    string HospitalName, DateOnly ClaimDate, decimal ClaimedAmount, decimal? ApprovedAmount, string Status);

[ApiVersion("1.0", Deprecated = true)]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsV1Controller : ControllerBase { /* returns ClaimDto */ }

[ApiVersion("2.0")]
[Route("api/v{version:apiVersion}/claims")]
public class ClaimsV2Controller : ControllerBase { /* returns ClaimDtoV2 */ }
```

Both versions share the same service and database; only the mapping differs. Mark v1 deprecated, publish a sunset date, generate separate OpenAPI documents per version, and track v1 usage before removing it. Additive changes (new optional fields) do not need a new version.

### 8. Handle concurrent approvals

**Question:** Two officers approve claim 1002 at the same moment with different amounts. Both get 200 and the last write wins. How do you prevent this?

**Model answer:** Optimistic concurrency with a `rowversion` column:

```csharp
public class Claim
{
    // ...
    [Timestamp] public byte[] RowVersion { get; set; } = [];
}
```

EF Core adds `WHERE RowVersion = @original` to the UPDATE. The second save affects 0 rows and throws:

```csharp
try
{
    claim.Approve(request.ApprovedAmount);   // also re-checks Status == Pending
    await db.SaveChangesAsync(ct);
}
catch (DbUpdateConcurrencyException)
{
    return Result.Conflict("The claim was changed by someone else. Reload and try again.");   // 409
}
```

For HTTP-level concurrency, return the row version as an `ETag` and require `If-Match` on updates (412 Precondition Failed on mismatch). An alternative is an atomic conditional update: `ExecuteUpdateAsync` with `Where(c => c.ClaimId == id && c.Status == ClaimStatus.Pending)` and checking that 1 row was affected.

### 9. Captive dependency bug

**Question:** Intermittent errors: "A second operation was started on this context instance before a previous operation completed" and sometimes stale data. `ClaimCache` is registered as a singleton and takes `ClaimsDbContext` in its constructor.

**Model answer:** The singleton captured a scoped `DbContext`, so one context is shared by all requests forever (not thread-safe, and its change tracker returns stale entities). Fixes:

- Make `ClaimCache` scoped if it does not need to be a singleton, or
- Inject `IServiceScopeFactory` and create a scope per operation, or
- Use `IDbContextFactory<ClaimsDbContext>` (`AddDbContextFactory`) and create short-lived contexts.

```csharp
public class ClaimCache(IDbContextFactory<ClaimsDbContext> factory) // singleton-safe
{
    public async Task<int> CountPendingAsync(CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        return await db.Claims.CountAsync(c => c.Status == ClaimStatus.Pending, ct);
    }
}
```

Enable `ValidateScopes` and `ValidateOnBuild` (on by default in Development) so this fails at startup.

### 10. Sync-over-async deadlock

**Question:** A legacy library call `claimService.GetByIdAsync(id).Result` works in ASP.NET Core but hung in the old ASP.NET (.NET Framework) app. Why, and is it safe now?

**Model answer:** In classic ASP.NET (and UI apps) there is a `SynchronizationContext` that allows one thread at a time. `.Result` blocks that thread; the awaited continuation needs the same context to resume, so both wait forever: a deadlock. ASP.NET Core has no `SynchronizationContext`, so it does not deadlock, but blocking is still harmful: it holds a thread pool thread while waiting and causes **thread pool starvation** under load. Fix: make the calling chain async (`await`). In library code, `ConfigureAwait(false)` avoids capturing a context. If a synchronous interface truly cannot change, isolate the blocking call and document it.

### 11. File upload limits

**Question:** Hospitals report "413 Payload Too Large" uploading a 25 MB scanned discharge summary to `POST /api/claims/{id}/documents`, even though you set `[RequestSizeLimit(50_000_000)]`. What else could be limiting it?

**Model answer:** Limits stack and the smallest wins:

- The reverse proxy: Nginx `client_max_body_size` defaults to 1 MB; Azure Front Door/Application Gateway have their own limits.
- IIS `maxAllowedContentLength` (about 28.6 MB) when hosted in IIS.
- `FormOptions.MultipartBodyLengthLimit` (128 MB default) for multipart; set `[RequestFormLimits(MultipartBodyLengthLimit = 50_000_000)]`.
- Kestrel global `MaxRequestBodySize` if the attribute is not applied to this endpoint (e.g. a minimal API without metadata).

Check which layer returns the 413 (response headers, proxy logs). Raise limits only on the upload endpoint, keep validation of type and size, and for very large files stream the upload or let clients upload directly to blob storage with a short-lived SAS URL.

### 12. Token expiry handling

**Question:** Users of the claims portal get 401 errors in the middle of their work because access tokens expire after 15 minutes. How should the API and client handle this?

**Model answer:** Short-lived access tokens are correct; the client should renew them without bothering the user:

- Issue a **refresh token** (long-lived, stored securely, rotated on each use, revocable) along with the access token.
- When the API returns 401 with `WWW-Authenticate: Bearer error="invalid_token", error_description="The token expired..."`, the client calls the refresh endpoint, gets a new access token and retries once. Better: refresh proactively shortly before `exp`.
- The API keeps a small `ClockSkew` (default 5 minutes; often reduced to 30 seconds-1 minute) in `TokenValidationParameters`.
- Never make access tokens long-lived to "fix" it, since they cannot be revoked easily.
- For SignalR, `accessTokenFactory` is called on reconnect, so it should return a fresh token.

With an identity provider (Entra ID, Auth0, Keycloak) and MSAL/OIDC client libraries, refresh is handled by the library; with ASP.NET Core Identity API endpoints (`MapIdentityApi`, .NET 8+) there is a `/refresh` endpoint.

### 13. Idempotent POST with an Idempotency-Key header

**Question:** A hospital system retries `POST /api/claims` after a timeout and creates duplicate claims. How do you make creation safe to retry?

**Model answer:** Require a client-generated `Idempotency-Key` header. Store the key with the result; on a repeat with the same key, return the stored response instead of creating again.

```csharp
public class IdempotencyRecord
{
    public required string Key { get; set; }          // primary key (scoped per client)
    public required string RequestHash { get; set; }
    public int StatusCode { get; set; }
    public required string ResponseBody { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

[HttpPost]
public async Task<IActionResult> Create([FromHeader(Name = "Idempotency-Key")] string? key,
    CreateClaimRequest request, CancellationToken ct)
{
    if (string.IsNullOrWhiteSpace(key)) return Problem(statusCode: 400, title: "Idempotency-Key header is required");

    var clientKey = $"{User.Identity!.Name}:{key}";
    var hash = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(request)));

    var existing = await db.IdempotencyRecords.FindAsync([clientKey], ct);
    if (existing is not null)
        return existing.RequestHash == hash
            ? new ContentResult { StatusCode = existing.StatusCode, Content = existing.ResponseBody, ContentType = "application/json" }
            : Problem(statusCode: 422, title: "Idempotency-Key reused with a different request");

    await using var tx = await db.Database.BeginTransactionAsync(ct);
    var dto = await claimService.CreateAsync(request, ct);
    db.IdempotencyRecords.Add(new IdempotencyRecord
    {
        Key = clientKey, RequestHash = hash, StatusCode = 201,
        ResponseBody = JsonSerializer.Serialize(dto, JsonSerializerOptions.Web), CreatedAt = DateTimeOffset.UtcNow
    });
    await db.SaveChangesAsync(ct);   // a unique key constraint stops two concurrent first attempts
    await tx.CommitAsync(ct);

    return CreatedAtAction(nameof(GetById), new { id = dto.ClaimId }, dto);
}
```

Store the record in the same transaction as the claim, rely on the primary key to reject concurrent duplicates (return 409 for an in-flight duplicate), and expire records after a retention period (e.g. 24 hours). This logic is often moved into a reusable filter or middleware.

### 14. Rate limit per client

**Question:** One partner integration floods the API and slows everyone down. Limit each client to 100 requests per minute, with a stricter limit on approvals.

**Model answer:** Use the built-in rate limiter with partitions keyed by client identity (fall back to IP for anonymous calls):

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
    {
        var clientId = ctx.User.FindFirst("client_id")?.Value
                       ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anonymous";
        return RateLimitPartition.GetFixedWindowLimiter(clientId, _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 100, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
        });
    });

    o.AddPolicy("approvals", ctx => RateLimitPartition.GetTokenBucketLimiter(
        ctx.User.Identity?.Name ?? "anonymous", _ => new TokenBucketRateLimiterOptions
        {
            TokenLimit = 10, TokensPerPeriod = 10, ReplenishmentPeriod = TimeSpan.FromMinutes(1)
        }));

    o.OnRejected = (context, _) =>
    {
        if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retry))
            context.HttpContext.Response.Headers.RetryAfter = ((int)retry.TotalSeconds).ToString();
        return ValueTask.CompletedTask;
    };
});

app.UseRateLimiter();    // after UseAuthentication so User is available
// [EnableRateLimiting("approvals")] on the approve action
```

Behind a proxy, configure forwarded headers or every client shares the proxy's IP. With several instances, in-process limits are per instance; use a gateway (Azure API Management) or a distributed limiter for global quotas.

### 15. Health check failing in production

**Question:** After deployment, Kubernetes keeps restarting ClaimsApi pods. The liveness probe calls `/health`, which includes the SQL Server check. SQL Server had a 2-minute failover. What went wrong?

**Model answer:** The database check was in the **liveness** probe. During the failover every pod failed liveness and was restarted, which cannot fix the database and caused a full outage plus a restart storm (and startup migrations, if any, made it worse). Fix:

```csharp
builder.Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddDbContextCheck<ClaimsDbContext>("database", tags: ["ready"]);

app.MapHealthChecks("/health/live",  new() { Predicate = c => c.Tags.Contains("live") });
app.MapHealthChecks("/health/ready", new() { Predicate = c => c.Tags.Contains("ready") });
```

Point liveness at `/health/live` and readiness at `/health/ready`, set timeouts on checks, add a startup probe for slow starts, use `EnableRetryOnFailure` for transient SQL errors, and alert on readiness failures. Check also that the probe port (8080) and path match, and that health endpoints are not behind authentication or rate limiting.

### 16. Background job needs the database

**Question:** A nightly `BackgroundService` settles approved claims. It injects `ClaimsDbContext` in its constructor and fails at startup with "Cannot consume scoped service from singleton". Fix it.

**Model answer:** Hosted services are singletons. Create a scope per run:

```csharp
public class SettlementWorker(IServiceScopeFactory scopes, ILogger<SettlementWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(24));
        do
        {
            await using var scope = scopes.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            int settled = await db.Claims.Where(c => c.Status == ClaimStatus.Approved)
                .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled), stoppingToken);
            logger.LogInformation("Settled {Count} claims", settled);
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
```

With multiple instances, make sure only one runs the job (a distributed lock, a scheduler like Hangfire/Quartz, or a separate worker deployment).

### 17. HttpClient socket exhaustion

**Question:** A service creates `new HttpClient()` per call to a hospital verification API. Under load you see `SocketException` errors. Why, and what is the fix?

**Model answer:** Each disposed `HttpClient` leaves sockets in TIME_WAIT, exhausting ports; a single static client instead ignores DNS changes. Use `IHttpClientFactory` with a typed client and resilience:

```csharp
builder.Services.AddHttpClient<HospitalVerificationClient>(c =>
{
    c.BaseAddress = new Uri("https://verify.example.com/");
    c.Timeout = TimeSpan.FromSeconds(10);
})
.AddStandardResilienceHandler();   // Microsoft.Extensions.Http.Resilience: retry, timeout, circuit breaker
```

## 3. Checklist

- [ ] Explain REST constraints, safe and idempotent methods, and choose correct status codes for every ClaimsApi route
- [ ] Build the same endpoint as a controller action and as a minimal API with `TypedResults`
- [ ] Describe model binding sources and what `[ApiController]` adds
- [ ] Register services with the right lifetimes and spot a captive dependency
- [ ] Order middleware correctly (exception handler, HTTPS, CORS, authentication, authorization, rate limiter, endpoints)
- [ ] Use the Options pattern with validation on start
- [ ] Write EF Core queries with projection, `AsNoTracking` and pagination; fix an N+1
- [ ] Add and apply migrations; explain how they run in production
- [ ] Validate requests and return ProblemDetails for 400/404/409/500 via `IExceptionHandler`
- [ ] Use structured logging with message templates and correlation ids
- [ ] Generate OpenAPI with `AddOpenApi()`/`MapOpenApi()` and add a UI
- [ ] Pass `CancellationToken` everywhere and avoid sync-over-async
- [ ] Secure endpoints with JWT, roles, the `CanApproveClaims` policy and resource-based checks
- [ ] Configure CORS and per-client rate limiting
- [ ] Version a breaking change without breaking old clients
- [ ] Cache reference data with HybridCache or output caching and invalidate on writes
- [ ] Run background work with scopes and call external APIs through `IHttpClientFactory`
- [ ] Handle concurrent updates with rowversion and idempotent POSTs with an Idempotency-Key
- [ ] Write unit tests for business rules and integration tests with `WebApplicationFactory` and Testcontainers
- [ ] Add liveness/readiness checks and OpenTelemetry traces and metrics
- [ ] Upload and download claim documents safely; push notifications with SignalR
- [ ] Containerise the API, run it with SQL Server in compose, and deploy through a CI/CD pipeline
