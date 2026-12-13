# Better RAG

The minimal RAG from the previous page works on a demo and disappoints on real policy documents. This page shows how to find out why (measure retrieval first) and the techniques that fix most problems: better chunking, metadata, hybrid search, re-ranking, query rewriting, date-aware filtering, tables, parent-document retrieval, conversation-aware retrieval, page-level citations and fresh indexes.

**What you'll learn**

- Measuring retrieval with recall@k and a small labelled question set, before changing anything
- Chunking strategies (fixed, by heading, semantic), adding headings to chunks, and useful metadata
- Hybrid search with reciprocal rank fusion (RRF), explained with a tiny example
- Re-ranking, query rewriting and multi-query retrieval
- Filtering by policy version and date: "which wording applied on the claim date?"
- Tables, parent-document retrieval, follow-up questions, page citations and re-ingestion pipelines
- GraphRAG and agentic RAG in brief, and a before/after table for the Claims Assistant

**Prerequisites:** Retrieval-Augmented Generation (RAG), Vector Databases, Embeddings & Semantic Search.

## 1. Measure Retrieval First

Most bad RAG answers are **retrieval failures**: the right passage never reached the model. If the cataract clause isn't in the top 5, no prompt can fix the answer. So measure retrieval on its own before touching prompts or models.

### Build a small labelled question set

A **labelled question set** (also called a golden set) is a list of realistic questions, each tagged with the chunk(s) or page(s) that contain the answer. 30–50 questions is enough to start. Write them with a claims officer, using their wording (including short, messy questions).

```json
[
  { "id": "q01", "question": "Is cataract surgery covered under Gold?", "policy": "Gold",
    "expected": ["gold-policy-v3:12"] },
  { "id": "q02", "question": "co-pay for senior citizens", "policy": "Gold",
    "expected": ["gold-policy-v3:27"] },
  { "id": "q03", "question": "ICD-10 H25 waiting period", "policy": "Gold",
    "expected": ["gold-policy-v3:12"] },
  { "id": "q04", "question": "room rent limit ICU", "policy": "Silver",
    "expected": ["silver-policy-v2:6"] },
  { "id": "q05", "question": "Does Gold cover robotic surgery abroad?", "policy": "Gold",
    "expected": [] }
]
```

Include **unanswerable** questions (empty `expected`) so you also test the "not found" path.

### Metrics

- **Recall@k**: of the questions that have an answer, what fraction had at least one expected page in the top k results? "Recall@5 = 0.80" means 80% of questions had the right passage among the 5 retrieved.
- **MRR (mean reciprocal rank)**: on average, how high was the first correct result? Rank 1 scores 1, rank 2 scores 0.5, rank 3 scores 0.33, missing scores 0. Higher is better.

```csharp
using System.Text.Json;

public sealed record LabelledQuestion(string Id, string Question, string Policy, string[] Expected);

public static class RetrievalEval
{
    public static async Task RunAsync(IReadOnlyList<LabelledQuestion> set,
        Func<string, string, Task<IReadOnlyList<string>>> retrieve, int k = 5)
    {
        int answerable = 0, hits = 0;
        double reciprocalRankSum = 0;

        foreach (var q in set.Where(q => q.Expected.Length > 0))
        {
            answerable++;
            var results = await retrieve(q.Question, q.Policy);          // returns citations like "gold-policy-v3:12"
            int rank = results.Take(k).ToList().FindIndex(r => q.Expected.Contains(r));
            if (rank >= 0) { hits++; reciprocalRankSum += 1.0 / (rank + 1); }
            else Console.WriteLine($"MISS {q.Id}: {q.Question} -> got {string.Join(", ", results.Take(3))}");
        }

        Console.WriteLine($"Recall@{k}: {(double)hits / answerable:P0}   MRR: {reciprocalRankSum / answerable:0.00}");
    }
}
```

```text
MISS q03: ICD-10 H25 waiting period -> got gold-policy-v3:20, gold-policy-v3:13, silver-policy-v2:11
MISS q04: room rent limit ICU -> got silver-policy-v2:5, gold-policy-v3:6, silver-policy-v2:19
Recall@5: 72%   MRR: 0.58
```

**Read the misses**, not just the number. Each miss usually points at a specific fix: q03 needs keyword matching (hybrid search); q04 is a table that was chunked badly.

**Then evaluate answers** (groundedness, correctness, citations) with `Microsoft.Extensions.AI.Evaluation`; see Evaluating AI Apps. Change one thing at a time and re-run both.

## 2. Chunking Strategies

**Chunking** decides what a "passage" is. It's the most underrated lever in RAG.

| Strategy | How it works | Pros | Cons | Use for |
| --- | --- | --- | --- | --- |
| **Fixed size** | Every N characters/tokens with overlap | Simple, predictable size | Cuts mid-sentence and mid-clause; mixes topics | Unstructured text, first prototype |
| **Recursive / paragraph** | Split on paragraphs, then sentences, until under max size | Respects natural breaks | Ignores document structure | Plain prose |
| **By heading / section** | One chunk per section (e.g. "2.1 Cataract"), split further only if too long | Each chunk is one topic; headings give context; maps to clause numbers | Needs structure detection (headings, numbering) | Policies, contracts, manuals: **best fit here** |
| **Semantic** | Embed sentences; start a new chunk where meaning shifts | Topic-coherent without structure | More compute; unpredictable sizes; harder to debug | Long unstructured documents, transcripts |
| **Page** | One chunk per page | Trivial citations | Pages split sections; pages hold several topics | Short forms, slides |

**Section-based chunking for policy documents.** Insurance policies are highly structured: numbered sections, clause IDs, exclusion lists, annexures. Detect headings with a regex on numbering ("2.1", "Section 4", "Annexure II") or from layout (font size via Document Intelligence; see Working with Documents).

```csharp
using System.Text.RegularExpressions;

public sealed record Section(string Heading, string Body, int StartPage);

public static partial class SectionChunker
{
    // Matches lines like "2.1 Cataract Surgery", "Section 4: Exclusions", "Annexure II"
    [GeneratedRegex(@"^(?:(?:Section\s+)?\d+(?:\.\d+)*\s+[A-Z].*|Annexure\s+[IVX]+.*)$", RegexOptions.Multiline)]
    private static partial Regex HeadingRegex();

    public static IEnumerable<Section> Split(IReadOnlyList<(int Page, string Text)> pages)
    {
        string heading = "Preamble"; int startPage = 1;
        var body = new System.Text.StringBuilder();

        foreach (var (page, text) in pages)
            foreach (var line in text.Split('\n'))
            {
                if (HeadingRegex().IsMatch(line.Trim()))
                {
                    if (body.Length > 0) yield return new(heading, body.ToString().Trim(), startPage);
                    heading = line.Trim(); startPage = page; body.Clear();
                }
                else body.AppendLine(line);
            }
        if (body.Length > 0) yield return new(heading, body.ToString().Trim(), startPage);
    }
}
```

Long sections are then split with the paragraph chunker from the RAG page, keeping the heading on every piece.

## 3. Add Titles and Headings to Chunks

A chunk that says "This is covered after 24 months, up to Rs 40,000 per eye" has lost what "this" is and which policy it belongs to. Its embedding is vague, and the model can't tell Gold from Silver.

**Fix: prepend context to the text you embed and show the model.**

```text
Policy: Gold Health Plan (v3, effective 2026-04-01)
Section: 2. Waiting Periods > 2.1 Cataract Surgery
---
This is covered after a waiting period of 24 months from the first policy start date,
up to Rs 40,000 per eye per policy year.
```

```csharp
static string ContextualText(PolicyMeta meta, string headingPath, string body) =>
    $"Policy: {meta.DisplayName} (v{meta.Version}, effective {meta.EffectiveFrom:yyyy-MM-dd})\n" +
    $"Section: {headingPath}\n---\n{body}";
```

A further step, sometimes called **contextual retrieval**, asks an LLM to write a one-sentence summary of where the chunk sits in the document and prepends that. It improves retrieval on hard documents at the cost of one cheap model call per chunk at ingestion (hedged: measure on your set).

## 4. Metadata

**Metadata** = structured fields stored alongside each chunk. It enables filters, citations and freshness checks.

| Field | Example | Used for |
| --- | --- | --- |
| `PolicyName` | Gold | Filter |
| `PolicyVersion` | 3 | Filter, display |
| `EffectiveFrom` / `EffectiveTo` | 2026-04-01 / null | Date-aware filter (section 7) |
| `DocId`, `SourceUri` | gold-policy-v3, blob URL | Citation links |
| `PageStart`, `PageEnd` | 12, 13 | Page citations |
| `HeadingPath` | 2. Waiting Periods > 2.1 Cataract | Display, context |
| `SectionType` | WaitingPeriod / Exclusion / Benefit / Process | Filter or boost |
| `ContentHash` | SHA-256 | Incremental re-ingestion |
| `EmbeddingModel`, `ChunkerVersion` | nomic-embed-text, v2 | Know when to re-index |
| `AllowedRoles` / `Region` | ClaimsOfficer | Security trimming |

```csharp
public sealed class PolicyChunkV2
{
    [VectorStoreKey] public Guid Key { get; set; }
    [VectorStoreData(IsIndexed = true)] public string PolicyName { get; set; } = "";
    [VectorStoreData(IsIndexed = true)] public int PolicyVersion { get; set; }
    [VectorStoreData(IsIndexed = true)] public DateTimeOffset EffectiveFrom { get; set; }
    [VectorStoreData(IsIndexed = true)] public DateTimeOffset EffectiveTo { get; set; } = DateTimeOffset.MaxValue; // "open-ended"
    [VectorStoreData(IsIndexed = true)] public string SectionType { get; set; } = "";
    [VectorStoreData] public string DocId { get; set; } = "";
    [VectorStoreData] public string HeadingPath { get; set; } = "";
    [VectorStoreData] public int PageStart { get; set; }
    [VectorStoreData] public int PageEnd { get; set; }
    [VectorStoreData] public string ParentId { get; set; } = "";                // for parent-document retrieval
    [VectorStoreData] public string ContentHash { get; set; } = "";
    [VectorStoreData(IsFullTextIndexed = true)] public string Text { get; set; } = "";
    [VectorStoreVector(Dimensions: 768, DistanceFunction = DistanceFunction.CosineSimilarity)]
    public ReadOnlyMemory<float>? Embedding { get; set; }
}
```

Using `DateTimeOffset.MaxValue` instead of `null` for "still in force" keeps filters simple, because not every connector supports null checks in filters.

## 5. Hybrid Search with Reciprocal Rank Fusion

**Hybrid search** runs a **keyword** search (BM25) and a **vector** search for the same question, then merges the two ranked lists. Keyword search catches exact codes, clause numbers and names ("ICD-10 H25", "GOLD-6.3", "Lifeline"); vector search catches paraphrases ("eye lens clouding").

**BM25** is the standard keyword ranking formula: it scores documents higher when they contain the query's words, especially rare words, without over-rewarding repetition. You don't implement it: Azure AI Search, Postgres full-text, SQL Server full-text, Qdrant sparse vectors and others provide it.

### Reciprocal Rank Fusion (RRF)

The two searches produce scores on different scales (BM25 might give 12.7, cosine 0.81), so you can't just add them. **RRF** ignores the scores and uses only **ranks**:

```text
RRF score(doc) = sum over each list of  1 / (k + rank in that list)        (k is a constant, usually 60)
```

**Tiny example.** Question: "ICD-10 H25 waiting period".

| Chunk | Keyword rank | Vector rank | RRF score (k = 60) |
| --- | --- | --- | --- |
| A: "2.1 Cataract (ICD-10 H25, H26): 24 months" | 1 | 3 | 1/61 + 1/63 = 0.01639 + 0.01587 ≈ **0.03227** |
| B: "Waiting periods are waived after accidents" | — | 1 | 1/61 = 0.01639 |
| C: "Annexure: ICD-10 code list" | 2 | — | 1/62 = 0.01613 |
| D: "Spectacles are not covered" | — | 2 | 1/62 = 0.01613 |

Chunk A wins because **both** searches liked it, even though neither ranked it first in vector search. That's the strength of RRF: agreement between methods is rewarded, and it needs no tuning of score scales.

```csharp
public static class Rrf
{
    public static List<(string Id, double Score)> Fuse(IEnumerable<IReadOnlyList<string>> rankedLists, int k = 60)
    {
        var scores = new Dictionary<string, double>();
        foreach (var list in rankedLists)
            for (int rank = 0; rank < list.Count; rank++)
                scores[list[rank]] = scores.GetValueOrDefault(list[rank]) + 1.0 / (k + rank + 1);

        return scores.OrderByDescending(kv => kv.Value).Select(kv => (kv.Key, kv.Value)).ToList();
    }
}

var keyword = new[] { "A", "C" };
var vector  = new[] { "B", "D", "A" };
foreach (var (id, score) in Rrf.Fuse([keyword, vector]))
    Console.WriteLine($"{id} {score:0.00000}");
```

```text
A 0.03227
B 0.01639
C 0.01613
D 0.01613
```

**Where to get hybrid search:** Azure AI Search does it in one query (text + vector query, RRF built in). MEVD exposes `HybridSearchAsync` on connectors that support it (hedged). With SQL Server or Postgres you can run full-text and vector queries separately and fuse in C# as above.

## 6. Re-Ranking

Retrieval models (embeddings) are fast because they compare pre-computed vectors; they never look at the question and chunk **together**. A **re-ranker** does: it reads each (question, chunk) pair and scores how well the chunk answers the question. It's slower, so you use it on a short list.

**Two-stage retrieval:** retrieve 30–50 candidates cheaply (hybrid), re-rank them, keep the top 5.

```mermaid
graph LR
  Q["Question"] --> H["Hybrid search: top 40"]
  H --> R["Re-ranker scores 40 pairs"]
  R --> T["Top 5 to the LLM"]
```

**Options (hedged; availability and pricing vary)**

- **Azure AI Search semantic ranker**: set `QueryType = SearchQueryType.Semantic` with a semantic configuration; re-ranks the top results with Microsoft's language models.
- **Cross-encoder models** (a model that reads question and passage together): hosted re-rank APIs from several providers, or open models you run yourself.
- **LLM as re-ranker**: ask a small, cheap chat model to score relevance 0–3 for each candidate with structured output. Simple and provider-neutral, but slower and costs tokens.

```csharp
public sealed record RelevanceScore(int Index, [property: System.ComponentModel.Description("0 = irrelevant, 3 = directly answers")] int Score);
public sealed record RelevanceScores(List<RelevanceScore> Scores);

var list = string.Join("\n\n", candidates.Select((c, i) => $"[{i}] {c.Text}"));
var scored = await fastChat.GetResponseAsync<RelevanceScores>(
    $"Question: {question}\n\nRate each passage for how well it answers the question.\n\n{list}",
    new ChatOptions { Temperature = 0 });

var top5 = scored.Result.Scores.OrderByDescending(s => s.Score).Take(5).Select(s => candidates[s.Index]);
```

Measure: re-ranking usually raises MRR (the right chunk moves up) more than recall.

## 7. Query Rewriting and Multi-Query

Users type short, vague or jargon-heavy questions. **Query rewriting** asks a model to turn the question into better search queries before retrieval.

**Multi-query:** generate 3–4 variations, search each, fuse with RRF.

```csharp
public sealed record SearchQueries(
    [property: System.ComponentModel.Description("3 to 4 alternative search queries using policy terminology")] List<string> Queries);

var rewrite = await fastChat.GetResponseAsync<SearchQueries>(
    [
        new(ChatRole.System, """
            Rewrite the user's question into 3-4 search queries for an Indian health insurance policy document.
            Include formal terms (e.g. 'co-payment', 'waiting period', 'sub-limit'), expand abbreviations,
            and keep any codes or clause numbers exactly.
            """),
        new(ChatRole.User, "old age pay part of bill?")
    ], new ChatOptions { Temperature = 0 });
```

```json
{ "queries": [
  "co-payment for senior citizens",
  "co-pay percentage insured persons aged 60 and above",
  "age-based cost sharing on claims",
  "old age pay part of bill"
] }
```

Keep the original question in the list. Then search each query and fuse:

```csharp
var lists = new List<IReadOnlyList<string>>();
foreach (var q in rewrite.Result.Queries)
    lists.Add(await SearchIdsAsync(q, policyName, top: 20));
var fused = Rrf.Fuse(lists).Take(5);
```

**HyDE (hypothetical document embeddings)**: ask the model to write a short hypothetical policy clause that would answer the question, and embed that instead. It sometimes helps because a fake clause "looks like" real clauses. Measure before keeping it.

**Cost:** one extra small-model call per question. Use a fast model and cache rewrites for repeated questions.

## 8. Filtering by Policy and Date

Policies change. The Gold policy v2 (2024) allowed cataract surgery after 36 months up to Rs 30,000; v3 (from 1 April 2026) allows it after 24 months up to Rs 40,000. Claim 1002 was admitted on 2 March 2026. **Which wording applies?** The one in force on the claim date (or the policy's start/renewal date, depending on your contract rules: a business rule to confirm with the claims team).

Store both versions with effective dates and filter:

```csharp
DateTimeOffset claimDate = new(2026, 3, 2, 0, 0, 0, TimeSpan.Zero);

var options = new VectorSearchOptions<PolicyChunkV2>
{
    Filter = c => c.PolicyName == "Gold"
               && c.EffectiveFrom <= claimDate
               && c.EffectiveTo > claimDate
};
```

```sql
-- SQL Server equivalent
WHERE PolicyName = 'Gold'
  AND EffectiveFrom <= @ClaimDate
  AND (EffectiveTo IS NULL OR EffectiveTo > @ClaimDate)
```

Now the answer for claim 1002 cites `[gold-policy-v2:11]` (36 months, Rs 30,000), not the newer v3. **Show the version and effective dates in the answer and the UI** ("Gold Health Plan v2, effective 2024-04-01 to 2026-03-31") so the officer can see why.

Never let the model choose the version by reading dates in the text. Your code knows the claim date; apply the filter in the query.

## 9. Handling Tables

Policies are full of tables: sub-limits by procedure, room rent by city tier, co-pay by age. Plain text extraction turns them into soup:

```text
Procedure Limit per eye Waiting period Cataract 40,000 24 months Glaucoma 30,000 24 months
```

**Fixes**

- **Extract tables with structure** (Azure AI Document Intelligence layout, PdfPig table tools) and convert each table to Markdown or one sentence per row.
- **Keep the header with every row chunk**: "Procedure: Cataract | Limit per eye: Rs 40,000 | Waiting period: 24 months".
- **Small tables: keep whole** in one chunk with the section heading.
- **Large tables: one chunk per row** (or per few rows) with headers repeated, plus a summary chunk describing the table.
- For numeric questions across many rows ("which procedures have limits over Rs 50,000?"), a table belongs in a **database**, queried with a tool (Function Calling (Tools)), not in RAG.

```text
Policy: Gold Health Plan (v3) | Section: Annexure III > Sub-limits
Procedure: Cataract | Limit per eye: Rs 40,000 | Waiting period: 24 months
```

## 10. Parent-Document Retrieval

**The tension:** small chunks retrieve precisely (one clear topic per embedding) but give the model too little context; large chunks give context but retrieve vaguely.

**Parent-document retrieval** resolves it: embed and search **small child chunks**, but send the model the **larger parent** (the whole section) they belong to.

```mermaid
graph LR
  Q["Question"] --> S["Search small child chunks"]
  S --> P["Look up parent section by ParentId"]
  P --> L["Send parent sections to LLM"]
```

```csharp
var childHits = await SearchChildrenAsync(question, top: 8);
var parentIds = childHits.Select(h => h.Record.ParentId).Distinct().Take(3);
var parents = await sectionStore.GetSectionsAsync(parentIds);   // full section text, from SQL or a second collection
```

Typical sizes: children ~300–500 characters, parents = the full section (capped at ~2,000–4,000 characters). De-duplicate parents so the same section isn't sent twice.

## 11. Conversation-Aware Retrieval

In a chat, follow-up questions depend on earlier turns:

```text
User: Is cataract surgery covered under the Gold policy?
Assistant: Yes, after 24 months, up to Rs 40,000 per eye [gold-policy-v3:12].
User: What about for Silver?
```

Embedding "What about for Silver?" retrieves nothing useful. **Rewrite the follow-up into a standalone question** using the conversation, then retrieve:

```csharp
var standalone = await fastChat.GetResponseAsync(
    [
        new(ChatRole.System, """
            Rewrite the user's last message as a standalone search question, using the conversation for context.
            Keep policy names, codes and numbers. Output only the question.
            """),
        .. history,                                           // previous user/assistant turns
        new(ChatRole.User, "What about for Silver?")
    ], new ChatOptions { Temperature = 0, MaxOutputTokens = 60 });

// standalone.Text -> "Is cataract surgery covered under the Silver policy?"
```

Also update **filters** from the conversation: the rewritten question names Silver, so switch the policy filter (better: have the rewrite return a structured `{ Question, PolicyName }` record). Memory & Conversation State covers how much history to keep.

## 12. Citations That Point to Page Numbers

Officers trust answers they can verify in seconds.

- **Store `PageStart`/`PageEnd`** per chunk at ingestion. Section chunks can span pages: cite `[gold-policy-v3:12-13]`.
- **Map citations to links**: `/docs/gold-policy-v3.pdf#page=12` (most PDF viewers honour `#page=`), served via a short-lived signed URL.
- **Show the snippet and heading path** next to the link.
- **Validate** that every citation in the answer matches a retrieved chunk; flag answers that cite nothing.
- **Optional:** ask for a short **quote** per citation via structured output (`Answer`, `List<Citation { DocId, Page, Quote }>`), then verify the quote actually appears in the chunk text: a strong, cheap grounding check.

```csharp
public sealed record CitedAnswer(string Answer, List<Citation> Citations, bool Found);
public sealed record Citation(string DocId, int Page,
    [property: System.ComponentModel.Description("Exact short quote (max 25 words) copied from the passage")] string Quote);

bool QuoteIsReal(Citation c, IEnumerable<PolicyChunkV2> retrieved) =>
    retrieved.Any(r => r.DocId == c.DocId && c.Page >= r.PageStart && c.Page <= r.PageEnd
                       && r.Text.Contains(c.Quote, StringComparison.OrdinalIgnoreCase));
```

## 13. Freshness and Re-Ingestion Pipelines

A RAG system is only as current as its index. Automate ingestion:

```mermaid
graph LR
  U["New or changed PDF in Blob Storage"] --> E["Event Grid / queue message"]
  E --> F["Ingestion worker (Azure Function or Container App job)"]
  F --> X["Extract, chunk, hash"]
  X --> D{"Hash changed?"}
  D -->|No| S["Skip"]
  D -->|Yes| EM["Embed and upsert"]
  F --> R["Delete chunks no longer present"]
  EM --> L["Log: doc, version, chunk counts"]
```

**Rules**

- **Content hashes** per chunk: only re-embed what changed.
- **Delete orphans**: when a document or page is removed or replaced, delete its old chunks (query by `DocId`, remove keys not in the new set). Stale chunks are a top cause of wrong answers.
- **Version documents** instead of overwriting: keep v2 with `EffectiveTo` set and add v3, so historical claims still get the right wording (section 8).
- **Full rebuilds** for embedding model or chunker changes go to a new collection (blue/green; see Vector Databases).
- **Monitor**: alert if ingestion fails, and track "documents indexed vs documents in storage".
- **Re-run the labelled question set** after every ingestion change.

## 14. GraphRAG and Agentic RAG (Briefly)

**GraphRAG** (popularised by Microsoft Research, hedged: tooling evolving) uses an LLM at ingestion to extract **entities and relationships** (policies, procedures, hospitals, limits) into a knowledge graph and to write summaries of clusters. At query time it can answer **global** questions that no single chunk answers ("What are the main differences between Gold and Silver waiting periods?"). It's powerful for "connect the dots" questions but expensive to build and maintain. Try it only after classic RAG is measured and tuned.

**Agentic RAG** lets an agent decide **how** to retrieve: choose which index or filter to use, search several times, call tools (e.g. `GetPolicyLimits(policyId)` from the database for exact numbers), check whether it has enough information, and only then answer. It handles multi-step questions ("Is claim 1002's cataract procedure within the Gold limits on its claim date?") at the cost of more latency, tokens and unpredictability. See AI Agents Explained and Building Agents in .NET. Keep the human decision rule: the agent drafts, the officer decides.

## 15. Before and After: the Claims Assistant

Illustrative numbers from a 40-question labelled set; your results will differ, which is the point of measuring.

| Change | Recall@5 | MRR | What improved |
| --- | --- | --- | --- |
| Baseline: fixed 1,200-char chunks, vector only, no filters | 0.68 | 0.52 | — |
| + Policy filter | 0.74 | 0.58 | No more Silver answers to Gold questions |
| + Section chunking with heading/policy prefix | 0.82 | 0.66 | "It is covered" chunks now know what "it" is |
| + Hybrid search (BM25 + vector, RRF) | 0.90 | 0.71 | ICD codes and clause numbers found |
| + Tables as row chunks with headers | 0.93 | 0.73 | Sub-limit and room rent questions |
| + Re-ranking top 40 → 5 | 0.93 | 0.84 | Right chunk usually first |
| + Follow-up rewriting | n/a (chat) | n/a | Follow-up questions answered correctly (measured on a separate set of 15 conversations) |
| + Date-versioned filter | n/a | n/a | Historical claims cite the wording in force on the claim date |

The order matters: **cheap, structural fixes first** (filters, chunking, metadata), then hybrid, then re-ranking and rewriting, which add cost and latency per question.

## 16. Practice

1. **Easy: Labelled set.** Write 20 questions for your sample policies, including 4 unanswerable ones, with expected pages.
   *Hint:* use real officer phrasing; include a code and a clause number.
   *Solution sketch:* JSON file as in section 1; run `RetrievalEval` against your RAG from the previous page and save the baseline.

2. **Easy: RRF by hand.** Fuse keyword `[C, A, E]` and vector `[A, B, C]` with k = 60. Which is first?
   *Hint:* A = 1/62 + 1/61; C = 1/61 + 1/63.
   *Solution sketch:* A ≈ 0.03252, C ≈ 0.03227, B ≈ 0.01613, E ≈ 0.01587. A wins narrowly.

3. **Medium: Section chunking.** Replace fixed chunking with `SectionChunker` plus a policy/heading prefix and re-run the evaluation.
   *Hint:* bump the collection name to `policy-chunks-v2`.
   *Solution sketch:* compare recall@5 and MRR; look at which misses were fixed.

4. **Medium: Date-aware answers.** Ingest Gold v2 and v3 with effective dates and answer "Is cataract covered?" for claim dates 2026-03-02 and 2026-05-10.
   *Hint:* `EffectiveTo` = `DateTimeOffset.MaxValue` for v3.
   *Solution sketch:* the first cites v2 (36 months), the second v3 (24 months); display the version in the answer.

5. **Hard: Hybrid in SQL Server.** Add a full-text index on `ChunkText`, run `CONTAINSTABLE` and `VECTOR_DISTANCE` queries separately, and fuse with `Rrf.Fuse`.
   *Hint:* take top 20 from each.
   *Solution sketch:* measure q03 ("ICD-10 H25") before and after; it should move into the top 5.

6. **Hard: Quote verification.** Return `CitedAnswer` with quotes and reject answers whose quotes don't appear in the retrieved text.
   *Hint:* normalise whitespace before comparing.
   *Solution sketch:* on failure, retry once with feedback ("quote not found in passage"), else return "couldn't verify, please check the sources" with the sources listed.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Measure retrieval first (recall@k, MRR) on a labelled set of 30–50 real questions, including unanswerable ones; read every miss.
- Chunk by section for structured documents; prepend policy and heading context to each chunk.
- Store rich metadata: policy, version, effective dates, pages, section type, hash, model, permissions.
- Hybrid search (BM25 + vector) with RRF fixes codes, names and clause numbers; RRF uses ranks, not scores.
- Re-rank a larger candidate set to put the best chunk first.
- Rewrite vague and follow-up questions into standalone, policy-language queries.
- Apply version and date filters in code so answers use the wording in force on the claim date.
- Treat tables deliberately: rows with headers, or a database plus tools.
- Parent-document retrieval: search small chunks, send larger sections.
- Keep the index fresh: hashes, orphan deletion, versioning, blue/green rebuilds.
- GraphRAG and agentic RAG are advanced options; tune classic RAG first.

**Cheat sheet**

```csharp
// Recall@k
bool hit = results.Take(k).Any(r => q.Expected.Contains(r));

// RRF
score[id] += 1.0 / (60 + rank);           // rank starts at 1, summed over keyword and vector lists

// Contextual chunk text
$"Policy: {name} (v{ver}, effective {from:yyyy-MM-dd})\nSection: {headingPath}\n---\n{body}"

// Date-aware filter
Filter = c => c.PolicyName == "Gold" && c.EffectiveFrom <= claimDate && c.EffectiveTo > claimDate

// Pipeline
// rewrite (multi-query / standalone) -> hybrid search top 40 per query -> RRF -> re-rank -> top 5
// -> parent sections -> grounded prompt with [doc:page] -> validate citations/quotes
```

**Checklist**

- [ ] Labelled question set with expected pages and unanswerable cases
- [ ] Baseline recall@k and MRR recorded; one change at a time
- [ ] Section-aware chunking with policy/heading prefixes
- [ ] Metadata for policy, version, effective dates, pages, hash, embedding model
- [ ] Hybrid search with RRF
- [ ] Re-ranking evaluated (kept only if it helps)
- [ ] Follow-up questions rewritten to standalone queries
- [ ] Date-versioned filter applied from the claim, in code
- [ ] Tables extracted with headers
- [ ] Automated re-ingestion with orphan deletion and monitoring

**Interview questions (short answers)**

1. **Why measure retrieval separately from answers?** Most bad answers come from missing passages; if retrieval fails, prompt changes can't help.
2. **What is recall@k?** The fraction of answerable questions with at least one correct passage in the top k results.
3. **What is MRR?** Mean reciprocal rank: the average of 1/rank of the first correct result, rewarding correct chunks ranked higher.
4. **Which chunking strategy suits insurance policies?** Section/heading-based chunking, because policies are structured into clauses and sections.
5. **Why prepend headings and policy names to chunks?** Chunks lose context when split; prefixes make embeddings specific and tell the model which policy and section the text belongs to.
6. **What is hybrid search?** Running keyword (BM25) and vector search together and merging results, catching both exact terms and paraphrases.
7. **How does reciprocal rank fusion work?** Each document scores the sum of 1/(k + rank) across lists, so documents ranked well by several methods rise, without comparing raw scores.
8. **What does a re-ranker do?** Scores each question-passage pair together, more accurately than embeddings, to reorder a candidate list.
9. **What is multi-query retrieval?** Generating several rewrites of the question, searching each and fusing results to improve recall.
10. **How do you answer using the policy version in force on the claim date?** Store effective dates per chunk and filter by the claim date in code.
11. **How do you handle tables in RAG?** Extract them with structure, chunk by row with headers repeated, or move them to a database queried with tools.
12. **What is parent-document retrieval?** Searching small chunks for precision, then sending their larger parent sections to the model for context.
13. **How do you handle follow-up questions?** Rewrite them into standalone questions using conversation history before retrieval, and update filters.
14. **How do you keep a RAG index fresh?** Event-driven re-ingestion with content hashes, deleting orphaned chunks, versioning documents and blue/green rebuilds.
15. **What are GraphRAG and agentic RAG?** GraphRAG builds a knowledge graph for global questions; agentic RAG lets an agent plan multiple retrievals and tool calls. Both cost more, so tune classic RAG first.
