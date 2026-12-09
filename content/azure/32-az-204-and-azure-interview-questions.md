# AZ-204 & Azure Interview Questions

Revision for the AZ-204 (Azure Developer Associate) exam and for Azure interviews as a .NET developer: how this section maps to the exam's skill areas, 80 short concept questions across every page, twelve "which service would you use?" scenarios with model answers, and a final checklist.

## 1. About AZ-204

**AZ-204: Developing Solutions for Microsoft Azure** leads to the **Microsoft Certified: Azure Developer Associate** certification. It tests whether you can build, secure, connect and monitor cloud applications on Azure, mostly from code (C# and the Azure SDK) and the Azure CLI.

**Check the current status first.** Microsoft regularly revises exam skills outlines, renames services in them, and retires or replaces exams and certifications. AZ-204 may have been updated, scheduled for retirement or replaced by a newer developer or AI-focused credential by the time you read this. Before studying, open the exam page and the **study guide** on Microsoft Learn and check: whether the exam is still offered, the latest skills outline and its date, the weightings, and the renewal rules (associate certifications have historically been renewed with a free online assessment each year).

**Skill areas** (as they have appeared in recent study guides; weightings shown are illustrative and change between revisions):

| Skill area (illustrative weighting) | Typical topics | Pages in this section |
| --- | --- | --- |
| Develop Azure compute solutions (~25–30%) | App Service (slots, scaling, settings), Azure Functions (triggers, bindings), containers (ACR, Container Apps, Container Instances) | Azure App Service; Azure Functions; Azure Container Apps; Azure Kubernetes Service (AKS) Overview; Choosing a Compute Service |
| Develop for Azure storage (~15–20%) | Cosmos DB (SDK, consistency, partitioning, change feed), Blob Storage (SDK, metadata, lifecycle, tiers) | Azure Cosmos DB; Azure Storage: Blobs, Queues & Tables; Azure SQL Database |
| Implement Azure security (~15–20%) | Microsoft identity platform and MSAL, Microsoft Graph, SAS, Key Vault, managed identities, App Configuration | Microsoft Entra ID for Developers; Managed Identities & Azure RBAC; Azure Key Vault; Configuration: App Configuration & Feature Flags; Security Best Practices on Azure |
| Monitor and troubleshoot (~5–10%) | Application Insights, availability tests, metrics, logs, alerts | Application Insights & Azure Monitor |
| Connect to and consume Azure and third-party services (~20–25%) | API Management, Event Grid, Event Hubs, Service Bus, Queue Storage | API Management; Azure Service Bus; Event Grid & Event Hubs; Azure Storage: Blobs, Queues & Tables |
| Not usually examined in depth, but asked in interviews | Caching, networking, IaC, CI/CD, azd/Aspire, reliability, cost, AI, Logic Apps | Azure Cache for Redis; Networking Basics for Developers; Infrastructure as Code with Bicep; CI/CD with GitHub Actions & Azure DevOps; Azure Developer CLI (azd) & .NET Aspire on Azure; Reliability, Scaling & Disaster Recovery; Cost Management & Avoiding Surprise Bills; Azure AI Services for .NET Developers; Azure Logic Apps & Integration Basics |

**How to prepare**

- Follow the official Microsoft Learn learning path for the exam and do its sandbox labs.
- Build the capstone ("Capstone: Deploying the Claims Platform to Azure"): hands-on experience answers most case-study questions.
- Know SDK shapes (`BlobServiceClient`, `CosmosClient`, `ServiceBusSender`, `SecretClient`, `DefaultAzureCredential`) and the CLI verbs (`az webapp`, `az functionapp`, `az containerapp`, `az storage`, `az keyvault`).
- Take the free practice assessment on Microsoft Learn. Microsoft has allowed access to Microsoft Learn during role-based exams in recent years (open-book); check whether that still applies and practise finding docs quickly.

## 2. Concept Questions

**Platform, tools and cost**

1. **What is the hierarchy of Azure resources?** Management groups → subscriptions → resource groups → resources. Policies and RBAC inherit downwards.
2. **What is Azure Resource Manager (ARM)?** The control plane that receives every create/update/delete request (portal, CLI, SDK, Bicep), authenticates it, applies RBAC and Policy, and calls resource providers.
3. **Why group resources by lifecycle in a resource group?** Resources that are deployed, secured and deleted together (`rg-claims-dev`) can be managed and cleaned up as one unit.
4. **What does `DefaultAzureCredential` do?** Tries a chain of credentials (environment, workload identity, managed identity, Visual Studio, Azure CLI, and others) so the same code authenticates locally and in Azure.
5. **How do you avoid surprise bills?** Budgets with alerts, tags for cost allocation, scale-to-zero/serverless tiers in dev, auto-shutdown, and deleting resource groups after experiments.
6. **What are reservations and savings plans?** Commitments to 1 or 3 years of usage in exchange for discounts on steady workloads.

**Identity and security**

7. **What is Microsoft Entra ID?** Microsoft's cloud identity provider (formerly Azure AD), issuing OAuth 2.0/OpenID Connect tokens for users, apps and workloads.
8. **App registration vs enterprise application (service principal)?** The app registration is the global definition of the app; the service principal is its instance in a tenant that gets permissions and roles.
9. **Delegated vs application permissions?** Delegated act on behalf of a signed-in user; application permissions act as the app itself with no user (daemons), and usually require admin consent.
10. **What does a Web API validate in a JWT?** Signature (via the tenant's signing keys), issuer, audience, expiry, and then scopes (`scp`) or app roles (`roles`).
11. **What is MSAL?** The Microsoft Authentication Library that acquires and caches tokens for clients (SPA, desktop, daemon, web app).
12. **What is a managed identity?** An Entra identity for an Azure resource, with credentials managed and rotated by Azure, used to get tokens without secrets.
13. **System-assigned vs user-assigned managed identity?** System-assigned is tied to one resource's lifecycle; user-assigned is a standalone resource that can be shared and pre-granted roles.
14. **Control plane vs data plane roles?** Control plane (`Contributor`) manages the resource; data plane (`Storage Blob Data Reader`, `Key Vault Secrets User`) accesses the data inside. Contributor does not automatically grant data access.
15. **What is least privilege in Azure RBAC?** The narrowest role at the narrowest scope (a container or queue rather than a subscription).
16. **What does Key Vault store?** Secrets, keys (cryptographic, optionally HSM-backed) and certificates.
17. **Key Vault RBAC vs access policies?** RBAC uses standard Azure role assignments and is the recommended model; access policies are the legacy vault-specific model.
18. **What are soft delete and purge protection?** Soft delete keeps deleted vault objects recoverable for a retention period; purge protection prevents permanent deletion until that period ends.
19. **What is a Key Vault reference in App Service?** An app setting like `@Microsoft.KeyVault(SecretUri=...)` resolved by the platform using the app's managed identity.
20. **How do you load Key Vault secrets into ASP.NET Core configuration?** `builder.Configuration.AddAzureKeyVault(vaultUri, credential)`; `--` in secret names maps to `:`.
21. **What is Entra-only authentication on Azure SQL?** SQL logins are disabled; only Entra users, groups and managed identities can connect.
22. **What is Defender for Cloud?** Posture management (secure score, recommendations) plus workload threat protection plans for servers, storage, SQL, containers and more.
23. **What is Azure Policy?** A service that evaluates and enforces rules on resources (Audit, Deny, Modify, DeployIfNotExists).

**Compute**

24. **What is an App Service plan?** The set of VMs (tier, size, instance count) that hosts one or more App Service apps; you pay for the plan.
25. **What are deployment slots?** Separate live apps (staging) on the same plan that you can warm up and swap with production for zero-downtime releases and quick rollback.
26. **What is a slot-sticky setting?** An app setting or connection string marked "deployment slot setting" that stays with the slot during a swap.
27. **What does Always On do?** Keeps an App Service app loaded so it does not idle out, avoiding cold starts (needed for some background work).
28. **Scale up vs scale out?** Scale up changes the instance size/tier; scale out adds instances.
29. **What is a Function trigger vs a binding?** A trigger starts the function (one per function); input/output bindings declaratively read or write data.
30. **Isolated worker vs in-process Functions?** Isolated runs your code in a separate .NET process with full control of versions and middleware; in-process is legacy and being retired. Use isolated.
31. **Functions hosting plans?** Consumption/Flex Consumption (serverless, scale to zero, pay per execution), Premium (pre-warmed, VNet, no cold start), Dedicated (App Service plan), and Container Apps hosting. Plan names and features change; check docs.
32. **What causes a cold start and how do you reduce it?** Loading a new instance after scale-from-zero; reduce with Premium/always-ready instances, smaller dependencies and lighter startup.
33. **What are Durable Functions?** An extension for stateful orchestrations (function chaining, fan-out/fan-in, human approval with timeouts) written as code.
34. **What is Azure Container Apps?** A serverless container platform built on Kubernetes with KEDA scaling, revisions, ingress, Dapr and jobs, without managing a cluster.
35. **How does Container Apps scale?** With scale rules (HTTP concurrency, CPU/memory, or KEDA event sources such as Service Bus queue length) between min and max replicas, including to zero.
36. **What is a revision in Container Apps?** An immutable snapshot of the app's template; multiple revision mode lets you split traffic for blue/green and canary.
37. **When choose AKS over Container Apps?** When you need full Kubernetes API access, custom operators, service mesh control or have existing Kubernetes expertise and workloads.
38. **What is Azure Container Registry?** A private registry for container images and OCI artifacts; supports `az acr build`, geo-replication and managed identity pulls (`AcrPull`).

**Data and storage**

39. **What are Azure SQL Database purchasing models?** DTU (bundled) and vCore (choose compute and storage, including serverless and Hyperscale tiers).
40. **What is serverless Azure SQL?** A vCore tier that auto-scales compute within limits and can auto-pause when idle, billing per second of compute.
41. **How does an app connect to Azure SQL without a password?** `Authentication=Active Directory Managed Identity` (or `Default`) in the connection string, plus a contained user `CREATE USER [...] FROM EXTERNAL PROVIDER`.
42. **Why use `EnableRetryOnFailure` with EF Core on Azure SQL?** To retry transient faults (failovers, throttling, serverless resume).
43. **What is a Cosmos DB partition key?** The property used to distribute items across physical partitions; choose high cardinality and even access, and include it in most queries.
44. **What is a Request Unit (RU)?** The normalised cost of a Cosmos DB operation (CPU, IO, memory); a 1 KB point read costs about 1 RU.
45. **Provisioned vs autoscale vs serverless throughput in Cosmos DB?** Fixed RU/s; RU/s that scales between 10% and a max; pay-per-request for spiky, low-volume workloads.
46. **Cosmos DB consistency levels?** Strong, Bounded Staleness, Session (default), Consistent Prefix, Eventual: trading consistency for latency and availability.
47. **What is the Cosmos DB change feed?** An ordered log of inserts and updates per partition that you can process (for example with a Function trigger) to build projections or events.
48. **What is a cross-partition query and why avoid it?** A query without the partition key filter that fans out to all partitions, costing more RUs and latency.
49. **Blob access tiers?** Hot, Cool, Cold and Archive: lower storage cost and higher access cost as you go down; Archive requires rehydration (hours).
50. **What are lifecycle management policies?** Rules that move blobs between tiers or delete them based on age or last access.
51. **Types of SAS?** Account SAS and service SAS (signed with the account key) and user delegation SAS (signed with Entra credentials, recommended).
52. **What are blob redundancy options?** LRS, ZRS, GRS/RA-GRS, GZRS/RA-GZRS: copies within a datacenter, across zones, and to a paired region.
53. **Storage Queues vs Service Bus queues?** Storage Queues are simple, cheap and very large; Service Bus adds ordering (sessions), transactions, dead-lettering, duplicate detection and topics.
54. **What is cache-aside with Redis?** Read from cache; on a miss, read from the database and populate the cache with a TTL; invalidate on writes.
55. **Azure Cache for Redis vs Azure Managed Redis?** Both offer managed Redis; Microsoft has been introducing Azure Managed Redis as the newer offering. Check current docs for tiers and migration guidance.

**Messaging and integration**

56. **Service Bus queue vs topic?** A queue delivers each message to one competing consumer; a topic delivers a copy to every subscription (with optional filters).
57. **Peek-lock vs receive-and-delete?** Peek-lock locks a message until completed or abandoned (at-least-once); receive-and-delete removes it immediately (at-most-once).
58. **What is the dead-letter queue?** A sub-queue holding messages that exceeded max delivery count, expired or were explicitly dead-lettered, for inspection and reprocessing.
59. **What are Service Bus sessions?** Grouping by `SessionId` to get FIFO ordering and exclusive processing per group (for example per claim).
60. **Service Bus vs Event Grid vs Event Hubs?** Service Bus for business commands and messages needing reliability; Event Grid for reactive discrete events (push, pub/sub); Event Hubs for high-throughput telemetry/event streams with partitions and replay.
61. **What is an Event Grid system topic?** A topic for events from an Azure service (for example Blob Created on a storage account) that you subscribe to with handlers.
62. **What are Event Hubs consumer groups and checkpoints?** Independent readers of the stream, each tracking its position (checkpoint) per partition.
63. **What is API Management?** A gateway that publishes APIs with products, subscriptions, policies (auth, rate limiting, caching, transformation), a developer portal and analytics.
64. **Name common APIM policies.** `validate-jwt`, `rate-limit-by-key`, `quota`, `cache-lookup`/`cache-store`, `set-header`, `rewrite-uri`, `set-backend-service`, `authentication-managed-identity`.
65. **Policy scopes in APIM?** Global, product, API and operation; `<base />` controls inheritance order.
66. **What is a Logic App?** A low-code workflow of triggers and actions using connectors, for integration and notifications.

**Front end, networking and configuration**

67. **What is Azure Static Web Apps?** Hosting for static front ends (Angular, React) with global distribution, preview environments per pull request, built-in auth and optional linked APIs.
68. **Where do SPA routing rules go in SWA?** `staticwebapp.config.json` (`navigationFallback`, routes, headers).
69. **What is a private endpoint?** A private IP for a PaaS service inside your VNet, allowing you to disable public access; needs private DNS.
70. **VNet integration vs private endpoint?** VNet integration lets your app make outbound calls into a VNet; a private endpoint gives a service an inbound private address.
71. **What is an NSG?** A network security group: allow/deny rules on subnets or NICs by IP, port and protocol.
72. **What is Azure App Configuration?** A central store for settings and feature flags with labels per environment, Key Vault references and dynamic refresh.
73. **How do feature flags work in .NET?** `Microsoft.FeatureManagement` with `IFeatureManager.IsEnabledAsync("NewClaimForm")` or `[FeatureGate]`, sourced from App Configuration.

**Monitoring, IaC and delivery**

74. **What is Application Insights?** The APM feature of Azure Monitor: requests, dependencies, exceptions, traces, metrics, availability tests and the application map, stored in Log Analytics.
75. **How do you instrument ASP.NET Core today?** Azure Monitor OpenTelemetry Distro: `builder.Services.AddOpenTelemetry().UseAzureMonitor()`.
76. **Write a KQL query for failed requests per hour.** `requests | where success == false | summarize count() by bin(timestamp, 1h)`.
77. **What is sampling?** Keeping a percentage of telemetry to control cost and volume while preserving correlated operations.
78. **What is Bicep?** A declarative language that compiles to ARM templates, with modules, parameters, type safety and `what-if` previews.
79. **Incremental vs complete deployment mode?** Incremental adds/updates resources in the template and leaves others; complete deletes resources in the group that are not in the template. Deployment stacks are a newer way to manage deletions; check docs.
80. **How does GitHub Actions log in to Azure without secrets?** OIDC workload identity federation: a federated credential on an Entra app trusts GitHub's token for a specific repo/branch/environment.
81. **What do `azd` and .NET Aspire do together?** Aspire describes the app's services and dependencies in C# (AppHost); `azd up` provisions Azure resources (often Container Apps) and deploys them.

**Reliability, DR and AI**

82. **Availability zones vs region pairs?** Zones are separate datacenters within a region (protect against datacenter failure); paired/secondary regions protect against regional outages.
83. **What are RTO and RPO?** Recovery time objective (how long to restore) and recovery point objective (how much data loss is acceptable).
84. **What is an Azure SQL failover group?** Geo-replicated databases with a listener endpoint that fails over to a secondary region with the same connection string.
85. **What does Front Door provide?** Global layer-7 entry with anycast, TLS, caching, WAF and health-probe-based routing across regions.
86. **What is the retry pattern and its risk?** Retrying transient failures with exponential backoff and jitter; without limits it can amplify outages (combine with circuit breakers).
87. **How do you call Azure OpenAI securely from .NET?** `AzureOpenAIClient` with `DefaultAzureCredential`, the `Cognitive Services OpenAI User` role and API keys disabled.
88. **What is RAG?** Retrieving relevant chunks (for example from Azure AI Search) and grounding the model's prompt with them.

## 3. "Which Service Would You Use?" Scenarios

### 1. Host the Claims API with the least operational work

**Scenario.** A single ASP.NET Core 10 API, steady business-hours traffic, team new to containers, needs zero-downtime deployments.

**Model answer.** **Azure App Service** (Linux, a Premium v3-class plan), deployed from GitHub Actions to a **staging slot** and swapped after a health check. Managed identity for SQL and Key Vault. If the team already ships containers or wants scale to zero, **Container Apps** is the alternative. AKS is overkill.

### 2. Send a notification when a claim is approved, reliably

**Scenario.** The API must not fail or slow down if the SMS/email provider is down; every approval must eventually notify the patient exactly once from the user's point of view.

**Model answer.** API publishes `ClaimApproved` to a **Service Bus queue** (`claim-approved`), ideally via an outbox table so the DB update and message are consistent. An **Azure Function** with a Service Bus trigger sends the notification, retries, and dead-letters failures. Make the handler idempotent using `MessageId`/claim ID. Event Grid is less suitable because this is a business command needing dead-lettering and ordering control.

### 3. Process every uploaded hospital bill

**Scenario.** When a PDF lands in `claim-documents`, extract fields and scan it for malware.

**Model answer.** **Event Grid** `BlobCreated` events from `stclaimsdocsdev` to a Function (or to a Service Bus queue first for buffering). The Function calls **Document Intelligence** (`prebuilt-invoice`) and stores the result. Enable **Defender for Storage** malware scanning. Avoid a polling blob trigger at scale; Event Grid is push-based and faster.

### 4. Store claims for a global, high-scale, schema-flexible workload

**Scenario.** A new product line expects millions of claim events per day across regions, with low-latency reads by claim ID and varied document shapes.

**Model answer.** **Azure Cosmos DB** (NoSQL API) with partition key `/policyId` or `/claimId` depending on access patterns, autoscale RU/s, Session consistency, multi-region reads. Keep Azure SQL for the relational core (Patients, Policies, Hospitals) where joins and transactions matter.

### 5. Ingest telemetry from hospital devices

**Scenario.** Thousands of devices send readings every second; analytics and an anomaly detector read the stream independently; you need replay for a few days.

**Model answer.** **Event Hubs** with partitions and separate **consumer groups** for each reader, Capture to Blob/Data Lake for long-term storage. Service Bus is not designed for this throughput; Event Grid does not offer stream replay.

### 6. Expose the Claims API to partner hospitals

**Scenario.** Partners need keys, rate limits, documentation and versioning, without changing the API code.

**Model answer.** **API Management** in front of the API: products and subscriptions per partner, `validate-jwt` or subscription keys, `rate-limit-by-key` and `quota` policies, versioning, the developer portal, and APIM calling the backend with managed identity. Keep the backend private (VNet/private endpoint) so partners cannot bypass APIM.

### 7. Keep secrets and settings out of code across three environments

**Scenario.** Dev, test and prod each have different feature flags, URLs and a third-party SMS key.

**Model answer.** **App Configuration** for settings and feature flags with labels per environment, **Key Vault** for the SMS key referenced from App Configuration, both read with **managed identity**. Locally, user secrets. No secrets in `appsettings.json` or pipeline YAML.

### 8. Speed up a slow "claims summary by hospital" dashboard

**Scenario.** The query takes 3 seconds, data can be up to 5 minutes stale, and it runs hundreds of times a minute.

**Model answer.** First check indexes and query plans in Azure SQL. Then **Redis** (Azure Cache for Redis / Azure Managed Redis) with cache-aside and a 5-minute TTL, or ASP.NET Core output caching/`HybridCache` for a simpler first step. Consider a read replica for reporting load.

### 9. Run a nightly job that reconciles payments

**Scenario.** A 20-minute batch job runs once a night and must not run twice concurrently.

**Model answer.** A **Container Apps job** with a cron schedule, or a timer-triggered **Function** on a plan with a long enough timeout (or Durable Functions for long work). Use a singleton/lease or job concurrency of 1. Avoid always-on VMs for a once-a-day task.

### 10. Alert the claims team on high-value claims with minimal code

**Scenario.** Business wants an email and Teams message for claims over 1,00,000 and wants to change recipients without a deployment.

**Model answer.** **Logic Apps** triggered from a Service Bus **topic subscription** with a SQL filter `Amount > 100000`, using Office 365 and Teams connectors, with recipients as workflow parameters. Code stays in the API; the glue is low-code.

### 11. Make the platform survive a regional outage

**Scenario.** The business needs RTO of 1 hour and RPO of 5 minutes for the Claims API.

**Model answer.** Deploy the API to two regions behind **Front Door** with health probes; **Azure SQL failover group** (geo-replication) with the listener endpoint; **GZRS/RA-GZRS** storage for documents; Service Bus geo-disaster recovery or geo-replication (tier-dependent); Bicep so the secondary is identical. Test failover regularly. Zones alone do not protect against a region outage.

### 12. Let CI deploy to Azure without storing credentials

**Scenario.** Security forbids client secrets in GitHub.

**Model answer.** **OIDC workload identity federation**: an Entra app registration (or user-assigned managed identity) with a federated credential for the repo and `environment:prod`, `azure/login` with `id-token: write`, least-privilege roles on the resource group, and GitHub environment approvals for production. Store only IDs as variables.

## 4. Checklist

- [ ] Check the current AZ-204 status, skills outline and weightings on Microsoft Learn
- [ ] Explain management groups, subscriptions, resource groups and ARM
- [ ] Use `DefaultAzureCredential` with a managed identity for SQL, Storage, Key Vault and Service Bus
- [ ] Distinguish control-plane and data-plane roles and assign them at narrow scopes
- [ ] Configure Entra ID JWT authentication for a Web API and call it with MSAL
- [ ] Deploy to App Service with slots and to Container Apps with revisions
- [ ] Write isolated-worker Functions with HTTP, timer, queue and Service Bus triggers
- [ ] Choose a Functions hosting plan and explain cold starts
- [ ] Choose a Cosmos DB partition key and estimate RUs; name the consistency levels
- [ ] Use Blob Storage SDK, access tiers, lifecycle rules and user delegation SAS
- [ ] Choose between Service Bus, Event Grid, Event Hubs and Storage Queues
- [ ] Write APIM policies for JWT validation, rate limiting and caching
- [ ] Load settings from App Configuration and secrets from Key Vault; use feature flags
- [ ] Instrument an app with Application Insights (OpenTelemetry) and query it with KQL
- [ ] Write Bicep with modules and parameters; run `what-if`
- [ ] Set up GitHub Actions with OIDC to deploy infra and app
- [ ] Use `azd up` with an Aspire AppHost
- [ ] Explain zones, region pairs, RTO/RPO and SQL failover groups
- [ ] Apply the security checklist: no keys, Entra-only SQL, private endpoints, Policy, Defender
- [ ] Estimate and control costs with budgets, tags and serverless tiers
- [ ] Complete "Capstone: Deploying the Claims Platform to Azure" and delete the resources afterwards
