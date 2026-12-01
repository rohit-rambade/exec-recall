# Projections & DTOs

Use `Select` to shape query results into anonymous types, records and DTOs: navigation properties without `Include`, nested collections, computed and conditional values, reusable projection expressions, `ProjectTo`, and how to avoid client evaluation.

## 1. Why Project

A query that returns entities reads **every mapped column**, starts tracking (unless `AsNoTracking`) and gives you an object graph with cycles (`Claim.Hospital.Claims[0].Hospital...`). A projection asks SQL for exactly the columns you need.

| | Return entities | Project with `Select` |
| --- | --- | --- |
| Columns read | All columns of every included table | Only the ones referenced |
| Change tracking | Yes (unless `AsNoTracking`) | No: DTOs and anonymous types are never tracked |
| Related data | Needs `Include` | Navigations used in `Select` are joined automatically |
| Serialization cycles | Possible | None: DTOs are flat or tree-shaped |
| Aggregates (count, sum) | Load rows, compute in memory | Computed in SQL |
| Can update and `SaveChanges` | Yes | No (DTOs are read-only results) |

**Rule of thumb:** read endpoints and reports project; commands that modify data load entities.

## 2. Select into Anonymous Types

```csharp
var rows = await db.Claims
    .Where(c => c.Amount >= 60000)
    .OrderByDescending(c => c.Amount)
    .Select(c => new { c.ClaimId, c.Amount, c.Status })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId, c.Amount, c.Status
FROM Claims AS c
WHERE c.Amount >= 60000.0
ORDER BY c.Amount DESC;
```

```text
{ ClaimId = 1005, Amount = 250000.00, Status = Settled }
{ ClaimId = 1002, Amount = 120000.00, Status = Pending }
{ ClaimId = 1004, Amount =  85000.00, Status = Rejected }
{ ClaimId = 1006, Amount =  60000.00, Status = Settled }
```

`Status` comes back as the `ClaimStatus` enum: the value converter (`HasConversion<string>()`) still runs on projected columns. Anonymous types are fine inside a method; they can't be a method's return type, so use a record for anything that leaves the method.

## 3. Select into Records (DTOs)

```csharp
public record ClaimSummaryDto(
    int ClaimId,
    string PolicyNo,
    string PatientName,
    string HospitalName,
    DateOnly ClaimDate,
    decimal Amount,
    decimal? ApprovedAmount,
    ClaimStatus Status);
```

```csharp
var summaries = await db.Claims
    .OrderBy(c => c.ClaimId)
    .Select(c => new ClaimSummaryDto(
        c.ClaimId,
        c.Policy.PolicyNo,
        c.Policy.Patient.Name,
        c.Hospital.Name,
        c.ClaimDate,
        c.Amount,
        c.ApprovedAmount,
        c.Status))
    .ToListAsync();
```

Constructor syntax and object-initializer syntax (`new ClaimSummaryDto { ... }` for a class with `init` properties) both translate. Object initializers are slightly safer for reuse because EF can see member names (useful when a projection is composed further, e.g. a `Where` after the `Select`).

## 4. Navigation Properties Without Include

Notice there was no `Include` above. When a projection touches `c.Policy.Patient.Name`, EF generates the joins itself and selects only that column.

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId, p.PolicyNo, p0.Name, h.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status
FROM Claims AS c
INNER JOIN Policies  AS p  ON c.PolicyId   = p.PolicyId
INNER JOIN Patients  AS p0 ON p.PatientId  = p0.PatientId
INNER JOIN Hospitals AS h  ON c.HospitalId = h.HospitalId
ORDER BY c.ClaimId;
```

```text
1001 POL-1001 Ravi Kumar  City Care   2025-05-10  45000  40000 Settled
1002 POL-1001 Ravi Kumar  Lifeline    2025-09-02 120000   null Pending
1003 POL-1002 Sunita Shah Lifeline    2025-07-15  30000  30000 Approved
1004 POL-1002 Sunita Shah City Care   2025-12-01  85000      0 Rejected
1005 POL-1003 Arjun Mehta Apollo Plus 2024-03-20 250000 230000 Settled
1006 POL-1003 Arjun Mehta Apollo Plus 2024-08-11  60000  60000 Settled
1007 POL-1004 Kavya Nair  City Care   2025-11-05  15000   null Pending
```

`Include` inside a projection is ignored: the projection already decides what's loaded.

**Optional navigations:** `Employee.Department` is optional, so EF uses `LEFT JOIN` and the result can be `null`. In the lambda you can write `e.Department!.Name` or `e.Department == null ? null : e.Department.Name`; in SQL both become a nullable column (Sahil gets `null`, no `NullReferenceException`, because SQL does the navigation, not C#).

```csharp
var staff = await db.Employees
    .OrderBy(e => e.EmpId)
    .Select(e => new { e.Name, Dept = e.Department!.Name, Manager = e.Manager!.Name })
    .ToListAsync();
// Anita IT null | Rohit IT Anita | Amit IT Rohit | ... | Sahil null Anita | Pooja Finance Neha
```

## 5. Nested Collections in Projections

Project a collection navigation with an inner `Select(...).ToList()`. EF loads it in the same query (a `LEFT JOIN` ordered by the parent key).

```csharp
public record PatientClaimsDto(string Name, string City, List<PolicyDto> Policies);
public record PolicyDto(string PolicyNo, decimal SumInsured, List<ClaimLineDto> Claims);
public record ClaimLineDto(int ClaimId, decimal Amount, ClaimStatus Status);

var patients = await db.Patients
    .OrderBy(p => p.PatientId)
    .Select(p => new PatientClaimsDto(
        p.Name,
        p.City,
        p.Policies.Select(po => new PolicyDto(
            po.PolicyNo,
            po.SumInsured,
            po.Claims.OrderBy(c => c.ClaimId)
                     .Select(c => new ClaimLineDto(c.ClaimId, c.Amount, c.Status))
                     .ToList()))
         .ToList()))
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT p.Name, p.City, p.PatientId, s.PolicyNo, s.SumInsured, s.PolicyId, s.ClaimId, s.Amount, s.Status
FROM Patients AS p
LEFT JOIN (
    SELECT po.PolicyNo, po.SumInsured, po.PolicyId, po.PatientId, c.ClaimId, c.Amount, c.Status
    FROM Policies AS po
    LEFT JOIN Claims AS c ON po.PolicyId = c.PolicyId
) AS s ON p.PatientId = s.PatientId
ORDER BY p.PatientId, s.PolicyId, s.ClaimId;
```

```json
[
  { "name": "Ravi Kumar",  "city": "Pune",   "policies": [ { "policyNo": "POL-1001", "sumInsured": 500000,
      "claims": [ { "claimId": 1001, "amount": 45000, "status": "Settled" },
                  { "claimId": 1002, "amount": 120000, "status": "Pending" } ] } ] },
  { "name": "Sunita Shah", "city": "Mumbai", "policies": [ { "policyNo": "POL-1002", "...": "1003, 1004" } ] },
  { "name": "Arjun Mehta", "city": "Delhi",  "policies": [ { "policyNo": "POL-1003", "...": "1005, 1006" } ] },
  { "name": "Kavya Nair",  "city": "Pune",   "policies": [ { "policyNo": "POL-1004", "...": "1007" } ] },
  { "name": "Imran Khan",  "city": "Mumbai", "policies": [] }
]
```

Notes:

- EF adds the key columns (`PatientId`, `PolicyId`) it needs to group the rows even though you didn't select them.
- The same cartesian-explosion rule applies to sibling collections in a projection; `AsSplitQuery()` also works with projections.
- Aggregate a collection instead of materializing it when you only need totals: `TotalClaimed = p.Policies.SelectMany(x => x.Claims).Sum(c => c.Amount)`.

## 6. Computed Values

Arithmetic, `??`, string concatenation and many `Math`/string/date methods translate to SQL.

```csharp
var outstanding = await db.Claims
    .OrderBy(c => c.ClaimId)
    .Select(c => new
    {
        c.ClaimId,
        c.Amount,
        c.ApprovedAmount,
        Difference  = c.Amount - c.ApprovedAmount,          // decimal?: NULL when ApprovedAmount is NULL
        Outstanding = c.Amount - (c.ApprovedAmount ?? 0),    // treat NULL as nothing approved
        Label       = c.Policy.PolicyNo + " / " + c.Hospital.Name,
        ClaimYear   = c.ClaimDate.Year
    })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId, c.Amount, c.ApprovedAmount,
       c.Amount - c.ApprovedAmount AS Difference,
       c.Amount - COALESCE(c.ApprovedAmount, 0.0) AS Outstanding,
       p.PolicyNo + ' / ' + h.Name AS Label,
       DATEPART(year, c.ClaimDate) AS ClaimYear
FROM Claims AS c
INNER JOIN Policies  AS p ON c.PolicyId   = p.PolicyId
INNER JOIN Hospitals AS h ON c.HospitalId = h.HospitalId
ORDER BY c.ClaimId;
```

```text
ClaimId  Amount  Approved  Difference  Outstanding  Label                    Year
1001      45000     40000        5000         5000  POL-1001 / City Care     2025
1002     120000      null        null       120000  POL-1001 / Lifeline      2025
1003      30000     30000           0            0  POL-1002 / Lifeline      2025
1004      85000         0       85000        85000  POL-1002 / City Care     2025
1005     250000    230000       20000        20000  POL-1003 / Apollo Plus   2024
1006      60000     60000           0            0  POL-1003 / Apollo Plus   2024
1007      15000      null        null        15000  POL-1004 / City Care     2025
```

Decide what NULL means in your business rule: `Difference` follows SQL NULL arithmetic, `Outstanding` uses `??` (which becomes `COALESCE`).

## 7. Conditional Projections

The C# conditional operator becomes a `CASE` expression.

```csharp
var decisions = await db.Claims
    .OrderBy(c => c.ClaimId)
    .Select(c => new
    {
        c.ClaimId,
        Decision = c.Status == ClaimStatus.Pending  ? "Awaiting decision"
                 : c.Status == ClaimStatus.Rejected ? "Rejected"
                 : "Paid or approved",
        Band = c.Amount >= 100000 ? "High" : c.Amount >= 50000 ? "Medium" : "Low",
        FullyApproved = c.ApprovedAmount == c.Amount
    })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId,
       CASE WHEN c.Status = 'Pending'  THEN 'Awaiting decision'
            WHEN c.Status = 'Rejected' THEN 'Rejected'
            ELSE 'Paid or approved' END AS Decision,
       CASE WHEN c.Amount >= 100000.0 THEN 'High'
            WHEN c.Amount >= 50000.0  THEN 'Medium'
            ELSE 'Low' END AS Band,
       CASE WHEN c.ApprovedAmount = c.Amount AND c.ApprovedAmount IS NOT NULL
            THEN CAST(1 AS bit) ELSE CAST(0 AS bit) END AS FullyApproved
FROM Claims AS c
ORDER BY c.ClaimId;
```

```text
1001 Paid or approved   Low    False
1002 Awaiting decision  High   False
1003 Paid or approved   Low    True
1004 Rejected           Medium False
1005 Paid or approved   High   False
1006 Paid or approved   Medium True
1007 Awaiting decision  Low    False
```

EF adds the `IS NOT NULL` part so a NULL `ApprovedAmount` gives `false` (C# semantics) instead of SQL's unknown.

## 8. Reusable Projections with Expression<Func<...>>

Put the projection in one place and reuse it in every query. It must be an **expression**, not a `Func`, or EF can't translate it (a `Func` forces the whole entity to be loaded and mapped on the client).

```csharp
public record ClaimDto(int ClaimId, string HospitalName, decimal Amount, decimal Outstanding, ClaimStatus Status)
{
    public static readonly Expression<Func<Claim, ClaimDto>> Projection = c => new ClaimDto(
        c.ClaimId,
        c.Hospital.Name,
        c.Amount,
        c.Amount - (c.ApprovedAmount ?? 0),
        c.Status);
}

// Reuse
var pending = await db.Claims.Where(c => c.Status == ClaimStatus.Pending)
                             .Select(ClaimDto.Projection).ToListAsync();
// 1002 Lifeline 120000 120000 Pending
// 1007 City Care 15000 15000 Pending

var one = await db.Claims.Where(c => c.ClaimId == 1005)
                         .Select(ClaimDto.Projection).SingleOrDefaultAsync();
// 1005 Apollo Plus 250000 20000 Settled
```

**Limitation:** you can't call `ClaimDto.Projection` *inside* another projection (e.g. for a nested collection) because EF sees a delegate invocation it can't translate. Options: write the nested projection inline, use LINQKit (`AsExpandable()` + `.Invoke()`), or compose with `Select(ClaimDto.Projection)` on the collection when it is an `IQueryable` / navigation (`p.Claims.AsQueryable().Select(ClaimDto.Projection)` works in many cases).

**Wrong:**

```csharp
Func<Claim, ClaimDto> map = c => new ClaimDto(...);
var all = db.Claims.Select(map).ToList();   // Enumerable.Select: loads full Claim rows, Hospital is null!
```

## 9. AutoMapper and Mapster ProjectTo (Brief)

Mapping libraries can build the `Select` expression from a mapping configuration so you don't write it by hand.

```csharp
// AutoMapper
var dtos = await db.Claims
    .ProjectTo<ClaimDto>(mapper.ConfigurationProvider)   // builds a Select expression
    .ToListAsync();

// Mapster
var dtos2 = await db.Claims.ProjectToType<ClaimDto>().ToListAsync();
```

Points:

- Use `ProjectTo`, **not** `mapper.Map<List<ClaimDto>>(await db.Claims.ToListAsync())`, which loads full entities first.
- Flattening conventions (`HospitalName` from `Hospital.Name`) produce the joins automatically.
- Custom resolvers that call C# methods can't be translated; keep mappings to member access and simple expressions.
- AutoMapper moved to a commercial licence for newer versions (2025); check licensing. Many teams now hand-write projections or use Mapster or source-generated mappers (Mapperly, which can also generate `IQueryable` projections).

## 10. Projection vs Include: Generated SQL

Same need: show claim id, amount, patient and hospital for pending claims.

```csharp
// A: Include
var a = await db.Claims
    .Include(c => c.Policy).ThenInclude(p => p.Patient)
    .Include(c => c.Hospital)
    .Where(c => c.Status == ClaimStatus.Pending)
    .ToListAsync();

// B: Projection
var b = await db.Claims
    .Where(c => c.Status == ClaimStatus.Pending)
    .Select(c => new { c.ClaimId, c.Amount, Patient = c.Policy.Patient.Name, Hospital = c.Hospital.Name })
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
-- A: 21 columns, rows tracked
SELECT c.ClaimId, c.Amount, c.ApprovedAmount, c.ClaimDate, c.HospitalId, c.PolicyId, c.Status,
       p.PolicyId, p.EndDate, p.PatientId, p.PolicyNo, p.StartDate, p.SumInsured,
       p0.PatientId, p0.City, p0.DOB, p0.Gender, p0.Name,
       h.HospitalId, h.City, h.Name
FROM Claims AS c
INNER JOIN Policies  AS p  ON c.PolicyId   = p.PolicyId
INNER JOIN Patients  AS p0 ON p.PatientId  = p0.PatientId
INNER JOIN Hospitals AS h  ON c.HospitalId = h.HospitalId
WHERE c.Status = 'Pending';

-- B: 4 columns, nothing tracked
SELECT c.ClaimId, c.Amount, p0.Name AS Patient, h.Name AS Hospital
FROM Claims AS c
INNER JOIN Policies  AS p  ON c.PolicyId   = p.PolicyId
INNER JOIN Patients  AS p0 ON p.PatientId  = p0.PatientId
INNER JOIN Hospitals AS h  ON c.HospitalId = h.HospitalId
WHERE c.Status = 'Pending';
```

```text
1002 120000 Ravi Kumar Lifeline
1007  15000 Kavya Nair City Care
```

| | Include | Projection |
| --- | --- | --- |
| Columns | All of 4 tables (21 here) | 4 |
| Tracking | Yes (snapshot per entity) | No |
| Can use covering index | Rarely | Yes, if the index covers the selected columns |
| Result type | Entity graph | DTO shaped for the caller |
| Use when | You will modify and save | Read-only display |

## 11. Avoiding Client Evaluation in Projections

EF Core translates as much as it can. In the **final `Select`** it is allowed to run untranslatable C# on the client after fetching the columns; anywhere else (`Where`, `OrderBy`, `GroupBy`, before `Skip/Take`) it throws.

```csharp
static string Mask(string policyNo) => "****" + policyNo[^4..];

// OK: top-level projection. SQL fetches PolicyNo, Mask runs in .NET
var masked = await db.Policies.Select(p => new { p.PolicyId, Masked = Mask(p.PolicyNo) }).ToListAsync();
// 1 ****1001, 2 ****1002, 3 ****1003, 4 ****1004

// THROWS: InvalidOperationException "The LINQ expression ... could not be translated"
var bad = await db.Policies.Where(p => Mask(p.PolicyNo) == "****1001").ToListAsync();
```

**Traps in projections**

- **Passing the whole entity** to a client method (`Describe(c)`) makes EF fetch every column of `Claim`, and any navigation the method reads is `null` because it wasn't loaded.
- **Instance methods on a captured object** (e.g. a service or the `DbContext`) in the projection: EF Core can throw ("client projection contains reference to constant expression") to stop it caching your object in the query cache. Use static methods.
- **Ordering or filtering on a client-computed value** forces you to `AsEnumerable()` first, moving all rows to memory. Compute the value in SQL instead (arithmetic, `CASE`, a mapped database function).
- **`ToString()`, `string.Format`, interpolation** of non-string values may or may not translate depending on type and version; check the logged SQL.

**How to check:** log the SQL (`LogTo`), or call `query.ToQueryString()` and look for the columns and expressions you expected.

```csharp
Console.WriteLine(db.Claims.Select(ClaimDto.Projection).ToQueryString());
```

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Projections read only the columns you reference, are never tracked and have no cycles.
- Navigations used inside `Select` are joined automatically; `Include` is not needed (and is ignored).
- Required references join with `INNER JOIN`, optional ones with `LEFT JOIN`; null navigations give `null` values, not exceptions.
- Nested collections use `Select(...).ToList()` and come back in one query (or split with `AsSplitQuery`).
- `??` becomes `COALESCE`, `?:` becomes `CASE`, arithmetic and concatenation run in SQL.
- Reusable projections must be `Expression<Func<T, TDto>>`, not `Func<T, TDto>`.
- Use `ProjectTo`/`ProjectToType`, never map after loading full entities.
- Client evaluation is allowed only in the final projection; keep it to static methods over scalar columns.
- Use `ToQueryString()` to see the SQL a projection produces.

**Cheat sheet**

```csharp
db.Claims.Select(c => new { c.ClaimId, c.Amount });                                // anonymous
db.Claims.Select(c => new ClaimSummaryDto(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name,
    c.Hospital.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status));          // record + joins
db.Patients.Select(p => new { p.Name, Policies = p.Policies.Select(x => x.PolicyNo).ToList() });  // nested
db.Claims.Select(c => new { Outstanding = c.Amount - (c.ApprovedAmount ?? 0) });   // COALESCE
db.Claims.Select(c => new { Band = c.Amount >= 100000 ? "High" : "Low" });         // CASE
public static readonly Expression<Func<Claim, ClaimDto>> Projection = c => new ClaimDto(...);
db.Claims.Select(ClaimDto.Projection);                                             // reuse
db.Claims.ProjectTo<ClaimDto>(mapper.ConfigurationProvider);                       // AutoMapper
db.Claims.ProjectToType<ClaimDto>();                                               // Mapster
db.Claims.Select(ClaimDto.Projection).ToQueryString();                             // inspect SQL
```

**Checklist**

- [ ] List four benefits of projecting over returning entities
- [ ] Write `ClaimSummaryDto` with patient and hospital names and no `Include`
- [ ] Explain how EF handles `e.Department!.Name` for Sahil
- [ ] Project patients -> policies -> claims as nested DTOs
- [ ] Compute outstanding amount with correct NULL handling
- [ ] Write a conditional projection and read its `CASE` SQL
- [ ] Create a reusable `Expression<Func<Claim, ClaimDto>>` and explain why not `Func`
- [ ] Explain which client evaluation is allowed and which throws

**Interview questions (short answers)**

1. **What is a projection in EF Core?** A `Select` that shapes results into a different type, so SQL reads only the needed columns.
2. **Are projected DTOs tracked?** No; only entity instances are tracked. An entity inside an anonymous type is tracked, though.
3. **Do you need `Include` to use a navigation in `Select`?** No; EF generates the joins, and `Include` is ignored in a projection.
4. **What happens if an optional navigation is null in a projection?** SQL uses `LEFT JOIN` and the value comes back `null`; no exception.
5. **How do you project a collection?** `p.Policies.Select(x => new PolicyDto(...)).ToList()` inside the outer `Select`.
6. **What does `??` translate to?** `COALESCE`.
7. **What does a conditional operator translate to?** A `CASE WHEN ... THEN ... ELSE ... END` expression.
8. **Why must a reusable projection be an `Expression<Func<>>`?** EF translates expression trees; a compiled `Func` can only run in memory after loading full entities.
9. **What does `ProjectTo` do?** Builds a `Select` expression from AutoMapper's configuration so mapping happens in SQL.
10. **When is client evaluation allowed?** Only in the final (top-level) projection; elsewhere an untranslatable expression throws.
11. **Why avoid passing the whole entity to a method in `Select`?** It loads every column and the method sees unloaded (null) navigations.
12. **How do you see the SQL of a projection?** `ToQueryString()` or `LogTo`/logging.
13. **Projection or Include for an API list?** Projection: fewer columns, no tracking, no cycles, DTO shaped for the client.
