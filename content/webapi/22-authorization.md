# Authorization

Authentication answers "who are you?"; authorization answers "what are you allowed to do?". This page covers `[Authorize]`, `[AllowAnonymous]`, a secure-by-default fallback policy, role, claims and policy-based authorization, custom requirements and handlers, resource-based checks with `IAuthorizationService`, 401 vs 403, and how to test it all on ClaimsApi.

It assumes JWT bearer authentication is already configured (see the Authentication with JWT page). Users carry these claims in their token: `sub`, `name`, `role` (`Admin`, `ClaimsOfficer` or `Viewer`), and for officers `hospital_id` and `approval_limit`.

## 1. Where Authorization Fits in the Pipeline

```mermaid
flowchart LR
    A[Request] --> B[UseAuthentication<br/>builds HttpContext.User]
    B --> C[UseAuthorization<br/>evaluates endpoint metadata]
    C -->|allowed| D[Endpoint / Controller action]
    C -->|no identity| E[401 Challenge]
    C -->|identity but denied| F[403 Forbid]
```

- `UseAuthentication()` reads the bearer token and sets `HttpContext.User` (a `ClaimsPrincipal`).
- `UseAuthorization()` looks at the endpoint chosen by routing, reads its authorization metadata (`[Authorize]`, `RequireAuthorization(...)`), and runs the policies.
- Order matters: `UseRouting` (implicit in minimal hosting) → `UseAuthentication` → `UseAuthorization` → endpoints. In .NET 8+ `WebApplication` adds authentication/authorization middleware automatically when the services are registered, but writing them explicitly keeps the order obvious.

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddControllers();
builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(/* see Authentication page */);
builder.Services.AddAuthorization();

var app = builder.Build();

app.UseHttpsRedirection();
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
app.Run();
```

## 2. `[Authorize]` and `[AllowAnonymous]`

`[Authorize]` on a controller or action means "an authenticated user is required". `[AllowAnonymous]` overrides it for one action.

```csharp
namespace ClaimsApi.Controllers;

[ApiController]
[Route("api/[controller]")]
[Authorize]                                   // every action needs a logged-in user
public class ClaimsController(IClaimService claims) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IEnumerable<ClaimDto>>> GetAll(CancellationToken ct)
        => Ok(await claims.GetAllAsync(ct));

    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
        => await claims.GetByIdAsync(id, ct) is { } dto ? Ok(dto) : NotFound();
}

[ApiController]
[Route("api/[controller]")]
public class HospitalsController(ClaimsDbContext db) : ControllerBase
{
    [HttpGet]
    [AllowAnonymous]                          // public list of network hospitals
    public async Task<IActionResult> GetAll(CancellationToken ct)
        => Ok(await db.Hospitals.AsNoTracking().ToListAsync(ct));
}
```

Minimal API equivalents:

```csharp
app.MapGet("/api/claims", GetAll).RequireAuthorization();
app.MapGet("/api/hospitals", GetHospitals).AllowAnonymous();

// Apply to a whole group
var claimsGroup = app.MapGroup("/api/claims").RequireAuthorization();
```

**Rules of combination**

- Multiple `[Authorize]` attributes (controller + action) are **ANDed**: all must pass.
- `[AllowAnonymous]` wins over any `[Authorize]` on the same endpoint (including the fallback policy).
- `[Authorize]` with no arguments uses the **default policy** (by default: `RequireAuthenticatedUser()`).

## 3. Secure by Default: the Fallback Policy

Forgetting `[Authorize]` on a new controller is a common security bug. A **fallback policy** applies to every endpoint that has *no* authorization metadata at all, so endpoints are private unless explicitly marked `[AllowAnonymous]`.

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build());
```

| Policy | Applies when | Default value |
| --- | --- | --- |
| **Default policy** | `[Authorize]` / `RequireAuthorization()` with no policy name | Require authenticated user |
| **Fallback policy** | Endpoint has no `[Authorize]` and no `[AllowAnonymous]` | `null` (no check) |

After setting a fallback policy, remember to mark genuinely public endpoints: health checks, the OpenAPI document in development, `GET /api/hospitals`, login endpoints.

```csharp
app.MapHealthChecks("/health").AllowAnonymous();
if (app.Environment.IsDevelopment())
    app.MapOpenApi().AllowAnonymous();
```

`AddAuthorizationBuilder()` (.NET 7+) is a fluent alternative to `AddAuthorization(options => ...)`; both work.

## 4. Role-Based Authorization

Roles are just claims of type `ClaimTypes.Role` (or `"role"` when you map it via `TokenValidationParameters.RoleClaimType`).

```csharp
[HttpDelete("{id:int}")]
[Authorize(Roles = "Admin")]
public async Task<IActionResult> Delete(int id, CancellationToken ct) { /* ... */ }

[HttpPost("{id:int}/approve")]
[Authorize(Roles = "Admin,ClaimsOfficer")]     // comma = OR (either role)
public async Task<IActionResult> Approve(int id, ApproveClaimRequest req, CancellationToken ct) { /* ... */ }
```

- A comma-separated list means **any one** of the roles.
- Two separate `[Authorize(Roles = ...)]` attributes mean **both** roles are required.
- In code: `User.IsInRole("Admin")`.

```csharp
[Authorize(Roles = "ClaimsOfficer")]
[Authorize(Roles = "Admin")]          // user must be BOTH ClaimsOfficer AND Admin
public IActionResult Strange() => Ok();
```

**Role claim mapping gotcha:** JWT tokens use a short `"role"` claim, while `IsInRole` checks whatever `RoleClaimType` is configured. By default JwtBearer maps inbound short names to the long legacy `ClaimTypes` URIs. The clean setup (as on the Authentication with JWT page) is to turn mapping off and say which claims hold the role and name:

```csharp
.AddJwtBearer(o =>
{
    o.MapInboundClaims = false;
    o.TokenValidationParameters.RoleClaimType = "role";
    o.TokenValidationParameters.NameClaimType = "name";
});
```

Roles are coarse. They get messy when you start creating roles like `ClaimsOfficerMumbaiUpTo50k`. That is the signal to move to claims and policies.

## 5. Claims-Based Authorization

A policy can require that a claim exists, or that it has specific values.

```csharp
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("HasHospital", p => p.RequireClaim("hospital_id"))
    .AddPolicy("MumbaiOnly", p => p.RequireClaim("city", "Mumbai"))
    .AddPolicy("ClaimsScope", p => p.RequireClaim("scope", "claims.read", "claims.write"));
```

`RequireClaim(type, values...)` passes if the user has the claim with **any** of the listed values.

Use claims for attributes of the user (department, hospital, approval limit, employee type, subscription tier) and OAuth scopes granted to a client app.

## 6. Policy-Based Authorization

A **policy** is a named set of requirements. Roles and claims checks are just built-in requirements. Policies keep authorization rules in one place (`Program.cs`) instead of scattering role strings across controllers.

```csharp
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"))
    .AddPolicy("CanViewClaims",    p => p.RequireRole("Viewer", "ClaimsOfficer", "Admin"))
    .AddPolicy("AdminOnly",        p => p.RequireRole("Admin"))
    .AddPolicy("CanEditClaims", p => p
        .RequireAuthenticatedUser()
        .RequireRole("ClaimsOfficer", "Admin")
        .RequireClaim("hospital_id"));                    // all requirements must pass (AND)
```

The same thing in the classic style:

```csharp
builder.Services.AddAuthorization(o =>
{
    o.AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"));
});
```

Applying policies:

```csharp
// Controllers
[HttpPost("{id:int}/approve")]
[Authorize(Policy = "CanApproveClaims")]
public async Task<IActionResult> Approve(int id, ApproveClaimRequest req, CancellationToken ct) { /* ... */ }

// Minimal APIs
app.MapPost("/api/claims/{id:int}/approve", ApproveClaim)
   .RequireAuthorization("CanApproveClaims");

// Several policies = all must pass
app.MapDelete("/api/claims/{id:int}", DeleteClaim)
   .RequireAuthorization("AdminOnly", "CanEditClaims");
```

Use constants to avoid typos:

```csharp
namespace ClaimsApi.Security;

public static class Policies
{
    public const string CanApproveClaims = "CanApproveClaims";
    public const string CanViewClaims = "CanViewClaims";
    public const string AdminOnly = "AdminOnly";
}

[Authorize(Policy = Policies.CanApproveClaims)]
```

**Policy with an inline assertion** (good for small one-off rules):

```csharp
.AddPolicy("SeniorOfficer", p => p.RequireAssertion(ctx =>
    ctx.User.IsInRole("Admin") ||
    (ctx.User.IsInRole("ClaimsOfficer") &&
     int.TryParse(ctx.User.FindFirst("years_of_service")?.Value, out var y) && y >= 5)));
```

## 7. Custom Requirements and Handlers

For rules with logic or dependencies, write an `IAuthorizationRequirement` (the data) and an `AuthorizationHandler<T>` (the logic).

**Rule:** a ClaimsOfficer can approve a claim only up to their `approval_limit` claim. Admins have no limit.

The limit depends on the claim being approved, so this is really resource-based (section 8). First, a simpler non-resource version: "the officer must have an approval limit of at least ₹1".

```csharp
namespace ClaimsApi.Security;

public sealed record MinimumApprovalLimitRequirement(decimal Minimum) : IAuthorizationRequirement;

public sealed class MinimumApprovalLimitHandler
    : AuthorizationHandler<MinimumApprovalLimitRequirement>
{
    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context, MinimumApprovalLimitRequirement requirement)
    {
        if (context.User.IsInRole("Admin"))
        {
            context.Succeed(requirement);
        }
        else if (decimal.TryParse(context.User.FindFirst("approval_limit")?.Value, out var limit)
                 && limit >= requirement.Minimum)
        {
            context.Succeed(requirement);
        }
        // Otherwise do nothing: another handler may still succeed.
        return Task.CompletedTask;
    }
}
```

Register:

```csharp
builder.Services.AddSingleton<IAuthorizationHandler, MinimumApprovalLimitHandler>();

builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.CanApproveClaims, p => p
        .RequireRole("ClaimsOfficer", "Admin")
        .AddRequirements(new MinimumApprovalLimitRequirement(1m)));
```

**How handlers combine**

| Situation | Result |
| --- | --- |
| Every requirement has at least one handler calling `Succeed` and nobody called `Fail` | Authorized |
| A handler calls `context.Fail()` | Denied, even if others succeeded (by default) |
| No handler succeeded for a requirement | Denied |

- Call `Succeed` when your handler is sure; **do nothing** when it is not your decision (lets other handlers, e.g. an "Admin can do anything" handler, succeed).
- Call `Fail()` only for hard "never" cases (e.g. account suspended).
- Handler lifetime: singleton is fine if stateless. If it needs `ClaimsDbContext`, register it as **scoped**.
- One handler can handle several requirements by implementing `IAuthorizationHandler` directly.

## 8. Resource-Based Authorization with `IAuthorizationService`

Attributes run **before** the action, so they cannot see the claim loaded from the database. When the decision depends on the resource, load it first, then call `IAuthorizationService.AuthorizeAsync(user, resource, policyOrRequirement)`.

**Rules:**
1. A ClaimsOfficer can only see and act on claims for their assigned hospital (`hospital_id` claim).
2. A ClaimsOfficer can approve only up to their `approval_limit` claim.
3. Admin can do anything.

```csharp
namespace ClaimsApi.Security;

public static class ClaimOperations
{
    public static readonly OperationAuthorizationRequirement Read    = new() { Name = nameof(Read) };
    public static readonly OperationAuthorizationRequirement Approve = new() { Name = nameof(Approve) };
}

public sealed class ClaimAuthorizationHandler
    : AuthorizationHandler<OperationAuthorizationRequirement, Claim>
{
    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        OperationAuthorizationRequirement requirement,
        Claim claim)
    {
        var user = context.User;

        if (user.IsInRole("Admin"))
        {
            context.Succeed(requirement);
            return Task.CompletedTask;
        }

        var sameHospital = int.TryParse(user.FindFirst("hospital_id")?.Value, out var hid)
                           && hid == claim.HospitalId;

        switch (requirement.Name)
        {
            case nameof(ClaimOperations.Read):
                if (user.IsInRole("Viewer") || (user.IsInRole("ClaimsOfficer") && sameHospital))
                    context.Succeed(requirement);
                break;

            case nameof(ClaimOperations.Approve):
                if (user.IsInRole("ClaimsOfficer") && sameHospital
                    && decimal.TryParse(user.FindFirst("approval_limit")?.Value, out var limit)
                    && claim.Amount <= limit)
                    context.Succeed(requirement);
                break;
        }
        return Task.CompletedTask;
    }
}
```

`Claim` here is `ClaimsApi.Models.Claim` (the insurance claim), not `System.Security.Claims.Claim`. Use an alias to avoid confusion: `using InsuranceClaim = ClaimsApi.Models.Claim;`.

Register and use:

```csharp
builder.Services.AddSingleton<IAuthorizationHandler, ClaimAuthorizationHandler>();
```

```csharp
[ApiController]
[Route("api/claims")]
[Authorize]
public class ClaimsController(ClaimsDbContext db, IClaimService claims,
                              IAuthorizationService authz) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
    {
        var claim = await db.Claims.AsNoTracking().FirstOrDefaultAsync(c => c.ClaimId == id, ct);
        if (claim is null) return NotFound();

        var result = await authz.AuthorizeAsync(User, claim, ClaimOperations.Read);
        if (!result.Succeeded) return Forbid();     // or NotFound() to hide existence

        return Ok(await claims.GetByIdAsync(id, ct));
    }

    [HttpPost("{id:int}/approve")]
    [Authorize(Policy = Policies.CanApproveClaims)]   // coarse check first
    public async Task<IActionResult> Approve(int id, ApproveClaimRequest req, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null) return NotFound();

        var result = await authz.AuthorizeAsync(User, claim, ClaimOperations.Approve);
        if (!result.Succeeded) return Forbid();      // fine-grained check

        await claims.ApproveAsync(id, req, ct);
        return NoContent();
    }
}
```

Minimal API version:

```csharp
app.MapPost("/api/claims/{id:int}/approve", async (
    int id, ApproveClaimRequest req, ClaimsPrincipal user,
    ClaimsDbContext db, IAuthorizationService authz, IClaimService claims, CancellationToken ct) =>
{
    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null) return Results.NotFound();

    var auth = await authz.AuthorizeAsync(user, claim, ClaimOperations.Approve);
    if (!auth.Succeeded) return Results.Forbid();

    await claims.ApproveAsync(id, req, ct);
    return Results.NoContent();
}).RequireAuthorization(Policies.CanApproveClaims);
```

**Filtering lists:** for `GET /api/claims`, don't load everything and authorize each row. Filter in the query:

```csharp
IQueryable<Claim> query = db.Claims.AsNoTracking();
if (!User.IsInRole("Admin") && !User.IsInRole("Viewer"))
{
    var hospitalId = int.Parse(User.FindFirst("hospital_id")!.Value);
    query = query.Where(c => c.HospitalId == hospitalId);
}
```

**403 or 404?** Returning `404` for a claim the user may not see avoids leaking that claim 1005 exists. Many APIs do this for read operations (it also defends against ID enumeration). Be consistent.

## 9. 401 Unauthorized vs 403 Forbidden

| Status | Meaning | Typical cause | Produced by |
| --- | --- | --- | --- |
| **401 Unauthorized** | "I don't know who you are" (really *unauthenticated*) | Missing, expired or invalid token | `Challenge()`; JwtBearer adds `WWW-Authenticate: Bearer ...` |
| **403 Forbidden** | "I know who you are, and you can't do this" | Valid token but wrong role/policy/resource | `Forbid()` / `Results.Forbid()` |

```http
POST /api/claims/1007/approve
Content-Type: application/json

{ "approvedAmount": 15000 }

HTTP/1.1 401 Unauthorized
WWW-Authenticate: Bearer
```

```http
POST /api/claims/1007/approve
Authorization: Bearer eyJ...(Viewer token)
Content-Type: application/json

{ "approvedAmount": 15000 }

HTTP/1.1 403 Forbidden
```

- `401` → the client should log in / refresh the token. `403` → retrying with the same identity will not help.
- With `AddProblemDetails()` registered, empty 401/403 responses can be turned into ProblemDetails bodies via the status code pages middleware (`app.UseStatusCodePages()`).
- Don't return `401` for "wrong role" and don't return `403` when the token is missing.

**Why is my API returning 404 or a 302 instead of 401?** That happens when cookie authentication is the default scheme: it redirects to `/Account/Login`. For APIs, make JwtBearer the default scheme, or (.NET 8+ Identity API endpoints) cookies return 401/403 for API requests in recent versions.

## 10. Roles and Permissions Matrix for ClaimsApi

| Endpoint | Anonymous | Viewer | ClaimsOfficer | Admin | Mechanism |
| --- | --- | --- | --- | --- | --- |
| `GET /api/hospitals` | Yes | Yes | Yes | Yes | `[AllowAnonymous]` |
| `GET /api/claims` | 401 | All claims (read-only) | Own hospital's claims | All | `CanViewClaims` + query filter |
| `GET /api/claims/{id}` | 401 | Yes | Own hospital only | Yes | `CanViewClaims` + resource check (Read) |
| `GET /api/policies/{policyId}/claims` | 401 | Yes | Own hospital's claims | Yes | `CanViewClaims` + query filter |
| `GET /api/patients/{id}` | 401 | 403 | Own hospital's patients | Yes | Policy + resource check (PII) |
| `POST /api/claims` | 401 | 403 | Own hospital only | Yes | `CanEditClaims` + resource check |
| `PUT/PATCH /api/claims/{id}` | 401 | 403 | Own hospital, Pending only | Yes | `CanEditClaims` + resource check |
| `POST /api/claims/{id}/approve` | 401 | 403 | Own hospital, amount ≤ `approval_limit` | Yes | `CanApproveClaims` + resource check (Approve) |
| `POST /api/claims/{id}/reject` | 401 | 403 | Own hospital | Yes | `CanApproveClaims` + resource check |
| `DELETE /api/claims/{id}` | 401 | 403 | 403 | Yes | `AdminOnly` |

Business rules ("only a Pending claim can be approved") are **not** authorization; they belong in the service and return `409 Conflict` or `400`/`422` with ProblemDetails.

## 11. Testing Authorization

**Unit-test handlers directly** — they are plain classes:

```csharp
public class ClaimAuthorizationHandlerTests
{
    private static ClaimsPrincipal Officer(int hospitalId, decimal limit) =>
        new(new ClaimsIdentity(
        [
            new System.Security.Claims.Claim(ClaimTypes.Role, "ClaimsOfficer"),
            new System.Security.Claims.Claim("hospital_id", hospitalId.ToString()),
            new System.Security.Claims.Claim("approval_limit", limit.ToString(CultureInfo.InvariantCulture)),
        ], authenticationType: "Test"));

    [Theory]
    [InlineData(1, 50000, 1, 45000, true)]   // same hospital, under limit
    [InlineData(1, 30000, 1, 45000, false)]  // over limit
    [InlineData(2, 50000, 1, 45000, false)]  // other hospital
    public async Task Approve_respects_hospital_and_limit(
        int userHospital, decimal limit, int claimHospital, decimal amount, bool expected)
    {
        var claim = new Claim { ClaimId = 1007, HospitalId = claimHospital, Amount = amount };
        var context = new AuthorizationHandlerContext(
            [ClaimOperations.Approve], Officer(userHospital, limit), claim);

        await new ClaimAuthorizationHandler().HandleAsync(context);

        Assert.Equal(expected, context.HasSucceeded);
    }
}
```

**Integration tests** with `WebApplicationFactory<Program>` and a test authentication handler that builds a user from request headers:

```csharp
public sealed class TestAuthHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string Scheme = "Test";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-Role", out var role))
            return Task.FromResult(AuthenticateResult.NoResult());   // → 401

        System.Security.Claims.Claim[] claims =
        [
            new(ClaimTypes.Name, "test-user"),
            new(ClaimTypes.Role, role.ToString()),
            new("hospital_id", Request.Headers["X-Test-Hospital"].ToString() is { Length: > 0 } h ? h : "1"),
            new("approval_limit", "50000"),
        ];
        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, Scheme));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme)));
    }
}

// In the factory
builder.ConfigureTestServices(services =>
    services.AddAuthentication(TestAuthHandler.Scheme)
            .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>(TestAuthHandler.Scheme, _ => { }));
```

```csharp
[Theory]
[InlineData(null,            HttpStatusCode.Unauthorized)]
[InlineData("Viewer",        HttpStatusCode.Forbidden)]
[InlineData("ClaimsOfficer", HttpStatusCode.NoContent)]
public async Task Approve_endpoint_enforces_roles(string? role, HttpStatusCode expected)
{
    var client = factory.CreateClient();
    var request = new HttpRequestMessage(HttpMethod.Post, "/api/claims/1007/approve")
    {
        Content = JsonContent.Create(new ApproveClaimRequest(15000))
    };
    if (role is not null) request.Headers.Add("X-Test-Role", role);

    var response = await client.SendAsync(request);

    Assert.Equal(expected, response.StatusCode);
}
```

Also worth a test: **every endpoint requires auth unless on an allow-list**. Enumerate `EndpointDataSource` endpoints and assert that each has `IAuthorizeData` or `IAllowAnonymous` metadata (or rely on the fallback policy and test a few random endpoints for 401).

For manual testing, `dotnet user-jwts create --role ClaimsOfficer --claim hospital_id=1 --claim approval_limit=50000` creates a development token (see the Authentication with JWT page).

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Authentication sets `HttpContext.User`; authorization decides access. `UseAuthentication` must come before `UseAuthorization`.
- `[Authorize]` = authenticated user (default policy). `[AllowAnonymous]` overrides everything for that endpoint.
- Set a fallback policy (`RequireAuthenticatedUser`) so new endpoints are private by default.
- `Roles = "A,B"` means A **or** B; two attributes mean A **and** B.
- Prefer named policies over role strings in attributes; keep rules in one place.
- Custom logic: `IAuthorizationRequirement` + `AuthorizationHandler<T>`; call `Succeed` when sure, do nothing otherwise, `Fail` only for hard denials.
- Decisions that depend on the data (hospital, amount) need resource-based authorization via `IAuthorizationService` after loading the entity.
- Filter list queries by the user's scope rather than authorizing row by row.
- 401 = not authenticated; 403 = authenticated but not allowed. Consider 404 to hide existence.
- Business rules (status transitions) are not authorization; return 409/422, not 403.

**Cheat sheet**

```csharp
// Registration
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("CanApproveClaims", p => p.RequireRole("ClaimsOfficer", "Admin"))
    .AddPolicy("HasHospital", p => p.RequireClaim("hospital_id"))
    .AddPolicy("Custom", p => p.AddRequirements(new MinimumApprovalLimitRequirement(1m)));
builder.Services.AddSingleton<IAuthorizationHandler, ClaimAuthorizationHandler>();

// Pipeline
app.UseAuthentication();
app.UseAuthorization();

// Controllers
[Authorize] [AllowAnonymous] [Authorize(Roles = "Admin,ClaimsOfficer")] [Authorize(Policy = "CanApproveClaims")]

// Minimal APIs
app.MapPost("/api/claims/{id:int}/approve", h).RequireAuthorization("CanApproveClaims");
app.MapGet("/api/hospitals", h).AllowAnonymous();

// Resource-based
var r = await authz.AuthorizeAsync(User, claim, ClaimOperations.Approve);
if (!r.Succeeded) return Forbid();

// Handler
protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx, TReq req, TResource res)
{ if (ok) ctx.Succeed(req); return Task.CompletedTask; }
```

**Checklist**

- [ ] Add `[Authorize]` to a controller and `[AllowAnonymous]` to one action
- [ ] Configure a fallback policy and mark public endpoints explicitly
- [ ] Protect an endpoint by role and explain comma vs multiple attributes
- [ ] Map the `role` claim correctly for JWT tokens
- [ ] Define the `CanApproveClaims` policy and apply it to a controller and a minimal endpoint
- [ ] Write a custom requirement and handler, and register it with the right lifetime
- [ ] Implement resource-based authorization for hospital scope and approval limit
- [ ] Return 401 vs 403 (or 404) correctly
- [ ] Unit-test a handler and integration-test endpoints with a test auth scheme

**Interview questions (short answers)**

1. **Authentication vs authorization?** Authentication establishes identity (who you are); authorization decides what that identity may do.
2. **What does `[Authorize]` with no arguments check?** The default policy, which by default requires an authenticated user.
3. **What is the fallback policy?** A policy applied to endpoints with no authorization metadata; setting it to `RequireAuthenticatedUser` makes the API secure by default.
4. **Does `[AllowAnonymous]` override `[Authorize]`?** Yes, on the same endpoint it bypasses authorization, including the fallback policy.
5. **`Roles = "Admin,ClaimsOfficer"` — AND or OR?** OR. Separate attributes are ANDed.
6. **Why prefer policies over roles?** Rules live in one place, can combine roles, claims and custom logic, and can change without touching every controller.
7. **What is a requirement and a handler?** A requirement is data describing a rule (`IAuthorizationRequirement`); a handler (`AuthorizationHandler<T>`) evaluates it and calls `Succeed` or `Fail`.
8. **What if a handler neither succeeds nor fails?** It abstains; another handler may succeed. If none does, the requirement fails.
9. **When do you need resource-based authorization?** When the decision depends on the data being accessed (owner, hospital, amount), which isn't known until the entity is loaded.
10. **How do you do resource-based authorization?** Load the resource, call `IAuthorizationService.AuthorizeAsync(User, resource, requirementOrPolicy)`, and return `Forbid()` if it fails.
11. **401 vs 403?** 401: no valid credentials; 403: valid credentials but insufficient permission.
12. **Why might you return 404 instead of 403?** To avoid revealing that a resource exists to someone who can't access it (prevents enumeration).
13. **Why are my roles not recognised from a JWT?** The role claim type doesn't match; set `RoleClaimType` (and `MapInboundClaims = false`) to the claim name in the token.
14. **How do you test authorization?** Unit-test handlers with an `AuthorizationHandlerContext`, and integration-test endpoints with `WebApplicationFactory` and a fake authentication scheme.
15. **Is "only Pending claims can be approved" an authorization rule?** No, it's a business rule; return 409/422 from the service rather than 403.
