# Relationships: One-to-Many & One-to-One

How EF Core models foreign keys between entities: the terminology, one-to-many by convention and with the Fluent API, required vs optional relationships, the Employee manager self-reference, one-to-one with a shared primary key, cascade delete behaviours and SQL Server's multiple-cascade-path error, unidirectional relationships and shadow foreign keys.

## 1. Relationship Terminology

| Term | Meaning | TechNotesDb example (Policy → Claims) |
| --- | --- | --- |
| **Principal** (parent) | The entity whose key is referenced | `Policy` |
| **Dependent** (child) | The entity that holds the foreign key | `Claim` |
| **Principal key** | Primary or alternate key on the principal | `Policy.PolicyId` |
| **Foreign key (FK)** | Property on the dependent that stores the principal key | `Claim.PolicyId` |
| **Reference navigation** | Navigation to a single entity | `Claim.Policy` |
| **Collection navigation** | Navigation to many entities | `Policy.Claims` |
| **Inverse navigation** | The navigation on the other end of the same relationship | `Policy.Claims` is the inverse of `Claim.Policy` |
| **Required relationship** | FK cannot be NULL; every dependent must have a principal | `Claim.PolicyId` (`int`) |
| **Optional relationship** | FK is nullable | `Employee.DeptId` (`int?`) |
| **Self-referencing** | Principal and dependent are the same type | `Employee.ManagerId` → `Employee.EmpId` |

The FK always lives on the dependent. In a one-to-many relationship the "many" side is the dependent.

## 2. One-to-Many by Convention

The shared model already contains everything EF needs to discover four relationships with no configuration:

```csharp
public class Policy
{
    public int PolicyId { get; set; }
    public int PatientId { get; set; }                    // FK
    public Patient Patient { get; set; } = null!;         // reference navigation
    public List<Claim> Claims { get; set; } = [];         // collection navigation
    ...
}

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }                     // FK: <Navigation>Id / <PrincipalType>Id
    public Policy Policy { get; set; } = null!;
    public int HospitalId { get; set; }
    public Hospital Hospital { get; set; } = null!;
    ...
}

public class Hospital
{
    public int HospitalId { get; set; }
    public List<Claim> Claims { get; set; } = [];
    ...
}
```

**How EF pairs things up**

1. `Policy.Claims` (collection of `Claim`) and `Claim.Policy` (reference to `Policy`) point at each other, so they are the two ends of one relationship.
2. The FK is found by name: `<navigation name><principal key name>`, `<navigation name>Id`, `<principal type name><principal key name>` or `<principal type name>Id`. `Claim.PolicyId` matches.
3. `PolicyId` is a non-nullable `int`, so the relationship is **required** and the default delete behaviour is **Cascade**.
4. EF creates an index on every FK column (`IX_Claims_PolicyId`, `IX_Claims_HospitalId`).

**Using it**

```csharp
var counts = await db.Hospitals
    .Select(h => new { h.Name, ClaimCount = h.Claims.Count })
    .OrderByDescending(x => x.ClaimCount).ThenBy(x => x.Name)
    .ToListAsync();
```

Generated SQL (SQL Server, simplified):

```sql
SELECT [h].[Name], (
    SELECT COUNT(*)
    FROM [Claims] AS [c]
    WHERE [h].[HospitalId] = [c].[HospitalId]) AS [ClaimCount]
FROM [Hospitals] AS [h]
ORDER BY [ClaimCount] DESC, [h].[Name];
```

```text
Name         ClaimCount
City Care    3
Apollo Plus  2
Lifeline     2
Sunrise      0
```

**Relationship fix-up**: add a child through the navigation and EF sets the FK for you.

```csharp
var policy = await db.Policies.SingleAsync(p => p.PolicyNo == "POL-1004");
policy.Claims.Add(new Claim
{
    ClaimId = 1008, HospitalId = 4, ClaimDate = new DateOnly(2025, 12, 15),
    Amount = 22000m, Status = ClaimStatus.Pending
});
await db.SaveChangesAsync();    // INSERT with PolicyId = 4, taken from the navigation
```

## 3. One-to-Many with the Fluent API

Convention covers the happy path; the Fluent API makes the relationship explicit and lets you change delete behaviour, FK names and required-ness. Configure from either end; configure each relationship **once**.

```csharp
public class ClaimConfiguration : IEntityTypeConfiguration<Claim>
{
    public void Configure(EntityTypeBuilder<Claim> b)
    {
        // From the dependent side: HasOne ... WithMany
        b.HasOne(c => c.Policy)
         .WithMany(p => p.Claims)
         .HasForeignKey(c => c.PolicyId)
         .IsRequired()
         .OnDelete(DeleteBehavior.Restrict);           // don't wipe claims when a policy is deleted

        b.HasOne(c => c.Hospital)
         .WithMany(h => h.Claims)
         .HasForeignKey(c => c.HospitalId)
         .OnDelete(DeleteBehavior.Restrict)
         .HasConstraintName("FK_Claims_Hospitals");    // optional custom name
    }
}

// The same Policy -> Claims relationship from the principal side: HasMany ... WithOne
modelBuilder.Entity<Policy>()
    .HasMany(p => p.Claims)
    .WithOne(c => c.Policy)
    .HasForeignKey(c => c.PolicyId)
    .OnDelete(DeleteBehavior.Restrict);
```

**Builder methods**

| Method | Purpose |
| --- | --- |
| `HasOne(x => x.Nav)` / `HasMany(x => x.Navs)` | Start from a reference / collection navigation |
| `WithMany(...)` / `WithOne(...)` | The inverse end (empty parentheses = no inverse navigation) |
| `HasForeignKey(x => x.Fk)` | FK property (or a string for a shadow FK) |
| `HasPrincipalKey(x => x.Key)` | Point at an alternate key instead of the PK |
| `IsRequired()` / `IsRequired(false)` | Required vs optional |
| `OnDelete(DeleteBehavior.X)` | Delete behaviour |
| `HasConstraintName("FK_...")` | FK constraint name |

## 4. Required vs Optional Relationships

| | Required | Optional |
| --- | --- | --- |
| FK type | `int` | `int?` |
| Example | `Claim.PolicyId`, `Policy.PatientId` | `Employee.DeptId`, `Employee.ManagerId` |
| Column | `NOT NULL` | `NULL` |
| Navigation | `Policy Policy = null!` | `Department? Department` |
| Default `OnDelete` | `Cascade` | `ClientSetNull` |
| Removing child from parent's collection | Child is deleted (orphan) | Child's FK set to NULL |
| INNER or LEFT JOIN in queries | `INNER JOIN` | `LEFT JOIN` |

**Employee → Department is optional** because Sahil has no department.

```csharp
modelBuilder.Entity<Employee>()
    .HasOne(e => e.Department)
    .WithMany(d => d.Employees)
    .HasForeignKey(e => e.DeptId)
    .IsRequired(false);                 // follows from int?, shown for clarity

var rows = await db.Employees
    .OrderBy(e => e.EmpId)
    .Select(e => new { e.Name, Dept = e.Department!.Name })
    .ToListAsync();
```

```sql
SELECT [e].[Name], [d].[Name] AS [Dept]
FROM [Employees] AS [e]
LEFT JOIN [Departments] AS [d] ON [e].[DeptId] = [d].[DeptId]
ORDER BY [e].[EmpId];
```

```text
Anita  IT
Rohit  IT
Amit   IT
Priya  HR
Neha   Finance
Kabir  Claims
Meera  Claims
Sahil  NULL       <- no department; LEFT JOIN keeps him
Pooja  Finance
```

The `!` in `e.Department!.Name` only silences the compiler; in a translated query EF uses SQL null semantics, so no `NullReferenceException` occurs.

**Orphan removal with a required relationship**: `policy.Claims.Remove(claim)` followed by `SaveChanges` *deletes* the claim (it cannot exist without a policy) when the delete behaviour is `Cascade`; with `Restrict` it throws instead. For an optional relationship, `department.Employees.Remove(sahil)` just sets `DeptId = NULL`.

## 5. Self-Referencing: Employee → Manager / Reports

```csharp
public class Employee
{
    public int EmpId { get; set; }
    public int? ManagerId { get; set; }                 // optional: Anita has no manager
    public Employee? Manager { get; set; }              // reference navigation
    public List<Employee> Reports { get; set; } = [];   // collection navigation
    ...
}

modelBuilder.Entity<Employee>()
    .HasOne(e => e.Manager)
    .WithMany(m => m.Reports)
    .HasForeignKey(e => e.ManagerId)
    .OnDelete(DeleteBehavior.Restrict);   // can't delete a manager who still has reports
```

With two navigations of the same type, configuring explicitly avoids any ambiguity about which navigations pair up.

**Who manages whom**

```csharp
var team = await db.Employees
    .OrderBy(e => e.EmpId)
    .Select(e => new { e.Name, Manager = e.Manager!.Name })
    .ToListAsync();
```

```sql
SELECT [e].[Name], [m].[Name] AS [Manager]
FROM [Employees] AS [e]
LEFT JOIN [Employees] AS [m] ON [e].[ManagerId] = [m].[EmpId]
ORDER BY [e].[EmpId];
```

```text
Anita  NULL
Rohit  Anita
Amit   Rohit
Priya  Anita
Neha   Anita
Kabir  Anita
Meera  Kabir
Sahil  Anita
Pooja  Neha
```

**Direct reports of Anita**

```csharp
var anita = await db.Employees.Include(e => e.Reports).SingleAsync(e => e.EmpId == 1);
// anita.Reports: Rohit, Priya, Neha, Kabir, Sahil  (5)
```

`Include` loads one level only. For the whole tree (Anita → Rohit → Amit) use a recursive CTE with `FromSql` (see the SQL section's "Recursive CTEs" page) or `HierarchyId` (EF Core 8+).

## 6. One-to-One: Patient ↔ PatientProfile

Add a `PatientProfile` that holds rarely-used medical details, so the main `Patients` rows stay narrow.

```csharp
public class Patient
{
    public int PatientId { get; set; }
    ...
    public PatientProfile? Profile { get; set; }       // optional: not every patient has one
}

public class PatientProfile
{
    public int PatientId { get; set; }                 // PK and FK (shared primary key)
    public Patient Patient { get; set; } = null!;
    public string? BloodGroup { get; set; }
    public string? Allergies { get; set; }
    public string? EmergencyContact { get; set; }
}
```

**Option A: shared primary key** (dependent's PK is also the FK; the natural one-to-one)

```csharp
modelBuilder.Entity<PatientProfile>(b =>
{
    b.HasKey(pp => pp.PatientId);
    b.Property(pp => pp.BloodGroup).HasMaxLength(3).IsUnicode(false);
    b.Property(pp => pp.Allergies).HasMaxLength(200).IsUnicode(false);
    b.Property(pp => pp.EmergencyContact).HasMaxLength(100).IsUnicode(false);
});

modelBuilder.Entity<Patient>()
    .HasOne(p => p.Profile)
    .WithOne(pp => pp.Patient)
    .HasForeignKey<PatientProfile>(pp => pp.PatientId);   // generic arg says which side is dependent
```

For one-to-one, `HasForeignKey<T>` needs the type argument because either side could hold the FK.

```sql
CREATE TABLE [PatientProfiles] (
    [PatientId]        int          NOT NULL,
    [BloodGroup]       varchar(3)   NULL,
    [Allergies]        varchar(200) NULL,
    [EmergencyContact] varchar(100) NULL,
    CONSTRAINT [PK_PatientProfiles] PRIMARY KEY ([PatientId]),
    CONSTRAINT [FK_PatientProfiles_Patients_PatientId] FOREIGN KEY ([PatientId])
        REFERENCES [Patients] ([PatientId]) ON DELETE CASCADE
);
```

**Option B: separate key + unique FK**

```csharp
public class PatientProfile { public int PatientProfileId { get; set; } public int PatientId { get; set; } ... }

modelBuilder.Entity<Patient>()
    .HasOne(p => p.Profile).WithOne(pp => pp.Patient)
    .HasForeignKey<PatientProfile>(pp => pp.PatientId);
```

```sql
CREATE UNIQUE INDEX [IX_PatientProfiles_PatientId] ON [PatientProfiles] ([PatientId]);
-- With a nullable FK, EF adds a filter: WHERE [PatientId] IS NOT NULL
```

The unique index is what makes it one-to-one in the database; EF creates it automatically.

**Querying**

```csharp
var p = await db.Patients.Include(x => x.Profile).SingleAsync(x => x.PatientId == 101);
// LEFT JOIN [PatientProfiles] ... because Profile is optional
```

**One-to-one or same table?** If the extra columns are always loaded with the patient, keep them on `Patients`. Split when the data is large, sensitive (separate permissions), or optional for most rows. Owned types with table splitting are another option (see the Owned Types, Complex Types & Value Objects page).

## 7. Cascade Delete Behaviours

`OnDelete` controls two things: the `ON DELETE` action EF puts on the FK constraint in migrations, and what EF does to **tracked** dependents when you delete the principal in the same context.

| `DeleteBehavior` | FK constraint created (SQL Server) | What EF does to tracked dependents | Default for |
| --- | --- | --- | --- |
| `Cascade` | `ON DELETE CASCADE` | Marks them `Deleted` | Required relationships |
| `ClientCascade` | `NO ACTION` | Marks tracked ones `Deleted`; untracked rows make the DB delete fail | |
| `SetNull` | `ON DELETE SET NULL` | Sets their FK to NULL | (optional only) |
| `ClientSetNull` | `NO ACTION` | Sets tracked FKs to NULL; untracked rows make the delete fail | Optional relationships |
| `Restrict` | `NO ACTION` (SQL Server has no `RESTRICT` keyword) | Required: `SaveChanges` fails; optional: tracked FKs set to NULL | |
| `NoAction` | `NO ACTION` | Same as `Restrict` on SQL Server | |
| `ClientNoAction` | `NO ACTION` | Nothing at all; the database rejects the delete | |

**Example: deleting policy 3 (POL-1003, claims 1005 and 1006)**

```csharp
var pol = await db.Policies.FindAsync(3);
db.Policies.Remove(pol!);
await db.SaveChangesAsync();
```

| Configured behaviour | Result |
| --- | --- |
| `Cascade` | SQL Server deletes the policy **and** claims 1005, 1006 |
| `Restrict` / `NoAction` | `DbUpdateException`: *The DELETE statement conflicted with the REFERENCE constraint "FK_Claims_Policies_PolicyId"* |
| `SetNull` | Not possible: `Claims.PolicyId` is `NOT NULL` |

**Recommendation for TechNotesDb**: `Restrict` from Claims to Policies and Hospitals (claims are financial records; never delete them by accident), `Cascade` for owned-like children such as `PatientProfile`, and `Restrict`/`NoAction` for the Employee self-reference. For soft delete, see the Global Query Filters, Soft Delete & Multi-Tenancy page.

## 8. SQL Server's Multiple Cascade Paths Error

SQL Server refuses a set of FKs where a delete on one table could reach another table **by two cascade routes**, or where a cascade loops back on itself.

**Example 1: self-reference with Cascade**

```csharp
modelBuilder.Entity<Employee>()
    .HasOne(e => e.Manager).WithMany(m => m.Reports)
    .HasForeignKey(e => e.ManagerId)
    .OnDelete(DeleteBehavior.Cascade);        // or SetNull: same problem
```

```text
Introducing FOREIGN KEY constraint 'FK_Employees_Employees_ManagerId' on table 'Employees'
may cause cycles or multiple cascade paths. Specify ON DELETE NO ACTION or ON UPDATE NO ACTION,
or modify other FOREIGN KEY constraints.
```

**Example 2: two paths to Claims.** Suppose `Claim` also gets a direct `PatientId` FK. Deleting a patient could then cascade `Patients → Policies → Claims` **and** `Patients → Claims`:

```mermaid
flowchart LR
    Patients -- cascade --> Policies
    Policies -- cascade --> Claims
    Patients -- cascade --> Claims
```

Migration `Update-Database` fails with the same error (message 1785).

**Fixes**

- Set one of the paths to `Restrict`/`NoAction` (`ClientCascade` if you still want EF to delete tracked children).
- Remove the redundant FK (`Claim.PatientId` can be reached through `Policy`).
- Delete the children in application code or a stored procedure, in the right order.

Note the shared model is fine by default: `Patients → Policies → Claims` and `Hospitals → Claims` start from different tables, so there is only one path from each table.

## 9. Unidirectional Relationships and Shadow Foreign Keys

A navigation on only one side is enough. Leave the other `With...` call empty.

```csharp
// Claim knows its hospital; Hospital has no Claims collection
modelBuilder.Entity<Claim>()
    .HasOne(c => c.Hospital)
    .WithMany()                                  // no inverse navigation
    .HasForeignKey(c => c.HospitalId);

// Department knows its employees; Employee has no Department navigation
modelBuilder.Entity<Department>()
    .HasMany(d => d.Employees)
    .WithOne()
    .HasForeignKey(e => e.DeptId);
```

Use unidirectional relationships to keep aggregates small (a `Hospital` that loads thousands of claims is rarely wanted) and to avoid serialisation cycles in APIs.

**Shadow FK**: drop the FK property from the class and EF creates it in the model only.

```csharp
public class ClaimNote
{
    public int ClaimNoteId { get; set; }
    public required string Text { get; set; }
    public Claim Claim { get; set; } = null!;      // navigation, but no ClaimId property
}

modelBuilder.Entity<ClaimNote>()
    .HasOne(n => n.Claim)
    .WithMany()
    .HasForeignKey("ClaimId");                    // shadow FK, explicit name
```

```csharp
// Query or set it through EF.Property / the change tracker
var notes = await db.Set<ClaimNote>()
    .Where(n => EF.Property<int>(n, "ClaimId") == 1002)
    .ToListAsync();
```

Shadow FKs keep the domain class clean, but you lose the ability to set the FK without loading the principal (you must attach a `Claim` or set the shadow value through `Entry`). Most teams keep explicit FK properties for that reason.

**No navigation at all**: `modelBuilder.Entity<ClaimNote>().HasOne<Claim>().WithMany().HasForeignKey(n => n.ClaimId);` creates the FK constraint without navigations on either side.

## 10. ER Diagram and Generated FK Constraints

```mermaid
erDiagram
    Departments ||--o{ Employees : "DeptId (optional)"
    Employees ||--o{ Employees : "ManagerId (optional)"
    Patients ||--o{ Policies : "PatientId (required)"
    Patients ||--o| PatientProfiles : "PatientId (1:0..1)"
    Policies ||--o{ Claims : "PolicyId (required)"
    Hospitals ||--o{ Claims : "HospitalId (required)"
```

**Migration code** (excerpt from `CreateTable("Claims")`):

```csharp
constraints: table =>
{
    table.PrimaryKey("PK_Claims", x => x.ClaimId);
    table.ForeignKey(
        name: "FK_Claims_Hospitals_HospitalId",
        column: x => x.HospitalId,
        principalTable: "Hospitals",
        principalColumn: "HospitalId",
        onDelete: ReferentialAction.Restrict);
    table.ForeignKey(
        name: "FK_Claims_Policies_PolicyId",
        column: x => x.PolicyId,
        principalTable: "Policies",
        principalColumn: "PolicyId",
        onDelete: ReferentialAction.Restrict);
});
```

Generated SQL (SQL Server, simplified) with the configuration recommended above:

```sql
-- Employees: optional relationships, Restrict/ClientSetNull -> NO ACTION (no ON DELETE clause)
CONSTRAINT [FK_Employees_Departments_DeptId] FOREIGN KEY ([DeptId]) REFERENCES [Departments] ([DeptId]),
CONSTRAINT [FK_Employees_Employees_ManagerId] FOREIGN KEY ([ManagerId]) REFERENCES [Employees] ([EmpId]),

-- Policies: required, default Cascade
CONSTRAINT [FK_Policies_Patients_PatientId] FOREIGN KEY ([PatientId])
    REFERENCES [Patients] ([PatientId]) ON DELETE CASCADE,

-- Claims: required, Restrict
CONSTRAINT [FK_Claims_Hospitals_HospitalId] FOREIGN KEY ([HospitalId]) REFERENCES [Hospitals] ([HospitalId]),
CONSTRAINT [FK_Claims_Policies_PolicyId]   FOREIGN KEY ([PolicyId])   REFERENCES [Policies] ([PolicyId]),

-- PatientProfiles: shared PK, Cascade
CONSTRAINT [FK_PatientProfiles_Patients_PatientId] FOREIGN KEY ([PatientId])
    REFERENCES [Patients] ([PatientId]) ON DELETE CASCADE

-- One index per FK column (SQL Server does not create these automatically; EF does)
CREATE INDEX [IX_Employees_DeptId]    ON [Employees] ([DeptId]);
CREATE INDEX [IX_Employees_ManagerId] ON [Employees] ([ManagerId]);
CREATE INDEX [IX_Policies_PatientId]  ON [Policies] ([PatientId]);
CREATE INDEX [IX_Claims_HospitalId]   ON [Claims] ([HospitalId]);
CREATE INDEX [IX_Claims_PolicyId]     ON [Claims] ([PolicyId]);
```

Constraint naming convention: `FK_<DependentTable>_<PrincipalTable>_<FkColumn>`, index `IX_<Table>_<Column>`. The hand-written TechNotesDb script uses inline `REFERENCES` with system-generated names; if you map EF to it, either accept the differences or set `HasConstraintName` to match.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- The dependent holds the FK; in one-to-many the "many" side is the dependent.
- Navigations plus a conventionally named FK (`PolicyId`) are enough for EF to discover a relationship.
- Non-nullable FK = required (default `Cascade`); nullable FK = optional (default `ClientSetNull`).
- Required relationships produce `INNER JOIN`, optional ones `LEFT JOIN`.
- Self-references must not cascade on SQL Server; use `Restrict`/`NoAction`.
- One-to-one needs `HasForeignKey<TDependent>`; EF adds a unique index (or uses the shared PK).
- `Restrict` and `NoAction` both create `NO ACTION` on SQL Server.
- Multiple cascade paths or cycles fail at migration time; break one path.
- EF creates an index for every FK; SQL Server itself does not.
- Unidirectional relationships use `WithMany()`/`WithOne()` with no argument; shadow FKs use a string name.

**Cheat sheet**

```csharp
// one-to-many
b.HasOne(c => c.Policy).WithMany(p => p.Claims).HasForeignKey(c => c.PolicyId).OnDelete(DeleteBehavior.Restrict);
modelBuilder.Entity<Policy>().HasMany(p => p.Claims).WithOne(c => c.Policy);   // same, from principal
// optional
b.HasOne(e => e.Department).WithMany(d => d.Employees).HasForeignKey(e => e.DeptId).IsRequired(false);
// self-reference
b.HasOne(e => e.Manager).WithMany(m => m.Reports).HasForeignKey(e => e.ManagerId).OnDelete(DeleteBehavior.Restrict);
// one-to-one (shared PK)
modelBuilder.Entity<Patient>().HasOne(p => p.Profile).WithOne(pp => pp.Patient).HasForeignKey<PatientProfile>(pp => pp.PatientId);
// unidirectional and shadow FK
b.HasOne(c => c.Hospital).WithMany().HasForeignKey(c => c.HospitalId);
b.HasOne(n => n.Claim).WithMany().HasForeignKey("ClaimId");
EF.Property<int>(n, "ClaimId")
// alternate principal key
b.HasOne(f => f.Policy).WithMany().HasForeignKey(f => f.PolicyNo).HasPrincipalKey(p => p.PolicyNo);
```

**Checklist**

- [ ] Name principal, dependent, FK and navigations for Policy → Claims
- [ ] Explain how EF discovers a relationship by convention
- [ ] Configure Policy → Claims and Hospital → Claims with `Restrict`
- [ ] Show why `Employee.DeptId` is optional and the LEFT JOIN it produces
- [ ] Configure the Employee → Manager self-reference and list Anita's reports
- [ ] Build Patient ↔ PatientProfile with a shared primary key
- [ ] Recite the delete behaviours and their defaults
- [ ] Reproduce and fix the multiple cascade paths error
- [ ] Configure a unidirectional relationship and a shadow FK

**Interview questions (short answers)**

1. **Principal vs dependent?** The principal owns the referenced key; the dependent holds the foreign key.
2. **How does EF discover a relationship?** From navigation properties between two entity types, pairing inverses and matching an FK by naming convention.
3. **What makes a relationship required?** A non-nullable FK (or `IsRequired()`); the FK column is `NOT NULL`.
4. **Default delete behaviour?** `Cascade` for required, `ClientSetNull` for optional relationships.
5. **`Cascade` vs `ClientCascade`?** `Cascade` puts `ON DELETE CASCADE` on the FK; `ClientCascade` leaves the DB at `NO ACTION` and EF deletes only tracked dependents.
6. **`Restrict` vs `NoAction` on SQL Server?** Both produce `NO ACTION`; the difference only matters on databases with a real `RESTRICT`.
7. **What is the "multiple cascade paths" error?** SQL Server rejects FKs where one delete could cascade to a table by two routes or in a cycle; set one path to `NoAction`/`Restrict`.
8. **How do you configure a self-referencing relationship?** `HasOne(e => e.Manager).WithMany(m => m.Reports).HasForeignKey(e => e.ManagerId)` with a non-cascading delete.
9. **Why does one-to-one need `HasForeignKey<T>`?** Either side could be the dependent; the type argument says which entity holds the FK.
10. **How is one-to-one enforced in the database?** By a shared primary key or a unique index on the FK.
11. **What is a shadow FK?** An FK that exists in the model and table but not on the class; configured with `HasForeignKey("Name")`.
12. **What is a unidirectional relationship?** One with a navigation on only one side, configured with `WithMany()` or `WithOne()` with no argument.
13. **Does SQL Server index FK columns automatically?** No. EF Core creates an index for each FK in migrations.
14. **What happens when you remove a child from a required collection?** The child is orphaned and deleted on `SaveChanges` (cascade) or an exception is thrown (restrict).
