# Security Interview Questions & Practice

Rapid-fire concept questions across the whole section, fifteen "find the vulnerability" code reviews in C# and TypeScript, eight design and incident scenarios with model answers, and a final readiness checklist.

All examples use the Claims platform. Practise on your own code and local environments only.

## 1. Concept Questions

**Principles**

1. **What is the CIA triad?** Confidentiality, integrity and availability: the three properties security protects.
2. **What is least privilege?** Give each user, service and process only the permissions it needs, for only as long as it needs them.
3. **What is defence in depth?** Multiple independent layers of control, so one failure doesn't mean a breach.
4. **What does "secure by default" mean?** The default configuration is the safe one; insecure options must be chosen explicitly.
5. **Fail open vs fail closed?** On error, fail closed denies access; fail open allows it. Security checks should fail closed.
6. **What is attack surface?** All the points where an attacker can interact with or send data into the system.
7. **What is threat modelling?** Systematically identifying what can go wrong (e.g. with STRIDE on a data flow diagram) and deciding mitigations before building.
8. **What does STRIDE stand for?** Spoofing, Tampering, Repudiation, Information disclosure, Denial of service, Elevation of privilege.
9. **Vulnerability vs threat vs risk?** A weakness; something that could exploit it; the likelihood times impact of that happening.

**OWASP Top 10**

10. **What is the OWASP Top 10?** A periodically updated awareness list of the most critical web application security risks. The 2021 list is widely used; a 2025 edition was released, so check the current category names.
11. **What was #1 in the 2021 list?** Broken Access Control.
12. **What is the OWASP API Security Top 10 (2023) #1?** Broken Object Level Authorization (BOLA), i.e. IDOR in APIs.
13. **Is the Top 10 a complete standard?** No; it's awareness. Use OWASP ASVS for verification requirements.

**Injection**

14. **What causes injection?** Untrusted data interpreted as code or commands by an interpreter (SQL, shell, LDAP, NoSQL).
15. **Primary defence against SQL injection?** Parameterised queries (or an ORM that parameterises), plus least-privilege database accounts.
16. **Is EF Core's `FromSql($"...{id}")` safe?** Yes, interpolated values become parameters. `FromSqlRaw` with string concatenation is not.
17. **Can you parameterise a table or column name?** No; use an allow-list mapping of permitted identifiers.
18. **How do you avoid command injection?** Don't call a shell; use APIs, or pass arguments via `ProcessStartInfo.ArgumentList` with validated input.
19. **What is NoSQL injection?** Injecting query operators (e.g. `{"$ne": null}`) into document queries; validate types and build queries with typed APIs.

**XSS**

20. **What is XSS?** Attacker-controlled script running in your site's origin in a victim's browser.
21. **Stored vs reflected vs DOM-based XSS?** Stored is saved server-side and served to others; reflected bounces off a request; DOM-based happens entirely in client-side JavaScript.
22. **Main defence?** Context-aware output encoding (frameworks do this by default) and avoiding raw HTML sinks.
23. **Which APIs bypass Angular/React protection?** `bypassSecurityTrustHtml` and friends; `dangerouslySetInnerHTML`; direct `innerHTML`.
24. **Does CSP replace encoding?** No; it limits the damage when encoding fails.
25. **Why use `HttpOnly` cookies?** JavaScript cannot read them, so XSS cannot steal the session cookie directly.

**CSRF and CORS**

26. **What is CSRF?** A malicious site makes the victim's browser send an authenticated request (with cookies) to your site.
27. **Defences against CSRF?** `SameSite` cookies, anti-forgery tokens, checking `Origin`; bearer tokens in headers aren't sent automatically.
28. **What is CORS?** A browser mechanism letting a server relax the same-origin policy for specific origins.
29. **Is CORS a security control for your API?** It protects users' browsers, not your server; non-browser clients ignore it. Authorization is still required.
30. **What's wrong with `AllowAnyOrigin` plus credentials?** It's disallowed by the spec; reflecting any origin with credentials lets any site read user data.

**Access control**

31. **Authentication vs authorization?** Who you are vs what you may do.
32. **What is IDOR?** Accessing another user's object by changing an identifier, because the server doesn't check ownership.
33. **BOLA vs BFLA?** Object-level (which record) vs function-level (which operation, e.g. admin endpoints).
34. **How to fix IDOR in ASP.NET Core?** Resource-based authorization (`IAuthorizationService.AuthorizeAsync(user, resource, policy)`) and scoped queries.
35. **Why deny by default?** New endpoints are protected even if someone forgets an attribute (fallback policy).
36. **Do GUIDs fix IDOR?** No; they make guessing harder but don't replace authorization checks.

**SSRF**

37. **What is SSRF?** Tricking the server into making requests to destinations of the attacker's choice, often internal ones.
38. **Why is `169.254.169.254` notable?** It's the cloud instance metadata address, which can expose credentials.
39. **Best SSRF defence?** Avoid fetching user-supplied URLs; otherwise allow-list hosts, block private ranges after DNS resolution, disable redirects, restrict egress.

**Deserialization and mass assignment**

40. **Why is `BinaryFormatter` dangerous?** It can instantiate arbitrary types from input, leading to code execution; it's obsolete and removed in modern .NET.
41. **What about `TypeNameHandling` in Newtonsoft.Json?** Anything but `None` with untrusted input allows attacker-chosen types.
42. **What is mass assignment?** Binding client input to an object with fields the client shouldn't set (status, role, price).
43. **Fix?** Request DTOs with only allowed fields.

**File uploads**

44. **Why not trust `Content-Type` or the extension?** Both are client-controlled; check content (magic bytes) against an allow-list.
45. **Why generate your own file name?** Client names can contain path traversal (`../`) or overwrite files.
46. **Where should uploads be stored?** Outside the web root, in private storage, scanned, served via an authorised endpoint as attachments.

**Passwords**

47. **How should passwords be stored?** A slow, salted, adaptive hash: Argon2id, scrypt, bcrypt or PBKDF2 with high iterations.
48. **Why not SHA-256?** It's fast, so offline guessing is cheap.
49. **What is a salt?** A unique random value per password that defeats precomputed tables and identical-hash detection.
50. **What is a pepper?** A secret added to all hashes, stored separately (e.g. Key Vault).
51. **What does NIST SP 800-63B recommend?** Length over complexity rules, check against breached passwords, no forced periodic rotation without cause (check the current revision).

**Authentication and MFA**

52. **What is credential stuffing?** Trying username/password pairs leaked from other sites.
53. **Defences?** MFA, breached-password checks, rate limiting, lockout, bot detection.
54. **Why generic login errors?** "Invalid email or password" avoids revealing which accounts exist.
55. **Which MFA is strongest?** Phishing-resistant methods: FIDO2/WebAuthn keys and passkeys. SMS is weakest.
56. **What is session fixation?** Reusing a session ID set before login; issue a new session on authentication.

**JWT**

57. **What must you validate in a JWT?** Signature, allowed algorithm, issuer, audience, expiry (and not-before).
58. **What is the `alg: none` attack?** Accepting unsigned tokens because the header says no algorithm.
59. **Are JWT contents secret?** No; they are base64url-encoded and readable. Don't put sensitive data in them unless encrypted (JWE).
60. **How do you revoke JWTs?** Short lifetimes, refresh token revocation, and a deny-list by `jti` if needed.
61. **What is refresh token rotation?** Each refresh issues a new refresh token and invalidates the old; reuse of an old one signals theft.

**OAuth 2.0 and OIDC**

62. **OAuth 2.0 vs OIDC?** OAuth is delegated authorization (access tokens); OIDC adds authentication (ID tokens, user info).
63. **Which flow for SPAs?** Authorization code with PKCE (or a backend-for-frontend that keeps tokens server-side).
64. **What is PKCE?** A per-request secret (code verifier/challenge) that stops intercepted authorization codes being redeemed.
65. **Why is the implicit flow discouraged?** Tokens are returned in the URL fragment and exposed to leakage.
66. **ID token vs access token?** ID token is for the client about the user; access token is for the API.

**Authorization models**

67. **RBAC vs ABAC vs ReBAC?** Roles; attributes of user/resource/context; relationships between subjects and objects.
68. **Policy-based authorization in ASP.NET Core?** Named policies with requirements and handlers, applied with `[Authorize(Policy = ...)]`.

**Cryptography**

69. **Symmetric vs asymmetric encryption?** One shared key vs public/private key pair.
70. **Hashing vs encryption?** Hashing is one-way; encryption is reversible with a key.
71. **Which symmetric mode should you use?** An authenticated mode such as AES-GCM; never ECB.
72. **Why not `System.Random` for tokens?** It's predictable; use `RandomNumberGenerator`.
73. **What is an HMAC?** A keyed hash that proves integrity and authenticity with a shared secret.
74. **Rule one of crypto for developers?** Don't invent your own; use vetted libraries and platform APIs.

**TLS**

75. **What does TLS provide?** Confidentiality, integrity and server authentication in transit.
76. **What does HSTS do?** Tells browsers to use HTTPS only for the domain, preventing downgrade to HTTP.
77. **Minimum TLS version today?** TLS 1.2, prefer 1.3; disable older versions.

**Secrets**

78. **Where should secrets live?** A secrets manager (Key Vault), accessed with managed identity; user secrets locally.
79. **A secret was committed. What first?** Rotate it; then clean history and add push protection.
80. **Why managed identities?** No secret to store, leak or rotate manually.

**PII and PHI**

81. **What is PHI?** Health information linked to an individual (diagnoses, claims), regulated in many jurisdictions.
82. **Data minimisation?** Collect, return, log and keep only the data needed for the purpose.
83. **Masking vs tokenisation vs encryption?** Partially hide for display; replace with a reference; reversibly encode with a key.

**Secure coding**

84. **Why validate on the server even with client validation?** Clients can be bypassed entirely.
85. **Allow-list vs block-list?** Allow-lists accept known-good; block-lists miss variants. Prefer allow-lists.
86. **Why hide exception details in production?** Stack traces reveal internals; return ProblemDetails with a correlation ID.

**Supply chain**

87. **What is SCA?** Scanning dependencies for known vulnerabilities and licences.
88. **What is typosquatting?** Malicious packages named like popular ones.
89. **What is an SBOM?** A software bill of materials listing every component and version.
90. **Why lock files?** Reproducible builds with exact versions, so a compromised new version isn't pulled silently.

**Logging and monitoring**

91. **What should security logs contain?** Who, what, when, where, outcome, correlation ID; no secrets, tokens or PHI.
92. **Which events matter?** Login failures, access denials, privilege changes, token reuse, admin actions, data exports.
93. **Incident response phases?** Prepare, detect/analyse, contain, eradicate, recover, learn.

**Testing**

94. **SAST vs DAST?** Static code analysis vs testing the running application.
95. **Why can't scanners find most access control bugs?** They don't know your business rules; write authorization tests.
96. **ZAP baseline vs active scan?** Passive checks only vs injecting payloads; active only on systems you own.

**DevSecOps**

97. **Why OIDC from CI to the cloud?** Short-lived, scoped tokens instead of stored long-lived secrets.
98. **Why pin GitHub Actions by SHA?** Tags are mutable and can be repointed.
99. **What's dangerous about `pull_request_target`?** It runs with secrets and write access; running PR code there exposes them.

**Cloud**

100. **Shared responsibility model?** The provider secures the platform; you secure identities, data, configuration and code.
101. **Why private endpoints for databases?** Keep data stores unreachable from the internet.
102. **Why run containers as non-root?** Limits damage if the app is compromised.

## 2. Find the Vulnerability

Read each snippet, decide what's wrong, then compare.

### 1. Claim search (C#)

```csharp
[HttpGet("search")]
public IActionResult Search(string name) =>
    Ok(db.Claims.FromSqlRaw($"SELECT * FROM Claims c JOIN Patients p ON ... WHERE p.Name = '{name}'").ToList());
```

**What's wrong:** SQL injection. `FromSqlRaw` with an interpolated string concatenates input into SQL; `' OR 1=1 --` returns everything.

```csharp
public async Task<IActionResult> Search(string name, CancellationToken ct) =>
    Ok(await db.Claims.Where(c => c.Policy.Patient.Name == name)
        .Select(c => new ClaimDto(c.ClaimId, c.Amount, c.Status.ToString())).ToListAsync(ct));
```

### 2. Rendering a claim note (TypeScript, React)

```tsx
function ClaimNote({ note }: { note: string }) {
  return <div dangerouslySetInnerHTML={{ __html: note }} />;
}
```

**What's wrong:** stored XSS. A note of `<img src=x onerror=alert(1)>` runs script for every officer who views it.

```tsx
function ClaimNote({ note }: { note: string }) {
  return <div className="note">{note}</div>;          // React encodes text
}
// If rich text is required: DOMPurify.sanitize(note) with a strict allow-list, plus CSP.
```

### 3. Claim details (C#)

```csharp
[Authorize]
[HttpGet("{id:int}")]
public async Task<ClaimDto?> Get(int id) =>
    await db.Claims.Where(c => c.ClaimId == id).Select(c => ClaimDto.From(c)).FirstOrDefaultAsync();
```

**What's wrong:** IDOR. Any authenticated officer can read any hospital's claim by changing `id`.

```csharp
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> Get(int id, IAuthorizationService authz, CancellationToken ct)
{
    var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null || !(await authz.AuthorizeAsync(User, claim, "SameHospital")).Succeeded)
        return NotFound();
    return ClaimDto.From(claim);
}
```

### 4. Updating a profile (C#)

```csharp
[HttpPut("me")]
public async Task<IActionResult> UpdateMe(Employee input)
{
    input.EmployeeId = CurrentEmployeeId;
    db.Employees.Update(input);                 // includes Role, Salary, HospitalId
    await db.SaveChangesAsync();
    return NoContent();
}
```

**What's wrong:** mass assignment. A user can send `"role":"Admin"` or change their hospital.

```csharp
public record UpdateProfileRequest([MaxLength(100)] string DisplayName, [Phone] string? Phone);

[HttpPut("me")]
public async Task<IActionResult> UpdateMe(UpdateProfileRequest req, CancellationToken ct)
{
    var me = await db.Employees.SingleAsync(e => e.EmployeeId == CurrentEmployeeId, ct);
    me.DisplayName = req.DisplayName;
    me.Phone = req.Phone;
    await db.SaveChangesAsync(ct);
    return NoContent();
}
```

### 5. JWT setup (C#)

```csharp
o.TokenValidationParameters = new TokenValidationParameters
{
    ValidateIssuer = false,
    ValidateAudience = false,
    ValidateLifetime = false,
    SignatureValidator = (token, _) => new JsonWebToken(token)   // "just parse it"
};
```

**What's wrong:** no signature, issuer, audience or expiry validation. Anyone can mint a token with `role: Admin`.

```csharp
o.TokenValidationParameters = new TokenValidationParameters
{
    ValidateIssuer = true, ValidIssuer = cfg["Jwt:Issuer"],
    ValidateAudience = true, ValidAudience = "claims-api",
    ValidateLifetime = true, ClockSkew = TimeSpan.FromSeconds(30),
    ValidateIssuerSigningKey = true, IssuerSigningKey = signingKey,   // from Key Vault
    ValidAlgorithms = [SecurityAlgorithms.HmacSha256]
};
```

### 6. Calling the payments service (TypeScript, Node)

```ts
const PAYMENTS_API_KEY = "sk_live_51H8xQ2...";   // in source
export async function payClaim(id: number) {
  return fetch(`https://payments.example/claims/${id}`, { headers: { "x-api-key": PAYMENTS_API_KEY } });
}
```

**What's wrong:** hardcoded secret. It is in git history, builds and possibly the front-end bundle.

```ts
const apiKey = process.env.PAYMENTS_API_KEY;         // injected at runtime from Key Vault / secret store
if (!apiKey) throw new Error("PAYMENTS_API_KEY not configured");
export async function payClaim(id: number) {
  return fetch(`https://payments.example/claims/${encodeURIComponent(id)}`, { headers: { "x-api-key": apiKey } });
}
// Also: rotate the exposed key, enable push protection, and never call this from browser code.
```

### 7. CORS (C#)

```csharp
builder.Services.AddCors(o => o.AddDefaultPolicy(p =>
    p.SetIsOriginAllowed(_ => true).AllowCredentials().AllowAnyHeader().AllowAnyMethod()));
```

**What's wrong:** reflects any origin with credentials, so any website can make authenticated cross-origin calls and read patient data.

```csharp
builder.Services.AddCors(o => o.AddPolicy("Portal", p =>
    p.WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>()!)   // https://portal.claims.example
     .AllowCredentials()
     .WithHeaders("Content-Type", "Authorization", "X-Correlation-Id")
     .WithMethods("GET", "POST")));
app.UseCors("Portal");
```

### 8. Login redirect (C#)

```csharp
[HttpGet("/login/callback")]
public IActionResult Callback(string returnUrl) => Redirect(returnUrl);
```

**What's wrong:** open redirect. `?returnUrl=https://evil.example/fake-login` sends users to a phishing page from your trusted domain.

```csharp
public IActionResult Callback(string? returnUrl) =>
    Url.IsLocalUrl(returnUrl) ? LocalRedirect(returnUrl!) : LocalRedirect("/");
```

### 9. Document download (C#)

```csharp
[HttpGet("documents/{fileName}")]
public IActionResult Download(string fileName) =>
    PhysicalFile(Path.Combine(_uploadRoot, fileName), "application/octet-stream");
```

**What's wrong:** path traversal (`..%2F..%2Fappsettings.json`) and no authorization on the document.

```csharp
[HttpGet("claims/{claimId:int}/documents/{documentId:guid}")]
public async Task<IActionResult> Download(int claimId, Guid documentId, IAuthorizationService authz, CancellationToken ct)
{
    var doc = await db.ClaimDocuments.Include(d => d.Claim)
        .FirstOrDefaultAsync(d => d.Id == documentId && d.ClaimId == claimId, ct);
    if (doc is null || !(await authz.AuthorizeAsync(User, doc.Claim, "SameHospital")).Succeeded) return NotFound();

    var stream = await documents.GetBlobClient($"{claimId}/{documentId}{doc.Extension}").OpenReadAsync(cancellationToken: ct);
    return File(stream, doc.ContentType, fileDownloadName: doc.OriginalName);   // attachment
}
```

### 10. Password storage (C#)

```csharp
public string HashPassword(string password) =>
    Convert.ToHexString(MD5.HashData(Encoding.UTF8.GetBytes(password)));
```

**What's wrong:** MD5 is fast and unsalted; leaked hashes are cracked quickly and identical passwords share hashes.

```csharp
// ASP.NET Core Identity's hasher: PBKDF2 with salt and high iteration count, versioned format
private readonly PasswordHasher<Employee> _hasher = new();
public string HashPassword(Employee user, string password) => _hasher.HashPassword(user, password);
public bool Verify(Employee user, string hash, string password) =>
    _hasher.VerifyHashedPassword(user, hash, password) != PasswordVerificationResult.Failed;
// Or Argon2id via a vetted library; on success with SuccessRehashNeeded, rehash.
```

### 11. Admin endpoint (C#)

```csharp
[ApiController]
[Route("api/admin")]
public class AdminController(ClaimsDbContext db) : ControllerBase
{
    [HttpDelete("claims/{id:int}")]
    public async Task<IActionResult> Delete(int id) { await db.Claims.Where(c => c.ClaimId == id).ExecuteDeleteAsync(); return NoContent(); }
}
```

**What's wrong:** no authorization at all (missing function-level authorization). Anyone, even anonymous callers if no fallback policy exists, can delete claims.

```csharp
[ApiController]
[Route("api/admin")]
[Authorize(Roles = "Admin")]
public class AdminController(ClaimsDbContext db, AuditLog audit) : ControllerBase
{
    [HttpDelete("claims/{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken ct)
    {
        var n = await db.Claims.Where(c => c.ClaimId == id).ExecuteUpdateAsync(s => s.SetProperty(c => c.IsDeleted, true), ct);
        audit.ClaimDeleted(id, User.FindFirstValue(ClaimTypes.NameIdentifier)!);
        return n == 0 ? NotFound() : NoContent();
    }
}
// Plus: SetFallbackPolicy(RequireAuthenticatedUser) so forgotten attributes fail closed.
```

### 12. Request logging (TypeScript, Angular interceptor)

```ts
export const logInterceptor: HttpInterceptorFn = (req, next) => {
  console.log("Request", req.url, req.headers.get("Authorization"), JSON.stringify(req.body));
  return next(req);
};
```

**What's wrong:** logs bearer tokens and request bodies (PHI) to the console, where extensions, shared screens and log collectors can capture them.

```ts
export const logInterceptor: HttpInterceptorFn = (req, next) => {
  if (!environment.production) {
    console.debug("Request", req.method, req.urlWithParams.split("?")[0]);   // no headers, no body
  }
  return next(req);
};
```

### 13. Fetching a hospital logo (C#)

```csharp
[HttpGet("hospitals/logo")]
public async Task<IActionResult> Logo(string url, HttpClient http) =>
    File(await http.GetByteArrayAsync(url), "image/png");
```

**What's wrong:** SSRF. `url=http://169.254.169.254/...` or `http://localhost:5000/admin` makes the server fetch internal resources and return them.

```csharp
private static readonly HashSet<string> AllowedHosts = ["cdn.hospitalnetwork.example"];

public async Task<IActionResult> Logo(string url, IHttpClientFactory f, CancellationToken ct)
{
    if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps
        || !AllowedHosts.Contains(uri.Host)) return BadRequest();

    var http = f.CreateClient("logos");          // configured: no redirects, 5 s timeout, size cap
    using var res = await http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, ct);
    if (res.Content.Headers.ContentType?.MediaType != "image/png" || res.Content.Headers.ContentLength > 200_000)
        return BadRequest();
    return File(await res.Content.ReadAsByteArrayAsync(ct), "image/png");
}
// Better: store logos when hospitals are onboarded and serve them from your own storage.
```

### 14. Importing saved filters (C#)

```csharp
public SavedFilter Load(string json) =>
    JsonConvert.DeserializeObject<SavedFilter>(json,
        new JsonSerializerSettings { TypeNameHandling = TypeNameHandling.All })!;
```

**What's wrong:** insecure deserialization. `$type` in the JSON lets the attacker choose which .NET types are instantiated, which can lead to code execution via gadget types.

```csharp
public SavedFilter Load(string json) =>
    JsonSerializer.Deserialize<SavedFilter>(json, new JsonSerializerOptions
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    }) ?? throw new ValidationException("Invalid filter");
// System.Text.Json never instantiates types named in the payload. Validate the result too.
```

### 15. Login endpoint (C#)

```csharp
app.MapPost("/api/auth/login", async (LoginRequest r, AuthService auth) =>
{
    var user = await auth.FindAsync(r.Email);
    if (user is null) return Results.NotFound("No such user");
    if (!auth.Verify(user, r.Password)) return Results.BadRequest("Wrong password");
    return Results.Ok(auth.Issue(user));
}).AllowAnonymous();
```

**What's wrong:** no rate limit or lockout (credential stuffing and brute force), and different errors reveal which emails exist.

```csharp
builder.Services.AddRateLimiter(o => o.AddPolicy("login", ctx =>
    RateLimitPartition.GetSlidingWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "?",
        _ => new SlidingWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1), SegmentsPerWindow = 6 })));

app.MapPost("/api/auth/login", async (LoginRequest r, AuthService auth, CancellationToken ct) =>
{
    var result = await auth.PasswordSignInAsync(r.Email, r.Password, lockoutOnFailure: true, ct);
    return result.Succeeded
        ? Results.Ok(result.Tokens)
        : Results.Problem(statusCode: 401, title: "Invalid email or password");
})
.RequireRateLimiting("login")
.AllowAnonymous();
```

## 3. Scenario Questions

### 1. Design: hospital-scoped access

**Question:** Officers must see only their hospital's claims; auditors see all claims read-only; admins manage users. How do you design authorization?

**Model answer:** Authenticate with the identity provider and put `role` and `hospital_id` in the token. Define policies (`CanApprove`, `CanAudit`, `IsAdmin`) and a resource-based `SameHospital` handler. Apply a fallback policy requiring authentication. Filter list queries by `hospital_id` in the data layer (or with an EF Core global query filter fed by the current user), and check each object on detail, update, approve and document endpoints. Return 404 for out-of-scope objects, log denials, and cover the matrix with integration tests.

### 2. Incident: token in the logs

**Question:** You find that access and refresh tokens have been written to Application Insights for three weeks. What do you do?

**Model answer:** Treat it as an exposure. Stop the leak (hotfix the logging), revoke all refresh tokens issued in that window and force re-login, rotate signing keys if tokens could be long-lived. Restrict and audit who had access to those logs, purge the affected telemetry if possible, check for token use from unusual IPs. Add a test or analyzer rule that prevents logging `Authorization` headers, and do a blameless review.

### 3. Design: file uploads at scale

**Question:** Hospitals will upload up to 50 MB scanned documents. How do you design it securely?

**Model answer:** The API authorises the claim, then issues a short-lived, write-only user delegation SAS for a single blob path it generates. The browser uploads directly to a private "quarantine" container. A blob event triggers malware scanning and content-type verification; clean files move to the documents container and the database row is marked available. Downloads go through an authorised endpoint (or a read-only, minutes-long SAS) as attachments. Enforce size limits in the SAS flow and the processor, and alert on scan failures.

### 4. Incident: suspected credential stuffing

**Question:** Login failures jump from 200/hour to 40,000/hour from many IPs. What now?

**Model answer:** Confirm with logs (distribution of usernames and IPs, success rate). Turn on or tighten WAF rate limiting and bot protection at the edge, keep per-account temporary lockouts, and require MFA step-up for logins from new devices. Identify accounts that successfully logged in during the attack, force password resets and revoke their sessions. Check breached-password lists at login and password change. Communicate with affected users and review whether MFA should become mandatory.

### 5. Design: secrets for a new microservice

**Question:** A new notification service needs a database, an email provider API key and a signing certificate. How do you handle secrets?

**Model answer:** Database via managed identity with Entra authentication (no password). Email API key in Key Vault, read with the service's managed identity (`Key Vault Secrets User` on that vault only), cached and reloaded on rotation. Certificate stored in Key Vault, private key non-exportable if signing can be done via Key Vault. Local development uses user secrets or a dev vault. CI uses OIDC. Secret scanning with push protection on the repo, and alerts on unexpected Key Vault access.

### 6. Review: third-party SDK request

**Question:** A developer wants to add an analytics SDK to the Claims Portal. What do you check?

**Model answer:** What data it collects (it must not capture PHI from screens, URLs or form fields), where it sends data and under which agreement, publisher reputation and maintenance, its size and dependencies, whether it needs `unsafe-inline` or broad CSP changes, and whether it can be loaded with Subresource Integrity or self-hosted. Configure it to mask all inputs, exclude claim pages if needed, and document it in the privacy notice. If it cannot avoid PHI, don't use it.

### 7. Incident: vulnerable dependency announced

**Question:** A critical CVE is published for a JSON library used transitively by the API. What steps do you take?

**Model answer:** Use the SBOM or `dotnet list package --vulnerable --include-transitive` to find affected services and versions. Assess exploitability in your usage (is the vulnerable feature reachable with untrusted input?). Upgrade the direct dependency or pin the transitive one to a patched version, run the test suite, deploy through the pipeline. If no patch exists, apply mitigations (disable the feature, WAF rule) and monitor. Confirm deployments by checking running versions, then close with a note in the risk register.

### 8. Design: migrating a legacy API to the cloud

**Question:** You are moving the on-premises Claims API to Azure. What are your top security decisions?

**Model answer:** Identity first: Entra ID for users with MFA, managed identity for the app, PIM for admins, no stored keys. Network: Front Door with WAF, app reachable only via Front Door, private endpoints for SQL, Storage and Key Vault with public access disabled. Data: TLS 1.2+, encryption at rest, backups and soft delete, PHI minimised. Pipeline: OIDC deploys, scans and approval gates. Operations: diagnostic logs, Defender for Cloud recommendations, alerts, and an incident playbook. Update the threat model for the new trust boundaries.

## 4. Checklist

- [ ] I can explain the CIA triad, least privilege, defence in depth and fail closed with Claims examples
- [ ] I can run a STRIDE threat model on a data flow diagram
- [ ] I can name the OWASP Top 10 (2021) and API Top 10 (2023) categories and know a newer edition exists
- [ ] I can spot and fix SQL injection, XSS, IDOR, mass assignment, SSRF, path traversal and open redirect in code
- [ ] I can explain CSRF vs CORS and configure both correctly
- [ ] I can store passwords with Identity's hasher or Argon2id and explain why MD5/SHA-256 are wrong
- [ ] I can configure strict JWT validation and refresh token rotation with reuse detection
- [ ] I can explain OAuth 2.0 authorization code with PKCE and the difference between ID and access tokens
- [ ] I can implement policy-based and resource-based authorization in ASP.NET Core
- [ ] I can choose the right crypto primitive (hash, HMAC, AES-GCM, RSA/ECDSA) and RNG
- [ ] I can move secrets to Key Vault with managed identity and respond to a leaked secret
- [ ] I can minimise and redact PHI in responses and logs
- [ ] I can secure a file upload end to end
- [ ] I can set up SAST, SCA, container scanning and a ZAP baseline in CI
- [ ] I can secure a GitHub Actions workflow (permissions, OIDC, SHA pins, `pull_request_target`)
- [ ] I can describe a secure Azure deployment and a hardened container image
- [ ] I can write authorization integration tests per role
- [ ] I can talk through an incident: contain, preserve, eradicate, recover, notify, learn
