# Azure Cosmos DB

Azure Cosmos DB is Azure's globally distributed NoSQL database with single-digit-millisecond reads and writes at any scale. This page focuses on the NoSQL (document) API from .NET: resource model, partition keys for claims, request units, consistency levels, the `CosmosClient` SDK, the EF Core provider, indexing, TTL, security, cost pitfalls and when to pick it over Azure SQL.

## 1. What It Is and When to Use It

Cosmos DB is a fully managed, **multi-model**, globally distributed database. You choose an API per account:

| API | Model | Typical use |
| --- | --- | --- |
| **NoSQL** (native, formerly "SQL API") | JSON documents, SQL-like query language | New .NET apps; the focus of this page |
| MongoDB (RU and vCore) | MongoDB wire protocol | Existing Mongo apps |
| Apache Cassandra | Wide-column | Existing Cassandra apps |
| Apache Gremlin | Graph | Graph traversals |
| Table | Key-value | Upgrade path from Azure Table Storage |
| PostgreSQL | Distributed Postgres (Citus) | Relational at scale (very different product) |

Strengths: elastic throughput, automatic indexing, multi-region reads and optional multi-region writes, tunable consistency, SLAs on latency and availability, change feed.

Use it for high-volume, low-latency access by key, flexible JSON, global distribution, event and telemetry data, user profiles, carts, and read models built from events. Prefer Azure SQL for complex joins, ad-hoc reporting and strong relational integrity (see section 15).

## 2. Resource Model: Accounts, Databases, Containers, Items

```mermaid
graph TD
  A["Account: cosmos-claims-dev"] --> D["Database: ClaimsDb"]
  D --> C1["Container: claims (pk /policyId)"]
  D --> C2["Container: leases (change feed)"]
  C1 --> I1["Item: claim 1002"]
  C1 --> I2["Item: claim 1003"]
```

| Level | What it is | Notes |
| --- | --- | --- |
| **Account** | Unique DNS name `https://cosmos-claims-dev.documents.azure.com`, regions, consistency default, API | Region and API choices live here |
| **Database** | Namespace for containers | Can hold shared (database-level) throughput |
| **Container** | Schema-agnostic collection of items, with a **partition key**, indexing policy, TTL | Unit of scale; throughput usually set here |
| **Item** | A JSON document with `id` and partition key value | Max size about 2 MB (check limits) |

An item is uniquely identified by **`id` + partition key value**. `id` is only unique within a logical partition.

## 3. Partition Keys: Choosing One for Claims

Cosmos DB spreads data across **physical partitions** by hashing the partition key. All items with the same key value form a **logical partition** (limit about 20 GB, check current docs). Queries that include the partition key go to one partition; queries without it **fan out** to all partitions.

A good partition key:

- Has high cardinality (many distinct values).
- Spreads storage and request volume evenly (no "hot" key).
- Appears in the filter of your most frequent queries.
- Groups items you want to update together in a transaction (transactional batch works only inside one logical partition).

**Candidates for claims**

| Key | Pros | Cons |
| --- | --- | --- |
| `/policyId` | All claims of a policy together; "claims for my policy" is a single-partition query; batch updates per policy | "All pending claims for hospital X" fans out |
| `/hospitalId` | Hospital portals read their own claims cheaply | Few hospitals = low cardinality; a big hospital becomes a hot partition and can hit the 20 GB logical limit |
| `/id` (claimId) | Perfect spread; point reads by id are cheapest | Every list query fans out; no multi-item transactions |
| Synthetic `/pk` = `"{hospitalId}-{yyyyMM}"` | Spreads a big hospital across months; hospital-by-month queries stay targeted | App must compute the key; cross-month queries hit several partitions |
| Hierarchical keys `/hospitalId` then `/policyId` | Sub-partitioning without manual synthetic keys (multi-level partitioning) | Newer feature; check SDK/EF support |

For the Claims platform, `/policyId` is a sensible default for the transactional store; build a separate **read model** container keyed by `/hospitalId` (fed by the change feed) if hospital dashboards need it. The partition key cannot be changed later without copying data to a new container, so decide early.

## 4. Request Units and Throughput Modes

Every operation costs **Request Units (RU)**: a normalised mix of CPU, IO and memory. Illustrative anchor: a point read of a 1 KB item costs about 1 RU; writes cost more; queries depend on index use and result size. Every response returns its charge in `RequestCharge`.

| Mode | How it bills | Use for |
| --- | --- | --- |
| **Provisioned (manual)** | Fixed RU/s per container or database, per hour | Steady, predictable load |
| **Autoscale** | Set max RU/s; scales between 10% and 100% of max; billed on the highest RU/s reached each hour | Variable traffic, production APIs |
| **Serverless** | Pay per RU consumed + storage | Dev/test, low or spiky traffic; single region and capacity limits apply |

If you exceed provisioned throughput you get **HTTP 429** (rate limited) with a retry-after; the SDK retries automatically a few times. There has also been a free tier (a fixed amount of RU/s and storage on one account per subscription). Amounts, minimums and serverless limits change; check current Microsoft Learn docs and the pricing calculator.

## 5. Consistency Levels

Set a default on the account; clients can relax (not strengthen) per request.

| Level | Guarantee | Trade-off |
| --- | --- | --- |
| **Strong** | Linearizable; reads always see the latest committed write | Highest latency and RU cost; limits on multi-region writes |
| **Bounded staleness** | Reads lag by at most K versions or T time | Good for globally ordered reads with a known lag |
| **Session** (default) | Within a session: read-your-writes, monotonic reads/writes | Best balance for most apps; other clients may see older data |
| **Consistent prefix** | Never see out-of-order writes, but may be behind | Lower cost |
| **Eventual** | No ordering guarantee; eventually converges | Cheapest reads, lowest latency |

Session consistency fits the Claims API: a user who approves claim 1002 then reloads sees "Approved". See "Consistency Models" and "CAP Theorem & PACELC" in System Design.

## 6. Create the Account, Database and Container

```bash
RG=rg-claims-dev
ACC=cosmos-claims-dev

az cosmosdb create -n $ACC -g $RG \
  --locations regionName=centralindia failoverPriority=0 isZoneRedundant=false \
  --default-consistency-level Session \
  --disable-local-auth true          # Entra ID only, no account keys

az cosmosdb sql database create -a $ACC -g $RG -n ClaimsDb

az cosmosdb sql container create -a $ACC -g $RG -d ClaimsDb -n claims \
  --partition-key-path /policyId \
  --max-throughput 1000              # autoscale max RU/s (illustrative)
```

```bicep
resource account 'Microsoft.DocumentDB/databaseAccounts@2024-05-15' = {
  name: 'cosmos-claims-dev'
  location: resourceGroup().location
  kind: 'GlobalDocumentDB'
  properties: {
    databaseAccountOfferType: 'Standard'
    disableLocalAuth: true
    consistencyPolicy: { defaultConsistencyLevel: 'Session' }
    locations: [ { locationName: resourceGroup().location, failoverPriority: 0 } ]
  }
}

resource db 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases@2024-05-15' = {
  parent: account
  name: 'ClaimsDb'
  properties: { resource: { id: 'ClaimsDb' } }
}

resource claims 'Microsoft.DocumentDB/databaseAccounts/sqlDatabases/containers@2024-05-15' = {
  parent: db
  name: 'claims'
  properties: {
    resource: {
      id: 'claims'
      partitionKey: { paths: [ '/policyId' ], kind: 'Hash' }
      defaultTtl: -1        // TTL enabled, items do not expire unless they set ttl
    }
    options: { autoscaleSettings: { maxThroughput: 1000 } }
  }
}
```

## 7. Modelling Claims as Documents

Model around **access patterns**, not normal forms. Embed data that is read together and bounded in size; reference data that is large, unbounded or shared.

```json
{
  "id": "1002",
  "policyId": "2",
  "type": "claim",
  "patient": { "patientId": 101, "name": "Ravi Kumar", "city": "Pune" },
  "hospital": { "hospitalId": 2, "name": "Lifeline" },
  "claimDate": "2025-08-14",
  "amount": 120000,
  "approvedAmount": null,
  "status": "Pending",
  "documents": [
    { "name": "discharge-summary.pdf", "blobPath": "claim-documents/1002/discharge-summary.pdf", "uploadedAt": "2025-08-15T10:12:00Z" },
    { "name": "final-bill.pdf",        "blobPath": "claim-documents/1002/final-bill.pdf",        "uploadedAt": "2025-08-15T10:13:00Z" }
  ],
  "history": [ { "status": "Pending", "at": "2025-08-14T09:00:00Z", "by": "portal" } ]
}
```

- `documents` is an **embedded list of metadata**; the files themselves live in Blob Storage (see "Azure Storage: Blobs, Queues & Tables").
- Hospital name is **denormalised** for fast reads; if a hospital is renamed, update copies via the change feed.
- Keep arrays bounded. An ever-growing `history` array makes the item large and every update costs more; move it to separate items (same partition key, `type: "claimEvent"`) when it can grow without limit.
- A `type` discriminator lets several entity types share one container and partition.

## 8. The .NET SDK (`Microsoft.Azure.Cosmos`)

### Register a singleton client

```csharp
// dotnet add package Microsoft.Azure.Cosmos
// dotnet add package Azure.Identity
builder.Services.AddSingleton(_ =>
{
    var options = new CosmosClientOptions
    {
        ApplicationName = "claims-api",
        ConnectionMode = ConnectionMode.Direct,      // default; Gateway if firewalls block ports
        UseSystemTextJsonSerializerWithOptions = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        }
    };
    return new CosmosClient(
        builder.Configuration["Cosmos:Endpoint"],   // https://cosmos-claims-dev.documents.azure.com:443/
        new DefaultAzureCredential(),
        options);
});
```

`CosmosClient` is thread-safe and holds connections and metadata caches. **Create one per app lifetime**; creating one per request causes latency spikes and socket exhaustion. (The `Aspire.Microsoft.Azure.Cosmos` integration registers it for you.)

```csharp
public record ClaimDoc(string id, string policyId, string status, decimal amount,
                       decimal? approvedAmount, HospitalRef hospital, List<ClaimDocument> documents);
```

### CRUD and point reads

```csharp
public class ClaimsRepository(CosmosClient client)
{
    private readonly Container _claims = client.GetContainer("ClaimsDb", "claims");

    // Point read: id + partition key, the cheapest operation (about 1 RU for 1 KB)
    public async Task<ClaimDoc?> GetAsync(string claimId, string policyId, CancellationToken ct)
    {
        try
        {
            var response = await _claims.ReadItemAsync<ClaimDoc>(claimId, new PartitionKey(policyId), cancellationToken: ct);
            Console.WriteLine($"RU charge: {response.RequestCharge}");
            return response.Resource;
        }
        catch (CosmosException ex) when (ex.StatusCode == HttpStatusCode.NotFound)
        {
            return null;
        }
    }

    public Task CreateAsync(ClaimDoc claim, CancellationToken ct) =>
        _claims.CreateItemAsync(claim, new PartitionKey(claim.policyId), cancellationToken: ct);

    public Task UpsertAsync(ClaimDoc claim, CancellationToken ct) =>
        _claims.UpsertItemAsync(claim, new PartitionKey(claim.policyId), cancellationToken: ct);

    public Task DeleteAsync(string claimId, string policyId, CancellationToken ct) =>
        _claims.DeleteItemAsync<ClaimDoc>(claimId, new PartitionKey(policyId), cancellationToken: ct);
}
```

### Optimistic concurrency with ETag

```csharp
var current = await _claims.ReadItemAsync<ClaimDoc>("1002", new PartitionKey("2"));
var updated = current.Resource with { status = "Approved", approvedAmount = 110000 };
await _claims.ReplaceItemAsync(updated, "1002", new PartitionKey("2"),
    new ItemRequestOptions { IfMatchEtag = current.ETag });   // 412 if someone changed it
```

### Queries: SQL and LINQ

```csharp
// Parameterised SQL, scoped to one partition
var query = new QueryDefinition(
        "SELECT * FROM c WHERE c.policyId = @policyId AND c.status = @status")
    .WithParameter("@policyId", "2")
    .WithParameter("@status", "Pending");

using var it = _claims.GetItemQueryIterator<ClaimDoc>(query,
    requestOptions: new QueryRequestOptions { PartitionKey = new PartitionKey("2"), MaxItemCount = 50 });

while (it.HasMoreResults)
{
    var page = await it.ReadNextAsync();
    // page.ContinuationToken -> return to the client for paging
    foreach (var c in page) Console.WriteLine($"{c.id} {c.amount}");
}

// LINQ (translated to Cosmos SQL)
using var linq = _claims.GetItemLinqQueryable<ClaimDoc>(
        requestOptions: new QueryRequestOptions { PartitionKey = new PartitionKey("2") })
    .Where(c => c.status == "Pending" && c.amount > 50000)
    .OrderByDescending(c => c.amount)
    .ToFeedIterator();
```

Use continuation tokens for paging; `OFFSET/LIMIT` gets more expensive the deeper you page.

### Partial updates with Patch

```csharp
await _claims.PatchItemAsync<ClaimDoc>("1002", new PartitionKey("2"),
[
    PatchOperation.Set("/status", "Approved"),
    PatchOperation.Set("/approvedAmount", 110000),
    PatchOperation.Add("/history/-", new { status = "Approved", at = DateTime.UtcNow, by = "rohit" })
]);
```

Patch sends only the changes (less bandwidth, no read-modify-write race on other fields). It still rewrites the item internally, so RU cost relates to item size.

### Transactional batch (one logical partition)

```csharp
var pk = new PartitionKey("2");
TransactionalBatchResponse result = await _claims.CreateTransactionalBatch(pk)
    .PatchItem("1002", [PatchOperation.Set("/status", "Approved")])
    .CreateItem(new { id = Guid.NewGuid().ToString(), policyId = "2", type = "claimEvent",
                      claimId = "1002", eventType = "ClaimApproved" })
    .ExecuteAsync();

if (!result.IsSuccessStatusCode) { /* all operations rolled back */ }
```

All operations succeed or none do, but **only within the same partition key value** (and limits on operation count and payload size apply). Writing the event item in the same batch is the Cosmos version of the **outbox pattern**: the change feed publishes it later.

### Change feed

The change feed is an ordered log of inserts and updates per partition (deletes are not included in the default "latest version" mode; use soft deletes with TTL, or the newer all-versions-and-deletes mode, check availability).

```csharp
var leases = client.GetContainer("ClaimsDb", "leases");
ChangeFeedProcessor processor = _claims
    .GetChangeFeedProcessorBuilder<ClaimDoc>("claims-to-hospital-view", async (changes, ct) =>
    {
        foreach (var claim in changes)
        {
            // project into a read model container partitioned by /hospitalId,
            // or publish ClaimApproved to Service Bus
        }
    })
    .WithInstanceName(Environment.MachineName)
    .WithLeaseContainer(leases)
    .Build();

await processor.StartAsync();   // run inside a BackgroundService; StopAsync on shutdown
```

Azure Functions has a Cosmos DB trigger built on the same processor. Uses: materialised views, cache invalidation, search indexing, event publishing.

## 9. EF Core Cosmos Provider

```csharp
// dotnet add package Microsoft.EntityFrameworkCore.Cosmos
builder.Services.AddDbContext<ClaimsCosmosContext>(o =>
    o.UseCosmos(builder.Configuration["Cosmos:Endpoint"]!, new DefaultAzureCredential(), "ClaimsDb"));

public class ClaimsCosmosContext(DbContextOptions<ClaimsCosmosContext> options) : DbContext(options)
{
    public DbSet<Claim> Claims => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder mb)
    {
        mb.Entity<Claim>()
          .ToContainer("claims")
          .HasPartitionKey(c => c.PolicyId)
          .HasKey(c => c.Id);
        mb.Entity<Claim>().OwnsMany(c => c.Documents);   // embedded list (owned by default in recent versions)
    }
}
```

**Limits to know** (they shrink with each release; check the EF Core docs for your version):

- No joins across containers, no `Include` of other containers; relationships are embedded owned types.
- No migrations; `EnsureCreated` can create containers, but schema evolution is your code's job.
- No cross-partition transactions; `SaveChanges` is not one atomic transaction across partitions (recent versions can batch within a partition).
- Some LINQ operators are not translatable; check RU cost of generated queries.
- No access to some SDK features (change feed processor, fine-grained request options); drop to `CosmosClient` when needed.

Good for teams who want familiar EF patterns on simple aggregates. For heavy or performance-critical Cosmos work, the SDK gives more control.

## 10. Indexing Policy and TTL

By default **every property is indexed** (consistent mode). That makes any query possible but increases write RU and storage. Tune it:

```json
{
  "indexingMode": "consistent",
  "includedPaths": [
    { "path": "/status/?" },
    { "path": "/hospital/hospitalId/?" },
    { "path": "/claimDate/?" }
  ],
  "excludedPaths": [ { "path": "/*" }, { "path": "/\"_etag\"/?" } ],
  "compositeIndexes": [
    [ { "path": "/status", "order": "ascending" }, { "path": "/claimDate", "order": "descending" } ]
  ]
}
```

- **Composite indexes** are required for `ORDER BY` on multiple properties and help filter + sort queries.
- Exclude large text blobs you never filter on.
- Index changes are applied online in the background.

**Time to live (TTL)**: set `defaultTtl` on the container (`-1` = on, no default expiry; `N` seconds = default expiry) and `ttl` per item. Expired items are deleted in the background using spare RUs, at no extra RU charge. Good for sessions, idempotency keys, temporary drafts.

```json
{ "id": "draft-55", "policyId": "2", "type": "claimDraft", "ttl": 604800 }
```

## 11. Security: Entra ID and Data-Plane RBAC

Disable account keys (`disableLocalAuth: true`) and use Entra ID. Cosmos DB NoSQL has its **own data-plane RBAC**, separate from Azure control-plane roles. Being "Contributor" on the account does **not** let you read items.

| Built-in data role | Allows |
| --- | --- |
| Cosmos DB Built-in Data Reader | Read items, queries, change feed |
| Cosmos DB Built-in Data Contributor | Read and write items (not create databases/containers) |

```bash
PRINCIPAL_ID=$(az webapp identity show -n app-claims-api-dev -g rg-claims-dev --query principalId -o tsv)

az cosmosdb sql role assignment create -a cosmos-claims-dev -g rg-claims-dev \
  --role-definition-id 00000000-0000-0000-0000-000000000002 \
  --principal-id $PRINCIPAL_ID \
  --scope "/dbs/ClaimsDb/colls/claims"
```

`...0001` is Data Reader and `...0002` is Data Contributor (check docs). Creating databases and containers with Entra auth goes through the **control plane** (Bicep/CLI with Azure RBAC), not the SDK, which is a common surprise. Add a **private endpoint** (`privatelink.documents.azure.com`) and disable public network access for production.

## 12. Local Development: the Emulator

- The **Azure Cosmos DB emulator** runs on Windows, or as a Linux Docker container (including a newer Linux-based "vNext" image; feature coverage differs, check docs).
- It uses a well-known, published key (not a secret) and a self-signed certificate; Entra auth is not supported, so switch credentials by environment.

```bash
docker run -d -p 8081:8081 -p 10250-10255:10250-10255 --name cosmos-emulator \
  mcr.microsoft.com/cosmosdb/linux/azure-cosmos-emulator:latest
```

With .NET Aspire, `builder.AddAzureCosmosDB("cosmos").RunAsEmulator()` wires this up. See "Azure Developer CLI (azd) & .NET Aspire on Azure".

## 13. Scaling, Global Distribution and Reliability

- Throughput scales by adding physical partitions; a single logical partition is limited (about 10,000 RU/s and 20 GB, check limits), which is why key choice matters.
- Add regions for read latency and availability; enable **multi-region writes** for active-active (conflict resolution: last-writer-wins by default, or custom).
- Enable **availability zones** per region; set **service-managed failover** for regional outages.
- Use `ApplicationPreferredRegions` in `CosmosClientOptions` so the SDK reads from the nearest region.
- Backups: periodic (default) or **continuous** with point-in-time restore (7 or 30 days tiers).

## 14. Cost Pitfalls

| Pitfall | Why it hurts | Fix |
| --- | --- | --- |
| Cross-partition queries in hot paths | RU cost grows with partition count | Include the partition key; build read models |
| Large items (hundreds of KB) | Every read/write/patch costs RU in proportion to size | Keep items small; files in Blob Storage |
| Index everything | Higher write RU and storage | Include only queried paths |
| `CosmosClient` per request | Latency, extra metadata calls | Singleton |
| Over-provisioned manual RU/s | Billed per hour regardless of use | Autoscale or serverless; review metrics |
| Many containers with dedicated throughput | Each has a minimum | Shared database throughput for small containers |
| Unbounded `OFFSET` paging | Deep pages re-read results | Continuation tokens |
| Extra regions | Each region multiplies RU and storage cost | Add regions deliberately |

Log `RequestCharge` in development and watch "Normalized RU Consumption" and 429 counts in Azure Monitor. Prices are illustrative; use the pricing calculator and the Cosmos DB capacity planner.

## 15. Cosmos DB vs Azure SQL Database

| Need | Azure SQL Database | Cosmos DB (NoSQL) |
| --- | --- | --- |
| Complex joins, ad-hoc reporting | Strong | Weak (no cross-container joins) |
| Strict schema, FKs, constraints | Yes | No (app enforces) |
| Multi-row ACID across anything | Yes | Only within one logical partition |
| Global multi-region writes | Limited (geo-replicas are read-only) | Built in |
| Predictable single-digit ms at huge scale | Possible with tuning | Designed for it |
| Flexible/evolving JSON | JSON columns help | Native |
| Cost model | vCore/DTU | RU/s + storage |
| Team skills | T-SQL, EF Core migrations | Partitioning, denormalisation, RU tuning |

For the Claims platform: keep the system of record (policies, claims, payments) in Azure SQL; consider Cosmos DB for high-volume read models, claim event history, or a globally distributed member-facing view. See "Databases: SQL vs NoSQL" in System Design.

## 16. Common Mistakes

- Picking a partition key with low cardinality (`/status`, `/hospitalId` with four hospitals).
- Treating Cosmos like a relational DB: normalised containers with app-side joins.
- New `CosmosClient` per request.
- Assuming Azure RBAC Contributor grants data access.
- Ignoring 429s and `RequestCharge`.
- Unbounded arrays inside one item.
- Expecting the change feed to include deletes in default mode.

## 17. Practice

1. **Create a keyless account.** Create `cosmos-claims-dev` with `--disable-local-auth`, database `ClaimsDb` and container `claims` partitioned by `/policyId` with autoscale. Assign Data Contributor to your own user. *Hint:* data-plane role assignment uses `az cosmosdb sql role assignment create`.
2. **Point read vs query.** Insert claim 1002 and 1007 as documents. Read 1002 with `ReadItemAsync` and with a query `SELECT * FROM c WHERE c.id = '1002'` without a partition key. Compare `RequestCharge`. *Expected:* the point read is cheaper.
3. **Approve with a transactional batch.** In one batch, patch claim 1002 to `Approved` and create a `claimEvent` item. Make the second operation fail (duplicate id) and confirm the patch was rolled back.
4. **Change feed read model.** Write a `BackgroundService` running a change feed processor that copies `{ claimId, hospitalId, status, amount }` into a `claims-by-hospital` container partitioned by `/hospitalId`.
5. **Tune indexing.** Change the indexing policy to include only `status`, `claimDate` and `hospital/hospitalId`, add a composite index, and compare the RU charge of an insert before and after.

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Cosmos DB is a globally distributed, multi-model NoSQL database; the NoSQL API is the native choice for .NET.
- Account → database → container → item; an item is identified by `id` + partition key.
- The partition key is the most important design decision; it cannot be changed in place.
- Everything costs RUs; provisioned, autoscale and serverless modes; 429 means you exceeded throughput.
- Five consistency levels; Session is the default and fits most apps.
- `CosmosClient` must be a singleton; prefer point reads; scope queries to a partition.
- Transactional batch and stored procedures are atomic only within one logical partition.
- Change feed powers read models, cache invalidation and outbox-style publishing.
- Use Entra ID with data-plane RBAC and disable keys.
- Choose Azure SQL for relational integrity and reporting; Cosmos DB for scale, flexibility and global distribution.

**Cheat sheet**

```bash
az cosmosdb create -n cosmos-claims-dev -g rg-claims-dev --default-consistency-level Session --disable-local-auth true
az cosmosdb sql database create -a cosmos-claims-dev -g rg-claims-dev -n ClaimsDb
az cosmosdb sql container create -a cosmos-claims-dev -g rg-claims-dev -d ClaimsDb -n claims \
  --partition-key-path /policyId --max-throughput 1000
az cosmosdb sql role assignment create -a cosmos-claims-dev -g rg-claims-dev \
  --role-definition-id 00000000-0000-0000-0000-000000000002 --principal-id <id> --scope "/"
```

```csharp
var client = new CosmosClient(endpoint, new DefaultAzureCredential());   // singleton
var c = client.GetContainer("ClaimsDb", "claims");
var r = await c.ReadItemAsync<ClaimDoc>("1002", new PartitionKey("2"));  // point read
await c.UpsertItemAsync(doc, new PartitionKey(doc.policyId));
await c.PatchItemAsync<ClaimDoc>("1002", new PartitionKey("2"), [PatchOperation.Set("/status", "Approved")]);
var q = new QueryDefinition("SELECT * FROM c WHERE c.status = @s").WithParameter("@s", "Pending");
await c.CreateTransactionalBatch(new PartitionKey("2")).CreateItem(a).ReplaceItem("1002", b).ExecuteAsync();
```

**Checklist**

- [ ] Partition key chosen from real access patterns and cardinality
- [ ] Local auth disabled; app uses managed identity with Data Contributor
- [ ] `CosmosClient` registered as a singleton
- [ ] Hot paths use point reads or single-partition queries
- [ ] Indexing policy tuned; composite indexes for multi-property sorts
- [ ] Items kept small; files in Blob Storage
- [ ] Throughput mode chosen (autoscale/serverless) and 429s monitored
- [ ] TTL set for temporary data
- [ ] Private endpoint for production
- [ ] Emulator or a dev account used locally

**Interview questions (short answers)**

1. **What is a Request Unit?** A normalised measure of the CPU, IO and memory cost of an operation; a 1 KB point read is about 1 RU.
2. **Logical vs physical partition?** A logical partition is all items with one partition key value; physical partitions are the servers that hold many logical partitions.
3. **What makes a good partition key?** High cardinality, even spread of storage and requests, and used in most query filters.
4. **What happens when you exceed RU/s?** Requests get HTTP 429 with a retry-after; the SDK retries, then throws.
5. **Provisioned vs autoscale vs serverless?** Fixed RU/s; RU/s scales between 10% and 100% of a max; pay per RU consumed with capacity limits.
6. **Name the five consistency levels.** Strong, bounded staleness, session, consistent prefix, eventual.
7. **Why is Session the default?** It gives read-your-writes for a user at low cost and latency.
8. **Why must `CosmosClient` be a singleton?** It caches connections and metadata; recreating it is slow and exhausts resources.
9. **What is a point read?** Reading by `id` + partition key; the cheapest and fastest operation.
10. **Can you do a transaction across partitions?** No; transactional batch and stored procedures are scoped to one logical partition.
11. **What is the change feed?** An ordered log of changes per partition used for projections, events and integration.
12. **Limits of the EF Core Cosmos provider?** No migrations, no cross-container joins, partition-scoped transactions, limited LINQ translation.
13. **How do you control indexing cost?** Include only queried paths, exclude large fields, add composite indexes for multi-property sort.
14. **Does Azure Contributor give data access?** No; Cosmos NoSQL uses separate data-plane role assignments.
15. **When choose Azure SQL over Cosmos DB?** When you need joins, constraints, ad-hoc reporting and multi-row ACID across the dataset.
