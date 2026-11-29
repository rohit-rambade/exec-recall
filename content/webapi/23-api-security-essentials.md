# API Security Essentials

Authentication and authorization are only part of securing an API. This page covers transport security (HTTPS, HSTS), CORS, the OWASP API Security Top 10 (2023) applied to ClaimsApi, SQL injection with EF Core raw SQL, secrets, security headers, request size limits, anti-forgery, protecting patient PII, and a checklist you can run before going live.

## 1. HTTPS and HSTS

Everything an API sends (bearer tokens, patient names, claim amounts) must travel over TLS.

```csharp
var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseHsts();              // Strict-Transport-Security header
}
app.UseHttpsRedirection();      // 307/308 from http:// to https://
```

| Feature | What it does | Notes |
| --- | --- | --- |
| `UseHttpsRedirection` | Redirects HTTP requests to HTTPS | For APIs, redirects are weak protection: the client already sent the token over HTTP. Better: don't listen on HTTP at all, or reject it |
| `UseHsts` | Sends `Strict-Transport-Security: max-age=...` so browsers only use HTTPS for that host | Only meaningful for browsers; default max-age 30 days. Not sent for `localhost` |
| TLS termination at a proxy | Load balancer / ingress handles TLS | Use `UseForwardedHeaders` so the app knows the original scheme was HTTPS |

```csharp
builder.Services.AddHsts(o =>
{
    o.MaxAge = TimeSpan.FromDays(365);
    o.IncludeSubDomains = true;
    o.Preload = false;           // only after you are sure every subdomain is HTTPS
});
```

**Development certificate:** `dotnet dev-certs https --trust`. Never ship `TrustServerCertificate=True` style shortcuts in HTTP clients (`ServerCertificateCustomValidationCallback = (_, _, _, _) => true`) to production.

## 2. CORS

### What it is and why browsers enforce it

The browser's **same-origin policy** stops JavaScript on `https://portal.claims.example` from reading responses from `https://api.claims.example` (different origin = different scheme, host or port). **CORS** (Cross-Origin Resource Sharing) is how the *server* tells the browser "this other origin is allowed to read my responses".

- CORS is enforced by **browsers only**. curl, Postman, server-to-server calls and attackers' scripts ignore it.
- CORS is **not** an authentication or authorization mechanism. It protects *users' browsers*, not your API. A CORS misconfiguration can let a malicious site read data using the victim's cookies.
- "Non-simple" requests (e.g. `PUT`, `DELETE`, `Content-Type: application/json`, an `Authorization` header) trigger a **preflight** `OPTIONS` request first.

```mermaid
sequenceDiagram
    participant B as Browser (portal.claims.example)
    participant A as ClaimsApi (api.claims.example)
    B->>A: OPTIONS /api/claims/1007/approve<br/>Origin, Access-Control-Request-Method: POST<br/>Access-Control-Request-Headers: authorization, content-type
    A-->>B: 204 Access-Control-Allow-Origin: https://portal.claims.example<br/>Allow-Methods, Allow-Headers
    B->>A: POST /api/claims/1007/approve (actual request)
    A-->>B: 204 + Access-Control-Allow-Origin
```

### Configuring a named policy

```json
// appsettings.json
"Cors": {
  "AllowedOrigins": [ "https://portal.claims.example", "http://localhost:5173" ]
}
```

```csharp
const string PortalCors = "ClaimsPortal";

var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];

builder.Services.AddCors(o => o.AddPolicy(PortalCors, p => p
    .WithOrigins(origins)
    .WithMethods("GET", "POST", "PUT", "PATCH", "DELETE")
    .WithHeaders("Authorization", "Content-Type", "If-Match")
    .WithExposedHeaders("ETag", "Location", "Retry-After")
    .SetPreflightMaxAge(TimeSpan.FromMinutes(10))));

var app = builder.Build();

app.UseHttpsRedirection();
app.UseCors(PortalCors);          // after routing, before auth and endpoints
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
```

Per endpoint: `[EnableCors("ClaimsPortal")]`, `[DisableCors]`, or `.RequireCors("ClaimsPortal")` on minimal endpoints/groups.

### Common mistakes

| Mistake | Why it's wrong |
| --- | --- |
| `AllowAnyOrigin()` + `AllowCredentials()` | Not allowed by the spec; ASP.NET Core throws. Working around it by reflecting any `Origin` (`SetIsOriginAllowed(_ => true)` + credentials) lets **any site** make authenticated calls with the user's cookies |
| `AllowAnyOrigin()` in production "to make it work" | Fine for a truly public, read-only, no-cookie API; wrong for ClaimsApi |
| Trailing slash in origin (`https://portal.example/`) | Origins never have a path; it won't match |
| `UseCors` in the wrong place | Must run after `UseRouting` (implicit) and before `UseAuthorization`, or preflights fail with 401/404 |
| Expecting CORS to block Postman | It won't. Use authentication and authorization |
| Forgetting `WithExposedHeaders` | JS can't read `ETag`, `Location` or custom headers without it |

Bearer tokens in `Authorization` headers are not sent automatically by browsers, so CORS + bearer tokens is lower risk than CORS + cookies. Use `AllowCredentials()` only if you really use cookies.

## 3. OWASP API Security Top 10 (2023) Mapped to ClaimsApi

| # | Risk | ClaimsApi example | Mitigation |
| --- | --- | --- | --- |
| API1 | **Broken Object Level Authorization (BOLA)** | Officer at hospital 1 calls `GET /api/claims/1002` (hospital 2) by changing the ID | Resource-based authorization on every object access; filter queries by user scope (see the Authorization page) |
| API2 | **Broken Authentication** | Accepting unsigned/expired JWTs, weak signing keys, no lockout on a login endpoint | Validate issuer, audience, lifetime, signature; strong keys; short-lived tokens; rate-limit login |
| API3 | **Broken Object Property Level Authorization** (excessive data exposure + mass assignment) | Returning the `Patient` entity with DOB and all policies; binding `Claim` entity so a client sets `Status = "Approved"` | Return DTOs with only needed fields; bind request DTOs (`CreateClaimRequest`) that have no `Status`/`ApprovedAmount` |
| API4 | **Unrestricted Resource Consumption** | `GET /api/claims?pageSize=1000000`, huge uploads, no rate limit | Cap page size, request size limits, timeouts, rate limiting (see the Rate Limiting page) |
| API5 | **Broken Function Level Authorization (BFLA)** | A Viewer calls `DELETE /api/claims/1001` or an `/api/admin/...` endpoint | Policies on every function; fallback policy; deny by default |
| API6 | **Unrestricted Access to Sensitive Business Flows** | A script approves hundreds of claims per minute, or mass-submits fake claims | Per-user limits on sensitive flows, anomaly detection, maker-checker for big approvals |
| API7 | **Server Side Request Forgery (SSRF)** | An endpoint takes a `documentUrl` and the server downloads it; attacker passes `http://169.254.169.254/` (cloud metadata) | Allow-list hosts, block private IP ranges, don't follow redirects blindly, prefer uploads to URLs |
| API8 | **Security Misconfiguration** | Developer exception page in production, permissive CORS, OpenAPI UI exposed publicly, verbose errors with stack traces | Environment-specific config, ProblemDetails without internals, security headers, hardened defaults |
| API9 | **Improper Inventory Management** | Old `/api/v1/claims` still deployed without the new checks; forgotten staging API with real data | Document every version and environment, retire old versions, OpenAPI per version (see the API Versioning page) |
| API10 | **Unsafe Consumption of APIs** | Trusting the external hospital-directory API's response blindly; following its redirects; no timeout | Validate third-party responses, TLS, timeouts, resilience, size limits (see the Calling Other APIs page) |

Note: the 2019 list had separate "Excessive Data Exposure" and "Mass Assignment" items; the 2023 list merges them into API3.

### Over-posting / mass assignment in practice

```csharp
// BAD: binds the entity; client can send "status":"Approved","approvedAmount":120000
[HttpPost]
public async Task<IActionResult> Create(Claim claim) { db.Claims.Add(claim); ... }

// GOOD: request DTO only has what the client may set
[HttpPost]
public async Task<ActionResult<ClaimDto>> Create(CreateClaimRequest req, CancellationToken ct)
{
    var claim = new Claim
    {
        PolicyId = req.PolicyId,
        HospitalId = req.HospitalId,
        ClaimDate = req.ClaimDate,
        Amount = req.Amount,
        Status = ClaimStatus.Pending        // server decides
    };
    ...
}
```

### Excessive data exposure

```csharp
// BAD: serialises entity graph (DOB, gender, every policy, every claim)
return Ok(await db.Patients.Include(p => p.Policies).ThenInclude(p => p.Claims).FirstAsync(...));

// GOOD: project to what the caller needs
public record PatientSummaryDto(int PatientId, string Name, string City);
return Ok(await db.Patients.Where(p => p.PatientId == id)
    .Select(p => new PatientSummaryDto(p.PatientId, p.Name, p.City)).FirstOrDefaultAsync(ct));
```

### SSRF guard sketch

```csharp
static async Task<bool> IsSafeUrlAsync(Uri uri)
{
    if (uri.Scheme != Uri.UriSchemeHttps) return false;
    string[] allowedHosts = ["docs.hospitalnetwork.example"];
    if (!allowedHosts.Contains(uri.Host, StringComparer.OrdinalIgnoreCase)) return false;

    var addresses = await Dns.GetHostAddressesAsync(uri.Host);
    return addresses.All(a => !IPAddress.IsLoopback(a) && !IsPrivate(a));
}
```

An allow-list is far stronger than a block-list; DNS rebinding can defeat checks done only at validation time.

## 4. SQL Injection with EF Core Raw SQL

LINQ queries are always parameterised. The danger is raw SQL.

```csharp
string city = Request.Query["city"];   // attacker sends: Pune' OR 1=1 --

// SAFE: FromSql takes a FormattableString; {city} becomes @p0
var hospitals = await db.Hospitals
    .FromSql($"SELECT * FROM Hospitals WHERE City = {city}")
    .ToListAsync(ct);

// SAFE: FromSqlInterpolated is the older name for the same thing
var h2 = await db.Hospitals.FromSqlInterpolated($"SELECT * FROM Hospitals WHERE City = {city}").ToListAsync(ct);

// SAFE: FromSqlRaw with explicit parameters
var h3 = await db.Hospitals
    .FromSqlRaw("SELECT * FROM Hospitals WHERE City = {0}", city)
    .ToListAsync(ct);

// VULNERABLE: string built before EF sees it
var bad = await db.Hospitals
    .FromSqlRaw("SELECT * FROM Hospitals WHERE City = '" + city + "'")
    .ToListAsync(ct);

// ALSO VULNERABLE: interpolated string assigned to a string variable first
string sql = $"SELECT * FROM Hospitals WHERE City = '{city}'";
var bad2 = await db.Hospitals.FromSqlRaw(sql).ToListAsync(ct);
```

| API | Input | Parameterised? |
| --- | --- | --- |
| `FromSql($"...{x}")` (EF Core 7+) | `FormattableString` | Yes |
| `FromSqlInterpolated($"...{x}")` | `FormattableString` | Yes |
| `FromSqlRaw("... {0}", x)` | string + params | Yes (the placeholders) |
| `FromSqlRaw("..." + x)` | concatenated string | **No** |
| `ExecuteSql($"...")` / `ExecuteSqlRaw` | same rules | same rules |
| `SqlQuery<T>($"...")` (EF Core 8+ for unmapped types) | `FormattableString` | Yes |

Identifiers (column names for sorting, table names) cannot be parameters. For `?sortBy=amount`, map user input through an allow-list to a known column or LINQ expression; never splice it into SQL.

Least privilege helps too: the ClaimsApi database login should have only the permissions it needs (no `db_owner`, no `DROP`).

## 5. Secrets Management

| Environment | Where secrets live |
| --- | --- |
| Local development | User Secrets (`dotnet user-secrets set "Jwt:SigningKey" "..."`), stored outside the repo |
| CI/CD | Pipeline secret variables |
| Production | Azure Key Vault / AWS Secrets Manager / HashiCorp Vault, or platform environment variables; prefer **managed identity** so there is no secret at all |

```csharp
// Key Vault as a configuration provider (Azure.Extensions.AspNetCore.Configuration.Secrets)
builder.Configuration.AddAzureKeyVault(
    new Uri($"https://{builder.Configuration["KeyVaultName"]}.vault.azure.net/"),
    new DefaultAzureCredential());
```

Rules:

- Never commit secrets in `appsettings.json`. Use `.gitignore`, secret scanning (GitHub push protection), and rotate anything that leaks.
- Prefer passwordless connections: `Authentication=Active Directory Default` for Azure SQL with managed identity.
- Don't log secrets or tokens. Don't return them in error responses.
- Rotate JWT signing keys; support multiple valid keys during rotation.

## 6. Security Headers

APIs return JSON, so many browser headers matter less than for HTML apps, but these are cheap and recommended:

| Header | Value | Why |
| --- | --- | --- |
| `X-Content-Type-Options` | `nosniff` | Stop browsers from MIME-sniffing JSON as HTML/script |
| `Strict-Transport-Security` | via `UseHsts` | Force HTTPS |
| `Cache-Control` | `no-store` for sensitive responses | Don't cache patient data in shared caches |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'` | If a response is ever rendered, nothing loads |
| `X-Frame-Options` | `DENY` | Legacy clickjacking protection |
| `Referrer-Policy` | `no-referrer` | Don't leak URLs |
| Remove `Server` | `options.AddServerHeader = false` on Kestrel | Less fingerprinting |

```csharp
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);

app.Use(async (context, next) =>
{
    var h = context.Response.Headers;
    h.XContentTypeOptions = "nosniff";
    h.XFrameOptions = "DENY";
    h["Referrer-Policy"] = "no-referrer";
    h.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
    await next();
});
```

The `NetEscapades.AspNetCore.SecurityHeaders` package is a popular alternative.

## 7. Request Size Limits and Other Resource Limits

| Limit | Default | Configure |
| --- | --- | --- |
| Kestrel max request body | ~28.6 MB (30,000,000 bytes) | `KestrelServerOptions.Limits.MaxRequestBodySize`, `[RequestSizeLimit(bytes)]`, `[DisableRequestSizeLimit]` |
| Multipart form body | 128 MB | `FormOptions.MultipartBodyLengthLimit`, `[RequestFormLimits]` |
| Request headers total | 32 KB | `Limits.MaxRequestHeadersTotalSize` |
| JSON depth | 64 | `JsonSerializerOptions.MaxDepth` |
| Page size | your code | Clamp `pageSize` to e.g. 100 |

```csharp
builder.WebHost.ConfigureKestrel(o =>
{
    o.Limits.MaxRequestBodySize = 1 * 1024 * 1024;     // 1 MB for a JSON API
    o.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(15);
});

[HttpPost("{id:int}/documents")]
[RequestSizeLimit(10 * 1024 * 1024)]                    // 10 MB just for uploads
public async Task<IActionResult> Upload(int id, IFormFile file) { ... }
```

Minimal APIs: `.WithMetadata(new RequestSizeLimitAttribute(10_000_000))`. Also consider request timeouts (`AddRequestTimeouts`, .NET 8+) so slow requests don't tie up resources.

For uploads: validate size and content type, check magic bytes, generate your own file names, store outside the web root, and scan for malware.

## 8. Anti-Forgery: When It Matters for APIs

CSRF works because browsers **automatically** attach cookies to cross-site requests.

| How the API authenticates | CSRF risk | What to do |
| --- | --- | --- |
| Bearer token in `Authorization` header (ClaimsApi) | Very low — browsers don't attach it automatically | No anti-forgery tokens needed |
| Cookie auth (SPA on same site, BFF pattern) | Real | `SameSite=Strict/Lax` cookies, plus anti-forgery tokens or a custom header check |
| Minimal API form binding (`[FromForm]`, `IFormFile`) | .NET 8+ validates anti-forgery automatically when `UseAntiforgery()` is added | Call `.DisableAntiforgery()` only for token-authenticated endpoints |

```csharp
builder.Services.AddAntiforgery();
app.UseAntiforgery();       // after auth

app.MapPost("/api/claims/{id:int}/documents", UploadDocument)
   .DisableAntiforgery();   // bearer-token endpoint, CSRF not applicable
```

## 9. Protecting Patient PII

ClaimsApi handles names, dates of birth, gender, cities and medical claims: personal and health data. Regulations (GDPR, HIPAA, India's DPDP Act, depending on where you operate) apply.

- **Minimise:** return only needed fields. A claims list doesn't need DOB.
- **Mask:** show `Ravi K.` or the last 4 characters of a policy number where full values aren't needed.
- **Encrypt in transit** (TLS) and **at rest** (SQL Server TDE; Always Encrypted for very sensitive columns).
- **Don't log PII:** log `ClaimId`, not patient names. Use the redaction support in `Microsoft.Extensions.Compliance.Redaction` (.NET 8+) for classified data.
- **Audit:** record who viewed or changed which claim and when.
- **Data Protection API** (`IDataProtector`) for encrypting values your app stores or round-trips (e.g. opaque tokens), with keys persisted and protected in production.

```csharp
public class DocumentLinkService(IDataProtectionProvider provider)
{
    private readonly ITimeLimitedDataProtector _protector =
        provider.CreateProtector("ClaimsApi.DocumentLinks").ToTimeLimitedDataProtector();

    public string CreateToken(int claimId) =>
        _protector.Protect(claimId.ToString(), lifetime: TimeSpan.FromMinutes(15));

    public int? ReadToken(string token)
    {
        try { return int.Parse(_protector.Unprotect(token)); }
        catch (CryptographicException) { return null; }   // tampered or expired
    }
}
```

Errors: use ProblemDetails with a generic message and a `traceId`; never return exception messages, SQL or stack traces outside Development.

## 10. Security Checklist

| Area | Check |
| --- | --- |
| Transport | HTTPS only, HSTS, no HTTP listener in production |
| Authentication | JWT issuer/audience/lifetime/signature validated; short token lifetime |
| Authorization | Fallback policy; policies on every endpoint; resource-based checks (BOLA) |
| Input | DTOs only (no entity binding); validation; size limits; page-size cap |
| Output | DTO projection; no internal fields; ProblemDetails without stack traces |
| Data access | LINQ or parameterised raw SQL; least-privilege DB login |
| CORS | Named policy with explicit origins; no `AllowAnyOrigin` with credentials |
| Secrets | User secrets locally; Key Vault/managed identity in production; secret scanning |
| Headers | `nosniff`, `no-store` for sensitive data, no `Server` header |
| Abuse | Rate limiting, request timeouts, limits on sensitive flows |
| Logging | No tokens/PII in logs; audit trail for approvals |
| Inventory | Every version and environment documented; old versions retired |
| Dependencies | `dotnet list package --vulnerable`; Dependabot/Renovate |
| Outbound calls | Allow-listed hosts, TLS, timeouts, response validation |

```bash
dotnet list package --vulnerable --include-transitive
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- HTTPS everywhere; HSTS for browsers; use forwarded headers behind a proxy.
- CORS is a browser relaxation of the same-origin policy, not access control. Use explicit origins; never reflect any origin with credentials.
- BOLA (API1) is the top API risk: check object ownership/scope on every access.
- Bind request DTOs to prevent mass assignment; return response DTOs to prevent data exposure.
- `FromSql($"...")` parameterises; `FromSqlRaw` with concatenation does not. Identifiers need allow-lists.
- Secrets never in source control; prefer managed identity over stored secrets.
- Limit request size, page size, time and rate.
- Anti-forgery matters for cookie-authenticated APIs, not bearer-token ones.
- Treat patient data as sensitive: minimise, mask, encrypt, don't log, audit.

**Cheat sheet**

```csharp
if (!app.Environment.IsDevelopment()) app.UseHsts();
app.UseHttpsRedirection();

builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins("https://portal.claims.example")
    .AllowAnyHeader().WithMethods("GET", "POST", "PUT", "PATCH", "DELETE")));
app.UseCors("ClaimsPortal");

db.Hospitals.FromSql($"SELECT * FROM Hospitals WHERE City = {city}");     // safe
db.Hospitals.FromSqlRaw("SELECT * FROM Hospitals WHERE City = {0}", city); // safe
// db.Hospitals.FromSqlRaw("... = '" + city + "'")                         // injectable

builder.WebHost.ConfigureKestrel(o => { o.AddServerHeader = false; o.Limits.MaxRequestBodySize = 1_048_576; });
[RequestSizeLimit(10_000_000)]

context.Response.Headers.XContentTypeOptions = "nosniff";
// dotnet user-secrets set "Jwt:SigningKey" "..."
// dotnet list package --vulnerable --include-transitive
```

**Checklist**

- [ ] Enforce HTTPS and HSTS, and explain why redirects alone are weak for APIs
- [ ] Configure a named CORS policy for the portal origin and explain preflight
- [ ] Name the OWASP API Top 10 (2023) and give a ClaimsApi example of each
- [ ] Prevent BOLA with resource-based checks and query filters
- [ ] Use request/response DTOs to prevent mass assignment and data exposure
- [ ] Write safe and unsafe EF Core raw SQL and explain the difference
- [ ] Store secrets in user secrets locally and Key Vault/managed identity in production
- [ ] Add security headers and request size limits
- [ ] Decide whether anti-forgery is needed based on how the API authenticates
- [ ] Keep patient PII out of logs and responses where not needed

**Interview questions (short answers)**

1. **What does HSTS do?** Tells browsers to use only HTTPS for the host for a period, preventing downgrade and SSL-stripping attacks.
2. **What is CORS?** A browser mechanism that lets a server allow specific other origins to read its responses, relaxing the same-origin policy.
3. **Does CORS protect your API from attackers?** No. It's enforced by browsers only; non-browser clients ignore it. Use authentication and authorization.
4. **What is a preflight request?** An `OPTIONS` request the browser sends before non-simple cross-origin requests to check allowed methods and headers.
5. **Why can't you use `AllowAnyOrigin` with `AllowCredentials`?** The CORS spec forbids a wildcard origin with credentials because any site could make authenticated requests as the user.
6. **What is BOLA?** Broken Object Level Authorization: accessing another user's object by changing its ID, because the server doesn't check access per object.
7. **BOLA vs BFLA?** BOLA is about which objects you can access; BFLA is about which functions/endpoints (e.g. admin actions) you can call.
8. **What is mass assignment and how do you prevent it?** Binding client input directly to entities so clients set fields they shouldn't; prevent with request DTOs containing only allowed fields.
9. **Is `FromSqlRaw` unsafe?** Only when you build the SQL string with user input; with `{0}` placeholders and parameters it is safe. `FromSql` with interpolation is always parameterised.
10. **What is SSRF?** Tricking the server into making requests to internal or unintended URLs; prevent with host allow-lists and blocking private addresses.
11. **Where should secrets live?** User secrets in development, a vault or managed identity in production; never in source control.
12. **Do bearer-token APIs need anti-forgery tokens?** Generally no, because browsers don't attach the header automatically; cookie-authenticated APIs do.
13. **What is the default max request body size in Kestrel?** About 28.6 MB (30,000,000 bytes); configurable globally or per endpoint.
14. **How do you protect PII in an API?** Minimise and mask fields, encrypt in transit and at rest, keep it out of logs, restrict access, and audit.
15. **What does `X-Content-Type-Options: nosniff` do?** Stops browsers guessing the content type, so a JSON response can't be interpreted as HTML or script.
