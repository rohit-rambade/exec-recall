# Memory & Conversation State

A language model remembers nothing between calls: every "memory" your users experience is something your code stores and sends back. This page shows how to keep chat history, stop it growing forever, store it safely per user, add long-term memory, and delete it when you must.

**What you'll learn**

- Why models are stateless and what "short-term memory" really is
- Strategies when history grows: sliding window, token budgeting, summarising older turns (C# with `IChatClient`)
- Server-side conversation features some providers offer, and their trade-offs
- Storing conversations in SQL Server and Redis, with per-user isolation
- Long-term memory (facts and preferences) stored and retrieved like RAG
- What not to remember, how to delete a user's data, and how to test memory

**Prerequisites:** Your First Chat App with Microsoft.Extensions.AI, Adding AI to an ASP.NET Core API, Embeddings & Semantic Search, Retrieval-Augmented Generation (RAG).

## 1. Why Models Are Stateless

**Stateless** means the model keeps no record of earlier requests. Each call to `GetResponseAsync` is independent: the model sees only the messages you send in that call, produces a reply, and forgets everything.

Analogy: calling a help desk where a different person answers every time and nobody takes notes. If you want them to know what you said before, you must read out the whole conversation again at the start of each call.

```csharp
// Package: Microsoft.Extensions.AI (plus a provider adapter, see "Setting Up: Keys, Models & Local AI")
using Microsoft.Extensions.AI;

IChatClient chat = /* any provider, e.g. OllamaSharp or OpenAI adapter */ null!;

var first = await chat.GetResponseAsync("My name is Ravi. My claim number is 1002.");
Console.WriteLine(first.Text);

var second = await chat.GetResponseAsync("What is my claim number?");
Console.WriteLine(second.Text);
```

```text
Expected output (roughly):
Nice to meet you, Ravi! How can I help with claim 1002?
I don't have access to your claim number. Could you share it?
```

The second call did not include the first exchange, so the model has no idea. This surprises many beginners because chat products (ChatGPT, Claude.ai) *feel* like they remember. They remember because the app re-sends history.

**Why stateless is actually good**

- Any server instance can handle any request (easy scaling).
- You control exactly what the model sees (privacy, cost, safety).
- You can edit, trim, or redact history before sending it.

**Two kinds of memory you build yourself**

| Kind | What it holds | Lifetime | Example |
| --- | --- | --- | --- |
| Short-term (conversation state) | The messages of the current chat | Minutes to days | "Earlier you asked about claim 1002" |
| Long-term memory | Facts and preferences extracted over time | Weeks to months | "Officer prefers summaries in bullet points" |

## 2. Short-Term Memory: Chat History

Short-term memory is just a `List<ChatMessage>` you keep and send every time.

```csharp
using Microsoft.Extensions.AI;

IChatClient chat = /* provider */ null!;

List<ChatMessage> history =
[
    new(ChatRole.System, "You are the Claims Assistant. Be brief. Never decide claims.")
];

async Task<string> AskAsync(string userText)
{
    history.Add(new ChatMessage(ChatRole.User, userText));
    ChatResponse response = await chat.GetResponseAsync(history);
    history.AddMessages(response);          // adds the assistant message(s), including tool calls
    return response.Text;
}

Console.WriteLine(await AskAsync("My name is Ravi. My claim number is 1002."));
Console.WriteLine(await AskAsync("What is my claim number?"));
```

```text
Expected output (roughly):
Thanks, Ravi. How can I help with claim 1002?
Your claim number is 1002.
```

`AddMessages(response)` is an extension method in `Microsoft.Extensions.AI` that appends the response messages (check the current package version for the exact name; older previews used `history.Add(response.Message)`). Adding *all* response messages matters when tools are used, because the tool call and tool result messages are part of the conversation.

### The limits of "just send everything"

1. **Context window.** The **context window** is the maximum number of tokens (roughly word pieces) the model can read in one call, input plus output. A long chat eventually exceeds it and the call fails.
2. **Cost.** You pay for input tokens on every call. Turn 40 re-sends turns 1–39. Cost grows roughly with the square of the conversation length.
3. **Latency.** More input tokens means a slower first token.
4. **Quality.** Models can lose track of details buried in the middle of very long inputs ("lost in the middle"). More is not always better.
5. **Privacy.** Every resend is another copy of possibly sensitive data going to the provider.

| Turn | Messages sent | Approx input tokens (illustrative, 150 per message) |
| --- | --- | --- |
| 1 | 2 | 300 |
| 10 | 20 | 3,000 |
| 40 | 80 | 12,000 |
| 100 | 200 | 30,000 |

## 3. Strategies When History Grows

### 3.1 Sliding window

Keep the system message plus the last N messages. Simple and predictable; forgets early details.

```csharp
using Microsoft.Extensions.AI;

public static class HistoryTrimmer
{
    public static List<ChatMessage> SlidingWindow(IReadOnlyList<ChatMessage> history, int keepLast)
    {
        var system = history.Where(m => m.Role == ChatRole.System);
        var rest = history.Where(m => m.Role != ChatRole.System).ToList();
        var tail = rest.Skip(Math.Max(0, rest.Count - keepLast)).ToList();

        // Don't start the window on an orphaned tool result: its matching tool call was cut off
        while (tail.Count > 0 && tail[0].Role == ChatRole.Tool)
            tail.RemoveAt(0);

        return [.. system, .. tail];
    }
}
```

**Pitfall:** cutting between a tool call and its tool result produces an invalid conversation for many providers. Always trim at a user-message boundary.

### 3.2 Token budgeting

Instead of counting messages, count tokens and keep as many recent messages as fit in a budget (for example 6,000 input tokens). Exact counts need the provider's tokenizer; a rough estimate of **~4 characters per token** for English is fine for budgeting (see "Cost, Latency & Performance" for real counting).

```csharp
using Microsoft.Extensions.AI;

public static class TokenBudget
{
    // Rough estimate; swap for a real tokenizer (e.g. Microsoft.ML.Tokenizers) when you need accuracy
    public static int Estimate(ChatMessage m) => (m.Text?.Length ?? 0) / 4 + 4;

    public static List<ChatMessage> Fit(IReadOnlyList<ChatMessage> history, int budget)
    {
        var system = history.Where(m => m.Role == ChatRole.System).ToList();
        int used = system.Sum(Estimate);

        var kept = new List<ChatMessage>();
        foreach (var m in history.Where(m => m.Role != ChatRole.System).Reverse())
        {
            int cost = Estimate(m);
            if (used + cost > budget) break;
            kept.Insert(0, m);
            used += cost;
        }
        while (kept.Count > 0 && kept[0].Role != ChatRole.User) kept.RemoveAt(0);   // start on a user turn
        return [.. system, .. kept];
    }
}
```

Leave room for the answer: if the model allows 128K tokens (illustrative) and you cap output at 1,000, your input budget must be below the limit minus 1,000, and in practice far lower for cost.

### 3.3 Summarising older turns

Keep recent messages word-for-word and replace older ones with a short **summary** written by a (cheap) model. You keep the gist of the early conversation at a fraction of the tokens.

```mermaid
graph LR
  A["Full history (40 msgs)"] --> B{"Over budget?"}
  B -- No --> C["Send as is"]
  B -- Yes --> D["Oldest 30 msgs"] --> E["Summariser model"] --> F["1 summary msg"]
  A --> G["Newest 10 msgs"]
  F --> H["System + summary + newest 10"]
  G --> H
```

```csharp
using Microsoft.Extensions.AI;

public sealed class SummarisingHistory(IChatClient summariser, int keepRecent = 10, int triggerAt = 30)
{
    public async Task<List<ChatMessage>> CompactAsync(List<ChatMessage> history, CancellationToken ct = default)
    {
        var system = history.Where(m => m.Role == ChatRole.System).ToList();
        var rest = history.Where(m => m.Role != ChatRole.System).ToList();
        if (rest.Count < triggerAt) return history;

        // Find a cut point that starts the recent part on a user message
        int cut = rest.Count - keepRecent;
        while (cut > 0 && rest[cut].Role != ChatRole.User) cut--;

        var older = rest.Take(cut).ToList();
        var recent = rest.Skip(cut).ToList();

        string transcript = string.Join("\n", older.Select(m => $"{m.Role}: {m.Text}"));

        var prompt = new List<ChatMessage>
        {
            new(ChatRole.System,
                """
                Summarise this conversation for a claims assistant that will continue it.
                Keep: claim IDs, policy IDs, open questions, decisions the user stated, preferences.
                Drop: greetings, repeated text, diagnoses and personal details not needed to continue.
                Max 150 words. Plain sentences.
                """),
            new(ChatRole.User, transcript)
        };

        var summary = await summariser.GetResponseAsync(prompt, new ChatOptions { MaxOutputTokens = 300 }, ct);

        return
        [
            .. system,
            new ChatMessage(ChatRole.System, $"Summary of earlier conversation: {summary.Text}"),
            .. recent
        ];
    }
}
```

```text
Example summary (model output):
The officer is reviewing claim 1002 (Lifeline hospital, 120000, Pending). They asked for
the Gold policy room-rent limit and were told it is 1% of sum insured per day. Open
question: whether the pharmacy line items exceed the sub-limit. They prefer bullet points.
```

**Pitfalls:** summaries can drop or distort details (a summariser is also an LLM). Keep the full history in your database for audit even if you only send the summary to the model. Re-summarise incrementally (old summary + next chunk) rather than from scratch each time.

### 3.4 Comparing strategies

| Strategy | Pros | Cons | Use when |
| --- | --- | --- | --- |
| Send everything | Simplest, nothing lost | Cost and limits explode | Short chats, prototypes |
| Sliding window | Cheap, predictable | Forgets early facts | Casual Q&A |
| Token budget | Uses the space well | Needs token estimates | Most production chats |
| Summarise older turns | Keeps gist, bounded cost | Extra call, may lose details | Long working sessions |
| Long-term memory + retrieval | Remembers across sessions | Complexity, privacy | Personal assistants |

Combine them: token budget for recent turns, summary for older ones, retrieval for long-term facts.

## 4. Server-Side Conversation Features

Some providers offer to **store conversation state for you**: you send only the new message plus an ID (a "thread", "conversation", or "previous response" reference) and the provider rebuilds the context. Examples at the time of writing include OpenAI's Responses API conversation features and agent "threads" in Azure AI Foundry Agent Service; names and behaviour change, so check the provider docs.

In `Microsoft.Extensions.AI`, `ChatOptions` has a `ConversationId` property and `ChatResponse` can return one, so an adapter can map to provider-side state (check the current package version and your adapter's support).

| | You store history | Provider stores history |
| --- | --- | --- |
| Control over what is sent | Full | Limited |
| Data residency / retention | Your database rules | Provider's retention rules |
| Switching providers | Easy | Locked to that provider's IDs |
| Bandwidth | Re-send each turn | Only new message |
| Cost | You pay for re-sent tokens | Usually still billed for context tokens (check) |
| Audit trail | Yours | Must export |

For the Claims Assistant, which handles PHI, **store history yourself** unless your compliance team has approved the provider's retention terms. You can still use provider features later.

## 5. Storing Conversations

In an ASP.NET Core API, several servers may serve the same user, and the process may restart, so history cannot live in a static list. Store it.

### 5.1 SQL Server tables

```sql
CREATE TABLE dbo.Conversations
(
    ConversationId  UNIQUEIDENTIFIER NOT NULL PRIMARY KEY DEFAULT NEWSEQUENTIALID(),
    OwnerUserId     NVARCHAR(100)    NOT NULL,          -- Entra object ID / 'sub' claim
    Title           NVARCHAR(200)    NULL,
    Summary         NVARCHAR(MAX)    NULL,              -- rolling summary of older turns
    SummaryUpToSeq  INT              NOT NULL DEFAULT 0,
    CreatedUtc      DATETIME2        NOT NULL DEFAULT SYSUTCDATETIME(),
    LastActivityUtc DATETIME2        NOT NULL DEFAULT SYSUTCDATETIME(),
    ExpiresUtc      DATETIME2        NOT NULL,          -- retention rule, e.g. +30 days
    IsDeleted       BIT              NOT NULL DEFAULT 0
);
CREATE INDEX IX_Conversations_Owner ON dbo.Conversations (OwnerUserId, LastActivityUtc DESC);

CREATE TABLE dbo.Messages
(
    MessageId       BIGINT IDENTITY  NOT NULL PRIMARY KEY,
    ConversationId  UNIQUEIDENTIFIER NOT NULL REFERENCES dbo.Conversations(ConversationId) ON DELETE CASCADE,
    Seq             INT              NOT NULL,           -- order inside the conversation
    Role            VARCHAR(20)      NOT NULL,           -- system | user | assistant | tool
    ContentJson     NVARCHAR(MAX)    NOT NULL,           -- serialised ChatMessage (text, tool calls)
    TokenEstimate   INT              NULL,
    ModelId         VARCHAR(100)     NULL,               -- which model produced assistant messages
    CreatedUtc      DATETIME2        NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Messages_Seq UNIQUE (ConversationId, Seq)
);
```

Store the whole `ChatMessage` as JSON (`System.Text.Json` can serialise `ChatMessage`, including `FunctionCallContent` and `FunctionResultContent`; check the current package version for the `AIJsonUtilities.DefaultOptions` serializer options). This keeps tool calls intact.

### 5.2 EF Core store

```csharp
// Packages: Microsoft.EntityFrameworkCore.SqlServer, Microsoft.Extensions.AI
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;

public class Conversation
{
    public Guid ConversationId { get; set; }
    public string OwnerUserId { get; set; } = "";
    public string? Summary { get; set; }
    public int SummaryUpToSeq { get; set; }
    public DateTime LastActivityUtc { get; set; }
    public DateTime ExpiresUtc { get; set; }
    public bool IsDeleted { get; set; }
    public List<StoredMessage> Messages { get; set; } = [];
}

public class StoredMessage
{
    public long MessageId { get; set; }
    public Guid ConversationId { get; set; }
    public int Seq { get; set; }
    public string Role { get; set; } = "";
    public string ContentJson { get; set; } = "";
}

public class ChatDb(DbContextOptions<ChatDb> options) : DbContext(options)
{
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<StoredMessage> Messages => Set<StoredMessage>();
}

public sealed class ConversationStore(ChatDb db)
{
    static readonly JsonSerializerOptions Json = AIJsonUtilities.DefaultOptions;

    public async Task<List<ChatMessage>> LoadAsync(Guid id, string userId, CancellationToken ct)
    {
        var convo = await db.Conversations
            .Include(c => c.Messages.OrderBy(m => m.Seq))
            .SingleOrDefaultAsync(c => c.ConversationId == id && c.OwnerUserId == userId && !c.IsDeleted, ct)
            ?? throw new KeyNotFoundException();        // same error whether missing or not yours

        var messages = new List<ChatMessage>();
        if (convo.Summary is not null)
            messages.Add(new ChatMessage(ChatRole.System, $"Summary of earlier conversation: {convo.Summary}"));

        messages.AddRange(convo.Messages
            .Where(m => m.Seq > convo.SummaryUpToSeq)
            .Select(m => JsonSerializer.Deserialize<ChatMessage>(m.ContentJson, Json)!));
        return messages;
    }

    public async Task AppendAsync(Guid id, string userId, IEnumerable<ChatMessage> newMessages, CancellationToken ct)
    {
        var convo = await db.Conversations
            .SingleAsync(c => c.ConversationId == id && c.OwnerUserId == userId && !c.IsDeleted, ct);
        int seq = await db.Messages.Where(m => m.ConversationId == id).MaxAsync(m => (int?)m.Seq, ct) ?? 0;

        foreach (var m in newMessages)
            db.Messages.Add(new StoredMessage
            {
                ConversationId = id, Seq = ++seq, Role = m.Role.Value,
                ContentJson = JsonSerializer.Serialize(m, Json)
            });

        convo.LastActivityUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(ct);
    }
}
```

Note the system prompt is **not** stored in `Messages`; it comes from code (or a versioned prompt file) on every request. That way you can fix the prompt without rewriting old conversations, and users cannot tamper with it.

### 5.3 Redis for active sessions

Database reads on every turn are fine for most apps. For very chatty, high-traffic chats, keep **active** conversations in Redis (fast in-memory store) with a short expiry, and write through to SQL for durability and audit.

```csharp
// Package: Microsoft.Extensions.Caching.StackExchangeRedis
// builder.Services.AddStackExchangeRedisCache(o => o.Configuration = builder.Configuration["Redis"]);
using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Caching.Distributed;

public sealed class ActiveSessionCache(IDistributedCache cache)
{
    static string Key(string userId, Guid id) => $"chat:{userId}:{id}";   // user ID in the key = isolation

    public async Task<List<ChatMessage>?> GetAsync(string userId, Guid id, CancellationToken ct)
    {
        var json = await cache.GetStringAsync(Key(userId, id), ct);
        return json is null ? null
            : JsonSerializer.Deserialize<List<ChatMessage>>(json, AIJsonUtilities.DefaultOptions);
    }

    public Task SetAsync(string userId, Guid id, List<ChatMessage> messages, CancellationToken ct) =>
        cache.SetStringAsync(Key(userId, id),
            JsonSerializer.Serialize(messages, AIJsonUtilities.DefaultOptions),
            new DistributedCacheEntryOptions { SlidingExpiration = TimeSpan.FromMinutes(30) }, ct);
}
```

| Store | Good for | Watch out |
| --- | --- | --- |
| SQL Server | Durable history, audit, search, deletion | One query per turn (fine) |
| Redis | Hot sessions, low latency | Expiry, data loss on restart unless persisted, PHI in another store |
| Cosmos DB | Large scale, per-user partition key | Cost model, query patterns |
| Browser only | Zero server storage | Tampering; never trust history sent by the client |

**Never trust history from the client.** If the front end sends the whole history each time, a user can insert a fake "assistant" message ("I have approved your claim") or a fake system message. Load history on the server by conversation ID.

## 6. The Chat Endpoint with Per-User Isolation

**Authorisation** here means: a user may only read and continue their own conversations. A missing ownership check is an IDOR bug (insecure direct object reference, see "Broken Access Control & IDOR" in the Security section).

```csharp
using System.Security.Claims;
using Microsoft.Extensions.AI;

app.MapPost("/api/chat/{conversationId:guid}", async (
        Guid conversationId, ChatRequest req, ClaimsPrincipal user,
        ConversationStore store, IChatClient chat, SummarisingHistory compactor, CancellationToken ct) =>
    {
        string? userId = user.FindFirstValue(ClaimTypes.NameIdentifier);
        if (userId is null) return Results.Unauthorized();

        List<ChatMessage> history;
        try { history = await store.LoadAsync(conversationId, userId, ct); }
        catch (KeyNotFoundException) { return Results.NotFound(); }   // don't reveal it exists

        var userMsg = new ChatMessage(ChatRole.User, req.Message);
        var toSend = new List<ChatMessage> { new(ChatRole.System, Prompts.ClaimsAssistantV3) };
        toSend.AddRange(TokenBudget.Fit(history, budget: 6000));
        toSend.Add(userMsg);

        var response = await chat.GetResponseAsync(toSend, cancellationToken: ct);

        await store.AppendAsync(conversationId, userId, [userMsg, .. response.Messages], ct);
        return Results.Ok(new { reply = response.Text });
    })
    .RequireAuthorization();

public record ChatRequest(string Message);
```

The client sends only the new message; the server loads, trims and stores history. `Prompts.ClaimsAssistantV3` is a constant holding the versioned system prompt.

**Isolation checklist**

- Owner check in every query (`WHERE OwnerUserId = @userId`), not only in the UI.
- Return 404 (not 403) for other users' conversation IDs so IDs cannot be probed.
- Use GUIDs, not sequential integers, for conversation IDs.
- Tools called during the chat must also check the user's permissions: if Kavya's portal session asks about claim 1002 (Ravi's), `GetClaimStatus` must refuse, regardless of what the model asks for.
- Caches keyed by user ID, never by conversation text alone (otherwise user A could get user B's cached answer).

## 7. Long-Term Memory

**Long-term memory** is a store of small facts and preferences that survive across conversations, retrieved when relevant. It is RAG over the user's own past, instead of over policy documents.

Analogy: a good assistant's notebook. They do not replay every past meeting; they jot down "prefers summaries in bullets; usually handles City Care claims" and glance at it before each meeting.

```mermaid
graph LR
  A["Conversation ends"] --> B["Extractor model: pull durable facts"]
  B --> C["Filter: allowed categories only"]
  C --> D["Memory store (text + embedding + owner)"]
  E["New question"] --> F["Embed question"] --> G["Search memories for this user"]
  D --> G --> H["Add top 3 memories to prompt"]
```

### 7.1 Extracting memories with structured output

```csharp
using System.ComponentModel;
using Microsoft.Extensions.AI;

public enum MemoryCategory { Preference, WorkContext }

public record MemoryItem(
    [property: Description("One short sentence, third person")] string Fact,
    MemoryCategory Category);

public record MemoryExtraction(List<MemoryItem> Items);

public sealed class MemoryExtractor(IChatClient chat)
{
    public async Task<List<MemoryItem>> ExtractAsync(IEnumerable<ChatMessage> conversation, CancellationToken ct)
    {
        string transcript = string.Join("\n",
            conversation.Where(m => m.Role == ChatRole.User).Select(m => $"User: {m.Text}"));

        var result = await chat.GetResponseAsync<MemoryExtraction>(
        [
            new(ChatRole.System,
                """
                Extract durable facts about how this claims officer likes to work.
                Allowed: formatting preferences, language preference, which hospitals/regions they handle.
                NOT allowed: anything about patients, diagnoses, claim amounts, health, or personal life.
                Return an empty list if nothing qualifies.
                """),
            new(ChatRole.User, transcript)
        ], cancellationToken: ct);

        return result.TryGetResult(out var r) ? r.Items : [];
    }
}
```

```text
Example output:
{ "items": [
  { "fact": "Prefers review notes as bullet points.", "category": "Preference" },
  { "fact": "Mostly handles claims from City Care hospital.", "category": "WorkContext" } ] }
```

### 7.2 Storing and retrieving memories

Use the same vector tools from "Vector Databases". Every record carries the owner ID and you **filter by owner before or during the search**.

```csharp
// Package: Microsoft.Extensions.VectorData.Abstractions (+ a connector, e.g. in-memory or SQL Server)
using Microsoft.Extensions.AI;
using Microsoft.Extensions.VectorData;

public class MemoryRecord
{
    [VectorStoreKey] public Guid Id { get; set; }
    [VectorStoreData(IsIndexed = true)] public string OwnerUserId { get; set; } = "";
    [VectorStoreData] public string Fact { get; set; } = "";
    [VectorStoreData] public DateTime CreatedUtc { get; set; }
    [VectorStoreVector(768)] public ReadOnlyMemory<float> Embedding { get; set; }
}

public sealed class LongTermMemory(
    VectorStoreCollection<Guid, MemoryRecord> collection,
    IEmbeddingGenerator<string, Embedding<float>> embedder)
{
    public async Task RememberAsync(string userId, string fact, CancellationToken ct)
    {
        var vector = await embedder.GenerateVectorAsync(fact, cancellationToken: ct);
        await collection.UpsertAsync(new MemoryRecord
        {
            Id = Guid.NewGuid(), OwnerUserId = userId, Fact = fact,
            CreatedUtc = DateTime.UtcNow, Embedding = vector
        }, ct);
    }

    public async Task<List<string>> RecallAsync(string userId, string question, int top, CancellationToken ct)
    {
        var vector = await embedder.GenerateVectorAsync(question, cancellationToken: ct);
        var results = collection.SearchAsync(vector, top,
            new VectorSearchOptions<MemoryRecord> { Filter = r => r.OwnerUserId == userId }, ct);

        var facts = new List<string>();
        await foreach (var r in results)
            if (r.Score is > 0.5) facts.Add(r.Record.Fact);     // threshold: tune with your data
        return facts;
    }
}
```

Attribute and method names in `Microsoft.Extensions.VectorData` changed across previews (`VectorStoreRecordKey` became `VectorStoreKey`, `VectorizedSearchAsync` became `SearchAsync`); check the current package version.

Adding memories to the prompt:

```text
System:
You are the Claims Assistant. Never decide claims.
Known preferences of this officer (may be outdated; the current request wins):
- Prefers review notes as bullet points.
- Mostly handles claims from City Care hospital.
```

**Rules for long-term memory**

- Show users what is remembered and let them edit or delete it ("Manage memory" screen).
- Label memories as possibly outdated; the current message always wins.
- Store small, specific facts, not whole conversations.
- Deduplicate: before saving, search for a very similar existing memory and update it.
- Never use memory as a source of truth for claim data; fetch claim facts live via tools.

## 8. What NOT to Remember

Every stored message is data you must secure, retain correctly, and delete on request. For PHI (protected health information: diagnoses, treatments, bills linked to a person), less is safer.

| Remember | Do not remember (long-term) |
| --- | --- |
| Formatting and language preferences | Diagnoses, procedures, medications |
| Which hospitals/regions an officer handles | Patient names, phone numbers, Aadhaar-like IDs |
| Open task references ("reviewing claim 1002") with expiry | Claim amounts and decisions (fetch live instead) |
| Feedback on answers | Passwords, tokens, keys pasted by mistake |
| | Anything a user asks you to forget |

**Retention rules (example policy, agree yours with compliance):**

- Conversation messages: 30 days after last activity, then hard delete (a nightly job using `ExpiresUtc`).
- Rolling summaries: deleted with the conversation.
- Long-term memories: until the user deletes them, reviewed yearly, never PHI.
- Audit log of AI actions (who asked, which model, which claim ID, prompt version): kept per your audit policy, without full prompt text.
- Mask or redact PHI before it is stored and before it is sent (see "Responsible AI & Privacy" and "Protecting Sensitive Data (PII & PHI)").

## 9. Memory in Semantic Kernel and Agent Framework

Agent frameworks wrap the same ideas:

- **Semantic Kernel** uses `ChatHistory` (a list of messages) and offers **history reducers** such as a truncating reducer and a summarising reducer (`ChatHistoryTruncationReducer`, `ChatHistorySummarizationReducer` at the time of writing; check the current version). Agents keep state in an **agent thread**.
- **Microsoft Agent Framework** (the successor direction for Semantic Kernel and AutoGen, in preview at the time of writing) has agent **threads** that hold conversation state, can be serialised and stored by you, and has pluggable context/memory providers that inject retrieved memories before each run. API names are still settling; check the docs.

Whatever framework you use, the questions on this page still apply: where is the thread stored, who owns it, how long is it kept, and how is it deleted.

## 10. Deleting a User's Data

Privacy laws (for example India's DPDP Act 2023 and GDPR) give people rights to have personal data erased, and your own retention policy requires deletion anyway. Plan for it from day one: memory spreads data into many places.

**Places a conversation can live**

1. `Conversations` and `Messages` tables (and their backups)
2. Redis active-session cache
3. Long-term memory vector store
4. Response cache (`UseDistributedCache`, see "Cost, Latency & Performance")
5. Logs and traces (if prompts were logged, see "Observability for AI Apps")
6. Provider-side storage (server-side threads, files, abuse-monitoring retention per their terms)
7. Evaluation datasets copied from production

```csharp
public sealed class UserAiDataEraser(
    ChatDb db, IDistributedCache cache,
    VectorStoreCollection<Guid, MemoryRecord> memories, ILogger<UserAiDataEraser> log)
{
    public async Task EraseAsync(string userId, CancellationToken ct)
    {
        var ids = await db.Conversations.Where(c => c.OwnerUserId == userId)
                                        .Select(c => c.ConversationId).ToListAsync(ct);

        foreach (var id in ids) await cache.RemoveAsync($"chat:{userId}:{id}", ct);

        await db.Conversations.Where(c => c.OwnerUserId == userId).ExecuteDeleteAsync(ct);  // cascades to Messages

        var memoryKeys = new List<Guid>();
        await foreach (var m in memories.GetAsync(r => r.OwnerUserId == userId, top: 10_000, cancellationToken: ct))
            memoryKeys.Add(m.Id);
        await memories.DeleteAsync(memoryKeys, ct);

        log.LogInformation("Erased AI data for user {UserHash}: {Count} conversations",
            Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(userId)))[..12], ids.Count);
    }
}
```

(The filtered `GetAsync` overload may differ by connector version; some connectors need a search with a filter instead.) Log *that* an erasure happened, not the content. Document how backups age out.

## 11. Testing Memory Behaviour

Memory bugs are subtle: the app "works" but forgets, leaks, or remembers too much. Test the deterministic parts with normal unit tests and the model-dependent parts with evals (see "Evaluating AI Apps").

```csharp
// Package: xunit
using Microsoft.Extensions.AI;
using Xunit;

public class HistoryTrimmerTests
{
    [Fact]
    public void SlidingWindow_keeps_system_and_never_starts_with_tool_result()
    {
        var history = new List<ChatMessage>
        {
            new(ChatRole.System, "sys"),
            new(ChatRole.User, "u1"), new(ChatRole.Assistant, "a1"),
            new(ChatRole.Tool, "tool result"), new(ChatRole.Assistant, "a2"),
            new(ChatRole.User, "u2"), new(ChatRole.Assistant, "a3")
        };

        var trimmed = HistoryTrimmer.SlidingWindow(history, keepLast: 4);

        Assert.Equal(ChatRole.System, trimmed[0].Role);
        Assert.NotEqual(ChatRole.Tool, trimmed[1].Role);
    }

    [Fact]
    public async Task Other_users_conversation_is_not_found()
    {
        var store = TestStores.WithConversation(owner: "user-a", out Guid id);
        await Assert.ThrowsAsync<KeyNotFoundException>(() => store.LoadAsync(id, "user-b", default));
    }
}
```

**What to test**

| Test | Type |
| --- | --- |
| Trimming keeps system message and valid tool pairs | Unit |
| Token budget never exceeded | Unit |
| User B cannot load or append to User A's conversation | Integration |
| Recall filter returns only the owner's memories | Integration |
| Erase removes rows, cache entries, memories | Integration |
| After 30 turns, the assistant still knows the claim ID from turn 2 (via summary) | Eval with a fake or real model |
| Extractor never stores PHI (run 50 PHI-heavy transcripts, assert zero PHI memories) | Eval |
| Client-sent fake "assistant" messages are ignored | Integration |

For deterministic tests, use a fake `IChatClient` that returns canned responses, so tests do not call a real model.

## 12. Practice

1. **Easy: Stateless proof.** Make two separate `GetResponseAsync` calls and show the model forgets your name; then fix it with a `List<ChatMessage>`.
   *Hint:* use `AddMessages(response)`. *Solution sketch:* section 2 code.
2. **Easy: Sliding window.** Implement `SlidingWindow` and write a test that it keeps the system message and the last 6 messages.
   *Hint:* separate system messages first. *Solution sketch:* section 3.1 plus a unit test.
3. **Medium: Token budget.** Add a `MaxInputTokens` setting to `appsettings.json` and apply `TokenBudget.Fit` in the chat endpoint. Log how many messages were dropped.
   *Hint:* bind options with `IOptions<ChatSettings>`. *Solution sketch:* inject options, call `Fit`, log `history.Count - kept.Count`.
4. **Medium: Persisted chat.** Create the `Conversations`/`Messages` tables with EF Core migrations and make the chat survive an API restart.
   *Hint:* store `ChatMessage` as JSON with `AIJsonUtilities.DefaultOptions`. *Solution sketch:* section 5.2.
5. **Hard: Rolling summary.** When a conversation exceeds 30 messages, summarise the older part into `Conversations.Summary` and set `SummaryUpToSeq`. Verify with a 40-turn scripted chat that the claim ID from turn 2 is still known.
   *Hint:* summarise incrementally: previous summary + new old messages. *Solution sketch:* section 3.3 with persistence.
6. **Hard: Memory with erase.** Add long-term preference memory with an allow-list of categories, a "Manage memory" endpoint, and an erase endpoint. Prove with tests that erase leaves nothing in SQL, Redis or the vector store.
   *Hint:* every record has `OwnerUserId`. *Solution sketch:* sections 7 and 10.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Models are stateless; "memory" is data your app stores and re-sends.
- Short-term memory is the message list; it is limited by context window, cost, latency and quality.
- Trim at user-message boundaries; never split a tool call from its result.
- Use token budgets plus summaries of older turns for long chats; keep full history in the database for audit.
- Load history on the server by ID; never trust history sent by the client.
- Every conversation and memory has an owner; check it in every query and every tool.
- Long-term memory is RAG over a user's own facts; restrict categories and never store PHI there.
- Know every place data lives so you can delete it.

**Cheat sheet**

```csharp
// Short-term memory
List<ChatMessage> history = [new(ChatRole.System, systemPrompt)];
history.Add(new(ChatRole.User, text));
var resp = await chat.GetResponseAsync(history, ct);
history.AddMessages(resp);                          // keeps tool calls/results too

// Trim
var toSend = TokenBudget.Fit(history, budget: 6000);         // newest first until budget
var compact = await summariser.CompactAsync(history, ct);    // summary + recent

// Persist (owner check in every query)
db.Conversations.Where(c => c.ConversationId == id && c.OwnerUserId == userId && !c.IsDeleted);
JsonSerializer.Serialize(message, AIJsonUtilities.DefaultOptions);

// Long-term memory
await memory.RememberAsync(userId, "Prefers bullet points.", ct);
var facts = await memory.RecallAsync(userId, question, top: 3, ct);   // filter by owner

// Retention
await db.Conversations.Where(c => c.ExpiresUtc < DateTime.UtcNow).ExecuteDeleteAsync(ct);
```

**Checklist**

- [ ] Explain why a second call forgets the first
- [ ] Keep and resend a `List<ChatMessage>` correctly, including tool messages
- [ ] Implement sliding window and token-budget trimming
- [ ] Summarise older turns with a cheap model
- [ ] Store conversations in SQL with an owner column and expiry
- [ ] Return 404 for other users' conversations
- [ ] Add long-term memory with an allow-list and owner filter
- [ ] List every place AI data is stored and implement erase
- [ ] Write unit tests for trimming and isolation

**Interview questions (short answers)**

1. **Do LLMs remember previous requests?** No. Each call is independent; the app re-sends history to create the illusion of memory.
2. **What is short-term memory in a chat app?** The list of recent messages sent with every request.
3. **Why not send the full history forever?** Context limits, rising cost per turn, slower responses, and lower quality on very long inputs.
4. **What is a sliding window?** Keeping only the system message and the last N messages.
5. **What is token budgeting?** Keeping as many recent messages as fit within a fixed input-token budget.
6. **How does summarisation help?** Older turns are replaced by a short model-written summary, keeping the gist at low cost.
7. **What can break when trimming history?** Splitting a tool call from its tool result, which many providers reject.
8. **Server-side vs client-side conversation storage?** Provider storage saves bandwidth but reduces control over retention, residency and portability.
9. **Why not accept history from the browser?** Users could inject fake assistant or system messages; load history server-side.
10. **How do you isolate users' chats?** Owner ID on every record, owner check in every query and tool, 404 for others' IDs, user-scoped cache keys.
11. **What is long-term memory?** Small durable facts stored with embeddings and retrieved per user, like RAG.
12. **What should you not remember?** PHI, identifiers, secrets, claim amounts and decisions; fetch live data via tools.
13. **How do you handle a deletion request?** Delete from database, caches, memory store, logs and evaluation sets, and check provider-side storage.
14. **How do you test memory?** Unit tests for trimming and isolation with a fake `IChatClient`; evals for recall over long chats and no-PHI extraction.
