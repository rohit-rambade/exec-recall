# Other Design Principles

SOLID is not the whole story. This page covers the other principles you hear in code reviews and interviews: DRY, KISS, YAGNI, Law of Demeter, composition over inheritance, separation of concerns, tell-don't-ask, fail fast and the principle of least astonishment, each with a short C# before/after, followed by a summary table and how they pull against each other.

## 1. DRY: Don't Repeat Yourself

> Every piece of knowledge must have a single, unambiguous, authoritative representation within a system. (Hunt and Thomas, *The Pragmatic Programmer*)

DRY is about **knowledge**, not about lines of code that look alike. If a business rule changes, you should need to change it in one place.

**Before:** the co-pay rule is copied into three places.

```csharp
public class ClaimController
{
    public decimal Preview(Claim c) => c.Amount - c.Amount * 0.10m;           // 10% co-pay
}
public class SettlementJob
{
    public decimal Settle(Claim c) => c.Amount * 0.9m;                         // same rule, different form
}
public class ClaimPdfExporter
{
    public string Line(Claim c) => $"Payable: {c.Amount - c.Amount / 10:N0}"; // and again
}
// Co-pay changes to 15%: three edits, one will be missed.
```

**After:** one authoritative place.

```csharp
public static class CoPayPolicy
{
    public const decimal Rate = 0.10m;
    public static decimal Payable(decimal claimed) => claimed * (1 - Rate);
}
// Everyone calls CoPayPolicy.Payable(c.Amount)
```

### The wrong abstraction

Sandi Metz: *"duplication is far cheaper than the wrong abstraction."* Two pieces of code that look the same today but change for **different reasons** are not duplicated knowledge. Merging them creates a shared helper that sprouts flags as each caller diverges.

```csharp
// Started as "remove duplication" between claim and order emails...
public static string BuildMessage(string name, decimal amount,
    bool isClaim, bool includeGst, bool isWhatsApp, bool hospitalCopy)   // flag soup
{
    var text = isClaim ? $"Claim for {name}" : $"Order for {name}";
    if (includeGst && !isClaim) amount *= 1.18m;
    if (isWhatsApp) text = text.Replace("for", "4");
    // ... every new caller adds another bool
    return $"{text}: {amount:N0}";
}
```

**Fix:** inline the abstraction back into each caller, then re-extract only what is genuinely shared. **Rule of three:** wait for the third real occurrence before abstracting.

## 2. KISS: Keep It Simple, Stupid

Choose the simplest design that solves today's problem clearly. Clever code costs more to read, debug and change.

**Before:**

```csharp
public static bool IsHighValue(Claim c) =>
    new[] { c }.Select(x => x.Amount)
               .Aggregate(false, (acc, amt) => acc | (amt.CompareTo(100_000m) >= 0));
```

**After:**

```csharp
public static bool IsHighValue(Claim c) => c.Amount >= 100_000m;
```

**Typical KISS violations:** a generic repository over EF Core that just wraps `DbSet`, a message bus between two classes in the same process, reflection where a `switch` expression would do, five layers for a CRUD endpoint.

## 3. YAGNI: You Aren't Gonna Need It

Do not build features or extension points until there is a real requirement. Speculative generality has a cost now (code, tests, complexity) for a benefit that usually never arrives.

**Before:**

```csharp
// "We might support multiple currencies, tenants and approval engines one day"
public interface IClaimApprovalEngineFactoryProvider<TTenant, TCurrency>
    where TTenant : ITenant where TCurrency : ICurrency { /* ... */ }

public class ClaimApprover
{
    public ApprovalResult Approve(Claim c, ApprovalOptions options, IPluginContext? plugins = null,
                                  CultureInfo? culture = null, bool dryRun = false) { /* ... */ }
}
```

**After:**

```csharp
public class ClaimApprover
{
    public ApprovalResult Approve(Claim c, decimal approvedAmount) { /* today's rule */ }
}
```

YAGNI does **not** mean "skip tests, logging, validation or security". Those are needed now. It also does not mean "write code that is hard to change"; clean, small code is what makes adding the feature later cheap.

## 4. Law of Demeter (Principle of Least Knowledge)

A method should talk only to its **immediate friends**: itself, its parameters, objects it creates, and its own fields. It should not reach through one object to get another and then call that.

**Before: a train wreck.**

```csharp
public class CourierService
{
    public string PickZone(Claim claim)
    {
        var city = claim.Policy.Patient.Address.City;     // knows the whole object graph
        return city == "Pune" ? "West" : "Other";
    }
}
// Breaks if Policy stops holding Patient, if Address moves, or if Patient is null.
```

**After:** ask the nearest object for what you need, or pass in only what you need.

```csharp
public class Claim
{
    public required Policy Policy { get; init; }
    public string PatientCity => Policy.HolderCity;       // Claim knows its Policy
}
public class Policy
{
    public required Patient Patient { get; init; }
    public string HolderCity => Patient.Address.City;     // Policy knows its Patient
}

public class CourierService
{
    public string PickZone(string city) => city == "Pune" ? "West" : "Other";   // needs only a city
}
// courier.PickZone(claim.PatientCity);
```

**Not a violation:** fluent APIs and LINQ (`claims.Where(...).Select(...).ToList()`) return the same kind of object or a new one built for chaining; you are not navigating someone else's internals. DTOs and records that are pure data are also usually fine to navigate.

## 5. Composition over Inheritance

Prefer building behaviour by **having** collaborators rather than **being** a subclass. Inheritance is a compile-time, all-or-nothing, tightly coupled relationship; composition can be swapped at runtime and combined freely.

**Before: class explosion.**

```csharp
public class Notifier { public virtual void Send(string msg) { } }
public class EmailNotifier : Notifier { }
public class SmsNotifier : Notifier { }
public class EmailWithRetryNotifier : EmailNotifier { }
public class SmsWithRetryNotifier : SmsNotifier { }
public class EmailWithRetryAndLoggingNotifier : EmailWithRetryNotifier { }
// channels x features = too many classes
```

**After: compose small pieces.**

```csharp
public interface INotificationChannel { Task SendAsync(string to, string msg); }
public class EmailChannel : INotificationChannel { public Task SendAsync(string to, string msg) => Task.CompletedTask; }
public class SmsChannel   : INotificationChannel { public Task SendAsync(string to, string msg) => Task.CompletedTask; }

public class RetryingChannel(INotificationChannel inner, int attempts = 3) : INotificationChannel
{
    public async Task SendAsync(string to, string msg)
    {
        for (var i = 1; ; i++)
        {
            try { await inner.SendAsync(to, msg); return; }
            catch when (i < attempts) { await Task.Delay(200 * i); }
        }
    }
}

INotificationChannel sms = new RetryingChannel(new SmsChannel());   // mix and match at runtime
```

**Use inheritance when** there is a true "is-a" relationship, the base class is designed for extension (template method, framework base classes like `ControllerBase`, `BackgroundService`), and LSP holds. See the Decorator and Strategy pages for composition-based patterns.

## 6. Separation of Concerns

Each part of the system handles one area of responsibility (UI, validation, business rules, persistence, logging). SRP is SoC applied at class level; layers and modules are SoC at system level.

**Before:** one endpoint does everything.

```csharp
app.MapPost("/claims", async (HttpRequest req, ClaimsDbContext db) =>
{
    var body = await new StreamReader(req.Body).ReadToEndAsync();
    var dto = JsonSerializer.Deserialize<ClaimDto>(body)!;               // parsing
    if (dto.Amount <= 0) return Results.BadRequest("Amount");            // validation
    var status = dto.Amount > 500_000 ? "Review" : "Pending";            // business rule
    db.Claims.Add(new Claim { /* map */ });                              // persistence
    await db.SaveChangesAsync();
    File.AppendAllText("audit.log", $"{DateTime.Now} claim {dto.PolicyNo}\n");   // auditing
    return Results.Ok();
});
```

**After:** each concern in its own place, endpoint only coordinates.

```csharp
app.MapPost("/claims", async (CreateClaimRequest req, IValidator<CreateClaimRequest> validator,
                              ClaimSubmissionService service, CancellationToken ct) =>
{
    var result = await validator.ValidateAsync(req, ct);                // validation
    if (!result.IsValid) return Results.ValidationProblem(result.ToDictionary());
    var id = await service.SubmitAsync(req, ct);                        // rules + persistence behind service
    return Results.Created($"/claims/{id}", new { id });
});
// Model binding handles JSON; auditing is a middleware or SaveChanges interceptor.
```

## 7. Tell, Don't Ask

Tell an object what to do; don't ask it for its data, make a decision outside it, and then set its data. Keeps behaviour next to the data it uses (encapsulation) and avoids anaemic models.

**Before: asking.**

```csharp
if (claim.Status == ClaimStatus.Pending && approved <= claim.Amount)
{
    claim.ApprovedAmount = approved;
    claim.Status = ClaimStatus.Approved;
}
// This logic gets copied wherever claims are approved, and anyone can set Status to anything.
```

**After: telling.**

```csharp
public class Claim
{
    public decimal Amount { get; init; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    public void Approve(decimal approved)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException($"Claim is {Status}");
        if (approved > Amount) throw new ArgumentOutOfRangeException(nameof(approved));
        ApprovedAmount = approved;
        Status = ClaimStatus.Approved;
    }
}
// claim.Approve(40_000);
```

Queries are still fine (`claim.Status` for display). The rule is about not making the object's decisions for it.

## 8. Fail Fast

Detect invalid state as early as possible and stop loudly, rather than carrying bad data forward where it fails later, far from the cause.

**Before:** silent defaults.

```csharp
public class PaymentGatewayClient
{
    private readonly string _apiKey;
    public PaymentGatewayClient(IConfiguration config) =>
        _apiKey = config["Payments:ApiKey"] ?? "";              // empty key accepted

    public decimal Refund(decimal amount) => amount < 0 ? 0 : amount;   // hides a bug
}
// Fails hours later at the first refund with a 401 from the gateway.
```

**After:** validate at the boundary and at startup.

```csharp
public class PaymentOptions
{
    [Required, MinLength(20)] public string ApiKey { get; set; } = "";
    [Range(1, 60)] public int TimeoutSeconds { get; set; } = 30;
}

builder.Services.AddOptions<PaymentOptions>()
    .BindConfiguration("Payments")
    .ValidateDataAnnotations()
    .ValidateOnStart();                                           // app refuses to start if misconfigured

public decimal Refund(decimal amount)
{
    ArgumentOutOfRangeException.ThrowIfNegativeOrZero(amount);    // .NET 8+ guard helpers
    return amount;
}
public void Process(Claim claim)
{
    ArgumentNullException.ThrowIfNull(claim);
}
```

**Related:** nullable reference types, `required` members and guard clauses are all fail-fast tools at compile time or construction time. Fail fast does not mean "crash the whole server on a bad request"; it means reject the bad request immediately with a clear error.

## 9. Principle of Least Astonishment (Least Surprise)

Code should behave the way its name, signature and context suggest. Surprising side effects cause bugs.

**Before:**

```csharp
public Claim GetClaim(int id)
{
    var claim = _db.Claims.Find(id)!;
    claim.LastViewedOn = DateTime.UtcNow;     // a "Get" that writes
    _db.SaveChanges();
    return claim;
}

public bool IsValid(Claim c)
{
    if (c.Amount > 1_000_000) c.Status = ClaimStatus.Rejected;   // a check that mutates
    return c.Amount > 0;
}

public decimal TotalAmount { get { RecalculateFromDatabase(); return _total; } }   // slow I/O in a getter
```

**After:**

```csharp
public Claim? FindClaim(int id) => _db.Claims.Find(id);           // pure read, nullable says "may be missing"
public void RecordView(int id) { /* explicit write */ }

public bool IsValid(Claim c) => c.Amount > 0;                    // no side effects
```

**Guidelines:** follow .NET naming conventions (`TryX` returns `bool` with an `out`, `XAsync` returns a `Task`, `GetX` does not mutate), keep `Equals`/`GetHashCode` consistent, don't throw from property getters, don't make `ToString()` call the database.

## 10. Summary Table

| Principle | One-line rule | Smell it fixes | Typical C# fix |
| --- | --- | --- | --- |
| DRY | One authoritative place per piece of knowledge | Same rule edited in many places | Extract method/class, constants, shared policy |
| KISS | Simplest thing that clearly works | Clever, over-engineered code | Plain conditionals, fewer layers |
| YAGNI | Don't build it until it's needed | Speculative options, unused hooks | Delete; add later when required |
| Law of Demeter | Talk only to immediate friends | `a.B.C.D.Method()` train wrecks | Delegate via nearest object, pass only needed data |
| Composition over inheritance | "Has-a" before "is-a" | Deep or exploding class hierarchies | Interfaces + injected collaborators, Decorator, Strategy |
| Separation of concerns | One area of responsibility per part | God endpoints/classes | Layers, services, middleware, validators |
| Tell, don't ask | Put behaviour with the data | Anaemic models, logic outside entities | Domain methods (`claim.Approve()`), private setters |
| Fail fast | Detect errors early and loudly | Silent defaults, late mysterious failures | Guard clauses, `ValidateOnStart`, NRT, `required` |
| Least astonishment | Behave as the name suggests | Hidden side effects | Honest names, CQS, .NET conventions |

## 11. How They Trade Off

Principles are heuristics, not laws. Several pull against each other; the skill is in balancing them.

| Tension | What goes wrong | Balance |
| --- | --- | --- |
| **DRY vs KISS** | Aggressive de-duplication creates generic helpers with flags | Deduplicate knowledge, not coincidental lookalikes; rule of three |
| **DRY vs decoupling** | A shared library between two services couples their release cycles | Some duplication across bounded contexts/microservices is healthy |
| **YAGNI vs Open/Closed** | Adding extension points "just in case" vs refusing all abstraction | Add the seam when the second variant actually arrives |
| **KISS vs DIP** | An interface for every class adds indirection | Abstract external/volatile dependencies; keep simple internals concrete |
| **Law of Demeter vs KISS** | Wrapper methods everywhere (`claim.GetPatientCityZipCode()`) | Apply to behaviour-rich objects, relax for plain DTOs/records |
| **Tell-don't-ask vs SoC** | Entity grows to send emails and write files | Entity enforces its invariants; side effects stay in services |
| **Fail fast vs resilience** | Crashing on a transient network blip | Fail fast on programmer/config errors; retry transient faults (Polly) |
| **Composition vs simplicity** | Ten tiny decorators where one class would do | Use inheritance for genuine, shallow "is-a" with framework base classes |

**Rule of thumb for reviews:** if applying a principle makes the code harder to understand for the next developer, you have probably over-applied it.

## 12. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- DRY is about knowledge and reasons to change, not identical-looking text.
- The wrong abstraction is more expensive than duplication; undo it by inlining.
- KISS and YAGNI keep code small; small code is what makes future change cheap.
- Law of Demeter: avoid reaching through object graphs; fluent APIs and LINQ are not violations.
- Prefer composition for combining behaviours; keep inheritance for true, shallow "is-a" hierarchies.
- Separation of concerns at system level, SRP at class level.
- Tell, don't ask moves rules into the object that owns the data and protects invariants.
- Fail fast on invalid input and configuration (`ValidateOnStart`, guard clauses, NRT, `required`).
- Least astonishment: names and signatures must match behaviour; no hidden side effects.
- Principles conflict; judge by readability and cost of change.

**Cheat sheet**

```csharp
// DRY: one place for the rule
public static decimal Payable(decimal claimed) => claimed * (1 - CoPayPolicy.Rate);

// KISS
bool isHighValue = claim.Amount >= 100_000m;

// Law of Demeter: expose what callers need
public string PatientCity => Policy.HolderCity;

// Composition over inheritance
INotificationChannel ch = new RetryingChannel(new SmsChannel());

// Tell, don't ask
claim.Approve(40_000);

// Fail fast
ArgumentNullException.ThrowIfNull(claim);
ArgumentOutOfRangeException.ThrowIfNegativeOrZero(amount);
services.AddOptions<PaymentOptions>().BindConfiguration("Payments").ValidateDataAnnotations().ValidateOnStart();

// Least astonishment: honest names
public Claim? FindClaim(int id);                         // may return null
public bool TryGetClaim(int id, out Claim? claim);      // .NET Try pattern
```

**Checklist**

- [ ] Explain DRY as "knowledge", and give an example of the wrong abstraction
- [ ] Apply the rule of three before extracting a shared helper
- [ ] Spot and fix a Law of Demeter train wreck
- [ ] Refactor an inheritance explosion into composition
- [ ] Move an "ask then set" block into a domain method
- [ ] Add `ValidateOnStart` and guard clauses for fail fast
- [ ] Rename a method whose behaviour surprises callers
- [ ] Name three pairs of principles that conflict and how to balance them

**Interview questions (short answers)**

1. **What does DRY really mean?** Each piece of knowledge or business rule has one authoritative representation; it is not about removing all similar-looking code.
2. **What is "the wrong abstraction"?** A shared abstraction forced over code that changes for different reasons, which grows flags and conditionals; duplication would have been cheaper.
3. **What is the rule of three?** Tolerate duplication twice; extract an abstraction on the third occurrence when the shared shape is clear.
4. **KISS vs YAGNI?** KISS: solve the current problem simply. YAGNI: don't solve problems you don't have yet.
5. **Does YAGNI mean skipping tests or validation?** No; those are present needs. It targets speculative features and extension points.
6. **What is the Law of Demeter?** A method should call only methods of itself, its parameters, objects it creates and its fields, not objects reached through them.
7. **Is LINQ method chaining a Demeter violation?** No; it is a fluent API operating on the same abstraction, not navigation of another object's internals.
8. **Why prefer composition over inheritance?** Looser coupling, runtime flexibility, no class explosion, and no fragile base class problem.
9. **When is inheritance still right?** True "is-a" with LSP holding, shallow hierarchies, and base classes designed for extension like `BackgroundService`.
10. **SoC vs SRP?** SoC is the general idea of splitting by responsibility at any level; SRP applies it to a single class or module (one reason to change).
11. **What is tell, don't ask?** Instead of reading an object's state and deciding for it, call a method that lets it decide and change its own state.
12. **What does fail fast mean in ASP.NET Core?** Validate options at startup (`ValidateOnStart`), guard arguments, and reject invalid requests immediately with clear errors.
13. **What is the principle of least astonishment?** Components should behave as their names and conventions suggest, without surprising side effects.
14. **Give an example of two principles conflicting.** DRY vs decoupling: sharing a library between microservices removes duplication but couples deployments.
