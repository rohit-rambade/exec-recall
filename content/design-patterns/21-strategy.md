# Strategy

Define a family of interchangeable algorithms behind one interface and pick one at run time: replacing switch statements, selecting strategies with dictionaries, DI and keyed services, delegate-based strategies, and how Strategy differs from State and Template Method.

## 1. Intent

**Strategy** defines a family of algorithms, encapsulates each one, and makes them interchangeable. The client (the **context**) holds a reference to a strategy interface and delegates the varying part of its work to it. New algorithms are added as new classes, not new `case` branches.

**Analogy:** getting to the airport. The goal is the same, but you choose a strategy: taxi, metro or your own car, depending on time, cost and luggage. The trip planner does not change; only the chosen transport does.

## 2. The Problem

The premium calculator for policies grows a new branch every time the business launches a product.

```csharp
public enum PolicyType { Individual, Family, Senior, Corporate }

public class PremiumCalculator
{
    public decimal Calculate(PolicyType type, int age, decimal sumInsured, int members)
    {
        switch (type)
        {
            case PolicyType.Individual:
                return sumInsured * 0.025m + (age > 35 ? 1_500m : 0m);

            case PolicyType.Family:
                var basePremium = sumInsured * 0.03m;
                return basePremium + (members - 1) * 2_000m;

            case PolicyType.Senior:
                if (age < 60) throw new InvalidOperationException("Senior plan needs age 60+");
                return sumInsured * 0.06m + 5_000m;

            case PolicyType.Corporate:
                var gross = sumInsured * 0.02m * members;
                return members > 100 ? gross * 0.85m : gross;    // volume discount

            default:
                throw new NotSupportedException(type.ToString());
        }
    }
}
```

**The pain**

- Every new product edits this class: it violates the Open/Closed Principle and risks breaking existing products.
- The method grows into hundreds of lines; each branch has its own validation and dependencies.
- You cannot unit test the Senior rule without the whole calculator.
- The same `switch` often appears in several places (quote, renewal, display).

## 3. Structure

```mermaid
classDiagram
    class Context {
        -strategy : IStrategy
        +Execute()
    }
    class IStrategy {
        <<interface>>
        +Algorithm(data)
    }
    class ConcreteStrategyA {
        +Algorithm(data)
    }
    class ConcreteStrategyB {
        +Algorithm(data)
    }
    Context o--> IStrategy
    IStrategy <|.. ConcreteStrategyA
    IStrategy <|.. ConcreteStrategyB
    Client --> Context
    Client ..> ConcreteStrategyA : chooses
```

| Participant | Role | In our example |
| --- | --- | --- |
| Strategy | Common interface for all algorithms | `IPremiumStrategy` |
| Concrete strategy | One algorithm | `IndividualPremium`, `FamilyPremium`, `SeniorPremium`, `CorporatePremium` |
| Context | Uses a strategy, does not know which | `PremiumCalculator` / `QuoteService` |
| Client / selector | Chooses which strategy to use | Dictionary, DI resolver, keyed service |

## 4. Implementation

```csharp
namespace Policies.Strategy;

public enum PolicyType { Individual, Family, Senior, Corporate }

public sealed record QuoteRequest(PolicyType Type, int Age, decimal SumInsured, int Members = 1);

public interface IPremiumStrategy
{
    PolicyType Type { get; }
    decimal Calculate(QuoteRequest r);
}

public sealed class IndividualPremium : IPremiumStrategy
{
    public PolicyType Type => PolicyType.Individual;
    public decimal Calculate(QuoteRequest r) => r.SumInsured * 0.025m + (r.Age > 35 ? 1_500m : 0m);
}

public sealed class FamilyPremium : IPremiumStrategy
{
    public PolicyType Type => PolicyType.Family;
    public decimal Calculate(QuoteRequest r) => r.SumInsured * 0.03m + (r.Members - 1) * 2_000m;
}

public sealed class SeniorPremium : IPremiumStrategy
{
    public PolicyType Type => PolicyType.Senior;
    public decimal Calculate(QuoteRequest r) =>
        r.Age < 60 ? throw new InvalidOperationException("Senior plan needs age 60+")
                   : r.SumInsured * 0.06m + 5_000m;
}

public sealed class CorporatePremium : IPremiumStrategy
{
    public PolicyType Type => PolicyType.Corporate;
    public decimal Calculate(QuoteRequest r)
    {
        var gross = r.SumInsured * 0.02m * r.Members;
        return r.Members > 100 ? gross * 0.85m : gross;
    }
}

// Context: picks and delegates, never changes when products are added
public sealed class PremiumCalculator(IEnumerable<IPremiumStrategy> strategies)
{
    private readonly Dictionary<PolicyType, IPremiumStrategy> _byType = strategies.ToDictionary(s => s.Type);

    public decimal Quote(QuoteRequest r) =>
        _byType.TryGetValue(r.Type, out var s)
            ? Math.Round(s.Calculate(r), 2)
            : throw new NotSupportedException($"No premium strategy for {r.Type}");
}
```

```csharp
using Policies.Strategy;

var calc = new PremiumCalculator([new IndividualPremium(), new FamilyPremium(), new SeniorPremium(), new CorporatePremium()]);

QuoteRequest[] requests =
[
    new(PolicyType.Individual, 40, 500_000m),
    new(PolicyType.Family,     38, 1_000_000m, Members: 4),
    new(PolicyType.Senior,     67, 300_000m),
    new(PolicyType.Corporate,  30, 300_000m, Members: 150),
];

foreach (var r in requests)
    Console.WriteLine($"{r.Type,-10} -> INR {calc.Quote(r):N2}");
```

```text
Individual -> INR 14,000.00
Family     -> INR 36,000.00
Senior     -> INR 23,000.00
Corporate  -> INR 765,000.00
```

Adding a "Student" plan means one new class; `PremiumCalculator` is untouched.

## 5. Real-World Example

**Claim approval rules per policy type, selected through DI with `CanHandle`.** Some strategies apply by policy type, others by more complex conditions (a cashless claim at a network hospital). Each strategy says whether it can handle the claim.

```csharp
namespace Claims.Approval;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public sealed record Claim(int ClaimId, string PolicyNo, string PolicyType, string HospitalName,
                           bool IsCashless, bool IsNetworkHospital, decimal Amount);

public sealed record ApprovalDecision(ClaimStatus Status, decimal ApprovedAmount, string Reason);

public interface IClaimApprovalStrategy
{
    bool CanHandle(Claim claim);
    ApprovalDecision Decide(Claim claim);
}

public sealed class CashlessNetworkStrategy : IClaimApprovalStrategy
{
    public bool CanHandle(Claim c) => c.IsCashless && c.IsNetworkHospital;
    public ApprovalDecision Decide(Claim c) =>
        new(ClaimStatus.Approved, c.Amount * 0.90m, "Cashless at network hospital: 10% co-pay");
}

public sealed class SeniorCitizenStrategy : IClaimApprovalStrategy
{
    public bool CanHandle(Claim c) => c.PolicyType == "Senior";
    public ApprovalDecision Decide(Claim c) =>
        new(ClaimStatus.Approved, Math.Min(c.Amount * 0.80m, 200_000m), "Senior: 20% co-pay, cap 2,00,000");
}

public sealed class DefaultReimbursementStrategy : IClaimApprovalStrategy
{
    public bool CanHandle(Claim c) => true;                                  // fallback, register LAST
    public ApprovalDecision Decide(Claim c) =>
        new(ClaimStatus.Approved, Math.Min(c.Amount, 100_000m), "Standard reimbursement, cap 1,00,000");
}

public sealed class ClaimApprovalService(IEnumerable<IClaimApprovalStrategy> strategies)
{
    public ApprovalDecision Evaluate(Claim claim) =>
        strategies.First(s => s.CanHandle(claim)).Decide(claim);            // registration order matters
}
```

```csharp
var builder = WebApplication.CreateBuilder(args);

// Order matters for CanHandle-based selection: specific first, fallback last
builder.Services.AddSingleton<IClaimApprovalStrategy, CashlessNetworkStrategy>();
builder.Services.AddSingleton<IClaimApprovalStrategy, SeniorCitizenStrategy>();
builder.Services.AddSingleton<IClaimApprovalStrategy, DefaultReimbursementStrategy>();
builder.Services.AddSingleton<ClaimApprovalService>();

var app = builder.Build();

app.MapPost("/claims/evaluate", (Claim claim, ClaimApprovalService svc) => svc.Evaluate(claim));
app.Run();
```

```text
POST { ClaimId: 1001, PolicyType: "Individual", HospitalName: "City Care", IsCashless: true, IsNetworkHospital: true, Amount: 45000 }
-> { status: "Approved", approvedAmount: 40500, reason: "Cashless at network hospital: 10% co-pay" }
```

**Keyed services (.NET 8+).** When the key is known (a payment provider name, a shipping method), keyed DI is the cleanest selector.

```csharp
public interface IShippingCostStrategy { decimal Cost(decimal weightKg, string pincode); }

public sealed class StandardShipping : IShippingCostStrategy { public decimal Cost(decimal kg, string pin) => 40m + kg * 10m; }
public sealed class ExpressShipping  : IShippingCostStrategy { public decimal Cost(decimal kg, string pin) => 120m + kg * 25m; }
public sealed class PickupShipping   : IShippingCostStrategy { public decimal Cost(decimal kg, string pin) => 0m; }

builder.Services.AddKeyedSingleton<IShippingCostStrategy, StandardShipping>("standard");
builder.Services.AddKeyedSingleton<IShippingCostStrategy, ExpressShipping>("express");
builder.Services.AddKeyedSingleton<IShippingCostStrategy, PickupShipping>("pickup");

// Resolve by key at run time
app.MapGet("/shipping/{method}", (string method, decimal kg, string pincode, IServiceProvider sp) =>
{
    var strategy = sp.GetKeyedService<IShippingCostStrategy>(method);
    return strategy is null ? Results.BadRequest($"Unknown method {method}") : Results.Ok(strategy.Cost(kg, pincode));
});

// Or inject a fixed one: ([FromKeyedServices("express")] IShippingCostStrategy express)
```

## 6. Variations

**Functional strategy with `Func<>` delegates.** If a strategy is a single method with no dependencies, a delegate is enough.

```csharp
Dictionary<string, Func<decimal, decimal>> discounts = new()
{
    ["NONE"]     = total => 0m,
    ["FESTIVE"]  = total => total * 0.10m,
    ["FLAT500"]  = total => total >= 2_000m ? 500m : 0m,
    ["LOYALTY"]  = total => Math.Min(total * 0.05m, 1_000m),
};

decimal Checkout(decimal total, string code) =>
    total - (discounts.TryGetValue(code, out var d) ? d(total) : 0m);

Console.WriteLine(Checkout(3_000m, "FLAT500"));   // 2500
Console.WriteLine(Checkout(3_000m, "FESTIVE"));   // 2700
```

Use classes when a strategy needs dependencies (repositories, options), multiple methods, or its own tests; use delegates for small pure rules.

**Switch expression as a lightweight selector.** For a closed, small set, a switch expression that *returns a strategy* keeps selection in one place while the algorithms stay separate:

```csharp
IPremiumStrategy Select(PolicyType t) => t switch
{
    PolicyType.Individual => new IndividualPremium(),
    PolicyType.Family     => new FamilyPremium(),
    PolicyType.Senior     => new SeniorPremium(),
    PolicyType.Corporate  => new CorporatePremium(),
    _ => throw new NotSupportedException()
};
```

**Strategy selection options compared**

| Selector | Best for | Notes |
| --- | --- | --- |
| `Dictionary<TKey, IStrategy>` built from `IEnumerable<IStrategy>` | Key known (enum, code) | Fast, fails clearly for unknown keys; detect duplicate keys at startup |
| `IEnumerable<IStrategy>` + `CanHandle` | Rules based on several fields | Order of registration matters; first match wins |
| Keyed services (.NET 8+) | Key is a string/enum, DI-managed lifetimes | `[FromKeyedServices]`, `GetKeyedService<T>(key)` |
| Factory class | Strategy needs runtime data to construct | `IPremiumStrategyFactory.Create(policy)` |
| Configuration | Choose per tenant/environment | Bind the key from `IOptions<T>` |

**Generic strategy.** `IValidationStrategy<T>` or `IExporter<TReport>` lets the compiler pick the right implementation by type, resolved via `IServiceProvider.GetRequiredService<IExporter<ClaimReport>>()`.

**Changing strategy at run time.** Expose a setter or pass the strategy as a method argument (`calc.Quote(request, strategy)`). Passing it as a parameter avoids shared mutable state in singletons.

## 7. Where .NET Uses It

| .NET API | Strategy |
| --- | --- |
| `IComparer<T>`, `Comparison<T>` in `List<T>.Sort`, `Array.Sort`, `SortedSet<T>` | Comparison algorithm |
| `IEqualityComparer<T>` in `Dictionary`, `HashSet`, LINQ `Distinct` | Equality and hashing algorithm, e.g. `StringComparer.OrdinalIgnoreCase` |
| LINQ `OrderBy(keySelector)`, `Where(predicate)`, `Select(selector)` | Delegates as strategies |
| ASP.NET Core authentication handlers (`AddJwtBearer`, `AddCookie`) | `IAuthenticationHandler` per scheme, selected by scheme name |
| `IPasswordHasher<TUser>` in Identity | Swappable hashing algorithm |
| Polly / `Microsoft.Extensions.Resilience` retry backoff types | Constant, linear, exponential backoff strategies |
| `JsonNamingPolicy` (`CamelCase`, `SnakeCaseLower`) | Naming strategy |
| EF Core `IExecutionStrategy` (`EnableRetryOnFailure`) | Retry strategy for database commands |
| Load balancing policies in YARP | Round robin, least requests, random |
| `IOutputCachePolicy`, `IRateLimiterPolicy` | Pluggable policies |

```csharp
var claims = new List<Claim>(/* ... */);
claims.Sort(Comparer<Claim>.Create((a, b) => b.Amount.CompareTo(a.Amount)));   // strategy as a lambda

var hospitals = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "City Care", "city care" };
Console.WriteLine(hospitals.Count);   // 1: the equality strategy decides
```

## 8. When to Use and When Not To

**Use when**

- You have several variants of an algorithm and a `switch`/`if` chain choosing between them.
- Variants change at different rates or are owned by different teams.
- You want to unit test each algorithm alone.
- The algorithm must be chosen at run time from data, configuration or the user.

**Avoid when**

- There are two branches that will never grow: an `if` is clearer.
- The variants differ only by a value (a rate or a threshold): use configuration, not classes.
- The algorithm depends on the object's own changing state (use State instead).

**Pitfalls**

- **Strategy explosion.** Dozens of near-identical classes; consider parameters, delegates or a rules table.
- **Selection logic leaks back.** If every caller writes its own `switch` to choose a strategy, you moved the problem. Centralise selection.
- **Order-dependent `CanHandle`.** A catch-all registered first wins every time. Test the order, or give strategies a `Priority`.
- **Duplicate keys.** `ToDictionary` throws at first use if two strategies share a key; build it at startup so the app fails fast.
- **Leaking data needs.** If each strategy needs different inputs, the interface balloons. Pass a context object (`QuoteRequest`).

## 9. Related Patterns

| Aspect | Strategy | State | Template Method |
| --- | --- | --- | --- |
| What varies | The algorithm | Behaviour as the object's state changes | Steps of a fixed algorithm |
| Mechanism | Composition: context holds an interface | Composition: context holds current state object | Inheritance: subclasses override steps |
| Who chooses | Client or selector, from outside | States switch themselves (transitions) | Chosen at compile time by the subclass |
| Strategies know each other? | No | Yes, states often create the next state | N/A |
| Runtime swap | Yes | Yes, automatically | No |
| Example | Premium per policy type | Claim Pending -> Approved -> Settled | `ReportExporter.Export()` with abstract `WriteBody()` |

- **Factory** often creates or selects the strategy.
- **Decorator** wraps an object to add behaviour; Strategy replaces the inside algorithm.
- **Command** encapsulates a request (what to do); Strategy encapsulates how to do one thing.
- **Chain of Responsibility** with `CanHandle` looks similar, but a chain can let several handlers act or pass along; strategy selection picks exactly one.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Strategy replaces conditional logic with polymorphism: one interface, many algorithms.
- The context depends on the interface, never on concrete strategies (Open/Closed, Dependency Inversion).
- Selection options: dictionary by key, `CanHandle` over `IEnumerable<T>`, keyed services (.NET 8+), factory, configuration.
- Small pure strategies can be `Func<>` delegates or lambdas.
- Keep strategies stateless where possible so they can be singletons.
- .NET is full of strategies: `IComparer<T>`, `IEqualityComparer<T>`, LINQ delegates, authentication handlers, `JsonNamingPolicy`.

**Cheat sheet**

```csharp
public interface IDiscountStrategy { string Code { get; } decimal Apply(decimal total); }

public sealed class Festive : IDiscountStrategy { public string Code => "FESTIVE"; public decimal Apply(decimal t) => t * 0.9m; }
public sealed class NoDiscount : IDiscountStrategy { public string Code => "NONE"; public decimal Apply(decimal t) => t; }

public sealed class Checkout(IEnumerable<IDiscountStrategy> all)
{
    private readonly Dictionary<string, IDiscountStrategy> _map = all.ToDictionary(s => s.Code);
    public decimal Total(decimal t, string code) => (_map.GetValueOrDefault(code) ?? _map["NONE"]).Apply(t);
}

services.AddSingleton<IDiscountStrategy, Festive>();
services.AddSingleton<IDiscountStrategy, NoDiscount>();
services.AddSingleton<Checkout>();

// Keyed (.NET 8+)
services.AddKeyedSingleton<IDiscountStrategy, Festive>("FESTIVE");
// ([FromKeyedServices("FESTIVE")] IDiscountStrategy s)

// Functional
Func<decimal, decimal> festive = t => t * 0.9m;
```

**Checklist**

- [ ] Refactor a `switch` on type into strategy classes
- [ ] Build a context that selects strategies from a dictionary
- [ ] Register multiple implementations and inject `IEnumerable<IStrategy>`
- [ ] Implement `CanHandle` selection with a fallback registered last
- [ ] Use keyed services with `[FromKeyedServices]` and `GetKeyedService`
- [ ] Rewrite a small strategy as a `Func<>` delegate
- [ ] Recite Strategy vs State vs Template Method
- [ ] Name four .NET APIs that take strategies

**Interview questions (short answers)**

1. **What is the Strategy pattern?** A behavioural pattern that encapsulates interchangeable algorithms behind one interface so the client can pick one at run time.
2. **What problem does it solve?** Growing `switch`/`if` chains that choose an algorithm and violate Open/Closed.
3. **Which SOLID principles does it support?** Open/Closed, Single Responsibility and Dependency Inversion.
4. **How do you select a strategy in ASP.NET Core?** Inject `IEnumerable<IStrategy>` and map by key or `CanHandle`, or use keyed services in .NET 8+.
5. **What are keyed services?** .NET 8 DI feature: register with `AddKeyedSingleton<TService, TImpl>(key)` and resolve with `[FromKeyedServices(key)]` or `GetKeyedService<T>(key)`.
6. **When is a delegate better than a strategy class?** When the algorithm is one small pure function without dependencies.
7. **Strategy vs State?** Strategy is chosen from outside and strategies are independent; states change themselves as the object moves through a lifecycle.
8. **Strategy vs Template Method?** Strategy uses composition and can swap at run time; Template Method uses inheritance and fixes the skeleton.
9. **Give .NET examples.** `IComparer<T>`, `IEqualityComparer<T>`, LINQ selectors and predicates, authentication handlers, `JsonNamingPolicy`, EF Core execution strategies.
10. **Should strategies hold state?** Prefer stateless strategies so they are thread-safe singletons; pass data via a context object.
11. **Risk of `CanHandle` selection?** Order dependence: a catch-all registered first hides specific strategies.
12. **How do you avoid the "strategy needs different inputs" problem?** Pass a single request/context record containing everything strategies might need.
13. **Is a `switch` expression ever acceptable?** Yes, for a small closed set, especially when it only selects the strategy and the logic lives elsewhere.
14. **How do you unit test strategies?** Test each concrete strategy directly with inputs and expected outputs; test the context with fakes.
