# Azure Fundamentals: Subscriptions, Resource Groups & Resource Manager

How Azure organises everything you create: management groups, subscriptions, resource groups and resources; Azure Resource Manager and resource providers; resource IDs, naming and tags for the Claims platform; locks and Azure Policy; the portal, CLI, PowerShell and Cloud Shell; and quotas and limits.

## 1. The Resource Hierarchy

```mermaid
graph TD
  T["Entra ID tenant: contoso.onmicrosoft.com"] --> ROOT["Root management group"]
  ROOT --> MGP["Management group: mg-claims"]
  MGP --> SUBP["Subscription: sub-claims-prod"]
  MGP --> SUBD["Subscription: sub-claims-nonprod"]
  SUBD --> RGD["Resource group: rg-claims-dev"]
  SUBD --> RGT["Resource group: rg-claims-test"]
  RGD --> R1["app-claims-api-dev"]
  RGD --> R2["sql-claims-dev"]
  RGD --> R3["stclaimsdocsdev"]
  RGD --> R4["kv-claims-dev"]
```

| Level | What it is | Typical use | Inherits down |
| --- | --- | --- | --- |
| **Entra ID tenant** | The identity directory (users, groups, apps). Every subscription trusts exactly one tenant | One per organisation | Identities |
| **Management group** | A folder of subscriptions (can nest several levels) | Apply policy and RBAC to many subscriptions: "all prod subscriptions deny public storage" | RBAC, Policy |
| **Subscription** | A billing and management boundary with its own quotas | Separate prod and non-prod, or per team/product | RBAC, Policy, budgets |
| **Resource group** | A logical container for resources that share a lifecycle | Everything for the Claims dev environment | RBAC, Policy, locks, tags (tags do not inherit automatically) |
| **Resource** | One manageable item: a web app, database, storage account | `app-claims-api-dev` | |

**Key rules**

- A resource belongs to exactly **one** resource group; a resource group belongs to exactly one subscription.
- A resource group has a **location** (where its metadata is stored), but its resources can be in other regions.
- Resource groups **cannot be nested**.
- Deleting a resource group deletes **everything inside it**: the fastest clean-up after a lab, and the biggest foot-gun in production (use locks).
- Most resources can be **moved** between resource groups and subscriptions, with exceptions; check the move-support table in the docs.

**How to slice resource groups:** group by lifecycle ("things deployed and deleted together"). For the Claims platform: `rg-claims-dev`, `rg-claims-test`, `rg-claims-prod`, and perhaps a shared `rg-claims-shared` for a container registry or DNS zone that outlives environments.

**How to slice subscriptions:** at minimum separate production from non-production so that a developer with `Contributor` on dev cannot touch prod, and so costs and quotas are separated. Large organisations follow the Cloud Adoption Framework "landing zone" design.

## 2. Azure Resource Manager (ARM) and Resource Providers

**Azure Resource Manager** is the single control-plane API behind every tool. The portal, Azure CLI, PowerShell, Bicep, Terraform and the .NET management SDK all send REST requests to `https://management.azure.com`. ARM authenticates you with Entra ID, checks Azure RBAC and Azure Policy, then forwards the request to the right **resource provider**.

```mermaid
graph LR
  P["Portal"] --> ARM["Azure Resource Manager"]
  CLI["Azure CLI / PowerShell"] --> ARM
  BICEP["Bicep / ARM templates"] --> ARM
  SDK["SDKs / REST"] --> ARM
  ARM --> AUTH["Entra auth + RBAC + Policy"]
  ARM --> RP1["Microsoft.Web"]
  ARM --> RP2["Microsoft.Sql"]
  ARM --> RP3["Microsoft.Storage"]
  ARM --> RP4["Microsoft.KeyVault"]
```

**Resource providers** are the services that implement resource types: `Microsoft.Web` (App Service, Functions), `Microsoft.Sql`, `Microsoft.Storage`, `Microsoft.KeyVault`, `Microsoft.ServiceBus`, `Microsoft.App` (Container Apps), `Microsoft.ContainerService` (AKS), `Microsoft.Insights`, `Microsoft.OperationalInsights`.

A provider must be **registered** in a subscription before you can create its resources. Many are registered automatically on first use; some (common with new subscriptions and `Microsoft.App`) need registering.

```bash
az provider list --query "[?registrationState=='Registered'].namespace" -o tsv
az provider register --namespace Microsoft.App
az provider show -n Microsoft.App --query registrationState -o tsv
```

**Control plane vs data plane:** ARM is the **control plane** (create the storage account, change its SKU). Uploading a blob, reading a Key Vault secret or sending a Service Bus message go directly to the service's own endpoint, the **data plane**. They are authorised separately; this matters a lot in "Managed Identities & Azure RBAC".

**Declarative and idempotent:** ARM deployments describe the desired state. Deploying the same template twice gives the same result; ARM creates or updates only what differs.

## 3. Resource IDs

Every resource has a unique ID: its path in the hierarchy.

```text
/subscriptions/{subscriptionId}/resourceGroups/{resourceGroup}/providers/{namespace}/{type}/{name}

/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-claims-dev/providers/Microsoft.Web/sites/app-claims-api-dev
/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/rg-claims-dev/providers/Microsoft.Sql/servers/sql-claims-dev/databases/TechNotesDb
```

Child resources add more segments (`servers/sql-claims-dev/databases/TechNotesDb`). You use resource IDs as RBAC **scopes**, in Bicep references, and in CLI `--ids` arguments.

```bash
az webapp show -g rg-claims-dev -n app-claims-api-dev --query id -o tsv
az resource show --ids "/subscriptions/<sub-id>/resourceGroups/rg-claims-dev/providers/Microsoft.Web/sites/app-claims-api-dev"
```

## 4. Naming Conventions

Names are hard to change (most resources must be recreated to rename), and some names become public DNS names (`app-claims-api-dev.azurewebsites.net`, `stclaimsdocsdev.blob.core.windows.net`, `kv-claims-dev.vault.azure.net`). Agree a convention before creating anything.

The Microsoft **Cloud Adoption Framework (CAF)** suggests `<type-abbreviation>-<workload>-<environment>-<region?>-<instance?>`.

| Resource | CAF abbreviation | Claims platform name | Naming rules to watch |
| --- | --- | --- | --- |
| Resource group | `rg-` | `rg-claims-dev` | Unique in subscription |
| App Service plan | `asp-` | `asp-claims-dev` | |
| Web app | `app-` | `app-claims-api-dev` | Globally unique (DNS) |
| Function app | `func-` | `func-claims-dev` | Globally unique (DNS) |
| Container App | `ca-` | `ca-claims-api` | Lowercase, letters, numbers, hyphens |
| Container Apps environment | `cae-` | `cae-claims-dev` | |
| SQL server | `sql-` | `sql-claims-dev` | Globally unique, lowercase |
| SQL database | `sqldb-` | `sqldb-technotes` | |
| Storage account | `st` | `stclaimsdocsdev` | **3-24 chars, lowercase letters and numbers only, no hyphens**, globally unique |
| Key Vault | `kv-` | `kv-claims-dev` | **3-24 chars**, globally unique; soft-deleted names stay reserved |
| Service Bus namespace | `sb-` (CAF lists `sbns-`) | `sb-claims-dev` | Globally unique |
| Application Insights | `appi-` | `appi-claims-dev` | |
| Log Analytics workspace | `log-` | `log-claims-dev` | |
| API Management | `apim-` | `apim-claims-dev` | Globally unique |
| Static Web App | `swa-` (CAF lists `stapp-`) | `swa-claims-portal` | |
| User-assigned managed identity | `id-` | `id-claims-api` | |
| Container registry | `cr` | `crclaimsshared` | Alphanumeric only |
| Virtual network | `vnet-` | `vnet-claims-dev` | |

Abbreviations in the CAF list are updated occasionally; check current Microsoft Learn docs. What matters is that your team is consistent.

**Tips:** include environment in the name; avoid putting things that change (team names, versions) in names; generate unique suffixes in Bicep with `uniqueString(resourceGroup().id)` when a globally unique name collides.

## 5. Tags

Tags are name/value pairs on resources, resource groups and subscriptions. They do not affect behaviour; they power **cost reports**, ownership lookups and automation.

| Tag | Example | Purpose |
| --- | --- | --- |
| `env` | `dev`, `test`, `prod` | Filter costs and policies by environment |
| `app` / `workload` | `claims` | Group costs by product |
| `owner` | `claims-team@contoso.com` | Who to ask before deleting |
| `costCenter` | `CC-4521` | Charge-back to a budget |
| `expiresOn` | `2026-12-31` | Clean-up automation for labs |

```bash
az group create -n rg-claims-dev -l centralindia \
  --tags env=dev app=claims owner=claims-team costCenter=CC-4521

# Merge a tag onto an existing resource without removing other tags
az tag update --resource-id $(az group show -n rg-claims-dev --query id -o tsv) \
  --operation Merge --tags expiresOn=2026-12-31

az resource list --tag env=dev -o table
```

**Tags do not inherit** from the resource group to resources by default. Apply them in Bicep to every resource, or use the built-in Azure Policy "Inherit a tag from the resource group if missing". Tag names and values have length limits and some resource types do not support tags; check the docs.

## 6. Resource Locks

Locks protect resources from accidental deletion or change, **even by Owners**.

| Lock | Effect | Use for |
| --- | --- | --- |
| `CanNotDelete` | Read and modify allowed; delete blocked | Production SQL server, storage with claim documents, Key Vault |
| `ReadOnly` | Read only; no changes, no deletes | Rarely; can break things (e.g. listing storage keys is a POST and is blocked) |

```bash
az lock create -n lock-no-delete -g rg-claims-prod --lock-type CanNotDelete \
  --notes "Production claims data. Remove only with change approval."
az lock list -g rg-claims-prod -o table
az lock delete -n lock-no-delete -g rg-claims-prod
```

Locks apply to the control plane: a `CanNotDelete` lock on a storage account stops deleting the account, but not deleting blobs inside it (use soft delete and immutability for that). Locks are inherited by child resources.

## 7. Azure Policy Basics

**Azure Policy** evaluates resources against rules and can audit, deny or fix them. RBAC controls *who* can act; Policy controls *what* the resulting resources may look like.

| Example policy | Effect | Why |
| --- | --- | --- |
| Allowed locations: `centralindia`, `southindia` | Deny | Data residency for patient data |
| Require tag `costCenter` on resource groups | Deny | Cost allocation |
| Inherit `env` tag from resource group | Modify | Consistent tags |
| Storage accounts should disable public network access | Audit / Deny | Security baseline |
| Allowed SKUs for VMs | Deny | Stop someone creating a huge VM in dev |
| Deploy diagnostic settings to Log Analytics | DeployIfNotExists | Logging everywhere |

**Vocabulary:** a **policy definition** is a rule; an **initiative** (policy set) groups definitions; an **assignment** applies a definition or initiative to a scope (management group, subscription, resource group) with parameters. Results show in the Compliance view.

```bash
# Find the built-in "Allowed locations" definition and assign it to the dev resource group
az policy definition list --query "[?displayName=='Allowed locations'].name" -o tsv

az policy assignment create -n allowed-locations-claims \
  --policy "<definition-name-from-above>" \
  --scope $(az group show -n rg-claims-dev --query id -o tsv) \
  --params '{ "listOfAllowedLocations": { "value": ["centralindia", "southindia"] } }'

az policy state summarize -g rg-claims-dev
```

As a developer you mostly meet Policy as a **deny error** during deployment ("RequestDisallowedByPolicy"). Read the error: it names the policy assignment, which tells you what to change in your Bicep.

## 8. Portal vs Azure CLI vs PowerShell vs Cloud Shell

| Tool | Best for | Notes |
| --- | --- | --- |
| **Azure portal** (portal.azure.com) | Exploring, learning, viewing metrics and logs, one-off checks | Not repeatable; avoid for real environment setup |
| **Azure CLI** (`az`) | Scripts in bash or PowerShell, CI pipelines, quick tasks | Cross-platform; JSON output with `--query` (JMESPath); used throughout this section |
| **Azure PowerShell** (`Az` module) | Windows admins, object pipelines | `New-AzResourceGroup`, `Get-AzWebApp`; same capabilities as CLI |
| **Cloud Shell** | Browser shell with CLI, PowerShell, Bicep, `kubectl`, git pre-installed and already signed in | Needs a small storage share for persistence (or ephemeral sessions); times out when idle |
| **Bicep / Terraform** | Declarative infrastructure as code | The right way for environments; see "Infrastructure as Code with Bicep" |
| **Azure SDK for .NET** | Data-plane access from apps; management SDK for automation | See "Tools for .NET Developers" |

```text
# Azure PowerShell equivalent of az group create
Connect-AzAccount
New-AzResourceGroup -Name rg-claims-dev -Location centralindia -Tag @{ env = "dev"; app = "claims" }
```

**Rule:** use the portal to look, the CLI to experiment, and Bicep plus a pipeline to build environments.

## 9. Creating and Deleting `rg-claims-dev` with the CLI

```bash
# 1. Sign in and choose the subscription
az login
az account set --subscription "<subscription-name-or-id>"
az account show --query "{name:name, id:id, tenant:tenantId}" -o table

# 2. Create the resource group with tags
az group create -n rg-claims-dev -l centralindia \
  --tags env=dev app=claims owner=claims-team

# 3. Add a storage account for claim documents
az storage account create -n stclaimsdocsdev -g rg-claims-dev -l centralindia \
  --sku Standard_LRS --kind StorageV2 \
  --allow-blob-public-access false --min-tls-version TLS1_2 \
  --tags env=dev app=claims

# 4. Inspect
az resource list -g rg-claims-dev -o table
az group show -n rg-claims-dev --query properties.provisioningState -o tsv

# 5. See what was deployed and how (each create is an ARM deployment/operation)
az monitor activity-log list -g rg-claims-dev --offset 1h -o table

# 6. Clean up: deletes the group AND everything in it
az group delete -n rg-claims-dev --yes --no-wait
az group exists -n rg-claims-dev
```

Note that deleting a resource group with a **Key Vault** soft-deletes the vault; the name stays reserved until purged or until retention ends (see "Azure Key Vault").

## 10. ARM Templates (Briefly)

**ARM templates** are JSON files describing resources. Every Bicep file compiles to an ARM template, so you will see them in exported templates, older samples and the portal's "Export template" view.

```json
{
  "$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentTemplate.json#",
  "contentVersion": "1.0.0.0",
  "parameters": { "location": { "type": "string", "defaultValue": "[resourceGroup().location]" } },
  "resources": [
    {
      "type": "Microsoft.Storage/storageAccounts",
      "apiVersion": "2023-05-01",
      "name": "stclaimsdocsdev",
      "location": "[parameters('location')]",
      "sku": { "name": "Standard_LRS" },
      "kind": "StorageV2",
      "properties": { "allowBlobPublicAccess": false, "minimumTlsVersion": "TLS1_2" }
    }
  ]
}
```

The same in **Bicep**, which is what you should write:

```bicep
param location string = resourceGroup().location

resource docs 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaimsdocsdev'
  location: location
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
  properties: {
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
  }
}
```

```bash
az deployment group create -g rg-claims-dev -f main.bicep
az deployment group what-if -g rg-claims-dev -f main.bicep   # preview changes
```

**Deployment modes:** `Incremental` (default) adds and updates, leaving other resources alone; `Complete` deletes resources in the group that are not in the template (dangerous). **Deployment stacks** are a newer way to manage a set of resources as one unit, including deleting removed ones; check current docs. The full story is in "Infrastructure as Code with Bicep". API versions in examples are illustrative; use a current one.

## 11. Quotas and Limits

Azure enforces limits per subscription, per region and per resource. Common ones you hit:

| Limit | Example | What to do |
| --- | --- | --- |
| **vCPU quota per region per VM family** | New subscriptions have low quotas; AKS node pools fail to create | Request an increase in the portal (Quotas) or via support |
| Resource groups per subscription | Large but finite | Rarely an issue |
| Storage accounts per region per subscription | Finite | Use containers, not one account per customer |
| App Service plan instances | Depends on tier | Scale up the tier or add plans |
| API request throttling (ARM) | Too many control-plane calls per hour returns HTTP 429 | Back off; avoid polling ARM from apps |
| Service-specific | Service Bus message size, Cosmos DB RU limits, SQL DTU/vCore | Choose the right tier |

```bash
az vm list-usage -l centralindia -o table                 # compute quota usage
az quota list --scope "/subscriptions/<sub-id>/providers/Microsoft.Compute/locations/centralindia"  # needs the quota extension
```

Numbers change and differ by subscription type (free, pay-as-you-go, enterprise); look up "Azure subscription and service limits, quotas, and constraints" on Microsoft Learn.

## 12. Practice

1. **Build the hierarchy.** Create `rg-claims-dev` and `rg-claims-test` in your subscription with `env`, `app` and `owner` tags, then list all resource groups tagged `app=claims`.
   *Hint:* `az group list --tag app=claims -o table`.
2. **Read a resource ID.** Create the storage account `stclaims<yourinitials>dev` and print its resource ID. Identify the subscription, resource group, provider namespace, type and name.
   *Hint:* `az storage account show -n ... --query id -o tsv`.
3. **Lock test.** Add a `CanNotDelete` lock to `rg-claims-test`, try `az group delete`, read the error, remove the lock and delete again.
4. **Policy deny.** Assign "Allowed locations" (only `centralindia`) to `rg-claims-dev`, then try creating a storage account in `eastus`. Note the `RequestDisallowedByPolicy` error and which assignment it names.
5. **ARM to Bicep.** Export the template of your resource group from the portal, then decompile it with `az bicep decompile --file template.json` and compare.
   *Hint:* exported templates are noisy; treat them as a reference, not a final template.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Hierarchy: tenant -> management groups -> subscriptions -> resource groups -> resources. RBAC and Policy inherit downwards.
- Subscription = billing and quota boundary; separate prod from non-prod.
- Resource group = lifecycle container; deleting it deletes everything inside.
- Azure Resource Manager is the one control-plane API behind portal, CLI, PowerShell, Bicep and SDKs.
- Resource providers (`Microsoft.Web`, `Microsoft.Sql`...) must be registered in a subscription.
- Resource IDs are hierarchical paths and are used as RBAC scopes.
- Use CAF-style names (`rg-`, `app-`, `func-`, `sql-`, `st`, `kv-`); storage accounts have no hyphens.
- Tags power cost allocation; they do not inherit by default.
- Locks stop accidental deletion even by Owners; they protect the control plane only.
- Policy enforces what resources look like; RBAC controls who can act.

**Cheat sheet**

```bash
az login && az account set --subscription "<name-or-id>"
az group create -n rg-claims-dev -l centralindia --tags env=dev app=claims owner=claims-team
az group list --tag app=claims -o table
az resource list -g rg-claims-dev -o table
az provider register --namespace Microsoft.App
az tag update --resource-id <id> --operation Merge --tags costCenter=CC-4521
az lock create -n lock-no-delete -g rg-claims-prod --lock-type CanNotDelete
az policy assignment list -g rg-claims-dev -o table
az deployment group what-if -g rg-claims-dev -f main.bicep
az deployment group create  -g rg-claims-dev -f main.bicep
az vm list-usage -l centralindia -o table
az group delete -n rg-claims-dev --yes --no-wait
```

**Checklist**

- [ ] Draw the tenant/management group/subscription/resource group/resource hierarchy
- [ ] Explain what Azure Resource Manager does on every request
- [ ] Register a resource provider and check its state
- [ ] Read and construct a resource ID
- [ ] Name every Claims platform resource using CAF abbreviations
- [ ] Tag resource groups for env, app, owner and cost centre
- [ ] Apply and remove a `CanNotDelete` lock
- [ ] Assign a built-in policy and interpret a policy deny error
- [ ] Create and delete `rg-claims-dev` from the CLI

**Interview questions (short answers)**

1. **What is a resource group?** A logical container for resources that share a lifecycle; RBAC, policy and locks can be applied to it, and deleting it deletes its resources.
2. **Can a resource be in two resource groups?** No, exactly one; but it can be moved (for most resource types).
3. **Do resources have to be in the same region as their resource group?** No; the group's location only stores its metadata.
4. **What is a subscription?** A billing, quota and access boundary linked to one Entra tenant that contains resource groups.
5. **What are management groups for?** Applying policy and RBAC across many subscriptions at once.
6. **What is Azure Resource Manager?** The deployment and management service/API for Azure; every tool calls it, and it handles auth, RBAC, policy and routing to resource providers.
7. **What is a resource provider?** A service that supplies resource types, such as `Microsoft.Storage`; it must be registered in the subscription.
8. **What is the difference between control plane and data plane?** Control plane manages resources via ARM; data plane uses the resource itself (reading blobs, secrets, messages) at the service endpoint, with separate permissions.
9. **What are tags used for?** Metadata for cost allocation, ownership and automation; they don't inherit by default.
10. **CanNotDelete vs ReadOnly lock?** CanNotDelete allows changes but blocks deletion; ReadOnly blocks changes and deletion and can break operations that use POST.
11. **Azure Policy vs RBAC?** RBAC decides who can perform actions; Policy decides which resource configurations are allowed, regardless of who.
12. **Incremental vs Complete deployment mode?** Incremental leaves resources not in the template alone; Complete deletes them.
13. **Why can't a storage account be named `st-claims-docs-dev`?** Storage account names must be 3-24 lowercase letters and digits, no hyphens, and globally unique.
14. **What happens when you hit a vCPU quota?** Deployments fail with a quota error; request an increase for that region and VM family.
15. **Portal or CLI for creating environments?** Neither for real environments: use infrastructure as code (Bicep) deployed by a pipeline; the CLI is for scripts and experiments, the portal for exploring.
