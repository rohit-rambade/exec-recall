# Functional vs Non-Functional Requirements

Functional requirements say what the system does; non-functional requirements say how well it must do it. This page covers how to gather and scope functional requirements, the main non-functional requirements and how each one drives design decisions, SLA vs SLO vs SLI, the availability "nines", availability of components in series and in parallel, and error budgets.

## 1. Two Kinds of Requirements

| | Functional requirements (FRs) | Non-functional requirements (NFRs) |
| --- | --- | --- |
| Answers | What does the system do? | How well, how fast, how reliably, at what cost? |
| Form | Features, use cases, user stories | Measurable qualities and constraints |
| Example (claims platform) | "A hospital can submit a claim with documents" | "Submission p99 < 500 ms; 99.95% available; no acknowledged claim is ever lost" |
| Verified by | Functional tests, acceptance tests | Load tests, chaos tests, monitoring, audits |
| Drives | APIs, data model, workflows | Architecture: replication, caching, partitioning, regions, consistency |

In interviews, FRs define **scope** and NFRs define **architecture**. Two systems with identical features (a claims app for 50 users vs for 50 million) look completely different because of NFRs.

## 2. Functional Requirements and How to Scope Them

### 2.1 Gathering them

Ask who the actors are and what each must accomplish.

**Claims platform example**

| Actor | Core actions |
| --- | --- |
| Member | View policy, submit a reimbursement claim, upload documents, track status |
| Hospital | Request cashless pre-authorisation, submit claims, upload bills |
| Adjudicator | Review claims, request more information, approve/reject, set payable amount |
| Finance system | Receive approved claims for payment, report payment status |
| Admin | Manage hospitals, products, rules |

### 2.2 Scoping them

A 45-minute interview can cover 3–5 core features. Prioritise and state the rest as out of scope.

```text
In scope (core):
  1. Submit claim with documents (member or hospital)
  2. Track claim status
  3. Adjudicate claim (approve / reject / query)
  4. Notify member and hospital on status change
Out of scope (explicitly):
  Policy purchase and renewal, premium billing, fraud ML models,
  analytics dashboards, admin UI, internationalisation
```

**Scoping techniques**

- **Core vs supporting:** which feature does the product die without? Do those first.
- **Read vs write paths:** make sure you have at least one of each.
- **MVP framing:** "For the first version I'd ship X; Y and Z come later."
- **User stories:** "As a hospital, I can upload up to 10 documents per claim so that adjudication can start."
- **Edge behaviour:** duplicates, retries, cancellations, limits (max file size, max documents).

## 3. Non-Functional Requirements

### 3.1 Overview and design impact

| NFR | Definition | Typical target | Design decisions it drives |
| --- | --- | --- | --- |
| Scalability | Handle growth by adding resources | 10x users in 2 years | Stateless services, horizontal scaling, sharding, queues, partition keys |
| Availability | Fraction of time the system serves requests successfully | 99.9%–99.99% | Redundancy, multi-AZ/region, health checks, failover, no SPOFs |
| Reliability | Correct behaviour over time, including under faults | No data corruption; retries safe | Idempotency, transactions, validation, retries with backoff, testing |
| Latency | Time to respond to a request | p99 < 200 ms for reads | Caching, CDN, indexes, async processing, data locality, fewer hops |
| Throughput | Work completed per unit time | 5K writes/s | Batching, partitioning, parallelism, efficient storage engines |
| Consistency | Readers see up-to-date, agreed data | Strong for balances; eventual for feeds | Choice of DB, replication mode, transactions, read-your-writes routing |
| Durability | Acknowledged data is never lost | Zero loss of acknowledged claims | Synchronous replication, WAL, backups, geo-redundant storage |
| Maintainability | Ease of change, operation and understanding | Deploy daily; new dev productive in a week | Modularity, clear boundaries, observability, automation, simplicity |
| Security | Confidentiality, integrity, access control | Encrypt PHI; least privilege; audit | AuthN/AuthZ, encryption at rest/in transit, network isolation, audit logs |
| Cost | Total spend to build and run | Within budget per transaction | Right-sizing, managed services, storage tiering, autoscaling, reserved capacity |

Other NFRs worth naming when relevant: **observability**, **compliance** (HIPAA, GDPR, local insurance regulation), **portability**, **accessibility**, **data residency**.

### 3.2 Each NFR in more detail

**Scalability.** Specify which dimension grows: users, requests, data size, or number of tenants. "Support 10x claims volume without redesign" leads to a partition key (policy or member ID) chosen from day one even if you start with one database.

**Availability.** Expressed as a percentage over a period. Requires removing single points of failure. Higher targets get very expensive: going from 99.9% to 99.99% usually means multi-zone everything, automated failover and careful deployments; 99.999% usually means multi-region active-active.

**Reliability.** Availability says "it answered"; reliability says "it answered correctly". A system that returns 200 OK while silently dropping claims is available but not reliable. Drives idempotency keys, exactly-once *effects*, reconciliation jobs and validation.

**Latency.** Always state percentiles (p50, p95, p99), not averages. Averages hide the slow tail that users notice. In fan-out systems, tail latency compounds: if one request calls 100 backends, p99 of each becomes typical for the whole (see "Latency, Throughput & Performance").

**Throughput.** Requests/s, messages/s, MB/s. Often traded against latency: batching raises throughput but adds delay.

**Consistency.** Decide per data type. Claim approval status and payment amounts need strong consistency; a "claims processed today" counter can be eventually consistent. See "CAP Theorem & PACELC" and "Consistency Models".

**Durability.** The system never loses acknowledged writes. Achieved with write-ahead logs, synchronous replication to at least one other node or zone before acknowledging, backups with tested restore, and geo-redundant object storage. Measured with RPO (Recovery Point Objective: how much data you can lose) and RTO (Recovery Time Objective: how long recovery may take).

**Maintainability.** Hard to quantify but decisive over years. Favour simple, well-understood components; a monolith with clean modules may beat ten microservices for a small team (see "Microservices vs Monolith").

**Security.** Authentication (Entra ID, OAuth 2.0/OIDC), authorisation (roles, policies, row-level), encryption (TLS 1.2+, encryption at rest, Key Vault for keys), network controls (private endpoints, WAF), audit logging, data minimisation. Health data adds strict access logging and retention rules. See "Security in System Design".

**Cost.** Every nine, every region and every replica costs money. Mention cost explicitly: "Archive documents after 90 days to reduce storage cost by an order of magnitude", "Use serverless for a spiky, low-volume workload".

### 3.3 NFRs conflict

| Conflict | Example | Typical resolution |
| --- | --- | --- |
| Consistency vs availability/latency | Cross-region strong consistency adds a round trip to every write | Strong within a region, async across regions; strong only where needed |
| Latency vs cost | Caching everything in memory, many regions | Cache the hot set; CDN for static content |
| Availability vs cost | Active-active multi-region | Active-passive with a tested failover for most systems |
| Security vs usability | MFA on every action | Step-up authentication for sensitive operations |
| Throughput vs latency | Batching writes | Small batches with a time cap (e.g. 100 items or 50 ms) |
| Maintainability vs performance | Hand-tuned SQL and custom protocols | Optimise only measured hot paths |

### 3.4 Writing measurable NFRs

Bad: "The system should be fast and highly available."

Good:

```text
- Claim status API: p99 latency < 300 ms at 50 req/s peak.
- Claim submission: 99.95% monthly availability; no acknowledged claim lost (RPO = 0 for claims).
- Region failure: recover within 1 hour (RTO = 1 h), lose at most 5 minutes of documents (RPO = 5 min).
- Documents encrypted at rest and in transit; every access to a claim is audit-logged.
- Support 3x month-end peak without manual intervention.
```

## 4. SLA vs SLO vs SLI

| Term | What it is | Who sets it | Example |
| --- | --- | --- | --- |
| **SLI** (Service Level Indicator) | A measured metric of service behaviour | Engineering | % of claim-status requests that succeed in under 300 ms, measured at the load balancer |
| **SLO** (Service Level Objective) | Internal target for an SLI over a window | Engineering + product | 99.9% of status requests succeed in < 300 ms over 30 days |
| **SLA** (Service Level Agreement) | External contract with consequences if missed | Business / legal with customers | 99.5% monthly availability, else service credits to partner hospitals |

```mermaid
graph LR
    SLI["SLI: what we measure"] --> SLO["SLO: what we aim for"]
    SLO --> SLA["SLA: what we promise, with penalties"]
```

**Rules of thumb**

- SLA is **looser** than the SLO, so you breach the internal objective (and react) before you breach the contract.
- Good SLIs are ratios of good events to total events: `successful requests / total requests`, `requests under 300 ms / total requests`.
- Measure SLIs as close to the user as practical (load balancer, synthetic probes, client telemetry), not only inside the service.
- Have few SLOs per service (availability, latency, maybe freshness or durability), tied to user experience.
- Cloud provider SLAs are building blocks, not guarantees of your SLA; your system's availability is a combination of all dependencies (see section 6).

**Example SLO set for the claims platform**

| SLI | SLO (30-day window) |
| --- | --- |
| Claim submission success rate | 99.95% |
| Claim status read latency | 99% under 300 ms |
| Document upload success rate | 99.9% |
| Notification delivered within 5 min of status change | 99% |
| Approved claims sent to finance within 1 h | 99.9% |

## 5. The Nines: Availability and Allowed Downtime

```text
Availability = uptime / (uptime + downtime)
Allowed downtime = (1 - availability) x period
Year = 365 x 24 = 8,760 h ; 30-day month = 720 h ; week = 168 h
```

| Availability | Per year | Per 30-day month | Per week |
| --- | --- | --- | --- |
| 90% | 36.5 days | 3 days (72 h) | 16.8 h |
| 95% | 18.25 days | 36 h | 8.4 h |
| 99% | 3.65 days (87.6 h) | 7.2 h | 1.68 h |
| 99.5% | 1.83 days (43.8 h) | 3.6 h | 50.4 min |
| 99.9% | 8.76 h | 43.2 min | 10.1 min |
| 99.95% | 4.38 h | 21.6 min | 5.04 min |
| 99.99% | 52.56 min | 4.32 min | 1.01 min |
| 99.999% | 5.26 min | 25.9 s | 6.05 s |

```text
Working:
99.9%   : 0.001   x 8,760 h = 8.76 h          ; 0.001   x 720 h = 0.72 h  = 43.2 min
99.99%  : 0.0001  x 8,760 h = 0.876 h = 52.56 min ; 0.0001 x 720 h = 4.32 min
99.999% : 0.00001 x 8,760 h = 0.0876 h = 5.256 min ; 0.00001 x 720 h = 0.432 min = 25.9 s
```

**What each level feels like**

- **99%**: one bad day per quarter. Acceptable for internal batch tools.
- **99.9%**: about 43 minutes a month. Typical for many business applications with a single region and redundancy within it.
- **99.99%**: about 4 minutes a month. Requires automated failover; a single manual deployment mistake can use the whole month's budget.
- **99.999%**: about 26 seconds a month. Multi-region, automated everything; rarely justified outside telecoms, payments core and similar.

Planned maintenance usually counts against availability unless the SLA excludes it; design for zero-downtime deployments (rolling, blue-green, canary).

## 6. Availability in Series and in Parallel

### 6.1 Series (all components must work)

If a request passes through components A, B and C and each must be up:

```text
A_total = A x B x C
```

```mermaid
graph LR
    U["User"] --> LB["LB 99.99%"]
    LB --> API["API 99.9%"]
    API --> DB[("DB 99.95%")]
```

```text
A_total = 0.9999 x 0.999 x 0.9995
        = 0.9999 x 0.9985005
        = 0.99840065 ~ 99.84%
Downtime/year = 0.0016 x 8,760 h ~ 14.0 h
```

**Series availability is always lower than the weakest component.** Every extra synchronous dependency lowers the total. Ten dependencies at 99.9% each give 0.999^10 ≈ 99.0%.

### 6.2 Parallel (any one component is enough)

If redundant instances can each serve the request on their own (and failover is automatic):

```text
A_total = 1 - (1 - A)^n        (n independent replicas)
```

```text
Two instances at 99%    : 1 - (0.01)^2  = 1 - 0.0001   = 99.99%
Two instances at 99.9%  : 1 - (0.001)^2 = 1 - 0.000001 = 99.9999%
Three instances at 99%  : 1 - (0.01)^3  = 1 - 0.000001 = 99.9999%
```

```mermaid
graph LR
    LB["Load balancer"] --> A1["API instance 1: 99.5%"]
    LB --> A2["API instance 2: 99.5%"]
```

### 6.3 Combined example

```text
LB 99.99%  ->  2 API instances at 99.5% in parallel  ->  DB 99.95%

API tier  = 1 - (1 - 0.995)^2 = 1 - 0.000025 = 0.999975
Total     = 0.9999 x 0.999975 x 0.9995
          = 0.999875 x 0.9995
          = 0.99937506 ~ 99.94%
Downtime/year = 0.000625 x 8,760 h ~ 5.5 h
```

The database is now the weakest link. Next step: zone-redundant database with automatic failover.

**Caveats**

- The parallel formula assumes **independent failures**. Instances in the same zone, sharing a bad deployment, a config error or the same database, fail together. Real availability is lower than the formula.
- Failover is not instant; detection and switch-over time counts as downtime.
- Soft dependencies (recommendations, analytics) should not be in series: call them with timeouts and degrade gracefully.
- Async dependencies behind a queue are not in series for the user-facing path: if the notification service is down, claims are still accepted.

## 7. Error Budgets

An **error budget** is the amount of unreliability your SLO allows: `1 - SLO`.

```text
SLO 99.9% over 30 days -> error budget = 0.1% of the window
  Time-based    : 0.001 x 43,200 min = 43.2 min of downtime
  Request-based : 10,000,000 requests/month x 0.001 = 10,000 failed requests allowed
```

**How teams use it**

| Budget state | Policy |
| --- | --- |
| Plenty left | Ship features, run experiments, do risky migrations |
| Burning fast (burn-rate alert) | Investigate; slow down risky changes |
| Exhausted | Freeze non-critical releases; work on reliability until the window recovers |

**Burn rate** = how fast you are consuming the budget relative to plan. A burn rate of 1 uses exactly the budget over the window; a burn rate of 14.4 sustained for 1 hour consumes 2% of a 30-day budget (14.4 x 1 h / 720 h = 2%), a common fast-burn alert threshold.

Error budgets turn the "move fast vs be stable" argument into a number both product and engineering accept. Aiming for 100% is wrong: it is impossible, and the cost of each extra nine rises steeply while users often cannot tell the difference (their own network is less reliable than 99.99%).

## 8. Requirements in the Interview

```text
Functional (3-5 core, plus out of scope)
Non-functional:
  Scale       : DAU, QPS, data size, growth
  Availability: target nines; which operations matter most
  Latency     : p99 for key reads and writes
  Consistency : where strong is required, where eventual is fine
  Durability  : can we lose anything? RPO/RTO
  Security    : sensitive data, compliance
  Cost        : any budget constraints
```

Then connect each NFR to a design element as you draw: "99.95% for submissions, so the API runs in three zones and the database is zone-redundant; notifications are async so their outages don't affect submission availability."

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- FRs define what to build and set scope; NFRs define the architecture.
- Scope 3–5 core features and say what is out of scope.
- Make NFRs measurable: percentiles, percentages, time windows, RPO/RTO.
- Decide consistency and durability per data type, not globally.
- SLI is the measurement, SLO the target, SLA the contract; SLA is looser than SLO.
- Series availability multiplies and falls; parallel redundancy raises it if failures are independent.
- Every synchronous dependency is in series; push non-critical work behind queues.
- Error budgets balance feature velocity against reliability.

**Cheat sheet**

```text
FR = what ; NFR = how well (scale, availability, reliability, latency,
throughput, consistency, durability, maintainability, security, cost)
SLI = measured ratio ; SLO = internal target ; SLA = contract (looser than SLO)
Downtime = (1 - A) x period ; year = 8,760 h ; month = 720 h
99%    3.65 d/yr   7.2 h/mo
99.9%  8.76 h/yr   43.2 min/mo
99.95% 4.38 h/yr   21.6 min/mo
99.99% 52.6 min/yr 4.32 min/mo
99.999% 5.26 min/yr 25.9 s/mo
Series:   A = A1 x A2 x ... (lower than weakest)
Parallel: A = 1 - (1 - A)^n (assumes independent failures)
Error budget = 1 - SLO ; burn rate 1 = exactly on budget
RPO = data you can lose ; RTO = time to recover
```

**Checklist**

- [ ] List actors and core FRs for a given prompt and state out-of-scope items
- [ ] Name ten NFRs and a design decision each one drives
- [ ] Write NFRs with percentiles, percentages and windows
- [ ] Explain SLI, SLO and SLA with one example of each
- [ ] Compute downtime per year and month for 99.9%, 99.99% and 99.999%
- [ ] Compute series and parallel availability for a three-tier system
- [ ] Explain why the parallel formula overestimates real availability
- [ ] Define an error budget and how teams act on it
- [ ] Explain RPO and RTO

**Interview questions (short answers)**

1. **Functional vs non-functional requirement?** Functional describes behaviour (submit a claim); non-functional describes qualities (99.95% available, p99 < 300 ms).
2. **Why do NFRs matter more for architecture?** The same features at different scale, latency and availability targets need completely different designs.
3. **Availability vs reliability?** Availability is answering; reliability is answering correctly over time without data loss or corruption.
4. **Why use p99 rather than average latency?** Averages hide slow outliers; p99 reflects what a meaningful share of users experience.
5. **SLA vs SLO vs SLI?** SLI is the measured metric, SLO the internal target, SLA the external contract with penalties.
6. **Why should the SLA be looser than the SLO?** So you detect and fix problems before breaching the contract.
7. **How much downtime is 99.99% per year?** About 52.6 minutes (about 4.3 minutes per month).
8. **What is the availability of three components in series at 99.9% each?** 0.999^3 ≈ 99.7%.
9. **Two redundant instances at 99% each?** 1 − 0.01² = 99.99%, assuming independent failures and instant failover.
10. **Why is real redundancy worse than the formula?** Correlated failures (same zone, bad deploy, shared dependency) and failover time.
11. **What is an error budget?** The allowed unreliability, 1 − SLO; used to decide when to ship and when to focus on reliability.
12. **What are RPO and RTO?** RPO is the maximum acceptable data loss window; RTO is the maximum acceptable time to restore service.
13. **How do you improve availability without adding nines to every component?** Add redundancy, remove synchronous dependencies, degrade gracefully and move non-critical work behind queues.
14. **Which consistency would you require for claim approval vs a dashboard counter?** Strong for approval status and payable amount; eventual for the dashboard counter.
15. **Why not target 100% availability?** It is impossible, costs rise steeply per nine, and users cannot perceive the difference beyond their own network's reliability.
