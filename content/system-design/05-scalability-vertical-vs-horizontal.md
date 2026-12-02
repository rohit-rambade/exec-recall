# Scalability: Vertical vs Horizontal

Scalability is a system's ability to handle more load by adding resources, ideally without redesign. This page covers scaling up vs scaling out, stateless vs stateful services and how to move session state out, scaling the web tier behind a load balancer, auto-scaling policies on Azure and Kubernetes, scaling the data tier, Amdahl's law, common anti-patterns, and a walkthrough taking an ASP.NET Core app from 100 to 1 million users.

## 1. What Scalability Means

A system is scalable if, when load grows (users, requests, data, tenants), you can keep performance within targets by adding resources in roughly proportional amounts.

```text
Load grows 10x  ->  add ~10x resources  ->  latency stays within SLO     (scalable)
Load grows 10x  ->  add 10x resources   ->  latency still degrades       (bottleneck elsewhere)
```

**Dimensions of load**

| Dimension | Example | Typical pressure point |
| --- | --- | --- |
| Request rate | 50 → 5,000 req/s | App CPU, DB connections |
| Data volume | 100 GB → 50 TB | DB storage, index size, backups |
| Concurrent connections | 1K → 1M WebSockets | Memory per connection, file descriptors |
| Fan-out | 1 post → 10M followers | Write amplification, queues |
| Tenants | 10 → 10,000 hospitals | Isolation, noisy neighbours |

Scalability is not the same as performance. A fast system on one machine may not scale; a scalable system may be slower per request (extra network hops) but keep going as load grows.

## 2. Vertical vs Horizontal Scaling

```mermaid
graph TD
    subgraph V["Vertical: scale up"]
        S1["4 vCPU, 16 GB"] --> S2["16 vCPU, 64 GB"] --> S3["64 vCPU, 512 GB"]
    end
    subgraph H["Horizontal: scale out"]
        LB["Load balancer"] --> N1["Node 1"]
        LB --> N2["Node 2"]
        LB --> N3["Node 3"]
        LB --> N4["Node N"]
    end
```

| Aspect | Vertical (scale up) | Horizontal (scale out) |
| --- | --- | --- |
| How | Bigger machine: more CPU, RAM, faster disk | More machines sharing the load |
| Code changes | Usually none | App must be stateless or state must be partitioned |
| Limit | Largest available machine; price rises steeply near the top | Practically very high; limited by shared bottlenecks |
| Failure | Single point of failure unless paired with a standby | Losing one node loses 1/N capacity |
| Downtime to scale | Often a restart (some managed DBs scale online with a brief failover) | Add or remove nodes live |
| Cost curve | Non-linear at the high end | Roughly linear; commodity instances |
| Complexity | Low | Higher: load balancing, distributed state, consistency |
| Good for | Databases (especially early), legacy apps, quick relief | Stateless web/API tiers, workers, distributed databases |
| Azure examples | Change App Service plan tier, Azure SQL vCores, VM size | App Service instance count, AKS replicas, Cosmos DB partitions |

**Practical guidance**

- Scale **vertically first for the database**; it is simple and buys a lot of time. Modern machines are huge.
- Scale **horizontally for stateless tiers** from the start; it also gives redundancy.
- Most real systems mix both: a few large database nodes, many small app nodes.

## 3. Stateless vs Stateful Services

| | Stateless | Stateful |
| --- | --- | --- |
| Holds client data between requests | No | Yes (in memory or local disk) |
| Any instance can serve any request | Yes | No: requests must reach the instance holding the state |
| Scaling out | Add instances behind a LB | Requires partitioning, replication, rebalancing |
| Failure of an instance | Retry on another instance | State on that instance is lost or must fail over |
| Examples | REST APIs, web front ends, functions | Databases, caches, WebSocket servers, stream processors |

**The rule:** push state down into dedicated stateful systems (database, cache, object storage, queue) so the compute tier is stateless and disposable.

### 3.1 Where state hides in a web app

| Hidden state | Problem when scaled out | Fix |
| --- | --- | --- |
| In-process session (`ISession` with in-memory store) | User bounces between servers and loses session | Distributed session (Redis) or stateless tokens |
| In-memory cache (`IMemoryCache`) | Each instance has a different copy; invalidation misses others | Distributed cache, HybridCache with short L1 TTL, or accept per-instance staleness |
| Uploaded files on local disk | Other instances can't see them; lost on restart | Blob Storage / S3 |
| ASP.NET Core Data Protection keys on local disk | Cookies/antiforgery tokens issued by one instance can't be decrypted by another | Persist keys to Blob Storage/Redis and protect with Key Vault |
| Background jobs in `IHostedService` timers | Each instance runs the job: duplicates | Distributed lock, leader election, or a single scheduled worker/queue |
| SignalR connections | Messages sent on one instance don't reach clients on another | Azure SignalR Service or a Redis backplane |
| Static counters / singletons | Different values per instance | Store in Redis/DB |

### 3.2 Moving session state out: Redis or tokens

```mermaid
graph LR
    U["Browser"] --> LB["Load balancer"]
    LB --> A1["API 1"]
    LB --> A2["API 2"]
    A1 --> R[("Redis: sessions, cache")]
    A2 --> R
    A1 --> DB[("Database")]
    A2 --> DB
```

**Option A: server-side session in Redis**

```csharp
builder.Services.AddStackExchangeRedisCache(o =>
{
    o.Configuration = builder.Configuration.GetConnectionString("Redis");
    o.InstanceName = "claims:";
});
builder.Services.AddSession(o =>
{
    o.IdleTimeout = TimeSpan.FromMinutes(20);
    o.Cookie.HttpOnly = true;
    o.Cookie.SecurePolicy = CookieSecurePolicy.Always;
});

// Share Data Protection keys so every instance can read cookies issued by any other
builder.Services.AddDataProtection()
    .SetApplicationName("ClaimsPortal")
    .PersistKeysToAzureBlobStorage(new Uri(builder.Configuration["DataProtection:BlobUri"]!),
                                   new DefaultAzureCredential())
    .ProtectKeysWithAzureKeyVault(new Uri(builder.Configuration["DataProtection:KeyUri"]!),
                                  new DefaultAzureCredential());
```

**Option B: stateless JWT access tokens**

The client sends a signed token on every request; any instance validates the signature with the issuer's public key (Entra ID, an identity server) without a lookup.

| | Redis session | JWT |
| --- | --- | --- |
| Lookup per request | Yes (sub-millisecond, same region) | No (signature check only) |
| Revocation | Delete the key: immediate | Hard: wait for expiry, or keep a deny-list (which is state again) |
| Size on the wire | Small cookie (session ID) | Larger token (claims inside) |
| Data stored | Anything server-side | Only claims; avoid sensitive data (it is readable, just signed) |
| Typical use | Server-rendered web apps, shopping carts | APIs, SPAs, mobile, service-to-service |

Common pattern: short-lived JWT access tokens (5–60 minutes) plus refresh tokens, and a small server-side store only for things that truly need it.

**Sticky sessions** (LB pins a user to an instance) are a workaround, not a fix: uneven load, sessions lost when an instance dies, harder scale-in. Use only for legacy apps or connection-oriented protocols where the state is inherently local.

## 4. Scaling the Web/App Tier Behind a Load Balancer

```mermaid
graph LR
    U["Users"] --> FD["Front Door / CDN"]
    FD --> LB["Application Gateway / ALB"]
    LB --> A1["API pod 1"]
    LB --> A2["API pod 2"]
    LB --> A3["API pod 3"]
    HC["Health probes"] -.-> A1
    HC -.-> A2
    HC -.-> A3
```

**Requirements for an app tier that scales out cleanly**

- **Stateless** (section 3).
- **Health endpoints**: liveness (process alive) and readiness (can serve: DB reachable, warm-up done). ASP.NET Core: `MapHealthChecks("/health/ready")`.
- **Graceful shutdown**: stop accepting, drain in-flight requests (the host's shutdown timeout), then exit. Load balancers need connection draining configured.
- **Fast startup**: slow startup makes auto-scaling lag. ReadyToRun or Native AOT, lazy warm-up, small images help.
- **Externalised config and secrets**: App Configuration, Key Vault, environment variables.
- **Bounded downstream connections**: N instances x pool size must not exceed database connection limits. 50 pods x 100 connections = 5,000 connections, which can exceed what a database allows.
- **Idempotent operations** so the LB or client can retry safely on another instance.

Load balancing algorithms, L4 vs L7 and health checks are covered in "Load Balancers".

## 5. Auto-Scaling

Auto-scaling adds or removes instances based on signals, so you pay for what you use and survive spikes.

### 5.1 Scaling signals

| Signal | Good for | Watch out for |
| --- | --- | --- |
| CPU utilisation (e.g. target 60–70%) | CPU-bound APIs | IO-bound apps sit at low CPU while saturated |
| Memory | Memory-heavy workloads | Memory often doesn't drop after load (GC, caches), so scale-in fails |
| Requests per second per instance | Web APIs with predictable cost per request | Needs per-instance capacity measured by load tests |
| Response latency | User-facing SLO protection | Latency can rise because of a slow DB; adding app instances won't help and may make it worse |
| Queue length / message age | Background workers | Scale on backlog per instance, not raw length |
| Schedule | Known patterns (business hours, month-end) | Combine with reactive rules for surprises |
| Custom metrics | Active WebSocket connections, in-flight jobs | Requires metric pipeline |

### 5.2 Policy design

```text
Target tracking : keep average CPU ~60%  (most common, simplest)
Step scaling    : CPU > 70% for 5 min -> +2 ; CPU < 30% for 15 min -> -1
Scheduled       : 08:00-20:00 Mon-Fri min = 4 ; nights min = 2 ; month-end min = 8
Queue-based     : desired workers = ceil(backlog / target messages per worker)
Bounds          : min >= 2 (or 3 across zones) for availability ; max to cap cost and protect the DB
Cooldown        : scale out fast, scale in slowly to avoid flapping
```

### 5.3 Azure and Kubernetes options

| Platform | Mechanism | Notes |
| --- | --- | --- |
| Azure App Service | Autoscale rules (metric/schedule) or automatic scaling based on HTTP traffic | Scale up = change plan tier; scale out = instance count |
| Azure Functions | Consumption / Flex Consumption / Premium plans scale per event source | Watch cold starts and downstream limits |
| Azure Container Apps | Built-in KEDA scale rules (HTTP, queue, custom); can scale to zero | Simple for microservices and workers |
| AKS: Horizontal Pod Autoscaler (HPA) | Scales pod replicas on CPU/memory/custom metrics | Needs resource requests set on pods |
| AKS: KEDA | Event-driven scaling (Service Bus queue length, Event Hubs lag, Kafka, cron, Prometheus); scales to zero | Feeds metrics to HPA |
| AKS: Cluster Autoscaler / node auto-provisioning | Adds nodes when pods can't be scheduled | Node startup takes minutes; keep headroom |
| VM Scale Sets | Metric or schedule rules for VMs | Lower-level; image management |
| AWS equivalents | EC2 Auto Scaling, ECS Service Auto Scaling, Lambda, EKS + HPA/KEDA/Karpenter | |

```text
KEDA example (conceptual): claims-document-worker
  trigger      : Azure Service Bus queue "documents-to-process"
  messageCount : 50          -> one replica per 50 waiting messages
  minReplicas  : 0           -> scale to zero when idle
  maxReplicas  : 30          -> protect the OCR service and DB
```

**Auto-scaling lag:** detection (1–5 min of metric window) + provisioning (seconds for pods on existing nodes, minutes for new nodes/VMs) + warm-up. For sudden spikes, keep headroom or pre-scale on a schedule, and use queues to absorb the burst.

## 6. Scaling the Data Tier

The app tier is easy to scale; the database is usually the real bottleneck. Apply these in order of cost and complexity.

```mermaid
graph LR
    A["Tune: indexes, queries, pooling"] --> B["Scale up the DB"]
    B --> C["Cache hot reads"]
    C --> D["Read replicas"]
    D --> E["Async writes via queue"]
    E --> F["Functional partitioning: DB per service"]
    F --> G["Sharding"]
```

| Technique | Scales | Cost / complexity | Covered in |
| --- | --- | --- | --- |
| Query and index tuning | Reads and writes | Low; often the biggest win | "Indexing & Storage Engines"; "Indexes" in the SQL section |
| Connection pooling | Connection count | Low | |
| Vertical scaling | Everything, up to a limit | Low; cost rises steeply | |
| Caching (Redis, CDN) | Reads | Medium: invalidation, staleness | "Caching" |
| Read replicas | Reads | Medium: replication lag | "Database Replication" |
| Queue-based write levelling | Write bursts | Medium: async, eventual | "Message Queues & Event Streaming" |
| Functional partitioning | Writes and size, by domain | Medium-high: cross-domain queries | "Microservices vs Monolith" |
| CQRS read models | Read shape and scale | High | "Event-Driven Architecture, CQRS & Event Sourcing" |
| Sharding | Writes and size | High: routing, rebalancing, cross-shard queries | "Database Sharding & Partitioning", "Consistent Hashing" |
| Distributed SQL / NoSQL | Writes and size (built-in partitioning) | Medium: data modelling around partition keys | "Databases: SQL vs NoSQL" |

**Sharding preview:** split rows across databases by a shard key. A good key has high cardinality, spreads load evenly and keeps related data together (e.g. `policy_id` for claims, so one policy's claims live on one shard). A bad key (e.g. `created_date`) sends all new writes to one shard.

## 7. Amdahl's Law: Why Adding Machines Has Limits

If a fraction `p` of the work can be parallelised and `1 - p` is serial, the maximum speed-up with `n` workers is:

```text
Speedup(n) = 1 / ((1 - p) + p / n)

p = 0.90, n = 10    -> 1 / (0.10 + 0.09)   = 1 / 0.19   ~ 5.3x
p = 0.90, n = 100   -> 1 / (0.10 + 0.009)  = 1 / 0.109  ~ 9.2x
p = 0.90, n -> inf  -> 1 / 0.10            = 10x   (hard ceiling)
p = 0.99, n = 100   -> 1 / (0.01 + 0.0099) = 1 / 0.0199 ~ 50x
```

**Intuition for system design:** the serial part is any shared resource every request must pass through: a single database primary, a global lock, a single-partition queue, a sequence generator, a central coordinator. Adding app servers does nothing once that shared part is saturated. Worse, coordination overhead (locks, cross-node chatter) can make throughput fall as you add nodes (the Universal Scalability Law models this as contention plus coherency cost).

**Design response:** remove or partition the serial part: shard the database, use per-partition sequences or Snowflake-style IDs, avoid global locks, partition queues by key.

## 8. Scalability Anti-Patterns

| Anti-pattern | Why it hurts | Better |
| --- | --- | --- |
| State in app memory (sessions, files, job schedules) | Can't scale out or survive restarts | Externalise state |
| Sticky sessions as the scaling strategy | Uneven load; lost sessions on failure | Stateless design |
| Shared database as the integration point for many services | One DB becomes everyone's bottleneck and coupling point | Service-owned data, APIs/events |
| Chatty calls (N+1 queries, many small remote calls) | Latency and DB load multiply with traffic | Batch, join, cache, aggregate |
| Synchronous calls for slow work | Threads held; cascading timeouts | Queue + 202 Accepted |
| Unbounded queries (`SELECT *` without paging) | Memory and DB blowups as data grows | Pagination, limits, projections |
| Global locks / single sequence | Serial bottleneck (Amdahl) | Partitioned locks, distributed IDs |
| Hot partition key | One shard overloaded while others idle | High-cardinality key, salting, splitting hot keys |
| Auto-scaling without downstream limits | More app instances overwhelm the database | Max replicas, connection limits, rate limiting, queues |
| Scaling before measuring | Expensive guesses | Load test, profile, then scale the actual bottleneck |
| Premature microservices | Distributed complexity without the scale need | Modular monolith first |

## 9. Walkthrough: Scale an ASP.NET Core App from 100 to 1M Users

The app: a claims portal (ASP.NET Core API + SPA), SQL database, document uploads.

### Stage 0: 100 users (internal pilot)

```mermaid
graph LR
    U["Users"] --> APP["App Service: 1 instance, API + SPA"]
    APP --> DB[("Azure SQL: small tier")]
    APP --> FS["Local disk: uploads"]
```

- One App Service instance, Azure SQL (or PostgreSQL), uploads on local disk.
- Fine for a pilot. Problems: single instance is a SPOF; local files are lost on redeploy or scale.

### Stage 1: ~1,000 users

- Move uploads to **Blob Storage**; serve via SAS URLs.
- Run **2+ instances** across availability zones; App Service load balances them.
- Make the app stateless: Data Protection keys in Blob + Key Vault, JWT/cookie auth with Entra ID.
- Add health checks, Application Insights, automated deployments with slots.

### Stage 2: ~10,000 users

- Profile: add missing **indexes**, fix N+1 queries, use `AsNoTracking` for reads, paginate lists.
- Add **Azure Cache for Redis** for policy lookups and reference data (HybridCache in .NET 9+).
- Serve the SPA's static files from a **CDN** (Azure Front Door or Static Web Apps).
- Configure **autoscale**: CPU target ~60%, min 2, max 6, plus a business-hours schedule.
- Scale the database **up** one or two tiers.

### Stage 3: ~100,000 users

```mermaid
graph LR
    U["Users"] --> FD["Azure Front Door: CDN + WAF"]
    FD --> API["API: 4-10 instances"]
    API --> R[("Redis")]
    API -->|writes| SQL[("Azure SQL primary")]
    API -->|reads| RO[("Read replica")]
    API --> SB["Service Bus"]
    SB --> W["Workers: OCR, notifications"]
    W --> BLOB[("Blob Storage")]
    API --> BLOB
```

- Move slow work off the request path: document OCR, notifications, partner calls go through **Service Bus** to workers; the API returns `202 Accepted` and a status URL.
- **Read replicas** for status queries and reports (accept seconds of lag; read-your-writes for the submitting user by reading from the primary right after a write).
- Direct-to-blob uploads with short-lived SAS so large files never pass through API instances.
- Consider moving the API to **Container Apps or AKS** for finer-grained scaling; KEDA scales workers on queue length.
- Rate limiting per hospital/user (ASP.NET Core rate limiting middleware or at the gateway).

### Stage 4: ~1,000,000 users

- **Functional split** where team and scale justify it: claims, policy, documents, notifications as separate services with their own data (see "Microservices vs Monolith"). Keep the transactional core together if possible.
- **Partition data**: shard claims by `policy_id` (Azure SQL elastic pools with a shard map, Hyperscale for large single databases, or Cosmos DB with `policyId` as partition key for high-volume status/event data).
- **CQRS read models** for dashboards and search (AI Search / Elasticsearch fed by events).
- **Multi-region** for disaster recovery: active-passive with failover groups for SQL, geo-redundant storage, Front Door routing. Active-active only if latency or availability targets demand it.
- **Observability and SLOs**: distributed tracing (OpenTelemetry), SLO-based alerts, load tests before month-end.
- **Cost**: reserved capacity for the baseline, autoscale for peaks, blob lifecycle tiering.

```text
Rough capacity check at 1M users (claims portal, business-hours traffic):
  DAU 30% of 1M users = 300,000; 20 requests per active user per day = 6M requests/day
  Business hours (10 h = 36,000 s): 6,000,000 x 0.8 / 36,000 ~ 133 req/s
  Month-end peak x3                                         ~ 400 req/s
  At ~500 req/s per API instance and 60% target -> 400 / 300 ~ 1.3 -> 2 instances minimum,
  run 3+ across zones. The API tier is not the challenge; data, documents, workflows and
  integrations are.
```

**The lesson:** at each stage, measure, find the bottleneck, apply the cheapest fix that removes it. Most apps never need stage 4; many reach it far later than their architects expected.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Vertical scaling is simple but bounded and leaves a SPOF; horizontal scaling needs statelessness or partitioned state.
- Make the app tier stateless: sessions, caches, files, keys, schedules move to shared services.
- Auto-scale on the right signal: CPU for CPU-bound APIs, queue backlog for workers, schedules for known peaks.
- Cap auto-scaling to protect the database and downstream services.
- The data tier is usually the bottleneck: tune, scale up, cache, replicate, queue, partition, shard, in that order.
- Amdahl's law: the serial part (shared lock, single primary) caps total speed-up.
- Measure before scaling; scale the actual bottleneck.

**Cheat sheet**

```text
Scale up   = bigger box ; simple ; ceiling ; SPOF
Scale out  = more boxes ; needs stateless ; linear-ish ; redundancy
Stateless checklist: sessions -> Redis/JWT ; files -> Blob ; DataProtection keys -> Blob+KeyVault
                     IMemoryCache -> Redis/HybridCache ; jobs -> queue/lock ; SignalR -> backplane
Autoscale: target CPU ~60% ; min 2-3 across zones ; max protects DB ; out fast, in slow
Workers:   KEDA / queue length -> replicas = backlog / per-worker target
Data tier: tune -> scale up -> cache -> replicas -> queue writes -> split by domain -> shard
Amdahl:    speedup = 1 / ((1-p) + p/n) ; p=0.9 caps at 10x
Connections: instances x pool size <= DB connection limit
```

**Checklist**

- [ ] Compare vertical and horizontal scaling in a table from memory
- [ ] List every place state can hide in an ASP.NET Core app and how to move it out
- [ ] Explain Redis sessions vs JWT and when each fits
- [ ] Configure an auto-scale policy with min, max, signal and cooldowns
- [ ] Explain HPA vs KEDA vs Cluster Autoscaler
- [ ] Order data-tier scaling techniques by cost and complexity
- [ ] Compute an Amdahl speed-up and explain the serial bottleneck
- [ ] Name five scalability anti-patterns and their fixes
- [ ] Walk through the 100 to 1M users evolution aloud

**Interview questions (short answers)**

1. **Vertical vs horizontal scaling?** Vertical adds resources to one machine; horizontal adds machines. Vertical is simpler but bounded and a SPOF; horizontal needs stateless or partitioned design.
2. **Why must the web tier be stateless?** So any instance can serve any request, instances can be added or removed freely, and failures lose nothing.
3. **How do you handle sessions with multiple servers?** Store them in a distributed store like Redis, or use signed tokens (JWT) so no server-side session is needed.
4. **Downside of JWT?** Revocation is hard before expiry; tokens are larger and readable; keep them short-lived.
5. **Why are sticky sessions discouraged?** Uneven load, sessions lost when an instance fails, harder scale-in.
6. **What signal should you auto-scale a queue worker on?** Queue backlog per worker or message age, not CPU.
7. **What is KEDA?** Kubernetes Event-Driven Autoscaling: scales workloads based on event sources such as queue length, including to zero.
8. **Why put a max on auto-scaling?** To cap cost and avoid overwhelming the database or downstream services with connections and load.
9. **What usually becomes the bottleneck first?** The database, typically on reads, then on writes and size.
10. **How do you scale reads?** Indexes, caching, CDN, read replicas, CQRS read models.
11. **How do you scale writes?** Scale up, batch and queue writes, partition by domain, shard by a good key, or use a database with built-in partitioning.
12. **What does Amdahl's law tell you?** The serial fraction limits maximum speed-up; with 10% serial work you can never exceed 10x.
13. **What is a hot partition?** A shard receiving disproportionate traffic due to a poor key; fix with a better key, salting or splitting hot keys.
14. **Why might adding app instances make things worse?** More instances mean more DB connections and contention; if the DB is the bottleneck, latency rises.
15. **What is the first thing to do before scaling?** Measure: load test and profile to find the actual bottleneck.
