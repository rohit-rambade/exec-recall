# Claims Processing Microservices

Take the insurance claims domain used throughout the Web API section and split it into four services (Claims, Policy, Payments, Notification) orchestrated with .NET Aspire. It is the natural next step after the "Capstone: Building the Complete Claims API" page, and it gives you a working example of gRPC, message-driven workflows, sagas and the outbox pattern that you can run with one command.

| | |
| --- | --- |
| **Level** | Advanced |
| **Time** | 4–6 weekends |
| **Stack** | C# 14, .NET 10, .NET Aspire (AppHost + ServiceDefaults), ASP.NET Core, gRPC, EF Core 10, SQL Server 2022, RabbitMQ, Redis, YARP, OpenTelemetry, Azure Developer CLI (azd), Azure Container Apps |
| **You'll practise** | Service boundaries, gRPC contracts, asynchronous messaging, sagas, outbox and idempotent consumers, API gateway, distributed tracing, resilience, cloud deployment |

## 1. What You'll Build

A claim goes through this flow:

1. A client calls the **gateway** (YARP) `POST /api/claims`.
2. **Claims service** validates the request and calls **Policy service** over **gRPC** to check the policy is active on the claim date and the amount is within cover.
3. Claims saves the claim as `Submitted` and, in the same transaction, writes `ClaimSubmitted` to its outbox. The outbox publisher sends it to **RabbitMQ**.
4. An assessor approves the claim (`POST /api/claims/{id}/approve`). Claims publishes `ClaimApproved`.
5. A **saga** (process manager) living in the Claims service reacts to `ClaimApproved`, sends a `RequestPayment` command, and waits for `PaymentCompleted` or `PaymentFailed`.
6. **Payments service** pays (mock bank), records the payment and publishes `PaymentCompleted`.
7. The saga marks the claim `Settled`. **Notification service** listens to all events and emails/SMSes the policyholder (fake sender).
8. The **Aspire dashboard** shows every service, its logs, and one distributed trace spanning gateway → Claims → Policy (gRPC) → RabbitMQ → Payments → Notification.

```mermaid
flowchart LR
    Client --> GW[YARP Gateway]
    GW --> Claims
    GW --> Policy
    Claims -- gRPC ValidatePolicy --> Policy
    Claims -- ClaimSubmitted / ClaimApproved --> MQ[(RabbitMQ)]
    MQ --> Payments
    Payments -- PaymentCompleted --> MQ
    MQ --> Claims
    MQ --> Notification
    Claims --- ClaimsDb[(SQL: claimsdb)]
    Policy --- PolicyDb[(SQL: policydb)]
    Payments --- PaymentsDb[(SQL: paymentsdb)]
    Policy --- Redis[(Redis cache)]
```

```text
ClaimsPlatform.sln
├─ ClaimsPlatform.AppHost/            Aspire orchestration (Program.cs / AppHost.cs)
├─ ClaimsPlatform.ServiceDefaults/    OpenTelemetry, health checks, service discovery, resilience
├─ ClaimsPlatform.Contracts/          message records (ClaimSubmitted, ...) and policy.proto
├─ Claims.Api/                        REST + saga + outbox + gRPC client
├─ Policy.Api/                        gRPC server + REST admin endpoints + Redis cache
├─ Payments.Api/                      consumer of RequestPayment, mock bank, outbox
├─ Notification.Worker/               consumer of events, fake email/SMS
└─ Gateway/                           YARP reverse proxy
```

## 2. Features

**Must have**

- Four services, each with its own database (database-per-service; no cross-service joins).
- Aspire AppHost wiring SQL Server, RabbitMQ and Redis resources, with service discovery by name.
- ServiceDefaults applied to every service: OpenTelemetry traces/metrics/logs, `/health` and `/alive`, HTTP resilience.
- gRPC `ValidatePolicy` call from Claims to Policy with a deadline.
- Events and commands over RabbitMQ: `ClaimSubmitted`, `ClaimApproved`, `RequestPayment`, `PaymentCompleted`, `PaymentFailed`, `ClaimSettled`.
- Approval → payment saga with persisted state and timeout handling.
- Transactional outbox in Claims and Payments; idempotent consumers everywhere (inbox table or natural keys).
- YARP gateway as the single public entry point, carrying JWT auth to the services.
- Distributed trace visible end to end in the Aspire dashboard.
- Deployment to Azure Container Apps with `azd`.

**Nice to have**

- Redis cache of policy lookups in Policy service.
- Dead-letter queue handling and a small admin endpoint to replay failed messages.
- Contract tests for messages and the `.proto`.
- Feature flag to switch the payment provider between "always succeeds" and "fails 30%".

## 3. Skills & Where to Learn Them

| Skill | Site topic to revise |
| --- | --- |
| AppHost, ServiceDefaults, resources, dashboard | Microservices with .NET Aspire |
| `.proto` design, client factory, deadlines, status codes | gRPC Services |
| The claims domain, rules and endpoints you are splitting | Capstone: Building the Complete Claims API, Sample Database |
| Per-service data access | Entity Framework Core with SQL Server, EF Core in Depth |
| Transactions behind the outbox | Transactions & ACID |
| Outbox publisher, consumers | Background Services |
| Resilience and timeouts | Calling Other APIs |
| JWT through a gateway | Authentication with JWT, Authorization |
| Tracing, metrics, health | Health Checks & Observability, Logging |
| Policy cache | Caching |
| Container Apps, azd | Deployment |
| Service internals | Clean Architecture & Project Design |

## 4. Data Model

Each service owns its tables. Ids cross service boundaries; foreign keys do not.

```mermaid
erDiagram
    CLAIM ||--o{ CLAIM_STATUS_HISTORY : records
    CLAIM ||--o| CLAIM_SAGA_STATE : "tracked by"
    POLICY ||--o{ POLICY_COVER : has
    PAYMENT ||--o{ PAYMENT_ATTEMPT : has
    CLAIM {
        guid ClaimId
        string PolicyNo
        decimal Amount
        string Status
    }
    POLICY {
        string PolicyNo
        date StartDate
        date EndDate
        decimal CoverLimit
    }
    PAYMENT {
        guid PaymentId
        guid ClaimId
        decimal Amount
        string Status
    }
```

Claims (`claimsdb`): `Claims`, `ClaimStatusHistory`, `ClaimSagaState`, `OutboxMessages`, `InboxMessages`. Policy (`policydb`): `Policies`, `PolicyCovers`. Payments (`paymentsdb`): `Payments`, `PaymentAttempts`, `OutboxMessages`, `InboxMessages`. Notification may be stateless or keep a `SentNotifications` table for idempotency.

Message contracts live in a shared project. Keep them small, versioned and free of entity types:

```csharp
namespace ClaimsPlatform.Contracts;

public interface IIntegrationMessage { Guid MessageId { get; } DateTimeOffset OccurredAt { get; } }

public sealed record ClaimSubmitted(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, string PolicyNo, decimal Amount) : IIntegrationMessage;
public sealed record ClaimApproved(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, decimal ApprovedAmount, string PayeeAccountRef) : IIntegrationMessage;
public sealed record RequestPayment(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, decimal Amount, string PayeeAccountRef) : IIntegrationMessage;
public sealed record PaymentCompleted(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, Guid PaymentId, decimal Amount) : IIntegrationMessage;
public sealed record PaymentFailed(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, string Reason) : IIntegrationMessage;
public sealed record ClaimSettled(Guid MessageId, DateTimeOffset OccurredAt, Guid ClaimId, Guid PaymentId) : IIntegrationMessage;
```

```csharp
namespace Claims.Api.Domain;

public enum ClaimStatus { Submitted, Approved, Rejected, PaymentPending, Settled, PaymentFailed }

public enum SagaStep { AwaitingPayment, Completed, Failed, TimedOut }

public sealed class ClaimSagaState
{
    public Guid ClaimId { get; init; }          // correlation id
    public SagaStep Step { get; set; }
    public int PaymentAttempts { get; set; }
    public DateTimeOffset StartedAt { get; init; }
    public DateTimeOffset DeadlineAt { get; set; }
    public byte[] RowVersion { get; set; } = [];
}
```

## 5. API Endpoints and Contracts

Public routes (through the gateway):

| Verb | Route | Service | Role |
| --- | --- | --- | --- |
| `POST` | `/api/claims` | Claims | Policyholder |
| `GET` | `/api/claims/{id}` | Claims | Policyholder (own), Assessor |
| `POST` | `/api/claims/{id}/approve` | Claims | Assessor |
| `POST` | `/api/claims/{id}/reject` | Claims | Assessor |
| `GET` | `/api/policies/{policyNo}` | Policy | Assessor |
| `GET` | `/api/payments?claimId=` | Payments | Assessor |

Internal gRPC contract (Claims → Policy):

```text
syntax = "proto3";
option csharp_namespace = "Policy.Grpc";
package policy.v1;

import "google/protobuf/timestamp.proto";

service PolicyValidation {
  rpc ValidatePolicy (ValidatePolicyRequest) returns (ValidatePolicyReply);
}

message ValidatePolicyRequest {
  string policy_no = 1;
  google.protobuf.Timestamp claim_date = 2;
  string amount = 3;            // decimal as string to avoid double rounding
}

message ValidatePolicyReply {
  bool is_valid = 1;
  string reason = 2;            // "Expired", "OverLimit", ...
  string remaining_cover = 3;
}
```

Messaging topology (exchange/queue names if using the raw client; MassTransit names them for you):

| Message | Kind | Published by | Consumed by |
| --- | --- | --- | --- |
| `ClaimSubmitted` | Event | Claims | Notification |
| `ClaimApproved` | Event | Claims | Claims saga, Notification |
| `RequestPayment` | Command | Claims saga | Payments |
| `PaymentCompleted` / `PaymentFailed` | Event | Payments | Claims saga, Notification |
| `ClaimSettled` | Event | Claims | Notification |

## 6. Step-by-Step Build Plan

### Milestone 1: Aspire skeleton

Create the solution from the Aspire templates (`dotnet new aspire-apphost`, `aspire-servicedefaults`, or the starter template; template names have changed between Aspire releases, so check `dotnet new list aspire`). Add each service and call `builder.AddServiceDefaults()` and `app.MapDefaultEndpoints()` in it.

```csharp
// ClaimsPlatform.AppHost
var builder = DistributedApplication.CreateBuilder(args);

var sql = builder.AddSqlServer("sql").WithDataVolume();
var claimsDb   = sql.AddDatabase("claimsdb");
var policyDb   = sql.AddDatabase("policydb");
var paymentsDb = sql.AddDatabase("paymentsdb");

var rabbit = builder.AddRabbitMQ("messaging").WithManagementPlugin();
var redis  = builder.AddRedis("cache");

var policy = builder.AddProject<Projects.Policy_Api>("policy")
    .WithReference(policyDb).WithReference(redis).WaitFor(policyDb);

var claims = builder.AddProject<Projects.Claims_Api>("claims")
    .WithReference(claimsDb).WithReference(rabbit).WithReference(policy)
    .WaitFor(claimsDb).WaitFor(rabbit);

var payments = builder.AddProject<Projects.Payments_Api>("payments")
    .WithReference(paymentsDb).WithReference(rabbit).WaitFor(paymentsDb).WaitFor(rabbit);

builder.AddProject<Projects.Notification_Worker>("notification").WithReference(rabbit).WaitFor(rabbit);

builder.AddProject<Projects.Gateway>("gateway")
    .WithReference(claims).WithReference(policy).WithReference(payments)
    .WithExternalHttpEndpoints();

builder.Build().Run();
```

Hosting packages: `Aspire.Hosting.SqlServer`, `Aspire.Hosting.RabbitMQ`, `Aspire.Hosting.Redis`. In services use the client integrations (`builder.AddSqlServerDbContext<ClaimsDbContext>("claimsdb")`, `builder.AddRabbitMQClient("messaging")`, `builder.AddRedisDistributedCache("cache")`) so connection strings, health checks and tracing are wired automatically. Method names have shifted slightly between Aspire versions; follow the "Microservices with .NET Aspire" page and the current docs.

**Done when** `dotnet run --project ClaimsPlatform.AppHost` starts everything and the dashboard shows all resources healthy.

### Milestone 2: Policy service and the gRPC call

Port policies from the Sample Database into `policydb`. Implement `PolicyValidation` and register the client in Claims with service discovery (`https+http://policy` resolves through Aspire).

```csharp
builder.Services.AddGrpcClient<PolicyValidation.PolicyValidationClient>(o => o.Address = new Uri("https+http://policy"))
    .AddStandardResilienceHandler();   // consider tuning: retries on non-idempotent calls need care

// in the submit handler
var reply = await policyClient.ValidatePolicyAsync(
    new ValidatePolicyRequest { PolicyNo = req.PolicyNo, ClaimDate = Timestamp.FromDateTimeOffset(req.ClaimDate), Amount = req.Amount.ToString(CultureInfo.InvariantCulture) },
    deadline: DateTime.UtcNow.AddSeconds(2), cancellationToken: ct);

if (!reply.IsValid) return Results.Problem(title: "Policy not valid", detail: reply.Reason, statusCode: 422);
```

Map `RpcException` with `StatusCode.DeadlineExceeded` or `Unavailable` to `503` from Claims, so a Policy outage is reported honestly. gRPC needs HTTP/2; in development Aspire handles the endpoints, but check Kestrel protocol settings if calls fail.

**Done when** submitting a claim on an expired policy returns `422` and the trace shows the gRPC span.

### Milestone 3: Messaging and the outbox

Choose a messaging library:

- **MassTransit** gives you consumers, retries, outbox, sagas and RabbitMQ topology out of the box. Note that MassTransit announced a move to a commercial licence from v9; v8 remains open source. Check the current licence terms before you choose it.
- **Raw RabbitMQ.Client** (v7 is fully async) teaches you exchanges, queues, acks and dead-lettering, but you write the outbox, retries and saga yourself. Wolverine and Rebus are other options.

Either way, the outbox rule is the same: the business change and the outgoing message are saved in one database transaction, and a background publisher sends them afterwards.

```csharp
// Raw-client version: approve handler in Claims
await using var tx = await db.Database.BeginTransactionAsync(ct);
claim.Approve(req.ApprovedAmount, clock.GetUtcNow());
db.Outbox.Add(OutboxMessage.From(new ClaimApproved(Guid.CreateVersion7(), clock.GetUtcNow(), claim.Id, req.ApprovedAmount, claim.PayeeAccountRef)));
await db.SaveChangesAsync(ct);
await tx.CommitAsync(ct);
```

The publisher (`BackgroundService`) reads unsent rows, publishes with **publisher confirms** enabled, and marks rows sent only after the broker confirms. Propagate the trace context in message headers (`traceparent`) so the trace continues in the consumer; MassTransit and the Aspire RabbitMQ client integration do much of this for you.

**Done when** stopping RabbitMQ, approving a claim, then restarting RabbitMQ still delivers `ClaimApproved`.

### Milestone 4: Idempotent consumers

Delivery is at least once. Every consumer records the `MessageId` it handled in an `InboxMessages` table (primary key on `MessageId, Consumer`) inside the same transaction as its own changes.

```csharp
public async Task HandleAsync(RequestPayment cmd, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);

    db.Inbox.Add(new InboxMessage(cmd.MessageId, nameof(RequestPaymentHandler), clock.GetUtcNow()));
    try { await db.SaveChangesAsync(ct); }
    catch (DbUpdateException ex) when (ex.IsUniqueViolation()) { return; }   // already processed: ack and exit

    var result = await bank.PayAsync(cmd.ClaimId, cmd.Amount, idempotencyKey: cmd.ClaimId.ToString(), ct);
    db.Payments.Add(Payment.From(cmd, result));
    db.Outbox.Add(OutboxMessage.From(result.Succeeded
        ? new PaymentCompleted(Guid.CreateVersion7(), clock.GetUtcNow(), cmd.ClaimId, result.PaymentId, cmd.Amount)
        : new PaymentFailed(Guid.CreateVersion7(), clock.GetUtcNow(), cmd.ClaimId, result.Error!)));

    await db.SaveChangesAsync(ct);
    await tx.CommitAsync(ct);
}
```

The call to the bank is outside the database's control, so it must be idempotent too (the claim id as the idempotency key). Also add a unique index on `Payments.ClaimId` as a last line of defence against paying a claim twice.

**Done when** publishing the same `RequestPayment` twice results in one payment.

### Milestone 5: The approval → payment saga

The saga is a small state machine keyed by `ClaimId`, persisted in `ClaimSagaState`:

| Current step | Message | Action | Next step |
| --- | --- | --- | --- |
| (none) | `ClaimApproved` | Create state, send `RequestPayment`, set deadline +10 min | `AwaitingPayment` |
| `AwaitingPayment` | `PaymentCompleted` | Mark claim `Settled`, publish `ClaimSettled` | `Completed` |
| `AwaitingPayment` | `PaymentFailed` | Retry up to 3 times with backoff, else mark claim `PaymentFailed` | `AwaitingPayment` / `Failed` |
| `AwaitingPayment` | deadline passed | Alert, mark `TimedOut` | `TimedOut` |
| `Completed` | any | Ignore (duplicate) | `Completed` |

With MassTransit, this is a `MassTransitStateMachine<ClaimSagaState>` with an EF Core saga repository. With the raw client, it is a handler that loads state, switches on `(Step, message)`, and saves state plus outbox messages in one transaction, with `RowVersion` protecting against two messages for the same claim being processed in parallel. A `BackgroundService` checks `DeadlineAt` for timeouts.

**Done when** forcing the mock bank to fail twice then succeed ends with the claim `Settled` after three attempts, all visible as one trace.

### Milestone 6: Notification and gateway

Notification consumes every event and sends a fake email (log line). Make it idempotent with a `SentNotifications` table or by tolerating duplicates.

YARP routes public paths to services by Aspire service name:

```json
{
  "ReverseProxy": {
    "Routes": {
      "claims":   { "ClusterId": "claims",   "Match": { "Path": "/api/claims/{**rest}" } },
      "policies": { "ClusterId": "policy",   "Match": { "Path": "/api/policies/{**rest}" } },
      "payments": { "ClusterId": "payments", "Match": { "Path": "/api/payments/{**rest}" } }
    },
    "Clusters": {
      "claims":   { "Destinations": { "d1": { "Address": "https+http://claims" } } },
      "policy":   { "Destinations": { "d1": { "Address": "https+http://policy" } } },
      "payments": { "Destinations": { "d1": { "Address": "https+http://payments" } } }
    }
  }
}
```

Add `.AddServiceDiscoveryDestinationResolver()` (from `Microsoft.Extensions.ServiceDiscovery.Yarp`) so those addresses resolve. Validate JWTs at the gateway for early rejection, and again in each service (defence in depth), or forward and validate only in services; document your choice. Apply rate limiting at the gateway.

**Done when** all client traffic goes through the gateway and services are not exposed externally.

### Milestone 7: Observability and resilience

ServiceDefaults already adds OpenTelemetry. Add custom spans and metrics where they explain business flow:

```csharp
public static class ClaimsTelemetry
{
    public static readonly ActivitySource Source = new("Claims.Api");
    public static readonly Meter Meter = new("Claims.Api");
    public static readonly Counter<long> ClaimsSettled = Meter.CreateCounter<long>("claims.settled");
}
// register: builder.Services.AddOpenTelemetry().WithTracing(t => t.AddSource("Claims.Api")).WithMetrics(m => m.AddMeter("Claims.Api"));
```

Test failure modes deliberately: stop Policy (Claims returns `503` quickly thanks to the deadline and circuit breaker), stop Payments (messages queue up and are processed on restart), poison message (ends up in the dead-letter queue after retries).

**Done when** you can show one trace that crosses all five processes and a dashboard metric for settled claims.

### Milestone 8: Deploy with azd

From the solution folder:

```bash
azd init        # detects the Aspire AppHost
azd auth login
azd up          # provisions Azure resources and deploys to Azure Container Apps
```

By default Aspire maps containers such as SQL Server and RabbitMQ to containers in Container Apps, which is fine for a demo but not for production. For a sturdier setup, switch SQL Server to Azure SQL (`AddAzureSqlServer`) and Redis to Azure Cache for Redis, and consider Azure Service Bus instead of RabbitMQ. Exact `azd` behaviour and the AppHost publishing model change between Aspire releases (newer versions also offer the `aspire deploy` / `aspire publish` CLI commands), so follow the current docs. Run `azd down` when finished to avoid charges.

**Done when** the public gateway URL accepts a claim and the trace appears in Application Insights or the Aspire dashboard for Container Apps.

## 7. Stretch Goals

- Replace the saga's orchestration with choreography (each service reacts to events with no coordinator) and write up the trade-offs.
- Add a Fraud service in the middle of the flow and see how the saga changes.
- Message versioning: add a field to `ClaimApproved` without breaking old consumers.
- Kubernetes deployment (Aspire can generate manifests through community or newer publisher tooling) instead of Container Apps.
- Chaos testing: random latency and failures injected with a resilience pipeline.
- Read model (CQRS): a reporting service that builds a denormalised claims view from events.

## 8. Testing & Deployment

- **Unit tests:** claim domain rules, saga transition table (pure function `(state, message) → (newState, commands)` is easy to test).
- **Service integration tests:** `WebApplicationFactory` with Testcontainers for SQL Server and RabbitMQ, or MassTransit's test harness if you use MassTransit.
- **Aspire integration tests:** `Aspire.Hosting.Testing` (`DistributedApplicationTestingBuilder.CreateAsync<Projects.ClaimsPlatform_AppHost>()`) starts the whole app model in a test so you can submit a claim and poll until it is `Settled`.
- **Contract tests:** a test that fails if a message record or the `.proto` changes in a breaking way (field removed, number reused).
- **Deployment:** `azd up` to Container Apps as above; include a GitHub Actions workflow generated by `azd pipeline config`.

## 9. Show It Off

- README with the flow diagram, the saga state table and a screenshot of the end-to-end trace in the Aspire dashboard.
- A short video: submit, approve, watch messages in the RabbitMQ management UI and the trace fill in.
- A "Failure scenarios" section listing what you broke and how the system behaved.

Interview talking points:

1. Why Claims → Policy is synchronous gRPC (the user needs an immediate answer) while approval → payment is asynchronous (long-running, must survive outages).
2. Outbox plus idempotent consumers: why "exactly once" is achieved as "at least once plus de-duplication".
3. Orchestration (saga) versus choreography, and why you chose orchestration for money movement.
4. How Aspire helped locally (service discovery, resources, dashboard) and what it does not solve (it is not a production orchestrator by itself).
5. Database-per-service: how you handled data that used to be a join (policy number copied into the claim, validated over gRPC).

## 10. Checklist

- [ ] Aspire AppHost with SQL Server, RabbitMQ and Redis resources
- [ ] ServiceDefaults wired into all services; dashboard shows all healthy
- [ ] Policy service with gRPC `ValidatePolicy` and deadline handling in Claims
- [ ] Database per service with migrations
- [ ] Messaging library chosen (licence checked) and contracts project created
- [ ] Transactional outbox in Claims and Payments
- [ ] Idempotent consumers with inbox table
- [ ] Approval → payment saga with retries and timeout
- [ ] Notification worker consuming all events
- [ ] YARP gateway with service discovery and JWT
- [ ] Custom tracing and metrics; one end-to-end trace captured
- [ ] Failure scenarios tested (Policy down, Payments down, poison message)
- [ ] Aspire integration test for the full happy path
- [ ] Deployed with azd to Azure Container Apps and torn down
