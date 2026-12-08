# Authorization Models

Authentication says who the caller is; authorization decides what they may do. This page compares RBAC, claims-based/ABAC, policy-based, resource-based and relationship-based (ReBAC) authorization, shows how to implement them in ASP.NET Core 10 for the Claims API, and covers deny-by-default, front-end guards and testing every role.

## 1. Authentication vs Authorization

| | Authentication (AuthN) | Authorization (AuthZ) |
| --- | --- | --- |
| Question | Who are you? | What are you allowed to do? |
| Input | Password, passkey, token, certificate | The authenticated identity (claims) + the resource + context |
| Output | A `ClaimsPrincipal` (`HttpContext.User`) | Allow or deny |
| Failure status | `401 Unauthorized` (really "unauthenticated") | `403 Forbidden` (or `404` to hide existence) |
| ASP.NET Core middleware | `UseAuthentication()` | `UseAuthorization()` |
| Covered in | Authentication Done Right, JWT Security, OAuth 2.0 & OpenID Connect | This page, Broken Access Control & IDOR |

```csharp
app.UseAuthentication();   // reads the JWT, builds HttpContext.User
app.UseAuthorization();    // evaluates [Authorize] / RequireAuthorization metadata
```

A valid token proves identity only. A Viewer with a perfectly valid JWT must still be refused when calling `POST /api/claims/1007/approve`. Most real-world access control bugs (OWASP "Broken Access Control", API1 BOLA and API5 BFLA in the OWASP API Security Top 10 2023) are authorization mistakes, not authentication ones.

**Decision inputs.** Every authorization decision combines some of:

- **Subject:** user id, roles, claims (`hospital_id`, `approval_limit`), groups.
- **Action:** read, create, approve, upload.
- **Resource:** claim 1007, its hospital, its amount, its status.
- **Context:** time of day, IP/location, device, MFA performed recently.

The models below differ in which of these inputs they use and where the rules live.

## 2. Role-Based Access Control (RBAC)

Users get **roles**; roles grant **permissions**. In the Claims platform:

| Role | Can do |
| --- | --- |
| `Admin` | Everything, including user and hospital management |
| `ClaimsOfficer` | List/read claims, create claims, approve claims |
| `Viewer` | Read-only access to claims |

The JWT carries the roles (`"role": ["ClaimsOfficer"]`), and ASP.NET Core maps them so `User.IsInRole` works (set `RoleClaimType` in `TokenValidationParameters` if your issuer uses a different claim name).

```csharp
[ApiController]
[Route("api/claims")]
[Authorize]                                          // any authenticated user
public class ClaimsController(ClaimsDbContext db) : ControllerBase
{
    [HttpGet]
    [Authorize(Roles = "Admin,ClaimsOfficer,Viewer")] // comma = OR
    public async Task<IActionResult> List(CancellationToken ct) { /* ... */ return Ok(); }

    [HttpPost("{id:int}/approve")]
    [Authorize(Roles = "Admin,ClaimsOfficer")]
    public async Task<IActionResult> Approve(int id, CancellationToken ct) { /* ... */ return NoContent(); }
}
```

Stacking two `[Authorize(Roles=...)]` attributes means **AND** (must satisfy both); a comma inside one attribute means **OR**.

**Strengths:** simple, easy to audit ("who is an Admin?"), maps to org charts.

**Weaknesses: role explosion.** RBAC alone cannot express "officer at City Care may approve claims under 50,000 during business hours". Teams try to encode the extra dimensions in role names:

```text
ClaimsOfficer_CityCare_Under50k
ClaimsOfficer_CityCare_Under200k
ClaimsOfficer_Lifeline_Under50k
ClaimsOfficer_Lifeline_Under200k
... (hospitals x limits x regions = hundreds of roles)
```

Hundreds of roles are impossible to review and easy to mis-assign. When you see role names containing data values, move those values into **claims/attributes** and use policies.

**Other RBAC pitfalls**

- Hard-coded role strings scattered across controllers: one typo (`"ClaimOfficer"`) silently denies, or worse, an `OR` list silently allows. Use constants or, better, named policies.
- Checking roles only on the front end (see sections 8 and 9).
- Stale roles in long-lived tokens: a demoted officer keeps `ClaimsOfficer` until the token expires. Keep access tokens short-lived (see JWT Security).

## 3. Claims-Based Authorization and ABAC

A **claim** is a name/value statement about the subject issued by a trusted party: `sub`, `role`, `hospital_id = 1`, `approval_limit = 50000`, `amr = mfa`. **Attribute-Based Access Control (ABAC)** generalises this: the decision is a rule over attributes of the subject, resource, action and environment.

| Attribute type | Claims platform examples |
| --- | --- |
| Subject | `hospital_id`, `approval_limit`, department, employment status, MFA performed |
| Resource | Claim's `HospitalId`, `Amount`, `Status`, patient sensitivity flag |
| Action | `read`, `approve`, `upload-document` |
| Environment | Time of day, request IP range / country, device compliance |

Example ABAC rule in plain English:

```text
ALLOW approve ON claim
  IF subject.role = ClaimsOfficer
 AND subject.hospital_id = claim.HospitalId
 AND claim.Amount <= subject.approval_limit
 AND claim.Status = Pending
 AND environment.time BETWEEN 08:00 AND 20:00 (IST)
```

That one rule replaces dozens of RBAC roles. The cost: rules are harder to audit than role lists, and you need trustworthy attribute sources (claims must come from your identity provider or database, never from the request body).

**Simple claim check in ASP.NET Core**

```csharp
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("HospitalStaff", p => p.RequireClaim("hospital_id"))
    .AddPolicy("MfaRequired",   p => p.RequireClaim("amr", "mfa"));
```

`RequireClaim` checks presence (and optionally allowed values). Anything involving comparison or the resource needs a requirement and handler (next section).

## 4. Policy-Based Authorization in ASP.NET Core

A **policy** is a named set of **requirements**. Each requirement is evaluated by one or more **handlers**. Controllers reference the policy name, so the rule lives in one place.

```mermaid
graph LR
    E["Endpoint: RequireAuthorization('CanApproveClaims')"] --> P["Policy CanApproveClaims"]
    P --> R1["RolesAuthorizationRequirement"]
    P --> R2["ApprovalLimitRequirement"]
    R2 --> H["ApprovalLimitHandler (reads claim + resource)"]
    H --> D{"Succeed / not succeed"}
```

**Registering policies**

```csharp
public static class Policies
{
    public const string CanReadClaims    = "CanReadClaims";
    public const string CanApproveClaims = "CanApproveClaims";
    public const string AdminOnly        = "AdminOnly";
}

builder.Services.AddAuthorizationBuilder()
    .AddPolicy(Policies.AdminOnly, p => p.RequireRole("Admin"))
    .AddPolicy(Policies.CanReadClaims, p => p.RequireRole("Admin", "ClaimsOfficer", "Viewer"))
    .AddPolicy(Policies.CanApproveClaims, p => p.RequireRole("Admin", "ClaimsOfficer"))   // endpoint gate
    .AddPolicy("ApproveThisClaim", p => p                                                  // resource check
        .RequireRole("Admin", "ClaimsOfficer")
        .AddRequirements(new ApprovalLimitRequirement()));

builder.Services.AddSingleton<IAuthorizationHandler, ApprovalLimitHandler>();
```

**Requirement and handler (resource-aware)**

```csharp
public sealed class ApprovalLimitRequirement : IAuthorizationRequirement { }

public sealed class ApprovalLimitHandler
    : AuthorizationHandler<ApprovalLimitRequirement, Claim>   // Claim = the insurance claim entity
{
    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context,
        ApprovalLimitRequirement requirement,
        Claim claim)
    {
        var user = context.User;

        if (user.IsInRole("Admin"))
        {
            context.Succeed(requirement);
            return Task.CompletedTask;
        }

        var hospitalOk = int.TryParse(user.FindFirst("hospital_id")?.Value, out var hospitalId)
                         && hospitalId == claim.HospitalId;

        var limitOk = decimal.TryParse(user.FindFirst("approval_limit")?.Value,
                          NumberStyles.Number, CultureInfo.InvariantCulture, out var limit)
                      && claim.Amount <= limit;

        if (hospitalOk && limitOk && claim.Status == ClaimStatus.Pending)
            context.Succeed(requirement);

        // Not calling Succeed = this handler does not grant access. Do not call Fail()
        // unless you want to veto even if another handler succeeds.
        return Task.CompletedTask;
    }
}
```

Notes:

- A policy succeeds only if **every** requirement has been marked succeeded and nothing called `Fail()`.
- Multiple handlers for the same requirement act as **OR**; `context.Fail()` acts as a hard veto.
- Missing or unparsable claims must result in denial (the code above denies because `TryParse` fails).
- Because the entity name `Claim` clashes with `System.Security.Claims.Claim`, many teams name it `InsuranceClaim`. Use an alias if needed.

**Attaching policies**

```csharp
[Authorize(Policy = Policies.CanReadClaims)]
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, CancellationToken ct) { /* ... */ }

// Minimal APIs
var claims = app.MapGroup("/api/claims").RequireAuthorization(Policies.CanReadClaims);
claims.MapPost("/{id:int}/approve", ApproveClaim).RequireAuthorization(Policies.CanApproveClaims);
```

`CanApproveClaims` (roles only) runs at the endpoint. `ApproveThisClaim` needs the claim entity, so it is evaluated inside the endpoint with `IAuthorizationService` (next section). If you attached a resource policy to the endpoint itself, the handler typed `AuthorizationHandler<TRequirement, Claim>` would never run (there is no `Claim` resource at that point), the requirement would stay unsatisfied, and every request would be denied. Hence the common pattern of two policies: a role gate on the endpoint and a resource policy evaluated in code.

## 5. Resource-Based Authorization

Many decisions depend on the object being accessed: which hospital a claim belongs to, its amount, its owner. You can only make them **after loading the resource**, so they happen in the handler, not in an attribute.

Using the `ApproveThisClaim` policy registered above:

```csharp
app.MapPost("/api/claims/{id:int}/approve", async (
        int id, ClaimsDbContext db, IAuthorizationService authz,
        ClaimsPrincipal user, CancellationToken ct) =>
{
    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null) return Results.NotFound();

    var result = await authz.AuthorizeAsync(user, claim, "ApproveThisClaim");
    if (!result.Succeeded) return Results.Forbid();   // or NotFound() to avoid revealing existence

    claim.Status = ClaimStatus.Approved;
    claim.ApprovedBy = user.FindFirstValue(ClaimTypes.NameIdentifier);
    await db.SaveChangesAsync(ct);
    return Results.NoContent();
})
.RequireAuthorization(Policies.CanApproveClaims);       // role gate first
```

**For lists, filter in the query** rather than loading everything and checking each row:

```csharp
IQueryable<Claim> VisibleClaims(ClaimsPrincipal user, ClaimsDbContext db)
{
    if (user.IsInRole("Admin")) return db.Claims;
    if (int.TryParse(user.FindFirstValue("hospital_id"), out var hid))
        return db.Claims.Where(c => c.HospitalId == hid);
    return db.Claims.Where(_ => false);   // deny by default
}
```

Officer for City Care (hospital 1) sees 1001 and 1007; asking for 1002 (Lifeline) returns `404`. This is the fix for IDOR/BOLA covered in depth in Broken Access Control & IDOR. EF Core global query filters can enforce the same scoping automatically, but remember `IgnoreQueryFilters()` bypasses them.

## 6. Relationship-Based Access Control (ReBAC)

ReBAC decides access from a **graph of relationships**: "user U is `assigned_officer` of claim C", "claim C belongs to hospital H", "user U is `member` of hospital H", "viewers of H can view claims of H". It was popularised by Google's **Zanzibar** paper (2019), which describes a global system storing relationship tuples like:

```text
claim:1007#hospital@hospital:citycare
hospital:citycare#officer@user:priya
hospital:citycare#viewer@user:anil
claim:1007#assigned_reviewer@user:meera
```

A schema then says "`approver` of a claim = `officer` of its hospital", and the engine answers `check(user:priya, approve, claim:1007)` by walking the graph.

**When ReBAC fits:** sharing models (documents shared with individuals and groups), nested organisations, delegated access ("hospital admin can grant a temp reviewer access to one claim"). These are awkward in RBAC and verbose in ABAC.

**Tools (check current docs; this space moves quickly):** open-source Zanzibar-inspired engines include **OpenFGA** (a CNCF project originally from Auth0/Okta) and **SpiceDB** (from AuthZed). Both run as a separate service; your API calls them for checks and must keep relationship tuples in sync with business data. That adds an operational dependency and latency, so many apps start with policies plus query filters and adopt ReBAC only when sharing rules become complex.

## 7. Deny by Default and the Fallback Policy

Forgetting `[Authorize]` on one new endpoint is one of the most common access control bugs. Make "authenticated" the default and require an explicit opt-out:

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build());
```

| Setting | Applies to | Effect |
| --- | --- | --- |
| **Fallback policy** | Endpoints with **no** authorization metadata | Used when nothing else is specified (deny-by-default) |
| **Default policy** | `[Authorize]` / `RequireAuthorization()` with no policy name | What a bare `[Authorize]` means |
| `[AllowAnonymous]` / `.AllowAnonymous()` | Explicit opt-out | Skips authorization; use for `/api/auth/login`, health probes |

```csharp
app.MapPost("/api/auth/login", Login).AllowAnonymous();
app.MapHealthChecks("/health/live").AllowAnonymous();
```

Review every `AllowAnonymous` in code review; search for it in CI. The fallback policy also covers static files and endpoints added later by libraries, so verify that the login page and its assets still load.

Deny by default also applies inside handlers: unknown role, missing claim, unparsable value, null resource = deny.

## 8. Enforce on the Server, Not the UI

Hiding the "Approve" button from Viewers is **UX, not security**. Anyone can open dev tools, call the API directly with their own token, or use curl.

```ts
// Angular / React: show or hide based on roles from the token or a /me endpoint
const canApprove = user.roles.includes('ClaimsOfficer') || user.roles.includes('Admin');
```

```http
POST /api/claims/1007/approve HTTP/1.1
Authorization: Bearer <viewer's valid token>

HTTP/1.1 403 Forbidden
```

The server must return 403 regardless of what the UI shows. The front end should:

- hide actions the user cannot perform (fewer confusing errors);
- handle `401` (redirect to login / refresh) and `403` (show "not allowed") gracefully;
- never decide anything that matters on its own, and never trust a role it stored in `localStorage` as proof.

## 9. Authorization in Front Ends

**Route guards** stop users wandering into screens they cannot use. They are convenience only.

```ts
// Angular functional guard (see Security in Angular)
export const approverGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  const router = inject(Router);
  return auth.hasAnyRole(['Admin', 'ClaimsOfficer']) ? true : router.parseUrl('/forbidden');
};
```

```tsx
// React Router: wrapper element
function RequireRole({ roles, children }: { roles: string[]; children: JSX.Element }) {
  const { user } = useAuth();
  return user && roles.some(r => user.roles.includes(r)) ? children : <Navigate to="/forbidden" />;
}
```

Guards do not protect data. The JavaScript bundle for the "admin" route is downloadable by anyone, so never put secrets or sensitive data in it; the data comes from the API, which enforces the rules. A useful pattern is a `GET /api/me/permissions` endpoint that returns the server's view (`["claims:read","claims:approve"]`) so UI and API agree without duplicating rules.

## 10. Centralising Authorization Decisions

Scattered `if (User.IsInRole(...))` checks drift apart. Centralise:

| Approach | How | Good for |
| --- | --- | --- |
| Named policies + handlers | `AddAuthorizationBuilder()`, constants class | Most ASP.NET Core apps |
| Permission-based policies | Map roles to permissions (`claims:approve`) in one place; policies check permissions | Avoiding role strings in endpoints |
| Shared query scoping | `VisibleClaims(user)` helper or global query filters | List endpoints, BOLA prevention |
| External policy engine | OpenFGA / SpiceDB (ReBAC), OPA/Cedar-style policy languages (check current docs) | Many services needing one consistent model |
| API gateway checks | Coarse checks (authenticated, scope) at the edge | Defence in depth, not a replacement for service checks |

**Permission mapping example**

```csharp
static readonly Dictionary<string, string[]> RolePermissions = new()
{
    ["Admin"]         = ["claims:read", "claims:create", "claims:approve", "users:manage"],
    ["ClaimsOfficer"] = ["claims:read", "claims:create", "claims:approve"],
    ["Viewer"]        = ["claims:read"],
};

public sealed record PermissionRequirement(string Permission) : IAuthorizationRequirement;

public sealed class PermissionHandler : AuthorizationHandler<PermissionRequirement>
{
    protected override Task HandleRequirementAsync(AuthorizationHandlerContext ctx, PermissionRequirement req)
    {
        var granted = ctx.User.FindAll(ClaimTypes.Role)
            .SelectMany(r => RolePermissions.GetValueOrDefault(r.Value, []))
            .Contains(req.Permission);
        if (granted) ctx.Succeed(req);
        return Task.CompletedTask;
    }
}
```

Log authorization failures (user id, endpoint, resource id, policy) for monitoring, but not tokens or patient data (see Logging, Monitoring & Incident Response).

## 11. Testing Authorization

Authorization is perfect for automated tests: the matrix of roles x endpoints is finite. Use `WebApplicationFactory` with a test authentication handler that builds a principal from headers.

```csharp
public sealed class TestAuthHandler(
    IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-Role", out var role))
            return Task.FromResult(AuthenticateResult.NoResult());

        var claims = new List<System.Security.Claims.Claim>
        {
            new(ClaimTypes.NameIdentifier, "test-user"),
            new(ClaimTypes.Role, role!),
            new("hospital_id", Request.Headers["X-Test-Hospital"].FirstOrDefault() ?? "1"),
            new("approval_limit", Request.Headers["X-Test-Limit"].FirstOrDefault() ?? "50000"),
        };
        var identity = new ClaimsIdentity(claims, "Test");
        return Task.FromResult(AuthenticateResult.Success(
            new AuthenticationTicket(new ClaimsPrincipal(identity), "Test")));
    }
}
```

```csharp
public class ApproveClaimAuthTests(ClaimsApiFactory factory) : IClassFixture<ClaimsApiFactory>
{
    [Theory]
    [InlineData(null,            1007, HttpStatusCode.Unauthorized)]
    [InlineData("Viewer",        1007, HttpStatusCode.Forbidden)]
    [InlineData("ClaimsOfficer", 1007, HttpStatusCode.NoContent)]   // City Care, 15000 <= 50000
    [InlineData("ClaimsOfficer", 1002, HttpStatusCode.Forbidden)]   // Lifeline: other hospital
    [InlineData("Admin",         1002, HttpStatusCode.NoContent)]
    public async Task Approve_respects_roles_and_scope(string? role, int claimId, HttpStatusCode expected)
    {
        var client = factory.CreateClient();
        if (role is not null) client.DefaultRequestHeaders.Add("X-Test-Role", role);

        var response = await client.PostAsync($"/api/claims/{claimId}/approve", null);

        Assert.Equal(expected, response.StatusCode);
    }
}
```

Also test:

- **Every endpoint has authorization metadata** (enumerate `EndpointDataSource` and fail if an endpoint has neither `IAuthorizeData` nor `IAllowAnonymous`, except an allow-list).
- **Handlers in isolation:** construct `AuthorizationHandlerContext` with a fake principal and resource, assert `HasSucceeded`.
- **Missing claims** (no `hospital_id`) deny.
- **Limit boundaries:** amount equal to, just above, and just below `approval_limit`.

Register the test handler only in the test factory (`ConfigureTestServices`), never in production code. Run DAST tools such as ZAP only against your own localhost or test environments.

## 12. Comparing the Models

| Model | Decision based on | Strengths | Weaknesses | Claims platform use |
| --- | --- | --- | --- | --- |
| **RBAC** | Roles | Simple, auditable | Role explosion; no resource context | Coarse gates: Admin / ClaimsOfficer / Viewer |
| **Claims-based** | Presence/values of claims | Built into tokens; easy checks | Claims in tokens go stale until expiry | `hospital_id` present, MFA claim |
| **ABAC** | Attributes of subject, resource, action, environment | Expressive, fewer roles | Harder to audit; needs reliable attributes | Approval limit, hospital match, business hours |
| **Policy-based (ASP.NET Core)** | Named policies with requirements and handlers | Centralised, testable; can implement RBAC/ABAC | Framework-specific | All endpoints reference policies |
| **Resource-based** | The specific object loaded | Prevents IDOR/BOLA | Must remember to call it; per-request DB load | Approve claim 1007, get claim by id |
| **ReBAC** | Relationship graph | Sharing, hierarchies, delegation | Extra service; data sync; learning curve | Temporary reviewer on one claim |

In practice these combine: RBAC for coarse function access, ABAC rules expressed as ASP.NET Core policies, resource-based checks for each object, and query scoping for lists.

## 13. Practice

1. **Spot the vulnerability.**

   ```csharp
   [HttpGet("{id:int}")]
   [Authorize(Roles = "ClaimsOfficer")]
   public async Task<ClaimDto?> Get(int id) =>
       await db.Claims.Where(c => c.ClaimId == id).Select(ToDto).FirstOrDefaultAsync();
   ```

   **Answer:** Role check only; no hospital scoping. An officer at City Care can read 1002 (Lifeline). Filter by `hospital_id` or use a resource-based check; return 404 for out-of-scope claims.

2. **What happens?** A new `GET /api/reports/export` endpoint is added without any attribute, and the app has no fallback policy. **Answer:** It is public. Add a fallback policy requiring an authenticated user, plus a specific policy for the report.

3. **Fix the handler.**

   ```csharp
   var limit = decimal.Parse(context.User.FindFirst("approval_limit")?.Value ?? "999999999");
   ```

   **Answer:** A missing claim becomes a huge limit (fail open). Treat a missing or invalid claim as deny.

4. **Role explosion.** Your team proposes roles `Officer_CityCare`, `Officer_Lifeline` and so on for 40 hospitals. **Answer:** Use one `ClaimsOfficer` role plus a `hospital_id` claim (or a ReBAC relationship) and a policy that compares it to the claim's hospital.

5. **Write tests** for `POST /api/claims/{id}/approve` covering anonymous, Viewer, officer in scope, officer out of scope, officer over limit and Admin.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Authentication proves identity (401); authorization decides access (403/404).
- RBAC is simple but explodes when data values leak into role names; move them to claims and policies.
- ABAC evaluates subject, resource, action and environment attributes; ASP.NET Core implements it with requirements and handlers.
- Resource-based authorization (`IAuthorizationService.AuthorizeAsync(user, resource, policy)`) is required whenever the decision depends on the object.
- For lists, scope the query (hospital filter) instead of checking each row after loading.
- ReBAC (Zanzibar-style; OpenFGA, SpiceDB) suits sharing and hierarchies but adds a service to run.
- Deny by default: fallback policy, explicit `AllowAnonymous`, missing claims deny.
- Hidden buttons and route guards are UX; the API enforces.
- Centralise rules in named policies or permission mappings and test every role against every sensitive endpoint.

**Cheat sheet**

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("AdminOnly", p => p.RequireRole("Admin"))
    .AddPolicy("CanReadClaims", p => p.RequireRole("Admin", "ClaimsOfficer", "Viewer"))
    .AddPolicy("CanApproveClaims", p => p.RequireRole("Admin", "ClaimsOfficer"))
    .AddPolicy("ApproveThisClaim", p => p.AddRequirements(new ApprovalLimitRequirement()));
builder.Services.AddSingleton<IAuthorizationHandler, ApprovalLimitHandler>();

[Authorize(Policy = "CanReadClaims")]                 // controller/action
group.MapPost("/{id}/approve", h).RequireAuthorization("CanApproveClaims");
app.MapPost("/api/auth/login", Login).AllowAnonymous();

var r = await authz.AuthorizeAsync(User, claim, "ApproveThisClaim");   // resource-based
if (!r.Succeeded) return Forbid();

// Handler: context.Succeed(req) to grant; do nothing to not grant; context.Fail() to veto
```

**Checklist**

- [ ] Fallback policy requires an authenticated user; every `AllowAnonymous` is reviewed
- [ ] Endpoints reference named policies, not scattered role strings
- [ ] Hospital scoping applied to every claim query and object access
- [ ] Approval limit and status checked in a resource-based handler
- [ ] Missing or invalid claims result in denial
- [ ] Front-end guards and hidden buttons mirror, but never replace, server checks
- [ ] Integration tests cover every role x sensitive endpoint, including out-of-scope objects
- [ ] A test fails if any endpoint lacks authorization metadata
- [ ] Authorization failures are logged without tokens or PHI

**Interview questions (short answers)**

1. **Authentication vs authorization?** Authentication verifies identity; authorization decides what that identity may do.
2. **401 vs 403?** 401 means not authenticated (or invalid credentials); 403 means authenticated but not allowed.
3. **What is RBAC?** Access granted through roles that bundle permissions.
4. **What is role explosion?** Creating ever more roles to encode data values or combinations, until roles become unmanageable.
5. **What is ABAC?** Decisions based on attributes of the subject, resource, action and environment.
6. **How do policies work in ASP.NET Core?** A named policy contains requirements; handlers evaluate them and call `Succeed`; all requirements must succeed.
7. **Multiple handlers for one requirement?** Any one succeeding is enough (OR) unless a handler calls `Fail()`.
8. **What is resource-based authorization?** Checking access against the specific loaded object via `IAuthorizationService.AuthorizeAsync(user, resource, policy)`.
9. **Why can't `[Authorize]` alone prevent IDOR?** Attributes run before the resource is loaded, so they can't check ownership or scope.
10. **What is the fallback policy?** The policy applied to endpoints with no authorization metadata; use it to deny anonymous access by default.
11. **Default policy vs fallback policy?** Default is what a bare `[Authorize]` means; fallback applies when no authorization is specified at all.
12. **What is ReBAC?** Relationship-based access control: decisions from a graph of relationships between users and objects, as in Google Zanzibar.
13. **Are Angular route guards a security control?** No. They improve UX; the API must enforce access.
14. **How do you test authorization?** Integration tests with a test auth handler covering each role, scope and boundary, plus a check that every endpoint is protected.
15. **Should you return 403 or 404 for another hospital's claim?** 404 avoids revealing that the claim exists; 403 is acceptable when existence is not sensitive. Be consistent.
