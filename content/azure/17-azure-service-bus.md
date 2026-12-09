# Azure Service Bus

Azure Service Bus is Azure's fully managed enterprise message broker for reliable, asynchronous communication between services. This page covers queues vs topics, tiers, creating `sb-claims-dev`, sending `ClaimApproved` from the Claims API, receiving with `ServiceBusProcessor` and Azure Functions, settlement and dead-lettering, sessions, duplicate detection, scheduling, filters, managed identity, the outbox pattern and monitoring.

## 1. What It Is and When to Use It

Service Bus decouples a **sender** from one or more **receivers**. The sender hands a message to the broker and moves on; receivers process it when they can, even if they were down when it was sent.

Use it for **business commands and events that must not be lost**: "claim 1002 approved, notify the patient", "generate the settlement letter", "update the audit store". For the Claims platform, the API publishes `ClaimApproved`; `func-claims-dev` sends notifications and an audit worker records it.

```mermaid
graph LR
  API["app-claims-api-dev"] -->|"ClaimApproved"| T["topic: claims"]
  T --> S1["subscription: notifications"]
  T --> S2["subscription: audit"]
  S1 --> F["func-claims-dev"]
  S2 --> W["audit worker"]
  API -->|"command"| Q["queue: claim-approved"]
  Q --> F
```

**Which Azure messaging service?** (details in "Event Grid & Event Hubs")

| Service | Model | Use for |
| --- | --- | --- |
| **Service Bus** | Broker: queues, topics, transactions, sessions, DLQ | High-value business messages, commands, workflows |
| Storage Queues | Simple queue | Cheap, simple background jobs |
| Event Grid | Push-based event routing | Reacting to state changes ("blob created", custom events) |
| Event Hubs | Partitioned log, high throughput | Telemetry, streaming, millions of events/sec |

## 2. Messaging Concepts

| Concept | Meaning |
| --- | --- |
| **Queue** | Point-to-point: each message is processed by **one** competing consumer |
| **Topic** | Publish/subscribe: each **subscription** gets its own copy of every matching message |
| **Subscription** | A virtual queue under a topic, with optional filter rules |
| **Namespace** | The container and endpoint: `sb-claims-dev.servicebus.windows.net` |
| **Message** | Body (bytes) + system properties (`MessageId`, `CorrelationId`, `SessionId`, `ContentType`, `Subject`, TTL) + application properties |
| **Lock** | In peek-lock mode, a received message is hidden from others until settled or the lock expires |
| **Dead-letter queue (DLQ)** | Sub-queue for messages that cannot be processed |

**Commands vs events**: a command ("SendApprovalEmail") has one intended handler, so use a queue. An event ("ClaimApproved") may interest many handlers, so use a topic. Name messages accordingly.

## 3. Namespaces and Tiers

Features and limits differ by tier and change; check current Microsoft Learn docs.

| Tier | Highlights | Use for |
| --- | --- | --- |
| **Basic** | Queues only; no topics, sessions, transactions or duplicate detection | Very simple, low-cost queueing |
| **Standard** | Queues + topics, sessions, transactions, duplicate detection; shared capacity, pay per operation; max message 256 KB | Dev/test and most moderate workloads |
| **Premium** | Dedicated **messaging units**, predictable latency, large messages (up to 100 MB), private endpoints, availability zones, geo-disaster recovery / geo-replication | Production with isolation, networking or scale needs |

Private endpoints and VNet integration require Premium. Many teams use Standard in dev and Premium in production; test with the same tier before go-live if you rely on Premium-only features.

## 4. Create `sb-claims-dev`, Queue and Topic

```bash
RG=rg-claims-dev
NS=sb-claims-dev

az servicebus namespace create -n $NS -g $RG -l centralindia --sku Standard \
  --disable-local-auth true             # Entra ID only, no SAS keys

# Queue for the approval command, with DLQ on expiry and 10 delivery attempts
az servicebus queue create -g $RG --namespace-name $NS -n claim-approved \
  --max-delivery-count 10 \
  --lock-duration PT1M \
  --default-message-time-to-live P14D \
  --enable-dead-lettering-on-message-expiration true \
  --enable-duplicate-detection true \
  --duplicate-detection-history-time-window PT10M

# Topic for events and two subscriptions
az servicebus topic create -g $RG --namespace-name $NS -n claims --enable-duplicate-detection true
az servicebus topic subscription create -g $RG --namespace-name $NS --topic-name claims -n notifications \
  --max-delivery-count 10 --lock-duration PT1M
az servicebus topic subscription create -g $RG --namespace-name $NS --topic-name claims -n audit \
  --max-delivery-count 10 --enable-session false
```

```bicep
resource ns 'Microsoft.ServiceBus/namespaces@2022-10-01-preview' = {
  name: 'sb-claims-dev'
  location: resourceGroup().location
  sku: { name: 'Standard', tier: 'Standard' }
  properties: {
    disableLocalAuth: true
    minimumTlsVersion: '1.2'
  }
}

resource queue 'Microsoft.ServiceBus/namespaces/queues@2022-10-01-preview' = {
  parent: ns
  name: 'claim-approved'
  properties: {
    maxDeliveryCount: 10
    lockDuration: 'PT1M'
    defaultMessageTimeToLive: 'P14D'
    deadLetteringOnMessageExpiration: true
    requiresDuplicateDetection: true
    duplicateDetectionHistoryTimeWindow: 'PT10M'
  }
}

resource topic 'Microsoft.ServiceBus/namespaces/topics@2022-10-01-preview' = {
  parent: ns
  name: 'claims'
  properties: { requiresDuplicateDetection: true }
}

resource notifications 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: topic
  name: 'notifications'
  properties: { maxDeliveryCount: 10, lockDuration: 'PT1M' }
}

resource audit 'Microsoft.ServiceBus/namespaces/topics/subscriptions@2022-10-01-preview' = {
  parent: topic
  name: 'audit'
  properties: { maxDeliveryCount: 10 }
}
```

Some properties (duplicate detection, sessions, partitioning) can only be set at creation. Decide before you go live.

## 5. Managed Identity Roles

| Role | Allows |
| --- | --- |
| Azure Service Bus Data Sender | Send to queues/topics |
| Azure Service Bus Data Receiver | Receive from queues/subscriptions |
| Azure Service Bus Data Owner | Full data access (send, receive, manage entities via data plane) |

```bash
NS_ID=$(az servicebus namespace show -n sb-claims-dev -g rg-claims-dev --query id -o tsv)
API_ID=$(az webapp identity show -n app-claims-api-dev -g rg-claims-dev --query principalId -o tsv)
FUNC_ID=$(az functionapp identity show -n func-claims-dev -g rg-claims-dev --query principalId -o tsv)

# API can only send, and only to the claims topic
az role assignment create --assignee-object-id $API_ID --assignee-principal-type ServicePrincipal \
  --role "Azure Service Bus Data Sender" --scope "$NS_ID/topics/claims"

# Function can only receive from the namespace (or scope to a subscription)
az role assignment create --assignee-object-id $FUNC_ID --assignee-principal-type ServicePrincipal \
  --role "Azure Service Bus Data Receiver" --scope $NS_ID
```

Avoid SAS connection strings with `RootManageSharedAccessKey`; it grants full control over the namespace.

## 6. Sending `ClaimApproved` from the API

### Register clients

```csharp
// dotnet add package Azure.Messaging.ServiceBus
// dotnet add package Microsoft.Extensions.Azure
// dotnet add package Azure.Identity
builder.Services.AddAzureClients(clients =>
{
    clients.AddServiceBusClientWithNamespace(builder.Configuration["ServiceBus:Namespace"]!);
    // "sb-claims-dev.servicebus.windows.net"
    clients.UseCredential(new DefaultAzureCredential());
});

// Senders are cheap to keep and thread-safe; one per entity
builder.Services.AddSingleton(sp => sp.GetRequiredService<ServiceBusClient>().CreateSender("claims"));
```

`ServiceBusClient` owns the AMQP connection: **one per application**, disposed at shutdown (the DI container does this). Creating clients per request is slow and leaks connections.

### The message contract

```csharp
public record ClaimApproved(
    int ClaimId, int PolicyId, string PatientName, string HospitalName,
    decimal Amount, decimal ApprovedAmount, DateTimeOffset ApprovedAt, string ApprovedBy);
```

### Publishing

```csharp
public class ClaimEventsPublisher(ServiceBusSender sender, ILogger<ClaimEventsPublisher> log)
{
    public async Task PublishApprovedAsync(ClaimApproved evt, string correlationId, CancellationToken ct)
    {
        var message = new ServiceBusMessage(BinaryData.FromObjectAsJson(evt))
        {
            MessageId     = $"claim-approved-{evt.ClaimId}",   // stable id -> duplicate detection works
            CorrelationId = correlationId,                      // ties logs together across services
            Subject       = nameof(ClaimApproved),              // used by subscription filters
            ContentType   = "application/json"
            // SessionId  = evt.PolicyId.ToString()             // only if the entity requires sessions
        };
        message.ApplicationProperties["eventType"] = nameof(ClaimApproved);
        message.ApplicationProperties["schemaVersion"] = 1;
        message.ApplicationProperties["amount"] = (double)evt.ApprovedAmount;   // filterable

        await sender.SendMessageAsync(message, ct);
        log.LogInformation("Published ClaimApproved for {ClaimId}", evt.ClaimId);
    }
}

// In the approval endpoint
app.MapPost("/api/claims/{id:int}/approve", async (int id, ApproveRequest req, ClaimsService svc,
        ClaimEventsPublisher publisher, HttpContext http, CancellationToken ct) =>
{
    var evt = await svc.ApproveAsync(id, req.ApprovedAmount, http.User.Identity!.Name!, ct);
    await publisher.PublishApprovedAsync(evt, http.TraceIdentifier, ct);   // see outbox, section 14
    return Results.NoContent();
}).RequireAuthorization("ClaimsApprover");
```

Leave out `SessionId` unless the queue or subscription has sessions enabled (sending to a session-enabled entity without one fails). Batch many messages with `CreateMessageBatchAsync` + `TryAddMessage` for throughput. The SDK propagates the W3C trace context in `Diagnostic-Id`, so Application Insights links sender and receiver spans.

## 7. Peek-Lock vs Receive-and-Delete, and Settlement

| Mode | Behaviour | Risk |
| --- | --- | --- |
| **Peek-lock** (default) | Message is locked for `LockDuration`; you must settle it | Processed at least once; handlers must be idempotent |
| **Receive-and-delete** | Removed as soon as it is delivered | Lost if your process crashes mid-work (at most once) |

**Settlement actions (peek-lock)**

| Action | Effect |
| --- | --- |
| `CompleteMessageAsync` | Done; removed from the queue |
| `AbandonMessageAsync` | Release the lock; redelivered, `DeliveryCount` increases |
| `DeadLetterMessageAsync(reason, description)` | Move to the DLQ immediately (poison message, invalid data) |
| `DeferMessageAsync` | Set aside; retrieve later by sequence number |
| `RenewMessageLockAsync` | Extend the lock for long work (the processor can auto-renew) |

If the lock expires before you complete, another receiver gets the message. Your handler then runs twice, which is why **idempotency** matters: for example, record processed `MessageId`s, or make the operation naturally idempotent ("set status to NotificationSent" rather than "increment count").

## 8. Receiving with `ServiceBusProcessor` in a BackgroundService

```csharp
public class AuditWorker(ServiceBusClient client, IServiceScopeFactory scopes, ILogger<AuditWorker> log)
    : BackgroundService
{
    private ServiceBusProcessor? _processor;

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        _processor = client.CreateProcessor("claims", "audit", new ServiceBusProcessorOptions
        {
            AutoCompleteMessages = false,            // settle explicitly
            MaxConcurrentCalls = 8,
            PrefetchCount = 16,
            MaxAutoLockRenewalDuration = TimeSpan.FromMinutes(5)
        });

        _processor.ProcessMessageAsync += HandleAsync;
        _processor.ProcessErrorAsync += args =>
        {
            log.LogError(args.Exception, "Service Bus error on {Entity} ({Source})",
                args.EntityPath, args.ErrorSource);
            return Task.CompletedTask;
        };

        await _processor.StartProcessingAsync(stoppingToken);
        try { await Task.Delay(Timeout.Infinite, stoppingToken); }
        catch (OperationCanceledException) { }
    }

    private async Task HandleAsync(ProcessMessageEventArgs args)
    {
        ClaimApproved? evt;
        try
        {
            evt = args.Message.Body.ToObjectFromJson<ClaimApproved>();
        }
        catch (JsonException ex)
        {
            await args.DeadLetterMessageAsync(args.Message, "InvalidJson", ex.Message);   // will never succeed
            return;
        }

        try
        {
            using var scope = scopes.CreateScope();                  // DbContext is scoped
            var audit = scope.ServiceProvider.GetRequiredService<IAuditStore>();
            await audit.RecordOnceAsync(args.Message.MessageId, evt!, args.CancellationToken);  // idempotent
            await args.CompleteMessageAsync(args.Message);
        }
        catch (TransientException)
        {
            await args.AbandonMessageAsync(args.Message);            // retry; DeliveryCount++
        }
        // Unhandled exceptions: the processor abandons the message and calls ProcessErrorAsync
    }

    public override async Task StopAsync(CancellationToken ct)
    {
        if (_processor is not null) { await _processor.StopProcessingAsync(ct); await _processor.DisposeAsync(); }
        await base.StopAsync(ct);
    }
}

builder.Services.AddHostedService<AuditWorker>();
```

See "Background Services" in Web API for hosting patterns. In Container Apps, scale workers on queue length with a KEDA Service Bus scale rule (see "Azure Container Apps").

## 9. Receiving with Azure Functions

The isolated worker model with an identity-based connection:

```csharp
public class NotifyOnClaimApproved(INotificationSender notifier, ILogger<NotifyOnClaimApproved> log)
{
    [Function(nameof(NotifyOnClaimApproved))]
    public async Task Run(
        [ServiceBusTrigger("claims", "notifications", Connection = "ServiceBus", AutoCompleteMessages = false)]
        ServiceBusReceivedMessage message,
        ServiceBusMessageActions actions,
        CancellationToken ct)
    {
        var evt = message.Body.ToObjectFromJson<ClaimApproved>()!;
        log.LogInformation("Notify patient {Patient} for claim {ClaimId}", evt.PatientName, evt.ClaimId);

        await notifier.SendApprovalAsync(evt, ct);      // idempotent on message.MessageId
        await actions.CompleteMessageAsync(message, ct);
    }
}
```

```json
{
  "IsEncrypted": false,
  "Values": {
    "AzureWebJobsStorage": "UseDevelopmentStorage=true",
    "FUNCTIONS_WORKER_RUNTIME": "dotnet-isolated",
    "ServiceBus__fullyQualifiedNamespace": "sb-claims-dev.servicebus.windows.net"
  }
}
```

The `ServiceBus__fullyQualifiedNamespace` setting makes the trigger use `DefaultAzureCredential` (your login locally, managed identity in Azure). With auto-complete (the default), the host completes on success and abandons on exception. See "Azure Functions".

## 10. Retries, Max Delivery Count and DLQ Handling

- Each abandon or lock expiry increments `DeliveryCount`. When it exceeds `MaxDeliveryCount` (default 10), the broker moves the message to the **DLQ** with reason `MaxDeliveryCountExceeded`.
- Messages also dead-letter on TTL expiry (if enabled) and on filter evaluation errors.
- Redelivery is immediate after abandon. For backoff, either schedule a copy for later (`ScheduleMessageAsync` with a retry counter property, then complete the original) or rely on the SDK/Functions retry policies for transient client errors.
- The SDK's `ServiceBusClientOptions.RetryOptions` handles **connection/transport** retries, not your handler logic.

**Reading and resubmitting the DLQ**

```csharp
await using var dlq = client.CreateReceiver("claims", "notifications",
    new ServiceBusReceiverOptions { SubQueue = SubQueue.DeadLetter });

foreach (var msg in await dlq.ReceiveMessagesAsync(maxMessages: 20, maxWaitTime: TimeSpan.FromSeconds(5)))
{
    log.LogWarning("DLQ {Id}: {Reason} {Description}", msg.MessageId, msg.DeadLetterReason, msg.DeadLetterErrorDescription);

    // After fixing the bug: resend a copy to the topic, then remove from DLQ
    var copy = new ServiceBusMessage(msg);                 // copies body and properties
    await claimsSender.SendMessageAsync(copy);
    await dlq.CompleteMessageAsync(msg);
}
```

Alert on DLQ message count (`DeadletteredMessages` metric) and own a runbook: inspect, fix, resubmit or discard. Service Bus Explorer in the portal can peek, purge and resubmit.

## 11. Sessions: Ordered Processing per Policy

Service Bus does not guarantee order across competing consumers. **Sessions** give FIFO per `SessionId`: one receiver locks a session and gets its messages in order, while other sessions are processed in parallel.

```bash
az servicebus queue create -g rg-claims-dev --namespace-name sb-claims-dev -n policy-events \
  --enable-session true
```

```csharp
var processor = client.CreateSessionProcessor("policy-events", new ServiceBusSessionProcessorOptions
{
    MaxConcurrentSessions = 8,
    MaxConcurrentCallsPerSession = 1,      // strict order within a policy
    AutoCompleteMessages = false
});
processor.ProcessMessageAsync += async args =>
{
    // args.SessionId == policyId; messages for this policy arrive in order
    var state = await args.GetSessionStateAsync();        // optional per-session state
    await HandleAsync(args.Message);
    await args.CompleteMessageAsync(args.Message);
};
processor.ProcessErrorAsync += _ => Task.CompletedTask;
await processor.StartProcessingAsync();
```

Use `SessionId = policyId` so "ClaimSubmitted → ClaimApproved → ClaimSettled" for one policy are handled in order. Avoid one giant session (it serialises everything).

## 12. Duplicate Detection, Scheduled Messages, Subscription Filters

**Duplicate detection**: with it enabled, the broker drops messages whose `MessageId` was already seen within the history window. It protects against sender retries; it does **not** replace idempotent receivers. Set `MessageId` deterministically (`claim-approved-1002`), not `Guid.NewGuid()`.

**Scheduled messages**: deliver later, for example a reminder if a pending claim is not reviewed within 48 hours.

```csharp
long seq = await sender.ScheduleMessageAsync(
    new ServiceBusMessage(BinaryData.FromObjectAsJson(new { ClaimId = 1007 })) { Subject = "ReviewReminder" },
    DateTimeOffset.UtcNow.AddHours(48));

// Cancel if the claim gets reviewed first (store seq with the claim)
await sender.CancelScheduledMessageAsync(seq);
```

**Subscription filters**: each subscription has rules (the default `$Default` rule accepts everything).

| Filter | Example |
| --- | --- |
| **Correlation filter** (fast, preferred) | `Subject = 'ClaimApproved'` or `CorrelationId`, application properties equality |
| **SQL filter** | `eventType = 'ClaimApproved' AND amount > 100000` |
| **SQL action** | Modify properties on matching messages |

```bash
# notifications: only ClaimApproved
az servicebus topic subscription rule delete -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims --subscription-name notifications -n '$Default'
az servicebus topic subscription rule create -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims --subscription-name notifications -n approved-only \
  --filter-type CorrelationFilter --label ClaimApproved

# A high-value review subscription (replace its $Default rule the same way)
az servicebus topic subscription create -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims -n high-value
az servicebus topic subscription rule create -g rg-claims-dev --namespace-name sb-claims-dev \
  --topic-name claims --subscription-name high-value -n big-claims \
  --filter-sql-expression "eventType = 'ClaimApproved' AND amount > 100000"
```

Claim 1002 (Ravi Kumar, Lifeline, 120000) would reach `high-value`; claim 1007 (15000) would not.

**Transactions**: within one namespace you can receive, complete and send atomically (`ServiceBusTransactionScope` / `TransactionScope` with the SDK), useful for "complete input + send output" in a workflow step. It does not span your SQL database.

## 13. Reliability and Scaling

- Standard is multi-tenant; Premium gives dedicated messaging units you scale up/down (and can autoscale).
- Premium supports **availability zones** and **geo-disaster recovery** (metadata alias) or **geo-replication** (data replication; check current GA status).
- Throughput levers: batching on send, `PrefetchCount` and `MaxConcurrentCalls` on receive, multiple receivers (competing consumers), partitioned entities (Standard/Premium options differ).
- Keep message bodies small (claim id + key fields); put documents in Blob Storage and send a reference (claim-check pattern).

## 14. The Outbox Pattern

In section 6 the API updates SQL and then sends to Service Bus. If the process crashes between the two, the claim is approved but nobody is notified; if it sends first and the DB commit fails, a false event goes out. You cannot put SQL and Service Bus in one distributed transaction.

**Outbox**: in the same SQL transaction that approves the claim, insert an `OutboxMessages` row. A background relay reads unsent rows, publishes them to Service Bus, and marks them sent. Delivery becomes at-least-once, so receivers stay idempotent and duplicate detection helps.

```csharp
await strategy.ExecuteAsync(async () =>
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);
    claim.Status = "Approved";
    db.OutboxMessages.Add(OutboxMessage.From(new ClaimApproved(/* ... */), messageId: $"claim-approved-{claim.ClaimId}"));
    await db.SaveChangesAsync(ct);
    await tx.CommitAsync(ct);
});
// OutboxRelay (BackgroundService) polls OutboxMessages WHERE SentAt IS NULL, sends, sets SentAt
```

Full discussion: "Distributed Transactions: Saga & Outbox" in System Design.

## 15. MassTransit, Wolverine and NServiceBus

Libraries on top of Service Bus add conventions: message routing by type, consumers with DI, retries with backoff, outbox/inbox, sagas, and test harnesses.

- **MassTransit**: popular, rich features; its licensing changed for newer major versions (commercial licence for v9+, with earlier versions remaining open source; check current terms).
- **Wolverine** (JasperFx): messaging plus mediator, strong outbox story with Marten/EF Core; check licensing and support options.
- **NServiceBus**: commercial, mature.

For a few message types, the raw SDK as shown here is simple and enough. Consider a library when you have many message types, sagas, or need a consistent outbox across services.

## 16. Monitoring

| Metric (Azure Monitor) | Meaning |
| --- | --- |
| Active messages | Backlog waiting to be processed (rising = consumers too slow) |
| **Dead-lettered messages** | Poison or expired messages; alert on > 0 |
| Incoming / outgoing messages | Throughput |
| Server errors, user errors, throttled requests | Broker issues, auth/permission errors, quota limits |
| Scheduled messages | Pending future deliveries |
| CPU / memory (Premium) | Messaging unit pressure; scale up |

```kusto
// End-to-end: requests that published and the function executions that consumed
dependencies
| where type == "Azure Service Bus" and name has "claims"
| summarize count(), avg(duration) by name, success, bin(timestamp, 15m)
```

Enable diagnostic settings to `log-claims-dev`. Application Insights correlates the API request, the send, and the Function execution through `Diagnostic-Id` (see "Application Insights & Azure Monitor").

## 17. Cost Notes

Prices illustrative; use the pricing calculator.

- Basic and Standard charge per operation (millions of operations) plus a base charge for Standard; topics multiply deliveries (one per subscription).
- Premium charges per messaging unit per hour regardless of traffic; size it from CPU/memory metrics.
- Polling receivers with short waits create many empty operations; the processor uses long polling, which is efficient.
- Geo-replication and extra units multiply Premium cost.

## 18. Common Mistakes

- `ServiceBusClient` created per request.
- Non-idempotent handlers in peek-lock mode (duplicate emails).
- `AutoCompleteMessages = true` while also completing manually (errors) or swallowing exceptions so failures are completed.
- No one watching the DLQ.
- Random `MessageId`, so duplicate detection never triggers.
- Lock duration shorter than processing time without lock renewal.
- Using `RootManageSharedAccessKey` connection strings.
- Sending large payloads instead of references.
- Assuming FIFO without sessions.
- Publishing directly after a DB commit without an outbox for critical events.

## 19. Practice

1. **Create the namespace.** Create `sb-claims-dev` (Standard, local auth disabled), queue `claim-approved`, topic `claims` with `notifications` and `audit` subscriptions. Grant yourself Data Owner to test. *Hint:* role assignments use the namespace resource id as scope.
2. **Send and receive.** Publish `ClaimApproved` for claim 1002 from a minimal API with `MessageId = claim-approved-1002` and a correlation id. Receive it in a `ServiceBusProcessor` background worker from `audit` and log the correlation id. Send it twice and confirm duplicate detection drops the second.
3. **Poison message drill.** Make the `notifications` handler throw for claim 1007. Watch `DeliveryCount` rise until it lands in the DLQ; read the DLQ, fix the bug, resubmit and complete.
4. **Filters.** Replace `$Default` on `notifications` with a correlation filter on `Subject = ClaimApproved`, and add a `high-value` subscription with a SQL filter `amount > 100000`. Verify which claims reach which subscription.
5. **Function trigger.** Build `func-claims-dev` with a `ServiceBusTrigger` on `claims/notifications` using `ServiceBus__fullyQualifiedNamespace` and managed identity; deploy and verify in Application Insights that the API request and function run share one operation id.

## 20. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Queues = one consumer per message (commands); topics/subscriptions = pub/sub (events).
- Tiers: Basic (queues only), Standard (topics, sessions, duplicate detection), Premium (dedicated, private endpoints, large messages, zones); check current limits.
- One `ServiceBusClient` per app; senders per entity; use managed identity with Data Sender/Receiver roles.
- Peek-lock is at-least-once: complete, abandon, dead-letter or defer; handlers must be idempotent.
- `MaxDeliveryCount` exceeded → DLQ; monitor and process the DLQ.
- Sessions give FIFO per session id (for example per policy).
- Duplicate detection needs deterministic `MessageId`s.
- Scheduled messages for delayed work; subscription filters route messages.
- Use the outbox pattern so DB changes and published events stay consistent.
- Correlation ids and Application Insights give end-to-end tracing.

**Cheat sheet**

```bash
az servicebus namespace create -n sb-claims-dev -g rg-claims-dev -l centralindia --sku Standard --disable-local-auth true
az servicebus queue create -g rg-claims-dev --namespace-name sb-claims-dev -n claim-approved --max-delivery-count 10
az servicebus topic create -g rg-claims-dev --namespace-name sb-claims-dev -n claims
az servicebus topic subscription create -g rg-claims-dev --namespace-name sb-claims-dev --topic-name claims -n notifications
az servicebus topic subscription rule create -g rg-claims-dev --namespace-name sb-claims-dev --topic-name claims \
  --subscription-name notifications -n approved-only --filter-type CorrelationFilter --label ClaimApproved
az role assignment create --assignee-object-id <id> --assignee-principal-type ServicePrincipal \
  --role "Azure Service Bus Data Sender" --scope <namespace-id>/topics/claims
```

```csharp
var client = new ServiceBusClient("sb-claims-dev.servicebus.windows.net", new DefaultAzureCredential()); // singleton
var sender = client.CreateSender("claims");
await sender.SendMessageAsync(new ServiceBusMessage(BinaryData.FromObjectAsJson(evt))
    { MessageId = $"claim-approved-{evt.ClaimId}", CorrelationId = traceId, Subject = "ClaimApproved" });
var proc = client.CreateProcessor("claims", "audit", new() { AutoCompleteMessages = false, MaxConcurrentCalls = 8 });
proc.ProcessMessageAsync += async a => { /* handle */ await a.CompleteMessageAsync(a.Message); };
proc.ProcessErrorAsync += e => Task.CompletedTask;
await proc.StartProcessingAsync();
var dlq = client.CreateReceiver("claims", "audit", new() { SubQueue = SubQueue.DeadLetter });
```

**Checklist**

- [ ] Queue vs topic chosen per message (command vs event)
- [ ] Local (SAS) auth disabled; least-privilege data roles per app
- [ ] `ServiceBusClient` and senders registered as singletons
- [ ] Deterministic `MessageId`, `CorrelationId` and `Subject` set on every message
- [ ] Handlers idempotent; explicit settlement
- [ ] `MaxDeliveryCount`, lock duration and TTL configured; lock renewal for long work
- [ ] DLQ alert and resubmit runbook in place
- [ ] Sessions used where per-key ordering matters
- [ ] Outbox for events tied to database changes
- [ ] Premium + private endpoint considered for production

**Interview questions (short answers)**

1. **Queue vs topic?** A queue delivers each message to one consumer; a topic copies each message to every matching subscription.
2. **Peek-lock vs receive-and-delete?** Peek-lock locks until you settle (at-least-once); receive-and-delete removes on delivery (at-most-once).
3. **What is the dead-letter queue?** A sub-queue holding messages that exceeded max delivery count, expired, or were explicitly dead-lettered.
4. **What happens when a lock expires?** The message becomes visible again and is redelivered with an increased delivery count.
5. **How do you get ordered processing?** Enable sessions and set `SessionId`; messages in a session are delivered in order to one receiver.
6. **How does duplicate detection work?** The broker drops messages with a `MessageId` seen within the history window.
7. **Why must handlers be idempotent?** Delivery is at-least-once, so the same message can be processed more than once.
8. **What is `MaxDeliveryCount`?** The number of delivery attempts before the message moves to the DLQ (default 10).
9. **Basic vs Standard vs Premium?** Basic has queues only; Standard adds topics, sessions, transactions; Premium adds dedicated capacity, private endpoints, large messages.
10. **How do you authenticate without connection strings?** Managed identity with Azure Service Bus Data Sender/Receiver roles and the namespace's fully qualified name.
11. **Correlation filter vs SQL filter?** Correlation filters match properties by equality and are faster; SQL filters allow expressions.
12. **What is the outbox pattern?** Save the outgoing message in the same DB transaction as the state change, then relay it to the broker.
13. **How do you schedule a message?** `ScheduleMessageAsync` with an enqueue time; cancel with the returned sequence number.
14. **Why should `ServiceBusClient` be a singleton?** It owns the AMQP connection; recreating it is slow and leaks resources.
15. **What would you monitor?** Active message count, dead-lettered messages, throttled requests, server/user errors, and end-to-end traces.
