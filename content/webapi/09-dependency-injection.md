# Dependency Injection

How ASP.NET Core's built-in dependency injection (DI) container works: why DI matters, registering services, the three lifetimes (with a diagram and a GUID demo), captive dependencies, injecting into controllers, minimal handlers and middleware, background scopes, keyed services, organising registrations, and the anti-patterns to avoid.

## 1. Why Dependency Injection

Without DI, a class creates its own dependencies:

```csharp
// Tightly coupled: controller decides which implementation and how to build it
public class ClaimsController : ControllerBase
{
    private readonly ClaimService _claims = new ClaimService(new ClaimsDbContext(/* options? */), new SmtpEmailSender("smtp.corp"));
}
```

Problems: you cannot swap the implementation (in-memory vs EF Core), you cannot test the controller with a fake, construction details leak everywhere, and lifetimes (who disposes the `DbContext`?) are unmanaged.

With DI, the class **declares** what it needs and the container **supplies** it:

```csharp
public class ClaimsController(IClaimService claims) : ControllerBase { ... }
```

| Benefit | What it means in ClaimsApi |
| --- | --- |
| Loose coupling | Controller depends on `IClaimService`, not `ClaimService` |
| Swappable implementations | In-memory service on the CRUD page, EF Core service later; one line in `Program.cs` changes |
| Testability | Unit tests pass a fake/mock `IClaimService` |
| Lifetime management | Container creates, shares and disposes services (e.g. one `DbContext` per request) |
| Single place for wiring | All composition happens at startup (the *composition root*) |

DI is an implementation of the **Dependency Inversion Principle** (depend on abstractions) via **Inversion of Control** (the framework constructs your objects).

## 2. The Built-in Container

ASP.NET Core ships with `Microsoft.Extensions.DependencyInjection`. Two phases:

1. **Registration** on `builder.Services` (an `IServiceCollection`): a list of `ServiceDescriptor`s (service type, implementation, lifetime).
2. **Resolution** after `builder.Build()`: an `IServiceProvider` builds objects, recursively resolving constructor parameters.

```csharp
var builder = WebApplication.CreateBuilder(args);

// 1. Register
builder.Services.AddControllers();
builder.Services.AddScoped<IClaimService, ClaimService>();

var app = builder.Build();      // container is built here; registrations are now frozen

// 2. Resolve (normally done for you by the framework)
app.MapControllers();
app.Run();
```

**Constructor selection:** the container uses the constructor with the most parameters it can satisfy. Primary constructors work naturally. If it cannot resolve a parameter you get `InvalidOperationException: Unable to resolve service for type 'X' while attempting to activate 'Y'`.

The built-in container is deliberately simple: no property injection, no convention-based assembly scanning, no interception. If you need those, plug in Autofac or use a scanning helper such as Scrutor. Most APIs never need to.

## 3. Registering Services

### 3.1 The three lifetime methods

```csharp
builder.Services.AddSingleton<IClock, SystemClock>();          // one instance for the app
builder.Services.AddScoped<IClaimService, ClaimService>();      // one per request (scope)
builder.Services.AddTransient<IClaimNumberGenerator, ClaimNumberGenerator>(); // new every time
```

### 3.2 Interface vs concrete registration

```csharp
builder.Services.AddScoped<IClaimService, ClaimService>();   // consumers ask for IClaimService
builder.Services.AddScoped<ClaimReportBuilder>();            // concrete only: consumers ask for ClaimReportBuilder
```

Register against an interface when you want to swap or mock it. Concrete registration is fine for internal helpers with a single implementation.

### 3.3 Instances and factories

```csharp
// Existing instance (always singleton; the container does NOT dispose it)
builder.Services.AddSingleton(new HospitalCodeMap(["CC", "LL", "AP", "SR"]));

// Factory: full control over construction, access to other services
builder.Services.AddScoped<IClaimService>(sp =>
{
    var db     = sp.GetRequiredService<ClaimsDbContext>();
    var logger = sp.GetRequiredService<ILogger<ClaimService>>();
    var limit  = sp.GetRequiredService<IConfiguration>().GetValue<decimal>("Claims:MaxClaimAmount");
    return new ClaimService(db, logger, limit);
});
```

Use factories for primitive arguments, conditional implementations or third-party types with awkward constructors. Prefer the Options pattern over passing config values as primitives (see the Configuration & the Options Pattern page).

### 3.4 TryAdd: register only if not already registered

```csharp
using Microsoft.Extensions.DependencyInjection.Extensions;

builder.Services.TryAddSingleton<IClock, SystemClock>();   // no-op if IClock already registered
builder.Services.TryAddEnumerable(ServiceDescriptor.Scoped<IClaimRule, AmountRule>()); // avoids duplicate impl
```

Library authors use `TryAdd*` so the app can override defaults by registering first. `Replace(...)` and `RemoveAll<T>()` exist too, and are common in integration tests.

### 3.5 Multiple implementations and IEnumerable&lt;T&gt;

Register the same interface several times. Injecting `T` gives the **last** registration; injecting `IEnumerable<T>` gives **all**, in registration order.

```csharp
public interface IClaimRule
{
    string? Check(CreateClaimRequest request);      // null = OK, otherwise an error message
}

public class PositiveAmountRule : IClaimRule
{
    public string? Check(CreateClaimRequest r) => r.Amount > 0 ? null : "Amount must be greater than 0.";
}

public class MaxAmountRule : IClaimRule
{
    public string? Check(CreateClaimRequest r) => r.Amount <= 1_000_000 ? null : "Amount exceeds the maximum.";
}

builder.Services.AddSingleton<IClaimRule, PositiveAmountRule>();
builder.Services.AddSingleton<IClaimRule, MaxAmountRule>();

public class ClaimValidator(IEnumerable<IClaimRule> rules)
{
    public List<string> Validate(CreateClaimRequest r) =>
        rules.Select(rule => rule.Check(r)).OfType<string>().ToList();
}
```

This is the strategy/pipeline pattern for free: add a rule by adding a registration.

### 3.6 Open generics

```csharp
builder.Services.AddScoped(typeof(IRepository<>), typeof(EfRepository<>));
// IRepository<Claim> resolves to EfRepository<Claim>
```

## 4. Lifetimes Explained

| Lifetime | Created | Shared | Disposed | Typical use |
| --- | --- | --- | --- | --- |
| **Singleton** | Once (first request or at startup) | By everyone, all requests, all threads | When the app shuts down | Caches, config wrappers, `HttpClient` factories, in-memory stores; must be thread-safe |
| **Scoped** | Once per scope (per HTTP request) | Within one request | End of request | `DbContext`, unit of work, per-request user context, services that use them |
| **Transient** | Every time it is resolved | Never | End of the scope that resolved it | Lightweight, stateless helpers |

```mermaid
flowchart LR
    subgraph App["Application (root provider)"]
        S["Singleton: IClock<br/>one instance"]
    end
    subgraph R1["Request 1 (scope)"]
        SC1["Scoped: ClaimsDbContext #A"]
        T1a["Transient #1"]
        T1b["Transient #2"]
    end
    subgraph R2["Request 2 (scope)"]
        SC2["Scoped: ClaimsDbContext #B"]
        T2a["Transient #3"]
    end
    S --- R1
    S --- R2
```

Inside request 1, every service that asks for `ClaimsDbContext` gets #A. Request 2 gets #B. Every request shares the same `IClock`.

### 4.1 GUID demo

Three classes that each generate a GUID when constructed:

```csharp
public interface IOperation { Guid Id { get; } }
public interface ISingletonOperation : IOperation;
public interface IScopedOperation : IOperation;
public interface ITransientOperation : IOperation;

public class Operation : ISingletonOperation, IScopedOperation, ITransientOperation
{
    public Guid Id { get; } = Guid.NewGuid();
}

builder.Services.AddSingleton<ISingletonOperation, Operation>();
builder.Services.AddScoped<IScopedOperation, Operation>();
builder.Services.AddTransient<ITransientOperation, Operation>();

// A second consumer in the same request
public class OperationReporter(ISingletonOperation s, IScopedOperation sc, ITransientOperation t)
{
    public object Report() => new { singleton = s.Id, scoped = sc.Id, transient = t.Id };
}
builder.Services.AddScoped<OperationReporter>();

app.MapGet("/api/diagnostics/lifetimes", (
    ISingletonOperation s, IScopedOperation sc, ITransientOperation t, OperationReporter reporter) =>
    new
    {
        endpoint = new { singleton = s.Id, scoped = sc.Id, transient = t.Id },
        reporter = reporter.Report()
    });
```

```http
GET /api/diagnostics/lifetimes      (first call)

200 OK
{
  "endpoint": { "singleton": "aaaa-1", "scoped": "bbbb-1", "transient": "cccc-1" },
  "reporter": { "singleton": "aaaa-1", "scoped": "bbbb-1", "transient": "cccc-2" }
}

GET /api/diagnostics/lifetimes      (second call)

200 OK
{
  "endpoint": { "singleton": "aaaa-1", "scoped": "bbbb-2", "transient": "cccc-3" },
  "reporter": { "singleton": "aaaa-1", "scoped": "bbbb-2", "transient": "cccc-4" }
}
```

(GUIDs shortened.) Singleton never changes; scoped is the same within a request and different between requests; transient is different every time it is injected.

### 4.2 Disposal

The container disposes `IDisposable`/`IAsyncDisposable` services **it created**, at the end of their lifetime. Transient disposables resolved from the root provider live until app shutdown, which is a memory leak pattern, so avoid resolving transient disposables from the root.

## 5. The Captive Dependency Problem

A **captive dependency** is a service that lives longer than one of its dependencies, holding it captive beyond its intended lifetime.

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(...);          // scoped
builder.Services.AddSingleton<IClaimCache, ClaimCache>();     // singleton

public class ClaimCache(ClaimsDbContext db) : IClaimCache { ... }   // BUG
```

The singleton is created once and keeps the **first request's** `DbContext` forever. `DbContext` is not thread-safe, so concurrent requests corrupt it, and it may already be disposed.

**Rules**

| Consumer | Can depend on Singleton | Scoped | Transient |
| --- | --- | --- | --- |
| Singleton | Yes | **No** | Only if the transient is stateless and thread-safe (it becomes effectively singleton) |
| Scoped | Yes | Yes | Yes |
| Transient | Yes | Yes | Yes |

**Scope validation** catches this at startup or first resolve. It is on by default in the Development environment:

```text
System.InvalidOperationException: Cannot consume scoped service 'ClaimsApi.Data.ClaimsDbContext'
from singleton 'ClaimsApi.Services.IClaimCache'.
```

Enable it everywhere (for example in CI or staging) and validate the whole graph at build time:

```csharp
builder.Host.UseDefaultServiceProvider(options =>
{
    options.ValidateScopes = true;    // scoped from singleton / root -> exception
    options.ValidateOnBuild = true;   // try to construct every registration at Build()
});
```

**Fixes:** make the consumer scoped, or inject `IServiceScopeFactory` into the singleton and create a scope per operation (section 7).

## 6. Injecting into Controllers, Minimal Handlers and Middleware

### 6.1 Controllers: constructor injection

```csharp
[ApiController, Route("api/claims")]
public class ClaimsController(IClaimService claims, ILogger<ClaimsController> logger) : ControllerBase
{
    [HttpGet("{id:int}")]
    public async Task<ActionResult<ClaimDto>> GetById(int id, CancellationToken ct)
    {
        logger.LogInformation("Fetching claim {ClaimId}", id);
        return await claims.GetByIdAsync(id, ct) is { } c ? Ok(c) : NotFound();
    }

    // Action injection: only this action needs the report builder
    [HttpGet("report")]
    public IActionResult Report([FromServices] ClaimReportBuilder builder) => Ok(builder.Build());
}
```

Controllers are created per request, so they can depend on scoped services.

### 6.2 Minimal API handlers: parameter injection

Services registered in the container are inferred automatically as handler parameters:

```csharp
app.MapGet("/api/claims/{id:int}", async (int id, IClaimService claims, CancellationToken ct) =>
    await claims.GetByIdAsync(id, ct) is { } c ? Results.Ok(c) : Results.NotFound());
```

`[FromServices]` is optional but makes intent explicit. `[AsParameters]` can group many parameters into one record.

### 6.3 Middleware

Convention-based middleware is constructed **once** (effectively singleton). Inject singletons into the constructor and scoped services into `InvokeAsync`:

```csharp
public class AuditMiddleware(RequestDelegate next, IClock clock)       // singleton deps only
{
    public async Task InvokeAsync(HttpContext context, IAuditWriter audit) // scoped deps here
    {
        await next(context);
        await audit.WriteAsync(context.Request.Path, context.Response.StatusCode, clock.UtcNow);
    }
}
```

`IMiddleware` implementations are resolved from the container per request, so they can take scoped services in the constructor (see the Middleware & the Request Pipeline page).

### 6.4 Other places

- `HttpContext.RequestServices`: the request's scoped provider (avoid outside framework code).
- Filters: `[ServiceFilter(typeof(AuditFilter))]` or `[TypeFilter(...)]` to get DI into filters.
- `app.Services`: the root provider, available after `Build()` for startup tasks (create a scope first).

## 7. IServiceScopeFactory for Background Work

Hosted services (`BackgroundService`) are singletons. There is no HTTP request, so there is no scope. Create one per unit of work:

```csharp
public class PendingClaimReminderService(
    IServiceScopeFactory scopeFactory,
    ILogger<PendingClaimReminderService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            await using var scope = scopeFactory.CreateAsyncScope();             // fresh scope
            var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();   // fresh DbContext

            var count = await db.Claims.CountAsync(c => c.Status == ClaimStatus.Pending, stoppingToken);
            logger.LogInformation("{Count} claims are still pending", count);
        }   // scope disposed -> DbContext disposed
    }
}

builder.Services.AddHostedService<PendingClaimReminderService>();
```

The same pattern applies to startup tasks (seeding, migrations) using `app.Services.CreateScope()`, and to fire-and-forget work started from a request (never capture the request's scoped services in a background task; they are disposed when the request ends).

## 8. Keyed Services (.NET 8+)

Keyed services let you register several implementations of one interface and pick one **by key** at the injection site.

```csharp
public interface INotificationSender
{
    Task SendAsync(string to, string message, CancellationToken ct = default);
}

public class EmailNotificationSender(ILogger<EmailNotificationSender> log) : INotificationSender
{
    public Task SendAsync(string to, string message, CancellationToken ct = default)
    { log.LogInformation("Email to {To}: {Message}", to, message); return Task.CompletedTask; }
}

public class SmsNotificationSender(ILogger<SmsNotificationSender> log) : INotificationSender
{
    public Task SendAsync(string to, string message, CancellationToken ct = default)
    { log.LogInformation("SMS to {To}: {Message}", to, message); return Task.CompletedTask; }
}

builder.Services.AddKeyedSingleton<INotificationSender, EmailNotificationSender>("email");
builder.Services.AddKeyedSingleton<INotificationSender, SmsNotificationSender>("sms");
```

Inject with `[FromKeyedServices]`:

```csharp
public class ClaimNotifier(
    [FromKeyedServices("email")] INotificationSender email,
    [FromKeyedServices("sms")]   INotificationSender sms)
{
    public async Task ClaimApprovedAsync(ClaimDto claim, string patientEmail, string patientPhone, CancellationToken ct)
    {
        var text = $"Claim {claim.ClaimId} approved for {claim.ApprovedAmount:N0}.";
        await email.SendAsync(patientEmail, text, ct);
        await sms.SendAsync(patientPhone, text, ct);
    }
}

// Minimal API
app.MapPost("/api/notifications/test", async (
    [FromKeyedServices("sms")] INotificationSender sender, CancellationToken ct) =>
{
    await sender.SendAsync("+91-90000-00000", "Test message", ct);
    return Results.Accepted();
});

// Runtime choice
public class NotificationRouter(IServiceProvider sp)
{
    public INotificationSender For(string channel) => sp.GetRequiredKeyedService<INotificationSender>(channel);
}
```

Keys can be any object (strings, enums). Before .NET 8 you would use a factory delegate or a dictionary of implementations.

## 9. Organising Registrations with Extension Methods

`Program.cs` grows quickly. Group related registrations into `IServiceCollection` extension methods (the same pattern the framework uses: `AddControllers`, `AddDbContext`).

```csharp
// Services/ServiceCollectionExtensions.cs
using ClaimsApi.Data;
using Microsoft.EntityFrameworkCore;

namespace ClaimsApi.Services;

public static class ServiceCollectionExtensions
{
    public static IServiceCollection AddClaimsServices(this IServiceCollection services, IConfiguration config)
    {
        services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(config.GetConnectionString("ClaimsDb")));

        services.AddScoped<IClaimService, ClaimService>();
        services.AddScoped<ClaimValidator>();
        services.AddSingleton<IClaimRule, PositiveAmountRule>();
        services.AddSingleton<IClaimRule, MaxAmountRule>();

        services.AddOptions<ClaimsSettings>()
                .Bind(config.GetSection(ClaimsSettings.SectionName))
                .ValidateDataAnnotations()
                .ValidateOnStart();

        return services;                       // allow chaining
    }

    public static IServiceCollection AddNotifications(this IServiceCollection services)
    {
        services.AddKeyedSingleton<INotificationSender, EmailNotificationSender>("email");
        services.AddKeyedSingleton<INotificationSender, SmsNotificationSender>("sms");
        services.AddScoped<ClaimNotifier>();
        return services;
    }
}
```

```csharp
// Program.cs stays readable
builder.Services.AddControllers();
builder.Services.AddOpenApi();
builder.Services.AddClaimsServices(builder.Configuration)
                .AddNotifications();
```

Put the extension class in the `Microsoft.Extensions.DependencyInjection` namespace if you want it discoverable without a `using`; some teams prefer to keep their own namespace for clarity.

## 10. Anti-Patterns

**Service locator.** Injecting `IServiceProvider` and pulling dependencies out at runtime.

```csharp
// BAD: hidden dependencies, fails at runtime instead of startup, harder to test
public class ClaimService(IServiceProvider sp) : IClaimService
{
    public async Task<ClaimDto?> GetByIdAsync(int id, CancellationToken ct)
    {
        var db = sp.GetRequiredService<ClaimsDbContext>();
        ...
    }
}
```

Acceptable only in infrastructure code: factories, `IServiceScopeFactory` in singletons, keyed lookups by runtime value.

**Other anti-patterns**

| Anti-pattern | Why it hurts | Instead |
| --- | --- | --- |
| Captive dependency (scoped in singleton) | Stale/shared `DbContext`, threading bugs | Match lifetimes or use `IServiceScopeFactory` |
| `new` inside services (`new ClaimService(...)`) | Bypasses container and lifetimes | Inject it |
| Static mutable state | Hidden global, not testable | Singleton service |
| Constructor over-injection (8+ parameters) | Class does too much | Split responsibilities |
| `BuildServiceProvider()` inside `ConfigureServices` | Creates a second container with duplicate singletons (analyzer warning ASP0000) | Use factories / options |
| Async work in constructors | Constructors cannot be awaited; deadlocks | Factory or explicit `InitializeAsync` |
| Registering a concrete type but injecting the interface | "Unable to resolve service" at runtime | Register `<IInterface, Impl>` |
| Resolving scoped services from `app.Services` | Scope validation exception, or leaks | `using var scope = app.Services.CreateScope()` |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DI = classes declare dependencies, the container builds and disposes them; register in `builder.Services`, resolve automatically.
- Singleton: one per app, must be thread-safe. Scoped: one per request (`DbContext`). Transient: new each resolve.
- Never inject a scoped service into a singleton (captive dependency); scope validation catches it in Development.
- Injecting `T` returns the last registration; `IEnumerable<T>` returns all.
- `TryAdd*` registers only if missing; `TryAddEnumerable` avoids duplicate implementations.
- Background services must create scopes with `IServiceScopeFactory`.
- Convention middleware is created once: put scoped dependencies on `InvokeAsync`.
- Keyed services (.NET 8+): `AddKeyedSingleton/Scoped/Transient` + `[FromKeyedServices("key")]`.
- Group registrations into `AddXxx()` extension methods.
- Avoid service locator except in infrastructure code.

**Cheat sheet**

```csharp
builder.Services.AddSingleton<IClock, SystemClock>();
builder.Services.AddScoped<IClaimService, ClaimService>();
builder.Services.AddTransient<IClaimNumberGenerator, ClaimNumberGenerator>();
builder.Services.AddScoped<IClaimService>(sp => new ClaimService(sp.GetRequiredService<ClaimsDbContext>()));
builder.Services.TryAddSingleton<IClock, SystemClock>();
builder.Services.AddScoped(typeof(IRepository<>), typeof(EfRepository<>));
builder.Services.AddKeyedSingleton<INotificationSender, SmsNotificationSender>("sms");

public class X(IEnumerable<IClaimRule> rules, [FromKeyedServices("sms")] INotificationSender sms) { }

builder.Host.UseDefaultServiceProvider(o => { o.ValidateScopes = true; o.ValidateOnBuild = true; });

await using var scope = scopeFactory.CreateAsyncScope();
var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
```

**Checklist**

- [ ] Explain DI, IoC and the Dependency Inversion Principle in one sentence each
- [ ] Register services with all three lifetimes and explain each
- [ ] Run the GUID demo and predict the output
- [ ] Spot and fix a captive dependency
- [ ] Use `IEnumerable<T>` to inject multiple implementations
- [ ] Create a scope inside a `BackgroundService`
- [ ] Register and consume keyed services
- [ ] Move registrations into an `AddClaimsServices()` extension method
- [ ] Inject a scoped service into middleware correctly

**Interview questions (short answers)**

1. **What is dependency injection?** A technique where an object receives its dependencies from outside (usually via the constructor) instead of creating them.
2. **What are the three lifetimes?** Singleton (one per app), Scoped (one per request/scope), Transient (new every resolve).
3. **Which lifetime for `DbContext`?** Scoped; `AddDbContext` registers it that way by default.
4. **What is a captive dependency?** A longer-lived service holding a shorter-lived one (scoped inside singleton), keeping it alive past its intended lifetime.
5. **How do you detect captive dependencies?** Scope validation (`ValidateScopes`), on by default in Development; `ValidateOnBuild` checks the graph at startup.
6. **How do you use a scoped service in a singleton/background service?** Inject `IServiceScopeFactory`, create a scope per unit of work, resolve from `scope.ServiceProvider`.
7. **What happens if you register an interface twice?** Injecting `T` gives the last one; `IEnumerable<T>` gives all in order.
8. **`AddSingleton` vs `TryAddSingleton`?** `TryAdd` does nothing if the service type is already registered.
9. **What are keyed services?** (.NET 8+) Registrations with a key, injected with `[FromKeyedServices(key)]` or `GetRequiredKeyedService`.
10. **Why is service locator an anti-pattern?** Dependencies are hidden, failures move to runtime, and testing gets harder.
11. **How does DI work with convention middleware?** The middleware is created once; constructor gets singletons, `InvokeAsync` parameters get scoped services.
12. **Does the built-in container support property injection?** No; constructor (and method/parameter injection in actions and minimal handlers) only.
13. **Who disposes services?** The container disposes what it created when the owning scope (or root) is disposed; not instances you passed in yourself.
14. **Why avoid `BuildServiceProvider()` in registration code?** It builds a second container, duplicating singletons and causing subtle bugs.
15. **When would you use a factory registration?** When construction needs primitives, conditional logic or other services that the container cannot infer.
