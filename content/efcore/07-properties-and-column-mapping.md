# Properties & Column Mapping

How EF Core turns C# properties into SQL Server columns: default type mapping, lengths, Unicode, precision, nullability, dates, column names and order, shadow properties, backing fields, computed columns, defaults, ignored properties, comments and collation, ending with a configuration that reproduces the TechNotesDb schema exactly.

## 1. Default CLR to SQL Server Type Mapping

A public property with a getter and a setter (any access level on the setter) is mapped to a column by convention. Its SQL type comes from the CLR type:

| CLR type | SQL Server type (default) | Nullable? |
| --- | --- | --- |
| `int` / `long` / `short` / `byte` | `int` / `bigint` / `smallint` / `tinyint` | NOT NULL (`int?` gives NULL) |
| `bool` | `bit` | NOT NULL |
| `decimal` | `decimal(18,2)` **plus a warning** | NOT NULL |
| `double` / `float` | `float` / `real` | NOT NULL |
| `string` | `nvarchar(max)` (`nvarchar(450)` if it is a key or indexed) | Depends on nullable reference types |
| `string` + `HasMaxLength(50)` | `nvarchar(50)` | |
| `char` | one-character Unicode column (`nchar(1)`) | NOT NULL |
| `DateTime` | `datetime2` | NOT NULL |
| `DateTimeOffset` | `datetimeoffset` | NOT NULL |
| `DateOnly` / `TimeOnly` | `date` / `time` (EF Core 8+) | NOT NULL |
| `TimeSpan` | `time` | NOT NULL |
| `Guid` | `uniqueidentifier` | NOT NULL |
| `byte[]` | `varbinary(max)` | NULL |
| `enum` | underlying type (`int`) unless converted | NOT NULL |
| `List<int>`, `string[]` (primitive collections) | `nvarchar(max)` holding JSON (EF Core 8+) | |

**The two defaults that hurt with TechNotesDb**

- Strings become `nvarchar(max)`. TechNotesDb uses `VARCHAR(50)`, `VARCHAR(20)`, `VARCHAR(100)`.
- Decimals become `decimal(18,2)` with the warning *"No store type was specified for the decimal property 'Salary'... values will be silently truncated if they do not fit"*. TechNotesDb uses `DECIMAL(10,2)` and `DECIMAL(12,2)`.

## 2. Types, Lengths, Unicode and Precision

```csharp
modelBuilder.Entity<Employee>(b =>
{
    b.Property(e => e.Name)
     .HasMaxLength(50)          // length 50
     .IsUnicode(false);         // VARCHAR instead of NVARCHAR  -> varchar(50)

    b.Property(e => e.Salary)
     .HasPrecision(10, 2);      // decimal(10,2)

    b.Property(e => e.HireDate)
     .HasColumnType("date");    // explicit store type (already the default for DateOnly)
});
```

**`HasColumnType` vs the specific methods**: `HasColumnType("varchar(50)")` hard-codes a provider-specific type string. `HasMaxLength` + `IsUnicode` + `HasPrecision` say the same thing in a provider-neutral way and EF also uses them for parameter sizes. Prefer the specific methods; use `HasColumnType` for types without a dedicated method (`char(1)`, `money`, `smalldatetime`, `xml`).

**VARCHAR vs NVARCHAR**

| | `varchar(n)` (`IsUnicode(false)`) | `nvarchar(n)` (default) |
| --- | --- | --- |
| Storage | 1 byte per character (code page of the collation) | 2 bytes per character (UTF-16) |
| Hindi, Chinese, emoji | Lost as `?` unless a UTF-8 collation is used (SQL Server 2019+) | Stored correctly |
| Literal prefix in generated SQL | `'Pune'` | `N'Pune'` |
| TechNotesDb | Used everywhere | |

**Match parameter types to column types.** If the column is `varchar` but EF thinks it is `nvarchar`, it sends `nvarchar` parameters and SQL Server must convert the column side (`CONVERT_IMPLICIT`), which can turn an index seek into a scan. `IsUnicode(false)` fixes both the DDL and the parameter type.

**Configure once for the whole model** with pre-convention configuration (EF Core 6+):

```csharp
protected override void ConfigureConventions(ModelConfigurationBuilder configurationBuilder)
{
    configurationBuilder.Properties<string>().AreUnicode(false).HaveMaxLength(50);
    configurationBuilder.Properties<decimal>().HavePrecision(12, 2);
    configurationBuilder.Properties<DateOnly>().HaveColumnType("date");
}
// Per-property configuration in OnModelCreating still overrides these (e.g. Email -> 100).
```

**Data annotation equivalents**

| Fluent API | Attribute |
| --- | --- |
| `HasMaxLength(50)` | `[MaxLength(50)]` or `[StringLength(50)]` |
| `IsUnicode(false)` | `[Unicode(false)]` (EF Core 6+) |
| `HasPrecision(10, 2)` | `[Precision(10, 2)]` (EF Core 6+) |
| `HasColumnType("char(1)")` | `[Column(TypeName = "char(1)")]` |
| `HasColumnName("emp_name")` | `[Column("emp_name")]` |
| `IsRequired()` | `[Required]` |
| `Ignore(x => x.P)` | `[NotMapped]` |
| `HasComment("...")` | `[Comment("...")]` |

## 3. Required vs Optional and Nullable Reference Types

With nullable reference types enabled (`<Nullable>enable</Nullable>`, the default in new projects), EF reads nullability from the C# type:

```csharp
public class Employee
{
    public required string Name { get; set; }   // string  -> NOT NULL
    public string? Email { get; set; }          // string? -> NULL
    public int? DeptId { get; set; }            // int?    -> NULL
    public decimal Salary { get; set; }         // decimal -> NOT NULL
}
```

| C# declaration | Column | Notes |
| --- | --- | --- |
| `string Name` (NRT on) | NOT NULL | `required` makes the compiler force a value |
| `string? Email` | NULL | |
| `string Name` (NRT off) | NULL | Add `IsRequired()` / `[Required]` |
| `int` / `int?` | NOT NULL / NULL | Value types work the same either way |
| `IsRequired(false)` on `string` | NULL | Fluent API overrides the C# type |

**`required` vs `IsRequired()`**: `required` (C# 11) is a compile-time rule for object initialisers; EF only sees that the type is non-nullable. `IsRequired()` is the EF configuration. Both point the same way for `Name`.

**Navigation nullability** matters too: `Department? Department` makes the relationship optional, `Policy Policy = null!` makes it required (see the Relationships: One-to-Many & One-to-One page).

## 4. `char` Gender, Enums, `DateOnly` and `TimeOnly`

**Gender as `CHAR(1)`**

```csharp
modelBuilder.Entity<Patient>(b =>
{
    b.Property(p => p.Gender)
     .HasColumnType("char(1)");                // default would be a Unicode nchar(1)
    b.ToTable(t => t.HasCheckConstraint("CK_Patients_Gender", "Gender IN ('M', 'F')"));
});

var women = await db.Patients.Where(p => p.Gender == 'F').Select(p => p.Name).ToListAsync();
// Sunita Shah, Kavya Nair
```

If you prefer an enum in C# (`Gender.Male`), keep the column `char(1)` with a value converter: `HasConversion(g => g == Gender.Male ? 'M' : 'F', c => c == 'M' ? Gender.Male : Gender.Female)`. Value converters have their own page.

**Enum as text** (the shared model's `Status`):

```csharp
modelBuilder.Entity<Claim>().Property(c => c.Status)
    .HasConversion<string>()
    .HasMaxLength(10)
    .IsUnicode(false);                          // varchar(10): 'Pending', 'Settled'...
```

**`DateOnly` and `TimeOnly`** map natively to `date` and `time` on SQL Server from **EF Core 8**. Before that you needed `DateTime` or a community package. They also translate common members:

```csharp
var hiredIn2021 = await db.Employees
    .Where(e => e.HireDate.Year == 2021)
    .OrderBy(e => e.HireDate)
    .Select(e => e.Name)
    .ToListAsync();
// Amit (2021-01-10), Pooja (2021-09-30)
```

Generated SQL (SQL Server, simplified):

```sql
SELECT [e].[Name]
FROM [Employees] AS [e]
WHERE DATEPART(year, [e].[HireDate]) = 2021
ORDER BY [e].[HireDate];
```

`DATEPART` on the column is not index-friendly; a range is better: `e.HireDate >= new DateOnly(2021,1,1) && e.HireDate < new DateOnly(2022,1,1)`.

## 5. Column Names and Column Order

```csharp
modelBuilder.Entity<Employee>(b =>
{
    b.ToTable("Employees", "dbo");                     // table and schema
    b.Property(e => e.EmpId).HasColumnName("EmpId");   // property name = column name by default
    b.Property(e => e.HireDate).HasColumnName("HireDate").HasColumnOrder(6);
});
```

- Default column name = property name; default table name = the `DbSet` property name (`Employees`), or the class name if there is no `DbSet`.
- **Column order** (`HasColumnOrder`, `[Column(Order = n)]`, EF Core 6+) only affects `CREATE TABLE`. SQL Server cannot reorder existing columns, so a later `AddColumn` always appends.
- Default order in `CREATE TABLE`: key columns first, then the remaining properties roughly in declaration order (base class before derived, owned types after their owner).
- Snake-case or other naming schemes for every column: write a convention or use a community package (e.g. `EFCore.NamingConventions`) rather than hundreds of `HasColumnName` calls.

## 6. Shadow Properties

A **shadow property** exists in the EF model and the table but **not** in the C# class. Good for audit columns and FKs you do not want on the domain object.

```csharp
modelBuilder.Entity<Claim>(b =>
{
    b.Property<DateTime>("CreatedAt")
     .HasDefaultValueSql("SYSUTCDATETIME()");
    b.Property<string>("CreatedBy")
     .HasMaxLength(50).IsUnicode(false);
});
```

```sql
ALTER TABLE [Claims] ADD [CreatedAt] datetime2 NOT NULL DEFAULT (SYSUTCDATETIME());
ALTER TABLE [Claims] ADD [CreatedBy] varchar(50) NULL;
```

**Setting it** (through the change tracker, typically in a `SaveChanges` override):

```csharp
public override Task<int> SaveChangesAsync(CancellationToken ct = default)
{
    foreach (var entry in ChangeTracker.Entries<Claim>().Where(e => e.State == EntityState.Added))
    {
        entry.Property("CreatedAt").CurrentValue = DateTime.UtcNow;
        entry.Property("CreatedBy").CurrentValue = _currentUser.Name;
    }
    return base.SaveChangesAsync(ct);
}
```

**Querying it** with `EF.Property<T>`:

```csharp
var since = new DateTime(2025, 12, 1, 0, 0, 0, DateTimeKind.Utc);
var recent = await db.Claims
    .Where(c => EF.Property<DateTime>(c, "CreatedAt") >= since)
    .OrderByDescending(c => EF.Property<DateTime>(c, "CreatedAt"))
    .ToListAsync();
```

```sql
SELECT [c].[ClaimId], [c].[Amount], ...
FROM [Claims] AS [c]
WHERE [c].[CreatedAt] >= @since
ORDER BY [c].[CreatedAt] DESC;
```

**Convention-created shadow properties**: if `Claim` had a `Hospital` navigation but no `HospitalId` property, EF would create a shadow FK `HospitalId` automatically.

## 7. Backing Fields and Read-Only Properties

A **backing field** lets EF read and write a private field while your public property exposes a controlled API.

```csharp
public class Policy
{
    private DateOnly _endDate;                       // found by convention: _endDate, _EndDate, m_endDate

    public DateOnly StartDate { get; set; }
    public DateOnly EndDate
    {
        get => _endDate;
        set => _endDate = value > StartDate
            ? value
            : throw new ArgumentException("EndDate must be after StartDate");
    }
}
```

By default EF Core writes **to the field** when materialising (so the validation does not run while loading from the database) and uses the property elsewhere. Control it with:

```csharp
modelBuilder.Entity<Policy>().Property(p => p.EndDate)
    .HasField("_endDate")                                   // explicit field name
    .UsePropertyAccessMode(PropertyAccessMode.Field);       // always use the field
```

**Read-only property (getter only)**: not mapped by convention, because many getter-only properties are calculated (`public int Age => ...`). To persist one, map it explicitly; EF uses the compiler-generated backing field.

```csharp
public class Hospital
{
    public Hospital(string name, string city) { Name = name; City = city; }
    public int HospitalId { get; set; }
    public string Name { get; }                  // getter only
    public string City { get; }
}

modelBuilder.Entity<Hospital>(b =>
{
    b.Property(h => h.Name);                     // map it explicitly
    b.Property(h => h.City);
});
```

**Field-only property** (no public property at all):

```csharp
public class Claim { private string? _internalNotes; public void AddNote(string n) => _internalNotes += n; }

modelBuilder.Entity<Claim>().Property<string?>("_internalNotes")
    .HasColumnName("InternalNotes").HasMaxLength(500).IsUnicode(false);
```

**Collections**: expose `IReadOnlyCollection<Claim> Claims => _claims;` with a private `List<Claim> _claims` field; EF finds the field by convention for the navigation.

## 8. Computed Columns

```csharp
modelBuilder.Entity<Employee>()
    .Property<decimal>("AnnualSalary")                      // shadow, or a real property with private set
    .HasComputedColumnSql("[Salary] * 12");                 // not stored: computed when read

modelBuilder.Entity<Claim>()
    .Property(c => c.Shortfall)
    .HasComputedColumnSql("[Amount] - [ApprovedAmount]", stored: true);   // PERSISTED
```

```sql
[AnnualSalary] AS [Salary] * 12,
[Shortfall]    AS [Amount] - [ApprovedAmount] PERSISTED
```

| | Virtual (`stored: false`, default) | Stored (`stored: true`, `PERSISTED`) |
| --- | --- | --- |
| Storage | None; computed on every read | On disk; recomputed on write |
| Expression | Any valid expression | Must be deterministic |
| Read cost | CPU per read | None extra |
| Write cost | None | Extra on insert/update |
| Indexing | Possible if deterministic and precise | Possible (and common) |

EF marks computed properties `ValueGeneratedOnAddOrUpdate`: it never writes them and reads them back after each save. Annual salaries from the seed data: Anita 1,800,000; Rohit 1,080,000; Sahil 480,000.

## 9. Default Values

```csharp
b.Property(c => c.Status).HasDefaultValue(ClaimStatus.Pending);        // constant (converted to 'Pending')
b.Property<DateTime>("CreatedAt").HasDefaultValueSql("SYSUTCDATETIME()"); // SQL expression
```

```sql
[Status]    varchar(10) NOT NULL DEFAULT 'Pending',
[CreatedAt] datetime2   NOT NULL DEFAULT (SYSUTCDATETIME())
```

**Sentinel rule**: EF omits the column from the INSERT only when the property holds the CLR default (`0`, `null`, `false`, `default(DateTime)`, the first enum member). `ClaimStatus.Pending` *is* the first member (value 0), so a claim left at `Pending` lets the database default apply; any other status is sent. Defaults and value generation are covered in detail on the Keys & Value Generation page.

## 10. Ignoring Properties

```csharp
public class Patient
{
    ...
    public int AgeInYears => DateTime.Today.Year - DOB.Year;    // getter only: ignored by convention
    [NotMapped] public bool IsSelected { get; set; }            // UI state, not a column
}

modelBuilder.Entity<Patient>().Ignore(p => p.IsSelected);       // Fluent equivalent
modelBuilder.Ignore<SomeHelperType>();                          // ignore an entire type
```

Querying an ignored property in LINQ fails translation: `db.Patients.Where(p => p.AgeInYears > 30)` throws *"The LINQ expression ... could not be translated"*. Write the condition against mapped columns instead (`p.DOB < cutoff`).

## 11. Comments and Collation

```csharp
modelBuilder.Entity<Claim>(b =>
{
    b.ToTable(t => t.HasComment("Insurance claims raised against a policy"));
    b.Property(c => c.ApprovedAmount).HasComment("NULL while pending; 0 when rejected");
});

modelBuilder.UseCollation("SQL_Latin1_General_CP1_CI_AS");                // database default
modelBuilder.Entity<Employee>().Property(e => e.Email)
    .UseCollation("SQL_Latin1_General_CP1_CS_AS");                         // case-sensitive column
```

```sql
EXEC sp_addextendedproperty 'MS_Description', N'NULL while pending; 0 when rejected',
     'SCHEMA', N'dbo', 'TABLE', N'Claims', 'COLUMN', N'ApprovedAmount';

[Email] varchar(100) COLLATE SQL_Latin1_General_CP1_CS_AS NULL
```

**Per-query collation** without changing the column: `db.Employees.Where(e => EF.Functions.Collate(e.Name, "SQL_Latin1_General_CP1_CS_AS") == "rohit")` returns nothing (case-sensitive), while the default `CI` collation matches `Rohit`. Note that applying a different collation in a query usually prevents an index seek.

## 12. Mapping the Exact TechNotesDb Schema

Putting it together for `Employees`, `Patients`, `Policies` and `Claims` (the other tables follow the same pattern):

```csharp
public class EmployeeConfiguration : IEntityTypeConfiguration<Employee>
{
    public void Configure(EntityTypeBuilder<Employee> b)
    {
        b.ToTable("Employees", t => t.HasCheckConstraint("CK_Employees_Salary", "Salary > 0"));
        b.HasKey(e => e.EmpId);
        b.Property(e => e.EmpId).ValueGeneratedNever();
        b.Property(e => e.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(e => e.Salary).HasPrecision(10, 2);
        b.Property(e => e.HireDate);                                   // DateOnly -> date
        b.Property(e => e.Email).HasMaxLength(100).IsUnicode(false);   // string? -> NULL
        // DeptId / ManagerId relationships: see the Relationships: One-to-Many & One-to-One page
    }
}

public class PatientConfiguration : IEntityTypeConfiguration<Patient>
{
    public void Configure(EntityTypeBuilder<Patient> b)
    {
        b.ToTable("Patients", t => t.HasCheckConstraint("CK_Patients_Gender", "Gender IN ('M', 'F')"));
        b.Property(p => p.PatientId).ValueGeneratedNever();
        b.Property(p => p.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(p => p.Gender).HasColumnType("char(1)");
        b.Property(p => p.City).HasMaxLength(50).IsUnicode(false);
    }
}

public class PolicyConfiguration : IEntityTypeConfiguration<Policy>
{
    public void Configure(EntityTypeBuilder<Policy> b)
    {
        b.ToTable("Policies", t => t.HasCheckConstraint("CK_Policies_Dates", "EndDate > StartDate"));
        b.Property(p => p.PolicyId).ValueGeneratedNever();
        b.Property(p => p.PolicyNo).HasMaxLength(20).IsUnicode(false);
        b.HasIndex(p => p.PolicyNo).IsUnique();
        b.Property(p => p.SumInsured).HasPrecision(12, 2);
    }
}

public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        b.ToTable("Claims", t => t.HasCheckConstraint("CK_Claims_Status",
            "Status IN ('Pending', 'Approved', 'Rejected', 'Settled')"));
        b.Property(c => c.ClaimId).ValueGeneratedNever();
        b.Property(c => c.Amount).HasPrecision(12, 2);
        b.Property(c => c.ApprovedAmount).HasPrecision(12, 2);          // decimal? -> NULL
        b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10).IsUnicode(false);
    }
}

// ClaimsDbContext
protected override void OnModelCreating(ModelBuilder modelBuilder)
    => modelBuilder.ApplyConfigurationsFromAssembly(typeof(ClaimsDbContext).Assembly);
```

Generated SQL (SQL Server, simplified) from a migration:

```sql
CREATE TABLE [Employees] (
    [EmpId]     int           NOT NULL,
    [Name]      varchar(50)   NOT NULL,
    [DeptId]    int           NULL,
    [ManagerId] int           NULL,
    [Salary]    decimal(10,2) NOT NULL,
    [HireDate]  date          NOT NULL,
    [Email]     varchar(100)  NULL,
    CONSTRAINT [PK_Employees] PRIMARY KEY ([EmpId]),
    CONSTRAINT [CK_Employees_Salary] CHECK (Salary > 0),
    ...
);

CREATE TABLE [Claims] (
    [ClaimId]        int           NOT NULL,
    [PolicyId]       int           NOT NULL,
    [HospitalId]     int           NOT NULL,
    [ClaimDate]      date          NOT NULL,
    [Amount]         decimal(12,2) NOT NULL,
    [ApprovedAmount] decimal(12,2) NULL,
    [Status]         varchar(10)   NOT NULL,
    CONSTRAINT [PK_Claims] PRIMARY KEY ([ClaimId]),
    CONSTRAINT [CK_Claims_Status] CHECK (Status IN ('Pending', 'Approved', 'Rejected', 'Settled')),
    ...
);
```

**Verify the mapping** against the real database: scaffold it (`dotnet ef dbcontext scaffold ...`) into a scratch folder and compare, or run `dotnet ef migrations add Check` against a model that should match; an empty `Up()` means the model and the snapshot agree. `dotnet ef dbcontext script` prints the full `CREATE TABLE` script for the model.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Strings default to `nvarchar(max)` and decimals to `decimal(18,2)`; TechNotesDb needs explicit lengths, `IsUnicode(false)` and precision.
- Prefer `HasMaxLength`/`IsUnicode`/`HasPrecision` over raw `HasColumnType`; they also size parameters correctly.
- A `varchar` column queried with `nvarchar` parameters causes implicit conversions and can kill index seeks.
- Nullability follows nullable reference types and `?` on value types; `IsRequired` overrides.
- `DateOnly`/`TimeOnly` map to `date`/`time` natively on SQL Server from EF Core 8.
- Column order only affects new tables; SQL Server appends added columns.
- Shadow properties live in the model, not the class; access them with `Entry(x).Property("Name")` and `EF.Property<T>`.
- EF writes to backing fields when loading, so property setter validation does not run on materialisation.
- Getter-only properties are not mapped unless configured explicitly.
- Computed columns are never written by EF and are read back after save; `stored: true` means `PERSISTED`.
- `ConfigureConventions` (EF Core 6+) sets defaults for all properties of a type.

**Cheat sheet**

```csharp
b.Property(e => e.Name).HasMaxLength(50).IsUnicode(false);        // varchar(50)
b.Property(e => e.Salary).HasPrecision(10, 2);                     // decimal(10,2)
b.Property(p => p.Gender).HasColumnType("char(1)");               // char(1)
b.Property(e => e.Email).IsRequired(false);                        // NULL
b.Property(c => c.Status).HasConversion<string>().HasMaxLength(10);// enum as text
b.Property(e => e.HireDate).HasColumnName("HireDate").HasColumnOrder(6);
b.Property<DateTime>("CreatedAt").HasDefaultValueSql("SYSUTCDATETIME()"); // shadow
EF.Property<DateTime>(c, "CreatedAt")                              // query a shadow property
db.Entry(claim).Property("CreatedAt").CurrentValue = DateTime.UtcNow;
b.Property(p => p.EndDate).HasField("_endDate").UsePropertyAccessMode(PropertyAccessMode.Field);
b.Property(c => c.Shortfall).HasComputedColumnSql("[Amount] - [ApprovedAmount]", stored: true);
b.Ignore(p => p.IsSelected);                                       // or [NotMapped]
b.Property(c => c.ApprovedAmount).HasComment("NULL while pending");
b.Property(e => e.Email).UseCollation("SQL_Latin1_General_CP1_CS_AS");
configurationBuilder.Properties<string>().AreUnicode(false).HaveMaxLength(50); // ConfigureConventions
```

**Checklist**

- [ ] List the default SQL types for `string`, `decimal`, `DateOnly`, `bool`, `Guid`
- [ ] Map `Employees.Name` to `varchar(50)` and `Salary` to `decimal(10,2)`
- [ ] Explain VARCHAR vs NVARCHAR and the implicit-conversion problem
- [ ] Show how nullable reference types decide NULL / NOT NULL
- [ ] Map `Gender` to `char(1)` with a check constraint
- [ ] Add and query a `CreatedAt` shadow property
- [ ] Use a backing field with validation in the setter
- [ ] Add a stored computed column and explain when EF reads it
- [ ] Set model-wide defaults with `ConfigureConventions`
- [ ] Reproduce the TechNotesDb `CREATE TABLE` from the EF model

**Interview questions (short answers)**

1. **What does a `string` property map to by default on SQL Server?** `nvarchar(max)`, or `nvarchar(450)` when it is part of a key or index.
2. **What is the default `decimal` mapping and why configure it?** `decimal(18,2)` with a warning; explicit precision avoids truncation and matches the schema.
3. **How do you get `varchar` instead of `nvarchar`?** `IsUnicode(false)` (or `[Unicode(false)]`), usually with `HasMaxLength`.
4. **Why does Unicode configuration affect performance?** Mismatched parameter types force `CONVERT_IMPLICIT` on the column, which can prevent index seeks.
5. **How does EF decide if a column is nullable?** From the CLR type: nullable reference types and `Nullable<T>`; `IsRequired` overrides.
6. **Does EF Core support `DateOnly`?** Yes on SQL Server from EF Core 8, mapped to `date` (`TimeOnly` to `time`).
7. **What is a shadow property?** A property in the EF model and table that is not on the CLR class; accessed via the change tracker and `EF.Property<T>`.
8. **What is a backing field used for?** Letting EF read/write a private field so the public property can validate or be read-only.
9. **Are getter-only properties mapped?** Not by convention; map them explicitly and EF uses the backing field.
10. **Stored vs non-stored computed column?** Stored (`PERSISTED`) is saved on disk and updated on write; non-stored is computed on each read.
11. **How do you exclude a property from the table?** `Ignore(x => x.P)` or `[NotMapped]`.
12. **What does `HasColumnOrder` do on an existing table?** Nothing; it only applies when the table is created.
13. **What is `ConfigureConventions`?** Pre-convention configuration (EF Core 6+) that sets defaults such as Unicode, length and precision for all properties of a CLR type.
14. **How do you add a column description?** `HasComment`, which becomes an `MS_Description` extended property.
