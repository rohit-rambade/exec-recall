# Command

Wrap a request in an object so it can be passed around, queued, logged, undone and redone: invoker, receiver and command, undo/redo history for claim operations, background command queues, macro commands, and the link to command handlers, CQRS and MediatR.

## 1. Intent

**Command** encapsulates a request as an object, letting you parameterise clients with different requests, queue or log requests, and support undoable operations. The object that *asks* for the work (the **invoker**) is decoupled from the object that *does* the work (the **receiver**).

**Analogy:** a restaurant order slip. The waiter (invoker) writes your order on a slip (command) and pins it on the kitchen rail. The cook (receiver) picks it up later. The slip can wait in a queue, be cancelled, be copied for the bill, and the waiter never needs to know how to cook.

## 2. The Problem

A claims back-office screen has Approve, Reject and Settle buttons. Users want **Undo**, the audit team wants every action logged, and bulk operations should run in the background.

```csharp
public class ClaimScreen(ClaimRepository repo, AuditLog audit)
{
    public void OnApproveClicked(int claimId, decimal amount)
    {
        var claim = repo.Get(claimId);
        claim.Status = ClaimStatus.Approved;
        claim.ApprovedAmount = amount;
        audit.Write($"Approved {claimId} for {amount}");
        // Undo? We would need to remember old status and amount somewhere...
    }

    public void OnRejectClicked(int claimId, string reason)
    {
        var claim = repo.Get(claimId);
        claim.Status = ClaimStatus.Rejected;
        audit.Write($"Rejected {claimId}: {reason}");
    }

    // Bulk approve 500 claims? Runs on the UI/request thread. Retry on failure? Copy-paste.
}
```

**The pain**

- The UI knows exactly how each operation works; the same logic is needed from the API, a CLI and a batch job.
- No way to undo: previous state is not captured anywhere.
- Logging, retry and queuing must be added to every method by hand.
- Operations cannot be stored, scheduled or replayed because they are just method calls.

## 3. Structure

```mermaid
classDiagram
    class ICommand {
        <<interface>>
        +Execute()
        +Undo()
    }
    class ConcreteCommand {
        -receiver : Receiver
        -parameters
        -previousState
        +Execute()
        +Undo()
    }
    class Receiver {
        +Action()
    }
    class Invoker {
        -history : Stack~ICommand~
        +Run(ICommand)
        +UndoLast()
    }
    ICommand <|.. ConcreteCommand
    ConcreteCommand --> Receiver
    Invoker o--> ICommand
    Client ..> ConcreteCommand : creates
```

| Participant | Role | In our example |
| --- | --- | --- |
| Command | Interface with `Execute` (and optionally `Undo`) | `IClaimCommand` |
| Concrete command | Stores parameters, calls the receiver, remembers state for undo | `ApproveClaimCommand`, `RejectClaimCommand`, `SettleClaimCommand` |
| Receiver | Knows how to do the real work | `Claim` entity / `ClaimLedger` |
| Invoker | Triggers commands; keeps history, queue or log | `ClaimCommandInvoker` with undo/redo stacks |
| Client | Creates commands and hands them to the invoker | UI button handler, API endpoint |

## 4. Implementation

Undo/redo history for claim operations.

```csharp
namespace Claims.Command;

public enum ClaimStatus { Pending, Approved, Rejected, Settled }

// Receiver
public sealed class Claim(int claimId, string patientName, decimal amount)
{
    public int ClaimId { get; } = claimId;
    public string PatientName { get; } = patientName;
    public decimal Amount { get; } = amount;
    public decimal ApprovedAmount { get; internal set; }
    public ClaimStatus Status { get; internal set; } = ClaimStatus.Pending;
    public string? RejectionReason { get; internal set; }

    public override string ToString() => $"Claim {ClaimId}: {Status}, approved {ApprovedAmount:N0}";
}

// Command
public interface IClaimCommand
{
    string Description { get; }
    void Execute();
    void Undo();
}

// Snapshot used by every command for undo (a tiny Memento)
internal readonly record struct ClaimSnapshot(ClaimStatus Status, decimal ApprovedAmount, string? Reason)
{
    public static ClaimSnapshot Of(Claim c) => new(c.Status, c.ApprovedAmount, c.RejectionReason);
    public void RestoreTo(Claim c) => (c.Status, c.ApprovedAmount, c.RejectionReason) = (Status, ApprovedAmount, Reason);
}

public sealed class ApproveClaimCommand(Claim claim, decimal approvedAmount) : IClaimCommand
{
    private ClaimSnapshot _before;
    public string Description => $"Approve {claim.ClaimId} for {approvedAmount:N0}";

    public void Execute()
    {
        if (claim.Status != ClaimStatus.Pending) throw new InvalidOperationException("Only pending claims can be approved.");
        if (approvedAmount > claim.Amount) throw new InvalidOperationException("Approved exceeds claimed.");
        _before = ClaimSnapshot.Of(claim);
        (claim.Status, claim.ApprovedAmount) = (ClaimStatus.Approved, approvedAmount);
    }

    public void Undo() => _before.RestoreTo(claim);
}

public sealed class RejectClaimCommand(Claim claim, string reason) : IClaimCommand
{
    private ClaimSnapshot _before;
    public string Description => $"Reject {claim.ClaimId}: {reason}";

    public void Execute()
    {
        _before = ClaimSnapshot.Of(claim);
        (claim.Status, claim.ApprovedAmount, claim.RejectionReason) = (ClaimStatus.Rejected, 0m, reason);
    }

    public void Undo() => _before.RestoreTo(claim);
}

public sealed class SettleClaimCommand(Claim claim) : IClaimCommand
{
    private ClaimSnapshot _before;
    public string Description => $"Settle {claim.ClaimId}";

    public void Execute()
    {
        if (claim.Status != ClaimStatus.Approved) throw new InvalidOperationException("Only approved claims can be settled.");
        _before = ClaimSnapshot.Of(claim);
        claim.Status = ClaimStatus.Settled;
    }

    public void Undo() => _before.RestoreTo(claim);
}

// Invoker with undo/redo history
public sealed class ClaimCommandInvoker
{
    private readonly Stack<IClaimCommand> _undo = new();
    private readonly Stack<IClaimCommand> _redo = new();

    public void Run(IClaimCommand cmd)
    {
        cmd.Execute();                       // throws -> nothing recorded
        _undo.Push(cmd);
        _redo.Clear();                       // a new action invalidates the redo branch
        Console.WriteLine($"  do   : {cmd.Description}");
    }

    public void Undo()
    {
        if (!_undo.TryPop(out var cmd)) return;
        cmd.Undo();
        _redo.Push(cmd);
        Console.WriteLine($"  undo : {cmd.Description}");
    }

    public void Redo()
    {
        if (!_redo.TryPop(out var cmd)) return;
        cmd.Execute();
        _undo.Push(cmd);
        Console.WriteLine($"  redo : {cmd.Description}");
    }
}
```

```csharp
using Claims.Command;

var claim = new Claim(1001, "Ravi Kumar", 45_000m);
var invoker = new ClaimCommandInvoker();

invoker.Run(new ApproveClaimCommand(claim, 40_000m));
invoker.Run(new SettleClaimCommand(claim));
Console.WriteLine(claim);

invoker.Undo();
invoker.Undo();
Console.WriteLine(claim);

invoker.Redo();
Console.WriteLine(claim);
```

```text
  do   : Approve 1001 for 40,000
  do   : Settle 1001
Claim 1001: Settled, approved 40,000
  undo : Settle 1001
  undo : Approve 1001 for 40,000
Claim 1001: Pending, approved 0
  redo : Approve 1001 for 40,000
Claim 1001: Approved, approved 40,000
```

**Macro command.** A command that contains other commands (Composite). Undo runs in reverse order.

```csharp
public sealed class MacroCommand(string name, IReadOnlyList<IClaimCommand> steps) : IClaimCommand
{
    private readonly Stack<IClaimCommand> _done = new();
    public string Description => $"{name} ({steps.Count} steps)";

    public void Execute()
    {
        foreach (var step in steps)
        {
            try { step.Execute(); _done.Push(step); }
            catch { Undo(); throw; }                     // all-or-nothing
        }
    }

    public void Undo() { while (_done.TryPop(out var s)) s.Undo(); }
}

// Approve and settle in one undoable action
invoker.Run(new MacroCommand("Fast-track", [new ApproveClaimCommand(c2, 18_000m), new SettleClaimCommand(c2)]));
```

## 5. Real-World Example

**A queue of background commands in ASP.NET Core.** The API accepts a bulk operation, turns each item into a command object and queues it; a hosted service executes commands one by one. The request returns `202 Accepted` immediately.

```csharp
namespace Claims.Background;

// Commands as data: serialisable, loggable records
public interface IBackgroundCommand { string Name { get; } }
public sealed record RecalculateClaimCommand(int ClaimId) : IBackgroundCommand { public string Name => $"Recalc {ClaimId}"; }
public sealed record SendSettlementLetterCommand(int ClaimId, string Email) : IBackgroundCommand { public string Name => $"Letter {ClaimId}"; }

// Handler per command type (receiver logic lives in handlers)
public interface IBackgroundCommandHandler<in T> where T : IBackgroundCommand
{
    Task HandleAsync(T command, CancellationToken ct);
}

public sealed class RecalculateClaimHandler(ClaimsDbContext db, ILogger<RecalculateClaimHandler> log)
    : IBackgroundCommandHandler<RecalculateClaimCommand>
{
    public async Task HandleAsync(RecalculateClaimCommand cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct) ?? throw new KeyNotFoundException();
        claim.Recalculate();
        await db.SaveChangesAsync(ct);
        log.LogInformation("Recalculated claim {Id}", cmd.ClaimId);
    }
}

// Invoker side: the queue
public sealed class CommandQueue
{
    private readonly Channel<IBackgroundCommand> _channel = Channel.CreateBounded<IBackgroundCommand>(10_000);
    public ValueTask EnqueueAsync(IBackgroundCommand cmd, CancellationToken ct = default) => _channel.Writer.WriteAsync(cmd, ct);
    public IAsyncEnumerable<IBackgroundCommand> ReadAllAsync(CancellationToken ct) => _channel.Reader.ReadAllAsync(ct);
}

// Worker: resolves the handler for each command's runtime type
public sealed class CommandWorker(CommandQueue queue, IServiceScopeFactory scopes, ILogger<CommandWorker> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await foreach (var cmd in queue.ReadAllAsync(stoppingToken))
        {
            using var scope = scopes.CreateScope();                       // scoped DbContext per command
            var handlerType = typeof(IBackgroundCommandHandler<>).MakeGenericType(cmd.GetType());
            dynamic handler = scope.ServiceProvider.GetRequiredService(handlerType);
            try { await handler.HandleAsync((dynamic)cmd, stoppingToken); }
            catch (Exception ex) { log.LogError(ex, "Command {Name} failed", cmd.Name); }
        }
    }
}
```

```csharp
builder.Services.AddSingleton<CommandQueue>();
builder.Services.AddHostedService<CommandWorker>();
builder.Services.AddScoped<IBackgroundCommandHandler<RecalculateClaimCommand>, RecalculateClaimHandler>();

app.MapPost("/claims/recalculate", async (int[] claimIds, CommandQueue queue) =>
{
    foreach (var id in claimIds) await queue.EnqueueAsync(new RecalculateClaimCommand(id));
    return Results.Accepted(value: new { queued = claimIds.Length });
});
```

An in-memory `Channel<T>` loses queued commands on restart. For durable work use a database table, Hangfire, Quartz.NET, or a message broker (Azure Service Bus, RabbitMQ) where the command becomes a message.

## 6. Variations

**Command + handler (the modern split).** GoF commands hold both data and behaviour. In service code we usually split them: the **command** is an immutable record of intent (`ApproveClaim(ClaimId, Amount)`), and a **handler** contains the logic with injected dependencies. This makes commands serialisable and handlers testable.

```csharp
public sealed record ApproveClaim(int ClaimId, decimal Amount);

public interface ICommandHandler<in TCommand> { Task HandleAsync(TCommand command, CancellationToken ct); }

public sealed class ApproveClaimHandler(ClaimsDbContext db) : ICommandHandler<ApproveClaim>
{
    public async Task HandleAsync(ApproveClaim cmd, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([cmd.ClaimId], ct) ?? throw new KeyNotFoundException();
        claim.Approve(cmd.Amount);
        await db.SaveChangesAsync(ct);
    }
}
```

**Link to CQRS.** Command Query Responsibility Segregation separates **commands** (change state, return nothing or an id) from **queries** (return data, change nothing). Each command has one handler. The Command pattern is the building block; CQRS is an architectural style using it (see the Enterprise & Architectural Patterns page).

**MediatR.** MediatR is a popular in-process mediator: a command implements `IRequest` (or `IRequest<TResponse>`), a handler implements `IRequestHandler<TRequest>`, and `ISender.Send` dispatches it. Pipeline behaviours add logging, validation and transactions around every command.

```csharp
public sealed record RejectClaimCommand(int ClaimId, string Reason) : IRequest;

public sealed class RejectClaimHandler(ClaimsDbContext db) : IRequestHandler<RejectClaimCommand>
{
    public async Task Handle(RejectClaimCommand request, CancellationToken ct)
    {
        var claim = await db.Claims.FindAsync([request.ClaimId], ct) ?? throw new KeyNotFoundException();
        claim.Reject(request.Reason);
        await db.SaveChangesAsync(ct);
    }
}

builder.Services.AddMediatR(cfg => cfg.RegisterServicesFromAssemblyContaining<Program>());
app.MapPost("/claims/{id:int}/reject", async (int id, string reason, ISender sender) =>
{
    await sender.Send(new RejectClaimCommand(id, reason));
    return Results.NoContent();
});
```

**Licence note:** MediatR moved to a commercial licence for newer versions (from 2025, with a free community tier under conditions). Check the current terms before adopting it. Alternatives include staying on the last Apache-2.0 version, source-generated libraries such as Mediator (martinothamar), Wolverine, or a small hand-written `ICommandHandler<T>` dispatcher like the one above, which is often all you need.

**Delegate commands.** In small cases, `Action` / `Func<Task>` are commands without classes: `Queue<Func<Task>> work`. You lose undo, names and serialisation.

**Undo strategies**

| Strategy | How | When |
| --- | --- | --- |
| Inverse operation | `Undo` performs the opposite (subtract what was added) | Cheap, reversible operations |
| Snapshot (Memento) | Save state before, restore on undo | Simple state, as in the example |
| Compensating command | Issue a new command that reverses effects (refund a payment) | Distributed or committed operations, sagas |

## 7. Where .NET Uses It

| .NET feature | Command role |
| --- | --- |
| `System.Windows.Input.ICommand` (WPF, MAUI, Avalonia) | `Execute(object?)`, `CanExecute(object?)`, `CanExecuteChanged`; buttons bind to commands |
| CommunityToolkit.Mvvm `RelayCommand`, `AsyncRelayCommand`, `[RelayCommand]` | Delegate-backed `ICommand` implementations, generated by source generators |
| `DbCommand` / `SqlCommand` | A database request as an object: text, parameters, `ExecuteReader`/`ExecuteNonQuery`; can be prepared and reused |
| `IHostedService` / `BackgroundService` work items | Queued `Func<CancellationToken, ValueTask>` work items (the docs' `IBackgroundTaskQueue` sample) |
| `Task.Run(Action)`, `ThreadPool.QueueUserWorkItem` | Work encapsulated as a delegate and queued |
| EF Core migrations `MigrationBuilder` operations | `MigrationOperation` objects with `Up`/`Down` (do/undo) |
| `System.CommandLine` | Commands with handlers for CLI verbs |
| MediatR / Wolverine / MassTransit consumers | Command objects and handlers, in-process or over a broker |

```csharp
// MVVM command with CommunityToolkit.Mvvm
public partial class ClaimViewModel(IClaimApi api) : ObservableObject
{
    [ObservableProperty] private decimal _approvedAmount;

    [RelayCommand(CanExecute = nameof(CanApprove))]
    private Task ApproveAsync() => api.ApproveAsync(1001, ApprovedAmount);   // generates ApproveCommand

    private bool CanApprove() => ApprovedAmount > 0;
}
// XAML: <Button Text="Approve" Command="{Binding ApproveCommand}" />
```

## 8. When to Use and When Not To

**Use when**

- You need undo/redo, history or an audit trail of operations.
- Requests should be queued, scheduled, retried or executed elsewhere (background, another service).
- UI elements or callers should be decoupled from the code that does the work.
- You want a uniform place for cross-cutting concerns (logging, validation, transactions) around every operation.
- You need to compose operations into macros or transactions.

**Avoid when**

- A simple direct method call is enough and none of the above is needed; a command class per method is ceremony.
- Every command needs one handler, one validator, one DTO and a mediator for a three-endpoint CRUD app.

**Pitfalls**

- **Undo after commit.** Once a change is saved or an email is sent, "undo" must be a compensating action, not a restore.
- **Unbounded history.** Undo stacks grow forever; cap them.
- **Commands holding live references.** Queued commands should hold ids and values, not `DbContext`s or entities, so they can be serialised and run in a new scope.
- **Hidden flow.** With a mediator, "what happens on Send?" is not visible from the call site; keep handlers easy to find (one folder per feature).
- **Lost queue items.** In-memory queues lose work on restart.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Strategy | Strategy is *how* to do one task; Command is *what* to do, as an object that can be stored and executed later. |
| Memento | Commands often save a memento (snapshot) to support undo. |
| Composite | A macro command is a composite of commands. |
| Chain of Responsibility | Commands often flow through a chain (MediatR pipeline behaviours, middleware) before the handler. |
| Mediator | MediatR dispatches commands to handlers; the mediator is the invoker. |
| Observer | Executing a command often raises events that observers react to. |
| Prototype | Commands may be cloned to put copies into history. |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Command turns a method call into an object: it can be queued, logged, retried, undone and composed.
- Roles: client creates, invoker triggers, command holds parameters, receiver does the work.
- Undo needs captured state (snapshot) or an inverse operation; after commit use compensation.
- Modern services split command (immutable record) and handler (logic with DI).
- CQRS is built on commands; MediatR is a popular dispatcher (check its licence) and easy to hand-roll.
- .NET examples: WPF/MAUI `ICommand`, `RelayCommand`, `DbCommand`, background work-item queues.

**Cheat sheet**

```csharp
public interface ICommand { void Execute(); void Undo(); }

public sealed class AddItem(List<string> cart, string item) : ICommand
{
    public void Execute() => cart.Add(item);
    public void Undo() => cart.Remove(item);
}

public sealed class Invoker
{
    private readonly Stack<ICommand> _history = new();
    public void Run(ICommand c) { c.Execute(); _history.Push(c); }
    public void Undo() { if (_history.TryPop(out var c)) c.Undo(); }
}

// Command + handler
public sealed record ApproveClaim(int Id, decimal Amount);
public interface ICommandHandler<in T> { Task HandleAsync(T cmd, CancellationToken ct); }
// services.AddScoped<ICommandHandler<ApproveClaim>, ApproveClaimHandler>();
```

**Checklist**

- [ ] Identify client, invoker, command and receiver in an example
- [ ] Implement Approve/Reject commands with snapshot-based undo
- [ ] Build an invoker with undo and redo stacks
- [ ] Write a macro command that undoes in reverse on failure
- [ ] Queue commands with `Channel<T>` and process them in a `BackgroundService`
- [ ] Split a command into a record plus a handler resolved from DI
- [ ] Explain how Command relates to CQRS and MediatR, including the licence change
- [ ] Bind a button to an `ICommand` with `[RelayCommand]`

**Interview questions (short answers)**

1. **What is the Command pattern?** A behavioural pattern that encapsulates a request as an object so it can be parameterised, queued, logged or undone.
2. **What are the roles?** Client (creates), invoker (triggers), command (holds request), receiver (does the work).
3. **How do you implement undo?** Store previous state (memento) or an inverse operation in the command; keep executed commands on a stack.
4. **Why clear the redo stack on a new command?** A new action creates a new history branch; old redo entries no longer apply.
5. **What is a macro command?** A command made of other commands, executed in order and undone in reverse.
6. **Command vs Strategy?** Strategy is an interchangeable algorithm; Command is a request object that can be stored and executed later.
7. **How does Command relate to CQRS?** CQRS separates writes as commands (one handler each) from reads as queries.
8. **What does MediatR do?** Dispatches `IRequest` objects to their `IRequestHandler` and runs pipeline behaviours around them.
9. **Do you need MediatR?** No; a small `ICommandHandler<T>` interface plus DI covers most needs, and newer MediatR versions are commercially licensed.
10. **Give .NET examples.** WPF/MAUI `ICommand`, CommunityToolkit `RelayCommand`, `DbCommand`, background task queues, EF migration operations.
11. **What does `ICommand.CanExecute` do?** Tells the UI whether the command can run; `CanExecuteChanged` makes buttons enable or disable automatically.
12. **What should a queued command contain?** Serialisable data (ids, values), not live objects like `DbContext` or entities.
13. **How do you undo something already committed or sent?** Issue a compensating command (refund, reversal entry), as in sagas.
14. **Downside of the pattern?** More classes and indirection; overkill when you need none of queuing, undo, logging or decoupling.
