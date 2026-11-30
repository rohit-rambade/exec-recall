# Enterprise & Architectural Patterns

The Gang of Four patterns work at class level; real business applications also lean on a set of larger patterns from Fowler's *Patterns of Enterprise Application Architecture*, Domain-Driven Design and distributed systems. This page covers the ones you meet in every .NET codebase: intent, a short C# snippet and when to use each, using the insurance claims domain.

## 1. Overview

| Pattern | One-line intent | Typical .NET home |
| --- | --- | --- |
| Repository | Collection-like access to aggregates, hiding persistence | Infrastructure project over EF Core |
| Unit of Work | Track changes and commit them as one transaction | `DbContext.SaveChangesAsync` |
| Specification | Encapsulate a business rule/query as a reusable object | Domain or Application layer |
| Result | Return success or failure as a value instead of throwing | Application services, handlers |
| Options | Strongly typed, validated configuration | `IOptions<T>` |
| Null Object | A do-nothing implementation instead of `null` checks | `NullLogger<T>` |
| Dependency Injection | Supply dependencies from outside | `IServiceCollection` |
| Service Layer | Application boundary that orchestrates use cases | `ClaimService`, handlers |
| CQRS | Separate models for writes (commands) and reads (queries) | Handlers, read DTOs |
| Domain Events | Announce that something happened in the domain | Entity event lists + dispatcher |
| Outbox | Publish integration messages reliably with the DB transaction | Outbox table + background worker |
| Pipes and Filters | Process data through a chain of independent steps | Middleware, `System.Threading.Channels` |
| MVC | Separate input handling, model and presentation | ASP.NET Core MVC / controllers |

Layering background for most of these is on the Clean Architecture & Project Design page in the Web API section.

## 2. Repository

**Intent:** mediate between the domain and data mapping using a collection-like interface, so business code asks for `Claim` objects instead of writing queries.

```csharp
public interface IClaimRepository
{
    Task<Claim?> GetAsync(int claimId, CancellationToken ct = default);
    Task<IReadOnlyList<Claim>> ListAsync(Specification<Claim> spec, CancellationToken ct = default);
    void Add(Claim claim);
    void Remove(Claim claim);
}

public sealed class EfClaimRepository(ClaimsDbContext db) : IClaimRepository
{
    public Task<Claim?> GetAsync(int id, CancellationToken ct = default) =>
        db.Claims.Include(c => c.Documents).FirstOrDefaultAsync(c => c.ClaimId == id, ct);

    public async Task<IReadOnlyList<Claim>> ListAsync(Specification<Claim> spec, CancellationToken ct = default) =>
        await db.Claims.Where(spec.ToExpression()).ToListAsync(ct);

    public void Add(Claim claim) => db.Claims.Add(claim);
    public void Remove(Claim claim) => db.Claims.Remove(claim);
}
```

**When to use:** a rich domain with aggregates you want to test without a database, or when several data sources sit behind one model. **When not to:** a simple CRUD API on EF Core: `DbSet<T>` already is a repository, and a generic `IRepository<T>` that re-exposes `IQueryable` adds a layer with no value. Keep repositories per aggregate, not per table. Trade-offs are discussed on the EF Core in Depth page.

## 3. Unit of Work

**Intent:** keep a list of objects affected by a business transaction and write all changes in one go, so either everything is saved or nothing is.

```csharp
public interface IUnitOfWork
{
    Task<int> SaveChangesAsync(CancellationToken ct = default);
}

// The DbContext already is a Unit of Work: it tracks changes and commits them in one transaction
public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> options)
    : DbContext(options), IUnitOfWork
{
    public DbSet<Claim> Claims => Set<Claim>();
    public DbSet<Policy> Policies => Set<Policy>();
}

public sealed class ApproveClaimHandler(IClaimRepository claims, IUnitOfWork uow)
{
    public async Task HandleAsync(int claimId, decimal approved, CancellationToken ct)
    {
        var claim = await claims.GetAsync(claimId, ct) ?? throw new KeyNotFoundException();
        claim.Approve(approved);              // change 1
        claims.Add(Claim.FollowUpFor(claim)); // change 2
        await uow.SaveChangesAsync(ct);       // both committed atomically
    }
}
```

**When to use:** any use case that changes several objects that must stay consistent. With EF Core you get it for free; expose `IUnitOfWork` only if your Application layer must not reference EF Core. Use `db.Database.BeginTransactionAsync()` only when a use case spans several `SaveChanges` calls.

## 4. Specification

**Intent:** wrap a business rule ("claims pending more than 30 days at network hospitals") in an object that can be combined with others, reused across queries and tested in isolation. The EF Core-friendly form produces an `Expression<Func<T,bool>>` so the provider can translate it to SQL.

```csharp
public abstract class Specification<T>
{
    public abstract Expression<Func<T, bool>> ToExpression();

    private Func<T, bool>? _compiled;
    public bool IsSatisfiedBy(T entity) => (_compiled ??= ToExpression().Compile())(entity);

    public Specification<T> And(Specification<T> other) => new AndSpecification<T>(this, other);
    public Specification<T> Or(Specification<T> other)  => new OrSpecification<T>(this, other);
    public Specification<T> Not()                       => new NotSpecification<T>(this);

    public static implicit operator Expression<Func<T, bool>>(Specification<T> spec) => spec.ToExpression();
}

// Combining two lambdas needs one shared parameter: rewrite the right side's parameter
file sealed class ReplaceParameter(ParameterExpression from, ParameterExpression to) : ExpressionVisitor
{
    protected override Expression VisitParameter(ParameterExpression node) => node == from ? to : node;
}

file sealed class AndSpecification<T>(Specification<T> left, Specification<T> right) : Specification<T>
{
    public override Expression<Func<T, bool>> ToExpression()
    {
        var l = left.ToExpression(); var r = right.ToExpression();
        var body = Expression.AndAlso(l.Body,
            new ReplaceParameter(r.Parameters[0], l.Parameters[0]).Visit(r.Body)!);
        return Expression.Lambda<Func<T, bool>>(body, l.Parameters);
    }
}

file sealed class OrSpecification<T>(Specification<T> left, Specification<T> right) : Specification<T>
{
    public override Expression<Func<T, bool>> ToExpression()
    {
        var l = left.ToExpression(); var r = right.ToExpression();
        var body = Expression.OrElse(l.Body,
            new ReplaceParameter(r.Parameters[0], l.Parameters[0]).Visit(r.Body)!);
        return Expression.Lambda<Func<T, bool>>(body, l.Parameters);
    }
}

file sealed class NotSpecification<T>(Specification<T> inner) : Specification<T>
{
    public override Expression<Func<T, bool>> ToExpression()
    {
        var e = inner.ToExpression();
        return Expression.Lambda<Func<T, bool>>(Expression.Not(e.Body), e.Parameters);
    }
}

// Concrete rules
public sealed class PendingClaims : Specification<Claim>
{
    public override Expression<Func<Claim, bool>> ToExpression() => c => c.Status == ClaimStatus.Pending;
}

public sealed class HighValueClaims(decimal threshold) : Specification<Claim>
{
    public override Expression<Func<Claim, bool>> ToExpression() => c => c.Amount >= threshold;
}

// Usage: same object for SQL queries and in-memory checks
var spec = new PendingClaims().And(new HighValueClaims(40_000m));
var risky = await db.Claims.Where(spec.ToExpression()).ToListAsync();   // WHERE Status = 0 AND Amount >= 40000
bool needsReview = spec.IsSatisfiedBy(claim);                            // in memory
```

**When to use:** the same rule appears in queries, validation and UI filters; or rules need combining dynamically. **When not to:** one-off queries; a plain `Where` is clearer. Libraries such as Ardalis.Specification add includes, ordering and paging to the idea.

## 5. Result Pattern

**Intent:** return an explicit success-or-failure value for expected business failures instead of throwing exceptions, so callers must handle both paths.

```csharp
public sealed record Error(string Code, string Message);

public readonly record struct Result<T>
{
    public T? Value { get; }
    public Error? Error { get; }
    public bool IsSuccess => Error is null;

    private Result(T? value, Error? error) => (Value, Error) = (value, error);
    public static Result<T> Ok(T value) => new(value, null);
    public static Result<T> Fail(Error error) => new(default, error);

    public static implicit operator Result<T>(T value) => Ok(value);
    public static implicit operator Result<T>(Error error) => Fail(error);

    public TOut Match<TOut>(Func<T, TOut> ok, Func<Error, TOut> fail) => IsSuccess ? ok(Value!) : fail(Error!);
}

public static class ClaimErrors
{
    public static readonly Error NotFound = new("Claim.NotFound", "Claim does not exist");
    public static readonly Error OverLimit = new("Claim.OverLimit", "Approved amount exceeds claimed amount");
}

public Result<Claim> Approve(Claim claim, decimal amount) =>
    amount > claim.Amount ? ClaimErrors.OverLimit : claim with { ApprovedAmount = amount, Status = ClaimStatus.Approved };

// Endpoint
app.MapPost("/claims/{id}/approve", (int id, decimal amount, ClaimService svc) =>
    svc.Approve(id, amount).Match(
        ok   => Results.Ok(ok),
        fail => Results.Problem(fail.Message, statusCode: 422, title: fail.Code)));
```

**When to use:** expected outcomes such as validation failures, "not found", business rule violations. **When not to:** truly exceptional, unrecoverable situations (database down, bug); keep exceptions for those. See the Error Handling page in the Web API section for mapping to `ProblemDetails`.

## 6. Options Pattern

**Intent:** bind a configuration section to a strongly typed class, validate it at startup and inject it, rather than reading `IConfiguration["..."]` strings across the code.

```csharp
public sealed class ClaimLimitsOptions
{
    public const string Section = "ClaimLimits";
    [Range(1, 10_000_000)] public required decimal AutoApproveMax { get; init; }
    [Required] public string SettlementCurrency { get; init; } = "INR";
}

builder.Services.AddOptions<ClaimLimitsOptions>()
    .BindConfiguration(ClaimLimitsOptions.Section)
    .ValidateDataAnnotations()
    .ValidateOnStart();                                  // fail fast on bad config

public sealed class AutoApprover(IOptionsMonitor<ClaimLimitsOptions> limits)
{
    public bool CanAutoApprove(Claim c) => c.Amount <= limits.CurrentValue.AutoApproveMax;
}
```

**When to use:** always, for any group of related settings. Pick `IOptions<T>` (fixed at startup), `IOptionsSnapshot<T>` (per request) or `IOptionsMonitor<T>` (live reload, change callbacks). Full details are on the Configuration & the Options Pattern page.

## 7. Null Object

**Intent:** provide an object with neutral, do-nothing behaviour in place of `null`, so callers never need `if (x != null)`.

```csharp
public interface IFraudScorer { int Score(Claim claim); }

public sealed class NullFraudScorer : IFraudScorer
{
    public static readonly NullFraudScorer Instance = new();
    private NullFraudScorer() { }
    public int Score(Claim claim) => 0;                  // neutral: "no risk detected"
}

// Feature flag off in a region? Register the Null Object instead of sprinkling null checks
if (builder.Configuration.GetValue<bool>("Features:FraudScoring"))
    builder.Services.AddScoped<IFraudScorer, MlFraudScorer>();
else
    builder.Services.AddSingleton<IFraudScorer>(NullFraudScorer.Instance);
```

**When to use:** optional collaborators (loggers, metrics, notifiers) where "do nothing" is a valid behaviour. .NET ships `NullLogger<T>.Instance`, `NullLoggerFactory`, `Stream.Null`, `TextWriter.Null`. **When not to:** when absence is an error the caller must know about; a silent Null Object then hides bugs.

## 8. Dependency Injection

**Intent:** a class declares what it needs (usually through constructor parameters typed as interfaces) and a container or caller supplies it. This is the practical tool for the Dependency Inversion Principle (see the SOLID: Dependency Inversion Principle page).

```csharp
public sealed class ClaimService(
    IClaimRepository claims,
    IUnitOfWork uow,
    INotificationSender notifier,
    TimeProvider clock)                                 // even "now" is injected, for testability
{
    public async Task SubmitAsync(Claim claim, CancellationToken ct)
    {
        claims.Add(claim with { SubmittedAt = clock.GetUtcNow() });
        await uow.SaveChangesAsync(ct);
        await notifier.SendAsync(claim.PatientName, $"Claim {claim.ClaimId} received", ct);
    }
}

builder.Services.AddScoped<IClaimRepository, EfClaimRepository>();
builder.Services.AddScoped<IUnitOfWork>(sp => sp.GetRequiredService<ClaimsDbContext>());
builder.Services.AddSingleton<INotificationSender, EmailSender>();
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<ClaimService>();
```

**When to use:** essentially always in ASP.NET Core. Avoid the Service Locator anti-pattern (`sp.GetService<T>()` inside business code), and keep lifetimes consistent: no scoped services inside singletons. See the Dependency Injection page in the Web API section.

## 9. Service Layer

**Intent:** define the application's boundary as a set of use-case operations (submit claim, approve claim) that coordinate domain objects, repositories and infrastructure, keeping controllers thin.

```csharp
public sealed class ClaimApplicationService(IClaimRepository repo, IUnitOfWork uow, IPolicyService policies)
{
    public async Task<Result<int>> SubmitAsync(SubmitClaimRequest req, CancellationToken ct)
    {
        if (!await policies.IsActiveAsync(req.PolicyNo, ct))
            return new Error("Policy.Inactive", "Policy is not active");

        var claim = Claim.Create(req.PolicyNo, req.PatientName, req.HospitalName, req.Amount);
        repo.Add(claim);
        await uow.SaveChangesAsync(ct);
        return claim.ClaimId;
    }
}

// Controller/endpoint only translates HTTP <-> use case
app.MapPost("/claims", async (SubmitClaimRequest req, ClaimApplicationService svc, CancellationToken ct) =>
    (await svc.SubmitAsync(req, ct)).Match(id => Results.Created($"/claims/{id}", new { id }),
                                           e  => Results.BadRequest(e)));
```

**When to use:** whenever more than one entry point (API, background job, message consumer) runs the same use cases. **Pitfall:** services that hold all the logic while entities are bags of properties (anaemic domain model, see the Anti-Patterns & Code Smells page). Put rules that belong to an entity on the entity.

## 10. CQRS

**Intent:** Command Query Responsibility Segregation: use one model to change state (commands, which return little or nothing) and a different, optimised model to read state (queries, which never change anything).

```csharp
// Commands: go through the domain model and Unit of Work
public sealed record ApproveClaimCommand(int ClaimId, decimal Amount);

public sealed class ApproveClaimCommandHandler(ClaimsDbContext db)
{
    public async Task HandleAsync(ApproveClaimCommand cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct) ?? throw new KeyNotFoundException();
        claim.Approve(cmd.Amount);
        await db.SaveChangesAsync(ct);
    }
}

// Queries: skip the domain model, project straight to a DTO, no tracking
public sealed record ClaimSummaryDto(int ClaimId, string PatientName, string Hospital, decimal Amount, string Status);

public sealed class GetPendingClaimsQueryHandler(ClaimsDbContext db)
{
    public Task<List<ClaimSummaryDto>> HandleAsync(CancellationToken ct) =>
        db.Claims.AsNoTracking()
            .Where(c => c.Status == ClaimStatus.Pending)
            .Select(c => new ClaimSummaryDto(c.ClaimId, c.PatientName, c.HospitalName, c.Amount, c.Status.ToString()))
            .ToListAsync(ct);
}
```

**When to use:** read and write needs differ a lot (complex domain rules on writes, many dashboards on reads), or you need to scale reads separately. It does not require separate databases or event sourcing; the simple form above is one database, two code paths. **When not to:** simple CRUD, where it doubles the code. A mediator library (or a hand-written dispatcher) is optional; see the Mediator page.

## 11. Domain Events

**Intent:** let an entity record that something meaningful happened ("ClaimApproved") so other parts of the system can react, without the entity knowing who listens. It is the Observer idea applied at domain level.

```csharp
public interface IDomainEvent;
public sealed record ClaimApproved(int ClaimId, decimal ApprovedAmount, string PatientName) : IDomainEvent;

public abstract class Entity
{
    private readonly List<IDomainEvent> _events = [];
    public IReadOnlyList<IDomainEvent> DomainEvents => _events;
    protected void Raise(IDomainEvent e) => _events.Add(e);
    public void ClearEvents() => _events.Clear();
}

public sealed class Claim : Entity
{
    public int ClaimId { get; private set; }
    public string PatientName { get; private set; } = "";
    public decimal Amount { get; private set; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; }

    public void Approve(decimal amount)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException("Only pending claims can be approved");
        (ApprovedAmount, Status) = (amount, ClaimStatus.Approved);
        Raise(new ClaimApproved(ClaimId, amount, PatientName));
    }
}

public interface IDomainEventHandler<in T> where T : IDomainEvent { Task HandleAsync(T e, CancellationToken ct); }

// Dispatch after a successful save (override SaveChangesAsync or use an interceptor)
public override async Task<int> SaveChangesAsync(CancellationToken ct = default)
{
    var entities = ChangeTracker.Entries<Entity>().Select(e => e.Entity).Where(e => e.DomainEvents.Any()).ToList();
    var events = entities.SelectMany(e => e.DomainEvents).ToList();
    entities.ForEach(e => e.ClearEvents());

    int result = await base.SaveChangesAsync(ct);
    foreach (var e in events) await dispatcher.DispatchAsync(e, ct);   // resolves IDomainEventHandler<T>s from DI
    return result;
}
```

**When to use:** side effects (send email, update read model, award loyalty points) that should not clutter the entity or service. **Pitfall:** dispatching after commit means a handler failure does not roll back the save; when the reaction must leave the process reliably, use the Outbox.

## 12. Outbox

**Intent:** guarantee that a message to other services (an integration event) is published if and only if the database transaction commits, by saving the message in an outbox table inside the same transaction and publishing it later from a background worker.

```csharp
public sealed class OutboxMessage
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public required string Type { get; init; }
    public required string Payload { get; init; }
    public DateTimeOffset OccurredAt { get; init; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? ProcessedAt { get; set; }
}

// In the same SaveChanges as the claim update
db.Claims.Update(claim);
db.Outbox.Add(new OutboxMessage
{
    Type = nameof(ClaimApproved),
    Payload = JsonSerializer.Serialize(new ClaimApproved(claim.ClaimId, claim.ApprovedAmount, claim.PatientName))
});
await db.SaveChangesAsync(ct);                       // one transaction: claim + message

// Background publisher
public sealed class OutboxPublisher(IServiceScopeFactory scopes, IMessageBus bus) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(5));
        while (await timer.WaitForNextTickAsync(stop))
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            var batch = await db.Outbox.Where(m => m.ProcessedAt == null)
                                       .OrderBy(m => m.OccurredAt).Take(50).ToListAsync(stop);
            foreach (var msg in batch)
            {
                await bus.PublishAsync(msg.Type, msg.Payload, stop);   // at-least-once
                msg.ProcessedAt = DateTimeOffset.UtcNow;
            }
            await db.SaveChangesAsync(stop);
        }
    }
}
```

**When to use:** microservices or any system where a DB write must be followed by a message (avoids the "dual write" problem). Consumers must be idempotent because delivery is at-least-once. MassTransit and NServiceBus provide outboxes out of the box. See the Microservices with .NET Aspire page.

## 13. Pipes and Filters

**Intent:** break processing into independent steps (filters) connected by pipes, each taking input and producing output, so steps can be reordered, added or run in parallel.

```csharp
public interface IClaimFilter { ValueTask<Claim> ProcessAsync(Claim claim, CancellationToken ct); }

public sealed class NormaliseHospitalName : IClaimFilter
{
    public ValueTask<Claim> ProcessAsync(Claim c, CancellationToken ct) =>
        ValueTask.FromResult(c with { HospitalName = c.HospitalName.Trim().ToUpperInvariant() });
}
public sealed class ConvertCurrency(IFxRates fx) : IClaimFilter { /* ... */ }
public sealed class ScoreFraud(IFraudScorer scorer) : IClaimFilter { /* ... */ }

public sealed class ClaimPipeline(IEnumerable<IClaimFilter> filters)   // order = registration order
{
    public async ValueTask<Claim> RunAsync(Claim claim, CancellationToken ct)
    {
        foreach (var f in filters) claim = await f.ProcessAsync(claim, ct);
        return claim;
    }
}
```

For streaming between stages use `System.Threading.Channels` (`Channel<Claim>` per pipe) or TPL Dataflow. **When to use:** ETL, document processing, import jobs. ASP.NET Core middleware is the same idea (see the Middleware & the Request Pipeline page); it differs from Chain of Responsibility in that every filter normally runs, rather than one handler taking the request.

## 14. MVC

**Intent:** Model-View-Controller separates the model (data and rules), the view (presentation) and the controller (handles input, picks a model and a view). It is a compound of Observer (views watch models), Strategy (controller as the view's input strategy) and Composite (nested views) in the classic form.

```csharp
public sealed class ClaimsController(ClaimApplicationService svc) : Controller
{
    [HttpGet("/claims/{id:int}")]
    public async Task<IActionResult> Details(int id, CancellationToken ct)
    {
        var model = await svc.GetDetailsAsync(id, ct);          // Model
        return model is null ? NotFound() : View(model);        // View: Views/Claims/Details.cshtml
    }
}
```

**When to use:** server-rendered web apps (MVC, Razor Pages as a page-focused variant). In Web APIs the "view" is the JSON serialiser and `ApiController` is a slim controller. MVVM (WPF, MAUI) and component models (Blazor) are close relatives.

## 15. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `DbContext` is already a Unit of Work and `DbSet<T>` a repository; add your own only for real abstraction needs.
- Specifications should produce `Expression<Func<T,bool>>` so EF Core can translate them to SQL.
- Use Result for expected failures, exceptions for exceptional ones.
- Options pattern: bind, validate, `ValidateOnStart`, then inject `IOptions*`.
- Null Object replaces `null` checks for optional collaborators.
- CQRS can be just two code paths in one database; it does not imply event sourcing.
- Domain events decouple side effects inside the process; Outbox makes cross-service messaging reliable.
- Pipes and Filters run every step in order; Chain of Responsibility stops at the handler that deals with the request.

**Cheat sheet**

```csharp
// Repository + UoW
public interface IClaimRepository { Task<Claim?> GetAsync(int id, CancellationToken ct); void Add(Claim c); }
public interface IUnitOfWork { Task<int> SaveChangesAsync(CancellationToken ct = default); }

// Specification
public abstract class Specification<T> { public abstract Expression<Func<T, bool>> ToExpression(); }
db.Claims.Where(new PendingClaims().ToExpression());

// Result
Result<Claim> r = amount > claim.Amount ? new Error("OverLimit", "...") : claim;

// Options
builder.Services.AddOptions<ClaimLimitsOptions>().BindConfiguration("ClaimLimits").ValidateDataAnnotations().ValidateOnStart();

// Null Object
builder.Services.AddSingleton<ILogger<Foo>>(NullLogger<Foo>.Instance);

// CQRS
record ApproveClaimCommand(int ClaimId, decimal Amount);     // write
record ClaimSummaryDto(int ClaimId, decimal Amount);         // read, AsNoTracking + Select

// Domain event + Outbox
Raise(new ClaimApproved(ClaimId, amount, PatientName));
db.Outbox.Add(new OutboxMessage { Type = "ClaimApproved", Payload = json }); await db.SaveChangesAsync();
```

**Checklist**

- [ ] Explain why `DbContext` is a Unit of Work and `DbSet<T>` a repository
- [ ] Write an aggregate-specific repository interface (not a generic one)
- [ ] Build a `Specification<T>` with And/Or/Not that EF Core translates to SQL
- [ ] Return `Result<T>` from a service and map it to HTTP responses
- [ ] Bind and validate an options class with `ValidateOnStart`
- [ ] Replace a `null` check with a Null Object
- [ ] Split one feature into a command handler and a query handler
- [ ] Raise and dispatch a domain event after `SaveChanges`
- [ ] Sketch an outbox table and publisher, and explain idempotent consumers

**Interview questions (short answers)**

1. **What is the Repository pattern?** A collection-like abstraction over persistence for aggregates, hiding query and mapping details from business code.
2. **Is a generic repository over EF Core a good idea?** Usually not; `DbSet<T>` already is one. Prefer specific repositories per aggregate, or use `DbContext` directly in simple apps.
3. **What is Unit of Work?** Tracking all changes in a business transaction and committing them atomically; `DbContext.SaveChanges` does this.
4. **What is a Specification?** A business rule wrapped in an object that can be combined and reused; with EF Core it returns an expression tree for SQL translation.
5. **Why must a specification return `Expression<Func<T,bool>>` rather than `Func<T,bool>`?** A `Func` cannot be translated to SQL, so EF would load everything into memory first (or throw).
6. **Result pattern vs exceptions?** Result for expected failures that callers must handle; exceptions for unexpected, exceptional errors.
7. **`IOptions` vs `IOptionsSnapshot` vs `IOptionsMonitor`?** Singleton fixed at startup; per-request re-read; singleton with live reload and change notifications.
8. **What is a Null Object?** A neutral implementation of an interface used instead of `null`, such as `NullLogger<T>`.
9. **What is CQRS?** Separating write operations (commands through the domain model) from reads (queries projected to DTOs), possibly with different stores.
10. **Does CQRS require event sourcing?** No. They combine well but are independent.
11. **What are domain events?** Records of something meaningful that happened in the domain, raised by entities and handled elsewhere to decouple side effects.
12. **What problem does the Outbox pattern solve?** The dual write: saving to the database and publishing a message atomically, by storing the message in the same transaction and publishing later.
13. **Why must outbox consumers be idempotent?** Delivery is at-least-once; a message may be published twice if the worker crashes after publishing but before marking it processed.
14. **Pipes and Filters vs Chain of Responsibility?** Pipes and Filters pass data through every step; a chain typically stops at the handler that handles the request.
15. **What is the Service Layer?** The application boundary that exposes use cases and orchestrates domain objects and infrastructure, keeping controllers thin.
