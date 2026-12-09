# Azure App Service

The simplest way to host an ASP.NET Core web app or API on Azure: you deploy code (or a container) and the platform runs, patches, load-balances and scales it. This page goes deeper than the App Service part of "Deployment" in the Web API section: plans and tiers, deploying the Claims API to `app-claims-api-dev`, settings, slots, scaling, health checks, domains, logs, networking and common problems.

## 1. What App Service Is and When to Use It

App Service is a **PaaS** for HTTP workloads: web apps, REST APIs, background WebJobs, and (with the same infrastructure) Azure Functions on Dedicated plans.

**You get:** managed OS and runtime patching, a load balancer in front of your instances, TLS, custom domains, deployment slots, autoscale, built-in auth, log streaming, VNet integration and private endpoints.

**You don't get:** control over the OS, root access, arbitrary ports (only HTTP/HTTPS 80/443 inbound), or scale to zero.

| Use App Service when | Consider something else when |
| --- | --- |
| A typical ASP.NET Core API or MVC/Razor/Blazor Server app | You need scale to zero or event-driven scale: Functions or Container Apps |
| You want the least operational work | You run many containerised microservices: Container Apps |
| Team knows IIS/web hosting, not containers | You need Kubernetes APIs or custom networking: AKS |
| Slots, Easy Auth, simple autoscale are enough | A static SPA only: Static Web Apps |

## 2. App Service Plans and Tiers

An **App Service plan** is the set of VMs (workers) you pay for. **Apps** run on a plan; several apps can share one plan and its instances. You pay for the plan, not per app.

Tier names and features change; this is a guide, check current Microsoft Learn docs and the pricing calculator.

| Tier | Typical SKUs | Key features | Use for |
| --- | --- | --- | --- |
| **Free / Shared** | F1, D1 (Shared is Windows only) | Shared VMs, CPU quotas, no Always On, no custom TLS on Free, no SLA | Learning, demos |
| **Basic** | B1–B3 | Dedicated VMs, custom domains + TLS, manual scale to a few instances, no slots, no autoscale | Dev/test, low-traffic internal apps |
| **Standard** | S1–S3 | Autoscale, deployment slots (a handful), daily backups | Older production apps; usually Premium v3 is better value |
| **Premium v3** (and newer generations such as Premium v4 where available) | P0v3, P1v3, P1mv3 ... | Faster VMs, more memory options, more slots and instances, zone redundancy, better price/performance | Production |
| **Isolated v2** | I1v2 ... | App Service Environment v3: single-tenant, in your VNet | Strict isolation/compliance, very high scale |

```bash
az appservice plan create -n asp-claims-dev -g rg-claims-dev -l centralindia --sku B1 --is-linux
az appservice plan update  -n asp-claims-dev -g rg-claims-dev --sku P0V3      # scale up later
```

**Linux vs Windows**

| | Linux | Windows |
| --- | --- | --- |
| .NET (Core) apps | Fully supported, usually cheaper | Supported |
| .NET Framework 4.x | No | Yes |
| Custom containers | Yes (common) | Windows containers (Premium) |
| Web server | Kestrel behind the platform front end | IIS + ASP.NET Core Module (in-process by default) |
| Config tweaks | App settings, startup command | `web.config`, IIS features, Kudu site extensions |

For a new .NET 10 API, pick **Linux** unless you need Windows-only features. A plan is either Linux or Windows; you cannot mix in one plan.

## 3. Creating `app-claims-api-dev` and Deploying the Claims API

### Option A: `az webapp up` (fastest start)

Run from the project folder; it creates the resource group, plan and app if missing, builds and deploys.

```bash
cd src/ClaimsApi
az webapp up -n app-claims-api-dev -g rg-claims-dev -l centralindia \
  --runtime "DOTNETCORE:10.0" --sku B1 --os-type linux
```

Good for experiments. For real environments, create resources explicitly (CLI or Bicep) and deploy separately.

### Option B: explicit create + zip deploy

```bash
az appservice plan create -n asp-claims-dev -g rg-claims-dev --sku B1 --is-linux
az webapp create -n app-claims-api-dev -g rg-claims-dev -p asp-claims-dev \
  --runtime "DOTNETCORE:10.0" --assign-identity [system]
az webapp list-runtimes --os linux -o table          # runtime strings change over time

az webapp update -n app-claims-api-dev -g rg-claims-dev --https-only true
az webapp config set -n app-claims-api-dev -g rg-claims-dev \
  --min-tls-version 1.2 --ftps-state Disabled --http20-enabled true

dotnet publish src/ClaimsApi -c Release -o publish
(cd publish && zip -r ../claimsapi.zip .)
az webapp deploy -n app-claims-api-dev -g rg-claims-dev --src-path claimsapi.zip --type zip
```

Zip deploy unpacks to `/home/site/wwwroot`. With `WEBSITE_RUN_FROM_PACKAGE=1` the zip is mounted read-only instead, which is atomic and avoids file-lock issues (and means the app cannot write into its own folder).

### Option C: Visual Studio Publish

Right-click the project → **Publish** → Azure → Azure App Service (Linux) → pick or create `app-claims-api-dev`. It saves a publish profile under `Properties/PublishProfiles`. Fine for learning; use CI/CD for shared environments, and prefer Entra-based deployment over downloaded publish profiles (which contain basic-auth credentials; disable basic auth publishing where you can).

### Option D: GitHub Actions

Use `azure/login` with OIDC and `azure/webapps-deploy`, deploy to a staging slot, smoke test, swap. A full workflow is in "Deployment" (Web API section) and "CI/CD with GitHub Actions & Azure DevOps".

**Bicep sketch**

```bicep
resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'asp-claims-dev'
  location: location
  kind: 'linux'
  sku: { name: 'P0v3' }
  properties: { reserved: true }            // true = Linux
}

resource app 'Microsoft.Web/sites@2023-12-01' = {
  name: 'app-claims-api-dev'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    siteConfig: {
      linuxFxVersion: 'DOTNETCORE|10.0'
      alwaysOn: true
      healthCheckPath: '/health/ready'
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appSettings: [
        { name: 'ASPNETCORE_ENVIRONMENT', value: 'Development' }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
      ]
    }
  }
}
```

## 4. App Settings and Connection Strings

App settings are injected as **environment variables**. Use `__` for nesting (`Jwt__Authority` → `Jwt:Authority`); on Linux `:` is not allowed in variable names.

```bash
az webapp config appsettings set -n app-claims-api-dev -g rg-claims-dev --settings \
  ASPNETCORE_ENVIRONMENT=Development \
  Jwt__Authority="https://login.microsoftonline.com/<tenant-id>/v2.0" \
  Jwt__Audience="api://claims-api" \
  Storage__BlobEndpoint="https://stclaimsdocsdev.blob.core.windows.net/" \
  "Sms__ApiKey=@Microsoft.KeyVault(VaultName=kv-claims-dev;SecretName=Sms--ApiKey)"

az webapp config connection-string set -n app-claims-api-dev -g rg-claims-dev -t SQLAzure \
  --settings ClaimsDb="Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True"
```

- **Connection strings** appear as env vars with a type prefix (`SQLAZURECONNSTR_ClaimsDb`) and ASP.NET Core also maps them to `ConnectionStrings:ClaimsDb`. Plain app settings named `ConnectionStrings__ClaimsDb` work just as well and are simpler.
- The SQL connection string has **no password**: `Authentication=Active Directory Default` uses the app's managed identity (create a contained user for it in the database; see "Azure SQL Database").
- Secrets that remain go in Key Vault and are referenced (see "Azure Key Vault").
- Changing app settings **restarts** the app.
- Non-secret shared config across apps fits Azure App Configuration (see "Configuration: App Configuration & Feature Flags").

## 5. Deployment Slots and Swap

A **slot** is a separate live app (own hostname, settings and identity) on the same plan: `app-claims-api-dev-staging.azurewebsites.net`. Slots need Standard or higher; the number allowed depends on tier.

```bash
az webapp deployment slot create -n app-claims-api-dev -g rg-claims-dev --slot staging --configuration-source app-claims-api-dev
az webapp deploy -n app-claims-api-dev -g rg-claims-dev --slot staging --src-path claimsapi.zip --type zip
curl --fail https://app-claims-api-dev-staging.azurewebsites.net/health/ready
az webapp deployment slot swap -n app-claims-api-dev -g rg-claims-dev --slot staging --target-slot production
# Roll back: run the same swap again
```

**What a swap does**

```mermaid
sequenceDiagram
    participant P as Production slot
    participant S as Staging slot
    participant LB as Front end
    Note over S: New version deployed
    S->>S: Apply production slot settings and restart
    S->>S: Warm up (hit / or the warm-up path)
    LB->>S: Route production traffic to warmed instances
    Note over P: Old version now lives in staging
```

- **Warm-up:** the platform sends requests to each instance before switching. Set `WEBSITE_SWAP_WARMUP_PING_PATH=/health/ready` (and optionally `WEBSITE_SWAP_WARMUP_PING_STATUSES=200`); on Windows `applicationInitialization` in `web.config` also works.
- **Sticky (slot) settings** stay with the slot instead of moving with the code: mark settings like `ASPNETCORE_ENVIRONMENT` or a staging-only database with `--slot-settings`.
- **Swap with preview** (multi-phase) applies target settings first so you can validate before completing.
- **Auto swap** swaps automatically after each deployment to the slot.
- Each slot has its **own managed identity**, so grant it the same roles (Key Vault, SQL) or use a shared user-assigned identity such as `id-claims-api`.
- Database migrations must be backward compatible because both versions briefly run against the same database (expand/contract; see "Deployment").

## 6. Scaling: Up vs Out, Autoscale

| | Scale **up** | Scale **out** |
| --- | --- | --- |
| What | Bigger VM size (B1 → P1v3) | More instances of the same size |
| How | Change plan SKU (brief restart) | Instance count, manual or autoscale |
| Fixes | Memory pressure, CPU per request, features | Throughput, availability |

```bash
az appservice plan update -n asp-claims-dev -g rg-claims-dev --number-of-workers 2

# Autoscale (Standard+): CPU-based rule
az monitor autoscale create -g rg-claims-dev -n as-claims-api \
  --resource asp-claims-dev --resource-type Microsoft.Web/serverfarms \
  --min-count 2 --max-count 6 --count 2
az monitor autoscale rule create -g rg-claims-dev --autoscale-name as-claims-api \
  --condition "CpuPercentage > 70 avg 10m" --scale out 1
az monitor autoscale rule create -g rg-claims-dev --autoscale-name as-claims-api \
  --condition "CpuPercentage < 30 avg 15m" --scale in 1
```

- Always pair a scale-out rule with a scale-in rule, and keep a gap between thresholds to avoid flapping.
- Rules can use CPU, memory, HTTP queue length, or metrics from other resources (e.g. Service Bus queue depth), and schedules (scale out at 09:00 for claim intake).
- Premium v3 also offers **automatic scaling** (platform-managed, per-app max burst) as an alternative to rule-based autoscale; check the docs for availability.
- Run at least **2 instances** in production (3 with zone redundancy) so platform maintenance does not cause downtime.
- Scale-out works only if the app is stateless: data protection keys in shared storage, distributed cache, no in-memory sessions (see "Caching" in System Design).

## 7. Always On, Health Checks and Reliability

**Always On** (Basic and above) pings the app so it is not unloaded after about 20 minutes idle. Without it, the first request after idle pays the full startup cost. Turn it on for APIs; it is required for continuous WebJobs.

**Health check path** (`/health/ready`): the platform pings each instance every minute; an instance that keeps failing is taken out of the load balancer and eventually replaced. Requirements and behaviour:

- Needs 2+ instances to be useful; with one instance there is nowhere to send traffic.
- Return 200–299 only when the instance can serve (DB reachable); keep it fast and unauthenticated (or restrict by checking the platform's request).
- Tune with `WEBSITE_HEALTHCHECK_MAXPINGFAILURES` (check docs for limits).

```csharp
builder.Services.AddHealthChecks()
    .AddDbContextCheck<ClaimsDbContext>("sql", tags: ["ready"]);

app.MapHealthChecks("/health/live", new() { Predicate = _ => false });
app.MapHealthChecks("/health/ready", new() { Predicate = r => r.Tags.Contains("ready") });
```

Other reliability settings: **zone redundancy** on Premium plans (minimum instance count applies), **auto-heal** rules (recycle on memory/slow requests), and multi-region with Front Door for DR (see "Reliability, Scaling & Disaster Recovery").

## 8. Custom Domains and Certificates

```bash
# 1. DNS: CNAME api.claims.example.com -> app-claims-api-dev.azurewebsites.net
#    plus TXT asuid.api.claims.example.com = <custom domain verification id>
az webapp show -n app-claims-api-dev -g rg-claims-dev --query customDomainVerificationId -o tsv

# 2. Bind hostname
az webapp config hostname add --webapp-name app-claims-api-dev -g rg-claims-dev --hostname api.claims.example.com

# 3. Free managed certificate + SNI binding
az webapp config ssl create -n app-claims-api-dev -g rg-claims-dev --hostname api.claims.example.com
az webapp config ssl bind -n app-claims-api-dev -g rg-claims-dev \
  --certificate-thumbprint <thumbprint> --ssl-type SNI
```

- **App Service managed certificates** are free and auto-renew, but have limits (no wildcard, not exportable, some apex/Traffic Manager restrictions; check docs).
- For wildcards, EV/OV or reuse across services, import from **Key Vault** (`az webapp config ssl import --key-vault kv-claims-dev --key-vault-certificate-name ...`).
- Custom domains need Basic tier or higher.
- If Front Door or Application Gateway sits in front, the custom domain and certificate usually live there instead.

## 9. Logs and Diagnostics

| Tool | What it gives | How |
| --- | --- | --- |
| **Log stream** | Live stdout/stderr and app logs | `az webapp log tail -n app-claims-api-dev -g rg-claims-dev` |
| **App Service logs** | Application logs to filesystem (temporary) or blob; web server logs; detailed errors | `az webapp log config --application-logging filesystem --level information` |
| **Diagnostic settings** | `AppServiceHTTPLogs`, `AppServiceConsoleLogs`, `AppServiceAppLogs` to Log Analytics | Portal or `az monitor diagnostic-settings create` |
| **Application Insights** | Requests, dependencies (SQL, HTTP, Service Bus), exceptions, traces, live metrics, distributed tracing | `APPLICATIONINSIGHTS_CONNECTION_STRING` + OpenTelemetry distro |
| **Diagnose and solve problems** | Guided detectors (crashes, high CPU, SNAT exhaustion, restarts) | Portal |
| **Kudu / SSH** | Files, processes, environment (`https://<app>.scm.azurewebsites.net`) | `az webapp ssh` on Linux |

```csharp
// dotnet add package Azure.Monitor.OpenTelemetry.AspNetCore
builder.Services.AddOpenTelemetry().UseAzureMonitor();   // reads APPLICATIONINSIGHTS_CONNECTION_STRING
```

```kusto
AppServiceHTTPLogs
| where CsHost startswith "app-claims-api-dev" and ScStatus >= 500
| summarize count() by CsUriStem, bin(TimeGenerated, 5m)
```

More in "Application Insights & Azure Monitor".

## 10. Networking: VNet Integration and Private Endpoints

App Service networking is **asymmetric**: inbound and outbound are configured separately.

| Direction | Feature | Claims example |
| --- | --- | --- |
| Outbound (app → resources) | **Regional VNet integration** into a delegated subnet; optionally route all traffic through the VNet | API reaches `sql-claims-dev`, `kv-claims-dev`, `stclaimsdocsdev` over private endpoints |
| Inbound (clients → app) | **Private endpoint** for the app; disable public access | Internal-only API reached via APIM or App Gateway in the VNet |
| Inbound filtering | **Access restrictions** (IP rules, service tags, `AzureFrontDoor.Backend` with header check) | Only allow APIM (`apim-claims-dev`) or Front Door |

```bash
az webapp vnet-integration add -n app-claims-api-dev -g rg-claims-dev --vnet vnet-claims-dev --subnet snet-app
az webapp config access-restriction add -n app-claims-api-dev -g rg-claims-dev \
  --rule-name allow-frontdoor --priority 100 --service-tag AzureFrontDoor.Backend
```

Tier requirements for these features have changed over time (several were Premium-only and are now available from Basic); check the docs. Outbound connections to the internet use shared SNAT ports: reuse `HttpClient` via `IHttpClientFactory` to avoid **SNAT port exhaustion**, or add a NAT gateway. See "Networking Basics for Developers".

## 11. Easy Auth (Built-in Authentication)

App Service Authentication ("Easy Auth") runs a module in front of your app that signs users in (Entra ID, Microsoft, Google, GitHub, any OpenID Connect provider) and validates tokens before requests reach your code. It forwards identity in headers such as `X-MS-CLIENT-PRINCIPAL`.

- Good for: internal tools, quick protection of a site, apps without auth code.
- For the Claims API you usually validate JWTs in ASP.NET Core yourself (`AddJwtBearer` / Microsoft.Identity.Web) so the same code works locally, in containers and on AKS (see "Microsoft Entra ID for Developers").
- Do not combine both without understanding which one rejects requests.

## 12. Containers on App Service

App Service can run your own image (**Web App for Containers**), from Azure Container Registry, Docker Hub or another registry.

```bash
az webapp create -n app-claims-api-dev -g rg-claims-dev -p asp-claims-dev \
  --container-image-name acrclaimsdev.azurecr.io/claims-api:1.4.0 --assign-identity [system]
# Let the app pull from ACR with its managed identity (AcrPull role on the registry)
az webapp config set -n app-claims-api-dev -g rg-claims-dev --generic-configurations '{"acrUseManagedIdentityCreds": true}'
az webapp config appsettings set -n app-claims-api-dev -g rg-claims-dev --settings WEBSITES_PORT=8080
```

- .NET 8+ images listen on **8080**; set `WEBSITES_PORT=8080` so the platform forwards to the right port.
- Slots, autoscale, custom domains and VNet integration work the same.
- Sidecar containers are supported on Linux (check docs for status).
- If you are moving to containers anyway, compare with "Azure Container Apps", which adds scale to zero, revisions and KEDA scaling.

## 13. Common Issues

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| **HTTP 500.30 / app failed to start** | Exception in `Program.cs` (missing config, Key Vault 403, DB unreachable) | Log stream, `ValidateOnStart` errors, check identity roles |
| Container "didn't respond to HTTP pings on port" | App listens on 8080 but platform probes another port | `WEBSITES_PORT=8080`; do not hardcode `ASPNETCORE_URLS` to localhost |
| Slow first request after idle | Always On off, or cold start after deploy/scale-out | Always On, warm-up path, ReadyToRun |
| Requests stick to one instance | **ARR affinity** cookie on by default | `az webapp update --client-affinity-enabled false` for stateless APIs |
| Intermittent outbound failures | SNAT port exhaustion | `IHttpClientFactory`, connection pooling, VNet + NAT gateway |
| `http` scheme / wrong redirect URLs | Proxy headers not applied | `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true` or forwarded headers middleware |
| Settings change caused restart | Expected behaviour | Change settings in a slot and swap |
| 403 after enabling private endpoint | Public access now disabled | Call through the VNet/APIM, or add access restrictions instead |
| Zip deploy succeeds but old code runs | Files locked or wrong package path | Run-from-package, deploy the publish folder contents not the folder |

## 14. Cost Notes

- You pay per plan instance-hour regardless of traffic; idle apps still cost money (no scale to zero).
- Put dev/test apps on one shared Basic plan; delete or scale down when not in use.
- Each slot runs on the same plan instances (no extra plan cost, but uses capacity).
- Reserved instances/savings plans reduce Premium v3 costs for steady production.
- Illustrative only; use the pricing calculator and see "Cost Management & Avoiding Surprise Bills".

## 15. Practice

1. **Deploy.** Create `asp-claims-dev` (B1, Linux) and `app-claims-api-dev`, deploy the Claims API with zip deploy, and call `GET /api/claims/1002`.
   *Hint:* Use `az webapp list-runtimes` for the runtime string; check `az webapp log tail` if it fails to start.
2. **Passwordless config.** Give the app a managed identity, create a contained database user for it in `TechNotesDb`, and set a connection string with `Authentication=Active Directory Default`. Add `Sms__ApiKey` as a Key Vault reference.
3. **Slots.** Scale to P0v3, create a `staging` slot, deploy a version that returns a new header, set `WEBSITE_SWAP_WARMUP_PING_PATH`, swap, then swap back.
   *Solution:* Remember the staging slot's own identity needs roles too, or use `id-claims-api`.
4. **Autoscale.** Add CPU scale-out/scale-in rules (min 2, max 4) and generate load with a tool like `bombardier` or Azure Load Testing; watch instance count.
5. **Diagnose.** Remove a required setting so the app fails `ValidateOnStart`; find the error via log stream and Application Insights, then fix it.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A plan is the VMs you pay for; apps share its instances. Linux plans suit .NET apps.
- Basic for dev, Premium v3 (or newer) for production; slots and autoscale need Standard+.
- App settings are environment variables (`__` for nesting); changing them restarts the app.
- Use managed identity for SQL/Storage and Key Vault references for remaining secrets.
- Slots + warm-up + swap give zero-downtime releases and instant rollback; know sticky settings.
- Scale out with 2+ instances, stateless apps and paired autoscale rules.
- Turn on Always On and a health check path; disable ARR affinity for stateless APIs.
- Containers need the right port (`WEBSITES_PORT=8080`).

**Cheat sheet**

```bash
az webapp up -n app-claims-api-dev -g rg-claims-dev --runtime "DOTNETCORE:10.0" --sku B1 --os-type linux
az webapp deploy -n app-claims-api-dev -g rg-claims-dev --src-path app.zip --type zip
az webapp config appsettings set -n app-claims-api-dev -g rg-claims-dev --settings Key=Value
az webapp config set -n app-claims-api-dev -g rg-claims-dev --always-on true
az webapp update -n app-claims-api-dev -g rg-claims-dev --client-affinity-enabled false --https-only true
az webapp deployment slot create -n app-claims-api-dev -g rg-claims-dev --slot staging
az webapp deployment slot swap   -n app-claims-api-dev -g rg-claims-dev --slot staging --target-slot production
az appservice plan update -n asp-claims-dev -g rg-claims-dev --sku P0V3 --number-of-workers 2
az webapp log tail -n app-claims-api-dev -g rg-claims-dev
az webapp identity assign -n app-claims-api-dev -g rg-claims-dev
```

**Checklist**

- [ ] Linux plan, right tier per environment, 2+ instances in production
- [ ] HTTPS only, TLS 1.2+, FTP disabled, basic-auth publishing disabled
- [ ] Managed identity; no passwords in connection strings; Key Vault references for secrets
- [ ] Always On and health check path configured
- [ ] ARR affinity off for stateless APIs
- [ ] Staging slot with warm-up path and sticky settings reviewed
- [ ] Autoscale with scale-out and scale-in rules
- [ ] Application Insights and diagnostic settings to Log Analytics
- [ ] VNet integration/private endpoints or access restrictions as needed

**Interview questions (short answers)**

1. **What is an App Service plan?** The set of VM instances (size, count, OS, region) that apps run on and that you pay for.
2. **Can several apps share a plan?** Yes; they share its instances and resources.
3. **Scale up vs scale out?** Up = bigger VM size; out = more instances.
4. **What are deployment slots?** Live environments of the same app with their own hostname and settings that can be swapped for zero-downtime releases.
5. **What is a sticky (slot) setting?** A setting that stays with the slot during a swap instead of moving with the code.
6. **How does swap avoid downtime?** It applies target settings, warms up instances, then switches routing.
7. **What does Always On do?** Keeps the app loaded so it is not unloaded when idle.
8. **What does the health check path do?** Removes and replaces instances that keep failing the ping.
9. **How are app settings exposed to .NET?** As environment variables; `__` maps to `:`.
10. **What is ARR affinity and when to disable it?** A cookie that pins a client to an instance; disable for stateless APIs so load is spread evenly.
11. **VNet integration vs private endpoint?** VNet integration is outbound from the app into a VNet; a private endpoint gives the app a private inbound IP.
12. **What is Easy Auth?** Built-in platform authentication that validates users/tokens before requests reach the app.
13. **Why might a container fail ping checks?** It listens on 8080 while the platform expects another port; set `WEBSITES_PORT`.
14. **Can App Service scale to zero?** No; you pay for plan instances even when idle.
15. **What is SNAT exhaustion?** Running out of outbound ports from creating too many outbound connections; fix by reusing `HttpClient` or adding a NAT gateway.
