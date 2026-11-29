# Rate Limiting

Rate limiting caps how many requests a client can make in a period, protecting the API from abuse, accidental overload and runaway clients. This page covers the built-in `Microsoft.AspNetCore.RateLimiting` middleware (.NET 7+), the four limiter algorithms, applying limits per endpoint, partitioning by user, IP or API key, returning 429 with `Retry-After`, queueing, distributed limits across instances, and testing.

## 1. Why Rate Limit

| Reason | ClaimsApi example |
| --- | --- |
| Protect availability | A buggy portal loop calling `GET /api/claims` 500 times a second |
| Fair usage | One partner hospital system shouldn't starve the others |
| Security | Slow down credential stuffing on the login endpoint, ID enumeration of `/api/claims/{id}`, scraping patient data |
| Protect expensive resources | Report endpoints that run heavy SQL; calls to a paid external API |
| Cost control | Cloud bills scale with requests and database load |
| Business limits | Free tier 100 requests/minute, paid tier 1,000 |

OWASP lists this as **API4: Unrestricted Resource Consumption** (see the API Security Essentials page).

Rate limiting is not a complete DDoS defence. Volumetric attacks must be stopped earlier (CDN, WAF, cloud DDoS protection). In-app rate limiting handles per-client fairness and abuse.

## 2. The Built-In Middleware

The rate limiter is part of the shared framework since .NET 7 (namespace `Microsoft.AspNetCore.RateLimiting`, algorithms in `System.Threading.RateLimiting`). No NuGet package is needed.

```csharp
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;   // default is 503!

    options.AddFixedWindowLimiter("fixed", o =>
    {
        o.PermitLimit = 100;
        o.Window = TimeSpan.FromMinutes(1);
        o.QueueLimit = 0;
    });
});

var app = builder.Build();

app.UseRouting();            // explicit so the order below is clear
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();        // after routing (endpoint policies) and after auth (per-user partitions)

app.MapControllers().RequireRateLimiting("fixed");
app.Run();
```

**Gotcha:** the default `RejectionStatusCode` is **503 Service Unavailable**. Always set it to 429.

## 3. The Four Algorithms

### Fixed window

Counts requests in fixed time slots (e.g. 12:00:00–12:00:59). The counter resets at the boundary.

```csharp
options.AddFixedWindowLimiter("fixed", o =>
{
    o.PermitLimit = 100;
    o.Window = TimeSpan.FromMinutes(1);
});
```

Problem: **burst at the boundary**. A client can send 100 at 12:00:59 and 100 at 12:01:00 — 200 in two seconds.

```text
Fixed window, limit 100 per minute

12:00:00 ............................ 12:00:59 | 12:01:00 ............................ 12:01:59
[ window 1: counter 0 -> 100            ]    | [ window 2: counter resets to 0         ]
                          100 requests at :59 | 100 requests at :00  => 200 in ~2 seconds
```

### Sliding window

Splits the window into segments. The window slides one segment at a time, and requests from the oldest segment expire as it moves. This smooths out the boundary burst.

```csharp
options.AddSlidingWindowLimiter("sliding", o =>
{
    o.PermitLimit = 100;
    o.Window = TimeSpan.FromMinutes(1);
    o.SegmentsPerWindow = 6;            // 10-second segments
});
```

```text
Window = 60s, 6 segments of 10s, limit 100

time:     |0-10|10-20|20-30|30-40|40-50|50-60|60-70|
used:       20    10    30    15    15    10    ?
At t=60 the 0-10 segment drops off: 20 permits come back.
Available in 60-70 = 100 - (10+30+15+15+10) = 20
```

### Token bucket

A bucket holds up to `TokenLimit` tokens. Each request takes one. Every `ReplenishmentPeriod`, `TokensPerPeriod` tokens are added (up to the limit). Allows **controlled bursts** with a steady average rate.

```csharp
options.AddTokenBucketLimiter("token", o =>
{
    o.TokenLimit = 20;                                   // max burst
    o.TokensPerPeriod = 5;                               // refill
    o.ReplenishmentPeriod = TimeSpan.FromSeconds(1);     // 5 req/s sustained
    o.AutoReplenishment = true;
});
```

```mermaid
flowchart LR
    R[Refill: +5 tokens every 1s] --> B[(Bucket<br/>max 20 tokens)]
    Q[Request] -->|take 1 token| B
    B -->|token available| OK[Process]
    B -->|empty| NO[429 / queue]
```

### Concurrency

Limits how many requests run **at the same time**, not per period. A permit is released when the request finishes.

```csharp
options.AddConcurrencyLimiter("reports", o =>
{
    o.PermitLimit = 5;                                    // max 5 concurrent report queries
    o.QueueLimit = 10;
    o.QueueProcessingOrder = QueueProcessingOrder.OldestFirst;
});
```

### Comparison

| Algorithm | Limits | Burst behaviour | Good for | Watch out |
| --- | --- | --- | --- | --- |
| **Fixed window** | N requests per window | Up to 2N around a boundary | Simple quotas ("1000/hour") | Boundary bursts |
| **Sliding window** | N requests per rolling window | Smoothed | Fairer general API limits | Slightly more memory/CPU |
| **Token bucket** | Average rate + max burst | Bursts up to bucket size | Interactive clients, partner APIs | Two knobs to tune |
| **Concurrency** | N in-flight requests | No time element | Expensive endpoints, protecting the DB | Long requests hold permits |

You can also build chains: `PartitionedRateLimiter.CreateChained(...)` (.NET 8+) applies several limiters together, e.g. 10/second **and** 1000/hour.

## 4. Applying Limits per Endpoint

**Controllers**

```csharp
[ApiController]
[Route("api/claims")]
[EnableRateLimiting("sliding")]                      // whole controller
public class ClaimsController : ControllerBase
{
    [HttpGet("report")]
    [EnableRateLimiting("reports")]                   // overrides controller policy
    public IActionResult Report() => Ok();

    [HttpGet("{id:int}")]
    [DisableRateLimiting]                             // no limit here
    public IActionResult GetById(int id) => Ok();
}
```

**Minimal APIs**

```csharp
app.MapGet("/api/hospitals", GetHospitals).RequireRateLimiting("token");
app.MapGet("/health", () => Results.Ok()).DisableRateLimiting();

var claims = app.MapGroup("/api/claims").RequireRateLimiting("sliding");
```

**Global limiter** applies to every request in addition to endpoint policies (both must allow):

```csharp
options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
    RateLimitPartition.GetConcurrencyLimiter("global", _ => new ConcurrencyLimiterOptions
    {
        PermitLimit = 500,
        QueueLimit = 0
    }));
```

`[DisableRateLimiting]` disables endpoint policies; whether it also bypasses the global limiter has varied and is easy to misread, so test it in your version if that matters.

## 5. Partitioned Limits: per User, IP or API Key

A named policy like `"fixed"` above is **one shared counter for everyone** unless you partition it. Usually you want a separate counter per client.

```csharp
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    options.AddPolicy("per-user", httpContext =>
    {
        // Authenticated: limit by user id. Anonymous: limit by IP (stricter).
        var userId = httpContext.User.FindFirst("sub")?.Value;
        if (userId is not null)
        {
            return RateLimitPartition.GetTokenBucketLimiter($"user:{userId}", _ => new TokenBucketRateLimiterOptions
            {
                TokenLimit = 50,
                TokensPerPeriod = 10,
                ReplenishmentPeriod = TimeSpan.FromSeconds(1),
                QueueLimit = 0
            });
        }

        var ip = httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown";
        return RateLimitPartition.GetFixedWindowLimiter($"ip:{ip}", _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 20,
            Window = TimeSpan.FromMinutes(1),
            QueueLimit = 0
        });
    });
});
```

**Per API key with tiers:**

```csharp
options.AddPolicy("partner", ctx =>
{
    var apiKey = ctx.Request.Headers["X-Api-Key"].ToString();
    var tier = ctx.RequestServices.GetRequiredService<IApiKeyStore>().GetTier(apiKey);   // must be fast (cached)

    return tier switch
    {
        "premium" => RateLimitPartition.GetSlidingWindowLimiter(apiKey, _ => new() { PermitLimit = 1000, Window = TimeSpan.FromMinutes(1), SegmentsPerWindow = 6 }),
        "basic"   => RateLimitPartition.GetSlidingWindowLimiter(apiKey, _ => new() { PermitLimit = 100,  Window = TimeSpan.FromMinutes(1), SegmentsPerWindow = 6 }),
        _         => RateLimitPartition.GetNoLimiter("internal")   // or a very strict limiter for unknown keys
    };
});
```

**Exempting Admins:**

```csharp
if (httpContext.User.IsInRole("Admin"))
    return RateLimitPartition.GetNoLimiter("admin");
```

**Partitioning notes**

- The partition key must be cheap to compute and bounded. Partitioning by an attacker-controlled header creates unlimited partitions; unknown keys should share one strict partition.
- Behind a load balancer or reverse proxy, `RemoteIpAddress` is the proxy unless you configure `UseForwardedHeaders` with known proxies. Trusting `X-Forwarded-For` from anyone lets clients spoof their IP.
- Many users behind one corporate NAT share an IP; prefer user or key partitions for authenticated traffic.
- Idle partition limiters are cleaned up automatically.

## 6. Rejections: 429 and `Retry-After`

```csharp
options.OnRejected = async (context, cancellationToken) =>
{
    var response = context.HttpContext.Response;
    response.StatusCode = StatusCodes.Status429TooManyRequests;

    if (context.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retryAfter))
    {
        response.Headers.RetryAfter = ((int)Math.Ceiling(retryAfter.TotalSeconds)).ToString();
    }

    context.HttpContext.RequestServices.GetRequiredService<ILoggerFactory>()
        .CreateLogger("RateLimiting")
        .LogWarning("Rate limit hit for {User} on {Path}",
            context.HttpContext.User.Identity?.Name ?? "anonymous", context.HttpContext.Request.Path);

    await context.HttpContext.RequestServices.GetRequiredService<IProblemDetailsService>()
        .WriteAsync(new ProblemDetailsContext
        {
            HttpContext = context.HttpContext,
            ProblemDetails =
            {
                Status = StatusCodes.Status429TooManyRequests,
                Title = "Too many requests",
                Detail = "Rate limit exceeded. Retry after the time in the Retry-After header."
            }
        });
};
```

(`IProblemDetailsService` requires `builder.Services.AddProblemDetails()`.)

```http
GET /api/claims
Authorization: Bearer eyJ...

HTTP/1.1 429 Too Many Requests
Retry-After: 12
Content-Type: application/problem+json

{
  "type": "https://tools.ietf.org/html/rfc6585#section-4",
  "title": "Too many requests",
  "status": 429,
  "detail": "Rate limit exceeded. Retry after the time in the Retry-After header."
}
```

- `RetryAfter` metadata is available for fixed window, sliding window and token bucket leases; concurrency limiters can't predict it.
- Clients should honour `Retry-After` and back off (see the Calling Other APIs page; the standard resilience handler respects it).
- Some APIs also send informational headers like `X-RateLimit-Limit` / `X-RateLimit-Remaining`. The built-in middleware doesn't add them; there is an IETF draft (`RateLimit`/`RateLimit-Policy` headers) still evolving.

## 7. Queueing

When the limit is reached, a limiter can hold requests in a queue instead of rejecting immediately.

| Option | Meaning |
| --- | --- |
| `QueueLimit` | How many requests (permits) may wait. `0` = reject immediately |
| `QueueProcessingOrder.OldestFirst` | FIFO — fair |
| `QueueProcessingOrder.NewestFirst` | LIFO — newest get served, oldest may be evicted/rejected; can be better when old requests are likely already abandoned |

Trade-offs:

- Queueing smooths short spikes but adds latency and holds connections and memory.
- Queued requests still wait while the client may have timed out.
- For public APIs, rejecting quickly with 429 + `Retry-After` is usually better. Use queues for concurrency limiters protecting an internal resource (e.g. 5 concurrent report queries, queue 10).

## 8. Distributed Rate Limiting

The built-in limiters keep counters **in memory per process**. With 3 instances behind a load balancer, a "100/min" limit is effectively up to "300/min", and it resets on restart.

| Option | How | Notes |
| --- | --- | --- |
| Accept per-instance limits | Divide limit by instance count | Simple; approximate; breaks with autoscaling |
| **API gateway / edge** | Azure API Management, AWS API Gateway, YARP, Kong, NGINX, Cloudflare | Best place for per-key quotas across all instances |
| **Redis-backed limiter** | Atomic counters (INCR + EXPIRE, or Lua scripts) shared by all instances | Community packages exist (e.g. `RedisRateLimiting`); adds a Redis round-trip per request |
| Hybrid | Gateway for coarse quotas, in-app for endpoint-specific concurrency | Common in practice |

Concurrency limiters protecting a local resource (thread pool, DB connections of *this* instance) are naturally per-instance and don't need distribution.

## 9. Testing Rate Limits

**Integration test** with `WebApplicationFactory`. Read limits from configuration so tests can shrink them:

```csharp
// Program.cs
var hospitalsLimit = builder.Configuration.GetValue("RateLimits:Hospitals:PermitLimit", 100);

builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddFixedWindowLimiter("hospitals", l =>
    {
        l.PermitLimit = hospitalsLimit;
        l.Window = TimeSpan.FromMinutes(1);
    });
    // o.OnRejected = ... sets Retry-After (see section 6)
});

app.MapGet("/api/hospitals", GetHospitals).RequireRateLimiting("hospitals");
```

```csharp
public class RateLimitTests(WebApplicationFactory<Program> factory)
    : IClassFixture<WebApplicationFactory<Program>>
{
    [Fact]
    public async Task Returns_429_with_RetryAfter_when_limit_exceeded()
    {
        var client = factory
            .WithWebHostBuilder(b => b.UseSetting("RateLimits:Hospitals:PermitLimit", "2"))
            .CreateClient();

        var r1 = await client.GetAsync("/api/hospitals");
        var r2 = await client.GetAsync("/api/hospitals");
        var r3 = await client.GetAsync("/api/hospitals");

        Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
        Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
        Assert.Equal(HttpStatusCode.TooManyRequests, r3.StatusCode);
        Assert.NotNull(r3.Headers.RetryAfter);
    }
}
```

Each `WithWebHostBuilder` creates a new host, so counters start fresh per test. Test that:

- Requests under the limit succeed, the next is rejected with 429 (not 503).
- Different users/keys get separate counters.
- `[DisableRateLimiting]` endpoints (health) are never limited.

**Limiter unit test** without HTTP:

```csharp
using var limiter = new FixedWindowRateLimiter(new FixedWindowRateLimiterOptions
{
    PermitLimit = 2, Window = TimeSpan.FromMinutes(1), QueueLimit = 0
});

Assert.True(limiter.AttemptAcquire().IsAcquired);
Assert.True(limiter.AttemptAcquire().IsAcquired);
Assert.False(limiter.AttemptAcquire().IsAcquired);
```

**Load test** with tools like k6, NBomber or `bombardier` to confirm behaviour under real concurrency.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Built-in since .NET 7: `AddRateLimiter` + `UseRateLimiter`, no package needed.
- Set `RejectionStatusCode = 429`; the default is 503.
- Fixed window is simple but allows boundary bursts; sliding window smooths; token bucket allows controlled bursts; concurrency limits in-flight requests.
- A named policy without partitioning is one shared counter for all clients. Partition by user id, API key or IP.
- Place `UseRateLimiter` after routing (for endpoint policies) and after authentication (to partition by user).
- Return `Retry-After` from `OnRejected`; clients should honour it.
- Prefer rejecting fast over long queues for public APIs.
- In-memory limits are per instance; use a gateway or Redis for global limits.
- Behind proxies, configure forwarded headers before partitioning by IP.

**Cheat sheet**

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = 429;
    o.AddFixedWindowLimiter("fixed", l => { l.PermitLimit = 100; l.Window = TimeSpan.FromMinutes(1); });
    o.AddSlidingWindowLimiter("sliding", l => { l.PermitLimit = 100; l.Window = TimeSpan.FromMinutes(1); l.SegmentsPerWindow = 6; });
    o.AddTokenBucketLimiter("token", l => { l.TokenLimit = 20; l.TokensPerPeriod = 5; l.ReplenishmentPeriod = TimeSpan.FromSeconds(1); });
    o.AddConcurrencyLimiter("reports", l => { l.PermitLimit = 5; l.QueueLimit = 10; });
    o.AddPolicy("per-user", ctx => RateLimitPartition.GetFixedWindowLimiter(
        ctx.User.Identity?.Name ?? ctx.Connection.RemoteIpAddress?.ToString() ?? "anon",
        _ => new() { PermitLimit = 60, Window = TimeSpan.FromMinutes(1) }));
    o.OnRejected = (ctx, ct) =>
    {
        if (ctx.Lease.TryGetMetadata(MetadataName.RetryAfter, out var ra))
            ctx.HttpContext.Response.Headers.RetryAfter = ((int)ra.TotalSeconds).ToString();
        return ValueTask.CompletedTask;
    };
});

app.UseAuthentication(); app.UseAuthorization(); app.UseRateLimiter();

[EnableRateLimiting("per-user")]  [DisableRateLimiting]
app.MapGroup("/api/claims").RequireRateLimiting("per-user");
```

**Checklist**

- [ ] Explain why APIs need rate limiting and what it does not protect against
- [ ] Register the rate limiter and set the 429 rejection status
- [ ] Configure each of the four algorithms and pick one for a scenario
- [ ] Apply policies with `[EnableRateLimiting]`, `RequireRateLimiting` and `[DisableRateLimiting]`
- [ ] Partition limits by user, API key and IP, with a bounded set of keys
- [ ] Return `Retry-After` and a ProblemDetails body from `OnRejected`
- [ ] Decide when queueing helps and when to reject immediately
- [ ] Explain why in-memory limits don't work across instances and the alternatives
- [ ] Write an integration test that hits the limit

**Interview questions (short answers)**

1. **What status code should a rate-limited request get?** 429 Too Many Requests, ideally with a `Retry-After` header.
2. **What is the default rejection status in ASP.NET Core's rate limiter?** 503, so set `RejectionStatusCode` to 429.
3. **Fixed vs sliding window?** Fixed resets the counter at fixed boundaries (allowing bursts at the edge); sliding divides the window into segments and rolls forward, smoothing bursts.
4. **How does a token bucket work?** Requests consume tokens from a bucket that refills at a fixed rate up to a maximum, allowing bursts up to the bucket size and a steady average rate.
5. **When would you use a concurrency limiter?** To cap simultaneous executions of an expensive operation, like heavy report queries hitting the database.
6. **What is a partitioned rate limiter?** A limiter that keeps separate counters per key (user, IP, API key) instead of one global counter.
7. **Where should `UseRateLimiter` go?** After routing so endpoint policies apply, and after authentication if partitions use the user identity.
8. **Why is partitioning by IP tricky?** Proxies hide client IPs (need forwarded headers), NAT groups many users under one IP, and spoofed `X-Forwarded-For` can bypass limits.
9. **What does `QueueLimit` do?** Lets that many requests wait for a permit instead of being rejected immediately.
10. **How do you rate limit across multiple instances?** Use an API gateway or a shared store like Redis; built-in limiters are in-memory per process.
11. **How do you exclude an endpoint from rate limiting?** `[DisableRateLimiting]` or `.DisableRateLimiting()`.
12. **Is rate limiting a DDoS solution?** No; it handles per-client fairness and abuse. Large attacks must be stopped at the network/CDN/WAF layer.
13. **Which OWASP API risk does rate limiting address?** API4: Unrestricted Resource Consumption (and helps with API6 sensitive business flows and brute-force auth attacks).
14. **How do you test rate limiting?** Configure tiny limits in a `WebApplicationFactory` test, send N+1 requests, and assert 429 and `Retry-After`.
