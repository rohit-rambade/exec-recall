# Introduction to Azure for .NET Developers

What cloud computing is, the IaaS/PaaS/SaaS/serverless models with Azure examples, the shared responsibility model, regions and availability zones, the Azure services a .NET developer uses most, how Azure names map to AWS and GCP, and the target architecture for the Claims platform that the rest of this section builds.

## 1. What Cloud Computing Is

**Cloud computing** means renting compute, storage, networking and higher-level services from a provider over the internet, paying for what you use, instead of buying and running your own servers.

| Characteristic | What it means for you |
| --- | --- |
| **On-demand self-service** | Create a database or web app in minutes with a CLI command, no ticket to an infrastructure team |
| **Elasticity** | Scale out for month-end claim spikes, scale back in afterwards |
| **Pay as you go** | Billed per second/hour/GB/transaction; stop paying when you delete the resource |
| **Managed services** | Microsoft patches the OS, runs backups and keeps SQL highly available |
| **Global reach** | Deploy close to users in dozens of regions |
| **Measured service** | Every resource has metrics and a line on the bill |

**Why it matters to a .NET developer:** you stop thinking about servers and start thinking about services. The Claims API no longer "runs on SERVER-03"; it runs on App Service or Container Apps, talks to Azure SQL, stores documents in Blob Storage and publishes events to Service Bus. Your code uses the Azure SDK for .NET and authenticates with managed identity instead of passwords.

**CapEx vs OpEx:** buying servers is capital expenditure (upfront, depreciated); cloud is operational expenditure (monthly bill). The flip side: a forgotten resource keeps billing. See "Cost Management & Avoiding Surprise Bills".

## 2. Service Models: IaaS, PaaS, SaaS and Serverless

| Model | You manage | Provider manages | Azure examples | Claims platform use |
| --- | --- | --- | --- | --- |
| **IaaS** (Infrastructure as a Service) | OS, runtime, patches, app, data | Hardware, network, virtualisation | Virtual Machines, VM Scale Sets, managed disks, Virtual Network | Rarely: maybe a legacy reporting VM |
| **PaaS** (Platform as a Service) | App code, data, configuration | OS, runtime, patching, scaling infrastructure | App Service, Azure SQL Database, Container Apps, Cosmos DB, Service Bus | Claims API, database, messaging |
| **Serverless** (a style of PaaS) | Functions/containers and triggers | Everything else, including scaling to zero; billed per execution | Azure Functions (Consumption/Flex Consumption), Container Apps scale to zero, Logic Apps, serverless SQL tier | `func-claims-dev` notification function |
| **SaaS** (Software as a Service) | Users and data | The whole application | Microsoft 365, Dynamics 365, GitHub, Entra ID itself | Staff email, identity |

**Rule of thumb for .NET apps:** start with PaaS. Drop to containers (Container Apps, AKS) when you need more control or portability; drop to IaaS only for software that cannot run anywhere else.

```text
More control, more work                                  Less control, less work
IaaS (VMs) -> AKS -> Container Apps -> App Service -> Functions -> SaaS
```

## 3. The Shared Responsibility Model

Security and operations are split between you and Microsoft. The split moves with the service model.

| Responsibility | On-premises | IaaS | PaaS | SaaS |
| --- | --- | --- | --- | --- |
| Physical data centre, hosts, network | You | Microsoft | Microsoft | Microsoft |
| Operating system and patching | You | **You** | Microsoft | Microsoft |
| Runtime (.NET), middleware | You | **You** | Microsoft (you pick the version) | Microsoft |
| Application code | You | You | **You** | Microsoft |
| Network controls (firewalls, private endpoints) | You | You | **Shared** | Microsoft |
| Identity and access (who can do what) | You | **You** | **You** | **You** |
| Data (classification, encryption choices, backups policy) | You | **You** | **You** | **You** |

**Always yours, whatever the model:** your data, your identities and access rights, and your code. A PaaS database is encrypted and patched by Microsoft, but if you give everyone `Owner` or put a SQL password in GitHub, that is on you. See "Security Best Practices on Azure" and the Security section's "Cloud & Container Security Basics".

## 4. Regions, Region Pairs and Availability Zones

### Geography, region, zone

```mermaid
graph TD
  G["Geography: India"] --> R1["Region: Central India (Pune)"]
  G --> R2["Region: South India (Chennai)"]
  R1 --> Z1["Availability Zone 1"]
  R1 --> Z2["Availability Zone 2"]
  R1 --> Z3["Availability Zone 3"]
  Z1 --> D1["One or more data centres"]
```

| Term | Meaning | Developer impact |
| --- | --- | --- |
| **Geography** | A market (e.g. India, Europe) that usually preserves data residency | Compliance: patient data for an Indian insurer may need to stay in India |
| **Region** | A set of data centres in one metro area, e.g. `centralindia`, `southindia`, `westeurope`, `eastus` | Every resource lives in one region (some are global). Pick the region close to users and data |
| **Availability zone (AZ)** | Physically separate data centres in a region, with independent power, cooling and networking | Zone-redundant SKUs survive a data-centre failure. Not every region has zones; check current docs |
| **Region pair** | Two regions in the same geography that Microsoft pairs for platform updates and some geo-replication (e.g. Central India and South India) | Default target for geo-redundant storage (GRS). Some newer regions have no pair; check current docs |

**Choosing a region:** latency to users, data-residency rules, service availability (not every service or SKU is in every region), price (varies by region), and zone support. The Claims platform uses `centralindia` in examples; any region works.

```bash
az account list-locations -o table              # regions available to your subscription
az account list-locations --query "[?name=='centralindia']" -o json
```

**Zone-redundant vs zonal:** zone-redundant services (e.g. zone-redundant Azure SQL, ZRS storage, App Service with zone redundancy) spread copies across zones automatically. Zonal resources (a VM in zone 2) are pinned to one zone and you must deploy to several yourself. Details in "Reliability, Scaling & Disaster Recovery".

### Global infrastructure basics

- **Microsoft global network:** traffic between Azure regions travels on Microsoft's backbone, not the public internet.
- **Edge locations / points of presence:** used by Azure Front Door and CDN to cache content and terminate TLS near users.
- **Global services:** some resources are not tied to one region (Entra ID, Azure Front Door, Traffic Manager, DNS). Static Web Apps content is globally distributed.
- **Sovereign clouds:** separate Azure instances for some governments (e.g. Azure Government, Azure operated by 21Vianet in China) with different endpoints. The SDK supports them via an `AuthorityHost` setting.

## 5. Azure Services a .NET Developer Uses Most

```mermaid
graph LR
  subgraph Compute
    AS["App Service"]
    FN["Functions"]
    CA["Container Apps"]
    AKS["AKS"]
  end
  subgraph Data
    SQL["Azure SQL"]
    COS["Cosmos DB"]
    ST["Storage (Blob/Queue/Table)"]
    RED["Redis"]
  end
  subgraph Integration
    SB["Service Bus"]
    EG["Event Grid"]
    EH["Event Hubs"]
    APIM["API Management"]
  end
  subgraph Platform
    ENTRA["Entra ID"]
    KV["Key Vault"]
    AI["Application Insights"]
    ACFG["App Configuration"]
  end
```

| Need | Azure service | Section page |
| --- | --- | --- |
| Host an ASP.NET Core API or MVC site | App Service | "Azure App Service" |
| Event-driven code, timers, queue triggers | Azure Functions | "Azure Functions" |
| Containers and microservices without managing Kubernetes | Container Apps | "Azure Container Apps" |
| Full Kubernetes | AKS | "Azure Kubernetes Service (AKS) Overview" |
| Relational data with EF Core | Azure SQL Database | "Azure SQL Database" |
| Global NoSQL, massive scale | Cosmos DB | "Azure Cosmos DB" |
| Files, documents, images | Blob Storage | "Azure Storage: Blobs, Queues & Tables" |
| Cache, sessions | Azure Cache for Redis / Azure Managed Redis | "Azure Cache for Redis" |
| Reliable messaging, queues and topics | Service Bus | "Azure Service Bus" |
| Reactive events, telemetry streams | Event Grid, Event Hubs | "Event Grid & Event Hubs" |
| API gateway, rate limits, developer portal | API Management | "API Management" |
| Angular/React front end | Static Web Apps | "Azure Static Web Apps" |
| Users, sign-in, tokens | Microsoft Entra ID | "Microsoft Entra ID for Developers" |
| Passwordless access between services | Managed identities + RBAC | "Managed Identities & Azure RBAC" |
| Secrets, keys, certificates | Key Vault | "Azure Key Vault" |
| Logs, traces, metrics | Application Insights, Azure Monitor | "Application Insights & Azure Monitor" |
| Centralised settings and feature flags | App Configuration | "Configuration: App Configuration & Feature Flags" |
| AI (OpenAI models, document extraction) | Azure OpenAI in Azure AI Foundry, AI services | "Azure AI Services for .NET Developers" |

Product names change: Azure Active Directory is now **Microsoft Entra ID**, Azure Cognitive Search is **Azure AI Search**, and Azure OpenAI sits within **Azure AI Foundry**. Check current Microsoft Learn docs when a name in a tutorial looks different.

## 6. Azure vs AWS vs GCP Name Mapping

Handy when you read a design written for another cloud or move between jobs. The services are roughly equivalent, not identical.

| Category | Azure | AWS | Google Cloud |
| --- | --- | --- | --- |
| Virtual machines | Virtual Machines | EC2 | Compute Engine |
| Web app PaaS | App Service | Elastic Beanstalk / App Runner | App Engine |
| Serverless functions | Azure Functions | Lambda | Cloud Run functions |
| Serverless containers | Container Apps | App Runner / ECS on Fargate | Cloud Run |
| Managed Kubernetes | AKS | EKS | GKE |
| Object storage | Blob Storage | S3 | Cloud Storage |
| Managed SQL Server | Azure SQL Database | RDS for SQL Server | Cloud SQL for SQL Server |
| NoSQL document/key-value | Cosmos DB | DynamoDB | Firestore / Bigtable |
| Cache | Azure Cache for Redis / Managed Redis | ElastiCache | Memorystore |
| Message queue/topics | Service Bus (queues, topics) | SQS / SNS | Pub/Sub |
| Simple queue | Storage Queues | SQS | Pub/Sub / Cloud Tasks |
| Event routing | Event Grid | EventBridge | Eventarc |
| Event streaming | Event Hubs | Kinesis / MSK | Pub/Sub / Managed Kafka |
| API gateway | API Management | API Gateway | Apigee / API Gateway |
| Identity | Microsoft Entra ID | IAM Identity Center / Cognito | Cloud Identity / Identity Platform |
| Access control | Azure RBAC | IAM policies | Cloud IAM |
| Workload identity | Managed identity | IAM roles for EC2/ECS/Lambda | Service accounts |
| Secrets | Key Vault | Secrets Manager / KMS | Secret Manager / Cloud KMS |
| Monitoring | Azure Monitor, Application Insights | CloudWatch, X-Ray | Cloud Monitoring, Cloud Trace |
| Infrastructure as code | Bicep / ARM | CloudFormation / CDK | Deployment Manager / Infrastructure Manager |
| Static web hosting | Static Web Apps | Amplify Hosting | Firebase Hosting |
| Logical grouping | Resource group | (tags, CloudFormation stacks, accounts) | Project |
| Billing boundary | Subscription | Account | Billing account / project |

## 7. Getting Started: Free Account and Credits

Microsoft offers a **free account** for new users. Historically it has included a time-limited credit (for example a fixed amount for the first 30 days), a set of popular services free for 12 months, and some services that are always free within limits (for example a small Functions execution grant, a free Cosmos DB tier, App Service F1). **Amounts, durations and the service list change often**: check the current Azure free account page before relying on them.

Other options:

| Option | Who | Notes |
| --- | --- | --- |
| Azure free account | New individuals | Needs a card for identity verification; you choose when to upgrade to pay-as-you-go |
| Azure for Students | Students with an academic email | Credit without a credit card (check eligibility) |
| Visual Studio subscription credits | Visual Studio Professional/Enterprise subscribers | Monthly Azure credit for dev/test |
| Microsoft Learn sandbox | Anyone doing Learn modules | Temporary free subscription for a module, deleted afterwards |
| Pay-as-you-go | Everyone else | Set a budget on day one |

**Before your first lab:** create a budget with an alert (see "Cost Management & Avoiding Surprise Bills"), put every lab resource in one resource group, and delete the resource group when you finish.

## 8. Target Architecture: The Claims Platform on Azure

The running example across this section. The ASP.NET Core 10 Claims API (from the Web API section) uses EF Core with the `TechNotesDb` database (Patients, Policies, Hospitals, Claims, Employees), stores claim documents in Blob Storage, authenticates users with Entra ID, and publishes a `ClaimApproved` message that a Function turns into a notification.

```mermaid
graph LR
  U["Claims officer browser"] --> SWA["Static Web App: swa-claims-portal"]
  SWA --> APIM["API Management: apim-claims-dev"]
  U -. "sign-in" .-> ENTRA["Microsoft Entra ID"]
  APIM --> API["Claims API: app-claims-api-dev or ca-claims-api"]
  API --> SQL["Azure SQL: TechNotesDb"]
  API --> BLOB["Storage: stclaimsdocsdev / claim-documents"]
  API --> KV["Key Vault: kv-claims-dev"]
  API --> SB["Service Bus: sb-claims-dev / claim-approved"]
  SB --> FN["Function: func-claims-dev"]
  FN --> NOTIFY["Email/SMS notification"]
  API --> APPI["Application Insights: appi-claims-dev"]
  FN --> APPI
  APPI --> LOG["Log Analytics: log-claims-dev"]
```

**Request flow for approving claim 1002 (Ravi Kumar, Lifeline, 120000, Pending):**

```mermaid
sequenceDiagram
  participant Portal as Claims Portal
  participant Entra as Entra ID
  participant Api as Claims API
  participant Sql as Azure SQL
  participant Bus as Service Bus
  participant Func as Notification Function
  Portal->>Entra: Sign in (auth code + PKCE)
  Entra-->>Portal: Access token with role Claims.Officer
  Portal->>Api: PUT /claims/1002/approve (Bearer token)
  Api->>Sql: UPDATE Claims SET Status = Approved
  Api->>Bus: Send ClaimApproved message for claim 1002
  Api-->>Portal: 200 OK
  Bus->>Func: Trigger with message
  Func->>Func: Send notification to the patient
```

**Design principles used throughout:**

- **No secrets in code or config:** every service-to-service call uses a managed identity (`id-claims-api`) and Azure RBAC.
- **Everything in code:** Bicep templates and GitHub Actions, not portal clicks.
- **Naming and tags:** `rg-claims-dev`, `app-claims-api-dev`, `sql-claims-dev`, `stclaimsdocsdev`, `kv-claims-dev`, `sb-claims-dev`, with `env`, `owner` and `costCenter` tags.
- **Observable:** Application Insights and Log Analytics from day one.
- **Cheap in dev:** serverless/consumption tiers, scale to zero, one resource group to delete.

| Resource | Name | Purpose |
| --- | --- | --- |
| Resource group | `rg-claims-dev` | Container for all dev resources |
| App Service / Container App | `app-claims-api-dev` / `ca-claims-api` | Claims API hosting (both covered) |
| Azure SQL server / database | `sql-claims-dev` / `TechNotesDb` | Relational data |
| Storage account | `stclaimsdocsdev` | Claim documents (`claim-documents` container) |
| Key Vault | `kv-claims-dev` | Remaining secrets (e.g. third-party SMS API key) |
| Service Bus | `sb-claims-dev` | Queue `claim-approved`, topic `claims` |
| Function App | `func-claims-dev` | Notifications |
| Static Web App | `swa-claims-portal` | Angular/React portal |
| API Management | `apim-claims-dev` | Gateway, rate limiting |
| Application Insights / Log Analytics | `appi-claims-dev` / `log-claims-dev` | Telemetry |
| User-assigned managed identity | `id-claims-api` | The API's identity for SQL, Blob, Service Bus, Key Vault |

## 9. How This Section Is Organised and the Order to Learn

| Part | Pages | Goal |
| --- | --- | --- |
| **Foundations** | 01-06: Introduction; Azure Fundamentals; Tools for .NET Developers; Cost Management; Microsoft Entra ID for Developers; Managed Identities & Azure RBAC | Understand the platform, tools, bill and identity before deploying anything |
| **Secrets and compute** | 07-12: Key Vault; App Service; Functions; Container Apps; AKS Overview; Choosing a Compute Service | Host the Claims API and Function |
| **Data** | 13-16: Azure SQL; Cosmos DB; Storage; Redis | Store claims, documents and cache |
| **Integration** | 17-20: Service Bus; Event Grid & Event Hubs; API Management; Static Web Apps | Messaging, gateway, front end |
| **Operations** | 21-28: Networking; Application Insights & Azure Monitor; App Configuration; Bicep; CI/CD; azd & .NET Aspire; Reliability; Security Best Practices | Run it properly |
| **Extras and wrap-up** | 29-32: AI Services; Logic Apps; Capstone; AZ-204 & Interview Questions | Extend, deploy end to end, revise |

**Suggested order:** read 01-06 in order (identity and cost first saves pain later), then App Service, Azure SQL and Storage to get the API running, then Key Vault, Service Bus and Functions, then Bicep and CI/CD, then the rest as needed. Finish with "Capstone: Deploying the Claims Platform to Azure". If you are preparing for the AZ-204 exam, the last page maps topics to exam areas.

**Prerequisites from other sections:** the Web API section (especially "Deployment" and "Microservices with .NET Aspire"), the SQL section's sample database, and the Security section's "OAuth 2.0 & OpenID Connect" and "Secrets Management".

## 10. Practice

1. **Classify services.** Put these into IaaS, PaaS, serverless or SaaS: Virtual Machines, App Service, Functions on the Consumption plan, Azure SQL Database, Microsoft 365, AKS.
   *Solution:* VMs = IaaS; App Service and Azure SQL = PaaS; Functions Consumption = serverless; Microsoft 365 = SaaS; AKS = managed container platform, between IaaS and PaaS (you manage workloads and node pools, Microsoft manages the control plane).
2. **Pick a region.** List the regions available to your subscription and find which ones in your geography support availability zones.
   *Hint:* `az account list-locations -o table`; the zone list per region is in the Microsoft Learn "Azure regions with availability zones" page (it changes).
3. **Map an AWS design.** A colleague's diagram shows API Gateway -> Lambda -> DynamoDB, with S3 for files and SQS between services. Rewrite it in Azure terms.
   *Solution:* API Management -> Azure Functions -> Cosmos DB, Blob Storage for files, Service Bus (or Storage Queues) between services.
4. **Shared responsibility.** For the Claims API on App Service, list three things you are responsible for and three that Microsoft is.
   *Solution:* You: code vulnerabilities, who has access (RBAC, Entra app roles), data classification and secrets handling. Microsoft: OS patching, physical security, runtime host availability.
5. **Draw your own architecture.** Sketch the Claims platform as a mermaid diagram from memory, then compare with section 8.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Cloud = on-demand, elastic, pay-per-use services; the risk is paying for things you forgot.
- IaaS gives control and work; PaaS and serverless give less control and much less work. Default to PaaS for .NET apps.
- Under shared responsibility, identity, access and data are always yours.
- Region = metro-area data centres; availability zones = separate data centres in a region; region pairs = two regions in one geography for DR and staggered updates.
- Not every service or SKU is in every region; prices differ by region.
- Core .NET toolkit: App Service/Functions/Container Apps, Azure SQL, Blob Storage, Service Bus, Key Vault, Entra ID, managed identity, Application Insights.
- Product names change (Azure AD -> Entra ID); check Microsoft Learn.
- Free-account amounts change; always set a budget and delete lab resource groups.

**Cheat sheet**

```bash
az login                                         # sign in
az account show -o table                         # current subscription
az account list-locations -o table               # regions
az group create -n rg-claims-dev -l centralindia --tags env=dev owner=claims-team
az resource list -g rg-claims-dev -o table       # what's in the group
az group delete -n rg-claims-dev --yes --no-wait # delete everything after a lab
```

```text
IaaS: VMs, VNets, disks            | AWS EC2            | GCP Compute Engine
PaaS: App Service, Azure SQL       | Elastic Beanstalk  | App Engine
Serverless: Functions              | Lambda             | Cloud Run functions
Blob Storage                       | S3                 | Cloud Storage
Cosmos DB                          | DynamoDB           | Firestore
Service Bus                        | SQS/SNS            | Pub/Sub
Key Vault                          | Secrets Manager    | Secret Manager
```

**Checklist**

- [ ] Explain IaaS, PaaS, SaaS and serverless with one Azure example each
- [ ] Explain the shared responsibility model and what is always yours
- [ ] Describe regions, availability zones and region pairs
- [ ] Choose a region for the Claims platform and justify it
- [ ] Name the Azure service for hosting, data, messaging, secrets, identity and monitoring
- [ ] Map five Azure services to their AWS equivalents
- [ ] Set up a free account or sandbox and a budget alert
- [ ] Draw the Claims platform target architecture

**Interview questions (short answers)**

1. **What is cloud computing?** Renting compute, storage and managed services over the internet on demand, paying for what you use, with elastic scaling.
2. **IaaS vs PaaS?** IaaS gives you VMs and you manage the OS and runtime; PaaS gives you a platform where you deploy code and the provider manages OS, patching and scaling.
3. **What is serverless?** A model where you deploy functions or containers, the platform scales automatically (often to zero) and you pay per execution or consumption, e.g. Azure Functions.
4. **What is the shared responsibility model?** Security duties are split between provider and customer; the provider owns physical and platform layers, the customer always owns data, identities and access, and more as you move towards IaaS.
5. **What is an Azure region?** A set of data centres in one geographic area, such as Central India; resources are deployed into a region.
6. **What is an availability zone?** A physically separate data centre (or group) within a region with independent power, cooling and network, used for high availability.
7. **What is a region pair?** Two regions in the same geography paired for disaster recovery, staggered platform updates and default geo-replication.
8. **Zone-redundant vs zonal?** Zone-redundant services spread across zones automatically; zonal resources are pinned to one zone and you deploy multiple yourself.
9. **How do you choose a region?** Latency to users, data residency/compliance, service and SKU availability, zone support and price.
10. **Which Azure services would host an ASP.NET Core API?** App Service for simplest PaaS, Container Apps for containers/microservices, AKS for full Kubernetes, Functions for event-driven pieces.
11. **Azure equivalent of AWS Lambda, S3 and DynamoDB?** Azure Functions, Blob Storage and Cosmos DB.
12. **What is Microsoft Entra ID?** Microsoft's cloud identity service (formerly Azure Active Directory) for users, apps and tokens.
13. **Why prefer managed identity in Azure designs?** It removes stored secrets: Azure issues tokens to the app's identity, and RBAC controls what it can access.
14. **How do you avoid surprise bills while learning?** Budget alerts, cheap/serverless tiers, one resource group per lab, delete it when done.
