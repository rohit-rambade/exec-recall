# Azure Developer CLI (azd) & .NET Aspire on Azure

Go from source code to a running Azure environment with one command: what the Azure Developer CLI (`azd`) does, `azure.yaml` and environments, using `azd` with the Claims API, how a .NET Aspire (now branded "Aspire") application maps to Azure resources when deployed to Azure Container Apps, CI setup with `azd pipeline config`, and when to hand-write Bicep instead.

## 1. What azd Is

`az` (Azure CLI) manages individual resources. **`azd` (Azure Developer CLI)** manages an *application*: it knows where your code is, which infrastructure it needs, and how to package and deploy each service.

| Command | What it does |
| --- | --- |
| `azd auth login` | Sign in (separate from `az login`; can reuse the Azure CLI credential if configured) |
| `azd init` | Create `azure.yaml` from a template, or detect an existing app (including Aspire) |
| `azd provision` | Deploy the infrastructure in `infra/` (Bicep or Terraform) |
| `azd deploy` | Package and deploy services' code/containers to the provisioned resources |
| `azd up` | `provision` + `deploy` (and packaging) in one go |
| `azd env new/select/list` | Manage named environments (`dev`, `test`, `prod`) |
| `azd env set KEY value` / `azd env get-values` | Environment variables used as parameters and outputs |
| `azd show` / `azd monitor` | Show endpoints; open Application Insights / dashboards |
| `azd pipeline config` | Create a GitHub Actions or Azure DevOps pipeline with federated credentials |
| `azd down --purge --force` | Delete the environment's resources, and purge soft-deleted Key Vaults etc. |
| `azd hooks run <hook>` | Run lifecycle hooks (`preprovision`, `postdeploy`, ...) |

```mermaid
graph LR
    A["azure.yaml"] --> B["azd provision"]
    C["infra/*.bicep"] --> B
    B --> D["Azure resources"]
    B --> E[".azure/env/.env outputs"]
    E --> F["azd deploy"]
    G["src/ClaimsApi"] --> F
    F --> D
```

`azd` is opinionated: it expects an `infra/` folder, `main.bicep` with `environmentName` and `location` parameters, and resources tagged `azd-service-name` so it knows where each service goes. Commands and features evolve quickly; some (like `azd infra gen`/`azd infra synth`) have been in alpha. Check current Microsoft Learn docs.

## 2. Templates and the awesome-azd Gallery

An **azd template** is a repository with app code, `azure.yaml` and `infra/`. The **awesome-azd** gallery lists Microsoft and community templates (for example ASP.NET Core on App Service, Container Apps with SQL, Functions with Service Bus, AI chat apps). Template quality and maintenance vary; read the Bicep before deploying it.

```bash
azd init --template Azure-Samples/<template-name>   # clone a template from the gallery (name illustrative)
azd init                                            # in an existing repo: detect projects and generate azure.yaml
azd template list                                   # browse templates from the CLI
```

Templates are a fast way to learn a known-good architecture, then copy the parts you need into your own repo.

## 3. azure.yaml and Environments

```yaml
# azure.yaml (repository root)
name: claims-platform
metadata:
  template: claims-platform@0.1.0

services:
  api:
    project: ./src/ClaimsApi
    language: dotnet
    host: containerapp            # or appservice, function, staticwebapp, aks
    docker:
      path: ./Dockerfile          # omit to let azd build with dotnet publish /t:PublishContainer
  portal:
    project: ./portal
    language: js
    host: staticwebapp
    dist: dist/claims-portal/browser

hooks:
  postprovision:
    shell: sh
    run: ./scripts/create-sql-users.sh     # e.g. CREATE USER [id-claims-api] FROM EXTERNAL PROVIDER
```

**Infrastructure conventions**

```bicep
// infra/main.bicep (subscription scope is the azd default for many templates)
targetScope = 'subscription'

@minLength(1)
param environmentName string           // from AZURE_ENV_NAME
param location string                  // from AZURE_LOCATION

var tags = { 'azd-env-name': environmentName }

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: 'rg-claims-${environmentName}'
  location: location
  tags: tags
}

module app 'app.bicep' = {
  name: 'app'
  scope: rg
  params: { environmentName: environmentName, location: location }
}

// Outputs become environment variables in .azure/<env>/.env
output AZURE_CONTAINER_REGISTRY_ENDPOINT string = app.outputs.registryLoginServer
output CLAIMS_API_URL string = app.outputs.apiUrl
```

```json
// infra/main.parameters.json (azd substitutes ${VAR} from the environment)
{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "environmentName": { "value": "${AZURE_ENV_NAME}" },
    "location": { "value": "${AZURE_LOCATION}" }
  }
}
```

Inside `app.bicep`, the Container App carries the tag `'azd-service-name': 'api'` (matching the service name in `azure.yaml`) so `azd deploy` knows which resource gets the `api` image. The Bicep page "Infrastructure as Code with Bicep" shows that tag on `ca-claims-api`.

**Environments**

```bash
azd env new dev                         # creates .azure/dev/.env
azd env set AZURE_LOCATION centralindia
azd env set AZURE_SUBSCRIPTION_ID <subscription-id>
azd up                                  # provisions rg-claims-dev and deploys

azd env new prod
azd env select prod
azd up

azd env list
azd env get-values                      # outputs and settings for the selected environment
```

The `.azure/` folder holds per-environment values; it is git-ignored by default. Keep it that way (it can contain resource names and settings you do not want in source control).

## 4. Using azd with the Claims API

Starting from an existing repository with `src/ClaimsApi`:

```bash
cd claims-platform
azd init                         # "Use code in the current directory"; detects ClaimsApi as a .NET project
                                 # choose Container Apps as host; azure.yaml is generated
azd up                           # prompts for environment name, subscription, region
```

What happens on `azd up`:

1. **Package**: builds the container image for `api` (Dockerfile or .NET SDK container support) and the portal build output.
2. **Provision**: deploys `infra/main.bicep` (Container Apps environment, registry, Log Analytics, App Insights, identity, and whatever else you add: SQL, Storage, Service Bus, Key Vault).
3. **Deploy**: pushes the image to the registry and updates `ca-claims-api`; uploads the portal to Static Web Apps.
4. Prints endpoints: `CLAIMS_API_URL=https://ca-claims-api.<hash>.centralindia.azurecontainerapps.io`.

If `infra/` does not exist, `azd` can generate it for some app types (and in-memory for Aspire apps). For the Claims platform, the generated Bicep is a starting point: you add SQL with Entra-only auth, Service Bus with `disableLocalAuth`, role assignments and private networking as the platform requires.

**Day-to-day loop**

```bash
# change code only
azd deploy api                   # rebuild and redeploy just the API (no infra changes)

# change Bicep only
azd provision --preview          # what-if style preview (check support in your azd version)
azd provision

# done with a test environment
azd down --purge --force         # deletes everything, including soft-deleted Key Vaults
```

`--purge` matters: without it, a soft-deleted Key Vault keeps its name reserved, and the next `azd up` with the same name fails.

## 5. .NET Aspire Recap

**.NET Aspire** (rebranded simply "Aspire" around version 13, with a broader polyglot focus; check current docs for naming) is an opinionated stack for building and running distributed .NET applications. The Web API page "Microservices with .NET Aspire" covers it in depth. The pieces that matter for Azure:

| Piece | Role |
| --- | --- |
| **AppHost** project | C# code that models the application: projects, containers, Azure resources, and their references |
| **ServiceDefaults** project | Shared `AddServiceDefaults()`: OpenTelemetry, health checks (`/health`, `/alive`), service discovery, HTTP resilience |
| **Integrations** | Hosting packages (`Aspire.Hosting.Azure.Sql`, ...) for the AppHost; client packages (`Aspire.Microsoft.EntityFrameworkCore.SqlServer`, ...) for services |
| **Dashboard** | Logs, traces, metrics and resource status during local runs (and optionally in Azure) |
| **Manifest / publishers** | Describe the app so tools like `azd` (or `aspire publish`/`aspire deploy`) can deploy it |

**AppHost for the Claims platform**

```csharp
// ClaimsPlatform.AppHost/AppHost.cs
var builder = DistributedApplication.CreateBuilder(args);

// Azure resources; locally they run as containers/emulators, in Azure they are real services
var sql = builder.AddAzureSqlServer("sql")
                 .RunAsContainer()                 // SQL Server container locally
                 .AddDatabase("TechNotesDb");

var cache = builder.AddAzureRedis("cache")         // API names differ by version (Azure Managed Redis hosting is newer)
                   .RunAsContainer();

var messaging = builder.AddAzureServiceBus("messaging")
                       .RunAsEmulator();
messaging.AddServiceBusQueue("claim-approved");

var storage = builder.AddAzureStorage("storage")
                     .RunAsEmulator();             // Azurite locally
var blobs = storage.AddBlobs("blobs");

var api = builder.AddProject<Projects.ClaimsApi>("claimsapi")
                 .WithReference(sql).WaitFor(sql)
                 .WithReference(cache)
                 .WithReference(messaging)
                 .WithReference(blobs)
                 .WithExternalHttpEndpoints();

builder.AddProject<Projects.ClaimsNotifier>("notifier")     // worker reacting to ClaimApproved
       .WithReference(messaging);

builder.AddNpmApp("portal", "../portal")                     // JavaScript hosting API names vary by version
       .WithReference(api)
       .WithHttpEndpoint(env: "PORT")
       .WithExternalHttpEndpoints();

builder.Build().Run();
```

**Claims API with client integrations**

```csharp
var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults();

builder.AddSqlServerDbContext<ClaimsDbContext>("TechNotesDb");   // connection from the AppHost reference
builder.AddRedisDistributedCache("cache");
builder.AddAzureServiceBusClient("messaging");
builder.AddAzureBlobServiceClient("blobs");                     // method names may differ across versions

var app = builder.Build();
app.MapDefaultEndpoints();
```

The same code runs locally (containers, emulators, connection strings injected by the AppHost) and in Azure (managed identity, endpoints injected as environment variables). No `if (IsDevelopment)` branches for infrastructure.

Hosting and client integration method names have changed across Aspire releases (for example queue/topic APIs on Service Bus and Redis vs Azure Managed Redis). Treat the snippets as shape, and check the docs for your version.

## 6. Deploying an Aspire App to Azure Container Apps with azd

```bash
cd ClaimsPlatform                # solution folder containing the AppHost
azd init                         # detects the Aspire AppHost; asks which services get public endpoints
azd up                           # provisions and deploys
```

`azd` runs the AppHost in "publish" mode to get the application model, generates Bicep (in memory, or on disk with `azd infra gen`/`azd infra synth` depending on version), provisions, builds container images for each project, pushes them to Azure Container Registry, and creates one Container App per project.

**How resources map**

| AppHost resource | Local run | In Azure (`azd up`) |
| --- | --- | --- |
| `AddProject<ClaimsApi>` | Process on your machine | Container App `claimsapi` in a Container Apps environment |
| `AddAzureSqlServer(...).AddDatabase("TechNotesDb")` | SQL Server container (`RunAsContainer`) | Azure SQL server (Entra-only auth) + database; app identity granted access |
| `AddAzureRedis("cache")` | Redis container | Azure Cache for Redis / Azure Managed Redis (depends on API and version) |
| `AddAzureServiceBus("messaging")` | Service Bus emulator | Service Bus namespace + `claim-approved` queue; role assignment for the app identity |
| `AddAzureStorage("storage").AddBlobs(...)` | Azurite | Storage account; Blob Data roles for the app identity |
| `AddRedis`, `AddPostgres` (non-Azure) | Container | Container App running that container (not a managed service, think about persistence) |
| `AddParameter("x", secret: true)` | User secrets / prompt | Prompted by `azd`, stored as a Container App secret |
| Dashboard | Local dashboard | Aspire dashboard component in the Container Apps environment |
| Implicit | n/a | Container Apps environment, ACR, Log Analytics, managed identity |

`WithReference` becomes environment variables (`ConnectionStrings__TechNotesDb`, service discovery URLs) on the Container App, and role assignments for managed identity where the integration supports it.

**Customising the generated infrastructure from C#**

```csharp
var messaging = builder.AddAzureServiceBus("messaging")
    .ConfigureInfrastructure(infra =>
    {
        var ns = infra.GetProvisionableResources()
                      .OfType<Azure.Provisioning.ServiceBus.ServiceBusNamespace>()
                      .Single();
        ns.Sku = new() { Name = Azure.Provisioning.ServiceBus.ServiceBusSkuName.Premium };
        ns.Tags.Add("app", "claims");
    });
```

`ConfigureInfrastructure` uses the `Azure.Provisioning` libraries to tweak generated resources (SKU, tags, properties). For larger changes, generate the Bicep to disk and own it.

## 7. Aspire Dashboard in Azure

When deployed with `azd`, the Container Apps environment can host the **Aspire dashboard** (a Container Apps component). It shows the same structured logs, traces and metrics as locally, which is handy for dev and test environments.

- Access is protected by Entra ID (users with appropriate roles on the environment). Check current docs for the exact access model.
- It keeps telemetry in memory for a limited window; it is **not** a replacement for Application Insights/Azure Monitor (see "Application Insights & Azure Monitor").
- ServiceDefaults can export to both: OTLP to the dashboard and `UseAzureMonitor()` to Application Insights when `APPLICATIONINSIGHTS_CONNECTION_STRING` is set.

```csharp
// ServiceDefaults/Extensions.cs (excerpt)
if (!string.IsNullOrEmpty(builder.Configuration["APPLICATIONINSIGHTS_CONNECTION_STRING"]))
{
    builder.Services.AddOpenTelemetry().UseAzureMonitor();   // Azure.Monitor.OpenTelemetry.AspNetCore
}
```

## 8. CI/CD with azd pipeline config

```bash
azd pipeline config                        # GitHub Actions by default
azd pipeline config --provider azdo        # Azure DevOps
```

It:

1. Creates (or reuses) an identity and adds **federated credentials** for the repository (no secrets).
2. Assigns roles on the subscription or resource group so the pipeline can provision.
3. Sets repository variables (`AZURE_ENV_NAME`, `AZURE_LOCATION`, `AZURE_SUBSCRIPTION_ID`, `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`).
4. Pushes a workflow (from `.github/workflows/azure-dev.yml` in the template) if needed.

```yaml
# .github/workflows/azure-dev.yml (typical shape)
on:
  push: { branches: [main] }
  workflow_dispatch:
permissions: { id-token: write, contents: read }
jobs:
  build:
    runs-on: ubuntu-latest
    env:
      AZURE_CLIENT_ID: ${{ vars.AZURE_CLIENT_ID }}
      AZURE_TENANT_ID: ${{ vars.AZURE_TENANT_ID }}
      AZURE_SUBSCRIPTION_ID: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      AZURE_ENV_NAME: ${{ vars.AZURE_ENV_NAME }}
      AZURE_LOCATION: ${{ vars.AZURE_LOCATION }}
    steps:
      - uses: actions/checkout@v4
      - uses: Azure/setup-azd@v2
      - uses: actions/setup-dotnet@v4
        with: { dotnet-version: '10.0.x' }
      - run: azd auth login --client-id "$AZURE_CLIENT_ID" --federated-credential-provider github --tenant-id "$AZURE_TENANT_ID"
      - run: azd provision --no-prompt
      - run: azd deploy --no-prompt
```

The role it assigns by default can be broad (for example Contributor plus role-assignment rights at subscription scope). Review and narrow it for production, add tests and approvals, and see "CI/CD with GitHub Actions & Azure DevOps" for a fuller pipeline.

## 9. Limitations and When to Hand-Write Bicep

| azd / Aspire is great for | Hand-written Bicep (or Terraform) is better when |
| --- | --- |
| Getting a new app running in Azure in minutes | A platform team owns networking, hub-spoke VNets, private DNS, firewalls |
| Dev/test and per-developer environments | Strict naming, tagging and policy requirements across many apps |
| Aspire apps on Container Apps | You need App Service slots, AKS, APIM or services `azd`/Aspire does not model well |
| Small teams wanting one tool for provision + deploy | Separate infra and app pipelines with different approvers |
| Learning a reference architecture from a template | Zone redundancy, multi-region, failover groups, private endpoints everywhere |
| | Long-lived production where you must read and review every resource property |

**Common path:** start with `azd up` and generated Bicep, then run `azd infra gen` (or equivalent) to write the Bicep to `infra/`, commit it, and evolve it by hand. `azd` keeps working with your own Bicep as long as you keep the conventions (`environmentName`, `location`, `azd-service-name` tags, outputs).

**Other limitations to know**

- Generated infrastructure defaults may favour simplicity (public endpoints, basic SKUs). Review security settings before production.
- Version churn: azd, Aspire and their generated output change frequently; pin tool versions in CI.
- Non-Azure containers (e.g. `AddRedis`, `AddPostgres`) deployed as Container Apps are not managed databases: no automated backups or HA by default.
- Database schema migrations are still your job (a migration service project, a hook, or a pipeline step).

## 10. Common Mistakes

| Mistake | Fix |
| --- | --- |
| `azd down` without `--purge`, then `azd up` fails on the Key Vault name | Use `--purge`, or recover/purge the soft-deleted vault |
| Committing `.azure/` | Keep it git-ignored |
| Service name in `azure.yaml` does not match `azd-service-name` tag | Make them identical |
| Running production from a developer laptop with `azd up` | Use `azd pipeline config` and approvals |
| Treating the Aspire dashboard as production monitoring | Export to Application Insights |
| Using `AddRedis` in Azure and expecting a managed cache | Use the Azure-specific integration (`AddAzureRedis`/managed Redis) |
| Accepting the broad default pipeline role in production | Narrow scope and roles |

## 11. Practice

1. **First azd up.** Run `azd init` in the Claims API repo, choose Container Apps, and `azd up` into a `dev` environment. Find the outputs in `.azure/dev/.env`.
2. **Two environments.** Create `test` with `azd env new test`, deploy it to another region, and compare resource group names. Then `azd down --purge --force` it.
3. **Aspire AppHost.** Add an AppHost with Azure SQL (`RunAsContainer`), Service Bus (`RunAsEmulator`) and Blob storage (`RunAsEmulator`). Run it locally and check the dashboard.
   *Hint:* the Claims API uses `AddSqlServerDbContext`, `AddAzureServiceBusClient`, `AddAzureBlobServiceClient`.
4. **Deploy Aspire.** `azd up` the Aspire app and list which Azure resources were created and which role assignments the app identity received.
5. **Own the infrastructure.** Generate the Bicep to disk, add a tag and change the Service Bus SKU, and redeploy with `azd provision`.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `azd` is application-centric: `azure.yaml` + `infra/` + services; `azd up` = package + provision + deploy.
- Environments (`azd env new`) store parameters and outputs in `.azure/<env>/.env`.
- `azd` finds deploy targets via `azd-service-name` tags; `main.bicep` takes `environmentName` and `location`.
- `azd down --purge` avoids soft-delete name conflicts.
- Aspire's AppHost models projects and Azure resources; locally they run as containers/emulators, in Azure as managed services with managed identity.
- `azd` deploys Aspire apps to Container Apps, generating Bicep from the app model; `ConfigureInfrastructure` customises it.
- The Aspire dashboard can run in Container Apps but does not replace Application Insights.
- `azd pipeline config` sets up federated credentials and a workflow; review the roles it grants.
- Hand-write (or take ownership of) Bicep for complex networking, reliability and governance needs.

**Cheat sheet**

```bash
azd auth login
azd init                                   # or: azd init --template <repo>
azd env new dev && azd env set AZURE_LOCATION centralindia
azd up
azd provision                              # infra only
azd deploy api                             # one service only
azd env list && azd env get-values
azd show
azd monitor --overview
azd pipeline config --provider github
azd down --purge --force
```

```csharp
var sql = builder.AddAzureSqlServer("sql").RunAsContainer().AddDatabase("TechNotesDb");
var sb  = builder.AddAzureServiceBus("messaging").RunAsEmulator();
var blobs = builder.AddAzureStorage("storage").RunAsEmulator().AddBlobs("blobs");
builder.AddProject<Projects.ClaimsApi>("claimsapi").WithReference(sql).WithReference(sb).WithReference(blobs).WaitFor(sql);
```

**Checklist**

- [ ] `azure.yaml` service names match `azd-service-name` tags
- [ ] `.azure/` is git-ignored
- [ ] Separate azd environments per stage; production deployed by pipeline only
- [ ] Generated Bicep reviewed for security (public access, auth, SKUs)
- [ ] Database migrations handled (hook, migration project or pipeline step)
- [ ] Application Insights receives telemetry in Azure, not just the dashboard
- [ ] Pipeline identity roles narrowed after `azd pipeline config`
- [ ] Test environments removed with `azd down --purge --force`
- [ ] azd and Aspire versions pinned in CI

**Interview questions (short answers)**

1. **What is `azd`?** The Azure Developer CLI: an application-centric tool that provisions infrastructure from `infra/` and deploys code defined in `azure.yaml`.
2. **`az` vs `azd`?** `az` manages individual Azure resources; `azd` manages the whole app lifecycle (init, provision, deploy, pipeline, down).
3. **What does `azd up` do?** Packages services, provisions infrastructure and deploys code in one command.
4. **What is `azure.yaml`?** The project manifest listing services, their source paths, languages and hosts, plus hooks.
5. **How does azd know which resource to deploy a service to?** By the `azd-service-name` tag on the target resource.
6. **What is an azd environment?** A named set of settings and outputs (`.azure/<name>/.env`) so the same app can be deployed to dev, test and prod.
7. **Why `azd down --purge`?** To permanently delete soft-deleted resources like Key Vaults so names can be reused.
8. **What is the Aspire AppHost?** A C# project that models the distributed app's projects, containers and Azure resources and their references.
9. **What does ServiceDefaults provide?** OpenTelemetry, health endpoints, service discovery and HTTP resilience defaults for every service.
10. **How does an Aspire app deploy to Azure with azd?** azd reads the app model, generates Bicep, provisions Azure resources (Container Apps, SQL, Service Bus, Storage) and deploys each project as a Container App.
11. **What does `RunAsEmulator`/`RunAsContainer` mean?** Use a local emulator or container during development while still provisioning the real Azure service when deployed.
12. **Is the Aspire dashboard enough for production?** No; it keeps limited in-memory telemetry. Use Application Insights/Azure Monitor.
13. **What does `azd pipeline config` set up?** Federated credentials, role assignments, repository variables and a CI/CD workflow.
14. **When would you hand-write Bicep instead?** For complex networking, governance, multi-region reliability, or services the tools do not model well.
15. **How do you customise Aspire-generated infrastructure?** `ConfigureInfrastructure` with `Azure.Provisioning`, or generate the Bicep to disk and edit it.
