# Secure Coding in ASP.NET Core

A hardening walkthrough of the Claims API `Program.cs`: transport, authentication and a deny-by-default fallback policy, input validation, safe error output, rate and size limits, antiforgery, CORS, security headers, Data Protection keys, safe logging, cookies, Kestrel limits and health checks. It ends with a full before/after `Program.cs` and a hardening checklist.

This page goes deeper than "API Security Essentials" in the Web API section; the defaults and numbers there still apply. Check the current Microsoft docs for API changes between .NET versions, and only test systems you own or are authorised to test.

## 1. The Starting Point: an Unhardened Program.cs

Most real-world API weaknesses are not exotic bugs but missing defaults. This is a typical "it works on my machine" Claims API:

```csharp
// BEFORE: works, but almost every line is a security gap
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));
builder.Services.AddControllers();
builder.Services.AddOpenApi();
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod()));        // any site
builder.Services.AddAuthentication().AddJwtBearer(o =>
{
    o.RequireHttpsMetadata = false;                                 // tokens over HTTP
    o.TokenValidationParameters = new()
    {
        ValidateIssuer = false, ValidateAudience = false,           // any issuer
        IssuerSigningKey = new SymmetricSecurityKey("secret"u8.ToArray())  // weak, in code
    };
});
builder.Services.AddAuthorization();                                // no fallback policy

var app = builder.Build();

app.UseDeveloperExceptionPage();                                    // stack traces in prod
app.MapOpenApi();                                                   // public API map
app.UseCors();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();                                               // forgotten [Authorize] = public
app.MapGet("/health", (ClaimsDbContext db) =>
    new { db.Database.GetConnectionString(), Status = "OK" });      // leaks secrets
app.Run();
```

| Gap | Risk |
| --- | --- |
| No HTTPS/HSTS, `RequireHttpsMetadata = false` | Tokens and PHI readable on the network |
| Issuer/audience not validated, hard-coded weak key | Forged or foreign tokens accepted |
| No fallback policy | Any controller without `[Authorize]` is public |
| Developer exception page everywhere | Stack traces, SQL and file paths leak |
| `AllowAnyOrigin` | Any website's script can call the API from a user's browser |
| OpenAPI mapped in production | Free reconnaissance for attackers |
| No rate, size or time limits | Brute force, scraping and resource exhaustion |
| Health endpoint returns the connection string | Credential disclosure |

The rest of the page fixes these one at a time.

## 2. HTTPS and HSTS

```csharp
builder.Services.AddHsts(o =>
{
    o.MaxAge = TimeSpan.FromDays(365);
    o.IncludeSubDomains = true;
});

var app = builder.Build();

app.UseForwardedHeaders();               // first, if behind a proxy that terminates TLS
if (!app.Environment.IsDevelopment())
{
    app.UseHsts();
}
app.UseHttpsRedirection();
```

- For an API, redirects are a safety net only: a client that called `http://` has already sent its token. In production, listen on HTTPS only (or behind a proxy that only accepts HTTPS) and treat plain HTTP as an error.
- Behind a load balancer, configure `ForwardedHeadersOptions` with the **known proxy addresses**; trusting `X-Forwarded-*` from anyone lets callers spoof their IP (which breaks rate limiting and audit logs) and scheme.
- Keep `RequireHttpsMetadata = true` (the default) on JWT bearer and OpenID Connect handlers.

```csharp
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    o.KnownProxies.Add(IPAddress.Parse("10.0.0.4"));   // your ingress, not "everyone"
});
```

## 3. Authentication and a Deny-by-Default Fallback Policy

**Authentication** - validate everything about the token (see "JWT Security" for the details):

```csharp
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false;                         // keep "sub", "role" as-is
        o.TokenValidationParameters = new TokenValidationParameters
        {
            ValidIssuer = builder.Configuration["Jwt:Issuer"],
            ValidAudience = builder.Configuration["Jwt:Audience"],
            IssuerSigningKey = new SymmetricSecurityKey(
                Convert.FromBase64String(builder.Configuration["Jwt:SigningKey"]!)), // from Key Vault
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true,
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ClockSkew = TimeSpan.FromSeconds(30),
            RoleClaimType = "role",
            NameClaimType = "sub"
        };
    });
```

**Authorization** - the **fallback policy** applies to every endpoint that has no authorization metadata of its own. With it, forgetting `[Authorize]` means "authenticated users only" instead of "public".

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build())
    .AddPolicy("CanApproveClaims", p => p.RequireRole("Admin", "ClaimsOfficer"))
    .AddPolicy("AdminOnly", p => p.RequireRole("Admin"));
```

```csharp
[AllowAnonymous]                                   // explicit, easy to grep and review
[HttpPost("api/auth/login")]
public Task<IActionResult> Login(LoginRequest req) { ... }

[Authorize(Policy = "CanApproveClaims")]
[HttpPost("api/claims/{id:int}/approve")]
public Task<IActionResult> Approve(int id) { ... }
```

| Setting | Applies to | Use |
| --- | --- | --- |
| `DefaultPolicy` | Endpoints with a bare `[Authorize]` | What "authorized" means by default |
| `FallbackPolicy` | Endpoints with **no** auth metadata | Deny by default |
| `[AllowAnonymous]` | Opts out of both | Login, refresh, liveness probe only |

Role checks are function-level. Object-level checks (an officer may only see claims for their `hospital_id`) still need resource-based authorization; see "Broken Access Control & IDOR" and "Authorization Models".

## 4. Input Validation

Validation is a security control: it shrinks what an attacker can send. It does **not** replace parameterised queries or output encoding.

**DataAnnotations on request DTOs** (never bind EF entities; see "Insecure Deserialization & Mass Assignment"):

```csharp
public sealed record CreateClaimRequest(
    [property: Range(1, int.MaxValue)] int PolicyId,
    [property: Range(1, int.MaxValue)] int HospitalId,
    [property: Range(typeof(decimal), "1", "10000000")] decimal Amount,
    [property: Required, StringLength(500)] string Description,
    DateOnly ClaimDate);
```

With `[ApiController]`, invalid model state automatically returns `400` with a `ValidationProblemDetails` body, before your action runs. For minimal APIs, .NET 10 adds built-in validation via `builder.Services.AddValidation()` (check the current docs for the exact behaviour); otherwise use an endpoint filter.

**FluentValidation** for richer rules:

```csharp
public sealed class CreateClaimValidator : AbstractValidator<CreateClaimRequest>
{
    public CreateClaimValidator(TimeProvider clock)
    {
        RuleFor(x => x.Amount).GreaterThan(0).LessThanOrEqualTo(10_000_000);
        RuleFor(x => x.Description).NotEmpty().MaximumLength(500);
        RuleFor(x => x.ClaimDate)
            .LessThanOrEqualTo(DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime))
            .WithMessage("Claim date cannot be in the future.");
    }
}

builder.Services.AddValidatorsFromAssemblyContaining<CreateClaimValidator>();
```

Rules of thumb:

- Allow-list (what is valid) beats block-list (what looks evil). Validate type, length, range, format and allowed values.
- Validate on the server even if the React/Angular portal already did; anything in the browser can be bypassed.
- Reject unknown enum values and unexpected properties where it matters (`JsonSerializerOptions.UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow`).
- Sort/filter fields must map through an allow-list, never into SQL.

## 5. Safe Error Output: ProblemDetails and UseExceptionHandler

```csharp
builder.Services.AddProblemDetails(o =>
{
    o.CustomizeProblemDetails = ctx =>
        ctx.ProblemDetails.Extensions["traceId"] = ctx.HttpContext.TraceIdentifier;
});

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();     // implicit in Development anyway
}
else
{
    app.UseExceptionHandler();           // uses ProblemDetails, no stack trace
}
app.UseStatusCodePages();                // ProblemDetails for bare 404/405 too
```

```http
HTTP/1.1 500 Internal Server Error
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc9110#section-15.6.1",
  "title": "An error occurred while processing your request.",
  "status": 500,
  "traceId": "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01"
}
```

- The `traceId` lets support find the full exception in the logs without showing it to the caller.
- Never put `exception.Message` into the response: EF and SQL messages can include table names, column names and values.
- Use an `IExceptionHandler` to map known domain exceptions (`ClaimNotFoundException` to 404) while letting everything else become a generic 500.

## 6. Rate Limiting

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    // Per-user (or per-IP when anonymous) global limit
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.User.FindFirst("sub")?.Value ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 300, Window = TimeSpan.FromMinutes(1) }));

    // Tight limit for credential endpoints
    o.AddFixedWindowLimiter("login", l =>
    {
        l.PermitLimit = 5;
        l.Window = TimeSpan.FromMinutes(1);
        l.QueueLimit = 0;
    });

    o.OnRejected = (ctx, _) =>
    {
        ctx.HttpContext.RequestServices.GetRequiredService<ILogger<Program>>()
            .LogWarning("Rate limit hit on {Path}", ctx.HttpContext.Request.Path);
        return ValueTask.CompletedTask;
    };
});

app.UseRateLimiter();                                // after UseAuthentication for per-user keys
app.MapPost("/api/auth/login", Login).AllowAnonymous().RequireRateLimiting("login");
```

In-process limits are per instance; with several replicas, also limit at the gateway (Azure API Management, Front Door, a WAF). Rate limits do not replace account lockout or MFA (see "Authentication Done Right").

## 7. Request Size Limits, Timeouts and Kestrel Limits

```csharp
builder.WebHost.ConfigureKestrel(k =>
{
    k.AddServerHeader = false;                                   // no "Server: Kestrel"
    k.Limits.MaxRequestBodySize = 1 * 1024 * 1024;               // 1 MB for JSON
    k.Limits.MaxRequestHeadersTotalSize = 32 * 1024;
    k.Limits.MaxRequestHeaderCount = 50;
    k.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(15);
    k.Limits.KeepAliveTimeout = TimeSpan.FromMinutes(1);
    k.Limits.MaxConcurrentConnections = 1000;
    k.Limits.MinRequestBodyDataRate = new MinDataRate(240, TimeSpan.FromSeconds(5)); // slow-body defence
});

builder.Services.AddRequestTimeouts(o =>
    o.DefaultPolicy = new RequestTimeoutPolicy { Timeout = TimeSpan.FromSeconds(30) });

builder.Services.Configure<JsonOptions>(o => o.SerializerOptions.MaxDepth = 32);
```

```csharp
[HttpPost("api/claims/{id:int}/documents")]
[RequestSizeLimit(10 * 1024 * 1024)]                     // larger limit only where needed
[RequestFormLimits(MultipartBodyLengthLimit = 10 * 1024 * 1024)]
public Task<IActionResult> Upload(int id, IFormFile file) { ... }
```

Page sizes are also a limit: clamp `pageSize` to a maximum (for example 100) in code. File content checks are covered in "File Upload Security".

## 8. Antiforgery for Cookie-Authenticated Apps

The Claims API uses bearer tokens, which browsers do not attach automatically, so CSRF does not apply to it. It **does** apply if you add Razor Pages, MVC views, or a BFF that authenticates the SPA with a cookie.

```csharp
builder.Services.AddAntiforgery(o =>
{
    o.HeaderName = "X-XSRF-TOKEN";                     // Angular's HttpClient sends this
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
    o.Cookie.SameSite = SameSiteMode.Strict;
});

app.UseAuthentication();
app.UseAuthorization();
app.UseAntiforgery();                                  // validates form posts on minimal APIs (.NET 8+)

// MVC/Razor: validate all unsafe methods globally
builder.Services.AddControllersWithViews(o =>
    o.Filters.Add(new AutoValidateAntiforgeryTokenAttribute()));
```

See "Cross-Site Request Forgery (CSRF) & CORS" for the full picture.

## 9. CORS Policy

```csharp
const string Portal = "ClaimsPortal";
var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];

builder.Services.AddCors(o => o.AddPolicy(Portal, p => p
    .WithOrigins(origins)                            // https://portal.claims.example
    .WithMethods("GET", "POST", "PUT", "DELETE")
    .WithHeaders("Authorization", "Content-Type", "Idempotency-Key")
    .WithExposedHeaders("Location", "Retry-After")));

app.UseCors(Portal);
```

- Never `SetIsOriginAllowed(_ => true)` with `AllowCredentials()`.
- Keep `http://localhost:5173` in `appsettings.Development.json` only.
- CORS is not authorization: curl ignores it.

## 10. Security Headers Middleware

```csharp
app.Use(async (ctx, next) =>
{
    ctx.Response.OnStarting(() =>
    {
        var h = ctx.Response.Headers;
        h.XContentTypeOptions = "nosniff";
        h.XFrameOptions = "DENY";
        h.ContentSecurityPolicy = "default-src 'none'; frame-ancestors 'none'";
        h["Referrer-Policy"] = "no-referrer";
        h["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
        h["Cross-Origin-Resource-Policy"] = "same-site";
        if (ctx.Request.Path.StartsWithSegments("/api"))
            h.CacheControl = "no-store";                   // PHI must not be cached
        return Task.CompletedTask;
    });
    await next();
});
```

`OnStarting` makes sure headers are added even when a later middleware writes the response. For HTML apps, the CSP needs real work; see "Content Security Policy & Security Headers".

## 11. Data Protection Keys in Production

ASP.NET Core Data Protection encrypts auth cookies, antiforgery tokens, TempData and anything you protect with `IDataProtector`. By default keys live on the local file system (or in-memory in some container setups), which breaks in production:

- multiple instances each generate **different** keys, so a cookie from instance A fails on instance B;
- containers lose keys on restart, logging everyone out;
- keys stored unencrypted on disk can be read by anyone with file access.

```csharp
// Packages: Azure.Extensions.AspNetCore.DataProtection.Blobs, Azure.Extensions.AspNetCore.DataProtection.Keys
var credential = new DefaultAzureCredential();          // managed identity in Azure

builder.Services.AddDataProtection()
    .SetApplicationName("ClaimsPlatform")               // same name across instances that share keys
    .PersistKeysToAzureBlobStorage(
        new Uri("https://claimsstore.blob.core.windows.net/dataprotection/keys.xml"), credential)
    .ProtectKeysWithAzureKeyVault(
        new Uri("https://claims-kv.vault.azure.net/keys/dataprotection"), credential);
```

| Option | Where keys live | Encrypted at rest by |
| --- | --- | --- |
| Default | Local folder / user profile | DPAPI on Windows only |
| `PersistKeysToAzureBlobStorage` + `ProtectKeysWithAzureKeyVault` | Blob container | Key Vault key |
| `PersistKeysToDbContext` | Your database | Add `ProtectKeysWith...` |
| `PersistKeysToStackExchangeRedis` | Redis | Add `ProtectKeysWith...` |

Data Protection is for short-lived, app-internal secrets. It is not a general-purpose encryption scheme for long-term data; see "Encryption in Transit & at Rest".

## 12. Secure Cookie Configuration

If any part of the platform uses cookies (a BFF, Razor admin pages):

```csharp
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme)
    .AddCookie(o =>
    {
        o.Cookie.Name = "__Host-claims";                 // __Host-: Secure, Path=/, no Domain
        o.Cookie.HttpOnly = true;                        // not readable from JavaScript
        o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
        o.Cookie.SameSite = SameSiteMode.Strict;         // or Lax if needed for top-level OIDC returns
        o.ExpireTimeSpan = TimeSpan.FromMinutes(30);
        o.SlidingExpiration = true;
        o.Events.OnRedirectToLogin = ctx =>              // APIs: 401, not a 302 to a login page
        {
            ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
            return Task.CompletedTask;
        };
    });
```

| Attribute | Protects against |
| --- | --- |
| `HttpOnly` | Cookie theft through XSS |
| `Secure` | Sending the cookie over plain HTTP |
| `SameSite=Strict/Lax` | Most CSRF |
| `__Host-` prefix | Cookie injection from subdomains |
| Short expiry | Long-lived stolen sessions |

## 13. Safe Logging

```csharp
// BAD
logger.LogInformation("Login {User} with password {Password}", req.Email, req.Password);
logger.LogInformation("Claim created: {@Claim}", claimEntity);   // dumps patient name, diagnosis

// GOOD
logger.LogInformation("Claim {ClaimId} created by {UserId} for hospital {HospitalId}",
    claim.ClaimId, userId, claim.HospitalId);
```

- Log identifiers, not personal data. Never log passwords, tokens, refresh tokens, API keys or connection strings.
- If you enable `AddHttpLogging`, keep `LoggingFields` minimal and do not log request or response bodies on PHI endpoints. Headers not explicitly allow-listed (including `Authorization`) are redacted.
- Use `Microsoft.Extensions.Compliance.Redaction` to redact classified fields consistently.
- Log user-controlled strings as structured properties, never concatenated into the message template (avoids log forging and keeps queries reliable).

Full treatment in "Logging, Monitoring & Incident Response".

## 14. Data Access: EF Core Parameterisation Recap

```csharp
// SAFE: LINQ and FromSql with interpolation are parameterised
var claims = await db.Claims.Where(c => c.Status == status).ToListAsync(ct);
var h = await db.Hospitals.FromSql($"SELECT * FROM Hospitals WHERE City = {city}").ToListAsync(ct);

// VULNERABLE: string built before EF sees it; ' OR 1=1 -- changes the query
var bad = await db.Hospitals.FromSqlRaw("SELECT * FROM Hospitals WHERE City = '" + city + "'").ToListAsync(ct);
```

Plus: least-privilege SQL login (no `db_owner`), managed identity instead of passwords, and allow-listed sort columns. See "Injection: SQL, NoSQL & Command Injection".

## 15. Health Checks and Other Endpoints Without Sensitive Information

```csharp
builder.Services.AddHealthChecks()
    .AddDbContextCheck<ClaimsDbContext>(tags: ["ready"]);

app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false })
   .AllowAnonymous();                                    // "Healthy" and nothing else

app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = c => c.Tags.Contains("ready") })
   .RequireHost("*:8081");                               // internal port only, probes from the platform

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();                                    // API description not public in prod
}
```

- The default health check response writer returns only `Healthy`/`Unhealthy`. Detailed JSON writers (exception messages, server names, versions) belong behind authentication or an internal port.
- Do not expose `/metrics`, `/swagger`, `/openapi`, or debug endpoints on the public listener.

## 16. The Hardened Program.cs

```csharp
// AFTER: Claims API Program.cs (.NET 10)
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.Http.Timeouts;
using Microsoft.AspNetCore.HttpOverrides;
using Azure.Identity;

var builder = WebApplication.CreateBuilder(args);
var config = builder.Configuration;
var credential = new DefaultAzureCredential();

if (!builder.Environment.IsDevelopment())
{
    config.AddAzureKeyVault(new Uri(config["KeyVault:Uri"]!), credential);   // secrets
}

// Kestrel
builder.WebHost.ConfigureKestrel(k =>
{
    k.AddServerHeader = false;
    k.Limits.MaxRequestBodySize = 1 * 1024 * 1024;
    k.Limits.MaxRequestHeadersTotalSize = 32 * 1024;
    k.Limits.RequestHeadersTimeout = TimeSpan.FromSeconds(15);
});

// Data
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(config.GetConnectionString("TechNotesDb")));   // Authentication=Active Directory Default

// API, validation, errors
builder.Services.AddControllers();
builder.Services.AddValidatorsFromAssemblyContaining<CreateClaimValidator>();
builder.Services.AddProblemDetails(o => o.CustomizeProblemDetails = c =>
    c.ProblemDetails.Extensions["traceId"] = c.HttpContext.TraceIdentifier);
builder.Services.AddOpenApi();
builder.Services.AddRequestTimeouts(o =>
    o.DefaultPolicy = new RequestTimeoutPolicy { Timeout = TimeSpan.FromSeconds(30) });

// Proxy
builder.Services.Configure<ForwardedHeadersOptions>(o =>
{
    o.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    foreach (var ip in config.GetSection("KnownProxies").Get<string[]>() ?? [])
        o.KnownProxies.Add(System.Net.IPAddress.Parse(ip));
});

// Transport
builder.Services.AddHsts(o => { o.MaxAge = TimeSpan.FromDays(365); o.IncludeSubDomains = true; });

// AuthN / AuthZ
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(o =>
    {
        o.MapInboundClaims = false;
        o.TokenValidationParameters = new()
        {
            ValidIssuer = config["Jwt:Issuer"],
            ValidAudience = config["Jwt:Audience"],
            IssuerSigningKey = new SymmetricSecurityKey(Convert.FromBase64String(config["Jwt:SigningKey"]!)),
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ClockSkew = TimeSpan.FromSeconds(30),
            RoleClaimType = "role",
            NameClaimType = "sub"
        };
    });
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("CanApproveClaims", p => p.RequireRole("Admin", "ClaimsOfficer"))
    .AddPolicy("AdminOnly", p => p.RequireRole("Admin"));

// CORS
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins(config.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [])
    .WithMethods("GET", "POST", "PUT", "DELETE")
    .WithHeaders("Authorization", "Content-Type", "Idempotency-Key")));

// Abuse limits
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.User.FindFirst("sub")?.Value ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
            _ => new FixedWindowRateLimiterOptions { PermitLimit = 300, Window = TimeSpan.FromMinutes(1) }));
    o.AddFixedWindowLimiter("login", l => { l.PermitLimit = 5; l.Window = TimeSpan.FromMinutes(1); });
});

// Data Protection keys shared and encrypted
builder.Services.AddDataProtection()
    .SetApplicationName("ClaimsPlatform")
    .PersistKeysToAzureBlobStorage(new Uri(config["DataProtection:BlobUri"]!), credential)
    .ProtectKeysWithAzureKeyVault(new Uri(config["DataProtection:KeyUri"]!), credential);

// Health
builder.Services.AddHealthChecks().AddDbContextCheck<ClaimsDbContext>(tags: ["ready"]);

var app = builder.Build();

// Pipeline (order matters)
app.UseForwardedHeaders();
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
else
{
    app.UseExceptionHandler();
    app.UseHsts();
}
app.UseStatusCodePages();
app.UseHttpsRedirection();
app.UseMiddleware<SecurityHeadersMiddleware>();     // section 10, as a class
app.UseCors("ClaimsPortal");
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.UseRequestTimeouts();

app.MapControllers();
app.MapHealthChecks("/health/live", new HealthCheckOptions { Predicate = _ => false }).AllowAnonymous();
app.MapHealthChecks("/health/ready", new HealthCheckOptions { Predicate = c => c.Tags.Contains("ready") })
   .RequireHost("*:8081").AllowAnonymous();

app.Run();
```

Do not copy this blindly: check each option against the current docs for your .NET version, and add only what your app needs (for example the antiforgery and cookie sections apply only if you use cookies).

## 17. How to Test Your Hardening

Test only your own app, locally or in an environment you are authorised to test.

| Check | How |
| --- | --- |
| Fallback policy | Integration test with `WebApplicationFactory`: enumerate endpoints via `EndpointDataSource`, call each anonymously, expect 401 except an allow-list |
| No stack traces | Force an exception in a test endpoint in a `Production` environment test host; assert body has no `at ` frames or exception text |
| Headers | `curl -sI https://localhost:5001/api/claims` and check `nosniff`, CSP, no `Server` |
| Rate limits | Loop 6 login attempts in a test; expect 429 on the sixth |
| Size limits | Post a 2 MB JSON body; expect 413 |
| CORS | Send `Origin: https://evil.example` preflight; expect no `Access-Control-Allow-Origin` |
| Overall | ZAP baseline scan against localhost; review findings |

```csharp
[Fact]
public async Task Every_endpoint_requires_auth_unless_allow_listed()
{
    using var factory = new WebApplicationFactory<Program>();
    var client = factory.CreateClient();
    string[] publicPaths = ["/api/auth/login", "/api/auth/refresh", "/health/live"];

    var endpoints = factory.Services.GetRequiredService<EndpointDataSource>().Endpoints
        .OfType<RouteEndpoint>()
        .Where(e => !publicPaths.Contains("/" + e.RoutePattern.RawText?.TrimStart('/')));

    foreach (var e in endpoints.Where(e => e.RoutePattern.Parameters.Count == 0))
    {
        var resp = await client.GetAsync("/" + e.RoutePattern.RawText!.TrimStart('/'));
        Assert.True(resp.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.MethodNotAllowed,
            $"{e.RoutePattern.RawText} returned {resp.StatusCode}");
    }
}
```

## 18. Hardening Checklist Table

| Area | Setting | Done when |
| --- | --- | --- |
| Transport | `UseHsts`, HTTPS only, forwarded headers with known proxies | No HTTP listener in prod; HSTS header present |
| Authentication | Issuer, audience, lifetime, signature, algorithms validated | Tampered/expired/foreign tokens get 401 |
| Authorization | Fallback policy, named policies, resource checks | Anonymous calls to non-public endpoints get 401 |
| Validation | DTOs + DataAnnotations/FluentValidation | Invalid input returns 400 ValidationProblemDetails |
| Errors | `UseExceptionHandler`, `AddProblemDetails` | No stack traces or exception messages outside Development |
| Abuse | Rate limiter, login limiter, request timeouts | 429 after limits; slow requests time out |
| Size | Kestrel body/header limits, per-endpoint upload limits, page-size cap | 413 for oversized bodies |
| CSRF | Antiforgery + SameSite cookies (cookie apps only) | Forged form posts rejected |
| CORS | Named policy, explicit origins | Unknown origins get no CORS headers |
| Headers | nosniff, CSP, frame-ancestors, no-store, no `Server` | Verified with curl/ZAP |
| Keys | Data Protection keys in Blob + Key Vault | Restarts and scale-out keep sessions valid |
| Cookies | HttpOnly, Secure, SameSite, `__Host-` | Verified in browser dev tools |
| Logging | No secrets/PII, structured, correlation IDs | Log review shows IDs only |
| Data | LINQ / parameterised SQL, least-privilege login | SAST and code review clean |
| Surface | OpenAPI and detailed health only internal | Public scan finds only intended endpoints |

## 19. Practice

1. **Spot the vulnerability.**
   ```csharp
   builder.Services.AddAuthorization();
   app.MapGet("/api/admin/employees", (ClaimsDbContext db) => db.Employees.ToListAsync());
   ```
   *Answer:* No fallback policy and no `RequireAuthorization` on the endpoint, so the employee list is public. Add a fallback policy and `.RequireAuthorization("AdminOnly")`, and return a DTO instead of entities.

2. **Spot the vulnerability.**
   ```csharp
   app.UseExceptionHandler(e => e.Run(async ctx =>
   {
       var ex = ctx.Features.Get<IExceptionHandlerFeature>()!.Error;
       await ctx.Response.WriteAsJsonAsync(new { error = ex.ToString() });
   }));
   ```
   *Answer:* `ex.ToString()` includes the stack trace and inner exception messages (possibly SQL). Return a generic ProblemDetails with a `traceId` and log the exception server-side.

3. **Why do users get logged out every time the BFF container restarts, and why is it also a security smell?** *Answer:* Data Protection keys are stored in the container's file system and lost on restart. Persist them to Blob Storage and protect them with Key Vault; unprotected keys on disk can also be read by anyone with file access.

4. **Write a rate-limiting policy** that allows 10 claim submissions per user per minute and apply it to `POST /api/claims`. *Answer sketch:* `o.AddPolicy("submit", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.User.FindFirst("sub")!.Value, _ => new() { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));` then `[EnableRateLimiting("submit")]`.

5. **Spot the vulnerability.** A ready probe at `/health` returns `{"sql":"Unhealthy","error":"Login failed for user 'claims_admin'","server":"sql-prod-01"}` to anonymous callers. *Answer:* Detailed health output leaks the login name and server. Return only status publicly; put details behind auth or an internal port.

## 20. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Most API weaknesses are missing defaults: fix them once in `Program.cs`.
- A fallback policy makes authorization deny-by-default; `[AllowAnonymous]` should be rare and reviewed.
- Validate token issuer, audience, lifetime, signature and algorithm; keep the key in a vault.
- Validate input with DTOs and allow-lists; validation does not replace parameterised queries.
- `UseExceptionHandler` + ProblemDetails outside Development; never return exception text.
- Limit rate, body size, header size, page size and time.
- Antiforgery and secure cookie flags matter when cookies authenticate; bearer tokens avoid CSRF.
- Persist and encrypt Data Protection keys in production.
- Log IDs, not secrets or PHI; keep OpenAPI and detailed health internal.

**Cheat sheet**

```csharp
builder.WebHost.ConfigureKestrel(k => { k.AddServerHeader = false; k.Limits.MaxRequestBodySize = 1_048_576; });
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build());
builder.Services.AddProblemDetails();
builder.Services.AddRateLimiter(o => o.AddFixedWindowLimiter("login", l => { l.PermitLimit = 5; l.Window = TimeSpan.FromMinutes(1); }));
builder.Services.AddDataProtection().PersistKeysToAzureBlobStorage(blobUri, cred).ProtectKeysWithAzureKeyVault(keyUri, cred);

if (!app.Environment.IsDevelopment()) { app.UseExceptionHandler(); app.UseHsts(); }
app.UseHttpsRedirection();
app.UseCors("ClaimsPortal");
app.UseAuthentication(); app.UseAuthorization();
app.UseRateLimiter();
app.MapHealthChecks("/health/live", new() { Predicate = _ => false }).AllowAnonymous();
// cookies: HttpOnly, Secure, SameSite=Strict, "__Host-" prefix
```

**Checklist**

- [ ] HTTPS only in production, HSTS enabled, forwarded headers limited to known proxies
- [ ] JWT validation checks issuer, audience, lifetime, signature and algorithm
- [ ] Fallback policy requires an authenticated user; anonymous endpoints are listed and reviewed
- [ ] Request DTOs validated with DataAnnotations or FluentValidation
- [ ] Errors are ProblemDetails with a `traceId`, no stack traces outside Development
- [ ] Rate limiting globally and tighter on login/refresh
- [ ] Kestrel, upload and page-size limits configured
- [ ] CORS allows only the portal origins
- [ ] Security headers and `no-store` on API responses; `Server` header removed
- [ ] Data Protection keys persisted to Blob/Key Vault; logs free of secrets and PHI

**Interview questions (short answers)**

1. **What is an authorization fallback policy?** The policy applied to endpoints with no authorization metadata; setting it to "require authenticated user" makes the app deny by default.
2. **Fallback policy vs default policy?** Default applies to a bare `[Authorize]`; fallback applies when there is no `[Authorize]` or `[AllowAnonymous]` at all.
3. **Why is `UseHttpsRedirection` weak for APIs?** The client has already sent its token over HTTP before the redirect; APIs should not accept HTTP at all.
4. **How should production errors look?** ProblemDetails with a generic title, status and `traceId`; details only in server logs.
5. **What does `[ApiController]` do for validation?** Automatically returns 400 with `ValidationProblemDetails` when model state is invalid.
6. **Why persist Data Protection keys?** So all instances share them and they survive restarts; and so they can be encrypted (Key Vault) instead of sitting in plain files.
7. **When do you need antiforgery?** When the browser authenticates automatically, i.e. cookies; not for bearer tokens in headers.
8. **Which cookie flags matter?** `HttpOnly`, `Secure`, `SameSite`, a `__Host-` prefix and a short lifetime.
9. **Why remove the `Server` header?** It reduces fingerprinting; minor, but free.
10. **Where should rate limiting run?** In the app for per-user and per-endpoint rules, and at the gateway/WAF for distributed and volumetric limits.
11. **What Kestrel limits help against slow or large requests?** `MaxRequestBodySize`, `MaxRequestHeadersTotalSize`, `RequestHeadersTimeout`, `MinRequestBodyDataRate`, plus request timeouts middleware.
12. **What should a public health endpoint return?** Only a status such as `Healthy`; no exception messages, versions, server names or connection details.
13. **Is input validation enough to stop SQL injection?** No. Use parameterised queries; validation is defence in depth.
14. **Why should OpenAPI not be mapped in production?** It documents every endpoint and model for attackers; publish it internally or behind auth if needed.
15. **What is the risk of trusting `X-Forwarded-For` from anyone?** Callers can spoof their IP, defeating rate limits, IP rules and audit logs.
