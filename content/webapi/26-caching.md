# Caching

Caching stores the result of expensive work so the next request is served faster and the database does less. This page covers deciding what to cache, `IMemoryCache`, `IDistributedCache` with Redis, `HybridCache` (.NET 9+), output caching, HTTP response caching headers, ETags and conditional requests, invalidation strategies, and a worked example caching `GET /api/hospitals` in ClaimsApi.

## 1. What to Cache (and What Not To)

Good cache candidates are **read often, change rarely, and are expensive** to produce.

| Data in ClaimsApi | Cache? | Why |
| --- | --- | --- |
| `GET /api/hospitals` | **Yes**, minutes to hours | Small, rarely changes, read by every claim form |
| Policy details (`POL-1001` dates, sum insured) | Yes, short TTL or invalidate on update | Read during every claim validation; rarely change |
| Configuration / reference data (statuses, cities) | Yes | Static |
| A single claim `GET /api/claims/1007` | Carefully | Status changes (Pending → Approved); stale data causes wrong decisions. Short TTL + invalidation, or ETags instead |
| `GET /api/claims` lists | Usually no | Filtered per user/hospital, paged, change constantly |
| Patient details | Avoid shared caches | PII; per-user authorization; if cached, never in a shared HTTP cache |
| Results of an external hospital directory API | Yes | Slow and maybe rate-limited (see the Calling Other APIs page) |
| Anything per-user and authorization-dependent | Only with the user in the cache key | Otherwise user A sees user B's data |

**Cache questions to ask:** How stale can this be? Who can see it? How do I invalidate it? What happens when the cache is down?

## 2. In-Memory Cache: `IMemoryCache`

Stores objects in the process memory. Fastest option; lost on restart; **not shared** between instances.

```csharp
builder.Services.AddMemoryCache(o => o.SizeLimit = 1024);   // optional size limit (units you define)
```

```csharp
namespace ClaimsApi.Services;

public class PolicyLookup(ClaimsDbContext db, IMemoryCache cache)
{
    public async Task<Policy?> GetPolicyAsync(int policyId, CancellationToken ct)
    {
        return await cache.GetOrCreateAsync($"policy:{policyId}", async entry =>
        {
            entry.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(30);
            entry.SlidingExpiration = TimeSpan.FromMinutes(5);
            entry.Size = 1;                                  // required when SizeLimit is set
            return await db.Policies.AsNoTracking()
                .FirstOrDefaultAsync(p => p.PolicyId == policyId, ct);
        });
    }

    public void Invalidate(int policyId) => cache.Remove($"policy:{policyId}");
}
```

| Option | Meaning |
| --- | --- |
| `AbsoluteExpiration` / `AbsoluteExpirationRelativeToNow` | Entry expires at a fixed time no matter what |
| `SlidingExpiration` | Expires if not accessed for this long; each access extends it. **Always combine with an absolute expiration**, or hot entries never refresh |
| `Size` + `SizeLimit` | Cache rejects new entries (doesn't evict LRU) when full; compaction removes low-priority/expired entries |
| `Priority` | `Low`, `Normal`, `High`, `NeverRemove` for compaction |
| `RegisterPostEvictionCallback` | Run code when an entry is removed |
| `AddExpirationToken(IChangeToken)` | Expire when a token fires (e.g. a `CancellationChangeToken` you cancel to clear a group) |

Gotchas:

- `GetOrCreateAsync` is **not** stampede-safe: 100 concurrent misses run the factory 100 times. `HybridCache` fixes this.
- Cached objects are shared references. Mutating a cached `List<Hospital>` mutates it for everyone. Cache immutable records/DTOs.
- With `SizeLimit` set, every entry must have a `Size`, otherwise an exception is thrown.
- With 3 instances, each has its own copy; invalidating on one doesn't clear the others.

## 3. Distributed Cache: `IDistributedCache` with Redis

A shared external cache (Redis, SQL Server, NCache). All instances see the same data; survives app restarts. Values are `byte[]`, so you serialise yourself.

```bash
dotnet add package Microsoft.Extensions.Caching.StackExchangeRedis
```

```csharp
builder.Services.AddStackExchangeRedisCache(o =>
{
    o.Configuration = builder.Configuration.GetConnectionString("Redis");   // "localhost:6379"
    o.InstanceName = "ClaimsApi:";                                         // key prefix
});
```

```csharp
public class HospitalCache(IDistributedCache cache, ClaimsDbContext db)
{
    private const string Key = "hospitals:all";

    public async Task<List<HospitalDto>> GetAllAsync(CancellationToken ct)
    {
        var bytes = await cache.GetAsync(Key, ct);
        if (bytes is not null)
            return JsonSerializer.Deserialize<List<HospitalDto>>(bytes)!;

        var hospitals = await db.Hospitals.AsNoTracking()
            .OrderBy(h => h.Name)
            .Select(h => new HospitalDto(h.HospitalId, h.Name, h.City))
            .ToListAsync(ct);

        await cache.SetAsync(Key, JsonSerializer.SerializeToUtf8Bytes(hospitals),
            new DistributedCacheEntryOptions { AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(1) }, ct);

        return hospitals;
    }
}

public record HospitalDto(int HospitalId, string Name, string City);
```

- `GetStringAsync`/`SetStringAsync` extensions exist for strings.
- Every read is a network call plus deserialisation: slower than memory, but shared.
- For local development, `AddDistributedMemoryCache()` gives an in-memory `IDistributedCache` (not actually distributed).
- Decide what happens if Redis is down: usually fall back to the database rather than failing the request.

## 4. `HybridCache` (.NET 9+)

`HybridCache` (package `Microsoft.Extensions.Caching.Hybrid`, GA with .NET 9) combines both levels and fixes the common problems:

- **L1** in-memory per instance + **L2** `IDistributedCache` (Redis) if one is registered.
- **Stampede protection:** concurrent requests for the same key wait for a single factory call.
- Built-in serialisation (System.Text.Json by default; configurable).
- **Tags** for group invalidation.
- One simple `GetOrCreateAsync` API.

```bash
dotnet add package Microsoft.Extensions.Caching.Hybrid
```

```csharp
builder.Services.AddStackExchangeRedisCache(o => o.Configuration = "localhost:6379");  // optional L2

builder.Services.AddHybridCache(o =>
{
    o.MaximumPayloadBytes = 1024 * 1024;
    o.DefaultEntryOptions = new HybridCacheEntryOptions
    {
        Expiration = TimeSpan.FromMinutes(30),          // L2 (and overall)
        LocalCacheExpiration = TimeSpan.FromMinutes(5)  // L1
    };
});
```

```csharp
public class HospitalService(HybridCache cache, ClaimsDbContext db)
{
    public async Task<List<HospitalDto>> GetAllAsync(CancellationToken ct) =>
        await cache.GetOrCreateAsync(
            "hospitals:all",
            async token => await db.Hospitals.AsNoTracking()
                .OrderBy(h => h.Name)
                .Select(h => new HospitalDto(h.HospitalId, h.Name, h.City))
                .ToListAsync(token),
            tags: ["hospitals"],
            cancellationToken: ct);

    public async Task<PolicyDto?> GetPolicyAsync(int id, CancellationToken ct) =>
        await cache.GetOrCreateAsync(
            $"policy:{id}",
            (db, id),                                           // state overload avoids closure allocations
            static async (s, token) => await s.db.Policies.AsNoTracking()
                .Where(p => p.PolicyId == s.id)
                .Select(p => new PolicyDto(p.PolicyId, p.PolicyNo, p.StartDate, p.EndDate, p.SumInsured))
                .FirstOrDefaultAsync(token),
            tags: ["policies", $"policy:{id}"],
            cancellationToken: ct);

    public Task InvalidateHospitalsAsync(CancellationToken ct) =>
        cache.RemoveByTagAsync("hospitals", ct).AsTask();
}

public record PolicyDto(int PolicyId, string PolicyNo, DateOnly StartDate, DateOnly EndDate, decimal SumInsured);
```

Notes:

- `RemoveAsync(key)` and `RemoveByTagAsync(tag)` invalidate. Tag invalidation is logical (entries tagged before the invalidation are treated as misses) and applies to this instance's L1 and the L2; other instances' L1 copies can stay until their `LocalCacheExpiration`. Keep L1 expiration short when data must be fresh across instances.
- Cached values must be serialisable; prefer records/DTOs, not EF entities with navigation cycles.
- Mark types `sealed` and `[ImmutableObject(true)]` to let HybridCache reuse instances instead of deserialising a copy each time (it assumes mutable otherwise).

## 5. Output Caching Middleware (.NET 7+)

Output caching stores the **whole HTTP response** on the server and serves it without running the endpoint. Unlike response caching, the server controls it (it ignores client `Cache-Control: no-cache` by default), supports policies, tags, and locking against stampedes.

```csharp
builder.Services.AddOutputCache(o =>
{
    o.AddBasePolicy(b => b.Expire(TimeSpan.FromSeconds(30)));      // applies to every cacheable request (see note)
    o.AddPolicy("Hospitals", b => b
        .Expire(TimeSpan.FromHours(1))
        .Tag("hospitals"));
    o.AddPolicy("ByCity", b => b
        .Expire(TimeSpan.FromMinutes(10))
        .SetVaryByQuery("city")
        .Tag("hospitals"));
});

// Optional: share the output cache across instances with Redis (.NET 8+)
// builder.Services.AddStackExchangeRedisOutputCache(o => o.Configuration = "localhost:6379");

var app = builder.Build();
app.UseCors();               // before output cache if used
app.UseAuthentication();
app.UseAuthorization();
app.UseOutputCache();        // after CORS/auth, before endpoints
```

**Base policy note:** the base policy applies to every request the middleware considers cacheable (by default `GET`/`HEAD` with `200` responses and no `Authorization` header or cookies). Many teams skip `AddBasePolicy` and opt in per endpoint to avoid surprises.

Apply per endpoint:

```csharp
// Minimal APIs
app.MapGet("/api/hospitals", (HospitalService s, CancellationToken ct) => s.GetAllAsync(ct))
   .CacheOutput("Hospitals");

// Controllers
[HttpGet]
[OutputCache(PolicyName = "Hospitals")]
public async Task<IActionResult> GetAll(CancellationToken ct) => Ok(await hospitals.GetAllAsync(ct));

[HttpGet("{id:int}")]
[OutputCache(Duration = 60, VaryByRouteValueNames = ["id"])]
public IActionResult Get(int id) => Ok();
```

**Tag-based eviction** when data changes:

```csharp
app.MapPost("/api/hospitals", async (CreateHospitalRequest req, ClaimsDbContext db,
    IOutputCacheStore store, CancellationToken ct) =>
{
    // ... insert
    await store.EvictByTagAsync("hospitals", ct);
    return Results.Created();
}).RequireAuthorization("AdminOnly");
```

**Defaults that protect you:** by default output caching doesn't cache authenticated requests (requests with `Authorization` or cookies) or responses that set cookies. That's correct for per-user data. To cache a response that's the same for all authenticated users (the hospital list), write a custom `IOutputCachePolicy` that allows it — never for per-user data.

## 6. HTTP Response Caching Headers vs Output Caching

**HTTP caching** tells *clients and proxies* (browsers, CDNs) to cache. The server sends headers; the cache is outside your app.

```csharp
[HttpGet]
[ResponseCache(Duration = 3600, Location = ResponseCacheLocation.Any)]   // Cache-Control: public,max-age=3600
public IActionResult GetHospitals() => Ok();

[HttpGet("{id:int}")]
[ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]   // Cache-Control: no-store,no-cache
public IActionResult GetPatient(int id) => Ok();
```

Minimal APIs set headers directly:

```csharp
app.MapGet("/api/hospitals", async (HttpContext ctx, HospitalService s, CancellationToken ct) =>
{
    ctx.Response.Headers.CacheControl = "public, max-age=3600";
    return Results.Ok(await s.GetAllAsync(ct));
});
```

| `Cache-Control` directive | Meaning |
| --- | --- |
| `public` | Any cache (CDN, proxy) may store it |
| `private` | Only the end user's browser may store it |
| `max-age=N` | Fresh for N seconds |
| `s-maxage=N` | Freshness for shared caches (CDN) only |
| `no-cache` | May store, but must revalidate (ETag) before use |
| `no-store` | Never store (patient data) |
| `must-revalidate` | Once stale, must revalidate |

The **Response Caching middleware** (`AddResponseCaching`/`UseResponseCaching`) is an older server-side cache that obeys HTTP caching rules, including client `no-cache` headers. For server-side caching in new code, prefer **output caching**. `[ResponseCache]` is still useful just to emit headers.

| | Response caching headers | Response Caching middleware | Output caching |
| --- | --- | --- | --- |
| Where cached | Client / CDN | Server memory | Server memory or Redis (.NET 8+) |
| Who controls | HTTP rules + client | HTTP rules + client headers | Server policies |
| Invalidation | Only by expiry/revalidation | Expiry only | Tags, `EvictByTagAsync` |
| Stampede protection | n/a | No | Yes (resource locking) |
| Use for | Public, cacheable GETs | Legacy | Server-side caching of whole responses |

## 7. ETags and Conditional Requests

An **ETag** is a version identifier for a representation. Clients send it back to ask "has it changed?" (saving bandwidth) or "only update if unchanged" (optimistic concurrency).

**Concurrency token on the entity** — add a `rowversion` column:

```csharp
public class Claim
{
    // ...existing properties
    [Timestamp] public byte[] RowVersion { get; set; } = [];
}
```

**`If-None-Match` → 304 Not Modified (caching)**

```csharp
[HttpGet("{id:int}")]
public async Task<IActionResult> GetById(int id, CancellationToken ct)
{
    var claim = await db.Claims.AsNoTracking()
        .Include(c => c.Policy).ThenInclude(p => p!.Patient).Include(c => c.Hospital)
        .FirstOrDefaultAsync(c => c.ClaimId == id, ct);
    if (claim is null) return NotFound();

    var etag = new EntityTagHeaderValue($"\"{Convert.ToBase64String(claim.RowVersion)}\"");

    if (Request.GetTypedHeaders().IfNoneMatch.Any(t => t.Compare(etag, useStrongComparison: false)))
        return StatusCode(StatusCodes.Status304NotModified);

    Response.GetTypedHeaders().ETag = etag;
    return Ok(claim.ToDto());                 // ToDto(): mapping extension method
}
```

```http
GET /api/claims/1007
If-None-Match: "AAAAAAAAB9E="

HTTP/1.1 304 Not Modified
ETag: "AAAAAAAAB9E="
```

**`If-Match` → 412 Precondition Failed (concurrency)**

Two officers open claim 1007. Both edit. Without a check, the second save silently overwrites the first ("lost update").

```csharp
[HttpPut("{id:int}")]
public async Task<IActionResult> Update(int id, UpdateClaimRequest req, CancellationToken ct)
{
    var ifMatch = Request.GetTypedHeaders().IfMatch.FirstOrDefault();
    if (ifMatch is null)
        return StatusCode(StatusCodes.Status428PreconditionRequired);

    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null) return NotFound();

    var current = $"\"{Convert.ToBase64String(claim.RowVersion)}\"";
    if (ifMatch.Tag.Value != current)
        return StatusCode(StatusCodes.Status412PreconditionFailed);

    // Tell EF the version the client saw, so the UPDATE's WHERE includes it (race-safe)
    db.Entry(claim).Property(c => c.RowVersion).OriginalValue =
        Convert.FromBase64String(ifMatch.Tag.Value.Trim('"'));

    claim.HospitalId = req.HospitalId;
    claim.ClaimDate = req.ClaimDate;
    claim.Amount = req.Amount;

    try { await db.SaveChangesAsync(ct); }
    catch (DbUpdateConcurrencyException) { return StatusCode(StatusCodes.Status412PreconditionFailed); }

    Response.GetTypedHeaders().ETag = new EntityTagHeaderValue($"\"{Convert.ToBase64String(claim.RowVersion)}\"");
    return NoContent();
}
```

```http
PUT /api/claims/1007
If-Match: "AAAAAAAAB9E="
Content-Type: application/json

{ "hospitalId": 1, "claimDate": "2025-11-05", "amount": 16000 }

HTTP/1.1 412 Precondition Failed
Content-Type: application/problem+json

{ "title": "Precondition Failed", "status": 412, "detail": "The claim was modified by someone else. Reload and try again." }
```

| Header | Sent by | Server response if condition fails |
| --- | --- | --- |
| `ETag` | Server | — |
| `If-None-Match` (GET) | Client | `304 Not Modified` (no body) if it matches |
| `If-Match` (PUT/PATCH/DELETE) | Client | `412 Precondition Failed` if it doesn't match |
| (missing `If-Match` when required) | — | `428 Precondition Required` |

Remember to expose `ETag` via CORS (`WithExposedHeaders("ETag")`) for browser clients. Weak ETags (`W/"..."`) mean "semantically equivalent"; use strong ETags for `If-Match`.

## 8. Cache Invalidation Strategies

"There are only two hard things in computer science: cache invalidation and naming things."

| Strategy | How | Good for | Risk |
| --- | --- | --- | --- |
| **Time-based (TTL)** | Absolute expiration | Reference data that can be a bit stale | Stale until expiry |
| **Explicit eviction on write** | `Remove(key)` / `RemoveByTagAsync` / `EvictByTagAsync` after save | Data you control writes to | Missed write paths (SQL jobs, other services) leave stale data |
| **Tags / groups** | Tag related entries, evict the tag | Lists + detail entries of the same entity | Need consistent tagging |
| **Versioned keys** | Key includes a version (`hospitals:v42`); bump version on change | Distributed caches without delete-by-pattern | Old entries linger until TTL |
| **Event-driven** | Publish "HospitalChanged" via a message bus; each instance evicts L1 | Multi-instance L1 caches | More moving parts |
| **Write-through** | Update cache and DB together | Read-after-write consistency | Complex; partial failures |
| **ETag revalidation** | Client asks "changed?" every time | Correctness-sensitive data (claims) | Still hits server (cheaply) |

Rules of thumb: always have a TTL as a safety net, even with explicit eviction. Evict **after** the database commit. Never cache data you can't afford to be stale (claim status for approval decisions — read it from the DB inside the approval transaction).

## 9. Comparison Table

| | `IMemoryCache` | `IDistributedCache` (Redis) | `HybridCache` (.NET 9+) | Output caching | HTTP caching headers |
| --- | --- | --- | --- | --- | --- |
| Caches | Any object | `byte[]` | Any serialisable object | Whole responses | Whole responses (client/CDN) |
| Shared across instances | No | Yes | L2 yes, L1 no | Optional (Redis store, .NET 8+) | n/a |
| Survives restart | No | Yes | L2 yes | With Redis | n/a |
| Stampede protection | No | No | **Yes** | Yes | n/a |
| Tags | No (change tokens) | No | **Yes** | **Yes** | No |
| Serialisation | None | You | Built-in | Built-in | n/a |
| Best for | Single instance, hot small data | Shared state across instances | New code needing data caching | Public/semi-public GET endpoints | Public data, CDNs, browsers |

## 10. Worked Example: Caching `GET /api/hospitals`

Requirements: hospitals change a few times a year; the list is needed by every claim form; ClaimsApi runs on 3 instances; admins occasionally add hospitals.

**Layer 1: data cache with HybridCache** (protects the database, shared via Redis):

```csharp
builder.Services.AddStackExchangeRedisCache(o => o.Configuration = builder.Configuration.GetConnectionString("Redis"));
builder.Services.AddHybridCache();
builder.Services.AddScoped<HospitalService>();
```

**Layer 2: output cache + HTTP headers** (skips the endpoint entirely and lets browsers cache briefly):

```csharp
builder.Services.AddOutputCache(o =>
    o.AddPolicy("Hospitals", b => b.Expire(TimeSpan.FromMinutes(10)).Tag("hospitals")));

app.UseOutputCache();

app.MapGet("/api/hospitals", async (HttpContext http, HospitalService service, CancellationToken ct) =>
{
    http.Response.Headers.CacheControl = "public, max-age=300";
    return Results.Ok(await service.GetAllAsync(ct));
})
.AllowAnonymous()
.CacheOutput("Hospitals");
```

**Invalidation on write:**

```csharp
app.MapPost("/api/hospitals", async (CreateHospitalRequest req, ClaimsDbContext db,
    HybridCache cache, IOutputCacheStore outputCache, CancellationToken ct) =>
{
    var hospital = new Hospital { Name = req.Name, City = req.City };
    db.Hospitals.Add(hospital);
    await db.SaveChangesAsync(ct);                          // commit first

    await cache.RemoveByTagAsync("hospitals", ct);          // data cache
    await outputCache.EvictByTagAsync("hospitals", ct);     // response cache

    return Results.Created($"/api/hospitals/{hospital.HospitalId}",
        new HospitalDto(hospital.HospitalId, hospital.Name, hospital.City));
})
.RequireAuthorization("AdminOnly");

public record CreateHospitalRequest(string Name, string City);
```

```http
GET /api/hospitals

HTTP/1.1 200 OK
Cache-Control: public, max-age=300
Age: 42
Content-Type: application/json; charset=utf-8

[{"hospitalId":3,"name":"Apollo Plus","city":"Delhi"},{"hospitalId":1,"name":"City Care","city":"Pune"},{"hospitalId":2,"name":"Lifeline","city":"Mumbai"},{"hospitalId":4,"name":"Sunrise","city":"Pune"}]
```

Accepted staleness: browsers up to 5 minutes; other instances' in-memory output caches until expiry (10 minutes) unless the output cache uses the Redis store. For hospitals that's fine. For claims it would not be.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Cache data that is read often, changes rarely and is expensive; never cache per-user data under a shared key.
- `IMemoryCache` is fast but per instance and not stampede-safe; combine sliding with absolute expiration.
- `IDistributedCache` (Redis) is shared and survives restarts but costs a network hop and manual serialisation.
- `HybridCache` (.NET 9+) gives L1 + L2, stampede protection, serialisation and tags. Prefer it for new data caching.
- Output caching (.NET 7+) caches whole responses server-side with policies, tags and locking; it skips authenticated requests by default.
- `[ResponseCache]`/`Cache-Control` control client and CDN caching; use `no-store` for PII.
- ETag + `If-None-Match` → 304 saves bandwidth; ETag + `If-Match` → 412 prevents lost updates.
- Always have a TTL; evict after commit; tags make group invalidation easy.

**Cheat sheet**

```csharp
builder.Services.AddMemoryCache();
cache.GetOrCreateAsync("key", e => { e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(30); return Load(); });

builder.Services.AddStackExchangeRedisCache(o => o.Configuration = "localhost:6379");
await distributed.SetStringAsync("k", json, new() { AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(1) });

builder.Services.AddHybridCache();
await hybrid.GetOrCreateAsync("hospitals:all", async t => await Load(t), tags: ["hospitals"]);
await hybrid.RemoveByTagAsync("hospitals");

builder.Services.AddOutputCache(o => o.AddPolicy("Hospitals", b => b.Expire(TimeSpan.FromHours(1)).Tag("hospitals")));
app.UseOutputCache();
app.MapGet("/api/hospitals", h).CacheOutput("Hospitals");   [OutputCache(PolicyName = "Hospitals")]
await outputCacheStore.EvictByTagAsync("hospitals", ct);

[ResponseCache(Duration = 3600)]  [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]

// ETag: If-None-Match -> 304, If-Match mismatch -> 412, missing If-Match -> 428
```

**Checklist**

- [ ] Decide what to cache in ClaimsApi and justify staleness for each item
- [ ] Use `IMemoryCache` with absolute + sliding expiration and size limits
- [ ] Configure Redis as `IDistributedCache` and handle serialisation
- [ ] Use `HybridCache` with tags and explain stampede protection
- [ ] Add output caching with a named policy and tag-based eviction
- [ ] Emit correct `Cache-Control` headers, including `no-store` for patient data
- [ ] Return 304 with `If-None-Match` and 412 with `If-Match`
- [ ] Choose an invalidation strategy and keep a TTL as safety net
- [ ] Explain what goes wrong with in-memory caches across multiple instances

**Interview questions (short answers)**

1. **What makes data a good cache candidate?** Frequently read, rarely changed, expensive to compute or fetch, and tolerant of some staleness.
2. **Absolute vs sliding expiration?** Absolute expires at a fixed time; sliding expires after a period without access. Combine them so hot entries still refresh.
3. **`IMemoryCache` vs `IDistributedCache`?** Memory is in-process, fastest, per instance and lost on restart; distributed is shared across instances and survives restarts but needs serialisation and a network call.
4. **What is a cache stampede?** Many concurrent requests miss the same key and all hit the database at once; HybridCache and output caching prevent it by letting one request populate the entry.
5. **What does HybridCache add?** Two-level (memory + distributed) caching, stampede protection, built-in serialisation and tag-based invalidation (.NET 9+).
6. **Output caching vs response caching?** Output caching is server-controlled with policies, tags and eviction; response caching follows HTTP rules and client headers. Prefer output caching for server-side caching.
7. **Does output caching cache authenticated requests?** Not by default; requests with `Authorization` headers or cookies are skipped to avoid leaking per-user data.
8. **What does `Cache-Control: no-store` mean?** No cache may store the response at all; use it for sensitive data like patient details.
9. **What is an ETag?** An identifier for a version of a resource representation, used for conditional requests.
10. **What happens with `If-None-Match`?** If the ETag still matches, the server returns 304 Not Modified with no body.
11. **What is `If-Match` used for?** Optimistic concurrency on updates: if the ETag no longer matches, the server returns 412 Precondition Failed.
12. **How do you invalidate cached data when it changes?** Evict by key or tag after the database commit, keep a TTL as a safety net, and use events or short L1 TTLs across instances.
13. **Why is caching per-user data dangerous?** If the key doesn't include the user (and authorization context), one user can receive another's data.
14. **Why cache DTOs instead of EF entities?** DTOs are small, immutable and serialisable; entities carry navigation graphs, cycles and change-tracking concerns.
