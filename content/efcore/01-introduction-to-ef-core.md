# Introduction to EF Core

What an ORM is and which problem it solves, how EF Core turns LINQ into SQL and tracks your objects, how it compares with EF6, Dapper and raw ADO.NET, which databases and versions it supports, and the `TechNotesDb` model that every page in this section uses.

## 1. What an ORM Is

An **ORM (object-relational mapper)** sits between object-oriented code and a relational database. You work with C# objects (`Claim`, `Policy`, `Hospital`); the ORM writes the SQL, runs it, and turns rows back into objects.

Without an ORM, every data access looks like this:

```csharp
// Raw ADO.NET: you write SQL, open connections and map columns by hand
await using var conn = new SqlConnection(cs);
await conn.OpenAsync();
await using var cmd = new SqlCommand(
    "SELECT ClaimId, Amount, Status FROM Claims WHERE Status = @status", conn);
cmd.Parameters.AddWithValue("@status", "Pending");

var claims = new List<Claim>();
await using var reader = await cmd.ExecuteReaderAsync();
while (await reader.ReadAsync())
{
    claims.Add(new Claim
    {
        ClaimId = reader.GetInt32(0),
        Amount  = reader.GetDecimal(1),
        Status  = Enum.Parse<ClaimStatus>(reader.GetString(2))
    });
}
```

With EF Core the same query is one line, still parameterised and still a single SQL statement:

```csharp
var claims = await db.Claims.Where(c => c.Status == ClaimStatus.Pending).ToListAsync();
// 2 claims: 1002, 1007
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate],
       [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[Status] = 'Pending'
```

(EF Core inlines the enum constant because it is a literal in the expression; a C# variable would become a parameter such as `@status`.)

### The object-relational impedance mismatch

Objects and tables model data differently. The "impedance mismatch" is the list of gaps an ORM has to bridge:

| Concern | Objects (C#) | Tables (SQL) | How EF Core bridges it |
| --- | --- | --- | --- |
| Identity | Reference equality (`a == b`) | Primary key value | Identity map in the change tracker: one instance per key per context |
| Relationships | References and collections (`claim.Policy`, `policy.Claims`) | Foreign key columns, joins | Navigations + FK properties; `Include` / projections become `JOIN`s |
| Many-to-many | Two collections | A join table | Skip navigations with an implicit or explicit join entity |
| Inheritance | `class CashPayment : Payment` | No inheritance | TPH, TPT or TPC mapping strategies |
| Granularity | Small value objects (`Address`, `Money`) | Flat columns | Owned types and complex types (8+) |
| Navigation | Walk the graph in memory | Set-based queries | LINQ translated to set-based SQL |
| Types | `enum`, `DateOnly`, `bool`, `Guid` | `varchar`, `date`, `bit`, `uniqueidentifier` | Type mappings and value converters |
| Nullability | `string?`, `decimal?` | `NULL` / `NOT NULL` | Nullable reference types drive column nullability |

An ORM removes the boilerplate but not the database. You still need to understand indexes, joins and what SQL is being generated (see the SQL section's "Indexes" page).

## 2. How EF Core Works

EF Core has four moving parts:

1. **Model building.** On first use, EF builds a model (entity types, properties, keys, relationships, table/column mappings) from your `DbContext`, conventions, data annotations and Fluent API. The model is built once per context type and cached.
2. **Query pipeline.** A LINQ query on a `DbSet` is not executed straight away. It is an `IQueryable` holding an **expression tree**. When you enumerate it (`ToListAsync`, `FirstAsync`, `foreach`), EF Core translates the expression tree to SQL, caches the compiled query, executes it through the provider, and **materialises** rows into objects.
3. **Change tracker.** Entities returned by tracking queries are recorded with a snapshot of their original values. `SaveChanges` compares current values to the snapshot (`DetectChanges`) and generates `INSERT`, `UPDATE` and `DELETE` statements in one transaction.
4. **Database provider.** A NuGet package that knows a specific database's SQL dialect, type mappings and migrations SQL. The SQL Server provider uses `Microsoft.Data.SqlClient` (ADO.NET) underneath.

```mermaid
flowchart LR
    L["LINQ query<br/>db.Claims.Where(...)"] --> E["Expression tree<br/>(IQueryable)"]
    E --> Q["Query pipeline<br/>translate + cache"]
    Q --> S["SQL text +<br/>parameters"]
    S --> P["Provider<br/>(SqlServer)"]
    P --> A["ADO.NET<br/>Microsoft.Data.SqlClient"]
    A --> DB[("TechNotesDb")]
    DB --> R["DbDataReader rows"]
    R --> M["Materializer<br/>rows to objects"]
    M --> T["Change tracker<br/>snapshot (tracking queries)"]
    T --> C["Your code<br/>List of Claim"]
    C -- "modify, Add, Remove" --> T
    T -- "SaveChanges:<br/>INSERT / UPDATE / DELETE" --> P
```

**Deferred execution in practice**

```csharp
IQueryable<Claim> query = db.Claims.Where(c => c.Amount > 50000);   // nothing sent yet
query = query.OrderByDescending(c => c.Amount);                    // still nothing

string sql = query.ToQueryString();                                // inspect the SQL, no execution
List<Claim> big = await query.ToListAsync();                       // ONE query runs now
// 1005 (250000), 1002 (120000), 1004 (85000), 1006 (60000)
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], [c].[Amount], [c].[ApprovedAmount], [c].[ClaimDate],
       [c].[HospitalId], [c].[PolicyId], [c].[Status]
FROM [Claims] AS [c]
WHERE [c].[Amount] > 50000.0
ORDER BY [c].[Amount] DESC
```

**What runs where.** Everything EF can translate runs in the database. Only the final `Select` projection may contain client code (for example calling a C# method on the result). If EF cannot translate a `Where` or `OrderBy`, it throws `InvalidOperationException` ("could not be translated") instead of silently loading the whole table; that behaviour has been the default since EF Core 3.0.

**Tracking in practice**

```csharp
var claim = await db.Claims.FirstAsync(c => c.ClaimId == 1007);   // tracked, state Unchanged
claim.Status = ClaimStatus.Approved;                               // tracker will detect this
claim.ApprovedAmount = 15000;
await db.SaveChangesAsync();                                       // UPDATE only the 2 changed columns
```

```sql
-- Generated SQL (SQL Server, simplified)
UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1
OUTPUT 1
WHERE [ClaimId] = @p2;
```

The Change Tracking in Depth page covers entity states in detail.

## 3. EF Core vs EF6 vs Dapper vs Raw ADO.NET

| | EF Core 10 | EF6 (Entity Framework 6.x) | Dapper | Raw ADO.NET |
| --- | --- | --- | --- | --- |
| Type | Full ORM | Full ORM (legacy) | Micro-ORM (mapper) | Low-level API |
| Platforms | .NET (cross-platform) | .NET Framework; runs on .NET Core 3.1+ but no new features | Any .NET | Any .NET |
| You write SQL? | No (LINQ); raw SQL when needed | No (LINQ) | Yes | Yes |
| Change tracking | Yes | Yes | No | No |
| Migrations | Yes (code-first and bundles) | Yes | No (use DbUp, Flyway, SQL projects) | No |
| Relationships | Navigations, `Include`, projections | Navigations, `Include`, lazy loading by default | Multi-mapping by hand | By hand |
| EDMX designer | No (code-based model only) | Yes | No | No |
| Performance | Close to Dapper for no-tracking queries; batching on save | Slower | Very fast, minimal overhead | Fastest, most code |
| Providers | Many (SQL Server, PostgreSQL, SQLite, Cosmos...) | Few | Any ADO.NET provider | Any ADO.NET provider |
| Status | Actively developed | Maintenance only | Active (community) | Part of .NET |
| Best for | Most business apps, CRUD, domain models | Existing .NET Framework apps | Hot read paths, reporting, complex hand-tuned SQL | Bulk copy, special drivers, maximum control |

**Common real-world mix:** EF Core for writes and most reads; Dapper or `SqlQuery<T>` (8+) for a few heavy reporting queries; `SqlBulkCopy` for very large imports. The EF Core vs Dapper Side by Side page goes deeper.

## 4. Supported Databases and Providers

| Database | Provider package | Maintained by |
| --- | --- | --- |
| SQL Server, Azure SQL | `Microsoft.EntityFrameworkCore.SqlServer` | Microsoft |
| SQLite | `Microsoft.EntityFrameworkCore.Sqlite` | Microsoft |
| Azure Cosmos DB (NoSQL) | `Microsoft.EntityFrameworkCore.Cosmos` | Microsoft |
| In-memory (testing only, not relational) | `Microsoft.EntityFrameworkCore.InMemory` | Microsoft (not recommended for new tests) |
| PostgreSQL | `Npgsql.EntityFrameworkCore.PostgreSQL` | Npgsql project |
| MySQL / MariaDB | `Pomelo.EntityFrameworkCore.MySql` or `MySql.EntityFrameworkCore` | Pomelo / Oracle |
| Oracle | `Oracle.EntityFrameworkCore` | Oracle |
| MongoDB | `MongoDB.EntityFrameworkCore` | MongoDB |

- The provider version must match your EF Core major version. Third-party providers often ship a few weeks after a new EF Core release.
- Provider choice changes SQL dialect, type mappings (`nvarchar` vs `text`), which LINQ functions translate, and features such as JSON columns or sequences.
- Prefer testing against the real provider (SQLite or SQL Server in a container) over the in-memory provider; see the Testing with EF Core page.

## 5. Versions and Support

EF Core ships every November with .NET. Even-numbered releases are **LTS** (3 years of support), odd-numbered are **STS**.

| Version | Released | Type | Runs on | Notes |
| --- | --- | --- | --- | --- |
| EF Core 6 | Nov 2021 | LTS | .NET 6 | Out of support |
| EF Core 7 | Nov 2022 | STS | .NET 6+ | `ExecuteUpdate`/`ExecuteDelete`, JSON columns, TPC; out of support |
| EF Core 8 | Nov 2023 | LTS | .NET 8 | Complex types, primitive collections, `SqlQuery<T>` for unmapped types, `HierarchyId`, `DateOnly`/`TimeOnly` on SQL Server; support ends Nov 2026 |
| EF Core 9 | Nov 2024 | STS | .NET 8+ | `UseSeeding`/`UseAsyncSeeding`, better LINQ translation, Cosmos overhaul; support ends Nov 2026 (STS support was extended to 24 months) |
| EF Core 10 | Nov 2025 | LTS | .NET 10 | `LeftJoin`/`RightJoin` operators, named query filters, `ExecuteUpdateAsync` with a regular lambda, SQL Server `json` type and vector search; supported to Nov 2028 |

- These notes target **EF Core 10 with .NET 10 / C# 14**. Where a feature is newer than EF Core 8, the page says "8+", "9+" or "10".
- EF Core 10 requires the .NET 10 runtime. A .NET 8 app that cannot move yet should stay on EF Core 8 or 9 and plan the upgrade, as both are at or past end of support.
- Upgrade one major version at a time and read each "Breaking changes" page in the Microsoft docs.

## 6. What This Section Covers and the Model It Uses

The pages build one small data layer step by step: setup and `DbContext` configuration, modelling (conventions, keys, relationships, owned and complex types, inheritance, value conversions), migrations and seeding, querying (LINQ translation, loading related data, projections, raw SQL), saving (change tracking, `SaveChanges`, bulk `ExecuteUpdate`/`ExecuteDelete`), transactions and concurrency, interceptors and logging, performance, testing, and EF Core vs Dapper.

Everything runs against the **`TechNotesDb`** database from the SQL section's "Sample Database" page, so results can be checked against known data (7 claims totalling 605,000; 9 employees totalling 682,000 in salary).

**Projects**

| Project | Type | Contents |
| --- | --- | --- |
| `ClaimsData` | Class library | `ClaimsDbContext`, entities in `ClaimsData.Entities`, configurations, migrations |
| `ClaimsData.Playground` | Console app | Demo code for each page, `appsettings.json`, user secrets |

**The entity model**

```mermaid
erDiagram
    Department ||--o{ Employee : "Employees / Department"
    Employee |o--o{ Employee : "Manager / Reports"
    Patient ||--o{ Policy : "Policies / Patient"
    Policy ||--o{ Claim : "Claims / Policy"
    Hospital ||--o{ Claim : "Claims / Hospital"
    Department {
        int DeptId PK
        string Name
        string City
    }
    Employee {
        int EmpId PK
        string Name
        int DeptId FK "nullable"
        int ManagerId FK "nullable"
        decimal Salary
        DateOnly HireDate
        string Email "nullable"
    }
    Patient {
        int PatientId PK
        string Name
        char Gender
        DateOnly DOB
        string City
    }
    Policy {
        int PolicyId PK
        int PatientId FK
        string PolicyNo
        decimal SumInsured
        DateOnly StartDate
        DateOnly EndDate
    }
    Hospital {
        int HospitalId PK
        string Name
        string City
    }
    Claim {
        int ClaimId PK
        int PolicyId FK
        int HospitalId FK
        DateOnly ClaimDate
        decimal Amount
        decimal ApprovedAmount "nullable"
        ClaimStatus Status "stored as varchar(10)"
    }
```

```csharp
namespace ClaimsData.Entities;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public Policy Policy { get; set; } = null!;       // required navigation
    public int HospitalId { get; set; }
    public Hospital Hospital { get; set; } = null!;
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public decimal? ApprovedAmount { get; set; }      // NULL while pending
    public ClaimStatus Status { get; set; }           // 'Pending', 'Approved'... in the database
}
// Department, Employee, Patient, Policy and Hospital follow the same pattern.
```

**Mapping decisions that match the SQL script**

- Keys are **not identity** columns (the seed script inserts explicit ids), so every key is configured with `ValueGeneratedNever()`.
- `Status` is stored as text with `HasConversion<string>().HasMaxLength(10)`.
- Money columns use `HasPrecision(10, 2)` (salary) and `HasPrecision(12, 2)` (sums and amounts).
- Foreign keys have no cascade delete, matching the script.

The full configuration is on the Conventions, Data Annotations & Fluent API page.

## 7. When Not to Use an ORM

EF Core is the right default for most line-of-business apps, but not for everything:

| Situation | Better choice |
| --- | --- |
| Bulk loads of millions of rows | `SqlBulkCopy`, BCP, SSIS, or a bulk extension library |
| Heavy reporting with window functions, CTEs, pivots | SQL views/stored procedures, then `SqlQuery<T>` or Dapper |
| Hot read path where every allocation matters | Dapper or compiled no-tracking queries; measure first |
| Schema owned by a DBA team with stored-procedure-only access | Dapper or ADO.NET calling the procedures (EF can map procedures, but adds little) |
| Many databases with very different schemas at run time | Dynamic SQL or a query builder |
| Simple scripts and one-off tools | `sqlcmd`, a SQL file, or Dapper |

**Warning signs that you are fighting the ORM:** loading whole tables to filter in memory, N+1 queries from lazy loading, giant `Include` chains, or regularly rewriting LINQ to coax out a particular SQL shape. At that point, drop to raw SQL for that query and keep EF for the rest.

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- An ORM maps classes to tables and LINQ to SQL; it removes boilerplate, not the need to understand SQL.
- The impedance mismatch covers identity, relationships, inheritance, granularity, types and nullability.
- EF Core = model + query pipeline + change tracker + provider.
- LINQ on a `DbSet` builds an expression tree; SQL runs only when the query is enumerated.
- Untranslatable filters throw instead of silently evaluating on the client (since 3.0).
- Tracking queries snapshot entities; `SaveChanges` sends only changed columns, in one transaction.
- EF6 is maintenance-only; EF Core is the current ORM. Dapper is a fast mapper with no tracking or migrations.
- EF Core 10 is LTS (Nov 2025 to Nov 2028) and needs .NET 10; EF Core 8 (LTS) and 9 (STS) support ends Nov 2026.
- This section uses `ClaimsData` + `ClaimsData.Playground` against `TechNotesDb`, with non-identity keys and `Status` stored as text.

**Cheat sheet**

```csharp
// Query: deferred until enumerated
var q = db.Claims.Where(c => c.Status == ClaimStatus.Pending).OrderBy(c => c.ClaimDate);
var sql  = q.ToQueryString();             // see SQL, no execution
var list = await q.ToListAsync();         // execute

// Read-only, faster
var dto = await db.Claims.AsNoTracking()
    .Select(c => new { c.ClaimId, Hospital = c.Hospital.Name }).ToListAsync();

// Write: track, change, save
var claim = await db.Claims.FindAsync(1007);
claim!.Status = ClaimStatus.Approved;
await db.SaveChangesAsync();              // UPDATE ... WHERE ClaimId = 1007

// Raw SQL when LINQ is the wrong tool (8+ for unmapped types)
var totals = await db.Database
    .SqlQuery<decimal>($"SELECT SUM(Amount) AS Value FROM Claims").SingleAsync();   // 605000.00
```

**Checklist**

- [ ] Explain the impedance mismatch with three concrete examples
- [ ] Draw the LINQ to expression tree to SQL to objects pipeline
- [ ] Explain deferred execution and when the SQL actually runs
- [ ] Compare EF Core, EF6, Dapper and ADO.NET in one sentence each
- [ ] Name the SQL Server provider package and two third-party providers
- [ ] State which EF Core versions are LTS and which one these notes target
- [ ] Sketch the `TechNotesDb` entity model and its relationships
- [ ] List three situations where you would not use EF Core

**Interview questions (short answers)**

1. **What is an ORM?** A library that maps classes to tables and object operations to SQL, so you work with objects instead of hand-written SQL and data readers.
2. **What is the object-relational impedance mismatch?** The differences between object graphs and relational tables: identity, references vs foreign keys, inheritance, many-to-many, granularity and types.
3. **What are the main components of EF Core?** The model, the query pipeline (LINQ translation and materialisation), the change tracker and the database provider.
4. **When does an EF Core query execute?** When it is enumerated: `ToList(Async)`, `First(Async)`, `Count(Async)`, `foreach`, `Single`, `Any` and similar.
5. **What is an expression tree, and why does EF need it?** A data structure describing code; `IQueryable` builds one so EF can translate the lambda to SQL instead of running it as C#.
6. **What happens if EF cannot translate part of a query?** For filters, ordering and joins it throws; only the final projection may run client-side.
7. **What does the change tracker do?** Keeps one instance per key, records original values, detects changes and generates the right INSERT/UPDATE/DELETE on `SaveChanges`.
8. **EF Core vs EF6?** EF Core is the cross-platform rewrite with active development, more providers and better performance; EF6 is maintenance-only and has EDMX.
9. **EF Core vs Dapper?** EF gives LINQ, tracking, relationships and migrations; Dapper maps hand-written SQL to objects with minimal overhead and no tracking.
10. **What is a database provider?** The package that implements SQL generation, type mapping and migrations for one database, e.g. `Microsoft.EntityFrameworkCore.SqlServer`.
11. **Which EF Core versions are LTS?** Even-numbered ones: 6, 8 and 10. EF Core 10 (Nov 2025) is supported until Nov 2028.
12. **Is EF Core slower than raw SQL?** Slightly, because of translation and materialisation; query caching, no-tracking and compiled queries make the gap small for most apps.
13. **Does EF Core protect against SQL injection?** Yes for LINQ (parameters) and interpolated raw SQL (`FromSql`, `SqlQuery`); not for string-concatenated `FromSqlRaw`.
14. **When would you avoid EF Core?** Massive bulk loads, complex reporting SQL, stored-procedure-only schemas, or ultra-hot paths where Dapper or ADO.NET is measurably better.
