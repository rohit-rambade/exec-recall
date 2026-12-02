# Latency, Throughput & Performance

How to talk about and reason about speed in a distributed system: latency vs throughput vs bandwidth, percentiles and why averages lie, tail latency in fan-out, Little's Law, queueing intuition, finding bottlenecks, load testing, performance budgets, and the main levers (caching, batching, async, compression).

## 1. Latency vs Throughput vs Bandwidth

| Term | Definition | Unit | Analogy (a motorway) |
| --- | --- | --- | --- |
| **Latency** | Time for one operation from start to finish | ms, µs | How long one car takes to drive from A to B |
| **Throughput** | Operations completed per unit time | requests/s, messages/s, MB/s | Cars arriving at B per minute |
| **Bandwidth** | Maximum data rate a link can carry | Mbps, Gbps | Number of lanes times speed limit |

- Latency and throughput are related but **not inverses**. A pipeline can have high throughput and high latency (a batch job), or low latency and low throughput (a single-threaded cache).
- **Bandwidth is capacity**, throughput is what you actually achieve. A 1 Gbps link carries at most 125 MB/s; real throughput is lower because of protocol overhead, congestion and latency (TCP window limits).
- **Response time** as the user sees it = network latency + queueing time + service time. Most surprises come from queueing.

```text
Bandwidth-delay product: how much data is "in flight" on a link
  1 Gbps link, 80 ms round trip
  1,000,000,000 bits/s x 0.08 s = 80,000,000 bits = 10 MB
  -> a single TCP connection needs ~10 MB of window to fill this link
```

**Latency numbers to remember** (orders of magnitude; see Back-of-the-Envelope Estimation):

```text
L1 cache reference                     ~1 ns
Main memory reference                  ~100 ns
Read 1 MB sequentially from memory     ~10-50 us
SSD random read                        ~100 us
Round trip within a data centre        ~0.5 ms
Redis GET over the network             ~0.5-1 ms
Simple indexed SQL query               ~1-5 ms
Read 1 MB sequentially from SSD        ~1 ms
HDD seek                               ~10 ms
Round trip same continent              ~20-50 ms
Round trip Europe <-> US               ~80-150 ms
Round trip India <-> US                ~200-250 ms
```

## 2. Percentiles and Why Averages Lie

A latency **percentile** pX is the value below which X% of requests fall. p50 is the median; p99 means 1 in 100 requests is slower.

```text
100 requests: 95 take 50 ms, 5 take 2,000 ms (a GC pause, a lock, a cold cache)

Average = (95 x 50 + 5 x 2,000) / 100
        = (4,750 + 10,000) / 100
        = 147.5 ms        <- describes no actual request

p50 = 50 ms     (typical user)
p95 = 50 ms     (95th value in sorted order is still 50 ms)
p99 = 2,000 ms  (1 in 100 users waits 2 seconds)
```

Why averages mislead:

- Latency distributions are **skewed with long tails**; the mean is dragged by outliers yet hides how bad they are.
- The average can improve while the tail gets worse (e.g., more cache hits for easy requests).
- **Heavy users hit the tail most.** A user loading a page with 50 requests will very likely meet at least one p99 request.

| Percentile | What it tells you | Typical use |
| --- | --- | --- |
| p50 | Typical experience | Dashboards, regressions |
| p95 | Most users' worst normal experience | Common SLO target |
| p99 | Tail; where queueing and GC show up | SLOs for important APIs |
| p999 | Extreme tail; 1 in 1,000 | Large fan-out systems, high-volume APIs |
| max | Single worst; noisy | Debugging only |

**Measurement rules:** never average percentiles across servers (a p99 of p99s is meaningless); aggregate histograms instead (Prometheus histograms, HdrHistogram, Application Insights / Azure Monitor percentiles). Measure at the client or the load balancer as well as the server, because server-side timers miss queueing before the request reached your code. See Observability & Reliability.

## 3. Tail Latency Amplification in Fan-Out

When one user request fans out to many backend calls in parallel and waits for **all** of them, the slowest call decides the response time. Rare slowness at each backend becomes common slowness for the user.

```text
Each backend call exceeds its p99 with probability 0.01.
A request fans out to n calls and waits for all of them.

P(at least one call is slow) = 1 - P(all fast) = 1 - 0.99^n

n = 1    -> 1 - 0.99           = 1.0%
n = 10   -> 1 - 0.99^10  = 1 - 0.904 = 9.6%
n = 100  -> 1 - 0.99^100 = 1 - 0.366 = 63.4%

With 100-way fan-out, about 63% of user requests see at least one backend p99.
Even with p999 backends: 1 - 0.999^100 = 1 - 0.905 = 9.5%.
```

```mermaid
graph LR
    U["User request"] --> A["Aggregator"]
    A --> S1["Shard 1"]
    A --> S2["Shard 2"]
    A --> S3["..."]
    A --> S100["Shard 100"]
    S1 --> A
    S2 --> A
    S100 --> A
    A --> U
```

**Mitigations**

- **Reduce fan-out**: better partitioning so a query touches fewer shards; precompute and denormalise.
- **Hedged requests**: if a call has not returned by its p95, send a duplicate to another replica and take the first answer. Costs a few percent extra load, cuts the tail sharply.
- **Tied requests / cancellation**: send to two replicas, cancel the loser when one starts.
- **Partial results with a deadline**: return what arrived within 200 ms (search results, feeds) and mark it incomplete.
- **Timeouts and budgets**: propagate a deadline so downstream calls stop work when the caller has given up (see Resilience Patterns).
- **Fix the tail at the source**: GC tuning, connection pool sizing, avoiding lock contention, warming caches.

## 4. Little's Law

For any stable system (arrivals equal departures over time):

```text
L = λ × W

L = average number of items in the system (concurrency / in-flight requests / queue length)
λ = average arrival rate (throughput)
W = average time an item spends in the system (latency)
```

It holds for any queue: an API, a thread pool, a connection pool, a message queue, a checkout line.

**Worked example: how many instances and DB connections?**

```text
Peak traffic:            λ = 2,000 requests/s
Average response time:   W = 150 ms = 0.15 s

In-flight requests:      L = 2,000 x 0.15 = 300 concurrent requests

Each request holds a DB connection for its whole life (worst case).
Pool size per instance:  50 connections
Instances needed:        300 / 50 = 6 instances at 100% pool use

Target 70% utilisation for headroom:
  300 / 0.7 = 428.6 -> need capacity for ~430 concurrent
  430 / 50 = 8.6 -> 9 instances (9 x 50 = 450 connections)

Check the database: 450 connections may exceed the DB's limit -> hold the connection
only for the query (e.g. 20 ms), not the whole request:
  L_db = 2,000 x 0.02 = 40 connections busy on average
```

**Worked example: queue backlog**

```text
A Service Bus queue receives 500 messages/s. Each message takes 0.4 s to process.
Concurrency needed: L = 500 x 0.4 = 200 messages in progress
If one consumer instance processes 20 concurrently -> 200 / 20 = 10 consumers minimum.
With 8 consumers (160 concurrent): throughput = 160 / 0.4 = 400 msg/s
  -> backlog grows by 100 msg/s = 360,000 messages per hour.
```

Little's Law also explains why **latency spikes reduce throughput** in a fixed-size pool: if W doubles and L is capped by the pool size, λ halves.

## 5. Queueing Intuition: Utilisation vs Latency

As a resource gets busier, waiting time grows **non-linearly**. For a simple single-server queue (M/M/1) with service time S and utilisation ρ:

```text
W = S / (1 - ρ)          (average time in system)

Service time S = 10 ms
ρ = 50%  -> 10 / 0.5  = 20 ms
ρ = 70%  -> 10 / 0.3  = 33 ms
ρ = 80%  -> 10 / 0.2  = 50 ms
ρ = 90%  -> 10 / 0.1  = 100 ms
ρ = 95%  -> 10 / 0.05 = 200 ms
ρ = 99%  -> 10 / 0.01 = 1,000 ms
```

```text
latency
  |                                        *
  |                                       *
  |                                     *
  |                                  *
  |                            *
  |                  *
  |   *     *    *
  +---------------------------------------- utilisation
  0%       50%       70%   80%  90%  100%
```

Takeaways:

- **Do not plan for 100% utilisation.** Aim for roughly 60-75% at peak for latency-sensitive services; batch systems can run hotter.
- **Variance hurts.** Bursty arrivals and variable service times make the curve steeper. Smoothing (queues, rate limiting) helps.
- **Many servers sharing one queue** (one pool, many workers) behave much better than many separate queues: avoid pinning work to one busy node.
- When latency rises suddenly at moderate load, look for a **hidden single-server queue**: a lock, a single DB connection, a single-threaded consumer, a partition hot key.

## 6. Finding Bottlenecks

A system is as fast as its **most constrained resource**. Find it with metrics, not guesses: measure utilisation, saturation (queue length) and errors per resource (the USE method), and rate, errors, duration per service (the RED method).

| Resource | Symptoms | How to confirm | Typical fixes |
| --- | --- | --- | --- |
| **CPU** | High CPU %, latency grows with load, run queue length rising | `dotnet-counters` (CPU, thread pool queue), profiler (dotnet-trace, PerfView), flame graphs | Algorithmic fixes, caching results, less serialisation work, scale out |
| **Memory** | GC pauses, high Gen2 collections, OOM, swapping | `dotnet-counters` GC heap and pause time, memory dumps | Reduce allocations (pooling, `Span<T>`), streaming instead of buffering, right-size caches |
| **Disk I/O** | High disk queue, IOPS/throughput at the limit, slow queries on large scans | Storage metrics, DB wait stats (`PAGEIOLATCH`) | Indexes (see Indexes in the SQL section), more memory for buffer pool, faster storage tier |
| **Network** | Bandwidth saturated, high RTT, many small calls | Network metrics, distributed traces showing many sequential calls | Batching, compression, co-locating services, fewer round trips, CDN |
| **Locks / contention** | Low CPU but high latency, threads waiting | DB blocking reports, lock waits (`LCK_M_*`), `Monitor` contention counters | Shorter transactions, optimistic concurrency, partition hot rows, avoid global locks |
| **Thread pool starvation** (.NET) | Latency spikes with low CPU, rising thread count | `ThreadPool Queue Length`, sync-over-async (`.Result`, `.Wait()`) in traces | Async all the way, remove blocking calls |
| **Downstream dependency** | Your service idle, waiting on calls | Distributed tracing (OpenTelemetry, Application Insights) | Caching, timeouts, bulkheads, async processing |
| **Connection pools** | Timeouts acquiring a connection | Pool metrics, Little's Law on pool size | Hold connections briefly, right-size pools, `HttpClientFactory` |

Approach in an interview: **"I would trace a slow request end to end, find which span dominates, then check that resource's utilisation and saturation."**

## 7. Load Testing

Load tests answer: *what throughput can we sustain at our latency SLO, where does it break, and how does it recover?*

| Test type | Shape | Question answered |
| --- | --- | --- |
| Smoke | Very low load, short | Does the script and environment work? |
| Load | Expected peak for 15-60 min | Do we meet the SLO at normal peak? |
| Stress | Ramp beyond peak until failure | Where is the breaking point and what breaks first? |
| Spike | Sudden jump (e.g. 10x in 30 s) | Do autoscaling and queues cope with bursts? |
| Soak / endurance | Normal load for hours | Memory leaks, connection leaks, slow degradation |
| Breakpoint | Steadily increasing | Maximum throughput before SLO breach |

**Tools:** k6 (JavaScript scripts, good CI integration), JMeter, Gatling, Locust, NBomber (.NET), and **Azure Load Testing** (managed service that runs JMeter or Locust scripts at scale and links results to Azure Monitor metrics; check current docs for supported script types).

```javascript
// k6: ramp to 200 virtual users and fail the run if p95 > 300 ms or errors > 1%
import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '2m', target: 200 },
    { duration: '10m', target: 200 },
    { duration: '2m', target: 0 },
  ],
  thresholds: {
    http_req_duration: ['p(95)<300', 'p(99)<800'],
    http_req_failed: ['rate<0.01'],
  },
};

export default function () {
  const res = http.get('https://staging.example.com/api/claims/1007');
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(1);
}
```

**Good practice**

- Test in a production-like environment with production-like **data volume** (an empty database is always fast).
- Use **open-model** load (fixed arrival rate) for APIs; closed-model (fixed users that wait for responses) hides queueing because slow responses reduce the arrival rate (coordinated omission).
- Watch the whole stack during the test: app, DB, cache, queue depth, dependencies.
- Run a regression load test in CI on key endpoints with thresholds.

## 8. Performance Budgets

A performance budget splits the end-to-end latency target across the components of a request, so each team knows its share.

```text
Target: GET /api/claims/{id}  p99 <= 300 ms (measured at the gateway)

Component                     p99 budget
TLS + gateway / WAF            20 ms
Authentication (token check)   10 ms   (cached signing keys, no network call)
API service logic              30 ms
Cache lookup (Redis)            5 ms
Database query (on miss)       80 ms
Document metadata service      60 ms   (called in parallel with the DB query)
Serialisation + response       15 ms
Headroom                       80 ms
                              -------
Sequential total: 20 + 10 + 30 + 5 + 80 + 15 + 80 = 240 ms
(the 60 ms document call runs in parallel with the 80 ms DB query, so it adds nothing)
Sum with headroom stays within 300 ms
```

Budgets can also cover payload size (e.g. API response < 100 KB), number of downstream calls per request, and front-end metrics (Largest Contentful Paint < 2.5 s). Note that p99s do not add exactly (they are not independent), so budgets are a planning tool, verified by measurement.

## 9. Performance Levers

| Lever | How it helps | Watch out for |
| --- | --- | --- |
| **Caching** (see Caching, Content Delivery Networks (CDN)) | Removes repeated work and remote calls; can cut latency 10-100x | Staleness, invalidation, stampedes, memory |
| **Batching** | Amortises per-call overhead (network round trip, transaction commit, fsync) across many items | Adds latency for the first item; bigger failure blast radius |
| **Async / background processing** (see Message Queues & Event Streaming) | Moves slow work off the request path; user gets 202 Accepted quickly | Eventual consistency, status polling, retries and idempotency |
| **Parallelism** | Independent calls run concurrently: latency = max instead of sum | More load downstream; fan-out tail amplification |
| **Compression** (gzip, Brotli) | Smaller payloads: less bandwidth and transfer time | CPU cost; not useful for already-compressed data (images, video) |
| **Connection reuse** (HTTP keep-alive, HTTP/2, pooling) | Avoids TCP and TLS handshakes (1-3 round trips each) | Pool exhaustion; `HttpClientFactory` in .NET |
| **Indexes and query tuning** | Turns scans into seeks | Write overhead, storage |
| **Denormalisation / precomputation** | Read one row instead of joining many | Write amplification, keeping copies in sync |
| **Moving closer to users** (CDN, edge, multi-region) | Cuts round-trip time | Data consistency across regions, cost |
| **Pagination and projection** | Return only the rows and fields needed | Deep pagination cost; use keyset pagination |
| **Horizontal scaling** (see Scalability: Vertical vs Horizontal) | More throughput | Does not reduce latency of a single request; shared bottlenecks remain |

```text
Batching example: inserting 10,000 rows
  One INSERT per round trip, 1 ms round trip + 0.1 ms work:
    10,000 x 1.1 ms = 11,000 ms = 11 s
  Batches of 500 rows, 1 ms round trip + 50 ms work per batch:
    20 batches x 51 ms = 1,020 ms ~ 1 s     (about 10x faster)
  SqlBulkCopy is faster still for large loads.
```

```csharp
// Parallel independent calls: latency = max(a, b) instead of a + b
var claimTask = claimsRepo.GetAsync(id, ct);
var docsTask  = documentsClient.ListAsync(id, ct);
await Task.WhenAll(claimTask, docsTask);
return new ClaimDetails(claimTask.Result, docsTask.Result);
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Latency is time per operation, throughput is operations per time, bandwidth is the link's capacity.
- Report percentiles (p50, p95, p99, p999), not averages; aggregate histograms, never average percentiles.
- Fan-out amplifies tails: with 100 parallel calls, about 63% of requests hit at least one backend p99.
- Little's Law (L = λW) links concurrency, throughput and latency; use it to size pools, instances and consumers.
- Latency rises non-linearly with utilisation; keep latency-sensitive resources around 60-75% at peak.
- Find bottlenecks with traces and per-resource utilisation and saturation: CPU, memory, I/O, network, locks, pools.
- Load test with production-like data, open-model arrival rates, and thresholds on percentiles.
- Performance budgets split an end-to-end SLO across components.
- Main levers: caching, batching, async, parallelism, compression, connection reuse, moving closer to users.

**Cheat sheet**

```text
Latency = time per op      Throughput = ops per time      Bandwidth = max capacity
1 Gbps = 125 MB/s

Percentiles: p50 typical, p95/p99 SLOs, p999 for big fan-out. Averages lie.
Fan-out tail: P(slow) = 1 - 0.99^n   n=10 -> 9.6%, n=100 -> 63.4%
Fixes: fewer shards per query, hedged requests, deadlines, partial results

Little's Law: L = λ x W
  2,000 rps x 0.15 s = 300 in flight

M/M/1: W = S / (1 - ρ)   S=10ms: 50% -> 20ms, 80% -> 50ms, 90% -> 100ms, 99% -> 1s
Plan for ~60-75% utilisation at peak.

Bottlenecks: CPU, memory/GC, disk I/O, network, locks, thread pool, pools, dependencies
Load tests: smoke, load, stress, spike, soak (k6, JMeter, Azure Load Testing)
Levers: cache, batch, async, parallel, compress, reuse connections, index, go to the edge
```

**Checklist**

- [ ] Explain latency vs throughput vs bandwidth with an example
- [ ] Show with numbers why the average hides the tail
- [ ] Compute tail amplification for n parallel calls
- [ ] Apply Little's Law to size instances or a connection pool
- [ ] Explain why latency explodes near 100% utilisation
- [ ] Name the resources to check when hunting a bottleneck and the .NET tools for each
- [ ] Write a k6 test with percentile thresholds
- [ ] Draft a performance budget for an API endpoint
- [ ] List five performance levers and their costs

**Interview questions (short answers)**

1. **Latency vs throughput?** Latency is how long one request takes; throughput is how many requests complete per second. Improving one does not automatically improve the other.
2. **Why use p99 instead of the average?** Latency distributions have long tails; the average hides the slow requests that many users actually experience.
3. **Can you average p99s from 10 servers?** No. Merge the histograms (or raw data) and compute the percentile from the combined distribution.
4. **What is tail latency amplification?** When a request waits for many parallel calls, the chance at least one is slow grows quickly: 1 - 0.99^100 ≈ 63%.
5. **How do hedged requests help?** If a call is slower than its p95, a duplicate is sent to another replica and the first response wins, trimming the tail at a small load cost.
6. **State Little's Law.** Average items in the system = arrival rate × average time in the system (L = λW).
7. **A service gets 1,000 rps with 200 ms latency. How many concurrent requests?** 1,000 × 0.2 = 200.
8. **Why not run servers at 95% CPU?** Queueing delay grows as 1/(1 - utilisation); at 95% the average wait is 20 times the service time.
9. **Latency is high but CPU is low. What do you suspect?** Waiting: locks, thread pool starvation from blocking calls, exhausted connection pools, or a slow downstream dependency.
10. **What is coordinated omission?** A closed-model load tester waits for slow responses before sending more, so it under-reports latency during slowdowns; use fixed arrival rates.
11. **What is a soak test for?** Finding problems that appear over time: memory leaks, connection leaks, growing queues.
12. **What is a performance budget?** An end-to-end latency target split across components (gateway, auth, DB, dependencies) so each has a measurable limit.
13. **How does batching improve throughput?** It spreads fixed per-call costs (round trips, commits) over many items, at the cost of some extra latency for early items.
14. **When does compression not help?** For already-compressed content (images, video, zip) and tiny payloads, or when CPU is the bottleneck.
15. **Does horizontal scaling reduce latency?** Not for a single request's work; it adds throughput and reduces queueing under load, which can lower tail latency.
