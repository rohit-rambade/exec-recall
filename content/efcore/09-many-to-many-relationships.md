# Many-to-Many Relationships

How EF Core maps many-to-many relationships between `Employee` and a new `Skill` entity: skip navigations with an implicit join table, naming and configuring that table with `UsingEntity`, an explicit `EmployeeSkill` join entity with payload columns, querying and changing links, a self-referencing many-to-many, and the SQL and migrations EF generates.

## 1. The Model: Employee ↔ Skill

An employee has many skills, and a skill belongs to many employees. Relational databases cannot store that directly; they need a **join table** with two FKs. EF Core (5+) can hide the join table behind **skip navigations**: collections that "skip over" the join entity.

```csharp
public class Skill
{
    public int SkillId { get; set; }
    public required string Name { get; set; }
    public List<Employee> Employees { get; set; } = [];   // skip navigation
}

public class Employee
{
    public int EmpId { get; set; }
    public required string Name { get; set; }
    ...
    public List<Skill> Skills { get; set; } = [];         // skip navigation
}

public class ClaimsDbContext : DbContext
{
    public DbSet<Employee> Employees => Set<Employee>();
    public DbSet<Skill> Skills => Set<Skill>();
    ...
}
```

**Demo data used on this page** (added to TechNotesDb for this page only)

```text
Skills:  1 C#   2 SQL   3 React   4 Azure

EmpId  Employee  Skill   Level  AcquiredOn
1      Anita     C#      5      2016-01-15
1      Anita     Azure   5      2018-03-01
2      Rohit     C#      4      2019-06-01
2      Rohit     SQL     3      2020-02-10
3      Amit      C#      3      2021-05-20
3      Amit      React   2      2022-08-01
5      Neha      SQL     4      2020-01-05
9      Pooja     SQL     2      2022-04-11
```

Priya, Kabir, Meera and Sahil have no skills recorded. `Level` and `AcquiredOn` only exist once we add a payload (section 4).

```mermaid
erDiagram
    Employees ||--o{ EmployeeSkills : has
    Skills ||--o{ EmployeeSkills : "held by"
    EmployeeSkills {
        int EmpId PK, FK
        int SkillId PK, FK
        int Level
        date AcquiredOn
    }
```

## 2. The Implicit Join Table (Convention)

With only the two collections and no further configuration, EF Core creates a **shared-type entity** (`Dictionary<string, object>`) for the join table. You never see a class for it.

**Convention names**

| Item | Convention | Result |
| --- | --- | --- |
| Join table | Both entity type names, alphabetical | `EmployeeSkill` |
| FK to Employee | `<navigation on Skill><Employee key>` | `EmployeesEmpId` |
| FK to Skill | `<navigation on Employee><Skill key>` | `SkillsSkillId` |
| Primary key | Both FKs | `(EmployeesEmpId, SkillsSkillId)` |
| Delete behaviour | Cascade on both FKs | Deleting an employee or skill removes its links |

Generated SQL (SQL Server, simplified):

```sql
CREATE TABLE [EmployeeSkill] (
    [EmployeesEmpId] int NOT NULL,
    [SkillsSkillId]  int NOT NULL,
    CONSTRAINT [PK_EmployeeSkill] PRIMARY KEY ([EmployeesEmpId], [SkillsSkillId]),
    CONSTRAINT [FK_EmployeeSkill_Employees_EmployeesEmpId] FOREIGN KEY ([EmployeesEmpId])
        REFERENCES [Employees] ([EmpId]) ON DELETE CASCADE,
    CONSTRAINT [FK_EmployeeSkill_Skills_SkillsSkillId] FOREIGN KEY ([SkillsSkillId])
        REFERENCES [Skills] ([SkillId]) ON DELETE CASCADE
);
CREATE INDEX [IX_EmployeeSkill_SkillsSkillId] ON [EmployeeSkill] ([SkillsSkillId]);
```

The names work but look odd (`EmployeesEmpId`). Most teams rename them.

## 3. Naming and Configuring the Join Table with `UsingEntity`

```csharp
modelBuilder.Entity<Employee>()
    .HasMany(e => e.Skills)
    .WithMany(s => s.Employees)
    .UsingEntity(
        "EmployeeSkills",                                                    // join table name
        r => r.HasOne(typeof(Skill)).WithMany().HasForeignKey("SkillId"),    // right side: Skill
        l => l.HasOne(typeof(Employee)).WithMany().HasForeignKey("EmpId"),   // left side: Employee
        j => j.HasKey("EmpId", "SkillId"));
```

**Left and right**: in `Entity<Employee>().HasMany(e => e.Skills).WithMany(...)`, the *left* entity is `Employee` (where you started) and the *right* entity is `Skill` (the target of `HasMany`). In `UsingEntity`, the **first** lambda configures the relationship to the **right** entity and the **second** to the **left** entity. Mixing these up is the most common many-to-many configuration bug.

Shorter forms:

```csharp
// Only rename the table, keep convention column names
.UsingEntity(j => j.ToTable("EmployeeSkills"));

// Map to an existing table such as one in a scaffolded database
.UsingEntity(
    "EmployeeSkills",
    r => r.HasOne(typeof(Skill)).WithMany().HasForeignKey("SkillId").HasPrincipalKey(nameof(Skill.SkillId)),
    l => l.HasOne(typeof(Employee)).WithMany().HasForeignKey("EmpId").HasPrincipalKey(nameof(Employee.EmpId)));
```

```sql
CREATE TABLE [EmployeeSkills] (
    [EmpId]   int NOT NULL,
    [SkillId] int NOT NULL,
    CONSTRAINT [PK_EmployeeSkills] PRIMARY KEY ([EmpId], [SkillId]),
    CONSTRAINT [FK_EmployeeSkills_Employees_EmpId] FOREIGN KEY ([EmpId]) REFERENCES [Employees] ([EmpId]) ON DELETE CASCADE,
    CONSTRAINT [FK_EmployeeSkills_Skills_SkillId]  FOREIGN KEY ([SkillId]) REFERENCES [Skills] ([SkillId]) ON DELETE CASCADE
);
CREATE INDEX [IX_EmployeeSkills_SkillId] ON [EmployeeSkills] ([SkillId]);
```

## 4. Join Entity with Payload: `EmployeeSkill`

As soon as the link itself has data (proficiency level, date acquired, who certified it) you need a real join entity class. You can keep the skip navigations **and** have the join entity.

```csharp
public class EmployeeSkill
{
    public int EmpId { get; set; }
    public Employee Employee { get; set; } = null!;
    public int SkillId { get; set; }
    public Skill Skill { get; set; } = null!;

    public int Level { get; set; }              // payload: 1..5
    public DateOnly AcquiredOn { get; set; }    // payload
}

public class Employee
{
    ...
    public List<Skill> Skills { get; set; } = [];                  // skip navigation
    public List<EmployeeSkill> EmployeeSkills { get; set; } = [];  // navigation to join entity
}

public class Skill
{
    ...
    public List<Employee> Employees { get; set; } = [];
    public List<EmployeeSkill> EmployeeSkills { get; set; } = [];
}
```

```csharp
modelBuilder.Entity<Skill>(b =>
{
    b.Property(s => s.SkillId).ValueGeneratedNever();
    b.Property(s => s.Name).HasMaxLength(50).IsUnicode(false);
    b.HasIndex(s => s.Name).IsUnique();
});

modelBuilder.Entity<Employee>()
    .HasMany(e => e.Skills)
    .WithMany(s => s.Employees)
    .UsingEntity<EmployeeSkill>(
        r => r.HasOne(es => es.Skill).WithMany(s => s.EmployeeSkills).HasForeignKey(es => es.SkillId),
        l => l.HasOne(es => es.Employee).WithMany(e => e.EmployeeSkills).HasForeignKey(es => es.EmpId),
        j =>
        {
            j.ToTable("EmployeeSkills", t => t.HasCheckConstraint("CK_EmployeeSkills_Level", "Level BETWEEN 1 AND 5"));
            j.HasKey(es => new { es.EmpId, es.SkillId });
            j.Property(es => es.Level).HasDefaultValue(1);
            j.Property(es => es.AcquiredOn).HasDefaultValueSql("CAST(SYSUTCDATETIME() AS date)");
        });
```

If the join entity's FK names follow the conventions, EF Core 7+ can work it out from just `.UsingEntity<EmployeeSkill>()`. `EmpId` does not follow the convention (EF would look for `EmployeeId`/`EmployeeEmpId`), so this page configures the FKs explicitly.

```sql
CREATE TABLE [EmployeeSkills] (
    [EmpId]      int  NOT NULL,
    [SkillId]    int  NOT NULL,
    [Level]      int  NOT NULL DEFAULT 1,
    [AcquiredOn] date NOT NULL DEFAULT (CAST(SYSUTCDATETIME() AS date)),
    CONSTRAINT [PK_EmployeeSkills] PRIMARY KEY ([EmpId], [SkillId]),
    CONSTRAINT [CK_EmployeeSkills_Level] CHECK (Level BETWEEN 1 AND 5),
    CONSTRAINT [FK_EmployeeSkills_Employees_EmpId] FOREIGN KEY ([EmpId]) REFERENCES [Employees] ([EmpId]) ON DELETE CASCADE,
    CONSTRAINT [FK_EmployeeSkills_Skills_SkillId]  FOREIGN KEY ([SkillId]) REFERENCES [Skills] ([SkillId]) ON DELETE CASCADE
);
```

**Without skip navigations**: you can also model it as two plain one-to-many relationships (`Employee → EmployeeSkills ← Skill`) and drop `Skills`/`Employees`. Then every query goes through the join entity (`e.EmployeeSkills.Select(es => es.Skill)`). Keeping both gives you the short path for simple queries and the join entity when you need the payload.

## 5. Querying Through Skip Navigations

**Load an employee with skills**

```csharp
var rohit = await db.Employees
    .Include(e => e.Skills)
    .SingleAsync(e => e.EmpId == 2);
// rohit.Skills: C#, SQL
```

Generated SQL (SQL Server, simplified):

```sql
SELECT [e].[EmpId], [e].[Name], ..., [s0].[EmpId], [s0].[SkillId], [s0].[SkillId0], [s0].[Name]
FROM [Employees] AS [e]
LEFT JOIN (
    SELECT [es].[EmpId], [es].[SkillId], [s].[SkillId] AS [SkillId0], [s].[Name]
    FROM [EmployeeSkills] AS [es]
    INNER JOIN [Skills] AS [s] ON [es].[SkillId] = [s].[SkillId]
) AS [s0] ON [e].[EmpId] = [s0].[EmpId]
WHERE [e].[EmpId] = 2
ORDER BY [e].[EmpId], [s0].[EmpId], [s0].[SkillId];
```

**Filter: who knows SQL?**

```csharp
var sqlPeople = await db.Employees
    .Where(e => e.Skills.Any(s => s.Name == "SQL"))
    .OrderBy(e => e.Name)
    .Select(e => e.Name)
    .ToListAsync();
// Neha, Pooja, Rohit
```

```sql
SELECT [e].[Name]
FROM [Employees] AS [e]
WHERE EXISTS (
    SELECT 1
    FROM [EmployeeSkills] AS [es]
    INNER JOIN [Skills] AS [s] ON [es].[SkillId] = [s].[SkillId]
    WHERE [e].[EmpId] = [es].[EmpId] AND [s].[Name] = 'SQL')
ORDER BY [e].[Name];
```

**Count per skill**

```csharp
var perSkill = await db.Skills
    .Select(s => new { s.Name, People = s.Employees.Count })
    .OrderByDescending(x => x.People).ThenBy(x => x.Name)
    .ToListAsync();
```

```text
Name   People
C#     3
SQL    3
Azure  1
React  1
```

**Employees with no skills**

```csharp
var none = await db.Employees.Where(e => !e.Skills.Any()).Select(e => e.Name).ToListAsync();
// Priya, Kabir, Meera, Sahil
```

**Using the payload**: query the join entity (or its navigation) when you need `Level`/`AcquiredOn`.

```csharp
var experts = await db.Set<EmployeeSkill>()
    .Where(es => es.Level >= 4)
    .OrderBy(es => es.Employee.Name).ThenBy(es => es.Skill.Name)
    .Select(es => new { Employee = es.Employee.Name, Skill = es.Skill.Name, es.Level })
    .ToListAsync();
```

```text
Employee  Skill  Level
Anita     Azure  5
Anita     C#     5
Neha      SQL    4
Rohit     C#     4
```

**Filtered include** on the join entity (EF Core 5+):

```csharp
var withStrongSkills = await db.Employees
    .Include(e => e.EmployeeSkills.Where(es => es.Level >= 3))
        .ThenInclude(es => es.Skill)
    .Where(e => e.EmpId == 2)
    .SingleAsync();
// Rohit: C# (4), SQL (3)
```

## 6. Adding and Removing Links

**Through skip navigations** (simple, payload gets defaults)

```csharp
var amit  = await db.Employees.Include(e => e.Skills).SingleAsync(e => e.EmpId == 3);
var azure = await db.Skills.SingleAsync(s => s.Name == "Azure");

amit.Skills.Add(azure);        // EF creates an EmployeeSkill row
await db.SaveChangesAsync();
```

```sql
INSERT INTO [EmployeeSkills] ([EmpId], [SkillId])
OUTPUT INSERTED.[AcquiredOn], INSERTED.[Level]
VALUES (@p0, @p1);             -- @p0 = 3, @p1 = 4; Level = 1 and AcquiredOn = today from the defaults
```

**Through the join entity** (set the payload; no need to load either side)

```csharp
db.Add(new EmployeeSkill { EmpId = 4, SkillId = 2, Level = 2, AcquiredOn = new DateOnly(2025, 11, 1) });
await db.SaveChangesAsync();   // Priya now knows SQL
```

**Removing a link**

```csharp
// Option 1: load and remove from the collection (needs the Include)
var rohit = await db.Employees.Include(e => e.Skills).SingleAsync(e => e.EmpId == 2);
rohit.Skills.Remove(rohit.Skills.Single(s => s.Name == "SQL"));
await db.SaveChangesAsync();   // DELETE FROM [EmployeeSkills] WHERE [EmpId] = 2 AND [SkillId] = 2

// Option 2: delete the join row directly, no loading (EF Core 7+)
await db.Set<EmployeeSkill>()
    .Where(es => es.EmpId == 2 && es.SkillId == 2)
    .ExecuteDeleteAsync();
```

`Remove` on a skip navigation deletes the **link** only, never the `Skill` or `Employee`. Forgetting the `Include` means the collection is empty, so `Remove` does nothing.

**Updating payload**: load the `EmployeeSkill` and change `Level`, or `ExecuteUpdateAsync(s => s.SetProperty(es => es.Level, 5))`.

**Duplicates**: adding the same skill twice is rejected by the composite primary key (`Violation of PRIMARY KEY constraint 'PK_EmployeeSkills'`), or earlier by the change tracker if both instances are tracked.

## 7. Self-Referencing Many-to-Many (Briefly)

Employees mentor other employees, and an employee can have several mentors.

```csharp
public class Employee
{
    ...
    public List<Employee> Mentors { get; set; } = [];
    public List<Employee> Mentees { get; set; } = [];
}

modelBuilder.Entity<Employee>()
    .HasMany(e => e.Mentors)
    .WithMany(e => e.Mentees)
    .UsingEntity(
        "EmployeeMentors",
        r => r.HasOne(typeof(Employee)).WithMany().HasForeignKey("MentorId")
              .OnDelete(DeleteBehavior.Restrict),        // break the second cascade path
        l => l.HasOne(typeof(Employee)).WithMany().HasForeignKey("MenteeId")
              .OnDelete(DeleteBehavior.Cascade),
        j => j.HasKey("MenteeId", "MentorId"));
```

Both FKs point at `Employees`. If both cascade, SQL Server rejects the table with *"may cause cycles or multiple cascade paths"*, so one side must be `Restrict`/`NoAction` (or `ClientCascade`). Deleting a mentor then requires removing their mentoring links first. See the Relationships: One-to-Many & One-to-One page for the error in detail.

## 8. Skip Navigations Only, or an Explicit Join Entity?

| Situation | Choose |
| --- | --- |
| The link has no data of its own | Skip navigations, implicit join (optionally renamed) |
| The link has payload (`Level`, `AcquiredOn`, `CreatedBy`) | Explicit join entity (keep skip navigations if handy) |
| Other entities reference the link (e.g. `Certification → EmployeeSkill`) | Explicit join entity, maybe with its own surrogate key |
| You need to query or page the links themselves | Explicit join entity with a `DbSet` |
| The same pair can appear more than once (history of assignments) | Explicit entity with a surrogate key, not a composite PK |
| Mapping an existing database join table | Either; configure names with `UsingEntity` |
| Domain-driven design aggregate rules | Usually explicit: the link is a concept in the domain |

Adding a payload later to an implicit join is a model change and a migration; starting with an explicit join entity costs a little more code but avoids that refactor.

## 9. Migrations Output

```bash
dotnet ef migrations add AddSkills --project ClaimsData --startup-project ClaimsData.Playground
```

```csharp
public partial class AddSkills : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.CreateTable(
            name: "Skills",
            columns: table => new
            {
                SkillId = table.Column<int>(type: "int", nullable: false),
                Name = table.Column<string>(type: "varchar(50)", unicode: false, maxLength: 50, nullable: false)
            },
            constraints: table => table.PrimaryKey("PK_Skills", x => x.SkillId));

        migrationBuilder.CreateTable(
            name: "EmployeeSkills",
            columns: table => new
            {
                EmpId = table.Column<int>(type: "int", nullable: false),
                SkillId = table.Column<int>(type: "int", nullable: false),
                Level = table.Column<int>(type: "int", nullable: false, defaultValue: 1),
                AcquiredOn = table.Column<DateOnly>(type: "date", nullable: false,
                    defaultValueSql: "CAST(SYSUTCDATETIME() AS date)")
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_EmployeeSkills", x => new { x.EmpId, x.SkillId });
                table.CheckConstraint("CK_EmployeeSkills_Level", "Level BETWEEN 1 AND 5");
                table.ForeignKey("FK_EmployeeSkills_Employees_EmpId", x => x.EmpId,
                    "Employees", "EmpId", onDelete: ReferentialAction.Cascade);
                table.ForeignKey("FK_EmployeeSkills_Skills_SkillId", x => x.SkillId,
                    "Skills", "SkillId", onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex("IX_EmployeeSkills_SkillId", "EmployeeSkills", "SkillId");
        migrationBuilder.CreateIndex("IX_Skills_Name", "Skills", "Name", unique: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(name: "EmployeeSkills");
        migrationBuilder.DropTable(name: "Skills");
    }
}
```

**Seeding the demo data** through the model (`HasData` on a join entity needs the explicit class or anonymous objects with the FK names):

```csharp
modelBuilder.Entity<Skill>().HasData(
    new Skill { SkillId = 1, Name = "C#" }, new Skill { SkillId = 2, Name = "SQL" },
    new Skill { SkillId = 3, Name = "React" }, new Skill { SkillId = 4, Name = "Azure" });

modelBuilder.Entity<EmployeeSkill>().HasData(
    new EmployeeSkill { EmpId = 2, SkillId = 1, Level = 4, AcquiredOn = new DateOnly(2019, 6, 1) },
    new EmployeeSkill { EmpId = 2, SkillId = 2, Level = 3, AcquiredOn = new DateOnly(2020, 2, 10) }
    /* ... remaining rows from section 1 ... */);
```

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Many-to-many always needs a join table; EF Core 5+ can hide it behind skip navigations.
- The implicit join table is a shared-type entity (`Dictionary<string, object>`) named `EmployeeSkill` with columns `EmployeesEmpId`, `SkillsSkillId`.
- In `UsingEntity`, the first lambda configures the right entity (target of `HasMany`), the second the left.
- Payload columns require an explicit join entity; you can keep skip navigations alongside it.
- Both FKs cascade by default; deleting an employee deletes only their links, not the skills.
- `Remove` on a skip navigation deletes the link row; the collection must be loaded first.
- `Any()` over a skip navigation becomes `EXISTS` with an `INNER JOIN` through the join table.
- Self-referencing many-to-many on SQL Server needs one non-cascading FK.
- `ExecuteDeleteAsync` on the join entity removes links without loading anything.

**Cheat sheet**

```csharp
// implicit join
modelBuilder.Entity<Employee>().HasMany(e => e.Skills).WithMany(s => s.Employees);
// rename table only
    .UsingEntity(j => j.ToTable("EmployeeSkills"));
// explicit names (right lambda first, then left)
    .UsingEntity("EmployeeSkills",
        r => r.HasOne(typeof(Skill)).WithMany().HasForeignKey("SkillId"),
        l => l.HasOne(typeof(Employee)).WithMany().HasForeignKey("EmpId"));
// join entity with payload
    .UsingEntity<EmployeeSkill>(
        r => r.HasOne(es => es.Skill).WithMany(s => s.EmployeeSkills).HasForeignKey(es => es.SkillId),
        l => l.HasOne(es => es.Employee).WithMany(e => e.EmployeeSkills).HasForeignKey(es => es.EmpId),
        j => j.HasKey(es => new { es.EmpId, es.SkillId }));
db.Employees.Include(e => e.Skills);                       // load
db.Employees.Where(e => e.Skills.Any(s => s.Name == "SQL")); // filter
emp.Skills.Add(skill); emp.Skills.Remove(skill);           // link / unlink
db.Add(new EmployeeSkill { EmpId = 4, SkillId = 2, Level = 2 }); // link with payload
db.Set<EmployeeSkill>().Where(...).ExecuteDeleteAsync();   // bulk unlink
```

**Checklist**

- [ ] Map Employee ↔ Skill with skip navigations only
- [ ] Predict the convention join table and column names
- [ ] Rename the join table and columns with `UsingEntity`
- [ ] Explain the left/right order of the `UsingEntity` lambdas
- [ ] Add an `EmployeeSkill` join entity with `Level` and `AcquiredOn`
- [ ] Query "who knows SQL" and explain the `EXISTS` SQL
- [ ] Add and remove links via skip navigations and via the join entity
- [ ] Configure a self-referencing many-to-many without a cascade-path error
- [ ] Decide when to model the join entity explicitly

**Interview questions (short answers)**

1. **What is a skip navigation?** A collection navigation that goes straight to the other side of a many-to-many, skipping the join entity.
2. **Does EF Core need a join entity class for many-to-many?** No (EF Core 5+); it creates a shared-type `Dictionary<string, object>` entity for the join table.
3. **Default join table name?** Both entity type names in alphabetical order, e.g. `EmployeeSkill`.
4. **How do you rename the join table?** `UsingEntity(j => j.ToTable("EmployeeSkills"))` or the `UsingEntity("Name", ...)` overload.
5. **How do you add columns to the link?** Create an explicit join entity and map it with `UsingEntity<TJoin>(...)`.
6. **What is the primary key of a join table?** By default the composite of both FKs.
7. **What happens to links when an employee is deleted?** The join rows cascade-delete; the skills remain.
8. **How is `e.Skills.Any(...)` translated?** To `EXISTS` with an `INNER JOIN` from the join table to `Skills`.
9. **How do you remove a link without loading entities?** `ExecuteDeleteAsync` on the join entity set (EF Core 7+), or attach the join entity and remove it.
10. **Why does a self-referencing many-to-many fail on SQL Server by default?** Both FKs cascade to the same table, creating multiple cascade paths; make one `NoAction`/`Restrict`.
11. **When should the join entity have a surrogate key?** When the same pair can appear multiple times or other entities need to reference the link.
12. **Can you keep skip navigations when you have a join entity?** Yes; configure both with `UsingEntity<TJoin>` and use whichever fits the query.
