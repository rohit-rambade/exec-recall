# Rate Limiting & Throttling

Rate limiting caps how many requests a caller may make in a period; throttling is what you do when they exceed it (reject, delay or degrade). This page covers why and where to limit, the five classic algorithms with diagrams and C# sketches, distributed limiting with Redis and Lua, rate limit headers, choosing the limit key, and how throttling differs from load shedding. The full design exercise is in "Design a Rate Limiter".

## 1. Why Limit?

| Reason | Example |
| --- | --- |
| **Abuse and security** | Credential stuffing on `/login`, scraping, enumeration of claim IDs, application-layer DDoS |
| **Fairness** | One tenant's nightly batch job must not starve every other tenant (the "noisy neighbour") |
| **Cost control** | Each call triggers a paid downstream (SMS, OCR, an LLM, a third-party KYC API) |
| **Protecting capacity** | The database handles 5,000 queries/s; the API must not let 20,000 through |
| **Commercial tiers** | Free plan 60 requests/min, paid plan 1,000 requests/min |
| **Protecting downstreams** | A partner hospital API allows you 10 calls/s; you must throttle yourself |

A rate limit is a **contract**: document it, return clear errors, and tell clients when to retry.

## 2. Where to Limit

```mermaid
graph LR
    Client["Client SDK"] --> CDN["CDN / WAF"]
    CDN --> GW["API gateway"]
    GW --> Svc["Service"]
    Svc --> DB[("Database")]
    Svc --> Ext["Paid third-party API"]
```

| Layer | What it limits | Pros | Cons |
| --- | --- | --- | --- |
| Client (SDK) | Its own outgoing calls | Cheapest; avoids wasted requests | Cannot be trusted; only for well-behaved clients |
| CDN / WAF edge | Per IP, coarse rules | Stops floods before they reach you (Azure Front Door WAF, Cloudflare, AWS WAF) | Coarse; no knowledge of users or tenants |
| API gateway | Per API key, user, tenant, route | One place, consistent, before services spend CPU (Azure API Management, Kong, Envoy) | Needs shared state across gateway instances |
| Service | Per business operation (claims submitted/day) | Knows business context and cost | Each service implements it; work already partly done |
| Outbound | Calls you make to a downstream | Protects partners, avoids their 429s | Requires queuing or waiting |

Defence in depth is normal: coarse IP limits at the edge, per-key quotas at the gateway, and business limits in the service.

## 3. Algorithms

### 3.1 Token bucket

A bucket holds up to `capacity` tokens and refills at `rate` tokens per second. Each request takes one token; if the bucket is empty, reject. **Allows bursts** up to the capacity, then a steady rate.

```mermaid
graph LR
    Refill["Refill: r tokens per second"] --> Bucket["Bucket: up to capacity tokens"]
    Req["Incoming request"] --> Check{"Token available?"}
    Bucket --> Check
    Check -->|Yes, take 1| Allow["Allow"]
    Check -->|No| Reject["429 Too Many Requests"]
```

```text
capacity = 10, rate = 2 tokens/s
t=0s   bucket 10 -> burst of 10 requests allowed -> bucket 0
t=0.5s refilled 0.5 x 2 = 1 token -> 1 request allowed
t=5s   (idle since 0.5s) refilled 4.5 x 2 = 9 tokens -> 9 available
Long-run average cannot exceed 2 requests/s; short bursts up to 10.
```

```csharp
public sealed class TokenBucket(double capacity, double refillPerSecond)
{
    private readonly object _gate = new();
    private double _tokens = capacity;
    private long _lastTimestamp = Stopwatch.GetTimestamp();   // monotonic clock

    public bool TryAcquire(int permits = 1)
    {
        lock (_gate)
        {
            var now = Stopwatch.GetTimestamp();
            var elapsedSeconds = (now - _lastTimestamp) / (double)Stopwatch.Frequency;
            _lastTimestamp = now;

            // Lazy refill: no timer needed, compute tokens from elapsed time.
            _tokens = Math.Min(capacity, _tokens + elapsedSeconds * refillPerSecond);

            if (_tokens < permits) return false;
            _tokens -= permits;
            return true;
        }
    }
}
```

Used by AWS API Gateway and many cloud APIs. Two parameters (burst size and sustained rate) map well to how humans describe limits.

### 3.2 Leaky bucket

Requests enter a FIFO queue of fixed size and **leave at a constant rate**, like water leaking from a hole. If the queue is full, reject. Output is perfectly smooth; bursts are queued (adding latency) rather than passed through.

```mermaid
graph LR
    In["Bursty requests"] --> Q["Queue, max size N"]
    Q -->|"constant rate r"| Proc["Processor"]
    In -->|queue full| Drop["Reject"]
```

```csharp
public sealed class LeakyBucket
{
    private readonly Channel<Func<Task>> _queue;

    public LeakyBucket(int queueSize, int perSecond, CancellationToken ct)
    {
        _queue = Channel.CreateBounded<Func<Task>>(new BoundedChannelOptions(queueSize)
        { FullMode = BoundedChannelFullMode.DropWrite });
        _ = DrainAsync(TimeSpan.FromSeconds(1.0 / perSecond), ct);
    }

    public bool TryEnqueue(Func<Task> work) => _queue.Writer.TryWrite(work);   // false = full, reject

    private async Task DrainAsync(TimeSpan interval, CancellationToken ct)
    {
        using var timer = new PeriodicTimer(interval);
        while (await timer.WaitForNextTickAsync(ct))
            if (_queue.Reader.TryRead(out var work))
                _ = work();                                 // one item leaves per tick
    }
}
```

Good for **outbound** throttling to a partner that allows exactly N calls per second, and for smoothing writes to a fragile system. A variant ("leaky bucket as a meter") is just a counter that drains over time and is equivalent to a token bucket.

### 3.3 Fixed window counter

Count requests in fixed windows (for example each calendar minute). Reset the counter when the window changes.

```text
limit = 100 per minute, key = user:42:2026-12-02T10:15
10:15:00-10:15:59  count 0..100 allowed, 101st rejected
10:16:00           new key, count starts at 0
```

```csharp
public sealed class FixedWindowLimiter(int limit, TimeSpan window)
{
    private readonly ConcurrentDictionary<(string Key, long Window), int> _counts = new();

    public bool TryAcquire(string key)
    {
        var windowId = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() / (long)window.TotalMilliseconds;
        var count = _counts.AddOrUpdate((key, windowId), 1, (_, c) => c + 1);
        return count <= limit;          // (old windows must be cleaned up periodically)
    }
}
```

**Boundary burst problem:** a client sends 100 requests at 10:15:59 and 100 more at 10:16:00. Both windows allow them, so 200 requests pass in about 2 seconds against a limit of 100 per minute. Simple and memory-cheap, but only approximately enforces the rate.

### 3.4 Sliding window log

Store the timestamp of every request. On each request, remove timestamps older than `now - window`, then allow if the remaining count is below the limit.

```text
limit = 3 per 60 s
log: [10:00:05, 10:00:20, 10:00:50]
request at 10:01:10 -> drop entries before 10:00:10 -> [10:00:20, 10:00:50] -> 2 < 3 -> allow, append
```

```csharp
public sealed class SlidingWindowLog(int limit, TimeSpan window)
{
    private readonly Queue<long> _timestamps = new();
    private readonly object _gate = new();

    public bool TryAcquire()
    {
        var now = Environment.TickCount64;                    // monotonic milliseconds
        lock (_gate)
        {
            while (_timestamps.Count > 0 && _timestamps.Peek() <= now - (long)window.TotalMilliseconds)
                _timestamps.Dequeue();

            if (_timestamps.Count >= limit) return false;
            _timestamps.Enqueue(now);
            return true;
        }
    }
}
```

Exact, with no boundary problem, but memory grows with the limit: one entry per request in the window. In Redis it is a sorted set (`ZADD`, `ZREMRANGEBYSCORE`, `ZCARD`).

### 3.5 Sliding window counter

A cheap approximation of the sliding log. Keep counters for the current and previous fixed windows, and weight the previous one by how much of it still overlaps the sliding window.

```text
estimate = previousCount x (1 - elapsedFractionOfCurrentWindow) + currentCount

limit = 100/min
previous window (10:14) count = 80
current window  (10:15) count = 30, now = 10:15:15 (15 s in, fraction = 0.25)
estimate = 80 x (1 - 0.25) + 30 = 60 + 30 = 90  -> 90 < 100 -> allow
```

```csharp
public sealed class SlidingWindowCounter(int limit, TimeSpan window)
{
    private readonly object _gate = new();
    private long _currentWindow;
    private int _currentCount, _previousCount;

    public bool TryAcquire()
    {
        var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var windowMs = (long)window.TotalMilliseconds;
        var windowId = nowMs / windowMs;

        lock (_gate)
        {
            if (windowId != _currentWindow)
            {
                // If we skipped more than one window, the previous count is 0.
                _previousCount = windowId == _currentWindow + 1 ? _currentCount : 0;
                _currentCount = 0;
                _currentWindow = windowId;
            }

            var fraction = (nowMs % windowMs) / (double)windowMs;
            var estimate = _previousCount * (1 - fraction) + _currentCount;
            if (estimate >= limit) return false;

            _currentCount++;
            return true;
        }
    }
}
```

It assumes requests in the previous window were evenly spread, so it can be slightly off, but it smooths the boundary burst with only two counters per key. Cloudflare has described using this approach at scale.

## 4. Algorithm Comparison

| Algorithm | Bursts | Memory per key | Accuracy | Typical use |
| --- | --- | --- | --- | --- |
| Token bucket | Allows bursts up to capacity | 2 numbers (tokens, last refill) | Exact for its model | Public APIs, gateways, cloud quotas |
| Leaky bucket (queue) | Absorbs bursts, outputs a smooth rate | Queue of up to N items | Exact output rate | Outbound calls to partners, smoothing writes |
| Fixed window | Up to 2x the limit at a boundary | 1 counter | Approximate | Simple quotas (daily limits), low-stakes limits |
| Sliding window log | No boundary burst | 1 timestamp per request (up to limit) | Exact | Low limits where precision matters (login attempts) |
| Sliding window counter | Smoothed boundary | 2 counters | Close approximation | High-volume APIs needing low memory |

```text
Memory example: 1,000,000 active users, limit 100 requests/min
Sliding log (Redis sorted set, roughly 64 bytes per entry, illustrative):
  100 entries x 64 B = 6,400 B per user
  6,400 B x 1,000,000 = 6.4 GB
Sliding counter (2 counters, roughly 100 B per user with key overhead, illustrative):
  100 B x 1,000,000 = 100 MB
```

## 5. Distributed Rate Limiting with Redis

With 10 API instances behind a load balancer, an in-memory limiter of 100/min per instance actually allows up to 1,000/min per user. Shared state is needed. Redis (Azure Cache for Redis, ElastiCache, self-hosted) is the usual choice: in-memory, single-threaded command execution, atomic increments and TTLs.

```mermaid
graph LR
    U["Client"] --> LB["Load balancer"]
    LB --> A1["API instance 1"]
    LB --> A2["API instance 2"]
    LB --> A3["API instance 3"]
    A1 --> R[("Redis: shared counters")]
    A2 --> R
    A3 --> R
```

### Fixed window with INCR + EXPIRE

```text
key = rl:{apiKey}:{windowId}
count = INCR key
if count == 1: EXPIRE key 60
if count > limit: reject
```

**Race condition:** if the process crashes between `INCR` and `EXPIRE`, the key never expires and the client is blocked forever. Fix it by making both steps atomic with a Lua script (or a `MULTI`/`EXEC` transaction that always sets the expiry):

```lua
-- KEYS[1] = counter key, ARGV[1] = window seconds
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1]))
end
return count
```

### Atomic token bucket in Lua

A read-modify-write done as separate `GET` and `SET` calls from the app is a classic race: two instances read 1 token, both allow, both write 0. Running the logic as a Lua script makes it atomic because Redis executes a script without interleaving other commands.

```lua
-- KEYS[1] = bucket key
-- ARGV[1] = capacity, ARGV[2] = refill tokens per second, ARGV[3] = tokens requested
local capacity  = tonumber(ARGV[1])
local rate      = tonumber(ARGV[2])
local requested = tonumber(ARGV[3])

-- Use the Redis server clock so app servers with skewed clocks agree.
local t   = redis.call('TIME')                       -- {seconds, microseconds}
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local data   = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(data[1]) or capacity
local ts     = tonumber(data[2]) or now

local elapsed = math.max(0, now - ts) / 1000
tokens = math.min(capacity, tokens + elapsed * rate)

local allowed = 0
if tokens >= requested then
  tokens = tokens - requested
  allowed = 1
end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now)
-- Expire idle buckets: after capacity/rate seconds the bucket is full anyway.
redis.call('PEXPIRE', KEYS[1], math.ceil(capacity / rate * 1000) + 1000)

return { allowed, tostring(tokens) }                  -- Lua numbers become integers, so stringify
```

```csharp
public sealed class RedisTokenBucket(IConnectionMultiplexer redis, string luaScript)
{
    public async Task<(bool Allowed, double Remaining)> TryAcquireAsync(
        string key, int capacity, double perSecond, int permits = 1)
    {
        var result = (RedisResult[])(await redis.GetDatabase().ScriptEvaluateAsync(
            luaScript, [(RedisKey)$"rl:tb:{key}"], [capacity, perSecond, permits]))!;

        return ((int)result[0] == 1, double.Parse((string)result[1]!, CultureInfo.InvariantCulture));
    }
}
```

(StackExchange.Redis caches the script SHA and uses `EVALSHA` after the first call.)

### Distributed concerns

| Concern | Approach |
| --- | --- |
| Latency (an extra Redis round trip per request) | Keep Redis close (same region/zone); pipeline; or use a local token cache that pre-fetches a slice of the quota |
| Redis down | Decide **fail open** (allow, protect availability) or **fail closed** (reject, protect the backend). Most public APIs fail open with a local in-memory fallback limit |
| Hot keys | One huge tenant hammers one key/shard; shard the counter (`key:{0..7}`) and sum, or keep a local pre-allocated budget |
| Redis Cluster | Keep all keys a script touches in one hash slot (hash tags like `rl:{tenant42}:...`) |
| Clock skew | Use Redis `TIME` inside the script or windows derived from one clock |
| Multi-region | Per-region limits (limit / regions) or asynchronous sync; global exact limits are expensive |

## 6. Rate Limit Headers and 429

When rejecting, return `429 Too Many Requests` and tell the client when to come back.

```http
HTTP/1.1 429 Too Many Requests
Content-Type: application/problem+json
Retry-After: 12
RateLimit-Limit: 100
RateLimit-Remaining: 0
RateLimit-Reset: 12

{ "type": "https://api.example.com/errors/rate-limited", "title": "Too many requests", "status": 429 }
```

- `Retry-After` (seconds or an HTTP date) is standard and widely honoured by clients and SDKs.
- `RateLimit-*` headers come from an IETF draft. Earlier drafts used separate `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; later drafts moved to combined `RateLimit` and `RateLimit-Policy` fields. Many APIs still send the older `X-RateLimit-*` names. Check the current draft and pick one consistently.
- Send the remaining/limit headers on **successful** responses too, so well-behaved clients can slow down before hitting the wall.
- Use `503 Service Unavailable` (also with `Retry-After`) when **you** are overloaded, and `429` when **the caller** exceeded their allowance. The distinction matters for client retry logic and for alerting.

## 7. Choosing the Limit Key

| Key | Good for | Weakness |
| --- | --- | --- |
| IP address | Anonymous endpoints, login, sign-up | NAT/corporate proxies share one IP; attackers rotate IPs; IPv6 gives each attacker many addresses (limit by /64 prefix) |
| User ID | Authenticated per-user fairness | Needs authentication first; attackers create many accounts |
| API key / client ID | Partner and developer APIs, billing tiers | Leaked keys; one key used by many end users |
| Tenant / organisation | Multi-tenant SaaS fairness and plans | One tenant's heavy user consumes the shared budget |
| Route / operation | Expensive endpoints (`POST /claims/bulk`, search, report export) | Must combine with a caller key |
| Global | Protecting a fixed-capacity dependency | Not fair between callers; that is load shedding territory |

Real systems combine them: for example `login: 5/min per IP and 10/hour per username`, `API: 1,000/min per API key, 50,000/day per tenant`, `bulk: 10/hour per tenant`. Limits can also be **cost-based** (a search costs 5 units, a GET costs 1) rather than request-based.

## 8. Throttling vs Load Shedding

| | Rate limiting / throttling | Load shedding |
| --- | --- | --- |
| Trigger | A **caller** exceeds **their** allowance | The **system** is overloaded, regardless of who is calling |
| Question asked | "Has this client used its quota?" | "Can I handle this request right now?" |
| Signal | Counters per key | CPU, queue length, concurrency, latency |
| Response | `429` + `Retry-After` | `503` + `Retry-After`, or a cheaper degraded response |
| Prioritisation | By plan/tier | By request importance (checkout before recommendations; health checks always) |

Throttling can also mean **slowing down** rather than rejecting: queueing (leaky bucket), adding delay, or reducing quality (smaller page sizes, lower image resolution). Both are covered further in "Resilience Patterns".

**Client side:** well-behaved clients respect `Retry-After`, retry with exponential backoff and jitter, and use their own token bucket for outbound calls so they never hit a partner's limit in the first place.

## 9. Rate Limiting in ASP.NET Core

ASP.NET Core (.NET 7+) ships rate limiting middleware in `Microsoft.AspNetCore.RateLimiting` with built-in `FixedWindowLimiter`, `SlidingWindowLimiter` (segment-based, similar to the sliding window counter), `TokenBucketLimiter` and `ConcurrencyLimiter`, plus `PartitionedRateLimiter` to limit per user, API key or IP.

```csharp
builder.Services.AddRateLimiter(o =>
{
    o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    o.AddPolicy("per-api-key", ctx =>
        RateLimitPartition.GetTokenBucketLimiter(
            ctx.Request.Headers["X-Api-Key"].ToString(),
            _ => new TokenBucketRateLimiterOptions
            {
                TokenLimit = 100, TokensPerPeriod = 50,
                ReplenishmentPeriod = TimeSpan.FromSeconds(10), QueueLimit = 0
            }));
});
app.UseRateLimiter();
app.MapPost("/claims", CreateClaim).RequireRateLimiting("per-api-key");
```

These limiters keep state **in process memory**, so with N instances the effective limit is N times higher. For a hard global limit, use the gateway (Azure API Management policies such as `rate-limit-by-key`) or a Redis-backed limiter like the Lua script above. The "Rate Limiting" page in the Web API section has the full middleware walkthrough, and "Design a Rate Limiter" covers the end-to-end system.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Rate limits protect against abuse, provide fairness between tenants, and control cost and capacity.
- Limit in layers: coarse IP limits at the edge, per-key quotas at the gateway, business limits in services.
- Token bucket allows controlled bursts; leaky bucket smooths output; fixed window is cheap but bursts at boundaries; sliding log is exact but memory-heavy; sliding counter is a cheap, close approximation.
- In-memory limiters multiply by instance count; use Redis or the gateway for shared limits.
- Read-modify-write in Redis must be atomic: use Lua scripts, not separate GET and SET.
- Return `429` with `Retry-After` for caller limits and `503` for overload.
- Decide fail-open vs fail-closed for when the limiter store is unavailable.
- Throttling is about the caller's allowance; load shedding is about the system's capacity.

**Cheat sheet**

```text
Token bucket   : capacity = burst, rate = sustained; lazy refill from elapsed time
Leaky bucket   : bounded queue drained at fixed rate; smooth output, adds latency
Fixed window   : INCR key:{window}; cheap; up to 2x limit at boundary
Sliding log    : sorted set of timestamps; exact; memory = limit per key
Sliding counter: prev x (1 - elapsed fraction) + current; 2 counters; approximate
Redis          : Lua for atomicity; TIME for clock; hash tags in Cluster; set TTLs
Response       : 429 + Retry-After (+ RateLimit headers); 503 when overloaded
Keys           : IP (anon), user, API key, tenant, route; combine them
Failure mode   : fail open + local fallback (availability) or fail closed (protection)
ASP.NET Core   : AddRateLimiter + PartitionedRateLimiter; per instance only
```

**Checklist**

- [ ] Explain three reasons to rate limit with examples
- [ ] Draw and explain token bucket and leaky bucket
- [ ] Show the fixed window boundary burst with numbers
- [ ] Compute a sliding window counter estimate
- [ ] Write the INCR + EXPIRE race and its fix
- [ ] Explain why a Redis token bucket needs a Lua script
- [ ] Choose limit keys for a login endpoint and a multi-tenant API
- [ ] Return correct 429 headers and explain 429 vs 503
- [ ] Explain fail-open vs fail-closed

**Interview questions (short answers)**

1. **Token bucket vs leaky bucket?** Token bucket allows bursts up to capacity then a sustained rate; leaky bucket queues requests and releases them at a constant rate, smoothing output.
2. **What is the fixed window boundary problem?** Requests at the end of one window and the start of the next both pass, allowing up to twice the limit in a short span.
3. **How does the sliding window counter work?** It weights the previous window's count by the fraction still overlapping the sliding window and adds the current count.
4. **Why not just use the sliding window log?** It stores one timestamp per request, so memory grows with the limit and number of users.
5. **How do you rate limit across many API instances?** Use shared state (Redis) with atomic operations, or enforce at a gateway in front of the instances.
6. **Why use Lua scripts in Redis for rate limiting?** Redis runs a script atomically, preventing races where two instances read and write the same counter concurrently.
7. **What happens if Redis goes down?** Choose fail-open with a local in-memory fallback for availability, or fail-closed when protecting a fragile resource is more important.
8. **What should a 429 response contain?** `Retry-After`, ideally rate limit headers (limit, remaining, reset), and a Problem Details body.
9. **What key would you limit login attempts by?** Both IP (or IPv6 prefix) and username, with low limits and possibly progressive delays or CAPTCHA.
10. **How do you handle a noisy tenant?** Per-tenant quotas, separate limits per expensive route, and possibly bulkheads (separate pools or queues) for large tenants.
11. **Throttling vs load shedding?** Throttling enforces a caller's allowance; load shedding drops work when the whole system is overloaded, prioritising important requests.
12. **Does ASP.NET Core's built-in rate limiter work across instances?** No; its state is per process, so use a gateway or a distributed store for global limits.
13. **How do you rate limit calls to a partner API?** An outbound token or leaky bucket shared across your instances, with queuing and retries that respect their `Retry-After`.
