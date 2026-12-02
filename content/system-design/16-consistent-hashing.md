# Consistent Hashing

Consistent hashing maps keys to servers so that adding or removing a server moves only a small fraction of keys. This page covers why `hash % N` breaks when N changes, the hash ring, virtual nodes, adding and removing nodes, replication on the ring, a C# implementation, where it is used, and the rendezvous and jump hash alternatives.

## 1. The Problem with `hash % N`

The simplest way to spread keys over N servers (cache nodes, shards) is:

```text
server = hash(key) % N
```

This works perfectly while N is fixed. When N changes (a node dies, or you add capacity), almost every key maps to a different server.

```text
Example keys with hash values 0..11, going from N = 3 to N = 4:

hash:     0  1  2  3  4  5  6  7  8  9  10 11
% 3:      0  1  2  0  1  2  0  1  2  0  1  2
% 4:      0  1  2  3  0  1  2  3  0  1  2  3
same?     Y  Y  Y  N  N  N  N  N  N  N  N  N    -> 3 of 12 stay = 25%, 75% move
```

General result: going from N to N+1 servers, a key stays only if `h % N == h % (N+1)`, which happens for about `1/(N+1)` of keys.

```text
Fraction of keys that MOVE when going N -> N+1 with modulo:  N / (N+1)
  3 -> 4    : 3/4   = 75%
  10 -> 11  : 10/11 ~ 91%
  100 -> 101: ~99%
Ideal (only the new node's fair share moves): 1 / (N+1)
  10 -> 11  : 1/11  ~ 9%
```

**Why this matters:**

- **Distributed cache**: 91% of keys suddenly miss. Every miss goes to the database, which may collapse (a cache stampede, see Caching).
- **Sharded database**: you must physically copy ~91% of the data to add one server.

Consistent hashing reduces movement to roughly `K/N` keys (K = total keys, N = nodes).

## 2. The Hash Ring

Imagine the output space of a hash function (for example 0 to 2^32 - 1) bent into a circle.

1. Hash each **node** (e.g. `hash("cache-A")`) to a position on the ring.
2. Hash each **key** (e.g. `hash("claim:1007")`) to a position on the ring.
3. Walk **clockwise** from the key's position; the first node you meet owns the key.

```mermaid
graph LR
    K1(("key claim:1007")) -->|"clockwise"| B["Node B"]
    A["Node A at 0.10"] --> B["Node B at 0.45"]
    B --> C["Node C at 0.80"]
    C -->|"wraps around"| A
    K2(("key policy:POL-1001")) -->|"clockwise"| A
```

```text
Ring positions shown as fractions of 2^32:
  Node A = 0.10   Node B = 0.45   Node C = 0.80
  key k1 = 0.30   -> next node clockwise = B
  key k2 = 0.90   -> wraps past 1.0 -> next = A
  key k3 = 0.60   -> C
Ownership: A owns (0.80, 0.10], B owns (0.10, 0.45], C owns (0.45, 0.80]
```

Each node owns the arc between its predecessor and itself.

## 3. Adding and Removing Nodes

**Adding node D at 0.60:** D takes over the arc (0.45, 0.60] from C. Only keys in that arc move. A and B are untouched.

```mermaid
graph LR
    A["A 0.10"] --> B["B 0.45"]
    B --> D["D 0.60 (new)"]
    D --> C["C 0.80"]
    C --> A
```

**Removing node B:** its arc (0.10, 0.45] goes to the next node clockwise, C (or D). Only B's keys move.

```text
Keys moved on add/remove ~ K / N  (one node's share)
K = 10 million keys, N = 10 nodes -> adding the 11th moves ~ 10e6 / 11 ~ 0.91 million
With modulo it would be ~ 10e6 * 10/11 ~ 9.1 million
```

## 4. Virtual Nodes for Balance

With only one point per node, arcs are random lengths. With 3 nodes one might own 60% of the ring. And when a node leaves, **all** of its load lands on a single neighbour.

**Virtual nodes (vnodes)**: place each physical node at many points (e.g. `hash("A#0")`, `hash("A#1")`, ... `hash("A#149")`).

```mermaid
graph LR
    A0["A#0"] --> B0["B#0"]
    B0 --> C0["C#0"]
    C0 --> A1["A#1"]
    A1 --> C1["C#1"]
    C1 --> B1["B#1"]
    B1 --> A2["A#2"]
    A2 --> B2["B#2"]
    B2 --> C2["C#2"]
    C2 --> A0
```

Benefits:

- **Even distribution**: with 100 to 200 vnodes per node, each node's share is close to 1/N (standard deviation shrinks roughly with `1/sqrt(vnodes)`).
- **Spread recovery load**: when A fails, its many small arcs go to many different neighbours, not just one.
- **Heterogeneous hardware**: give a bigger server more vnodes (weight).

Cost: more memory for the ring and slightly slower rebuilds; lookups stay O(log V) with binary search (V = total vnodes).

```text
Ring size: 50 nodes x 200 vnodes = 10,000 entries
Each entry: 4-byte hash + reference ~ 16 bytes -> ~160 KB. Trivial.
Lookup: binary search over 10,000 -> ~ log2(10,000) ~ 14 comparisons.
```

## 5. Replication on the Ring

To store R copies, put the key on the owner **and the next R-1 distinct physical nodes** clockwise (skip vnodes belonging to a node already chosen). This list is the key's **preference list** in Dynamo terms.

```mermaid
graph LR
    K(("key")) --> N1["Node B: replica 1"]
    N1 --> N2["Node D: replica 2"]
    N2 --> N3["Node C: replica 3"]
```

- Rack/zone awareness: also skip nodes in the same availability zone so replicas survive a zone outage (Cassandra's `NetworkTopologyStrategy`).
- Combined with quorums (W + R > N) for tunable consistency (see Consistency Models and Database Replication).

## 6. C# Implementation

Key point: use a **stable hash**. `string.GetHashCode()` is **randomised per process** in .NET Core and later, so two servers (or one server after restart) would compute different positions. Use MD5, SHA-256, MurmurHash, or `XxHash32`/`XxHash64` from the `System.IO.Hashing` package.

```csharp
using System.Security.Cryptography;
using System.Text;

public sealed class ConsistentHashRing
{
    private readonly int _virtualNodes;
    private readonly SortedDictionary<uint, string> _ring = new();
    private uint[] _positions = [];                 // sorted snapshot for binary search
    private readonly object _lock = new();

    public ConsistentHashRing(int virtualNodes = 150) => _virtualNodes = virtualNodes;

    public void AddNode(string node)
    {
        lock (_lock)
        {
            for (int i = 0; i < _virtualNodes; i++)
                _ring[Hash($"{node}#{i}")] = node;  // rare collisions just overwrite
            _positions = _ring.Keys.ToArray();
        }
    }

    public void RemoveNode(string node)
    {
        lock (_lock)
        {
            for (int i = 0; i < _virtualNodes; i++)
            {
                uint h = Hash($"{node}#{i}");
                if (_ring.TryGetValue(h, out var owner) && owner == node)
                    _ring.Remove(h);
            }
            _positions = _ring.Keys.ToArray();
        }
    }

    public string GetNode(string key)
    {
        var positions = _positions;                 // read the snapshot once
        if (positions.Length == 0) throw new InvalidOperationException("Ring is empty");

        uint h = Hash(key);
        int idx = Array.BinarySearch(positions, h);
        if (idx < 0) idx = ~idx;                    // first position >= h
        if (idx == positions.Length) idx = 0;       // wrap around the ring
        return _ring[positions[idx]];
    }

    // R distinct physical nodes clockwise from the key (preference list)
    public IReadOnlyList<string> GetNodes(string key, int replicas)
    {
        var positions = _positions;
        var result = new List<string>(replicas);
        int idx = Array.BinarySearch(positions, Hash(key));
        if (idx < 0) idx = ~idx;

        for (int i = 0; i < positions.Length && result.Count < replicas; i++)
        {
            string node = _ring[positions[(idx + i) % positions.Length]];
            if (!result.Contains(node)) result.Add(node);
        }
        return result;
    }

    private static uint Hash(string value)
    {
        // Stable across processes and machines. XxHash32 is faster if you add System.IO.Hashing.
        byte[] digest = MD5.HashData(Encoding.UTF8.GetBytes(value));
        return BitConverter.ToUInt32(digest, 0);
    }
}
```

```csharp
var ring = new ConsistentHashRing(virtualNodes: 150);
ring.AddNode("redis-a:6379");
ring.AddNode("redis-b:6379");
ring.AddNode("redis-c:6379");

string node = ring.GetNode("claim:1007");               // e.g. "redis-b:6379"
var replicas = ring.GetNodes("policy:POL-1001", 2);     // owner + next distinct node
```

Notes on the implementation:

- `SortedDictionary` gives ordered storage; the `uint[]` snapshot gives fast, lock-free binary-search lookups. Reads vastly outnumber membership changes, so rebuilding the array on change is fine.
- A production version would add weights (vnodes per node), measure distribution, and handle a `_ring` read racing with a remove (e.g. keep an immutable snapshot of both the array and the map together).
- MD5 is used here for distribution, not security.

**Quick distribution check** you can run:

```csharp
var counts = new Dictionary<string, int>();
for (int i = 0; i < 100_000; i++)
{
    var n = ring.GetNode($"claim:{i}");
    counts[n] = counts.GetValueOrDefault(n) + 1;
}
// With 150 vnodes each of 3 nodes typically lands within a few % of 33,333.
```

## 7. Where Consistent Hashing Is Used

| System | How |
| --- | --- |
| **Amazon Dynamo / DynamoDB** (original paper) | Ring with virtual nodes, preference lists for replication |
| **Apache Cassandra / ScyllaDB** | Token ring; each node owns token ranges (vnodes via `num_tokens`) |
| **Riak** | Ring partitioned into a fixed number of partitions |
| **Memcached clients** (Ketama) | Client-side ring selects the cache server |
| **Load balancers** | Envoy ring hash and Maglev, NGINX `hash ... consistent`, HAProxy `hash-type consistent`: sticky routing that survives backend changes |
| **CDNs and distributed caches** | Route a URL to the same edge cache server to maximise hit ratio |
| **Discord, Akka cluster sharding, Orleans-style systems** | Route entities/actors to nodes |

Note: **Redis Cluster** does not use a ring; it uses **16,384 fixed hash slots** (`CRC16(key) % 16384`) assigned to nodes, a "fixed logical partitions" approach with the same goal (see Database Sharding & Partitioning). Azure Cache for Redis clustering uses the same slots.

```mermaid
graph LR
    App["Claims API instances"] --> Ring["Client-side ring"]
    Ring --> R1["Cache node 1"]
    Ring --> R2["Cache node 2"]
    Ring --> R3["Cache node 3"]
```

## 8. Alternatives

### 8.1 Rendezvous hashing (highest random weight)

For each key, compute a score for **every** node, `score = hash(key, node)`, and pick the node with the highest score. For R replicas, pick the top R.

```csharp
static string PickNode(string key, IReadOnlyList<string> nodes) =>
    nodes.MaxBy(n => Hash($"{key}|{n}"))!;     // Hash = the stable hash from above
```

- When a node is removed, only its keys move (each to its second-highest node); when added, it wins only ~1/(N+1) of keys.
- Naturally balanced without virtual nodes; trivial to implement.
- Lookup is **O(N)** per key, fine for tens of nodes, slow for thousands (hierarchical variants exist).

### 8.2 Jump consistent hash

A tiny algorithm (Google, 2014) that maps a 64-bit key to a bucket `0..N-1` with almost perfect balance and no memory:

```csharp
static int JumpHash(ulong key, int buckets)
{
    long b = -1, j = 0;
    while (j < buckets)
    {
        b = j;
        key = key * 2862933555777941757UL + 1;
        j = (long)((b + 1) * ((double)(1L << 31) / ((key >> 33) + 1)));
    }
    return (int)b;
}
```

- O(log N) time, zero memory, perfectly even, only `1/N` of keys move when growing from N-1 to N.
- Limitation: buckets are numbered; you can only add or remove at the **end**. Removing an arbitrary failed node is not supported, so it suits **data shards with replication** rather than cache nodes that fail randomly.

### 8.3 Comparison

| Approach | Movement on change | Balance | Lookup cost | Memory | Arbitrary node removal |
| --- | --- | --- | --- | --- | --- |
| `hash % N` | ~N/(N+1) of keys | Perfect | O(1) | None | Yes, but remaps everything |
| Ring, no vnodes | ~K/N | Poor | O(log N) | O(N) | Yes |
| Ring with vnodes | ~K/N | Good | O(log V) | O(V) | Yes |
| Rendezvous | ~K/N | Good | O(N) | O(N) | Yes |
| Jump hash | ~K/N | Perfect | O(log N) | None | No (end only) |
| Fixed slots (Redis Cluster) | Only moved slots | Good | O(1) | Slot table | Yes (reassign slots) |

## 9. Practical Concerns

- **Membership**: every client must agree on the node list. Use configuration, a coordination service (ZooKeeper, etcd, Consul, see Distributed Coordination), or gossip (Cassandra).
- **Data movement is still real**: consistent hashing reduces **how much** moves; you still stream that data or accept cache misses while it warms.
- **Hot keys**: consistent hashing balances key **counts**, not traffic. One very hot key still lands on one node. Fix with replication of hot keys, local caching, or key salting.
- **Bounded loads**: "consistent hashing with bounded loads" caps each node at (1 + e) x average load and spills to the next node; used in some load balancers.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `hash % N` remaps about N/(N+1) of keys when a node is added; consistent hashing remaps about 1/(N+1).
- Nodes and keys are hashed onto the same ring; a key belongs to the first node clockwise.
- Virtual nodes give even distribution, spread recovery load, and allow weighting.
- Replication uses the next R distinct physical nodes clockwise, ideally in different zones.
- Use a stable hash; never `string.GetHashCode()` in .NET Core, which is randomised per process.
- Lookups are a binary search over sorted ring positions.
- Rendezvous and jump hash are simpler alternatives with different trade-offs.
- It balances keys, not hot-key traffic.

**Cheat sheet**

```text
Modulo: N -> N+1 moves N/(N+1) keys (10 -> 11 = 91%)
Ring:   N -> N+1 moves ~1/(N+1)       (10 -> 11 = 9%)
Lookup: hash(key) -> binary search sorted positions -> first >= h, wrap to 0
Vnodes: 100-200 per node; more vnodes = smoother; weight = vnode count
Replicas: next R distinct physical nodes clockwise, zone-aware
Stable hash: MD5 / Murmur / XxHash (System.IO.Hashing), not GetHashCode
Rendezvous: max(hash(key,node)), O(N), no vnodes needed
Jump hash: O(log N), no memory, add/remove only at the end
Redis Cluster: 16,384 fixed slots, CRC16(key) % 16384
```

**Checklist**

- [ ] Show with numbers why `hash % N` fails on resize
- [ ] Draw a hash ring with nodes and keys and find owners
- [ ] Explain what moves when a node is added or removed
- [ ] Explain virtual nodes and three reasons to use them
- [ ] Describe replication with a preference list
- [ ] Implement a ring in C# with binary search and a stable hash
- [ ] Name systems that use consistent hashing
- [ ] Compare ring, rendezvous and jump hash

**Interview questions (short answers)**

1. **What problem does consistent hashing solve?** Minimising key movement when nodes are added or removed, so caches keep their hit ratio and shards move little data.
2. **What fraction of keys move with modulo hashing going from 4 to 5 nodes?** 80%; only keys where `h % 4 == h % 5` stay (1/5).
3. **How does the ring assign a key?** Hash the key onto the ring and walk clockwise to the first node position.
4. **What happens when a node is removed?** Its arcs are taken over by the next nodes clockwise; other keys are unaffected.
5. **Why virtual nodes?** To balance load, spread a failed node's keys over many nodes, and give bigger servers more weight.
6. **How many virtual nodes per server?** Commonly 100 to 256; more gives better balance at slightly more memory.
7. **How is replication done on the ring?** Store on the owner plus the next R-1 distinct physical nodes clockwise, skipping same-zone nodes if possible.
8. **Why not `string.GetHashCode()` in .NET?** It is randomised per process, so different servers compute different positions; use a stable hash.
9. **What is the lookup complexity?** O(log V) with binary search over V sorted virtual node positions.
10. **Does consistent hashing fix hot keys?** No; it balances key counts. Hot keys need caching, replication or salting.
11. **What is rendezvous hashing?** Each key picks the node with the highest hash(key, node) score; O(N) lookup, naturally balanced.
12. **What is jump consistent hash and its limitation?** A memoryless O(log N) bucket function with perfect balance; buckets can only be added or removed at the end.
13. **Does Redis Cluster use consistent hashing?** Not a ring; it uses 16,384 fixed hash slots assigned to nodes, moving slots to rebalance.
14. **Where is consistent hashing used?** Dynamo, Cassandra, Riak, Memcached clients, Envoy/NGINX/HAProxy load balancing, CDN cache routing.
