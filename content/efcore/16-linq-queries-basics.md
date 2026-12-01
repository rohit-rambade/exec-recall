# LINQ Queries Basics

How EF Core turns LINQ into SQL against TechNotesDb: `IQueryable` vs `IEnumerable`, deferred execution, filtering, sorting, projecting, single-row operators, aggregates, `Contains`, string and date filters, client vs server evaluation, and async queries. Every query shows the SQL EF Core sends and the rows it returns from the seed data.

## 1. `IQueryable` vs `IEnumerable`

`db.Claims` is a `DbSet<Claim>`, which implements `IQueryable<Claim>`. LINQ operators on an `IQueryable` build an **expression tree** that EF Core translates to SQL. Operators on an `IEnumerable` run **in memory** as C# delegates.

```csharp
// IQueryable: the filter becomes SQL
IQueryable<Claim> q = db.Claims.Where(c => c.Amount > 50000);
var big = q.ToList();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate], [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[Amount] > 50000.0
-- 4 rows: 1002, 1004, 1005, 1006
```

```csharp
// IEnumerable: ALL claims are loaded, then filtered in C#
IEnumerable<Claim> e = db.Claims;                 // implicit conversion: query is now IEnumerable
var bigInMemory = e.Where(c => c.Amount > 50000).ToList();
```

```sql
-- Generated SQL: no WHERE clause
SELECT [c].[ClaimId], [c].[Amount], ... FROM [Claims] AS [c]
-- 7 rows travel over the network, 3 are thrown away in memory
```

| | `IQueryable<T>` | `IEnumerable<T>` |
| --- | --- | --- |
| Namespace | `System.Linq` (`Queryable` methods) | `System.Linq` (`Enumerable` methods) |
| Lambdas become | `Expression<Func<T,bool>>` (data) | `Func<T,bool>` (compiled code) |
| Runs | In the database, as SQL | In your process |
| Good for | Building database queries | Working with results already in memory |

**Trap:** a repository method returning `IEnumerable<Claim>` (or a parameter typed `IEnumerable`) silently moves every later `Where`/`Take` into memory. Keep the type `IQueryable` until you materialize, or materialize inside the method on purpose.

## 2. Deferred Execution: When a Query Runs

Building a query does not touch the database. It runs when you **enumerate** it or call an operator that needs a result.

```csharp
var pending = db.Claims.Where(c => c.Status == ClaimStatus.Pending);   // nothing sent yet

var list  = pending.ToList();            // query runs (1)
foreach (var c in pending) { }           // query runs AGAIN (2)
int n     = pending.Count();             // a different query runs: SELECT COUNT(*) (3)
var first = pending.First();             // SELECT TOP(1) ... (4)
```

| Triggers execution | Does not execute |
| --- | --- |
| `ToList`, `ToArray`, `ToDictionary`, `ToHashSet` (+ `Async`) | `Where`, `Select`, `OrderBy`, `Skip`, `Take`, `Include` |
| `foreach` / `await foreach` | `AsNoTracking`, `AsQueryable` |
| `First`, `Single`, `Last` and `OrDefault` variants | Assigning the query to a variable |
| `Count`, `LongCount`, `Any`, `All`, `Sum`, `Min`, `Max`, `Average`, `Contains` (on the query) | |
| `Find` (if not already tracked) | |

**Composing queries conditionally** works because nothing runs until the end:

```csharp
IQueryable<Claim> query = db.Claims;
if (status is not null)  query = query.Where(c => c.Status == status);
if (minAmount is not null) query = query.Where(c => c.Amount >= minAmount);
var results = await query.OrderBy(c => c.ClaimId).ToListAsync();      // one SQL statement
```

Materialize once (`ToList`) when you need the results more than once.

## 3. `Where`

```csharp
var pending = db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .OrderBy(c => c.ClaimId)
    .ToList();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate], [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending'
ORDER BY [c].[ClaimId]
```

```text
ClaimId | Amount    | ApprovedAmount | Status
1002    | 120000.00 | NULL           | Pending
1007    |  15000.00 | NULL           | Pending
```

The enum constant is converted to `'Pending'` by the value converter (see the Value Converters & JSON Columns page).

**Variables become parameters** (one cached plan for every value):

```csharp
decimal minAmount = 50000;
var big = db.Claims.Where(c => c.Amount > minAmount).OrderBy(c => c.ClaimId).Select(c => c.ClaimId).ToList();
```

```sql
-- Generated SQL (SQL Server, simplified)
-- @minAmount decimal(12,2) = 50000.00   (EF Core 9 and earlier name it @__minAmount_0)
SELECT [c].[ClaimId]
FROM [Claims] AS [c]
WHERE [c].[Amount] > @minAmount
ORDER BY [c].[ClaimId]
-- 1002, 1004, 1005, 1006
```

**Combining conditions and nulls**

```csharp
// && / || / ! map to AND / OR / NOT
var x = db.Claims.Where(c => c.Status == ClaimStatus.Settled && c.Amount < 100000).Select(c => c.ClaimId).ToList();
// 1001, 1006

// == null becomes IS NULL
var noEmail = db.Employees.Where(e => e.Email == null).Select(e => e.Name).ToList();
// Sahil
```

```sql
WHERE [c].[Status] = 'Settled' AND [c].[Amount] < 100000.0
WHERE [e].[Email] IS NULL
```

EF Core applies C# null semantics: `e.DeptId != 1` translates to `[e].[DeptId] <> 1 OR [e].[DeptId] IS NULL`, so Sahil (NULL department) **is** returned, unlike plain SQL. That gives 6 employees (everyone except Anita, Rohit and Amit).

## 4. `OrderBy` / `ThenBy`

```csharp
var bySalary = db.Employees
    .OrderByDescending(e => e.Salary)
    .ThenBy(e => e.Name)                 // tie-break: Neha and Pooja both earn 82,000
    .Select(e => new { e.Name, e.Salary })
    .ToList();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [e].[Name], [e].[Salary]
FROM [Employees] AS [e]
ORDER BY [e].[Salary] DESC, [e].[Name]
```

```text
Anita 150000 | Rohit 90000 | Neha 82000 | Pooja 82000 | Amit 75000
Priya 60000  | Kabir 55000 | Meera 48000 | Sahil 40000
```

- Calling `OrderBy` twice **replaces** the first ordering; use `ThenBy`/`ThenByDescending` for secondary keys.
- Without `OrderBy`, SQL Server returns rows in no guaranteed order. Always order before `Skip`/`Take`/`First`.
- Nulls sort first in ascending order on SQL Server (`OrderBy(e => e.DeptId)` puts Sahil first).

## 5. `Select` (Projection)

`Select` controls which columns come back. Selecting only what you need is the single biggest easy performance win (more on the Projections & DTOs page).

```csharp
var pendingWithHospital = db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .OrderBy(c => c.ClaimId)
    .Select(c => new { c.ClaimId, c.Amount, Hospital = c.Hospital.Name })
    .ToList();
```

```sql
-- Generated SQL (SQL Server, simplified): navigation in Select = JOIN, no Include needed
SELECT [c].[ClaimId], [c].[Amount], [h].[Name] AS [Hospital]
FROM [Claims] AS [c]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE [c].[Status] = 'Pending'
ORDER BY [c].[ClaimId]
```

```text
1002 | 120000.00 | Lifeline
1007 |  15000.00 | City Care
```

Projections to anonymous types or DTOs are **not tracked** by the change tracker.

## 6. Single-Row Operators: `First`, `Single`, `Find`...

```csharp
var largest  = db.Claims.OrderByDescending(c => c.Amount).First();          // 1005 (250000)
var missing  = db.Claims.FirstOrDefault(c => c.ClaimId == 9999);            // null
var one      = db.Claims.Single(c => c.ClaimId == 1003);                    // 1003, Approved, 30000
var boom     = db.Claims.Single(c => c.Status == ClaimStatus.Pending);      // InvalidOperationException: more than one element
var found    = db.Claims.Find(1003);                                        // tracked lookup by key
```

```sql
-- First / FirstOrDefault
SELECT TOP(1) [c].[ClaimId], ... FROM [Claims] AS [c] ORDER BY [c].[Amount] DESC

-- Single / SingleOrDefault: TOP(2) so EF can detect a second row
SELECT TOP(2) [c].[ClaimId], ... FROM [Claims] AS [c] WHERE [c].[ClaimId] = 1003

-- Find (only if the entity is not already tracked)
SELECT TOP(1) [c].[ClaimId], ... FROM [Claims] AS [c] WHERE [c].[ClaimId] = @id
```

| Method | 0 rows | 1 row | 2+ rows | SQL | Checks tracked entities first |
| --- | --- | --- | --- | --- | --- |
| `First` | Throws | Returns it | Returns first | `TOP(1)` | No |
| `FirstOrDefault` | `null` | Returns it | Returns first | `TOP(1)` | No |
| `Single` | Throws | Returns it | Throws | `TOP(2)` | No |
| `SingleOrDefault` | `null` | Returns it | Throws | `TOP(2)` | No |
| `Find(key)` | `null` | Returns it | n/a (key) | `TOP(1)` by PK | **Yes** (identity map) |
| `Last` / `LastOrDefault` | | | | Needs `OrderBy`; EF reverses it into `TOP(1) ... DESC` | No |

**`Find` and the identity map.** The change tracker keeps one instance per key. `Find` looks there first and returns the tracked instance **without a query**:

```csharp
var a = db.Claims.Find(1003);        // SQL runs
var b = db.Claims.Find(1003);        // no SQL: same instance from the tracker
Console.WriteLine(ReferenceEquals(a, b));   // True
```

Use `Find`/`FindAsync` for "get by primary key", `FirstOrDefault` when you need ordering or a non-key filter, and `Single` only when more than one row would be a bug you want to surface.

## 7. Aggregates: `Any`, `All`, `Count`, `Sum`, `Average`, `Min`, `Max`

All of these run on the server and return a scalar.

```csharp
int total           = db.Claims.Count();                                         // 7
int pendingCount    = db.Claims.Count(c => c.Status == ClaimStatus.Pending);     // 2
bool anyRejected    = db.Claims.Any(c => c.Status == ClaimStatus.Rejected);      // true
bool allOver10k     = db.Claims.All(c => c.Amount > 10000);                      // true (smallest is 15000)
decimal claimed     = db.Claims.Sum(c => c.Amount);                              // 605000.00
decimal? approved   = db.Claims.Sum(c => c.ApprovedAmount);                      // 360000.00 (NULLs ignored)
decimal avgAmount   = db.Claims.Average(c => c.Amount);                          // 86428.571428...
decimal maxAmount   = db.Claims.Max(c => c.Amount);                              // 250000.00
decimal minSalary   = db.Employees.Min(e => e.Salary);                           // 40000.00
decimal avgSalary   = db.Employees.Average(e => e.Salary);                       // 75777.777...
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT COUNT(*) FROM [Claims] AS [c] WHERE [c].[Status] = 'Pending'

SELECT CASE WHEN EXISTS (
    SELECT 1 FROM [Claims] AS [c] WHERE [c].[Status] = 'Rejected')
  THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END

SELECT CASE WHEN NOT EXISTS (
    SELECT 1 FROM [Claims] AS [c] WHERE [c].[Amount] <= 10000.0)
  THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END

SELECT COALESCE(SUM([c].[Amount]), 0.0) FROM [Claims] AS [c]
SELECT AVG([c].[Amount]) FROM [Claims] AS [c]
SELECT MAX([c].[Amount]) FROM [Claims] AS [c]
```

**Rules**

- Use `Any()` to test existence, not `Count() > 0`: `EXISTS` stops at the first row.
- `Sum` of an empty set is `0` (EF adds `COALESCE`). `Average`, `Min`, `Max` of an empty set **throw** for non-nullable result types; cast to nullable to get `null`: `db.Claims.Where(...).Max(c => (decimal?)c.Amount)`.
- Aggregates over nullable columns ignore NULLs, as in SQL: average approved amount is 360,000 / 5 = 72,000, not / 7.
- Grouped aggregates (`GroupBy`) are on the Grouping, Aggregates & Joins page.

## 8. `Contains`: `IN` Clauses and Parameter Lists

**A list of values from C#**

```csharp
var statuses = new[] { ClaimStatus.Pending, ClaimStatus.Rejected };
var ids = db.Claims.Where(c => statuses.Contains(c.Status))
                   .OrderBy(c => c.ClaimId).Select(c => c.ClaimId).ToList();
// 1002, 1004, 1007

int[] wanted = [1001, 1003, 1009];
var some = db.Claims.Where(c => wanted.Contains(c.ClaimId)).Select(c => c.ClaimId).ToList();
// 1001, 1003 (1009 does not exist)
```

How the list is sent depends on the version:

```sql
-- Constant array inline (simple case)
WHERE [c].[Status] IN ('Pending', 'Rejected')

-- EF Core 8/9: the list is ONE JSON parameter, so the plan is reused for any list length
-- @wanted = '[1001,1003,1009]'
WHERE [c].[ClaimId] IN (SELECT [w].[value] FROM OPENJSON(@wanted) WITH ([value] int '$') AS [w])

-- EF Core 10 default (per release notes): separate parameters, padded to limit plan count
WHERE [c].[ClaimId] IN (@wanted1, @wanted2, @wanted3)
```

**`Contains` on the query itself** (is this value in the table?):

```csharp
bool exists = db.Hospitals.Select(h => h.Name).Contains("Sunrise");     // true
```

**Subquery `IN`:** a `Contains` over another `IQueryable` stays in SQL:

```csharp
var pendingPolicies = db.Claims.Where(c => c.Status == ClaimStatus.Pending).Select(c => c.PolicyId);
var nos = db.Policies.Where(p => pendingPolicies.Contains(p.PolicyId)).Select(p => p.PolicyNo).ToList();
// POL-1001, POL-1004
```

```sql
SELECT [p].[PolicyNo] FROM [Policies] AS [p]
WHERE [p].[PolicyId] IN (SELECT [c].[PolicyId] FROM [Claims] AS [c] WHERE [c].[Status] = 'Pending')
```

## 9. String Filters: `StartsWith`, `Contains`, `EndsWith`, `EF.Functions.Like`

```csharp
var k     = db.Patients.Where(p => p.Name.StartsWith("K")).Select(p => p.Name).ToList();     // Kavya Nair
var an    = db.Patients.Where(p => p.Name.Contains("an")).Select(p => p.Name).ToList();      // Imran Khan
var shah  = db.Patients.Where(p => EF.Functions.Like(p.Name, "%Shah")).Select(p => p.Name).ToList(); // Sunita Shah
int mails = db.Employees.Count(e => e.Email!.EndsWith("@example.com"));                       // 8 (Sahil has NULL)
```

```sql
-- Generated SQL (SQL Server, simplified)
WHERE [p].[Name] LIKE 'K%'
WHERE [p].[Name] LIKE '%an%'
WHERE [p].[Name] LIKE '%Shah'
WHERE [e].[Email] LIKE '%@example.com'
```

- With a **variable** instead of a constant, EF Core 8+ escapes the wildcard characters in the value and adds `ESCAPE`, so user input `"50%"` is matched literally. Older versions used `CHARINDEX`/`LEFT` for some cases; the result is the same.
- `EF.Functions.Like` passes your pattern through as-is (`%`, `_`, `[...]` are wildcards): use it when you want pattern syntax.
- Case sensitivity comes from the **column collation**, not from C#. TechNotesDb uses the default case-insensitive collation, so `Contains("an")` also matches "AN".
- Avoid `p.Name.ToLower() == "kavya nair"`: it wraps the column in `LOWER()` and prevents index seeks. Leading-wildcard `LIKE '%x'` cannot seek either.
- `string.Equals(a, b, StringComparison.OrdinalIgnoreCase)` is not translatable.

## 10. `DateOnly` Comparisons

`DateOnly` maps to SQL Server `date` (EF Core 8+ for the SQL Server provider). Compare with `DateOnly` values; components like `Year` and `Month` are translated with `DATEPART`.

```csharp
var since2025 = db.Claims.Where(c => c.ClaimDate >= new DateOnly(2025, 1, 1))
                         .OrderBy(c => c.ClaimDate).Select(c => c.ClaimId).ToList();
// 1001 (2025-05-10), 1003 (2025-07-15), 1002 (2025-09-02), 1007 (2025-11-05), 1004 (2025-12-01)

var in2024 = db.Claims.Where(c => c.ClaimDate.Year == 2024).Select(c => c.ClaimId).ToList();
// 1005, 1006

var asOf = new DateOnly(2025, 12, 1);
var active = db.Policies.Where(p => p.StartDate <= asOf && p.EndDate >= asOf)
                        .Select(p => p.PolicyNo).ToList();
// POL-1001, POL-1002, POL-1004 (POL-1003 ended 2024-12-31)

var veterans = db.Employees.Where(e => e.HireDate < new DateOnly(2020, 1, 1)).Select(e => e.Name).ToList();
// Anita, Rohit, Neha
```

```sql
-- Generated SQL (SQL Server, simplified)
WHERE [c].[ClaimDate] >= '2025-01-01'
WHERE DATEPART(year, [c].[ClaimDate]) = 2024
WHERE [p].[StartDate] <= @asOf AND [p].[EndDate] >= @asOf
```

Prefer a range (`>= 2024-01-01 AND < 2025-01-01`) over `DATEPART(year, ...)` on large tables: the range can use an index on `ClaimDate`, the function cannot. Use `DateOnly.FromDateTime(DateTime.Today)` to compare with "today" (it becomes a parameter).

## 11. Client vs Server Evaluation

EF Core translates everything it can. **Since EF Core 3.0** it only evaluates on the client in the **final projection** (`Select` at the end); anywhere else an untranslatable expression throws.

```csharp
static string Describe(ClaimStatus s) => s switch
{
    ClaimStatus.Pending => "Awaiting decision",
    ClaimStatus.Settled => "Paid",
    _ => s.ToString()
};

// OK: Describe runs in .NET on each row after SQL returns ClaimId and Status
var labels = db.Claims.Where(c => c.Amount > 100000)
                      .Select(c => new { c.ClaimId, Label = Describe(c.Status) })
                      .ToList();
// 1002 Awaiting decision, 1005 Paid
```

```sql
SELECT [c].[ClaimId], [c].[Status] FROM [Claims] AS [c] WHERE [c].[Amount] > 100000.0
```

```csharp
// FAILS: Describe cannot be translated inside Where
var bad = db.Claims.Where(c => Describe(c.Status) == "Paid").ToList();
```

```text
System.InvalidOperationException: The LINQ expression 'DbSet<Claim>().Where(c => Describe(c.Status) == "Paid")'
could not be translated. ... switch to client evaluation explicitly by inserting a call to
'AsEnumerable', 'AsAsyncEnumerable', 'ToList', or 'ToListAsync'.
```

**Fixes, best first**

1. Rewrite in translatable terms: `Where(c => c.Status == ClaimStatus.Settled)`.
2. Map a database function (`HasDbFunction`) or use `EF.Functions` helpers.
3. Filter as much as possible on the server, then switch explicitly: `db.Claims.Where(c => c.Amount > 0).AsEnumerable().Where(c => Describe(c.Status) == "Paid")`, aware that every row matching the server part is downloaded.

## 12. Async Queries

Every executing operator has an async version in `Microsoft.EntityFrameworkCore` (`EntityFrameworkQueryableExtensions`). Use them in web apps so threads are not blocked on I/O.

```csharp
public async Task<List<ClaimRow>> GetPendingAsync(CancellationToken ct)
{
    return await db.Claims
        .AsNoTracking()
        .Where(c => c.Status == ClaimStatus.Pending)
        .OrderBy(c => c.ClaimId)
        .Select(c => new ClaimRow(c.ClaimId, c.Amount, c.Hospital.Name))
        .ToListAsync(ct);                     // 1002 Lifeline, 1007 City Care
}

public record ClaimRow(int ClaimId, decimal Amount, string Hospital);

var claim   = await db.Claims.FindAsync([1003], ct);                            // key values as an array when passing a token
var count   = await db.Claims.CountAsync(c => c.Status == ClaimStatus.Settled, ct);   // 3
var total   = await db.Claims.SumAsync(c => c.Amount, ct);                      // 605000.00
var any     = await db.Claims.AnyAsync(c => c.HospitalId == 4, ct);             // false (Sunrise has no claims)

await foreach (var c in db.Claims.AsNoTracking().AsAsyncEnumerable().WithCancellation(ct))
{
    // streams rows one by one instead of buffering a list
}
```

- Pass the request's `CancellationToken`: if the client disconnects, the SQL command is cancelled.
- Do not run two queries **in parallel on the same DbContext** (`Task.WhenAll` over one context throws); a context is not thread-safe.
- `AsAsyncEnumerable` streams; `ToListAsync` buffers. Streaming keeps the connection open while you process.
- Avoid `.Result` / `.Wait()` on async EF calls (deadlocks in some hosts, wasted threads).

## 13. Preview: `AsNoTracking`

By default, entities returned by a query are **tracked**: the context snapshots them so `SaveChanges` can detect changes. For read-only queries that is wasted work.

```csharp
var readOnly = await db.Claims.AsNoTracking()
    .Where(c => c.Amount > 50000)
    .ToListAsync(ct);                   // 1002, 1004, 1005, 1006; not in the change tracker
```

The SQL is identical; the difference is in memory and CPU on the .NET side. Projections (`Select` into DTOs) are untracked anyway. Details, `AsNoTrackingWithIdentityResolution` and context-wide defaults are on the Change Tracking in Depth page.

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `IQueryable` builds SQL; `IEnumerable` runs in memory. Switching to `IEnumerable` too early downloads whole tables.
- Queries are deferred: they run on `ToList`, `foreach`, `First`, `Count`, etc., and run again each time you enumerate.
- Local variables become SQL parameters; constants may be inlined.
- `First` = `TOP(1)`, `Single` = `TOP(2)`; `Find` checks the change tracker before querying.
- Use `Any` instead of `Count() > 0`; `Sum` of nothing is 0, `Max`/`Average` of nothing throws unless nullable.
- `list.Contains(x)` becomes `IN` (JSON parameter in EF Core 8/9, expanded parameters by default in EF Core 10).
- String filters become `LIKE`; case sensitivity follows the column collation.
- `DateOnly` maps to `date`; prefer ranges over `DATEPART` for index use.
- Client evaluation is allowed only in the final `Select`; elsewhere untranslatable code throws.
- Use async operators with a `CancellationToken`; never run parallel queries on one context.

**Cheat sheet**

```csharp
db.Claims.Where(c => c.Status == ClaimStatus.Pending)                 // WHERE Status = 'Pending'
         .OrderByDescending(c => c.Amount).ThenBy(c => c.ClaimId)    // ORDER BY ... DESC, ...
         .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name }) // JOIN via navigation
         .ToListAsync(ct);

await db.Claims.FirstOrDefaultAsync(c => c.ClaimId == id, ct);   // TOP(1)
await db.Claims.SingleAsync(c => c.ClaimId == id, ct);           // TOP(2), throws on 0 or 2+
await db.Claims.FindAsync([id], ct);                             // tracker first, then TOP(1)

await db.Claims.AnyAsync(c => c.Status == ClaimStatus.Rejected, ct);   // EXISTS
await db.Claims.SumAsync(c => c.Amount, ct);                           // 605000
await db.Claims.MaxAsync(c => (decimal?)c.Amount, ct);                 // null-safe

db.Claims.Where(c => ids.Contains(c.ClaimId));                   // IN
db.Patients.Where(p => EF.Functions.Like(p.Name, "%Shah"));      // LIKE
db.Claims.Where(c => c.ClaimDate >= new DateOnly(2025, 1, 1));   // date comparison
db.Claims.AsNoTracking();                                        // read-only
```

**Checklist**

- [ ] Show the SQL difference between filtering an `IQueryable` and an `IEnumerable`
- [ ] List which operators execute a query and which only compose it
- [ ] Return pending claims 1002 and 1007 with their hospital names in one query
- [ ] Explain `First` vs `Single` vs `Find` including the SQL and the identity map
- [ ] Compute count, sum (605,000), average and max of claim amounts on the server
- [ ] Use `Contains` with a C# list and read the generated `IN`
- [ ] Filter patients with `StartsWith` and `EF.Functions.Like`
- [ ] Find policies active on 2025-12-01 with `DateOnly`
- [ ] Trigger and fix an "could not be translated" exception
- [ ] Convert a query to async with a `CancellationToken`

**Interview questions (short answers)**

1. **What is the difference between `IQueryable` and `IEnumerable`?** `IQueryable` holds an expression tree translated to SQL; `IEnumerable` runs delegates in memory on data already loaded.
2. **What is deferred execution?** A query is only a definition until enumerated or a terminal operator runs it; each enumeration runs it again.
3. **Which methods execute a query?** `ToList`/`ToArray`/`ToDictionary`, `foreach`, `First`/`Single`/`Last`, `Count`, `Any`, `All`, `Sum`, `Min`, `Max`, `Average`, `Find` (and their async versions).
4. **`First` vs `FirstOrDefault`?** `First` throws when there are no rows; `FirstOrDefault` returns `null`/default.
5. **`First` vs `Single`?** `Single` throws if more than one row matches and uses `TOP(2)`; `First` takes the first with `TOP(1)`.
6. **What is special about `Find`?** It looks up by primary key in the change tracker first and only queries if the entity is not tracked.
7. **Why prefer `Any()` over `Count() > 0`?** `Any` becomes `EXISTS`, which stops at the first match.
8. **How is `list.Contains(c.Id)` translated?** As an `IN` clause; EF Core 8/9 send the list as one JSON parameter with `OPENJSON`, EF Core 10 defaults to expanded parameters.
9. **Are string comparisons case-sensitive in EF Core on SQL Server?** It depends on the column collation; the default is case-insensitive.
10. **What does `EF.Functions.Like` add over `Contains`?** It passes a SQL `LIKE` pattern with wildcards unchanged instead of escaping them.
11. **What is client evaluation and when is it allowed?** Running parts of a query in .NET; EF Core 3.0+ allows it only in the final projection and throws elsewhere.
12. **How do you fix "could not be translated"?** Rewrite with translatable expressions, map a DB function, or explicitly switch to `AsEnumerable` after server-side filtering.
13. **Why use async query methods?** They free the thread during database I/O and accept a `CancellationToken`.
14. **Can you run two queries in parallel on one DbContext?** No; a DbContext is not thread-safe. Use separate contexts.
15. **What does `AsNoTracking` do?** Returns entities without registering them in the change tracker, which is faster for read-only queries.
