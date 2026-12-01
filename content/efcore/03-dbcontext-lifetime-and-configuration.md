# DbContext Lifetime & Configuration

How long a `DbContext` should live and why, how to register it (`AddDbContext`, `AddDbContextPool`, `AddDbContextFactory`), where configuration belongs (`OnConfiguring` vs DI), the most useful `DbContextOptionsBuilder` settings, and working with several contexts.

## 1. DbContext Is a Unit of Work

A `DbContext` instance represents **one session with the database** for one logical operation: load some entities, change them, save once.

```csharp
await using var db = new ClaimsDbContext(options);           // 1. start the unit of work

var claim = await db.Claims.FirstAsync(c => c.ClaimId == 1007);   // 2. load (tracked)
claim.Status = ClaimStatus.Approved;                          // 3. change in memory
claim.ApprovedAmount = 15000;

await db.SaveChangesAsync();                                  // 4. commit all changes in one transaction
                                                              // 5. dispose: tracker and connection released
```

What one instance holds:

| Inside the context | Consequence |
| --- | --- |
| Change tracker (identity map + snapshots of every tracked entity) | Grows with every tracking query; stale after other users change data |
| A database connection (opened and closed per operation by default) | Returned to the ADO.NET pool when idle; held open only during a transaction |
| Current transaction (if any) | Must finish before the context is reused for something else |
| Internal query/command state | Only one operation can run at a time |

The model, compiled query cache and internal services are **not** per-instance: they are built once per context type and shared, which is why creating a context is cheap.

## 2. Short-Lived and Not Thread-Safe

**Short-lived.** Create a context, do the work, dispose it. Long-lived contexts cause:

- **Memory growth:** every tracked entity stays in the tracker until disposal.
- **Stale data:** a tracking query returns the already-tracked instance for a key; it does not overwrite your in-memory values with newer database values.
- **Slow `SaveChanges`:** `DetectChanges` scans every tracked entity.
- **Broken state after a failure:** a failed `SaveChanges` leaves entities in Added/Modified state, ready to fail again.

**Not thread-safe.** A context must not be used by two operations at the same time. This fails:

```csharp
// WRONG: two queries in flight on the same context
var pendingTask = db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToListAsync();
var settledTask = db.Claims.Where(c => c.Status == ClaimStatus.Settled).ToListAsync();
await Task.WhenAll(pendingTask, settledTask);
```

```text
System.InvalidOperationException: A second operation was started on this context instance before a
previous operation completed. This is usually caused by different threads concurrently using the same
instance of DbContext. For more information on how to avoid threading issues with DbContext, see
https://go.microsoft.com/fwlink/?linkid=2097913.
```

Fixes, in order of preference:

```csharp
// 1. Just await each call (sequential): usually fast enough
var pending = await db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToListAsync();   // 1002, 1007
var settled = await db.Claims.Where(c => c.Status == ClaimStatus.Settled).ToListAsync();   // 1001, 1005, 1006

// 2. One query instead of two
var byStatus = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending || c.Status == ClaimStatus.Settled)
    .ToListAsync();                                                                          // 5 claims

// 3. Truly parallel: one context per task, from a factory (section 5)
```

**Common ways to hit the error by accident:** forgetting an `await`; `async void` event handlers; `Parallel.ForEach` over a shared context; a singleton service holding a context; Blazor Server components sharing a scoped context across events.

## 3. Scoped Lifetime in ASP.NET Core

`AddDbContext` registers the context (and its options) as **scoped**: one instance per HTTP request, disposed when the request ends. That matches the unit-of-work idea exactly.

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));

builder.Services.AddScoped<IClaimService, ClaimService>();   // scoped: same lifetime as the context
```

```mermaid
flowchart LR
    R1["Request 1"] --> S1["DI scope 1"] --> C1["ClaimsDbContext #1"]
    R2["Request 2"] --> S2["DI scope 2"] --> C2["ClaimsDbContext #2"]
    C1 --> P[("ADO.NET connection pool")]
    C2 --> P
    P --> DB[("TechNotesDb")]
```

**Lifetime rules**

| Consumer | Can inject `ClaimsDbContext`? | Why |
| --- | --- | --- |
| Controller, minimal API endpoint | Yes | Created per request |
| Scoped service | Yes | Same scope as the context |
| Transient service | Yes, if itself resolved from a request scope | Shares the request's context |
| Singleton service, `IHostedService`, middleware constructor | **No** | Captive dependency: one context for the whole app, used by many threads. Use `IDbContextFactory<T>` or `IServiceScopeFactory` |

With `ValidateScopes` (on by default in Development), resolving a scoped context from the root provider throws *"Cannot consume scoped service ... from singleton ..."*.

**Background service using a scope**

```csharp
public sealed class PendingClaimsReport(IServiceScopeFactory scopes, ILogger<PendingClaimsReport> log)
    : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        while (await timer.WaitForNextTickAsync(ct))
        {
            await using var scope = scopes.CreateAsyncScope();            // new scope per run
            var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            var count = await db.Claims.CountAsync(c => c.Status == ClaimStatus.Pending, ct);
            log.LogInformation("{Count} pending claims", count);           // 2
        }
    }
}
```

## 4. AddDbContextPool

Pooling keeps a set of context instances and **resets** them between uses instead of creating new ones. It saves the allocation and setup cost per request, which matters only at high request rates.

```csharp
builder.Services.AddDbContextPool<ClaimsDbContext>(
    o => o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")),
    poolSize: 1024);                 // default 1024 (EF Core 6+); beyond this, extra instances are created and disposed normally
```

**What a returned instance gets reset**

- The change tracker is cleared (all entities detached).
- Context-level settings changed during the request (`ChangeTracker.QueryTrackingBehavior`, `AutoDetectChangesEnabled`, `Database.AutoTransactionBehavior`, command timeout and similar) go back to the values configured at registration.
- Any open transaction is rolled back and the connection is released.

**What is NOT reset (your responsibility)**

- Your own fields and properties on the context (for example a `TenantId` or `CurrentUser` set per request). They leak into the next request.
- Event handlers you attached to `ChangeTracker.Tracked` etc. during the request.

**Constraints**

| Constraint | Reason |
| --- | --- |
| Constructor must take only `DbContextOptions<T>` | The pool creates instances itself; no other DI services can be injected |
| `OnConfiguring` must not depend on per-request state | It runs once per instance, not per use |
| Options are effectively singleton | The pool and its options are created once |
| Per-request data needs a wrapper | Use `AddPooledDbContextFactory` and set the value after `CreateDbContext()` in a scoped factory |

**Measure first.** The Microsoft benchmark gains are real but small per request; pooling helps APIs doing thousands of requests per second. It is not the same as **connection pooling**, which ADO.NET always does regardless of how you register the context.

## 5. AddDbContextFactory and IDbContextFactory<T>

A factory lets code that is **not** request-scoped create its own short-lived contexts.

```csharp
builder.Services.AddDbContextFactory<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));

// or pooled: instances come from a pool
builder.Services.AddPooledDbContextFactory<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")));
```

`IDbContextFactory<ClaimsDbContext>` is registered as a singleton, so it can be injected anywhere. `AddDbContextFactory` also registers the context itself as scoped, so request code can keep injecting `ClaimsDbContext`.

**Parallel work: one context per task**

```csharp
public sealed class HospitalSummaryService(IDbContextFactory<ClaimsDbContext> factory)
{
    public async Task<(int Claims, decimal Total)[]> GetForHospitalsAsync(int[] hospitalIds, CancellationToken ct)
    {
        var tasks = hospitalIds.Select(async id =>
        {
            await using var db = await factory.CreateDbContextAsync(ct);   // own context per task
            var claims = db.Claims.Where(c => c.HospitalId == id);
            return (await claims.CountAsync(ct), await claims.SumAsync(c => c.Amount, ct));
        });
        return await Task.WhenAll(tasks);
    }
}

// hospitalIds [1, 2, 3, 4] ->
// City Care (1):   3 claims, 145000.00   (1001 + 1004 + 1007)
// Lifeline (2):    2 claims, 150000.00   (1002 + 1003)
// Apollo Plus (3): 2 claims, 310000.00   (1005 + 1006)
// Sunrise (4):     0 claims,      0.00
```

Each task uses its own connection, so this costs connections from the pool. Parallelism helps when the queries are independent and slow; for small queries, one combined `GroupBy` query is better.

**Blazor Server.** A scoped service in Blazor Server lives for the whole circuit (the user's session), which is far too long for a context and allows concurrent use from UI events. Inject the factory and create a context per operation:

```csharp
@inject IDbContextFactory<ClaimsDbContext> DbFactory

@code {
    private List<Claim> pending = [];

    protected override async Task OnInitializedAsync()
    {
        await using var db = await DbFactory.CreateDbContextAsync();
        pending = await db.Claims.AsNoTracking()
            .Where(c => c.Status == ClaimStatus.Pending).ToListAsync();
    }
}
```

**Background/hosted services and console tools** also use the factory: a singleton `BackgroundService` can take `IDbContextFactory<T>` directly, which is simpler than creating DI scopes.

## 6. OnConfiguring vs DI Options

Two places can configure the provider:

```csharp
// A. OnConfiguring inside the context
public class ClaimsDbContext : DbContext
{
    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        if (!optionsBuilder.IsConfigured)                         // do not override DI configuration
            optionsBuilder.UseSqlServer("Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True");
    }
}

// B. Options passed in (DI or a builder): preferred
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options) { }
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs));
```

| | `OnConfiguring` | Options via constructor (DI) |
| --- | --- | --- |
| Connection string source | Hard-coded or read manually | Configuration, secrets, environment |
| Testing | Hard to swap provider | Pass SQLite/test options |
| Pooling | Allowed but must not hold per-request state | Fully supported |
| Typical use | Quick demos, scaffolded code without `--no-onconfiguring` | Real applications |

Both can be combined: options from DI are applied first, then `OnConfiguring` runs on the same builder, which is why `IsConfigured` exists.

## 7. Useful DbContextOptionsBuilder Settings

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(options =>
{
    options.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"), sql =>
    {
        sql.CommandTimeout(60);                                         // seconds (default 30, from SqlClient)
        sql.EnableRetryOnFailure(
            maxRetryCount: 5,
            maxRetryDelay: TimeSpan.FromSeconds(10),
            errorNumbersToAdd: null);                                   // transient faults (Azure SQL)
        sql.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery); // default for collection Includes
        sql.MigrationsAssembly("ClaimsData");
        sql.MigrationsHistoryTable("__EFMigrationsHistory", "dbo");
    });

    options.UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking);  // read-heavy apps
    options.ConfigureWarnings(w => w.Throw(RelationalEventId.MultipleCollectionIncludeWarning));

    if (builder.Environment.IsDevelopment())
        options.EnableSensitiveDataLogging().EnableDetailedErrors();
});
```

| Setting | What it does | Notes |
| --- | --- | --- |
| `UseQueryTrackingBehavior(NoTracking)` | Queries are no-tracking unless you call `AsTracking()` | Good for read-mostly APIs; remember `AsTracking()` before updates |
| `NoTrackingWithIdentityResolution` | No tracking, but one instance per key within a query | Useful when the same entity repeats in a graph |
| `CommandTimeout(seconds)` | Timeout for every command | Override per call with `db.Database.SetCommandTimeout(...)` |
| `EnableRetryOnFailure()` | Retries transient SQL errors (deadlock victims, failovers, throttling) | Breaks user-initiated transactions unless wrapped in an execution strategy (below) |
| `UseQuerySplittingBehavior(SplitQuery)` | Collection `Include`s run as several queries instead of one big join | Override per query with `AsSingleQuery()`; see the Loading Related Data page |
| `ConfigureWarnings(...)` | Turn specific warnings into exceptions, or ignore them | Make the multiple-collection-include warning throw in development |
| `UseLazyLoadingProxies()` | Lazy loading via proxies | Needs `Microsoft.EntityFrameworkCore.Proxies`; usually avoided in web apps |
| `AddInterceptors(...)` | Command, connection, transaction and `SaveChanges` interceptors | Auditing, soft delete, slow-query logging |
| `UseSeeding`/`UseAsyncSeeding` (9+) | Seed logic run by `EnsureCreated`/`Migrate`/`database update` | See the Migrations and Seeding pages |

**Retry plus explicit transactions.** With `EnableRetryOnFailure`, a manual `BeginTransaction` throws (*"The configured execution strategy 'SqlServerRetryingExecutionStrategy' does not support user-initiated transactions"*). Wrap the whole unit in the execution strategy so it can be retried as one block:

```csharp
var strategy = db.Database.CreateExecutionStrategy();
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync();
    // ... several SaveChangesAsync calls ...
    await tx.CommitAsync();
});
```

**Per-instance changes** (not via options):

```csharp
db.ChangeTracker.QueryTrackingBehavior = QueryTrackingBehavior.NoTracking;
db.ChangeTracker.AutoDetectChangesEnabled = false;      // bulk Add loops; call DetectChanges yourself
db.Database.SetCommandTimeout(TimeSpan.FromMinutes(5)); // one long report
```

## 8. Multiple DbContexts

Reasons to have more than one: separate bounded contexts (claims vs HR), a read-only reporting context with no tracking, or different databases.

```csharp
public class HrDbContext(DbContextOptions<HrDbContext> options) : DbContext(options)
{
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<Employee>   Employees   => Set<Employee>();
}

public class ReportingDbContext(DbContextOptions<ReportingDbContext> options) : DbContext(options)
{
    public DbSet<Claim> Claims => Set<Claim>();
}

builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs));
builder.Services.AddDbContext<HrDbContext>(o => o.UseSqlServer(cs));
builder.Services.AddDbContext<ReportingDbContext>(o => o
    .UseSqlServer(readReplicaCs)
    .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));
```

**Rules**

- Use the generic `DbContextOptions<TContext>` in every constructor. With the non-generic `DbContextOptions`, DI cannot tell the options apart.
- Each context has its own migrations: `dotnet ef migrations add Init --context HrDbContext --output-dir Migrations/Hr`.
- If two contexts share a database, give each its own history table (`MigrationsHistoryTable("__HrMigrationsHistory")`) or schema (`modelBuilder.HasDefaultSchema("hr")`), and make sure only one context owns each table's migrations.
- A single `SaveChanges` cannot span two contexts. To commit both atomically on the same database, share the connection and transaction (`db2.Database.UseTransaction(tx.GetDbTransaction())`); see the Transactions page.
- An entity type can appear in two contexts (read model and write model), but navigations to types not in a context pull those types in too.

## 9. Disposing

| Created by | Who disposes |
| --- | --- |
| DI (`AddDbContext`, `AddDbContextPool`) | The DI scope. Never call `Dispose` on an injected context |
| `new ClaimsDbContext(options)` | You: `await using var db = ...` |
| `IDbContextFactory<T>.CreateDbContext[Async]()` | You: `await using var db = ...` (a pooled factory returns it to the pool) |

Disposing releases the change tracker and returns the connection to the ADO.NET pool. Prefer `await using` (`DisposeAsync`) in async code. Forgetting to dispose rarely exhausts connections (EF closes them after each operation) but leaks tracked entities and can keep a connection open if you opened it manually (`db.Database.OpenConnectionAsync()`).

## 10. Which Registration When

| Registration | Context lifetime | Use when | Avoid when |
| --- | --- | --- | --- |
| `AddDbContext<T>` | Scoped (one per request/scope) | Default for Web APIs, MVC, Razor Pages | Blazor Server components, singletons, parallel work |
| `AddDbContextPool<T>` | Scoped, instance reused from a pool | High-throughput APIs, after measuring | Context has per-request fields or injects other services |
| `AddDbContextFactory<T>` | Factory singleton; contexts you create and dispose | Blazor Server, background services, parallel queries, console tools | Plain request code (inject the context instead) |
| `AddPooledDbContextFactory<T>` | Factory singleton; contexts from a pool | Same as factory, at high volume | Same as pooling |
| `new T(options)` | Whatever you decide | Console apps, tests, design-time factories | Web apps (bypasses DI configuration) |
| Singleton context | Whole app | **Never** | Always |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A `DbContext` is a unit of work: create, query, change, `SaveChanges`, dispose.
- It is cheap to create (the model is cached per type) and should be short-lived.
- It is not thread-safe: one operation at a time; parallel work needs one context per task.
- `AddDbContext` = scoped = one per request; consumers must be scoped or transient, never singleton.
- Pooling resets EF state but not your fields; constructor must take only options; measure before using it.
- `IDbContextFactory<T>` is for Blazor Server, background services, parallel work and anything outside a request scope.
- Prefer options from DI over `OnConfiguring`; guard `OnConfiguring` with `IsConfigured`.
- `EnableRetryOnFailure` requires wrapping manual transactions in `CreateExecutionStrategy().ExecuteAsync`.
- Multiple contexts need generic options, separate migrations and clear table ownership.

**Cheat sheet**

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs));                    // scoped
builder.Services.AddDbContextPool<ClaimsDbContext>(o => o.UseSqlServer(cs), poolSize: 1024); // pooled
builder.Services.AddDbContextFactory<ClaimsDbContext>(o => o.UseSqlServer(cs));             // factory

await using var db = await factory.CreateDbContextAsync(ct);

o.UseSqlServer(cs, sql => sql
        .CommandTimeout(60)
        .EnableRetryOnFailure(5)
        .UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery))
 .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking);

var strategy = db.Database.CreateExecutionStrategy();
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync();
    await db.SaveChangesAsync();
    await tx.CommitAsync();
});

protected override void OnConfiguring(DbContextOptionsBuilder b)
{
    if (!b.IsConfigured) b.UseSqlServer(fallbackCs);
}
```

**Checklist**

- [ ] Explain why a `DbContext` is a unit of work and should be short-lived
- [ ] Reproduce and fix the "second operation was started" exception
- [ ] Register the context with `AddDbContext` and consume it from a scoped service
- [ ] Use `IServiceScopeFactory` or `IDbContextFactory<T>` from a `BackgroundService`
- [ ] Switch to `AddDbContextPool` and list what is and is not reset
- [ ] Run per-hospital queries in parallel with a factory (3, 2, 2, 0 claims)
- [ ] Configure command timeout, retry on failure, split queries and no-tracking
- [ ] Wrap a manual transaction in an execution strategy
- [ ] Add a second context with its own migrations folder

**Interview questions (short answers)**

1. **Why is DbContext short-lived?** It is a unit of work with a growing change tracker; long-lived instances leak memory, return stale data and slow down `SaveChanges`.
2. **Is DbContext thread-safe?** No. Only one operation may run at a time; concurrent use throws "A second operation was started on this context instance".
3. **What lifetime does `AddDbContext` use?** Scoped, one instance per request or DI scope.
4. **Why not register a DbContext as a singleton?** It would be shared by all requests and threads, never reset, and fail under concurrency.
5. **What is DbContext pooling?** Reusing context instances from a pool, resetting their EF state between uses, to reduce per-request allocation.
6. **What does pooling not reset?** Your own fields/properties on the context and event handlers you attached; per-request state leaks.
7. **Pooling vs connection pooling?** Context pooling reuses `DbContext` objects; connection pooling (always on in ADO.NET) reuses database connections.
8. **When do you use `IDbContextFactory<T>`?** When there is no suitable scope: Blazor Server, background services, parallel tasks, desktop apps.
9. **Why is a scoped DbContext wrong in Blazor Server?** The scope is the whole circuit, so the context lives too long and UI events can use it concurrently.
10. **How do you run queries in parallel?** One context per task from a factory, each disposed after use.
11. **`OnConfiguring` vs `AddDbContext` options?** DI options are preferred (configuration, testing, pooling); `OnConfiguring` is for simple cases and should check `IsConfigured`.
12. **What does `EnableRetryOnFailure` do, and what is the catch?** Retries transient failures; manual transactions must be wrapped in `CreateExecutionStrategy().ExecuteAsync` so the whole block is retried.
13. **How do you make all queries no-tracking by default?** `UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking)` on the options, then `AsTracking()` where you update.
14. **How do you manage migrations for two contexts?** Pass `--context` to every `dotnet ef` command, use separate output folders and, if they share a database, separate history tables or schemas.
15. **Who disposes a context?** DI disposes injected ones; you dispose contexts you create with `new` or a factory.
