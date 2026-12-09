# Cost Management & Avoiding Surprise Bills

How Azure charges you, how to estimate and watch costs, where the money goes for the Claims platform, budgets and alerts, cheap choices for dev/test, and the common causes of surprise bills. All prices on this page are illustrative: use the Azure pricing calculator and your own cost analysis for real numbers.

## 1. How Azure Bills

You pay for **resources while they exist** (or while they run, for some), measured by a **meter** per unit: vCPU-hours, GB-months of storage, 10,000 transactions, GB of data out, GB of logs ingested, executions.

| Pricing model | How it works | Good for | Watch out |
| --- | --- | --- | --- |
| **Pay-as-you-go (consumption)** | Per second/hour/unit at list price; stop when you delete | Dev/test, unpredictable workloads, starting out | Most expensive per hour for steady workloads |
| **Reservations (reserved instances)** | Commit to 1 or 3 years of a specific resource type (VMs, SQL vCores, Cosmos DB RU/s, App Service in some tiers...) for a large discount | Steady production baseline | Commitment; limited exchange/refund rules (check current policy) |
| **Savings plan for compute** | Commit to an hourly spend on compute for 1 or 3 years; discount applies across VM sizes, regions and some services (e.g. App Service Premium, Functions Premium, Container Apps; check eligible list) | Steady compute spend that changes shape | Usually a smaller discount than a matching reservation |
| **Spot** | Unused capacity at a deep discount; Azure can evict with short notice | Batch jobs, CI agents, AKS spot node pools for fault-tolerant work | Never for the Claims API's only instances |
| **Azure Hybrid Benefit** | Bring existing Windows Server/SQL Server licences with Software Assurance | Windows VMs, Azure SQL (vCore) | Licensing rules; check eligibility |
| **Dev/Test pricing** | Discounted rates in Dev/Test subscriptions (Visual Studio subscribers, Enterprise Dev/Test offers) | Non-production | Not for production workloads |
| **Free tiers / free grants** | Some services have always-free amounts or free SKUs | Learning, tiny workloads | Amounts change; check docs |

Discount percentages, eligible services and terms change; read the current pricing pages.

**Billing scopes:** costs roll up from resources to resource groups to subscriptions to billing accounts. Invoices are per billing profile (Microsoft Customer Agreement) or enrolment (Enterprise Agreement). As a developer you mostly care about cost at **resource group and tag** level.

**Free vs not free when stopped**

| Resource | Stopped/idle state still costs? |
| --- | --- |
| VM "Stopped (deallocated)" | Compute stops; **disks and public IP still cost** |
| VM "Stopped" from inside the OS | **Compute still billed** (not deallocated) |
| App Service plan | **Billed while the plan exists**, even with zero apps or stopped apps (except Free tier) |
| Functions Consumption / Flex Consumption | Billed per execution and memory-time; idle is close to free (storage account still costs a little) |
| Container Apps (Consumption) | Scale to zero: no vCPU/memory charge when no replicas |
| Azure SQL provisioned | Billed hourly whether used or not |
| Azure SQL serverless | Compute billed per second used; paused = storage only |
| AKS | Nodes (VMs) billed while running; control plane free or paid depending on tier |
| Storage | Capacity + transactions + egress |

## 2. The Pricing Calculator and TCO

The **Azure pricing calculator** lets you add services, pick region, tier, hours and units, and get a monthly estimate you can save and share. Use it before any design review.

Tips:

- Set the **region** and **currency** you will actually use; prices differ.
- Include the "small" meters: storage transactions, Log Analytics ingestion, bandwidth, backups, public IPs.
- Compare pay-as-you-go vs reservation/savings plan columns for production.
- The **Total Cost of Ownership (TCO) calculator** compares on-premises vs Azure for migrations.
- The **Azure Retail Prices API** returns list prices programmatically (useful for scripts).

```bash
# List prices for Azure SQL in Central India via the public retail prices API (no auth needed)
curl -s "https://prices.azure.com/api/retail/prices?\$filter=serviceName%20eq%20'SQL%20Database'%20and%20armRegionName%20eq%20'centralindia'" | head -c 2000
```

## 3. Cost Drivers for the Claims Platform

| Driver | Service | What makes it grow | How to control |
| --- | --- | --- | --- |
| **Compute** | App Service plan, Container Apps, Functions, AKS nodes | Tier (Premium vs Basic), instance count, always-on hours | Right-size, autoscale, scale to zero in dev, reservations/savings plan in prod |
| **Database** | Azure SQL `TechNotesDb` | vCores/DTUs, provisioned vs serverless, storage, backup retention, geo-replicas | Serverless with auto-pause for dev; right tier for prod |
| **Storage capacity** | `stclaimsdocsdev` | Claim documents piling up; GRS doubles copies | Lifecycle rules to Cool/Cold/Archive, delete old versions/snapshots |
| **Storage transactions** | Blob, Queue, Table | Chatty code: listing blobs on every request, polling queues tightly | Cache, batch, back off polling |
| **Egress (data out)** | Bandwidth | Downloads to the internet, cross-region replication, cross-zone in some cases | Keep services in one region, CDN for static content |
| **Log Analytics ingestion** | `log-claims-dev`, `appi-claims-dev` | Debug-level logging, every request body logged, verbose SQL logs, diagnostic settings on everything | Log levels, sampling, daily cap, Basic/Auxiliary log tiers for noisy tables, retention |
| **Messaging** | Service Bus | Premium tier is priced per messaging unit per hour | Standard for dev; Premium only when you need VNet/isolation/large messages |
| **Gateway** | API Management | Developer/Standard/Premium tiers are always-on | Consumption tier for dev (check feature gaps) |
| **Networking** | Private endpoints, NAT gateway, public IPs, VPN, Firewall | Each private endpoint and NAT gateway has an hourly charge plus data | Use only where required; share where possible |
| **Security extras** | Defender for Cloud plans, DDoS Protection | Enabled per resource type, billed per resource/hour | Enable deliberately per subscription |

**Log Analytics is the classic surprise.** A chatty API logging at `Information` with EF Core SQL logging on, plus 100% telemetry sampling, can make monitoring cost more than the API it monitors.

## 4. Illustrative Monthly Estimate: Claims Dev Environment

**Illustrative only.** Numbers are rough, rounded, in USD, and will not match current prices in your region. Build your own estimate in the pricing calculator.

| Resource | Choice | Illustrative monthly cost | Notes |
| --- | --- | --- | --- |
| `ca-claims-api` | Container Apps Consumption, scale to zero | ~$0-10 | Free monthly grant may cover light dev use |
| or `app-claims-api-dev` | App Service Basic B1 Linux | ~$13-15 | Billed even when idle |
| `func-claims-dev` | Functions Flex Consumption / Consumption | ~$0-2 | Free grant covers most dev usage |
| `TechNotesDb` | Azure SQL serverless, 1 vCore max, auto-pause 1 hour (or the free offer if available) | ~$5-40 | Depends on how long it stays resumed |
| `stclaimsdocsdev` | Standard LRS, a few GB | ~$1-2 | Transactions are pennies at dev scale |
| `sb-claims-dev` | Service Bus Standard | ~$10 | Basic is cheaper but has no topics |
| `kv-claims-dev` | Key Vault Standard | <$1 | Per 10,000 operations |
| `appi-claims-dev` + `log-claims-dev` | Workspace-based, small daily cap | ~$0-10 | Free ingestion allowance may cover dev; cap it |
| `swa-claims-portal` | Static Web Apps Free | $0 | Standard plan for custom auth/SLA |
| `apim-claims-dev` | API Management Consumption | ~$0-5 | Developer tier would be ~$50 and always on |
| **Total** | | **roughly $20-80** | **Illustrative.** Same design on Premium SKUs could be 10x more |

The point of the table is the shape, not the numbers: in dev, idle-billed resources (App Service plans, provisioned SQL, APIM Developer, Premium Service Bus) dominate; consumption resources cost almost nothing when idle.

## 5. Budgets and Alerts

A **budget** tracks spend against an amount for a scope (subscription, resource group, management group) and sends **alerts** at thresholds (actual or forecasted). Budgets **do not stop spending**; they notify (and can trigger an action group to run automation).

```bash
# Monthly budget of 50 (in your billing currency) on the dev resource group
az consumption budget create \
  --budget-name budget-claims-dev \
  --resource-group rg-claims-dev \
  --amount 50 \
  --category cost \
  --time-grain monthly \
  --start-date 2026-12-01 \
  --end-date 2027-12-31

az consumption budget list --resource-group rg-claims-dev -o table
```

The CLI's budget commands have limited support for notification settings; the portal (Cost Management > Budgets) or Bicep is easier for alerts. Command groups for Cost Management evolve; check `az consumption budget --help` and current docs.

```bicep
// Budget with alerts at 80% actual and 100% forecast, scoped to the resource group
param startDate string = '2026-12-01'

resource budget 'Microsoft.Consumption/budgets@2023-05-01' = {
  name: 'budget-claims-dev'
  properties: {
    category: 'Cost'
    amount: 50
    timeGrain: 'Monthly'
    timePeriod: { startDate: startDate }
    notifications: {
      actual80: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: [ 'claims-team@contoso.com' ]
      }
      forecast100: {
        enabled: true
        operator: 'GreaterThan'
        threshold: 100
        thresholdType: 'Forecasted'
        contactEmails: [ 'claims-team@contoso.com' ]
      }
    }
  }
}
```

**Other alerting tools**

| Tool | What it catches |
| --- | --- |
| **Budget alerts** | Spend crossing thresholds (actual or forecast) |
| **Cost anomaly alerts** (Cost Management) | Unusual daily spend patterns in a subscription |
| **Azure Advisor cost recommendations** | Idle/underused VMs, right-sizing, reservation suggestions |
| **Log Analytics daily cap** | Stops ingestion after N GB/day (you lose data after the cap) |
| **Spending limit** (free/credit subscriptions) | Disables resources when credit runs out; not available on all subscription types |

```bash
# Cap Log Analytics ingestion in dev at 0.5 GB/day and keep data 30 days
az monitor log-analytics workspace update -g rg-claims-dev -n log-claims-dev \
  --quota 0.5 --retention-time 30

az advisor recommendation list --category Cost -o table
```

## 6. Cost Analysis Views

**Cost Management > Cost analysis** in the portal shows accumulated and forecast costs. Useful views:

| View / grouping | Answers |
| --- | --- |
| Accumulated costs, with forecast | Will we exceed the budget this month? |
| Group by **resource** | Which single resource costs most? |
| Group by **service name** / **meter** | Is it compute, storage, logs, bandwidth? |
| Group by **tag** (`env`, `app`, `costCenter`) | Cost per environment or team |
| Daily costs | When did the spike start (correlate with a deployment)? |
| Amortized vs actual cost | Spread reservation purchases across months vs show them on purchase day |

Data is not real time: usage typically appears with a delay of hours (up to a day or more for some services). Export cost data on a schedule to a storage account for Power BI or custom reports.

```bash
# Month-to-date actual cost for the resource group (requires the costmanagement extension; check docs)
az costmanagement query --type ActualCost --timeframe MonthToDate \
  --scope "/subscriptions/<sub-id>/resourceGroups/rg-claims-dev" \
  --dataset-aggregation '{"totalCost":{"name":"Cost","function":"Sum"}}'
```

## 7. Tags for Cost Allocation

Cost analysis can only group by tags that are on the resources at the time of usage (tags are not applied retroactively to past usage).

- Tag every resource with `env`, `app`, `owner`, `costCenter` in Bicep.
- Use Azure Policy to **require** `costCenter` on resource groups and **inherit** tags from the resource group to resources.
- Some costs have no taggable resource (e.g. some marketplace or support charges); allocate them separately.
- Cost Management **tag inheritance** setting can apply subscription and resource group tags to usage records; check current docs.

```bicep
param tags object = {
  env: 'dev'
  app: 'claims'
  owner: 'claims-team'
  costCenter: 'CC-4521'
}

resource docs 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'stclaimsdocsdev'
  location: resourceGroup().location
  tags: tags
  sku: { name: 'Standard_LRS' }
  kind: 'StorageV2'
}
```

## 8. Cheap Dev/Test Choices

| Service | Cheap choice for dev | Production choice | Notes |
| --- | --- | --- | --- |
| Web API hosting | Container Apps Consumption (scale to zero), App Service Free/Basic | App Service Premium v3 or Container Apps with min replicas | Free tier has no custom domain SSL, quotas |
| Functions | Consumption / Flex Consumption | Flex Consumption or Premium for VNet/no cold start | Check plan availability per region |
| Azure SQL | **Serverless with auto-pause**, or the Azure SQL Database free offer if available | Provisioned General Purpose/Business Critical, or serverless without auto-pause | First query after pause waits while the database resumes |
| Cosmos DB | Free tier (one per subscription) or serverless | Provisioned/autoscale throughput | Free tier amount: check docs |
| VMs | B-series burstable, auto-shutdown, Spot for throwaway | D-series etc. with reservations | B-series accumulates CPU credits |
| AKS | Don't, unless learning AKS; Free tier control plane, 1 small node, stop the cluster | Standard tier, multiple node pools | `az aks stop` stops nodes billing |
| API Management | Consumption tier | Standard v2/Premium | Tier names change (v2 tiers); check docs |
| Service Bus | Standard (Basic if queues only) | Premium for isolation/VNet | |
| Storage | LRS, Hot, lifecycle delete | ZRS/GRS as required | |
| Monitoring | Daily cap, sampling, 30-day retention | Sampling, data collection rules, table plans | |
| Static Web Apps | Free | Standard | |

**Azure SQL serverless with auto-pause**

```bash
az sql db create -g rg-claims-dev -s sql-claims-dev -n TechNotesDb \
  --edition GeneralPurpose --compute-model Serverless --family Gen5 \
  --capacity 1 --min-capacity 0.5 --auto-pause-delay 60 \
  --backup-storage-redundancy Local
# Recent CLI versions also support --use-free-limit for the free offer (check docs and eligibility)
```

**Container Apps scale to zero**

```bash
az containerapp update -g rg-claims-dev -n ca-claims-api --min-replicas 0 --max-replicas 2
```

**Auto-shutdown for VMs** (a jump box or build agent)

```bash
az vm auto-shutdown -g rg-claims-dev -n vm-claims-jump --time 1900   # UTC, daily
az vm deallocate -g rg-claims-dev -n vm-claims-jump                    # deallocate, not just stop
```

**Stop things overnight:** `az webapp stop` does **not** stop App Service plan billing; scale the plan down or delete it. `az aks stop` stops AKS nodes. Automation (Azure Automation runbooks, Logic Apps, or a scheduled GitHub Action) can stop dev resources out of hours.

## 9. Delete Resource Groups After Labs

The most effective cost control for learning: **one resource group per lab, deleted at the end.**

```bash
az group create -n rg-lab-servicebus -l centralindia --tags expiresOn=2026-12-10 owner=rohit
# ... do the lab ...
az group delete -n rg-lab-servicebus --yes --no-wait

# Find groups that should have been deleted
az group list --query "[?tags.expiresOn && tags.expiresOn < '2026-12-09'].name" -o tsv
```

Things that survive or linger after deletion:

- **Key Vault** and **API Management** and some other services are **soft-deleted**; names stay reserved (usually no charge, but purge if you need the name).
- **Diagnostic settings** sending to a workspace in another group, **role assignments** and **budgets** at subscription scope.
- **AKS** creates a second `MC_*` node resource group; deleting the cluster deletes it, deleting only the `MC_` group breaks the cluster.
- **Recovery Services vault** backups may block deletion until backup items are removed.
- `azd down --purge` handles soft-deleted Key Vaults for azd projects.

## 10. Common Surprise-Bill Causes

| Cause | Why it costs | Prevention |
| --- | --- | --- |
| **Forgotten VMs** | Running 24/7; "stopped" inside the OS still billed | Auto-shutdown, deallocate, delete lab groups |
| **Forgotten AKS cluster** | Node VMs, load balancer, public IPs, disks | `az aks stop` or delete; budget alerts |
| **Verbose logging into Log Analytics** | Ingestion per GB; debug logs, request bodies, EF Core SQL logging, diagnostic settings on every resource | Log levels per environment, sampling, daily cap, Basic logs for noisy tables |
| **Premium SKUs in dev** | App Service P3v3, SQL Business Critical, Service Bus Premium, APIM Premium, Redis Premium chosen "to be safe" | Policy for allowed SKUs in non-prod |
| **App Service plan with no apps** | Plan billed regardless | Delete empty plans |
| **NAT gateway / Azure Firewall / VPN gateway** | Hourly charge plus per-GB processing | Only where required; delete with the lab |
| **Egress** | Downloading large files to the internet, cross-region traffic | Same-region design, CDN, compression |
| **Public IPs** | Standard public IPv4 addresses are charged hourly, even unattached | Delete unused IPs |
| **Orphaned disks and snapshots** | Disks remain after VM deletion | Delete with VM (`--os-disk-delete-option Delete`), audit with Advisor |
| **Storage transactions** | A tight polling loop on a Storage Queue or listing blobs per request | Back-off polling, caching |
| **Geo-replication and backups** | GRS/geo-replicas double storage; long backup retention | Choose redundancy per environment |
| **Cosmos DB provisioned RU/s** | Billed per hour whether used or not; per container throughput adds up | Serverless or shared database throughput in dev |
| **Defender for Cloud plans** | Billed per protected resource | Enable deliberately; review per subscription |
| **Leaked credentials** | Attackers mine crypto on your subscription | No secrets in GitHub, MFA, budgets with forecast alerts |

## 11. Practice

1. **Estimate.** Price the Claims dev environment in the pricing calculator for your region (Container Apps, Functions, SQL serverless, Storage, Service Bus Standard, Key Vault, Log Analytics 1 GB/day). Save the estimate link. Then switch App Service P1v3 and SQL provisioned 2 vCores and compare.
2. **Budget.** Create a monthly budget on `rg-claims-dev` with an 80% actual and 100% forecast alert to your email using the Bicep template above.
   *Hint:* deploy with `az deployment group create -g rg-claims-dev -f budget.bicep`.
3. **Cap logs.** Set a 0.5 GB/day cap on `log-claims-dev`, set `Logging:LogLevel:Microsoft.EntityFrameworkCore` to `Warning` in production config, and enable Application Insights sampling. Check the `Usage` table: `Usage | where TimeGenerated > ago(7d) | summarize GB = sum(Quantity) / 1000 by DataType | order by GB desc`.
4. **Find idle resources.** Run `az advisor recommendation list --category Cost`, list public IPs not attached to anything (`az network public-ip list --query "[?ipConfiguration==null].name"`) and unattached disks (`az disk list --query "[?managedBy==null].name"`).
5. **Lab discipline.** Create `rg-lab-<topic>` with an `expiresOn` tag, do a small lab, delete it, and write a query that lists groups past their expiry.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- You pay per meter while resources exist (or run); deleting is the only guaranteed stop.
- Pay-as-you-go for dev; reservations or savings plans for steady production; spot for interruptible work.
- App Service plans, provisioned SQL, APIM Developer/Standard and Premium messaging bill while idle.
- Log Analytics ingestion is the most common hidden cost: control log levels, sampling and caps.
- Budgets alert, they don't stop spend; add forecast alerts and anomaly alerts.
- Tags enable cost allocation only from the time they are applied; enforce with Policy.
- Cheap dev: serverless SQL with auto-pause, Consumption plans, Container Apps scale to zero, free tiers, B-series VMs.
- One resource group per lab, deleted at the end; watch for soft-deleted resources.
- All prices are illustrative; use the pricing calculator and Cost analysis.

**Cheat sheet**

```bash
az consumption budget create --budget-name budget-claims-dev -g rg-claims-dev --amount 50 \
  --category cost --time-grain monthly --start-date 2026-12-01 --end-date 2027-12-31
az monitor log-analytics workspace update -g rg-claims-dev -n log-claims-dev --quota 0.5 --retention-time 30
az sql db create -g rg-claims-dev -s sql-claims-dev -n TechNotesDb --edition GeneralPurpose \
  --compute-model Serverless --family Gen5 --capacity 1 --auto-pause-delay 60
az containerapp update -g rg-claims-dev -n ca-claims-api --min-replicas 0
az vm auto-shutdown -g rg-claims-dev -n vm-claims-jump --time 1900
az vm deallocate -g rg-claims-dev -n vm-claims-jump
az aks stop -g rg-claims-dev -n aks-claims-dev
az advisor recommendation list --category Cost -o table
az disk list --query "[?managedBy==null].name" -o tsv
az group delete -n rg-claims-dev --yes --no-wait
```

**Checklist**

- [ ] Explain pay-as-you-go, reservations, savings plans and spot
- [ ] Know which resources bill while idle
- [ ] Build an estimate in the pricing calculator for the Claims dev environment
- [ ] Create a budget with actual and forecast alerts
- [ ] Use Cost analysis grouped by resource, service and tag
- [ ] Tag all resources for cost allocation and enforce with Policy
- [ ] Cap and tune Log Analytics ingestion in dev
- [ ] Use serverless SQL, Consumption plans and scale to zero in dev
- [ ] Delete lab resource groups and check for leftovers

**Interview questions (short answers)**

1. **How does Azure bill?** Per meter (time, capacity, transactions, data, ingestion) for each resource, rolled up by resource group, subscription and billing account.
2. **Reservation vs savings plan?** A reservation commits to a specific resource type/size/region for a bigger discount; a savings plan commits to hourly compute spend that flexibly applies across eligible services.
3. **When would you use spot VMs?** For interruptible work like batch jobs, CI agents or fault-tolerant AKS node pools; never for the only instance of a critical API.
4. **Does a stopped App Service app stop billing?** No; the App Service plan bills while it exists. Scale down or delete the plan.
5. **Does stopping a VM stop billing?** Only if it is deallocated; disks and public IPs still bill.
6. **Do budgets stop spending?** No, they send alerts (and can trigger action groups); they don't cap usage.
7. **What is often the hidden cost in observability?** Log Analytics/Application Insights ingestion from verbose logs and 100% telemetry.
8. **How do you reduce Log Analytics cost?** Lower log levels, sampling, daily cap, filter with data collection rules, cheaper table plans, shorter retention.
9. **How do you allocate cost to teams?** Consistent tags (`costCenter`, `app`, `env`) enforced by Policy, then group Cost analysis by tag; or separate subscriptions.
10. **Cheapest way to run the Claims API in dev?** Container Apps with scale to zero or App Service Free/Basic, SQL serverless with auto-pause, Functions Consumption.
11. **What is Azure SQL serverless auto-pause?** The database pauses after an idle period so only storage is billed; it resumes on the next connection with a delay.
12. **Name three surprise-bill causes.** Forgotten VMs/AKS clusters, verbose logging, premium SKUs in dev (also NAT/egress and unattached public IPs).
13. **What does `az group delete` not clean up?** Soft-deleted Key Vault/APIM names, subscription-level budgets and role assignments, diagnostic settings sending elsewhere.
14. **Actual vs amortized cost?** Actual shows reservation purchases when paid; amortized spreads them across the term for fair per-month comparison.
