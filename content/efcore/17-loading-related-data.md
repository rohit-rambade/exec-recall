# Loading Related Data

How EF Core fills navigation properties: eager loading with `Include`/`ThenInclude` and filtered includes, explicit loading, lazy loading, the N+1 problem, cartesian explosion and split queries, and `AutoInclude`.

## 1. The Problem: Navigations Are Empty Unless Loaded

A query for `Claim` reads only the `Claims` table. EF Core does **not** follow navigations on its own, so `Policy` and `Hospital` stay `null` (and collections stay empty) unless you ask for them.

```csharp
var claim = await db.Claims.AsNoTracking().FirstAsync(c => c.ClaimId == 1002);

Console.WriteLine(claim.PolicyId);          // 1
Console.WriteLine(claim.Policy is null);    // True  (declared null!, but nothing loaded it)
Console.WriteLine(claim.Hospital is null);  // True
// claim.Policy.PolicyNo                    // NullReferenceException
```

Generated SQL (SQL Server, simplified)

```sql
SELECT TOP(1) c.ClaimId, c.Amount, c.ApprovedAmount, c.ClaimDate, c.HospitalId, c.PolicyId, c.Status
FROM Claims AS c
WHERE c.ClaimId = 1002;
```

**Relationship fix-up:** in a **tracking** query, if the related entity is already in the change tracker (for example you loaded hospitals earlier with the same `DbContext`), EF Core connects the navigation for you. That's why a navigation is sometimes filled "by accident". Don't rely on it: load what you need on purpose.

**Ways to load related data**

| Strategy | How | When the SQL runs |
| --- | --- | --- |
| Eager | `Include` / `ThenInclude` | In the same query (or split queries) |
| Explicit | `Entry(x).Collection(...).LoadAsync()` | Later, when you call it |
| Lazy | Proxies or `ILazyLoader` | Automatically, when the navigation is first read |
| Projection | `Select` into a DTO | Same query, only the columns you pick (see the Projections & DTOs page) |

## 2. Eager Loading: Include and ThenInclude

`Include` loads a navigation in the same query. `ThenInclude` continues down from the last included navigation.

```csharp
var claims = await db.Claims
    .AsNoTracking()
    .Include(c => c.Policy)              // Claim -> Policy
        .ThenInclude(p => p.Patient)     // Policy -> Patient
    .Include(c => c.Hospital)            // Claim -> Hospital (new chain from Claim)
    .OrderBy(c => c.ClaimId)
    .ToListAsync();

foreach (var c in claims)
    Console.WriteLine($"{c.ClaimId} {c.Policy.PolicyNo} {c.Policy.Patient.Name} {c.Hospital.Name}");
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.*, p.*, p0.*, h.*
FROM Claims AS c
INNER JOIN Policies  AS p  ON c.PolicyId   = p.PolicyId
INNER JOIN Patients  AS p0 ON p.PatientId  = p0.PatientId
INNER JOIN Hospitals AS h  ON c.HospitalId = h.HospitalId
ORDER BY c.ClaimId;
```

```text
1001 POL-1001 Ravi Kumar  City Care
1002 POL-1001 Ravi Kumar  Lifeline
1003 POL-1002 Sunita Shah Lifeline
1004 POL-1002 Sunita Shah City Care
1005 POL-1003 Arjun Mehta Apollo Plus
1006 POL-1003 Arjun Mehta Apollo Plus
1007 POL-1004 Kavya Nair  City Care
```

Required references (non-nullable FK) become `INNER JOIN`; optional references (`Employee.Department`, `DeptId` nullable) become `LEFT JOIN`.

**Including a collection** produces a `LEFT JOIN` and an `ORDER BY` on the parent key so EF can stitch child rows back to parents.

```csharp
var patients = await db.Patients
    .AsNoTracking()
    .Include(p => p.Policies)
        .ThenInclude(po => po.Claims)
    .OrderBy(p => p.PatientId)
    .ToListAsync();

foreach (var p in patients)
    Console.WriteLine($"{p.Name}: {p.Policies.Count} policies, {p.Policies.Sum(x => x.Claims.Count)} claims");
```

Generated SQL (SQL Server, simplified)

```sql
SELECT p.*, s.*
FROM Patients AS p
LEFT JOIN (
    SELECT po.*, c.*
    FROM Policies AS po
    LEFT JOIN Claims AS c ON po.PolicyId = c.PolicyId
) AS s ON p.PatientId = s.PatientId
ORDER BY p.PatientId, s.PolicyId;
```

```text
Ravi Kumar: 1 policies, 2 claims
Sunita Shah: 1 policies, 2 claims
Arjun Mehta: 1 policies, 2 claims
Kavya Nair: 1 policies, 1 claims
Imran Khan: 0 policies, 0 claims      <- LEFT JOIN keeps him
```

**Syntax notes**

- Several paths from the same root: repeat `Include` from the root (`Include(c => c.Policy).ThenInclude(...)` then `.Include(c => c.Hospital)`).
- Two branches under a collection: repeat the whole chain, `Include(p => p.Policies).ThenInclude(x => x.Claims)` and `Include(p => p.Policies).ThenInclude(x => x.SomethingElse)`. EF merges the duplicate `Policies` include.
- String form: `.Include("Policies.Claims")` works but is not refactor-safe.
- `Include` after `Select` is ignored if the projection doesn't return the entity type.

## 3. Filtered Include (EF Core 5+)

You can filter, sort and page the collection being included with `Where`, `OrderBy`, `OrderByDescending`, `ThenBy`, `Skip` and `Take` inside the `Include`.

```csharp
var policies = await db.Policies
    .AsNoTracking()
    .Include(p => p.Claims.Where(c => c.Status == ClaimStatus.Pending))
    .OrderBy(p => p.PolicyId)
    .ToListAsync();

foreach (var p in policies)
    Console.WriteLine($"{p.PolicyNo}: [{string.Join(", ", p.Claims.Select(c => c.ClaimId))}]");
```

Generated SQL (SQL Server, simplified)

```sql
SELECT p.*, c0.*
FROM Policies AS p
LEFT JOIN (
    SELECT c.* FROM Claims AS c WHERE c.Status = 'Pending'
) AS c0 ON p.PolicyId = c0.PolicyId
ORDER BY p.PolicyId;
```

```text
POL-1001: [1002]
POL-1002: []
POL-1003: []
POL-1004: [1007]
```

**Gotchas**

- The filter limits **children**, not parents: every policy is still returned. To return only policies that have a pending claim, add `.Where(p => p.Claims.Any(c => c.Status == ClaimStatus.Pending))` on the root as well.
- **Tracking queries:** if some claims of a policy are already tracked, fix-up adds them to the collection even if they don't match the filter. Use `AsNoTracking()` or a fresh context when the filtered result must be exact.
- Only one filter per navigation; the same navigation included twice must use the same filter.

## 4. Explicit Loading

Load a navigation **later**, on an entity you already have, using the change tracker entry. Useful when you only sometimes need the related data.

```csharp
var policy = await db.Policies.SingleAsync(p => p.PolicyId == 1);   // tracked

// Collection navigation
await db.Entry(policy).Collection(p => p.Claims).LoadAsync();

// Reference navigation
await db.Entry(policy).Reference(p => p.Patient).LoadAsync();

Console.WriteLine($"{policy.PolicyNo} {policy.Patient.Name} claims={policy.Claims.Count}");
// POL-1001 Ravi Kumar claims=2
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.* FROM Claims AS c WHERE c.PolicyId = @p;     -- @p = 1
SELECT p.* FROM Patients AS p WHERE p.PatientId = @p;  -- @p = 101
```

**`Query()` on a navigation:** gives an `IQueryable` for the related rows, so you can count, filter or aggregate in SQL **without loading** them all.

```csharp
var cityCare = await db.Hospitals.SingleAsync(h => h.HospitalId == 1);

int pendingCount = await db.Entry(cityCare)
    .Collection(h => h.Claims)
    .Query()
    .CountAsync(c => c.Status == ClaimStatus.Pending);           // 1  (claim 1007)

decimal total = await db.Entry(cityCare)
    .Collection(h => h.Claims)
    .Query()
    .SumAsync(c => c.Amount);                                    // 145000

// Load only some children into the collection
await db.Entry(cityCare).Collection(h => h.Claims).Query()
    .Where(c => c.Amount > 40000)
    .LoadAsync();                                                // 1001, 1004
```

Generated SQL (SQL Server, simplified)

```sql
SELECT COUNT(*) FROM Claims AS c WHERE c.HospitalId = @p AND c.Status = 'Pending';
SELECT COALESCE(SUM(c.Amount), 0.0) FROM Claims AS c WHERE c.HospitalId = @p;
```

Check whether something is loaded with `db.Entry(policy).Collection(p => p.Claims).IsLoaded`. Explicit loading needs a **tracked** entity (attach it first if needed).

## 5. Lazy Loading

The navigation loads itself the first time you read it. Two ways to enable it.

**Option A: proxies**

```bash
dotnet add package Microsoft.EntityFrameworkCore.Proxies
```

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"))
    .UseLazyLoadingProxies());

// Navigations must be virtual, and the class must be public and not sealed
public class Hospital
{
    public int HospitalId { get; set; }
    public required string Name { get; set; }
    public required string City { get; set; }
    public virtual List<Claim> Claims { get; set; } = [];
}
```

EF creates a runtime subclass (a proxy, e.g. `Castle.Proxies.HospitalProxy`) that overrides the `virtual` getters. Create new instances with `db.CreateProxy<Hospital>()` if you need them lazy-loading-capable before saving.

**Option B: `ILazyLoader` (no proxies, no `virtual`)**

```csharp
// ILazyLoader lives in Microsoft.EntityFrameworkCore.Abstractions (Microsoft.EntityFrameworkCore.Infrastructure namespace)
public class Hospital
{
    private readonly ILazyLoader? _lazyLoader;
    private List<Claim> _claims = [];

    public Hospital() { }
    private Hospital(ILazyLoader lazyLoader) => _lazyLoader = lazyLoader;   // EF injects it

    public int HospitalId { get; set; }
    public required string Name { get; set; }
    public required string City { get; set; }

    public List<Claim> Claims
    {
        get => _lazyLoader.Load(this, ref _claims!)!;   // extension method: loads on first access
        set => _claims = value;
    }
}
```

**Usage**

```csharp
var hospital = await db.Hospitals.FirstAsync(h => h.HospitalId == 3);
Console.WriteLine(hospital.Claims.Count);    // 2  <- a SELECT runs here, synchronously
```

**Why it's risky in web apps**

- **N+1 queries** hide inside innocent loops and Razor views (next section).
- **Synchronous I/O**: the getter can't be awaited, so the lazy load blocks a thread-pool thread.
- **Serialization**: `System.Text.Json` walks every navigation, triggering loads and often cycles (`Claim -> Hospital -> Claims -> ...`).
- **Disposed context**: reading a navigation after the request scope ends throws (or, with no-tracking, logs a warning and returns nothing).
- The queries are invisible in code review; only SQL logs reveal them.

Use lazy loading, if at all, in desktop or batch apps with a long-lived context. In APIs prefer projections or `Include`.

## 6. The N+1 Problem

One query for the parents, then **one more query per parent** for its children.

```csharp
// BAD: lazy loading (or explicit loading in a loop)
var hospitals = await db.Hospitals.ToListAsync();                  // 1 query
foreach (var h in hospitals)
    Console.WriteLine($"{h.Name}: {h.Claims.Count} claims");       // +1 query per hospital
```

Logged SQL (with `LogTo(Console.WriteLine, LogLevel.Information)`)

```text
info: Executed DbCommand (2ms) SELECT h.HospitalId, h.City, h.Name FROM Hospitals AS h
info: Executed DbCommand (1ms) [Parameters=[@p='1']] SELECT c.* FROM Claims AS c WHERE c.HospitalId = @p
info: Executed DbCommand (1ms) [Parameters=[@p='2']] SELECT c.* FROM Claims AS c WHERE c.HospitalId = @p
info: Executed DbCommand (1ms) [Parameters=[@p='3']] SELECT c.* FROM Claims AS c WHERE c.HospitalId = @p
info: Executed DbCommand (1ms) [Parameters=[@p='4']] SELECT c.* FROM Claims AS c WHERE c.HospitalId = @p
```

```text
City Care: 3 claims
Lifeline: 2 claims
Apollo Plus: 2 claims
Sunrise: 0 claims
```

4 hospitals means 5 round trips. With 10,000 hospitals it's 10,001, and every claim row is fully loaded just to count it.

**Fix 1: eager load (1 query)**

```csharp
var hospitals = await db.Hospitals.AsNoTracking().Include(h => h.Claims).ToListAsync();
```

**Fix 2 (best here): project, so SQL does the counting (1 query, no claim rows transferred)**

```csharp
var counts = await db.Hospitals
    .Select(h => new { h.Name, ClaimCount = h.Claims.Count })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.Name, (
    SELECT COUNT(*) FROM Claims AS c WHERE h.HospitalId = c.HospitalId) AS ClaimCount
FROM Hospitals AS h;
```

**Finding N+1:** turn on SQL logging in development, watch for the same statement repeated with different parameters, or use a profiler (SQL Server Profiler / Extended Events, MiniProfiler, Application Insights dependency tracking).

## 7. Cartesian Explosion and AsSplitQuery

When one query includes **two sibling collections**, SQL joins them both to the parent, so the rows multiply: (claims x doctors) per hospital. To show this, add a demo entity:

```csharp
// Demo only: not in TechNotesDb
public class Doctor { public int DoctorId { get; set; } public int HospitalId { get; set; } public required string Name { get; set; } }
// Hospital gets: public List<Doctor> Doctors { get; set; } = [];
// Assume doctors: City Care 4, Lifeline 3, Apollo Plus 5, Sunrise 2
```

```csharp
var hospitals = await db.Hospitals
    .AsNoTracking()
    .Include(h => h.Claims)
    .Include(h => h.Doctors)
    .ToListAsync();
```

Generated SQL (SQL Server, simplified): single query

```sql
SELECT h.*, c.*, d.*
FROM Hospitals AS h
LEFT JOIN Claims  AS c ON h.HospitalId = c.HospitalId
LEFT JOIN Doctors AS d ON h.HospitalId = d.HospitalId
ORDER BY h.HospitalId, c.ClaimId;
```

```text
City Care    3 claims x 4 doctors = 12 rows
Lifeline     2 x 3                =  6 rows
Apollo Plus  2 x 5                = 10 rows
Sunrise      0 (1 null row) x 2   =  2 rows
Total                               30 rows, hospital columns repeated in every row
```

Scale it up (1,000 claims x 50 doctors per hospital) and it's 50,000 rows per hospital instead of 1,050. EF Core logs a warning (`MultipleCollectionIncludeWarning`) when it sees this without an explicit choice.

**Split query: one SQL statement per collection**

```csharp
var hospitals = await db.Hospitals
    .AsNoTracking()
    .Include(h => h.Claims)
    .Include(h => h.Doctors)
    .AsSplitQuery()
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.* FROM Hospitals AS h ORDER BY h.HospitalId;                        -- 4 rows

SELECT c.*, h.HospitalId FROM Hospitals AS h
INNER JOIN Claims AS c ON h.HospitalId = c.HospitalId ORDER BY h.HospitalId; -- 7 rows

SELECT d.*, h.HospitalId FROM Hospitals AS h
INNER JOIN Doctors AS d ON h.HospitalId = d.HospitalId ORDER BY h.HospitalId; -- 14 rows
```

25 rows in 3 round trips instead of 30 duplicated rows in 1.

**Set it globally, opt out per query**

```csharp
options.UseSqlServer(cs, sql => sql.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery));

var one = await db.Hospitals.Include(h => h.Claims).AsSingleQuery().ToListAsync();
```

| | Single query (default) | Split query (`AsSplitQuery`) |
| --- | --- | --- |
| Round trips | 1 | 1 + one per collection include |
| Row count | Product of collections (explosion risk) | Sum of collections |
| Duplicated parent data | Yes, in every row | No |
| Consistency | One statement, one snapshot | Data can change between statements unless you use a serializable/snapshot transaction |
| Paging (`Skip`/`Take`) | Fine | Needs a unique, stable `OrderBy` so every statement sees the same page |
| Best for | Reference navigations, one small collection | Several or large collections |

Reference navigations (`Claim -> Hospital`) never explode: they're one row per child. The problem is only collections.

## 8. AutoInclude

Configure a navigation to be included in **every** query of that entity.

```csharp
protected override void OnModelCreating(ModelBuilder modelBuilder)
{
    modelBuilder.Entity<Claim>().Navigation(c => c.Hospital).AutoInclude();
}

var c = await db.Claims.FirstAsync(c => c.ClaimId == 1003);
Console.WriteLine(c.Hospital.Name);               // Lifeline  (no Include written)

// Opt out for one query
var bare = await db.Claims.IgnoreAutoIncludes().ToListAsync();
```

Good for small owned-like data that is always needed (e.g. a currency or status lookup). Bad for collections or large graphs, because every query that returns the entity pays for it: every `ToList` of claims now joins `Hospitals`, even when the caller never reads `Hospital`. Aggregates like `Count()`/`Any()` and projections that don't return the entity are not affected.

## 9. Comparison of Loading Strategies

| Strategy | Queries | Control | Async | Works with no-tracking | Typical use |
| --- | --- | --- | --- | --- | --- |
| Eager (`Include`) | 1 (or N with split) | You pick graph up front | Yes | Yes | Need full entities + related, for update or domain logic |
| Filtered include | 1 | Filter/sort/page children | Yes | Yes | Load only relevant children |
| Explicit (`Entry().LoadAsync`) | 1 per call | Load on demand | Yes | Needs a tracked/attached entity | Conditional loading, `Query()` for counts |
| Lazy (proxies / `ILazyLoader`) | 1 per navigation access | Implicit | No (sync) | Limited | Desktop apps, prototypes |
| Projection (`Select`) | 1 | Exact columns | Yes | Always untracked for DTOs | Read endpoints, lists, reports |
| `AutoInclude` | Part of every query | Model-level | Yes | Yes | Always-needed small references |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Navigations are `null`/empty unless loaded by `Include`, explicit loading, lazy loading or fix-up from tracked entities.
- `Include` on a required reference generates `INNER JOIN`; optional references and collections generate `LEFT JOIN`.
- Filtered include limits children, not parents; tracked entities can still leak into the filtered collection.
- `Entry().Collection().Query()` lets SQL count/sum related rows without loading them.
- Lazy loading needs `Microsoft.EntityFrameworkCore.Proxies` + `UseLazyLoadingProxies()` + `virtual`, or `ILazyLoader` injection; avoid it in web APIs.
- N+1 = 1 query for parents + 1 per parent; fix with `Include` or, better, a projection.
- Two or more collection includes in one query cause cartesian explosion; use `AsSplitQuery()`.
- Split queries are not a single snapshot and need stable ordering when paging.
- `AutoInclude` applies to every query; `IgnoreAutoIncludes()` turns it off per query.
- For read-only endpoints, a projection usually beats any `Include`.

**Cheat sheet**

```csharp
// Eager
db.Claims.Include(c => c.Policy).ThenInclude(p => p.Patient).Include(c => c.Hospital);
// Filtered include
db.Policies.Include(p => p.Claims.Where(c => c.Status == ClaimStatus.Pending).OrderBy(c => c.ClaimDate));
// Explicit
await db.Entry(policy).Collection(p => p.Claims).LoadAsync();
await db.Entry(policy).Reference(p => p.Patient).LoadAsync();
int n = await db.Entry(h).Collection(x => x.Claims).Query().CountAsync();
// Lazy
options.UseLazyLoadingProxies();          // + virtual navigations, Proxies package
// Split vs single
db.Hospitals.Include(h => h.Claims).Include(h => h.Doctors).AsSplitQuery();
sql.UseQuerySplittingBehavior(QuerySplittingBehavior.SplitQuery);   // global
db.Hospitals.Include(h => h.Claims).AsSingleQuery();
// AutoInclude
modelBuilder.Entity<Claim>().Navigation(c => c.Hospital).AutoInclude();
db.Claims.IgnoreAutoIncludes();
// N+1 fix with projection
db.Hospitals.Select(h => new { h.Name, Count = h.Claims.Count });
```

**Checklist**

- [ ] Explain why `claim.Policy` is `null` after a plain query
- [ ] Write `Include`/`ThenInclude` for Claims -> Policy -> Patient and Hospital
- [ ] Write a filtered include for pending claims and explain the tracking caveat
- [ ] Use `Entry().Collection().Query()` to count without loading
- [ ] Enable lazy loading both ways and list four risks in web apps
- [ ] Spot an N+1 in SQL logs and fix it two ways
- [ ] Explain cartesian explosion with numbers and fix it with `AsSplitQuery`
- [ ] Configure and disable `AutoInclude`

**Interview questions (short answers)**

1. **What are the ways to load related data in EF Core?** Eager (`Include`), explicit (`Entry().Reference/Collection().Load`), lazy (proxies or `ILazyLoader`), and projection with `Select`.
2. **Why is a navigation property null after a query?** EF only loads the queried table; navigations load only when included, explicitly loaded, lazy-loaded, or fixed up from tracked entities.
3. **Difference between `Include` and `ThenInclude`?** `Include` starts from the query root; `ThenInclude` continues from the previously included navigation.
4. **What is a filtered include?** A `Where`/`OrderBy`/`Skip`/`Take` inside `Include` that limits which children load (EF Core 5+).
5. **What is relationship fix-up?** The change tracker automatically connecting navigations between entities it already tracks.
6. **What does `Query()` on a navigation entry do?** Returns an `IQueryable` of the related entities so you can filter or aggregate in SQL without loading them.
7. **How do you enable lazy loading?** Install the Proxies package, call `UseLazyLoadingProxies()` and make navigations `virtual`; or inject `ILazyLoader` into the entity.
8. **Why avoid lazy loading in web APIs?** Hidden N+1 queries, synchronous I/O, serialization cycles and errors after the context is disposed.
9. **What is the N+1 problem?** One query for N parents plus one query per parent for children; fix with eager loading or projection.
10. **What is cartesian explosion?** Multiple collection includes in one SQL query multiply rows (children A x children B per parent).
11. **What does `AsSplitQuery` do?** Loads each collection include with a separate SQL statement, avoiding duplicated rows.
12. **Downsides of split queries?** More round trips, no single consistent snapshot, and paging needs a deterministic order.
13. **What is `AutoInclude`?** A model setting that includes a navigation in every query; disable per query with `IgnoreAutoIncludes()`.
14. **Include or projection for a read-only list endpoint?** Projection: fewer columns, no tracking, no cycles, and aggregates run in SQL.
