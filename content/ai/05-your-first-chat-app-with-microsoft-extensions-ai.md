# Your First Chat App with Microsoft.Extensions.AI

Build a real console chatbot in C#: a single prompt, a multi-turn conversation with history, a Claims Assistant persona, streaming output, options, provider swapping, middleware for logging and caching, cancellation, retries and history trimming. All through one interface, `IChatClient`, plus a direct Claude SDK call for comparison.

**What you'll learn**

- What `Microsoft.Extensions.AI` is and why one interface for many providers matters
- `IChatClient` basics: `GetResponseAsync` and reading `ChatResponse`
- A multi-turn chatbot with `List<ChatMessage>` history and a system persona
- Streaming with `GetStreamingResponseAsync` and `await foreach`
- `ChatOptions`, swapping providers, and calling Claude directly with the `Anthropic` SDK
- Middleware with `ChatClientBuilder` (logging, caching, your own)
- Cancellation, error handling, retries and trimming long histories

**Prerequisites:** Setting Up: Keys, Models & Local AI (page 04), with the `ClaimsAi` console project and `ChatClientFactory` working.

## 1. What Is Microsoft.Extensions.AI?

`Microsoft.Extensions.AI` is a set of .NET libraries that defines **common interfaces for AI services**, the same way `ILogger` is a common interface for logging and `IDistributedCache` is a common interface for caching.

- **`IChatClient`**: send messages to a chat model and get a response (or a stream).
- **`IEmbeddingGenerator<TInput, TEmbedding>`**: turn text into vectors (page 09).

Each provider supplies an implementation: OllamaSharp's `OllamaApiClient` implements `IChatClient` directly; the OpenAI and Azure OpenAI clients are adapted with `.AsIChatClient()`; the Anthropic SDK provides its own adapter.

```mermaid
graph LR
  APP["Your code: Claims Assistant"] --> I["IChatClient"]
  I --> MW["Middleware: logging, caching, telemetry, function calling"]
  MW --> O["OllamaSharp (local)"]
  MW --> OA["OpenAI / GitHub Models"]
  MW --> AZ["Azure OpenAI in Foundry"]
  MW --> C["Anthropic Claude"]
```

**Why it matters**

| Without it | With it |
| --- | --- |
| Code is tied to one SDK's types (`ChatCompletion`, `Message`...) | Code depends only on `IChatClient`, `ChatMessage`, `ChatResponse` |
| Switching provider means rewriting | Switching is one line or a config value |
| Logging, caching, telemetry written by hand per SDK | Reusable middleware in a pipeline |
| Hard to unit test | Easy to fake `IChatClient` in tests |

**Analogy:** a universal travel adapter. Your laptop plug (your code) stays the same; the adapter fits each country's socket (provider).

**Packages**

| Package | Contains |
| --- | --- |
| `Microsoft.Extensions.AI.Abstractions` | The interfaces and types (`IChatClient`, `ChatMessage`, `ChatOptions`...). Provider libraries reference this |
| `Microsoft.Extensions.AI` | Abstractions plus middleware (`ChatClientBuilder`, logging, caching, OpenTelemetry, function invocation) |
| `Microsoft.Extensions.AI.OpenAI` | `.AsIChatClient()` adapter for the `OpenAI` and `Azure.AI.OpenAI` clients |
| `OllamaSharp` | Ollama client implementing `IChatClient` |
| `Anthropic` | Official Claude SDK, with `IChatClient` support (see its README) |

Method names changed during the previews (for example `CompleteAsync` became `GetResponseAsync`, `AsChatClient` became `AsIChatClient`). If code from an older blog post does not compile, that is usually why; check the current package version.

## 2. Your First Call: `GetResponseAsync`

```csharp
// Program.cs
using Microsoft.Extensions.AI;
using OllamaSharp;

IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

ChatResponse response = await chat.GetResponseAsync("What is a pre-authorisation in health insurance? One sentence.");

Console.WriteLine(response.Text);
```

```text
A pre-authorisation is the insurer's approval, requested by the hospital before a planned treatment,
confirming the treatment is covered and how much the insurer will pay.
```

The string overload wraps your text in a single user message. Every other overload takes a list of `ChatMessage`.

### Reading `ChatResponse`

`ChatResponse` contains more than the text.

```csharp
ChatResponse response = await chat.GetResponseAsync("List three documents needed for a reimbursement claim.");

Console.WriteLine(response.Text);                                  // all text content joined
Console.WriteLine($"Model:         {response.ModelId}");          // which model actually answered
Console.WriteLine($"Finish reason: {response.FinishReason}");     // Stop, Length, ToolCalls, ContentFilter
Console.WriteLine($"Input tokens:  {response.Usage?.InputTokenCount}");
Console.WriteLine($"Output tokens: {response.Usage?.OutputTokenCount}");
Console.WriteLine($"Total tokens:  {response.Usage?.TotalTokenCount}");
Console.WriteLine($"Messages:      {response.Messages.Count}");   // usually 1 assistant message

if (response.FinishReason == ChatFinishReason.Length)
    Console.WriteLine("Warning: the answer was cut off. Increase MaxOutputTokens.");
```

```text
1. Completed claim form  2. Original hospital bills and receipts  3. Discharge summary
Model:         llama3.2
Finish reason: stop
Input tokens:  35
Output tokens: 24
Total tokens:  59
Messages:      1
```

| Property | Meaning |
| --- | --- |
| `Text` | Convenience: the text of the response messages |
| `Messages` | The assistant message(s), which can include tool calls and other content types |
| `Usage` | Token counts (`UsageDetails`); may be null if the provider does not report them |
| `FinishReason` | Why generation stopped; `Length` means truncated |
| `ModelId` | The model that produced it |
| `ResponseId`, `CreatedAt` | Provider metadata, useful in logs |
| `RawRepresentation` | The provider's original response object, for provider-specific details |

## 3. Messages, Roles and a Multi-Turn Chatbot

A **`ChatMessage`** has a **role** (`ChatRole.System`, `ChatRole.User`, `ChatRole.Assistant`, `ChatRole.Tool`) and **contents** (text, images, tool calls). Because the API is stateless (page 03), you keep the conversation in a `List<ChatMessage>` and send all of it each time.

```csharp
// Program.cs - multi-turn console chatbot
using Microsoft.Extensions.AI;
using OllamaSharp;

IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

List<ChatMessage> history =
[
    new(ChatRole.System,
        """
        You are the Claims Assistant for TechNotes Health, helping claims officers.
        - Be concise and factual. Use short paragraphs or bullet points.
        - Explain insurance terms in plain English.
        - You do not have access to claim records unless they are given to you in this conversation.
          If asked about a specific claim's status, say you cannot see it.
        - Never recommend approving or rejecting a claim; a human claims officer decides.
        - If you are not sure, say so.
        """)
];

Console.WriteLine("Claims Assistant (type 'exit' to quit)");
while (true)
{
    Console.Write("\nYou: ");
    string? input = Console.ReadLine();
    if (string.IsNullOrWhiteSpace(input)) continue;
    if (input.Equals("exit", StringComparison.OrdinalIgnoreCase)) break;

    history.Add(new ChatMessage(ChatRole.User, input));

    ChatResponse response = await chat.GetResponseAsync(history);

    history.AddMessages(response);          // append the assistant reply so the next turn sees it
    Console.WriteLine($"Assistant: {response.Text}");
}
```

```text
Claims Assistant (type 'exit' to quit)

You: What is a co-payment?
Assistant: A co-payment is the fixed share of an eligible claim that the policyholder pays,
for example 10%, with the insurer paying the rest.

You: Give me an example with 45000.
Assistant: With a 10% co-payment on an eligible bill of 45,000, the policyholder pays 4,500
and the insurer pays 40,500 (subject to policy limits).

You: Should I approve claim 1002?
Assistant: I can't see claim records, and I don't make approval decisions. A claims officer decides.
I can help you list what to check, such as policy limits, exclusions and missing documents.
```

**What to notice**

- The second question ("with 45000") only works because the first Q&A was sent again.
- `history.AddMessages(response)` is an extension method that adds the response's messages (including any tool-call messages) to the list. `history.Add(new ChatMessage(ChatRole.Assistant, response.Text))` also works for plain text, but loses non-text content.
- The **system message** defines the persona and rules once, at the start. It is resent with every request.
- The refusal to approve is a helpful behaviour, not a guarantee. Page 08 and page 21 show how the **code** prevents AI decisions.

## 4. Streaming Responses

Without streaming, the user stares at nothing until the whole answer is ready, which can take several seconds. **Streaming** returns the answer in small pieces (**updates**) as the model generates tokens, like text appearing in a chat app.

`GetStreamingResponseAsync` returns `IAsyncEnumerable<ChatResponseUpdate>`, which you consume with `await foreach`.

```csharp
history.Add(new ChatMessage(ChatRole.User, input));

List<ChatResponseUpdate> updates = [];
Console.Write("Assistant: ");

await foreach (ChatResponseUpdate update in chat.GetStreamingResponseAsync(history))
{
    Console.Write(update.Text);   // print each chunk as it arrives
    updates.Add(update);
}
Console.WriteLine();

history.AddMessages(updates);     // combine the chunks into one assistant message in history
```

**Points**

- Each `ChatResponseUpdate` has `Text`, `Contents`, `FinishReason` (on the last update), and sometimes usage (often in the final update, depending on provider).
- To get a full `ChatResponse` from updates: `ChatResponse full = updates.ToChatResponse();` (useful for logging usage).
- Streaming does not make the total answer faster; it makes the **first words** appear sooner (lower "time to first token"), which feels much faster.
- In a web app, you stream to the browser with Server-Sent Events or `IAsyncEnumerable` from an endpoint (pages 08 and 26).

## 5. `ChatOptions`

`ChatOptions` controls a single request.

```csharp
var options = new ChatOptions
{
    ModelId = "llama3.2",            // override the client's default model (if the provider supports it)
    MaxOutputTokens = 400,           // cap length and cost
    Temperature = 0.2f,              // low for factual answers, where the model supports it
    TopP = 0.9f,                     // usually set either Temperature or TopP, not both
    StopSequences = ["END"],         // stop when this text is produced
    // ResponseFormat = ChatResponseFormat.Json,   // JSON output (page 07)
    // Tools = [...],                               // function calling (page 14)
};

ChatResponse response = await chat.GetResponseAsync(history, options);
```

| Option | Use |
| --- | --- |
| `ModelId` | Pick a different model per call, e.g. a small one for classification |
| `MaxOutputTokens` | Always set it: limits cost and runaway answers. Leave room for reasoning tokens on reasoning models |
| `Temperature` / `TopP` | Randomness. Some models (often reasoning models) fix, ignore or reject these; if you get a 400, remove them |
| `StopSequences` | Cut off at a marker |
| `ResponseFormat` | Text or JSON (structured output, page 07) |
| `Tools`, `ToolMode` | Function calling (page 14) |
| `AdditionalProperties` | Provider-specific settings not covered by the common options |

Options not supported by a provider may be ignored or cause an error, depending on the adapter. Test each provider you use.

## 6. Swapping Providers in One Line

All the code above depends only on `IChatClient`. Changing provider means changing how you **create** it:

```csharp
// Local, free
IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

// OpenAI
// IChatClient chat = new OpenAI.OpenAIClient(apiKey).GetChatClient("<model>").AsIChatClient();

// Azure OpenAI with Entra ID
// IChatClient chat = new Azure.AI.OpenAI.AzureOpenAIClient(new Uri(endpoint), new Azure.Identity.DefaultAzureCredential())
//     .GetChatClient("claims-chat").AsIChatClient();

// Claude (adapter from the Anthropic SDK; check its README for the exact method name)
// IChatClient chat = new Anthropic.AnthropicClient().AsIChatClient("claude-sonnet-5-5");

// Or from configuration (page 04)
// IChatClient chat = ChatClientFactory.Create(config);
```

**Swapping is easy; behaviour is not identical.** Different models follow instructions differently, produce different lengths and support different options. When you change provider or model, rerun your prompt tests (page 06) and evaluations (page 20).

## 7. Calling Claude Directly with the `Anthropic` SDK

Sometimes you need a provider feature that the common abstraction does not expose yet. Here is the same question using the official Claude SDK directly, for comparison.

```bash
dotnet add package Anthropic
# Key from the environment (set earlier with: export ANTHROPIC_API_KEY=...)
```

```csharp
using Anthropic;
using Anthropic.Models.Messages;

AnthropicClient client = new();   // reads ANTHROPIC_API_KEY

var parameters = new MessageCreateParams
{
    Model = "claude-sonnet-5-5",     // model IDs at the time of writing; check the models list
    MaxTokens = 1024,
    System = "You are the Claims Assistant. Be concise. Never recommend approving or rejecting a claim.",
    Messages =
    [
        new UserMessageParam { Content = "What is a pre-authorisation in health insurance? One sentence." }
    ]
};

Message message = await client.Messages.Create(parameters);

// The response content is a list of blocks (text, tool use, thinking...). The exact way to read
// text blocks is shown in the SDK README; at the time of writing it looks like this:
foreach (var block in message.Content)
{
    if (block.TryPickText(out var text))
        Console.WriteLine(text.Text);
}
Console.WriteLine($"Stop reason: {message.StopReason}, in={message.Usage.InputTokens}, out={message.Usage.OutputTokens}");
```

| | `IChatClient` | Direct `Anthropic` SDK |
| --- | --- | --- |
| System prompt | `ChatMessage` with `ChatRole.System` | Separate `System` parameter |
| Result | `ChatResponse` (`Text`, `Usage`, `FinishReason`) | `Message` (`Content` blocks, `Usage`, `StopReason`) |
| Portability | Any provider | Claude only |
| New provider features | May lag behind | Available as soon as the SDK supports them |
| Middleware | `ChatClientBuilder` pipeline | Your own code |

**Guideline:** use `IChatClient` by default; drop to the provider SDK for features the abstraction does not cover, and keep that code behind your own interface so the rest of the app stays portable. The `Anthropic` SDK property names above (`System`, `StopReason`, `Usage.InputTokens`, `TryPickText`) are from the SDK at the time of writing; check its README if they differ.

## 8. Middleware with `ChatClientBuilder`

**Middleware** wraps an `IChatClient` in another `IChatClient` that adds behaviour before or after the call, exactly like ASP.NET Core middleware wraps a request. `ChatClientBuilder` builds the pipeline.

```bash
dotnet add package Microsoft.Extensions.Logging.Console
dotnet add package Microsoft.Extensions.Caching.Memory
```

```csharp
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Caching.Distributed;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using OllamaSharp;

ILoggerFactory loggerFactory = LoggerFactory.Create(b => b.AddConsole().SetMinimumLevel(LogLevel.Debug));
IDistributedCache cache = new MemoryDistributedCache(Options.Create(new MemoryDistributedCacheOptions()));

IChatClient inner = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

IChatClient chat = new ChatClientBuilder(inner)
    .UseDistributedCache(cache)          // identical requests are answered from the cache
    .UseLogging(loggerFactory)           // logs calls (prompt/response content only at Trace level; check docs)
    .Use(next => new TimingChatClient(next))   // your own middleware
    .Build();

for (int i = 1; i <= 2; i++)
{
    ChatResponse r = await chat.GetResponseAsync("Define 'sum insured' in one sentence.",
        new ChatOptions { Temperature = 0 });
    Console.WriteLine($"Call {i}: {r.Text}");
}

// A custom middleware: measure how long each call takes
public sealed class TimingChatClient(IChatClient innerClient) : DelegatingChatClient(innerClient)
{
    public override async Task<ChatResponse> GetResponseAsync(
        IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        ChatResponse response = await base.GetResponseAsync(messages, options, cancellationToken);
        Console.WriteLine($"[timing] {sw.ElapsedMilliseconds} ms, {response.Usage?.TotalTokenCount} tokens");
        return response;
    }
}
```

```text
[timing] 1840 ms, 41 tokens
Call 1: Sum insured is the maximum amount the insurer will pay under the policy in a policy year.
Call 2: Sum insured is the maximum amount the insurer will pay under the policy in a policy year.
```

The second call shows no timing line because the cache answered before the request reached `TimingChatClient`. **Order matters:** the first `Use...` is the outermost layer.

```mermaid
graph LR
  A["Your code"] --> C["Cache"]
  C --> L["Logging"]
  L --> T["Timing"]
  T --> P["Provider (Ollama)"]
```

**Common middleware (names at the time of writing)**

| Method | Does |
| --- | --- |
| `.UseLogging()` | Logs requests and responses via `ILogger` |
| `.UseDistributedCache()` | Caches responses in any `IDistributedCache` (memory, Redis, SQL) |
| `.UseOpenTelemetry()` | Emits traces and token metrics (page 24) |
| `.UseFunctionInvocation()` | Runs tool calls automatically (page 14) |
| `.Use(...)` | Your own `DelegatingChatClient` |

**Caching caveats.** Only cache when the same input should give the same output (temperature 0, no personal data in shared caches, include the model ID). Never share a cache across users if responses contain their private data. See "Caching" in System Design.

## 9. Cancellation Tokens

Every method takes a `CancellationToken`. Use it so a user can stop a long answer and so web requests stop calling the model when the browser disconnects.

```csharp
using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(30));   // overall timeout
Console.CancelKeyPress += (_, e) => { e.Cancel = true; cts.Cancel(); };  // Ctrl+C stops the answer

try
{
    await foreach (var update in chat.GetStreamingResponseAsync(history, options, cts.Token))
        Console.Write(update.Text);
}
catch (OperationCanceledException)
{
    Console.WriteLine("\n[stopped]");
}
```

In ASP.NET Core, pass the endpoint's `CancellationToken` (bound to `HttpContext.RequestAborted`) straight through. Cancelling stops you waiting and, for streaming, usually stops generation, which saves tokens.

## 10. Handling Errors and Retries

Model calls fail more often than database calls: rate limits (429), overloaded servers (5xx, sometimes 529 on some providers), timeouts, network errors, and invalid requests (400). Each SDK throws its own exception types:

| Provider | Typical exception (at the time of writing) |
| --- | --- |
| OpenAI / Azure OpenAI | `System.ClientModel.ClientResultException` (has `Status`) |
| OllamaSharp | `HttpRequestException` (and connection errors when Ollama is not running) |
| Anthropic | The SDK's own exception types with the HTTP status; check its README |
| All | `TaskCanceledException` / `OperationCanceledException` on timeout or cancel |

**Rules**

- **Retry** transient errors (429, 500, 502, 503, timeouts) with exponential backoff and jitter, a few times at most.
- **Do not retry** 400, 401, 403, 404: fix the request or configuration.
- **Check for built-in retries.** The OpenAI and Azure SDKs retry some errors themselves; avoid multiplying retries.
- **Fail gracefully:** show "The assistant is busy, please try again" rather than a stack trace.

```csharp
using System.ClientModel;
using System.Net;
using Microsoft.Extensions.AI;

public static class ResilientChat
{
    public static async Task<ChatResponse> GetWithRetryAsync(
        IChatClient chat, IList<ChatMessage> messages, ChatOptions? options = null,
        int maxAttempts = 3, CancellationToken ct = default)
    {
        for (int attempt = 1; ; attempt++)
        {
            try
            {
                return await chat.GetResponseAsync(messages, options, ct);
            }
            catch (Exception ex) when (attempt < maxAttempts && IsTransient(ex) && !ct.IsCancellationRequested)
            {
                TimeSpan delay = TimeSpan.FromSeconds(Math.Pow(2, attempt)) + TimeSpan.FromMilliseconds(Random.Shared.Next(0, 500));
                Console.WriteLine($"Attempt {attempt} failed ({ex.GetType().Name}); retrying in {delay.TotalSeconds:F1}s");
                await Task.Delay(delay, ct);
            }
        }
    }

    private static bool IsTransient(Exception ex) => ex switch
    {
        ClientResultException cre => cre.Status is 429 or >= 500,
        HttpRequestException hre => hre.StatusCode is null or HttpStatusCode.TooManyRequests or >= HttpStatusCode.InternalServerError,
        TaskCanceledException => true,      // timeout (the caller's token was not cancelled, checked above)
        _ => false
    };
}
```

For production, prefer a resilience library (Polly or `Microsoft.Extensions.Http.Resilience`) with circuit breakers and per-provider settings, or a retry middleware in the `ChatClientBuilder` pipeline. Page 23 covers fallbacks between models.

## 11. Trimming History When It Gets Long

Every turn resends the full history, so long chats get slow and expensive, and eventually exceed the context window. Options:

| Strategy | How | Trade-off |
| --- | --- | --- |
| **Keep the last N messages** | Always keep the system message, drop the oldest turns | Simple; forgets early details |
| **Token budget** | Drop oldest turns until an estimated token count fits | Better control; needs a token estimate |
| **Summarise old turns** | Ask the model to summarise early turns into one message | Keeps key facts; costs an extra call |
| **Store facts separately** | Keep important facts (claim ID being discussed) in your own state and inject them | Most reliable; more code (page 19) |

```csharp
using Microsoft.Extensions.AI;

public static class HistoryTrimmer
{
    // Rough estimate: ~4 characters per token for English. Use a real tokenizer for accuracy (page 03).
    private static int EstimateTokens(ChatMessage m) => (m.Text?.Length ?? 0) / 4 + 4;

    public static void Trim(List<ChatMessage> history, int maxTokens = 3000, int keepLastMessages = 4)
    {
        // Never remove the system message (index 0) or the most recent few messages.
        while (history.Count > keepLastMessages + 1 && history.Sum(EstimateTokens) > maxTokens)
        {
            history.RemoveAt(1);    // oldest non-system message
        }
    }
}

// In the chat loop, before each call:
// HistoryTrimmer.Trim(history);
```

**Watch out:** when using tools (page 14), do not remove an assistant tool-call message while keeping its tool-result message (or vice versa); many providers reject unmatched pairs. Trim whole turns.

## 12. Putting It Together: The Claims Assistant Console

```csharp
// Program.cs - persona + streaming + middleware + retries-ready + trimming + cancellation
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;

IConfiguration config = new ConfigurationBuilder()
    .AddJsonFile("appsettings.json").AddUserSecrets<Program>().AddEnvironmentVariables().Build();

IChatClient chat = new ChatClientBuilder(ChatClientFactory.Create(config))   // factory from page 04
    .Use(next => new TimingChatClient(next))
    .Build();

var options = new ChatOptions { MaxOutputTokens = 500, Temperature = 0.3f };

List<ChatMessage> history =
[
    new(ChatRole.System,
        """
        You are the Claims Assistant for TechNotes Health, helping claims officers.
        Be concise and factual. Explain insurance terms simply.
        You cannot see claim records unless they are provided. Never recommend approving or rejecting a claim.
        If unsure, say so.
        """)
];

Console.WriteLine($"Claims Assistant using {config["AI:Provider"]}. Ctrl+C stops an answer, 'exit' quits.");

while (true)
{
    Console.Write("\nYou: ");
    string? input = Console.ReadLine();
    if (input is null || input.Equals("exit", StringComparison.OrdinalIgnoreCase)) break;
    if (string.IsNullOrWhiteSpace(input)) continue;

    history.Add(new ChatMessage(ChatRole.User, input));
    HistoryTrimmer.Trim(history);

    using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(60));
    ConsoleCancelEventHandler onCancel = (_, e) => { e.Cancel = true; cts.Cancel(); };
    Console.CancelKeyPress += onCancel;

    List<ChatResponseUpdate> updates = [];
    Console.Write("Assistant: ");
    try
    {
        await foreach (var update in chat.GetStreamingResponseAsync(history, options, cts.Token))
        {
            Console.Write(update.Text);
            updates.Add(update);
        }
        history.AddMessages(updates);
    }
    catch (OperationCanceledException)
    {
        Console.Write(" [stopped]");
        history.RemoveAt(history.Count - 1);           // drop the unanswered question
    }
    catch (Exception ex)
    {
        Console.Write($" [error: {ex.GetType().Name}. Please try again.]");
        history.RemoveAt(history.Count - 1);
    }
    finally
    {
        Console.CancelKeyPress -= onCancel;
        Console.WriteLine();
    }
}
```

Note: `TimingChatClient` overrides only the non-streaming method, so it does not time streaming calls; override `GetStreamingResponseAsync` too if you need that.

## 13. Practice

1. **Easy: Response details.** Call `GetResponseAsync` with a question and print `Text`, `ModelId`, `FinishReason` and token usage.
   *Solution sketch:* section 2's code; note that `Usage` can be null on some providers.
2. **Easy: Persona change.** Change the system message so the assistant answers in very simple English for customers instead of officers. Compare answers to "What is a deductible?".
3. **Medium: Streaming with stats.** Stream an answer, then build a `ChatResponse` with `updates.ToChatResponse()` and print the total tokens and the time to first token.
   *Hint:* start a `Stopwatch` before the loop and record the elapsed time when the first non-empty `update.Text` arrives.
4. **Medium: Provider comparison.** Run the same five questions through Ollama and a hosted provider using `ChatClientFactory`. Record answer quality, latency and tokens in a table.
5. **Hard: Summarising trimmer.** Replace `HistoryTrimmer` with one that, when over budget, asks the model to summarise the oldest half of the conversation into one system-style note ("Conversation so far: ...") and replaces those messages with it.
   *Solution sketch:* take messages 1..k, call `GetResponseAsync` with "Summarise the key facts of this conversation in under 100 words", then `history.RemoveRange(1, k)` and insert `new ChatMessage(ChatRole.System, "Summary of earlier conversation: " + summary)` at index 1.
6. **Hard: Fake client for tests.** Write a `FakeChatClient : IChatClient` that returns a fixed answer and records the messages it received. Use it to unit-test that the system message is always first and the history grows by two messages per turn.
   *Hint:* implement `GetResponseAsync`, `GetStreamingResponseAsync` (yield one update), `GetService` (return null) and `Dispose`.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `Microsoft.Extensions.AI` gives one interface (`IChatClient`) for many providers, plus middleware.
- `GetResponseAsync` returns `ChatResponse`: check `Text`, `Usage`, `FinishReason`, `ModelId`.
- The API is stateless: keep a `List<ChatMessage>` and append both user messages and responses (`AddMessages`).
- The system message sets persona and rules; it guides behaviour but does not enforce it.
- Stream with `GetStreamingResponseAsync` + `await foreach` for a responsive UI; rebuild history from updates.
- Always set `MaxOutputTokens`; set temperature only where the model supports it.
- Swapping providers is one line, but behaviour differs: retest prompts.
- Use the provider SDK directly (e.g. `Anthropic`) only for features the abstraction lacks.
- Middleware (`ChatClientBuilder`): caching, logging, telemetry, function calling, your own `DelegatingChatClient`. Order matters.
- Pass cancellation tokens, retry only transient errors with backoff, and trim history by whole turns.

**Cheat sheet**

```csharp
using Microsoft.Extensions.AI;

IChatClient chat = new OllamaApiClient(new Uri("http://localhost:11434"), "llama3.2");

// Single prompt
ChatResponse r = await chat.GetResponseAsync("Question?");
Console.WriteLine($"{r.Text} | {r.FinishReason} | in={r.Usage?.InputTokenCount} out={r.Usage?.OutputTokenCount}");

// Conversation
List<ChatMessage> history = [new(ChatRole.System, "You are the Claims Assistant...")];
history.Add(new(ChatRole.User, "What is a co-payment?"));
r = await chat.GetResponseAsync(history, new ChatOptions { MaxOutputTokens = 400, Temperature = 0.2f }, ct);
history.AddMessages(r);

// Streaming
List<ChatResponseUpdate> updates = [];
await foreach (var u in chat.GetStreamingResponseAsync(history, cancellationToken: ct)) { Console.Write(u.Text); updates.Add(u); }
history.AddMessages(updates);

// Middleware pipeline
IChatClient pipeline = new ChatClientBuilder(chat)
    .UseDistributedCache(cache).UseLogging(loggerFactory).Use(next => new TimingChatClient(next)).Build();

// Custom middleware
class MyMiddleware(IChatClient inner) : DelegatingChatClient(inner) { /* override GetResponseAsync */ }
```

**Checklist**

- [ ] Explain what `IChatClient` is and why it helps
- [ ] Make a single call and read text, usage and finish reason
- [ ] Build a multi-turn chatbot with history and a system persona
- [ ] Stream responses with `await foreach` and add them to history
- [ ] Use `ChatOptions` for max tokens, temperature and model ID
- [ ] Swap between Ollama and a hosted provider
- [ ] Call Claude directly with the `Anthropic` SDK
- [ ] Build a middleware pipeline with caching, logging and a custom `DelegatingChatClient`
- [ ] Handle cancellation, transient errors and retries
- [ ] Trim history to a token budget

**Interview questions (short answers)**

1. **What is `Microsoft.Extensions.AI`?** A set of .NET abstractions (`IChatClient`, `IEmbeddingGenerator`) and middleware that let you use many AI providers through one interface.
2. **Why code against `IChatClient` instead of a provider SDK?** Portability, easy testing with fakes, and reusable middleware for logging, caching, telemetry and tool calling.
3. **How does a chatbot remember previous messages?** The app keeps the message list and sends the whole history with every request; the model itself is stateless.
4. **What is in a `ChatResponse`?** The assistant messages and `Text`, token `Usage`, `FinishReason`, `ModelId` and provider metadata.
5. **Why stream responses?** To show the first tokens quickly and improve perceived latency; total generation time is similar.
6. **How do you add a streamed answer to history?** Collect the `ChatResponseUpdate`s and call `history.AddMessages(updates)` (or `ToChatResponse()`).
7. **What does `ChatClientBuilder` do?** Builds a pipeline of `IChatClient` middleware around an inner client, such as caching, logging, OpenTelemetry and function invocation.
8. **How do you write custom middleware?** Derive from `DelegatingChatClient`, override `GetResponseAsync`/`GetStreamingResponseAsync`, and add it with `.Use(...)`.
9. **When should you not cache AI responses?** When outputs depend on user-specific or sensitive data, use high temperature, or must reflect changing data.
10. **Which errors should you retry?** Transient ones: 429, 5xx and timeouts, with exponential backoff and jitter; not 400/401/403/404.
11. **Why pass a `CancellationToken`?** To stop waiting and stop generation when users cancel or disconnect, saving time and tokens.
12. **How do you keep long chats within limits?** Trim old turns by a token budget, summarise older turns, or store key facts separately and inject them.
13. **When would you call the Anthropic SDK directly?** When you need a Claude-specific feature the abstraction does not expose yet, ideally hidden behind your own interface.
14. **Does swapping providers guarantee the same behaviour?** No; models differ in style, instruction following and supported options, so rerun prompt tests and evaluations.
