# Project Structure & Program.cs

What each generated file in ClaimsApi does, how the minimal hosting model in `Program.cs` works line by line, what `WebApplication.CreateBuilder` sets up for you, how environments and launch profiles work, Kestrel vs IIS, and the folder layout used for the rest of this section.

## 1. The Generated Files

After `dotnet new webapi -n ClaimsApi --use-controllers` (with the sample weather files deleted):

| File | Purpose |
| --- | --- |
| `ClaimsApi.csproj` | Project file: SDK, target framework, NuGet packages, build settings |
| `Program.cs` | Application entry point: registers services and builds the middleware pipeline |
| `appsettings.json` | Base configuration: logging levels, connection strings, custom settings |
| `appsettings.Development.json` | Overrides applied only in the Development environment |
| `Properties/launchSettings.json` | **Local development only**: launch profiles, URLs/ports, environment variables |
| `ClaimsApi.http` | Sample HTTP requests you can send from the editor |
| `Controllers/` | API controllers |
| `bin/`, `obj/` | Build output and intermediate files (git-ignored) |

### ClaimsApi.csproj

```xml
<Project Sdk="Microsoft.NET.Sdk.Web">

  <PropertyGroup>
    <TargetFramework>net10.0</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>

  <ItemGroup>
    <PackageReference Include="Microsoft.AspNetCore.OpenApi" Version="10.0.0" />
  </ItemGroup>

</Project>
```

| Element | Meaning |
| --- | --- |
| `Sdk="Microsoft.NET.Sdk.Web"` | Web SDK: references the ASP.NET Core shared framework, adds web-specific implicit usings and publish targets |
| `TargetFramework` | `net10.0`; multi-targeting uses `TargetFrameworks` (plural) |
| `Nullable` | Enables nullable reference type warnings (`string?` vs `string`) |
| `ImplicitUsings` | Auto-imports common namespaces (`System`, `System.Linq`, `Microsoft.AspNetCore.Builder`, `Microsoft.Extensions.DependencyInjection`, ...) via generated `global using`s |
| `Microsoft.AspNetCore.OpenApi` | Built-in OpenAPI document generation (.NET 9+) |

ASP.NET Core itself is **not** a NuGet package: it ships as a shared framework (`Microsoft.AspNetCore.App`) installed with the runtime. Packages you add later (EF Core, JWT bearer) appear as more `PackageReference`s:

```bash
dotnet add package Microsoft.EntityFrameworkCore.SqlServer
dotnet list package --outdated
```

Useful extra properties: `<TreatWarningsAsErrors>true</TreatWarningsAsErrors>`, `<GenerateDocumentationFile>true</GenerateDocumentationFile>` (XML comments into OpenAPI), `<InvariantGlobalization>true</InvariantGlobalization>` (smaller containers).

### appsettings.json

```json
{
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning"
    }
  },
  "AllowedHosts": "*",
  "ConnectionStrings": {
    "ClaimsDb": "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True"
  },
  "Claims": {
    "MaxPageSize": 100,
    "AutoApproveLimit": 10000
  }
}
```

- `Logging:LogLevel` sets minimum log levels per category (namespace prefix).
- `AllowedHosts` is used by host filtering; `*` allows any `Host` header.
- `ConnectionStrings` is read with `builder.Configuration.GetConnectionString("ClaimsDb")`.
- Your own sections (`Claims`) are bound to classes with the options pattern (see the **Configuration & Options** page).
- **No secrets in appsettings.json.** Use user-secrets in development and environment variables or Azure Key Vault in production.

`appsettings.Development.json` usually just turns logging up:

```json
{
  "Logging": { "LogLevel": { "Default": "Debug", "Microsoft.AspNetCore": "Information" } }
}
```

## 2. The Minimal Hosting Model

Since .NET 6, an ASP.NET Core app is one `Program.cs` using **top-level statements**. The old `Startup.cs` with `ConfigureServices` and `Configure` still works but is no longer generated.

```csharp
using ClaimsApi.Services;

// ---------- 1. Create the builder ----------
var builder = WebApplication.CreateBuilder(args);

// ---------- 2. Register services (DI container) ----------
builder.Services.AddControllers();
builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<IClaimService, ClaimService>();   // in-memory for now

// ---------- 3. Build the app ----------
var app = builder.Build();

// ---------- 4. Configure the middleware pipeline ----------
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
else
{
    app.UseExceptionHandler();
    app.UseHsts();
}

app.UseHttpsRedirection();
app.UseAuthorization();

// ---------- 5. Map endpoints ----------
app.MapControllers();

// ---------- 6. Run ----------
app.Run();
```

```mermaid
flowchart TD
    A["WebApplication.CreateBuilder(args)<br/>config, logging, DI, Kestrel"] --> B["builder.Services.Add...()<br/>register services"]
    B --> C["builder.Build()<br/>container locked, WebApplication created"]
    C --> D["app.Use...()<br/>middleware in order"]
    D --> E["app.Map...()<br/>endpoints"]
    E --> F["app.Run()<br/>start Kestrel, block until shutdown"]
```

| Step | Type | What it does |
| --- | --- | --- |
| `WebApplication.CreateBuilder(args)` | `WebApplicationBuilder` | Creates the host builder with defaults (next section) |
| `builder.Services` | `IServiceCollection` | Where you register services for dependency injection |
| `builder.Configuration` | `ConfigurationManager` | Read/add configuration before building |
| `builder.Logging` | `ILoggingBuilder` | Add/remove logging providers |
| `builder.WebHost` / `builder.Host` | Web host / generic host builders | Kestrel options, host-level settings |
| `builder.Build()` | `WebApplication` | Builds the DI container; after this, `builder.Services` is read-only |
| `app.Use...` | Middleware | Components every request passes through, **in the order added** |
| `app.Map...` | Endpoints | Route + handler (controllers, minimal APIs, health checks) |
| `app.Run()` | | Starts the server and blocks until shutdown (`RunAsync()` for async) |

**`WebApplication` is three things at once:** an `IApplicationBuilder` (middleware), an `IEndpointRouteBuilder` (endpoints), and an `IHost` (start/stop). It also exposes `app.Services`, `app.Configuration`, `app.Environment`, `app.Logger`, `app.Lifetime`.

**Order rules:** register services before `Build()`; add middleware after `Build()`. Middleware order matters (exception handling first, then HTTPS redirection, static files, routing, CORS, authentication, authorization, then endpoints). The full ordering is on the **Middleware & Request Pipeline** page.

**Note on `UseRouting`:** `WebApplication` adds routing and endpoint middleware automatically, so you rarely call `app.UseRouting()`/`app.UseEndpoints()` yourself. Call `UseRouting()` explicitly only when middleware must run before routing is decided.

**Resolving a service at startup** (e.g. seeding data):

```csharp
using (var scope = app.Services.CreateScope())
{
    var claims = scope.ServiceProvider.GetRequiredService<IClaimService>();
    app.Logger.LogInformation("Loaded {Count} claims", (await claims.GetAllAsync()).Count);
}
```

## 3. What the Builder Sets Up by Default

`WebApplication.CreateBuilder(args)` gives you a working host with these defaults:

**Configuration sources** (later sources override earlier ones):

| Order | Source |
| --- | --- |
| 1 | `appsettings.json` |
| 2 | `appsettings.{Environment}.json` |
| 3 | User secrets (only in Development) |
| 4 | Environment variables (`Claims__MaxPageSize=50`; `__` means `:`) |
| 5 | Command-line arguments (`--Claims:MaxPageSize=50`) |

JSON files are reloaded when they change (`reloadOnChange: true`).

**Logging providers:** Console, Debug, EventSource, and EventLog (on Windows). Levels come from the `Logging` section.

**Dependency injection:** the built-in container, pre-loaded with framework services (`ILogger<T>`, `IConfiguration`, `IWebHostEnvironment`, `IHostApplicationLifetime`, options, `IHttpClientFactory` once you call `AddHttpClient`, ...). Scope validation is on in Development, so injecting a scoped service into a singleton fails fast.

**Web server:** Kestrel, plus IIS integration when hosted behind IIS.

**Other defaults:** host filtering, forwarded-headers support when running behind IIS, developer exception page in Development (since .NET 6 it is added automatically, so you do not call `UseDeveloperExceptionPage()`), and a default shutdown timeout.

**Slimmer builders:**

| Builder | Use |
| --- | --- |
| `WebApplication.CreateBuilder(args)` | Normal apps (default) |
| `WebApplication.CreateSlimBuilder(args)` (.NET 8+) | Minimal features, smaller and faster to start, used by the Native AOT template |
| `WebApplication.CreateEmptyBuilder(options)` (.NET 8+) | Nothing registered; you add everything |

## 4. Environments

The environment name tells the app where it is running. Three names are built in:

| Environment | Typical behaviour in ClaimsApi |
| --- | --- |
| `Development` | Detailed errors, OpenAPI document and UI, debug logging, user secrets |
| `Staging` | Production-like settings, test database, maybe OpenAPI |
| `Production` | Generic errors (ProblemDetails, no stack traces), HSTS, real secrets from Key Vault |

**How it is set:** the `ASPNETCORE_ENVIRONMENT` variable (or `DOTNET_ENVIRONMENT`). **If not set, the environment is `Production`.** That is the safe default; `launchSettings.json` sets `Development` for local runs.

```bash
# PowerShell
$env:ASPNETCORE_ENVIRONMENT = "Staging"; dotnet run

# bash
ASPNETCORE_ENVIRONMENT=Staging dotnet run

# command line argument
dotnet run --environment Staging
```

**Checking it in code:**

```csharp
if (app.Environment.IsDevelopment()) { app.MapOpenApi(); }
if (app.Environment.IsStaging())     { /* ... */ }
if (app.Environment.IsProduction())  { app.UseHsts(); }
if (app.Environment.IsEnvironment("Testing")) { /* custom name, e.g. for integration tests */ }

app.Logger.LogInformation("Environment: {Env}", app.Environment.EnvironmentName);
```

Inside a class, inject `IWebHostEnvironment` (or `IHostEnvironment`):

```csharp
public class ClaimsController(IWebHostEnvironment env) : ControllerBase { /* env.IsDevelopment() */ }
```

**Environment-specific config:** `appsettings.Staging.json` and `appsettings.Production.json` load automatically when the environment matches. Environment names are case-insensitive on Windows but file names are case-sensitive on Linux, so keep the exact casing `Development`, `Staging`, `Production`.

## 5. Launch Profiles and Ports

`Properties/launchSettings.json` is read by `dotnet run`, Visual Studio and Rider. **It is not deployed** and has no effect in production.

```json
{
  "$schema": "https://json.schemastore.org/launchsettings.json",
  "profiles": {
    "http": {
      "commandName": "Project",
      "dotnetRunMessages": true,
      "launchBrowser": false,
      "applicationUrl": "http://localhost:5080",
      "environmentVariables": {
        "ASPNETCORE_ENVIRONMENT": "Development"
      }
    },
    "https": {
      "commandName": "Project",
      "dotnetRunMessages": true,
      "launchBrowser": false,
      "applicationUrl": "https://localhost:7080;http://localhost:5080",
      "environmentVariables": {
        "ASPNETCORE_ENVIRONMENT": "Development"
      }
    }
  }
}
```

| Key | Meaning |
| --- | --- |
| `commandName: "Project"` | Run with Kestrel directly (`"IISExpress"` profiles exist in older templates) |
| `applicationUrl` | URLs Kestrel listens on, `;`-separated |
| `launchBrowser` / `launchUrl` | Open a browser on start, e.g. `"launchUrl": "scalar"` |
| `environmentVariables` | Set `ASPNETCORE_ENVIRONMENT` and any others |

```bash
dotnet run                              # first profile ("http")
dotnet run --launch-profile https       # named profile
dotnet run --no-launch-profile          # ignore launchSettings.json entirely
```

**Setting URLs outside launchSettings (all environments)**

| Method | Example |
| --- | --- |
| Environment variable | `ASPNETCORE_URLS=http://+:8080` |
| Port-only variables (.NET 8+) | `ASPNETCORE_HTTP_PORTS=8080`, `ASPNETCORE_HTTPS_PORTS=8443` |
| Command line | `dotnet ClaimsApi.dll --urls "http://localhost:5080"` |
| appsettings.json | `"Kestrel": { "Endpoints": { "Http": { "Url": "http://localhost:5080" } } }` |
| Code | `app.Urls.Add("http://localhost:5080");` or `builder.WebHost.ConfigureKestrel(...)` |

With no configuration at all, Kestrel listens on `http://localhost:5000`. The official .NET container images (since .NET 8) set `ASPNETCORE_HTTP_PORTS=8080` and run as a non-root user.

## 6. Kestrel vs IIS

**Kestrel** is the cross-platform web server inside every ASP.NET Core app. It is fast and production-ready and can face the internet directly, but is often placed behind a reverse proxy.

```mermaid
flowchart LR
    C[Client] --> P["Reverse proxy<br/>IIS / Nginx / YARP / Azure Front Door"]
    P --> K["Kestrel<br/>ClaimsApi process"]
    C2[Client] -.direct.-> K
```

| Hosting option | How it works | When |
| --- | --- | --- |
| Kestrel alone | App listens directly on ports | Containers, Kubernetes behind an ingress, simple services |
| IIS **in-process** (default for IIS) | ASP.NET Core Module loads the app inside the IIS worker process (`w3wp.exe`); uses IIS HTTP server, not Kestrel | Windows servers; fastest IIS option |
| IIS **out-of-process** | IIS forwards requests to a separate Kestrel process | When in-process is not possible |
| Nginx / Apache + Kestrel | Proxy forwards to Kestrel; add `UseForwardedHeaders()` for real client IP and scheme | Linux VMs |
| Azure App Service | Managed hosting; Windows uses IIS + ANCM, Linux uses Kestrel in a container | PaaS |

**Why a reverse proxy?** TLS termination, load balancing, serving several apps on port 443, request filtering, and reusing existing infrastructure. The **ASP.NET Core Module (ANCM)** must be installed on IIS (the ".NET Hosting Bundle").

`HTTP.sys` is a Windows-only alternative server (Windows authentication, port sharing) used when IIS is not wanted.

## 7. Recommended ClaimsApi Folder Layout

```text
ClaimsApi/
├── Controllers/            ClaimsController, PoliciesController, HospitalsController
├── Endpoints/              minimal API versions: ClaimEndpoints.cs (MapClaimEndpoints)
├── Models/                 entities: Patient, Policy, Hospital, Claim, ClaimStatus
├── Dtos/                   ClaimDto, CreateClaimRequest, UpdateClaimRequest, ApproveClaimRequest
├── Services/               IClaimService, ClaimService (business rules)
├── Data/                   ClaimsDbContext, entity configurations, seed data
├── Middleware/             CorrelationIdMiddleware, global exception handler
├── Validators/             FluentValidation validators
├── Properties/
│   └── launchSettings.json
├── appsettings.json
├── appsettings.Development.json
├── ClaimsApi.http
└── Program.cs
```

| Folder | Rule |
| --- | --- |
| `Controllers/` / `Endpoints/` | Thin: bind input, call a service, map the result to an HTTP response. No SQL, no business rules |
| `Services/` | Business logic ("only a Pending claim can be approved"); no `HttpContext`, no `IActionResult` |
| `Models/` | Entities that mirror the database tables; never returned directly to clients |
| `Dtos/` | Request/response shapes (records); the public contract of the API |
| `Data/` | EF Core `DbContext` and mappings |

**Keeping Program.cs readable:** move registrations into extension methods as the app grows.

```csharp
// Services/ServiceCollectionExtensions.cs
namespace ClaimsApi.Services;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddClaimsServices(this IServiceCollection services)
    {
        services.AddSingleton<IClaimService, ClaimService>();
        return services;
    }
}

// Program.cs
builder.Services.AddClaimsServices();
```

**Bigger systems** split into projects (Clean Architecture): `ClaimsApi` (web), `Claims.Application` (services, DTOs), `Claims.Domain` (entities, rules), `Claims.Infrastructure` (EF Core), plus `ClaimsApi.Tests`. Start with folders; split when the codebase or team justifies it.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `Program.cs` = create builder, register services, `Build()`, add middleware, map endpoints, `Run()`.
- Services must be registered before `Build()`; middleware order after `Build()` is the request order.
- `CreateBuilder` sets up configuration (JSON files, user secrets, env vars, command line), logging, DI and Kestrel.
- Later configuration sources override earlier ones; environment variables use `__` for nesting.
- The environment comes from `ASPNETCORE_ENVIRONMENT` and defaults to **Production** when unset.
- `launchSettings.json` is for local development only and is never deployed.
- Kestrel is the built-in server; IIS in-process hosting runs the app inside `w3wp.exe` via the ASP.NET Core Module.
- Keep controllers thin, business rules in services, entities separate from DTOs.

**Cheat sheet**

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();
builder.Services.AddSingleton<IClaimService, ClaimService>();
string? cs = builder.Configuration.GetConnectionString("ClaimsDb");

var app = builder.Build();
if (app.Environment.IsDevelopment()) app.MapOpenApi();
else { app.UseExceptionHandler(); app.UseHsts(); }
app.UseHttpsRedirection();
app.UseAuthorization();
app.MapControllers();
app.Run();

// dotnet run --launch-profile https | dotnet run --environment Staging
// ASPNETCORE_ENVIRONMENT=Production   ASPNETCORE_URLS=http://+:8080   Claims__MaxPageSize=50
```

**Checklist**

- [ ] Explain every generated file and what `Microsoft.NET.Sdk.Web` adds
- [ ] Walk through `Program.cs` line by line
- [ ] List the default configuration sources in override order
- [ ] Switch environments with `ASPNETCORE_ENVIRONMENT` and `--environment`
- [ ] Use `app.Environment.IsDevelopment()` to enable OpenAPI only in dev
- [ ] Change ports via launch profile, `ASPNETCORE_URLS` and Kestrel config
- [ ] Explain Kestrel vs IIS in-process vs out-of-process
- [ ] Create the ClaimsApi folder layout and move registrations into an extension method

**Interview questions (short answers)**

1. **What is the minimal hosting model?** The .NET 6+ startup style where `Program.cs` uses `WebApplication.CreateBuilder`, registers services, builds the app and configures middleware without a `Startup` class.
2. **What does `WebApplication.CreateBuilder` configure?** Configuration sources, logging providers, the DI container, Kestrel/IIS integration and the environment.
3. **What happens at `builder.Build()`?** The service provider is built and the `WebApplication` is created; services can no longer be registered.
4. **What is the default configuration precedence?** appsettings.json < appsettings.{Env}.json < user secrets (Dev) < environment variables < command-line arguments.
5. **What is the default environment if `ASPNETCORE_ENVIRONMENT` is not set?** Production.
6. **Is `launchSettings.json` used in production?** No; it is only for local development tools.
7. **What is Kestrel?** ASP.NET Core's built-in, cross-platform HTTP server.
8. **IIS in-process vs out-of-process?** In-process runs the app inside the IIS worker process (faster); out-of-process forwards to a separate Kestrel process.
9. **Why use a reverse proxy in front of Kestrel?** TLS termination, load balancing, port sharing, security filtering and existing infrastructure.
10. **Does middleware order matter?** Yes; requests pass through middleware in registration order and responses in reverse.
11. **How do you override a nested setting with an environment variable?** Use double underscore: `ConnectionStrings__ClaimsDb=...`.
12. **What is `ImplicitUsings`?** A project setting that generates global using directives for common namespaces.
13. **Is ASP.NET Core a NuGet package?** No; it is the `Microsoft.AspNetCore.App` shared framework referenced by the Web SDK.
14. **What is `CreateSlimBuilder`?** A .NET 8+ builder with fewer default features, used for small, fast-starting and Native AOT apps.
