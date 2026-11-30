# Proxy

Put a stand-in object in front of a real one to control access to it: virtual (lazy), protection, remote, caching and logging proxies, dynamic proxies with `DispatchProxy`, and how Proxy differs from Decorator and Adapter.

## 1. Intent

**Proxy** provides a surrogate or placeholder for another object to control access to it. The proxy implements the **same interface** as the real subject, so clients cannot tell the difference, but it decides *when*, *whether* and *how* the call reaches the real object.

**Analogy:** a receptionist at a hospital. Patients talk to the receptionist as if they were reaching the doctor; the receptionist checks the appointment (protection), books you later if the doctor is not in yet (virtual), or answers common questions without disturbing the doctor (caching).

| Kind | Controls | Example |
| --- | --- | --- |
| Virtual (lazy) | *When* the real object is created | Load a 20 MB claim PDF only when someone opens it |
| Protection | *Whether* the caller may call | Only `ClaimsManager` role can approve |
| Remote | *Where* the object lives | gRPC client stub calling another service |
| Caching | *How often* the real work runs | Cache policy lookups for 5 minutes |
| Logging / smart reference | *What else* happens around calls | Audit, timing, reference counting |

## 2. The Problem

The approval service is called from controllers, background jobs and a CLI. Authorisation checks, lazy loading and logging get copy-pasted into every caller, or worse, mixed into the business class.

```csharp
public class ClaimApprovalService(ClaimsDbContext db)
{
    public async Task ApproveAsync(int claimId, decimal approvedAmount, ClaimsPrincipal user)
    {
        // Security mixed with business logic
        if (!user.IsInRole("ClaimsManager"))
            throw new UnauthorizedAccessException();
        if (approvedAmount > 500_000m && !user.IsInRole("SeniorManager"))
            throw new UnauthorizedAccessException();

        var sw = Stopwatch.StartNew();                       // logging mixed in too
        var claim = await db.Claims.Include(c => c.Documents) // loads ALL PDFs eagerly
                                  .SingleAsync(c => c.ClaimId == claimId);
        claim.Approve(approvedAmount);
        await db.SaveChangesAsync();
        Console.WriteLine($"Approve took {sw.ElapsedMilliseconds} ms");
    }
}
```

**The pain**

- The business class knows about roles, timing and loading strategy (violates Single Responsibility).
- A background job that runs as a system account must pass a fake `ClaimsPrincipal`.
- Every claim load pulls every scanned document into memory even when nobody reads them.
- You cannot test approval rules without also setting up security.

## 3. Structure

```mermaid
classDiagram
    class ISubject {
        <<interface>>
        +Request()
    }
    class RealSubject {
        +Request()
    }
    class Proxy {
        -real : ISubject
        +Request()
    }
    ISubject <|.. RealSubject
    ISubject <|.. Proxy
    Proxy --> RealSubject : controls access
    Client --> ISubject
```

| Participant | Role | In our example |
| --- | --- | --- |
| Subject | Interface shared by proxy and real object | `IClaimApprovalService`, `IClaimDocument` |
| Real subject | Does the actual work | `ClaimApprovalService`, `PdfClaimDocument` |
| Proxy | Same interface, controls access, holds or creates the real subject | `AuthorizedClaimApprovalProxy`, `LazyClaimDocument` |
| Client | Uses the subject interface only | Controller, background job |

## 4. Implementation

Two proxies in one console app: a **virtual proxy** for claim documents and a **protection proxy** around approvals.

```csharp
namespace Claims.Proxy;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim(int claimId, string patientName, decimal amount)
{
    public int ClaimId { get; } = claimId;
    public string PatientName { get; } = patientName;
    public decimal Amount { get; } = amount;
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;
    public List<IClaimDocument> Documents { get; } = [];

    public void Approve(decimal amount) => (ApprovedAmount, Status) = (amount, ClaimStatus.Approved);
}

// ---------- Virtual proxy ----------
public interface IClaimDocument
{
    string FileName { get; }
    byte[] Content { get; }
}

public sealed class PdfClaimDocument : IClaimDocument
{
    public string FileName { get; }
    public byte[] Content { get; }

    public PdfClaimDocument(string fileName)
    {
        FileName = fileName;
        Console.WriteLine($"  [disk] loading {fileName} ...");
        Content = new byte[20 * 1024 * 1024];        // pretend 20 MB scan
    }
}

public sealed class LazyClaimDocument(string fileName) : IClaimDocument
{
    private PdfClaimDocument? _real;
    public string FileName { get; } = fileName;          // cheap: available without loading
    public byte[] Content => (_real ??= new PdfClaimDocument(FileName)).Content;
}

// ---------- Protection proxy ----------
public interface IClaimApprovalService
{
    void Approve(Claim claim, decimal approvedAmount);
}

public sealed class ClaimApprovalService : IClaimApprovalService
{
    public void Approve(Claim claim, decimal approvedAmount)
    {
        if (approvedAmount > claim.Amount)
            throw new InvalidOperationException("Approved amount exceeds claimed amount.");
        claim.Approve(approvedAmount);
        Console.WriteLine($"  Claim {claim.ClaimId} approved for {approvedAmount:N0}");
    }
}

public interface ICurrentUser
{
    string Name { get; }
    bool IsInRole(string role);
}

public sealed class AuthorizedClaimApprovalProxy(IClaimApprovalService inner, ICurrentUser user) : IClaimApprovalService
{
    public void Approve(Claim claim, decimal approvedAmount)
    {
        if (!user.IsInRole("ClaimsManager"))
            throw new UnauthorizedAccessException($"{user.Name} cannot approve claims.");
        if (approvedAmount > 500_000m && !user.IsInRole("SeniorManager"))
            throw new UnauthorizedAccessException($"{user.Name} cannot approve above 5,00,000.");

        inner.Approve(claim, approvedAmount);             // allowed: forward to the real subject
    }
}

public sealed record FakeUser(string Name, params string[] Roles) : ICurrentUser
{
    public bool IsInRole(string role) => Roles.Contains(role);
}
```

```csharp
using Claims.Proxy;

var claim = new Claim(1001, "Ravi Kumar", 45_000m);
claim.Documents.Add(new LazyClaimDocument("discharge-summary.pdf"));
claim.Documents.Add(new LazyClaimDocument("bills.pdf"));

Console.WriteLine("Listing documents:");
foreach (var d in claim.Documents) Console.WriteLine($"  {d.FileName}");

Console.WriteLine("Opening first document:");
Console.WriteLine($"  size = {claim.Documents[0].Content.Length / 1_048_576} MB");

IClaimApprovalService asClerk   = new AuthorizedClaimApprovalProxy(new ClaimApprovalService(), new FakeUser("Asha", "Clerk"));
IClaimApprovalService asManager = new AuthorizedClaimApprovalProxy(new ClaimApprovalService(), new FakeUser("Meera", "ClaimsManager"));

try { asClerk.Approve(claim, 40_000m); }
catch (UnauthorizedAccessException ex) { Console.WriteLine($"  Denied: {ex.Message}"); }

asManager.Approve(claim, 40_000m);
Console.WriteLine($"Status = {claim.Status}, Approved = {claim.ApprovedAmount:N0}");
```

```text
Listing documents:
  discharge-summary.pdf
  bills.pdf
Opening first document:
  [disk] loading discharge-summary.pdf ...
  size = 20 MB
  Denied: Asha cannot approve claims.
  Claim 1001 approved for 40,000
Status = Approved, Approved = 40,000
```

Only one PDF was loaded; the second was never touched. The business service contains no security code.

## 5. Real-World Example

**Caching and protection proxies in ASP.NET Core.** A policy lookup hits a slow legacy system. Wrap it in a caching proxy, then wrap approvals in an authorisation proxy that reads the real `HttpContext` user.

```csharp
public interface IPolicyService
{
    Task<Policy?> GetAsync(string policyNo, CancellationToken ct = default);
}

public sealed class LegacyPolicyService(HttpClient http) : IPolicyService
{
    public Task<Policy?> GetAsync(string policyNo, CancellationToken ct = default) =>
        http.GetFromJsonAsync<Policy>($"/policies/{policyNo}", ct);     // 800 ms average
}

// Caching proxy (.NET 9+ HybridCache; IMemoryCache works the same way)
public sealed class CachedPolicyService(IPolicyService inner, HybridCache cache) : IPolicyService
{
    public async Task<Policy?> GetAsync(string policyNo, CancellationToken ct = default) =>
        await cache.GetOrCreateAsync($"policy:{policyNo}",
            async token => await inner.GetAsync(policyNo, token),
            new HybridCacheEntryOptions { Expiration = TimeSpan.FromMinutes(5) },
            cancellationToken: ct);
}

// ICurrentUser backed by HttpContext
public sealed class HttpCurrentUser(IHttpContextAccessor accessor) : ICurrentUser
{
    private ClaimsPrincipal User => accessor.HttpContext?.User ?? new ClaimsPrincipal();
    public string Name => User.Identity?.Name ?? "anonymous";
    public bool IsInRole(string role) => User.IsInRole(role);
}
```

**Registration.** Register the real type, then register the interface as the proxy wrapping it. (Scrutor's `services.Decorate<,>()` does the same in one line.)

```csharp
builder.Services.AddHttpContextAccessor();
builder.Services.AddHybridCache();
builder.Services.AddScoped<ICurrentUser, HttpCurrentUser>();

builder.Services.AddHttpClient<LegacyPolicyService>(c => c.BaseAddress = new("https://legacy-policy.internal"));
builder.Services.AddScoped<IPolicyService>(sp =>
    new CachedPolicyService(sp.GetRequiredService<LegacyPolicyService>(), sp.GetRequiredService<HybridCache>()));

builder.Services.AddScoped<ClaimApprovalService>();
builder.Services.AddScoped<IClaimApprovalService>(sp =>
    new AuthorizedClaimApprovalProxy(sp.GetRequiredService<ClaimApprovalService>(), sp.GetRequiredService<ICurrentUser>()));

app.MapPost("/claims/{id:int}/approve", async (int id, ApproveRequest req, IClaimApprovalService approvals, IClaimRepository repo) =>
{
    var claim = await repo.GetAsync(id);
    if (claim is null) return Results.NotFound();
    try
    {
        approvals.Approve(claim, req.Amount);
        await repo.SaveAsync();
        return Results.NoContent();
    }
    catch (UnauthorizedAccessException) { return Results.Forbid(); }
});
```

In a real API you would also use `[Authorize(Policy = "ClaimsManager")]` on the endpoint. The proxy protects the service even when it is called from non-HTTP code paths such as message handlers.

## 6. Variations

**Dynamic proxy with `DispatchProxy`.** Instead of writing one proxy class per interface, generate one at run time. `System.Reflection.DispatchProxy` is built into .NET.

```csharp
public class LoggingProxy<T> : DispatchProxy where T : class
{
    private T _inner = default!;
    private ILogger _logger = default!;

    public static T Create(T inner, ILogger logger)
    {
        var proxy = Create<T, LoggingProxy<T>>();          // generated type implementing T
        var self = (LoggingProxy<T>)(object)proxy;
        self._inner = inner;
        self._logger = logger;
        return proxy;
    }

    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        var sw = Stopwatch.StartNew();
        try
        {
            return method!.Invoke(_inner, args);
        }
        catch (TargetInvocationException ex) when (ex.InnerException is not null)
        {
            ExceptionDispatchInfo.Capture(ex.InnerException).Throw();   // rethrow the real exception
            throw;
        }
        finally
        {
            _logger.LogInformation("{Type}.{Method} took {Ms} ms", typeof(T).Name, method!.Name, sw.ElapsedMilliseconds);
        }
    }
}

IClaimApprovalService svc = LoggingProxy<IClaimApprovalService>.Create(new ClaimApprovalService(), logger);
svc.Approve(claim, 40_000m);   // logs "IClaimApprovalService.Approve took 1 ms"
```

**Limits of `DispatchProxy`:** interfaces only, reflection-based `Invoke` (slower), async methods return the `Task` immediately so timing must await it (`ContinueWith` or a helper), and it does not work with Native AOT trimming without care.

**Castle DynamicProxy** (`Castle.Core` package) is the library behind Moq, NSubstitute and many AOP tools. It supports class proxies (virtual members), interface proxies and interceptors with `IInterceptor.Intercept(IInvocation)` and `invocation.Proceed()`. Autofac integrates it for interception.

**Source-generated proxies.** For hot paths and AOT, generate proxy classes at compile time with a Roslyn source generator instead of reflection.

**`Lazy<T>` as a virtual proxy building block**

```csharp
public sealed class LazyReportService(Lazy<IReportService> real) : IReportService
{
    public Report Build(int claimId) => real.Value.Build(claimId);   // created on first call, thread-safe
}
```

**Async virtual proxy.** For I/O, prefer `Lazy<Task<T>>` or `AsyncLazy<T>` so the first call awaits the load without blocking threads.

## 7. Where .NET Uses It

| .NET feature | Proxy kind |
| --- | --- |
| EF Core lazy-loading proxies (`UseLazyLoadingProxies()`, `Microsoft.EntityFrameworkCore.Proxies`) | Virtual: generated subclasses override `virtual` navigation properties and load on first access (uses Castle). |
| EF Core change-tracking proxies (`UseChangeTrackingProxies()`) | Smart reference: notify the context when properties change. |
| gRPC client (`Greeter.GreeterClient`), generated from `.proto` | Remote: looks like a local object, sends calls over HTTP/2. |
| WCF `ChannelFactory<T>` / `ClientBase<T>`, CoreWCF clients | Remote proxy (legacy and still common in enterprise code). |
| Refit, `HttpClient` typed clients | Remote: Refit generates an implementation of your interface that makes HTTP calls. |
| `Lazy<T>` | Virtual proxy building block. |
| `DispatchProxy` | Runtime proxy generation. |
| `RealProxy` / `TransparentProxy` (.NET Framework only) | Remoting proxies, not available in .NET Core. |
| Moq / NSubstitute mocks | Dynamic proxies used for testing. |
| YARP reverse proxy | Network-level proxy, the same idea at the HTTP layer. |

```csharp
// EF Core lazy-loading proxy
builder.Services.AddDbContext<ClaimsDbContext>(o => o
    .UseSqlServer(conn)
    .UseLazyLoadingProxies());

public class Claim
{
    public int ClaimId { get; set; }
    public virtual List<ClaimDocument> Documents { get; set; } = [];   // must be virtual
}
// context.Claims.First().GetType().Name  ->  "ClaimProxy" (generated subclass)
```

Lazy loading is convenient but causes **N+1 queries** when you loop over a list and touch navigations. Prefer `Include` or projections for lists.

## 8. When to Use and When Not To

**Use when**

- Creating the real object is expensive and often unnecessary (virtual).
- Access must be checked consistently regardless of caller (protection).
- The real object lives in another process or machine (remote).
- Results can be reused for a while (caching).
- You need cross-cutting logging, metrics or retries without touching the class.

**Avoid when**

- A simple `[Authorize]` attribute, middleware or EF `Include` already solves it at the right layer.
- The proxy hides expensive remote calls behind what looks like a cheap local property (chatty network calls).
- Lazy loading would cause N+1 queries in loops.

**Pitfalls**

- **Leaky remote proxies.** Network calls fail and are slow; the interface should be async and callers must handle timeouts. "Location transparency" is a myth.
- **Thread safety of lazy init.** Use `Lazy<T>` (default `ExecutionAndPublication`) or `??=` only in single-threaded code.
- **Stale caches.** Every caching proxy needs an expiry and an invalidation story.
- **DispatchProxy exceptions.** Exceptions arrive wrapped in `TargetInvocationException`; unwrap them.
- **Disposal.** If the proxy creates the real subject, the proxy owns its lifetime and must dispose it.
- **Proxy bypass.** If the real class is also registered and injectable, someone will inject it directly and skip security. Keep it internal or register it only as a concrete type.

## 9. Related Patterns

| Aspect | Proxy | Decorator | Adapter |
| --- | --- | --- | --- |
| Interface | Same as subject | Same as component | Different: converts one interface to another |
| Purpose | Control access (when, whether, where) | Add behaviour or responsibilities | Make incompatible interfaces work together |
| Creates the real object? | Often (virtual proxy manages lifetime) | No, it is handed the component | Usually handed the adaptee |
| Stacking | Usually one | Designed to stack many | Usually one |
| Client awareness | Client usually does not know | Client often composes them explicitly | Client depends on target interface |
| Example | `LazyClaimDocument`, gRPC client | `RetryingPaymentGateway` | `LegacySmsAdapter : INotificationSender` |

Structurally Proxy and Decorator are almost identical; the difference is intent. A logging wrapper is often called either. Also related:

- **Facade** simplifies a subsystem with a new interface; a proxy keeps the same interface.
- **Flyweight** shares instances; a caching proxy caches call results.
- **Chain of Responsibility / middleware** applies cross-cutting concerns to requests rather than to one object.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A proxy implements the same interface as the real subject and controls access to it.
- Main kinds: virtual (lazy), protection, remote, caching, logging/smart reference.
- Keep business classes free of security, caching and lazy-loading concerns; put them in proxies.
- Register proxies in DI by wrapping the concrete type (manual factory lambda or Scrutor `Decorate`).
- `DispatchProxy` creates interface proxies at run time; Castle DynamicProxy does classes and interceptors.
- EF Core lazy-loading proxies, gRPC clients, Refit and `Lazy<T>` are everyday proxies.
- Proxy vs Decorator: same shape, different intent (control vs add behaviour).

**Cheat sheet**

```csharp
public interface IService { Result Do(Input x); }

public sealed class RealService : IService { public Result Do(Input x) => /* work */ default!; }

// Protection proxy
public sealed class SecureService(IService inner, ICurrentUser user) : IService
{
    public Result Do(Input x) =>
        user.IsInRole("Admin") ? inner.Do(x) : throw new UnauthorizedAccessException();
}

// Virtual proxy
public sealed class LazyService(Func<IService> factory) : IService
{
    private readonly Lazy<IService> _real = new(factory);
    public Result Do(Input x) => _real.Value.Do(x);
}

// DI
services.AddScoped<RealService>();
services.AddScoped<IService>(sp => new SecureService(sp.GetRequiredService<RealService>(), sp.GetRequiredService<ICurrentUser>()));
```

**Checklist**

- [ ] Name five kinds of proxy and an example of each
- [ ] Write a virtual proxy for an expensive object using `Lazy<T>`
- [ ] Write a protection proxy around `IClaimApprovalService`
- [ ] Write a caching proxy with `IMemoryCache` or `HybridCache`
- [ ] Register a proxy in DI wrapping the concrete type
- [ ] Build a logging proxy with `DispatchProxy` and unwrap `TargetInvocationException`
- [ ] Explain how EF Core lazy-loading proxies work and the N+1 risk
- [ ] Recite Proxy vs Decorator vs Adapter

**Interview questions (short answers)**

1. **What is the Proxy pattern?** A structural pattern where a surrogate with the same interface controls access to a real object.
2. **Kinds of proxy?** Virtual (lazy), protection, remote, caching, logging/smart reference.
3. **Proxy vs Decorator?** Same structure; a proxy controls access and may manage the subject's lifetime, a decorator adds behaviour and is designed to stack.
4. **Proxy vs Adapter?** A proxy keeps the same interface; an adapter converts to a different interface.
5. **Example of a virtual proxy in .NET?** EF Core lazy-loading proxies, or any wrapper using `Lazy<T>`.
6. **Example of a remote proxy?** A generated gRPC client, WCF `ChannelFactory<T>` client or a Refit interface.
7. **What is `DispatchProxy`?** A BCL class that generates an implementation of an interface at run time and routes every call to `Invoke(MethodInfo, object[])`.
8. **Limits of `DispatchProxy`?** Interfaces only, reflection overhead, exceptions wrapped in `TargetInvocationException`, extra work for async timing, AOT concerns.
9. **What is Castle DynamicProxy?** A library that generates class and interface proxies with interceptors; used by Moq, NSubstitute and EF Core proxies.
10. **What must be true for EF Core lazy loading proxies?** Navigation properties must be `virtual`, entities must be non-sealed and the proxies package configured.
11. **Risk of lazy loading?** N+1 queries and hidden database calls, especially after the context is disposed.
12. **Why use a protection proxy instead of `[Authorize]`?** It protects the service for every caller (jobs, message handlers), not just HTTP endpoints; usually you use both.
13. **How do you stop callers bypassing the proxy?** Do not register the real class under the interface; make it internal; only expose the proxy.
14. **How does a caching proxy stay correct?** Expiry times plus explicit invalidation when the data changes.
