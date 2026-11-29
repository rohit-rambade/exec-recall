# EF Core in Depth

The parts of EF Core that decide whether ClaimsApi is fast and correct under load: change tracking, no-tracking reads, loading related data, the N+1 problem, projections, split queries, raw SQL, bulk updates and deletes, transactions, optimistic concurrency, logging SQL, compiled queries, global query filters and a performance checklist.

Builds on the Entity Framework Core with SQL Server page (`ClaimsDbContext`, entities and `ClaimService`).

## 1. Change Tracking and Entity States

Every entity the context knows about has a state. `SaveChanges` turns states into SQL.

| State | Meaning | `SaveChanges` does |
| --- | --- | --- |
| `Detached` | Not tracked by this context | Nothing |
| `Unchanged` | Loaded and not modified | Nothing |
| `Added` | New, `Add()` was called | `INSERT` |
| `Modified` | Loaded and at least one property changed | `UPDATE` (changed columns only) |
| `Deleted` | `Remove()` was called | `DELETE` |

```csharp
var claim = await db.Claims.FirstAsync(c => c.ClaimId == 1002);       // Unchanged
Console.WriteLine(db.Entry(claim).State);                              // Unchanged

claim.Amount = 110000;                                                 // detected at SaveChanges/DetectChanges
db.ChangeTracker.DetectChanges();
Console.WriteLine(db.Entry(claim).State);                              // Modified
Console.WriteLine(db.Entry(claim).Property(c => c.Amount).OriginalValue); // 120000

await db.SaveChangesAsync();                                           // UPDATE [Claims] SET [Amount] = @p0 WHERE [ClaimId] = @p1
Console.WriteLine(db.Entry(claim).State);                              // Unchanged
```

**How changes are detected:** when an entity is loaded, EF stores a snapshot of its original values. `DetectChanges` (called automatically by `SaveChanges` and some other APIs) compares current values with the snapshot.

**Updating a detached entity** (e.g. built from a request) without loading it first:

```csharp
var claim = new Claim { ClaimId = 1002, Amount = 110000 /* other props must be correct too! */ };
db.Claims.Update(claim);         // marks ALL properties Modified -> UPDATE every column
// or attach and mark specific properties:
db.Attach(claim);
db.Entry(claim).Property(c => c.Amount).IsModified = true;   // UPDATE only Amount
await db.SaveChangesAsync();
```

`Update()` on a partially filled object overwrites other columns with defaults. In APIs, prefer load-modify-save, or `ExecuteUpdateAsync` for set-based changes (section 8).

**Useful change tracker APIs:** `db.ChangeTracker.Entries()`, `db.ChangeTracker.HasChanges()`, `db.ChangeTracker.Clear()` (detach everything, useful in long-running loops), `db.ChangeTracker.DebugView.LongView`.

## 2. AsNoTracking for Reads

Tracking costs memory and CPU (snapshots, identity resolution). Read-only queries do not need it.

```csharp
var pending = await db.Claims
    .AsNoTracking()
    .Where(c => c.Status == ClaimStatus.Pending)
    .ToListAsync(ct);
```

| Option | Tracking | Identity resolution | Use for |
| --- | --- | --- | --- |
| Default | Yes | Yes | Load-modify-save |
| `AsNoTracking()` | No | No (same row twice = two objects) | Read-only entity queries |
| `AsNoTrackingWithIdentityResolution()` | No | Yes | Read-only graphs where duplicates matter |
| Projection with `Select` to DTO | No (DTOs are never tracked) | n/a | API reads (best) |

Make no-tracking the default for a read-heavy context and opt in with `AsTracking()` where needed:

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(cs)
    .UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));
```

## 3. Loading Related Data

Navigations (`claim.Policy`, `policy.Claims`) are **not** loaded automatically.

### 3.1 Eager loading: Include / ThenInclude

```csharp
var claim = await db.Claims
    .Include(c => c.Hospital)
    .Include(c => c.Policy)
        .ThenInclude(p => p!.Patient)
    .FirstOrDefaultAsync(c => c.ClaimId == 1001, ct);

// Filtered include (EF Core 5+): only pending claims of each policy
var policies = await db.Policies
    .Include(p => p.Claims.Where(c => c.Status == ClaimStatus.Pending).OrderBy(c => c.ClaimDate))
    .ToListAsync(ct);
```

Generates JOINs in a single query. Loads full entities (all columns).

### 3.2 Explicit loading

Load a navigation later, on demand:

```csharp
var policy = await db.Policies.FirstAsync(p => p.PolicyId == 1, ct);
await db.Entry(policy).Collection(p => p.Claims).LoadAsync(ct);       // collection
await db.Entry(policy).Reference(p => p.Patient).LoadAsync(ct);       // reference

// Query a navigation without loading all of it
int pendingCount = await db.Entry(policy).Collection(p => p.Claims).Query()
    .CountAsync(c => c.Status == ClaimStatus.Pending, ct);
```

### 3.3 Lazy loading (and why to avoid it in APIs)

Navigations load automatically on first access, via proxies:

```csharp
// dotnet add package Microsoft.EntityFrameworkCore.Proxies
options.UseSqlServer(cs).UseLazyLoadingProxies();
// requires navigations to be `public virtual`
```

Why to avoid it in a web API:

- **Hidden N+1 queries**: a loop touching `claim.Policy.Patient.Name` fires queries silently.
- **Serialization surprises**: returning an entity makes the JSON serializer walk every navigation, loading the whole database or failing on cycles.
- **Synchronous I/O**: lazy loads are sync, blocking threads.
- **Disposed context errors** when accessed after the request scope ends.

| Strategy | Queries | Control | Recommended for APIs |
| --- | --- | --- | --- |
| Eager (`Include`) | 1 (or split) | Explicit, at query time | Yes, when you need entities |
| Explicit (`Load`) | 1 per load | Explicit, later | Occasionally |
| Lazy | 1 per navigation access | Implicit | No |
| Projection (`Select`) | 1 | Exactly the columns needed | **Best for reads** |

## 4. The N+1 Problem

**N+1** = 1 query for the list + 1 query per item for related data.

```csharp
// BAD: N+1 (with lazy loading or explicit loading in a loop)
var claims = await db.Claims.ToListAsync(ct);                  // 1 query: 7 claims
var result = new List<ClaimDto>();
foreach (var c in claims)
{
    await db.Entry(c).Reference(x => x.Policy).LoadAsync(ct);   // +1 per claim
    await db.Entry(c.Policy!).Reference(x => x.Patient).LoadAsync(ct); // +1 per claim
    await db.Entry(c).Reference(x => x.Hospital).LoadAsync(ct); // +1 per claim
    result.Add(new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                            c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()));
}
// 7 claims -> up to 1 + 7*3 = 22 round trips. 10,000 claims -> 30,001.
```

(EF avoids re-querying entities already tracked, so the real count can be lower, but it still grows with N.)

**Fix 1: eager loading**

```csharp
var claims = await db.Claims
    .AsNoTracking()
    .Include(c => c.Policy).ThenInclude(p => p!.Patient)
    .Include(c => c.Hospital)
    .ToListAsync(ct);                                           // 1 query with JOINs
```

**Fix 2 (best): projection**

```csharp
var dtos = await db.Claims
    .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                              c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
    .ToListAsync(ct);                                           // 1 query, only 8 columns
```

**How to spot N+1:** the SQL log shows the same query repeated with different parameter values; Application Insights/OpenTelemetry shows dozens of DB dependency calls per request.

## 5. Projections with Select

Projections fetch only what you need, are never tracked, and let EF write the JOINs.

```csharp
// Totals per hospital, computed in SQL
var byHospital = await db.Claims
    .GroupBy(c => c.Hospital!.Name)
    .Select(g => new
    {
        Hospital = g.Key,
        Count = g.Count(),
        TotalAmount = g.Sum(c => c.Amount),
        TotalApproved = g.Sum(c => c.ApprovedAmount ?? 0)
    })
    .OrderByDescending(x => x.TotalAmount)
    .ToListAsync(ct);

// Nested projection: a patient with their policies and claim counts
public record PolicySummary(string PolicyNo, decimal SumInsured, int ClaimCount, decimal Claimed);
public record PatientDetailDto(int PatientId, string Name, string City, List<PolicySummary> Policies);

var patient = await db.Patients
    .Where(p => p.PatientId == 101)
    .Select(p => new PatientDetailDto(
        p.PatientId, p.Name, p.City,
        p.Policies.Select(po => new PolicySummary(
            po.PolicyNo, po.SumInsured, po.Claims.Count, po.Claims.Sum(c => c.Amount))).ToList()))
    .FirstOrDefaultAsync(ct);
```

**Pitfall:** calling a C# method inside `Select` that EF cannot translate is allowed only in the **final** projection (client evaluation). In `Where`, `OrderBy` or `GroupBy` it throws `InvalidOperationException: The LINQ expression ... could not be translated`.

## 6. Split Queries

Including **multiple collections** in one query produces a JOIN whose row count is the product of the collections (cartesian explosion).

```csharp
// One query: patients x policies x claims rows, patient columns repeated many times
var patients = await db.Patients
    .Include(p => p.Policies).ThenInclude(po => po.Claims)
    .AsSplitQuery()                 // one SQL query per Include level instead
    .ToListAsync(ct);
```

| | Single query (default) | Split query |
| --- | --- | --- |
| Round trips | 1 | One per collection include |
| Data duplication | High with multiple collections | None |
| Consistency | Atomic snapshot | Data can change between queries (use a transaction if it matters) |
| Use when | References or one small collection | Several or large collections |

Global default: `UseSqlServer(cs, o => o.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery))`, then opt out with `AsSingleQuery()`. EF logs a warning when it detects multiple collection includes in single-query mode.

## 7. Raw SQL

LINQ covers most needs; drop to SQL for hints, stored procedures, complex reporting or features EF does not translate.

```csharp
// FromSql: entity query from SQL (interpolated values become PARAMETERS - safe)
var status = "Pending";
var pending = await db.Claims
    .FromSql($"SELECT * FROM Claims WHERE Status = {status}")
    .Include(c => c.Hospital)              // composable: EF wraps it as a subquery
    .OrderBy(c => c.ClaimDate)
    .ToListAsync(ct);

// Stored procedure
var claims = await db.Claims.FromSql($"EXEC dbo.GetClaimsByPolicy @PolicyId = {policyId}").ToListAsync(ct);

// SqlQuery: unmapped types / scalars (EF Core 7+ scalars, EF Core 8+ unmapped types)
public record HospitalTotal(string Name, decimal Total);
var totals = await db.Database.SqlQuery<HospitalTotal>($"""
    SELECT h.Name, SUM(c.Amount) AS Total
    FROM Claims c JOIN Hospitals h ON h.HospitalId = c.HospitalId
    GROUP BY h.Name
    """).ToListAsync(ct);

var maxAmount = await db.Database.SqlQuery<decimal>($"SELECT MAX(Amount) AS Value FROM Claims").SingleAsync(ct);

// ExecuteSql: non-query commands
int rows = await db.Database.ExecuteSqlAsync($"UPDATE Claims SET Status = 'Settled' WHERE Status = 'Approved' AND ClaimDate < {cutoff}", ct);
```

**SQL injection warning**

| API | Interpolated `{value}` | Safe? |
| --- | --- | --- |
| `FromSql`, `SqlQuery`, `ExecuteSql` (and `...Interpolated`) | Converted to `DbParameter` | Yes |
| `FromSqlRaw`, `SqlQueryRaw`, `ExecuteSqlRaw` with string concatenation | Inlined into SQL text | **No** |
| `...Raw` with `{0}` placeholders and separate args | Parameterised | Yes |

`FromSql` must return all columns of the entity with matching names; scalar `SqlQuery<T>` expects the column to be named `Value` when composed.

## 8. Bulk Updates and Deletes: ExecuteUpdateAsync / ExecuteDeleteAsync (.NET 7+)

These run a single `UPDATE`/`DELETE` directly in the database, **without loading entities** and **without the change tracker**.

```csharp
// Settle all approved claims older than 30 days: one UPDATE statement
var cutoff = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(-30));
int settled = await db.Claims
    .Where(c => c.Status == ClaimStatus.Approved && c.ClaimDate < cutoff)
    .ExecuteUpdateAsync(s => s
        .SetProperty(c => c.Status, ClaimStatus.Settled), ct);

// Set one property from another
await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending && c.Amount <= 10000)
    .ExecuteUpdateAsync(s => s
        .SetProperty(c => c.ApprovedAmount, c => c.Amount)
        .SetProperty(c => c.Status, ClaimStatus.Approved), ct);

// Delete rejected claims for an expired policy: one DELETE
int deleted = await db.Claims
    .Where(c => c.Status == ClaimStatus.Rejected && c.Policy!.EndDate < DateOnly.FromDateTime(DateTime.UtcNow))
    .ExecuteDeleteAsync(ct);

// Delete by id without loading
int n = await db.Claims.Where(c => c.ClaimId == id).ExecuteDeleteAsync(ct);
if (n == 0) return ServiceResult<bool>.NotFound();
```

```sql
UPDATE [c] SET [c].[Status] = 'Settled'
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Approved' AND [c].[ClaimDate] < @cutoff
```

Caveats: they bypass the change tracker (already-tracked entities become stale), do not run `SaveChanges` interceptors or concurrency checks automatically, and execute immediately (not part of a later `SaveChanges` unless you share a transaction). In EF Core 10, `ExecuteUpdateAsync` also accepts a regular (non-expression) lambda, making conditional setters easier.

## 9. Transactions

`SaveChangesAsync` is already atomic: all changes in one call commit or roll back together. Use an explicit transaction when you need **several** `SaveChanges`/`ExecuteUpdate`/raw SQL calls to succeed or fail as one.

```csharp
public async Task<ServiceResult<ClaimDto>> ApproveAndSettleAsync(int id, decimal amount, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);
    try
    {
        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null) return ServiceResult<ClaimDto>.NotFound();

        claim.ApprovedAmount = amount;
        claim.Status = ClaimStatus.Approved;
        await db.SaveChangesAsync(ct);

        await db.Database.ExecuteSqlAsync(
            $"INSERT INTO Payments (ClaimId, Amount, PaidOn) VALUES ({id}, {amount}, {DateTime.UtcNow})", ct);

        claim.Status = ClaimStatus.Settled;
        await db.SaveChangesAsync(ct);

        await tx.CommitAsync(ct);
        return ServiceResult<ClaimDto>.Success((await GetByIdAsync(id, ct))!);
    }
    catch
    {
        await tx.RollbackAsync(ct);     // also happens automatically on dispose without commit
        throw;
    }
}
```

Notes:

- With `EnableRetryOnFailure`, user-initiated transactions must be wrapped in the execution strategy: `await db.Database.CreateExecutionStrategy().ExecuteAsync(async () => { ... })`, otherwise EF throws.
- Isolation level: `BeginTransactionAsync(IsolationLevel.Serializable, ct)` (needs `System.Data`).
- Savepoints: `await tx.CreateSavepointAsync("BeforeSettle")` and `RollbackToSavepointAsync`.
- `TransactionScope` works but distributed transactions across databases are limited; prefer a single `DbContext` transaction.

## 10. Optimistic Concurrency with rowversion

Two claims officers open claim 1002 at the same time. Both approve it with different amounts. Without concurrency control, the last write silently wins.

**Add a concurrency token** (a SQL Server `rowversion` column, which the database changes on every update):

```csharp
public class Claim
{
    // ... existing properties
    public byte[] RowVersion { get; set; } = [];
}

// ClaimConfiguration
b.Property(c => c.RowVersion).IsRowVersion();     // rowversion column, concurrency token
```

```bash
dotnet ef migrations add AddClaimRowVersion
dotnet ef database update
```

Now every `UPDATE`/`DELETE` includes the original value: `UPDATE Claims SET ... WHERE ClaimId = @id AND RowVersion = @originalVersion`. If another update happened in between, zero rows are affected and EF throws `DbUpdateConcurrencyException`.

**Expose the version to clients** (as a base64 string in the DTO or an `ETag` header) so the check spans the read and the later write:

```csharp
public record ApproveClaimRequest(decimal ApprovedAmount);   // version travels in If-Match header

public async Task<ServiceResult<ClaimDto>> ApproveAsync(int id, ApproveClaimRequest req, byte[] expectedVersion, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct);
    if (claim is null) return ServiceResult<ClaimDto>.NotFound();

    // Tell EF which version the client saw
    db.Entry(claim).Property(c => c.RowVersion).OriginalValue = expectedVersion;

    claim.ApprovedAmount = req.ApprovedAmount;
    claim.Status = ClaimStatus.Approved;

    try
    {
        await db.SaveChangesAsync(ct);
    }
    catch (DbUpdateConcurrencyException)
    {
        return ServiceResult<ClaimDto>.Conflict("The claim was modified by someone else. Reload and try again.");
    }
    return ServiceResult<ClaimDto>.Success((await GetByIdAsync(id, ct))!);
}
```

```csharp
// Controller: ETag / If-Match
[HttpPost("{id:int}/approve")]
public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest request,
    [FromHeader(Name = "If-Match")] string? ifMatch, CancellationToken ct)
{
    if (string.IsNullOrEmpty(ifMatch)) return Problem(statusCode: 428, title: "If-Match header required");
    var version = Convert.FromBase64String(ifMatch.Trim('"'));
    var result = await claims.ApproveAsync(id, request, version, ct);
    return result.Error switch
    {
        ServiceError.None     => Ok(result.Value),
        ServiceError.NotFound => NotFound(),
        ServiceError.Conflict => Problem(statusCode: 409, title: "Concurrency conflict", detail: result.Message),
        _                     => Problem(statusCode: 400, detail: result.Message)
    };
}
```

```http
POST /api/claims/1002/approve
If-Match: "AAAAAAAAB9E="
Content-Type: application/json

{ "approvedAmount": 100000 }

HTTP/1.1 409 Conflict
Content-Type: application/problem+json

{ "title": "Concurrency conflict", "status": 409, "detail": "The claim was modified by someone else. Reload and try again." }
```

**Resolution strategies** inside the catch: client wins (refresh original values from `ex.Entries[0].GetDatabaseValuesAsync()` and save again), database wins (reload and discard), or merge. For APIs, returning `409` (or `412 Precondition Failed` when using `If-Match`) and letting the client reload is the standard approach.

Without a rowversion column, mark specific properties with `.IsConcurrencyToken()` (e.g. `Status`), so the update checks their original value.

## 11. Logging Generated SQL

```json
// appsettings.Development.json
{
  "Logging": {
    "LogLevel": {
      "Microsoft.EntityFrameworkCore.Database.Command": "Information"
    }
  }
}
```

```csharp
options.UseSqlServer(cs)
       .EnableSensitiveDataLogging()        // show parameter values (dev only: logs PII)
       .EnableDetailedErrors()
       .LogTo(Console.WriteLine, [DbLoggerCategory.Database.Command.Name], LogLevel.Information);

// See SQL for a query without running it
var sql = db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToQueryString();

// Tag queries so they are identifiable in logs and SQL Server tools
var list = await db.Claims.TagWith("ClaimsController.GetPending").Where(...).ToListAsync(ct);
```

```text
info: Microsoft.EntityFrameworkCore.Database.Command[20101]
      Executed DbCommand (3ms) [Parameters=[@id='1001'], CommandType='Text', CommandTimeout='30']
      SELECT TOP(1) [c].[ClaimId], [p].[PolicyNo], ...
```

Interceptors (`DbCommandInterceptor`, `SaveChangesInterceptor`) let you hook into commands for auditing, slow-query logging or setting audit columns.

## 12. Compiled Queries

EF caches query translation, but each execution still computes a cache key from the expression tree. For very hot queries, precompile:

```csharp
public sealed class ClaimService(ClaimsDbContext db) : IClaimService
{
    private static readonly Func<ClaimsDbContext, int, CancellationToken, Task<ClaimDto?>> GetByIdQuery =
        EF.CompileAsyncQuery((ClaimsDbContext ctx, int id, CancellationToken ct) =>
            ctx.Claims
               .Where(c => c.ClaimId == id)
               .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name, c.Hospital!.Name,
                                         c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
               .FirstOrDefault());

    public Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default) => GetByIdQuery(db, id, ct);
}
```

Gains are modest (microseconds per call); measure before using. EF Core 9+ also has experimental precompiled queries for NativeAOT.

## 13. Global Query Filters (Soft Delete)

Instead of deleting claims, mark them deleted, and filter them out everywhere automatically.

```csharp
public class Claim
{
    // ...
    public bool IsDeleted { get; set; }
    public DateTime? DeletedAtUtc { get; set; }
}

// ClaimConfiguration
b.HasQueryFilter(c => !c.IsDeleted);
b.HasIndex(c => c.IsDeleted).HasFilter("[IsDeleted] = 0");
```

```csharp
// Every query now gets WHERE IsDeleted = 0
var all = await db.Claims.ToListAsync(ct);

// Soft delete
public async Task<ServiceResult<bool>> DeleteAsync(int id, CancellationToken ct = default)
{
    int n = await db.Claims.Where(c => c.ClaimId == id)
        .ExecuteUpdateAsync(s => s
            .SetProperty(c => c.IsDeleted, true)
            .SetProperty(c => c.DeletedAtUtc, DateTime.UtcNow), ct);
    return n == 0 ? ServiceResult<bool>.NotFound() : ServiceResult<bool>.Success(true);
}

// Admin view: include deleted rows
var everything = await db.Claims.IgnoreQueryFilters().ToListAsync(ct);
```

Other uses: multi-tenancy (`c => c.TenantId == _tenantId`, using a field on the context). EF Core 10 adds **named query filters**, so several filters per entity can be disabled individually (`IgnoreQueryFilters(["SoftDelete"])`); older versions allow one filter per entity type.

Caveat: filters also apply to `Include` and navigation loading, and a required navigation to a filtered-out entity can make rows disappear unexpectedly; EF warns about this.

## 14. Performance Tips

| Tip | Why |
| --- | --- |
| Project to DTOs with `Select` | Fewer columns, no tracking, one query |
| `AsNoTracking()` for read-only entity queries | Less memory and CPU |
| Avoid N+1: `Include` or projection, never queries in loops | Round trips dominate latency |
| `AsSplitQuery()` for multiple collection includes | Avoid cartesian explosion |
| Paginate: `OrderBy(...).Skip(...).Take(...)` or keyset (`Where(c => c.ClaimId > lastId).Take(50)`) | Never return unbounded lists |
| Filter in the database, not after `ToListAsync()` | `ToList` then `Where` loads the whole table |
| Use `AnyAsync` instead of `CountAsync() > 0` | Stops at the first row |
| `ExecuteUpdateAsync` / `ExecuteDeleteAsync` for set-based changes | One statement, no loading |
| Batch `SaveChanges` (EF batches statements automatically) | Avoid calling `SaveChangesAsync` inside loops |
| Add indexes for filtered/sorted columns (`HasIndex`) | Check execution plans |
| `AddDbContextPool` | Less allocation per request |
| Always async with `CancellationToken` | Thread pool scalability |
| Compiled queries for very hot paths | Skip query cache lookup |
| Log SQL in development and review it | Catch bad translations early |
| Avoid lazy loading in APIs | Hidden queries |
| Use `ToQueryString()` / `TagWith()` | Inspect and identify queries |

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Entity states: Detached, Unchanged, Added, Modified, Deleted; `SaveChanges` turns them into SQL in one transaction.
- `AsNoTracking()` for reads; projections to DTOs are never tracked and are the best API read pattern.
- Eager (`Include/ThenInclude`), explicit (`Entry().Collection().LoadAsync()`) and lazy loading; avoid lazy loading in APIs.
- N+1 = one query per row; fix with `Include` or `Select`.
- `AsSplitQuery()` avoids cartesian explosion with multiple collection includes.
- `FromSql`/`SqlQuery`/`ExecuteSql` parameterise interpolated values; the `Raw` variants with concatenation are injection risks.
- `ExecuteUpdateAsync`/`ExecuteDeleteAsync` (.NET 7+) run set-based SQL without loading or tracking.
- `rowversion` + `IsRowVersion()` + catch `DbUpdateConcurrencyException` → `409 Conflict`.
- Global query filters implement soft delete and multi-tenancy; bypass with `IgnoreQueryFilters()`.

**Cheat sheet**

```csharp
db.Entry(e).State;  db.ChangeTracker.Clear();
await db.Claims.AsNoTracking().Where(c => c.Status == ClaimStatus.Pending).ToListAsync(ct);
await db.Claims.Include(c => c.Policy).ThenInclude(p => p!.Patient).Include(c => c.Hospital).ToListAsync(ct);
await db.Entry(policy).Collection(p => p.Claims).LoadAsync(ct);
await db.Patients.Include(p => p.Policies).ThenInclude(p => p.Claims).AsSplitQuery().ToListAsync(ct);
await db.Claims.Select(c => new ClaimDto(...)).ToListAsync(ct);

await db.Claims.FromSql($"SELECT * FROM Claims WHERE Status = {s}").ToListAsync(ct);
await db.Database.SqlQuery<HospitalTotal>($"SELECT ...").ToListAsync(ct);
await db.Database.ExecuteSqlAsync($"UPDATE ... WHERE Id = {id}", ct);

await db.Claims.Where(...).ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled), ct);
await db.Claims.Where(...).ExecuteDeleteAsync(ct);

await using var tx = await db.Database.BeginTransactionAsync(ct); /* ... */ await tx.CommitAsync(ct);

b.Property(c => c.RowVersion).IsRowVersion();
try { await db.SaveChangesAsync(ct); } catch (DbUpdateConcurrencyException) { /* 409 */ }

b.HasQueryFilter(c => !c.IsDeleted);   db.Claims.IgnoreQueryFilters();
var q = EF.CompileAsyncQuery((ClaimsDbContext ctx, int id) => ctx.Claims.FirstOrDefault(c => c.ClaimId == id));
db.Claims.Where(...).ToQueryString();
```

**Checklist**

- [ ] Inspect entity states before and after `SaveChanges`
- [ ] Rewrite a read query with `AsNoTracking` and with a projection
- [ ] Reproduce an N+1 problem in the SQL log and fix it two ways
- [ ] Use `AsSplitQuery` for a patient → policies → claims include
- [ ] Run a parameterised `FromSql` and a `SqlQuery<T>` report
- [ ] Settle claims in bulk with `ExecuteUpdateAsync`
- [ ] Wrap two operations in an explicit transaction
- [ ] Add a `rowversion` to `Claim` and return `409` on conflicts
- [ ] Implement soft delete with a global query filter
- [ ] Turn on SQL logging and use `ToQueryString`/`TagWith`

**Interview questions (short answers)**

1. **What are EF Core entity states?** Detached, Unchanged, Added, Modified, Deleted.
2. **How does EF detect changes?** It snapshots original values on load and compares them in `DetectChanges`, called by `SaveChanges`.
3. **When use `AsNoTracking`?** Read-only queries; it skips snapshots and identity resolution.
4. **Eager vs explicit vs lazy loading?** Eager loads with the query (`Include`); explicit loads later on request (`Load`); lazy loads automatically on navigation access via proxies.
5. **What is the N+1 problem?** One query for a list plus one query per item for related data; fix with `Include` or projection.
6. **What is a split query?** Loading collection includes with separate SQL queries to avoid cartesian explosion (`AsSplitQuery`).
7. **Is `FromSql` safe from SQL injection?** Yes, interpolated values become parameters; `FromSqlRaw` with concatenated strings is not.
8. **What do `ExecuteUpdateAsync`/`ExecuteDeleteAsync` do?** Run a single set-based UPDATE/DELETE in the database without loading or tracking entities (.NET 7+).
9. **Is `SaveChanges` transactional?** Yes; use `BeginTransactionAsync` to span multiple operations.
10. **What is optimistic concurrency?** Detecting conflicting updates with a concurrency token (e.g. `rowversion`) in the WHERE clause; EF throws `DbUpdateConcurrencyException`.
11. **Which status code for a concurrency conflict?** `409 Conflict` (or `412 Precondition Failed` when using `If-Match`).
12. **How do you see the SQL EF generates?** Log `Microsoft.EntityFrameworkCore.Database.Command`, `LogTo`, or `ToQueryString()`.
13. **What are global query filters?** Model-level `WHERE` predicates applied to every query for an entity (soft delete, multi-tenancy), bypassed with `IgnoreQueryFilters`.
14. **What are compiled queries?** Pre-translated LINQ queries (`EF.CompileAsyncQuery`) that skip the query cache lookup for hot paths.
15. **Why avoid lazy loading in an API?** Hidden N+1 queries, sync I/O, and serializers walking navigations.
