# Reliability, Scaling & Disaster Recovery

Keep the Claims platform available when instances, zones or whole regions fail: SLA composition, availability zones and regions, RTO/RPO, zone-redundant options per service, autoscaling, health probes and graceful shutdown, retries, backups, multi-region patterns, DR drills, Chaos Studio and a DR plan for the Claims platform.

## 1. Reliability Concepts

The System Design page "Observability & Reliability" covers the theory; here is the Azure vocabulary.

| Term | Meaning | Claims example |
| --- | --- | --- |
| **SLA** | Microsoft's financially backed uptime commitment for a service and configuration | App Service, Azure SQL each publish their own |
| **SLO** | *Your* target | "Claims API 99.9% successful requests per month" |
| **Availability zone (AZ)** | Physically separate datacenter(s) within a region, own power/cooling/network | Zones 1, 2, 3 in a region that supports them |
| **Zone-redundant** | Service spreads replicas across zones automatically | ZRS storage, zone-redundant SQL |
| **Zonal** | Resource pinned to one zone you choose | A VM in zone 2 |
| **Region pair / paired region** | Microsoft-defined partner region used by some services (GRS) | Central India pairs with South India |
| **RTO** (Recovery Time Objective) | Max acceptable downtime after a disaster | 1 hour |
| **RPO** (Recovery Point Objective) | Max acceptable data loss, measured in time | 5 minutes |

Not every region has availability zones, and region pairs and zone support change; check the Azure regions list for your region (Central India is used here; any region works).

**SLA composition.** If a request needs several services in series, multiply their availabilities.

```text
App Service        99.95%
Azure SQL          99.99%
Service Bus        99.9%   (illustrative; check each SLA page and tier)

Composite = 0.9995 x 0.9999 x 0.999 ≈ 0.9984  → about 99.84%
          ≈ 70 minutes of allowed downtime per month (vs 22 minutes for 99.95% alone)
```

Every dependency in the critical path *lowers* the composite. Ways to raise it:

- **Redundancy in parallel**: two regions at 99.95% each, with automatic failover, give roughly `1 - (0.0005 x 0.0005)` if failures are independent (failover itself is never perfect).
- **Take dependencies off the critical path**: the Claims API writes `ClaimApproved` to Service Bus; if Service Bus is briefly down, store the event in an outbox table and send later (see "Azure Service Bus"). The user request still succeeds.
- **Degrade gracefully**: if Redis is down, read from SQL (slower but working).

## 2. Zone-Redundant Options per Service

SKU names, minimum instance counts and region support change. Treat this table as a map and check current Microsoft Learn "Reliability in <service>" pages.

| Service | Zone redundancy | Notes |
| --- | --- | --- |
| **App Service** | Premium v3 (and newer) plans with zone redundancy enabled | Needs a minimum instance count (historically 3, newer guidance allows fewer); instances spread across zones |
| **Container Apps** | Zone-redundant environment | Historically required a custom VNet at environment creation; set `minReplicas` ≥ 2 (better 3) |
| **Azure Functions** | Flex Consumption / Premium / Dedicated with zone redundancy | Plan-dependent |
| **Azure SQL Database** | Zone-redundant configuration in General Purpose, Business Critical, Hyperscale (with conditions) | Business Critical has replicas built in; zone redundancy may add cost |
| **Azure Storage** | **ZRS** (3 zones), **GZRS** (ZRS + async copy to paired region), **RA-GZRS** (readable secondary) | LRS = 3 copies in one datacenter |
| **Service Bus** | Premium tier supports availability zones; newer guidance extends zone support further | Geo-replication (Premium) replicates data and metadata; older Geo-DR replicates metadata only |
| **Key Vault** | Zone-redundant in supported regions by default | Read access continues during regional failover to the paired region for many cases |
| **Azure Cache for Redis / Managed Redis** | Zone redundancy on higher tiers | Check tier |
| **Application Gateway / Front Door** | App Gateway v2 zone-redundant; Front Door is global | |
| **Cosmos DB** | Zone redundancy per region; multi-region writes | |

**Storage redundancy at a glance**

| Option | Copies | Survives | Use for |
| --- | --- | --- | --- |
| LRS | 3 in one datacenter | Disk/server failure | Dev, easily recreated data |
| ZRS | 3 across zones | Zone outage | Production in one region |
| GRS / RA-GRS | LRS + 3 in paired region | Region outage (after failover) | DR for blobs |
| GZRS / RA-GZRS | ZRS + 3 in paired region | Zone and region outage | Claim documents in production |

Geo-replication to the secondary is **asynchronous**, so RPO is not zero (Microsoft documents a typical target, often under 15 minutes; check current docs). `RA-` variants let you read from the secondary endpoint (`stclaimsdocsprod-secondary.blob.core.windows.net`) without failing over.

```bash
az storage account update -n stclaimsdocsprod -g rg-claims-prod --sku Standard_RAGZRS
az storage account show -n stclaimsdocsprod --query "{sku:sku.name, lastSync:geoReplicationStats.lastSyncTime}" --expand geoReplicationStats
```

## 3. Autoscaling Strategies

Scale **out** (more instances) for stateless web apps; scale **up** (bigger instances) only when one request needs more CPU/memory.

| Strategy | Trigger | Azure feature | Claims example |
| --- | --- | --- | --- |
| **Metrics-based** | CPU, memory, HTTP queue length, requests | App Service autoscale (Azure Monitor), automatic scaling | CPU > 70% for 10 min: +1 instance |
| **Schedule-based** | Time of day/week | Autoscale profiles | Office hours 09:00–19:00 IST: min 3 instances |
| **Event-driven (KEDA)** | Queue length, HTTP concurrency, custom | Container Apps scale rules, Functions | `claim-approved` backlog: 1 replica per 20 messages |
| **Predictive** | Learned patterns | Predictive autoscale (VM scale sets) | Rare for app developers |

**App Service autoscale (CLI)**

```bash
az monitor autoscale create -g rg-claims-prod --resource plan-claims-prod \
  --resource-type Microsoft.Web/serverfarms --name as-claims-api \
  --min-count 3 --max-count 10 --count 3

az monitor autoscale rule create -g rg-claims-prod --autoscale-name as-claims-api \
  --condition "CpuPercentage > 70 avg 10m" --scale out 1
az monitor autoscale rule create -g rg-claims-prod --autoscale-name as-claims-api \
  --condition "CpuPercentage < 30 avg 15m" --scale in 1
```

Always pair a scale-out rule with a scale-in rule, and leave a gap between thresholds to avoid flapping. App Service also has **automatic scaling** (platform-managed, HTTP-based) on Premium plans; check availability.

**Container Apps with KEDA rules (Bicep excerpt)**

```bicep
scale: {
  minReplicas: 2
  maxReplicas: 20
  rules: [
    { name: 'http', http: { metadata: { concurrentRequests: '50' } } }
  ]
}

// Notifier worker: scale on Service Bus queue length using managed identity
scale: {
  minReplicas: 0
  maxReplicas: 10
  rules: [
    {
      name: 'claim-approved-backlog'
      custom: {
        type: 'azure-servicebus'
        metadata: { namespace: 'sb-claims-prod', queueName: 'claim-approved', messageCount: '20' }
        identity: apiIdentity.id            // managed identity for the scaler (check support in your API version)
      }
    }
  ]
}
```

**Scaling pitfalls**

- Scaling out the API multiplies **database connections**: 20 replicas x 100 pooled connections can exceed Azure SQL limits. Size `Max Pool Size` and the database tier together.
- Scale-to-zero gives cold starts; production APIs usually keep `minReplicas` ≥ 2.
- Sticky sessions (ARR affinity) defeat load distribution; keep the API stateless and turn affinity off.
- Downstream limits: scaling the API does not scale a partner API's rate limit.

## 4. Health Probes and Graceful Shutdown in ASP.NET Core

**Health endpoints**

```csharp
builder.Services.AddHealthChecks()
    .AddCheck("self", () => HealthCheckResult.Healthy(), tags: ["live"])
    .AddDbContextCheck<ClaimsDbContext>("sql", tags: ["ready"])
    .AddAzureBlobStorage(tags: ["ready"]);          // AspNetCore.HealthChecks.* community package; API varies by version

var app = builder.Build();

// Liveness: is the process OK? Never include dependencies (a DB outage would restart every instance)
app.MapHealthChecks("/health/live", new() { Predicate = r => r.Tags.Contains("live") });

// Readiness: can this instance serve traffic now?
app.MapHealthChecks("/health/ready", new() { Predicate = r => r.Tags.Contains("ready") });
```

| Platform | Configure |
| --- | --- |
| App Service | Health check path `/health/ready`; unhealthy instances removed from the load balancer and replaced after a period |
| Container Apps | Liveness, readiness and startup probes on port 8080 |
| Front Door / App Gateway | Origin health probe path, e.g. `/health/ready` |

```bash
az webapp config set -n app-claims-api-prod -g rg-claims-prod --generic-configurations '{"healthCheckPath": "/health/ready"}'
```

**Graceful shutdown.** During scale-in, deployments and swaps the platform sends `SIGTERM`, waits a grace period, then kills the process.

```csharp
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(25));

public sealed class ClaimApprovedProcessor(ServiceBusClient client, ILogger<ClaimApprovedProcessor> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var processor = client.CreateProcessor("claim-approved", new ServiceBusProcessorOptions { AutoCompleteMessages = false });
        processor.ProcessMessageAsync += async args =>
        {
            // pass the token through: if shutdown starts, stop work and let the lock expire for redelivery
            await NotifyAsync(args.Message, args.CancellationToken);
            await args.CompleteMessageAsync(args.Message, args.CancellationToken);
        };
        processor.ProcessErrorAsync += e => { log.LogError(e.Exception, "Service Bus error"); return Task.CompletedTask; };

        await processor.StartProcessingAsync(stoppingToken);
        try { await Task.Delay(Timeout.Infinite, stoppingToken); }
        catch (OperationCanceledException) { }
        await processor.StopProcessingAsync();         // finish in-flight messages
        await processor.DisposeAsync();
    }

    private static Task NotifyAsync(ServiceBusReceivedMessage m, CancellationToken ct) => Task.CompletedTask;
}
```

Keep `ShutdownTimeout` shorter than the platform grace period (Container Apps `terminationGracePeriodSeconds`; check defaults). Make message handlers **idempotent**: a message may be delivered again after an abrupt stop.

## 5. Retries and Resilience

Transient faults (throttling, failovers, brief network drops) are normal in the cloud. Every client should retry with **exponential backoff and jitter**, have **timeouts**, and stop hammering a failing dependency (**circuit breaker**).

**HTTP clients: `Microsoft.Extensions.Http.Resilience` (built on Polly v8)**

```csharp
builder.Services.AddHttpClient<PartnerHospitalClient>(c => c.BaseAddress = new Uri("https://partner.example.com"))
    .AddStandardResilienceHandler(o =>
    {
        o.Retry.MaxRetryAttempts = 3;                                   // exponential + jitter by default
        o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(5);
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(20);
        o.CircuitBreaker.SamplingDuration = TimeSpan.FromSeconds(30);
    });

// Hedging (send a second request if the first is slow) for idempotent reads across regions:
// .AddStandardHedgingHandler()
```

Aspire ServiceDefaults adds the standard resilience handler to all `HttpClient`s by default.

**Azure SDK clients have retries built in**; tune them, do not wrap them in another retry layer (retry storms multiply attempts).

```csharp
var credential = new DefaultAzureCredential();

var blobOptions = new BlobClientOptions
{
    Retry =
    {
        Mode = RetryMode.Exponential,
        MaxRetries = 5,
        Delay = TimeSpan.FromSeconds(1),
        MaxDelay = TimeSpan.FromSeconds(30),
        NetworkTimeout = TimeSpan.FromSeconds(60)
    },
    // RA-GZRS: retry reads against the secondary region if the primary is unavailable
    GeoRedundantSecondaryUri = new Uri("https://stclaimsdocsprod-secondary.blob.core.windows.net/")
};
var blobs = new BlobServiceClient(new Uri("https://stclaimsdocsprod.blob.core.windows.net/"), credential, blobOptions);

var sb = new ServiceBusClient("sb-claims-prod.servicebus.windows.net", credential, new ServiceBusClientOptions
{
    RetryOptions = new ServiceBusRetryOptions { Mode = ServiceBusRetryMode.Exponential, MaxRetries = 5, MaxDelay = TimeSpan.FromSeconds(30) }
});
```

**EF Core with Azure SQL**

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs, sql =>
    sql.EnableRetryOnFailure(maxRetryCount: 5, maxRetryDelay: TimeSpan.FromSeconds(10), errorNumbersToAdd: null)));

// With retries enabled, wrap user-initiated transactions in the execution strategy
var strategy = db.Database.CreateExecutionStrategy();
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync();
    // update claim 1002, add history row
    await db.SaveChangesAsync();
    await tx.CommitAsync();
});
```

**Rules**

- Retry only **transient** errors and **idempotent** operations (or make them idempotent with keys).
- One retry layer per call path; the outermost caller sets the total budget.
- Respect `Retry-After` on 429/503 responses (Azure SDKs do).
- Log retries; a rising retry rate is an early warning (alert on it in Application Insights).

## 6. Backups and Data Protection

| Service | Protection | Defaults / range (check docs) | Restore |
| --- | --- | --- | --- |
| **Azure SQL** | Automated backups (full, differential, log) with **point-in-time restore (PITR)** | Retention configurable, typically 1–35 days (7 default) | Restore to a **new** database at any point in retention |
| | **Long-term retention (LTR)** | Weekly/monthly/yearly backups for up to about 10 years | Restore LTR backup to a new database |
| | **Geo-restore** | Uses geo-replicated backups (backup storage redundancy setting) | New database in another region; RPO higher than failover groups |
| **Blob Storage** | **Soft delete** for blobs and containers | Retention days you set (e.g. 14) | Undelete |
| | **Versioning** | Every overwrite keeps a version | Promote an earlier version |
| | **Point-in-time restore** (block blobs) | Requires versioning, change feed, soft delete | Restore containers to a time |
| | **Immutability policies** | Time-based retention / legal hold (WORM) | Compliance for claim documents |
| **Key Vault** | **Soft delete** (always on) + **purge protection** | 7–90 days | Recover deleted vault/secret |
| **Cosmos DB** | Periodic or continuous backup | Continuous: PITR within window | Restore to new account |
| **App config / IaC** | Git (Bicep), App Configuration revision history | n/a | Redeploy |

```bash
# SQL: point-in-time restore to a new database
az sql db restore -g rg-claims-prod -s sql-claims-prod -n TechNotesDb \
  --dest-name TechNotesDb-restored --time "2026-12-08T10:30:00Z"

# SQL: short-term retention and LTR
az sql db str-policy set -g rg-claims-prod -s sql-claims-prod -n TechNotesDb --retention-days 14
az sql db ltr-policy set -g rg-claims-prod -s sql-claims-prod -n TechNotesDb \
  --weekly-retention P4W --monthly-retention P12M --yearly-retention P7Y --week-of-year 1

# Blob soft delete and versioning
az storage account blob-service-properties update -n stclaimsdocsprod -g rg-claims-prod \
  --enable-delete-retention true --delete-retention-days 14 \
  --enable-container-delete-retention true --container-delete-retention-days 14 \
  --enable-versioning true
```

A backup you have never restored is not a backup. Restore `TechNotesDb` to a test database on a schedule and check row counts for Claims and Patients.

**Resource locks** stop accidental deletion of the things you cannot recreate:

```bash
az lock create -n lock-sql -g rg-claims-prod --lock-type CanNotDelete \
  --resource sql-claims-prod --resource-type Microsoft.Sql/servers
```

## 7. Multi-Region Patterns

Zone redundancy handles a datacenter failure. A **region** outage needs a second region.

**Active-passive (warm standby): the common choice**

```mermaid
graph LR
    U["Users"] --> FD["Azure Front Door"]
    FD -->|priority 1| P["Claims API - Central India"]
    FD -.->|priority 2| S["Claims API - South India"]
    P --> L["SQL failover group listener"]
    S --> L
    L --> DB1["SQL primary - Central India"]
    DB1 -.->|async geo-replication| DB2["SQL secondary - South India"]
    P --> ST["Storage RA-GZRS"]
    S --> ST
```

- **Azure Front Door** routes to origins by priority and health probes. When the primary origin fails probes, traffic goes to the secondary automatically.
- **Azure SQL failover group**: geo-replicates databases to a secondary server and exposes listener endpoints that do not change on failover:
  - read-write: `fog-claims.database.windows.net`
  - read-only: `fog-claims.secondary.database.windows.net`
- The app's connection string uses the **listener**, never the server name.
- Storage with RA-GZRS (or object replication to a second account), Key Vault per region (or rely on its built-in regional failover), Service Bus geo-replication (Premium) or one namespace per region.
- The secondary region runs a minimal number of instances (warm) or is deployed on demand from Bicep (cold, longer RTO, cheaper).

```bash
az sql failover-group create -n fog-claims -g rg-claims-prod -s sql-claims-prod \
  --partner-server sql-claims-prod-sin --partner-resource-group rg-claims-prod-sin \
  --add-db TechNotesDb --failover-policy Automatic --grace-period 1

# Planned failover (drill): no data loss, run against the secondary server
az sql failover-group set-primary -n fog-claims -g rg-claims-prod-sin -s sql-claims-prod-sin
```

```json
// appsettings.Production.json: listener, managed identity, no password
{
  "ConnectionStrings": {
    "ClaimsDb": "Server=tcp:fog-claims.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Managed Identity;Encrypt=True;"
  }
}
```

Automatic failover policies, grace periods and whether Microsoft or you trigger failover have specific semantics; read the current failover group docs before relying on automatic mode.

**Active-active considerations**

| Concern | Why it is hard | Options |
| --- | --- | --- |
| Writes in two regions | Azure SQL has one writable primary | Route all writes to the primary region; or Cosmos DB multi-region writes with conflict resolution |
| Latency to the primary DB | Secondary-region API writes cross regions | Accept it, or partition data by region |
| Messaging | Two namespaces mean duplicate or split processing | Idempotent handlers, per-region queues |
| Caches | Two caches diverge | Short TTLs, cache-aside (see System Design "Caching") |
| Cost | Double compute | Justify with the SLO and RTO |

For most claims-processing systems, **active-passive with a warm secondary** meets the requirement at much lower complexity.

## 8. DR Drills and Runbooks

A DR plan nobody has executed is a guess. A **runbook** is the step-by-step script for a scenario.

**Runbook: Central India region outage (abridged)**

1. **Detect**: Front Door origin health alerts, Application Insights availability tests fail, Azure Service Health notification.
2. **Decide**: incident commander confirms region-level outage (not an app bug) and declares DR.
3. **Database**: if automatic failover has not happened, fail over `fog-claims` to the secondary (forced failover accepts possible data loss within RPO).
4. **Compute**: scale the South India Container App/App Service to production capacity (`az containerapp update --min-replicas 3`).
5. **Traffic**: confirm Front Door routes to the secondary; disable the primary origin if it flaps.
6. **Messaging/storage**: switch the Notifier to the secondary namespace if configured; confirm documents readable from RA-GZRS secondary (or fail over the storage account).
7. **Verify**: smoke tests (`/health/ready`, read claim 1002, create a test claim), check error rates.
8. **Communicate**: status page, stakeholders.
9. **Fail back** when the primary recovers: planned failover (no data loss), reverse traffic.
10. **Review**: blameless post-incident review; update the runbook.

**Drills**: run a planned failover in a test environment each quarter, time each step, and compare actual RTO/RPO with targets.

## 9. Azure Chaos Studio (Briefly)

**Azure Chaos Studio** runs controlled fault-injection experiments against Azure resources: shut down VMs or AKS pods, add network latency, fail over Cosmos DB, deny network access to Key Vault, and more. You define an experiment (targets, faults, duration), give the experiment's identity permissions, and run it while watching dashboards and alerts.

Typical Claims experiments:

- Kill a zone's instances and confirm the API stays healthy (zone redundancy works).
- Add latency to SQL and confirm timeouts and retries behave, and alerts fire.
- Block Service Bus and confirm the outbox keeps accepting claims.

Supported targets and faults change; check current Microsoft Learn docs for the fault library and service status. Start in non-production.

## 10. Well-Architected Framework: Reliability Pillar

The **Azure Well-Architected Framework (WAF)** has five pillars: Reliability, Security, Cost Optimization, Operational Excellence and Performance Efficiency. The Reliability pillar gives design principles, a checklist (identify critical flows, set targets, failure mode analysis, redundancy, scaling, self-healing, testing, monitoring) and service guides. The **Well-Architected Review** assessment and **Azure Advisor** reliability recommendations point out gaps such as single-instance plans or LRS storage in production. Use them as a periodic review, not a one-off.

## 11. DR Plan for the Claims Platform

RTO/RPO values are **illustrative**; the business sets real targets based on impact and cost.

| Component | Tier / config (prod) | Zone failure | Region failure | RTO (illustrative) | RPO (illustrative) |
| --- | --- | --- | --- | --- | --- |
| Claims API (`ca-claims-api`) | Zone-redundant environment, min 3 replicas; warm standby in South India | Automatic | Front Door shifts to secondary | < 5 min zone / < 30 min region | 0 (stateless) |
| Azure SQL `TechNotesDb` | Zone-redundant; failover group to South India | Automatic | Failover group (auto or manual) | < 1 hour | < 5 min (async replication) |
| Claim documents (`claim-documents`) | RA-GZRS, versioning, soft delete 14 days | Automatic | Read from secondary; account failover if needed | Reads: minutes; writes: < 2 hours | < 15 min (async) |
| Service Bus `sb-claims-prod` | Premium with zones; geo-replication or secondary namespace | Automatic | Promote/switch namespace; outbox replays | < 1 hour | Minutes (or replay from outbox) |
| Notifier Function/worker | Deployed to both regions, disabled in secondary | Automatic | Enable in secondary | < 30 min | Messages not yet replicated may be delayed |
| Key Vault `kv-claims-prod` | Soft delete + purge protection; one vault per region | Automatic | Use regional vault / built-in failover (read) | Minutes | Secrets synced by IaC/pipeline |
| App Configuration | Replica in South India | Automatic | Provider fails over to replica | Minutes | Near zero |
| Claims Portal (`swa-claims-portal`) | Static Web Apps (globally distributed content) | n/a | Content served globally; API calls follow Front Door | Minutes | 0 |
| Infrastructure | Bicep in Git, pipeline per region | n/a | Redeploy from pipeline | Hours (cold) | 0 |

## 12. Common Mistakes

| Mistake | Fix |
| --- | --- |
| Single instance in production | At least 2 (3 for zone spread), zone redundancy on |
| Liveness probe checks the database | Liveness = process only; readiness = dependencies |
| Retry loops around Azure SDK calls that already retry | Tune SDK retry options instead |
| Connection string uses server name, not failover group listener | Use the listener |
| Backups never test-restored | Scheduled restore drills |
| LRS storage for claim documents in production | ZRS/GZRS with versioning and soft delete |
| Assuming the secondary region has capacity and quota | Pre-provision warm standby or reserve capacity; check quotas |
| DR plan only in someone's head | Written runbooks, practised drills |

## 13. Practice

1. **Composite SLA.** Calculate the composite SLA for Front Door → App Service → Azure SQL → Service Bus using current published SLAs, then recalculate if Service Bus is taken off the critical path with an outbox.
2. **Probes and shutdown.** Add `/health/live` and `/health/ready` to the Claims API, configure them in Container Apps, and verify that stopping SQL makes the instance not-ready but does not restart it.
3. **Resilience.** Add `AddStandardResilienceHandler` to a partner `HttpClient`, configure `EnableRetryOnFailure` for EF Core, and set `BlobClientOptions.Retry`. Simulate failures with a fake handler that returns 503 twice.
4. **Restore drill.** Restore `TechNotesDb` to a point 10 minutes ago as `TechNotesDb-restored`, compare `SELECT COUNT(*) FROM Claims`, then delete the restored copy.
5. **Failover group.** In a test subscription, create a failover group to a second region, point the API at the listener, run a planned failover, and measure how long the API sees errors.
   *Hint:* `az sql failover-group set-primary` on the secondary server; watch Application Insights failures.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Composite SLA = product of serial dependencies; redundancy and taking dependencies off the critical path raise it.
- RTO = how long you can be down; RPO = how much data you can lose. They drive architecture and cost.
- Use zone-redundant SKUs in production: App Service/Container Apps with ≥ 2–3 instances, zone-redundant SQL, ZRS/GZRS storage, Service Bus Premium.
- Autoscale by metrics, schedule or events (KEDA in Container Apps); watch database connection limits.
- Liveness checks the process; readiness checks dependencies; handle SIGTERM gracefully and make handlers idempotent.
- Retry transient faults with backoff and jitter in exactly one layer; Azure SDKs and EF Core have built-in retries.
- Backups: SQL PITR and LTR, Blob soft delete/versioning/PITR, Key Vault soft delete and purge protection; test restores.
- Multi-region: Front Door + SQL failover group listener + geo-redundant storage; active-passive is usually enough.
- Runbooks, drills and Chaos Studio turn a DR plan into a capability.

**Cheat sheet**

```bash
az storage account update -n stclaimsdocsprod -g rg-claims-prod --sku Standard_RAGZRS
az monitor autoscale create -g rg-claims-prod --resource plan-claims-prod --resource-type Microsoft.Web/serverfarms --name as-claims-api --min-count 3 --max-count 10 --count 3
az monitor autoscale rule create -g rg-claims-prod --autoscale-name as-claims-api --condition "CpuPercentage > 70 avg 10m" --scale out 1
az webapp config set -n app-claims-api-prod -g rg-claims-prod --generic-configurations '{"healthCheckPath": "/health/ready"}'
az sql db restore -g rg-claims-prod -s sql-claims-prod -n TechNotesDb --dest-name TechNotesDb-restored --time "2026-12-08T10:30:00Z"
az sql db ltr-policy set -g rg-claims-prod -s sql-claims-prod -n TechNotesDb --weekly-retention P4W --monthly-retention P12M
az sql failover-group create -n fog-claims -g rg-claims-prod -s sql-claims-prod --partner-server sql-claims-prod-sin --add-db TechNotesDb --failover-policy Automatic
az sql failover-group set-primary -n fog-claims -g rg-claims-prod-sin -s sql-claims-prod-sin
az lock create -n lock-sql -g rg-claims-prod --lock-type CanNotDelete --resource sql-claims-prod --resource-type Microsoft.Sql/servers
```

```csharp
builder.Services.AddHttpClient<PartnerHospitalClient>().AddStandardResilienceHandler();
o.UseSqlServer(cs, sql => sql.EnableRetryOnFailure(5, TimeSpan.FromSeconds(10), null));
new BlobClientOptions { Retry = { Mode = RetryMode.Exponential, MaxRetries = 5 } };
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(25));
app.MapHealthChecks("/health/live", new() { Predicate = r => r.Tags.Contains("live") });
```

**Checklist**

- [ ] SLOs, RTO and RPO agreed with the business for each critical flow
- [ ] Production compute has ≥ 2–3 instances with zone redundancy
- [ ] SQL zone-redundant with failover group; app uses the listener
- [ ] Claim documents on ZRS/GZRS with versioning and soft delete
- [ ] Autoscale rules in and out (or KEDA rules) tested under load
- [ ] Liveness/readiness probes configured; graceful shutdown and idempotent handlers
- [ ] Retries in one layer with backoff, timeouts and circuit breakers
- [ ] Backup restore and region failover drills run on a schedule
- [ ] Runbooks written; alerts and Service Health notifications routed to on-call
- [ ] Resource locks on production data stores

**Interview questions (short answers)**

1. **What is the difference between RTO and RPO?** RTO is the maximum acceptable downtime; RPO is the maximum acceptable data loss measured in time.
2. **How do you compute a composite SLA?** Multiply the availabilities of dependencies in series; parallel redundancy raises it.
3. **What is an availability zone?** A physically separate set of datacenters within a region with independent power, cooling and networking.
4. **LRS vs ZRS vs GZRS?** LRS: 3 copies in one datacenter; ZRS: across 3 zones; GZRS: ZRS plus async copies in the paired region.
5. **How does Container Apps scale on queue length?** With a KEDA scale rule (e.g. `azure-servicebus`) that adds replicas based on message count.
6. **Liveness vs readiness probe?** Liveness restarts a stuck process; readiness removes an instance from traffic until dependencies are ready. Do not put dependencies in liveness.
7. **What happens on graceful shutdown in ASP.NET Core?** SIGTERM triggers the host to stop accepting requests, cancel `stoppingToken` and wait up to `ShutdownTimeout` for in-flight work.
8. **Why not add Polly retries around Azure SDK calls?** The SDKs already retry; stacking retries multiplies attempts and causes retry storms. Tune SDK options.
9. **What does `EnableRetryOnFailure` require for transactions?** Wrapping user transactions in the execution strategy (`CreateExecutionStrategy().ExecuteAsync`).
10. **What is SQL point-in-time restore?** Restoring a database to any moment within the backup retention period as a new database.
11. **What is an Azure SQL failover group?** Geo-replication of databases to another region with stable read-write and read-only listener endpoints and group failover.
12. **Active-passive vs active-active?** Active-passive serves from one region and fails over; active-active serves from both but needs multi-write data handling, idempotency and more cost.
13. **What does Azure Front Door do in DR?** Global entry point that health-probes origins and routes traffic to healthy regions by priority or latency.
14. **What is Azure Chaos Studio?** A service for running controlled fault-injection experiments against Azure resources to validate resilience.
15. **What is the Well-Architected Reliability pillar?** Microsoft's guidance and checklist for designing resilient workloads: targets, redundancy, scaling, self-healing, testing and monitoring.
