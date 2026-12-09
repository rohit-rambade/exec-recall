# Security Best Practices on Azure

How to secure the Claims platform on Azure as a developer: identity first, network isolation, data protection, secure configuration of each service, Defender for Cloud, Azure Policy guardrails, logging and threat detection, secrets hygiene and supply chain, ending with a per-resource checklist.

Azure security product names, plans and defaults change often (Azure AD became Microsoft Entra ID; Defender plans are repackaged and renamed). Treat names here as correct at the time of writing and check current Microsoft Learn docs. The general principles are covered in the Security section ("Cloud & Container Security Basics", "Secrets Management"); this page applies them to the concrete Azure resources used in this section.

## 1. The Mental Model: Shared Responsibility and Layers

With PaaS services (App Service, Container Apps, Azure SQL, Storage) Microsoft secures the physical hosts, network fabric and platform patching. **You** are responsible for:

- **Identity and access**: who and what can reach each resource, with which role.
- **Configuration**: public network access, local auth, TLS versions, firewall rules.
- **Data**: classification (claims contain PHI: diagnoses, bills), encryption choices, retention.
- **Your code and dependencies**: the Claims API, its NuGet packages and container images.

Think in layers, and assume any single layer can fail:

| Layer | Claims platform controls |
| --- | --- |
| Identity | Entra ID, MFA, Conditional Access, PIM, managed identity `id-claims-api`, least-privilege RBAC |
| Network | Private endpoints, public network access disabled, WAF in front of public endpoints |
| Data | Encryption at rest (default), TLS 1.2+, Key Vault, CMK only when required |
| Configuration | Local auth and shared keys disabled, Entra-only SQL, FTPS off |
| Detection | Diagnostic settings to `log-claims-dev`, Defender for Cloud, Sentinel |
| Governance | Azure Policy deny rules, tags, resource locks |

## 2. Identity First

Identity is the main perimeter in the cloud. A leaked connection string or an admin account without MFA defeats every network control.

**Humans (admins and developers)**

- Use **Microsoft Entra ID** accounts only; no shared accounts.
- Enforce **MFA** for everyone with Azure access. Use **Conditional Access** policies (require MFA, require compliant device, block legacy authentication, block risky sign-ins) for admin roles at minimum. Conditional Access requires Entra ID P1 or higher (licensing changes; check current docs). Microsoft has been rolling out mandatory MFA for Azure portal and CLI sign-ins; check current status.
- Use **Privileged Identity Management (PIM)** for just-in-time elevation: developers are *eligible* for `Contributor` on `rg-claims-dev` and activate it for a few hours with a justification, instead of holding it permanently. PIM needs Entra ID P2 or an equivalent licence.
- Assign roles to **groups**, not individuals (`grp-claims-developers`, `grp-claims-sql-admins`).
- Keep **Owner** and **User Access Administrator** to a very small number of people.

**Workloads (the API, the Function, CI)**

- Use **managed identities** for everything that runs in Azure. The Claims API uses the user-assigned identity `id-claims-api` (see "Managed Identities & Azure RBAC").
- Use **OIDC workload identity federation** for GitHub Actions instead of client secrets (see "CI/CD with GitHub Actions & Azure DevOps").
- Use **data-plane roles** with narrow scope: `Storage Blob Data Contributor` on the `claim-documents` container rather than `Contributor` on the subscription.

```csharp
// The same code works locally (your az login / VS account) and in Azure (managed identity)
var credential = new DefaultAzureCredential(new DefaultAzureCredentialOptions
{
    ManagedIdentityClientId = builder.Configuration["AZURE_CLIENT_ID"] // id-claims-api client ID
});

builder.Services.AddSingleton(new BlobServiceClient(
    new Uri("https://stclaimsdocsdev.blob.core.windows.net"), credential));
```

**No keys policy.** The goal is that the Claims platform holds **zero** long-lived secrets: no SQL passwords, no storage account keys, no Service Bus SAS connection strings. Anything that genuinely needs a secret (a third-party SMS API key) goes into Key Vault and is read via managed identity.

```bash
# Scope a role to a single container, not the whole account
az role assignment create \
  --assignee-object-id <id-claims-api-principal-id> \
  --assignee-principal-type ServicePrincipal \
  --role "Storage Blob Data Contributor" \
  --scope "/subscriptions/<sub-id>/resourceGroups/rg-claims-dev/providers/Microsoft.Storage/storageAccounts/stclaimsdocsdev/blobServices/default/containers/claim-documents"
```

## 3. Network Isolation

By default most PaaS services have a **public endpoint** reachable from the internet (protected by auth and sometimes a firewall). For data services holding PHI, remove that exposure.

**Private endpoints** give a service a private IP inside your VNet; traffic stays on the Microsoft backbone. Combine with a **private DNS zone** (for example `privatelink.database.windows.net`) so `sql-claims-dev.database.windows.net` resolves to the private IP from inside the VNet. See "Networking Basics for Developers".

**Disable public network access** once private endpoints work:

```bash
az sql server update -g rg-claims-dev -n sql-claims-dev --enable-public-network false
az storage account update -g rg-claims-dev -n stclaimsdocsdev --public-network-access Disabled
az keyvault update -g rg-claims-dev -n kv-claims-dev --public-network-access Disabled
az servicebus namespace update -g rg-claims-dev -n sb-claims-dev --public-network-access Disabled  # Premium tier for private endpoints
```

Notes and caveats:

- Service Bus private endpoints need the **Premium** tier (check current docs). On Standard, rely on Entra auth plus IP firewall rules.
- Your compute must be **VNet-integrated** to reach private endpoints: App Service VNet integration, a Container Apps environment in your VNet, Functions on a plan that supports VNet integration.
- CI runners (GitHub-hosted) cannot reach private endpoints. Use self-hosted runners in the VNet, or a deployment approach that only touches the control plane (ARM deployments are not blocked by data-plane private access).
- **Service endpoints** are an older, cheaper option that restrict a service to a subnet but keep the public IP; private endpoints are preferred for sensitive data.

**WAF for public entry points.** The portal and API are public by design. Put **Azure Front Door** (Premium for managed WAF rule sets, at the time of writing) or **Application Gateway WAF** in front, enable the OWASP/default managed rule set and bot protection, and lock the origin so it accepts traffic only from Front Door (Container Apps/App Service access restrictions using the `AzureFrontDoor.Backend` service tag plus the `X-Azure-FDID` header check).

```mermaid
graph LR
  U["Users"] --> FD["Front Door + WAF"]
  FD --> API["ca-claims-api"]
  API -->|private endpoint| SQL["sql-claims-dev"]
  API -->|private endpoint| ST["stclaimsdocsdev"]
  API -->|private endpoint| KV["kv-claims-dev"]
```

## 4. Data Protection

**Encryption at rest is on by default** for Azure SQL (Transparent Data Encryption), Storage, Cosmos DB, Service Bus and managed disks, using Microsoft-managed keys. You do not write code for this.

**Customer-managed keys (CMK)** let you hold the key in Key Vault (or Managed HSM) and revoke it. Use CMK only when a regulator, contract or internal policy requires it, because it adds work: key rotation, soft delete and purge protection on the vault, an identity for the service to read the key, and the risk that deleting the key makes data unreadable.

**Encryption in transit**

- Enforce **TLS 1.2 minimum** everywhere (`minimumTlsVersion` on Storage, `minimalTlsVersion` on SQL, `minTlsVersion` on App Service). Newer services and defaults may already require 1.2 or allow 1.3; set it explicitly anyway.
- **HTTPS only** on App Service, Container Apps ingress (`allowInsecure: false`) and Storage (`supportsHttpsTrafficOnly: true`).
- SQL connection strings use `Encrypt=True`.

**Column-level protection.** For highly sensitive fields (Aadhaar or national ID numbers, diagnosis codes) consider **Always Encrypted** in Azure SQL (keys in Key Vault, decrypted only in the client) or application-level encryption. **Dynamic data masking** hides values from low-privilege queries but is not encryption.

**Key Vault** holds secrets, keys and certificates. Configure it with:

- **RBAC authorization** (not legacy access policies).
- **Soft delete** (on by default) and **purge protection** (required for CMK scenarios).
- `Key Vault Secrets User` for the app identity; `Key Vault Administrator` only for a small admin group via PIM.

**Backups and retention.** Azure SQL point-in-time restore, Blob soft delete and versioning for `claim-documents`, and immutable storage (WORM) if regulation requires claim documents to be undeletable for N years.

## 5. Secure Configuration of Each Service

Most breaches in the cloud come from misconfiguration rather than clever exploits. The single most valuable change: **disable key-based (local) auth** so the only way in is Entra ID.

**Storage (`stclaimsdocsdev`)**

```bash
az storage account update -g rg-claims-dev -n stclaimsdocsdev \
  --allow-shared-key-access false \
  --allow-blob-public-access false \
  --min-tls-version TLS1_2 \
  --https-only true
```

With shared keys off, account-key SAS tokens stop working too; use **user delegation SAS** (signed with Entra credentials) for time-limited document downloads. Some tools still expect keys (older Storage Explorer modes, some Functions bindings for the host storage); test before you switch off.

**Service Bus (`sb-claims-dev`)**

```bicep
resource sb 'Microsoft.ServiceBus/namespaces@2022-10-01-preview' = {
  name: 'sb-claims-dev'
  location: location
  sku: { name: 'Standard', tier: 'Standard' }
  properties: {
    disableLocalAuth: true        // no SAS connection strings
    minimumTlsVersion: '1.2'
  }
}
```

**Cosmos DB** (if used): `disableLocalAuth: true` for the data plane and use `Cosmos DB Built-in Data Contributor` via `az cosmosdb sql role assignment create`. Also consider `disableKeyBasedMetadataWriteAccess: true`.

**Azure SQL (`sql-claims-dev`)**: Entra-only authentication so there is no SQL admin password at all.

```bash
az sql server ad-admin create -g rg-claims-dev -s sql-claims-dev \
  --display-name grp-claims-sql-admins --object-id <group-object-id>
az sql server ad-only-auth enable -g rg-claims-dev -n sql-claims-dev
```

```sql
-- In TechNotesDb: give the API identity only what it needs
CREATE USER [id-claims-api] FROM EXTERNAL PROVIDER;
ALTER ROLE db_datareader ADD MEMBER [id-claims-api];
ALTER ROLE db_datawriter ADD MEMBER [id-claims-api];
-- Migrations run from CI under a separate identity with db_ddladmin
```

Also enable **auditing** (to Log Analytics) and **Microsoft Defender for SQL** (vulnerability assessment and anomaly alerts).

**App Service (`app-claims-api-dev`)**

```bash
az webapp update -g rg-claims-dev -n app-claims-api-dev --https-only true
az webapp config set -g rg-claims-dev -n app-claims-api-dev \
  --ftps-state Disabled --min-tls-version 1.2 --http20-enabled true
# Disable basic-auth publishing credentials (FTP and SCM); deploy with Entra/OIDC instead
az resource update -g rg-claims-dev --namespace Microsoft.Web \
  --resource-type basicPublishingCredentialsPolicies --parent sites/app-claims-api-dev \
  --name ftp --set properties.allow=false
az resource update -g rg-claims-dev --namespace Microsoft.Web \
  --resource-type basicPublishingCredentialsPolicies --parent sites/app-claims-api-dev \
  --name scm --set properties.allow=false
```

Also: remote debugging off, access restrictions on the SCM (Kudu) site, and the latest supported .NET runtime.

**Container Apps (`ca-claims-api`)**: `allowInsecure: false` on ingress, internal ingress for services that do not need to be public, pull images with managed identity (not ACR admin user), and secrets referenced from Key Vault.

**Key Vault (`kv-claims-dev`)**: RBAC mode, purge protection, public network access disabled with a private endpoint in production.

**Container Registry**: `az acr update -n <acr> --admin-enabled false`; pull with `AcrPull` on the app identity.

## 6. Microsoft Defender for Cloud and Secure Score

**Defender for Cloud** has two halves:

| Part | What it does | Cost (hedged) |
| --- | --- | --- |
| Cloud Security Posture Management (CSPM) | Scans configuration against a benchmark (Microsoft Cloud Security Benchmark), produces recommendations and a **secure score** | Foundational CSPM is free; an advanced CSPM plan (attack path analysis, agentless scanning) is paid |
| Cloud Workload Protection (Defender plans) | Threat detection per resource type: Defender for Servers, Storage (including malware scanning of uploads), SQL, Containers, App Service, Key Vault, Resource Manager, APIs | Per-resource paid plans |

Plan names, bundles and prices change regularly; check the Defender for Cloud pricing page.

**Secure score** is a percentage based on how many recommendations you have fixed, weighted by importance. Use it as a to-do list rather than a target to game. Typical first recommendations for the Claims platform: "Storage accounts should prevent shared key access", "Azure SQL should have Entra-only authentication enabled", "Key Vaults should have purge protection enabled", "Function apps should only be accessible over HTTPS".

```bash
# Turn on a Defender plan for Storage at subscription level (illustrative; check current tiers)
az security pricing create -n StorageAccounts --tier Standard
az security pricing list -o table
```

**Defender for Storage malware scanning** is useful for claim documents: hospital bills uploaded by users can be scanned on upload and tagged or quarantined.

## 7. Azure Policy for Guardrails

**Azure Policy** evaluates resources against rules at creation and continuously. It turns "please don't make storage public" into a control that cannot be bypassed by mistake.

| Effect | Behaviour |
| --- | --- |
| `Audit` | Reports non-compliance; allows the resource |
| `Deny` | Blocks the create/update request |
| `Modify` / `Append` | Adds or changes properties (for example a required tag) |
| `DeployIfNotExists` | Deploys a related resource (for example diagnostic settings) |
| `AuditIfNotExists` | Audits a missing related resource |

Start with **Audit**, fix existing resources, then switch to **Deny**. Assign built-in policies or initiatives (groups of policies, such as the Microsoft Cloud Security Benchmark) at the subscription or management group.

A custom policy that denies storage accounts allowing public blob access or shared keys:

```json
{
  "mode": "All",
  "policyRule": {
    "if": {
      "allOf": [
        { "field": "type", "equals": "Microsoft.Storage/storageAccounts" },
        {
          "anyOf": [
            { "field": "Microsoft.Storage/storageAccounts/allowBlobPublicAccess", "notEquals": "false" },
            { "field": "Microsoft.Storage/storageAccounts/allowSharedKeyAccess", "notEquals": "false" }
          ]
        }
      ]
    },
    "then": { "effect": "deny" }
  }
}
```

```bash
az policy definition create -n deny-public-storage --rules policy.json --mode All
az policy assignment create -n deny-public-storage-claims \
  --policy deny-public-storage \
  --scope /subscriptions/<sub-id>/resourceGroups/rg-claims-dev
```

Built-in equivalents exist (search the portal for "Storage account public access should be disallowed"); prefer built-ins where possible because Microsoft maintains them. Other useful guardrails: allowed locations (`centralindia` and a paired region), allowed SKUs (block expensive tiers in dev), require tags (`env`, `owner`, `costCenter`), and deploy diagnostic settings automatically.

**Resource locks** (`CanNotDelete`) on production SQL and Key Vault protect against accidental deletion, even by Owners.

## 8. Logging and Threat Detection

You cannot investigate what you did not log. Three log types matter:

| Log | What it records | How to collect |
| --- | --- | --- |
| Activity log | Control-plane operations (who created, changed, deleted resources, role assignments) | Retained for a limited period by default (check docs); export to `log-claims-dev` via a subscription diagnostic setting |
| Resource logs | Data-plane operations: Key Vault secret reads, Storage blob reads, SQL audit, Service Bus operations | **Diagnostic settings** per resource |
| Entra sign-in and audit logs | Who signed in, failures, risky sign-ins, app consent | Entra diagnostic settings |

```bash
az monitor diagnostic-settings create -n to-law \
  --resource $(az keyvault show -n kv-claims-dev --query id -o tsv) \
  --workspace $(az monitor log-analytics workspace show -g rg-claims-dev -n log-claims-dev --query id -o tsv) \
  --logs '[{"categoryGroup":"audit","enabled":true}]'
```

A KQL query to spot unusual secret reads from Key Vault (resource-specific tables vary by service; check the table names in your workspace):

```kusto
AzureDiagnostics
| where ResourceProvider == "MICROSOFT.KEYVAULT" and OperationName == "SecretGet"
| summarize reads = count() by CallerIPAddress, identity_claim_appid_g, bin(TimeGenerated, 1h)
| where reads > 100
```

**Microsoft Sentinel** is the SIEM/SOAR built on Log Analytics: it correlates Defender alerts, Entra sign-ins and resource logs into incidents and can run automated playbooks (Logic Apps). For a team building the Claims platform, the job is to **send good logs** to the workspace the security team uses; running Sentinel is usually a security operations responsibility. See "Logging, Monitoring & Incident Response" in the Security section.

**Do not log PHI or secrets.** Application Insights traces should log claim IDs, not patient names or diagnoses; never log tokens or connection strings.

## 9. Secrets Hygiene

Even with managed identity, some secrets remain (third-party API keys, a signing certificate). Rules:

- Secrets live only in **Key Vault**; the app reads them via the Key Vault configuration provider or Key Vault references (`@Microsoft.KeyVault(SecretUri=...)`) in App Service/Functions settings.
- **Never** in `appsettings.json`, source code, container images, Bicep parameter files or pipeline logs. Use `dotnet user-secrets` locally.
- Enable **GitHub secret scanning and push protection**; run a scanner (gitleaks, trufflehog) in CI.
- Set **expiry dates** on Key Vault secrets and use Event Grid "near expiry" events to trigger rotation.
- Rotate on a schedule and immediately after any suspected leak; a leaked secret in git history is leaked forever, so rotate rather than just deleting the commit.
- Prefer secrets that are scoped and short-lived (user delegation SAS valid for 15 minutes) over long-lived ones.

Full details are in "Secrets Management" (Security section) and "Azure Key Vault".

## 10. Supply Chain: Images, Packages and Pipelines

- **Base images**: use the official `mcr.microsoft.com/dotnet/aspnet:10.0` (or chiseled/distroless variants for a smaller attack surface), run as non-root (`USER app`), rebuild regularly to pick up patches.
- **Registry scanning**: Defender for Containers (or Defender for Cloud's container vulnerability assessment) scans images in ACR and running images; fail the pipeline on critical CVEs with a scanner such as Trivy in CI as well.
- **Signed images**: sign images in CI with Notation (Notary Project) using a key in Key Vault, and verify signatures before deployment (for example with Ratify on AKS). Signing options and Azure integration are evolving; check current docs.
- **Packages**: `dotnet list package --vulnerable --include-transitive` in CI, Dependabot updates, lock files (`packages.lock.json`) and package source mapping to avoid dependency confusion.
- **Pipelines**: OIDC instead of stored credentials, least-privilege deployment identity (Contributor on `rg-claims-dev`, not Owner on the subscription), protected `main` branch, environment approvals for production, pin actions to versions or SHAs.

See "Dependency & Supply Chain Security" and "DevSecOps & CI/CD Security" in the Security section.

## 11. Security Checklist per Claims Platform Resource

| Resource | Must-have settings |
| --- | --- |
| `rg-claims-dev` | Tags; Azure Policy assignments (deny public storage, allowed locations); RBAC to groups; `CanNotDelete` lock in prod |
| `id-claims-api` | Only the roles it needs, scoped to resources (not the RG); no Owner/Contributor |
| `ca-claims-api` / `app-claims-api-dev` | HTTPS only, TLS 1.2+, FTPS and basic publishing auth off, managed identity, VNet integration, WAF/Front Door in front, non-root image |
| `sql-claims-dev` / `TechNotesDb` | Entra-only auth, public access off + private endpoint, auditing, Defender for SQL, TDE (default), least-privilege DB roles |
| `stclaimsdocsdev` | Shared key off, public blob access off, TLS 1.2, private endpoint, soft delete + versioning, Defender malware scanning, user delegation SAS only |
| `kv-claims-dev` | RBAC mode, soft delete + purge protection, private endpoint, diagnostic logs, secret expiry dates |
| `sb-claims-dev` | `disableLocalAuth`, TLS 1.2, Sender/Receiver roles per identity, private endpoint (Premium) or IP rules |
| `func-claims-dev` | HTTPS only, managed identity for triggers (identity-based connections), FTPS off, Key Vault references |
| `swa-claims-portal` | Security headers (CSP, HSTS) in `staticwebapp.config.json`, Entra auth, no secrets in the front-end bundle |
| `appi-claims-dev` / `log-claims-dev` | No PHI in telemetry, retention set, access via RBAC, Entra auth for ingestion where supported |
| ACR | Admin user off, AcrPull via identity, vulnerability scanning, image signing |

## 12. Practice

1. **Kill the keys.** For `stclaimsdocsdev` and `sb-claims-dev`, disable shared key / local auth, then confirm the Claims API still works with `DefaultAzureCredential`.
   *Hint:* run `az storage account show --query allowSharedKeyAccess` before and after; if something breaks, look for a connection string with `AccountKey=` or `SharedAccessKey=` in config.
2. **Entra-only SQL.** Set an Entra group as SQL admin, enable Entra-only auth, and create a contained user for `id-claims-api` with only `db_datareader` and `db_datawriter`.
   *Solution:* section 5 commands plus `CREATE USER ... FROM EXTERNAL PROVIDER`.
3. **Guardrail.** Assign the built-in policy that disallows public blob access to `rg-claims-dev` with `Deny`, then try to create a storage account with `--allow-blob-public-access true`.
   *Expected:* the request fails with `RequestDisallowedByPolicy`.
4. **Secure score sprint.** Open Defender for Cloud, filter recommendations to `rg-claims-dev`, and fix the top three. Record the score before and after.
5. **Audit trail.** Add diagnostic settings for Key Vault and Storage to `log-claims-dev`, read a secret and download a blob, then find both events with KQL.
   *Hint:* look in `AzureDiagnostics` / `StorageBlobLogs`, filtering by your caller identity.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Identity is the primary perimeter: MFA and Conditional Access for humans, managed identities and OIDC for workloads, PIM for elevated roles.
- Aim for zero long-lived secrets; disable local/shared-key auth on Storage, Service Bus and Cosmos DB, and use Entra-only auth on Azure SQL.
- Private endpoints plus disabled public network access keep PHI data services off the internet; compute must be VNet-integrated to reach them.
- Encryption at rest is on by default; use CMK only when required. Enforce TLS 1.2+ and HTTPS only.
- Defender for Cloud gives posture (secure score) and threat detection; plan names and prices change.
- Azure Policy turns standards into enforced guardrails; start with Audit, then Deny.
- Send activity, resource and Entra logs to Log Analytics; Sentinel builds on that workspace.
- Scan and sign images, pin dependencies, and lock down CI identities.

**Cheat sheet**

```bash
# Storage: no keys, no public blobs, TLS 1.2
az storage account update -g rg-claims-dev -n stclaimsdocsdev --allow-shared-key-access false --allow-blob-public-access false --min-tls-version TLS1_2
# Service Bus: no SAS
az servicebus namespace update -g rg-claims-dev -n sb-claims-dev --disable-local-auth true
# SQL: Entra-only
az sql server ad-only-auth enable -g rg-claims-dev -n sql-claims-dev
# App Service: HTTPS only, FTPS off
az webapp update -g rg-claims-dev -n app-claims-api-dev --https-only true
az webapp config set -g rg-claims-dev -n app-claims-api-dev --ftps-state Disabled --min-tls-version 1.2
# Key Vault: purge protection, no public access
az keyvault update -n kv-claims-dev --enable-purge-protection true --public-network-access Disabled
# ACR: no admin user
az acr update -n <acr-name> --admin-enabled false
# Defender plans and policy
az security pricing list -o table
az policy assignment list -g rg-claims-dev -o table
```

**Checklist**

- [ ] MFA and Conditional Access apply to every account with Azure access
- [ ] Elevated roles are PIM-eligible, not permanent
- [ ] Every workload uses a managed identity or OIDC; no stored Azure credentials
- [ ] Shared key / local auth disabled on Storage, Service Bus and Cosmos DB
- [ ] Azure SQL uses Entra-only authentication
- [ ] Data services have private endpoints and public network access disabled (prod)
- [ ] TLS 1.2+ and HTTPS only on every endpoint; FTPS off
- [ ] Diagnostic settings send logs to `log-claims-dev`
- [ ] Azure Policy denies public storage and enforces tags/locations
- [ ] Images are scanned and pipelines use least-privilege identities

**Interview questions (short answers)**

1. **What is the shared responsibility model?** Microsoft secures the physical and platform layers; the customer secures identity, configuration, data and their code, with the split depending on IaaS/PaaS/SaaS.
2. **Why is identity called the new perimeter?** Cloud resources are reachable by API from anywhere, so who can authenticate and what roles they hold matter more than network location.
3. **What is PIM?** Privileged Identity Management: just-in-time, time-bound, approved activation of privileged roles instead of standing access.
4. **What does disabling local auth on Service Bus do?** It rejects SAS keys and connection strings, so only Entra ID tokens (managed identity, users) can access the namespace.
5. **What is Entra-only authentication on Azure SQL?** SQL logins and the SQL admin password are disabled; only Entra identities can connect.
6. **Private endpoint vs service endpoint?** A private endpoint gives the service a private IP in your VNet and lets you disable public access; a service endpoint restricts the public endpoint to traffic from a subnet.
7. **Is data encrypted at rest by default?** Yes, with Microsoft-managed keys for SQL (TDE), Storage, Cosmos DB and others; CMK is optional.
8. **When would you use customer-managed keys?** When regulation or policy requires control over key rotation and revocation; it adds operational risk and cost.
9. **What is secure score?** A Defender for Cloud measure of how many security recommendations you have implemented, weighted by importance.
10. **Azure Policy Audit vs Deny?** Audit reports non-compliant resources; Deny blocks their creation or update.
11. **How do you stop someone making a storage account public?** Set `allowBlobPublicAccess false` and enforce it with an Azure Policy Deny assignment.
12. **What logs should you collect?** Activity log (control plane), resource logs via diagnostic settings (data plane), and Entra sign-in/audit logs, all into Log Analytics.
13. **What is Microsoft Sentinel?** A cloud SIEM/SOAR on top of Log Analytics that correlates logs and alerts into incidents and automates responses.
14. **How do you secure container images?** Minimal non-root base images, regular rebuilds, vulnerability scanning in CI and the registry, signing and verification, ACR admin user disabled.
15. **How should a SAS be issued for a claim document?** A user delegation SAS signed with Entra credentials, read-only, for one blob, valid for minutes.
