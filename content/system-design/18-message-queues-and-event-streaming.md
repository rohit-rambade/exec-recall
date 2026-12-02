# Message Queues & Event Streaming

Asynchronous messaging lets services hand work to each other without waiting, absorbing spikes and isolating failures. This page covers why to use messaging, queues vs pub/sub vs log-based streaming, RabbitMQ, Azure Service Bus, Azure Event Hubs and Kafka, delivery guarantees, ordering, back-pressure, dead-letter queues, an idempotent consumer in C#, and how to choose a broker.

## 1. Why Asynchronous Messaging

In a synchronous chain, the caller waits for every downstream call. If the fraud-check service is slow or down, claim submission is slow or fails.

```mermaid
graph LR
    subgraph Sync["Synchronous"]
        A1["Claims API"] --> B1["Fraud check"]
        B1 --> C1["Notification"]
    end
    subgraph Async["Asynchronous"]
        A2["Claims API"] --> Q["Queue / topic"]
        Q --> B2["Fraud check worker"]
        Q --> C2["Notification worker"]
    end
```

| Benefit | What it means |
| --- | --- |
| **Decoupling** | Producer does not know who consumes, how many, or whether they are up |
| **Buffering** | Messages wait safely if consumers are down or slow |
| **Load levelling** | A spike of 10,000 claims in a minute is drained at a steady rate the database can handle |
| **Scaling** | Add consumers to increase throughput (competing consumers) |
| **Resilience** | Retries, dead-lettering, failure isolation |
| **Fan-out** | One event, many independent reactions (fraud, notifications, analytics) |

Costs: eventual consistency, harder debugging (correlation IDs, tracing, see Observability & Reliability), duplicate messages, ordering challenges, and one more piece of infrastructure.

**Use async when** the caller does not need the result immediately: sending emails, generating PDFs, OCR of uploaded bills, fraud scoring, updating search indexes, analytics. Keep it **sync** when the user needs the answer now (e.g. "is this policy active?").

```text
Load levelling example:
  Month-end spike: 60,000 claims submitted in 10 minutes = 100 claims/s
  Adjudication workers process 25 claims/s sustained
  Backlog after 10 min: (100 - 25) * 600 s = 45,000 messages
  Drain time after spike: 45,000 / 25 = 1,800 s = 30 minutes
  -> acceptable if SLA for adjudication is hours; API stays fast throughout
```

## 2. Three Messaging Models

```mermaid
graph TD
    subgraph P2P["Point-to-point queue"]
        P1["Producer"] --> Q1["Queue"]
        Q1 --> W1["Worker 1"]
        Q1 --> W2["Worker 2"]
    end
    subgraph PS["Publish/subscribe"]
        P2["Publisher"] --> T["Topic"]
        T --> S1["Subscription: fraud"]
        T --> S2["Subscription: email"]
    end
    subgraph LOG["Log-based stream"]
        P3["Producer"] --> L["Partitioned log"]
        L --> G1["Consumer group A: offset 120"]
        L --> G2["Consumer group B: offset 87"]
    end
```

| Aspect | Point-to-point queue | Pub/sub (topics) | Log-based streaming |
| --- | --- | --- | --- |
| Each message goes to | One consumer (competing consumers) | Every subscription (each sub is like its own queue) | Every consumer group; within a group, one consumer per partition |
| After consumption | Deleted (acknowledged) | Deleted per subscription | **Retained** for a time/size window; consumers track offsets |
| Replay | No | No | **Yes**: rewind the offset |
| Ordering | FIFO-ish; strict with sessions/single consumer | Per subscription | Strict **per partition** |
| Throughput | Thousands to tens of thousands/s per queue | Similar | Hundreds of thousands to millions/s |
| Per-message features | Rich: TTL, delay, DLQ, priority, transactions | Rich: filters | Minimal; consumers handle logic |
| Typical use | Work distribution, commands | Domain events to multiple services | Event streaming, telemetry, CDC, analytics, event sourcing |
| Examples | RabbitMQ queues, Service Bus queues, SQS | Service Bus topics, RabbitMQ exchanges, SNS, Event Grid | Kafka, Event Hubs, Kinesis, Pulsar, Redis Streams |

**Commands vs events**: a command (`ProcessClaim`) is sent to one handler that should do it; an event (`ClaimSubmitted`) announces a fact and anyone may react. Queues fit commands; topics and streams fit events (see Event-Driven Architecture, CQRS & Event Sourcing).

## 3. RabbitMQ

An open-source broker implementing AMQP 0-9-1. Producers publish to **exchanges**; exchanges route to **queues** via **bindings**.

| Exchange type | Routing |
| --- | --- |
| Direct | Exact routing key match |
| Topic | Pattern match (`claims.*.approved`) |
| Fanout | Every bound queue |
| Headers | Match on message headers |

```mermaid
graph LR
    P["Claims API"] --> X["Topic exchange: claims"]
    X -->|"claims.submitted"| Q1["fraud-queue"]
    X -->|"claims.#"| Q2["audit-queue"]
    Q1 --> C1["Fraud workers"]
    Q2 --> C2["Audit worker"]
```

- Consumers **ack** after processing; unacked messages are redelivered. **Prefetch** limits how many unacked messages a consumer holds (back-pressure).
- Dead-letter exchanges for rejected/expired messages; quorum queues (Raft) for replicated durability; Streams for log-style replay.
- Great for flexible routing and task queues. .NET client: `RabbitMQ.Client`; frameworks: MassTransit, NServiceBus, Wolverine.

## 4. Azure Service Bus

A fully managed enterprise broker.

- **Queues**: point-to-point with competing consumers.
- **Topics and subscriptions**: pub/sub; each subscription can have **SQL-like filters** (`Amount > 100000`) and actions.
- **Peek-lock**: a receiver locks a message, processes it, then **completes** it; if it crashes or the lock expires, the message becomes visible again. **Receive-and-delete** mode gives at-most-once.
- **Sessions**: messages with the same `SessionId` are delivered **in order to one consumer at a time** (FIFO per session, e.g. per `ClaimId`).
- **Dead-letter queue (DLQ)**: each queue/subscription has a sub-queue for messages exceeding `MaxDeliveryCount`, expiring, or explicitly dead-lettered.
- **Duplicate detection** on `MessageId` within a time window, **scheduled messages**, **deferral**, transactions within a namespace.
- Tiers: Basic (no topics), Standard, Premium (dedicated resources, larger messages). Check current docs for message size and throughput limits.

```mermaid
graph LR
    API["Claims API"] -->|"ClaimSubmitted"| T["Topic: claims"]
    T --> S1["Sub: adjudication"]
    T --> S2["Sub: notifications"]
    T --> S3["Sub: high-value (Amount over 100000)"]
    S1 --> DLQ1["DLQ"]
```

```csharp
// Publish (Azure.Messaging.ServiceBus)
await using var client = new ServiceBusClient(connectionString);
ServiceBusSender sender = client.CreateSender("claims");

var message = new ServiceBusMessage(BinaryData.FromObjectAsJson(new { ClaimId = 1007, PolicyId = "POL-1001", Amount = 25000m }))
{
    MessageId = "claim-1007-submitted",       // enables duplicate detection
    SessionId = "1007",                       // ordered per claim (session-enabled entity)
    Subject = "ClaimSubmitted",
    CorrelationId = Activity.Current?.TraceId.ToString()
};
await sender.SendMessageAsync(message);
```

## 5. Azure Event Hubs

A managed, partitioned **event ingestion log** for high-throughput streaming (telemetry, clickstreams, CDC, logs).

- Partitions, consumer groups, offsets and time-based retention, the same model as Kafka.
- Exposes a **Kafka-compatible endpoint** (on supported tiers), so Kafka clients can connect without running Kafka.
- **Capture** writes events to Blob Storage / Data Lake in Avro or Parquet automatically.
- Scale by throughput units / processing units; check current docs for limits.
- .NET: `EventProcessorClient` handles partition ownership and **checkpointing** (stores offsets in Blob Storage).

Service Bus vs Event Hubs in one line: **Service Bus for business messages that each need reliable handling; Event Hubs for high-volume streams consumed by position.** Azure **Event Grid** is a third option: lightweight push-based event routing (e.g. "blob created") with HTTP/webhook delivery.

## 6. Apache Kafka

A distributed, replicated, append-only **commit log**.

```mermaid
graph LR
    P["Producers"] --> T0["Partition 0"]
    P --> T1["Partition 1"]
    P --> T2["Partition 2"]
    subgraph GA["Consumer group: adjudication"]
        CA1["Consumer 1"]
        CA2["Consumer 2"]
    end
    subgraph GB["Consumer group: analytics"]
        CB1["Consumer 1"]
    end
    T0 --> CA1
    T1 --> CA1
    T2 --> CA2
    T0 --> CB1
    T1 --> CB1
    T2 --> CB1
```

**Key concepts:**

- **Topic** split into **partitions**; each partition is an ordered, immutable sequence of records with increasing **offsets**.
- **Partition key**: records with the same key (e.g. `ClaimId`) go to the same partition, so they are **ordered** relative to each other.
- **Replication**: each partition has a leader and followers (replication factor 3 is common); `acks=all` + `min.insync.replicas=2` for durability.
- **Consumer group**: the partitions are divided among the group's consumers; each partition is read by **one** consumer in a group. More consumers than partitions means idle consumers, so **partition count caps parallelism**.
- **Offsets**: consumers commit the offset they have processed; on restart or rebalance they resume from it. Rewinding offsets = **replay**.
- **Retention**: by time (e.g. 7 days) or size, or **log compaction** (keep the latest value per key, good for changelog/state topics).

```text
Sizing partitions:
  Target 50,000 events/s; one consumer instance handles ~5,000/s
  Need >= 50,000 / 5,000 = 10 consumers -> at least 10 partitions
  Plan for 3x growth -> 30 partitions (adding partitions later changes key->partition mapping)
Retention storage:
  50,000/s * 1 KB = 50 MB/s; per day 50 MB * 86,400 = 4.32 TB
  7 days = ~30 TB, x 3 replicas = ~91 TB on disk
```

Kafka ecosystem: Kafka Connect (connectors, Debezium for CDC), Kafka Streams/ksqlDB, Schema Registry (Avro/Protobuf/JSON schemas). Managed: Confluent Cloud, Amazon MSK, Event Hubs (Kafka endpoint). .NET client: `Confluent.Kafka`.

## 7. Delivery Guarantees

| Guarantee | How it happens | Risk |
| --- | --- | --- |
| **At-most-once** | Ack/commit **before** processing (or fire-and-forget) | Crash after ack loses the message |
| **At-least-once** | Process, **then** ack/commit; redeliver if no ack | Crash after processing but before ack causes a **duplicate** |
| **Exactly-once** | Not achievable end-to-end across arbitrary systems in general | Marketing term; usually scoped to one system |
| **Effectively-once** | At-least-once delivery + **idempotent processing** | The practical answer |

```mermaid
sequenceDiagram
    participant B as Broker
    participant C as Consumer
    participant DB as Database
    B->>C: deliver message M1
    C->>DB: process M1 (approve claim)
    DB-->>C: ok
    Note over C: crash before ack
    B->>C: redeliver M1 (lock expired)
    C->>DB: already processed? yes, skip
    C->>B: ack M1
```

Kafka offers "exactly-once semantics" via idempotent producers and transactions for **read-process-write within Kafka**; once you write to an external database, you still need idempotency. Service Bus duplicate detection removes duplicate **sends** within a window, not duplicate processing.

Also consider the **producer side**: saving to the database and publishing a message are two separate operations. If you commit the claim and then crash before publishing, the event is lost. The **transactional outbox** pattern fixes this (see Distributed Transactions: Saga & Outbox).

## 8. Idempotent Consumer in C#

Record processed message IDs in the **same transaction** as the business change.

```sql
CREATE TABLE dbo.ProcessedMessages (
    MessageId   nvarchar(128) NOT NULL PRIMARY KEY,
    Consumer    nvarchar(64)  NOT NULL,
    ProcessedAt datetime2     NOT NULL DEFAULT sysutcdatetime()
);
```

```csharp
public sealed class ClaimApprovedHandler(ClaimsDbContext db, ILogger<ClaimApprovedHandler> log)
{
    public async Task HandleAsync(ServiceBusReceivedMessage msg, CancellationToken ct)
    {
        var evt = msg.Body.ToObjectFromJson<ClaimApproved>()!;

        await using var tx = await db.Database.BeginTransactionAsync(ct);

        // 1. Claim the message ID; the primary key rejects a second insert
        db.ProcessedMessages.Add(new ProcessedMessage { MessageId = msg.MessageId, Consumer = "payments" });
        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException ex) when (IsUniqueViolation(ex))
        {
            log.LogInformation("Duplicate {MessageId} ignored", msg.MessageId);
            return;                                   // caller completes the message
        }

        // 2. Business change in the same transaction
        db.Payments.Add(new Payment { ClaimId = evt.ClaimId, Amount = evt.ApprovedAmount });
        await db.SaveChangesAsync(ct);

        await tx.CommitAsync(ct);                     // both rows commit or neither does
    }

    private static bool IsUniqueViolation(DbUpdateException ex) =>
        ex.InnerException is SqlException { Number: 2627 or 2601 };
}
```

```csharp
// Processor wiring: complete only after successful handling (at-least-once)
var processor = client.CreateProcessor("claims", "payments",
    new ServiceBusProcessorOptions { AutoCompleteMessages = false, MaxConcurrentCalls = 8 });

processor.ProcessMessageAsync += async args =>
{
    await handler.HandleAsync(args.Message, args.CancellationToken);
    await args.CompleteMessageAsync(args.Message, args.CancellationToken);
};
processor.ProcessErrorAsync += args => { log.LogError(args.Exception, "Bus error"); return Task.CompletedTask; };
await processor.StartProcessingAsync();
```

Other idempotency techniques: natural idempotency (`SET Status = 'Approved'` rather than `Amount = Amount + x`), conditional updates with a version/ETag, upserts keyed by a business ID, and idempotency keys for external calls (payment gateways).

## 9. Ordering

Global ordering across a whole system does not scale; aim for **ordering per entity**.

| Broker | How to get per-entity order |
| --- | --- |
| Kafka / Event Hubs | Same **partition key** (e.g. `ClaimId`) goes to one partition; one consumer per partition processes in order |
| Service Bus | **Sessions** (`SessionId = ClaimId`); one receiver holds a session lock at a time |
| RabbitMQ | Single queue with a single consumer (or consistent-hash exchange to shard by key) |
| SQS | FIFO queues with `MessageGroupId` |

Ordering breakers: retries that re-queue a message behind later ones, parallel processing inside a consumer, and producers sending from multiple threads. Alternatively, make consumers **tolerant of disorder**: include a version or timestamp and ignore events older than the stored state.

## 10. Back-Pressure

When producers outrun consumers, something must give.

- **Buffer**: queues absorb spikes (bounded by retention, size limits and the SLA).
- **Scale consumers**: autoscale on queue length or consumer lag (KEDA on AKS/Container Apps does this for Service Bus, Event Hubs, Kafka, RabbitMQ).
- **Limit in-flight work**: prefetch counts, `MaxConcurrentCalls`, bounded channels (`System.Threading.Channels` with `BoundedChannelFullMode.Wait`).
- **Push back on producers**: return 429/503 with `Retry-After` (see Rate Limiting & Throttling), or block when a bounded buffer is full.
- **Shed or sample**: drop low-value data (debug telemetry) under overload.

Monitor **queue depth / consumer lag** and **age of the oldest message**; they are the key health metrics.

## 11. Dead-Letter Queues and Poison Messages

A **poison message** fails every time (bad schema, missing reference, bug). Without protection it is retried forever and can block a session or partition.

```mermaid
graph LR
    Q["claims queue"] --> W["Worker"]
    W -->|"fail, retry up to 10"| Q
    W -->|"exceeded MaxDeliveryCount"| DLQ["Dead-letter queue"]
    DLQ --> Ops["Alert + inspect + fix + resubmit"]
```

Practice:

- Distinguish **transient** errors (timeouts, throttling: retry with exponential backoff, see Resilience Patterns) from **permanent** ones (validation failure: dead-letter immediately with a reason).
- Set a max delivery count (Service Bus `MaxDeliveryCount`, default 10 at the time of writing).
- Record the reason (`DeadLetterReason`, exception message) on the dead-lettered message.
- Alert on DLQ depth, build a tool to inspect and **resubmit** after fixing.
- Kafka has no built-in DLQ: write failures to a separate `claims.dlq` topic (or retry topics with delays) and move on so the partition is not blocked.

## 12. Choosing a Broker

| Need | Good fit |
| --- | --- |
| Reliable business commands/events on Azure, DLQ, sessions, transactions | **Azure Service Bus** |
| High-volume telemetry, clickstream, CDC, replay, analytics on Azure | **Azure Event Hubs** |
| Reacting to Azure resource events (blob created), webhooks | **Azure Event Grid** |
| Flexible routing, self-hosted, low latency task queues | **RabbitMQ** |
| Event streaming platform, replay, stream processing, large ecosystem | **Kafka** (self-managed, Confluent, MSK, or Event Hubs Kafka endpoint) |
| Simple managed queue on AWS | **SQS** (+ **SNS** for fan-out) |
| Very simple, already have Redis | **Redis Streams** (smaller scale, weaker durability guarantees) |
| Background jobs inside one app | `Channel<T>` + `BackgroundService`, Hangfire, or Azure Storage Queues (see "Background Services" in the Web API section) |

For the claims platform: **Service Bus topics** for `ClaimSubmitted`/`ClaimApproved` business events (DLQ, sessions per claim), **Event Hubs** for audit/telemetry streams into the data lake.

## 13. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Messaging decouples services, buffers spikes and levels load at the cost of eventual consistency and duplicates.
- Queues deliver each message to one consumer; topics to every subscription; logs retain messages and let groups read by offset and replay.
- At-least-once + idempotent consumers is the realistic "exactly-once".
- Order per entity with partition keys (Kafka/Event Hubs) or sessions (Service Bus); partitions cap parallelism.
- Use the outbox pattern so database writes and published events cannot diverge.
- Handle poison messages with max delivery counts and DLQs; monitor queue depth and lag.

**Cheat sheet**

```text
Queue      -> one consumer per message, delete on ack, DLQ, TTL     (Service Bus queue, RabbitMQ, SQS)
Topic      -> copy per subscription, filters                         (Service Bus topic, SNS)
Log        -> retained, offsets, replay, ordered per partition       (Kafka, Event Hubs, Kinesis)
At-most-once  = ack then process      At-least-once = process then ack
Effectively-once = at-least-once + idempotency (ProcessedMessages table, upserts, versions)
Ordering: partition key / SessionId = entity id; consumers <= partitions
Back-pressure: prefetch, max concurrency, bounded channels, autoscale on lag (KEDA)
Poison: MaxDeliveryCount -> DLQ -> alert, fix, resubmit
Producer safety: transactional outbox
```

**Checklist**

- [ ] Explain decoupling, buffering and load levelling with a numeric example
- [ ] Compare queues, pub/sub and log-based streaming in a table
- [ ] Explain Service Bus peek-lock, sessions and DLQ
- [ ] Explain Kafka partitions, consumer groups, offsets and retention
- [ ] Describe the three delivery guarantees and why duplicates happen
- [ ] Write an idempotent consumer
- [ ] Explain per-entity ordering in Kafka and Service Bus
- [ ] Describe back-pressure techniques
- [ ] Choose between Service Bus, Event Hubs, RabbitMQ and Kafka

**Interview questions (short answers)**

1. **Why use a message queue?** To decouple services, absorb spikes, level load, scale consumers independently, and isolate failures.
2. **Queue vs topic?** A queue delivers each message to one consumer; a topic delivers a copy to every subscription.
3. **How is Kafka different from a traditional queue?** It is a retained, partitioned log; consumers track offsets and can replay, and messages are not deleted on consumption.
4. **What is a consumer group?** A set of consumers sharing a topic's partitions; each partition goes to one consumer in the group, and each group gets all messages.
5. **How do you guarantee ordering?** Per entity: use a partition key (Kafka/Event Hubs) or SessionId (Service Bus) and process each partition/session sequentially.
6. **Why can't you have more active consumers than partitions?** Each partition is assigned to at most one consumer in a group, so extra consumers sit idle.
7. **At-least-once vs at-most-once?** At-least-once acks after processing (duplicates possible); at-most-once acks before (loss possible).
8. **How do you achieve exactly-once processing?** At-least-once delivery plus idempotent handling, e.g. storing processed message IDs in the same transaction.
9. **What is a dead-letter queue?** A side queue for messages that cannot be processed after retries or are invalid, for inspection and resubmission.
10. **What is a poison message?** A message that always fails processing; it must be dead-lettered so it does not block others.
11. **Service Bus vs Event Hubs?** Service Bus for transactional business messaging with per-message features; Event Hubs for high-throughput event streams read by offset.
12. **What is back-pressure?** Mechanisms that slow or bound producers and in-flight work when consumers cannot keep up.
13. **How do you avoid losing events when saving to a DB and publishing?** Use the transactional outbox: write the event to an outbox table in the same transaction, then relay it.
14. **What metrics do you monitor for a queue?** Queue depth/consumer lag, age of oldest message, DLQ count, processing rate and error rate.
