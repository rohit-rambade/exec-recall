# API Security

The OWASP API Security Top 10 (2023) applied to the Claims API one risk at a time, each with vulnerable and fixed code, followed by gateway controls, API keys versus OAuth, idempotency keys and how to test your own API.

"API Security Essentials" in the Web API section has the one-table summary; this page shows the code. The OWASP list is periodically revised, so check the current OWASP API Security project for names and ordering. Only test APIs you own or are authorised to test.

## 1. Why APIs Need Their Own Top 10

APIs expose data and business functions directly, without a UI to hide behind. The typical API bug is not injection but **logic**: the server trusts an ID, a property or a call rate it should have checked.

| # | Risk (2023) | One-line Claims API example |
| --- | --- | --- |
| API1 | Broken Object Level Authorization | Officer at City Care reads claim 1002 (Lifeline) |
| API2 | Broken Authentication | Unlimited guesses on `/api/auth/login`; unvalidated JWTs |
| API3 | Broken Object Property Level Authorization | Response includes diagnosis to a Viewer; request sets `Status` |
| API4 | Unrestricted Resource Consumption | `pageSize=1000000`, 2 GB uploads |
| API5 | Broken Function Level Authorization | Viewer calls `POST /api/claims/1007/approve` |
| API6 | Unrestricted Access to Sensitive Business Flows | Script submits 5,000 fake claims overnight |
| API7 | Server Side Request Forgery | Document import fetches `http://169.254.169.254/` |
| API8 | Security Misconfiguration | Stack traces, open CORS, public OpenAPI |
| API9 | Improper Inventory Management | Forgotten `/api/v1` without new checks |
| API10 | Unsafe Consumption of APIs | Trusting the hospital directory API's data blindly |

## 2. API1: Broken Object Level Authorization (BOLA)

**How it works:** the endpoint checks that you are logged in and have the right role, but not that **this object** is yours. Change `/api/claims/1001` to `/api/claims/1002` and you read another hospital's patient.

**Vulnerable code**

```csharp
[Authorize(Roles = "ClaimsOfficer,Admin")]
[HttpGet("api/claims/{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct);
    return claim is null ? NotFound() : Ok(claim.ToDto());      // any officer, any hospital
}
```

**Fixed code** (scope every query by the caller's `hospital_id`; Admins see all)

```csharp
[HttpGet("api/claims/{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, CancellationToken ct)
{
    var claim = await db.Claims
        .ForUser(User)                                         // query filter, below
        .Where(c => c.ClaimId == id)
        .Select(c => c.ToDto())
        .FirstOrDefaultAsync(ct);
    return claim is null ? NotFound() : Ok(claim);             // 404, don't reveal existence
}

public static class ClaimScope
{
    public static IQueryable<Claim> ForUser(this IQueryable<Claim> q, ClaimsPrincipal user)
    {
        if (user.IsInRole("Admin")) return q;
        var hospitalId = int.Parse(user.FindFirst("hospital_id")?.Value
            ?? throw new UnauthorizedAccessException());
        return q.Where(c => c.HospitalId == hospitalId);
    }
}
```

For updates, use resource-based authorization (`IAuthorizationService.AuthorizeAsync(User, claim, "SameHospital")`). Random IDs (GUIDs) make guessing harder but are **not** a fix. Full treatment: "Broken Access Control & IDOR".

**Test:** an integration test with two officers from different hospitals; officer A requesting officer B's claim must get 404/403. Repeat for every endpoint that takes an ID, including `documents` and `approve`.

## 3. API2: Broken Authentication

**How it works:** weak login protection (no rate limit, no lockout), tokens that are not fully validated, long-lived tokens, or refresh tokens that never rotate.

**Vulnerable**

```csharp
o.TokenValidationParameters = new()
{
    ValidateIssuer = false,
    ValidateAudience = false,
    ValidateLifetime = false,                       // expired tokens accepted forever
    IssuerSigningKey = new SymmetricSecurityKey("dev-key-123"u8.ToArray())
};

app.MapPost("/api/auth/login", Login).AllowAnonymous();   // unlimited attempts
```

**Fixed**

```csharp
o.TokenValidationParameters = new()
{
    ValidIssuer = cfg["Jwt:Issuer"], ValidAudience = cfg["Jwt:Audience"],
    IssuerSigningKey = new SymmetricSecurityKey(Convert.FromBase64String(cfg["Jwt:SigningKey"]!)), // 256+ bit, Key Vault
    ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
    ClockSkew = TimeSpan.FromSeconds(30)
};

app.MapPost("/api/auth/login", Login).AllowAnonymous().RequireRateLimiting("login");
app.MapPost("/api/auth/refresh", Refresh).AllowAnonymous().RequireRateLimiting("login");
```

Plus: 10-15 minute access tokens, rotating refresh tokens with reuse detection, generic login errors ("Invalid email or password"), lockout and MFA (see "Authentication Done Right" and "JWT Security"), and audit logs of failures.

**Test:** send tokens with a wrong signature, wrong audience, expired `exp`, and `alg: none`; all must get 401. Loop login attempts and expect 429.

## 4. API3: Broken Object Property Level Authorization

Two halves: **excessive data exposure** (returning properties the caller may not see) and **mass assignment** (accepting properties the caller may not set).

**Vulnerable**

```csharp
// Response: entity graph with DOB, diagnosis, internal notes, fraud score
[HttpGet("api/claims/{id:int}")]
public Task<Claim?> Get(int id) => db.Claims.Include(c => c.Patient).FirstOrDefaultAsync(c => c.ClaimId == id);

// Request: binds the entity; client sends "status":"Approved","approvedAmount":120000
[HttpPost("api/claims")]
public async Task<IActionResult> Create(Claim claim) { db.Claims.Add(claim); await db.SaveChangesAsync(); return Ok(); }
```

**Fixed**

```csharp
public sealed record ClaimDto(int ClaimId, string PatientName, string Hospital, decimal Amount, string Status,
    string? Diagnosis);                                   // Diagnosis only for officers

public sealed record CreateClaimRequest(int PolicyId, int HospitalId, decimal Amount, DateOnly ClaimDate);

[HttpGet("api/claims/{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, CancellationToken ct)
{
    bool canSeeClinical = User.IsInRole("Admin") || User.IsInRole("ClaimsOfficer");
    var dto = await db.Claims.ForUser(User).Where(c => c.ClaimId == id)
        .Select(c => new ClaimDto(c.ClaimId, c.Patient.Name, c.Hospital.Name, c.Amount, c.Status.ToString(),
            canSeeClinical ? c.Diagnosis : null))
        .FirstOrDefaultAsync(ct);
    return dto is null ? NotFound() : Ok(dto);
}

[HttpPost("api/claims")]
public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest req, CancellationToken ct)
{
    var claim = new Claim { PolicyId = req.PolicyId, HospitalId = req.HospitalId, Amount = req.Amount,
                            ClaimDate = req.ClaimDate, Status = ClaimStatus.Pending };   // server sets status
    ...
}
```

Also consider `JsonUnmappedMemberHandling.Disallow` so `"status"` in the body is rejected rather than silently ignored. See "Insecure Deserialization & Mass Assignment".

**Test:** snapshot tests on response JSON per role (Viewer must not see `diagnosis`); post a body with `status` and `approvedAmount` and assert the stored claim is `Pending` (or 400).

## 5. API4: Unrestricted Resource Consumption

**Vulnerable**

```csharp
[HttpGet("api/claims")]
public Task<List<ClaimDto>> List(int page = 1, int pageSize = 50) =>
    db.Claims.Skip((page - 1) * pageSize).Take(pageSize)     // pageSize=1000000
      .Select(c => c.ToDto()).ToListAsync();
```

**Fixed**

```csharp
[HttpGet("api/claims")]
public async Task<PagedResult<ClaimDto>> List([FromQuery] int page = 1, [FromQuery] int pageSize = 25,
    CancellationToken ct = default)
{
    page = Math.Max(page, 1);
    pageSize = Math.Clamp(pageSize, 1, 100);
    var q = db.Claims.ForUser(User).OrderBy(c => c.ClaimId);
    var items = await q.Skip((page - 1) * pageSize).Take(pageSize).Select(c => c.ToDto()).ToListAsync(ct);
    return new PagedResult<ClaimDto>(items, page, pageSize);
}
```

Other limits:

| Resource | Control |
| --- | --- |
| Requests per user/IP | `AddRateLimiter`, gateway quotas |
| Body size | Kestrel `MaxRequestBodySize`; `[RequestSizeLimit(10_000_000)]` on the upload endpoint |
| Upload count | Max files per claim, total storage per hospital |
| Time | `AddRequestTimeouts`, `CancellationToken` passed to EF |
| Expensive queries | Allow-listed filters/sorts, indexes, no unbounded `Include` chains |
| Paid downstream calls (SMS, OCR) | Per-user quotas and budget alerts |

**Test:** request `pageSize=100000` and assert at most 100 items; upload an 11 MB file and expect 413; loop requests and expect 429 with `Retry-After`.

## 6. API5: Broken Function Level Authorization (BFLA)

**How it works:** the function itself (approve, delete, admin) is callable by the wrong role, often because a newer endpoint was added without a policy or an "admin" route was assumed hidden.

**Vulnerable**

```csharp
[Authorize]                                                   // any logged-in user, including Viewers
[HttpPost("api/claims/{id:int}/approve")]
public Task<IActionResult> Approve(int id) { ... }

app.MapDelete("/api/admin/claims/{id:int}", DeleteClaim);     // no auth at all, "nobody knows the URL"
```

**Fixed**

```csharp
[Authorize(Policy = "CanApproveClaims")]                     // Admin, ClaimsOfficer
[HttpPost("api/claims/{id:int}/approve")]
public Task<IActionResult> Approve(int id) { ... }           // plus BOLA check on hospital_id

var admin = app.MapGroup("/api/admin").RequireAuthorization("AdminOnly");
admin.MapDelete("/claims/{id:int}", DeleteClaim);
```

Plus the fallback policy from "Secure Coding in ASP.NET Core", so a forgotten attribute means "authenticated", not "public".

**Test:** a role/endpoint matrix test: for each (role, endpoint) pair, assert the expected status.

```csharp
[Theory]
[InlineData("Viewer", "POST", "/api/claims/1007/approve", HttpStatusCode.Forbidden)]
[InlineData("ClaimsOfficer", "DELETE", "/api/admin/claims/1007", HttpStatusCode.Forbidden)]
[InlineData("Admin", "DELETE", "/api/admin/claims/1007", HttpStatusCode.NoContent)]
public async Task Role_matrix(string role, string method, string url, HttpStatusCode expected)
{
    var client = _factory.CreateClientWithRole(role);          // test helper that issues a test JWT
    var resp = await client.SendAsync(new HttpRequestMessage(new HttpMethod(method), url));
    Assert.Equal(expected, resp.StatusCode);
}
```

## 7. API6: Unrestricted Access to Sensitive Business Flows

**How it works:** each request is individually allowed, but the **flow** is abused at scale: bulk fake claim submission, automated approvals, scraping all patient names page by page.

**Vulnerable**

```csharp
[Authorize(Roles = "ClaimsOfficer")]
[HttpPost("api/claims")]
public Task<IActionResult> Create(CreateClaimRequest req) { ... }   // 5,000 per hour from one account is fine?
```

**Fixed: flow-specific limits and business rules**

```csharp
builder.Services.AddRateLimiter(o => o.AddPolicy("claim-submit", ctx =>
    RateLimitPartition.GetSlidingWindowLimiter(
        ctx.User.FindFirst("sub")?.Value ?? "anon",
        _ => new SlidingWindowRateLimiterOptions
        { PermitLimit = 30, Window = TimeSpan.FromHours(1), SegmentsPerWindow = 6 })));

[Authorize(Roles = "ClaimsOfficer")]
[EnableRateLimiting("claim-submit")]
[HttpPost("api/claims")]
public async Task<IActionResult> Create(CreateClaimRequest req, CancellationToken ct)
{
    if (await db.Claims.AnyAsync(c => c.PolicyId == req.PolicyId && c.HospitalId == req.HospitalId
            && c.ClaimDate == req.ClaimDate && c.Amount == req.Amount, ct))
        return Conflict("A matching claim already exists.");     // duplicate detection
    ...
}

// Approvals: maker-checker above a threshold
if (claim.Amount > 100_000 && claim.SubmittedBy == userId)
    return Problem("Claims over 100,000 need approval by a different officer.", statusCode: 403);
```

Other controls: anomaly alerts (one officer approving 10x their normal volume), step-up authentication for high-value approvals, and daily caps per hospital. Detection is covered in "Logging, Monitoring & Incident Response".

**Test:** script 31 submissions as one officer in a test and expect 429 on the 31st; submit the same claim twice and expect 409; attempt self-approval of a 120,000 claim (like 1002) and expect 403.

## 8. API7: Server Side Request Forgery (SSRF)

**How it works:** the API fetches a URL the client supplies, so the client can make the **server** call internal addresses (cloud metadata at `http://169.254.169.254/`, internal admin services).

**Vulnerable**

```csharp
[HttpPost("api/claims/{id:int}/documents/import")]
public async Task<IActionResult> Import(int id, ImportRequest req, HttpClient http)
{
    var bytes = await http.GetByteArrayAsync(req.DocumentUrl);   // any URL, any host
    ...
}
```

**Fixed**

```csharp
private static readonly HashSet<string> AllowedHosts = new(StringComparer.OrdinalIgnoreCase)
    { "docs.citycare.example", "records.lifeline.example" };

public async Task<IActionResult> Import(int id, ImportRequest req, IHttpClientFactory f, CancellationToken ct)
{
    if (!Uri.TryCreate(req.DocumentUrl, UriKind.Absolute, out var uri)
        || uri.Scheme != Uri.UriSchemeHttps
        || !AllowedHosts.Contains(uri.Host))
        return BadRequest("Document host not allowed.");

    var http = f.CreateClient("hospital-docs");   // configured: AllowAutoRedirect = false, 10 s timeout,
                                                  // connect callback rejecting private/link-local IPs
    using var resp = await http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, ct);
    if (resp.Content.Headers.ContentLength > 10_000_000) return BadRequest("Too large.");
    ...
}
```

Best fix: don't fetch URLs at all; have hospitals upload files. Full treatment: "Server-Side Request Forgery (SSRF)".

**Test:** unit tests that `http://169.254.169.254/`, `http://localhost`, `file:///etc/passwd` and non-allow-listed hosts are rejected before any request is made.

## 9. API8: Security Misconfiguration

**Vulnerable (configuration)**

```csharp
app.UseDeveloperExceptionPage();                                       // in Production
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.AllowAnyOrigin().AllowAnyHeader()));
app.MapOpenApi();                                                      // public
```

```json
{ "Logging": { "LogLevel": { "Default": "Debug", "Microsoft.EntityFrameworkCore.Database.Command": "Information" } },
  "EnableSensitiveDataLogging": true }
```

**Fixed**

```csharp
if (app.Environment.IsDevelopment()) app.MapOpenApi();
else { app.UseExceptionHandler(); app.UseHsts(); }
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p.WithOrigins(origins)...));
// EnableSensitiveDataLogging() only inside if (builder.Environment.IsDevelopment())
```

Also: security headers, no `Server` header, TLS settings, least-privilege database login, storage containers not public. Full list in "Security Misconfiguration" and "Secure Coding in ASP.NET Core".

**Test:** run the API with `ASPNETCORE_ENVIRONMENT=Production` locally and run an ZAP baseline scan against it; check that `/openapi/v1.json` returns 404 and errors contain no stack traces.

## 10. API9: Improper Inventory Management

**How it works:** you don't know everything you run. Old API versions, test deployments with real data, and undocumented ("shadow") endpoints lack current controls.

**Vulnerable**

```csharp
// v1 kept "for the mobile app", written before hospital scoping existed
app.MapGet("/api/v1/claims/{id:int}", (int id, ClaimsDbContext db) => db.Claims.FindAsync(id))
   .RequireAuthorization();
// v2 has the BOLA fix; attackers simply use v1
```

**Fixed**

```csharp
var v1 = app.MapGroup("/api/v1").RequireAuthorization();
v1.MapGet("/claims/{id:int}", GetClaimScoped)               // same scoped handler as v2
  .WithMetadata(new ObsoleteAttribute("Sunset 2027-03-31"));
// response headers: Deprecation, Sunset; then remove the version on the sunset date
```

Inventory practices:

- Generate OpenAPI per version and keep it in source control; diff it in CI to spot new endpoints.
- Tag every environment and resource (owner, data classification); non-production uses synthetic data, never real patients.
- Route all public traffic through one gateway so unknown hosts and versions are visible.
- Retire versions on a published schedule; monitor traffic to deprecated versions.

**Test:** a test that lists all endpoints (`EndpointDataSource`) and compares with an approved list, failing on unknown ones.

## 11. API10: Unsafe Consumption of APIs

**How it works:** your API trusts data from third parties (the hospital directory API, a policy-verification service) more than user input, though they can be compromised, wrong or malicious.

**Vulnerable**

```csharp
var hospital = await http.GetFromJsonAsync<HospitalInfo>($"https://directory.example/hospitals/{code}");
db.Hospitals.Add(new Hospital { Name = hospital!.Name, Website = hospital.Website });   // stored blindly
await db.Database.ExecuteSqlRawAsync($"UPDATE Hospitals SET City = '{hospital.City}' ...");  // injection
```

**Fixed**

```csharp
builder.Services.AddHttpClient<DirectoryClient>(c =>
    {
        c.BaseAddress = new Uri("https://directory.example/");
        c.Timeout = TimeSpan.FromSeconds(10);
        c.MaxResponseContentBufferSize = 1_000_000;
    })
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false })
    .AddStandardResilienceHandler();                     // Microsoft.Extensions.Http.Resilience

var info = await directory.GetHospitalAsync(code, ct);
var result = hospitalValidator.Validate(info);           // same rules as user input
if (!result.IsValid) { logger.LogWarning("Directory returned invalid data for {Code}", code); return; }
await db.Database.ExecuteSqlAsync($"UPDATE Hospitals SET City = {info.City} WHERE Code = {code}", ct);
```

Rules: HTTPS only, validate and size-limit responses, timeouts and circuit breakers, don't follow redirects blindly, parameterise anything stored, encode anything rendered.

**Test:** stub the third-party API (WireMock.Net) to return oversized, malformed, slow and script-containing responses; assert your API handles each safely.

## 12. API Gateway Controls

A gateway such as Azure API Management (check current Microsoft docs for tiers and policy names) adds a central layer **in front of** the app's own controls, not instead of them.

| Control | Gateway | App |
| --- | --- | --- |
| TLS termination, IP allow-lists | Yes | |
| Coarse rate limits and quotas per subscription | Yes | Fine-grained per user and per flow |
| JWT pre-validation (`validate-jwt` policy) | Yes | Full validation + authorization (always) |
| Request size limits, schema validation | Yes | Yes |
| Version routing, deprecation, inventory | Yes | |
| Object and function authorization | | **Only here** |
| Logging and analytics | Yes | Security events and audit trail |

```xml
<!-- Azure API Management inbound policy sketch -->
<inbound>
  <validate-jwt header-name="Authorization" failed-validation-httpcode="401">
    <openid-config url="https://login.claims.example/.well-known/openid-configuration" />
    <audiences><audience>claims-api</audience></audiences>
  </validate-jwt>
  <rate-limit-by-key calls="300" renewal-period="60"
      counter-key="@(context.Request.Headers.GetValueOrDefault("Authorization",""))" />
</inbound>
```

## 13. API Keys vs OAuth 2.0

| | API key | OAuth 2.0 access token |
| --- | --- | --- |
| Identifies | An application/client | A client and usually a user, with scopes |
| Lifetime | Long-lived until rotated | Short-lived (minutes) |
| Granular permissions | Coarse, per key | Scopes, roles, claims |
| Leak impact | High until noticed and revoked | Limited by expiry |
| Good for | Server-to-server metering, low-risk public data | Anything with user data, delegated access |

For the Claims API, hospitals' back-office systems should use the **client credentials** flow (or certificates / workload identity) rather than static keys. If you do use API keys: generate with a CSPRNG, store only a hash, send in a header (never the URL), scope and expire them, and support rotation. See "OAuth 2.0 & OpenID Connect".

## 14. Idempotency Keys

Retries are normal (timeouts, mobile networks). Without idempotency, a retried `POST /api/claims` creates a duplicate claim, and a retried payment-like action runs twice.

```http
POST /api/claims HTTP/1.1
Authorization: Bearer eyJ...
Idempotency-Key: 6f1c2b7e-4b0a-4c55-9d1f-1f3c2a9e7b10
Content-Type: application/json

{ "policyId": 7, "hospitalId": 1, "amount": 15000, "claimDate": "2026-12-01" }
```

```csharp
public async Task<IActionResult> Create(CreateClaimRequest req,
    [FromHeader(Name = "Idempotency-Key")] Guid? key, CancellationToken ct)
{
    if (key is null) return BadRequest("Idempotency-Key header is required.");
    var userId = User.FindFirst("sub")!.Value;

    var existing = await db.IdempotencyRecords
        .FirstOrDefaultAsync(r => r.Key == key && r.UserId == userId, ct);   // scope key to the user
    if (existing is not null)
        return existing.RequestHash == Hash(req)
            ? StatusCode(existing.StatusCode, existing.ResponseBody)   // replay stored result
            : UnprocessableEntity("Idempotency-Key reused with a different body.");

    // create claim and IdempotencyRecord in one transaction; unique index on (UserId, Key)
    ...
}
```

Keys are scoped per user, expire (e.g. 24 hours), and are protected by a unique index to handle concurrent retries.

## 15. API Security Testing

| Technique | What it finds | Tooling |
| --- | --- | --- |
| Authorization matrix tests | BOLA, BFLA | xUnit + `WebApplicationFactory` with test JWTs per role/hospital |
| Contract/property tests | API3 exposure, mass assignment | Response snapshot tests per role |
| DAST against localhost/staging | Misconfiguration, headers, injection | ZAP with the OpenAPI definition imported |
| Fuzzing | Crashes, 500s on odd input | Schema-based fuzzers driven by OpenAPI |
| SAST and code review | Missing `[Authorize]`, raw SQL, SSRF sinks | Roslyn analyzers, CodeQL, review checklist |
| Inventory diff | Shadow endpoints | OpenAPI diff in CI |

```bash
# ZAP API scan against YOUR local API (Docker)
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-api-scan.py \
  -t http://host.docker.internal:5000/openapi/v1.json -f openapi -r zap-report.html
```

Run scans only against systems you own or have written permission to test. More in "Security Testing: SAST, DAST & Code Review".

## 16. Practice

1. **Spot the vulnerability.**
   ```csharp
   [Authorize(Policy = "CanApproveClaims")]
   [HttpPost("api/claims/{id:int}/approve")]
   public async Task<IActionResult> Approve(int id)
   { var c = await db.Claims.FindAsync(id); c!.Status = ClaimStatus.Approved; await db.SaveChangesAsync(); return NoContent(); }
   ```
   *Answer:* API1 BOLA: any officer can approve claims from any hospital. Also no null check and no maker-checker. Load via `ForUser(User)` and enforce business rules.

2. **Which OWASP API risk?** `GET /api/patients/42` returns `{ "name": ..., "dob": ..., "passwordHash": ..., "diagnosis": ... }` to a Viewer. *Answer:* API3 (excessive data exposure). Project to a role-appropriate DTO.

3. **Which OWASP API risk?** A competitor's script calls `GET /api/hospitals/search?q=a` 50,000 times a day to scrape your network. *Answer:* API6 (sensitive business flow: scraping) and API4 (resource consumption). Per-client quotas, bot detection, require auth.

4. **Spot the vulnerability.** The mobile team still calls `/api/v1/claims`; the v1 controller was copied from 2023 and has `[AllowAnonymous]` on `GET`. *Answer:* API9 inventory plus API1/API5. Retire v1 or route it through the same secured handlers.

5. **Design an idempotent `POST /api/claims/{id}/approve`.** *Answer sketch:* Approving an already-approved claim returns 204 without side effects; use a status check in a transaction (`WHERE Status = 'Pending'`) and an `Idempotency-Key` for audit.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- API risks are mostly authorization and logic flaws, not just injection.
- BOLA (API1): scope every query by the caller; return 404 for objects outside scope.
- API3: response DTOs per role, request DTOs without server-owned fields.
- API4/API6: limit size, pages, rate and business-flow volume; add duplicate detection and maker-checker.
- API5: fallback policy plus named policies; admin routes grouped with `RequireAuthorization`.
- SSRF: avoid fetching URLs; otherwise allow-list hosts, block private ranges, no redirects.
- Know your inventory; retire old versions; never put real data in test environments.
- Treat third-party API responses as untrusted input.
- Gateways add coarse controls; object-level authorization stays in the app.

**Cheat sheet**

```text
API1 BOLA            db.Claims.ForUser(User).Where(c => c.ClaimId == id)        -> 404 if not in scope
API2 AuthN           validate iss/aud/exp/sig/alg; rate-limit login & refresh; short tokens
API3 Properties      response DTO per role; request DTO without Status/ApprovedAmount
API4 Resources       Math.Clamp(pageSize,1,100); RequestSizeLimit; timeouts; AddRateLimiter
API5 Functions       FallbackPolicy; [Authorize(Policy="CanApproveClaims")]; MapGroup("/api/admin").RequireAuthorization("AdminOnly")
API6 Business flows  per-flow limits, duplicate detection, maker-checker, anomaly alerts
API7 SSRF            host allow-list, https only, no redirects, block 169.254.169.254 / private IPs
API8 Misconfig       ExceptionHandler, CORS allow-list, OpenAPI internal, headers
API9 Inventory       OpenAPI per version in git, Sunset headers, one gateway
API10 Consumption    timeouts, size limits, validate + parameterise third-party data
Idempotency-Key      scoped per user, stored with request hash + response, unique index
```

**Checklist**

- [ ] Every ID-taking endpoint checks object ownership/scope
- [ ] Token validation is complete and login/refresh are rate-limited
- [ ] Responses use DTOs per role; requests bind DTOs without server-owned fields
- [ ] Page size, body size, timeouts and rate limits are enforced
- [ ] Role/endpoint authorization matrix tests exist
- [ ] Sensitive flows (submit, approve) have per-flow limits and business rules
- [ ] Outbound URL fetching is allow-listed or removed
- [ ] Production config verified (no dev pages, no public OpenAPI, strict CORS)
- [ ] API inventory and version sunset plan documented
- [ ] Third-party responses validated, size-limited and time-limited

**Interview questions (short answers)**

1. **What is the #1 API risk in OWASP 2023?** Broken Object Level Authorization: accessing objects by ID without a per-object access check.
2. **BOLA vs BFLA?** BOLA is about which records you can access; BFLA is about which operations you can call.
3. **What does API3 combine?** Excessive data exposure and mass assignment from the 2019 list.
4. **Why return 404 instead of 403 for out-of-scope objects?** It avoids confirming that the object exists.
5. **Are GUID IDs a fix for BOLA?** No. They reduce guessing but IDs leak; you still need authorization checks.
6. **How do you prevent unrestricted resource consumption?** Page-size caps, body limits, timeouts, rate limits and quotas on expensive downstream calls.
7. **What is a sensitive business flow?** A legitimate flow harmful when automated at scale, e.g. bulk claim submission or scraping.
8. **How do you mitigate SSRF?** Don't fetch user URLs; otherwise allow-list hosts, HTTPS only, block private/link-local IPs, disable redirects.
9. **What is improper inventory management?** Not knowing all your APIs, versions and environments, so old or shadow endpoints lack current controls.
10. **What is unsafe consumption of APIs?** Trusting third-party API data without validation, limits or timeouts.
11. **What can an API gateway do and not do?** Central TLS, JWT pre-checks, quotas, versioning and logging; it cannot do object-level authorization.
12. **API keys or OAuth for hospital integrations?** OAuth client credentials or certificates: short-lived, scoped tokens instead of long-lived static keys.
13. **What is an idempotency key?** A client-generated unique key that lets the server recognise retries and return the original result instead of repeating the action.
14. **How do you test BOLA automatically?** Integration tests with users from different tenants/hospitals requesting each other's objects on every ID endpoint.
15. **Why diff OpenAPI documents in CI?** To catch new or changed endpoints (shadow APIs, removed auth) before they ship.
