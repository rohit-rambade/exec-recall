# Capstone: Securing the Claims Platform

A step-by-step hardening project that takes the Claims API and portal from "works" to "defensible": threat model, then twelve fixes with before/after code, a final review checklist and a map from each milestone to the page that explains it.

Do this on your own copy of the project, on `localhost` or a staging environment you control, with the sample data only. Never test these techniques against systems you are not authorised to test.

## 1. Project Overview

**Starting point:** the ASP.NET Core 10 Claims API with EF Core and SQL Server (`TechNotesDb`), JWT auth with roles `Admin`, `ClaimsOfficer`, `Viewer` and a `hospital_id` claim for officers, plus the Angular/React Claims Portal. It passes its functional tests, but a review found these issues:

| # | Finding | Where | Risk |
| --- | --- | --- | --- |
| F1 | Any authenticated user can read any claim by ID | `GET /api/claims/{id}` | PHI disclosure (IDOR / BOLA) |
| F2 | Approve endpoint binds the `Claim` entity | `POST /api/claims/{id}/approve` | Mass assignment, approving any amount |
| F3 | Report query built with string concatenation | `ReportsRepository` | SQL injection |
| F4 | Upload trusts file name, type and size | `POST /api/claims/{id}/documents` | Path traversal, stored XSS, DoS |
| F5 | JWT validation disables lifetime/issuer checks; refresh tokens never rotate | `Program.cs`, `AuthService` | Token forgery/replay, long-lived sessions |
| F6 | No security headers or CSP on the SPA | Portal hosting | XSS impact, clickjacking |
| F7 | Connection string and signing key in `appsettings.json` | Repo | Secret leakage |
| F8 | API returns full patient entity; logs contain tokens and names | Controllers, logging | PHI over-exposure |
| F9 | No rate limit or lockout on login | `POST /api/auth/login` | Credential stuffing |
| F10 | No security tests or scans in CI | Pipeline | Regressions |
| F11 | No security monitoring or incident plan | Operations | Slow detection and response |

**How to work:** one branch per step, each with a failing security test first (step 11 collects them), then the fix, then a PR reviewed with the checklist in section 14.

## 2. Step 1: Threat Model

Model before fixing, so you fix the most important things first and spot issues the review missed. See Threat Modelling.

### Data flow diagram

```mermaid
graph LR
  User["Officer / Viewer (browser)"] -->|"HTTPS: login, claims, uploads"| Portal["Claims Portal SPA"]
  Portal -->|"HTTPS + Bearer JWT"| API["Claims API"]
  subgraph TB1["Trust boundary: Azure private network"]
    API -->|"SQL (TLS)"| DB[("TechNotesDb<br/>Patients, Policies, Claims")]
    API -->|"Blob (TLS)"| Docs[("Claim documents")]
    API -->|"secrets"| KV["Key Vault"]
  end
  API -->|"logs"| Logs["App Insights / Log Analytics"]
  Admin["Admin"] -->|"HTTPS + MFA"| API
```

Trust boundaries: browser to API (untrusted input crosses here), API to data stores, API to logs (data leaves the app's control).

### STRIDE table

| Threat | Example against the Claims platform | Mitigation (step) |
| --- | --- | --- |
| **S**poofing | Forged or replayed JWT; stolen refresh token; credential stuffing on login | Strict JWT validation, rotation with reuse detection, rate limit and lockout (6, 10) |
| **T**ampering | Client sets `status=Approved` or a larger `approvedAmount`; SQL injection modifies data | DTOs and policy limits; parameterised SQL (3, 4) |
| **R**epudiation | Officer denies approving claim 1002 | Audit log of approvals with user, time, amount (12) |
| **I**nformation disclosure | Officer reads another hospital's claim; PHI in logs; secrets in repo | Resource-based authz, DTOs, log redaction, Key Vault (2, 8, 9) |
| **D**enial of service | 2 GB uploads; login flood; huge report queries | Size limits, rate limiting, query limits (5, 10) |
| **E**levation of privilege | Viewer calls approve; uploaded HTML runs script in the portal origin | Policies on every endpoint; safe file serving and CSP (3, 5, 7) |

Rank by likelihood and impact: F1 (IDOR on PHI) and F3 (SQL injection) are the top priorities, followed by F5 and F2.

## 3. Step 2: Fix IDOR on `GET /api/claims/{id}`

**Before:** authenticated is not the same as authorised.

```csharp
[Authorize]
[HttpGet("{id:int}")]
public async Task<ActionResult<Claim>> Get(int id)
{
    var claim = await db.Claims.Include(c => c.Policy).ThenInclude(p => p.Patient)
                               .FirstOrDefaultAsync(c => c.ClaimId == id);
    return claim is null ? NotFound() : Ok(claim);       // any user, any claim
}
```

**After:** a resource-based policy checks the claim's hospital against the user's claim, and the response is a DTO.

```csharp
public record SameHospitalRequirement : IAuthorizationRequirement;

public class SameHospitalHandler : AuthorizationHandler<SameHospitalRequirement, ClaimEntity>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx,
        SameHospitalRequirement req, ClaimEntity claim)
    {
        if (ctx.User.IsInRole("Admin") || ctx.User.IsInRole("Viewer"))   // business rule: org-wide read
            ctx.Succeed(req);
        else if (ctx.User.IsInRole("ClaimsOfficer")
                 && int.TryParse(ctx.User.FindFirst("hospital_id")?.Value, out var h)
                 && h == claim.HospitalId)
            ctx.Succeed(req);
        return Task.CompletedTask;
    }
}

// Program.cs
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("SameHospital", p => p.AddRequirements(new SameHospitalRequirement()))
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
builder.Services.AddSingleton<IAuthorizationHandler, SameHospitalHandler>();

// Controller
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims.AsNoTracking().FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();

    var result = await authz.AuthorizeAsync(User, claim, "SameHospital");
    if (!result.Succeeded) return NotFound();             // don't reveal that the claim exists

    return Ok(ClaimDto.From(claim));
}
```

**Also fix the list endpoint** by filtering in the query, so officers never receive other hospitals' rows:

```csharp
IQueryable<ClaimEntity> q = db.Claims.AsNoTracking();
if (User.IsInRole("ClaimsOfficer"))
{
    var hospitalId = int.Parse(User.FindFirst("hospital_id")!.Value);
    q = q.Where(c => c.HospitalId == hospitalId);
}
```

**Verify:** an officer with `hospital_id=1` (City Care) gets `404` for claim 1002 (Lifeline) and `200` for 1001 and 1007. See Broken Access Control & IDOR and Authorization Models.

## 4. Step 3: Fix Mass Assignment on Approve

**Before:** the client controls every field, and any authenticated user can approve.

```csharp
[Authorize]
[HttpPost("{id:int}/approve")]
public async Task<IActionResult> Approve(int id, Claim input)
{
    var claim = await db.Claims.FindAsync(id);
    db.Entry(claim!).CurrentValues.SetValues(input);    // status, amount, hospital, patient... all from client
    await db.SaveChangesAsync();
    return NoContent();
}
```

A request body `{"status":"Approved","approvedAmount":1000000,"hospitalId":1}` approves an inflated amount and moves the claim.

**After:** a DTO with only what the approver may set, a role policy, the resource check, business rules on the server, and a limit policy for large approvals.

```csharp
public record ApproveClaimRequest(
    [Range(1, 10_000_000)] decimal ApprovedAmount,
    [MaxLength(500)] string? Note);

builder.Services.AddAuthorizationBuilder()
    .AddPolicy("CanApprove", p => p.RequireRole("ClaimsOfficer", "Admin"));

[Authorize(Policy = "CanApprove")]
[HttpPost("{id:int}/approve")]
public async Task<IActionResult> Approve(int id, ApproveClaimRequest req,
    IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();
    if (!(await authz.AuthorizeAsync(User, claim, "SameHospital")).Succeeded) return NotFound();

    if (claim.Status != ClaimStatus.Pending)
        return Problem(statusCode: 409, title: "Only pending claims can be approved");
    if (req.ApprovedAmount > claim.Amount)
        return Problem(statusCode: 422, title: "Approved amount exceeds claimed amount");
    if (req.ApprovedAmount > 100_000 && !User.IsInRole("Admin"))
        return Problem(statusCode: 403, title: "Approvals above 100000 need an Admin");  // maker-checker limit

    claim.Status = ClaimStatus.Approved;
    claim.ApprovedAmount = req.ApprovedAmount;
    claim.ApprovedBy = User.FindFirstValue(ClaimTypes.NameIdentifier);
    claim.ApprovedAt = DateTimeOffset.UtcNow;
    await db.SaveChangesAsync(ct);

    audit.ClaimApproved(claim.ClaimId, claim.ApprovedBy!, req.ApprovedAmount);   // step 12
    return NoContent();
}
```

Unknown JSON properties are ignored by default; you can make them an error to surface attempts (`JsonSerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow`). See Insecure Deserialization & Mass Assignment.

**Verify:** claim 1002 (Lifeline, 120000) cannot be approved by a Lifeline officer above 100000; a `Viewer` gets `403`; a `status` field in the body has no effect.

## 5. Step 4: Parameterise the Reporting Query

**Before:** a "claims by patient and status" report for admins.

```csharp
public async Task<List<ClaimReportRow>> SearchAsync(string patientName, string status, string sortBy)
{
    var sql = "SELECT c.ClaimId, p.Name, c.Amount, c.Status FROM Claims c " +
              "JOIN Policies po ON po.PolicyId = c.PolicyId JOIN Patients p ON p.PatientId = po.PatientId " +
              $"WHERE p.Name LIKE '%{patientName}%' AND c.Status = '{status}' ORDER BY {sortBy}";
    return await db.Database.SqlQueryRaw<ClaimReportRow>(sql).ToListAsync();
}
```

`patientName = "' OR 1=1 --"` returns every claim. Worse inputs can change data if the database login allows it.

**After:** values become parameters; identifiers (the sort column) come from an allow-list, because parameters cannot replace column names.

```csharp
public async Task<List<ClaimReportRow>> SearchAsync(string patientName, ClaimStatus status,
    string sortBy, CancellationToken ct)
{
    var like = $"%{patientName}%";
    var statusText = status.ToString();          // enum: only known values reach the query

    IQueryable<ClaimReportRow> query = db.Database.SqlQuery<ClaimReportRow>($"""
        SELECT c.ClaimId, p.Name, c.Amount, c.Status
        FROM Claims c
        JOIN Policies po ON po.PolicyId = c.PolicyId
        JOIN Patients p  ON p.PatientId = po.PatientId
        WHERE p.Name LIKE {like} AND c.Status = {statusText}
        """);                                      // {like}, {statusText} become @p0, @p1

    query = sortBy?.ToLowerInvariant() switch      // allow-list: user input never becomes SQL text
    {
        "amount"  => query.OrderByDescending(r => r.Amount),
        "patient" => query.OrderBy(r => r.Name),
        _         => query.OrderBy(r => r.ClaimId)
    };

    return await query.Take(500).ToListAsync(ct);
}
```

`SqlQuery` with an interpolated string turns `{like}` and `{statusText}` into parameters, and EF Core composes the LINQ `OrderBy`/`Take` around it. If you ever must append an `ORDER BY` fragment to raw SQL, build it only from a fixed allow-list (`"amount" -> "c.Amount"`), never from the input string. Better still, use LINQ (`EF.Functions.Like(p.Name, like)`), which is parameterised by design. Also run the API under a database user with only `SELECT/INSERT/UPDATE` on the tables it needs, never `db_owner`. See Injection: SQL, NoSQL & Command Injection.

## 6. Step 5: Secure the Document Upload Endpoint

**Before:**

```csharp
[HttpPost("{id:int}/documents")]
public async Task<IActionResult> Upload(int id, IFormFile file)
{
    var path = Path.Combine("wwwroot/uploads", file.FileName);       // "../../appsettings.json"
    using var stream = System.IO.File.Create(path);
    await file.CopyToAsync(stream);                                    // any size, any type, served publicly
    return Ok($"/uploads/{file.FileName}");
}
```

Problems: path traversal via the file name, any type (an `.html` file served from the app origin is stored XSS), no size limit, no authorization on the claim, files publicly reachable.

**After:**

```csharp
private static readonly Dictionary<string, (string Mime, byte[] Magic)> Allowed = new()
{
    [".pdf"] = ("application/pdf", "%PDF"u8.ToArray()),
    [".png"] = ("image/png", [0x89, 0x50, 0x4E, 0x47]),
    [".jpg"] = ("image/jpeg", [0xFF, 0xD8, 0xFF])
};

[Authorize(Policy = "CanApprove")]
[HttpPost("{id:int}/documents")]
[RequestSizeLimit(10 * 1024 * 1024)]                                  // 10 MB
public async Task<IActionResult> Upload(int id, IFormFile file, IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null || !(await authz.AuthorizeAsync(User, claim, "SameHospital")).Succeeded) return NotFound();

    var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
    if (file.Length == 0 || !Allowed.TryGetValue(ext, out var rule)) return BadRequest("Unsupported file type");

    await using var input = file.OpenReadStream();
    var header = new byte[rule.Magic.Length];
    await input.ReadExactlyAsync(header, ct);
    if (!header.AsSpan().SequenceEqual(rule.Magic)) return BadRequest("File content does not match type");
    input.Position = 0;

    var documentId = Guid.NewGuid();                                     // server-generated name
    var blob = documents.GetBlobClient($"{id}/{documentId}{ext}");       // private container
    await blob.UploadAsync(input, new BlobUploadOptions
    {
        HttpHeaders = new BlobHttpHeaders { ContentType = rule.Mime },
        Metadata = new Dictionary<string, string> { ["uploadedBy"] = User.FindFirstValue(ClaimTypes.NameIdentifier)! }
    }, ct);

    var originalName = Path.GetFileName(file.FileName);                 // metadata only, never a path
    db.ClaimDocuments.Add(new ClaimDocument
    {
        Id = documentId, ClaimId = id,
        OriginalName = originalName.Length > 100 ? originalName[..100] : originalName,
        ContentType = rule.Mime, Size = file.Length, Status = ScanStatus.Pending
    });
    await db.SaveChangesAsync(ct);
    return Accepted(new { documentId });                                 // available after malware scan
}
```

Downloads go through an authorised endpoint that returns `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and the stored content type, only after the malware scan (for example Defender for Storage) marks the file clean. Set Kestrel/IIS body limits globally as well. See File Upload Security.

## 7. Step 6: Harden JWT Validation and Rotate Refresh Tokens

**Before:**

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o => o.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuer = false,
        ValidateAudience = false,
        ValidateLifetime = false,                                    // expired tokens accepted forever
        IssuerSigningKey = new SymmetricSecurityKey("secret123"u8.ToArray())   // short, in source
    });
```

**After (validation):**

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        var jwt = builder.Configuration.GetSection("Jwt");
        o.MapInboundClaims = false;
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidateIssuer = true,  ValidIssuer = jwt["Issuer"],
            ValidateAudience = true, ValidAudience = jwt["Audience"],        // "claims-api"
            ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30),
            ValidateIssuerSigningKey = true,
            IssuerSigningKey = new SymmetricSecurityKey(Convert.FromBase64String(jwt["SigningKey"]!)), // 256+ bits, from Key Vault
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],                // reject "none" and alg confusion
            RoleClaimType = "role", NameClaimType = "sub"
        };
    });
```

If you use Entra ID or another identity provider, set `Authority` and `Audience` instead and let the handler fetch signing keys from the OIDC metadata (asymmetric keys, no shared secret). Access tokens live 5-15 minutes.

**After (refresh token rotation with reuse detection):**

```csharp
public async Task<TokenPair?> RefreshAsync(string presentedToken, CancellationToken ct)
{
    var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(presentedToken)));  // store hashes only
    var stored = await db.RefreshTokens.Include(r => r.User)
                         .FirstOrDefaultAsync(r => r.TokenHash == hash, ct);
    if (stored is null) return null;

    if (stored.RevokedAt is not null)                    // a used token came back: likely theft
    {
        await RevokeFamilyAsync(stored.FamilyId, "reuse detected", ct);
        security.RefreshTokenReuse(stored.UserId, stored.FamilyId);
        return null;
    }
    if (stored.ExpiresAt < DateTimeOffset.UtcNow) return null;

    var (newRaw, newEntity) = RefreshToken.Create(stored.UserId, stored.FamilyId,
                                                  absoluteExpiry: stored.FamilyExpiresAt);  // no endless extension
    stored.RevokedAt = DateTimeOffset.UtcNow;
    stored.ReplacedByHash = newEntity.TokenHash;
    db.RefreshTokens.Add(newEntity);
    await db.SaveChangesAsync(ct);

    return new TokenPair(CreateAccessToken(stored.User), newRaw);
}
```

Refresh tokens are 32+ random bytes from `RandomNumberGenerator`, stored hashed, sent to browsers in an `HttpOnly; Secure; SameSite=Strict` cookie scoped to `/api/auth`, rotated on every use, and revoked on logout and password change. See JWT Security and Authentication Done Right.

## 8. Step 7: Security Headers and CSP for the SPA

**Before:** the portal is served with no security headers, and one component renders claim notes as HTML.

```ts
// Angular: bypasses sanitisation for officer notes
this.noteHtml = this.sanitizer.bypassSecurityTrustHtml(claim.note);
```

**After (code):** render as text (`{{ claim.note }}` in Angular, `{note}` in React), or sanitise with a vetted library if rich text is truly needed. Remove `bypassSecurityTrust*` and `dangerouslySetInnerHTML` unless reviewed.

**After (headers):** if the API host also serves the built SPA:

```csharp
app.Use(async (ctx, next) =>
{
    var h = ctx.Response.Headers;
    h.ContentSecurityPolicy =
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
        "connect-src 'self' https://login.microsoftonline.com; frame-ancestors 'none'; " +
        "base-uri 'self'; form-action 'self'; object-src 'none'";
    h.XContentTypeOptions = "nosniff";
    h["Referrer-Policy"] = "strict-origin-when-cross-origin";
    h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    h["Cross-Origin-Opener-Policy"] = "same-origin";
    await next();
});
app.UseHsts();                    // production only
app.UseHttpsRedirection();
```

If the SPA is hosted on Azure Static Web Apps or a CDN, set the same headers in its configuration (`staticwebapp.config.json` `globalHeaders`). Roll CSP out with `Content-Security-Policy-Report-Only` first, fix violations (inline scripts, inline styles from component libraries; Angular can use nonces via `ngCspNonce`), then enforce. Header and directive support varies by browser; check current docs. See Content Security Policy & Security Headers and Front-End Security (Angular & React).

## 9. Step 8: Secrets to Key Vault with Managed Identity

**Before:** `appsettings.json` in git.

```json
{
  "ConnectionStrings": { "TechNotesDb": "Server=sql-claims;Database=TechNotesDb;User Id=sa;Password=P@ssw0rd!" },
  "Jwt": { "SigningKey": "secret123" }
}
```

**After:**

1. **Rotate** every exposed value first (new SQL password or switch to Entra auth, new signing key). Removing a secret from git does not un-leak it; history and clones keep it.
2. Store remaining secrets (JWT signing key, third-party API keys) in Key Vault; use RBAC (`Key Vault Secrets User` for the app's managed identity only).
3. Use managed identity for SQL so there is no password at all.
4. Use user secrets locally; enable secret scanning with push protection.

```csharp
// Program.cs
if (builder.Environment.IsProduction())
{
    builder.Configuration.AddAzureKeyVault(
        new Uri(builder.Configuration["KeyVault:Uri"]!),
        new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned));   // Key Vault secret "Jwt--SigningKey" -> Jwt:SigningKey
}
```

```json
{
  "ConnectionStrings": {
    "TechNotesDb": "Server=tcp:sql-claims-prod.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Managed Identity;Encrypt=True;"
  },
  "KeyVault": { "Uri": "https://kv-claims-prod.vault.azure.net/" }
}
```

```bash
# Local development: never in appsettings.json
dotnet user-secrets set "Jwt:SigningKey" "$(openssl rand -base64 32)"
```

The `ManagedIdentityCredential` constructor shape has changed across Azure.Identity versions; check the current API. See Secrets Management and Cloud & Container Security Basics.

## 10. Step 9: PHI Minimisation and Log Redaction

**Before:**

```csharp
return Ok(await db.Patients.Include(p => p.Policies).ThenInclude(p => p.Claims).FirstAsync(p => p.PatientId == id));

logger.LogInformation("User {User} with token {Token} viewed patient {Patient} DOB {Dob} diagnosis {Diagnosis}",
    user, token, patient.Name, patient.DateOfBirth, claim.Diagnosis);
```

**After (minimise output):** return only what each screen needs; mask what isn't needed in full.

```csharp
public record ClaimDto(int ClaimId, string PatientName, string Hospital, decimal Amount, string Status, DateOnly ClaimDate)
{
    public static ClaimDto From(ClaimEntity c) =>
        new(c.ClaimId, c.Policy.Patient.Name, c.Hospital.Name, c.Amount, c.Status.ToString(), c.ClaimDate);
}
// No DOB, no diagnosis in the list view; the detail view for officers adds diagnosis, never for Viewers.
```

**After (logs):** log identifiers, not content; redact by data classification.

```csharp
logger.LogInformation("Claim {ClaimId} viewed by {UserId}", claim.ClaimId, userId);   // no names, no tokens

// Microsoft.Extensions.Compliance.Redaction: classify and redact automatically
builder.Services.AddRedaction(r =>
{
    r.SetRedactor<ErasingRedactor>(new DataClassificationSet(ClaimsTaxonomy.Phi));
    r.SetHmacRedactor(o => { o.Key = builder.Configuration["Redaction:Key"]; o.KeyId = 1; },
                      new DataClassificationSet(ClaimsTaxonomy.Pii));   // stable pseudonym for correlation
});
builder.Logging.EnableRedaction();

public partial class ClaimLog
{
    [LoggerMessage(Level = LogLevel.Information, Message = "Claim {ClaimId} submitted for patient {PatientName}")]
    public static partial void ClaimSubmitted(ILogger logger, int claimId, [PhiData] string patientName);
}
```

`ClaimsTaxonomy` and `[PhiData]` are your own classification types built on `DataClassification`; API details of the redaction packages may change, so check the current Microsoft docs. Also: no request bodies in logs for claim endpoints, turn off `EnableSensitiveDataLogging` in EF Core outside development, and set `Cache-Control: no-store` on PHI responses. See Protecting Sensitive Data (PII & PHI).

## 11. Step 10: Rate Limiting and Lockout on Login

**Before:** unlimited login attempts with different messages for "unknown user" and "wrong password".

**After:**

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("login", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});
app.UseRateLimiter();

app.MapPost("/api/auth/login", async (LoginRequest req, AuthService auth, CancellationToken ct) =>
{
    var result = await auth.LoginAsync(req.Email, req.Password, ct);
    return result.Succeeded
        ? Results.Ok(result.Tokens)
        : Results.Problem(statusCode: 401, title: "Invalid email or password");   // same message for every failure
})
.RequireRateLimiting("login")
.AllowAnonymous();
```

```csharp
// With ASP.NET Core Identity: per-account lockout
builder.Services.Configure<IdentityOptions>(o =>
{
    o.Lockout.MaxFailedAccessAttempts = 5;
    o.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
    o.Lockout.AllowedForNewUsers = true;
});
var result = await signInManager.PasswordSignInAsync(user, password, isPersistent: false, lockoutOnFailure: true);
```

Behind Front Door or a proxy, configure forwarded headers correctly before partitioning by IP, or rate limit at the edge (WAF rate-limit rules). Combine per-IP limits (stuffing from one source) with per-account lockout (targeted guessing), but keep lockouts temporary so attackers cannot permanently lock out real officers. MFA is the strongest defence against credential stuffing. Alert on spikes of failures. See Authentication Done Right and API Security.

## 12. Step 11: Security Tests

**Integration tests per role** turn every fix above into a regression test. Use `WebApplicationFactory` with a test authentication handler (see Security Testing: SAST, DAST & Code Review).

```csharp
public static TheoryData<string?, string, string, object?, int> Matrix => new()
{
    { null,            "GET",  "/api/claims/1001",          null,                                401 },
    { "Viewer",        "GET",  "/api/claims/1001",          null,                                200 },
    { "ClaimsOfficer", "GET",  "/api/claims/1002",          null,                                404 }, // IDOR, hospital 1
    { "Viewer",        "POST", "/api/claims/1007/approve",  new { approvedAmount = 15000 },      403 },
    { "ClaimsOfficer", "POST", "/api/claims/1007/approve",  new { approvedAmount = 999999 },     422 }, // > claimed
    { "ClaimsOfficer", "POST", "/api/claims/1007/approve",  new { approvedAmount = 15000, status = "Rejected" }, 204 },
};

[Theory, MemberData(nameof(Matrix))]
public async Task Claims_endpoints_enforce_access(string? role, string method, string url, object? body, int expected)
{
    var client = role is null ? factory.CreateClient() : factory.AsRole(role, hospitalId: 1);
    var req = new HttpRequestMessage(new HttpMethod(method), url)
    { Content = body is null ? null : JsonContent.Create(body) };

    var res = await client.SendAsync(req);

    Assert.Equal(expected, (int)res.StatusCode);
}

[Fact]
public async Task Report_search_treats_sql_as_data()
{
    var res = await factory.AsRole("Admin").GetAsync("/api/reports/claims?patientName=%27%20OR%201%3D1%20--");
    var rows = await res.Content.ReadFromJsonAsync<List<ClaimReportRow>>();
    Assert.Empty(rows!);
}

[Fact]
public async Task Upload_rejects_html_disguised_as_pdf()
{
    var content = new MultipartFormDataContent
    {
        { new ByteArrayContent("<html><script>alert(1)</script>"u8.ToArray()), "file", "report.pdf" }
    };
    var res = await factory.AsRole("ClaimsOfficer", hospitalId: 1).PostAsync("/api/claims/1001/documents", content);
    Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
}
```

Use a fresh test database per run (Testcontainers SQL Server or a seeded LocalDB) so approvals don't leak between tests.

**ZAP baseline in CI** against the staging deployment (yours, with test data):

```yaml
zap-baseline:
  needs: deploy-staging
  runs-on: ubuntu-latest
  permissions:
    contents: read
  steps:
    - uses: actions/checkout@v4
    - uses: zaproxy/action-baseline@v0.14.0      # pin by SHA; check current version
      with:
        target: https://claims-staging.example.test
        rules_file_name: .zap/rules.tsv
        fail_action: true
```

Add CodeQL, dependency review, `dotnet list package --vulnerable` and `npm audit` from DevSecOps & CI/CD Security, and require them on `main`.

## 13. Step 12: Monitoring and an Incident Playbook

**Security events to emit** (structured, no PHI, no tokens):

```csharp
public partial class SecurityLog(ILogger<SecurityLog> logger)
{
    [LoggerMessage(EventId = 4001, Level = LogLevel.Warning, Message = "Login failed for {UserIdHash} from {Ip}")]
    public partial void LoginFailed(string userIdHash, string ip);

    [LoggerMessage(EventId = 4003, Level = LogLevel.Warning, Message = "Access denied: {UserId} to claim {ClaimId}")]
    public partial void ClaimAccessDenied(string userId, int claimId);

    [LoggerMessage(EventId = 4010, Level = LogLevel.Critical, Message = "Refresh token reuse for {UserId}, family {FamilyId}")]
    public partial void RefreshTokenReuse(string userId, Guid familyId);

    [LoggerMessage(EventId = 5001, Level = LogLevel.Information, Message = "Claim {ClaimId} approved by {UserId} amount {Amount}")]
    public partial void ClaimApproved(int claimId, string userId, decimal amount);
}
```

**Alerts** (Application Insights / Log Analytics, routed to on-call):

| Signal | Threshold (example) | Likely meaning |
| --- | --- | --- |
| Login failures | > 50 / 5 min overall or > 10 for one account | Credential stuffing / guessing |
| `ClaimAccessDenied` | > 20 / 10 min for one user | IDOR probing or broken client |
| Refresh token reuse | Any | Stolen token |
| Approvals | > 3x a user's normal daily volume | Compromised officer account or fraud |
| Key Vault reads | From an identity other than the API | Leaked credential |
| `5xx` spike on report endpoint | Sudden increase | Injection attempts or outage |

**Incident playbook: suspected PHI exposure via the claims API**

```text
1. Triage (first hour)
   - Incident lead and channel; record timeline. Confirm the alert with logs (who, what, when, which claims).
2. Contain
   - Disable or lock affected accounts; revoke refresh token families; rotate signing key if forgery suspected.
   - Block abusive IPs at Front Door; feature-flag off the vulnerable endpoint if needed.
3. Preserve evidence
   - Export relevant logs; snapshot configuration; do not delete anything.
4. Eradicate and recover
   - Fix the root cause (e.g. missing resource check) with a test; deploy through the pipeline; verify.
5. Assess and notify
   - Determine which patients' data was accessed. Involve privacy/legal/compliance early:
     health-data and privacy laws (HIPAA, GDPR, India's DPDP Act, local rules) can impose notification deadlines.
6. Learn
   - Blameless post-incident review; add detection for this pattern; update threat model and checklist.
```

Run a tabletop exercise with this playbook before you need it. See Logging, Monitoring & Incident Response.

## 14. Final Security Review Checklist

**Access control**
- [ ] Fallback policy requires authentication; anonymous endpoints are explicit and few
- [ ] Every object access checks ownership/hospital (resource-based authorization); lists are filtered in the query
- [ ] Function-level policies on approve, upload, admin and report endpoints

**Input and output**
- [ ] Request DTOs everywhere; no entity binding; validation attributes and server-side business rules
- [ ] No string-built SQL; identifiers from allow-lists; least-privilege database user
- [ ] Uploads: size limit, extension + magic-byte check, server-generated names, private storage, malware scan, attachment download
- [ ] Response DTOs with minimum PHI; `Cache-Control: no-store` on sensitive responses

**Authentication and sessions**
- [ ] JWT: issuer, audience, lifetime, signature, algorithm validated; short access tokens
- [ ] Refresh tokens: random, hashed, rotated, reuse-detected, revocable, HttpOnly cookie
- [ ] Login: rate limited, lockout, generic errors, MFA available for officers and admins

**Browser**
- [ ] CSP enforced (no `unsafe-inline` scripts), `frame-ancestors 'none'`, `nosniff`, HSTS, Referrer-Policy
- [ ] No unreviewed `bypassSecurityTrust*` / `dangerouslySetInnerHTML`; CORS restricted to portal origins

**Secrets and infrastructure**
- [ ] No secrets in git (history cleaned and values rotated); Key Vault + managed identity; push protection on
- [ ] Private endpoints for SQL, Storage, Key Vault; WAF in front; HTTPS only

**Logging and operations**
- [ ] No tokens, passwords or PHI in logs; redaction configured; security events emitted
- [ ] Alerts wired to on-call; incident playbook written and rehearsed

**Pipeline**
- [ ] Security integration tests, CodeQL, dependency and container scans, ZAP baseline required on `main`
- [ ] Least-privilege workflow tokens, OIDC deploys, actions pinned by SHA, production approvals

## 15. Milestones and Where to Learn More

| Milestone | What you built | Pages |
| --- | --- | --- |
| 1. Threat model | DFD, STRIDE table, prioritised findings | Threat Modelling, Security Principles |
| 2. IDOR fix | Resource-based `SameHospital` policy, filtered lists | Broken Access Control & IDOR, Authorization Models |
| 3. Mass assignment fix | `ApproveClaimRequest`, business rules, approval limit | Insecure Deserialization & Mass Assignment, API Security |
| 4. SQL injection fix | Parameterised `SqlQuery`, allow-listed sort | Injection: SQL, NoSQL & Command Injection |
| 5. Upload hardening | Type/size checks, blob storage, scan, safe download | File Upload Security |
| 6. JWT and refresh tokens | Strict validation, rotation with reuse detection | JWT Security, Authentication Done Right, OAuth 2.0 & OpenID Connect |
| 7. Headers and CSP | Header middleware, CSP rollout, no unsafe HTML | Content Security Policy & Security Headers, Cross-Site Scripting (XSS), Front-End Security (Angular & React) |
| 8. Secrets | Key Vault, managed identity, rotation | Secrets Management, Cloud & Container Security Basics |
| 9. PHI minimisation | DTOs, redaction, no-store | Protecting Sensitive Data (PII & PHI), Encryption in Transit & at Rest |
| 10. Login protection | Rate limiter, lockout, generic errors | Authentication Done Right, Password Storage & Hashing |
| 11. Security tests | Role matrix tests, ZAP baseline in CI | Security Testing: SAST, DAST & Code Review, DevSecOps & CI/CD Security |
| 12. Monitoring and response | Security events, alerts, playbook | Logging, Monitoring & Incident Response |

## 16. Practice

1. **Extend the threat model.** A new endpoint `POST /api/claims/import` accepts a URL to a hospital's CSV file. Which STRIDE categories apply and what do you add?
   *Answer:* SSRF (information disclosure/elevation: metadata URL `http://169.254.169.254/`), tampering (malicious CSV, formula injection), DoS (huge files). Prefer uploads to URLs; otherwise allow-list hosts, block private ranges, limit size and time. See Server-Side Request Forgery (SSRF).

2. **Find the regression.** A later PR changes the detail query to `db.Claims.FindAsync(id)` and removes the `AuthorizeAsync` call "because the list endpoint already filters". Which test fails?
   *Answer:* the matrix row `ClaimsOfficer GET /api/claims/1002 -> 404`. Filtering lists does not protect direct object access.

3. **Choose the status code.** Why return `404` rather than `403` when an officer requests another hospital's claim?
   *Answer:* `403` confirms the claim exists, which helps enumeration. `404` reveals nothing; log the denial for monitoring.

4. **Prioritise.** You have one day before a demo to real hospitals. Which three steps do you do first?
   *Answer:* IDOR (step 2), SQL injection (step 4) and secrets rotation (step 8): they expose PHI or the whole database with the least attacker effort.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Start with a threat model so fixes follow risk, not habit; STRIDE per element of the DFD.
- Authorization is per object: check the claim's hospital against the user every time, and filter lists in the query.
- Bind DTOs, never entities; the server decides status and enforces approval limits.
- Parameterise values; allow-list identifiers; least-privilege database login.
- Uploads: limit, verify type by content, rename, store privately, scan, serve as attachment.
- Validate every JWT property; rotate refresh tokens with reuse detection.
- CSP and security headers reduce XSS and clickjacking impact; fix the unsafe rendering too.
- Secrets live in Key Vault with managed identity; rotate anything that was ever committed.
- Return and log the minimum PHI; redact by classification.
- Rate limit and lock out logins; alert on reuse, denial spikes and unusual approvals; rehearse the playbook.
- Every fix gets a regression test, and the pipeline enforces them.

**Cheat sheet**

```text
IDOR       authz.AuthorizeAsync(User, claim, "SameHospital") -> 404 if not; lists: Where(c => c.HospitalId == userHospital)
Mass asgn  ApproveClaimRequest(ApprovedAmount, Note); server sets Status/ApprovedBy; > 100000 needs Admin
SQLi       db.Database.SqlQuery<T>($"... {param} ...") or LINQ; ORDER BY from allow-list; no db_owner
Upload     [RequestSizeLimit]; ext + magic bytes; Guid name; private blob; scan; Content-Disposition: attachment
JWT        ValidateIssuer/Audience/Lifetime/SigningKey = true; ValidAlgorithms; ClockSkew 30s; 5-15 min tokens
Refresh    random 32B, SHA-256 hash stored, rotate each use, reuse -> revoke family, HttpOnly Secure SameSite cookie
Headers    CSP default-src 'self'; frame-ancestors 'none'; nosniff; HSTS; Referrer-Policy; Report-Only first
Secrets    AddAzureKeyVault + ManagedIdentityCredential; SQL "Authentication=Active Directory Managed Identity"
PHI        DTOs, no DOB/diagnosis unless needed; AddRedaction + EnableRedaction; Cache-Control: no-store
Login      AddRateLimiter "login" policy; Identity lockout 5 / 15 min; same error for all failures; MFA
Tests      role x endpoint matrix; IDOR; mass assignment; SQLi as data; upload type; ZAP baseline on staging
Respond    triage -> contain -> preserve -> eradicate -> notify (legal) -> learn
```

**Checklist**

- [ ] Threat model with DFD and STRIDE table is in the repo and up to date
- [ ] IDOR fixed on detail, list, approve and upload endpoints, with tests
- [ ] Approve endpoint uses a DTO, role policy, resource check and amount limits
- [ ] No string-built SQL remains (CodeQL/Semgrep clean)
- [ ] Upload endpoint passes size, type, name and storage checks
- [ ] JWT validation strict; refresh tokens rotated with reuse detection
- [ ] CSP and security headers enforced on the portal
- [ ] Secrets moved to Key Vault and rotated; managed identity for SQL
- [ ] Logs free of tokens and PHI; security events and alerts in place
- [ ] Security tests and scans required in CI; incident playbook rehearsed

**Interview questions (short answers)**

1. **Where would you start securing an existing API?** Threat model it, then fix the highest-risk findings (broken access control, injection, secrets) first.
2. **How do you fix IDOR in ASP.NET Core?** Load the resource, call `IAuthorizationService.AuthorizeAsync` with a resource-based policy, and filter list queries by the user's scope.
3. **Why `404` instead of `403` for unauthorised objects?** It avoids confirming the object exists.
4. **How do you prevent mass assignment?** Bind request DTOs containing only client-settable fields; set sensitive fields on the server.
5. **How do you parameterise dynamic ORDER BY?** You can't parameterise identifiers; map user input to an allow-list of column names.
6. **What makes an upload endpoint safe?** Authorization, size limit, allow-listed type checked by content, server-generated name, private storage, malware scan, download as attachment.
7. **Which JWT validation settings matter?** Issuer, audience, lifetime (small skew), signing key and allowed algorithms.
8. **What is refresh token reuse detection?** If an already-rotated token is presented, revoke the whole token family because it was probably stolen.
9. **How do you roll out CSP safely?** Report-Only first, fix violations, then enforce; avoid `unsafe-inline` for scripts.
10. **A secret was committed last year. What now?** Rotate it immediately, then remove it from history, move it to Key Vault and enable push protection.
11. **How do you keep PHI out of logs?** Log IDs not content, use classification-based redaction, never log bodies or tokens.
12. **Rate limiting vs account lockout?** Rate limiting caps requests per source; lockout caps failures per account; use both, with temporary lockouts.
13. **How do you stop a fixed vulnerability coming back?** A regression test for it in CI, plus a SAST rule if the pattern is detectable.
14. **What are the first steps when PHI exposure is suspected?** Contain (revoke, block, disable), preserve evidence, then fix, assess scope and involve legal for notification.
