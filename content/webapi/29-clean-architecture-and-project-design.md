# Clean Architecture & Project Design

How to organise a Web API so it stays easy to change as it grows: layered (N-tier) design, Clean Architecture with separate Domain/Application/Infrastructure/Api projects, where each ClaimsApi type belongs, the Repository and Unit of Work debate with EF Core, CQRS with MediatR or a hand-rolled dispatcher, vertical slice architecture, and how to choose for your team.

## 1. Why Project Structure Matters

A single-project API with `Controllers/`, `Services/`, `Data/` is fine for a few endpoints. Problems appear as the code grows:

- **Business rules leak everywhere.** "Only a Pending claim can be approved" ends up in a controller, a service and a SQL script, and the copies drift apart.
- **Everything depends on everything.** Controllers new up `DbContext`, services return EF entities to the client, and a database change breaks the JSON contract.
- **Hard to test.** If the approval rule needs a real SQL Server to run, you write fewer tests.
- **Hard to replace infrastructure.** Moving from SQL Server to another store, or from SMTP to a queue, touches dozens of files.

Good structure answers three questions: *where does this code go*, *what may it depend on*, and *how do I test it in isolation*. There is no single correct structure; the goal is consistent boundaries that the whole team follows.

## 2. Layered (N-Tier) Architecture

The classic approach splits code by technical responsibility, with each layer calling the one below.

```text
Presentation (Controllers / Endpoints)
        |
Business Logic (Services)
        |
Data Access (DbContext / Repositories)
        |
Database (SQL Server)
```

In ClaimsApi as built on earlier pages, this is just folders in one project:

```text
ClaimsApi/
  Controllers/ClaimsController.cs     -> presentation
  Endpoints/ClaimEndpoints.cs         -> presentation (minimal API version)
  Dtos/ClaimDto.cs ...                -> API contracts
  Services/IClaimService.cs           -> business logic
  Services/ClaimService.cs
  Data/ClaimsDbContext.cs             -> data access
  Models/Claim.cs, Policy.cs ...      -> entities
  Middleware/, Validators/
  Program.cs
```

**Strengths:** simple, everyone understands it, very little ceremony.

**Weakness:** the business layer depends on the data layer. `ClaimService` references `ClaimsDbContext` directly, so the core rules are coupled to EF Core and SQL Server. Nothing stops a controller from skipping the service and querying the database.

## 3. Clean Architecture

Clean Architecture (also called Onion or Hexagonal / Ports and Adapters, with small differences) flips the dependency: **the business core depends on nothing; infrastructure depends on the core.**

```mermaid
flowchart TB
    subgraph Api["ClaimsApi.Api (controllers, endpoints, Program.cs)"]
        subgraph Infra["ClaimsApi.Infrastructure (EF Core, email, files)"]
        end
        subgraph App["ClaimsApi.Application (use cases, DTOs, interfaces)"]
            subgraph Domain["ClaimsApi.Domain (entities, rules)"]
            end
        end
    end
    Api --> App
    Api --> Infra
    Infra --> App
    App --> Domain
```

**The dependency rule:** source code dependencies point *inwards* only. Domain knows nothing about Application; Application knows nothing about EF Core or ASP.NET Core. Infrastructure *implements* interfaces that Application defines (dependency inversion).

| Project | Contains | References |
| --- | --- | --- |
| `ClaimsApi.Domain` | Entities (`Claim`, `Policy`, `Patient`, `Hospital`), `ClaimStatus`, domain rules and exceptions | nothing |
| `ClaimsApi.Application` | Use cases / services (`ClaimService`), DTOs, validators, interfaces like `IClaimsDbContext`, `IClock`, `IEmailSender` | Domain |
| `ClaimsApi.Infrastructure` | `ClaimsDbContext`, EF configurations and migrations, email/file/blob implementations | Application, Domain |
| `ClaimsApi.Api` | Controllers / endpoints, middleware, `Program.cs`, DI composition, auth setup | Application, Infrastructure |

The Api project references Infrastructure only to wire up DI (the "composition root"). Controllers should still only use Application types.

### Creating the solution

```bash
dotnet new sln -n ClaimsApi
dotnet new classlib -n ClaimsApi.Domain         -o src/ClaimsApi.Domain
dotnet new classlib -n ClaimsApi.Application    -o src/ClaimsApi.Application
dotnet new classlib -n ClaimsApi.Infrastructure -o src/ClaimsApi.Infrastructure
dotnet new webapi   -n ClaimsApi.Api --use-controllers -o src/ClaimsApi.Api
dotnet new xunit    -n ClaimsApi.UnitTests      -o tests/ClaimsApi.UnitTests

dotnet sln add src/**/*.csproj tests/**/*.csproj

dotnet add src/ClaimsApi.Application    reference src/ClaimsApi.Domain
dotnet add src/ClaimsApi.Infrastructure reference src/ClaimsApi.Application
dotnet add src/ClaimsApi.Api            reference src/ClaimsApi.Application src/ClaimsApi.Infrastructure
dotnet add tests/ClaimsApi.UnitTests    reference src/ClaimsApi.Application
```

Recent SDKs create the XML-based `.slnx` solution format by default (.NET 10); older ones create `.sln`. Both work with `dotnet sln`.

### Folder and project tree

```text
ClaimsApi.slnx
src/
  ClaimsApi.Domain/
    Entities/Claim.cs, Policy.cs, Patient.cs, Hospital.cs
    Enums/ClaimStatus.cs
    Exceptions/DomainException.cs
  ClaimsApi.Application/
    Abstractions/IClaimsDbContext.cs, IClock.cs
    Claims/
      ClaimDto.cs, CreateClaimRequest.cs, ApproveClaimRequest.cs
      IClaimService.cs, ClaimService.cs
      CreateClaimRequestValidator.cs
    DependencyInjection.cs          // AddApplication()
  ClaimsApi.Infrastructure/
    Data/ClaimsDbContext.cs
    Data/Configurations/ClaimConfiguration.cs
    Data/Migrations/
    Time/SystemClock.cs
    DependencyInjection.cs          // AddInfrastructure(config)
  ClaimsApi.Api/
    Controllers/ClaimsController.cs
    Endpoints/ClaimEndpoints.cs
    Middleware/
    Program.cs
tests/
  ClaimsApi.UnitTests/
  ClaimsApi.IntegrationTests/
```

### Where each type lives

| Type | Project | Why |
| --- | --- | --- |
| `Claim`, `ClaimStatus` | Domain | Core business concepts |
| "Only Pending can be approved" | Domain (method on `Claim`) or Application service | Rule must not depend on HTTP or EF |
| `ClaimDto`, `CreateClaimRequest` | Application | Use-case inputs/outputs; the Api exposes them as JSON |
| `IClaimService`, `ClaimService` | Application | Orchestrates a use case |
| `ClaimsDbContext`, migrations | Infrastructure | EF Core and SQL Server details |
| `ClaimsController`, middleware, `ProblemDetails` setup | Api | HTTP concerns |
| Connection string `"ClaimsDb"` | Api `appsettings.json` | Configuration is read at the composition root |

### Putting behaviour in the entity

A "rich" domain entity guards its own rules instead of letting any caller set `Status`:

```csharp
namespace ClaimsApi.Domain.Entities;

public class Claim
{
    public int ClaimId { get; set; }
    public int PolicyId { get; set; }
    public Policy? Policy { get; set; }
    public int HospitalId { get; set; }
    public Hospital? Hospital { get; set; }
    public DateOnly ClaimDate { get; set; }
    public decimal Amount { get; set; }
    public decimal? ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    public void Approve(decimal approvedAmount)
    {
        if (Status != ClaimStatus.Pending)
            throw new DomainException($"Claim {ClaimId} is {Status}; only Pending claims can be approved.");
        if (approvedAmount <= 0 || approvedAmount > Amount)
            throw new DomainException("ApprovedAmount must be > 0 and <= Amount.");

        ApprovedAmount = approvedAmount;
        Status = ClaimStatus.Approved;
    }

    public void Reject()
    {
        if (Status != ClaimStatus.Pending)
            throw new DomainException($"Claim {ClaimId} is {Status}; only Pending claims can be rejected.");
        ApprovedAmount = 0;
        Status = ClaimStatus.Rejected;
    }
}
```

EF Core can still populate `private set` properties. The global exception handler (see the Error Handling page) maps `DomainException` to a 400 or 409 ProblemDetails.

### Application depends on an abstraction, not on EF's concrete context

```csharp
namespace ClaimsApi.Application.Abstractions;

public interface IClaimsDbContext
{
    DbSet<Claim> Claims { get; }
    DbSet<Policy> Policies { get; }
    DbSet<Hospital> Hospitals { get; }
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}
```

This still references `Microsoft.EntityFrameworkCore` (for `DbSet<T>`) from Application. Many teams accept that pragmatic compromise: EF Core is already an abstraction. Purists replace it with repository interfaces (see section 4).

```csharp
namespace ClaimsApi.Application.Claims;

public class ClaimService(IClaimsDbContext db) : IClaimService
{
    public async Task<ClaimDto?> ApproveAsync(int id, ApproveClaimRequest request, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([id], ct);
        if (claim is null) return null;

        claim.Approve(request.ApprovedAmount);   // rule lives in the entity
        await db.SaveChangesAsync(ct);

        return await GetByIdAsync(id, ct);
    }
    // GetAllAsync, GetByIdAsync, CreateAsync ...
}
```

### Each layer registers its own services

```csharp
// ClaimsApi.Application/DependencyInjection.cs
public static class DependencyInjection
{
    public static IServiceCollection AddApplication(this IServiceCollection services)
    {
        services.AddScoped<IClaimService, ClaimService>();
        return services;
    }
}

// ClaimsApi.Infrastructure/DependencyInjection.cs
public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(config.GetConnectionString("ClaimsDb")));
        services.AddScoped<IClaimsDbContext>(sp => sp.GetRequiredService<ClaimsDbContext>());
        services.AddSingleton<IClock, SystemClock>();
        return services;
    }
}

// ClaimsApi.Api/Program.cs
builder.Services.AddApplication();
builder.Services.AddInfrastructure(builder.Configuration);
```

**Enforcing the rule:** project references already block Domain from using Infrastructure. Architecture tests (for example with the `NetArchTest.Rules` or `ArchUnitNET` packages) can additionally fail the build if, say, Application references `Microsoft.AspNetCore`.

## 4. Repository and Unit of Work with EF Core

**Repository pattern:** a collection-like interface (`IClaimRepository.GetByIdAsync`, `Add`, `Remove`) that hides data access. **Unit of Work:** groups several changes and commits them in one transaction (`IUnitOfWork.SaveChangesAsync`).

**The debate:** EF Core already implements both.

| EF Core type | Pattern it already is |
| --- | --- |
| `DbSet<Claim>` | Repository (query, `Add`, `Remove`, `Find`) |
| `DbContext` | Unit of Work (change tracking + `SaveChanges` in one transaction) |

Wrapping it again with a generic repository often adds cost and no value:

```csharp
// Anti-pattern: a generic repository that just forwards to DbSet
public interface IRepository<T> where T : class
{
    Task<T?> GetByIdAsync(int id);
    Task<List<T>> GetAllAsync();         // loads the whole table
    void Add(T entity);
}
```

- `GetAllAsync()` returning `List<T>` loses `IQueryable` composition, so filtering, paging and projection happen in memory or require ever more methods.
- Returning `IQueryable<T>` from the repository leaks EF anyway.
- You lose `Include`, `AsNoTracking`, `ExecuteUpdateAsync` and projections, or you re-expose them one by one.

**When a repository still helps:**

- **Specific (not generic) repositories** with intention-revealing methods that encapsulate a non-trivial query used in several places: `GetPendingForHospitalAsync(hospitalId)`.
- **Domain-Driven Design aggregates:** one repository per aggregate root, loading the whole aggregate consistently.
- **Mixed data access:** some queries in EF Core, some in Dapper or stored procedures behind the same interface.
- **Strict layering** where Application must not reference EF Core at all.

```csharp
public interface IClaimRepository
{
    Task<Claim?> GetForUpdateAsync(int claimId, CancellationToken ct);
    Task<IReadOnlyList<ClaimDto>> GetPendingForHospitalAsync(int hospitalId, CancellationToken ct);
    void Add(Claim claim);
}

public class ClaimRepository(ClaimsDbContext db) : IClaimRepository
{
    public Task<Claim?> GetForUpdateAsync(int claimId, CancellationToken ct) =>
        db.Claims.FirstOrDefaultAsync(c => c.ClaimId == claimId, ct);

    public async Task<IReadOnlyList<ClaimDto>> GetPendingForHospitalAsync(int hospitalId, CancellationToken ct) =>
        await db.Claims.AsNoTracking()
            .Where(c => c.HospitalId == hospitalId && c.Status == ClaimStatus.Pending)
            .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
                c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
            .ToListAsync(ct);

    public void Add(Claim claim) => db.Claims.Add(claim);
}
```

The Unit of Work is then just `ClaimsDbContext.SaveChangesAsync`, exposed as `IUnitOfWork` if Application must not see EF.

**Testing argument:** "repositories make testing easy" is weaker than it sounds. Mocking a repository tests your service against your *assumptions* about the query. Integration tests against a real database (see the Testing Web APIs page) catch the bugs that matter.

## 5. CQRS: Commands and Queries

**Command Query Responsibility Segregation** separates operations that change state from operations that read it.

| | Command | Query |
| --- | --- | --- |
| Purpose | Change state | Return data |
| Examples | `CreateClaim`, `ApproveClaim`, `RejectClaim` | `GetClaimById`, `GetClaimsForPolicy` |
| Returns | Nothing, an id, or a result/error | DTOs |
| Data access | Load tracked entity, apply rules, `SaveChanges` | `AsNoTracking` projection, Dapper, a view, or a read replica |
| Validation | Business rules | Usually just paging/filter checks |

CQRS does **not** require two databases or event sourcing. In most APIs it simply means separate handler classes for reads and writes, so the read side can be optimised freely (projections, raw SQL, caching) without disturbing the write rules.

### With MediatR

MediatR is an in-process mediator: the controller sends a request object; MediatR finds the one handler for it.

```csharp
// Application/Claims/ApproveClaim.cs
public record ApproveClaimCommand(int ClaimId, decimal ApprovedAmount) : IRequest<ClaimDto?>;

public class ApproveClaimHandler(IClaimsDbContext db, ISender sender)
    : IRequestHandler<ApproveClaimCommand, ClaimDto?>
{
    public async Task<ClaimDto?> Handle(ApproveClaimCommand cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct);
        if (claim is null) return null;

        claim.Approve(cmd.ApprovedAmount);
        await db.SaveChangesAsync(ct);
        return await sender.Send(new GetClaimByIdQuery(cmd.ClaimId), ct);
    }
}

public record GetClaimByIdQuery(int ClaimId) : IRequest<ClaimDto?>;

public class GetClaimByIdHandler(IClaimsDbContext db) : IRequestHandler<GetClaimByIdQuery, ClaimDto?>
{
    public Task<ClaimDto?> Handle(GetClaimByIdQuery q, CancellationToken ct) =>
        db.Claims.AsNoTracking()
            .Where(c => c.ClaimId == q.ClaimId)
            .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
                c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
            .FirstOrDefaultAsync(ct);
}
```

```csharp
// Program.cs
builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<GetClaimByIdQuery>());

// Controller
[HttpPost("{id:int}/approve")]
[Authorize(Policy = "CanApproveClaims")]
public async Task<ActionResult<ClaimDto>> Approve(int id, ApproveClaimRequest req, ISender sender, CancellationToken ct)
{
    var result = await sender.Send(new ApproveClaimCommand(id, req.ApprovedAmount), ct);
    return result is null ? NotFound() : Ok(result);
}
```

**Pipeline behaviours** wrap every handler, which is MediatR's main real benefit: validation, logging, timing and transactions in one place.

```csharp
public class ValidationBehavior<TRequest, TResponse>(IEnumerable<IValidator<TRequest>> validators)
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken ct)
    {
        var failures = validators.Select(v => v.Validate(request)).SelectMany(r => r.Errors).ToList();
        if (failures.Count > 0) throw new ValidationException(failures);
        return await next();
    }
}
// cfg.AddOpenBehavior(typeof(ValidationBehavior<,>));
```

**Licensing note:** in 2025 MediatR's author announced that MediatR (and AutoMapper) were moving to a commercial licence for newer versions, with a free tier for smaller organisations and earlier versions remaining under their original open-source licence. Check the current terms before adopting it in a company project, and be ready to explain the alternatives in an interview.

### Hand-rolled alternative (no package)

For most APIs, plain handler classes registered in DI are enough:

```csharp
public interface ICommandHandler<in TCommand, TResult>
{
    Task<TResult> HandleAsync(TCommand command, CancellationToken ct);
}

public interface IQueryHandler<in TQuery, TResult>
{
    Task<TResult> HandleAsync(TQuery query, CancellationToken ct);
}

public class ApproveClaimHandler(IClaimsDbContext db) : ICommandHandler<ApproveClaimCommand, bool>
{
    public async Task<bool> HandleAsync(ApproveClaimCommand cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct);
        if (claim is null) return false;
        claim.Approve(cmd.ApprovedAmount);
        await db.SaveChangesAsync(ct);
        return true;
    }
}

// Registration
builder.Services.AddScoped<ICommandHandler<ApproveClaimCommand, bool>, ApproveClaimHandler>();

// Minimal API: inject the handler directly
app.MapPost("/api/claims/{id:int}/approve",
    async (int id, ApproveClaimRequest req, ICommandHandler<ApproveClaimCommand, bool> handler, CancellationToken ct) =>
        await handler.HandleAsync(new ApproveClaimCommand(id, req.ApprovedAmount), ct)
            ? Results.NoContent()
            : Results.NotFound())
   .RequireAuthorization("CanApproveClaims");
```

Cross-cutting behaviour can be added with decorators (for example via the `Scrutor` package's `Decorate`) or with endpoint filters. Injecting the handler directly is also easier to navigate: "Go to definition" lands on the real code, which MediatR's indirection hides.

## 6. Vertical Slice Architecture

Instead of splitting by *technical layer* (all controllers together, all services together), vertical slices split by **feature**. Everything for one use case lives in one folder or even one file: endpoint, request/response, validator, handler and query.

```text
ClaimsApi/
  Features/
    Claims/
      CreateClaim.cs          // endpoint + request + validator + handler
      ApproveClaim.cs
      RejectClaim.cs
      GetClaimById.cs
      GetClaimsForPolicy.cs
    Hospitals/
      GetHospitals.cs
  Data/ClaimsDbContext.cs
  Models/ ...
  Program.cs
```

```csharp
// Features/Claims/GetClaimById.cs
namespace ClaimsApi.Features.Claims;

public static class GetClaimById
{
    public static void Map(IEndpointRouteBuilder app) =>
        app.MapGet("/api/claims/{id:int}", Handle).WithName("GetClaimById");

    private static async Task<Results<Ok<ClaimDto>, NotFound>> Handle(
        int id, ClaimsDbContext db, CancellationToken ct)
    {
        var dto = await db.Claims.AsNoTracking()
            .Where(c => c.ClaimId == id)
            .Select(c => new ClaimDto(c.ClaimId, c.Policy!.PolicyNo, c.Policy.Patient!.Name,
                c.Hospital!.Name, c.ClaimDate, c.Amount, c.ApprovedAmount, c.Status.ToString()))
            .FirstOrDefaultAsync(ct);

        return dto is null ? TypedResults.NotFound() : TypedResults.Ok(dto);
    }
}
```

**Ideas behind it:**

- Minimise coupling *between* slices, maximise cohesion *within* a slice.
- Each slice picks its own approach: a simple query uses `DbContext` directly; a complex write uses a rich domain model.
- Adding a feature means adding files, rarely editing shared ones, so fewer merge conflicts.
- Shared code (the domain entities, `DbContext`, cross-cutting behaviour) still exists, but it is kept small.

Vertical slices and Clean Architecture can be combined: slices inside the Application project, with Domain and Infrastructure still separate.

## 7. Comparison

| | Layered (single project) | Clean Architecture | Vertical Slice |
| --- | --- | --- | --- |
| Organised by | Technical layer (folders) | Layer (projects), dependencies point inwards | Feature |
| Projects | 1 | 4+ | 1 (or few) |
| Ceremony | Low | High (interfaces, mapping, DI per layer) | Low to medium |
| Core independent of EF/ASP.NET | No | Yes | Not necessarily |
| Adding a feature touches | Controller, service, DTO, maybe repository | Several projects | One folder |
| Unit testing business rules | Harder (service uses DbContext) | Easy (Domain/Application isolated) | Per slice; leans on integration tests |
| Risk | Business logic in controllers, "big ball of mud" | Over-abstraction, layers that only forward calls | Duplication between slices if nobody refactors |
| Good fit | Small APIs, prototypes, CRUD | Long-lived, rule-heavy domains, large teams | Feature-heavy APIs, teams that ship features end to end |

## 8. Choosing for Your Team

**Small team / small API (1 to 5 developers, mostly CRUD):**
- One project with folders (`Controllers/`, `Services/`, `Data/`, `Dtos/`), as ClaimsApi uses throughout this section.
- Use `DbContext` directly in services; no generic repository.
- Keep business rules in services or entity methods, never in controllers.
- Separate DTOs from entities from day one; that is the boundary that matters most.

**Medium API with real business rules:**
- Move rules into the entities (rich model) and test them with plain unit tests.
- Consider vertical slices for features, or split into Domain + Application + Api only when the folder structure stops being enough.

**Large team / long-lived system:**
- Clean Architecture with separate projects so the compiler enforces boundaries.
- Add architecture tests, CQRS handlers, and pipeline behaviours (MediatR or hand-rolled) for cross-cutting concerns.
- Consider a modular monolith (one deployable, modules per business area: Claims, Policies, Billing) before splitting into microservices.

**Rules of thumb:**
- Start simple; extract a layer when you feel the pain, not before.
- Each abstraction must earn its place: if an interface has one implementation and is never mocked or swapped, question it.
- Consistency beats perfection. A mediocre structure everyone follows beats a perfect one half the team ignores.
- Do not let an architecture template decide your design. Read the template code and delete what you do not need.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Layered architecture splits by technical concern; the business layer depends on data access.
- Clean Architecture inverts that: Domain at the centre depends on nothing, Infrastructure implements interfaces declared in Application, Api is the composition root.
- The dependency rule: dependencies point inwards only, enforced by project references and optionally architecture tests.
- Entities, enums and domain rules go in Domain; DTOs, services/handlers and interfaces in Application; `DbContext`, migrations and external services in Infrastructure; controllers, middleware and `Program.cs` in Api.
- `DbSet<T>` is already a repository and `DbContext` already a unit of work. Avoid generic repositories; use specific repositories only when they add meaning.
- CQRS separates commands (change state) from queries (read data). It does not require separate databases.
- MediatR adds pipeline behaviours but also indirection, and its newer versions moved to a commercial licence in 2025 (check current terms). Plain handler classes work fine.
- Vertical slices organise by feature, reducing cross-feature coupling.
- Choose the simplest structure that keeps business rules isolated and testable.

**Cheat sheet**

```csharp
// Clean Architecture references
// Domain <- Application <- Infrastructure
//                ^               ^
//                +----- Api -----+   (composition root)

// Composition root
builder.Services.AddApplication();                       // services, handlers, validators
builder.Services.AddInfrastructure(builder.Configuration); // DbContext, clock, email

// Rich entity method
public void Approve(decimal amount)
{
    if (Status != ClaimStatus.Pending) throw new DomainException("Only Pending claims can be approved.");
    if (amount <= 0 || amount > Amount) throw new DomainException("ApprovedAmount must be > 0 and <= Amount.");
    (ApprovedAmount, Status) = (amount, ClaimStatus.Approved);
}

// CQRS with MediatR
public record ApproveClaimCommand(int ClaimId, decimal ApprovedAmount) : IRequest<ClaimDto?>;
builder.Services.AddMediatR(c => c.RegisterServicesFromAssemblyContaining<ApproveClaimCommand>());
var dto = await sender.Send(new ApproveClaimCommand(id, req.ApprovedAmount), ct);

// Hand-rolled
public interface ICommandHandler<in TCmd, TResult> { Task<TResult> HandleAsync(TCmd cmd, CancellationToken ct); }
builder.Services.AddScoped<ICommandHandler<ApproveClaimCommand, bool>, ApproveClaimHandler>();
```

**Checklist**

- [ ] Explain the difference between layered and Clean Architecture with a diagram
- [ ] State the dependency rule and how project references enforce it
- [ ] Place `Claim`, `ClaimDto`, `ClaimService`, `ClaimsDbContext` and `ClaimsController` in the right project
- [ ] Move the "only Pending can be approved" rule into an entity method and unit test it
- [ ] Argue for and against a generic repository on top of EF Core
- [ ] Write a command and a query handler, with and without MediatR
- [ ] Add a validation pipeline behaviour or decorator
- [ ] Restructure two ClaimsApi endpoints as vertical slices
- [ ] Recommend a structure for a 3-person team and for a 30-person team

**Interview questions (short answers)**

1. **What is Clean Architecture?** A structure where business rules sit at the centre (Domain, Application) and depend on nothing external; infrastructure and UI depend inwards and implement the core's interfaces.
2. **What is the dependency rule?** Source code dependencies only point inwards, towards higher-level policy; inner layers never reference outer ones.
3. **How does Clean Architecture differ from N-tier?** In N-tier the business layer depends on the data layer; in Clean Architecture the data layer depends on interfaces owned by the business layer (dependency inversion).
4. **What is the composition root?** The one place (the Api's `Program.cs`) where all concrete implementations are wired into DI.
5. **Is a repository needed with EF Core?** Usually not: `DbSet` is a repository and `DbContext` a unit of work. Specific repositories can still help for shared complex queries, aggregates or strict layering.
6. **Why are generic repositories considered an anti-pattern with EF Core?** They hide useful features (Include, projection, AsNoTracking), push filtering into memory or leak `IQueryable`, and add code with no benefit.
7. **What is a Unit of Work?** An object that tracks a set of changes and commits them atomically; `DbContext.SaveChanges` does this.
8. **What is CQRS?** Separating commands that change state from queries that read state, so each can be modelled and optimised independently.
9. **Does CQRS require two databases?** No. It can be just separate handler classes using the same database; separate read stores are an optional extension.
10. **What does MediatR give you?** Decoupled request/handler dispatch and pipeline behaviours for cross-cutting concerns; the cost is indirection and, for newer versions, a commercial licence (2025 change).
11. **What is vertical slice architecture?** Organising code by feature so each use case's endpoint, request, validation and data access live together.
12. **What is an anemic domain model?** Entities that are only property bags while all rules live in services; a rich model puts behaviour like `Approve()` on the entity.
13. **Where should DTOs live?** In the Application layer (or with the feature slice), never in Domain; they are the use case's contract, not the business model.
14. **How do you stop someone breaking the layering?** Project references, internal visibility, code review and architecture tests (NetArchTest, ArchUnitNET).
15. **When is Clean Architecture overkill?** For small CRUD APIs or prototypes where the extra projects and interfaces cost more than the isolation they provide.
