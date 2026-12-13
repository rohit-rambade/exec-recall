# Observability for AI Apps

When a claims officer says "the assistant gave a wrong answer yesterday", you need to see exactly what happened: which chunks were retrieved, which tools were called, which model answered, how many tokens it used, and how long each step took. This page shows how to instrument the Claims Assistant with OpenTelemetry, view traces locally in the .NET Aspire dashboard and in Azure Monitor / Application Insights in production, log prompts safely, and build dashboards and alerts.

**What you'll learn**

- What to observe in an AI app: latency, tokens, cost, errors, tool calls, retrieval, feedback
- OpenTelemetry basics and the GenAI semantic conventions
- `UseOpenTelemetry()` on `ChatClientBuilder` and on embedding generators
- Wiring OpenTelemetry in ASP.NET Core with the Aspire dashboard locally and Application Insights in production
- Tracing a RAG request end to end, with custom spans for retrieval
- Logging prompts and responses safely, custom metrics, KQL dashboards, alerts, linking feedback to traces, and debugging a bad answer from a trace

**Prerequisites:** Adding AI to an ASP.NET Core API, Retrieval-Augmented Generation (RAG), Function Calling (Tools), Cost, Latency & Performance. "Application Insights & Azure Monitor" in the Azure section covers the platform side in more depth.

## 1. Why AI Apps Need Observability

**Observability** means being able to understand what your system is doing from the data it emits, without adding new code each time you have a question. It rests on three signals:

| Signal | What it is | AI example |
| --- | --- | --- |
| **Traces** | The path of one request through the system, as a tree of timed steps called **spans** | HTTP request → embed question → vector search → chat call → tool call |
| **Metrics** | Numbers aggregated over time | Tokens per minute, p95 latency, cost per day |
| **Logs** | Timestamped records of events | "Bill for claim 1002 failed validation: totals mismatch" |

Normal API monitoring tells you a request took 6 seconds and returned 200. For AI that is not enough: the answer can be fast, successful **and wrong**. You need to see the inputs and intermediate steps that produced it.

Analogy: a flight data recorder. When something goes wrong, you replay what the instruments saw and what the pilot did, step by step.

## 2. What to Observe

| Area | What to capture | Why |
| --- | --- | --- |
| Latency | Total, time to first token, per step (embed, search, chat, tool) | Find the slow step |
| Tokens | Input, output, cached, per call and per request | Cost and context bloat |
| Cost | Estimated cost per call/feature/user | Budgets, unit economics |
| Model | Requested and actual model ID, provider, prompt version | Explain behaviour changes |
| Errors | Exceptions, 429s, timeouts, content-filter blocks, truncation (`FinishReason`) | Reliability |
| Tool calls | Tool name, arguments (masked), duration, result status, auth denials | Agent behaviour and security |
| Retrieval | Query, top-K document IDs and scores, filters applied | Most bad RAG answers start here |
| Validation | Output validation failures, injection detections | Safety signals |
| Feedback | Thumbs up/down, comments, officer agreement | Real-world quality |
| Prompts/responses | Full text **only** when safely enabled (section 7) | Deep debugging |

## 3. OpenTelemetry in One Page

**OpenTelemetry (OTel)** is an open, vendor-neutral standard and set of libraries for emitting traces, metrics and logs. You instrument once and send the data to any backend (Aspire dashboard, Application Insights, Jaeger, Grafana, Datadog...).

In .NET:

- A **span** is an `Activity` created from an `ActivitySource`.
- A **metric** is an instrument (`Counter<T>`, `Histogram<T>`) created from a `Meter`.
- Logs come from `ILogger`.
- The **OTLP exporter** sends data over the OpenTelemetry Protocol to a collector or backend.
- A **trace ID** ties all spans of one request together, even across services.

### GenAI semantic conventions

**Semantic conventions** are agreed names for attributes so every tool understands the data. OpenTelemetry has conventions for generative AI (still marked experimental/development at the time of writing, so names can change; check the OpenTelemetry GenAI semantic conventions docs). Typical names:

| Attribute / metric | Meaning |
| --- | --- |
| Span name `chat <model>` | One chat call |
| `gen_ai.operation.name` | `chat`, `embeddings`, `execute_tool` |
| `gen_ai.provider.name` (older: `gen_ai.system`) | e.g. `openai`, `anthropic`, `azure.ai.openai` |
| `gen_ai.request.model` / `gen_ai.response.model` | Requested and actual model |
| `gen_ai.request.max_tokens`, `gen_ai.request.temperature` | Options used |
| `gen_ai.usage.input_tokens` / `gen_ai.usage.output_tokens` | Token counts |
| `gen_ai.response.finish_reasons` | `stop`, `length`, `tool_calls`... |
| `gen_ai.tool.name` | Tool executed |
| Metric `gen_ai.client.token.usage` | Histogram of tokens (by `gen_ai.token.type` = input/output) |
| Metric `gen_ai.client.operation.duration` | Histogram of call duration |

Message content (prompts and responses) is **not** recorded by default; it is opt-in because it may contain sensitive data.

## 4. UseOpenTelemetry() on Chat and Embedding Clients

`Microsoft.Extensions.AI` includes OpenTelemetry middleware that follows the GenAI conventions. Add it to the pipeline.

```csharp
// Packages: Microsoft.Extensions.AI (+ your provider adapter)
using Microsoft.Extensions.AI;

const string AiSource = "ClaimsAssistant.AI";

builder.Services.AddChatClient(sp => CreateInnerClient(sp))       // provider-specific (see "Setting Up: Keys, Models & Local AI")
    .UseFunctionInvocation()                                     // tool calls become child spans
    .UseOpenTelemetry(sourceName: AiSource, configure: o =>
    {
        // Off by default. Records prompts/responses on spans. Only enable where allowed (section 7).
        o.EnableSensitiveData = builder.Configuration.GetValue<bool>("AI:Telemetry:EnableSensitiveData");
    })
    .UseLogging();

builder.Services.AddEmbeddingGenerator(sp => CreateInnerEmbedder(sp))
    .UseOpenTelemetry(sourceName: AiSource);
```

**Order matters.** Middleware wraps from the outside in:

- `UseOpenTelemetry()` placed **after** `UseFunctionInvocation()` (as above) is closer to the model, so each underlying model call gets its own `chat` span, and tool executions appear as spans from the function-invocation layer.
- Placed before it, you get one span for the whole multi-step exchange.

Many teams put a second `UseOpenTelemetry()` outside too, to get both views. Try both in the dashboard and pick what helps you debug. (Exact span layout depends on the package version.)

The source name: if you do not pass `sourceName`, the middleware uses a default name (at the time of writing it starts with `Experimental.Microsoft.Extensions.AI`). Passing your own name makes it easy to subscribe to.

## 5. Wiring OpenTelemetry in ASP.NET Core

```bash
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package Azure.Monitor.OpenTelemetry.AspNetCore        # for production
```

```csharp
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;
using Azure.Monitor.OpenTelemetry.AspNetCore;

const string AiSource = "ClaimsAssistant.AI";

var otel = builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("claims-api", serviceVersion: "1.4.0"))
    .WithTracing(t => t
        .AddSource(AiSource)                                     // spans from UseOpenTelemetry() and our own
        .AddSource("Experimental.Microsoft.Extensions.AI*")      // default source names, if you didn't set one
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation())
    .WithMetrics(m => m
        .AddMeter(AiSource)
        .AddMeter("Experimental.Microsoft.Extensions.AI*")
        .AddAspNetCoreInstrumentation()
        .AddHttpClientInstrumentation());

builder.Logging.AddOpenTelemetry(o => { o.IncludeScopes = true; o.IncludeFormattedMessage = true; });

if (builder.Environment.IsDevelopment())
    otel.UseOtlpExporter();               // reads OTEL_EXPORTER_OTLP_ENDPOINT (Aspire dashboard)
else
    otel.UseAzureMonitor();               // reads APPLICATIONINSIGHTS_CONNECTION_STRING
```

`UseOtlpExporter()` and `UseAzureMonitor()` each configure all three signals. Use one per environment (combining them needs extra configuration; check the docs). Wildcards in `AddSource`/`AddMeter` are supported.

### 5.1 Locally: the .NET Aspire dashboard

The **Aspire dashboard** is a free local web UI for traces, metrics and structured logs. If your solution uses .NET Aspire (AppHost project), it is wired up automatically and the service defaults project already configures OpenTelemetry. Without Aspire, run the standalone dashboard in a container:

```bash
docker run --rm -d --name aspire-dashboard \
  -p 18888:18888 -p 4317:18889 \
  mcr.microsoft.com/dotnet/aspire-dashboard:latest

# Point the API at it, then open http://localhost:18888 (login token printed in: docker logs aspire-dashboard)
export OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4317
dotnet run --project src/ClaimsApi
```

(Image name and ports at the time of writing; check the Aspire docs.) In `launchSettings.json` you can set `OTEL_EXPORTER_OTLP_ENDPOINT` instead of exporting it. The dashboard shows GenAI spans with token counts, and recent versions include a GenAI-specific view of prompts and responses when sensitive data is enabled locally.

### 5.2 Production: Azure Monitor / Application Insights

With `UseAzureMonitor()`, traces become `requests` (incoming) and `dependencies` (outgoing calls and internal spans), logs become `traces`, and metrics land in `customMetrics` in Application Insights (table names in the classic schema; workspace-based queries can also use `AppRequests`, `AppDependencies`, `AppTraces`, `AppMetrics`). Use managed identity and keep the connection string in configuration or Key Vault (see "Application Insights & Azure Monitor" and "Azure Key Vault" in the Azure section). Azure AI Foundry also has tracing views that can read the same Application Insights data (check the current portal features).

## 6. Tracing a RAG Request End to End

The model calls are auto-instrumented. Add your own spans for steps the libraries do not know about: retrieval, validation, redaction.

```mermaid
sequenceDiagram
  participant B as Browser
  participant API as POST /api/policy-qa
  participant E as embeddings
  participant V as vector search
  participant C as chat model
  participant T as tool GetPolicyLimits
  B->>API: question
  API->>E: embed question (span: embeddings)
  E-->>API: vector
  API->>V: search top 3 (span: rag.retrieve)
  V-->>API: chunk IDs + scores
  API->>C: prompt + chunks (span: chat)
  C-->>API: tool call request
  API->>T: execute (span: execute_tool)
  T-->>API: limits
  API->>C: tool result (span: chat)
  C-->>API: answer + citations
  API-->>B: answer
```

The resulting trace tree in the dashboard looks like:

```text
POST /api/policy-qa                          4.92 s
├─ embeddings nomic-embed-text               0.06 s   input_tokens=14
├─ rag.retrieve                              0.11 s   top_k=3, ids=gold-4.2,gold-4.3,gold-9.1
│  └─ SQL VECTOR_DISTANCE query              0.09 s
├─ chat <model>                              1.40 s   in=2,910 out=38  finish=tool_calls
├─ execute_tool GetPolicyLimits              0.03 s
│  └─ SQL SELECT Policies                    0.02 s
└─ chat <model>                              3.25 s   in=3,020 out=212 finish=stop
```

### Custom retrieval span

```csharp
using System.Diagnostics;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.VectorData;

public sealed class PolicyRetriever(
    VectorStoreCollection<string, PolicyChunk> chunks,
    IEmbeddingGenerator<string, Embedding<float>> embedder)
{
    private static readonly ActivitySource Source = new("ClaimsAssistant.AI");

    public async Task<List<PolicyChunk>> RetrieveAsync(string question, string policyType, int top, CancellationToken ct)
    {
        using Activity? span = Source.StartActivity("rag.retrieve");
        span?.SetTag("rag.top_k", top);
        span?.SetTag("rag.filter.policy_type", policyType);

        var vector = await embedder.GenerateVectorAsync(question, cancellationToken: ct);

        var results = new List<(PolicyChunk chunk, double? score)>();
        await foreach (var r in chunks.SearchAsync(vector, top,
            new VectorSearchOptions<PolicyChunk> { Filter = c => c.PolicyType == policyType }, ct))
            results.Add((r.Record, r.Score));

        // IDs and scores, not the chunk text (keeps traces small and free of document content)
        span?.SetTag("rag.result.ids", string.Join(",", results.Select(r => r.chunk.Id)));
        span?.SetTag("rag.result.scores", string.Join(",", results.Select(r => r.score?.ToString("F3"))));
        span?.SetTag("rag.result.count", results.Count);
        if (results.Count == 0) span?.AddEvent(new ActivityEvent("rag.no_results"));

        return results.Select(r => r.chunk).ToList();
    }
}
```

Also tag the request span with business context that is not sensitive, so you can filter traces later:

```csharp
Activity.Current?.SetTag("app.feature", "policy-qa");
Activity.Current?.SetTag("app.prompt_version", "policy-qa-v4");
Activity.Current?.SetTag("app.conversation_id", conversationId);    // GUID, not PII
```

Return the trace ID to the client with each answer (for example in a response header or the JSON body). The front end sends it back with feedback (section 10).

```csharp
return Results.Ok(new
{
    answer = response.Text,
    citations,
    responseId = response.ResponseId,
    traceId = Activity.Current?.TraceId.ToString()
});
```

## 7. Logging Prompts and Responses Safely

Full prompts are the most useful debugging data **and** the most sensitive: they contain PHI, policy text and sometimes secrets users pasted. Default to **not** recording them, and add them in a controlled way.

| Approach | How | Use when |
| --- | --- | --- |
| Metadata only (default) | Tokens, model, IDs, durations, finish reason | Always in production |
| IDs instead of content | Chunk IDs, claim IDs (non-PII), prompt version | Always |
| Redacted content, sampled | Mask PII/PHI, record 1–5% of requests | Investigating quality in production, if policy allows |
| Full content, opt-in | `EnableSensitiveData = true` | Local development, test environments with synthetic data |
| Per-request debug flag | Enable for a specific conversation with user consent and short retention | Support cases |

**Rules**

- `EnableSensitiveData` stays `false` in production configuration unless compliance explicitly approves; control it with configuration, not code edits.
- Redact before recording (see the redactor in "Responsible AI & Privacy").
- Separate retention: content logs kept days, metadata kept longer.
- Restrict who can query logs containing content (RBAC on the workspace or a separate workspace).
- Never log API keys, the redaction map, or authentication tokens.

A sampled, redacted content logger as `IChatClient` middleware:

```csharp
using System.Diagnostics;
using Microsoft.Extensions.AI;

public sealed class SampledContentLogger(IChatClient inner, ILogger<SampledContentLogger> log, double sampleRate)
    : DelegatingChatClient(inner)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken ct = default)
    {
        var list = messages as IList<ChatMessage> ?? messages.ToList();
        var response = await base.GetResponseAsync(list, options, ct);

        if (Random.Shared.NextDouble() < sampleRate)
        {
            string lastUser = list.LastOrDefault(m => m.Role == ChatRole.User)?.Text ?? "";
            log.LogInformation(
                "AI sample trace={TraceId} question={Question} answer={Answer}",
                Activity.Current?.TraceId.ToString(),
                Redactor.Redact(lastUser, []).Text,                 // mask before logging
                Redactor.Redact(response.Text, []).Text);
        }
        return response;
    }
}
```

## 8. Custom Metrics

The GenAI metrics from `UseOpenTelemetry()` give tokens and durations per model. Add business metrics that answer your questions directly.

```csharp
using System.Diagnostics.Metrics;

public sealed class AiMetrics
{
    public const string MeterName = "ClaimsAssistant.AI";
    private readonly Histogram<long> _tokensPerRequest;
    private readonly Counter<double> _cost;
    private readonly Counter<long> _feedback;
    private readonly Counter<long> _validationFailures;
    private readonly Histogram<double> _ttft;

    public AiMetrics(IMeterFactory factory)
    {
        var meter = factory.Create(MeterName);
        _tokensPerRequest   = meter.CreateHistogram<long>("ai.request.tokens", "{token}", "Total tokens per user request (all model calls)");
        _cost               = meter.CreateCounter<double>("ai.cost.estimated", "{currency}", "Estimated model cost");
        _feedback           = meter.CreateCounter<long>("ai.feedback", "{vote}", "Thumbs up/down");
        _validationFailures = meter.CreateCounter<long>("ai.validation.failures", "{failure}");
        _ttft               = meter.CreateHistogram<double>("ai.time_to_first_token", "s");
    }

    public void RequestCompleted(string feature, long tokens, double cost, string team)
    {
        var tags = new TagList { { "feature", feature }, { "team", team } };
        _tokensPerRequest.Record(tokens, tags);
        _cost.Add(cost, tags);
    }

    public void Feedback(string feature, bool up) =>
        _feedback.Add(1, new TagList { { "feature", feature }, { "vote", up ? "up" : "down" } });

    public void ValidationFailed(string feature, string reason) =>
        _validationFailures.Add(1, new TagList { { "feature", feature }, { "reason", reason } });

    public void TimeToFirstToken(string feature, double seconds) =>
        _ttft.Record(seconds, new TagList { { "feature", feature } });
}

// builder.Services.AddSingleton<AiMetrics>();  and .AddMeter(AiMetrics.MeterName) in WithMetrics
```

**Tag cardinality warning:** do not use user IDs, conversation IDs or free text as metric tags; that creates millions of time series and big bills. Use team, feature, model. Per-user cost belongs in logs/traces or your budget store (see "Cost, Latency & Performance"), queried when needed.

Measuring time to first token with streaming:

```csharp
var sw = Stopwatch.StartNew();
bool first = true;
await foreach (var update in chat.GetStreamingResponseAsync(messages, cancellationToken: ct))
{
    if (first && !string.IsNullOrEmpty(update.Text)) { metrics.TimeToFirstToken("policy-qa", sw.Elapsed.TotalSeconds); first = false; }
    await WriteAsync(update.Text, ct);
}
```

## 9. Dashboards and KQL Examples

**KQL** (Kusto Query Language) is the query language of Application Insights and Log Analytics. Attribute names below follow the GenAI conventions and the Azure Monitor exporter's mapping into `customDimensions`; check your own data, because names vary by package version.

**Token usage per day by model**

```kusto
customMetrics
| where name == "gen_ai.client.token.usage"
| extend model = tostring(customDimensions["gen_ai.request.model"]),
         tokenType = tostring(customDimensions["gen_ai.token.type"])
| summarize tokens = sum(valueSum) by bin(timestamp, 1d), model, tokenType
| render columnchart
```

**Estimated cost per feature per day**

```kusto
customMetrics
| where name == "ai.cost.estimated"
| summarize cost = sum(valueSum) by bin(timestamp, 1d), feature = tostring(customDimensions["feature"])
| render timechart
```

**Model call latency percentiles**

```kusto
dependencies
| where name startswith "chat "
| summarize p50 = percentile(duration, 50), p95 = percentile(duration, 95), calls = count()
          by bin(timestamp, 1h), model = tostring(customDimensions["gen_ai.request.model"])
| render timechart
```

**Errors and finish reasons (truncation, content filter)**

```kusto
dependencies
| where name startswith "chat "
| extend finish = tostring(customDimensions["gen_ai.response.finish_reasons"])
| summarize total = count(), failed = countif(success == false),
            truncated = countif(finish has "length"), filtered = countif(finish has "content_filter")
          by bin(timestamp, 1h)
```

**Tool calls: frequency, latency, failures**

```kusto
dependencies
| where customDimensions["gen_ai.operation.name"] == "execute_tool"
| summarize calls = count(), p95 = percentile(duration, 95), failures = countif(success == false)
          by tool = tostring(customDimensions["gen_ai.tool.name"])
| order by calls desc
```

**Retrieval with no results (knowledge gaps)**

```kusto
dependencies
| where name == "rag.retrieve"
| summarize total = count(), empty = countif(toint(customDimensions["rag.result.count"]) == 0)
          by bin(timestamp, 1d)
| extend emptyRate = round(100.0 * empty / total, 1)
```

**Thumbs-down rate per feature**

```kusto
customMetrics
| where name == "ai.feedback"
| extend vote = tostring(customDimensions["vote"]), feature = tostring(customDimensions["feature"])
| summarize down = sumif(valueSum, vote == "down"), all = sum(valueSum) by bin(timestamp, 1d), feature
| extend downRate = round(100.0 * down / all, 1)
| render timechart
```

**Dashboard layout suggestion (Azure Workbook or Grafana)**

| Row | Tiles |
| --- | --- |
| Health | Requests, error rate, 429 rate, p95 latency, TTFT p95 |
| Cost | Tokens/day by model, cost/day by feature, cost vs budget |
| Quality | Thumbs-down rate, validation failures, empty retrievals, truncation rate |
| Agents | Tool calls by name, tool failures, average steps per request |
| Safety | Content filter hits, injection detections, tool auth denials |

## 10. Linking Feedback to Traces

Feedback is only useful for debugging if you can jump from "thumbs down" to the exact trace.

1. The API returns `traceId` (and `responseId`) with each answer.
2. The front end sends them back with the vote.
3. The feedback endpoint records the vote as a metric, a log with the trace ID, and a row in your feedback table.

```csharp
app.MapPost("/api/feedback", (FeedbackDto dto, AiMetrics metrics, ILogger<Program> log) =>
{
    metrics.Feedback(dto.Feature, dto.ThumbsUp);
    log.LogInformation("AI feedback {Vote} feature={Feature} trace={AnswerTraceId} response={ResponseId} comment={Comment}",
        dto.ThumbsUp ? "up" : "down", dto.Feature, dto.TraceId, dto.ResponseId,
        Redactor.Redact(dto.Comment ?? "", []).Text);
    return Results.NoContent();
}).RequireAuthorization();

public record FeedbackDto(string Feature, bool ThumbsUp, string TraceId, string? ResponseId, string? Comment);
```

```kusto
// Recent thumbs-down with the full trace of the original answer
traces
| where message startswith "AI feedback down"
| extend answerTrace = tostring(customDimensions["AnswerTraceId"])
| project feedbackTime = timestamp, answerTrace, comment = tostring(customDimensions["Comment"])
| join kind=inner (dependencies | project operation_Id, name, duration, customDimensions) on $left.answerTrace == $right.operation_Id
| order by feedbackTime desc
```

(In Application Insights the trace ID is stored as `operation_Id`.)

## 11. Alerts

Alert on symptoms that need action, with thresholds tuned from a few weeks of baseline data.

| Alert | Condition (example) | Action |
| --- | --- | --- |
| Cost spike | Hourly estimated cost > 3x the 7-day hourly average | Check for loops/abuse; budget kill switch |
| Error rate | Failed chat calls > 5% over 10 minutes | Check provider status, quotas, deployments |
| 429 rate | > 2% of calls over 15 minutes | Raise quota, queue, reduce tokens |
| Latency | p95 chat duration > 10 s for 15 minutes | Check model/region, input size |
| Quality | Thumbs-down rate > 15% over a day (min 50 votes) | Review traces; run evals |
| Empty retrieval | Empty-result rate > 10% | Index health, filters, new topics |
| Safety | Injection detections > N per hour, or tool auth denials spike for one user | Security investigation |

```kusto
// Log search alert: cost spike (run every 15 min, look back 1 h)
let baseline = customMetrics
    | where timestamp between (ago(7d) .. ago(1h)) and name == "ai.cost.estimated"
    | summarize avgHourly = sum(valueSum) / (7.0 * 24);
customMetrics
| where timestamp > ago(1h) and name == "ai.cost.estimated"
| summarize lastHour = sum(valueSum)
| extend avgHourly = toscalar(baseline)
| where lastHour > 3 * avgHourly
```

Create alerts with Bicep or the portal as shown in "Application Insights & Azure Monitor", and route them to an action group (email, Teams, on-call).

## 12. Debugging a Bad Answer from a Trace

**Scenario:** an officer reports: "Asked if cataract surgery is covered on Gold; the assistant said there is a 4-year waiting period. The policy says 2 years." They clicked thumbs down.

**Step 1: Find the trace.** Use the trace ID from the feedback record and open it in Application Insights (Transaction search / end-to-end transaction view) or the Aspire dashboard locally.

**Step 2: Check retrieval.** The `rag.retrieve` span shows `ids=gold-9.1,silver-4.2,gold-4.3` with scores `0.71,0.69,0.66`. The Gold cataract clause `gold-4.2` is missing, and a **Silver** chunk was retrieved. The policy-type filter tag shows `rag.filter.policy_type=` (empty): the filter was not applied.

**Step 3: Check the model call.** The `chat` span shows `gen_ai.request.model` as expected, `finish_reasons=stop`, normal tokens. Nothing wrong with the model: it answered from the context it was given (the Silver chunk says 4 years).

**Step 4: Root cause.** The front end stopped sending the `policyType` field after a UI change, so the retriever searched all policies.

**Step 5: Fix and prevent.**

- Validate `policyType` is present; return 400 if not.
- Add an eval case: "Gold cataract waiting period" expects "2 years" and source `gold-4.2` (see "Evaluating AI Apps").
- Add a metric/alert for retrievals with an empty filter.

```mermaid
graph TD
  A["Thumbs down + traceId"] --> B["Open trace"]
  B --> C{"Right chunks retrieved?"}
  C -- No --> D["Fix retrieval: filters, chunking, embeddings"]
  C -- Yes --> E{"Answer grounded in chunks?"}
  E -- No --> F["Fix prompt / model; add eval case"]
  E -- Yes --> G{"Source document correct?"}
  G -- No --> H["Fix knowledge base content"]
  G -- Yes --> I["Check tools, validation, UI rendering"]
```

Most "the AI is wrong" reports turn out to be retrieval, data or integration bugs, not the model. Traces let you prove which.

## 13. Practice

1. **Easy: Local traces.** Run the Aspire dashboard in Docker, add `UseOpenTelemetry()` to your chat client and view a `chat` span with token counts.
   *Hint:* `AddSource` must match the source name. *Solution sketch:* sections 4 and 5.1.
2. **Easy: Trace ID in responses.** Return `traceId` from the Policy Q&A endpoint and show it in a small "Report a problem" link in the UI.
   *Hint:* `Activity.Current?.TraceId`. *Solution sketch:* section 6.
3. **Medium: Retrieval span.** Add a `rag.retrieve` span with top-K, filter, result IDs and scores; verify it appears between the embedding and chat spans.
   *Hint:* use the same `ActivitySource` name registered with `AddSource`. *Solution sketch:* section 6.
4. **Medium: Custom metrics.** Add `AiMetrics` with tokens per request, estimated cost and feedback; chart them in the Aspire dashboard.
   *Hint:* `AddMeter(AiMetrics.MeterName)`. *Solution sketch:* section 8.
5. **Hard: Production dashboard.** Deploy to Azure with `UseAzureMonitor()`, build a workbook with the five rows in section 9, and create the cost-spike and error-rate alerts.
   *Hint:* inspect `customDimensions` first to confirm attribute names. *Solution sketch:* sections 5.2, 9 and 11.
6. **Hard: Safe content sampling.** Implement `SampledContentLogger` with redaction, a 2% sample rate from configuration, a separate restricted workspace, and 14-day retention.
   *Hint:* configure retention per table or workspace. *Solution sketch:* section 7.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- AI answers can be fast, successful and wrong; observability must show inputs and intermediate steps, not only status codes.
- Capture latency, tokens, cost, model, errors, tool calls, retrieval IDs/scores, validation failures and feedback.
- OpenTelemetry is the vendor-neutral standard; the GenAI semantic conventions (experimental) name attributes like `gen_ai.request.model` and `gen_ai.usage.input_tokens`.
- `UseOpenTelemetry()` on chat and embedding pipelines emits GenAI spans and metrics; register its source and meter names.
- Use the Aspire dashboard locally and Azure Monitor / Application Insights in production.
- Add custom spans for retrieval and validation; tag non-sensitive business context.
- Prompt/response content is opt-in (`EnableSensitiveData`), redacted, sampled and short-lived.
- Keep metric tag cardinality low; per-user detail goes in traces/logs.
- Link feedback to trace IDs; debug bad answers by checking retrieval first.

**Cheat sheet**

```csharp
// AI pipeline
builder.Services.AddChatClient(sp => inner)
    .UseFunctionInvocation()
    .UseOpenTelemetry(sourceName: "ClaimsAssistant.AI", configure: o => o.EnableSensitiveData = false)
    .UseLogging();
builder.Services.AddEmbeddingGenerator(sp => innerEmbedder).UseOpenTelemetry(sourceName: "ClaimsAssistant.AI");

// OpenTelemetry
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("claims-api"))
    .WithTracing(t => t.AddSource("ClaimsAssistant.AI").AddAspNetCoreInstrumentation().AddHttpClientInstrumentation())
    .WithMetrics(m => m.AddMeter("ClaimsAssistant.AI").AddAspNetCoreInstrumentation())
    .UseOtlpExporter();          // dev: Aspire dashboard;  prod: .UseAzureMonitor()

// Custom span
using var span = Source.StartActivity("rag.retrieve");
span?.SetTag("rag.result.ids", string.Join(",", ids));

// Trace ID back to client
var traceId = Activity.Current?.TraceId.ToString();
```

```kusto
customMetrics | where name == "gen_ai.client.token.usage"
| summarize sum(valueSum) by bin(timestamp, 1d), tostring(customDimensions["gen_ai.request.model"])
```

**Checklist**

- [ ] `UseOpenTelemetry()` on chat and embedding clients, source/meter registered
- [ ] Aspire dashboard working locally; Azure Monitor in production
- [ ] Custom `rag.retrieve` span with IDs, scores and filters
- [ ] Trace ID returned to the client and stored with feedback
- [ ] Sensitive data off in production; sampled redacted content logging if approved
- [ ] Custom metrics: tokens per request, cost, feedback, validation failures, TTFT
- [ ] Low-cardinality metric tags
- [ ] Dashboard covering health, cost, quality, agents, safety
- [ ] Alerts for cost spike, error rate, latency, thumbs-down rate

**Interview questions (short answers)**

1. **Why is normal API monitoring not enough for AI apps?** Responses can be successful and fast but wrong; you need retrieval, prompt, tool and model details to explain them.
2. **What are traces, metrics and logs?** Request paths as timed spans; aggregated numbers over time; timestamped event records.
3. **What is OpenTelemetry?** A vendor-neutral standard and SDKs for emitting telemetry to any backend.
4. **What are the GenAI semantic conventions?** Standard OTel names for AI attributes and metrics, such as model, operation, token usage and finish reasons (experimental, may change).
5. **What does `UseOpenTelemetry()` do on `ChatClientBuilder`?** Emits spans and metrics per model call following GenAI conventions, optionally including message content.
6. **Why is message content off by default?** Prompts and responses can contain personal, health or confidential data.
7. **How do you view traces locally?** Export via OTLP to the .NET Aspire dashboard (built into Aspire or run as a container).
8. **How do you send telemetry to Application Insights?** `Azure.Monitor.OpenTelemetry.AspNetCore` with `UseAzureMonitor()` and a connection string or managed identity.
9. **What would you put on a retrieval span?** Top-K, filters, result IDs, scores and count, not the chunk text.
10. **What is tag cardinality and why care?** The number of unique tag values; high cardinality (user IDs) explodes metric series and cost.
11. **How do you link user feedback to a trace?** Return the trace ID with each answer and record it with the vote.
12. **Which AI alerts matter most?** Cost spikes, error and 429 rates, latency, thumbs-down rate, empty retrievals and safety signals.
13. **How do you debug a wrong RAG answer?** Open its trace, check retrieved chunks and filters first, then groundedness of the answer, then source content and integration.
