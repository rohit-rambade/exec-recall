# Repository, Unit of Work & Clean Architecture with EF Core

Whether to wrap EF Core in repositories, what a useful repository looks like, the Specification pattern, Clean Architecture layering with the DbContext in Infrastructure, and CQRS-lite with EF for commands and projections or Dapper for queries.

## 1. EF Core Already Implements the Patterns

Martin Fowler's definitions:

- **Repository:** mediates between the domain and data mapping layers using a collection-like interface.
- **Unit of Work:** maintains a list of objects affected by a business transaction and coordinates writing out changes.

EF Core maps onto both:

| Pattern | EF Core | How |
| --- | --- | --- |
| Repository | `DbSet<Claim>` | `Add`, `Remove`, `Find`, LINQ queries as a collection |
| Unit of Work | `DbContext` | Change tracker records every change; `SaveChanges` commits them in one transaction |
| Identity Map | Change tracker | One instance per key per context |

```csharp
// The "repository + unit of work" you get for free
var claim = await db.Claims.FindAsync([1002], ct);    // repository
claim!.Status = ClaimStatus.Approved;                   // tracked change
db.Payments.Add(new Payment { ClaimId = 1003, Amount = 30000m });
await db.SaveChangesAsync(ct);                          // unit of work: both changes, one transaction
```

So the question is not "should I implement Repository and Unit of Work?" but "should I put **another** abstraction on top of the one EF already provides?"

## 2. The Debate

| Arguments **for** a repository layer | Arguments **against** (especially generic ones) |
| --- | --- |
| Keeps EF types out of the domain and application layers | `DbSet`/`DbContext` already are repository and unit of work |
| One place for aggregate loading rules (which `Include`s make a valid `Claim`) | Generic `IRepository<T>` hides EF features: projections, `AsNoTracking`, split queries, `ExecuteUpdate` |
| A seam for unit tests of handlers | Mocked repositories test nothing about SQL; you still need integration tests |
| Named, intention-revealing queries (`GetPendingForHospital`) | Leaky: returning `IQueryable<T>` exposes EF anyway |
| Allows swapping persistence (rarely needed in practice) | Extra code, extra indirection, duplicated method lists |
| Enforces aggregate boundaries (no repository for child entities) | `SaveChanges` per repository breaks the unit of work |

**A balanced position:** do not write a generic repository over EF. If you have a real domain model, write **aggregate-focused** repositories for the write side, and use direct, purpose-built queries (projections) for the read side.

## 3. The Generic Repository Anti-Pattern

```csharp
// ANTI-PATTERN
public interface IRepository<T> where T : class
{
    Task<T?> GetByIdAsync(int id);
    Task<IEnumerable<T>> GetAllAsync();                      // loads the whole table
    IQueryable<T> Query();                                   // leaks EF; callers write Include/AsNoTracking anyway
    Task<IEnumerable<T>> FindAsync(Expression<Func<T, bool>> predicate);   // no projection, no paging, no includes
    void Add(T entity);
    void Update(T entity);                                   // marks every column modified
    void Delete(T entity);
    Task SaveChangesAsync();                                 // each repository saves: unit of work broken
}

public class Repository<T>(ClaimsDbContext db) : IRepository<T> where T : class
{
    public async Task<IEnumerable<T>> GetAllAsync() => await db.Set<T>().ToListAsync();
    public void Update(T entity) => db.Set<T>().Update(entity);
    public Task SaveChangesAsync() => db.SaveChangesAsync();
    // ...
}
```

**What goes wrong**

- `IRepository<Claim>.FindAsync(c => c.Status == ClaimStatus.Pending)` returns full tracked entities with no related data, so the caller then loops and loads policies: N+1.
- `GetAllAsync()` on a 10-million-row table.
- A handler that updates a `Claim` and a `Payment` through two repositories calls `SaveChangesAsync` twice: two transactions.
- Every EF feature you need later (split query, `TagWith`, `ExecuteUpdate`) means adding a method to the generic interface for every entity.
- `IRepository<Policy>`, `IRepository<Hospital>`... for every table, including child entities that should only be changed through their aggregate root.

## 4. An Aggregate-Focused Repository

One repository per **aggregate root**, with methods expressed in domain language, returning fully loaded aggregates ready for behaviour. Saving goes through a unit-of-work interface (implemented by the DbContext).

```csharp
// Domain layer: no EF references
public interface IClaimRepository
{
    Task<Claim?> GetAsync(int claimId, CancellationToken ct);           // loads the aggregate (claim + payments)
    Task<bool> ExistsForPolicyOnDateAsync(int policyId, DateOnly date, CancellationToken ct);
    Task<int> NextIdAsync(CancellationToken ct);
    void Add(Claim claim);
}

public interface IUnitOfWork
{
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}
```

```csharp
// Infrastructure layer
internal sealed class ClaimRepository(ClaimsDbContext db) : IClaimRepository
{
    public Task<Claim?> GetAsync(int claimId, CancellationToken ct) =>
        db.Claims
          .Include(c => c.Payments)                                    // the aggregate's children
          .SingleOrDefaultAsync(c => c.ClaimId == claimId, ct);

    public Task<bool> ExistsForPolicyOnDateAsync(int policyId, DateOnly date, CancellationToken ct) =>
        db.Claims.AnyAsync(c => c.PolicyId == policyId && c.ClaimDate == date, ct);

    public async Task<int> NextIdAsync(CancellationToken ct) =>
        await db.Database.SqlQuery<int>($"SELECT NEXT VALUE FOR dbo.ClaimIds AS Value").SingleAsync(ct);

    public void Add(Claim claim) => db.Claims.Add(claim);
}

// The DbContext is the unit of work
public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options) : DbContext(options), IUnitOfWork { /* ... */ }

builder.Services.AddScoped<IClaimRepository, ClaimRepository>();
builder.Services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<ClaimsDbContext>());
```

```csharp
// Application layer: a command handler uses the domain abstractions only
public sealed class ApproveClaimHandler(IClaimRepository claims, IUnitOfWork uow)
{
    public async Task<Result> Handle(ApproveClaim cmd, CancellationToken ct)
    {
        var claim = await claims.GetAsync(cmd.ClaimId, ct);
        if (claim is null) return Result.NotFound();

        claim.Approve(cmd.ApprovedAmount);           // domain rule lives on the entity
        await uow.SaveChangesAsync(ct);              // one transaction for everything changed
        return Result.Ok();
    }
}
```

**When a repository adds value**

- A rich domain model with aggregates and invariants (DDD).
- You want the Domain/Application projects to have **no** EF Core package reference.
- Aggregate loading is non-trivial (several includes, filters) and must be consistent everywhere.
- You need a seam to unit test handlers quickly (still integration test the repository).

**When it does not:** CRUD apps, read-heavy APIs, small services. Inject `ClaimsDbContext` directly into handlers or services; that is fine and widely recommended.

## 5. The Specification Pattern

A specification is an object that describes a query: criteria, includes, ordering and paging. It keeps query definitions in the domain/application layer without hand-writing a repository method for each, while EF still translates them to SQL.

```csharp
// Application (or Domain) layer
public abstract class Specification<T>
{
    public Expression<Func<T, bool>>? Criteria { get; private set; }
    public List<Expression<Func<T, object>>> Includes { get; } = [];
    public Expression<Func<T, object>>? OrderBy { get; private set; }
    public Expression<Func<T, object>>? OrderByDescending { get; private set; }
    public int? Skip { get; private set; }
    public int? Take { get; private set; }
    public bool AsNoTracking { get; private set; }

    protected void Where(Expression<Func<T, bool>> criteria) => Criteria = criteria;
    protected void Include(Expression<Func<T, object>> include) => Includes.Add(include);
    protected void Order(Expression<Func<T, object>> key) => OrderBy = key;
    protected void OrderDesc(Expression<Func<T, object>> key) => OrderByDescending = key;
    protected void Page(int page, int size) { Skip = (page - 1) * size; Take = size; }
    protected void ReadOnly() => AsNoTracking = true;
}

public sealed class PendingClaimsAtHospitalSpec : Specification<Claim>
{
    public PendingClaimsAtHospitalSpec(int hospitalId, int page, int size)
    {
        Where(c => c.HospitalId == hospitalId && c.Status == ClaimStatus.Pending);
        Include(c => c.Policy);
        OrderDesc(c => c.ClaimDate);
        Page(page, size);
        ReadOnly();
    }
}
```

```csharp
// Infrastructure layer: turns a spec into an IQueryable
public static class SpecificationEvaluator
{
    public static IQueryable<T> Apply<T>(IQueryable<T> query, Specification<T> spec) where T : class
    {
        if (spec.AsNoTracking) query = query.AsNoTracking();
        if (spec.Criteria is not null) query = query.Where(spec.Criteria);
        query = spec.Includes.Aggregate(query, (q, inc) => q.Include(inc));
        if (spec.OrderBy is not null) query = query.OrderBy(spec.OrderBy);
        else if (spec.OrderByDescending is not null) query = query.OrderByDescending(spec.OrderByDescending);
        if (spec.Skip is not null) query = query.Skip(spec.Skip.Value);
        if (spec.Take is not null) query = query.Take(spec.Take.Value);
        return query;
    }
}

internal sealed class ClaimReadRepository(ClaimsDbContext db)
{
    public Task<List<Claim>> ListAsync(Specification<Claim> spec, CancellationToken ct) =>
        SpecificationEvaluator.Apply(db.Claims, spec).ToListAsync(ct);
}

var page1 = await reader.ListAsync(new PendingClaimsAtHospitalSpec(hospitalId: 1, page: 1, size: 10), ct);
// City Care pending: 1007 (2025-11-05, 15000)
```

```sql
-- Generated SQL (SQL Server, simplified)
SELECT [c].[ClaimId], ..., [p].[PolicyId], [p].[PolicyNo], ...
FROM [Claims] AS [c]
INNER JOIN [Policies] AS [p] ON [c].[PolicyId] = [p].[PolicyId]
WHERE [c].[HospitalId] = @hospitalId AND [c].[Status] = 'Pending'
ORDER BY [c].[ClaimDate] DESC
OFFSET @p ROWS FETCH NEXT @p0 ROWS ONLY
```

**Notes**

- `Expression<Func<T, object>>` for ordering boxes value-type keys (`DateOnly`); EF Core handles the `Convert` node for simple member access, but test it. Mature libraries use typed builders instead.
- **Ardalis.Specification** is a popular library with a richer builder (`Query.Where(...).Include(...).OrderBy(...)`), projections (`Specification<T, TResult>`), and EF Core evaluators. Check that the version you use supports your EF Core version.
- Specifications shine when the same query rules are reused (e.g. "active policy", "visible to tenant"). For one-off read models, a direct projection is clearer.
- Specs that return full entities have the over-fetching problem; add projection support or use them for the write side.

## 6. Clean Architecture Layering

Dependencies point **inwards**. The domain knows nothing about EF; Infrastructure implements the interfaces the inner layers define.

```mermaid
flowchart LR
    Api["ClaimsApi (Api)<br/>endpoints, DI, Program.cs"] --> App["Claims.Application<br/>commands, queries, DTOs, interfaces"]
    Api --> Infra["Claims.Infrastructure<br/>ClaimsDbContext, configurations, migrations, repositories, Dapper queries"]
    Infra --> App
    App --> Domain["Claims.Domain<br/>entities, value objects, domain rules"]
    Infra --> Domain
```

```text
src/
├─ Claims.Domain/                    (no package references)
│  ├─ Claims/Claim.cs                Approve(), Reject(), Settle()
│  ├─ Claims/ClaimStatus.cs
│  ├─ Policies/Policy.cs
│  ├─ Common/Money.cs                value object
│  └─ Abstractions/IClaimRepository.cs, IUnitOfWork.cs
├─ Claims.Application/               (references Domain)
│  ├─ Claims/ApproveClaim.cs         command + handler
│  ├─ Claims/GetClaimDetails.cs      query + handler, ClaimDetailsDto
│  └─ Abstractions/IClaimQueries.cs  read-side interface
├─ Claims.Infrastructure/            (references Application, Domain, EF Core, Dapper)
│  ├─ Persistence/ClaimsDbContext.cs
│  ├─ Persistence/Configurations/ClaimConfiguration.cs ...
│  ├─ Persistence/Migrations/
│  ├─ Persistence/Interceptors/AuditInterceptor.cs
│  ├─ Repositories/ClaimRepository.cs
│  ├─ Queries/ClaimQueries.cs        projections or Dapper
│  └─ DependencyInjection.cs         AddInfrastructure(this IServiceCollection, IConfiguration)
└─ ClaimsApi/                        (references Application, Infrastructure for DI only)
   ├─ Endpoints/ClaimEndpoints.cs
   └─ Program.cs
tests/
├─ Claims.Domain.Tests/              pure unit tests
└─ Claims.Infrastructure.Tests/      Testcontainers + Respawn
```

**Where EF things live**

| Item | Layer |
| --- | --- |
| Entities (`Claim`, `Policy`) | Domain (plain classes; EF maps them via Fluent API, no attributes) |
| `IEntityTypeConfiguration<T>` classes | Infrastructure |
| `ClaimsDbContext`, migrations, interceptors | Infrastructure |
| Repository and query **interfaces** | Domain (write side) / Application (read side) |
| Implementations | Infrastructure |
| DTOs | Application |
| `AddDbContext`, connection string | Infrastructure's `AddInfrastructure`, called from Api |

**Keeping entities EF-friendly without EF references:** private setters and a private parameterless constructor are fine (EF uses them); backing fields for collections (`private readonly List<Payment> _payments = []; public IReadOnlyCollection<Payment> Payments => _payments;`) are discovered by convention. Migrations: `dotnet ef migrations add X --project src/Claims.Infrastructure --startup-project src/ClaimsApi`.

**Pragmatic variant:** many teams let the Application layer reference EF Core and use `ClaimsDbContext` (or an `IClaimsDbContext` interface exposing `DbSet`s) directly in handlers. You lose persistence ignorance but gain every EF feature with no wrappers. Both are valid; choose deliberately.

## 7. CQRS-Lite with EF Core

Split **commands** (change state) from **queries** (read state) without separate databases or event sourcing.

| Side | Tooling | Shape |
| --- | --- | --- |
| Commands | EF Core with tracking: load aggregate, call domain method, `SaveChanges` | Entities, rules, concurrency tokens, interceptors |
| Queries | EF Core projections (`AsNoTracking` + `Select` to DTO) or Dapper SQL | DTOs shaped for the screen, no domain objects |

```csharp
// Query side: EF projection, no repository
internal sealed class ClaimQueries(ClaimsDbContext db) : IClaimQueries
{
    public Task<ClaimDetailsDto?> GetAsync(int id, CancellationToken ct) =>
        db.Claims.AsNoTracking()
          .Where(c => c.ClaimId == id)
          .Select(c => new ClaimDetailsDto(c.ClaimId, c.Policy.PolicyNo, c.Policy.Patient.Name,
                                           c.Hospital.Name, c.Amount, c.ApprovedAmount, c.Status.ToString()))
          .SingleOrDefaultAsync(ct);
}

// Query side: Dapper for a report, sharing EF's connection
internal sealed class ClaimReports(ClaimsDbContext db) : IClaimReports
{
    public async Task<IReadOnlyList<HospitalTotalsDto>> HospitalTotalsAsync(CancellationToken ct) =>
        (await db.Database.GetDbConnection().QueryAsync<HospitalTotalsDto>(new CommandDefinition("""
            SELECT h.Name AS Hospital, COUNT(c.ClaimId) AS ClaimCount, COALESCE(SUM(c.Amount), 0) AS TotalAmount
            FROM Hospitals h LEFT JOIN Claims c ON c.HospitalId = h.HospitalId
            GROUP BY h.Name ORDER BY TotalAmount DESC
            """, cancellationToken: ct))).AsList();
}
```

Benefits: commands stay rich and safe; queries stay fast and simple; each side can be optimised independently. Mediators (MediatR or a hand-rolled dispatcher) are optional plumbing; note MediatR's newer versions changed licensing, so check before adopting. See the EF Core vs Dapper Side by Side page.

## 8. Pointers

- The Design Patterns section's "Enterprise & Architectural Patterns" page covers Repository, Unit of Work, Specification and CQRS in general terms.
- The Web API section's "Clean Architecture & Project Design" page shows how the ClaimsApi projects are organised end to end, including vertical slices.
- The Capstone: Claims Data Layer with EF Core page builds the layered data layer described here.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `DbSet<T>` is a repository and `DbContext` is a unit of work (plus identity map).
- Generic `IRepository<T>` over EF is usually an anti-pattern: it hides projections, no-tracking and bulk operations, and breaks the unit of work if each repository saves.
- Aggregate-focused repositories (one per aggregate root, domain-language methods, `IUnitOfWork` for saving) add value in rich domain models.
- Specifications encapsulate criteria, includes, ordering and paging; an evaluator applies them to `IQueryable`.
- Clean Architecture: Domain (entities) ← Application (use cases, DTOs, interfaces) ← Infrastructure (DbContext, configurations, migrations, implementations) ← Api.
- CQRS-lite: commands via tracked aggregates, queries via projections or Dapper.
- Injecting `DbContext` directly into handlers is a legitimate, simpler choice.

**Cheat sheet**

```csharp
public interface IClaimRepository { Task<Claim?> GetAsync(int id, CancellationToken ct); void Add(Claim c); }
public interface IUnitOfWork { Task<int> SaveChangesAsync(CancellationToken ct = default); }
public class ClaimsDbContext(DbContextOptions<ClaimsDbContext> o) : DbContext(o), IUnitOfWork { }
services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<ClaimsDbContext>());

var claim = await repo.GetAsync(id, ct); claim!.Approve(amount); await uow.SaveChangesAsync(ct);   // command
db.Claims.AsNoTracking().Where(...).Select(c => new Dto(...));                                  // query

public sealed class PendingSpec : Specification<Claim>
{ public PendingSpec() { Where(c => c.Status == ClaimStatus.Pending); OrderDesc(c => c.ClaimDate); Page(1, 20); } }
SpecificationEvaluator.Apply(db.Claims, spec).ToListAsync(ct);
// dotnet ef migrations add Init --project src/Claims.Infrastructure --startup-project src/ClaimsApi
```

**Checklist**

- [ ] Explain how `DbSet` and `DbContext` implement Repository and Unit of Work
- [ ] List three problems with a generic `IRepository<T>`
- [ ] Write an aggregate repository plus `IUnitOfWork` implemented by the DbContext
- [ ] Write a `Specification<T>` and an evaluator with criteria, includes, ordering and paging
- [ ] Draw the Clean Architecture layers and place DbContext, configurations and migrations
- [ ] Run migrations with separate `--project` and `--startup-project`
- [ ] Implement a command with a tracked aggregate and a query with a projection

**Interview questions (short answers)**

1. **Is a repository needed with EF Core?** Not necessarily; `DbSet` is already a repository and `DbContext` a unit of work.
2. **Why is a generic repository over EF an anti-pattern?** It hides EF features, encourages over-fetching and N+1, and often breaks the unit of work.
3. **When does a repository make sense?** For aggregate roots in a rich domain, to keep EF out of the domain and centralise aggregate loading.
4. **Should a repository return `IQueryable`?** Usually not; it leaks EF and moves query logic to callers.
5. **Who calls `SaveChanges` in a repository design?** A unit of work (the DbContext behind `IUnitOfWork`), once per use case, not each repository.
6. **What is the Specification pattern?** An object describing a query (criteria, includes, order, paging) that an evaluator applies to `IQueryable`.
7. **Where does the DbContext live in Clean Architecture?** Infrastructure, with entity configurations and migrations.
8. **Can domain entities be EF-friendly without EF references?** Yes: Fluent API configuration, private setters/constructors and backing fields.
9. **What is CQRS-lite?** Separate command and query paths in one database: tracked aggregates for writes, projections or Dapper for reads.
10. **How do you mock data access in handler tests?** Mock your repository/query interfaces; test their EF implementations against a real database.
11. **What is an aggregate root?** The entity through which a cluster of related objects is loaded and changed as one consistency boundary (e.g. `Claim` with its payments).
12. **How do you run migrations when DbContext is in another project?** `--project` for the Infrastructure project, `--startup-project` for the Api.
