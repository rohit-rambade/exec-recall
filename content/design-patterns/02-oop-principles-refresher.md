# OOP Principles Refresher

The object-oriented ideas every design pattern is built on: the four pillars, interfaces vs abstract classes, composition over inheritance, coupling and cohesion, programming to an interface, and dependency injection as the glue. For deeper detail see the C# section pages "OOP, Classes & Objects", "Inheritance" and "Abstraction & Interfaces".

## 1. Why Patterns Need OOP

Almost every GoF pattern is a particular arrangement of four things: an **interface**, a few **classes that implement it**, an object that **holds a reference** to the interface, and **polymorphism** choosing the right code at run time. If those four ideas are solid, every pattern page reads as a variation on a theme.

| OOP idea | Patterns that depend on it most |
| --- | --- |
| Encapsulation | Memento, State, Facade, Builder |
| Abstraction (interfaces) | Strategy, Adapter, Repository, Abstract Factory |
| Inheritance | Template Method, Factory Method |
| Polymorphism | All of them |
| Composition | Decorator, Composite, Bridge, Strategy, Proxy |

## 2. Encapsulation

**Encapsulation** keeps an object's data and the rules that guard it together, and hides the data so it can only change through those rules. The object protects its own invariants.

```csharp
namespace Claims;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

// Bad: public setters. Anyone can set Status = Settled with no approval.
public class LooseClaim
{
    public int ClaimId { get; set; }
    public decimal Amount { get; set; }
    public decimal ApprovedAmount { get; set; }
    public ClaimStatus Status { get; set; }
}

// Good: state changes only through methods that enforce the rules
public sealed class Claim(int claimId, string policyNo, string patientName, decimal amount)
{
    public int ClaimId { get; } = claimId;
    public string PolicyNo { get; } = policyNo;
    public string PatientName { get; } = patientName;
    public decimal Amount { get; } = amount > 0 ? amount
        : throw new ArgumentOutOfRangeException(nameof(amount));
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    public void Approve(decimal approved)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException("Only pending claims can be approved.");
        if (approved <= 0 || approved > Amount) throw new ArgumentOutOfRangeException(nameof(approved));
        ApprovedAmount = approved;
        Status = ClaimStatus.Approved;
    }

    public void Settle()
    {
        if (Status != ClaimStatus.Approved) throw new InvalidOperationException("Approve before settling.");
        Status = ClaimStatus.Settled;
    }
}

var claim = new Claim(1001, "POL-778", "Ravi Kumar", 45_000);
claim.Approve(40_000);
claim.Settle();
Console.WriteLine($"{claim.ClaimId} {claim.Status} {claim.ApprovedAmount:N0}");   // 1001 Settled 40,000
// claim.Status = ClaimStatus.Settled;   // compile error: setter is private
```

**Why it matters for patterns:** State, Memento and Builder all exist partly to keep encapsulation intact while behaviour or construction gets complicated.

## 3. Abstraction

**Abstraction** exposes *what* something does and hides *how*. Callers depend on a small, stable contract.

```csharp
public interface IPaymentGateway
{
    string Name { get; }
    Task<PaymentResult> ChargeAsync(string orderId, decimal amountInr);
    Task<bool> RefundAsync(string paymentId, decimal amountInr);
}

public sealed record PaymentResult(bool Success, string PaymentId, string? Error = null);
```

The checkout code knows nothing about HTTP calls, API keys or provider-specific JSON. That is the whole point: those details can change (new provider, new API version) without touching checkout.

## 4. Inheritance

**Inheritance** lets a class reuse and specialise another class's code ("is-a"). It's the tightest relationship between two classes: the child depends on the parent's internals, and a change in the parent ripples into every child.

```csharp
public abstract class PaymentGatewayBase : IPaymentGateway
{
    public abstract string Name { get; }

    // Shared flow written once (this is the Template Method pattern)
    public async Task<PaymentResult> ChargeAsync(string orderId, decimal amountInr)
    {
        if (amountInr <= 0) return new(false, "", "Amount must be positive");
        Console.WriteLine($"[{Name}] charging {amountInr:N0} INR for {orderId}");
        return await ChargeCoreAsync(orderId, amountInr);
    }

    protected abstract Task<PaymentResult> ChargeCoreAsync(string orderId, decimal amountInr);
    public virtual Task<bool> RefundAsync(string paymentId, decimal amountInr) => Task.FromResult(true);
}

public sealed class RazorPayGateway : PaymentGatewayBase
{
    public override string Name => "RazorPay";
    protected override Task<PaymentResult> ChargeCoreAsync(string orderId, decimal amt) =>
        Task.FromResult(new PaymentResult(true, $"rzp_{orderId}"));
}

public sealed class StripeGateway : PaymentGatewayBase
{
    public override string Name => "Stripe";
    protected override Task<PaymentResult> ChargeCoreAsync(string orderId, decimal amt) =>
        Task.FromResult(new PaymentResult(true, $"pi_{orderId}"));
}
```

**Use inheritance when:** there's a genuine is-a relationship, the base class was designed for extension, and children share real code. **Avoid it when:** you just want to reuse a few methods, or behaviours vary along more than one axis (see section 7).

## 5. Polymorphism

**Polymorphism** means "many forms": one call, written against a base type or interface, runs different code depending on the actual object. It replaces type checks and `switch` statements.

```csharp
IPaymentGateway[] gateways = [new RazorPayGateway(), new StripeGateway()];   // C# 12 collection expression

foreach (var g in gateways)
{
    var result = await g.ChargeAsync("ORD-55", 1_499);   // the right ChargeCoreAsync runs
    Console.WriteLine($"{g.Name}: {result.PaymentId}");
}
// [RazorPay] charging 1,499 INR for ORD-55
// RazorPay: rzp_ORD-55
// [Stripe] charging 1,499 INR for ORD-55
// Stripe: pi_ORD-55
```

**Without polymorphism** you write this, and edit it every time a provider is added:

```csharp
string Charge(string provider, decimal amount) => provider switch
{
    "RazorPay" => CallRazorPay(amount),
    "Stripe"   => CallStripe(amount),
    _          => throw new NotSupportedException(provider)
};
```

| Kind | Mechanism | Decided |
| --- | --- | --- |
| Compile-time (static) | Overloading, generics | By the compiler |
| Run-time (dynamic) | `virtual`/`override`, interface calls | By the object's real type |

Patterns rely on **run-time** polymorphism: Strategy, State, Command, Decorator and the rest all call through an interface without knowing the concrete class.

## 6. Interfaces vs Abstract Classes for Patterns

Both define a contract; they differ in what else they carry.

| | Interface | Abstract class |
| --- | --- | --- |
| Multiple per class | Yes | No (one base class) |
| State (fields) | No instance fields | Yes |
| Constructors | No | Yes |
| Shared code | Default methods (C# 8+), rarely used | Yes, the main reason to use one |
| Relationship | can-do | is-a |
| Coupling | Loose | Tighter (child depends on base internals) |
| Mocking in tests | Trivial | Possible, but virtual members only |

**How patterns use them**

- **Interface first:** Strategy, Adapter, Decorator, Proxy, Observer, Command, Repository. The participants are unrelated classes that share a capability.
- **Abstract class:** Template Method (the base holds the algorithm skeleton), Factory Method in its classic form, and as an optional helper base under an interface.
- **Both together** is common: `IPaymentGateway` for callers, `PaymentGatewayBase` to share plumbing among implementations. Callers still depend only on the interface.

**Rule of thumb:** define the contract as an interface. Add an abstract base class only when two or more implementations really share code.

## 7. Composition over Inheritance

**Composition** means building behaviour by *holding* other objects ("has-a") instead of *being* a subclass ("is-a"). The GoF advice is to favour it because it's looser, can change at run time and avoids class explosions.

### The problem: a Notifier hierarchy explosion

We send notifications by email and SMS. Then product asks for "with retry", then "with logging", then WhatsApp, then "encrypted". With inheritance, every combination becomes a class.

```csharp
public class Notifier { public virtual void Send(string to, string msg) { } }

public class EmailNotifier : Notifier { /* ... */ }
public class SmsNotifier : Notifier { /* ... */ }
public class WhatsAppNotifier : Notifier { /* ... */ }

public class RetryingEmailNotifier : EmailNotifier { /* retry loop copied */ }
public class RetryingSmsNotifier : SmsNotifier { /* same retry loop copied */ }
public class LoggingEmailNotifier : EmailNotifier { /* logging copied */ }
public class LoggingRetryingEmailNotifier : RetryingEmailNotifier { /* ... */ }
public class LoggingRetryingSmsNotifier : RetryingSmsNotifier { /* ... */ }
public class LoggingRetryingWhatsAppNotifier : /* ... */ Notifier { }
// 3 channels x 2^3 feature combinations (retry, logging, encryption) = 24 classes
```

```mermaid
classDiagram
    Notifier <|-- EmailNotifier
    Notifier <|-- SmsNotifier
    Notifier <|-- WhatsAppNotifier
    EmailNotifier <|-- RetryingEmailNotifier
    EmailNotifier <|-- LoggingEmailNotifier
    RetryingEmailNotifier <|-- LoggingRetryingEmailNotifier
    SmsNotifier <|-- RetryingSmsNotifier
    RetryingSmsNotifier <|-- LoggingRetryingSmsNotifier
```

**Pain:** duplicated retry/logging code, a new class for every combination, and the combination is fixed at compile time.

### The fix: compose small pieces

Separate the two axes. **Channel** is one interface with one class per channel. **Features** (retry, logging) are wrappers that hold any `INotifier`.

```csharp
namespace Notifications;

public interface INotifier
{
    Task SendAsync(string to, string message);
}

// Axis 1: channels
public sealed class EmailNotifier : INotifier
{
    public Task SendAsync(string to, string message)
    {
        Console.WriteLine($"EMAIL to {to}: {message}");
        return Task.CompletedTask;
    }
}

public sealed class SmsNotifier : INotifier
{
    public Task SendAsync(string to, string message)
    {
        Console.WriteLine($"SMS to {to}: {message}");
        return Task.CompletedTask;
    }
}

// Axis 2: features, each wraps ANY notifier (this is the Decorator pattern)
public sealed class RetryingNotifier(INotifier inner, int attempts = 3) : INotifier
{
    public async Task SendAsync(string to, string message)
    {
        for (var i = 1; ; i++)
        {
            try { await inner.SendAsync(to, message); return; }
            catch (Exception) when (i < attempts)
            {
                Console.WriteLine($"retry {i}");
                await Task.Delay(100 * i);
            }
        }
    }
}

public sealed class LoggingNotifier(INotifier inner) : INotifier
{
    public async Task SendAsync(string to, string message)
    {
        Console.WriteLine($"[log] sending to {to}");
        await inner.SendAsync(to, message);
        Console.WriteLine("[log] sent");
    }
}

// Many channels at once (this is the Composite pattern)
public sealed class MultiChannelNotifier(IEnumerable<INotifier> channels) : INotifier
{
    public Task SendAsync(string to, string message) =>
        Task.WhenAll(channels.Select(c => c.SendAsync(to, message)));
}
```

```csharp
INotifier notifier = new LoggingNotifier(new RetryingNotifier(new EmailNotifier()));
await notifier.SendAsync("ravi@example.com", "Claim 1001 approved: 40,000");
// [log] sending to ravi@example.com
// EMAIL to ravi@example.com: Claim 1001 approved: 40,000
// [log] sent
```

**Result:** 2 channels + 2 features = 4 classes instead of a dozen, and adding WhatsApp is **one** class that instantly works with retry and logging. Combinations are chosen at run time or in DI configuration.

| | Inheritance | Composition |
| --- | --- | --- |
| Relationship | is-a | has-a |
| Bound | Compile time | Run time |
| Coupling | Child knows parent internals | Only the interface |
| New combination | New class | New arrangement of objects |
| Risk | Fragile base class, explosion | More small objects to wire |

**Inheritance is still fine** for a shallow, stable is-a hierarchy where children genuinely share code (Template Method, framework base classes like `ControllerBase`, `BackgroundService`).

## 8. Coupling and Cohesion

These two words come up in every design discussion. The goal is **low coupling, high cohesion**.

### Coupling: how much one class depends on another

**Tight coupling:** a class creates its dependencies, knows concrete types, or reaches into other objects' internals. A change in one forces changes in the other, and testing one alone is impossible.

```csharp
// Tightly coupled
public class ClaimApprovalService
{
    public void Approve(int claimId)
    {
        var db = new SqlClaimRepository("Server=prod;...");   // concrete + creates it
        var claim = db.Get(claimId);
        claim.Approve(claim.Amount);
        db.Save(claim);
        new SmtpEmailSender().Send("ops@x.com", "Approved");    // concrete again
    }
}
```

**Loose coupling:** depend on interfaces, receive dependencies from outside, know as little as possible.

```csharp
// Loosely coupled
public sealed class ClaimApprovalService(IClaimRepository repo, INotifier notifier)
{
    public async Task ApproveAsync(int claimId, decimal amount)
    {
        var claim = await repo.GetAsync(claimId) ?? throw new KeyNotFoundException();
        claim.Approve(amount);
        await repo.SaveAsync(claim);
        await notifier.SendAsync(claim.PatientName, $"Claim {claimId} approved");
    }
}
```

**Kinds of coupling, roughly worst to best:** content (touching another class's private data via reflection) > global/shared mutable state > control (passing a flag that tells the other class what to do) > concrete-type > interface > message/event.

### Cohesion: how closely a class's members belong together

**High cohesion:** every method and field serves one purpose. **Low cohesion:** a "utility" class that formats dates, sends emails and calculates tax.

```csharp
// Low cohesion: unrelated jobs in one class
public static class ClaimUtils
{
    public static string FormatInr(decimal amt) => amt.ToString("N0");
    public static bool IsValidPolicyNo(string p) => p.StartsWith("POL-");
    public static void SendSms(string phone, string msg) { /* ... */ }
    public static decimal CalculateGst(decimal amt) => amt * 0.18m;
}

// High cohesion: each class has one theme
public sealed class PolicyNumberValidator { public bool IsValid(string p) => p.StartsWith("POL-"); }
public sealed class GstCalculator          { public decimal For(decimal amount) => amount * 0.18m; }
```

**Quick test:** if most methods use most fields, cohesion is high. If methods split into groups that use disjoint fields, the class is two classes. The SRP page builds directly on this.

## 9. Program to an Interface, Not an Implementation

Declare variables, parameters, fields and return types as the **most abstract type that does the job**. Then any implementation can be swapped in without changing the code.

```csharp
// Programmed to implementations
public class ReportService
{
    private readonly List<Claim> _claims = new();
    private readonly PdfExporter _exporter = new();
    public List<Claim> GetPending() => _claims.Where(c => c.Status == ClaimStatus.Pending).ToList();
}

// Programmed to interfaces
public interface IReportExporter { byte[] Export(IReadOnlyList<Claim> claims); }

public sealed class ReportService(IClaimRepository repo, IReportExporter exporter)
{
    public async Task<byte[]> PendingReportAsync()
    {
        IReadOnlyList<Claim> pending = await repo.GetByStatusAsync(ClaimStatus.Pending);
        return exporter.Export(pending);   // PDF, Excel or CSV: ReportService doesn't care
    }
}
```

**Benefits:** swap implementations (PDF to Excel), add new ones (CSV), test with fakes, and limit what callers can do (`IReadOnlyList<T>` instead of `List<T>`).

**Note:** "interface" here means *abstraction*, not necessarily the `interface` keyword. An abstract base class, a delegate (`Func<Claim, decimal>`) or a narrow BCL interface (`IEnumerable<T>`) all count.

**Not everything needs an interface.** Records, DTOs, value objects (`Money`, `PolicyNumber`) and pure helpers with no side effects are fine as concrete types.

## 10. Dependency Injection Basics: the Glue

Patterns describe objects that hold interfaces. Something still has to **create the concrete objects and hand them over**. That something is **dependency injection (DI)**: a class declares what it needs (usually in its constructor) and an outside party supplies it.

**Three forms**

| Form | How | When |
| --- | --- | --- |
| Constructor injection | Dependencies are constructor parameters | Default; required dependencies |
| Method injection | Passed into the method that needs it | Varies per call (`CancellationToken`, a strategy) |
| Property injection | Settable property | Optional dependencies; rare in .NET |

**Manual DI ("pure DI")** is just passing objects in:

```csharp
var repo = new InMemoryClaimRepository();
INotifier notifier = new LoggingNotifier(new SmsNotifier());
var service = new ClaimApprovalService(repo, notifier);
```

**Container DI** with `Microsoft.Extensions.DependencyInjection` (built into ASP.NET Core) does the same automatically:

```csharp
var builder = WebApplication.CreateBuilder(args);

builder.Services.AddScoped<IClaimRepository, SqlClaimRepository>();
builder.Services.AddSingleton<EmailNotifier>();
builder.Services.AddSingleton<INotifier>(sp =>                         // composition in one place
    new LoggingNotifier(new RetryingNotifier(sp.GetRequiredService<EmailNotifier>())));
builder.Services.AddScoped<ClaimApprovalService>();

var app = builder.Build();

app.MapPost("/claims/{id:int}/approve", async (int id, decimal amount, ClaimApprovalService svc) =>
{
    await svc.ApproveAsync(id, amount);
    return Results.NoContent();
});
app.Run();
```

**Lifetimes**

| Lifetime | One instance per | Typical use |
| --- | --- | --- |
| `Singleton` | Application | Stateless services, caches, config, `HttpClient` handlers |
| `Scoped` | HTTP request (scope) | `DbContext`, repositories, unit of work |
| `Transient` | Every resolution | Lightweight, stateless helpers |

**Why patterns rely on it**

- **Strategy:** register several `IDiscountRule` and inject `IEnumerable<IDiscountRule>`.
- **Decorator:** register the wrapper around the real service (or use Scrutor's `Decorate`).
- **Factory:** inject a factory (or `Func<T>`/keyed services) when the choice depends on run-time data.
- **Singleton:** becomes a lifetime choice, not a static class.
- **Observer:** register many `INotificationHandler<T>` and publish to all.

**Keyed services (.NET 8+)** let you register several implementations under a key:

```csharp
builder.Services.AddKeyedSingleton<IPaymentGateway, RazorPayGateway>("razorpay");
builder.Services.AddKeyedSingleton<IPaymentGateway, StripeGateway>("stripe");

public sealed class RefundService([FromKeyedServices("stripe")] IPaymentGateway gateway) { /* ... */ }
```

**Avoid Service Locator:** calling `serviceProvider.GetService<T>()` inside business code hides dependencies and is considered an anti-pattern. Keep container calls in the composition root (`Program.cs`) and in factories. See the Dependency Injection page in the Web API section for lifetimes, captive dependencies and more.

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Encapsulation protects invariants: private state, changed only through methods with rules.
- Abstraction exposes what, hides how; interfaces are the main tool.
- Inheritance is the tightest coupling; use it for real is-a with shared code, kept shallow.
- Polymorphism replaces `switch`/`if` on types and is what every pattern relies on.
- Interfaces for contracts; abstract classes when implementations share code; often both.
- Favour composition: it avoids class explosions and allows run-time combination (Decorator, Strategy, Composite).
- Aim for low coupling and high cohesion.
- Program to the most abstract type that does the job.
- DI supplies concrete objects from outside; it's the glue that makes patterns practical in .NET.

**Cheat sheet**

```csharp
// Encapsulation
public sealed class Claim { public ClaimStatus Status { get; private set; } public void Approve(decimal a) { /* rules */ } }

// Abstraction + polymorphism
public interface INotifier { Task SendAsync(string to, string msg); }
public sealed class SmsNotifier : INotifier { public Task SendAsync(string to, string msg) => Task.CompletedTask; }

// Inheritance (shared skeleton)
public abstract class GatewayBase { public Task Pay(decimal a) => PayCore(a); protected abstract Task PayCore(decimal a); }

// Composition (wrap, don't subclass)
public sealed class LoggingNotifier(INotifier inner) : INotifier
{
    public Task SendAsync(string to, string msg) { Console.WriteLine("log"); return inner.SendAsync(to, msg); }
}

// Program to an interface + constructor injection
public sealed class ClaimService(IClaimRepository repo, INotifier notifier) { }

// DI registration
builder.Services.AddScoped<IClaimRepository, SqlClaimRepository>();
builder.Services.AddSingleton<INotifier>(_ => new LoggingNotifier(new SmsNotifier()));
```

**Checklist**

- [ ] Explain the four pillars with a claims or payments example
- [ ] Convert a class with public setters into an encapsulated one
- [ ] Replace a provider `switch` with polymorphism
- [ ] Choose between interface and abstract class and justify it
- [ ] Draw the Notifier class explosion and fix it with composition
- [ ] Define coupling and cohesion and give one bad and one good example of each
- [ ] Rewrite a class that uses `new` for dependencies to use constructor injection
- [ ] Register a service as singleton, scoped and transient and explain the difference
- [ ] Explain why Service Locator is an anti-pattern

**Interview questions (short answers)**

1. **What are the four pillars of OOP?** Encapsulation, abstraction, inheritance and polymorphism.
2. **Encapsulation vs abstraction?** Encapsulation hides data and guards it with rules (implementation level); abstraction exposes only what an object does (design level).
3. **What is polymorphism and why does it matter for patterns?** One call runs different code based on the object's real type; it lets patterns replace type checks with interchangeable objects.
4. **Interface or abstract class?** Interface for a contract, especially across unrelated classes and for mocking; abstract class when implementations share state or code.
5. **What does "favour composition over inheritance" mean?** Build behaviour by holding other objects behind interfaces rather than subclassing, because it's looser, run-time configurable and avoids class explosions.
6. **When is inheritance still the right choice?** Real is-a relationships with shared code and a stable base designed for extension, such as Template Method or framework base classes.
7. **What is the fragile base class problem?** A change to a base class unexpectedly breaks subclasses that relied on its internal behaviour.
8. **What is coupling?** The degree to which one module depends on another; aim for low coupling via interfaces and DI.
9. **What is cohesion?** How closely a module's responsibilities belong together; aim for high cohesion.
10. **What does "program to an interface" mean?** Depend on abstractions (interfaces, base types, delegates) rather than concrete classes so implementations can be swapped.
11. **What is dependency injection?** Supplying an object's dependencies from outside, usually via the constructor, instead of the object creating them.
12. **DI vs Dependency Inversion Principle?** DIP is the principle (depend on abstractions); DI is a technique for supplying those abstractions' implementations.
13. **What are the DI lifetimes in .NET?** Singleton (one per app), scoped (one per request/scope) and transient (new each time).
14. **What is a captive dependency?** A longer-lived service (singleton) holding a shorter-lived one (scoped), which then lives too long; the container can detect it with scope validation.
15. **Why is Service Locator an anti-pattern?** It hides a class's dependencies inside method bodies, makes them fail at run time instead of startup, and complicates testing.
