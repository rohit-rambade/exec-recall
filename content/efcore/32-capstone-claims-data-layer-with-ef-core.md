# Capstone: Claims Data Layer with EF Core

A complete, production-style EF Core 10 data layer for the TechNotesDb claims domain, built in twelve milestones: a layered solution, entities with behaviour, full configuration, migrations, seeding, query and command services, transactions, concurrency, auditing, a Dapper report, a performance pass, integration tests, and a minimal Web API host.

## 1. Milestone 1: Solution Layout

```text
ClaimsData/
├─ ClaimsData.sln
├─ src/
│  ├─ ClaimsData.Domain/              entities, value objects, rules (no EF reference)
│  │  ├─ Claims/Claim.cs, ClaimStatus.cs, Payment.cs, DomainException.cs
│  │  ├─ Policies/Patient.cs, Policy.cs, PolicyPeriod.cs
│  │  └─ Hospitals/Hospital.cs
│  ├─ ClaimsData.Infrastructure/      EF Core + Dapper
│  │  ├─ Persistence/ClaimsDbContext.cs
│  │  ├─ Persistence/Configurations/*.cs
│  │  ├─ Persistence/Interceptors/AuditInterceptor.cs
│  │  ├─ Persistence/Migrations/
│  │  ├─ Persistence/SeedData.cs
│  │  ├─ Queries/ClaimQueries.cs, ClaimReports.cs
│  │  ├─ Commands/ClaimCommands.cs
│  │  └─ DependencyInjection.cs
│  └─ ClaimsData.Api/                 minimal API host
│     └─ Program.cs
└─ tests/
   └─ ClaimsData.Tests/               xUnit + Testcontainers + Respawn
```

```bash
dotnet new sln -n ClaimsData
dotnet new classlib -n ClaimsData.Domain -o src/ClaimsData.Domain
dotnet new classlib -n ClaimsData.Infrastructure -o src/ClaimsData.Infrastructure
dotnet new web -n ClaimsData.Api -o src/ClaimsData.Api
dotnet new xunit -n ClaimsData.Tests -o tests/ClaimsData.Tests
dotnet sln add src/**/*.csproj tests/**/*.csproj

dotnet add src/ClaimsData.Infrastructure reference src/ClaimsData.Domain
dotnet add src/ClaimsData.Api reference src/ClaimsData.Infrastructure
dotnet add tests/ClaimsData.Tests reference src/ClaimsData.Api

dotnet add src/ClaimsData.Infrastructure package Microsoft.EntityFrameworkCore.SqlServer
dotnet add src/ClaimsData.Infrastructure package Dapper
dotnet add src/ClaimsData.Api package Microsoft.EntityFrameworkCore.Design
dotnet add src/ClaimsData.Api package Microsoft.Extensions.Diagnostics.HealthChecks.EntityFrameworkCore
dotnet add tests/ClaimsData.Tests package Testcontainers.MsSql
dotnet add tests/ClaimsData.Tests package Respawn
dotnet add tests/ClaimsData.Tests package Microsoft.AspNetCore.Mvc.Testing
```

Dependencies point inwards: Api → Infrastructure → Domain. The Domain has no package references at all.

## 2. Milestone 2: Entities with Behaviour and Value Objects

Rules live on the entities; setters are private, so the only way to change a claim is through its methods. EF Core materialises entities through private constructors and private setters, and finds the `_payments` backing field by convention.

```csharp
namespace ClaimsData.Domain.Claims;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public sealed class DomainException(string message) : Exception(message);

public class Claim
{
    private readonly List<Payment> _payments = [];
    private Claim() { }                                         // for EF Core

    public int ClaimId { get; private set; }
    public int PolicyId { get; private set; }
    public int HospitalId { get; private set; }
    public DateOnly ClaimDate { get; private set; }
    public decimal Amount { get; private set; }
    public decimal? ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; }
    public bool IsDeleted { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public Policy Policy { get; private set; } = null!;
    public Hospital Hospital { get; private set; } = null!;
    public IReadOnlyCollection<Payment> Payments => _payments;

    public static Claim Raise(Policy policy, int hospitalId, DateOnly claimDate, decimal amount)
    {
        if (amount <= 0) throw new DomainException("Claim amount must be positive.");
        if (!policy.Period.Contains(claimDate))
            throw new DomainException($"Policy {policy.PolicyNo} was not active on {claimDate:yyyy-MM-dd}.");
        if (amount > policy.SumInsured)
            throw new DomainException("Claim amount exceeds the sum insured.");

        return new Claim { PolicyId = policy.PolicyId, HospitalId = hospitalId, ClaimDate = claimDate,
                           Amount = amount, Status = ClaimStatus.Pending };   // ClaimId comes from a sequence
    }

    // Historical rows (seeding, imports) bypass the "new claim" rules but keep the data shape
    public static Claim FromHistory(int claimId, int policyId, int hospitalId, DateOnly claimDate,
                                    decimal amount, decimal? approvedAmount, ClaimStatus status) =>
        new() { ClaimId = claimId, PolicyId = policyId, HospitalId = hospitalId, ClaimDate = claimDate,
                Amount = amount, ApprovedAmount = approvedAmount, Status = status };

    public void Approve(decimal approvedAmount)
    {
        if (Status != ClaimStatus.Pending) throw new DomainException($"Only pending claims can be approved (claim is {Status}).");
        if (approvedAmount <= 0 || approvedAmount > Amount)
            throw new DomainException($"Approved amount must be between 0 and {Amount:N2}.");
        ApprovedAmount = approvedAmount;
        Status = ClaimStatus.Approved;
    }

    public void Reject()
    {
        if (Status != ClaimStatus.Pending) throw new DomainException("Only pending claims can be rejected.");
        ApprovedAmount = 0;                                     // matches the seed data convention
        Status = ClaimStatus.Rejected;
    }

    public Payment Settle(DateTime paidOnUtc)
    {
        if (Status != ClaimStatus.Approved) throw new DomainException("Only approved claims can be settled.");
        var payment = new Payment(ApprovedAmount!.Value, paidOnUtc);
        _payments.Add(payment);
        Status = ClaimStatus.Settled;
        return payment;
    }

    public void MarkDeleted()
    {
        if (Status == ClaimStatus.Settled) throw new DomainException("Settled claims cannot be deleted.");
        IsDeleted = true;
    }
}

public class Payment
{
    private Payment() { }
    internal Payment(decimal amount, DateTime paidOnUtc) { Amount = amount; PaidOnUtc = paidOnUtc; }

    public int PaymentId { get; private set; }                  // identity
    public int ClaimId { get; private set; }                    // set by EF relationship fix-up
    public decimal Amount { get; private set; }
    public DateTime PaidOnUtc { get; private set; }
}
```

```csharp
namespace ClaimsData.Domain.Policies;

// Value object, mapped as an EF Core complex type (EF Core 8+)
public sealed record PolicyPeriod
{
    public PolicyPeriod(DateOnly start, DateOnly end)
    {
        if (end <= start) throw new DomainException("Policy end date must be after the start date.");
        Start = start; End = end;
    }
    public DateOnly Start { get; }
    public DateOnly End { get; }
    public bool Contains(DateOnly date) => date >= Start && date <= End;
}

public class Patient  { public int PatientId { get; init; } public required string Name { get; init; } public char Gender { get; init; }
                       public DateOnly DOB { get; init; } public required string City { get; init; } }

public class Policy
{
    public int PolicyId { get; init; }
    public int PatientId { get; init; }
    public Patient Patient { get; private set; } = null!;
    public required string PolicyNo { get; init; }
    public decimal SumInsured { get; init; }
    public required PolicyPeriod Period { get; init; }
}

namespace ClaimsData.Domain.Hospitals;
public class Hospital { public int HospitalId { get; init; } public required string Name { get; init; } public required string City { get; init; } }
```

These rules are unit tested with no database (`Claim.FromHistory(...)` then `Approve` twice throws `DomainException`).

## 3. Milestone 3: ClaimsDbContext and Configurations

Supporting entities in Infrastructure (they are persistence concerns, not domain):

```csharp
namespace ClaimsData.Infrastructure.Persistence;

public class AuditLog
{
    public long AuditLogId { get; set; }
    public required string TableName { get; set; }
    public required string KeyValues { get; set; }      // JSON, e.g. {"ClaimId":1002}
    public required string Action { get; set; }         // Added / Modified / Deleted
    public string? Changes { get; set; }                // JSON of old/new values
    public string? UserName { get; set; }
    public DateTime AtUtc { get; set; }
}

public class OutboxMessage { public long OutboxMessageId { get; set; } public required string Type { get; set; }
    public required string Payload { get; set; } public DateTime CreatedAtUtc { get; set; } public DateTime? ProcessedAtUtc { get; set; } }
```

**The full `ClaimsDbContext`**

```csharp
using ClaimsData.Domain.Claims;
using ClaimsData.Domain.Hospitals;
using ClaimsData.Domain.Policies;
using Microsoft.EntityFrameworkCore;

namespace ClaimsData.Infrastructure.Persistence;

public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Patient> Patients => Set<Patient>();
    public DbSet<Policy> Policies => Set<Policy>();
    public DbSet<Hospital> Hospitals => Set<Hospital>();
    public DbSet<Claim> Claims => Set<Claim>();
    public DbSet<Payment> Payments => Set<Payment>();
    public DbSet<AuditLog> AuditLogs => Set<AuditLog>();
    public DbSet<OutboxMessage> OutboxMessages => Set<OutboxMessage>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.HasDefaultSchema("dbo");

        // New claim ids continue after the seeded 1001-1007
        modelBuilder.HasSequence<int>("ClaimIds").StartsAt(1008).IncrementsBy(1);

        // Every IEntityTypeConfiguration<T> in this assembly
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
    }

    protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
    {
        // Defaults for the whole model, matching the TechNotesDb script; override per property where needed
        configurationBuilder.Properties<decimal>().HavePrecision(12, 2);
        configurationBuilder.Properties<string>().AreUnicode(false).HaveMaxLength(50);
        configurationBuilder.Properties<ClaimStatus>()
            .HaveConversion<string>().HaveMaxLength(10).AreUnicode(false);
        configurationBuilder.Properties<DateTime>().HaveColumnType("datetime2(3)");
    }
}
```

The context has a single constructor taking only `DbContextOptions<ClaimsDbContext>`, which DbContext pooling requires (milestone 12). Interceptors are added through options, not the constructor.

**The full `ClaimConfiguration`**

```csharp
using ClaimsData.Domain.Claims;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClaimsData.Infrastructure.Persistence.Configurations;

internal sealed class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.ToTable("Claims", t =>
        {
            t.HasCheckConstraint("CK_Claims_Status", "[Status] IN ('Pending','Approved','Rejected','Settled')");
            t.HasCheckConstraint("CK_Claims_Amount", "[Amount] > 0");
            t.HasCheckConstraint("CK_Claims_ApprovedAmount", "[ApprovedAmount] IS NULL OR [ApprovedAmount] <= [Amount]");
        });

        // Key: from a sequence; explicit ids (seeding 1001-1007) are still inserted as given
        b.HasKey(c => c.ClaimId);
        b.Property(c => c.ClaimId).HasDefaultValueSql("NEXT VALUE FOR [dbo].[ClaimIds]");

        // Columns (decimal(12,2) and Status varchar(10) come from ConfigureConventions)
        b.Property(c => c.ClaimDate).HasColumnType("date");
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
        b.Property(c => c.IsDeleted);

        // Optimistic concurrency: SQL Server rowversion
        b.Property(c => c.RowVersion).IsRowVersion();

        // Relationships
        b.HasOne(c => c.Policy)
         .WithMany()
         .HasForeignKey(c => c.PolicyId)
         .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(c => c.Hospital)
         .WithMany()
         .HasForeignKey(c => c.HospitalId)
         .OnDelete(DeleteBehavior.Restrict);

        b.HasMany(c => c.Payments)
         .WithOne()
         .HasForeignKey(p => p.ClaimId)
         .OnDelete(DeleteBehavior.Restrict);                   // payments are never cascade-deleted

        b.Navigation(c => c.Payments).UsePropertyAccessMode(PropertyAccessMode.Field);   // write via _payments

        // Soft delete (EF Core 10 also supports named filters: HasQueryFilter("SoftDelete", c => !c.IsDeleted))
        b.HasQueryFilter(c => !c.IsDeleted);

        // Indexes (milestone 10)
        b.HasIndex(c => new { c.Status, c.ClaimDate })
         .IncludeProperties(c => new { c.PolicyId, c.HospitalId, c.Amount })
         .HasDatabaseName("IX_Claims_Status_ClaimDate");
        b.HasIndex(c => new { c.PolicyId, c.ClaimDate })
         .HasDatabaseName("IX_Claims_PolicyId_ClaimDate");     // covers the PolicyId FK index too
        b.HasIndex(c => c.ClaimDate)
         .HasFilter("[Status] = 'Pending' AND [IsDeleted] = 0")
         .HasDatabaseName("IX_Claims_PendingQueue");
    }
}
```

**The other configurations**

```csharp
internal sealed class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> b)
    {
        b.ToTable("Patients", t => t.HasCheckConstraint("CK_Patients_Gender", "[Gender] IN ('M','F')"));
        b.HasKey(p => p.PatientId);
        b.Property(p => p.PatientId).ValueGeneratedNever();
        b.Property(p => p.Gender).HasColumnType("char(1)");
        b.Property(p => p.DOB).HasColumnType("date");
    }
}

internal sealed class PolicyConfiguration : IEntityTypeConfiguration<Policy>
{
    public void Configure(EntityTypeBuilder<Policy> b)
    {
        b.ToTable("Policies", t => t.HasCheckConstraint("CK_Policies_Dates", "[EndDate] > [StartDate]"));
        b.HasKey(p => p.PolicyId);
        b.Property(p => p.PolicyId).ValueGeneratedNever();
        b.Property(p => p.PolicyNo).HasMaxLength(20);
        b.HasIndex(p => p.PolicyNo).IsUnique();

        // Value object as a complex type, mapped onto the existing column names
        b.ComplexProperty(p => p.Period, period =>
        {
            period.Property(x => x.Start).HasColumnName("StartDate").HasColumnType("date");
            period.Property(x => x.End).HasColumnName("EndDate").HasColumnType("date");
        });

        b.HasOne(p => p.Patient).WithMany().HasForeignKey(p => p.PatientId).OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class HospitalConfiguration : IEntityTypeConfiguration<Hospital>
{
    public void Configure(EntityTypeBuilder<Hospital> b)
    {
        b.HasKey(h => h.HospitalId);
        b.Property(h => h.HospitalId).ValueGeneratedNever();
    }
}
// PaymentConfiguration: HasKey(PaymentId) (identity). EF warns that Payment is the required dependent of a
// filtered Claim; payments are only read through their claim here.
// AuditLogConfiguration / OutboxMessageConfiguration: lengths, Changes/Payload as nvarchar(max), an index on time.
```

## 4. Milestone 4: Migrations, Idempotent Script and Bundle

```bash
dotnet tool install --global dotnet-ef

# Create the initial migration (DbContext in Infrastructure, configuration from the Api host)
dotnet ef migrations add InitialCreate \
  --project src/ClaimsData.Infrastructure \
  --startup-project src/ClaimsData.Api \
  --output-dir Persistence/Migrations

# Local database
dotnet ef database update --project src/ClaimsData.Infrastructure --startup-project src/ClaimsData.Api

# Release artefacts (CI)
dotnet ef migrations script --idempotent --output artifacts/claims-migrations.sql \
  --project src/ClaimsData.Infrastructure --startup-project src/ClaimsData.Api
dotnet ef migrations bundle --self-contained -r linux-x64 --output artifacts/efbundle \
  --project src/ClaimsData.Infrastructure --startup-project src/ClaimsData.Api

# Deployment step
./artifacts/efbundle --connection "$TECHNOTESDB_CONNECTION"
```

```sql
-- Generated SQL (SQL Server, simplified) excerpt of the idempotent script
IF NOT EXISTS (SELECT * FROM [__EFMigrationsHistory] WHERE [MigrationId] = N'20261201090000_InitialCreate')
BEGIN
    CREATE SEQUENCE [dbo].[ClaimIds] AS int START WITH 1008 INCREMENT BY 1 NO MINVALUE NO MAXVALUE NO CYCLE;
    CREATE TABLE [dbo].[Claims] (
        [ClaimId] int NOT NULL DEFAULT (NEXT VALUE FOR [dbo].[ClaimIds]),
        -- PolicyId, HospitalId, ClaimDate date, Amount/ApprovedAmount decimal(12,2), Status varchar(10), IsDeleted bit
        [RowVersion] rowversion NOT NULL,
        CONSTRAINT [PK_Claims] PRIMARY KEY ([ClaimId]),
        CONSTRAINT [CK_Claims_Status] CHECK ([Status] IN ('Pending','Approved','Rejected','Settled')),
        CONSTRAINT [FK_Claims_Policies_PolicyId] FOREIGN KEY ([PolicyId]) REFERENCES [dbo].[Policies] ([PolicyId])
        -- ...
    );
END;
```

**Notes**

- This milestone targets a fresh database. To adopt the existing script-created TechNotesDb instead, create a baseline migration whose `Up` is empty for the existing tables, mark it applied, then add `AddClaimsDataLayer` for the new columns and tables (see the Migrations in Teams & Production page).
- EF Core 9+ `Migrate()` throws if the model has changes with no migration (`PendingModelChangesWarning`), and takes a lock so concurrent `Migrate()` calls do not collide. Still, apply migrations from the pipeline (bundle or script), not from every app instance at startup.
- Review every generated migration before committing it.

## 5. Milestone 5: Seeding TechNotesDb with UseAsyncSeeding

EF Core 9+ seeding hooks run during `Migrate()`/`EnsureCreated()` and `dotnet ef database update`. Provide both the sync and async versions (the tools call the sync one). Make the seed idempotent.

```csharp
namespace ClaimsData.Infrastructure.Persistence;

public static class SeedData
{
    public static void Seed(ClaimsDbContext db) => SeedAsync(db, CancellationToken.None).GetAwaiter().GetResult();

    public static async Task SeedAsync(ClaimsDbContext db, CancellationToken ct)
    {
        if (await db.Hospitals.AnyAsync(ct)) return;             // already seeded

        db.Patients.AddRange(
            new Patient { PatientId = 101, Name = "Ravi Kumar",  Gender = 'M', DOB = new(1985, 3, 12), City = "Pune" },
            new Patient { PatientId = 102, Name = "Sunita Shah", Gender = 'F', DOB = new(1990, 7, 25), City = "Mumbai" },
            new Patient { PatientId = 103, Name = "Arjun Mehta", Gender = 'M', DOB = new(1978, 11, 2), City = "Delhi" },
            new Patient { PatientId = 104, Name = "Kavya Nair",  Gender = 'F', DOB = new(2001, 1, 18), City = "Pune" },
            new Patient { PatientId = 105, Name = "Imran Khan",  Gender = 'M', DOB = new(1995, 5, 30), City = "Mumbai" });

        db.Policies.AddRange(
            new Policy { PolicyId = 1, PatientId = 101, PolicyNo = "POL-1001", SumInsured =  500000m, Period = new(new(2025, 4, 1),  new(2026, 3, 31)) },
            new Policy { PolicyId = 2, PatientId = 102, PolicyNo = "POL-1002", SumInsured =  300000m, Period = new(new(2025, 6, 1),  new(2026, 5, 31)) },
            new Policy { PolicyId = 3, PatientId = 103, PolicyNo = "POL-1003", SumInsured = 1000000m, Period = new(new(2024, 1, 1),  new(2024, 12, 31)) },
            new Policy { PolicyId = 4, PatientId = 104, PolicyNo = "POL-1004", SumInsured =  200000m, Period = new(new(2025, 10, 1), new(2026, 9, 30)) });

        db.Hospitals.AddRange(
            new Hospital { HospitalId = 1, Name = "City Care",   City = "Pune" },
            new Hospital { HospitalId = 2, Name = "Lifeline",    City = "Mumbai" },
            new Hospital { HospitalId = 3, Name = "Apollo Plus", City = "Delhi" },
            new Hospital { HospitalId = 4, Name = "Sunrise",     City = "Pune" });

        db.Claims.AddRange(
            Claim.FromHistory(1001, 1, 1, new(2025, 5, 10),   45000m,  40000m, ClaimStatus.Settled),
            Claim.FromHistory(1002, 1, 2, new(2025, 9, 2),   120000m,    null, ClaimStatus.Pending),
            Claim.FromHistory(1003, 2, 2, new(2025, 7, 15),   30000m,  30000m, ClaimStatus.Approved),
            Claim.FromHistory(1004, 2, 1, new(2025, 12, 1),   85000m,      0m, ClaimStatus.Rejected),
            Claim.FromHistory(1005, 3, 3, new(2024, 3, 20),  250000m, 230000m, ClaimStatus.Settled),
            Claim.FromHistory(1006, 3, 3, new(2024, 8, 11),   60000m,  60000m, ClaimStatus.Settled),
            Claim.FromHistory(1007, 4, 1, new(2025, 11, 5),   15000m,    null, ClaimStatus.Pending));

        await db.SaveChangesAsync(ct);   // explicit ClaimIds are inserted as given; the sequence starts at 1008
    }
}
```

Registered in options (milestone 12): `.UseSeeding((ctx, _) => SeedData.Seed((ClaimsDbContext)ctx)).UseAsyncSeeding((ctx, _, ct) => SeedData.SeedAsync((ClaimsDbContext)ctx, ct))`. The audit interceptor also runs here, so the seed produces audit rows (skip auditing when `UserName` is "system" if you prefer). Reference data that never changes could use `HasData` instead; see the Seeding Data page.

## 6. Milestone 6: Query Services with Projections, Filtering and Pagination

```csharp
namespace ClaimsData.Infrastructure.Queries;

public sealed record ClaimListItem(int ClaimId, string PolicyNo, string Patient, string Hospital,
                                   DateOnly ClaimDate, decimal Amount, decimal? ApprovedAmount, string Status);

public sealed record ClaimDetails(int ClaimId, string PolicyNo, string Patient, string Hospital, DateOnly ClaimDate,
                                  decimal Amount, decimal? ApprovedAmount, string Status, decimal Paid, byte[] RowVersion);

public sealed record ClaimSearch(ClaimStatus? Status = null, int? HospitalId = null, string? Patient = null,
                                 DateOnly? From = null, DateOnly? To = null, int Page = 1, int PageSize = 20);

public sealed record PagedResult<T>(IReadOnlyList<T> Items, int Total, int Page, int PageSize);

public sealed class ClaimQueries(ClaimsDbContext db)
{
    // Compiled query for the hottest read (milestone 10)
    private static readonly Func<ClaimsDbContext, int, CancellationToken, Task<ClaimDetails?>> DetailsById =
        EF.CompileAsyncQuery((ClaimsDbContext ctx, int id, CancellationToken ct) =>
            ctx.Claims.AsNoTracking()
               .Where(c => c.ClaimId == id)
               .Select(c => new ClaimDetails(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name, c.Hospital.Name,
                                             c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString(),
                                             c.Payments.Sum(p => p.Amount), c.RowVersion))
               .FirstOrDefault());

    public Task<ClaimDetails?> GetAsync(int id, CancellationToken ct) => DetailsById(db, id, ct);

    public async Task<PagedResult<ClaimListItem>> SearchAsync(ClaimSearch s, CancellationToken ct)
    {
        var size = Math.Clamp(s.PageSize, 1, 100);
        var page = Math.Max(s.Page, 1);

        IQueryable<Claim> q = db.Claims.AsNoTracking().TagWith("ClaimQueries.Search");
        if (s.Status is { } status)        q = q.Where(c => c.Status == status);
        if (s.HospitalId is { } hospital)  q = q.Where(c => c.HospitalId == hospital);
        if (!string.IsNullOrWhiteSpace(s.Patient)) q = q.Where(c => c.Policy.Patient.Name.Contains(s.Patient));
        if (s.From is { } from)            q = q.Where(c => c.ClaimDate >= from);
        if (s.To is { } to)                q = q.Where(c => c.ClaimDate <= to);

        var total = await q.CountAsync(ct);
        var items = await q
            .OrderByDescending(c => c.ClaimDate).ThenBy(c => c.ClaimId)          // stable order for paging
            .Skip((page - 1) * size).Take(size)
            .Select(c => new ClaimListItem(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name, c.Hospital.Name,
                                           c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
            .ToListAsync(ct);

        return new PagedResult<ClaimListItem>(items, total, page, size);
    }
}
```

`SearchAsync(new ClaimSearch(Status: ClaimStatus.Settled, PageSize: 2))`:

```text
Total = 3, Page = 1, PageSize = 2
1001  POL-1001  Ravi Kumar   City Care    2025-05-10   45000.00   40000.00  Settled
1006  POL-1003  Arjun Mehta  Apollo Plus  2024-08-11   60000.00   60000.00  Settled
```

```sql
-- Generated SQL (SQL Server, simplified) for the page query
-- ClaimQueries.Search
SELECT [c].[ClaimId], [p].[PolicyNo], [p0].[Name], [h].[Name], [c].[ClaimDate], [c].[Amount], [c].[ApprovedAmount], [c].[Status]
FROM [dbo].[Claims] AS [c]
INNER JOIN [dbo].[Policies] AS [p] ON [c].[PolicyId] = [p].[PolicyId]
INNER JOIN [dbo].[Patients] AS [p0] ON [p].[PatientId] = [p0].[PatientId]
INNER JOIN [dbo].[Hospitals] AS [h] ON [c].[HospitalId] = [h].[HospitalId]
WHERE [c].[IsDeleted] = CAST(0 AS bit) AND [c].[Status] = @status
ORDER BY [c].[ClaimDate] DESC, [c].[ClaimId]
OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY
```

Note the soft-delete filter is added automatically. `Status.ToString()` in the final projection returns the stored text.

## 7. Milestone 7: Commands with Change Tracking, Transactions and Concurrency

```csharp
namespace ClaimsData.Infrastructure.Commands;

public enum CommandStatus { Ok, NotFound, Invalid, Conflict }
public sealed record CommandResult(CommandStatus Status, int? Id = null, string? Error = null)
{
    public static CommandResult Ok(int id) => new(CommandStatus.Ok, id);
    public static readonly CommandResult NotFound = new(CommandStatus.NotFound);
    public static CommandResult Invalid(string e) => new(CommandStatus.Invalid, Error: e);
    public static readonly CommandResult Conflict = new(CommandStatus.Conflict, Error: "The claim was changed by someone else.");
}

public sealed class ClaimCommands(ClaimsDbContext db, TimeProvider clock)
{
    public async Task<CommandResult> RaiseAsync(int policyId, int hospitalId, DateOnly date, decimal amount, CancellationToken ct)
    {
        var policy = await db.Policies.SingleOrDefaultAsync(p => p.PolicyId == policyId, ct);
        if (policy is null || !await db.Hospitals.AnyAsync(h => h.HospitalId == hospitalId, ct))
            return CommandResult.NotFound;
        try
        {
            var claim = Claim.Raise(policy, hospitalId, date, amount);
            db.Claims.Add(claim);
            await db.SaveChangesAsync(ct);                       // INSERT ... OUTPUT INSERTED.ClaimId (from sequence)
            return CommandResult.Ok(claim.ClaimId);              // 1008 for the first new claim
        }
        catch (DomainException ex) { return CommandResult.Invalid(ex.Message); }
    }

    // Concurrency: the client sends the RowVersion it read (ETag / If-Match)
    public async Task<CommandResult> ApproveAsync(int claimId, decimal amount, byte[] expectedVersion, CancellationToken ct)
    {
        var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == claimId, ct);
        if (claim is null) return CommandResult.NotFound;

        db.Entry(claim).Property(c => c.RowVersion).OriginalValue = expectedVersion;
        try
        {
            claim.Approve(amount);
            await db.SaveChangesAsync(ct);
            // UPDATE [Claims] SET [ApprovedAmount] = @p0, [Status] = @p1
            // OUTPUT INSERTED.[RowVersion] WHERE [ClaimId] = @p2 AND [RowVersion] = @p3
            return CommandResult.Ok(claimId);
        }
        catch (DomainException ex) { return CommandResult.Invalid(ex.Message); }
        catch (DbUpdateConcurrencyException) { return CommandResult.Conflict; }
    }

    // Transaction: settle the claim, insert the payment, then write an outbox message that needs the new PaymentId
    public Task<CommandResult> SettleAsync(int claimId, CancellationToken ct)
    {
        var strategy = db.Database.CreateExecutionStrategy();    // required with EnableRetryOnFailure
        return strategy.ExecuteAsync(async () =>
        {
            db.ChangeTracker.Clear();                            // each retry starts from a clean tracker
            await using var tx = await db.Database.BeginTransactionAsync(ct);

            var claim = await db.Claims.Include(c => c.Payments).SingleOrDefaultAsync(c => c.ClaimId == claimId, ct);
            if (claim is null) return CommandResult.NotFound;

            Payment payment;
            try { payment = claim.Settle(clock.GetUtcNow().UtcDateTime); }
            catch (DomainException ex) { return CommandResult.Invalid(ex.Message); }

            await db.SaveChangesAsync(ct);                       // UPDATE Claims + INSERT Payments (PaymentId now known)

            db.OutboxMessages.Add(new OutboxMessage
            {
                Type = "ClaimSettled",
                Payload = JsonSerializer.Serialize(new { claimId, payment.PaymentId, payment.Amount }),
                CreatedAtUtc = clock.GetUtcNow().UtcDateTime
            });
            await db.SaveChangesAsync(ct);

            await tx.CommitAsync(ct);                            // both saves or neither
            return CommandResult.Ok(claimId);
        });
    }

    public async Task<CommandResult> DeleteAsync(int claimId, CancellationToken ct)
    {
        var claim = await db.Claims.SingleOrDefaultAsync(c => c.ClaimId == claimId, ct);
        if (claim is null) return CommandResult.NotFound;
        try { claim.MarkDeleted(); await db.SaveChangesAsync(ct); return CommandResult.Ok(claimId); }   // soft delete, audited
        catch (DomainException ex) { return CommandResult.Invalid(ex.Message); }
    }
}
```

**What happens with the seed data**

| Call | Result |
| --- | --- |
| `ApproveAsync(1002, 100000, v)` with current version | `Ok`, claim 1002 Approved, 100,000 |
| Same call again with the old version | `Conflict` (rowversion changed) |
| `ApproveAsync(1007, 20000, v)` | `Invalid`: approved amount must be at most 15,000.00 |
| `SettleAsync(1003)` | `Ok`: 1003 Settled, payment of 30,000, one outbox row |
| `SettleAsync(1002)` before approval | `Invalid`: only approved claims can be settled |
| `DeleteAsync(1001)` | `Invalid`: settled claims cannot be deleted |
| `RaiseAsync(3, 3, 2025-02-01, 5000)` | `Invalid`: POL-1003 ended 2024-12-31 |

## 8. Milestone 8: Auditing Interceptor

```csharp
namespace ClaimsData.Infrastructure.Persistence.Interceptors;

public interface ICurrentUser { string? Name { get; } }

public sealed class HttpCurrentUser(IHttpContextAccessor accessor) : ICurrentUser
{
    public string? Name => accessor.HttpContext?.User.Identity?.Name ?? "system";
}

// Singleton: safe with DbContext pooling because it holds no per-request state
public sealed class AuditInterceptor(ICurrentUser user, TimeProvider clock) : SaveChangesInterceptor
{
    public override InterceptionResult<int> SavingChanges(DbContextEventData e, InterceptionResult<int> result)
    {
        AddAuditRows(e.Context);
        return result;
    }

    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData e, InterceptionResult<int> result, CancellationToken ct = default)
    {
        AddAuditRows(e.Context);
        return ValueTask.FromResult(result);
    }

    private void AddAuditRows(DbContext? context)
    {
        if (context is null) return;
        context.ChangeTracker.DetectChanges();
        var now = clock.GetUtcNow().UtcDateTime;

        var entries = context.ChangeTracker.Entries()
            .Where(x => x.Entity is not AuditLog and not OutboxMessage
                     && x.State is EntityState.Added or EntityState.Modified or EntityState.Deleted)
            .ToList();                                           // materialise before adding new entries

        foreach (var entry in entries)
        {
            var props = entry.Properties.Where(p => p.Metadata.Name != "RowVersion");
            object? changes = entry.State switch
            {
                EntityState.Added    => props.ToDictionary(p => p.Metadata.Name, p => p.CurrentValue),
                EntityState.Deleted  => props.ToDictionary(p => p.Metadata.Name, p => p.OriginalValue),
                _                    => props.Where(p => p.IsModified)
                                             .ToDictionary(p => p.Metadata.Name, p => new { Old = p.OriginalValue, New = p.CurrentValue })
            };

            context.Set<AuditLog>().Add(new AuditLog
            {
                TableName = entry.Metadata.GetTableName() ?? entry.Metadata.ClrType.Name,
                KeyValues = JsonSerializer.Serialize(entry.Properties
                    .Where(p => p.Metadata.IsPrimaryKey())
                    .ToDictionary(p => p.Metadata.Name, p => p.IsTemporary ? null : p.CurrentValue)),
                Action = entry.State.ToString(),
                Changes = JsonSerializer.Serialize(changes),
                UserName = user.Name,
                AtUtc = now
            });
        }
    }
}
```

After `ApproveAsync(1002, 100000, v)`:

```text
AuditLogs
TableName  KeyValues          Action    Changes
Claims     {"ClaimId":1002}   Modified  {"ApprovedAmount":{"Old":null,"New":100000},"Status":{"Old":"Pending","New":"Approved"}}
```

Limitations: database-generated keys (new claims, payments) are still temporary when the interceptor runs, so they are logged as `null`; capture them in `SavedChangesAsync` if needed. `ExecuteUpdate`/`ExecuteDelete` and Dapper writes bypass the interceptor. See the Interceptors, Events & Auditing page.

## 9. Milestone 9: A Reporting Query with Dapper on EF's Connection

```csharp
namespace ClaimsData.Infrastructure.Queries;

public sealed record HospitalReportRow(string Hospital, string City, int Claims, int Pending,
                                       decimal Claimed, decimal Approved, decimal Paid);

public sealed class ClaimReports(ClaimsDbContext db)
{
    private const string Sql = """
        SELECT h.Name AS Hospital, h.City,
               COUNT(c.ClaimId)                                         AS Claims,
               SUM(CASE WHEN c.Status = 'Pending' THEN 1 ELSE 0 END)    AS Pending,
               COALESCE(SUM(c.Amount), 0)                               AS Claimed,
               COALESCE(SUM(c.ApprovedAmount), 0)                       AS Approved,
               COALESCE((SELECT SUM(p.Amount) FROM dbo.Payments p
                         JOIN dbo.Claims c2 ON c2.ClaimId = p.ClaimId
                         WHERE c2.HospitalId = h.HospitalId AND c2.IsDeleted = 0), 0) AS Paid
        FROM dbo.Hospitals h
        LEFT JOIN dbo.Claims c ON c.HospitalId = h.HospitalId AND c.IsDeleted = 0   -- filter by hand: no EF query filters here
        GROUP BY h.HospitalId, h.Name, h.City
        ORDER BY Claimed DESC
        """;

    public async Task<IReadOnlyList<HospitalReportRow>> HospitalsAsync(CancellationToken ct)
    {
        var conn = db.Database.GetDbConnection();                       // do not dispose: EF owns it
        var tx = db.Database.CurrentTransaction?.GetDbTransaction();
        var rows = await conn.QueryAsync<HospitalReportRow>(new CommandDefinition(Sql, transaction: tx, cancellationToken: ct));
        return rows.AsList();
    }
}
```

```text
Hospital     City    Claims  Pending  Claimed     Approved    Paid
Apollo Plus  Delhi   2       0        310000.00   290000.00   0.00
Lifeline     Mumbai  2       1        150000.00    30000.00   0.00
City Care    Pune    3       1        145000.00    40000.00   0.00
Sunrise      Pune    0       0             0.00        0.00   0.00
```

(Seeded settled claims have no payment rows; after `SettleAsync(1003)`, Lifeline shows `Paid = 30000.00`.)

## 10. Milestone 10: Performance Pass

| Change | Where | Why |
| --- | --- | --- |
| Covering index `(Status, ClaimDate) INCLUDE (PolicyId, HospitalId, Amount)` | `ClaimConfiguration` | Status lists without key lookups |
| Filtered index on `ClaimDate` for pending, not deleted | `ClaimConfiguration` | Small, hot work queue |
| Unique `PolicyNo` | `PolicyConfiguration` | Lookup by policy number, integrity |
| `AsNoTracking()` + projections in every query service | `ClaimQueries` | No snapshots, fewer columns |
| Stable `ORDER BY ClaimDate DESC, ClaimId` + max page size 100 | `SearchAsync` | Deterministic paging, bounded results |
| Compiled query for `GetAsync` | `ClaimQueries` | Hottest endpoint skips query-cache work |
| `TagWith` on searches | `ClaimQueries` | Find them in Query Store |
| DbContext pooling | `DependencyInjection` | Fewer allocations per request |
| Dapper for the hospital report | `ClaimReports` | Hand-tuned aggregate SQL |

Check the plans for the search with realistic volumes (copy production statistics or generate 1M claims). The filtered index is only used when the predicate matches its filter literally, so the pending-queue query uses constants (`c.Status == ClaimStatus.Pending`). See the Performance Tuning page.

## 11. Milestone 11: Integration Tests with Testcontainers and Respawn

```csharp
// SqlServerFixture as on the Testing with EF Core page (container, MigrateAsync once, Respawner), plus:
//   CreateContext() adds new AuditInterceptor(new FixedUser("test"), TimeProvider.System)
//   ResetAndSeedAsync() = respawner.ResetAsync(cs) + SeedData.SeedAsync(db)
public sealed record FixedUser(string? Name) : ICurrentUser;

[CollectionDefinition("db")] public sealed class DbCollection : ICollectionFixture<SqlServerFixture>;

[Collection("db")]
public sealed class ClaimCommandsTests(SqlServerFixture fx) : IAsyncLifetime
{
    public Task InitializeAsync() => fx.ResetAndSeedAsync();
    public Task DisposeAsync() => Task.CompletedTask;

    [Fact]
    public async Task Approve_with_stale_version_returns_conflict()
    {
        byte[] version;
        await using (var read = fx.CreateContext())
            version = (await new ClaimQueries(read).GetAsync(1002, default))!.RowVersion;

        await using (var first = fx.CreateContext())
            Assert.Equal(CommandStatus.Ok, (await new ClaimCommands(first, TimeProvider.System).ApproveAsync(1002, 100000m, version, default)).Status);

        await using var second = fx.CreateContext();
        var result = await new ClaimCommands(second, TimeProvider.System).ApproveAsync(1002, 90000m, version, default);
        Assert.Equal(CommandStatus.Conflict, result.Status);
    }

    [Fact]
    public async Task Settle_writes_payment_outbox_and_audit_atomically()
    {
        await using (var db = fx.CreateContext())
            Assert.Equal(CommandStatus.Ok, (await new ClaimCommands(db, TimeProvider.System).SettleAsync(1003, default)).Status);

        await using var verify = fx.CreateContext();
        Assert.Equal(30000m, await verify.Payments.Where(p => p.ClaimId == 1003).SumAsync(p => p.Amount));
        Assert.Equal(1, await verify.OutboxMessages.CountAsync());
        Assert.True(await verify.AuditLogs.AnyAsync(a => a.TableName == "Claims" && a.KeyValues.Contains("1003")));
    }

    [Fact]
    public async Task Soft_deleted_claims_disappear_from_search()
    {
        await using (var db = fx.CreateContext())
            await new ClaimCommands(db, TimeProvider.System).DeleteAsync(1007, default);

        await using var q = fx.CreateContext();
        var pending = await new ClaimQueries(q).SearchAsync(new ClaimSearch(Status: ClaimStatus.Pending), default);
        Assert.Equal(new[] { 1002 }, pending.Items.Select(i => i.ClaimId));
    }
}
```

See the Testing with EF Core page for the fixture details and API-level tests with `WebApplicationFactory`.

## 12. Milestone 12: Wiring into a Minimal Web API

```csharp
namespace ClaimsData.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddClaimsData(this IServiceCollection services, IConfiguration config)
    {
        services.AddHttpContextAccessor();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<ICurrentUser, HttpCurrentUser>();
        services.AddSingleton<AuditInterceptor>();

        services.AddDbContextPool<ClaimsDbContext>((sp, o) => o
            .UseSqlServer(config.GetConnectionString("TechNotesDb"), sql =>
            {
                sql.EnableRetryOnFailure(maxRetryCount: 3);
                sql.CommandTimeout(30);
            })
            .AddInterceptors(sp.GetRequiredService<AuditInterceptor>())
            .UseSeeding((ctx, _) => SeedData.Seed((ClaimsDbContext)ctx))
            .UseAsyncSeeding((ctx, _, ct) => SeedData.SeedAsync((ClaimsDbContext)ctx, ct)));

        services.AddScoped<ClaimQueries>();
        services.AddScoped<ClaimCommands>();
        services.AddScoped<ClaimReports>();
        return services;
    }
}
```

```csharp
// ClaimsData.Api/Program.cs
using ClaimsData.Infrastructure;
using ClaimsData.Infrastructure.Commands;
using ClaimsData.Infrastructure.Persistence;
using ClaimsData.Infrastructure.Queries;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddClaimsData(builder.Configuration);
builder.Services.AddHealthChecks().AddDbContextCheck<ClaimsDbContext>("sql");
builder.Services.AddProblemDetails();

var app = builder.Build();

if (app.Environment.IsDevelopment())
{
    await using var scope = app.Services.CreateAsyncScope();
    await scope.ServiceProvider.GetRequiredService<ClaimsDbContext>().Database.MigrateAsync();   // dev only; prod uses the bundle
}

app.MapHealthChecks("/health");

var claims = app.MapGroup("/api/claims");

claims.MapGet("/", (ClaimStatus? status, int? hospitalId, string? patient, int page, int pageSize,
                    ClaimQueries q, CancellationToken ct) =>
    q.SearchAsync(new ClaimSearch(status, hospitalId, patient, Page: page == 0 ? 1 : page,
                                  PageSize: pageSize == 0 ? 20 : pageSize), ct));

claims.MapGet("/{id:int}", async (int id, ClaimQueries q, HttpContext http, CancellationToken ct) =>
{
    var claim = await q.GetAsync(id, ct);
    if (claim is null) return Results.NotFound();
    http.Response.Headers.ETag = $"\"{Convert.ToBase64String(claim.RowVersion)}\"";
    return Results.Ok(claim);
});

claims.MapPost("/{id:int}/approve", async (int id, ApproveRequest body, HttpRequest req, ClaimCommands c, CancellationToken ct) =>
{
    if (req.Headers.IfMatch.FirstOrDefault() is not { } etag)
        return Results.Problem(statusCode: 428, title: "If-Match header required");
    var result = await c.ApproveAsync(id, body.ApprovedAmount, Convert.FromBase64String(etag.Trim('"')), ct);
    return ToHttp(result);
});

claims.MapPost("/{id:int}/settle", async (int id, ClaimCommands c, CancellationToken ct) => ToHttp(await c.SettleAsync(id, ct)));
claims.MapDelete("/{id:int}", async (int id, ClaimCommands c, CancellationToken ct) => ToHttp(await c.DeleteAsync(id, ct)));
app.MapGet("/api/reports/hospitals", (ClaimReports r, CancellationToken ct) => r.HospitalsAsync(ct));

app.Run();

static IResult ToHttp(CommandResult r) => r.Status switch
{
    CommandStatus.Ok       => Results.NoContent(),
    CommandStatus.NotFound => Results.NotFound(),
    CommandStatus.Conflict => Results.Problem(statusCode: 412, title: "Precondition failed", detail: r.Error),
    _                      => Results.Problem(statusCode: 400, title: "Invalid request", detail: r.Error)
};

public sealed record ApproveRequest(decimal ApprovedAmount);
public partial class Program;
```

```text
GET  /api/claims?status=Pending        -> 200 { items: [1007, 1002], total: 2, page: 1, pageSize: 20 }
GET  /api/claims/1002                  -> 200, ETag: "AAAAAAAAB9E="
POST /api/claims/1002/approve          If-Match: "AAAAAAAAB9E="  { "approvedAmount": 100000 }  -> 204
POST /api/claims/1002/approve          (same stale ETag)                                     -> 412
POST /api/claims/1003/settle           -> 204
GET  /health                           -> 200 Healthy
```

(ETag values are illustrative.) With pooling, remember the context instance is reused: never store request data on it. See the Web API section's EF Core pages for controllers, validation and error handling around these services.

## 13. Milestones to Pages

| Milestone | Topic | Pages to revise |
| --- | --- | --- |
| 1 | Solution layout | Repository, Unit of Work & Clean Architecture with EF Core; Setup & Your First DbContext |
| 2 | Entities with behaviour, value objects | Owned Types, Complex Types & Value Objects; Conventions, Data Annotations & Fluent API |
| 3 | DbContext, configurations, conventions, rowversion, soft delete | Keys & Value Generation; Properties & Column Mapping; Relationships: One-to-Many & One-to-One; Value Converters & JSON Columns; Global Query Filters, Soft Delete & Multi-Tenancy |
| 4 | Migrations, script, bundle | Migrations in Depth; Migrations in Teams & Production |
| 5 | Seeding | Seeding Data |
| 6 | Query services | LINQ Queries Basics; Loading Related Data; Projections & DTOs; Pagination & Dynamic Queries |
| 7 | Commands, transactions, concurrency | Change Tracking in Depth; Saving Data: Add, Update & Delete; Transactions; Concurrency Handling |
| 8 | Auditing | Interceptors, Events & Auditing |
| 9 | Dapper report | EF Core vs Dapper Side by Side; Raw SQL, Views, Stored Procedures & Functions |
| 10 | Performance pass | Performance Tuning |
| 11 | Integration tests | Testing with EF Core |
| 12 | Web API wiring, pooling, health check | DbContext Lifetime & Configuration |

## 14. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Keep business rules on entities (`Approve`, `Reject`, `Settle`) with private setters; EF Core maps private constructors, setters and backing fields.
- Value objects map as complex types (EF Core 8+) with `HasColumnName` to fit existing columns.
- Put model-wide rules in `ConfigureConventions` (decimal precision, varchar strings, enums as strings) and per-entity rules in `IEntityTypeConfiguration<T>` classes.
- `rowversion` + `OriginalValue` from the client's ETag gives end-to-end optimistic concurrency.
- Soft delete via a query filter; raw SQL and Dapper must apply the filter themselves.
- Ship migrations as an idempotent script or a bundle from CI; seed with `UseSeeding`/`UseAsyncSeeding` (EF Core 9+).
- Queries: no-tracking projections, dynamic filters, stable ordering, bounded pages; commands: load, call domain method, save.
- Explicit transactions inside the execution strategy when several saves must be atomic.
- A singleton `SaveChangesInterceptor` writes audit rows and works with pooling.
- Test against real SQL Server (Testcontainers + Respawn); wire with `AddDbContextPool` and a DbContext health check.

**Cheat sheet**

```csharp
configurationBuilder.Properties<decimal>().HavePrecision(12, 2);
configurationBuilder.Properties<string>().AreUnicode(false).HaveMaxLength(50);
configurationBuilder.Properties<ClaimStatus>().HaveConversion<string>().HaveMaxLength(10);
modelBuilder.HasSequence<int>("ClaimIds").StartsAt(1008);
b.Property(c => c.ClaimId).HasDefaultValueSql("NEXT VALUE FOR [dbo].[ClaimIds]");
b.Property(c => c.RowVersion).IsRowVersion();
b.HasQueryFilter(c => !c.IsDeleted);
b.ComplexProperty(p => p.Period, cp => cp.Property(x => x.Start).HasColumnName("StartDate"));
b.Navigation(c => c.Payments).UsePropertyAccessMode(PropertyAccessMode.Field);

db.Entry(claim).Property(c => c.RowVersion).OriginalValue = expectedVersion;
await db.Database.CreateExecutionStrategy().ExecuteAsync(async () => { await using var tx = await db.Database.BeginTransactionAsync(ct); /* ... */ await tx.CommitAsync(ct); });

services.AddDbContextPool<ClaimsDbContext>((sp, o) => o.UseSqlServer(cs)
    .AddInterceptors(sp.GetRequiredService<AuditInterceptor>())
    .UseAsyncSeeding((ctx, _, ct) => SeedData.SeedAsync((ClaimsDbContext)ctx, ct)));
services.AddHealthChecks().AddDbContextCheck<ClaimsDbContext>();
// dotnet ef migrations add InitialCreate --project src/ClaimsData.Infrastructure --startup-project src/ClaimsData.Api
// dotnet ef migrations script --idempotent  |  dotnet ef migrations bundle --self-contained
```

**Checklist**

- [ ] Create the four projects with inward-pointing references
- [ ] Implement `Claim.Approve`, `Reject`, `Settle` and unit test the rules
- [ ] Write `ClaimsDbContext` with conventions, a sequence and configurations
- [ ] Generate the initial migration, an idempotent script and a bundle
- [ ] Seed TechNotesDb with `UseAsyncSeeding` and check 7 claims totalling 605,000
- [ ] Build the paged, filtered search with projections
- [ ] Return 412 for a stale ETag on approve
- [ ] Settle a claim with payment and outbox in one transaction
- [ ] See audit rows for every change
- [ ] Run the integration tests against a Testcontainers SQL Server

**Interview questions (short answers)**

1. **How does EF Core create entities with private setters and no public constructor?** It uses a private parameterless (or matching) constructor and sets properties or backing fields directly.
2. **Why put rules like `Approve` on the entity?** The aggregate protects its invariants wherever it is used; services stay thin.
3. **How do you map a value object onto existing columns?** `ComplexProperty` (EF Core 8+) with `HasColumnName` per property.
4. **What does `ConfigureConventions` give you?** Model-wide defaults such as decimal precision, string unicode/length and enum conversions.
5. **How does the ETag flow implement optimistic concurrency?** The client sends the rowversion it read; EF uses it as the original value in the UPDATE's WHERE clause and throws on zero rows.
6. **Why wrap the settle transaction in an execution strategy?** Retrying strategies require user-initiated transactions to run inside them so the whole unit can be retried.
7. **Why two `SaveChanges` calls in one transaction in `SettleAsync`?** The outbox message needs the database-generated `PaymentId`, known only after the first save.
8. **How is soft delete implemented?** An `IsDeleted` column, a domain method to set it, and `HasQueryFilter(c => !c.IsDeleted)`.
9. **Where do you write audit rows?** In a `SaveChangesInterceptor` that inspects the change tracker before saving.
10. **Why must the Dapper report filter `IsDeleted` itself?** EF global query filters only apply to LINQ queries.
11. **Why `UseSeeding` and `UseAsyncSeeding` both?** EF tools call the sync version; the app's `MigrateAsync` calls the async one.
12. **How do you test this data layer?** Domain rules as unit tests; queries, commands and migrations against SQL Server in Testcontainers with Respawn resets.
