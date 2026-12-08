# Security Testing: SAST, DAST & Code Review

How to find security bugs in your own Claims platform before attackers do: static analysis (SAST), dynamic scanning (DAST), security unit and integration tests, fuzzing, secure code review, triaging findings and running a responsible disclosure process.

Test only systems you own or are explicitly authorised to test. Scanning someone else's application, even "just a baseline scan", can be illegal and will usually breach their terms of service.

## 1. Types of Security Testing

No single tool finds everything. Each technique looks at the application from a different angle, so mature teams layer them.

| Type | What it examines | When it runs | Finds well | Misses | Examples |
| --- | --- | --- | --- | --- | --- |
| **SAST** (static) | Source code / IL without running it | IDE, every PR | Injection sinks, weak crypto, hardcoded secrets, unsafe APIs | Runtime config, auth logic, business rules | Roslyn analyzers, CodeQL, Semgrep |
| **DAST** (dynamic) | The running app over HTTP, black box | Against staging / localhost | Missing headers, misconfiguration, reflected XSS, verbose errors, cookie flags | Code paths it cannot reach, logic flaws | ZAP, Burp Suite |
| **IAST** (interactive) | Agent inside the running app watches data flow during tests | During integration / QA tests | Confirmed injection with exact line numbers, fewer false positives | Untested code paths; needs an agent per runtime | Commercial agents (Contrast, Seeker, etc.) |
| **SCA** (software composition) | Your dependencies and their versions | Every build | Known CVEs in NuGet / npm packages, licence issues | Bugs in your own code | `dotnet list package --vulnerable`, `npm audit`, Dependabot |
| **Secret scanning** | Commits, history, files | Pre-commit, push, PR | API keys, connection strings, private keys | Secrets in places not scanned (wikis, chat) | GitHub secret scanning, gitleaks |
| **Penetration testing** | Whole system, by skilled humans | Before major releases, yearly | Chained issues, business logic, access control | Breadth (time-boxed) | Internal red team, external firm under contract |

**Rules of thumb**

- SAST and SCA are cheap and fast: run on every pull request.
- DAST needs a running environment: run nightly or per deployment to staging.
- Manual review and pen testing find the high-impact logic bugs (IDOR, broken workflows) that tools rarely understand.
- Write security tests for your own rules (who may approve a claim). No generic tool knows those rules.

## 2. SAST in .NET

### Roslyn analyzers (`Microsoft.CodeAnalysis.NetAnalyzers`)

The .NET SDK ships the NetAnalyzers package. Many security rules are off or set to "suggestion" by default; turn them up in the project file or `.editorconfig`.

```xml
<!-- ClaimsApi.csproj (or Directory.Build.props for the whole solution) -->
<PropertyGroup>
  <EnableNETAnalyzers>true</EnableNETAnalyzers>
  <AnalysisLevel>latest</AnalysisLevel>
  <AnalysisModeSecurity>All</AnalysisModeSecurity>   <!-- enable all security rules -->
  <TreatWarningsAsErrors>true</TreatWarningsAsErrors> <!-- or only for chosen rules -->
</PropertyGroup>
```

```text
# .editorconfig: raise specific rules to errors
[*.cs]
dotnet_diagnostic.CA2100.severity = error   # SQL built from strings: review for injection
dotnet_diagnostic.CA5350.severity = error   # weak crypto (TripleDES, SHA1)
dotnet_diagnostic.CA5351.severity = error   # broken crypto (MD5, DES)
dotnet_diagnostic.CA2300.severity = error   # BinaryFormatter (insecure deserializer)
dotnet_diagnostic.CA5359.severity = error   # certificate validation disabled
dotnet_diagnostic.CA5394.severity = warning # System.Random used for security
dotnet_diagnostic.CA3075.severity = error   # insecure XML DTD processing
```

Useful rule families (check the current Microsoft "Security rules" list, as rule IDs and defaults change):

| Rules | Area |
| --- | --- |
| CA2100, CA3001-CA3012 | SQL, command, path, LDAP, XSS injection (CA3xxx are taint-analysis rules, off by default) |
| CA2300-CA2330 | Insecure deserializers (`BinaryFormatter`, `NetDataContractSerializer`, `TypeNameHandling`) |
| CA5350, CA5351, CA5379, CA5385 | Weak algorithms, weak key derivation, small RSA keys |
| CA5359, CA5386, CA5398 | TLS and certificate validation mistakes |
| CA5394 | Insecure randomness |
| CA3075, CA3077 | XML external entities |

**SecurityCodeScan** is an older open-source Roslyn analyzer focused on security (SQL injection, XSS, CSRF, weak cookies). Its maintenance has slowed considerably; check the project's status before relying on it, and prefer NetAnalyzers plus CodeQL for new projects.

### CodeQL via GitHub code scanning

CodeQL builds a database of your code and runs queries that track data from **sources** (request parameters) to **sinks** (SQL commands, file paths, HTTP clients). It is free for public repos and part of GitHub Advanced Security (or its newer "Code Security" packaging; check GitHub's current plans) for private ones.

```yaml
# .github/workflows/codeql.yml (minimal)
name: codeql
on: [pull_request, push]
permissions:
  contents: read
  security-events: write          # needed to upload results
jobs:
  analyze:
    runs-on: ubuntu-latest
    strategy:
      matrix:
        language: [csharp, javascript-typescript]
    steps:
      - uses: actions/checkout@v4
      - uses: github/codeql-action/init@v3
        with:
          languages: ${{ matrix.language }}
          queries: security-extended    # more rules than the default suite
      - uses: github/codeql-action/autobuild@v3
      - uses: github/codeql-action/analyze@v3
```

Results appear as alerts on the PR and in the Security tab. Pin actions by SHA in real pipelines (see DevSecOps & CI/CD Security).

### Semgrep

Semgrep matches code patterns with rules that look like code. Good for quick, project-specific rules the big tools do not know about.

```yaml
# .semgrep/claims-rules.yml
rules:
  - id: claims-fromsqlraw-interpolation
    languages: [csharp]
    severity: ERROR
    message: "FromSqlRaw with an interpolated string: use FromSql / parameters"
    pattern: $DB.$SET.FromSqlRaw($"...")
  - id: claims-allow-anonymous-on-claims-controller
    languages: [csharp]
    severity: WARNING
    message: "[AllowAnonymous] in a claims controller: confirm this is intended"
    pattern: |
      [AllowAnonymous]
      $RET $METHOD(...) { ... }
```

```bash
semgrep scan --config auto --config .semgrep/ --error    # community rules + your rules
```

The exact rule syntax for attributes varies by language support; test each custom rule against a known-bad sample.

## 3. DAST with ZAP

ZAP (Zed Attack Proxy) is a free DAST tool now maintained under the Checkmarx-sponsored ZAP project (it was an OWASP project; check zaproxy.org for the current home and image names).

| Scan | What it does | Safe for shared staging? |
| --- | --- | --- |
| **Baseline** | Spiders the app and runs **passive** checks only (headers, cookies, info leaks) | Yes, it does not send attack payloads |
| **API scan** | Imports an OpenAPI definition and runs active checks against each operation | Only on an environment you own; it modifies data |
| **Full scan** | Spider + **active** scan with injection payloads | Only on a disposable environment with test data |

**Baseline scan against the local Claims API**

```bash
# Run the API locally first (https://localhost:7001 mapped to host)
docker run --rm -v "$(pwd):/zap/wrk:rw" -t ghcr.io/zaproxy/zaproxy:stable \
  zap-baseline.py -t https://host.docker.internal:7001/swagger/v1/swagger.json \
  -r zap-baseline.html -c zap-rules.conf -I
```

- `-r` writes an HTML report; `-J` writes JSON for CI.
- `-c zap-rules.conf` sets each rule to `IGNORE`, `WARN` or `FAIL`.
- `-I` stops warnings from failing the run (remove it to gate on failures).

**API scan using the OpenAPI document (staging, test data only)**

```bash
docker run --rm -v "$(pwd):/zap/wrk:rw" -t ghcr.io/zaproxy/zaproxy:stable \
  zap-api-scan.py -t https://claims-staging.example.test/swagger/v1/swagger.json \
  -f openapi -r zap-api.html \
  -z "-config replacer.full_list(0).description=auth \
      -config replacer.full_list(0).enabled=true \
      -config replacer.full_list(0).matchtype=REQ_HEADER \
      -config replacer.full_list(0).matchstr=Authorization \
      -config replacer.full_list(0).replacement='Bearer ${ZAP_TOKEN}'"
```

**Authenticated scans:** without a token ZAP only sees `401` responses. Options:

- Inject a header with the replacer rule above, using a short-lived token for a dedicated **test** user (`viewer.test`, `officer.test`). Never use a real person's account.
- Run one scan per role so you can compare what each role can reach.
- Use ZAP's authentication contexts or Automation Framework (`zap.yaml` plan) for login flows that need a browser.

Keep tokens in CI secrets, not in the command history or report.

**Burp Suite** is the commercial intercepting proxy most pen testers use. The Community edition is free and useful for developers: proxy the Angular portal through it, inspect requests, replay one with a different claim ID to check for IDOR, and edit JSON bodies to check for mass assignment. The Professional edition adds an automated scanner.

## 4. Writing Security Unit and Integration Tests

Your own authorization rules are the most important thing to test, because only you know them. Use `WebApplicationFactory` with a test authentication handler so each test can act as a specific role and hospital.

```csharp
// Test auth handler: builds a principal from headers set by the test
public class TestAuthHandler(IOptionsMonitor<AuthenticationSchemeOptions> o,
    ILoggerFactory l, UrlEncoder e) : AuthenticationHandler<AuthenticationSchemeOptions>(o, l, e)
{
    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Headers.TryGetValue("X-Test-Role", out var role))
            return Task.FromResult(AuthenticateResult.NoResult());

        var claims = new List<Claim> { new(ClaimTypes.NameIdentifier, "test-user"), new(ClaimTypes.Role, role!) };
        if (Request.Headers.TryGetValue("X-Test-Hospital", out var h)) claims.Add(new("hospital_id", h!));
        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, "Test"));
        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, "Test")));
    }
}

public class ClaimsApiFactory : WebApplicationFactory<Program>
{
    protected override void ConfigureWebHost(IWebHostBuilder builder) =>
        builder.ConfigureTestServices(s =>
            s.AddAuthentication(d => { d.DefaultAuthenticateScheme = "Test"; d.DefaultChallengeScheme = "Test"; })
             .AddScheme<AuthenticationSchemeOptions, TestAuthHandler>("Test", _ => { }));
}
```

`Claim` here is `System.Security.Claims.Claim`; alias your entity (`using ClaimEntity = ClaimsApi.Models.Claim;`) to avoid the name clash.

**Authorization per role (a matrix test)**

```csharp
public class AuthorizationMatrixTests(ClaimsApiFactory factory) : IClassFixture<ClaimsApiFactory>
{
    [Theory]
    [InlineData(null,            "GET",  "/api/claims",            401)]
    [InlineData("Viewer",        "GET",  "/api/claims",            200)]
    [InlineData("Viewer",        "POST", "/api/claims/1002/approve", 403)]
    [InlineData("ClaimsOfficer", "POST", "/api/claims/1002/approve", 200)]
    [InlineData("Admin",         "POST", "/api/claims/1002/approve", 200)]
    public async Task Endpoint_enforces_role(string? role, string method, string url, int expected)
    {
        var client = factory.CreateClient();
        var req = new HttpRequestMessage(new HttpMethod(method), url);
        if (role is not null) { req.Headers.Add("X-Test-Role", role); req.Headers.Add("X-Test-Hospital", "2"); }
        if (method == "POST") req.Content = JsonContent.Create(new { approvedAmount = 100000 });

        var res = await client.SendAsync(req);

        Assert.Equal(expected, (int)res.StatusCode);
    }
}
```

**IDOR: an officer cannot read another hospital's claim**

```csharp
[Fact]
public async Task Officer_cannot_read_claim_from_other_hospital()
{
    var client = factory.CreateClient();
    client.DefaultRequestHeaders.Add("X-Test-Role", "ClaimsOfficer");
    client.DefaultRequestHeaders.Add("X-Test-Hospital", "1");    // City Care

    var res = await client.GetAsync("/api/claims/1002");          // Lifeline claim

    Assert.True(res.StatusCode is HttpStatusCode.NotFound or HttpStatusCode.Forbidden);
}
```

**Mass assignment: client cannot set the status**

```csharp
// Helper used by the next tests
HttpClient AsRole(string role, string? hospital = null)
{
    var c = factory.CreateClient();
    c.DefaultRequestHeaders.Add("X-Test-Role", role);
    if (hospital is not null) c.DefaultRequestHeaders.Add("X-Test-Hospital", hospital);
    return c;
}

[Fact]
public async Task Create_ignores_status_from_client()
{
    var client = AsRole("ClaimsOfficer", hospital: "1");
    var res = await client.PostAsJsonAsync("/api/claims",
        new { policyId = 1, hospitalId = 1, amount = 5000, status = "Approved", approvedAmount = 5000 });

    var created = await res.Content.ReadFromJsonAsync<ClaimDto>();
    Assert.Equal("Pending", created!.Status);
}
```

**Injection attempts are rejected or harmless**

```csharp
[Theory]
[InlineData("' OR 1=1 --")]
[InlineData("<script>alert(1)</script>")]
public async Task Search_treats_input_as_data(string input)
{
    var client = AsRole("Viewer");
    var res = await client.GetAsync($"/api/claims?patientName={Uri.EscapeDataString(input)}");

    Assert.Equal(HttpStatusCode.OK, res.StatusCode);
    var items = await res.Content.ReadFromJsonAsync<List<ClaimDto>>();
    Assert.Empty(items!);                       // no "return everything" behaviour
}
```

**Security headers are present**

```csharp
[Fact]
public async Task Responses_include_security_headers()
{
    var res = await AsRole("Viewer").GetAsync("/api/claims");

    Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
    Assert.Contains("frame-ancestors 'none'", res.Headers.GetValues("Content-Security-Policy").Single());
    Assert.False(res.Headers.Contains("Server"));
}
```

These tests become regression tests: once an IDOR is fixed, the test stops it from coming back.

## 5. Fuzzing (Briefly)

Fuzzing sends large numbers of malformed or random inputs to find crashes, hangs and unhandled exceptions.

- **API fuzzing:** tools such as RESTler (Microsoft Research) or Schemathesis generate requests from your OpenAPI document and flag `500` responses or schema violations. Run them against a local or disposable environment only.
- **Parser fuzzing:** SharpFuzz brings coverage-guided fuzzing to .NET libraries; useful if you write a custom file parser (for example for uploaded claim documents).
- **Property-based tests** (FsCheck, CsCheck) are a lightweight middle ground inside your normal test suite.

A `500` from fuzzing is a finding: it usually means missing validation, and the stack trace may leak in non-production configurations.

## 6. Secure Code Review

Tools find patterns; reviewers find intent. Review every PR that touches authentication, authorization, data access, file handling, crypto, configuration or dependencies with security in mind.

**What to look for in a PR**

| Area | Questions |
| --- | --- |
| Authorization | Is there `[Authorize]` / a policy? Is the **object** checked against the user (hospital, owner), not just the role? |
| Input | Is input bound to a DTO with validation? Any entity bound directly? |
| Data access | Any string concatenation or `FromSqlRaw` / `ExecuteSqlRaw` with user input? |
| Output | Does the response return entities or DTOs? Any PHI that the caller doesn't need? |
| Front end | Any `innerHTML`, `dangerouslySetInnerHTML`, `bypassSecurityTrust*`? |
| Secrets | Keys, passwords, connection strings in code, config or tests? |
| Crypto | Custom crypto, MD5/SHA1 for passwords, `Random` for tokens, ECB mode? |
| Errors and logs | Stack traces returned? Tokens, passwords or PHI written to logs? |
| Files and URLs | User-controlled paths or URLs passed to file APIs or `HttpClient`? |
| Config | CORS, cookie flags, HTTPS, `AllowAnonymous`, debug features enabled in prod? |
| Dependencies | New package: maintained, needed, from the right publisher, licence OK? |

**Example review comments** (specific, explain the risk, suggest the fix)

```text
ClaimsController.cs L42
> var claim = await db.Claims.FindAsync(id);
Blocking: any authenticated officer can read any claim by changing the id (IDOR).
Please check claim.HospitalId against the user's hospital_id claim, or use the
"SameHospital" resource policy via IAuthorizationService. Return 404 when not allowed.

ReportsRepository.cs L88
> $"... WHERE p.Name LIKE '%{name}%'"
Blocking: string-built SQL with user input = SQL injection. Use FromSql($"...{name}...")
(parameterised) or LINQ with EF.Functions.Like.

AuthService.cs L120
> _logger.LogInformation("Login ok {Token}", token);
Blocking: access tokens in logs let anyone with log access impersonate users. Log the
user id and token jti only.

UploadController.cs L30
> var path = Path.Combine(_root, file.FileName);
Blocking: FileName is client-controlled ("../../appsettings.json"). Generate a server
name (Guid) and store the original name only as metadata.

package.json
> "left-pad-ultra": "^0.0.3"
Question: new dependency with one maintainer and 40 weekly downloads; can we do this
with the standard library instead?
```

Mark comments as **blocking** vs **suggestion** so authors know what must change before merge. Keep a team checklist (section 10) in the PR template.

## 7. Triaging Findings and False Positives

Tools produce noise. Triage turns a long list into a short, prioritised one.

1. **Confirm** the finding: is the source really user-controlled? Is the sink really reachable? Reproduce it with a test against your local environment if possible.
2. **Rate** it: severity (CVSS or a simple Critical/High/Medium/Low) adjusted for **context** (internet-facing? PHI involved? authentication required?).
3. **Decide:** fix, mitigate, accept the risk (with an owner and an expiry date), or mark as a false positive.
4. **Record** the decision where the tool will remember it, with a reason.

```csharp
// Suppress narrowly, with a justification, never for a whole project
[SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities",
    Justification = "Table name comes from a fixed enum switch, not user input. Reviewed 2026-11 by AppSec.")]
public Task<int> PurgeAsync(ArchiveTable table) { ... }
```

```text
# ZAP rules file (zap-rules.conf): rule id, action, name
10038  WARN  Content Security Policy (CSP) Header Not Set   # API returns JSON only; tracked in SEC-142
10096  IGNORE Timestamp Disclosure                          # false positive: claim dates are public fields
```

**Common false positives:** SQL injection flagged on parameterised `FromSql` interpolation (EF Core turns the interpolated string into parameters), "missing CSP" on pure JSON endpoints (still cheap to add), "timestamp disclosure" on date fields, and hardcoded-secret alerts on test fixtures (better to make fixtures obviously fake, e.g. `test-only-not-a-secret`).

Never suppress a finding just to make the build green. A suppression is a security decision and should be reviewed like code.

## 8. Bug Bounty and Responsible Disclosure

External researchers will find issues you missed. Make it easy and safe for them to report.

- **Vulnerability disclosure policy (VDP):** what is in scope, how to report, what researchers may and may not do (no data exfiltration, no denial of service, no social engineering), your safe-harbour statement, and response time targets.
- **Bug bounty:** a VDP that also pays rewards, often run through a platform. Start with a VDP; add bounties once you can handle the volume.
- **`security.txt`** (RFC 9116): a small file at `/.well-known/security.txt` telling researchers where to report.

```text
Contact: mailto:security@claims.example
Expires: 2027-12-31T23:59:59Z
Policy: https://claims.example/security/disclosure-policy
Preferred-Languages: en
Canonical: https://claims.example/.well-known/security.txt
```

```csharp
// Serve it from the Claims portal / API host
app.MapGet("/.well-known/security.txt", () => Results.Text(
    File.ReadAllText(Path.Combine(app.Environment.ContentRootPath, "security.txt")), "text/plain"))
   .AllowAnonymous();
```

`Contact` and `Expires` are required; update `Expires` before it lapses. Have an internal process for each report: acknowledge, triage, fix, credit the reporter, and tell them when it is resolved.

## 9. Practice

1. **Spot the gap.** A team runs only a ZAP baseline scan nightly and says the API is "tested for IDOR". Is that true?
   *Answer:* No. Baseline is passive; it does not know that officer A must not read hospital B's claims. IDOR needs authorization tests per role and object (section 4) and manual review.

2. **Triage this.** CodeQL flags `db.Claims.FromSql($"SELECT * FROM Claims WHERE PatientId = {id}")` as SQL injection. Real or false positive?
   *Answer:* `FromSql` with an interpolated string is parameterised by EF Core, so it is safe. Confirm it is `FromSql`/`FromSqlInterpolated`, not `FromSqlRaw` with `$"..."`, then dismiss with a reason.

3. **Write the test.** Write an integration test proving a `Viewer` gets `403` on `POST /api/claims/1007/approve`.
   *Answer:* Use the matrix test in section 4 with `("Viewer", "POST", "/api/claims/1007/approve", 403)`.

4. **Review comment.** A PR adds `app.UseCors(p => p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod())`. Write the comment.
   *Answer:* "Blocking: any website can call this API from a user's browser. Use a named policy with the portal origins from configuration (`https://portal.claims.example`). See CSRF & CORS."

5. **Choose the scan.** You want active injection checks against every API operation. Which ZAP scan, and where?
   *Answer:* `zap-api-scan.py` with the OpenAPI file, authenticated, against a disposable environment with test data you own; never production or shared systems.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Layer techniques: SAST and SCA on every PR, DAST against staging, security tests for your own rules, manual review and periodic pen tests.
- Turn on the .NET security analyzers (`AnalysisModeSecurity`) and treat key rules as errors.
- CodeQL and Semgrep track user input to dangerous sinks; Semgrep is good for project-specific rules.
- ZAP baseline is passive and safe; API and full scans send attacks and belong on disposable environments you own.
- Authenticate DAST scans with dedicated test users, one scan per role.
- Authorization (IDOR, function-level) is best tested with integration tests per role and object.
- Triage: confirm, rate in context, decide, record with justification; never suppress to make a build pass.
- Publish `security.txt` and a disclosure policy so researchers can report safely.
- Only test systems you own or are authorised to test.

**Cheat sheet**

```text
SAST   <AnalysisModeSecurity>All</AnalysisModeSecurity>; CodeQL (security-extended); semgrep scan --config auto
SCA    dotnet list package --vulnerable --include-transitive ; npm audit --audit-level=high
DAST   docker run ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t <url> -r report.html -c rules.conf
       zap-api-scan.py -t openapi.json -f openapi   (disposable env only, authenticated)
Tests  WebApplicationFactory + TestAuthHandler; matrix [role x endpoint x expected status]
       IDOR (other hospital -> 404/403), mass assignment (status ignored), injection (input = data), headers
Review authz on object, DTOs, no raw SQL, no innerHTML, no secrets, no tokens/PHI in logs, safe paths/URLs
Triage confirm -> rate (context) -> fix / mitigate / accept (owner+expiry) / false positive (reason)
Disclose /.well-known/security.txt: Contact + Expires (RFC 9116)
```

**Checklist**

- [ ] Security analyzers enabled with key rules as errors
- [ ] CodeQL (or equivalent) runs on every PR for C# and TypeScript
- [ ] Dependency scanning runs on every build
- [ ] ZAP baseline runs against staging; API scan runs on a disposable environment
- [ ] Integration tests cover every endpoint x role, plus IDOR and mass assignment cases
- [ ] PR template includes the secure review checklist
- [ ] Suppressions carry a justification and are reviewed
- [ ] `security.txt` and a disclosure policy are published and current

**Interview questions (short answers)**

1. **SAST vs DAST?** SAST analyses source code without running it; DAST tests the running app over HTTP as a black box.
2. **What is IAST?** An agent inside the running app observes data flow during tests, combining code-level detail with runtime confirmation.
3. **What is SCA?** Software composition analysis: finding known vulnerabilities and licence issues in third-party dependencies.
4. **Why can't scanners find most IDOR bugs?** They don't know your business rules about who may access which object.
5. **ZAP baseline vs full scan?** Baseline is passive (no attack payloads); full scan actively injects payloads and can change data.
6. **How do you run an authenticated DAST scan?** Supply a token for a dedicated test user (header replacer or auth context), one scan per role.
7. **How do you test authorization in ASP.NET Core?** `WebApplicationFactory` with a test auth handler and a role-by-endpoint matrix of expected status codes.
8. **What is a false positive and how do you handle it?** A finding that isn't exploitable; confirm, then suppress narrowly with a written justification.
9. **What is taint analysis?** Tracking untrusted data from sources to dangerous sinks to find injection paths.
10. **What is fuzzing?** Sending many malformed or random inputs to find crashes and unhandled errors.
11. **What do you look for first in a security code review?** Authorization on each object, input binding, raw SQL, output encoding, secrets and logging.
12. **What is `security.txt`?** A file at `/.well-known/security.txt` (RFC 9116) with the contact and policy for reporting vulnerabilities.
13. **VDP vs bug bounty?** A VDP defines how to report safely; a bounty adds payment for valid findings.
14. **Where do SAST and SCA fit in the pipeline?** On every PR, failing the build on high-severity findings.
