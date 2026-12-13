# Embeddings & Semantic Search

Embeddings turn text into lists of numbers that capture meaning, so a computer can tell that "eye lens clouding" and "cataract" are about the same thing. This page explains embeddings without maths, generates them in C#, and builds a working semantic search over policy clauses: the foundation for RAG.

**What you'll learn**

- What an embedding is, what "dimensions" means, and how similarity works (cosine similarity, with a picture)
- Generating embeddings with `IEmbeddingGenerator` (OpenAI/Azure OpenAI, Ollama), and batching
- A complete, runnable semantic search over 20 policy clauses in memory
- When keyword search beats semantic search and vice versa
- Choosing an embedding model (size, languages including Hindi, cost), normalisation, storage and re-embedding
- Bonus ideas: clustering and duplicate-claim detection

**Prerequisites:** Your First Chat App with Microsoft.Extensions.AI, How LLMs Work (Developer's View). Setting Up: Keys, Models & Local AI for Ollama.

## 1. What Is an Embedding?

An **embedding** is a list of numbers (a **vector**) that represents the meaning of a piece of text. An **embedding model** is a model trained to produce these vectors so that texts with similar meaning get similar numbers.

**The map analogy.** Imagine a map where every sentence is a pin. The embedding model places pins so that sentences about similar things land close together: "cataract surgery", "lens replacement operation" and "eye lens clouding" are pins in the same neighbourhood; "room rent limit" is across town; "the cricket score" is in another city. An embedding is just the pin's coordinates.

A real map has 2 coordinates (latitude, longitude). Embedding models use hundreds or thousands, because meaning has many more directions than "north" and "east": topic, tone, medical vs financial, positive vs negative, and many directions no one has a name for.

```text
"Cataract surgery is covered after 24 months"
   -> [0.021, -0.113, 0.087, 0.004, ..., -0.052]    (e.g. 768 or 1536 numbers)
```

**Key facts**

- The numbers mean nothing individually. Only **distances between vectors** matter.
- The same model always gives the same vector for the same text (unlike chat models, there's no randomness).
- Vectors from **different models are not comparable**. Never mix them in one search.
- An embedding model doesn't generate text. It reads text and outputs one vector. It's much cheaper and faster than a chat model.

## 2. Dimensions

**Dimensions** = how many numbers are in each vector. Typical sizes (illustrative; check the model's documentation):

| Model (examples, check current models) | Dimensions | Where it runs |
| --- | --- | --- |
| `all-minilm` (Ollama) | 384 | Local, very small |
| `nomic-embed-text` (Ollama) | 768 | Local |
| OpenAI `text-embedding-3-small` (e.g.) | 1536 (can be shortened) | Cloud |
| OpenAI `text-embedding-3-large` (e.g.) | 3072 (can be shortened) | Cloud |

**More dimensions** can capture finer detail but cost more storage and slightly slower search. A million 1536-dimension `float` vectors take about 1,000,000 × 1536 × 4 bytes ≈ 6 GB. Some models let you request fewer dimensions with a small quality loss, which is a useful cost lever.

## 3. Similarity: How Close Are Two Meanings?

To search, you compare the question's vector with each document's vector and pick the closest. The most common measure is **cosine similarity**.

**The 2D picture.** Pretend vectors have only two dimensions and draw them as arrows from the origin:

```text
   y
   ^
   |        B "lens replacement surgery"
   |      /
   |    /   A "cataract operation"
   |  / __/
   |/_/_____________ C "room rent capped at 1% of sum insured"
   +-------------------------------------> x
```

- A and B point in almost the **same direction**: the angle between them is small, so they are similar.
- A and C point in **different directions**: the angle is large, so they're unrelated.

Cosine similarity is the cosine of that angle:

| Angle between arrows | Cosine similarity | Meaning |
| --- | --- | --- |
| 0° (same direction) | 1.0 | Same meaning |
| 90° (perpendicular) | 0.0 | Unrelated |
| 180° (opposite) | -1.0 | Opposite (rare in practice with text) |

It looks only at **direction**, not arrow length, which is why a short question can match a long paragraph about the same topic.

In practice, text similarities usually fall in a narrow band (e.g. 0.3 to 0.9 depending on the model), so "0.8" isn't universally "good". Compare results **relative to each other** and tune any thresholds on your own data.

**In C#** you don't write the maths. `System.Numerics.Tensors` provides a fast, SIMD-accelerated implementation:

```bash
dotnet add package System.Numerics.Tensors
```

```csharp
using System.Numerics.Tensors;

float[] a = [0.9f, 0.4f];   // "cataract operation"
float[] b = [0.8f, 0.6f];   // "lens replacement surgery"
float[] d = [0.1f, 1.0f];   // something unrelated

Console.WriteLine(TensorPrimitives.CosineSimilarity(a, b).ToString("0.000")); // 0.975
Console.WriteLine(TensorPrimitives.CosineSimilarity(a, d).ToString("0.000")); // 0.495
```

Toy 2D vectors only illustrate the idea; real embeddings have hundreds of dimensions, which is how they can keep many unrelated topics apart.

**Other metrics** you'll meet in vector databases:

| Metric | What it measures | Note |
| --- | --- | --- |
| Cosine similarity | Angle between vectors | Default for text |
| Dot product | Angle and length | Same ranking as cosine if vectors are normalised; faster |
| Euclidean (L2) distance | Straight-line distance | Smaller = closer; same ranking as cosine on normalised vectors |

## 4. Generating Embeddings with `IEmbeddingGenerator`

`Microsoft.Extensions.AI` defines `IEmbeddingGenerator<TInput, TEmbedding>`. For text it's `IEmbeddingGenerator<string, Embedding<float>>`: give it strings, get back `Embedding<float>` objects whose `Vector` is a `ReadOnlyMemory<float>`. Like `IChatClient`, it hides the provider.

### Local with Ollama (free, good for learning)

```bash
ollama pull nomic-embed-text      # 768 dimensions (model names hedged; check the Ollama library)
ollama pull all-minilm            # 384 dimensions, smaller and faster
```

```csharp
using Microsoft.Extensions.AI;
using OllamaSharp;

IEmbeddingGenerator<string, Embedding<float>> generator =
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text");

Embedding<float> e = await generator.GenerateAsync("Cataract surgery is covered after 24 months.");
Console.WriteLine($"{e.Vector.Length} dimensions, first values: " +
    string.Join(", ", e.Vector.Span[..4].ToArray().Select(v => v.ToString("0.000"))));
```

```text
768 dimensions, first values: 0.412, -0.085, -3.170, 0.226
```

(The exact numbers depend on the model version.) Some models expect a **task prefix** such as `search_query: ` for questions and `search_document: ` for passages; `nomic-embed-text` is one of them (hedged, check the model card). Using the right prefixes can noticeably improve results.

**Method names.** Recent versions expose `GenerateAsync(IEnumerable<string>)` returning `GeneratedEmbeddings<Embedding<float>>`, plus convenience extensions like `GenerateAsync(string)` and `GenerateVectorAsync(string)` returning `ReadOnlyMemory<float>` directly. Earlier previews used slightly different names; check your package version.

### OpenAI and Azure OpenAI

```csharp
using Azure.AI.OpenAI;
using Azure.Identity;
using Microsoft.Extensions.AI;

// Azure OpenAI in Azure AI Foundry: "policy-embeddings" is your deployment name
IEmbeddingGenerator<string, Embedding<float>> generator =
    new AzureOpenAIClient(new Uri("https://ai-claims-dev.openai.azure.com/"), new DefaultAzureCredential())
        .GetEmbeddingClient("policy-embeddings")
        .AsIEmbeddingGenerator();

// OpenAI directly (key from user-secrets/environment, never in code)
// IEmbeddingGenerator<string, Embedding<float>> generator =
//     new OpenAI.Embeddings.EmbeddingClient("text-embedding-3-small", apiKey).AsIEmbeddingGenerator();
```

**Claude?** Anthropic doesn't offer its own embedding model at the time of writing; its docs point to third-party embedding providers. It's normal to use one provider for chat and another for embeddings: they're independent.

### In ASP.NET Core

```csharp
builder.Services.AddEmbeddingGenerator(sp =>
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text"))
    .UseLogging()
    .UseOpenTelemetry();

public sealed class PolicySearch(IEmbeddingGenerator<string, Embedding<float>> embeddings) { /* ... */ }
```

## 5. Batching

Embedding 5,000 policy chunks one HTTP call at a time is slow. Most providers accept **many inputs per request**, so pass a list:

```csharp
string[] texts = ["clause one ...", "clause two ...", "clause three ..."];
GeneratedEmbeddings<Embedding<float>> results = await generator.GenerateAsync(texts);

for (int i = 0; i < texts.Length; i++)
    Console.WriteLine($"{i}: {results[i].Vector.Length} dims");
```

Results come back **in the same order** as inputs.

**Practical batching rules**

- Providers cap items per request and tokens per request (limits illustrative; check the docs). Batches of 16–100 are a safe start.
- Each input has a token limit (often a few thousand tokens). Longer text must be **chunked** first (Retrieval-Augmented Generation (RAG) and Better RAG cover chunking).
- Respect rate limits: run a few batches in parallel at most, with retry on 429.
- Embeddings are **deterministic**, so cache them. Never re-embed unchanged text.

```csharp
static async Task<List<ReadOnlyMemory<float>>> EmbedInBatchesAsync(
    IEmbeddingGenerator<string, Embedding<float>> gen, IReadOnlyList<string> texts, int batchSize = 32,
    CancellationToken ct = default)
{
    var all = new List<ReadOnlyMemory<float>>(texts.Count);
    foreach (var batch in texts.Chunk(batchSize))
    {
        var result = await gen.GenerateAsync(batch, cancellationToken: ct);
        all.AddRange(result.Select(e => e.Vector));
    }
    return all;
}
```

## 6. Full Example: Semantic Search over 20 Policy Clauses

A complete console app. It embeds 20 clauses from a fictional "Gold" health policy, then finds the best matches for questions written in everyday language.

```bash
dotnet new console -n PolicySearch
cd PolicySearch
dotnet add package Microsoft.Extensions.AI
dotnet add package OllamaSharp
dotnet add package System.Numerics.Tensors
ollama pull nomic-embed-text
```

```csharp
// Program.cs
using System.Numerics.Tensors;
using Microsoft.Extensions.AI;
using OllamaSharp;

IEmbeddingGenerator<string, Embedding<float>> generator =
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text");

PolicyClause[] clauses =
[
    new("GOLD-1.1", "Hospitalisation expenses for a minimum of 24 hours are covered up to the sum insured."),
    new("GOLD-1.2", "Room rent is limited to 1% of the sum insured per day; ICU charges up to 2% per day."),
    new("GOLD-1.3", "Pre-hospitalisation expenses for 30 days and post-hospitalisation expenses for 60 days are covered."),
    new("GOLD-1.4", "Day-care procedures that do not need 24-hour admission, such as dialysis and chemotherapy, are covered."),
    new("GOLD-2.1", "Cataract surgery is covered after a waiting period of 24 months, up to Rs 40,000 per eye."),
    new("GOLD-2.2", "Joint replacement surgery is covered after a waiting period of 36 months."),
    new("GOLD-2.3", "Pre-existing diseases are covered after 36 months of continuous coverage."),
    new("GOLD-2.4", "Hernia, piles and kidney stone treatment have a 24-month waiting period."),
    new("GOLD-3.1", "Maternity expenses, including normal and caesarean delivery, are covered up to Rs 50,000 after 9 months."),
    new("GOLD-3.2", "Newborn baby cover starts from day one until the policy renewal date."),
    new("GOLD-4.1", "Ambulance charges are covered up to Rs 2,000 per hospitalisation."),
    new("GOLD-4.2", "Ayurveda, Unani, Siddha and Homeopathy (AYUSH) treatment in a government-recognised hospital is covered."),
    new("GOLD-4.3", "A free annual health check-up is available after every claim-free year."),
    new("GOLD-5.1", "Cosmetic and plastic surgery is excluded unless needed after an accident or for cancer treatment."),
    new("GOLD-5.2", "Dental treatment is excluded unless it requires hospitalisation due to an accident."),
    new("GOLD-5.3", "Spectacles, contact lenses and hearing aids are not covered."),
    new("GOLD-5.4", "Injuries from adventure sports or self-inflicted harm are excluded."),
    new("GOLD-6.1", "Cashless claims must be pre-authorised by the TPA at least 48 hours before planned admission."),
    new("GOLD-6.2", "Reimbursement claims must be submitted within 30 days of discharge with original bills."),
    new("GOLD-6.3", "A co-payment of 20% applies to all claims for insured persons aged 60 and above.")
];

// 1. Index: embed all clauses in one batch (once; in real apps you store these)
var vectors = await generator.GenerateAsync(clauses.Select(c => "search_document: " + c.Text));
var index = clauses.Zip(vectors, (clause, emb) => (clause, vector: emb.Vector)).ToList();
Console.WriteLine($"Indexed {index.Count} clauses ({index[0].vector.Length} dimensions)\n");

// 2. Search
string[] questions =
[
    "Will the policy pay for an operation for clouding of the eye lens?",
    "My father is 65. Does he have to pay part of the bill?",
    "Is a root canal covered?",
    "How long after discharge can I send my claim?",
    "Can I get reimbursed for new glasses?"
];

foreach (var q in questions)
{
    var queryVector = (await generator.GenerateAsync("search_query: " + q)).Vector;

    var top = index
        .Select(item => (item.clause, score: TensorPrimitives.CosineSimilarity(queryVector.Span, item.vector.Span)))
        .OrderByDescending(x => x.score)
        .Take(3);

    Console.WriteLine($"Q: {q}");
    foreach (var (clause, score) in top)
        Console.WriteLine($"   {score:0.000}  [{clause.Id}] {clause.Text}");
    Console.WriteLine();
}

record PolicyClause(string Id, string Text);
```

**Expected output** (scores and exact order vary by model and version):

```text
Indexed 20 clauses (768 dimensions)

Q: Will the policy pay for an operation for clouding of the eye lens?
   0.741  [GOLD-2.1] Cataract surgery is covered after a waiting period of 24 months, up to Rs 40,000 per eye.
   0.602  [GOLD-5.3] Spectacles, contact lenses and hearing aids are not covered.
   0.571  [GOLD-5.1] Cosmetic and plastic surgery is excluded unless needed after an accident ...

Q: My father is 65. Does he have to pay part of the bill?
   0.702  [GOLD-6.3] A co-payment of 20% applies to all claims for insured persons aged 60 and above.
   ...

Q: Is a root canal covered?
   0.688  [GOLD-5.2] Dental treatment is excluded unless it requires hospitalisation due to an accident.
   ...
```

**What just happened.** The first question never uses the word "cataract", yet the cataract clause wins, because the embedding model learned that clouding of the eye lens **is** a cataract. A root canal matched "dental treatment" the same way. That is semantic search.

**Notice what it doesn't do.** It finds the relevant clause; it doesn't answer "yes, after 24 months, up to Rs 40,000". Turning retrieved clauses into a grounded answer is RAG (the next-but-one page). Also notice the second-best results: "spectacles" is nearby because it's about eyes. Semantic search returns the **closest** items, never "nothing", so you need a cut-off or a later step that checks relevance.

**Brute force is fine here.** Comparing one query against 20 (or 20,000) vectors in memory takes microseconds to milliseconds. Vector databases (next page) matter when you have millions of vectors, need filtering, or need persistence.

## 7. Keyword vs Semantic Search

**Keyword search** (also called lexical or full-text search; the classic algorithm is **BM25**) matches the actual words. **Semantic search** matches meaning. Each wins in different situations.

| Query | Keyword search | Semantic search | Winner |
| --- | --- | --- | --- |
| "eye lens clouding operation" | Misses "cataract" clause (no shared words) | Finds cataract clause | Semantic |
| "ICD-10 H25" (code for age-related cataract) | Exact match on documents containing "H25" | Codes have little "meaning"; may return random eye clauses | Keyword |
| "policy GOLD-2.1" | Exact hit | Fuzzy; may return similar clauses | Keyword |
| "can my dad pay less if he is old" | Weak (shares only "pay") | Finds co-payment clause | Semantic |
| "Lifeline Hospital" (a name) | Exact hit | May match other hospital names | Keyword |
| Hindi question on an English policy | No shared words | Works with a multilingual model | Semantic |
| "not covered" vs "covered" | Matches both | May treat as similar (negation is a known weakness) | Neither alone; verify with the LLM |

**The lesson:** real systems use **hybrid search**, combining both and merging the rankings. Better RAG explains hybrid search and reciprocal rank fusion; Vector Databases shows which stores support it.

## 8. Choosing an Embedding Model

| Factor | What to check |
| --- | --- |
| **Quality on your data** | Public leaderboards (e.g. MTEB) are a guide; your own 30-question test is the real answer |
| **Dimensions / size** | Storage and search cost; whether shortened dimensions are supported |
| **Max input length** | Tokens per input; affects chunk size |
| **Languages** | Many Indian customers write in Hindi, Marathi, Tamil, or mixed "Hinglish". Choose a model documented as multilingual and test it with real examples; support for Indian languages varies widely (hedged) |
| **Cost** | Embedding is cheap per token compared with chat (illustrative; check pricing), but re-embedding millions of chunks adds up |
| **Where it runs / data rules** | Policy documents may be fine in the cloud; claim notes with PHI may need a region-bound service or a local model |
| **Stability** | Will the model stay available? Changing it means re-embedding everything (section 11) |

**A sensible start for the Claims Assistant:** a hosted model such as Azure OpenAI's text embedding models (e.g. `text-embedding-3-small`) in an Indian Azure region if available for your subscription, or `nomic-embed-text` locally while learning. Run the same golden questions against two candidates and keep the winner.

## 9. Normalisation

**Normalising** a vector means scaling it to length 1 without changing its direction. On normalised vectors, cosine similarity equals the dot product, which is cheaper to compute, and many vector databases assume or recommend it.

```csharp
using System.Numerics.Tensors;

static float[] Normalize(ReadOnlySpan<float> v)
{
    float norm = TensorPrimitives.Norm(v);          // vector length
    var result = new float[v.Length];
    TensorPrimitives.Divide(v, norm, result);
    return result;
}

float[] q = Normalize(queryVector.Span);
float[] d = Normalize(docVector.Span);
float dot = TensorPrimitives.Dot(q, d);             // equals cosine similarity now
```

Many hosted models (OpenAI's, for example) already return normalised vectors; local models may not. Check once (`TensorPrimitives.Norm(v)` close to 1.0 means normalised) and normalise consistently for **both** documents and queries.

## 10. Storing Embeddings

For 20 clauses, a `List` in memory is fine. Real apps need to store vectors with their source text and metadata, so you don't re-embed on every start.

**What to store per chunk**

| Field | Example | Why |
| --- | --- | --- |
| Id | `GOLD-v3-p12-c2` | Stable key for upserts |
| Text | "Cataract surgery is covered ..." | Shown to the LLM and the user |
| Vector | `float[768]` | Search |
| Source | `gold-policy-v3.pdf`, page 12 | Citations |
| Metadata | policy = Gold, version = 3, effective = 2026-04-01 | Filtering |
| Embedding model + version | `nomic-embed-text@v1.5` | Know when to re-embed |
| Content hash | SHA-256 of text | Skip unchanged chunks |

**Options:** a JSON file (learning only), SQL Server 2025 / Azure SQL `VECTOR` columns, PostgreSQL pgvector, Azure AI Search, Qdrant, Cosmos DB. Vector Databases compares them.

**A quick file cache for experiments**

```csharp
using System.Text.Json;

record StoredClause(string Id, string Text, string Model, float[] Vector);

static async Task SaveAsync(string path, IEnumerable<StoredClause> items) =>
    await File.WriteAllTextAsync(path, JsonSerializer.Serialize(items));

static async Task<List<StoredClause>> LoadAsync(string path) =>
    File.Exists(path) ? JsonSerializer.Deserialize<List<StoredClause>>(await File.ReadAllTextAsync(path))! : [];
```

## 11. Re-Embedding When the Model Changes

Vectors from different models live on different "maps". A query embedded with model B compared against documents embedded with model A gives meaningless scores, **with no error message**. That's what makes it dangerous.

**Rules**

1. Record the model name (and version/dimensions) with every vector.
2. When you change model, **re-embed everything** into a **new** index or collection, then switch queries over (blue/green).
3. Keep the old index until the new one is verified on your test questions, then delete it.
4. Check at startup that the query model matches the index's model; fail loudly if not.

```csharp
if (indexInfo.EmbeddingModel != options.EmbeddingModel)
    throw new InvalidOperationException(
        $"Index built with {indexInfo.EmbeddingModel} but queries use {options.EmbeddingModel}. Re-index first.");
```

Re-embedding also happens when you change chunking, text cleaning or task prefixes, because the inputs changed.

## 12. Beyond Search: Clustering and Duplicate-Claim Detection

Embeddings are useful for more than search.

**Clustering** groups similar items. Embed 2,000 complaint emails, cluster them (e.g. k-means with ML.NET, see Classic Machine Learning with ML.NET), and read a few from each cluster: you discover themes like "TPA not answering phone" that weren't in your category list.

**Duplicate or near-duplicate claim detection (an idea, not a fraud system).** Embed a short text description of each claim (hospital, diagnosis, procedure, dates, amount band) and look for very close pairs within a time window:

```csharp
// For a new claim, find existing claims whose description vectors are extremely close
var suspects = recentClaims
    .Select(c => (c.ClaimId, score: TensorPrimitives.CosineSimilarity(newClaimVector.Span, c.Vector.Span)))
    .Where(x => x.score > 0.95f)                // threshold tuned on real labelled pairs
    .OrderByDescending(x => x.score)
    .ToList();
// Output goes to a human reviewer as "possible duplicate of 1001", never auto-rejects
```

Combine with exact rules (same patient, same hospital, overlapping dates), which are cheaper and more reliable. A similarity score is a **hint for a human**, never a decision, and fairness matters: test that it doesn't flag certain hospitals or regions unfairly (Responsible AI & Privacy).

## 13. Practice

1. **Easy: Similarity table.** Embed five sentences (two about cataracts, two about maternity, one about cricket) and print a 5×5 cosine similarity table.
   *Hint:* nested loops with `TensorPrimitives.CosineSimilarity`.
   *Solution sketch:* same-topic pairs score highest; the cricket sentence is low against all.

2. **Easy: Model comparison.** Run the 20-clause search with `all-minilm` and `nomic-embed-text`. Which gets all five questions right?
   *Hint:* change one string; drop the `search_` prefixes for `all-minilm`.
   *Solution sketch:* record top-1 accuracy for each; note dimensions and speed.

3. **Medium: Keyword vs semantic.** Add a simple keyword scorer (count shared lowercase words) and compare it with semantic search on 10 questions, including "GOLD-6.3" and "ICD-10 H25".
   *Hint:* add a clause mentioning "ICD-10 H25" to the list.
   *Solution sketch:* keyword wins on codes and IDs; semantic wins on paraphrases. Motivates hybrid search.

4. **Medium: Persisted index with hashes.** Save vectors to a JSON file with a content hash; on restart only embed new or changed clauses.
   *Hint:* `SHA256.HashData(Encoding.UTF8.GetBytes(text))`.
   *Solution sketch:* dictionary of id → (hash, vector); embed only where the hash differs; store the model name and refuse to load a file from a different model.

5. **Hard: Hindi questions.** Ask three questions in Hindi (e.g. about cataract cover) against the English clauses with two models. Which handles it?
   *Hint:* check each model card for multilingual support.
   *Solution sketch:* English-only models give weak, near-random matches; multilingual models find the right clause. Decide whether to translate queries first if your model is English-only.

6. **Hard: Possible duplicates.** Create 30 fake claim descriptions including three near-duplicates and find pairs above a threshold.
   *Hint:* compare every pair (n² is fine for 30); try thresholds 0.90–0.98.
   *Solution sketch:* print pairs with scores; pick the threshold that finds the planted pairs with fewest false alarms; output for human review only.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- An embedding is a vector of numbers representing meaning; similar meanings produce nearby vectors.
- Dimensions = vector length; more dimensions cost more storage, not always better quality.
- Cosine similarity compares direction: 1 = same meaning, 0 = unrelated. Judge scores relatively and tune thresholds on your data.
- Use `IEmbeddingGenerator<string, Embedding<float>>` for provider-neutral code; batch inputs and cache results.
- Semantic search finds paraphrases; keyword search finds exact codes, IDs and names. Use hybrid in production.
- Choose models by testing on your data, including Hindi or other Indian languages if users write them.
- Never mix vectors from different models; store the model name and re-embed everything when it changes.
- Normalise consistently; on normalised vectors dot product equals cosine.
- Semantic search always returns something: add thresholds or a relevance check.
- Similarity-based duplicate detection is a hint for humans, not a decision.

**Cheat sheet**

```csharp
// Packages: Microsoft.Extensions.AI, OllamaSharp (or Microsoft.Extensions.AI.OpenAI), System.Numerics.Tensors
IEmbeddingGenerator<string, Embedding<float>> gen =
    new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text");
// Azure: new AzureOpenAIClient(endpoint, new DefaultAzureCredential()).GetEmbeddingClient("deployment").AsIEmbeddingGenerator();

var one  = await gen.GenerateAsync("text");                 // Embedding<float>
var many = await gen.GenerateAsync(["a", "b", "c"]);        // same order as input
ReadOnlyMemory<float> v = one.Vector;

float score = TensorPrimitives.CosineSimilarity(q.Span, d.Span);
var top = docs.OrderByDescending(x => TensorPrimitives.CosineSimilarity(q.Span, x.Vector.Span)).Take(3);

// DI
builder.Services.AddEmbeddingGenerator(sp => new OllamaApiClient(new Uri("http://localhost:11434"), "nomic-embed-text"));
```

**Checklist**

- [ ] Embedding model chosen by testing on real questions (and languages)
- [ ] Same model and prefixes used for documents and queries
- [ ] Inputs batched; long texts chunked first
- [ ] Vectors cached/stored with text, source, metadata, model name and content hash
- [ ] Normalisation consistent with the chosen metric
- [ ] Relevance threshold or later relevance check in place
- [ ] Keyword or hybrid search considered for codes, IDs and names
- [ ] Re-embedding plan (new index, verify, switch) documented
- [ ] PHI in text to embed minimised; provider terms checked

**Interview questions (short answers)**

1. **What is an embedding?** A fixed-length vector of numbers produced by a model so that texts with similar meaning have nearby vectors.
2. **What are dimensions?** The number of values in each vector, e.g. 384, 768 or 1536; set by the model.
3. **What does cosine similarity measure?** The angle between two vectors: 1 means same direction (similar meaning), 0 means unrelated.
4. **Why can't you compare vectors from two different models?** Each model has its own coordinate space; scores across models are meaningless, and there's no error to warn you.
5. **What interface does Microsoft.Extensions.AI use for embeddings?** `IEmbeddingGenerator<string, Embedding<float>>` with `GenerateAsync`.
6. **Why batch embedding calls?** Fewer HTTP round trips, higher throughput, and better use of rate limits.
7. **When does keyword search beat semantic search?** For exact codes, IDs and names like "ICD-10 H25" or "GOLD-6.3", which have little semantic meaning.
8. **When does semantic search win?** For paraphrases and everyday language, e.g. "eye lens clouding" finding "cataract surgery", and cross-language queries.
9. **What is normalisation and why does it matter?** Scaling vectors to length 1 so dot product equals cosine similarity; it must be consistent across documents and queries.
10. **What should you store with each vector?** Id, source text, source location (file/page), metadata for filtering, the embedding model name and a content hash.
11. **What happens when you change the embedding model?** You must re-embed all documents into a new index, verify, then switch queries over.
12. **Does semantic search ever return no results?** Not by itself; it always returns the nearest items, so you need thresholds or a relevance check.
13. **How would you handle Hindi queries over English policies?** Use and test a multilingual embedding model, or translate queries before embedding.
14. **Is embedding expensive?** Usually much cheaper than chat per token (check pricing), but re-embedding large corpora still costs; cache vectors.
15. **Can embeddings detect duplicate claims?** They can flag near-duplicate descriptions for a human reviewer, combined with exact rules; never auto-reject.
