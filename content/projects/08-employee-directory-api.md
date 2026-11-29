# Employee Directory API

An internal company directory: departments, employees, reporting lines and skills, with search, an org chart, CSV import/export and photos. It is the project for getting comfortable with EF Core relationships and for using SQL Server features (recursive CTEs, collations, indexes) from .NET.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 2–3 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, EF Core 10, SQL Server 2022, CsvHelper (optional) |
| **You'll practise** | EF Core relationships and migrations, self-referencing hierarchies, many-to-many, recursive CTEs from EF Core, file upload/download, soft delete, SaveChanges interceptors |

## 1. What You'll Build

HR and staff use the API to find colleagues: "who in Pune knows Kubernetes?", "who reports to Priya?", "show me the whole Engineering tree". Admins bulk-load employees from a spreadsheet export and download the directory as CSV.

Under the hood:

- An **employee** belongs to one **department**, may have a **manager** (another employee) and has many **skills** with a proficiency level.
- Deleting an employee is a **soft delete**; they disappear from every query automatically.
- Every row carries `CreatedAt`/`UpdatedAt` set by an EF Core interceptor, not by hand.
- The org chart is computed in SQL Server with a recursive CTE, called through `Database.SqlQuery<T>`.

## 2. Features

**Must have**

- CRUD for departments, employees and skills.
- Assign/remove skills on an employee with a level (1–5).
- Set or change an employee's manager, rejecting cycles (A manages B manages A).
- Search employees by name, email, department, location, skill and minimum skill level, with sorting and pagination.
- `GET /api/employees/{id}/org-chart`: everyone under a person, with depth, from one SQL query.
- `GET /api/employees/{id}/chain`: the management chain up to the CEO.
- Soft delete with a global query filter; deleted people never show up in search or org charts.
- Audit fields maintained by a `SaveChangesInterceptor`.
- CSV import (`multipart/form-data`) with a per-row error report; CSV export streamed to the client.
- Profile photo upload with size and type checks.

**Nice to have**

- Restore a soft-deleted employee (admin endpoint using `IgnoreQueryFilters`).
- Department headcount and average skill level report.
- "Find an expert" endpoint: top 5 people for a skill.
- Thumbnail generation for photos.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| One-to-many, self-reference, many-to-many with payload | EF Core in Depth |
| Migrations, SQL Server provider | Entity Framework Core with SQL Server |
| Hierarchy queries | CTEs & Recursive Queries |
| Table design, junction tables | Normalization & Database Design |
| Search, sort, page | Filtering, Sorting & Pagination |
| `IFormFile`, streaming files | Real-Time & Files |
| Request/response contracts | DTOs & Mapping, Validation |
| Indexes for search columns | Indexes |
| Parsing CSV, streams | File I/O & Serialization, Strings & StringBuilder |
| Interfaces for audit/soft delete | Abstraction & Interfaces |

## 4. Data Model

```mermaid
erDiagram
    DEPARTMENT ||--o{ EMPLOYEE : employs
    EMPLOYEE |o--o{ EMPLOYEE : manages
    EMPLOYEE ||--o{ EMPLOYEE_SKILL : has
    SKILL ||--o{ EMPLOYEE_SKILL : "held by"
    DEPARTMENT {
        int Id PK
        string Name UK
        string CostCentre
    }
    EMPLOYEE {
        int Id PK
        string EmployeeNo UK
        string FirstName
        string LastName
        string Email UK
        string JobTitle
        string Location
        date HireDate
        int DepartmentId FK
        int ManagerId FK
        string PhotoPath
        bool IsDeleted
        datetime CreatedAt
        datetime UpdatedAt
    }
    SKILL {
        int Id PK
        string Name UK
    }
    EMPLOYEE_SKILL {
        int EmployeeId PK
        int SkillId PK
        int Level
    }
```

`EmployeeSkill` is an explicit join entity because the relationship carries data (`Level`). A plain skip navigation would not let you store it.

```csharp
// Domain/Entities.cs
namespace EmployeeDirectory.Domain;

public interface IAuditable { DateTime CreatedAt { get; set; } DateTime UpdatedAt { get; set; } }
public interface ISoftDelete { bool IsDeleted { get; set; } DateTime? DeletedAt { get; set; } }

public class Department : IAuditable
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string? CostCentre { get; set; }
    public List<Employee> Employees { get; set; } = [];
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class Employee : IAuditable, ISoftDelete
{
    public int Id { get; set; }
    public required string EmployeeNo { get; set; }
    public required string FirstName { get; set; }
    public required string LastName { get; set; }
    public required string Email { get; set; }
    public string? JobTitle { get; set; }
    public string? Location { get; set; }
    public DateOnly HireDate { get; set; }
    public int DepartmentId { get; set; }
    public Department? Department { get; set; }
    public int? ManagerId { get; set; }
    public Employee? Manager { get; set; }
    public List<Employee> DirectReports { get; set; } = [];
    public List<EmployeeSkill> Skills { get; set; } = [];
    public string? PhotoPath { get; set; }
    public bool IsDeleted { get; set; }
    public DateTime? DeletedAt { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
}

public class Skill { public int Id { get; set; } public required string Name { get; set; } }

public class EmployeeSkill
{
    public int EmployeeId { get; set; }
    public Employee? Employee { get; set; }
    public int SkillId { get; set; }
    public Skill? Skill { get; set; }
    public int Level { get; set; }   // 1..5
}
```

```csharp
protected override void OnModelCreating(ModelBuilder b)
{
    b.Entity<Employee>(e =>
    {
        e.HasOne(x => x.Manager).WithMany(m => m.DirectReports)
         .HasForeignKey(x => x.ManagerId).OnDelete(DeleteBehavior.Restrict);
        e.HasOne(x => x.Department).WithMany(d => d.Employees)
         .HasForeignKey(x => x.DepartmentId).OnDelete(DeleteBehavior.Restrict);
        e.HasIndex(x => x.Email).IsUnique().HasFilter("[IsDeleted] = 0");
        e.HasIndex(x => new { x.LastName, x.FirstName });
        e.HasQueryFilter(x => !x.IsDeleted);
    });
    b.Entity<EmployeeSkill>(es =>
    {
        es.HasKey(x => new { x.EmployeeId, x.SkillId });
        es.ToTable(t => t.HasCheckConstraint("CK_EmployeeSkill_Level", "[Level] BETWEEN 1 AND 5"));
    });
    b.Entity<Skill>().HasIndex(s => s.Name).IsUnique();
}
```

The filtered unique index lets a new hire reuse the email of a soft-deleted leaver. `Restrict` on the self-reference is required: SQL Server rejects cascade paths that loop back to the same table.

## 5. API Endpoints

| Verb | Route | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET/POST` | `/api/departments` | List / create departments | `200` / `201` | `400`, `409` |
| `GET/PUT/DELETE` | `/api/departments/{id}` | Read / update / delete (only if empty) | `200` / `204` | `404`, `409` |
| `GET` | `/api/employees` | Search (`q`, `departmentId`, `location`, `skill`, `minLevel`, `sort`, `page`, `pageSize`) | `200` | `400` |
| `GET` | `/api/employees/{id}` | Profile with department, manager, skills | `200` | `404` |
| `POST` | `/api/employees` | Create | `201` | `400`, `409` email taken |
| `PUT` | `/api/employees/{id}` | Update details | `204` | `400`, `404` |
| `PUT` | `/api/employees/{id}/manager` | Set manager (`null` to clear) | `204` | `400` cycle, `404` |
| `PUT` | `/api/employees/{id}/skills/{skillId}` | Add or update skill level | `204` | `400`, `404` |
| `DELETE` | `/api/employees/{id}/skills/{skillId}` | Remove skill | `204` | `404` |
| `DELETE` | `/api/employees/{id}` | Soft delete | `204` | `404`, `409` has reports |
| `POST` | `/api/employees/{id}/restore` | Undo soft delete | `204` | `404` |
| `GET` | `/api/employees/{id}/org-chart` | All reports, any depth | `200` | `404` |
| `GET` | `/api/employees/{id}/chain` | Managers up to the top | `200` | `404` |
| `POST` | `/api/employees/import` | CSV upload | `200` + report | `400`, `413` |
| `GET` | `/api/employees/export` | CSV download | `200 text/csv` | - |
| `PUT` | `/api/employees/{id}/photo` | Upload photo | `204` | `400`, `413` |
| `GET` | `/api/employees/{id}/photo` | Get photo | `200 image/*` | `404` |

## 6. Step-by-Step Build Plan

### Milestone 1: Model, relationships and migrations

Create the entities and configuration above, then a seed migration with ~30 employees in 4 departments, 3 levels deep. Use `HasData` for departments and skills, and a seeding script for employees (self-references in `HasData` work but are awkward to maintain).

**Done when:** `dotnet ef database update` creates the schema, and in SSMS you can see the self-referencing foreign key, the composite key on `EmployeeSkill`, the check constraint and the filtered index.

### Milestone 2: Audit fields and soft delete with an interceptor

```csharp
// Data/AuditInterceptor.cs
public sealed class AuditInterceptor(TimeProvider clock) : SaveChangesInterceptor
{
    public override ValueTask<InterceptionResult<int>> SavingChangesAsync(
        DbContextEventData eventData, InterceptionResult<int> result, CancellationToken ct = default)
    {
        var now = clock.GetUtcNow().UtcDateTime;
        foreach (var entry in eventData.Context!.ChangeTracker.Entries())
        {
            if (entry.Entity is IAuditable a)
            {
                if (entry.State == EntityState.Added) a.CreatedAt = now;
                if (entry.State is EntityState.Added or EntityState.Modified) a.UpdatedAt = now;
            }
            if (entry is { State: EntityState.Deleted, Entity: ISoftDelete s })
            {
                entry.State = EntityState.Modified;   // turn the DELETE into an UPDATE
                s.IsDeleted = true;
                s.DeletedAt = now;
            }
        }
        return base.SavingChangesAsync(eventData, result, ct);
    }
}
```

```csharp
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<AuditInterceptor>();
builder.Services.AddDbContext<DirectoryDbContext>((sp, o) => o
    .UseSqlServer(builder.Configuration.GetConnectionString("Directory"))
    .AddInterceptors(sp.GetRequiredService<AuditInterceptor>()));
```

Now `db.Employees.Remove(e)` soft-deletes. Note two traps: the interceptor does not run for `ExecuteUpdateAsync`/`ExecuteDeleteAsync` (they bypass the change tracker), and query filters also apply to navigation loads, so a department's `Employees` collection silently excludes deleted people (usually what you want).

**Done when:** deleting an employee leaves the row with `IsDeleted = 1`, and `GET /api/employees/{id}` then returns `404`.

### Milestone 3: Employee CRUD, manager changes and cycle detection

Setting a manager must not create a loop. Walk up from the proposed manager; if you meet the employee, reject.

```csharp
static async Task<bool> WouldCreateCycleAsync(DirectoryDbContext db, int employeeId, int newManagerId)
{
    int? current = newManagerId;
    var guard = 0;
    while (current is not null && guard++ < 100)
    {
        if (current == employeeId) return true;
        current = await db.Employees.Where(e => e.Id == current)
                                    .Select(e => e.ManagerId).FirstOrDefaultAsync();
    }
    return false;
}
```

This is one query per level, which is fine for typical depths. After Milestone 5 you can replace it with the chain CTE in a single round trip.

Block soft-deleting someone who still has direct reports (`409`), or reassign them to the deleted person's manager; choose one and document it.

**Done when:** making a CEO report to their own grandchild returns `400` with a clear message.

### Milestone 4: Search with filtering, sorting and pagination

```csharp
public record EmployeeSearch(string? Q, int? DepartmentId, string? Location, string? Skill,
    int? MinLevel, string Sort = "lastName", int Page = 1, int PageSize = 25);

var query = db.Employees.AsNoTracking().AsQueryable();
if (!string.IsNullOrWhiteSpace(s.Q))
    query = query.Where(e => e.FirstName.StartsWith(s.Q) || e.LastName.StartsWith(s.Q) || e.Email.StartsWith(s.Q));
if (s.DepartmentId is { } d) query = query.Where(e => e.DepartmentId == d);
if (s.Skill is { } skill)
    query = query.Where(e => e.Skills.Any(x => x.Skill!.Name == skill && x.Level >= (s.MinLevel ?? 1)));
```

`StartsWith` becomes `LIKE 'abc%'`, which can use the name index; `Contains` becomes `LIKE '%abc%'`, which cannot. Project to a list DTO with `Select` so you fetch only the columns you return, and whitelist sort keys with a `switch` expression ending in `ThenBy(e => e.Id)`.

**Done when:** `?skill=Kubernetes&minLevel=3&sort=-hireDate&page=1&pageSize=10` returns the right people with a total count.

### Milestone 5: Org chart with a recursive CTE

EF Core cannot express recursion in LINQ, so write the SQL and map it to an unmapped type with `Database.SqlQuery<T>` (EF Core 8+).

```csharp
public record OrgNode(int Id, string FullName, string? JobTitle, int? ManagerId, int Depth);

var nodes = await db.Database.SqlQuery<OrgNode>($"""
    WITH Org AS (
        SELECT Id, FirstName + ' ' + LastName AS FullName, JobTitle, ManagerId, 0 AS Depth
        FROM Employees
        WHERE Id = {id} AND IsDeleted = 0
        UNION ALL
        SELECT e.Id, e.FirstName + ' ' + e.LastName, e.JobTitle, e.ManagerId, o.Depth + 1
        FROM Employees e
        JOIN Org o ON e.ManagerId = o.Id
        WHERE e.IsDeleted = 0
    )
    SELECT Id, FullName, JobTitle, ManagerId, Depth FROM Org
    OPTION (MAXRECURSION 50)
    """).ToListAsync(ct);
```

The interpolated `{id}` becomes a SQL parameter, not string concatenation, so this is safe from injection. Never use `SqlQueryRaw` with user input pasted into the string. Raw SQL does **not** apply global query filters, so the `IsDeleted = 0` checks must be written by hand. Also, `SqlQuery<T>` composes the SQL into a subquery if you add LINQ operators after it, and SQL Server does not allow a CTE inside a subquery; keep LINQ after it to a minimum (`ToListAsync` only) or move the CTE into a view or stored procedure.

Turn the flat list into a tree in C#:

```csharp
public record OrgTreeNode(int Id, string FullName, string? JobTitle, int Depth, List<OrgTreeNode> Reports);

static OrgTreeNode BuildTree(IReadOnlyList<OrgNode> nodes)
{
    var lookup = nodes.ToDictionary(n => n.Id, n => new OrgTreeNode(n.Id, n.FullName, n.JobTitle, n.Depth, []));
    foreach (var n in nodes.Where(n => n.Depth > 0))
        lookup[n.ManagerId!.Value].Reports.Add(lookup[n.Id]);
    return lookup[nodes.Single(n => n.Depth == 0).Id];
}
```

Write the `/chain` endpoint the same way, recursing upward (`JOIN Chain c ON e.Id = c.ManagerId`).

**Done when:** the CEO's org chart returns every non-deleted employee nested correctly, using one SQL statement (check the logs).

### Milestone 6: CSV import and export

Import with `IFormFile`. Minimal APIs require `.DisableAntiforgery()` for form uploads unless you set up antiforgery tokens; for a token-authenticated API that is normal.

```csharp
app.MapPost("/api/employees/import", async (IFormFile file, EmployeeImporter importer, CancellationToken ct) =>
{
    if (file.Length == 0 || file.Length > 5 * 1024 * 1024)
        return Results.Problem("File must be between 1 byte and 5 MB.", statusCode: 400);
    if (!file.FileName.EndsWith(".csv", StringComparison.OrdinalIgnoreCase))
        return Results.Problem("Only .csv files are accepted.", statusCode: 400);

    await using var stream = file.OpenReadStream();
    var report = await importer.ImportAsync(stream, ct);   // { Inserted, Updated, Errors: [ { Row, Message } ] }
    return Results.Ok(report);
}).DisableAntiforgery();
```

Rules for a good importer: parse every row first and collect errors with row numbers; resolve departments and managers by `EmployeeNo` or email (not by ID); handle managers that appear later in the file (two passes: insert everyone, then set `ManagerId`); and wrap the write in a transaction so a failed import leaves nothing behind. Use CsvHelper or write a small parser, but remember quoted fields with commas (`"Smith, Jr."`).

Export by streaming rows instead of building one big string:

```csharp
app.MapGet("/api/employees/export", async (DirectoryDbContext db, HttpResponse res, CancellationToken ct) =>
{
    res.ContentType = "text/csv";
    res.Headers.ContentDisposition = "attachment; filename=employees.csv";
    await using var writer = new StreamWriter(res.Body);
    await writer.WriteLineAsync("EmployeeNo,FirstName,LastName,Email,Department,ManagerEmail");
    await foreach (var e in db.Employees.AsNoTracking()
        .Select(e => new { e.EmployeeNo, e.FirstName, e.LastName, e.Email,
                           Dept = e.Department!.Name, Mgr = e.Manager!.Email })
        .AsAsyncEnumerable().WithCancellation(ct))
    {
        await writer.WriteLineAsync(string.Join(',', Csv(e.EmployeeNo), Csv(e.FirstName),
            Csv(e.LastName), Csv(e.Email), Csv(e.Dept), Csv(e.Mgr)));
    }
});
```

`Csv()` quotes values containing commas, quotes or newlines, and prefixes values that begin with `=`, `+`, `-` or `@` with a `'` to block CSV formula injection when someone opens the file in Excel.

**Done when:** exporting, editing a job title in Excel and re-importing updates that employee, and a file with two bad rows reports exactly those rows and imports nothing.

### Milestone 7: Photo upload

Accept `image/jpeg` and `image/png` up to 2 MB. Check the first bytes (magic numbers) rather than trusting `ContentType` or the extension, generate the file name yourself (`{employeeId}-{Guid}.jpg`), and store outside `wwwroot` (local folder now, Azure Blob Storage later). Serve via the `GET` endpoint with `Results.File`. Delete the old photo when a new one is uploaded.

**Done when:** a renamed `.exe` with a `.png` extension is rejected, and a valid photo round-trips.

## 7. Stretch Goals

- Use SQL Server's `hierarchyid` type for the org tree and compare queries with the CTE approach.
- Full-text search on names and job titles (SQL Server Full-Text Search) or a `SOUNDEX`/`DIFFERENCE` "did you mean" feature.
- Temporal tables (`SYSTEM_VERSIONING`) to answer "who was Priya's manager on 1 March?"; EF Core supports mapping temporal tables.
- Move photos to Azure Blob Storage and return short-lived SAS URLs.
- Run large imports as a background job and return `202 Accepted` with a status URL.
- A Blazor or React org-chart viewer.

## 8. Testing & Deployment

- **Unit tests:** cycle detection, CSV escaping (commas, quotes, formula prefixes), tree building from a flat list, image magic-number checks.
- **Integration tests:** run against real SQL Server (Testcontainers for .NET) because the recursive CTE, filtered index and collation behaviour cannot be tested on SQLite or the in-memory provider. Cover soft delete hiding rows, the interceptor setting timestamps, import rollback on errors, and `org-chart` output.
- **Deploy:** container or App Service with Azure SQL; photos in Blob Storage. Set a request size limit for the import and photo endpoints (`RequestSizeLimit` / Kestrel limits).

## 9. Show It Off

- README: the ER diagram, a sample org-chart JSON, and a sample import error report.
- Include `sample-employees.csv` so reviewers can try the import in one step.
- Screenshot of SSMS showing the recursive CTE's execution plan.

Interview talking points:

1. Why `EmployeeSkill` is an explicit entity, and why the self-reference uses `DeleteBehavior.Restrict`.
2. How the interceptor turns deletes into updates, and its blind spots (`ExecuteUpdate`, raw SQL).
3. Why raw SQL is the right tool for the org chart, and how `SqlQuery` with interpolation stays parameterised.
4. Filtered unique index for soft-deleted rows.
5. Import design: validate first, two passes for managers, all-or-nothing transaction, CSV injection defence.

## 10. Checklist

- [ ] Entities, explicit join entity, self-referencing manager relationship
- [ ] Migrations with check constraint and filtered unique index; seed data 3 levels deep
- [ ] `AuditInterceptor` setting `CreatedAt`/`UpdatedAt`
- [ ] Soft delete via interceptor and global query filter; restore endpoint
- [ ] Employee and department CRUD with DTOs and validation
- [ ] Manager change with cycle detection
- [ ] Search with filters, whitelisted sorting and pagination
- [ ] Org chart via recursive CTE and `SqlQuery<T>`, built into a tree
- [ ] Management chain endpoint
- [ ] CSV import with row-level errors and transaction
- [ ] Streaming CSV export with formula-injection protection
- [ ] Photo upload with size and magic-number checks
- [ ] Integration tests on real SQL Server
- [ ] README with diagram, sample CSV and talking points
