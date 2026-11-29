# Task Manager API

A REST API for projects and tasks with tags, due dates, priorities and a status workflow. It is the ideal first Web API project: the domain is familiar, so all your attention goes on routing, persistence, validation, error responses and tests.

| | |
| --- | --- |
| **Level** | Intermediate |
| **Time** | 2–3 weekends |
| **Stack** | C# 14, .NET 10, ASP.NET Core minimal APIs, EF Core 10, SQLite then SQL Server, Scalar, xUnit |
| **You'll practise** | Minimal APIs with route groups, EF Core and migrations, DTOs, validation, ProblemDetails, filtering/sorting/pagination, OpenAPI, integration tests |

## 1. What You'll Build

A small backend for a to-do app like Todoist or Trello-lite. A user creates **projects**, adds **tasks** to them, labels tasks with **tags**, and moves each task through a fixed workflow:

```text
Todo ──► InProgress ──► Done
  │           │
  │           └──► Blocked ──► InProgress
  └──► Cancelled  (from Todo, InProgress or Blocked)
```

You start on SQLite (zero setup, one file), then switch to SQL Server by changing one line of configuration. The API documents itself with OpenAPI and a Scalar UI, returns RFC 9457 `ProblemDetails` for every error, and is covered by integration tests that run the real HTTP pipeline in memory.

There is no authentication in this project on purpose. The Blog Platform API with Auth project adds it.

## 2. Features

**Must have**

- CRUD for projects and tasks; a task always belongs to one project.
- Tags: create once, attach many to a task (many-to-many).
- Each task has a title, optional description, priority (`Low`, `Medium`, `High`, `Urgent`), optional due date and status.
- Status changes go through a dedicated endpoint that enforces the workflow above (`409 Conflict` for illegal moves).
- List tasks with filters (status, priority, tag, overdue, due before/after), sorting (due date, priority, created) and pagination.
- Validation errors return `400` with a `ValidationProblemDetails` body; not found returns `404 ProblemDetails`.
- OpenAPI document plus a Scalar UI in development.
- Integration tests for the main happy paths and failure paths.

**Nice to have**

- `GET /api/projects/{id}/summary` with counts per status and number overdue.
- `CompletedAt` stamped automatically when a task reaches `Done`.
- Bulk status update (`POST /api/tasks/bulk-status`).
- A `.http` file that exercises every endpoint.

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| Minimal API endpoints, route groups, typed results | Minimal APIs |
| Status codes, `Location` headers, CRUD shape | Building a CRUD API |
| `DbContext`, migrations, relationships | Entity Framework Core with SQL Server, EF Core in Depth |
| Request/response contracts, over-posting | DTOs & Mapping |
| Validating requests | Validation |
| `ProblemDetails`, global exception handler | Error Handling |
| Query string filters, `Skip`/`Take`, sort whitelist | Filtering, Sorting & Pagination |
| OpenAPI document, Scalar UI | API Documentation (OpenAPI) |
| `WebApplicationFactory`, test databases | Testing Web APIs |
| Enums, records, `switch` expressions | Pattern Matching, Immutability & Records |
| Querying with LINQ | LINQ |

## 4. Data Model

```mermaid
erDiagram
    PROJECT ||--o{ TASK_ITEM : contains
    TASK_ITEM }o--o{ TAG : "labelled with"
    PROJECT {
        int Id PK
        string Name
        string Description
        datetime CreatedAt
    }
    TASK_ITEM {
        int Id PK
        int ProjectId FK
        string Title
        string Description
        int Priority
        int Status
        date DueDate
        datetime CreatedAt
        datetime CompletedAt
    }
    TAG {
        int Id PK
        string Name
    }
```

Call the entity `TaskItem` and the enum `TaskItemStatus`, not `Task` and `TaskStatus`, so they never clash with `System.Threading.Tasks.Task` and `System.Threading.Tasks.TaskStatus` (both are in scope through implicit usings).

```csharp
// Domain/Entities.cs
namespace TaskManager.Domain;

public enum Priority { Low, Medium, High, Urgent }
public enum TaskItemStatus { Todo, InProgress, Blocked, Done, Cancelled }

public class Project
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public string? Description { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public List<TaskItem> Tasks { get; set; } = [];
}

public class TaskItem
{
    public int Id { get; set; }
    public int ProjectId { get; set; }
    public Project? Project { get; set; }
    public required string Title { get; set; }
    public string? Description { get; set; }
    public Priority Priority { get; set; } = Priority.Medium;
    public TaskItemStatus Status { get; set; } = TaskItemStatus.Todo;
    public DateOnly? DueDate { get; set; }
    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;
    public DateTime? CompletedAt { get; set; }
    public List<Tag> Tags { get; set; } = [];
}

public class Tag
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public List<TaskItem> Tasks { get; set; } = [];
}
```

The workflow belongs in the domain, not in the endpoint. A static lookup keeps it in one readable place:

```csharp
// Domain/TaskWorkflow.cs
namespace TaskManager.Domain;

public static class TaskWorkflow
{
    private static readonly Dictionary<TaskItemStatus, TaskItemStatus[]> Allowed = new()
    {
        [TaskItemStatus.Todo]       = [TaskItemStatus.InProgress, TaskItemStatus.Cancelled],
        [TaskItemStatus.InProgress] = [TaskItemStatus.Blocked, TaskItemStatus.Done, TaskItemStatus.Cancelled],
        [TaskItemStatus.Blocked]    = [TaskItemStatus.InProgress, TaskItemStatus.Cancelled],
        [TaskItemStatus.Done]       = [],
        [TaskItemStatus.Cancelled]  = []
    };

    public static bool CanMove(TaskItemStatus from, TaskItemStatus to) => Allowed[from].Contains(to);
}
```

## 5. API Endpoints

| Verb | Route | Purpose | Success | Failure |
| --- | --- | --- | --- | --- |
| `GET` | `/api/projects` | List projects | `200` | - |
| `GET` | `/api/projects/{id}` | One project | `200` | `404` |
| `POST` | `/api/projects` | Create project | `201` + `Location` | `400` |
| `PUT` | `/api/projects/{id}` | Update project | `204` | `400`, `404` |
| `DELETE` | `/api/projects/{id}` | Delete project and its tasks | `204` | `404` |
| `GET` | `/api/projects/{id}/tasks` | Tasks in a project (filter/sort/page) | `200` | `404` |
| `POST` | `/api/projects/{id}/tasks` | Create task in project | `201` | `400`, `404` |
| `GET` | `/api/tasks` | All tasks (filter/sort/page) | `200` | `400` |
| `GET` | `/api/tasks/{id}` | One task with tags | `200` | `404` |
| `PUT` | `/api/tasks/{id}` | Update title, description, priority, due date, tags | `204` | `400`, `404` |
| `POST` | `/api/tasks/{id}/status` | Change status | `200` | `400`, `404`, `409` |
| `DELETE` | `/api/tasks/{id}` | Delete task | `204` | `404` |
| `GET` | `/api/tags` | List tags | `200` | - |
| `POST` | `/api/tags` | Create tag | `201` | `400`, `409` duplicate |

Example query: `GET /api/tasks?status=InProgress&priority=High&tag=backend&overdue=true&sort=-dueDate&page=2&pageSize=20`.

## 6. Step-by-Step Build Plan

### Milestone 1: Project skeleton and SQLite

Create the project, add packages, define the `DbContext` and the first migration.

```bash
dotnet new webapi -n TaskManager.Api
cd TaskManager.Api
dotnet add package Microsoft.EntityFrameworkCore.Sqlite
dotnet add package Microsoft.EntityFrameworkCore.SqlServer
dotnet add package Microsoft.EntityFrameworkCore.Design
dotnet add package Scalar.AspNetCore
dotnet tool install --global dotnet-ef
```

```csharp
// Data/AppDbContext.cs
using Microsoft.EntityFrameworkCore;
using TaskManager.Domain;

namespace TaskManager.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : DbContext(options)
{
    public DbSet<Project> Projects => Set<Project>();
    public DbSet<TaskItem> Tasks => Set<TaskItem>();
    public DbSet<Tag> Tags => Set<Tag>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Project>().Property(p => p.Name).HasMaxLength(100);
        b.Entity<TaskItem>().Property(t => t.Title).HasMaxLength(200);
        b.Entity<TaskItem>().Property(t => t.Status).HasConversion<string>().HasMaxLength(20);
        b.Entity<TaskItem>().Property(t => t.Priority).HasConversion<string>().HasMaxLength(10);
        b.Entity<TaskItem>().HasIndex(t => new { t.ProjectId, t.Status });
        b.Entity<Tag>().HasIndex(t => t.Name).IsUnique();
        // Many-to-many: EF Core creates the join table TaskItemTag automatically.
    }
}
```

Storing enums as strings makes the database readable; sorting by priority then needs care (see Milestone 4).

**Done when:** `dotnet ef migrations add Initial` and `dotnet ef database update` create `tasks.db` with four tables.

### Milestone 2: Route groups and project CRUD

Keep `Program.cs` short. Each feature gets an extension method that maps a route group.

```csharp
// Program.cs (excerpt)
builder.Services.AddDbContext<AppDbContext>(o =>
    o.UseSqlite(builder.Configuration.GetConnectionString("Default")));
builder.Services.AddOpenApi();
builder.Services.AddProblemDetails();

var app = builder.Build();
app.UseExceptionHandler();
app.UseStatusCodePages();

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
    app.MapScalarApiReference();   // UI at /scalar
}

var api = app.MapGroup("/api");
api.MapProjectEndpoints();
api.MapTaskEndpoints();
api.MapTagEndpoints();
app.Run();

public partial class Program;   // lets the test project reference it
```

```csharp
// Endpoints/ProjectEndpoints.cs
namespace TaskManager.Endpoints;

public static class ProjectEndpoints
{
    public static RouteGroupBuilder MapProjectEndpoints(this RouteGroupBuilder api)
    {
        var g = api.MapGroup("/projects").WithTags("Projects");

        g.MapGet("/{id:int}", async Task<Results<Ok<ProjectDto>, NotFound>> (int id, AppDbContext db) =>
            await db.Projects.Where(p => p.Id == id)
                .Select(p => new ProjectDto(p.Id, p.Name, p.Description, p.Tasks.Count))
                .FirstOrDefaultAsync() is { } dto
                ? TypedResults.Ok(dto)
                : TypedResults.NotFound())
         .WithName("GetProject");

        g.MapPost("/", async (CreateProjectRequest req, AppDbContext db) =>
        {
            var project = new Project { Name = req.Name.Trim(), Description = req.Description };
            db.Projects.Add(project);
            await db.SaveChangesAsync();
            return TypedResults.CreatedAtRoute(
                new ProjectDto(project.Id, project.Name, project.Description, 0),
                "GetProject", new { id = project.Id });
        });

        // TODO: list, update, delete
        return g;
    }
}
```

`Results<Ok<T>, NotFound>` gives OpenAPI the exact response types without extra attributes.

**Done when:** all five project endpoints work from Scalar, and `POST` returns a correct `Location` header.

### Milestone 3: DTOs and validation

Define request and response records. Never bind straight to entities: a client must not be able to set `Status`, `CreatedAt` or `CompletedAt`.

```csharp
// Contracts/TaskContracts.cs
namespace TaskManager.Contracts;

public record CreateTaskRequest(
    [Required, StringLength(200, MinimumLength = 1)] string Title,
    [StringLength(2000)] string? Description,
    Priority Priority,
    DateOnly? DueDate,
    string[]? Tags);

public record ChangeStatusRequest(TaskItemStatus Status);

public record TaskDto(int Id, int ProjectId, string Title, string? Description, string Priority,
    string Status, DateOnly? DueDate, bool IsOverdue, string[] Tags);
```

.NET 10 adds built-in validation for minimal APIs (`builder.Services.AddValidation()`), which reads DataAnnotations on parameters and records and returns a `400 ValidationProblemDetails` automatically. On older versions use an endpoint filter or FluentValidation. Check the current docs, as the source generator has rules about where types must live.

```csharp
builder.Services.AddValidation();   // .NET 10+
```

Rules that need the database (does the tag exist? is the project name unique?) do not belong in attributes. Do those in the endpoint or a service and return `TypedResults.ValidationProblem(...)`.

**Done when:** an empty title, a 300-character title or an unknown priority value all return `400` with field-level errors.

### Milestone 4: Tasks, tags and the status workflow

Create tasks under a project, attach tags by name (create missing tags or reject them; pick one and document it), and implement the status endpoint.

```csharp
g.MapPost("/{id:int}/status", async Task<Results<Ok<TaskDto>, NotFound, ProblemHttpResult>> (
    int id, ChangeStatusRequest req, AppDbContext db, TimeProvider clock) =>
{
    var task = await db.Tasks.Include(t => t.Tags).FirstOrDefaultAsync(t => t.Id == id);
    if (task is null) return TypedResults.NotFound();

    if (!TaskWorkflow.CanMove(task.Status, req.Status))
        return TypedResults.Problem(
            statusCode: StatusCodes.Status409Conflict,
            title: "Invalid status transition",
            detail: $"A task cannot move from {task.Status} to {req.Status}.");

    task.Status = req.Status;
    task.CompletedAt = req.Status == TaskItemStatus.Done ? clock.GetUtcNow().UtcDateTime : null;
    await db.SaveChangesAsync();
    return TypedResults.Ok(task.ToDto(DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime)));
});
```

Inject `TimeProvider` (register `TimeProvider.System`) rather than calling `DateTime.UtcNow` directly; tests can then use a fake clock to check "overdue".

**Done when:** `Todo -> Done` returns `409`, `InProgress -> Done` returns `200` and stamps `CompletedAt`.

### Milestone 5: Filtering, sorting and pagination

Bind the query string to a record with `[AsParameters]` and build the query step by step. Whitelist sort fields; never pass a client string into `OrderBy` through reflection or raw SQL.

```csharp
public record TaskQuery(TaskItemStatus? Status, Priority? Priority, string? Tag, bool? Overdue,
    DateOnly? DueBefore, string? Sort = "dueDate", int Page = 1, int PageSize = 20);

public record PagedResult<T>(IReadOnlyList<T> Items, int Page, int PageSize, int TotalCount)
{
    public int TotalPages => (int)Math.Ceiling(TotalCount / (double)PageSize);
}

static IQueryable<TaskItem> ApplySort(IQueryable<TaskItem> q, string? sort) => sort switch
{
    "dueDate"   => q.OrderBy(t => t.DueDate == null).ThenBy(t => t.DueDate).ThenBy(t => t.Id),
    "-dueDate"  => q.OrderByDescending(t => t.DueDate).ThenBy(t => t.Id),
    "priority"  => q.OrderByDescending(t => t.Priority == Priority.Urgent ? 3
                                          : t.Priority == Priority.High ? 2
                                          : t.Priority == Priority.Medium ? 1 : 0).ThenBy(t => t.Id),
    "-created"  => q.OrderByDescending(t => t.CreatedAt).ThenBy(t => t.Id),
    _           => q.OrderBy(t => t.Id)
};
```

The explicit priority ranking is needed because enums are stored as strings; alphabetical order would put `High` before `Low` before `Medium` before `Urgent`. Always add a final `ThenBy(t => t.Id)` so paging is stable. Clamp `PageSize` (for example 1–100) and reject unknown sort keys with `400` rather than silently ignoring them.

**Done when:** filters combine with AND, the response includes `totalCount`, and page 2 never repeats rows from page 1.

### Milestone 6: Consistent errors

Every non-2xx response should be `application/problem+json`. `AddProblemDetails` + `UseExceptionHandler` + `UseStatusCodePages` covers unhandled exceptions and bare status codes. Add an `IExceptionHandler` for domain exceptions if you introduce them, and include a `traceId` extension so logs and responses can be matched.

```csharp
builder.Services.AddProblemDetails(o => o.CustomizeProblemDetails = ctx =>
    ctx.ProblemDetails.Extensions["traceId"] = ctx.HttpContext.TraceIdentifier);
```

**Done when:** a thrown exception gives a `500 ProblemDetails` with no stack trace outside Development.

### Milestone 7: Switch to SQL Server

Pick the provider from configuration so the same code runs on both.

```csharp
var provider = builder.Configuration["Database:Provider"] ?? "Sqlite";
builder.Services.AddDbContext<AppDbContext>(o => _ = provider switch
{
    "SqlServer" => o.UseSqlServer(builder.Configuration.GetConnectionString("SqlServer")),
    _           => o.UseSqlite(builder.Configuration.GetConnectionString("Sqlite"))
});
```

Migrations are provider-specific. Either keep two migration folders (separate migration assemblies) or, simpler, regenerate migrations when you make the switch and commit to SQL Server from then on. Run SQL Server 2022 in Docker for local work.

**Done when:** the full test suite and the `.http` file pass against SQL Server.

### Milestone 8: Integration tests

Use `WebApplicationFactory<Program>` and an in-memory SQLite connection that stays open for the lifetime of the factory (closing it deletes the database).

```csharp
public class ApiFactory : WebApplicationFactory<Program>
{
    private readonly SqliteConnection _conn = new("DataSource=:memory:");

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        _conn.Open();
        builder.ConfigureServices(services =>
        {
            services.RemoveAll<DbContextOptions<AppDbContext>>();
            services.AddDbContext<AppDbContext>(o => o.UseSqlite(_conn));
            using var scope = services.BuildServiceProvider().CreateScope();
            scope.ServiceProvider.GetRequiredService<AppDbContext>().Database.EnsureCreated();
        });
    }

    protected override void Dispose(bool disposing) { base.Dispose(disposing); _conn.Dispose(); }
}
```

```csharp
[Fact]
public async Task Moving_todo_straight_to_done_returns_409()
{
    var client = factory.CreateClient();
    var project = await (await client.PostAsJsonAsync("/api/projects", new { name = "Demo" }))
        .Content.ReadFromJsonAsync<ProjectDto>();
    var task = await (await client.PostAsJsonAsync($"/api/projects/{project!.Id}/tasks",
        new { title = "Write tests", priority = "High" })).Content.ReadFromJsonAsync<TaskDto>();

    var res = await client.PostAsJsonAsync($"/api/tasks/{task!.Id}/status", new { status = "Done" });

    Assert.Equal(HttpStatusCode.Conflict, res.StatusCode);
}
```

Enum values sent as strings need `JsonStringEnumConverter` configured (`ConfigureHttpJsonOptions`) in the API and in the test client options.

**Done when:** at least ten tests cover CRUD, validation, workflow, filters and paging, and they pass with `dotnet test`.

## 7. Stretch Goals

- Build a small React (Vite) or Blazor WebAssembly front end: a board with one column per status and drag-and-drop to change status. Enable CORS for the dev origin only.
- Add JWT authentication and make projects per-user (every query filtered by `OwnerId`).
- Add `ETag`/`If-Match` on `PUT` to stop lost updates.
- Add subtasks (self-referencing `ParentTaskId`) and prevent completing a parent with open children.
- Recurring tasks ("every Monday") generated by a background service.
- Replace offset paging with cursor paging for `/api/tasks`.
- Add health checks (`/health`) including a database check.

## 8. Testing & Deployment

- **Unit tests:** `TaskWorkflow.CanMove` for every pair of statuses (a `[Theory]` with `MemberData` covers all 25 cases), overdue calculation with a fixed `TimeProvider`.
- **Integration tests:** as in Milestone 8, plus filters, sort whitelist (`?sort=hack` returns `400`), page size clamping, duplicate tag returns `409`.
- **Run locally:** `dotnet run`, then open `/scalar`. Keep a `TaskManager.http` file in the repo.
- **Deploy:** publish to Azure App Service or a container; use Azure SQL in production and set `Database:Provider=SqlServer` through environment variables. Apply migrations as a deployment step (`dotnet ef migrations bundle`) rather than on startup.

## 9. Show It Off

- README: one-paragraph summary, the status diagram, an endpoint table, "run it in 2 commands" instructions, and a screenshot of the Scalar UI.
- Include the `.http` file and a short GIF of a task moving through the workflow.
- Show test output (`dotnet test` summary) or a CI badge from GitHub Actions.

Interview talking points:

1. Why the workflow lives in a domain class and returns `409` instead of `400` (the request is well-formed, the resource state forbids it).
2. How you prevent over-posting with request DTOs.
3. Why sorting is whitelisted and why every page query ends with a unique tiebreaker.
4. How the same code runs on SQLite and SQL Server, and what breaks when you swap providers (migrations, case sensitivity, date functions).
5. Why integration tests through `WebApplicationFactory` catch bugs that unit tests on endpoints would miss.

## 10. Checklist

- [ ] Solution created, packages installed, `AppDbContext` and initial migration on SQLite
- [ ] Route groups for projects, tasks and tags; `Program.cs` stays short
- [ ] Project CRUD with typed results and `Location` headers
- [ ] Request/response DTOs; no entity is bound or returned directly
- [ ] Built-in or filter-based validation returning `ValidationProblemDetails`
- [ ] Tasks with tags (many-to-many) and due dates
- [ ] Status endpoint enforcing the workflow with `409` on illegal moves
- [ ] Filtering, whitelisted sorting and clamped pagination with total count
- [ ] Global `ProblemDetails` for all errors, including `traceId`
- [ ] OpenAPI document and Scalar UI in Development
- [ ] Provider switch to SQL Server working
- [ ] Integration tests with `WebApplicationFactory` and in-memory SQLite
- [ ] README with diagram, endpoint table and screenshots
