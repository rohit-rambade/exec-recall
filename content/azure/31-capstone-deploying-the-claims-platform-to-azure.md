# Capstone: Deploying the Claims Platform to Azure

An end-to-end project that deploys the whole Claims platform (Claims API, Azure SQL, document storage, Key Vault, Service Bus notifications, the Claims Portal and monitoring) to Azure in twelve milestones, using Bicep and GitHub Actions with OIDC, managed identity everywhere and no stored secrets.

Each milestone lists the goal, the key code or commands, and a "done when" check. Details of each service are on its own page in this section; this page shows how the pieces fit together. SKU names, API versions, prices and defaults change; check current Microsoft Learn docs and the pricing calculator. The commands and templates are illustrative and were not run against a live subscription.

## 1. Target Architecture

```mermaid
graph LR
  U["Users / handlers"] --> FD["Front Door + WAF (optional)"]
  FD --> SWA["swa-claims-portal (Angular/React)"]
  FD --> API["ca-claims-api (Container Apps)"]
  SWA -->|HTTPS + JWT| API
  API --> SQL["sql-claims-dev / TechNotesDb"]
  API --> ST["stclaimsdocsdev / claim-documents"]
  API --> KV["kv-claims-dev"]
  API -->|ClaimApproved| SB["sb-claims-dev / claim-approved"]
  SB --> FN["func-claims-dev"]
  ID["id-claims-api (managed identity)"] -.-> API
  ID -.-> FN
  API --> AI["appi-claims-dev"]
  FN --> AI
  AI --> LAW["log-claims-dev"]
  ACR["Azure Container Registry"] --> API
```

The container registry is `acrclaimsdev`; the identity `id-claims-api` is shared by the API and the Function in this capstone. Front Door is optional in dev.

**Why Container Apps here?** The API is already containerised (see "Deployment" in Web API), scale-to-zero keeps dev cheap, and revisions give blue/green. App Service with deployment slots is an equally valid choice; milestone 7 shows both. See "Choosing a Compute Service".

## 2. Milestone 1: Resource Group, Naming, Tags and Budget

**Goal:** a clean, tagged resource group with a cost alarm before anything expensive exists.

```bash
az login
az account set --subscription "<subscription-name-or-id>"

az group create -n rg-claims-dev -l centralindia \
  --tags app=claims env=dev owner=claims-team costCenter=CC-1042
```

`centralindia` is the running example; any region works. Pick one where all services (and any AI models) you need are available.

**Naming convention** (based on the Cloud Adoption Framework abbreviations): `<type>-<workload>-<env>`, for example `ca-claims-api`, `kv-claims-dev`. Storage accounts and registries cannot contain hyphens and must be globally unique: `stclaimsdocsdev`, `acrclaimsdev`.

**Budget alert** (Bicep at resource group scope, part of `main.bicep` below, or via the portal under Cost Management): alert at 80% of an illustrative monthly budget and on forecast exceeding 100%. See "Cost Management & Avoiding Surprise Bills".

**Done when:** `az group show -n rg-claims-dev --query tags` shows the tags and the budget appears in Cost Management.

## 3. Milestone 2: Bicep for Core Resources

**Goal:** all infrastructure as code, deployable repeatedly to dev and prod with parameters.

**Repository layout**

```text
infra/
  main.bicep
  main.dev.bicepparam
  main.prod.bicepparam
  modules/                    # identity, monitoring, sql, storage, keyvault, servicebus,
                              # registry, containerapp, function, staticwebapp, roles
src/
  ClaimsApi/
  ClaimsNotifications/        # Azure Functions (isolated worker)
  claims-portal/              # Angular or React
.github/workflows/
  deploy.yml
```

**`infra/main.bicep`**

```bicep
targetScope = 'resourceGroup'

@description('Environment name, e.g. dev or prod')
@allowed(['dev', 'prod'])
param env string

param location string = resourceGroup().location

@description('Object ID of the Entra group that administers Azure SQL')
param sqlAdminGroupObjectId string
param sqlAdminGroupName string = 'grp-claims-sql-admins'

@description('Container image for the Claims API, e.g. acrclaimsdev.azurecr.io/claims-api:1.0.42')
param apiImage string

@description('Monthly budget amount in the billing currency (illustrative)')
param monthlyBudget int = 3000
param budgetContactEmails array
param budgetStartDate string   // first day of a month, e.g. '2026-12-01'

param portalOrigin string = ''  // e.g. https://<name>.azurestaticapps.net, set after first deploy

var tags = {
  app: 'claims'
  env: env
  owner: 'claims-team'
}

module identity 'modules/identity.bicep' = {
  name: 'identity'
  params: { name: 'id-claims-api', location: location, tags: tags }
}

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: {
    workspaceName: 'log-claims-${env}'
    appInsightsName: 'appi-claims-${env}'
    location: location
    tags: tags
  }
}

module sql 'modules/sql.bicep' = {
  name: 'sql'
  params: {
    serverName: 'sql-claims-${env}'
    databaseName: 'TechNotesDb'
    location: location
    tags: tags
    adminGroupName: sqlAdminGroupName
    adminGroupObjectId: sqlAdminGroupObjectId
  }
}

module storage 'modules/storage.bicep' = {
  name: 'storage'
  params: {
    name: 'stclaimsdocs${env}'
    containerName: 'claim-documents'
    location: location
    tags: tags
  }
}

module keyVault 'modules/keyvault.bicep' = {
  name: 'keyvault'
  params: { name: 'kv-claims-${env}', location: location, tags: tags }
}

module serviceBus 'modules/servicebus.bicep' = {
  name: 'servicebus'
  params: { name: 'sb-claims-${env}', queueName: 'claim-approved', location: location, tags: tags }
}

module registry 'modules/registry.bicep' = {
  name: 'registry'
  params: { name: 'acrclaims${env}', location: location, tags: tags }
}

module roles 'modules/roles.bicep' = {
  name: 'roles'
  params: {
    principalId: identity.outputs.principalId
    storageAccountName: storage.outputs.name
    containerName: 'claim-documents'
    keyVaultName: keyVault.outputs.name
    serviceBusName: serviceBus.outputs.name
    queueName: 'claim-approved'
    registryName: registry.outputs.name
  }
}

module api 'modules/containerapp.bicep' = {
  name: 'api'
  dependsOn: [roles]   // AcrPull must exist before the first image pull
  params: {
    name: 'ca-claims-api'
    environmentName: 'cae-claims-${env}'
    location: location
    tags: tags
    image: apiImage
    identityId: identity.outputs.id
    identityClientId: identity.outputs.clientId
    registryServer: registry.outputs.loginServer
    workspaceId: monitoring.outputs.workspaceId
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
    env: [
      { name: 'ASPNETCORE_ENVIRONMENT', value: env == 'prod' ? 'Production' : 'Development' }
      { name: 'AZURE_CLIENT_ID', value: identity.outputs.clientId }
      { name: 'ConnectionStrings__ClaimsDb', value: 'Server=tcp:${sql.outputs.fqdn},1433;Database=TechNotesDb;Authentication=Active Directory Managed Identity;User Id=${identity.outputs.clientId};Encrypt=True;' }
      { name: 'Storage__BlobEndpoint', value: storage.outputs.blobEndpoint }
      { name: 'KeyVault__Uri', value: keyVault.outputs.uri }
      { name: 'ServiceBus__Namespace', value: '${serviceBus.outputs.name}.servicebus.windows.net' }
      { name: 'Cors__PortalOrigin', value: portalOrigin }
    ]
  }
}

module func 'modules/function.bicep' = {
  name: 'func'
  dependsOn: [roles]
  params: {
    name: 'func-claims-${env}'
    location: location
    tags: tags
    identityId: identity.outputs.id
    identityClientId: identity.outputs.clientId
    serviceBusNamespace: '${serviceBus.outputs.name}.servicebus.windows.net'
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
  }
}

module portal 'modules/staticwebapp.bicep' = {
  name: 'portal'
  params: { name: 'swa-claims-portal', location: 'eastasia', tags: tags }  // SWA has a limited region list
}

resource budget 'Microsoft.Consumption/budgets@2023-11-01' = {
  name: 'budget-claims-${env}'
  properties: {
    category: 'Cost'
    amount: monthlyBudget
    timeGrain: 'Monthly'
    timePeriod: { startDate: budgetStartDate }
    notifications: {
      actual80: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: budgetContactEmails
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: budgetContactEmails
      }
    }
  }
}

output apiUrl string = 'https://${api.outputs.fqdn}'
output portalHostname string = portal.outputs.defaultHostname
output registryLoginServer string = registry.outputs.loginServer
output identityClientId string = identity.outputs.clientId
output sqlServerFqdn string = sql.outputs.fqdn
```

**`infra/main.dev.bicepparam`**

```bicep
using 'main.bicep'

param env = 'dev'
param sqlAdminGroupObjectId = '<entra-group-object-id>'
param apiImage = 'mcr.microsoft.com/dotnet/samples:aspnetapp'   // placeholder until CI pushes the real image
param budgetContactEmails = ['claims-team@contoso.example']
param budgetStartDate = '2026-12-01'
```

The first deployment uses a public sample image because the registry is empty; CI then replaces it with the real image. Pin API versions to current ones (the Bicep VS Code extension suggests them) and run `az bicep lint`.

**Example module: `modules/sql.bicep`**

```bicep
param serverName string
param databaseName string
param location string
param tags object
param adminGroupName string
param adminGroupObjectId string

resource server 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: serverName
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'          // tightened in milestone 12
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true       // no SQL logins or passwords
      login: adminGroupName
      sid: adminGroupObjectId
      tenantId: tenant().tenantId
      principalType: 'Group'
    }
  }
}

resource allowAzure 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = {
  parent: server
  name: 'AllowAzureServices'                // dev only; removed when private endpoints are added
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

resource db 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: server
  name: databaseName
  location: location
  tags: tags
  sku: { name: 'GP_S_Gen5_1', tier: 'GeneralPurpose' }   // serverless; illustrative SKU
  properties: {
    autoPauseDelay: 60                     // minutes; dev saves money when idle
    minCapacity: json('0.5')
  }
}

output fqdn string = server.properties.fullyQualifiedDomainName
```

**Deploy**

```bash
az deployment group what-if -g rg-claims-dev -f infra/main.bicep -p infra/main.dev.bicepparam
az deployment group create  -g rg-claims-dev -f infra/main.bicep -p infra/main.dev.bicepparam
```

**Done when:** `what-if` shows no changes on a second run (idempotent) and all resources exist. See "Infrastructure as Code with Bicep".

## 4. Milestone 3: User-Assigned Identity and RBAC

**Goal:** one identity, `id-claims-api`, with exactly the data-plane roles it needs, scoped to individual resources.

| Role | Scope | Why |
| --- | --- | --- |
| `AcrPull` | Registry | Container Apps pulls images without the admin user |
| `Storage Blob Data Contributor` | `claim-documents` container | Upload/read documents |
| `Storage Blob Delegator` | Storage account | Create user delegation keys for SAS (the contributor role may already include this; check) |
| `Key Vault Secrets User` | `kv-claims-dev` | Read secrets |
| `Azure Service Bus Data Sender` | `claim-approved` queue | API publishes |
| `Azure Service Bus Data Receiver` | `claim-approved` queue | Function consumes |

In production you might use **separate identities** for the API and the Function so the API cannot receive and the Function cannot send. One shared identity keeps the capstone simpler.

**`modules/roles.bicep` (excerpt)**

```bicep
param principalId string
param storageAccountName string
param containerName string
// ... plus keyVaultName, serviceBusName, queueName, registryName

// Built-in role definition IDs (stable GUIDs; verify with `az role definition list --name "<role>"`)
var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  blobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  blobDelegator: 'db58b8e5-c6ad-4a2a-8342-4190687cbf4a'
  kvSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  sbDataSender: '69a216fc-b8fb-44d8-bc22-1f3c2cd27a39'
  sbDataReceiver: '4f6d3b9b-027b-4f4c-9142-0e5a2a2247e0'
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: storageAccountName }
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' existing = { parent: storage, name: 'default' }
resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = { parent: blobService, name: containerName }
// ... matching `existing` references for kv, sb, queue (parent: sb) and acr

resource blobRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(container.id, principalId, roles.blobDataContributor)
  scope: container
  properties: {
    principalId: principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.blobDataContributor)
  }
}

// ... the same pattern for acrPull (scope: acr), blobDelegator (scope: storage),
//     kvSecretsUser (scope: kv), sbDataSender and sbDataReceiver (scope: queue)
```

`guid(scope, principal, role)` makes the assignment name deterministic so redeploys are idempotent. Setting `principalType: 'ServicePrincipal'` avoids replication-delay failures for new identities. The deployment identity needs permission to create role assignments (`User Access Administrator` or `Role Based Access Control Administrator`, ideally constrained by conditions to these roles). See "Managed Identities & Azure RBAC".

**Done when:** `az role assignment list --assignee <principal-id> --all -o table` shows six assignments, none at RG or subscription scope.

## 5. Milestone 4: Azure SQL with Entra-Only Auth and EF Core Migrations from CI

**Goal:** no SQL passwords anywhere; the API connects as `id-claims-api`; migrations run from the pipeline.

**Create database users** (once, as a member of `grp-claims-sql-admins`, connected with Entra auth in SSMS, Azure Data Studio or `sqlcmd`):

```sql
-- Runtime identity: read/write only
CREATE USER [id-claims-api] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [id-claims-api];
ALTER ROLE db_datawriter ADD MEMBER [id-claims-api];

-- CI deployment identity (the GitHub OIDC app registration): schema changes
CREATE USER [gh-claims-deploy] FROM EXTERNAL PROVIDER;
ALTER ROLE db_ddladmin ADD MEMBER [gh-claims-deploy];
ALTER ROLE db_datareader ADD MEMBER [gh-claims-deploy];
ALTER ROLE db_datawriter ADD MEMBER [gh-claims-deploy];
```

**API connection** (from the Container App environment variable set in Bicep):

```text
Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Managed Identity;User Id=<id-claims-api-client-id>;Encrypt=True;
```

`Microsoft.Data.SqlClient` handles the token. Locally, developers use `Authentication=Active Directory Default` with their own Entra account (via `az login` or Visual Studio).

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb"),
        sql => sql.EnableRetryOnFailure()));   // transient faults, serverless resume
```

**Migrations from CI.** Build an EF Core **migration bundle** in the build job, then run it in the deploy job after `azure/login`, using `Active Directory Default` so it picks up the Azure CLI login from OIDC:

```bash
dotnet ef migrations bundle --project src/ClaimsApi --self-contained -r linux-x64 -o efbundle --force
./efbundle --connection "Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;"
```

The GitHub-hosted runner must reach the server: in dev, add a temporary firewall rule for the runner IP and remove it afterwards (shown in the workflow). Once public access is disabled (milestone 12), run migrations from a **self-hosted runner** in the VNet or a Container Apps **job**. Never call `Database.Migrate()` at app startup with multiple replicas. See "Azure SQL Database" and "Deployment" (Web API).

**Done when:** the API's `/health/ready` check (which includes a DB check) is healthy and the tables Patients, Policies, Hospitals, Claims, Employees exist.

## 6. Milestone 5: Key Vault and the Configuration Provider

**Goal:** the few real secrets live in Key Vault, loaded into `IConfiguration` via the identity.

With managed identity for SQL, Storage and Service Bus, the vault might only hold things like an SMS provider API key (`Sms--ApiKey`) or a webhook signing secret.

```bash
az keyvault secret set --vault-name kv-claims-dev -n Sms--ApiKey --value "<placeholder>" --expires "2027-06-30T00:00:00Z"
```

```csharp
// dotnet add package Azure.Extensions.AspNetCore.Configuration.Secrets
// dotnet add package Azure.Identity
var credential = new DefaultAzureCredential(new DefaultAzureCredentialOptions
{
    ManagedIdentityClientId = builder.Configuration["AZURE_CLIENT_ID"]
});

if (builder.Configuration["KeyVault:Uri"] is { Length: > 0 } kvUri)
{
    builder.Configuration.AddAzureKeyVault(new Uri(kvUri), credential);   // "Sms--ApiKey" -> "Sms:ApiKey"
}

builder.Services.Configure<SmsOptions>(builder.Configuration.GetSection("Sms"));
builder.Services.AddSingleton<TokenCredential>(credential);              // reuse everywhere
```

Bicep for the vault sets `enableRbacAuthorization: true`, `enableSoftDelete: true`, `enablePurgeProtection: true` (in prod; it cannot be turned off later) and `publicNetworkAccess` (tightened in milestone 12). For non-secret settings and feature flags, see "Configuration: App Configuration & Feature Flags".

**Done when:** the API starts in Azure and `IOptions<SmsOptions>` contains the value, with no secret in app settings or the image.

## 7. Milestone 6: Blob Storage for Documents with User Delegation SAS

**Goal:** claim documents in a private container; the portal gets short-lived, read-only links.

Storage Bicep settings: `allowBlobPublicAccess: false`, `allowSharedKeyAccess: false`, `minimumTlsVersion: 'TLS1_2'`, `supportsHttpsTrafficOnly: true`, blob soft delete and versioning on, container `claim-documents` with `publicAccess: 'None'`.

```csharp
public sealed class ClaimDocumentStore(BlobServiceClient blobs)
{
    private BlobContainerClient Container => blobs.GetBlobContainerClient("claim-documents");

    public async Task<string> UploadAsync(int claimId, string fileName, Stream content, string contentType, CancellationToken ct)
    {
        var blobName = $"{claimId}/{Guid.NewGuid():N}{Path.GetExtension(fileName)}";   // never trust the client name
        await Container.GetBlobClient(blobName).UploadAsync(content,
            new BlobUploadOptions { HttpHeaders = new BlobHttpHeaders { ContentType = contentType } }, ct);
        return blobName;
    }

    public async Task<Uri> GetReadUrlAsync(string blobName, CancellationToken ct)
    {
        var start = DateTimeOffset.UtcNow.AddMinutes(-5);           // clock skew
        var expiry = DateTimeOffset.UtcNow.AddMinutes(15);

        UserDelegationKey key = await blobs.GetUserDelegationKeyAsync(start, expiry, ct);   // signed with Entra, not an account key

        var sas = new BlobSasBuilder
        {
            BlobContainerName = "claim-documents",
            BlobName = blobName,
            Resource = "b",
            StartsOn = start,
            ExpiresOn = expiry,
            Protocol = SasProtocol.Https
        };
        sas.SetPermissions(BlobSasPermissions.Read);

        var uri = new BlobUriBuilder(Container.GetBlobClient(blobName).Uri)
        {
            Sas = sas.ToSasQueryParameters(key, blobs.AccountName)
        };
        return uri.ToUri();
    }
}

// Program.cs
builder.Services.AddSingleton(sp => new BlobServiceClient(
    new Uri(builder.Configuration["Storage:BlobEndpoint"]!), sp.GetRequiredService<TokenCredential>()));
builder.Services.AddSingleton<ClaimDocumentStore>();
```

The endpoint that returns the URL must check that the caller may see that claim (avoid IDOR). Production also adds upload size/type validation and Defender for Storage malware scanning. See "Azure Storage: Blobs, Queues & Tables" and "File Upload Security" (Security).

**Done when:** a document uploaded for claim 1002 can be downloaded through a SAS link that stops working after 15 minutes, and `az storage blob list --auth-mode key` fails because shared keys are off.

## 8. Milestone 7: Deploy the API

**Option A (used here): Container Apps via ACR**

```bash
# Build in the cloud and push to ACR (no local Docker needed)
az acr build -r acrclaimsdev -t claims-api:1.0.42 -f src/ClaimsApi/Dockerfile .

# Roll out a new revision
az containerapp update -g rg-claims-dev -n ca-claims-api \
  --image acrclaimsdev.azurecr.io/claims-api:1.0.42 \
  --revision-suffix v1-0-42
```

The Container App module sets: external ingress on target port 8080, `allowInsecure: false`, the user-assigned identity for both the app and the registry (`registries: [{ server: ..., identity: identityId }]`), min replicas 0 in dev (1+ in prod to avoid cold starts), an HTTP scale rule, and liveness/readiness probes on `/health/live` and `/health/ready`. For safer releases, use **multiple revision mode**: deploy the new revision with 0% traffic, smoke test its revision URL, then shift traffic.

```bash
az containerapp revision set-mode -g rg-claims-dev -n ca-claims-api --mode multiple
az containerapp ingress traffic set -g rg-claims-dev -n ca-claims-api \
  --revision-weight ca-claims-api--v1-0-42=100
```

**Option B: App Service with slots.** Deploy the zip or container to `app-claims-api-dev`'s `staging` slot, smoke test `/health/ready`, then `az webapp deployment slot swap` (as in "Deployment" in Web API).

Either way: `ASPNETCORE_FORWARDEDHEADERS_ENABLED=true` (or configured forwarded headers), JWT bearer auth configured with the Entra tenant and API audience, and health checks. See "Azure Container Apps", "Azure App Service" and "Microsoft Entra ID for Developers".

**Done when:** `GET https://<api-fqdn>/claims/1002` with a valid token returns Ravi Kumar's claim and the revision shows healthy.

## 9. Milestone 8: Service Bus and a Function for ClaimApproved Notifications

**Goal:** approving a claim publishes `ClaimApproved`; a Function sends the notification, retrying independently of the API.

**Publisher (API)**

```csharp
builder.Services.AddSingleton(sp => new ServiceBusClient(
    builder.Configuration["ServiceBus:Namespace"], sp.GetRequiredService<TokenCredential>()));
builder.Services.AddSingleton(sp => sp.GetRequiredService<ServiceBusClient>().CreateSender("claim-approved"));

public sealed record ClaimApproved(int ClaimId, string PatientName, decimal Amount, DateTimeOffset ApprovedAt);

// In ClaimsService.ApproveAsync, after SaveChangesAsync (or via an outbox for guaranteed delivery)
await sender.SendMessageAsync(new ServiceBusMessage(BinaryData.FromObjectAsJson(evt))
{
    MessageId = $"claim-{evt.ClaimId}-approved",   // enables duplicate detection if turned on
    Subject = nameof(ClaimApproved),
    ContentType = "application/json"
}, ct);
```

**Consumer (`func-claims-dev`, isolated worker)**

```csharp
public sealed class NotifyClaimApproved(INotificationSender notifier, ILogger<NotifyClaimApproved> log)
{
    [Function(nameof(NotifyClaimApproved))]
    public async Task Run(
        [ServiceBusTrigger("claim-approved", Connection = "ServiceBus")] ClaimApproved evt,
        CancellationToken ct)
    {
        log.LogInformation("Notifying for claim {ClaimId}", evt.ClaimId);
        await notifier.SendApprovedAsync(evt, ct);   // must be idempotent: messages can arrive twice
    }
}
```

**Identity-based connection settings** (no connection string):

```json
{
  "ServiceBus__fullyQualifiedNamespace": "sb-claims-dev.servicebus.windows.net",
  "ServiceBus__credential": "managedidentity",
  "ServiceBus__clientId": "<id-claims-api-client-id>",
  "AzureWebJobsStorage__accountName": "stclaimsfuncdev",
  "AzureWebJobsStorage__credential": "managedidentity",
  "AzureWebJobsStorage__clientId": "<id-claims-api-client-id>",
  "FUNCTIONS_WORKER_RUNTIME": "dotnet-isolated"
}
```

The Function's host storage account (`stclaimsfuncdev`) needs its own roles for the identity (Blob Data Owner and others, depending on plan; check docs). Hosting plan: Flex Consumption is the current recommended serverless plan at the time of writing; check "Azure Functions" for plan details.

```bash
cd src/ClaimsNotifications
func azure functionapp publish func-claims-dev
```

**Done when:** approving claim 1007 produces one Function execution in Application Insights, and a forced exception lands the message in the dead-letter queue after max delivery count. See "Azure Service Bus" and "Azure Functions".

## 10. Milestone 9: Static Web App for the Portal

**Goal:** the Angular/React portal served from `swa-claims-portal`, calling the API with Entra tokens.

**API URL configuration.** The front end is static, so the API URL (and the Entra client ID, authority and API scope such as `api://claims-api/Claims.ReadWrite`) is baked in at build time (Angular `environment.prod.ts`, React `VITE_API_URL`) or fetched from a small `config.json` at startup so one build works for all environments.

**`staticwebapp.config.json`**

```json
{
  "navigationFallback": { "rewrite": "/index.html", "exclude": ["/assets/*", "*.{css,js,png,svg,ico,json}"] },
  "globalHeaders": {
    "Content-Security-Policy": "default-src 'self'; connect-src 'self' https://*.azurecontainerapps.io https://login.microsoftonline.com; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin"
  }
}
```

**CORS on the API** (the browser calls the API on another origin):

```csharp
builder.Services.AddCors(o => o.AddPolicy("portal", p => p
    .WithOrigins(builder.Configuration["Cors:PortalOrigin"]!)     // exact origin, never "*" with credentials
    .WithMethods("GET", "POST", "PUT")
    .WithHeaders("Authorization", "Content-Type")));
app.UseCors("portal");
```

Alternatively, link the API as a SWA **backend** (linked Container App, Standard plan) so calls go through `/api` on the same origin and CORS is not needed (feature availability hedged). Do not configure CORS in both Container Apps ingress and ASP.NET Core; pick one. See "Azure Static Web Apps".

**Done when:** handlers sign in to the portal, see the claims list, and the browser console shows no CORS errors.

## 11. Milestone 10: Application Insights with OpenTelemetry and Alerts

**Goal:** traces, logs and metrics from the API and Function in `appi-claims-dev`, with alerts that page someone.

```csharp
// dotnet add package Azure.Monitor.OpenTelemetry.AspNetCore
builder.Services.AddOpenTelemetry()
    .UseAzureMonitor(o => o.Credential = credential)       // reads APPLICATIONINSIGHTS_CONNECTION_STRING
    .WithTracing(t => t.AddSource("Azure.*"))              // Azure SDK spans: SQL, Blob, Service Bus
    .WithMetrics(m => m.AddMeter("Claims.Api"));

// Custom business metric
var meter = new Meter("Claims.Api");
var approved = meter.CreateCounter<long>("claims.approved");
approved.Add(1, new KeyValuePair<string, object?>("hospital", "Lifeline"));
```

Setting `Credential` enables Entra-authenticated ingestion when local auth is disabled on Application Insights; if not, leave it out. Never log patient names or diagnoses; log claim IDs.

**Alerts** (Bicep or CLI): 5xx rate above 5% for 5 minutes, p95 latency above 2 s, dead-letter count on `claim-approved` above 0, Function failures above 0, SQL CPU above 80%. Route to an **action group** (email, Teams webhook).

**Done when:** the Application Map shows portal → API → SQL/Blob/Service Bus → Function, and a deliberately failing endpoint triggers an alert email. See "Application Insights & Azure Monitor".

## 12. Milestone 11: GitHub Actions with OIDC Deploying Infra and App

**Goal:** a push to `main` deploys infrastructure, migrations, API, Function and portal with no stored Azure secrets.

**One-time OIDC setup**

```bash
az ad app create --display-name gh-claims-deploy
az ad sp create --id <app-id>
az ad app federated-credential create --id <app-id> --parameters '{
  "name": "github-main",
  "issuer": "https://token.actions.githubusercontent.com",
  "subject": "repo:<org>/<repo>:environment:dev",
  "audiences": ["api://AzureADTokenExchange"]
}'
az role assignment create --assignee <app-id> --role Contributor --scope /subscriptions/<sub-id>/resourceGroups/rg-claims-dev
az role assignment create --assignee <app-id> --role "Role Based Access Control Administrator" --scope /subscriptions/<sub-id>/resourceGroups/rg-claims-dev
# (constrain the RBAC admin role with a condition limiting which roles it may assign, if possible)
```

Store `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` as GitHub **variables** (they are identifiers, not secrets) in the `dev` environment.

**`.github/workflows/deploy.yml`**

```yaml
name: Claims platform

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  id-token: write      # OIDC
  contents: read

env:
  RG: rg-claims-dev
  ACR: acrclaimsdev
  API_APP: ca-claims-api
  FUNC_APP: func-claims-dev
  SQL_SERVER: sql-claims-dev
  DOTNET_VERSION: '10.0.x'

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: ${{ env.DOTNET_VERSION }}
      - run: dotnet build -c Release
      - run: dotnet test -c Release --no-build
      - run: dotnet list package --vulnerable --include-transitive
      - name: Lint Bicep
        run: az bicep build -f infra/main.bicep
      - name: EF Core migration bundle
        run: |
          dotnet tool install --global dotnet-ef
          dotnet ef migrations bundle --project src/ClaimsApi --self-contained -r linux-x64 -o out/efbundle --force
      - name: Publish Function
        run: dotnet publish src/ClaimsNotifications -c Release -o out/func
      - uses: actions/upload-artifact@v4
        with:
          name: build
          path: out

  deploy-dev:
    needs: build
    if: github.ref == 'refs/heads/main' && github.event_name == 'push'
    runs-on: ubuntu-latest
    environment: dev
    steps:
      - uses: actions/checkout@v4
      - uses: actions/download-artifact@v4
        with:
          name: build
          path: out

      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}

      - name: Build and push API image
        run: |
          TAG=1.0.${{ github.run_number }}
          az acr build -r $ACR -t claims-api:$TAG -f src/ClaimsApi/Dockerfile .
          echo "IMAGE=$ACR.azurecr.io/claims-api:$TAG" >> $GITHUB_ENV

      - name: Deploy infrastructure
        run: |
          az deployment group create -g $RG -n infra-${{ github.run_number }} \
            -f infra/main.bicep -p infra/main.dev.bicepparam \
            -p apiImage=$IMAGE portalOrigin=https://${{ vars.PORTAL_HOSTNAME }}

      - name: Apply EF Core migrations
        run: |
          IP=$(curl -s https://api.ipify.org)
          az sql server firewall-rule create -g $RG -s $SQL_SERVER -n gh-runner --start-ip-address $IP --end-ip-address $IP
          chmod +x out/efbundle
          ./out/efbundle --connection "Server=tcp:$SQL_SERVER.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;" || FAILED=1
          az sql server firewall-rule delete -g $RG -s $SQL_SERVER -n gh-runner
          [ -z "$FAILED" ]

      - name: Smoke test API
        run: |
          FQDN=$(az containerapp show -g $RG -n $API_APP --query properties.configuration.ingress.fqdn -o tsv)
          curl --fail --retry 10 --retry-delay 6 https://$FQDN/health/ready

      - name: Deploy Function
        uses: Azure/functions-action@v1
        with:
          app-name: ${{ env.FUNC_APP }}
          package: out/func

      - name: Build portal
        working-directory: src/claims-portal
        run: npm ci && npm run build

      - name: Get SWA deployment token
        run: |
          TOKEN=$(az staticwebapp secrets list -n swa-claims-portal -g $RG --query properties.apiKey -o tsv)
          echo "::add-mask::$TOKEN"
          echo "SWA_TOKEN=$TOKEN" >> $GITHUB_ENV

      - name: Deploy portal
        uses: Azure/static-web-apps-deploy@v1
        with:
          azure_static_web_apps_api_token: ${{ env.SWA_TOKEN }}
          action: upload
          app_location: src/claims-portal/dist/claims-portal/browser   # depends on framework/build output
          skip_app_build: true
```

Notes:

- The workflow assumes the first infrastructure deployment (milestone 2, with the placeholder image) already created the registry; on a brand-new environment run that once manually or split infra into an earlier job. `PORTAL_HOSTNAME` is a GitHub variable set from the `portalHostname` output.
- Pull requests build and test only. Add a `deploy-prod` job with `environment: prod` (required reviewers) reusing the same artifact and the prod parameter file.
- `az acr build` builds in Azure, so the runner needs no Docker. The SWA token is fetched at run time via OIDC rather than stored (newer action versions may support OIDC directly).
- Check that `Azure/functions-action` works with Entra login when basic publishing credentials are disabled. Pin actions to versions or SHAs. See "CI/CD with GitHub Actions & Azure DevOps".

**Done when:** a commit to `main` updates the API revision, runs migrations, deploys the Function and portal, and the run log contains no secrets.

## 13. Milestone 12: Hardening, Cost Review and Cleanup

**Hardening pass** (mostly for staging/prod; see "Security Best Practices on Azure" and "Networking Basics for Developers"):

1. VNet `vnet-claims-dev` with subnets for the Container Apps environment (created in the VNet; it cannot be moved in later), Function VNet integration and private endpoints.
2. **Private endpoints** and private DNS zones for SQL, Storage, Key Vault and Service Bus (Premium tier for Service Bus); then disable public network access and remove the `AllowAzureServices` SQL rule.
3. Local auth off on Service Bus and Application Insights; Front Door WAF in front, API ingress restricted to Front Door.
4. Migrations from a self-hosted runner or Container Apps job in the VNet; Defender for Cloud recommendations fixed; Azure Policy and `CanNotDelete` locks on prod SQL and Key Vault.

```bash
az network private-endpoint create -g rg-claims-dev -n pe-sql-claims \
  --vnet-name vnet-claims-dev --subnet snet-private-endpoints \
  --private-connection-resource-id $(az sql server show -g rg-claims-dev -n sql-claims-dev --query id -o tsv) \
  --group-id sqlServer --connection-name sql-claims
az sql server update -g rg-claims-dev -n sql-claims-dev --enable-public-network false
```

**Illustrative monthly cost (dev, low traffic).** Amounts are rough USD for orientation only; prices vary by region, currency and over time. Use the Azure pricing calculator and Cost Management for real numbers.

| Resource | Dev choice | Illustrative monthly cost |
| --- | --- | --- |
| Container Apps | Consumption, scale to zero | ~$0–15 (free grant may cover dev) |
| Azure SQL | Serverless GP, 0.5–1 vCore, auto-pause | ~$5–40 (compute while active + storage) |
| Blob Storage | Hot LRS, a few GB | ~$1 |
| Key Vault | Standard | <$1 (per operation) |
| Service Bus | Standard namespace | ~$10 |
| Functions | Flex Consumption | ~$0–2 |
| Static Web Apps | Free (Standard if custom auth/SLA) | $0 (Standard ~$9) |
| Application Insights + Log Analytics | Pay-as-you-go ingestion, low volume | ~$0–10 (watch ingestion) |
| Container Registry | Basic | ~$5 |
| Hardening extras | Private endpoints (~4), Service Bus Premium, Front Door | Can add ~$30 for endpoints, several hundred for Service Bus Premium, ~$35+ for Front Door Standard |
| **Total (before hardening)** | | **roughly $25–85** |

The hardening pass is the expensive part, which is why many teams harden staging and prod but keep dev on public endpoints with Entra-only auth and firewall rules. See "Cost Management & Avoiding Surprise Bills".

**Cleanup.** Delete the dev environment when you are done practising:

```bash
az group delete -n rg-claims-dev --yes --no-wait
# Key Vault is soft-deleted; purge it if you need the name again (impossible if purge protection is on)
az keyvault list-deleted -o table
az keyvault purge -n kv-claims-dev
# Remove the OIDC app registration if no longer needed
az ad app delete --id <app-id>
```

Budgets at resource group scope are deleted with the group; check Cost Management a few days later to confirm spend has stopped.

## 14. Milestones Mapped to Pages

| Milestone | Pages to revisit |
| --- | --- |
| 1. Resource group, naming, budget | Azure Fundamentals: Subscriptions, Resource Groups & Resource Manager; Cost Management & Avoiding Surprise Bills |
| 2. Bicep core resources | Infrastructure as Code with Bicep; Tools for .NET Developers |
| 3. Identity and RBAC | Managed Identities & Azure RBAC; Microsoft Entra ID for Developers |
| 4. Azure SQL + migrations | Azure SQL Database; Deployment (Web API) |
| 5. Key Vault | Azure Key Vault; Configuration: App Configuration & Feature Flags |
| 6. Blob documents + SAS | Azure Storage: Blobs, Queues & Tables |
| 7. Deploy the API | Azure Container Apps; Azure App Service; Choosing a Compute Service |
| 8. Service Bus + Function | Azure Service Bus; Azure Functions; Event Grid & Event Hubs |
| 9. Portal | Azure Static Web Apps; API Management (optional gateway) |
| 10. Monitoring | Application Insights & Azure Monitor |
| 11. CI/CD | CI/CD with GitHub Actions & Azure DevOps; Azure Developer CLI (azd) & .NET Aspire on Azure |
| 12. Hardening, cost, cleanup | Security Best Practices on Azure; Networking Basics for Developers; Reliability, Scaling & Disaster Recovery |

**Shortcut with azd.** Once you understand the pieces, `azd init` + `azd up` (with an Aspire AppHost or this Bicep in `infra/`) automates provisioning and deployment; see "Azure Developer CLI (azd) & .NET Aspire on Azure".

## 15. Practice

1. **Do the twelve milestones** in a personal subscription, keeping a log of commands and "done when" evidence (screenshots or CLI output). Delete the resource group at the end.
2. **Add prod.** Create `main.prod.bicepparam` (min replicas 1, SQL not auto-pausing, purge protection on) and a `deploy-prod` job with required reviewers.
   *Hint:* the same build artifact must be promoted; do not rebuild for prod.
3. **Split identities.** Replace the shared `id-claims-api` with `id-claims-api` (sender) and `id-claims-func` (receiver), and prove the API can no longer receive from `claim-approved`.
4. **Chaos test.** Stop the Function for 10 minutes, approve three claims, restart it, and confirm all three notifications are sent once.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Start with a tagged resource group and a budget alert before deploying anything costly.
- Everything is Bicep with parameters per environment; `what-if` before `create`.
- One user-assigned identity (or one per workload) with data-plane roles scoped to individual resources; no keys or passwords.
- Azure SQL uses Entra-only auth; the runtime identity gets read/write, the CI identity gets DDL; migrations run from CI as a bundle.
- Documents use user delegation SAS, short-lived and read-only, with an authorization check per claim.
- Container Apps revisions (or App Service slots) give safe rollouts; `ClaimApproved` flows through Service Bus to an idempotent Function.
- GitHub Actions uses OIDC; identifiers are variables, not secrets.
- Hardening (private endpoints, WAF) costs money; apply it where the data and environment justify it, and delete dev resources when done.

**Cheat sheet**

```bash
az group create -n rg-claims-dev -l centralindia --tags app=claims env=dev
az deployment group what-if -g rg-claims-dev -f infra/main.bicep -p infra/main.dev.bicepparam
az deployment group create  -g rg-claims-dev -f infra/main.bicep -p infra/main.dev.bicepparam
az acr build -r acrclaimsdev -t claims-api:1.0.42 -f src/ClaimsApi/Dockerfile .
az containerapp update -g rg-claims-dev -n ca-claims-api --image acrclaimsdev.azurecr.io/claims-api:1.0.42
./efbundle --connection "Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;"
func azure functionapp publish func-claims-dev
az role assignment list --assignee <principal-id> --all -o table
az containerapp logs show -g rg-claims-dev -n ca-claims-api --follow
az group delete -n rg-claims-dev --yes --no-wait
```

**Checklist**

- [ ] Resource group tagged and budget alert configured
- [ ] All infrastructure in Bicep, idempotent on redeploy
- [ ] Managed identity with resource-scoped data-plane roles only
- [ ] Azure SQL Entra-only; migrations run from CI, not at startup
- [ ] No secrets in app settings, images or the repo; Key Vault for the rest
- [ ] Documents private, served via short-lived user delegation SAS
- [ ] API deployed with health probes and a safe rollout (revisions or slots)
- [ ] ClaimApproved notifications delivered via Service Bus and an idempotent Function
- [ ] Portal on Static Web Apps with CSP and correct CORS
- [ ] Telemetry and alerts working; CI/CD uses OIDC; cleanup done

**Interview questions (short answers)**

1. **Walk me through deploying a .NET API to Azure end to end.** Resource group and budget, Bicep for resources, managed identity and RBAC, Azure SQL with Entra auth and CI migrations, Key Vault, storage, deploy the container to Container Apps, messaging, front end, monitoring, OIDC CI/CD, then hardening.
2. **Why user-assigned rather than system-assigned identity here?** It exists before the app, can be shared or pre-granted roles in Bicep, and survives app recreation.
3. **How does the API connect to Azure SQL without a password?** `Authentication=Active Directory Managed Identity` in the connection string, with a contained database user created `FROM EXTERNAL PROVIDER`.
4. **Where do EF Core migrations run?** In the pipeline, using a migration bundle and the CI identity with DDL rights; never at app startup with many replicas.
5. **How do users download private documents?** The API checks access and returns a short-lived, read-only user delegation SAS URL.
6. **How do you deploy a new API version safely on Container Apps?** New revision with 0% traffic, smoke test, shift traffic, keep the old revision for rollback.
7. **How does the Function connect to Service Bus without a connection string?** Identity-based settings: `ServiceBus__fullyQualifiedNamespace`, `__credential=managedidentity`, `__clientId`.
8. **How does GitHub Actions authenticate to Azure?** OIDC federated credential on an Entra app; `azure/login` exchanges the GitHub token, no secret stored.
9. **How do you make role assignments idempotent in Bicep?** Name them with `guid(scope, principalId, roleId)`.
10. **Why is the hardening pass often skipped in dev?** Private endpoints, Premium Service Bus and Front Door WAF add cost and complexity; dev uses Entra-only auth and firewall rules instead.
11. **How do you handle CORS between SWA and the API?** Allow only the portal's exact origin in one place (ASP.NET Core or ingress), or link the API as a SWA backend on the same origin.
