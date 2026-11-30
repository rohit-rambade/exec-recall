# Decorator

Add behaviour to an object by wrapping it in another object with the same interface: caching, logging and retry decorators around repositories and payment gateways, registering decorators in DI by hand and with Scrutor, Decorator vs inheritance vs Proxy, and the decorators built into .NET streams and `HttpClient`.

## 1. Intent

**Decorator** is a structural pattern: *attach additional responsibilities to an object dynamically; decorators provide a flexible alternative to subclassing for extending functionality*. A decorator implements the same interface as the object it wraps, holds a reference to it, does some extra work (before, after or around) and forwards the call. Because the decorator *is* an `IClaimRepository`, you can wrap it again, building a chain like caching → logging → real repository.

**Analogy:** a cup of coffee. You start with plain coffee, then add milk, then sugar, then whipped cream. Each addition wraps the drink and adds its own cost and taste, but the result is still "a coffee" that you drink the same way. You don't need a separate menu item for every combination.

## 2. The Problem

The claims API reads claims from a database. Now you need logging, caching and timing, but not always all of them (tests want none, the batch job wants logging but no cache).

```csharp
public class ClaimRepository(AppDbContext db, IMemoryCache cache, ILogger<ClaimRepository> logger)
{
    public async Task<Claim?> GetAsync(int id)
    {
        var sw = Stopwatch.StartNew();
        logger.LogInformation("Loading claim {Id}", id);

        if (cache.TryGetValue($"claim:{id}", out Claim? cached))      // caching mixed in
        {
            logger.LogInformation("Cache hit {Id}", id);
            return cached;
        }

        var claim = await db.Claims.FindAsync(id);                    // the actual job
        cache.Set($"claim:{id}", claim, TimeSpan.FromMinutes(5));

        logger.LogInformation("Loaded {Id} in {Ms} ms", id, sw.ElapsedMilliseconds);
        return claim;
    }
    // ...and the same caching/logging/timing code in every other method
}
```

The inheritance alternative is worse:

```text
ClaimRepository
├── LoggingClaimRepository
│   └── CachedLoggingClaimRepository
├── CachedClaimRepository
│   └── TimedCachedClaimRepository
└── ...one subclass per combination, fixed at compile time
```

**The pain**

- One class has four responsibilities (data access, caching, logging, timing): Single Responsibility is broken.
- You can't turn a feature on or off without editing the class or adding flags (`if (_cacheEnabled)`).
- Inheritance creates a subclass per combination and fixes the order at compile time.
- Testing the data access requires a cache and a logger.

## 3. Structure

```mermaid
classDiagram
    class IClaimRepository {
        <<interface>>
        +GetAsync(id) Claim
        +SaveAsync(claim)
    }
    class EfClaimRepository {
        +GetAsync(id) Claim
        +SaveAsync(claim)
    }
    class CachedClaimRepository {
        -IClaimRepository inner
        -IMemoryCache cache
        +GetAsync(id) Claim
    }
    class LoggingClaimRepository {
        -IClaimRepository inner
        -ILogger logger
        +GetAsync(id) Claim
    }
    IClaimRepository <|.. EfClaimRepository
    IClaimRepository <|.. CachedClaimRepository
    IClaimRepository <|.. LoggingClaimRepository
    CachedClaimRepository o--> IClaimRepository : inner
    LoggingClaimRepository o--> IClaimRepository : inner
```

| Participant | Role | In our example |
| --- | --- | --- |
| Component | Interface shared by the real object and decorators | `IClaimRepository`, `IPaymentGateway` |
| Concrete component | The object doing the real work | `EfClaimRepository`, `RazorPayGateway` |
| Decorator | Implements the component and wraps another component | `CachedClaimRepository`, `LoggingClaimRepository`, `RetryingPaymentGateway` |
| Client | Uses the component interface, unaware of the wrapping | `ClaimsController`, `CheckoutService` |

```text
Client ──► LoggingClaimRepository ──► CachedClaimRepository ──► EfClaimRepository ──► DB
            (log + time)               (cache hit? return)         (real query)
```

## 4. Implementation

A console version with an in-memory "database" so it runs as is.

```csharp
using System.Collections.Concurrent;
using System.Diagnostics;

namespace Claims.Decorator;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public record Claim(int ClaimId, string PolicyNo, string PatientName, string HospitalName,
                    decimal Amount, decimal ApprovedAmount, ClaimStatus Status);

// ---- Component ----
public interface IClaimRepository
{
    Task<Claim?> GetAsync(int id, CancellationToken ct = default);
    Task SaveAsync(Claim claim, CancellationToken ct = default);
}

// ---- Concrete component: only data access ----
public sealed class InMemoryClaimRepository : IClaimRepository
{
    private readonly ConcurrentDictionary<int, Claim> _db = new()
    {
        [1001] = new(1001, "POL-778", "Ravi Kumar", "City Care", 45_000, 40_000, ClaimStatus.Approved)
    };

    public async Task<Claim?> GetAsync(int id, CancellationToken ct = default)
    {
        await Task.Delay(200, ct);                                  // pretend DB latency
        Console.WriteLine($"    [db] SELECT claim {id}");
        return _db.GetValueOrDefault(id);
    }

    public Task SaveAsync(Claim claim, CancellationToken ct = default)
    {
        _db[claim.ClaimId] = claim;
        Console.WriteLine($"    [db] UPSERT claim {claim.ClaimId}");
        return Task.CompletedTask;
    }
}

// ---- Decorator 1: caching ----
public sealed class CachedClaimRepository(IClaimRepository inner) : IClaimRepository
{
    private readonly ConcurrentDictionary<int, Claim?> _cache = new();

    public async Task<Claim?> GetAsync(int id, CancellationToken ct = default)
    {
        if (_cache.TryGetValue(id, out var hit))
        {
            Console.WriteLine($"    [cache] hit {id}");
            return hit;
        }
        var claim = await inner.GetAsync(id, ct);                   // forward
        _cache[id] = claim;
        return claim;
    }

    public async Task SaveAsync(Claim claim, CancellationToken ct = default)
    {
        await inner.SaveAsync(claim, ct);
        _cache.TryRemove(claim.ClaimId, out _);                     // invalidate on write
    }
}

// ---- Decorator 2: logging + timing ----
public sealed class LoggingClaimRepository(IClaimRepository inner) : IClaimRepository
{
    public async Task<Claim?> GetAsync(int id, CancellationToken ct = default)
    {
        var sw = Stopwatch.StartNew();
        Console.WriteLine($"  [log] GetAsync({id}) start");
        try
        {
            var result = await inner.GetAsync(id, ct);
            Console.WriteLine($"  [log] GetAsync({id}) -> {(result is null ? "not found" : result.Status)} in ~{sw.ElapsedMilliseconds / 100 * 100} ms");
            return result;
        }
        catch (Exception ex)
        {
            Console.WriteLine($"  [log] GetAsync({id}) failed: {ex.Message}");
            throw;
        }
    }

    public async Task SaveAsync(Claim claim, CancellationToken ct = default)
    {
        Console.WriteLine($"  [log] SaveAsync({claim.ClaimId}, {claim.Status})");
        await inner.SaveAsync(claim, ct);
    }
}
```

**Composing the chain**

```csharp
using Claims.Decorator;

IClaimRepository repo =
    new LoggingClaimRepository(
        new CachedClaimRepository(
            new InMemoryClaimRepository()));

Console.WriteLine("First read:");
var claim = await repo.GetAsync(1001);

Console.WriteLine("Second read:");
await repo.GetAsync(1001);

Console.WriteLine("Settle:");
await repo.SaveAsync(claim! with { Status = ClaimStatus.Settled });

Console.WriteLine("Read after save:");
await repo.GetAsync(1001);
```

```text
First read:
  [log] GetAsync(1001) start
    [db] SELECT claim 1001
  [log] GetAsync(1001) -> Approved in ~200 ms
Second read:
  [log] GetAsync(1001) start
    [cache] hit 1001
  [log] GetAsync(1001) -> Approved in ~0 ms
Settle:
  [log] SaveAsync(1001, Settled)
    [db] UPSERT claim 1001
Read after save:
  [log] GetAsync(1001) start
    [db] SELECT claim 1001
  [log] GetAsync(1001) -> Settled in ~200 ms
```

**Order matters.** Logging outside caching logs every call (including cache hits). Swap them (`Cached(Logging(Db))`) and only cache misses are logged. Decide the order deliberately.

## 5. Real-World Example

**Retry and logging around a payment gateway, registered in ASP.NET Core DI.**

```csharp
namespace Payments;

public record PaymentRequest(string OrderId, decimal Amount, string Currency = "INR");
public record PaymentResult(bool Success, string TransactionId, string? Error = null);

public interface IPaymentGateway
{
    Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default);
}

public class TransientPaymentException(string message) : Exception(message);

// Concrete component
public sealed class RazorPayGateway(HttpClient http) : IPaymentGateway
{
    public async Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default)
    {
        using var response = await http.PostAsJsonAsync("/v1/payments", request, ct);
        if ((int)response.StatusCode >= 500) throw new TransientPaymentException($"Gateway {(int)response.StatusCode}");
        return (await response.Content.ReadFromJsonAsync<PaymentResult>(ct))!;
    }
}

// Decorator: retry with exponential backoff on transient failures
public sealed class RetryingPaymentGateway(IPaymentGateway inner, ILogger<RetryingPaymentGateway> logger,
                                           int maxAttempts = 3) : IPaymentGateway
{
    public async Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default)
    {
        for (var attempt = 1; ; attempt++)
        {
            try
            {
                return await inner.ChargeAsync(request, ct);
            }
            catch (TransientPaymentException ex) when (attempt < maxAttempts)
            {
                var delay = TimeSpan.FromMilliseconds(200 * Math.Pow(2, attempt - 1));
                logger.LogWarning("Charge {Order} attempt {Attempt} failed ({Error}); retrying in {Delay}",
                                  request.OrderId, attempt, ex.Message, delay);
                await Task.Delay(delay, ct);
            }
        }
    }
}

// Decorator: structured logging
public sealed class LoggingPaymentGateway(IPaymentGateway inner, ILogger<LoggingPaymentGateway> logger) : IPaymentGateway
{
    public async Task<PaymentResult> ChargeAsync(PaymentRequest request, CancellationToken ct = default)
    {
        using var scope = logger.BeginScope(new Dictionary<string, object> { ["OrderId"] = request.OrderId });
        logger.LogInformation("Charging {Amount} {Currency}", request.Amount, request.Currency);
        var result = await inner.ChargeAsync(request, ct);
        logger.LogInformation("Charge result {Success} {Txn}", result.Success, result.TransactionId);
        return result;
    }
}
```

**Important:** only retry payments if the provider supports an **idempotency key** (send `OrderId` as the key), otherwise a retry after a timeout can charge the customer twice.

### Registering decorators manually

The built-in container has no `Decorate` method, so register the concrete type and build the chain in a factory:

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddHttpClient<RazorPayGateway>(c => c.BaseAddress = new Uri("https://api.razorpay.example"));

builder.Services.AddScoped<IPaymentGateway>(sp =>
    new LoggingPaymentGateway(
        new RetryingPaymentGateway(
            sp.GetRequiredService<RazorPayGateway>(),
            sp.GetRequiredService<ILogger<RetryingPaymentGateway>>()),
        sp.GetRequiredService<ILogger<LoggingPaymentGateway>>()));

// Same idea for the repository; ActivatorUtilities fills the other constructor arguments
builder.Services.AddScoped<EfClaimRepository>();
builder.Services.AddScoped<IClaimRepository>(sp =>
{
    IClaimRepository repo = sp.GetRequiredService<EfClaimRepository>();
    repo = ActivatorUtilities.CreateInstance<CachedClaimRepository>(sp, repo);
    repo = ActivatorUtilities.CreateInstance<LoggingClaimRepository>(sp, repo);
    return repo;
});
```

The client just asks for the interface:

```csharp
app.MapPost("/orders/{id}/pay", async (string id, decimal amount, IPaymentGateway gateway) =>
    await gateway.ChargeAsync(new PaymentRequest(id, amount)) is { Success: true } r
        ? Results.Ok(r)
        : Results.StatusCode(402));
```

### Registering decorators with Scrutor

The Scrutor NuGet package adds `Decorate<TService, TDecorator>()`. It replaces the existing registration with the decorator and injects the previous one as the inner instance, keeping the original lifetime.

```csharp
// dotnet add package Scrutor
builder.Services.AddScoped<IClaimRepository, EfClaimRepository>();
builder.Services.Decorate<IClaimRepository, CachedClaimRepository>();     // wraps Ef
builder.Services.Decorate<IClaimRepository, LoggingClaimRepository>();    // wraps Cached

builder.Services.AddScoped<IPaymentGateway, RazorPayGateway>();
builder.Services.Decorate<IPaymentGateway, RetryingPaymentGateway>();
builder.Services.Decorate<IPaymentGateway, LoggingPaymentGateway>();

// Resulting chain: Logging -> Retrying -> RazorPay   (last Decorate call is the outermost)
```

Scrutor also supports open generics: `services.Decorate(typeof(ICommandHandler<>), typeof(LoggingCommandHandler<>))` decorates every handler at once.

## 6. Variations

**Base decorator class.** When the interface has many members and a decorator only cares about one, an abstract pass-through base avoids repetition:

```csharp
public abstract class ClaimRepositoryDecorator(IClaimRepository inner) : IClaimRepository
{
    protected IClaimRepository Inner { get; } = inner;
    public virtual Task<Claim?> GetAsync(int id, CancellationToken ct = default) => Inner.GetAsync(id, ct);
    public virtual Task SaveAsync(Claim claim, CancellationToken ct = default) => Inner.SaveAsync(claim, ct);
}

public sealed class AuditingClaimRepository(IClaimRepository inner, TimeProvider clock) : ClaimRepositoryDecorator(inner)
{
    public override Task SaveAsync(Claim claim, CancellationToken ct = default)
    {
        Console.WriteLine($"AUDIT {clock.GetUtcNow():u} claim {claim.ClaimId} -> {claim.Status}");
        return base.SaveAsync(claim, ct);
    }
}
```

**Generic decorators for cross-cutting concerns.** With a generic handler interface (`ICommandHandler<TCommand>`), one `LoggingDecorator<T>` or `TransactionDecorator<T>` covers every command. MediatR's `IPipelineBehavior<TRequest, TResponse>` is the same idea.

**Functional decorators.** For delegates, a decorator is a higher-order function:

```csharp
static Func<int, Task<Claim?>> WithLogging(Func<int, Task<Claim?>> inner) => async id =>
{
    Console.WriteLine($"get {id}");
    return await inner(id);
};
```

**Dynamic proxies (AOP).** `System.Reflection.DispatchProxy` or Castle DynamicProxy generate decorators at run time for any interface ("log every method"). Handy for broad concerns, but slower and harder to debug than explicit classes.

**Resilience pipelines.** For HTTP calls, prefer `Microsoft.Extensions.Http.Resilience` (`AddStandardResilienceHandler()`, built on Polly) over a hand-written retry decorator; it is itself a `DelegatingHandler` decorator.

## 7. Where .NET Uses It

**Stream decorators.** Every one of these *is* a `Stream` and wraps a `Stream`:

| Decorator | Adds |
| --- | --- |
| `BufferedStream` | Buffering to reduce small reads/writes |
| `GZipStream`, `BrotliStream`, `DeflateStream`, `ZLibStream` | Compression / decompression |
| `CryptoStream` | Encryption / decryption / hashing |
| `SslStream` / `NegotiateStream` | TLS / authentication over a network stream |

```csharp
// File -> buffer -> gzip -> encrypt, built by wrapping
using var aes = Aes.Create();
await using var file = File.Create("claims-export.json.gz.enc");
await using var buffered = new BufferedStream(file, 64 * 1024);
await using var crypto = new CryptoStream(buffered, aes.CreateEncryptor(), CryptoStreamMode.Write);
await using var gzip = new GZipStream(crypto, CompressionLevel.Optimal);
await JsonSerializer.SerializeAsync(gzip, claims);     // client sees just "a Stream"
```

**`DelegatingHandler` in `HttpClient`.** Each handler wraps `InnerHandler` and can act before and after the request: logging, auth headers, retries, correlation IDs.

```csharp
public sealed class CorrelationIdHandler(IHttpContextAccessor accessor) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        var id = accessor.HttpContext?.TraceIdentifier ?? Guid.NewGuid().ToString();
        request.Headers.TryAddWithoutValidation("X-Correlation-Id", id);
        return base.SendAsync(request, ct);                   // forward to InnerHandler
    }
}

builder.Services.AddTransient<CorrelationIdHandler>();
builder.Services.AddHttpClient<RazorPayGateway>()
    .AddHttpMessageHandler<CorrelationIdHandler>()
    .AddStandardResilienceHandler();                          // also a decorator
```

**Others**

- `TextWriter.Synchronized(writer)` and `TextReader.Synchronized`: thread-safe wrappers.
- `ReadOnlyCollection<T>` / `ReadOnlyDictionary<TKey,TValue>`: read-only wrappers (also called proxies).
- ASP.NET Core **middleware**: each middleware wraps `next`, a decorator chain around the request pipeline.
- MVC **action filters** and minimal-API **endpoint filters** (`AddEndpointFilter`) wrap handlers.
- `IDistributedCache` consumers + `HybridCache` (.NET 9+) layering memory and distributed caches.
- EF Core interceptors (`DbCommandInterceptor`) wrap command execution.

## 8. When to Use and When Not To

**Use it when**

- You want to add cross-cutting behaviour (logging, caching, retry, metrics, auditing, authorisation, validation) without changing the core class.
- Behaviours should be combined in different ways or switched per environment (cache in production, none in tests).
- Subclassing would explode in combinations, or the class is `sealed` / third-party.

**Avoid it when**

- The interface is large and you only need to change one method; a pass-through base helps, but consider whether the interface should be split (Interface Segregation).
- The behaviour is core business logic, not an add-on; it belongs in the class itself.
- A framework already provides the hook (middleware, filters, `DelegatingHandler`, EF interceptors); use that.

**Pitfalls**

- **Order bugs**: caching outside authorisation can serve data to the wrong user; logging inside retry logs every attempt. Document the order.
- **Lifetime mismatches**: a singleton caching decorator wrapping a scoped `DbContext` repository causes captive dependencies. Keep the chain at the shortest lifetime, use `IMemoryCache` (singleton) injected into a scoped decorator.
- **Identity**: the outer object is not the inner one; `is EfClaimRepository` checks and casts fail.
- **Forgetting members**: every interface member must forward; a missed `SaveAsync` silently skips the real call. A base decorator class prevents this.
- **Cache invalidation**: decorators that cache must invalidate on writes, and beware of caching `null` (not found) forever.
- **Retry without idempotency** on non-idempotent operations (payments, emails) causes duplicates.
- Deep chains make stack traces long; keep each decorator focused.

## 9. Related Patterns

| | Decorator | Inheritance (subclass) | Proxy |
| --- | --- | --- | --- |
| How behaviour is added | Wrap an instance at run time | Override at compile time | Wrap an instance |
| Interface | Same as component | Same (is-a) | Same as subject |
| Combinations | Any order, any number, chosen at composition time | One subclass per combination | Usually one proxy |
| Purpose | **Add** responsibilities | Specialise a type | **Control access** (lazy load, remote, security, caching) |
| Who creates the inner object | Client/DI passes it in | n/a | Often the proxy itself (lazy) |
| Example | `CachedClaimRepository`, `GZipStream` | `UrgentClaim : Claim` | EF Core lazy-loading proxies, WCF/gRPC client proxies |

- **Adapter** changes the interface; Decorator keeps it.
- **Composite** has many children; Decorator wraps exactly one component (a degenerate composite).
- **Chain of Responsibility** also forms a chain, but each handler may stop the request; decorators normally always forward. Middleware and `DelegatingHandler` sit between the two.
- **Strategy** swaps the inside of an object (its algorithm); Decorator changes the outside (wraps it).

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Decorator wraps an object with another that has the same interface, adding behaviour before/after/around forwarding.
- Decorators stack; order changes behaviour.
- It follows Open/Closed and Single Responsibility: one concern per decorator, no edits to the core class.
- The built-in DI container needs factory registrations; Scrutor's `Decorate<,>()` does it cleanly (last call = outermost).
- Watch lifetimes, cache invalidation and idempotency for retries.
- .NET: `Stream` decorators (`BufferedStream`, `GZipStream`, `CryptoStream`), `DelegatingHandler`, middleware, filters.
- Proxy has the same shape but its intent is access control, not adding features.

**Cheat sheet**

```csharp
public interface IRepo { Task<Claim?> GetAsync(int id); }

public sealed class DbRepo : IRepo { public Task<Claim?> GetAsync(int id) => /* query */ Task.FromResult<Claim?>(null); }

public sealed class CachedRepo(IRepo inner, IMemoryCache cache) : IRepo          // Decorator
{
    public Task<Claim?> GetAsync(int id) =>
        cache.GetOrCreateAsync($"claim:{id}", _ => inner.GetAsync(id));         // add + forward
}

// Manual DI
services.AddScoped<DbRepo>();
services.AddScoped<IRepo>(sp => new CachedRepo(sp.GetRequiredService<DbRepo>(),
                                               sp.GetRequiredService<IMemoryCache>()));
// Scrutor
services.AddScoped<IRepo, DbRepo>();
services.Decorate<IRepo, CachedRepo>();
```

**Checklist**

- [ ] Explain Decorator with the coffee analogy
- [ ] Name component, concrete component, decorator and client
- [ ] Write caching and logging decorators for a repository and stack them
- [ ] Explain why decorator order matters with an example
- [ ] Write a retry decorator and explain the idempotency requirement
- [ ] Register a decorator chain manually in DI and with Scrutor
- [ ] Compare Decorator, inheritance and Proxy
- [ ] Chain `BufferedStream`, `GZipStream` and `CryptoStream`
- [ ] Write a `DelegatingHandler` and add it to an `HttpClient`

**Interview questions (short answers)**

1. **What is the Decorator pattern?** Wrapping an object in another object with the same interface to add behaviour without changing the original class.
2. **Why prefer it over inheritance?** Behaviours combine at run time in any order without a subclass per combination, and it works on sealed/third-party classes.
3. **Does order of decorators matter?** Yes; e.g. logging outside caching logs every call, inside it logs only cache misses.
4. **How do you register decorators in the default DI container?** With a factory lambda that resolves the inner implementation and wraps it; there's no built-in `Decorate`.
5. **What does Scrutor's `Decorate` do?** Replaces an existing registration with a decorator that receives the previous implementation, preserving lifetime; the last call is outermost.
6. **Decorator vs Proxy?** Same structure; Decorator adds responsibilities, Proxy controls access (lazy loading, remote calls, security).
7. **Decorator vs Adapter?** Decorator keeps the interface; Adapter converts it.
8. **Give .NET examples.** `BufferedStream`, `GZipStream`, `CryptoStream`, `DelegatingHandler`, middleware, endpoint filters.
9. **What is a `DelegatingHandler`?** An `HttpMessageHandler` that wraps an inner handler to add behaviour around HTTP requests: a decorator.
10. **Risk of a retry decorator on payments?** Double charges; only retry with an idempotency key or for idempotent operations.
11. **What lifetime issues can decorators cause?** A longer-lived decorator capturing a shorter-lived inner service (captive dependency).
12. **How do you avoid repeating pass-through code?** An abstract base decorator with virtual forwarding members.
13. **Which SOLID principles does it support?** Open/Closed and Single Responsibility.
14. **Is ASP.NET Core middleware a decorator?** Effectively yes: each middleware wraps `next` and can act before and after it (closer to Chain of Responsibility when it short-circuits).
