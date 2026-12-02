# Design a URL Shortener

A URL shortener (like bit.ly or TinyURL) turns a long URL into a short code and redirects anyone who opens the short link. It is the classic warm-up case study: simple API, very read-heavy traffic, and interesting choices around ID generation, caching, redirects and analytics.

## 1. Requirements

**Functional**
- Create a short URL for a long URL: `https://sho.rt/aZ3kP9q`.
- Redirect a short URL to the original URL.
- Optional **custom alias** (`sho.rt/claims-2025`).
- Optional **expiry** (date or never).
- **Click analytics** per link (count, time series, referrer, country, device).
- Users can list and delete their links (authenticated); anonymous creation may be allowed with tighter limits.

**Non-functional**
- 100M new URLs per month, read:write = 100:1.
- Redirect latency low (p99 under ~50 ms server-side); highly available (redirects are the product).
- Short codes must be unique and should not be easily guessable in sequence (enumeration risk).
- Durable: a created link must keep working for years.
- Analytics can be eventually consistent (seconds to minutes).

**Clarifying questions to ask**
- How long are links kept? (assume 5 years)
- Is a link editable after creation? (assume no; destination is immutable, which makes caching easy)
- Do we need the same long URL to return the same short code? (usually no; per-user dedup at most)
- Do we need real-time analytics or is a few minutes of delay fine?
- Any abuse concerns (phishing, malware)? (yes, always)

## 2. Capacity Estimation

```text
Writes
  100M new URLs / month
  seconds per month = 30 x 86,400 = 2,592,000
  write QPS = 100,000,000 / 2,592,000 ~ 38.6 /s   -> ~40 /s average
  peak (x3)                                        -> ~120 /s

Reads (100:1)
  10B redirects / month
  read QPS = 10,000,000,000 / 2,592,000 ~ 3,858 /s -> ~4,000 /s average
  peak (x3)                                        -> ~12,000 /s

Storage (5 years)
  URLs = 100M x 12 x 5 = 6B records
  record ~ 500 bytes (long URL ~200 B avg, code, owner, timestamps, metadata, index overhead)
  6B x 500 B = 3,000,000,000,000 B = 3 TB  (x3 replication -> 9 TB raw)

Short code length (Base62: a-z, A-Z, 0-9)
  62^6 = 56,800,235,584  (~56.8B)  > 6B needed  -> 6 chars is enough
  62^7 = 3,521,614,606,208 (~3.5T)               -> 7 chars gives lots of headroom
  choose 7 chars (room for growth, sparse space makes guessing harder)

Cache
  redirects per day = 10B / 30 ~ 333M
  cache the hottest 20% of daily requested links: 0.2 x 333M ~ 67M entries
  67M x 500 B ~ 33 GB   -> fits in a small Redis cluster (a few nodes)

Bandwidth
  reads: 4,000 /s x ~500 B ~ 2 MB/s (tiny); redirect responses have no body to speak of
  analytics events: 4,000 /s x ~200 B ~ 0.8 MB/s -> ~69 GB/day raw click events
```

Takeaway: the data is small (a few TB), writes are trivial; the design is about **fast, highly available reads** and **unique IDs**.

## 3. API Design

```http
POST /api/v1/urls
Authorization: Bearer <token>
Content-Type: application/json

{
  "longUrl": "https://claims.example.com/status?claimId=1007&src=sms",
  "customAlias": "claim-1007",
  "expiresAt": "2027-01-01T00:00:00Z"
}

201 Created
Location: /api/v1/urls/claim-1007
{
  "code": "claim-1007",
  "shortUrl": "https://sho.rt/claim-1007",
  "longUrl": "https://claims.example.com/status?claimId=1007&src=sms",
  "expiresAt": "2027-01-01T00:00:00Z"
}
```

```http
GET /aZ3kP9q

302 Found
Location: https://claims.example.com/status?claimId=1007&src=sms
Cache-Control: private, max-age=0
```

```http
GET /api/v1/urls/aZ3kP9q/stats?from=2026-11-01&to=2026-11-30&granularity=day
DELETE /api/v1/urls/aZ3kP9q
```

Errors: `409 Conflict` when a custom alias is taken, `400` for invalid or blocked URLs, `404` unknown code, `410 Gone` for expired or deleted links, `429` when rate limited.

## 4. Data Model

The core access pattern is a **point lookup by short code**. Nothing else is on the hot path.

```sql
CREATE TABLE urls (
    code         VARCHAR(16)   NOT NULL PRIMARY KEY,  -- 7-char Base62 or custom alias
    long_url     VARCHAR(2048) NOT NULL,
    owner_id     BIGINT        NULL,
    created_at   TIMESTAMP     NOT NULL,
    expires_at   TIMESTAMP     NULL,
    is_custom    BOOLEAN       NOT NULL DEFAULT FALSE,
    status       SMALLINT      NOT NULL DEFAULT 0     -- 0 active, 1 deleted, 2 blocked
);

CREATE INDEX ix_urls_owner ON urls (owner_id, created_at DESC);  -- "my links" page
```

Analytics is a separate store (append-only events, aggregated):

```sql
-- aggregated counts, written by the analytics pipeline
CREATE TABLE url_clicks_daily (
    code     VARCHAR(16) NOT NULL,
    day      DATE        NOT NULL,
    country  CHAR(2)     NOT NULL,
    clicks   BIGINT      NOT NULL,
    PRIMARY KEY (code, day, country)
);
```

**Key-value vs SQL**

| Option | Fit |
| --- | --- |
| Key-value / wide-column (DynamoDB, Cosmos DB, Cassandra) | Perfect for `get(code)`; partitions naturally by code; scales horizontally with little effort |
| SQL (Azure SQL, PostgreSQL) | Works fine at 3 TB with sharding or a large instance; gives unique constraints, the owner index and familiar tooling |

Either is defensible. A common answer: **key-value store for the `code -> url` mapping** (partition key = code), plus SQL or the same store for user-facing listings. For Azure, Cosmos DB with `/code` as partition key gives single-digit ms point reads.

## 5. High-Level Design

```mermaid
graph LR
    C["Clients"] --> CDN["CDN / Front Door"]
    CDN --> LB["Load balancer"]
    LB --> RS["Redirect service"]
    LB --> WS["Write API service"]
    RS --> Cache[("Redis cache")]
    RS --> DB[("URL store (KV)")]
    WS --> IDG["ID generator"]
    WS --> DB
    WS --> Safe["URL safety check"]
    RS --> Q["Click event queue"]
    Q --> AP["Analytics consumers"]
    AP --> ADB[("Analytics store")]
```

**Write path:** client calls `POST /urls` → auth and rate limit at the gateway → validate the URL and run safety checks → get a unique ID (or reserve the custom alias) → store `code -> longUrl` → return the short URL.

**Read path:** client opens `sho.rt/aZ3kP9q` → edge (CDN may serve a cached redirect for 301s) → redirect service checks Redis → on miss reads the KV store and populates the cache → returns 301/302 → asynchronously publishes a click event to a queue.

Read and write services are separate deployments because they scale very differently (100:1).

## 6. Deep Dives

### 6.1 Generating short codes

| Approach | How | Pros | Cons |
| --- | --- | --- | --- |
| **Hash + truncate** | `base62(md5(longUrl))[0..7]` | Same URL gives same code; stateless | Collisions; must check DB and retry with salt; leaks nothing about volume |
| **Random Base62** | 7 random chars | Simple; unguessable | Collision check on insert (conditional write); rare retries |
| **Counter + Base62** | Global sequence number → Base62 | No collisions, short codes | Single counter is a bottleneck; sequential codes are guessable |
| **Ticket server / range allocation** | Each app server leases a block (e.g. 1,000,000 ids) from a central counter | No per-write coordination; no collisions | Gaps when servers die (fine); still sequential within block unless shuffled |
| **Snowflake-style IDs** | 64-bit time + machine + sequence → Base62 (~11 chars) | Decentralised, ordered, no collisions | Longer codes; needs unique worker ids and sane clocks |

**Collision handling for hash/random:** insert with a conditional write (`INSERT ... ` failing on duplicate primary key, or `IfNotExists` / `attribute_not_exists` in KV stores). On conflict, regenerate (random) or append a salt and rehash (hash). With 7 chars (3.5T space) and 6B records, the space is under 0.2% full, so retries are rare.

**Making counters non-guessable:** apply a reversible permutation (for example, multiply by a large odd number modulo 62^7, or a small block cipher such as a Feistel network over the id) before Base62 encoding.

```csharp
public static class Base62
{
    private const string Alphabet = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";

    public static string Encode(long value, int minLength = 7)
    {
        var chars = new Stack<char>();
        while (value > 0) { chars.Push(Alphabet[(int)(value % 62)]); value /= 62; }
        while (chars.Count < minLength) chars.Push('0');
        return new string(chars.ToArray());
    }
}

// Range allocation: each instance leases a block from a central counter (SQL sequence, Redis INCRBY)
public sealed class RangeIdAllocator(ICounterStore store, int blockSize = 1_000_000)
{
    private long _next, _end;
    private readonly object _lock = new();

    public long NextId()
    {
        lock (_lock)
        {
            if (_next >= _end)
            {
                _end = store.IncrementBy("url-id", blockSize);   // atomic, returns new upper bound
                _next = _end - blockSize;
            }
            return _next++;
        }
    }
}
```

A Snowflake id is `41 bits timestamp ms | 10 bits worker id | 12 bits sequence`, giving 4,096 ids per ms per worker. Base62 of a 63-bit number is up to 11 chars, so it is longer than needed here; range allocation gives 7-char codes.

**Recommended answer:** range-allocated counter (ticket server backed by a DB sequence or Redis `INCRBY`, replicated) + permutation + Base62 for 7-char codes, and a conditional insert as a safety net.

### 6.2 Custom aliases and expiry

- Custom aliases share the `code` keyspace. Reserve with a conditional insert; `409` on conflict.
- Validate: allowed characters, length 4–30, block reserved words (`api`, `admin`, `login`) and offensive terms.
- Generated codes can never clash with aliases if aliases must contain a character the generator never emits (for example a hyphen) or have a different length; otherwise rely on the conditional insert.
- **Expiry**: store `expires_at`; the redirect service checks it and returns `410`. A background job (or the store's TTL feature, like Cosmos DB TTL or DynamoDB TTL) removes expired rows. Set cache TTL to `min(default TTL, expires_at - now)`.
- Do not recycle expired codes quickly; old links in emails would point somewhere new.

### 6.3 301 vs 302 and analytics

| Status | Meaning | Effect |
| --- | --- | --- |
| **301 Moved Permanently** | Browsers and CDNs may cache it indefinitely | Fewer hits on our servers; we lose analytics for repeat clicks; cannot change or disable the link for users who cached it |
| **302 Found / 307 Temporary Redirect** | Not cached by default | Every click reaches us: accurate analytics, can disable abusive links instantly |

Products that sell analytics use **302** (with `Cache-Control: private, max-age=0`, or short max-age). If analytics are not needed and load is the concern, 301 with CDN caching is cheapest. A middle ground: 302 with a short CDN cache (seconds to minutes) for very hot links, accepting approximate counts from CDN logs.

### 6.4 Caching hot URLs

- Traffic is highly skewed: a few links get most clicks (a viral post, an SMS blast).
- **Cache-aside in Redis** (Azure Cache for Redis): key `u:{code}` → long URL; TTL hours to days; LRU eviction. Mappings are immutable, so invalidation is only needed on delete/block (delete the key, and purge the CDN if used).
- **Negative caching**: cache "not found" for a short time so scanners guessing codes do not hammer the DB.
- **In-process L1 cache** in each redirect instance for the hottest few thousand codes (seconds of TTL) absorbs spikes without a network hop.
- Expected hit ratio is high (80%+), so the DB sees a few hundred to a few thousand reads per second at peak.

### 6.5 Analytics pipeline

```mermaid
graph LR
    RS["Redirect service"] -->|"click event"| EH["Event Hubs / Kafka"]
    EH --> SP["Stream processor"]
    SP --> AGG[("Aggregates: clicks per code per day")]
    EH --> Lake[("Data lake: raw events")]
    AGG --> StatsAPI["Stats API"]
```

- The redirect must not wait for analytics. Publish the event asynchronously (fire-and-forget with a local buffer, or batch sends). Losing a tiny fraction of click events is usually acceptable; the redirect is not.
- Event: `code, timestamp, ip (hashed or truncated), user agent, referrer, country (from IP lookup)`.
- Stream processor (Azure Stream Analytics, Flink, Spark, or a simple consumer) aggregates per minute/day and writes counters to a store optimised for time-series queries (Cosmos DB, Cassandra, ClickHouse, Azure Data Explorer).
- Raw events land in a data lake for ad-hoc analysis. Treat IPs as personal data (truncate or hash, retention limits).

### 6.6 Abuse prevention

- Shorteners are attractive to phishing and malware campaigns. Check destination URLs against threat feeds (Google Safe Browsing, Microsoft Defender threat intelligence, internal block lists) at creation and periodically afterwards.
- Rate limit creation per user, API key and IP; stricter for anonymous users; CAPTCHA on the anonymous web form.
- Allow reporting; a `blocked` status makes the redirect show a warning page instead.
- Avoid open-redirect issues on your own domains; never redirect to `javascript:` or `data:` URLs; allow only `http`/`https`.
- Non-sequential codes prevent easy enumeration of everyone's links.

## 7. Scaling & Bottlenecks

- **Redirect service** is stateless; scale horizontally behind the load balancer (AKS, Container Apps, App Service). Deploy in multiple regions with Azure Front Door or Route 53 latency routing; reads are served locally.
- **Data store sharding by short code**: hash of the code as partition key spreads load evenly; a lookup always hits one partition. Range sharding by code is a bad idea if codes are sequential (hot last shard).
- **Multi-region**: the mapping is immutable, so asynchronous replication to read regions is safe; a link created in one region may take a second to appear elsewhere. Mitigate by routing the creator's first redirect to the home region, or writing through to the local cache.
- **ID generation**: range allocation removes the counter from the hot path; one counter call per million ids. Give each region its own id range prefix to avoid cross-region coordination.
- **Hot keys**: L1 in-process cache + Redis replicas for viral links; CDN caching if using short-lived cached redirects.
- **Analytics**: partition the event stream by code; scale consumers with partitions.

## 8. Trade-offs & Alternatives

| Decision | Option A | Option B | Choose |
| --- | --- | --- | --- |
| Code generation | Hash (dedup, collisions) | Counter ranges (no collisions, needs permutation) | Counter ranges + permutation; hash if dedup matters |
| Redirect code | 301 (cheap, cached) | 302 (analytics, control) | 302 if analytics or abuse blocking matter |
| Storage | Key-value (scale, simple) | SQL (constraints, tooling) | KV for mapping; either is fine at 3 TB |
| Analytics write | Synchronous DB increment | Async queue + aggregation | Async; never slow the redirect |
| Duplicate long URLs | Same code for same URL | New code each time | New code per request (per-user dedup optional) |
| Code length | 6 chars (56.8B) | 7 chars (3.5T) | 7 for headroom and sparsity |

## 9. How to Present This in an Interview

```text
0-5 min    Requirements: create, redirect, alias, expiry, analytics; 100M/month, 100:1; latency, availability
5-10 min   Estimation: ~40 writes/s, ~4K reads/s (12K peak), 6B URLs, 3 TB, 7-char Base62
10-15 min  API: POST /urls, GET /{code} -> 302, stats endpoint; data model keyed by code
15-25 min  High-level diagram: edge, redirect service, write service, Redis, KV store, ID generator, queue
25-38 min  Deep dives: ID generation and collisions, 301 vs 302, caching hot keys, analytics pipeline
38-43 min  Scaling: sharding by code, multi-region reads, abuse prevention
43-45 min  Trade-offs summary and what you would build first
```

Lead with the numbers: once you show the system is tiny in storage but heavy in reads, the caching and ID choices follow naturally.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**
- The hot path is one key lookup; cache it and keep the redirect service stateless.
- 7 Base62 characters give about 3.5 trillion codes, far more than 6B needed over 5 years.
- Counter ranges avoid collisions and coordination; permute ids so codes are not guessable.
- 302 keeps analytics and control; 301 offloads traffic but loses both.
- Analytics are asynchronous through a queue and aggregated; redirects never block on them.
- Shard by short code hash; replicate immutable mappings to read regions.
- Abuse checks (safe browsing, rate limits, blocking) are part of the design, not an afterthought.

**Cheat sheet**
```text
QPS        writes ~40/s (peak ~120), reads ~4K/s (peak ~12K)
Storage    6B x 500 B = 3 TB (5 years), cache ~33 GB for hot 20%
Code       Base62, 7 chars, 62^7 ~ 3.5T
IDs        range allocation (INCRBY 1M) + permutation + Base62; conditional insert as guard
Redirect   302 + Cache-Control private for analytics; 301 for pure offload
Cache      Redis cache-aside, L1 in-process, negative cache, TTL <= expiry
Store      KV (Cosmos DB / DynamoDB / Cassandra) partitioned by code
Analytics  redirect -> Event Hubs/Kafka -> stream agg -> stats store + lake
Errors     409 alias taken, 410 expired, 404 unknown, 429 rate limited
```

**Checklist**
- [ ] Derive QPS, storage and code length from 100M/month and 100:1
- [ ] Compare hashing, random, counter, ticket server and Snowflake for code generation
- [ ] Explain how collisions are detected and resolved
- [ ] Justify 301 vs 302
- [ ] Design the cache, including negative caching and hot keys
- [ ] Choose a database and partition key
- [ ] Draw the analytics pipeline
- [ ] List abuse-prevention measures

**Interview questions (short answers)**

1. **Why not use an auto-increment id directly?** It is a single write bottleneck across shards and exposes volume and sequential codes; use range allocation and permute the id.
2. **What if two users shorten the same URL?** Usually give each a new code (different owners, analytics, expiry); optionally dedup per user with a `(owner, hash(longUrl))` index.
3. **How do you detect hash collisions?** Conditional insert on the code primary key; on conflict add a salt and rehash.
4. **How would you support 10x traffic?** More redirect instances, larger Redis cluster with replicas, more DB partitions, CDN caching of short-lived redirects for hot links.
5. **How do you handle a viral link?** L1 in-process cache, Redis replicas, optional short CDN caching; the DB is barely touched.
6. **How do you delete or block a link instantly?** Mark it in the store, delete the cache key, purge the CDN; this only works fully with 302 redirects.
7. **How do you make analytics accurate under high load?** Durable event stream with batching, idempotent aggregation keyed by event id, and accepting small loss if the redirect must stay fast.
8. **Why a separate read and write service?** Different scaling (100:1), different dependencies (ID generator, safety checks), and isolation so a write-side problem does not break redirects.
9. **How does multi-region work?** Mappings are immutable, so replicate asynchronously and serve reads locally; give each region its own id range.
10. **How do you prevent enumeration of private links?** Non-sequential codes, large sparse code space, rate limiting and negative caching on 404s, and optional password-protected links.
11. **How do you implement expiry?** Store `expires_at`, check on redirect and return 410, set cache TTL no longer than remaining life, and purge with DB TTL or a cleanup job.
12. **SQL or NoSQL?** The access pattern is a point lookup so a KV store fits perfectly, but SQL with sharding is fine at this size; justify with the access pattern, not fashion.
