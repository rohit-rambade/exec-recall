# Observability & Reliability

Observability is the ability to understand what a system is doing from the outside, using the telemetry it emits; reliability is the practice of setting targets for that behaviour and engineering to meet them. This page covers logs, metrics and traces, structured logging, the RED and USE methods, distributed tracing with OpenTelemetry, dashboards and alerting, SLOs and error budgets with burn-rate alerts, incident response and postmortems, chaos engineering, disaster recovery and multi-region architecture.

## 1. Logs vs Metrics vs Traces

| | Logs | Metrics | Traces |
| --- | --- | --- | --- |
| What | Timestamped records of discrete events | Numeric measurements aggregated over time | The path of one request across services, as a tree of timed spans |
| Example | `Claim 1007 approved by adjuster-31` | `http_requests_total{route="/claims",status="500"}`, p99 latency | `POST /claims` took 840 ms: 600 ms in Fraud service, 180 ms in Policy DB |
| Answers | "What exactly happened to this request?" | "Is the system healthy? Is it getting worse?" | "Where is the time going? Which service failed?" |
| Cardinality | Unlimited (any field) | Must be low (each label combination is a time series) | High, but usually sampled |
| Cost driver | Volume (GB ingested) | Number of time series | Number of spans stored |
| Retention | Days to weeks (longer for audit) | Months to years (downsampled) | Days |
| Typical tools | Elasticsearch/OpenSearch, Loki, Azure Monitor Logs (Log Analytics), Splunk | Prometheus, Azure Monitor Metrics, Datadog | Jaeger, Tempo, Zipkin, Application Insights |

Use them together: a **metric** alert fires (error rate up), a **trace** shows which service and operation is failing, and **logs** for that trace ID show the exact exception. The glue is a shared **trace ID** in all three.

**Monitoring vs observability:** monitoring checks known failure modes ("is CPU over 90%?"); observability lets you ask new questions about unknown failures ("why are claims from hospital HSP-12 slow only on mobile?") because the telemetry is rich enough.

## 2. Structured Logging

Log **events with named properties**, not formatted strings, so you can query by field.

```csharp
// Bad: a string that must be parsed with regexes later
logger.LogInformation($"Claim {claimId} approved for {amount} by {user}");

// Good: message template with named properties (also avoids string allocation when the level is disabled)
logger.LogInformation("Claim {ClaimId} approved for {Amount} by {AdjusterId}", claimId, amount, adjusterId);
```

Output (JSON, via the console JSON formatter, Serilog or OpenTelemetry):

```json
{
  "timestamp": "2026-12-02T10:00:00.123Z",
  "level": "Information",
  "message": "Claim clm_1007 approved for 1250 by adjuster-31",
  "ClaimId": "clm_1007",
  "Amount": 1250,
  "AdjusterId": "adjuster-31",
  "TraceId": "4bf92f3577b34da6a3ce929d0e0e4736",
  "SpanId": "00f067aa0ba902b7",
  "service": "claims-api",
  "env": "prod",
  "version": "2026.12.1"
}
```

**Rules**

- Include **trace ID and span ID** in every log line (automatic with OpenTelemetry and ASP.NET Core).
- Add context once with **scopes** (tenant, user, claim ID) rather than repeating it.
- Use levels consistently: `Error` = needs attention, `Warning` = unexpected but handled, `Information` = significant business events, `Debug` = off in production.
- **Never log secrets or sensitive PII** (passwords, tokens, full card numbers, medical details). Mask or hash identifiers where required by regulation.
- Control **volume and cost:** sample noisy success logs, avoid logging inside tight loops, set retention per log category.

The "Logging" page in the Web API section covers `ILogger`, Serilog and scopes in ASP.NET Core.

## 3. What to Measure: RED and USE

**RED method** for request-driven **services** (APIs, microservices):

| Signal | Meaning | Example metric |
| --- | --- | --- |
| **R**ate | Requests per second | `http.server.request.duration` count per second, by route |
| **E**rrors | Failed requests per second (or ratio) | 5xx responses / total |
| **D**uration | Latency distribution | p50, p95, p99 of request duration (use histograms, not averages) |

**USE method** for **resources** (CPU, memory, disks, connection pools, queues):

| Signal | Meaning | Example |
| --- | --- | --- |
| **U**tilisation | Percentage of time/capacity busy | CPU 75%, connection pool 90/100 in use |
| **S**aturation | Extra work waiting | Run queue length, thread pool queue, message queue depth, consumer lag |
| **E**rrors | Error events | Disk errors, connection failures, OOM kills |

Google's **four golden signals** (latency, traffic, errors, saturation) combine both views.

**Why percentiles, not averages:** if 99 requests take 50 ms and 1 takes 5,000 ms, the average is (99 x 50 + 5,000) / 100 = (4,950 + 5,000) / 100 = 99.5 ms, which hides that 1 percent of users waited 5 seconds. Track p95/p99 (see "Latency, Throughput & Performance"). Percentiles cannot be averaged across instances; aggregate histograms instead.

**Business metrics** matter too: claims submitted per minute, approval rate, settlement time. A drop in claims submitted can reveal an outage that technical metrics miss.

**Cardinality warning:** never put unbounded values (user ID, claim ID, full URL with IDs) in metric labels. Each unique combination creates a new time series and can explode cost and memory. Put those in logs and traces instead.

## 4. Distributed Tracing with OpenTelemetry

A **trace** represents one request end to end; it is a tree of **spans**. Each span is one unit of work (an incoming HTTP request, a DB query, an outgoing call, a message publish) with a start time, duration, status and attributes. Context (trace ID + parent span ID) is propagated between services in the W3C `traceparent` header.

```mermaid
sequenceDiagram
    participant GW as Gateway
    participant Cl as Claims API
    participant Po as Policy API
    participant DB as Claims DB
    participant Bus as Service Bus
    GW->>Cl: POST /claims (traceparent: trace T, span A)
    Cl->>Po: GET /policies/POL-1001 (trace T, parent B)
    Po-->>Cl: 200 (span C: 120 ms)
    Cl->>DB: INSERT claim (span D: 35 ms)
    Cl->>Bus: publish ClaimSubmitted (span E, context in message headers)
    Cl-->>GW: 201 (span B: 240 ms total)
```

```text
Trace T (240 ms)
└─ B  POST /claims                       claims-api      240 ms
   ├─ C  GET /policies/POL-1001          policy-api      120 ms
   │   └─ C1 SELECT Policies             policy-db        90 ms   <- most of the time
   ├─ D  INSERT Claims                   claims-db        35 ms
   └─ E  publish ClaimSubmitted          service-bus      12 ms
       └─ F  process ClaimSubmitted      payments-worker  (linked, runs later)
```

**OpenTelemetry (OTel)** is the vendor-neutral standard for traces, metrics and logs: SDKs, automatic instrumentation for ASP.NET Core, `HttpClient`, EF Core, SQL client, Redis and messaging, and the OTLP protocol to export to any backend.

```csharp
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("claims-api", serviceVersion: "2026.12.1"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddSource("ClaimsApi")                  // custom ActivitySource below
        .AddOtlpExporter())
    .WithMetrics(m => m
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation()
        .AddRuntimeInstrumentation()
        .AddMeter("ClaimsApi")
        .AddOtlpExporter());

// Custom span and business metric
private static readonly ActivitySource Source = new("ClaimsApi");
private static readonly Counter<long> ClaimsApproved = new Meter("ClaimsApi").CreateCounter<long>("claims.approved");

using (var activity = Source.StartActivity("ApproveClaim"))
{
    activity?.SetTag("claim.id", claimId);       // high-cardinality is fine on spans
    // ... business logic ...
    ClaimsApproved.Add(1, new KeyValuePair<string, object?>("tenant.tier", tier));   // low-cardinality label
}
```

**Sampling:** tracing every request at high volume is expensive. **Head sampling** decides at the start (keep 10 percent); **tail sampling** decides after the trace completes (keep all errors and slow traces, sample the rest), which needs a collector such as the OpenTelemetry Collector. For **asynchronous messaging**, propagate trace context in message headers so the consumer's span links back to the producer.

## 5. Dashboards and Alerting

**Dashboards**

- One **service overview** per service: RED metrics, saturation of key resources, dependency health, deployment markers.
- One **business/user journey** dashboard: claim submission funnel, settlement times.
- Put SLO status (Section 6) at the top. Dashboards are for investigation; they shouldn't need to be watched to detect problems.

**Alerting principles**

- **Alert on symptoms, not causes.** Page when users are affected (error rate, latency, failed checkouts), not when CPU is 85 percent. High CPU with happy users is not an emergency; a cause-based alert can be a ticket or dashboard item.
- **Every page must be actionable and urgent.** If the on-call engineer can't do anything, or it can wait until morning, it is not a page.
- **Alert fatigue** is a reliability risk: too many noisy alerts train people to ignore them, and the real one is missed. Regularly delete or tune alerts that fire without action.
- **Severity levels:** page (wake someone up) vs ticket (fix in working hours) vs log/dashboard only.
- Link each alert to a **runbook**: what it means, how to check, how to mitigate.
- Use **synthetic monitoring** (scripted probes from outside: Application Insights availability tests, Pingdom) to detect total outages where no traffic means no errors.

## 6. SLIs, SLOs, SLAs and Error Budgets

| Term | Meaning | Example |
| --- | --- | --- |
| **SLI** (indicator) | A measured ratio of good events to total events | Proportion of `POST /claims` returning non-5xx within 500 ms |
| **SLO** (objective) | Target for an SLI over a window | 99.9% of claim submissions good over 30 days |
| **SLA** (agreement) | Contract with consequences (credits) | 99.5% monthly availability or service credits |
| **Error budget** | 100% minus the SLO: how much unreliability is allowed | 0.1% of requests, or ~43 minutes per 30 days |

SLAs should be looser than SLOs so you have margin before contractual penalties.

```text
SLO 99.9% over 30 days
  Time-based: 30 days x 24 h x 60 min = 43,200 min; 0.1% x 43,200 = 43.2 min of "bad" time
  Request-based: 10,000,000 requests/month x 0.1% = 10,000 failed requests allowed

Availability cheat table (per 30 days):
  99%     -> 432 min (7.2 h)
  99.9%   -> 43.2 min
  99.95%  -> 21.6 min
  99.99%  -> 4.32 min
```

**Error budget policy:** if the budget is healthy, ship features faster and take risks; if it is exhausted, freeze risky releases and spend effort on reliability. This turns "reliability vs velocity" arguments into a data-driven decision.

### Burn-rate alerts

**Burn rate** = how fast you are consuming the error budget relative to plan. A burn rate of 1 uses exactly the whole budget over the SLO window; a burn rate of 10 uses it in a tenth of the time.

```text
SLO 99.9% -> allowed error rate 0.1%
Observed error rate 1.44% -> burn rate = 1.44 / 0.1 = 14.4
Budget consumed in 1 hour at 14.4x: 14.4 x 1 h / 720 h (30 days) = 0.02 = 2% of the monthly budget
At that rate the whole budget is gone in 720 / 14.4 = 50 hours

Common multi-window policy (from the Google SRE Workbook):
  Page   : burn rate 14.4 over 1 h  (and over 5 min to confirm it's still happening) -> 2% budget
  Page   : burn rate 6    over 6 h  (and over 30 min)                              -> 6 x 6 / 720 = 5% budget
  Ticket : burn rate 1    over 3 days (and over 6 h)                               -> 72 / 720 = 10% budget
```

Burn-rate alerts beat static thresholds ("error rate over 1% for 5 minutes") because they scale with the SLO, catch both fast outages and slow leaks, and reset quickly when the problem stops (the short window).

## 7. Incident Response and Blameless Postmortems

**During an incident**

1. **Detect:** alert fires or users report.
2. **Declare and assign roles:** incident commander (coordinates, decides), operations lead (hands on keyboard), communications lead (status page, stakeholders), scribe (timeline).
3. **Mitigate first, debug later:** roll back the last deployment, fail over, disable a feature flag, scale out, shed load. Restore service before finding the root cause.
4. **Communicate** regularly on a status page and internal channel, even if the update is "still investigating".
5. **Resolve and monitor**, then schedule the postmortem.

Track **MTTD** (mean time to detect), **MTTR** (mean time to recover/restore) and incident frequency. Fast rollback and feature flags usually reduce MTTR more than anything else.

**Blameless postmortem** (written for every significant incident):

- Summary and **impact** (users affected, duration, SLO budget consumed).
- **Timeline** with timestamps.
- **Root cause and contributing factors:** focus on systems and processes ("the deploy pipeline allowed a config change without validation"), not individuals ("Alex pushed bad config"). People act reasonably given the information and tools they had; blame makes people hide information.
- What went well, what went badly, where we got lucky.
- **Action items** with owners and due dates (add validation, add an alert, improve a runbook), tracked to completion.

## 8. Chaos Engineering

Chaos engineering is **disciplined experimentation** to build confidence that the system withstands turbulent conditions (introduced in "Resilience Patterns").

1. Define **steady state** with metrics (claims submitted per minute, p99 latency, SLO).
2. **Hypothesise** it holds under a fault: "losing one availability zone does not breach the SLO".
3. **Inject** realistic faults: kill instances, add latency to a dependency, fail DNS, exhaust disk, block a zone, revoke a secret.
4. **Minimise blast radius:** start in staging, then a small slice of production, with an automatic abort if metrics degrade.
5. **Learn and fix**, then automate the experiment so it runs continuously.

**Game days** are scheduled exercises where teams practise incident response against injected failures, including disaster recovery failovers. Tools: Azure Chaos Studio, AWS Fault Injection Service, Chaos Mesh, LitmusChaos, Gremlin, and Netflix's Chaos Monkey (the original).

## 9. Disaster Recovery

**RTO** (Recovery Time Objective): how long the service can be down after a disaster. **RPO** (Recovery Point Objective): how much data (measured in time) you can afford to lose.

```text
Nightly backups at 02:00, region lost at 17:00:
  data since 02:00 is lost -> effective RPO = 15 hours
  restore takes 4 hours    -> RTO >= 4 hours (plus detection and decision time)
Continuous async replication with ~5 s lag:
  RPO ~ seconds; RTO = time to fail over (minutes if automated)
```

**Backup strategies**

- **Full + incremental/differential** backups, and **point-in-time restore** (transaction log backups; Azure SQL and most managed databases provide PITR within a retention window; check current limits).
- **Geo-redundant** backup storage (another region) and **immutable/air-gapped** copies to survive ransomware or accidental deletion.
- **Test restores regularly.** An untested backup is a hope, not a backup.
- Protect against **logical corruption** (bad deploy deletes rows): replication copies the corruption instantly, so you also need point-in-time backups.

**DR strategies** (cost increases and RTO/RPO decrease down the table):

| Strategy | Secondary region | RTO | RPO | Cost |
| --- | --- | --- | --- | --- |
| **Backup and restore** | Nothing running; backups stored there | Hours to days | Hours (since last backup) | Lowest |
| **Pilot light** | Core data replicated (DB replica), app infrastructure off or minimal; scale up on disaster | Tens of minutes to hours | Seconds to minutes | Low |
| **Warm standby** | Scaled-down but fully working copy; scale up on disaster | Minutes | Seconds to minutes | Medium |
| **Active-passive (hot standby)** | Full copy running, not serving traffic; fail over | Minutes or less | Seconds (async) | High |
| **Active-active** | Both regions serve traffic | Near zero (traffic shifts) | Near zero to seconds; conflicts must be handled | Highest, most complex |

Choose per workload: claim submission might need warm standby; the analytics warehouse can use backup and restore.

## 10. Multi-Region Architecture

```mermaid
graph TD
    Users["Users"] --> GLB["Global entry: Azure Front Door / Route 53 / Cloudflare"]
    subgraph Region1["Region 1: primary for writes"]
        App1["App tier: AKS / Container Apps, 3 zones"]
        Cache1[("Redis")]
        DB1[("Azure SQL primary")]
        Blob1[("Blob Storage GRS")]
    end
    subgraph Region2["Region 2: secondary"]
        App2["App tier, 3 zones"]
        Cache2[("Redis")]
        DB2[("Azure SQL geo-secondary, read-only")]
        Blob2[("Blob secondary")]
    end
    GLB --> App1
    GLB --> App2
    App1 --> Cache1
    App1 --> DB1
    App1 --> Blob1
    App2 --> Cache2
    App2 --> DB2
    App2 --> Blob2
    DB1 -.->|"async geo-replication"| DB2
    Blob1 -.->|"geo-replication"| Blob2
```

**Key design points**

- **Zones first, regions second.** Deploy across availability zones within a region; this handles the most common failures cheaply. Multi-region is for region-wide outages, latency to distant users and data residency.
- **Global routing** with health probes: Azure Front Door, Azure Traffic Manager (DNS-based), AWS Route 53, Cloudflare. DNS-based failover is limited by TTLs and client caching.
- **Data is the hard part.** Stateless app tiers are easy to duplicate; databases are not:
  - Single-writer with async geo-replicas (Azure SQL failover groups, PostgreSQL replicas): simple, RPO of seconds, writes go to one region.
  - Multi-region writes (Cosmos DB multi-region writes, Cassandra, DynamoDB global tables): low latency everywhere but **conflict resolution** (last-writer-wins, custom merge) and weaker consistency (see "Database Replication" and "Consistency Models").
- **Failover runbooks and drills:** who decides, how traffic shifts, how to fail back, how to avoid split-brain (both regions accepting writes for the same data).
- **Regional independence:** no hidden cross-region dependency (a shared identity provider, a single-region secret store, a config service) that takes both regions down.
- **Cell-based architecture** limits blast radius further by splitting customers into independent cells within and across regions.

## 11. Tools: Azure Monitor, Application Insights, Prometheus and Grafana

| Need | Azure | Open source / other |
| --- | --- | --- |
| Metrics | Azure Monitor Metrics, Azure Monitor managed service for Prometheus | Prometheus (pull-based scraping, PromQL), VictoriaMetrics, Thanos/Mimir for long-term storage |
| Logs | Azure Monitor Logs / Log Analytics (KQL queries) | Elasticsearch/OpenSearch + Kibana, Loki |
| Traces / APM | Application Insights (distributed tracing, application map, live metrics; integrates with OpenTelemetry via the Azure Monitor OpenTelemetry distro) | Jaeger, Grafana Tempo, Zipkin; commercial Datadog, New Relic, Dynatrace, Honeycomb |
| Dashboards | Azure dashboards, Azure Monitor workbooks, Azure Managed Grafana | Grafana |
| Alerting | Azure Monitor alerts and action groups | Prometheus Alertmanager, Grafana alerting, PagerDuty/Opsgenie for on-call |
| Synthetic tests | Application Insights availability tests | Grafana k6, Checkly, Pingdom |
| Chaos | Azure Chaos Studio | Chaos Mesh, LitmusChaos, Gremlin |

Product names, features and pricing (especially log ingestion pricing) change often; check current docs. A strong default for .NET: **instrument with OpenTelemetry**, export via OTLP to whichever backend you use, so you can switch backends without changing code. .NET Aspire's dashboard shows OTel traces, metrics and logs locally (see "Microservices with .NET Aspire"), and the "Health Checks & Observability" page in the Web API section covers ASP.NET Core health checks and telemetry setup.

```text
Example KQL (Application Insights) - p95 latency and failure rate per route, last hour:
requests
| where timestamp > ago(1h)
| summarize p95 = percentile(duration, 95), failures = countif(success == false), total = count() by name
| extend failureRate = 100.0 * failures / total
| order by p95 desc
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Logs explain individual events, metrics show trends and health, traces show where time and errors occur across services; link them with trace IDs.
- Use structured logs with named properties; never log secrets or sensitive PII.
- RED for services (rate, errors, duration), USE for resources (utilisation, saturation, errors); use percentiles, not averages.
- Keep metric label cardinality low; put IDs in logs and spans.
- OpenTelemetry is the vendor-neutral standard; propagate context over HTTP and messages; sample wisely.
- Alert on user-facing symptoms; every page must be actionable; fight alert fatigue.
- SLOs define targets, error budgets balance velocity and reliability, burn-rate alerts catch fast and slow budget loss.
- Mitigate first in incidents; write blameless postmortems with tracked action items.
- Define RTO and RPO per workload; test restores; choose backup/restore, pilot light, warm standby, active-passive or active-active accordingly.
- In multi-region designs, data replication and failover procedures are the hard parts.

**Cheat sheet**

```text
Signals   : logs (what happened) | metrics (how much/how fast) | traces (where)
RED       : rate, errors, duration (p50/p95/p99) per service/route
USE       : utilisation, saturation, errors per resource
Logging   : structured, traceId in every line, levels, no secrets/PII, sample noise
OTel      : AddOpenTelemetry().WithTracing().WithMetrics() + OTLP; W3C traceparent
Alerts    : symptoms > causes; actionable; runbook link; page vs ticket
SLO math  : 99.9%/30d = 43.2 min; 99.99% = 4.32 min; budget = 1 - SLO
Burn rate : observed error rate / allowed; page 14.4x/1h, 6x/6h; ticket 1x/3d
Incident  : detect -> declare roles -> mitigate (rollback/flag/failover) -> communicate -> postmortem
DR        : RPO = data loss, RTO = downtime; backup < pilot light < warm < hot < active-active
Regions   : zones first; global LB with health probes; single-writer + async replica or multi-write + conflicts
```

**Checklist**

- [ ] Compare logs, metrics and traces and say what each answers
- [ ] Write a structured log statement and explain why it beats string interpolation
- [ ] Apply RED to a service and USE to a database
- [ ] Explain why p99 matters more than the average, with numbers
- [ ] Draw a trace with spans across three services
- [ ] Configure OpenTelemetry in ASP.NET Core
- [ ] Compute error budgets for 99.9% and 99.99%
- [ ] Explain a multi-window burn-rate alert
- [ ] Define RTO and RPO and match a DR strategy to them
- [ ] Draw a multi-region architecture and explain database failover

**Interview questions (short answers)**

1. **Logs vs metrics vs traces?** Logs record discrete events, metrics aggregate numbers over time, traces follow a single request across services as spans.
2. **What is structured logging?** Logging events with named, queryable properties (usually JSON) rather than free-text strings.
3. **What is the RED method?** Rate, Errors and Duration: the key signals for request-driven services.
4. **What is the USE method?** Utilisation, Saturation and Errors: the key signals for resources such as CPU, disks, pools and queues.
5. **Why avoid high-cardinality metric labels?** Each unique label combination is a separate time series, which explodes storage, memory and cost.
6. **How does distributed tracing work across services?** Each service creates spans and propagates trace context (W3C `traceparent`) in HTTP or message headers so spans join into one trace.
7. **Head vs tail sampling?** Head sampling decides at the start of a trace; tail sampling decides after it completes, so it can keep all errors and slow traces.
8. **What does "alert on symptoms, not causes" mean?** Page on user-visible problems (errors, latency), not internal indicators like CPU, which may be harmless.
9. **SLI vs SLO vs SLA?** SLI is the measurement, SLO is the internal target, SLA is the external contract with penalties.
10. **How much downtime does 99.9% allow per 30 days?** 43.2 minutes.
11. **What is an error budget?** The allowed unreliability (1 minus the SLO); spend it on releases and experiments, and slow down when it runs out.
12. **What is a burn-rate alert?** An alert on how fast the error budget is being consumed relative to the SLO window, typically with a long and a short window.
13. **What makes a postmortem blameless?** It focuses on system and process causes and improvements rather than individual fault, encouraging honest reporting.
14. **RTO vs RPO?** RTO is how long recovery may take; RPO is how much data loss (in time) is acceptable.
15. **Active-active vs active-passive?** Active-active serves traffic from all regions (near-zero RTO, needs conflict handling); active-passive keeps a standby that takes over on failover.
