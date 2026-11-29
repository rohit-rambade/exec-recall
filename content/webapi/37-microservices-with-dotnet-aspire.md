# Microservices with .NET Aspire

When (and when not) to split ClaimsApi into microservices, how the pieces talk to each other (HTTP, gRPC, messaging with RabbitMQ or Azure Service Bus), the outbox pattern, idempotent consumers, an API gateway with YARP, and how .NET Aspire runs, wires up and observes the whole thing locally and deploys it to Azure.

## 1. Monolith vs Modular Monolith vs Microservices

| | Monolith | Modular monolith | Microservices |
| --- | --- | --- | --- |
| Deployment unit | One app | One app, strict internal modules | Many independently deployed services |
| Database | One | One, but each module owns its tables/schema | One per service |
| Calls between parts | In-process method calls | In-process calls through module interfaces | Network calls (HTTP/gRPC) and messages |
| Transactions | Simple ACID | Simple ACID | No cross-service transactions; eventual consistency |
| Debugging | Easy, one process | Easy | Hard: distributed tracing needed |
| Scaling | Scale the whole app | Scale the whole app | Scale each service independently |
| Team independence | Low (one codebase, one release) | Medium | High (each team ships on its own) |
| Operational cost | Low | Low | High: CI/CD per service, gateway, broker, monitoring |
| Failure modes | Process down = all down | Same | Partial failures, timeouts, retries, duplicates |

**Honest trade-off:** microservices solve an *organisational* problem (many teams stepping on each other in one codebase) and a *scaling* problem (one part needs very different resources). They do not make code cleaner on their own; a badly structured monolith becomes a badly structured *distributed* system.

**When NOT to use microservices**

- A small team (one or two teams) can ship the whole product. ClaimsApi as built in this section is in this category.
- The domain boundaries are not yet clear. Splitting on wrong boundaries means constant cross-service changes.
- You have no automated CI/CD, containerisation, centralised logging or tracing yet.
- The parts need strong consistency with each other (a single transaction across them).
- The motivation is "it is modern" or a CV line.

**A sensible path:** start with a modular monolith (Clean Architecture with clear module boundaries, see the Clean Architecture & Project Design page). Extract a module into a service only when you have a concrete reason: different scaling, a separate team, a different release cadence, or isolating a risky dependency.

## 2. Splitting ClaimsApi into Services

Suppose ClaimsApi grows: an underwriting team owns policies, a claims team owns claims, and notifications (email/SMS to patients) are slow and flaky. A reasonable split:

| Service | Owns | Main endpoints / events | Database |
| --- | --- | --- | --- |
| **Claims service** | Claims, hospitals | `/api/claims`, `/api/hospitals`; publishes `ClaimApproved`, `ClaimRejected` | `ClaimsDb` |
| **Policy service** | Patients, policies | `/api/policies/{id}`, gRPC `GetPolicy` for coverage checks | `PolicyDb` |
| **Notification service** | Notification log, templates | No public API; consumes `ClaimApproved`/`ClaimRejected` | `NotificationDb` |

```mermaid
flowchart LR
    C[Client / SPA] --> G[API Gateway<br/>YARP]
    G -->|/api/claims, /api/hospitals| CS[Claims service]
    G -->|/api/policies| PS[Policy service]
    CS -->|gRPC GetPolicy<br/>sync| PS
    CS -->|publish ClaimApproved<br/>async| MB[(RabbitMQ /<br/>Azure Service Bus)]
    MB --> NS[Notification service]
    CS --- CDB[(ClaimsDb)]
    PS --- PDB[(PolicyDb)]
    NS --- NDB[(NotificationDb)]
    CS -. cache .- R[(Redis)]
```

## 3. Service Boundaries and Database-per-Service

**Boundaries** follow business capabilities (Domain-Driven Design "bounded contexts"), not technical layers. "Claims", "Policies" and "Notifications" are capabilities; "DataAccessService" or "ValidationService" are not.

Good boundary signs:

- Most changes touch one service only.
- A service can answer most of its requests from its own data.
- The service has a clear owner team.

**Database-per-service:** each service owns its data and no other service reads its tables directly. The Claims service stores `PolicyId` as a plain number, not a foreign key into another database.

| Need | Monolith way | Microservice way |
| --- | --- | --- |
| Claim needs policy dates | `JOIN Policies` | Call Policy service (gRPC) or keep a local read-only copy updated by `PolicyUpdated` events |
| Show `patientName` on a claim | `Include(c => c.Policy!.Patient)` | Store a denormalised `PatientName` on the claim at creation, or compose in the gateway/BFF |
| Approve claim + log notification | One transaction | Claims commits; Notification reacts to an event later (eventual consistency) |

**Why not share one database?** A shared database couples deployments (a column rename breaks three services), hides dependencies, and stops each team from choosing its own schema and migrations. It is the most common way to end up with a "distributed monolith".

## 4. Synchronous vs Asynchronous Communication

| | Synchronous (HTTP/REST, gRPC) | Asynchronous (messaging) |
| --- | --- | --- |
| Shape | Request/response, caller waits | Fire an event or command, carry on |
| Coupling | Temporal: callee must be up now | Decoupled in time: broker stores the message |
| Good for | Queries needed to answer *this* request (policy coverage check) | Side effects and notifications (send email after approval) |
| Failure handling | Timeouts, retries, circuit breakers | Retries, dead-letter queues, idempotent consumers |
| Consistency | Immediate | Eventual |
| Latency for caller | Sum of all downstream calls | Only the local work + publish |

**Rule of thumb:** query synchronously, react asynchronously. Keep synchronous call chains short (one hop is fine; Claims → Policy → Patient → Audit is a smell).

**HTTP call from Claims to Policy** (typed client, see the Calling Other APIs page):

```csharp
builder.Services.AddHttpClient<PolicyClient>(c =>
    c.BaseAddress = new Uri("https+http://policy-service"));   // resolved by service discovery

public sealed class PolicyClient(HttpClient http)
{
    public Task<PolicyDto?> GetAsync(int policyId, CancellationToken ct) =>
        http.GetFromJsonAsync<PolicyDto>($"/api/policies/{policyId}", ct);
}
```

**gRPC alternative** (contract-first, binary, HTTP/2; see the gRPC Services page):

```csharp
builder.Services.AddGrpcClient<PolicyLookup.PolicyLookupClient>(o =>
    o.Address = new Uri("https://policy-service"));
```

## 5. Messaging: Publishing `ClaimApproved`

The event is a contract shared between services. Put it in a small contracts library (or duplicate it; some teams prefer copying contracts to avoid a shared package). Events are named in the past tense and carry what consumers need, so they do not have to call back.

```csharp
namespace ClaimsApi.Contracts;

public record ClaimApproved(
    Guid EventId,
    int ClaimId,
    string PolicyNo,
    string PatientName,
    decimal ApprovedAmount,
    DateTimeOffset ApprovedAt);
```

### Brokers

| | RabbitMQ | Azure Service Bus |
| --- | --- | --- |
| Hosting | Self-hosted / container / CloudAMQP | Fully managed Azure PaaS |
| Model | Exchanges → queues (fanout, topic, direct) | Queues and topics/subscriptions |
| Local dev | Docker container (Aspire `AddRabbitMQ`) | Real namespace or the emulator (Aspire `AddAzureServiceBus(...).RunAsEmulator()` in recent versions) |
| Extras | Very flexible routing | Sessions (ordering), scheduled messages, duplicate detection, dead-lettering built in |

### Option A: MassTransit

MassTransit is a popular abstraction over RabbitMQ, Azure Service Bus, Amazon SQS and others: it handles serialisation, topology, retries, the outbox and consumers.

> **Licensing note:** MassTransit announced that **v9 moves to a commercial licence**, while **v8 stays open source** (Apache 2.0) with support for a limited period. Check the current licence terms before adopting it; alternatives include Wolverine, NServiceBus (commercial), Rebus, or the raw broker SDKs (Option B).

```bash
dotnet add package MassTransit.RabbitMQ
```

```csharp
// Claims service: Program.cs
builder.Services.AddMassTransit(x =>
{
    x.UsingRabbitMq((ctx, cfg) =>
    {
        cfg.Host(builder.Configuration.GetConnectionString("messaging"));   // injected by Aspire
        cfg.ConfigureEndpoints(ctx);
    });
});
```

```csharp
// Claims service: ClaimService.ApproveAsync
public async Task<ClaimDto> ApproveAsync(int id, ApproveClaimRequest req, CancellationToken ct)
{
    var claim = await db.Claims.FindAsync([id], ct)
        ?? throw new NotFoundException($"Claim {id} was not found.");

    claim.Approve(req.ApprovedAmount);              // domain rule: only Pending, 0 < amount <= Amount

    // PolicyNo and PatientName are denormalised onto Claim in this service (no JOIN to PolicyDb)
    await publisher.Publish(new ClaimApproved(
        Guid.NewGuid(), claim.ClaimId, claim.PolicyNo, claim.PatientName,
        req.ApprovedAmount, timeProvider.GetUtcNow()), ct);   // IPublishEndpoint publisher

    await db.SaveChangesAsync(ct);                  // with the EF outbox, publish + save are atomic (section 6)
    return claim.ToDto();
}
```

```csharp
// Notification service: the consumer
public sealed class ClaimApprovedConsumer(
    NotificationDbContext db, IEmailSender email, ILogger<ClaimApprovedConsumer> logger)
    : IConsumer<ClaimApproved>
{
    public async Task Consume(ConsumeContext<ClaimApproved> context)
    {
        var e = context.Message;
        logger.LogInformation("Claim {ClaimId} approved for {Amount}", e.ClaimId, e.ApprovedAmount);

        await email.SendAsync(e.PatientName,
            $"Your claim {e.ClaimId} on {e.PolicyNo} was approved for {e.ApprovedAmount:N0}.",
            context.CancellationToken);
    }
}

// Notification service: Program.cs
builder.Services.AddMassTransit(x =>
{
    x.AddConsumer<ClaimApprovedConsumer>();
    x.UsingRabbitMq((ctx, cfg) =>
    {
        cfg.Host(builder.Configuration.GetConnectionString("messaging"));
        cfg.UseMessageRetry(r => r.Exponential(5, TimeSpan.FromSeconds(1),
                                               TimeSpan.FromMinutes(1), TimeSpan.FromSeconds(5)));
        cfg.ConfigureEndpoints(ctx);              // creates a queue bound to the ClaimApproved exchange
    });
});
```

Failed messages, after retries, go to an `_error` queue (RabbitMQ) or the dead-letter queue (Service Bus) for inspection and replay.

### Option B: Azure Service Bus SDK directly

```csharp
// Claims service (publisher): topic "claim-events"
builder.AddAzureServiceBusClient("messaging");          // Aspire client integration; or new ServiceBusClient(...)

public sealed class ClaimEventPublisher(ServiceBusClient client)
{
    private readonly ServiceBusSender _sender = client.CreateSender("claim-events");

    public Task PublishAsync(ClaimApproved e, CancellationToken ct) =>
        _sender.SendMessageAsync(new ServiceBusMessage(BinaryData.FromObjectAsJson(e))
        {
            MessageId = e.EventId.ToString(),      // enables broker duplicate detection
            Subject = nameof(ClaimApproved),
        }, ct);
}
```

```csharp
// Notification service (consumer): run a processor inside a BackgroundService
await using var processor = client.CreateProcessor("claim-events", "notifications",
    new ServiceBusProcessorOptions { AutoCompleteMessages = false, MaxConcurrentCalls = 4 });

processor.ProcessMessageAsync += async args =>
{
    var e = args.Message.Body.ToObjectFromJson<ClaimApproved>()!;
    await using var scope = scopes.CreateAsyncScope();             // scoped DbContext per message
    await scope.ServiceProvider.GetRequiredService<ClaimApprovedHandler>().HandleAsync(e, args.CancellationToken);
    await args.CompleteMessageAsync(args.Message, args.CancellationToken);   // only after success
};
processor.ProcessErrorAsync += args => { logger.LogError(args.Exception, "Service Bus error"); return Task.CompletedTask; };

await processor.StartProcessingAsync(stoppingToken);
```

Unfinished messages are redelivered and, after `MaxDeliveryCount` attempts, moved to the subscription's dead-letter queue.

With RabbitMQ directly, use `RabbitMQ.Client` (v7 has an async-only API: `CreateConnectionAsync`, `CreateChannelAsync`, `BasicPublishAsync`, `AsyncEventingBasicConsumer`). You then own exchange/queue declaration, acknowledgements and retries yourself, which is why many teams use a library.

## 6. The Outbox Pattern and Idempotent Consumers

### The dual-write problem

`SaveChangesAsync()` and `Publish()` are two different systems. Either order can fail half-way:

- Save, then publish fails → claim is Approved but no one is notified.
- Publish, then save fails → patient is told "approved" but the claim is still Pending.

### Transactional outbox

Write the event into an `OutboxMessages` table **in the same database transaction** as the business change. A background relay reads unsent rows and publishes them, marking them sent.

```mermaid
sequenceDiagram
    participant API as Claims service
    participant DB as ClaimsDb
    participant R as Outbox relay
    participant MB as Broker
    API->>DB: one transaction: UPDATE Claims + INSERT OutboxMessages
    loop every few seconds
        R->>DB: SELECT unsent rows
        R->>MB: publish
        R->>DB: mark sent
    end
```

```csharp
public class OutboxMessage
{
    public Guid Id { get; set; }
    public required string Type { get; set; }
    public required string Payload { get; set; }      // JSON
    public DateTimeOffset OccurredAt { get; set; }
    public DateTimeOffset? SentAt { get; set; }
}

// In ApproveAsync, instead of publishing directly:
db.OutboxMessages.Add(new OutboxMessage
{
    Id = evt.EventId, Type = nameof(ClaimApproved),
    Payload = JsonSerializer.Serialize(evt), OccurredAt = evt.ApprovedAt,
});
await db.SaveChangesAsync(ct);    // claim + outbox row in ONE transaction
```

The relay is a `BackgroundService` with a `PeriodicTimer` (see the Background Services page). With MassTransit you get this built in:

```csharp
builder.Services.AddMassTransit(x =>
{
    x.AddEntityFrameworkOutbox<ClaimsDbContext>(o =>
    {
        o.UseSqlServer();
        o.UseBusOutbox();          // IPublishEndpoint.Publish writes to the outbox table
    });
    x.UsingRabbitMq((ctx, cfg) => cfg.ConfigureEndpoints(ctx));
});

// ClaimsDbContext.OnModelCreating
modelBuilder.AddInboxStateEntity();
modelBuilder.AddOutboxMessageEntity();
modelBuilder.AddOutboxStateEntity();
```

### Idempotent consumers

The outbox gives **at-least-once** delivery: a relay can crash after publishing but before marking sent, so the same message may arrive twice. Brokers also redeliver after a consumer crash. Consumers must therefore be **idempotent**: processing a message twice has the same effect as once.

```csharp
public sealed class ClaimApprovedHandler(NotificationDbContext db, IEmailSender email)
{
    public async Task HandleAsync(ClaimApproved e, CancellationToken ct)
    {
        // ProcessedMessages has a primary key on MessageId
        if (await db.ProcessedMessages.AnyAsync(m => m.MessageId == e.EventId, ct))
            return;                                       // already handled

        await email.SendAsync(e.PatientName, $"Claim {e.ClaimId} approved.", ct);

        db.ProcessedMessages.Add(new ProcessedMessage { MessageId = e.EventId, ProcessedAt = DateTimeOffset.UtcNow });
        await db.SaveChangesAsync(ct);                    // a duplicate insert fails on the PK: safe
    }
}
```

Other idempotency techniques: natural keys (`INSERT ... WHERE NOT EXISTS`), upserts, state checks ("already Approved → ignore"), and broker duplicate detection (Service Bus `MessageId`). MassTransit's inbox (`AddInboxStateEntity`) deduplicates consumers for you.

## 7. API Gateway with YARP

Clients should not know about every service's address. An **API gateway** is the single entry point: routing, TLS, authentication, rate limiting, CORS, and sometimes response aggregation. **YARP** (Yet Another Reverse Proxy) is Microsoft's reverse-proxy library, hosted inside a normal ASP.NET Core app.

```bash
dotnet new web -n ClaimsApi.Gateway
dotnet add ClaimsApi.Gateway package Yarp.ReverseProxy
```

```csharp
// ClaimsApi.Gateway/Program.cs
var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults();

builder.Services.AddReverseProxy()
    .LoadFromConfig(builder.Configuration.GetSection("ReverseProxy"))
    .AddServiceDiscoveryDestinationResolver();      // resolve "https+http://claims-service"

builder.Services.AddAuthentication().AddJwtBearer();   // validate tokens once at the edge (optional)
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(o => o.AddFixedWindowLimiter("edge", l =>
    { l.PermitLimit = 100; l.Window = TimeSpan.FromSeconds(10); }));

var app = builder.Build();
app.UseAuthentication();
app.UseAuthorization();
app.UseRateLimiter();
app.MapReverseProxy();
app.MapDefaultEndpoints();
app.Run();
```

```json
{
  "ReverseProxy": {
    "Routes": {
      "claims":    { "ClusterId": "claims",   "RateLimiterPolicy": "edge", "Match": { "Path": "/api/claims/{**rest}" } },
      "hospitals": { "ClusterId": "claims",   "Match": { "Path": "/api/hospitals/{**rest}" } },
      "policies":  { "ClusterId": "policies", "Match": { "Path": "/api/policies/{**rest}" } }
    },
    "Clusters": {
      "claims":   { "Destinations": { "d1": { "Address": "https+http://claims-service" } } },
      "policies": { "Destinations": { "d1": { "Address": "https+http://policy-service" } } }
    }
  }
}
```

Points:

- Each service should still validate the JWT (defence in depth); the gateway forwards the `Authorization` header by default.
- YARP also does load balancing, health checks of destinations, and request/response transforms.
- Alternatives: Azure API Management, Ocelot, Envoy, NGINX, Kong. A **BFF** (Backend for Frontend) is a gateway tailored to one client (web vs mobile).
- Recent Aspire versions also offer a YARP hosting integration (`AddYarp`) so the gateway can be declared in the AppHost; check your version's docs.

## 8. What .NET Aspire Is

**.NET Aspire** (renamed simply **"Aspire"** in recent releases, which also introduced the `aspire` CLI; naming and versioning have changed quickly, so check the current docs) is an opinionated, code-first toolkit for building, running and deploying distributed apps. For a developer it gives:

| Feature | What you get |
| --- | --- |
| **Orchestration** (AppHost) | One `dotnet run` (or `aspire run`) starts every service plus SQL Server, RabbitMQ and Redis containers, in the right order |
| **Service discovery** | Services call each other by name (`https+http://policy-service`); ports are assigned and injected for you |
| **Integrations** | NuGet packages that add a resource to the AppHost and configure the matching client (health check, telemetry, retries) in the service |
| **ServiceDefaults** | One shared method that wires OpenTelemetry, health checks, resilience and service discovery into every service |
| **Dashboard** | Local UI with resources, console logs, structured logs, distributed traces and metrics |
| **Deployment** | Describes the app model so tools like `azd` can provision Azure Container Apps, or publishers can generate Docker Compose / Kubernetes artefacts |

Aspire is mainly about the **inner loop** (local dev and debugging). It does not replace Kubernetes or your production platform; it describes the app so it can be deployed there.

### Templates and CLI

```bash
# Templates (install once; recent versions ship them as a NuGet template pack)
dotnet new install Aspire.ProjectTemplates

dotnet new aspire-starter -n ClaimsPlatform        # AppHost + ServiceDefaults + sample API + web
dotnet new aspire-apphost -n ClaimsPlatform.AppHost
dotnet new aspire-servicedefaults -n ClaimsPlatform.ServiceDefaults

# The Aspire CLI (recent versions)
aspire new          # interactive template picker
aspire run          # finds the AppHost, runs it, prints the dashboard URL
aspire add redis    # adds a hosting integration package to the AppHost
```

Typical solution:

```text
ClaimsPlatform.slnx
  ClaimsPlatform.AppHost/            -> orchestration (AppHost.cs)
  ClaimsPlatform.ServiceDefaults/    -> AddServiceDefaults(), MapDefaultEndpoints()
  Claims.Api/                        -> Claims service
  Policy.Api/                        -> Policy service
  Notification.Worker/               -> Notification service (dotnet new worker)
  ClaimsPlatform.Gateway/            -> YARP gateway
  ClaimsApi.Contracts/               -> ClaimApproved and other events
```

## 9. The AppHost

The AppHost is a small C# project (it uses the `Aspire.AppHost.Sdk`) that references every service project and declares resources. Hosting packages: `Aspire.Hosting.SqlServer`, `Aspire.Hosting.RabbitMQ`, `Aspire.Hosting.Redis`.

```csharp
// ClaimsPlatform.AppHost/AppHost.cs (Program.cs in older templates)
var builder = DistributedApplication.CreateBuilder(args);

// Infrastructure resources (run as containers locally)
var sql = builder.AddSqlServer("sql")
                 .WithDataVolume();                  // keep data between runs
var claimsDb       = sql.AddDatabase("ClaimsDb");
var policyDb       = sql.AddDatabase("PolicyDb");
var notificationDb = sql.AddDatabase("NotificationDb");

var messaging = builder.AddRabbitMQ("messaging")
                       .WithManagementPlugin();      // RabbitMQ UI, linked from the dashboard
var cache = builder.AddRedis("cache");

// Services
var policyService = builder.AddProject<Projects.Policy_Api>("policy-service")
    .WithReference(policyDb)
    .WaitFor(policyDb);

var claimsService = builder.AddProject<Projects.Claims_Api>("claims-service")
    .WithReference(claimsDb).WaitFor(claimsDb)
    .WithReference(messaging).WaitFor(messaging)
    .WithReference(cache)
    .WithReference(policyService);                   // enables https+http://policy-service

builder.AddProject<Projects.Notification_Worker>("notification-service")
    .WithReference(notificationDb).WaitFor(notificationDb)
    .WithReference(messaging).WaitFor(messaging);

builder.AddProject<Projects.ClaimsPlatform_Gateway>("gateway")
    .WithReference(claimsService)
    .WithReference(policyService)
    .WithExternalHttpEndpoints();                    // the only public entry point when deployed

builder.Build().Run();
```

| API | Meaning |
| --- | --- |
| `AddProject<Projects.X>("name")` | Run a .NET project; `Projects.X` is generated from the project reference (dots become underscores) |
| `AddSqlServer("sql").AddDatabase("ClaimsDb")` | SQL Server container + a logical database resource |
| `AddRabbitMQ("messaging")` / `AddRedis("cache")` | Broker and cache containers |
| `WithReference(resource)` | Inject its connection string (`ConnectionStrings__ClaimsDb`) or service endpoint (`services__policy-service__https__0`) as environment variables |
| `WaitFor(resource)` | Do not start until the resource is healthy (Aspire 9+) |
| `WithExternalHttpEndpoints()` | Expose publicly when deployed; other services stay internal |
| `WithReplicas(n)` | Run several instances locally |

Generated passwords (SQL `sa`, RabbitMQ) are stored as AppHost parameters/user secrets, so nothing is hard-coded.

## 10. ServiceDefaults

The `ServiceDefaults` project contains one extension class that every service calls. A trimmed version of what the template generates:

```csharp
public static class Extensions
{
    public static TBuilder AddServiceDefaults<TBuilder>(this TBuilder builder)
        where TBuilder : IHostApplicationBuilder
    {
        builder.ConfigureOpenTelemetry();          // logs, traces, metrics -> OTLP (the dashboard)
        builder.AddDefaultHealthChecks();          // "self" liveness check

        builder.Services.AddServiceDiscovery();
        builder.Services.ConfigureHttpClientDefaults(http =>
        {
            http.AddStandardResilienceHandler();   // retry, timeout, circuit breaker (Polly v8)
            http.AddServiceDiscovery();            // resolve https+http://name
        });
        return builder;
    }

    public static WebApplication MapDefaultEndpoints(this WebApplication app)
    {
        if (app.Environment.IsDevelopment())       // template maps them in Development only
        {
            app.MapHealthChecks("/health");        // all checks: readiness
            app.MapHealthChecks("/alive", new() { Predicate = r => r.Tags.Contains("live") });
        }
        return app;
    }
}
```

```csharp
// Claims.Api/Program.cs
var builder = WebApplication.CreateBuilder(args);
builder.AddServiceDefaults();
// ... integrations and services
var app = builder.Build();
app.MapDefaultEndpoints();
```

Review the generated health endpoint code before production: decide which endpoints are exposed and protect detailed output (see the Health Checks & Observability page).

## 11. Integrations (Client Packages)

Each hosting integration has a matching **client integration** used inside the service. It reads the connection string injected by `WithReference`, registers the client in DI, and adds health checks, logging, tracing and (where relevant) retries.

| Resource | AppHost (hosting) package | Service (client) package | Service registration |
| --- | --- | --- | --- |
| SQL Server + EF Core | `Aspire.Hosting.SqlServer` | `Aspire.Microsoft.EntityFrameworkCore.SqlServer` | `builder.AddSqlServerDbContext<ClaimsDbContext>("ClaimsDb")` |
| RabbitMQ | `Aspire.Hosting.RabbitMQ` | `Aspire.RabbitMQ.Client` | `builder.AddRabbitMQClient("messaging")` |
| Redis (`IConnectionMultiplexer`) | `Aspire.Hosting.Redis` | `Aspire.StackExchange.Redis` | `builder.AddRedisClient("cache")` |
| Redis as `IDistributedCache` | `Aspire.Hosting.Redis` | `Aspire.StackExchange.Redis.DistributedCaching` | `builder.AddRedisDistributedCache("cache")` |
| Azure Service Bus | `Aspire.Hosting.Azure.ServiceBus` | `Aspire.Azure.Messaging.ServiceBus` | `builder.AddAzureServiceBusClient("messaging")` |

```csharp
// Claims.Api/Program.cs
builder.AddServiceDefaults();
builder.AddSqlServerDbContext<ClaimsDbContext>("ClaimsDb");   // replaces AddDbContext + UseSqlServer
builder.AddRedisDistributedCache("cache");                    // L2 for HybridCache
builder.Services.AddHybridCache();
```

The name string (`"ClaimsDb"`, `"cache"`) must match the resource name in the AppHost. If you need `AddDbContextPool` options or migrations assembly settings, `AddSqlServerDbContext` accepts a configure callback, or you can keep your own `AddDbContext` and use `builder.EnrichSqlServerDbContext<ClaimsDbContext>()` to add the Aspire telemetry and health checks.

## 12. The Dashboard

Running the AppHost opens the dashboard (URL printed in the console, with a login token):

| Tab | Shows | Use it for |
| --- | --- | --- |
| **Resources** | Every project and container, state, endpoints, env vars | "Is RabbitMQ up? Which port did claims-service get?" |
| **Console logs** | Raw stdout per resource | Startup errors |
| **Structured logs** | `ILogger` output with properties, filterable | `ClaimId = 1002` across all services |
| **Traces** | Distributed traces as waterfalls | Gateway → Claims → Policy (gRPC) → SQL, and the RabbitMQ publish |
| **Metrics** | Request rates, durations, runtime, custom meters | `claims_created` counter, p95 latency |

The dashboard receives telemetry over OTLP, which ServiceDefaults configures through the `OTEL_EXPORTER_OTLP_ENDPOINT` variable that the AppHost injects. It can also run standalone as a container to view OTLP data from any app.

## 13. Service Discovery

`WithReference(policyService)` injects configuration like:

```text
services__policy-service__https__0 = https://localhost:7243
services__policy-service__http__0  = http://localhost:5243
```

Service discovery (`Microsoft.Extensions.ServiceDiscovery`) resolves logical URLs from that configuration:

| URL | Meaning |
| --- | --- |
| `https://policy-service` | Use the HTTPS endpoint only |
| `http://policy-service` | Use the HTTP endpoint only |
| `https+http://policy-service` | Prefer HTTPS, fall back to HTTP (common default; in containers internal traffic is often HTTP) |
| `https://_grpc.policy-service` | A named endpoint called `grpc` |

```csharp
builder.Services.AddHttpClient<PolicyClient>(c => c.BaseAddress = new("https+http://policy-service"));
```

In Azure Container Apps the same names resolve through the platform's internal DNS, so code does not change between local and cloud.

## 14. Deploying: `azd`, Azure Container Apps and Manifests

**Azure Developer CLI (`azd`)** understands the Aspire app model:

```bash
azd init          # detects the AppHost, creates azure.yaml
azd up            # provision (Container Apps environment, registry, Log Analytics, ...) + build + deploy
azd deploy        # redeploy code only
azd down          # tear everything down
```

What happens:

- Each project becomes a container image pushed to Azure Container Registry and runs as an Azure Container App.
- Container resources (SQL Server, RabbitMQ, Redis) are deployed as containers by default; for production you usually switch to managed services in the AppHost: `builder.AddAzureSqlServer(...)`, `builder.AddAzureServiceBus(...)`, `builder.AddAzureRedis(...)` (exact method names vary by Aspire version).
- Only resources with `WithExternalHttpEndpoints()` get public ingress.
- An Aspire dashboard is available in the Container Apps environment.

**Manifests and publishers:** older Aspire versions produce a JSON **manifest** of the app model that deployment tools consume:

```bash
dotnet run --project ClaimsPlatform.AppHost -- --publisher manifest --output-path aspire-manifest.json
```

Recent versions add `aspire publish` / `aspire deploy` with publishers for Docker Compose, Kubernetes and Azure (Bicep). Tools like Aspir8 also generate Kubernetes YAML. Check which approach your Aspire version supports.

## 15. Distributed Tracing Across Services

OpenTelemetry propagates the W3C `traceparent` header on every outgoing `HttpClient` and gRPC call, so one TraceId spans the gateway, Claims and Policy services. Messaging libraries propagate it in message headers (MassTransit and the Aspire RabbitMQ/Service Bus integrations emit spans), so the Notification service's consumer span links back to the original approve request.

```csharp
// A custom span inside the Claims service (register the source in AddServiceDefaults or ConfigureOpenTelemetry)
private static readonly ActivitySource Source = new("Claims.Api");

using var activity = Source.StartActivity("ApproveClaim");
activity?.SetTag("claim.id", id);
activity?.SetTag("claim.approved_amount", req.ApprovedAmount);
```

```csharp
// ServiceDefaults: add your own sources and meters
builder.Services.AddOpenTelemetry()
    .WithTracing(t => t.AddSource("Claims.Api").AddSource("MassTransit"))
    .WithMetrics(m => m.AddMeter("Claims.Api"));
```

In the dashboard, one trace for `POST /api/claims/1002/approve` shows: gateway proxy span → Claims HTTP span → gRPC `GetPolicy` → SQL `UPDATE` → `publish ClaimApproved` → (later) Notification `consume` span. In production the same data goes to Application Insights, Grafana/Tempo, Jaeger or similar.

## 16. Resilience and Failure Handling

In a distributed system something is always failing. Design for it:

| Technique | Where | How |
| --- | --- | --- |
| **Timeouts** | Every network call | `AddStandardResilienceHandler()` sets total and per-attempt timeouts; always pass `CancellationToken` |
| **Retries with backoff + jitter** | Idempotent calls (GET, gRPC queries) | Standard handler retries transient errors (5xx, 408, 429, network) |
| **Circuit breaker** | Calls to a failing dependency | Stop calling for a while; fail fast instead of piling up threads |
| **Fallbacks** | Non-critical data | Show cached policy data or omit an optional field |
| **Bulkhead / concurrency limit** | Expensive downstream calls | Rate limiter or `SemaphoreSlim` |
| **Messaging retries + dead-letter** | Consumers | Broker redelivery, retry policy, DLQ for poison messages |
| **Idempotency** | Consumers and retried POSTs | Processed-message table, idempotency keys |
| **Health checks + readiness** | Every service | Orchestrator stops routing to unhealthy instances |

```csharp
// Customising resilience for one client
builder.Services.AddHttpClient<PolicyClient>(c => c.BaseAddress = new("https+http://policy-service"))
    .AddStandardResilienceHandler(o =>
    {
        o.AttemptTimeout.Timeout = TimeSpan.FromSeconds(2);
        o.TotalRequestTimeout.Timeout = TimeSpan.FromSeconds(10);
        o.Retry.MaxRetryAttempts = 3;
        o.CircuitBreaker.FailureRatio = 0.5;
    });
```

Retries multiply load: three layers each retrying three times turn one failure into 27 calls. Retry at one layer (usually the outermost client call), and never retry non-idempotent operations without an idempotency key.

**Sagas** coordinate multi-step business processes across services with compensating actions instead of distributed transactions (e.g. "approve claim → reserve payout → if payout fails, mark claim PaymentFailed"). Use orchestration (a coordinator, e.g. a MassTransit state machine) or choreography (services react to each other's events).

## 17. Microservice Pitfalls Checklist

| Pitfall | Symptom | Fix |
| --- | --- | --- |
| **Distributed monolith** | Every feature needs coordinated deploys of several services | Re-draw boundaries around capabilities; merge services that always change together |
| **Shared database** | Services read each other's tables; one migration breaks three services | Database-per-service; integrate through APIs/events |
| **Chatty calls** | One request makes 20 HTTP calls; latency explodes | Coarser APIs, batch endpoints, local read models fed by events |
| **Long sync chains** | A → B → C → D; one slow service stalls all | Async messaging; cache; fewer hops |
| **No idempotency** | Duplicate emails, double payouts | Idempotent consumers, outbox, idempotency keys |
| **Dual writes** | DB and broker disagree | Transactional outbox |
| **Missing observability** | "It is slow somewhere" | OpenTelemetry tracing, correlation IDs, central logs |
| **Retry storms** | Outage gets worse under retries | Backoff + jitter, circuit breakers, retry at one layer |
| **Too many tiny services** | More services than developers | Merge; start with a modular monolith |
| **Shared "common" library with business logic** | Lock-step upgrades of every service | Share only contracts and technical plumbing |
| **Breaking contracts** | Consumers fail after a deploy | Version APIs and events; additive changes; consumer-driven contract tests |

## 18. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Microservices trade code simplicity for team independence and independent scaling; they add network failures, eventual consistency and heavy operational cost.
- Start with a modular monolith; extract a service only for a concrete reason.
- Boundaries follow business capabilities; each service owns its data (database-per-service).
- Query synchronously (HTTP/gRPC), react asynchronously (events); keep sync chains short.
- Use the transactional outbox to avoid dual writes; assume at-least-once delivery and make consumers idempotent.
- MassTransit simplifies messaging, but v9 is commercially licensed (v8 remains open source); check terms.
- YARP is a programmable reverse proxy for an API gateway; services still validate tokens.
- Aspire (formerly .NET Aspire): AppHost orchestrates, ServiceDefaults adds OTel/health/resilience/discovery, integrations configure clients, the dashboard shows logs/traces/metrics.
- `WithReference` injects connection strings and endpoints; `WaitFor` orders startup; `https+http://name` is resolved by service discovery.
- `azd up` deploys an Aspire app to Azure Container Apps; recent versions add `aspire publish`/`deploy`.

**Cheat sheet**

```csharp
// AppHost
var sql = builder.AddSqlServer("sql").WithDataVolume();
var claimsDb = sql.AddDatabase("ClaimsDb");
var mq = builder.AddRabbitMQ("messaging");
var cache = builder.AddRedis("cache");
var policy = builder.AddProject<Projects.Policy_Api>("policy-service");
builder.AddProject<Projects.Claims_Api>("claims-service")
       .WithReference(claimsDb).WaitFor(claimsDb)
       .WithReference(mq).WaitFor(mq)
       .WithReference(cache).WithReference(policy);

// Service
builder.AddServiceDefaults();
builder.AddSqlServerDbContext<ClaimsDbContext>("ClaimsDb");
builder.AddRedisDistributedCache("cache");
builder.Services.AddHttpClient<PolicyClient>(c => c.BaseAddress = new("https+http://policy-service"));
app.MapDefaultEndpoints();

// Messaging (MassTransit)
x.AddConsumer<ClaimApprovedConsumer>();
x.AddEntityFrameworkOutbox<ClaimsDbContext>(o => { o.UseSqlServer(); o.UseBusOutbox(); });
await publishEndpoint.Publish(new ClaimApproved(...), ct);

// Gateway (YARP)
builder.Services.AddReverseProxy().LoadFromConfig(cfg.GetSection("ReverseProxy"));
app.MapReverseProxy();

// CLI: aspire run (or dotnet run --project ClaimsPlatform.AppHost); azd init && azd up
```

**Checklist**

- [ ] Explain monolith vs modular monolith vs microservices and when not to split
- [ ] Draw the Claims / Policy / Notification split with data ownership
- [ ] Call another service with a typed `HttpClient` using `https+http://` service discovery
- [ ] Publish `ClaimApproved` and consume it in the Notification service
- [ ] Implement a transactional outbox and an idempotent consumer
- [ ] Put a YARP gateway in front of the services
- [ ] Create an AppHost with SQL Server, RabbitMQ, Redis, `WithReference` and `WaitFor`
- [ ] Add ServiceDefaults to every service and view a cross-service trace in the dashboard
- [ ] Deploy with `azd up` and identify which services are public

**Interview questions (short answers)**

1. **When would you not use microservices?** Small team, unclear domain boundaries, no CI/CD or observability maturity, or parts that need strong transactional consistency. A modular monolith is usually better there.
2. **What is a modular monolith?** One deployable with strictly separated modules that own their data and talk through interfaces; it keeps the option to extract services later.
3. **Why database-per-service?** Independent schema changes and deployments, clear ownership, no hidden coupling through shared tables.
4. **How do you get data owned by another service?** Call its API (HTTP/gRPC) or keep a local read model updated from its events; never read its tables.
5. **Sync vs async communication?** Sync for queries needed to answer now (temporal coupling); async messaging for side effects and decoupling, with eventual consistency.
6. **What is the dual-write problem and the outbox pattern?** Saving to the DB and publishing to a broker are not atomic; the outbox writes the event to a table in the same transaction and a relay publishes it later.
7. **Why must consumers be idempotent?** Delivery is at-least-once (retries, redelivery, relay crashes), so the same message can arrive more than once.
8. **What does an API gateway do?** Single entry point: routing, TLS, auth, rate limiting, aggregation; YARP, Azure API Management or Ocelot are options.
9. **What is .NET Aspire?** A code-first toolkit (now branded Aspire) for orchestrating distributed apps locally (AppHost), wiring telemetry/health/resilience (ServiceDefaults), configuring clients (integrations) and deploying.
10. **What do `WithReference` and `WaitFor` do?** `WithReference` injects connection strings or service endpoints as configuration; `WaitFor` delays startup until the dependency is healthy.
11. **What does `https+http://policy-service` mean?** A service-discovery URL: resolve the `policy-service` endpoint, preferring HTTPS and falling back to HTTP.
12. **How does a trace cross services?** OpenTelemetry propagates the W3C `traceparent` header in HTTP/gRPC calls and message headers, so all spans share one TraceId.
13. **What is a distributed monolith?** Services that must be changed and deployed together (shared DB, chatty sync calls); all the costs of microservices with none of the benefits.
14. **How do you handle a failing downstream service?** Timeouts, retries with backoff and jitter for idempotent calls, circuit breaker, fallback or cached data, and async messaging where possible.
15. **What is a saga?** A sequence of local transactions across services with compensating actions on failure, coordinated by an orchestrator or by events (choreography).
