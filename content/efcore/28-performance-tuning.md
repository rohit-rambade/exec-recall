# Performance Tuning

How to find and fix slow EF Core code against TechNotesDb: measuring first, the usual problems and their fixes, indexes in the model, no-tracking and projections, split, compiled and bulk queries, pooling, parameterisation and plan caching, streaming, and a before/after case study.

## 1. Measure First

Never tune by guessing. Find the slow query, see the SQL, look at the plan, change one thing, measure again.

**Log the SQL and its duration**

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .LogTo(Console.WriteLine, [DbLoggerCategory.Database.Command.Name], LogLevel.Information)
    .EnableSensitiveDataLogging(builder.Environment.IsDevelopment()));   // parameter values: dev only
```

```text
info: Microsoft.EntityFrameworkCore.Database.Command[20101]
      Executed DbCommand (412ms) [Parameters=[@status='Pending' (Size = 10)], CommandType='Text', CommandTimeout='30']
      -- ClaimsQueries.GetPendingClaims
      SELECT [c].[ClaimId], [c].[Amount], ...
```

**Tag queries** so you can find them in logs, Query Store and Extended Events:

```csharp
var pending = await db.Claims
    .TagWith("ClaimsQueries.GetPendingClaims")
    .TagWithCallSite()                     // EF Core 7+: adds "-- file: ...cs:42"
    .Where(c => c.Status == ClaimStatus.Pending)
    .ToListAsync(ct);
```

**Warn on slow queries only** (cheap enough for production): log `Database.Command` at `Warning`, and write a small `DbCommandInterceptor` that logs commands over a threshold (see the Interceptors, Events & Auditing page).

**In SQL Server**

| Tool | What it tells you |
| --- | --- |
| Actual execution plan (SSMS, Ctrl+M) | Scans vs seeks, key lookups, row estimate errors, missing index hints |
| `SET STATISTICS IO, TIME ON` | Logical reads and CPU per statement |
| Query Store | Regressed queries over time, plan changes, top resource consumers (your `TagWith` comment is in the query text) |
| `sys.dm_exec_query_stats` | Top queries by CPU/reads since the plan was cached |

See the SQL section's "Query Performance & Execution Plans" and "Indexes" pages for reading plans and designing indexes.

**In .NET**

- **BenchmarkDotNet** for micro-benchmarks of a query shape (tracking vs no-tracking, compiled vs not). Run in Release against a real local SQL Server.
- **MiniProfiler** (`MiniProfiler.EntityFrameworkCore`) shows the SQL and timings per web request in the browser: the fastest way to spot N+1.
- **OpenTelemetry / Application Insights**: dependency calls per request; dozens of SQL calls per request is a red flag.

```csharp
[MemoryDiagnoser]
public class ClaimReadBenchmarks
{
    private ClaimsDbContext _db = null!;
    [GlobalSetup] public void Setup() => _db = new ClaimsDbContext(Options.Build());

    [Benchmark(Baseline = true)]
    public Task<List<Claim>> Tracked() => _db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToListAsync();

    [Benchmark]
    public Task<List<Claim>> NoTracking() => _db.Claims.AsNoTracking().Where(c => c.Status == ClaimStatus.Pending).ToListAsync();
}
```

## 2. The Top Issues and Their Fixes

| Problem | Symptom | Fix |
| --- | --- | --- |
| **N+1 queries** | Same SQL repeated per row in the log | `Include` or, better, a `Select` projection; never query inside a loop |
| **Over-fetching** | `SELECT` of every column, wide rows, entities returned from APIs | Project only the needed columns to a DTO |
| **Tracking on reads** | High memory/CPU on list endpoints | `AsNoTracking()` or projections; `NoTracking` as context default for read-heavy apps |
| **Missing indexes** | Clustered index scans, high logical reads | `HasIndex` on filter/join/sort columns; check the plan |
| **Cartesian explosion** | Several collection `Include`s, huge row counts | `AsSplitQuery()` or projection |
| **Client evaluation** | `could not be translated` exception, or `ToList()` before `Where` | Keep filters translatable; filter before materialising |
| **Large `Skip` offsets** | Page 5,000 is slow | Keyset (seek) pagination |
| **Chatty `SaveChanges`** | `SaveChangesAsync` inside a loop | One `SaveChangesAsync` for the batch; `ExecuteUpdate`/`ExecuteDelete` for set-based work |
| **Unbounded results** | List endpoint returns 100k rows | Always paginate; `Take` a maximum |
| **Huge `Contains` lists** | Plan cache bloat or slow parameter handling | Table-valued parameter, temp table, or a join |
| **Sync I/O** | Thread pool starvation under load | `ToListAsync`, `SaveChangesAsync`, pass `CancellationToken` |
| **Lazy loading in APIs** | Hidden queries during serialisation | Turn it off; use projections |

## 3. Defining Indexes in the Model

Indexes defined with `HasIndex` go into migrations, so every environment gets them.

```csharp
public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        // Plain non-clustered index for filtering by status
        b.HasIndex(c => c.Status)
         .HasDatabaseName("IX_Claims_Status");

        // Composite: "claims of a policy, newest first"
        b.HasIndex(c => new { c.PolicyId, c.ClaimDate })
         .IsDescending(false, true);                            // EF Core 7+

        // Covering index: INCLUDE avoids key lookups for the pending-claims list
        b.HasIndex(c => new { c.Status, c.ClaimDate })
         .IncludeProperties(c => new { c.Amount, c.HospitalId }) // SQL Server only
         .HasDatabaseName("IX_Claims_Status_ClaimDate");

        // Filtered index: only pending rows (small, hot)
        b.HasIndex(c => c.ClaimDate)
         .HasFilter("[Status] = 'Pending'")
         .HasDatabaseName("IX_Claims_Pending_ClaimDate");
    }
}

// Unique index (business key)
modelBuilder.Entity<Policy>().HasIndex(p => p.PolicyNo).IsUnique();
```

```sql
-- Generated SQL (SQL Server, simplified) in the migration
CREATE INDEX [IX_Claims_Status_ClaimDate] ON [Claims] ([Status], [ClaimDate]) INCLUDE ([Amount], [HospitalId]);
CREATE INDEX [IX_Claims_Pending_ClaimDate] ON [Claims] ([ClaimDate]) WHERE [Status] = 'Pending';
CREATE UNIQUE INDEX [IX_Policies_PolicyNo] ON [Policies] ([PolicyNo]);
```

**Notes**

- EF Core creates an index for every foreign key by convention (`IX_Claims_PolicyId`, `IX_Claims_HospitalId`). A composite index that starts with the FK column (`PolicyId, ClaimDate`) makes the single-column one redundant; EF removes it automatically when the FK is covered.
- Unique indexes on nullable columns get a filter `WHERE [Col] IS NOT NULL` by default on SQL Server.
- Online index builds: `.IsCreatedOnline()` (SQL Server Enterprise / Azure SQL). Fill factor: `.HasFillFactor(90)`.
- Index for the query you run. A filtered index is only used when the query's predicate matches the filter (here a constant `'Pending'`, not a parameter).

## 4. AsNoTracking and Projections

```csharp
// Entities, read-only
var claims = await db.Claims.AsNoTracking()
    .Where(c => c.Status == ClaimStatus.Pending)
    .ToListAsync(ct);

// Projection: only the columns needed, never tracked, joins written by EF
public record PendingClaimRow(int ClaimId, string PolicyNo, string Patient, string Hospital, DateOnly ClaimDate, decimal Amount);

var rows = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .OrderBy(c => c.ClaimDate)
    .Select(c => new PendingClaimRow(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name,
                                     c.Hospital.Name, c.ClaimDate, c.Amount))
    .ToListAsync(ct);
// 1002  POL-1001  Ravi Kumar  Lifeline   2025-09-02  120000.00
// 1007  POL-1004  Kavya Nair  City Care  2025-11-05   15000.00
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [p].[PolicyNo], [p0].[Name], [h].[Name], [c].[ClaimDate], [c].[Amount]
FROM [Claims] AS [c]
INNER JOIN [Policies] AS [p] ON [c].[PolicyId] = [p].[PolicyId]
INNER JOIN [Patients] AS [p0] ON [p].[PatientId] = [p0].[PatientId]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE [c].[Status] = 'Pending'
ORDER BY [c].[ClaimDate]
```

| Read style | Change tracker | Columns | Relative cost |
| --- | --- | --- | --- |
| Tracked entities | Snapshot per entity | All | Highest |
| `AsNoTracking()` entities | None | All | Lower |
| `AsNoTrackingWithIdentityResolution()` | Temporary, per query | All | Between the two |
| `Select` to DTO | None | Only selected | Lowest |

Make no-tracking the default in a read-mostly app: `o.UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking)`, then `AsTracking()` for load-modify-save.

## 5. Split Queries

```csharp
// Patients with policies and claims: two collection levels
var patients = await db.Patients.AsNoTracking()
    .Include(p => p.Policies).ThenInclude(po => po.Claims)
    .AsSplitQuery()
    .ToListAsync(ct);
```

Single query: one row per (patient, policy, claim) with every patient and policy column repeated. With 3 sibling collections of 50 rows each that is 125,000 rows per parent. Split query: one SQL statement per include level, joined in memory by EF. Consider a transaction (or snapshot isolation) if consistency across the statements matters. See the Loading Related Data page for details.

## 6. Compiled Queries and Compiled Models

**Compiled queries** skip building the cache key from the expression tree on each call. Only worth it on very hot paths (thousands of calls per second).

```csharp
public static class ClaimQueries
{
    public static readonly Func<ClaimsDbContext, int, CancellationToken, Task<ClaimSummary?>> ById =
        EF.CompileAsyncQuery((ClaimsDbContext db, int id, CancellationToken ct) =>
            db.Claims.AsNoTracking()
              .Where(c => c.ClaimId == id)
              .Select(c => new ClaimSummary(c.ClaimId, c.Hospital.Name, c.Amount, c.Status))
              .FirstOrDefault());

    public static readonly Func<ClaimsDbContext, ClaimStatus, IAsyncEnumerable<Claim>> ByStatus =
        EF.CompileAsyncQuery((ClaimsDbContext db, ClaimStatus s) => db.Claims.Where(c => c.Status == s));
}

var summary = await ClaimQueries.ById(db, 1001, ct);   // City Care, 45000, Settled
```

Limits: the query shape is fixed (no conditional `Where`), and you call it with the context as the first argument.

**Compiled models** cut **startup** time (model building) for large models (hundreds of entity types), not query time.

```bash
dotnet ef dbcontext optimize --output-dir CompiledModels --namespace ClaimsData.CompiledModels
```

```csharp
options.UseSqlServer(cs).UseModel(ClaimsData.CompiledModels.ClaimsDbContextModel.Instance);
```

Regenerate after every model change (EF Core 9+ can do this at build time via MSBuild integration; check the current docs for the property name). Some features (for example global query filters built from context fields in older versions) have limitations with compiled models. NativeAOT also needs **precompiled queries** (EF Core 9+, experimental).

## 7. DbContext Pooling

`AddDbContextPool` reuses context instances instead of allocating a new one (and its services) per request.

```csharp
builder.Services.AddDbContextPool<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb")),
    poolSize: 1024);                                     // default is 1024
```

Rules: the context constructor takes only `DbContextOptions<ClaimsDbContext>`; do not inject scoped services into it; state set on the instance (fields) is **not** reset unless you reset it. For per-request state such as a tenant id, use `IDbContextFactory` with `AddPooledDbContextFactory` plus a scoped wrapper that sets the field. Gains show up only at high request rates; measure.

## 8. Batching and Bulk Operations

**SaveChanges batching:** EF sends many INSERT/UPDATE/DELETE statements in one round trip.

```csharp
// BAD: 1,000 round trips and 1,000 transactions
foreach (var dto in imported) { db.Claims.Add(Map(dto)); await db.SaveChangesAsync(ct); }

// GOOD: batched into a few round trips, one transaction
db.Claims.AddRange(imported.Select(Map));
await db.SaveChangesAsync(ct);

// Tune batch size if needed (SQL Server provider default is around 42 statements per batch)
o.UseSqlServer(cs, sql => sql.MaxBatchSize(100));
```

For very large imports, call `SaveChangesAsync` every N rows and `db.ChangeTracker.Clear()` so the tracker does not grow without limit.

**Set-based updates and deletes (EF Core 7+):** one statement, no loading, no tracking.

```csharp
int n = await db.Claims
    .Where(c => c.Status == ClaimStatus.Approved && c.ClaimDate < new DateOnly(2025, 8, 1))
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled), ct);   // 1 row: 1003

await db.Claims.Where(c => c.Status == ClaimStatus.Rejected).ExecuteDeleteAsync(ct);   // 1 row: 1004
```

They bypass the change tracker, `SaveChanges` interceptors and concurrency tokens (see the Saving Data: Add, Update & Delete page).

**Bulk insert options**

| Option | Speed | Notes |
| --- | --- | --- |
| `AddRange` + `SaveChanges` | Fine up to a few thousand rows | Batched INSERTs (MERGE with OUTPUT for generated keys) |
| `SqlBulkCopy` | Very fast (100k+ rows) | ADO.NET, no EF features; share EF's connection/transaction |
| Third-party libraries (EFCore.BulkExtensions, Entity Framework Extensions, linq2db.EntityFrameworkCore) | Fast, EF-model-aware | Check licence and EF Core 10 support before adopting |

```csharp
// SqlBulkCopy sharing EF's connection and transaction
var conn = (SqlConnection)db.Database.GetDbConnection();
await db.Database.OpenConnectionAsync(ct);
await using var tx = await db.Database.BeginTransactionAsync(ct);

using var bulk = new SqlBulkCopy(conn, SqlBulkCopyOptions.Default, (SqlTransaction)tx.GetDbTransaction())
{ DestinationTableName = "dbo.Claims", BatchSize = 5000 };
bulk.ColumnMappings.Add("ClaimId", "ClaimId");   // map every column you load
// ... other mappings
await bulk.WriteToServerAsync(claimsDataTable, ct);
await tx.CommitAsync(ct);
```

## 9. Parameterisation and the Plan Cache

SQL Server caches one plan per distinct SQL text. EF parameterises variables (`@status`) so one plan is reused, but **constants are inlined**, and some shapes produce many distinct texts.

```csharp
var status = ClaimStatus.Pending;
db.Claims.Where(c => c.Status == status);             // WHERE [c].[Status] = @status   (one plan)
db.Claims.Where(c => c.Status == ClaimStatus.Pending);// WHERE [c].[Status] = 'Pending' (constant)
```

**`Contains` with a list**

```csharp
int[] ids = [1001, 1003, 1007];
var some = await db.Claims.Where(c => ids.Contains(c.ClaimId)).ToListAsync(ct);
```

| EF version | Translation (SQL Server) | Trade-off |
| --- | --- | --- |
| EF Core 7 and earlier | `IN (1001, 1003, 1007)` with constants | A new plan for every distinct list: plan cache pollution |
| EF Core 8/9 | `IN (SELECT [value] FROM OPENJSON(@ids) WITH ([value] int '$'))`, one JSON string parameter | One plan, but the optimizer cannot see the list size, so estimates can be poor |
| EF Core 9 | Same, plus opt-outs: `EF.Constant(ids)` per query, or `TranslateParameterizedCollectionsToConstants()` globally | Pick per query |
| EF Core 10 | Default changes to expanding the list into individual scalar parameters, padded to a few fixed sizes to limit plan variations (hedged: check the docs for the exact option names to switch modes) | Good estimates, bounded plan count |

```sql
-- Generated SQL (SQL Server, simplified), EF Core 8/9
SELECT [c].[ClaimId], ...
FROM [Claims] AS [c]
WHERE [c].[ClaimId] IN (SELECT [i].[value] FROM OPENJSON(@ids) WITH ([value] int '$') AS [i])
```

**Huge lists** (thousands of ids): do not send them through `Contains`. Bulk insert into a temp/staging table and join, or use a table-valued parameter through raw SQL. SQL Server also has a 2,100 parameter limit per command.

**Other plan-cache tips:** avoid building SQL strings with concatenated values (`FromSqlRaw($"... {x}")` is also an injection risk); watch out for parameter sniffing on skewed columns (`Status`), handled in SQL with `OPTION (RECOMPILE)` or `OPTIMIZE FOR` (a `DbCommandInterceptor` or a tagged query can add hints).

## 10. Large Skip Offsets: Keyset Pagination

```csharp
// Offset: SQL Server still reads and discards (page-1)*size rows
var page = await db.Claims.OrderBy(c => c.ClaimId).Skip(5000 * 50).Take(50).ToListAsync(ct);

// Keyset: seeks directly using the index on ClaimId
var next = await db.Claims.AsNoTracking()
    .Where(c => c.ClaimId > lastSeenId)
    .OrderBy(c => c.ClaimId)
    .Take(50)
    .ToListAsync(ct);
```

Keyset needs a unique, indexed sort key (add the id as a tie-breaker: `ORDER BY ClaimDate, ClaimId`). It cannot jump to page N; it suits infinite scroll and exports. See the Pagination & Dynamic Queries page.

## 11. Streaming with AsAsyncEnumerable

`ToListAsync` buffers every row in memory. For exports and large reports, stream:

```csharp
await foreach (var row in db.Claims.AsNoTracking()
                   .Select(c => new { c.ClaimId, c.Amount, c.Status })
                   .AsAsyncEnumerable()
                   .WithCancellation(ct))
{
    await writer.WriteLineAsync($"{row.ClaimId},{row.Amount},{row.Status}");
}
```

- Memory stays flat; the connection stays open until the loop ends, so keep the loop body fast and do not run another query on the same context inside it (unless MARS is on).
- Do not stream with tracking on: the tracker would still hold every entity.
- An ASP.NET Core endpoint can return `IAsyncEnumerable<T>` directly and System.Text.Json streams it.
- With retrying execution strategies, buffering is the default because a retry cannot replay a half-consumed stream.

## 12. Connection Resiliency Cost

```csharp
o.UseSqlServer(cs, sql => sql.EnableRetryOnFailure(maxRetryCount: 5, maxRetryDelay: TimeSpan.FromSeconds(10), errorNumbersToAdd: null));
```

| Effect | Detail |
| --- | --- |
| Buffering | Queries are buffered so they can be retried (more memory for big results) |
| User transactions | Must be wrapped in `db.Database.CreateExecutionStrategy().ExecuteAsync(...)` |
| Latency on failure | Retries with back-off add seconds; set `CommandTimeout` and an overall request timeout |
| Duplicate writes | A commit can succeed while the client sees a failure; design idempotent writes or verify on retry |

Worth it for Azure SQL and cloud networks; less important on a stable on-premises server.

## 13. Case Study: The Claims Dashboard (Illustrative)

A dashboard listed every claim with patient, hospital, and per-policy claim counts. With 200,000 claims seeded into a test copy of TechNotesDb, the endpoint took several seconds.

**Before**

```csharp
var claims = await db.Claims.ToListAsync(ct);                        // all columns, tracked, all rows
var result = new List<DashboardRow>();
foreach (var c in claims.Where(c => c.ClaimDate.Year == 2025))       // filtered in memory
{
    var policy   = await db.Policies.Include(p => p.Patient).FirstAsync(p => p.PolicyId == c.PolicyId, ct);  // N+1
    var hospital = await db.Hospitals.FindAsync([c.HospitalId], ct);                                          // N+1 (cached after first)
    var count    = await db.Claims.CountAsync(x => x.PolicyId == c.PolicyId, ct);                             // N+1
    result.Add(new DashboardRow(c.ClaimId, policy.Patient.Name, hospital!.Name, c.Amount, count));
}
```

**After**

```csharp
var from = new DateOnly(2025, 1, 1); var to = new DateOnly(2026, 1, 1);
var result = await db.Claims
    .TagWith("Dashboard.Claims2025")
    .Where(c => c.ClaimDate >= from && c.ClaimDate < to)               // sargable range, uses an index
    .OrderByDescending(c => c.ClaimDate).ThenBy(c => c.ClaimId)
    .Select(c => new DashboardRow(c.ClaimId, c.Policy.Patient.Name, c.Hospital.Name, c.Amount,
                                  c.Policy.Claims.Count()))           // correlated subquery in SQL
    .Take(100)                                                        // paginate
    .ToListAsync(ct);
// plus: b.HasIndex(c => c.ClaimDate).IncludeProperties(c => new { c.PolicyId, c.HospitalId, c.Amount });
```

| Step | Round trips | Rows read from DB | Time (illustrative) |
| --- | --- | --- | --- |
| Original | ~3 per claim | 200,000 + N lookups | 9,800 ms |
| Filter in SQL with a date range | ~3 per 2025 claim | ~90,000 | 5,100 ms |
| Projection replaces the loop (1 query) | 1 | ~90,000 | 640 ms |
| Add `Take(100)` paging | 1 | 100 | 45 ms |
| Covering index on `ClaimDate` | 1 | 100 (index seek) | 8 ms |

The numbers are illustrative to show the order of magnitude; the lesson is the order of fixes: round trips first, then rows, then columns, then indexes, then micro-optimisations such as compiled queries.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Measure first: SQL logging, `TagWith`, execution plans, Query Store, MiniProfiler, BenchmarkDotNet.
- Round trips dominate: fix N+1 and `SaveChanges` in loops before anything else.
- Read with projections to DTOs; otherwise `AsNoTracking()`.
- Define indexes with `HasIndex` (composite, `IncludeProperties`, `HasFilter`, `IsUnique`) so they ship with migrations.
- `AsSplitQuery()` for multiple collection includes; keyset pagination for deep pages.
- `ExecuteUpdateAsync`/`ExecuteDeleteAsync` for set-based changes; `SqlBulkCopy` for large inserts.
- Compiled queries help hot paths a little; compiled models help startup for large models.
- `AddDbContextPool` reduces per-request allocation; the context must be stateless.
- `Contains` translation changed across versions (constants → OPENJSON in 8 → padded parameters by default in 10); avoid huge lists.
- Stream big results with `AsAsyncEnumerable`; resiliency buffering trades memory for retries.

**Cheat sheet**

```csharp
db.Claims.TagWith("Feature.Query").TagWithCallSite();
o.LogTo(Console.WriteLine, [DbLoggerCategory.Database.Command.Name], LogLevel.Information);
db.Claims.Where(...).ToQueryString();

b.HasIndex(c => new { c.Status, c.ClaimDate }).IncludeProperties(c => new { c.Amount }).HasFilter("[Status] = 'Pending'");
b.HasIndex(p => p.PolicyNo).IsUnique();

db.Claims.AsNoTracking();  o.UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking);
db.Claims.Select(c => new Row(c.ClaimId, c.Hospital.Name));
db.Patients.Include(p => p.Policies).ThenInclude(p => p.Claims).AsSplitQuery();
static readonly Func<ClaimsDbContext, int, CancellationToken, Task<Claim?>> Q =
    EF.CompileAsyncQuery((ClaimsDbContext db, int id, CancellationToken ct) => db.Claims.FirstOrDefault(c => c.ClaimId == id));
// dotnet ef dbcontext optimize  ->  o.UseModel(ClaimsDbContextModel.Instance)
services.AddDbContextPool<ClaimsDbContext>(o => o.UseSqlServer(cs));
db.Claims.Where(...).ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled));
db.Claims.Where(c => c.ClaimId > lastId).OrderBy(c => c.ClaimId).Take(50);      // keyset
await foreach (var r in query.AsAsyncEnumerable()) { }
```

**Checklist**

- [ ] Turn on SQL logging and tag a query with `TagWith`
- [ ] Find a query in Query Store by its tag and read its plan
- [ ] Reproduce and fix an N+1 problem with a projection
- [ ] Add a covering and a filtered index with `HasIndex` and inspect the migration
- [ ] Benchmark tracked vs no-tracking vs projection with BenchmarkDotNet
- [ ] Replace a `SaveChanges`-in-a-loop with one batched save
- [ ] Convert offset paging to keyset paging
- [ ] Explain how `Contains` with a list is translated in EF Core 8 and 10
- [ ] Stream an export with `AsAsyncEnumerable`

**Interview questions (short answers)**

1. **How do you find slow EF Core queries?** Log SQL with durations, tag queries, check Query Store / execution plans, and use MiniProfiler or APM to count calls per request.
2. **What is the N+1 problem and the fix?** One query per row for related data; fix with a projection or `Include`.
3. **Why use `AsNoTracking`?** No snapshots or identity map, so less memory and CPU for read-only queries.
4. **Why are projections usually fastest?** Fewer columns, no tracking, and EF writes the joins in one query.
5. **What is cartesian explosion?** Row multiplication from joining several collections in one query; fix with `AsSplitQuery`.
6. **How do you define a covering index in EF?** `HasIndex(...).IncludeProperties(...)` (SQL Server).
7. **Compiled query vs compiled model?** Compiled query skips per-call query cache work for a hot query; compiled model speeds up startup by pre-building the model.
8. **What does DbContext pooling do and its rule?** Reuses context instances; the context must not hold per-request state or scoped dependencies.
9. **How do you bulk insert 1 million rows?** `SqlBulkCopy` (or a bulk library), not `SaveChanges`.
10. **What do `ExecuteUpdate`/`ExecuteDelete` bypass?** The change tracker, `SaveChanges` interceptors and automatic concurrency checks.
11. **Why are large `Skip` values slow?** The server still reads and discards skipped rows; use keyset pagination.
12. **How is `ids.Contains(x)` translated in EF Core 8?** As `IN (SELECT value FROM OPENJSON(@ids))` with one JSON parameter.
13. **When use `AsAsyncEnumerable`?** Large result sets you process row by row, to avoid buffering everything.
14. **What is the cost of `EnableRetryOnFailure`?** Buffered queries and manual transactions must run inside the execution strategy.
15. **What is the right order of fixes?** Round trips, then rows, then columns, then indexes, then micro-optimisations.
