# Security Principles

The design principles that sit underneath almost every specific defence: least privilege, defence in depth, secure by default, fail securely, complete mediation, zero trust, minimal attack surface, separation of duties, simplicity, open design and usability, each shown on the Claims platform.

## 1. Why Principles Matter

Specific vulnerabilities change (new frameworks, new attack classes), but the principles behind good defences have been stable since Saltzer and Schroeder described them in 1975. When you meet a situation no checklist covers, principles let you reason about it: "does this give anything more access than it needs?", "what happens if this check fails?".

| Principle | One-line rule |
| --- | --- |
| Least privilege | Give every user, process and key only the access it needs, for only as long as it needs it |
| Defence in depth | Use several independent layers so one failure is not a breach |
| Secure by default | The out-of-the-box configuration is the safe one |
| Fail securely | When something goes wrong, deny access rather than allow it |
| Complete mediation | Check authorization on every access, not just the first |
| Zero trust | Never trust based on network location; verify every request |
| Minimise attack surface | Fewer endpoints, features and open ports mean fewer ways in |
| Separation of duties | No single person or component can complete a sensitive action alone |
| Economy of mechanism | Keep security designs simple enough to verify |
| Open design | Security must not depend on attackers not knowing how it works |
| Psychological acceptability | Secure paths must be easy, or people will work around them |

## 2. Least Privilege

Every identity (user, service, database login, API token, cloud role, CI job) should have the **minimum permissions** needed for its task.

**Database accounts**

The Claims API does not need to create tables or drop the database at run time. Migrations run under a separate, more privileged identity in the deployment pipeline.

```sql
-- Run-time login for the API: data access only
CREATE USER ClaimsApiApp FOR LOGIN ClaimsApiApp;
ALTER ROLE db_datareader ADD MEMBER ClaimsApiApp;
GRANT INSERT, UPDATE ON dbo.Claims TO ClaimsApiApp;       -- only tables it writes
DENY  DELETE ON dbo.Claims TO ClaimsApiApp;                -- claims are never hard-deleted
-- NOT: ALTER ROLE db_owner ADD MEMBER ClaimsApiApp;
```

If an injection bug slips through, a `db_datareader` + narrow `GRANT` login limits what the attacker can do (no `DROP TABLE`, no `xp_cmdshell`).

**API scopes and roles**

```csharp
// Tokens for the reporting tool only get read scope
builder.Services.AddAuthorizationBuilder()
    .AddPolicy("claims:read",    p => p.RequireClaim("scope", "claims.read"))
    .AddPolicy("claims:approve", p => p.RequireRole("ClaimsOfficer", "Admin")
                                       .RequireClaim("scope", "claims.approve"));
```

**Cloud IAM**

- The API's managed identity gets **Key Vault Secrets User** on one vault, not **Contributor** on the subscription.
- The document storage identity can write to one container, not read every storage account.
- Developers have read access to production logs; write access is just-in-time and time-limited.

**Watch for privilege creep:** permissions granted "temporarily" and never removed. Review access periodically.

## 3. Defence in Depth

Assume any single control can fail. Stack independent controls so an attacker must beat several.

```mermaid
graph TB
    A["Edge: WAF, DDoS protection, TLS"] --> B["Gateway: rate limiting, request size limits"]
    B --> C["API: authentication (JWT validation)"]
    C --> D["API: authorization (role + hospital_id check)"]
    D --> E["Code: validation, parameterised queries, output encoding"]
    E --> F["Data: least-privilege DB login, encryption at rest"]
    F --> G["Monitoring: audit logs, alerts on unusual access"]
```

**Claims example:** stopping an officer from reading another hospital's claim:

1. The JWT must be valid (authentication).
2. The policy requires `ClaimsOfficer` or `Admin` (function-level authorization).
3. The query filters by `hospital_id` (object-level authorization).
4. EF Core global query filter adds the same predicate even if a developer forgets (backstop).
5. Access to claims is audited; an alert fires if one user reads hundreds of claims in minutes (detection).

```csharp
// Layer 4: global query filter as a backstop
modelBuilder.Entity<Claim>()
    .HasQueryFilter(c => _currentUser.IsAdmin || c.HospitalId == _currentUser.HospitalId);
```

Defence in depth is **not** an excuse for weak individual layers. Each layer should be correct on its own.

## 4. Secure by Default

The default configuration should be the safe one; insecure options require explicit, visible opt-in.

| Insecure default | Secure default |
| --- | --- |
| Endpoints are public unless someone adds `[Authorize]` | A **fallback policy** requires authentication everywhere; public endpoints opt out with `[AllowAnonymous]` |
| New users get the `Admin` role | New users get `Viewer` |
| Feature flags for debug endpoints default to on | Default off; on only in Development |
| Cookies without flags | `Secure`, `HttpOnly`, `SameSite=Lax` or stricter |

```csharp
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder()
        .RequireAuthenticatedUser()
        .Build());                      // every endpoint requires login unless [AllowAnonymous]

app.MapPost("/api/auth/login", Login).AllowAnonymous();   // explicit, reviewable exception
```

Frameworks already help: Razor and Angular encode output by default, EF Core LINQ parameterises by default, ASP.NET Core hides the developer exception page outside Development. Most security bugs are someone **turning a default off** (`Html.Raw`, `bypassSecurityTrustHtml`, `FromSqlRaw` with concatenation).

## 5. Fail Securely (Fail Closed)

When an error happens during a security decision, the result must be **deny**, and errors must not leak internals.

**Vulnerable: fails open**

```csharp
public async Task<bool> CanViewClaimAsync(ClaimsPrincipal user, int claimId)
{
    try
    {
        var claim = await _db.Claims.FindAsync(claimId);
        return claim!.HospitalId.ToString() == user.FindFirst("hospital_id")!.Value;
    }
    catch (Exception)
    {
        return true;     // "don't block users if something odd happens"  -> anyone gets in
    }
}
```

**Fixed: fails closed**

```csharp
public async Task<bool> CanViewClaimAsync(ClaimsPrincipal user, int claimId, CancellationToken ct)
{
    if (user.IsInRole("Admin")) return true;

    var hospitalClaim = user.FindFirst("hospital_id")?.Value;
    if (!int.TryParse(hospitalClaim, out var hospitalId)) return false;   // missing claim = deny

    var claimHospital = await _db.Claims
        .Where(c => c.ClaimId == claimId)
        .Select(c => (int?)c.HospitalId)
        .FirstOrDefaultAsync(ct);

    return claimHospital == hospitalId;   // not found or mismatch = deny
}
```

Also fail securely in **error responses**: return ProblemDetails with a `traceId`, not stack traces, SQL text or connection strings. And in **external dependencies**: if the token introspection service is down, reject requests rather than skipping validation.

## 6. Complete Mediation

Every access to every resource must be checked, every time. Do not rely on:

- the UI hiding a button,
- a check done on an earlier page or step,
- a cached "is admin" flag that does not update when roles change,
- the fact that IDs are hard to guess.

```csharp
// Vulnerable: the list endpoint filters, but the detail endpoint trusts the ID
app.MapGet("/api/claims/{id:int}", async (int id, ClaimsDb db) =>
    await db.Claims.FindAsync(id));                         // any logged-in user, any claim

// Fixed: authorize the specific object on every request
app.MapGet("/api/claims/{id:int}", async (int id, ClaimsDb db, ClaimsPrincipal user,
                                          IAuthorizationService authz, CancellationToken ct) =>
{
    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null) return Results.NotFound();
    var result = await authz.AuthorizeAsync(user, claim, "SameHospital");
    return result.Succeeded ? Results.Ok(ClaimDto.From(claim)) : Results.NotFound();   // 404 avoids confirming existence
});
```

Multi-step flows need it too: in a "submit, review, approve" workflow, `POST /approve` must re-check the role and the claim's current status; it cannot assume the caller came through the review page.

## 7. Zero Trust

"Never trust, always verify." Being inside the corporate network or the same Kubernetes cluster is not proof of identity.

| Old perimeter model | Zero trust |
| --- | --- |
| Internal services call each other without auth | Every service-to-service call is authenticated (mTLS, managed identity tokens) |
| VPN = trusted | Device health, user identity and context checked per request |
| One firewall at the edge | Segmentation; each service exposes only what it must |
| Long-lived shared credentials | Short-lived tokens, workload identities |

```csharp
// The internal reporting service calls the Claims API with its own token,
// and the API validates it like any other caller.
builder.Services.AddAuthentication().AddJwtBearer("Internal", o =>
{
    o.Authority = builder.Configuration["Auth:Authority"];
    o.Audience  = "claims-api";
});
```

Zero trust is an architecture direction (see NIST SP 800-207 for a reference model), not a product you buy.

## 8. Minimise Attack Surface

Every endpoint, parameter, open port, admin page, package and feature is something an attacker can probe. Remove what you do not need.

**Claims examples**

- Swagger/OpenAPI UI enabled only in Development, or behind authentication.
- Old `/api/v1/claims` retired once clients move to v2.
- The container image is built from a minimal base, without a shell or compilers where possible.
- The `Employees` table is not exposed through any endpoint because no feature needs it.
- Unused NuGet and npm packages removed (each is a supply chain risk).

```csharp
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();          // not mapped in production
}
```

## 9. Separation of Duties

No single person or component should be able to complete a sensitive action alone.

**Claims maker-checker rule:** the officer who submitted or edited a claim cannot approve it, and approvals over a threshold need a second approver.

```csharp
public async Task<IResult> ApproveAsync(int claimId, ClaimsPrincipal user, CancellationToken ct)
{
    var claim = await _db.Claims.FindAsync([claimId], ct);
    if (claim is null) return Results.NotFound();

    var userId = user.FindFirstValue(ClaimTypes.NameIdentifier);
    if (claim.CreatedBy == userId)
        return Results.Problem("You cannot approve a claim you created.", statusCode: 403);

    if (claim.Amount > 100_000 && !user.IsInRole("Admin"))
        return Results.Problem("Claims over 100000 need an Admin approver.", statusCode: 403);

    claim.Status = "Approved";
    claim.ApprovedBy = userId;
    await _db.SaveChangesAsync(ct);
    return Results.NoContent();
}
```

In engineering: the developer who writes code should not be the only reviewer; production deploys need an approved pull request; the person who can change audit settings should not be the person being audited.

## 10. Economy of Mechanism (Keep It Simple)

Complex security code has more bugs and is harder to review. Prefer:

- framework features (`[Authorize]`, policies, Data Protection API, Identity) over hand-written auth;
- one central authorization handler over `if` statements scattered across 40 controllers;
- well-known libraries for crypto, JWT and sanitisation over custom code.

```csharp
// Hard to verify: authorization logic duplicated with small differences everywhere
if (user.IsInRole("Admin") || (user.IsInRole("ClaimsOfficer") && claim.HospitalId == hid && claim.Status != "Settled")) ...

// Simple: one named policy, one handler, tested once
[Authorize(Policy = "CanApproveClaim")]
```

## 11. Open Design (No Security Through Obscurity)

A system should stay secure even if an attacker knows exactly how it works. Only **keys and secrets** should be secret (Kerckhoffs's principle).

| Obscurity (weak) | Open design (strong) |
| --- | --- |
| Hidden admin URL `/api/x7f3-admin` with no auth | `/api/admin` protected by the `Admin` policy |
| Custom "encryption" by XOR with a fixed string | AES-GCM via a standard library with a managed key |
| Sequential IDs replaced with GUIDs "so nobody can guess them" | GUIDs are fine, but **plus** an authorization check on every access |
| Removing the `Server` header as the main defence | Removing it is a small bonus; patching is the defence |

Obscurity can add a small amount of friction on top of real controls, but never replaces them.

## 12. Psychological Acceptability (Usability)

If the secure way is painful, people find an insecure way. Security controls should fit how people work.

- Password rules that force weird complexity lead to `Password1!` and sticky notes. Current NIST SP 800-63B guidance favours length, breached-password checks and no forced periodic rotation; check the current version.
- MFA with push or passkeys is easier than typing six-digit codes, so adoption is higher.
- Clear error messages ("This claim belongs to another hospital") reduce support tickets that end with "just give me Admin".
- For developers: provide a secure helper (`IClaimsQuery.ForCurrentUser()`) so the easy path is the safe one.

## 13. Principles Mapped to the Claims Platform

| Principle | Claims platform decision |
| --- | --- |
| Least privilege | API login is `db_datareader` + specific `GRANT`s; Viewer role is read-only |
| Defence in depth | JWT + policy + `hospital_id` filter + global query filter + audit alerts |
| Secure by default | Fallback policy requires authentication; new users are Viewers |
| Fail securely | Missing `hospital_id` claim = deny; generic ProblemDetails errors |
| Complete mediation | Every claim lookup is authorized, not just the list |
| Zero trust | Internal reporting service uses its own validated token |
| Minimise attack surface | No OpenAPI UI in production; v1 retired; no `Employees` endpoint |
| Separation of duties | Maker-checker on approvals; second approver over 100000 |
| Economy of mechanism | Named policies and one authorization handler |
| Open design | Security relies on keys and checks, not hidden URLs |
| Usability | Passkeys/MFA, clear access-denied messages, secure helper APIs |

## 14. Practice

1. **Which principle is violated?** The Claims API connects to SQL Server as `sa`.
   *Answer:* Least privilege (and defence in depth: an injection bug becomes full server compromise).
2. **Spot the problem.**
   ```csharp
   var isAllowed = _cache.Get<bool?>($"allowed:{userId}") ?? true;
   if (!isAllowed) return Forbid();
   ```
   *Answer:* Fails open: a cache miss (`null`) is treated as allowed. Use `?? false` or recompute the decision. Also a complete mediation concern if the cache is stale after role changes.
3. **Design question.** A product owner asks for a "support mode" query string `?support=1` that skips authorization so the help desk can see any claim. Which principles does this break and what would you suggest?
   *Answer:* Secure by default, complete mediation, open design (anyone who learns the flag gets in), least privilege. Suggest a `Support` role with read-only access, scoped and audited, possibly just-in-time.
4. **Separation of duties.** How would you stop an officer approving their own claim even if they call the API directly?
   *Answer:* Store `CreatedBy` server-side and check `CreatedBy != current user` in the approve handler (server-side, not in the UI).
5. **Defence in depth.** Name three independent layers that prevent SQL injection from leaking all patient records.
   *Answer:* Parameterised queries/EF Core LINQ; least-privilege DB login limited to needed tables; monitoring/alerting on unusual queries or volumes (plus WAF as an extra edge layer).

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Principles outlast specific vulnerabilities; use them to reason about new situations.
- Least privilege applies to users, services, DB logins, tokens, cloud roles and CI jobs.
- Defence in depth: several independent layers, each correct on its own.
- Secure by default: a fallback authorization policy; insecure options are explicit opt-ins.
- Fail closed: errors, nulls and missing claims mean deny; error responses hide internals.
- Complete mediation: authorize every object on every request, including later steps of a workflow.
- Zero trust: network location is not identity; authenticate service-to-service calls.
- Remove unused endpoints, features, packages and ports.
- Separation of duties: maker-checker for approvals; reviews for code.
- Simple, central, framework-based security code; no security through obscurity; make the secure path the easy path.

**Cheat sheet**

```csharp
// Secure by default
builder.Services.AddAuthorizationBuilder()
    .SetFallbackPolicy(new AuthorizationPolicyBuilder().RequireAuthenticatedUser().Build())
    .AddPolicy("CanApproveClaim", p => p.RequireRole("ClaimsOfficer", "Admin"));

// Fail closed
if (!int.TryParse(user.FindFirst("hospital_id")?.Value, out var hid)) return false;

// Complete mediation + defence in depth
modelBuilder.Entity<Claim>().HasQueryFilter(c => _user.IsAdmin || c.HospitalId == _user.HospitalId);
var ok = (await authz.AuthorizeAsync(user, claim, "SameHospital")).Succeeded;

// Separation of duties
if (claim.CreatedBy == userId) return Results.Forbid();

// Minimise attack surface
if (app.Environment.IsDevelopment()) app.MapOpenApi();

// Least privilege (SQL)
// ALTER ROLE db_datareader ADD MEMBER ClaimsApiApp; GRANT INSERT, UPDATE ON dbo.Claims TO ClaimsApiApp;
```

**Checklist**

- [ ] Name the 11 principles and give a one-line rule for each
- [ ] Configure a least-privilege SQL login for the API
- [ ] Draw the defence-in-depth layers for the Claims API
- [ ] Add a fallback authorization policy
- [ ] Rewrite a fail-open check to fail closed
- [ ] Explain complete mediation using list vs detail endpoints
- [ ] Explain zero trust vs the perimeter model
- [ ] Implement a maker-checker rule on claim approval
- [ ] Explain why obscurity is not a control

**Interview questions (short answers)**

1. **What is the principle of least privilege?** Give each identity only the permissions it needs for its task, for as long as it needs them.
2. **What is defence in depth?** Multiple independent security layers so the failure of one does not lead to compromise.
3. **What does "fail securely" mean?** On errors or missing information, deny access and do not reveal internal details.
4. **What is complete mediation?** Checking authorization on every access to every resource, not relying on earlier checks or the UI.
5. **What is zero trust?** An approach where no request is trusted based on network location; every request is authenticated and authorized.
6. **What is a fallback authorization policy in ASP.NET Core?** A policy applied to endpoints with no other authorization metadata; typically "require authenticated user" so new endpoints are secure by default.
7. **What is separation of duties?** Splitting sensitive actions so no single person or component can complete them alone, e.g. maker-checker approvals.
8. **Why is security through obscurity bad?** Secrets about design leak or are discovered; real security should rely only on keys and proper controls.
9. **What is attack surface reduction?** Removing unneeded endpoints, features, ports and dependencies so there are fewer ways to attack.
10. **What is economy of mechanism?** Keeping security designs small and simple so they can be reviewed and verified.
11. **What is psychological acceptability?** Making secure behaviour easy so users and developers don't bypass controls.
12. **How do you apply least privilege to a database?** Separate run-time and migration identities; grant only needed operations on needed tables; never `db_owner` or `sa` for the app.
13. **Give an example of privilege creep.** A developer granted production write access for one incident who still has it a year later.
