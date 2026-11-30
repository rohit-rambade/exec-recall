# Mediator

Centralise how a group of objects communicate so they stop referring to each other directly. Covers the classic GoF mediator (a chat room and UI controls), then the in-process request/response mediator used in ASP.NET Core: a hand-rolled one, MediatR with notifications and pipeline behaviours, its licensing change and alternatives, and Mediator vs Observer vs Facade.

## 1. Intent

**Mediator** defines an object that encapsulates how a set of objects (*colleagues*) interact. Colleagues talk only to the mediator, never to each other, which turns a many-to-many web of references into a hub-and-spoke shape. Colleagues become reusable and the interaction rules live in one place.

**Analogy:** air traffic control. Pilots don't negotiate runway use with every other plane; they talk to the tower, and the tower coordinates everyone. Remove the tower and every plane needs to know about every other plane.

## 2. The Problem

A claim-entry screen where controls update each other directly.

```csharp
public class PolicyDropdown
{
    public HospitalList Hospitals { get; set; } = null!;
    public AmountBox Amount { get; set; } = null!;
    public SubmitButton Submit { get; set; } = null!;

    public void Select(string policyNo)
    {
        Hospitals.LoadNetworkHospitals(policyNo);  // knows HospitalList
        Amount.SetLimit(policyNo == "POL-GOLD" ? 500_000m : 200_000m); // knows AmountBox
        Submit.Enabled = false;                     // knows SubmitButton
    }
}

public class AmountBox
{
    public SubmitButton Submit { get; set; } = null!;
    public PolicyDropdown Policy { get; set; } = null!;
    // ...also reaches into Submit and Policy
}
// Every control references several others: N controls => up to N*(N-1) dependencies.
```

**Pain points**

- Controls cannot be reused on another screen because they are wired to specific siblings.
- The "when X changes, update Y and Z" rules are scattered across every control.
- Adding a control means editing the others.

The same tangle appears in services: an `OrderService` that calls `InventoryService`, `PaymentService`, `EmailService` and `LoyaltyService`, each of which calls some of the others.

## 3. Structure

```mermaid
classDiagram
    class IClaimFormMediator {
        <<interface>>
        +Notify(sender, eventName)
    }
    class ClaimFormMediator {
        +Policy PolicyDropdown
        +Hospitals HospitalList
        +Amount AmountBox
        +Submit SubmitButton
        +Notify(sender, eventName)
    }
    class FormControl {
        <<abstract>>
        #IClaimFormMediator Mediator
    }
    class PolicyDropdown
    class HospitalList
    class AmountBox
    class SubmitButton
    IClaimFormMediator <|.. ClaimFormMediator
    FormControl <|-- PolicyDropdown
    FormControl <|-- HospitalList
    FormControl <|-- AmountBox
    FormControl <|-- SubmitButton
    FormControl --> IClaimFormMediator : notifies
    ClaimFormMediator --> PolicyDropdown
    ClaimFormMediator --> HospitalList
    ClaimFormMediator --> AmountBox
    ClaimFormMediator --> SubmitButton
```

| Participant | Role | In our example |
| --- | --- | --- |
| Mediator interface | Declares how colleagues notify the hub | `IClaimFormMediator` |
| Concrete mediator | Knows all colleagues and holds the coordination rules | `ClaimFormMediator` |
| Colleague | Knows only the mediator; reports events to it | `PolicyDropdown`, `HospitalList`, `AmountBox`, `SubmitButton` |

## 4. Implementation

### Classic GoF mediator: the claim form

```csharp
namespace Patterns.Mediator;

public interface IClaimFormMediator
{
    void Notify(FormControl sender, string eventName);
}

public abstract class FormControl
{
    public IClaimFormMediator? Mediator { get; set; }
}

public sealed class PolicyDropdown : FormControl
{
    public string? Selected { get; private set; }
    public void Select(string policyNo) { Selected = policyNo; Mediator?.Notify(this, "PolicyChanged"); }
}

public sealed class HospitalList : FormControl
{
    public string[] Items { get; private set; } = [];
    public string? Selected { get; private set; }
    public void Load(string[] items) { Items = items; Selected = null; Console.WriteLine($"  Hospitals: {string.Join(", ", items)}"); }
    public void Select(string name) { Selected = name; Mediator?.Notify(this, "HospitalChanged"); }
}

public sealed class AmountBox : FormControl
{
    public decimal Limit { get; set; }
    public decimal Value { get; private set; }
    public bool IsValid => Value > 0 && Value <= Limit;
    public void Enter(decimal v) { Value = v; Mediator?.Notify(this, "AmountChanged"); }
}

public sealed class SubmitButton : FormControl
{
    private bool _enabled;
    public bool Enabled
    {
        get => _enabled;
        set { if (_enabled != value) Console.WriteLine($"  Submit enabled = {value}"); _enabled = value; }
    }
}

public sealed class ClaimFormMediator : IClaimFormMediator
{
    public PolicyDropdown Policy { get; } = new();
    public HospitalList Hospitals { get; } = new();
    public AmountBox Amount { get; } = new();
    public SubmitButton Submit { get; } = new();

    public ClaimFormMediator()
    {
        foreach (FormControl c in new FormControl[] { Policy, Hospitals, Amount, Submit })
            c.Mediator = this;
    }

    // ALL the interaction rules live here.
    public void Notify(FormControl sender, string eventName)
    {
        switch (sender, eventName)
        {
            case (PolicyDropdown p, "PolicyChanged"):
                Hospitals.Load(p.Selected == "POL-GOLD" ? ["City Care", "Sunrise", "Apollo"] : ["City Care"]);
                Amount.Limit = p.Selected == "POL-GOLD" ? 500_000m : 200_000m;
                break;
        }
        Submit.Enabled = Policy.Selected is not null && Hospitals.Selected is not null && Amount.IsValid;
    }
}

// Program.cs
var form = new ClaimFormMediator();
form.Policy.Select("POL-GOLD");
form.Hospitals.Select("City Care");
form.Amount.Enter(45_000m);
form.Amount.Enter(900_000m);
```

```text
  Hospitals: City Care, Sunrise, Apollo
  Submit enabled = True
  Submit enabled = False
```

Each control is now reusable: it only knows "tell the mediator something happened". A chat room is the same shape: `User.Send(msg)` calls `room.Broadcast(this, msg)`, and the room decides who receives it (everyone, a private recipient, not blocked users).

### In-process request/response mediator: build one yourself

In ASP.NET Core, "mediator" usually means something slightly different: the caller sends a **request object** to a mediator, which finds the one **handler** for it in DI. The controller/endpoint no longer depends on specific services. This is a minimal version of what MediatR does.

```csharp
namespace Claims.Messaging;

// Contracts
public interface IRequest<TResponse>;

public interface IRequestHandler<in TRequest, TResponse> where TRequest : IRequest<TResponse>
{
    Task<TResponse> Handle(TRequest request, CancellationToken ct);
}

public interface ISender
{
    Task<TResponse> Send<TResponse>(IRequest<TResponse> request, CancellationToken ct = default);
}

// The mediator: resolves the handler for the request's runtime type.
public sealed class Sender(IServiceProvider sp) : ISender
{
    public Task<TResponse> Send<TResponse>(IRequest<TResponse> request, CancellationToken ct = default)
    {
        var handlerType = typeof(IRequestHandler<,>).MakeGenericType(request.GetType(), typeof(TResponse));
        dynamic handler = sp.GetRequiredService(handlerType);
        return handler.Handle((dynamic)request, ct);
    }
}

// A request and its handler
public record GetClaimQuery(int ClaimId) : IRequest<ClaimDto?>;
public record ClaimDto(int ClaimId, string PatientName, decimal Amount, string Status);

public sealed class GetClaimHandler(ClaimsDb db) : IRequestHandler<GetClaimQuery, ClaimDto?>
{
    public async Task<ClaimDto?> Handle(GetClaimQuery q, CancellationToken ct) =>
        await db.Claims.Where(c => c.ClaimId == q.ClaimId)
                       .Select(c => new ClaimDto(c.ClaimId, c.PatientName, c.Amount, c.Status.ToString()))
                       .FirstOrDefaultAsync(ct);
}

// Registration: scan the assembly for handlers
public static class MessagingExtensions
{
    public static IServiceCollection AddMessaging(this IServiceCollection services, Assembly assembly)
    {
        services.AddScoped<ISender, Sender>();
        var handlers = assembly.GetTypes()
            .Where(t => t is { IsAbstract: false, IsInterface: false })
            .SelectMany(t => t.GetInterfaces()
                .Where(i => i.IsGenericType && i.GetGenericTypeDefinition() == typeof(IRequestHandler<,>))
                .Select(i => (Service: i, Impl: t)));
        foreach (var (service, impl) in handlers)
            services.AddScoped(service, impl);
        return services;
    }
}

// Program.cs
builder.Services.AddMessaging(typeof(Program).Assembly);

app.MapGet("/claims/{id:int}", async (int id, ISender sender, CancellationToken ct) =>
    await sender.Send(new GetClaimQuery(id), ct) is { } dto ? Results.Ok(dto) : Results.NotFound());
```

```json
{ "claimId": 1001, "patientName": "Ravi Kumar", "amount": 45000, "status": "Approved" }
```

`dynamic` keeps the sample short; production versions cache a compiled wrapper per request type (MediatR uses a `RequestHandlerWrapperImpl<TRequest, TResponse>`) to avoid reflection on every call.

## 5. Real-World Example

**Approving a claim with MediatR:** a command, a handler, a notification with several handlers, and pipeline behaviours for logging and validation.

```csharp
// dotnet add package MediatR
using MediatR;

public record ApproveClaimCommand(int ClaimId, decimal ApprovedAmount) : IRequest<ApproveClaimResult>;
public record ApproveClaimResult(int ClaimId, string Status);

public sealed class ApproveClaimHandler(ClaimsDb db, IPublisher publisher)
    : IRequestHandler<ApproveClaimCommand, ApproveClaimResult>
{
    public async Task<ApproveClaimResult> Handle(ApproveClaimCommand cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct)
                    ?? throw new KeyNotFoundException($"Claim {cmd.ClaimId} not found");
        claim.Approve(cmd.ApprovedAmount);
        await db.SaveChangesAsync(ct);

        await publisher.Publish(new ClaimApproved(claim.ClaimId, claim.HospitalName, cmd.ApprovedAmount), ct);
        return new ApproveClaimResult(claim.ClaimId, claim.Status.ToString());
    }
}

// Notification: zero or many handlers (publish/subscribe)
public record ClaimApproved(int ClaimId, string HospitalName, decimal Amount) : INotification;

public sealed class EmailHospitalOnApproval(IEmailSender email) : INotificationHandler<ClaimApproved>
{
    public Task Handle(ClaimApproved n, CancellationToken ct) =>
        email.SendAsync($"{n.HospitalName}: claim {n.ClaimId} approved for {n.Amount:N0} INR", ct);
}

public sealed class QueueSettlementOnApproval(ISettlementQueue queue) : INotificationHandler<ClaimApproved>
{
    public Task Handle(ClaimApproved n, CancellationToken ct) => queue.EnqueueAsync(n.ClaimId, ct);
}

// Pipeline behaviour: wraps EVERY request (like middleware for handlers)
public sealed class LoggingBehavior<TRequest, TResponse>(ILogger<LoggingBehavior<TRequest, TResponse>> log)
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        log.LogInformation("Handling {Request}", typeof(TRequest).Name);
        var response = await next(ct);   // older MediatR versions: next()
        log.LogInformation("Handled {Request} in {Ms} ms", typeof(TRequest).Name, sw.ElapsedMilliseconds);
        return response;
    }
}

public sealed class ValidationBehavior<TRequest, TResponse>(IEnumerable<IValidator<TRequest>> validators)
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken ct)
    {
        var failures = validators.Select(v => v.Validate(request))
                                 .SelectMany(r => r.Errors).ToList();
        if (failures.Count > 0) throw new ValidationException(failures);   // FluentValidation
        return await next(ct);
    }
}

// Program.cs
builder.Services.AddMediatR(cfg =>
{
    cfg.RegisterServicesFromAssemblyContaining<Program>();
    cfg.AddOpenBehavior(typeof(LoggingBehavior<,>));
    cfg.AddOpenBehavior(typeof(ValidationBehavior<,>));
    // cfg.LicenseKey = builder.Configuration["MediatR:LicenseKey"];   // v13+ commercial versions
});

app.MapPost("/claims/{id:int}/approve", async (int id, ApproveRequest body, ISender sender, CancellationToken ct) =>
    Results.Ok(await sender.Send(new ApproveClaimCommand(id, body.Amount), ct)));
```

```text
info: Handling ApproveClaimCommand
info: Handled ApproveClaimCommand in 38 ms
```

**MediatR vocabulary**

| Concept | Interface | Handlers | Typical use |
| --- | --- | --- | --- |
| Request (command/query) | `IRequest<TResponse>` / `IRequest` | Exactly one `IRequestHandler<,>` | CQRS commands and queries |
| Notification | `INotification` | Zero to many `INotificationHandler<>` | In-process domain events |
| Pipeline behaviour | `IPipelineBehavior<,>` | Wraps every request | Logging, validation, transactions, caching |
| Stream request | `IStreamRequest<T>` | One handler returning `IAsyncEnumerable<T>` | Streaming results |
| Sender / publisher | `ISender`, `IPublisher`, `IMediator` (both) | n/a | Inject the narrowest one |

### Licensing note and alternatives

In 2025 MediatR's author announced that MediatR (along with AutoMapper) was moving to a **commercial licence** for newer versions (around v13), with a free tier for some users such as small companies and non-commercial use. Older versions (12.x and earlier) remain under their original Apache 2.0 licence. Check the current terms on the project's site before adopting or upgrading; they may have changed since these notes were written.

Alternatives:

| Option | Notes |
| --- | --- |
| Stay on MediatR 12.x | Still OSS; no new features or fixes |
| Hand-rolled mediator | The ~40 lines in section 4, plus decorators for behaviours. Full control, no dependency |
| `Mediator` (martinothamar/Mediator) | Source-generator based, MediatR-like API, no reflection at run time, MIT licence |
| Wolverine | Mediator plus message bus (local and transport queues, outbox); convention-based handlers |
| No mediator | Inject the application service or handler directly into the endpoint |

## 6. Variations

### Pipeline behaviours without MediatR: decorators

With a hand-rolled mediator, cross-cutting concerns are just decorators around `IRequestHandler<,>`, registered with Scrutor's `Decorate` or manually (see the Decorator page).

```csharp
public sealed class LoggingHandler<TReq, TRes>(IRequestHandler<TReq, TRes> inner, ILogger<LoggingHandler<TReq, TRes>> log)
    : IRequestHandler<TReq, TRes> where TReq : IRequest<TRes>
{
    public async Task<TRes> Handle(TReq request, CancellationToken ct)
    {
        log.LogInformation("Handling {Req}", typeof(TReq).Name);
        return await inner.Handle(request, ct);
    }
}
// services.Decorate(typeof(IRequestHandler<,>), typeof(LoggingHandler<,>));   // Scrutor
```

### Event-style mediator (pub/sub hub)

A mediator that only routes events (no responses) behaves like an event aggregator: colleagues `Publish(event)`, the hub forwards to subscribers. Prism's `IEventAggregator` and CommunityToolkit.Mvvm's `WeakReferenceMessenger` are UI examples.

```csharp
WeakReferenceMessenger.Default.Register<ClaimSelectedMessage>(this, (r, m) => LoadDetails(m.Value));
WeakReferenceMessenger.Default.Send(new ClaimSelectedMessage(1001));
```

### Pros and cons of a request/response mediator

| Pros | Cons |
| --- | --- |
| Thin endpoints/controllers: one dependency (`ISender`) | Extra indirection: "Go to definition" on `Send` doesn't find the handler |
| One class per use case (vertical slices, CQRS) | Hides dependencies: the endpoint can send anything |
| Pipeline behaviours for cross-cutting concerns | Runtime failure if a handler isn't registered |
| Handlers are easy to unit test | Reflection/DI overhead (small, but real) |
| Decouples senders from handlers | Can become a "god object" used for service-to-service calls inside handlers |
| | Licensing considerations for MediatR v13+ |

Rule: one level of `Send` per request. Handlers sending other requests through the mediator leads to hidden call chains; extract shared logic into a service instead.

## 7. Where .NET Uses It

- **ASP.NET Core routing/MVC**: the framework mediates between HTTP requests and controller actions or endpoint handlers; endpoints never reference each other.
- **Blazor `EventCallback` and cascading values**: parent components coordinate children so siblings don't reference each other.
- **CommunityToolkit.Mvvm `WeakReferenceMessenger` / `StrongReferenceMessenger`**: view models communicate through a messenger.
- **SignalR hubs**: a hub is a mediator between connected clients (`Clients.Group("claims-team").SendAsync(...)`), the chat room example made real.
- **`IHostApplicationLifetime`**: components register for `ApplicationStarted`/`ApplicationStopping` through the host instead of each other.
- **Libraries**: MediatR, Mediator (source generator), Wolverine, Brighter.

## 8. When to Use and When Not To

**Use when**

- Many objects interact in complex but well-defined ways and the references form a web.
- You want reusable components (UI controls, view models) that don't know their siblings.
- In APIs: CQRS/vertical slices where you want one handler per use case and shared pipeline behaviours.

**Avoid when**

- Two or three objects interact simply; direct calls are clearer.
- The mediator would become a god class holding every rule in the system; split by feature.
- In an API, you only want it "because everyone uses MediatR": injecting a service is simpler and more discoverable.
- Performance-critical hot paths where reflection-based dispatch matters (or use a source-generated mediator).

**Pitfalls**

- Fat mediator: classic mediators grow into giant `switch` statements.
- Handlers calling `Send` on other handlers (hidden coupling, nested transactions).
- Using notifications for things that must succeed together; by default MediatR runs notification handlers sequentially and an exception stops the rest.
- Notifications are in-process only; they are lost if the process crashes. Use an outbox/message bus for reliability.
- Forgetting to register handlers from every assembly.

## 9. Related Patterns

| | Mediator | Observer | Facade |
| --- | --- | --- | --- |
| Direction | Colleagues talk to the hub, hub talks back to colleagues (two-way) | Subject notifies observers (one-way) | Client calls facade, facade calls subsystem (one-way) |
| Who knows whom | Colleagues know the mediator; mediator knows colleagues | Subject knows observer interface only | Subsystem doesn't know the facade |
| Purpose | Coordinate peers, remove peer-to-peer references | Broadcast state changes | Simplify a complex subsystem's API |
| Adds behaviour? | Yes, the coordination rules | No | Usually no, just simplifies |
| Example | Claim form mediator, MediatR `Send` | `event`, `IObservable<T>`, MediatR `Publish` | `ClaimSubmissionFacade` |

- **Command:** MediatR requests are commands/queries as objects; the mediator dispatches them.
- **Chain of Responsibility:** pipeline behaviours form a chain around the handler.
- **Decorator:** the hand-rolled way to add behaviours.
- **Singleton:** a classic mediator is often a single instance per screen/room.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Mediator replaces many-to-many references with a hub; colleagues know only the mediator.
- GoF mediator: coordination rules for UI controls, chat rooms, workflows.
- In ASP.NET Core: request/response dispatch to one handler per request type, plus notifications and pipeline behaviours.
- You can build a working mediator in ~40 lines with DI and generics.
- MediatR v13+ is commercially licensed (check current terms); 12.x stays OSS; alternatives include the Mediator source generator, Wolverine, or hand-rolled.
- Trade-off: decoupling and pipelines vs indirection and poorer discoverability.

**Cheat sheet**

```csharp
public interface IRequest<TRes>;
public interface IRequestHandler<in TReq, TRes> where TReq : IRequest<TRes>
{ Task<TRes> Handle(TReq r, CancellationToken ct); }

public sealed class Sender(IServiceProvider sp)
{
    public Task<TRes> Send<TRes>(IRequest<TRes> r, CancellationToken ct = default)
    {
        dynamic h = sp.GetRequiredService(
            typeof(IRequestHandler<,>).MakeGenericType(r.GetType(), typeof(TRes)));
        return h.Handle((dynamic)r, ct);
    }
}

public record Ping(string Msg) : IRequest<string>;
public sealed class PingHandler : IRequestHandler<Ping, string>
{ public Task<string> Handle(Ping p, CancellationToken ct) => Task.FromResult($"Pong: {p.Msg}"); }

// services.AddScoped<IRequestHandler<Ping, string>, PingHandler>();
// await sender.Send(new Ping("hi"));   // "Pong: hi"
```

**Checklist**

- [ ] Explain Mediator with the air traffic control analogy
- [ ] Build the classic claim-form mediator with colleagues
- [ ] Build a minimal `ISender` that resolves handlers from DI
- [ ] Register handlers by assembly scanning
- [ ] Write a MediatR command, notification and two notification handlers
- [ ] Add logging and validation pipeline behaviours
- [ ] State the MediatR licensing situation and two alternatives
- [ ] List pros and cons of using a mediator in an API
- [ ] Compare Mediator, Observer and Facade

**Interview questions (short answers)**

1. **What is the Mediator pattern?** An object that encapsulates how a set of objects interact, so they communicate through it rather than directly.
2. **What problem does it solve?** Many-to-many coupling between peers; it centralises interaction rules and makes colleagues reusable.
3. **What is a colleague?** An object that knows only the mediator and notifies it of events.
4. **How does MediatR relate to GoF Mediator?** It is an in-process dispatcher: senders don't know handlers, the mediator routes each request to its handler. It is looser than GoF (no coordination logic in the mediator itself).
5. **Request vs notification in MediatR?** A request has exactly one handler and returns a response; a notification has zero or many handlers and returns nothing.
6. **What is a pipeline behaviour?** A wrapper around every request handler for cross-cutting concerns (logging, validation, transactions), like middleware.
7. **Downsides of a mediator in an API?** Indirection, harder navigation, hidden dependencies, runtime errors for missing handlers, possible god-object usage.
8. **How would you implement one without MediatR?** Define `IRequest<T>`, `IRequestHandler<,>`, a `Sender` that resolves the closed handler type from `IServiceProvider`, and use decorators for behaviours.
9. **What changed with MediatR in 2025?** Newer versions moved to a commercial licence (with free tiers); older versions stay open source. Verify current terms.
10. **Name alternatives to MediatR.** Mediator (source generator), Wolverine, Brighter, or a hand-rolled mediator.
11. **Mediator vs Observer?** Mediator coordinates two-way interaction between peers; Observer is one-way broadcast from a subject to subscribers.
12. **Mediator vs Facade?** Facade simplifies a subsystem for clients and the subsystem is unaware of it; a mediator is known by the colleagues and coordinates them.
13. **Should handlers call other handlers via the mediator?** Generally no; it creates hidden chains. Extract shared logic into services.
14. **Are MediatR notifications reliable?** No, they are in-process and lost on a crash; use an outbox or message broker for guaranteed delivery.
