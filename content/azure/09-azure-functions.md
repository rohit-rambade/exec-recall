# Azure Functions

Event-driven, serverless code in C#: you write small functions, Azure runs them when something happens (an HTTP call, a message, a timer, a new blob) and scales them for you. This page covers triggers and bindings, the .NET isolated worker model, the Claims platform's `ClaimApprovedHandler` and a stale-claims timer, local development with Azurite, hosting plans, managed identity connections, Durable Functions, deployment and monitoring.

## 1. Serverless Concepts

- **Event-driven:** code runs in response to a trigger; there is no long-running `Main` loop you manage.
- **Managed scale:** the platform adds and removes instances based on event volume (HTTP rate, queue length).
- **Pay per use** on consumption-style plans: billed for executions and resource use, with scale to zero when idle.
- **Small units:** each function does one job; a **function app** groups functions that deploy, scale and share settings together.

**Good fits on the Claims platform**

| Job | Trigger |
| --- | --- |
| Send SMS/email when a claim is approved | Service Bus queue `claim-approved` |
| Auto-reject claims pending too long | Timer (nightly) |
| Generate a thumbnail / virus-scan an uploaded claim document | Blob or Event Grid (blob created) in `stclaimsdocsdev` |
| Webhook from a hospital partner | HTTP |
| Update a read model when a claim document changes | Cosmos DB change feed |

## 2. Triggers and Bindings

A **trigger** starts the function (exactly one per function). **Bindings** connect to other services declaratively: **input** bindings read data in, **output** bindings write data out, so you write less SDK code.

| Service | Trigger | Input | Output | Package (isolated worker) |
| --- | --- | --- | --- | --- |
| HTTP | Yes | – | Response | `Microsoft.Azure.Functions.Worker.Extensions.Http.AspNetCore` |
| Timer | Yes (NCRONTAB) | – | – | `...Extensions.Timer` |
| Storage Queue | Yes | – | Yes | `...Extensions.Storage.Queues` |
| Service Bus | Yes (queue/topic subscription) | – | Yes | `...Extensions.ServiceBus` |
| Blob | Yes | Yes | Yes | `...Extensions.Storage.Blobs` |
| Cosmos DB | Yes (change feed) | Yes | Yes | `...Extensions.CosmosDB` |
| Event Grid | Yes | – | Yes | `...Extensions.EventGrid` |
| Event Hubs | Yes | – | Yes | `...Extensions.EventHubs` |
| SQL | Yes (change tracking) | Yes | Yes | `...Extensions.Sql` |

Each binding has a **connection** setting name (e.g. `ServiceBus`) that points to app settings, not to a connection string in code.

For complex logic you can skip bindings and inject SDK clients (`ServiceBusClient`, `BlobServiceClient`) via DI; that is often clearer and easier to test.

## 3. The .NET Isolated Worker Model

There are two .NET models:

| | In-process (legacy) | **Isolated worker** (current) |
| --- | --- | --- |
| Where your code runs | Inside the Functions host process | Separate .NET process talking to the host over gRPC |
| .NET versions | Tied to the host's .NET (LTS only) | Any supported .NET, including .NET 10 |
| `Program.cs`, middleware, full DI control | Limited | Yes, like ASP.NET Core |
| Status | Support ended (end of support announced for 10 November 2026; check current Microsoft Learn docs) | Recommended for all new and migrated apps |

Use the isolated worker model. Migration from in-process mostly means changing packages (`Microsoft.Azure.WebJobs.*` → `Microsoft.Azure.Functions.Worker.*`), attributes and `Program.cs`.

```bash
# Azure Functions Core Tools v4
func init ClaimsFunctions --worker-runtime dotnet-isolated --target-framework net10.0
cd ClaimsFunctions
func new --name ClaimApprovedHandler --template "ServiceBusQueueTrigger"
func new --name AutoRejectStaleClaims --template "TimerTrigger"
dotnet add package Microsoft.Azure.Functions.Worker.Extensions.ServiceBus
dotnet add package Azure.Identity
dotnet add package Microsoft.Extensions.Azure
```

**`Program.cs` with DI**

```csharp
using Azure.Identity;
using Microsoft.Azure.Functions.Worker.Builder;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Azure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var builder = FunctionsApplication.CreateBuilder(args);

builder.ConfigureFunctionsWebApplication();              // ASP.NET Core integration for HTTP triggers

builder.Services
    .AddApplicationInsightsTelemetryWorkerService()
    .ConfigureFunctionsApplicationInsights();

builder.Services.AddDbContext<ClaimsDbContext>(o =>
    o.UseSqlServer(builder.Configuration.GetConnectionString("ClaimsDb")));   // Authentication=Active Directory Default

builder.Services.AddAzureClients(c =>
{
    c.AddServiceBusClientWithNamespace(builder.Configuration["ServiceBus:FullyQualifiedNamespace"]);
    c.UseCredential(new DefaultAzureCredential());
});

builder.Services.AddHttpClient<INotificationSender, SmsNotificationSender>();
builder.Services.AddOptions<SmsOptions>().BindConfiguration("Sms").ValidateOnStart();

builder.Build().Run();
```

Configuration, logging (`ILogger<T>`), options and middleware (`builder.UseMiddleware<T>()`) work like any .NET host. Function classes get dependencies through constructor injection.

## 4. `ClaimApprovedHandler`: Service Bus–Triggered Notifications

When the Claims API approves claim 1003, it publishes a `ClaimApproved` message to queue `claim-approved` on `sb-claims-dev` (see "Azure Service Bus"). The Function sends the SMS/email.

```csharp
using Azure.Messaging.ServiceBus;
using Microsoft.Azure.Functions.Worker;
using Microsoft.Extensions.Logging;

public sealed record ClaimApproved(int ClaimId, string PolicyNo, string PatientName,
                                   string Phone, decimal ApprovedAmount, DateTimeOffset ApprovedAt);

public sealed class ClaimApprovedHandler(INotificationSender sender, ILogger<ClaimApprovedHandler> log)
{
    [Function(nameof(ClaimApprovedHandler))]
    public async Task Run(
        [ServiceBusTrigger("claim-approved", Connection = "ServiceBus", AutoCompleteMessages = false)]
        ServiceBusReceivedMessage message,
        ServiceBusMessageActions actions,
        CancellationToken ct)
    {
        var evt = message.Body.ToObjectFromJson<ClaimApproved>()!;
        log.LogInformation("Claim {ClaimId} approved for {Amount}; delivery {Count}",
            evt.ClaimId, evt.ApprovedAmount, message.DeliveryCount);

        try
        {
            // Idempotency: the same message can arrive more than once
            await sender.SendOnceAsync(
                idempotencyKey: $"claim-approved-{evt.ClaimId}",
                to: evt.Phone,
                text: $"Claim {evt.ClaimId} ({evt.PolicyNo}) approved for Rs {evt.ApprovedAmount:N0}.",
                ct);

            await actions.CompleteMessageAsync(message, ct);
        }
        catch (InvalidPhoneNumberException ex)
        {
            // Retrying will never succeed: dead-letter with a reason
            await actions.DeadLetterMessageAsync(message,
                deadLetterReason: "InvalidPhone", deadLetterErrorDescription: ex.Message, cancellationToken: ct);
        }
        // Any other exception: message is abandoned and retried until MaxDeliveryCount, then dead-lettered
    }
}
```

**Key points**

- With `AutoCompleteMessages = true` (default) the message is completed if the function returns without throwing, and abandoned if it throws.
- Delivery is **at least once**: make handlers idempotent (a "sent notifications" table keyed by claim ID, or Service Bus duplicate detection on the sender side).
- Tune concurrency and prefetch in `host.json`:

```json
{
  "version": "2.0",
  "extensions": {
    "serviceBus": {
      "maxConcurrentCalls": 16,
      "prefetchCount": 0,
      "maxAutoLockRenewalDuration": "00:05:00"
    }
  },
  "logging": {
    "logLevel": { "default": "Information", "Host.Results": "Information" }
  }
}
```

## 5. Timer Function: Auto-Rejecting Stale Pending Claims

Business rule: a claim still **Pending** 90 days after `ClaimDate` is auto-rejected (claims 1002 and 1007 would be candidates once old enough).

```csharp
public sealed class AutoRejectStaleClaims(ClaimsDbContext db, TimeProvider clock, ILogger<AutoRejectStaleClaims> log)
{
    // NCRONTAB has 6 fields: {second} {minute} {hour} {day} {month} {day-of-week}
    [Function(nameof(AutoRejectStaleClaims))]
    public async Task Run([TimerTrigger("0 30 1 * * *")] TimerInfo timer, CancellationToken ct)   // 01:30 daily
    {
        var cutoff = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime.AddDays(-90));

        int rejected = await db.Claims
            .Where(c => c.Status == "Pending" && c.ClaimDate < cutoff)
            .ExecuteUpdateAsync(s => s
                .SetProperty(c => c.Status, "Rejected")
                .SetProperty(c => c.ApprovedAmount, 0m), ct);

        log.LogInformation("Auto-rejected {Count} stale claims (cutoff {Cutoff}); past due: {PastDue}",
            rejected, cutoff, timer.IsPastDue);
    }
}
```

- Schedules use **UTC** by default. `WEBSITE_TIME_ZONE` changes that on some plans/OSes (check docs); prefer UTC and compute local times.
- Timer triggers use a blob lease so only **one instance** runs each occurrence, even when the app is scaled out (this needs a storage account in `AzureWebJobsStorage`).
- Make the job idempotent and safe to re-run; `RunOnStartup = true` is for debugging only.
- For heavy or long batch work, a Container Apps job may fit better (see "Azure Container Apps").

## 6. Output Bindings

Return values decorated with output attributes write to services without SDK code. With multiple outputs, return a class.

```csharp
public sealed class ClaimDecisionOutputs
{
    [ServiceBusOutput("claim-approved", Connection = "ServiceBus")]
    public ClaimApproved? Approved { get; init; }

    [HttpResult]                                   // from the ASP.NET Core integration package
    public IActionResult Response { get; init; } = new OkResult();
}

public sealed class ApproveClaimHttp(ClaimsDbContext db)
{
    [Function("ApproveClaim")]
    public async Task<ClaimDecisionOutputs> Run(
        [HttpTrigger(AuthorizationLevel.Function, "post", Route = "claims/{id:int}/approve")] HttpRequest req,
        int id, CancellationToken ct)
    {
        var claim = await db.Claims.Include(c => c.Policy).ThenInclude(p => p.Patient)
                                   .SingleOrDefaultAsync(c => c.ClaimId == id, ct);
        if (claim is null) return new() { Response = new NotFoundResult() };

        claim.Status = "Approved";
        claim.ApprovedAmount = claim.Amount;
        await db.SaveChangesAsync(ct);

        return new()
        {
            Approved = new ClaimApproved(claim.ClaimId, claim.Policy.PolicyNo, claim.Policy.Patient.Name,
                                         "<phone>", claim.Amount, DateTimeOffset.UtcNow),
            Response = new OkObjectResult(new { claim.ClaimId, claim.Status })
        };
    }
}
```

Note the gap: if the DB save succeeds but the output binding fails, you lose the event. For guaranteed publishing, use the **outbox pattern** (write the event to an Outbox table in the same transaction and publish it separately); see "Azure Service Bus". `AuthorizationLevel.Function` uses function keys; for user-facing APIs prefer Entra ID tokens (Easy Auth or JWT validation) or put API Management in front.

## 7. Local Development: `local.settings.json` and Azurite

`local.settings.json` holds app settings for local runs only. It is in `.gitignore` by default; keep it there.

```json
{
  "IsEncrypted": false,
  "Values": {
    "AzureWebJobsStorage": "UseDevelopmentStorage=true",
    "FUNCTIONS_WORKER_RUNTIME": "dotnet-isolated",
    "ServiceBus__fullyQualifiedNamespace": "sb-claims-dev.servicebus.windows.net",
    "Sms__ApiKey": "<local-test-key>"
  },
  "ConnectionStrings": {
    "ClaimsDb": "Server=localhost;Database=TechNotesDb;Trusted_Connection=True;TrustServerCertificate=True"
  }
}
```

- `ServiceBus__fullyQualifiedNamespace` serves both the trigger's identity connection and `Program.cs`, which reads it as `ServiceBus:FullyQualifiedNamespace` (configuration keys are case-insensitive and `__` maps to `:`).
- **Azurite** emulates Blob, Queue and Table storage locally (`UseDevelopmentStorage=true`). Visual Studio starts it automatically; otherwise `npm install -g azurite` then `azurite`, or run the Docker image.
- The host needs `AzureWebJobsStorage` for timers, leases and some triggers.
- Service Bus has an official emulator (container) for local testing; or point at a real dev namespace, authenticating as yourself via `DefaultAzureCredential` (you need **Azure Service Bus Data Receiver** on `sb-claims-dev`).
- Run with `func start` or F5 in Visual Studio/Rider; `.NET Aspire` can also orchestrate Functions projects (see "Azure Developer CLI (azd) & .NET Aspire on Azure").

## 8. Managed Identity Connections

Bindings accept identity-based connections instead of connection strings. Use the setting name prefix with a double underscore suffix:

| Setting (connection name `ServiceBus`) | Value |
| --- | --- |
| `ServiceBus__fullyQualifiedNamespace` | `sb-claims-dev.servicebus.windows.net` |
| `ServiceBus__credential` (user-assigned only) | `managedidentity` |
| `ServiceBus__clientId` (user-assigned only) | client ID of `id-claims-api` or a function-specific identity |

Equivalent patterns: `AzureWebJobsStorage__accountName` (or `__blobServiceUri`/`__queueServiceUri`) for the host storage, `CosmosDb__accountEndpoint` for Cosmos DB, `EventHubs__fullyQualifiedNamespace`.

```bash
az functionapp identity assign -n func-claims-dev -g rg-claims-dev
PRINCIPAL=$(az functionapp identity show -n func-claims-dev -g rg-claims-dev --query principalId -o tsv)
SB_ID=$(az servicebus namespace show -n sb-claims-dev -g rg-claims-dev --query id -o tsv)
az role assignment create --assignee "$PRINCIPAL" --role "Azure Service Bus Data Receiver" --scope "$SB_ID"
az functionapp config appsettings set -n func-claims-dev -g rg-claims-dev \
  --settings ServiceBus__fullyQualifiedNamespace=sb-claims-dev.servicebus.windows.net
```

The host storage account also needs roles (e.g. Storage Blob Data Owner, plus Queue/Table roles depending on triggers used); see the docs for the exact list per feature.

## 9. Hosting Plans

Plans differ in scaling, cold starts, networking and billing. Names and limits change; check current Microsoft Learn docs and the pricing calculator.

| Plan | Scale | Scale to zero | Cold start | VNet | Max duration | Billing | Use for |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Flex Consumption** | Event-driven, fast, per-function scaling, high max instances | Yes (optional always-ready instances) | Reduced with always-ready | Yes | Long (configurable) | Per execution/GB-s + always-ready | Default choice for new serverless apps (Linux) |
| **Consumption** (classic) | Event-driven | Yes | Yes | No | Default 5 min, max 10 min | Per execution/GB-s, monthly free grant | Small/legacy apps; Linux Consumption is being retired (check dates) |
| **Premium (Elastic Premium)** | Event-driven with pre-warmed instances | No (min 1 instance) | Avoided | Yes | Unbounded (guaranteed 60 min) | Per instance core/memory | Low latency, VNet, heavy workloads |
| **Dedicated (App Service plan)** | Manual/autoscale | No | None if Always On | Yes | Unbounded with Always On | Plan instances | Reuse existing App Service capacity |
| **Container Apps** | KEDA-based | Yes | Yes | Yes | Long | Container Apps billing | Functions alongside other containers |

```bash
# Flex Consumption function app (check `az functionapp create --help` for current flags)
az storage account create -n stclaimsfuncdev -g rg-claims-dev -l centralindia --sku Standard_LRS --allow-shared-key-access false
az functionapp create -n func-claims-dev -g rg-claims-dev \
  --storage-account stclaimsfuncdev --flexconsumption-location centralindia \
  --runtime dotnet-isolated --runtime-version 10.0 \
  --assign-identity [system]
az monitor app-insights component create -a appi-claims-dev -g rg-claims-dev -l centralindia --workspace log-claims-dev
```

## 10. Cold Starts and Scaling

**Cold start** = time to allocate an instance, load the host and your worker, and run startup code before the first execution. Noticeable on scale-to-zero plans, especially for HTTP.

Reduce it by:

- Flex Consumption **always-ready instances** or Premium **pre-warmed** instances.
- Keeping startup light (no heavy work in `Program.cs`), ReadyToRun publishing, fewer dependencies.
- Not using HTTP functions on Consumption for latency-critical user APIs; host those in App Service or Container Apps.

**Scaling** is driven by the trigger: HTTP request rate, queue length/message age, event hub partitions. Points to remember:

- Scale-out means **parallel executions**: protect downstream SQL (`maxConcurrentCalls`, per-function `maximumInstanceCount` in Flex, or a smaller batch size).
- Instances can be recycled at any time: no in-memory state between executions.
- `static` clients (`HttpClient`, `ServiceBusClient`) should be singletons via DI, not created per execution.
- Event Hubs scale is limited by partition count; Service Bus sessions limit concurrency per session.

## 11. Durable Functions Basics

**Durable Functions** adds stateful workflows to Functions. You write an **orchestrator** in plain C#; it calls **activities** (the real work). State is checkpointed to storage (or Durable Task Scheduler/MSSQL backends), so workflows survive restarts and can wait for days.

| Piece | Role |
| --- | --- |
| Client function | Starts an orchestration (`DurableTaskClient.ScheduleNewOrchestrationInstanceAsync`) |
| Orchestrator | Coordinates steps; must be **deterministic** (no `DateTime.Now`, no I/O, no random; use `context.CurrentUtcDateTime`) |
| Activity | Does work: DB updates, HTTP calls, sending messages |
| Entity | Small durable state object (optional) |

**Function chaining + human approval for a high-value claim (e.g. 1002, Rs 120000)**

```csharp
// dotnet add package Microsoft.Azure.Functions.Worker.Extensions.DurableTask
public static class HighValueClaimWorkflow
{
    [Function(nameof(HighValueClaimWorkflow))]
    public static async Task<string> Orchestrate([OrchestrationTrigger] TaskOrchestrationContext ctx)
    {
        var claimId = ctx.GetInput<int>();

        await ctx.CallActivityAsync(nameof(ValidatePolicy), claimId);           // step 1
        await ctx.CallActivityAsync(nameof(RequestManagerApproval), claimId);   // step 2: email a manager

        using var cts = new CancellationTokenSource();
        var approval = ctx.WaitForExternalEvent<bool>("ManagerDecision", cts.Token);
        var timeout  = ctx.CreateTimer(ctx.CurrentUtcDateTime.AddDays(3), cts.Token);

        var winner = await Task.WhenAny(approval, timeout);
        cts.Cancel();
        bool approved = winner == approval && approval.Result;

        await ctx.CallActivityAsync(nameof(RecordDecision), new Decision(claimId, approved));   // step 3
        return approved ? "Approved" : "Rejected";
    }

    [Function(nameof(ValidatePolicy))]
    public static Task ValidatePolicy([ActivityTrigger] int claimId) => Task.CompletedTask; // real checks here

    [Function(nameof(RequestManagerApproval))]
    public static Task RequestManagerApproval([ActivityTrigger] int claimId) => Task.CompletedTask;

    [Function(nameof(RecordDecision))]
    public static Task RecordDecision([ActivityTrigger] Decision d) => Task.CompletedTask;

    [Function("StartHighValueReview")]
    public static async Task<HttpResponseData> Start(
        [HttpTrigger(AuthorizationLevel.Function, "post", Route = "claims/{id:int}/review")] HttpRequestData req,
        int id, [DurableClient] DurableTaskClient client)
    {
        string instanceId = await client.ScheduleNewOrchestrationInstanceAsync(nameof(HighValueClaimWorkflow), id);
        return await client.CreateCheckStatusResponseAsync(req, instanceId);
    }
}

public sealed record Decision(int ClaimId, bool Approved);
// Manager's approval endpoint calls: client.RaiseEventAsync(instanceId, "ManagerDecision", true)
```

Other patterns: **fan-out/fan-in** (process many documents in parallel, then aggregate), **async HTTP APIs** (status endpoint for long jobs), **monitor** (poll until a condition), **aggregator** (entities). For pure integration flows with connectors, compare with "Azure Logic Apps & Integration Basics".

## 12. Deploying

```bash
func azure functionapp publish func-claims-dev            # Core Tools: builds and deploys
# or zip deploy a dotnet publish output
dotnet publish -c Release -o publish
(cd publish && zip -r ../func.zip .)
az functionapp deployment source config-zip -n func-claims-dev -g rg-claims-dev --src func.zip
```

- CI/CD: `Azure/functions-action` in GitHub Actions with OIDC login (see "CI/CD with GitHub Actions & Azure DevOps").
- `azd` can provision and deploy Functions with the API (see "Azure Developer CLI (azd) & .NET Aspire on Azure").
- Deployment slots exist on Premium/Dedicated (and limited elsewhere; check docs). Flex Consumption uses rolling updates instead.
- Set `FUNCTIONS_WORKER_RUNTIME=dotnet-isolated` and app settings (identity connections, `APPLICATIONINSIGHTS_CONNECTION_STRING`) in Bicep, not by hand.

## 13. Monitoring

- **Application Insights** (`appi-claims-dev`) receives invocations, dependencies, exceptions and logs from both the host and your worker.
- The isolated worker's default Application Insights filter drops logs below Warning; remove that rule if you need Information logs:

```csharp
builder.Logging.Services.Configure<LoggerFilterOptions>(o =>
{
    var rule = o.Rules.FirstOrDefault(r => r.ProviderName ==
        "Microsoft.Extensions.Logging.ApplicationInsights.ApplicationInsightsLoggerProvider");
    if (rule is not null) o.Rules.Remove(rule);
});
```

```kusto
requests
| where cloud_RoleName == "func-claims-dev" and name == "ClaimApprovedHandler"
| summarize total = count(), failed = countif(success == false), p95 = percentile(duration, 95) by bin(timestamp, 15m)
```

- Watch Service Bus **dead-letter count** and **active message count** with alerts; a growing queue means the function is failing or under-scaled.
- Use sampling settings in `host.json` to control telemetry cost.

## 14. When Not to Use Functions

| Situation | Better choice |
| --- | --- |
| A full REST API with many endpoints, middleware, OpenAPI, consistent low latency | App Service or Container Apps (ASP.NET Core) |
| Long-running CPU-heavy batch jobs (hours) | Container Apps jobs, Azure Batch |
| Steady high load 24/7 | Dedicated compute is often cheaper and simpler |
| Workflow mostly calling SaaS connectors with little code | Logic Apps |
| Needs WebSockets / long-lived connections | App Service, Container Apps, or Azure SignalR Service |
| Many functions sharing complex state | A proper service with a database |

## 15. Common Mistakes

- Starting new apps on the in-process model.
- Non-idempotent queue handlers (duplicate SMS on retry).
- Creating `HttpClient`/`ServiceBusClient` per invocation.
- Using connection strings with keys instead of `__fullyQualifiedNamespace` and managed identity.
- Missing `AzureWebJobsStorage` (timers and leases fail) or forgetting its role assignments with identity-based storage.
- Committing `local.settings.json`.
- Assuming a timer runs in local time.
- Doing I/O or `DateTime.UtcNow` inside a Durable orchestrator.
- Letting scale-out overwhelm Azure SQL.

## 16. Practice

1. **Create the app.** Initialise an isolated .NET 10 Functions project with `ClaimApprovedHandler` and run it locally against a dev Service Bus namespace with your own identity.
   *Hint:* Assign yourself Azure Service Bus Data Receiver; set `ServiceBus__fullyQualifiedNamespace` in `local.settings.json`.
2. **Idempotency.** Send the same `ClaimApproved` message for claim 1003 twice; make sure only one notification is recorded.
   *Solution:* A `SentNotifications` table with a unique key on `(ClaimId, Type)`; catch the duplicate-key error and complete the message.
3. **Timer.** Implement `AutoRejectStaleClaims`, run it locally with `RunOnStartup = true` against a local `TechNotesDb`, and confirm claims 1002/1007 change status when older than the cutoff. Then remove `RunOnStartup`.
4. **Deploy.** Create `func-claims-dev` on Flex Consumption with a system-assigned identity, grant roles, deploy with `func azure functionapp publish`, and send a test message.
5. **Durable.** Build the `HighValueClaimWorkflow`; start it for claim 1002, raise `ManagerDecision` and check the status endpoint.

## 17. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- A function app groups functions that deploy and scale together; each function has one trigger and any number of bindings.
- Use the **isolated worker** model with `FunctionsApplication.CreateBuilder` and normal DI.
- Service Bus triggers are at-least-once: idempotent handlers, dead-letter poison messages.
- Timer triggers use 6-field NCRONTAB in UTC and run once per schedule across instances.
- Identity-based connections use `<Connection>__fullyQualifiedNamespace` (or `__accountName`, `__accountEndpoint`) plus RBAC roles.
- Flex Consumption is the default serverless plan for new apps; Premium for no cold start and heavy work; Dedicated to reuse App Service plans.
- Durable Functions orchestrators must be deterministic; activities do the I/O.
- Local dev: `local.settings.json` (not committed), Azurite, Core Tools.

**Cheat sheet**

```bash
func init ClaimsFunctions --worker-runtime dotnet-isolated --target-framework net10.0
func new --name ClaimApprovedHandler --template "ServiceBusQueueTrigger"
func start
az functionapp create -n func-claims-dev -g rg-claims-dev --storage-account stclaimsfuncdev \
  --flexconsumption-location centralindia --runtime dotnet-isolated --runtime-version 10.0
az functionapp config appsettings set -n func-claims-dev -g rg-claims-dev \
  --settings ServiceBus__fullyQualifiedNamespace=sb-claims-dev.servicebus.windows.net
func azure functionapp publish func-claims-dev
```

```csharp
[Function("ClaimApprovedHandler")]
public Task Run([ServiceBusTrigger("claim-approved", Connection = "ServiceBus")] ClaimApproved evt) => ...;

[Function("AutoRejectStaleClaims")]
public Task Run([TimerTrigger("0 30 1 * * *")] TimerInfo timer) => ...;

[ServiceBusOutput("claim-approved", Connection = "ServiceBus")]   // on a return property
```

**Checklist**

- [ ] Isolated worker on a supported .NET version
- [ ] Managed identity connections for Service Bus, Storage and SQL; no keys in settings
- [ ] Handlers idempotent; poison messages dead-lettered with reasons
- [ ] Concurrency limited to protect downstream databases
- [ ] Timer schedules in UTC, jobs safe to re-run
- [ ] `local.settings.json` git-ignored
- [ ] Application Insights connected; log filter adjusted; alerts on failures and dead letters
- [ ] Hosting plan chosen for latency, VNet and duration needs
- [ ] Deployment through CI/CD, settings in Bicep

**Interview questions (short answers)**

1. **What is a trigger vs a binding?** A trigger starts a function (one per function); bindings declaratively read input or write output to services.
2. **In-process vs isolated worker?** Isolated runs your code in a separate process with full control of .NET version, DI and middleware; in-process is legacy and out of support.
3. **How do you configure DI in isolated Functions?** In `Program.cs` via `FunctionsApplication.CreateBuilder(args)` and `builder.Services`.
4. **What happens if a Service Bus–triggered function throws?** The message is abandoned and redelivered until max delivery count, then dead-lettered.
5. **Why must queue handlers be idempotent?** Delivery is at least once; retries and duplicates happen.
6. **What is the NCRONTAB format?** Six fields including seconds: `{sec} {min} {hour} {day} {month} {dow}`, UTC by default.
7. **How do you connect a trigger with managed identity?** Set `<ConnectionName>__fullyQualifiedNamespace` (or equivalent) and grant the identity the data role.
8. **Consumption vs Flex Consumption vs Premium?** Consumption: classic pay-per-use with limits; Flex: faster scaling, VNet, always-ready option; Premium: pre-warmed, no scale to zero, long runs.
9. **What causes cold starts and how do you reduce them?** Instance allocation and startup on scale-from-zero; use always-ready/pre-warmed instances and light startup.
10. **What is `AzureWebJobsStorage` for?** Host state: timer leases, blob trigger receipts, Durable state and keys.
11. **What is Azurite?** A local emulator for Blob, Queue and Table storage.
12. **What is Durable Functions?** An extension for stateful, checkpointed workflows using orchestrator and activity functions.
13. **Why must orchestrators be deterministic?** They are replayed from history; non-deterministic code would take different paths on replay.
14. **When would you not use Functions?** Full APIs needing consistent low latency, very long batch jobs, steady 24/7 load, or connector-heavy workflows.
15. **How do output bindings handle multiple outputs in isolated?** Return a class whose properties carry output binding attributes.
