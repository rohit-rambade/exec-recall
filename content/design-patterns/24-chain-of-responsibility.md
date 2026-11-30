# Chain of Responsibility

Pass a request along a chain of handlers until one handles it or each adds its own step: a claim validation and approval chain, expense approval by manager level, building chains by hand and from DI, delegate pipelines, and ASP.NET Core middleware as the canonical .NET example.

## 1. Intent

**Chain of Responsibility** avoids coupling the sender of a request to its receiver by giving more than one object a chance to handle it. Handlers are linked in a chain; each one either handles the request, rejects it, or passes it to the **next** handler.

There are two common flavours:

| Flavour | Behaviour | Example |
| --- | --- | --- |
| Classic (GoF) | Exactly one handler handles it; the others pass it on | Expense approval: team lead, manager, director, CFO |
| Pipeline | Every handler does its part and can stop (short-circuit) the chain | ASP.NET Core middleware, claim validation steps |

**Analogy:** calling customer support. Level 1 answers simple questions; if they cannot help, they escalate to Level 2, then to a specialist. You make one call; who finally answers is decided along the way.

## 2. The Problem

Claim processing has a growing list of checks, all in one method.

```csharp
public class ClaimProcessor(IPolicyRepository policies, IFraudService fraud)
{
    public async Task<string> ProcessAsync(Claim claim)
    {
        var policy = await policies.GetAsync(claim.PolicyNo);
        if (policy is null || !policy.IsActive(DateOnly.FromDateTime(DateTime.Today)))
            return "Rejected: policy not active";

        if (claim.Amount > policy.SumInsured)
            return "Rejected: amount exceeds sum insured";

        if (await fraud.ScoreAsync(claim) > 0.8)
            return "Manual review: fraud suspicion";

        if (claim.Amount < 20_000m)
            return "Auto-approved";

        return "Manual review: above auto-approve limit";
        // New rule next month: hospital blacklist. Another next quarter: pre-auth check...
    }
}
```

**The pain**

- One method owns every rule; each new rule edits it (Open/Closed violation).
- Rules cannot be reordered, reused, turned off per product, or tested alone.
- Dependencies of all rules pile onto one class.

## 3. Structure

```mermaid
classDiagram
    class IHandler {
        <<interface>>
        +SetNext(IHandler) IHandler
        +Handle(request)
    }
    class BaseHandler {
        <<abstract>>
        -next : IHandler
        +SetNext(IHandler) IHandler
        +Handle(request)
    }
    class ConcreteHandlerA
    class ConcreteHandlerB
    class ConcreteHandlerC
    IHandler <|.. BaseHandler
    BaseHandler <|-- ConcreteHandlerA
    BaseHandler <|-- ConcreteHandlerB
    BaseHandler <|-- ConcreteHandlerC
    BaseHandler o--> IHandler : next
    Client --> IHandler
```

```mermaid
flowchart LR
    C[Claim] --> A[Policy active?] -->|yes| B[Amount within limit?] -->|yes| F[Fraud check] -->|clean| D{"Amount under 20,000?"}
    A -->|no| R1[Rejected]
    B -->|no| R2[Rejected]
    F -->|suspicious| M1[Manual review]
    D -->|yes| AP[Auto-approved]
    D -->|no| M2[Manual review]
```

| Participant | Role | In our example |
| --- | --- | --- |
| Handler | Interface: handle or pass on | `ClaimHandler` (abstract) |
| Base handler | Stores `next`, default "pass to next" behaviour | `ClaimHandler.Next` |
| Concrete handlers | One rule each | `PolicyActiveHandler`, `AmountLimitHandler`, `FraudCheckHandler`, `AutoApproveHandler` |
| Client | Builds the chain and sends the request to the first handler | `ClaimProcessor` / DI factory |

## 4. Implementation

```csharp
namespace Claims.Chain;

public enum ClaimStatus { Pending, Approved, Rejected, ManualReview }

public sealed record Policy(string PolicyNo, DateOnly Start, DateOnly End, decimal SumInsured);
public sealed record Claim(int ClaimId, string PolicyNo, string PatientName, string HospitalName, decimal Amount);
public sealed record ClaimDecision(ClaimStatus Status, string Reason, string DecidedBy);

public abstract class ClaimHandler
{
    private ClaimHandler? _next;

    // Returns the next handler so calls can be chained fluently
    public ClaimHandler SetNext(ClaimHandler next) => _next = next;

    public abstract ClaimDecision Handle(Claim claim, Policy policy);

    protected ClaimDecision Next(Claim claim, Policy policy) =>
        _next?.Handle(claim, policy)
        ?? new ClaimDecision(ClaimStatus.ManualReview, "No handler made a decision", "EndOfChain");   // safe default
}

public sealed class PolicyActiveHandler(DateOnly today) : ClaimHandler
{
    public override ClaimDecision Handle(Claim c, Policy p) =>
        today < p.Start || today > p.End
            ? new(ClaimStatus.Rejected, $"Policy {p.PolicyNo} not active", nameof(PolicyActiveHandler))
            : Next(c, p);
}

public sealed class AmountLimitHandler : ClaimHandler
{
    public override ClaimDecision Handle(Claim c, Policy p) =>
        c.Amount > p.SumInsured
            ? new(ClaimStatus.Rejected, $"Amount {c.Amount:N0} exceeds sum insured {p.SumInsured:N0}", nameof(AmountLimitHandler))
            : Next(c, p);
}

public sealed class FraudCheckHandler(Func<Claim, double> score) : ClaimHandler
{
    public override ClaimDecision Handle(Claim c, Policy p) =>
        score(c) > 0.8
            ? new(ClaimStatus.ManualReview, "Fraud score above 0.8", nameof(FraudCheckHandler))
            : Next(c, p);
}

public sealed class AutoApproveHandler(decimal limit) : ClaimHandler
{
    public override ClaimDecision Handle(Claim c, Policy p) =>
        c.Amount < limit
            ? new(ClaimStatus.Approved, $"Auto-approved under {limit:N0}", nameof(AutoApproveHandler))
            : Next(c, p);
}

public sealed class ManualReviewHandler : ClaimHandler
{
    public override ClaimDecision Handle(Claim c, Policy p) =>
        new(ClaimStatus.ManualReview, "Above auto-approve limit", nameof(ManualReviewHandler));   // terminal
}
```

```csharp
using Claims.Chain;

var today = new DateOnly(2026, 6, 1);
var suspicious = new HashSet<string> { "Quick Heal Clinic" };

var chain = new PolicyActiveHandler(today);
chain.SetNext(new AmountLimitHandler())
     .SetNext(new FraudCheckHandler(c => suspicious.Contains(c.HospitalName) ? 0.95 : 0.1))
     .SetNext(new AutoApproveHandler(20_000m))
     .SetNext(new ManualReviewHandler());

var policy  = new Policy("POL-778", new DateOnly(2026, 1, 1), new DateOnly(2026, 12, 31), 300_000m);
var expired = policy with { End = new DateOnly(2026, 3, 31) };

(Claim Claim, Policy Policy)[] cases =
[
    (new(1001, "POL-778", "Ravi Kumar",  "City Care",         45_000m), policy),
    (new(1002, "POL-778", "Anita Shah",  "City Care",         12_500m), policy),
    (new(1003, "POL-778", "Vikram Rao",  "Quick Heal Clinic",  8_000m), policy),
    (new(1004, "POL-778", "Sana Iqbal",  "City Care",        450_000m), policy),
    (new(1005, "POL-778", "Ravi Kumar",  "City Care",          5_000m), expired),
];

foreach (var (claim, pol) in cases)
{
    var d = chain.Handle(claim, pol);
    Console.WriteLine($"{claim.ClaimId}: {d.Status,-12} {d.Reason}  [{d.DecidedBy}]");
}
```

```text
1001: ManualReview Above auto-approve limit  [ManualReviewHandler]
1002: Approved     Auto-approved under 20,000  [AutoApproveHandler]
1003: ManualReview Fraud score above 0.8  [FraudCheckHandler]
1004: Rejected     Amount 450,000 exceeds sum insured 300,000  [AmountLimitHandler]
1005: Rejected     Policy POL-778 not active  [PolicyActiveHandler]
```

Adding a "hospital blacklist" rule is one new handler inserted where it belongs.

## 5. Real-World Example

### Expense approval by manager level (classic chain)

Each approver has a limit; the request climbs the hierarchy until someone can approve it.

```csharp
namespace Hospital.Expenses;

public sealed record ExpenseRequest(string Employee, string Department, decimal Amount, string Purpose);

public abstract class Approver(string title, decimal limit)
{
    public Approver? Next { get; set; }

    public string Approve(ExpenseRequest r) =>
        r.Amount <= limit ? $"{r.Employee}'s {r.Amount:N0} for {r.Purpose}: approved by {title}"
        : Next?.Approve(r) ?? $"{r.Employee}'s {r.Amount:N0}: needs board approval";
}

public sealed class TeamLead()        : Approver("Team Lead", 10_000m);
public sealed class DepartmentHead()  : Approver("Department Head", 1_00_000m);
public sealed class MedicalDirector() : Approver("Medical Director", 10_00_000m);

var lead = new TeamLead { Next = new DepartmentHead { Next = new MedicalDirector() } };
Console.WriteLine(lead.Approve(new("Dr. Mehta", "Cardiology", 8_500m, "conference")));
Console.WriteLine(lead.Approve(new("Dr. Mehta", "Cardiology", 3_50_000m, "ECG machine")));
Console.WriteLine(lead.Approve(new("Dr. Mehta", "Cardiology", 25_00_000m, "cath lab")));
```

```text
Dr. Mehta's 8,500 for conference: approved by Team Lead
Dr. Mehta's 350,000 for ECG machine: approved by Medical Director
Dr. Mehta's 2,500,000: needs board approval
```

### Building the claim chain from DI order

Register handlers as `IClaimRule` in the order they should run, and let a processor walk them. This keeps the "linking" in one place and lets every rule use DI.

```csharp
namespace Claims.Rules;

public sealed class ClaimContext(Claim claim, Policy policy)
{
    public Claim Claim { get; } = claim;
    public Policy Policy { get; } = policy;
    public ClaimDecision? Decision { get; set; }
}

public interface IClaimRule
{
    // Return true to continue, false to stop the chain
    Task<bool> EvaluateAsync(ClaimContext ctx, CancellationToken ct);
}

public sealed class PolicyActiveRule(TimeProvider clock) : IClaimRule
{
    public Task<bool> EvaluateAsync(ClaimContext ctx, CancellationToken ct)
    {
        var today = DateOnly.FromDateTime(clock.GetLocalNow().DateTime);
        if (today >= ctx.Policy.Start && today <= ctx.Policy.End) return Task.FromResult(true);
        ctx.Decision = new(ClaimStatus.Rejected, "Policy not active", nameof(PolicyActiveRule));
        return Task.FromResult(false);
    }
}

public sealed class FraudRule(IFraudService fraud) : IClaimRule
{
    public async Task<bool> EvaluateAsync(ClaimContext ctx, CancellationToken ct)
    {
        if (await fraud.ScoreAsync(ctx.Claim, ct) <= 0.8) return true;
        ctx.Decision = new(ClaimStatus.ManualReview, "Fraud suspicion", nameof(FraudRule));
        return false;
    }
}

public sealed class AutoApproveRule(IOptions<ClaimLimits> limits) : IClaimRule
{
    public Task<bool> EvaluateAsync(ClaimContext ctx, CancellationToken ct)
    {
        ctx.Decision = ctx.Claim.Amount < limits.Value.AutoApproveMax
            ? new(ClaimStatus.Approved, "Auto-approved", nameof(AutoApproveRule))
            : new(ClaimStatus.ManualReview, "Above limit", nameof(AutoApproveRule));
        return Task.FromResult(false);                // terminal rule
    }
}

public sealed class ClaimRuleProcessor(IEnumerable<IClaimRule> rules)   // resolved in registration order
{
    public async Task<ClaimDecision> RunAsync(Claim claim, Policy policy, CancellationToken ct)
    {
        var ctx = new ClaimContext(claim, policy);
        foreach (var rule in rules)
            if (!await rule.EvaluateAsync(ctx, ct)) break;
        return ctx.Decision ?? new(ClaimStatus.ManualReview, "No rule decided", "EndOfChain");
    }
}
```

```csharp
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.Configure<ClaimLimits>(builder.Configuration.GetSection("ClaimLimits"));  // { "AutoApproveMax": 20000 }

// ORDER = CHAIN ORDER
builder.Services.AddScoped<IClaimRule, PolicyActiveRule>();
builder.Services.AddScoped<IClaimRule, AmountLimitRule>();
builder.Services.AddScoped<IClaimRule, FraudRule>();
builder.Services.AddScoped<IClaimRule, AutoApproveRule>();       // terminal: keep last
builder.Services.AddScoped<ClaimRuleProcessor>();
```

`IEnumerable<T>` from Microsoft DI returns services in registration order. That is reliable but implicit; add a test that asserts the order, or give rules an explicit `Order` property and sort.

## 6. Variations

**Pipeline with delegates: `Func<Context, Func<Task>, Task>`.** This is how ASP.NET Core middleware is built. Each step receives the context and a `next` delegate; it can run code before and after `next`, or not call it at all.

```csharp
public sealed class ClaimPipeline
{
    private readonly List<Func<ClaimContext, Func<Task>, Task>> _steps = [];

    public ClaimPipeline Use(Func<ClaimContext, Func<Task>, Task> step) { _steps.Add(step); return this; }

    public Func<ClaimContext, Task> Build()
    {
        Func<ClaimContext, Task> app = _ => Task.CompletedTask;            // end of chain
        for (int i = _steps.Count - 1; i >= 0; i--)                         // wrap from the last step backwards
        {
            var step = _steps[i];
            var next = app;
            app = ctx => step(ctx, () => next(ctx));
        }
        return app;
    }
}

var pipeline = new ClaimPipeline()
    .Use(async (ctx, next) =>
    {
        var sw = Stopwatch.StartNew();
        await next();                                                      // run the rest
        Console.WriteLine($"Processed {ctx.Claim.ClaimId} in {sw.ElapsedMilliseconds} ms -> {ctx.Decision?.Status}");
    })
    .Use(async (ctx, next) =>
    {
        if (ctx.Claim.Amount > ctx.Policy.SumInsured)
        { ctx.Decision = new(ClaimStatus.Rejected, "Over sum insured", "Limit"); return; }   // short-circuit
        await next();
    })
    .Use((ctx, next) =>
    {
        ctx.Decision = ctx.Claim.Amount < 20_000m
            ? new(ClaimStatus.Approved, "Auto", "AutoApprove")
            : new(ClaimStatus.ManualReview, "Manual", "AutoApprove");
        return Task.CompletedTask;
    })
    .Build();

await pipeline(new ClaimContext(new(1002, "POL-778", "Anita Shah", "City Care", 12_500m), policy));
// Processed 1002 in 0 ms -> Approved
```

**Generic handler chain.** `IHandler<TRequest, TResult>` with a base class lets you reuse chain plumbing for any request type.

**Chain with "all handlers run" (filters).** Validation chains often collect every error instead of stopping at the first: run all validators and aggregate results (FluentValidation does this).

**Classic vs pipeline compared**

| Aspect | Classic chain | Pipeline (middleware) |
| --- | --- | --- |
| Who acts | One handler | Every handler, unless one short-circuits |
| Code after `next` | Rare | Common (logging, timing, try/catch, transactions) |
| Linking | `SetNext` / `Next` property | List of delegates composed in reverse |
| .NET example | Approval levels, exception handlers | ASP.NET Core middleware, `DelegatingHandler`, MediatR behaviours |

## 7. Where .NET Uses It

**ASP.NET Core middleware (the canonical example).** Each middleware gets `HttpContext` and `next`. `app.Use` adds a step, `app.Run` adds a terminal step, and returning without calling `next` short-circuits (e.g. static files, auth failures).

```csharp
app.Use(async (context, next) =>
{
    var sw = Stopwatch.StartNew();
    await next(context);                                         // pass along the chain
    app.Logger.LogInformation("{Path} {Status} {Ms} ms", context.Request.Path, context.Response.StatusCode, sw.ElapsedMilliseconds);
});

app.Use(async (context, next) =>
{
    if (!context.Request.Headers.ContainsKey("X-Tenant"))
    {
        context.Response.StatusCode = StatusCodes.Status400BadRequest;   // short-circuit
        return;
    }
    await next(context);
});

app.UseAuthentication();     // order matters: authenticate before authorise
app.UseAuthorization();
app.MapControllers();
```

**`DelegatingHandler` for `HttpClient`.** Outgoing requests pass through a chain of message handlers before reaching the network.

```csharp
public sealed class CorrelationIdHandler : DelegatingHandler
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
    {
        request.Headers.TryAddWithoutValidation("X-Correlation-Id", Activity.Current?.TraceId.ToString() ?? Guid.NewGuid().ToString());
        var response = await base.SendAsync(request, ct);       // next handler
        return response;
    }
}

builder.Services.AddTransient<CorrelationIdHandler>();
builder.Services.AddHttpClient<IPaymentGateway, RazorPayGateway>()
    .AddHttpMessageHandler<CorrelationIdHandler>()
    .AddStandardResilienceHandler();                            // retries, timeouts, circuit breaker
```

**MediatR pipeline behaviours.** `IPipelineBehavior<TRequest, TResponse>` wraps every request handler; registration order defines the chain.

```csharp
public sealed class ValidationBehavior<TRequest, TResponse>(IEnumerable<IValidator<TRequest>> validators)
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken ct)
    {
        var failures = validators.Select(v => v.Validate(request)).SelectMany(r => r.Errors).ToList();
        if (failures.Count > 0) throw new ValidationException(failures);    // short-circuit
        return await next();
    }
}
```

**Others**

| .NET feature | Chain |
| --- | --- |
| MVC / Web API filters (`IAsyncActionFilter`, `IAsyncResourceFilter`) | `ActionExecutionDelegate next` |
| Endpoint filters (`IEndpointFilter`, .NET 7+) | `EndpointFilterDelegate next` |
| gRPC interceptors | `continuation(request, context)` |
| `IExceptionHandler` (.NET 8+) | Multiple handlers tried in order until one returns `true` |
| EF Core interceptors (`DbCommandInterceptor`) | Called in registration order around commands |
| Exception propagation with `catch` blocks | The call stack is a chain: each frame handles or rethrows |
| WPF routed events (bubbling) | Event travels up the element tree until `Handled = true` |

## 8. When to Use and When Not To

**Use when**

- More than one object may handle a request and the handler is not known in advance.
- You want to add, remove or reorder processing steps without changing the sender.
- Cross-cutting concerns (logging, auth, validation, retry) should wrap every request.
- Rules should be individually testable and configurable per product or tenant.

**Avoid when**

- There is one fixed handler: call it directly.
- Exactly one of several algorithms is selected by a key: Strategy with a dictionary is simpler.
- The steps are a fixed business workflow with branching and state: use a workflow or state machine.

**Pitfalls**

- **No handler handles it.** The request falls off the end silently. Always have a terminal handler or a safe default (manual review, `404`, exception).
- **Ordering bugs.** `UseAuthorization` before `UseAuthentication`, a catch-all rule registered first, exception middleware added last: all compile and all are wrong. Document and test the order.
- **Forgetting to call `next`.** The chain stops unexpectedly; in middleware the response is empty.
- **Calling `next` twice** or writing to the response after `next` started it (`Response has already started`).
- **Long chains** are hard to debug; log which handler decided (`DecidedBy`).
- **Hidden coupling.** Handlers that depend on data a previous handler put in the context create an implicit order requirement.
- **Performance.** Deep chains of async delegates add overhead per request; keep hot paths lean.

## 9. Related Patterns

| Pattern | Relationship |
| --- | --- |
| Decorator | Same wrapping shape as a pipeline; decorators add behaviour to one object, a chain may stop or pass a request among handlers. Middleware is often described as both. |
| Strategy | Strategy picks one algorithm up front; a chain discovers the handler by passing the request along. |
| Command | Commands are often the requests travelling through a chain (MediatR behaviours). |
| Composite | A request can bubble up a composite tree's parent links (routed events, UI). |
| Observer | Observer notifies *all* subscribers; a classic chain stops at the *first* handler that handles. |
| Template Method | A base handler with `Handle` calling an abstract `CanHandle`/`Process` is a template method inside each link. |

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Each handler handles the request, stops it, or passes it to the next one; the sender knows only the first handler.
- Classic chain: one handler acts. Pipeline: all act, any can short-circuit.
- Build chains with `SetNext`, from DI registration order (`IEnumerable<T>`), or by composing delegates in reverse.
- ASP.NET Core middleware, `DelegatingHandler`, MVC/endpoint filters and MediatR pipeline behaviours are chains.
- Always define what happens at the end of the chain.
- Order is behaviour: test it.

**Cheat sheet**

```csharp
// Classic
public abstract class Handler
{
    private Handler? _next;
    public Handler SetNext(Handler next) => _next = next;
    public virtual string Handle(Request r) => _next?.Handle(r) ?? "Unhandled";
}
public sealed class SmallAmount : Handler
{
    public override string Handle(Request r) => r.Amount < 20_000m ? "Auto-approved" : base.Handle(r);
}
var chain = new PolicyCheck(); chain.SetNext(new SmallAmount()).SetNext(new Manual());

// Pipeline
Func<Ctx, Task> app = _ => Task.CompletedTask;
foreach (var step in steps.AsEnumerable().Reverse()) { var next = app; app = ctx => step(ctx, () => next(ctx)); }

// Middleware
app.Use(async (ctx, next) => { /* before */ await next(ctx); /* after */ });
```

**Checklist**

- [ ] Explain classic chain vs pipeline with an example of each
- [ ] Implement the claim chain: policy active, amount limit, fraud, auto-approve, manual review
- [ ] Implement expense approval by manager level
- [ ] Build a chain from DI registration order and test the order
- [ ] Compose a `Func<Context, Func<Task>, Task>` pipeline in reverse
- [ ] Write custom middleware that short-circuits
- [ ] Write a `DelegatingHandler` and attach it to a typed `HttpClient`
- [ ] Describe what happens when no handler handles a request and how to prevent it
- [ ] Explain why middleware order matters, with an example

**Interview questions (short answers)**

1. **What is Chain of Responsibility?** A behavioural pattern where a request passes along a chain of handlers until one handles it (or each adds its step).
2. **What problem does it solve?** Decouples the sender from the receivers and replaces long if/else rule blocks with independent, reorderable handlers.
3. **Classic chain vs pipeline?** Classic: one handler acts and the rest are skipped. Pipeline: every handler runs unless one short-circuits.
4. **Give the canonical .NET example.** ASP.NET Core middleware: each component receives `HttpContext` and `next`.
5. **What is short-circuiting?** A handler returning without calling `next`, so later handlers never run (e.g. static files, auth failures).
6. **Why does middleware order matter?** Each component only sees what earlier ones did; authentication must run before authorization, exception handling must be first.
7. **What is a `DelegatingHandler`?** An `HttpMessageHandler` that wraps the next one in the `HttpClient` pipeline for outgoing requests.
8. **What are MediatR pipeline behaviours?** `IPipelineBehavior<TRequest,TResponse>` wrappers around request handlers for validation, logging and transactions.
9. **How do you build a chain from DI?** Register handlers in order and inject `IEnumerable<T>`, which Microsoft DI returns in registration order.
10. **How do you compose delegates into a pipeline?** Start with a terminal delegate and wrap steps from last to first so each captures its `next`.
11. **What if no handler handles the request?** Without a terminal handler it is silently dropped; add a default handler or throw.
12. **Chain vs Decorator?** Similar shape; a decorator always delegates and adds behaviour, a chain handler may stop the request.
13. **Chain vs Strategy?** Strategy selects one algorithm up front; a chain finds the handler by passing the request along.
14. **How do you debug a long chain?** Log or record which handler decided, and test the chain order explicitly.
15. **Name other chains in .NET.** MVC and endpoint filters, gRPC interceptors, `IExceptionHandler`, EF Core interceptors, WPF routed events.
