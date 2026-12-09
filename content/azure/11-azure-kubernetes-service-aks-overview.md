# Azure Kubernetes Service (AKS) Overview

A developer's overview of AKS, Azure's managed Kubernetes: when you actually need it, the Kubernetes concepts a .NET developer must know, AKS architecture, deploying the Claims API with YAML, ACR and workload identity, scaling, upgrades, monitoring and what it costs to operate compared with Container Apps.

## 1. Do You Actually Need Kubernetes?

Kubernetes is powerful and general, and that generality has a cost: cluster upgrades, node pools, networking, ingress controllers, security policies, observability stacks. Someone has to own all of it.

**You probably need AKS when**

- You need the **Kubernetes API** itself: operators, CRDs, Helm charts from vendors, service meshes, custom admission policies.
- A platform team runs many teams' workloads on shared clusters with consistent tooling (GitOps, policy).
- You need features the PaaS options do not offer: specific node types/GPUs at scale, Windows containers alongside Linux, DaemonSets, custom networking, stateful workloads with special storage.
- **Portability** across clouds/on-premises with the same manifests is a hard requirement.
- Very large scale where per-node pricing and bin-packing beat per-app PaaS pricing.

**You probably do not need AKS when**

- You run one to a few APIs and workers (the Claims platform as described): App Service or Container Apps do the job with far less work.
- Nobody on the team wants to be on call for a cluster.
- The main motivation is "Kubernetes on the CV". Container Apps runs on Kubernetes concepts and teaches most of them.

## 2. Kubernetes Concepts for .NET Developers

| Concept | What it is | .NET analogy / Claims example |
| --- | --- | --- |
| **Pod** | Smallest unit: one or more containers sharing network and storage; disposable | One running instance of the Claims API container |
| **Deployment** | Desired state for stateless pods: image, replicas, rolling update strategy | "Run 3 replicas of `claims-api:1.0.0`" |
| **ReplicaSet** | Created by a Deployment to keep N pods running | Managed for you |
| **Service** | Stable virtual IP/DNS name load-balancing to pods by label (`ClusterIP`, `LoadBalancer`) | `http://claims-api.claims.svc.cluster.local` |
| **Ingress** / **Gateway API** | HTTP routing from outside to services (host/path rules, TLS) via an ingress controller | `api.claims.example.com/api/*` → `claims-api` |
| **ConfigMap** | Non-secret configuration as env vars or files | `ASPNETCORE_ENVIRONMENT`, feature settings |
| **Secret** | Sensitive values (only base64-encoded by default; protect with RBAC/encryption or use Key Vault via CSI driver) | Prefer workload identity instead of secrets |
| **Namespace** | Logical isolation for names, quotas and RBAC | `claims` namespace |
| **ServiceAccount** | Identity of a pod inside Kubernetes; linked to Entra via workload identity | `claims-api` service account |
| **Probes** | Liveness, readiness, startup checks | `/health/live`, `/health/ready` |
| **Requests/limits** | CPU/memory reserved and maximum per container | `250m` CPU, `512Mi` memory |
| **HPA** | Horizontal Pod Autoscaler: scales replicas on metrics | 2–10 replicas at 70% CPU |
| **Job / CronJob** | Run-to-completion and scheduled work | Nightly claims report |
| **DaemonSet / StatefulSet** | One pod per node / pods with stable identity and storage | Log agents / databases (avoid running your DB here) |

Everything is declared in YAML (or Helm/Kustomize) and applied with `kubectl apply`; controllers continuously reconcile actual state to desired state.

## 3. AKS Architecture

```mermaid
graph LR
  DEV["kubectl / CI pipeline"] --> CP["Control plane (managed by Azure): API server, etcd, scheduler"]
  CP --> SYS["System node pool (VMSS)"]
  CP --> USR["User node pool (VMSS)"]
  USR --> PODS["Claims API pods"]
  ACR["Azure Container Registry"] --> USR
  LB["Azure Load Balancer + ingress controller"] --> PODS
```

- **Control plane:** run and patched by Azure. Pricing tiers (Free, Standard with uptime SLA, Premium with long-term support) differ in SLA and features; check current docs.
- **Node pools:** groups of VMs (Virtual Machine Scale Sets) running your pods. A **system pool** hosts critical add-ons (CoreDNS, metrics-server); **user pools** host apps. You pay for these VMs.
- **Networking:** Azure CNI (overlay is the common default now) or kubenet (legacy); pods get IPs, Services get cluster IPs, a `LoadBalancer` Service creates an Azure Load Balancer IP.
- **Identity:** cluster uses a managed identity; users authenticate with Entra ID and Kubernetes RBAC or Azure RBAC for Kubernetes.
- **Add-ons/extensions:** application routing (managed ingress), KEDA, Key Vault Secrets Store CSI driver, Azure Monitor, Azure Policy, workload identity, Dapr, Flux (GitOps).

## 4. Creating a Small Cluster

**Cost warning:** a cluster costs money every hour its nodes run, even with no traffic (two small VMs plus load balancer, public IP, disks and logs). Use the smallest VM sizes your subscription allows for learning, stop or delete the cluster afterwards, and see "Cost Management & Avoiding Surprise Bills".

```bash
az group create -n rg-claims-dev -l centralindia      # any region works

az acr create -n acrclaimsdev -g rg-claims-dev --sku Basic   # if not already created
az acr build -r acrclaimsdev -t claims-api:1.0.0 .

az aks create -n aks-claims-dev -g rg-claims-dev -l centralindia \
  --tier free \
  --node-count 2 --node-vm-size Standard_D2s_v5 \
  --network-plugin azure --network-plugin-mode overlay \
  --enable-managed-identity \
  --enable-oidc-issuer --enable-workload-identity \
  --attach-acr acrclaimsdev \
  --enable-app-routing \
  --generate-ssh-keys
# VM sizes and default flags change; check `az aks create --help` and regional availability

az aks get-credentials -n aks-claims-dev -g rg-claims-dev      # writes ~/.kube/config
kubectl get nodes

# Save money when not in use
az aks stop  -n aks-claims-dev -g rg-claims-dev
az aks start -n aks-claims-dev -g rg-claims-dev
```

`--attach-acr` grants the cluster's kubelet identity **AcrPull** on the registry, so no image pull secrets are needed.

## 5. Deploying the Claims API with YAML

```yaml
# claims-api.yaml
apiVersion: v1
kind: Namespace
metadata:
  name: claims
---
apiVersion: v1
kind: ServiceAccount
metadata:
  name: claims-api
  namespace: claims
  annotations:
    azure.workload.identity/client-id: "<client-id-of-id-claims-api>"
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: claims-api-config
  namespace: claims
data:
  ASPNETCORE_ENVIRONMENT: "Development"
  ASPNETCORE_FORWARDEDHEADERS_ENABLED: "true"
  ConnectionStrings__ClaimsDb: "Server=tcp:sql-claims-dev.database.windows.net;Database=TechNotesDb;Authentication=Active Directory Workload Identity;Encrypt=True"
  Storage__BlobEndpoint: "https://stclaimsdocsdev.blob.core.windows.net/"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: claims-api
  namespace: claims
spec:
  replicas: 2
  selector:
    matchLabels: { app: claims-api }
  strategy:
    type: RollingUpdate
    rollingUpdate: { maxUnavailable: 0, maxSurge: 1 }
  template:
    metadata:
      labels:
        app: claims-api
        azure.workload.identity/use: "true"      # inject federated token env vars
    spec:
      serviceAccountName: claims-api
      securityContext:
        runAsNonRoot: true
      containers:
        - name: claims-api
          image: acrclaimsdev.azurecr.io/claims-api:1.0.0
          ports:
            - containerPort: 8080
          envFrom:
            - configMapRef: { name: claims-api-config }
          resources:
            requests: { cpu: "250m", memory: "256Mi" }
            limits:   { memory: "512Mi" }
          startupProbe:
            httpGet: { path: /health/live, port: 8080 }
            failureThreshold: 30
            periodSeconds: 2
          livenessProbe:
            httpGet: { path: /health/live, port: 8080 }
            periodSeconds: 10
          readinessProbe:
            httpGet: { path: /health/ready, port: 8080 }
            periodSeconds: 5
---
apiVersion: v1
kind: Service
metadata:
  name: claims-api
  namespace: claims
spec:
  type: ClusterIP
  selector: { app: claims-api }
  ports:
    - port: 80
      targetPort: 8080
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: claims-api
  namespace: claims
spec:
  ingressClassName: webapprouting.kubernetes.azure.com   # AKS application routing add-on
  rules:
    - http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: claims-api
                port: { number: 80 }
```

```bash
kubectl apply -f claims-api.yaml
kubectl get pods -n claims -w
kubectl get ingress -n claims                 # ADDRESS = public IP
kubectl logs -n claims deploy/claims-api -f
kubectl describe pod -n claims <pod-name>     # events: image pull errors, probe failures
kubectl rollout status  deploy/claims-api -n claims
kubectl set image deploy/claims-api claims-api=acrclaimsdev.azurecr.io/claims-api:1.1.0 -n claims
kubectl rollout undo deploy/claims-api -n claims
```

Notes:

- The application routing add-on provides a managed NGINX-based ingress. The community ingress-nginx project has been retired/winding down and Kubernetes is moving to the **Gateway API**; check current AKS docs for the recommended ingress option (application routing, Application Gateway for Containers, Istio add-on).
- Add TLS with a certificate from Key Vault (application routing integrates with it) or cert-manager.
- Setting a memory limit but no CPU limit is a common .NET choice (CPU limits cause throttling); .NET respects container memory limits for GC sizing.

## 6. Workload Identity for Azure Access

**Microsoft Entra Workload ID** lets a pod get Entra tokens as a managed identity, using a federated credential tied to its Kubernetes service account. No secrets in the cluster. (It replaces the deprecated pod-managed identity.)

```bash
OIDC_ISSUER=$(az aks show -n aks-claims-dev -g rg-claims-dev --query oidcIssuerProfile.issuerUrl -o tsv)
az identity create -n id-claims-api -g rg-claims-dev
CLIENT_ID=$(az identity show -n id-claims-api -g rg-claims-dev --query clientId -o tsv)

az identity federated-credential create -n fc-aks-claims-api \
  --identity-name id-claims-api -g rg-claims-dev \
  --issuer "$OIDC_ISSUER" \
  --subject system:serviceaccount:claims:claims-api \
  --audiences api://AzureADTokenExchange

# Then grant id-claims-api its roles (Key Vault Secrets User, Storage Blob Data Contributor, SQL user, ...)
```

```csharp
// No code change: DefaultAzureCredential includes WorkloadIdentityCredential,
// which reads AZURE_CLIENT_ID, AZURE_TENANT_ID and AZURE_FEDERATED_TOKEN_FILE injected by the webhook.
builder.Services.AddAzureClients(c =>
{
    c.AddBlobServiceClient(new Uri(builder.Configuration["Storage:BlobEndpoint"]!));
    c.UseCredential(new DefaultAzureCredential());
});
```

The pod needs the label `azure.workload.identity/use: "true"` and the service account annotation with the client ID (both in the YAML above). For SQL, `Authentication=Active Directory Workload Identity` or `Active Directory Default` in the connection string (check your `Microsoft.Data.SqlClient` version).

For Key Vault secrets as files or Kubernetes secrets, use the **Secrets Store CSI driver** add-on with workload identity; or simply load Key Vault into configuration in code (see "Azure Key Vault").

## 7. Scaling

| Layer | Tool | What it scales |
| --- | --- | --- |
| Pods | **HPA** | Replica count on CPU/memory or custom metrics |
| Pods (events) | **KEDA** add-on | Replicas on queue length, cron, Prometheus queries; can scale to zero |
| Nodes | **Cluster autoscaler** | Adds/removes VMs in a node pool when pods cannot be scheduled / nodes are underused |
| Nodes (newer) | **Node auto-provisioning** (Karpenter-based) | Picks VM sizes automatically; check availability |

```yaml
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: claims-api
  namespace: claims
spec:
  scaleTargetRef: { apiVersion: apps/v1, kind: Deployment, name: claims-api }
  minReplicas: 2
  maxReplicas: 10
  metrics:
    - type: Resource
      resource:
        name: cpu
        target: { type: Utilization, averageUtilization: 70 }
```

```bash
az aks update -n aks-claims-dev -g rg-claims-dev --enable-cluster-autoscaler --min-count 2 --max-count 4
az aks update -n aks-claims-dev -g rg-claims-dev --enable-keda
```

HPA percentages are relative to **requests**, so set realistic CPU requests. Pods scale in seconds; nodes take minutes.

## 8. Upgrades and Maintenance

Kubernetes releases new minor versions several times a year and each is supported for a limited window; AKS requires you to keep up.

```bash
az aks get-upgrades -n aks-claims-dev -g rg-claims-dev -o table
az aks upgrade -n aks-claims-dev -g rg-claims-dev --kubernetes-version <version>
az aks update  -n aks-claims-dev -g rg-claims-dev --auto-upgrade-channel patch --node-os-upgrade-channel NodeImage
```

- Upgrades drain and replace nodes one by one; **PodDisruptionBudgets**, 2+ replicas and readiness probes keep the API available.
- Configure a **planned maintenance window**.
- Check deprecated Kubernetes APIs in your manifests before upgrading.
- Long-term support exists on the Premium tier (check docs).

## 9. Monitoring

- **Container Insights** (Azure Monitor): node/pod CPU and memory, container logs to Log Analytics (`log-claims-dev`).
- **Azure Monitor managed service for Prometheus** + **Azure Managed Grafana**: metrics and dashboards using the Prometheus ecosystem.
- **Application Insights** via OpenTelemetry in the app for requests, dependencies and traces (same code as App Service).
- Product names and the recommended combination change; check current Microsoft Learn docs.

```bash
az aks enable-addons -n aks-claims-dev -g rg-claims-dev -a monitoring --workspace-resource-id <log-claims-dev id>
az aks update -n aks-claims-dev -g rg-claims-dev --enable-azure-monitor-metrics
kubectl top pods -n claims
```

```kusto
ContainerLogV2
| where PodNamespace == "claims" and LogMessage has "Exception"
| project TimeGenerated, PodName, LogMessage
| order by TimeGenerated desc
```

Log ingestion from busy clusters is a major cost line: filter namespaces and log levels.

## 10. AKS Automatic and Helm

**AKS Automatic** is a mode in which Azure preconfigures and manages much of the cluster (node provisioning, scaling, upgrades, security defaults, monitoring, ingress) with production-ready defaults, while you still use the Kubernetes API. It narrows the gap with Container Apps. Its feature set, GA status and constraints change; check current docs before choosing it.

```bash
az aks create -n aks-claims-auto -g rg-claims-dev --sku automatic   # check current syntax
```

**Helm** is the Kubernetes package manager: a **chart** is a templated set of manifests with a `values.yaml`.

```bash
helm create claims-api                         # scaffold a chart
helm upgrade --install claims-api ./claims-api -n claims --create-namespace \
  --set image.repository=acrclaimsdev.azurecr.io/claims-api --set image.tag=1.1.0
helm list -n claims
helm rollback claims-api 1 -n claims
```

Use Helm (or Kustomize) to template per-environment differences; use GitOps (Flux or Argo CD) to deploy from Git. .NET Aspire can also generate Kubernetes manifests/Helm charts (check current tooling).

## 11. Security Basics

- Entra ID integration with Kubernetes RBAC or Azure RBAC; disable local accounts.
- Private cluster or authorized IP ranges for the API server.
- Workload identity, not secrets; Key Vault via CSI driver.
- Network policies (Azure, Calico or Cilium) to restrict pod-to-pod traffic.
- Azure Policy / pod security standards: non-root, read-only root filesystem, no privileged containers.
- Microsoft Defender for Containers for image and runtime scanning.

## 12. Operational Cost: AKS vs Container Apps

| Cost area | Container Apps | AKS |
| --- | --- | --- |
| Compute billing | Per-second per replica (Consumption) or dedicated profiles; scale to zero | Per node VM, running 24/7 unless stopped or autoscaled |
| Control plane | Included | Free tier or paid Standard/Premium tier |
| Minimum footprint | Near zero when idle | At least the system pool nodes (typically 2+ VMs for resilience) |
| Upgrades | Managed by Azure | You plan and test regular Kubernetes upgrades |
| Ingress, certificates, autoscalers | Built in | Add-ons you choose, configure and keep updated |
| Monitoring | Built in, simpler | You assemble Container Insights/Prometheus/Grafana |
| People | App developers | App developers plus platform/ops skills (often a dedicated team) |
| Break-even | Small to medium workloads, few services | Many services, high steady utilisation, Kubernetes-specific needs |

The biggest AKS cost is usually **people time**, not VMs. For the Claims platform, AKS is justified only if the organisation already runs a platform team and shared clusters.

## 13. Common Mistakes

- Choosing AKS for one API because "everyone uses Kubernetes".
- No resource requests: scheduling and HPA behave badly; noisy neighbours.
- No readiness probe or PodDisruptionBudget: downtime during deployments and upgrades.
- Storing connection strings with keys in Kubernetes Secrets instead of workload identity.
- Leaving dev clusters running all month.
- Falling several Kubernetes versions behind and facing a forced, risky upgrade.
- Running the database inside the cluster instead of Azure SQL/Cosmos DB.
- Using `:latest` image tags with `imagePullPolicy: IfNotPresent` and getting stale code.

## 14. Practice

1. **Cluster.** Create `aks-claims-dev` with 2 small nodes, OIDC issuer, workload identity, app routing and attached ACR. Run `kubectl get nodes`. Stop it when done.
2. **Deploy.** Apply the Claims API manifest (namespace, deployment, service, ingress), call `/api/claims/1002` through the ingress IP, and view logs.
   *Hint:* If pods are `ImagePullBackOff`, check `--attach-acr` and the image name; if not Ready, check the readiness probe.
3. **Workload identity.** Create `id-claims-api`, a federated credential for `system:serviceaccount:claims:claims-api`, grant Storage Blob Data Contributor on `stclaimsdocsdev`, and upload a document from the API.
4. **Scale.** Add the HPA, generate load, and watch `kubectl get hpa -n claims -w`; enable the cluster autoscaler and observe pending pods triggering a new node.
5. **Rollout.** Deploy 1.1.0 with `kubectl set image`, watch the rolling update, then `kubectl rollout undo`.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- AKS = managed control plane + your node pools; you still own upgrades, add-ons and cluster operations.
- Choose AKS for real Kubernetes requirements; otherwise App Service or Container Apps.
- Core objects: Pod, Deployment, Service, Ingress/Gateway, ConfigMap, Secret, Namespace, ServiceAccount.
- `--attach-acr` gives nodes AcrPull; **workload identity** gives pods Entra tokens without secrets.
- Scale pods with HPA/KEDA and nodes with the cluster autoscaler; set resource requests.
- Keep up with Kubernetes upgrades using PDBs, 2+ replicas and maintenance windows.
- Monitoring: Container Insights, managed Prometheus/Grafana, Application Insights.
- The real cost of AKS is operational effort.

**Cheat sheet**

```bash
az aks create -n aks-claims-dev -g rg-claims-dev --node-count 2 --attach-acr acrclaimsdev \
  --enable-oidc-issuer --enable-workload-identity --enable-app-routing --generate-ssh-keys
az aks get-credentials -n aks-claims-dev -g rg-claims-dev
az aks stop / start -n aks-claims-dev -g rg-claims-dev
az aks update -n aks-claims-dev -g rg-claims-dev --enable-cluster-autoscaler --min-count 2 --max-count 4
az aks get-upgrades -n aks-claims-dev -g rg-claims-dev
kubectl apply -f claims-api.yaml
kubectl get pods,svc,ingress -n claims
kubectl logs -n claims deploy/claims-api -f
kubectl describe pod <pod> -n claims
kubectl rollout status|undo deploy/claims-api -n claims
helm upgrade --install claims-api ./chart -n claims --set image.tag=1.1.0
```

**Checklist**

- [ ] A written reason why Container Apps/App Service is not enough
- [ ] Cluster with managed identity, OIDC issuer and workload identity
- [ ] ACR attached; immutable image tags
- [ ] Requests, probes, 2+ replicas and PodDisruptionBudgets for the API
- [ ] HPA and cluster autoscaler configured
- [ ] Entra ID auth, local accounts disabled, API server access restricted
- [ ] Monitoring and log filtering configured
- [ ] Upgrade channel and maintenance window set
- [ ] Dev clusters stopped or deleted when idle

**Interview questions (short answers)**

1. **What does AKS manage for you?** The Kubernetes control plane (API server, etcd, scheduler) and integrations; you manage node pools, workloads and upgrades.
2. **Pod vs Deployment?** A pod is a running instance; a deployment declares desired replicas and handles rolling updates.
3. **What is a Service?** A stable DNS name/IP load-balancing to pods selected by labels.
4. **What does an Ingress need to work?** An ingress controller (e.g. the application routing add-on) plus rules mapping hosts/paths to services.
5. **ConfigMap vs Secret?** ConfigMap for non-sensitive config; Secret for sensitive values (base64, needs encryption/RBAC; prefer Key Vault).
6. **What is workload identity?** Federating a Kubernetes service account with an Entra managed identity so pods get tokens without secrets.
7. **How do AKS nodes pull from ACR?** `--attach-acr` grants the kubelet identity AcrPull.
8. **HPA vs cluster autoscaler?** HPA changes pod replicas; cluster autoscaler changes node count.
9. **Where does KEDA fit?** Event-driven pod scaling (queues, cron), including scale to zero.
10. **System vs user node pool?** System pools run critical cluster components; user pools run applications.
11. **How do you avoid downtime during upgrades?** Multiple replicas, readiness probes, PodDisruptionBudgets, surge settings and maintenance windows.
12. **What is Helm?** A package manager for Kubernetes using templated charts and values files.
13. **What is AKS Automatic?** A mode where Azure configures and operates more of the cluster with opinionated defaults.
14. **When would you pick Container Apps over AKS?** When you do not need the Kubernetes API and want scale to zero and minimal operations.
15. **Why set resource requests?** The scheduler places pods by requests and HPA utilisation is measured against them.
