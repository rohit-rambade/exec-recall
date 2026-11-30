# Facade

Give a complex subsystem one simple entry point: a `ClaimSubmissionFacade` that coordinates policy validation, document storage, fraud checks, notifications and audit, a `CheckoutFacade`, Facade vs Mediator vs service layer, keeping facades thin, and the facades you already use in .NET.

## 1. Intent

**Facade** is a structural pattern: *provide a unified interface to a set of interfaces in a subsystem; Facade defines a higher-level interface that makes the subsystem easier to use*. The facade knows which subsystem classes to call and in what order. Clients call one method; the subsystem classes stay available for anyone who needs finer control.

**Analogy:** a hotel reception desk. To get a room, a taxi and a dinner booking, you don't phone housekeeping, the car service and the restaurant yourself. You ask the receptionist, who coordinates them. The departments still exist, and staff can still call them directly.

## 2. The Problem

Submitting a claim touches six services. Every client (web API, mobile API, the hospital portal's batch import) repeats the same orchestration:

```csharp
public class ClaimsController(
    IPolicyService policies,
    IDocumentStorage documents,
    IFraudCheckService fraud,
    IClaimRepository claims,
    INotificationService notifications,
    IAuditLog audit) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Submit(SubmitClaimRequest req)
    {
        var policy = await policies.GetAsync(req.PolicyNo);
        if (policy is null || !policy.IsActiveOn(DateOnly.FromDateTime(DateTime.UtcNow)))
            return BadRequest("Policy not active");
        if (req.Amount > policy.RemainingSumInsured)
            return BadRequest("Amount exceeds remaining cover");

        var docIds = new List<string>();
        foreach (var f in req.Documents)
            docIds.Add(await documents.UploadAsync($"claims/{req.PolicyNo}/{f.FileName}", f.Content));

        var score = await fraud.ScoreAsync(req.PolicyNo, req.HospitalName, req.Amount);
        var claim = new Claim { /* ... */ Status = ClaimStatus.Pending, NeedsManualReview = score > 0.8 };
        await claims.AddAsync(claim);

        await notifications.SendAsync(policy.HolderEmail, $"Claim {claim.ClaimId} received");
        await audit.WriteAsync("ClaimSubmitted", claim.ClaimId, User.Identity?.Name);

        return Ok(claim.ClaimId);
    }
}
// The batch importer and the mobile API copy the same 30 lines, each slightly different.
```

**The pain**

- Clients depend on six interfaces and must know the correct order (validate before upload, audit last).
- The workflow is duplicated across entry points and drifts apart (the batch import forgets the fraud check).
- Controllers are fat and hard to test: six mocks for one endpoint.
- Changing the workflow (add a "duplicate claim" check) means editing every client.

## 3. Structure

```mermaid
classDiagram
    class ClaimsController
    class BatchImporter
    class ClaimSubmissionFacade {
        +SubmitAsync(request) SubmissionResult
    }
    class IPolicyService
    class IDocumentStorage
    class IFraudCheckService
    class IClaimRepository
    class INotificationService
    class IAuditLog
    ClaimsController --> ClaimSubmissionFacade
    BatchImporter --> ClaimSubmissionFacade
    ClaimSubmissionFacade --> IPolicyService
    ClaimSubmissionFacade --> IDocumentStorage
    ClaimSubmissionFacade --> IFraudCheckService
    ClaimSubmissionFacade --> IClaimRepository
    ClaimSubmissionFacade --> INotificationService
    ClaimSubmissionFacade --> IAuditLog
```

| Participant | Role | In our example |
| --- | --- | --- |
| Facade | Simple, high-level entry point; delegates to subsystem classes in the right order | `ClaimSubmissionFacade`, `CheckoutFacade` |
| Subsystem classes | Do the real work; don't know the facade exists | `IPolicyService`, `IDocumentStorage`, `IFraudCheckService`, `IClaimRepository`, `INotificationService`, `IAuditLog` |
| Client | Calls the facade instead of the subsystem | `ClaimsController`, `BatchImporter` |
| Additional facade (optional) | Splits a large facade by use case | `ClaimSettlementFacade` |

```text
              ┌──────────────────────────────┐
 Controller ─►│    ClaimSubmissionFacade     │
 Importer ───►│        SubmitAsync()         │
              └──┬──────┬──────┬──────┬──────┘
                 ▼      ▼      ▼      ▼
             Policy  Documents Fraud  Repo  Notify  Audit     (still usable directly)
```

## 4. Implementation

Small in-memory subsystem classes so the example runs in a console app.

```csharp
namespace Claims.Facade;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public record Policy(string PolicyNo, string HolderName, string HolderEmail, DateOnly ValidTo, decimal RemainingSumInsured);
public record UploadedFile(string FileName, byte[] Content);
public record SubmitClaimRequest(string PolicyNo, string PatientName, string HospitalName, decimal Amount,
                                 IReadOnlyList<UploadedFile> Documents, string SubmittedBy);
public record SubmissionResult(bool Accepted, int? ClaimId, ClaimStatus? Status, string Message);

public class Claim
{
    public int ClaimId { get; set; }
    public required string PolicyNo { get; init; }
    public required string PatientName { get; init; }
    public required string HospitalName { get; init; }
    public decimal Amount { get; init; }
    public ClaimStatus Status { get; set; }
    public bool NeedsManualReview { get; set; }
    public List<string> DocumentIds { get; } = [];
}

// ---- Subsystem ----
public interface IPolicyService { Task<Policy?> GetAsync(string policyNo); }
public interface IDocumentStorage { Task<string> UploadAsync(string path, byte[] content); }
public interface IFraudCheckService { Task<double> ScoreAsync(string policyNo, string hospital, decimal amount); }
public interface IClaimRepository { Task<int> AddAsync(Claim claim); }
public interface INotificationService { Task SendAsync(string to, string message); }
public interface IAuditLog { Task WriteAsync(string action, int claimId, string user); }

public sealed class InMemoryPolicyService : IPolicyService
{
    public Task<Policy?> GetAsync(string policyNo) => Task.FromResult(policyNo == "POL-778"
        ? new Policy("POL-778", "Ravi Kumar", "ravi@example.com", new DateOnly(2027, 3, 31), 300_000)
        : null);
}
public sealed class FakeDocumentStorage : IDocumentStorage
{
    public Task<string> UploadAsync(string path, byte[] content)
    {
        Console.WriteLine($"  [docs] stored {path} ({content.Length} bytes)");
        return Task.FromResult($"doc-{Math.Abs(path.GetHashCode()) % 10_000}");
    }
}
public sealed class SimpleFraudCheck : IFraudCheckService
{
    public Task<double> ScoreAsync(string policyNo, string hospital, decimal amount) =>
        Task.FromResult(amount > 200_000 ? 0.9 : 0.1);
}
public sealed class InMemoryClaimRepository : IClaimRepository
{
    private int _next = 1001;
    public Task<int> AddAsync(Claim claim) { claim.ClaimId = _next++; return Task.FromResult(claim.ClaimId); }
}
public sealed class ConsoleNotifier : INotificationService
{
    public Task SendAsync(string to, string message) { Console.WriteLine($"  [notify] {to}: {message}"); return Task.CompletedTask; }
}
public sealed class ConsoleAudit : IAuditLog
{
    public Task WriteAsync(string action, int claimId, string user) { Console.WriteLine($"  [audit] {action} #{claimId} by {user}"); return Task.CompletedTask; }
}

// ---- Facade ----
public sealed class ClaimSubmissionFacade(
    IPolicyService policies,
    IDocumentStorage documents,
    IFraudCheckService fraud,
    IClaimRepository claims,
    INotificationService notifications,
    IAuditLog audit,
    TimeProvider clock)
{
    private const double FraudReviewThreshold = 0.8;

    public async Task<SubmissionResult> SubmitAsync(SubmitClaimRequest req)
    {
        // 1. Validate policy
        var policy = await policies.GetAsync(req.PolicyNo);
        var today = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
        if (policy is null) return Reject("Policy not found");
        if (policy.ValidTo < today) return Reject("Policy expired");
        if (req.Amount > policy.RemainingSumInsured) return Reject("Amount exceeds remaining cover");
        if (req.Documents.Count == 0) return Reject("At least one document is required");

        // 2. Store documents
        var claim = new Claim
        {
            PolicyNo = req.PolicyNo, PatientName = req.PatientName,
            HospitalName = req.HospitalName, Amount = req.Amount, Status = ClaimStatus.Pending
        };
        foreach (var f in req.Documents)
            claim.DocumentIds.Add(await documents.UploadAsync($"claims/{req.PolicyNo}/{f.FileName}", f.Content));

        // 3. Fraud check
        claim.NeedsManualReview = await fraud.ScoreAsync(req.PolicyNo, req.HospitalName, req.Amount) >= FraudReviewThreshold;

        // 4. Save
        var id = await claims.AddAsync(claim);

        // 5. Notify and audit
        await notifications.SendAsync(policy.HolderEmail,
            $"Claim {id} for {req.PatientName} received{(claim.NeedsManualReview ? " and sent for review" : "")}.");
        await audit.WriteAsync("ClaimSubmitted", id, req.SubmittedBy);

        return new SubmissionResult(true, id, claim.Status,
            claim.NeedsManualReview ? "Submitted, manual review required" : "Submitted");
    }

    private static SubmissionResult Reject(string reason) => new(false, null, null, reason);
}
```

**Client**

```csharp
using Claims.Facade;

var facade = new ClaimSubmissionFacade(
    new InMemoryPolicyService(), new FakeDocumentStorage(), new SimpleFraudCheck(),
    new InMemoryClaimRepository(), new ConsoleNotifier(), new ConsoleAudit(), TimeProvider.System);

UploadedFile[] docs = [new("discharge.pdf", new byte[2048]), new("bill.pdf", new byte[1024])];

var r1 = await facade.SubmitAsync(new("POL-778", "Ravi Kumar", "City Care", 45_000, docs, "portal"));
Console.WriteLine(r1);

var r2 = await facade.SubmitAsync(new("POL-778", "Ravi Kumar", "City Care", 250_000, docs, "portal"));
Console.WriteLine(r2);

var r3 = await facade.SubmitAsync(new("POL-999", "Anita Sharma", "Apollo North", 18_500, docs, "portal"));
Console.WriteLine(r3);
```

```text
  [docs] stored claims/POL-778/discharge.pdf (2048 bytes)
  [docs] stored claims/POL-778/bill.pdf (1024 bytes)
  [notify] ravi@example.com: Claim 1001 for Ravi Kumar received.
  [audit] ClaimSubmitted #1001 by portal
SubmissionResult { Accepted = True, ClaimId = 1001, Status = Pending, Message = Submitted }
  [docs] stored claims/POL-778/discharge.pdf (2048 bytes)
  [docs] stored claims/POL-778/bill.pdf (1024 bytes)
  [notify] ravi@example.com: Claim 1002 for Ravi Kumar received and sent for review.
  [audit] ClaimSubmitted #1002 by portal
SubmissionResult { Accepted = True, ClaimId = 1002, Status = Pending, Message = Submitted, manual review required }
SubmissionResult { Accepted = False, ClaimId = , Status = , Message = Policy not found }
```

The controller now has one dependency and one line of real work; the batch importer calls the same method, so the workflow can't drift.

## 5. Real-World Example

**`CheckoutFacade` in an e-commerce API.** Checkout involves the cart, pricing/discounts, inventory reservation, payment and shipping. The facade owns the sequence and the compensation (undo) when a later step fails.

```csharp
namespace Shop.Checkout;

public record CheckoutRequest(Guid CartId, string CustomerId, string CouponCode, Address ShipTo);
public record CheckoutResult(bool Success, string? OrderId, decimal Total, string Message);

public sealed class CheckoutFacade(
    ICartService carts,
    IPricingService pricing,
    IInventoryService inventory,
    IPaymentGateway payments,
    IShippingService shipping,
    IOrderRepository orders,
    ILogger<CheckoutFacade> logger)
{
    public async Task<CheckoutResult> CheckoutAsync(CheckoutRequest req, CancellationToken ct = default)
    {
        var cart = await carts.GetAsync(req.CartId, ct);
        if (cart is null || cart.Lines.Count == 0) return Fail("Cart is empty");

        var quote = await pricing.QuoteAsync(cart, req.CouponCode, req.ShipTo, ct);   // subtotal, discount, tax, shipping

        var reservation = await inventory.ReserveAsync(cart.Lines, ct);
        if (!reservation.Success) return Fail($"Out of stock: {string.Join(", ", reservation.MissingSkus)}");

        var orderId = $"ORD-{Guid.NewGuid():N}"[..12];
        var payment = await payments.ChargeAsync(new PaymentRequest(orderId, quote.Total), ct);
        if (!payment.Success)
        {
            await inventory.ReleaseAsync(reservation.Id, ct);                          // compensate
            return Fail($"Payment failed: {payment.Error}");
        }

        await orders.AddAsync(new Order(orderId, req.CustomerId, cart.Lines, quote, payment.TransactionId), ct);
        await shipping.CreateShipmentAsync(orderId, req.ShipTo, cart.Lines, ct);
        await carts.ClearAsync(req.CartId, ct);

        logger.LogInformation("Order {OrderId} placed for {Total}", orderId, quote.Total);
        return new CheckoutResult(true, orderId, quote.Total, "Order placed");
    }

    private static CheckoutResult Fail(string message) => new(false, null, 0, message);
}
```

**DI wiring and endpoint**

```csharp
var builder = WebApplication.CreateBuilder(args);

// Subsystem
builder.Services.AddScoped<ICartService, CartService>();
builder.Services.AddScoped<IPricingService, PricingService>();
builder.Services.AddScoped<IInventoryService, InventoryService>();
builder.Services.AddScoped<IPaymentGateway, RazorPayGateway>();
builder.Services.AddScoped<IShippingService, ShippingService>();
builder.Services.AddScoped<IOrderRepository, EfOrderRepository>();

// Facade: same (or shorter) lifetime as its dependencies
builder.Services.AddScoped<CheckoutFacade>();

var app = builder.Build();

app.MapPost("/checkout", async (CheckoutRequest req, CheckoutFacade checkout, CancellationToken ct) =>
    await checkout.CheckoutAsync(req, ct) is { Success: true } r
        ? Results.Created($"/orders/{r.OrderId}", r)
        : Results.UnprocessableEntity(new { message = "Checkout failed" }));

app.Run();
```

```text
POST /checkout  { "cartId": "...", "customerId": "C-42", "couponCode": "WINTER10", ... }
201 Created  Location: /orders/ORD-8c1e4f0a
{ "success": true, "orderId": "ORD-8c1e4f0a", "total": 2697.30, "message": "Order placed" }
```

Whether the facade gets an interface (`ICheckoutFacade`) is a judgement call: add one if controllers/endpoints are unit-tested against a fake, or if there are several implementations. Otherwise test the facade itself with fakes of its subsystem.

## 6. Variations

**Keeping facades thin.** A facade should *coordinate*, not *decide*. Business rules ("claims above 2 lakh need review", "coupon only for first orders") belong in domain classes or dedicated services the facade calls. Signs a facade has become a "god class":

- Hundreds of lines, many `if` branches with business meaning.
- Ten-plus dependencies.
- Methods for unrelated use cases (submit claim, settle claim, export reports, manage users).

Fixes: split by use case (`ClaimSubmissionFacade`, `ClaimSettlementFacade`), push rules into the domain (`policy.CanCover(amount)`), and extract steps into their own services.

**Facade over a vendor SDK.** Wrapping a big SDK (cloud storage, SMS provider) in a small facade exposing only the 3 calls you use. If it also converts to your interface, it is both a facade and an adapter.

**Static facades.** `File.ReadAllText` style: a static class of convenience methods over a subsystem. Fine for libraries and stateless helpers; for application services prefer injected instances (testable, configurable).

**Facade with transactions/compensation.** For multi-step workflows, the facade can wrap database steps in a transaction or call compensating actions on failure (release stock, refund payment). For long-running, distributed workflows, use a saga/process manager instead.

**Async and cancellation.** Pass `CancellationToken` through every subsystem call; a facade is the natural place to set an overall timeout (`CancellationTokenSource.CreateLinkedTokenSource` + `CancelAfter`).

## 7. Where .NET Uses It

| API | Subsystem it hides |
| --- | --- |
| `File.ReadAllText`, `File.WriteAllBytes`, `File.ReadLinesAsync` | Opening a `FileStream`, choosing buffer sizes, creating a `StreamReader`, detecting encoding, disposing |
| `HttpClient.GetFromJsonAsync<T>`, `PostAsJsonAsync` (`System.Net.Http.Json`) | Building `HttpRequestMessage`, sending, checking status, reading content, `JsonSerializer` with web defaults |
| `WebApplication` / `WebApplication.CreateBuilder` | Host builder, configuration sources, logging, DI container, Kestrel, middleware pipeline, endpoint routing |
| `Host.CreateApplicationBuilder` | Generic host set-up: configuration, logging, DI, hosted services |
| `JsonSerializer.Serialize` / `Deserialize` | `Utf8JsonWriter`/`Utf8JsonReader`, converter resolution, metadata caching |
| `Process.Start("notepad.exe")` | Win32/POSIX process creation APIs |
| `DbContext.SaveChanges()` | Change tracking, SQL generation, transactions, concurrency checks, command batching |
| `Console.WriteLine` | Encoding, the output stream and synchronisation |
| `ZipFile.CreateFromDirectory` | `ZipArchive`, entries, compression streams, file enumeration |
| `Parallel.ForEachAsync` | Task scheduling, partitioning and throttling |

```csharp
// Without the facade
using var request = new HttpRequestMessage(HttpMethod.Get, "/claims/1001");
using var response = await http.SendAsync(request);
response.EnsureSuccessStatusCode();
await using var stream = await response.Content.ReadAsStreamAsync();
var claim = await JsonSerializer.DeserializeAsync<Claim>(stream, new JsonSerializerOptions(JsonSerializerDefaults.Web));

// With the facade
var claim2 = await http.GetFromJsonAsync<Claim>("/claims/1001");
```

Note that the lower-level APIs remain public: a facade simplifies the common case without hiding the subsystem.

## 8. When to Use and When Not To

**Use it when**

- Clients repeatedly orchestrate the same set of subsystem calls in the same order.
- You want to decouple entry points (controllers, jobs, message handlers) from many services: one dependency instead of six.
- You are layering a system: each layer talks to the one below through a facade.
- You wrap a large legacy or third-party subsystem and only need a small part of it.

**Avoid it when**

- There's only one or two subsystem calls: the facade just forwards and adds noise.
- Clients need fine-grained control of the subsystem; forcing them through a coarse facade makes them work around it.
- The facade would become a dumping ground for unrelated operations.

**Pitfalls**

- **God facade**: grows to cover everything; split by use case.
- **Business logic in the facade**: it becomes the only place rules live, and the domain becomes anaemic.
- **Hiding the subsystem completely** when some clients need it: a facade is a convenience, not a wall (unless it is deliberately a boundary like an anti-corruption layer).
- **Partial failures**: a facade calling several services must handle failures between steps (compensation, transactions, outbox for notifications).
- Facade depending on another facade depending on another: layers of pass-through with no value.
- Lifetime: registering the facade as a singleton when its dependencies are scoped.

## 9. Related Patterns

| | Facade | Mediator | Service layer (application service) |
| --- | --- | --- | --- |
| Purpose | Simplify access to a subsystem | Coordinate communication **between** colleagues so they don't reference each other | Define the application's use cases and transaction boundaries |
| Direction | One-way: client → facade → subsystem; subsystem doesn't know the facade | Two-way: colleagues talk to the mediator, the mediator talks back | Called by UI/API; calls domain and infrastructure |
| Subsystem awareness | Subsystem classes are unaware of it | Colleagues know the mediator | Domain is unaware of it |
| Adds behaviour? | No new behaviour, just orchestration | Holds interaction logic | Orchestration plus transactions, security, mapping |
| .NET example | `File.ReadAllText`, `GetFromJsonAsync` | MediatR `IMediator`, chat-room/UI dialog coordination | `ClaimService` / handlers in Clean Architecture |

- In practice, an application service in a layered or Clean Architecture app *is* a facade over the domain and infrastructure for one use case; the names overlap.
- **Adapter** makes one interface fit another; **Facade** creates a new, simpler interface over many classes.
- **Abstract Factory** can supply subsystem objects to a facade; a facade is often a **Singleton**-lifetime object in libraries (`File`) but scoped in web apps.
- **Decorator** can wrap a facade (logging, metrics) because the facade has a clean interface.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Facade gives one simple, high-level entry point to a complex subsystem.
- It orchestrates calls in the right order; subsystem classes don't know about it and remain usable directly.
- It reduces client coupling (one dependency instead of many) and removes duplicated workflows.
- Keep facades thin: coordinate, don't decide. Split by use case before they become god classes.
- Handle partial failures across steps (compensation, transactions).
- .NET is full of facades: `File.ReadAllText`, `GetFromJsonAsync`, `WebApplication`, `DbContext.SaveChanges`.
- Facade simplifies; Mediator coordinates peers; a service layer defines use cases (and is often implemented as facades).

**Cheat sheet**

```csharp
public sealed class ClaimSubmissionFacade(          // Facade
    IPolicyService policies,
    IDocumentStorage docs,
    IFraudCheckService fraud,
    IClaimRepository claims,
    INotificationService notify,
    IAuditLog audit)
{
    public async Task<int> SubmitAsync(SubmitClaimRequest r)
    {
        var policy = await policies.GetAsync(r.PolicyNo) ?? throw new InvalidOperationException("No policy");
        var claim = new Claim { PolicyNo = r.PolicyNo, PatientName = r.PatientName, HospitalName = r.HospitalName, Amount = r.Amount };
        foreach (var f in r.Documents) claim.DocumentIds.Add(await docs.UploadAsync(f.FileName, f.Content));
        claim.NeedsManualReview = await fraud.ScoreAsync(r.PolicyNo, r.HospitalName, r.Amount) > 0.8;
        var id = await claims.AddAsync(claim);
        await notify.SendAsync(policy.HolderEmail, $"Claim {id} received");
        await audit.WriteAsync("ClaimSubmitted", id, r.SubmittedBy);
        return id;
    }
}

builder.Services.AddScoped<ClaimSubmissionFacade>();
app.MapPost("/claims", (SubmitClaimRequest r, ClaimSubmissionFacade f) => f.SubmitAsync(r));
```

**Checklist**

- [ ] Explain Facade with the hotel reception analogy
- [ ] Identify a duplicated multi-service workflow in a controller
- [ ] Implement `ClaimSubmissionFacade` and use it from two clients
- [ ] Implement a `CheckoutFacade` with compensation on payment failure
- [ ] Register a facade in DI with the right lifetime
- [ ] Recognise a god facade and split it by use case
- [ ] Compare Facade, Mediator and service layer
- [ ] Name four facades in .NET

**Interview questions (short answers)**

1. **What is the Facade pattern?** A single simplified interface over a complex subsystem that coordinates calls to the subsystem's classes.
2. **Does a facade hide the subsystem completely?** No; it simplifies the common path, and subsystem classes remain available for advanced use.
3. **What problem does it solve?** Client coupling to many classes, duplicated orchestration, and complexity in entry points like controllers.
4. **Facade vs Adapter?** Adapter converts one existing interface into another expected one; Facade defines a new simpler interface over many classes.
5. **Facade vs Mediator?** Facade is one-way and the subsystem is unaware of it; Mediator coordinates two-way communication between colleagues that know the mediator.
6. **Facade vs service layer?** A service layer defines use cases and transaction boundaries; its application services are usually facades over domain and infrastructure.
7. **Should a facade contain business logic?** Minimal; it should orchestrate. Rules belong in domain objects or dedicated services.
8. **What is a god facade?** A facade that grew to cover many unrelated operations with many dependencies; split it by use case.
9. **How do you handle failures in the middle of a facade workflow?** Transactions for local steps, compensating actions (release stock, refund) for external ones, or a saga for long-running flows.
10. **Give .NET examples.** `File.ReadAllText`, `HttpClient.GetFromJsonAsync`, `WebApplication.CreateBuilder`, `DbContext.SaveChanges`, `ZipFile.CreateFromDirectory`.
11. **Does a facade need an interface?** Only if clients are tested against a fake or there are multiple implementations; otherwise a concrete class is fine.
12. **What lifetime should a facade have in ASP.NET Core?** The same or shorter than its dependencies, usually scoped.
13. **Which principle does Facade support?** Least knowledge (Law of Demeter) and lower coupling; also helps Single Responsibility for controllers.
