# Azure Cache for Redis

Azure's managed Redis service gives .NET apps a fast, shared, in-memory cache. This page covers the service tiers (and the newer Azure Managed Redis), creating a cache, connecting with `StackExchange.Redis` and Entra ID, `IDistributedCache`, `HybridCache`, output caching, cache-aside for the Claims API, sessions, counters and rate limiting, eviction, persistence, clustering, networking, monitoring and common pitfalls.

## 1. Why Cache and When to Use Redis

Caching keeps frequently read, rarely changed data close to the app so you avoid repeated database round trips. The general theory (cache-aside, write-through, TTLs, invalidation, stampedes) is in "Caching" in System Design, and the ASP.NET Core APIs are in "Caching" in Web API. This page is about running it on Azure.

| Cache type | Where | Shared across instances | Survives restart |
| --- | --- | --- | --- |
| `IMemoryCache` | In-process | No | No |
| Redis (`IDistributedCache`) | Separate service | Yes | Depends on persistence |
| `HybridCache` | In-process L1 + Redis L2 | L2 yes | L2 yes |

Use Redis when the API runs on several instances (App Service scale-out, Container Apps replicas) and they must see the same cached data, or for shared state: sessions, rate-limit counters, distributed locks, leaderboards, pub/sub.

For the Claims API, good candidates are the **hospitals list** (changes rarely, read on every claim form), **policy lookups**, and **claim summaries** for the portal dashboard. Bad candidates: data that must always be exact (the claim's approval status during an approval transaction).

## 2. Products and Tiers

Azure has two Redis offerings. Names, tiers and retirement timelines change; check current Microsoft Learn docs before choosing.

**Azure Cache for Redis** (the long-standing service)

| Tier | Highlights | Use for |
| --- | --- | --- |
| **Basic** | Single node, no SLA | Dev/test only |
| **Standard** | Primary + replica, SLA | Small production caches |
| **Premium** | Faster hardware, clustering, persistence, VNet injection, geo-replication, zones | Production with scale or durability needs |
| **Enterprise / Enterprise Flash** | Redis Enterprise software, Redis modules (RediSearch, RedisJSON, RedisBloom, TimeSeries), active geo-replication | Advanced features |

**Azure Managed Redis** (newer, built on Redis Enterprise) is Microsoft's recommended path for new deployments. It has its own SKU families (for example memory-optimised, balanced, compute-optimised and flash-optimised), supports modules and active geo-replication, and uses a clustered endpoint by default. Microsoft has announced retirement timelines for Azure Cache for Redis tiers with migration guidance to Azure Managed Redis; check the current dates.

The client code in this page (`StackExchange.Redis`, `IDistributedCache`, `HybridCache`) works the same against both; mainly the host name, port and SKU differ.

## 3. Create a Cache

```bash
RG=rg-claims-dev

# Azure Cache for Redis, Basic C0 for dev (illustrative SKU)
az redis create -n redis-claims-dev -g $RG -l centralindia \
  --sku Basic --vm-size c0 \
  --minimum-tls-version 1.2 \
  --redis-configuration '{"aad-enabled":"true"}'   # Entra ID auth; check current flag name

# Azure Managed Redis uses a different command group (check: az redisenterprise --help)
# az redisenterprise create -n amr-claims-dev -g $RG -l centralindia --sku Balanced_B0 ...
```

```bicep
resource redis 'Microsoft.Cache/redis@2024-03-01' = {
  name: 'redis-claims-dev'
  location: resourceGroup().location
  properties: {
    sku: { name: 'Standard', family: 'C', capacity: 1 }
    enableNonSslPort: false
    minimumTlsVersion: '1.2'
    publicNetworkAccess: 'Disabled'        // with a private endpoint
    disableAccessKeyAuthentication: true    // Entra ID only
    redisConfiguration: {
      'aad-enabled': 'true'
      'maxmemory-policy': 'volatile-lru'
    }
  }
}

// Give the API's managed identity data access
resource apiAccess 'Microsoft.Cache/redis/accessPolicyAssignments@2024-03-01' = {
  parent: redis
  name: 'claims-api'
  properties: {
    accessPolicyName: 'Data Contributor'
    objectId: apiPrincipalId
    objectIdAlias: 'app-claims-api-dev'
  }
}
```

Creating a cache can take several minutes (premium/clustered longer). Host name: `redis-claims-dev.redis.cache.windows.net`, TLS port 6380. Azure Managed Redis uses `<name>.<region>.redis.azure.net` on port 10000 (check docs).

## 4. Connecting from .NET with StackExchange.Redis

### One `ConnectionMultiplexer` per app

`ConnectionMultiplexer` is thread-safe, multiplexes all commands over a few connections, and reconnects automatically. **Create it once** and register it as a singleton. Creating one per request causes connection storms, port exhaustion and timeouts.

### Entra ID authentication (preferred)

```csharp
// dotnet add package StackExchange.Redis
// dotnet add package Microsoft.Azure.StackExchangeRedis   // Entra ID token helper
// dotnet add package Azure.Identity
builder.Services.AddSingleton<IConnectionMultiplexer>(sp =>
{
    var host = builder.Configuration["Redis:Host"]!;   // redis-claims-dev.redis.cache.windows.net:6380
    var options = ConfigurationOptions.Parse(host);
    options.Ssl = true;
    options.AbortOnConnectFail = false;    // keep retrying in the background
    options.ConnectTimeout = 5000;
    options.SyncTimeout = 2000;
    options.AsyncTimeout = 2000;
    options.ConnectRetry = 3;

    // Acquires and refreshes Entra tokens for the managed identity
    options.ConfigureForAzureWithTokenCredentialAsync(new DefaultAzureCredential())
           .GetAwaiter().GetResult();

    return ConnectionMultiplexer.Connect(options);
});
```

The helper method names in `Microsoft.Azure.StackExchangeRedis` have changed between versions; check its README. Entra auth needs the cache configured for it and an access policy assignment (Data Owner / Data Contributor / Data Reader, or a custom policy) for the identity. If your tier or version does not support Entra ID, keep the access key in Key Vault (see "Azure Key Vault"), never in `appsettings.json`.

With .NET Aspire, `builder.AddRedisClient("cache")` (and the Azure Redis hosting integration) registers the multiplexer for you. See "Microservices with .NET Aspire" in Web API.

### Basic commands

```csharp
public class ClaimCounters(IConnectionMultiplexer redis)
{
    private readonly IDatabase _db = redis.GetDatabase();

    public Task SetAsync(string key, string json) => _db.StringSetAsync(key, json, TimeSpan.FromMinutes(10));
    public async Task<string?> GetAsync(string key) => await _db.StringGetAsync(key);
    public Task<bool> RemoveAsync(string key) => _db.KeyDeleteAsync(key);
}
```

## 5. `IDistributedCache` with `AddStackExchangeRedisCache`

The provider-agnostic abstraction: byte arrays or strings with expirations.

```csharp
// dotnet add package Microsoft.Extensions.Caching.StackExchangeRedis
builder.Services.AddStackExchangeRedisCache(options =>
{
    options.InstanceName = "claims:";      // prefix for all keys
    options.ConnectionMultiplexerFactory = async () =>
    {
        var cfg = ConfigurationOptions.Parse(builder.Configuration["Redis:Host"]!);
        cfg.Ssl = true;
        cfg.AbortOnConnectFail = false;
        await cfg.ConfigureForAzureWithTokenCredentialAsync(new DefaultAzureCredential());
        return await ConnectionMultiplexer.ConnectAsync(cfg);
    };
});
```

Better: reuse the singleton multiplexer from section 4 in the factory so the app has one set of connections.

## 6. Cache-Aside for Hospitals and Claim Lookups

```csharp
public class HospitalService(IDistributedCache cache, ClaimsDbContext db, ILogger<HospitalService> log)
{
    private const string Key = "hospitals:all:v1";   // version the key when the shape changes

    public async Task<IReadOnlyList<HospitalDto>> GetAllAsync(CancellationToken ct)
    {
        try
        {
            var cached = await cache.GetStringAsync(Key, ct);
            if (cached is not null)
                return JsonSerializer.Deserialize<List<HospitalDto>>(cached)!;
        }
        catch (Exception ex) when (ex is RedisException or RedisTimeoutException)
        {
            log.LogWarning(ex, "Redis unavailable; reading from SQL");   // cache is an optimisation, not a dependency
        }

        var hospitals = await db.Hospitals.AsNoTracking()
            .OrderBy(h => h.Name)
            .Select(h => new HospitalDto(h.HospitalId, h.Name, h.City))
            .ToListAsync(ct);

        try
        {
            await cache.SetStringAsync(Key, JsonSerializer.Serialize(hospitals),
                new DistributedCacheEntryOptions { AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(6) }, ct);
        }
        catch (Exception ex) when (ex is RedisException or RedisTimeoutException)
        {
            log.LogWarning(ex, "Could not write hospitals to cache");
        }
        return hospitals;
    }

    public Task InvalidateAsync(CancellationToken ct) => cache.RemoveAsync(Key, ct);   // call after admin edits
}
```

**Claim lookups**: cache `claim:{id}:summary` (for example claim 1007, Kavya Nair, City Care, 15000, Pending) for a short time (30–120 seconds) and remove the key when the claim changes. Never serve authorisation decisions from a stale cache, and include the tenant/user in keys when data is user-specific.

## 7. `HybridCache` with Redis as L2 (.NET 9+)

`HybridCache` (package `Microsoft.Extensions.Caching.Hybrid`) combines an in-process L1 with the registered `IDistributedCache` as L2, and adds **stampede protection** (one caller computes a missing value; others wait), tags and a single API.

```csharp
// dotnet add package Microsoft.Extensions.Caching.Hybrid
builder.Services.AddStackExchangeRedisCache(o => { /* as above */ });   // becomes L2 automatically
builder.Services.AddHybridCache(o =>
{
    o.DefaultEntryOptions = new HybridCacheEntryOptions
    {
        Expiration = TimeSpan.FromMinutes(30),        // L2 (Redis)
        LocalCacheExpiration = TimeSpan.FromMinutes(2) // L1 (memory)
    };
});

app.MapGet("/api/hospitals", async (HybridCache cache, ClaimsDbContext db, CancellationToken ct) =>
    await cache.GetOrCreateAsync("hospitals:all:v1",
        async token => await db.Hospitals.AsNoTracking()
            .Select(h => new HospitalDto(h.HospitalId, h.Name, h.City)).ToListAsync(token),
        tags: ["hospitals"],
        cancellationToken: ct));

// After an admin edits a hospital
await cache.RemoveByTagAsync("hospitals", ct);
```

L1 caches on other instances keep their copy until `LocalCacheExpiration`, so keep L1 short for data that changes. Check the docs for the current state of cross-instance L1 invalidation and tag support.

## 8. Output Caching with Redis

Output caching stores whole HTTP responses. By default it is in memory per instance; a Redis store shares it across instances (ASP.NET Core 8+).

```csharp
// dotnet add package Microsoft.AspNetCore.OutputCaching.StackExchangeRedis
// Build the multiplexer once (as in section 4) and share it with every Redis feature
IConnectionMultiplexer mux = await RedisConnection.CreateAsync(builder.Configuration);   // your helper
builder.Services.AddSingleton(mux);

builder.Services.AddStackExchangeRedisOutputCache(o =>
{
    o.InstanceName = "claims-oc:";
    o.ConnectionMultiplexerFactory = () => Task.FromResult(mux);
});
builder.Services.AddOutputCache(o =>
    o.AddPolicy("hospitals", p => p.Expire(TimeSpan.FromMinutes(10)).Tag("hospitals")));

app.UseOutputCache();
app.MapGet("/api/hospitals/public", GetHospitals).CacheOutput("hospitals");

// Evict after changes
await outputCacheStore.EvictByTagAsync("hospitals", ct);
```

By default output caching does not cache authenticated requests or responses that set cookies; that is deliberate. Use it for public, user-independent endpoints.

## 9. Session State

```csharp
builder.Services.AddStackExchangeRedisCache(o => { /* ... */ });
builder.Services.AddSession(o =>
{
    o.IdleTimeout = TimeSpan.FromMinutes(20);
    o.Cookie.HttpOnly = true;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
});
app.UseSession();
```

Session uses whatever `IDistributedCache` is registered. Prefer stateless APIs (JWT) and keep session small; it is useful for server-rendered apps that scale out. Also store **Data Protection keys** in a shared place (Blob Storage + Key Vault, or Redis) when cookies must work across instances.

## 10. Data Structures: Counters and Rate Limiting

Redis is more than a key-value cache.

| Structure | Claims use |
| --- | --- |
| String + `INCR` | Daily claim-submission counters, idempotency keys |
| Hash | Claim summary fields updated individually |
| Sorted set | Top hospitals by claim amount, sliding windows |
| Set | Unique visitors, de-duplication |
| List / Stream | Lightweight queues, activity feeds |
| Pub/Sub | Cache invalidation broadcast to all instances |

**Fixed-window rate limiter per user**

```csharp
public async Task<bool> AllowAsync(string userId, int limitPerMinute = 30)
{
    var window = DateTime.UtcNow.ToString("yyyyMMddHHmm");
    var key = $"rl:{userId}:{window}";
    var count = await _db.StringIncrementAsync(key);
    if (count == 1) await _db.KeyExpireAsync(key, TimeSpan.FromMinutes(2));
    return count <= limitPerMinute;
}
```

For production, use a Lua script or a sorted-set sliding window so increment and expiry are atomic, or ASP.NET Core's built-in rate limiter when per-instance limits are good enough. See "Rate Limiting & Throttling" in System Design.

**Distributed lock** (for example, one instance runs the nightly claim export): `LockTakeAsync(key, token, expiry)` / `LockReleaseAsync`. Locks in Redis are best-effort; use them for efficiency, not for correctness guarantees.

## 11. Expiration and Eviction

- Always set a TTL. Keys without TTL live until memory pressure evicts them, or forever under `noeviction`.
- Add **jitter** to TTLs (for example 6 hours plus or minus 10 minutes) so many keys do not expire together.
- **Eviction policy** (`maxmemory-policy`) decides what goes when memory is full:

| Policy | Evicts |
| --- | --- |
| `volatile-lru` (Azure Cache for Redis default) | Least recently used keys **that have a TTL** |
| `allkeys-lru` | Least recently used of all keys (good pure-cache default) |
| `volatile-lfu` / `allkeys-lfu` | Least frequently used |
| `volatile-ttl` | Keys closest to expiry |
| `noeviction` | Nothing; writes fail when full |

- Reserve memory for fragmentation and replication (`maxmemory-reserved`, `maxfragmentationmemory-reserved` settings in Azure Cache for Redis); check guidance for your tier.

## 12. Persistence, Clustering, Replication

| Feature | What it does | Tier (check docs) |
| --- | --- | --- |
| Replica | Primary + replica with automatic failover | Standard and above |
| **Persistence** (RDB snapshots or AOF) | Data survives node loss/reboot | Premium, Enterprise, Azure Managed Redis |
| **Clustering** | Shards data across nodes for more memory and throughput | Premium (opt-in), Enterprise and Azure Managed Redis |
| Zone redundancy | Replicas across zones | Premium and above |
| Geo-replication | Passive (Premium) or active (Enterprise/AMR) | Higher tiers |

Treat Redis as a cache: the database stays the source of truth, and the app must work (slower) if the cache is empty or down. With clustering, multi-key operations need keys in the same hash slot (use hash tags like `{claim:1002}:summary`).

## 13. Networking and Security

- Disable the non-TLS port; require TLS 1.2+.
- Prefer **Entra ID** with access policies; disable access keys where supported.
- **Private endpoint** (`privatelink.redis.cache.windows.net`; Azure Managed Redis uses its own zone) and `publicNetworkAccess: Disabled` for production.
- Premium tier also supports VNet injection (older model); private endpoints are the recommended approach.
- Do not cache secrets or full personal health data unless you have assessed it; cache IDs and summaries instead.

## 14. Monitoring

| Metric | Watch for |
| --- | --- |
| **Cache hits / misses** (hit ratio) | Low ratio = wrong keys, TTL too short, or caching the wrong things |
| **Used memory / used memory percentage** | Near 100% = evictions and latency |
| Evicted keys / expired keys | Evictions mean the cache is too small |
| **Server load** | Above ~80% = latency and timeouts; scale up or out |
| Connected clients | Sudden spikes = connection leaks (multiplexer per request) |
| Errors, timeouts (client side) | `RedisTimeoutException` details include queue lengths and thread pool stats |

Send diagnostics to `log-claims-dev` and track dependency calls in Application Insights (see "Application Insights & Azure Monitor"). Create alerts on server load and memory percentage.

## 15. Cost Notes

Prices are illustrative; use the pricing calculator.

- Basic/smallest sizes for dev; never Basic in production (no SLA, no replica).
- You pay per hour for the provisioned size whether or not it is used; right-size from memory and server-load metrics.
- Clustering, geo-replication and zone redundancy multiply node count.
- Reserved capacity discounts exist for steady production caches.
- Caching saves database cost only if the hit ratio is good; measure it.

## 16. Common Pitfalls

- **Connection storms**: new `ConnectionMultiplexer` per request, or every instance reconnecting at once after a failover; use a singleton and `AbortOnConnectFail = false`.
- **Large keys/values** (MBs): block the single-threaded server and cause timeouts for everyone; keep values small (under ~100 KB is a common guideline), compress or split.
- **Missing timeouts**: default timeouts are too long or too short for your app; set `SyncTimeout`/`AsyncTimeout` deliberately and treat timeouts as cache misses.
- **Thread pool starvation**: sync-over-async code causes `RedisTimeoutException`; use async APIs and check `ThreadPool` minimums.
- `KEYS *` in production (blocks the server); use `SCAN` or better, avoid enumeration.
- No TTL, so memory fills with stale keys.
- Cache stampede when a hot key expires; use `HybridCache` or a lock/early refresh.
- Treating the cache as the source of truth.
- Caching per-user data under a shared key (data leak between users).

## 17. Practice

1. **Create and connect.** Create `redis-claims-dev` (smallest dev SKU) with Entra ID enabled and give your user a Data Contributor access policy. Connect from a console app with `ConfigureForAzureWithTokenCredentialAsync` and `StringSetAsync`/`StringGetAsync`. *Hint:* the access policy assignment uses your object id.
2. **Cache-aside hospitals.** Implement `HospitalService.GetAllAsync` with `IDistributedCache`, log hit/miss, and confirm the second call does not hit SQL (watch EF Core logs). Then stop Redis (or use a wrong host) and confirm the endpoint still works.
3. **Move to HybridCache.** Replace the service with `HybridCache.GetOrCreateAsync` and a `hospitals` tag. Fire 50 concurrent requests on a cold cache and confirm only one SQL query runs.
4. **Rate limit claim submissions.** Allow at most 5 claim submissions per user per minute using `StringIncrementAsync` + `KeyExpireAsync`; return 429 above the limit. *Bonus:* make it atomic with a Lua script.
5. **Monitor.** Create an alert when used memory percentage is above 80% for 15 minutes, and a workbook chart of cache hits vs misses.

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Redis gives a shared cache across instances; the database stays the source of truth.
- Azure Cache for Redis (Basic/Standard/Premium/Enterprise) and the newer Azure Managed Redis; check current tiers and retirement dates.
- One `ConnectionMultiplexer` per app; `AbortOnConnectFail = false`; explicit timeouts.
- Prefer Entra ID auth with access policies; otherwise keep keys in Key Vault.
- `AddStackExchangeRedisCache` provides `IDistributedCache`; `HybridCache` adds L1 + stampede protection + tags.
- Output caching can use Redis to share responses across instances.
- Always set TTLs with jitter; choose an eviction policy; invalidate on writes.
- Persistence and clustering are higher-tier features; clustering affects multi-key operations.
- Watch hit ratio, memory, server load and timeouts.
- Private endpoint and TLS-only in production.

**Cheat sheet**

```bash
az redis create -n redis-claims-dev -g rg-claims-dev -l centralindia --sku Basic --vm-size c0 --minimum-tls-version 1.2
az redis show -n redis-claims-dev -g rg-claims-dev --query "{host:hostName, port:sslPort}"
az redis update -n redis-claims-dev -g rg-claims-dev --set redisConfiguration.maxmemory-policy=allkeys-lru
az redis force-reboot -n redis-claims-dev -g rg-claims-dev --reboot-type PrimaryNode   # test failover handling
```

```csharp
var cfg = ConfigurationOptions.Parse("redis-claims-dev.redis.cache.windows.net:6380");
cfg.Ssl = true; cfg.AbortOnConnectFail = false;
await cfg.ConfigureForAzureWithTokenCredentialAsync(new DefaultAzureCredential());
var mux = await ConnectionMultiplexer.ConnectAsync(cfg);          // singleton
var db = mux.GetDatabase();
await db.StringSetAsync("claim:1002:summary", json, TimeSpan.FromMinutes(2));
builder.Services.AddStackExchangeRedisCache(o => o.ConnectionMultiplexerFactory = () => Task.FromResult<IConnectionMultiplexer>(mux));
builder.Services.AddHybridCache();
await hybrid.GetOrCreateAsync("hospitals:all:v1", async t => await LoadAsync(t), tags: ["hospitals"]);
```

**Checklist**

- [ ] Tier chosen (no Basic in production); Azure Managed Redis considered for new caches
- [ ] Single `ConnectionMultiplexer`, async APIs, explicit timeouts
- [ ] Entra ID auth with access policy (or key in Key Vault)
- [ ] Every key has a TTL with jitter; keys versioned and namespaced
- [ ] Invalidation on writes (remove key or tag)
- [ ] App degrades gracefully when Redis is unavailable
- [ ] Values kept small; no `KEYS *`
- [ ] Eviction policy set deliberately
- [ ] Private endpoint, TLS only
- [ ] Alerts on memory, server load; hit ratio tracked

**Interview questions (short answers)**

1. **Why use Redis instead of `IMemoryCache`?** It is shared across all instances and survives app restarts.
2. **What is cache-aside?** Read from cache; on a miss, load from the database and populate the cache; invalidate on writes.
3. **Why must `ConnectionMultiplexer` be a singleton?** It is thread-safe and expensive to create; per-request instances cause connection storms and timeouts.
4. **What does `AbortOnConnectFail = false` do?** Lets the multiplexer start and keep retrying in the background instead of throwing at startup.
5. **What is `HybridCache`?** A .NET 9+ API combining in-memory L1 and distributed L2 with stampede protection and tag invalidation.
6. **What is a cache stampede?** Many requests missing the same expired key and hitting the database at once.
7. **How do you authenticate without keys?** Entra ID with managed identity and a Redis access policy assignment.
8. **What does `volatile-lru` mean?** When memory is full, evict least recently used keys that have an expiry.
9. **Why are large values a problem?** Redis is mostly single-threaded per shard; big values block other commands and cause timeouts.
10. **Basic vs Standard vs Premium?** Single node no SLA; replicated with SLA; adds persistence, clustering, zones, geo-replication.
11. **What is Azure Managed Redis?** The newer Redis Enterprise-based managed offering recommended for new deployments.
12. **How do you share output cache across instances?** Use the Redis output cache store (`AddStackExchangeRedisOutputCache`).
13. **What metrics show a cache is undersized?** High used memory percentage, evicted keys, high server load.
14. **Is Redis a good source of truth?** No; treat it as disposable and rebuildable from the database.
15. **How do you implement a simple rate limiter in Redis?** `INCR` a per-user per-window key and set an expiry; reject when the count exceeds the limit.
