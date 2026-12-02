# Design a Rate Limiter

This case study designs a distributed rate-limiting service that protects APIs by limiting requests per user, IP or API key under many rules, with very low added latency. The algorithms themselves (token bucket, leaky bucket, fixed window, sliding log, sliding window counter) are explained on the Rate Limiting & Throttling page; here the focus is on building the system around them.

## 1. Requirements

**Functional**
- Limit requests by **client identity**: user id, API key, IP address, tenant, or a combination.
- Support **multiple rules** per request, e.g. "100 req/min per user" AND "10 req/s per IP on /login" AND "10,000 req/min per tenant".
- Rules vary by endpoint, HTTP method and plan (free vs paid).
- Reject with `429 Too Many Requests` and informative headers; optionally queue or degrade instead of reject.
- Rules can change at runtime without redeploying (hot reload).
- Shadow mode: evaluate a new rule and log would-be rejections without enforcing.

**Non-functional**
- **Low latency**: adds under ~1–2 ms p99 to a request.
- **Distributed**: limits are global across all gateway instances, not per instance.
- **Highly available**: the limiter failing must not take the API down.
- **Accurate enough**: small overshoot (a few percent) is acceptable; bypassing is not.
- Scales to hundreds of thousands of requests per second.

**Clarifying questions**
- Client-side, server-side, or gateway? (gateway/middleware, server-side)
- Hard limits (billing, abuse) or soft limits (fairness)? Different accuracy needs.
- Per region or truly global limits?
- What happens when the limiter store is down: fail open or closed?
- Should rejected requests be counted? (usually yes for abuse rules, no for quota rules)

## 2. Capacity Estimation

```text
Traffic
  peak API traffic                 = 500,000 req/s across all gateways
  rules evaluated per request      = 2 on average (user + endpoint/IP)
  limiter checks                   = 500,000 x 2 = 1,000,000 checks/s
  if both rules go in one Lua call -> 500,000 Redis round trips/s

Keys and memory
  active identities per window     = 50M users + 10M IPs + 100K API keys ~ 60M
  rules per identity               = 2
  keys = 60M x 2                   = 120M keys
  sliding window counter: 2 small counters per key, ~100 B with Redis overhead
  memory = 120M x 100 B            = 12 GB  (x2 for replicas = 24 GB)

Redis throughput
  a single Redis shard handles roughly 100K+ simple ops/s (check for your tier and script cost)
  500,000 / 100,000 = 5 shards minimum -> provision ~10 for headroom and hot keys

Latency budget
  same-AZ Redis round trip  ~0.2-1 ms
  Lua script execution      ~tens of microseconds
  total added               ~1 ms p99 target
```

Takeaway: memory is modest; the challenge is **throughput, atomicity and latency** on the shared counter store.

## 3. API Design

The limiter is mostly an internal component, but it has two interfaces: the **check** call used by gateways and an **admin API** for rules.

```http
POST /internal/ratelimit/check
Content-Type: application/json

{
  "descriptors": [
    { "rule": "user-per-minute", "key": "user:42" },
    { "rule": "login-per-ip",    "key": "ip:203.0.113.7" }
  ],
  "cost": 1
}

200 OK
{ "allowed": false, "limit": 10, "remaining": 0, "resetSeconds": 37, "violatedRule": "login-per-ip" }
```

Response seen by the API client when rejected:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 37
RateLimit-Limit: 10
RateLimit-Remaining: 0
RateLimit-Reset: 37
Content-Type: application/problem+json

{ "type": "https://api.example.com/errors/rate-limited", "title": "Too many requests", "status": 429 }
```

`RateLimit-*` headers follow an IETF draft (field names and format have changed between drafts; many APIs still use `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`). `Retry-After` is standard.

Admin API:

```http
PUT /admin/ratelimit/rules/login-per-ip
{ "match": { "path": "/login", "method": "POST" }, "key": "ip", "algorithm": "sliding_window", "limit": 10, "windowSeconds": 60, "mode": "enforce" }
```

## 4. Data Model

**Rules (configuration, small, read-mostly)**

```json
{
  "id": "user-per-minute",
  "version": 17,
  "match": { "pathPrefix": "/api/", "plan": "free" },
  "key": ["tenantId", "userId"],
  "algorithm": "token_bucket",
  "capacity": 100,
  "refillPerSecond": 1.67,
  "mode": "enforce",
  "failMode": "open"
}
```

Stored in a config store (SQL table, Cosmos DB, Git repo + pipeline, Azure App Configuration, etcd/Consul).

**Counters (hot, ephemeral) in Redis**

| Algorithm | Redis key | Value | TTL |
| --- | --- | --- | --- |
| Fixed window | `rl:{rule}:{key}:{windowStart}` | integer count | window length |
| Sliding window counter | `rl:{rule}:{key}:{windowStart}` (current + previous) | two integers | 2 x window |
| Token bucket | `rl:{rule}:{key}` | hash `{tokens, ts}` | time to refill fully |
| Sliding log | `rl:{rule}:{key}` | sorted set of timestamps | window length (memory heavy) |

Keys always have a TTL so idle identities disappear automatically. Use a hash tag like `rl:{user:42}:...` if one script must touch several keys on the same Redis Cluster slot.

## 5. High-Level Design

```mermaid
graph LR
    C["Clients"] --> Edge["Edge / WAF"]
    Edge --> GW["API gateway instances"]
    GW --> RLM["Rate limit middleware"]
    RLM --> L1["Local rule cache + local counters"]
    RLM --> Redis[("Redis cluster: counters")]
    RLM -->|"allowed"| Svc["Backend services"]
    Rules[("Rules store")] --> Push["Config watcher"]
    Push --> RLM
    RLM --> Metrics["Metrics and logs"]
```

**Where it sits:** in the **API gateway or as middleware** in front of services (Azure API Management `rate-limit-by-key` policy, Envoy with a global rate limit service, NGINX, Kong, YARP or ASP.NET Core rate limiting middleware with a distributed store). Edge/WAF rules handle coarse IP floods earlier; the gateway handles identity-aware rules because it knows the authenticated user, API key and tenant.

**Request flow:**
1. Gateway authenticates the request and extracts identity attributes.
2. Middleware matches the request against cached rules and builds descriptors (rule + key).
3. One round trip to Redis runs a Lua script that checks and updates all relevant counters atomically.
4. Allowed: forward to the backend, add `RateLimit-*` headers. Denied: return 429 with `Retry-After`.
5. Emit metrics (allowed, denied, by rule) and sample logs of rejections.

Deployment option: **embedded library** (lowest latency, each gateway talks to Redis) or **sidecar / central service** (Envoy's rate limit service pattern; language-neutral, one more hop). Embedded is the default for a .NET gateway.

## 6. Deep Dives

### 6.1 Algorithm choice for the system

The Rate Limiting & Throttling page covers how each algorithm works. Choosing for a distributed system:

| Need | Pick | Why |
| --- | --- | --- |
| Allow short bursts, smooth average | Token bucket | Burst capacity + refill rate; 2 values per key |
| Smooth, accurate per-window limits with low memory | Sliding window counter | Two counters, weighted; small error at window edges |
| Exact limits for low-volume sensitive endpoints (login, OTP) | Sliding log | Exact, but memory grows with limit size |
| Simple quotas (per day/month billing) | Fixed window | Cheap; boundary burst acceptable for quotas |
| Constant outflow to a fragile downstream | Leaky bucket / queue | Shapes traffic instead of rejecting |

Default: **token bucket for API rate limits, fixed window for quotas, sliding log only for tiny-limit security endpoints.**

### 6.2 Atomic counters in Redis with Lua

A naive `GET` then `SET` from two gateways is a race: both read 99, both write 100, the limit is exceeded. Redis runs a Lua script atomically (no other command runs in between), so read-modify-write is safe, and one script handles one round trip.

```lua
-- KEYS[1] = bucket key, ARGV: capacity, refill_per_sec, now_ms, cost
local cap    = tonumber(ARGV[1])
local rate   = tonumber(ARGV[2])
local now    = tonumber(ARGV[3])
local cost   = tonumber(ARGV[4])

local b      = redis.call('HMGET', KEYS[1], 'tokens', 'ts')
local tokens = tonumber(b[1]) or cap
local ts     = tonumber(b[2]) or now

tokens = math.min(cap, tokens + (now - ts) / 1000 * rate)
local allowed = tokens >= cost
if allowed then tokens = tokens - cost end

redis.call('HSET', KEYS[1], 'tokens', tokens, 'ts', now)
redis.call('PEXPIRE', KEYS[1], math.ceil(cap / rate * 1000))
local retry_ms = allowed and 0 or math.ceil((cost - tokens) / rate * 1000)
return { allowed and 1 or 0, math.floor(tokens), retry_ms }
```

```csharp
public sealed class RedisTokenBucket(IConnectionMultiplexer redis, LuaScript script)
{
    public async Task<RateLimitResult> CheckAsync(string key, int capacity, double refillPerSec, int cost = 1)
    {
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); // or redis TIME inside the script to avoid clock skew
        var r = (RedisResult[])(await redis.GetDatabase().ScriptEvaluateAsync(
            script, new { key = (RedisKey)key, capacity, refillPerSec, now, cost }))!;
        return new RateLimitResult(Allowed: (int)r[0] == 1, Remaining: (int)r[1],
                                   RetryAfter: TimeSpan.FromMilliseconds((long)r[2]));
    }
}
```

Notes:
- Load the script once (`SCRIPT LOAD`, then `EVALSHA`); client libraries do this for you.
- Time: using the gateway clock risks skew across instances; calling `TIME` inside the script uses the Redis clock (allowed in modern Redis with effect replication).
- For multiple rules in one call, pass several keys; in Redis Cluster they must share a slot (hash tags) or you make one call per shard in parallel.

### 6.3 Rules storage and hot reload

- Rules live in a durable store with versioning and an audit trail (who changed which limit).
- Gateways keep rules **in memory** (never fetch rules per request). Refresh by:
  - **Push**: config watcher publishes changes (Redis pub/sub, Service Bus topic, etcd watch, Azure App Configuration refresh with sentinel key).
  - **Poll**: every 10–30 s fetch the version number; reload if changed.
- Validate rules before publishing (schema, sane limits) and roll out gradually: **shadow mode** first, then enforce for a percentage of traffic.
- Keep the last good rule set if the config store is unavailable.
- Per-customer overrides (enterprise plan gets 10x) are stored as rules keyed by tenant or API key, cached in memory with a short TTL.

### 6.4 Multi-region considerations

| Approach | How | Trade-off |
| --- | --- | --- |
| **Per-region limits** | Each region has its own Redis; global limit split by region (e.g. 60/40 by traffic share) | Fast and simple; a user hopping regions can get slightly more |
| **Global store** | All regions talk to one Redis (or a geo-replicated store) | Accurate, but cross-region latency (tens of ms) on every request |
| **Local counting + async sync** | Count locally, periodically exchange deltas between regions | Low latency, eventually accurate; overshoot bounded by sync interval |

Most systems use **per-region enforcement** with users pinned to a home region by geo routing (Front Door, Route 53), and global quotas (monthly billing) reconciled asynchronously. Active-active geo-replicated Redis (Redis Enterprise active-active, CRDT counters) is an option when accuracy matters; check product capabilities.

### 6.5 Failure modes: fail open vs fail closed

When Redis is slow or down, the limiter must decide:

| Mode | Behaviour | Use for |
| --- | --- | --- |
| **Fail open** | Allow requests (maybe with a local in-memory fallback limit) | General API fairness limits; availability matters more |
| **Fail closed** | Reject requests | Security-critical limits: login, OTP, password reset, expensive or paid operations |

Good practice:
- Tight timeout on the Redis call (a few ms) and a circuit breaker; never let the limiter add seconds.
- **Local fallback**: each gateway enforces `limit / instanceCount` in memory when Redis is unavailable, which is approximate but still protective.
- Per-rule `failMode` in config.
- Alert immediately when the fallback activates.

## 7. Scaling & Bottlenecks

- **Redis throughput**: shard by key (Redis Cluster / Azure Cache for Redis clustering). Keys spread by hash slot. Use pipelining and connection multiplexing (StackExchange.Redis multiplexes by default).
- **Hot keys**: one huge tenant or one IP behind a big NAT hits one shard. Mitigate with **local pre-aggregation**: each gateway takes a small batch of tokens (e.g. 50) from Redis and spends them locally, returning to Redis only when used up. Accuracy drops slightly; Redis load drops a lot.
- **Latency**: keep Redis in the same zone/region as gateways; one round trip per request; avoid cross-shard multi-key scripts.
- **Memory**: TTL on every key; sliding window counter or token bucket instead of logs for high limits.
- **Gateway scale**: stateless; add instances freely because state is in Redis.
- **Defence in depth**: edge DDoS/WAF absorbs floods before they reach the limiter, so Redis is not the thing being attacked.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Notes |
| --- | --- | --- | --- |
| Placement | Gateway middleware | Each service | Gateway: one place, consistent; services: domain-aware limits (e.g. per claim submission) |
| Counter store | Central Redis | Local in-memory | Redis is global and accurate; local is fastest but per-instance |
| Integration | Embedded library | Central rate limit service | Library: lowest latency; service: polyglot, central control |
| Accuracy | Exact (sliding log, global store) | Approximate (window counter, batching) | Approximate is fine for most limits |
| Failure | Fail open | Fail closed | Per rule; security limits fail closed |
| Multi-region | Per-region limits | Global store | Per-region unless strict global accuracy is required |
| Over limit | Reject 429 | Queue / degrade | Queue for background work, reject for interactive APIs |

**Managed options:** Azure API Management policies (`rate-limit-by-key`, `quota-by-key`; check how counters are shared across gateway units and regions in current docs), AWS API Gateway usage plans, Cloudflare rate limiting, Envoy global rate limit service, ASP.NET Core `Microsoft.AspNetCore.RateLimiting` (in-memory per instance out of the box).

## 9. How to Present This in an Interview

```text
0-5 min    Requirements: keys (user/IP/API key), multiple rules, distributed, <2 ms, fail behaviour
5-10 min   Estimation: 500K req/s, 1M checks/s, 120M keys ~ 12 GB, ~10 Redis shards
10-15 min  API: internal check call, 429 response + headers, rules admin API
15-22 min  Diagram: gateway middleware, local rule cache, Redis cluster, config watcher, metrics
22-35 min  Deep dives: algorithm choice (link to concept), Lua atomicity, hot reload, fail open/closed
35-42 min  Scaling: sharding, hot keys with local token batches, multi-region strategy
42-45 min  Trade-offs table and monitoring
```

Do not spend 20 minutes re-deriving token bucket; state the choice and move to atomicity, distribution and failure handling, which is where the interviewer is looking.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- Put the limiter at the gateway after authentication so it can key by user, API key and tenant; leave raw floods to the edge.
- Shared state lives in Redis; atomic check-and-update via a Lua script in one round trip.
- Rules are cached in memory and hot-reloaded by push or version polling; shadow mode before enforce.
- Every counter key has a TTL.
- Decide fail open vs closed per rule; protect latency with timeouts and a circuit breaker.
- Multi-region: per-region enforcement is the pragmatic default.
- Monitor allowed/denied per rule, Redis latency, fallback activations and top limited clients.

**Monitoring**
- Metrics: checks/s, rejections/s by rule and client, Redis p99 latency and errors, fallback mode active, rule version per gateway.
- Dashboards for top throttled API keys (often a customer needing a higher plan, or an attack).
- Alerts on sudden rejection spikes (bad rule deploy) and on Redis errors.

**Cheat sheet**
```text
Place       edge (IP floods) -> gateway middleware (identity rules) -> service (domain rules)
Store       Redis cluster, key rl:{rule}:{identity}[:window], TTL always
Atomicity   Lua script: read + refill + decrement + expire, one round trip
Algorithms  token bucket (API), fixed window (quota), sliding log (login/OTP)
Rules       config store -> in-memory cache, push or poll, versioned, shadow mode
Headers     429 + Retry-After + RateLimit-Limit/Remaining/Reset (or X-RateLimit-*)
Failure     timeout few ms + breaker; fail open (fairness) / closed (security); local fallback
Hot keys    local token batches, per-instance pre-aggregation
Regions     per-region limits by default; global quotas reconciled async
```

**Checklist**
- [ ] List keys and multiple-rule requirements
- [ ] Estimate checks/s, key count, memory and Redis shards
- [ ] Explain where the limiter sits and why after authentication
- [ ] Write or describe the Lua script and why it is needed
- [ ] Describe hot reload and shadow mode
- [ ] Choose fail open vs closed per rule
- [ ] Handle hot keys and multi-region
- [ ] Specify 429 response headers and monitoring

**Interview questions (short answers)**

1. **Why not keep counters in each gateway's memory?** Each instance sees only part of the traffic, so the effective limit becomes limit x instances and changes with scaling.
2. **Why Lua and not MULTI/EXEC?** A transaction cannot branch on values read inside it; Lua reads, decides and writes atomically in one round trip.
3. **How do you avoid a Redis hop adding latency?** Same-zone Redis, one script per request, pipelining, and local token batches for hot keys.
4. **What happens if Redis goes down?** Short timeout and circuit breaker, then fail open with a local approximate limit for normal rules, fail closed for security rules, and alert.
5. **How do you apply multiple rules?** Match all rules for the request, evaluate them in one script (same slot) or parallel calls, deny if any rule is violated, and decide whether to consume tokens when another rule denies.
6. **How are rule changes applied without restart?** Rules are versioned in a config store; gateways get pushes or poll the version and atomically swap their in-memory rule set.
7. **How do you rate limit by IP fairly behind NATs?** Prefer authenticated identities; use IP limits only for unauthenticated endpoints with generous thresholds and trust `X-Forwarded-For` only from your own proxies.
8. **How do you handle global limits across regions?** Split the limit per region by traffic share, pin users to a home region, or sync deltas asynchronously; use a global store only if accuracy is worth the latency.
9. **What headers do clients get?** 429 with Retry-After and RateLimit (or X-RateLimit) limit, remaining and reset values, also on successful responses so clients can pace themselves.
10. **How do you test a new rule safely?** Shadow mode logs would-be rejections; then enforce on a small percentage of traffic before full rollout.
11. **How does this relate to API Management?** APIM offers rate-limit and quota policies keyed by subscription, IP or custom expressions; a custom design is needed for complex multi-rule, cross-region or domain-specific limits.
12. **Should rejected requests consume quota?** For abuse protection yes (so attackers cannot retry freely); for billing quotas usually no.
