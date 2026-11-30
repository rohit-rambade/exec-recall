# Observer

Let one object notify many others when something happens, without knowing who they are: C# events and `EventHandler<TEventArgs>`, unsubscribing and memory leaks, `IObservable<T>` and Rx, domain events after `SaveChanges`, and how Observer compares with Mediator and a message bus.

## 1. Intent

**Observer** defines a one-to-many dependency so that when one object (the **subject**) changes state, all its dependents (**observers**) are notified automatically. The subject knows only that observers implement a notification contract; it does not know what they do.

**Analogy:** a newspaper subscription. The publisher prints the paper once; everyone on the subscription list gets a copy. People subscribe and unsubscribe without the publisher changing how it prints.

In C# the pattern is built into the language: an `event` is a list of subscriber delegates, `+=` subscribes and `-=` unsubscribes.

## 2. The Problem

When a claim is approved, several things must happen: email the patient, SMS the hospital, write an audit record, update the dashboard. The naive version calls each of them directly.

```csharp
public class ClaimService(EmailSender email, SmsSender sms, AuditLog audit, DashboardHub hub)
{
    public void Approve(Claim claim, decimal amount)
    {
        claim.ApprovedAmount = amount;
        claim.Status = ClaimStatus.Approved;

        email.Send(claim.PatientEmail, $"Claim {claim.ClaimId} approved for {amount:N0}");
        sms.Send(claim.HospitalPhone, $"Claim {claim.ClaimId} approved");
        audit.Write($"Claim {claim.ClaimId} approved by system");
        hub.Refresh();
        // Next sprint: WhatsApp, analytics, fraud model feedback...
    }
}
```

**The pain**

- `ClaimService` depends on every notification channel and changes whenever one is added.
- A failure in SMS can stop the audit write (and the approval) unless you add try/catch everywhere.
- The same notifications are needed on Reject and Settle, so the calls are duplicated.
- Testing approval needs four fakes.

## 3. Structure

```mermaid
classDiagram
    class ISubject {
        <<interface>>
        +Subscribe(IObserver)
        +Unsubscribe(IObserver)
        +Notify()
    }
    class IObserver {
        <<interface>>
        +Update(event)
    }
    class ConcreteSubject {
        -observers : List~IObserver~
        -state
    }
    class EmailObserver
    class SmsObserver
    class AuditObserver
    ISubject <|.. ConcreteSubject
    IObserver <|.. EmailObserver
    IObserver <|.. SmsObserver
    IObserver <|.. AuditObserver
    ConcreteSubject o--> IObserver : notifies
```

| Participant | Role | In our example |
| --- | --- | --- |
| Subject | Keeps the list of observers and raises notifications | `Claim` / `ClaimWorkflow` with `StatusChanged` event |
| Observer | Contract for receiving notifications | `EventHandler<ClaimStatusChangedEventArgs>` or `IClaimStatusObserver` |
| Concrete observers | React to the change | `EmailNotifier`, `SmsNotifier`, `AuditLogger` |
| Event data | What changed | `ClaimStatusChangedEventArgs` |

## 4. Implementation

The idiomatic C# version uses an `event` of type `EventHandler<TEventArgs>`.

```csharp
namespace Claims.Observer;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

public sealed class ClaimStatusChangedEventArgs(int claimId, ClaimStatus oldStatus, ClaimStatus newStatus, decimal approvedAmount) : EventArgs
{
    public int ClaimId { get; } = claimId;
    public ClaimStatus OldStatus { get; } = oldStatus;
    public ClaimStatus NewStatus { get; } = newStatus;
    public decimal ApprovedAmount { get; } = approvedAmount;
}

// Subject
public sealed class ClaimWorkflow
{
    public event EventHandler<ClaimStatusChangedEventArgs>? StatusChanged;

    public void ChangeStatus(Claim claim, ClaimStatus newStatus, decimal approvedAmount = 0m)
    {
        var old = claim.Status;
        claim.Status = newStatus;
        claim.ApprovedAmount = approvedAmount;
        OnStatusChanged(new ClaimStatusChangedEventArgs(claim.ClaimId, old, newStatus, approvedAmount));
    }

    // Standard pattern: On<Event> method (protected virtual in unsealed classes), null-conditional invoke
    private void OnStatusChanged(ClaimStatusChangedEventArgs e) => StatusChanged?.Invoke(this, e);
}

public sealed class Claim(int claimId, string patientName)
{
    public int ClaimId { get; } = claimId;
    public string PatientName { get; } = patientName;
    public ClaimStatus Status { get; set; } = ClaimStatus.Pending;
    public decimal ApprovedAmount { get; set; }
}

// Observers
public sealed class EmailNotifier
{
    public void OnStatusChanged(object? sender, ClaimStatusChangedEventArgs e) =>
        Console.WriteLine($"  [Email] Claim {e.ClaimId} is now {e.NewStatus}");
}

public sealed class SmsNotifier
{
    public void OnStatusChanged(object? sender, ClaimStatusChangedEventArgs e)
    {
        if (e.NewStatus == ClaimStatus.Approved)                       // observers filter themselves
            Console.WriteLine($"  [SMS]   Claim {e.ClaimId} approved: INR {e.ApprovedAmount:N0}");
    }
}

public sealed class AuditLogger
{
    public void OnStatusChanged(object? sender, ClaimStatusChangedEventArgs e) =>
        Console.WriteLine($"  [Audit] {e.ClaimId}: {e.OldStatus} -> {e.NewStatus}");
}
```

```csharp
using Claims.Observer;

var workflow = new ClaimWorkflow();
var email = new EmailNotifier();
var sms = new SmsNotifier();
var audit = new AuditLogger();

workflow.StatusChanged += email.OnStatusChanged;
workflow.StatusChanged += sms.OnStatusChanged;
workflow.StatusChanged += audit.OnStatusChanged;

var claim = new Claim(1001, "Ravi Kumar");
Console.WriteLine("Approve:");
workflow.ChangeStatus(claim, ClaimStatus.Approved, 40_000m);

workflow.StatusChanged -= sms.OnStatusChanged;                        // unsubscribe
Console.WriteLine("Settle (SMS unsubscribed):");
workflow.ChangeStatus(claim, ClaimStatus.Settled, 40_000m);
```

```text
Approve:
  [Email] Claim 1001 is now Approved
  [SMS]   Claim 1001 approved: INR 40,000
  [Audit] 1001: Pending -> Approved
Settle (SMS unsubscribed):
  [Email] Claim 1001 is now Settled
  [Audit] 1001: Approved -> Settled
```

**Points about C# events**

- `event` restricts outsiders to `+=` and `-=`; only the declaring class can raise it or clear it.
- Handlers run **synchronously, in subscription order, on the raising thread**.
- If one handler throws, later handlers do **not** run, and the exception reaches the publisher. Catch inside handlers, or iterate `GetInvocationList()` with try/catch per handler.
- `StatusChanged?.Invoke(this, e)` copies the delegate before calling, which avoids a race with another thread unsubscribing.
- `async void` handlers are allowed for events but exceptions in them crash the process; avoid them in server code.

## 5. Real-World Example

**Domain events dispatched after `SaveChanges`.** In an ASP.NET Core app, entities record events; after the database transaction commits, a dispatcher sends each event to every registered handler (observer) from DI. Handlers never run if the save fails.

```csharp
namespace Claims.Domain;

public interface IDomainEvent;

public sealed record ClaimApproved(int ClaimId, string PolicyNo, decimal ApprovedAmount) : IDomainEvent;

public abstract class Entity
{
    private readonly List<IDomainEvent> _events = [];
    public IReadOnlyList<IDomainEvent> DomainEvents => _events;
    protected void Raise(IDomainEvent e) => _events.Add(e);
    public void ClearEvents() => _events.Clear();
}

public sealed class Claim : Entity
{
    public int ClaimId { get; private set; }
    public string PolicyNo { get; private set; } = "";
    public decimal Amount { get; private set; }
    public decimal ApprovedAmount { get; private set; }
    public ClaimStatus Status { get; private set; }

    public void Approve(decimal amount)
    {
        if (Status != ClaimStatus.Pending) throw new InvalidOperationException("Only pending claims can be approved.");
        (ApprovedAmount, Status) = (amount, ClaimStatus.Approved);
        Raise(new ClaimApproved(ClaimId, PolicyNo, amount));
    }
}

// Observer contract
public interface IDomainEventHandler<in TEvent> where TEvent : IDomainEvent
{
    Task HandleAsync(TEvent e, CancellationToken ct);
}

public sealed class SendApprovalEmail(IEmailSender email) : IDomainEventHandler<ClaimApproved>
{
    public Task HandleAsync(ClaimApproved e, CancellationToken ct) =>
        email.SendAsync("patient@example.com", $"Claim {e.ClaimId} approved for INR {e.ApprovedAmount:N0}", ct);
}

public sealed class WriteApprovalAudit(AuditDbContext audit) : IDomainEventHandler<ClaimApproved>
{
    public async Task HandleAsync(ClaimApproved e, CancellationToken ct)
    {
        audit.Entries.Add(new AuditEntry($"Claim {e.ClaimId} approved", DateTimeOffset.UtcNow));
        await audit.SaveChangesAsync(ct);
    }
}
```

**Dispatcher and DbContext**

```csharp
public sealed class DomainEventDispatcher(IServiceProvider sp, ILogger<DomainEventDispatcher> log)
{
    public async Task DispatchAsync(IEnumerable<IDomainEvent> events, CancellationToken ct)
    {
        foreach (var e in events)
        {
            var handlerType = typeof(IDomainEventHandler<>).MakeGenericType(e.GetType());
            foreach (dynamic handler in sp.GetServices(handlerType))
            {
                try { await handler.HandleAsync((dynamic)e, ct); }
                catch (Exception ex) { log.LogError(ex, "Handler {H} failed for {E}", handler.GetType().Name, e); }
            }
        }
    }
}

public sealed class ClaimsDbContext(DbContextOptions<ClaimsDbContext> o, DomainEventDispatcher dispatcher) : DbContext(o)
{
    public DbSet<Claim> Claims => Set<Claim>();

    public override async Task<int> SaveChangesAsync(CancellationToken ct = default)
    {
        var entities = ChangeTracker.Entries<Entity>().Select(x => x.Entity).Where(x => x.DomainEvents.Count > 0).ToList();
        var events = entities.SelectMany(x => x.DomainEvents).ToList();
        entities.ForEach(x => x.ClearEvents());

        var result = await base.SaveChangesAsync(ct);     // commit first
        await dispatcher.DispatchAsync(events, ct);        // then notify observers
        return result;
    }
}
```

```csharp
builder.Services.AddScoped<DomainEventDispatcher>();
builder.Services.AddScoped<IDomainEventHandler<ClaimApproved>, SendApprovalEmail>();
builder.Services.AddScoped<IDomainEventHandler<ClaimApproved>, WriteApprovalAudit>();
builder.Services.AddDbContext<ClaimsDbContext>(o => o.UseSqlServer(conn));
```

Adding WhatsApp is now one new handler class and one registration; `Claim` and `ClaimsDbContext` do not change.

**Reliability note.** If the process crashes between commit and dispatch, the email is lost. For must-deliver side effects use the **Outbox pattern**: save events to an outbox table in the same transaction, and let a background service publish them (see the Enterprise & Architectural Patterns page and "Microservices with .NET Aspire" in the Web API section). Use a static typed dispatch or a source generator instead of `dynamic` if you need AOT or maximum performance.

## 6. Variations

**Interface-based observer (classic GoF)**

```csharp
public interface IClaimObserver { void OnStatusChanged(Claim claim, ClaimStatus old); }

public sealed class ClaimSubject
{
    private readonly List<IClaimObserver> _observers = [];
    public IDisposable Subscribe(IClaimObserver o)
    {
        _observers.Add(o);
        return new Unsubscriber(() => _observers.Remove(o));   // caller disposes to unsubscribe
    }
    public void Notify(Claim c, ClaimStatus old) { foreach (var o in _observers.ToArray()) o.OnStatusChanged(c, old); }

    private sealed class Unsubscriber(Action dispose) : IDisposable { public void Dispose() => dispose(); }
}
```

Iterating a copy (`ToArray()`) lets observers unsubscribe during notification without "collection was modified" errors.

**`IObservable<T>` / `IObserver<T>` (BCL) and Rx.** .NET has push-based interfaces: `IObservable<T>.Subscribe(IObserver<T>)` returns an `IDisposable`; observers get `OnNext`, `OnError`, `OnCompleted`. Reactive Extensions (`System.Reactive`) adds LINQ operators over event streams.

```csharp
using System.Reactive.Linq;
using System.Reactive.Subjects;

var statusChanges = new Subject<ClaimStatusChangedEventArgs>();

using var bigApprovals = statusChanges
    .Where(e => e.NewStatus == ClaimStatus.Approved && e.ApprovedAmount > 100_000m)
    .Throttle(TimeSpan.FromSeconds(1))
    .Subscribe(e => Console.WriteLine($"Review large approval {e.ClaimId}"));

statusChanges.OnNext(new(1002, ClaimStatus.Pending, ClaimStatus.Approved, 250_000m));
```

**Unsubscribing and memory leaks.** The subject's delegate list holds a strong reference to each subscriber. If a long-lived publisher (a singleton service, a static event) has a short-lived subscriber (a page, a scoped service), the subscriber can never be garbage collected.

```csharp
public sealed class DashboardWidget : IDisposable
{
    private readonly ClaimWorkflow _workflow;
    public DashboardWidget(ClaimWorkflow workflow)
    {
        _workflow = workflow;
        _workflow.StatusChanged += OnChanged;       // singleton now references this widget
    }
    private void OnChanged(object? s, ClaimStatusChangedEventArgs e) { /* refresh */ }
    public void Dispose() => _workflow.StatusChanged -= OnChanged;   // ALWAYS unsubscribe
}
```

- Lambdas subscribed with `+=` cannot be removed unless you keep the delegate in a variable.
- Prefer `IDisposable` subscriptions so `using` handles cleanup.

**Weak events (briefly).** A weak event holds subscribers via `WeakReference` so they can be collected even if they forget to unsubscribe. WPF has `WeakEventManager<TSource, TEventArgs>`; CommunityToolkit.Mvvm's `WeakReferenceMessenger` works similarly. They cost more and fire until the GC runs, so explicit unsubscribe is still preferred.

**Async observers.** Events are synchronous. For async work use an interface returning `Task` (as with `IDomainEventHandler<T>`), or push to a `Channel<T>` and let a background service process notifications.

## 7. Where .NET Uses It

| .NET feature | Subject and observers |
| --- | --- |
| C# `event` / `EventHandler<TEventArgs>` | Everywhere: `Timer.Elapsed`, `Process.Exited`, `FileSystemWatcher.Changed`, `AppDomain.UnhandledException` |
| `INotifyPropertyChanged`, `INotifyCollectionChanged`, `ObservableCollection<T>` | Data binding in WPF, MAUI, Blazor-friendly view models |
| `IOptionsMonitor<T>.OnChange(listener)` | Notified when configuration reloads; returns `IDisposable` |
| `IChangeToken` / `ChangeToken.OnChange` | File providers and configuration signal changes |
| `DiagnosticListener` / `DiagnosticSource` | Libraries (HttpClient, ASP.NET Core, EF Core) publish diagnostics; observers subscribe via `DiagnosticListener.AllListeners` |
| `ActivityListener`, `EventListener`, `MeterListener` | Tracing, EventSource and metrics observers (OpenTelemetry builds on these) |
| `IObservable<T>` / `IObserver<T>` | BCL interfaces; Rx and `DiagnosticListener` implement them |
| `CancellationToken.Register` | Callbacks notified on cancellation |
| `IHostApplicationLifetime.ApplicationStarted/Stopping` | Lifetime notifications via cancellation tokens |
| SignalR | Server pushes to subscribed clients (observer over the network) |

```csharp
public sealed class ClaimLimitsWatcher : IDisposable
{
    private readonly IDisposable? _sub;
    public ClaimLimitsWatcher(IOptionsMonitor<ClaimLimits> monitor) =>
        _sub = monitor.OnChange(l => Console.WriteLine($"Auto-approve limit now {l.AutoApproveMax:N0}"));
    public void Dispose() => _sub?.Dispose();
}

public sealed class ClaimViewModel : INotifyPropertyChanged
{
    private ClaimStatus _status;
    public event PropertyChangedEventHandler? PropertyChanged;
    public ClaimStatus Status
    {
        get => _status;
        set { if (_status != value) { _status = value; PropertyChanged?.Invoke(this, new(nameof(Status))); } }
    }
}
```

## 8. When to Use and When Not To

**Use when**

- A change in one object must trigger an open-ended set of reactions.
- The publisher should not depend on the subscribers (different modules, plug-ins, UI).
- Subscribers come and go at run time.

**Avoid when**

- There is exactly one, fixed reaction: a direct call is clearer.
- Order of reactions matters and must be guaranteed; make it explicit instead.
- Reactions must survive crashes or cross process boundaries: use a message broker and the outbox pattern.

**Pitfalls**

- **Memory leaks** from forgotten unsubscribes on long-lived publishers.
- **Exceptions** in one handler stop the rest and bubble into the publisher.
- **Hidden control flow**: "who reacts to this?" is hard to answer by reading code. Name events clearly and keep handlers discoverable (one folder per event).
- **Cascades**: an observer that changes state and raises more events can loop or cause re-entrancy bugs.
- **Threading**: handlers run on the raising thread; UI observers must marshal to the UI thread.
- **Side effects before commit**: sending an email before `SaveChanges` succeeds tells the patient about an approval that never happened.

## 9. Related Patterns

| Aspect | Observer (events) | Mediator | Message bus / broker |
| --- | --- | --- | --- |
| Scope | In-process, one subject to many observers | In-process, many components talk through one hub | Across processes and services |
| Coupling | Observers know the subject (subscribe to it) | Components know only the mediator | Producers and consumers know only message contracts and topics |
| Delivery | Synchronous, in memory | Usually synchronous, in memory | Asynchronous, durable, retries |
| Failure | Lost if the process dies | Lost if the process dies | Persisted; at-least-once delivery |
| Example | `StatusChanged` event, `INotifyPropertyChanged` | MediatR `INotification`, chat room | RabbitMQ, Azure Service Bus, Kafka, MassTransit |

- **Publish/subscribe** is Observer with a broker in the middle so publishers and subscribers do not know each other.
- **Command** can be the payload observers send; **Chain of Responsibility** passes a request to one handler, Observer notifies all.
- **Strategy** swaps one algorithm; Observer fans out to many reactions.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Observer = one-to-many notification; the subject does not know what observers do.
- C# events (`event EventHandler<TEventArgs>`) are the built-in implementation; raise with `?.Invoke(this, e)`.
- Handlers run synchronously, in order, and one exception stops the rest.
- Always unsubscribe from long-lived publishers or you leak memory; return `IDisposable` from subscribe methods.
- `IObservable<T>`/`IObserver<T>` and Rx are push-based streams with LINQ operators.
- Domain events: collect on entities, dispatch after `SaveChanges`, use the outbox for guaranteed delivery.
- Observer is in-process; message buses are the distributed version.

**Cheat sheet**

```csharp
public sealed class OrderPlacedEventArgs(int orderId) : EventArgs { public int OrderId { get; } = orderId; }

public sealed class OrderService
{
    public event EventHandler<OrderPlacedEventArgs>? OrderPlaced;
    public void Place(int id) { /* save */ OrderPlaced?.Invoke(this, new(id)); }
}

var svc = new OrderService();
EventHandler<OrderPlacedEventArgs> handler = (s, e) => Console.WriteLine($"Email for {e.OrderId}");
svc.OrderPlaced += handler;     // subscribe
svc.Place(42);
svc.OrderPlaced -= handler;     // unsubscribe (keep the delegate reference)

// DI-based observers
public interface IHandler<in T> { Task HandleAsync(T e, CancellationToken ct); }
// services.AddScoped<IHandler<OrderPlaced>, EmailHandler>();
// foreach (var h in sp.GetServices<IHandler<OrderPlaced>>()) await h.HandleAsync(e, ct);
```

**Checklist**

- [ ] Declare an event with `EventHandler<TEventArgs>` and raise it safely
- [ ] Subscribe three observers and unsubscribe one
- [ ] Explain why a forgotten `-=` leaks memory
- [ ] Return an `IDisposable` subscription from a custom subject
- [ ] Handle an exception in one handler without stopping others
- [ ] Implement domain events dispatched after `SaveChangesAsync`
- [ ] Use `IOptionsMonitor<T>.OnChange` and dispose the subscription
- [ ] Write a small Rx query over a `Subject<T>`
- [ ] Recite Observer vs Mediator vs message bus

**Interview questions (short answers)**

1. **What is the Observer pattern?** A behavioural pattern where a subject notifies a list of observers automatically when its state changes.
2. **How does C# support it?** Through delegates and the `event` keyword; `+=` subscribes, `-=` unsubscribes.
3. **Why use `event` instead of a public delegate field?** `event` prevents outsiders from invoking it or overwriting the list with `=`.
4. **What is `EventHandler<TEventArgs>`?** The standard delegate `(object? sender, TEventArgs e)` for .NET events.
5. **Why `?.Invoke`?** It avoids a null check race when the last subscriber unsubscribes on another thread.
6. **How do events cause memory leaks?** The publisher holds strong references to subscribers; a long-lived publisher keeps short-lived subscribers alive until they unsubscribe.
7. **What is a weak event?** A subscription held through a weak reference so the subscriber can be collected, e.g. WPF `WeakEventManager`.
8. **What happens if a handler throws?** Remaining handlers are skipped and the exception propagates to the raiser.
9. **What are `IObservable<T>` and `IObserver<T>`?** BCL push-based interfaces with `OnNext`, `OnError`, `OnCompleted`; Rx builds LINQ over them.
10. **Why dispatch domain events after `SaveChanges`?** So side effects run only if the data was actually committed.
11. **How do you guarantee delivery?** The Outbox pattern: store events in the same transaction and publish them from a background worker.
12. **Observer vs Mediator?** Observer broadcasts from a subject to subscribers; Mediator centralises communication between many components.
13. **Observer vs message bus?** Observer is in-process and synchronous; a bus is cross-process, asynchronous and durable.
14. **Name .NET examples.** `INotifyPropertyChanged`, `IOptionsMonitor.OnChange`, `IChangeToken`, `DiagnosticListener`, `FileSystemWatcher` events, `CancellationToken.Register`.
15. **Are event handlers async?** No; they run synchronously. `async void` handlers fire and forget and their exceptions crash the process.
