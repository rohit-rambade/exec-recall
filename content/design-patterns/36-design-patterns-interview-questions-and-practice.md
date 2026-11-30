# Design Patterns Interview Questions & Practice

A revision bank for design pattern interviews: short concept answers across SOLID, design principles, all 23 GoF patterns, enterprise patterns, .NET usage and anti-patterns, followed by "which pattern would you use?" scenarios, code review exercises and a final checklist.

## 1. Concept Questions

**Basics and SOLID**

1. **What is a design pattern?** A named, reusable solution to a recurring design problem in a given context; a template, not finished code.
2. **What are the three GoF categories?** Creational (object creation), Structural (composition of classes and objects), Behavioural (interaction and responsibility).
3. **Why learn patterns?** Shared vocabulary, proven solutions, and recognising them in frameworks; not to apply them everywhere.
4. **What does SOLID stand for?** Single Responsibility, Open/Closed, Liskov Substitution, Interface Segregation, Dependency Inversion.
5. **Single Responsibility Principle?** A class should have one reason to change, that is, serve one actor or concern.
6. **Open/Closed Principle?** Open for extension, closed for modification: add behaviour with new code (new class), not by editing working code.
7. **Liskov Substitution Principle?** Subtypes must be usable wherever the base type is expected without breaking correctness; the classic violation is `Square : Rectangle`.
8. **Interface Segregation Principle?** Clients should not depend on methods they do not use; prefer small, role-specific interfaces.
9. **Dependency Inversion Principle?** High-level modules and low-level modules both depend on abstractions; details depend on abstractions, not the other way around.
10. **DIP vs Dependency Injection?** DIP is the principle (depend on abstractions); DI is a technique (supply dependencies from outside) that helps follow it.
11. **Composition over inheritance?** Prefer building behaviour by combining objects over deep class hierarchies; it is more flexible and avoids fragile base classes.
12. **DRY, KISS, YAGNI?** Don't repeat knowledge; keep it simple; don't build what you don't need yet.
13. **Law of Demeter?** Talk only to immediate collaborators; avoid `a.B.C.D()` chains.
14. **Tell, Don't Ask?** Tell objects what to do rather than querying their state and deciding for them.
15. **High cohesion, low coupling?** Things that change together live together; modules depend on each other as little as possible.

**Creational patterns**

16. **Singleton?** Ensures one instance with a global access point. In .NET prefer `AddSingleton` so DI controls it; thread-safe lazy versions use `Lazy<T>`.
17. **Why is Singleton often called an anti-pattern?** Global mutable state, hidden dependencies and hard testing when accessed through a static `Instance`.
18. **Factory Method?** Defines a method for creating an object and lets subclasses (or the method's logic) decide the concrete class.
19. **Abstract Factory?** An interface for creating families of related objects without naming their concrete classes.
20. **Builder?** Constructs a complex object step by step, separating construction from representation; e.g. `WebApplication.CreateBuilder`.
21. **Prototype?** Creates new objects by copying an existing one; records' `with` expressions are a built-in form.
22. **Shallow vs deep copy?** Shallow copies references (shared children); deep copies the whole graph.

**Structural patterns**

23. **Adapter?** Converts one interface into another that clients expect, letting incompatible classes work together.
24. **Bridge?** Separates an abstraction from its implementation so both can vary independently, avoiding a class explosion.
25. **Composite?** Composes objects into trees and lets clients treat individual objects and compositions uniformly.
26. **Decorator?** Attaches responsibilities dynamically by wrapping an object that has the same interface.
27. **Facade?** A simplified interface to a complex subsystem.
28. **Flyweight?** Shares intrinsic (common, immutable) state among many objects to save memory; extrinsic state is passed in.
29. **Proxy?** A placeholder that controls access to another object: virtual (lazy), remote, protection, caching.
30. **Class adapter vs object adapter?** Class adapter uses inheritance; object adapter uses composition (the usual choice in C#).

**Behavioural patterns**

31. **Strategy?** A family of interchangeable algorithms behind one interface, chosen at run time.
32. **Observer?** One-to-many dependency: when the subject changes, all observers are notified.
33. **Command?** Encapsulates a request as an object, enabling queueing, logging and undo.
34. **Chain of Responsibility?** Passes a request along a chain of handlers until one handles it (or each processes and forwards).
35. **Template Method?** A base-class method defines an algorithm's skeleton; subclasses override specific steps.
36. **State?** An object changes its behaviour when its internal state changes, by delegating to state objects.
37. **Mediator?** An object that encapsulates how a set of objects interact, so they don't refer to each other directly.
38. **Iterator?** Sequential access to a collection's elements without exposing its representation; `IEnumerable<T>` and `yield`.
39. **Memento?** Captures and externalises an object's state so it can be restored later, without breaking encapsulation.
40. **Visitor?** Adds operations to an object structure without changing its classes, via double dispatch.
41. **Interpreter?** Represents a grammar as classes and evaluates sentences by walking an expression tree.
42. **What is double dispatch?** Selecting the method by the run-time types of two objects; Visitor achieves it with `element.Accept(visitor)` calling `visitor.Visit(this)`.
43. **Observer memory leak in .NET?** A subscriber not unsubscribing from a long-lived publisher's event stays referenced and is never collected.

**Enterprise and architectural patterns**

44. **Repository?** A collection-like abstraction over persistence for aggregates.
45. **Unit of Work?** Tracks changes during a business transaction and commits them atomically; `DbContext.SaveChanges`.
46. **Specification?** A reusable, combinable business rule object; with EF Core it produces `Expression<Func<T,bool>>`.
47. **Result pattern?** Returning success or failure as a value for expected errors instead of throwing.
48. **CQRS?** Separating commands (writes) from queries (reads), each with its own model.
49. **Outbox pattern?** Saving integration messages in the same DB transaction as the state change, then publishing from a background worker.
50. **Domain events?** Things that happened in the domain, raised by entities and handled by decoupled handlers.
51. **Null Object?** A do-nothing implementation used instead of `null`, e.g. `NullLogger<T>`.
52. **Options pattern?** Binding configuration to typed classes, validated and injected as `IOptions<T>`.

**.NET usage**

53. **Which pattern is ASP.NET Core middleware?** Chain of Responsibility.
54. **Which pattern is `IHttpClientFactory`?** Factory (with handler pooling).
55. **Which pattern is `Stream`/`GZipStream`?** Decorator.
56. **Which pattern is `StreamReader`?** Adapter.
57. **Which pattern is `BackgroundService`?** Template Method.
58. **Which pattern is `IComparer<T>`?** Strategy.
59. **Which pattern is `IOptionsMonitor<T>.OnChange`?** Observer.
60. **Which pattern are EF Core lazy-loading proxies?** Proxy (virtual proxy).
61. **Which pattern is `ExpressionVisitor`?** Visitor.

**Anti-patterns**

62. **What is a God class?** A class with too many responsibilities; split by reason to change.
63. **Why is Service Locator considered an anti-pattern?** It hides dependencies and defers missing registrations to run time.
64. **What is primitive obsession?** Using primitives for domain concepts; fix with value objects like `Money` and `PolicyNumber`.
65. **What is pattern-itis?** Using patterns where no real problem demands them, adding needless indirection.
66. **What is an anaemic domain model, and when is it acceptable?** Data-only entities with logic in services; acceptable for CRUD, DTOs and read models.

## 2. "Which Pattern Would You Use?" Scenarios

### 1. Multiple Payment Gateways

**Question:** The checkout must support RazorPay, Stripe and PayPal; the gateway depends on the customer's country and may change by configuration.

**Answer:** **Strategy** behind `IPaymentGateway`, selected by a small **Factory** (or keyed DI). Wrap any provider SDK whose API does not fit in an **Adapter**.

```csharp
public interface IPaymentGateway { string Name { get; } Task<PaymentResult> ChargeAsync(Money amount, string token, CancellationToken ct); }

builder.Services.AddKeyedScoped<IPaymentGateway, RazorPayGateway>("IN");
builder.Services.AddKeyedScoped<IPaymentGateway, StripeGateway>("US");

public sealed class CheckoutService([FromKeyedServices("IN")] IPaymentGateway india) { /* or resolve by key at run time */ }

public sealed class GatewayFactory(IServiceProvider sp)
{
    public IPaymentGateway For(string country) => sp.GetRequiredKeyedService<IPaymentGateway>(country);
}
```

### 2. Notification Channels

**Question:** Send claim updates by email, SMS, WhatsApp or push, based on user preference; new channels arrive every year.

**Answer:** One class per channel implementing `INotifier` (**Strategy**), chosen by a **Factory** keyed by channel. If an event should notify via several channels at once, publish a domain event and let handlers send (**Observer**).

```csharp
public sealed class NotifierFactory(IEnumerable<INotifier> all)
{
    private readonly Dictionary<Channel, INotifier> _map = all.ToDictionary(n => n.Channel);
    public INotifier For(Channel c) => _map[c];
}
```

### 3. Undo in an Editor

**Question:** A document editor needs undo and redo for typing, formatting and deletes.

**Answer:** **Command** objects with `Execute` and `Undo`, kept on undo/redo stacks. If undoing an operation is hard to compute, store a **Memento** (snapshot) inside the command.

```csharp
public interface IEditorCommand { void Execute(); void Undo(); }

public sealed class History
{
    private readonly Stack<IEditorCommand> _undo = new(), _redo = new();
    public void Run(IEditorCommand c) { c.Execute(); _undo.Push(c); _redo.Clear(); }
    public void Undo() { if (_undo.TryPop(out var c)) { c.Undo(); _redo.Push(c); } }
    public void Redo() { if (_redo.TryPop(out var c)) { c.Execute(); _undo.Push(c); } }
}
```

### 4. Legacy SOAP API

**Question:** The hospital network exposes an old SOAP service with awkward types; the rest of the code uses a clean `IHospitalDirectory`.

**Answer:** **Adapter** that implements `IHospitalDirectory` and translates calls and types to the generated SOAP client. If several SOAP calls must be made in order for one operation, the adapter also acts as a **Facade**.

```csharp
public sealed class SoapHospitalDirectoryAdapter(HospitalSoapClient soap) : IHospitalDirectory
{
    public async Task<Hospital?> FindAsync(string code, CancellationToken ct)
    {
        var resp = await soap.GetHospitalByCodeAsync(new GetHospitalRequest { HospCd = code });
        return resp.Body.Result is null ? null
             : new Hospital(resp.Body.Result.HospCd, resp.Body.Result.HospNm, resp.Body.Result.IsNetwork == "Y");
    }
}
```

### 5. Approval Workflow

**Question:** Claims up to 50,000 are approved by a claims officer, up to 2,00,000 by a manager, above that by the medical board.

**Answer:** **Chain of Responsibility**: each approver handles what it can and passes the rest on. Limits come from options so they can change without code.

```csharp
public abstract class Approver
{
    private Approver? _next;
    public Approver Then(Approver next) { _next = next; return next; }
    public string Handle(Claim c) => CanApprove(c) ? Name : _next?.Handle(c) ?? "Escalate manually";
    protected abstract bool CanApprove(Claim c);
    protected abstract string Name { get; }
}
var chain = new OfficerApprover();
chain.Then(new ManagerApprover()).Then(new MedicalBoardApprover());
```

### 6. Plugin Export Formats

**Question:** Reports must export to PDF, Excel and CSV; customers may add their own formats as plugins.

**Answer:** **Strategy** (`IReportExporter` with a `Format` key) discovered through DI or assembly scanning (a plugin registry). If reports have several types *and* several formats, use **Bridge** to keep the two dimensions separate.

```csharp
public interface IReportExporter { string Format { get; } byte[] Export(ReportData data); }
app.MapGet("/reports/{format}", (string format, IEnumerable<IReportExporter> exporters, ReportData data) =>
    exporters.FirstOrDefault(e => e.Format == format) is { } ex ? Results.File(ex.Export(data)) : Results.NotFound());
```

### 7. Expensive Object Creation

**Question:** Building a fully configured policy quote template takes 300 ms (rate tables, riders); thousands of quotes per hour differ only in customer details.

**Answer:** **Prototype**: build the template once, then clone and adjust. With records, `with` gives a shallow copy; deep-copy mutable children. If the template is immutable, share it (**Flyweight**) and pass customer data separately.

```csharp
public sealed record QuoteTemplate(string Plan, ImmutableArray<Rider> Riders, RateTable Rates)
{
    public Quote For(Customer c) => new(this, c);
}
var gold = await templateBuilder.BuildAsync("GOLD");        // expensive, once
var quote = gold.For(customer);                             // cheap, many times
```

### 8. Adding Logging Without Touching Classes

**Question:** Add timing logs to every call on `IClaimRepository` without editing its implementation.

**Answer:** **Decorator** registered in DI (by hand or with Scrutor's `Decorate`). For many interfaces at once, a **Proxy** (`DispatchProxy`) or a source-generated interceptor.

```csharp
builder.Services.AddScoped<IClaimRepository, EfClaimRepository>();
builder.Services.Decorate<IClaimRepository, TimingClaimRepository>();   // Scrutor
```

### 9. Order Lifecycle

**Question:** An order moves Created -> Paid -> Shipped -> Delivered, and can be Cancelled only before shipping; methods behave differently in each status.

**Answer:** **State**: each status is a class that implements allowed operations and returns the next state. For simple cases an enum plus guarded methods on the entity, or a transition table, is enough.

```csharp
public abstract class OrderState
{
    public virtual OrderState Pay(Order o)    => throw Invalid("pay");
    public virtual OrderState Ship(Order o)   => throw Invalid("ship");
    public virtual OrderState Cancel(Order o) => throw Invalid("cancel");
    private InvalidOperationException Invalid(string a) => new($"Cannot {a} when {GetType().Name}");
}
public sealed class CreatedState : OrderState
{
    public override OrderState Pay(Order o) => new PaidState();
    public override OrderState Cancel(Order o) => new CancelledState();
}
```

### 10. Tree of Departments

**Question:** A hospital org chart has departments containing sub-departments and doctors; you need total headcount and total salary at any level.

**Answer:** **Composite**: `Department` and `Doctor` share `IOrgUnit`; a department sums its children. Add a **Visitor** or **Iterator** if many different reports need to walk the tree.

```csharp
public interface IOrgUnit { int Headcount(); decimal Salary(); }
public sealed record Doctor(string Name, decimal Pay) : IOrgUnit { public int Headcount() => 1; public decimal Salary() => Pay; }
public sealed class Department(string name, List<IOrgUnit> children) : IOrgUnit
{
    public int Headcount() => children.Sum(c => c.Headcount());
    public decimal Salary() => children.Sum(c => c.Salary());
}
```

### 11. Rules Engine

**Question:** Underwriters want to edit auto-approval rules such as `amount < 20000 AND hospital = "City Care"` without a release.

**Answer:** **Interpreter** for a tiny rules language (or a library such as an expression evaluator or a JSON-based rules engine). For rules developers write in code, **Specification** objects combined with And/Or are simpler.

### 12. Shared Configuration Cache

**Question:** Rate tables loaded from the database should be loaded once and shared by all requests, refreshed every hour.

**Answer:** **Singleton** lifetime in DI (not a static), thread-safe, with `IMemoryCache` or a `PeriodicTimer` refresh in a `BackgroundService`. Consumers depend on an interface so tests can supply fixed rates.

### 13. Complex Report Construction

**Question:** A claims report has optional sections (summary, charts, hospital breakdown, footer) and many settings.

**Answer:** **Builder** with a fluent API and validation in `Build()`; optionally a **Director** for standard report presets.

```csharp
var report = new ClaimReportBuilder()
    .ForPeriod(new(2026, 1, 1), new(2026, 3, 31))
    .WithSummary()
    .WithHospitalBreakdown()
    .Build();
```

### 14. Chatty UI Components

**Question:** On the appointment booking screen, picking a doctor updates the slot list, which updates the fee, which enables the pay button; components reference each other everywhere.

**Answer:** **Mediator**: a `BookingMediator` receives component notifications and updates the others; components only know the mediator.

### 15. Event Side Effects After Claim Approval

**Question:** When a claim is approved: email the patient, post to the ledger, update analytics, and tell the hospital system (another service).

**Answer:** **Observer** via domain events for in-process handlers (email, analytics). For the other service use an integration event published through the **Outbox** so it is sent only if the transaction commits.

### 16. Retries and Circuit Breaker

**Question:** Calls to the payment provider sometimes time out; you need retries, timeouts and a circuit breaker.

**Answer:** **Decorator** via `DelegatingHandler`, typically `AddStandardResilienceHandler()` (Polly). The policy itself is a **Strategy**.

### 17. Many Similar Map Markers

**Question:** A map shows 100,000 clinic markers with a handful of icon types; memory is high.

**Answer:** **Flyweight**: share one icon object per type (intrinsic state) and keep only position and name per marker (extrinsic state).

### 18. Multiple Databases per Tenant Type

**Question:** Premium tenants use SQL Server, others use PostgreSQL; each needs a matching connection, command builder and migration runner.

**Answer:** **Abstract Factory**: `IDataProviderFactory` creates the matching family; one implementation per database.

## 3. Code Review Exercises

### Exercise 1

```csharp
public class DiscountService
{
    public decimal Apply(Order order)
    {
        switch (order.CustomerType)
        {
            case "Regular": return order.Total;
            case "Silver":  return order.Total * 0.95m;
            case "Gold":    return order.Total * 0.90m;
            case "Staff":   return order.Total * 0.70m;
            default: throw new ArgumentException("Unknown type");
        }
    }
}
```

**Problem:** Open/Closed violation and magic strings: every new customer type edits this method, and the same `switch` probably exists elsewhere (shotgun surgery).

**Fix:** **Strategy** keyed by an enum (or a data-driven rate table if only the percentage differs).

```csharp
public interface IDiscountPolicy { CustomerType Type { get; } decimal Apply(decimal total); }
public sealed class GoldDiscount : IDiscountPolicy { public CustomerType Type => CustomerType.Gold; public decimal Apply(decimal t) => t * 0.90m; }

public sealed class DiscountService(IEnumerable<IDiscountPolicy> policies)
{
    private readonly Dictionary<CustomerType, IDiscountPolicy> _map = policies.ToDictionary(p => p.Type);
    public decimal Apply(Order o) => _map.TryGetValue(o.CustomerType, out var p) ? p.Apply(o.Total) : o.Total;
}
```

If each type only differs by a number, a `Dictionary<CustomerType, decimal>` from configuration is simpler than classes: don't over-pattern.

### Exercise 2

```csharp
public class ClaimController : ControllerBase
{
    [HttpPost("{id}/approve")]
    public IActionResult Approve(int id)
    {
        var repo = HttpContext.RequestServices.GetService<IClaimRepository>();
        var claim = repo!.Get(id);
        claim.Status = "Approved";
        repo.Save(claim);
        new SmtpClient("smtp.company.com").Send("noreply@company.com", claim.Email, "Approved", "Your claim is approved");
        return Ok();
    }
}
```

**Problems:** Service Locator (`RequestServices.GetService`), `new SmtpClient` (DIP violation, untestable), business rule (status change) in the controller with a magic string and no transition check (anaemic model), synchronous I/O.

**Fix:** constructor injection, entity method that enforces the transition, notification behind an interface (or a domain event), async.

```csharp
[ApiController, Route("claims")]
public sealed class ClaimController(IClaimRepository repo, INotifier notifier) : ControllerBase
{
    [HttpPost("{id:int}/approve")]
    public async Task<IActionResult> Approve(int id, decimal amount, CancellationToken ct)
    {
        var claim = await repo.GetAsync(id, ct);
        if (claim is null) return NotFound();
        var result = claim.Approve(amount);
        if (!result.IsSuccess) return UnprocessableEntity(result.Error);
        await repo.SaveAsync(claim, ct);
        await notifier.SendAsync(claim.Contact, "Your claim is approved", ct);
        return NoContent();
    }
}
```

### Exercise 3

```csharp
public sealed class AppSettings
{
    private static AppSettings? _instance;
    public static AppSettings Instance => _instance ??= new AppSettings();
    public Dictionary<string, string> Values { get; } = new();
    private AppSettings() => Values["MaxClaim"] = File.ReadAllText("max.txt");
}

decimal max = decimal.Parse(AppSettings.Instance.Values["MaxClaim"]);
```

**Problems:** Hand-rolled singleton that is not thread-safe (`??=` race), global mutable state (`Values` is writable by anyone), stringly-typed settings parsed at every use, file I/O in a constructor, impossible to replace in tests.

**Fix:** the **Options pattern** with a DI-managed lifetime.

```csharp
public sealed class ClaimLimitsOptions { [Range(1, 10_000_000)] public decimal MaxClaim { get; init; } }

builder.Services.AddOptions<ClaimLimitsOptions>().BindConfiguration("ClaimLimits")
       .ValidateDataAnnotations().ValidateOnStart();

public sealed class ClaimValidator(IOptions<ClaimLimitsOptions> limits) { /* limits.Value.MaxClaim */ }
```

### Exercise 4

```csharp
public interface IClaimStore
{
    Claim Get(int id);
    void Save(Claim c);
    void ExportToPdf(Claim c, string path);
    void SendReminderEmail(Claim c);
    void RecalculateTax(Claim c);
}

public class ReadOnlyClaimStore : IClaimStore
{
    public Claim Get(int id) => /* ... */ null!;
    public void Save(Claim c) => throw new NotSupportedException();
    public void ExportToPdf(Claim c, string path) => throw new NotSupportedException();
    public void SendReminderEmail(Claim c) => throw new NotSupportedException();
    public void RecalculateTax(Claim c) => throw new NotSupportedException();
}
```

**Problems:** a fat interface mixing persistence, export, messaging and tax (ISP and SRP violations); implementations throwing `NotSupportedException` break substitutability (LSP).

**Fix:** split into role interfaces; each class implements only what it supports.

```csharp
public interface IClaimReader { Task<Claim?> GetAsync(int id, CancellationToken ct); }
public interface IClaimWriter { Task SaveAsync(Claim c, CancellationToken ct); }
public interface IClaimExporter { byte[] ToPdf(Claim c); }
public interface IReminderSender { Task SendAsync(Claim c, CancellationToken ct); }

public sealed class ReadOnlyClaimStore : IClaimReader { /* only reads */ }
```

### Exercise 5

```csharp
public class ReportGenerator
{
    public byte[] Generate(string reportType, string format)
    {
        if (reportType == "Claims" && format == "Pdf")   return ClaimsPdf();
        if (reportType == "Claims" && format == "Excel") return ClaimsExcel();
        if (reportType == "Claims" && format == "Csv")   return ClaimsCsv();
        if (reportType == "Payments" && format == "Pdf")   return PaymentsPdf();
        if (reportType == "Payments" && format == "Excel") return PaymentsExcel();
        if (reportType == "Payments" && format == "Csv")   return PaymentsCsv();
        throw new NotSupportedException();
    }
    // 6 methods, each repeating layout logic per format...
}
```

**Problem:** two independent dimensions (report content x output format) multiplied into one class: N x M methods, copy-paste formatting, and every new report or format touches everything.

**Fix:** **Bridge**: reports produce neutral content; renderers turn content into a format. N + M classes instead of N x M.

```csharp
public sealed record ReportContent(string Title, IReadOnlyList<string> Headers, IReadOnlyList<string[]> Rows);

public interface IReportRenderer { string Format { get; } byte[] Render(ReportContent content); }   // implementation side
public abstract class Report(IReportRenderer renderer)                                          // abstraction side
{
    protected abstract ReportContent BuildContent();
    public byte[] Generate() => renderer.Render(BuildContent());
}
public sealed class ClaimsReport(IReportRenderer r, IClaimReader claims) : Report(r) { protected override ReportContent BuildContent() => /* ... */ default!; }
public sealed class CsvRenderer : IReportRenderer { public string Format => "Csv"; public byte[] Render(ReportContent c) => /* ... */ []; }
```

## 4. Checklist

- [ ] State each SOLID principle in one sentence with a C# violation and fix
- [ ] Explain DRY, KISS, YAGNI, Law of Demeter, Tell Don't Ask and composition over inheritance
- [ ] Give the intent of all 23 GoF patterns in one line each
- [ ] Sort the 23 patterns into creational, structural and behavioural
- [ ] Draw the class diagram for Strategy, Decorator, Observer, Composite and State from memory
- [ ] Compare Strategy vs State, Decorator vs Proxy, Adapter vs Facade, Factory Method vs Abstract Factory
- [ ] Compare Mediator vs Observer and Command vs Strategy
- [ ] Name a .NET or ASP.NET Core example for at least 15 patterns
- [ ] Explain Repository, Unit of Work, Specification, Result, CQRS and Outbox
- [ ] Register multiple implementations in DI and resolve them with `IEnumerable<T>` or keyed services
- [ ] Register a decorator by hand and with Scrutor
- [ ] Spot God class, service locator, primitive obsession and pattern-itis in a code sample
- [ ] Answer every scenario in section 2 out loud in under two minutes each
- [ ] Do the five code review exercises without looking at the fixes
- [ ] Refactor the messy `ClaimProcessor` from the Choosing the Right Pattern page from memory
