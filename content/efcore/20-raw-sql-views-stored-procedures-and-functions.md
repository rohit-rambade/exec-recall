# Raw SQL, Views, Stored Procedures & Functions

When LINQ isn't enough: `FromSql` and `FromSqlRaw` (and SQL injection), composing LINQ over raw SQL, `SqlQuery<T>` for scalars and unmapped types, `ExecuteSql` for commands, keyless entities over views, calling stored procedures with output parameters, mapping scalar and table-valued functions, `EF.Functions`, and mapping inserts/updates/deletes to stored procedures.

## 1. When to Drop to SQL

LINQ covers most queries. Use SQL when:

| Need | Why LINQ struggles | Tool |
| --- | --- | --- |
| Recursive CTE (org chart), window functions, `PIVOT`, query hints | No LINQ equivalent | `FromSql` / `SqlQuery<T>` |
| Existing stored procedures owned by a DBA team | Logic lives in the database | `FromSql($"EXEC ...")`, `ExecuteSql` |
| Reporting views | Pre-built aggregation | Keyless entity + `ToView` |
| Reusable database logic in queries | Must run in SQL inside `WHERE`/`SELECT` | `HasDbFunction` |
| Bulk set-based commands | Avoid loading entities | `ExecuteUpdate`/`ExecuteDelete` first, then `ExecuteSql` |
| A generated query that is badly shaped | Hand-tuned SQL is faster | `FromSql`, then compose |

Raw SQL is tied to SQL Server syntax and column names: renaming a column in the model won't update the strings. Keep it in one place and cover it with integration tests (see the Testing with EF Core page).

## 2. FromSql with Interpolated Parameters (Safe)

`FromSql` (EF Core 7+, previously `FromSqlInterpolated`) takes a `FormattableString`. Every `{value}` becomes a **DbParameter**, not text.

```csharp
string status = "Pending";

var pending = await db.Claims
    .FromSql($"SELECT * FROM Claims WHERE Status = {status}")
    .AsNoTracking()
    .ToListAsync();
// 1002 (120000, Lifeline), 1007 (15000, City Care)
```

Generated SQL (SQL Server, simplified)

```sql
-- @p0 = N'Pending' (sent as a parameter)
SELECT * FROM Claims WHERE Status = @p0
```

**Rules for `FromSql` on an entity set**

- The SQL must return **all columns** of the entity (or at least all mapped ones) with **matching names**; `SELECT *` from the mapped table is simplest.
- It can't return related data; compose `Include` after it instead (section 4).
- Results are tracked unless you use `AsNoTracking()`.
- Parameters can only replace **values**, never table or column names.

## 3. FromSqlRaw and SQL Injection

`FromSqlRaw` takes a plain `string`. If you build that string by concatenation, user input becomes SQL.

```csharp
// DANGEROUS: concatenating user input
string status = "x' OR '1'='1";     // attacker-controlled query string value

var leaked = await db.Claims
    .FromSqlRaw("SELECT * FROM Claims WHERE Status = '" + status + "'")
    .ToListAsync();
```

SQL actually sent

```sql
SELECT * FROM Claims WHERE Status = 'x' OR '1'='1'
```

```text
7 rows: every claim returned. With "'; DELETE FROM Claims; --" it could do far worse.
```

**Safe ways to use the Raw variants**

```csharp
// Positional placeholders are parameterized (this is NOT string.Format)
db.Claims.FromSqlRaw("SELECT * FROM Claims WHERE Status = {0}", status);

// Explicit SqlParameter (Microsoft.Data.SqlClient)
var p = new SqlParameter("@status", status);
db.Claims.FromSqlRaw("SELECT * FROM Claims WHERE Status = @status", p);
```

**Dynamic identifiers** (a column name from a sort option) can't be parameters. Whitelist them:

```csharp
string column = sortBy switch
{
    "amount" => "Amount",
    "date"   => "ClaimDate",
    _        => "ClaimId"                     // never the raw input
};
db.Claims.FromSqlRaw($"SELECT * FROM Claims ORDER BY {column}");   // safe only because column is whitelisted
```

| API | Input | Parameterized? |
| --- | --- | --- |
| `FromSql($"... {v}")` | `FormattableString` | Yes, always |
| `FromSqlRaw("... {0}", v)` | `string` + args | Yes |
| `FromSqlRaw("... @p", sqlParam)` | `string` + `DbParameter` | Yes |
| `FromSqlRaw("..." + v)` or `FromSqlRaw($"... {v}")` | Built string | **No: injection** |

The last row is the trap: `FromSqlRaw($"...{v}")` compiles (an interpolated string converts to `string`) and inlines the value. EF Core includes an analyzer warning for this pattern; don't suppress it.

## 4. Composing LINQ on Top of FromSql

If the SQL is a composable `SELECT`, EF wraps it as a subquery and adds your LINQ.

```csharp
string status = "Pending";

var bigPending = await db.Claims
    .FromSql($"SELECT * FROM Claims WHERE Status = {status}")
    .Where(c => c.Amount > 50000)
    .Include(c => c.Hospital)
    .OrderByDescending(c => c.Amount)
    .ToListAsync();
// 1002 Lifeline 120000
```

Generated SQL (SQL Server, simplified)

```sql
SELECT s.*, h.*
FROM (
    SELECT * FROM Claims WHERE Status = @p0
) AS s
INNER JOIN Hospitals AS h ON s.HospitalId = h.HospitalId
WHERE s.Amount > 50000.0
ORDER BY s.Amount DESC;
```

**Not composable:** `EXEC` of a stored procedure, SQL ending with `;`, or SQL using `ORDER BY` without `TOP`/`OFFSET` inside the subquery. Composing on those throws. Materialize first, then use LINQ to Objects:

```csharp
var list = await db.Claims.FromSql($"EXEC dbo.usp_GetClaimsByHospital @HospitalId = {1}").ToListAsync();
var filtered = list.Where(c => c.Amount > 40000);   // in memory
```

## 5. SqlQuery<T> for Scalars and Unmapped Types

`Database.SqlQuery<T>` returns non-entity results. Scalars arrived in EF Core 7; arbitrary unmapped classes in EF Core 8.

**Scalars**

```csharp
int claimCount = await db.Database
    .SqlQuery<int>($"SELECT COUNT(*) AS Value FROM Claims")
    .SingleAsync();                                             // 7

List<int> bigIds = await db.Database
    .SqlQuery<int>($"SELECT ClaimId AS Value FROM Claims")
    .Where(id => id > 1004)                                     // composed
    .OrderBy(id => id)
    .ToListAsync();                                             // 1005, 1006, 1007
```

Generated SQL (SQL Server, simplified)

```sql
SELECT s.Value FROM (SELECT ClaimId AS Value FROM Claims) AS s
WHERE s.Value > 1004
ORDER BY s.Value;
```

When EF composes over a scalar query it expects the column to be named **`Value`**; alias it to be safe.

**Unmapped types (EF Core 8+)**: a recursive CTE for the org chart

```csharp
public class OrgRow
{
    public int EmpId { get; set; }
    public string Name { get; set; } = "";
    public int Level { get; set; }
}

var org = await db.Database.SqlQuery<OrgRow>($"""
    WITH Org AS (
        SELECT EmpId, Name, 0 AS Level FROM Employees WHERE ManagerId IS NULL
        UNION ALL
        SELECT e.EmpId, e.Name, o.Level + 1
        FROM Employees e JOIN Org o ON e.ManagerId = o.EmpId
    )
    SELECT EmpId, Name, Level FROM Org
    """)
    .ToListAsync();

foreach (var r in org.OrderBy(r => r.Level).ThenBy(r => r.EmpId))
    Console.WriteLine($"{new string(' ', r.Level * 2)}{r.Name} (L{r.Level})");
```

```text
Anita (L0)
  Rohit (L1)
  Priya (L1)
  Neha (L1)
  Kabir (L1)
  Sahil (L1)
    Amit (L2)
    Meera (L2)
    Pooja (L2)
```

A `WITH` query can't be wrapped in a subquery, so sort in memory (as above) or put the `ORDER BY` in the SQL. Property names must match column names; the type needs no registration in the model.

## 6. ExecuteSql / ExecuteSqlRaw for Commands

For `INSERT`/`UPDATE`/`DELETE`/DDL that return no rows. Returns the number of rows affected.

```csharp
int claimId = 1007;
decimal approved = 15000m;

int rows = await db.Database.ExecuteSqlAsync(
    $"UPDATE Claims SET Status = 'Approved', ApprovedAmount = {approved} WHERE ClaimId = {claimId}");
// rows = 1
```

```sql
-- @p0 = 15000.00, @p1 = 1007
UPDATE Claims SET Status = 'Approved', ApprovedAmount = @p0 WHERE ClaimId = @p1
```

Points:

- It runs **immediately** and bypasses the change tracker: already-loaded `Claim` 1007 objects still show `Pending`. Reload them or use a fresh context.
- It joins the current transaction if you started one with `db.Database.BeginTransactionAsync()`.
- For simple set-based updates prefer type-safe `ExecuteUpdateAsync`/`ExecuteDeleteAsync` (EF Core 7+); use `ExecuteSql` for things they can't express (`MERGE`, DDL, `TRUNCATE`).
- `ExecuteSqlRaw` has the same injection rules as `FromSqlRaw`.

## 7. Keyless Entities Mapped to a View

Create the view (in a migration with `migrationBuilder.Sql(...)`, since EF does not create objects mapped with `ToView`):

```sql
CREATE VIEW dbo.vw_HospitalClaimTotals AS
SELECT h.HospitalId,
       h.Name                          AS HospitalName,
       COUNT(c.ClaimId)                AS ClaimCount,
       ISNULL(SUM(c.Amount), 0)        AS TotalClaimed,
       ISNULL(SUM(c.ApprovedAmount), 0) AS TotalApproved
FROM Hospitals h
LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
GROUP BY h.HospitalId, h.Name;
```

```csharp
public class HospitalClaimTotal
{
    public int HospitalId { get; set; }
    public string HospitalName { get; set; } = "";
    public int ClaimCount { get; set; }
    public decimal TotalClaimed { get; set; }
    public decimal TotalApproved { get; set; }
}

// ClaimsDbContext
public DbSet<HospitalClaimTotal> HospitalClaimTotals => Set<HospitalClaimTotal>();

modelBuilder.Entity<HospitalClaimTotal>(e =>
{
    e.HasNoKey();                                   // keyless
    e.ToView("vw_HospitalClaimTotals", "dbo");      // migrations will not try to create a table
    e.Property(x => x.TotalClaimed).HasPrecision(12, 2);
    e.Property(x => x.TotalApproved).HasPrecision(12, 2);
});
```

```csharp
var totals = await db.HospitalClaimTotals
    .OrderByDescending(t => t.TotalClaimed)
    .ToListAsync();
```

Generated SQL (SQL Server, simplified)

```sql
SELECT v.ClaimCount, v.HospitalId, v.HospitalName, v.TotalApproved, v.TotalClaimed
FROM dbo.vw_HospitalClaimTotals AS v
ORDER BY v.TotalClaimed DESC;
```

```text
HospitalId  HospitalName  ClaimCount  TotalClaimed  TotalApproved
3           Apollo Plus   2           310000        290000
2           Lifeline      2           150000         30000
1           City Care     3           145000         40000
4           Sunrise       0                0             0
```

**Keyless entity rules:** never tracked, can't be inserted/updated/deleted via `SaveChanges`, can't be the principal of a relationship (they can have reference navigations to normal entities), and need an explicit mapping (`ToView`, `ToTable`, `ToSqlQuery`) or are used only with `FromSql`. Alternative without a database view: `e.ToSqlQuery("SELECT ...")` defines the query in the model.

## 8. Calling Stored Procedures

**Procedure that returns entity rows**

```sql
CREATE PROCEDURE dbo.usp_GetClaimsByHospital @HospitalId INT AS
    SELECT * FROM Claims WHERE HospitalId = @HospitalId;
```

```csharp
int hospitalId = 1;
var claims = await db.Claims
    .FromSql($"EXEC dbo.usp_GetClaimsByHospital @HospitalId = {hospitalId}")
    .AsNoTracking()
    .ToListAsync();
// 1001 (45000), 1004 (85000), 1007 (15000)
```

For a result set that isn't an entity, use `db.Database.SqlQuery<MyRow>($"EXEC ...")` (EF Core 8+).

**Output parameters with `SqlParameter`**

```sql
CREATE PROCEDURE dbo.usp_GetHospitalTotal
    @HospitalId INT,
    @Total DECIMAL(12,2) OUTPUT
AS
    SELECT @Total = ISNULL(SUM(Amount), 0) FROM Claims WHERE HospitalId = @HospitalId;
```

```csharp
using System.Data;
using Microsoft.Data.SqlClient;

var idParam = new SqlParameter("@HospitalId", 1);
var totalParam = new SqlParameter("@Total", SqlDbType.Decimal)
{
    Direction = ParameterDirection.Output,
    Precision = 12,
    Scale = 2
};

await db.Database.ExecuteSqlRawAsync(
    "EXEC dbo.usp_GetHospitalTotal @HospitalId, @Total OUTPUT", idParam, totalParam);

decimal total = (decimal)totalParam.Value;     // 145000.00 (City Care)

// Same thing with the interpolated API: DbParameter objects are passed through as-is
await db.Database.ExecuteSqlAsync($"EXEC dbo.usp_GetHospitalTotal {idParam}, {totalParam} OUTPUT");
```

Output values are available only after the command finishes (and, for procedures that also return rows, after the reader is fully consumed). Check for `DBNull.Value` before casting.

## 9. Mapping Scalar and Table-Valued Functions (HasDbFunction)

Map a SQL function to a C# method so you can call it **inside LINQ** and have it run in SQL.

**Scalar function**

```sql
CREATE FUNCTION dbo.fn_ClaimOutstanding(@Amount DECIMAL(12,2), @Approved DECIMAL(12,2))
RETURNS DECIMAL(12,2) AS
BEGIN
    RETURN @Amount - ISNULL(@Approved, 0);
END;
```

```csharp
public class ClaimsDbContext : DbContext
{
    // Body never runs in a query: EF translates the call
    public static decimal ClaimOutstanding(decimal amount, decimal? approved)
        => throw new NotSupportedException("Only for use in LINQ to Entities.");

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDbFunction(typeof(ClaimsDbContext).GetMethod(
                nameof(ClaimOutstanding), [typeof(decimal), typeof(decimal?)])!)
            .HasName("fn_ClaimOutstanding")
            .HasSchema("dbo");
    }
}

var owed = await db.Claims
    .Where(c => ClaimsDbContext.ClaimOutstanding(c.Amount, c.ApprovedAmount) > 50000)
    .Select(c => new { c.ClaimId, Outstanding = ClaimsDbContext.ClaimOutstanding(c.Amount, c.ApprovedAmount) })
    .ToListAsync();
// 1002 120000, 1004 85000
```

Generated SQL (SQL Server, simplified)

```sql
SELECT c.ClaimId, dbo.fn_ClaimOutstanding(c.Amount, c.ApprovedAmount) AS Outstanding
FROM Claims AS c
WHERE dbo.fn_ClaimOutstanding(c.Amount, c.ApprovedAmount) > 50000.0;
```

Scalar UDFs in `WHERE` can't use indexes on the expression and historically ran row by row (SQL Server 2019+ can inline simple ones). For simple arithmetic, a plain LINQ expression is faster.

**Table-valued function (composable)**

```sql
CREATE FUNCTION dbo.fn_ClaimsByCity(@City VARCHAR(50))
RETURNS TABLE AS RETURN
    SELECT c.* FROM Claims c JOIN Hospitals h ON h.HospitalId = c.HospitalId
    WHERE h.City = @City;
```

```csharp
// Instance method on the context, returning IQueryable<Claim>
public IQueryable<Claim> ClaimsByCity(string city) => FromExpression(() => ClaimsByCity(city));

// OnModelCreating
modelBuilder.HasDbFunction(typeof(ClaimsDbContext).GetMethod(nameof(ClaimsByCity), [typeof(string)])!);

var punePending = await db.ClaimsByCity("Pune")
    .Where(c => c.Status == ClaimStatus.Pending)
    .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name })
    .ToListAsync();
// Pune claims: 1001, 1004, 1007 -> pending: 1007 City Care
```

Generated SQL (SQL Server, simplified)

```sql
SELECT f.ClaimId, h.Name AS Hospital
FROM dbo.fn_ClaimsByCity(@city) AS f
INNER JOIN Hospitals AS h ON f.HospitalId = h.HospitalId
WHERE f.Status = 'Pending';
```

Unlike a stored procedure, a TVF is fully composable: filters, joins, navigations and paging all go into the SQL.

## 10. EF.Functions

Provider-specific SQL functions you can call in LINQ. They only work inside queries (calling them in plain C# throws).

```csharp
// LIKE with wildcards (_ = one char, % = any)
var names = await db.Patients.Where(p => EF.Functions.Like(p.Name, "_a%")).Select(p => p.Name).ToListAsync();
// Ravi Kumar, Kavya Nair

var care = await db.Hospitals.Where(h => EF.Functions.Like(h.Name, "%Care%")).ToListAsync();
// City Care

// DATEDIFF (DateOnly overloads in recent versions; DateTime/DateTimeOffset overloads have existed longer)
var cutoff = new DateOnly(2025, 12, 31);
var old = await db.Claims
    .Where(c => EF.Functions.DateDiffDay(c.ClaimDate, cutoff) > 365)
    .Select(c => c.ClaimId)
    .ToListAsync();
// 1005, 1006

// Full-text search: needs a full-text catalog and index on the column
var ft = db.Hospitals.Where(h => EF.Functions.Contains(h.Name, "Care"));
var ft2 = db.Hospitals.Where(h => EF.Functions.FreeText(h.Name, "life line"));

// Collation for one comparison
var cs = db.Patients.Where(p => EF.Functions.Collate(p.Name, "SQL_Latin1_General_CP1_CS_AS") == "ravi kumar");   // no match: case-sensitive
```

Generated SQL (SQL Server, simplified)

```sql
SELECT p.Name FROM Patients AS p WHERE p.Name LIKE '_a%';
SELECT c.ClaimId FROM Claims AS c WHERE DATEDIFF(day, c.ClaimDate, @cutoff) > 365;
SELECT h.* FROM Hospitals AS h WHERE CONTAINS(h.Name, 'Care');
```

Note: `string.Contains/StartsWith` also translate to `LIKE` (with escaping of wildcards); use `EF.Functions.Like` when you need `_`/`%` patterns. Wrapping a column in `DATEDIFF` is not sargable; for "older than" filters, `c.ClaimDate < cutoff.AddDays(-365)` can use an index.

## 11. Mapping Insert/Update/Delete to Stored Procedures (EF Core 7+)

Some teams require all writes to go through procedures. EF Core 7+ can call them from `SaveChanges` instead of generating `INSERT`/`UPDATE`/`DELETE`.

```sql
CREATE PROCEDURE dbo.usp_Hospital_Insert @HospitalId INT, @Name VARCHAR(50), @City VARCHAR(50) AS
    INSERT INTO Hospitals (HospitalId, Name, City) VALUES (@HospitalId, @Name, @City);

CREATE PROCEDURE dbo.usp_Hospital_Update @HospitalId INT, @Name VARCHAR(50), @City VARCHAR(50) AS
BEGIN
    UPDATE Hospitals SET Name = @Name, City = @City WHERE HospitalId = @HospitalId;
    SELECT @@ROWCOUNT;
END;

CREATE PROCEDURE dbo.usp_Hospital_Delete @HospitalId INT AS
BEGIN
    DELETE FROM Hospitals WHERE HospitalId = @HospitalId;
    SELECT @@ROWCOUNT;
END;
```

```csharp
modelBuilder.Entity<Hospital>()
    .InsertUsingStoredProcedure("usp_Hospital_Insert", sp => sp
        .HasParameter(h => h.HospitalId)        // keys are ValueGeneratedNever in TechNotesDb
        .HasParameter(h => h.Name)
        .HasParameter(h => h.City))
    .UpdateUsingStoredProcedure("usp_Hospital_Update", sp => sp
        .HasOriginalValueParameter(h => h.HospitalId)
        .HasParameter(h => h.Name)
        .HasParameter(h => h.City)
        .HasRowsAffectedResultColumn())         // EF checks it for concurrency (0 rows = exception)
    .DeleteUsingStoredProcedure("usp_Hospital_Delete", sp => sp
        .HasOriginalValueParameter(h => h.HospitalId)
        .HasRowsAffectedResultColumn());
```

```csharp
db.Hospitals.Add(new Hospital { HospitalId = 5, Name = "Green Valley", City = "Nashik" });
await db.SaveChangesAsync();
```

SQL sent by `SaveChanges` (simplified)

```sql
EXEC [dbo].[usp_Hospital_Insert] @p0, @p1, @p2;   -- 5, 'Green Valley', 'Nashik'
```

Points:

- Parameters are passed **positionally**: the order of `HasParameter` calls must match the procedure's parameter order.
- For identity keys use an output parameter (`HasParameter(h => h.Id, p => p.IsOutput())`) or a result column (`HasResultColumn`) so EF can read the generated value back.
- Concurrency tokens use `HasOriginalValueParameter`; rows-affected (result column, output parameter or return value) lets EF detect conflicts.
- Queries still use generated `SELECT`s; this only changes writes.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `FromSql`, `SqlQuery` and `ExecuteSql` take `FormattableString`: interpolated values become parameters.
- `FromSqlRaw`/`ExecuteSqlRaw` with concatenation or `$"..."` inline values: SQL injection. Use placeholders or `SqlParameter`.
- Identifiers (column/table names) can't be parameters: whitelist them.
- `FromSql` on an entity must return all its columns with matching names; compose LINQ only on composable `SELECT`s (not `EXEC`).
- `SqlQuery<T>`: scalars (EF Core 7+), unmapped types (EF Core 8+); alias scalar columns `Value` when composing.
- `ExecuteSql` runs immediately, returns rows affected and bypasses the change tracker.
- Keyless entities (`HasNoKey`) map views (`ToView`), are read-only and never tracked; migrations don't create views.
- Output parameters need `SqlParameter` with `Direction = Output` and a type/precision.
- `HasDbFunction` maps scalar UDFs (callable in `Where`/`Select`) and TVFs (composable `IQueryable` via `FromExpression`).
- `EF.Functions` exposes `Like`, `DateDiff*`, `Contains`/`FreeText`, `Collate` and more.
- `InsertUsingStoredProcedure` etc. (EF Core 7+) route `SaveChanges` writes through procedures; parameter order matters.

**Cheat sheet**

```csharp
db.Claims.FromSql($"SELECT * FROM Claims WHERE Status = {status}");                 // safe
db.Claims.FromSqlRaw("SELECT * FROM Claims WHERE Status = {0}", status);            // safe
db.Claims.FromSqlRaw("... WHERE Status = '" + status + "'");                        // INJECTION
db.Claims.FromSql($"SELECT * FROM Claims").Where(c => c.Amount > 50000).Include(c => c.Hospital);
db.Database.SqlQuery<int>($"SELECT COUNT(*) AS Value FROM Claims");                 // EF Core 7+
db.Database.SqlQuery<OrgRow>($"WITH Org AS (...) SELECT ...");                     // EF Core 8+
await db.Database.ExecuteSqlAsync($"UPDATE Claims SET Status = 'Approved' WHERE ClaimId = {id}");
modelBuilder.Entity<HospitalClaimTotal>().HasNoKey().ToView("vw_HospitalClaimTotals");
db.Claims.FromSql($"EXEC dbo.usp_GetClaimsByHospital @HospitalId = {id}");
new SqlParameter("@Total", SqlDbType.Decimal) { Direction = ParameterDirection.Output, Precision = 12, Scale = 2 };
modelBuilder.HasDbFunction(typeof(ClaimsDbContext).GetMethod(nameof(ClaimOutstanding))!).HasName("fn_ClaimOutstanding");
public IQueryable<Claim> ClaimsByCity(string city) => FromExpression(() => ClaimsByCity(city));
EF.Functions.Like(p.Name, "_a%"); EF.Functions.DateDiffDay(a, b); EF.Functions.Contains(col, "term");
modelBuilder.Entity<Hospital>().InsertUsingStoredProcedure("usp_Hospital_Insert", sp => sp.HasParameter(h => h.HospitalId) /* ... */);
```

**Checklist**

- [ ] List situations where raw SQL beats LINQ
- [ ] Demonstrate the injection with `FromSqlRaw` concatenation and fix it two ways
- [ ] Compose `Where`/`Include` over `FromSql` and read the subquery SQL
- [ ] Run a recursive CTE with `SqlQuery<T>` into an unmapped class
- [ ] Map `vw_HospitalClaimTotals` as a keyless entity and create it in a migration
- [ ] Call a stored procedure with an output parameter
- [ ] Map a scalar UDF and a TVF and use them in LINQ
- [ ] Use `EF.Functions.Like` and `DateDiffDay`
- [ ] Map Hospital inserts/updates/deletes to stored procedures

**Interview questions (short answers)**

1. **`FromSql` vs `FromSqlRaw`?** `FromSql` takes an interpolated `FormattableString` and always parameterizes; `FromSqlRaw` takes a string and is safe only with placeholders or `DbParameter`s.
2. **How does SQL injection happen with EF Core?** Concatenating or interpolating user input into a string passed to a `Raw` method.
3. **Can you parameterize a column name?** No; whitelist allowed names and map input to them.
4. **Requirements for `FromSql` on an entity?** Return all entity columns with matching names, no related data; tracked by default.
5. **Can you compose LINQ on `FromSql`?** Yes, if the SQL is a composable `SELECT`; EF wraps it as a subquery. Not on `EXEC`.
6. **What is `SqlQuery<T>`?** Raw SQL returning scalars (EF Core 7+) or unmapped types (EF Core 8+) without registering an entity.
7. **What does `ExecuteSql` return?** The number of rows affected; it runs immediately and ignores the change tracker.
8. **What is a keyless entity?** An entity with `HasNoKey()`, read-only and untracked, typically mapped to a view or raw SQL.
9. **Does a migration create a view mapped with `ToView`?** No; create it with `migrationBuilder.Sql`.
10. **How do you read a stored procedure output parameter?** Pass a `SqlParameter` with `Direction = Output` to `ExecuteSqlRaw`/`ExecuteSql` and read `.Value` afterwards.
11. **Scalar function vs table-valued function mapping?** Scalar: static method + `HasDbFunction`, used in expressions. TVF: method returning `IQueryable<T>` via `FromExpression`, composable like a table.
12. **What is `EF.Functions`?** A set of provider functions (`Like`, `DateDiffDay`, `Contains`, `Collate`) translated to SQL, usable only in queries.
13. **Can `SaveChanges` use stored procedures?** Yes, EF Core 7+ `InsertUsingStoredProcedure`/`UpdateUsingStoredProcedure`/`DeleteUsingStoredProcedure`.
14. **Why prefer `ExecuteUpdateAsync` over `ExecuteSql` for bulk updates?** It's type-safe and refactor-friendly; use raw SQL only for what it can't express.
