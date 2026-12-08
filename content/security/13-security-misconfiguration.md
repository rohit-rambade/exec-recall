# Security Misconfiguration

Most production incidents are not clever exploits but settings left at the wrong value: default passwords, stack traces in responses, an exposed Swagger UI, a public storage container. This page covers what counts as misconfiguration, common examples in an ASP.NET Core 10 app like the Claims API with their fixes, environment-specific configuration, secure baselines with infrastructure as code, and how to scan and review your own deployments.

## 1. What Counts as Misconfiguration

Security misconfiguration is any setting in the application, framework, server, container, cloud resource or network that is less secure than it should be. The code may be correct; the deployment around it is not.

| Layer | Typical misconfiguration |
| --- | --- |
| Application | Developer exception page in production, verbose errors, debug endpoints, permissive CORS, `appsettings.Development.json` deployed |
| Framework / runtime | Out-of-date .NET runtime or NuGet packages, insecure defaults not overridden |
| Web server / proxy | `Server` and `X-Powered-By` headers, directory browsing, TLS 1.0/1.1 enabled, missing security headers |
| Database | Default `sa` account, firewall open to `0.0.0.0/0`, app connecting as `db_owner` |
| Cloud | Public blob containers, storage account keys in config, over-privileged managed identities, open management ports |
| Containers | Running as root, secrets baked into images, unpinned base images |

It appears in both the OWASP Top 10 (as "Security Misconfiguration", A05 in the 2021 list; check the current edition for its position and name) and the OWASP API Security Top 10 (2023) as API8. See "OWASP Top 10 Overview" and, in the Web API section, "API Security Essentials".

**Why it is so common:** defaults favour ease of development, settings drift between environments, nobody owns the whole stack, and manual portal changes are not reviewed like code.

## 2. Default and Admin Credentials

**How it works:** products ship with known accounts (`admin/admin`, SQL Server `sa`, sample users in seed data). If nobody changes them, anyone who reads the documentation can log in.

**Vulnerable configuration**

```csharp
// Seed data that also runs in production
if (!await userManager.Users.AnyAsync())
{
    var admin = new AppUser { UserName = "admin@claims.example", Email = "admin@claims.example" };
    await userManager.CreateAsync(admin, "Admin@123");        // well-known password
    await userManager.AddToRoleAsync(admin, "Admin");
}
```

```text
Server=sql-claims;Database=TechNotesDb;User Id=sa;Password=P@ssw0rd;   <- sa + weak password in config
```

**Fixed**

```csharp
if (app.Environment.IsDevelopment())
{
    await DevSeeder.SeedTestUsersAsync(app.Services);    // test users only in Development
}
// Production: the first admin is created by an operator through a one-off,
// audited process with a generated password and MFA enrolment forced on first login.
```

```text
Server=sql-claims.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Managed Identity;
```

- Disable or rename built-in admin accounts; use managed identity or least-privilege SQL logins (`db_datareader`/`db_datawriter`, not `db_owner`).
- Never put real passwords in seed data or repositories (see "Secrets Management").

## 3. Error Handling: Developer Exception Page and Stack Traces

**How it works:** the developer exception page and raw exception messages reveal stack traces, file paths, SQL text, table names and library versions. That is a map of your internals.

**Vulnerable code**

```csharp
var app = builder.Build();
app.UseDeveloperExceptionPage();                 // runs in every environment

app.MapGet("/api/claims/{id:int}", async (int id, ClaimsDbContext db) =>
{
    try { return Results.Ok(await db.Claims.SingleAsync(c => c.ClaimId == id)); }
    catch (Exception ex) { return Results.Problem(ex.ToString()); }   // stack trace to the client
});
```

**Fixed code**

```csharp
builder.Services.AddProblemDetails(o =>
{
    o.CustomizeProblemDetails = ctx =>
    {
        ctx.ProblemDetails.Extensions["traceId"] = ctx.HttpContext.TraceIdentifier;
        // no exception message, no stack trace
    };
});

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();     // ASP.NET Core enables this by default in Development anyway
}
else
{
    app.UseExceptionHandler();           // uses ProblemDetails, returns a generic 500
    app.UseHsts();
}
app.UseStatusCodePages();
```

A production 500 response then looks like this, with the details only in the server logs correlated by `traceId`:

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

- Validation errors (400) can name the field that failed; they must not echo internal exception text.
- Do not set `ASPNETCORE_ENVIRONMENT=Development` on a server to "see the error". Read the logs instead.
- Database errors: never return `SqlException.Message`. It can contain object names and query fragments.

## 4. Swagger / OpenAPI UI Exposed in Production

**How it works:** the OpenAPI document lists every endpoint, parameter and model, including internal or admin routes. The UI also gives anyone a ready-made client.

**Vulnerable**

```csharp
builder.Services.AddOpenApi();
var app = builder.Build();
app.MapOpenApi();          // /openapi/v1.json, public in every environment
app.UseSwaggerUI(o => o.SwaggerEndpoint("/openapi/v1.json", "Claims API"));
```

**Fixed**

```csharp
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.UseSwaggerUI(o => o.SwaggerEndpoint("/openapi/v1.json", "Claims API"));
}
// If partners need the spec in production, require authentication:
// app.MapOpenApi().RequireAuthorization("ApiDocsReaders");
```

Hiding the document is not access control: every endpoint must still enforce authorization. But there is no reason to publish an attacker's map.

## 5. Debug and Diagnostic Endpoints

| Endpoint | Risk | Fix |
| --- | --- | --- |
| `/health` with detailed output | Reveals database names, dependency hosts, versions | Public liveness returns only `Healthy`/`Unhealthy`; detailed readiness on an internal port or behind auth |
| `/metrics` (Prometheus) | Request paths, counts, internal names | Bind to an internal port/network; scrape from inside the cluster |
| Elmah / error log viewers | Full exception details, request bodies, cookies | Remove in production or restrict to admins over a VPN |
| `/debug`, `/test`, `/api/admin/reset-db` | Anyone can trigger admin actions | Delete them; never guard with "nobody knows the URL" |
| `dotnet-dump`/diagnostic ports exposed | Memory dumps contain secrets and PII | Keep diagnostic ports closed; collect dumps through controlled ops tooling |

```csharp
// Public: minimal output
app.MapHealthChecks("/health/live", new HealthCheckOptions
{
    Predicate = _ => false                     // no dependency checks, no details
});

// Detailed readiness: only reachable from the internal management port
app.MapHealthChecks("/health/ready", new HealthCheckOptions
{
    Predicate = c => c.Tags.Contains("ready"),
    ResponseWriter = UIResponseWriter.WriteHealthCheckUIResponse   // detailed JSON
}).RequireHost("*:8081");                      // internal port, not exposed by the ingress
```

`RequireHost` with a port works only if Kestrel listens on that port and the ingress does not forward it. Check the network rule, not just the code.

## 6. Directory Browsing and Static Files

**Vulnerable**

```csharp
builder.Services.AddDirectoryBrowser();
app.UseDirectoryBrowser();      // lists every file under wwwroot
app.UseStaticFiles(new StaticFileOptions
{
    ServeUnknownFileTypes = true   // serves .bak, .config, .sql dumps that ended up in wwwroot
});
```

**Fixed:** do not enable directory browsing; leave `ServeUnknownFileTypes` false; keep uploaded documents outside `wwwroot` (see "File Upload Security"); make sure build outputs do not copy backups or `.env` files into the published folder.

## 7. Verbose Server Headers

Headers such as `Server: Kestrel` or `X-Powered-By: ASP.NET` give away the stack and help attackers match known vulnerabilities. Removing them is low effort; it is hardening, not a primary defence.

```csharp
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);
```

```xml
<!-- web.config when hosted behind IIS -->
<system.webServer>
  <security>
    <requestFiltering removeServerHeader="true" />
  </security>
  <httpProtocol>
    <customHeaders>
      <remove name="X-Powered-By" />
    </customHeaders>
  </httpProtocol>
</system.webServer>
```

Reverse proxies (nginx, YARP, Azure Front Door, Application Gateway) may add their own headers; check the final response, not the app's. Add the security headers covered in "Content Security Policy & Security Headers".

## 8. Permissive CORS

**Vulnerable**

```csharp
builder.Services.AddCors(o => o.AddDefaultPolicy(p => p
    .SetIsOriginAllowed(_ => true)    // reflects any Origin
    .AllowAnyHeader()
    .AllowAnyMethod()
    .AllowCredentials()));            // any website can call the API with the user's cookies
```

**Fixed:** a named policy with an explicit allow-list read from configuration, per environment:

```json
// appsettings.Production.json
{ "Cors": { "AllowedOrigins": [ "https://portal.claims.example" ] } }
```

```csharp
var origins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() ?? [];
builder.Services.AddCors(o => o.AddPolicy("ClaimsPortal", p => p
    .WithOrigins(origins)
    .WithMethods("GET", "POST")
    .WithHeaders("Authorization", "Content-Type")));
```

`http://localhost:5173` belongs in `appsettings.Development.json`, not production. Full details are in "Cross-Site Request Forgery (CSRF) & CORS".

## 9. Unpatched Frameworks and Components

- Run a supported .NET version and apply the monthly servicing updates (Patch Tuesday releases). Out-of-support runtimes get no security fixes.
- Rebuild container images regularly so the base image picks up OS patches; pin by digest and update deliberately.
- Check packages: `dotnet list package --vulnerable --include-transitive` and `npm audit` for the portals; automate with Dependabot or Renovate.

Details are in "Dependency & Supply Chain Security".

## 10. Cloud Storage, Keys and Database Firewalls

**Public blob containers**

```bash
# Vulnerable: container readable by anyone with the URL
az storage container create --name claim-documents --account-name stclaims --public-access blob

# Fixed: disable anonymous access at the account level, private container
az storage account update --name stclaims --resource-group rg-claims --allow-blob-public-access false
az storage container create --name claim-documents --account-name stclaims --public-access off --auth-mode login
```

Serve documents through the API after an authorization check, or issue short-lived, read-only, user-delegation SAS URLs for a single blob.

**Storage account keys:** an account key gives full control of the whole account. Prefer managed identity with RBAC roles (e.g. "Storage Blob Data Contributor" scoped to one container) and consider disabling shared-key access where your tooling supports it. Product names and options change; check the current Microsoft docs.

**Open database firewall rules**

| Rule | Problem | Better |
| --- | --- | --- |
| `0.0.0.0 - 255.255.255.255` | Database login exposed to the whole internet | Private endpoint, no public network access |
| "Allow Azure services" | Any tenant's Azure resource can reach the server (still needs credentials) | Private endpoint or VNet rules for your app only |
| Developer home IPs left in place | Forgotten exceptions accumulate | Time-limited rules, removed by automation |

## 11. Shipping `appsettings.Development.json` and Environment Configuration

**How it works:** `appsettings.Development.json` often contains local connection strings, permissive CORS, verbose logging (`"Microsoft": "Debug"`, `EnableSensitiveDataLogging`) and test keys. ASP.NET Core only loads it when the environment is `Development`, but if it is published and someone sets the environment wrong, or the file is served or copied into an image, it leaks.

**Fixed: exclude it from publish**

```xml
<!-- ClaimsApi.csproj -->
<ItemGroup>
  <Content Update="appsettings.Development.json" CopyToPublishDirectory="Never" />
</ItemGroup>
```

**Environment-specific configuration**

| Setting | Development | Production |
| --- | --- | --- |
| `ASPNETCORE_ENVIRONMENT` | `Development` | `Production` (the default when unset) |
| Exception handling | Developer exception page | `UseExceptionHandler` + ProblemDetails |
| OpenAPI UI | On | Off or authenticated |
| CORS origins | `http://localhost:5173` | `https://portal.claims.example` |
| EF Core `EnableSensitiveDataLogging` | Allowed locally | Never |
| Secrets | User secrets | Key Vault + managed identity |
| HSTS | Off | On |
| Logging level | `Debug` | `Information`/`Warning`, PII scrubbed |

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o =>
{
    o.UseSqlServer(builder.Configuration.GetConnectionString("Claims"));
    if (builder.Environment.IsDevelopment())
    {
        o.EnableSensitiveDataLogging();   // logs parameter values: patient names, amounts
    }
});
```

**Fail closed:** validate critical settings at startup so a missing value stops the app instead of silently using an insecure default.

```csharp
builder.Services.AddOptions<JwtOptions>()
    .BindConfiguration("Jwt")
    .ValidateDataAnnotations()
    .Validate(o => o.SigningKey.Length >= 32, "Jwt:SigningKey too short")
    .ValidateOnStart();
```

## 12. Infrastructure as Code and Secure Baselines

Settings changed by hand in a portal are invisible to code review and drift over time. Define infrastructure in Bicep or Terraform, review it in pull requests, and scan it in CI.

```bicep
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaims'
  location: location
  sku: { name: 'Standard_ZRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    publicNetworkAccess: 'Disabled'
  }
}
```

Resource API versions and property names change; check the current Bicep reference.

**A secure baseline** is the agreed minimum configuration for each resource type: TLS 1.2+, no public access by default, diagnostics enabled, managed identity, tags for ownership. Enforce it with:

- IaC scanners in CI (for example Checkov, tfsec/Trivy config scanning, PSRule for Azure).
- Cloud policy (Azure Policy, AWS Config, or equivalent) to deny or flag non-compliant resources.
- Benchmarks such as the CIS Benchmarks and the Microsoft cloud security benchmark (check the current versions).

```yaml
# .github/workflows/iac-scan.yml (excerpt)
- name: Scan IaC
  uses: bridgecrewio/checkov-action@v12   # pin to a commit SHA in real pipelines
  with:
    directory: infra/
    soft_fail: false
```

## 13. Scanning and Reviewing Your Own Deployment

Only scan applications and environments you own or are authorised to test.

**ZAP baseline scan** is a passive scan: it spiders the app and reports missing headers, cookie flags, information leaks and similar issues without attacking.

```bash
# Against your local app (on Docker Desktop use host.docker.internal to reach the host)
docker run --rm -t ghcr.io/zaproxy/zaproxy:stable zap-baseline.py \
  -t https://host.docker.internal:5001 -r zap-report.html
```

**Cloud posture tools:** Microsoft Defender for Cloud recommendations (and similar tools in other clouds) flag public storage, open firewall rules and missing encryption. Names, tiers and pricing change; check the current Microsoft docs.

**Quick manual checks against your own staging environment**

```bash
curl -sI https://staging-api.claims.example/api/claims | grep -iE "server|x-powered-by|strict-transport"
curl -s  https://staging-api.claims.example/openapi/v1.json -o /dev/null -w "%{http_code}\n"   # expect 404 or 401
curl -s  https://staging-api.claims.example/api/claims/abc                                     # expect ProblemDetails, no stack trace
```

**Integration test that guards configuration**

```csharp
public class ProductionConfigTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    private HttpClient CreateProdClient() =>
        factory.WithWebHostBuilder(b => b.UseEnvironment("Production")).CreateClient();

    [Fact]
    public async Task OpenApi_is_not_exposed_in_production()
    {
        var res = await CreateProdClient().GetAsync("/openapi/v1.json");
        Assert.Equal(HttpStatusCode.NotFound, res.StatusCode);
    }

    [Fact]
    public async Task Errors_do_not_leak_stack_traces()
    {
        var body = await CreateProdClient().GetStringAsync("/api/test/throw");   // test-only endpoint registered by the test host
        Assert.DoesNotContain("at ClaimsApi.", body);
        Assert.DoesNotContain("SqlException", body);
    }

    [Fact]
    public async Task No_server_header()
    {
        var res = await CreateProdClient().GetAsync("/health/live");
        Assert.False(res.Headers.Contains("Server"));
    }
}
```

`TestServer` does not run Kestrel, so the `Server` header test is a sanity check only; confirm with `curl` against a real deployment.

## 14. Configuration Review Checklist

| Area | Check |
| --- | --- |
| Environment | `ASPNETCORE_ENVIRONMENT` is `Production`; no Development files in the image |
| Errors | `UseExceptionHandler` + ProblemDetails; no stack traces or SQL in responses |
| Docs | OpenAPI/Swagger off or authenticated |
| Diagnostics | Health details, metrics and error viewers internal only |
| Headers | `Server`/`X-Powered-By` removed; HSTS and security headers present |
| CORS | Explicit origins, no reflected origins with credentials |
| TLS | TLS 1.2+ only, HTTPS only, valid certificates |
| Identity | No default accounts; least-privilege DB login or managed identity |
| Secrets | None in config files or images; Key Vault references |
| Storage | No anonymous blob access; no account keys in apps |
| Network | DB not public; management ports closed |
| Patching | Supported runtime, no known vulnerable packages, fresh base image |
| Drift | Infrastructure defined in code and policy-enforced |

## 15. Practice

1. **Spot the misconfiguration.**

```csharp
var app = builder.Build();
app.UseDeveloperExceptionPage();
app.MapOpenApi();
app.UseSwaggerUI();
app.UseCors(p => p.AllowAnyOrigin().AllowAnyHeader().AllowAnyMethod());
```

Answer: the developer exception page, OpenAPI document and Swagger UI run in every environment, and CORS allows any origin. Wrap the first three in `if (app.Environment.IsDevelopment())`, use `UseExceptionHandler()` + `AddProblemDetails()` otherwise, and use a named CORS policy with explicit origins.

2. **A tester finds `https://stclaims.blob.core.windows.net/claim-documents/1002-discharge.pdf` opens in a private browser window.** What is wrong and how do you fix it? Answer: the container allows anonymous read. Set `allowBlobPublicAccess: false` on the account, set the container to private, and serve documents through the API after an authorization check or via short-lived user-delegation SAS.

3. **Write a startup check** that refuses to start in Production if `Cors:AllowedOrigins` contains `localhost`. Answer sketch: `if (app.Environment.IsProduction() && origins.Any(o => o.Contains("localhost"))) throw new InvalidOperationException("localhost CORS origin in Production");`.

4. **Health endpoint review.** `/health` returns `{"sql":"Healthy","server":"sql-claims-prod.database.windows.net","version":"16.0.4135"}` publicly. Answer: it leaks infrastructure names and versions. Expose only a minimal liveness result publicly; move detailed readiness to an internal port or require authorization.

5. **Your pipeline sets the environment with `ASPNETCORE_ENVIRONMENT=$(env)`**, and one slot has an empty variable. What environment does the app run in, and is that safe? Answer: ASP.NET Core defaults to `Production` when unset, which is the safe default. The risk is the opposite case: a production slot mistakenly set to `Development`. Add a deployment check that rejects it.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Misconfiguration is any setting less secure than it should be, across app, framework, server, database, cloud and container layers.
- Developer-only features (exception page, OpenAPI UI, sensitive data logging, permissive CORS) must be gated by environment.
- Production errors return ProblemDetails with a trace ID; details go to logs only.
- Diagnostics (health details, metrics, error viewers) are internal or authenticated.
- No default credentials, no storage account keys in apps, no public blob containers, no database open to the internet.
- Keep runtimes, packages and base images patched.
- Define infrastructure as code, review it, scan it and enforce a secure baseline with policy.
- Run a ZAP baseline scan and configuration tests against your own environments regularly.

**Cheat sheet**

```csharp
builder.WebHost.ConfigureKestrel(o => o.AddServerHeader = false);
builder.Services.AddProblemDetails();

var app = builder.Build();
if (app.Environment.IsDevelopment())
{
    app.UseDeveloperExceptionPage();
    app.MapOpenApi();
    app.UseSwaggerUI(o => o.SwaggerEndpoint("/openapi/v1.json", "Claims API"));
}
else
{
    app.UseExceptionHandler();
    app.UseHsts();
}
app.UseHttpsRedirection();
app.UseCors("ClaimsPortal");                         // explicit origins from config
app.MapHealthChecks("/health/live", new() { Predicate = _ => false });
// csproj: <Content Update="appsettings.Development.json" CopyToPublishDirectory="Never" />
// Storage: allowBlobPublicAccess=false, managed identity, no account keys
// DB: private endpoint, least-privilege login, no 0.0.0.0/0 rule
```

**Checklist**

- [ ] Developer exception page, OpenAPI UI and sensitive data logging are Development-only
- [ ] Production errors return generic ProblemDetails with a trace ID
- [ ] Health details, metrics and error viewers are not publicly reachable
- [ ] `Server` and `X-Powered-By` headers removed; directory browsing off
- [ ] CORS uses explicit origins per environment
- [ ] No default or seeded admin accounts in production; least-privilege DB access
- [ ] Blob containers private; managed identity instead of account keys
- [ ] Database not exposed to the internet
- [ ] `appsettings.Development.json` excluded from publish; critical options validated on start
- [ ] IaC reviewed and scanned; ZAP baseline run against your own staging

**Interview questions (short answers)**

1. **What is security misconfiguration?** Any setting in the app, framework, server or cloud that is less secure than required, such as defaults, debug features or open access.
2. **Why is the developer exception page dangerous in production?** It shows stack traces, source paths, SQL and versions, giving attackers a map of internals.
3. **How do you return safe errors in ASP.NET Core?** `AddProblemDetails()` plus `UseExceptionHandler()` outside Development; return a generic message with a trace ID and log the details.
4. **Should Swagger UI be public in production?** Usually no. Enable it only in Development or behind authentication; endpoints must still enforce authorization regardless.
5. **How do you remove the Kestrel `Server` header?** `ConfigureKestrel(o => o.AddServerHeader = false)`; also check headers added by proxies.
6. **What is wrong with `SetIsOriginAllowed(_ => true)` plus `AllowCredentials()`?** Any website can make credentialed requests and read responses as the logged-in user.
7. **What is the default environment if `ASPNETCORE_ENVIRONMENT` is not set?** `Production`.
8. **Why avoid storage account keys?** They grant full control of the entire account and are long-lived; managed identity with scoped RBAC is safer.
9. **How do you protect detailed health checks?** Return minimal output publicly; serve detailed output on an internal port or require authorization.
10. **What is a secure baseline?** The agreed minimum configuration for each resource type, enforced by IaC review, scanners and cloud policy.
11. **What does a ZAP baseline scan do?** Passively crawls your app and reports issues like missing headers, insecure cookies and information leaks, without active attacks.
12. **How do you stop `appsettings.Development.json` shipping?** Set `CopyToPublishDirectory="Never"` for it in the project file and check the image contents.
13. **What does `ValidateOnStart` give you?** The app fails at startup if required security settings are missing or invalid, instead of running with insecure defaults.
14. **Why is configuration drift a security issue?** Manual changes bypass review and accumulate exceptions (open firewall rules, public access) that nobody remembers.
15. **Is hiding version headers enough?** No. It is hardening that slows reconnaissance; patching and correct configuration are the real defence.
