# URL Shortener API

A bit.ly-style service that turns long URLs into short codes, redirects visitors and records click analytics. It looks tiny, but it forces real decisions about ID generation, redirect semantics, caching, rate limiting and abuse, which makes it a strong interview project.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 2 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, EF Core 10, SQL Server (or SQLite), HybridCache, Redis |
| **You'll practise** | Short-code generation, redirects, caching, rate limiting, background services, URL validation and security, analytics queries |

## 1. What You'll Build

Two kinds of traffic hit the same app:

- **Management API** (`/api/links`): create links, set an expiry or a custom alias, read analytics. Low volume.
- **Redirect endpoint** (`/{code}`): looks up the code and sends the browser to the target. High volume, must be fast.

```text
POST /api/links { "url": "https://learn.microsoft.com/..." }   ──►  201 { "shortUrl": "https://sho.rt/aZ3k9" }
GET  /aZ3k9                                                      ──►  302 Location: https://learn.microsoft.com/...
                                                                      (click recorded asynchronously)
```

The redirect path reads from a cache first, records the click without slowing the response, and never hits the database for a hot link. A background service purges expired links every night.

## 2. Features

**Must have**

- Create a short link from a long URL; return the short URL and the code.
- Optional custom alias (`/my-talk`) with validation and uniqueness.
- Optional expiry date; expired links return `410 Gone`.
- Redirect endpoint with a deliberate choice of `302` (default) or `301`.
- Click analytics: total clicks, clicks per day, top referrers.
- Cache hot links (in-memory first, then Redis via `HybridCache`).
- Rate limit link creation per client IP.
- URL validation: absolute `http`/`https` only, length limits, block your own domain (redirect loops) and private/internal addresses.
- Background job that deletes or deactivates links expired for more than N days.

**Nice to have**

- Preview endpoint (`GET /api/links/{code}/preview`) showing the target without redirecting.
- QR code PNG for each link.
- Deactivate a link (soft delete) without losing its analytics.
- Basic user ownership with an API key header.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Minimal API endpoints and route constraints | Minimal APIs |
| Entities, unique indexes, migrations | Entity Framework Core with SQL Server, EF Core in Depth |
| `IMemoryCache`, `HybridCache`, Redis | Caching |
| Fixed-window / token-bucket limiter, partitioning by IP | Rate Limiting |
| `BackgroundService`, `PeriodicTimer`, scoped services in hosted services | Background Services |
| Request validation and error responses | Validation, Error Handling |
| Analytics with `GROUP BY` on dates | Aggregates, GROUP BY & HAVING |
| Indexing the lookup column | Indexes |
| `Channel<T>` producer/consumer for click events | Tasks & the Task Parallel Library (TPL) |
| `Uri`, string handling, Base62 maths | Strings & StringBuilder |

## 4. Data Model

```mermaid
erDiagram
    SHORT_LINK ||--o{ CLICK : records
    SHORT_LINK {
        long Id PK
        string Code UK
        string TargetUrl
        bool IsCustomAlias
        datetime CreatedAt
        datetime ExpiresAt
        bool IsActive
        long ClickCount
    }
    CLICK {
        long Id PK
        long ShortLinkId FK
        datetime ClickedAt
        string Referrer
        string UserAgent
        string IpHash
    }
```

```csharp
// Domain/ShortLink.cs
namespace Shortener.Domain;

public class ShortLink
{
    public long Id { get; set; }
    public required string Code { get; set; }          // unique, case-sensitive
    public required string TargetUrl { get; set; }
    public bool IsCustomAlias { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? ExpiresAt { get; set; }
    public bool IsActive { get; set; } = true;
    public long ClickCount { get; set; }               // denormalised for fast totals
    public List<Click> Clicks { get; set; } = [];

    public bool IsExpired(DateTime utcNow) => ExpiresAt is { } e && e <= utcNow;
}

public class Click
{
    public long Id { get; set; }
    public long ShortLinkId { get; set; }
    public DateTime ClickedAt { get; set; }
    public string? Referrer { get; set; }
    public string? UserAgent { get; set; }
    public string? IpHash { get; set; }                // hashed with a salt, never the raw IP
}
```

Two details matter here. Codes are case-sensitive (`aZ3` and `AZ3` are different links), but SQL Server's default collation is case-insensitive, so give the `Code` column a case-sensitive, accent-sensitive collation such as `Latin1_General_100_CS_AS` or store codes as `varbinary`. And hash IPs: analytics do not need raw addresses, and storing them creates a privacy obligation.

```csharp
b.Entity<ShortLink>().Property(l => l.Code).HasMaxLength(32).UseCollation("Latin1_General_100_CS_AS");
b.Entity<ShortLink>().HasIndex(l => l.Code).IsUnique();
b.Entity<Click>().HasIndex(c => new { c.ShortLinkId, c.ClickedAt });
```

## 5. API Endpoints

| Verb | Route | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| `POST` | `/api/links` | Create a link (optional `alias`, `expiresAt`) | `201` + body | `400`, `409` alias taken, `429` |
| `GET` | `/api/links/{code}` | Link details | `200` | `404` |
| `DELETE` | `/api/links/{code}` | Deactivate a link | `204` | `404` |
| `GET` | `/api/links/{code}/stats?days=30` | Totals, per-day counts, top referrers | `200` | `404` |
| `GET` | `/{code}` | Redirect | `302` (or `301`) | `404`, `410` expired |
| `GET` | `/health` | Health check | `200` | `503` |

Constrain the redirect route so it cannot swallow `/api/...` or `/health`: `app.MapGet("/{code:regex(^[A-Za-z0-9_-]{{3,32}}$)}", ...)` (note the doubled braces inside route templates).

## 6. Step-by-Step Build Plan

### Milestone 1: Entities, database and create endpoint

Set up EF Core, the two entities and a `POST /api/links` that stores a link with a placeholder code. Return the full short URL built from configuration (`Shortener:BaseUrl`), not from the request's `Host` header, which a client can spoof.

**Done when:** creating a link inserts a row and returns `201` with a `Location` header.

### Milestone 2: Short-code generation (compare two strategies)

Implement both behind one interface and write down the trade-offs in your README.

```csharp
public interface ICodeGenerator
{
    Task<string> GenerateAsync(ShortLink link, CancellationToken ct);
}
```

**Strategy A: Base62 from the database ID.** Insert the row, take the identity value, encode it.

```csharp
public static class Base62
{
    private const string Alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

    public static string Encode(long value)
    {
        if (value == 0) return "0";
        Span<char> buffer = stackalloc char[11];        // 62^11 > long.MaxValue
        var i = buffer.Length;
        while (value > 0)
        {
            buffer[--i] = Alphabet[(int)(value % 62)];
            value /= 62;
        }
        return new string(buffer[i..]);
    }
}
```

**Strategy B: random code with collision handling.** Generate 7 random Base62 characters with `RandomNumberGenerator.GetItems`, try to insert, and retry on a unique-key violation.

```csharp
public static string RandomCode(int length = 7) =>
    new(RandomNumberGenerator.GetItems<char>(Base62Alphabet, length));
```

```csharp
for (var attempt = 0; attempt < 5; attempt++)
{
    link.Code = RandomCode();
    try { await db.SaveChangesAsync(ct); return link; }
    catch (DbUpdateException ex) when (IsUniqueViolation(ex))   // SQL Server error 2601 or 2627
    {
        db.Entry(link).State = EntityState.Detached;
        db.ShortLinks.Add(link);
    }
}
throw new InvalidOperationException("Could not allocate a unique code.");
```

| | Base62 of ID | Random + retry |
| --- | --- | --- |
| Collisions | None | Possible; rare with 62^7 (about 3.5 trillion) codes |
| Length | Grows slowly (1, 2, 3 ... chars) | Fixed |
| Guessability | Sequential: anyone can enumerate all links | Not enumerable |
| Database round trips | Two (insert, then update code) unless you use a sequence | One per attempt |
| Scale-out | Needs a central ID source | Works anywhere |

A common middle ground: take the next value from a SQL Server `SEQUENCE`, scramble it with a reversible permutation, then Base62-encode it. Do not check "does this code exist?" before inserting; that is a race condition. Let the unique index decide.

**Done when:** both generators pass the same tests and you can switch with configuration.

### Milestone 3: Validation and safety

Validate in this order and return `ValidationProblemDetails` on failure:

```csharp
static string? ValidateTarget(string input, Uri ownBase)
{
    if (input.Length > 2048) return "URL is too long.";
    if (!Uri.TryCreate(input, UriKind.Absolute, out var uri)) return "URL must be absolute.";
    if (uri.Scheme is not ("http" or "https")) return "Only http and https are allowed.";
    if (string.Equals(uri.Host, ownBase.Host, StringComparison.OrdinalIgnoreCase))
        return "Cannot shorten links to this service.";
    if (uri.IsLoopback || IPAddress.TryParse(uri.Host, out var ip) && IsPrivate(ip))
        return "Private or local addresses are not allowed.";
    return null;
}
```

Custom aliases: 3–32 characters from `[A-Za-z0-9_-]`, and a reserved list (`api`, `health`, `admin`, `login`, `scalar`).

Security considerations to understand and write up:

- **Open redirect and phishing.** A shortener is, by design, an open redirect; attackers use them to hide malicious targets. Mitigations: the preview endpoint, a blocklist or a reputation lookup (for example Google Safe Browsing) at creation time, abuse reporting and the ability to deactivate links quickly.
- **SSRF.** The redirect itself is done by the visitor's browser, so it is not SSRF. SSRF appears the moment *your server* fetches the target (to check it is alive, grab a page title or generate a preview). If you add that, resolve DNS and reject private, loopback and link-local ranges (including `169.254.169.254`, the cloud metadata address), disable auto-redirects, and set a short timeout. Checking the hostname alone is not enough because DNS can point a public name at a private IP.
- **`javascript:` and `data:` URLs** must never be accepted; the scheme check handles this.

**Done when:** tests cover `ftp://`, `javascript:alert(1)`, a relative path, `http://localhost`, `http://10.0.0.5`, your own domain and a reserved alias.

### Milestone 4: The redirect endpoint

```csharp
app.MapGet("/{code:regex(^[A-Za-z0-9_-]{{3,32}}$)}", async (
    string code, HttpContext http, ILinkLookup lookup, IClickRecorder clicks, TimeProvider clock) =>
{
    var link = await lookup.FindAsync(code, http.RequestAborted);
    if (link is null) return Results.NotFound();
    if (link.ExpiresAt <= clock.GetUtcNow().UtcDateTime) return Results.StatusCode(StatusCodes.Status410Gone);

    clicks.Record(link.Id, http.Request.Headers.Referer, http.Request.Headers.UserAgent,
                  http.Connection.RemoteIpAddress);
    return Results.Redirect(link.TargetUrl, permanent: false);   // 302
}).ExcludeFromDescription();
```

`302 Found` vs `301 Moved Permanently`: browsers and proxies cache a `301` aggressively, so later visits skip your server. That is cheaper, but you lose analytics and cannot change or expire the link for those users. Use `302` (or `307`) by default; offer `301` only for links where the owner opts out of analytics. Also send `Cache-Control: private, max-age=0` on `302` responses if you want every click counted.

**Done when:** the browser lands on the target, expired links give `410`, and unknown codes give `404`.

### Milestone 5: Recording clicks without slowing redirects

Writing a row per click inside the redirect request adds latency. Push click events into a bounded `Channel<T>` and drain it in a `BackgroundService` that inserts in batches.

```csharp
public sealed class ClickRecorder : IClickRecorder
{
    private readonly Channel<ClickEvent> _channel =
        Channel.CreateBounded<ClickEvent>(new BoundedChannelOptions(10_000)
            { FullMode = BoundedChannelFullMode.DropOldest });

    public ChannelReader<ClickEvent> Reader => _channel.Reader;

    public void Record(long linkId, string? referrer, string? userAgent, IPAddress? ip) =>
        _channel.Writer.TryWrite(new ClickEvent(linkId, DateTime.UtcNow, referrer, userAgent, Hash(ip)));
}
```

The consumer reads up to, say, 500 events, inserts them, and increments `ClickCount` with `ExecuteUpdateAsync`. Hosted services are singletons, so create a scope (`IServiceScopeFactory`) for each batch to get a fresh `DbContext`. Accept that a crash can lose a few in-flight clicks; say so in the README.

**Done when:** 1,000 redirects in a loop produce 1,000 click rows within a few seconds and redirect latency does not change.

### Milestone 6: Caching hot links

Start with `IMemoryCache` to see the effect, then move to `HybridCache` (.NET 9+), which gives an in-process L1, an optional distributed L2 (Redis) and stampede protection in one API.

```csharp
builder.Services.AddStackExchangeRedisCache(o => o.Configuration = builder.Configuration.GetConnectionString("Redis"));
builder.Services.AddHybridCache(o => o.DefaultEntryOptions = new HybridCacheEntryOptions
{
    Expiration = TimeSpan.FromHours(1),
    LocalCacheExpiration = TimeSpan.FromMinutes(5)
});
```

```csharp
public sealed class LinkLookup(HybridCache cache, AppDbContext db) : ILinkLookup
{
    public async Task<CachedLink?> FindAsync(string code, CancellationToken ct) =>
        await cache.GetOrCreateAsync($"link:{code}", async token =>
            await db.ShortLinks.AsNoTracking()
                .Where(l => l.Code == code && l.IsActive)
                .Select(l => new CachedLink(l.Id, l.TargetUrl, l.ExpiresAt))
                .FirstOrDefaultAsync(token),
            cancellationToken: ct);
}
```

Cache a small record, not the entity. Remove the entry (`cache.RemoveAsync`) when a link is deactivated. Think about negative caching: unknown codes hit the database every time, so a scanner hammering random codes bypasses the cache. Caching "not found" for a short time fixes that, but then a newly created alias may 404 briefly; decide and document. Codes are case-sensitive, so keep the key case-sensitive too.

**Done when:** a second request for the same code produces no SQL in the logs, and deactivating a link takes effect immediately on that instance.

### Milestone 7: Rate limiting creation

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("create-links", http => RateLimitPartition.GetFixedWindowLimiter(
        http.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 10, Window = TimeSpan.FromMinutes(1) }));
});
app.UseRateLimiter();
links.MapPost("/", CreateLink).RequireRateLimiting("create-links");
```

Behind a reverse proxy every request has the proxy's IP. Configure `ForwardedHeadersOptions` with your known proxies before trusting `X-Forwarded-For`. The built-in limiter is per instance; with several instances, either accept that or use a Redis-backed limiter.

**Done when:** the 11th create in a minute returns `429` with a `Retry-After` header, and redirects are not limited.

### Milestone 8: Analytics and purge job

Stats endpoint: total from `ClickCount`, per-day counts with a `GROUP BY` on the date, top 5 referrers.

```csharp
var perDay = await db.Clicks
    .Where(c => c.ShortLinkId == link.Id && c.ClickedAt >= since)
    .GroupBy(c => c.ClickedAt.Date)
    .Select(g => new DailyClicks(DateOnly.FromDateTime(g.Key), g.Count()))
    .OrderBy(d => d.Day)
    .ToListAsync(ct);
```

Fill missing days with zero in C# so charts have no gaps. Purge job: a `BackgroundService` with a `PeriodicTimer` that runs `ExecuteDeleteAsync` (or sets `IsActive = false`) for links expired more than 30 days ago, in batches so it does not lock the table.

**Done when:** stats for a 7-day window return 7 entries, and the purge job logs how many links it removed.

## 7. Stretch Goals

- Run two instances behind a load balancer with Redis as the shared L2 cache and verify that invalidation works across instances (`HybridCache` tag eviction or a Redis pub/sub message).
- Move clicks to a time-series friendly store, or pre-aggregate into a `DailyClickStats` table nightly.
- Add user accounts and per-user link quotas.
- Geo analytics from IP (country only, then discard the IP).
- Load-test the redirect path with k6 or `bombardier` and publish p50/p95 latency before and after caching.
- Expose the redirect service through .NET Aspire with Redis and SQL Server as resources.

## 8. Testing & Deployment

- **Unit tests:** `Base62.Encode` (0, 61, 62, `long.MaxValue`), URL validation table tests, expiry logic with a fake `TimeProvider`.
- **Integration tests:** create then redirect (use a client with `AllowAutoRedirect = false` and assert on `Location`), alias conflict returns `409`, expired returns `410`, rate limit returns `429`.
- **Concurrency test:** create 200 links in parallel with the random generator and assert all codes are unique.
- **Deploy:** container plus managed SQL and Redis (Azure Cache for Redis or a Redis container). Put the redirect host on a short domain. Configure forwarded headers correctly or rate limiting and analytics will see only the proxy.

## 9. Show It Off

- README: the two-strategy comparison table, a sequence diagram of the redirect path (cache, DB, channel), and before/after latency numbers.
- Demo: a short clip creating a link, opening it and refreshing the stats endpoint.

Interview talking points:

1. Base62 of an ID vs random codes: enumeration, collisions, length, and why the unique index (not a pre-check) is the source of truth.
2. `302` vs `301` and how caching by browsers affects analytics and link changes.
3. Why click recording is fire-and-forget through a channel, and what you lose if the process crashes.
4. HybridCache layers, cache invalidation on deactivate, and negative caching.
5. Abuse and security: open redirects, phishing, and where SSRF would appear if the server fetched targets.

## 10. Checklist

- [ ] Entities, case-sensitive code column, unique index, migration
- [ ] Create endpoint returning a short URL from configured base URL
- [ ] Base62-from-ID generator
- [ ] Random generator with retry on unique violation
- [ ] URL and alias validation, reserved words, private-address blocking
- [ ] Redirect endpoint with route constraint, `404`/`410` handling
- [ ] Click recording through a channel and batched background writer
- [ ] `IMemoryCache`, then `HybridCache` with Redis
- [ ] Cache invalidation on deactivate
- [ ] Per-IP rate limiting on link creation
- [ ] Stats endpoint with per-day counts and top referrers
- [ ] Purge background service for expired links
- [ ] Integration tests with auto-redirect disabled
- [ ] README with design trade-offs and latency numbers
