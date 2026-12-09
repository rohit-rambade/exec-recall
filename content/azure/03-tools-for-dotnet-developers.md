# Tools for .NET Developers

The toolbox for building .NET apps on Azure: the Azure CLI and Azure Developer CLI, Visual Studio and VS Code tooling, the Azure SDK for .NET and its conventions, `DefaultAzureCredential` and how its credential chain works, registering clients with `AddAzureClients`, local emulators (Azurite, Cosmos DB emulator), Storage Explorer, Kudu and the Microsoft Learn sandbox.

## 1. Azure CLI

The **Azure CLI** (`az`) is a cross-platform command-line tool for everything in Azure. It is the tool used in most examples in this section and in CI pipelines.

**Install**

```bash
# Windows
winget install --exact --id Microsoft.AzureCLI
# macOS
brew install azure-cli
# Linux (Debian/Ubuntu): use Microsoft's install script or package repo, see the docs
az version
az upgrade                      # update the CLI itself
```

**Sign in and choose a subscription**

```bash
az login                                    # opens a browser; shows a subscription picker in recent versions
az login --tenant <tenant-id>               # a specific tenant (common with guest accounts)
az login --use-device-code                  # when no browser is available (SSH, containers)

az account list -o table                    # all subscriptions you can see
az account set --subscription "Claims Non-Prod"
az account show --query "{sub:name, id:id, user:user.name}" -o table
az logout
```

**Getting the most out of it**

| Feature | Example | Why |
| --- | --- | --- |
| Output formats | `-o table`, `-o json`, `-o tsv`, `-o yaml` | `tsv` is ideal for capturing values in scripts |
| JMESPath queries | `--query "[].{name:name, state:state}"` | Filter and reshape output |
| Defaults | `az config set defaults.group=rg-claims-dev defaults.location=centralindia` | Skip `-g`/`-l` while experimenting |
| Help | `az webapp create --help`, `az find "webapp deploy"` | Examples for each command |
| Extensions | `az extension add -n containerapp` | Newer services ship as extensions; many auto-install on first use |
| Interactive | `az interactive` | Autocomplete and inline docs |
| Raw REST | `az rest --method get --url https://management.azure.com/...` | Call any ARM or Graph API with your login |

```bash
# Capture a value in bash
APP_ID=$(az webapp show -g rg-claims-dev -n app-claims-api-dev --query id -o tsv)
echo $APP_ID
```

**Your CLI login is also a credential for your .NET code**: `AzureCliCredential` (part of `DefaultAzureCredential`) asks `az` for a token, so code running locally can use your identity.

## 2. Azure Developer CLI (azd)

The **Azure Developer CLI** (`azd`) is a higher-level, developer-focused tool: it provisions infrastructure (Bicep or Terraform) and deploys code in one command, based on an `azure.yaml` project file and templates.

```bash
winget install microsoft.azd                # or brew install azd
azd auth login
azd init                                    # from your existing project, or: azd init -t <template>
azd up                                      # provision + deploy
azd deploy                                  # code only
azd env new claims-dev                      # separate environments
azd down --purge                            # delete everything (and purge soft-deleted Key Vaults)
```

```yaml
# azure.yaml (simplified)
name: claims-platform
services:
  api:
    project: ./src/ClaimsApi
    language: dotnet
    host: containerapp
  notifications:
    project: ./src/ClaimsNotifications
    language: dotnet
    host: function
```

| `az` | `azd` |
| --- | --- |
| Every Azure operation, fine-grained | Developer workflow: init, provision, deploy, monitor |
| Imperative commands | Project-centric (`azure.yaml` + `infra/` folder) |
| Scripts and admin tasks | Getting an app plus infrastructure running fast; CI pipeline generation (`azd pipeline config`) |

`azd` also understands **.NET Aspire** app hosts and can deploy them to Container Apps. Full details in "Azure Developer CLI (azd) & .NET Aspire on Azure".

## 3. Visual Studio and VS Code

### Visual Studio

| Feature | What it does | Use for |
| --- | --- | --- |
| **Azure development workload** | Installs Azure SDKs, Functions tooling, emulators | Install it once |
| **Publish** (right-click project > Publish) | Wizard to deploy to App Service, Container Apps, Functions, Container Registry; can generate a GitHub Actions workflow | Quick first deployment; prefer CI/CD afterwards |
| **Connected Services** | Adds dependencies (SQL, Storage, Key Vault, Service Bus, App Configuration) with local emulator or Azure options, adds packages and config | Wiring local dev quickly |
| **Azure Service Authentication** (Tools > Options) | The account Visual Studio uses for `VisualStudioCredential` | Make sure it is the account that has data-plane RBAC roles |
| **Cloud Explorer replacement** | Use the portal, Storage Explorer or VS Code extensions | Cloud Explorer was retired |
| **Functions tooling** | Templates, local runtime, debugging | Developing `func-claims-dev` |
| **.NET Aspire tooling** | App host templates, dashboard, publish to Azure | Multi-service local orchestration |

**Common gotcha:** the API works with `dotnet run` but gets a 403 in Visual Studio. Visual Studio is signed in with a different account (or tenant) than your CLI. Check *Tools > Options > Azure Service Authentication*.

### VS Code

Useful extensions (names change; search the marketplace):

| Extension | Purpose |
| --- | --- |
| **Azure Resources** (part of the Azure Tools pack) | Browse subscriptions and resources, sign in |
| **Azure App Service** | Deploy and stream logs for web apps |
| **Azure Functions** | Create, run, debug and deploy functions |
| **Azure Container Apps** | Deploy and manage container apps |
| **Azure Storage** | Browse blobs, queues and tables (including Azurite) |
| **Bicep** | IntelliSense, validation and visualiser for `.bicep` files |
| **Azurite** | Run the storage emulator from VS Code |
| **C# Dev Kit** | .NET development in VS Code |
| **GitHub Copilot for Azure** | Chat-based help with Azure resources (check availability) |

## 4. Azure SDK for .NET

The modern Azure SDK for .NET follows one design across all services. Learn the pattern once.

**Package naming**

| Package | Purpose |
| --- | --- |
| `Azure.Identity` | Credentials (`DefaultAzureCredential`, `ManagedIdentityCredential`...) |
| `Azure.Storage.Blobs` | Blob data plane |
| `Azure.Messaging.ServiceBus` | Service Bus send/receive |
| `Azure.Security.KeyVault.Secrets` / `.Keys` / `.Certificates` | Key Vault data plane |
| `Microsoft.Azure.Cosmos` | Cosmos DB (an exception to the naming pattern) |
| `Azure.Data.AppConfiguration` | App Configuration |
| `Azure.Monitor.OpenTelemetry.AspNetCore` | Application Insights via OpenTelemetry |
| `Azure.ResourceManager.*` | Management (control plane) SDK, e.g. create resources from code |
| `Microsoft.Extensions.Azure` | DI registration for Azure clients |
| `Azure.Extensions.AspNetCore.Configuration.Secrets` | Key Vault configuration provider |

Old packages named `Microsoft.Azure.*` or `WindowsAzure.*` (e.g. `WindowsAzure.Storage`, `Microsoft.Azure.ServiceBus`) are legacy and deprecated; migrate to `Azure.*`.

**Common design**

```csharp
using Azure;
using Azure.Identity;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;

// 1. A client per service (or sub-resource), created with an endpoint + credential
var serviceClient = new BlobServiceClient(
    new Uri("https://stclaimsdocsdev.blob.core.windows.net"),
    new DefaultAzureCredential());

// 2. Sub-clients navigate the hierarchy
BlobContainerClient container = serviceClient.GetBlobContainerClient("claim-documents");
BlobClient blob = container.GetBlobClient("1002/discharge-summary.pdf");

// 3. Every operation has sync and async versions; use async in ASP.NET Core
Response<BlobContentInfo> result = await blob.UploadAsync(File.OpenRead("discharge-summary.pdf"), overwrite: true);
Console.WriteLine(result.Value.ETag);                       // Response<T>.Value is the model
Console.WriteLine(result.GetRawResponse().Status);          // raw HTTP response if needed

// 4. Paging is an async sequence
await foreach (BlobItem item in container.GetBlobsAsync(prefix: "1002/"))
    Console.WriteLine(item.Name);

// 5. Errors are RequestFailedException with status and error code
try
{
    await container.GetBlobClient("missing.pdf").DownloadContentAsync();
}
catch (RequestFailedException ex) when (ex.Status == 404)
{
    Console.WriteLine($"Not found: {ex.ErrorCode}");        // BlobNotFound
}
```

| Convention | Detail |
| --- | --- |
| **Clients are thread-safe** | Create once and reuse (singleton); don't create per request |
| **Options** | Each client has an options type (`BlobClientOptions`, `ServiceBusClientOptions`) for retries, transport, diagnostics, API version |
| **Built-in retries** | Exponential back-off on transient failures (408, 429, 500, 502, 503, 504) by default |
| **Long-running operations** | Methods returning `Operation<T>`; `WaitUntil.Completed` or poll |
| **Diagnostics** | Distributed tracing via `ActivitySource`, logging via `AzureEventSourceListener` or `Microsoft.Extensions.Azure` |
| **Mockable** | Clients have protected constructors and virtual methods; `*ModelFactory` builds response models for tests |

**Configuring retries**

```csharp
var options = new BlobClientOptions
{
    Retry =
    {
        Mode = Azure.Core.RetryMode.Exponential,
        MaxRetries = 5,
        Delay = TimeSpan.FromMilliseconds(800),
        MaxDelay = TimeSpan.FromSeconds(10),
        NetworkTimeout = TimeSpan.FromSeconds(100)
    }
};
var client = new BlobServiceClient(new Uri("https://stclaimsdocsdev.blob.core.windows.net"),
                                   new DefaultAzureCredential(), options);
```

## 5. Azure.Identity and DefaultAzureCredential

`Azure.Identity` provides `TokenCredential` implementations that get Entra ID tokens. Every `Azure.*` client accepts a `TokenCredential`, so the same code authenticates as **you** on your laptop and as a **managed identity** in Azure, with no secrets.

### The credential chain

`DefaultAzureCredential` tries credentials in order and uses the first that works. The order (check current docs; it evolves between versions) is roughly:

```mermaid
graph TD
  A["EnvironmentCredential (AZURE_CLIENT_ID + secret/cert env vars)"] --> B["WorkloadIdentityCredential (AKS, federated token file)"]
  B --> C["ManagedIdentityCredential (App Service, Functions, Container Apps, VMs)"]
  C --> D["VisualStudioCredential"]
  D --> E["VisualStudioCodeCredential"]
  E --> F["AzureCliCredential (az login)"]
  F --> G["AzurePowerShellCredential"]
  G --> H["AzureDeveloperCliCredential (azd auth login)"]
  H --> I["InteractiveBrowserCredential (disabled by default)"]
```

| Where the code runs | Credential that succeeds | Identity used |
| --- | --- | --- |
| Your laptop in Visual Studio | `VisualStudioCredential` | Your Entra user |
| Your laptop with `dotnet run` | `AzureCliCredential` (after `az login`) | Your Entra user |
| App Service / Functions / Container Apps | `ManagedIdentityCredential` | The app's managed identity |
| AKS with workload identity | `WorkloadIdentityCredential` | The federated managed identity |
| GitHub Actions after `azure/login` with OIDC | `AzureCliCredential` or `EnvironmentCredential` | The pipeline's identity |

**Because you are the identity locally, you need the same data-plane roles the app has** (e.g. Storage Blob Data Contributor on `stclaimsdocsdev`). Being `Owner` of the subscription is not enough for data-plane access. See "Managed Identities & Azure RBAC".

### Production guidance

`DefaultAzureCredential` is convenient but probing several credentials costs startup time and can pick an unexpected identity. Common approaches:

```csharp
using Azure.Core;
using Azure.Identity;

TokenCredential credential = builder.Environment.IsDevelopment()
    ? new DefaultAzureCredential()                                   // developer tools locally
    : new ManagedIdentityCredential(
        ManagedIdentityId.FromUserAssignedClientId(builder.Configuration["AzureClientId"]!));
// Older versions: new ManagedIdentityCredential(clientId: "<client-id>")

// Or keep DefaultAzureCredential but tell it which user-assigned identity to use
var dac = new DefaultAzureCredential(new DefaultAzureCredentialOptions
{
    ManagedIdentityClientId = builder.Configuration["AzureClientId"],  // id-claims-api
    ExcludeInteractiveBrowserCredential = true
});
```

Newer `Azure.Identity` versions also let you restrict `DefaultAzureCredential` via the `AZURE_TOKEN_CREDENTIALS` environment variable (e.g. `dev` or `prod`, or one named credential). Check the docs for your package version.

**Other credentials you will meet:** `ChainedTokenCredential` (build your own chain), `ClientSecretCredential` and `ClientCertificateCredential` (service principals outside Azure; prefer certificates or federation over secrets), `InteractiveBrowserCredential`, `DeviceCodeCredential`, `AzurePipelinesCredential`.

**Debugging which credential was used**

```csharp
using Azure.Core.Diagnostics;
using var listener = AzureEventSourceListener.CreateConsoleLogger(System.Diagnostics.Tracing.EventLevel.Informational);
// Logs show each credential attempt and which one succeeded
```

## 6. Microsoft.Extensions.Azure: AddAzureClients

`Microsoft.Extensions.Azure` registers Azure clients in ASP.NET Core dependency injection with configuration binding, a shared credential, logging and named clients.

```bash
dotnet add package Microsoft.Extensions.Azure
dotnet add package Azure.Identity
dotnet add package Azure.Storage.Blobs
dotnet add package Azure.Messaging.ServiceBus
dotnet add package Azure.Security.KeyVault.Secrets
```

```json
{
  "AzureClientId": "<id-claims-api-client-id>",
  "ClaimDocuments": { "ServiceUri": "https://stclaimsdocsdev.blob.core.windows.net" },
  "ServiceBus": { "FullyQualifiedNamespace": "sb-claims-dev.servicebus.windows.net" },
  "KeyVault": { "VaultUri": "https://kv-claims-dev.vault.azure.net/" }
}
```

```csharp
using Azure.Identity;
using Microsoft.Extensions.Azure;

builder.Services.AddAzureClients(clients =>
{
    // One credential for all clients
    clients.UseCredential(new DefaultAzureCredential(new DefaultAzureCredentialOptions
    {
        ManagedIdentityClientId = builder.Configuration["AzureClientId"]
    }));

    // Bind from configuration (ServiceUri, VaultUri, FullyQualifiedNamespace)
    clients.AddBlobServiceClient(builder.Configuration.GetSection("ClaimDocuments"));
    clients.AddSecretClient(builder.Configuration.GetSection("KeyVault"));
    clients.AddServiceBusClientWithNamespace(builder.Configuration["ServiceBus:FullyQualifiedNamespace"]);

    // Defaults for every client
    clients.ConfigureDefaults(o => o.Retry.MaxRetries = 5);
});

// Consume via DI
public class ClaimDocumentService(BlobServiceClient blobs)
{
    private readonly BlobContainerClient _container = blobs.GetBlobContainerClient("claim-documents");

    public async Task UploadAsync(int claimId, string fileName, Stream content, CancellationToken ct)
        => await _container.GetBlobClient($"{claimId}/{fileName}").UploadAsync(content, overwrite: true, ct);
}
```

**Named clients** (two storage accounts, for example): `clients.AddBlobServiceClient(...).WithName("archive")`, then inject `IAzureClientFactory<BlobServiceClient>` and call `CreateClient("archive")`. Azure SDK logs flow into `ILogger` automatically when you use `AddAzureClients`.

**.NET Aspire alternative:** Aspire client integrations (`builder.AddAzureBlobClient("blobs")`) register the same clients plus health checks and telemetry; see "Azure Developer CLI (azd) & .NET Aspire on Azure".

## 7. Local Development: Azurite and the Cosmos DB Emulator

### Azurite (Storage emulator)

**Azurite** emulates Blob, Queue and Table storage locally. It is open source, runs on Node or Docker, and is included with Visual Studio.

```bash
docker run -d -p 10000:10000 -p 10001:10001 -p 10002:10002 \
  mcr.microsoft.com/azure-storage/azurite
# or: npm install -g azurite && azurite --location ./azurite-data
```

```json
{
  "ConnectionStrings": {
    "ClaimDocuments": "UseDevelopmentStorage=true"
  }
}
```

```csharp
// Development: Azurite via connection string. Azure: endpoint + managed identity.
BlobServiceClient blobs = builder.Environment.IsDevelopment()
    ? new BlobServiceClient(builder.Configuration.GetConnectionString("ClaimDocuments"))
    : new BlobServiceClient(new Uri(builder.Configuration["ClaimDocuments:ServiceUri"]!), new DefaultAzureCredential());
```

`UseDevelopmentStorage=true` uses Azurite's well-known development account and key, which are published and only work against the emulator. Azure Functions also uses Azurite for `AzureWebJobsStorage` locally (`local.settings.json`).

### Cosmos DB emulator

Emulates the Cosmos DB NoSQL API locally (Windows installer, or a Linux Docker image; a newer Linux-based emulator is in preview at the time of writing, check docs). It uses a well-known emulator key and a self-signed certificate. Some features and consistency levels differ from the cloud service.

### Other local options

| Service | Local option |
| --- | --- |
| Azure SQL | SQL Server in Docker or LocalDB (same T-SQL engine; Entra auth differs) |
| Service Bus | Service Bus emulator (Docker; check current status and limits) or a dev namespace in Azure |
| Redis | `redis` Docker image |
| Key Vault | User secrets locally; no official emulator |
| Functions | Azure Functions Core Tools (`func start`) |
| Everything together | .NET Aspire app host can run emulators as containers |

## 8. Azure Storage Explorer

A free desktop app (Windows, macOS, Linux) to browse and manage storage accounts, Azurite, and Cosmos DB (limited): upload/download blobs, view queue messages, edit table entities, manage access policies and generate SAS tokens, and view soft-deleted blobs. Sign in with your Entra account so it uses RBAC (data-plane roles) rather than account keys.

## 9. Kudu / SCM Site Basics

Every App Service and Function app on Windows and Linux has a companion **Kudu** (SCM) site at `https://<app-name>.scm.azurewebsites.net` (newer apps may use a unique default hostname with a region suffix; the portal's "Advanced Tools" link gives the right URL).

| Kudu feature | Use |
| --- | --- |
| Environment page | See environment variables, app settings, server info |
| Debug console / SSH | Browse `/home/site/wwwroot`, check deployed files, run commands |
| Log stream | Live application logs |
| Process explorer (Windows) | Memory/CPU per process, create dumps |
| Deployment endpoints | Zip deploy (`/api/zipdeploy`), deployment history |

Access requires Entra sign-in with rights on the app. **Basic authentication** (publish profile username/password) for SCM and FTP should be disabled; use Entra ID or OIDC-based deployment. See "Azure App Service".

## 10. Microsoft Learn Sandbox and Other Learning Resources

- **Microsoft Learn sandbox:** some Learn modules activate a free temporary subscription with a "concierge" resource group. It expires after a few hours and limits what you can create (check the module). Zero cost and zero clean-up.
- **Azure Samples** and **Azure Developer CLI templates** on GitHub for reference architectures.
- **Azure SDK for .NET docs** list every package with samples and migration guides from legacy libraries.
- **Azure Updates** page and the Azure SDK release notes for what changed this month.

## 11. Practice

1. **CLI setup.** Install the CLI, sign in, list subscriptions, set your default subscription and set `defaults.group=rg-claims-dev`. Then create a storage account without `-g` and confirm it landed in `rg-claims-dev`.
   *Hint:* `az config set defaults.group=rg-claims-dev`; `az config get defaults` shows what is set; `az config unset defaults.group` removes it so later scripts do not silently target the wrong group.
2. **Which credential?** Write a console app that creates `new DefaultAzureCredential()`, calls `GetTokenAsync` for `https://storage.azure.com/.default`, and logs with `AzureEventSourceListener`. Run it after `az login`, then after `az logout`, and compare which credential succeeds.
   *Hint:* `await cred.GetTokenAsync(new TokenRequestContext(new[] { "https://storage.azure.com/.default" }));`
3. **Azurite round trip.** Run Azurite in Docker, create `claim-documents`, upload `1007/bill.pdf` for claim 1007 (Kavya Nair) from C# using `UseDevelopmentStorage=true`, and view it in Storage Explorer.
4. **DI registration.** Register `BlobServiceClient` and `ServiceBusClient` with `AddAzureClients`, reading endpoints from `appsettings.json`, and inject them into a minimal API endpoint `POST /claims/{id}/documents`.
5. **403 drill.** Point the app at a real `stclaimsdocsdev` without giving yourself a data role; observe the `AuthorizationPermissionMismatch` 403, then assign Storage Blob Data Contributor and retry after a few minutes.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `az` does everything; `azd` gives a provision-and-deploy developer workflow from `azure.yaml`.
- Visual Studio Publish and Connected Services are good for first steps; use CI/CD for real deployments.
- Use `Azure.*` packages; `Microsoft.Azure.*`/`WindowsAzure.*` storage and Service Bus packages are legacy.
- SDK clients are thread-safe: create once, reuse; they retry transient errors by default.
- `DefaultAzureCredential` = your dev login locally, managed identity in Azure; same code, no secrets.
- Locally you are the identity, so you need the data-plane roles too.
- In production, consider a specific credential (`ManagedIdentityCredential`) or restrict the chain.
- `AddAzureClients` registers clients in DI with a shared credential and config binding.
- Azurite and the Cosmos DB emulator let you develop offline; emulator keys are well-known and local-only.
- Kudu is the App Service diagnostics site; disable basic auth publishing credentials.

**Cheat sheet**

```bash
az login && az account set --subscription "<sub>"
az config set defaults.group=rg-claims-dev defaults.location=centralindia
az webapp list --query "[].{name:name, state:state}" -o table
azd auth login && azd up && azd down --purge
docker run -d -p 10000:10000 -p 10001:10001 -p 10002:10002 mcr.microsoft.com/azure-storage/azurite
```

```csharp
builder.Services.AddAzureClients(c =>
{
    c.UseCredential(new DefaultAzureCredential());
    c.AddBlobServiceClient(new Uri("https://stclaimsdocsdev.blob.core.windows.net"));
    c.AddServiceBusClientWithNamespace("sb-claims-dev.servicebus.windows.net");
    c.AddSecretClient(new Uri("https://kv-claims-dev.vault.azure.net/"));
});
var mi = new ManagedIdentityCredential(ManagedIdentityId.FromUserAssignedClientId("<client-id>"));
try { await blob.DownloadContentAsync(); }
catch (RequestFailedException ex) when (ex.Status == 404) { /* not found */ }
```

**Checklist**

- [ ] Install and sign in to `az` and `azd`
- [ ] Use `--query` and `-o tsv` to capture values in a script
- [ ] Check which account Visual Studio uses for Azure Service Authentication
- [ ] Explain the `DefaultAzureCredential` chain and which credential runs where
- [ ] Register Azure clients with `AddAzureClients` and inject them
- [ ] Configure SDK retries via client options
- [ ] Run Azurite and connect with `UseDevelopmentStorage=true`
- [ ] Browse storage with Storage Explorer using Entra sign-in
- [ ] Open the Kudu site and stream logs

**Interview questions (short answers)**

1. **Azure CLI vs Azure Developer CLI?** `az` manages any Azure resource with granular commands; `azd` is a developer workflow that provisions infrastructure and deploys code for a project defined in `azure.yaml`.
2. **What does `DefaultAzureCredential` do?** Tries a chain of credentials (environment, workload identity, managed identity, Visual Studio, CLI, PowerShell, azd...) and uses the first that works, so one code path works locally and in Azure.
3. **Why might `DefaultAzureCredential` fail locally with a 403?** Your user lacks the data-plane role (e.g. Storage Blob Data Contributor), or Visual Studio/CLI is signed in to a different account or tenant.
4. **Why not use `DefaultAzureCredential` everywhere in production?** Probing several credentials adds latency and can pick an unintended identity; a specific `ManagedIdentityCredential` is deterministic.
5. **How should Azure SDK clients be lifetime-managed?** As singletons; they are thread-safe and hold connections.
6. **What exception do Azure SDK calls throw?** `RequestFailedException`, with `Status` and `ErrorCode`.
7. **Do Azure SDK clients retry?** Yes, with exponential back-off for transient errors; configure via `ClientOptions.Retry`.
8. **What is `Microsoft.Extensions.Azure`?** A library that registers Azure clients in DI (`AddAzureClients`) with configuration, shared credentials, logging and named clients.
9. **What is Azurite?** The open-source local emulator for Azure Blob, Queue and Table storage.
10. **What does `UseDevelopmentStorage=true` mean?** A shortcut connection string pointing at the local emulator's well-known dev account.
11. **What is Kudu?** The SCM site for App Service and Functions with console, environment, log stream and deployment APIs.
12. **Legacy vs current SDK packages?** Current: `Azure.*` (e.g. `Azure.Storage.Blobs`, `Azure.Messaging.ServiceBus`). Legacy: `WindowsAzure.Storage`, `Microsoft.Azure.ServiceBus`.
13. **How do you mock Azure SDK clients in unit tests?** Clients have virtual methods and protected constructors, so you can mock them; use the `*ModelFactory` classes to build response models.
