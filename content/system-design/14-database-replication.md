# Database Replication

Replication keeps copies of the same data on several machines so the system survives failures, serves more reads and sits closer to users. This page covers leader-follower replication (synchronous, asynchronous, semi-synchronous), replication lag and its fixes, failover and split brain, multi-leader and leaderless replication, SQL Server Always On and Azure SQL geo-replication, routing reads to replicas in .NET, and a comparison of the approaches.

## 1. Why Replicate

| Goal | How replication helps | Example |
| --- | --- | --- |
| **High availability** | If the primary dies, a replica takes over | Hardware failure, zone outage, patching without downtime |
| **Read scaling** | Spread read queries across replicas | Reports and dashboards on a replica, not the primary |
| **Geo-latency** | Replicas near users serve local reads | Users in Europe read from an EU replica |
| **Disaster recovery** | A copy in another region survives a regional outage | Failover group to a paired region |
| **Isolation of workloads** | Analytics, backups and ETL run on a replica | Nightly exports do not slow down checkout |

Replication is **not a backup**: a bad `DELETE` or ransomware encryption replicates instantly. Keep point-in-time backups as well (see Security, Backup & Restore in the SQL section).

Key measures: **RPO** (recovery point objective: how much data you can lose) and **RTO** (recovery time objective: how long you can be down). Synchronous replication can give RPO = 0; asynchronous gives RPO = replication lag.

## 2. Leader-Follower (Primary-Replica) Replication

One node, the **leader** (primary), accepts all writes. It records changes in a log (SQL Server transaction log, PostgreSQL WAL, MySQL binlog) and ships them to **followers** (replicas, secondaries), which replay them. Reads can go to the leader or followers.

```mermaid
graph LR
    APP["App"] -->|"writes"| L["Leader"]
    APP -->|"reads"| F1["Follower 1"]
    APP -->|"reads"| F2["Follower 2"]
    L -->|"log stream"| F1
    L -->|"log stream"| F2
```

### Synchronous vs asynchronous vs semi-synchronous

```mermaid
sequenceDiagram
    participant C as Client
    participant L as Leader
    participant F1 as Sync follower
    participant F2 as Async follower
    C->>L: COMMIT
    L->>F1: log record
    F1-->>L: hardened
    L-->>C: commit OK
    L->>F2: log record (later)
```

| Mode | Leader acknowledges commit when… | Durability on leader failure | Write latency | Availability risk |
| --- | --- | --- | --- | --- |
| **Synchronous** | All (or the designated) followers have durably written the change | No data loss (RPO 0) | Adds a round trip to the follower on every commit | If a sync follower is slow or down, writes stall (unless it is dropped from sync set) |
| **Asynchronous** | Leader has written locally; followers catch up later | Recent commits may be lost (RPO = lag) | Lowest | Leader keeps working if followers fail |
| **Semi-synchronous** | At least one follower (of several) has received the change | No loss if that follower survives | One round trip to the fastest follower | Falls back to async on timeout in some systems (MySQL) |

Common setup: **one synchronous replica in another availability zone** (zero data loss for zone failures) plus **asynchronous replicas in another region** (DR and geo reads without cross-region latency on every commit).

```text
Cost of synchronous replication across distance
  Same zone:            ~0.2-0.5 ms extra per commit
  Across zones:         ~1-2 ms extra per commit
  Across regions (EU-US) ~80 ms extra per commit
  A transaction doing 10 sequential commits cross-region: 10 x 80 ms = 800 ms extra
  -> cross-region replication is almost always asynchronous
```

**How followers are added**: take a consistent snapshot (backup) of the leader, restore it on the new follower, then replay the log from the snapshot's position (LSN) onwards.

## 3. Replication Lag Problems and Fixes

With asynchronous followers, a follower may be milliseconds to minutes behind. Usually it is sub-second, but under heavy write load, long transactions, network issues or a slow replica it grows.

### Problem 1: reading your own writes

```mermaid
sequenceDiagram
    participant U as User
    participant L as Leader
    participant F as Follower (lagging)
    U->>L: UPDATE profile name = 'Asha K'
    L-->>U: OK
    U->>F: SELECT profile
    F-->>U: name = 'Asha' (old!)
```

Fixes for **read-your-writes**:

- Read data the user can edit (their own profile, their claim) **from the leader**.
- After a write, route that user's reads to the leader for a short window (e.g. 10-30 s) using a cookie or a cache flag.
- Track the write's position (LSN / timestamp) and read from a follower only if it has replayed at least that far; otherwise use the leader.
- Return the updated entity in the write response so the UI does not need to re-read.

### Problem 2: monotonic reads (going back in time)

```text
t1  user reads from follower A (lag 0.1 s) -> sees comment #42
t2  user refreshes, load balancer picks follower B (lag 5 s) -> comment #42 is gone
```

Fix: route each user to the **same replica** (hash of user id), or remember the highest LSN seen and avoid replicas behind it.

### Problem 3: consistent prefix (causality)

On partitioned or multi-leader systems, an answer can arrive before its question. Fix: write causally related data to the same partition, or track dependencies (see Consistency Models).

### Monitoring lag

- SQL Server: `sys.dm_hadr_database_replica_states` (log send queue, redo queue, `last_commit_time`); Azure SQL: replication lag metrics for geo-secondaries.
- PostgreSQL: `pg_stat_replication` (`replay_lag`); MySQL: `Seconds_Behind_Source`.
- Alert when lag exceeds what the application tolerates; take lagging replicas out of the read pool.

## 4. Failover

When the leader fails, a follower must be promoted.

**Steps**

1. **Detect failure**: missed heartbeats or health checks for a timeout (e.g. 10-30 s). Too short causes needless failovers; too long extends downtime.
2. **Choose a new leader**: usually the most up-to-date follower (least data loss), via consensus among nodes or a witness/quorum.
3. **Reconfigure**: clients and other followers switch to the new leader (DNS / listener update, connection string via a listener name, service discovery).
4. **Old leader returns**: it must rejoin as a follower and discard writes that were never replicated.

| | Automatic failover | Manual failover |
| --- | --- | --- |
| RTO | Seconds to a minute | Minutes to hours (someone must decide) |
| Risk | False positives under network blips; possible data loss with async replicas | Slower, human error under pressure |
| Typical use | Within a region (synchronous replicas, zero data loss) | Cross-region DR where data loss and dependencies need a human decision; or automatic with a grace period |

### Split brain

If the old leader is still alive but cut off (network partition), and a new leader is elected, **two nodes accept writes**: data diverges and is very hard to reconcile.

```mermaid
graph LR
    subgraph "Partition A"
      L1["Old leader: still accepts writes"]
      C1["Some clients"]
    end
    subgraph "Partition B"
      L2["New leader: promoted"]
      C2["Other clients"]
    end
    C1 --> L1
    C2 --> L2
```

**Preventions**

- **Quorum**: a node may act as leader only while it can reach a majority of voters (nodes plus a witness: file share witness, cloud witness). The minority side steps down.
- **Fencing**: stop the old leader from writing: power it off (STONITH: "shoot the other node in the head"), revoke its storage access, or use **fencing tokens**: each new leader gets a higher epoch number and storage rejects writes with an older epoch (see Distributed Coordination).
- **Leases**: leadership expires unless renewed; the old leader stops writing when its lease expires, before a new leader can be elected.

**Other failover pitfalls**: lost async writes (and things that depended on them, such as IDs already handed to other systems or cache entries), clients holding connections to the old leader, and failing back too eagerly. Practise failovers regularly (game days).

## 5. Multi-Leader Replication

More than one node accepts writes; each leader replicates to the others asynchronously. Typical: **one leader per region** so users write locally.

```mermaid
graph LR
    U1["EU users"] --> LE["Leader EU"]
    U2["US users"] --> LU["Leader US"]
    LE <-->|"async, both directions"| LU
```

**Benefits**: low write latency in every region, regions keep working if the link between them fails, offline-capable clients (each device is a "leader": calendar and notes apps).

**The big problem: write conflicts.** Two regions update the same record concurrently; neither knew about the other.

```text
EU: UPDATE Claims SET Status='Approved' WHERE ClaimId=1007   (10:00:00.100)
US: UPDATE Claims SET Status='Rejected' WHERE ClaimId=1007   (10:00:00.130)
Both succeed locally. After replication, which wins?
```

**Conflict handling** (see Consistency Models for details):

- **Avoid conflicts**: give every record a **home region** and route its writes there (claims for Indian policies are written in the India region). The most practical strategy.
- **Last-write-wins** by timestamp: simple, but silently loses one update and depends on clocks.
- **Merge**: CRDTs or application-defined merge (union of sets, sum of counters).
- **Record and surface conflicts** for a human or later process (Cosmos DB conflict feed for custom resolution).

Products: Cosmos DB multi-region writes, DynamoDB global tables, Cassandra multi-DC, PostgreSQL BDR/pgEdge, SQL Server peer-to-peer and merge replication (complex; rarely chosen for new designs).

## 6. Leaderless Replication (Dynamo-Style)

No leader: clients (or a coordinator node) send each write to several replicas and read from several replicas. Used by Amazon's original Dynamo, Cassandra, ScyllaDB and Riak.

```mermaid
sequenceDiagram
    participant C as Coordinator
    participant A as Replica A
    participant B as Replica B
    participant D as Replica D (down)
    C->>A: write v2
    C->>B: write v2
    C->>D: write v2 (fails)
    A-->>C: ack
    B-->>C: ack
    Note over C: W=2 of N=3 reached, success
```

**Quorums**: with N replicas, W write acknowledgements and R read responses, **W + R > N** means read and write sets overlap, so a read sees at least one up-to-date copy (choose the newest by version). Typical: N = 3, W = 2, R = 2. Quorum math is in Consistency Models.

**Keeping replicas in sync**

- **Read repair**: when a read gets different versions from replicas, the coordinator writes the newest version back to the stale ones.
- **Anti-entropy**: a background process compares replicas (using Merkle trees to find differing ranges cheaply) and copies missing data.
- **Hinted handoff**: if a target replica is down, another node stores the write with a "hint" and forwards it when the replica returns. With **sloppy quorums**, those hinted writes count towards W, which improves availability but weakens the W + R > N guarantee until the hints are delivered.

**Trade-offs**: very high availability and no failover step (no leader to lose), tunable consistency per request, but conflicts from concurrent writes (resolved with LWW or version vectors), and no multi-key transactions.

## 7. SQL Server and Azure SQL

Product features and limits change; check current docs.

### SQL Server Always On availability groups

- A group of databases replicated from a **primary replica** to up to several **secondary replicas** (the maximum count depends on version and edition).
- Each secondary is **synchronous-commit** (no data loss, used for automatic failover, typically within a data centre or across nearby zones) or **asynchronous-commit** (DR in a remote site, manual or forced failover with possible data loss).
- **Readable secondaries** serve read-only queries, reports and backups.
- An **availability group listener** (virtual network name) gives clients one name that always points at the current primary.
- **Read-only routing**: connections that declare `ApplicationIntent=ReadOnly` through the listener are redirected to a readable secondary.
- Built on Windows Server Failover Clustering (or Pacemaker on Linux) with quorum and witness to avoid split brain.

### Azure SQL Database

- **Built-in high availability**: each database has replicas managed by the platform (Business Critical / Premium tiers use an Always On-style cluster with local replicas; zone redundancy is an option). No setup needed.
- **Read scale-out**: on Premium, Business Critical and Hyperscale, a read-only replica can serve queries using `ApplicationIntent=ReadOnly` at no extra charge (tier-dependent, check docs).
- **Active geo-replication**: up to several readable secondaries in other regions, asynchronous; per-database failover started by you.
- **Failover groups**: replicate a group of databases to a secondary server in another region and provide two stable endpoints: a **read-write listener** (`<fog-name>.database.windows.net`) that always points at the primary, and a **read-only listener** (`<fog-name>.secondary.database.windows.net`) that points at the secondary. Failover can be automatic (with a grace period, which accepts possible data loss) or manual.

```mermaid
graph LR
    APP["Claims API"] -->|"read-write listener"| P["Primary: Central India"]
    APP -->|"read-only listener"| S["Geo-secondary: South India"]
    P -->|"async geo-replication"| S
    P --- HA["Local HA replicas (sync, managed)"]
```

Other platforms: PostgreSQL streaming replication with Patroni for failover, Azure Database for PostgreSQL / MySQL read replicas and HA, Amazon RDS Multi-AZ (sync standby) and read replicas (async), Aurora (shared storage with up to 15 read replicas).

## 8. Routing Reads to Replicas in .NET

**Connection strings**

```json
{
  "ConnectionStrings": {
    "ClaimsWrite": "Server=tcp:claims-fog.database.windows.net;Database=Claims;Authentication=Active Directory Default;Encrypt=True;",
    "ClaimsRead":  "Server=tcp:claims-fog.database.windows.net;Database=Claims;Authentication=Active Directory Default;Encrypt=True;ApplicationIntent=ReadOnly;"
  }
}
```

`ApplicationIntent=ReadOnly` asks SQL Server / Azure SQL to route the connection to a readable replica (via the AG listener's read-only routing or Azure SQL read scale-out). For a geo-secondary, use the failover group's read-only listener instead.

**Two DbContexts (or two registrations)**

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsWrite")));

builder.Services.AddDbContext<ClaimsReadDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsRead"))
     .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));

// ClaimsReadDbContext derives from ClaimsDbContext and is used only for queries
public class ClaimsReadDbContext(DbContextOptions<ClaimsReadDbContext> options)
    : ClaimsDbContext(options)
{
    public override int SaveChanges() =>
        throw new InvalidOperationException("Read-only context");
    public override Task<int> SaveChangesAsync(CancellationToken ct = default) =>
        throw new InvalidOperationException("Read-only context");
}
```

(For the derived context to accept its own options type, give `ClaimsDbContext` a protected constructor that takes the non-generic `DbContextOptions`.)

**Which queries go where**

| Query | Connection | Why |
| --- | --- | --- |
| Approve or update a claim | Write (primary) | Must be on the leader; uses `RowVersion` concurrency |
| "My claims" right after submitting | Write (primary) | Read-your-writes |
| Claim search list, dashboards, reports | Read replica | Tolerates seconds of lag; offloads primary |
| Exports and analytics | Read replica (or a separate analytics store) | Long-running queries isolated from OLTP |
| Validation before a state change ("is this claim still UnderReview?") | Primary | Stale reads would allow invalid transitions |

This split is a light form of CQRS (see Event-Driven Architecture, CQRS & Event Sourcing). Dapper and ADO.NET work the same way: open the connection with the appropriate connection string.

## 9. Comparison

| Aspect | Single leader (sync) | Single leader (async) | Multi-leader | Leaderless |
| --- | --- | --- | --- | --- |
| Writes accepted by | One node | One node | Several leaders | Any replica (quorum) |
| Write latency | Higher (waits for follower) | Low | Low, local per region | Low to medium (W acks) |
| Data loss on leader failure | None | Up to replication lag | Up to lag per leader | None if W acks survive |
| Read consistency | Strong on leader; followers nearly current | Followers stale by lag | Eventual; conflicts possible | Tunable via R, W |
| Conflicts | None | None | Yes, must resolve | Yes, concurrent writes |
| Failover | Needed, quick, no loss | Needed, possible loss | Other leaders continue | Not needed |
| Multi-region writes | No | No | Yes | Yes |
| Complexity | Low | Low | High | Medium to high |
| Examples | SQL Server AG sync, RDS Multi-AZ | Read replicas, geo-replication | Cosmos DB multi-region writes, DynamoDB global tables | Cassandra, ScyllaDB, Riak |

**Rule of thumb**: single-leader with a synchronous standby in-region and asynchronous replicas for reads and DR covers most business systems. Reach for multi-leader or leaderless when you need writes in several regions or extreme write availability, and design conflict handling up front.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Replicate for availability, read scaling, geo-latency and disaster recovery; replication is not a backup.
- Leader-follower: one writer, followers replay the log; sync gives RPO 0 at the cost of latency, async is fast but can lose recent writes.
- Common pattern: sync replica in another zone, async replicas in another region.
- Replication lag causes stale reads; fix with read-your-writes routing, sticky replicas for monotonic reads, and LSN tracking.
- Failover needs failure detection, leader choice and client redirection; prevent split brain with quorum, leases and fencing.
- Multi-leader allows local writes in each region but creates conflicts; prefer a home region per record.
- Leaderless uses quorums with read repair, anti-entropy and hinted handoff.
- SQL Server: Always On AGs with listeners and read-only routing; Azure SQL: built-in HA, read scale-out, geo-replication and failover groups.
- In .NET, use a separate read connection string with `ApplicationIntent=ReadOnly` and send only lag-tolerant queries to it.

**Cheat sheet**

```text
Why: HA, read scale, geo-latency, DR, workload isolation   (not a backup!)
RPO = data you can lose; RTO = time to recover

Leader-follower
  sync       RPO 0, + follower RTT per commit, writes stall if follower stuck
  async      RPO = lag, fastest, followers stale
  semi-sync  at least one follower has it
  pattern    sync in-region (zones) + async cross-region

Lag fixes
  read-your-writes  read own data from leader / after write / LSN check
  monotonic reads   pin user to one replica
  consistent prefix related writes to same partition

Failover: detect -> elect most up-to-date -> redirect clients -> demote old leader
Split brain: quorum + witness, leases, fencing tokens, STONITH

Multi-leader: local writes, conflicts (home region, LWW, CRDT, merge)
Leaderless: W + R > N, read repair, anti-entropy (Merkle trees), hinted handoff

SQL Server AG: sync/async secondaries, listener, readable secondaries, ApplicationIntent=ReadOnly
Azure SQL: built-in HA, read scale-out, geo-replication, failover group listeners
.NET: ClaimsWrite + ClaimsRead connection strings, read-only DbContext
```

**Checklist**

- [ ] Explain the goals of replication and why it is not a backup
- [ ] Compare synchronous, asynchronous and semi-synchronous replication with RPO and latency
- [ ] Describe read-your-writes and monotonic-read anomalies and their fixes
- [ ] Walk through a failover and explain split brain and fencing
- [ ] Explain multi-leader conflicts and the home-region strategy
- [ ] Explain quorums, read repair and hinted handoff in leaderless systems
- [ ] Describe SQL Server AG listeners and Azure SQL failover groups
- [ ] Configure a read-only connection string and decide which queries use it
- [ ] Choose a replication topology for a two-region system

**Interview questions (short answers)**

1. **Why replicate a database?** For high availability, read scaling, lower latency near users, disaster recovery and isolating heavy read workloads.
2. **Synchronous vs asynchronous replication?** Synchronous waits for the follower before confirming a commit (no data loss, slower); asynchronous confirms immediately (faster, may lose recent writes on failover).
3. **What is replication lag?** The delay between a commit on the leader and its application on a follower.
4. **How do you guarantee read-your-writes with async replicas?** Read the user's own data from the leader, or after a write route their reads to the leader briefly, or read from a replica only if it has reached the write's LSN.
5. **What is split brain?** Two nodes both believing they are the leader and accepting writes after a partition, causing divergent data.
6. **How do you prevent split brain?** Require a quorum (with a witness) to be leader, use leases, and fence the old leader with STONITH or fencing tokens.
7. **Automatic or manual failover?** Automatic within a region with synchronous replicas; often manual or automatic-with-grace-period across regions because async failover can lose data.
8. **What problem does multi-leader replication introduce?** Write conflicts when the same record is updated in different leaders concurrently.
9. **How do you avoid multi-leader conflicts?** Assign each record a home region so all its writes go to one leader; otherwise use LWW, CRDTs or custom merges.
10. **What is hinted handoff?** A node temporarily stores writes meant for a down replica and delivers them when it recovers.
11. **What is read repair?** During a read, the coordinator detects stale replicas and writes the newest version back to them.
12. **What does `ApplicationIntent=ReadOnly` do?** It tells SQL Server or Azure SQL the connection is read-only so it can be routed to a readable secondary replica.
13. **What is an Azure SQL failover group?** Geo-replication of a group of databases with read-write and read-only listener endpoints that follow the primary across failovers.
14. **Is a replica a backup?** No; deletes and corruption replicate too. Keep point-in-time backups.
15. **Which reads must stay on the primary?** Reads that validate a state change, reads right after the user's own write, and anything where stale data causes wrong decisions.
