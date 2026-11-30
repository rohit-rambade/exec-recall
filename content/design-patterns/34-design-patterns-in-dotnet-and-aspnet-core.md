# Design Patterns in .NET & ASP.NET Core

You use design patterns every day in .NET without writing them: the framework is built from them. This page tours where the BCL, ASP.NET Core and EF Core apply each pattern, with a short snippet showing it in action, so you can recognise them in interviews and copy the same shapes in your own code.

## 1. The Map

| Pattern | Where in .NET | What varies / what it buys you |
| --- | --- | --- |
| Builder | `WebApplication.CreateBuilder`, `HostApplicationBuilder`, `StringBuilder`, `UriBuilder`, `DbContextOptionsBuilder` | Step-by-step configuration before an immutable object is built |
| Factory | `IHttpClientFactory`, `ILoggerFactory`, `DbProviderFactory`, `IDbContextFactory<T>` | Creation logic and pooling hidden behind a method |
| Singleton | `AddSingleton`, `ArrayPool<T>.Shared`, `TimeProvider.System`, `EqualityComparer<T>.Default` | One shared instance, lifetime owned by DI or a static |
| Decorator | `Stream` wrappers (`BufferedStream`, `GZipStream`, `CryptoStream`), `DelegatingHandler` | Add behaviour around an object with the same interface |
| Chain of Responsibility | Middleware pipeline, MVC filters, endpoint filters, `DelegatingHandler` chain | Each handler can act and pass on, or short-circuit |
| Strategy | `IComparer<T>`, `IEqualityComparer<T>`, authentication handlers, `IOutputCachePolicy`, `JsonNamingPolicy` | Swap an algorithm at run time |
| Observer | C# events, `IObservable<T>`, `IOptionsMonitor<T>.OnChange`, `DiagnosticSource`, `IChangeToken` | Notify subscribers of changes |
| Iterator | `IEnumerable<T>`/`IEnumerator<T>`, `yield return`, `IAsyncEnumerable<T>` | Traverse without exposing the collection |
| Template Method | `BackgroundService.ExecuteAsync`, `DbContext.OnModelCreating`, `JsonConverter<T>`, `AuthenticationHandler<T>` | Base class fixes the algorithm, you fill in steps |
| Adapter | `StreamReader`/`StreamWriter`, `TextReader` over `string`, `IHttpClientFactory` + typed clients | Make one interface usable as another |
| Proxy | EF Core lazy-loading proxies, `DispatchProxy`, WCF/gRPC client stubs, `Lazy<T>` | Stand-in that controls access to the real object |
| Composite | Configuration sections, `CompositeFileProvider`, `CompositeChangeToken`, Blazor component tree | Treat a tree of objects as one object |
| Options | `IOptions<T>`, `IOptionsSnapshot<T>`, `IOptionsMonitor<T>` | Typed, validated config injected through DI |
| Unit of Work / Repository | `DbContext` / `DbSet<T>` | Track changes and commit atomically; collection-like data access |
| Mediator-like | Endpoint routing, `IMediator`-style libraries, `IHubContext<T>` | Central object routes requests to handlers |
| Facade | `WebApplication`, `File`, `HttpClient` convenience methods (`GetFromJsonAsync`) | Simple front over a complex subsystem |
| Flyweight | String interning, `ArrayPool<T>`, cached boxed `Task`s (`Task.CompletedTask`) | Share instances to save memory |
| Prototype | `ICloneable`, record `with` expressions | Copy an existing object instead of constructing |
| Command | `ICommand` (WPF/MAUI), `System.CommandLine`, background work items | Wrap a request as an object |
| Memento | `ChangeTracker` original values, `DbContext` entry snapshots | Capture state to restore or compare later |
| Visitor | `ExpressionVisitor`, Roslyn `CSharpSyntaxWalker` | Add operations over a tree without changing node classes |
| Interpreter | `System.Linq.Expressions`, `Regex`, LINQ providers | Evaluate a language represented as a tree |

## 2. Creational Patterns

**Builder: `WebApplication.CreateBuilder`**

The builder collects services, configuration, logging and host settings; `Build()` produces an immutable `WebApplication`. After `Build()` you cannot add services, which is the classic Builder separation of construction and representation.

```csharp
var builder = WebApplication.CreateBuilder(args);           // builder
builder.Services.AddControllers();                          // configure parts
builder.Configuration.AddJsonFile("claims.json", optional: true);
builder.Logging.AddConsole();
var app = builder.Build();                                  // product

// Same idea for the generic host and for EF Core options
var host = Host.CreateApplicationBuilder(args);
var options = new DbContextOptionsBuilder<ClaimsDbContext>()
    .UseSqlServer(connectionString)
    .EnableSensitiveDataLogging()
    .Options;
```

Other builders: `StringBuilder`, `UriBuilder`, `SqlConnectionStringBuilder`, `ImmutableArray.CreateBuilder<T>()`, `ModelBuilder` in EF Core (fluent API).

**Factory: `IHttpClientFactory` and `ILoggerFactory`**

`IHttpClientFactory` creates `HttpClient` instances while pooling and recycling the underlying handlers (avoiding socket exhaustion and stale DNS). Callers ask for a client by name or type and never see the handler management.

```csharp
builder.Services.AddHttpClient("hospital", c => c.BaseAddress = new Uri("https://hospital.example/api/"));

public sealed class HospitalLookup(IHttpClientFactory factory)
{
    public Task<HospitalDto?> GetAsync(string code) =>
        factory.CreateClient("hospital").GetFromJsonAsync<HospitalDto>($"hospitals/{code}");
}

// ILoggerFactory: creates loggers per category
var logger = loggerFactory.CreateLogger("Claims.Approval");

// IDbContextFactory<T>: for Blazor Server / background work where a scoped context does not fit
builder.Services.AddDbContextFactory<ClaimsDbContext>(o => o.UseSqlServer(cs));
await using var db = await dbFactory.CreateDbContextAsync();
```

`DbProviderFactories.GetFactory("Microsoft.Data.SqlClient")` is a textbook Abstract Factory: one factory creates a family of related objects (connection, command, parameter) for a provider.

**Singleton: DI lifetimes**

Modern .NET rarely uses a hand-written `static Instance`; the container owns the single instance.

```csharp
builder.Services.AddSingleton<IClaimRuleCache, ClaimRuleCache>();   // one per app
builder.Services.AddScoped<ClaimService>();                         // one per request
builder.Services.AddTransient<IClaimNumberGenerator, ClaimNumberGenerator>();   // new every time

// Framework singletons exposed as statics
var pool = ArrayPool<byte>.Shared;
var now  = TimeProvider.System.GetUtcNow();
var cmp  = StringComparer.OrdinalIgnoreCase;
```

Singletons must be thread-safe and must not capture scoped services (enable `ValidateScopes` / `ValidateOnBuild`, on by default in Development).

**Prototype: records and `with`**

```csharp
var original = new ClaimDto(1001, "Ravi Kumar", "City Care", 45_000m, ClaimStatus.Pending);
var approved = original with { Status = ClaimStatus.Approved };     // shallow copy with changes
```

## 3. Structural Patterns

**Decorator: `Stream` wrappers**

Each stream wraps another `Stream` and adds one responsibility while exposing the same `Stream` API.

```csharp
await using var file   = File.Create("claims.json.gz");            // concrete component
await using var gzip   = new GZipStream(file, CompressionLevel.Optimal);   // decorator: compression
await using var buffer = new BufferedStream(gzip, 64 * 1024);      // decorator: buffering
await JsonSerializer.SerializeAsync(buffer, claims);               // caller only sees Stream
```

**Decorator (and chain): `DelegatingHandler`**

Outgoing `HttpClient` handlers wrap an inner handler: logging, retries, auth headers.

```csharp
public sealed class CorrelationIdHandler(IHttpContextAccessor ctx) : DelegatingHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage req, CancellationToken ct)
    {
        req.Headers.TryAddWithoutValidation("X-Correlation-Id", ctx.HttpContext?.TraceIdentifier);
        return base.SendAsync(req, ct);                             // call the wrapped handler
    }
}

builder.Services.AddTransient<CorrelationIdHandler>();
builder.Services.AddHttpClient<HospitalClient>()
    .AddHttpMessageHandler<CorrelationIdHandler>()
    .AddStandardResilienceHandler();                                // Polly-based retry/circuit breaker
```

Scrutor's `services.Decorate<IClaimRepository, CachedClaimRepository>()` brings the same idea to your own DI registrations.

**Adapter: `StreamReader`**

`StreamReader` adapts a byte-oriented `Stream` to the character-oriented `TextReader` interface. `StringReader` adapts a `string` to the same interface, so any API taking `TextReader` works with files, network streams or in-memory text.

```csharp
using var reader = new StreamReader(networkStream, Encoding.UTF8);   // Stream -> TextReader
string? line = await reader.ReadLineAsync();

TextReader csv = new StringReader("1001,Ravi Kumar,45000");          // string -> TextReader
```

Typed `HttpClient`s are often adapters too: they wrap a third-party REST API behind your own interface (`IHospitalDirectory`).

**Proxy: EF Core lazy loading and `DispatchProxy`**

With `UseLazyLoadingProxies()`, EF Core generates subclasses of your entities at run time. Accessing a navigation property on the proxy triggers a database load: a *virtual proxy*.

```csharp
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseLazyLoadingProxies().UseSqlServer(cs));

public class Claim { public int ClaimId { get; set; } public virtual Policy Policy { get; set; } = null!; }

var claim = await db.Claims.FirstAsync();
Console.WriteLine(claim.GetType().Name);   // ClaimProxy (Castle-generated)
var policy = claim.Policy;                 // SELECT ... FROM Policies runs here
```

`DispatchProxy` lets you build your own proxies for interfaces, for example timing every call:

```csharp
public class TimingProxy<T> : DispatchProxy where T : class
{
    private T _target = null!;
    public static T Create(T target)
    {
        T proxy = Create<T, TimingProxy<T>>();
        ((TimingProxy<T>)(object)proxy)._target = target;
        return proxy;
    }
    protected override object? Invoke(MethodInfo? method, object?[]? args)
    {
        var sw = Stopwatch.StartNew();
        try { return method!.Invoke(_target, args); }
        finally { Console.WriteLine($"{method!.Name} took {sw.ElapsedMilliseconds} ms"); }
    }
}

IClaimRepository repo = TimingProxy<IClaimRepository>.Create(new EfClaimRepository(db));
```

gRPC generated clients and `Lazy<T>` are also proxies.

**Composite: configuration and file providers**

Configuration is a tree: `IConfigurationSection` and `IConfigurationRoot` both implement `IConfiguration`, so you treat a single value, a section or the whole tree the same way. `CompositeFileProvider` combines several `IFileProvider`s and is itself an `IFileProvider`.

```csharp
IConfiguration limits = builder.Configuration.GetSection("ClaimLimits");   // a subtree, same interface
decimal max = limits.GetValue<decimal>("AutoApproveMax");

foreach (var child in limits.GetChildren()) Console.WriteLine($"{child.Key} = {child.Value}");

var files = new CompositeFileProvider(
    new PhysicalFileProvider(Path.Combine(env.ContentRootPath, "templates")),
    new ManifestEmbeddedFileProvider(typeof(Program).Assembly));          // one provider made of two
```

**Facade: `WebApplication` and convenience APIs**

`WebApplication` is a facade over the host, the DI container, the middleware pipeline and endpoint routing. `File.ReadAllTextAsync` hides `FileStream` + `StreamReader` + encoding detection; `HttpClient.GetFromJsonAsync` hides request, status check and deserialisation.

**Flyweight:** `string.Intern`, `ArrayPool<T>.Shared`, cached `Task.CompletedTask`, and the cached small boxed values used by the runtime all share instances instead of allocating new ones.

## 4. Behavioural Patterns

**Chain of Responsibility: middleware**

Each middleware gets the `HttpContext` and a `next` delegate; it can do work before and after calling `next`, or short-circuit by not calling it.

```csharp
app.Use(async (ctx, next) =>
{
    if (!ctx.Request.Headers.ContainsKey("X-Api-Key"))
    {
        ctx.Response.StatusCode = 401;                   // short-circuit: chain stops here
        return;
    }
    await next(ctx);                                     // pass to the next handler
});
app.UseAuthentication();
app.UseAuthorization();
app.MapControllers();
```

MVC filters (`IAsyncActionFilter`, `IExceptionFilter`) and minimal API endpoint filters follow the same shape:

```csharp
app.MapPost("/claims", (SubmitClaimRequest req) => Results.Ok())
   .AddEndpointFilter(async (ctx, next) =>
   {
       var req = ctx.GetArgument<SubmitClaimRequest>(0);
       return req.Amount <= 0 ? Results.BadRequest("Amount must be positive") : await next(ctx);
   });
```

See the Middleware & the Request Pipeline page in the Web API section.

**Strategy: comparers, authentication, output caching**

```csharp
// IComparer<T>: the sort algorithm is fixed, the comparison strategy is plugged in
claims.Sort(Comparer<Claim>.Create((a, b) => b.Amount.CompareTo(a.Amount)));
var byHospital = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);   // equality strategy

// Authentication: each scheme is a strategy (handler) chosen by name
builder.Services.AddAuthentication("Bearer")
    .AddJwtBearer("Bearer", o => { /* ... */ })
    .AddScheme<ApiKeyOptions, ApiKeyHandler>("ApiKey", null);

// Output caching: IOutputCachePolicy decides cacheability per request
public sealed class ClaimsCachePolicy : IOutputCachePolicy
{
    public ValueTask CacheRequestAsync(OutputCacheContext ctx, CancellationToken ct)
    {
        ctx.EnableOutputCaching = true;
        ctx.AllowCacheLookup = ctx.HttpContext.Request.Method == "GET";
        ctx.AllowCacheStorage = true;
        ctx.ResponseExpirationTimeSpan = TimeSpan.FromMinutes(1);
        return ValueTask.CompletedTask;
    }
    public ValueTask ServeFromCacheAsync(OutputCacheContext ctx, CancellationToken ct) => ValueTask.CompletedTask;
    public ValueTask ServeResponseAsync(OutputCacheContext ctx, CancellationToken ct) => ValueTask.CompletedTask;
}
builder.Services.AddOutputCache(o => o.AddPolicy("claims", new ClaimsCachePolicy()));
```

Other strategies: `JsonNamingPolicy`, `IPasswordHasher<T>`, retry strategies in Polly, `RateLimiter` partition policies, load-balancing policies in YARP.

**Observer: events, `IOptionsMonitor`, `DiagnosticSource`**

```csharp
// C# events
public sealed class ClaimWorkflow
{
    public event EventHandler<ClaimApprovedEventArgs>? Approved;
    public void Approve(Claim c) { /* ... */ Approved?.Invoke(this, new(c.ClaimId)); }
}

// Options change notifications
public sealed class LimitsWatcher(IOptionsMonitor<ClaimLimitsOptions> monitor, ILogger<LimitsWatcher> log)
{
    private readonly IDisposable? _sub = monitor.OnChange(o =>
        log.LogInformation("Auto-approve limit changed to {Max}", o.AutoApproveMax));
}

// DiagnosticListener: framework publishes, tools (APM, OpenTelemetry) subscribe
DiagnosticListener.AllListeners.Subscribe(new ListenerObserver());   // IObserver<DiagnosticListener>
```

`IObservable<T>`/`IObserver<T>` are the BCL's formal Observer interfaces (used by Reactive Extensions); `IChangeToken` is the lightweight version used by configuration and file watching.

**Iterator: `IEnumerable<T>` and `yield`**

```csharp
public static IEnumerable<Claim> PendingOlderThan(IEnumerable<Claim> claims, int days)
{
    var cutoff = DateTime.UtcNow.AddDays(-days);
    foreach (var c in claims)
        if (c.Status == ClaimStatus.Pending && c.SubmittedAt < cutoff)
            yield return c;                         // compiler generates the iterator class
}

// Async iterator: stream rows from EF Core without loading all
await foreach (var c in db.Claims.AsAsyncEnumerable()) { /* ... */ }
```

LINQ operators are chained iterators with deferred execution.

**Template Method: `BackgroundService` and `DbContext`**

`BackgroundService.StartAsync` handles startup and cancellation and calls your `ExecuteAsync`; `DbContext` builds its model and calls your `OnModelCreating`.

```csharp
public sealed class ClaimReminderWorker(IServiceScopeFactory scopes) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stop)          // the step you fill in
    {
        using var timer = new PeriodicTimer(TimeSpan.FromHours(1));
        while (await timer.WaitForNextTickAsync(stop)) { /* send reminders */ }
    }
}

public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> o) : DbContext(o)
{
    protected override void OnModelCreating(ModelBuilder mb) =>                // hook
        mb.Entity<Claim>().Property(c => c.Amount).HasPrecision(18, 2);
}
```

Others: `JsonConverter<T>.Read/Write`, `AuthenticationHandler<T>.HandleAuthenticateAsync`, `ControllerBase` + action methods, `Stream` (override `Read` and get `ReadAsync`, `CopyTo` for free).

**Command:** `ICommand` in WPF/MAUI (with `CanExecute`), `System.CommandLine` commands, and messages placed on a queue (`Channel<T>` of work items) are commands: requests as objects that can be queued, logged or undone.

**Memento:** EF Core's change tracker keeps original values (`entry.OriginalValues`) so it can detect changes and you can reset an entity (`entry.CurrentValues.SetValues(entry.OriginalValues)`).

**Visitor:** `ExpressionVisitor` (rewrite expression trees, used by EF Core's query pipeline) and Roslyn's `CSharpSyntaxWalker`/`CSharpSyntaxRewriter`.

## 5. Architectural Patterns in the Framework

**Options pattern**

```csharp
builder.Services.AddOptions<ClaimLimitsOptions>()
    .BindConfiguration("ClaimLimits")
    .ValidateDataAnnotations()
    .ValidateOnStart();
// inject IOptions<T> / IOptionsSnapshot<T> / IOptionsMonitor<T>
```

The Options pattern combines Builder (`OptionsBuilder<T>`), Strategy (`IConfigureOptions<T>`, `IValidateOptions<T>`) and Observer (`IOptionsMonitor<T>`). Full coverage is on the Configuration & the Options Pattern page.

**Unit of Work / Repository: `DbContext` / `DbSet<T>`**

```csharp
var claim = await db.Claims.FindAsync(1001);        // DbSet<T>: repository-like collection
claim!.ApprovedAmount = 40_000m;                    // change tracked
db.Policies.Add(new Policy { PolicyNo = "POL-779" });
await db.SaveChangesAsync();                        // Unit of Work: one transaction for both
```

**Mediator-like: endpoint routing**

Endpoint routing decouples the request from the code that handles it: middleware does not call controllers directly; the routing system matches the request to an `Endpoint` and the endpoint middleware invokes it. Libraries such as MediatR (and similar hand-written dispatchers) apply the Mediator idea inside the application: `sender.Send(new ApproveClaimCommand(...))` finds the single handler. SignalR's `IHubContext<T>` mediates between server code and connected clients.

```csharp
app.MapGet("/claims/{id:int}", GetClaim);     // routing table maps request -> handler
app.UseRouting();                             // match
app.UseEndpoints(_ => { });                   // dispatch (implicit in minimal hosting)
```

**Dependency Injection** itself combines Factory (the container creates objects), Singleton (lifetimes), Strategy (choose implementation by registration) and Composite (`IEnumerable<T>` resolves all registrations).

## 6. How to Use This Knowledge

- When designing your own extension points, copy the framework shapes: `Add*`/`Use*` builder extensions, `I*Factory`, handler chains with `next`, options classes with validation.
- When reading unfamiliar framework code, ask "which pattern is this?": it tells you where to plug in (override a hook, register a strategy, add a handler).
- In interviews, a framework example is the most convincing answer to "where have you used pattern X?".

## 7. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- `WebApplication.CreateBuilder` is Builder; `IHttpClientFactory` is Factory; DI lifetimes replace hand-written singletons.
- Streams and `DelegatingHandler` are Decorators; middleware and filters form a Chain of Responsibility.
- `IComparer<T>`, authentication handlers and `IOutputCachePolicy` are Strategies.
- Events, `IOptionsMonitor.OnChange`, `IObservable<T>` and `DiagnosticSource` are Observers.
- `IEnumerable<T>` with `yield` is Iterator; `BackgroundService` and `OnModelCreating` are Template Methods.
- `StreamReader` is an Adapter; EF lazy-loading proxies and `DispatchProxy` are Proxies.
- Configuration sections and `CompositeFileProvider` are Composites.
- `DbContext`/`DbSet<T>` are Unit of Work and Repository.

**Cheat sheet**

```csharp
var builder = WebApplication.CreateBuilder(args);                     // Builder
builder.Services.AddHttpClient<HospitalClient>()                      // Factory
       .AddHttpMessageHandler<CorrelationIdHandler>();                // Decorator / chain
builder.Services.AddSingleton<IRuleCache, RuleCache>();               // Singleton lifetime
builder.Services.AddOptions<ClaimLimitsOptions>().BindConfiguration("ClaimLimits");   // Options
builder.Services.AddHostedService<ClaimReminderWorker>();             // Template Method
var app = builder.Build();
app.Use(async (ctx, next) => await next(ctx));                        // Chain of Responsibility
app.MapGet("/claims", (ClaimsDbContext db) => db.Claims.ToListAsync());   // Routing (mediator-like), Repository
claims.Sort(Comparer<Claim>.Create((a, b) => a.Amount.CompareTo(b.Amount)));   // Strategy
monitor.OnChange(o => Console.WriteLine(o.AutoApproveMax));           // Observer
IEnumerable<Claim> Pending() { foreach (var c in all) if (c.IsPending) yield return c; }   // Iterator
using var r = new StreamReader(stream);                               // Adapter
```

**Checklist**

- [ ] Name a .NET example for each of the 23 GoF patterns you can
- [ ] Explain why `IHttpClientFactory` exists (handler pooling, DNS)
- [ ] Write a `DelegatingHandler` and register it on a typed client
- [ ] Write middleware that short-circuits the pipeline
- [ ] Use `IComparer<T>` or `IEqualityComparer<T>` as a strategy
- [ ] Subscribe to `IOptionsMonitor<T>.OnChange`
- [ ] Write a `BackgroundService` and explain the Template Method shape
- [ ] Explain how EF Core lazy-loading proxies work
- [ ] Explain why `DbContext` is a Unit of Work

**Interview questions (short answers)**

1. **Which pattern is `WebApplication.CreateBuilder`?** Builder: configure services, config and logging step by step, then `Build()` the app.
2. **Why use `IHttpClientFactory`?** It is a factory that pools and rotates `HttpMessageHandler`s, avoiding socket exhaustion and stale DNS, and centralises client configuration.
3. **Which pattern is ASP.NET Core middleware?** Chain of Responsibility (also called a pipeline): each component may handle, pass on or short-circuit.
4. **Give a Decorator example in .NET.** `GZipStream` or `BufferedStream` wrapping a `FileStream`; `DelegatingHandler` wrapping an inner HTTP handler.
5. **How is Singleton done in modern .NET?** By registering with `AddSingleton`; the container controls the single instance, so it stays testable.
6. **Give a Strategy example.** `IComparer<T>` passed to `List<T>.Sort`, or authentication handlers selected by scheme.
7. **Which pattern is `IOptionsMonitor<T>.OnChange`?** Observer: subscribers are notified when configuration reloads.
8. **How does `yield return` relate to Iterator?** The compiler generates an `IEnumerator<T>` state machine for you.
9. **Which pattern is `BackgroundService`?** Template Method: the base class manages start/stop and calls your `ExecuteAsync`.
10. **Which pattern is `StreamReader`?** Adapter: it adapts a byte `Stream` to the `TextReader` interface.
11. **How do EF Core lazy-loading proxies work?** EF generates subclasses overriding virtual navigation properties; first access loads the data (virtual proxy).
12. **Which patterns does `DbContext` implement?** Unit of Work (change tracking, `SaveChanges`) and, with `DbSet<T>`, Repository.
13. **Where is Composite in ASP.NET Core?** Configuration sections (sections and the root share `IConfiguration`), `CompositeFileProvider`, `CompositeChangeToken`.
14. **What does `DispatchProxy` do?** Generates a run-time proxy for an interface, routing every call through your `Invoke` method.
15. **Is endpoint routing a Mediator?** In spirit: it decouples requests from handlers by routing through a central table; MediatR-style libraries apply the same idea in-process.
