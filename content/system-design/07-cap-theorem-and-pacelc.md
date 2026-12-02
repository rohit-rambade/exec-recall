# CAP Theorem & PACELC

The CAP theorem says that when a network partition splits a replicated system, each part must choose between staying consistent and staying available. PACELC extends it: even without a partition, you trade latency against consistency. This page explains CAP with a two-node scenario, why "pick two of three" is misleading, CP vs AP examples, PACELC, where real databases sit, and how to discuss all of this in an interview.

## 1. The Three Properties

| Letter | Property | Precise meaning in CAP |
| --- | --- | --- |
| **C** | Consistency | Every read returns the most recent write or an error. This is **linearizability**: the system behaves as if there is one copy of the data. Not the "C" in ACID. |
| **A** | Availability | Every request to a non-failed node receives a non-error response, without guarantee that it reflects the latest write. |
| **P** | Partition tolerance | The system keeps operating even if the network drops or delays messages between nodes. |

**CAP (Brewer's conjecture 2000, proved by Gilbert and Lynch 2002):** a distributed data store cannot guarantee all three at once. In the presence of a network partition, it must give up either consistency or availability.

Note the strict definitions. CAP "availability" means *every* non-failed node answers, which is stronger than an SLA percentage. CAP "consistency" means linearizability, which is stronger than many things databases call consistent. These strict definitions are part of why CAP is often misapplied.

## 2. A Two-Node Partition Scenario

Two replicas of a claim record, N1 in Zone 1 and N2 in Zone 2. Normally a write to one is replicated to the other.

```mermaid
graph LR
    C1["Client 1: adjudicator"] --> N1[("Node N1: claim 1007 = Pending")]
    C2["Client 2: hospital portal"] --> N2[("Node N2: claim 1007 = Pending")]
    N1 -.-|"partition: replication link down"| N2
```

Now the network between N1 and N2 breaks. Client 1 approves claim 1007 on N1.

```mermaid
sequenceDiagram
    participant C1 as Client 1
    participant N1 as Node N1
    participant N2 as Node N2
    participant C2 as Client 2
    C1->>N1: Write: claim 1007 = Approved
    N1--xN2: Replicate (fails: partition)
    C2->>N2: Read claim 1007
    Note over N2: N2 cannot know whether a newer write exists
```

N2 has exactly two options:

| Choice | What N2 does | Result | Type |
| --- | --- | --- | --- |
| Stay consistent | Refuse the read (error or timeout) because it can't confirm it has the latest value | Client 2 gets an error; no stale data is ever shown | **CP** |
| Stay available | Answer with what it has: "Pending" | Client 2 gets a response, but it is stale | **AP** |

The same applies to writes. If Client 2 tries to reject the claim on N2 during the partition:

- **CP:** N2 refuses the write (only the side holding a majority/leader accepts writes).
- **AP:** N2 accepts it. Now N1 says Approved, N2 says Rejected. When the partition heals, the system must **reconcile** the conflict (last-writer-wins, merge, application logic, or ask a human).

There is no third option that keeps both. That is the whole theorem.

## 3. Why "Pick Two" Is Misleading

The popular summary "pick two of C, A and P" suggests three equal options: CA, CP, AP. It is wrong in practice.

- **Partitions are not optional.** In any system spread across machines, networks drop packets, switches fail, zones lose connectivity, GC pauses look like dead nodes. You cannot choose to not have partitions.
- **So P is a given, and the real choice is:** *when* a partition happens, do you sacrifice C or A?
- **"CA" only exists without a network**, i.e. a single node. A single-node database is "consistent and available" until the node dies, at which point it is neither. It isn't a distributed system design choice.
- **The choice applies only during a partition.** When the network is healthy, a well-designed system can be both consistent and available. CAP says nothing about normal operation (that is what PACELC adds).
- **It is not system-wide.** One system can make different choices for different data or operations: CP for payments, AP for the product catalogue.
- **It is not binary in practice.** Real systems offer degrees: bounded staleness, read-your-writes, quorum settings tuned per request (see "Consistency Models").
- **Latency is ignored.** A system that answers in 30 seconds is technically "available" in CAP terms but useless. In practice a timeout is how a partition shows up.

Better phrasing for interviews: **"During a network partition, a replicated system must choose between consistency and availability. Outside partitions, it chooses between latency and consistency."**

## 4. CP vs AP: Examples

### 4.1 Comparison

| | CP (consistency over availability) | AP (availability over consistency) |
| --- | --- | --- |
| During a partition | Minority side rejects requests (errors, timeouts) | All sides keep serving, possibly stale or conflicting |
| After the partition | Nothing to reconcile | Must reconcile divergent writes |
| Typical mechanisms | Single leader, consensus (Raft/Paxos), quorum writes and reads, synchronous replication | Multi-leader or leaderless replication, async replication, sloppy quorums, hinted handoff |
| Conflict resolution | Not needed | Last-writer-wins, version vectors, CRDTs, application merge |
| User experience in a partition | "Service unavailable, try again" | Works, but data may be out of date or later corrected |
| Fits | Money, inventory counts that must not oversell, unique constraints, legal state | Carts, feeds, likes, presence, telemetry, caches, DNS |

### 4.2 Bank balance: CP

A customer has 1,000 in their account and tries to withdraw 800 at two ATMs on opposite sides of a partition.

- **AP** would let both withdrawals succeed: balance −600. Unacceptable.
- **CP** lets only the side that can reach the authoritative ledger (leader/majority) process the withdrawal; the other ATM shows "service temporarily unavailable".

Real banks also use compensating business rules (offline limits, overdraft fees), which shows that even "CP" businesses blend in some availability with bounded risk.

### 4.3 Shopping cart: AP

Amazon's Dynamo paper is the classic example. Rejecting "add to cart" loses revenue; a slightly wrong cart is cheap to fix.

- During a partition, both replicas accept adds and removes.
- On heal, carts are **merged** (union of items). The known side effect: a deleted item may reappear, which users tolerate.
- The checkout step, where money and inventory are involved, then applies stronger checks.

### 4.4 Health insurance claims: mixed, per operation

| Operation | Choice | Why |
| --- | --- | --- |
| Approve claim / set payable amount | **CP** | Two adjudicators must not approve and reject the same claim on different sides of a partition; payment must not go out twice |
| Release payment to finance | **CP** + idempotency | Money; exactly-once effect required |
| Accept a new claim submission and documents | **AP-leaning** | Better to accept the submission (store it durably with an idempotency key) and validate later than to turn a hospital away; duplicates are detected by key |
| Show claim status to member | **AP** | Slightly stale status ("Under review" for a few more seconds) is acceptable; showing an error is worse |
| Policy coverage check during submission | CP or bounded-stale read | Coverage rarely changes; a cached value is acceptable but final adjudication re-checks against the source of truth |
| Notifications, dashboards, analytics | **AP** | Eventual is fine |

This per-operation reasoning is exactly what interviewers want to hear.

## 5. PACELC

CAP only describes behaviour during a partition, which is rare. Daniel Abadi's **PACELC** (2010, published 2012) covers the common case too:

```text
if there is a Partition (P):
    choose Availability (A) or Consistency (C)
Else (E), during normal operation:
    choose Latency (L) or Consistency (C)
```

```mermaid
graph TD
    Q{"Network partition?"} -->|Yes| PAC{"Availability or Consistency?"}
    Q -->|No| ELC{"Latency or Consistency?"}
    PAC --> PA["PA: keep serving, maybe stale"]
    PAC --> PC["PC: reject minority side"]
    ELC --> EL["EL: answer from nearest replica now"]
    ELC --> EC["EC: wait for replicas or leader, slower"]
```

**Why "else latency"?** Strong consistency across replicas requires coordination: a write waits for acknowledgements from other replicas (synchronous replication, quorum), and a read may need to contact the leader or a quorum. Across zones that adds milliseconds; across regions it adds tens to hundreds of milliseconds per operation. Answering from the local replica immediately is fast but may be stale.

```text
Example: leader in West Europe, user in Southeast Asia, ~160 ms RTT between regions (approximate)
EC read  : go to leader or quorum      -> +~160 ms per read
EL read  : read local replica          -> ~1-5 ms, possibly a few seconds stale
EC write : synchronous to remote region -> +~160 ms per write
EL write : ack locally, replicate async -> fast, but may be lost or conflict if region fails
```

**Common combinations**

| Class | Meaning | Typical systems |
| --- | --- | --- |
| PA/EL | Available in partitions, low latency normally; consistency relaxed both times | Dynamo-style stores, Cassandra and DynamoDB with default settings, Cosmos DB with eventual/session/consistent prefix |
| PC/EC | Consistent always; pay with availability during partitions and latency normally | Spanner, CockroachDB, single-leader relational DBs with synchronous replication, Cosmos DB Strong, etcd/ZooKeeper |
| PA/EC | Available in partitions but consistent normally | Some configurations of MongoDB are often cited here (classification depends on settings) |
| PC/EL | Consistent during partitions but low latency (weaker) normally | Rare; some systems (e.g. certain PNUTS modes in the original paper) |

## 6. Where Real Databases Sit

Most modern databases are **configurable**, so classify a configuration, not a product. Treat the table as a guide and check current documentation; features change.

| Database | Default behaviour | Knobs that move it | Rough classification |
| --- | --- | --- | --- |
| **SQL Server / Azure SQL** | Single primary; reads and writes on the primary are strongly consistent | Availability groups with synchronous commit (Business Critical / zone-redundant) keep a sync replica; readable secondaries and geo-replicas are asynchronous and can lag; failover to an async geo-replica can lose recent writes | Primary-only access: PC/EC. Reading from async secondaries or geo-replicas: EL for those reads |
| **PostgreSQL** | Single primary | Synchronous standby (`synchronous_commit`), async read replicas | Similar to SQL Server |
| **Azure Cosmos DB** | **Session** consistency (read-your-writes within a session) | Five levels per account (overridable per request to weaker): Strong, Bounded staleness, Session, Consistent prefix, Eventual. Strong is not available with multi-region writes; Strong and Bounded staleness cost more RU for reads and add cross-region write latency | Strong: PC/EC. Bounded staleness: close to EC with a staleness bound. Session/Consistent prefix/Eventual: PA/EL |
| **Apache Cassandra** | Leaderless, tunable per query | Consistency level per read/write: ONE, QUORUM, LOCAL_QUORUM, ALL. With `R + W > N` (e.g. QUORUM writes and reads, N = 3), reads see the latest acknowledged write (still not full linearizability without lightweight transactions) | Defaults and ONE: PA/EL. QUORUM/ALL: more C, less A and higher latency |
| **MongoDB** | Single primary per replica set; on partition, a primary without a majority steps down | `writeConcern: majority`, `readConcern: majority/linearizable`, read preference (primary vs secondaries) | Primary reads with majority concerns: behaves CP. Secondary reads: stale, EL |
| **Amazon DynamoDB** | Eventually consistent reads by default | Strongly consistent reads (single region, higher cost); transactions; global tables are multi-active with last-writer-wins conflict resolution by default (newer multi-region strong consistency options exist; check current docs) | Default: PA/EL. Strong reads: EC within a region |
| **Redis (replicated)** | Async replication; failover can lose acknowledged writes | `WAIT` for replicas reduces but does not eliminate loss | Not a strongly consistent store; treat as AP cache |
| **Google Spanner / CockroachDB** | Consensus (Paxos/Raft) per range; externally consistent / serialisable | Follower or stale reads for lower latency | PC/EC by default |
| **etcd / ZooKeeper / Consul** | Consensus; minority side can't serve linearizable reads or writes | Some allow stale reads from followers | CP; used for coordination exactly because of this |

**Cosmos DB consistency levels in one line each**

```text
Strong            : linearizable; reads always see the latest committed write
Bounded staleness : reads lag by at most K versions or T seconds
Session           : within a session: read-your-writes, monotonic reads/writes (default)
Consistent prefix : never see writes out of order, but may be behind
Eventual          : no ordering guarantee; replicas converge eventually
```

Details of each level and the anomalies they allow are in "Consistency Models".

## 7. Designing With CAP and PACELC in Mind

**Decide per data type and operation**, not per system:

```text
Claims platform
  Claim decision, payments, policy limits used  -> PC/EC  (single-leader SQL, transactions)
  Claim status for members, notifications      -> PA/EL  (cache, replicas, Cosmos DB session)
  Document storage                              -> durable write in one region, async geo-copy
  Audit log                                     -> append-only, durable; ordering per claim
```

**Patterns that soften the trade-off**

- **Read-your-writes**: route a user's reads to the primary (or wait for their session token) right after they write; everyone else reads replicas.
- **Strong where it matters, cache everywhere else**: keep the source of truth CP and serve reads from caches or replicas with short TTLs.
- **Idempotency keys + accept now, validate later**: accept writes during trouble, process exactly once later.
- **Partition data so most operations stay within one partition/region**: home each policy's data in one region; cross-region only for DR.
- **Conflict-free designs**: append-only events, commutative operations (counters as CRDTs), per-entity single writer.
- **Escrow / reservations**: split a limited resource (inventory, spending limit) into per-region allowances that each region can spend without coordination.
- **Fencing tokens and quorums** to avoid split-brain writers (see "Distributed Coordination").

**Multi-region choices**

| Pattern | C vs A | Latency | Notes |
| --- | --- | --- | --- |
| Single write region, async replicas elsewhere | Writes CP-ish in region; remote reads stale | Fast local reads; remote writes slow | Most common; failover may lose last seconds of writes (RPO > 0) |
| Single write region, synchronous replica in another region | Strong; zero RPO | Every write pays cross-region RTT | Use for small, critical data |
| Multi-region writes (active-active) | AP; conflicts must be resolved | Fast local writes everywhere | Needs conflict strategy; can't use Strong in Cosmos DB |
| Consensus across 3+ regions (Spanner-style) | Strong; majority side stays available | Writes pay quorum RTT | Highest cost and complexity |

## 8. How to Discuss CAP in an Interview

**Do**

- Say partitions are inevitable, so the real choice is C or A during a partition, and latency vs consistency otherwise (PACELC).
- Make the choice **per operation**, tied to business impact: "Approving claims is CP; showing status is AP."
- Describe what users see in each mode: an error message vs a stale value.
- Name the mechanism: "single leader with synchronous replica", "quorum reads and writes", "Cosmos DB with session consistency".
- Explain conflict resolution if you choose AP.
- Connect to latency numbers: "Strong consistency across regions adds ~100+ ms per write."

**Don't**

- Say "we'll pick CA".
- Call a whole product "CP" or "AP" without mentioning configuration.
- Confuse CAP consistency (linearizability) with ACID consistency (constraints/invariants).
- Treat CAP as the only consideration; durability, latency and cost matter as much.

**Sample answer**

```text
"Our claims database is replicated across availability zones with synchronous commit, so
within the region we get strong consistency and zero data loss for acknowledged writes.
If a zone is partitioned away, the side without a majority stops accepting writes: we
choose consistency over availability for adjudication and payments, because a double
payment is far worse than a few minutes of 'please retry'. For member-facing status we
read from replicas and a cache with a short TTL, accepting a few seconds of staleness for
lower latency and higher availability. Cross-region, we replicate asynchronously for DR
and accept an RPO of a few seconds, documented in the SLA."
```

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- CAP: during a network partition, a replicated system must give up consistency (linearizability) or availability.
- Partitions are not optional in distributed systems; "CA" is only a single-node system.
- The choice applies during partitions only and can differ per operation.
- PACELC adds: else, choose between latency and consistency, which matters every day.
- CP systems reject requests on the minority side; AP systems serve and later reconcile.
- Most databases are configurable; classify configurations (Cosmos DB levels, Cassandra consistency levels, read preferences).
- Money, uniqueness and legal state lean CP; carts, feeds, status and telemetry lean AP.
- Soften trade-offs with read-your-writes, caching, idempotency, partitioning by home region and conflict-free designs.

**Cheat sheet**

```text
C = linearizable (latest write or error) ; A = every live node answers ; P = survives message loss
Partition happens -> choose C (reject) or A (serve stale / accept conflicting)
PACELC: if P then A or C ; Else L or C
PA/EL : Cassandra default, DynamoDB default, Cosmos DB session/eventual
PC/EC : Spanner, CockroachDB, etcd/ZooKeeper, Cosmos DB Strong, single-primary SQL w/ sync replica
Cosmos DB: Strong > Bounded staleness > Session (default) > Consistent prefix > Eventual
Cassandra: R + W > N -> reads see latest acknowledged write (e.g. QUORUM/QUORUM with N=3)
CP for: balances, payments, approvals, unique usernames, inventory decrement
AP for: carts, feeds, likes, presence, status display, metrics
Never say "CA" for a distributed system.
```

**Checklist**

- [ ] Define C, A and P precisely as CAP uses them
- [ ] Walk through the two-node partition scenario and both possible outcomes
- [ ] Explain why "pick two" is misleading
- [ ] Give CP and AP examples and justify them by business impact
- [ ] Explain PACELC and why the "else" branch matters more day to day
- [ ] Place SQL Server/Azure SQL, Cosmos DB, Cassandra, MongoDB and DynamoDB configurations on PACELC
- [ ] List the five Cosmos DB consistency levels in order
- [ ] Explain `R + W > N` for quorum systems
- [ ] Give a per-operation consistency plan for the claims platform

**Interview questions (short answers)**

1. **What does the CAP theorem state?** In the presence of a network partition, a distributed data store must choose between consistency (linearizability) and availability.
2. **Why can't you choose CA?** Partitions happen in any networked system; CA only describes a single node, which is unavailable when it fails.
3. **What does consistency mean in CAP?** Every read returns the most recent write or an error (linearizability), not ACID's constraint consistency.
4. **What does a CP system do during a partition?** Nodes that cannot confirm the latest state (usually the minority side) reject reads or writes.
5. **What does an AP system do during a partition?** Every node keeps answering, possibly with stale data, and divergent writes are reconciled afterwards.
6. **Give a CP example.** A bank account balance or payment ledger: better to refuse than to allow double spending.
7. **Give an AP example.** A shopping cart or social feed: serving slightly stale or merged data is better than an error.
8. **What is PACELC?** If partitioned, choose availability or consistency; else, choose latency or consistency.
9. **Why does strong consistency cost latency without partitions?** Writes and reads must coordinate with other replicas or a leader, adding network round trips, especially across regions.
10. **What is Cosmos DB's default consistency level?** Session: read-your-writes and monotonic reads within a session.
11. **Can Cosmos DB use Strong consistency with multi-region writes?** No; Strong requires a single write region.
12. **How does Cassandra provide stronger consistency?** Use QUORUM (or higher) for reads and writes so that R + W > N.
13. **Is MongoDB CP or AP?** It depends on configuration: primary reads with majority read/write concerns behave CP; reading from secondaries gives stale, AP-like reads.
14. **How would you apply CAP to a claims platform?** CP for approvals and payments; AP for status display, notifications and analytics; accept submissions with idempotency keys.
15. **How do you reduce the pain of choosing CP?** Keep critical data small and partitioned, cache reads, use read-your-writes routing, and degrade gracefully with clear retry messages.
