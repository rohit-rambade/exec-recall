# System Design Interview Questions & Practice

A revision page for the whole System Design section: short concept questions across every topic, rapid-fire production scenarios with structured answers, more practice designs with the points to cover, common mistakes, a four-week plan and a final checklist.

## 1. Concept Questions

**Fundamentals and estimation**

1. **What is the first thing to do in a system design interview?** Clarify requirements and scope: users, core features, scale, and the non-functional priorities. See How to Approach a System Design Interview.
2. **Functional vs non-functional requirements?** Functional is what the system does (upload a file); non-functional is how well (latency, availability, durability, cost).
3. **How many seconds in a day, roughly?** 86,400; use ~100,000 for quick estimates and say so.
4. **1 M requests per day is how many per second?** About 11.6/s average; multiply by 2 to 5 for peak.
5. **What does 99.9% availability allow per month?** About 43 minutes of downtime (30 days x 24 h x 60 min x 0.001 = 43.2 min).
6. **Why estimate at all?** To decide architecture: whether data fits on one machine, whether you need sharding, caching or a CDN.

**Scalability, networking, performance**

7. **Vertical vs horizontal scaling?** Bigger machine vs more machines. Vertical is simple but capped and a single point of failure; horizontal needs statelessness and partitioning.
8. **What makes a service easy to scale horizontally?** Stateless app servers: session and state in a shared store or token.
9. **Latency vs throughput?** Latency is time per request; throughput is requests per unit time. Queues raise throughput but can raise latency.
10. **Why measure p99 rather than average?** Averages hide the slow tail that real users hit, especially with fan-out to many services.
11. **What is Little's Law?** Concurrency = throughput x latency; useful for sizing thread pools and connections.
12. **TCP vs UDP?** TCP is reliable and ordered with connection setup; UDP is connectionless and lossy but low overhead (video calls, DNS, QUIC).
13. **What does DNS give you in system design?** Name resolution plus coarse load distribution and geo-routing, limited by TTL caching.

**Distributed systems theory**

14. **What does CAP say?** During a network partition you choose consistency or availability; without partitions you can have both.
15. **What does PACELC add?** Else (no partition) you trade latency against consistency.
16. **Strong vs eventual consistency?** Strong: every read sees the latest write. Eventual: replicas converge if writes stop.
17. **What is read-your-writes consistency?** A user always sees their own updates, even if others see them later; often done by reading from the primary for that user briefly.
18. **What is a quorum?** With N replicas, writes to W and reads from R where R + W > N guarantee the read overlaps the latest write.

**Load balancing, caching, CDN**

19. **L4 vs L7 load balancer?** L4 routes by IP/port (fast, protocol agnostic); L7 understands HTTP (path routing, headers, TLS termination).
20. **Round robin vs least connections?** Round robin is simple; least connections suits uneven request durations.
21. **Cache-aside pattern?** App reads cache, on miss reads DB and fills cache; on write updates DB and invalidates the cache.
22. **Write-through vs write-behind?** Write-through writes cache and DB together (consistent, slower); write-behind writes the cache and flushes later (fast, risk of loss).
23. **What is a cache stampede and how do you prevent it?** Many misses rebuild the same key at once; use request coalescing/locks, early refresh, jittered TTLs.
24. **What does a CDN cache?** Static assets and cacheable responses at edges near users, cutting latency and origin load.
25. **How do you invalidate CDN content?** Versioned (fingerprinted) URLs for assets; purge APIs for the rest; short TTLs for semi-dynamic content.

**Databases, replication, sharding, indexing**

26. **When choose SQL over NoSQL?** Relationships, transactions, ad-hoc queries, strong consistency. NoSQL for massive scale with simple access patterns or flexible schemas.
27. **Leader-follower replication trade-off?** Scales reads and adds failover, but async replicas lag (stale reads) and failover can lose recent writes.
28. **Multi-leader replication risk?** Write conflicts that need resolution rules (last-writer-wins, merges, CRDTs).
29. **Sharding vs partitioning?** Partitioning splits data; sharding usually means partitions on different servers.
30. **How do you pick a shard key?** High cardinality, even distribution, and matching the main access pattern so most queries hit one shard.
31. **What is a hot shard?** One partition gets disproportionate traffic (a celebrity, a big tenant); fix with key salting, splitting or dedicated shards.
32. **Why consistent hashing?** Adding or removing a node moves only about 1/N of keys; virtual nodes smooth the distribution.
33. **B-tree vs LSM-tree?** B-trees are read-optimised with in-place updates (most SQL databases); LSM-trees are write-optimised with compaction (Cassandra, RocksDB).
34. **What does a covering index do?** Contains every column a query needs, so the table is not touched.

**Messaging, storage, search**

35. **Queue vs stream (log)?** A queue deletes messages after consumption (work distribution); a log keeps them for replay by many consumer groups.
36. **At-least-once vs exactly-once delivery?** At-least-once may duplicate; "exactly once" in practice means at-least-once plus idempotent consumers.
37. **What is a dead-letter queue?** Where messages go after repeated processing failures, for inspection and replay.
38. **How do you keep message order?** Order is guaranteed only within a partition/session; route related messages with the same key.
39. **Block vs file vs object storage?** Block: raw disks for databases; file: shared file systems; object: HTTP-addressed blobs at huge scale (S3, Azure Blob).
40. **Why presigned URLs?** Clients upload/download directly to object storage with time-limited permission; app servers stay out of the data path.
41. **What is an inverted index?** A map from terms to the documents containing them, the core of full-text search.

**Architecture and APIs**

42. **When is a monolith better than microservices?** Small team, unclear boundaries, early product; a modular monolith keeps options open.
43. **REST vs gRPC vs GraphQL?** REST for public resource APIs, gRPC for fast internal service calls, GraphQL for flexible client-driven reads.
44. **Offset vs cursor pagination?** Offset is simple but slow and unstable on large or changing data; cursor (keyset) is fast and stable.
45. **What is an idempotency key?** A client-generated id that lets the server recognise retries and return the original result.
46. **Token bucket vs sliding window rate limiting?** Token bucket allows bursts up to capacity at an average rate; sliding window gives smoother, more exact counts.

**Resilience, transactions, events**

47. **What does a circuit breaker do?** Stops calling a failing dependency for a while so it can recover and callers fail fast.
48. **Retries: what must go with them?** Timeouts, exponential backoff with jitter, a retry budget, and idempotent operations.
49. **What is the bulkhead pattern?** Isolate resources (thread pools, connections) per dependency so one failure cannot exhaust everything.
50. **What is a saga?** A sequence of local transactions with compensating actions instead of a distributed transaction.
51. **What problem does the outbox pattern solve?** The dual write: saving state and publishing an event atomically by writing both in one local transaction.
52. **CQRS in one sentence?** Separate write models from read models, often with different stores kept in sync by events.
53. **Event sourcing trade-off?** Full history and replay, but more complexity: projections, versioning of events, eventual consistency.

**Coordination, observability, security**

54. **Why do distributed locks need fencing tokens?** A paused lock holder may wake after its lease expired; a monotonically increasing token lets the resource reject stale writers.
55. **What is leader election used for?** Ensuring one node performs a task (scheduler, partition owner), via ZooKeeper, etcd, or a lease in a database/blob.
56. **Logs vs metrics vs traces?** Logs are events, metrics are aggregated numbers over time, traces follow a request across services.
57. **SLI, SLO, SLA?** Indicator (measured), objective (internal target), agreement (contract with penalties).
58. **What is an error budget?** 100% minus the SLO; when spent, slow releases and focus on reliability.
59. **Authentication vs authorisation?** Who you are vs what you can do.
60. **Where should TLS terminate?** At the edge or load balancer at least; re-encrypt internally for sensitive data (zero trust).
61. **How do you store secrets?** In a secrets manager (Azure Key Vault, AWS Secrets Manager, HashiCorp Vault) with managed identities, never in code or config files.

## 2. Rapid-Fire Scaling Scenarios

Answer each with the same structure: **confirm and measure, mitigate now, find the cause, fix properly, prevent recurrence.**

### 1. Your database CPU is at 90% at peak

- **Measure:** top queries by CPU (Query Store, `pg_stat_statements`), new query plans, connection count, read vs write split.
- **Mitigate now:** kill runaway queries, scale up temporarily, shed or rate-limit non-critical traffic (reports, exports).
- **Cause candidates:** a missing index or plan regression, a new feature's N+1 queries, cache misses sending reads to the DB, a batch job at peak.
- **Fix:** add indexes or rewrite queries, cache hot reads, move reads to replicas, move reports to a warehouse, schedule batch jobs off-peak.
- **Prevent:** query performance review in PRs, alerts on CPU and plan changes, capacity planning before seasonal peaks.

### 2. The cache hit ratio dropped from 95% to 40%

- **Measure:** which keys miss, eviction count, memory usage, recent deploys changing key format or TTL.
- **Likely causes:** cache node restarted or failed over (cold cache), key naming changed in a deploy, TTL set too short, memory full and evicting, a new access pattern (scans over many unique keys).
- **Mitigate:** protect the DB (rate limits, request coalescing), roll back the key change, scale cache memory.
- **Fix:** warm critical keys, versioned key prefixes on deliberate changes only, right-size TTLs with jitter, separate caches for different workloads.
- **Prevent:** alert on hit ratio and evictions; test cache behaviour in staging with realistic traffic.

### 3. p99 latency doubled right after a deploy

- **Immediate action:** roll back (or shift traffic back with blue-green/canary). Investigate after users are safe.
- **Compare:** traces before and after, the slowest spans, new downstream calls, changed timeouts or retry policies, GC/memory, connection pool usage.
- **Common causes:** extra synchronous call added to the hot path, N+1 queries, a lock or serialisation point, a smaller pool, logging at debug level, missing index for a new query.
- **Fix and prevent:** canary releases with automatic rollback on SLO burn, performance tests on the critical path, p99 dashboards per endpoint.

### 4. One shard is hot

- **Measure:** which keys on that shard get the traffic; is it one key (celebrity) or many keys with a skewed hash?
- **One hot key:** cache it (including a small in-process cache), replicate reads, salt the key (`key#0..key#15`) and aggregate on read, or move it to a dedicated node.
- **Skewed range:** split the shard, move to hash-based or consistent hashing with virtual nodes, rebalance.
- **Writes to one key (counters):** sharded counters, batching, or async aggregation via a stream.
- **Prevent:** choose high-cardinality shard keys, monitor per-shard load, plan for big tenants.

### 5. A downstream API is timing out

- **Protect yourself first:** short timeouts, circuit breaker open, bulkhead so threads are not exhausted, retries only with backoff and a budget (retries can turn a slowdown into an outage).
- **Degrade gracefully:** serve cached or default responses, queue the work for later, disable the feature with a flag.
- **Communicate:** check the provider's status page, contact them, inform users if needed.
- **Fix:** make the call asynchronous if it does not need to be in the request path, add a fallback provider, agree rate limits.

### 6. The message queue backlog keeps growing

- **Measure:** producer rate vs consumer rate, consumer errors and retries, processing time per message, poison messages.
- **Mitigate:** scale consumers (KEDA on queue depth), increase partitions if consumers are partition-bound, move poison messages to the DLQ.
- **Causes:** a slow dependency in the consumer, a burst from producers, a bug causing endless retries, consumers stuck on one hot partition.
- **Fix:** batch processing, idempotent consumers so parallelism is safe, backpressure on producers, separate queues per priority.

### 7. Traffic will be 10x next week for a sale

- **Estimate:** peak RPS per endpoint, DB queries per request, cache hit ratios, third-party limits.
- **Prepare:** load test at 10x, pre-scale (autoscaling reacts too slowly for a sudden spike), raise quotas, warm caches and CDN.
- **Shape load:** static pages from CDN, waiting room or token gate for checkout, queue writes, rate-limit per user, feature-flag non-essential features off.
- **Run:** war room, dashboards, rollback plan, code freeze.

### 8. Users in another continent complain about slowness

- **Measure:** RUM data by region; is it network RTT, TLS handshakes, or chatty APIs?
- **Fix in order:** CDN for static and cacheable content, edge TLS termination (Front Door, CloudFront), fewer round trips (batch API calls), regional read replicas, and finally a full regional deployment with data residency in mind.

### 9. The primary database failed

- **Immediate:** fail over to a replica (automatic with managed failover groups), verify the app reconnects (connection strings with listener/failover endpoints, retry logic).
- **Check data:** with async replication, the last few seconds of writes may be lost; reconcile from the outbox, logs or upstream systems.
- **After:** root cause, rebuild a new replica, run failover drills, confirm RPO/RTO targets were met.

### 10. Storage costs are growing 40% per quarter

- **Measure:** which buckets/tables grow, by data type and age, and access frequency.
- **Fix:** lifecycle policies to cool and archive tiers, delete or compress logs and old versions, deduplicate, downsample time-series, retention policies agreed with the business and compliance.
- **Prevent:** cost dashboards per team, tagging, budgets and alerts.

## 3. More Practice Designs

Use the same structure as the case studies: requirements, estimation, API, data model, high-level design, deep dives, scaling, trade-offs.

**1. Search autocomplete (typeahead).** Return the top 5 to 10 suggestions for a prefix within ~100 ms as the user types. Cover: a trie (or prefix table) with precomputed top-K per node, built offline from query logs with frequency and recency weighting; serving from memory, sharded by prefix; client-side debouncing and caching of recent prefixes; CDN/edge caching of popular short prefixes; filtering offensive terms; personalisation as a re-ranking layer; updating weekly or hourly via a rebuilt snapshot rather than live writes.

**2. Web crawler.** Crawl billions of pages politely and keep them fresh. Cover: URL frontier with priority and per-host queues for politeness (robots.txt, rate per domain); DNS caching; distributed fetchers; content dedup with fingerprints (SimHash) and URL normalisation; Bloom filter for seen URLs; storing raw pages in object storage; re-crawl scheduling based on change frequency; handling traps (infinite calendars) with depth limits; estimation of pages per second and storage.

**3. Distributed cache (Redis/Memcached-like).** Cover: consistent hashing with virtual nodes for key placement; replication for availability and its consistency trade-off; eviction policies (LRU, LFU, TTL); hot-key handling (local caches, key replication); client-side vs proxy routing; cache stampede protection; persistence options (snapshots, append-only file); membership and failure detection (gossip or a coordinator); what happens during rebalancing.

**4. Ticket booking (BookMyShow-style).** Users pick seats for a show and pay. Cover: seat map per show; temporary seat holds with a TTL (Redis `SET NX PX` or a conditional DB update) so two users cannot hold the same seat; payment with idempotency and a saga that releases holds on failure; strong consistency for the final booking (unique constraint on `show_id + seat_id`); a virtual waiting room for blockbuster releases; read-heavy listings served from cache/CDN; notifications and e-tickets after booking.

**5. Leaderboard.** Real-time global and friends rankings for a game with millions of players. Cover: Redis sorted sets (`ZADD`, `ZREVRANK`, `ZREVRANGE`) for top-N and a player's rank; sharding by game/region or score buckets when one set grows too large; approximate ranks for the long tail; periodic snapshots to durable storage; time-windowed boards (daily, weekly) as separate keys with expiry; anti-cheat validation of score submissions; friends' leaderboards computed on read from a small set.

**6. Distributed job scheduler.** Run millions of scheduled and recurring jobs (cron-like) reliably. Cover: job definitions in a database; a time-bucketed index of next run times; scheduler nodes that claim due jobs with leases or partitioned ownership (leader election per partition); pushing work to a queue for workers; at-least-once execution with idempotent jobs; retries with backoff and a DLQ; missed-run policies after downtime; time zones and DST; observability of job history.

**7. Metrics and monitoring system.** Ingest millions of metric points per second and support dashboards and alerts. Cover: agents push or the system pulls (Prometheus model); a write path through Kafka; a time-series store with compression (delta-of-delta, Gorilla-style) and downsampling/rollups; label cardinality limits; query engine for aggregations; alert evaluation as a separate service with deduplication and routing; retention tiers (raw for days, rollups for months); high availability of alerting itself.

**8. Online judge (LeetCode-style).** Users submit code that is compiled and run against test cases. Cover: submission API that enqueues jobs; sandboxed execution (containers or microVMs such as Firecracker, gVisor) with CPU, memory, time and network limits; worker pools per language with autoscaling on queue depth; test cases in object storage cached on workers; result polling or WebSocket push; contest-time spikes and fairness; plagiarism checks; storing submissions and leaderboards for contests.

## 4. Common Mistakes

| Mistake | Why it hurts | Do this instead |
| --- | --- | --- |
| Drawing boxes before clarifying requirements | You design the wrong system | Spend the first 5 minutes on scope, scale and priorities |
| Skipping estimation or getting units wrong | Wrong architecture (sharding something that fits on one box, or vice versa) | Show the working; watch bits vs bytes and per day vs per second |
| Over-engineering for small scale | Signals poor judgement | Say "this fits on one primary with replicas" when it does |
| Naming tools instead of explaining concepts | Sounds memorised | Explain the mechanism, then name Kafka, Redis, Cosmos DB as examples |
| Ignoring failure modes | Real systems fail constantly | For each component ask: what if it is slow, down or returns duplicates? |
| No idempotency on retried operations | Double charges, duplicate records | Idempotency keys, unique constraints, idempotent consumers |
| Single points of failure left unmentioned | Interviewer will find them | Call out and address LB, DB primary, cache, queue redundancy |
| Treating caches as the source of truth | Data loss or stale bugs | Cache-aside with clear invalidation; DB remains authoritative |
| Choosing NoSQL "because it scales" | Loses transactions and query flexibility without need | Justify the store by access patterns and consistency needs |
| Ignoring hot keys and skew | One shard melts under real traffic | Discuss celebrity users, flash sales, big tenants |
| Spending all the time on one component | Incomplete design | Keep to the timeline; go deep only where the interviewer steers |
| Not stating trade-offs | Every choice has a cost | Use "we gain X, we pay Y, acceptable because Z" |
| Forgetting security and observability | Production readiness gap | Mention auth, encryption, rate limits, metrics, tracing and alerts |
| Talking without checking in | Misses interviewer hints | Pause at each phase: "Does this match what you want me to focus on?" |

## 5. 4-Week Preparation Plan

**Week 1: Foundations**

| Day | Topics (pages in this section) | Practice |
| --- | --- | --- |
| 1 | Introduction to System Design, How to Approach a System Design Interview | Write your own 45-minute template |
| 2 | Back-of-the-Envelope Estimation, Functional vs Non-Functional Requirements | Estimate QPS and storage for 3 apps you use |
| 3 | Scalability: Vertical vs Horizontal, Networking Basics for System Design | Explain stateless services aloud |
| 4 | CAP Theorem & PACELC, Consistency Models | Classify 5 databases by CAP/PACELC choice |
| 5 | Latency, Throughput & Performance, Load Balancers | Draw an L4/L7 setup for a web app |
| 6 to 7 | Review + flashcards from section 1 above | Answer 30 concept questions without notes |

**Week 2: Building blocks**

| Day | Topics | Practice |
| --- | --- | --- |
| 1 | Caching, Content Delivery Networks (CDN) | Design caching for a product page |
| 2 | Databases: SQL vs NoSQL, Database Replication | Pick a store for 5 scenarios and justify |
| 3 | Database Sharding & Partitioning, Consistent Hashing | Choose shard keys for chat, orders, tweets |
| 4 | Indexing & Storage Engines, Search Systems | Explain B-tree vs LSM; design product search |
| 5 | Message Queues & Event Streaming, Blob & Object Storage | Design an upload + processing pipeline |
| 6 to 7 | Design a URL Shortener, Design a Rate Limiter (timed, 45 min each) | Record yourself; review against the pages |

**Week 3: Distributed patterns and medium case studies**

| Day | Topics | Practice |
| --- | --- | --- |
| 1 | Microservices vs Monolith, API Design for Scale | Draw service boundaries for an e-commerce app |
| 2 | Rate Limiting & Throttling, Resilience Patterns | Add timeouts, retries, breakers to a design |
| 3 | Distributed Transactions: Saga & Outbox, Event-Driven Architecture, CQRS & Event Sourcing | Write a saga with compensations |
| 4 | Distributed Coordination, Observability & Reliability, Security in System Design | Define SLOs for one of your designs |
| 5 | Design a Notification System, Design a Chat System | Timed mock |
| 6 to 7 | Design a News Feed, Design a File Storage Service | Timed mock with a friend as interviewer |

**Week 4: Large case studies and mocks**

| Day | Topics | Practice |
| --- | --- | --- |
| 1 | Design a Video Streaming Platform | Redo the estimation from scratch |
| 2 | Design a Ride-Sharing Service | Explain geohash vs H3 aloud in 2 minutes |
| 3 | Design an E-commerce Checkout & Payment System | Walk through every idempotency point |
| 4 | Design a Health Insurance Claims Platform | Present it as if to a hiring panel |
| 5 | Sections 2 and 3 of this page | Two practice designs, 30 minutes each |
| 6 | Full mock interviews (2) | Get feedback on structure and trade-offs |
| 7 | Final review: section 4 mistakes and section 6 checklist | Rest before the interview |

## 6. Checklist

- [ ] I open every design by clarifying functional and non-functional requirements and scope.
- [ ] I can do back-of-the-envelope estimates for QPS, storage and bandwidth with correct units.
- [ ] I can explain vertical vs horizontal scaling and why stateless services matter.
- [ ] I can explain CAP, PACELC and the main consistency models with examples.
- [ ] I can choose load balancing algorithms and explain L4 vs L7.
- [ ] I can design a caching layer with invalidation and stampede protection.
- [ ] I can explain when to use a CDN and how to invalidate it.
- [ ] I can choose between SQL and NoSQL based on access patterns.
- [ ] I can explain replication modes, failover and replication lag.
- [ ] I can choose a shard key and handle hot shards.
- [ ] I can explain consistent hashing with virtual nodes.
- [ ] I can compare B-tree and LSM-tree storage engines and design indexes.
- [ ] I can choose between a queue and a log, and design idempotent consumers.
- [ ] I can use presigned URLs and storage tiers for large files.
- [ ] I can design APIs with pagination, versioning and idempotency keys.
- [ ] I can implement rate limiting with token bucket or sliding window.
- [ ] I can apply timeouts, retries with backoff and jitter, circuit breakers and bulkheads.
- [ ] I can design a saga with compensations and use the outbox pattern.
- [ ] I can explain CQRS and event sourcing and when not to use them.
- [ ] I can explain leader election, distributed locks and fencing tokens.
- [ ] I can define SLIs, SLOs, error budgets and the three pillars of observability.
- [ ] I can cover authentication, authorisation, encryption and secrets in a design.
- [ ] I can present each of the ten case studies in 45 minutes with a diagram and trade-offs table.
- [ ] I can answer the ten rapid-fire scenarios with the measure, mitigate, fix, prevent structure.
- [ ] I have done at least four timed mock interviews and reviewed the recordings.
