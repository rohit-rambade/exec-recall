# Azure SQL Database

Azure SQL Database is the managed SQL Server engine in Azure, and it is the default relational store for .NET apps. This page covers the deployment options and purchasing models, how to create `sql-claims-dev` and `TechNotesDb`, passwordless access from EF Core with managed identity, running migrations from CI, resiliency, backups, geo-replication, performance tools, security and cost.

## 1. What It Is and When to Use It

Azure SQL Database is a **PaaS** relational database. It runs the latest stable SQL Server engine. Microsoft handles patching, backups, high availability and OS upgrades. You keep T-SQL, EF Core, Dapper, SSMS and Azure Data Studio / VS Code tooling.

Use it when:

- Your data is relational (claims belong to policies, policies to patients) and you need joins, constraints and transactions.
- You already use SQL Server or EF Core and want zero server administration.
- You want built-in HA (99.99% SLA class), point-in-time restore and geo-replication without running them yourself.

Consider something else when the data is schema-less and needs global multi-region writes (see "Azure Cosmos DB"), or when you need full SQL Server instance features (SQL Agent, cross-database queries, CLR), in which case Managed Instance fits better.

### Deployment options

| Option | What you get | Good for | Not good for |
| --- | --- | --- | --- |
| **Single database** | One database with its own compute and storage, inside a logical server | Most new apps, one DB per service | Many tiny DBs with spiky load (cost) |
| **Elastic pool** | Many databases sharing a pool of compute | SaaS with one DB per tenant, uneven usage | One large busy DB |
| **SQL Managed Instance** | Almost full SQL Server instance (SQL Agent, cross-DB queries, Service Broker, CLR), VNet-injected | Lift-and-shift of existing SQL Server estates | Small greenfield apps (higher entry cost, slower provisioning) |
| **SQL Server on Azure VM** | Full SQL Server on an IaaS VM; you manage OS and SQL | Features or versions PaaS cannot provide, OS access | Teams that do not want to patch and back up servers |

The **logical server** (`sql-claims-dev.database.windows.net`) is not a VM. It is a management boundary that holds databases, firewall rules, the Entra admin and auditing settings.

```mermaid
graph LR
  API["app-claims-api-dev (App Service)"] -->|"Entra token"| SRV["sql-claims-dev (logical server)"]
  SRV --> DB["TechNotesDb"]
  SRV --> DB2["other databases"]
  DB -.->|"geo-replica"| SEC["sql-claims-dr (secondary region)"]
```

## 2. Purchasing Models and Service Tiers

There are two purchasing models. Names, limits and prices change; check current Microsoft Learn docs and the Azure pricing calculator before you choose.

| Model | You choose | Notes |
| --- | --- | --- |
| **DTU** | A bundle (Basic, Standard S0–S12, Premium P1–P15) | Simple; CPU, IO and memory are blended into "Database Transaction Units". Fine for small and dev databases |
| **vCore** | vCores, hardware generation, storage separately | Transparent, maps to on-premises sizing, supports Azure Hybrid Benefit and reserved capacity, and offers serverless and Hyperscale |

**vCore service tiers**

| Tier | Storage architecture | Use for |
| --- | --- | --- |
| **General Purpose** | Compute separate from remote premium storage | Most business workloads; balanced price |
| **Business Critical** | Local SSD, Always On availability group with replicas, one free readable secondary | Low latency, high IO, fast failover, read scale-out |
| **Hyperscale** | Distributed page servers, log service, very large DBs (up to around 100+ TB, check limits) | Large or fast-growing DBs, fast backups/restores, named replicas |

**Serverless (General Purpose and, more recently, Hyperscale; check availability)**

- Compute scales automatically between a min and max vCore setting; you pay per vCore-second used.
- **Auto-pause** (General Purpose serverless) stops compute after an idle delay; you pay only for storage while paused. The first connection after a pause gets an error or delay while the database resumes, so your retry policy matters.
- Great for dev/test databases like `TechNotesDb` in `rg-claims-dev`. Avoid auto-pause for production APIs that need predictable latency.

Azure has also offered a free-offer serverless database per subscription with a monthly vCore-seconds allowance; the amounts and terms change, so check current docs.

## 3. Create the Server and Database

### Azure CLI

```bash
RG=rg-claims-dev
LOC=centralindia        # any region works
SERVER=sql-claims-dev
DB=TechNotesDb

az group create -n $RG -l $LOC

# Entra-only server: no SQL admin password at all
ADMIN_ID=$(az ad signed-in-user show --query id -o tsv)
ADMIN_UPN=$(az ad signed-in-user show --query userPrincipalName -o tsv)

az sql server create -n $SERVER -g $RG -l $LOC \
  --enable-ad-only-auth \
  --external-admin-principal-type User \
  --external-admin-name "$ADMIN_UPN" \
  --external-admin-sid "$ADMIN_ID"

# Serverless General Purpose with auto-pause after 60 minutes (dev)
az sql db create -n $DB -s $SERVER -g $RG \
  --edition GeneralPurpose --compute-model Serverless \
  --family Gen5 --min-capacity 0.5 --capacity 2 \
  --auto-pause-delay 60 \
  --backup-storage-redundancy Local

# Allow your own IP for SSMS / migrations from your laptop (dev only)
MYIP=$(curl -s https://api.ipify.org)
az sql server firewall-rule create -g $RG -s $SERVER -n dev-laptop \
  --start-ip-address $MYIP --end-ip-address $MYIP
```

In production, use an Entra **group** (for example `grp-claims-sql-admins`) as the server admin, not a single person.

### Bicep

```bicep
param location string = resourceGroup().location
param sqlAdminGroupName string
param sqlAdminGroupObjectId string

resource sqlServer 'Microsoft.Sql/servers@2023-08-01-preview' = {
  name: 'sql-claims-dev'
  location: location
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: 'Enabled'   // 'Disabled' once you add a private endpoint
    administrators: {
      administratorType: 'ActiveDirectory'
      azureADOnlyAuthentication: true
      principalType: 'Group'
      login: sqlAdminGroupName
      sid: sqlAdminGroupObjectId
      tenantId: subscription().tenantId
    }
  }
}

resource db 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sqlServer
  name: 'TechNotesDb'
  location: location
  sku: {
    name: 'GP_S_Gen5'
    tier: 'GeneralPurpose'
    family: 'Gen5'
    capacity: 2
  }
  properties: {
    autoPauseDelay: 60
    minCapacity: json('0.5')
    requestedBackupStorageRedundancy: 'Local'
  }
}
```

API versions in examples change; use the latest stable version your Bicep extension suggests. The naming convention `sqldb-<name>` (for example `sqldb-technotes`) is common; this site keeps `TechNotesDb` to match the EF Core and SQL sections.

## 4. Network Access: Firewall Rules vs Private Endpoints

| Approach | How it works | Use when |
| --- | --- | --- |
| **Server firewall rules** (IP ranges) | Public endpoint, only listed IPs allowed | Dev laptops, quick tests |
| **"Allow Azure services and resources"** (`0.0.0.0` rule) | Any Azure IP, from **any** customer's subscription | Avoid in production; it is much wider than it sounds |
| **Virtual network rules** (service endpoints) | Traffic from a specific subnet allowed, still public endpoint | Simple VNet integration |
| **Private endpoint** | A private IP in your VNet; disable public network access | Production. App Service/Container Apps use VNet integration to reach it |

```bash
# Production pattern: private endpoint + no public access
az network private-endpoint create -g $RG -n pe-sql-claims-dev \
  --vnet-name vnet-claims-dev --subnet snet-private-endpoints \
  --private-connection-resource-id $(az sql server show -n $SERVER -g $RG --query id -o tsv) \
  --group-id sqlServer --connection-name sql-claims-dev-conn

az sql server update -n $SERVER -g $RG --enable-public-network false
```

You also need a private DNS zone `privatelink.database.windows.net` linked to the VNet so the normal host name resolves to the private IP. Details are in "Networking Basics for Developers".

## 5. Entra-Only Authentication and Managed Identity from EF Core

With Entra-only auth there is no SQL password to leak or rotate. The app authenticates with its managed identity; developers use their own Entra accounts.

### Step 1: give the app an identity

```bash
az webapp identity assign -n app-claims-api-dev -g rg-claims-dev
# or a user-assigned identity shared by several apps: id-claims-api
```

### Step 2: create a contained database user (run in TechNotesDb as the Entra admin)

```sql
-- Name = the App Service name (system-assigned) or the user-assigned identity name
CREATE USER [app-claims-api-dev] FROM EXTERNAL PROVIDER;

ALTER ROLE db_datareader ADD MEMBER [app-claims-api-dev];
ALTER ROLE db_datawriter ADD MEMBER [app-claims-api-dev];
GRANT EXECUTE TO [app-claims-api-dev];   -- if you call stored procedures

-- A separate identity for the CI pipeline that runs migrations (DDL rights)
CREATE USER [id-claims-deploy] FROM EXTERNAL PROVIDER;
ALTER ROLE db_ddladmin  ADD MEMBER [id-claims-deploy];
ALTER ROLE db_datareader ADD MEMBER [id-claims-deploy];
ALTER ROLE db_datawriter ADD MEMBER [id-claims-deploy];
```

The runtime identity should **not** have `db_owner` or `db_ddladmin`. Azure RBAC roles (like SQL DB Contributor) manage the resource, not data; data access is always granted inside the database.

### Step 3: connection string

```json
{
  "ConnectionStrings": {
    "ClaimsDb": "Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;TrustServerCertificate=False;Connect Timeout=30;"
  }
}
```

`Authentication=Active Directory Default` makes `Microsoft.Data.SqlClient` use `DefaultAzureCredential` logic: managed identity in Azure, your Visual Studio / Azure CLI login locally. For a **user-assigned** identity add `User Id=<client-id-of-id-claims-api>;`, or use `Active Directory Managed Identity` explicitly.

### Step 4: EF Core registration

```csharp
// dotnet add package Microsoft.EntityFrameworkCore.SqlServer
builder.Services.AddDbContext<ClaimsDbContext>(options =>
    options.UseSqlServer(
        builder.Configuration.GetConnectionString("ClaimsDb"),
        sql =>
        {
            sql.EnableRetryOnFailure(
                maxRetryCount: 6,
                maxRetryDelay: TimeSpan.FromSeconds(30),
                errorNumbersToAdd: null);
            sql.CommandTimeout(30);
        }));
```

Nothing in the connection string is secret, so it can live in `appsettings.json` or an App Service setting. Locally, `az login` (or sign in to Visual Studio) with an account that has a database user.

## 6. Running EF Core Migrations Against Azure SQL

Do not call `Database.Migrate()` at startup in production (races between instances, and the runtime identity would need DDL rights). Generate an **idempotent script** in CI and run it with a deploy identity. See "Migrations in Depth" and "Migrations in Teams & Production" in the EF Core section, and "Deployment" in Web API.

```yaml
# .github/workflows/claims-db.yml (excerpt)
permissions:
  id-token: write   # OIDC to Azure, no client secret
  contents: read

jobs:
  migrate:
    runs-on: ubuntu-latest
    environment: dev
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-dotnet@v4
        with:
          dotnet-version: '10.0.x'
      - run: dotnet tool install --global dotnet-ef
      - run: dotnet ef migrations script --idempotent -p src/ClaimsApi -o migrate.sql
      - uses: azure/login@v2
        with:
          client-id: ${{ secrets.AZURE_CLIENT_ID }}       # id-claims-deploy federated credential
          tenant-id: ${{ secrets.AZURE_TENANT_ID }}
          subscription-id: ${{ secrets.AZURE_SUBSCRIPTION_ID }}
      - name: Apply script
        run: |
          # go-sqlcmd supports Entra auth via the logged-in Azure CLI
          sqlcmd -S sql-claims-dev.database.windows.net -d TechNotesDb \
            --authentication-method ActiveDirectoryAzCli -i migrate.sql
```

The runner must reach the server: either a temporary firewall rule for the runner IP (removed afterwards), or a self-hosted runner inside the VNet when public access is disabled. Migration **bundles** (`dotnet ef migrations bundle`) are an alternative with the same identity model.

## 7. Connection Resiliency and Transient Faults

Cloud databases have short, normal interruptions: failovers during patching, reconfiguration when you scale, throttling, serverless resume. These surface as **transient errors** (for example 40613 "database not currently available", 40501 "service busy", 49918/49919/49920, 4060 or timeouts).

- `EnableRetryOnFailure` uses `SqlServerRetryingExecutionStrategy`, which retries known transient errors with exponential backoff.
- With a retrying strategy, **user-initiated transactions** must be wrapped so the whole unit is retried:

```csharp
var strategy = db.Database.CreateExecutionStrategy();
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);
    var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1002, ct);
    claim.Status = "Approved";
    claim.ApprovedAmount = 110000;
    db.AuditEntries.Add(new AuditEntry("ClaimApproved", 1002));
    await db.SaveChangesAsync(ct);
    await tx.CommitAsync(ct);
});
```

- Keep `Connect Timeout` at 30 seconds or more (serverless resume can take a while).
- Retries can repeat a write whose commit actually succeeded; design writes to be idempotent where it matters.
- Dapper / raw `SqlConnection` code needs its own retry (Polly / `Microsoft.Extensions.Resilience`, or SqlClient's configurable retry logic).

## 8. Backups and Point-in-Time Restore

| Feature | Detail (check current docs for exact numbers) |
| --- | --- |
| Automatic backups | Full weekly, differential every 12–24 hours, log every 5–10 minutes; no setup |
| PITR retention | Configurable, commonly 1–35 days (default 7) |
| Long-term retention (LTR) | Weekly/monthly/yearly full backups kept up to 10 years |
| Backup storage redundancy | LRS, ZRS or GRS (geo-restore needs GRS) |
| Deleted database restore | Possible within retention |

**Restore creates a new database**; it never overwrites in place.

```bash
az sql db restore -g rg-claims-dev -s sql-claims-dev -n TechNotesDb \
  --dest-name TechNotesDb-restored \
  --time "2026-12-09T08:30:00Z"
```

Then compare data, copy back what you need, or swap the app's connection string to the restored database. Practise restores; an untested backup is a guess.

## 9. Geo-Replication and Failover Groups

| Feature | What it does | Failover |
| --- | --- | --- |
| **Active geo-replication** | Readable async secondary per database, in any region | Manual, per database; connection string changes |
| **Failover group** | Group of databases replicated to a secondary server | Manual or Microsoft-managed policy; **listener endpoints stay the same** |
| **Zone redundancy** | Replicas across availability zones in one region | Automatic, transparent |

Failover groups give two stable DNS names:

- Read-write: `fog-claims.database.windows.net`
- Read-only: `fog-claims.secondary.database.windows.net` (use `ApplicationIntent=ReadOnly` for reports)

```bash
az sql failover-group create -n fog-claims -g rg-claims-dev \
  -s sql-claims-dev --partner-server sql-claims-dr \
  --add-db TechNotesDb --failover-policy Manual
```

Replication is asynchronous, so a forced failover may lose a few seconds of data (RPO > 0). The managed identity and contained users must exist in the secondary too (contained users replicate with the database; the app's identity just needs network access to both). See "Reliability, Scaling & Disaster Recovery".

## 10. Performance: Query Store, Automatic Tuning, Metrics

- **Query Store** is on by default. It records query plans and runtime stats; use it to find regressed or top-CPU queries.
- **Automatic tuning**: `FORCE_LAST_GOOD_PLAN` is on by default; `CREATE_INDEX` / `DROP_INDEX` can be enabled so Azure applies index recommendations (and reverts them if they hurt).
- **Query Performance Insight** and **Database Advisor** in the portal summarise both.
- Watch metrics: `cpu_percent`, `dtu_consumption_percent` (DTU model), `log_write_percent`, `physical_data_read_percent`, `workers_percent`, `sessions_percent`, storage used, `deadlock`.

```sql
-- Top queries by CPU in the last day (Query Store)
SELECT TOP 10 q.query_id, qt.query_sql_text,
       SUM(rs.count_executions)            AS executions,
       SUM(rs.avg_cpu_time * rs.count_executions) / 1000 AS total_cpu_ms
FROM sys.query_store_query_text qt
JOIN sys.query_store_query q        ON q.query_text_id = qt.query_text_id
JOIN sys.query_store_plan p         ON p.query_id = q.query_id
JOIN sys.query_store_runtime_stats rs ON rs.plan_id = p.plan_id
WHERE rs.last_execution_time > DATEADD(day, -1, SYSUTCDATETIME())
GROUP BY q.query_id, qt.query_sql_text
ORDER BY total_cpu_ms DESC;
```

```kusto
// Diagnostic settings sending to log-claims-dev
AzureMetrics
| where ResourceProvider == "MICROSOFT.SQL" and MetricName == "cpu_percent"
| summarize avg(Average) by bin(TimeGenerated, 5m)
| render timechart
```

Most "Azure SQL is slow" problems are application problems: N+1 queries, missing indexes, fetching whole tables. See "Performance Tuning" in EF Core.

## 11. Security

| Control | Default / how |
| --- | --- |
| **TDE** (Transparent Data Encryption) | On by default with service-managed keys; customer-managed keys in Key Vault are optional |
| TLS in transit | Enforced; set minimum TLS 1.2 |
| **Entra-only auth** | Disable SQL logins entirely |
| **Auditing** | Server or DB level to Log Analytics, Storage or Event Hubs |
| **Microsoft Defender for SQL** | Vulnerability assessment + threat detection (SQL injection, anomalous logins); paid per server |
| **Always Encrypted** | Columns encrypted client-side; the server never sees plaintext (keys in Key Vault). Good for national IDs, not for columns you search or sort on (except with secure enclaves) |
| Dynamic data masking | Hides data from non-privileged users in query results (not real encryption) |
| Row-level security | Filter rows by user/tenant in the database |
| Ledger | Tamper-evidence for tables |

```bash
az sql server audit-policy update -g rg-claims-dev -n sql-claims-dev \
  --state Enabled --log-analytics-target-state Enabled \
  --log-analytics-workspace-resource-id $(az monitor log-analytics workspace show -g rg-claims-dev -n log-claims-dev --query id -o tsv)
```

## 12. Cost Tips

All prices are illustrative; use the Azure pricing calculator.

- Use **serverless with auto-pause** for dev/test; scale down or delete PR/test databases.
- Pick **General Purpose** unless you have measured a need for Business Critical.
- Use an **elastic pool** when you have many small databases with uneven load.
- Apply **reserved capacity** (1 or 3 years) and **Azure Hybrid Benefit** (existing SQL Server licences) to steady vCore production workloads.
- Backup storage beyond the included amount, LTR and GRS backup redundancy cost extra.
- Geo-replicas and failover group secondaries are billed as full databases.
- Defender for SQL is billed per server; enable it where it matters.
- See "Cost Management & Avoiding Surprise Bills".

## 13. Common Mistakes

- Using a SQL admin login and password from the app instead of managed identity.
- Enabling "Allow Azure services" and believing that means "only my subscription".
- Running `Database.Migrate()` at startup across multiple instances.
- No `EnableRetryOnFailure`, so normal failovers cause 500 errors.
- Granting `db_owner` to the app identity.
- Using auto-pause for a production API and blaming "random timeouts".
- Assuming restore overwrites the database (it creates a new one).
- Hard-coding the server name rather than the failover group listener.
- Scaling up to fix a missing index.

## 14. Practice

1. **Create an Entra-only serverless database.** Create `sql-claims-dev` with Entra-only auth and `TechNotesDb` as serverless General Purpose with 60-minute auto-pause. *Hint:* `--enable-ad-only-auth`, `--compute-model Serverless --auto-pause-delay 60`. Verify in the portal that SQL authentication is disabled.
2. **Passwordless EF Core.** Create the user `[app-claims-api-dev]` from external provider with reader/writer roles, set the connection string with `Authentication=Active Directory Default`, deploy, and call `GET /api/claims/1002`. *Hint:* if you see "Login failed for user '<token-identified principal>'", the database user name does not match the identity name, or you created it in `master` instead of `TechNotesDb`.
3. **Idempotent migrations in CI.** Add a workflow job that generates `migrate.sql` with `--idempotent` and applies it with `sqlcmd --authentication-method ActiveDirectoryAzCli`. Run it twice and confirm the second run changes nothing.
4. **Point-in-time restore drill.** Update claim 1007 (Kavya Nair, City Care, 15000) to `Rejected`, note the time, then restore `TechNotesDb` to five minutes before into `TechNotesDb-restored` and compare. *Hint:* `az sql db restore --time`.
5. **Find the slow query.** Write an endpoint that loads all claims and filters in memory; call it many times and use Query Store (or the Query Performance Insight blade) to find it. Fix it with a server-side `Where` and an index on `Claims(Status)`.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Azure SQL Database = managed SQL Server engine; the logical server is a management boundary, not a VM.
- Options: single DB, elastic pool, Managed Instance (near-full instance), SQL Server on VM (IaaS).
- vCore (General Purpose / Business Critical / Hyperscale, plus serverless) vs DTU bundles; tier names and limits change.
- Prefer Entra-only auth + managed identity: `Authentication=Active Directory Default` and `CREATE USER ... FROM EXTERNAL PROVIDER`.
- Runtime identity gets reader/writer; a separate deploy identity runs idempotent migration scripts.
- Always enable `EnableRetryOnFailure`; wrap manual transactions in the execution strategy.
- Backups are automatic; restore creates a new database.
- Failover groups give stable listener names and grouped failover; replication is async.
- Production networking: private endpoint, public access disabled.
- TDE is on by default; add auditing, Defender for SQL, and Always Encrypted for sensitive columns.

**Cheat sheet**

```bash
az sql server create -n sql-claims-dev -g rg-claims-dev -l centralindia --enable-ad-only-auth \
  --external-admin-principal-type Group --external-admin-name grp-claims-sql-admins --external-admin-sid <group-object-id>
az sql db create -n TechNotesDb -s sql-claims-dev -g rg-claims-dev --edition GeneralPurpose \
  --compute-model Serverless --family Gen5 --capacity 2 --min-capacity 0.5 --auto-pause-delay 60
az sql server firewall-rule create -g rg-claims-dev -s sql-claims-dev -n me --start-ip-address <ip> --end-ip-address <ip>
az sql db restore -g rg-claims-dev -s sql-claims-dev -n TechNotesDb --dest-name TechNotesDb-pitr --time <utc>
az sql failover-group create -n fog-claims -g rg-claims-dev -s sql-claims-dev --partner-server sql-claims-dr --add-db TechNotesDb
dotnet ef migrations script --idempotent -o migrate.sql
```

```csharp
// Connection string: Server=tcp:sql-claims-dev.database.windows.net,1433;Database=TechNotesDb;
//                    Authentication=Active Directory Default;Encrypt=True;
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs,
    sql => sql.EnableRetryOnFailure(6, TimeSpan.FromSeconds(30), null)));
// SQL: CREATE USER [app-claims-api-dev] FROM EXTERNAL PROVIDER;
//      ALTER ROLE db_datareader ADD MEMBER [app-claims-api-dev];
//      ALTER ROLE db_datawriter ADD MEMBER [app-claims-api-dev];
```

**Checklist**

- [ ] Server uses Entra-only authentication with a group as admin
- [ ] App connects with managed identity, no password anywhere
- [ ] Runtime identity has only reader/writer (and EXECUTE if needed)
- [ ] Migrations run from CI as an idempotent script with a separate identity
- [ ] `EnableRetryOnFailure` configured; manual transactions use the execution strategy
- [ ] Production uses a private endpoint and public access is disabled
- [ ] PITR retention and LTR set; a restore has been tested
- [ ] Failover group (or at least geo-restore) planned for production
- [ ] Auditing to Log Analytics and Defender for SQL considered
- [ ] Dev databases use serverless auto-pause or are deleted when idle

**Interview questions (short answers)**

1. **Azure SQL Database vs Managed Instance vs SQL on VM?** PaaS single DB/pool for new apps; Managed Instance for near-full SQL Server compatibility (Agent, cross-DB) in a VNet; VM when you need full OS/SQL control.
2. **DTU vs vCore?** DTU is a blended bundle; vCore lets you pick compute and storage separately and unlocks serverless, Hyperscale, Hybrid Benefit and reservations.
3. **General Purpose vs Business Critical?** GP uses remote storage and is cheaper; BC uses local SSD with replicas for low latency, fast failover and a readable secondary.
4. **What is serverless auto-pause?** Compute pauses after idle time and you pay only storage; the first connection waits for resume, so use retries and avoid it for latency-sensitive production.
5. **How does an app connect without a password?** Managed identity + `Authentication=Active Directory Default` + a contained user `CREATE USER [name] FROM EXTERNAL PROVIDER` with roles.
6. **Why not run migrations at app startup?** Instance races, the app would need DDL rights, and failures block startup; use an idempotent script or bundle in CI.
7. **What is a transient fault?** A short, self-healing error (failover, throttling, resume); handle with retries and backoff via `EnableRetryOnFailure`.
8. **Why wrap transactions in `CreateExecutionStrategy`?** So the whole transaction is retried as a unit; otherwise the retrying strategy throws.
9. **Does point-in-time restore overwrite the database?** No; it creates a new database.
10. **Geo-replication vs failover group?** Geo-replication is per DB with manual failover and new connection strings; failover groups fail over a set of DBs behind stable listener endpoints.
11. **Firewall rule vs private endpoint?** Firewall rules filter a public endpoint by IP; a private endpoint gives a private IP in your VNet and lets you disable public access.
12. **Is data encrypted at rest by default?** Yes, TDE with service-managed keys; you can use customer-managed keys.
13. **What is Always Encrypted?** Client-side column encryption so the server never sees plaintext; limits querying on those columns.
14. **What is Query Store used for?** Capturing plans and runtime stats to find slow or regressed queries; automatic tuning can force the last good plan.
15. **Name three cost levers.** Serverless/auto-pause for dev, elastic pools for many small DBs, reserved capacity and Hybrid Benefit for steady production.
