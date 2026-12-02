# Database Sharding & Partitioning

When one database server can no longer hold the data or absorb the writes, you split the data. This page covers vertical vs horizontal partitioning, the main sharding strategies, choosing a shard key, hot partitions, cross-shard queries, resharding, global indexes, unique IDs, SQL Server partitioning vs sharding, Azure SQL and Cosmos DB options, and when not to shard at all.

## 1. Partitioning vs Sharding: The Vocabulary

| Term | Meaning |
| --- | --- |
| **Partitioning** | Splitting a table (or dataset) into smaller pieces. Can happen *inside one server* |
| **Vertical partitioning** | Splitting by **columns** (or by feature/table): different columns or tables live in different places |
| **Horizontal partitioning** | Splitting by **rows**: each piece has the same schema but a subset of rows |
| **Sharding** | Horizontal partitioning **across multiple servers**; each server (shard) owns a subset of rows |
| **Shard key / partition key** | The column(s) whose value decides which shard a row lives on |

```mermaid
graph TD
    T["Claims table: 1 billion rows"]
    T --> V["Vertical: split columns"]
    T --> H["Horizontal: split rows"]
    V --> V1["Claims core: id, status, amount"]
    V --> V2["Claims documents: id, notes, blobs"]
    H --> H1["Shard 1: rows A"]
    H --> H2["Shard 2: rows B"]
    H --> H3["Shard 3: rows C"]
```

**Vertical partitioning** examples:

- Move large, rarely read columns (`Notes NVARCHAR(MAX)`, scanned document bytes) into a side table so the hot table stays narrow and more rows fit per page.
- Split by feature: claims in one database, users/identity in another, audit logs in a third. This is what "database per service" in microservices effectively does (see Microservices vs Monolith).

Vertical partitioning is limited: once a single table (claims) is too big or too write-heavy for one server, only horizontal partitioning helps.

**Why shard?**

- **Storage**: data outgrows the biggest affordable disk/instance.
- **Write throughput**: replicas scale reads (see Database Replication) but every write still goes to one primary. Sharding spreads writes.
- **Locality / compliance**: keep EU data in the EU.
- **Blast radius**: one shard failing affects only its slice of users.

## 2. Sharding Strategies

### 2.1 Range-based sharding

Each shard owns a contiguous range of the key.

```mermaid
graph LR
    R["Router"] -->|"ClaimDate 2024"| S1["Shard 1"]
    R -->|"ClaimDate 2025"| S2["Shard 2"]
    R -->|"ClaimDate 2026"| S3["Shard 3"]
```

- Range scans are cheap (`WHERE ClaimDate BETWEEN ...` hits one or two shards).
- Easy to reason about and to add a new range.
- **Risk:** monotonically increasing keys (dates, identity columns) send **all new writes to the last shard**, creating a hot spot.

### 2.2 Hash-based sharding

`shard = hash(key) % N`. Spreads keys evenly regardless of their natural order.

```mermaid
graph LR
    K["PolicyId"] --> HF["hash(PolicyId) mod 4"]
    HF --> S0["Shard 0"]
    HF --> S1["Shard 1"]
    HF --> S2["Shard 2"]
    HF --> S3["Shard 3"]
```

- Even distribution of data and load (if the key has high cardinality).
- Range queries become scatter-gather: adjacent keys live on different shards.
- **Changing N moves almost every key** with plain modulo. Consistent hashing fixes that (see Consistent Hashing).

### 2.3 Directory / lookup-based sharding

A lookup service maps each key (or key range, or tenant) to a shard.

```mermaid
graph LR
    App["App"] --> D["Shard map: tenant to shard"]
    D --> App
    App --> S1["Shard 1: tenants A, B"]
    App --> S2["Shard 2: tenant C (large)"]
```

- Maximum flexibility: move one tenant to its own shard without touching others.
- The directory is an extra hop and a critical dependency. Cache it aggressively and make it highly available.
- Common in **multi-tenant SaaS** (one shard per big customer, many small customers packed together).

### 2.4 Geo-based sharding

Route by region: Indian patients' claims in an India region, EU in an EU region.

- Low latency for local users; satisfies data residency rules.
- Uneven: regions differ in size. Users who move or travel need special handling.
- Often combined with another strategy inside each region.

### 2.5 Trade-offs

| Strategy | Distribution | Range queries | Adding shards | Extra components | Good for |
| --- | --- | --- | --- | --- | --- |
| Range | Uneven, hot tail risk | Excellent | Easy (split a range) | Range map | Time series with careful key design, ordered scans |
| Hash (modulo) | Even | Poor (scatter) | Painful (most keys move) | None | Uniform key-value lookups, fixed shard count |
| Hash (consistent) | Even with virtual nodes | Poor | ~1/N of keys move | Ring metadata | Elastic clusters, caches, Dynamo-style stores |
| Directory | Whatever you choose | Depends | Very flexible | Lookup service | Multi-tenant SaaS, uneven tenants |
| Geo | By population | Within region | Per region | Geo routing | Residency, latency |

## 3. Choosing a Shard Key

The shard key is the most important and the hardest-to-change decision. Judge candidates on:

1. **Cardinality**: many distinct values, so data can be split finely. `Status` (5 values) is useless; `PolicyId` (millions) is good.
2. **Even distribution**: no single value holds a big share of rows or traffic.
3. **Query patterns**: the most frequent queries should include the shard key so they hit **one** shard.
4. **Growth pattern**: avoid keys where all new writes go to one place (monotonic dates/IDs with range sharding).
5. **Transactions**: rows updated together should share a shard key so the transaction stays local.

### Example: sharding a claims table

| Candidate key | Cardinality | Distribution | Query fit | Verdict |
| --- | --- | --- | --- | --- |
| `ClaimId` | Very high | Even (hashed) | Great for "get claim 1007"; bad for "all claims of policy POL-1001" (scatter) | Fine for pure lookups, poor for lists |
| `PolicyId` | High | Mostly even; a family floater policy has a handful of claims, nothing huge | "All claims for my policy" and claim submission hit one shard; claim + policy + members co-located | **Usually the best choice** for a member-facing claims system |
| `HospitalId` | Medium (thousands) | Skewed: a big city hospital has 100x the claims of a clinic | Great for the hospital portal ("my pending claims"); terrible hot partitions | Risky; use only with sub-partitioning |
| `ClaimDate` (range) | High | All of today's writes hit one shard | Good for reports by month | Bad as the primary key for an OLTP system; fine for archive/analytics partitions |
| `PatientId` | High | Even | Good for patient history | Reasonable, but claims are owned by a policy, so `PolicyId` fits transactions better |

Typical answer: **shard by `PolicyId` (hashed)**, and serve the hospital portal's "claims by hospital" view from a **secondary index or a read model** (search index, see Search Systems, or a CQRS projection, see Event-Driven Architecture, CQRS & Event Sourcing).

**Compound keys** help: `HospitalId + month` splits a big hospital across many partitions while keeping each month's queries local.

## 4. Hot Partitions and the Celebrity Problem

A **hot partition** is one shard receiving far more traffic than others, so it saturates while the rest idle. Causes:

- Skewed data: one tenant/hospital/user is huge.
- Skewed access: a celebrity's post, a viral product, a flash sale item.
- Monotonic keys with range sharding: everyone writes "now".

**Fixes:**

| Fix | How | Cost |
| --- | --- | --- |
| Better key | Hash instead of range, or add a high-cardinality component | Migration |
| Key salting / suffixing | Write to `celebrityId#0..9` (10 sub-keys), read all 10 and merge | Reads become fan-out |
| Dedicated shard | Directory maps the whale tenant to its own shard | Operational work |
| Caching | Put hot reads in Redis/CDN in front (see Caching) | Staleness |
| Write buffering | Queue and batch counter updates (likes, views) | Delay |
| Split the hot range | Range stores (Bigtable, CockroachDB, Spanner) split automatically | Needs supporting DB |

```text
Salting example: hospital H-1 produces 40% of claim writes.
  Partition key = "H-1#" + (ClaimId % 8)   -> 8 sub-partitions
  Each sub-partition gets 40% / 8 = 5% of writes
  Query "all pending claims at H-1" = 8 parallel queries, merged in the app
```

## 5. Cross-Shard Queries and Joins

Queries that include the shard key are routed to one shard. Queries that don't must go to **all shards**: **scatter-gather**.

```mermaid
sequenceDiagram
    participant C as Client
    participant R as Query router
    participant S1 as Shard 1
    participant S2 as Shard 2
    participant S3 as Shard 3
    C->>R: top 20 pending claims by amount
    par fan out
        R->>S1: top 20 pending
        R->>S2: top 20 pending
        R->>S3: top 20 pending
    end
    S1-->>R: 20 rows
    S2-->>R: 20 rows
    S3-->>R: 20 rows
    R-->>C: merge, sort, take 20
```

Costs of scatter-gather:

- Latency = the **slowest** shard (tail latency grows with shard count).
- Load: every shard does work for every such query.
- Pagination and sorting get complicated (each shard must return `offset + limit` rows; deep pages are expensive).

**Joins across shards** are worse. Options:

- **Co-locate** related data with the same shard key (claims and claim line items both keyed by `PolicyId`).
- **Replicate small reference tables** (hospitals, procedure codes) to every shard.
- **Denormalise**: store `HospitalName` on the claim row.
- **Application-side join**: fetch from both, join in code (fine for small result sets).
- **Separate read store**: stream changes into a data warehouse or search index for cross-cutting queries.

**Cross-shard transactions** need two-phase commit or a saga (see Distributed Transactions: Saga & Outbox). Design the key so most transactions stay on one shard.

## 6. Resharding and Rebalancing

Eventually a shard gets too big or you need more shards. Moving data while serving traffic is the hard part.

**Why `hash % N` hurts:**

```text
Going from N = 4 to N = 5 shards with hash % N:
  A key stays put only if hash % 4 == hash % 5.
  Over a cycle of lcm(4, 5) = 20 hash values, that holds for 0,1,2,3 -> 4 of 20.
  So ~80% of keys move. (In general ~ 1 - 1/(N+1) of keys move.)
With consistent hashing, only ~1/5 = 20% move (the share the new node takes).
```

**Techniques:**

- **Consistent hashing** with virtual nodes: adding a node takes small slices from many nodes (see Consistent Hashing).
- **Fixed number of logical shards (virtual shards)**: create, say, 1,024 logical partitions up front and map them to a few physical servers. Rebalancing = moving whole logical partitions to a new server and updating the map. Keys never change logical partition. Used by Elasticsearch (fixed primary shards), Couchbase (vBuckets), Redis Cluster (16,384 hash slots).
- **Split on demand**: range-based stores split a range when it grows (Bigtable, HBase, CockroachDB, Spanner, MongoDB chunks).

```mermaid
graph LR
    subgraph Logical["1024 logical partitions"]
        P1["p0 to p511"]
        P2["p512 to p1023"]
    end
    P1 --> DB1["Server A"]
    P2 --> DB2["Server B"]
    P2 -.->|"move p768 to p1023"| DB3["Server C (new)"]
```

**Online migration steps** (simplified): copy data for the moving partition in the background, then stream ongoing changes (CDC), briefly block or dual-write the moving range, flip the routing map, verify, then delete the old copy.

## 7. Secondary Indexes in a Sharded Database

Primary-key lookups route to one shard. What about `WHERE HospitalId = 42` when you sharded by `PolicyId`?

| Approach | How it works | Writes | Reads |
| --- | --- | --- | --- |
| **Local index** (document-partitioned) | Each shard indexes its own rows | Cheap, same shard, same transaction | Scatter-gather to all shards |
| **Global index** (term-partitioned) | A separate index, itself sharded by the indexed value (`HospitalId`) | Write touches another shard; usually updated **asynchronously** | One index shard, then fetch rows |

Examples: Cassandra and MongoDB secondary indexes are local; DynamoDB Global Secondary Indexes are global and eventually consistent; Cosmos DB indexes within each partition and fans out queries without the partition key. More in Indexing & Storage Engines.

## 8. Unique IDs Across Shards

An `IDENTITY` column only guarantees uniqueness inside one database. Options:

| Option | Pros | Cons |
| --- | --- | --- |
| UUID/GUID v4 | No coordination | 16 bytes, random so B-tree inserts fragment |
| UUID v7 / sequential GUID | Time-ordered, no coordination | Still 16 bytes |
| Snowflake-style 64-bit ID | Time-ordered, compact, shard/worker bits inside | Needs worker ID assignment and clock care |
| Per-shard ranges (shard 1 uses 1..1e9) | Simple | Manual capacity planning |
| Central ticket server / sequence | Simple, dense | Bottleneck and SPOF unless batched (hand out blocks of 1,000) |
| Embed shard ID in key (`03-000123`) | Routing info in the ID itself | Ties key to topology |

```text
Snowflake layout (64 bits):
  1 bit sign | 41 bits ms timestamp | 10 bits worker | 12 bits sequence
  41 bits of ms  ~ 2^41 / (1000*3600*24*365) ~ 69.7 years
  12 bits seq    = 4,096 IDs per ms per worker ~ 4 million per second per worker
  10 bits worker = 1,024 workers
```

## 9. SQL Server Table Partitioning vs Sharding

SQL Server **table partitioning** splits one table into partitions inside **one database on one server**, using a partition function and scheme.

```sql
CREATE PARTITION FUNCTION pfClaimYear (date)
    AS RANGE RIGHT FOR VALUES ('2024-01-01', '2025-01-01', '2026-01-01');

CREATE PARTITION SCHEME psClaimYear
    AS PARTITION pfClaimYear ALL TO ([PRIMARY]);

CREATE TABLE dbo.ClaimArchive (
    ClaimId   bigint       NOT NULL,
    ClaimDate date         NOT NULL,
    Amount    decimal(12,2) NOT NULL,
    CONSTRAINT PK_ClaimArchive PRIMARY KEY (ClaimId, ClaimDate)
) ON psClaimYear (ClaimDate);
```

| | Table partitioning | Sharding |
| --- | --- | --- |
| Servers | One | Many |
| Scales CPU/RAM/write throughput | No | Yes |
| Main benefits | Partition elimination, fast archiving (`SWITCH`), per-partition index maintenance | Capacity and write scale-out |
| Transactions and joins | Normal | Cross-shard is hard |
| App changes | None | Routing logic or a sharding layer |

Use partitioning for **manageability of large tables** (sliding window of years). Use sharding when **one server is not enough**. The "Indexes" page in the SQL section covers how partitioned indexes are aligned.

## 10. Managed Options on Azure (and Equivalents)

Check current docs for limits; they change often.

- **Azure SQL Database Hyperscale**: a single database with storage scaled out (up to around 100 TB at the time of writing) and read replicas. Often removes the need to shard for storage, though writes still go through one primary compute node.
- **Azure SQL elastic pools**: many databases sharing a pool of compute; good for **database-per-tenant** sharding. The Elastic Database client library provides a **shard map manager** (directory-based routing) for .NET.
- **Azure Cosmos DB**: you choose a **partition key** per container; Cosmos hashes it to physical partitions and splits them automatically. Each logical partition (all items with one key value) has a size cap (20 GB at the time of writing) and each physical partition has a throughput ceiling, so a high-cardinality key such as `/policyId` matters. Hierarchical partition keys (e.g. `/tenantId` then `/policyId`) help with big tenants.
- **Equivalents**: PostgreSQL with Citus, Vitess for MySQL, MongoDB sharded clusters, Cassandra/DynamoDB (partitioning built in), CockroachDB/Spanner/YugabyteDB (automatic range splitting with distributed SQL).

```mermaid
graph TD
    App["Claims API"] --> SMM["Shard map manager"]
    SMM --> P["Elastic pool"]
    P --> T1["DB tenant: Insurer A"]
    P --> T2["DB tenant: Insurer B"]
    App --> BIG["Dedicated DB: Insurer C (large)"]
```

## 11. When NOT to Shard

Sharding is a one-way door that adds permanent complexity. Exhaust these first:

1. **Optimise queries and indexes** (see "Query Performance & Execution Plans" and "Indexes" in the SQL section).
2. **Scale up**: a large modern server handles tens of thousands of transactions per second and many TB.
3. **Read replicas** for read-heavy load (see Database Replication).
4. **Caching** (see Caching).
5. **Archive old data**: move closed claims older than N years to cheaper storage or a partitioned archive table.
6. **Vertical partitioning / split by service**: different databases for different domains.
7. **Managed scale-out storage** (Hyperscale, Aurora) before application-level sharding.

```text
Do we need to shard the claims table?
  10 million claims/year, ~2 KB per row incl. indexes
  10e6 * 2 KB = 20 GB/year -> 10 years = 200 GB    -> one server is fine
  Peak writes: 10e6 / (365 * 86,400) ~ 0.32/s avg; x 10 peak ~ 3/s -> trivial
Conclusion: no sharding; index well, add a read replica for reports.
```

Shard when data size, write throughput, or residency genuinely require it, and design the key around your top queries.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Partitioning splits data; sharding is horizontal partitioning across servers.
- Replication scales reads; sharding scales writes and storage. Real systems use both (each shard is replicated).
- The shard key decides everything: distribution, which queries are cheap, and which transactions stay local.
- Range sharding is good for scans but creates hot tails with monotonic keys; hash sharding distributes evenly but kills range queries.
- Queries without the shard key become scatter-gather, which costs latency and load on every shard.
- Plan for resharding from day one: logical/virtual shards or consistent hashing.
- Use global IDs (Snowflake, UUID v7) rather than per-database identity columns.
- Do not shard until simpler options are exhausted.

**Cheat sheet**

```text
Vertical partition  = split columns/tables     Horizontal = split rows
Sharding            = horizontal across servers
Range   -> good scans, hot tail risk
Hash    -> even spread, scatter for ranges, hash % N moves ~all keys on resize
Directory -> flexible, extra lookup hop       Geo -> residency + latency
Good shard key: high cardinality, even load, in most queries, non-monotonic
Hot key fixes: salt (key#0..9), dedicated shard, cache, batch writes
Cross-shard: co-locate, replicate reference data, denormalise, read model
Rebalance: fixed logical partitions (e.g. 1024) mapped to servers
IDs: Snowflake = 41 ts + 10 worker + 12 seq
Before sharding: index, scale up, replicas, cache, archive, Hyperscale
```

**Checklist**

- [ ] Explain vertical vs horizontal partitioning with an example
- [ ] Compare range, hash, directory and geo sharding in a table
- [ ] Pick and justify a shard key for a claims table
- [ ] Describe a hot partition and two ways to fix it
- [ ] Draw a scatter-gather query and explain its costs
- [ ] Calculate how many keys move with `hash % N` when N changes
- [ ] Explain logical (virtual) shards for rebalancing
- [ ] Compare local vs global secondary indexes
- [ ] Explain SQL Server table partitioning vs sharding
- [ ] List what to try before sharding

**Interview questions (short answers)**

1. **What is the difference between partitioning and sharding?** Partitioning splits data into pieces (possibly on one server); sharding is horizontal partitioning where each piece lives on a different server.
2. **Vertical vs horizontal partitioning?** Vertical splits columns or tables; horizontal splits rows with the same schema.
3. **Why shard instead of adding replicas?** Replicas only scale reads; every write still hits one primary. Sharding spreads writes and storage.
4. **What makes a good shard key?** High cardinality, even distribution of data and traffic, present in most queries, and not monotonically increasing.
5. **Range vs hash sharding?** Range keeps order (fast range scans) but risks hot spots; hash spreads load evenly but range queries hit all shards.
6. **What is a hot partition and how do you fix it?** One shard gets disproportionate traffic. Fix with a better key, salting, a dedicated shard, caching, or batching writes.
7. **How do you query data without the shard key?** Scatter-gather to all shards, a global secondary index, or a separate read model such as a search index.
8. **How do you join across shards?** Avoid it: co-locate related data, replicate small reference tables, denormalise, or join in the application.
9. **Why is `hash % N` bad for resizing?** Changing N remaps most keys (about 80% going from 4 to 5), forcing a massive data move.
10. **What are virtual shards?** Many fixed logical partitions mapped to fewer physical servers; rebalancing moves whole logical partitions and updates a map.
11. **How do you generate unique IDs across shards?** UUIDs (v7 for ordering), Snowflake-style IDs, per-shard ranges, or a batched ticket server.
12. **Local vs global secondary index?** Local is per shard (cheap writes, scatter reads); global is partitioned by the indexed value (one-shard reads, cross-shard often async writes).
13. **Is SQL Server table partitioning the same as sharding?** No. It splits a table within one server for manageability and partition elimination; it does not add capacity.
14. **How would you shard a multi-tenant SaaS database?** Directory-based: small tenants share databases (e.g. elastic pool), large tenants get dedicated shards, with a shard map for routing.
15. **When should you not shard?** When indexing, scaling up, replicas, caching, archiving or managed scale-out storage can meet the need; sharding adds permanent complexity.
