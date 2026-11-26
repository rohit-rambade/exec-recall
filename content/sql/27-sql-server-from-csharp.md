# SQL Server from C# (ADO.NET, Dapper & EF Core)

How a .NET application talks to SQL Server: connection strings, raw ADO.NET (`SqlConnection`, `SqlCommand`, `SqlDataReader`), parameters and SQL injection, stored procedures with output parameters, transactions, async code, connection pooling, Dapper, EF Core, table-valued parameters, and how to choose between them.

All examples query the `TechNotesDb` tables from the **Sample Database** page and target .NET 8/9/10 with C# 12+.

## 1. Packages and Connection Strings

| Package | Use |
| --- | --- |
| `Microsoft.Data.SqlClient` | The current ADO.NET provider for SQL Server. Use this, **not** the old `System.Data.SqlClient` (deprecated) |
| `Dapper` | Micro-ORM: extension methods on `IDbConnection` that map rows to objects |
| `Microsoft.EntityFrameworkCore.SqlServer` | EF Core provider for SQL Server |
| `Microsoft.EntityFrameworkCore.Design` + `dotnet-ef` tool | Migrations and scaffolding |

```text
dotnet add package Microsoft.Data.SqlClient
dotnet add package Dapper
dotnet add package Microsoft.EntityFrameworkCore.SqlServer
```

**Typical connection strings**

```text
# Windows (integrated) authentication, local dev instance
Server=localhost;Database=TechNotesDb;Integrated Security=True;Encrypt=True;TrustServerCertificate=True;

# SQL authentication
Server=sql01.corp.local;Database=TechNotesDb;User ID=ClaimsApp;Password=<secret>;Encrypt=True;

# Azure SQL with Microsoft Entra ID (managed identity / developer login)
Server=tcp:myserver.database.windows.net,1433;Database=TechNotesDb;Authentication=Active Directory Default;Encrypt=True;
```

| Keyword | Meaning |
| --- | --- |
| `Server` / `Data Source` | Host, `host\instance`, or `host,port` |
| `Database` / `Initial Catalog` | Database name |
| `Integrated Security=True` | Use the current Windows (or Kerberos) identity; no password |
| `User ID`, `Password` | SQL authentication |
| `Encrypt` | `True` (default since Microsoft.Data.SqlClient 4.0), `False`, or `Strict` (TDS 8.0, SQL Server 2022+) |
| `TrustServerCertificate=True` | Skip certificate validation. OK for local dev with a self-signed cert; **don't use in production** |
| `Connect Timeout` | Seconds to wait when opening (default 15) |
| `Application Name` | Shows up in `sys.dm_exec_sessions`; helps DBAs |
| `Max Pool Size` / `Min Pool Size` / `Pooling` | Connection pool settings (default 100 / 0 / true) |
| `MultipleActiveResultSets=True` | MARS: more than one open reader per connection |

**The classic upgrade error:** after moving to Microsoft.Data.SqlClient 4+, connections fail with *"The certificate chain was issued by an authority that is not trusted"*. Encryption is now on by default. Fix properly by installing a trusted certificate on the server; for local dev add `TrustServerCertificate=True`.

**Where to keep it:** `appsettings.json` (`ConnectionStrings` section) without secrets, plus user-secrets in development and environment variables / Azure Key Vault in production. Prefer integrated or Entra authentication so there is no password at all.

```csharp
string cs = builder.Configuration.GetConnectionString("TechNotesDb")!;

// Build or modify safely in code
var csb = new SqlConnectionStringBuilder(cs) { ApplicationName = "ClaimsApi", ConnectTimeout = 10 };
```

## 2. SqlConnection, SqlCommand and SqlDataReader

The three core ADO.NET objects:

| Object | Role |
| --- | --- |
| `SqlConnection` | An open session to the server (taken from the pool) |
| `SqlCommand` | A SQL statement or stored procedure + parameters, run on a connection |
| `SqlDataReader` | Fast, forward-only, read-only stream of result rows |

All three are `IDisposable`/`IAsyncDisposable`. Always wrap them in `using` / `await using` so the connection goes back to the pool even when an exception is thrown.

```csharp
using System.Data;
using Microsoft.Data.SqlClient;

public sealed record ClaimDto(int ClaimId, DateTime ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);

public sealed class ClaimReader(string connectionString)
{
    public async Task<List<ClaimDto>> GetClaimsForPolicyAsync(int policyId, CancellationToken ct = default)
    {
        const string sql = """
            SELECT ClaimId, ClaimDate, Amount, ApprovedAmount, Status
            FROM   dbo.Claims
            WHERE  PolicyId = @PolicyId
            ORDER BY ClaimDate;
            """;

        await using var conn = new SqlConnection(connectionString);
        await conn.OpenAsync(ct);

        await using var cmd = new SqlCommand(sql, conn);
        cmd.Parameters.Add("@PolicyId", SqlDbType.Int).Value = policyId;

        await using var reader = await cmd.ExecuteReaderAsync(ct);

        int ordId = reader.GetOrdinal("ClaimId"), ordDate = reader.GetOrdinal("ClaimDate"),
            ordAmt = reader.GetOrdinal("Amount"),  ordAppr = reader.GetOrdinal("ApprovedAmount"),
            ordSt  = reader.GetOrdinal("Status");

        var list = new List<ClaimDto>();
        while (await reader.ReadAsync(ct))
        {
            list.Add(new ClaimDto(
                reader.GetInt32(ordId),
                reader.GetDateTime(ordDate),
                reader.GetDecimal(ordAmt),
                reader.IsDBNull(ordAppr) ? null : reader.GetDecimal(ordAppr),   // NULL check
                reader.GetString(ordSt)));
        }
        return list;
    }
}

// await new ClaimReader(cs).GetClaimsForPolicyAsync(1);
// ClaimDto { ClaimId = 1001, ClaimDate = 2025-05-10, Amount = 45000.00, ApprovedAmount = 40000.00, Status = Settled }
// ClaimDto { ClaimId = 1002, ClaimDate = 2025-09-02, Amount = 120000.00, ApprovedAmount = ,     Status = Pending }
```

**Points**

- **Open late, close early.** Open the connection right before you need it; dispose it as soon as you're done. Pooling makes this cheap.
- `GetOrdinal` once outside the loop, then typed getters (`GetInt32`, `GetDecimal`) are faster than `reader["Name"]`.
- Calling `GetDecimal` on a NULL throws `SqlNullValueException`. Check `IsDBNull` first, or use `reader.GetFieldValue<decimal?>(i)`.
- `DATE` columns read as `DateTime`; Microsoft.Data.SqlClient 5.1+ also supports `GetFieldValue<DateOnly>`.
- A `SqlConnection` is **not thread-safe**. Never share one across concurrent tasks; create one per operation.
- One open reader per connection unless MARS is enabled. Read multiple result sets with `reader.NextResultAsync()`.

## 3. ExecuteScalar, ExecuteNonQuery and ExecuteReader

| Method | Returns | Use for |
| --- | --- | --- |
| `ExecuteReader(Async)` | `SqlDataReader` | Queries returning rows |
| `ExecuteScalar(Async)` | `object?`: first column of first row (`null` if no rows, `DBNull.Value` if the value is NULL) | `COUNT`, `SUM`, a single value, `SCOPE_IDENTITY()` |
| `ExecuteNonQuery(Async)` | `int`: rows affected (-1 for statements that don't report a count, or if `SET NOCOUNT ON`) | `INSERT`, `UPDATE`, `DELETE`, DDL, procedures without results |

```csharp
await using var conn = new SqlConnection(cs);
await conn.OpenAsync();

// ExecuteScalar
await using (var cmd = new SqlCommand("SELECT COUNT(*) FROM dbo.Claims WHERE Status = @Status;", conn))
{
    cmd.Parameters.Add("@Status", SqlDbType.VarChar, 10).Value = "Pending";
    int pending = (int)(await cmd.ExecuteScalarAsync())!;               // 2 (1002, 1007)
}

await using (var cmd = new SqlCommand("SELECT SUM(ApprovedAmount) FROM dbo.Claims;", conn))
{
    object? result = await cmd.ExecuteScalarAsync();
    decimal approved = result is DBNull or null ? 0m : (decimal)result; // 360000.00 (NULLs ignored)
}

// ExecuteNonQuery
await using (var cmd = new SqlCommand(
    "UPDATE dbo.Claims SET Status = 'Settled' WHERE ClaimId = @Id AND Status = 'Approved';", conn))
{
    cmd.Parameters.Add("@Id", SqlDbType.Int).Value = 1003;
    int rows = await cmd.ExecuteNonQueryAsync();                         // 1 (0 if run again)
}
```

**Insert and get the new identity value** (assuming the `ClaimPayments` table from the **Transactions & ACID** page, which has an identity key):

```csharp
const string sql = """
    INSERT INTO dbo.ClaimPayments (ClaimId, PaidAmount)
    OUTPUT inserted.PaymentId
    VALUES (@ClaimId, @PaidAmount);
    """;
await using var cmd = new SqlCommand(sql, conn);
cmd.Parameters.Add("@ClaimId", SqlDbType.Int).Value = 1003;
cmd.Parameters.Add("@PaidAmount", SqlDbType.Decimal).Value = 30000m;
cmd.Parameters["@PaidAmount"].Precision = 12;
cmd.Parameters["@PaidAmount"].Scale = 2;
int paymentId = (int)(await cmd.ExecuteScalarAsync())!;
```

## 4. Parameters (Never Concatenate)

### The SQL injection demo

```csharp
// VULNERABLE: user input pasted into the SQL text
string name = "x' OR 1=1 --";                         // typed into a search box
string sql = $"SELECT PatientId, Name FROM dbo.Patients WHERE Name = '{name}'";
// Sent to SQL Server: ... WHERE Name = 'x' OR 1=1 --'
// Returns ALL 5 patients. With "'; DROP TABLE dbo.Claims; --" it could destroy data.
```

```csharp
// SAFE: parameter value is sent separately and never parsed as SQL
await using var cmd = new SqlCommand(
    "SELECT PatientId, Name FROM dbo.Patients WHERE Name = @Name;", conn);
cmd.Parameters.Add("@Name", SqlDbType.VarChar, 50).Value = name;
// Returns 0 rows: nobody is literally called "x' OR 1=1 --"
```

String interpolation is still concatenation. Escaping quotes by hand (`name.Replace("'", "''")`) is fragile. **Always use parameters**. They also let SQL Server reuse cached execution plans.

### Add vs AddWithValue

```csharp
cmd.Parameters.AddWithValue("@Name", name);                   // infers NVARCHAR(len of value)
cmd.Parameters.Add("@Name", SqlDbType.VarChar, 50).Value = name;   // explicit: matches the column
```

`AddWithValue` guesses the type from the .NET value. A C# `string` becomes `NVARCHAR`; comparing it to a `VARCHAR` column (like `Patients.Name`) forces an implicit conversion on the column, which can turn an index seek into a scan. Different string lengths also create different cached plans. Prefer `Add` with explicit `SqlDbType`, size, precision and scale.

**NULL values:** pass `DBNull.Value`, not C# `null`:

```csharp
cmd.Parameters.Add("@ApprovedAmount", SqlDbType.Decimal).Value = (object?)approved ?? DBNull.Value;
```

**Identifiers can't be parameters.** For a dynamic sort column, whitelist it in C# (`switch` to known column names) rather than concatenating user input.

## 5. Calling a Stored Procedure with Output Parameters

```sql
CREATE OR ALTER PROCEDURE dbo.usp_GetPolicyClaimSummary
    @PolicyId     INT,
    @ClaimCount   INT           OUTPUT,
    @TotalClaimed DECIMAL(12,2) OUTPUT
AS
BEGIN
    SET NOCOUNT ON;
    IF NOT EXISTS (SELECT 1 FROM dbo.Policies WHERE PolicyId = @PolicyId)
        RETURN 1;                                         -- not found

    SELECT @ClaimCount   = COUNT(*),
           @TotalClaimed = ISNULL(SUM(Amount), 0)
    FROM   dbo.Claims
    WHERE  PolicyId = @PolicyId;

    RETURN 0;                                             -- success
END;
```

```csharp
await using var cmd = new SqlCommand("dbo.usp_GetPolicyClaimSummary", conn)
{
    CommandType = CommandType.StoredProcedure                 // no "EXEC" in the text
};

cmd.Parameters.Add("@PolicyId", SqlDbType.Int).Value = 1;

var countParam = cmd.Parameters.Add("@ClaimCount", SqlDbType.Int);
countParam.Direction = ParameterDirection.Output;

var totalParam = new SqlParameter("@TotalClaimed", SqlDbType.Decimal)
{
    Precision = 12, Scale = 2, Direction = ParameterDirection.Output
};
cmd.Parameters.Add(totalParam);

var returnParam = cmd.Parameters.Add("@ReturnValue", SqlDbType.Int);
returnParam.Direction = ParameterDirection.ReturnValue;

await cmd.ExecuteNonQueryAsync();

int returnCode = (int)returnParam.Value;     // 0
int count      = (int)countParam.Value;      // 2   (1001, 1002)
decimal total  = (decimal)totalParam.Value;  // 165000.00 (45000 + 120000)
```

**Points**

- Output and return values are only available **after** the command finishes; with `ExecuteReader`, after the reader is **closed**.
- For `PolicyId = 99` the procedure returns 1 and the output parameters are `DBNull.Value`; check before casting.
- Errors raised in the procedure (`THROW 50001, ...`) arrive as `SqlException` with `Number = 50001`.

```csharp
try { await cmd.ExecuteNonQueryAsync(); }
catch (SqlException ex) when (ex.Number == 50001) { /* business rule failure */ }
catch (SqlException ex) when (ex.Number is 2627 or 2601) { /* duplicate key */ }
```

## 6. Transactions with SqlTransaction

Settle a claim (update + insert) atomically:

```csharp
public async Task SettleClaimAsync(int claimId, CancellationToken ct = default)
{
    await using var conn = new SqlConnection(cs);
    await conn.OpenAsync(ct);
    await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);   // IsolationLevel optional

    try
    {
        await using var update = new SqlCommand("""
            UPDATE dbo.Claims SET Status = 'Settled'
            OUTPUT inserted.ApprovedAmount
            WHERE ClaimId = @Id AND Status = 'Approved';
            """, conn, tx);                                     // every command must get the transaction
        update.Parameters.Add("@Id", SqlDbType.Int).Value = claimId;
        var amount = await update.ExecuteScalarAsync(ct)
                     ?? throw new InvalidOperationException($"Claim {claimId} is not Approved.");

        await using var insert = new SqlCommand(
            "INSERT INTO dbo.ClaimPayments (ClaimId, PaidAmount) VALUES (@Id, @Amt);", conn, tx);
        insert.Parameters.Add("@Id", SqlDbType.Int).Value = claimId;
        insert.Parameters.Add("@Amt", SqlDbType.Decimal).Value = (decimal)amount;
        await insert.ExecuteNonQueryAsync(ct);

        await tx.CommitAsync(ct);
    }
    catch
    {
        await tx.RollbackAsync(CancellationToken.None);         // don't let cancellation skip rollback
        throw;
    }
}
// SettleClaimAsync(1003): claim 1003 Settled + payment of 30000.00
// SettleClaimAsync(1002): throws "Claim 1002 is not Approved." and nothing changes
```

**Points**

- A command on a connection with an open transaction **must** have `Transaction` set, or you get *"ExecuteReader requires the command to have a transaction..."*.
- Disposing a `SqlTransaction` that wasn't committed rolls it back, so even without the `catch` the work is undone.
- Choose the isolation level: `conn.BeginTransactionAsync(IsolationLevel.Snapshot, ct)`.
- **`TransactionScope`** (`System.Transactions`) is the ambient alternative; use `TransactionScopeAsyncFlowOption.Enabled` with async code. Two connections inside one scope escalate to a distributed transaction (MSDTC, Windows only).
- Alternatively, keep the transaction **inside a stored procedure** and make one call; fewer round trips while locks are held.

## 7. Async, Timeouts and Cancellation

Database calls are I/O-bound, so use the `*Async` methods in web apps and services. While waiting for SQL Server the thread goes back to the pool to serve other requests.

| Sync | Async |
| --- | --- |
| `conn.Open()` | `await conn.OpenAsync(ct)` |
| `cmd.ExecuteReader()` | `await cmd.ExecuteReaderAsync(ct)` |
| `reader.Read()` | `await reader.ReadAsync(ct)` |
| `cmd.ExecuteScalar()` / `ExecuteNonQuery()` | `ExecuteScalarAsync` / `ExecuteNonQueryAsync` |
| `tx.Commit()` | `await tx.CommitAsync(ct)` |

```csharp
cmd.CommandTimeout = 60;                 // seconds; default 30; 0 = wait forever
// Cancelling the token sends an "attention" to SQL Server and the call throws.
```

**Points**

- **Never block on async** (`.Result`, `.Wait()`) in ASP.NET Core; it wastes threads and can deadlock in UI apps.
- Command timeout is enforced by the client. When it fires, SQL Server stops the batch but does **not** roll back an open transaction unless the procedure uses `SET XACT_ABORT ON`.
- `ExecuteReaderAsync` with large `VARBINARY(MAX)` values: use `CommandBehavior.SequentialAccess` and stream with `GetStream()`.

## 8. Connection Pooling

Opening a physical connection (TCP, TLS, login) is expensive. ADO.NET keeps a **pool** of open connections.

- A separate pool exists per **exact connection string** (and per Windows identity for integrated security).
- `Open()` takes an idle connection from the pool (or creates one); `Dispose()`/`Close()` returns it. The physical connection stays open.
- On reuse, the driver resets session state (`sp_reset_connection`): temp tables are dropped and most `SET` options are reset (the transaction isolation level is reset too on SQL Server 2014+). Don't rely on any session state carrying over.
- Defaults: `Max Pool Size=100`, `Min Pool Size=0`, idle connections are removed after a few minutes.

**Pool exhaustion**

```text
System.InvalidOperationException: Timeout expired. The timeout period elapsed prior to obtaining
a connection from the pool. This may have occurred because all pooled connections were in use
and max pool size was reached.
```

Causes: **connections not disposed** (missing `using`), long-running queries holding connections, or blocking on async. Fix the leak first; raising `Max Pool Size` only hides it.

```csharp
SqlConnection.ClearPool(conn);       // drop pooled connections for one connection string
SqlConnection.ClearAllPools();       // e.g. after a failover in tests
```

**Don't** keep a `SqlConnection` in a static field or a singleton. Create, use and dispose per operation; the pool does the reuse.

## 9. Dapper

Dapper (from Stack Overflow) adds extension methods to `IDbConnection`. You still write the SQL; Dapper handles parameters and maps columns to properties/constructor parameters by name. It's nearly as fast as hand-written ADO.NET.

```csharp
using Dapper;

public sealed record ClaimRow(int ClaimId, int PolicyId, DateTime ClaimDate, decimal Amount,
                              decimal? ApprovedAmount, string Status);

await using var conn = new SqlConnection(cs);       // Dapper opens/closes it if it's closed

// Query<T>: many rows
var pending = (await conn.QueryAsync<ClaimRow>("""
    SELECT ClaimId, PolicyId, ClaimDate, Amount, ApprovedAmount, Status
    FROM   dbo.Claims
    WHERE  Status = @Status
    ORDER BY ClaimDate;
    """, new { Status = "Pending" })).AsList();
// 1002 (120000, policy 1), 1007 (15000, policy 4)

// Single row / scalar
var claim  = await conn.QuerySingleOrDefaultAsync<ClaimRow>(
    "SELECT ClaimId, PolicyId, ClaimDate, Amount, ApprovedAmount, Status FROM dbo.Claims WHERE ClaimId = @Id;",
    new { Id = 1005 });                                                  // 250000, Settled
var total  = await conn.ExecuteScalarAsync<decimal>("SELECT SUM(Amount) FROM dbo.Claims;");   // 605000

// Execute: INSERT/UPDATE/DELETE, returns rows affected
int rows = await conn.ExecuteAsync(
    "UPDATE dbo.Claims SET Status = 'Approved', ApprovedAmount = @Amt WHERE ClaimId = @Id AND Status = 'Pending';",
    new { Id = 1007, Amt = 15000m });                                    // 1

// IN list expansion: Dapper turns @Ids into (@Ids1, @Ids2, @Ids3)
var some = await conn.QueryAsync<ClaimRow>(
    "SELECT ClaimId, PolicyId, ClaimDate, Amount, ApprovedAmount, Status FROM dbo.Claims WHERE ClaimId IN @Ids;",
    new { Ids = new[] { 1001, 1003, 1005 } });

// Stored procedure with output parameter
var p = new DynamicParameters();
p.Add("@PolicyId", 3);
p.Add("@ClaimCount", dbType: DbType.Int32, direction: ParameterDirection.Output);
p.Add("@TotalClaimed", dbType: DbType.Decimal, precision: 12, scale: 2, direction: ParameterDirection.Output);
await conn.ExecuteAsync("dbo.usp_GetPolicyClaimSummary", p, commandType: CommandType.StoredProcedure);
int cnt = p.Get<int>("@ClaimCount");              // 2
decimal sum = p.Get<decimal>("@TotalClaimed");    // 310000.00 (250000 + 60000)
```

String parameters from anonymous objects are sent as `NVARCHAR(4000)` by default. For `VARCHAR` columns use `new DbString { Value = "Pending", IsAnsi = true, Length = 10 }` to avoid implicit conversions.

### Multi-mapping (one row -> several objects)

```csharp
public sealed class Hospital { public int HospitalId { get; init; } public string Name { get; init; } = ""; public string City { get; init; } = ""; }
public sealed class ClaimWithHospital
{
    public int ClaimId { get; init; }
    public decimal Amount { get; init; }
    public string Status { get; init; } = "";
    public Hospital? Hospital { get; set; }
}

const string sql = """
    SELECT c.ClaimId, c.Amount, c.Status,
           h.HospitalId, h.Name, h.City
    FROM   dbo.Claims c
    JOIN   dbo.Hospitals h ON h.HospitalId = c.HospitalId
    ORDER BY c.ClaimId;
    """;

var claims = await conn.QueryAsync<ClaimWithHospital, Hospital, ClaimWithHospital>(
    sql,
    (claim, hospital) => { claim.Hospital = hospital; return claim; },
    splitOn: "HospitalId");                       // columns from HospitalId onward go to Hospital
// 1001 City Care | 1002 Lifeline | 1003 Lifeline | 1004 City Care | 1005 Apollo Plus | 1006 Apollo Plus | 1007 City Care
```

### Transactions and multiple result sets

```csharp
await conn.OpenAsync();
await using var tx = await conn.BeginTransactionAsync();
await conn.ExecuteAsync("UPDATE dbo.Claims SET Status = 'Settled' WHERE ClaimId = @Id;", new { Id = 1003 }, tx);
await conn.ExecuteAsync("INSERT INTO dbo.ClaimPayments (ClaimId, PaidAmount) VALUES (@Id, 30000);", new { Id = 1003 }, tx);
await tx.CommitAsync();

using var multi = await conn.QueryMultipleAsync("""
    SELECT COUNT(*) FROM dbo.Claims;
    SELECT Name FROM dbo.Hospitals ORDER BY Name;
    """);
int claimCount = await multi.ReadSingleAsync<int>();          // 7
var hospitals  = (await multi.ReadAsync<string>()).AsList();  // Apollo Plus, City Care, Lifeline, Sunrise
```

## 10. EF Core Basics

Entity Framework Core is a full ORM: you work with C# classes and LINQ; EF Core generates SQL, tracks changes, and saves them.

### Entities and DbContext

```csharp
using Microsoft.EntityFrameworkCore;

public class Patient
{
    public int PatientId { get; set; }
    public string Name { get; set; } = "";
    public string City { get; set; } = "";
    public List<Policy> Policies { get; } = [];
}

public class Policy
{
    public int PolicyId { get; set; }
    public int PatientId { get; set; }
    public string PolicyNo { get; set; } = "";
    public decimal SumInsured { get; set; }
    public DateOnly StartDate { get; set; }       // DateOnly <-> DATE supported from EF Core 8
    public DateOnly EndDate { get; set; }
    public Patient Patient { get; set; } = null!;
    public List<Claim> Claims { get; } = [];
}

public class Hospital
{
    public int HospitalId { get; set; }
    public string Name { get; set; } = "";
    public string City { get; set; } = "";
    public List<Claim> Claims { get; } = [];
}

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public int HospitalId { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public decimal? ApprovedAmount { get; set; }   // NULL for pending claims
    public string Status { get; set; } = "";
    public Policy Policy { get; set; } = null!;
    public Hospital Hospital { get; set; } = null!;
}

public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Patient>  Patients  => Set<Patient>();
    public DbSet<Policy>   Policies  => Set<Policy>();
    public DbSet<Hospital> Hospitals => Set<Hospital>();
    public DbSet<Claim>    Claims    => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder mb)
    {
        mb.Entity<Patient>().Property(p => p.PatientId).ValueGeneratedNever();   // keys are not IDENTITY
        mb.Entity<Patient>().Property(p => p.Name).HasMaxLength(50).IsUnicode(false);

        mb.Entity<Policy>(e =>
        {
            e.Property(p => p.PolicyId).ValueGeneratedNever();
            e.Property(p => p.SumInsured).HasPrecision(12, 2);
            e.HasIndex(p => p.PolicyNo).IsUnique();
        });

        mb.Entity<Claim>(e =>
        {
            e.Property(c => c.ClaimId).ValueGeneratedNever();
            e.Property(c => c.Amount).HasPrecision(12, 2);
            e.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
            e.Property(c => c.Status).HasMaxLength(10).IsUnicode(false);         // VARCHAR(10)
        });
    }
}
```

Conventions do most of the mapping: `ClaimId` is the key, `PolicyId` + `Policy` form the foreign key, `DbSet` names become table names.

**Registering it (ASP.NET Core)**

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"),
                   sql => sql.EnableRetryOnFailure()));      // retries transient errors (incl. deadlock 1205)
```

A `DbContext` is a short-lived **unit of work**: scoped per web request, not thread-safe, not a singleton. Use `AddDbContextPool` for high-throughput apps.

### LINQ to SQL translation

```csharp
// Pending claims with hospital name
var pending = await db.Claims
    .AsNoTracking()
    .Where(c => c.Status == "Pending")
    .OrderBy(c => c.ClaimDate)
    .Select(c => new { c.ClaimId, c.Amount, Hospital = c.Hospital.Name })
    .ToListAsync();
// { ClaimId = 1002, Amount = 120000.00, Hospital = Lifeline }
// { ClaimId = 1007, Amount = 15000.00,  Hospital = City Care }
```

Generated SQL (roughly; see it with `.ToQueryString()` or logging):

```sql
SELECT [c].[ClaimId], [c].[Amount], [h].[Name] AS [Hospital]
FROM   [Claims] AS [c]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE  [c].[Status] = 'Pending'
ORDER BY [c].[ClaimDate];
```

```csharp
// Patients with no policy -> NOT EXISTS
var noPolicy = await db.Patients.Where(p => !p.Policies.Any()).Select(p => p.Name).ToListAsync();
// ["Imran Khan"]

// Total claimed per patient -> correlated subquery / GROUP BY
var totals = await db.Policies
    .Select(p => new { p.Patient.Name, Total = p.Claims.Sum(c => c.Amount) })
    .OrderByDescending(x => x.Total)
    .ToListAsync();
// Arjun Mehta 310000 | Ravi Kumar 165000 | Sunita Shah 115000 | Kavya Nair 15000
```

**Translation rules to remember**

- `IQueryable` builds an expression tree; SQL runs only when you enumerate (`ToListAsync`, `FirstAsync`, `CountAsync`, `foreach`).
- Methods EF can't translate throw an exception (EF Core 3+ no longer silently evaluates on the client), except in the final `Select`.
- Calling `.AsEnumerable()` or `.ToList()` too early pulls the whole table into memory and filters in C#.

### Tracking vs AsNoTracking

```csharp
var claim = await db.Claims.FirstAsync(c => c.ClaimId == 1003);   // tracked
claim.Status = "Settled";
await db.SaveChangesAsync();
// UPDATE [Claims] SET [Status] = @p0 WHERE [ClaimId] = @p1;   (only the changed column, in a transaction)

var report = await db.Claims.AsNoTracking().ToListAsync();        // read-only: faster, less memory
```

| | Tracking (default) | `AsNoTracking()` |
| --- | --- | --- |
| Change tracker keeps a snapshot | Yes | No |
| `SaveChanges` updates the entity | Yes | No |
| Speed / memory | Slower, more memory | Faster, lighter |
| Use for | Load-modify-save | Read-only queries, APIs returning DTOs |

**Bulk updates without loading** (EF Core 7+):

```csharp
int n = await db.Claims
    .Where(c => c.Status == "Approved")
    .ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, "Settled"));   // 1 (claim 1003)

await db.Claims.Where(c => c.ClaimDate < new DateOnly(2024, 1, 1)).ExecuteDeleteAsync();   // 0 rows
```

### Raw SQL: FromSql and SqlQuery

```csharp
decimal min = 50000m;
var big = await db.Claims
    .FromSql($"SELECT * FROM dbo.Claims WHERE Amount > {min}")   // interpolation becomes a parameter
    .OrderBy(c => c.ClaimId)
    .ToListAsync();
// 1002 (120000), 1004 (85000), 1005 (250000), 1006 (60000)

// EF Core 8+: scalar / unmapped types
var ids = await db.Database.SqlQuery<int>($"SELECT ClaimId AS Value FROM dbo.Claims WHERE Status = 'Settled'").ToListAsync();
// 1001, 1005, 1006

await db.Database.ExecuteSqlAsync($"EXEC dbo.usp_SettleClaimSafe @ClaimId = {1003}");
```

`FromSql`/`ExecuteSql` (EF Core 7+) take a `FormattableString` and **parameterise** the holes. `FromSqlRaw` takes a plain string: concatenating user input there brings SQL injection back.

### Migrations

```text
dotnet tool install --global dotnet-ef

dotnet ef migrations add InitialCreate          # create a migration from model changes
dotnet ef database update                       # apply pending migrations to the database
dotnet ef migrations remove                     # undo the last (unapplied) migration
dotnet ef migrations script --idempotent -o deploy.sql   # SQL script for DBAs / pipelines
dotnet ef migrations bundle                     # self-contained executable to apply migrations

# Database-first: generate entities from the existing TechNotesDb
dotnet ef dbcontext scaffold "Server=localhost;Database=TechNotesDb;Integrated Security=True;TrustServerCertificate=True" Microsoft.EntityFrameworkCore.SqlServer -o Models
```

In production prefer **idempotent scripts or bundles** reviewed and run by the pipeline, rather than calling `Database.Migrate()` at app start-up.

### The N+1 problem and Include

```csharp
// N+1: 1 query for policies + 1 query per policy = 5 round trips
var policies = await db.Policies.ToListAsync();                    // 1 query, 4 policies
foreach (var p in policies)
{
    int count = await db.Claims.CountAsync(c => c.PolicyId == p.PolicyId);   // 4 more queries
    Console.WriteLine($"{p.PolicyNo}: {count}");
}
// POL-1001: 2  POL-1002: 2  POL-1003: 2  POL-1004: 1
```

With **lazy loading** enabled (proxies), simply touching `p.Claims` in the loop causes the same hidden N+1. Without lazy loading, `p.Claims` is just empty, a different bug.

```csharp
// Fix 1: eager loading with Include (one query with a LEFT JOIN)
var withClaims = await db.Policies
    .Include(p => p.Claims)
    .ThenInclude(c => c.Hospital)
    .AsNoTracking()
    .ToListAsync();

// Fix 2 (often best): project only what you need; EF writes one query
var counts = await db.Policies
    .Select(p => new { p.PolicyNo, ClaimCount = p.Claims.Count })
    .ToListAsync();
```

Including several collections in one query can cause a **cartesian explosion** (rows multiply). Use `.AsSplitQuery()` to run one query per collection instead.

## 11. Table-Valued Parameters from C#

A TVP sends a whole set of rows as one parameter: better than building `IN (...)` strings or calling a procedure in a loop.

```sql
CREATE TYPE dbo.IdList AS TABLE (Id INT NOT NULL PRIMARY KEY);
GO
CREATE OR ALTER PROCEDURE dbo.usp_GetClaimsByIds
    @Ids dbo.IdList READONLY                      -- TVPs must be READONLY
AS
    SELECT c.ClaimId, c.Amount, c.Status
    FROM   dbo.Claims c
    JOIN   @Ids i ON i.Id = c.ClaimId
    ORDER BY c.ClaimId;
```

```csharp
var table = new DataTable();
table.Columns.Add("Id", typeof(int));
foreach (var id in new[] { 1001, 1003, 1005 }) table.Rows.Add(id);

await using var cmd = new SqlCommand("dbo.usp_GetClaimsByIds", conn) { CommandType = CommandType.StoredProcedure };
cmd.Parameters.Add(new SqlParameter("@Ids", SqlDbType.Structured)
{
    TypeName = "dbo.IdList",
    Value    = table
});

await using var r = await cmd.ExecuteReaderAsync();
while (await r.ReadAsync())
    Console.WriteLine($"{r.GetInt32(0)} {r.GetDecimal(1)} {r.GetString(2)}");
// 1001 45000.00 Settled
// 1003 30000.00 Approved
// 1005 250000.00 Settled

// Dapper equivalent
var rows = await conn.QueryAsync("dbo.usp_GetClaimsByIds",
    new { Ids = table.AsTableValuedParameter("dbo.IdList") },
    commandType: CommandType.StoredProcedure);
```

**Points**

- The `DataTable` columns must match the type's columns **by position** and type.
- For large or streaming sets, pass `IEnumerable<SqlDataRecord>` instead of a `DataTable` to avoid building it in memory.
- For bulk **loading** thousands of rows into a table, `SqlBulkCopy` is faster still.

## 12. Choosing ADO.NET vs Dapper vs EF Core

| | ADO.NET | Dapper | EF Core |
| --- | --- | --- | --- |
| You write SQL | Yes | Yes | Usually no (LINQ); raw SQL possible |
| Mapping to objects | Manual (`reader.GetX`) | Automatic by column name | Automatic, with relationships |
| Change tracking / `SaveChanges` | No | No | Yes |
| Migrations / schema management | No | No | Yes |
| Performance | Fastest, most control | Near ADO.NET | Good; overhead for tracking/translation (much improved in EF Core 8-10) |
| Boilerplate | Most | Little | Least for CRUD |
| Learning curve | Low concepts, lots of code | Low | Higher (tracking, loading, translation) |
| Risk | Forgetting `using`, parameters | Hand-written SQL bugs | N+1, accidental client evaluation, over-fetching |
| Best for | Bulk copy, TVPs, special cases, libraries | Read-heavy APIs, reports, complex hand-tuned SQL, stored-procedure-centric databases | CRUD-heavy domain apps, rapid development, code-first schema |

**Common combination:** EF Core for writes and simple CRUD, Dapper (on the same connection: `db.Database.GetDbConnection()`) for complex reporting queries, and ADO.NET only for `SqlBulkCopy` and edge cases.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Use `Microsoft.Data.SqlClient`; `Encrypt=True` is the default, so dev servers often need `TrustServerCertificate=True`.
- Wrap connections, commands, readers and transactions in `using` / `await using`.
- Open connections late and dispose early; pooling makes it cheap. Never share a connection across threads.
- Always use parameters with explicit types; never concatenate or interpolate user input.
- `ExecuteScalar` = one value, `ExecuteNonQuery` = rows affected, `ExecuteReader` = rows.
- Output parameters are readable only after execution (and after the reader closes).
- Every command inside a `SqlTransaction` needs its `Transaction` property set.
- Use async methods for I/O; don't block on `.Result`.
- Dapper: you write SQL, it maps results; `splitOn` for multi-mapping; `DbString` for VARCHAR.
- EF Core: short-lived `DbContext`, `AsNoTracking` for reads, `Include` or projections to avoid N+1, `FromSql` (not `FromSqlRaw` with concatenation).
- TVPs pass sets of rows as one parameter (`SqlDbType.Structured`, `TypeName`).

**Cheat sheet**

```csharp
// ADO.NET
await using var conn = new SqlConnection(cs);
await conn.OpenAsync(ct);
await using var cmd = new SqlCommand("SELECT ... WHERE Id = @Id", conn);
cmd.Parameters.Add("@Id", SqlDbType.Int).Value = id;
object? one = await cmd.ExecuteScalarAsync(ct);
int rows    = await cmd.ExecuteNonQueryAsync(ct);
await using var rd = await cmd.ExecuteReaderAsync(ct);
while (await rd.ReadAsync(ct)) { int x = rd.GetInt32(0); decimal? d = rd.IsDBNull(1) ? null : rd.GetDecimal(1); }

// Stored procedure + output
cmd.CommandType = CommandType.StoredProcedure;
var outP = cmd.Parameters.Add("@Total", SqlDbType.Decimal); outP.Direction = ParameterDirection.Output;

// Transaction
await using var tx = (SqlTransaction)await conn.BeginTransactionAsync(ct);
cmd.Transaction = tx;  await tx.CommitAsync(ct);  /* catch: */ await tx.RollbackAsync();

// Dapper
var list = await conn.QueryAsync<ClaimRow>(sql, new { Status = "Pending" });
var one2 = await conn.QuerySingleOrDefaultAsync<ClaimRow>(sql, new { Id = 1005 });
int n    = await conn.ExecuteAsync(sql, new { Id = 1007 }, transaction: tx);
var map  = await conn.QueryAsync<A, B, A>(sql, (a, b) => { a.B = b; return a; }, splitOn: "BId");

// EF Core
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(cs, s => s.EnableRetryOnFailure()));
var q = await db.Claims.AsNoTracking().Where(c => c.Status == "Pending").ToListAsync();
var p = await db.Policies.Include(x => x.Claims).ToListAsync();
var r = await db.Claims.FromSql($"SELECT * FROM dbo.Claims WHERE Amount > {min}").ToListAsync();
await db.Claims.Where(c => c.Status == "Approved").ExecuteUpdateAsync(s => s.SetProperty(c => c.Status, "Settled"));
// dotnet ef migrations add Name | dotnet ef database update | dotnet ef migrations script --idempotent

// TVP
new SqlParameter("@Ids", SqlDbType.Structured) { TypeName = "dbo.IdList", Value = dataTable };
```

**Checklist**

- [ ] Write a connection string for Windows and SQL authentication and explain Encrypt/TrustServerCertificate
- [ ] Read rows with SqlDataReader using `await using`, handling a NULL column
- [ ] Use ExecuteScalar, ExecuteNonQuery and ExecuteReader correctly
- [ ] Demonstrate SQL injection and fix it with typed parameters
- [ ] Call a stored procedure and read output and return values
- [ ] Run two commands in one SqlTransaction with rollback on error
- [ ] Explain connection pooling and diagnose pool exhaustion
- [ ] Query and multi-map with Dapper
- [ ] Build a DbContext, query with AsNoTracking, fix an N+1 with Include or projection
- [ ] Pass a table-valued parameter from C#

**Interview questions (short answers)**

1. **Microsoft.Data.SqlClient vs System.Data.SqlClient?** Microsoft.Data.SqlClient is the actively developed provider (new features, Entra auth, .NET Core+); System.Data.SqlClient is deprecated.
2. **Why do you need `using` with SqlConnection?** To return the connection to the pool (and release resources) even when an exception occurs.
3. **ExecuteScalar vs ExecuteNonQuery vs ExecuteReader?** First column of first row; rows affected; a forward-only stream of rows.
4. **How do you prevent SQL injection in C#?** Use parameters (`SqlParameter`, Dapper anonymous objects, EF Core LINQ/`FromSql`), never string concatenation or interpolation.
5. **Why prefer `Parameters.Add` over `AddWithValue`?** AddWithValue infers types (strings become NVARCHAR), causing implicit conversions, index scans and plan-cache bloat.
6. **How do you read an output parameter?** Set `Direction = Output`, execute, then read `.Value` after execution (after closing any reader).
7. **What is connection pooling?** Reusing open physical connections per connection string; Open takes one from the pool and Dispose returns it.
8. **What causes "timeout expired prior to obtaining a connection from the pool"?** Leaked (undisposed) connections or long-held connections exhausting the pool (100 by default).
9. **What is Dapper?** A lightweight micro-ORM that maps query results to objects via extension methods on IDbConnection; you still write SQL.
10. **What is multi-mapping in Dapper?** Mapping one joined row into multiple objects using a map function and `splitOn`.
11. **What does AsNoTracking do?** Tells EF Core not to track returned entities: faster read-only queries, but changes won't be saved.
12. **What is the N+1 problem?** One query for a list plus one query per item for related data; fix with Include, projection or a single join query.
13. **FromSql vs FromSqlRaw?** FromSql takes an interpolated string and parameterises it; FromSqlRaw takes plain SQL and is injectable if you concatenate input.
14. **What is a table-valued parameter?** A user-defined table type passed as a READONLY parameter, sent from .NET as `SqlDbType.Structured` with a DataTable or SqlDataRecords.
15. **When would you choose Dapper over EF Core?** For read-heavy or complex hand-tuned SQL, reporting, or stored-procedure-centric databases where you want control and minimal overhead.
