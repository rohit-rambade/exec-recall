# Configuration & the Options Pattern

How ASP.NET Core loads settings from several sources and merges them, how to read them with `IConfiguration`, how to bind them to strongly typed classes with the Options pattern (`IOptions`, `IOptionsSnapshot`, `IOptionsMonitor`), how to validate them at startup, and how to keep secrets out of source control.

## 1. Configuration Sources and Precedence

`WebApplication.CreateBuilder(args)` sets up these providers by default, in this order. **Later sources override earlier ones** for the same key.

| Order | Source | Typical use |
| --- | --- | --- |
| 1 | `appsettings.json` | Defaults shared by every environment (committed) |
| 2 | `appsettings.{Environment}.json` | Per-environment overrides, e.g. `appsettings.Development.json` (committed, no secrets) |
| 3 | User secrets | Developer secrets, **Development environment only** (stored outside the repo) |
| 4 | Environment variables | Containers, App Service, CI/CD; production secrets often arrive here |
| 5 | Command-line arguments | One-off overrides: `dotnet run --Claims:AutoApproveLimit=5000` |

```mermaid
flowchart LR
    A["appsettings.json"] --> B["appsettings.Production.json"] --> C["User secrets<br/>(Development only)"] --> D["Environment variables"] --> E["Command line"] --> F["IConfiguration<br/>(merged view)"]
```

The environment name comes from `ASPNETCORE_ENVIRONMENT` (or `DOTNET_ENVIRONMENT`). It defaults to `Production` when not set. `launchSettings.json` sets `Development` for local runs.

**Keys are hierarchical and case-insensitive.** Sections are joined with `:` in code. In environment variables, use `__` (double underscore) because `:` is not valid on every platform.

| JSON path | Configuration key | Environment variable |
| --- | --- | --- |
| `Claims` → `MaxClaimAmount` | `Claims:MaxClaimAmount` | `Claims__MaxClaimAmount` |
| `ConnectionStrings` → `ClaimsDb` | `ConnectionStrings:ClaimsDb` | `ConnectionStrings__ClaimsDb` |
| `Logging` → `LogLevel` → `Default` | `Logging:LogLevel:Default` | `Logging__LogLevel__Default` |
| Array item 0 of `Claims:AllowedCities` | `Claims:AllowedCities:0` | `Claims__AllowedCities__0` |

### 1.1 ClaimsApi's appsettings.json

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
    "MaxClaimAmount": 1000000,
    "AutoApproveLimit": 10000,
    "AllowedCities": [ "Pune", "Mumbai", "Delhi" ],
    "Notifications": {
      "Enabled": true,
      "SenderEmail": "claims@example.com"
    }
  }
}
```

```json
// appsettings.Development.json: only what differs
{
  "Logging": { "LogLevel": { "Default": "Debug" } },
  "Claims": { "AutoApproveLimit": 50000 }
}
```

In Development, `Claims:AutoApproveLimit` is `50000`; `Claims:MaxClaimAmount` still comes from the base file. Merging is per key, not per file.

### 1.2 Overriding in practice

```bash
# Environment variable (PowerShell)
$env:Claims__AutoApproveLimit = "20000"
dotnet run

# Environment variable (bash)
export Claims__AutoApproveLimit=20000

# Command line
dotnet run --Claims:AutoApproveLimit=20000
dotnet run --environment Staging
```

### 1.3 Adding your own sources

```csharp
builder.Configuration
    .AddJsonFile("claims-rules.json", optional: true, reloadOnChange: true)
    .AddEnvironmentVariables(prefix: "CLAIMSAPI_");     // CLAIMSAPI_Claims__MaxClaimAmount
```

Anything added after `CreateBuilder` has **higher** precedence than the defaults, so add custom files carefully (a JSON file added here would override environment variables). Other providers: in-memory collection (tests), Azure App Configuration, Azure Key Vault, INI/XML, custom `IConfigurationProvider`.

## 2. Reading with IConfiguration

`IConfiguration` is registered in DI and available as `builder.Configuration` (before `Build()`) and `app.Configuration`.

```csharp
var config = builder.Configuration;

// Indexer: always string? (null if missing)
string? sender = config["Claims:Notifications:SenderEmail"];

// GetValue<T>: converts, with optional default
decimal max    = config.GetValue<decimal>("Claims:MaxClaimAmount");
decimal limit  = config.GetValue("Claims:AutoApproveLimit", 10000m);   // default if missing
bool enabled   = config.GetValue<bool>("Claims:Notifications:Enabled");

// GetSection: a sub-tree
IConfigurationSection claims = config.GetSection("Claims");
string? max2 = claims["MaxClaimAmount"];
bool exists  = claims.Exists();
string[] cities = claims.GetSection("AllowedCities").Get<string[]>() ?? [];

// GetConnectionString: shortcut for ConnectionStrings:<name>
string? cs = config.GetConnectionString("ClaimsDb");

// Required value (throws if missing) - .NET 7+
IConfigurationSection required = config.GetRequiredSection("Claims");
```

Inject it anywhere:

```csharp
app.MapGet("/api/settings/limit", (IConfiguration config) =>
    new { autoApproveLimit = config.GetValue<decimal>("Claims:AutoApproveLimit") });
```

**Why not use `IConfiguration` everywhere?** Magic strings scattered across the code, no compile-time safety, no validation, and type conversion errors appear at runtime in the middle of a request. Use `IConfiguration` in `Program.cs` and infrastructure; use the Options pattern in services.

## 3. The Options Pattern

Bind a configuration section to a plain class, register it, and inject a typed wrapper.

### 3.1 The settings class

```csharp
// Services/ClaimsSettings.cs
using System.ComponentModel.DataAnnotations;

namespace ClaimsApi.Services;

public class ClaimsSettings
{
    public const string SectionName = "Claims";

    [Range(1, 10_000_000)]
    public decimal MaxClaimAmount { get; set; }

    [Range(0, 1_000_000)]
    public decimal AutoApproveLimit { get; set; }

    [MinLength(1)]
    public List<string> AllowedCities { get; set; } = [];

    public NotificationSettings Notifications { get; set; } = new();
}

public class NotificationSettings
{
    public bool Enabled { get; set; }

    [EmailAddress]
    public string SenderEmail { get; set; } = "";
}
```

Rules: public parameterless constructor, public read-write properties (or `init`), property names match JSON keys (case-insensitive). Nested objects and lists bind automatically.

### 3.2 Registering

```csharp
// Simple
builder.Services.Configure<ClaimsSettings>(builder.Configuration.GetSection(ClaimsSettings.SectionName));

// Preferred: OptionsBuilder API (allows validation, chaining)
builder.Services.AddOptions<ClaimsSettings>()
    .Bind(builder.Configuration.GetSection(ClaimsSettings.SectionName))
    .ValidateDataAnnotations()
    .ValidateOnStart();

// Shortcut for Bind + section name (.NET 6+ via Microsoft.Extensions.Options.ConfigurationExtensions)
builder.Services.AddOptions<ClaimsSettings>().BindConfiguration(ClaimsSettings.SectionName);
```

### 3.3 Consuming in ClaimService

```csharp
using Microsoft.Extensions.Options;

public sealed class ClaimService(ClaimsDbContext db, IOptions<ClaimsSettings> options) : IClaimService
{
    private readonly ClaimsSettings _settings = options.Value;

    public async Task<ServiceResult<ClaimDto>> CreateAsync(CreateClaimRequest req, CancellationToken ct = default)
    {
        if (req.Amount > _settings.MaxClaimAmount)
            return ServiceResult<ClaimDto>.Invalid($"Amount cannot exceed {_settings.MaxClaimAmount:N0}.");

        var claim = new Claim
        {
            PolicyId = req.PolicyId,
            HospitalId = req.HospitalId,
            ClaimDate = req.ClaimDate,
            Amount = req.Amount,
            // Small claims are approved immediately
            Status = req.Amount <= _settings.AutoApproveLimit ? ClaimStatus.Approved : ClaimStatus.Pending,
            ApprovedAmount = req.Amount <= _settings.AutoApproveLimit ? req.Amount : null
        };
        // ... save and return
    }
}
```

Binding without DI (useful in `Program.cs`):

```csharp
var claimsSettings = builder.Configuration.GetSection("Claims").Get<ClaimsSettings>()!;
```

## 4. IOptions vs IOptionsSnapshot vs IOptionsMonitor

| | `IOptions<T>` | `IOptionsSnapshot<T>` | `IOptionsMonitor<T>` |
| --- | --- | --- | --- |
| Registered as | Singleton | Scoped | Singleton |
| Value computed | Once, first access | Once **per request** | On each change; `CurrentValue` always latest |
| Picks up `reloadOnChange` edits | No | Yes (next request) | Yes (immediately) |
| Named options | No (default name only) | Yes, `Get(name)` | Yes, `Get(name)` |
| Change notifications | No | No | Yes, `OnChange(...)` |
| Inject into singletons | Yes | **No** (scoped, captive dependency) | Yes |
| Use when | Settings fixed for app lifetime (most cases) | Per-request consistency + reload in scoped services | Singletons/background services that need live values |

```csharp
// IOptionsSnapshot: scoped consumer, reloaded value per request
public class ClaimLimitsController(IOptionsSnapshot<ClaimsSettings> snapshot) : ControllerBase
{
    [HttpGet("api/settings/claims")]
    public ClaimsSettings Get() => snapshot.Value;
}

// IOptionsMonitor: singleton consumer, live value + change callback
public class AutoApprovePolicy : IDisposable
{
    private readonly IOptionsMonitor<ClaimsSettings> _monitor;
    private readonly IDisposable? _subscription;

    public AutoApprovePolicy(IOptionsMonitor<ClaimsSettings> monitor, ILogger<AutoApprovePolicy> log)
    {
        _monitor = monitor;
        _subscription = monitor.OnChange(s => log.LogInformation("AutoApproveLimit changed to {Limit}", s.AutoApproveLimit));
    }

    public bool CanAutoApprove(decimal amount) => amount <= _monitor.CurrentValue.AutoApproveLimit;

    public void Dispose() => _subscription?.Dispose();
}
```

JSON files are added with `reloadOnChange: true` by default, so editing `appsettings.json` while the app runs updates snapshot/monitor values. Environment variables and command-line arguments do not change at runtime.

## 5. Validation

Bad configuration should stop the app at startup, not fail the first customer request.

### 5.1 Data annotations

```csharp
builder.Services.AddOptions<ClaimsSettings>()
    .BindConfiguration(ClaimsSettings.SectionName)
    .ValidateDataAnnotations()      // [Range], [Required], [EmailAddress]...
    .ValidateOnStart();             // run at startup instead of first .Value access
```

Without `ValidateOnStart()`, validation runs lazily on first access to `.Value`, which may be minutes later inside a request. Note that `ValidateDataAnnotations` validates only the top-level object's properties; nested objects need `[ValidateObjectMembers]` (with the source generator below) or their own validation.

```text
Microsoft.Extensions.Options.OptionsValidationException:
DataAnnotation validation failed for 'ClaimsSettings' members: 'MaxClaimAmount' with the error:
'The field MaxClaimAmount must be between 1 and 10000000.'
```

### 5.2 Custom rules with Validate

```csharp
builder.Services.AddOptions<ClaimsSettings>()
    .BindConfiguration(ClaimsSettings.SectionName)
    .ValidateDataAnnotations()
    .Validate(s => s.AutoApproveLimit <= s.MaxClaimAmount,
              "Claims:AutoApproveLimit must not exceed Claims:MaxClaimAmount.")
    .ValidateOnStart();
```

### 5.3 IValidateOptions&lt;T&gt; for complex rules

```csharp
public class ClaimsSettingsValidator : IValidateOptions<ClaimsSettings>
{
    public ValidateOptionsResult Validate(string? name, ClaimsSettings s)
    {
        List<string> errors = [];
        if (s.AutoApproveLimit > s.MaxClaimAmount) errors.Add("AutoApproveLimit > MaxClaimAmount.");
        if (s.Notifications.Enabled && string.IsNullOrWhiteSpace(s.Notifications.SenderEmail))
            errors.Add("SenderEmail is required when notifications are enabled.");
        return errors.Count == 0 ? ValidateOptionsResult.Success : ValidateOptionsResult.Fail(errors);
    }
}

builder.Services.AddSingleton<IValidateOptions<ClaimsSettings>, ClaimsSettingsValidator>();
```

**Source-generated validation (.NET 8+):** mark a `partial class` with `[OptionsValidator]` implementing `IValidateOptions<T>`, and the compiler generates reflection-free (AOT-friendly) validation from the data annotations.

## 6. Named Options

Use the same settings class for several configurations, distinguished by name.

```json
{
  "Insurers": {
    "Primary":   { "BaseUrl": "https://api.primary-insurer.example", "TimeoutSeconds": 10 },
    "Secondary": { "BaseUrl": "https://api.backup-insurer.example",  "TimeoutSeconds": 30 }
  }
}
```

```csharp
public class InsurerSettings
{
    public string BaseUrl { get; set; } = "";
    public int TimeoutSeconds { get; set; } = 10;
}

builder.Services.Configure<InsurerSettings>("Primary",   builder.Configuration.GetSection("Insurers:Primary"));
builder.Services.Configure<InsurerSettings>("Secondary", builder.Configuration.GetSection("Insurers:Secondary"));

public class InsurerGateway(IOptionsMonitor<InsurerSettings> options)
{
    public InsurerSettings Primary   => options.Get("Primary");
    public InsurerSettings Secondary => options.Get("Secondary");
}
```

`IOptions<T>` only supports the default (unnamed) instance; use `IOptionsSnapshot<T>` or `IOptionsMonitor<T>` with `.Get(name)`.

**PostConfigure** runs after all `Configure` calls, handy for computed defaults:

```csharp
builder.Services.PostConfigure<ClaimsSettings>(s => s.AllowedCities = s.AllowedCities.Distinct().ToList());
```

## 7. Secrets Management

**Never commit secrets** (passwords, API keys, JWT signing keys, SQL logins) to `appsettings*.json`. Git history keeps them forever, even after you delete the line.

### 7.1 User secrets (development)

Stored in a JSON file in your user profile, outside the project folder:

- Windows: `%APPDATA%\Microsoft\UserSecrets\<UserSecretsId>\secrets.json`
- Linux/macOS: `~/.microsoft/usersecrets/<UserSecretsId>/secrets.json`

```bash
cd ClaimsApi
dotnet user-secrets init                     # adds <UserSecretsId> to the .csproj
dotnet user-secrets set "ConnectionStrings:ClaimsDb" "Server=localhost;Database=TechNotesDb;User ID=claims_dev;Password=<dev-password>;TrustServerCertificate=True"
dotnet user-secrets set "Jwt:SigningKey" "<a-long-random-dev-key>"
dotnet user-secrets list
dotnet user-secrets remove "Jwt:SigningKey"
dotnet user-secrets clear
```

```xml
<PropertyGroup>
  <TargetFramework>net10.0</TargetFramework>
  <UserSecretsId>7c1d0c8e-2f3a-4b8e-9d5e-1a2b3c4d5e6f</UserSecretsId>
</PropertyGroup>
```

User secrets are **not encrypted** and are only loaded when the environment is `Development`. They keep secrets out of Git; they are not a production store.

### 7.2 Production

| Option | Notes |
| --- | --- |
| Environment variables | Set by the host (App Service settings, Kubernetes secrets, container env). Simple, widely supported |
| Azure Key Vault | Central, audited, rotatable secret store. Use with managed identity so there is no credential at all |
| Managed identity / Entra auth for SQL | Best: no password in the connection string (`Authentication=Active Directory Default`) |
| Kubernetes secrets / Docker secrets | Mounted as files or env vars |

**Azure Key Vault, briefly**

```bash
dotnet add package Azure.Extensions.AspNetCore.Configuration.Secrets
dotnet add package Azure.Identity
```

```csharp
if (builder.Environment.IsProduction())
{
    builder.Configuration.AddAzureKeyVault(
        new Uri("https://claimsapi-kv.vault.azure.net/"),
        new DefaultAzureCredential());           // managed identity in Azure, your login locally
}
```

Key Vault secret names cannot contain `:`, so use `--`: a secret named `ConnectionStrings--ClaimsDb` maps to `ConnectionStrings:ClaimsDb`.

**Checklist for secrets:** add `appsettings.*.local.json` and `.env` to `.gitignore`, scan repos with secret scanning, rotate anything that was ever committed, and never log configuration values.

## 8. Debugging Configuration

```csharp
// Shows every key, its value and which provider supplied it. Development only - it prints secrets!
if (app.Environment.IsDevelopment())
{
    app.MapGet("/debug/config", (IConfiguration config) =>
        ((IConfigurationRoot)config).GetDebugView());
}
```

Common surprises:

- Wrong environment name (`Production` by default), so `appsettings.Development.json` is ignored.
- Typos in section names bind silently to default values; `ValidateOnStart` plus `[Required]`/`[Range]` catches this. `BinderOptions.ErrorOnUnknownConfiguration = true` catches extra/misspelled keys.
- Single `_` instead of `__` in environment variables.
- Arrays merge by index, not by replacement: an override with fewer items leaves the extra base items in place.
- `appsettings.json` not copied to output (check `CopyToOutputDirectory` in custom setups).

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Default precedence (low to high): `appsettings.json`, `appsettings.{Env}.json`, user secrets (Development), environment variables, command line.
- Keys are hierarchical (`Claims:MaxClaimAmount`) and case-insensitive; use `__` in environment variables.
- `IConfiguration`: `GetValue<T>`, `GetSection`, `GetConnectionString`, `Get<T>()`.
- Options pattern: settings class + `AddOptions<T>().BindConfiguration(...)` + inject `IOptions<T>`.
- `IOptions` = singleton, fixed; `IOptionsSnapshot` = scoped, per-request reload; `IOptionsMonitor` = singleton, live + `OnChange`.
- Validate with `ValidateDataAnnotations()`, `Validate(...)` or `IValidateOptions<T>`, and always `ValidateOnStart()`.
- Named options for several instances of the same settings type.
- Never commit secrets: user secrets locally, environment variables or Key Vault in production, managed identity where possible.

**Cheat sheet**

```csharp
// Read raw
var max = builder.Configuration.GetValue<decimal>("Claims:MaxClaimAmount");
var cs  = builder.Configuration.GetConnectionString("ClaimsDb");
var s   = builder.Configuration.GetSection("Claims").Get<ClaimsSettings>();

// Options
builder.Services.AddOptions<ClaimsSettings>()
    .BindConfiguration("Claims")
    .ValidateDataAnnotations()
    .Validate(x => x.AutoApproveLimit <= x.MaxClaimAmount, "Limit too high")
    .ValidateOnStart();

public class ClaimService(IOptions<ClaimsSettings> o)          { decimal L => o.Value.AutoApproveLimit; }
public class PerRequest(IOptionsSnapshot<ClaimsSettings> o)    { }   // scoped
public class Live(IOptionsMonitor<ClaimsSettings> o)           { decimal L => o.CurrentValue.AutoApproveLimit; }

// Named
builder.Services.Configure<InsurerSettings>("Primary", builder.Configuration.GetSection("Insurers:Primary"));
monitor.Get("Primary");
```

```bash
dotnet user-secrets init
dotnet user-secrets set "ConnectionStrings:ClaimsDb" "..."
export Claims__AutoApproveLimit=20000
dotnet run --Claims:AutoApproveLimit=20000
```

**Checklist**

- [ ] List the default configuration sources in precedence order
- [ ] Override a nested value with an environment variable using `__`
- [ ] Read values with `GetValue`, `GetSection` and `GetConnectionString`
- [ ] Create `ClaimsSettings` and bind it with `AddOptions().BindConfiguration()`
- [ ] Choose correctly between `IOptions`, `IOptionsSnapshot` and `IOptionsMonitor`
- [ ] Add data-annotation and custom validation with `ValidateOnStart`
- [ ] Configure and consume named options
- [ ] Move the connection string password into user secrets
- [ ] Explain how Key Vault secret names map to configuration keys

**Interview questions (short answers)**

1. **What is the default configuration precedence?** appsettings.json < appsettings.{Env}.json < user secrets (Development) < environment variables < command line; later wins.
2. **How do you represent `Claims:MaxClaimAmount` as an environment variable?** `Claims__MaxClaimAmount`.
3. **How is the environment determined?** `ASPNETCORE_ENVIRONMENT` / `DOTNET_ENVIRONMENT`; default `Production`.
4. **What is the Options pattern?** Binding a configuration section to a strongly typed class and injecting it via `IOptions<T>` and related interfaces.
5. **`IOptions` vs `IOptionsSnapshot` vs `IOptionsMonitor`?** Singleton read once; scoped recomputed per request; singleton with live `CurrentValue` and change notifications.
6. **Can you inject `IOptionsSnapshot` into a singleton?** No, it is scoped; use `IOptionsMonitor`.
7. **How do you validate options at startup?** `ValidateDataAnnotations()` / `Validate()` / `IValidateOptions<T>` plus `ValidateOnStart()`.
8. **What happens without `ValidateOnStart`?** Validation runs lazily on first `.Value` access, so bad config fails during a request.
9. **What are named options?** Multiple configured instances of the same options type, retrieved with `Get(name)`.
10. **Where are user secrets stored and are they secure?** In a JSON file under the user profile, not encrypted; they only keep secrets out of source control in development.
11. **How should production secrets be supplied?** Environment variables from the host, Azure Key Vault (with managed identity), or passwordless auth.
12. **What does `GetConnectionString("ClaimsDb")` read?** `ConnectionStrings:ClaimsDb`.
13. **How do you see where a config value came from?** `IConfigurationRoot.GetDebugView()` (Development only).
14. **Does editing appsettings.json at runtime take effect?** For `IOptionsSnapshot`/`IOptionsMonitor` yes (reloadOnChange is on by default); for `IOptions` no.
