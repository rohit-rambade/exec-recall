# Anti-Patterns & Code Smells

A code smell is a surface sign that the design may be wrong; an anti-pattern is a common "solution" that looks reasonable but causes more problems than it solves. Each entry below shows the smell in C#, the refactoring, and the principle or pattern that fixes it.

## 1. Smells at a Glance

| Smell / anti-pattern | How to spot it | Fix with |
| --- | --- | --- |
| God class | 2,000-line `ClaimManager`, dozens of dependencies | SRP, extract class, Facade over small services |
| Anaemic domain model | Entities are property bags; all rules in services | Move behaviour into entities (Tell, Don't Ask) |
| Service locator | `provider.GetService<T>()` inside business code | Constructor injection (DIP) |
| Singleton abuse | Static `Instance` everywhere, global mutable state | DI singleton lifetime, pass dependencies |
| Primitive obsession | `string policyNo`, `decimal amount` with rules scattered | Value objects (`Money`, `PolicyNumber`) |
| Long parameter list | Methods with 6+ parameters | Parameter object, Builder |
| Feature envy | Method uses another object's data more than its own | Move method |
| Shotgun surgery | One change edits ten files | Consolidate (SRP), Strategy, polymorphism |
| Magic strings / numbers | `if (status == "APR")`, `* 0.18m` | Enums, constants, options |
| Golden hammer / pattern-itis | Every problem gets a factory and a strategy | KISS, YAGNI |
| Premature abstraction | `IFoo` + `Foo` for every class, one implementation each | Add the seam when a second need appears |
| Leaky abstraction | Repository returns `IQueryable`, caller writes EF code | Narrow interfaces, specifications |
| Copy-paste programming | Same block in five handlers | DRY, Template Method, extract method |
| Exception-driven control flow | `try { int.Parse } catch { }`, throw for "not found" | `TryParse`, Result pattern |

**Rule of thumb:** a smell is a hint, not a verdict. Refactor when the smell actually slows you down (change is risky, tests are hard, bugs repeat).

## 2. God Class

**Smell:** one class knows and does everything.

```csharp
public class ClaimManager                     // 2,400 lines, 14 constructor parameters
{
    public void Submit(Claim c) { /* validate, save, email, audit */ }
    public void Approve(Claim c) { /* rules, save, SMS, ledger */ }
    public byte[] ExportPdf(Claim c) { /* ... */ }
    public decimal CalculateTax(Claim c) { /* ... */ }
    public void SyncWithHospitalSystem() { /* ... */ }
    public void SendMonthlyReport() { /* ... */ }
}
```

**Refactoring:** split by reason to change: `ClaimSubmissionService`, `ClaimApprovalService`, `ClaimPdfExporter`, `TaxCalculator`, `HospitalSyncJob`. If callers need one entry point, put a thin Facade over them.

```csharp
public sealed class ClaimApprovalService(IClaimRepository repo, IApprovalPolicy policy, INotifier notifier)
{
    public async Task ApproveAsync(int id, CancellationToken ct) { /* only approval */ }
}
```

**Principle:** Single Responsibility (see the SOLID: Single Responsibility Principle page), Facade.

## 3. Anaemic Domain Model

**Smell:** entities have only getters and setters; services hold every rule and anyone can put an entity into an invalid state.

```csharp
public class Claim { public decimal Amount { get; set; } public decimal ApprovedAmount { get; set; } public string Status { get; set; } = ""; }

public class ClaimService
{
    public void Approve(Claim c, decimal amt)
    {
        if (c.Status != "Pending") throw new InvalidOperationException();
        if (amt > c.Amount) throw new InvalidOperationException();
        c.ApprovedAmount = amt; c.Status = "Approved";
    }
}
// Elsewhere: claim.Status = "Approved";  // bypasses every rule
```

**Refactoring:** put invariants on the entity (Tell, Don't Ask).

```csharp
public sealed class Claim
{
    public decimal Amount { get; private set; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    public void Approve(decimal amount)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException("Claim is not pending");
        if (amount > Amount) throw new InvalidOperationException("Approved exceeds claimed");
        (ApprovedAmount, Status) = (amount, ClaimStatus.Approved);
    }
}
```

**When anaemic is fine:** simple CRUD apps, DTOs, read models, data that crosses service boundaries, or code dominated by integration rather than business rules. Not every class needs behaviour; only those with invariants to protect.

## 4. Service Locator

**Smell:** classes pull dependencies from a container instead of declaring them. Dependencies are hidden, tests need a container, and missing registrations fail at run time deep in a call.

```csharp
public class ClaimService(IServiceProvider sp)
{
    public void Approve(int id)
    {
        var repo = sp.GetRequiredService<IClaimRepository>();     // hidden dependency
        var mail = sp.GetRequiredService<IEmailSender>();
    }
}
```

**Refactoring:** constructor injection, so the signature tells the truth.

```csharp
public sealed class ClaimService(IClaimRepository repo, IEmailSender mail) { /* ... */ }
```

**Acceptable uses:** composition-root code, factories that create scoped objects (`IServiceScopeFactory` in a `BackgroundService`), and framework plumbing. **Principle:** Dependency Inversion, Explicit Dependencies.

## 5. Singleton Abuse

**Smell:** hand-rolled static singletons used as global variables; mutable shared state, hidden coupling, impossible to replace in tests.

```csharp
public sealed class ClaimCache
{
    public static ClaimCache Instance { get; } = new();
    public Dictionary<int, Claim> Items = new();                  // shared, not thread-safe
}
// Anywhere: ClaimCache.Instance.Items[1001] = claim;
```

**Refactoring:** let DI own the lifetime and inject an abstraction; use thread-safe types.

```csharp
public interface IClaimCache { bool TryGet(int id, out Claim? c); void Set(Claim c); }
public sealed class MemoryClaimCache(IMemoryCache cache) : IClaimCache { /* ... */ }

builder.Services.AddSingleton<IClaimCache, MemoryClaimCache>();
```

**Principle:** DIP; see the Singleton page for when the pattern is legitimate.

## 6. Primitive Obsession

**Smell:** domain concepts modelled as `string`, `int`, `decimal`; validation and formatting repeated everywhere, and arguments easily swapped.

```csharp
public void Pay(string policyNo, string claimRef, decimal amount, string currency) { /* ... */ }
Pay(claimRef, policyNo, 45000, "inr");        // compiles; arguments swapped, currency lowercase
```

**Refactoring:** introduce value objects that validate once and carry behaviour.

```csharp
public readonly record struct PolicyNumber
{
    public string Value { get; }
    public PolicyNumber(string value)
    {
        if (!Regex.IsMatch(value, @"^POL-\d{3,}$")) throw new ArgumentException($"Invalid policy number '{value}'");
        Value = value;
    }
    public override string ToString() => Value;
}

public readonly record struct Money(decimal Amount, string Currency)
{
    public static Money Inr(decimal amount) => new(amount, "INR");
    public static Money operator +(Money a, Money b) =>
        a.Currency == b.Currency ? new(a.Amount + b.Amount, a.Currency)
                                 : throw new InvalidOperationException("Currency mismatch");
    public override string ToString() => $"{Currency} {Amount:N2}";
}

public void Pay(PolicyNumber policy, ClaimReference claim, Money amount) { /* ... */ }
Pay(new PolicyNumber("POL-778"), new ClaimReference(1001), Money.Inr(45_000));
// Pay(claimRef, policy, ...)  -> compile error: wrong types
```

EF Core maps these with value converters or complex types (EF Core 8+). **Principle:** encapsulation, DDD value objects.

## 7. Long Parameter List

**Smell:** methods or constructors with many parameters, especially several of the same type.

```csharp
public Report Build(DateOnly from, DateOnly to, string hospital, string status,
                    bool includeRejected, bool groupByMonth, string format, int pageSize) { /* ... */ }
```

**Refactoring:** a parameter object (a record with defaults), or a Builder for complex construction.

```csharp
public sealed record ClaimReportRequest(DateOnly From, DateOnly To)
{
    public string? Hospital { get; init; }
    public ClaimStatus? Status { get; init; }
    public bool IncludeRejected { get; init; }
    public bool GroupByMonth { get; init; }
    public ReportFormat Format { get; init; } = ReportFormat.Pdf;
}

var report = builder.Build(new ClaimReportRequest(new(2026, 1, 1), new(2026, 3, 31)) { Hospital = "City Care", GroupByMonth = true });
```

A long constructor parameter list in a service usually means the class has too many responsibilities (see God class). **Pattern:** Parameter Object, Builder.

## 8. Feature Envy

**Smell:** a method spends its time reaching into another object's data.

```csharp
public class PayoutCalculator
{
    public decimal Payable(Claim c) =>
        c.Policy.CoPayPercent > 0
            ? c.ApprovedAmount - c.ApprovedAmount * c.Policy.CoPayPercent / 100 - c.Policy.Deductible
            : c.ApprovedAmount - c.Policy.Deductible;
}
```

**Refactoring:** move the logic to the object that owns the data.

```csharp
public sealed class Policy
{
    public decimal CoPayPercent { get; init; }
    public decimal Deductible { get; init; }
    public decimal PayableFor(decimal approved) => approved - approved * CoPayPercent / 100 - Deductible;
}

decimal payable = claim.Policy.PayableFor(claim.ApprovedAmount);
```

**Principle:** Tell, Don't Ask; Law of Demeter (see the Other Design Principles page).

## 9. Shotgun Surgery

**Smell:** one business change forces edits in many places. Adding a "WhatsApp" notification channel touches the enum, three switch statements, the settings page, two services and the tests.

```csharp
switch (channel) { case "Email": ...; case "Sms": ...; }   // in NotificationService
switch (channel) { case "Email": ...; case "Sms": ...; }   // in PreferencesValidator
switch (channel) { case "Email": ...; case "Sms": ...; }   // in CostCalculator
```

**Refactoring:** gather the variation into one place per variant: one class per channel implementing an interface, discovered through DI.

```csharp
public interface INotificationChannel
{
    string Name { get; }
    decimal CostPerMessage { get; }
    bool IsValidAddress(string address);
    Task SendAsync(string to, string message, CancellationToken ct);
}

builder.Services.AddSingleton<INotificationChannel, EmailChannel>();
builder.Services.AddSingleton<INotificationChannel, SmsChannel>();
builder.Services.AddSingleton<INotificationChannel, WhatsAppChannel>();   // the only new code
```

**Principle:** Open/Closed, Strategy. The opposite smell, *divergent change* (one class edited for many unrelated reasons), is fixed by SRP.

## 10. Magic Strings and Numbers

**Smell:** unexplained literals repeated across the code.

```csharp
if (claim.Status == "APR" && claim.Amount > 50000) fee = claim.Amount * 0.18m;
```

**Refactoring:** enums for closed sets, named constants for fixed values, options for values that may change per environment.

```csharp
public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public static class Tax { public const decimal GstRate = 0.18m; }

public sealed class ClaimLimitsOptions { public decimal HighValueThreshold { get; init; } = 50_000m; }

if (claim.Status == ClaimStatus.Approved && claim.Amount > limits.Value.HighValueThreshold)
    fee = claim.Amount * Tax.GstRate;
```

Use `nameof(...)` instead of strings naming members, and constants for policy names, claim types and route names.

## 11. Golden Hammer and Pattern-itis

**Smell:** the favourite tool is used for everything, or patterns are applied because they are known rather than needed.

```csharp
// Formatting a greeting
public interface IGreetingStrategy { string Greet(string name); }
public interface IGreetingStrategyFactory { IGreetingStrategy Create(); }
public sealed class DefaultGreetingStrategyFactory : IGreetingStrategyFactory { /* ... */ }
public sealed class GreetingStrategyDecorator(IGreetingStrategy inner) : IGreetingStrategy { /* ... */ }
```

**Refactoring:** write the simplest thing; introduce a pattern when a real force (variation, change, testing) appears.

```csharp
static string Greet(string name) => $"Hello, {name}";
```

Other golden hammers: microservices for a three-person team, CQRS for CRUD, a message bus for in-process calls, regex for parsing JSON. **Principle:** KISS, YAGNI.

## 12. Premature Abstraction

**Smell:** every class has an interface with exactly one implementation, created "in case", and abstract base classes with one subclass. Navigation becomes "go to definition, land on interface, find implementations".

```csharp
public interface IClaimNumberFormatter { string Format(int id); }
public sealed class ClaimNumberFormatter : IClaimNumberFormatter { public string Format(int id) => $"CLM-{id:D6}"; }
```

**Refactoring:** keep pure, deterministic logic as concrete classes or static functions. Add interfaces at real seams: I/O (database, HTTP, email, clock), things that vary by configuration, or boundaries between layers/modules.

```csharp
public static class ClaimNumber { public static string Format(int id) => $"CLM-{id:D6}"; }
```

"Interfaces for mocking" is a fair reason for I/O dependencies; it is not a reason for a formatter. **Principle:** YAGNI, Rule of Three.

## 13. Leaky Abstraction

**Smell:** an abstraction exposes details of what it hides, so callers depend on them anyway.

```csharp
public interface IClaimRepository { IQueryable<Claim> Query(); }

// Caller now writes EF Core-specific code; switching store or testing breaks
var list = repo.Query().Include(c => c.Documents).AsSplitQuery().ToListAsync();
```

Others: a repository throwing `SqlException`, an `IFileStore` with an `AzureBlobContainer` property, an HTTP client wrapper leaking `HttpResponseMessage`.

**Refactoring:** expose intent-revealing methods and domain types; translate infrastructure exceptions.

```csharp
public interface IClaimRepository
{
    Task<Claim?> GetWithDocumentsAsync(int id, CancellationToken ct);
    Task<IReadOnlyList<Claim>> ListAsync(Specification<Claim> spec, CancellationToken ct);
}
```

All abstractions leak a little (performance, failure modes). The goal is that callers do not need to know the implementation to use it correctly. **Pattern:** Specification, Adapter.

## 14. Copy-Paste Programming

**Smell:** the same block appears in many places, and bugs are fixed in only some of them.

```csharp
public async Task ApproveAsync(Claim c) { Validate(c); c.Status = ClaimStatus.Approved; await Save(c); await Audit("Approved", c); await Notify(c); }
public async Task RejectAsync(Claim c)  { Validate(c); c.Status = ClaimStatus.Rejected; await Save(c); await Audit("Rejected", c); await Notify(c); }
public async Task SettleAsync(Claim c)  { Validate(c); c.Status = ClaimStatus.Settled;  await Save(c); await Audit("Settled", c);  /* forgot Notify */ }
```

**Refactoring:** extract the common skeleton; vary only the step that differs.

```csharp
private async Task TransitionAsync(Claim c, ClaimStatus to)
{
    Validate(c);
    c.MoveTo(to);
    await Save(c);
    await Audit(to.ToString(), c);
    await Notify(c);
}

public Task ApproveAsync(Claim c) => TransitionAsync(c, ClaimStatus.Approved);
public Task RejectAsync(Claim c)  => TransitionAsync(c, ClaimStatus.Rejected);
public Task SettleAsync(Claim c)  => TransitionAsync(c, ClaimStatus.Settled);
```

For larger skeletons use Template Method; for cross-cutting steps (audit, logging) use a Decorator or pipeline behaviour. Note: duplication of *knowledge* is the problem; two pieces of code that look alike but change for different reasons can stay separate.

## 15. Exception-Driven Control Flow

**Smell:** exceptions used for expected outcomes: parsing input, "not found", validation. Slow, noisy in logs, and hides real failures.

```csharp
int id;
try { id = int.Parse(input); } catch { id = 0; }

try { var claim = await service.GetAsync(id); return Ok(claim); }
catch (ClaimNotFoundException) { return NotFound(); }           // not exceptional
```

**Refactoring:** `Try*` methods, nullable returns, or the Result pattern.

```csharp
if (!int.TryParse(input, out int id)) return BadRequest("Invalid id");

return await service.GetAsync(id) is { } claim ? Ok(claim) : NotFound();

Result<Claim> r = service.Approve(id, amount);
return r.Match<IActionResult>(c => Ok(c), e => Problem(e.Message, statusCode: 422));
```

Keep exceptions for broken invariants and infrastructure failures, and handle them centrally with `IExceptionHandler` (see the Error Handling page in the Web API section). **Pattern:** Result (see the Enterprise & Architectural Patterns page).

## 16. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Smells are hints; refactor when they cost you in change speed, bugs or testability.
- Most smells map to a principle: God class to SRP, service locator to DIP, shotgun surgery to OCP.
- Value objects (`Money`, `PolicyNumber`) remove primitive obsession and make wrong calls fail to compile.
- Behaviour belongs with the data it guards; anaemic models are fine for CRUD and DTOs.
- Abstractions should earn their place: add an interface at an I/O boundary or a real variation point.
- Patterns are a cost; apply them for a present force, not a hypothetical one.
- Use `TryParse`, nullable returns and Result for expected failures; exceptions for exceptional ones.

**Cheat sheet**

```csharp
// Primitive obsession -> value object
public readonly record struct Money(decimal Amount, string Currency);

// Long parameter list -> parameter object
public sealed record ClaimReportRequest(DateOnly From, DateOnly To) { public string? Hospital { get; init; } }

// Service locator -> constructor injection
public sealed class ClaimService(IClaimRepository repo, IEmailSender mail);

// Magic values -> enum / const / options
public enum ClaimStatus { Pending, Approved, Rejected, Settled }

// Shotgun surgery -> one class per variant, registered in DI
builder.Services.AddSingleton<INotificationChannel, WhatsAppChannel>();

// Exception control flow -> Try / Result
if (!int.TryParse(input, out var id)) return Results.BadRequest();
```

**Checklist**

- [ ] Name five smells and the principle that fixes each
- [ ] Split a God class by reason to change
- [ ] Move a rule from a service into the entity it protects
- [ ] Replace `IServiceProvider.GetService` calls with constructor injection
- [ ] Introduce `Money` and `PolicyNumber` value objects
- [ ] Replace a long parameter list with a parameter object record
- [ ] Remove a one-implementation interface that is not an I/O seam
- [ ] Replace try/catch parsing with `TryParse` and a Result
- [ ] Explain when an anaemic model is acceptable

**Interview questions (short answers)**

1. **Code smell vs anti-pattern?** A smell is a symptom that may indicate a problem; an anti-pattern is a recognised bad solution with known consequences.
2. **What is a God class?** A class with too many responsibilities and dependencies; fix by splitting along reasons to change.
3. **What is an anaemic domain model?** Entities with data but no behaviour, with all rules in services; fine for CRUD, a problem when invariants matter.
4. **Why is Service Locator an anti-pattern?** It hides dependencies, defers errors to run time and makes tests need a container.
5. **When is resolving from `IServiceProvider` acceptable?** In the composition root, factories and background services creating scopes.
6. **What is primitive obsession?** Using primitives for domain concepts; fix with value objects that validate and carry behaviour.
7. **How do you fix a long parameter list?** Parameter object, Builder, or split the method/class if it does too much.
8. **What is feature envy?** A method that uses another class's data more than its own; move it to that class.
9. **Shotgun surgery vs divergent change?** Shotgun: one change hits many classes. Divergent: one class changes for many reasons.
10. **What is pattern-itis?** Applying design patterns where they add complexity without solving a real problem.
11. **Is an interface for every class good practice?** No; add interfaces at I/O boundaries and real variation points, otherwise it is premature abstraction.
12. **Give an example of a leaky abstraction.** A repository returning `IQueryable<T>`, so callers write provider-specific query code.
13. **Why avoid exceptions for control flow?** They are slow, obscure intent, flood logs and blur the line between expected and unexpected failures.
14. **Is all duplication bad?** No; duplicated knowledge is bad. Code that looks similar but changes for different reasons can stay separate.
