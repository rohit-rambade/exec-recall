# Conventions, Data Annotations & Fluent API

How EF Core builds its model: the conventions it applies by default, data annotations on entity classes, the Fluent API in `OnModelCreating` and `IEntityTypeConfiguration<T>` classes, which one wins, model-wide defaults with `ConfigureConventions`, inspecting the result, and the complete configuration of the `TechNotesDb` model.

## 1. How EF Core Discovers the Model

The first time a context type is used, EF Core builds a model in three layers, each able to override the one before:

```mermaid
flowchart LR
    A["1. Conventions<br/>(built-in rules)"] --> B["2. Pre-convention config<br/>ConfigureConventions"]
    B --> C["3. Data annotations<br/>[Key], [MaxLength]..."]
    C --> D["4. Fluent API<br/>OnModelCreating"]
    D --> M["Final model<br/>(cached per context type)"]
```

(Pre-convention configuration is applied before the conventions run, but conventions do not override it, so in effect it sits between conventions and annotations.)

**Which types become entities**

- Every type exposed as a `DbSet<T>` property on the context.
- Every type registered in `OnModelCreating` (`modelBuilder.Entity<T>()`).
- Every type **reachable** through navigation properties of those types, recursively. `Department` would be in the model even without a `DbSet<Department>`, because `Employee.Department` points to it.
- Excluded: types marked `[NotMapped]` or `modelBuilder.Ignore<T>()`.

**Main conventions**

| Area | Convention | TechNotesDb result |
| --- | --- | --- |
| Table name | `DbSet` property name; otherwise the class name | `Claims`, `Policies`, `Employees` |
| Column name | Property name | `ClaimDate`, `ApprovedAmount` |
| Properties | Public properties with a getter and setter (or init) of a mappable type | All scalar properties |
| Primary key | Property named `Id` or `<TypeName>Id` | `ClaimId`, `PolicyId`, `PatientId`, `HospitalId` found; **`DeptId` and `EmpId` not found** |
| Key generation | Integer/GUID single-column keys are generated (`int` -> `IDENTITY`) | Wrong for `TechNotesDb`; needs `ValueGeneratedNever()` |
| Foreign key | `<navigation>Id`, `<navigation><PK>`, `<principalType>Id`, `<principalType><PK>` | `Claim.PolicyId`, `Policy.PatientId`, `Employee.ManagerId` found; `Employee.DeptId` **not** found (navigation is `Department`, key is `DeptId`) |
| Relationship pairing | A reference and a collection between two types are paired as inverse navigations | `Claim.Policy` / `Policy.Claims` |
| Required relationship | Non-nullable FK (`int`) = required, cascade delete; nullable FK (`int?`) = optional | `Claim -> Policy` required; `Employee -> Department` optional |
| Nullability (NRTs on) | `string` = `NOT NULL`, `string?` = `NULL`; value types by `?` | `Email` nullable, `Name` required |
| Strings | `nvarchar(max)` (or `nvarchar(450)` if part of a key or index) | Wrong for `varchar(50)` columns |
| Decimals | `decimal(18,2)` plus a warning | Wrong for `decimal(10,2)` / `(12,2)` |
| Enums | Stored as the underlying `int` | Wrong for `Status varchar(10)` |
| `DateOnly` | `date` (EF Core 8+) | Correct |
| Indexes | One on every foreign key | `IX_Claims_PolicyId`, `IX_Claims_HospitalId` |

**What a missed FK looks like.** With no configuration, `Employee.DeptId` is a plain `int?` column and EF invents a **shadow** FK property `DepartmentDeptId` for the `Department` navigation. Queries then join on a column that does not exist in `TechNotesDb` (*Invalid column name 'DepartmentDeptId'*). The fix is an explicit `HasForeignKey(e => e.DeptId)` or `[ForeignKey(nameof(DeptId))]`.

**Nullable reference types matter.** With `<Nullable>enable</Nullable>`, `public string Name` is required and `public string? Email` is optional. Without NRTs, every `string` is nullable unless configured. The `required` C# keyword affects object initialisers only; EF reads the NRT annotation.

## 2. Data Annotations

Attributes on the entity class from `System.ComponentModel.DataAnnotations`, `...DataAnnotations.Schema` and `Microsoft.EntityFrameworkCore`.

```csharp
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

[Table("Employees")]
[Index(nameof(Email), IsUnique = true, Name = "UX_Employees_Email")]
public class Employee
{
    [Key]
    [DatabaseGenerated(DatabaseGeneratedOption.None)]   // = ValueGeneratedNever()
    public int EmpId { get; set; }

    [Required]                                           // redundant with NRTs, harmless
    [MaxLength(50)]
    [Unicode(false)]                                     // varchar instead of nvarchar (EF Core 6+)
    public required string Name { get; set; }

    [ForeignKey(nameof(Department))]
    public int? DeptId { get; set; }
    public Department? Department { get; set; }

    public int? ManagerId { get; set; }
    [ForeignKey(nameof(ManagerId))]
    [InverseProperty(nameof(Reports))]
    public Employee? Manager { get; set; }
    public List<Employee> Reports { get; set; } = [];

    [Precision(10, 2)]                                   // EF Core 6+
    public decimal Salary { get; set; }

    [Column("HireDate", TypeName = "date")]
    public DateOnly HireDate { get; set; }

    [StringLength(100)]
    [Unicode(false)]
    public string? Email { get; set; }

    [NotMapped]                                          // computed in C#, no column
    public int YearsOfService => DateTime.Today.Year - HireDate.Year;
}
```

| Attribute | Namespace | Effect |
| --- | --- | --- |
| `[Key]` | DataAnnotations | Primary key |
| `[PrimaryKey(nameof(A), nameof(B))]` (class, 7+) | EF Core | Composite primary key |
| `[Required]` | DataAnnotations | `NOT NULL` (and MVC validation) |
| `[MaxLength(n)]`, `[StringLength(n)]` | DataAnnotations | Column length |
| `[Unicode(false)]` | EF Core | `varchar` instead of `nvarchar` |
| `[Precision(p, s)]` | EF Core | `decimal(p,s)` |
| `[Column("name", TypeName = "...")]` | Schema | Column name / exact store type |
| `[Table("name", Schema = "dbo")]` | Schema | Table name and schema |
| `[Index(nameof(...), IsUnique = true)]` (class) | EF Core | Index (there is no `[Index]` on a property) |
| `[NotMapped]` | Schema | Exclude a property or type |
| `[DatabaseGenerated(None / Identity / Computed)]` | Schema | Value generation |
| `[ForeignKey]`, `[InverseProperty]` | Schema | Relationship configuration |
| `[Timestamp]`, `[ConcurrencyCheck]` | DataAnnotations | Concurrency tokens (see the Concurrency Handling page) |
| `[Owned]`, `[ComplexType]` (8+) | EF Core / Schema | Owned / complex types |
| `[DeleteBehavior(...)]` (8+) | EF Core | Delete behaviour on a navigation |
| `[EntityTypeConfiguration(typeof(...))]` (6+) | EF Core | Points the entity at its configuration class |

**Pros:** visible next to the property; `[Required]`/`[MaxLength]` also drive ASP.NET Core validation. **Cons:** couples domain classes to persistence; cannot express everything (cascade rules in older versions, value converters, check constraints, seed data, table splitting, filters).

## 3. The Fluent API

Configuration in code, in `OnModelCreating`. It can do everything annotations can, plus the rest.

```csharp
protected override void OnModelCreating(ModelBuilder modelBuilder)
{
    modelBuilder.Entity<Claim>(b =>
    {
        b.ToTable("Claims");
        b.HasKey(c => c.ClaimId);
        b.Property(c => c.ClaimId).ValueGeneratedNever();
        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10).IsUnicode(false);
        b.HasOne(c => c.Hospital).WithMany(h => h.Claims)
         .HasForeignKey(c => c.HospitalId)
         .OnDelete(DeleteBehavior.Restrict);
    });
}
```

Only the Fluent API can configure: value converters, `HasData` seeding, check constraints, query filters, table splitting / entity splitting, sequences, `HasDefaultValueSql`, computed columns, keyless entity types mapped to views (`ToView`), owned collections and JSON mapping (`ToJson`), and model-wide settings (`HasDefaultSchema`).

**`IEntityTypeConfiguration<T>`: one class per entity.** A single `OnModelCreating` with 30 entities becomes unreadable. Split it:

```csharp
public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b) { /* ... */ }
}

protected override void OnModelCreating(ModelBuilder modelBuilder)
{
    // Finds every non-abstract IEntityTypeConfiguration<T> with a parameterless constructor
    modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);

    // or explicitly, one by one
    // modelBuilder.ApplyConfiguration(new ClaimConfiguration());
}
```

If two contexts live in one assembly, `ApplyConfigurationsFromAssembly` picks up all configurations for both; use the overload with a predicate (`t => t.Namespace == "ClaimsData.Configurations"`) or apply them explicitly.

## 4. Precedence

**Fluent API > data annotations > pre-convention configuration > conventions.**

```csharp
public class Hospital
{
    [MaxLength(100)]                             // annotation says 100
    public required string Name { get; set; }
}

// ConfigureConventions: all strings 200
configurationBuilder.Properties<string>().HaveMaxLength(200);

// Fluent API: 50
modelBuilder.Entity<Hospital>().Property(h => h.Name).HasMaxLength(50);

// Final model: Name is varchar(50)  (Fluent wins)
// City (no annotation, no fluent): 200 from ConfigureConventions, not nvarchar(max)
```

If configuration seems to be ignored, check for a higher-precedence setting elsewhere, or for two configuration classes for the same entity.

## 5. Pre-Convention Configuration: ConfigureConventions

`ConfigureConventions` (EF Core 6+) sets defaults for **every property of a CLR type** before the conventions run. Ideal for "all decimals are (12,2)", "all strings are varchar", "all enums are text".

```csharp
protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
{
    configurationBuilder.Properties<decimal>().HavePrecision(12, 2);   // overridden for Salary below
    configurationBuilder.Properties<string>().AreUnicode(false).HaveMaxLength(50);
    configurationBuilder.Properties<Enum>().HaveConversion<string>();  // every enum stored as text
    configurationBuilder.Properties<DateOnly>().HaveColumnType("date");

    // Custom value types: e.g. a Money struct with its own converter
    // configurationBuilder.Properties<Money>().HaveConversion<MoneyConverter>();
}
```

- Specific settings (`HasMaxLength(100)` on `Email`, `HasPrecision(10, 2)` on `Salary`) still override these defaults.
- `Properties<Enum>()` matches every enum type; with `HaveConversion<string>()` you can still add `HasMaxLength(10)` per property.
- `configurationBuilder.IgnoreAny<AuditInfo>()` ignores a type everywhere.
- `DefaultTypeMapping<T>()` sets the mapping used when a type appears in queries (for example in `SqlQuery<T>` scalars) without being a mapped property.

## 6. Custom Conventions (Briefly)

EF Core 7+ lets you add, remove or replace the convention classes themselves:

```csharp
protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
{
    // Remove a built-in convention: no automatic index on every foreign key
    configurationBuilder.Conventions.Remove(typeof(ForeignKeyIndexConvention));

    // Add your own
    configurationBuilder.Conventions.Add(_ => new KeysNeverGeneratedConvention());
}

// Every single-column int key: ValueGeneratedNever (matches TechNotesDb)
public class KeysNeverGeneratedConvention : IModelFinalizingConvention
{
    public void ProcessModelFinalizing(IConventionModelBuilder modelBuilder,
                                       IConventionContext<IConventionModelBuilder> context)
    {
        foreach (var entityType in modelBuilder.Metadata.GetEntityTypes())
        {
            var key = entityType.FindPrimaryKey();
            if (key is { Properties.Count: 1 } && key.Properties[0].ClrType == typeof(int))
                key.Properties[0].Builder.ValueGenerated(ValueGenerated.Never);
        }
    }
}
```

Use custom conventions sparingly: they are powerful but less discoverable than explicit configuration. Explicit `ValueGeneratedNever()` per key (as below) is clearer for six entities.

## 7. Inspecting the Model

Always check what EF actually built, especially after relying on conventions.

```csharp
using Microsoft.EntityFrameworkCore.Infrastructure;   // ToDebugString

await using var db = new ClaimsDbContext(options);
Console.WriteLine(db.Model.ToDebugString(MetadataDebugStringOptions.ShortDefault));

// Store-level details: column names and types
var claimType = db.Model.FindEntityType(typeof(Claim))!;
foreach (var p in claimType.GetProperties())
    Console.WriteLine($"{p.Name,-15} {p.GetColumnType(),-14} nullable={p.IsColumnNullable()}");
```

```text
Model:
  EntityType: Claim
    Properties:
      ClaimId (int) Required PK AfterSave:Throw ValueGenerated.Never
      Amount (decimal) Required
      ApprovedAmount (decimal?)
      ClaimDate (DateOnly) Required
      HospitalId (int) Required FK Index
      PolicyId (int) Required FK Index
      Status (ClaimStatus) Required MaxLength(10) Ansi
    Navigations:
      Hospital (Hospital) ToPrincipal Hospital Inverse: Claims
      Policy (Policy) ToPrincipal Policy Inverse: Claims
    Keys:
      ClaimId PK
    Foreign keys:
      Claim {'HospitalId'} -> Hospital {'HospitalId'} Required Restrict ToDependent: Claims ToPrincipal: Hospital
      Claim {'PolicyId'} -> Policy {'PolicyId'} Required Restrict ToDependent: Claims ToPrincipal: Policy
    Indexes:
      HospitalId
      PolicyId
  ...
(abridged; exact format varies by version)

ClaimId         int            nullable=False
Amount          decimal(12,2)  nullable=False
ApprovedAmount  decimal(12,2)  nullable=True
ClaimDate       date           nullable=False
HospitalId      int            nullable=False
PolicyId        int            nullable=False
Status          varchar(10)    nullable=False
```

Other ways to inspect:

```csharp
string ddl = db.Database.GenerateCreateScript();   // full CREATE TABLE script for the model
```

```bash
dotnet ef dbcontext info -p ClaimsData -s ClaimsData.Playground
dotnet ef migrations add Check -p ClaimsData -s ClaimsData.Playground   # read the generated migration, then remove it
dotnet ef migrations remove -p ClaimsData -s ClaimsData.Playground
```

Comparing `GenerateCreateScript()` with the Sample Database page's `CREATE TABLE` script is the quickest way to prove the model matches `TechNotesDb`.

## 8. Full Configuration of the Shared Model

This is the configuration every page in this section uses. It maps exactly onto the SQL script: explicit keys (not identity), `varchar` lengths, decimal precision, `Status` as text, check constraints, unique indexes, and no cascade deletes.

```csharp
// ClaimsData/ClaimsDbContext.cs
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options)
{
    public DbSet<Department> Departments => Set<Department>();
    public DbSet<Employee>   Employees   => Set<Employee>();
    public DbSet<Patient>    Patients    => Set<Patient>();
    public DbSet<Policy>     Policies    => Set<Policy>();
    public DbSet<Hospital>   Hospitals   => Set<Hospital>();
    public DbSet<Claim>      Claims      => Set<Claim>();

    protected override void ConfigureConventions(ModelConfigurationBuilder cb)
    {
        cb.Properties<string>().AreUnicode(false).HaveMaxLength(50);   // VARCHAR(50) default
        cb.Properties<decimal>().HavePrecision(12, 2);                 // DECIMAL(12,2) default
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder) =>
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
}
```

```csharp
// ClaimsData/Configurations/*.cs
using ClaimsData.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace ClaimsData.Configurations;

public class DepartmentConfiguration : IEntityTypeConfiguration<Department>
{
    public void Configure(EntityTypeBuilder<Department> b)
    {
        b.ToTable("Departments");
        b.HasKey(d => d.DeptId);                                   // not found by convention
        b.Property(d => d.DeptId).ValueGeneratedNever();
        b.Property(d => d.Name).HasMaxLength(50);
        b.Property(d => d.City).HasMaxLength(50);
        b.HasIndex(d => d.Name).IsUnique();                        // Name VARCHAR(50) UNIQUE
    }
}

public class EmployeeConfiguration : IEntityTypeConfiguration<Employee>
{
    public void Configure(EntityTypeBuilder<Employee> b)
    {
        b.ToTable("Employees", t => t.HasCheckConstraint("CK_Employees_Salary", "Salary > 0"));
        b.HasKey(e => e.EmpId);
        b.Property(e => e.EmpId).ValueGeneratedNever();
        b.Property(e => e.Name).HasMaxLength(50);
        b.Property(e => e.Salary).HasPrecision(10, 2);             // overrides the (12,2) default
        b.Property(e => e.Email).HasMaxLength(100);                // overrides the 50 default

        b.HasOne(e => e.Department)                                 // optional: DeptId is int?
         .WithMany(d => d.Employees)
         .HasForeignKey(e => e.DeptId)                              // convention would miss this
         .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(e => e.Manager)                                    // self-reference
         .WithMany(m => m.Reports)
         .HasForeignKey(e => e.ManagerId)
         .OnDelete(DeleteBehavior.Restrict);                        // SQL Server rejects cascade cycles
    }
}

public class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> b)
    {
        b.ToTable("Patients", t => t.HasCheckConstraint("CK_Patients_Gender", "Gender IN ('M', 'F')"));
        b.HasKey(p => p.PatientId);
        b.Property(p => p.PatientId).ValueGeneratedNever();
        b.Property(p => p.Name).HasMaxLength(50);
        b.Property(p => p.Gender).HasColumnType("char(1)");         // C# char -> CHAR(1), not NCHAR(1)
        b.Property(p => p.City).HasMaxLength(50);
    }
}

public class PolicyConfiguration : IEntityTypeConfiguration<Policy>
{
    public void Configure(EntityTypeBuilder<Policy> b)
    {
        b.ToTable("Policies", t => t.HasCheckConstraint("CK_Policies_Dates", "EndDate > StartDate"));
        b.HasKey(p => p.PolicyId);
        b.Property(p => p.PolicyId).ValueGeneratedNever();
        b.Property(p => p.PolicyNo).HasMaxLength(20);
        b.HasIndex(p => p.PolicyNo).IsUnique();
        b.Property(p => p.SumInsured).HasPrecision(12, 2);

        b.HasOne(p => p.Patient)
         .WithMany(pt => pt.Policies)
         .HasForeignKey(p => p.PatientId)
         .OnDelete(DeleteBehavior.Restrict);
    }
}

public class HospitalConfiguration : IEntityTypeConfiguration<Hospital>
{
    public void Configure(EntityTypeBuilder<Hospital> b)
    {
        b.ToTable("Hospitals");
        b.HasKey(h => h.HospitalId);
        b.Property(h => h.HospitalId).ValueGeneratedNever();
        b.Property(h => h.Name).HasMaxLength(50);
        b.Property(h => h.City).HasMaxLength(50);
    }
}

public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.ToTable("Claims", t => t.HasCheckConstraint(
            "CK_Claims_Status", "Status IN ('Pending', 'Approved', 'Rejected', 'Settled')"));
        b.HasKey(c => c.ClaimId);
        b.Property(c => c.ClaimId).ValueGeneratedNever();
        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);
        b.Property(c => c.Status)
         .HasConversion<string>()                                  // 'Pending', not 0
         .HasMaxLength(10)
         .IsUnicode(false);                                        // enum, so the string default does not apply

        b.HasOne(c => c.Policy)
         .WithMany(p => p.Claims)
         .HasForeignKey(c => c.PolicyId)
         .OnDelete(DeleteBehavior.Restrict);

        b.HasOne(c => c.Hospital)
         .WithMany(h => h.Claims)
         .HasForeignKey(c => c.HospitalId)
         .OnDelete(DeleteBehavior.Restrict);
    }
}
```

**Checking it against the data**

```csharp
var depts = await db.Departments
    .OrderBy(d => d.DeptId)
    .Select(d => new { d.Name, Count = d.Employees.Count, Total = d.Employees.Sum(e => e.Salary) })
    .ToListAsync();
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [d].[Name],
       (SELECT COUNT(*) FROM [Employees] AS [e] WHERE [d].[DeptId] = [e].[DeptId]) AS [Count],
       (SELECT COALESCE(SUM([e0].[Salary]), 0.0) FROM [Employees] AS [e0] WHERE [d].[DeptId] = [e0].[DeptId]) AS [Total]
FROM [Departments] AS [d]
ORDER BY [d].[DeptId]
```

```text
IT       3  315000.00
HR       1   60000.00
Finance  2  164000.00
Claims   2  103000.00
Legal    0       0.00
```

Sahil (no department) is in no group; the total over departments is 642,000, plus Sahil's 40,000 gives the 682,000 company total. The join uses `DeptId`, proving the FK is mapped correctly.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The model comes from conventions, then pre-convention config, then annotations, then Fluent API; later layers win.
- Entities are `DbSet` types, types configured in `OnModelCreating`, and anything reachable through navigations.
- Key convention is `Id` / `<Type>Id`; `DeptId` and `EmpId` need `HasKey`. Int keys default to identity; `TechNotesDb` needs `ValueGeneratedNever()`.
- FK convention misses `DeptId` for a `Department` navigation and would create a shadow `DepartmentDeptId`; configure it.
- NRTs drive nullability: `string` required, `string?` optional.
- Defaults to fix: `nvarchar(max)` strings, `decimal(18,2)`, enums as `int`, cascade delete on required FKs.
- Use `IEntityTypeConfiguration<T>` + `ApplyConfigurationsFromAssembly` to keep configuration organised.
- `ConfigureConventions` sets model-wide defaults: decimal precision, string length/unicode, enums as strings.
- Verify with `Model.ToDebugString()` and `Database.GenerateCreateScript()`.

**Cheat sheet**

```csharp
// Annotations
[Table("Claims")] [Index(nameof(Status))] [PrimaryKey(nameof(A), nameof(B))]
[Key] [DatabaseGenerated(DatabaseGeneratedOption.None)] [Required] [MaxLength(50)] [Unicode(false)]
[Precision(12, 2)] [Column("Name", TypeName = "varchar(50)")] [NotMapped] [ForeignKey(nameof(DeptId))]

// Fluent API
b.ToTable("Claims", t => t.HasCheckConstraint("CK_Claims_Status", "Status IN (...)"));
b.HasKey(c => c.ClaimId);
b.Property(c => c.ClaimId).ValueGeneratedNever();
b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10).IsUnicode(false);
b.Property(c => c.Amount).HasPrecision(12, 2);
b.HasIndex(p => p.PolicyNo).IsUnique();
b.HasOne(c => c.Policy).WithMany(p => p.Claims).HasForeignKey(c => c.PolicyId).OnDelete(DeleteBehavior.Restrict);
b.Ignore(c => c.SomeComputedProperty);

// Organisation
modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);

// Model-wide defaults
protected override void ConfigureConventions(ModelConfigurationBuilder cb)
{
    cb.Properties<decimal>().HavePrecision(12, 2);
    cb.Properties<string>().AreUnicode(false).HaveMaxLength(50);
    cb.Properties<Enum>().HaveConversion<string>();
}

// Inspect
Console.WriteLine(db.Model.ToDebugString());
Console.WriteLine(db.Database.GenerateCreateScript());
```

**Checklist**

- [ ] List the key, FK, table-name and nullability conventions
- [ ] Explain why `DeptId` and `EmpId` are not discovered as keys
- [ ] Reproduce the shadow `DepartmentDeptId` column, then fix it with `HasForeignKey`
- [ ] Configure one entity with annotations and the same entity with Fluent API
- [ ] Move all configuration into `IEntityTypeConfiguration<T>` classes
- [ ] Prove Fluent API wins over an annotation using `ToDebugString()`
- [ ] Add `ConfigureConventions` for decimals, strings and enums
- [ ] Compare `GenerateCreateScript()` with the Sample Database `CREATE TABLE` script
- [ ] Run the per-department salary query and match 315,000 / 60,000 / 164,000 / 103,000 / 0

**Interview questions (short answers)**

1. **How does EF Core decide which classes are entities?** `DbSet` properties, types configured in `OnModelCreating`, and types reachable through navigations, minus ignored types.
2. **What is the primary key convention?** A property named `Id` or `<TypeName>Id`; otherwise configure `[Key]`/`HasKey`.
3. **How are integer keys generated by default?** As identity columns on SQL Server; use `ValueGeneratedNever()` when you supply ids.
4. **How does EF find foreign keys?** By name patterns combining the navigation or principal type name with `Id` or the principal key name; otherwise it creates a shadow FK.
5. **What is a shadow property?** A property in the EF model with no CLR property on the class, stored only in the change tracker (e.g. an inferred FK).
6. **How do nullable reference types affect the model?** `string` maps to `NOT NULL`, `string?` to `NULL`.
7. **Data annotations or Fluent API?** Fluent API can do everything and keeps entities clean; annotations are fine for simple cases and also drive validation. Many teams use Fluent API only.
8. **What is the precedence order?** Fluent API, then data annotations, then pre-convention configuration, then conventions.
9. **What is `IEntityTypeConfiguration<T>`?** A class holding one entity's Fluent API configuration; apply all with `ApplyConfigurationsFromAssembly`.
10. **What is `ConfigureConventions` for?** Model-wide defaults by CLR type, such as all decimals `(12,2)`, all strings `varchar(50)`, all enums as strings.
11. **What are EF's defaults for string, decimal and enum?** `nvarchar(max)`, `decimal(18,2)` with a warning, and the enum's underlying `int`.
12. **Which configurations are only possible in the Fluent API?** Value converters, seed data, check constraints, query filters, sequences, table/entity splitting, default SQL values.
13. **How do you inspect the model EF built?** `context.Model.ToDebugString()`, `FindEntityType(...)` metadata APIs, `Database.GenerateCreateScript()`, or a throwaway migration.
14. **Why `OnDelete(DeleteBehavior.Restrict)` for TechNotesDb?** Required FKs default to cascade; the existing database has no cascades, and SQL Server rejects cascade cycles on self-references.
15. **Can you write your own conventions?** Yes (EF Core 7+): implement convention interfaces such as `IModelFinalizingConvention` and add or remove them in `ConfigureConventions`.
