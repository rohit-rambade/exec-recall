# SOLID: Single Responsibility Principle

The "S" in SOLID: a class should have one reason to change. This page defines it properly (one actor, not one method), refactors a bloated `ClaimService` step by step, and covers how to spot violations, SRP at different levels and the danger of over-splitting.

## 1. Definition

> A module should have one, and only one, reason to change. (Robert C. Martin)

Martin later sharpened it:

> A module should be responsible to one, and only one, **actor**.

An **actor** is a group of people (or a system) who ask for changes: the claims team, finance, compliance, the ops team, the UI designers. If two different actors can ask you to change the same class for unrelated reasons, the class has two responsibilities.

**What SRP does NOT mean**

- Not "a class should do only one thing" in the sense of one method. A `Claim` entity with `Approve`, `Reject` and `Settle` has one responsibility: enforcing claim lifecycle rules.
- Not "one class per function". That's over-splitting (section 7).
- Not only about classes. It applies to methods, modules, projects and services.

**Analogy:** a Swiss Army knife does many things but is poor at each and you can't replace the blade without replacing the whole knife. A kitchen has a separate knife, peeler and tin opener: when the peeler breaks, you replace only the peeler.

**Why it matters**

| Benefit | How SRP gives it |
| --- | --- |
| Safer changes | A change for finance can't break the email template |
| Easier tests | Each class has a small surface and few dependencies |
| Readability | Class name tells you what's inside |
| Fewer merge conflicts | Different teams edit different files |
| Reuse | `PayoutCalculator` can be used by the claims API and a batch job |

## 2. The Problem: a Bloated ClaimService

A typical "service" that grew over two years. It validates, calculates the payout, saves to SQL, emails the patient and writes an audit log.

```csharp
namespace Claims.Before;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; set; }
    public string PolicyNo { get; set; } = "";
    public string PatientName { get; set; } = "";
    public string PatientEmail { get; set; } = "";
    public string HospitalName { get; set; } = "";
    public decimal Amount { get; set; }
    public decimal ApprovedAmount { get; set; }
    public ClaimStatus Status { get; set; }
}

public class ClaimService
{
    private const string ConnStr = "Server=.;Database=Claims;Trusted_Connection=True";

    public void Process(Claim claim)
    {
        // 1. Validation (changes when the claims team changes rules)
        if (string.IsNullOrWhiteSpace(claim.PolicyNo) || !claim.PolicyNo.StartsWith("POL-"))
            throw new ArgumentException("Invalid policy number");
        if (claim.Amount <= 0 || claim.Amount > 1_000_000)
            throw new ArgumentException("Invalid amount");
        if (string.IsNullOrWhiteSpace(claim.HospitalName))
            throw new ArgumentException("Hospital required");

        // 2. Payout calculation (changes when finance changes the formula)
        decimal deductible = 5_000;
        decimal coPayPercent = claim.HospitalName == "City Care" ? 0m : 0.10m;  // network hospital
        var payout = (claim.Amount - deductible) * (1 - coPayPercent);
        claim.ApprovedAmount = Math.Max(0, Math.Round(payout, 0));
        claim.Status = claim.ApprovedAmount > 0 ? ClaimStatus.Approved : ClaimStatus.Rejected;

        // 3. Persistence (changes when the DBA changes the schema or we move to EF Core)
        using (var conn = new SqlConnection(ConnStr))
        {
            conn.Open();
            var cmd = new SqlCommand(
                "UPDATE Claims SET ApprovedAmount=@a, Status=@s WHERE ClaimId=@id", conn);
            cmd.Parameters.AddWithValue("@a", claim.ApprovedAmount);
            cmd.Parameters.AddWithValue("@s", claim.Status.ToString());
            cmd.Parameters.AddWithValue("@id", claim.ClaimId);
            cmd.ExecuteNonQuery();
        }

        // 4. Notification (changes when marketing rewrites the email or adds SMS)
        var smtp = new SmtpClient("smtp.example.com");
        smtp.Send("claims@example.com", claim.PatientEmail,
            $"Claim {claim.ClaimId} {claim.Status}",
            $"Dear {claim.PatientName}, your claim is {claim.Status}. Amount: {claim.ApprovedAmount:N0}");

        // 5. Audit log (changes when compliance changes the log format)
        File.AppendAllText("audit.log",
            $"{DateTime.Now:O}|{claim.ClaimId}|{claim.Status}|{claim.ApprovedAmount}{Environment.NewLine}");
    }
}
```

**Count the actors:** claims team (validation), finance (payout), DBA/platform (persistence), marketing/customer comms (notification), compliance (audit). **Five reasons to change in one method.**

**Concrete pain**

- To unit test the payout formula you need a SQL Server, an SMTP server and a writable disk.
- Finance changes the deductible; the PR touches the same file as marketing's new email wording. Merge conflict.
- Adding SMS means editing a method that also contains SQL.
- A typo in the email code can stop claims being saved (the SMTP call throws after the update but before the audit; ordering bugs creep in).
- The batch settlement job needs the payout formula but can't reuse it without dragging in SMTP and SQL.

## 3. Refactoring Step by Step

Work in small steps with tests passing after each one.

### Step 1: name the responsibilities

```text
Process(claim)
 ├─ Validate         -> ClaimValidator           (actor: claims team)
 ├─ Calculate payout -> PayoutCalculator         (actor: finance)
 ├─ Save             -> IClaimRepository         (actor: platform/DBA)
 ├─ Notify           -> IClaimNotifier           (actor: customer comms)
 └─ Audit            -> IAuditLog                (actor: compliance)
```

### Step 2: extract methods inside the class first

A safe, mechanical first move. Nothing changes for callers.

```csharp
public void Process(Claim claim)
{
    Validate(claim);
    CalculatePayout(claim);
    Save(claim);
    Notify(claim);
    Audit(claim);
}
private void Validate(Claim claim) { /* moved code */ }
private void CalculatePayout(Claim claim) { /* moved code */ }
// ...
```

`Process` now reads like a story. The responsibilities are visible but still live in one class.

### Step 3: move each responsibility into its own class

```csharp
namespace Claims;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public sealed class Claim
{
    public required int ClaimId { get; init; }
    public required string PolicyNo { get; init; }
    public required string PatientName { get; init; }
    public required string PatientEmail { get; init; }
    public required string HospitalName { get; init; }
    public required decimal Amount { get; init; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    // The entity owns its own state transitions (encapsulation, still one responsibility)
    public void Decide(decimal approvedAmount)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException("Already decided.");
        ApprovedAmount = approvedAmount;
        Status = approvedAmount > 0 ? ClaimStatus.Approved : ClaimStatus.Rejected;
    }
}

// Validation: claims team
public sealed record ValidationResult(bool IsValid, IReadOnlyList<string> Errors)
{
    public static readonly ValidationResult Ok = new(true, []);
}

public sealed class ClaimValidator
{
    public ValidationResult Validate(Claim c)
    {
        List<string> errors = [];
        if (!c.PolicyNo.StartsWith("POL-")) errors.Add("Invalid policy number");
        if (c.Amount is <= 0 or > 1_000_000) errors.Add("Invalid amount");
        if (string.IsNullOrWhiteSpace(c.HospitalName)) errors.Add("Hospital required");
        return errors.Count == 0 ? ValidationResult.Ok : new(false, errors);
    }
}

// Payout: finance
public sealed class PayoutCalculator(IReadOnlySet<string> networkHospitals)
{
    public const decimal Deductible = 5_000m;
    public const decimal NonNetworkCoPay = 0.10m;

    public decimal Calculate(Claim c)
    {
        var coPay = networkHospitals.Contains(c.HospitalName) ? 0m : NonNetworkCoPay;
        var payout = (c.Amount - Deductible) * (1 - coPay);
        return Math.Max(0, Math.Round(payout, 0));
    }
}

// Persistence: platform
public interface IClaimRepository
{
    Task SaveAsync(Claim claim, CancellationToken ct = default);
}

// Notification: customer comms
public interface IClaimNotifier
{
    Task ClaimDecidedAsync(Claim claim, CancellationToken ct = default);
}

// Audit: compliance
public interface IAuditLog
{
    Task WriteAsync(string action, int claimId, string details, CancellationToken ct = default);
}
```

### Step 4: the original service becomes a thin coordinator

Its single responsibility is now **orchestrating the "process a claim" use case**. It knows the order of steps, nothing about SQL, SMTP or formulas.

```csharp
public sealed class ClaimProcessingService(
    ClaimValidator validator,
    PayoutCalculator calculator,
    IClaimRepository repository,
    IClaimNotifier notifier,
    IAuditLog audit)
{
    public async Task<ValidationResult> ProcessAsync(Claim claim, CancellationToken ct = default)
    {
        var result = validator.Validate(claim);
        if (!result.IsValid) return result;

        claim.Decide(calculator.Calculate(claim));

        await repository.SaveAsync(claim, ct);
        await audit.WriteAsync("ClaimDecided", claim.ClaimId, $"{claim.Status} {claim.ApprovedAmount}", ct);
        await notifier.ClaimDecidedAsync(claim, ct);
        return result;
    }
}
```

### Step 5: simple implementations and a run

```csharp
public sealed class InMemoryClaimRepository : IClaimRepository
{
    private readonly Dictionary<int, Claim> _store = [];
    public Task SaveAsync(Claim claim, CancellationToken ct = default)
    {
        _store[claim.ClaimId] = claim;
        Console.WriteLine($"Saved claim {claim.ClaimId}");
        return Task.CompletedTask;
    }
}

public sealed class ConsoleClaimNotifier : IClaimNotifier
{
    public Task ClaimDecidedAsync(Claim c, CancellationToken ct = default)
    {
        Console.WriteLine($"Email to {c.PatientEmail}: claim {c.ClaimId} {c.Status}, {c.ApprovedAmount:N0}");
        return Task.CompletedTask;
    }
}

public sealed class ConsoleAuditLog : IAuditLog
{
    public Task WriteAsync(string action, int id, string details, CancellationToken ct = default)
    {
        Console.WriteLine($"AUDIT|{action}|{id}|{details}");
        return Task.CompletedTask;
    }
}

// Program.cs
var service = new ClaimProcessingService(
    new ClaimValidator(),
    new PayoutCalculator(new HashSet<string> { "City Care" }),
    new InMemoryClaimRepository(),
    new ConsoleClaimNotifier(),
    new ConsoleAuditLog());

var claim = new Claim
{
    ClaimId = 1001, PolicyNo = "POL-778", PatientName = "Ravi Kumar",
    PatientEmail = "ravi@example.com", HospitalName = "City Care", Amount = 45_000
};

await service.ProcessAsync(claim);
```

```text
Saved claim 1001
AUDIT|ClaimDecided|1001|Approved 40000
Email to ravi@example.com: claim 1001 Approved, 40,000
```

### Step 6: wire into ASP.NET Core

```csharp
builder.Services.AddSingleton<ClaimValidator>();
builder.Services.AddSingleton(new PayoutCalculator(new HashSet<string> { "City Care", "Sunrise" }));
builder.Services.AddScoped<IClaimRepository, EfClaimRepository>();
builder.Services.AddScoped<IClaimNotifier, EmailClaimNotifier>();
builder.Services.AddScoped<IAuditLog, SqlAuditLog>();
builder.Services.AddScoped<ClaimProcessingService>();
```

### What we gained

| Change request | Before | After |
| --- | --- | --- |
| Finance: deductible 5,000 to 7,500 | Edit `ClaimService.Process` | Edit `PayoutCalculator` only |
| Comms: add SMS | Edit `Process`, add SMS code next to SQL | New `SmsClaimNotifier` or a composite notifier |
| Platform: move to EF Core | Edit `Process` | New `EfClaimRepository` |
| Compliance: audit to a table | Edit `Process` | New `SqlAuditLog` |
| Unit test the payout | Needs DB + SMTP | `new PayoutCalculator(...).Calculate(claim)` |

```csharp
[Fact]
public void Network_hospital_pays_amount_minus_deductible()
{
    var calc = new PayoutCalculator(new HashSet<string> { "City Care" });
    var claim = new Claim { ClaimId = 1, PolicyNo = "POL-1", PatientName = "R", PatientEmail = "r@x",
                            HospitalName = "City Care", Amount = 45_000 };
    Assert.Equal(40_000m, calc.Calculate(claim));
}
```

## 4. How to Spot SRP Violations

**Smells in the code**

- The class name contains **"And"**, **"Manager"**, **"Processor"**, **"Helper"** or **"Utils"** and nobody can say what it doesn't do.
- The class is long (hundreds of lines) or has many `private` methods that group into clusters.
- It has many constructor dependencies (7+ is a warning; it often means several responsibilities).
- `using` directives span unrelated areas: `System.Data.SqlClient`, `System.Net.Mail`, `System.IO`, `System.Text.Json` in one file.
- Fields split into groups that different methods use (low cohesion).
- Unit tests need many mocks to test one behaviour.
- Comments mark sections: `// --- validation ---`, `// --- email ---`.

**Smells in the process**

- Unrelated features keep producing merge conflicts in the same file.
- Change requests from different departments touch the same class.
- A bug fix in one area breaks something unrelated.

**The describe-it test:** describe the class in one sentence without "and" or "or". "It calculates the payout for a claim" passes. "It validates claims and calculates payouts and sends emails" fails.

## 5. SRP and Cohesion

SRP is cohesion seen from the change side. A **highly cohesive** class has members that all work on the same data for the same purpose, so they all change for the same reason.

```csharp
// Low cohesion: two clusters that never touch each other's fields
public class PatientService
{
    private readonly IPatientRepository _patients;      // used by GetPatient, UpdateAddress
    private readonly IPdfRenderer _pdf;                 // used by RenderDischargeSummary
    private readonly ISmsGateway _sms;                  // used by SendReminder

    public Patient GetPatient(int id) => _patients.Get(id);
    public void UpdateAddress(int id, string address) { /* uses _patients */ }
    public byte[] RenderDischargeSummary(int id) { /* uses _pdf */ return []; }
    public void SendReminder(int id) { /* uses _sms */ }
}
// Split: PatientService (patients), DischargeSummaryRenderer (pdf), AppointmentReminder (sms)
```

**Rule of thumb:** draw lines from each method to the fields it uses. If you get separate islands, each island is a class.

## 6. SRP at Method, Class and Module Level

SRP is fractal: the same idea applies at every scale.

| Level | One responsibility looks like | Violation looks like |
| --- | --- | --- |
| **Method** | Does one thing at one level of abstraction | Validates, queries, formats and logs inside one 80-line method |
| **Class** | One actor, one reason to change | `ClaimService` with SQL + SMTP + payout |
| **Module/project** | One bounded area of the business | `Common` project referenced by everything, containing everything |
| **Service** | One business capability (claims, billing) | A "core" microservice that every team deploys |

**Method level example**

```csharp
// Mixed levels of abstraction
public async Task<IResult> Submit(ClaimRequest req)
{
    if (req.Amount <= 0) return Results.BadRequest();
    var entity = new ClaimEntity { /* 15 property assignments */ };
    _db.Claims.Add(entity);
    await _db.SaveChangesAsync();
    var html = $"<h1>Claim {entity.Id}</h1><p>...</p>";
    await _mail.SendAsync(req.Email, html);
    return Results.Created($"/claims/{entity.Id}", entity.Id);
}

// One level of abstraction: the endpoint delegates
public async Task<IResult> Submit(ClaimRequest req, SubmitClaimHandler handler)
{
    var result = await handler.HandleAsync(req);
    return result.IsValid ? Results.Created($"/claims/{result.ClaimId}", result.ClaimId)
                          : Results.ValidationProblem(result.Errors);
}
```

**Module level:** in a Clean Architecture solution, `Claims.Domain` (rules), `Claims.Application` (use cases), `Claims.Infrastructure` (EF Core, SMTP) and `Claims.Api` (HTTP) each change for a different reason.

## 7. Over-Splitting Pitfalls

SRP taken too far produces "ravioli code": hundreds of tiny classes, each trivial, with the real logic impossible to follow.

```csharp
// Over-split: three classes and three interfaces for one line of logic
public interface IPolicyNumberPrefixProvider { string Prefix { get; } }
public interface IPolicyNumberPrefixChecker { bool HasPrefix(string p); }
public interface IPolicyNumberValidator { bool IsValid(string p); }
// ...plus three implementations and three DI registrations
```

**Signs you have gone too far**

- Classes with one method of one line, used in exactly one place.
- An interface for every class, with one implementation and no test that needs a fake.
- To understand one feature you open fifteen files.
- Names like `ClaimAmountGreaterThanZeroChecker`.
- Changing one business rule still requires editing five classes (the responsibility was split across them; cohesion went *down*).

**Balance**

- Split by **reason to change (actor)**, not by number of lines or verbs.
- Things that always change together belong together, even if they're different "steps".
- A private method is often enough; promote it to a class when it needs its own tests, its own dependencies or reuse.
- Keep the domain entity rich: `Claim.Approve()` belongs on `Claim`, not in a `ClaimApprover` class.

| Too little SRP | Balanced | Too much SRP |
| --- | --- | --- |
| God class | Classes aligned with actors | Ravioli code |
| Every change risky | Changes stay local | Every change touches many files |
| Hard to test | Easy to test | Tests mostly test wiring |

**Patterns that help apply SRP:** Facade (one simple entry point over many focused classes), Command/handler (one class per use case), Builder (separate construction from the object), Decorator (logging/caching/retry kept out of the core class), Observer/domain events (side effects like email and audit handled by subscribers instead of the core service).

## 8. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- SRP: a class should have one reason to change, meaning it serves one actor.
- It's about reasons to change, not about having one method.
- God classes mix validation, calculation, persistence, notification and logging; split them by actor.
- Refactor in steps: name responsibilities, extract methods, extract classes, leave a thin coordinator.
- The coordinator's single responsibility is orchestration of the use case.
- Violations show up as "And/Manager/Utils" names, many dependencies, unrelated `using`s, low cohesion and merge conflicts.
- SRP applies at method, class, module and service level.
- Don't over-split: things that change together stay together.

**Cheat sheet**

```csharp
// Before: one class, five actors
public class ClaimService { public void Process(Claim c) { /* validate, calc, SQL, SMTP, file log */ } }

// After: one actor per class
public sealed class ClaimValidator { public ValidationResult Validate(Claim c) => /* rules */ ValidationResult.Ok; }
public sealed class PayoutCalculator { public decimal Calculate(Claim c) => /* formula */ 0; }
public interface IClaimRepository { Task SaveAsync(Claim c, CancellationToken ct = default); }
public interface IClaimNotifier  { Task ClaimDecidedAsync(Claim c, CancellationToken ct = default); }
public interface IAuditLog       { Task WriteAsync(string action, int id, string details, CancellationToken ct = default); }

// Thin coordinator: orchestration only
public sealed class ClaimProcessingService(ClaimValidator v, PayoutCalculator calc,
    IClaimRepository repo, IClaimNotifier notify, IAuditLog audit)
{
    public async Task ProcessAsync(Claim c)
    {
        if (!v.Validate(c).IsValid) return;
        c.Decide(calc.Calculate(c));
        await repo.SaveAsync(c); await audit.WriteAsync("Decided", c.ClaimId, ""); await notify.ClaimDecidedAsync(c);
    }
}
```

**Checklist**

- [ ] Define SRP using the word "actor"
- [ ] Explain why "one method per class" is a misreading
- [ ] List the five responsibilities in the bloated `ClaimService` and the actor for each
- [ ] Refactor a god class in steps: extract method, extract class, coordinator
- [ ] Unit test the payout calculation without a database
- [ ] Name six code smells that signal an SRP violation
- [ ] Relate SRP to cohesion with the methods-to-fields test
- [ ] Give an SRP example at method and at module level
- [ ] Recognise over-splitting and explain how to avoid it

**Interview questions (short answers)**

1. **What is the Single Responsibility Principle?** A class should have only one reason to change; it should be responsible to one actor.
2. **What is a "reason to change"?** A source of change requests: a stakeholder group such as finance, compliance or the DBA team.
3. **Does SRP mean a class should have only one method?** No. A class can have many methods as long as they serve the same responsibility.
4. **How do you identify an SRP violation?** Vague names (Manager, Utils), many dependencies, unrelated imports, low cohesion, many mocks in tests, and changes from different teams hitting the same file.
5. **How do you refactor a god class?** Identify responsibilities, extract methods, move them into focused classes behind interfaces where needed, and leave a thin coordinator.
6. **Isn't the coordinator service still doing many things?** No; it orchestrates. Its one responsibility is the workflow order, not the details of each step.
7. **How does SRP relate to cohesion?** A class with one responsibility is highly cohesive: its members all work towards the same purpose.
8. **How does SRP help testing?** Small classes have few dependencies, so tests need few or no mocks and target one behaviour.
9. **Can you violate SRP by splitting too much?** Yes; scattering one responsibility over many tiny classes lowers cohesion and makes changes touch many files.
10. **Does SRP apply to methods?** Yes; a method should do one thing at one level of abstraction.
11. **Where does logging belong if not in every class?** In cross-cutting mechanisms: decorators, middleware, filters or `ILogger` injected where genuinely part of the behaviour.
12. **Should `Claim.Approve()` be on the entity or in a separate service?** On the entity if it only enforces the claim's own state rules; that's the entity's responsibility.
13. **Which patterns support SRP?** Facade, Command/handler, Decorator, Builder and Observer/domain events.
14. **SRP vs Separation of Concerns?** Closely related: SoC separates technical concerns (UI, data, logic); SRP focuses on separating by who requests changes.
