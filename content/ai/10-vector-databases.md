# Vector Databases

A `List` of vectors works for 20 policy clauses. For millions of chunks, filters by hospital or policy, and data that survives a restart, you need a vector store. This page explains how vector search scales, shows the provider-neutral `Microsoft.Extensions.VectorData` API, and walks through SQL Server, Azure AI Search, Qdrant, pgvector and Cosmos DB so you can pick one for the Claims Assistant.

**What you'll learn**

- Why a vector database: scale, indexing, filtering and persistence
- How approximate nearest neighbour (ANN) indexes like HNSW and IVF work, in plain English, and which distance metric to use
- `Microsoft.Extensions.VectorData`: record classes, collections, upsert and search, with the in-memory connector
- SQL Server 2025 / Azure SQL `VECTOR` columns and `VECTOR_DISTANCE`, from T-SQL, Dapper and EF Core
- Azure AI Search (vector + hybrid), Qdrant in Docker, PostgreSQL pgvector and Cosmos DB vector search
- A comparison table, metadata filtering, a recommendation for the Claims Assistant, and backups and re-indexing

**Prerequisites:** Embeddings & Semantic Search. Some SQL (see the SQL section) and basic Docker help.

## 1. Why a Vector Database?

In Embeddings & Semantic Search we compared the question vector against every clause: **brute-force** (or "exact") search. That's perfect up to tens of thousands of vectors. Beyond that, four problems appear:

| Problem | Example in the Claims platform | What a vector store adds |
| --- | --- | --- |
| **Scale** | 300 policy PDFs × 80 pages × 5 chunks = 120,000 chunks; later claim notes in the millions | ANN indexes that search millions of vectors in milliseconds |
| **Persistence** | Re-embedding everything at every app start is slow and costly | Durable storage, backups |
| **Filtering** | "Only Gold policy, version effective on the claim date", "only City Care hospital documents" | Metadata filters combined with vector search |
| **Hybrid search** | "ICD-10 H25" needs keyword matching, "eye lens clouding" needs vectors | Keyword + vector in one query |

A **vector database** (or vector store) stores vectors plus their text and metadata, indexes them for fast similarity search, and lets you filter. It can be a dedicated product (Qdrant, Azure AI Search) or a feature of a database you already run (SQL Server, PostgreSQL, Cosmos DB).

## 2. ANN Indexes, Intuitively

**Nearest neighbour search** = "find the k vectors closest to this one". Doing it exactly means checking every vector. **Approximate nearest neighbour (ANN)** indexes trade a tiny bit of accuracy for huge speed: they usually find the true top results, but occasionally miss one.

### HNSW (Hierarchical Navigable Small World)

**Analogy: travelling by road network.** To get from Pune to a small village in Kerala, you don't check every road in India. You take a highway to the right state, a main road to the right district, then local streets to the village.

HNSW builds layers of "roads" between vectors:

- The **top layer** has few vectors with long-distance links (highways).
- Lower layers have more vectors and shorter links (main roads, then streets).
- Search starts at the top, greedily moves to whichever neighbour is closer to the query, drops a layer, and repeats until it reaches the bottom.

```mermaid
graph TD
  L2["Layer 2: few points, long links"] --> L1["Layer 1: more points, medium links"]
  L1 --> L0["Layer 0: all points, short links"]
  L0 --> R["Closest matches found"]
```

**Pros:** very fast and accurate; supports adding vectors incrementally. **Cons:** uses a lot of memory; building the graph takes time. Tuning knobs (names vary): `M` (links per node), `efConstruction` (build quality), `efSearch` (search effort: higher = more accurate, slower).

### IVF (Inverted File Index)

**Analogy: a library with sections.** Books are grouped into sections (clusters). To find a book about cataracts, you go to the "Ophthalmology" shelves and maybe the two nearest sections, and ignore the rest of the library.

IVF clusters vectors into `n` groups around centre points. A search finds the closest few centres (`nprobe`) and only compares vectors in those groups.

**Pros:** less memory than HNSW; good for very large static datasets. **Cons:** needs training on existing data to find clusters; accuracy depends on how many clusters you probe; less suited to constant inserts.

### DiskANN and others

Some services use **DiskANN** (a graph index designed to live mostly on SSD instead of RAM), used by SQL Server vector indexes and Cosmos DB (hedged; check current docs). Others use **flat** (brute force) for small collections. You rarely implement any of these: you pick an index type in configuration.

**Recall** is the fraction of the true top-k that the ANN index returns. 0.95 recall means it finds 95% of the exact results. For RAG, slightly approximate is fine; retrieval quality problems usually come from chunking and queries, not the index (see Better RAG).

## 3. Distance Metrics

| Metric | Use when | Note |
| --- | --- | --- |
| **Cosine** | Text embeddings (default) | Ignores vector length |
| **Dot product** | Vectors are normalised (most hosted embedding models) | Fastest; same ranking as cosine for normalised vectors |
| **Euclidean (L2)** | Some image/other embeddings; when the model card says so | Smaller distance = closer |

**Watch the direction of the score.** Some stores return **similarity** (higher = better), others **distance** (lower = better). SQL Server's `VECTOR_DISTANCE('cosine', ...)` returns cosine **distance** = 1 − similarity, so you `ORDER BY` ascending. Always check before writing a threshold.

**Set the metric when you create the index** and use the one your embedding model recommends. Changing it later usually means rebuilding the index.

## 4. `Microsoft.Extensions.VectorData`: One API, Many Stores

`Microsoft.Extensions.VectorData` (often shortened to MEVD) does for vector stores what `IChatClient` does for chat models: one set of abstractions with **connectors** for in-memory, Azure AI Search, Qdrant, PostgreSQL, SQL Server, Cosmos DB, Redis and others. The connectors are published as `Microsoft.SemanticKernel.Connectors.*` packages but don't require using Semantic Kernel itself.

**Version note (hedged):** this library went through several previews with renamed types and attributes (for example `[VectorStoreRecordKey]` became `[VectorStoreKey]`, and `IVectorStoreRecordCollection` became `VectorStoreCollection`). The code below follows the GA-era API at the time of writing; if something doesn't compile, check the package version and its docs.

### The record class

```csharp
using Microsoft.Extensions.VectorData;

public sealed class PolicyChunk
{
    [VectorStoreKey]
    public string Id { get; set; } = "";                 // e.g. "gold-v3-p12-c2"

    [VectorStoreData(IsIndexed = true)]
    public string PolicyName { get; set; } = "";         // "Gold" - filterable

    [VectorStoreData(IsIndexed = true)]
    public int PolicyVersion { get; set; }

    [VectorStoreData(IsIndexed = true)]
    public DateTimeOffset EffectiveFrom { get; set; }

    [VectorStoreData]
    public string SourceFile { get; set; } = "";

    [VectorStoreData]
    public int Page { get; set; }

    [VectorStoreData(IsFullTextIndexed = true)]
    public string Text { get; set; } = "";               // shown to the LLM; full-text indexed for hybrid search

    [VectorStoreVector(Dimensions: 768, DistanceFunction = DistanceFunction.CosineSimilarity)]
    public ReadOnlyMemory<float>? Embedding { get; set; }
}
```

- `[VectorStoreKey]`: the unique ID (string, `Guid` or `int`/`long` depending on the connector).
- `[VectorStoreData]`: ordinary fields; `IsIndexed` makes them filterable; `IsFullTextIndexed` enables keyword search where supported.
- `[VectorStoreVector]`: the vector, with its dimensions and distance function. The index type (HNSW, flat, DiskANN) can also be set here where the connector supports it.

### In-memory connector for learning

```bash
dotnet new console -n VectorStoreDemo
cd VectorStoreDemo
dotnet add package Microsoft.Extensions.VectorData.Abstractions
dotnet add package Microsoft.SemanticKernel.Connectors.InMemory --prerelease
dotnet add package Microsoft.Extensions.AI
dotnet add package OllamaSharp
```

```csharp
using Microsoft.Extensions.AI;
using Microsoft.Extensions.VectorData;
using Microsoft.SemanticKernel.Connectors.InMemory;
using OllamaSharp;

IEmbeddingGenerator<string, Embedding<float>> embedder =
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text");

VectorStore store = new InMemoryVectorStore();
VectorStoreCollection<string, PolicyChunk> collection = store.GetCollection<string, PolicyChunk>("policy-chunks");
await collection.EnsureCollectionExistsAsync();          // creates the index if missing

// Upsert: insert or update by key
var chunks = new[]
{
    new PolicyChunk { Id = "gold-v3-p12-c1", PolicyName = "Gold", PolicyVersion = 3, Page = 12,
        SourceFile = "gold-policy-v3.pdf", EffectiveFrom = new(2026, 4, 1, 0, 0, 0, TimeSpan.Zero),
        Text = "Cataract surgery is covered after a waiting period of 24 months, up to Rs 40,000 per eye." },
    new PolicyChunk { Id = "silver-v2-p9-c4", PolicyName = "Silver", PolicyVersion = 2, Page = 9,
        SourceFile = "silver-policy-v2.pdf", EffectiveFrom = new(2025, 4, 1, 0, 0, 0, TimeSpan.Zero),
        Text = "Cataract surgery is covered after 24 months, up to Rs 25,000 per eye." },
    new PolicyChunk { Id = "gold-v3-p20-c2", PolicyName = "Gold", PolicyVersion = 3, Page = 20,
        SourceFile = "gold-policy-v3.pdf", EffectiveFrom = new(2026, 4, 1, 0, 0, 0, TimeSpan.Zero),
        Text = "Spectacles, contact lenses and hearing aids are not covered." }
};

var vectors = await embedder.GenerateAsync(chunks.Select(c => "search_document: " + c.Text));
for (int i = 0; i < chunks.Length; i++) chunks[i].Embedding = vectors[i].Vector;
await collection.UpsertAsync(chunks);

// Search with a metadata filter
var queryVector = (await embedder.GenerateAsync("search_query: Is lens surgery for clouded eyes covered?")).Vector;

await foreach (VectorSearchResult<PolicyChunk> hit in collection.SearchAsync(queryVector, top: 3,
                   new VectorSearchOptions<PolicyChunk> { Filter = c => c.PolicyName == "Gold" }))
{
    Console.WriteLine($"{hit.Score:0.000} [{hit.Record.SourceFile} p.{hit.Record.Page}] {hit.Record.Text}");
}
```

**Expected output** (scores vary):

```text
0.742 [gold-policy-v3.pdf p.12] Cataract surgery is covered after a waiting period of 24 months, up to Rs 40,000 per eye.
0.598 [gold-policy-v3.pdf p.20] Spectacles, contact lenses and hearing aids are not covered.
```

The Silver clause was excluded by the filter even though it's semantically close: exactly what you want when the claim is under a Gold policy.

**Other operations:** `GetAsync(key)`, `DeleteAsync(key)`, `EnsureCollectionDeletedAsync()`, and on some connectors `HybridSearchAsync` (vector + keyword). Some connectors can generate embeddings for you if you register an `IEmbeddingGenerator` and declare the vector property as `string` (hedged; check the connector docs).

**Swapping stores** is mostly a change of the `VectorStore` instance: `new QdrantVectorStore(...)`, `new AzureAISearchVectorStore(...)`, `new SqlServerVectorStore(...)`, `new PostgresVectorStore(...)`. Your record class and search code stay the same. Not every connector supports every feature (filters on arrays, hybrid search, certain key types), so check the connector's feature list.

## 5. SQL Server 2025 and Azure SQL

If the Claims platform already uses SQL Server (`TechNotesDb`), adding vectors to it means no new service to run, secure or back up. SQL Server 2025 and Azure SQL Database add a native **`VECTOR(n)`** data type and vector functions (hedged: feature availability and preview status vary by version and tier; check the docs).

### Table and query in T-SQL

```sql
CREATE TABLE dbo.PolicyChunks (
    ChunkId       INT IDENTITY      NOT NULL PRIMARY KEY,
    PolicyName    VARCHAR(20)       NOT NULL,     -- 'Gold', 'Silver'
    PolicyVersion INT               NOT NULL,
    EffectiveFrom DATE              NOT NULL,
    EffectiveTo   DATE              NULL,
    SourceFile    NVARCHAR(200)     NOT NULL,
    PageNumber    INT               NOT NULL,
    ChunkText     NVARCHAR(MAX)     NOT NULL,
    EmbeddingModel VARCHAR(100)     NOT NULL,
    Embedding     VECTOR(1536)      NOT NULL      -- must match the model's dimensions
);

CREATE INDEX IX_PolicyChunks_Policy ON dbo.PolicyChunks (PolicyName, EffectiveFrom);
```

Vectors can be inserted from a JSON array string, which SQL Server converts:

```sql
INSERT INTO dbo.PolicyChunks (PolicyName, PolicyVersion, EffectiveFrom, SourceFile, PageNumber, ChunkText, EmbeddingModel, Embedding)
VALUES ('Gold', 3, '2026-04-01', 'gold-policy-v3.pdf', 12,
        N'Cataract surgery is covered after a waiting period of 24 months, up to Rs 40,000 per eye.',
        'text-embedding-3-small', CAST(@embeddingJson AS VECTOR(1536)));
```

**Exact search with a filter** (`VECTOR_DISTANCE` returns a distance: lower = closer):

```sql
DECLARE @q VECTOR(1536) = CAST(@queryEmbeddingJson AS VECTOR(1536));

SELECT TOP (5)
       ChunkId, SourceFile, PageNumber, ChunkText,
       VECTOR_DISTANCE('cosine', Embedding, @q) AS Distance
FROM   dbo.PolicyChunks
WHERE  PolicyName = 'Gold'
  AND  EffectiveFrom <= '2026-03-02'
  AND  (EffectiveTo IS NULL OR EffectiveTo > '2026-03-02')
ORDER BY Distance;
```

This is an **exact (brute-force) scan** of the filtered rows, which is fast for tens or low hundreds of thousands of rows, especially after a normal index narrows them down by policy.

**Approximate vector indexes (preview at the time of writing, hedged).** SQL Server 2025 introduces `CREATE VECTOR INDEX ... WITH (METRIC = 'cosine', TYPE = 'diskann')` and a `VECTOR_SEARCH(...)` table function for ANN queries. Syntax, limitations (e.g. tables may become read-only while indexed in early previews) and availability are changing: check the current docs before depending on them.

### From C# with Dapper

```csharp
using System.Text.Json;
using Dapper;
using Microsoft.Data.SqlClient;

public sealed record ChunkHit(int ChunkId, string SourceFile, int PageNumber, string ChunkText, double Distance);

public async Task<IReadOnlyList<ChunkHit>> SearchAsync(SqlConnection conn, ReadOnlyMemory<float> query,
    string policyName, DateOnly claimDate, int top = 5)
{
    const string sql = """
        DECLARE @q VECTOR(1536) = CAST(@QueryJson AS VECTOR(1536));
        SELECT TOP (@Top) ChunkId, SourceFile, PageNumber, ChunkText,
               VECTOR_DISTANCE('cosine', Embedding, @q) AS Distance
        FROM dbo.PolicyChunks
        WHERE PolicyName = @PolicyName
          AND EffectiveFrom <= @ClaimDate AND (EffectiveTo IS NULL OR EffectiveTo > @ClaimDate)
        ORDER BY Distance;
        """;

    var rows = await conn.QueryAsync<ChunkHit>(sql, new
    {
        QueryJson = JsonSerializer.Serialize(query.ToArray()),     // "[0.012,-0.08,...]"
        Top = top,
        PolicyName = policyName,
        ClaimDate = claimDate.ToDateTime(TimeOnly.MinValue)
    });
    return rows.AsList();
}
```

Newer `Microsoft.Data.SqlClient` versions add a native `SqlVector<float>` parameter type that avoids JSON conversion (hedged; check your version).

### From EF Core

EF Core 10 adds SQL Server vector support (hedged: check the EF Core 10 "what's new" docs for exact names). The shape is roughly:

```csharp
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.Data.SqlTypes;
using Microsoft.EntityFrameworkCore;

public class PolicyChunkEntity
{
    public int ChunkId { get; set; }
    public string PolicyName { get; set; } = "";
    public string ChunkText { get; set; } = "";
    public int PageNumber { get; set; }

    [Column(TypeName = "vector(1536)")]
    public SqlVector<float> Embedding { get; set; }
}

var q = new SqlVector<float>(queryVector);
var hits = await db.PolicyChunks
    .Where(c => c.PolicyName == "Gold")
    .OrderBy(c => EF.Functions.VectorDistance("cosine", c.Embedding, q))
    .Take(5)
    .Select(c => new { c.ChunkId, c.PageNumber, c.ChunkText })
    .ToListAsync();
```

If your EF Core version lacks this, use `FromSql` with the T-SQL above, or Dapper. The MEVD `SqlServer` connector is a third option.

## 6. Azure AI Search

**Azure AI Search** is a managed search service with keyword (BM25), vector (HNSW or exhaustive KNN) and **hybrid** search, plus an optional **semantic ranker** that re-orders results using a language model (tier and pricing hedged). It's covered from the Azure side in Azure AI Services for .NET Developers; here is the vector part.

```bash
dotnet add package Azure.Search.Documents
dotnet add package Azure.Identity
```

**Create an index with a vector field (abridged)**

```csharp
using Azure.Identity;
using Azure.Search.Documents.Indexes;
using Azure.Search.Documents.Indexes.Models;

var indexClient = new SearchIndexClient(new Uri("https://srch-claims-dev.search.windows.net"), new DefaultAzureCredential());

var index = new SearchIndex("policy-chunks")
{
    Fields =
    {
        new SimpleField("id", SearchFieldDataType.String) { IsKey = true },
        new SimpleField("policyName", SearchFieldDataType.String) { IsFilterable = true, IsFacetable = true },
        new SimpleField("effectiveFrom", SearchFieldDataType.DateTimeOffset) { IsFilterable = true },
        new SimpleField("page", SearchFieldDataType.Int32),
        new SearchableField("text"),                                        // BM25 keyword search
        new VectorSearchField("textVector", 1536, "hnsw-profile")
    },
    VectorSearch = new VectorSearch
    {
        Algorithms = { new HnswAlgorithmConfiguration("hnsw-config") },
        Profiles = { new VectorSearchProfile("hnsw-profile", "hnsw-config") }
    }
};
await indexClient.CreateOrUpdateIndexAsync(index);
```

**Hybrid query with a filter**

```csharp
using Azure.Search.Documents;
using Azure.Search.Documents.Models;

var search = indexClient.GetSearchClient("policy-chunks");
var options = new SearchOptions
{
    Filter = "policyName eq 'Gold'",
    Size = 5,
    VectorSearch = new()
    {
        Queries = { new VectorizedQuery(queryVector) { KNearestNeighborsCount = 20, Fields = { "textVector" } } }
    }
};
// Passing search text AND a vector query = hybrid search; results merged with reciprocal rank fusion
SearchResults<PolicyChunkDoc> results = await search.SearchAsync<PolicyChunkDoc>("cataract ICD-10 H25", options);
```

Azure AI Search can also embed text for you (**integrated vectorization**, `VectorizableTextQuery`) and chunk documents with indexers and skillsets. Prices are per search unit and the service bills whether busy or idle (check pricing).

## 7. Qdrant via Docker

**Qdrant** is an open-source, dedicated vector database written in Rust. It's easy to run locally and has strong filtering.

```bash
docker run -d --name qdrant -p 6333:6333 -p 6334:6334 -v qdrant_data:/qdrant/storage qdrant/qdrant
# Dashboard: http://localhost:6333/dashboard ; gRPC on 6334 (used by the .NET client)
```

```bash
dotnet add package Microsoft.SemanticKernel.Connectors.Qdrant --prerelease
```

```csharp
using Microsoft.SemanticKernel.Connectors.Qdrant;
using Qdrant.Client;

VectorStore store = new QdrantVectorStore(new QdrantClient("localhost"), ownsClient: true);
var collection = store.GetCollection<Guid, PolicyChunkQ>("policy-chunks");   // Qdrant keys: Guid or ulong
await collection.EnsureCollectionExistsAsync();
// Same UpsertAsync / SearchAsync code as the in-memory example
```

Qdrant also runs as a managed cloud service. For production you handle persistence volumes, backups (snapshots), upgrades and security (API key, TLS) yourself if self-hosted.

## 8. PostgreSQL with pgvector

**pgvector** is a PostgreSQL extension adding a `vector` type, distance operators and HNSW/IVFFlat indexes. Available on Azure Database for PostgreSQL Flexible Server (enable the extension) and most hosted Postgres.

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE policy_chunks (
    id            BIGSERIAL PRIMARY KEY,
    policy_name   TEXT NOT NULL,
    effective_from DATE NOT NULL,
    page          INT NOT NULL,
    chunk_text    TEXT NOT NULL,
    embedding     vector(768) NOT NULL
);

CREATE INDEX ON policy_chunks USING hnsw (embedding vector_cosine_ops);

-- <=> is cosine distance (lower = closer); <-> is L2; <#> is negative inner product
SELECT id, page, chunk_text, embedding <=> $1 AS distance
FROM policy_chunks
WHERE policy_name = 'Gold'
ORDER BY embedding <=> $1
LIMIT 5;
```

From .NET use `Npgsql` with the `Pgvector` package (`Pgvector.Vector` type; EF Core support via `Pgvector.EntityFrameworkCore`) or the MEVD Postgres connector. Postgres full-text search (`tsvector`) lets you build hybrid search in SQL.

## 9. Azure Cosmos DB Vector Search

**Azure Cosmos DB for NoSQL** supports vector search on JSON documents (hedged: configure a vector embedding policy and vector index when creating the container; check current docs and SDK versions). Index types include flat, quantized flat and DiskANN.

```sql
SELECT TOP 5 c.id, c.page, c.text, VectorDistance(c.embedding, @queryVector) AS score
FROM c
WHERE c.policyName = 'Gold'
ORDER BY VectorDistance(c.embedding, @queryVector)
```

A good fit if your app already stores data in Cosmos DB, needs global distribution, or keeps chat history and memories there (Memory & Conversation State). There's also Azure Cosmos DB for MongoDB vCore with its own vector search.

## 10. Comparison

Illustrative; features and pricing change, so check current docs.

| Store | Ops effort | Cost profile | Filtering | Hybrid search | Best for |
| --- | --- | --- | --- | --- | --- |
| **In-memory (MEVD)** | None | Free | Basic | No | Learning, tests, tiny datasets |
| **SQL Server 2025 / Azure SQL** | Low if you already run it | Part of existing DB | Full SQL `WHERE`, joins to Claims tables | Manual (combine with full-text search) | Teams already on SQL Server; joins with business data |
| **Azure AI Search** | Low (managed) | Per search unit, always on | Good (OData filters, facets) | Built in, plus semantic ranker | Large corpora, best hybrid relevance, integrated chunking |
| **Qdrant** | Medium self-hosted; low on cloud | Free OSS / pay for cloud | Strong payload filters | Supported (sparse + dense) | Dedicated vector workloads, local dev in Docker |
| **PostgreSQL + pgvector** | Low if you already run Postgres | Part of existing DB | Full SQL | Manual with `tsvector` | Postgres shops |
| **Cosmos DB** | Low (managed) | RU-based | Good | Supported (check current status) | Apps already on Cosmos, global scale, chat memory |

## 11. Metadata Filtering

Vector similarity alone ignores business rules. Filtering makes results correct, not just similar.

**Claims Assistant filters**

| Filter | Why |
| --- | --- |
| `PolicyName == 'Gold'` | A Silver clause is wrong for a Gold claim, however similar |
| `EffectiveFrom <= claimDate < EffectiveTo` | The policy wording that applied on the claim date |
| `HospitalId == 3` | Hospital-specific tariff agreements |
| `DocumentType == 'Exclusions'` | Narrow a question to a section |
| `Region == 'West'` or tenant ID | Security trimming: users only retrieve what they may see |

**Pre-filtering vs post-filtering.** Some stores filter **before** the ANN search (correct but can be slower), others search first and filter **after** (fast, but if the top 5 were all Silver clauses, a Gold filter leaves zero). Good stores handle this for you; if you see "too few results with filters", ask for more candidates (`k = 50`) or check the store's filtering mode.

**Security trimming is mandatory, not optional.** If a document must not be seen by a user, filter it out in the query using the user's identity. Never rely on the prompt to "not mention" it.

## 12. Choosing a Store for the Claims Assistant

**Recommendation:**

1. **Learning and tests:** in-memory connector.
2. **Start in production with Azure SQL / SQL Server 2025** if the Claims platform already runs on SQL Server. Policy documents are thousands of chunks, not billions; exact `VECTOR_DISTANCE` over a policy-filtered set is fast; you reuse backups, security, monitoring and skills you already have; and you can join to `Policies` and `Claims` in the same query.
3. **Move to Azure AI Search at scale** or when relevance matters most: large and growing document sets (all claim notes, hospital correspondence), strong hybrid search with semantic ranking, and integrated ingestion. Using MEVD keeps the switch small.
4. Choose Qdrant, pgvector or Cosmos DB when they match infrastructure you already run.

```mermaid
graph TD
  A["Already on SQL Server?"] -->|Yes| B["Azure SQL / SQL Server 2025 VECTOR"]
  A -->|No| C["Already on Postgres or Cosmos?"]
  C -->|Postgres| D["pgvector"]
  C -->|Cosmos| E["Cosmos DB vector search"]
  C -->|Neither| F["Azure AI Search or Qdrant"]
  B --> G["Outgrowing it: millions of chunks, need hybrid + ranker"]
  G --> H["Azure AI Search"]
```

## 13. Backups and Re-Indexing

- **The vector store is not your source of truth.** The policy PDFs (in Blob Storage) and your ingestion code are. Treat the index as something you can rebuild.
- **Back up anyway**: rebuilding 100k chunks costs time and embedding fees. Database stores use normal backups; Qdrant uses snapshots; Azure AI Search has no built-in backup, so plan to re-index from source.
- **Re-index when** the embedding model changes, the chunking strategy changes, the metric changes, or documents change.
- **Blue/green re-indexing:** build `policy-chunks-v2` alongside `v1`, run your test questions against both, then switch an alias or config value. Delete `v1` after a safe period.
- **Incremental updates:** store a content hash per chunk and only re-embed changed chunks; delete chunks for removed documents (otherwise stale clauses keep appearing in answers).
- **Record** the embedding model, dimensions and chunking version with the index.

## 14. Practice

1. **Easy: In-memory store.** Load the 20 Gold clauses from Embeddings & Semantic Search into an in-memory MEVD collection and search with and without a filter.
   *Hint:* add a `Section` data field (`Coverage`, `Exclusions`, `Process`).
   *Solution sketch:* `Filter = c => c.Section == "Exclusions"` changes which clauses come back.

2. **Easy: Distance vs similarity.** Run the same query in MEVD (similarity score) and SQL Server (`VECTOR_DISTANCE`). Confirm distance ≈ 1 − similarity.
   *Hint:* use the same embedding for both.
   *Solution sketch:* values match within rounding; ordering flips direction.

3. **Medium: SQL Server vector table.** Create `dbo.PolicyChunks`, insert 20 clauses via Dapper with JSON vectors, and query top 3 filtered by policy and date.
   *Hint:* SQL Server 2025 Developer edition in Docker, or Azure SQL.
   *Solution sketch:* section 5's code; check that an expired version of a clause is excluded by the date filter.

4. **Medium: Qdrant swap.** Run Qdrant in Docker and swap the in-memory store for `QdrantVectorStore` without changing search code.
   *Hint:* Qdrant keys must be `Guid` or `ulong`.
   *Solution sketch:* change the key type and store construction; everything else stays.

5. **Hard: Blue/green re-index.** Build `policy-chunks-v1` with `all-minilm` and `policy-chunks-v2` with `nomic-embed-text`; compare top-1 accuracy on 10 labelled questions; switch config to the winner.
   *Hint:* store the model name in collection metadata or config.
   *Solution sketch:* an `IndexOptions { CollectionName, EmbeddingModel }` read at startup; fail if they don't match.

6. **Hard: Security trimming.** Add `AllowedRegion` to chunks and filter by the user's region claim in a minimal API.
   *Hint:* read `User.FindFirst("region")`.
   *Solution sketch:* the filter is built from the authenticated identity, never from the request body; write a test proving a West user can't retrieve East-only chunks.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A vector store adds scale (ANN indexes), persistence, metadata filtering and often hybrid search.
- HNSW is a layered graph ("highways to streets"); IVF searches only nearby clusters ("library sections"); both are approximate.
- Use the metric your embedding model recommends (usually cosine); know whether your store returns distance or similarity.
- `Microsoft.Extensions.VectorData` gives one API (`[VectorStoreKey]`, `[VectorStoreData]`, `[VectorStoreVector]`, `GetCollection`, `UpsertAsync`, `SearchAsync`) across many stores; API names changed during previews.
- SQL Server 2025 / Azure SQL has `VECTOR(n)` and `VECTOR_DISTANCE`; ANN vector indexes are newer and may be preview.
- Azure AI Search offers vector + hybrid + semantic ranking; Qdrant, pgvector and Cosmos DB are solid when they fit your stack.
- Filter by policy, version date, hospital and user permissions; security trimming happens in the query.
- For the Claims Assistant: start with Azure SQL if already on SQL Server; move to Azure AI Search at scale.
- The index is rebuildable; source documents are the truth. Re-index blue/green when models or chunking change.

**Cheat sheet**

```csharp
// MEVD record
public sealed class PolicyChunk
{
    [VectorStoreKey] public string Id { get; set; } = "";
    [VectorStoreData(IsIndexed = true)] public string PolicyName { get; set; } = "";
    [VectorStoreData] public string Text { get; set; } = "";
    [VectorStoreVector(Dimensions: 768, DistanceFunction = DistanceFunction.CosineSimilarity)]
    public ReadOnlyMemory<float>? Embedding { get; set; }
}

VectorStore store = new InMemoryVectorStore();   // or Qdrant/AzureAISearch/SqlServer/Postgres
var col = store.GetCollection<string, PolicyChunk>("policy-chunks");
await col.EnsureCollectionExistsAsync();
await col.UpsertAsync(chunks);
await foreach (var hit in col.SearchAsync(queryVector, top: 5,
    new VectorSearchOptions<PolicyChunk> { Filter = c => c.PolicyName == "Gold" }))
    Console.WriteLine($"{hit.Score} {hit.Record.Text}");
```

```sql
-- SQL Server 2025 / Azure SQL
Embedding VECTOR(1536) NOT NULL
SELECT TOP (5) ChunkText, VECTOR_DISTANCE('cosine', Embedding, @q) AS Distance
FROM dbo.PolicyChunks WHERE PolicyName = 'Gold' ORDER BY Distance;   -- lower = closer
-- pgvector: ORDER BY embedding <=> $1 LIMIT 5
```

**Checklist**

- [ ] Store chosen to match existing infrastructure and scale
- [ ] Vector dimensions and metric match the embedding model
- [ ] Score direction (distance vs similarity) understood before setting thresholds
- [ ] Metadata stored and indexed for filters (policy, version dates, hospital, page)
- [ ] Security trimming filters built from the user's identity
- [ ] Hybrid search available or planned for codes and names
- [ ] Embedding model and chunking version recorded with the index
- [ ] Re-index plan: rebuild from source, blue/green switch, delete stale chunks
- [ ] Backups or a tested rebuild procedure

**Interview questions (short answers)**

1. **Why use a vector database instead of a list in memory?** Scale with ANN indexes, persistence, metadata filtering, hybrid search and operational features like backups.
2. **What is ANN search?** Approximate nearest neighbour: index structures that find nearly all of the true closest vectors much faster than checking every one.
3. **Explain HNSW simply.** A layered graph: search starts on sparse "highway" links and descends to denser local links, greedily moving closer to the query.
4. **Explain IVF simply.** Vectors are grouped into clusters; a search only checks the clusters nearest the query.
5. **What is recall in vector search?** The share of true top-k results an approximate index returns.
6. **What does `VECTOR_DISTANCE('cosine', a, b)` return?** Cosine distance (1 − similarity), so lower is closer and you order ascending.
7. **What are the main MEVD attributes?** `[VectorStoreKey]`, `[VectorStoreData]` (with `IsIndexed`/`IsFullTextIndexed`) and `[VectorStoreVector]` with dimensions and distance function.
8. **Why is metadata filtering important for the Claims Assistant?** Similar text from the wrong policy or version gives wrong answers; filters enforce policy, date and permissions.
9. **Pre-filtering vs post-filtering?** Pre-filtering restricts candidates before vector search; post-filtering searches first and may leave too few results after filtering.
10. **When would you choose SQL Server for vectors?** When you already run it, data volumes are moderate, and you want joins with business tables and existing backups/security.
11. **When would you choose Azure AI Search?** Large corpora, strong hybrid search and semantic ranking, and managed ingestion.
12. **What is hybrid search?** Combining keyword (BM25) and vector results into one ranking, often with reciprocal rank fusion.
13. **What must you do when changing the embedding model?** Re-embed everything into a new index, verify, then switch; never mix models.
14. **Is the vector index the source of truth?** No; the source documents are. The index should be rebuildable.
15. **How do you prevent users retrieving documents they may not see?** Filter by their identity in the retrieval query (security trimming); never rely on the prompt.
