# Cost, Latency & Performance

AI features are billed per token and feel slow if you are careless, but a few engineering habits cut cost and latency dramatically. This page explains how pricing works, estimates the Claims Assistant's monthly bill, and shows practical techniques in C#: model routing, trimming context, prompt and response caching, batching, streaming, retries for 429s, budgets and metrics.

**What you'll learn**

- How LLM pricing works: input, output and cached tokens, batch discounts
- Estimating the cost of the Claims Assistant with a worked example
- Counting tokens in .NET
- Reducing cost: routing to smaller models, shorter prompts, trimming RAG context, prompt caching, response caching with `UseDistributedCache()`, batching, output limits
- Reducing latency: time to first token, streaming, parallel calls, region, warm connections
- Handling throughput limits and 429s, budgets and alerts, and a quality/cost/latency decision table

**Prerequisites:** How LLMs Work (Developer's View), Your First Chat App with Microsoft.Extensions.AI, Retrieval-Augmented Generation (RAG). "Caching" and "Rate Limiting & Throttling" in System Design help.

> All prices and limits on this page are **illustrative** and made up for arithmetic. Real prices differ per provider, model, region and date. Always check the provider's pricing page (for example the OpenAI, Anthropic and Azure OpenAI pricing pages) before estimating.

## 1. How Pricing Works

A **token** is a chunk of text the model reads or writes, roughly 3–4 characters of English, or about three-quarters of a word. "Is cataract surgery covered?" is about 6 tokens. Other languages and numbers can use more tokens per word.

Most hosted LLMs charge **per million tokens (MTok)**, with separate prices for:

| Item | What it is | Typical relative price |
| --- | --- | --- |
| **Input tokens** | Everything you send: system prompt, history, RAG chunks, tool definitions, the question | Base price |
| **Output tokens** | Everything the model writes, including tool-call JSON and any "thinking" tokens | Often 3–5x input price |
| **Cached input tokens** | Input the provider has cached from a recent identical prefix (prompt caching) | Often a large discount on input |
| **Cache writes** | Some providers charge a premium to store a prefix in the cache | Slightly above input price |
| **Batch** | Asynchronous jobs finished within a window (for example 24 hours) | Often ~50% discount |
| **Embeddings** | Tokens sent to an embedding model | Much cheaper than chat models |

Other charges: images and audio (priced per token-equivalent or per unit), web search and other built-in tools, fine-tuned model hosting, provisioned/reserved throughput (pay per hour for capacity), and your own infrastructure (vector database, search service, storage).

**Analogy:** a taxi meter that charges for the distance you describe to the driver (input) and a higher rate for the distance they talk back (output). Long briefings and chatty drivers both cost money.

**Hidden token costs beginners miss**

- The system prompt is sent on **every** call.
- Chat history is re-sent on every turn (see "Memory & Conversation State").
- **Tool definitions** (names, descriptions, JSON schemas) count as input on every call.
- With function calling, one user question may cause 2–4 model calls (call, tool result, answer).
- Reasoning/"thinking" models may produce many internal output tokens you pay for.
- Retries after timeouts pay again.

## 2. Estimating Cost for the Claims Assistant

Illustrative price list (made-up numbers per 1 million tokens, check real pricing):

| Model tier | Input | Cached input | Output |
| --- | --- | --- | --- |
| Large (e.g. `claude-opus-5-5` class) | 5.00 | 0.50 | 25.00 |
| Medium (e.g. `claude-sonnet-5-5` class) | 3.00 | 0.30 | 15.00 |
| Small (e.g. `claude-haiku-5-5` class) | 1.00 | 0.10 | 5.00 |
| Embedding model | 0.02 | — | — |

### Per-request token estimates

| Feature | System + tools | History | RAG / document | Question | Output | Calls |
| --- | --- | --- | --- | --- | --- | --- |
| Policy Q&A | 800 | 1,000 | 2,000 (4 chunks x 500) | 50 | 300 | 1 |
| Bill extraction | 500 | 0 | 3,000 (bill text) | 0 | 600 | 1 |
| Review draft (agent, tools) | 1,500 | 0 | 4,000 | 100 | 800 | 3 |

### Monthly volumes and cost (all on the large model)

| Feature | Requests/month | Input tokens | Output tokens | Input cost | Output cost | Total |
| --- | --- | --- | --- | --- | --- | --- |
| Policy Q&A | 60,000 | 60k x 3,850 = 231M | 60k x 300 = 18M | 1,155 | 450 | 1,605 |
| Bill extraction | 20,000 | 20k x 3,500 = 70M | 20k x 600 = 12M | 350 | 300 | 650 |
| Review draft | 5,000 | 5k x 3 x 5,600 = 84M | 5k x 800 = 4M | 420 | 100 | 520 |
| **Total** | | **385M** | **34M** | **1,925** | **850** | **2,775** |

(Illustrative currency units. Review draft input is approximate: each of the 3 calls re-sends context.)

### The same workload optimised

| Change | Effect |
| --- | --- |
| Policy Q&A on the small model (quality checked by evals) | Price per token / 5 |
| Bill extraction on the medium model | Price per token x 0.6 |
| Prompt caching of system prompt + tools (~50% of input cached on repeat calls) | Cached part at 10% price |
| Response cache: 20% of Policy Q&A questions repeat | 20% fewer calls |
| RAG top-K 4 -> 3 chunks, shorter system prompt | ~25% fewer Q&A input tokens |

| Feature | Before | After (rough) |
| --- | --- | --- |
| Policy Q&A | 1,605 | ~180 |
| Bill extraction | 650 | ~330 |
| Review draft | 520 | ~330 |
| **Total** | **2,775** | **~840** |

The lesson: **model choice and context size dominate cost**; small prompt tweaks matter less. Do this estimate before building, and compare it with real metrics after launch.

A small calculator you can keep in the repo:

```csharp
public record ModelPrice(decimal InputPerM, decimal CachedInputPerM, decimal OutputPerM);

public static class CostCalculator
{
    public static decimal Cost(ModelPrice p, long input, long cachedInput, long output) =>
        (input - cachedInput) / 1_000_000m * p.InputPerM
        + cachedInput / 1_000_000m * p.CachedInputPerM
        + output / 1_000_000m * p.OutputPerM;
}

var large = new ModelPrice(5.00m, 0.50m, 25.00m);   // illustrative, load real prices from config
Console.WriteLine(CostCalculator.Cost(large, input: 3_850, cachedInput: 0, output: 300).ToString("F5"));
```

```text
Expected output:
0.02675
```

## 3. Counting Tokens

You need token counts for budgets, trimming and cost tracking.

**1. From the response (most accurate, after the call).** `ChatResponse.Usage` is `UsageDetails` with `InputTokenCount`, `OutputTokenCount`, `TotalTokenCount` (and provider-specific extra counts such as cached tokens in `AdditionalCounts`; check your adapter).

```csharp
using Microsoft.Extensions.AI;

ChatResponse r = await chat.GetResponseAsync("Is cataract surgery covered under the Gold policy?");
Console.WriteLine($"in={r.Usage?.InputTokenCount} out={r.Usage?.OutputTokenCount} total={r.Usage?.TotalTokenCount}");
```

```text
Expected output (varies):
in=812 out=96 total=908
```

**2. Before the call (estimate).** `Microsoft.ML.Tokenizers` implements common tokenizers (for example the `TiktokenTokenizer` used by many OpenAI models). Other providers use different tokenizers, so counts are approximate for them; some providers offer a token-counting API endpoint (Anthropic has one, for example).

```csharp
// Packages: Microsoft.ML.Tokenizers, Microsoft.ML.Tokenizers.Data.O200kBase (encoding data package; check names)
using Microsoft.ML.Tokenizers;

Tokenizer tokenizer = TiktokenTokenizer.CreateForModel("gpt-4o");   // e.g., use a model name the library knows
int count = tokenizer.CountTokens("Is cataract surgery covered under the Gold policy?");
Console.WriteLine(count);
```

**3. Quick rule of thumb:** characters / 4 for English. Fine for budgeting, not for billing.

## 4. Reducing Cost

### 4.1 Smaller models for easy tasks (routing)

**Model routing** means sending each request to the cheapest model that handles it well. Classification, extraction from clean text, short summaries and simple Q&A often work on small models; complex reasoning and long drafts may need larger ones. Prove it with evals (see "Evaluating AI Apps").

```csharp
using Microsoft.Extensions.AI;

public enum TaskKind { PolicyQa, BillExtraction, ReviewDraft, Classification }

public sealed class ModelRouter(
    [FromKeyedServices("small")] IChatClient small,
    [FromKeyedServices("medium")] IChatClient medium,
    [FromKeyedServices("large")] IChatClient large)
{
    public IChatClient For(TaskKind kind) => kind switch
    {
        TaskKind.Classification => small,
        TaskKind.PolicyQa       => small,
        TaskKind.BillExtraction => medium,
        TaskKind.ReviewDraft    => large,
        _ => medium
    };
}

// Program.cs: register keyed clients (provider setup as in "Setting Up: Keys, Models & Local AI")
// builder.Services.AddKeyedChatClient("small",  sp => CreateClient("claude-haiku-5-5"));
// builder.Services.AddKeyedChatClient("medium", sp => CreateClient("claude-sonnet-5-5"));
// builder.Services.AddKeyedChatClient("large",  sp => CreateClient("claude-opus-5-5"));
```

A **cascade** is a variant: try the small model first and escalate to a larger one if validation fails or confidence is low (for example extracted totals do not add up).

### 4.2 Shorter prompts

- Remove repeated instructions and long examples that evals show are unnecessary.
- Keep tool descriptions short and precise; only include tools relevant to the request.
- Do not send fields the model does not need (also better for privacy).

### 4.3 Trimming context and RAG chunks

- Retrieve fewer, better chunks (top 3–5 after reranking rather than top 20).
- Use a relevance threshold: drop chunks below a score.
- Smaller chunk sizes (for example 300–500 tokens) send less irrelevant text.
- Trim chat history with token budgets and summaries.

### 4.4 Provider prompt caching

**Prompt caching** is a provider feature: if many requests start with the same long prefix (system prompt, tool definitions, a policy document), the provider stores the processed prefix and charges a reduced price (and often returns faster) when the next request reuses it.

- Some providers cache automatically for prompts above a minimum length (for example OpenAI at the time of writing).
- Others require you to mark cache breakpoints (for example Anthropic's `cache_control` on content blocks, with a short default lifetime that can be extended; check the docs).
- Caches are usually short-lived (minutes) and are invalidated by any change in the prefix.

**How to benefit:** put **stable content first** (system prompt, tool definitions, fixed policy text) and **variable content last** (history, retrieved chunks, the question). Avoid putting timestamps or user IDs at the start of the system prompt.

```text
Good order (cache-friendly):
[System prompt v4 - identical every call] [Tool definitions] [Gold policy summary] | [history] [chunks] [question]
                         ^ cacheable prefix ^                                     ^ varies ^

Bad order:
[System: "Today is 2026-12-10 14:03:22, user rohit..."] [rest]   <- prefix changes every call, never cached
```

How you set cache markers through `IChatClient` depends on the adapter (often via `AdditionalProperties` or provider-specific options); check the SDK docs for your provider.

### 4.5 Response caching with UseDistributedCache()

**Response caching** is done by your app: if the exact same request was answered recently, return the stored answer without calling the model at all. `Microsoft.Extensions.AI` provides this as middleware.

```csharp
// Packages: Microsoft.Extensions.AI, Microsoft.Extensions.Caching.StackExchangeRedis
using Microsoft.Extensions.AI;

builder.Services.AddStackExchangeRedisCache(o => o.Configuration = builder.Configuration["Redis"]);

builder.Services.AddChatClient(sp => CreateInnerClient(sp))      // provider-specific inner client
    .UseDistributedCache()                                       // uses the registered IDistributedCache
    .UseOpenTelemetry()
    .UseLogging();
```

The cache key is computed from the messages and options, so only **identical** requests hit. Good candidates:

- Policy Q&A with no chat history and no user-specific data (FAQ-like questions).
- Re-processing the same document (bill extraction of an unchanged file).
- Evaluation runs (see "Evaluating AI Apps").

**Cautions**

- Never share cached answers across users if prompts include user-specific or permission-filtered data; include the user or tenant in the request (and therefore the key) or skip caching.
- Set expiry so answers refresh when policies change; clear the cache when you re-index documents.
- Temperature > 0 answers become fixed while cached, which is usually fine.
- **Semantic caching** (matching *similar* questions via embeddings) increases hit rate but can return a wrong answer for a subtly different question ("Gold" vs "Silver"); use only with a high similarity threshold and evals.

### 4.6 Batching

For work that does not need an immediate answer (re-extracting 20,000 archived bills overnight, generating embeddings for all policy documents, nightly evals), use the provider's **batch API**: submit many requests in one job and collect results later, often at about half price (check your provider). Embedding APIs also accept many inputs per call:

```csharp
IEmbeddingGenerator<string, Embedding<float>> embedder = /* provider */ null!;
string[] chunks = LoadChunks();                                          // e.g. 2,000 policy chunks
foreach (var batch in chunks.Chunk(100))                                 // one request per 100 chunks
{
    GeneratedEmbeddings<Embedding<float>> vectors = await embedder.GenerateAsync(batch);
    await SaveAsync(batch, vectors);
}
```

### 4.7 Max output tokens

Output tokens are the most expensive. Cap them and ask for concise formats.

```csharp
var options = new ChatOptions
{
    MaxOutputTokens = 400,           // hard cap; check for truncation via FinishReason
    Temperature = 0.2f
};
var r = await chat.GetResponseAsync(messages, options);
if (r.FinishReason == ChatFinishReason.Length)
    logger.LogWarning("Answer truncated at max tokens");
```

Prompt instructions like "Answer in at most 5 bullet points" reduce output length further. Structured output with short field names also helps.

## 5. Latency

**Latency** is how long the user waits. For LLMs there are two numbers:

- **Time to first token (TTFT):** how long until the first word appears. Driven by queueing, network, and input length (the model must read the whole prompt first).
- **Total time:** TTFT plus generation time, roughly output tokens divided by tokens per second.

```text
Example (illustrative):
Input 4,000 tokens, output 400 tokens, model speed 80 tokens/s
TTFT ~ 0.8 s, generation ~ 5 s, total ~ 5.8 s
```

Users judge speed mostly by TTFT if you stream.

### 5.1 Streaming

**Streaming** sends tokens to the client as they are generated. Total time is the same; perceived speed is much better.

```csharp
using Microsoft.Extensions.AI;

app.MapGet("/api/ask", async (string q, IChatClient chat, HttpResponse http, CancellationToken ct) =>
{
    http.ContentType = "text/event-stream";
    await foreach (ChatResponseUpdate update in chat.GetStreamingResponseAsync(q, cancellationToken: ct))
    {
        if (string.IsNullOrEmpty(update.Text)) continue;
        await http.WriteAsync($"data: {update.Text.Replace("\n", "\\n")}\n\n", ct);
        await http.Body.FlushAsync(ct);
    }
}).RequireAuthorization();
```

(See "Adding AI to an ASP.NET Core API" and "Building an AI Front End" for complete streaming endpoints and clients.) Do not stream outputs that must be validated before showing (structured extraction); validate first.

### 5.2 Parallel calls

Independent steps can run at the same time.

```csharp
// Embed the question and load the claim facts in parallel, then call the model once
var embedTask = embedder.GenerateVectorAsync(question, cancellationToken: ct);
var claimTask = claimsService.GetSummaryAsync(claimId, ct);
await Task.WhenAll(embedTask, claimTask);

var chunks = await vectorSearch.SearchAsync(await embedTask, top: 3, ct);
```

`UseFunctionInvocation()` can also run multiple tool calls from one model turn concurrently (`AllowConcurrentInvocation`, check the current option name). Respect rate limits when fanning out.

### 5.3 Other latency levers

| Lever | Effect |
| --- | --- |
| Smaller/faster model | Higher tokens per second, lower TTFT |
| Shorter input | Lower TTFT |
| Shorter output | Lower total time |
| Region close to the API | Less network round-trip |
| Warm connections | Reuse `HttpClient` via DI (singleton `IChatClient`); avoid creating clients per request |
| Prompt caching | Lower TTFT for long cached prefixes |
| Response caching | Near-zero for repeats |
| Avoid unnecessary agent steps | Each tool round-trip adds a full model call |
| Provisioned throughput | More predictable latency under load (cost trade-off) |

Register `IChatClient` as a singleton (the default with `AddChatClient`) so HTTP connections are pooled and reused.

## 6. Throughput Limits and 429s

Providers limit **requests per minute (RPM)** and **tokens per minute (TPM)** per model and account (and on Azure per deployment/region). Exceeding a limit returns HTTP **429 Too Many Requests**, often with a `Retry-After` header.

**Handling 429s**

1. **Retry with exponential backoff and jitter**, honouring `Retry-After`. Official SDKs (OpenAI, Azure, Anthropic) already retry a few times by default; check and configure their retry options rather than stacking your own retries on top blindly.
2. **Queue** non-interactive work (bill extraction) with a worker that processes at a controlled rate.
3. **Separate deployments/keys** for interactive vs batch work so batch jobs cannot starve users.
4. **Fall back** to another model or region when one is saturated (with evals proving the fallback is acceptable).
5. **Reduce tokens**: smaller prompts mean more requests fit in the same TPM.

A resilience pipeline for a custom HTTP call (when you are not using an SDK's built-in retry):

```csharp
// Package: Microsoft.Extensions.Http.Resilience
builder.Services.AddHttpClient("contentsafety")
    .AddStandardResilienceHandler(o =>
    {
        o.Retry.MaxRetryAttempts = 4;
        o.Retry.BackoffType = Polly.DelayBackoffType.Exponential;
        o.Retry.UseJitter = true;                       // honours Retry-After by default
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(60);
    });
```

Queue-based extraction with a bounded channel:

```csharp
using System.Threading.Channels;

public sealed class ExtractionQueue
{
    private readonly Channel<int> _channel = Channel.CreateBounded<int>(1000);
    public ValueTask EnqueueAsync(int claimId, CancellationToken ct) => _channel.Writer.WriteAsync(claimId, ct);
    public IAsyncEnumerable<int> ReadAllAsync(CancellationToken ct) => _channel.Reader.ReadAllAsync(ct);
}

public sealed class ExtractionWorker(ExtractionQueue queue, IServiceScopeFactory scopes) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        await foreach (var claimId in queue.ReadAllAsync(ct))
        {
            using var scope = scopes.CreateScope();
            var extractor = scope.ServiceProvider.GetRequiredService<BillExtractionService>();
            await extractor.ExtractAsync(claimId, ct);
            await Task.Delay(TimeSpan.FromMilliseconds(200), ct);   // simple pacing; tune to your TPM
        }
    }
}
```

For production durability use a real queue (Azure Service Bus, Storage Queues) so work survives restarts (see "Message Queues & Event Streaming" in System Design).

## 7. Budgets and Alerts

A runaway loop or an abusive user can burn a month's budget in hours. Enforce budgets in code, not just in billing alerts.

```csharp
using Microsoft.Extensions.AI;

// Middleware: track tokens per user per day and refuse when over budget
public sealed class BudgetChatClient(IChatClient inner, ITokenBudgetStore store, ICurrentUser user, long dailyLimit)
    : DelegatingChatClient(inner)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken ct = default)
    {
        long used = await store.GetTodayAsync(user.Id, ct);
        if (used >= dailyLimit)
            throw new BudgetExceededException($"Daily AI budget reached for {user.Id}.");

        var response = await base.GetResponseAsync(messages, options, ct);
        await store.AddAsync(user.Id, response.Usage?.TotalTokenCount ?? 0, ct);
        return response;
    }
    // Override GetStreamingResponseAsync similarly (count usage from the final update's UsageContent)
}

// Registration
builder.Services.AddChatClient(sp => CreateInnerClient(sp))
    .Use((inner, sp) => new BudgetChatClient(inner,
        sp.GetRequiredService<ITokenBudgetStore>(), sp.GetRequiredService<ICurrentUser>(), dailyLimit: 200_000))
    .UseOpenTelemetry();
```

(A scoped `ICurrentUser` inside a singleton client needs care; in practice resolve the user from `IHttpContextAccessor` or pass it through `ChatOptions.AdditionalProperties`.)

**Budget layers**

| Layer | Example |
| --- | --- |
| Per request | `MaxOutputTokens`, input length limit, max tool iterations |
| Per user per day | 200K tokens; friendly message when exceeded |
| Per team/feature per month | Tracked in metrics; alert at 50/80/100% |
| Cloud billing | Azure Cost Management budgets and alerts on the AI resource |
| Provider console | Spend limits and usage alerts where offered |

## 8. Quality vs Cost vs Latency

You rarely get the best of all three. Decide per feature.

| Feature | Quality need | Latency need | Cost sensitivity | Choice |
| --- | --- | --- | --- | --- |
| Policy Q&A chat | High (cited, correct) | Interactive, stream | High volume | Small/medium model + good RAG + streaming + response cache |
| Bill extraction (upload) | Very high (money) | Seconds OK | Medium | Medium model + validation; escalate to large on validation failure |
| Bulk re-extraction | Very high | Hours OK | High volume | Batch API, medium model |
| Review draft | High, nuanced | 10–20 s OK | Low volume | Large model, few steps, no streaming of unvalidated parts |
| Claim classification/routing | Medium | Fast | Very high volume | Small model or classic ML (see "Classic Machine Learning with ML.NET") |
| Embeddings | Consistent | Fast | Very high volume | Small embedding model, batched |

**Rule:** start with a capable model to prove the feature works and build evals, then move down to cheaper models while evals stay above thresholds.

## 9. Measuring Everything

You cannot optimise what you do not measure. Record for every call: model, feature, tokens in/out/cached, latency (TTFT and total), cost estimate, cache hit, user/team, and outcome (error, 429, truncated).

`UseOpenTelemetry()` emits standard GenAI metrics such as token usage and operation duration (see "Observability for AI Apps"). Add your own cost metric:

```csharp
using System.Diagnostics.Metrics;
using Microsoft.Extensions.AI;

public sealed class CostMetricsChatClient(IChatClient inner, IMeterFactory meters, ModelPrice price, string feature)
    : DelegatingChatClient(inner)
{
    private readonly Counter<double> _cost =
        meters.Create("ClaimsAssistant.AI").CreateCounter<double>("ai.cost.estimated", unit: "{currency}");

    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken ct = default)
    {
        var r = await base.GetResponseAsync(messages, options, ct);
        decimal cost = CostCalculator.Cost(price,
            r.Usage?.InputTokenCount ?? 0, cachedInput: 0, r.Usage?.OutputTokenCount ?? 0);
        _cost.Add((double)cost, new KeyValuePair<string, object?>("feature", feature),
                                new KeyValuePair<string, object?>("model", r.ModelId));
        return r;
    }
}
```

**Key numbers to watch weekly**

| Metric | Why |
| --- | --- |
| Cost per feature per day | Spot regressions after prompt changes |
| Tokens per request (p50/p95) | Detect context bloat |
| Cache hit rate (response and prompt) | Validate caching works |
| TTFT and total latency p95 | User experience |
| 429 rate | Capacity planning |
| Cost per successful outcome (e.g. per extracted bill) | True unit economics |

## 10. Practice

1. **Easy: Token report.** Log `InputTokenCount` and `OutputTokenCount` for 10 Policy Q&A questions and compute average cost with illustrative prices.
   *Hint:* `response.Usage`. *Solution sketch:* section 3 plus `CostCalculator`.
2. **Easy: Output cap.** Add `MaxOutputTokens` to all features and log when `FinishReason` is `Length`.
   *Hint:* `ChatFinishReason.Length`. *Solution sketch:* section 4.7.
3. **Medium: Response cache.** Add `UseDistributedCache()` with Redis for Policy Q&A without history; measure hit rate over 100 repeated FAQ questions.
   *Hint:* only identical requests hit. *Solution sketch:* section 4.5 plus a counter for cache hits.
4. **Medium: Routing.** Register small and large keyed clients; route Policy Q&A to small and confirm with evals that quality stays above thresholds.
   *Hint:* `[FromKeyedServices]`. *Solution sketch:* section 4.1 and "Evaluating AI Apps".
5. **Hard: Cache-friendly prompts.** Reorder prompts so the stable prefix is first, enable provider prompt caching, and measure cached token counts and TTFT before/after.
   *Hint:* remove timestamps from the system prompt. *Solution sketch:* section 4.4.
6. **Hard: Budgets.** Implement `BudgetChatClient` for streaming and non-streaming calls, with per-user daily limits stored in Redis and a friendly 429 response.
   *Hint:* `INCRBY` with daily key expiry. *Solution sketch:* section 7.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- You pay per token: input (including system prompt, history, chunks and tool definitions) and output (usually several times pricier).
- Estimate cost before building; model choice and context size dominate.
- Route easy tasks to smaller models and prove quality with evals.
- Trim context: fewer, better RAG chunks; history budgets; short tool descriptions.
- Prompt caching (provider) rewards stable prefixes; response caching (`UseDistributedCache`) skips identical calls entirely, but must respect user isolation.
- Batch non-urgent work for discounts; cap output tokens.
- Users feel time to first token: stream, shorten input, choose faster models, reuse connections.
- Handle 429s with SDK retries, backoff, queues and separate deployments.
- Enforce budgets in code and measure tokens, cost and latency per feature.

**Cheat sheet**

```csharp
// Usage and cost
var r = await chat.GetResponseAsync(messages, new ChatOptions { MaxOutputTokens = 400 }, ct);
long inTok = r.Usage?.InputTokenCount ?? 0, outTok = r.Usage?.OutputTokenCount ?? 0;
if (r.FinishReason == ChatFinishReason.Length) { /* truncated */ }

// Pipeline
builder.Services.AddChatClient(sp => inner)
    .UseDistributedCache()          // response cache (identical requests)
    .UseOpenTelemetry()             // tokens + duration metrics
    .UseLogging();

// Routing
IChatClient client = router.For(TaskKind.PolicyQa);    // small model for easy tasks

// Streaming
await foreach (var u in chat.GetStreamingResponseAsync(q, cancellationToken: ct)) await Write(u.Text);

// Batch embeddings
foreach (var batch in chunks.Chunk(100)) await embedder.GenerateAsync(batch);

// Cost = (in - cached)/1M * inPrice + cached/1M * cachedPrice + out/1M * outPrice   (check pricing pages)
```

**Checklist**

- [ ] Estimate monthly cost per feature with a table
- [ ] Log token usage for every call
- [ ] Cap `MaxOutputTokens` and input length everywhere
- [ ] Route easy tasks to smaller models, verified by evals
- [ ] Order prompts stable-first for prompt caching
- [ ] Add response caching where requests repeat and are not user-specific
- [ ] Stream interactive answers; reuse a singleton `IChatClient`
- [ ] Handle 429s with retries, queues and separate deployments
- [ ] Enforce per-user and per-team budgets with alerts

**Interview questions (short answers)**

1. **How are LLM APIs priced?** Per token, with separate input and output prices; output usually costs more; cached input and batch jobs are often discounted.
2. **What hidden inputs add to cost?** System prompt, chat history, RAG chunks and tool definitions sent on every call, plus extra calls for tool use.
3. **How do you count tokens in .NET?** `ChatResponse.Usage` after the call; `Microsoft.ML.Tokenizers` or a provider endpoint to estimate before.
4. **What is model routing?** Sending each request to the cheapest model that meets quality, verified by evals; cascades escalate on failure.
5. **Prompt caching vs response caching?** Provider caches a repeated prompt prefix for cheaper/faster processing; your app caches whole responses for identical requests.
6. **How do you make prompts cache-friendly?** Put stable content (system prompt, tools, fixed documents) first and variable content last; avoid timestamps in the prefix.
7. **Risks of response caching?** Serving one user's answer to another, stale answers after policy updates, and wrong matches with semantic caching.
8. **What is TTFT?** Time to first token; driven by input size, queueing and network; streaming makes it the main perceived latency.
9. **How do you reduce latency?** Stream, shorten input and output, faster models, parallel independent steps, nearby region, reused connections, caching.
10. **How do you handle 429s?** Retry with backoff and jitter honouring `Retry-After`, queue background work, separate deployments, reduce tokens, fallback models.
11. **When use a batch API?** For non-urgent bulk work like re-processing archives, embeddings or nightly evals, for lower price.
12. **How do you stop a cost blow-up?** Per-request limits, per-user daily budgets in code, max tool iterations, rate limits, billing alerts.
13. **What should you measure?** Tokens, cost, latency (TTFT, total), cache hits, 429s and cost per successful outcome per feature.
