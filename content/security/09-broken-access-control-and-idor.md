# Broken Access Control & IDOR

Why access control failures are the most common serious web risk, how an Insecure Direct Object Reference (IDOR) exposes another user's claim, and how to fix it in the Claims API with resource-based authorization, scoped queries, fallback policies and function-level checks, plus how to prove it with tests. Test only applications you own or are authorised to test.

## 1. Access Control Failures

**Authentication** answers "who are you?". **Authorization (access control)** answers "are you allowed to do *this* to *this* resource?". Broken access control means the server fails to enforce the second question, so users act outside their intended permissions.

Broken Access Control was #1 in the OWASP Top 10 2021 and remains at the top of the 2025 edition (check the current OWASP list for exact names). In the OWASP API Security Top 10 (2023), the same family appears as **API1 Broken Object Level Authorization (BOLA)**, **API3 Broken Object Property Level Authorization** and **API5 Broken Function Level Authorization (BFLA)**.

Why it's so common:

- Frameworks authenticate for you, but only **your code** knows the business rules ("officers see only their hospital's claims").
- Checks are spread across many endpoints; one missing check is enough.
- Scanners can't easily detect it because they don't know who should see what.
- Front ends hide buttons, and developers mistake hidden UI for protection.

| Failure | Claims platform example |
| --- | --- |
| IDOR / BOLA | Officer at City Care reads claim 1002 (Lifeline) by changing the ID |
| Missing function-level check | A `Viewer` calls `POST /api/claims/1007/approve` |
| Forced browsing | Anyone visits `/admin/employees` because only the menu link is hidden |
| Property-level | User sets `ApprovedAmount` via mass assignment (see "Insecure Deserialization & Mass Assignment") |
| Metadata manipulation | API trusts a `role` or `hospitalId` value sent in the request body or an unsigned cookie |
| CORS misconfiguration | Any origin can read authenticated responses (see "Cross-Site Request Forgery (CSRF) & CORS") |

## 2. IDOR: `GET /api/claims/1002`

**How it works.** The API exposes object identifiers (`/api/claims/1002`) and checks only that the caller is logged in, not that this particular claim belongs to them. Changing the number in the URL returns someone else's data.

**Vulnerable controller**

```csharp
[ApiController]
[Route("api/claims")]
[Authorize]                                          // authenticated... and that's all
public class ClaimsController(ClaimsDbContext db) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDto>> Get(int id, CancellationToken ct)
    {
        var claim = await db.Claims
            .Include(c => c.Policy).ThenInclude(p => p.Patient)
            .FirstOrDefaultAsync(c => c.ClaimId == id, ct);

        return claim is null ? NotFound() : Ok(ClaimDto.From(claim));
    }
}
```

A City Care officer whose token has `hospital_id = 1` requests claim 1002, which belongs to Lifeline:

```http
GET /api/claims/1002 HTTP/1.1
Authorization: Bearer eyJ... (ClaimsOfficer, hospital_id=1)
```

```http
HTTP/1.1 200 OK
Content-Type: application/json

{ "claimId": 1002, "patientName": "Ravi Kumar", "hospital": "Lifeline", "amount": 120000, "status": "Pending" }
```

Patient name and claim amount (PHI) leaked across hospitals. With sequential IDs, every claim can be enumerated.

## 3. Horizontal vs Vertical Privilege Escalation

| Type | Meaning | Claims example |
| --- | --- | --- |
| **Horizontal** | Same role, someone else's data | City Care officer reads/edits a Lifeline claim |
| **Vertical** | Gaining a higher role's functions | `Viewer` approves a claim or opens the admin page |
| Context-dependent | Action allowed only in a certain state | Approving an already-rejected claim, or approving your own submitted claim |

```mermaid
graph TD
    U["Authenticated user"] --> H["Horizontal: other users' objects"]
    U --> V["Vertical: higher-privilege functions"]
    H --> F1["Fix: resource-based checks + scoped queries"]
    V --> F2["Fix: role/policy on every endpoint + fallback policy"]
```

## 4. Fix 1: Resource-Based Authorization

Attribute-based roles can't know which hospital a claim belongs to until you load it. ASP.NET Core's **resource-based authorization** lets you pass the loaded object to a policy.

```csharp
// Requirement + handler
public sealed class SameHospitalRequirement : IAuthorizationRequirement;

public sealed class ClaimHospitalHandler
    : AuthorizationHandler<SameHospitalRequirement, Claim>
{
    protected override Task HandleRequirementAsync(
        AuthorizationHandlerContext context, SameHospitalRequirement req, Claim claim)
    {
        if (context.User.IsInRole("Admin"))
        {
            context.Succeed(req);
        }
        else if (int.TryParse(context.User.FindFirst("hospital_id")?.Value, out var hid)
                 && hid == claim.HospitalId)
        {
            context.Succeed(req);
        }
        return Task.CompletedTask;                    // no Succeed = denied
    }
}

// Program.cs
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("CanViewClaim", p => p.RequireAuthenticatedUser()
                                     .AddRequirements(new SameHospitalRequirement()));
builder.Services.AddSingleton<IAuthorizationHandler, ClaimHospitalHandler>();
```

**Fixed controller**

```csharp
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id,
    [FromServices] IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims
        .Include(c => c.Policy).ThenInclude(p => p.Patient)
        .FirstOrDefaultAsync(c => c.ClaimId == id, ct);

    if (claim is null) return NotFound();

    var result = await authz.AuthorizeAsync(User, claim, "CanViewClaim");
    if (!result.Succeeded)
    {
        return NotFound();        // 404 hides existence; 403 is also acceptable — be consistent
    }

    return Ok(ClaimDto.From(claim));
}
```

**403 vs 404:** returning `404` for "exists but not yours" avoids confirming that the ID exists. `403` is clearer for legitimate users. Pick one policy per API and document it.

## 5. Fix 2: Scope Queries by User, Hospital or Tenant

Better still: never load objects the user can't see. Filter in the query so list endpoints and detail endpoints both respect scope.

```csharp
public interface ICurrentUser
{
    bool IsAdmin { get; }
    int? HospitalId { get; }
}

[HttpGet]
public async Task<ActionResult<IReadOnlyList<ClaimDto>>> List(
    [FromServices] ICurrentUser me, CancellationToken ct)
{
    var query = db.Claims.AsNoTracking();
    if (!me.IsAdmin)
        query = query.Where(c => c.HospitalId == me.HospitalId);   // scoped

    return await query.OrderByDescending(c => c.ClaimDate)
                      .Take(100)
                      .Select(ClaimDto.Projection)
                      .ToListAsync(ct);
}
```

**EF Core global query filters** apply the scope automatically to every query on the entity, so a forgotten `Where` doesn't leak data:

```csharp
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options, ICurrentUser me)
    : DbContext(options)
{
    public DbSet<Claim> Claims => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Claim>().HasQueryFilter(c => me.IsAdmin || c.HospitalId == me.HospitalId);
    }
}
```

| Caveat | Detail |
| --- | --- |
| `IgnoreQueryFilters()` | Bypasses the filter; search for it in code review |
| Raw SQL | `FromSql` composes with filters only when EF can wrap it; hand-written SQL elsewhere isn't filtered |
| Background jobs | No HTTP user; give them an explicit system identity |
| Context per request | The filter captures `me` per `DbContext` instance; don't share contexts across users |
| Defence in depth | Keep resource checks on writes (approve, upload) even with filters |

## 6. Fix 3: `[Authorize]` Everywhere with a Fallback Policy

Deny by default. A **fallback policy** applies to every endpoint that has no `[Authorize]` / `[AllowAnonymous]` attribute, so a new controller without attributes isn't accidentally public.

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build())
    .AddPolicy("CanApproveClaims", p => p.RequireRole("Admin", "ClaimsOfficer"))
    .AddPolicy("AdminOnly", p => p.RequireRole("Admin"));

// Only explicitly public endpoints opt out
app.MapPost("/api/auth/login", Login).AllowAnonymous();
app.MapHealthChecks("/health").AllowAnonymous();
```

## 7. Fix 4: Function-Level Checks on Approve Endpoints

**Vulnerable**

```csharp
[HttpPost("{id:int}/approve")]
[Authorize]                                       // any logged-in user, including Viewer
public async Task<IActionResult> Approve(int id, ApproveRequest req) { ... }
```

**Fixed**: role policy for the function, resource check for the object, and business rules for the state.

```csharp
[HttpPost("{id:int}/approve")]
[Authorize(Policy = "CanApproveClaims")]                       // vertical: role
public async Task<IActionResult> Approve(int id, ApproveRequest req,
    [FromServices] IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();

    var auth = await authz.AuthorizeAsync(User, claim, "CanViewClaim");   // horizontal: hospital
    if (!auth.Succeeded) return NotFound();

    if (claim.Status != ClaimStatus.Pending)                             // state rule
        return Problem(statusCode: 409, title: "Only pending claims can be approved");

    if (req.ApprovedAmount > claim.Amount)
        return ValidationProblem("Approved amount cannot exceed claimed amount");

    if (claim.SubmittedByEmployeeId == User.GetEmployeeId())              // separation of duties
        return Forbid();

    claim.Approve(req.ApprovedAmount, User.GetEmployeeId());
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

## 8. Unguessable IDs Are Not Access Control

Switching from `1002` to a GUID makes **enumeration** harder, but:

- IDs leak: in URLs shared by email, browser history, logs, `Referer` headers, exports, screenshots.
- Any user who has ever seen an ID (a former employee, a colleague at another hospital) can still use it.
- Some "random" IDs are predictable (time-based UUIDv1, sequential GUIDs from SQL Server `NEWSEQUENTIALID`).

Use non-sequential public IDs as **defence in depth** if you like, but always check authorization on every access.

## 9. Multi-Tenant Isolation

The Claims platform is effectively multi-tenant: each hospital is a tenant for officers. Isolation options:

| Model | Isolation | Risk |
| --- | --- | --- |
| Shared tables + `HospitalId` column + query filters | Logical | One missing filter leaks across tenants; mitigate with filters, tests and SQL Server Row-Level Security |
| Schema per tenant | Stronger | Migration overhead |
| Database per tenant | Strongest | Cost and operational complexity |

Rules regardless of model:

- Take the tenant from the **validated token** (`hospital_id` claim) or server-side membership, **never** from a request header, query string or body the client controls.
- Include the tenant in cache keys, file storage paths and search indexes.
- SQL Server **Row-Level Security** can enforce `HospitalId` at the database as a second layer (set `SESSION_CONTEXT` per connection).

```csharp
// BAD: client chooses the tenant
var hospitalId = int.Parse(Request.Headers["X-Hospital-Id"]!);

// GOOD: from the signed token, validated by JwtBearer
var hospitalId = int.Parse(User.FindFirstValue("hospital_id")!);
```

## 10. Forced Browsing and Client-Side Checks

Hiding the "Admin" menu in the Angular or React portal is UX, not security. A user can type `/admin/employees` into the address bar or call `GET /api/admin/employees` directly with their token.

```ts
// Angular route guard: improves UX only
{ path: 'admin', canActivate: [roleGuard('Admin')], loadComponent: () => import('./admin/admin.page') }
```

```csharp
// The real protection is on the server
app.MapGroup("/api/admin")
   .RequireAuthorization("AdminOnly")
   .MapAdminEndpoints();
```

**JWT role checks happen on the server.** The SPA may decode the JWT to decide what to show, but every API call must be authorised by the API from the **validated** token: signature, issuer, audience and expiry checked by `AddJwtBearer`. Never accept roles from an unsigned cookie, local storage value or request body. See "JWT Security" and "Authorization Models".

## 11. How to Test Your App

**Integration tests calling as different users** are the most reliable way to catch IDOR/BOLA. Use `WebApplicationFactory` with a test authentication handler that builds a principal from headers (test-only).

```csharp
public sealed class TestAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> o,
    ILoggerFactory l, UrlEncoder e) : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-User", out var user))
            return Task.FromResult(AuthenticateResult.NoResult());

        var claims = new List<System.Security.Claims.Claim> { new(ClaimTypes.Name, user!) };
        claims.AddRange(Request.Headers["X-Test-Roles"].ToString().Split(',',
            StringSplitOptions.RemoveEmptyEntries).Select(r => new System.Security.Claims.Claim(ClaimTypes.Role, r)));
        if (Request.Headers.TryGetValue("X-Test-Hospital", out var h))
            claims.Add(new("hospital_id", h!));

        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "Test")));
    }
}
```

```csharp
[Theory]
[InlineData("ClaimsOfficer", "1", 1001, HttpStatusCode.OK)]        // City Care officer, City Care claim
[InlineData("ClaimsOfficer", "1", 1002, HttpStatusCode.NotFound)]  // City Care officer, Lifeline claim
[InlineData("Admin",         "",  1002, HttpStatusCode.OK)]
public async Task Officers_only_see_their_hospitals_claims(string role, string hospital, int claimId, HttpStatusCode expected)
{
    var req = new HttpRequestMessage(HttpMethod.Get, $"/api/claims/{claimId}");
    req.Headers.Add("X-Test-User", "u1");
    req.Headers.Add("X-Test-Roles", role);
    if (hospital != "") req.Headers.Add("X-Test-Hospital", hospital);

    var res = await _client.SendAsync(req);
    Assert.Equal(expected, res.StatusCode);
}

[Fact]
public async Task Viewer_cannot_approve()
{
    var req = new HttpRequestMessage(HttpMethod.Post, "/api/claims/1007/approve")
    { Content = JsonContent.Create(new { approvedAmount = 15000 }) };
    req.Headers.Add("X-Test-User", "viewer1");
    req.Headers.Add("X-Test-Roles", "Viewer");
    req.Headers.Add("X-Test-Hospital", "1");

    var res = await _client.SendAsync(req);
    Assert.Equal(HttpStatusCode.Forbidden, res.StatusCode);
}
```

Register `TestAuthHandler` only in the test host (`WebApplicationFactory.ConfigureTestServices`); never ship it.

**Other techniques**

- **Authorization matrix:** list every endpoint × role × ownership case and generate tests from it.
- **Endpoint inventory test:** enumerate `EndpointDataSource` and assert every endpoint has authorization metadata or an explicit `AllowAnonymous`.
- **Manual testing with two accounts** in ZAP or Burp against your local/staging app: replay user A's requests with user B's token.
- **Code review:** look for `FindAsync(id)` followed by return without a check, `IgnoreQueryFilters`, tenant IDs read from requests.

## 12. Logging Access Denials

Denials are a strong signal of probing (or a bug). Log them with who, what and when, but not the PHI.

```csharp
if (!result.Succeeded)
{
    logger.LogWarning("Access denied: user {UserId} role {Role} hospital {HospitalId} -> claim {ClaimId}",
        User.GetEmployeeId(), User.FindFirstValue(ClaimTypes.Role),
        User.FindFirstValue("hospital_id"), id);
    return NotFound();
}
```

- Alert on bursts (e.g. one user with 50 denials in 5 minutes, or sequential ID access).
- Keep an audit trail for successful access to sensitive records too (who viewed claim 1002).
- See "Logging, Monitoring & Incident Response".

**Checklist**

- [ ] Every endpoint has authorization; fallback policy requires authentication
- [ ] Every object access checks ownership/scope (resource-based or scoped query)
- [ ] Function-level policies on approve/admin endpoints
- [ ] Tenant from token, never from request
- [ ] Integration tests for cross-user and cross-role access
- [ ] Denials logged and monitored

## 13. Practice

1. **Spot the vulnerability.**
   ```csharp
   [HttpGet("{id}")]
   public async Task<IActionResult> Get(int id, [FromQuery] int hospitalId) =>
       Ok(await db.Claims.SingleAsync(c => c.ClaimId == id && c.HospitalId == hospitalId));
   ```
   *Answer:* The hospital scope comes from the query string, so the caller picks it. Take `hospital_id` from the validated token. Also `SingleAsync` throws (500) for not found.

2. **The list endpoint filters by hospital but the detail endpoint doesn't.** What's the risk and the systematic fix? *Answer:* IDOR on `GET /api/claims/{id}`. Use a global query filter so all queries are scoped, plus a resource check.

3. **A developer replaces integer IDs with GUIDs and closes the IDOR ticket.** Response? *Answer:* GUIDs reduce enumeration but aren't authorization; IDs leak. Add the ownership check and a test.

4. **The Angular app hides the Approve button for Viewers.** Is the API safe? *Answer:* Not unless the API enforces `CanApproveClaims`; anyone can call the endpoint directly with a Viewer token.

5. **Write the test case list** for `POST /api/claims/{id}/approve`. *Answer:* Viewer → 403; officer other hospital → 404/403; officer same hospital pending claim → 204; already-approved claim → 409; approver equals submitter → 403; anonymous → 401.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Broken access control is the most common serious web/API risk; scanners rarely find it, tests and reviews do.
- IDOR/BOLA: checking authentication but not ownership of the specific object.
- Horizontal = other users' data; vertical = higher-privilege functions.
- Use resource-based authorization (`IAuthorizationService.AuthorizeAsync(User, resource, policy)`) and scope queries (global query filters).
- Deny by default with a fallback policy; add function-level policies to approve/admin endpoints.
- Unguessable IDs and hidden UI are not access control.
- Tenant/hospital comes from the validated token, never from the request.
- Prove it with integration tests per role and ownership; log and alert on denials.

**Cheat sheet**

```text
Authenticate      AddJwtBearer (validate sig, iss, aud, exp)
Deny by default   SetFallbackPolicy(RequireAuthenticatedUser())
Function level    [Authorize(Policy = "CanApproveClaims")]  /  .RequireAuthorization("AdminOnly")
Object level      var r = await authz.AuthorizeAsync(User, claim, "CanViewClaim"); if (!r.Succeeded) return NotFound();
Query scope       b.Entity<Claim>().HasQueryFilter(c => me.IsAdmin || c.HospitalId == me.HospitalId);
Tenant            User.FindFirstValue("hospital_id")   (never headers/query/body)
State rules       only Pending can be approved; amount <= claimed; approver != submitter
Not controls      GUID IDs, hidden buttons, route guards, client-decoded JWT roles
Test              WebApplicationFactory + test auth handler; matrix of role x owner x endpoint
Log               denials with user, role, tenant, resource id (no PHI); alert on bursts
```

**Checklist**

- [ ] Explain authentication vs authorization and why access control breaks so often
- [ ] Demonstrate an IDOR on `GET /api/claims/{id}` in a local test
- [ ] Implement a resource-based handler for `CanViewClaim`
- [ ] Add a global query filter for hospital scope and know its caveats
- [ ] Configure a fallback policy and explicit `AllowAnonymous` endpoints
- [ ] Protect approve endpoints with function, object and state checks
- [ ] Explain why unguessable IDs and route guards aren't access control
- [ ] Write integration tests that call as different users and roles
- [ ] Log access denials without PHI and alert on patterns

**Interview questions (short answers)**

1. **What is broken access control?** The server fails to enforce what an authenticated (or anonymous) user may do, so users access data or functions beyond their permissions.
2. **What is IDOR?** Insecure Direct Object Reference: accessing an object by changing its identifier because the server doesn't check the caller's right to that object.
3. **IDOR vs BOLA?** Essentially the same; BOLA is the OWASP API Top 10 name.
4. **Horizontal vs vertical escalation?** Horizontal: same privilege, other users' data. Vertical: gaining higher-privilege functions.
5. **How do you do resource-based authorization in ASP.NET Core?** Load the resource, call `IAuthorizationService.AuthorizeAsync(User, resource, "Policy")` with a handler for that resource type.
6. **Why use global query filters?** They scope every query automatically so a forgotten `Where` can't leak other tenants' data.
7. **What is a fallback policy?** The policy applied to endpoints without any authorization metadata; set it to require authentication to deny by default.
8. **Are GUIDs a fix for IDOR?** No; they reduce enumeration but IDs leak. Always check authorization.
9. **Should an unauthorized object return 403 or 404?** 404 avoids revealing existence; 403 is clearer. Be consistent.
10. **Where should the tenant ID come from?** The validated token or server-side data, never client-controlled input.
11. **Is an Angular route guard security?** No, it's UX. The API must enforce authorization.
12. **What is BFLA?** Broken Function Level Authorization: calling functions (e.g. approve, admin) your role shouldn't have.
13. **How do you test for IDOR?** Integration tests (or manual replay) with two users/roles requesting each other's objects and asserting denial.
14. **Why log access denials?** They indicate probing or bugs; they support alerting and incident investigation.
15. **What business rules belong in access control for approvals?** Correct role, same hospital, pending state, amount limits and separation of duties (approver isn't submitter).
