# Interceptors, Events & Auditing

Hooks that let you run code around EF Core's work without touching every call site: interceptor types and registration, audit columns stamped automatically, an `AuditLog` table built from the change tracker, slow-query logging, query hints via tags, `TagWith`, change tracker and `SaveChanges` events, diagnostic listeners, and SQL Server temporal tables as a built-in alternative for history.

## 1. Interceptor Types

Interceptors are classes EF calls at specific points. Most come as an interface plus an abstract base class with empty virtual methods, so you override only what you need.

| Interceptor | Base class | Intercepts | Typical uses |
| --- | --- | --- | --- |
| `ISaveChangesInterceptor` | `SaveChangesInterceptor` | `SavingChanges`, `SavedChanges`, `SaveChangesFailed` (sync + async) | Audit columns, audit log, soft delete, domain events |
| `IDbCommandInterceptor` | `DbCommandInterceptor` | Creating/executing commands: `ReaderExecuting/Executed`, `NonQuery...`, `Scalar...`, `CommandFailed` | Slow-query logging, query hints, rewriting SQL |
| `IDbConnectionInterceptor` | `DbConnectionInterceptor` | `ConnectionOpening/Opened`, `ConnectionClosing/Closed`, `ConnectionFailed` | Access tokens, `SESSION_CONTEXT` for row-level security |
| `IDbTransactionInterceptor` | `DbTransactionInterceptor` | Begin/commit/rollback, savepoints | Logging, metrics |
| `IMaterializationInterceptor` (EF Core 7+) | none (interface with default methods) | Creating entity instances from query results | Setting non-mapped properties, injecting services |
| `IQueryExpressionInterceptor` (EF Core 7+) | none | The LINQ expression tree before compilation | Rewriting queries (advanced) |

"Executing" methods run **before** the operation and can suppress it or substitute a result (`InterceptionResult<T>.SuppressWithResult(...)`); "Executed" methods run **after** and can change the result.

## 2. Registering Interceptors

**Instance per options (stateless interceptors)**

```csharp
services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .AddInterceptors(new SlowQueryInterceptor(TimeSpan.FromMilliseconds(500)), new QueryHintInterceptor()));
```

**Resolved from DI (interceptors with dependencies)**

```csharp
services.AddSingleton(TimeProvider.System);
services.AddScoped<ICurrentUser, HttpCurrentUser>();
services.AddScoped<AuditInterceptor>();                 // depends on scoped ICurrentUser
services.AddSingleton<SlowQueryInterceptor>(sp =>
    new SlowQueryInterceptor(TimeSpan.FromMilliseconds(500), sp.GetRequiredService<ILogger<SlowQueryInterceptor>>()));

services.AddDbContext<ClaimsDbContext>((sp, o) => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .AddInterceptors(
        sp.GetRequiredService<AuditInterceptor>(),
        sp.GetRequiredService<SlowQueryInterceptor>()));
```

**In `OnConfiguring`** (no DI, e.g. the Playground console app):

```csharp
protected override void OnConfiguring(DbContextOptionsBuilder o)
    => o.AddInterceptors(new SlowQueryInterceptor(TimeSpan.FromMilliseconds(500)));
```

Lifetime notes:

- With `AddDbContext`, options are created per scope by default, so a scoped interceptor (one per request) works.
- With `AddDbContextPool` or `AddPooledDbContextFactory`, options are built **once** and shared; a scoped interceptor would be captured from the first scope. Make interceptors singletons that resolve per-request data some other way (e.g. `IHttpContextAccessor`), or read it from the context instance passed in `eventData.Context`.
- Interceptors may be called concurrently from different contexts, so keep them stateless or thread-safe.
- Multiple interceptors of the same kind run in registration order.

## 3. Audit Fields with IAuditable

Every table that users edit should record who created and last changed a row, without each service remembering to set it.

```csharp
public interface IAuditable
{
    DateTime CreatedAtUtc { get; set; }
    string CreatedBy { get; set; }
    DateTime? UpdatedAtUtc { get; set; }
    string? UpdatedBy { get; set; }
}

public class Claim : IAuditable
{
    // ...existing properties
    public DateTime CreatedAtUtc { get; set; }
    public string CreatedBy { get; set; } = "";
    public DateTime? UpdatedAtUtc { get; set; }
    public string? UpdatedBy { get; set; }
}

public interface ICurrentUser { string UserName { get; } }

public sealed class HttpCurrentUser(IHttpContextAccessor accessor) : ICurrentUser
{
    public string UserName => accessor.HttpContext?.User.Identity?.Name ?? "system";
}
```

```csharp
public sealed class AuditInterceptor(TimeProvider clock, ICurrentUser user) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    {
        if (eventData.Context is { } db) StampAuditFields(db);
        return base.SavingChangesAsync(eventData, result, ct);
    }

    public override InterceptionResult<int> SavingChanges(DbContextEventData eventData, InterceptionResult<int> result)
    {
        if (eventData.Context is { } db) StampAuditFields(db);
        return base.SavingChanges(eventData, result);
    }

    private void StampAuditFields(DbContext db)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        foreach (var entry in db.ChangeTracker.Entries<IAuditable>())   // triggers DetectChanges
        {
            switch (entry.State)
            {
                case EntityState.Added:
                    entry.Entity.CreatedAtUtc = now;
                    entry.Entity.CreatedBy = user.UserName;
                    break;
                case EntityState.Modified:
                    entry.Entity.UpdatedAtUtc = now;
                    entry.Entity.UpdatedBy = user.UserName;
                    entry.Property(e => e.CreatedAtUtc).IsModified = false;   // never overwrite creation info
                    entry.Property(e => e.CreatedBy).IsModified = false;
                    break;
            }
        }
    }
}
```

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);
claim.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 15000m;
await db.SaveChangesAsync();    // as user "kabir"
```

```sql
UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1, [UpdatedAtUtc] = @p2, [UpdatedBy] = @p3
WHERE [ClaimId] = @p4;
-- @p3 = 'kabir'
```

Using `TimeProvider` instead of `DateTime.UtcNow` lets tests inject a fake clock (`FakeTimeProvider` from `Microsoft.Extensions.TimeProvider.Testing`) and assert exact timestamps.

## 4. An AuditLog Table from the Change Tracker

Audit columns say *who last touched* a row. An audit log records *every change*, with old and new values.

```csharp
public class AuditLog
{
    public long AuditLogId { get; set; }             // IDENTITY
    public required string TableName { get; set; }
    public required string Action { get; set; }      // Insert / Update / Delete
    public required string KeyValues { get; set; }   // JSON: {"ClaimId":1007}
    public string? OldValues { get; set; }           // JSON of changed columns before
    public string? NewValues { get; set; }           // JSON of changed columns after
    public required string ChangedBy { get; set; }
    public DateTime ChangedAtUtc { get; set; }
}
```

```csharp
public sealed class AuditLogInterceptor(TimeProvider clock, ICurrentUser user) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    {
        if (eventData.Context is { } db) AddAuditRows(db);
        return base.SavingChangesAsync(eventData, result, ct);
    }

    private void AddAuditRows(DbContext db)
    {
        db.ChangeTracker.DetectChanges();
        var now = clock.GetUtcNow().UtcDateTime;
        var logs = new List<AuditLog>();

        foreach (var entry in db.ChangeTracker.Entries())
        {
            if (entry.Entity is AuditLog || entry.State is EntityState.Unchanged or EntityState.Detached)
                continue;

            var keys = entry.Properties.Where(p => p.Metadata.IsPrimaryKey())
                                       .ToDictionary(p => p.Metadata.Name, p => p.CurrentValue);
            var props = entry.State == EntityState.Modified
                ? entry.Properties.Where(p => p.IsModified && !p.Metadata.IsPrimaryKey())
                : entry.Properties.Where(p => !p.Metadata.IsPrimaryKey());

            logs.Add(new AuditLog
            {
                TableName = entry.Metadata.GetTableName() ?? entry.Metadata.ClrType.Name,
                Action = entry.State switch
                {
                    EntityState.Added => "Insert",
                    EntityState.Deleted => "Delete",
                    _ => "Update"
                },
                KeyValues = JsonSerializer.Serialize(keys),
                OldValues = entry.State == EntityState.Added ? null
                    : JsonSerializer.Serialize(props.ToDictionary(p => p.Metadata.Name, p => p.OriginalValue)),
                NewValues = entry.State == EntityState.Deleted ? null
                    : JsonSerializer.Serialize(props.ToDictionary(p => p.Metadata.Name, p => p.CurrentValue)),
                ChangedBy = user.UserName,
                ChangedAtUtc = now
            });
        }

        db.Set<AuditLog>().AddRange(logs);   // saved in the same SaveChanges and transaction
    }
}
```

After approving claim 1007 as `kabir`:

```text
AuditLogId | TableName | Action | KeyValues         | OldValues                                     | NewValues
1          | Claims    | Update | {"ClaimId":1007}  | {"ApprovedAmount":null,"Status":"Pending"}    | {"ApprovedAmount":15000,"Status":"Approved"}
```

(Enum values serialize as numbers by default; add a `JsonStringEnumConverter` to the serializer options to get names as shown. If the `AuditInterceptor` from section 3 runs first, `UpdatedAtUtc`/`UpdatedBy` also appear.)

Design notes:

- The audit rows are written in the **same transaction** as the change, so you never get a change without its audit (or vice versa).
- **Generated keys**: for identity-keyed entities, `Added` entries only have temporary key values in `SavingChanges`. Capture the entries there and fill in `KeyValues` in `SavedChangesAsync` (then save the logs in a second call), or use client-generated keys (GUID v7 via `Guid.CreateVersion7()`). The seed tables use explicit keys, so this does not arise for `Claims`.
- **Bulk operations** (`ExecuteUpdateAsync`, `ExecuteDeleteAsync`, raw SQL) do not go through the change tracker and are **not audited** by this interceptor. Temporal tables (section 10) or database triggers catch everything.
- Do not log sensitive columns (mark them with an attribute and skip them). Large audit tables need partitioning or archiving.

## 5. Slow-Query Logging with a Command Interceptor

```csharp
public sealed class SlowQueryInterceptor(TimeSpan threshold, ILogger<SlowQueryInterceptor> logger)
    : DbCommandInterceptor
{
    public override ValueTask<DbDataReader> ReaderExecutedAsync(
        DbCommand command, CommandExecutedEventData eventData, DbDataReader result, CancellationToken ct = default)
    {
        Check(command, eventData);
        return base.ReaderExecutedAsync(command, eventData, result, ct);
    }

    public override ValueTask<int> NonQueryExecutedAsync(
        DbCommand command, CommandExecutedEventData eventData, int result, CancellationToken ct = default)
    {
        Check(command, eventData);
        return base.NonQueryExecutedAsync(command, eventData, result, ct);
    }

    public override ValueTask<object?> ScalarExecutedAsync(
        DbCommand command, CommandExecutedEventData eventData, object? result, CancellationToken ct = default)
    {
        Check(command, eventData);
        return base.ScalarExecutedAsync(command, eventData, result, ct);
    }

    private void Check(DbCommand command, CommandExecutedEventData eventData)
    {
        if (eventData.Duration > threshold)
            logger.LogWarning("Slow query ({ElapsedMs} ms, {CommandSource}): {Sql}",
                eventData.Duration.TotalMilliseconds, eventData.CommandSource, command.CommandText);
    }
}
```

```text
warn: SlowQueryInterceptor[0]
      Slow query (812.4 ms, LinqQuery): -- Pending claims dashboard
      SELECT [c].[ClaimId], [c].[Amount], ... FROM [Claims] AS [c] WHERE [c].[Status] = 'Pending'
```

`ReaderExecuted` measures time until the reader is returned, not until all rows are read. Override the synchronous methods as well if any code path uses sync APIs. Parameter values are not in `CommandText`; avoid logging them by default (they may contain personal data).

## 6. Query Hints via a Command Interceptor and Tags

EF has no API for SQL Server query hints like `OPTION (RECOMPILE)`. A command interceptor can append one, and a **tag** marks which queries should get it.

```csharp
public sealed class QueryHintInterceptor : DbCommandInterceptor
{
    public const string RecompileTag = "hint:recompile";

    public override InterceptionResult<DbDataReader> ReaderExecuting(
        DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
    {
        AddHint(command);
        return result;
    }

    public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
        DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken ct = default)
    {
        AddHint(command);
        return new(result);
    }

    private static void AddHint(DbCommand command)
    {
        if (command.CommandText.StartsWith($"-- {RecompileTag}", StringComparison.Ordinal))
            command.CommandText += " OPTION (RECOMPILE)";
    }
}
```

```csharp
var cutoff = new DateOnly(2025, 1, 1);
var recent = await db.Claims
    .TagWith(QueryHintInterceptor.RecompileTag)
    .Where(c => c.ClaimDate >= cutoff && c.Status != ClaimStatus.Settled)
    .OrderBy(c => c.ClaimId)
    .Select(c => new { c.ClaimId, c.Status })
    .ToListAsync();
```

```sql
-- hint:recompile

SELECT [c].[ClaimId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[ClaimDate] >= @cutoff AND [c].[Status] <> 'Settled'
ORDER BY [c].[ClaimId] OPTION (RECOMPILE)
```

```text
{ ClaimId = 1002, Status = Pending }
{ ClaimId = 1003, Status = Approved }
{ ClaimId = 1004, Status = Rejected }
{ ClaimId = 1007, Status = Pending }
```

Use `OPTION (RECOMPILE)` sparingly, for queries suffering from parameter sniffing (see the SQL section's "Query Performance & Execution Plans" page). Appending text only works when the hint goes at the end of the statement; keep the check strict so you never touch other commands.

## 7. TagWith for Traceable SQL

Tags put a comment at the top of the generated SQL, so a query found in Query Store, Extended Events or a slow-query log can be traced back to code.

```csharp
var pending = await db.Claims
    .TagWith("Pending claims dashboard")
    .TagWith($"User: {currentUser.UserName}")       // avoid tags that vary per call if you care about plan cache noise
    .Where(c => c.Status == ClaimStatus.Pending)
    .ToListAsync();

var byHospital = await db.Claims
    .TagWithCallSite()                               // EF Core 7+: adds file path and line number
    .GroupBy(c => c.HospitalId)
    .Select(g => new { HospitalId = g.Key, Count = g.Count() })
    .ToListAsync();
```

```sql
-- Pending claims dashboard
-- User: kabir

SELECT [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate], [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending'
```

Tags are part of the SQL text, so a tag that changes per call (like the user name) creates a separate cached plan per value. Prefer static tags plus `TagWithCallSite()`.

## 8. ChangeTracker Events and SaveChanges Events

For simpler cases you can subscribe to .NET events on the context instead of writing an interceptor. They are per context instance (wire them up in the constructor).

```csharp
public class ClaimsDbContext : DbContext
{
    public ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : base(options)
    {
        ChangeTracker.Tracked += OnTracked;
        ChangeTracker.StateChanged += OnStateChanged;
        SavingChanges += (_, _) => Console.WriteLine("Saving...");
        SavedChanges += (_, e) => Console.WriteLine($"Saved {e.EntitiesSavedCount} entities");
        SaveChangesFailed += (_, e) => Console.WriteLine($"Save failed: {e.Exception.Message}");
    }

    private static void OnTracked(object? sender, EntityTrackedEventArgs e)
    {
        if (!e.FromQuery) Console.WriteLine($"Tracked {e.Entry.Metadata.ClrType.Name} as {e.Entry.State}");
    }

    private static void OnStateChanged(object? sender, EntityStateChangedEventArgs e)
        => Console.WriteLine($"{e.Entry.Metadata.ClrType.Name}: {e.OldState} -> {e.NewState}");
}
```

```csharp
var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1007);   // Tracked fires with FromQuery = true (not printed)
claim.Status = ClaimStatus.Approved;
db.ChangeTracker.DetectChanges();
await db.SaveChangesAsync();
```

```text
Claim: Unchanged -> Modified
Saving...
Claim: Modified -> Unchanged
Saved 1 entities
```

| Mechanism | Scope | DI-friendly | Can change outcome | Use for |
| --- | --- | --- | --- | --- |
| `ChangeTracker.Tracked` / `StateChanged` | One context instance | No (wired in code) | No (observes) | Setting values when entities are tracked, debugging |
| `SavingChanges` / `SavedChanges` / `SaveChangesFailed` events | One context instance | No | `SavingChanges` can modify entities | Simple audit stamping inside the context |
| `SaveChangesInterceptor` | All contexts built with the options | Yes | Yes (suppress, change result) | Reusable cross-cutting logic |
| `SaveChanges` override | That context type | Via constructor | Yes | Straightforward, discoverable logic |

Note that `StateChanged` is not raised for an entity's first state (that is `Tracked`), and not for entities leaving tracking via `Clear()`.

## 9. Diagnostic Listeners (Briefly)

EF Core publishes the same events used for logging through `System.Diagnostics.DiagnosticListener` named `"Microsoft.EntityFrameworkCore"`. This is process-wide (all contexts) and is what APM tools hook into.

```csharp
DiagnosticListener.AllListeners.Subscribe(new ListenerObserver());

sealed class ListenerObserver : IObserver<DiagnosticListener>
{
    public void OnNext(DiagnosticListener listener)
    {
        if (listener.Name == DbLoggerCategory.Name)                       // "Microsoft.EntityFrameworkCore"
            listener.Subscribe(new KeyValueObserver());
    }
    public void OnCompleted() { }
    public void OnError(Exception error) { }
}

sealed class KeyValueObserver : IObserver<KeyValuePair<string, object?>>
{
    public void OnNext(KeyValuePair<string, object?> e)
    {
        if (e.Key == CoreEventId.ContextInitialized.Name)
            Console.WriteLine("A DbContext was initialized");
    }
    public void OnCompleted() { }
    public void OnError(Exception error) { }
}
```

In practice, prefer `LogTo`/`ILogger` for logging, interceptors for behaviour, and OpenTelemetry instrumentation (`OpenTelemetry.Instrumentation.EntityFrameworkCore` or SqlClient instrumentation) for traces and metrics.

## 10. Temporal Tables: Built-in History

SQL Server system-versioned temporal tables (SQL Server 2016+, Azure SQL) keep every previous version of every row in a history table, maintained by the database itself, including changes from bulk operations, raw SQL and other applications. EF Core (6+) can create and query them.

```csharp
modelBuilder.Entity<Claim>().ToTable("Claims", t => t.IsTemporal(tt =>
{
    tt.HasPeriodStart("ValidFrom");          // shadow properties by default
    tt.HasPeriodEnd("ValidTo");
    tt.UseHistoryTable("ClaimsHistory");
}));
```

```sql
-- migration (simplified)
ALTER TABLE [Claims] ADD [ValidFrom] datetime2 GENERATED ALWAYS AS ROW START HIDDEN NOT NULL DEFAULT '0001-01-01',
                         [ValidTo]   datetime2 GENERATED ALWAYS AS ROW END   HIDDEN NOT NULL DEFAULT '9999-12-31 23:59:59.9999999',
                         PERIOD FOR SYSTEM_TIME ([ValidFrom], [ValidTo]);
ALTER TABLE [Claims] SET (SYSTEM_VERSIONING = ON (HISTORY_TABLE = [dbo].[ClaimsHistory]));
```

**Query the past**

```csharp
var asOf = new DateTime(2025, 11, 20, 0, 0, 0, DateTimeKind.Utc);

var then = await db.Claims
    .TemporalAsOf(asOf)
    .SingleAsync(c => c.ClaimId == 1007);                 // the row as it was at that instant

var history = await db.Claims
    .TemporalAll()
    .Where(c => c.ClaimId == 1007)
    .OrderBy(c => EF.Property<DateTime>(c, "ValidFrom"))
    .Select(c => new
    {
        c.Status,
        c.ApprovedAmount,
        From = EF.Property<DateTime>(c, "ValidFrom"),
        To = EF.Property<DateTime>(c, "ValidTo")
    })
    .ToListAsync();
```

```sql
SELECT ... FROM [Claims] FOR SYSTEM_TIME AS OF '2025-11-20T00:00:00.0000000' AS [c]
WHERE [c].[ClaimId] = 1007;

SELECT [c].[Status], [c].[ApprovedAmount], [c].[ValidFrom], [c].[ValidTo]
FROM [Claims] FOR SYSTEM_TIME ALL AS [c]
WHERE [c].[ClaimId] = 1007
ORDER BY [c].[ValidFrom];
```

Other operators: `TemporalFromTo`, `TemporalBetween`, `TemporalContainedIn`. Temporal queries return untracked entities. Period columns are in **UTC**. To restore a deleted row, read it with `TemporalAsOf` and `Add` it back.

| | Custom `AuditLog` (interceptor) | Temporal tables |
| --- | --- | --- |
| Captures who changed it | Yes (current user) | No (add `UpdatedBy` columns to the table for that) |
| Captures bulk/raw SQL/other apps | No | Yes |
| Storage | Only changed columns, JSON | Full row copy per change |
| Query "state at time X" | Hard (replay changes) | `TemporalAsOf` |
| Cross-table timeline | Easy (one log table) | Per table |
| Setup | Code | One line of model config + migration |

Many systems use both: temporal tables for complete history and point-in-time queries, plus `IAuditable` columns so each historical version also says who made it.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Interceptors hook into save, command, connection, transaction and materialization pipelines; derive from the base classes and override only what you need.
- Register with `AddInterceptors`, resolving from DI via `AddDbContext((sp, o) => ...)`; pooled contexts share options, so avoid scoped interceptors there.
- Stamp `IAuditable` fields in `SavingChanges` using `TimeProvider` and the current user; never overwrite `CreatedAt`/`CreatedBy` on update.
- An audit log built from `ChangeTracker.Entries()` is written in the same transaction, but misses bulk operations and raw SQL.
- `CommandExecutedEventData.Duration` makes slow-query logging easy.
- Combine `TagWith` with a command interceptor to add hints such as `OPTION (RECOMPILE)` to selected queries.
- `TagWith` and `TagWithCallSite` make generated SQL traceable; avoid per-call varying tags.
- `ChangeTracker.Tracked`/`StateChanged` and `SavingChanges`/`SavedChanges`/`SaveChangesFailed` events are per-context alternatives.
- Temporal tables (`IsTemporal()`, `TemporalAsOf`, `TemporalAll`) give complete, database-maintained history.

**Cheat sheet**

```csharp
o.AddInterceptors(new SlowQueryInterceptor(...), sp.GetRequiredService<AuditInterceptor>());
class AuditInterceptor : SaveChangesInterceptor { override SavingChangesAsync(DbContextEventData e, InterceptionResult<int> r, CancellationToken ct) }
class SlowQueryInterceptor : DbCommandInterceptor { override ReaderExecutedAsync(DbCommand c, CommandExecutedEventData e, DbDataReader r, CancellationToken ct) } // e.Duration
class Hints : DbCommandInterceptor { override ReaderExecuting(...) => command.CommandText += " OPTION (RECOMPILE)"; }
class Conn : DbConnectionInterceptor { override ConnectionOpenedAsync(DbConnection c, ConnectionEndEventData e, CancellationToken ct) }
class Mat : IMaterializationInterceptor { object InitializedInstance(MaterializationInterceptionData d, object entity) }
db.ChangeTracker.Entries<IAuditable>()  entry.Property(p => p.CreatedBy).IsModified = false;
query.TagWith("Pending claims dashboard").TagWithCallSite();
ChangeTracker.Tracked += ...; ChangeTracker.StateChanged += ...; SavingChanges += ...; SavedChanges += ...;
b.ToTable("Claims", t => t.IsTemporal());
db.Claims.TemporalAsOf(utc); db.Claims.TemporalAll(); EF.Property<DateTime>(c, "PeriodStart");  // default period name
```

**Checklist**

- [ ] Write an `AuditInterceptor` that stamps `IAuditable` fields using `TimeProvider` and `ICurrentUser`
- [ ] Register it from DI with `AddDbContext((sp, o) => ...)`
- [ ] Build an `AuditLog` row with old/new JSON for approving claim 1007
- [ ] Confirm `ExecuteUpdateAsync` is not audited by the interceptor
- [ ] Add a slow-query interceptor with a 500 ms threshold
- [ ] Add `OPTION (RECOMPILE)` to one tagged query via a command interceptor
- [ ] Tag a query with `TagWith`/`TagWithCallSite` and find it in the SQL log
- [ ] Subscribe to `StateChanged` and `SavedChanges` and print the output
- [ ] Make `Claims` temporal and query claim 1007 with `TemporalAll()`

**Interview questions (short answers)**

1. **What is an EF Core interceptor?** A class EF calls before/after operations like saving, executing commands or opening connections, to observe or change them.
2. **Name the main interceptor types.** `SaveChangesInterceptor`, `DbCommandInterceptor`, `DbConnectionInterceptor`, `DbTransactionInterceptor`, `IMaterializationInterceptor`.
3. **How do you register an interceptor that needs DI services?** Register it in DI and call `AddInterceptors(sp.GetRequiredService<T>())` inside `AddDbContext((sp, o) => ...)`.
4. **Why are scoped interceptors a problem with context pooling?** Pooled contexts share options built once, so the interceptor from the first scope would be reused.
5. **How do you set CreatedBy/UpdatedBy automatically?** In `SavingChanges`, loop over `ChangeTracker.Entries<IAuditable>()` and set fields by state.
6. **Why use `TimeProvider`?** It makes timestamps testable by injecting a fake clock.
7. **How do you capture old and new values?** Use `OriginalValue` and `CurrentValue` of modified properties from `EntityEntry.Properties`.
8. **What does a change-tracker audit log miss?** `ExecuteUpdate`/`ExecuteDelete`, raw SQL and changes from other applications.
9. **How do you log slow queries?** A `DbCommandInterceptor` checking `CommandExecutedEventData.Duration` in the `...Executed` methods.
10. **How can you add a SQL Server query hint?** Tag the query with `TagWith` and append the hint in a command interceptor when the tag is present.
11. **What does `TagWith` do?** Adds a SQL comment to the generated query so it can be traced; `TagWithCallSite` adds file and line.
12. **What change tracker events exist?** `ChangeTracker.Tracked` and `ChangeTracker.StateChanged`; the context has `SavingChanges`, `SavedChanges` and `SaveChangesFailed`.
13. **Interceptor vs `SaveChanges` override?** Interceptors are reusable and DI-friendly across contexts; an override is simpler and local to one context type.
14. **What are temporal tables?** SQL Server system-versioned tables that keep every row version in a history table; EF configures them with `IsTemporal()` and queries with `TemporalAsOf`/`TemporalAll`.
15. **Temporal tables vs audit log?** Temporal tables capture all changes and support point-in-time queries; an audit log records who changed what but only for changes through EF.
