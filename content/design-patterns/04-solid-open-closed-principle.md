# SOLID: Open/Closed Principle

The "O" in SOLID: add new behaviour by adding new code, not by editing code that already works. This page refactors a growing discount `switch` into rules registered with DI, lists the extension points C# gives you, shows OCP in ASP.NET Core and explains when a plain `switch` is perfectly fine.

## 1. Definition

> Software entities (classes, modules, functions) should be **open for extension** but **closed for modification**. (Bertrand Meyer, 1988; popularised by Robert C. Martin)

- **Open for extension:** you can make the module do new things.
- **Closed for modification:** you don't have to edit its existing, tested source to do so.

Meyer's original meaning was via inheritance (extend a class by subclassing it). Martin's version, used today, is via **abstractions and polymorphism**: the stable code depends on an interface, and new behaviour arrives as new implementations.

**Analogy:** a power strip. You add a phone charger or a lamp by plugging it in. You don't open the strip and solder in new wires. The socket is the extension point; the strip is closed.

**Why it matters**

- Existing, tested code isn't touched, so it can't be broken by the change.
- New features become additions (new files), which are easier to review and less likely to conflict.
- Teams and plugins can extend a system without access to its source.

**OCP is relative.** No code is closed to *every* change. You choose the axes that are likely to change (new discount types, new payment providers, new export formats) and make those extensible. Guessing every axis up front is over-engineering.

## 2. The Problem: a Discount Calculator with a Growing Switch

An e-commerce checkout. It started with one discount and grew every sale season.

```csharp
namespace Shop.Before;

public enum CustomerTier { Regular, Silver, Gold }

public sealed record Order(string OrderId, CustomerTier Tier, decimal Subtotal,
                           string? CouponCode, DateOnly OrderDate, int ItemCount);

public class DiscountCalculator
{
    public decimal Calculate(Order order, string discountType)
    {
        switch (discountType)
        {
            case "Tier":
                return order.Tier switch
                {
                    CustomerTier.Gold   => order.Subtotal * 0.10m,
                    CustomerTier.Silver => order.Subtotal * 0.05m,
                    _ => 0
                };
            case "Coupon":
                if (order.CouponCode == "WELCOME100") return 100;
                if (order.CouponCode == "FLAT10")     return order.Subtotal * 0.10m;
                return 0;
            case "Festive":                                   // added for Diwali
                return order.OrderDate.Month == 11 ? order.Subtotal * 0.15m : 0;
            case "Bulk":                                      // added next sprint
                return order.ItemCount >= 10 ? order.Subtotal * 0.07m : 0;
            // case "FirstOrder": ...                          // marketing wants this next week
            default:
                throw new ArgumentException($"Unknown discount {discountType}");
        }
    }
}
```

The same idea often appears in insurance as a premium calculator: `switch (policyType) { case "Health": ... case "Motor": ... case "Travel": ... }`.

**Pain**

- **Every new discount edits this class.** The tested Tier and Coupon logic is reopened each time and can regress.
- The class grows without bound and mixes unrelated rules (marketing coupons, loyalty tiers, festive campaigns).
- `"Festive"` strings are magic values; a typo is a run-time exception.
- Several teams edit the same file: merge conflicts.
- The `switch` often appears in more than one place (calculation, display label, eligibility check), and you must update all of them ("shotgun surgery").
- You can't add a discount from another assembly (a plugin, a client-specific build).

## 3. Refactoring with Polymorphism (Strategy)

### Step 1: define the extension point

```csharp
namespace Shop;

public enum CustomerTier { Regular, Silver, Gold }

public sealed record Order(string OrderId, CustomerTier Tier, decimal Subtotal,
                           string? CouponCode, DateOnly OrderDate, int ItemCount);

public sealed record Discount(string Rule, decimal Amount);

public interface IDiscountRule
{
    string Name { get; }
    Discount? Apply(Order order);    // null = not applicable
}
```

### Step 2: one class per rule

```csharp
public sealed class TierDiscountRule : IDiscountRule
{
    public string Name => "Loyalty tier";
    public Discount? Apply(Order o) => o.Tier switch
    {
        CustomerTier.Gold   => new(Name, o.Subtotal * 0.10m),
        CustomerTier.Silver => new(Name, o.Subtotal * 0.05m),
        _ => null
    };
}

public sealed class CouponDiscountRule : IDiscountRule
{
    public string Name => "Coupon";
    public Discount? Apply(Order o) => o.CouponCode switch
    {
        "WELCOME100" => new(Name, 100m),
        "FLAT10"     => new(Name, o.Subtotal * 0.10m),
        _ => null
    };
}

public sealed class FestiveDiscountRule(TimeProvider clock) : IDiscountRule   // .NET 8 TimeProvider
{
    public string Name => "Festive sale";
    public Discount? Apply(Order o) =>
        DateOnly.FromDateTime(clock.GetLocalNow().DateTime).Month == 11
            ? new(Name, o.Subtotal * 0.15m)
            : null;
}

public sealed class BulkDiscountRule : IDiscountRule
{
    public string Name => "Bulk order";
    public Discount? Apply(Order o) => o.ItemCount >= 10 ? new(Name, o.Subtotal * 0.07m) : null;
}
```

### Step 3: a calculator that is closed for modification

The calculator iterates whatever rules it's given. It never mentions a specific rule again.

```csharp
public sealed class DiscountCalculator(IEnumerable<IDiscountRule> rules)
{
    public const decimal MaxDiscountPercent = 0.25m;

    public (IReadOnlyList<Discount> Applied, decimal Total) Calculate(Order order)
    {
        List<Discount> applied = [.. rules.Select(r => r.Apply(order)).OfType<Discount>()];
        var total = Math.Min(applied.Sum(d => d.Amount), order.Subtotal * MaxDiscountPercent);
        return (applied, Math.Round(total, 2));
    }
}
```

### Step 4: run it

```csharp
var calc = new DiscountCalculator(
[
    new TierDiscountRule(),
    new CouponDiscountRule(),
    new BulkDiscountRule()
]);

var order = new Order("ORD-901", CustomerTier.Gold, 12_000m, "WELCOME100",
                      new DateOnly(2026, 11, 14), ItemCount: 12);

var (applied, total) = calc.Calculate(order);
foreach (var d in applied) Console.WriteLine($"{d.Rule,-14} {d.Amount,8:N2}");
Console.WriteLine($"{"Total",-14} {total,8:N2}");
```

```text
Loyalty tier   1,200.00
Coupon           100.00
Bulk order       840.00
Total          2,140.00
```

### Step 5: extend without modifying

Marketing wants "first order: 200 off". That is **one new class** and **one registration**. `DiscountCalculator` and every existing rule stay untouched.

```csharp
public sealed class FirstOrderDiscountRule : IDiscountRule
{
    public string Name => "First order";
    public Discount? Apply(Order o) => o.OrderId.StartsWith("FIRST-") ? new(Name, 200m) : null;
}
```

## 4. Registering Rules with DI

ASP.NET Core's container resolves `IEnumerable<T>` to **every** registration of `T`, in registration order. That is the cleanest OCP extension point in .NET.

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddSingleton<IDiscountRule, TierDiscountRule>();
builder.Services.AddSingleton<IDiscountRule, CouponDiscountRule>();
builder.Services.AddSingleton<IDiscountRule, FestiveDiscountRule>();
builder.Services.AddSingleton<IDiscountRule, BulkDiscountRule>();
builder.Services.AddSingleton<IDiscountRule, FirstOrderDiscountRule>();   // the only new line
builder.Services.AddSingleton<DiscountCalculator>();

var app = builder.Build();

app.MapPost("/checkout/discounts", (Order order, DiscountCalculator calc) =>
{
    var (applied, total) = calc.Calculate(order);
    return Results.Ok(new { applied, total });
});

app.Run();
```

**Auto-registration by scanning** removes even the registration line (closed `Program.cs` too):

```csharp
var ruleTypes = typeof(IDiscountRule).Assembly.GetTypes()
    .Where(t => t is { IsClass: true, IsAbstract: false } && typeof(IDiscountRule).IsAssignableFrom(t));

foreach (var t in ruleTypes)
    builder.Services.AddSingleton(typeof(IDiscountRule), t);
// Or with the Scrutor package:
// builder.Services.Scan(s => s.FromAssemblyOf<IDiscountRule>()
//     .AddClasses(c => c.AssignableTo<IDiscountRule>()).AsImplementedInterfaces().WithSingletonLifetime());
```

**Choosing one rule instead of applying all:** when a request picks exactly one implementation (one payment gateway, one export format), use keyed services (.NET 8+) or a dictionary built from `IEnumerable<T>`:

```csharp
public interface IReportExporter { string Format { get; } byte[] Export(IReadOnlyList<Claim> claims); }

public sealed class ReportExporterResolver(IEnumerable<IReportExporter> exporters)
{
    private readonly Dictionary<string, IReportExporter> _byFormat =
        exporters.ToDictionary(e => e.Format, StringComparer.OrdinalIgnoreCase);

    public IReportExporter For(string format) =>
        _byFormat.TryGetValue(format, out var e) ? e
            : throw new NotSupportedException($"No exporter for '{format}'");
}
// Adding Excel = new ExcelExporter class + one registration. The resolver is closed.
```

## 5. Extension Points in C#

OCP needs a "socket". C# offers several; choose the lightest that works.

| Extension point | How you extend | Good for | Example |
| --- | --- | --- | --- |
| **Interface + DI** | New class implementing it | Most business variation | `IDiscountRule`, `IPaymentGateway` |
| **Abstract/virtual methods** | Subclass and override | Fixed algorithm with variable steps (Template Method) | `BackgroundService.ExecuteAsync`, `DelegatingHandler.SendAsync` |
| **Delegates / lambdas** | Pass a `Func<>`/`Action<>` | Small, one-off behaviour | `list.Sort((a, b) => ...)`, `Where(predicate)` |
| **Events** | Subscribe a handler | Reacting to something without the source knowing | `Claim approved` → email, audit |
| **Generics** | Supply a type argument | Same algorithm for many types | `Repository<T>` |
| **Extension methods** | Add methods from outside | Adding convenience APIs to closed types | `IServiceCollection.AddClaims()` |
| **Configuration** | Change data, not code | Rates, thresholds, feature flags | `appsettings.json` discount percentages |
| **Plugins** | Load assemblies at run time | Third-party or client-specific modules | `AssemblyLoadContext` + `IPlugin` |

**Delegate-based OCP** (no interface needed):

```csharp
public sealed class DiscountCalculatorF(IEnumerable<Func<Order, decimal>> rules)
{
    public decimal Total(Order o) => rules.Sum(r => r(o));
}

var calc = new DiscountCalculatorF(
[
    o => o.Tier == CustomerTier.Gold ? o.Subtotal * 0.10m : 0,
    o => o.ItemCount >= 10 ? o.Subtotal * 0.07m : 0
]);
```

**Virtual method extension (Template Method):**

```csharp
public abstract class ClaimReport
{
    public string Render(IReadOnlyList<Claim> claims) =>              // closed: the skeleton
        Header() + string.Join(Environment.NewLine, claims.Select(Row)) + Footer();

    protected virtual string Header() => "Claims Report" + Environment.NewLine;
    protected abstract string Row(Claim c);                            // open: subclasses supply
    protected virtual string Footer() => "";
}

public sealed class CsvClaimReport : ClaimReport
{
    protected override string Header() => "ClaimId,Patient,Amount" + Environment.NewLine;
    protected override string Row(Claim c) => $"{c.ClaimId},{c.PatientName},{c.Amount}";
}
```

**Configuration as extension:** if the variation is *data* (percentages, thresholds), keep it out of code entirely.

```json
{
  "Discounts": {
    "Tier": { "Gold": 0.10, "Silver": 0.05 },
    "Bulk": { "MinItems": 10, "Percent": 0.07 }
  }
}
```

```csharp
public sealed record BulkOptions { public int MinItems { get; init; } public decimal Percent { get; init; } }

public sealed class ConfigurableBulkRule(IOptions<BulkOptions> opt) : IDiscountRule
{
    public string Name => "Bulk order";
    public Discount? Apply(Order o) =>
        o.ItemCount >= opt.Value.MinItems ? new(Name, o.Subtotal * opt.Value.Percent) : null;
}
```

## 6. OCP in ASP.NET Core

The framework is a showcase of OCP: you add behaviour by plugging in, never by editing framework code.

**Middleware.** The request pipeline is closed; you extend it by adding components.

```csharp
public sealed class CorrelationIdMiddleware(RequestDelegate next)
{
    public async Task InvokeAsync(HttpContext ctx)
    {
        var id = ctx.Request.Headers["X-Correlation-Id"].FirstOrDefault() ?? Guid.NewGuid().ToString();
        ctx.Response.Headers["X-Correlation-Id"] = id;
        await next(ctx);
    }
}

app.UseMiddleware<CorrelationIdMiddleware>();   // extension, no framework change
```

**Filters.** Add cross-cutting behaviour to controllers or endpoints without touching them.

```csharp
public sealed class AuditFilter(IAuditLog audit) : IEndpointFilter
{
    public async ValueTask<object?> InvokeAsync(EndpointFilterInvocationContext ctx, EndpointFilterDelegate next)
    {
        var result = await next(ctx);
        await audit.WriteAsync(ctx.HttpContext.Request.Path, 0, "called");
        return result;
    }
}

app.MapPost("/claims/{id:int}/approve", ApproveClaim).AddEndpointFilter<AuditFilter>();
```

**More OCP extension points in .NET**

| Extension point | Interface / base | What you add |
| --- | --- | --- |
| Hosted services | `IHostedService`, `BackgroundService` | Background jobs |
| Health checks | `IHealthCheck` | New checks: `AddHealthChecks().AddCheck<SqlCheck>("sql")` |
| Authorization | `IAuthorizationHandler` | New policy requirements |
| Model binding / formatting | `IModelBinder`, `InputFormatter`, `OutputFormatter` | New content types |
| Validation | `IValidator<T>` (FluentValidation), `IValidatableObject` | New rules |
| `HttpClient` pipeline | `DelegatingHandler` | Retry, logging, auth headers |
| EF Core | `IInterceptor`, `ValueConverter`, `IEntityTypeConfiguration<T>` | Audit columns, conversions, mappings |
| Logging | `ILoggerProvider` | New sinks |
| Options | `IConfigureOptions<T>`, `IValidateOptions<T>` | Defaults and validation |

## 7. When a Switch Expression Is Fine

OCP is not "never write a `switch`". A `switch` is the right tool when the set of cases is **closed and stable**, or when the variation is trivial.

```csharp
// Fine: the set of statuses is fixed by the domain and lives in one place
public static string Label(ClaimStatus s) => s switch
{
    ClaimStatus.Pending  => "Awaiting review",
    ClaimStatus.Approved => "Approved",
    ClaimStatus.Rejected => "Rejected",
    ClaimStatus.Settled  => "Paid",
    _ => throw new ArgumentOutOfRangeException(nameof(s))
};

// Fine: mapping input to a strategy in ONE place (a factory)
public static IDiscountRule ForCode(string code) => code switch
{
    "TIER"   => new TierDiscountRule(),
    "BULK"   => new BulkDiscountRule(),
    _        => throw new NotSupportedException(code)
};
```

**A switch is fine when**

- The cases are a fixed domain concept (days of week, claim statuses, HTTP methods) unlikely to grow.
- The switch exists in **one** place (a factory or mapper), not copied across the codebase.
- Each branch is a one-liner with no dependencies.
- It's a pure mapping from data to data.
- You are pattern matching over a closed hierarchy (sealed records) where the compiler warns about missing cases. This is the functional view: adding *operations* is easy, adding *types* is harder; OOP polymorphism is the opposite. Pick based on which axis changes more.

**Refactor to polymorphism when**

- New cases arrive regularly (every sprint, every client).
- Branches are large, have their own dependencies (HTTP clients, repositories) or need their own tests.
- The same `switch` on the same type appears in several places.
- Different teams own different cases.
- Cases must be added from outside the assembly.

| Signal | Keep the switch | Use polymorphism |
| --- | --- | --- |
| Number of cases over time | Stable | Growing |
| Size of each branch | One line | Many lines, own dependencies |
| Places the switch appears | One | Several |
| Who adds cases | Same team, rarely | Many teams, often, plugins |

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- OCP: open for extension, closed for modification. Add behaviour with new code, not by editing tested code.
- Achieved through abstraction: stable code depends on an interface; variations are new implementations.
- A growing `switch` on a type/mode is the classic violation.
- Strategy is the most direct OCP pattern; Decorator, Observer, Template Method and Chain of Responsibility also deliver it.
- In .NET, register multiple implementations and inject `IEnumerable<T>`; use keyed services or a dictionary to pick one.
- Extension points: interfaces, virtual methods, delegates, events, generics, configuration, plugins.
- ASP.NET Core middleware, filters, handlers and health checks are OCP in action.
- OCP is selective: protect against likely changes only; a stable `switch` in one place is fine.

**Cheat sheet**

```csharp
public interface IDiscountRule { Discount? Apply(Order o); }

public sealed class TierDiscountRule : IDiscountRule
{
    public Discount? Apply(Order o) => o.Tier == CustomerTier.Gold ? new("Tier", o.Subtotal * 0.10m) : null;
}

public sealed class DiscountCalculator(IEnumerable<IDiscountRule> rules)     // closed
{
    public decimal Total(Order o) => rules.Select(r => r.Apply(o)).OfType<Discount>().Sum(d => d.Amount);
}

// Extend = new class + one line
builder.Services.AddSingleton<IDiscountRule, TierDiscountRule>();
builder.Services.AddSingleton<IDiscountRule, BulkDiscountRule>();
builder.Services.AddSingleton<DiscountCalculator>();

// Pick one implementation by key (.NET 8+)
builder.Services.AddKeyedSingleton<IReportExporter, CsvExporter>("csv");
```

**Checklist**

- [ ] State OCP and explain "open" and "closed" separately
- [ ] Identify the violation in a growing discount or premium `switch`
- [ ] Refactor it to an `IDiscountRule` per rule and a closed calculator
- [ ] Register multiple implementations and inject `IEnumerable<T>`
- [ ] Pick one implementation with keyed services or a dictionary resolver
- [ ] List five extension points in C# with an example each
- [ ] Name three OCP extension points in ASP.NET Core
- [ ] Explain when a `switch` expression is acceptable
- [ ] Name the patterns that implement OCP

**Interview questions (short answers)**

1. **What is the Open/Closed Principle?** Modules should be open for extension and closed for modification: add features by adding code, not changing existing code.
2. **Who defined it?** Bertrand Meyer in 1988 (via inheritance); Robert C. Martin reframed it around abstractions and polymorphism.
3. **How do you achieve OCP in C#?** Depend on an interface or abstract class and add new implementations; inject them with DI.
4. **Which pattern is most associated with OCP?** Strategy; also Decorator, Template Method, Observer and Chain of Responsibility.
5. **How do you inject all implementations of an interface in ASP.NET Core?** Register each with `AddSingleton<IRule, X>()` etc. and take `IEnumerable<IRule>` in the constructor.
6. **How do you choose one implementation at run time?** Keyed services (`[FromKeyedServices("stripe")]`), a factory, or a dictionary built from `IEnumerable<T>` keyed by a property.
7. **Is every `switch` an OCP violation?** No. A switch over a stable, closed set in one place is fine; it's a problem when cases keep growing or the switch is duplicated.
8. **Give an example of OCP in ASP.NET Core.** Middleware: you add `app.UseMiddleware<T>()` without changing the pipeline code; also filters, health checks and `DelegatingHandler`s.
9. **Can configuration satisfy OCP?** Yes, when the variation is data (rates, thresholds); change `appsettings.json`, not code.
10. **Can you make code closed against every change?** No; choose the likely axes of change. Predicting all of them leads to over-engineering.
11. **How does OCP relate to LSP?** OCP relies on substitutable implementations; if a new implementation breaks LSP, the "closed" code has to be modified to handle it.
12. **How does OCP help testing?** Each rule is a small class tested alone, and the closed calculator is tested once with fake rules.
13. **What is shotgun surgery and how does OCP help?** One change requiring edits in many places, often the same `switch` duplicated; polymorphism moves each case into one class.
14. **Template Method vs Strategy for OCP?** Template Method extends via subclassing specific steps; Strategy extends by composing a whole new algorithm object. Strategy is looser.
