# Microservices vs Monolith

How you split (or do not split) a system into deployable units shapes its scalability, its failure modes and how teams work. This page covers the monolith, the modular monolith and microservices, their trade-offs, finding service boundaries, data ownership, communication styles, the distributed monolith anti-pattern, operational costs, migrating with the strangler fig pattern, Conway's law, and how to choose.

## 1. Three Architectures

### 1.1 Monolith

One codebase, one deployable unit, usually one database.

```mermaid
graph LR
    U["Users"] --> LB["Load balancer"]
    LB --> M1["Claims app instance 1"]
    LB --> M2["Claims app instance 2"]
    M1 --> DB[("One database")]
    M2 --> DB
```

- All features (policies, claims, payments, notifications) live in one process and call each other in memory.
- Scales horizontally by running more identical instances (see Scalability: Vertical vs Horizontal).
- The problem is not "monolith" but **unstructured** monolith (a "big ball of mud") where everything depends on everything.

### 1.2 Modular monolith

One deployable unit, but internally split into **modules with strict boundaries**: each module owns its data (its own schema or tables), exposes a public API (interfaces, in-process events), and hides its internals.

```mermaid
graph TD
    subgraph App["Claims platform (single deployment)"]
        P["Policies module"]
        C["Claims module"]
        PAY["Payments module"]
        N["Notifications module"]
        C -->|"public interface"| P
        C -->|"in-process event"| PAY
        C -->|"in-process event"| N
    end
    App --> DB[("One database, schema per module")]
```

In .NET: one solution with a project per module, `internal` types, architecture tests (e.g. NetArchTest) enforcing that modules reference only each other's contracts, and separate `DbContext`s per module.

### 1.3 Microservices

Many small, **independently deployable** services, each owning one business capability and **its own data**, communicating over the network.

```mermaid
graph LR
    GW["API gateway"] --> PS["Policy service"]
    GW --> CS["Claims service"]
    GW --> PY["Payment service"]
    PS --> PDB[("Policy DB")]
    CS --> CDB[("Claims DB")]
    PY --> YDB[("Payments DB")]
    CS -->|"ClaimApproved event"| BUS["Message broker"]
    BUS --> PY
    BUS --> NS["Notification service"]
```

## 2. Pros and Cons

| Aspect | Monolith | Modular monolith | Microservices |
| --- | --- | --- | --- |
| Initial speed | Fastest | Fast | Slow (infrastructure first) |
| Deployment | One unit; all or nothing | One unit | Independent per service |
| Scaling | Whole app scales together | Whole app | Per service (scale only the hot part) |
| Fault isolation | A memory leak takes everything down | Same process | One service fails; others degrade gracefully (if designed for it) |
| Data consistency | ACID transactions everywhere | ACID (modules share a DB server) | Eventual consistency, sagas |
| Calls between parts | In-memory, nanoseconds | In-memory | Network: ms, can fail, need retries/timeouts |
| Debugging | Stack traces, one log | Same | Distributed tracing required |
| Testing | Simple end-to-end | Simple | Contract tests, environments, harder E2E |
| Tech diversity | One stack | One stack | Per service (often a cost, not a benefit) |
| Team autonomy | Low as team grows; merge conflicts, release trains | Medium; module ownership | High; team owns service end to end |
| Operational cost | Low | Low | High: many pipelines, dashboards, on-call |
| Refactoring boundaries | Easy | Easy-ish | Hard (APIs and data are distributed) |

```text
Latency cost of going over the network:
  In-process call                     ~ 0.0001 ms (100 ns)
  HTTP/gRPC call in same datacenter   ~ 1-5 ms (incl. serialisation)
  A request that fans out to 5 sequential services at 3 ms each = 15 ms added
  Availability: 5 services in series at 99.9% each = 0.999^5 ~ 99.5%
  Per 30-day month (720 h): 0.5% ~ 3.6 h downtime vs 0.1% ~ 0.72 h for a single service
```

## 3. Defining Service Boundaries

Wrong boundaries are the most expensive mistake: you end up with services that must always change and deploy together.

**By business capability**: what the business does, not technical layers.

| Good (capabilities) | Bad (technical layers / entities) |
| --- | --- |
| Policy administration, Claims intake, Adjudication, Payments, Notifications, Provider (hospital) network | "Database service", "Validation service", "Customer CRUD service" used by everyone |

**Bounded contexts (Domain-Driven Design)**: a boundary inside which a model and its language are consistent. "Claim" means a submitted request to the **Intake** context, a decision workflow to **Adjudication**, and a payable amount to **Payments**. Each context has its own model of the concept rather than one shared giant `Claim` class.

```mermaid
graph LR
    subgraph Intake["Claims intake context"]
        I1["Claim: documents, patient, hospital"]
    end
    subgraph Adj["Adjudication context"]
        A1["Claim: rules, decision, adjuster"]
    end
    subgraph Pay["Payments context"]
        P1["Payable: amount, bank, status"]
    end
    Intake -->|"ClaimSubmitted"| Adj
    Adj -->|"ClaimApproved"| Pay
```

**Heuristics for a good boundary:**

- High **cohesion** inside, low **coupling** across: most changes touch one service.
- It can do its main job **without synchronous calls** to others (owns or caches the data it needs).
- It maps to **one team** that can own it.
- It has a clear, small API and publishes meaningful domain events.
- Different scaling, availability or security needs (e.g. payments under PCI-style controls) can justify a split.

Signs of wrong boundaries: chatty calls between two services for every request, shared tables, coordinated releases, a change request that always needs three teams.

## 4. Data Ownership: Database per Service

Each service **owns its data**; others access it only through the service's API or events. Never share tables between services.

```mermaid
graph TD
    CS["Claims service"] --> CDB[("Claims DB")]
    PS["Policy service"] --> PDB[("Policy DB")]
    CS -.->|"no direct access"| PDB
    PS -->|"PolicyUpdated events"| CS
    CS --> CACHE[("Local copy: policy summary")]
```

"Database per service" can mean separate servers, separate databases on one server, or separate schemas with enforced permissions. The rule is **logical ownership**, not necessarily separate hardware.

**Consequences and patterns:**

| Problem | Pattern |
| --- | --- |
| Need another service's data for a query | API call, or keep a **local read-only copy** updated by events (data replication via events) |
| Transaction spanning services | **Saga** with compensating actions; **outbox** to publish events reliably (see Distributed Transactions: Saga & Outbox) |
| Reports across all data | Stream events/CDC to a data warehouse or lake; never join across service databases at runtime |
| Queries combining services | API composition in a gateway/BFF, or CQRS read model (see Event-Driven Architecture, CQRS & Event Sourcing) |
| Unique constraints across services | Make one service the owner of that rule |

## 5. Communication Styles

| Style | Examples | Use when | Watch out for |
| --- | --- | --- | --- |
| Synchronous request/response | HTTP/REST, gRPC | Caller needs the answer now (validate policy during submission), queries | Temporal coupling: if the callee is down, the caller fails. Use timeouts, retries, circuit breakers (see Resilience Patterns) |
| Asynchronous messaging (commands) | Service Bus queue, RabbitMQ | Work that can happen later, load levelling | Eventual consistency, duplicates |
| Asynchronous events (pub/sub) | Service Bus topics, Kafka, Event Grid | Notify interested services of facts (`ClaimApproved`) without knowing them | Event schema versioning, ordering, tracing |

**REST vs gRPC** internally: gRPC (HTTP/2, Protobuf) is faster and strongly typed with code generation, good for service-to-service; REST/JSON is universal and easy to debug, good for public and browser-facing APIs (see "gRPC Services" in the Web API section and API Design for Scale).

**Prefer events for cross-service side effects.** A claims service that synchronously calls fraud, payments, notifications and audit on every approval is fragile: any one being down blocks approval.

```mermaid
sequenceDiagram
    participant U as Adjuster UI
    participant C as Claims service
    participant P as Policy service
    participant B as Service Bus
    participant Pay as Payment service
    participant N as Notification service
    U->>C: approve claim 1007
    C->>P: gRPC: coverage remaining for POL-1001?
    P-->>C: 175000 remaining
    C->>C: save approval + outbox (one transaction)
    C-->>U: 200 Approved
    C->>B: publish ClaimApproved (from outbox)
    B->>Pay: ClaimApproved
    B->>N: ClaimApproved
```

## 6. The Distributed Monolith Anti-Pattern

A **distributed monolith** has the costs of microservices and none of the benefits: services are separately deployed but tightly coupled.

Symptoms:

- Services **must be deployed together** or in a specific order.
- **Shared database** tables written by several services.
- Long **synchronous call chains** (A calls B calls C calls D for one user request).
- A **shared library of domain models** that every service must upgrade in lockstep.
- One service's outage cascades to all.
- Teams cannot release without coordinating with other teams.

```mermaid
graph LR
    A["Order service"] -->|"sync"| B["Claims service"]
    B -->|"sync"| C["Policy service"]
    C -->|"sync"| D["Customer service"]
    A --> SDB[("Shared database")]
    B --> SDB
    C --> SDB
    D --> SDB
```

Fixes: merge services that always change together, give each service its own data, replace sync chains with events and local data copies, version APIs and events with backward compatibility, keep shared libraries to technical concerns (logging, auth) rather than domain models.

## 7. Operational Cost

Microservices move complexity from code into **operations**. Each service needs:

| Area | What you need |
| --- | --- |
| Deployment | CI/CD pipeline per service, container images, Kubernetes (AKS) or Azure Container Apps, infrastructure as code, versioned APIs, backward-compatible releases |
| Service discovery and routing | DNS/Kubernetes services, API gateway (Azure API Management, YARP, Envoy), maybe a service mesh for mTLS and retries |
| Observability | Centralised logs, metrics, **distributed tracing** with correlation IDs (OpenTelemetry, Application Insights), dashboards and alerts per service (see Observability & Reliability) |
| Resilience | Timeouts, retries with backoff, circuit breakers, bulkheads, idempotency (Polly / `Microsoft.Extensions.Http.Resilience`) |
| Testing | Unit + integration per service, **consumer-driven contract tests** (Pact), a few end-to-end smoke tests, ephemeral environments |
| Security | Service-to-service auth (managed identities, mTLS, JWT), secrets management, network policies |
| Data | Backups, migrations and schema evolution per database; event schema registry |
| People | On-call rotation per service or team; platform team to provide paved roads |

```text
Rough overhead per service (illustrative, varies widely):
  1 pipeline, 1 repo/folder, 1 dashboard, 3-5 alerts, 1 database, 1 runbook
  30 services -> 30 pipelines, ~120 alerts, 30 databases to back up and migrate
  Without platform automation this consumes several engineers full-time.
```

## 8. Migrating with the Strangler Fig Pattern

Big-bang rewrites usually fail. The **strangler fig** pattern grows the new system around the old one and moves functionality piece by piece.

```mermaid
graph LR
    U["Clients"] --> F["Facade / API gateway (YARP, APIM, Front Door)"]
    F -->|"/api/notifications"| NS["New notification service"]
    F -->|"/api/payments"| PS["New payment service"]
    F -->|"everything else"| M["Legacy monolith"]
```

Steps:

1. Put a **routing facade** (gateway or reverse proxy such as YARP) in front of the monolith. Nothing changes for clients.
2. Pick a **low-risk, well-bounded** capability with clear value (notifications, document processing) or one that needs independent scaling.
3. Build it as a new service with **its own data**. Sync data with events or CDC from the monolith during transition (an **anti-corruption layer** translates between old and new models).
4. Route traffic for that capability to the new service; use feature flags or a percentage rollout; keep a rollback path.
5. Remove the old code from the monolith. Repeat.

Often the best first step is **modularising the monolith** in place; well-separated modules are cheap to extract later, while extracting from a big ball of mud is slow.

## 9. Team Topology and Conway's Law

**Conway's law**: organisations design systems that mirror their communication structure. Three teams building a compiler get a three-pass compiler.

- **Inverse Conway manoeuvre**: shape teams to match the architecture you want. If you want independent Claims, Policy and Payments services, create stream-aligned teams owning each end to end.
- Microservices pay off when **many teams** would otherwise step on each other in one codebase. With one team of 6, microservices mostly add overhead.
- **Team Topologies** vocabulary: stream-aligned teams (own a business flow), platform teams (provide paved-road infrastructure), enabling teams (coaching), complicated-subsystem teams (deep specialism).
- Rule of thumb: a service should be owned by **exactly one team**; a team may own several services. Avoid services nobody owns.

## 10. When to Choose Which

| Situation | Recommended |
| --- | --- |
| Startup / new product, unclear domain, 1 to 2 teams | **Monolith or modular monolith** |
| Growing product, domain becoming clear, 2 to 5 teams | **Modular monolith**, extract a few services where justified |
| Many teams (e.g. 50+ engineers) blocked by shared releases | **Microservices** along bounded contexts |
| One component has very different scaling (OCR workers, video transcoding) | Extract that component as a service or worker, keep the rest together |
| Strict isolation needs (payments, PII vault, compliance) | Separate service with its own security boundary |
| Low operational maturity (no CI/CD, no tracing, no containers) | **Not** microservices yet; build the platform first |
| Need strong consistency across most operations | Monolith / modular monolith |
| Legacy monolith slowing delivery | Modularise, then **strangler fig** extraction |

**For the health insurance claims platform** (see Design a Health Insurance Claims Platform): a reasonable path is a modular monolith (Policies, Claims, Adjudication, Payments, Providers, Notifications modules) plus separate **workers** for document OCR and virus scanning that scale independently, with events via Service Bus. Extract Payments and Notifications as services when team size or compliance requires it.

In .NET, **.NET Aspire** makes building and running multiple services locally much easier (orchestration, service discovery, OpenTelemetry dashboards, resource wiring for Redis, SQL, Service Bus). See "Microservices with .NET Aspire" in the Web API section.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Microservices are an organisational scaling tool first; they trade code complexity for operational and distributed-systems complexity.
- A modular monolith gives most of the structure with none of the network costs and is the right default for most teams.
- Draw boundaries around business capabilities and bounded contexts, not technical layers or entities.
- Each service owns its data; share via APIs and events, never shared tables.
- Prefer async events for cross-service side effects; use sync calls only when the answer is needed now, with timeouts and circuit breakers.
- A distributed monolith (lockstep deploys, shared DB, sync chains) is the worst of both worlds.
- Migrate incrementally with the strangler fig pattern behind a routing facade.
- Conway's law: align team structure with service boundaries.

**Cheat sheet**

```text
Monolith          -> 1 deploy, 1 DB, in-memory calls, ACID, simplest ops
Modular monolith  -> 1 deploy, enforced modules, schema per module, easy to split later
Microservices     -> N deploys, DB per service, network calls, events, sagas, heavy ops
Boundaries        -> business capability / bounded context; 1 team per service
Data              -> own your data; share via API, events, local read copies; reports via warehouse
Comms             -> sync (REST/gRPC) for queries needing answers now; async events for side effects
Availability      -> chain of 5 x 99.9% ~ 99.5%
Anti-pattern      -> distributed monolith: shared DB, lockstep deploys, sync chains
Migration         -> strangler fig: facade, extract one capability, route, delete old code
Prerequisites     -> CI/CD, containers, tracing, centralised logs, resilience policies
```

**Checklist**

- [ ] Draw monolith, modular monolith and microservices architectures
- [ ] Produce a pros/cons table from memory
- [ ] Identify bounded contexts for a claims platform
- [ ] Explain database per service and how to query across services
- [ ] Choose between sync and async communication for a given interaction
- [ ] List distributed monolith symptoms and fixes
- [ ] List the operational capabilities microservices require
- [ ] Explain the strangler fig migration steps
- [ ] Explain Conway's law and the inverse Conway manoeuvre
- [ ] Recommend an architecture for a given team size and domain

**Interview questions (short answers)**

1. **What is a microservice?** A small, independently deployable service owning one business capability and its own data, communicating over the network.
2. **What is a modular monolith?** A single deployable application split into strongly bounded modules with their own data and public interfaces.
3. **Main benefits of microservices?** Independent deployment and scaling, fault isolation, and team autonomy at large organisational scale.
4. **Main costs?** Network latency and failures, eventual consistency, distributed tracing/testing complexity, and much higher operational overhead.
5. **How do you define service boundaries?** Around business capabilities and DDD bounded contexts, aiming for high cohesion, low coupling and one owning team.
6. **Why database per service?** To keep services independently deployable and changeable; shared tables couple schemas and releases.
7. **How do you handle a transaction across services?** Use a saga of local transactions with compensating actions, publishing events reliably via an outbox.
8. **Sync or async between services?** Sync when the caller needs the answer immediately; async events for side effects and to avoid temporal coupling.
9. **What is a distributed monolith?** Separately deployed services that are tightly coupled (shared DB, lockstep deploys, sync chains), combining the downsides of both styles.
10. **What is the strangler fig pattern?** Incrementally replacing parts of a legacy system by routing specific functionality to new services behind a facade until the old system can be retired.
11. **What is Conway's law?** System designs mirror the communication structure of the organisation that builds them.
12. **When would you not use microservices?** Small teams, unclear domains, low operational maturity, or a need for strong consistency across most operations.
13. **How do you query data owned by several services?** API composition, a CQRS read model built from events, or a data warehouse for reporting.
14. **How do you test microservices?** Unit and integration tests per service, consumer-driven contract tests between services, and a small set of end-to-end tests.
15. **What does .NET Aspire help with?** Local orchestration of multi-service apps, service discovery, configuration of dependencies, and built-in OpenTelemetry dashboards.
