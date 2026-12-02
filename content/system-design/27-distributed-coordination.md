# Distributed Coordination

When several machines must agree on something (who the leader is, who holds a lock, what order things happened in, which IDs are already taken) you need coordination, and coordination is where distributed systems get subtle. This page covers leader election, distributed locks and fencing tokens, consensus with Raft, coordination services (ZooKeeper, etcd, Consul), clock problems and logical clocks, unique ID generation including Snowflake IDs, and service discovery.

## 1. Why Coordination Is Needed

| Problem | Example | Coordination needed |
| --- | --- | --- |
| Exactly one worker should do a job | Only one instance runs the nightly claim reconciliation | Leader election or a lock |
| Mutual exclusion on a shared resource | Two workers must not both settle claim 1007 | Distributed lock (with fencing) |
| Replicas must agree on order of writes | Primary/replica databases, replicated logs | Consensus |
| Configuration all nodes must agree on | Feature flags, shard maps, which node owns which partition | Coordination service (etcd, ZooKeeper) |
| Ordering events across machines | "Did the approval happen before the cancellation?" | Logical clocks, single sequencer |
| Unique IDs without collisions | Generating claim IDs on 50 instances | ID scheme that needs little or no coordination |
| Finding services | Where are the healthy Policy service instances right now? | Service discovery |

The hard parts are always the same: **messages are delayed or lost, nodes pause (GC, VM migration) or crash, and clocks disagree**. A node cannot tell "the other node is dead" from "the other node is slow". Good designs **minimise** coordination (it costs latency and availability) and use proven implementations rather than inventing protocols.

## 2. Leader Election

Many systems want a single active node: one primary database, one scheduler, one partition owner.

**Bully algorithm (briefly).** Each node has an ID. When a node notices the leader is gone, it sends an election message to all nodes with higher IDs; if none answer, it declares itself leader; if a higher node answers, that node takes over the election. The highest-ID live node wins. Simple, but it assumes reliable failure detection and behaves badly under network partitions (two sides can each elect a leader). It is mainly of textbook interest.

**Lease-based election (what you actually use).** Leadership is a **lease** with a time-to-live stored in a strongly consistent store. The leader must renew it before it expires; if it stops renewing, another node acquires it.

```mermaid
sequenceDiagram
    participant A as Instance A
    participant S as Lease store (etcd / Blob lease / DB)
    participant B as Instance B
    A->>S: acquire lease "scheduler" TTL 15s
    S-->>A: granted (token 41)
    B->>S: acquire lease "scheduler"
    S-->>B: denied (held by A)
    A->>S: renew every 5s
    Note over A: A pauses (long GC) for 20s
    B->>S: acquire lease "scheduler"
    S-->>B: granted (token 42)
    Note over A: A wakes, still thinks it is leader
```

The last line is the central danger: **a paused leader doesn't know its lease expired**. Mitigations: renew well before expiry, check the remaining lease time before each action, and use **fencing tokens** (Section 3) so the old leader's writes are rejected.

Implementations: Kubernetes `Lease` objects (used by controllers), etcd leases with election APIs, ZooKeeper ephemeral sequential nodes, Consul sessions, Azure Blob Storage leases (a 15 to 60 second or infinite lease on a blob is a simple cross-instance lock), and database row leases.

## 3. Distributed Locks

### Redis lock: SET NX with TTL

```text
Acquire:  SET lock:claim:1007 <random-owner-token> NX PX 30000
          NX = only if not exists, PX 30000 = auto-expire in 30 s (so a crashed holder doesn't block forever)
Release:  delete ONLY if the value is still my token (atomic compare-and-delete via Lua)
```

```lua
-- KEYS[1] = lock key, ARGV[1] = owner token
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
```

Why the owner token matters: holder A's lock expires, B acquires it, then A finishes and calls a plain `DEL`, deleting **B's** lock. Comparing the token prevents that.

```csharp
public sealed class RedisLock(IConnectionMultiplexer redis)
{
    private const string ReleaseScript = """
        if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end
        return 0
        """;

    public async Task<string?> TryAcquireAsync(string resource, TimeSpan ttl)
    {
        var token = Guid.NewGuid().ToString("N");
        var ok = await redis.GetDatabase().StringSetAsync($"lock:{resource}", token, ttl, When.NotExists);
        return ok ? token : null;
    }

    public Task ReleaseAsync(string resource, string token) =>
        redis.GetDatabase().ScriptEvaluateAsync(ReleaseScript, [(RedisKey)$"lock:{resource}"], [token]);
}

// Usage
var token = await locks.TryAcquireAsync("claim:1007", TimeSpan.FromSeconds(30));
if (token is null) return;                       // someone else is working on it
try { await SettleClaimAsync(1007); }
finally { await locks.ReleaseAsync("claim:1007", token); }
```

### The problem: locks with TTLs are not safe on their own

```mermaid
sequenceDiagram
    participant A as Worker A
    participant L as Lock service
    participant B as Worker B
    participant St as Storage
    A->>L: acquire (TTL 30s)
    L-->>A: ok
    Note over A: GC pause 40s
    Note over L: lock expires
    B->>L: acquire
    L-->>B: ok
    B->>St: write
    Note over A: resumes, still believes it holds the lock
    A->>St: write (conflicts with B)
```

Any lock based on time can be violated by process pauses, slow networks or clock jumps. You cannot fix this from the client side alone.

### Fencing tokens

The lock service returns a **monotonically increasing token** with each grant. Every write to the protected resource includes the token, and **the resource rejects tokens lower than the highest it has seen**.

```text
A acquires lock -> token 33
A pauses; lock expires
B acquires lock -> token 34; B writes with token 34 -> storage records max = 34
A wakes, writes with token 33 -> storage rejects (33 < 34)
```

```sql
-- The resource enforces the fence (here, the claims table)
UPDATE Claims
SET Status = 'Settled', LastFenceToken = @token
WHERE ClaimId = 1007 AND LastFenceToken < @token;
-- 0 rows affected = stale lock holder; abort
```

Sources of fencing tokens: ZooKeeper `zxid` or znode version, etcd revision numbers, a database sequence, the lease token from a strongly consistent store. A plain Redis `SET NX` does not give you one (you could use `INCR` on a separate key, but then correctness relies on Redis durability and failover behaviour).

### The Redlock controversy

**Redlock** acquires the same lock on a majority of N independent Redis masters (for example 3 of 5) within a time limit, to survive a single Redis failure. Martin Kleppmann argued (2016) that it is unsafe for correctness because it depends on timing assumptions (bounded pauses, bounded clock drift) and provides no fencing tokens; Salvatore Sanfilippo (Redis's creator) responded defending it under its stated assumptions. The practical takeaway:

| Lock purpose | Recommendation |
| --- | --- |
| **Efficiency** (avoid doing the same work twice; occasional double execution is harmless) | A single Redis `SET NX PX` lock is fine |
| **Correctness** (double execution corrupts data or pays twice) | Use a consensus-backed store (etcd, ZooKeeper, a database with transactions) **and** fencing tokens, or design the operation to be idempotent / use optimistic concurrency so no lock is needed |

Often the best answer is to **avoid the lock**: a database unique constraint, a conditional update (`WHERE Status = 'Approved'`), optimistic concurrency with a version column, or partitioning work so each item has exactly one owner (a queue with competing consumers, a Kafka partition per consumer).

## 4. Consensus: Raft Intuition

Consensus lets a group of nodes agree on a sequence of values (a replicated log) even if some nodes crash, as long as a **majority** is alive. It is the foundation of etcd, Consul, CockroachDB, TiKV, Kafka's KRaft mode and many more. Paxos is the older, famously hard-to-understand algorithm; **Raft** was designed to be understandable.

**Key ideas**

- **Roles:** each node is a **leader**, **follower** or **candidate**. Only the leader accepts writes.
- **Terms:** time is divided into numbered terms. Each term has at most one leader. A higher term always wins; a node that sees a higher term steps down.
- **Election:** followers expect heartbeats. If a follower's randomised election timeout (for example 150 to 300 ms) passes without one, it becomes a candidate, increments the term, votes for itself and asks others. A node votes for at most one candidate per term, and only for a candidate whose log is at least as up to date as its own. A candidate with a majority of votes becomes leader. Randomised timeouts make split votes rare.
- **Log replication:** the leader appends a client's command to its log and sends `AppendEntries` to followers. Once a **majority** has stored the entry, it is **committed**; the leader applies it to its state machine and replies to the client. Followers apply committed entries in the same order.
- **Safety:** because any two majorities overlap in at least one node, a newly elected leader always has every committed entry.

```mermaid
sequenceDiagram
    participant C as Client
    participant L as Leader (term 5)
    participant F1 as Follower 1
    participant F2 as Follower 2
    participant F3 as Follower 3
    participant F4 as Follower 4
    C->>L: SET shard-map v7
    L->>F1: AppendEntries(term 5, index 42)
    L->>F2: AppendEntries(term 5, index 42)
    L->>F3: AppendEntries(term 5, index 42)
    L->>F4: AppendEntries(term 5, index 42)
    F1-->>L: ok
    F2-->>L: ok
    Note over L: leader + 2 followers = 3 of 5, majority, commit index 42
    L-->>C: committed
    F3-->>L: ok (late, still fine)
```

```text
Cluster size n, quorum = floor(n/2) + 1, tolerated failures f = n - quorum
n = 3 -> quorum 2, tolerates 1 failure
n = 4 -> quorum 3, tolerates 1 failure  (no better than 3, more replication cost)
n = 5 -> quorum 3, tolerates 2 failures
n = 7 -> quorum 4, tolerates 3 failures
Use odd sizes. More nodes = more fault tolerance but slower writes (more acks needed).
```

**Consequences for design**

- Every write needs a round trip to a majority, so consensus systems are for **small, critical metadata** (who is leader, config, locks, shard maps), not for high-volume business data.
- A minority partition **cannot** make progress: consensus chooses consistency over availability (CP in CAP terms; see "CAP Theorem & PACELC").
- Spread nodes across availability zones: 3 nodes in 3 zones survive one zone outage.

## 5. Coordination Services: ZooKeeper, etcd, Consul

| | ZooKeeper | etcd | Consul |
| --- | --- | --- | --- |
| Consensus | ZAB (Paxos-like) | Raft | Raft |
| Data model | Hierarchical znodes (ephemeral, sequential) | Flat key-value with revisions, leases, watches | Key-value + service catalogue |
| Known for | Hadoop, older Kafka versions (Kafka now uses KRaft), HBase | Kubernetes' backing store | Service discovery, health checks, service mesh |
| Primitives | Locks, leader election (recipes via Curator), watches | Leases, watches, transactions, election and lock APIs | Sessions, locks, health-checked service registry |

**Typical uses:** leader election, distributed locks with fencing (revisions/zxid), configuration storage with change notifications (watches), group membership (ephemeral nodes vanish when a client's session dies), shard/partition assignment, service registry.

In Azure-first designs you rarely run these directly: AKS uses etcd internally, Azure Blob leases or Cosmos DB with ETags handle simple leader election and locking, and Azure App Configuration stores configuration. Know the concepts; reach for the managed option first.

## 6. Clock Problems

### Wall clock vs monotonic clock

| | Wall clock (time-of-day) | Monotonic clock |
| --- | --- | --- |
| .NET | `DateTime.UtcNow`, `DateTimeOffset.UtcNow` | `Stopwatch.GetTimestamp()`, `Environment.TickCount64` |
| Meaning | Calendar time, comparable across machines (roughly) | Elapsed time on this machine since an arbitrary point |
| Can jump? | Yes: NTP corrections, manual changes, leap second handling | No, only moves forward |
| Use for | Timestamps shown to users, log times, expiry dates | Measuring durations, timeouts, rate limiter refills |

Measuring a duration with `DateTime.UtcNow` can produce negative or wildly wrong results if NTP adjusts the clock mid-measurement.

### NTP drift and skew

Machine clocks drift (quartz oscillators are imperfect); NTP corrects them periodically. Typical skew between servers is milliseconds within a data centre but can be much larger with misconfiguration or a VM that was paused. Consequences:

- **Last-write-wins by timestamp can lose data:** node A writes at 10:00:00.100 (its clock), node B writes later in real time but its clock says 10:00:00.050, so B's newer write is discarded.
- **Lease and lock expiry based on wall clocks** can overlap between nodes.
- **Ordering logs from different machines** by timestamp can show effects before causes.

Google Spanner's TrueTime exposes clock **uncertainty** as an interval and waits it out to provide external consistency; ordinary systems don't have that, so don't rely on wall-clock ordering across machines.

### Logical clocks: Lamport timestamps

A **Lamport clock** is a counter per node that captures **causal order** without physical time:

```text
Rules:
1. Before each local event, counter = counter + 1
2. When sending a message, attach counter
3. On receiving a message with timestamp t: counter = max(counter, t) + 1

Node A: event a1 (1), send m to B with t=2 (A's counter = 2)
Node B: local event b1 (1), receive m: max(1, 2) + 1 = 3
=> receive (3) is ordered after send (2), as causality requires.
```

Guarantee: if event X **happened-before** Y, then `L(X) < L(Y)`. The reverse is not true: `L(X) < L(Y)` doesn't mean X caused Y (they may be concurrent). Ties are broken by node ID for a total order.

**Vector clocks** keep one counter per node and can detect **concurrency** (neither happened before the other), which is how Dynamo-style stores detect conflicting writes. **Hybrid logical clocks (HLC)** combine physical time with a logical counter and are used by databases such as CockroachDB.

## 7. Unique ID Generation

| Approach | Example | Sortable by time? | Coordination | Size | Notes |
| --- | --- | --- | --- | --- | --- |
| Auto-increment / DB sequence | `IDENTITY`, `SEQUENCE` | Yes | The single DB | 8 bytes | Simple; DB becomes the bottleneck/SPOF; leaks volume ("we have 1,007 claims") |
| Sequence with block allocation (HiLo) | App reserves 1,000 IDs at a time | Roughly | DB once per block | 8 bytes | EF Core supports HiLo; gaps on restart |
| Ticket server | Dedicated DB issuing IDs (Flickr used two, odd/even) | Yes | Ticket server | 8 bytes | Two servers with `auto_increment_increment = 2` and offsets 1 and 2 for availability |
| UUID v4 | `Guid.NewGuid()` | No (random) | None | 16 bytes | Random inserts fragment B-tree indexes; large keys |
| UUID v7 | `Guid.CreateVersion7()` (.NET 9+) | Yes (ms timestamp prefix) | None | 16 bytes | Time-ordered, standard (RFC 9562); good default for new systems |
| Snowflake | 64-bit: time + machine + sequence | Yes | Assign machine IDs once | 8 bytes | Twitter's scheme; compact and fast |
| ULID / KSUID | Lexicographically sortable strings | Yes | None | 16 / 20 bytes | Popular in non-.NET stacks |

**UUID v4 vs v7.** v4 is 122 random bits: inserts land at random places in a clustered index, causing page splits and poor cache locality. v7 puts a 48-bit Unix millisecond timestamp first, so new IDs are roughly increasing and append near the end of the index (in PostgreSQL `uuid` and most stores). Caveat: SQL Server's `uniqueidentifier` sorts by a different byte order (the last bytes are compared first), so v7 does not give sequential order in a SQL Server index the way it does elsewhere; check current guidance, or use `NEWSEQUENTIALID()`, a `bigint` Snowflake ID, or store v7 as `binary(16)`.

### Snowflake bit layout

```text
 1 bit  | 41 bits                          | 10 bits         | 12 bits
 sign=0 | ms since custom epoch            | machine ID      | sequence within the ms
        |                                  | (5 DC + 5 node) |

Timestamp range: 2^41 ms = 2,199,023,255,552 ms
  / 1,000 = 2,199,023,255.552 s
  / 86,400 = ~25,451.7 days
  / 365.25 = ~69.7 years from the custom epoch
Machines: 2^10 = 1,024 generators
Sequence: 2^12 = 4,096 IDs per ms per generator = 4,096,000 IDs/s per generator
Shifts: timestamp << (10 + 12) = << 22, machine << 12, sequence in the low 12 bits
```

### C# Snowflake generator

```csharp
public sealed class SnowflakeIdGenerator
{
    private const int MachineBits = 10;
    private const int SequenceBits = 12;
    private const long MaxMachineId = (1L << MachineBits) - 1;     // 1,023
    private const long SequenceMask = (1L << SequenceBits) - 1;    // 4,095
    private const int MachineShift = SequenceBits;                 // 12
    private const int TimestampShift = SequenceBits + MachineBits; // 22

    // Custom epoch: 2024-01-01T00:00:00Z. Keeps IDs small and gives ~69 years of range from here.
    private static readonly long Epoch = new DateTimeOffset(2024, 1, 1, 0, 0, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();

    private readonly long _machineId;
    private readonly object _gate = new();
    private long _lastTimestamp = -1;
    private long _sequence;

    public SnowflakeIdGenerator(long machineId)
    {
        if (machineId is < 0 or > MaxMachineId)
            throw new ArgumentOutOfRangeException(nameof(machineId), $"Must be 0..{MaxMachineId}");
        _machineId = machineId;
    }

    public long NextId()
    {
        lock (_gate)
        {
            var now = CurrentMillis();

            if (now < _lastTimestamp)
            {
                // Clock moved backwards (NTP correction). Never issue IDs from the past: wait it out,
                // or throw if the jump is large.
                if (_lastTimestamp - now > 5) throw new InvalidOperationException("Clock moved backwards");
                while (now < _lastTimestamp) now = CurrentMillis();
            }

            if (now == _lastTimestamp)
            {
                _sequence = (_sequence + 1) & SequenceMask;
                if (_sequence == 0)                       // 4,096 IDs used this ms: spin to the next ms
                    while (now <= _lastTimestamp) now = CurrentMillis();
            }
            else
            {
                _sequence = 0;
            }

            _lastTimestamp = now;

            return ((now - Epoch) << TimestampShift)
                 | (_machineId << MachineShift)
                 | _sequence;
        }
    }

    public static (DateTimeOffset Time, long MachineId, long Sequence) Decode(long id) =>
    (
        DateTimeOffset.FromUnixTimeMilliseconds((id >> TimestampShift) + Epoch),
        (id >> MachineShift) & MaxMachineId,
        id & SequenceMask
    );

    private static long CurrentMillis() => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
}
```

```text
Worked example (epoch 2024-01-01):
  now - Epoch = 100,000 ms, machineId = 3, sequence = 5
  100,000 << 22 = 100,000 x 4,194,304 = 419,430,400,000
  3 << 12       = 3 x 4,096           =          12,288
  sequence      =                                    5
  id = 419,430,400,000 + 12,288 + 5 = 419,430,412,293   (OR equals + because bit ranges don't overlap)
```

**Operational notes:** machine IDs must be unique (assign from configuration, a Kubernetes StatefulSet ordinal, or lease one from etcd/a DB table at startup); the generator uses the wall clock, so clock jumps backwards must be handled as above; IDs are time-ordered only roughly across machines (k-sorted), not strictly; 64-bit IDs exceed JavaScript's safe integer range (2^53 - 1), so send them to browsers as strings.

## 8. Service Discovery

In a dynamic environment (autoscaling, rolling deployments, pods rescheduled), instance addresses change constantly. Service discovery answers "where are healthy instances of Policy service right now?"

```mermaid
graph LR
    Inst1["Policy instance 1"] -->|"register + heartbeat"| Reg["Service registry"]
    Inst2["Policy instance 2"] -->|"register + heartbeat"| Reg
    Claims["Claims service"] -->|"lookup policy-service"| Reg
    Claims -->|"call chosen instance"| Inst2
```

| Pattern | How | Examples |
| --- | --- | --- |
| **Client-side discovery** | Client queries the registry and load-balances itself | Consul + client library, Netflix Eureka + Ribbon, .NET `Microsoft.Extensions.ServiceDiscovery` |
| **Server-side discovery** | Client calls a stable address; a load balancer/proxy routes to healthy instances | Kubernetes Services (DNS name + virtual IP), Azure Container Apps internal ingress, AWS ALB |
| **DNS-based** | Service name resolves to instance IPs | Kubernetes headless services, Consul DNS; watch out for DNS caching and TTLs |
| **Service mesh** | Sidecar proxies (Envoy) get endpoints from a control plane and handle routing, retries, mTLS | Istio, Linkerd, Consul Connect |

Registries rely on **health checks and heartbeats**: instances that stop heartbeating are removed after a timeout (ephemeral registrations, like ZooKeeper ephemeral nodes or Consul sessions). In .NET Aspire, service discovery is configured for you between projects (see "Microservices with .NET Aspire" in the Web API section).

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Coordination is expensive and subtle: minimise it and use proven systems (etcd, ZooKeeper, managed equivalents).
- Leader election in practice is lease-based; a paused leader may not know it lost the lease.
- Time-based locks can be violated by pauses; use fencing tokens checked by the resource for correctness.
- Redis `SET NX PX` locks are fine for efficiency, not for correctness; Redlock is debated.
- Often you can avoid locks with idempotency, conditional updates, optimistic concurrency or single-owner partitioning.
- Raft: leader per term, log entries committed by a majority, odd cluster sizes, used for small critical metadata.
- Use monotonic clocks for durations; don't trust wall-clock ordering across machines.
- Lamport clocks capture causality; vector clocks detect concurrency.
- Prefer UUID v7 or Snowflake-style time-ordered IDs over random UUID v4 for index-friendly keys.

**Cheat sheet**

```text
Lease election : acquire key with TTL; renew at ~1/3 TTL; check lease before acting
Redis lock     : SET key token NX PX ttl; release with Lua compare-and-delete
Fencing        : lock returns increasing token; resource rejects token < max seen
Correctness    : consensus store + fencing, or no lock (idempotent / conditional update)
Raft           : terms, randomised election timeout, AppendEntries, commit on majority
Quorum         : floor(n/2)+1; 3 nodes tolerate 1, 5 tolerate 2; use odd sizes
Clocks         : durations = monotonic (Stopwatch); timestamps = UTC wall clock
Lamport        : tick before event; send t; on receive max(local, t) + 1
UUID v7        : 48-bit ms timestamp prefix; Guid.CreateVersion7() in .NET 9+
Snowflake      : 1 | 41 ts | 10 machine | 12 seq; ts << 22 | machine << 12 | seq; ~69.7 years
Discovery      : client-side (registry lookup) vs server-side (LB/K8s Service) vs mesh
```

**Checklist**

- [ ] Explain why a paused leader is dangerous and how leases plus fencing handle it
- [ ] Write a Redis lock acquire and safe release
- [ ] Explain fencing tokens with a timeline
- [ ] Summarise the Redlock debate and when a simple lock is enough
- [ ] Describe Raft elections, terms and majority commit
- [ ] Calculate quorum and tolerated failures for 3, 5 and 7 nodes
- [ ] Explain wall-clock vs monotonic clocks and Lamport timestamps
- [ ] Compare UUID v4, UUID v7, sequences and Snowflake IDs
- [ ] Write the Snowflake bit arithmetic and compute its time range
- [ ] Compare client-side and server-side service discovery

**Interview questions (short answers)**

1. **How do you ensure only one instance runs a scheduled job?** Lease-based leader election or a lock in a consistent store, plus making the job idempotent.
2. **Why do distributed locks need a TTL?** So a crashed holder doesn't block everyone forever; but the TTL means a paused holder can lose the lock without knowing.
3. **What is a fencing token?** A monotonically increasing number issued with each lock grant; the protected resource rejects requests carrying an older token.
4. **Why must lock release compare the owner token?** Otherwise a holder whose lock expired could delete another holder's lock.
5. **What is the Redlock controversy?** Whether acquiring locks on a majority of Redis nodes is safe; critics note it relies on timing assumptions and lacks fencing, so it's unsuitable when correctness depends on the lock.
6. **What is consensus used for?** Agreeing on leaders, configuration, locks and replicated logs despite node failures.
7. **How does Raft elect a leader?** A follower that misses heartbeats becomes a candidate, increments the term and requests votes; a majority makes it leader.
8. **When is a Raft log entry committed?** When it is stored on a majority of nodes in the leader's current term.
9. **Why odd cluster sizes?** A 4-node cluster tolerates the same single failure as 3 nodes but needs more acknowledgements; odd sizes maximise tolerance per node.
10. **Why not use DateTime.UtcNow to measure durations?** The wall clock can jump (NTP, manual changes); use a monotonic clock like `Stopwatch`.
11. **What do Lamport timestamps guarantee?** If X happened before Y, X's timestamp is smaller; they don't detect concurrent events (vector clocks do).
12. **Why is UUID v4 bad as a clustered index key?** Random values insert all over the B-tree, causing page splits, fragmentation and poor cache use.
13. **Describe the Snowflake ID layout.** 1 sign bit, 41 bits of milliseconds since a custom epoch, 10 bits machine ID, 12 bits sequence: about 69.7 years, 1,024 machines, 4,096 IDs per ms per machine.
14. **What happens if the clock goes backwards in a Snowflake generator?** It must not issue IDs with an older timestamp; wait until the clock catches up or fail.
15. **Client-side vs server-side discovery?** Client-side: the caller queries the registry and picks an instance. Server-side: the caller uses a stable address and a load balancer picks.
