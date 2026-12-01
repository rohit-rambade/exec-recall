# EF Core Interview Questions & Practice

Revision questions across the whole EF Core section: short concept answers, "what SQL does this produce?" exercises on the TechNotesDb model, find-the-bug snippets with fixes, and a final checklist.

## 1. Concept Questions

**ORM basics**

1. **What is an ORM?** A library that maps database tables to classes and rows to objects, so you query and save with objects instead of hand-written SQL and data readers.
2. **What is EF Core?** Microsoft's open-source, cross-platform ORM for .NET; it translates LINQ to SQL, tracks changes and manages schema with migrations.
3. **Which EF Core version is current LTS?** EF Core 10 (with .NET 10, November 2025); EF Core 8 was the previous LTS.
4. **What are the main EF Core building blocks?** `DbContext` (session and unit of work), `DbSet<T>` (queryable table), the model (entities, keys, relationships), the provider (SQL Server) and migrations.
5. **Code-first vs database-first?** Code-first: classes and configuration are the source of truth and migrations create the schema. Database-first: scaffold classes from an existing database with `dotnet ef dbcontext scaffold`.
6. **Conventions vs data annotations vs Fluent API?** Conventions infer the model (`ClaimId` is the key); annotations override on the class; Fluent API (`OnModelCreating`/`IEntityTypeConfiguration`) is the most powerful and wins over both.
7. **What does `ConfigureConventions` do?** Sets model-wide defaults, e.g. `Properties<decimal>().HavePrecision(12, 2)` or all enums as strings.

**DbContext lifetime**

8. **What lifetime does `AddDbContext` use?** Scoped: one context per web request.
9. **Is DbContext thread-safe?** No. One context must not run two operations at the same time; use one context per unit of work or per parallel task.
10. **What is DbContext pooling?** `AddDbContextPool` reuses context instances, resetting their state, to reduce allocations; the context must not hold per-request state.
11. **When use `IDbContextFactory<T>`?** When the consumer outlives a scope or needs several contexts: Blazor Server, background services, parallel work.
12. **Why not make DbContext a singleton?** It is not thread-safe, the change tracker grows forever, and data goes stale.

**Change tracking**

13. **What are the entity states?** Detached, Unchanged, Added, Modified, Deleted.
14. **How does EF detect changes?** It snapshots original values when tracking starts and compares in `DetectChanges`, which `SaveChanges` calls automatically.
15. **What does `AsNoTracking` do?** Returns entities without tracking or snapshots; faster and less memory for read-only queries.
16. **`AsNoTracking` vs `AsNoTrackingWithIdentityResolution`?** The second still de-duplicates the same row into one instance within the query.
17. **What does `Update()` do on a detached entity?** Attaches it and marks every property Modified, so all columns are written.
18. **How do you update only one column of a detached entity?** `Attach` it and set `Entry(e).Property(x => x.Status).IsModified = true`, or use `ExecuteUpdate`.
19. **What does `ChangeTracker.Clear()` do?** Detaches all tracked entities; useful in long-running loops and batch jobs.
20. **What is the identity map?** The change tracker guarantees one instance per primary key per context; a second query for the same row returns the tracked instance.

**Loading strategies and N+1**

21. **Eager vs explicit vs lazy loading?** Eager: `Include`/`ThenInclude` in the query. Explicit: `Entry(e).Collection(...).LoadAsync()` later. Lazy: navigations load on access via proxies (`UseLazyLoadingProxies`, `virtual` navigations).
22. **What is the N+1 problem?** One query for a list, then one more query per row for related data.
23. **How do you fix N+1?** Project with `Select` (best) or `Include`; never query inside a loop.
24. **What is a filtered include?** `Include(p => p.Claims.Where(c => c.Status == ClaimStatus.Pending))` (EF Core 5+).
25. **What is cartesian explosion?** Including several collections in one query multiplies rows; `AsSplitQuery()` sends one query per collection instead.
26. **Why are projections often better than `Include`?** They fetch only needed columns, are never tracked and avoid loading whole graphs.

**Migrations**

27. **What is a migration?** A C# class with `Up`/`Down` methods describing schema changes, plus a model snapshot used to compute the next diff.
28. **Key CLI commands?** `dotnet ef migrations add`, `database update`, `migrations remove`, `migrations script --idempotent`, `migrations bundle`.
29. **What is `__EFMigrationsHistory`?** The table recording which migrations have been applied.
30. **How should production schemas be updated?** Idempotent SQL scripts or migration bundles from CI, reviewed and run by the pipeline, not `Migrate()` from every app instance.
31. **How do you handle a column rename safely?** Check the migration uses `RenameColumn` rather than drop and add; edit it if EF guessed wrong.
32. **How do teams avoid migration conflicts?** Small migrations, rebase and regenerate when the snapshot conflicts, one migration per feature branch merge.
33. **What is `HasData` vs `UseSeeding`?** `HasData` seeds fixed data through migrations; `UseSeeding`/`UseAsyncSeeding` (EF Core 9+) run custom seeding code during `Migrate`/`EnsureCreated`.

**Relationships, inheritance, owned and complex types, converters**

34. **How is a one-to-many configured?** `HasOne(c => c.Policy).WithMany(p => p.Claims).HasForeignKey(c => c.PolicyId)`.
35. **How is many-to-many configured?** With two collection navigations EF creates the join table automatically (EF Core 5+); add a join entity when it needs payload columns.
36. **What does `OnDelete(DeleteBehavior.Restrict)` mean?** The database prevents deleting a principal that still has dependents; no cascade.
37. **TPH vs TPT vs TPC?** One table with a discriminator (fastest, nullable columns); a table per type joined by key (normalised, slower); a table per concrete type (EF Core 7+, no joins, needs non-identity keys or sequences).
38. **Owned type vs complex type?** Owned types are entity types with hidden keys (can be in a separate table or JSON); complex types (EF Core 8+) are true value objects without identity, stored in the owner's columns.
39. **What is a value converter?** A mapping between a CLR value and a provider value, e.g. `HasConversion<string>()` to store `ClaimStatus` as text.
40. **What are JSON columns?** Mapping an owned or complex type, or a primitive collection, into a single JSON column that LINQ can query (EF Core 7/8+; SQL Server 2025/Azure SQL native `json` type in EF Core 10).

**Raw SQL safety**

41. **`FromSql` vs `FromSqlRaw`?** `FromSql` takes an interpolated string and turns holes into parameters (safe); `FromSqlRaw` takes a plain string, so concatenated input is injectable.
42. **What does `SqlQuery<T>` do?** Runs raw SQL returning scalars (EF Core 7+) or unmapped types (EF Core 8+).
43. **Can you compose LINQ on `FromSql`?** Yes for a `SELECT` (EF wraps it as a subquery); not for `EXEC` of a stored procedure.

**Transactions and concurrency**

44. **Is `SaveChanges` transactional?** Yes; all changes in one call commit or roll back together.
45. **When do you need `BeginTransaction`?** When several `SaveChanges`, `ExecuteUpdate` or raw SQL calls must be atomic.
46. **What is the catch with `EnableRetryOnFailure` and transactions?** User transactions must run inside `CreateExecutionStrategy().ExecuteAsync(...)`.
47. **Optimistic vs pessimistic concurrency?** Optimistic detects conflicts at save time with a token; pessimistic locks rows up front (`UPDLOCK` via raw SQL). EF supports optimistic natively.
48. **How do you add optimistic concurrency on SQL Server?** A `byte[]` property with `IsRowVersion()`; EF adds it to the `WHERE` clause and throws `DbUpdateConcurrencyException` when no row matches.
49. **How do you resolve a concurrency conflict?** Client wins (refresh original values and retry), store wins (reload), or merge; in APIs, return 409/412 and let the client reload.

**Query filters and interceptors**

50. **What is a global query filter?** A model-level predicate added to every query for an entity, e.g. soft delete `!c.IsDeleted` or a tenant filter.
51. **How do you bypass it?** `IgnoreQueryFilters()`; EF Core 10 named filters can be ignored individually.
52. **What is a gotcha of query filters?** They do not apply to raw SQL joins you write yourself, Dapper, or `ExecuteUpdate` targets outside LINQ, and required navigations to filtered entities can hide rows.
53. **What are interceptors?** Hooks into EF operations: `SaveChangesInterceptor` (auditing, timestamps), `DbCommandInterceptor` (logging, hints), `DbConnectionInterceptor` (tokens).
54. **Interceptor vs overriding `SaveChanges`?** Interceptors are reusable, registered via options and can use DI; overriding couples the logic to one context.

**Performance**

55. **How do you see the SQL EF generates?** `LogTo`, the `Microsoft.EntityFrameworkCore.Database.Command` log category, `ToQueryString()`, and `TagWith` to identify queries.
56. **What do `ExecuteUpdate`/`ExecuteDelete` do?** Single set-based SQL statements without loading or tracking (EF Core 7+).
57. **What are compiled queries?** `EF.CompileAsyncQuery` pre-translates a hot query so each call skips cache-key computation.
58. **What is a compiled model?** `dotnet ef dbcontext optimize` generates model-building code to speed up startup for large models.
59. **Why is keyset pagination faster than `Skip`?** It seeks to the last seen key using an index instead of reading and discarding skipped rows.
60. **How is `ids.Contains(x)` translated?** EF Core 8/9: one JSON parameter with `OPENJSON`; earlier: inlined constants; EF Core 10 changes the default to padded scalar parameters (check docs for exact options).

**Testing, Dapper, repositories**

61. **Why not use the InMemory provider in tests?** It is not relational: no constraints, transactions or raw SQL, and LINQ semantics differ.
62. **What is the recommended way to test EF code?** Against real SQL Server (Testcontainers), migrating once and resetting data with Respawn.
63. **EF Core vs Dapper?** EF: productivity, change tracking, migrations, LINQ. Dapper: hand-written SQL, minimal overhead, full control. EF with no-tracking projections is close to Dapper for simple reads.
64. **Can EF and Dapper share a transaction?** Yes, via `db.Database.GetDbConnection()` and `CurrentTransaction.GetDbTransaction()`.
65. **Should you wrap EF in a generic repository?** Usually not: `DbSet` is already a repository and `DbContext` a unit of work; use aggregate-focused repositories only when they add value.

**EF Core 8/9/10 features**

66. **Name some EF Core 8 features.** Complex types, primitive collections, `SqlQuery` for unmapped types, `HierarchyId`, JSON column improvements, `DateOnly`/`TimeOnly` on SQL Server.
67. **Name some EF Core 9 features.** `UseSeeding`/`UseAsyncSeeding`, migration locking and pending-model-changes check on `Migrate`, experimental precompiled queries for NativeAOT, `EF.Parameter`/`EF.Constant`.
68. **Name some EF Core 10 features.** `LeftJoin`/`RightJoin` LINQ operators, named query filters, `ExecuteUpdateAsync` accepting a regular lambda, SQL Server native `json` type and vector search support (SQL Server 2025/Azure SQL).
69. **What is a GUID v7 key and why use it?** `Guid.CreateVersion7()` (.NET 9+) produces time-ordered GUIDs that fragment clustered indexes far less than random GUIDs.

## 2. "What SQL Does This Produce?"

All SQL is SQL Server, simplified (aliases and parameter names vary by version).

**Q1. Filter, order and project**

```csharp
var rows = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .OrderBy(c => c.ClaimDate)
    .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name, c.Amount })
    .ToListAsync();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [h].[Name] AS [Hospital], [c].[Amount]
FROM [Claims] AS [c]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE [c].[Status] = 'Pending'
ORDER BY [c].[ClaimDate]
```

```text
1002  Lifeline   120000.00
1007  City Care   15000.00
```

The required navigation becomes an `INNER JOIN`; the enum constant is converted to its stored string; only three columns are selected.

**Q2. FirstOrDefault by key**

```csharp
var claim = await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id);   // id = 1003
```

```sql
SELECT TOP(1) [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate], [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[ClaimId] = @id
```

`FirstOrDefault` becomes `TOP(1)`; `SingleOrDefault` becomes `TOP(2)` so EF can detect duplicates. `FindAsync` checks the change tracker first and may not hit the database at all.

**Q3. Any**

```csharp
bool hasPending = await db.Claims.AnyAsync(c => c.HospitalId == 4 && c.Status == ClaimStatus.Pending);
```

```sql
SELECT CASE WHEN EXISTS (
    SELECT 1 FROM [Claims] AS [c]
    WHERE [c].[HospitalId] = 4 AND [c].[Status] = 'Pending') THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END
```

Result: `false` (Sunrise has no claims). `Any` uses `EXISTS`, which stops at the first row; `Count() > 0` counts everything.

**Q4. GroupBy with aggregates**

```csharp
var byStatus = await db.Claims
    .GroupBy(c => c.Status)
    .Select(g => new { Status = g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount) })
    .OrderByDescending(x => x.Total)
    .ToListAsync();
```

```sql
SELECT [c].[Status], COUNT(*) AS [Count], COALESCE(SUM([c].[Amount]), 0.0) AS [Total]
FROM [Claims] AS [c]
GROUP BY [c].[Status]
ORDER BY COALESCE(SUM([c].[Amount]), 0.0) DESC
```

```text
Settled   3  355000.00
Pending   2  135000.00
Rejected  1   85000.00
Approved  1   30000.00
```

**Q5. Navigation count in a projection**

```csharp
var perDept = await db.Departments
    .Select(d => new { d.Name, Staff = d.Employees.Count() })
    .OrderBy(x => x.Name)
    .ToListAsync();
```

```sql
SELECT [d].[Name], (
    SELECT COUNT(*) FROM [Employees] AS [e] WHERE [d].[DeptId] = [e].[DeptId]) AS [Staff]
FROM [Departments] AS [d]
ORDER BY [d].[Name]
```

```text
Claims   2
Finance  2
HR       1
IT       3
Legal    0
```

A correlated subquery keeps departments with no employees (Legal = 0). Sahil (no department) is not counted anywhere.

**Q6. Optional navigation (self-reference)**

```csharp
var staff = await db.Employees
    .Where(e => e.Salary >= 82000)
    .OrderBy(e => e.EmpId)
    .Select(e => new { e.Name, Manager = e.Manager != null ? e.Manager.Name : null })
    .ToListAsync();
```

```sql
SELECT [e].[Name], CASE WHEN [e0].[EmpId] IS NOT NULL THEN [e0].[Name] END AS [Manager]
FROM [Employees] AS [e]
LEFT JOIN [Employees] AS [e0] ON [e].[ManagerId] = [e0].[EmpId]
WHERE [e].[Salary] >= 82000.0
ORDER BY [e].[EmpId]
```

```text
Anita  NULL
Rohit  Anita
Neha   Anita
Pooja  Neha
```

Nullable FK → `LEFT JOIN`. (Writing `e.Manager.Name` directly also translates to the LEFT JOIN and returns NULL in SQL.)

**Q7. Include a collection**

```csharp
var patients = await db.Patients.Include(p => p.Policies).Where(p => p.City == "Mumbai").ToListAsync();
```

```sql
SELECT [p].[PatientId], [p].[City], [p].[DOB], [p].[Gender], [p].[Name],
       [p0].[PolicyId], [p0].[EndDate], [p0].[PatientId], [p0].[PolicyNo], [p0].[StartDate], [p0].[SumInsured]
FROM [Patients] AS [p]
LEFT JOIN [Policies] AS [p0] ON [p].[PatientId] = [p0].[PatientId]
WHERE [p].[City] = N'Mumbai'
ORDER BY [p].[PatientId]
```

Result: Sunita Shah with POL-1002, and Imran Khan with an empty `Policies` list. Collection includes use `LEFT JOIN` and `ORDER BY` the parent key so EF can stitch rows into graphs.

**Q8. Pagination**

```csharp
var page2 = await db.Claims.OrderByDescending(c => c.Amount).Skip(3).Take(2)
    .Select(c => new { c.ClaimId, c.Amount }).ToListAsync();
```

```sql
SELECT [c].[ClaimId], [c].[Amount]
FROM [Claims] AS [c]
ORDER BY [c].[Amount] DESC
OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY
```

```text
1006  60000.00
1001  45000.00
```

(Order by amount: 250000, 120000, 85000, 60000, 45000, 30000, 15000.) `Skip`/`Take` values are parameters, so one plan serves every page.

**Q9. Contains with a list (EF Core 8/9)**

```csharp
int[] ids = [1001, 1004];
var some = await db.Claims.Where(c => ids.Contains(c.ClaimId)).Select(c => c.Status).ToListAsync();
```

```sql
SELECT [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[ClaimId] IN (
    SELECT [i].[value] FROM OPENJSON(@ids) WITH ([value] int '$') AS [i])
-- @ids = '[1001,1004]'
```

Result: `Settled`, `Rejected`. EF Core 7 inlined `IN (1001, 1004)`; EF Core 10 defaults to individual padded parameters (hedged).

**Q10. String Contains**

```csharp
var names = await db.Patients.Where(p => p.Name.Contains("ar")).Select(p => p.Name).ToListAsync();
```

```sql
SELECT [p].[Name] FROM [Patients] AS [p] WHERE [p].[Name] LIKE N'%ar%'
```

Result with the default case-insensitive collation: Ravi Kumar, Arjun Mehta ("Ar" matches because the collation ignores case; LINQ to Objects would not). (For a variable, EF passes a parameter and escapes `%`/`_`.)

**Q11. ExecuteUpdate**

```csharp
int n = await db.Claims.Where(c => c.Status == ClaimStatus.Approved)
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Settled));
```

```sql
UPDATE [c]
SET [c].[Status] = 'Settled'
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Approved'
```

`n = 1` (claim 1003). No entities are loaded, no change tracking, no `SaveChanges` interceptors.

## 3. Find the Bug

**Bug 1: N+1 in a loop**

```csharp
var claims = await db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToListAsync();
foreach (var c in claims)
{
    var hospital = await db.Hospitals.SingleAsync(h => h.HospitalId == c.HospitalId);   // one query per claim
    Console.WriteLine($"{c.ClaimId} {hospital.Name}");
}
```

**Fix:** one query with a projection.

```csharp
var rows = await db.Claims.Where(c => c.Status == ClaimStatus.Pending)
    .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name }).ToListAsync();
```

**Bug 2: `Update` on a partially filled detached entity**

```csharp
// API receives { claimId: 1002, status: "Approved" }
var claim = new Claim { ClaimId = 1002, Status = ClaimStatus.Approved };
db.Claims.Update(claim);          // marks EVERY property modified
await db.SaveChangesAsync();      // Amount = 0, ClaimDate = 0001-01-01, PolicyId = 0 ... (or FK error)
```

**Fix:** load-modify-save, or update only the intended columns.

```csharp
var claim = await db.Claims.FindAsync(1002);
claim!.Status = ClaimStatus.Approved;
await db.SaveChangesAsync();
// or: await db.Claims.Where(c => c.ClaimId == 1002).ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Approved));
```

**Bug 3: DbContext shared across threads**

```csharp
var tasks = hospitalIds.Select(id => db.Claims.CountAsync(c => c.HospitalId == id));   // same db, in parallel
var counts = await Task.WhenAll(tasks);
// InvalidOperationException: A second operation was started on this context instance before a previous operation completed.
```

**Fix:** await sequentially, use one query, or a context per task from `IDbContextFactory`.

```csharp
var counts = await db.Claims.GroupBy(c => c.HospitalId)
    .Select(g => new { HospitalId = g.Key, Count = g.Count() }).ToListAsync();   // one query

// or, when parallel work is really needed:
var tasks = hospitalIds.Select(async id =>
{
    await using var ctx = await factory.CreateDbContextAsync();
    return await ctx.Claims.CountAsync(c => c.HospitalId == id);
});
```

**Bug 4: `Include` + `Skip`/`Take` without `OrderBy`**

```csharp
var page = await db.Policies.Include(p => p.Claims).Skip(20).Take(10).ToListAsync();
```

Without `OrderBy`, SQL Server returns rows in no guaranteed order, so pages overlap or skip rows; EF also warns that `Skip`/`Take` without `OrderBy` gives unpredictable results (and with split queries the parts may not even match).

**Fix:** a deterministic order on a unique key.

```csharp
var page = await db.Policies.Include(p => p.Claims)
    .OrderBy(p => p.PolicyNo).ThenBy(p => p.PolicyId)
    .Skip(20).Take(10).AsSplitQuery().ToListAsync();
```

**Bug 5: Client evaluation in `Where`**

```csharp
var big = await db.Claims.Where(c => IsHighValue(c)).ToListAsync();      // throws: could not be translated
static bool IsHighValue(Claim c) => c.Amount > 100000m;

// "fixed" by the developer like this, which loads the whole table:
var big2 = (await db.Claims.ToListAsync()).Where(IsHighValue).ToList();
```

**Fix:** express the predicate so EF can translate it (inline, or a reusable expression).

```csharp
static readonly Expression<Func<Claim, bool>> HighValue = c => c.Amount > 100000m;
var big = await db.Claims.Where(HighValue).ToListAsync();    // 1002, 1005
```

**Bug 6: Tracking on a report query**

```csharp
public async Task<List<Claim>> ExportAllAsync() => await db.Claims.Include(c => c.Hospital).ToListAsync();
// 2 million claims: snapshots for every entity, huge memory, slow
```

**Fix:** no tracking, project, and stream.

```csharp
public IAsyncEnumerable<ExportRow> ExportAllAsync() =>
    db.Claims.AsNoTracking()
      .Select(c => new ExportRow(c.ClaimId, c.Hospital.Name, c.Amount, c.Status))
      .AsAsyncEnumerable();
```

**Bug 7: SQL injection with `FromSqlRaw`**

```csharp
var name = request.Query["patient"];
var rows = await db.Patients.FromSqlRaw($"SELECT * FROM Patients WHERE Name = '{name}'").ToListAsync();
// ?patient=x' OR 1=1 --   returns every patient
```

**Fix:** `FromSql` with interpolation (parameters), or LINQ.

```csharp
var rows = await db.Patients.FromSql($"SELECT * FROM Patients WHERE Name = {name}").ToListAsync();
var rows2 = await db.Patients.Where(p => p.Name == name).ToListAsync();
```

**Bug 8: Migrate on startup with multiple instances**

```csharp
var app = builder.Build();
using (var scope = app.Services.CreateScope())
    scope.ServiceProvider.GetRequiredService<ClaimsDbContext>().Database.Migrate();   // runs on all 6 pods
app.Run();
```

Several instances race to apply the same migration (EF Core 9+ takes a lock, but startup still blocks on long migrations), the app's runtime identity needs DDL permissions, and a failed migration crashes every pod.

**Fix:** apply migrations once from the deployment pipeline.

```bash
dotnet ef migrations bundle --self-contained -r linux-x64 -o efbundle
./efbundle --connection "$CONN"            # or: dotnet ef migrations script --idempotent, run by the pipeline/DBA
```

**Bug 9: `SaveChanges` inside a loop**

```csharp
foreach (var row in imported) { db.Claims.Add(row); await db.SaveChangesAsync(); }   // one round trip + transaction per row
```

**Fix:** add all, save once (EF batches), and for very large imports save in chunks with `ChangeTracker.Clear()` or use `SqlBulkCopy`.

**Bug 10: Async over sync**

```csharp
var count = db.Claims.CountAsync().Result;    // blocks a thread, risk of deadlocks in some contexts
```

**Fix:** `var count = await db.Claims.CountAsync(ct);` all the way up the call chain.

## 4. Checklist

- [ ] Explain DbContext lifetime, thread safety, pooling and `IDbContextFactory`
- [ ] Describe the five entity states and how `DetectChanges` works
- [ ] Compare eager, explicit and lazy loading and fix an N+1 problem
- [ ] Choose between `Include`, `AsSplitQuery` and projections
- [ ] Configure one-to-many, many-to-many and a self-reference with the Fluent API
- [ ] Map an enum as a string, a value object as a complex type and a JSON column
- [ ] Compare TPH, TPT and TPC
- [ ] Create, script and bundle migrations and explain a safe production rollout
- [ ] Write safe raw SQL with `FromSql` and `SqlQuery<T>`
- [ ] Use `ExecuteUpdate`/`ExecuteDelete` and know what they bypass
- [ ] Wrap work in a transaction inside an execution strategy
- [ ] Add a rowversion and handle `DbUpdateConcurrencyException`
- [ ] Implement soft delete and multi-tenancy with query filters
- [ ] Write an auditing `SaveChangesInterceptor`
- [ ] Read EF's SQL with logging, `ToQueryString` and `TagWith`, and predict the SQL for common LINQ
- [ ] Test with Testcontainers and Respawn instead of the InMemory provider
- [ ] Argue EF Core vs Dapper and the repository debate
- [ ] Name the headline features of EF Core 8, 9 and 10
