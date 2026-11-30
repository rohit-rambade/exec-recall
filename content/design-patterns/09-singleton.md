# Singleton

A creational pattern that guarantees a class has exactly one instance and gives a global access point to it. This page covers the classic implementations (naive, lock, double-checked, `Lazy<T>`, static readonly), thread safety, why a DI-managed singleton is usually the better choice in .NET, and the pitfalls.

## 1. Intent

**Ensure a class has only one instance, and provide a global point of access to it.** The class controls its own creation (private constructor) and hands out the same object every time.

**Analogy:** a country has one official government gazette. Every office reads and refers to the same one; nobody prints their own version. If anyone could print a gazette, departments would disagree about what the rules are.

Typical candidates: an in-memory cache of reference data, configuration loaded once, a connection pool, a hardware gateway, a logger sink. The resource is either expensive to create or must be shared to stay consistent.

## 2. The Problem

The claims system validates hospital codes against a master list of 40,000 hospitals. Every service loads it itself:

```csharp
public class HospitalCodeLookup
{
    private readonly Dictionary<string, string> _codes;

    public HospitalCodeLookup()
    {
        Console.WriteLine("Loading 40,000 hospital codes from database...");   // ~2 seconds, 15 MB
        _codes = new() { ["HSP-CC-01"] = "City Care", ["HSP-SN-02"] = "Sunrise Hospital" };
    }

    public string? NameFor(string code) => _codes.GetValueOrDefault(code);
}

public class ClaimValidator
{
    public bool IsKnownHospital(string code) => new HospitalCodeLookup().NameFor(code) is not null;
}
public class SettlementService
{
    private readonly HospitalCodeLookup _lookup = new();
}
public class ReportService
{
    private readonly HospitalCodeLookup _lookup = new();
}
// Loading 40,000 hospital codes from database...
// Loading 40,000 hospital codes from database...
// Loading 40,000 hospital codes from database...   (and once per validation call!)
```

**Pain:** repeated expensive loading, wasted memory, and if one copy is refreshed the others are stale, so different parts of the app disagree.

## 3. Structure

```mermaid
classDiagram
    class HospitalCodeLookup {
        -static Lazy~HospitalCodeLookup~ _instance
        -Dictionary~string,string~ _codes
        -HospitalCodeLookup()
        +static Instance HospitalCodeLookup
        +NameFor(code) string
    }
    class ClaimValidator
    class SettlementService
    ClaimValidator ..> HospitalCodeLookup : Instance
    SettlementService ..> HospitalCodeLookup : Instance
```

| Participant | Role | In our example |
| --- | --- | --- |
| Singleton | Holds the single instance, private constructor, static access point | `HospitalCodeLookup` |
| Instance holder | Static field that stores the one object | `static readonly Lazy<HospitalCodeLookup>` |
| Clients | Use the shared instance instead of `new` | `ClaimValidator`, `SettlementService` |

## 4. Implementation

### 4.1 Naive (not thread-safe)

```csharp
public sealed class NaiveSingleton
{
    private static NaiveSingleton? _instance;
    private NaiveSingleton() => Console.WriteLine("Created");

    public static NaiveSingleton Instance
    {
        get
        {
            if (_instance is null)          // two threads can both see null here
                _instance = new NaiveSingleton();
            return _instance;
        }
    }
}
```

### 4.2 Thread-safety demo

```csharp
public sealed class SlowNaive
{
    private static SlowNaive? _instance;
    public static int Created;
    private SlowNaive() { Interlocked.Increment(ref Created); Thread.Sleep(50); }

    public static SlowNaive Instance => _instance ??= new SlowNaive();   // same race as above
}

Parallel.For(0, 20, _ => _ = SlowNaive.Instance);
Console.WriteLine($"Naive instances created: {SlowNaive.Created}");
// Naive instances created: 6      (varies per run: 1..20, should be 1)
```

### 4.3 Simple lock

```csharp
public sealed class LockedSingleton
{
    private static LockedSingleton? _instance;
    private static readonly Lock _sync = new();       // System.Threading.Lock (C# 13 / .NET 9+); use object on older versions
    private LockedSingleton() { }

    public static LockedSingleton Instance
    {
        get
        {
            lock (_sync)                               // correct, but takes the lock on every access
            {
                return _instance ??= new LockedSingleton();
            }
        }
    }
}
```

### 4.4 Double-checked locking

```csharp
public sealed class DoubleCheckedSingleton
{
    private static volatile DoubleCheckedSingleton? _instance;   // volatile: publish fully constructed object
    private static readonly Lock _sync = new();
    private DoubleCheckedSingleton() { }

    public static DoubleCheckedSingleton Instance
    {
        get
        {
            if (_instance is null)                     // 1st check: no lock on the fast path
            {
                lock (_sync)
                {
                    if (_instance is null)             // 2nd check: another thread may have created it
                        _instance = new DoubleCheckedSingleton();
                }
            }
            return _instance;
        }
    }
}
```

Correct in .NET, but easy to get subtly wrong. Prefer the next two.

### 4.5 Static readonly (eager, type-initializer)

```csharp
public sealed class EagerSingleton
{
    public static EagerSingleton Instance { get; } = new();   // CLR guarantees one-time, thread-safe init
    private EagerSingleton() { }

    static EagerSingleton() { }   // optional: explicit static ctor removes beforefieldinit, so init is not run earlier than first access
}
```

Simple and thread-safe. It is created when the type is first used, not at a precise moment you control, and an exception in construction becomes a `TypeInitializationException` that permanently breaks the type for the process.

### 4.6 `Lazy<T>` (recommended classic form)

```csharp
public sealed class HospitalCodeLookup
{
    private static readonly Lazy<HospitalCodeLookup> _instance =
        new(() => new HospitalCodeLookup(), LazyThreadSafetyMode.ExecutionAndPublication);   // default mode

    public static HospitalCodeLookup Instance => _instance.Value;

    private readonly IReadOnlyDictionary<string, string> _codes;

    private HospitalCodeLookup()
    {
        Console.WriteLine("Loading hospital codes...");
        _codes = new Dictionary<string, string>
        {
            ["HSP-CC-01"] = "City Care",
            ["HSP-SN-02"] = "Sunrise Hospital",
            ["HSP-AP-03"] = "Apollo Lakeview"
        }.ToFrozenDictionary();                         // System.Collections.Frozen (.NET 8+): fast, immutable
    }

    public string? NameFor(string code) => _codes.GetValueOrDefault(code);
}

// Console app
Parallel.For(0, 20, _ => _ = HospitalCodeLookup.Instance);
Console.WriteLine(HospitalCodeLookup.Instance.NameFor("HSP-CC-01"));
Console.WriteLine(ReferenceEquals(HospitalCodeLookup.Instance, HospitalCodeLookup.Instance));
// Loading hospital codes...
// City Care
// True
```

| Version | Thread-safe | Lazy | Lock cost on every access | Verdict |
| --- | --- | --- | --- | --- |
| Naive | No | Yes | No | Never in multi-threaded code |
| Simple lock | Yes | Yes | Yes | Correct but slower |
| Double-checked | Yes (with `volatile`) | Yes | No | Works, easy to get wrong |
| Static readonly | Yes (CLR) | Mostly (on first type use) | No | Good, simplest |
| `Lazy<T>` | Yes | Yes | No | Best classic form |

**Why `sealed`?** A subclass could expose its own constructor and create extra instances; sealing also lets the JIT devirtualize calls.

## 5. Real-World Example: `ClaimsSettingsCache` as a DI Singleton

In ASP.NET Core you rarely write the classic pattern. You write a **normal class** with a public constructor and let the container guarantee one instance with `AddSingleton`. The class stays testable and its dependencies are explicit.

```csharp
public record ClaimsSettings(decimal AutoApproveLimit, decimal CoPayRate, int SettlementSlaDays);

public interface IClaimsSettingsCache
{
    ClaimsSettings Current { get; }
    Task RefreshAsync(CancellationToken ct = default);
}

public sealed class ClaimsSettingsCache(
    IServiceScopeFactory scopeFactory,                 // singleton must not inject scoped DbContext directly
    TimeProvider clock,
    ILogger<ClaimsSettingsCache> logger) : IClaimsSettingsCache
{
    private volatile ClaimsSettings _current = new(AutoApproveLimit: 25_000, CoPayRate: 0.10m, SettlementSlaDays: 30);
    private DateTimeOffset _loadedAt;

    public ClaimsSettings Current => _current;         // reads are lock-free; whole record is swapped atomically

    public async Task RefreshAsync(CancellationToken ct = default)
    {
        using var scope = scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
        var row = await db.Settings.AsNoTracking().SingleAsync(ct);

        _current = new ClaimsSettings(row.AutoApproveLimit, row.CoPayRate, row.SettlementSlaDays);   // immutable swap
        _loadedAt = clock.GetUtcNow();
        logger.LogInformation("Claims settings refreshed at {LoadedAt}", _loadedAt);
    }
}

// Background refresher (hosted services are singletons too)
public sealed class SettingsRefresher(IClaimsSettingsCache cache) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(5));
        do { await cache.RefreshAsync(ct); } while (await timer.WaitForNextTickAsync(ct));
    }
}

// Program.cs
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IClaimsSettingsCache, ClaimsSettingsCache>();
builder.Services.AddHostedService<SettingsRefresher>();

// Consumer: scoped service depending on a singleton is fine
public class ClaimApprovalService(IClaimsSettingsCache settings)
{
    public bool CanAutoApprove(Claim c) => c.Amount <= settings.Current.AutoApproveLimit;
}
// Claim 1001 (45,000) with limit 25,000 -> manual review
```

### Why `AddSingleton<T>()` is usually better than the classic pattern

| | Classic `Instance` property | DI `AddSingleton` |
| --- | --- | --- |
| How clients get it | `HospitalCodeLookup.Instance` (hidden, global) | Constructor parameter (explicit) |
| Testability | Hard: can't swap or reset the static | Easy: pass a fake `IClaimsSettingsCache` |
| Dependencies of the singleton | Must `new` or look them up itself | Injected (`ILogger`, `TimeProvider`, options) |
| Lifetime control | Process-wide, forever | Per container (each test host gets its own) |
| Disposal | Never disposed | Container disposes `IDisposable` singletons on shutdown |
| Changing to scoped later | Rewrite all callers | Change one registration line |
| Enforces single instance | Yes (private constructor) | By convention (someone can still `new` it) |

The classic pattern mixes two responsibilities: the class's real job and **managing its own lifetime**. DI moves lifetime management to the composition root (Single Responsibility and Dependency Inversion, see those pages).

## 6. Variations

**Registration forms in MS DI**

```csharp
services.AddSingleton<IClaimsSettingsCache, ClaimsSettingsCache>();       // container creates on first resolve
services.AddSingleton<IClaimsSettingsCache>(sp => new ClaimsSettingsCache(
    sp.GetRequiredService<IServiceScopeFactory>(), TimeProvider.System,
    sp.GetRequiredService<ILogger<ClaimsSettingsCache>>()));               // factory
services.AddSingleton(new HospitalCodeLookupOptions { Region = "IN" });    // pre-built instance (not disposed by container)
services.AddKeyedSingleton<IPaymentGateway, RazorPayGateway>("razorpay");  // one singleton per key (.NET 8+)
```

**Static class instead of singleton.** For stateless helpers (`CoPayCalculator.Payable(amount)`) a static class is simpler. Use a singleton object when you need an instance: to implement an interface, be injected, hold disposable resources or be lazily initialised.

| | Static class | Singleton |
| --- | --- | --- |
| Implements interfaces | No | Yes |
| Can be passed / injected | No | Yes |
| Lazy initialisation | Type initializer only | Full control (`Lazy<T>`) |
| Inheritance / polymorphism | No | Yes (via interface) |
| Best for | Pure functions, extension methods | Shared stateful service |

**Per-thread or per-context "singletons":** `[ThreadStatic]`, `ThreadLocal<T>`, `AsyncLocal<T>` give one instance per thread or async flow. These are scoped singletons, not true singletons.

**Multiton:** a controlled set of named instances (`Dictionary<string, T>`); keyed singletons in DI are the modern equivalent.

**Generic singleton holder:**

```csharp
public static class Singleton<T> where T : new()
{
    private static readonly Lazy<T> _instance = new(() => new T());
    public static T Instance => _instance.Value;
}
// Each closed type (Singleton<A>, Singleton<B>) has its own static field.
```

## 7. Where .NET Uses It

| Example | Notes |
| --- | --- |
| `HttpClient` guidance | Don't `new HttpClient()` per request (socket exhaustion). Either share one long-lived instance with `SocketsHttpHandler { PooledConnectionLifetime = TimeSpan.FromMinutes(2) }` (handles DNS changes) or use `IHttpClientFactory`, which pools handlers for you. |
| `ArrayPool<T>.Shared` | Process-wide shared array pool: `var buf = ArrayPool<byte>.Shared.Rent(4096); ... Return(buf);` |
| `TimeProvider.System` (.NET 8+) | Singleton system clock; register with `AddSingleton(TimeProvider.System)` and fake it in tests |
| `EqualityComparer<T>.Default`, `Comparer<T>.Default`, `StringComparer.OrdinalIgnoreCase` | Cached shared instances |
| `Encoding.UTF8`, `CultureInfo.InvariantCulture` | Static shared instances |
| `Array.Empty<T>()`, `Task.CompletedTask` | Cached singletons to avoid allocations |
| `MemoryPool<T>.Shared`, `JsonSerializerOptions.Default` (.NET 8+) | Shared instances |
| ASP.NET Core | `IConfiguration`, `ILoggerFactory`, `IMemoryCache`, `IHostEnvironment`, hosted services and `IOptions<T>` are registered as DI singletons |

## 8. When to Use and When Not To

**Use when**

- Exactly one instance is required for correctness (one in-memory cache, one connection multiplexer such as `IConnectionMultiplexer` for Redis, one hardware device gateway).
- The object is expensive to create and safe to share (immutable reference data, compiled regex sets, pooled clients).
- It is thread-safe or immutable.

**Avoid when**

- You only want convenient global access ("everyone needs the logger, so make it static"). Inject it instead.
- The object holds per-user or per-request state.
- It depends on scoped services such as `DbContext`.
- You need different configurations in different tests or tenants.

**Pitfalls**

- **Hidden dependencies:** `HospitalCodeLookup.Instance` inside a method doesn't appear in the constructor, so readers and tests can't see or replace it.
- **Global mutable state:** tests interfere with each other (order-dependent tests), and concurrent requests race.
- **Captive dependency:** a singleton that receives a scoped or transient service keeps it alive forever. A captured `DbContext` is shared across requests (not thread-safe, stale change tracker, memory growth).

```csharp
public class BadCache(ClaimsDbContext db) { }                 // scoped DbContext captured by singleton
builder.Services.AddSingleton<BadCache>();
// Development: InvalidOperationException "Cannot consume scoped service ... from singleton"
// (ValidateScopes is on by default in Development; enable in all environments:)
builder.Host.UseDefaultServiceProvider(o => { o.ValidateScopes = true; o.ValidateOnBuild = true; });
// Fix: inject IServiceScopeFactory and create a scope per operation (see section 5).
```

- **Mutable shared state without synchronisation:** a `Dictionary` mutated from many requests corrupts. Use immutable snapshots swapped atomically, `ConcurrentDictionary`, `FrozenDictionary`, or locks.
- **Initialisation exceptions:** a static initializer that throws breaks the type for the whole process; `Lazy<T>` caches the exception too (in `ExecutionAndPublication` mode).
- **Memory leaks:** singletons that subscribe to events or keep growing collections are never collected.
- **Multiple instances anyway:** separate `AssemblyLoadContext`s, multiple app instances in a web farm or Kubernetes pods. A singleton is one per process, not one per system. Use a distributed cache or lock for cluster-wide uniqueness.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Factory Method / Abstract Factory | Factories are often singletons; a factory can also return a shared instance |
| Builder | A builder can produce an immutable object that is then registered as a singleton |
| Flyweight | Shares many fine-grained instances by key; Singleton shares exactly one |
| Facade | A facade is frequently a single shared instance |
| Object Pool | Manages a set of reusable instances (`ArrayPool<T>.Shared` is a singleton pool) |
| Monostate | All instances share static state; looks like normal objects but behaves like a singleton (avoid) |
| Service Locator | Often implemented as a singleton; both hide dependencies |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Singleton = one instance + global access point; the class controls creation with a private constructor.
- Naive lazy initialisation is not thread-safe; use `Lazy<T>` or `static readonly`.
- Double-checked locking needs `volatile` and is easy to get wrong.
- Mark the class `sealed`.
- In ASP.NET Core prefer a normal class registered with `AddSingleton`; it is testable and has explicit dependencies.
- Singletons must be thread-safe; prefer immutable data and atomic swaps.
- Never capture scoped services (like `DbContext`) in a singleton; use `IServiceScopeFactory`.
- One per process, not per cluster.
- .NET examples: `ArrayPool<T>.Shared`, `TimeProvider.System`, `Encoding.UTF8`, shared `HttpClient` / `IHttpClientFactory`.

**Cheat sheet**

```csharp
// Classic, thread-safe, lazy
public sealed class Lookup
{
    private static readonly Lazy<Lookup> _instance = new(() => new Lookup());
    public static Lookup Instance => _instance.Value;
    private Lookup() { }
}

// Simplest thread-safe
public sealed class Eager { public static Eager Instance { get; } = new(); private Eager() { } }

// Preferred in ASP.NET Core
builder.Services.AddSingleton<IClaimsSettingsCache, ClaimsSettingsCache>();
builder.Services.AddSingleton(TimeProvider.System);

// Singleton needing scoped services
public sealed class Cache(IServiceScopeFactory f)
{
    public async Task LoadAsync() { using var s = f.CreateScope(); var db = s.ServiceProvider.GetRequiredService<ClaimsDbContext>(); }
}
```

**Checklist**

- [ ] Write naive, lock, double-checked, static readonly and `Lazy<T>` versions from memory
- [ ] Demonstrate the race in the naive version with `Parallel.For`
- [ ] Explain why the class should be `sealed` with a private constructor
- [ ] Convert a classic singleton into an interface + `AddSingleton` registration
- [ ] Explain a captive dependency and fix it with `IServiceScopeFactory`
- [ ] Make shared state thread-safe with an immutable snapshot
- [ ] Explain static class vs singleton
- [ ] Explain correct `HttpClient` lifetime

**Interview questions (short answers)**

1. **What is the Singleton pattern?** A creational pattern ensuring a class has one instance with a global access point.
2. **How do you make a singleton thread-safe in C#?** Use `Lazy<T>` or a `static readonly` field initialised by the CLR; or a lock with double-checked locking.
3. **Why is double-checked locking tricky?** Without `volatile` (memory barriers) another thread could see a partially constructed object; it is also easy to drop one of the checks.
4. **Static class vs singleton?** A singleton is an object: it can implement interfaces, be injected, be lazily created and disposed. A static class cannot.
5. **Why is the classic singleton considered an anti-pattern by some?** It is global mutable state, hides dependencies and is hard to replace in tests.
6. **`AddSingleton` vs classic singleton?** `AddSingleton` lets the container manage one instance per container with explicit, injectable dependencies and testability; the class itself has a public constructor.
7. **What is a captive dependency?** A longer-lived service (singleton) holding a shorter-lived one (scoped/transient), keeping it alive beyond its intended lifetime.
8. **How do you use `DbContext` from a singleton?** Inject `IServiceScopeFactory`, create a scope per operation, and resolve `DbContext` from it.
9. **Is a singleton unique across a web farm?** No, one per process (per `AppDomain`/load context); use distributed caching or locks for cluster-wide state.
10. **Should `HttpClient` be a singleton?** Reuse it: either a long-lived instance with `PooledConnectionLifetime`, or `IHttpClientFactory`. Don't create one per request.
11. **Name singletons in the BCL.** `ArrayPool<T>.Shared`, `TimeProvider.System`, `Encoding.UTF8`, `EqualityComparer<T>.Default`, `Task.CompletedTask`.
12. **What does `LazyThreadSafetyMode.ExecutionAndPublication` do?** Only one thread runs the factory; others wait and get the same value (default for `Lazy<T>`).
13. **What happens if a singleton's constructor throws?** For static initializers you get `TypeInitializationException` forever; `Lazy<T>` caches the exception in the default mode.
14. **Why seal a singleton class?** To prevent subclasses from creating additional instances and to allow devirtualisation.
