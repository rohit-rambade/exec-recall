# Async Programming in APIs

Why ClaimsApi is async from controller to database, and how to do it correctly: the thread pool and scalability, async all the way down, `Task` vs `ValueTask`, `CancellationToken` flow, sync-over-async dangers, `ConfigureAwait`, parallel calls, DbContext thread safety, `IAsyncEnumerable<T>` streaming and fire-and-forget pitfalls. The C# basics are on the Tasks & TPL and async/await pages of the C# section.

## 1. Why Async Matters on the Server

ASP.NET Core runs each request on a **thread-pool thread**. A typical API request spends most of its time **waiting**: for SQL Server, for another HTTP service, for disk. The question is what the thread does while it waits.

- **Synchronous I/O:** the thread is blocked, doing nothing, but still owned by that request.
- **Asynchronous I/O:** at the `await`, the thread goes back to the pool and serves other requests. When the database responds, any free pool thread continues the method.

```mermaid
sequenceDiagram
    participant C as Client
    participant T1 as Pool thread 1
    participant DB as SQL Server
    participant T2 as Pool thread 2
    C->>T1: GET /api/claims/1002
    T1->>DB: await db.Claims...ToListAsync()
    Note over T1: Thread returned to pool,<br/>serves other requests
    DB-->>T2: Results ready (I/O completion)
    T2->>C: 200 OK (continuation runs on any free thread)
```

**Scalability, not speed.** Async does not make one request faster (it adds a tiny overhead). It lets the **same number of threads** serve many more concurrent requests, because no thread sits idle waiting on I/O.

| 1,000 concurrent requests, each waiting 200 ms on SQL | Sync | Async |
| --- | --- | --- |
| Threads needed | ~1,000 blocked threads | A handful (waiting costs no thread) |
| Memory | ~1 MB stack each, plus context switching | Small state machines on the heap |
| Behaviour under a burst | Pool grows slowly (thread injection ~1–2 per second after the minimum), requests queue, latency spikes, timeouts | Stable |

The slow thread injection is why blocking code fails suddenly under load (**thread-pool starvation**): everything looks fine at 50 requests per second and collapses at 500.

**CPU-bound work is different.** Async helps with I/O. Hashing, PDF generation or heavy calculations still use a thread; wrapping them in `Task.Run` inside a request just moves work to another pool thread and adds overhead. Keep CPU work short, or move it to a background worker/queue.

## 2. Async All the Way Down

Every layer that touches I/O should be async, from the controller to EF Core.

```csharp
// Controllers/ClaimsController.cs
[HttpGet("{id:int}")]
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
{
    var dto = await service.GetByIdAsync(id, ct);
    return dto is null ? NotFound() : Ok(dto);
}

// Services/ClaimService.cs
public async Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct) =>
    await db.Claims
        .AsNoTracking()
        .Where(c => c.ClaimId == id)
        .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                                  c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
        .FirstOrDefaultAsync(ct);

public async Task<ClaimDto> CreateAsync(CreateClaimRequest request, CancellationToken ct)
{
    var claim = new Claim { PolicyId = request.PolicyId, HospitalId = request.HospitalId,
                            ClaimDate = request.ClaimDate, Amount = request.Amount, Status = ClaimStatus.Pending };
    db.Claims.Add(claim);                 // Add is sync: no I/O
    await db.SaveChangesAsync(ct);        // I/O: async
    return (await GetByIdAsync(claim.ClaimId, ct))!;
}
```

Rules:

- Use the async EF Core methods: `ToListAsync`, `FirstOrDefaultAsync`, `SingleOrDefaultAsync`, `AnyAsync`, `CountAsync`, `FindAsync`, `SaveChangesAsync`, `ExecuteUpdateAsync`, `ExecuteDeleteAsync`.
- `Add`, `Remove`, `Where`, `Select` are not I/O and have no async version you need (`AddAsync` exists only for special value generators).
- Name async methods with the `Async` suffix; return `Task`/`Task<T>`.
- Never `async void` except for event handlers: exceptions crash the process and callers can't await it.
- If a method only passes a task through, you can return it directly instead of `async`/`await`, but keep `await` when there is a `using`, `try/catch`, or you want the method in the stack trace. When unsure, keep `async/await`.

## 3. Task vs ValueTask

| | `Task<T>` | `ValueTask<T>` |
| --- | --- | --- |
| Type | Reference type (allocates unless cached) | Struct wrapping a result or a task/`IValueTaskSource` |
| Await multiple times | Yes | **No**, await exactly once |
| `.Result` before completion | Blocks (bad, but defined) | Not allowed |
| `Task.WhenAll` | Directly | Call `.AsTask()` first |
| Best when | Default choice | Hot paths that **usually complete synchronously** (cache hits) |

```csharp
public interface IHospitalCache
{
    ValueTask<Hospital?> GetAsync(int id, CancellationToken ct);
}

public sealed class HospitalCache(ClaimsDbContext db, IMemoryCache cache) : IHospitalCache
{
    public ValueTask<Hospital?> GetAsync(int id, CancellationToken ct) =>
        cache.TryGetValue(id, out Hospital? h)
            ? ValueTask.FromResult(h)                              // no allocation
            : new ValueTask<Hospital?>(LoadAsync(id, ct));

    private async Task<Hospital?> LoadAsync(int id, CancellationToken ct)
    {
        var h = await db.Hospitals.FindAsync([id], ct);
        cache.Set(id, h, TimeSpan.FromMinutes(10));
        return h;
    }
}
```

Use `Task` for controllers and services by default. Framework examples of `ValueTask`: `IExceptionHandler.TryHandleAsync`, `IEndpointFilter.InvokeAsync`, `DbSet.FindAsync`, `Stream.ReadAsync`.

## 4. CancellationToken: From the Client to the Database

When a client disconnects or times out, `HttpContext.RequestAborted` is cancelled. If you pass that token down, EF Core cancels the SQL command, so the server stops working for nobody.

```mermaid
flowchart LR
    A[Client closes connection] --> B[HttpContext.RequestAborted cancelled]
    B --> C["Action parameter CancellationToken ct"]
    C --> D["ClaimService.GetPagedAsync(q, ct)"]
    D --> E["ToListAsync(ct): SqlCommand cancelled"]
    D --> F["HttpClient.GetAsync(url, ct): request aborted"]
```

- **Controllers and minimal APIs** bind a `CancellationToken` parameter to `HttpContext.RequestAborted` automatically.
- Pass it to **every** async call: EF Core, `HttpClient`, `Task.Delay`, `Channel.Reader.ReadAsync`.
- Cancellation throws `OperationCanceledException` (or `TaskCanceledException`). Let it propagate; don't log it as an error. The client is gone, so the response doesn't matter (log at Debug/Information, see the Error Handling page).
- **Don't** pass the request token to work that must finish even if the client leaves (for example, an audit write after `SaveChanges` succeeded): use `CancellationToken.None` or a background queue.

```csharp
public sealed class PolicyVerificationClient(HttpClient http)
{
    public async Task<bool> IsActiveAsync(string policyNo, CancellationToken ct)
    {
        using var response = await http.GetAsync($"/policies/{policyNo}/status", ct);
        response.EnsureSuccessStatusCode();
        var status = await response.Content.ReadFromJsonAsync<PolicyStatus>(ct);
        return status?.Active == true;
    }
}

// Combine the request token with a timeout
using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
cts.CancelAfter(TimeSpan.FromSeconds(5));
var active = await verifier.IsActiveAsync("POL-1001", cts.Token);
```

## 5. Sync-over-Async Dangers

**Sync-over-async** means blocking on a task: `.Result`, `.Wait()`, `.GetAwaiter().GetResult()`, `Task.WaitAll`.

```csharp
// BAD: blocks a pool thread for the whole database call
public ActionResult<ClaimDto> GetById(int id)
{
    var dto = service.GetByIdAsync(id, CancellationToken.None).Result;
    return dto is null ? NotFound() : Ok(dto);
}
```

What goes wrong:

| Problem | Explanation |
| --- | --- |
| **Thread-pool starvation** | Each blocked call holds one thread and the async work it waits for **also needs** a pool thread to complete. Under load, all threads are blocked waiting for continuations that can't get a thread. Requests queue, latency goes to seconds, health checks fail |
| **Deadlocks** | In classic ASP.NET (System.Web), WinForms and WPF, a `SynchronizationContext` makes the continuation wait for the blocked thread, a guaranteed deadlock. ASP.NET Core has **no** SynchronizationContext, so it doesn't deadlock this way, but starvation remains |
| **Exception wrapping** | `.Result`/`.Wait()` wrap failures in `AggregateException` |
| **Lost cancellation** | Code that blocks usually stops passing tokens |

Symptoms in production: CPU low, thread count steadily rising, requests timing out, `dotnet-counters` showing a growing **ThreadPool Queue Length**. Diagnose with `dotnet-counters monitor -n ClaimsApi` and `dotnet-stack` / a dump.

Fix: make the caller async. In places that are truly synchronous (a constructor, a sync interface you can't change), restructure: use a factory method, `IHostedService.StartAsync`, or lazy async initialization. Avoid `Task.Run(...).Result` "fixes"; they still block a thread.

## 6. ConfigureAwait(false)

`ConfigureAwait(false)` tells `await` not to resume on the captured `SynchronizationContext`.

- **ASP.NET Core app code:** there is no SynchronizationContext, so `ConfigureAwait(false)` has **no effect**. Don't clutter controllers and services with it.
- **General-purpose libraries** (NuGet packages that may run in WPF, WinForms or classic ASP.NET): keep using `ConfigureAwait(false)` to avoid deadlocks for callers that block.
- It is not a fix for sync-over-async in ASP.NET Core; the fix is not blocking.

## 7. Parallel Calls with Task.WhenAll

Independent I/O operations can run concurrently. Example: the claim summary page needs the claim (from SQL) and a fraud score and a policy status from two external services.

```csharp
public async Task<ClaimSummary> GetSummaryAsync(int id, CancellationToken ct)
{
    var claimTask  = service.GetByIdAsync(id, ct);              // SQL
    var fraudTask  = fraudClient.GetScoreAsync(id, ct);         // HTTP service A
    var policyTask = verifier.IsActiveAsync("POL-1001", ct);     // HTTP service B

    await Task.WhenAll(claimTask, fraudTask, policyTask);

    return new ClaimSummary(await claimTask, await fraudTask, await policyTask);
}
```

Total time ≈ the slowest call, not the sum. Notes:

- Start all tasks **before** awaiting any of them.
- If several fail, `await Task.WhenAll` throws the **first** exception; inspect each task (or the returned task's `Exception`) for all of them.
- Bound concurrency for large fan-outs (`Parallel.ForEachAsync` with `MaxDegreeOfParallelism`, or `SemaphoreSlim`) so you don't overwhelm the downstream service.
- **Don't** use `Parallel.For`/`Task.Run` in a request to parallelise CPU work for one user: it steals threads from other requests.

## 8. DbContext Is Not Thread-Safe

`DbContext` supports **one operation at a time**. Two concurrent queries on the same context throw:

```text
System.InvalidOperationException: A second operation was started on this context instance before
a previous operation completed. This is usually caused by different threads concurrently using
the same instance of DbContext.
```

```csharp
// BAD: both tasks use the same scoped ClaimsDbContext concurrently
var claimsTask = db.Claims.CountAsync(ct);
var hospitalsTask = db.Hospitals.CountAsync(ct);
await Task.WhenAll(claimsTask, hospitalsTask);   // throws
```

Options:

1. **Await sequentially** on the same context (simplest; often fast enough).
2. **Combine into one query** (for example a projection with two subqueries).
3. **Use `IDbContextFactory<ClaimsDbContext>`** to create a separate context per parallel operation:

```csharp
builder.Services.AddDbContextFactory<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));

public sealed class DashboardService(IDbContextFactory<ClaimsDbContext> factory)
{
    public async Task<(int Claims, int Hospitals)> CountsAsync(CancellationToken ct)
    {
        await using var db1 = await factory.CreateDbContextAsync(ct);
        await using var db2 = await factory.CreateDbContextAsync(ct);
        var claims = db1.Claims.CountAsync(ct);
        var hospitals = db2.Hospitals.CountAsync(ct);
        await Task.WhenAll(claims, hospitals);
        return (await claims, await hospitals);
    }
}
```

Also: never store a scoped `DbContext` in a singleton, and never use it from a fire-and-forget task (it is disposed when the request ends).

## 9. IAsyncEnumerable&lt;T&gt; Streaming Responses

For large exports, returning `IAsyncEnumerable<T>` lets System.Text.Json write each item as EF Core reads it, instead of buffering the whole list in memory.

```csharp
// Controller
[HttpGet("export")]
public IAsyncEnumerable<ClaimDto> Export(CancellationToken ct) =>
    db.Claims.AsNoTracking()
        .OrderBy(c => c.ClaimId)
        .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                                  c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
        .AsAsyncEnumerable();

// Minimal API
group.MapGet("/export", (ClaimsDbContext db) => db.Claims.AsNoTracking().Select(c => c.ClaimId).AsAsyncEnumerable());

// Your own async iterator
public async IAsyncEnumerable<ClaimDto> StreamPendingAsync([EnumeratorCancellation] CancellationToken ct = default)
{
    await foreach (var claim in db.Claims.AsNoTracking().Where(c => c.Status == ClaimStatus.Pending)
                                  .AsAsyncEnumerable().WithCancellation(ct))
    {
        yield return claim.ToDto();
    }
}
```

The response is still one JSON array (`[{...},{...}]`), written incrementally. Notes: the status code and headers are sent before the first item, so an error mid-stream can't become a 500 ProblemDetails (the connection is cut instead); the DbContext stays busy for the whole stream; clients that want item-by-item processing need a streaming JSON reader (or use NDJSON / Server-Sent Events, which `TypedResults.ServerSentEvents` supports in .NET 10).

## 10. Fire-and-Forget Pitfalls

Starting work and not awaiting it inside a request is a common bug:

```csharp
// BAD
[HttpPost("{id:int}/approve")]
public async Task<IActionResult> Approve(int id, ApproveClaimRequest req, CancellationToken ct)
{
    var dto = await service.ApproveAsync(id, req, ct);
    _ = emailService.SendApprovalEmailAsync(dto);   // not awaited
    return Ok(dto);
}
```

Problems: exceptions are unobserved and lost; scoped services (DbContext) captured by the task are **disposed** when the request ends; the work is lost if the app restarts; nothing limits how many run at once.

**Use a background service with a queue** instead:

```csharp
public sealed class ApprovalNotificationQueue
{
    private readonly Channel<int> _channel = Channel.CreateBounded<int>(1000);
    public ValueTask EnqueueAsync(int claimId, CancellationToken ct) => _channel.Writer.WriteAsync(claimId, ct);
    public IAsyncEnumerable<int> ReadAllAsync(CancellationToken ct) => _channel.Reader.ReadAllAsync(ct);
}

public sealed class ApprovalNotificationWorker(
    ApprovalNotificationQueue queue, IServiceScopeFactory scopes, ILogger<ApprovalNotificationWorker> logger)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var claimId in queue.ReadAllAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();          // fresh scope per item
                var email = scope.ServiceProvider.GetRequiredService<IEmailService>();
                await email.SendApprovalEmailAsync(claimId, stoppingToken);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                logger.LogError(ex, "Sending approval email for claim {ClaimId} failed", claimId);
            }
        }
    }
}

// Program.cs
builder.Services.AddSingleton<ApprovalNotificationQueue>();
builder.Services.AddHostedService<ApprovalNotificationWorker>();

// Controller
await queue.EnqueueAsync(dto.ClaimId, ct);
```

An in-memory queue is still lost on restart. For work that must not be lost, store it durably (an outbox table, Azure Service Bus, RabbitMQ, Hangfire). See the Background Services page.

## 11. Common Mistakes

| Mistake | Why it's bad | Fix |
| --- | --- | --- |
| `.Result` / `.Wait()` / `GetAwaiter().GetResult()` | Thread-pool starvation; deadlocks elsewhere | `await` all the way up |
| `async void` methods | Unobservable exceptions crash the process | Return `Task` |
| Sync EF Core calls (`ToList`, `SaveChanges`) in requests | Block threads during I/O | `ToListAsync`, `SaveChangesAsync` |
| Not passing `CancellationToken` | Work continues after the client left | Accept `ct` and pass it everywhere |
| `Task.Run` around I/O or in controllers | Wastes a pool thread, no scalability gain | Call the async API directly |
| Parallel queries on one `DbContext` | `InvalidOperationException` | Sequential awaits or `IDbContextFactory` |
| Fire-and-forget with scoped services | Disposed context, lost exceptions | `BackgroundService` + queue |
| Awaiting a `ValueTask` twice | Undefined behaviour | Await once or `.AsTask()` |
| `ConfigureAwait(false)` everywhere in app code | Noise; no effect in ASP.NET Core | Use only in reusable libraries |
| Awaiting in a loop when calls are independent | Total time = sum | Start tasks, `Task.WhenAll` (bounded) |
| Catching `OperationCanceledException` as an error | Noisy logs, false alerts | Let it propagate; log at low level |
| `async` lambda passed to `List.ForEach` / `Parallel.ForEach` | Becomes `async void` | `foreach` + `await`, or `Parallel.ForEachAsync` |

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Async on the server improves scalability (threads freed during I/O), not single-request speed.
- Thread-pool starvation from blocking code is the classic production failure under load.
- Be async from controller to EF Core; use the `...Async` EF methods.
- Accept a `CancellationToken` in every action/handler and pass it down; it's bound to `HttpContext.RequestAborted`.
- ASP.NET Core has no SynchronizationContext: no classic deadlock, no need for `ConfigureAwait(false)` in app code, but blocking still starves the pool.
- `Task` by default; `ValueTask` for hot paths that often complete synchronously, awaited once.
- `Task.WhenAll` for independent I/O, never on the same `DbContext`.
- `IAsyncEnumerable<T>` streams large results without buffering.
- Don't fire-and-forget; use a `BackgroundService` and a queue (durable for important work).

**Cheat sheet**

```csharp
// Controller / minimal API: token is bound to HttpContext.RequestAborted
public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
    => await service.GetByIdAsync(id, ct) is { } dto ? dto : NotFound();

// EF Core
await db.Claims.AsNoTracking().Where(...).ToListAsync(ct);
await db.SaveChangesAsync(ct);

// Timeout + request token
using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
cts.CancelAfter(TimeSpan.FromSeconds(5));

// Parallel independent I/O
var a = clientA.GetAsync(ct); var b = clientB.GetAsync(ct);
await Task.WhenAll(a, b);

// Separate contexts for parallel DB work
builder.Services.AddDbContextFactory<ClaimsDbContext>(...);
await using var db1 = await factory.CreateDbContextAsync(ct);

// Streaming
public IAsyncEnumerable<ClaimDto> Export(CancellationToken ct) => query.AsAsyncEnumerable();

// Background work
builder.Services.AddHostedService<ApprovalNotificationWorker>();
```

**Checklist**

- [ ] Explain thread-pool starvation and how async avoids it
- [ ] Make a controller → service → EF Core path fully async
- [ ] Add `CancellationToken` to every action and pass it into EF Core and HttpClient
- [ ] Find and remove `.Result`/`.Wait()` calls; check with `dotnet-counters`
- [ ] Explain why `ConfigureAwait(false)` is unnecessary in ASP.NET Core app code
- [ ] Use `Task.WhenAll` for two independent HTTP calls
- [ ] Reproduce the "second operation started on this context" error and fix it with `IDbContextFactory`
- [ ] Stream an export with `IAsyncEnumerable<ClaimDto>`
- [ ] Replace a fire-and-forget email with a queued `BackgroundService`

**Interview questions (short answers)**

1. **Why use async in a Web API?** I/O waits don't hold threads, so the same thread pool serves far more concurrent requests.
2. **Does async make a request faster?** No; it improves throughput and scalability, with a small per-call overhead.
3. **What is thread-pool starvation?** All pool threads are blocked (often by sync-over-async), new work queues, and the pool grows too slowly, so latency explodes.
4. **Why can `.Result` deadlock?** With a SynchronizationContext (classic ASP.NET, UI apps), the continuation needs the blocked thread; ASP.NET Core has none, so it starves rather than deadlocks.
5. **Do you need `ConfigureAwait(false)` in ASP.NET Core?** Not in application code; it matters in general-purpose libraries.
6. **Task vs ValueTask?** Task is the default reference type; ValueTask avoids allocations when results are often synchronous, but must be awaited only once.
7. **Where does the action's CancellationToken come from?** It's bound to `HttpContext.RequestAborted`, cancelled when the client disconnects.
8. **What happens if you don't pass the token to EF Core?** The SQL query keeps running after the client has gone, wasting server and database resources.
9. **How do you run two independent calls concurrently?** Start both tasks, then `await Task.WhenAll(...)`.
10. **Can you run two queries in parallel on one DbContext?** No; it isn't thread-safe. Use separate contexts via `IDbContextFactory` or await sequentially.
11. **What does returning `IAsyncEnumerable<T>` do?** Streams items to the JSON response as they're produced instead of buffering the whole collection.
12. **Why is fire-and-forget dangerous in a request?** Exceptions are lost, scoped services get disposed, and work is lost on restart; use a background service and queue.
13. **Why avoid `async void`?** Callers can't await it and exceptions crash the process.
14. **Should you use `Task.Run` in a controller?** No; it just moves work to another pool thread. Use real async I/O; offload long CPU work to background processing.
15. **How do you add a timeout to an outgoing call?** Create a linked `CancellationTokenSource` from the request token and call `CancelAfter`.
