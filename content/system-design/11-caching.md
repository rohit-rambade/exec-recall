# Caching

A cache keeps a copy of data in a faster or closer place so repeated reads skip slow work. This page covers where caches live, the main caching patterns with sequence diagrams, eviction policies, invalidation, the classic failure modes (stampede, penetration, avalanche, hot keys) and their fixes, cache vs database consistency, Redis data structures, and sizing. For ASP.NET Core specifics (`IMemoryCache`, `HybridCache`, output caching, ETags) see the "Caching" page in the Web API section.

## 1. Why Cache

```text
Read a claim from SQL (indexed query + network)      ~2-5 ms
Read the same claim from Redis                       ~0.5-1 ms
Read it from in-process memory                       ~0.0001 ms (100 ns)

10,000 reads/s with a 90% hit ratio:
  DB load drops from 10,000 to 1,000 queries/s (10x less)
  Average latency (Redis 1 ms, DB 5 ms): 0.9 x 1 + 0.1 x (1 + 5) = 0.9 + 0.6 = 1.5 ms
```

Caching helps when data is **read much more often than it changes**, is **expensive** to compute or fetch, and can tolerate some **staleness**. It also protects downstream systems (databases, third-party APIs) from load spikes.

Every cache raises the same four questions: *How stale can it be? Who may see it? How is it invalidated? What happens when the cache is down?*

## 2. Where Caches Live

```mermaid
graph LR
    B["Browser cache"] --> CDN["CDN edge"]
    CDN --> RP["Reverse proxy / gateway cache"]
    RP --> APP["App: in-memory cache"]
    APP --> DC["Distributed cache: Redis"]
    DC --> DB["Database: buffer pool"]
```

| Layer | Examples | Latency | Shared? | Best for | Watch out |
| --- | --- | --- | --- | --- | --- |
| **Client** | Browser HTTP cache, mobile app storage, service worker | 0 network | Per user | Static assets, user's own data | Hard to invalidate; respect `Cache-Control` |
| **CDN** | Azure Front Door, CloudFront, Cloudflare | Nearby edge, ~10-30 ms | All users per PoP | Images, JS/CSS, public API responses (see Content Delivery Networks (CDN)) | Never cache per-user data publicly |
| **Reverse proxy / gateway** | NGINX, Varnish, ASP.NET Core output cache, API Management | In data centre | All users | Whole HTTP responses | Cache keys must include auth-relevant varies |
| **Application in-memory** | `IMemoryCache`, `HybridCache` L1, Caffeine (Java) | ~100 ns | Per instance | Reference data, config, very hot keys | Each instance has its own copy; invalidation across instances |
| **Distributed** | Redis / Azure Cache for Redis / Azure Managed Redis, Memcached, Valkey | ~0.5-1 ms | All instances | Shared app data, sessions, counters, rate limits | Network hop, serialisation, cache is a dependency |
| **Database** | SQL Server buffer pool, plan cache, materialised views | Inside DB | All queries | Hot pages | Not under your direct control |

A common combination is a **two-level cache**: small in-memory L1 per instance (seconds) in front of Redis L2 (minutes), which is what `HybridCache` in .NET 9+ gives you.

## 3. Caching Patterns

### Cache-aside (lazy loading)

The application owns the logic: check the cache, on miss read the DB and populate the cache. The most common pattern.

```mermaid
sequenceDiagram
    participant App
    participant Cache
    participant DB
    App->>Cache: GET claim:1007
    Cache-->>App: miss
    App->>DB: SELECT claim 1007
    DB-->>App: row
    App->>Cache: SET claim:1007 (TTL 5 min)
    App-->>App: return claim
```

On write: update the DB, then **delete** the cache key (next read reloads it).

Pros: only requested data is cached; cache failure degrades to DB reads. Cons: first request is a miss; stale data possible between DB write and cache delete; stampedes on popular misses.

```csharp
public class ClaimReader(ClaimsDbContext db, IDistributedCache cache, ILogger<ClaimReader> log)
{
    private static readonly DistributedCacheEntryOptions Ttl = new()
    {
        AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(5)
    };

    public async Task<ClaimDto?> GetAsync(int claimId, CancellationToken ct)
    {
        string key = $"claim:{claimId}";

        try
        {
            byte[]? cached = await cache.GetAsync(key, ct);
            if (cached is not null)
                return JsonSerializer.Deserialize<ClaimDto>(cached);
        }
        catch (Exception ex)            // cache down: fall back to DB, don't fail the request
        {
            log.LogWarning(ex, "Cache read failed for {Key}", key);
        }

        var claim = await db.Claims.AsNoTracking()
            .Where(c => c.ClaimId == claimId)
            .Select(c => new ClaimDto(c.ClaimId, c.Status, c.Amount, c.UpdatedAt))
            .FirstOrDefaultAsync(ct);

        if (claim is not null)
        {
            try { await cache.SetAsync(key, JsonSerializer.SerializeToUtf8Bytes(claim), Ttl, ct); }
            catch (Exception ex) { log.LogWarning(ex, "Cache write failed for {Key}", key); }
        }
        return claim;
    }

    public async Task UpdateStatusAsync(int claimId, string status, CancellationToken ct)
    {
        await db.Claims.Where(c => c.ClaimId == claimId)
            .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, status), ct);
        await cache.RemoveAsync($"claim:{claimId}", ct);     // invalidate after the DB commit
    }
}
```

### Read-through

The cache itself loads from the DB on a miss (via a loader configured in the cache library or provider). The application only talks to the cache.

```mermaid
sequenceDiagram
    participant App
    participant Cache
    participant DB
    App->>Cache: get(claim:1007)
    Cache->>DB: load on miss
    DB-->>Cache: row
    Cache-->>App: claim (now cached)
```

Same behaviour as cache-aside, but the loading logic is centralised. `HybridCache.GetOrCreateAsync` is effectively read-through from the caller's point of view.

### Write-through

Writes go to the cache, which synchronously writes to the DB before acknowledging.

```mermaid
sequenceDiagram
    participant App
    participant Cache
    participant DB
    App->>Cache: set claim:1007 status=Approved
    Cache->>DB: UPDATE (synchronous)
    DB-->>Cache: ok
    Cache-->>App: ok
```

Pros: cache is always fresh for written data. Cons: higher write latency; caches data that may never be read (combine with TTL).

### Write-behind (write-back)

Writes go to the cache and are acknowledged immediately; the cache flushes to the DB asynchronously, often in batches.

```mermaid
sequenceDiagram
    participant App
    participant Cache
    participant DB
    App->>Cache: INCR views:post:42
    Cache-->>App: ok (fast)
    Note over Cache,DB: every few seconds
    Cache->>DB: batch UPDATE view counts
```

Pros: very fast writes, absorbs write bursts, batching reduces DB load. Cons: **data loss** if the cache dies before flushing; DB is behind. Good for counters, analytics, likes; bad for money.

### Refresh-ahead

Popular entries are refreshed **before** they expire (e.g. when 80% of the TTL has passed and the key is read), so users rarely see a miss.

Pros: low latency for hot keys, no expiry spikes. Cons: wasted refreshes for keys that are not read again; more complex.

| Pattern | Read path | Write path | Consistency | Best for |
| --- | --- | --- | --- | --- |
| Cache-aside | App checks cache, loads DB on miss | App writes DB, deletes key | Eventual (TTL + delete) | General purpose default |
| Read-through | Cache loads DB on miss | Usually with write-through or invalidation | Same as cache-aside | Centralised loading logic |
| Write-through | Cache hit | Cache writes DB synchronously | Fresh for written keys | Read-after-write heavy data |
| Write-behind | Cache hit | Cache acks, writes DB later | DB lags; risk of loss | Counters, metrics, high write bursts |
| Refresh-ahead | Cache hit, background refresh | Any | Bounded staleness | Hot keys with predictable access |

## 4. Eviction Policies

When the cache is full, something must go.

| Policy | Evicts | Good for | Weakness |
| --- | --- | --- | --- |
| **LRU** (least recently used) | Entry not accessed for the longest time | General workloads with recency | A one-off scan can flush hot items |
| **LFU** (least frequently used) | Entry with fewest accesses | Stable popularity (top products) | Old popular items linger; needs decay |
| **FIFO** | Oldest inserted | Simple, streaming | Ignores popularity |
| **TTL-based** | Entries past their expiry | Freshness control | Not a size policy by itself |
| **Random** | Random entry | Very cheap | Unpredictable |

Redis `maxmemory-policy` options include `allkeys-lru`, `allkeys-lfu`, `volatile-lru` (only keys with TTL), `volatile-ttl`, `allkeys-random` and `noeviction` (writes fail when full). For a pure cache, `allkeys-lru` or `allkeys-lfu` is typical; check what your managed Redis tier defaults to.

## 5. Invalidation Strategies

> "There are only two hard things in computer science: cache invalidation and naming things." (Phil Karlton)

| Strategy | How | Staleness | Notes |
| --- | --- | --- | --- |
| **TTL expiry** | Every entry expires after N seconds | Up to TTL | Simplest; always set one as a safety net |
| **Delete on write** | After DB commit, delete the key | Small window | Prefer delete over update to avoid races with concurrent writers |
| **Update on write** | After DB commit, write the new value | Small window | Two concurrent writers can leave the older value in cache |
| **Event-driven** | DB change publishes an event (outbox, CDC like Debezium, SQL change tracking); a consumer invalidates keys | Seconds | Decoupled; works across services (see Distributed Transactions: Saga & Outbox) |
| **Versioned keys** | Key includes a version: `catalog:v42:product:7`; bump version to invalidate a whole group | None for new readers | Old keys age out via TTL; great for "invalidate everything for tenant X" |
| **Tag-based** | Entries tagged (`tenant:5`), invalidate by tag | Small window | `HybridCache` and output cache support tags |
| **Pub/sub broadcast** | Publish "invalidate key" to all instances to clear L1 caches | Small window | Needed for in-memory caches across many instances |

**Delete-after-commit race (why short TTLs still matter):**

```text
t1  Reader: cache miss, reads DB -> old value v1
t2  Writer: updates DB to v2, deletes cache key
t3  Reader: writes v1 into cache   <- stale until TTL expires
Fixes: short TTL; delayed second delete ("double delete" ~1 s later);
       version check on SET (only set if version newer); or event-driven invalidation
```

## 6. Cache Problems and Fixes

### Cache stampede (thundering herd / dog-piling)

A hot key expires; thousands of concurrent requests miss at once and all hit the DB.

Fixes:

- **Request coalescing / single flight**: only one request per key loads from the DB; others wait for its result. `HybridCache` does this within an instance.
- **Distributed lock**: `SET lock:key token NX PX 5000` in Redis; the winner loads, others wait briefly or serve stale.
- **Serve stale while revalidating**: keep a soft expiry; past it, one request refreshes while others get the old value.
- **Refresh-ahead** and **probabilistic early expiration** (refresh slightly before TTL with increasing probability).

```csharp
// .NET 9+ HybridCache: L1 memory + L2 (Redis) with built-in stampede protection per key
builder.Services.AddStackExchangeRedisCache(o => o.Configuration = redisConn);
builder.Services.AddHybridCache(o => o.DefaultEntryOptions = new HybridCacheEntryOptions
{
    Expiration = TimeSpan.FromMinutes(5),
    LocalCacheExpiration = TimeSpan.FromSeconds(30)
});

public async Task<PolicyDto?> GetPolicyAsync(int id, CancellationToken ct) =>
    await hybridCache.GetOrCreateAsync(
        $"policy:{id}",
        async token => await LoadPolicyFromDbAsync(id, token),   // runs once per key per instance
        tags: ["policies"],
        cancellationToken: ct);
```

### Cache penetration

Requests for keys that **do not exist** (e.g. `GET /claims/99999999` from a bot) always miss the cache and hit the DB.

Fixes:

- **Cache negative results**: store a "not found" marker with a short TTL (30-60 s).
- **Bloom filter** in front of the DB: a compact probabilistic set of existing IDs; "definitely not present" skips the DB. False positives are possible, false negatives are not.
- **Validate input** (ID format, ranges) and **rate limit** abusive clients (see Rate Limiting & Throttling).

### Cache avalanche

Many keys expire at the **same moment** (all loaded at startup with the same TTL), or the cache cluster restarts empty, and the DB is flooded.

Fixes:

- **Jittered TTLs**: TTL = base + random(0, 20% of base).
- **Warm the cache** before shifting traffic; ramp traffic gradually.
- **High availability for the cache** (replicas, clustering) and **circuit breakers / load shedding** in front of the DB (see Resilience Patterns).

```csharp
var ttl = TimeSpan.FromMinutes(10) + TimeSpan.FromSeconds(Random.Shared.Next(0, 120));   // 10-12 min
```

### Hot keys

One key gets a huge share of traffic (a viral post, a flash-sale product) and overloads the single Redis shard that owns it.

Fixes:

- **Local L1 cache** for that key on each app instance (even 1-5 seconds removes most Redis traffic).
- **Replicate the key**: store copies `product:7#0` … `product:7#9` and read a random copy; write to all.
- **Read replicas** in the Redis cluster for read-heavy keys.
- For hot **counters**, shard the counter (`likes:42:0..15`) and sum periodically.

| Problem | Cause | Fix |
| --- | --- | --- |
| Stampede | Hot key expires, many concurrent misses | Single flight / locking, HybridCache, stale-while-revalidate, refresh-ahead |
| Penetration | Lookups for non-existent keys | Cache nulls briefly, Bloom filter, input validation, rate limits |
| Avalanche | Many keys expire together or cache restarts | Jittered TTLs, warming, HA cache, circuit breaker |
| Hot key | One key gets most traffic | Local cache, key replication, read replicas, sharded counters |
| Big key | One value is huge (MBs) | Split, compress, store in Blob and cache a reference |

## 7. Consistency Between Cache and Database

The cache is a replica of the database, so it is **eventually consistent** by nature (see Consistency Models).

- **Database is the source of truth.** Write to the DB first, then invalidate. Never write only to the cache for important data (unless you deliberately use write-behind with acceptable loss).
- **Prefer delete over update** on write; concurrent writers updating the cache can leave it with the older value.
- **Always set a TTL**, even with explicit invalidation, so bugs self-heal.
- **Read-your-writes**: after a user changes data, read from the DB (or update the cache in the same request) so they see their change.
- **Do not cache data where staleness is dangerous** on the decision path: approve a claim using a DB read with concurrency checks, not a cached status.
- **Cache failure must not be fatal**: wrap cache calls, fall back to DB, protect the DB with timeouts and circuit breakers.

```mermaid
sequenceDiagram
    participant API
    participant DB
    participant Outbox as Outbox / CDC
    participant Cache
    API->>DB: UPDATE claim + INSERT outbox event (one transaction)
    DB-->>API: commit
    API->>Cache: DEL claim:1007 (fast path)
    Outbox->>Cache: DEL claim:1007 (reliable path, retried)
```

## 8. Redis Data Structures and Use Cases

| Structure | Commands | Use cases |
| --- | --- | --- |
| **String** | `GET`, `SET key val EX 300 NX`, `INCR`, `INCRBY` | Cached JSON objects, counters, distributed locks (`SET NX PX`), idempotency keys |
| **Hash** | `HSET`, `HGET`, `HINCRBY` | Object fields (session data, user profile) updated individually |
| **List** | `LPUSH`, `LRANGE`, `LTRIM` | Recent items (last 100 activities), simple queues |
| **Set** | `SADD`, `SISMEMBER`, `SINTER` | Unique visitors, tags, "who liked this" |
| **Sorted set** | `ZADD`, `ZINCRBY`, `ZREVRANGE`, `ZRANGEBYSCORE` | Leaderboards, top-N, time-ordered feeds, sliding-window rate limiting, delayed jobs |
| **Bitmap / HyperLogLog** | `SETBIT`, `PFADD`, `PFCOUNT` | Daily active flags; approximate unique counts with ~12 KB per counter |
| **Stream** | `XADD`, `XREADGROUP` | Lightweight event log with consumer groups |
| **Pub/Sub** | `PUBLISH`, `SUBSCRIBE` | Cache invalidation broadcast, SignalR backplane |
| **Geo** | `GEOADD`, `GEOSEARCH` | Nearby drivers or hospitals |

```text
Counter:        INCR claims:submitted:2026-12-02
Leaderboard:    ZINCRBY leaderboard 10 "user:17"
                ZREVRANGE leaderboard 0 9 WITHSCORES          -> top 10
Session:        HSET session:abc123 userId 17 role adjuster
                EXPIRE session:abc123 1800
Rate limiting (fixed window, 100 req/min):
                INCR rl:user:17:202612021405   -> if result == 1: EXPIRE ... 60
                if result > 100 -> reject with 429
Lock:           SET lock:claim:1007 <token> NX PX 10000      (release only if token matches)
```

Rate limiting algorithms in detail are in Rate Limiting & Throttling; locks and their pitfalls (lease expiry, fencing tokens) in Distributed Coordination.

Managed options: Azure Cache for Redis / Azure Managed Redis, Amazon ElastiCache / MemoryDB, Redis Cloud; Valkey is an open-source fork. Check current tiers for clustering, persistence and geo-replication features.

## 9. Sizing a Cache (80/20 Rule)

Access patterns are usually skewed: roughly **20% of items receive 80% of reads**. Cache the hot fraction, not everything.

```text
Claims platform
  Claims in the system:          10,000,000
  Average cached object size:    2 KB (JSON DTO)
  Total data:                    10,000,000 x 2 KB = 20,000,000 KB = 20 GB

Cache the hottest 20%:          20 GB x 0.2 = 4 GB
Redis overhead (keys, pointers, fragmentation) ~1.5x:  4 x 1.5 = 6 GB
Headroom for growth and replicas -> choose a ~10-13 GB tier (primary + replica)

Expected effect
  Reads:                         50,000,000 per day
  Peak read rate:                50,000,000 / 86,400 = ~580 rps average, x3 peak = ~1,750 rps
  Hit ratio ~80%:                DB serves 0.2 x 1,750 = ~350 rps at peak instead of 1,750
```

Monitor **hit ratio**, **evictions**, **memory used**, **latency** and **connected clients**. A falling hit ratio with high evictions means the cache is too small or TTLs are wrong; a high hit ratio with low memory use means you can shrink it.

## 10. What Not to Cache (and Security)

- Rapidly changing data where staleness causes wrong decisions (balances, inventory at checkout).
- Per-user or permission-dependent data in **shared** caches unless the user/tenant is in the key and access is checked.
- Sensitive data (PII, health data) without encryption in transit and at rest, access control and short TTLs; never in a public CDN.
- Large blobs: cache a reference or URL and serve the file from Blob Storage / CDN (see Blob & Object Storage).

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Caching trades freshness for speed and reduced load; the database stays the source of truth.
- Caches live at the client, CDN, reverse proxy, in-process and in a distributed store; two-level L1 + L2 is common.
- Cache-aside is the default; write-through keeps the cache fresh; write-behind is fast but risks loss; refresh-ahead avoids expiry misses.
- LRU is the general-purpose eviction policy; LFU suits stable popularity; always set TTLs.
- Invalidate by deleting after commit, with TTL as a safety net; use events, versioned keys or tags for groups.
- Stampede: single flight or locks (HybridCache). Penetration: cache nulls, Bloom filter. Avalanche: jittered TTLs. Hot keys: local cache, key replicas.
- A cache outage must degrade performance, not correctness or availability.
- Redis offers far more than strings: hashes, sorted sets, HyperLogLog, streams, pub/sub, geo.
- Size the cache from the hot working set (80/20) plus overhead, then tune from hit ratio and evictions.

**Cheat sheet**

```text
Layers: browser -> CDN -> reverse proxy -> in-memory (L1) -> Redis (L2) -> DB
Default pattern: cache-aside; on write: update DB then DEL key; always TTL
Write-through: sync to DB, fresh cache | Write-behind: async, fast, may lose data
Refresh-ahead: refresh hot keys before expiry
Eviction: LRU default, LFU for stable hot sets; Redis allkeys-lru / allkeys-lfu
Stampede   -> single flight, lock (SET NX PX), stale-while-revalidate, HybridCache
Penetration-> cache null 30-60 s, Bloom filter, validate, rate limit
Avalanche  -> TTL jitter (+0-20%), warm-up, HA cache, circuit breaker
Hot key    -> L1 local cache, key#0..N replicas, sharded counters
Redis: string(counter, lock) hash(session) zset(leaderboard, rate limit) HLL(unique counts)
Sizing: hot 20% x object size x ~1.5 overhead; watch hit ratio + evictions
Hit-ratio math: avg = h x cache + (1 - h) x (cache + db)
```

**Checklist**

- [ ] Name the cache layers from browser to database and what each is good for
- [ ] Implement cache-aside with `IDistributedCache` and safe fallback when Redis fails
- [ ] Compare cache-aside, read-through, write-through, write-behind and refresh-ahead
- [ ] Explain LRU vs LFU and pick a Redis eviction policy
- [ ] Describe the delete-after-commit race and how TTLs and events mitigate it
- [ ] Fix a stampede, penetration, avalanche and hot key
- [ ] Use Redis sorted sets for a leaderboard and strings for a rate limit counter
- [ ] Size a cache with the 80/20 rule and overhead
- [ ] List data that must not be cached in a shared cache

**Interview questions (short answers)**

1. **What is cache-aside?** The app checks the cache, loads from the DB on a miss and stores the result; on writes it updates the DB and deletes the key.
2. **Write-through vs write-behind?** Write-through writes the DB synchronously with the cache; write-behind acknowledges after the cache write and flushes to the DB later, risking loss.
3. **Why delete the cache key instead of updating it on write?** Concurrent writers can update the cache out of order and leave an older value; delete lets the next read load the current value.
4. **What is a cache stampede and how do you stop it?** Many concurrent misses on an expired hot key overload the DB; use single flight, locks, stale-while-revalidate or refresh-ahead.
5. **What is cache penetration?** Repeated lookups for non-existent keys that always reach the DB; cache negative results or use a Bloom filter.
6. **What is a cache avalanche?** Many keys expiring at once or a cold cache flooding the DB; add TTL jitter, warm the cache and make it highly available.
7. **How do you handle a hot key?** Add a short-lived local cache, replicate the key across shards, or use read replicas.
8. **LRU vs LFU?** LRU evicts the least recently used entry; LFU evicts the least frequently used and suits stable popularity.
9. **What should happen when Redis is down?** Requests fall back to the DB with timeouts and circuit breakers; performance degrades but correctness does not.
10. **How do you keep caches on many app instances in sync?** Short L1 TTLs plus pub/sub invalidation messages, or rely on a shared distributed cache.
11. **What does HybridCache add over IDistributedCache?** A two-level L1/L2 cache with stampede protection, built-in serialisation and tag-based invalidation (.NET 9+).
12. **How would you build a leaderboard?** A Redis sorted set: `ZINCRBY` to update scores and `ZREVRANGE` to read the top N.
13. **How do you size a cache?** Estimate the hot working set (often 20% of items), multiply by object size and overhead, then tune using hit ratio and evictions.
14. **Is it safe to cache per-user data?** Only with the user or tenant in the key, proper access checks, and never in a shared public cache like a CDN.
15. **Why always set a TTL even with explicit invalidation?** Invalidation can fail or race; a TTL bounds how long stale data can survive.
