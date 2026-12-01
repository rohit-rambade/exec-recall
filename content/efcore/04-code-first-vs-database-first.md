# Code-First vs Database-First

The two ways to keep an EF Core model and a database in step: code-first (C# model and migrations drive the schema) and database-first (scaffold the model from an existing database such as `TechNotesDb`). Includes what the scaffolder generates, how to re-scaffold without losing work, T4 template customisation, and how to choose.

## 1. The Two Workflows

```mermaid
flowchart TB
    subgraph CF["Code-first"]
        direction LR
        A1["C# entities +<br/>configuration"] --> A2["dotnet ef<br/>migrations add"]
        A2 --> A3["Migration classes<br/>+ model snapshot"]
        A3 --> A4["dotnet ef database update<br/>or SQL script / bundle"]
        A4 --> A5[("Database")]
    end
    subgraph DF["Database-first"]
        direction LR
        B1[("Existing database<br/>TechNotesDb")] --> B2["dotnet ef<br/>dbcontext scaffold"]
        B2 --> B3["Generated entities +<br/>DbContext"]
        B3 --> B4["Your app code"]
        B1 -. "DBA changes schema" .-> B1
        B1 -. "re-scaffold --force" .-> B2
    end
```

**Source of truth** is the key difference: in code-first it is the C# model (plus migrations in source control); in database-first it is the database schema (often maintained by a DBA with SQL scripts or a SQL Server Database Project).

## 2. Pros and Cons

| | Code-first | Database-first |
| --- | --- | --- |
| Source of truth | C# model + migrations | Database schema |
| Schema changes | `migrations add` + review + apply | Change the DB (script/DBA), then re-scaffold |
| Version control | Migrations are code, reviewed in PRs | Needs a separate mechanism (SQL scripts, DB project) |
| Model readability | Clean, hand-written entities and config | Generated code, constraint names, verbose config |
| Domain modelling | Full control: enums, value objects, complex types, inheritance | Mostly 1:1 table mapping; customise via partials/templates |
| Fits | Greenfield apps, teams that own their database | Legacy/shared databases, DBA-owned schemas, reporting DBs |
| Main risk | A careless migration drops a column or table | Re-scaffolding overwrites customisations |
| Deploy | Idempotent scripts or migration bundles | Whatever process the DB team uses |
| Tooling | `dotnet ef migrations ...` | `dotnet ef dbcontext scaffold`, EF Core Power Tools |

There is no "model-first" designer (EDMX) in EF Core; that was EF6 only.

## 3. Code-First Walkthrough

Use a separate database name so you do not touch the `TechNotesDb` you seeded by hand.

**Step 1: the model.** Entities from the Introduction to EF Core page plus the configuration from the Conventions, Data Annotations & Fluent API page. Example for `Hospital`:

```csharp
public class HospitalConfiguration : IEntityTypeConfiguration<Hospital>
{
    public void Configure(EntityTypeBuilder<Hospital> b)
    {
        b.ToTable("Hospitals");
        b.HasKey(h => h.HospitalId);
        b.Property(h => h.HospitalId).ValueGeneratedNever();
        b.Property(h => h.Name).HasMaxLength(50).IsUnicode(false);
        b.Property(h => h.City).HasMaxLength(50).IsUnicode(false);
    }
}
```

**Step 2: create a migration.**

```bash
# Connection string for the tools: points at a NEW database
#   (PowerShell: $env:ConnectionStrings__TechNotesDb = "...")
export ConnectionStrings__TechNotesDb="Server=localhost;Database=TechNotesDbCodeFirst;Trusted_Connection=True;TrustServerCertificate=True"

dotnet ef migrations add InitialCreate --project ClaimsData --startup-project ClaimsData.Playground --output-dir Migrations
```

Generated files:

```text
ClaimsData/Migrations/
  20261201101500_InitialCreate.cs              Up() and Down()
  20261201101500_InitialCreate.Designer.cs     model metadata for this migration
  ClaimsDbContextModelSnapshot.cs              current model; diffed by the next migration
```

```csharp
// 20261201101500_InitialCreate.cs (excerpt)
public partial class InitialCreate : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Hospitals",
            columns: table => new
            {
                HospitalId = table.Column<int>(type: "int", nullable: false),
                Name = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: false),
                City = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Hospitals", x => x.HospitalId);
            });

        // ... Departments, Patients, Employees, Policies, Claims, then indexes
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "Claims");
        // ... in reverse dependency order
        migrationBuilder.DropTable(name: "Hospitals");
    }
}
```

Note `HospitalId` has no `SqlServer:Identity` annotation because of `ValueGeneratedNever()`. Without it, the column would be `int IDENTITY(1,1)`.

**Step 3: apply it.**

```bash
dotnet ef database update --project ClaimsData --startup-project ClaimsData.Playground

# Or produce SQL for review / a DBA / a pipeline
dotnet ef migrations script --idempotent --output InitialCreate.sql --project ClaimsData --startup-project ClaimsData.Playground
```

```sql
-- From the generated script (SQL Server, simplified)
CREATE TABLE [Hospitals] (
    [HospitalId] int NOT NULL,
    [Name] varchar(50) NOT NULL,
    [City] varchar(50) NOT NULL,
    CONSTRAINT [PK_Hospitals] PRIMARY KEY ([HospitalId])
);

CREATE TABLE [Claims] (
    [ClaimId] int NOT NULL,
    [PolicyId] int NOT NULL,
    [HospitalId] int NOT NULL,
    [ClaimDate] date NOT NULL,
    [Amount] decimal(12,2) NOT NULL,
    [ApprovedAmount] decimal(12,2) NULL,
    [Status] varchar(10) NOT NULL,
    CONSTRAINT [PK_Claims] PRIMARY KEY ([ClaimId]),
    CONSTRAINT [CK_Claims_Status] CHECK (Status IN ('Pending','Approved','Rejected','Settled')),
    CONSTRAINT [FK_Claims_Hospitals_HospitalId] FOREIGN KEY ([HospitalId]) REFERENCES [Hospitals] ([HospitalId]),
    CONSTRAINT [FK_Claims_Policies_PolicyId] FOREIGN KEY ([PolicyId]) REFERENCES [Policies] ([PolicyId])
);

INSERT INTO [__EFMigrationsHistory] ([MigrationId], [ProductVersion])
VALUES (N'20261201101500_InitialCreate', N'10.0.0');
```

**Step 4: evolve.** Change the model, add a migration, review it, apply it. The Migrations in Depth page covers renames, data migrations, bundles and production rollout.

```bash
dotnet ef migrations add AddClaimRemarks   # after adding `public string? Remarks { get; set; }`
dotnet ef migrations remove                # undo the last migration if not yet applied
```

## 4. Database-First: Scaffolding TechNotesDb

`TechNotesDb` already exists with data, so reverse-engineer it.

```bash
dotnet ef dbcontext scaffold "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True" Microsoft.EntityFrameworkCore.SqlServer -o Entities --context ClaimsDbContext --no-onconfiguring --data-annotations --project ClaimsData --startup-project ClaimsData.Playground
```

Safer, with the connection string read from configuration or user secrets of the startup project:

```bash
dotnet ef dbcontext scaffold "Name=ConnectionStrings:TechNotesDb" Microsoft.EntityFrameworkCore.SqlServer \
    -o Entities --context ClaimsDbContext --context-dir . \
    --namespace ClaimsData.Entities --context-namespace ClaimsData \
    --no-onconfiguring --data-annotations \
    --project ClaimsData --startup-project ClaimsData.Playground
```

| Option | Effect |
| --- | --- |
| `-o, --output-dir Entities` | Folder for entity classes |
| `--context ClaimsDbContext` | Name of the generated context (default derives from the database name: `TechNotesDbContext`) |
| `--context-dir` | Folder for the context class |
| `--no-onconfiguring` | Do not generate `OnConfiguring` with the connection string embedded (always use it) |
| `--data-annotations` (`-d`) | Use attributes where possible; Fluent API for the rest. Without it, everything goes in `OnModelCreating` |
| `--table Claims --table Policies` (`-t`) | Scaffold only some tables |
| `--schema dbo` | Only tables in a schema |
| `--use-database-names` | Keep table/column names exactly (no singularising or PascalCasing) |
| `--no-pluralize` | Disable the singular entity / plural `DbSet` naming |
| `--force` (`-f`) | Overwrite existing files |

**What it generates**

```text
ClaimsData/
  ClaimsDbContext.cs
  Entities/
    Claim.cs  Department.cs  Employee.cs  Hospital.cs  Patient.cs  Policy.cs
```

Tables `Claims`, `Policies`... become entity types `Claim`, `Policy` (singularised) and `DbSet`s keep the plural names.

**Generated `Claim` class (with `--data-annotations`, typical EF Core 10 output)**

```csharp
using System;
using System.Collections.Generic;
using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using Microsoft.EntityFrameworkCore;

namespace ClaimsData.Entities;

public partial class Claim
{
    [Key]
    public int ClaimId { get; set; }

    public int PolicyId { get; set; }

    public int HospitalId { get; set; }

    public DateOnly ClaimDate { get; set; }

    [Column(TypeName = "decimal(12, 2)")]
    public decimal Amount { get; set; }

    [Column(TypeName = "decimal(12, 2)")]
    public decimal? ApprovedAmount { get; set; }

    [StringLength(10)]
    [Unicode(false)]
    public string Status { get; set; } = null!;

    [ForeignKey("HospitalId")]
    [InverseProperty("Claims")]
    public virtual Hospital Hospital { get; set; } = null!;

    [ForeignKey("PolicyId")]
    [InverseProperty("Claims")]
    public virtual Policy Policy { get; set; } = null!;
}
```

**Generated `OnModelCreating` (excerpt)**

```csharp
public partial class ClaimsDbContext : DbContext
{
    public ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : base(options) { }

    public virtual DbSet<Claim> Claims { get; set; }
    public virtual DbSet<Department> Departments { get; set; }
    public virtual DbSet<Employee> Employees { get; set; }
    public virtual DbSet<Hospital> Hospitals { get; set; }
    public virtual DbSet<Patient> Patients { get; set; }
    public virtual DbSet<Policy> Policies { get; set; }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Claim>(entity =>
        {
            entity.HasKey(e => e.ClaimId).HasName("PK__Claims__EF2E139B5A1C2D3E");

            entity.Property(e => e.ClaimId).ValueGeneratedNever();

            entity.HasOne(d => d.Hospital).WithMany(p => p.Claims)
                .OnDelete(DeleteBehavior.ClientSetNull)
                .HasConstraintName("FK__Claims__Hospital__4E88ABD4");

            entity.HasOne(d => d.Policy).WithMany(p => p.Claims)
                .OnDelete(DeleteBehavior.ClientSetNull)
                .HasConstraintName("FK__Claims__PolicyId__4D94879B");
        });

        modelBuilder.Entity<Employee>(entity =>
        {
            entity.HasKey(e => e.EmpId).HasName("PK__Employee__AF2DBB99...");
            entity.Property(e => e.EmpId).ValueGeneratedNever();

            entity.HasOne(d => d.Dept).WithMany(p => p.Employees)
                .HasConstraintName("FK__Employees__DeptI__...");

            entity.HasOne(d => d.Manager).WithMany(p => p.InverseManager)
                .HasConstraintName("FK__Employees__Manag__...");
        });

        // ... Department, Hospital, Patient, Policy

        OnModelCreatingPartial(modelBuilder);
    }

    partial void OnModelCreatingPartial(ModelBuilder modelBuilder);
}
```

**Reading the output: what matches, what to fix**

| Generated | Why | What you might want |
| --- | --- | --- |
| `ValueGeneratedNever()` on every key | The columns are `INT PRIMARY KEY` without `IDENTITY` | Correct: keep it; you supply ids |
| `string Status` with `[StringLength(10)]`, `[Unicode(false)]` | The column is `VARCHAR(10)`; the database knows nothing about the enum | `ClaimStatus Status` + `HasConversion<string>()` (section 5) |
| `[Column(TypeName = "decimal(12, 2)")]` | Exact column type | Fine; `[Precision(12, 2)]` is equivalent |
| `DateOnly ClaimDate` | `date` columns map to `DateOnly` (EF Core 8+) | Fine |
| `string Gender` (`char(1)` column) | `char(n)` maps to `string` with `IsFixedLength()` | Keep, or change to `char` via template |
| `HasName("PK__Claims__...")`, `HasConstraintName("FK__...")` | The script used unnamed constraints, so SQL Server generated names | Name constraints in the SQL script for stable, readable output |
| `Dept` navigation, `InverseManager` collection | Navigation names derive from FK column names (`DeptId` -> `Dept`); the inverse of a self-reference becomes `Inverse<Nav>` | Rename via template or accept |
| `virtual` navigations, `ICollection<T>` initialised to `new List<T>()` | Ready for lazy-loading proxies | Harmless |
| `DeleteBehavior.ClientSetNull` | FKs are `NO ACTION` in the database | Correct for existing DB |
| No check constraints (`CK_Policies_Dates`, salary, gender, status) | The scaffolder does not reverse-engineer check constraints | The database still enforces them; add `HasCheckConstraint` only if you later generate migrations |

## 5. Re-Scaffolding Safely

Schemas change. When a DBA adds a column, re-run the same command with `--force`, which **overwrites every generated file**. Any hand edits in those files are lost, so never edit them. Customise in places the scaffolder does not touch:

**Partial classes for extra members** (separate files, e.g. `Entities/Partials/Claim.cs`):

```csharp
namespace ClaimsData.Entities;

public partial class Claim
{
    [NotMapped]
    public ClaimStatus StatusValue => Enum.Parse<ClaimStatus>(Status);   // typed view over the string column

    public bool IsOpen => Status is "Pending" or "Approved";
}
```

**`OnModelCreatingPartial` for extra configuration:**

```csharp
// ClaimsDbContext.Partial.cs (not generated)
public partial class ClaimsDbContext
{
    partial void OnModelCreatingPartial(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<Claim>().HasIndex(c => c.Status);               // model-only metadata
        modelBuilder.Entity<Claim>().ToTable(t => t.HasCheckConstraint(
            "CK_Claims_Status", "Status IN ('Pending','Approved','Rejected','Settled')"));
    }
}
```

**What partials cannot do:** change the type of a generated property. To make `Status` a real `ClaimStatus`, change the generator (section 6) and add the conversion in `OnModelCreatingPartial`:

```csharp
modelBuilder.Entity<Claim>().Property(c => c.Status).HasConversion<string>();
```

**Safe re-scaffold routine**

1. Commit before scaffolding.
2. Run the exact same command (keep it in a script, e.g. `scaffold.ps1`) with `--force`.
3. Review the diff: new columns, renamed navigations, removed types.
4. Build and run tests; fix partials that reference removed members.

## 6. Customising the Generated Code with T4 Templates

Since EF Core 7 the scaffolder can use your own T4 templates. Install the template package and add the default templates to the project that is scaffolded into:

```bash
dotnet new install Microsoft.EntityFrameworkCore.Templates
cd ClaimsData
dotnet new ef-templates
```

```text
ClaimsData/
  CodeTemplates/
    EFCore/
      DbContext.t4                  the context class
      EntityType.t4                 one entity class
      EntityTypeConfiguration.t4    (8+) optional: one IEntityTypeConfiguration<T> per entity
```

`dotnet ef dbcontext scaffold` uses these automatically when present. Typical customisations:

- Emit `ClaimStatus` instead of `string` for `Claims.Status` and add `HasConversion<string>()` in `DbContext.t4`.
- Remove `virtual` from navigations, use `List<T>` and `= []` instead of `ICollection<T>` and `new List<T>()`.
- Add XML doc comments from column descriptions (`MS_Description`), or a base class / interface (`IAuditable`).
- Generate `IEntityTypeConfiguration<T>` classes instead of one huge `OnModelCreating`.

Illustrative edit inside `EntityType.t4` where the property type is written (the exact surrounding code varies by version):

```csharp
<#
    var clrType = EntityType.Name == "Claim" && property.Name == "Status"
        ? "ClaimStatus"
        : code.Reference(property.ClrType);
#>
    public <#= clrType #> <#= property.Name #> { get; set; }<#= needsInitializer ? " = null!;" : "" #>
```

Templates are code in your repo, so the customisation survives every `--force` re-scaffold. **EF Core Power Tools** (a Visual Studio extension) offers the same reverse engineering with a UI, saved options and template support.

## 7. Hybrid Approaches

Real projects often mix the two:

| Approach | How | When |
| --- | --- | --- |
| Scaffold once, then code-first | Scaffold, clean up the model, add an initial **baseline** migration that does nothing on the existing DB | Taking ownership of a legacy database |
| Database-first with code-first features | Scaffold with `--force` regularly; use partials, templates, `OnModelCreatingPartial` | DBA keeps ownership, app wants richer types |
| Code-first model, DBA-owned scripts | Write the model by hand to match the schema (as this section does for `TechNotesDb`); never run migrations against production; DBAs apply SQL | Shared DB, strict change control |
| Migrations as SQL source | Developers use migrations; pipeline runs `migrations script --idempotent` and DBAs review the SQL | Regulated environments |

**Baseline migration for an existing database**

```bash
dotnet ef migrations add Baseline
```

```csharp
public partial class Baseline : Migration
{
    // Tables already exist in TechNotesDb; record the starting point without changing anything.
    protected override void Up(MigrationBuilder migrationBuilder) { }
    protected override void Down(MigrationBuilder migrationBuilder) { }
}
```

```bash
dotnet ef database update      # creates __EFMigrationsHistory and records 'Baseline'
```

Keep the generated `.Designer.cs` and snapshot: they hold the model the next migration is diffed against. On a fresh environment, an empty baseline creates nothing, so either keep a full `CREATE` script for new databases or generate the baseline normally and only mark it as applied (insert its row into `__EFMigrationsHistory`) on existing databases.

## 8. Choosing

| Situation | Choose |
| --- | --- |
| New service, your team owns the database | Code-first |
| Existing database shared with other apps or reporting | Database-first (or hand-written model, no migrations) |
| DBA team owns schema changes | Database-first, or code-first with reviewed scripts |
| Legacy database you will now own | Scaffold once, baseline, then code-first |
| Rich domain model (value objects, inheritance, enums) | Code-first, or database-first with templates |
| Hundreds of tables, only a few used | Database-first with `--table` for just those tables |
| Prototype or demo | Code-first with `EnsureCreated` (no migrations) |

**This section's choice:** `TechNotesDb` was created by a SQL script, and the model is written by hand to match it exactly (non-identity keys, `Status` as `varchar(10)`, explicit precision). That is the "code-first model, existing schema" hybrid. The Migrations in Depth page then shows code-first schema evolution against a separate database.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Code-first: the C# model and migrations are the source of truth. Database-first: the database is.
- Migrations are three files: the migration, its designer file and the model snapshot; commit all of them.
- Always review migrations and prefer idempotent scripts or bundles for production.
- `dotnet ef dbcontext scaffold` singularises entity names, maps `date` to `DateOnly`, and maps non-identity keys with `ValueGeneratedNever()`.
- The scaffolder maps `varchar` columns to `string`; it cannot know about enums. Add enum types via templates plus `HasConversion<string>()`.
- Use `--no-onconfiguring` and `Name=ConnectionStrings:...` to keep connection strings out of code.
- Re-scaffold with `--force`; never edit generated files; customise with partial classes, `OnModelCreatingPartial` and T4 templates.
- Check constraints are not scaffolded; the database still enforces them.
- To adopt migrations on an existing database, add a baseline migration.

**Cheat sheet**

```bash
# Code-first
dotnet ef migrations add InitialCreate -p ClaimsData -s ClaimsData.Playground -o Migrations
dotnet ef database update            -p ClaimsData -s ClaimsData.Playground
dotnet ef migrations script --idempotent -o migrate.sql
dotnet ef migrations remove

# Database-first
dotnet ef dbcontext scaffold "Name=ConnectionStrings:TechNotesDb" Microsoft.EntityFrameworkCore.SqlServer \
  -o Entities --context ClaimsDbContext --no-onconfiguring --data-annotations \
  -t Claims -t Policies --force -p ClaimsData -s ClaimsData.Playground

# Templates (EF Core 7+)
dotnet new install Microsoft.EntityFrameworkCore.Templates
dotnet new ef-templates
```

```csharp
// Customise without touching generated files
public partial class Claim { [NotMapped] public bool IsOpen => Status is "Pending" or "Approved"; }

public partial class ClaimsDbContext
{
    partial void OnModelCreatingPartial(ModelBuilder mb) =>
        mb.Entity<Claim>().HasIndex(c => c.Status);
}
```

**Checklist**

- [ ] Draw both workflows and name the source of truth for each
- [ ] Create `InitialCreate` against a separate `TechNotesDbCodeFirst` database and read the generated SQL
- [ ] Explain the migration, designer and snapshot files
- [ ] Scaffold `TechNotesDb` with `--data-annotations --no-onconfiguring`
- [ ] Find `ValueGeneratedNever()` on the keys and `string Status` in the output
- [ ] Add a partial class and `OnModelCreatingPartial`, re-scaffold with `--force`, confirm they survive
- [ ] Install the EF templates and change one thing in `EntityType.t4`
- [ ] Add a baseline migration to an existing database

**Interview questions (short answers)**

1. **What is code-first?** You write the C# model; EF Core migrations create and evolve the database schema from it.
2. **What is database-first?** You generate (scaffold) the entity classes and `DbContext` from an existing database schema.
3. **Does EF Core support model-first with a designer?** No; EDMX designers were EF6 only.
4. **What files does `migrations add` create?** The migration (`Up`/`Down`), its `.Designer.cs` metadata and the updated model snapshot.
5. **What does the model snapshot do?** Holds the current model; the next `migrations add` diffs the model against it to compute changes.
6. **Which command reverse-engineers a database?** `dotnet ef dbcontext scaffold "<connection>" <provider>` (or `Scaffold-DbContext` in the Package Manager Console).
7. **Why use `--no-onconfiguring`?** So the connection string is not hard-coded into the generated `OnConfiguring`; configure it through DI instead.
8. **How do you keep customisations when re-scaffolding?** Put them in partial classes, `OnModelCreatingPartial` and T4 templates; never edit generated files.
9. **How does the scaffolder handle a non-identity `INT` primary key?** It generates `ValueGeneratedNever()`, so EF expects you to supply the key.
10. **Why is `Status` scaffolded as `string`?** The column is `VARCHAR(10)`; the database has no enum type, so you add the enum and `HasConversion<string>()` yourself.
11. **What are EF Core T4 templates?** Customisable `DbContext.t4`/`EntityType.t4` files (EF Core 7+) added with `dotnet new ef-templates` that control scaffolded code.
12. **How do you adopt migrations for an existing database?** Scaffold or write the model, add a baseline migration with an empty `Up`, and apply it so history starts there.
13. **Which approach for a database shared with other systems?** Database-first (or a hand-written model without migrations), so the app never changes a schema it does not own.
14. **What does `--force` do?** Overwrites existing generated files during scaffolding.
