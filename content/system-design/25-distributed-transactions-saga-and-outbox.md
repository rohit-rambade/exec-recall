# Distributed Transactions: Saga & Outbox

When one business operation spans several services, each with its own database, you lose the single ACID transaction that made consistency easy. This page explains why distributed transactions are hard, how two-phase commit works and why microservices avoid it, sagas (choreography and orchestration) with compensating transactions, the dual-write problem, the transactional outbox and inbox patterns, CDC-based outbox, and a walk-through of what happens when things fail.

## 1. Why Distributed Transactions Are Hard

Inside one database, settling a claim is easy:

```sql
BEGIN TRANSACTION;
UPDATE Claims   SET Status = 'Settled' WHERE ClaimId = 1007;
UPDATE Policies SET RemainingCover = RemainingCover - 1250 WHERE PolicyId = 'POL-1001';
INSERT INTO Payments (ClaimId, Amount, Status) VALUES (1007, 1250, 'Pending');
COMMIT;   -- all or nothing
```

In a microservice architecture ("Microservices vs Monolith"), claims, policies and payments are separate services with **separate databases**, and the payout goes through an external bank API. There is no shared transaction manager, and:

- **Networks fail partially.** A request can succeed on the server while the response is lost; the caller cannot tell "failed" from "succeeded but I didn't hear back".
- **Services fail independently** and at different times.
- **Locks across services** destroy availability and throughput: holding a row lock in the Policy DB while waiting for the bank is a recipe for outages.
- **External systems** (banks, payment gateways, email) don't participate in your transactions at all.
- **CAP:** during a partition you choose between consistency and availability (see "CAP Theorem & PACELC").

So the goal shifts from "atomic across everything" to **"eventually consistent, with every step reliable and every failure handled"**.

## 2. Two-Phase Commit (2PC)

2PC is the classic protocol for atomic commits across multiple resources. A **coordinator** asks all **participants** to prepare, then tells them to commit or abort.

```mermaid
sequenceDiagram
    participant Co as Coordinator
    participant C as Claims DB
    participant P as Policy DB
    Note over Co,P: Phase 1 - Prepare (voting)
    Co->>C: PREPARE
    Co->>P: PREPARE
    C-->>Co: YES (locks held, durable)
    P-->>Co: YES (locks held, durable)
    Note over Co,P: Phase 2 - Commit
    Co->>C: COMMIT
    Co->>P: COMMIT
    C-->>Co: ACK
    P-->>Co: ACK
```

If any participant votes NO (or times out) in phase 1, the coordinator sends ABORT to all.

**The blocking problem.** After a participant votes YES, it must hold its locks and wait for the coordinator's decision; it cannot decide on its own. If the coordinator crashes after collecting votes but before sending the decision, participants are stuck **in doubt**, holding locks, until the coordinator recovers. Three-phase commit tries to fix this but is rarely used because it doesn't handle network partitions well.

**Why microservices avoid 2PC**

| Problem | Effect |
| --- | --- |
| Blocking and long-held locks | Throughput drops; one slow participant stalls all |
| Coordinator is a single point of failure | In-doubt transactions need manual resolution |
| Availability multiplies down | All participants must be up to commit |
| Technology support | Many NoSQL stores, message brokers and HTTP APIs don't support XA/2PC |
| Coupling | Services must share a transaction protocol and coordinator |

2PC still exists inside systems (distributed SQL databases such as Spanner or CockroachDB use variants internally, combined with consensus; MSDTC/XA in older enterprise stacks). In a microservice design interview, the expected answer is: **use sagas and the outbox pattern instead.**

## 3. Sagas

A **saga** is a sequence of **local transactions**, one per service. Each step commits in its own database and publishes an event or triggers the next step. If a step fails, the saga runs **compensating transactions** to semantically undo the steps already completed.

Example: **claim settlement**.

| Step | Service | Local transaction | Compensation |
| --- | --- | --- | --- |
| 1 | Claims | Mark claim `SettlementPending` | Mark claim `Approved` again (settlement failed) |
| 2 | Policy | Reserve 1,250 against the remaining cover | Release the reservation |
| 3 | Payments | Pay the hospital through the bank API | Issue a reversal or recovery (if ever needed) |
| 4 | Claims | Mark claim `Settled` | None (final step) |
| 5 | Notifications | Notify member and hospital | None (retry until done) |

### Choreography

Services react to each other's events. No central coordinator.

```mermaid
sequenceDiagram
    participant Cl as Claims
    participant Bus as Event bus
    participant Po as Policy
    participant Pa as Payments
    Cl->>Bus: SettlementRequested
    Bus->>Po: SettlementRequested
    Po->>Po: reserve cover
    Po->>Bus: CoverReserved
    Bus->>Pa: CoverReserved
    Pa->>Pa: pay hospital
    Pa->>Bus: PaymentCompleted
    Bus->>Cl: PaymentCompleted
    Cl->>Cl: mark Settled
```

If Payments fails, it publishes `PaymentFailed`; Policy listens and releases the reservation, and Claims listens and reverts the status.

### Orchestration

A **saga orchestrator** (a state machine, often in its own service or inside the Claims service) tells each participant what to do and waits for replies.

```mermaid
graph TD
    O["Settlement orchestrator"] -->|"1. ReserveCover"| Po["Policy service"]
    Po -->|"CoverReserved"| O
    O -->|"2. PayHospital"| Pa["Payments service"]
    Pa -->|"PaymentCompleted or PaymentFailed"| O
    O -->|"3. MarkSettled"| Cl["Claims service"]
    O -->|"on failure: ReleaseCover"| Po
```

```csharp
public enum SettlementState { Started, CoverReserved, Paid, Settled, Compensating, Failed }

public sealed class SettlementSaga   // persisted in the orchestrator's DB, one row per claim
{
    public Guid SagaId { get; init; }
    public long ClaimId { get; init; }
    public decimal Amount { get; init; }
    public SettlementState State { get; set; }

    public object? Handle(object evt) => (State, evt) switch
    {
        (SettlementState.Started, CoverReserved)       => Next(SettlementState.CoverReserved, new PayHospital(ClaimId, Amount)),
        (SettlementState.Started, CoverRejected)       => Next(SettlementState.Failed, new MarkSettlementFailed(ClaimId)),
        (SettlementState.CoverReserved, PaymentCompleted) => Next(SettlementState.Paid, new MarkClaimSettled(ClaimId)),
        (SettlementState.CoverReserved, PaymentFailed) => Next(SettlementState.Compensating, new ReleaseCover(ClaimId, Amount)),
        (SettlementState.Paid, ClaimMarkedSettled)     => Next(SettlementState.Settled, null),
        (SettlementState.Compensating, CoverReleased)  => Next(SettlementState.Failed, new MarkSettlementFailed(ClaimId)),
        _ => null                                      // duplicate or out-of-order event: ignore
    };

    private object? Next(SettlementState s, object? command) { State = s; return command; }
}
```

(The pattern matching on types is abbreviated; each event is a record type, and the returned command is sent via the outbox, Section 5.) Frameworks such as MassTransit sagas/state machines, NServiceBus sagas, Temporal, Dapr Workflow, Azure Durable Functions and AWS Step Functions provide persisted orchestration so you don't build it all yourself.

### Choreography vs orchestration

| Aspect | Choreography | Orchestration |
| --- | --- | --- |
| Control | Distributed; each service knows what to react to | Central orchestrator owns the flow |
| Coupling | Services coupled to each other's events | Participants only know their own commands |
| Visibility | Flow is implicit, spread across services; hard to see "where is claim 1007?" | Flow is explicit in one state machine; easy to query and monitor |
| Adding steps | Easy for simple flows; becomes a tangle with many steps | Change the orchestrator |
| Single point of failure | None | Orchestrator (mitigated by persisting state and running replicas) |
| Best for | 2 to 4 steps, simple flows, independent teams | Long, branching flows with many compensations (payments, settlements, bookings) |

## 4. Compensating Transactions

A compensation is a **new business action that semantically undoes** an earlier step. It is not a database rollback: the original step committed and other parties may have seen it.

- Releasing a cover reservation, cancelling a booking, refunding a payment, sending a "sorry, your order was cancelled" email.
- Some steps **cannot be compensated** (an email was sent, money left the bank). Order the saga so that such steps come last. The step after which the saga must complete is the **pivot transaction**; steps after it must be **retriable** until they succeed rather than compensated.
- Compensations must be **idempotent** and **retriable**; they can fail too.
- Use **semantic locks** (status fields such as `SettlementPending`) so other operations know a record is mid-saga. This addresses the lack of isolation: other transactions can see intermediate states.

```text
Saga step types:
  Compensatable steps  -> run first (reserve cover, mark pending)
  Pivot step           -> point of no return (pay the hospital)
  Retriable steps      -> after the pivot; retry until success (mark settled, notify)
```

**Sagas give ACD, not ACID.** There is no isolation: another request can read the claim while it is `SettlementPending`. Countermeasures: semantic locks, commutative updates, re-reading values before acting, and versioning.

## 5. The Dual-Write Problem

Every saga step must do two things: **change its own database** and **publish a message**. Doing them separately is unsafe.

```csharp
// BROKEN: two writes to two systems, no shared transaction
await db.SaveChangesAsync();                                // 1. commit claim status
await bus.PublishAsync(new SettlementRequested(claimId));   // 2. publish event
```

| Failure | Result |
| --- | --- |
| Crash after 1, before 2 | Database updated, event never published; the saga silently stalls |
| Publish first, then DB commit fails | Event published for a change that never happened; downstream pays a claim that isn't pending |
| Publish succeeds but times out | Caller retries and publishes twice (duplicates) |

You cannot fix this with try/catch, and putting the publish inside the DB transaction doesn't make the broker transactional. The fix is to make **only one write**: to the database.

## 6. Transactional Outbox

Write the event into an **outbox table in the same database transaction** as the business change. A separate **publisher** reads the outbox and sends messages to the broker, marking them as sent.

```mermaid
graph LR
    API["Claims API"] -->|"one transaction"| DB[("Claims DB: Claims + Outbox tables")]
    Pub["Outbox publisher (background service)"] -->|"poll unsent rows"| DB
    Pub -->|"publish"| Bus["Message broker: Service Bus / Kafka / RabbitMQ"]
    Bus --> Pol["Policy service"]
    Bus --> Pay["Payments service"]
```

```sql
CREATE TABLE OutboxMessages (
    Id            UNIQUEIDENTIFIER NOT NULL PRIMARY KEY,
    Type          NVARCHAR(200)    NOT NULL,
    Payload       NVARCHAR(MAX)    NOT NULL,
    OccurredAtUtc DATETIME2        NOT NULL,
    ProcessedAtUtc DATETIME2       NULL,
    Attempts      INT              NOT NULL DEFAULT 0
);
CREATE INDEX IX_Outbox_Unprocessed ON OutboxMessages (OccurredAtUtc) WHERE ProcessedAtUtc IS NULL;
```

**Writing (EF Core)**

```csharp
public sealed class OutboxMessage
{
    public Guid Id { get; init; } = Guid.NewGuid();
    public required string Type { get; init; }
    public required string Payload { get; init; }
    public DateTime OccurredAtUtc { get; init; } = DateTime.UtcNow;
    public DateTime? ProcessedAtUtc { get; set; }
    public int Attempts { get; set; }
}

public async Task RequestSettlementAsync(long claimId, CancellationToken ct)
{
    var claim = await db.Claims.SingleAsync(c => c.ClaimId == claimId, ct);
    claim.StartSettlement();                                     // Status = SettlementPending

    var evt = new SettlementRequested(claimId, claim.PolicyId, claim.ApprovedAmount);
    db.OutboxMessages.Add(new OutboxMessage
    {
        Type = nameof(SettlementRequested),
        Payload = JsonSerializer.Serialize(evt)
    });

    await db.SaveChangesAsync(ct);   // claim update + outbox row commit atomically
}
```

**Publishing (background service)**

```csharp
public sealed class OutboxPublisher(IServiceScopeFactory scopes, ServiceBusSender sender,
    ILogger<OutboxPublisher> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        while (await timer.WaitForNextTickAsync(ct))
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<ClaimsDbContext>();
            await using var tx = await db.Database.BeginTransactionAsync(ct);

            // UPDLOCK + READPAST lets several publisher instances run without taking the same rows.
            var batch = await db.OutboxMessages
                .FromSqlRaw("""
                    SELECT TOP (50) * FROM OutboxMessages WITH (UPDLOCK, READPAST, ROWLOCK)
                    WHERE ProcessedAtUtc IS NULL ORDER BY OccurredAtUtc
                    """)
                .ToListAsync(ct);

            foreach (var msg in batch)
            {
                try
                {
                    await sender.SendMessageAsync(new ServiceBusMessage(msg.Payload)
                    {
                        MessageId = msg.Id.ToString(),   // lets the broker/consumers deduplicate
                        Subject = msg.Type
                    }, ct);
                    msg.ProcessedAtUtc = DateTime.UtcNow;
                }
                catch (Exception ex)
                {
                    msg.Attempts++;
                    log.LogWarning(ex, "Outbox publish failed for {Id}", msg.Id);
                    break;                               // keep order; retry on next tick
                }
            }

            await db.SaveChangesAsync(ct);
            await tx.CommitAsync(ct);
        }
    }
}
```

**Properties of the outbox**

- **At-least-once delivery.** If the publisher sends a message and crashes before marking it processed, the message is sent again. Consumers must be idempotent (Section 7).
- **Ordering:** messages are published in commit order per publisher; with several publishers or partitions, order is only guaranteed per key (partition by aggregate ID).
- **Latency:** polling adds up to the poll interval (here around 1 s).
- **Housekeeping:** delete or archive processed rows regularly; poison messages (too many attempts) go to a dead-letter table and an alert.
- Libraries implement this for you: MassTransit's EF Core outbox, NServiceBus outbox, Wolverine, CAP (DotNetCore.CAP), Debezium for CDC.

## 7. Inbox and Idempotent Consumers

The broker and the outbox both deliver **at least once**, so every consumer will eventually see duplicates. The **inbox pattern** records processed message IDs in the consumer's database, in the same transaction as the handler's effects.

```sql
CREATE TABLE InboxMessages (
    MessageId      NVARCHAR(100) NOT NULL PRIMARY KEY,
    ProcessedAtUtc DATETIME2     NOT NULL
);
```

```csharp
public async Task HandleAsync(ServiceBusReceivedMessage message, CancellationToken ct)
{
    await using var tx = await db.Database.BeginTransactionAsync(ct);

    if (await db.InboxMessages.AnyAsync(m => m.MessageId == message.MessageId, ct))
        return;                                           // duplicate: already handled

    var evt = message.Body.ToObjectFromJson<SettlementRequested>()!;
    var policy = await db.Policies.SingleAsync(p => p.PolicyId == evt.PolicyId, ct);
    policy.ReserveCover(evt.ClaimId, evt.Amount);         // business change

    db.InboxMessages.Add(new InboxMessage(message.MessageId, DateTime.UtcNow));
    db.OutboxMessages.Add(OutboxMessage.For(new CoverReserved(evt.ClaimId, evt.Amount)));

    await db.SaveChangesAsync(ct);                        // PK on MessageId blocks concurrent duplicates
    await tx.CommitAsync(ct);
}
```

Inbox + business change + outbox in one transaction gives **effectively-once processing** per service, built on at-least-once delivery. Alternatives to an inbox table: naturally idempotent operations (`SET status`), unique constraints on business keys (one reservation per claim ID), or version checks. Broker-side deduplication (Azure Service Bus duplicate detection within a time window, Kafka idempotent producers) helps but does not replace consumer idempotency.

## 8. CDC-Based Outbox

Instead of polling, **change data capture** tails the database's transaction log (SQL Server CDC, PostgreSQL logical replication, MySQL binlog) and streams new outbox rows to the broker.

```mermaid
graph LR
    API["Claims API"] -->|"transaction"| DB[("Claims DB")]
    DB -->|"transaction log"| CDC["Debezium / CDC connector"]
    CDC --> K["Kafka / Event Hubs"]
    K --> C["Consumers"]
```

- **Debezium** (often on Kafka Connect) has an outbox event router that turns outbox inserts into topic messages.
- Pros: low latency, no polling load on the database, strict commit order from the log.
- Cons: more infrastructure (connectors, Kafka Connect), operational expertise, log retention configuration.
- Azure options: Cosmos DB change feed (the document write itself can be the event), SQL Server CDC or change tracking with a custom reader. Check current docs for managed CDC options.

Do not use CDC on your **domain tables** as the public event stream unless you accept that your schema becomes a public contract; an explicit outbox table keeps events deliberate.

## 9. Failure Scenarios Walk-Through

Claim settlement with orchestration, outbox and inbox in every service.

| Failure | What happens | Why it is safe |
| --- | --- | --- |
| Claims API crashes before `SaveChanges` | Nothing committed, no event | Client sees an error and retries (with idempotency key) |
| Claims API crashes after commit, before publishing | Outbox row is unprocessed | Publisher (any instance) publishes it on the next tick |
| Publisher sends, crashes before marking processed | Message sent twice | Policy's inbox deduplicates by `MessageId` |
| Broker down for 10 minutes | Outbox rows accumulate | Published when the broker recovers; nothing lost |
| Policy rejects (cover exhausted) | Emits `CoverRejected` | Orchestrator marks settlement failed; claim reverts; member notified |
| Bank API times out during payout | Unknown outcome | Payments queries the bank by its own idempotency reference before retrying; never blindly pays twice |
| Bank payment definitively fails | `PaymentFailed` | Orchestrator compensates: `ReleaseCover`, then claim reverts to `Approved` with a failure reason |
| Orchestrator crashes mid-saga | Saga state persisted | Another instance loads the saga row and continues from the last state |
| Compensation fails | Saga stuck in `Compensating` | Retries with backoff; after N attempts, dead-letter and alert for manual handling |
| Events arrive out of order | `PaymentCompleted` before `CoverReserved` processed | State machine ignores or defers invalid transitions; ordering by partition key reduces this |

The key insight for interviews: **every step is a local transaction + outbox, every consumer is idempotent, and every saga state is persisted**. Then any crash at any point is recoverable by retrying.

## 10. Comparison Table

| Approach | Consistency | Availability / coupling | Complexity | Use when |
| --- | --- | --- | --- | --- |
| Single DB transaction | Strong (ACID) | Simple; requires one database | Low | Data can live in one service (prefer this when possible) |
| 2PC / XA | Strong (atomic commit) | Blocking, coordinator SPOF, tight coupling | Medium to high | Legacy enterprise systems, inside distributed databases |
| Saga (choreography) | Eventual, compensations | Loose coupling, no central component | Medium; flow hard to trace | Short flows with few steps |
| Saga (orchestration) | Eventual, compensations | Orchestrator is a dependency (persisted, replicated) | Medium to high; explicit flow | Long, branching business processes |
| Outbox (polling) | Reliable event publishing (at-least-once) | Decouples DB commit from broker availability | Low to medium | Any service that changes state and publishes events |
| Outbox (CDC) | Same, plus log order | More infrastructure | Medium to high | High throughput, low latency event publishing |
| Inbox / idempotent consumer | Effectively-once processing | None | Low | Every message consumer |

## 11. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Separate databases per service means no shared ACID transaction; aim for reliable eventual consistency.
- 2PC is atomic but blocking, coupled and fragile; microservices use sagas instead.
- A saga is a series of local transactions with compensations for failure.
- Choreography suits short flows; orchestration suits long flows needing visibility.
- Compensations are new business actions, must be idempotent, and some steps can't be compensated: put them last (the pivot).
- Writing to the database and the broker separately (dual write) loses or invents events.
- The outbox writes the event in the same transaction as the state change; a publisher delivers it at least once.
- Consumers must be idempotent; the inbox pattern stores processed message IDs transactionally.
- CDC (Debezium) can replace polling for lower latency at the cost of infrastructure.

**Cheat sheet**

```text
2PC       : prepare (vote) -> commit/abort; blocks if coordinator dies; avoid across services
Saga      : T1, T2, ... Tn; on failure Cn-1 ... C1 (compensations)
Ordering  : compensatable steps -> pivot -> retriable steps
Choreo    : events between services; simple flows; implicit
Orchestr. : state machine sends commands; complex flows; explicit, monitorable
Dual write: DB commit + publish separately = lost or phantom events
Outbox    : business row + outbox row in ONE transaction; publisher polls; at-least-once
Inbox     : processed MessageId table in same transaction as handler effects
CDC       : Debezium tails log -> Kafka; low latency, more infra
Isolation : sagas lack it; use semantic locks (Pending statuses), re-read, versions
```

**Checklist**

- [ ] Explain why a single ACID transaction is impossible across services
- [ ] Draw 2PC and explain the blocking problem
- [ ] Design a saga with compensations for a multi-step business flow
- [ ] Compare choreography and orchestration
- [ ] Identify the pivot transaction in a saga
- [ ] Explain the dual-write problem with failure cases
- [ ] Implement an outbox with EF Core and a background publisher
- [ ] Make a consumer idempotent with an inbox table
- [ ] Walk through what happens when each component crashes

**Interview questions (short answers)**

1. **Why not use distributed transactions (2PC) across microservices?** They block while holding locks, depend on a coordinator, reduce availability and aren't supported by many brokers and NoSQL stores.
2. **What is the 2PC blocking problem?** Participants that voted YES must wait, holding locks, for the coordinator's decision; if it crashes they are stuck in doubt.
3. **What is a saga?** A sequence of local transactions across services where each failure triggers compensating transactions for the completed steps.
4. **Choreography vs orchestration?** Choreography: services react to events with no central controller. Orchestration: a central state machine sends commands and tracks progress.
5. **What is a compensating transaction?** A business operation that semantically reverses an earlier committed step, such as releasing a reservation or issuing a refund.
6. **What is a pivot transaction?** The step after which the saga cannot be rolled back; subsequent steps must be retried until they succeed.
7. **What isolation problems do sagas have?** Other transactions see intermediate states; mitigate with semantic locks, re-reads, commutative updates and versioning.
8. **What is the dual-write problem?** Updating the database and publishing a message as two separate operations, so a crash between them loses or invents events.
9. **How does the transactional outbox work?** The event is inserted into an outbox table in the same transaction as the state change; a background publisher sends it and marks it processed.
10. **What delivery guarantee does the outbox give?** At-least-once; duplicates are possible, so consumers must be idempotent.
11. **What is the inbox pattern?** Storing processed message IDs in the consumer's database in the same transaction as its effects, so duplicates are skipped.
12. **Polling outbox vs CDC?** Polling is simple but adds latency and DB load; CDC tails the transaction log for low latency but needs more infrastructure.
13. **How do you run several outbox publishers safely?** Lock rows with `UPDLOCK, READPAST` (or `SELECT ... FOR UPDATE SKIP LOCKED` in PostgreSQL) so each row is claimed by one publisher, or use a single leader.
14. **What happens if a compensation fails?** Retry with backoff; it must be idempotent; after repeated failures, dead-letter and alert for manual intervention.
15. **How do you handle a payment API timeout in a saga?** Treat the outcome as unknown, query the provider using your idempotency reference, and only retry or compensate once the real state is known.
