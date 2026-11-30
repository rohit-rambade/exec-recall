# State

Let an object change its behaviour when its internal state changes, so it appears to change its class. Covers the claim lifecycle and an order state machine, first as a switch-heavy class and then with state classes, invalid transitions, a table-driven alternative, the Stateless library, persisting state with EF Core, and State vs Strategy.

## 1. Intent

**State** moves state-specific behaviour out of big `switch`/`if` blocks into separate state classes. The object (the *context*) holds a reference to its current state object and delegates to it. A transition replaces the current state object with another one, so the same method call (`Approve()`) does different things depending on the state.

**Analogy:** a traffic signal. Pressing the pedestrian button does nothing when the light is already red for cars, starts a countdown when it is green, and is ignored during maintenance mode. The button is the same; the reaction depends on the current state.

## 2. The Problem

A claim with `Pending → Approved → Settled` and `Pending → Rejected`. Every operation switches on the status.

```csharp
public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public class Claim
{
    public int ClaimId { get; init; }
    public decimal Amount { get; init; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; } = ClaimStatus.Pending;

    public void Approve(decimal amount)
    {
        switch (Status)
        {
            case ClaimStatus.Pending:
                if (amount > Amount) throw new InvalidOperationException("Cannot approve more than claimed");
                ApprovedAmount = amount;
                Status = ClaimStatus.Approved;
                break;
            case ClaimStatus.Approved: throw new InvalidOperationException("Already approved");
            case ClaimStatus.Rejected: throw new InvalidOperationException("Rejected claims cannot be approved");
            case ClaimStatus.Settled:  throw new InvalidOperationException("Already settled");
        }
    }

    public void Reject(string reason)
    {
        switch (Status)
        {
            case ClaimStatus.Pending: Status = ClaimStatus.Rejected; break;
            default: throw new InvalidOperationException($"Cannot reject a {Status} claim");
        }
    }

    public void Settle()
    {
        if (Status == ClaimStatus.Approved) Status = ClaimStatus.Settled;
        else throw new InvalidOperationException($"Cannot settle a {Status} claim");
    }
    // Add "UnderReview" or "Reopened" and EVERY method's switch must change.
}
```

**Pain points**

- The rules for one state (Pending) are scattered across every method.
- Adding a state means editing every method (violates Open/Closed).
- Easy to forget a case; nothing shows the full transition map in one place.
- Each method grows with every new rule (partial approval, reopen, escalate...).

## 3. Structure

```mermaid
classDiagram
    class ClaimContext {
        -IClaimState _state
        +Status ClaimStatus
        +Approve(amount)
        +Reject(reason)
        +Settle()
        ~TransitionTo(IClaimState)
    }
    class IClaimState {
        <<interface>>
        +Status ClaimStatus
        +Approve(ClaimContext, amount)
        +Reject(ClaimContext, reason)
        +Settle(ClaimContext)
    }
    class PendingState
    class ApprovedState
    class RejectedState
    class SettledState
    ClaimContext o--> IClaimState
    IClaimState <|.. PendingState
    IClaimState <|.. ApprovedState
    IClaimState <|.. RejectedState
    IClaimState <|.. SettledState
```

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Approved : Approve(amount)
    Pending --> Rejected : Reject(reason)
    Approved --> Settled : Settle()
    Rejected --> [*]
    Settled --> [*]
```

| Participant | Role | In our example |
| --- | --- | --- |
| Context | Holds the current state, exposes the operations, delegates to the state | `ClaimContext` |
| State interface | Declares every state-dependent operation | `IClaimState` |
| Concrete states | Implement behaviour for one state and decide the next state | `PendingState`, `ApprovedState`, `RejectedState`, `SettledState` |

## 4. Implementation

```csharp
namespace Patterns.State;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public sealed class InvalidTransitionException(ClaimStatus from, string action)
    : InvalidOperationException($"Cannot {action} a claim that is {from}.")
{
    public ClaimStatus From { get; } = from;
    public string Action { get; } = action;
}

public interface IClaimState
{
    ClaimStatus Status { get; }
    void Approve(ClaimContext claim, decimal amount) => throw new InvalidTransitionException(Status, "approve");
    void Reject(ClaimContext claim, string reason)   => throw new InvalidTransitionException(Status, "reject");
    void Settle(ClaimContext claim)                  => throw new InvalidTransitionException(Status, "settle");
}
// Default interface methods (C# 8+) give every state "invalid transition" for free;
// each state overrides only the operations it allows.

public sealed class PendingState : IClaimState
{
    public static readonly PendingState Instance = new();   // stateless: share one instance
    public ClaimStatus Status => ClaimStatus.Pending;

    public void Approve(ClaimContext claim, decimal amount)
    {
        if (amount <= 0 || amount > claim.Amount)
            throw new ArgumentOutOfRangeException(nameof(amount), $"Must be 1..{claim.Amount}");
        claim.ApprovedAmount = amount;
        claim.TransitionTo(ApprovedState.Instance);
    }

    public void Reject(ClaimContext claim, string reason)
    {
        claim.RejectionReason = reason;
        claim.TransitionTo(RejectedState.Instance);
    }
}

public sealed class ApprovedState : IClaimState
{
    public static readonly ApprovedState Instance = new();
    public ClaimStatus Status => ClaimStatus.Approved;

    public void Settle(ClaimContext claim)
    {
        Console.WriteLine($"  Paying {claim.ApprovedAmount:N0} INR to {claim.HospitalName}");
        claim.TransitionTo(SettledState.Instance);
    }
}

public sealed class RejectedState : IClaimState
{
    public static readonly RejectedState Instance = new();
    public ClaimStatus Status => ClaimStatus.Rejected;
}

public sealed class SettledState : IClaimState
{
    public static readonly SettledState Instance = new();
    public ClaimStatus Status => ClaimStatus.Settled;
}

public sealed class ClaimContext(int claimId, string patientName, string hospitalName, decimal amount)
{
    private IClaimState _state = PendingState.Instance;

    public int ClaimId { get; } = claimId;
    public string PatientName { get; } = patientName;
    public string HospitalName { get; } = hospitalName;
    public decimal Amount { get; } = amount;
    public decimal ApprovedAmount { get; internal set; }
    public string? RejectionReason { get; internal set; }
    public ClaimStatus Status => _state.Status;

    // Public API simply delegates to the current state.
    public void Approve(decimal amount) => _state.Approve(this, amount);
    public void Reject(string reason)   => _state.Reject(this, reason);
    public void Settle()                => _state.Settle(this);

    internal void TransitionTo(IClaimState next)
    {
        Console.WriteLine($"  Claim {ClaimId}: {_state.Status} -> {next.Status}");
        _state = next;
    }
}

// Program.cs
var claim = new ClaimContext(1001, "Ravi Kumar", "City Care", 45_000m);
claim.Approve(40_000m);
claim.Settle();

try { claim.Reject("late"); }
catch (InvalidTransitionException ex) { Console.WriteLine($"  Error: {ex.Message}"); }

var other = new ClaimContext(1002, "Anita Desai", "Sunrise", 12_500m);
other.Reject("Policy lapsed");
try { other.Settle(); }
catch (InvalidTransitionException ex) { Console.WriteLine($"  Error: {ex.Message}"); }
```

```text
  Claim 1001: Pending -> Approved
  Paying 40,000 INR to City Care
  Claim 1001: Approved -> Settled
  Error: Cannot reject a claim that is Settled.
  Claim 1002: Pending -> Rejected
  Error: Cannot settle a claim that is Rejected.
```

**Design decisions to know**

- **Who decides the next state?** Here the *states* do (`PendingState` moves to `ApprovedState`). Alternative: the context decides, which centralises the map but brings back some conditionals.
- **Shared vs per-context state objects:** stateless states can be singletons (`Instance`). If a state holds data (for example a retry counter), create a new instance per transition.
- **Invalid transitions:** throw a specific exception (`InvalidTransitionException`) so the API layer can map it to `409 Conflict`. Alternatively expose `CanApprove` or return a `Result`.

## 5. Real-World Example

**E-commerce order:** `Pending → Paid → Shipped → Delivered`, and `Cancelled` from `Pending` or `Paid` (with a refund if paid).

```mermaid
stateDiagram-v2
    [*] --> Pending
    Pending --> Paid : Pay
    Pending --> Cancelled : Cancel
    Paid --> Shipped : Ship
    Paid --> Cancelled : Cancel / refund
    Shipped --> Delivered : Deliver
    Delivered --> [*]
    Cancelled --> [*]
```

```csharp
namespace Shop.Orders;

public enum OrderStatus { Pending, Paid, Shipped, Delivered, Cancelled }

public abstract class OrderState
{
    public abstract OrderStatus Status { get; }
    public virtual Task PayAsync(Order o, IPaymentGateway pay, CancellationToken ct)    => Invalid("pay");
    public virtual Task ShipAsync(Order o, string trackingNo, CancellationToken ct)     => Invalid("ship");
    public virtual Task DeliverAsync(Order o, CancellationToken ct)                     => Invalid("deliver");
    public virtual Task CancelAsync(Order o, IPaymentGateway pay, CancellationToken ct) => Invalid("cancel");

    private Task Invalid(string action) =>
        throw new InvalidOperationException($"Cannot {action} an order that is {Status}.");

    // Rebuild the state object from the persisted enum.
    public static OrderState From(OrderStatus s) => s switch
    {
        OrderStatus.Pending   => new PendingOrder(),
        OrderStatus.Paid      => new PaidOrder(),
        OrderStatus.Shipped   => new ShippedOrder(),
        OrderStatus.Delivered => new DeliveredOrder(),
        OrderStatus.Cancelled => new CancelledOrder(),
        _ => throw new ArgumentOutOfRangeException(nameof(s))
    };
}

public sealed class PendingOrder : OrderState
{
    public override OrderStatus Status => OrderStatus.Pending;

    public override async Task PayAsync(Order o, IPaymentGateway pay, CancellationToken ct)
    {
        o.PaymentId = await pay.ChargeAsync(o.Total, "INR", ct);
        o.SetState(new PaidOrder());
    }

    public override Task CancelAsync(Order o, IPaymentGateway pay, CancellationToken ct)
    {
        o.SetState(new CancelledOrder());               // nothing to refund
        return Task.CompletedTask;
    }
}

public sealed class PaidOrder : OrderState
{
    public override OrderStatus Status => OrderStatus.Paid;

    public override Task ShipAsync(Order o, string trackingNo, CancellationToken ct)
    {
        o.TrackingNo = trackingNo;
        o.SetState(new ShippedOrder());
        return Task.CompletedTask;
    }

    public override async Task CancelAsync(Order o, IPaymentGateway pay, CancellationToken ct)
    {
        await pay.RefundAsync(o.PaymentId!, o.Total, ct);   // behaviour differs from Pending.Cancel
        o.SetState(new CancelledOrder());
    }
}

public sealed class ShippedOrder : OrderState
{
    public override OrderStatus Status => OrderStatus.Shipped;
    public override Task DeliverAsync(Order o, CancellationToken ct)
    {
        o.DeliveredAt = DateTimeOffset.UtcNow;
        o.SetState(new DeliveredOrder());
        return Task.CompletedTask;
    }
}

public sealed class DeliveredOrder : OrderState { public override OrderStatus Status => OrderStatus.Delivered; }
public sealed class CancelledOrder : OrderState { public override OrderStatus Status => OrderStatus.Cancelled; }
```

### Persisting state with EF Core

Store the **enum**, not the state object. Rebuild the state object lazily from the enum after loading.

```csharp
public class Order
{
    private OrderState? _state;

    public int Id { get; private set; }
    public decimal Total { get; init; }
    public string? PaymentId { get; internal set; }
    public string? TrackingNo { get; internal set; }
    public DateTimeOffset? DeliveredAt { get; internal set; }

    // Persisted column. EF sets it when materialising the entity.
    public OrderStatus Status { get; private set; } = OrderStatus.Pending;

    private OrderState State => _state ??= OrderState.From(Status);

    internal void SetState(OrderState next) { _state = next; Status = next.Status; }

    public Task PayAsync(IPaymentGateway pay, CancellationToken ct = default)     => State.PayAsync(this, pay, ct);
    public Task ShipAsync(string trackingNo, CancellationToken ct = default)      => State.ShipAsync(this, trackingNo, ct);
    public Task DeliverAsync(CancellationToken ct = default)                      => State.DeliverAsync(this, ct);
    public Task CancelAsync(IPaymentGateway pay, CancellationToken ct = default)  => State.CancelAsync(this, pay, ct);
}

public sealed class ShopDb(DbContextOptions<ShopDb> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        b.Entity<Order>(e =>
        {
            e.Property(o => o.Status).HasConversion<string>().HasMaxLength(20); // "Paid" not 1: readable, reorder-safe
            e.Property(o => o.Total).HasPrecision(18, 2);
            e.Property(o => o.Status).IsConcurrencyToken();  // two requests can't both move from Paid
        });
    }
}
```

```csharp
// ASP.NET Core endpoints
app.MapPost("/orders/{id:int}/cancel", async (int id, ShopDb db, IPaymentGateway pay, CancellationToken ct) =>
{
    var order = await db.Orders.FindAsync([id], ct);
    if (order is null) return Results.NotFound();
    try
    {
        await order.CancelAsync(pay, ct);
        await db.SaveChangesAsync(ct);
        return Results.Ok(new { order.Id, Status = order.Status.ToString() });
    }
    catch (InvalidOperationException ex)
    {
        return Results.Conflict(new { error = ex.Message });   // 409
    }
    catch (DbUpdateConcurrencyException)
    {
        return Results.Conflict(new { error = "Order changed by another request, reload and retry." });
    }
});
```

```text
POST /orders/7/cancel   (order 7 is Shipped)
409 Conflict  { "error": "Cannot cancel an order that is Shipped." }
```

## 6. Variations

### Table-driven state machine

When transitions carry little behaviour, a transition table is shorter than a class per state, and the full map is visible in one place.

```csharp
public enum ClaimTrigger { Approve, Reject, Settle, Reopen }

public sealed class ClaimStateMachine(ClaimStatus initial = ClaimStatus.Pending)
{
    private static readonly Dictionary<(ClaimStatus From, ClaimTrigger On), ClaimStatus> Transitions = new()
    {
        [(ClaimStatus.Pending,  ClaimTrigger.Approve)] = ClaimStatus.Approved,
        [(ClaimStatus.Pending,  ClaimTrigger.Reject)]  = ClaimStatus.Rejected,
        [(ClaimStatus.Approved, ClaimTrigger.Settle)]  = ClaimStatus.Settled,
        [(ClaimStatus.Rejected, ClaimTrigger.Reopen)]  = ClaimStatus.Pending,
    };

    public ClaimStatus Current { get; private set; } = initial;

    public bool CanFire(ClaimTrigger t) => Transitions.ContainsKey((Current, t));

    public void Fire(ClaimTrigger t) =>
        Current = Transitions.TryGetValue((Current, t), out var next)
            ? next
            : throw new InvalidOperationException($"{t} is not allowed when {Current}");
}

var sm = new ClaimStateMachine();
sm.Fire(ClaimTrigger.Reject);   // Rejected
sm.Fire(ClaimTrigger.Reopen);   // Pending
sm.CanFire(ClaimTrigger.Settle); // false
```

A switch expression on a tuple is an equally compact form:

```csharp
static ClaimStatus Next(ClaimStatus s, ClaimTrigger t) => (s, t) switch
{
    (ClaimStatus.Pending,  ClaimTrigger.Approve) => ClaimStatus.Approved,
    (ClaimStatus.Pending,  ClaimTrigger.Reject)  => ClaimStatus.Rejected,
    (ClaimStatus.Approved, ClaimTrigger.Settle)  => ClaimStatus.Settled,
    _ => throw new InvalidOperationException($"{t} not allowed in {s}")
};
```

### The Stateless library

[Stateless](https://github.com/dotnet-state-machine/stateless) (NuGet `Stateless`) is a popular fluent state machine library: guards, entry/exit actions, parameterised triggers, external state storage and DOT/Mermaid graph export.

```csharp
var claim = new ClaimRow { Status = ClaimStatus.Pending };   // EF entity
var machine = new StateMachine<ClaimStatus, ClaimTrigger>(
    () => claim.Status, s => claim.Status = s);              // external storage: reads/writes the entity

machine.Configure(ClaimStatus.Pending)
       .PermitIf(ClaimTrigger.Approve, ClaimStatus.Approved, () => claim.Amount <= 500_000m, "within limit")
       .Permit(ClaimTrigger.Reject, ClaimStatus.Rejected);

machine.Configure(ClaimStatus.Approved)
       .OnEntry(() => Console.WriteLine("Notify hospital"))
       .Permit(ClaimTrigger.Settle, ClaimStatus.Settled);

machine.Fire(ClaimTrigger.Approve);          // Notify hospital
machine.CanFire(ClaimTrigger.Reject);        // false
```

Use it when you have many states, guards and entry/exit actions; hand-roll for three or four simple states.

### Hierarchical and concurrent states

Real workflows sometimes need sub-states (`Approved.AwaitingBankDetails`) or parallel regions. Stateless supports sub-states (`SubstateOf`); for long-running, persisted workflows across services look at saga/workflow engines (MassTransit sagas, Durable Functions, Temporal).

## 7. Where .NET Uses It

- **`async`/`await`**: the compiler turns every async method into a state machine struct (`IAsyncStateMachine`) with a `<>1__state` field and a `MoveNext` that switches on it.
- **`yield return` iterators**: also compiled to a state machine class (see the Iterator page).
- **`Task.Status`** (`Created`, `WaitingForActivation`, `Running`, `RanToCompletion`, `Faulted`, `Canceled`) and `CancellationTokenSource` behave differently per state.
- **`HubConnection` (SignalR client)**: `Disconnected`, `Connecting`, `Connected`, `Reconnecting`; `SendAsync` throws when not connected.
- **EF Core `EntityState`**: `Added`, `Modified`, `Unchanged`, `Deleted`, `Detached`; `SaveChanges` generates different SQL per state.
- **`Stream`** after `Dispose`: operations throw `ObjectDisposedException`. **`HttpRequestMessage`** cannot be sent twice.
- **Circuit breakers** (Polly / `Microsoft.Extensions.Http.Resilience`): Closed, Open, Half-Open, with different behaviour for each call.

These are mostly enum-plus-switch implementations internally; the *concept* is State, the GoF class-per-state form is one way to implement it.

## 8. When to Use and When Not To

**Use when**

- An object's behaviour depends heavily on its state and the same `switch (Status)` appears in many methods.
- There are clear lifecycle rules (claims, orders, tickets, approvals, documents).
- States have meaningful behaviour (side effects, refunds, notifications), not just a label change.
- You expect new states to be added over time.

**Avoid when**

- There are two or three states with trivial behaviour: an enum and a guard clause is clearer.
- Only the transition map matters, not behaviour: use a table or Stateless.
- The state classes would just be data holders.

**Pitfalls**

- Persisting the state object instead of the enum; persist the enum and rebuild.
- Storing enums as integers and later reordering members; prefer string conversion.
- Concurrency: two requests both move an order from `Paid`; use a concurrency token.
- States reaching into the context's private details: expose a narrow `internal` API (`TransitionTo`, setters).
- Missing transitions failing silently; always throw or return a failure for invalid ones.
- Side effects done before the transition succeeds (charging a card, then failing to save): use the outbox pattern or transactions.

## 9. Related Patterns

| | State | Strategy |
| --- | --- | --- |
| Who chooses the object | The context/states themselves, as transitions happen | The client, usually once (configuration, DI) |
| Do implementations know each other? | Yes, a state often creates the next state | No, strategies are independent |
| Changes over the object's life | Frequently, as part of normal behaviour | Rarely |
| Number of operations | Usually several (Approve, Reject, Settle) | Usually one (`Calculate`, `Pay`) |
| Purpose | Model a lifecycle | Pick an algorithm |
| Structure | Identical: context delegates to an interface | Identical |

- **Singleton / Flyweight:** stateless state objects can be shared (`PendingState.Instance`).
- **Memento:** can snapshot the context including its state for undo.
- **Command:** triggers are often commands (`ApproveClaimCommand`) that fire transitions.
- **Observer / domain events:** raise `ClaimApproved` on transition so other parts of the system react.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Replace `switch (Status)` in many methods with one class per state.
- The context delegates to its current state; transitions swap the state object.
- Invalid transitions throw a specific exception (map to HTTP 409) or return a result.
- Persist the enum (as a string), rebuild the state object on load, protect with a concurrency token.
- For simple maps use a transition table or switch expression; for complex ones use Stateless.
- State and Strategy look identical in UML; the difference is who switches and how often.

**Cheat sheet**

```csharp
public interface IState
{
    string Name { get; }
    void Next(Context c) => throw new InvalidOperationException($"Cannot go next from {Name}");
}
public sealed class Draft : IState
{
    public string Name => "Draft";
    public void Next(Context c) => c.TransitionTo(new Published());
}
public sealed class Published : IState { public string Name => "Published"; }

public sealed class Context
{
    private IState _state = new Draft();
    public string Status => _state.Name;
    public void Next() => _state.Next(this);
    internal void TransitionTo(IState s) => _state = s;
}
```

**Checklist**

- [ ] Explain State and its participants
- [ ] Refactor a switch-heavy class into state classes
- [ ] Draw the claim lifecycle as a mermaid `stateDiagram-v2`
- [ ] Throw and handle an invalid-transition exception (409)
- [ ] Persist the state as a string enum with EF Core and rebuild on load
- [ ] Write a table-driven state machine
- [ ] Configure a Stateless machine with a guard and `OnEntry`
- [ ] Compare State vs Strategy
- [ ] Name .NET features built as state machines

**Interview questions (short answers)**

1. **What is the State pattern?** An object delegates behaviour to a state object and swaps it when its state changes, so its behaviour changes with its state.
2. **What problem does it solve?** Repeated `switch`/`if` on a status field across many methods.
3. **Who triggers transitions?** Usually the concrete states (they know the next state); sometimes the context.
4. **How do you handle an invalid transition?** Throw a specific exception (or return a failure result); default interface methods or a base class make "invalid" the default.
5. **State vs Strategy?** Same structure; State switches itself during the object's life and states know each other, Strategy is chosen by the client and strategies are independent.
6. **How do you persist a state-pattern entity?** Store the enum (as a string), rebuild the state object from it after loading.
7. **Should state objects be singletons?** They can be if they hold no data; otherwise create new instances.
8. **What is a table-driven state machine?** A dictionary or switch expression mapping (state, trigger) to the next state.
9. **What is Stateless?** A .NET library for fluent state machines with guards, entry/exit actions and external storage.
10. **How does the compiler use state machines?** `async` methods and `yield` iterators become generated state machines with a `MoveNext` method.
11. **How do you prevent concurrent conflicting transitions?** Optimistic concurrency (row version or concurrency token on `Status`) and return 409 on conflict.
12. **When is the pattern overkill?** Two or three states with trivial behaviour; an enum and guard clause is enough.
13. **Does State violate Open/Closed when adding a state?** Less than switches: you add a class and update only the states that transition to it.
14. **How would you notify other systems on transition?** Raise a domain event in `TransitionTo` and publish it after saving (outbox).
