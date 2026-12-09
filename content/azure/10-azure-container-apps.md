# Azure Container Apps

Serverless containers: you give Azure a container image and it runs, scales (down to zero) and exposes it, on a managed Kubernetes-based platform you never have to operate. This page covers environments, apps, revisions, pushing the Claims API image to Azure Container Registry, deploying `ca-claims-api`, ingress, KEDA scaling, secrets and managed identity, Dapr, jobs, monitoring, and how Container Apps compares with App Service and AKS.

## 1. What Container Apps Is and When to Use It

Azure Container Apps (ACA) runs containers on infrastructure built on Kubernetes, **KEDA** (event-driven autoscaling), **Envoy** (ingress and traffic splitting) and **Dapr** (optional microservice building blocks). You never see the cluster, nodes or `kubectl`.

**Use it for**

- Containerised ASP.NET Core APIs such as the Claims API.
- Microservices that call each other inside a private environment.
- Background workers that scale on queue length (Service Bus, Storage queues, Kafka).
- Scheduled or on-demand batch jobs (Container Apps **jobs**).
- Apps that should **scale to zero** when idle to save money (dev/test, spiky traffic).

**Avoid or reconsider when** you need direct Kubernetes API access, custom operators/CRDs, privileged containers, or full control of node configuration (use AKS), or you just want to deploy code with no containers (App Service is simpler).

## 2. Key Concepts

```mermaid
graph TD
  ENV["Environment: cae-claims-dev (VNet, Log Analytics)"] --> APP1["Container App: ca-claims-api"]
  ENV --> APP2["Container App: ca-claims-worker"]
  ENV --> JOB["Job: caj-claims-reports"]
  APP1 --> R1["Revision --v1 (20%)"]
  APP1 --> R2["Revision --v2 (80%)"]
  R2 --> REP["Replicas (pods) 0..N"]
```

| Concept | Meaning |
| --- | --- |
| **Environment** | Secure boundary around a group of apps and jobs: shared virtual network, logging destination, Dapr config. Apps in one environment can call each other by name |
| **Container App** | A deployable service: one or more containers (main + sidecars/init containers), ingress, scale rules, secrets, identity |
| **Revision** | Immutable snapshot of an app's *revision-scope* settings (image, env vars, scale rules, resources). Changing those creates a new revision; changing *app-scope* settings (ingress, secrets, registries) does not |
| **Replica** | A running instance of a revision (a pod under the hood) |
| **Job** | Container that runs to completion: manual, scheduled or event-triggered |
| **Workload profile** | Compute type in the environment: **Consumption** (serverless, per-second billing) or **Dedicated** profiles (reserved VM sizes, GPUs) |

**Revision modes**

| Mode | Behaviour | Use for |
| --- | --- | --- |
| **Single** (default) | New revision gets 100% traffic once healthy; old one deactivated | Simple rolling updates |
| **Multiple** | Several revisions active; you set traffic weights or use labels | Blue/green, canary, A/B testing |
| **Labels** | Stable URL per revision (e.g. `ca-claims-api---green.<env-domain>`) | Testing a revision before shifting traffic |

## 3. Building the Claims API Image and Pushing to ACR

Use the multi-stage Dockerfile from "Deployment" in the Web API section (SDK stage builds, `aspnet:10.0` stage runs as non-root on port 8080), or `dotnet publish /t:PublishContainer` without a Dockerfile.

```bash
az group create -n rg-claims-dev -l centralindia          # any region works

# Container registry (name: globally unique, alphanumeric only)
az acr create -n acrclaimsdev -g rg-claims-dev --sku Basic

# Build in the cloud: no local Docker needed. Uses ./Dockerfile
az acr build -r acrclaimsdev -t claims-api:1.0.0 -t claims-api:latest .

# Or build locally and push
az acr login -n acrclaimsdev
docker build -t acrclaimsdev.azurecr.io/claims-api:1.0.0 .
docker push acrclaimsdev.azurecr.io/claims-api:1.0.0

# Or with the .NET SDK container support
dotnet publish src/ClaimsApi -c Release /t:PublishContainer \
  -p:ContainerRegistry=acrclaimsdev.azurecr.io -p:ContainerRepository=claims-api -p:ContainerImageTag=1.0.0
```

- Tag with an immutable version (`1.0.0` or the Git SHA). Deploying `:latest` makes rollbacks and audits unclear and may not trigger a new revision.
- Disable the ACR **admin user**; pull with managed identity (`AcrPull` role).
- ACR tiers (Basic/Standard/Premium) differ in storage, throughput, geo-replication and private endpoints; check docs.

## 4. Deploying `ca-claims-api`

### Quick start: `az containerapp up`

Creates the environment, Log Analytics workspace and app if missing; can even build from source.

```bash
az extension add --name containerapp --upgrade
az provider register --namespace Microsoft.App
az provider register --namespace Microsoft.OperationalInsights

az containerapp up -n ca-claims-api -g rg-claims-dev -l centralindia \
  --image acrclaimsdev.azurecr.io/claims-api:1.0.0 \
  --target-port 8080 --ingress external
# From source instead: az containerapp up -n ca-claims-api --source ./src/ClaimsApi
```

### Explicit: environment, identity, app

```bash
az containerapp env create -n cae-claims-dev -g rg-claims-dev -l centralindia \
  --logs-workspace-id <log-claims-dev workspace GUID> --logs-workspace-key <workspace key>
# (or --logs-destination azure-monitor and configure diagnostic settings)

# User-assigned identity used for ACR pull, Key Vault, SQL, Storage
az identity create -n id-claims-api -g rg-claims-dev
ID_RES=$(az identity show -n id-claims-api -g rg-claims-dev --query id -o tsv)
ID_PRINCIPAL=$(az identity show -n id-claims-api -g rg-claims-dev --query principalId -o tsv)
ID_CLIENT=$(az identity show -n id-claims-api -g rg-claims-dev --query clientId -o tsv)
ACR_ID=$(az acr show -n acrclaimsdev --query id -o tsv)
az role assignment create --assignee "$ID_PRINCIPAL" --role AcrPull --scope "$ACR_ID"

az containerapp create -n ca-claims-api -g rg-claims-dev --environment cae-claims-dev \
  --image acrclaimsdev.azurecr.io/claims-api:1.0.0 \
  --registry-server acrclaimsdev.azurecr.io --registry-identity "$ID_RES" \
  --user-assigned "$ID_RES" \
  --target-port 8080 --ingress external \
  --cpu 0.5 --memory 1.0Gi \
  --min-replicas 1 --max-replicas 5 \
  --env-vars ASPNETCORE_ENVIRONMENT=Development AZURE_CLIENT_ID="$ID_CLIENT" \
             "ConnectionStrings__ClaimsDb=Server=tcp:sql-claims-dev.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True"

az containerapp show -n ca-claims-api -g rg-claims-dev --query properties.configuration.ingress.fqdn -o tsv

# New version = new revision
az containerapp update -n ca-claims-api -g rg-claims-dev --image acrclaimsdev.azurecr.io/claims-api:1.1.0
```

`AZURE_CLIENT_ID` tells `DefaultAzureCredential` which user-assigned identity to use. CPU/memory combinations are fixed pairs on the Consumption profile (e.g. 0.5 vCPU / 1 GiB); check docs.

**Bicep sketch**

```bicep
resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-claims-api'
  location: location
  identity: { type: 'UserAssigned', userAssignedIdentities: { '${uami.id}': {} } }
  properties: {
    environmentId: env.id
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: { external: true, targetPort: 8080, transport: 'auto' }
      registries: [ { server: 'acrclaimsdev.azurecr.io', identity: uami.id } ]
      secrets: [
        { name: 'sms-api-key', keyVaultUrl: 'https://kv-claims-dev.vault.azure.net/secrets/Sms--ApiKey', identity: uami.id }
      ]
    }
    template: {
      containers: [
        {
          name: 'claims-api'
          image: 'acrclaimsdev.azurecr.io/claims-api:${imageTag}'
          resources: { cpu: json('0.5'), memory: '1Gi' }
          env: [
            { name: 'AZURE_CLIENT_ID', value: uami.properties.clientId }
            { name: 'Sms__ApiKey', secretRef: 'sms-api-key' }
          ]
          probes: [
            { type: 'Liveness',  httpGet: { path: '/health/live',  port: 8080 } }
            { type: 'Readiness', httpGet: { path: '/health/ready', port: 8080 } }
          ]
        }
      ]
      scale: {
        minReplicas: 1
        maxReplicas: 5
        rules: [ { name: 'http', http: { metadata: { concurrentRequests: '50' } } } ]
      }
    }
  }
}
```

## 5. Ingress

| Setting | Effect |
| --- | --- |
| `--ingress external` | Public HTTPS endpoint `https://ca-claims-api.<unique>.<region>.azurecontainerapps.io` (or only within the VNet if the environment is internal) |
| `--ingress internal` | Reachable only from apps in the same environment (and its VNet), e.g. `http://ca-claims-worker` |
| No ingress | Background worker with no inbound traffic |
| `--target-port 8080` | Port your container listens on |
| `--transport` | `auto`, `http`, `http2`, `tcp` (gRPC uses http2) |

- TLS is terminated at the ingress; inside, the app gets HTTP on 8080. Use forwarded headers (`ASPNETCORE_FORWARDEDHEADERS_ENABLED=true`) so the app knows the original scheme.
- Custom domains with free managed certificates or your own (from Key Vault).
- IP restrictions, CORS policy and **session affinity** are ingress settings.
- Built-in authentication (Easy Auth) exists here too.
- For a private API behind API Management, use an internal environment or internal ingress and route through `apim-claims-dev` (see "API Management").

**Traffic splitting (canary)**

```bash
az containerapp revision set-mode -n ca-claims-api -g rg-claims-dev --mode multiple
az containerapp update -n ca-claims-api -g rg-claims-dev --image acrclaimsdev.azurecr.io/claims-api:1.2.0 --revision-suffix v12
az containerapp revision list -n ca-claims-api -g rg-claims-dev -o table
az containerapp ingress traffic set -n ca-claims-api -g rg-claims-dev \
  --revision-weight ca-claims-api--v11=90 ca-claims-api--v12=10
# All good: shift to 100% and deactivate the old revision
az containerapp ingress traffic set -n ca-claims-api -g rg-claims-dev --revision-weight ca-claims-api--v12=100
az containerapp revision deactivate -n ca-claims-api -g rg-claims-dev --revision ca-claims-api--v11
```

## 6. Scaling with KEDA

Each revision scales between `minReplicas` and `maxReplicas` using **scale rules**. If any rule says scale out, it scales out.

| Rule type | Scales on | Example |
| --- | --- | --- |
| HTTP | Concurrent requests per replica | `concurrentRequests: 50` |
| TCP | Concurrent connections | – |
| CPU / memory | Utilisation (cannot scale to zero) | 70% CPU |
| Custom (KEDA scaler) | Any KEDA source: Service Bus, Storage queue, Event Hubs, Kafka, Redis, cron... | Service Bus `claim-approved` message count |

```bash
# HTTP: add a replica per ~50 concurrent requests
az containerapp update -n ca-claims-api -g rg-claims-dev \
  --min-replicas 0 --max-replicas 10 \
  --scale-rule-name http-rule --scale-rule-type http --scale-rule-http-concurrency 50

# Worker that processes Service Bus messages, scaling on queue length with managed identity
az containerapp create -n ca-claims-worker -g rg-claims-dev --environment cae-claims-dev \
  --image acrclaimsdev.azurecr.io/claims-worker:1.0.0 \
  --registry-server acrclaimsdev.azurecr.io --registry-identity "$ID_RES" --user-assigned "$ID_RES" \
  --min-replicas 0 --max-replicas 20 \
  --scale-rule-name sb-claim-approved --scale-rule-type azure-servicebus \
  --scale-rule-metadata "namespace=sb-claims-dev" "queueName=claim-approved" "messageCount=20" \
  --scale-rule-identity "$ID_RES"
```

- `messageCount=20` means roughly one replica per 20 waiting messages.
- Identity-based KEDA scale rules are supported in recent API versions/CLI; older examples use a secret with a connection string (`--scale-rule-auth "connection=sb-conn"`). Prefer identity; check the docs.
- The worker itself still needs **Azure Service Bus Data Receiver** for `id-claims-api` (or its own identity).
- A background worker in .NET is a normal `BackgroundService` using `ServiceBusProcessor`, deployed as a container with no ingress.

**Scale to zero**

- Set `minReplicas: 0`. With HTTP rules, the first request after idle waits for a replica to start (cold start, typically a few seconds for .NET; ReadyToRun or AOT helps).
- With zero replicas and Consumption profile, you pay nothing for compute (idle billing applies to replicas at minimum > 0; check pricing).
- For user-facing APIs in production, keep `minReplicas: 1` or `2`; scale to zero suits dev, internal tools and queue workers.

## 7. Secrets and Managed Identity

**Secrets** are app-scope values referenced by env vars. Prefer Key Vault references over literal values.

```bash
# Key Vault reference (identity needs Key Vault Secrets User)
az containerapp secret set -n ca-claims-api -g rg-claims-dev \
  --secrets "sms-api-key=keyvaultref:https://kv-claims-dev.vault.azure.net/secrets/Sms--ApiKey,identityref:$ID_RES"
az containerapp update -n ca-claims-api -g rg-claims-dev --set-env-vars "Sms__ApiKey=secretref:sms-api-key"
```

- Changing a secret does not create a revision; restart the revision (`az containerapp revision restart`) or deploy a new one to pick it up.
- **Managed identity** (system or user-assigned) is used for registry pulls, Key Vault secret references, KEDA scalers and by your code through `DefaultAzureCredential`. Grant roles: SQL contained user, Storage Blob Data Contributor on `stclaimsdocsdev`, Service Bus Data Sender/Receiver, Key Vault Secrets User.
- Do not put connection strings with keys in plain env vars.

## 8. Dapr Integration (Briefly)

**Dapr** is a sidecar runtime offering building blocks over HTTP/gRPC: service invocation, pub/sub, state store, bindings, secrets, and actors. In Container Apps you enable it per app and define **components** at the environment level.

```bash
az containerapp dapr enable -n ca-claims-api -g rg-claims-dev --dapr-app-id claims-api --dapr-app-port 8080
```

```csharp
// dotnet add package Dapr.Client
await daprClient.PublishEventAsync("claims-pubsub", "claim-approved", new ClaimApproved(1003, ...));
var result = await daprClient.InvokeMethodAsync<ClaimDto>(HttpMethod.Get, "claims-api", "api/claims/1003");
```

- Pros: portable abstractions, swap Service Bus for another broker by changing a component.
- Cons: another layer to learn and debug; many .NET teams use the Azure SDKs directly or .NET Aspire integrations instead.
- Use it when you want portability across clouds or its actor model; otherwise optional.

## 9. Container Apps Jobs

Jobs run containers that **exit when done**, with retries and history.

| Trigger | Use | Claims example |
| --- | --- | --- |
| **Manual** | On-demand (CLI, API, pipeline) | Data fix or one-off migration bundle run |
| **Schedule** | Cron | Nightly claims report to Blob Storage |
| **Event** | KEDA scaler; one execution per batch of events | Process uploaded documents from a queue |

```bash
az containerapp job create -n caj-claims-reports -g rg-claims-dev --environment cae-claims-dev \
  --trigger-type Schedule --cron-expression "0 2 * * *" \
  --image acrclaimsdev.azurecr.io/claims-reports:1.0.0 \
  --registry-server acrclaimsdev.azurecr.io --registry-identity "$ID_RES" --mi-user-assigned "$ID_RES" \
  --cpu 1.0 --memory 2.0Gi --replica-timeout 3600 --replica-retry-limit 2 --parallelism 1

az containerapp job start -n caj-claims-reports -g rg-claims-dev          # run now
az containerapp job execution list -n caj-claims-reports -g rg-claims-dev -o table
```

Cron here is the standard **5-field** format (UTC), unlike Functions' 6-field NCRONTAB. A job is a plain .NET console app (`Host.CreateApplicationBuilder`) that does its work and returns an exit code.

## 10. Logs and Monitoring

```bash
az containerapp logs show -n ca-claims-api -g rg-claims-dev --follow             # console logs
az containerapp logs show -n ca-claims-api -g rg-claims-dev --type system        # platform events
az containerapp exec -n ca-claims-api -g rg-claims-dev --command sh              # shell (not in chiseled images)
az containerapp replica list -n ca-claims-api -g rg-claims-dev -o table
```

```kusto
ContainerAppConsoleLogs_CL
| where ContainerAppName_s == "ca-claims-api"
| where Log_s has "Exception"
| project TimeGenerated, RevisionName_s, Log_s
| order by TimeGenerated desc
```

- Table names depend on the logs destination (Log Analytics custom tables vs Azure Monitor diagnostic settings, e.g. `ContainerAppConsoleLogs`); check which your environment uses.
- Add Application Insights via the OpenTelemetry distro (`UseAzureMonitor()`) for requests, dependencies and traces; the environment can also export OpenTelemetry data.
- Metrics: replica count, requests, CPU/memory, restarts; alert on restarts and 5xx.
- Configure **liveness, readiness and startup probes** on 8080 (see "Deployment").

## 11. Networking and Reliability Notes

- Create the environment in your own **VNet** (custom subnet) to reach private endpoints for SQL, Key Vault and Storage; choose **internal** environments for private-only apps.
- Zone redundancy is an environment setting (requires a VNet; check docs).
- Keep `minReplicas >= 2` for production APIs to survive replica restarts.
- Outbound IPs can be fixed with a NAT gateway on workload profile environments.
- See "Networking Basics for Developers" and "Reliability, Scaling & Disaster Recovery".

## 12. Container Apps vs App Service vs AKS

| | App Service | **Container Apps** | AKS |
| --- | --- | --- | --- |
| Deploy | Code or container | Container (or source → image) | Container + Kubernetes manifests |
| Scale to zero | No | Yes | Not by default (KEDA/node autoscaler can reduce) |
| Event-driven scaling | Rule-based autoscale | KEDA built in | KEDA add-on, HPA |
| Revisions/traffic split | Slots (swap) | Revisions with weights | Do it yourself (ingress, service mesh, Argo Rollouts) |
| Microservices, internal service discovery | Limited | Built in per environment, Dapr optional | Full Kubernetes |
| Kubernetes API access | No | No | Yes |
| Ops effort | Lowest | Low | High (upgrades, node pools, add-ons) |
| Billing | Plan instances | Per-second vCPU/memory (Consumption) or dedicated profiles | Nodes (VMs) + control plane tier |
| Best for | Single web apps/APIs | Containerised APIs, workers, jobs | Platform teams, complex or portable Kubernetes workloads |

Rule of thumb for the Claims platform: start on App Service or Container Apps; move to AKS only if a real Kubernetes requirement appears (see "Choosing a Compute Service").

## 13. Cost Notes

- Consumption profile bills per second for vCPU and memory while replicas run (lower "idle" rate when a replica is running but not processing, under conditions; check pricing), plus per-request charges, with a monthly free grant (amounts change).
- Dedicated workload profiles bill per node instance, useful for steady load or larger sizes.
- `minReplicas: 0` in dev saves most of the cost; production APIs at `minReplicas: 2` cost similar to a small App Service plan.
- Log Analytics ingestion can exceed compute cost for chatty apps: set log levels and sampling.
- ACR and Log Analytics are billed separately. Illustrative only; use the pricing calculator.

## 14. Common Mistakes

- Container listens on 80 but `--target-port 8080` (or the reverse): revision never becomes healthy.
- Using `:latest` and wondering why the app did not update.
- Using the ACR admin user or registry passwords instead of managed identity.
- Scale to zero on a latency-sensitive public API.
- CPU/memory scale rules with `minReplicas: 0` (they cannot wake an app from zero).
- Forgetting that secret changes need a restart or new revision.
- Expecting `kubectl` access; if you need it, you want AKS.
- No probes: unhealthy replicas keep receiving traffic.

## 15. Practice

1. **Image to ACR.** Create `acrclaimsdev`, build the Claims API with `az acr build`, and list tags.
   *Hint:* `az acr repository show-tags -n acrclaimsdev --repository claims-api`.
2. **Deploy.** Create `cae-claims-dev` and `ca-claims-api` with a user-assigned identity `id-claims-api` (AcrPull), external ingress on 8080, and call `/api/claims/1007`.
3. **Canary.** Switch to multiple revision mode, deploy 1.1.0 and send 10% of traffic to it; check the revision label URL, then promote to 100%.
4. **Queue worker.** Deploy `ca-claims-worker` scaling on `claim-approved` (`minReplicas 0`), send 100 messages, and watch replicas scale up and back to zero.
   *Solution:* Use an identity-based `azure-servicebus` rule and give the identity Service Bus Data Receiver.
5. **Job.** Create a scheduled job that writes a CSV of pending claims to `stclaimsdocsdev/reports`; start it manually and inspect execution history and logs.

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Container Apps = serverless containers on managed Kubernetes + KEDA + Envoy (+ optional Dapr); no cluster management.
- Environment groups apps/jobs with shared networking and logging; revisions are immutable snapshots of revision-scope settings.
- Single revision mode for simple updates; multiple mode with weights or labels for blue/green and canary.
- Push images to ACR (`az acr build`) and pull with managed identity (`AcrPull`).
- Ingress external/internal, TLS at the edge, target port 8080 for .NET 8+ images.
- KEDA rules scale on HTTP concurrency, queues and more; scale to zero with `minReplicas: 0`.
- Secrets can be Key Vault references; app code uses `DefaultAzureCredential` with `AZURE_CLIENT_ID`.
- Jobs (manual, schedule, event) handle batch work that runs to completion.

**Cheat sheet**

```bash
az acr build -r acrclaimsdev -t claims-api:1.0.0 .
az containerapp env create -n cae-claims-dev -g rg-claims-dev -l centralindia
az containerapp create -n ca-claims-api -g rg-claims-dev --environment cae-claims-dev \
  --image acrclaimsdev.azurecr.io/claims-api:1.0.0 --target-port 8080 --ingress external \
  --registry-server acrclaimsdev.azurecr.io --registry-identity <identity-id> --user-assigned <identity-id>
az containerapp update -n ca-claims-api -g rg-claims-dev --image acrclaimsdev.azurecr.io/claims-api:1.1.0
az containerapp revision set-mode -n ca-claims-api -g rg-claims-dev --mode multiple
az containerapp ingress traffic set -n ca-claims-api -g rg-claims-dev --revision-weight <rev1>=90 <rev2>=10
az containerapp update -n ca-claims-api -g rg-claims-dev --min-replicas 0 --max-replicas 10 \
  --scale-rule-name http --scale-rule-type http --scale-rule-http-concurrency 50
az containerapp logs show -n ca-claims-api -g rg-claims-dev --follow
az containerapp job create -n caj-claims-reports -g rg-claims-dev --environment cae-claims-dev \
  --trigger-type Schedule --cron-expression "0 2 * * *" --image <image>
```

**Checklist**

- [ ] Image tagged with an immutable version and pushed to ACR
- [ ] ACR admin user disabled; pulls use managed identity with AcrPull
- [ ] Target port matches the container (8080) and probes configured
- [ ] Ingress external only where needed; internal for service-to-service
- [ ] Scale rules set; `minReplicas` chosen per environment (0 for dev, 2+ for prod APIs)
- [ ] Secrets as Key Vault references; no keys in env vars
- [ ] Environment in a VNet when private endpoints are used
- [ ] Logs and Application Insights connected; alerts on restarts and 5xx
- [ ] Revision strategy (single vs multiple) decided and documented

**Interview questions (short answers)**

1. **What is Azure Container Apps?** A serverless container platform built on Kubernetes, KEDA, Envoy and Dapr, without cluster management.
2. **What is an environment?** A boundary for apps and jobs sharing a network, logging and Dapr configuration.
3. **What is a revision?** An immutable snapshot of an app's revision-scope configuration; changes to image, env vars or scale create a new one.
4. **Single vs multiple revision mode?** Single keeps one active revision; multiple allows several with traffic weights for canary/blue-green.
5. **How does Container Apps scale?** KEDA-based rules: HTTP concurrency, TCP, CPU/memory, or event sources like Service Bus queue length.
6. **Can it scale to zero?** Yes with `minReplicas: 0` and event/HTTP rules; the first request pays a cold start.
7. **External vs internal ingress?** External is reachable from the internet (or VNet for internal environments); internal only from within the environment.
8. **How do you pull from ACR without passwords?** Assign a managed identity AcrPull and set it as the registry identity.
9. **How do secrets work?** App-level secrets (literal or Key Vault references) exposed to containers via `secretref:` env vars.
10. **What is Dapr used for?** Sidecar building blocks: service invocation, pub/sub, state, bindings and actors.
11. **What are Container Apps jobs?** Containers that run to completion, triggered manually, on a schedule or by events.
12. **Container Apps vs AKS?** Container Apps hides Kubernetes and minimises ops; AKS gives full Kubernetes control at higher operational cost.
13. **Container Apps vs App Service?** App Service: simplest for web apps, no scale to zero; Container Apps: containers, scale to zero, revisions, event scaling, microservices.
14. **Why avoid `:latest` tags?** Deployments become ambiguous, rollbacks are hard and a new revision may not be created.
