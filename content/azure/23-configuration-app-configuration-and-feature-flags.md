# Configuration: App Configuration & Feature Flags

How .NET configuration layers fit together on Azure, how Azure App Configuration centralises settings for every environment (labels, Key Vault references, snapshots, dynamic refresh), and how to ship code dark and turn it on gradually with feature flags from `Microsoft.FeatureManagement`.

## 1. Configuration Layers in .NET (Recap)

ASP.NET Core builds one `IConfiguration` from several providers. **Later providers override earlier ones** for the same key (see the Web API page "Deployment").

| Order | Source | Typical content | Secret-safe? |
| --- | --- | --- | --- |
| 1 | `appsettings.json` | Defaults shared by all environments | No secrets |
| 2 | `appsettings.{Environment}.json` | Environment overrides (log levels, URLs) | No secrets |
| 3 | User secrets (Development only) | Local developer secrets | Local only |
| 4 | Environment variables / App Service app settings / Container Apps env vars | Per-deployment values, `__` for nesting | Use Key Vault references for secrets |
| 5 | Command-line arguments | One-off overrides | No |
| + | Azure Key Vault provider (`AddAzureKeyVault`) | Secrets (`ConnectionStrings--Storage` maps to `ConnectionStrings:Storage`) | Yes |
| + | Azure App Configuration provider (`AddAzureAppConfiguration`) | Shared settings, feature flags, Key Vault references | Yes (via references) |

Where you add a provider decides its precedence. If App Configuration is added after environment variables, App Configuration wins; add environment variables again afterwards if you want local overrides to win.

**When app settings are no longer enough**

- Five services (API, Function, worker, portal backend, admin tool) all need the same `Claims:AutoApproveLimit`. Copying it into five sets of app settings drifts.
- Changing an app setting on App Service **restarts the app**. You want some values (limits, flags, banner text) to change live.
- You want to turn a feature on for 10% of users, or only for the Ops team, without a deployment.

That is the job of **Azure App Configuration**.

## 2. Azure App Configuration Concepts

App Configuration is a managed key-value store for application settings and feature flags. It is **not** a secret store; secrets stay in Key Vault and App Configuration only holds a pointer to them.

| Concept | What it is | Claims example |
| --- | --- | --- |
| **Store** | The Azure resource, endpoint `https://<name>.azconfig.io` | `appcs-claims-dev` |
| **Key** | Hierarchical name, `:` (or `/`) separated | `Claims:AutoApproveLimit` |
| **Value** | String (JSON allowed with a JSON content type) | `20000` |
| **Label** | A second dimension on a key; commonly environment or version | `dev`, `test`, `prod`, or no label (`\0`) |
| **Content type** | Describes the value: plain text, JSON, Key Vault reference, feature flag | `application/json` |
| **Key Vault reference** | A value that points to a Key Vault secret URI; the **app** resolves it with its own identity | `Claims:ExternalPartnerApiKey` |
| **Feature flag** | Special key `.appconfig.featureflag/<name>` with enabled state and filters | `AutoApproveSmallClaims` |
| **Snapshot** | Immutable, named copy of a filtered set of key-values | `claims-release-2026-12` |
| **Revision history** | Every change is recorded; you can compare and restore | Roll back a bad limit change |
| **Replicas** | Read replicas of a store in other regions (higher tiers) | Resilience for multi-region apps |

**Labels for environments.** One store can serve several environments: keep shared defaults with **no label** and override with a label.

```text
Key                              Label    Value
Claims:AutoApproveLimit          (none)   10000
Claims:AutoApproveLimit          prod     20000
Claims:Portal:BannerText         (none)   ""
Claims:Sentinel                  (none)   1
.appconfig.featureflag/AutoApproveSmallClaims   dev   {"id":"AutoApproveSmallClaims","enabled":true,...}
```

The app loads unlabeled keys first and then keys with its environment's label, so the labeled value overrides. Many teams prefer **one store per environment** for production (separate access control, no chance a dev change touches prod) and use labels for variations inside an environment. Both patterns are valid; choose one and document it.

**Snapshots.** A snapshot freezes a filtered set (for example `Claims:*` with label `prod`) at a point in time. The app can load a snapshot by name, so a release pins exactly the configuration it was tested with; rolling back configuration is switching the snapshot name.

## 3. Create the Store and Add Values

```bash
RG=rg-claims-dev
LOC=centralindia                     # any region works
APPCS=appcs-claims-dev

# SKU names change over time (Free, Developer, Standard, Premium at the time of writing)
az appconfig create -n $APPCS -g $RG -l $LOC --sku Standard --disable-local-auth true

# Disable-local-auth turns off access keys: only Entra ID (RBAC) can read/write.
# Give yourself data-plane access to write values
az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) \
  --role "App Configuration Data Owner" \
  --scope $(az appconfig show -n $APPCS -g $RG --query id -o tsv)

# Key-values (use --auth-mode login because keys are disabled)
az appconfig kv set -n $APPCS --auth-mode login --key Claims:AutoApproveLimit --value 10000 --yes
az appconfig kv set -n $APPCS --auth-mode login --key Claims:AutoApproveLimit --value 20000 --label prod --yes
az appconfig kv set -n $APPCS --auth-mode login --key Claims:Sentinel --value 1 --yes

# JSON value
az appconfig kv set -n $APPCS --auth-mode login --key Claims:Hospitals:Preferred \
  --value '["Lifeline","City Care"]' --content-type application/json --yes

# Key Vault reference (App Configuration stores only the URI)
az appconfig kv set-keyvault -n $APPCS --auth-mode login --key Claims:ExternalPartnerApiKey \
  --secret-identifier https://kv-claims-dev.vault.azure.net/secrets/ExternalPartnerApiKey --yes

# Feature flag
az appconfig feature set -n $APPCS --auth-mode login --feature AutoApproveSmallClaims --label dev --yes
az appconfig feature enable -n $APPCS --auth-mode login --feature AutoApproveSmallClaims --label dev --yes

# Import an existing appsettings.json
az appconfig kv import -n $APPCS --auth-mode login -s file --path appsettings.json --format json --separator : --yes

# Snapshot of production settings
az appconfig snapshot create -n $APPCS --auth-mode login --snapshot-name claims-release-2026-12 \
  --filters '{"key":"Claims:*","label":"prod"}'
```

**Bicep (store + one key-value)**

```bicep
resource appcs 'Microsoft.AppConfiguration/configurationStores@2023-03-01' = {
  name: 'appcs-claims-${environmentName}'
  location: location
  sku: { name: 'standard' }
  properties: { disableLocalAuth: true }
}

resource limit 'Microsoft.AppConfiguration/configurationStores/keyValues@2023-03-01' = {
  parent: appcs
  name: 'Claims:AutoApproveLimit$${environmentName}'   // key$label
  properties: { value: '10000' }
}
```

**Data-plane roles**

| Role | Use for |
| --- | --- |
| App Configuration Data Reader | The running app (API, Function) |
| App Configuration Data Owner | Pipelines and people who change values |

The app identity also needs **Key Vault Secrets User** on `kv-claims-dev` to resolve Key Vault references, because App Configuration never reads the secret itself.

## 4. Connect from ASP.NET Core with Managed Identity

```bash
dotnet add package Microsoft.Azure.AppConfiguration.AspNetCore   # includes the configuration provider + middleware
dotnet add package Azure.Identity
```

```json
// appsettings.json (no secrets, no keys)
{
  "AppConfig": { "Endpoint": "https://appcs-claims-dev.azconfig.io" },
  "Claims": { "AutoApproveLimit": 5000 }
}
```

```csharp
using Azure.Identity;
using Microsoft.Extensions.Configuration.AzureAppConfiguration;

var builder = WebApplication.CreateBuilder(args);

var credential = new DefaultAzureCredential(new DefaultAzureCredentialOptions
{
    // On Azure with a user-assigned identity (id-claims-api), tell DefaultAzureCredential which one
    ManagedIdentityClientId = builder.Configuration["AZURE_CLIENT_ID"]
});

var endpoint = builder.Configuration["AppConfig:Endpoint"];
if (!string.IsNullOrEmpty(endpoint))
{
    builder.Configuration.AddAzureAppConfiguration(options =>
    {
        options.Connect(new Uri(endpoint), credential)
            // 1. unlabeled defaults, 2. environment-labelled overrides (later Select wins)
            .Select("Claims:*", LabelFilter.Null)
            .Select("Claims:*", builder.Environment.EnvironmentName.ToLowerInvariant())
            // Resolve Key Vault references with the same identity
            .ConfigureKeyVault(kv => kv.SetCredential(credential))
            // Dynamic refresh: watch only the sentinel key
            .ConfigureRefresh(refresh =>
            {
                refresh.Register("Claims:Sentinel", refreshAll: true)
                       .SetRefreshInterval(TimeSpan.FromSeconds(30));
            })
            // Load feature flags (with the same label convention)
            .UseFeatureFlags(ff =>
            {
                ff.Select(KeyFilter.Any, builder.Environment.EnvironmentName.ToLowerInvariant());
                ff.SetRefreshInterval(TimeSpan.FromSeconds(30));
            });

        // Do not crash the app if App Configuration is briefly unreachable at startup
        // when local defaults are acceptable (decide per app)
        // options.ConfigureStartupOptions(s => s.Timeout = TimeSpan.FromSeconds(30));
    }, optional: false);
}

builder.Services.AddAzureAppConfiguration();   // registers the refresher
builder.Services.AddFeatureManagement();

builder.Services.AddOptions<ClaimsOptions>()
    .Bind(builder.Configuration.GetSection("Claims"))
    .ValidateDataAnnotations()
    .ValidateOnStart();

var app = builder.Build();
app.UseAzureAppConfiguration();                 // triggers refresh checks on incoming requests
```

```csharp
public sealed class ClaimsOptions
{
    [Range(0, 1_000_000)]
    public decimal AutoApproveLimit { get; set; }
    public string? ExternalPartnerApiKey { get; set; }   // resolved from Key Vault
    public string[] Hospitals { get; set; } = [];
}
```

Environment names are `Development`, `Staging`, `Production` by default; the code lower-cases them, so pick labels that match (`development`, `production`) or map them explicitly. Method names such as `SetRefreshInterval` (older versions: `SetCacheExpiration`) change between provider versions; check current Microsoft Learn docs.

## 5. Dynamic Refresh with a Sentinel Key

Polling every key would be expensive and could load a half-edited set. The **sentinel pattern**:

1. Change any number of keys (`Claims:AutoApproveLimit`, `Claims:Portal:BannerText`).
2. When done, bump `Claims:Sentinel` (1 → 2).
3. The provider checks only the sentinel after each refresh interval; when it changes, `refreshAll: true` reloads all selected keys together.

```bash
az appconfig kv set -n appcs-claims-dev --auth-mode login --key Claims:AutoApproveLimit --value 15000 --yes
az appconfig kv set -n appcs-claims-dev --auth-mode login --key Claims:Sentinel --value 2 --yes
```

```mermaid
sequenceDiagram
    participant Admin as Admin or pipeline
    participant AppCS as App Configuration
    participant Api as Claims API
    Admin->>AppCS: Update AutoApproveLimit
    Admin->>AppCS: Bump Claims Sentinel
    Api->>AppCS: Request arrives, interval elapsed, check sentinel
    AppCS-->>Api: Sentinel changed
    Api->>AppCS: Reload all selected keys
    Api->>Api: IOptionsSnapshot sees new values on next request
```

Recent provider versions can also monitor **all selected keys** for changes without a sentinel (`RegisterAll()`); the sentinel pattern is still the clearest way to make a group of changes atomic.

**Refresh is triggered by activity.** In ASP.NET Core, `app.UseAzureAppConfiguration()` triggers a refresh check on requests (it does not block the request). In a worker or Azure Function with no HTTP pipeline, call the refresher yourself:

```csharp
public sealed class ConfigRefreshWorker(IConfigurationRefresherProvider provider) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            foreach (var refresher in provider.Refreshers)
                await refresher.TryRefreshAsync(ct);
            await Task.Delay(TimeSpan.FromSeconds(30), ct);
        }
    }
}
```

**Reading refreshed values: which options interface?**

| Interface | Lifetime | Sees refreshed values? | Use in |
| --- | --- | --- | --- |
| `IOptions<T>` | Singleton, read once | **No** | Values that never change at runtime |
| `IOptionsSnapshot<T>` | Scoped, recomputed per request | Yes, on the next request | Controllers, scoped services |
| `IOptionsMonitor<T>` | Singleton, `CurrentValue` + `OnChange` | Yes, immediately | Singletons, background services |

```csharp
app.MapPost("/api/claims/{id:int}/evaluate", async (int id, IOptionsSnapshot<ClaimsOptions> opts, ClaimsDbContext db) =>
{
    var claim = await db.Claims.FindAsync(id);
    if (claim is null) return Results.NotFound();
    var autoApprove = claim.ClaimAmount <= opts.Value.AutoApproveLimit;   // 1007 (15000) approved when limit is 15000+
    return Results.Ok(new { claim.ClaimId, autoApprove });
});

public sealed class LimitWatcher(IOptionsMonitor<ClaimsOptions> monitor, ILogger<LimitWatcher> log)
{
    public void Start() => monitor.OnChange(o => log.LogInformation("AutoApproveLimit is now {Limit}", o.AutoApproveLimit));
}
```

**Event-driven refresh.** For faster propagation, subscribe to App Configuration change events with Event Grid (see "Event Grid & Event Hubs") and call `refresher.ProcessPushNotification(...)` so the next request refreshes immediately.

## 6. Feature Flags with Microsoft.FeatureManagement

A **feature flag** separates *deploying* code from *releasing* it. The Claims team adds `AutoApproveSmallClaims`: claims under the limit skip manual review. They deploy it switched off, turn it on in dev, then for 10% of production users, then for everyone.

```bash
dotnet add package Microsoft.FeatureManagement.AspNetCore
```

**Flags in local configuration** (useful for development and tests; App Configuration supplies them in Azure). Current versions read the Microsoft Feature Management schema:

```json
{
  "feature_management": {
    "feature_flags": [
      { "id": "AutoApproveSmallClaims", "enabled": true },
      {
        "id": "NewClaimsDashboard",
        "enabled": true,
        "conditions": {
          "client_filters": [
            { "name": "Microsoft.Percentage", "parameters": { "Value": 10 } }
          ]
        }
      },
      {
        "id": "FestivalBanner",
        "enabled": true,
        "conditions": {
          "client_filters": [
            {
              "name": "Microsoft.TimeWindow",
              "parameters": { "Start": "Sat, 01 Nov 2026 00:00:00 GMT", "End": "Mon, 10 Nov 2026 00:00:00 GMT" }
            }
          ]
        }
      },
      {
        "id": "FraudScoreV2",
        "enabled": true,
        "conditions": {
          "client_filters": [
            {
              "name": "Microsoft.Targeting",
              "parameters": {
                "Audience": {
                  "Users": [ "ravi@contoso.com" ],
                  "Groups": [ { "Name": "ClaimsOps", "RolloutPercentage": 100 } ],
                  "DefaultRolloutPercentage": 5,
                  "Exclusion": { "Users": [], "Groups": [ "Auditors" ] }
                }
              }
            }
          ]
        }
      }
    ]
  }
}
```

The older .NET-specific `"FeatureManagement": { "AutoApproveSmallClaims": true }` schema is still supported; check the docs for the version you use.

**Built-in filters**

| Filter | Decides by | Use for |
| --- | --- | --- |
| `Microsoft.Percentage` | Random percentage **per evaluation** | Quick load shedding or experiments where stickiness does not matter |
| `Microsoft.TimeWindow` | Start/end time (recurrence supported in newer versions) | Seasonal banners, scheduled launches |
| `Microsoft.Targeting` | User id and groups, with sticky percentage rollout | Gradual rollout, beta users, internal teams first |
| Custom (`IFeatureFilter`) | Your own logic | Tenant, region, hospital, claim type |

Percentage is not sticky: the same user can see a feature on one request and not the next. Use **Targeting** for user-facing rollouts.

**Registration with targeting**

```csharp
builder.Services.AddHttpContextAccessor();
builder.Services.AddFeatureManagement()
    .WithTargeting<ClaimsTargetingContextAccessor>();   // Percentage and TimeWindow are registered by default in recent versions

public sealed class ClaimsTargetingContextAccessor(IHttpContextAccessor http) : ITargetingContextAccessor
{
    public ValueTask<TargetingContext> GetContextAsync()
    {
        var user = http.HttpContext?.User;
        return ValueTask.FromResult(new TargetingContext
        {
            UserId = user?.FindFirst("preferred_username")?.Value ?? "anonymous",
            Groups = user?.FindAll("roles").Select(c => c.Value).ToList() ?? []
        });
    }
}
```

**Checking a flag in code**

```csharp
public sealed class ClaimDecisionService(IFeatureManager features, IOptionsSnapshot<ClaimsOptions> opts)
{
    public async Task<string> DecideAsync(Claim claim)
    {
        if (await features.IsEnabledAsync("AutoApproveSmallClaims")
            && claim.ClaimAmount <= opts.Value.AutoApproveLimit)
        {
            return "Approved";          // 1007 Kavya Nair, 15000
        }
        return "Pending";               // 1002 Ravi Kumar, 120000 still goes to manual review
    }
}
```

Use string constants (`public static class FeatureFlags { public const string AutoApproveSmallClaims = "AutoApproveSmallClaims"; }`) so a typo is a compile error.

**Gating an endpoint**

```csharp
[ApiController, Route("api/claims")]
public class ClaimsController : ControllerBase
{
    [HttpPost("{id:int}/auto-approve")]
    [FeatureGate(FeatureFlags.AutoApproveSmallClaims)]     // returns 404 when the flag is off
    public async Task<IActionResult> AutoApprove(int id, ClaimDecisionService svc) { /* ... */ return Ok(); }
}
```

For minimal APIs, check `IFeatureManager` inside the handler or write a small endpoint filter. Razor views can use `<feature name="NewClaimsDashboard">...</feature>` tag helpers. Within one request, inject `IFeatureManagerSnapshot` to get a consistent answer for repeated checks.

**Custom filter: only some hospitals**

```csharp
[FilterAlias("Claims.Hospital")]
public sealed class HospitalFilter(IHttpContextAccessor http) : IFeatureFilter
{
    public Task<bool> EvaluateAsync(FeatureFilterEvaluationContext context)
    {
        var allowed = context.Parameters.GetSection("Hospitals").Get<string[]>() ?? [];
        var hospital = http.HttpContext?.Request.Headers["X-Hospital"].ToString();
        return Task.FromResult(allowed.Contains(hospital, StringComparer.OrdinalIgnoreCase));
    }
}
// builder.Services.AddFeatureManagement().AddFeatureFilter<HospitalFilter>();
```

## 7. Variant Feature Flags (Briefly)

A normal flag is on/off. A **variant flag** returns one of several named values, for A/B tests or configuration rollouts ("which approval threshold": `Conservative` = 5000, `Standard` = 15000). Variants are allocated by user, group or percentile (sticky), and can be linked to telemetry so Application Insights can compare outcomes per variant.

```csharp
// Microsoft.FeatureManagement 4.x
public sealed class ThresholdService(IVariantFeatureManager variants)
{
    public async Task<decimal> GetThresholdAsync(CancellationToken ct)
    {
        Variant? v = await variants.GetVariantAsync("ApprovalThreshold", ct);
        return v?.Configuration.Get<decimal>() ?? 5000m;
    }
}
```

Variant and experimentation features have evolved quickly (including integration with Azure AI Foundry/Application Insights for experiments). Check current Microsoft Learn docs before relying on specific APIs.

## 8. App Configuration vs Key Vault vs App Settings

| Need | App settings / env vars | Azure App Configuration | Azure Key Vault |
| --- | --- | --- | --- |
| Primary purpose | Per-app deployment settings | Central, shared settings and feature flags | Secrets, keys, certificates |
| Shared across many apps | No (copied per app) | Yes | Yes (secrets only) |
| Change without restart | No (App Service restarts on change) | Yes (dynamic refresh) | Provider can reload periodically; references are cached |
| Feature flags with filters | No | Yes | No |
| Labels / environments | Per-app only | Labels and snapshots | Separate vaults per environment |
| History / point-in-time restore | Limited | Revision history, snapshots | Secret versions |
| Hardware-backed secret protection | No | No (stores references) | Yes (HSM options) |
| Typical examples | `ASPNETCORE_ENVIRONMENT`, `AppConfig__Endpoint`, `AZURE_CLIENT_ID` | `Claims:AutoApproveLimit`, `AutoApproveSmallClaims` | `ExternalPartnerApiKey`, signing certificates |

Rule of thumb: **bootstrap settings** (where App Configuration lives, which identity to use) go in app settings; **shared tunable settings and flags** go in App Configuration; **secrets** go in Key Vault, referenced from App Configuration or app settings. Better still, remove secrets entirely with managed identity (see "Managed Identities & Azure RBAC").

## 9. Security, Reliability and Cost

**Security**

- Disable access keys (`disableLocalAuth`) and use Entra ID with **Data Reader** for apps and **Data Owner** for pipelines.
- Use a private endpoint and disable public network access for production stores (see "Networking Basics for Developers").
- Never store secrets as plain key-values; anyone with Data Reader can read them. Use Key Vault references.
- Changes to flags are production changes: restrict who has Data Owner on the prod store and review revision history.

**Reliability**

- The provider caches values; if the store becomes unreachable after startup, the app keeps running with last-known values.
- At startup, the default is to fail if the store is unreachable (`optional: false`). Decide whether to fail fast or start with local defaults (`optional: true`).
- Higher tiers support **geo-replicas**; the provider can discover replicas and fail over automatically. The provider also supports load balancing across replicas.
- Keep refresh intervals sensible (30 seconds to a few minutes). A 1-second interval across 50 instances multiplies request counts.

**Cost (illustrative; check the Azure pricing calculator)**

| Tier (names at time of writing) | Notes |
| --- | --- |
| Free | One free store per subscription, small daily request quota and storage, no SLA. Fine for learning. |
| Developer | Low-cost tier for non-production; limited features. |
| Standard | Per-store daily charge plus a daily request allowance, then per-request overage; SLA; private endpoints, soft delete. |
| Premium | Higher quotas, geo-replication included, larger scale. |

Requests count against quotas: every refresh check is a request. Sentinel polling with sensible intervals keeps you well inside the quota.

## 10. Local Development Fallbacks

Developers should be able to run the Claims API without an App Configuration store.

| Option | How |
| --- | --- |
| No endpoint, local file | Leave `AppConfig:Endpoint` empty in `appsettings.Development.json`; values and flags come from `appsettings*.json` |
| Shared dev store | Set the endpoint; `DefaultAzureCredential` uses your `az login` / Visual Studio credentials; give developers Data Reader on `appcs-claims-dev` |
| Local override on top of the store | Add `AddJsonFile("appsettings.Local.json", optional: true)` **after** `AddAzureAppConfiguration` (git-ignore it) |
| Emulator | An App Configuration emulator exists (container image); check current docs for status |
| Tests | Use `ConfigurationBuilder().AddInMemoryCollection(...)` and the `feature_management` section for flags |

```csharp
// Program.cs: local overrides last so they win in Development
if (builder.Environment.IsDevelopment())
{
    builder.Configuration.AddJsonFile("appsettings.Local.json", optional: true, reloadOnChange: true);
}
```

Feature flags from `appsettings.json` and from App Configuration are read through the same `IFeatureManager`, so the code does not change between local and Azure.

## 11. Common Mistakes

| Mistake | Fix |
| --- | --- |
| Using `IOptions<T>` and expecting refresh | Use `IOptionsSnapshot<T>` or `IOptionsMonitor<T>` |
| Forgetting `app.UseAzureAppConfiguration()` (or calling the refresher) | Values never refresh |
| Registering every key for refresh | Use a sentinel key (or the provider's monitor-all option) |
| Storing secrets as plain values | Key Vault references, plus `ConfigureKeyVault` with a credential |
| App identity has App Configuration access but not Key Vault access | Grant Key Vault Secrets User for referenced secrets |
| Label mismatch (`Production` vs `prod`) | Map environment names to labels explicitly |
| Using `Microsoft.Percentage` for user-facing rollout | Use Targeting (sticky) |
| Flags never removed | Treat flags as temporary; delete the flag and dead code after rollout |
| Connection string with access key in app settings | Endpoint plus managed identity, local auth disabled |

## 12. Practice

1. **Create and connect.** Create `appcs-claims-dev`, add `Claims:AutoApproveLimit` (no label = 10000, `development` = 15000), connect the Claims API with `DefaultAzureCredential`, and expose `GET /api/config/limit`.
   *Hint:* two `Select` calls, unlabeled first; give yourself App Configuration Data Reader.
2. **Live refresh.** Change the limit to 18000 and bump `Claims:Sentinel`. Confirm the endpoint returns the new value within the refresh interval without restarting.
   *Hint:* inject `IOptionsSnapshot<ClaimsOptions>`; with `IOptions<T>` it will not change.
3. **Key Vault reference.** Store `ExternalPartnerApiKey` in `kv-claims-dev`, add a Key Vault reference in App Configuration, and read it through `ClaimsOptions`.
   *Hint:* `az appconfig kv set-keyvault`, `ConfigureKeyVault(kv => kv.SetCredential(credential))`, Key Vault Secrets User role.
4. **Feature gate.** Add `AutoApproveSmallClaims` and gate `POST /api/claims/{id}/auto-approve` with `[FeatureGate]`. Toggle it and observe 404 vs 200.
5. **Targeting rollout.** Configure `FraudScoreV2` for the `ClaimsOps` group plus 5% of other users. Write a unit test that builds `ConfigurationBuilder().AddInMemoryCollection(...)` and checks the result for a given `TargetingContext`.
   *Hint:* `IVariantFeatureManager`/`IFeatureManager.IsEnabledAsync(name, context)` accepts an explicit context.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- .NET configuration is layered; the provider added last wins. App Configuration is just another provider.
- App Configuration centralises non-secret settings and feature flags; Key Vault holds secrets; App Configuration can reference Key Vault secrets, which the app resolves with its own identity.
- Labels add an environment/version dimension; snapshots freeze a set of values for a release.
- Use managed identity with Data Reader; disable access keys.
- Dynamic refresh needs `UseAzureAppConfiguration()` (or `TryRefreshAsync`), a sentinel key, and `IOptionsSnapshot`/`IOptionsMonitor`.
- `Microsoft.FeatureManagement` gives `IFeatureManager`, `[FeatureGate]`, and filters: Percentage, TimeWindow, Targeting, custom.
- Targeting is sticky per user; Percentage is random per evaluation.
- Tiers, quotas and prices change; check the pricing calculator.

**Cheat sheet**

```bash
az appconfig create -n appcs-claims-dev -g rg-claims-dev -l centralindia --sku Standard --disable-local-auth true
az appconfig kv set -n appcs-claims-dev --auth-mode login --key Claims:AutoApproveLimit --value 20000 --label prod --yes
az appconfig kv set-keyvault -n appcs-claims-dev --auth-mode login --key Claims:ExternalPartnerApiKey --secret-identifier https://kv-claims-dev.vault.azure.net/secrets/ExternalPartnerApiKey --yes
az appconfig feature set -n appcs-claims-dev --auth-mode login --feature AutoApproveSmallClaims --label dev --yes
az appconfig feature enable -n appcs-claims-dev --auth-mode login --feature AutoApproveSmallClaims --label dev --yes
az appconfig snapshot create -n appcs-claims-dev --auth-mode login --snapshot-name claims-release-2026-12 --filters '{"key":"Claims:*","label":"prod"}'
az role assignment create --assignee-object-id <principalId> --assignee-principal-type ServicePrincipal --role "App Configuration Data Reader" --scope <storeId>
```

```csharp
builder.Configuration.AddAzureAppConfiguration(o => o
    .Connect(new Uri(endpoint), new DefaultAzureCredential())
    .Select("Claims:*", LabelFilter.Null).Select("Claims:*", "prod")
    .ConfigureKeyVault(kv => kv.SetCredential(new DefaultAzureCredential()))
    .ConfigureRefresh(r => r.Register("Claims:Sentinel", refreshAll: true).SetRefreshInterval(TimeSpan.FromSeconds(30)))
    .UseFeatureFlags());
builder.Services.AddAzureAppConfiguration();
builder.Services.AddFeatureManagement().WithTargeting<ClaimsTargetingContextAccessor>();
app.UseAzureAppConfiguration();
if (await featureManager.IsEnabledAsync("AutoApproveSmallClaims")) { /* ... */ }
[FeatureGate("AutoApproveSmallClaims")]
```

**Checklist**

- [ ] Store created with local auth disabled; apps use managed identity with Data Reader
- [ ] Label (or per-environment store) convention documented and mapped from environment name
- [ ] Secrets are Key Vault references, and the app identity can read the vault
- [ ] Sentinel key registered with `refreshAll: true` and a sensible interval
- [ ] `UseAzureAppConfiguration()` added (or refresher called in workers/Functions)
- [ ] Code reads refreshable values via `IOptionsSnapshot`/`IOptionsMonitor`
- [ ] Startup behaviour when the store is unreachable decided (`optional`)
- [ ] Feature flag names are constants; rollout uses Targeting, not Percentage
- [ ] Local development works without the store (local JSON fallback)
- [ ] Old flags and their dead code are removed after rollout

**Interview questions (short answers)**

1. **What is Azure App Configuration?** A managed store for application settings and feature flags, shared across apps and environments, with labels, history, snapshots and dynamic refresh.
2. **Is App Configuration a secret store?** No. Secrets go in Key Vault; App Configuration stores a Key Vault reference that the app resolves with its own identity.
3. **What is a label?** An extra dimension on a key, typically environment or version, so the same key can have different values; the app selects which labels to load.
4. **How does dynamic refresh work?** The provider periodically checks registered keys (usually a sentinel); on change it reloads the selected keys, and `IOptionsSnapshot`/`IOptionsMonitor` see new values.
5. **Why a sentinel key?** To make a group of changes take effect together and to avoid polling every key.
6. **`IOptions` vs `IOptionsSnapshot` vs `IOptionsMonitor`?** Singleton read once; scoped per-request recomputed; singleton with live `CurrentValue` and change notifications.
7. **How does the app authenticate to App Configuration?** Managed identity via `DefaultAzureCredential` with the App Configuration Data Reader role; access keys disabled.
8. **What is a snapshot?** An immutable, named set of key-values captured with filters, used to pin a release to known configuration.
9. **What is a feature flag and why use one?** A runtime switch that separates deployment from release, enabling dark launches, gradual rollout and quick kill switches.
10. **Name the built-in feature filters.** Percentage, TimeWindow and Targeting; you can write custom `IFeatureFilter`s.
11. **Percentage vs Targeting filter?** Percentage is random per evaluation; Targeting is sticky per user and supports users, groups and exclusions.
12. **What does `[FeatureGate]` do?** Blocks an MVC action or controller (404 by default) when the flag is off.
13. **What are variant feature flags?** Flags that return one of several named values with configuration, allocated stickily, used for A/B tests and config rollouts.
14. **App settings vs App Configuration?** App settings are per-app and restart App Service when changed; App Configuration is shared, refreshes live and supports flags and labels.
15. **What happens if the store is down?** After startup the app uses cached values; at startup it fails unless the provider is optional or replicas are available.
