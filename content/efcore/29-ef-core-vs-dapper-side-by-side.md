# EF Core vs Dapper Side by Side

The same eight data-access tasks on TechNotesDb written with EF Core and with Dapper, followed by performance, productivity and maintainability trade-offs, how to use both in one application, and a decision table.

## 1. What Dapper Is

Dapper is a **micro-ORM**: a set of extension methods on ADO.NET's `IDbConnection` that run the SQL you write and map result rows to objects (and objects to parameters). It was built at Stack Overflow.

| | EF Core | Dapper |
| --- | --- | --- |
| You write | LINQ (EF writes SQL) | SQL |
| Mapping | Model with relationships, conventions, Fluent API | Column name → property name, per query |
| Change tracking | Yes | No |
| Migrations | Yes | No (use DbUp, SSDT, Flyway, or EF migrations) |
| Relationships | Navigations, `Include`, projections | Multi-mapping (`splitOn`) or separate queries |
| Unit of work | `SaveChanges` batches all changes | Each `Execute` is a command |
| Provider portability | Mostly (LINQ is provider-neutral) | SQL is vendor-specific |

Dapper does **not** generate SQL, track changes or manage the schema. That is the point: nothing between you and the database.

## 2. Setup

```bash
dotnet add package Dapper
dotnet add package Microsoft.Data.SqlClient
dotnet add package Dapper.SqlBuilder        # optional, for dynamic WHERE clauses
```

```csharp
// A small connection factory (registered as a singleton)
public interface IDbConnectionFactory { SqlConnection Create(); }

public sealed class SqlConnectionFactory(IConfiguration config) : IDbConnectionFactory
{
    private readonly string _cs = config.GetConnectionString("TechNotesDb")!;
    public SqlConnection Create() => new(_cs);
}

builder.Services.AddSingleton<IDbConnectionFactory, SqlConnectionFactory>();
```

**Type notes for the shared model**

- `ClaimStatus` is stored as text. Dapper parses a string column into an enum when reading, but **sends an enum parameter as an int**. Pass `status.ToString()` in parameters.
- `DateOnly`: older Dapper versions need a type handler; recent 2.1.x releases may handle it (check your version). A handler is harmless:

```csharp
public sealed class DateOnlyHandler : SqlMapper.TypeHandler<DateOnly>
{
    public override DateOnly Parse(object value) => DateOnly.FromDateTime((DateTime)value);
    public override void SetValue(IDbDataParameter p, DateOnly value)
    { p.DbType = DbType.Date; p.Value = value.ToDateTime(TimeOnly.MinValue); }
}
SqlMapper.AddTypeHandler(new DateOnlyHandler());   // once at startup
```

- `char Gender` maps from `CHAR(1)`; `decimal` from `DECIMAL(12,2)`.

The DTOs used below:

```csharp
public record ClaimRow(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                       DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);
public record HospitalTotals(string Hospital, int ClaimCount, decimal TotalAmount, decimal TotalApproved);
```

Dapper maps by **column name** (case-insensitive) or, for records, by constructor parameter order and names, so the SQL aliases must match.

## 3. Task 1: List Pending Claims

**EF Core**

```csharp
var pending = await db.Claims.AsNoTracking()
    .Where(c => c.Status == ClaimStatus.Pending)
    .OrderBy(c => c.ClaimDate)
    .Select(c => new ClaimRow(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name, c.Hospital.Name,
                              c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
    .ToListAsync(ct);
```

**Dapper**

```csharp
const string sql = """
    SELECT c.ClaimId, p.PolicyNo, pt.Name AS PatientName, h.Name AS HospitalName,
           c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status
    FROM Claims c
    JOIN Policies p  ON p.PolicyId = c.PolicyId
    JOIN Patients pt ON pt.PatientId = p.PatientId
    JOIN Hospitals h ON h.HospitalId = c.HospitalId
    WHERE c.Status = @Status
    ORDER BY c.ClaimDate
    """;
await using var conn = factory.Create();
var pending = (await conn.QueryAsync<ClaimRow>(
    new CommandDefinition(sql, new { Status = "Pending" }, cancellationToken: ct))).AsList();
```

```text
1002  POL-1001  Ravi Kumar  Lifeline   2025-09-02  120000.00  NULL  Pending
1007  POL-1004  Kavya Nair  City Care  2025-11-05   15000.00  NULL  Pending
```

**Notes:** essentially the same SQL. EF writes the joins from navigations; Dapper needs the aliases to match the record. Dapper opens and closes a closed connection for you. Use `CommandDefinition` to pass a `CancellationToken`.

## 4. Task 2: One Claim by Id with Its Related Data

**EF Core**: load an entity graph.

```csharp
var claim = await db.Claims.AsNoTracking()
    .Include(c => c.Hospital)
    .Include(c => c.Policy).ThenInclude(p => p.Patient)
    .FirstOrDefaultAsync(c => c.ClaimId == 1001, ct);
// claim.Policy.Patient.Name = "Ravi Kumar", claim.Hospital.Name = "City Care"
```

**Dapper**: multi-mapping. One row is split into several objects at the columns named in `splitOn`.

```csharp
const string sql = """
    SELECT c.ClaimId, c.PolicyId, c.HospitalId, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status,
           p.PolicyId, p.PatientId, p.PolicyNo, p.SumInsured, p.StartDate, p.EndDate,
           pt.PatientId, pt.Name, pt.Gender, pt.DOB, pt.City,
           h.HospitalId, h.Name, h.City
    FROM Claims c
    JOIN Policies p  ON p.PolicyId = c.PolicyId
    JOIN Patients pt ON pt.PatientId = p.PatientId
    JOIN Hospitals h ON h.HospitalId = c.HospitalId
    WHERE c.ClaimId = @Id
    """;

var result = await conn.QueryAsync<Claim, Policy, Patient, Hospital, Claim>(
    sql,
    (claim, policy, patient, hospital) =>
    {
        policy.Patient = patient;
        claim.Policy = policy;
        claim.Hospital = hospital;
        return claim;
    },
    new { Id = 1001 },
    splitOn: "PolicyId,PatientId,HospitalId");    // first column of each next object

var claim = result.SingleOrDefault();
```

**Notes:** `splitOn` names the column where each new object **starts**, scanning left to right; the claim's own `PolicyId` comes before the split point, so the second `PolicyId` (from `p`) starts the `Policy` object. Mistakes here give silently empty objects. For one-to-many (a policy with its claims), Dapper returns one row per child and you de-duplicate with a dictionary yourself; EF does this for you.

## 5. Task 3: Insert a Claim

**EF Core**

```csharp
var claim = new Claim { ClaimId = 1008, PolicyId = 4, HospitalId = 4, ClaimDate = new DateOnly(2025, 12, 10),
                        Amount = 22000m, Status = ClaimStatus.Pending };
db.Claims.Add(claim);
await db.SaveChangesAsync(ct);
```

**Dapper**

```csharp
const string sql = """
    INSERT INTO Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status)
    VALUES (@ClaimId, @PolicyId, @HospitalId, @ClaimDate, @Amount, NULL, @Status)
    """;
int rows = await conn.ExecuteAsync(sql, new
{
    ClaimId = 1008, PolicyId = 4, HospitalId = 4, ClaimDate = new DateOnly(2025, 12, 10),
    Amount = 22000m, Status = nameof(ClaimStatus.Pending)
});
// For identity keys: "... OUTPUT INSERTED.ClaimId VALUES (...)" with ExecuteScalarAsync<int>
```

**Notes:** with EF you construct the object and EF writes the column list; renaming a property is a compile-time change. With Dapper, a renamed column breaks at run time. Passing a list to `ExecuteAsync` runs the statement once per item (convenient, but not a bulk insert).

## 6. Task 4: Update a Claim's Status

**EF Core**: load-modify-save (only changed columns are updated), or set-based.

```csharp
var claim = await db.Claims.FindAsync([1002], ct);
claim!.Status = ClaimStatus.Approved;
claim.ApprovedAmount = 100000m;
await db.SaveChangesAsync(ct);
// UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1 WHERE [ClaimId] = @p2

// or, without loading (EF Core 7+)
await db.Claims.Where(c => c.ClaimId == 1002)
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, ClaimStatus.Approved)
                              .SetProperty(c => c.ApprovedAmount, 100000m), ct);
```

**Dapper**

```csharp
int rows = await conn.ExecuteAsync(
    "UPDATE Claims SET Status = @Status, ApprovedAmount = @Approved WHERE ClaimId = @Id AND Status = 'Pending'",
    new { Status = "Approved", Approved = 100000m, Id = 1002 });
if (rows == 0) { /* not found or not pending */ }
```

**Notes:** EF's load-modify-save is two round trips but runs your domain rules on the object and supports concurrency tokens automatically. Dapper is one round trip; you write the guard (`AND Status = 'Pending'`) in SQL.

## 7. Task 5: Delete

```csharp
// EF Core
int n = await db.Claims.Where(c => c.ClaimId == 1008).ExecuteDeleteAsync(ct);   // or Remove + SaveChanges

// Dapper
int n = await conn.ExecuteAsync("DELETE FROM Claims WHERE ClaimId = @Id", new { Id = 1008 });
```

**Notes:** identical SQL. With EF and a soft-delete query filter, remember `ExecuteDelete` does a real delete; with Dapper there is no filter at all, so every query must add `WHERE IsDeleted = 0` itself.

## 8. Task 6: Paged Search with Dynamic Filters

Filters: optional status, hospital id, minimum amount; newest first; page 1 of size 3.

**EF Core**: compose `IQueryable`.

```csharp
public record ClaimSearch(ClaimStatus? Status, int? HospitalId, decimal? MinAmount, int Page = 1, int Size = 20);

IQueryable<Claim> q = db.Claims.AsNoTracking();
if (s.Status is { } st)     q = q.Where(c => c.Status == st);
if (s.HospitalId is { } hid) q = q.Where(c => c.HospitalId == hid);
if (s.MinAmount is { } min) q = q.Where(c => c.Amount >= min);

int total = await q.CountAsync(ct);
var items = await q.OrderByDescending(c => c.ClaimDate).ThenBy(c => c.ClaimId)
    .Skip((s.Page - 1) * s.Size).Take(s.Size)
    .Select(c => new ClaimRow(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name, c.Hospital.Name,
                              c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
    .ToListAsync(ct);
```

**Dapper**: `SqlBuilder` templates (or `DynamicParameters` with a hand-built `StringBuilder`).

```csharp
var builder = new SqlBuilder();
var page = builder.AddTemplate("""
    SELECT c.ClaimId, p.PolicyNo, pt.Name AS PatientName, h.Name AS HospitalName,
           c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status
    FROM Claims c
    JOIN Policies p ON p.PolicyId = c.PolicyId
    JOIN Patients pt ON pt.PatientId = p.PatientId
    JOIN Hospitals h ON h.HospitalId = c.HospitalId
    /**where**/
    ORDER BY c.ClaimDate DESC, c.ClaimId
    OFFSET @Skip ROWS FETCH NEXT @Take ROWS ONLY
    """, new { Skip = (s.Page - 1) * s.Size, Take = s.Size });
var count = builder.AddTemplate("SELECT COUNT(*) FROM Claims c /**where**/");

if (s.Status is { } st)      builder.Where("c.Status = @Status", new { Status = st.ToString() });
if (s.HospitalId is { } hid) builder.Where("c.HospitalId = @HospitalId", new { HospitalId = hid });
if (s.MinAmount is { } min)  builder.Where("c.Amount >= @MinAmount", new { MinAmount = min });

int total = await conn.ExecuteScalarAsync<int>(count.RawSql, count.Parameters);
var items = (await conn.QueryAsync<ClaimRow>(page.RawSql, page.Parameters)).AsList();
```

```csharp
// DynamicParameters alternative
var p = new DynamicParameters();
var where = new List<string>();
if (s.Status is { } st) { where.Add("c.Status = @Status"); p.Add("Status", st.ToString(), DbType.AnsiString, size: 10); }
string sql = $"SELECT ... FROM Claims c {(where.Count > 0 ? "WHERE " + string.Join(" AND ", where) : "")} ORDER BY ...";
// only fixed SQL fragments are concatenated; values always go through parameters
```

Search `{ MinAmount = 50000 }`, page 1, size 3:

```text
total = 4
1004  POL-1002  Sunita Shah  City Care    2025-12-01   85000.00       0.00  Rejected
1002  POL-1001  Ravi Kumar   Lifeline     2025-09-02  120000.00       NULL  Pending
1006  POL-1003  Arjun Mehta  Apollo Plus  2024-08-11   60000.00   60000.00  Settled
```

**Notes:** this is where EF shines: composable, type-safe filters with no string handling. Dapper is fine but you own every fragment; never concatenate values. Note `DbType.AnsiString` to match the `varchar` column and avoid implicit conversions that kill index seeks (Dapper sends strings as `nvarchar(4000)` by default).

## 9. Task 7: Aggregates per Hospital

**EF Core**

```csharp
var totals = await db.Hospitals.AsNoTracking()
    .Select(h => new HospitalTotals(
        h.Name,
        h.Claims.Count(),
        h.Claims.Sum(c => (decimal?)c.Amount) ?? 0,
        h.Claims.Sum(c => c.ApprovedAmount) ?? 0))
    .OrderByDescending(x => x.TotalAmount)
    .ToListAsync(ct);
```

**Dapper**

```csharp
var totals = await conn.QueryAsync<HospitalTotals>("""
    SELECT h.Name AS Hospital, COUNT(c.ClaimId) AS ClaimCount,
           COALESCE(SUM(c.Amount), 0) AS TotalAmount,
           COALESCE(SUM(c.ApprovedAmount), 0) AS TotalApproved
    FROM Hospitals h
    LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
    GROUP BY h.Name
    ORDER BY TotalAmount DESC
    """);
```

```text
Apollo Plus  2  310000.00  290000.00
Lifeline     2  150000.00   30000.00
City Care    3  145000.00   40000.00
Sunrise      0       0.00       0.00
```

**Notes:** EF produces correlated subqueries per hospital (fine at this size; check the plan for big tables). The Dapper SQL is the one a DBA would write. Reporting queries are Dapper's sweet spot.

## 10. Task 8: Call a Stored Procedure

```sql
CREATE OR ALTER PROCEDURE dbo.GetClaimsByPolicy @PolicyId INT AS
SELECT ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status
FROM Claims WHERE PolicyId = @PolicyId ORDER BY ClaimDate;
```

```csharp
// EF Core: entity result (all entity columns must be returned), not composable after EXEC
var claims = await db.Claims.FromSql($"EXEC dbo.GetClaimsByPolicy @PolicyId = {1}").AsNoTracking().ToListAsync(ct);
// or unmapped type (EF Core 8+): db.Database.SqlQuery<ClaimRow>($"EXEC ...")

// Dapper
var claims = await conn.QueryAsync<Claim>("dbo.GetClaimsByPolicy", new { PolicyId = 1 },
                                          commandType: CommandType.StoredProcedure);
// 1001 (2025-05-10, Settled), 1002 (2025-09-02, Pending)
```

Output parameters and multiple result sets are simpler in Dapper (`DynamicParameters` with `ParameterDirection.Output`, `QueryMultipleAsync`). In EF, use raw ADO.NET via `GetDbConnection()` for those.

## 11. Task 9: Transactions

**EF Core**

```csharp
var strategy = db.Database.CreateExecutionStrategy();
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);
    var claim = await db.Claims.SingleAsync(c => c.ClaimId == 1003, ct);
    claim.Status = ClaimStatus.Settled;
    db.Payments.Add(new Payment { ClaimId = 1003, Amount = 30000m, PaidOnUtc = DateTime.UtcNow });
    await db.SaveChangesAsync(ct);            // both rows in one SaveChanges is already atomic;
    await tx.CommitAsync(ct);                 // the explicit tx matters when several calls are involved
});
```

**Dapper**

```csharp
await using var conn = factory.Create();
await conn.OpenAsync(ct);
await using var tx = await conn.BeginTransactionAsync(ct);
await conn.ExecuteAsync("UPDATE Claims SET Status = 'Settled' WHERE ClaimId = @Id AND Status = 'Approved'",
                        new { Id = 1003 }, tx);
await conn.ExecuteAsync("INSERT INTO Payments (ClaimId, Amount, PaidOnUtc) VALUES (@Id, @Amount, SYSUTCDATETIME())",
                        new { Id = 1003, Amount = 30000m }, tx);
await tx.CommitAsync(ct);
```

**Notes:** with Dapper you must pass `tx` to **every** call; forgetting it throws ("ExecuteNonQuery requires the command to have a transaction..."). (`Payment` is the demo table from the Transactions page.)

## 12. Performance Comparison (Illustrative)

Indicative numbers for small reads on a local SQL Server; network and SQL time usually dominate, so run your own BenchmarkDotNet tests.

| Scenario | EF Core (tracked) | EF Core `AsNoTracking` + projection | Dapper |
| --- | --- | --- | --- |
| Single row by key | ~1.3x Dapper | ~1.05-1.15x Dapper | 1.0x |
| 1,000 rows, 8 columns | ~2x Dapper, more allocations | ~1.1x Dapper | 1.0x |
| Insert 1 row | Similar | n/a | Similar |
| Insert 1,000 rows | Batched, few round trips | n/a | 1,000 commands unless you use TVP/bulk copy |
| Set-based update | `ExecuteUpdate`: one statement | n/a | One statement |
| Compiled query hot path | Close to Dapper | Close to Dapper | 1.0x |

Takeaway: modern EF Core with `AsNoTracking` and a projection is close to Dapper for simple reads. The big gaps come from tracking large result sets, N+1, over-fetching, and poor LINQ translations, not from EF itself. For batched writes, EF can even beat naive Dapper loops.

## 13. Trade-offs

| Concern | EF Core | Dapper |
| --- | --- | --- |
| Productivity for CRUD | High: no SQL, change tracking, migrations | Lower: write and maintain every statement |
| Complex reporting SQL | LINQ may be awkward or translate poorly | Natural: write the exact SQL |
| Type safety / refactoring | Compile-time checked LINQ | SQL strings checked only at run time (tests needed) |
| Schema evolution | Migrations from the model | External tool |
| Domain model | Rich entities, owned/complex types, inheritance | Flat DTOs; you map aggregates by hand |
| Control of SQL | Indirect (`ToQueryString`, tags, raw SQL escape hatch) | Total |
| Learning curve | Larger (tracking, loading, translation rules) | Small if you know SQL |
| Hidden costs | Accidental N+1, tracking, cartesian joins | Copy-pasted SQL, missing parameters, nvarchar mismatches |
| Testing | Needs a real database for query behaviour | Needs a real database for everything |

## 14. Using Both in One App

A common split: **EF Core for writes and aggregate loading** (change tracking, concurrency, interceptors), **Dapper for read-heavy reporting** (hand-tuned SQL). They can share one connection and transaction.

```csharp
public sealed class ClaimReports(ClaimsDbContext db)
{
    public async Task<IReadOnlyList<HospitalTotals>> HospitalTotalsAsync(CancellationToken ct)
    {
        var conn = db.Database.GetDbConnection();                   // EF's connection, not disposed by us
        var tx = db.Database.CurrentTransaction?.GetDbTransaction(); // join EF's transaction if one is open
        var rows = await conn.QueryAsync<HospitalTotals>(
            new CommandDefinition(HospitalTotalsSql, transaction: tx, cancellationToken: ct));
        return rows.AsList();
    }
}
```

```csharp
// A write and a Dapper read in the same transaction
await using var tx = await db.Database.BeginTransactionAsync(ct);
claim.Approve(30000m);
await db.SaveChangesAsync(ct);
var check = await db.Database.GetDbConnection()
    .ExecuteScalarAsync<int>("SELECT COUNT(*) FROM Claims WHERE Status = 'Approved'",
                             transaction: tx.GetDbTransaction());
await tx.CommitAsync(ct);
```

Rules: do not dispose the connection you get from `GetDbConnection()`; pass the EF transaction explicitly; remember Dapper writes are invisible to EF's change tracker (reload tracked entities or call `ChangeTracker.Clear()`), and EF query filters (soft delete, tenant) do not apply to Dapper SQL.

## 15. Decision Table

| Situation | Choose |
| --- | --- |
| CRUD-heavy line-of-business app, rich domain | EF Core |
| Team strong in SQL, existing stored procedures, reporting system | Dapper |
| Mostly EF, a few slow or complex reports | EF Core + Dapper for those reads |
| Need migrations and model-first schema | EF Core |
| Bulk loads / ETL | Neither alone: `SqlBulkCopy` or SSIS/ADF |
| Hot read path where every microsecond counts | Dapper or EF compiled query; benchmark both |
| Multiple database vendors from one code base | EF Core (LINQ is portable) |
| Microservice with 5 simple queries | Either; Dapper keeps it tiny |

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Dapper is a micro-ORM: extension methods on `IDbConnection` that map SQL results to objects; no SQL generation, tracking or migrations.
- Multi-mapping splits each row into several objects at the `splitOn` columns.
- Dynamic filters: EF composes `IQueryable`; Dapper uses `SqlBuilder` or `DynamicParameters` with fixed fragments only.
- Dapper sends enums as ints and strings as `nvarchar(4000)` by default: pass `ToString()` and `DbType.AnsiString` for varchar columns.
- With Dapper, pass the transaction to every call.
- EF with `AsNoTracking` and projections is close to Dapper for simple reads.
- Use both: EF for writes, Dapper for reporting, sharing `GetDbConnection()` and `GetDbTransaction()`.
- Dapper bypasses EF query filters, interceptors and the change tracker.

**Cheat sheet**

```csharp
await conn.QueryAsync<T>(sql, new { Id = 1 });                 // list
await conn.QuerySingleOrDefaultAsync<T>(sql, new { Id = 1 });  // one row
await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM Claims");
await conn.ExecuteAsync("UPDATE ... WHERE ClaimId = @Id", new { Id = 1 }, tx);
await conn.QueryAsync<Claim, Hospital, Claim>(sql, (c, h) => { c.Hospital = h; return c; }, splitOn: "HospitalId");
await conn.QueryAsync<Claim>("dbo.GetClaimsByPolicy", new { PolicyId = 1 }, commandType: CommandType.StoredProcedure);
using var multi = await conn.QueryMultipleAsync("SELECT ...; SELECT ...");
var p = new DynamicParameters(); p.Add("Status", "Pending", DbType.AnsiString, size: 10);
var b = new SqlBuilder(); var t = b.AddTemplate("SELECT ... /**where**/"); b.Where("c.Amount >= @Min", new { Min = 50000m });

var conn2 = db.Database.GetDbConnection();                     // share EF's connection
var tx2 = db.Database.CurrentTransaction?.GetDbTransaction();  // and transaction
```

**Checklist**

- [ ] Write the pending-claims query with both EF Core and Dapper
- [ ] Use multi-mapping with `splitOn` to load a claim with policy, patient and hospital
- [ ] Build a dynamic search with `SqlBuilder` and with `IQueryable`
- [ ] Call a stored procedure with both libraries
- [ ] Run two Dapper commands in a transaction
- [ ] Run a Dapper report on EF's connection inside an EF transaction
- [ ] Benchmark EF no-tracking projection vs Dapper for one query
- [ ] Explain when you would pick each

**Interview questions (short answers)**

1. **What is Dapper?** A micro-ORM: extension methods on `IDbConnection` that execute SQL and map rows to objects.
2. **What does Dapper not do?** Generate SQL, track changes, manage relationships automatically, or run migrations.
3. **What is `splitOn`?** The column names where multi-mapping starts each next object in a row.
4. **How do you build dynamic WHERE clauses safely in Dapper?** `SqlBuilder` or `DynamicParameters`, concatenating only fixed fragments, never values.
5. **Is EF Core much slower than Dapper?** Not for simple no-tracking projections; the gap is small. Tracking and bad query shapes cause most of the difference.
6. **Pitfall with enums in Dapper?** They are sent as ints; pass the string for text columns.
7. **Why specify `DbType.AnsiString`?** To send `varchar` instead of `nvarchar`, avoiding implicit conversion and index scans.
8. **How do Dapper transactions work?** Open the connection, `BeginTransaction`, pass `tx` to every call, then commit.
9. **Can EF and Dapper share a transaction?** Yes: `db.Database.GetDbConnection()` and `CurrentTransaction.GetDbTransaction()`.
10. **What do you lose with Dapper next to EF?** Query filters, interceptors, change tracking and compile-time-checked queries.
11. **When choose Dapper?** Reporting, complex hand-tuned SQL, stored-procedure-heavy systems, tiny services.
12. **When choose EF Core?** CRUD, rich domain models, migrations, dynamic composable queries, portability.
13. **How do you load one-to-many with Dapper?** Multi-mapping plus a dictionary to de-duplicate parents, or `QueryMultiple` with two result sets.
