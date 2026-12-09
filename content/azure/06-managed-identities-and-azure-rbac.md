# Managed Identities & Azure RBAC

How Azure workloads authenticate without secrets and how access is granted: system-assigned and user-assigned managed identities, the Azure RBAC model, the built-in roles the Claims platform needs, assigning roles with the CLI and Bicep, using managed identity from C# for Blob, Service Bus, Key Vault and Azure SQL, control vs data plane, least privilege, troubleshooting 403s, and workload identity federation for GitHub Actions and AKS.

## 1. Why Managed Identities

The traditional way: put a storage account key, a Service Bus connection string and a SQL password in configuration. Every one of those is a secret that can leak (Git, logs, screenshots), must be rotated, and grants broad access.

A **managed identity** is an Entra ID identity (a special service principal) that Azure creates for a resource and whose credentials Azure manages and rotates. Code running on that resource asks the local platform endpoint for a token; nothing secret is stored in your app.

```mermaid
sequenceDiagram
  participant Api as Claims API on App Service
  participant Ep as Local identity endpoint
  participant Entra as Entra ID
  participant Blob as Blob Storage
  Api->>Ep: Token for https://storage.azure.com (via ManagedIdentityCredential)
  Ep->>Entra: Get token for the app's managed identity
  Entra-->>Ep: Access token
  Ep-->>Api: Access token (cached by the SDK)
  Api->>Blob: PUT claim-documents/1002/bill.pdf with Bearer token
  Blob->>Blob: Check RBAC: Storage Blob Data Contributor?
  Blob-->>Api: 201 Created
```

| Secrets in config | Managed identity |
| --- | --- |
| Keys/connection strings in app settings or Key Vault | Only endpoints (URIs) in config |
| Manual rotation; outages when keys rotate | Azure rotates credentials automatically |
| Keys often grant full account access | Fine-grained RBAC roles at the right scope |
| Hard to audit who used a key | Sign-in logs and resource logs show the identity |

**Supported on:** App Service, Functions, Container Apps (and jobs), AKS (via workload identity), VMs and scale sets, Logic Apps, API Management, Data Factory and many more. **Target services** must support Entra authentication: Storage, Service Bus, Event Hubs, Key Vault, Azure SQL, Cosmos DB (data plane RBAC), App Configuration, Azure OpenAI, Container Registry, and more.

## 2. System-Assigned vs User-Assigned

| | System-assigned | User-assigned |
| --- | --- | --- |
| Created | Enabled on a resource (a switch) | Created as its own resource (`Microsoft.ManagedIdentity/userAssignedIdentities`), e.g. `id-claims-api` |
| Lifecycle | Tied to the resource; deleted with it | Independent; survives the resources that use it |
| Sharing | One resource only | Can be attached to many resources |
| Per resource | At most one | Several can be attached |
| Role assignments | Must be recreated if the resource is recreated | Created once, before the app exists |
| Code | `ManagedIdentityCredential()` with no ID | Need the identity's **client ID** (or resource ID) |
| Good for | Single resource, simple setups | Blue/green or slot setups, many replicas/apps sharing access, pre-provisioning roles in IaC, avoiding chicken-and-egg at deployment |

**Claims platform choice:** a user-assigned identity `id-claims-api` used by both `app-claims-api-dev` (or `ca-claims-api`) and the deployment slot/revisions, with roles assigned once in Bicep. `func-claims-dev` gets its own identity (least privilege: it only receives messages).

Every managed identity has: a **client ID** (application ID, used by code to pick a user-assigned identity), a **principal ID / object ID** (used in role assignments), and for user-assigned, a **resource ID**.

## 3. Enabling Managed Identity

```bash
# Create the user-assigned identity
az identity create -g rg-claims-dev -n id-claims-api -l centralindia
ID_RESOURCE_ID=$(az identity show -g rg-claims-dev -n id-claims-api --query id -o tsv)
ID_CLIENT_ID=$(az identity show -g rg-claims-dev -n id-claims-api --query clientId -o tsv)
ID_PRINCIPAL_ID=$(az identity show -g rg-claims-dev -n id-claims-api --query principalId -o tsv)

# App Service: attach the user-assigned identity and tell the SDK which one to use
az webapp identity assign -g rg-claims-dev -n app-claims-api-dev --identities $ID_RESOURCE_ID
az webapp config appsettings set -g rg-claims-dev -n app-claims-api-dev --settings AZURE_CLIENT_ID=$ID_CLIENT_ID

# Functions: system-assigned identity
az functionapp identity assign -g rg-claims-dev -n func-claims-dev
FUNC_PRINCIPAL_ID=$(az functionapp identity show -g rg-claims-dev -n func-claims-dev --query principalId -o tsv)

# Container Apps: user-assigned (and/or --system-assigned)
az containerapp identity assign -g rg-claims-dev -n ca-claims-api --user-assigned $ID_RESOURCE_ID
```

`DefaultAzureCredential` and `ManagedIdentityCredential` read `AZURE_CLIENT_ID` to choose a user-assigned identity, so setting that app setting is often all the code needs.

```bicep
resource id 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-claims-api'
  location: location
}

resource api 'Microsoft.Web/sites@2023-12-01' = {
  name: 'app-claims-api-dev'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${id.id}': {} }
  }
  properties: {
    serverFarmId: plan.id
    siteConfig: {
      appSettings: [
        { name: 'AZURE_CLIENT_ID', value: id.properties.clientId }
      ]
    }
  }
}
```

API versions are illustrative; use current ones.

## 4. The Azure RBAC Model

Azure role-based access control answers: **who** can do **what** on **which** resources.

```mermaid
graph LR
  SP["Security principal: user, group, service principal, managed identity"] --> RA["Role assignment"]
  RD["Role definition: Storage Blob Data Contributor"] --> RA
  SC["Scope: /subscriptions/.../storageAccounts/stclaimsdocsdev"] --> RA
```

| Element | Meaning | Example |
| --- | --- | --- |
| **Security principal** | Who: user, group, service principal, managed identity | `id-claims-api` |
| **Role definition** | What: a set of allowed `Actions`/`NotActions` (control plane) and `DataActions`/`NotDataActions` (data plane) | Storage Blob Data Contributor |
| **Scope** | Where: management group, subscription, resource group, resource (or sub-resource like a container or queue) | `stclaimsdocsdev/blobServices/default/containers/claim-documents` |
| **Role assignment** | Binds the three together | `id-claims-api` is Blob Data Contributor on `claim-documents` |

**Rules**

- Assignments **inherit downwards**: a role at the resource group applies to every resource inside it.
- RBAC is **additive**: effective permissions are the union of all assignments. There is no "deny by assignment"; **deny assignments** exist but are created by Azure (e.g. deployment stacks, managed apps), not by you directly.
- Assign to **groups** for people, to **identities** for workloads.
- **Custom roles** are possible when no built-in role fits; prefer built-in roles first.
- Azure RBAC (resources) is different from **Entra roles** (directory: Global Administrator, Application Administrator) and from your **app roles** (`Claims.Officer`).

**Fundamental built-in roles (control plane)**

| Role | Can | Cannot |
| --- | --- | --- |
| **Owner** | Everything, including assigning roles | |
| **Contributor** | Create/manage all resources | Assign roles, (and by default no data-plane access for RBAC-only services) |
| **Reader** | View resources | Change anything |
| **User Access Administrator** | Manage role assignments | Manage resources |
| **Role Based Access Control Administrator** | Manage role assignments, can be constrained with conditions | Manage resources |

## 5. Built-in Roles for the Claims Platform

| Workload | Target | Role | Scope (least privilege) |
| --- | --- | --- | --- |
| Claims API (`id-claims-api`) | Blob Storage | **Storage Blob Data Contributor** (read/write/delete blobs) | Container `claim-documents` |
| Claims API | Key Vault | **Key Vault Secrets User** (read secret values) | Vault `kv-claims-dev` (or a single secret) |
| Claims API | Service Bus | **Azure Service Bus Data Sender** | Queue `claim-approved` / topic `claims` |
| Notification Function | Service Bus | **Azure Service Bus Data Receiver** | Queue `claim-approved` |
| Notification Function | Storage (`AzureWebJobsStorage`) | Storage Blob Data Owner + Queue/Table roles as the Functions docs require | Function's own storage account |
| Claims API | Azure SQL | No Azure RBAC role: **database user created from Entra identity** + `db_datareader`/`db_datawriter` | Database `TechNotesDb` |
| Claims API | App Configuration | **App Configuration Data Reader** | Store |
| Claims API | Cosmos DB (if used) | **Cosmos DB Built-in Data Contributor** (Cosmos's own data-plane RBAC, assigned with `az cosmosdb sql role assignment create`) | Account or container |
| Container App | Container Registry | **AcrPull** | Registry |
| Developers (group) | Dev resources | Contributor + data roles above | `rg-claims-dev` |
| CI/CD pipeline identity | Deployment | Contributor (or Website Contributor) on the resource group; role assignment rights only if needed, constrained | `rg-claims-dev` |
| Support team | Production | Reader | `rg-claims-prod` |

Role names and GUIDs are stable but check `az role definition list` before relying on them.

## 6. Assigning Roles with the CLI and Bicep

```bash
ST_ID=$(az storage account show -g rg-claims-dev -n stclaimsdocsdev --query id -o tsv)
KV_ID=$(az keyvault show -g rg-claims-dev -n kv-claims-dev --query id -o tsv)
SB_ID=$(az servicebus namespace show -g rg-claims-dev -n sb-claims-dev --query id -o tsv)

# Blob: scope to one container
az role assignment create --assignee-object-id $ID_PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" \
  --scope "$ST_ID/blobServices/default/containers/claim-documents"

# Key Vault (vault must use the Azure RBAC permission model)
az role assignment create --assignee-object-id $ID_PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Key Vault Secrets User" --scope $KV_ID

# Service Bus: sender for the API, receiver for the Function, scoped to the queue
az role assignment create --assignee-object-id $ID_PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Azure Service Bus Data Sender" --scope "$SB_ID/queues/claim-approved"
az role assignment create --assignee-object-id $FUNC_PRINCIPAL_ID --assignee-principal-type ServicePrincipal \
  --role "Azure Service Bus Data Receiver" --scope "$SB_ID/queues/claim-approved"

# Yourself, for local development with DefaultAzureCredential
az role assignment create --assignee $(az ad signed-in-user show --query id -o tsv) \
  --role "Storage Blob Data Contributor" --scope $ST_ID

az role assignment list --assignee $ID_PRINCIPAL_ID --all -o table
```

Using `--assignee-object-id` with `--assignee-principal-type` avoids a Graph lookup and the "principal not found" error right after creating an identity (replication delay).

**Bicep**: role assignment names must be deterministic GUIDs, so use `guid()` over scope, principal and role.

```bicep
param identityPrincipalId string

var blobDataContributor = 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'   // Storage Blob Data Contributor
var kvSecretsUser = '4633458b-17de-408a-b874-0445c86b69e6'         // Key Vault Secrets User
var sbDataSender = '69a216fc-b8fb-44d8-bc22-1f3c2cd27a39'          // Azure Service Bus Data Sender

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: 'stclaimsdocsdev' }
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' existing = {
  parent: storage
  name: 'default'
}
resource docsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' existing = {
  parent: blobService
  name: 'claim-documents'
}
resource blobRa 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(docsContainer.id, identityPrincipalId, blobDataContributor)
  scope: docsContainer
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', blobDataContributor)
    principalId: identityPrincipalId
    principalType: 'ServicePrincipal'
  }
}

// kvRa (scope: kv, role kvSecretsUser) and sbRa (scope: the claim-approved queue, role sbDataSender)
// follow exactly the same pattern.
```

The identity deploying this template needs permission to create role assignments (Owner, User Access Administrator or Role Based Access Control Administrator at that scope). Setting `principalType` avoids replication-delay failures for new identities.

## 7. Using Managed Identity from C#

**Configuration holds only endpoints:**

```json
{
  "AZURE_CLIENT_ID": "<id-claims-api-client-id>",
  "ClaimDocuments": { "ServiceUri": "https://stclaimsdocsdev.blob.core.windows.net" },
  "ServiceBus": { "FullyQualifiedNamespace": "sb-claims-dev.servicebus.windows.net" },
  "KeyVault": { "VaultUri": "https://kv-claims-dev.vault.azure.net/" },
  "ConnectionStrings": {
    "ClaimsDb": "Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;"
  }
}
```

(In Azure, set `AZURE_CLIENT_ID` as an app setting rather than in `appsettings.json`.)

```csharp
using Azure.Core;
using Azure.Identity;
using Azure.Messaging.ServiceBus;
using Azure.Security.KeyVault.Secrets;
using Azure.Storage.Blobs;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Azure;

var builder = WebApplication.CreateBuilder(args);

// Locally: your az/Visual Studio login. In Azure: the user-assigned identity from AZURE_CLIENT_ID.
TokenCredential credential = new DefaultAzureCredential();

builder.Services.AddAzureClients(c =>
{
    c.UseCredential(credential);
    c.AddBlobServiceClient(new Uri(builder.Configuration["ClaimDocuments:ServiceUri"]!));
    c.AddServiceBusClientWithNamespace(builder.Configuration["ServiceBus:FullyQualifiedNamespace"]!);
    c.AddSecretClient(new Uri(builder.Configuration["KeyVault:VaultUri"]!));
});

// Key Vault secrets as configuration (e.g. a third-party SMS key)
builder.Configuration.AddAzureKeyVault(new Uri(builder.Configuration["KeyVault:VaultUri"]!), credential);

// Azure SQL: Microsoft.Data.SqlClient gets the token itself via "Active Directory Default"
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));

var app = builder.Build();

app.MapPut("/claims/{id:int}/approve", async (int id, ClaimsDbContext db, ServiceBusClient bus) =>
{
    var claim = await db.Claims.FindAsync(id);
    if (claim is null) return Results.NotFound();
    claim.Status = "Approved";
    await db.SaveChangesAsync();

    await using var sender = bus.CreateSender("claim-approved");
    await sender.SendMessageAsync(new ServiceBusMessage(BinaryData.FromObjectAsJson(new { ClaimId = id }))
    {
        Subject = "ClaimApproved",
        MessageId = $"claim-approved-{id}"
    });
    return Results.Ok();
}).RequireAuthorization("ClaimsOfficer");

app.MapPost("/claims/{id:int}/documents", async (int id, IFormFile file, BlobServiceClient blobs) =>
{
    var blob = blobs.GetBlobContainerClient("claim-documents").GetBlobClient($"{id}/{file.FileName}");
    await using var stream = file.OpenReadStream();
    await blob.UploadAsync(stream, overwrite: true);
    return Results.Created(blob.Uri, null);
}).RequireAuthorization("ClaimsOfficer").DisableAntiforgery();

app.Run();
```

In real code, create the `ServiceBusSender` once (it is thread-safe and meant to be reused) rather than per request; it is inline here for brevity.

**Azure SQL with Entra authentication**

1. Set an **Entra admin** on the SQL server (a group such as `grp-claims-dba`), optionally **Entra-only authentication** (no SQL logins).
2. Connect as that admin and create a database user for the managed identity:

```sql
-- Run in TechNotesDb as an Entra admin. The name is the managed identity's name.
CREATE USER [id-claims-api] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [id-claims-api];
ALTER ROLE db_datawriter ADD MEMBER [id-claims-api];
-- Migrations run from the pipeline under a different identity with db_ddladmin, not the app.
```

3. Connection string authentication options in `Microsoft.Data.SqlClient`:

| `Authentication=` | Behaviour |
| --- | --- |
| `Active Directory Default` | Uses the `DefaultAzureCredential` chain: dev login locally, managed identity in Azure. For a user-assigned identity, it honours `AZURE_CLIENT_ID` (or add `User Id=<client-id>`) |
| `Active Directory Managed Identity` | Managed identity only; `User Id=<client-id>` for user-assigned |
| `Active Directory Interactive` | Browser prompt (tools, not services) |

**Picking a specific credential in production** (deterministic, faster startup):

```csharp
TokenCredential credential = builder.Environment.IsDevelopment()
    ? new DefaultAzureCredential()
    : new ManagedIdentityCredential(ManagedIdentityId.FromUserAssignedClientId(builder.Configuration["AZURE_CLIENT_ID"]!));
```

**The Function** uses identity-based connections: instead of a connection string, settings like `ServiceBusConnection__fullyQualifiedNamespace` (plus `__credential=managedidentity` and `__clientId` for user-assigned identities). See "Azure Functions".

## 8. Control Plane vs Data Plane

| | Control plane | Data plane |
| --- | --- | --- |
| Endpoint | `management.azure.com` (ARM) | Service endpoint: `stclaimsdocsdev.blob.core.windows.net`, `kv-claims-dev.vault.azure.net`, `sb-claims-dev.servicebus.windows.net`, SQL TDS endpoint |
| Operations | Create, configure, delete resources; list keys | Read/write blobs, get secrets, send messages, query data |
| Role permissions | `Actions` | `DataActions` |
| Example roles | Owner, Contributor, Reader, Storage Account Contributor | Storage Blob Data Reader/Contributor, Key Vault Secrets User, Service Bus Data Sender |

**Why it matters**

- **Owner of the subscription cannot read blobs with Entra auth** unless they also have a data role. That is by design. (They *can* list storage account keys via the control plane and use those, which is one reason to disable shared key access.)
- **Contributor + keys = data access.** Anyone who can call `listKeys` on a storage account or Service Bus gets full data access via keys. Disable local/shared-key auth (`--allow-shared-key-access false` on storage, `disableLocalAuth` on Service Bus) once everything uses Entra.
- **Key Vault** has two permission models: legacy **access policies** and **Azure RBAC**. Use Azure RBAC for new vaults so data access is managed like everything else.
- **Azure SQL and Cosmos DB** have their own data-plane permission systems (database users/roles, Cosmos data-plane role assignments).

## 9. Least Privilege and Scope Choices

| Scope | Pros | Cons | Use for |
| --- | --- | --- | --- |
| Management group / subscription | Few assignments | Far too broad for workloads | Platform teams, Reader for auditors |
| Resource group | Simple; covers all resources in the environment | Workload gets access to everything in the group | Developers in dev, pipelines |
| Resource | Precise | More assignments to manage | Workload identities (default) |
| Sub-resource (container, queue, secret) | Most precise | Many assignments; not every role supports it | Sensitive data: claim documents, a specific queue |

**Least-privilege checklist for the Claims platform**

- Separate identities per workload: API, Function, pipeline. Don't reuse one "god" identity.
- Read vs write roles: the API that only reads secrets gets Secrets **User**, not Secrets **Officer**.
- Sender vs receiver for messaging.
- No Owner/Contributor for app identities. A workload almost never needs control-plane rights.
- Use **role assignment conditions** (ABAC) when needed, e.g. Blob access only to paths with a given prefix or tag, or delegate role assignment rights only for specific roles.
- Use **Privileged Identity Management (PIM)** for just-in-time elevation of humans to Owner/Contributor in production (requires Entra ID P2 or equivalent licensing; check current docs).
- Review assignments regularly: `az role assignment list --scope <rg-id> -o table`.

## 10. Troubleshooting 403s and Propagation Delays

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `AuthorizationPermissionMismatch` (Blob 403) | Identity has no data role, or only a control-plane role | Assign Storage Blob Data Reader/Contributor |
| `AuthorizationFailure` (Blob 403) | Network: storage firewall/private endpoint blocks the caller | Allow the subnet/private endpoint; see "Networking Basics for Developers" |
| Works in Azure, 403 locally | Your user lacks the data role, or VS/CLI signed in to another account/tenant | Assign the role to you (or a dev group); check `az account show` and VS Azure Service Authentication |
| Works locally, fails in Azure | Wrong identity selected (user-assigned without `AZURE_CLIENT_ID`), identity not attached | Set `AZURE_CLIENT_ID`; check `az webapp identity show` |
| `ManagedIdentityCredential authentication unavailable` | Not running on an Azure resource with identity enabled | Enable identity; locally rely on dev credentials |
| Key Vault 403 `ForbiddenByRbac` | Vault uses RBAC but no Secrets User role; or vault uses access policies and you assigned RBAC | Check vault permission model; assign the right kind |
| Service Bus `UnauthorizedAccessException` | Missing Data Sender/Receiver at that entity scope | Assign at namespace or entity |
| SQL `Login failed for user '<token-identified principal>'` | No contained database user for the identity, or wrong database | `CREATE USER ... FROM EXTERNAL PROVIDER` in the right database |
| Assignment just made, still 403 | **Propagation delay** | Wait; role assignments typically take effect within minutes (docs mention up to around 10 minutes, longer in some cases). Restarting the app clears SDK token caches |
| Group-based access not working for a managed identity | Tokens cache group membership | Tokens for managed identities are cached by the platform for hours; assign roles directly to the identity or wait/restart |
| `PrincipalNotFound` when assigning | New identity not replicated yet | Use `--assignee-object-id` with `--assignee-principal-type ServicePrincipal`, or retry |

**Diagnosis steps**

```bash
# 1. Which identity is the app using?
az webapp identity show -g rg-claims-dev -n app-claims-api-dev
# 2. What roles does it have, where?
az role assignment list --assignee <principal-id> --all -o table
# 3. What does the role actually allow?
az role definition list --name "Storage Blob Data Contributor" --query "[0].permissions"
# 4. Activity log for denied control-plane operations
az monitor activity-log list -g rg-claims-dev --offset 1h --query "[?status.value=='Failed']" -o table
```

Enable storage/Key Vault resource logs to Log Analytics to see the caller's object ID and the status for data-plane requests. Decoding the token (`oid`, `aud`, `tid`) at jwt.ms in a debug session confirms which identity and audience were used.

## 11. Workload Identity Federation: GitHub Actions and AKS

Managed identity works only for code running **on Azure resources**. For workloads elsewhere (GitHub Actions runners, Kubernetes pods, another cloud), **workload identity federation** lets an Entra app registration or user-assigned managed identity **trust tokens from an external OIDC issuer**. No secret is stored anywhere.

### GitHub Actions

```bash
az identity create -g rg-claims-shared -n id-claims-deploy
az identity federated-credential create -g rg-claims-shared --identity-name id-claims-deploy \
  --name github-claims-main \
  --issuer "https://token.actions.githubusercontent.com" \
  --subject "repo:<org>/<repo>:environment:dev" \
  --audiences "api://AzureADTokenExchange"

az role assignment create --assignee-object-id $(az identity show -g rg-claims-shared -n id-claims-deploy --query principalId -o tsv) \
  --assignee-principal-type ServicePrincipal --role Contributor \
  --scope $(az group show -n rg-claims-dev --query id -o tsv)
```

```yaml
permissions:
  id-token: write
  contents: read

jobs:
  deploy:
    runs-on: ubuntu-latest
    environment: dev            # must match the federated credential subject
    steps:
      - uses: azure/login@v2
        with:
          client-id: ${{ vars.AZURE_CLIENT_ID }}        # id-claims-deploy client ID (not a secret)
          tenant-id: ${{ vars.AZURE_TENANT_ID }}
          subscription-id: ${{ vars.AZURE_SUBSCRIPTION_ID }}
      - run: az deployment group create -g rg-claims-dev -f infra/main.bicep
```

The **subject** decides which workflows can use the identity: a specific environment, branch (`repo:<org>/<repo>:ref:refs/heads/main`) or pull requests. Keep it narrow. Full pipeline in "CI/CD with GitHub Actions & Azure DevOps".

### AKS workload identity

```bash
az aks update -g rg-claims-dev -n aks-claims-dev --enable-oidc-issuer --enable-workload-identity
ISSUER=$(az aks show -g rg-claims-dev -n aks-claims-dev --query oidcIssuerProfile.issuerUrl -o tsv)
az identity federated-credential create -g rg-claims-dev --identity-name id-claims-api \
  --name aks-claims-api --issuer $ISSUER \
  --subject "system:serviceaccount:claims:claims-api" --audiences "api://AzureADTokenExchange"
```

```yaml
apiVersion: v1
kind: ServiceAccount
metadata:
  name: claims-api
  namespace: claims
  annotations:
    azure.workload.identity/client-id: "<id-claims-api-client-id>"
---
# In the Deployment's pod template
metadata:
  labels:
    azure.workload.identity/use: "true"
spec:
  serviceAccountName: claims-api
```

The webhook injects environment variables and a projected token file; `DefaultAzureCredential` picks it up via `WorkloadIdentityCredential`. The same C# code runs on App Service, Container Apps and AKS.

## 12. Practice

1. **Create and attach.** Create `id-claims-api`, attach it to `app-claims-api-dev` (or `ca-claims-api`), set `AZURE_CLIENT_ID`, and confirm with `az webapp identity show`.
2. **Blob with no keys.** Assign Storage Blob Data Contributor on `claim-documents` only, deploy the upload endpoint, upload a document for claim 1002, then set `--allow-shared-key-access false` on the storage account and confirm the app still works.
   *Hint:* `az storage account update -n stclaimsdocsdev -g rg-claims-dev --allow-shared-key-access false`.
3. **SQL passwordless.** Set an Entra admin on `sql-claims-dev`, create the contained user for `id-claims-api` with read/write roles, and switch the connection string to `Authentication=Active Directory Default`. Query claim 1007 from the deployed API.
4. **Least privilege review.** Give the Function only Data Receiver on `claim-approved`. Try sending from the Function and observe the 403; explain why that is correct.
5. **Federate GitHub.** Create `id-claims-deploy` with a federated credential for your repo's `dev` environment and run a workflow that executes `az group show -n rg-claims-dev` with no secrets stored.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Managed identities remove secrets: Azure manages the credential; code gets tokens from the platform.
- System-assigned = tied to one resource; user-assigned = standalone, shareable, pre-provisioned roles.
- `AZURE_CLIENT_ID` tells `DefaultAzureCredential`/`ManagedIdentityCredential` which user-assigned identity to use.
- RBAC = principal + role definition + scope = role assignment; inherited downwards, additive.
- Control plane (ARM, `Actions`) and data plane (`DataActions`) are separate: Owner does not imply blob access.
- Claims roles: Storage Blob Data Contributor, Key Vault Secrets User, Service Bus Data Sender/Receiver, SQL contained users from external provider.
- Assign at the narrowest practical scope, one identity per workload, no Owner/Contributor for apps.
- Disable keys/local auth once everything uses Entra.
- 403 right after assigning a role is often propagation delay; also check network rules and which identity is used.
- Workload identity federation gives GitHub Actions and AKS secretless access.

**Cheat sheet**

```bash
az identity create -g rg-claims-dev -n id-claims-api
az webapp identity assign -g rg-claims-dev -n app-claims-api-dev --identities <identity-resource-id>
az functionapp identity assign -g rg-claims-dev -n func-claims-dev
az containerapp identity assign -g rg-claims-dev -n ca-claims-api --user-assigned <identity-resource-id>
az role assignment create --assignee-object-id <principal-id> --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" --scope <storage-id>/blobServices/default/containers/claim-documents
az role assignment list --assignee <principal-id> --all -o table
az identity federated-credential create -g <rg> --identity-name <id> --name gh \
  --issuer https://token.actions.githubusercontent.com --subject repo:<org>/<repo>:environment:dev \
  --audiences api://AzureADTokenExchange
```

```csharp
var credential = new DefaultAzureCredential();                       // honours AZURE_CLIENT_ID
var mi = new ManagedIdentityCredential(ManagedIdentityId.FromUserAssignedClientId("<client-id>"));
var blobs = new BlobServiceClient(new Uri("https://stclaimsdocsdev.blob.core.windows.net"), credential);
var bus = new ServiceBusClient("sb-claims-dev.servicebus.windows.net", credential);
var secrets = new SecretClient(new Uri("https://kv-claims-dev.vault.azure.net/"), credential);
// SQL: "Server=tcp:sql-claims-dev.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;"
```

**Checklist**

- [ ] Explain why managed identity beats keys and connection strings
- [ ] Choose system-assigned vs user-assigned for a scenario
- [ ] Enable identities on App Service, Functions and Container Apps
- [ ] Explain principal, role definition, scope and assignment
- [ ] Assign data-plane roles with the CLI and Bicep at narrow scopes
- [ ] Connect to Blob, Service Bus, Key Vault and SQL from C# without secrets
- [ ] Create a SQL contained user for a managed identity
- [ ] Disable shared key/local auth after moving to Entra
- [ ] Troubleshoot a 403 (identity, role, scope, network, propagation)
- [ ] Set up federated credentials for GitHub Actions

**Interview questions (short answers)**

1. **What is a managed identity?** An Entra identity for an Azure resource whose credentials Azure manages, letting code get tokens without storing secrets.
2. **System-assigned vs user-assigned?** System-assigned is tied to one resource's lifecycle; user-assigned is a standalone resource that can be shared and pre-assigned roles.
3. **How does code select a user-assigned identity?** By client ID (or resource ID), e.g. `AZURE_CLIENT_ID` setting or `ManagedIdentityId.FromUserAssignedClientId`.
4. **What makes up an Azure role assignment?** A security principal, a role definition and a scope.
5. **Are role assignments inherited?** Yes, from management group down to resource; and they are additive.
6. **Why can a subscription Owner get 403 reading blobs?** Owner is a control-plane role; blob access with Entra needs a data-plane role such as Storage Blob Data Reader.
7. **Which role lets an app read Key Vault secrets?** Key Vault Secrets User (with the vault on the Azure RBAC permission model).
8. **How does a managed identity access Azure SQL?** Create a contained database user `FROM EXTERNAL PROVIDER`, grant database roles, and use `Authentication=Active Directory Default` (or Managed Identity).
9. **Control plane vs data plane?** Control plane manages resources through ARM; data plane accesses the data in them at the service endpoint; they use different permissions.
10. **What scope would you use for the API's blob access?** The `claim-documents` container (or at most the storage account), not the resource group or subscription.
11. **Why do you sometimes get 403 right after assigning a role?** Role assignment propagation and token caching; wait a few minutes or restart to refresh tokens.
12. **What is workload identity federation?** Trusting an external OIDC issuer's tokens (GitHub, Kubernetes) for an Entra identity so external workloads authenticate without secrets.
13. **Why disable shared key access on storage?** Keys bypass RBAC and grant full access; anyone with `listKeys` rights could use them.
14. **Azure RBAC vs Entra roles vs app roles?** Azure RBAC controls Azure resources; Entra roles control the directory; app roles control features inside your application.
15. **Should a web app's identity be Contributor?** No; workloads need data-plane roles on specific resources, not control-plane rights.
