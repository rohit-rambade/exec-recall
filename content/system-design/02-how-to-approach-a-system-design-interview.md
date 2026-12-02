# How to Approach a System Design Interview

A repeatable framework turns an open-ended prompt like "design a chat app" into a structured 45-minute conversation. This page covers the step-by-step framework, what interviewers evaluate, a time plan, clarifying questions, how to drive the discussion and talk about trade-offs, common mistakes, and a worked outline for "design a pastebin".

## 1. The Framework at a Glance

```mermaid
graph LR
    A["1. Clarify requirements and scope"] --> B["2. Estimate scale"]
    B --> C["3. Define APIs"]
    C --> D["4. Data model"]
    D --> E["5. High-level design"]
    E --> F["6. Deep dives"]
    F --> G["7. Bottlenecks and trade-offs"]
    G --> H["8. Wrap-up"]
```

| Step | Output on the whiteboard | Key question |
| --- | --- | --- |
| 1. Requirements | Bullet list: functional, non-functional, out of scope | What exactly are we building, for whom, at what scale? |
| 2. Estimation | QPS (avg, peak), storage, bandwidth, read/write ratio | Does this fit on one machine? Where is the pressure? |
| 3. APIs | 3–6 endpoints with request/response | What does the client actually call? |
| 4. Data model | Entities, keys, store choice | What do we store, and how is it accessed? |
| 5. High-level design | Box-and-arrow diagram | How does a request flow end to end? |
| 6. Deep dives | Detailed design of 2–3 hard parts | Where is this problem actually difficult? |
| 7. Bottlenecks | SPOFs, hot spots, failure modes, scaling path | What breaks first, and what do we do? |
| 8. Wrap-up | Summary, trade-offs, future work | What did we decide and why? |

The order is not rigid. Some interviewers skip estimation; some want the API first. Follow their lead, but keep the structure in your head so nothing is missed.

## 2. Step by Step

### Step 1: Clarify requirements and scope

Never start drawing immediately. Spend the first few minutes turning a one-line prompt into a defined problem.

- **Functional requirements:** the features. Pick the 3–5 core ones and say explicitly which you will skip.
- **Non-functional requirements:** scale, latency, availability, consistency, durability, security, cost (see "Functional vs Non-Functional Requirements").
- **Constraints:** existing tech, team size, regulations (health data, payments), budget.
- **Out of scope:** write it down. "Not covering: analytics, admin UI, billing."

Write the result on the board. It becomes your contract for the rest of the interview.

### Step 2: Estimate the scale

Do a quick back-of-the-envelope calculation (see "Back-of-the-Envelope Estimation"):

```text
DAU                -> requests/day -> average QPS -> peak QPS (x2 to x5)
Writes/day x size  -> storage/day  -> storage over N years (x replication)
QPS x payload      -> bandwidth
Hot data (20%)     -> cache memory
```

The point is not precision. It is to discover things like "reads are 100x writes", "5 TB/year will not fit nicely on one node after 5 years" or "peak write QPS is 50, a single SQL database is fine". Say what each number implies for the design.

### Step 3: Define the APIs

List the main endpoints. This pins down exactly what the system does and gives names to the flows you will draw.

```http
POST /api/v1/pastes            -> 201 { "id": "aZ3kP9q", "url": "..." }
GET  /api/v1/pastes/{id}       -> 200 { "content": "...", "expiresAt": "..." }
DELETE /api/v1/pastes/{id}     -> 204
```

Mention authentication, pagination (cursor based), idempotency keys for writes that must not repeat (payments, claim submission), and versioning. REST is the default; mention gRPC for internal service calls or WebSockets for push if relevant.

### Step 4: Data model

- Name the entities and their key fields.
- Identify **access patterns** first ("get paste by id", "list claims by member, newest first"), then pick the store.
- Choose SQL vs NoSQL with a reason: relational with transactions and joins, or key-value/document for simple lookups at huge scale (see "Databases: SQL vs NoSQL").
- Note the partition key if you expect to shard.
- Large binary content goes to object storage, metadata to a database.

### Step 5: High-level design

Draw the end-to-end flow for the main use cases. Start with the simplest design that satisfies the requirements, then evolve it.

```mermaid
graph LR
    C["Client"] --> LB["Load balancer"]
    LB --> API["API servers"]
    API --> CACHE[("Cache")]
    API --> DB[("Database")]
    API --> OBJ[("Object storage")]
```

Walk through one write and one read request: "The client calls POST, the LB picks an API server, the server generates an id, stores content in blob storage, writes metadata to the DB, returns the URL." Narrating the flow catches gaps.

### Step 6: Deep dives

Pick the 2–3 parts that are genuinely hard for **this** problem, or ask the interviewer which they prefer.

| Problem | Typical deep dives |
| --- | --- |
| URL shortener / pastebin | ID generation, caching hot keys, expiry cleanup |
| Chat | Connection management (WebSockets), message ordering, delivery receipts, offline users |
| News feed | Fan-out on write vs read, celebrity users, ranking |
| Ride-sharing | Geospatial indexing, matching, location update rate |
| Payments | Idempotency, exactly-once effects, reconciliation, sagas |
| Claims platform | Document upload, workflow state machine, audit trail, PHI security |

Go deep: data structures, algorithms, failure handling, numbers.

### Step 7: Bottlenecks and trade-offs

Walk the diagram box by box and ask: what if this dies, what if traffic is 10x, what if this key is hot?

- Single points of failure: add replicas, failover, multi-AZ.
- Hot spots: better partition key, caching, request coalescing.
- Database limits: replicas, sharding, CQRS.
- Slow dependencies: timeouts, retries with backoff, circuit breakers, queues.
- Monitoring: metrics, logs, traces, alerts on SLOs.

### Step 8: Wrap-up

In one or two minutes: restate the design, the key trade-offs, and what you would do next with more time (multi-region, analytics, cost optimisation). End with confidence, not with a list of everything you forgot.

## 3. What Interviewers Evaluate

| Dimension | Weak signal | Strong signal |
| --- | --- | --- |
| Problem navigation | Starts drawing immediately; solves a different problem | Asks targeted questions, scopes explicitly, writes requirements down |
| Estimation | Skips numbers or computes without using them | Quick, correct estimates that drive decisions ("peak 6K QPS, one DB can't take the reads, so cache") |
| Solution design | Buzzword soup; components without purpose | Simple, coherent design; each component justified by a requirement |
| Technical depth | Vague: "we'll use Kafka" | Explains how: partitions, consumer groups, ordering, retention |
| Trade-offs | One option presented as obviously right | Compares alternatives, picks one, states what is given up |
| Failure handling | Assumes everything works | Covers failures, retries, idempotency, degradation |
| Communication | Long silences or monologue; ignores hints | Thinks aloud, checks in, adapts to interviewer feedback |
| Seniority calibration | Junior: needs prompting at each step | Senior: drives the conversation, anticipates follow-ups, considers operations and cost |

**Level expectations (roughly)**

- **Mid-level:** a working end-to-end design with reasonable components and some depth.
- **Senior:** drives the interview, deep dives with real detail, clear trade-offs, failure modes.
- **Staff+:** all of the above plus organisational and operational concerns: migration path, cost, team ownership, evolution over years.

## 4. A 45-Minute Time Plan

```text
00:00 - 00:05   Requirements: functional, non-functional, out of scope    (5 min)
00:05 - 00:10   Estimation: QPS, storage, bandwidth, read/write ratio      (5 min)
00:10 - 00:15   API and data model                                         (5 min)
00:15 - 00:25   High-level design + walk through read and write paths     (10 min)
00:25 - 00:38   Deep dives on 2-3 hard parts                               (13 min)
00:38 - 00:43   Bottlenecks, failure modes, scaling, trade-offs            (5 min)
00:43 - 00:45   Wrap-up and questions                                      (2 min)
```

For a 60-minute interview, add the extra time to deep dives. Keep a watch visible. If you are at minute 20 without a diagram, cut the remaining estimation and draw.

## 5. Good Clarifying Questions

**Users and scope**

- Who are the users (consumers, businesses, internal staff, other services)?
- What are the 3 most important features? What can we skip?
- Web, mobile, or both? Any partner API?

**Scale**

- How many daily active users? Expected growth over 3–5 years?
- Read-to-write ratio? Average size of an item?
- Any traffic spikes (month-end, sales events, morning peak)?

**Performance and availability**

- What latency is acceptable for the main operations (p99)?
- What availability is expected? Is a few minutes of downtime acceptable?
- Single region or global users?

**Data and consistency**

- Can users tolerate stale data? For which operations is strong consistency required?
- How long must data be retained? Any deletion or compliance requirements (GDPR, HIPAA-like rules for health data)?
- Can data be lost if a server dies (durability)?

**Constraints**

- Existing technology or cloud provider to use?
- Security requirements: authentication, encryption, audit?
- Budget sensitivity?

Do not ask all of these. Pick the 5–8 that change the design for this problem, and propose assumptions where the interviewer says "you decide": "I'll assume 10M DAU and 100:1 reads to writes; let me know if that's off."

## 6. Driving the Conversation

**Think aloud.** Silence gives the interviewer nothing to grade. Narrate: "I'm choosing between a relational database and a key-value store. Access is by id only, no joins, so a key-value store fits, but at 10 writes/s SQL is also fine, so I'll keep SQL for simplicity."

**Signpost.** Say which step you are on: "Requirements are done; let me estimate scale quickly before drawing."

**Check in, but don't ask permission for everything.** "I'd like to deep dive on ID generation and caching. Is there an area you'd prefer?"

**Use hints.** If the interviewer asks "what if a node fails?", they are pointing at something. Address it directly.

**Start simple, then evolve.** Draw a working version first, then improve it under load. This shows judgement and guarantees you have something complete.

**Keep the board tidy.** Requirements in one corner, numbers in another, diagram in the middle. Label arrows (sync HTTP, async message, replication).

### How to talk about trade-offs

Use a simple pattern: **options → criteria → choice → cost → mitigation**.

```text
"For the feed we can fan out on write or on read.
 Fan-out on write gives fast reads but is expensive for users with millions of followers.
 Fan-out on read keeps writes cheap but makes every feed load slower.
 Our read:write ratio is 100:1, so I'll fan out on write for normal users,
 and pull celebrity posts at read time. The cost is two code paths; we mitigate
 with a follower-count threshold that is configurable."
```

Phrases that signal good judgement:

- "Given the requirement for X, I'd prefer A over B because..."
- "This gives us Y at the cost of Z, which is acceptable because..."
- "If the scale grows 10x, the first thing to break is ... and I'd then ..."
- "For payments I want strong consistency; for the activity feed eventual consistency is fine."

## 7. Common Mistakes

| Mistake | Why it hurts | Instead |
| --- | --- | --- |
| Jumping into the solution | You solve the wrong problem | Spend 3–5 minutes on requirements |
| Over-engineering | Kafka, microservices and sharding for 1,000 users shows poor judgement | Match the design to the numbers; describe the growth path |
| Under-engineering | One server for 100M users | Use estimates to justify scale |
| Buzzword dropping | "Add Kafka" without explaining why or how | Name the problem the component solves and how it is configured |
| Estimating without using the numbers | Wasted time | Draw a conclusion from each number |
| Ignoring failures | Real systems fail constantly | Cover SPOFs, retries, idempotency, timeouts |
| Going silent | No signal for the interviewer | Think aloud |
| Not listening to hints | Misses what the interviewer wants to probe | Treat questions as direction |
| Getting stuck in one detail | No time left for the rest | Timebox; park it and move on |
| Only one option | No trade-off discussion | Name at least one alternative for big decisions |
| Forgetting non-functional needs | Design misses latency or availability targets | Revisit NFRs at the end |
| Memorised answer | Breaks on the first unusual follow-up | Learn patterns, then derive the design |

## 8. Worked Example: Design a Pastebin (Outline Level)

A pastebin lets users paste text, get a short link, and share it. This outline shows how each step of the framework looks in practice. "Design a URL Shortener" covers a very similar system in full depth.

### 8.1 Requirements

**Functional**

- Create a paste (text up to 1 MB), get a unique short URL.
- Read a paste by URL.
- Optional expiry (10 min, 1 day, 1 week, never). Optional custom alias.
- Out of scope: accounts, editing pastes, syntax highlighting server-side, analytics.

**Non-functional**

- High availability for reads (pastes are shared links; broken links are bad).
- Read latency p99 under ~200 ms.
- Pastes are durable until expiry.
- URLs not guessable (no sequential ids).

### 8.2 Estimation

```text
Assume 1M new pastes/day, read:write = 10:1
Writes:  1,000,000 / 86,400 s        ~ 11.6 writes/s  -> peak (x3) ~ 35/s
Reads:   10M / 86,400                ~ 116 reads/s    -> peak (x3) ~ 350/s
Average paste size: 10 KB
Storage/day:   1M x 10 KB = 10 GB/day
Storage/year:  10 GB x 365 = 3.65 TB/year
5 years:       ~18.25 TB (before replication; x3 replicas ~ 55 TB)
Bandwidth out: 116 reads/s x 10 KB ~ 1.16 MB/s average
Cache: 20% of a day's reads are hot -> 0.2 x 10M reads x 10 KB = 20 GB upper bound
       (fewer distinct pastes in practice, so less)

Conclusion: QPS is modest. Storage is the main concern -> content in object storage,
metadata in a database. A cache in front of reads handles viral pastes.
```

### 8.3 API

```http
POST /api/v1/pastes
Content-Type: application/json

{ "content": "....", "expiresIn": "1d", "customAlias": null }

201 Created
{ "id": "aZ3kP9q", "url": "https://paste.example.com/aZ3kP9q", "expiresAt": "2026-12-03T10:00:00Z" }
```

```http
GET /api/v1/pastes/aZ3kP9q
200 OK  { "id": "aZ3kP9q", "content": "....", "createdAt": "...", "expiresAt": "..." }
404 Not Found   (unknown or expired)
```

### 8.4 Data model

```sql
CREATE TABLE Pastes (
    PasteId     VARCHAR(10)  PRIMARY KEY,   -- 7-char base62 key
    BlobPath    VARCHAR(200) NOT NULL,      -- object storage location
    SizeBytes   INT          NOT NULL,
    CreatedAt   DATETIME2    NOT NULL,
    ExpiresAt   DATETIME2    NULL
);
CREATE INDEX IX_Pastes_ExpiresAt ON Pastes (ExpiresAt);   -- for cleanup job
```

Content (up to 1 MB) goes to object storage (Azure Blob Storage / S3) at `pastes/{id}`. Access is only by primary key, so a key-value store (Cosmos DB, DynamoDB) would also work; at ~35 writes/s peak, SQL is fine and simpler.

### 8.5 High-level design

```mermaid
graph LR
    C["Client"] --> CDN["CDN"]
    CDN --> LB["Load balancer"]
    LB --> API["Paste API (stateless)"]
    API --> KG["Key generator"]
    API --> R[("Redis cache")]
    API --> DB[("Metadata DB")]
    API --> BLOB[("Blob storage")]
    CLEAN["Expiry cleanup job"] --> DB
    CLEAN --> BLOB
```

- **Write:** API gets a unique key, uploads content to blob storage, inserts metadata, returns URL.
- **Read:** API checks Redis; on miss reads metadata + blob, populates cache with TTL no longer than the paste's expiry. Public, non-expiring pastes can also be cached at the CDN.

### 8.6 Deep dives (pick two)

- **Key generation:** 7 base62 characters gives 62^7 ≈ 3.5 trillion keys, far more than 1M/day x 365 x 5 ≈ 1.8 billion. Options: random key + uniqueness check on insert (retry on collision), pre-generated key pool, or counter/Snowflake ID encoded in base62 then shuffled so ids are not guessable.
- **Expiry:** lazy (check `ExpiresAt` on read, return 404) plus a background job that deletes expired rows and blobs in batches. Blob lifecycle policies can help.
- **Hot pastes:** a viral paste gets thousands of reads per second; cache in Redis and at the CDN; request coalescing on cache miss.

### 8.7 Bottlenecks and trade-offs

| Concern | Handling |
| --- | --- |
| API server dies | Stateless; LB health checks route around it |
| DB primary dies | Managed failover (e.g. Azure SQL zone-redundant, RDS Multi-AZ) |
| Storage growth | Object storage scales; tier old pastes to cool storage |
| Abuse (spam, huge pastes) | Size limit, rate limiting per IP (see "Rate Limiting & Throttling") |
| SQL vs key-value | SQL chosen for simplicity at this scale; move to key-value if writes grow 100x |

### 8.8 Wrap-up

"Stateless API behind a load balancer, metadata in SQL, content in blob storage, Redis + CDN for hot reads, random 7-char base62 keys, lazy + batch expiry. Next steps with more time: user accounts, analytics on views, multi-region read replicas."

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use a consistent framework: requirements, estimation, API, data model, high-level design, deep dives, bottlenecks, wrap-up.
- Requirements first; write them down and refer back to them.
- Every estimate should lead to a design conclusion.
- Start with a simple working design, then evolve it.
- Choose deep dives that are hard for this specific problem.
- State trade-offs explicitly: options, choice, cost, mitigation.
- Cover failures and monitoring, not just the happy path.
- Manage time; a complete design with moderate depth beats a deep design of one box.

**Cheat sheet**

```text
45 min:  5 req | 5 est | 5 API+data | 10 HLD | 13 deep dive | 5 bottlenecks | 2 wrap-up
Requirements:  functional (3-5 core), non-functional (scale, latency, availability,
               consistency, durability, security, cost), out of scope
Estimate:      DAU -> QPS avg/peak, storage/yr x replication, bandwidth, cache (20%)
API:           REST + idempotency keys for writes; cursor pagination
Data:          access patterns first, then store; blobs to object storage
HLD:           client -> CDN -> LB -> stateless API -> cache -> DB / blob / queue
Deep dive:     the hard part of THIS problem
Bottlenecks:   SPOF, hot keys, DB limits, slow deps, 10x traffic
Trade-off talk: options -> criteria -> choice -> cost -> mitigation
```

**Checklist**

- [ ] Recite the eight steps of the framework in order
- [ ] Produce a requirements list with explicit out-of-scope items in under 5 minutes
- [ ] Do an estimate and state the design conclusion it leads to
- [ ] Write 3–6 API endpoints with status codes
- [ ] Choose a data store based on access patterns
- [ ] Walk a read and a write through the diagram aloud
- [ ] Identify SPOFs and hot spots in your own design
- [ ] Describe a trade-off using options, choice, cost, mitigation
- [ ] Present the pastebin example in 45 minutes from memory

**Interview questions (short answers)**

1. **What do you do first in a system design interview?** Clarify functional and non-functional requirements, scale and scope, and write them down.
2. **Why estimate capacity?** To find where the pressure is (reads, writes, storage, bandwidth) and justify components; not for precision.
3. **How many features should you design?** Three to five core ones; state what is out of scope.
4. **When should you define the API?** After requirements and estimation, before the diagram; it names the flows you will design.
5. **How do you pick deep dive topics?** Choose the parts that are hard for this problem or ask the interviewer's preference.
6. **What is over-engineering in an interview?** Adding components (sharding, microservices, Kafka) that the stated scale does not need.
7. **How do you discuss trade-offs?** Present options, compare against requirements, pick one, state what is given up and how to mitigate it.
8. **What if you don't know a technology the interviewer mentions?** Say so, reason from first principles about what it must do, and relate it to something you know.
9. **What if the interviewer challenges your choice?** Consider it openly; either defend it with reasons tied to requirements or adapt the design.
10. **How should you handle time?** Follow a plan, timebox each step, and make sure a complete high-level design exists before deep dives.
11. **What do interviewers look for at senior level?** Driving the conversation, depth in hard areas, clear trade-offs, failure handling and operational awareness.
12. **How do you close the interview?** Summarise the design and key trade-offs, then name next steps you would take with more time.
13. **Should you use specific product names?** Yes, after describing the generic component; e.g. "a durable queue, such as Azure Service Bus or SQS".
14. **What is the most common reason candidates fail?** Not clarifying requirements, then producing a design without justification or trade-offs.
