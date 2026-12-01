# Grouping, Aggregates & Joins

How LINQ `GroupBy`, aggregate operators, joins and set operations translate to SQL in EF Core: what translates and what doesn't, NULL behaviour of aggregates, inner and left joins (including the EF Core 10 `LeftJoin`/`RightJoin` operators), and why navigations usually beat explicit joins.

## 1. GroupBy with Aggregates

EF Core translates `GroupBy` to SQL `GROUP BY` when the result is a **projection of the key and aggregates** (`Count`, `Sum`, `Average`, `Min`, `Max`).

**Claims per hospital**

```csharp
var perHospital = await db.Claims
    .GroupBy(c => c.Hospital.Name)
    .Select(g => new
    {
        Hospital      = g.Key,
        Claims        = g.Count(),
        TotalClaimed  = g.Sum(c => c.Amount),
        TotalApproved = g.Sum(c => c.ApprovedAmount),
        AvgClaim      = g.Average(c => c.Amount)
    })
    .OrderBy(x => x.Hospital)
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.Name AS Hospital,
       COUNT(*) AS Claims,
       COALESCE(SUM(c.Amount), 0.0) AS TotalClaimed,
       COALESCE(SUM(c.ApprovedAmount), 0.0) AS TotalApproved,
       AVG(c.Amount) AS AvgClaim
FROM Claims AS c
INNER JOIN Hospitals AS h ON c.HospitalId = h.HospitalId
GROUP BY h.Name
ORDER BY h.Name;
```

```text
Hospital     Claims  TotalClaimed  TotalApproved  AvgClaim
Apollo Plus  2       310000        290000         155000.00
City Care    3       145000         40000          48333.33
Lifeline     2       150000         30000          75000.00
```

Sunrise is missing: it has no claims, and grouping starts from `Claims`. To include it, start from `Hospitals` (section 6).

**Claims per status**

```csharp
var perStatus = await db.Claims
    .GroupBy(c => c.Status)
    .Select(g => new { Status = g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount),
                       Approved = g.Sum(c => c.ApprovedAmount) })
    .OrderBy(x => x.Status)
    .ToListAsync();
```

```text
Status    Count  Total   Approved
Approved  1       30000   30000
Pending   2      135000       0     <- both NULL; EF's COALESCE gives 0, raw SQL SUM gives NULL
Rejected  1       85000       0
Settled   3      355000  330000
```

`Status` is stored as a string, so `OrderBy(x => x.Status)` sorts **alphabetically in SQL**, not in enum order (`Pending, Approved, Rejected, Settled`).

**Multiple keys, HAVING, keys from computed values**

```csharp
// Composite key
var byHospitalStatus = db.Claims
    .GroupBy(c => new { c.HospitalId, c.Status })
    .Select(g => new { g.Key.HospitalId, g.Key.Status, Count = g.Count() });

// HAVING: a Where after the grouping
var busy = await db.Claims
    .GroupBy(c => c.Hospital.Name)
    .Where(g => g.Count() > 2)
    .Select(g => new { Hospital = g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount) })
    .ToListAsync();
// City Care 3 145000

// Group by year of a date
var perYear = await db.Claims
    .GroupBy(c => c.ClaimDate.Year)
    .Select(g => new { Year = g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount) })
    .OrderBy(x => x.Year)
    .ToListAsync();
// 2024 2 310000
// 2025 5 295000
```

Generated SQL (SQL Server, simplified) for the HAVING query

```sql
SELECT h.Name AS Hospital, COUNT(*) AS Count, COALESCE(SUM(c.Amount), 0.0) AS Total
FROM Claims AS c
INNER JOIN Hospitals AS h ON c.HospitalId = h.HospitalId
GROUP BY h.Name
HAVING COUNT(*) > 2;
```

**Conditional aggregates** translate to `CASE` inside the aggregate:

```csharp
var mix = await db.Claims
    .GroupBy(c => c.Hospital.Name)
    .Select(g => new
    {
        Hospital = g.Key,
        Pending  = g.Count(c => c.Status == ClaimStatus.Pending),
        Settled  = g.Sum(c => c.Status == ClaimStatus.Settled ? c.Amount : 0)
    })
    .ToListAsync();
// Apollo Plus 0 310000 | City Care 1 45000 | Lifeline 1 0
```

```sql
SELECT h.Name, COUNT(CASE WHEN c.Status = 'Pending' THEN 1 END) AS Pending,
       COALESCE(SUM(CASE WHEN c.Status = 'Settled' THEN c.Amount ELSE 0.0 END), 0.0) AS Settled
FROM Claims AS c INNER JOIN Hospitals AS h ON c.HospitalId = h.HospitalId
GROUP BY h.Name;
```

**String aggregation (EF Core 7+):** `string.Join(", ", g.Select(c => c.ClaimId.ToString()))` inside a grouped projection translates to `STRING_AGG` on SQL Server.

## 2. Which GroupBy Shapes Translate

| Shape | Translates to `GROUP BY`? | What happens |
| --- | --- | --- |
| `GroupBy(k).Select(g => new { g.Key, g.Count(), g.Sum(...) })` | Yes | Aggregates computed in SQL |
| `GroupBy(k).Where(g => g.Count() > 2)` | Yes | `HAVING` |
| `GroupBy(k).Select(g => g.OrderBy(...).First())` (top row per group) | Usually (EF Core 6+) | `ROW_NUMBER() OVER (PARTITION BY ...)` subquery |
| `GroupBy(k).ToListAsync()` (returning `IGrouping`s) | No `GROUP BY` | EF Core 7+: all rows fetched ordered by key and grouped in memory; older versions throw |
| `GroupBy(k).Select(g => new { g.Key, Items = g.ToList() })` | No `GROUP BY` | Version-dependent; at best loads every row; avoid |
| Group element calls a C# method (`g.Sum(c => MyCalc(c))`) | No | Throws "could not be translated" |

```csharp
// Returns groups: no SQL GROUP BY, every claim row is transferred
var groups = await db.Claims.GroupBy(c => c.HospitalId).ToListAsync();   // EF Core 7+

// If you really need groups of entities, load and group explicitly so the cost is visible
var list   = await db.Claims.AsNoTracking().ToListAsync();
var byHosp = list.GroupBy(c => c.HospitalId);                             // LINQ to Objects
```

**Rule:** reduce each group to scalars in SQL; group whole entities only in memory, on data you've already filtered.

## 3. Count, Sum, Average, Min, Max and NULL ApprovedAmount

`ApprovedAmount` is NULL for 1002 and 1007 and 0 for 1004.

```csharp
int     total       = await db.Claims.CountAsync();                                   // 7
int     withAmount  = await db.Claims.CountAsync(c => c.ApprovedAmount != null);      // 5
decimal claimed     = await db.Claims.SumAsync(c => c.Amount);                        // 605000
decimal? approved   = await db.Claims.SumAsync(c => c.ApprovedAmount);                // 360000 (NULLs skipped)
decimal avgClaim    = await db.Claims.AverageAsync(c => c.Amount);                    // 86428.57 (605000 / 7)
decimal? avgAppr    = await db.Claims.AverageAsync(c => c.ApprovedAmount);            // 72000   (360000 / 5)
decimal avgApprAll  = await db.Claims.AverageAsync(c => c.ApprovedAmount ?? 0);       // 51428.57 (360000 / 7)
decimal minClaim    = await db.Claims.MinAsync(c => c.Amount);                        // 15000
decimal? maxAppr    = await db.Claims.MaxAsync(c => c.ApprovedAmount);                // 230000
decimal? minAppr    = await db.Claims.MinAsync(c => c.ApprovedAmount);                // 0  (1004, not NULL)
long    big         = await db.Claims.LongCountAsync();                               // COUNT_BIG(*)
```

Generated SQL (SQL Server, simplified)

```sql
SELECT COUNT(*) FROM Claims AS c;
SELECT COUNT(*) FROM Claims AS c WHERE c.ApprovedAmount IS NOT NULL;
SELECT COALESCE(SUM(c.ApprovedAmount), 0.0) FROM Claims AS c;
SELECT AVG(c.ApprovedAmount) FROM Claims AS c;
SELECT AVG(COALESCE(c.ApprovedAmount, 0.0)) FROM Claims AS c;
```

**NULL rules**

| Operation | SQL behaviour | EF Core result |
| --- | --- | --- |
| `Count()` | `COUNT(*)` counts rows | 7 |
| `Count(c => c.ApprovedAmount != null)` | Filter then count | 5 |
| `Sum(nullable)` | `SUM` ignores NULLs; all NULL -> NULL | EF wraps in `COALESCE(..., 0)`, so 0, not null |
| `Average(nullable)` | `AVG` ignores NULLs (divides by 5, not 7) | 72000; use `?? 0` to count NULL as zero |
| `Min`/`Max(nullable)` | Ignore NULLs | 0 / 230000 |
| `Max(c => c.Amount)` on **empty** set | Returns NULL | **Throws** `InvalidOperationException` (non-nullable result) |
| `Max(c => (decimal?)c.Amount)` on empty set | NULL | `null`, safe |
| `Sum` on empty set | NULL | 0 (COALESCE) |

```csharp
// Safe max for a hospital with no claims (Sunrise)
decimal? maxSunrise = await db.Claims.Where(c => c.HospitalId == 4).MaxAsync(c => (decimal?)c.Amount);  // null
```

**Decimal averages:** SQL Server's `AVG` on `decimal(12,2)` returns a scaled decimal; on an `int` column `AVG` does integer division. EF Core casts where needed so `Average` of an `int` returns a `double`, but check raw SQL you write yourself.

## 4. Join (Inner Join)

Use `Join` when there's no navigation, or when joining on non-key columns.

**Method syntax**

```csharp
var rows = await db.Claims
    .Join(db.Hospitals,
          c => c.HospitalId,
          h => h.HospitalId,
          (c, h) => new { c.ClaimId, Hospital = h.Name, c.Amount })
    .OrderBy(x => x.ClaimId)
    .ToListAsync();
// 7 rows: 1001 City Care 45000 ... 1007 City Care 15000
```

**Query syntax** (often easier to read for joins)

```csharp
var sameCity = await (
    from p in db.Patients
    join h in db.Hospitals on p.City equals h.City        // non-key join: no navigation exists
    orderby p.PatientId, h.HospitalId
    select new { Patient = p.Name, Hospital = h.Name, p.City })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT p.Name AS Patient, h.Name AS Hospital, p.City
FROM Patients AS p
INNER JOIN Hospitals AS h ON p.City = h.City
ORDER BY p.PatientId, h.HospitalId;
```

```text
Ravi Kumar   City Care    Pune
Ravi Kumar   Sunrise      Pune
Sunita Shah  Lifeline     Mumbai
Arjun Mehta  Apollo Plus  Delhi
Kavya Nair   City Care    Pune
Kavya Nair   Sunrise      Pune
Imran Khan   Lifeline     Mumbai
```

**Composite keys:** `on new { a.X, a.Y } equals new { b.X, b.Y }` (property names and types must match in both anonymous types).

## 5. Left Join: GroupJoin + SelectMany + DefaultIfEmpty

Classic LINQ has no `LEFT JOIN` operator; the pattern is a group join flattened with `DefaultIfEmpty`.

```csharp
var hospitalClaims = await (
    from h in db.Hospitals
    join c in db.Claims on h.HospitalId equals c.HospitalId into hc   // GroupJoin
    from c in hc.DefaultIfEmpty()                                     // SelectMany + DefaultIfEmpty
    orderby h.HospitalId, c.ClaimId
    select new { h.Name, ClaimId = (int?)c.ClaimId, Amount = (decimal?)c.Amount })
    .ToListAsync();
```

Method syntax equivalent:

```csharp
db.Hospitals
  .GroupJoin(db.Claims, h => h.HospitalId, c => c.HospitalId, (h, hc) => new { h, hc })
  .SelectMany(x => x.hc.DefaultIfEmpty(), (x, c) => new { x.h.Name, ClaimId = (int?)c!.ClaimId });
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.Name, c.ClaimId, c.Amount
FROM Hospitals AS h
LEFT JOIN Claims AS c ON h.HospitalId = c.HospitalId
ORDER BY h.HospitalId, c.ClaimId;
```

```text
City Care    1001   45000
City Care    1004   85000
City Care    1007   15000
Lifeline     1002  120000
Lifeline     1003   30000
Apollo Plus  1005  250000
Apollo Plus  1006   60000
Sunrise      null    null
```

Cast the right-side columns to nullable (`(int?)c.ClaimId`): in SQL they are NULL for Sunrise, and a non-nullable `int` would fail to materialize.

**Left join + aggregate: claims per hospital including Sunrise**

```csharp
var totals = await (
    from h in db.Hospitals
    join c in db.Claims on h.HospitalId equals c.HospitalId into hc
    from c in hc.DefaultIfEmpty()
    group c by h.Name into g
    select new
    {
        Hospital = g.Key,
        Claims   = g.Count(x => x != null),              // don't count the NULL row
        Total    = g.Sum(x => x == null ? 0 : x.Amount)
    })
    .OrderBy(x => x.Hospital)
    .ToListAsync();
```

```text
Apollo Plus  2  310000
City Care    3  145000
Lifeline     2  150000
Sunrise      0       0
```

`g.Count()` would give Sunrise **1** (the NULL row), the classic left-join counting bug, same as `COUNT(*)` vs `COUNT(c.ClaimId)` in SQL.

## 6. Joins vs Navigation Properties (Prefer Navigations)

The same report with navigations is shorter, can't get the join condition wrong, and EF picks `INNER` vs `LEFT` from the model.

```csharp
var totals = await db.Hospitals
    .OrderBy(h => h.Name)
    .Select(h => new
    {
        Hospital = h.Name,
        Claims   = h.Claims.Count,
        Total    = h.Claims.Sum(c => c.Amount)
    })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.Name AS Hospital,
       (SELECT COUNT(*) FROM Claims AS c WHERE h.HospitalId = c.HospitalId) AS Claims,
       (SELECT COALESCE(SUM(c0.Amount), 0.0) FROM Claims AS c0 WHERE h.HospitalId = c0.HospitalId) AS Total
FROM Hospitals AS h
ORDER BY h.Name;
```

```text
Apollo Plus  2  310000
City Care    3  145000
Lifeline     2  150000
Sunrise      0       0
```

| | Explicit `Join` / `GroupJoin` | Navigation properties |
| --- | --- | --- |
| Join condition | You write it (can be wrong) | From the model's foreign keys |
| Inner vs left | You choose the pattern | Required vs optional FK decides |
| Readability | Verbose, especially left joins | Reads like the domain (`h.Claims.Count`) |
| Non-key or ad-hoc joins | Yes | No (only modelled relationships) |
| SQL shape | Joins + GROUP BY | Often correlated subqueries (SQL Server optimizes these well) |

Use explicit joins for relationships that aren't modelled (same city, a lookup on a code column) or when you need control over the exact SQL shape.

## 7. EF Core 10: LeftJoin and RightJoin Operators

.NET 10 adds `LeftJoin` and `RightJoin` LINQ operators, and EF Core 10 translates them, replacing the `GroupJoin`/`SelectMany`/`DefaultIfEmpty` dance. Check the exact signatures and nullability annotations in the version you use.

```csharp
// EF Core 10 / .NET 10
var rows = await db.Hospitals
    .LeftJoin(db.Claims,
              h => h.HospitalId,
              c => c.HospitalId,
              (h, c) => new { h.Name, ClaimId = (int?)c.ClaimId, Amount = (decimal?)c.Amount })
    .OrderBy(x => x.Name)
    .ToListAsync();
// Same 8 rows as section 5, Sunrise with nulls

// Patients without policies, via a right join from Policies
var patients = await db.Policies
    .RightJoin(db.Patients,
               po => po.PatientId,
               p  => p.PatientId,
               (po, p) => new { p.Name, PolicyNo = po.PolicyNo })   // PolicyNo null for Imran Khan
    .Where(x => x.PolicyNo == null)
    .ToListAsync();
// Imran Khan
```

Generated SQL (SQL Server, simplified)

```sql
SELECT h.Name, c.ClaimId, c.Amount
FROM Hospitals AS h
LEFT JOIN Claims AS c ON h.HospitalId = c.HospitalId
ORDER BY h.Name;

SELECT p.Name, po.PolicyNo
FROM Policies AS po
RIGHT JOIN Patients AS p ON po.PatientId = p.PatientId
WHERE po.PolicyNo IS NULL;
```

The simpler way for "patients with no policy" is still a navigation: `db.Patients.Where(p => !p.Policies.Any())` (`NOT EXISTS`).

## 8. Set Operations: Union, Concat, Intersect, Except

Both sides must have the **same shape** (same types and column order). Two sets from the seed data:

- Pending claims: {1002, 1007}
- City Care claims: {1001, 1004, 1007}

```csharp
var pending  = db.Claims.Where(c => c.Status == ClaimStatus.Pending).Select(c => c.ClaimId);
var cityCare = db.Claims.Where(c => c.HospitalId == 1).Select(c => c.ClaimId);

var union     = await pending.Union(cityCare).OrderBy(id => id).ToListAsync();      // 1001, 1002, 1004, 1007
var concat    = await pending.Concat(cityCare).ToListAsync();                       // 1002, 1007, 1001, 1004, 1007 (5 rows; order not guaranteed without OrderBy)
var intersect = await pending.Intersect(cityCare).ToListAsync();                    // 1007
var except    = await pending.Except(cityCare).ToListAsync();                       // 1002
```

Generated SQL (SQL Server, simplified)

```sql
SELECT u.ClaimId FROM (
    SELECT c.ClaimId FROM Claims AS c WHERE c.Status = 'Pending'
    UNION
    SELECT c0.ClaimId FROM Claims AS c0 WHERE c0.HospitalId = 1
) AS u ORDER BY u.ClaimId;

-- Concat    -> UNION ALL  (keeps duplicates, faster: no de-duplication)
-- Intersect -> INTERSECT
-- Except    -> EXCEPT
```

**Cities from two tables**

```csharp
var cities = await db.Patients.Select(p => p.City)
    .Union(db.Hospitals.Select(h => h.City))
    .OrderBy(c => c)
    .ToListAsync();
// Delhi, Mumbai, Pune
```

| LINQ | SQL | Duplicates |
| --- | --- | --- |
| `Union` | `UNION` | Removed |
| `Concat` | `UNION ALL` | Kept |
| `Intersect` | `INTERSECT` | Removed |
| `Except` | `EXCEPT` | Removed |

Set operations on full entities of the same type work too (`db.Claims.Where(a).Union(db.Claims.Where(b))`); prefer a single `Where(a || b)` when both sides read the same table, as it's simpler SQL.

## 9. Distinct

```csharp
var patientCities = await db.Patients.Select(p => p.City).Distinct().OrderBy(c => c).ToListAsync();
// Delhi, Mumbai, Pune

int hospitalsWithClaims = await db.Claims.Select(c => c.HospitalId).Distinct().CountAsync();   // 3
```

Generated SQL (SQL Server, simplified)

```sql
SELECT DISTINCT p.City FROM Patients AS p ORDER BY p.City;
SELECT COUNT(*) FROM (SELECT DISTINCT c.HospitalId FROM Claims AS c) AS t;
```

`Distinct()` works on the projected columns; on entities it compares all columns (effectively the key). There is no translated `DistinctBy` for complex cases in older versions; use `GroupBy(x => key).Select(g => g.First())` or project only the key.

## 10. Aggregations over the Self-Reference (Employees per Manager)

`Employee.Manager` / `Employee.Reports` model the `ManagerId` self-reference.

**GroupBy on the FK**

```csharp
var perManagerId = await db.Employees
    .Where(e => e.ManagerId != null)
    .GroupBy(e => e.ManagerId)
    .Select(g => new { ManagerId = g.Key, Reports = g.Count(), Payroll = g.Sum(e => e.Salary) })
    .OrderBy(x => x.ManagerId)
    .ToListAsync();
```

```text
ManagerId  Reports  Payroll
1          5        327000   (Rohit, Priya, Neha, Kabir, Sahil)
2          1         75000   (Amit)
5          1         82000   (Pooja)
6          1         48000   (Meera)
```

**Navigation version with names**

```csharp
var managers = await db.Employees
    .Where(m => m.Reports.Any())
    .Select(m => new { Manager = m.Name, Reports = m.Reports.Count, Names = m.Reports.Select(r => r.Name).ToList() })
    .OrderByDescending(x => x.Reports).ThenBy(x => x.Manager)
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT e.Name AS Manager,
       (SELECT COUNT(*) FROM Employees AS e0 WHERE e.EmpId = e0.ManagerId) AS Reports,
       e.EmpId, e1.Name
FROM Employees AS e
LEFT JOIN Employees AS e1 ON e.EmpId = e1.ManagerId
WHERE EXISTS (SELECT 1 FROM Employees AS e2 WHERE e.EmpId = e2.ManagerId)
ORDER BY Reports DESC, e.Name, e.EmpId;
```

```text
Anita  5  [Rohit, Priya, Neha, Kabir, Sahil]
Kabir  1  [Meera]
Neha   1  [Pooja]
Rohit  1  [Amit]
```

**Employees per department including Legal**

```csharp
var depts = await db.Departments
    .OrderBy(d => d.DeptId)
    .Select(d => new { d.Name, Staff = d.Employees.Count, AvgSalary = d.Employees.Average(e => (decimal?)e.Salary) })
    .ToListAsync();
// IT 3 105000 | HR 1 60000 | Finance 2 82000 | Claims 2 51500 | Legal 0 null
```

Note the `(decimal?)` cast: `Average` over an empty set (Legal) returns NULL in SQL and would throw for a non-nullable `decimal`. Sahil (no department) is in no group. A full recursive hierarchy (all levels under Anita) needs a recursive CTE via raw SQL or `HierarchyId` (EF Core 8+); see the Raw SQL, Views, Stored Procedures & Functions page.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `GroupBy` translates to `GROUP BY` only when you project the key and aggregates; returning groups loads all rows (EF Core 7+) or throws (older).
- A `Where` after `GroupBy` becomes `HAVING`; conditional aggregates become `CASE` inside the aggregate.
- Grouping from the child table drops parents with no children (Sunrise); start from the parent for zero counts.
- EF wraps `SUM` in `COALESCE(..., 0)`; `AVG`, `MIN`, `MAX` ignore NULLs; `Max`/`Min`/`Average` of a non-nullable type on an empty set throws, so cast to nullable.
- `Join` is an inner join; left join is `GroupJoin` + `SelectMany` + `DefaultIfEmpty`, or `LeftJoin` in EF Core 10.
- In a left join, count non-null right-side rows, not `Count()`.
- Prefer navigations to explicit joins; use joins for unmodelled relationships.
- `Union`/`Intersect`/`Except` remove duplicates; `Concat` is `UNION ALL`.
- Enum-as-string columns sort and group alphabetically in SQL.

**Cheat sheet**

```csharp
db.Claims.GroupBy(c => c.Hospital.Name)
    .Select(g => new { g.Key, Count = g.Count(), Total = g.Sum(c => c.Amount) });      // GROUP BY
db.Claims.GroupBy(c => c.HospitalId).Where(g => g.Count() > 2).Select(g => g.Key);   // HAVING
g.Count(c => c.Status == ClaimStatus.Pending)                                        // COUNT(CASE...)
db.Claims.MaxAsync(c => (decimal?)c.Amount);                                         // safe on empty
db.Claims.AverageAsync(c => c.ApprovedAmount ?? 0);                                  // count NULL as 0
db.Claims.Join(db.Hospitals, c => c.HospitalId, h => h.HospitalId, (c, h) => new { c.ClaimId, h.Name });
from h in db.Hospitals join c in db.Claims on h.HospitalId equals c.HospitalId into hc
from c in hc.DefaultIfEmpty() select new { h.Name, Id = (int?)c.ClaimId };          // LEFT JOIN
db.Hospitals.LeftJoin(db.Claims, h => h.HospitalId, c => c.HospitalId, (h, c) => new { h.Name, c.ClaimId }); // EF Core 10
db.Hospitals.Select(h => new { h.Name, Count = h.Claims.Count });                    // prefer navigations
a.Union(b); a.Concat(b); a.Intersect(b); a.Except(b); q.Distinct();
```

**Checklist**

- [ ] Write claims per hospital with count, sum and average and read the `GROUP BY`
- [ ] Explain why Sunrise is missing and fix it
- [ ] Explain which `GroupBy` shapes translate and what returning groups does
- [ ] State the NULL behaviour of `Sum`, `Average`, `Max` and the empty-set exception
- [ ] Write an inner join on a non-key column
- [ ] Write a left join with `GroupJoin`/`DefaultIfEmpty` and with EF Core 10 `LeftJoin`
- [ ] Avoid the left-join `Count()` bug
- [ ] Use `Union`, `Concat`, `Intersect`, `Except` and say which keep duplicates
- [ ] Count reports per manager with the self-reference

**Interview questions (short answers)**

1. **When does `GroupBy` translate to SQL `GROUP BY`?** When the result projects the key and aggregate functions of each group.
2. **What happens if you return the groups themselves?** EF Core 7+ loads all rows ordered by the key and groups in memory; older versions throw.
3. **How do you write HAVING in LINQ?** A `Where` on the grouping before or after the `Select` (`g.Count() > 2`).
4. **What does EF return for `Sum` of a nullable column with all NULLs?** 0, because EF wraps `SUM` in `COALESCE`.
5. **How do `Average` and NULL interact?** NULLs are ignored, so the divisor is the non-null count; use `?? 0` to include them.
6. **Why can `MaxAsync(c => c.Amount)` throw?** On an empty set SQL returns NULL, which can't go into a non-nullable `decimal`; cast to `decimal?`.
7. **How do you write a left join in LINQ?** `join ... into g` then `from x in g.DefaultIfEmpty()`, or `LeftJoin` in EF Core 10.
8. **What's the left-join counting bug?** `Count()` counts the NULL row for parents with no children; count non-null children instead.
9. **Join or navigation property?** Navigation when the relationship is modelled; it's shorter and the join condition comes from the model.
10. **Union vs Concat?** `Union` is `UNION` (removes duplicates); `Concat` is `UNION ALL` (keeps them, cheaper).
11. **What do `Intersect` and `Except` translate to?** SQL `INTERSECT` and `EXCEPT`.
12. **Why does `OrderBy(c => c.Status)` sort alphabetically?** The enum is stored as a string, so SQL sorts the text.
13. **How do you count reports per manager?** `GroupBy(e => e.ManagerId)` with `Count()`, or `m.Reports.Count` via the self-referencing navigation.
14. **What do new EF Core 10 `LeftJoin`/`RightJoin` replace?** The `GroupJoin` + `SelectMany` + `DefaultIfEmpty` pattern.
