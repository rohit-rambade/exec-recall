# Choosing the Right Pattern

Knowing 23 patterns is less useful than knowing which one a problem calls for. This page gives a problem-to-pattern decision table, a cheat map of the three families, side-by-side comparisons of the pairs people confuse, and a full end-to-end refactor of a messy `ClaimProcessor` into a clean, pattern-based design.

## 1. Start From the Problem, Not the Pattern

Before picking a pattern, name the **force** you are fighting:

- **Variation:** "this behaviour differs by type, customer, country, configuration" (Strategy, State, Factory, polymorphism).
- **Change:** "every new feature edits the same class" (Open/Closed: Strategy, Decorator, Observer, Chain of Responsibility).
- **Coupling:** "this class knows too much about that one" (DIP, Adapter, Facade, Mediator, Observer).
- **Construction complexity:** "creating this object is hard or expensive" (Builder, Factory, Prototype, Singleton lifetime).
- **Cross-cutting concerns:** "logging, caching, retries everywhere" (Decorator, Proxy, middleware chain).
- **Structure:** "this is a tree" (Composite, Visitor, Iterator, Interpreter).

If you cannot name a force that exists today, you do not need a pattern yet (YAGNI). A plain method, a `switch` expression or a lambda is often the right answer.

## 2. Problem to Pattern Decision Table

| # | "I have..." / "I need..." | Consider | Notes |
| --- | --- | --- | --- |
| 1 | A growing `switch` on a type code that selects an algorithm | Strategy, polymorphism | One class per case, chosen by a factory or DI |
| 2 | A growing `switch` on the object's current status | State | Each state class owns its allowed transitions |
| 3 | `new ConcreteThing()` scattered across business code | Factory Method, DI | Centralise creation; depend on interfaces |
| 4 | Families of objects that must match (PDF header + PDF table) | Abstract Factory | One factory per family |
| 5 | Constructors with many optional parameters | Builder, parameter object | Fluent steps, validate in `Build()` |
| 6 | Creating an object is expensive; I need many similar ones | Prototype | Clone a configured template, records `with` |
| 7 | Exactly one shared instance (cache, config, clock) | Singleton via DI lifetime | Avoid static `Instance` |
| 8 | A third-party/legacy API with the wrong interface | Adapter | Wrap it behind your own interface |
| 9 | A complicated subsystem callers keep misusing | Facade | One simple entry point |
| 10 | Two dimensions that vary independently (report type x output format) | Bridge | Avoid class explosion `PdfSalesReport`, `CsvSalesReport`... |
| 11 | A tree of parts and wholes treated uniformly | Composite | Departments, menus, bundles |
| 12 | Add logging, caching or retries without touching a class | Decorator | Same interface, wrap and delegate |
| 13 | Control access: lazy load, remote call, permission check | Proxy | Same interface, manages the real object |
| 14 | Thousands of objects sharing the same immutable data | Flyweight | Share intrinsic state, pass extrinsic state |
| 15 | Several objects must react when something happens | Observer, domain events | Publisher does not know subscribers |
| 16 | Undo/redo, queue or log user actions | Command (+ Memento) | Requests as objects |
| 17 | A request goes through checks; any check may stop it | Chain of Responsibility | Validation, approvals, middleware |
| 18 | Same algorithm skeleton, steps vary by subclass | Template Method | Or Strategy if you prefer composition |
| 19 | Many objects talk to each other in a tangled web | Mediator | Central coordinator |
| 20 | Traverse a custom collection without exposing internals | Iterator (`IEnumerable<T>`, `yield`) | Lazy, composable |
| 21 | Save and restore an object's state without breaking encapsulation | Memento | Snapshots, drafts |
| 22 | New operations over a stable set of node types | Visitor | Or pattern-matching `switch` |
| 23 | Business users write rules as text | Interpreter or a library | Parse once, evaluate many |
| 24 | Data access I want to test without a database | Repository (+ Unit of Work) | `DbContext` already is a UoW |
| 25 | The same filter rule reused in queries and checks | Specification | Produce `Expression<Func<T,bool>>` |
| 26 | Expected failures returned as values, not exceptions | Result | Map to HTTP status at the edge |
| 27 | `if (x != null)` before every call to an optional dependency | Null Object | `NullLogger<T>` |
| 28 | Reads and writes have very different needs | CQRS | Commands via domain, queries to DTOs |
| 29 | Save to DB and publish a message reliably | Outbox | Same transaction, background publisher |
| 30 | A sequence of processing steps, all of which run | Pipes and Filters | Import, ETL, document processing |
| 31 | Configuration values read as strings everywhere | Options pattern | Typed, validated, injected |
| 32 | Pluggable modules discovered at run time | Strategy + Factory, plugin registry | `IEnumerable<IExporter>` from DI |
| 33 | Retry, timeout and circuit breaker for remote calls | Decorator / `DelegatingHandler` | Polly resilience pipeline |
| 34 | Notify the UI when a model changes | Observer (`INotifyPropertyChanged`) | MVVM |

## 3. Cheat Map of the Three Families

```text
CREATIONAL  - how objects are created
  Singleton ........ one instance (use DI lifetime)
  Factory Method ... subclass/method decides which class to create
  Abstract Factory . create families of related objects
  Builder .......... step-by-step construction of a complex object
  Prototype ........ copy an existing object

STRUCTURAL  - how objects are composed
  Adapter .......... convert one interface to another
  Bridge ........... split abstraction from implementation (two hierarchies)
  Composite ........ tree; treat leaf and group the same
  Decorator ........ add behaviour by wrapping (same interface)
  Facade ........... simple front for a subsystem
  Flyweight ........ share common state among many objects
  Proxy ............ stand-in controlling access (same interface)

BEHAVIOURAL - how objects interact and share responsibility
  Strategy ......... interchangeable algorithms
  State ............ behaviour changes with internal state
  Observer ......... one-to-many notification
  Command .......... request as an object (undo, queue)
  Chain of Resp. ... pass a request along handlers
  Template Method .. fixed skeleton, overridable steps
  Mediator ......... central hub for object communication
  Iterator ......... sequential access to a collection
  Memento .......... capture and restore state
  Visitor .......... new operations over an object structure
  Interpreter ...... evaluate a small language
```

**Memory hooks:** creational = "new", structural = "wrap or combine", behavioural = "who does what, and when".

## 4. Confusing Pairs Compared

**Strategy vs State**

| | Strategy | State |
| --- | --- | --- |
| Who picks the object | The client/configuration | The context itself, as it moves between states |
| Do objects know each other | No; strategies are independent | Often yes; a state decides the next state |
| Changes over the object's life | Rarely | Constantly |
| Example | `IApprovalRule` per insurer | `PendingState` -> `ApprovedState` -> `SettledState` |

Same structure (interface + implementations held by a context), different intent.

**Decorator vs Proxy**

| | Decorator | Proxy |
| --- | --- | --- |
| Purpose | Add behaviour | Control access |
| Stacking | Designed to stack many | Usually one |
| Who creates the real object | Client passes it in | Proxy often creates/manages it (lazy, remote) |
| Example | `CachingClaimRepository` | EF lazy-loading proxy, gRPC client stub |

**Adapter vs Facade**

| | Adapter | Facade |
| --- | --- | --- |
| Problem | Interface mismatch | Too much complexity |
| Interface | Matches an *existing* target interface | Defines a *new, simpler* interface |
| Wraps | Usually one object | A whole subsystem |
| Example | `LegacySoapPaymentAdapter : IPaymentGateway` | `ClaimSettlementFacade.SettleAsync(id)` |

**Factory Method vs Abstract Factory**

| | Factory Method | Abstract Factory |
| --- | --- | --- |
| Creates | One product | A family of related products |
| Mechanism | A method (often overridden in a subclass) | An object with several create methods |
| Example | `CreateNotifier(channel)` | `IReportFactory { CreateHeader(); CreateTable(); CreateFooter(); }` |

**Mediator vs Observer**

| | Mediator | Observer |
| --- | --- | --- |
| Shape | Many-to-many via a hub | One-to-many broadcast |
| Who knows whom | Colleagues know the mediator; mediator knows colleagues | Publisher knows only an abstract subscriber list |
| Logic location | Coordination logic lives in the mediator | Each subscriber decides how to react |
| Example | Booking screen coordinating doctor, slot and payment widgets | `ClaimApproved` event -> email, ledger, analytics |

**Command vs Strategy**

| | Command | Strategy |
| --- | --- | --- |
| Represents | *What* to do (a request, with its data) | *How* to do something |
| Typical extras | Undo, queue, log, schedule | None; just the algorithm |
| Interchangeable | Different requests | Different algorithms for the same task |
| Example | `ApproveClaimCommand(1001, 40000)` | `PercentageDiscount` vs `FlatDiscount` |

**Also commonly confused:** Template Method (inheritance, fixed skeleton) vs Strategy (composition, whole algorithm swapped); Composite (tree) vs Decorator (single chain, adds behaviour); Chain of Responsibility (usually one handler takes it) vs Pipes and Filters (every step runs); Builder (step-by-step, one complex product) vs Abstract Factory (families, one call per product).

## 5. End-to-End Refactor: The Messy `ClaimProcessor`

### 5.1 The Starting Point

A real-looking class that grew over two years. Read it and count the reasons it changes.

```csharp
public class ClaimProcessor
{
    private readonly string _connStr = "Server=prod;Database=Claims;Trusted_Connection=True";

    public string Process(Claim claim, string action)
    {
        // ---------- validation ----------
        if (string.IsNullOrWhiteSpace(claim.PolicyNo)) return "Policy number missing";
        if (claim.Amount <= 0) return "Amount must be positive";
        if (claim.Amount > 1_000_000) return "Amount above maximum";
        var db = new SqlConnection(_connStr);
        db.Open();
        var cmd = new SqlCommand($"SELECT IsActive FROM Policies WHERE PolicyNo = '{claim.PolicyNo}'", db);
        var active = cmd.ExecuteScalar();
        if (active == null || !(bool)active) return "Policy inactive";
        var dupCmd = new SqlCommand($"SELECT COUNT(*) FROM Claims WHERE PolicyNo = '{claim.PolicyNo}' " +
                                    $"AND HospitalName = '{claim.HospitalName}' AND Amount = {claim.Amount}", db);
        if ((int)dupCmd.ExecuteScalar() > 0) return "Duplicate claim";

        // ---------- status transitions ----------
        if (action == "approve")
        {
            if (claim.Status == "Pending")
            {
                // ---------- approval rules by insurer ----------
                decimal approved;
                switch (claim.InsurerCode)
                {
                    case "STAR":
                        approved = claim.Amount > 50000 ? 50000 : claim.Amount;
                        break;
                    case "HDFC":
                        approved = claim.Amount * 0.9m;
                        if (claim.HospitalName == "City Care") approved = claim.Amount;
                        break;
                    case "ICICI":
                        approved = claim.Amount - 2000;
                        if (approved < 0) approved = 0;
                        break;
                    default:
                        approved = claim.Amount * 0.8m;
                        break;
                }
                claim.ApprovedAmount = approved;
                claim.Status = "Approved";
            }
            else return "Only pending claims can be approved";
        }
        else if (action == "reject")
        {
            if (claim.Status == "Pending") claim.Status = "Rejected";
            else return "Only pending claims can be rejected";
        }
        else if (action == "settle")
        {
            if (claim.Status == "Approved") claim.Status = "Settled";
            else return "Only approved claims can be settled";
        }
        else return "Unknown action";

        // ---------- persistence ----------
        var upd = new SqlCommand($"UPDATE Claims SET Status = '{claim.Status}', " +
                                 $"ApprovedAmount = {claim.ApprovedAmount} WHERE ClaimId = {claim.ClaimId}", db);
        upd.ExecuteNonQuery();
        db.Close();

        // ---------- notification ----------
        string message = claim.Status switch
        {
            "Approved" => $"Dear {claim.PatientName}, your claim {claim.ClaimId} is approved for Rs {claim.ApprovedAmount}",
            "Rejected" => $"Dear {claim.PatientName}, your claim {claim.ClaimId} was rejected",
            "Settled"  => $"Dear {claim.PatientName}, claim {claim.ClaimId} has been paid",
            _ => ""
        };
        if (claim.PreferredChannel == "email")
        {
            var smtp = new SmtpClient("smtp.company.com", 587);
            smtp.Credentials = new NetworkCredential("claims@company.com", "P@ssw0rd!");
            smtp.Send("claims@company.com", claim.Email, "Claim update", message);
        }
        else if (claim.PreferredChannel == "sms")
        {
            var http = new HttpClient();
            http.PostAsync("https://sms.example/send?to=" + claim.Phone + "&msg=" + message, null).Wait();
        }
        else if (claim.PreferredChannel == "whatsapp")
        {
            var http = new HttpClient();
            http.PostAsync("https://wa.example/send?to=" + claim.Phone + "&msg=" + message, null).Wait();
        }

        // ---------- audit + analytics ----------
        File.AppendAllText("audit.log", $"{DateTime.Now}: claim {claim.ClaimId} -> {claim.Status}\n");
        if (claim.Status == "Approved" && claim.ApprovedAmount > 100000)
        {
            var http = new HttpClient();
            http.PostAsync("https://fraud.example/review?claim=" + claim.ClaimId, null).Wait();
        }

        Console.WriteLine($"Processed claim {claim.ClaimId} in {DateTime.Now}");
        return "OK";
    }
}
```

**Diagnosis**

| Problem | Smell | Fix |
| --- | --- | --- |
| Validation, rules, persistence, messaging, audit in one method | God method, SRP violation | Split into collaborators |
| `new SqlConnection`, `new SmtpClient`, `new HttpClient` | Tight coupling, DIP violation, socket exhaustion | Inject interfaces, `IHttpClientFactory` |
| Insurer `switch` | Grows with each insurer (OCP) | Strategy |
| Validation `if` sequence with early returns | Mixed with everything else | Chain of Responsibility |
| Notification channel `if/else` | New channel = edit here | Factory + one class per channel |
| Status strings and transition `if`s | Magic strings, scattered rules | State (or enum + entity methods) |
| Audit and fraud review tacked on at the end | Unrelated side effects | Observer / domain events |
| Repeated policy lookups | Slow | Decorator (caching) |
| SQL built by string concatenation | SQL injection | EF Core / parameters |
| Secrets in code, `.Wait()`, `DateTime.Now` | Security, deadlocks, untestable | Options/Key Vault, async, `TimeProvider` |
| Returns strings for every outcome | Stringly-typed errors | Result pattern |

### 5.2 Step 1: SRP and DIP (Separate and Inject)

Define the seams first; everything else plugs into them.

```csharp
public enum ClaimStatus { Pending, Approved, Rejected, Settled }
public enum ClaimAction { Approve, Reject, Settle }
public enum Channel { Email, Sms, WhatsApp }

public interface IClaimRepository
{
    Task<Claim?> GetAsync(int id, CancellationToken ct);
    Task<bool> ExistsDuplicateAsync(Claim c, CancellationToken ct);
    Task SaveAsync(Claim c, CancellationToken ct);
}
public interface IPolicyService { Task<Policy?> GetAsync(string policyNo, CancellationToken ct); }

public sealed record Error(string Code, string Message);
public readonly record struct Result(Error? Error)
{
    public bool IsSuccess => Error is null;
    public static readonly Result Ok = new((Error?)null);
    public static implicit operator Result(Error e) => new(e);
}
```

The processor will depend only on these abstractions and on `TimeProvider`.

### 5.3 Step 2: Chain of Responsibility for Validation

```csharp
public interface IClaimValidator
{
    int Order { get; }
    Task<Error?> ValidateAsync(Claim claim, CancellationToken ct);   // null = passed, continue
}

public sealed class RequiredFieldsValidator : IClaimValidator
{
    public int Order => 1;
    public Task<Error?> ValidateAsync(Claim c, CancellationToken ct) => Task.FromResult<Error?>(
        string.IsNullOrWhiteSpace(c.PolicyNo) ? new("Claim.PolicyMissing", "Policy number missing") :
        c.Amount <= 0 ? new("Claim.AmountInvalid", "Amount must be positive") : null);
}

public sealed class MaximumAmountValidator(IOptions<ClaimLimitsOptions> limits) : IClaimValidator
{
    public int Order => 2;
    public Task<Error?> ValidateAsync(Claim c, CancellationToken ct) => Task.FromResult<Error?>(
        c.Amount > limits.Value.MaxClaimAmount ? new("Claim.OverMax", "Amount above maximum") : null);
}

public sealed class ActivePolicyValidator(IPolicyService policies) : IClaimValidator
{
    public int Order => 3;
    public async Task<Error?> ValidateAsync(Claim c, CancellationToken ct) =>
        await policies.GetAsync(c.PolicyNo, ct) is { IsActive: true } ? null
            : new Error("Policy.Inactive", "Policy inactive");
}

public sealed class DuplicateClaimValidator(IClaimRepository repo) : IClaimValidator
{
    public int Order => 4;
    public async Task<Error?> ValidateAsync(Claim c, CancellationToken ct) =>
        await repo.ExistsDuplicateAsync(c, ct) ? new Error("Claim.Duplicate", "Duplicate claim") : null;
}

public sealed class ValidationChain(IEnumerable<IClaimValidator> validators)
{
    public async Task<Error?> RunAsync(Claim claim, CancellationToken ct)
    {
        foreach (var v in validators.OrderBy(v => v.Order))
            if (await v.ValidateAsync(claim, ct) is { } error) return error;   // stop at first failure
        return null;
    }
}
```

Adding a validator is a new class and one DI line; nothing else changes.

### 5.4 Step 3: Strategy for Approval Rules

```csharp
public interface IApprovalRule
{
    string InsurerCode { get; }
    decimal CalculateApproved(Claim claim);
}

public sealed class StarApprovalRule : IApprovalRule
{
    public string InsurerCode => "STAR";
    public decimal CalculateApproved(Claim c) => Math.Min(c.Amount, 50_000m);
}

public sealed class HdfcApprovalRule : IApprovalRule
{
    public string InsurerCode => "HDFC";
    public decimal CalculateApproved(Claim c) =>
        c.HospitalName == "City Care" ? c.Amount : c.Amount * 0.9m;      // network hospital: full
}

public sealed class IciciApprovalRule : IApprovalRule
{
    public string InsurerCode => "ICICI";
    public decimal CalculateApproved(Claim c) => Math.Max(0, c.Amount - 2_000m);
}

public sealed class DefaultApprovalRule : IApprovalRule
{
    public string InsurerCode => "*";
    public decimal CalculateApproved(Claim c) => c.Amount * 0.8m;
}

public sealed class ApprovalRuleResolver(IEnumerable<IApprovalRule> rules)
{
    private readonly Dictionary<string, IApprovalRule> _byCode = rules.ToDictionary(r => r.InsurerCode);
    public IApprovalRule For(string insurerCode) =>
        _byCode.GetValueOrDefault(insurerCode) ?? _byCode["*"];
}
```

### 5.5 Step 4: State for Status Transitions

The claim owns its lifecycle; each state allows only its legal transitions.

```csharp
public abstract class ClaimState
{
    public abstract ClaimStatus Status { get; }
    public virtual Result Approve(Claim c, decimal amount) => Invalid("approve");
    public virtual Result Reject(Claim c)                 => Invalid("reject");
    public virtual Result Settle(Claim c)                 => Invalid("settle");
    private Result Invalid(string action) =>
        new Error("Claim.InvalidTransition", $"Cannot {action} a {Status} claim");

    public static ClaimState From(ClaimStatus s) => s switch
    {
        ClaimStatus.Pending  => new PendingState(),
        ClaimStatus.Approved => new ApprovedState(),
        ClaimStatus.Rejected => new RejectedState(),
        ClaimStatus.Settled  => new SettledState(),
        _ => throw new ArgumentOutOfRangeException(nameof(s))
    };
}

public sealed class PendingState : ClaimState
{
    public override ClaimStatus Status => ClaimStatus.Pending;
    public override Result Approve(Claim c, decimal amount) { c.MoveTo(ClaimStatus.Approved, amount); return Result.Ok; }
    public override Result Reject(Claim c) { c.MoveTo(ClaimStatus.Rejected); return Result.Ok; }
}
public sealed class ApprovedState : ClaimState
{
    public override ClaimStatus Status => ClaimStatus.Approved;
    public override Result Settle(Claim c) { c.MoveTo(ClaimStatus.Settled); return Result.Ok; }
}
public sealed class RejectedState : ClaimState { public override ClaimStatus Status => ClaimStatus.Rejected; }
public sealed class SettledState  : ClaimState { public override ClaimStatus Status => ClaimStatus.Settled; }
```

### 5.6 Step 5: Observer / Domain Events for Side Effects

```csharp
public interface IDomainEvent;
public sealed record ClaimStatusChanged(int ClaimId, ClaimStatus NewStatus, decimal ApprovedAmount) : IDomainEvent;

public sealed class Claim
{
    private readonly List<IDomainEvent> _events = [];
    public int ClaimId { get; init; }
    public required string PolicyNo { get; init; }
    public required string PatientName { get; init; }
    public required string HospitalName { get; init; }
    public required string InsurerCode { get; init; }
    public decimal Amount { get; init; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;
    public Channel PreferredChannel { get; init; }
    public required string Contact { get; init; }
    public IReadOnlyList<IDomainEvent> Events => _events;

    private ClaimState State => ClaimState.From(Status);
    public Result Approve(decimal amount) => State.Approve(this, amount);
    public Result Reject()                => State.Reject(this);
    public Result Settle()                => State.Settle(this);

    internal void MoveTo(ClaimStatus next, decimal? approved = null)
    {
        Status = next;
        if (approved is { } a) ApprovedAmount = a;
        _events.Add(new ClaimStatusChanged(ClaimId, next, ApprovedAmount));
    }
}

public interface IClaimEventHandler { Task HandleAsync(ClaimStatusChanged e, Claim claim, CancellationToken ct); }

public sealed class AuditHandler(ILogger<AuditHandler> log, TimeProvider clock) : IClaimEventHandler
{
    public Task HandleAsync(ClaimStatusChanged e, Claim c, CancellationToken ct)
    {
        log.LogInformation("{Time}: claim {ClaimId} -> {Status}", clock.GetUtcNow(), e.ClaimId, e.NewStatus);
        return Task.CompletedTask;
    }
}

public sealed class FraudReviewHandler(IFraudReviewClient fraud, IOptions<ClaimLimitsOptions> limits) : IClaimEventHandler
{
    public Task HandleAsync(ClaimStatusChanged e, Claim c, CancellationToken ct) =>
        e.NewStatus == ClaimStatus.Approved && e.ApprovedAmount > limits.Value.FraudReviewThreshold
            ? fraud.RequestReviewAsync(e.ClaimId, ct)
            : Task.CompletedTask;
}

public sealed class CustomerNotificationHandler(NotifierFactory notifiers) : IClaimEventHandler
{
    public Task HandleAsync(ClaimStatusChanged e, Claim c, CancellationToken ct) =>
        notifiers.For(c.PreferredChannel).SendAsync(c.Contact, MessageFor(e, c), ct);

    private static string MessageFor(ClaimStatusChanged e, Claim c) => e.NewStatus switch
    {
        ClaimStatus.Approved => $"Dear {c.PatientName}, your claim {c.ClaimId} is approved for Rs {e.ApprovedAmount:N0}",
        ClaimStatus.Rejected => $"Dear {c.PatientName}, your claim {c.ClaimId} was rejected",
        ClaimStatus.Settled  => $"Dear {c.PatientName}, claim {c.ClaimId} has been paid",
        _ => $"Claim {c.ClaimId} updated"
    };
}
```

### 5.7 Step 6: Factory for Notifications

```csharp
public interface INotifier
{
    Channel Channel { get; }
    Task SendAsync(string to, string message, CancellationToken ct);
}

public sealed class EmailNotifier(IEmailSender email) : INotifier
{
    public Channel Channel => Channel.Email;
    public Task SendAsync(string to, string msg, CancellationToken ct) => email.SendAsync(to, "Claim update", msg, ct);
}

public sealed class SmsNotifier(HttpClient http) : INotifier          // typed client from IHttpClientFactory
{
    public Channel Channel => Channel.Sms;
    public Task SendAsync(string to, string msg, CancellationToken ct) =>
        http.PostAsJsonAsync("send", new { to, msg }, ct);
}

public sealed class WhatsAppNotifier(HttpClient http) : INotifier
{
    public Channel Channel => Channel.WhatsApp;
    public Task SendAsync(string to, string msg, CancellationToken ct) =>
        http.PostAsJsonAsync("messages", new { to, text = msg }, ct);
}

public sealed class NotifierFactory(IEnumerable<INotifier> notifiers)
{
    private readonly Dictionary<Channel, INotifier> _map = notifiers.ToDictionary(n => n.Channel);
    public INotifier For(Channel channel) =>
        _map.TryGetValue(channel, out var n) ? n : throw new NotSupportedException($"No notifier for {channel}");
}
```

### 5.8 Step 7: Decorators for Caching and Logging

```csharp
public sealed class CachedPolicyService(IPolicyService inner, IMemoryCache cache) : IPolicyService
{
    public Task<Policy?> GetAsync(string policyNo, CancellationToken ct) =>
        cache.GetOrCreateAsync($"policy:{policyNo}", e =>
        {
            e.AbsoluteExpirationRelativeToNow = TimeSpan.FromMinutes(10);
            return inner.GetAsync(policyNo, ct);
        });
}

public sealed class LoggingClaimRepository(IClaimRepository inner, ILogger<LoggingClaimRepository> log) : IClaimRepository
{
    public Task<Claim?> GetAsync(int id, CancellationToken ct) => inner.GetAsync(id, ct);
    public Task<bool> ExistsDuplicateAsync(Claim c, CancellationToken ct) => inner.ExistsDuplicateAsync(c, ct);
    public async Task SaveAsync(Claim c, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        await inner.SaveAsync(c, ct);
        log.LogDebug("Saved claim {ClaimId} in {Ms} ms", c.ClaimId, sw.ElapsedMilliseconds);
    }
}
```

### 5.9 The New `ClaimProcessor`

Now a short orchestrator (Service Layer) that reads like the business process.

```csharp
public sealed class ClaimProcessor(
    IClaimRepository repo,
    ValidationChain validation,
    ApprovalRuleResolver rules,
    IEnumerable<IClaimEventHandler> handlers)
{
    public async Task<Result> ProcessAsync(int claimId, ClaimAction action, CancellationToken ct)
    {
        var claim = await repo.GetAsync(claimId, ct);
        if (claim is null) return new Error("Claim.NotFound", $"Claim {claimId} not found");

        if (await validation.RunAsync(claim, ct) is { } invalid) return invalid;

        Result result = action switch
        {
            ClaimAction.Approve => claim.Approve(rules.For(claim.InsurerCode).CalculateApproved(claim)),
            ClaimAction.Reject  => claim.Reject(),
            ClaimAction.Settle  => claim.Settle(),
            _ => new Error("Claim.UnknownAction", $"Unknown action {action}")
        };
        if (!result.IsSuccess) return result;

        await repo.SaveAsync(claim, ct);

        foreach (var e in claim.Events.OfType<ClaimStatusChanged>())
            foreach (var h in handlers)
                await h.HandleAsync(e, claim, ct);

        return Result.Ok;
    }
}
```

The remaining `switch` maps an external action to a domain method; it is a thin dispatch, not business logic, so it can stay.

### 5.10 Final Structure and DI Registration

```text
Claims.Domain/
  Claim.cs, ClaimStatus.cs, ClaimAction.cs, Channel.cs
  States/        PendingState, ApprovedState, RejectedState, SettledState   (State)
  Events/        ClaimStatusChanged                                         (Observer)
Claims.Application/
  ClaimProcessor.cs                                                        (Service Layer)
  Validation/    IClaimValidator + 4 validators, ValidationChain           (Chain of Responsibility)
  Approval/      IApprovalRule + per-insurer rules, ApprovalRuleResolver   (Strategy)
  Notifications/ INotifier + Email/Sms/WhatsApp, NotifierFactory           (Factory)
  Handlers/      AuditHandler, FraudReviewHandler, CustomerNotificationHandler
Claims.Infrastructure/
  EfClaimRepository, LoggingClaimRepository                                (Repository, Decorator)
  SqlPolicyService, CachedPolicyService                                    (Decorator)
  SmtpEmailSender, FraudReviewClient
```

```csharp
var builder = WebApplication.CreateBuilder(args);
var s = builder.Services;

s.AddOptions<ClaimLimitsOptions>().BindConfiguration("ClaimLimits").ValidateDataAnnotations().ValidateOnStart();
s.AddSingleton(TimeProvider.System);
s.AddMemoryCache();
s.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(builder.Configuration.GetConnectionString("Claims")));

// Repository + logging decorator
s.AddScoped<EfClaimRepository>();
s.AddScoped<IClaimRepository>(sp => new LoggingClaimRepository(
    sp.GetRequiredService<EfClaimRepository>(), sp.GetRequiredService<ILogger<LoggingClaimRepository>>()));

// Policy service + caching decorator
s.AddScoped<SqlPolicyService>();
s.AddScoped<IPolicyService>(sp => new CachedPolicyService(
    sp.GetRequiredService<SqlPolicyService>(), sp.GetRequiredService<IMemoryCache>()));

// Chain of Responsibility
s.AddScoped<IClaimValidator, RequiredFieldsValidator>();
s.AddScoped<IClaimValidator, MaximumAmountValidator>();
s.AddScoped<IClaimValidator, ActivePolicyValidator>();
s.AddScoped<IClaimValidator, DuplicateClaimValidator>();
s.AddScoped<ValidationChain>();

// Strategy
s.AddSingleton<IApprovalRule, StarApprovalRule>();
s.AddSingleton<IApprovalRule, HdfcApprovalRule>();
s.AddSingleton<IApprovalRule, IciciApprovalRule>();
s.AddSingleton<IApprovalRule, DefaultApprovalRule>();
s.AddSingleton<ApprovalRuleResolver>();

// Factory
s.AddSingleton<IEmailSender, SmtpEmailSender>();
s.AddSingleton<INotifier, EmailNotifier>();
s.AddHttpClient<SmsNotifier>(c => c.BaseAddress = new("https://sms.example/"));
s.AddHttpClient<WhatsAppNotifier>(c => c.BaseAddress = new("https://wa.example/"));
s.AddTransient<INotifier>(sp => sp.GetRequiredService<SmsNotifier>());
s.AddTransient<INotifier>(sp => sp.GetRequiredService<WhatsAppNotifier>());
s.AddTransient<NotifierFactory>();

// Observer handlers
s.AddHttpClient<IFraudReviewClient, FraudReviewClient>();
s.AddScoped<IClaimEventHandler, AuditHandler>();
s.AddScoped<IClaimEventHandler, FraudReviewHandler>();
s.AddScoped<IClaimEventHandler, CustomerNotificationHandler>();

s.AddScoped<ClaimProcessor>();

var app = builder.Build();
app.MapPost("/claims/{id:int}/{action}", async (int id, ClaimAction action, ClaimProcessor p, CancellationToken ct) =>
    await p.ProcessAsync(id, action, ct) is { IsSuccess: false, Error: var e }
        ? Results.Problem(e!.Message, title: e.Code, statusCode: 422)
        : Results.NoContent());
app.Run();
```

With Scrutor the decorator lines shrink to `s.Decorate<IPolicyService, CachedPolicyService>();`.

### 5.11 What We Gained

| Change request | Before | After |
| --- | --- | --- |
| New insurer rule | Edit the `switch`, retest everything | Add one `IApprovalRule` class + one DI line |
| New channel (push) | Edit the `if/else` | Add one `INotifier` |
| New validation | Insert another `if` in the right place | Add one `IClaimValidator` with an `Order` |
| New side effect (loyalty points) | Append more code to `Process` | Add one `IClaimEventHandler` |
| Unit testing | Needs SQL Server, SMTP, network | Each class tested alone with fakes |
| Security | SQL injection, hard-coded password | EF Core parameters, secrets in configuration |

**Caution:** this is the right level for a domain that really varies by insurer and channel. If there were one insurer and one channel, Steps 3 and 6 would be pattern-itis; stop after SRP/DIP and the entity methods.

## 6. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Name the force first (variation, change, coupling, construction, cross-cutting, structure), then pick the pattern.
- Switch on *type of algorithm* points to Strategy; switch on *current status* points to State.
- Decorator adds behaviour; Proxy controls access. Adapter converts an interface; Facade simplifies a subsystem.
- Factory Method creates one product; Abstract Factory creates matching families.
- Observer broadcasts; Mediator coordinates. Command is *what*; Strategy is *how*.
- Refactor in small steps: separate responsibilities and inject dependencies first; add patterns where change actually happens.
- DI with `IEnumerable<T>` registrations is the .NET way to plug in strategies, validators, handlers and notifiers.
- Stop when the code is clear; extra patterns without a force are a smell.

**Cheat sheet**

```csharp
// Strategy: choose an algorithm
public interface IApprovalRule { string InsurerCode { get; } decimal CalculateApproved(Claim c); }
// State: behaviour by status
public abstract class ClaimState { public virtual Result Approve(Claim c, decimal a) => Invalid(); }
// Chain of Responsibility: stop at first failure
foreach (var v in validators) if (await v.ValidateAsync(c, ct) is { } e) return e;
// Factory: pick an implementation by key
INotifier n = notifiers.For(claim.PreferredChannel);
// Decorator: same interface, wrap
public sealed class CachedPolicyService(IPolicyService inner, IMemoryCache cache) : IPolicyService { }
// Observer: react to events
foreach (var h in handlers) await h.HandleAsync(evt, claim, ct);
// DI: plug everything in
s.AddSingleton<IApprovalRule, StarApprovalRule>(); s.AddScoped<IClaimValidator, ActivePolicyValidator>();
```

**Checklist**

- [ ] Map ten problems from the decision table to patterns from memory
- [ ] Explain Strategy vs State with one example each
- [ ] Explain Decorator vs Proxy and Adapter vs Facade
- [ ] Explain Mediator vs Observer and Command vs Strategy
- [ ] List every smell in the original `ClaimProcessor`
- [ ] Rebuild the validation chain with ordered validators
- [ ] Rebuild the approval rules as strategies resolved by insurer code
- [ ] Register decorators by hand and with Scrutor
- [ ] Decide when *not* to apply a pattern from the refactor

**Interview questions (short answers)**

1. **How do you choose a design pattern?** Identify the force (what varies or hurts), then pick the pattern that isolates it; if nothing varies, keep it simple.
2. **A `switch` on type keeps growing. What do you do?** Replace it with polymorphism: Strategy (algorithm by type) or State (behaviour by status), with a factory or DI to select.
3. **Strategy vs State?** Same structure; Strategy is chosen by the client and rarely changes, State changes itself as the object moves through its lifecycle.
4. **Decorator vs Proxy?** Decorator adds responsibilities and stacks; Proxy controls access (lazy, remote, security) to one real subject.
5. **Adapter vs Facade?** Adapter converts an existing interface to the one expected; Facade offers a new simplified interface over many classes.
6. **Factory Method vs Abstract Factory?** One product via a method vs a family of related products via a factory object.
7. **Mediator vs Observer?** Mediator centralises coordination among peers; Observer broadcasts to independent subscribers.
8. **Command vs Strategy?** Command encapsulates a request (what) and supports undo/queueing; Strategy encapsulates an algorithm (how).
9. **Chain of Responsibility vs Pipes and Filters?** A chain typically stops at the handler that handles or rejects; filters all run in sequence.
10. **Which patterns did you use to refactor a "god" processor?** SRP/DIP to split and inject, Strategy for rules, Chain for validation, State for lifecycle, Factory for channels, Decorator for caching/logging, Observer for side effects.
11. **How does DI help with these patterns?** Register several implementations of an interface and inject `IEnumerable<T>`; the container becomes the plug-in registry.
12. **When should you not apply a pattern?** When there is a single implementation and no expected variation; the extra types cost more than they save.
13. **How do you refactor safely?** Characterisation tests first, then small steps, each leaving the code working.
14. **Template Method vs Strategy?** Template Method varies steps via inheritance; Strategy swaps the whole algorithm via composition, which is usually more flexible.
