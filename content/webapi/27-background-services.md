# Background Services

Not all work belongs inside an HTTP request. This page covers hosted services in ASP.NET Core: `IHostedService` vs `BackgroundService`, their lifecycle and graceful shutdown, using scoped services like `ClaimsDbContext` from a singleton, periodic jobs with `PeriodicTimer`, background queues with `System.Threading.Channels`, exception handling, and when to reach for Hangfire, Quartz.NET or Azure Functions instead.

## 1. Why Background Work

| Situation in ClaimsApi | Why not in the request |
| --- | --- |
| Auto-reject Pending claims older than 90 days | Nobody calls an endpoint for it; it must run on a schedule |
| Send a daily claim summary email to each hospital | Scheduled, slow (SMTP), many recipients |
| Generate a PDF settlement letter after approval | Slow; the officer shouldn't wait 10 seconds for the 204 |
| Notify the hospital network API when a claim is settled | External API may be slow or down; retry without blocking the user |
| Warm the hospital cache at startup | Before traffic arrives |

Background services run inside the same process as the API (the **Generic Host** hosts both Kestrel and your services).

## 2. `IHostedService` vs `BackgroundService`

```csharp
public interface IHostedService
{
    Task StartAsync(CancellationToken cancellationToken);
    Task StopAsync(CancellationToken cancellationToken);
}
```

`BackgroundService` is an abstract base class implementing `IHostedService` for the common "long-running loop" case. You override one method:

```csharp
public abstract class BackgroundService : IHostedService, IDisposable
{
    protected abstract Task ExecuteAsync(CancellationToken stoppingToken);
    // StartAsync calls ExecuteAsync; StopAsync cancels stoppingToken and waits for ExecuteAsync to finish
}
```

| | `IHostedService` | `BackgroundService` |
| --- | --- | --- |
| What you implement | `StartAsync` + `StopAsync` | `ExecuteAsync(stoppingToken)` |
| Best for | Short startup/shutdown work (warm a cache, register with a service registry), or wrapping something with its own start/stop (a timer, a message consumer client) | Long-running loops: polling, queues, periodic jobs |
| Blocking startup | `StartAsync` blocks host startup until it returns | Up to .NET 9: startup continues once `ExecuteAsync` hits its first real `await`. .NET 10: `ExecuteAsync` runs entirely in the background |
| Cancellation | You manage it | `stoppingToken` is cancelled on shutdown |

Register either with:

```csharp
builder.Services.AddHostedService<ClaimAutoRejectService>();
```

`AddHostedService` registers the service as a **singleton**.

**Minimal `IHostedService`: cache warm-up**

```csharp
namespace ClaimsApi.Services;

public sealed class HospitalCacheWarmup(IServiceScopeFactory scopeFactory, ILogger<HospitalCacheWarmup> logger)
    : IHostedService
{
    public async Task StartAsync(CancellationToken cancellationToken)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var hospitals = scope.ServiceProvider.GetRequiredService<HospitalService>();
        var list = await hospitals.GetAllAsync(cancellationToken);
        logger.LogInformation("Warmed hospital cache with {Count} hospitals", list.Count);
    }

    public Task StopAsync(CancellationToken cancellationToken) => Task.CompletedTask;
}
```

## 3. Lifecycle and Graceful Shutdown

```mermaid
sequenceDiagram
    participant H as Host
    participant S as Hosted services (in registration order)
    participant K as Kestrel
    H->>S: StartAsync (each, in order)
    H->>K: Start listening
    Note over H,K: App running
    H->>H: SIGTERM / Ctrl+C / StopApplication()
    H->>K: Stop accepting, drain in-flight requests
    H->>S: StopAsync (reverse order), stoppingToken cancelled
    S-->>H: ExecuteAsync loops exit
    H->>H: Dispose services, exit
```

Key points:

- Hosted services start **in registration order** and stop in **reverse** order.
- In recent .NET versions, hosted services start **before** the server begins accepting requests. `IHostedLifecycleService` (.NET 8+) adds `StartingAsync`, `StartedAsync`, `StoppingAsync`, `StoppedAsync` hooks for finer control.
- `HostOptions.ServicesStartConcurrently` / `ServicesStopConcurrently` (.NET 8+) let services start/stop in parallel.
- **Do not block in `ExecuteAsync` before the first `await`.** Up to .NET 9, the synchronous part of `ExecuteAsync` runs inside `StartAsync`, so blocking work there delays startup of everything else. .NET 10 changed `BackgroundService` to run the whole of `ExecuteAsync` as a background task (listed as a breaking change), which removes this trap; keeping setup async (or starting with `await Task.Yield();`) is still the safe habit across versions.
- `IHostApplicationLifetime` exposes `ApplicationStarted`, `ApplicationStopping`, `ApplicationStopped` tokens and `StopApplication()`.

**Shutdown timeout**

On shutdown, the host gives `StopAsync` calls a limited time to finish (`HostOptions.ShutdownTimeout`). The default was 5 seconds and became **30 seconds in .NET 8**. After the timeout, remaining work is abandoned.

```csharp
builder.Services.Configure<HostOptions>(o =>
{
    o.ShutdownTimeout = TimeSpan.FromSeconds(45);
});
```

Containers matter too: Kubernetes sends SIGTERM and waits `terminationGracePeriodSeconds` (default 30) before SIGKILL. Keep `ShutdownTimeout` below that, and design jobs so an interrupted run can safely run again (idempotent).

## 4. Using Scoped Services (DbContext) from a Background Service

A hosted service is a singleton. `ClaimsDbContext` is scoped. Injecting it directly into the constructor fails (in Development, scope validation throws "Cannot consume scoped service ... from singleton"), and even if it didn't, one DbContext living forever is a bug (not thread-safe, grows its change tracker, holds a stale connection).

**Fix:** inject `IServiceScopeFactory` and create a scope **per unit of work** (each loop iteration, each queue item).

```csharp
public sealed class SomeWorker(IServiceScopeFactory scopeFactory) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            await using (var scope = scopeFactory.CreateAsyncScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
                // ... use db for this iteration only
            }
            await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken);
        }
    }
}
```

Alternatives: `IDbContextFactory<ClaimsDbContext>` (register with `AddDbContextFactory`) gives you a fresh context without a DI scope, but other scoped services (e.g. `IClaimService`) still need a scope.

There is no `HttpContext` in background code. Anything that reads the current user must get the user id passed in explicitly.

## 5. A Periodic Job with `PeriodicTimer`

**Job:** every night, auto-reject Pending claims whose `ClaimDate` is more than 90 days old.

`PeriodicTimer` (.NET 6+) is an async-friendly timer: `await timer.WaitForNextTickAsync(ct)`. Unlike `System.Threading.Timer`, ticks never overlap — the next wait starts only after your work finishes.

```csharp
namespace ClaimsApi.Services;

public sealed class ClaimAutoRejectOptions
{
    public TimeSpan Interval { get; set; } = TimeSpan.FromHours(24);
    public int MaxPendingDays { get; set; } = 90;
    public bool Enabled { get; set; } = true;
}

public sealed class ClaimAutoRejectService(
    IServiceScopeFactory scopeFactory,
    IOptions<ClaimAutoRejectOptions> options,
    TimeProvider timeProvider,
    ILogger<ClaimAutoRejectService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        var opts = options.Value;
        if (!opts.Enabled) return;

        using var timer = new PeriodicTimer(opts.Interval, timeProvider);

        do
        {
            try
            {
                await RunOnceAsync(opts.MaxPendingDays, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;                                   // shutting down
            }
            catch (Exception ex)
            {
                // Log and keep going: one failed run must not kill the service
                logger.LogError(ex, "Auto-reject run failed");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }

    private async Task RunOnceAsync(int maxPendingDays, CancellationToken ct)
    {
        await using var scope = scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();

        var today = DateOnly.FromDateTime(timeProvider.GetUtcNow().UtcDateTime);
        var cutoff = today.AddDays(-maxPendingDays);

        var rejected = await db.Claims
            .Where(c => c.Status == ClaimStatus.Pending && c.ClaimDate < cutoff)
            .ExecuteUpdateAsync(s => s
                .SetProperty(c => c.Status, ClaimStatus.Rejected)
                .SetProperty(c => c.ApprovedAmount, 0m), ct);

        logger.LogInformation("Auto-rejected {Count} pending claims older than {Cutoff}", rejected, cutoff);
    }
}
```

```csharp
builder.Services.Configure<ClaimAutoRejectOptions>(builder.Configuration.GetSection("ClaimAutoReject"));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHostedService<ClaimAutoRejectService>();
```

```json
"ClaimAutoReject": { "Interval": "1.00:00:00", "MaxPendingDays": 90, "Enabled": true }
```

Notes:

- `ExecuteUpdateAsync` (EF Core 7+) does the update in one SQL statement, idempotent and fast. Re-running it after a crash is harmless.
- The `do ... while` runs once at startup, then every interval. To run at a fixed time of day (02:00), compute the delay until the next 02:00 and `Task.Delay` it, or use Quartz.NET/Hangfire cron schedules.
- `TimeProvider` (.NET 8+) makes the job testable with `FakeTimeProvider` (package `Microsoft.Extensions.TimeProvider.Testing`).
- **Multiple instances:** with 3 API instances, this job runs 3 times. Here it's harmless (idempotent), but for emails it would send 3 summaries. Use a distributed lock (SQL `sp_getapplock`, Redis), run the job in a single dedicated worker, or use a scheduler with clustering (Hangfire, Quartz).

**Daily summary variant (sketch):**

```csharp
var summary = await db.Claims
    .Where(c => c.ClaimDate == yesterday)
    .GroupBy(c => c.Hospital!.Name)
    .Select(g => new { Hospital = g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount) })
    .ToListAsync(ct);
foreach (var row in summary)
    await emailSender.SendAsync(/* hospital contact */, $"Claims for {yesterday}", Format(row), ct);
```

## 6. A Background Queue with `System.Threading.Channels`

**Job:** when a claim is approved, generate a settlement letter and notify the hospital network. The approve endpoint should return immediately.

A `Channel<T>` is a thread-safe, async producer/consumer queue. The API **writes** (produces); a `BackgroundService` **reads** (consumes).

```mermaid
flowchart LR
    A[POST /api/claims/1007/approve] -->|WriteAsync| Q[(Channel&lt;ClaimApprovedWorkItem&gt;<br/>bounded 1000)]
    Q -->|ReadAllAsync| W[ClaimNotificationWorker]
    W --> L[Generate letter]
    W --> N[Notify hospital API]
```

```csharp
namespace ClaimsApi.Services;

public record ClaimApprovedWorkItem(int ClaimId, decimal ApprovedAmount, string ApprovedBy);

public interface IClaimWorkQueue
{
    ValueTask EnqueueAsync(ClaimApprovedWorkItem item, CancellationToken ct = default);
    IAsyncEnumerable<ClaimApprovedWorkItem> ReadAllAsync(CancellationToken ct);
}

public sealed class ClaimWorkQueue : IClaimWorkQueue
{
    private readonly Channel<ClaimApprovedWorkItem> _channel =
        Channel.CreateBounded<ClaimApprovedWorkItem>(new BoundedChannelOptions(1000)
        {
            FullMode = BoundedChannelFullMode.Wait,   // back-pressure: producers wait when full
            SingleReader = true,
            SingleWriter = false
        });

    public ValueTask EnqueueAsync(ClaimApprovedWorkItem item, CancellationToken ct = default)
        => _channel.Writer.WriteAsync(item, ct);

    public IAsyncEnumerable<ClaimApprovedWorkItem> ReadAllAsync(CancellationToken ct)
        => _channel.Reader.ReadAllAsync(ct);
}
```

**Producer** (endpoint):

```csharp
[HttpPost("{id:int}/approve")]
[Authorize(Policy = "CanApproveClaims")]
public async Task<IActionResult> Approve(int id, ApproveClaimRequest req,
    IClaimWorkQueue queue, CancellationToken ct)
{
    await claims.ApproveAsync(id, req, ct);                          // DB commit first
    await queue.EnqueueAsync(new ClaimApprovedWorkItem(id, req.ApprovedAmount, User.Identity!.Name!), ct);
    return Accepted();                                               // or NoContent()
}
```

**Consumer:**

```csharp
public sealed class ClaimNotificationWorker(
    IClaimWorkQueue queue,
    IServiceScopeFactory scopeFactory,
    ILogger<ClaimNotificationWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var item in queue.ReadAllAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var letters = scope.ServiceProvider.GetRequiredService<ISettlementLetterService>();
                var network = scope.ServiceProvider.GetRequiredService<HospitalDirectoryClient>();

                await letters.GenerateAsync(item.ClaimId, stoppingToken);
                await network.NotifyClaimApprovedAsync(item.ClaimId, item.ApprovedAmount, stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to process approval for claim {ClaimId}", item.ClaimId);
                // Options: retry with backoff, write to a dead-letter table, raise an alert
            }
        }
    }
}
```

```csharp
builder.Services.AddSingleton<IClaimWorkQueue, ClaimWorkQueue>();
builder.Services.AddHostedService<ClaimNotificationWorker>();
```

| Channel option | Meaning |
| --- | --- |
| `CreateUnbounded` | No limit — risk of unbounded memory growth under load |
| `CreateBounded(n)` | Max n items; `FullMode` decides: `Wait` (back-pressure), `DropOldest`, `DropNewest`, `DropWrite` |
| `SingleReader`/`SingleWriter` | Optimisation hints |

**The big limitation:** an in-memory channel is **lost on crash or restart**, and it isn't shared between instances. For work that must not be lost (notifications that drive payments), use a durable queue: the **outbox pattern** (write a row to an `Outbox` table in the same transaction as the approval, a background service publishes it), Azure Service Bus, RabbitMQ, or Hangfire.

To process several items in parallel, run multiple readers (`Parallel.ForEachAsync(queue.ReadAllAsync(ct), new ParallelOptions { MaxDegreeOfParallelism = 4, CancellationToken = ct }, ...)`), each with its own scope.

## 7. Exception Handling in Background Services

**What happens if `ExecuteAsync` throws?**

- In .NET 6+, the default `HostOptions.BackgroundServiceExceptionBehavior` is **`StopHost`**: an unhandled exception from `ExecuteAsync` is logged and the **whole application stops** — the API goes down with it.
- In .NET 5 and earlier, the exception was effectively swallowed and the service silently stopped running while the API kept going.
- You can choose `Ignore` to keep the host running, but then the failed service is dead until restart.

```csharp
builder.Services.Configure<HostOptions>(o =>
{
    o.BackgroundServiceExceptionBehavior = BackgroundServiceExceptionBehavior.Ignore;  // not recommended as a fix
});
```

The right approach: **catch exceptions inside the loop**, log them, and continue (or back off). Let only truly fatal problems escape.

| Exception location | Effect (default) |
| --- | --- |
| In `ExecuteAsync`, before first `await` (synchronous part) | Up to .NET 9: thrown from `StartAsync`, host fails to start. .NET 10: treated like any other `ExecuteAsync` exception |
| In `ExecuteAsync`, after first `await`, unhandled | Logged; host stops (`StopHost`) |
| In `StartAsync` of an `IHostedService` | Host fails to start |
| Caught inside the loop | Service keeps running |

Other tips:

- Treat `OperationCanceledException` during shutdown as normal, not an error.
- Add retry with exponential backoff for transient failures (DB, network); see the Calling Other APIs page for Polly-based resilience.
- Expose health: a health check that reports the last successful run time of each job (`IHealthCheck` reading a singleton status object).
- Use structured logs with the job name and item id so failures are traceable.

## 8. When to Use Hangfire, Quartz.NET or Azure Functions

`BackgroundService` is great for simple, in-process work. It lacks persistence, retries, dashboards, cron schedules and cluster coordination.

| Option | What it is | Strengths | Consider when |
| --- | --- | --- | --- |
| **`BackgroundService` + `PeriodicTimer`** | Built-in | No dependencies, simple | Simple intervals, idempotent jobs, single instance or lock |
| **`BackgroundService` + Channels** | Built-in | Fast in-memory queue, back-pressure | Fire-and-forget work that can be lost on crash |
| **Hangfire** | Job library with persistent storage (SQL Server, Redis) and dashboard | Persistent jobs, automatic retries, cron, delayed jobs, dashboard, works across instances | Jobs must survive restarts; ops wants a UI; you already have SQL Server |
| **Quartz.NET** | Scheduling library | Rich cron/calendars, clustering with a DB job store, misfire handling | Complex schedules ("last business day of the month at 18:00") |
| **Azure Functions / AWS Lambda** | Serverless | Scales independently, timer and queue triggers, pay per use | Work is independent of the API, bursty, or needs separate scaling/deployment |
| **Message broker** (Service Bus, RabbitMQ) + worker service | Durable queue + separate `dotnet new worker` app | Durability, scaling consumers, decoupling | Critical async work between services |

```csharp
// Hangfire sketch
builder.Services.AddHangfire(c => c.UseSqlServerStorage(builder.Configuration.GetConnectionString("ClaimsDb")));
builder.Services.AddHangfireServer();

RecurringJob.AddOrUpdate<ClaimAutoRejectJob>("auto-reject", j => j.RunAsync(CancellationToken.None), Cron.Daily(2));
BackgroundJob.Enqueue<SettlementLetterJob>(j => j.GenerateAsync(1007, CancellationToken.None));
```

A separate **Worker Service** project (`dotnet new worker`) uses the same `BackgroundService` model without a web server. Moving heavy jobs out of the API process means a bad job can't take the API down and each can scale independently.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `IHostedService` = `StartAsync`/`StopAsync`; `BackgroundService` = override `ExecuteAsync(stoppingToken)` for loops.
- Hosted services are singletons; create a scope per unit of work with `IServiceScopeFactory` to use `DbContext`.
- Don't block before the first `await` in `ExecuteAsync`; it delays startup.
- On shutdown `stoppingToken` is cancelled; you have `HostOptions.ShutdownTimeout` (30 s default since .NET 8) to finish.
- `PeriodicTimer` gives non-overlapping async ticks; combine with `TimeProvider` for testability.
- `Channel<T>` gives an in-memory producer/consumer queue; use bounded channels for back-pressure.
- In-memory queues and timers are lost on restart and run per instance: design idempotent jobs, use locks or durable queues.
- Since .NET 6 an unhandled exception in a `BackgroundService` stops the host by default; catch and log inside the loop.
- Use Hangfire/Quartz/Functions/a broker when you need persistence, retries, dashboards, cron or independent scaling.

**Cheat sheet**

```csharp
public sealed class Job(IServiceScopeFactory sf, ILogger<Job> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(24));
        do
        {
            try
            {
                await using var scope = sf.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
                await db.Claims.Where(c => c.Status == ClaimStatus.Pending && c.ClaimDate < cutoff)
                    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Rejected), ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { break; }
            catch (Exception ex) { log.LogError(ex, "Job failed"); }
        } while (await timer.WaitForNextTickAsync(ct));
    }
}
builder.Services.AddHostedService<Job>();
builder.Services.Configure<HostOptions>(o => o.ShutdownTimeout = TimeSpan.FromSeconds(30));

var ch = Channel.CreateBounded<WorkItem>(new BoundedChannelOptions(1000) { FullMode = BoundedChannelFullMode.Wait });
await ch.Writer.WriteAsync(item, ct);
await foreach (var item in ch.Reader.ReadAllAsync(ct)) { /* scope per item */ }
```

**Checklist**

- [ ] Explain `IHostedService` vs `BackgroundService` and when to use each
- [ ] Describe startup order, shutdown order and the shutdown timeout
- [ ] Use `IServiceScopeFactory` to consume `ClaimsDbContext` safely
- [ ] Write a `PeriodicTimer` job that auto-rejects stale Pending claims
- [ ] Build a bounded `Channel<T>` queue with an API producer and a worker consumer
- [ ] Handle exceptions and cancellation so the host doesn't stop unexpectedly
- [ ] Make jobs idempotent and safe on multiple instances
- [ ] Choose between built-in services, Hangfire, Quartz.NET, Azure Functions and a message broker

**Interview questions (short answers)**

1. **What is a hosted service?** A class implementing `IHostedService` that the Generic Host starts and stops with the application.
2. **`IHostedService` vs `BackgroundService`?** `IHostedService` has `StartAsync`/`StopAsync`; `BackgroundService` implements it and gives you `ExecuteAsync` for long-running loops with a stopping token.
3. **What lifetime do hosted services have?** Singleton.
4. **How do you use a DbContext in a background service?** Inject `IServiceScopeFactory`, create a scope per unit of work, and resolve the DbContext from it (or use `IDbContextFactory`).
5. **What happens if `ExecuteAsync` throws an unhandled exception?** Since .NET 6 the default `BackgroundServiceExceptionBehavior.StopHost` logs it and stops the application.
6. **What is `HostOptions.ShutdownTimeout`?** How long the host waits for hosted services to stop gracefully; 30 seconds by default since .NET 8 (5 seconds before).
7. **Why use `PeriodicTimer` over `System.Threading.Timer`?** It's async-friendly, supports cancellation, and ticks don't overlap because you await each one.
8. **What is `Channel<T>`?** A thread-safe async producer/consumer queue in `System.Threading.Channels`.
9. **Bounded vs unbounded channel?** Bounded caps capacity and applies back-pressure or drops items; unbounded can grow without limit.
10. **What is the risk of an in-memory background queue?** Items are lost if the process crashes or restarts, and queues aren't shared across instances.
11. **How do you stop a scheduled job running on every instance?** Use a distributed lock, a single dedicated worker, or a clustered scheduler like Hangfire or Quartz.NET.
12. **Why shouldn't you block in `ExecuteAsync` before the first await?** Up to .NET 9 the synchronous part runs during startup and delays the host and other services; .NET 10 runs `ExecuteAsync` fully in the background, but async setup remains good practice.
13. **When would you use Hangfire?** When jobs must persist across restarts, need retries, cron schedules and a dashboard, especially across multiple instances.
14. **What is the outbox pattern?** Writing an outgoing message to a database table in the same transaction as the business change, then publishing it from a background process, so messages aren't lost.
