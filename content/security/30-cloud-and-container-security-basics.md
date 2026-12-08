# Cloud & Container Security Basics

What a developer needs to know to deploy the Claims platform safely to Azure and containers: the shared responsibility model, identity first, network isolation, storage, logging and posture management, hardened container images, Kubernetes basics, a reference deployment and a checklist.

Azure product names, SKUs and defaults change often (Azure AD became Microsoft Entra ID; Defender plans are renamed and repackaged). Treat names here as current at the time of writing and check the Microsoft docs.

## 1. Shared Responsibility Model

The cloud provider secures the cloud; you secure what you put in it. Where the line sits depends on the service model.

| Responsibility | On-premises | IaaS (VM) | PaaS (App Service, Azure SQL) | SaaS (Microsoft 365) |
| --- | --- | --- | --- | --- |
| Physical datacentre, hosts, network hardware | You | Provider | Provider | Provider |
| Hypervisor | You | Provider | Provider | Provider |
| Operating system patching | You | **You** | Provider | Provider |
| Runtime / middleware (.NET, IIS, SQL engine) | You | **You** | Provider (you pick versions) | Provider |
| Network controls (NSGs, firewalls, private endpoints) | You | **You** | **Shared** (you configure) | Provider |
| Application code and its vulnerabilities | You | **You** | **You** | Provider |
| Identity and access (who can do what) | You | **You** | **You** | **You** |
| Data classification and protection | You | **You** | **You** | **You** |
| Accounts, devices, endpoints | You | **You** | **You** | **You** |

**Always yours, in every model:** identities and access, your data, and your configuration. Most cloud breaches are not provider failures; they are customer misconfigurations (a public storage container, an over-privileged key, an open database firewall).

The Claims platform uses PaaS heavily (App Service or Container Apps, Azure SQL, Storage, Key Vault), which removes OS patching from your plate but leaves identity, network configuration, data and code.

## 2. Identity First

In the cloud, identity is the main perimeter. Anyone with the right token can call the management API from anywhere.

### Least-privilege IAM / RBAC

Azure RBAC = **security principal** (user, group, managed identity) + **role definition** (set of permissions) + **scope** (management group > subscription > resource group > resource).

| Bad | Better |
| --- | --- |
| Developers are `Owner` on the production subscription | Developers are `Reader` on prod; changes go through the pipeline |
| App identity is `Contributor` on the resource group | App identity has `Key Vault Secrets User` on one vault and `Storage Blob Data Contributor` on one container |
| Permanent admin rights | Just-in-time elevation with Privileged Identity Management (PIM), time-boxed and approved |
| Roles assigned to individuals | Roles assigned to groups; membership reviewed quarterly |

Separate **control plane** roles (manage the resource: `Contributor`) from **data plane** roles (read the data: `Storage Blob Data Reader`, `Key Vault Secrets User`). A pipeline that deploys the storage account does not need to read patient documents in it.

### Managed identities, no long-lived keys

A managed identity is an Entra ID identity for an Azure resource, with credentials Azure rotates for you. Your code never sees a secret.

```csharp
// Program.cs: one credential for Key Vault, Storage and SQL
var credential = new DefaultAzureCredential();   // managed identity in Azure, dev login locally

builder.Configuration.AddAzureKeyVault(new Uri(builder.Configuration["KeyVault:Uri"]!), credential);

builder.Services.AddSingleton(_ => new BlobServiceClient(
    new Uri(builder.Configuration["Storage:BlobUri"]!), credential));
```

```json
// appsettings.Production.json: no password in the SQL connection string
{
  "ConnectionStrings": {
    "TechNotesDb": "Server=tcp:sql-claims-prod.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;"
  }
}
```

In production consider a specific credential (`ManagedIdentityCredential`) instead of `DefaultAzureCredential` to avoid probing other credential sources.

**Avoid:** storage account keys, SQL logins with passwords, client secrets for app registrations, personal access tokens in config. Where a key is unavoidable, keep it in Key Vault, rotate it, and alert on use. Disable storage account key access (`allowSharedKeyAccess: false`) and SQL authentication (Entra-only) when nothing needs them.

### MFA for admins

- Require phishing-resistant MFA (FIDO2 keys, Windows Hello, passkeys) for everyone with portal or admin access, using Conditional Access.
- Block legacy authentication protocols that cannot do MFA.
- Use separate admin accounts (no email, no browsing) and break-glass accounts that are monitored and stored offline.

## 3. Network Security

Defence in depth: even with strong identity, data stores should not be reachable from the internet.

- **No public databases.** Azure SQL with `publicNetworkAccess: Disabled` and a **private endpoint** in the app's virtual network. Never use the "Allow Azure services and resources to access this server" toggle as a security control; it allows any Azure customer's resources through the firewall layer.
- **Private endpoints** for Key Vault, Storage and SQL, with private DNS zones so names resolve to private IPs.
- **VNet integration** for App Service / Container Apps so outbound calls to SQL and Key Vault stay inside the VNet.
- **NSGs** (network security groups) on subnets: allow only required ports between tiers; deny inbound from the internet except to the gateway.
- **Egress control:** route outbound traffic through Azure Firewall or a NAT gateway with allow-listed destinations. This limits SSRF impact and data exfiltration.
- **WAF in front of apps:** Azure Front Door or Application Gateway with Web Application Firewall (OWASP Core Rule Set managed rules), plus restricting the App Service to accept traffic only from the Front Door (access restrictions using the service tag and the `X-Azure-FDID` header check).

A WAF is a filter, not a fix. It blocks common payloads and buys time while you patch, but it does not understand your authorization rules and can be bypassed. Fix the code too.

## 4. Storage Security

Claim documents (discharge summaries, bills) are PHI. Store them so that only the API can reach them.

| Setting | Value |
| --- | --- |
| Public blob access | Disabled at account level (`allowBlobPublicAccess: false`) |
| Container access level | Private |
| Shared key access | Disabled; use Entra ID + RBAC |
| Network | Private endpoint; public network access disabled |
| Secure transfer / TLS | HTTPS only, minimum TLS 1.2 |
| Soft delete and versioning | Enabled (recover from mistakes and ransomware) |
| Encryption | Microsoft-managed keys by default; customer-managed keys in Key Vault if policy requires |

**SAS tokens: narrow scope, short expiry.** When the browser must download a document directly, issue a **user delegation SAS** (signed with an Entra credential, not the account key) for one blob, read-only, for a few minutes.

```csharp
// Vulnerable: account-key SAS for the whole container, write+delete, valid for a year
var sas = container.GenerateSasUri(BlobContainerSasPermissions.All, DateTimeOffset.UtcNow.AddYears(1));

// Fixed: user delegation SAS, one blob, read only, 5 minutes, HTTPS only
var key = await blobService.GetUserDelegationKeyAsync(DateTimeOffset.UtcNow.AddMinutes(-1),
                                                      DateTimeOffset.UtcNow.AddMinutes(10));
var builder = new BlobSasBuilder
{
    BlobContainerName = "claim-documents",
    BlobName = $"{claimId}/{documentId}",
    Resource = "b",
    StartsOn = DateTimeOffset.UtcNow.AddMinutes(-1),
    ExpiresOn = DateTimeOffset.UtcNow.AddMinutes(5),
    Protocol = SasProtocol.Https
};
builder.SetPermissions(BlobSasPermissions.Read);
var uri = new BlobUriBuilder(blobClient.Uri)
{
    Sas = builder.ToSasQueryParameters(key, blobService.AccountName)
}.ToUri();
```

Issue the SAS only after the API has checked that the caller may see that claim (resource-based authorization). A SAS is a bearer credential: anyone holding the URL can use it until it expires, so don't log it.

## 5. Logging and Security Posture

- **Activity log** (control plane: who changed what) and **resource logs** (data plane: Key Vault access, SQL auditing, storage reads) sent to a Log Analytics workspace with an agreed retention.
- **Microsoft Defender for Cloud:** secure score and recommendations (cloud security posture management), plus optional workload protection plans (Defender for Servers, SQL, Storage, Containers, Key Vault, App Service) that alert on threats like unusual access patterns or malware uploads. Plan names and pricing change; check current docs.
- **Microsoft Sentinel** (SIEM) for correlation and incident handling across sources.
- **Azure Policy** to enforce baselines (no public SQL, HTTPS only, diagnostic settings required) and report compliance against benchmarks such as the Microsoft cloud security benchmark.
- Alert on high-value signals: role assignments at subscription scope, Key Vault secret reads by unexpected identities, firewall rule changes, new public IPs, mass blob downloads.

See Logging, Monitoring & Incident Response for application-level logging and what never to log.

## 6. Container Security

### Minimal base images

Every package in an image is potential attack surface and a source of scanner findings. For .NET:

| Image | Contents | Use |
| --- | --- | --- |
| `mcr.microsoft.com/dotnet/sdk:10.0` | Full SDK, shell, package manager | Build stage only, never runtime |
| `mcr.microsoft.com/dotnet/aspnet:10.0` | Debian-based runtime | General purpose |
| `aspnet:10.0-alpine` | Small musl-based runtime | Small footprint |
| `aspnet:10.0-noble-chiseled` | Ubuntu "chiseled": no shell, no package manager, non-root user | Recommended hardened runtime (distroless-style) |

Exact tags vary by .NET release; check the MCR image documentation. Distroless images (from Google) are the same idea for other runtimes.

### Hardened Dockerfile

```dockerfile
# Vulnerable: SDK image at runtime, root user, secret baked in, latest tag
FROM mcr.microsoft.com/dotnet/sdk:latest
COPY . /app
WORKDIR /app
ENV ConnectionStrings__TechNotesDb="Server=...;Password=P@ssw0rd!"
RUN dotnet publish -c Release -o out
ENTRYPOINT ["dotnet", "out/ClaimsApi.dll"]
```

```dockerfile
# Fixed: multi-stage, pinned, chiseled runtime, non-root, no secrets
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
WORKDIR /src
COPY src/ClaimsApi/ClaimsApi.csproj src/ClaimsApi/packages.lock.json ClaimsApi/
RUN dotnet restore ClaimsApi/ClaimsApi.csproj --locked-mode
COPY src/ClaimsApi/ ClaimsApi/
RUN dotnet publish ClaimsApi/ClaimsApi.csproj -c Release -o /app --no-restore

FROM mcr.microsoft.com/dotnet/aspnet:10.0-noble-chiseled AS final
WORKDIR /app
COPY --from=build /app .
USER $APP_UID                     # non-root user built into .NET 8+ images
EXPOSE 8080                       # non-privileged port (default since .NET 8)
ENTRYPOINT ["dotnet", "ClaimsApi.dll"]
```

- Pin base images by tag, and by digest (`@sha256:...`) for reproducibility; rebuild regularly to pick up patches.
- Use `.dockerignore` to exclude `.git`, `bin/`, `obj/`, `*.env`, `appsettings.Development.json` and local secrets.
- **No secrets in images:** anything in a layer (even if deleted in a later layer) can be extracted by anyone who can pull the image. Pass configuration at runtime via managed identity, Key Vault or orchestrator secrets. For build-time secrets (private NuGet feed) use BuildKit secret mounts (`RUN --mount=type=secret,...`).

### Run as non-root with a read-only filesystem

```yaml
# Container Apps / Kubernetes style securityContext
securityContext:
  runAsNonRoot: true
  runAsUser: 1654                 # the .NET image's "app" user
  readOnlyRootFilesystem: true
  allowPrivilegeEscalation: false
  capabilities:
    drop: ["ALL"]
```

If the app needs a writable temp directory (upload buffering), mount an `emptyDir` at `/tmp` rather than making the whole filesystem writable.

### Image scanning

Scan in CI (Trivy, Grype), in the registry (Defender for Containers scans Azure Container Registry images), and continuously for running images, since new CVEs are published against images you already deployed. See DevSecOps & CI/CD Security for the pipeline step and severity gates. Sign images and allow only signed images from your registry to run.

## 7. Kubernetes Basics (If You Use AKS)

Kubernetes is powerful and has many security settings. A short list of what developers should know (check current Kubernetes and AKS docs; APIs evolve):

- **RBAC:** namespaced `Role`/`RoleBinding` for teams and service accounts; avoid `cluster-admin`; don't mount service account tokens into pods that don't call the Kubernetes API (`automountServiceAccountToken: false`).
- **Network policies:** by default every pod can talk to every pod. Add a default-deny policy per namespace and allow only required flows (portal -> API, API -> SQL private endpoint).
- **Pod Security Standards:** `privileged`, `baseline`, `restricted` profiles enforced by the built-in Pod Security Admission via namespace labels. Aim for `restricted` (non-root, no privilege escalation, dropped capabilities).
- **Secrets:** Kubernetes `Secret` objects are only base64-encoded and readable by anyone with `get secret` rights. Enable encryption at rest for etcd, restrict RBAC, and prefer the Key Vault CSI driver with Entra workload identity.
- **Admission control and supply chain:** only allow images from your registry, signed, with scan results within policy (Azure Policy for AKS, Kyverno, Gatekeeper).
- **Keep the cluster patched**, private API server where possible, and audit logs enabled.

```yaml
# Default deny all ingress in the claims namespace
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: default-deny-ingress
  namespace: claims
spec:
  podSelector: {}
  policyTypes: ["Ingress"]
---
apiVersion: v1
kind: Namespace
metadata:
  name: claims
  labels:
    pod-security.kubernetes.io/enforce: restricted
```

For a small team, a managed platform (App Service, Azure Container Apps) removes most of this work and is often the more secure choice.

## 8. Secure Azure Deployment for the Claims Platform

```mermaid
graph LR
  U["Users (officers, viewers)"] -->|HTTPS| FD["Front Door + WAF"]
  FD --> SPA["Static Web App / Storage<br/>(Angular or React portal)"]
  FD -->|"only from Front Door"| API["App Service / Container App<br/>Claims API, managed identity"]
  ENTRA["Microsoft Entra ID<br/>(MFA, Conditional Access)"] -.->|tokens| U
  subgraph VNET["Virtual network (private)"]
    API -->|private endpoint| SQL[("Azure SQL TechNotesDb<br/>public access off, Entra-only")]
    API -->|private endpoint| KV["Key Vault<br/>RBAC"]
    API -->|private endpoint| ST[("Storage claim-documents<br/>private, no shared key")]
  end
  API --> LA["Log Analytics / App Insights"]
  DEF["Defender for Cloud + Azure Policy"] -.-> VNET
```

**Trust boundaries:** internet -> Front Door (WAF, TLS), Front Door -> API (access restriction), API -> data (private network + managed identity + RBAC). The API is the only component that can reach SQL, Key Vault and the document store.

**Key decisions**

| Concern | Decision |
| --- | --- |
| User authentication | Entra ID (or Entra External ID) with MFA; API validates JWTs (see JWT Security) |
| App-to-Azure auth | System-assigned managed identity; no connection string passwords |
| Data access | SQL: Entra-only, least-privilege database roles; Storage: blob data roles on one container |
| Network | Private endpoints, public access disabled on SQL, Storage, Key Vault |
| Edge | Front Door WAF with managed rules and rate limiting; HTTPS only, TLS 1.2+ |
| Ops access | PIM for admins, no standing Owner; deployments via pipeline with OIDC |
| Monitoring | Diagnostic settings to Log Analytics; Defender plans for SQL, Storage, Key Vault; alerts on role and firewall changes |
| Resilience | Soft delete, backups, point-in-time restore for SQL, geo-redundancy as required |

## 9. Cloud Security Checklist

**Identity**
- [ ] No standing `Owner`/`Contributor` on production for humans; PIM for elevation
- [ ] MFA (phishing-resistant for admins) enforced by Conditional Access; legacy auth blocked
- [ ] Apps use managed identities; no stored keys, SQL passwords or client secrets
- [ ] Roles assigned to groups at the narrowest scope; access reviewed regularly

**Network**
- [ ] SQL, Storage and Key Vault have public network access disabled and private endpoints
- [ ] App only accepts traffic from Front Door / Application Gateway with WAF
- [ ] Egress restricted where feasible

**Data**
- [ ] Storage: no public containers, shared key disabled, soft delete on
- [ ] SAS: user delegation, one blob, read-only, minutes not days
- [ ] TLS 1.2+ everywhere; encryption at rest (CMK if required)

**Workloads**
- [ ] Chiseled/distroless base image, non-root, read-only filesystem, capabilities dropped
- [ ] No secrets in images or environment files committed to git
- [ ] Images scanned in CI and registry; only signed images deployed

**Visibility and governance**
- [ ] Diagnostic logs to a central workspace with retention
- [ ] Defender for Cloud recommendations reviewed; secure score tracked
- [ ] Azure Policy denies the most dangerous misconfigurations

## 10. Practice

1. **Who is responsible?** The Claims API runs on App Service. A critical Windows Server patch is released, and separately a vulnerable NuGet package is found in the API. Who patches what?
   *Answer:* Microsoft patches the App Service OS; you update the NuGet package and redeploy.

2. **Spot the issue.** Azure SQL firewall has a rule `0.0.0.0 - 255.255.255.255` "temporary for debugging".
   *Answer:* the database is reachable from the whole internet; only authentication stands in the way. Remove it, disable public access, use a private endpoint and Entra-only auth.

3. **Fix the SAS.** A developer generates an account-key SAS with `rwdl` on the container, valid for 30 days, and emails it to a hospital. What's wrong and what's better?
   *Answer:* over-scoped, long-lived, account-key signed, shared over email. Use a user delegation SAS per blob, read-only, minutes, issued by the API after authorization, or a proper upload/download endpoint.

4. **Dockerfile review.** `FROM ...sdk:latest`, `USER root`, `COPY . .` including `.env`. List three fixes.
   *Answer:* multi-stage with a pinned chiseled runtime image, `USER $APP_UID`, `.dockerignore` excluding `.env` and secrets supplied at runtime.

5. **Kubernetes.** Why isn't a Kubernetes `Secret` enough on its own?
   *Answer:* it is base64, not encrypted; anyone with read access to secrets or etcd can decode it. Add etcd encryption, tight RBAC, and preferably Key Vault via the CSI driver with workload identity.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Shared responsibility: the provider secures the platform; identity, data, configuration and code are always yours.
- Identity is the primary perimeter: least-privilege RBAC at narrow scope, PIM, MFA, managed identities, no long-lived keys.
- Keep data stores off the internet: private endpoints, public access disabled, WAF at the edge, app reachable only via the edge.
- Storage: private containers, no shared keys, short narrow user delegation SAS issued after authorization.
- Collect activity and resource logs centrally; use Defender for Cloud and Azure Policy for posture (check current product names).
- Containers: minimal (chiseled/distroless) images, non-root, read-only filesystem, no secrets in layers, scanned and signed.
- Kubernetes: RBAC, default-deny network policies, restricted Pod Security Standard, careful secret handling.
- A WAF reduces exposure but never replaces fixing the code.

**Cheat sheet**

```text
RBAC        principal + role + scope; data-plane roles (Blob Data Reader, KV Secrets User) != control plane (Contributor)
Identity    DefaultAzureCredential / ManagedIdentityCredential; SQL "Authentication=Active Directory Default"
Network     publicNetworkAccess=Disabled + private endpoint + private DNS; NSG deny-by-default; Front Door WAF
Storage     allowBlobPublicAccess=false; allowSharedKeyAccess=false; user delegation SAS: 1 blob, r, 5 min, https
Posture     Diagnostic settings -> Log Analytics; Defender for Cloud; Azure Policy deny; Sentinel
Container   multi-stage; aspnet:10.0-noble-chiseled; USER $APP_UID; port 8080; readOnlyRootFilesystem; drop ALL
            no secrets in layers; .dockerignore; scan (Trivy) + sign
K8s         Role/RoleBinding; NetworkPolicy default deny; pod-security.kubernetes.io/enforce=restricted; KV CSI driver
```

**Checklist**

- [ ] Explain the shared responsibility split for IaaS, PaaS and SaaS
- [ ] Replace every stored credential with a managed identity
- [ ] Disable public network access on SQL, Storage and Key Vault
- [ ] Put a WAF in front and restrict the app to it
- [ ] Use short, narrow user delegation SAS tokens only
- [ ] Ship a chiseled, non-root, read-only container with no secrets
- [ ] Enable central logging, Defender recommendations and Azure Policy
- [ ] If on Kubernetes: RBAC, network policies, restricted pod security

**Interview questions (short answers)**

1. **What is the shared responsibility model?** The split of security duties between cloud provider and customer, which shifts with IaaS, PaaS and SaaS.
2. **What is always the customer's responsibility?** Identities and access, data, and how services are configured.
3. **What is a managed identity?** An Entra ID identity for an Azure resource with platform-managed credentials, so code holds no secrets.
4. **Control plane vs data plane roles?** Managing a resource (Contributor) vs accessing its data (Blob Data Reader); grant them separately.
5. **What is a private endpoint?** A private IP in your VNet for a PaaS service, so traffic stays off the public internet.
6. **Why is "Allow Azure services" on SQL risky?** It lets resources from any Azure tenant through the firewall layer.
7. **What is a user delegation SAS?** A SAS signed with Entra credentials instead of the account key, revocable and auditable.
8. **What does a WAF do and not do?** Blocks common attack patterns at the edge; doesn't fix logic or authorization flaws.
9. **What is CSPM?** Cloud security posture management: continuously assessing configuration against best practices (Defender for Cloud).
10. **Why chiseled or distroless images?** Fewer packages, no shell or package manager, non-root by default: smaller attack surface.
11. **Why are secrets in Docker images dangerous?** Every layer is retrievable by anyone who can pull the image, even if deleted later.
12. **What does `readOnlyRootFilesystem` prevent?** Attackers writing tools or modifying binaries inside a compromised container.
13. **What are Pod Security Standards?** Privileged, baseline and restricted profiles enforced by Pod Security Admission.
14. **Why add a default-deny network policy?** Pods can talk to all pods by default; deny-by-default limits lateral movement.
15. **Why use PIM?** Just-in-time, approved, time-limited admin rights instead of standing privilege.
