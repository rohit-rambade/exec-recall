# Search Systems

Full-text search needs a different data structure from the B-tree indexes that power normal queries. This page covers why `LIKE '%x%'` does not scale, the inverted index with a worked example, analysers and stemming, relevance scoring (TF-IDF and BM25), Elasticsearch/OpenSearch and Azure AI Search architecture, keeping the index in sync with the database, autocomplete, facets and filters, vector/semantic search, and search for the claims platform.

## 1. Why `LIKE '%x%'` Does Not Scale

```sql
SELECT ClaimId, PatientName, HospitalName
FROM dbo.Claims
WHERE PatientName LIKE '%sharma%'
   OR Notes       LIKE '%fracture%';
```

Problems:

- A **leading wildcard** cannot use a B-tree index (the index is sorted by the first characters). Every row is scanned.
- No **relevance**: results are not ranked by how well they match.
- No **linguistics**: "fractured" does not match "fracture"; "Sharma" vs "sharma" depends on collation; typos ("Shrama") never match.
- No **multi-field** scoring, no highlighting, no facets.

```text
Claims: 50 million rows, scan ~200 bytes of text per row = 10 GB
At ~1 GB/s from memory/SSD -> ~10 s per query, and it competes with OLTP traffic
A search engine answers the same query in tens of milliseconds from an inverted index.
```

SQL Server Full-Text Search and PostgreSQL `tsvector` / `pg_trgm` help for moderate needs inside the database. For large scale, rich relevance and independent scaling, use a dedicated search engine.

## 2. The Inverted Index

A forward index maps document -> words. An **inverted index** maps **term -> list of documents** (a **posting list**), often with positions and frequencies.

**Worked example** with three claim notes:

```text
Doc 1 (claim 1007): "Patient fractured left knee in a fall"
Doc 2 (claim 1042): "Knee surgery after sports injury"
Doc 3 (claim 2001): "Wrist fracture treated with cast"
```

After analysis (lowercase, remove stop words like "in", "a", "with", "after", stem "fractured" -> "fractur"):

```text
term       posting list (docId: positions)
fractur    1:[1]  3:[1]
patient    1:[0]
left       1:[2]
knee       1:[3]  2:[0]
fall       1:[6]
surgeri    2:[1]
sport      2:[3]
injuri     2:[4]
wrist      3:[0]
treat      3:[2]
cast       3:[4]
```

Queries:

```text
"knee"                -> {1, 2}
"fracture"            -> analysed to "fractur" -> {1, 3}
"knee AND fracture"   -> {1,2} intersect {1,3} = {1}
"knee OR fracture"    -> union = {1, 2, 3}, then rank by relevance
"left knee" (phrase)  -> both in doc 1 with positions 2 and 3 adjacent -> {1}
```

Posting lists are sorted by doc ID, so intersections are fast merges, and they compress very well (delta encoding). The engine stores the original document separately to return and highlight it.

```mermaid
graph LR
    D["Documents"] --> A["Analyser: tokenise, lowercase, stem"]
    A --> II["Inverted index: term to postings"]
    Q["Query text"] --> QA["Same analyser"]
    QA --> L["Look up terms"]
    II --> L
    L --> S["Score and rank"]
    S --> R["Top N results"]
```

## 3. Tokenisation, Analysers and Stemming

An **analyser** turns text into terms. The **same analyser** (or a compatible one) must be used at index and query time.

| Stage | What it does | Example |
| --- | --- | --- |
| Character filters | Clean raw text | Strip HTML, map "&" to "and" |
| Tokeniser | Split into tokens | "left-knee fracture" -> "left", "knee", "fracture" |
| Token filters | Transform tokens | Lowercase, remove stop words, ASCII folding ("é" -> "e"), synonyms, stemming |

**Stemming vs lemmatisation**: stemming chops suffixes by rules ("fractured", "fractures" -> "fractur"); lemmatisation maps to dictionary forms ("ran" -> "run"). Language analysers (English, Hindi, etc.) bundle sensible choices.

**Other useful analysis:**

- **Synonyms**: "MI" = "myocardial infarction" = "heart attack".
- **Keyword fields**: no analysis, exact values for IDs, status codes, filters and sorting (`ClaimNumber`, `Status`).
- **Phonetic** filters (Soundex, Metaphone) for name matching.
- **Fuzzy matching** by edit distance: "Shrama" matches "Sharma" (distance 1 transposition).

Typical mapping: index a field twice, once as `text` (analysed, for search) and once as `keyword` (exact, for filters, sorting and aggregations).

## 4. Relevance Scoring: TF-IDF and BM25

Matching documents must be **ranked**. The intuition:

- **Term frequency (TF)**: a document mentioning "fracture" 5 times is probably more about fractures than one mentioning it once.
- **Inverse document frequency (IDF)**: rare terms matter more. "fracture" in 1% of documents is more informative than "patient" in 90%.
- **Field length normalisation**: a match in a short title is worth more than in a 10-page note.

```text
TF-IDF (one common form):  score(t, d) = tf(t, d) * log(N / df(t))
  N = 1,000,000 documents
  "patient":  df = 900,000 -> idf = log10(1e6 / 9e5) ~ 0.046
  "fracture": df = 10,000  -> idf = log10(1e6 / 1e4) = 2
  -> one "fracture" match outweighs ~43 "patient" matches
```

**BM25** (the default in Lucene-based engines: Elasticsearch, OpenSearch, Solr, and Azure AI Search) improves TF-IDF:

- **TF saturation** (parameter `k1`, ~1.2): the 10th occurrence adds much less than the 2nd, so keyword stuffing does not win.
- **Length normalisation** (parameter `b`, ~0.75): controls how much long documents are penalised.

On top of the base score you add **boosts** (match in `PatientName` x3), **function scores** (recent claims higher), and business rules. Semantic rerankers (Section 9) can reorder the top results.

## 5. Elasticsearch / OpenSearch and Azure AI Search Architecture

**Elasticsearch / OpenSearch** (OpenSearch is the open-source fork) are built on Apache Lucene.

- **Index**: a logical collection of documents (like a table).
- **Shards**: an index is split into primary shards (each a Lucene index); documents are routed by `hash(_routing or _id) % number_of_primary_shards`. The primary count is fixed at creation (change it by reindexing, split or shrink APIs).
- **Replicas**: copies of each primary on other nodes for HA and read throughput.
- **Segments**: each shard is made of immutable Lucene segments; new documents go to an in-memory buffer and become searchable after a **refresh** (default about 1 s), which is why search is **near real-time**. Segments are merged in the background, an LSM-like design (see Indexing & Storage Engines).

```mermaid
graph TD
    C["Client"] --> CN["Coordinating node"]
    CN --> N1["Node 1: P0, R1"]
    CN --> N2["Node 2: P1, R2"]
    CN --> N3["Node 3: P2, R0"]
```

**Query execution (query then fetch):**

```mermaid
sequenceDiagram
    participant C as Client
    participant CO as Coordinating node
    participant S0 as Shard 0
    participant S1 as Shard 1
    participant S2 as Shard 2
    C->>CO: search "knee fracture", size 10
    par query phase
        CO->>S0: top 10 ids + scores
        CO->>S1: top 10 ids + scores
        CO->>S2: top 10 ids + scores
    end
    CO->>CO: merge, global top 10
    CO->>S1: fetch documents for winning ids
    CO-->>C: 10 hits with highlights
```

Deep pagination (`from = 10,000`) is expensive because every shard must return `from + size` results; use `search_after` cursors instead.

```text
Sizing shards (common guidance, check current docs): aim for ~10-50 GB per shard
  Claims search index: 50 million docs * 2 KB = 100 GB primary data
  -> ~4 to 6 primaries of 17-25 GB; 1 replica -> 200 GB total on disk (+ overhead)
```

**Azure AI Search** (formerly Azure Cognitive Search) is a managed search service:

- **Indexes** with a schema (fields marked searchable, filterable, sortable, facetable, retrievable).
- **Partitions** (storage/index scale) and **replicas** (query throughput and HA); search units = partitions x replicas. Check current docs for tier limits and SLA requirements (e.g. replicas needed for a read SLA).
- **Indexers** pull from Azure SQL, Cosmos DB, Blob Storage on a schedule with change tracking; **skillsets** run AI enrichment (OCR on scanned bills, entity extraction).
- Built-in analysers (Lucene and Microsoft language analysers), scoring profiles, suggesters, facets, **vector and hybrid search**, and a **semantic ranker**.
- .NET SDK: `Azure.Search.Documents`.

| | Elasticsearch / OpenSearch | Azure AI Search |
| --- | --- | --- |
| Operation | Self-managed or managed (Elastic Cloud, Amazon OpenSearch Service) | Fully managed PaaS |
| Flexibility | Very high: custom analysers, aggregations, plugins, logs/observability use | Focused on app search; fewer knobs |
| Data ingestion | Push via API, Logstash, connectors | Push API or pull indexers from Azure data sources |
| AI features | Vector search, ML plugins | Built-in skillsets, vector, hybrid, semantic ranker |
| Best for | Complex search, analytics on logs, multi-cloud | Azure-native apps that want low ops |

## 6. Keeping the Index in Sync with the Database

The database is the **source of truth**; the search index is a **derived read model**. It will lag slightly; design for that.

| Approach | How | Pros | Cons |
| --- | --- | --- | --- |
| **Dual writes** | App writes DB, then writes index | Simple | Not atomic: crash or index failure leaves them inconsistent; ordering races between concurrent updates |
| **Change data capture (CDC)** | Read the DB's change log (SQL Server CDC / Change Tracking, Debezium on the transaction log) and push to the index | Catches every change, including ones from other apps; no app changes | Extra infrastructure; low-level row events need mapping to documents |
| **Outbox + events** | App writes the change and an outbox event in one transaction; a relay publishes it; a search indexer consumer updates the index | Atomic with business change; domain-level events; reusable by other consumers | More moving parts; at-least-once so indexer must be idempotent |
| **Pull indexer** | Search service polls the DB with a high-water mark (Azure AI Search indexer) | No code | Polling latency (minutes); limited transformation |
| **Periodic full rebuild** | Reindex everything nightly | Fixes drift | Slow, stale between runs; used as a backstop |

```mermaid
graph LR
    API["Claims API"] -->|"one transaction"| DB[("Azure SQL: Claims + Outbox")]
    DB --> R["Outbox relay"]
    R --> SB["Service Bus topic: claim-events"]
    SB --> IX["Search indexer worker"]
    IX -->|"upsert by ClaimId"| SI["Search index"]
    IX -.->|"read full claim"| DB
```

Tips:

- **Upserts keyed by document ID** make indexing idempotent.
- Handle out-of-order events with a **version** field: ignore an update older than what is indexed (Elasticsearch supports external versioning).
- Have the indexer **re-read the current state** from the DB rather than trusting event payloads, so late events still produce the latest document.
- Use an **index alias** for zero-downtime reindexing: build `claims_v2`, backfill, switch the alias, delete `claims_v1`.

See Distributed Transactions: Saga & Outbox for the outbox pattern.

## 7. Autocomplete

Users expect suggestions within ~100 ms of each keystroke.

| Technique | How | Notes |
| --- | --- | --- |
| **Edge n-grams** | At index time, "sharma" -> "s", "sh", "sha", "shar", "sharm", "sharma"; query the prefix as an exact term | Fast queries, larger index; most flexible |
| **Prefix query** | Match terms starting with the input | Simple; can be slow on huge term dictionaries |
| **Completion suggester** (Elasticsearch) | In-memory FST optimised for prefix lookups | Very fast; limited filtering |
| **Azure AI Search suggesters** | Define a suggester on fields; use Autocomplete/Suggest APIs | Managed equivalent |
| **Trie / precomputed top-k** | Store top suggestions per prefix (often in Redis) | Great for popular search queries ("search-as-you-type" for a global site) |

Practical: debounce keystrokes (e.g. 150 to 250 ms), require 2 to 3 characters, return 5 to 10 suggestions, cache popular prefixes, and apply **security filters** to suggestions too (do not suggest patient names a user cannot see).

## 8. Facets and Filters

- **Filters** narrow results without affecting the score: `Status = Pending`, `HospitalId = 42`, `SubmittedAt >= 2026-01-01`. They are cached as bitsets and are cheap. Use keyword/filterable fields.
- **Facets** (aggregations) count results per value to drive the sidebar: "Pending (120), Approved (85), Rejected (12)", or amount ranges.
- **Query vs filter context**: put full-text in the query (scored), structured conditions in filters (not scored, cacheable).

```json
{
  "query": {
    "bool": {
      "must":   [ { "multi_match": { "query": "sharma knee", "fields": ["patientName^3", "notes"] } } ],
      "filter": [
        { "term":  { "hospitalId": 42 } },
        { "range": { "submittedAt": { "gte": "2026-01-01" } } }
      ]
    }
  },
  "aggs": {
    "by_status": { "terms": { "field": "status" } },
    "by_amount": { "range": { "field": "claimAmount", "ranges": [ { "to": 10000 }, { "from": 10000, "to": 100000 }, { "from": 100000 } ] } }
  },
  "size": 20
}
```

## 9. Vector and Semantic Search (Briefly)

Keyword search matches words; **vector search** matches meaning.

- An embedding model converts text (or images) into a vector of, say, 768 to 3,072 numbers. Similar meanings land near each other.
- At query time, embed the query and find the **nearest neighbours** using approximate indexes such as **HNSW** graphs.
- **Hybrid search** combines BM25 and vector results (often with Reciprocal Rank Fusion) and usually beats either alone.
- **Semantic rerankers** re-score the top N with a language model.
- This is the retrieval step of RAG (retrieval-augmented generation) chatbots.

Options: Azure AI Search vector/hybrid search, Elasticsearch/OpenSearch k-NN, pgvector in PostgreSQL, Cosmos DB vector search, dedicated vector databases (Pinecone, Qdrant, Milvus, Weaviate).

```text
Vector storage estimate: 10 million chunks * 1,536 dims * 4 bytes (float32)
  = 10e6 * 6,144 B = 61.4 GB raw, plus HNSW graph overhead
  Quantisation (e.g. int8) cuts the raw size ~4x -> ~15.4 GB
```

## 10. Search for the Claims Platform

**Requirements:** adjusters and hospital staff search claims by patient name (typo-tolerant), hospital, status, date range, amount; see facets; type-ahead on patient name; respect authorisation (hospital staff only see their hospital's claims). Results can be a few seconds stale.

**Index document:**

```json
{
  "claimId": "1007",
  "claimNumber": "CLM-2026-001007",
  "policyId": "POL-1001",
  "patientName": "Anita Sharma",
  "hospitalId": 42,
  "hospitalName": "City Care Hospital",
  "city": "Pune",
  "status": "Pending",
  "claimAmount": 25000,
  "submittedAt": "2026-03-01T09:15:00Z",
  "diagnosis": "Fracture of left knee",
  "notes": "Patient fractured left knee in a fall",
  "allowedHospitalIds": [42],
  "version": 7
}
```

| Field | Type | Purpose |
| --- | --- | --- |
| `patientName` | text (name analyser + edge n-gram subfield) + keyword | Fuzzy search, autocomplete, exact sort |
| `hospitalName`, `diagnosis`, `notes` | text | Full-text search |
| `claimNumber`, `policyId` | keyword | Exact lookup |
| `hospitalId`, `status`, `city` | keyword, filterable, facetable | Filters and facets |
| `claimAmount`, `submittedAt` | numeric/date | Range filters, sorting, range facets |
| `allowedHospitalIds` | keyword | **Security trimming** filter applied server-side to every query |

```mermaid
graph LR
    UI["Portal search box"] --> API["Claims Search API"]
    API -->|"query + security filter"| SI["Azure AI Search / Elasticsearch"]
    API -->|"open claim details"| DB[("Azure SQL")]
    DB --> OB["Outbox relay"] --> SB["Service Bus"] --> IX["Indexer worker"] --> SI
```

```http
GET /api/claims/search?q=sharma%20knee&status=Pending&from=2026-01-01&page=1
Authorization: Bearer eyJ...

HTTP/1.1 200 OK
{
  "total": 3,
  "items": [ { "claimId": "1007", "patientName": "Anita <em>Sharma</em>", "status": "Pending", "score": 12.4 } ],
  "facets": { "status": { "Pending": 3 }, "hospital": { "City Care Hospital": 2, "Sunrise Clinic": 1 } }
}
```

Design notes:

- The **API** builds the query and always adds the security filter; never let the browser call the search service with an admin key.
- Search returns IDs and summary fields; the detail page reads the authoritative claim from the database.
- PII: restrict who can search patient names, avoid logging queries containing names, encrypt at rest, consider separate indexes per tenant for strict isolation.
- Capacity is small: 50 million docs fits in a few shards; the main challenges are relevance, freshness and access control.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Leading-wildcard `LIKE` scans every row and has no relevance or linguistics.
- An inverted index maps terms to sorted posting lists; Boolean queries become fast list merges.
- Analysers (tokenise, lowercase, stop words, stem, synonyms) must match at index and query time.
- BM25 ranks by term frequency (saturated), rarity (IDF) and field length.
- Search engines shard and replicate indexes; queries scatter to shards then merge (query then fetch); results are near real-time.
- The DB is the source of truth; sync the index via outbox/events or CDC, with idempotent upserts and versioning.
- Use filters (cheap, unscored) for structured conditions and facets for counts.
- Hybrid keyword + vector search is the modern default for natural-language queries.

**Cheat sheet**

```text
LIKE '%x%'      -> full scan, no ranking -> use an inverted index
Inverted index  -> term -> [docIds + positions]; AND = intersect, OR = union
Analyser        -> char filters -> tokenizer -> token filters (lowercase, stop, stem, synonyms)
text vs keyword -> search vs exact filter/sort/facet
TF-IDF          -> tf * log(N/df);  BM25 = TF saturation (k1) + length norm (b)
ES/OpenSearch   -> index -> primary shards (fixed) + replicas; refresh ~1s; segments merge
Azure AI Search -> partitions x replicas = search units; indexers, skillsets, semantic ranker
Sync            -> outbox/events or CDC; upsert by id; version check; alias for reindex
Autocomplete    -> edge n-grams / completion suggester / suggesters; debounce; security filter
Vector          -> embeddings + HNSW; hybrid = BM25 + vectors (RRF)
```

**Checklist**

- [ ] Explain why `LIKE '%term%'` is slow
- [ ] Build an inverted index by hand for three documents
- [ ] Explain analysers, stemming and keyword vs text fields
- [ ] Explain TF-IDF and what BM25 adds
- [ ] Describe shards, replicas and query-then-fetch
- [ ] Compare dual writes, CDC and outbox for index sync
- [ ] Design autocomplete with edge n-grams
- [ ] Explain filters vs scored queries and facets
- [ ] Explain vector and hybrid search
- [ ] Design claims search with security trimming

**Interview questions (short answers)**

1. **What is an inverted index?** A map from each term to the sorted list of documents (and positions) containing it.
2. **Why can't a B-tree index serve `LIKE '%sharma%'`?** B-trees are ordered by leading characters; a leading wildcard has no starting point, so it scans.
3. **What is stemming?** Reducing words to a common root so "fractured" and "fracture" match.
4. **What is BM25?** The default relevance function in Lucene-based engines: IDF-weighted term frequency with saturation and document length normalisation.
5. **Why does a rare term score higher?** Its IDF is higher; it distinguishes documents better than common terms.
6. **Why is Elasticsearch "near real-time"?** New documents become searchable only after a refresh creates a new segment, about every second by default.
7. **How do you keep search in sync with the database?** Outbox + events or CDC feeding an idempotent indexer; periodic reindex as a backstop.
8. **Why avoid dual writes?** The DB and index writes are not atomic, so failures and concurrent updates leave them inconsistent.
9. **How do you reindex without downtime?** Build a new index, backfill, then switch an alias atomically.
10. **How does autocomplete work?** Edge n-grams or a completion suggester index prefixes so each keystroke is an exact-term lookup.
11. **Filter vs query?** Queries are scored for relevance; filters are yes/no, unscored and cacheable.
12. **What are facets?** Aggregated counts per field value or range for the current result set.
13. **What is hybrid search?** Combining keyword (BM25) and vector similarity results, often with reciprocal rank fusion.
14. **How do you enforce permissions in search?** Index allowed principals (e.g. hospital IDs) and add a server-side security filter to every query.
15. **Why is deep pagination expensive?** Every shard must return `from + size` results to the coordinator; use `search_after` cursors.
