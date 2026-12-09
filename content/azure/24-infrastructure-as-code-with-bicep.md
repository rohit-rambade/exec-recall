# Infrastructure as Code with Bicep

Describe Azure resources in code so every environment is created the same way: why IaC matters, Bicep vs ARM JSON vs Terraform, the Bicep language, modules and `.bicepparam` files, a full set of core resources for the Claims platform, `what-if` previews, deployment stacks, Azure Verified Modules and linting.

## 1. Why Infrastructure as Code

Clicking resources together in the portal works once. It fails the second time: someone forgets a setting in `test`, production has a firewall rule nobody remembers adding, and nobody can say what changed last Tuesday.

**Infrastructure as Code (IaC)** means the desired state of your infrastructure lives in files in Git.

| Benefit | What it gives the Claims team |
| --- | --- |
| **Repeatable** | `dev`, `test` and `prod` are created from the same template with different parameters |
| **Reviewable** | Changes go through pull requests; `what-if` output shows exactly what will change |
| **Versioned** | Git history shows who changed what and when; roll back by redeploying an older commit |
| **Self-documenting** | The template is the inventory of what exists and how it is wired |
| **Automatable** | CI/CD deploys infrastructure the same way it deploys code (see "CI/CD with GitHub Actions & Azure DevOps") |
| **Disposable environments** | Spin up a full environment for a feature branch, delete it afterwards |

**Declarative, idempotent deployments.** You describe *what* should exist, not the steps to create it. Azure Resource Manager (ARM) compares the template with what exists and creates or updates resources to match. Deploying the same template twice changes nothing the second time.

## 2. Bicep vs ARM JSON vs Terraform

| | Bicep | ARM JSON templates | Terraform (AzureRM / AzAPI providers) |
| --- | --- | --- | --- |
| Author | Microsoft | Microsoft | HashiCorp (and community) |
| Language | Concise DSL, compiles to ARM JSON | Verbose JSON with expression strings | HCL |
| State | **No state file**; Azure is the source of truth | No state file | **State file** you must store and lock (e.g. in a storage account) |
| New Azure features | Available on day one (any API version) | Day one | Usually quick, sometimes lags; AzAPI provider covers gaps |
| Multi-cloud / SaaS | Azure only (extensions for some others, e.g. Microsoft Graph, check status) | Azure only | Many providers (Azure, AWS, GitHub, Datadog, ...) |
| Preview changes | `az deployment group what-if` | `what-if` | `terraform plan` |
| Remove resources no longer in code | Complete mode (rare) or **deployment stacks** | Same | Built in (state-driven) |
| Tooling | VS Code extension: IntelliSense, type checking, linter | Weak authoring experience | Strong ecosystem |
| Best fit | Azure-only teams, .NET shops on Azure | Legacy templates, generated output | Multi-cloud or existing Terraform teams |

ARM JSON is what Bicep compiles to; you rarely write it by hand today. `az bicep decompile --file template.json` converts existing ARM JSON to Bicep as a starting point.

## 3. Bicep Language Essentials

**Resources.** `resource <symbolic name> '<type>@<api version>' = { ... }`. The symbolic name is used to reference the resource elsewhere in the file.

```bicep
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaimsdocsdev'
  location: 'centralindia'
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false        // force Entra ID (managed identity) access
  }
}

output storageId string = storage.id
output blobEndpoint string = storage.properties.primaryEndpoints.blob
```

**Parameters with decorators**

```bicep
@description('Environment name, used in resource names')
@allowed([ 'dev', 'test', 'prod' ])
param environmentName string

@description('Azure region; defaults to the resource group region')
param location string = resourceGroup().location

@minLength(3)
@maxLength(24)
param storageAccountName string = 'stclaimsdocs${environmentName}'

@secure()                                  // not logged in deployment history
param sqlAdminPassword string = ''         // prefer Entra-only auth; shown for completeness

@minValue(1)
@maxValue(10)
param apiMinReplicas int = 1

param tags object = {
  app: 'claims'
  env: environmentName
}
```

**Variables, string interpolation and `uniqueString`**

```bicep
var suffix = uniqueString(resourceGroup().id)            // deterministic 13-char hash: same RG = same value
var kvName = 'kv-claims-${environmentName}-${take(suffix, 4)}'
var isProd = environmentName == 'prod'
var queueNames = [ 'claim-approved', 'claim-rejected' ]
```

Globally unique names (storage, Key Vault, SQL server, App Service) collide across all Azure customers. `uniqueString(resourceGroup().id)` gives a stable suffix per resource group so redeploying does not create new names.

**Referencing existing resources**

```bicep
// A Log Analytics workspace owned by the platform team, in another resource group
resource sharedLogs 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = {
  name: 'log-platform-shared'
  scope: resourceGroup('rg-platform-shared')
}

output workspaceId string = sharedLogs.id
```

`existing` does not deploy anything; it lets you read properties and IDs.

**Child resources**: use `parent` (preferred) or nesting.

```bicep
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 14 }
    isVersioningEnabled: true
  }
}

resource docsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'claim-documents'
  properties: { publicAccess: 'None' }
}
```

**Loops and conditions**

```bicep
resource queues 'Microsoft.ServiceBus/namespaces/queues@2021-11-01' = [for q in queueNames: {
  parent: serviceBus
  name: q
  properties: { maxDeliveryCount: 10, deadLetteringOnMessageExpiration: true }
}]

// Only production gets a zone-redundant, more expensive cache
resource redis 'Microsoft.Cache/redis@2024-03-01' = if (isProd) {
  name: 'redis-claims-${environmentName}'
  location: location
  properties: { sku: { name: 'Standard', family: 'C', capacity: 1 } }
}

// Loop with index
output queueIds array = [for (q, i) in queueNames: queues[i].id]

// Ternary
var sqlSku = isProd ? { name: 'GP_Gen5_2', tier: 'GeneralPurpose' } : { name: 'GP_S_Gen5_1', tier: 'GeneralPurpose' }
```

**Dependencies.** Bicep infers dependencies when one resource references another (`storage.id`, `parent: storage`). You rarely need `dependsOn`.

**Useful functions**

| Function | Example | Purpose |
| --- | --- | --- |
| `resourceGroup()`, `subscription()`, `tenant()` | `resourceGroup().location` | Deployment scope info |
| `uniqueString(...)` | `uniqueString(resourceGroup().id)` | Stable hash for names |
| `guid(...)` | `guid(storage.id, identity.id, roleId)` | Deterministic GUID (role assignment names) |
| `subscriptionResourceId(...)` | `subscriptionResourceId('Microsoft.Authorization/roleDefinitions', id)` | Build resource IDs |
| `take`, `toLower`, `replace`, `format` | `toLower('ST${x}')` | String manipulation |
| `environment()` | `environment().suffixes.sqlServerHostname` | Cloud-specific suffixes (public, sovereign clouds) |
| `loadTextContent`, `loadJsonContent` | `loadJsonContent('roles.json')` | Load files at compile time |

**User-defined types** (newer Bicep) let you describe parameter shapes:

```bicep
type queueConfig = {
  name: string
  @minValue(1)
  maxDeliveryCount: int
}
param queues queueConfig[] = [ { name: 'claim-approved', maxDeliveryCount: 10 } ]
```

## 4. Modules

A **module** is another Bicep file called from your main file. Use modules to split by component and reuse across environments or apps.

```text
infra/
  main.bicep                    # orchestrates modules, resource group scope
  main.dev.bicepparam
  main.prod.bicepparam
  bicepconfig.json              # linter settings
  modules/
    monitoring.bicep            # Log Analytics + Application Insights
    keyvault.bicep
    storage.bicep
    sql.bicep
    servicebus.bicep
    identity.bicep              # user-assigned identity + role assignments
    containerapp.bicep          # environment + app
```

```bicep
// main.bicep
module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'                       // deployment name (optional in recent Bicep versions)
  params: {
    environmentName: environmentName
    location: location
  }
}

module api 'modules/containerapp.bicep' = {
  name: 'containerapp'
  params: {
    location: location
    logAnalyticsWorkspaceId: monitoring.outputs.workspaceId    // implicit dependency
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
  }
}
```

Modules can target another scope (`scope: resourceGroup('rg-claims-shared')`), and can be published to a private **Bicep registry** (an Azure Container Registry) and consumed as `br:acrclaimsdev.azurecr.io/bicep/modules/storage:1.0.0`.

## 5. Parameter Files per Environment

`.bicepparam` files are typed parameter files tied to a template with `using`.

```bicep
// main.dev.bicepparam
using './main.bicep'

param environmentName = 'dev'
param location = 'centralindia'
param apiMinReplicas = 0                     // scale to zero in dev
param sqlEntraAdminGroupName = 'sg-claims-dev-sqladmins'
param sqlEntraAdminGroupObjectId = '00000000-0000-0000-0000-000000000000'   // placeholder
param containerImage = 'mcr.microsoft.com/k8se/quickstart:latest'         // placeholder until the first real deploy
```

```bicep
// main.prod.bicepparam
using './main.bicep'

param environmentName = 'prod'
param location = 'centralindia'
param apiMinReplicas = 2
param sqlEntraAdminGroupName = 'sg-claims-prod-sqladmins'
param sqlEntraAdminGroupObjectId = '00000000-0000-0000-0000-000000000000'
param containerImage = 'acrclaimsdev.azurecr.io/claims-api:1.4.0'
```

Secrets do not belong in parameter files. If a template truly needs one, read it at deploy time with `getSecret` from an existing Key Vault (`az.getSecret('<subId>', '<rg>', '<kv>', '<secret>')` in `.bicepparam`) or pass it from a pipeline secret. Better: design it away with managed identity and Entra-only auth.

## 6. Claims Platform Core Resources in Bicep

One resource-group-scoped template (shown as a single file for reading; split into modules in practice). API versions are examples; the Bicep linter flags older ones and suggests newer.

```bicep
// infra/main.bicep
targetScope = 'resourceGroup'

@allowed([ 'dev', 'test', 'prod' ])
param environmentName string
param location string = resourceGroup().location
param containerImage string
param apiMinReplicas int = 1
param sqlEntraAdminGroupName string
param sqlEntraAdminGroupObjectId string

var suffix = take(uniqueString(resourceGroup().id), 5)
var tags = { app: 'claims', env: environmentName }

// Built-in role definition IDs (stable GUIDs; verify in Microsoft Learn "Azure built-in roles")
var roles = {
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  serviceBusDataSender: '69a216fc-b8fb-44d8-bc22-1f3c2cd27a39'
}

// ---------- Monitoring ----------
resource logs 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'log-claims-${environmentName}'
  location: location
  tags: tags
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: 'appi-claims-${environmentName}'
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: logs.id
    DisableLocalAuth: true            // require Entra auth for ingestion; verify your SDK setup supports it
  }
}

// ---------- Identity ----------
resource apiIdentity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-claims-api'
  location: location
  tags: tags
}

// ---------- Key Vault ----------
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'kv-claims-${environmentName}-${suffix}'
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
    publicNetworkAccess: 'Enabled'       // 'Disabled' + private endpoint in production
  }
}

// ---------- Storage ----------
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaimsdocs${environmentName}${suffix}'
  location: location
  tags: tags
  sku: { name: environmentName == 'prod' ? 'Standard_ZRS' : 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    minimumTlsVersion: 'TLS1_2'
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false
    supportsHttpsTrafficOnly: true
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    deleteRetentionPolicy: { enabled: true, days: 14 }
    containerDeleteRetentionPolicy: { enabled: true, days: 14 }
    isVersioningEnabled: true
  }
}

resource docs 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'claim-documents'
  properties: { publicAccess: 'None' }
}

// ---------- Azure SQL (Entra-only authentication) ----------
resource sql 'Microsoft.Sql/servers@2021-11-01' = {
  name: 'sql-claims-${environmentName}-${suffix}'
  location: location
  tags: tags
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      login: sqlEntraAdminGroupName
      sid: sqlEntraAdminGroupObjectId
      principalType: 'Group'
      tenantId: subscription().tenantId
    }
  }
}

resource db 'Microsoft.Sql/servers/databases@2021-11-01' = {
  parent: sql
  name: 'TechNotesDb'
  location: location
  tags: tags
  sku: environmentName == 'prod'
    ? { name: 'GP_Gen5_2', tier: 'GeneralPurpose' }
    : { name: 'GP_S_Gen5_1', tier: 'GeneralPurpose' }     // serverless, auto-pause in dev
  properties: {
    zoneRedundant: environmentName == 'prod'
  }
}

// Allow Azure services (simple dev setup; use private endpoints in production)
resource sqlAllowAzure 'Microsoft.Sql/servers/firewallRules@2021-11-01' = if (environmentName != 'prod') {
  parent: sql
  name: 'AllowAllAzureIps'
  properties: { startIpAddress: '0.0.0.0', endIpAddress: '0.0.0.0' }
}

// ---------- Service Bus ----------
resource sb 'Microsoft.ServiceBus/namespaces@2021-11-01' = {
  name: 'sb-claims-${environmentName}-${suffix}'
  location: location
  tags: tags
  sku: { name: 'Standard', tier: 'Standard' }
  properties: { disableLocalAuth: true }     // managed identity only
}

resource claimApproved 'Microsoft.ServiceBus/namespaces/queues@2021-11-01' = {
  parent: sb
  name: 'claim-approved'
  properties: {
    maxDeliveryCount: 10
    lockDuration: 'PT1M'
    deadLetteringOnMessageExpiration: true
  }
}

// ---------- Role assignments for the API identity ----------
resource kvSecretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(kv.id, apiIdentity.id, roles.keyVaultSecretsUser)
  scope: kv
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource blobContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(storage.id, apiIdentity.id, roles.storageBlobDataContributor)
  scope: storage                 // could be scoped to the container only
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

resource sbSender 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(claimApproved.id, apiIdentity.id, roles.serviceBusDataSender)
  scope: claimApproved
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.serviceBusDataSender)
    principalId: apiIdentity.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------- Container Apps ----------
resource caEnv 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: 'cae-claims-${environmentName}'
  location: location
  tags: tags
  properties: {
    appLogsConfiguration: {
      destination: 'log-analytics'
      logAnalyticsConfiguration: {
        customerId: logs.properties.customerId
        sharedKey: logs.listKeys().primarySharedKey
      }
    }
  }
}

resource api 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-claims-api'
  location: location
  tags: union(tags, { 'azd-service-name': 'api' })
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${apiIdentity.id}': {} }
  }
  properties: {
    managedEnvironmentId: caEnv.id
    configuration: {
      ingress: { external: true, targetPort: 8080, transport: 'auto' }
      // registries: [ { server: 'acrclaimsdev.azurecr.io', identity: apiIdentity.id } ]   // AcrPull role needed
    }
    template: {
      containers: [
        {
          name: 'api'
          image: containerImage
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'ASPNETCORE_ENVIRONMENT', value: environmentName == 'prod' ? 'Production' : 'Development' }
            { name: 'AZURE_CLIENT_ID', value: apiIdentity.properties.clientId }
            { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsights.properties.ConnectionString }
            { name: 'ConnectionStrings__ClaimsDb', value: 'Server=tcp:${sql.properties.fullyQualifiedDomainName},1433;Database=TechNotesDb;Authentication=Active Directory Managed Identity;User Id=${apiIdentity.properties.clientId};Encrypt=True' }
            { name: 'Storage__BlobEndpoint', value: storage.properties.primaryEndpoints.blob }
            { name: 'ServiceBus__Namespace', value: '${sb.name}.servicebus.windows.net' }
            { name: 'KeyVault__Uri', value: kv.properties.vaultUri }
          ]
          probes: [
            { type: 'Liveness', httpGet: { path: '/health/live', port: 8080 } }
            { type: 'Readiness', httpGet: { path: '/health/ready', port: 8080 } }
          ]
        }
      ]
      scale: {
        minReplicas: apiMinReplicas
        maxReplicas: 10
        rules: [ { name: 'http', http: { metadata: { concurrentRequests: '50' } } } ]
      }
    }
  }
}

output apiUrl string = 'https://${api.properties.configuration.ingress.fqdn}'
output apiIdentityClientId string = apiIdentity.properties.clientId
output keyVaultName string = kv.name
output sqlServerFqdn string = sql.properties.fullyQualifiedDomainName
```

**Things Bicep does not do for you here**

- **SQL database users for managed identities are not RBAC.** After deployment, an Entra admin runs `CREATE USER [id-claims-api] FROM EXTERNAL PROVIDER; ALTER ROLE db_datareader ADD MEMBER [id-claims-api]; ...` (see "Azure SQL Database"). A deployment script resource or pipeline step can automate it.
- Role assignments take a few minutes to propagate; the first requests after a fresh deployment may get 403.
- The `listKeys()` call for the Log Analytics shared key is a common pattern for Container Apps logs; newer options (Azure Monitor destination) avoid shared keys. Check current docs.
- `Application_Type`, SKU names and property names vary by API version. Let IntelliSense guide you.

## 7. Deploy: what-if and create

```bash
az login
az account set --subscription "<subscription-name-or-id>"
az group create -n rg-claims-dev -l centralindia --tags app=claims env=dev

# Build and lint locally (catches errors before Azure sees them)
az bicep build --file infra/main.bicep          # produces main.json
az bicep lint --file infra/main.bicep

# Preview changes: create, modify, delete (complete mode), no change, ignore
az deployment group what-if \
  -g rg-claims-dev \
  --template-file infra/main.bicep \
  --parameters infra/main.dev.bicepparam

# Deploy (incremental mode is the default)
az deployment group create \
  -g rg-claims-dev \
  -n claims-$(date +%Y%m%d%H%M) \
  --template-file infra/main.bicep \
  --parameters infra/main.dev.bicepparam

# Read outputs
az deployment group show -g rg-claims-dev -n <deployment-name> --query properties.outputs

# Override a single parameter on the command line
az deployment group create -g rg-claims-dev --template-file infra/main.bicep \
  --parameters infra/main.dev.bicepparam --parameters containerImage=acrclaimsdev.azurecr.io/claims-api:1.4.1
```

**Deployment scopes**

| Scope | Command | Typical content |
| --- | --- | --- |
| Resource group | `az deployment group create` | Application resources |
| Subscription | `az deployment sub create -l centralindia` | Resource groups, policy assignments, budgets |
| Management group | `az deployment mg create` | Policies across subscriptions |
| Tenant | `az deployment tenant create` | Management groups |

A subscription-scoped `main.bicep` (`targetScope = 'subscription'`) can create `rg-claims-dev` and then deploy a module into it, so one command builds everything.

**Incremental vs complete mode.** Incremental (default) adds and updates resources but leaves resources not in the template alone. Complete mode deletes resources in the resource group that are not in the template; it is risky and rarely used. For "remove what is no longer in code", prefer deployment stacks.

**what-if caveats.** It can show noise (properties the service normalises) and cannot always predict values computed at deploy time. Read it as a review aid, not a guarantee.

## 8. Deployment Stacks (Briefly)

A **deployment stack** is a deployment that remembers the resources it manages. When you remove a resource from the template, the stack can **detach** or **delete** it, and **deny settings** can prevent changes outside the stack (for example portal edits). Check current Microsoft Learn docs for flag names and status.

```bash
az stack group create \
  --name stack-claims-dev \
  --resource-group rg-claims-dev \
  --template-file infra/main.bicep \
  --parameters infra/main.dev.bicepparam \
  --action-on-unmanage deleteResources \
  --deny-settings-mode none

az stack group delete --name stack-claims-dev --resource-group rg-claims-dev --action-on-unmanage deleteAll
```

Use `--action-on-unmanage detachAll` while you are learning; deleting databases by accident is not a lesson you want.

## 9. Azure Verified Modules (Briefly)

**Azure Verified Modules (AVM)** are Microsoft-maintained Bicep (and Terraform) modules in the public Bicep registry that follow Well-Architected defaults: diagnostic settings, role assignments, private endpoints and locks exposed as parameters.

```bicep
// Versions change; pin to a specific version and check the AVM index for the latest
module kvAvm 'br/public:avm/res/key-vault/vault:0.11.0' = {
  name: 'kv'
  params: {
    name: 'kv-claims-${environmentName}-${suffix}'
    location: location
    enablePurgeProtection: true
    roleAssignments: [
      {
        principalId: apiIdentity.properties.principalId
        roleDefinitionIdOrName: 'Key Vault Secrets User'
        principalType: 'ServicePrincipal'
      }
    ]
    diagnosticSettings: [ { workspaceResourceId: logs.id } ]
  }
}
```

Trade-off: less code and good defaults, but large modules with many parameters and version upgrades to track. Hand-written resources are easier to read when learning.

## 10. Linting and Best Practices

```json
// infra/bicepconfig.json
{
  "analyzers": {
    "core": {
      "enabled": true,
      "rules": {
        "no-hardcoded-location": { "level": "error" },
        "secure-secrets-in-params": { "level": "error" },
        "outputs-should-not-contain-secrets": { "level": "error" },
        "use-recent-api-versions": { "level": "warning" },
        "no-unused-params": { "level": "warning" }
      }
    }
  }
}
```

**Best practices**

- Parameterise environment differences; keep everything else in the template. Default `location` to `resourceGroup().location`.
- Use consistent naming (`<type>-<app>-<env>`) and tags (`app`, `env`, `owner`, `costCenter`).
- Never output secrets (`listKeys()` results, connection strings with keys). Prefer managed identity and `disableLocalAuth`.
- Use `guid()` with stable inputs for role assignment names so redeploys are idempotent.
- Keep modules small and focused; avoid one module per property.
- Run `what-if` in pull requests; deploy from the pipeline, not laptops, for shared environments.
- Add resource locks (`CanNotDelete`) to production databases and vaults.
- Do not mix portal edits with IaC; drift is overwritten or, worse, silently kept. Deployment stack deny settings or Azure Policy help.
- Pin API versions and module versions; upgrade deliberately.

## 11. Terraform Equivalent (Briefly)

For comparison, the storage account and container in Terraform with the AzureRM provider (argument names vary by provider version):

```text
# main.tf
terraform {
  required_providers {
    azurerm = { source = "hashicorp/azurerm", version = "~> 4.0" }
  }
  backend "azurerm" {}                      # state stored in a storage account
}

provider "azurerm" {
  features {}
  storage_use_azuread = true
}

resource "azurerm_resource_group" "claims" {
  name     = "rg-claims-dev"
  location = "centralindia"
}

resource "azurerm_storage_account" "docs" {
  name                            = "stclaimsdocsdev"
  resource_group_name             = azurerm_resource_group.claims.name
  location                        = azurerm_resource_group.claims.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false
}

resource "azurerm_storage_container" "claim_documents" {
  name                  = "claim-documents"
  storage_account_id    = azurerm_storage_account.docs.id
  container_access_type = "private"
}
```

```bash
terraform init && terraform plan -out tfplan && terraform apply tfplan
```

The workflow is similar (`plan` ≈ `what-if`), but Terraform keeps a state file that must be stored securely and locked, and it deletes resources removed from code by default.

## 12. Common Mistakes

| Mistake | Fix |
| --- | --- |
| Hard-coded names that collide globally | `uniqueString(resourceGroup().id)` suffix |
| Secrets in `.bicepparam` committed to Git | Managed identity, `@secure()`, `getSecret`, pipeline secrets |
| Outputting connection strings with keys | Output endpoints and identity IDs only |
| Random `guid()` (e.g. `newGuid()`) for role assignment names | Deterministic `guid(scope, principal, role)` |
| Using complete mode to "clean up" | Deployment stacks, or delete explicitly |
| Assuming RBAC covers SQL data access | Create database users from external provider |
| Ignoring `what-if` deletes and replaces | Review it in the PR; block merges on unexpected deletes |
| Portal changes in IaC-managed environments | Make the change in code; use deny settings or policy |

## 13. Practice

1. **First template.** Write `storage.bicep` with a storage account (no shared key, no public blob access) and a `claim-documents` container. Deploy to `rg-claims-dev`, then deploy again and confirm nothing changes.
   *Hint:* `az deployment group what-if` the second time should show "NoChange".
2. **Parameters per environment.** Add `environmentName` with `@allowed`, use `Standard_ZRS` only for `prod`, and create `main.dev.bicepparam` and `main.prod.bicepparam`.
3. **Loop.** Create Service Bus queues `claim-approved` and `claim-rejected` from an array, and output their IDs.
4. **Role assignment.** Create `id-claims-api` and give it Storage Blob Data Contributor on the storage account with a deterministic `guid()` name. Redeploy and confirm no duplicate assignment error.
   *Hint:* `guid(storage.id, identity.id, roleId)`.
5. **Modules and what-if in review.** Split the template into `monitoring`, `storage` and `containerapp` modules, change the container CPU, and read the `what-if` output to see only that property change.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- IaC makes environments repeatable, reviewable and versioned; deployments are declarative and idempotent.
- Bicep compiles to ARM JSON, has no state file and supports every Azure API version on day one.
- Core syntax: `param` with decorators, `var`, `resource`, `output`, `existing`, `parent`, loops `[for ...]`, conditions `if (...)`, interpolation `'${x}'`.
- `uniqueString(resourceGroup().id)` for stable unique names; `guid()` for role assignment names.
- Modules split templates; `.bicepparam` files hold per-environment values (never secrets).
- Always run `what-if` before `create`; incremental mode is the default.
- Deployment stacks manage lifecycle (delete/detach unmanaged resources, deny settings).
- Azure Verified Modules give vetted, Well-Architected defaults.
- Terraform is the multi-cloud alternative with a state file.

**Cheat sheet**

```bash
az bicep install && az bicep upgrade
az bicep build --file infra/main.bicep
az bicep lint --file infra/main.bicep
az bicep decompile --file template.json
az group create -n rg-claims-dev -l centralindia
az deployment group what-if -g rg-claims-dev --template-file infra/main.bicep --parameters infra/main.dev.bicepparam
az deployment group create  -g rg-claims-dev --template-file infra/main.bicep --parameters infra/main.dev.bicepparam
az deployment sub create -l centralindia --template-file infra/sub.bicep --parameters environmentName=dev
az deployment group list -g rg-claims-dev -o table
az stack group create --name stack-claims-dev -g rg-claims-dev --template-file infra/main.bicep --parameters infra/main.dev.bicepparam --action-on-unmanage detachAll --deny-settings-mode none
```

```bicep
param location string = resourceGroup().location
var suffix = uniqueString(resourceGroup().id)
resource x 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: 'stclaimsdocsdev' }
resource q 'Microsoft.ServiceBus/namespaces/queues@2021-11-01' = [for n in names: { parent: sb, name: n }]
resource r 'Microsoft.Cache/redis@2024-03-01' = if (isProd) { /* ... */ }
module m 'modules/storage.bicep' = { name: 'storage', params: { location: location } }
```

**Checklist**

- [ ] All shared environments are deployed from Bicep in Git, not the portal
- [ ] Location defaults to the resource group; names use a stable unique suffix
- [ ] Per-environment `.bicepparam` files; no secrets in them
- [ ] Managed identity and role assignments in code; `disableLocalAuth` where supported
- [ ] Role assignment names use deterministic `guid()`
- [ ] Linter configured in `bicepconfig.json`; builds clean
- [ ] `what-if` runs on every pull request; deploy runs from the pipeline
- [ ] Production resources have locks, soft delete, purge protection
- [ ] Post-deployment steps (SQL users) are automated or documented

**Interview questions (short answers)**

1. **What is Infrastructure as Code?** Defining infrastructure in version-controlled files that a tool deploys declaratively, giving repeatable and reviewable environments.
2. **What is Bicep?** A Microsoft domain-specific language for Azure that compiles to ARM JSON templates and is deployed by Azure Resource Manager.
3. **Bicep vs Terraform?** Bicep is Azure-only, has no state file and gets new APIs immediately; Terraform is multi-cloud, uses a state file and has a broad provider ecosystem.
4. **Does Bicep have a state file?** No; Azure Resource Manager is the source of truth.
5. **What does `what-if` do?** Previews the creates, modifications and deletes a deployment would make without applying them.
6. **Incremental vs complete mode?** Incremental adds/updates only; complete also deletes resources in the resource group that are not in the template.
7. **What is `existing` for?** Referencing a resource that already exists (possibly in another scope) to read its properties without deploying it.
8. **How do you make names globally unique but stable?** Append `uniqueString(resourceGroup().id)` (or a slice of it).
9. **How do you mark a parameter as secret?** `@secure()`, which keeps it out of logs and deployment history.
10. **What is a `.bicepparam` file?** A typed parameter file bound to a template with `using`, one per environment.
11. **How do modules help?** They split large templates into reusable components and can deploy to other scopes or come from a registry.
12. **Why use `guid()` for role assignments?** Role assignment names must be GUIDs; a deterministic `guid()` makes redeployments idempotent.
13. **What are deployment stacks?** Deployments that track managed resources, can delete or detach resources removed from the template, and can deny out-of-band changes.
14. **What are Azure Verified Modules?** Microsoft-maintained, versioned Bicep/Terraform modules with Well-Architected defaults published to public registries.
15. **Can Bicep create Azure SQL database users for a managed identity?** Not through RBAC; you run `CREATE USER ... FROM EXTERNAL PROVIDER` via a script or pipeline step.
