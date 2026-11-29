# Entity Framework Core with SQL Server

Replacing ClaimsApi's in-memory list with a real `TechNotesDb` database using Entity Framework Core 10: packages, `ClaimsDbContext`, Fluent API configuration, registration, code-first migrations vs database-first scaffolding, seeding, an EF Core version of `ClaimService`, and `DbContext` lifetime and pooling.

The SQL side (tables, seed data) is on the Sample Database page; ADO.NET and Dapper are compared on the SQL Server from C# page. EF Core 10 ships with .NET 10 and requires the .NET 10 SDK.

## 1. What EF Core Gives You

EF Core is Microsoft's ORM (object-relational mapper). You write LINQ against C# entities; EF Core translates it to SQL, runs it, and materialises the results back into objects.

| Feature | Meaning |
| --- | --- |
| `DbContext` | A session with the database: queries, change tracking, unit of work (`SaveChanges`) |
| `DbSet<T>` | A queryable table (`db.Claims.Where(...)`) |
| LINQ translation | C# expressions become parameterised SQL (safe from SQL injection) |
| Change tracking | Modify loaded entities, call `SaveChangesAsync`, EF generates `UPDATE`s |
| Migrations | Version-controlled schema changes generated from your model |
| Providers | SQL Server, PostgreSQL, SQLite, Cosmos DB, MySQL (third-party) and more |

```mermaid
flowchart LR
    C["ClaimsController"] --> S["ClaimService"] --> D["ClaimsDbContext"] --> P["SQL Server provider"] --> DB[("TechNotesDb")]
```

## 2. Installing Packages

```bash
cd ClaimsApi
dotnet add package Microsoft.EntityFrameworkCore.SqlServer      # provider (pulls in EF Core)
dotnet add package Microsoft.EntityFrameworkCore.Design         # design-time services for migrations/scaffold

# The CLI tool (once per machine, or as a local tool)
dotnet tool install --global dotnet-ef
dotnet tool update --global dotnet-ef
dotnet ef --version
```

```xml
<ItemGroup>
  <PackageReference Include="Microsoft.EntityFrameworkCore.SqlServer" Version="10.0.0" />
  <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.0">
    <PrivateAssets>all</PrivateAssets>
    <IncludeAssets>runtime; build; native; contentfiles; analyzers; buildtransitive</IncludeAssets>
  </PackageReference>
</ItemGroup>
```

Keep all EF Core package versions identical. `Design` is a development-only dependency (`PrivateAssets=all`).

## 3. The ClaimsDbContext

```csharp
// Data/ClaimsDbContext.cs
using ClaimsApi.Models;
using Microsoft.EntityFrameworkCore;

namespace ClaimsApi.Data;

public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<Policy> Policies => Set<Policy>();
    public DbSet<Hospital> Hospitals => Set<Hospital>();
    public DbSet<Claim> Claims => Set<Claim>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        // Picks up every IEntityTypeConfiguration<T> in this assembly
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        // Default for every decimal unless overridden
        configurationBuilder.Properties<decimal>().HavePrecision(12, 2);
    }
}
```

`DbSet<T> => Set<T>()` avoids nullable warnings; `public DbSet<Claim> Claims { get; set; }` also works.

**Conventions EF applies without configuration:** a property named `Id` or `<Type>Id` is the primary key (`ClaimId`); `int` keys are identity columns; `PolicyId` + `Policy` navigation is a foreign key; table names come from the `DbSet` property names (`Claims`); non-nullable reference types are `NOT NULL`.

## 4. Fluent API Configuration

Data annotations (`[Key]`, `[MaxLength]`) work, but the Fluent API is more powerful and keeps entities clean. One class per entity:

```csharp
// Data/Configurations/ClaimConfiguration.cs
using ClaimsApi.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClaimsApi.Data.Configurations;

public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.ToTable("Claims", t =>
        {
            t.HasCheckConstraint("CK_Claims_Status", "Status IN ('Pending','Approved','Rejected','Settled')");
        });

        b.HasKey(c => c.ClaimId);
        // ClaimId: identity column by convention (new claims get 1008, 1009...); see the note below

        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
        b.Property(c => c.ClaimDate).HasColumnType("date");        // DateOnly maps to date by default

        // Enum stored as text: 'Pending', 'Approved'... instead of 0, 1...
        b.Property(c => c.Status)
         .HasConversion<string>()
         .HasMaxLength(10)
         .IsUnicode(false);                                         // VARCHAR, not NVARCHAR

        // Relationships
        b.HasOne(c => c.Policy)
         .WithMany(p => p.Claims)
         .HasForeignKey(c => c.PolicyId)
         .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(c => c.Hospital)
         .WithMany()                                                // Hospital has no Claims collection
         .HasForeignKey(c => c.HospitalId)
         .OnDelete(DeleteBehavior.Restrict);

        b.HasIndex(c => c.Status);
        b.HasIndex(c => new { c.PolicyId, c.ClaimDate });
    }
}
```

```csharp
public class PolicyConfiguration : IEntityTypeConfiguration<Policy>
{
    public void Configure(EntityTypeBuilder<Policy> b)
    {
        b.ToTable("Policies", t => t.HasCheckConstraint("CK_Policies_Dates", "EndDate > StartDate"));
        b.HasKey(p => p.PolicyId);
        b.Property(p => p.PolicyId).ValueGeneratedNever();
        b.Property(p => p.PolicyNo).HasMaxLength(20).IsUnicode(false).IsRequired();
        b.HasIndex(p => p.PolicyNo).IsUnique();
        b.Property(p => p.SumInsured).HasPrecision(12, 2);

        b.HasOne(p => p.Patient)
         .WithMany(pt => pt.Policies)
         .HasForeignKey(p => p.PatientId);
    }
}

public class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> b)
    {
        b.HasKey(p => p.PatientId);
        b.Property(p => p.PatientId).ValueGeneratedNever();
        b.Property(p => p.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(p => p.City).HasMaxLength(50).IsUnicode(false);
        b.Property(p => p.Gender).HasColumnType("char(1)");
    }
}

public class HospitalConfiguration : IEntityTypeConfiguration<Hospital>
{
    public void Configure(EntityTypeBuilder<Hospital> b)
    {
        b.HasKey(h => h.HospitalId);
        b.Property(h => h.HospitalId).ValueGeneratedNever();
        b.Property(h => h.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(h => h.City).HasMaxLength(50).IsUnicode(false);
    }
}
```

**Note on keys:** the lookup tables (patients, policies, hospitals) use fixed, explicit ids, so they are configured with `ValueGeneratedNever()`. `ClaimId` is left as an identity column (EF's convention for `int` keys) so SQL Server generates new claim ids; seeding explicit ids such as 1001 into an identity column works through `HasData`/migrations (EF handles `IDENTITY_INSERT` there; with `SaveChanges` you must switch it on yourself, as in section 8), and you can reseed the identity to start after 1007. The SQL script on the Sample Database page creates `Claims.ClaimId` **without** `IDENTITY`; if you map EF Core to that existing table, configure `ValueGeneratedNever()` for `ClaimId` too and have the service assign the next id (for example from a SQL `SEQUENCE`). Pick one approach per table.

**Precision matters:** without `HasPrecision`, EF Core maps `decimal` to `decimal(18,2)` and logs a warning. Explicit precision avoids silent truncation.

| Fluent API | Purpose |
| --- | --- |
| `HasKey`, `HasAlternateKey` | Primary / unique alternate key |
| `Property(...).IsRequired().HasMaxLength(n).IsUnicode(false)` | Column nullability, length, `varchar` |
| `HasPrecision(p, s)`, `HasColumnType("date")` | Column types |
| `HasConversion<string>()` | Value converter (enum as text, strongly typed ids) |
| `HasOne/WithMany/HasForeignKey/OnDelete` | Relationships and cascade behaviour |
| `HasIndex(...).IsUnique()` | Indexes |
| `HasDefaultValueSql("GETUTCDATE()")` | Database default |
| `HasQueryFilter(...)` | Global filter (soft delete); see EF Core in Depth |
| `IsRowVersion()` | Concurrency token; see EF Core in Depth |

## 5. Registering the DbContext

```json
// appsettings.json
{
  "ConnectionStrings": {
    "ClaimsDb": "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True"
  }
}
```

```csharp
// Program.cs
using ClaimsApi.Data;
using Microsoft.EntityFrameworkCore;

builder.Services.AddDbContext<ClaimsDbContext>(options =>
{
    options.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb"), sql =>
    {
        sql.EnableRetryOnFailure(maxRetryCount: 3);       // transient fault handling (Azure SQL especially)
        sql.CommandTimeout(30);
    });

    if (builder.Environment.IsDevelopment())
    {
        options.EnableSensitiveDataLogging();             // parameter values in logs (dev only!)
        options.EnableDetailedErrors();
    }
});

builder.Services.AddScoped<IClaimService, ClaimService>();   // was AddSingleton for the in-memory version
```

`AddDbContext` registers `ClaimsDbContext` and its options as **scoped**. `IClaimService` must now be scoped too, otherwise it would be a captive dependency (see the Dependency Injection page).

## 6. Code-First Migrations

You change the C# model; EF Core generates migration classes that change the schema.

```bash
# Create a migration from the current model
dotnet ef migrations add InitialCreate --output-dir Data/Migrations

# Apply pending migrations to the database in the connection string
dotnet ef database update

# Add a column later
#   (add `public string? Remarks { get; set; }` to Claim)
dotnet ef migrations add AddClaimRemarks
dotnet ef database update

# List / remove the last unapplied migration / roll back to a migration
dotnet ef migrations list
dotnet ef migrations remove
dotnet ef database update InitialCreate

# Generate SQL scripts for DBAs / pipelines
dotnet ef migrations script --idempotent --output migrate.sql     # all migrations, safe to rerun
dotnet ef migrations script InitialCreate AddClaimRemarks          # from -> to

# Self-contained executable that applies migrations (CI/CD)
dotnet ef migrations bundle --self-contained -r win-x64
```

A migration has `Up` and `Down` methods:

```csharp
public partial class AddClaimRemarks : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.AddColumn<string>(name: "Remarks", table: "Claims", type: "nvarchar(max)", nullable: true);

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropColumn(name: "Remarks", table: "Claims");
}
```

EF Core records applied migrations in the `__EFMigrationsHistory` table. The `ClaimsDbContextModelSnapshot.cs` file holds the current model and is how the next migration is diffed. Commit migrations and the snapshot to source control. Always review generated migrations: renames can appear as drop + add (data loss).

**Applying migrations in production:** prefer idempotent SQL scripts or migration bundles run by the deployment pipeline. `db.Database.MigrateAsync()` at startup is convenient for development but risky with multiple instances starting at once.

## 7. Database-First: Scaffolding TechNotesDb

If the database already exists (as `TechNotesDb` does from the SQL section), reverse-engineer the model:

```bash
dotnet ef dbcontext scaffold "Name=ConnectionStrings:ClaimsDb" Microsoft.EntityFrameworkCore.SqlServer \
    --context ClaimsDbContext \
    --context-dir Data \
    --output-dir Models \
    --table Patients --table Policies --table Hospitals --table Claims \
    --no-onconfiguring \
    --force
```

- `Name=ConnectionStrings:ClaimsDb` reads the connection string from configuration/user secrets, so it is not embedded in generated code.
- `--table` limits scaffolding to the claims tables (skip `Employees`/`Departments`).
- `--no-onconfiguring` stops EF writing a hard-coded connection string into `OnConfiguring`.
- `--data-annotations` uses attributes instead of Fluent API.
- Rerun with `--force` after schema changes; never hand-edit generated files. Put customisations in **partial classes** (the scaffolder generates `partial` types and an `OnModelCreatingPartial` hook).

The scaffolder maps `Status VARCHAR(10)` to `string`. To use the `ClaimStatus` enum, add the conversion in a partial:

```csharp
public partial class ClaimsDbContext
{
    partial void OnModelCreatingPartial(ModelBuilder modelBuilder) =>
        modelBuilder.Entity<Claim>().Property(c => c.Status).HasConversion<string>();
}
```

(and change the generated property type to `ClaimStatus`, or keep a T4 template customisation so it survives re-scaffolding).

| | Code-first | Database-first |
| --- | --- | --- |
| Source of truth | C# model + migrations | The database schema |
| Schema changes | `migrations add` + `database update` | DBA changes DB, you re-scaffold |
| Good for | New apps, teams owning their DB | Existing/shared databases, DBA-managed schemas |
| Risk | Accidental destructive migrations | Losing customisations on re-scaffold |

ClaimsApi works either way. The rest of these pages assume code-first with configuration that matches the existing tables.

## 8. Seeding Data

**Option 1: `HasData` (model seed data)**, part of migrations. Good for fixed reference data.

```csharp
public class HospitalConfiguration : IEntityTypeConfiguration<Hospital>
{
    public void Configure(EntityTypeBuilder<Hospital> b)
    {
        // ...
        b.HasData(
            new Hospital { HospitalId = 1, Name = "City Care",   City = "Pune" },
            new Hospital { HospitalId = 2, Name = "Lifeline",    City = "Mumbai" },
            new Hospital { HospitalId = 3, Name = "Apollo Plus", City = "Delhi" },
            new Hospital { HospitalId = 4, Name = "Sunrise",     City = "Pune" });
    }
}
```

Limitations: keys must be specified, navigations cannot be used (set FKs), and changes require a migration.

**Option 2: `UseSeeding` / `UseAsyncSeeding` (EF Core 9+)**, the recommended hook for general seeding. Runs during `EnsureCreated`, `Migrate` and `dotnet ef database update`.

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(options => options
    .UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb"))
    .UseAsyncSeeding(async (context, _, ct) =>
    {
        var db = (ClaimsDbContext)context;
        if (await db.Claims.AnyAsync(ct)) return;            // idempotent

        db.Claims.AddRange(
            new Claim { ClaimId = 1001, PolicyId = 1, HospitalId = 1, ClaimDate = new(2025, 5, 10), Amount = 45000,  ApprovedAmount = 40000, Status = ClaimStatus.Settled },
            new Claim { ClaimId = 1002, PolicyId = 1, HospitalId = 2, ClaimDate = new(2025, 9, 2),  Amount = 120000, Status = ClaimStatus.Pending }
            // ... 1003-1007
        );

        // ClaimId is an identity column: explicit ids need IDENTITY_INSERT on the same connection
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT dbo.Claims ON", ct);
        await db.SaveChangesAsync(ct);
        await db.Database.ExecuteSqlRawAsync("SET IDENTITY_INSERT dbo.Claims OFF", ct);
        await tx.CommitAsync(ct);
    })
    .UseSeeding((context, _) => { /* sync version, used by the dotnet ef tools */ }));
```

**Option 3:** a SQL script (like the Sample Database page) run by the pipeline. Common in database-first teams.

## 9. Rewriting ClaimService with EF Core

The interface from the Building a CRUD API page is unchanged; only the implementation changes.

```csharp
// Services/ClaimService.cs
using ClaimsApi.Data;
using ClaimsApi.Dtos;
using ClaimsApi.Models;
using Microsoft.EntityFrameworkCore;

namespace ClaimsApi.Services;

public sealed class ClaimService(ClaimsDbContext db, ILogger<ClaimService> logger) : IClaimService
{
    // Projection: EF builds a single SELECT with JOINs and only the needed columns
    private static IQueryable<ClaimDto> ProjectToDto(IQueryable<Claim> query) =>
        query.Select(c => new ClaimDto(
            c.ClaimId,
            c.Policy!.PolicyNo,
            c.Policy.Patient!.Name,
            c.Hospital!.Name,
            c.ClaimDate,
            c.Amount,
            c.ApprovedAmount,
            c.Status.ToString()));

    public async Task<IReadOnlyList<ClaimDto>> GetAllAsync(CancellationToken ct = default) =>
        await ProjectToDto(db.Claims.OrderBy(c => c.ClaimId)).ToListAsync(ct);

    public Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct = default) =>
        ProjectToDto(db.Claims.Where(c => c.ClaimId == id)).FirstOrDefaultAsync(ct);

    public async Task<ServiceResult<ClaimDto>> CreateAsync(CreateClaimRequest req, CancellationToken ct = default)
    {
        var policy = await db.Policies.AsNoTracking().FirstOrDefaultAsync(p => p.PolicyId == req.PolicyId, ct);
        if (policy is null) return ServiceResult<ClaimDto>.Invalid($"Policy {req.PolicyId} does not exist.");
        if (!await db.Hospitals.AnyAsync(h => h.HospitalId == req.HospitalId, ct))
            return ServiceResult<ClaimDto>.Invalid($"Hospital {req.HospitalId} does not exist.");
        if (req.Amount <= 0) return ServiceResult<ClaimDto>.Invalid("Amount must be greater than 0.");
        if (req.ClaimDate < policy.StartDate || req.ClaimDate > policy.EndDate)
            return ServiceResult<ClaimDto>.Invalid("ClaimDate must fall within the policy period.");

        var claim = new Claim
        {
            PolicyId = req.PolicyId,
            HospitalId = req.HospitalId,
            ClaimDate = req.ClaimDate,
            Amount = req.Amount,
            Status = ClaimStatus.Pending
        };

        db.Claims.Add(claim);                   // state: Added
        await db.SaveChangesAsync(ct);          // INSERT ...; key is populated after save
        logger.LogInformation("Created claim {ClaimId}", claim.ClaimId);

        return ServiceResult<ClaimDto>.Success((await GetByIdAsync(claim.ClaimId, ct))!);
    }

    public async Task<ServiceResult<ClaimDto>> UpdateAsync(int id, UpdateClaimRequest req, CancellationToken ct = default)
    {
        var claim = await db.Claims.Include(c => c.Policy).FirstOrDefaultAsync(c => c.ClaimId == id, ct);  // tracked
        if (claim is null) return ServiceResult<ClaimDto>.NotFound();
        if (claim.Status != ClaimStatus.Pending) return ServiceResult<ClaimDto>.Conflict("Only a pending claim can be edited.");
        if (req.ClaimDate < claim.Policy!.StartDate || req.ClaimDate > claim.Policy.EndDate)
            return ServiceResult<ClaimDto>.Invalid("ClaimDate must fall within the policy period.");

        claim.HospitalId = req.HospitalId;      // change tracker notices these
        claim.ClaimDate = req.ClaimDate;
        claim.Amount = req.Amount;

        await db.SaveChangesAsync(ct);          // UPDATE Claims SET only the changed columns
        return ServiceResult<ClaimDto>.Success((await GetByIdAsync(id, ct))!);
    }

    public async Task<ServiceResult<ClaimDto>> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct = default)
    {
        var claim = await db.Claims.FindAsync([id], ct);          // checks the change tracker first
        if (claim is null) return ServiceResult<ClaimDto>.NotFound();
        if (claim.Status != ClaimStatus.Pending)
            return ServiceResult<ClaimDto>.Conflict($"Claim {id} is {claim.Status}; only Pending claims can be approved.");
        if (req.ApprovedAmount <= 0 || req.ApprovedAmount > claim.Amount)
            return ServiceResult<ClaimDto>.Invalid("ApprovedAmount must be > 0 and <= Amount.");

        claim.ApprovedAmount = req.ApprovedAmount;
        claim.Status = ClaimStatus.Approved;
        await db.SaveChangesAsync(ct);
        return ServiceResult<ClaimDto>.Success((await GetByIdAsync(id, ct))!);
    }

    public async Task<ServiceResult<ClaimDto>> RejectAsync(int id, CancellationToken ct = default)
    {
        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null) return ServiceResult<ClaimDto>.NotFound();
        if (claim.Status != ClaimStatus.Pending)
            return ServiceResult<ClaimDto>.Conflict($"Claim {id} is {claim.Status}; only Pending claims can be rejected.");

        claim.ApprovedAmount = 0;
        claim.Status = ClaimStatus.Rejected;
        await db.SaveChangesAsync(ct);
        return ServiceResult<ClaimDto>.Success((await GetByIdAsync(id, ct))!);
    }

    public async Task<ServiceResult<bool>> DeleteAsync(int id, CancellationToken ct = default)
    {
        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null) return ServiceResult<bool>.NotFound();
        if (claim.Status == ClaimStatus.Settled) return ServiceResult<bool>.Conflict("A settled claim cannot be deleted.");

        db.Claims.Remove(claim);                // state: Deleted
        await db.SaveChangesAsync(ct);          // DELETE FROM Claims WHERE ClaimId = @p0
        return ServiceResult<bool>.Success(true);
    }
}
```

**SQL generated for `GetByIdAsync(1001)`** (roughly):

```sql
SELECT TOP(1) [c].[ClaimId], [p].[PolicyNo], [p0].[Name], [h].[Name], [c].[ClaimDate],
       [c].[Amount], [c].[ApprovedAmount], [c].[Status]
FROM [Claims] AS [c]
INNER JOIN [Policies] AS [p] ON [c].[PolicyId] = [p].[PolicyId]
INNER JOIN [Patients] AS [p0] ON [p].[PatientId] = [p0].[PatientId]
INNER JOIN [Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE [c].[ClaimId] = @id
```

Because `Status` is stored as a string, `c.Status.ToString()` is translated (or evaluated in the final projection). No entity is tracked for projection queries.

**Key points**

- Always use the `...Async` methods (`ToListAsync`, `FirstOrDefaultAsync`, `SaveChangesAsync`) and pass the `CancellationToken`.
- Reads: project to DTOs with `Select`. Writes: load the tracked entity, change it, `SaveChangesAsync`.
- `FindAsync` looks up by primary key and returns a tracked entity already in the context without a query.
- `SaveChangesAsync` wraps all pending changes in a single transaction.
- For delete-without-loading, use `ExecuteDeleteAsync` (see EF Core in Depth).

## 10. DbContext Lifetime and Pooling

**`DbContext` is not thread-safe and is designed to be short-lived:** one per unit of work. In a web API that means one per request, which is exactly what scoped gives you.

| Do | Don't |
| --- | --- |
| Register with `AddDbContext` (scoped) | Register as singleton |
| Inject into scoped services | Inject into singletons or middleware constructors |
| `await` every async call before starting another | Run parallel queries on one context (`Task.WhenAll` over the same `db`) |
| Use `IDbContextFactory<T>` in Blazor/background/parallel work | Keep a context alive for minutes (tracker grows, memory leaks, stale data) |

Running two queries at once on the same context throws: *"A second operation was started on this context instance before a previous operation completed."*

**DbContext pooling** reuses `DbContext` instances instead of creating new ones per request, cutting allocation and setup cost in high-throughput APIs.

```csharp
builder.Services.AddDbContextPool<ClaimsDbContext>(
    o => o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")),
    poolSize: 1024);     // default is 1024 in recent versions
```

Constraints with pooling: the context must not hold per-request state in fields (it is reset and reused), `OnConfiguring` should not be used for per-request setup, and the constructor must take only `DbContextOptions`. Not to be confused with **connection pooling**, which ADO.NET does automatically for every context.

**`IDbContextFactory<T>`** creates contexts on demand, for code that is not request-scoped:

```csharp
builder.Services.AddDbContextFactory<ClaimsDbContext>(o => o.UseSqlServer(cs));
// or AddPooledDbContextFactory<ClaimsDbContext>(...)

public class ClaimExportJob(IDbContextFactory<ClaimsDbContext> factory)
{
    public async Task RunAsync(CancellationToken ct)
    {
        await using var db = await factory.CreateDbContextAsync(ct);
        var pending = await db.Claims.AsNoTracking().Where(c => c.Status == ClaimStatus.Pending).ToListAsync(ct);
    }
}
```

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Packages: `Microsoft.EntityFrameworkCore.SqlServer` + `Microsoft.EntityFrameworkCore.Design` + the `dotnet-ef` tool, all on the same version (EF Core 10 for .NET 10).
- Configure with `IEntityTypeConfiguration<T>` classes and `ApplyConfigurationsFromAssembly`.
- Store enums as text with `HasConversion<string>()`; always set decimal precision.
- `AddDbContext` registers the context as scoped; services that use it must be scoped.
- Code-first: `migrations add`, `database update`, `migrations script --idempotent` for production. Database-first: `dbcontext scaffold` with `Name=ConnectionStrings:...`.
- Seed with `HasData` for fixed reference data, `UseSeeding`/`UseAsyncSeeding` (EF Core 9+) for everything else.
- Read with projections to DTOs; write by loading tracked entities and calling `SaveChangesAsync`.
- `DbContext` is not thread-safe; use `AddDbContextPool` for throughput and `IDbContextFactory` outside requests.

**Cheat sheet**

```csharp
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> o) : DbContext(o)
{
    public DbSet<Claim> Claims => Set<Claim>();
    protected override void OnModelCreating(ModelBuilder mb) => mb.ApplyConfigurationsFromAssembly(GetType().Assembly);
}

b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10);
b.Property(c => c.Amount).HasPrecision(12, 2);
b.HasOne(c => c.Policy).WithMany(p => p.Claims).HasForeignKey(c => c.PolicyId).OnDelete(DeleteBehavior.Restrict);

builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));
builder.Services.AddDbContextPool<ClaimsDbContext>(o => o.UseSqlServer(cs));

var dto  = await db.Claims.Where(c => c.ClaimId == id).Select(c => new ClaimDto(...)).FirstOrDefaultAsync(ct);
var e    = await db.Claims.FindAsync([id], ct); e.Status = ClaimStatus.Approved; await db.SaveChangesAsync(ct);
db.Claims.Add(newClaim); db.Claims.Remove(e); await db.SaveChangesAsync(ct);
```

```bash
dotnet ef migrations add InitialCreate -o Data/Migrations
dotnet ef database update
dotnet ef migrations script --idempotent -o migrate.sql
dotnet ef dbcontext scaffold "Name=ConnectionStrings:ClaimsDb" Microsoft.EntityFrameworkCore.SqlServer -o Models --context-dir Data --no-onconfiguring
```

**Checklist**

- [ ] Install the SQL Server provider, Design package and `dotnet-ef`
- [ ] Write `ClaimsDbContext` with four `DbSet`s
- [ ] Configure `Claim` with Fluent API: keys, relationships, enum-as-string, precision
- [ ] Register with `AddDbContext` using the `ClaimsDb` connection string
- [ ] Create and apply an initial migration, then add a column with a second migration
- [ ] Generate an idempotent migration script
- [ ] Scaffold the existing `TechNotesDb` claims tables
- [ ] Rewrite `ClaimService` with async EF Core queries and projections
- [ ] Explain why `DbContext` is scoped and what pooling changes

**Interview questions (short answers)**

1. **What is EF Core?** Microsoft's cross-platform ORM that maps C# classes to database tables and translates LINQ to SQL.
2. **What is a `DbContext`?** A unit-of-work session with the database: it exposes `DbSet`s, tracks changes and saves them with `SaveChanges`.
3. **Fluent API vs data annotations?** Annotations are attributes on entities (simple cases); Fluent API in `OnModelCreating`/`IEntityTypeConfiguration` covers everything and keeps entities clean.
4. **How do you store an enum as a string?** `Property(x => x.Status).HasConversion<string>()`.
5. **What is a migration?** A generated class with `Up`/`Down` methods that changes the schema to match the model; history is stored in `__EFMigrationsHistory`.
6. **How should migrations be applied in production?** Via idempotent SQL scripts or migration bundles in the deployment pipeline, not automatically at app startup on many instances.
7. **Code-first vs database-first?** Code-first: model and migrations drive the schema. Database-first: scaffold the model from an existing schema.
8. **What lifetime does `AddDbContext` use and why?** Scoped: one context per request, because `DbContext` is not thread-safe and should be short-lived.
9. **What is DbContext pooling?** Reusing reset `DbContext` instances across requests (`AddDbContextPool`) to reduce allocation overhead.
10. **Why must decimal precision be configured?** Otherwise EF defaults to `decimal(18,2)` with a warning, which may truncate or not match the database.
11. **What does `SaveChangesAsync` do?** Detects changes in tracked entities and executes the INSERT/UPDATE/DELETE statements in one transaction.
12. **`Find` vs `FirstOrDefault`?** `Find` uses the primary key and returns an already-tracked entity without a query if present; `FirstOrDefault` always queries.
13. **How do you seed data?** `HasData` in the model (part of migrations) or `UseSeeding`/`UseAsyncSeeding` (EF Core 9+) or SQL scripts.
14. **When do you use `IDbContextFactory`?** When there is no request scope or you need several contexts: background jobs, parallel work, Blazor Server.
15. **Why project to DTOs instead of returning entities?** Fewer columns, no tracking overhead, a single SQL query with joins, and no entity exposure.
