# Choosing a Compute Service

A decision guide for where to run .NET code on Azure: Virtual Machines, App Service, Functions, Container Apps, AKS, Static Web Apps, Container Instances, Batch and a few others. It includes a decision flowchart, a comparison table, a mapping of each Claims platform piece to a service, migration paths and the wrong choices teams commonly make.

## 1. The Short Answer

- **Web API or web app, no special needs:** App Service.
- **Already shipping containers, several services or workers, want scale to zero:** Container Apps.
- **Small event-driven pieces (queue message, timer, blob upload):** Functions.
- **Static front end (Angular/React) with optional small API:** Static Web Apps.
- **Need the Kubernetes API or run a shared platform:** AKS.
- **Need full OS control or legacy software:** Virtual Machines.
- **One-off container run, no orchestration:** Container Instances (or Container Apps jobs).
- **Large parallel HPC/batch compute:** Azure Batch.

The rest of this page explains why, and how to decide when it is not obvious.

## 2. The Services in One Line Each

| Service | Model | One-liner |
| --- | --- | --- |
| **Virtual Machines** (and VM Scale Sets) | IaaS | Your own Windows/Linux servers; you patch, secure and scale them |
| **App Service** | PaaS | Managed hosting for web apps and APIs, code or container (see "Azure App Service") |
| **Azure Functions** | Serverless (FaaS) | Event-triggered functions, pay per use on consumption plans (see "Azure Functions") |
| **Container Apps** | Serverless containers | Containers with KEDA scaling, revisions, jobs, no cluster to manage (see "Azure Container Apps") |
| **AKS** | Managed Kubernetes | Full Kubernetes with a managed control plane (see "Azure Kubernetes Service (AKS) Overview") |
| **Static Web Apps** | Static hosting + serverless API | Global static content for SPAs with built-in auth and optional Functions API (see "Azure Static Web Apps") |
| **Container Instances (ACI)** | Single container groups | Run a container in seconds, billed per second, no scaling or ingress features |
| **Azure Batch** | Managed job scheduling on VM pools | Thousands of parallel compute tasks (rendering, simulations, large data processing) |
| **Logic Apps** | Low-code workflows | Integration workflows with hundreds of connectors (see "Azure Logic Apps & Integration Basics") |
| **Azure Spring Apps** | Managed Spring Boot (Java) | Not for .NET; announced for retirement, so not a choice for new work (check docs) |
| **Service Fabric** | Microservices platform | Older Microsoft platform; for new .NET microservices prefer Container Apps or AKS |
| **Cloud Services (classic/extended)** | Legacy PaaS | Retired/retiring; migrate away |

## 3. Decision Flowchart

```mermaid
graph TD
  A["What are you hosting?"] --> B{"Static front end only?"}
  B -- Yes --> SWA["Static Web Apps"]
  B -- No --> C{"Needs full OS control, legacy software or special drivers?"}
  C -- Yes --> VM["Virtual Machines / VM Scale Sets"]
  C -- No --> D{"Small piece of code reacting to events or a schedule?"}
  D -- Yes --> E{"Short runs, spiky load?"}
  E -- Yes --> FN["Azure Functions"]
  E -- "No, long batch" --> JOB["Container Apps jobs or Azure Batch"]
  D -- No --> F{"Need the Kubernetes API, operators or a shared platform?"}
  F -- Yes --> AKS["AKS"]
  F -- No --> G{"Shipping containers, several services, or need scale to zero?"}
  G -- Yes --> ACA["Container Apps"]
  G -- No --> APP["App Service"]
```

Questions behind the flowchart:

1. **What kind of workload?** Request/response web app, event handler, background worker, batch job, static site.
2. **Do you need containers?** Not required for App Service or Functions; required for Container Apps, AKS, ACI.
3. **How much control vs how little ops?** More control (VMs, AKS) means more work.
4. **Traffic shape?** Steady (dedicated compute is cheaper) vs spiky/idle (scale to zero saves money).
5. **Latency tolerance?** Scale-to-zero services add cold starts.
6. **Run duration?** Seconds (Functions), hours (jobs, Batch), always-on (App Service, Container Apps, AKS).
7. **Networking and compliance?** Private endpoints, VNet, isolation (all main services support VNets; tiers differ).
8. **Team skills?** Who will be on call for it?

## 4. Comparison Table

Simplified; features and tier requirements change, so check current Microsoft Learn docs and the pricing calculator.

| | VMs | App Service | Functions | Container Apps | AKS | Static Web Apps | Container Instances |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Control** | Full OS | App + runtime settings | Function code + host settings | Container + scale/ingress settings | Full Kubernetes | Static files + small API | Container group |
| **Deploy unit** | VM image/scripts | Code or container | Code (or container) | Container image | Container image + manifests | Static build + Functions | Container image |
| **Scaling** | VM Scale Sets autoscale | Manual/autoscale rules, automatic scaling | Event-driven, automatic | KEDA rules (HTTP, queues, CPU...) | HPA, KEDA, cluster autoscaler | Global CDN; managed API | None (manual) |
| **Scale to zero** | No (deallocate manually) | No | Yes (Consumption/Flex) | Yes | Not by default | N/A (static) | Stop when done |
| **Cost model** | Per VM-hour | Per plan instance-hour | Per execution + GB-s, or plan | Per vCPU/memory-second or dedicated profile | Per node VM (+ control plane tier) | Free/Standard plan | Per second of vCPU/memory |
| **Ops effort** | Highest | Low | Lowest | Low | High | Lowest | Low |
| **Cold starts** | None | None with Always On | Yes on scale-to-zero plans | Yes if `minReplicas: 0` | None (pods running) | None for static | Container start each run |
| **Max run time** | Unlimited | Unlimited (requests time out at the front end) | Limited on Consumption, long on Flex/Premium | Unlimited (apps); jobs have timeouts | Unlimited | API functions are short | Unlimited |
| **Best for** | Legacy, lift-and-shift, special software | Web apps and APIs | Event handlers, glue, scheduled tasks | Containerised APIs, microservices, workers, jobs | Platform teams, complex Kubernetes needs | SPAs, JAMstack sites | Simple one-off/sidecar tasks, CI agents |

## 5. Mapping the Claims Platform

```mermaid
graph LR
  U["Users"] --> SWA["swa-claims-portal (Static Web Apps)"]
  SWA --> APIM["apim-claims-dev (API Management)"]
  APIM --> API["Claims API: app-claims-api-dev or ca-claims-api"]
  API --> SQL["Azure SQL: TechNotesDb"]
  API --> BLOB["stclaimsdocsdev: claim-documents"]
  API --> SB["sb-claims-dev: claim-approved"]
  SB --> FN["func-claims-dev: ClaimApprovedHandler"]
  JOB["caj-claims-reports (Container Apps job)"] --> SQL
  JOB --> BLOB
```

| Piece | Recommended service | Why | Alternative |
| --- | --- | --- | --- |
| **Claims API** (ASP.NET Core 10) | **App Service** (`app-claims-api-dev`) or **Container Apps** (`ca-claims-api`) | App Service: simplest, slots, no containers needed. Container Apps: if the team ships images, wants revisions/canary and scale to zero in dev | AKS only if a platform team already runs clusters |
| **Notifications on `ClaimApproved`** | **Functions** (`func-claims-dev`, Flex Consumption) | Event-driven, short runs, idle most of the time, Service Bus trigger built in | Container Apps worker scaling on queue length |
| **Auto-reject stale claims** (nightly) | **Functions** timer | Tiny scheduled task next to the notification functions | Container Apps scheduled job |
| **Claims Portal** (Angular/React) | **Static Web Apps** (`swa-claims-portal`) | Global static hosting, free managed TLS, built-in auth, PR preview environments | App Service or Blob static website + Front Door |
| **Monthly batch reports** (minutes to hours, CPU heavy) | **Container Apps jobs** (`caj-claims-reports`) | Runs to completion, retries, scale to zero between runs, same container tooling | Azure Batch for massive parallel work; Functions only if short |
| **Document processing** (OCR via Azure AI) | Functions (Blob/Event Grid trigger) or Container Apps worker | Event-driven per upload | – |
| **API gateway** | API Management | Policies, keys, rate limits (see "API Management") | Front Door / Application Gateway for routing only |

For a first production release, a solid default is: **Static Web Apps + App Service (or Container Apps) + Functions**, with SQL, Storage, Service Bus and Key Vault, all using managed identity. The end-to-end build is in "Capstone: Deploying the Claims Platform to Azure".

## 6. App Service or Container Apps for the API?

This is the most common real decision for a .NET team.

| Choose **App Service** if | Choose **Container Apps** if |
| --- | --- |
| You deploy code, not containers, and want to keep it that way | Your CI already builds container images |
| One or two web apps/APIs | Several services and workers talking to each other |
| You want slots + swap, Easy Auth, Windows or .NET Framework | You want revisions with weighted traffic, KEDA, jobs, Dapr |
| Steady traffic all day | Spiky or idle traffic; dev/test environments that can scale to zero |
| Team is new to containers | Team is comfortable with Docker |

Both support managed identity, VNet integration, private endpoints, custom domains, autoscale and Application Insights. Either is a defensible choice; consistency across your organisation often matters more than the small differences.

## 7. Cost Shape at a Glance

Illustrative patterns, not prices (see "Cost Management & Avoiding Surprise Bills"):

| Traffic pattern | Cheapest fit |
| --- | --- |
| Idle most of the day, bursts of events | Functions Flex/Consumption, Container Apps with scale to zero |
| Steady moderate traffic 24/7 | App Service plan (with reservations/savings plan) or Container Apps dedicated profile |
| Many small apps | Several apps on one App Service plan, or one Container Apps environment |
| Very high steady utilisation, many services | AKS (if you have the people) |
| Static content | Static Web Apps (free tier for hobby/dev) |
| Nightly batch | Jobs that scale to zero (Container Apps jobs, Batch with low-priority/spot VMs) |

Remember the hidden costs: Log Analytics ingestion, egress, NAT/private endpoints, ACR, and the people time for operations.

## 8. Migration Paths

You do not have to get it right forever on day one. A typical growth path:

```mermaid
graph LR
  A["App Service (code)"] --> B["App Service (container)"]
  B --> C["Container Apps"]
  C --> D["AKS"]
```

| Step | What changes | What stays |
| --- | --- | --- |
| App Service code → App Service container | Add a Dockerfile/`PublishContainer`, push to ACR, `WEBSITES_PORT=8080` | Plan, slots, settings, identity |
| App Service → Container Apps | Settings become env vars/secrets, slots become revisions, autoscale becomes KEDA rules | Image, managed identity roles, SQL/Storage/Service Bus |
| Container Apps → AKS | Write Kubernetes manifests/Helm, ingress, workload identity, upgrades, monitoring | Image, Azure dependencies |
| Functions in-process → isolated | Packages, attributes, `Program.cs` | Triggers and plan |
| VMs (IIS) → App Service | App Service Migration Assistant; replace machine-level dependencies (GAC, local files, Windows services) | App code (often unchanged for .NET Framework on Windows App Service) |

Keep the app **twelve-factor-ish** to stay portable: config from environment, logs to stdout, no local state, health endpoints, `DefaultAzureCredential` for Azure access. Then moving compute is mostly an infrastructure change. .NET Aspire with `azd` can target Container Apps (and generate manifests for other hosts) from the same app model (see "Azure Developer CLI (azd) & .NET Aspire on Azure").

## 9. Common Wrong Choices

| Wrong choice | Why it hurts | Better |
| --- | --- | --- |
| AKS for one or two APIs | Cluster operations, upgrades and cost far exceed the benefit | App Service or Container Apps |
| A whole REST API as dozens of HTTP Functions | Cold starts, scattered middleware/auth, awkward OpenAPI and testing | ASP.NET Core on App Service/Container Apps; Functions for events |
| VMs "for control" with nobody patching them | Security risk and ops burden | PaaS unless you truly need the OS |
| Long-running CPU jobs in Consumption Functions | Timeouts, high cost per GB-s | Container Apps jobs, Batch, Premium/Flex plans |
| Scale to zero for a latency-sensitive public API | Users wait for cold starts | `minReplicas >= 1`, Always On, Premium/always-ready |
| Static SPA served from App Service | Pays for compute to serve files, no global edge | Static Web Apps |
| Container Instances as a production web host | No autoscale, revisions or built-in ingress features | Container Apps |
| Choosing per-service compute by fashion, creating five hosting models for one small team | Five sets of tooling, pipelines and runbooks | Standardise on one or two compute services |
| Ignoring data gravity: compute in one region, SQL in another | Latency and egress cost | Co-locate compute and data |

## 10. Practice

1. **Classify workloads.** For each, pick a service and justify: (a) a hospital webhook receiving a few calls an hour, (b) an internal Blazor Server admin app, (c) a nightly 2-hour reconciliation job, (d) a vendor product shipped as a Helm chart, (e) an Angular portal.
   *Solution:* (a) Functions HTTP trigger, (b) App Service (Blazor Server needs WebSockets and affinity; scale to zero would drop circuits), (c) Container Apps job, (d) AKS, (e) Static Web Apps.
2. **Draw the Claims platform.** Sketch the architecture from section 5 for dev and prod, noting where `minReplicas`, Always On and instance counts differ.
3. **Cost comparison.** Using the pricing calculator, estimate the Claims API on (a) App Service P0v3 x2, (b) Container Apps Consumption with `minReplicas: 2`, (c) AKS with two D2 nodes. Note which hidden costs each adds.
   *Hint:* Include Log Analytics and ACR; remember AKS needs ingress and monitoring add-ons.
4. **Migration plan.** Write the steps to move `app-claims-api-dev` from App Service (code) to `ca-claims-api`, including identity, settings, health probes and DNS cutover.
5. **Argue the opposite.** Write three valid reasons to choose AKS for the Claims platform, and the organisational conditions that must be true for them to hold.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Default to the most managed service that meets requirements; move down the stack only for a concrete need.
- App Service for web apps/APIs; Functions for event-driven pieces; Container Apps for containers, microservices, workers and jobs; Static Web Apps for SPAs; AKS for Kubernetes needs; VMs for OS-level control.
- Scale to zero saves money but adds cold starts; keep minimum instances for user-facing APIs.
- Cost model follows traffic shape: per-use for spiky, reserved/dedicated for steady.
- Claims platform: SWA portal → APIM → API on App Service or Container Apps → SQL/Blob/Service Bus → Functions for notifications → Container Apps jobs for reports.
- Portable apps (env config, stdout logs, stateless, managed identity) make migration between compute services cheap.
- Operational effort (people) is often the biggest cost difference.

**Cheat sheet**

```text
Static SPA ............................ Static Web Apps
Web app / REST API .................... App Service (code) | Container Apps (containers)
Event handler / schedule (short) ...... Functions (Flex Consumption)
Queue worker (long-running) ........... Container Apps app with KEDA rule
Batch job (runs to completion) ........ Container Apps jobs | Azure Batch (massive parallel)
Microservices, revisions, scale to 0 .. Container Apps
Kubernetes API, operators, platform ... AKS
Full OS control, legacy ............... Virtual Machines / VM Scale Sets
Quick one-off container ............... Container Instances
Connector-heavy workflow .............. Logic Apps
```

```bash
az webapp up -n app-claims-api-dev --runtime "DOTNETCORE:10.0" --sku B1
az containerapp up -n ca-claims-api --image acrclaimsdev.azurecr.io/claims-api:1.0.0 --ingress external --target-port 8080
az functionapp create -n func-claims-dev --flexconsumption-location centralindia --runtime dotnet-isolated ...
az staticwebapp create -n swa-claims-portal -g rg-claims-dev
az container create -n aci-claims-tool -g rg-claims-dev --image <image> --restart-policy Never
```

**Checklist**

- [ ] Workload type, traffic shape, latency needs and run duration written down
- [ ] Chose the most managed service that meets the requirements
- [ ] Cold start impact considered for scale-to-zero choices
- [ ] Networking/compliance requirements checked against the tier
- [ ] Cost estimated including logs, egress, registry and ops time
- [ ] Team skills and on-call ownership agreed
- [ ] App kept portable (env config, stdout logs, stateless, managed identity)
- [ ] Number of hosting models in the organisation kept small

**Interview questions (short answers)**

1. **How do you choose between IaaS, PaaS and serverless?** By how much control you need versus how much operational work you accept; default to the most managed option that meets requirements.
2. **App Service vs Container Apps for an ASP.NET Core API?** App Service for simple code deployment with slots; Container Apps for containers, multiple services, revisions and scale to zero.
3. **When are Functions a poor fit?** Full APIs needing consistent low latency, long CPU-heavy work, steady high load, WebSockets.
4. **When is AKS justified?** When you need the Kubernetes API, operators, a shared multi-team platform or portability, and have people to run it.
5. **What does scale to zero trade off?** Lower idle cost for cold-start latency on the first request.
6. **Where would you host an Angular SPA?** Static Web Apps (global static hosting, built-in auth, preview environments).
7. **Where would you run a nightly report job?** Container Apps jobs (or a Functions timer if short; Azure Batch if massively parallel).
8. **Container Instances vs Container Apps?** ACI runs individual container groups with no autoscaling or revisions; Container Apps is a full serverless app platform.
9. **How does traffic shape affect cost choice?** Spiky/idle favours per-use billing; steady load favours dedicated or reserved capacity.
10. **How do you keep migration between compute services cheap?** Twelve-factor habits: config from env, stdout logs, stateless instances, health endpoints, managed identity.
11. **What is the typical migration path as needs grow?** App Service (code) → App Service (container) → Container Apps → AKS.
12. **Why not use VMs for everything?** You own patching, security, scaling and availability; PaaS removes most of that.
13. **What is a common mistake with HTTP Functions?** Building an entire REST API from them, causing cold starts and scattered cross-cutting concerns.
14. **Which hidden costs affect compute choices?** Log ingestion, egress, registry, networking (NAT, private endpoints) and operations staff time.
