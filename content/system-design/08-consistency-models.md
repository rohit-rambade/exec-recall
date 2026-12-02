# Consistency Models

A consistency model is the contract a data store gives you about what a read can return after writes, especially when data is replicated. This page covers strong (linearizable), sequential, causal and eventual consistency with timelines, session guarantees, quorum reads and writes, conflict resolution, Cosmos DB's five levels as a concrete example, and how to pick a model per feature.

## 1. Why Consistency Models Exist

With one database on one machine, a read after a write sees that write. Once data is **replicated** (see Database Replication) or **partitioned** (see Database Sharding & Partitioning), copies can disagree for a while. A consistency model answers: *"If client A writes x = 2, when and where will client B see 2 instead of 1?"*

- Stronger models are easier to program against but cost **latency** (coordination between replicas) and **availability** during partitions (see CAP Theorem & PACELC).
- Weaker models are faster and stay available, but the application must tolerate stale or out-of-order reads.

```mermaid
graph LR
    S["Strong / Linearizable"] --> Q["Sequential"]
    Q --> C["Causal"]
    C --> SS["Session guarantees"]
    SS --> E["Eventual"]
```

Left is strongest (most coordination, highest latency); right is weakest (least coordination, lowest latency). Every model on the left also satisfies the ones to its right.

| Model | Promise in one line | Typical cost |
| --- | --- | --- |
| Strong (linearizable) | Every read sees the latest completed write, as if there were one copy | Cross-replica coordination on every write and read; unavailable under partition |
| Sequential | All clients see operations in the same order, consistent with each client's program order, but not necessarily real-time order | Global ordering, still expensive |
| Causal | Operations that are causally related are seen in the same order by everyone; concurrent ones may differ | Track dependencies (vector clocks, session tokens) |
| Eventual | If writes stop, all replicas converge eventually; no ordering promise in between | Cheapest, always available |

## 2. Strong Consistency (Linearizability)

**Linearizability** means the system behaves as if there is a single copy of the data and every operation takes effect atomically at some instant between its start and its end. Once a write completes, every later read (in real time) returns it or something newer.

```text
Time  ------------------------------------------------------------>
Client A:  [ write x=2 ........ ok ]
Client B:                              [ read x -> 2 ]   (must see 2)
Client C:          [ read x -> 1 or 2 ]                  (overlaps the write: either is fine)
Client D:                                    [ read x -> 2 ]   (once anyone saw 2, nobody may see 1 again)
```

The key rule is the last line: once **any** reader has observed the new value, no later reader may observe the old one. That is what rules out "flip-flopping" between replicas.

**How it is built:** a single leader that serves reads and writes, consensus protocols (Raft, Paxos) for writes and reads, or quorum reads with extra steps. Examples: etcd, ZooKeeper (writes), Spanner, a single SQL Server primary when reading from the primary, Cosmos DB "Strong".

**When you need it:** uniqueness (one username, one seat), leader election and locks (see Distributed Coordination), account balances and anything where acting on stale data causes money or safety errors.

## 3. Sequential Consistency

All clients agree on **one total order** of operations, and each client's own operations appear in the order it issued them. Unlike linearizability, that order does not have to match wall-clock time.

```text
Real time:   A writes x=1, then later B writes x=2

Allowed under sequential (not under linearizable):
  every reader sees x=2 first and then x=1   -> one agreed order, just not real-time order

Not allowed under sequential:
  reader P sees 1 then 2, reader Q sees 2 then 1   -> two different orders
```

In practice sequential consistency matters mostly for CPU memory models and theory; distributed databases usually offer linearizable, causal or eventual. Know the definition for interviews: **"same order for everyone, program order respected, real time not required."**

## 4. Causal Consistency

If operation B **depends on** operation A (B's author had seen A, or they are from the same client in order), every client sees A before B. Operations with no causal relation ("concurrent") can be seen in different orders by different clients.

```text
Alice:  posts "I lost my wallet"            (W1)
Bob:    reads W1, replies "Found it!"       (W2 depends on W1)
Carol:  posts "Lunch at 1?"                 (W3 concurrent with both)

Causal guarantee:  nobody sees "Found it!" without first seeing "I lost my wallet".
Allowed:           Dave sees W3 before W1; Erin sees W3 after W2.
```

Causal consistency is the strongest model that remains available during a network partition, which makes it attractive for geo-distributed systems: comment threads, chat replies, collaborative documents. It needs dependency tracking: vector clocks, version vectors, or session tokens that carry "I have seen up to version N".

## 5. Eventual Consistency

If no new writes arrive, all replicas **eventually** return the same value. There is no bound on how long "eventually" is and no ordering promise in between.

```text
Time  ---------------------------------------------------------->
Replica 1:  x=1 | write x=2 applied
Replica 2:  x=1 ............................ | x=2 applied (async)
Client B reads replica 2 here -> 1 (stale, allowed)
Client B reads replica 1 then replica 2 -> 2 then 1 (goes back in time, allowed!)
```

The second read sequence is the real problem with plain eventual consistency: a user refreshes and sees **older** data than a moment ago. Session guarantees (next section) fix that for a single user without paying for global strong consistency.

Typical uses: DNS, CDN caches (see Content Delivery Networks (CDN)), like counts, view counts, social feeds, search indexes (see Search Systems), read replicas with async replication.

## 6. Session Guarantees (Client-Centric Consistency)

Session guarantees describe what **one client** observes across its own requests. They are cheap to implement (a token or sticky routing) and remove most user-visible weirdness.

| Guarantee | Promise | Bug it prevents | Typical implementation |
| --- | --- | --- | --- |
| **Read-your-writes** | After you write, your reads see that write | You update your profile name, refresh, and see the old name | Read from leader for a short window after a write; or pass the write's version/LSN and read only from a replica that has caught up |
| **Monotonic reads** | You never see older data than you already saw | Comment appears, then disappears on refresh | Pin the user to one replica (hash user id), or track the highest version seen |
| **Monotonic writes** | Your writes are applied in the order you issued them | "Set address" then "Set address again" applied in reverse | Single leader per key, or sequence numbers per client |
| **Writes-follow-reads** | A write you make after reading X is ordered after X everywhere | A reply that appears before the post it answers | Carry the read version with the write (causal dependency) |

Together the four session guarantees give you **causal consistency within a session**.

```mermaid
sequenceDiagram
    participant U as User
    participant API
    participant L as Leader
    participant R as Replica
    U->>API: PUT /profile name=Asha
    API->>L: UPDATE (returns LSN 900)
    API-->>U: 200 OK, session token lsn=900
    U->>API: GET /profile (token lsn=900)
    API->>R: replica at LSN 870? behind
    API->>L: read from leader instead
    L-->>API: name=Asha
    API-->>U: Asha (read-your-writes kept)
```

## 7. Quorum Reads and Writes (N, W, R)

Leaderless and some leader-based stores use **quorums** to tune consistency per request.

- **N** = number of replicas for a key
- **W** = replicas that must acknowledge a write before it is "successful"
- **R** = replicas that must answer a read

If **W + R > N**, every read set overlaps every write set in at least one replica, so a read contacts at least one replica that has the latest acknowledged write (use version numbers or timestamps to pick the newest).

```text
N = 3 replicas: A, B, C

W = 2, R = 2   -> W + R = 4 > 3   overlap guaranteed
  write v2 acked by A, B         (C still has v1)
  read asks B, C -> B returns v2, C returns v1 -> pick newest = v2

W = 1, R = 1   -> W + R = 2 <= 3  no overlap guarantee
  write v2 acked by A only
  read asks C -> v1 (stale)

W = 3, R = 1   -> 4 > 3  fast reads, but a write fails if any replica is down
W = 1, R = 3   -> 4 > 3  fast writes, slow reads, reads fail if any replica is down
```

| Setting (N = 3) | Read latency | Write latency | Tolerates down replicas for writes / reads | Consistency |
| --- | --- | --- | --- | --- |
| W=2, R=2 | Medium | Medium | 1 / 1 | Overlapping quorums |
| W=3, R=1 | Fast | Slow | 0 / 2 | Overlapping |
| W=1, R=3 | Slow | Fast | 2 / 0 | Overlapping |
| W=1, R=1 | Fast | Fast | 2 / 2 | Eventual |

**Caveats (good interview points):**

- W + R > N is **not** full linearizability. Concurrent writes, sloppy quorums (writes accepted by non-home nodes during failures), and a write that failed on some replicas but succeeded on others can still produce surprising reads.
- Cassandra exposes this as `ONE`, `QUORUM`, `ALL`, `LOCAL_QUORUM` (quorum inside one data centre to avoid cross-region latency). With replication factor 3, `QUORUM` = 2.
- Majority quorum = floor(N/2) + 1. With N = 5, majority = 3; W = R = 3 tolerates 2 failures.

## 8. Conflict Resolution

When two replicas accept writes to the same key concurrently (multi-leader or leaderless), they must converge on one result.

**Last-write-wins (LWW)**

Each write carries a timestamp; the highest wins. Simple, used widely (Cassandra default, Cosmos DB default for multi-region writes using `_ts` or a custom property).

```text
Replica EU: set name="Asha K"   at 10:00:00.120
Replica US: set name="Asha Kumar" at 10:00:00.118
Result after sync: "Asha K" (later timestamp) -> the US write is silently lost
```

Problems: clock skew between machines decides the winner, and concurrent updates are **lost silently**. Fine for caches, presence, "last seen"; bad for counters and carts.

**Vector clocks / version vectors**

Each replica keeps a counter; a value carries a vector like `{EU:3, US:2}`. Comparing vectors tells you whether one write **happened before** another or whether they are **concurrent**.

```text
v1 = {EU:1, US:0}
v2 = {EU:2, US:0}   v2 descends from v1 -> keep v2
v3 = {EU:1, US:1}   v2 vs v3: neither dominates -> concurrent -> keep both "siblings"
Application (or user) merges siblings, e.g. union of cart items -> {EU:2, US:1}
```

Amazon's Dynamo paper used this for the shopping cart: never lose an "add to cart", accept that a deleted item might reappear.

**CRDTs (Conflict-free Replicated Data Types)**

Data types designed so that merging is automatic, commutative and idempotent, so replicas always converge without coordination:

- **G-Counter / PN-Counter**: per-replica counters summed (likes, views)
- **G-Set / OR-Set**: sets with add and remove that merge cleanly (tags, cart items)
- **LWW-Register**: a register resolved by timestamp
- **Sequence CRDTs** (RGA, Yjs, Automerge): collaborative text editing

Redis Enterprise active-active and Riak use CRDTs; collaborative editors use them on the client.

| Strategy | Loses data? | Complexity | Good for |
| --- | --- | --- | --- |
| Last-write-wins | Yes, silently | Low | Caches, status flags, "last seen", profile fields where latest wins |
| Vector clocks + app merge | No, but app must merge | Medium to high | Carts, documents with custom merge |
| CRDTs | No (by design) | Medium; limited data types | Counters, sets, collaborative editing |
| Avoid conflicts (single leader per key) | N/A | Low | Most business data: route each key's writes to one home region |

The simplest fix is usually to **avoid conflicts**: give each record a home region or a single leader so concurrent writes to the same key cannot happen.

## 9. Concrete Example: Cosmos DB's Five Consistency Levels

Azure Cosmos DB exposes five levels on a spectrum, set per account with the option to relax per request. Behaviour details and guarantees vary with single-region vs multi-region writes, so check current docs.

| Level | What a reader gets (roughly) | Typical use |
| --- | --- | --- |
| **Strong** | Linearizable: always the latest committed write | Financial balances, uniqueness. Higher write latency in multi-region; not available with multi-region writes |
| **Bounded staleness** | Reads lag writes by at most K versions or T time; consistent prefix beyond that | Near-real-time dashboards, stock levels where "a few seconds old" is acceptable but must be bounded |
| **Session** (default) | Read-your-writes, monotonic reads/writes, writes-follow-reads within a session token; eventual for others | Most user-facing apps: the user always sees their own changes |
| **Consistent prefix** | Never see writes out of order (no gaps), but may be stale | Feeds, timelines, event logs |
| **Eventual** | No ordering guarantee, converges eventually | Like counts, telemetry, non-critical counters |

In the .NET SDK, the session token flows automatically when you reuse one `CosmosClient`; across services you pass it yourself:

```csharp
// Service A: write and capture the session token
var response = await container.UpsertItemAsync(claim, new PartitionKey(claim.PolicyId));
string sessionToken = response.Headers.Session;

// Service B: read with the same token to get read-your-writes across services
var options = new ItemRequestOptions { SessionToken = sessionToken };
var read = await container.ReadItemAsync<Claim>(claim.Id, new PartitionKey(claim.PolicyId), options);
```

Other products: DynamoDB offers eventually consistent (default) or strongly consistent reads per request; Cassandra uses tunable quorums; MongoDB uses read/write concerns (`majority`) and causal sessions; SQL Server/Azure SQL is strongly consistent on the primary and eventually consistent on async replicas.

## 10. Choosing a Model per Feature

Consistency is a **per-feature** decision, not a per-system one. Ask: *"What goes wrong if a user sees data that is N seconds old, or out of order?"*

| Feature | Model | Why | How |
| --- | --- | --- | --- |
| Account balance / wallet debit | **Strong** | Stale read allows double spend or overdraft | Single SQL primary with transactions; or Cosmos Strong; idempotency keys on writes |
| Likes / view counter | **Eventual** | Off by a few for seconds is harmless | Redis `INCR` or CRDT counter, batch-flush to DB; read from cache or replica |
| Insurance claim status | **Read-your-writes** for the submitter, **strong** for the adjudication step | The submitter must see "Submitted" immediately; two adjusters must not approve the same claim twice | Session token or read-from-primary after write; optimistic concurrency (`rowversion` / ETag) on status transitions |
| Profile display name | **Session / eventual** | Others seeing the old name for a few seconds is fine; the owner must see the new one | Write to leader, read-your-writes for owner, replicas/caches for everyone else |
| Username / email uniqueness | **Strong** | Two users must not claim the same name | Unique index on the primary, or a linearizable store |
| Comments and replies | **Causal** | A reply must never appear before its parent | Consistent prefix / causal sessions; order by parent id |
| Product catalogue / prices on listing page | **Eventual (bounded)** | Seconds-old price on browse is fine | CDN/cache with TTL; **re-check price at checkout with strong read** |
| Inventory at checkout | **Strong** (or reservations) | Overselling | Conditional decrement on primary, or reservation with TTL |

A common pattern: **eventual on the browse path, strong on the commit path.** Show cached data while browsing; validate against the source of truth when money or legal state changes.

## 11. Consistency in Practice with .NET and SQL

- **Read from primary after write.** In ASP.NET Core, set a short-lived flag (cookie or claim) after a write and route that user's reads to the primary for a few seconds.
- **Optimistic concurrency.** EF Core `[Timestamp] byte[] RowVersion` makes an `UPDATE ... WHERE RowVersion = @old` fail with `DbUpdateConcurrencyException` if someone else changed the row: linearizable conditional writes on one row without locks. HTTP equivalent: `ETag` + `If-Match`.
- **Isolation levels are a different axis.** Isolation (see Isolation Levels, Locking & Deadlocks in the SQL section) is about concurrent transactions on one database; consistency models here are about replicas. A database can be serializable on the primary and still serve stale data from an async replica.
- **Caches are replicas too.** A Redis cache in front of SQL is an eventually consistent copy (see Caching); apply the same questions about staleness and read-your-writes.

```mermaid
graph LR
    W["Write path: API"] --> P["SQL primary (strong)"]
    P -->|async| R1["Read replica (eventual)"]
    P -->|invalidate| C["Redis cache (eventual)"]
    Rd["Read path: API"] --> C
    C -->|miss| R1
    Rd -->|"just wrote? read primary"| P
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Consistency models define what reads may return when data is replicated; stronger models cost latency and availability.
- Linearizable = behaves like one copy with real-time order; once anyone sees a new value, nobody sees the old one.
- Sequential = one global order respecting each client's program order, but not real time.
- Causal = causally related operations seen in the same order everywhere; strongest model that stays available under partition.
- Eventual = replicas converge if writes stop; reads can be stale and can go backwards.
- Session guarantees (read-your-writes, monotonic reads, monotonic writes, writes-follow-reads) fix most user-visible anomalies cheaply.
- Quorums: W + R > N gives overlapping read and write sets; it is not by itself full linearizability.
- Conflicts: last-write-wins loses data silently; vector clocks detect concurrency; CRDTs merge automatically; avoiding conflicts (single leader per key) is usually best.
- Choose consistency per feature: strong for money and uniqueness, eventual for counters and feeds, session for user-owned data.

**Cheat sheet**

```text
Strong (linearizable)  one copy illusion, real-time order      -> balances, uniqueness, locks
Sequential             same order for all, not real time        -> mostly theory / CPU memory
Causal                 cause before effect for everyone         -> comments, chat replies
Session                read-your-writes + monotonic per client  -> most user-facing apps (Cosmos default)
Consistent prefix      no gaps/out-of-order, may be stale       -> feeds, logs
Eventual               converges eventually                     -> likes, views, DNS, CDN

Quorum: N replicas, W write acks, R read replies
  W + R > N   -> overlap (latest acked write is visible to reads)
  majority    -> floor(N/2) + 1   (N=3 -> 2, N=5 -> 3)
  W=N,R=1 fast reads; W=1,R=N fast writes

Conflicts: LWW (simple, lossy) | vector clocks (detect) | CRDTs (auto-merge) | avoid (home leader)
Rule: eventual on browse path, strong on commit path.
```

**Checklist**

- [ ] Define linearizable, sequential, causal and eventual consistency with a timeline each
- [ ] Explain the four session guarantees and the bug each prevents
- [ ] Compute whether a given N, W, R overlaps and how many failures it tolerates
- [ ] Explain why W + R > N is not full linearizability
- [ ] Compare last-write-wins, vector clocks and CRDTs
- [ ] Name Cosmos DB's five consistency levels in order and a use for each
- [ ] Implement read-your-writes after a write (leader read or session token)
- [ ] Pick a consistency model for balances, likes, claim status and profile name and justify it

**Interview questions (short answers)**

1. **What is a consistency model?** The contract describing which values reads may return in a replicated or concurrent system.
2. **Linearizability vs serializability?** Linearizability is about single-object operations respecting real-time order across replicas; serializability is about transactions behaving as if run one at a time. Strict serializability is both.
3. **Linearizable vs sequential consistency?** Both give one global order; linearizable also requires that order to respect real time.
4. **What is causal consistency?** Operations that depend on each other are seen in the same order by everyone; concurrent operations may be seen in any order.
5. **What is eventual consistency's main anomaly?** Stale reads, including going backwards in time when reads hit different replicas.
6. **How do you give read-your-writes on top of async replicas?** Read from the leader for a short window after a write, or pass the write's version (LSN, session token) and only read from replicas caught up to it.
7. **What are monotonic reads and how do you implement them?** A user never sees older data than before; pin the user to one replica or track the highest version seen.
8. **N = 3, W = 2, R = 2: consistent?** Yes, W + R = 4 > 3, so every read overlaps the latest acknowledged write; tolerates one replica down for both reads and writes.
9. **Why is last-write-wins risky?** Clock skew chooses the winner and concurrent updates are silently discarded.
10. **What do vector clocks give you?** They detect whether two versions are ordered or concurrent, so concurrent ones can be merged instead of lost.
11. **What is a CRDT?** A data type whose merge is commutative, associative and idempotent, so replicas converge without coordination, e.g. a G-Counter.
12. **Name Cosmos DB's consistency levels.** Strong, bounded staleness, session, consistent prefix, eventual; session is the default.
13. **Which consistency for a likes counter?** Eventual; use a counter in Redis or a CRDT and flush periodically.
14. **Which consistency for a bank balance?** Strong on the write and the check, usually a single primary with transactions plus idempotency keys.
15. **Can you mix consistency levels in one system?** Yes, and you should: eventual for browse and analytics, session for user-owned data, strong for money, inventory and uniqueness.
