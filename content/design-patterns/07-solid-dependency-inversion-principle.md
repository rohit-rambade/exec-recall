# SOLID: Dependency Inversion Principle

The "D" in SOLID: high-level business rules should not depend on low-level details such as databases, SMTP servers or HTTP clients. This page covers the definition, a claims refactoring, how DIP relates to Dependency Injection and Inversion of Control, wiring it up in ASP.NET Core, testing, and how it shapes project layers.

## 1. Definition

Robert C. Martin's two rules:

1. **High-level modules should not depend on low-level modules. Both should depend on abstractions.**
2. **Abstractions should not depend on details. Details should depend on abstractions.**

- A **high-level module** holds business policy: "approve a claim if the amount is within the policy limit, then notify the patient".
- A **low-level module** holds mechanism: "run this SQL", "open an SMTP connection".
- An **abstraction** is an interface (or abstract class) describing what the policy needs: `IClaimRepository`, `IEmailSender`.

The word **inversion** matters. In naive layered code, the business layer references the data layer, so source-code dependencies point the same way as the flow of control (business -> database). With DIP, the business layer **owns** the interface and the data layer **implements** it, so the source-code dependency now points *upward* from the detail to the policy. Control still flows down at runtime; the compile-time arrow is reversed.

```text
Without DIP                         With DIP
-----------                         --------
ClaimApprovalService                ClaimApprovalService --uses--> IClaimRepository (owned by Application)
        |                                                              ^
        v                                                              | implements
SqlClaimRepository                                            SqlClaimRepository (Infrastructure)
```

**Analogy:** a wall socket. Your laptop charger (high-level need: "give me power") depends on the socket standard, not on the power station. The power company (detail) also builds to that standard. You can switch from coal to solar without rewiring your laptop. The *consumer's* need defines the shape of the plug.

**Key point: abstractions are owned by the high-level layer.** `IClaimRepository` lives next to `ClaimApprovalService` in the Application project, and is shaped by what the service needs (`GetAsync`, `SaveAsync`), not by what SQL Server happens to offer. If the interface lives in the Infrastructure project, you have only added an interface, not inverted anything.

## 2. The Problem: a Service That News Up Its Details

```csharp
namespace Claims;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; init; }
    public required string PolicyNo { get; init; }
    public required string PatientName { get; init; }
    public required string PatientEmail { get; init; }
    public required string HospitalName { get; init; }
    public decimal Amount { get; init; }
    public decimal ApprovedAmount { get; set; }
    public ClaimStatus Status { get; set; } = ClaimStatus.Pending;
}

public class SqlClaimRepository
{
    private readonly string _cs = "Server=prod-sql;Database=Claims;Trusted_Connection=True";
    public Claim? Get(int id) { /* SqlConnection, SqlCommand ... */ return null; }
    public void Save(Claim claim) { /* UPDATE Claims SET ... */ }
}

public class SmtpEmailSender
{
    public void Send(string to, string subject, string body)
    {
        using var client = new System.Net.Mail.SmtpClient("smtp.company.local");
        client.Send("claims@company.local", to, subject, body);
    }
}

public class ClaimApprovalService
{
    private readonly SqlClaimRepository _repo = new();      // hard-wired detail
    private readonly SmtpEmailSender _email = new();        // hard-wired detail

    public void Approve(int claimId, decimal approvedAmount)
    {
        var claim = _repo.Get(claimId) ?? throw new KeyNotFoundException($"Claim {claimId}");
        if (approvedAmount > claim.Amount)
            throw new InvalidOperationException("Approved amount exceeds claimed amount");

        claim.ApprovedAmount = approvedAmount;
        claim.Status = ClaimStatus.Approved;
        _repo.Save(claim);

        _email.Send(claim.PatientEmail, "Claim approved",
            $"Claim {claim.ClaimId}: {approvedAmount:N0} approved");
    }
}
```

**What hurts**

- **Untestable:** you cannot unit test the approval rule without a real SQL Server and SMTP server.
- **Rigid:** switching to Cosmos DB, or from SMTP to SendGrid, means editing the business class.
- **Hidden dependencies:** the constructor signature says nothing about what the class needs.
- **Fragile builds:** the Application layer must reference `Microsoft.Data.SqlClient` and `System.Net.Mail`.
- **Configuration baked in:** connection strings and hosts are inside the classes.

## 3. Refactoring: Interfaces + Constructor Injection

**Step 1: define abstractions from the consumer's point of view (Application layer).**

```csharp
namespace Claims.Application;

public interface IClaimRepository
{
    Task<Claim?> GetAsync(int claimId, CancellationToken ct = default);
    Task SaveAsync(Claim claim, CancellationToken ct = default);
}

public interface IEmailSender
{
    Task SendAsync(string to, string subject, string body, CancellationToken ct = default);
}
```

**Step 2: the high-level service depends only on those abstractions (primary constructor, C# 12+).**

```csharp
namespace Claims.Application;

public class ClaimApprovalService(IClaimRepository repo, IEmailSender email)
{
    public async Task ApproveAsync(int claimId, decimal approvedAmount, CancellationToken ct = default)
    {
        var claim = await repo.GetAsync(claimId, ct)
                    ?? throw new KeyNotFoundException($"Claim {claimId}");

        if (claim.Status != ClaimStatus.Pending)
            throw new InvalidOperationException($"Claim {claimId} is {claim.Status}");
        if (approvedAmount > claim.Amount)
            throw new InvalidOperationException("Approved amount exceeds claimed amount");

        claim.ApprovedAmount = approvedAmount;
        claim.Status = ClaimStatus.Approved;
        await repo.SaveAsync(claim, ct);

        await email.SendAsync(claim.PatientEmail, "Claim approved",
            $"Claim {claim.ClaimId}: {approvedAmount:N0} of {claim.Amount:N0} approved", ct);
    }
}
```

**Step 3: details implement the abstractions (Infrastructure layer).**

```csharp
namespace Claims.Infrastructure;

public class SqlClaimRepository(ClaimsDbContext db) : IClaimRepository
{
    public Task<Claim?> GetAsync(int claimId, CancellationToken ct = default) =>
        db.Claims.FirstOrDefaultAsync(c => c.ClaimId == claimId, ct);

    public Task SaveAsync(Claim claim, CancellationToken ct = default) =>
        db.SaveChangesAsync(ct);
}

public class SmtpEmailSender(IOptions<SmtpOptions> options) : IEmailSender
{
    public async Task SendAsync(string to, string subject, string body, CancellationToken ct = default)
    {
        using var client = new SmtpClient(options.Value.Host, options.Value.Port);
        await client.SendMailAsync(new MailMessage(options.Value.From, to, subject, body), ct);
    }
}
```

**Step 4: composition happens at the edge (composition root).** In a console app you can wire by hand:

```csharp
var repo = new InMemoryClaimRepository(
[
    new Claim { ClaimId = 1001, PolicyNo = "POL-778", PatientName = "Ravi Kumar",
                PatientEmail = "ravi@example.com", HospitalName = "City Care", Amount = 45_000 }
]);
var service = new ClaimApprovalService(repo, new ConsoleEmailSender());
await service.ApproveAsync(1001, 40_000);
// [EMAIL] to ravi@example.com | Claim approved | Claim 1001: 40,000 of 45,000 approved

public class InMemoryClaimRepository(IEnumerable<Claim> seed) : IClaimRepository
{
    private readonly Dictionary<int, Claim> _claims = seed.ToDictionary(c => c.ClaimId);
    public Task<Claim?> GetAsync(int id, CancellationToken ct = default) =>
        Task.FromResult(_claims.GetValueOrDefault(id));
    public Task SaveAsync(Claim claim, CancellationToken ct = default)
    { _claims[claim.ClaimId] = claim; return Task.CompletedTask; }
}

public class ConsoleEmailSender : IEmailSender
{
    public Task SendAsync(string to, string subject, string body, CancellationToken ct = default)
    { Console.WriteLine($"[EMAIL] to {to} | {subject} | {body}"); return Task.CompletedTask; }
}
```

`ClaimApprovalService` did not change at all when we swapped SQL for in-memory and SMTP for console. That is the payoff.

## 4. DIP vs DI vs IoC

These three are often mixed up in interviews.

| | Dependency Inversion Principle (DIP) | Dependency Injection (DI) | Inversion of Control (IoC) |
| --- | --- | --- | --- |
| What it is | A design **principle** | A **technique / pattern** | A broad **concept** |
| Says | Depend on abstractions; policy owns the abstraction | Give an object its dependencies from outside instead of it creating them | The framework, not your code, controls flow or object creation |
| Scope | Direction of source-code dependencies between modules | How objects get their collaborators | Event loops, template methods, frameworks, containers |
| Example | `ClaimApprovalService` uses `IClaimRepository` | Pass `IClaimRepository` in the constructor | ASP.NET Core calls your controller; the container builds it |
| Tool | Interfaces, project references | Constructor/method/property injection | DI container, frameworks, callbacks |
| Can exist without the others? | Yes: you can inject concrete classes (DI without DIP) | Yes: manual "poor man's DI" without a container | Yes: Template Method is IoC with no DI at all |

**One-liner:** DIP tells you *which way the arrows should point*; DI is *how you deliver* the implementation; IoC is the *general idea* that something outside your code is in charge, and an IoC container is one tool that automates DI.

**Injection styles**

```csharp
public class A(IClaimRepository repo) { }                      // constructor injection: preferred, required deps
public class B { public required ILogger Logger { get; init; } } // property injection: optional deps (not built in to MS DI)
public class C { public void Run(IClock clock) { } }            // method injection: dependency varies per call
// [FromServices] in minimal API / controller actions is method injection
```

## 5. Registering in ASP.NET Core

```csharp
// Program.cs (composition root)
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("Claims")));
builder.Services.Configure<SmtpOptions>(builder.Configuration.GetSection("Smtp"));

builder.Services.AddScoped<IClaimRepository, SqlClaimRepository>();   // one per request (shares DbContext)
builder.Services.AddTransient<IEmailSender, SmtpEmailSender>();       // cheap, stateless
builder.Services.AddScoped<ClaimApprovalService>();                   // concrete is fine for the top-level service

var app = builder.Build();

app.MapPost("/claims/{id:int}/approve", async (int id, ApproveRequest req,
        ClaimApprovalService service, CancellationToken ct) =>
{
    await service.ApproveAsync(id, req.ApprovedAmount, ct);
    return Results.NoContent();
});

app.Run();

public record ApproveRequest(decimal ApprovedAmount);
```

**Lifetimes in one line each** (details on the Dependency Injection page in the Web API section):

- `AddTransient`: new instance every time it is resolved.
- `AddScoped`: one instance per HTTP request (per scope). Default choice for anything touching `DbContext`.
- `AddSingleton`: one instance for the app lifetime; must be thread-safe and must not hold scoped services.

**Swapping implementations is now a one-line change:**

```csharp
if (builder.Environment.IsDevelopment())
    builder.Services.AddTransient<IEmailSender, ConsoleEmailSender>();
else
    builder.Services.AddTransient<IEmailSender, SendGridEmailSender>();
```

**Extension methods keep Program.cs clean and keep Infrastructure registrations inside Infrastructure:**

```csharp
namespace Claims.Infrastructure;

public static class DependencyInjection
{
    public static IServiceCollection AddInfrastructure(this IServiceCollection services, IConfiguration config)
    {
        services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(config.GetConnectionString("Claims")));
        services.AddScoped<IClaimRepository, SqlClaimRepository>();
        services.AddTransient<IEmailSender, SmtpEmailSender>();
        return services;
    }
}
// Program.cs
builder.Services.AddApplication().AddInfrastructure(builder.Configuration);
```

## 6. Testing Benefits with a Fake

Because the service depends on interfaces, a test can pass hand-written fakes (or Moq / NSubstitute mocks). No database, no network, millisecond tests.

```csharp
public class FakeEmailSender : IEmailSender
{
    public List<(string To, string Subject, string Body)> Sent { get; } = [];
    public Task SendAsync(string to, string subject, string body, CancellationToken ct = default)
    { Sent.Add((to, subject, body)); return Task.CompletedTask; }
}

public class ClaimApprovalServiceTests
{
    private static Claim PendingClaim() => new()
    {
        ClaimId = 1001, PolicyNo = "POL-778", PatientName = "Ravi Kumar",
        PatientEmail = "ravi@example.com", HospitalName = "City Care", Amount = 45_000
    };

    [Fact]
    public async Task Approve_sets_status_amount_and_sends_email()
    {
        var repo = new InMemoryClaimRepository([PendingClaim()]);
        var email = new FakeEmailSender();
        var sut = new ClaimApprovalService(repo, email);

        await sut.ApproveAsync(1001, 40_000);

        var saved = await repo.GetAsync(1001);
        Assert.Equal(ClaimStatus.Approved, saved!.Status);
        Assert.Equal(40_000, saved.ApprovedAmount);
        Assert.Single(email.Sent);
        Assert.Equal("ravi@example.com", email.Sent[0].To);
    }

    [Fact]
    public async Task Approve_more_than_claimed_throws_and_sends_nothing()
    {
        var email = new FakeEmailSender();
        var sut = new ClaimApprovalService(new InMemoryClaimRepository([PendingClaim()]), email);

        await Assert.ThrowsAsync<InvalidOperationException>(() => sut.ApproveAsync(1001, 50_000));
        Assert.Empty(email.Sent);
    }
}
```

**With a mocking library (NSubstitute):**

```csharp
var repo = Substitute.For<IClaimRepository>();
repo.GetAsync(1001, Arg.Any<CancellationToken>()).Returns(PendingClaim());
var email = Substitute.For<IEmailSender>();

await new ClaimApprovalService(repo, email).ApproveAsync(1001, 40_000);

await repo.Received(1).SaveAsync(Arg.Is<Claim>(c => c.Status == ClaimStatus.Approved), Arg.Any<CancellationToken>());
await email.Received(1).SendAsync("ravi@example.com", Arg.Any<string>(), Arg.Any<string>(), Arg.Any<CancellationToken>());
```

**Time and randomness are dependencies too.** `DateTime.UtcNow` inside business code is a hidden low-level dependency. Inject `TimeProvider` (.NET 8+) and use `FakeTimeProvider` in tests:

```csharp
public class ClaimAgeingService(TimeProvider clock)
{
    public bool IsOverdue(DateTimeOffset submittedOn) =>
        clock.GetUtcNow() - submittedOn > TimeSpan.FromDays(30);
}
// prod: services.AddSingleton(TimeProvider.System);
// test: var clock = new FakeTimeProvider(new DateTimeOffset(2026, 1, 31, 0, 0, 0, TimeSpan.Zero));
```

## 7. DIP Across Project Layers (Clean Architecture)

DIP at the class level scales up to the solution level. In Clean / Onion / Hexagonal architecture, **every project reference points inward** toward the domain.

```mermaid
flowchart LR
    Api[Claims.Api<br/>controllers, Program.cs] --> App[Claims.Application<br/>services, IClaimRepository, IEmailSender]
    Api --> Infra[Claims.Infrastructure<br/>EF Core, SMTP, HTTP clients]
    Infra --> App
    App --> Domain[Claims.Domain<br/>Claim, Policy, rules]
```

| Project | Contains | References |
| --- | --- | --- |
| `Claims.Domain` | Entities (`Claim`, `Policy`), value objects, domain rules | Nothing |
| `Claims.Application` | Use cases (`ClaimApprovalService`), **ports** (`IClaimRepository`, `IEmailSender`), DTOs | Domain |
| `Claims.Infrastructure` | **Adapters**: `SqlClaimRepository`, `SmtpEmailSender`, `DbContext` | Application, Domain |
| `Claims.Api` | Endpoints, `Program.cs` (composition root) | Application, Infrastructure |

**Notice:** Infrastructure references Application, not the other way round. That is the inversion. Application has no `using Microsoft.EntityFrameworkCore;` and no NuGet reference to SQL Server.

**Ports and adapters vocabulary:** the interface the application owns is a *port*; the class that implements it against a real technology is an *adapter*.

**Enforce it:** architecture tests (NetArchTest, ArchUnitNET) can fail the build if `Claims.Application` references `Claims.Infrastructure`:

```csharp
[Fact]
public void Application_does_not_depend_on_infrastructure()
{
    var result = Types.InAssembly(typeof(ClaimApprovalService).Assembly)
        .ShouldNot().HaveDependencyOn("Claims.Infrastructure")
        .GetResult();
    Assert.True(result.IsSuccessful);
}
```

## 8. Pitfalls

**Interfaces for everything.** `IClaim`, `IClaimDto`, `IStringHelper` with exactly one implementation and no seam you need adds files and indirection with no benefit. Abstract what is **volatile or external** (databases, file system, network, clock, third-party SDKs), not stable in-process logic or simple data types. `List<T>`, `string` and your own records do not need interfaces.

**Leaky abstractions.** The interface exposes the detail it was meant to hide:

```csharp
// Leaky: the "abstraction" is SQL Server and EF Core in disguise
public interface IClaimRepository
{
    IQueryable<Claim> Query();                          // callers write EF-specific LINQ
    Task<Claim?> GetAsync(SqlConnection conn, int id);   // SQL type in the signature
    Task SaveAsync(Claim c) /* throws SqlException */;
}

// Better: expressed in domain terms the caller needs
public interface IClaimRepository
{
    Task<Claim?> GetAsync(int claimId, CancellationToken ct = default);
    Task<IReadOnlyList<Claim>> GetPendingForHospitalAsync(string hospital, CancellationToken ct = default);
    Task SaveAsync(Claim claim, CancellationToken ct = default);
}
```

**Interface owned by the wrong layer.** Putting `IClaimRepository` in Infrastructure keeps the dependency arrow pointing down. Move it to Application.

**Header interfaces.** Auto-extracting an interface that mirrors every public method of the concrete class (`ISqlClaimRepository`) bakes in the implementation's shape. Design the interface from the consumer's needs; keep it small (see the Interface Segregation Principle page).

**Service locator in disguise.** Injecting `IServiceProvider` and calling `GetRequiredService<T>()` inside business code hides dependencies again. Keep that to factories and the composition root.

**`new` is not always bad.** Creating entities, value objects, DTOs, exceptions and `StringBuilder` with `new` is fine. DIP targets *services with side effects or volatility*.

**Too many constructor parameters.** Eight injected interfaces is a Single Responsibility smell, not a DIP problem. Split the class.

## 9. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- High-level policy and low-level detail both depend on an abstraction; neither depends on the other.
- The abstraction belongs to the high-level (consumer) layer and is shaped by its needs.
- "Inversion" means the compile-time dependency points against the runtime flow of control.
- DIP is a principle, DI is a technique to deliver dependencies, IoC is the broader idea that a framework is in control.
- Constructor injection makes dependencies explicit and required; prefer it.
- Wire everything in one composition root (`Program.cs` or `AddInfrastructure()` extensions).
- Abstract volatile things: database, network, file system, email, clock (`TimeProvider`), randomness.
- At solution scale: Domain <- Application <- Infrastructure, Api; Application never references Infrastructure.
- Avoid leaky abstractions (`IQueryable`, `SqlConnection`, vendor exceptions in signatures) and interfaces for stable types.

**Cheat sheet**

```csharp
// Application layer owns the abstraction
public interface IClaimRepository { Task<Claim?> GetAsync(int id, CancellationToken ct = default); Task SaveAsync(Claim c, CancellationToken ct = default); }
public interface IEmailSender { Task SendAsync(string to, string subject, string body, CancellationToken ct = default); }

// High-level policy depends only on abstractions
public class ClaimApprovalService(IClaimRepository repo, IEmailSender email) { /* business rules */ }

// Infrastructure implements them
public class SqlClaimRepository(ClaimsDbContext db) : IClaimRepository { /* EF Core */ }
public class SmtpEmailSender(IOptions<SmtpOptions> o) : IEmailSender { /* SMTP */ }

// Composition root
builder.Services.AddScoped<IClaimRepository, SqlClaimRepository>();
builder.Services.AddTransient<IEmailSender, SmtpEmailSender>();
builder.Services.AddScoped<ClaimApprovalService>();
builder.Services.AddSingleton(TimeProvider.System);

// Test
var sut = new ClaimApprovalService(new InMemoryClaimRepository([claim]), new FakeEmailSender());
```

**Checklist**

- [ ] State both rules of DIP from memory
- [ ] Explain what is "inverted" and who owns the interface
- [ ] Refactor a class that uses `new SqlRepository()` to constructor injection
- [ ] Explain DIP vs DI vs IoC with one example each
- [ ] Register interface-to-implementation mappings with the right lifetimes
- [ ] Write a unit test using a hand-written fake and one using a mocking library
- [ ] Replace `DateTime.UtcNow` with an injected `TimeProvider`
- [ ] Draw the Clean Architecture project reference graph
- [ ] Spot a leaky abstraction and rewrite it in domain terms
- [ ] Say when an interface is unnecessary

**Interview questions (short answers)**

1. **What is the Dependency Inversion Principle?** High-level modules and low-level modules both depend on abstractions; abstractions do not depend on details, details depend on abstractions.
2. **What exactly is inverted?** The direction of the source-code dependency: the detail now references the policy's interface instead of the policy referencing the detail.
3. **Who should own the interface?** The high-level consumer (Application layer), designed around what it needs.
4. **DIP vs Dependency Injection?** DIP is a design principle about dependency direction; DI is a technique for supplying dependencies from outside. You can do DI with concrete classes and not satisfy DIP.
5. **What is IoC?** A general idea where a framework or container controls the flow or object creation instead of your code; a DI container is one IoC tool.
6. **Which injection style is preferred and why?** Constructor injection: dependencies are explicit, required, and the object is valid after construction.
7. **How does DIP help testing?** You substitute fakes or mocks for the database, email or clock, so tests are fast and deterministic.
8. **Should every class have an interface?** No. Abstract volatile or external dependencies; data types and stable logic do not need one.
9. **What is a leaky abstraction?** An interface that exposes implementation details such as `IQueryable`, `SqlConnection` or vendor exceptions.
10. **How does DIP show up in Clean Architecture?** Application defines ports (interfaces); Infrastructure implements adapters and references Application; Domain references nothing.
11. **What is a composition root?** The single place near the app entry point (`Program.cs`) where the object graph is wired together.
12. **Is the service locator pattern compatible with DIP?** Technically it uses abstractions, but it hides dependencies and is considered an anti-pattern in business code.
13. **How do you make `DateTime.Now` testable?** Inject `TimeProvider` (.NET 8+) and use `FakeTimeProvider` in tests.
14. **What lifetime should a repository using `DbContext` have?** Scoped, matching the `DbContext` lifetime.
