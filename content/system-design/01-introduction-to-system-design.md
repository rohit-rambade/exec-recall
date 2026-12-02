# Introduction to System Design

System design is the work of deciding how the parts of a software system fit together so it meets its functional needs and keeps working as users, data and traffic grow. This page explains what system design is, how high-level and low-level design differ, why companies interview on it, how a system typically evolves from one server to global scale, the core vocabulary, and how this section is organised.

## 1. What System Design Is

A **system** is a set of components (clients, servers, databases, caches, queues, storage, third-party services) that together deliver a product. **System design** is choosing those components, how they talk to each other, where data lives, and how the whole thing behaves under load and failure.

It answers questions such as:

- Where is the data stored, and how is it split across machines?
- How do requests reach the right server, and what happens when a server dies?
- What can be stale for a few seconds, and what must always be correct?
- How much will it cost, and how many people can operate it?

**Design is about trade-offs, not "the right answer".** Almost every decision buys one property at the cost of another:

| You gain | You usually pay with |
| --- | --- |
| Lower latency (caching, replicas near users) | Staleness, invalidation complexity, cost |
| Higher availability (replicas, multi-region) | Weaker consistency, more moving parts, cost |
| Strong consistency (single leader, transactions) | Latency, lower availability during partitions |
| Horizontal scalability (sharding, microservices) | Operational complexity, cross-shard queries |
| Simplicity (monolith, one database) | Ceiling on scale and team independence |

A good designer states the requirements, picks the simplest design that meets them, and explains what was traded away and why.

**Concrete example used throughout this section:** a health insurance claims platform. Hospitals and members submit claims with documents, adjudicators approve or reject them, and payments go out. It is a realistic mix of strong-consistency needs (payments, approval status), read-heavy traffic (status lookups), large files (medical documents), and integration with external systems.

## 2. High-Level Design vs Low-Level Design

| Aspect | High-level design (HLD) | Low-level design (LLD) |
| --- | --- | --- |
| Question | What are the components and how do they interact? | How is each component built internally? |
| Artifacts | Architecture diagrams, data flow, API contracts, data stores, capacity estimates | Class diagrams, interfaces, design patterns, DB schemas, algorithms, sequence diagrams per use case |
| Concerns | Scalability, availability, consistency, latency, cost, failure modes | Readability, extensibility, SOLID, correctness, testability |
| Example | "Claims API behind a load balancer, Azure SQL for claims, Blob Storage for documents, Service Bus for adjudication events" | "`ClaimService` uses a `IClaimRepository`; state machine for claim status; Strategy pattern for adjudication rules" |
| Interview style | "Design a URL shortener / chat / news feed" | "Design a parking lot / elevator / LRU cache in code" |
| Typical audience | Architects, senior engineers, tech leads | Developers implementing a module |

The two meet at the boundaries: an API contract or a table schema is decided in HLD and refined in LLD. This section focuses on **HLD**; the Design Patterns in C# and Data Structures & Algorithms sections on this site cover much of LLD.

```mermaid
graph LR
    REQ["Requirements"] --> HLD["High-level design: components, data flow"]
    HLD --> LLD["Low-level design: classes, schemas, algorithms"]
    LLD --> CODE["Code"]
    CODE --> OPS["Run, observe, scale"]
    OPS --> REQ
```

## 3. Why Companies Interview on System Design

Coding interviews test whether you can write correct code for a small, well-defined problem. System design interviews test whether you can be trusted with a **large, ambiguous problem**. They are standard for mid-level and above, and dominant for senior, staff and architect roles.

| What they want to see | Why it matters on the job |
| --- | --- |
| You clarify before building | Real requirements are vague; wrong assumptions waste months |
| You know the building blocks | Load balancers, caches, queues, replication, sharding are everyday tools |
| You reason with numbers | "Will this fit on one machine?" needs an estimate, not a feeling |
| You discuss trade-offs | Every senior decision is a trade-off that others must understand |
| You find bottlenecks and failure modes | Production outages come from the parts nobody thought about |
| You communicate clearly | Designs are built by teams; a design nobody understands fails |

There is no single correct answer. Two candidates can propose different architectures and both pass, if each can justify the choices against the requirements. See "How to Approach a System Design Interview" for the step-by-step framework.

## 4. Evolution of a System: From One Server to Global Scale

Most systems do not start distributed. They grow in stages, and each stage fixes the bottleneck of the previous one. Knowing this sequence is the backbone of most interview answers: start simple, find the bottleneck, add the next piece.

### Stage 1: Single server

Everything on one machine: web app, database, files. DNS points the domain at that server's IP.

```mermaid
graph LR
    U["Users"] --> DNS["DNS"]
    U --> S["Single server: web app + DB + files"]
```

- **Good for:** prototypes, internal tools, the first few hundred users.
- **Breaks when:** CPU/RAM is exhausted, or the one machine fails (no redundancy at all). The app and database also compete for the same resources.

### Stage 2: Separate the database

Move the database to its own server (or a managed service such as Azure SQL, Amazon RDS, PostgreSQL on a managed host). Web and data tiers can now be sized and scaled independently.

```mermaid
graph LR
    U["Users"] --> WEB["Web server"]
    WEB --> DB[("Database server")]
```

- **Gain:** independent scaling; the database gets dedicated memory for its buffer cache.
- **Still breaks when:** the single web server is overloaded or dies.

### Stage 3: Load balancer + multiple web servers

Put a load balancer in front of several identical, **stateless** web servers. Session state moves out of the web server (to Redis or a signed token), so any server can handle any request.

```mermaid
graph LR
    U["Users"] --> LB["Load balancer"]
    LB --> W1["Web 1"]
    LB --> W2["Web 2"]
    LB --> W3["Web 3"]
    W1 --> DB[("Database")]
    W2 --> DB
    W3 --> DB
```

- **Gain:** horizontal scaling of the web tier and no single web server failure takes the site down.
- **Tools:** Azure Application Gateway, Azure Load Balancer, Azure Front Door, AWS ALB/NLB, NGINX, HAProxy, Envoy.
- **Still breaks when:** the database becomes the bottleneck, which is usually next.

### Stage 4: Cache + CDN

Most traffic is reads. A **cache** (Redis, Azure Cache for Redis) keeps hot data in memory so most reads never reach the database. A **CDN** (Azure Front Door, Cloudflare, CloudFront, Akamai) serves static assets and cacheable responses from edge locations close to users.

```mermaid
graph LR
    U["Users"] --> CDN["CDN: static files"]
    U --> LB["Load balancer"]
    LB --> W1["Web 1"]
    LB --> W2["Web 2"]
    W1 --> C[("Cache: Redis")]
    W2 --> C
    W1 --> DB[("Database")]
    W2 --> DB
```

- **Gain:** large drop in database load and user latency. A cache hit is sub-millisecond on the server side; a CDN hit avoids a trip to your region entirely.
- **Cost:** staleness and invalidation. See "Caching" and "Content Delivery Networks (CDN)".

### Stage 5: Database replication

Add **read replicas**. Writes go to the primary; reads that can tolerate slight lag go to replicas. Replicas also provide failover if the primary dies.

```mermaid
graph LR
    LB["Load balancer"] --> W["Web servers"]
    W -->|writes| P[("Primary DB")]
    W -->|reads| R1[("Replica 1")]
    W -->|reads| R2[("Replica 2")]
    P -.->|replication| R1
    P -.->|replication| R2
```

- **Gain:** read throughput scales with the number of replicas; higher availability.
- **Cost:** replication lag means a user may not see their own write on a replica ("read-your-writes" problem). See "Database Replication" and "Consistency Models".
- **Still breaks when:** write volume or total data size exceeds what one primary can hold.

### Stage 6: Sharding

Split data across several independent databases (**shards**) by a key such as `customer_id` or `policy_id`. Each shard holds a subset of rows and takes a subset of writes.

```mermaid
graph LR
    W["Web servers"] --> RT["Shard router"]
    RT -->|"policy_id 0-999k"| S1[("Shard 1")]
    RT -->|"policy_id 1M-1.99M"| S2[("Shard 2")]
    RT -->|"policy_id 2M+"| S3[("Shard 3")]
```

- **Gain:** writes and storage scale horizontally.
- **Cost:** cross-shard queries and transactions become hard, rebalancing is painful, a bad key creates hot shards. See "Database Sharding & Partitioning" and "Consistent Hashing". Cosmos DB, DynamoDB, Cassandra and Azure SQL Hyperscale/elastic pools offer different levels of built-in partitioning.

### Stage 7: Queues and microservices

Slow or bursty work (sending emails, OCR on documents, fraud checks, payment files) moves off the request path into **message queues** and background workers. Large codebases split into **services** owned by separate teams, each with its own data store.

```mermaid
graph LR
    GW["API gateway"] --> CL["Claims service"]
    GW --> PO["Policy service"]
    CL --> Q["Queue / event bus"]
    Q --> DOC["Document processing"]
    Q --> NOT["Notification service"]
    Q --> PAY["Payment service"]
    CL --> CDB[("Claims DB")]
    PO --> PDB[("Policy DB")]
```

- **Gain:** fast responses (accept now, process later), smoothing of traffic spikes, independent deployment and scaling, fault isolation.
- **Cost:** eventual consistency, distributed transactions (sagas, outbox), harder debugging, the need for good observability. Tools: Azure Service Bus, Event Hubs, RabbitMQ, Kafka, SQS/SNS.

### Stage 8 (beyond): Multi-region and global scale

Deploy the full stack in several regions with global routing (GeoDNS, Azure Front Door, Traffic Manager, Route 53), geo-replicated data, and a decision about which data must be strongly consistent across regions. This is where the CAP theorem and PACELC stop being theory (see "CAP Theorem & PACELC").

**Summary of the journey**

| Stage | Bottleneck it removes | New problem it introduces |
| --- | --- | --- |
| Separate DB | App and DB fighting for one machine | Network hop to DB |
| LB + many web servers | Web tier capacity, single point of failure | Session state must move out |
| Cache + CDN | Read load on DB, user latency | Staleness, invalidation |
| Replicas | Read throughput, DB failover | Replication lag |
| Sharding | Write throughput, storage size | Cross-shard queries, rebalancing |
| Queues / microservices | Slow synchronous work, team coupling | Eventual consistency, ops complexity |
| Multi-region | Regional outages, global latency | Cross-region consistency, cost |

**Do not jump to stage 7 for 1,000 users.** Interviewers reward designs that match the scale in the requirements, and say what you would add when the numbers grow.

## 5. Key Vocabulary

| Term | Meaning |
| --- | --- |
| Latency | Time to complete one request (often quoted as p50/p95/p99) |
| Throughput | Requests or bytes handled per unit time (QPS, RPS, MB/s) |
| QPS / RPS | Queries / requests per second |
| DAU / MAU | Daily / monthly active users |
| Scalability | Ability to handle more load by adding resources |
| Vertical scaling | Bigger machine (scale up) |
| Horizontal scaling | More machines (scale out) |
| Availability | Fraction of time the system answers successfully (e.g. 99.9%) |
| Reliability | System does the correct thing over time, including under faults |
| Durability | Once acknowledged, data is not lost |
| Consistency | All readers see the same, latest data (several precise definitions) |
| Eventual consistency | Replicas converge if writes stop; reads may be stale meanwhile |
| Partition (network) | Nodes cannot talk to each other |
| Partition (data) / shard | A subset of data stored on a separate node |
| Replication | Keeping copies of data on several nodes |
| Leader / follower | Node accepting writes / nodes copying from it |
| Load balancer | Distributes requests across servers |
| Cache | Fast store of frequently read data |
| CDN | Network of edge servers caching content near users |
| Message queue | Buffer that decouples producers from consumers |
| Idempotency | Repeating an operation has the same effect as doing it once |
| Stateless service | Holds no client state between requests; any instance can serve any request |
| SPOF | Single point of failure |
| SLA / SLO / SLI | Contract / target / measured indicator of service level |
| Back pressure | Signalling producers to slow down when consumers are overloaded |
| Fan-out | One event or request producing many downstream messages or calls |
| Hot spot / hot key | One partition or key receiving a disproportionate share of traffic |
| Tail latency | Latency of the slowest requests (p99, p99.9) |

## 6. Building Blocks at a Glance

```mermaid
graph TD
    CLIENT["Clients: web, mobile, partner systems"] --> DNS["DNS"]
    CLIENT --> CDN["CDN / edge"]
    CDN --> GW["API gateway / load balancer"]
    GW --> APP["Stateless app services"]
    APP --> CACHE[("Cache")]
    APP --> SQL[("Relational DB")]
    APP --> NOSQL[("NoSQL DB")]
    APP --> BLOB[("Blob / object storage")]
    APP --> MQ["Queue / event stream"]
    MQ --> WORK["Background workers"]
    WORK --> SEARCH[("Search index")]
    APP --> OBS["Logs, metrics, traces"]
```

| Building block | Neutral / open-source | Azure | AWS |
| --- | --- | --- | --- |
| Load balancer | NGINX, HAProxy, Envoy | Application Gateway, Load Balancer, Front Door | ALB, NLB |
| Cache | Redis, Memcached | Azure Cache for Redis / Azure Managed Redis | ElastiCache |
| CDN | Cloudflare, Akamai | Azure Front Door | CloudFront |
| Relational DB | PostgreSQL, MySQL, SQL Server | Azure SQL, Azure Database for PostgreSQL | RDS, Aurora |
| NoSQL | Cassandra, MongoDB | Cosmos DB | DynamoDB |
| Object storage | MinIO, Ceph | Blob Storage | S3 |
| Queue / stream | RabbitMQ, Kafka | Service Bus, Event Hubs | SQS, SNS, Kinesis, MSK |
| Search | Elasticsearch, OpenSearch | AI Search | OpenSearch Service |
| Containers | Kubernetes | AKS, Container Apps | EKS, ECS |

Product names and capabilities change; check current docs before quoting a specific limit.

## 7. How This Section Is Organised

| Part | Pages | What you get |
| --- | --- | --- |
| Foundations | 01–09 | Interview framework, estimation, requirements, scalability, networking, CAP/PACELC, consistency, performance |
| Building blocks | 10–20 | Load balancers, caching, CDN, SQL vs NoSQL, replication, sharding, consistent hashing, indexing, queues, blob storage, search |
| Architecture and patterns | 21–29 | Microservices vs monolith, API design, rate limiting, resilience, sagas and outbox, event-driven/CQRS, coordination, observability, security |
| Case studies | 30–39 | Full designs: URL shortener, rate limiter, notifications, chat, news feed, file storage, video streaming, ride-sharing, checkout and payments, health insurance claims |
| Practice | 40 | Question bank and practice plan |

Each concept page ends with important points, a cheat sheet, a checklist and short interview answers. Each case study follows the same ten steps: requirements, estimation, API, data model, high-level design, deep dives, scaling, trade-offs, presentation timeline, follow-up questions.

## 8. Suggested Study Order

```mermaid
graph LR
    A["01-04 Framework and requirements"] --> B["05-09 Scale, network, CAP, consistency, performance"]
    B --> C["10-17 Core building blocks"]
    C --> D["18-20 Queues, blobs, search"]
    D --> E["21-29 Architecture patterns"]
    E --> F["30-39 Case studies"]
    F --> G["40 Practice"]
```

**Plan for a few weeks of preparation**

```text
Week 1  Pages 01-09   Learn the framework; practise estimation daily (10 min).
Week 2  Pages 10-17   Building blocks; draw each from memory.
Week 3  Pages 18-29   Async, microservices, resilience, security.
Week 4  Pages 30-35   One case study per day; present it aloud in 45 minutes.
Week 5  Pages 36-40   Remaining case studies; mock interviews; revisit weak areas.
```

**Short on time?** Read 02, 03, 07, 10, 11, 14, 15, 18, then do 30, 33 and 39 out loud.

**How to study a case study:** read only the requirements, close the page, design it yourself for 30 minutes on paper, then compare. The gaps you find are what to revise.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- System design is about meeting requirements with explicit trade-offs, not finding a single correct answer.
- HLD decides components, data flow and data stores; LLD decides classes, schemas and algorithms inside a component.
- Systems evolve stage by stage; each new component removes one bottleneck and introduces a new problem.
- Make the web tier stateless before scaling it horizontally.
- Reads are usually the first pressure: caching and replicas come before sharding.
- Sharding and microservices are powerful but expensive; justify them with numbers.
- Async processing via queues keeps user-facing latency low and absorbs spikes.
- Always name failure modes: what happens when each component dies?

**Cheat sheet**

```text
Evolution:  1 server -> separate DB -> LB + N stateless web -> cache + CDN
            -> read replicas -> sharding -> queues + services -> multi-region
Bottleneck order (typical): app CPU -> DB reads -> DB writes/size -> slow sync work
Reads heavy?      cache, CDN, replicas
Writes heavy?     sharding, queue + batch, append-only / LSM stores
Slow work?        queue + workers, return 202 Accepted
Big files?        object storage + CDN, pre-signed URLs
Global users?     CDN, GeoDNS, multi-region, decide consistency per data type
Always say:       SPOFs, failure behaviour, monitoring, cost
```

**Checklist**

- [ ] Explain system design in one sentence and give three typical trade-offs
- [ ] Contrast HLD and LLD with an example of each
- [ ] Draw the evolution from one server to sharded, queue-based architecture from memory
- [ ] State the bottleneck each stage removes and the problem it introduces
- [ ] Define latency, throughput, availability, durability and consistency precisely
- [ ] Name an open-source, Azure and AWS option for each building block
- [ ] Explain why stateless web servers are required before horizontal scaling
- [ ] Know the study order and which pages to revisit for weak areas

**Interview questions (short answers)**

1. **What is system design?** Deciding the components, interactions, data storage and behaviour under load and failure of a software system so it meets functional and non-functional requirements.
2. **HLD vs LLD?** HLD covers architecture: services, data stores, data flow, scaling. LLD covers the internals of a component: classes, interfaces, schemas, algorithms.
3. **What is the first thing you scale in a growing web app?** Usually separate the database, then add a load balancer and stateless app servers; then add caching for reads.
4. **Why must servers be stateless to scale horizontally?** So any instance can serve any request; otherwise you need sticky sessions, which hurt balancing and lose sessions when an instance dies.
5. **When do you add read replicas?** When reads dominate and the primary is CPU or IO bound on reads, or when you need a failover copy.
6. **When do you shard?** When writes or data size exceed what one well-tuned primary can handle, after caching and replicas are exhausted.
7. **What does a CDN do?** Caches static and cacheable content at edge locations near users, reducing latency and origin load.
8. **Why introduce a message queue?** To decouple producers and consumers, move slow work off the request path, absorb traffic spikes and retry failures.
9. **What is a single point of failure?** A component whose failure takes the whole system down; remove it with redundancy and failover.
10. **What is the cost of microservices?** Network calls, distributed data and transactions, eventual consistency, complex deployment and observability.
11. **Is there a correct answer in a system design interview?** No; interviewers evaluate requirements gathering, reasoning, trade-offs and communication.
12. **Latency vs throughput?** Latency is time per request; throughput is requests per unit time. You can improve one without the other.
13. **What is a hot spot?** A shard or key receiving disproportionate traffic, which limits scaling regardless of how many nodes you add.
14. **Why not start with a distributed design?** It adds cost and complexity without benefit at small scale; design for the stated numbers and explain how to grow.
