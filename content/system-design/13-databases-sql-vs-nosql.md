# Databases: SQL vs NoSQL

Choosing a database is one of the most consequential decisions in a design. This page covers what relational databases do well, the NoSQL families (key-value, document, wide-column, graph, time-series, vector) with examples, how data modelling differs, scaling characteristics, transactions in NoSQL, polyglot persistence, a decision guide, and the database choices for a health insurance claims platform.

## 1. Relational Databases: Strengths

Relational databases (SQL Server / Azure SQL, PostgreSQL, MySQL, Oracle) store data in tables with a fixed schema and relate tables with keys.

**What they do well**

- **ACID transactions**: atomic multi-row, multi-table changes; consistent constraints; isolation between concurrent transactions; durable commits (see Transactions & ACID in the SQL section).
- **Joins and ad-hoc queries**: SQL can answer questions you did not anticipate when designing the schema: reports, analytics, back-office screens.
- **Schema and integrity**: types, `NOT NULL`, `UNIQUE`, `CHECK` and foreign keys enforce correctness in the database, not only in code.
- **Normalisation**: each fact stored once, so updates happen in one place (see Normalization & Database Design).
- **Mature tooling**: query optimisers, indexes (see Indexes), backups, point-in-time restore, security, ORMs such as EF Core, decades of operational knowledge.

```sql
-- One transaction: either both happen or neither does
BEGIN TRANSACTION;
  UPDATE Claims SET Status = 'Approved', ApprovedAmount = 42000
   WHERE ClaimId = 1007 AND Status = 'UnderReview';
  INSERT INTO Payments (ClaimId, Amount, Status) VALUES (1007, 42000, 'Pending');
COMMIT;

-- Ad-hoc question nobody planned for
SELECT h.City, COUNT(*) AS Claims, SUM(c.ClaimAmount) AS Total
FROM Claims c JOIN Hospitals h ON h.HospitalId = c.HospitalId
WHERE c.SubmittedAt >= '2026-01-01'
GROUP BY h.City ORDER BY Total DESC;
```

**Where they strain**

- **Horizontal write scaling**: a single primary handles all writes; scaling out needs sharding (see Database Sharding & Partitioning) or distributed SQL.
- **Rigid schema at huge scale**: schema migrations on billion-row tables need care (online index builds, expand-and-contract).
- **Very high write rates of simple records** (telemetry, events) or flexible, nested documents can be awkward.

Distributed SQL / NewSQL systems (Google Spanner, CockroachDB, YugabyteDB, Azure Cosmos DB for PostgreSQL / Citus) keep SQL and transactions while sharding automatically, at the cost of higher write latency and complexity.

## 2. NoSQL Families

"NoSQL" is a family of non-relational stores, usually designed for horizontal scaling, flexible schemas, and specific access patterns.

| Family | Data model | Examples | Strengths | Typical uses |
| --- | --- | --- | --- | --- |
| **Key-value** | Key → opaque value | Redis, Azure Cache for Redis, DynamoDB (also document), Memcached | Extremely fast get/put by key, simple to scale | Caches, sessions, counters, feature flags, rate limits |
| **Document** | Key → JSON-like document with nested fields | Cosmos DB (NoSQL API), MongoDB, Couchbase, Firestore | Flexible schema, aggregates read in one go, secondary indexes | Product catalogues, user profiles, content, orders as aggregates |
| **Wide-column** | Partition key → sorted rows of columns | Apache Cassandra, ScyllaDB, HBase, Bigtable, Cosmos DB for Apache Cassandra | Massive write throughput, linear scale-out, multi-DC | Time-ordered events, messaging inboxes, IoT, activity logs |
| **Graph** | Nodes and edges with properties | Neo4j, Amazon Neptune, Cosmos DB for Apache Gremlin | Multi-hop relationship queries | Social graphs, fraud rings, recommendations, network topology |
| **Time-series** | Timestamped measurements, tags | InfluxDB, TimescaleDB, Prometheus, Azure Data Explorer | High-rate ingest, compression, downsampling, time-window queries | Metrics, IoT sensors, monitoring |
| **Vector** | High-dimensional embeddings with metadata | Pinecone, Milvus, Qdrant, Weaviate, pgvector, Azure AI Search vector, Cosmos DB vector search | Approximate nearest-neighbour similarity search | Semantic search, RAG for LLMs, recommendations, deduplication |
| **Search engine** | Inverted index over documents | Elasticsearch, OpenSearch, Azure AI Search | Full-text relevance, facets, fuzzy matching | Search boxes, log search (see Search Systems) |

**Shapes of the same data**

```json
// Document (Cosmos DB / MongoDB): claim as one aggregate, partition key = policyId
{
  "id": "1007",
  "policyId": "POL-1001",
  "status": "UnderReview",
  "patient": { "name": "Asha Kumar", "dob": "1988-04-12" },
  "hospital": { "id": "H-12", "name": "City Care", "city": "Pune" },
  "lineItems": [
    { "code": "ROOM", "amount": 12000 },
    { "code": "SURGERY", "amount": 30000 }
  ],
  "documents": [ { "type": "Discharge", "blobUrl": "claims/1007/discharge.pdf" } ]
}
```

```text
Key-value (Redis):
  session:abc123    -> {"userId":17,"role":"adjuster"}
  claim:1007:status -> "UnderReview"

Wide-column (Cassandra): claim events by claim, newest first
  PRIMARY KEY ((claim_id), event_time)  WITH CLUSTERING ORDER BY (event_time DESC)
  claim_id=1007 | 2026-12-02T10:05 | StatusChanged | UnderReview
  claim_id=1007 | 2026-12-01T16:20 | DocumentAdded | discharge.pdf

Graph (Neo4j): fraud ring detection
  (Patient)-[:TREATED_AT]->(Hospital)<-[:WORKS_AT]-(Doctor)-[:REFERRED]->(Patient)
  MATCH (p:Patient)-[:SHARES_PHONE|SHARES_BANK*1..3]-(q:Patient) RETURN p, q
```

## 3. Data Modelling: Normalise vs Denormalise by Access Pattern

| | Relational | NoSQL (document / wide-column / key-value) |
| --- | --- | --- |
| Start from | Entities and relationships | **Queries / access patterns** |
| Duplication | Avoid (normalise) | Accept (denormalise) to serve each query with one read |
| Joins | In the database | Avoid; embed related data or precompute |
| Schema | Enforced by the DB | Enforced by the application (schema-on-read) |
| Changing queries later | Easy: add an index or write SQL | Harder: may need a new table/container or a backfill |
| Updates to shared data | One place | Many copies to update (fan-out writes, change feed) |

**NoSQL design process**

1. List every access pattern with its frequency and latency target: "get claim by id", "list claims for policy, newest first", "list claims for hospital in date range".
2. Choose a **partition key** that spreads load evenly and keeps each query inside one partition (see Database Sharding & Partitioning).
3. **Embed** data that is read together and bounded in size (line items in a claim). **Reference** data that is large, unbounded or shared (documents in Blob Storage, hospital master data).
4. Duplicate data for other access patterns (a second container keyed by hospital), kept in sync via change feed / events.

```text
Embed vs reference
  Embed:      line items (read with the claim, bounded, owned by the claim)
  Reference:  hospital (shared by many claims; changes independently)
  Hybrid:     embed hospital name + id (for display), reference for full details
  Never embed unbounded lists (all claims of a hospital) -> document size limits, hot documents
```

Size limits are real: Cosmos DB items have a maximum size (2 MB at the time of writing) and MongoDB documents 16 MB; check current docs.

## 4. Scaling Characteristics

| Aspect | Relational (single primary) | Typical NoSQL |
| --- | --- | --- |
| Read scaling | Read replicas (see Database Replication), caching | Replicas, partitions |
| Write scaling | Vertical first; then sharding (manual or distributed SQL) | Horizontal by partition key, built in |
| Data distribution | Usually one node (or app-level shards) | Automatic partitioning across nodes |
| Multi-region | Async geo-replicas, one writable region typically | Multi-region writes available in Cosmos DB, Cassandra, DynamoDB global tables |
| Consistency | Strong on primary | Tunable: strong to eventual (see Consistency Models) |
| Query flexibility at scale | High, until cross-shard queries are needed | High only along the partition key; cross-partition queries are costly |
| Cost model | Provisioned compute (vCores/DTUs) | Often throughput-based (Cosmos DB request units, DynamoDB capacity units) or serverless |

A relational database on modern hardware handles a lot: tens of thousands of simple transactions per second and terabytes of data on one primary. Many systems never need more. Reach for NoSQL because of an **access pattern or scale requirement you can name**, not by default.

## 5. Transactions in NoSQL

NoSQL databases have narrowed the gap but transactions usually come with scope limits.

| Database | Transaction support (check current docs) |
| --- | --- |
| Cosmos DB | ACID transactions within a **single logical partition** (transactional batch, stored procedures); none across partitions |
| MongoDB | Single-document atomicity always; multi-document ACID transactions (since 4.0, sharded since 4.2) with performance cost |
| DynamoDB | `TransactWriteItems` / `TransactGetItems` across items with limits on item count |
| Cassandra | Single-partition atomic batches; lightweight transactions (compare-and-set via Paxos) for conditional updates, slower |
| Redis | `MULTI`/`EXEC` (no rollback), Lua scripts run atomically |

**Design techniques without multi-entity transactions**

- **Model the aggregate as one document** so the change is a single atomic write.
- **Optimistic concurrency** with ETags / version numbers: update only if the version matches.
- **Conditional writes** (`attribute_not_exists`, `IF NOT EXISTS`) for uniqueness and idempotency.
- **Sagas and the outbox pattern** for business processes spanning services or partitions (see Distributed Transactions: Saga & Outbox).

```csharp
// Cosmos DB optimistic concurrency: update only if nobody changed the item since we read it
var read = await container.ReadItemAsync<ClaimDoc>("1007", new PartitionKey("POL-1001"));
var claim = read.Resource with { Status = "Approved" };
await container.ReplaceItemAsync(claim, claim.id, new PartitionKey("POL-1001"),
    new ItemRequestOptions { IfMatchEtag = read.ETag });   // 412 Precondition Failed if changed
```

## 6. Polyglot Persistence

Large systems use **several stores, each for what it does best**, with one source of truth per piece of data.

```mermaid
graph LR
    API["Claims API"] --> SQL["Azure SQL: claims, policies, payments"]
    API --> R["Redis: cache, sessions, rate limits"]
    API --> B["Blob Storage: documents, scans"]
    SQL -->|"change events"| SB["Service Bus / Event Hubs"]
    SB --> S["Azure AI Search: claim search"]
    SB --> DW["Analytics: Fabric / Synapse"]
```

Benefits: each workload gets the right tool. Costs: more operational surface, more skills, **keeping copies in sync** (events, CDC, outbox), and no transactions across stores. Start with as few stores as possible and add one when a concrete need appears.

## 7. Choosing a Database

**Decision table**

| If you need… | Lean towards |
| --- | --- |
| Multi-entity transactions, integrity constraints, ad-hoc reporting | Relational (Azure SQL, PostgreSQL) |
| Simple lookups by key at very low latency | Key-value (Redis) |
| Flexible JSON aggregates, global distribution, predictable single-digit ms reads by key | Document (Cosmos DB, MongoDB, DynamoDB) |
| Huge write throughput of append-mostly data queried by key and time | Wide-column (Cassandra, ScyllaDB) |
| Many-hop relationship queries | Graph (Neo4j, Neptune) |
| Metrics or sensor data with time-window aggregation | Time-series (InfluxDB, TimescaleDB, Azure Data Explorer) |
| Full-text relevance, facets, typo tolerance | Search engine (Azure AI Search, Elasticsearch) |
| Similarity search over embeddings | Vector store (pgvector, AI Search vector, Qdrant, Pinecone) |
| Files, images, video, backups | Object storage (Blob Storage, S3), not a database (see Blob & Object Storage) |

```mermaid
graph TD
    Q1{"Need multi-row ACID transactions or complex ad-hoc queries?"} -->|yes| SQLDB["Relational: Azure SQL / PostgreSQL"]
    Q1 -->|no| Q2{"Main access is by key only?"}
    Q2 -->|"yes, tiny values, ms latency"| KV["Key-value: Redis"]
    Q2 -->|"yes, rich JSON aggregates"| DOC["Document: Cosmos DB / MongoDB"]
    Q2 -->|no| Q3{"Relationship traversal?"}
    Q3 -->|yes| G["Graph: Neo4j"]
    Q3 -->|no| Q4{"Time-ordered high-volume writes?"}
    Q4 -->|"metrics"| TS["Time-series: InfluxDB"]
    Q4 -->|"events by entity"| WC["Wide-column: Cassandra"]
    Q4 -->|no| Q5{"Text or semantic search?"}
    Q5 -->|yes| SE["Search / vector index"]
    Q5 -->|no| SQLDB
```

**Questions to ask in an interview**

- What are the main read and write paths, and their volumes (see Back-of-the-Envelope Estimation)?
- Which operations need transactions and strong consistency?
- How will the data grow (rows per day, total size in 3-5 years)?
- Are queries known up front (good for NoSQL) or evolving (good for SQL)?
- Single-region or multi-region writes? Data residency rules?
- What does the team already know how to run?

**Default answer**: start with a relational database for core business data; add a cache, object storage and a search index as needed; move specific high-scale access patterns to NoSQL when you can show the need.

## 8. Example: Health Insurance Claims Platform

| Data | Store | Why |
| --- | --- | --- |
| Policies, members, claims, approvals, payments | **SQL Server / Azure SQL** | Strong consistency and transactions for money and status transitions; foreign keys; complex reporting for auditors and regulators |
| Claim documents (discharge summaries, bills, scans) | **Azure Blob Storage** | Large binary files; cheap tiers (hot/cool/archive); SAS URLs for secure upload and download; immutability policies for retention |
| Claim search (by patient name, hospital, diagnosis text, status) | **Azure AI Search** index | Full-text and faceted search without loading SQL; fed from SQL change events |
| Reference data (hospitals, procedure codes), policy lookups, sessions, rate limits | **Azure Cache for Redis** | Hot reads at sub-millisecond latency; reduces SQL load |
| Claim audit trail / events | Append-only table in SQL or Event Hubs → data lake | Immutable history for compliance; analytics |
| Fraud relationships (optional) | Graph database | Detect rings of patients, doctors and hospitals sharing identifiers |

```sql
CREATE TABLE Claims (
    ClaimId        INT IDENTITY PRIMARY KEY,
    PolicyId       INT NOT NULL REFERENCES Policies(PolicyId),
    HospitalId     INT NOT NULL REFERENCES Hospitals(HospitalId),
    Status         VARCHAR(20) NOT NULL
                   CHECK (Status IN ('Submitted','UnderReview','Approved','Rejected','Paid')),
    ClaimAmount    DECIMAL(12,2) NOT NULL CHECK (ClaimAmount > 0),
    ApprovedAmount DECIMAL(12,2) NULL,
    SubmittedAt    DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME(),
    RowVersion     ROWVERSION
);
CREATE INDEX IX_Claims_Policy ON Claims (PolicyId, SubmittedAt DESC);

CREATE TABLE ClaimDocuments (
    DocumentId  UNIQUEIDENTIFIER PRIMARY KEY,
    ClaimId     INT NOT NULL REFERENCES Claims(ClaimId),
    DocType     VARCHAR(30) NOT NULL,
    BlobPath    NVARCHAR(400) NOT NULL,      -- the file lives in Blob Storage
    Sha256      CHAR(64) NOT NULL,
    UploadedAt  DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
```

The full design is in Design a Health Insurance Claims Platform.

## 9. Common Mistakes

- Choosing NoSQL "for scale" without a named access pattern, then reimplementing joins and transactions in application code.
- Designing a document model like a relational schema (one document per table row with references everywhere).
- A poor partition key (e.g. `status` or `country`) that creates hot partitions.
- Storing large files in the database instead of object storage.
- Using the search index or cache as the source of truth.
- Ignoring the cost model: cross-partition queries in Cosmos DB consume many request units.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Relational databases give ACID transactions, joins, ad-hoc queries and enforced integrity; scaling writes beyond one primary needs sharding or distributed SQL.
- NoSQL families: key-value, document, wide-column, graph, time-series, vector (plus search engines), each optimised for specific access patterns.
- SQL models entities and normalises; NoSQL models queries and denormalises.
- NoSQL scales horizontally by partition key; queries off the partition key are expensive.
- NoSQL transactions are usually scoped (single document, single partition); use aggregates, optimistic concurrency, conditional writes and sagas.
- Polyglot persistence uses several stores with one source of truth per dataset, synchronised by events.
- Default to relational for core business data; add cache, blob storage and search; add NoSQL for named needs.

**Cheat sheet**

```text
SQL:  ACID, joins, schema, ad-hoc queries     -> money, orders, claims, policies
KV:   get/put by key, sub-ms                  -> cache, sessions, counters (Redis)
Doc:  JSON aggregates, flexible schema        -> catalogue, profiles (Cosmos DB, MongoDB)
Wide: huge writes, key + time order           -> events, inbox, IoT (Cassandra)
Graph: multi-hop relationships                -> social, fraud (Neo4j)
TS:   metrics with time windows               -> monitoring, sensors (InfluxDB)
Vector: nearest-neighbour on embeddings       -> semantic search, RAG (pgvector, AI Search)
Search: full text, facets                     -> search box (AI Search, Elasticsearch)
Files -> object storage, not a DB

SQL design: entities -> normalise -> index for queries
NoSQL design: access patterns -> partition key -> embed bounded, reference shared -> duplicate per query
NoSQL txns: single doc / partition; else ETag, conditional write, saga + outbox
```

**Checklist**

- [ ] List the strengths and limits of relational databases
- [ ] Name each NoSQL family with an example product and use case
- [ ] Model the same data relationally and as a document, explaining embed vs reference
- [ ] Choose a partition key and explain hot partitions
- [ ] Describe transaction scope in Cosmos DB, MongoDB and Cassandra
- [ ] Explain polyglot persistence and how stores are kept in sync
- [ ] Walk through the decision flowchart for a new feature
- [ ] Justify each store in the claims platform

**Interview questions (short answers)**

1. **When choose SQL over NoSQL?** When you need multi-entity transactions, strong integrity, and flexible or ad-hoc queries, which covers most core business data.
2. **When choose NoSQL?** When a known access pattern needs horizontal scale, very high write throughput, flexible schema, low-latency key lookups, or multi-region writes.
3. **What is denormalisation and why is it common in NoSQL?** Storing duplicate data so each query is served by a single read, because joins across partitions are expensive or unavailable.
4. **Document vs key-value store?** Key-value treats the value as opaque; a document store understands the JSON structure, so it can index and query fields.
5. **What is a wide-column store good for?** High write throughput of data accessed by partition key and sorted by a clustering column, such as events over time.
6. **When is a graph database worth it?** When queries traverse many relationship hops, such as fraud rings or friend-of-friend recommendations.
7. **What is a vector database?** A store indexed for approximate nearest-neighbour search over embeddings, used for semantic search and RAG.
8. **Does NoSQL support transactions?** Often within one document or partition; some offer multi-item transactions with limits and cost.
9. **What is a hot partition?** A partition receiving disproportionate traffic because of a poor partition key, limiting throughput for everyone.
10. **What is polyglot persistence?** Using different databases for different data needs within one system, each with a clear source of truth.
11. **How do you keep a search index in sync with SQL?** Publish change events via outbox or CDC and update the index asynchronously, accepting eventual consistency.
12. **Can a relational database scale horizontally?** Reads via replicas easily; writes via sharding or distributed SQL systems such as Spanner, CockroachDB or Citus.
13. **Why not store PDFs in SQL?** It bloats the database, backups and buffer pool; store files in Blob Storage and keep metadata and paths in SQL.
14. **What would you use for a claims platform?** Azure SQL for claims and payments, Blob Storage for documents, AI Search for search, Redis for caching and sessions.
15. **What is schema-on-read?** The database accepts any shape; the application interprets and validates the structure when reading.
