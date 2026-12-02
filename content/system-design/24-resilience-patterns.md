# Resilience Patterns

In a distributed system something is always failing: a pod restarting, a slow database, a dropped packet, a partner API timing out. Resilience patterns stop one failure from spreading into a full outage. This page covers timeouts and timeout budgets, retries with backoff and jitter, retry storms, circuit breakers, bulkheads, fallbacks, load shedding and back-pressure, health checks, idempotency, the .NET resilience libraries and an introduction to chaos testing.

## 1. Failure Is Normal

At scale, rare events become constant events.

```text
One server with 99.9% monthly uptime is down ~43 minutes/month (0.1% x 30 days x 1,440 min = 43.2 min).
A request that calls 10 services in series, each 99.9% available:
  0.999^10 = ~0.990 -> ~1% of requests fail (about 7.2 hours/month of equivalent downtime)
1,000 servers, each failing once every 3 years (~1,095 days):
  1,000 / 1,095 = ~0.9 server failures per day
```

The dangerous failures are usually **slow**, not dead. A dead dependency fails fast; a slow one ties up threads, connections and memory in every caller until they fall over too. That is a **cascading failure**.

```mermaid
graph LR
    U["Users"] --> GW["API gateway"]
    GW --> Claims["Claims service"]
    Claims --> Policy["Policy service"]
    Policy --> DB[("Policy DB: slow queries")]
    DB -.->|"3s responses"| Policy
    Policy -.->|"threads exhausted"| Claims
    Claims -.->|"connection pool full"| GW
    GW -.->|"timeouts, 5xx"| U
```

One slow query in the Policy database exhausts Policy's threads, then Claims' outbound connections, then the gateway's request slots. Every pattern on this page breaks a link in that chain.

## 2. Timeouts and Timeout Budgets

**Every network call needs a timeout.** Many clients default to very long or infinite timeouts (`HttpClient` defaults to 100 seconds). Without a timeout, a slow dependency holds resources forever.

Setting timeouts:

- Base them on measured latency: slightly above the dependency's p99 (for example p99 = 300 ms, timeout = 500 ms to 1 s).
- Use separate **connect** timeouts (short, around 1 to 3 s) and **request** timeouts.
- Distinguish **per-attempt** timeout from **total** timeout (all retries included).

**Timeout budgets across hops.** Each hop must use a smaller timeout than its caller, otherwise the caller gives up while downstream work continues pointlessly.

```mermaid
graph LR
    C["Client: 3s"] --> GW["Gateway: 2.5s"]
    GW --> A["Claims service: 2s"]
    A --> B["Policy service: 800ms"]
    A --> F["Fraud check: 800ms"]
    B --> DB[("DB: 300ms")]
```

```text
Client budget 3,000 ms
  Gateway overhead ~50 ms           -> Claims gets <= 2,500 ms, sets its own total at 2,000 ms
  Claims: Policy (800) and Fraud (800) in parallel -> 800 ms, + own work ~200 ms = 1,000 ms
  Leaves ~1,000 ms headroom for one retry of the slowest call
Rule: downstream timeout x (attempts) + own work < caller's timeout
```

**Deadline propagation:** pass the remaining time downstream (gRPC does this natively with deadlines; for HTTP, pass a header or use a `CancellationToken` linked to the request) so services stop work the caller has already abandoned.

## 3. Retries with Exponential Backoff and Jitter

Many failures are **transient**: a connection reset, a pod being replaced, a `503` during a deployment, a `429`. Retrying often succeeds. Retrying blindly can make things worse.

**What to retry**

| Retry | Don't retry |
| --- | --- |
| Connection failures, timeouts (if the operation is idempotent) | `400`, `401`, `403`, `404`, `422`: retrying won't fix them |
| `408`, `429` (after `Retry-After`), `502`, `503`, `504` | `500` from a bug that will fail the same way (retry at most once) |
| Optimistic concurrency conflicts (re-read, then retry) | Non-idempotent operations without an idempotency key |

**Exponential backoff** doubles the wait after each failure. **Jitter** randomises it so thousands of clients don't retry at the same instant.

```text
base = 200 ms, multiplier = 2, cap = 5,000 ms, max 5 retries
attempt n waits: min(cap, base x 2^(n-1))

Retry   Backoff (no jitter)   Full jitter = random(0, backoff)
1       200 ms                0 - 200 ms
2       400 ms                0 - 400 ms
3       800 ms                0 - 800 ms
4       1,600 ms              0 - 1,600 ms
5       3,200 ms              0 - 3,200 ms
Total worst-case wait: 200 + 400 + 800 + 1,600 + 3,200 = 6,200 ms
Expected wait with full jitter: half of that = 3,100 ms
(A 6th retry would be min(5,000, 6,400) = 5,000 ms because of the cap.)
```

```csharp
static TimeSpan BackoffWithFullJitter(int retry, TimeSpan baseDelay, TimeSpan cap)
{
    var exp = baseDelay.TotalMilliseconds * Math.Pow(2, retry - 1);
    var ceiling = Math.Min(cap.TotalMilliseconds, exp);
    return TimeSpan.FromMilliseconds(Random.Shared.NextDouble() * ceiling);
}
```

Without jitter, every client that failed at 10:00:00.000 retries at exactly 10:00:00.200, then 10:00:00.600, producing synchronised spikes ("thundering herd") that keep the dependency down.

## 4. Retry Storms

Retries multiply load exactly when the dependency is weakest.

```mermaid
graph LR
    GW["Gateway: 3 attempts"] --> A["Service A: 3 attempts"]
    A --> B["Service B: 3 attempts"]
    B --> DB[("Database: struggling")]
```

```text
Each layer makes 1 call + 2 retries = 3 attempts.
One user request when the DB is failing:
  gateway 3 x service A 3 x service B 3 = 27 calls to the database
With 4 attempts per layer: 4^3 = 64x amplification.
```

**Mitigations**

- **Retry at one layer only**, usually closest to the failure or at the edge, not at every hop.
- **Retry budgets:** allow retries to be at most, say, 10 to 20 percent of normal traffic; above that, stop retrying (gRPC retry throttling and Envoy retry budgets work this way).
- **Circuit breakers** (Section 5) stop retries entirely once a dependency is clearly down.
- **Respect `Retry-After`** and don't retry `429`/`503` faster than the server asks.
- **Cap total time** with a total timeout, not just attempts.

## 5. Circuit Breaker

A circuit breaker wraps calls to a dependency and **stops calling it** when it is failing, giving it time to recover and letting callers fail fast instead of waiting on timeouts.

```mermaid
stateDiagram-v2
    [*] --> Closed
    Closed --> Open: failure rate over threshold
    Open --> HalfOpen: break duration elapsed
    HalfOpen --> Closed: trial calls succeed
    HalfOpen --> Open: trial call fails
```

| State | Behaviour |
| --- | --- |
| **Closed** | Calls pass through; failures are counted over a sampling window (for example 50% failures over at least 20 calls in 30 s) |
| **Open** | Calls fail immediately (`BrokenCircuitException`) without touching the dependency, for a break duration (for example 30 s) |
| **Half-open** | A limited number of trial calls pass; success closes the circuit, failure opens it again |

```csharp
public sealed class SimpleCircuitBreaker(int failureThreshold, TimeSpan breakDuration)
{
    private enum State { Closed, Open, HalfOpen }
    private State _state = State.Closed;
    private int _failures;
    private DateTime _openedAt;
    private readonly object _gate = new();

    public async Task<T> ExecuteAsync<T>(Func<Task<T>> action)
    {
        lock (_gate)
        {
            if (_state == State.Open)
            {
                if (DateTime.UtcNow - _openedAt < breakDuration)
                    throw new InvalidOperationException("Circuit open: failing fast");
                _state = State.HalfOpen;                       // allow a trial call
            }
        }

        try
        {
            var result = await action();
            lock (_gate) { _failures = 0; _state = State.Closed; }
            return result;
        }
        catch
        {
            lock (_gate)
            {
                _failures++;
                if (_state == State.HalfOpen || _failures >= failureThreshold)
                {
                    _state = State.Open;
                    _openedAt = DateTime.UtcNow;
                }
            }
            throw;
        }
    }
}
```

This sketch counts consecutive failures and lets several concurrent trial calls through in half-open; production libraries (Polly) use failure ratios over a time window and allow exactly the configured trial calls. Use one breaker **per dependency** (or per dependency endpoint), not one global breaker. Expose breaker state in metrics: an open circuit is an important signal.

## 6. Bulkheads

Named after ship compartments: a leak in one compartment doesn't sink the ship. Isolate resources so one failing dependency can only exhaust **its own** pool.

```mermaid
graph TD
    Svc["Claims service"] --> P1["Pool: Policy calls, max 20 concurrent"]
    Svc --> P2["Pool: Fraud calls, max 10 concurrent"]
    Svc --> P3["Pool: Document OCR, max 5 concurrent"]
    P1 --> Policy["Policy service"]
    P2 --> Fraud["Fraud service"]
    P3 --> OCR["OCR provider: slow"]
```

If OCR becomes slow, only 5 concurrent operations wait on it; requests for policy lookups still have their own 20 slots.

Forms of bulkhead:

- **Concurrency limits per dependency** (a semaphore, Polly's concurrency limiter, separate `HttpClient` connection limits).
- **Separate thread pools or worker queues** per workload (interactive vs batch).
- **Separate deployments** for critical and non-critical paths (checkout pods vs recommendation pods).
- **Per-tenant isolation:** large tenants on dedicated queues, partitions or even cells, so a noisy neighbour can't affect others.
- **Cell-based architecture:** the whole stack is replicated into independent cells, each serving a subset of customers, limiting blast radius.

```csharp
private static readonly SemaphoreSlim OcrBulkhead = new(5);

public async Task<OcrResult?> TryOcrAsync(Stream doc, CancellationToken ct)
{
    if (!await OcrBulkhead.WaitAsync(TimeSpan.FromMilliseconds(100), ct))
        return null;                                    // bulkhead full: shed or queue for later
    try { return await _ocrClient.ProcessAsync(doc, ct); }
    finally { OcrBulkhead.Release(); }
}
```

## 7. Fallbacks and Graceful Degradation

When a dependency fails, return something useful instead of an error.

| Fallback | Example |
| --- | --- |
| Cached / stale data | Serve the last known hospital list from cache when the directory API is down |
| Default value | Recommendations unavailable: show "popular items" |
| Reduced functionality | Claim submission works, but fraud scoring is queued for later and the claim goes to manual review |
| Queue and process later | Accept the request (`202`) and process when the dependency recovers |
| Feature flag off | Disable a non-critical feature under load (search suggestions, live chat widget) |
| Fail closed | Payment authorisation failed: don't approve the payment. Some operations must not degrade |

Design questions: Which features are **critical** (claim submission, payment) and which are **optional** (recommendations, analytics)? What is safe to show stale? Graceful degradation should be designed and tested, not improvised during an incident.

## 8. Load Shedding and Back-Pressure

**Load shedding** rejects excess work early and cheaply so the system can serve the rest well. A server at 150 percent load that tries to serve everyone serves nobody: every request times out.

- Reject when queue length, concurrency, or latency exceeds a threshold, with `503` + `Retry-After`.
- **Prioritise:** health checks and critical paths (payments, logins) first; drop analytics, prefetches and batch jobs first.
- **Drop stale work:** if a request has waited in a queue longer than the client's timeout, discard it; nobody is waiting for the answer.
- Prefer LIFO or adaptive queues under overload so recent requests (whose clients are still waiting) are served.

**Back-pressure** pushes the overload signal back to the producer so it slows down instead of overwhelming the consumer.

```mermaid
graph LR
    P["Producer"] -->|"write"| Q["Bounded queue: capacity 1,000"]
    Q -->|"read at own pace"| C["Consumer"]
    Q -.->|"full: block, reject or slow producer"| P
```

Examples: bounded `Channel<T>` in .NET (`BoundedChannelFullMode.Wait`), TCP flow control, Kafka consumers pulling at their own pace, reactive streams, returning `429`/`503` to callers. An **unbounded** queue is not back-pressure; it just converts overload into memory exhaustion and huge latency.

## 9. Health Checks and Self-Healing

| Probe | Question | Failure action |
| --- | --- | --- |
| **Liveness** | Is the process alive and not deadlocked? | Restart the container |
| **Readiness** | Can it serve traffic now (warmed up, dependencies reachable)? | Remove from the load balancer until ready |
| **Startup** | Has it finished starting (slow migrations, cache warm-up)? | Delay liveness checks until done |

Rules:

- **Liveness must not check dependencies.** If the database is down and liveness fails, Kubernetes restarts every pod, which fixes nothing and adds a restart storm.
- Readiness can include critical dependencies, but beware all instances going unready at once (nothing serves even degraded responses).
- Keep health endpoints cheap and unauthenticated (or on an internal port).

**Self-healing** platforms act on these signals: Kubernetes/AKS restarts failed containers and replaces nodes, Azure Container Apps and App Service restart unhealthy instances, autoscalers add capacity, and load balancers eject failing backends (outlier detection). The "Health Checks & Observability" page in the Web API section shows `AddHealthChecks()` and `MapHealthChecks()`.

## 10. Idempotency: The Prerequisite for Retries

Retries, at-least-once message delivery and client double-clicks all mean **the same operation can arrive more than once**. Retrying is only safe if processing twice has the same effect as processing once.

- `GET`, `PUT`, `DELETE` are idempotent by design; `POST` needs an **idempotency key** (see "API Design for Scale").
- Message consumers should deduplicate by message ID (the inbox pattern in "Distributed Transactions: Saga & Outbox").
- Prefer **set** operations over **increment** operations: `SET status = 'Approved'` is idempotent; `balance = balance - 100` is not unless guarded by a unique operation ID.
- A timeout does **not** mean the operation failed. The server may have committed. Without idempotency, a retry after a timeout causes duplicates.

## 11. Resilience in .NET: Polly and Microsoft.Extensions.Http.Resilience

**Polly** (v8) builds resilience pipelines from strategies: retry, circuit breaker, timeout, rate limiter, concurrency limiter, fallback and hedging. **Microsoft.Extensions.Http.Resilience** integrates Polly with `IHttpClientFactory`.

```csharp
builder.Services.AddHttpClient<PolicyClient>(c => c.BaseAddress = new("https://policy-service"))
    .AddStandardResilienceHandler();   // rate limiter, total timeout, retry, circuit breaker, attempt timeout
```

```csharp
builder.Services.AddHttpClient<FraudClient>()
    .AddResilienceHandler("fraud", pipeline =>
    {
        pipeline.AddTimeout(TimeSpan.FromSeconds(2));                       // total
        pipeline.AddRetry(new HttpRetryStrategyOptions
        {
            MaxRetryAttempts = 3,
            BackoffType = DelayBackoffType.Exponential,
            UseJitter = true,
            Delay = TimeSpan.FromMilliseconds(200)
        });
        pipeline.AddCircuitBreaker(new HttpCircuitBreakerStrategyOptions
        {
            FailureRatio = 0.5,
            MinimumThroughput = 20,
            SamplingDuration = TimeSpan.FromSeconds(30),
            BreakDuration = TimeSpan.FromSeconds(15)
        });
        pipeline.AddTimeout(TimeSpan.FromMilliseconds(600));                // per attempt
    });
```

Order matters: the outer strategy wraps the inner ones. A typical order is total timeout, then retry, then circuit breaker, then per-attempt timeout, so each retry gets its own attempt timeout and the breaker sees each attempt. The standard handler's default values (attempts, timeouts, thresholds) change between versions, so check the current docs. **Hedging** (`AddStandardHedgingHandler`) sends a second request to another endpoint if the first is slow, trading extra load for lower tail latency. The "Calling Other APIs" page in the Web API section covers `IHttpClientFactory` and these handlers in detail.

Other ecosystems: Resilience4j (Java), Envoy/Istio/Linkerd service-mesh retries, timeouts and outlier detection (moves resilience out of code into infrastructure; avoid double retries in both mesh and code).

## 12. Chaos Testing (Introduction)

You only know your resilience patterns work when failures actually happen. **Chaos engineering** injects failures deliberately in a controlled way.

- Start with a hypothesis: "If the Fraud service returns 503 for 5 minutes, claim submission still succeeds and claims go to manual review."
- Inject: kill pods, add latency, drop packets, fail a dependency, exhaust CPU.
- Limit the blast radius (one service, a small percentage of traffic, staging first) and have an abort switch.
- Tools: Azure Chaos Studio, AWS Fault Injection Service, Chaos Mesh / LitmusChaos for Kubernetes, Gremlin, and Polly's chaos strategies (Simmy) for in-code fault injection.

"Observability & Reliability" covers chaos engineering as part of a reliability practice (game days, SLOs).

## 13. Failure to Pattern Map

| Failure | Patterns |
| --- | --- |
| Transient network blip, pod restart | Retry with exponential backoff and jitter (idempotent operations only) |
| Dependency slow | Timeouts, timeout budgets, bulkheads, hedging |
| Dependency down for minutes | Circuit breaker + fallback / graceful degradation |
| Retries amplifying an outage | Retry at one layer, retry budgets, circuit breaker, respect `Retry-After` |
| Traffic spike beyond capacity | Load shedding, rate limiting, autoscaling, queue-based load levelling |
| Fast producer, slow consumer | Back-pressure, bounded queues |
| One tenant or workload starving others | Bulkheads, per-tenant quotas, cell-based architecture |
| Duplicate requests or messages | Idempotency keys, inbox deduplication |
| Crashed or deadlocked instance | Liveness/readiness probes, self-healing orchestration |
| Zone or region failure | Multi-zone deployment, failover, disaster recovery (see "Observability & Reliability") |
| Unknown unknowns | Chaos testing, game days |

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Slow dependencies are more dangerous than dead ones; they cause cascading failures.
- Every remote call needs a timeout; downstream timeouts must fit inside the caller's budget.
- Retry only transient failures, only idempotent operations, with exponential backoff and jitter, at one layer.
- Circuit breakers fail fast when a dependency is down and probe for recovery in half-open state.
- Bulkheads cap the resources one dependency or tenant can consume.
- Design fallbacks deliberately: know what is critical and what can degrade.
- Shed load early and cheaply; use bounded queues for back-pressure.
- Liveness checks must not depend on external dependencies.
- In .NET, use Polly v8 / `Microsoft.Extensions.Http.Resilience` with `IHttpClientFactory`.

**Cheat sheet**

```text
Timeout     : every call; ~p99 x 1.5-3; per-attempt + total; propagate deadlines
Retry       : transient only (timeouts, 408/429/502/503/504); idempotent only
Backoff     : min(cap, base x 2^(n-1)), full jitter = random(0, that); respect Retry-After
Storms      : retries multiply per layer (3 layers x 3 attempts = 27x); retry in one place
Breaker     : Closed -> Open (failure ratio) -> Half-open (trial) -> Closed/Open
Bulkhead    : separate pools/semaphores/queues per dependency, tenant or workload
Fallback    : cache, default, degrade, queue for later; fail closed for money
Shedding    : 503 + Retry-After when overloaded; prioritise critical; drop stale work
Probes      : liveness = process only; readiness = can serve; startup = slow boot
.NET        : AddStandardResilienceHandler(); order total timeout > retry > breaker > attempt timeout
```

**Checklist**

- [ ] Draw a cascading failure and say which patterns break each link
- [ ] Compute a timeout budget across three hops
- [ ] Compute an exponential backoff schedule with a cap and explain jitter
- [ ] Calculate retry amplification across layers
- [ ] Draw the circuit breaker state machine and describe each state
- [ ] Explain bulkheads with a concrete example
- [ ] Choose fallbacks for critical vs optional features
- [ ] Explain liveness vs readiness and why liveness must not check the database
- [ ] Configure a Polly pipeline in the right order

**Interview questions (short answers)**

1. **What is a cascading failure?** A failure (often slowness) in one component exhausts resources in its callers, which then fail their callers, spreading across the system.
2. **How do you choose a timeout value?** From measured latency, slightly above the dependency's p99, and small enough to fit within the caller's own timeout budget.
3. **Why add jitter to backoff?** To spread retries out so many clients don't retry simultaneously and create synchronised load spikes.
4. **Which errors should you retry?** Transient ones: timeouts, connection errors, 408, 429, 502, 503, 504, and only for idempotent operations.
5. **What is a retry storm?** Retries at multiple layers multiplying load on a failing dependency (for example 3 x 3 x 3 = 27 calls per user request).
6. **Explain the circuit breaker states.** Closed passes calls and counts failures; Open fails fast for a period; Half-open lets trial calls test recovery and then closes or reopens.
7. **What is a bulkhead?** Isolating resources (connection pools, concurrency limits, queues, deployments) per dependency or workload so one failure can't exhaust everything.
8. **What is graceful degradation?** Continuing to serve core functionality with reduced features or stale data when a dependency fails.
9. **Load shedding vs rate limiting?** Rate limiting enforces per-caller quotas; load shedding drops work based on the system's own overload regardless of caller.
10. **What is back-pressure?** Signalling producers to slow down when consumers are saturated, typically with bounded queues.
11. **Why must liveness probes not check the database?** A database outage would make every pod fail liveness and get restarted, which fixes nothing and adds load.
12. **Why is idempotency a prerequisite for retries?** A timed-out request may have succeeded; retrying a non-idempotent operation could duplicate its effect.
13. **What does hedging do?** Sends a duplicate request after a delay (or to another replica) and uses whichever responds first, reducing tail latency at the cost of extra load.
14. **In what order do you compose Polly strategies?** Typically total timeout outermost, then retry, then circuit breaker, then per-attempt timeout innermost.
15. **What is chaos engineering?** Deliberately injecting failures in a controlled way to verify that resilience mechanisms work as expected.
