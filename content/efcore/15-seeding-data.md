# Seeding Data

How to get the TechNotesDb rows into a database created by EF Core: `HasData` model seeding for reference data, `UseSeeding`/`UseAsyncSeeding` (EF Core 9+) for the full sample data, custom startup code, SQL scripts, seeding for tests, large volumes and per-environment data.

## 1. Approaches

| Approach | Where it lives | Runs when | Best for | Watch out |
| --- | --- | --- | --- | --- |
| `HasData` (model seed) | `OnModelCreating` | As part of a migration (`InsertData`) | Small, fixed reference data (departments, hospitals, statuses) | Explicit keys, no navigations, every change = a migration |
| `UseSeeding` / `UseAsyncSeeding` (EF Core 9+) | `DbContextOptions` | After `Migrate`, `EnsureCreated`, `dotnet ef database update` | Sample/test data, data needing logic | Must be idempotent; runs every time |
| Custom code at startup | `Program.cs` / a seeder class | When you call it | Older EF versions, complex logic, external sources | Same risks as migrating at startup |
| SQL scripts | `.sql` files run by pipeline or `migrationBuilder.Sql` | Deploy / migration | DBA-owned data, large loads, database-first teams | Not type-checked against the model |

The Sample Database page's SQL script is the "SQL scripts" approach; this page shows how to get the same rows in with EF Core.

## 2. `HasData` for Reference Data

Reference data that changes rarely and must exist in every environment, such as the five departments and four hospitals:

```csharp
// ClaimsData/Configurations/DepartmentConfiguration.cs
public class DepartmentConfiguration : IEntityTypeConfiguration<Department>
{
    public void Configure(EntityTypeBuilder<Department> b)
    {
        b.HasKey(d => d.DeptId);
        b.Property(d => d.DeptId).ValueGeneratedNever();
        b.Property(d => d.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(d => d.City).HasMaxLength(50).IsUnicode(false);
        b.HasIndex(d => d.Name).IsUnique();

        b.HasData(
            new Department { DeptId = 1, Name = "IT",      City = "Pune" },
            new Department { DeptId = 2, Name = "HR",      City = "Mumbai" },
            new Department { DeptId = 3, Name = "Finance", City = "Pune" },
            new Department { DeptId = 4, Name = "Claims",  City = "Mumbai" },
            new Department { DeptId = 5, Name = "Legal",   City = "Delhi" });
    }
}

// ClaimsData/Configurations/HospitalConfiguration.cs
b.HasData(
    new Hospital { HospitalId = 1, Name = "City Care",   City = "Pune" },
    new Hospital { HospitalId = 2, Name = "Lifeline",    City = "Mumbai" },
    new Hospital { HospitalId = 3, Name = "Apollo Plus", City = "Delhi" },
    new Hospital { HospitalId = 4, Name = "Sunrise",     City = "Pune" });
```

```bash
dotnet ef migrations add SeedReferenceData --project ClaimsData --startup-project ClaimsData.Playground
```

**What the migration contains**

```csharp
migrationBuilder.InsertData(
    table: "Departments",
    columns: new[] { "DeptId", "City", "Name" },
    values: new object[,]
    {
        { 1, "Pune", "IT" },
        { 2, "Mumbai", "HR" },
        { 3, "Pune", "Finance" },
        { 4, "Mumbai", "Claims" },
        { 5, "Delhi", "Legal" }
    });
```

```sql
-- Generated SQL (SQL Server, simplified)
INSERT INTO [Departments] ([DeptId], [City], [Name])
VALUES (1, 'Pune', 'IT'), (2, 'Mumbai', 'HR'), (3, 'Pune', 'Finance'), (4, 'Mumbai', 'Claims'), (5, 'Delhi', 'Legal');
```

If the key were an identity column, EF would wrap this in `SET IDENTITY_INSERT [Departments] ON/OFF`. TechNotesDb keys use `ValueGeneratedNever()`, so it does not.

**Changes generate migrations**

```csharp
// Legal moves to Pune: edit the HasData entry, then add a migration
new Department { DeptId = 5, Name = "Legal", City = "Pune" }
```

```csharp
// Generated in the next migration
migrationBuilder.UpdateData(table: "Departments", keyColumn: "DeptId", keyValue: 5,
    column: "City", value: "Pune");
// Removing an entry produces DeleteData; adding one produces InsertData
```

## 3. `HasData` Rules

| Rule | Why |
| --- | --- |
| Always set the **primary key** explicitly, even for identity columns | EF compares seed rows across migrations by key |
| **No navigation properties**; set FK values instead | Seed rows are plain values, not object graphs |
| Use **anonymous types** for shadow properties (e.g. shadow FKs) | The CLR type has no property to set |
| Every change produces a migration (`InsertData`/`UpdateData`/`DeleteData`) | Seed data is part of the model |
| EF only diffs against the **previous seed**, not the live data | If someone edits the row in the DB, EF will not notice |
| No computed/generated values (`DateTime.Now`, `Guid.NewGuid()`) | A new value every build = a new migration every time |
| Seed principal before dependent (EF orders inserts, but both must be seeded) | FK constraints |

**FKs instead of navigations: employees in departments**

```csharp
// WRONG: navigation in seed data -> exception when building the model
new Employee { EmpId = 2, Name = "Rohit", Department = new Department { ... } }

// RIGHT: FK values only
new Employee { EmpId = 2, Name = "Rohit", DeptId = 1, ManagerId = 1,
               Salary = 90000, HireDate = new DateOnly(2019, 4, 15), Email = "rohit@example.com" }
```

**Anonymous types for shadow FKs.** Suppose a demo `AuditLog` entity has a shadow FK `EmpId` (configured with `HasOne<Employee>().WithMany().HasForeignKey("EmpId")`, no CLR property):

```csharp
modelBuilder.Entity<AuditLog>().HasData(
    new { AuditLogId = 1, Action = "Approved claim 1003", EmpId = 6, At = new DateTime(2025, 7, 20, 10, 0, 0) });
// anonymous type: property names must match the property names in the model, including the shadow one
```

**When not to use `HasData`:** transactional data (claims), large tables, data that differs per environment, or anything that needs a lookup or calculation. Those go in `UseSeeding` or scripts.

## 4. `UseSeeding` / `UseAsyncSeeding` (EF Core 9+)

EF Core 9 added two option hooks that run **after** the schema is created or migrated:

- `Database.EnsureCreated()` / `EnsureCreatedAsync()`
- `Database.Migrate()` / `MigrateAsync()`
- `dotnet ef database update` (uses the **sync** `UseSeeding`)

They run every time, even when no migration was applied, so the code must be **idempotent**. Register both: the tools use the sync one, your async app code uses the async one.

**Load the rest of the TechNotesDb sample data** (departments and hospitals already come from `HasData`):

```csharp
// ClaimsData/Seeding/SampleData.cs
public static class SampleData
{
    public static Employee[] Employees =>
    [
        new() { EmpId = 1, Name = "Anita", DeptId = 1,    ManagerId = null, Salary = 150000, HireDate = new(2015, 6, 1),   Email = "anita@example.com" },
        new() { EmpId = 2, Name = "Rohit", DeptId = 1,    ManagerId = 1,    Salary =  90000, HireDate = new(2019, 4, 15),  Email = "rohit@example.com" },
        new() { EmpId = 3, Name = "Amit",  DeptId = 1,    ManagerId = 2,    Salary =  75000, HireDate = new(2021, 1, 10),  Email = "amit@example.com" },
        new() { EmpId = 4, Name = "Priya", DeptId = 2,    ManagerId = 1,    Salary =  60000, HireDate = new(2020, 7, 1),   Email = "priya@example.com" },
        new() { EmpId = 5, Name = "Neha",  DeptId = 3,    ManagerId = 1,    Salary =  82000, HireDate = new(2019, 11, 20), Email = "neha@example.com" },
        new() { EmpId = 6, Name = "Kabir", DeptId = 4,    ManagerId = 1,    Salary =  55000, HireDate = new(2022, 3, 5),   Email = "kabir@example.com" },
        new() { EmpId = 7, Name = "Meera", DeptId = 4,    ManagerId = 6,    Salary =  48000, HireDate = new(2023, 8, 14),  Email = "meera@example.com" },
        new() { EmpId = 8, Name = "Sahil", DeptId = null, ManagerId = 1,    Salary =  40000, HireDate = new(2024, 2, 1),   Email = null },
        new() { EmpId = 9, Name = "Pooja", DeptId = 3,    ManagerId = 5,    Salary =  82000, HireDate = new(2021, 9, 30),  Email = "pooja@example.com" },
    ];

    public static Patient[] Patients =>
    [
        new() { PatientId = 101, Name = "Ravi Kumar",  Gender = 'M', DOB = new(1985, 3, 12),  City = "Pune" },
        new() { PatientId = 102, Name = "Sunita Shah", Gender = 'F', DOB = new(1990, 7, 25),  City = "Mumbai" },
        new() { PatientId = 103, Name = "Arjun Mehta", Gender = 'M', DOB = new(1978, 11, 2),  City = "Delhi" },
        new() { PatientId = 104, Name = "Kavya Nair",  Gender = 'F', DOB = new(2001, 1, 18),  City = "Pune" },
        new() { PatientId = 105, Name = "Imran Khan",  Gender = 'M', DOB = new(1995, 5, 30),  City = "Mumbai" },
    ];

    public static Policy[] Policies =>
    [
        new() { PolicyId = 1, PatientId = 101, PolicyNo = "POL-1001", SumInsured =  500000, StartDate = new(2025, 4, 1),  EndDate = new(2026, 3, 31) },
        new() { PolicyId = 2, PatientId = 102, PolicyNo = "POL-1002", SumInsured =  300000, StartDate = new(2025, 6, 1),  EndDate = new(2026, 5, 31) },
        new() { PolicyId = 3, PatientId = 103, PolicyNo = "POL-1003", SumInsured = 1000000, StartDate = new(2024, 1, 1),  EndDate = new(2024, 12, 31) },
        new() { PolicyId = 4, PatientId = 104, PolicyNo = "POL-1004", SumInsured =  200000, StartDate = new(2025, 10, 1), EndDate = new(2026, 9, 30) },
    ];

    public static Claim[] Claims =>
    [
        new() { ClaimId = 1001, PolicyId = 1, HospitalId = 1, ClaimDate = new(2025, 5, 10),  Amount =  45000, ApprovedAmount =  40000, Status = ClaimStatus.Settled },
        new() { ClaimId = 1002, PolicyId = 1, HospitalId = 2, ClaimDate = new(2025, 9, 2),   Amount = 120000, ApprovedAmount =   null, Status = ClaimStatus.Pending },
        new() { ClaimId = 1003, PolicyId = 2, HospitalId = 2, ClaimDate = new(2025, 7, 15),  Amount =  30000, ApprovedAmount =  30000, Status = ClaimStatus.Approved },
        new() { ClaimId = 1004, PolicyId = 2, HospitalId = 1, ClaimDate = new(2025, 12, 1),  Amount =  85000, ApprovedAmount =      0, Status = ClaimStatus.Rejected },
        new() { ClaimId = 1005, PolicyId = 3, HospitalId = 3, ClaimDate = new(2024, 3, 20),  Amount = 250000, ApprovedAmount = 230000, Status = ClaimStatus.Settled },
        new() { ClaimId = 1006, PolicyId = 3, HospitalId = 3, ClaimDate = new(2024, 8, 11),  Amount =  60000, ApprovedAmount =  60000, Status = ClaimStatus.Settled },
        new() { ClaimId = 1007, PolicyId = 4, HospitalId = 1, ClaimDate = new(2025, 11, 5),  Amount =  15000, ApprovedAmount =   null, Status = ClaimStatus.Pending },
    ];
}
```

The properties are `=>` (new objects on every access) so a seeded instance is never shared between context instances.

```csharp
// ClaimsData/Seeding/ClaimsSeeder.cs
public static class ClaimsSeeder
{
    public static void Seed(DbContext context, bool _)
    {
        var db = (ClaimsDbContext)context;
        if (!db.Employees.Any()) db.Employees.AddRange(SampleData.Employees);
        if (!db.Patients.Any())
        {
            db.Patients.AddRange(SampleData.Patients);
            db.Policies.AddRange(SampleData.Policies);
            db.Claims.AddRange(SampleData.Claims);
        }
        db.SaveChanges();                          // no-op when nothing was added
    }

    public static async Task SeedAsync(DbContext context, bool _, CancellationToken ct)
    {
        var db = (ClaimsDbContext)context;
        if (!await db.Employees.AnyAsync(ct)) db.Employees.AddRange(SampleData.Employees);
        if (!await db.Patients.AnyAsync(ct))
        {
            db.Patients.AddRange(SampleData.Patients);
            db.Policies.AddRange(SampleData.Policies);
            db.Claims.AddRange(SampleData.Claims);
        }
        await db.SaveChangesAsync(ct);
    }
}
```

```csharp
// Registration (ClaimsData.Playground or an ASP.NET Core host)
services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(configuration.GetConnectionString("TechNotesDb"))
    .UseSeeding(ClaimsSeeder.Seed)
    .UseAsyncSeeding(ClaimsSeeder.SeedAsync));

// Playground
await db.Database.MigrateAsync();             // migrations + HasData, then UseAsyncSeeding
Console.WriteLine(await db.Employees.CountAsync());          // 9
Console.WriteLine(await db.Claims.SumAsync(c => c.Amount)); // 605000.00
```

**Notes**

- The second parameter (`storeManagementPerformed`) is `true` when EF actually created the database or applied migrations in that call; you can skip seeding when it is `false`, but an "any rows?" check is more robust.
- EF sorts inserts by FK dependencies, so employees with `ManagerId` pointing at other new employees, and policies before claims, insert in a valid order within one `SaveChanges`.
- EF Core 9+ takes a database lock while migrating, and the docs describe seeding as part of that operation; even so, keep the existence checks so a second instance or a rerun never inserts duplicates.
- This differs from the Web API section, where `ClaimId` is an identity column and the seeder needs `IDENTITY_INSERT`; here all keys use `ValueGeneratedNever()`, matching the SQL script.

## 5. Custom Seeding Code at Startup

Before EF Core 9, or when seeding needs services (an HTTP client, a CSV reader, a password hasher), write a seeder class and call it explicitly.

```csharp
public class ReferenceDataSeeder(ClaimsDbContext db, ILogger<ReferenceDataSeeder> log)
{
    public async Task RunAsync(CancellationToken ct = default)
    {
        var existing = await db.Hospitals.Select(h => h.HospitalId).ToListAsync(ct);   // 1, 2, 3, 4
        var fromFile = await LoadHospitalsFromCsvAsync(ct);                               // e.g. adds 5
        var missing = fromFile.Where(h => !existing.Contains(h.HospitalId)).ToList();
        db.Hospitals.AddRange(missing);
        await db.SaveChangesAsync(ct);
        log.LogInformation("Seeded {Count} hospitals", missing.Count);
    }
}
```

Run it as a separate command/job in production (for example `ClaimsData.Playground seed`), not on every web app start, for the same reasons as migrations.

## 6. Seeding in Tests

**Integration tests against SQL Server (or a Testcontainers instance)**

```csharp
public class ClaimsDbFixture : IAsyncLifetime
{
    public ClaimsDbContext CreateContext() => new(new DbContextOptionsBuilder<ClaimsDbContext>()
        .UseSqlServer("Server=localhost;Database=TechNotesDb_Tests;Trusted_Connection=True;TrustServerCertificate=True")
        .UseAsyncSeeding(ClaimsSeeder.SeedAsync)
        .UseSeeding(ClaimsSeeder.Seed)
        .Options);

    public async Task InitializeAsync()
    {
        await using var db = CreateContext();
        await db.Database.EnsureDeletedAsync();
        await db.Database.EnsureCreatedAsync();      // schema + HasData + UseAsyncSeeding
    }

    public Task DisposeAsync() => Task.CompletedTask;
}

public class ClaimQueryTests(ClaimsDbFixture fx) : IClassFixture<ClaimsDbFixture>
{
    [Fact]
    public async Task Pending_claims_are_1002_and_1007()
    {
        await using var db = fx.CreateContext();
        var ids = await db.Claims.Where(c => c.Status == ClaimStatus.Pending)
                                 .OrderBy(c => c.ClaimId).Select(c => c.ClaimId).ToListAsync();
        Assert.Equal([1002, 1007], ids);
    }
}
```

**Tips**

- Seed **once per test class/collection**, and make tests that modify data use a transaction that is rolled back, or reset with a tool like Respawn.
- Small per-test data is clearer than the full sample set: add exactly the rows the test needs in the Arrange step.
- `EnsureCreated` is fine for tests; it is never a substitute for migrations elsewhere.

## 7. Large Data Seeding

`AddRange` + `SaveChanges` sends batched `INSERT`/`MERGE` statements. Fine for hundreds or a few thousand rows, slow for hundreds of thousands. Bypass the change tracker:

**`SqlBulkCopy` (fastest from .NET)**

```csharp
using Microsoft.Data.SqlClient;

var table = new DataTable();
table.Columns.Add("ClaimId", typeof(int));
table.Columns.Add("PolicyId", typeof(int));
table.Columns.Add("HospitalId", typeof(int));
table.Columns.Add("ClaimDate", typeof(DateTime));
table.Columns.Add("Amount", typeof(decimal));
table.Columns.Add("ApprovedAmount", typeof(decimal));
table.Columns.Add("Status", typeof(string));
for (int i = 0; i < 100_000; i++)
    table.Rows.Add(200_000 + i, 1 + i % 4, 1 + i % 3, new DateTime(2025, 1, 1).AddDays(i % 365),
                   10_000m + i % 50_000, DBNull.Value, "Pending");

var conn = (SqlConnection)db.Database.GetDbConnection();
await conn.OpenAsync();
using var bulk = new SqlBulkCopy(conn) { DestinationTableName = "dbo.Claims", BatchSize = 10_000 };
foreach (DataColumn c in table.Columns) bulk.ColumnMappings.Add(c.ColumnName, c.ColumnName);
await bulk.WriteToServerAsync(table);
```

**Set-based SQL with `ExecuteSql`**

```csharp
// Generate rows inside SQL Server: no round trip per row
await db.Database.ExecuteSqlAsync($"""
    INSERT INTO dbo.Claims (ClaimId, PolicyId, HospitalId, ClaimDate, Amount, ApprovedAmount, Status)
    SELECT 300000 + n, 1 + n % 4, 1 + n % 3, DATEADD(day, n % 365, '2025-01-01'), 10000 + n % 50000, NULL, 'Pending'
    FROM (SELECT TOP (100000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) - 1 AS n
          FROM sys.all_objects a CROSS JOIN sys.all_objects b) AS nums;
    """);

// Or run a script file (no GO separators: split on them yourself)
var sql = await File.ReadAllTextAsync("Seeding/claims-bulk.sql");
await db.Database.ExecuteSqlRawAsync(sql);
```

| Method | 100k rows | Notes |
| --- | --- | --- |
| `AddRange` + `SaveChanges` | Slow (tracking + batched statements) | Fine below a few thousand rows |
| `SqlBulkCopy` | Fast | SQL Server only; bypasses EF conversions (map enums to strings yourself) |
| Set-based `INSERT ... SELECT` | Fast | Data generated or copied inside the DB |
| `BULK INSERT` / `bcp` from a file | Fast | File must be reachable by the server |
| Third-party bulk extensions | Fast | Extra dependency and licence check |

## 8. Seeding per Environment

| Data | Development | Test / CI | Staging | Production |
| --- | --- | --- | --- | --- |
| Reference data (departments, hospitals) | `HasData` | `HasData` | `HasData` | `HasData` |
| Sample data (employees, patients, claims) | `UseSeeding` | Per-test data | Anonymised copy or generated | Never |
| Bulk performance data | Optional | Perf test job | Perf test job | Never |

```csharp
var seedSampleData = builder.Environment.IsDevelopment();

builder.Services.AddDbContext<ClaimsDbContext>(o =>
{
    o.UseSqlServer(builder.Configuration.GetConnectionString("TechNotesDb"));
    if (seedSampleData)
    {
        o.UseSeeding(ClaimsSeeder.Seed);
        o.UseAsyncSeeding(ClaimsSeeder.SeedAsync);
    }
});
```

Keep the decision in configuration (`"Seeding:SampleData": true`) rather than hard-coding environment names if staging also needs sample data. Never seed real personal data (patients) into source control.

## 9. Pitfalls

| Pitfall | Effect | Fix |
| --- | --- | --- |
| `HasData` with `DateTime.Now` or `Guid.NewGuid()` | New migration on every `migrations add` | Use fixed literal values |
| Navigation properties in `HasData` | Model build error | Set FK values |
| Missing key in `HasData` | Model build error | Always set the key |
| Transactional data in `HasData` | Huge migrations, data tied to schema history | `UseSeeding` or scripts |
| Non-idempotent `UseSeeding` | Duplicate key errors on second run | Check `Any()` / existing keys first |
| Only `UseAsyncSeeding` registered | `dotnet ef database update` does not seed | Register `UseSeeding` too |
| Seeding on every web app startup in production | Slow startup, races, needs write rights | Separate job or migration step |
| Editing seeded rows in the DB by hand | `HasData` diffs drift from reality | Change seed data through the model |
| `SqlBulkCopy` with enums | Ints written into `varchar` Status | Convert to strings yourself |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `HasData` is model data: it becomes `InsertData`/`UpdateData`/`DeleteData` in migrations.
- `HasData` needs explicit keys, FK values instead of navigations, and anonymous types for shadow properties.
- Use `HasData` only for small, stable reference data such as TechNotesDb departments and hospitals.
- `UseSeeding`/`UseAsyncSeeding` (EF Core 9+) run after `Migrate`, `EnsureCreated` and `dotnet ef database update`, every time; make them idempotent and register both.
- Custom seeders are for logic or external sources; run them as a job, not on every startup.
- Tests: seed once per fixture with `EnsureDeleted`/`EnsureCreated`, keep tests isolated.
- Large loads: `SqlBulkCopy` or set-based SQL via `ExecuteSql`, not `AddRange`.
- Seed sample data only where it belongs; production gets reference data only.

**Cheat sheet**

```csharp
// Reference data
b.HasData(new Department { DeptId = 1, Name = "IT", City = "Pune" });
b.HasData(new { AuditLogId = 1, Action = "...", EmpId = 6, At = new DateTime(2025, 7, 20) });  // shadow FK

// EF Core 9+ seeding hooks
o.UseSeeding((ctx, _) => { /* if (!ctx.Set<Employee>().Any()) ...; ctx.SaveChanges(); */ })
 .UseAsyncSeeding(async (ctx, _, ct) => { /* same, async */ });

await db.Database.MigrateAsync();      // or EnsureCreatedAsync() in tests

// Bulk
await db.Database.ExecuteSqlAsync($"INSERT INTO dbo.Claims (...) SELECT ...");
using var bulk = new SqlBulkCopy(conn) { DestinationTableName = "dbo.Claims" };
```

```bash
dotnet ef migrations add SeedReferenceData    # after changing HasData
dotnet ef database update                     # applies migrations, then runs UseSeeding
```

**Checklist**

- [ ] Seed departments and hospitals with `HasData` and read the `InsertData` migration
- [ ] Change one seeded value and see the `UpdateData` operation
- [ ] Seed a shadow FK with an anonymous type
- [ ] Load employees, patients, policies and claims with `UseSeeding` and `UseAsyncSeeding`
- [ ] Run `MigrateAsync` twice and confirm counts stay 9 employees and 7 claims
- [ ] Write a test fixture that creates and seeds a test database
- [ ] Insert 100,000 rows with `SqlBulkCopy` and with set-based SQL, and compare timings
- [ ] Restrict sample data seeding to Development

**Interview questions (short answers)**

1. **What are the ways to seed data in EF Core?** `HasData` model seeding, `UseSeeding`/`UseAsyncSeeding` (EF Core 9+), custom code, and SQL scripts.
2. **How does `HasData` work?** Seed rows are part of the model; migrations generate `InsertData`, `UpdateData` and `DeleteData` from changes.
3. **What are the rules for `HasData`?** Explicit keys, FK values instead of navigations, anonymous types for shadow properties, no non-deterministic values.
4. **When should you not use `HasData`?** For transactional, large, environment-specific, or computed data.
5. **What are `UseSeeding` and `UseAsyncSeeding`?** EF Core 9+ hooks that run after `EnsureCreated`, `Migrate` and `dotnet ef database update` to insert data with normal EF code.
6. **Why must seeding hooks be idempotent?** They run every time those methods run, even if nothing changed.
7. **Why register both sync and async hooks?** The `dotnet ef` tools call the sync one; app code calling `MigrateAsync` uses the async one.
8. **Does `HasData` notice manual changes in the database?** No; it diffs against previous seed values in the model only.
9. **How do you seed a self-referencing table like Employees?** Set `ManagerId` values and add all rows in one `SaveChanges`; EF orders inserts by dependency.
10. **How do you seed large volumes fast?** `SqlBulkCopy`, set-based `INSERT ... SELECT` via `ExecuteSql`, or `BULK INSERT`.
11. **How do you seed data for integration tests?** A fixture that recreates the database (`EnsureDeleted`/`EnsureCreated`) and seeds once; reset between tests with transactions or Respawn.
12. **How do you avoid seeding sample data in production?** Register the seeding hooks only for configured environments; keep only reference data in `HasData`.
13. **Why avoid `DateTime.Now` in `HasData`?** The value changes each build, so every new migration contains an `UpdateData`.
