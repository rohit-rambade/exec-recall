# Event-Driven Architecture, CQRS & Event Sourcing

Event-driven architecture lets services react to things that happened instead of calling each other directly. CQRS separates the model you write to from the models you read from, and event sourcing stores the history of changes as the source of truth. This page covers events vs commands vs queries, event styles, schemas and versioning, CQRS with projections, event sourcing with a claim lifecycle example, when not to use them, how they combine with sagas, tools and interview angles.

## 1. Events, Commands and Queries

| | Command | Event | Query |
| --- | --- | --- | --- |
| Meaning | "Please do this" (intent) | "This happened" (fact) | "Tell me this" |
| Naming | Imperative: `ApproveClaim` | Past tense: `ClaimApproved` | `GetClaimById` |
| Can be rejected? | Yes (validation, business rules) | No, it already happened | N/A |
| Senders/receivers | One sender, **one** handler | One publisher, **zero or many** subscribers | One caller, one handler |
| Coupling | Sender knows the receiver's capability | Publisher doesn't know who listens | Caller knows the source |
| Changes state? | Yes, if accepted | Records a state change that already occurred | No |
| Transport | Queue (point-to-point), HTTP, gRPC | Topic / stream (pub-sub) | HTTP, gRPC, GraphQL |

```mermaid
graph LR
    UI["Adjuster UI"] -->|"command: ApproveClaim"| Claims["Claims service"]
    Claims -->|"event: ClaimApproved"| Bus["Event bus"]
    Bus --> Pay["Payments: start settlement"]
    Bus --> Notif["Notifications: email member"]
    Bus --> Analytics["Analytics: update dashboards"]
    UI -->|"query: GetClaim"| Read["Claims read API"]
```

The Claims service doesn't know or care that three consumers exist. Adding a fourth (fraud analytics) requires no change to Claims. That **temporal and logical decoupling** is the main benefit of event-driven architecture; the main cost is that the flow becomes harder to see and the system becomes eventually consistent. "Message Queues & Event Streaming" covers the brokers themselves.

## 2. Event Notification vs Event-Carried State Transfer

**Event notification:** the event is a small signal; consumers call back for details.

```json
{ "type": "ClaimApproved", "claimId": "clm_1007", "occurredAt": "2026-12-02T10:00:00Z" }
```

**Event-carried state transfer (ECST):** the event contains the data consumers need, so they never call back.

```json
{
  "type": "ClaimApproved",
  "eventId": "evt_9f2c",
  "claimId": "clm_1007",
  "policyId": "POL-1001",
  "memberId": "MEM-77",
  "approvedAmount": { "value": 1250.00, "currency": "INR" },
  "hospitalId": "HSP-12",
  "approvedBy": "adjuster-31",
  "occurredAt": "2026-12-02T10:00:00Z",
  "version": 4
}
```

| Aspect | Notification | Event-carried state transfer |
| --- | --- | --- |
| Payload | Tiny | Larger, fuller |
| Coupling | Consumers depend on the publisher's API at runtime | Consumers only depend on the event schema |
| Availability | Callback fails if publisher is down | Consumers work even if publisher is down |
| Load on publisher | N consumers x callback per event | None |
| Freshness | Callback returns the latest state | Data as of the event (may be superseded) |
| Data exposure | Minimal | Sensitive data copied to many places (PII, GDPR deletion concerns) |

A third style, **event sourcing** (Section 6), uses events as the system of record rather than as integration messages. Keep **domain events** (internal to a service, fine-grained) separate from **integration events** (published contracts, stable and coarser).

## 3. Event Schemas and Versioning

Events are a public contract that consumers you don't control depend on, often for years, and in event sourcing they are stored forever.

**Envelope**: standard metadata around every payload. CloudEvents is a widely used specification for this.

```json
{
  "specversion": "1.0",
  "id": "evt_9f2c",
  "source": "/claims-service",
  "type": "com.example.claims.ClaimApproved.v1",
  "time": "2026-12-02T10:00:00Z",
  "subject": "clm_1007",
  "datacontenttype": "application/json",
  "data": { "claimId": "clm_1007", "approvedAmount": 1250.00 }
}
```

Include: unique event ID (for deduplication), type and version, timestamp, aggregate ID (for partitioning/ordering), correlation and causation IDs (for tracing a flow).

**Versioning rules**

- **Additive changes are safe:** add optional fields; consumers ignore unknown fields.
- **Never** rename, remove or change the type or meaning of a field in place.
- For breaking changes: publish a new event type (`ClaimApproved.v2`), possibly publish both during migration, or **upcast** old events to the new shape when reading (common in event sourcing).
- Use a **schema registry** (Confluent Schema Registry, Azure Schema Registry in Event Hubs) with Avro, Protobuf or JSON Schema and compatibility checks (backward, forward, full) enforced in CI.

```csharp
// Upcaster: old v1 events had a plain decimal; v2 has amount + currency.
public static ClaimApprovedV2 Upcast(ClaimApprovedV1 v1) =>
    new(v1.ClaimId, new Money(v1.ApprovedAmount, "INR"), v1.ApprovedBy, v1.OccurredAt);
```

**Ordering:** most brokers guarantee order only within a partition. Use the aggregate ID (claim ID) as the partition key so all events for one claim are ordered; don't assume global order.

## 4. CQRS: Command Query Responsibility Segregation

CQRS splits the system into a **write side** (handles commands, enforces business rules, optimised for consistency) and one or more **read sides** (handle queries, denormalised and optimised for specific screens).

```mermaid
graph LR
    UI["Clients"] -->|"commands"| CmdAPI["Command API"]
    CmdAPI --> Domain["Domain model: Claim aggregate"]
    Domain --> WriteDB[("Write DB: normalised SQL")]
    WriteDB -->|"events via outbox"| Bus["Event bus"]
    Bus --> Proj["Projectors"]
    Proj --> ReadSQL[("Read DB: claim summaries")]
    Proj --> Search[("Search index")]
    Proj --> Cache[("Redis: dashboard counters")]
    UI -->|"queries"| QueryAPI["Query API"]
    QueryAPI --> ReadSQL
    QueryAPI --> Search
    QueryAPI --> Cache
```

**Why separate them?**

- Reads and writes have **different shapes**: the write model is normalised with invariants ("approved amount cannot exceed remaining cover"); a dashboard wants a flat row with member name, hospital name, status and days open.
- Reads and writes have **different loads**: claims are written a few times and read hundreds of times; scale each side independently.
- Different **stores** per need: SQL for the write side, Elasticsearch / Azure AI Search for search, Redis for counters, Cosmos DB for a per-member document.

**Projections** are handlers that consume events and update read models.

```csharp
public sealed class ClaimSummaryProjector(ReadDbContext read)
{
    public async Task Handle(ClaimSubmitted e, CancellationToken ct)
    {
        read.ClaimSummaries.Add(new ClaimSummary
        {
            ClaimId = e.ClaimId, MemberName = e.MemberName, HospitalName = e.HospitalName,
            Amount = e.Amount, Status = "Submitted", SubmittedAt = e.OccurredAt, LastEventVersion = e.Version
        });
        await read.SaveChangesAsync(ct);
    }

    public async Task Handle(ClaimApproved e, CancellationToken ct)
    {
        var row = await read.ClaimSummaries.FindAsync([e.ClaimId], ct);
        if (row is null || row.LastEventVersion >= e.Version) return;    // idempotent, ignores replays
        row.Status = "Approved";
        row.ApprovedAmount = e.ApprovedAmount;
        row.LastEventVersion = e.Version;
        await read.SaveChangesAsync(ct);
    }
}
```

**Eventual consistency** is the price. After `POST /claims/1007/approval` returns, a query may still show `Submitted` for a few hundred milliseconds. Ways to handle it:

- Return the new state from the command response so the UI updates immediately.
- **Read-your-writes:** return the event version; the query API waits briefly until the read model has reached that version, or reads the write model for that user's own recent changes.
- Show "processing" states in the UI; most users accept a short lag.
- Monitor **projection lag** and alert on it.

**CQRS levels.** CQRS does not require event sourcing or separate databases. The lightest form is separate command and query classes over the same database (for example MediatR handlers with EF Core for commands and Dapper/raw SQL for queries). Separate read stores are a further step, and event sourcing is a further step again.

## 5. Event Sourcing

Normally a database stores **current state** and overwrites it. With event sourcing, the source of truth is the **append-only sequence of events**; current state is derived by replaying them.

```text
Traditional row:   Claims(1007) = { Status: Settled, Amount: 1250, ApprovedBy: adjuster-31 }

Event stream "claim-1007":
  v1  ClaimSubmitted   { amount: 1300, policyId: POL-1001, hospitalId: HSP-12 }
  v2  DocumentAttached { docId: d-88, kind: "discharge-summary" }
  v3  ClaimAdjusted    { newAmount: 1250, reason: "non-covered item removed" }
  v4  ClaimApproved    { approvedAmount: 1250, approvedBy: adjuster-31 }
  v5  ClaimSettled     { paymentRef: PAY-5521, settledAt: 2026-12-03 }
```

### The event store

An event store supports, at minimum:

- **Append** events to a stream with **optimistic concurrency**: "append these events only if the stream is still at version 4" (prevents two adjusters approving concurrently).
- **Read** a stream from the beginning (or from a snapshot version).
- **Subscribe** to all events in order (for projections).

```sql
CREATE TABLE Events (
    StreamId     NVARCHAR(100) NOT NULL,
    Version      INT           NOT NULL,
    Type         NVARCHAR(200) NOT NULL,
    Data         NVARCHAR(MAX) NOT NULL,
    Metadata     NVARCHAR(MAX) NULL,
    GlobalPosition BIGINT IDENTITY NOT NULL,
    OccurredAtUtc DATETIME2   NOT NULL,
    CONSTRAINT PK_Events PRIMARY KEY (StreamId, Version)   -- duplicate version = concurrency conflict
);
```

### Rebuilding state: the claim aggregate

```csharp
public abstract record ClaimEvent(string ClaimId, DateTime OccurredAt);
public sealed record ClaimSubmitted(string ClaimId, string PolicyId, decimal Amount, DateTime OccurredAt) : ClaimEvent(ClaimId, OccurredAt);
public sealed record ClaimApproved(string ClaimId, decimal ApprovedAmount, string ApprovedBy, DateTime OccurredAt) : ClaimEvent(ClaimId, OccurredAt);
public sealed record ClaimSettled(string ClaimId, string PaymentRef, DateTime OccurredAt) : ClaimEvent(ClaimId, OccurredAt);

public sealed class Claim
{
    private readonly List<ClaimEvent> _pending = new();
    public string Id { get; private set; } = "";
    public string Status { get; private set; } = "None";
    public decimal Amount { get; private set; }
    public decimal ApprovedAmount { get; private set; }
    public int Version { get; private set; }
    public IReadOnlyList<ClaimEvent> PendingEvents => _pending;

    // Rehydrate from history.
    public static Claim FromHistory(IEnumerable<ClaimEvent> history)
    {
        var claim = new Claim();
        foreach (var e in history) { claim.Apply(e); claim.Version++; }
        return claim;
    }

    // Commands: validate, then raise events. No state is changed except through Apply.
    public void Approve(decimal amount, string adjuster, DateTime now)
    {
        if (Status != "Submitted") throw new InvalidOperationException($"Cannot approve a {Status} claim");
        if (amount > Amount) throw new InvalidOperationException("Approved amount exceeds claimed amount");
        Raise(new ClaimApproved(Id, amount, adjuster, now));
    }

    public void Settle(string paymentRef, DateTime now)
    {
        if (Status != "Approved") throw new InvalidOperationException("Only approved claims can be settled");
        Raise(new ClaimSettled(Id, paymentRef, now));
    }

    private void Raise(ClaimEvent e) { Apply(e); _pending.Add(e); }

    // Apply: pure state transitions, no validation (history is already valid).
    private void Apply(ClaimEvent e)
    {
        switch (e)
        {
            case ClaimSubmitted s: Id = s.ClaimId; Amount = s.Amount; Status = "Submitted"; break;
            case ClaimApproved a:  ApprovedAmount = a.ApprovedAmount; Status = "Approved"; break;
            case ClaimSettled:     Status = "Settled"; break;
        }
    }
}
```

```csharp
// Command handler: load, decide, append with expected version.
var history = await eventStore.ReadStreamAsync($"claim-{claimId}", ct);
var claim = Claim.FromHistory(history);
claim.Approve(1250m, "adjuster-31", clock.UtcNow);
await eventStore.AppendAsync($"claim-{claimId}", expectedVersion: claim.Version, claim.PendingEvents, ct);
// Throws a concurrency exception if another writer appended first; reload and retry or report a conflict.
```

### Snapshots

Replaying 5 events is trivial; replaying 50,000 events for a long-lived stream (a bank account, a policy with years of endorsements) is not. A **snapshot** stores the aggregate state at version N; loading reads the latest snapshot plus events after N.

```text
Stream with 20,500 events, snapshot taken every 1,000 events:
  without snapshot: read 20,500 events
  with snapshots  : latest snapshot is v20,000 -> read 1 snapshot + 500 events
  worst case      : 1 snapshot + 999 events (just before the next snapshot)
```

Snapshots are an optimisation, not the source of truth: they can be deleted and rebuilt. Better still, design streams to be **short-lived** (one stream per claim, not one per member for life).

### Projections and replay

Projections subscribe to the global event log and build read models (Section 4). Because events are kept forever, you can:

- **Build a new read model** from the full history (a new "claims by hospital per month" report starts with complete data).
- **Fix a buggy projection** by deploying the fix and replaying from position 0 into a fresh table, then switching over.
- **Answer historical questions:** "What was the status of claim 1007 on 1 December?" Replay events up to that timestamp. This is temporal querying.
- **Audit:** every change is recorded with who, when and why, which suits regulated domains such as insurance claims, banking and healthcare.

Replay rules: projections must be **deterministic and idempotent**, must not send emails or call external APIs during replay (separate side effects from projection logic), and should track their checkpoint (last processed global position).

## 6. Pros, Cons and When Not to Use

| | Benefits | Costs |
| --- | --- | --- |
| **Event-driven** | Loose coupling, easy to add consumers, absorbs spikes, resilience to downstream outages | Eventual consistency, harder debugging and tracing, duplicate and out-of-order handling, schema governance |
| **CQRS** | Read models tuned per screen, independent scaling, simpler complex queries | More moving parts, projection lag, data duplication, sync bugs |
| **Event sourcing** | Complete audit trail, temporal queries, replay to new read models, natural fit with events | Steep learning curve, event versioning forever, GDPR erasure is hard (crypto-shredding: encrypt PII per subject and delete the key), querying current state requires projections, harder ad-hoc reporting |

**When not to use them**

- Simple CRUD applications (a hospital directory, admin settings). A normal database and a REST API are clearer.
- Small teams without experience operating brokers and projections.
- Domains where everything needs strong, immediate consistency on every read.
- Event sourcing "everywhere": apply it to the few aggregates where history matters (claims, payments, ledgers), not to every table.
- As a substitute for an audit log: if you only need "who changed what", an audit table or temporal tables (SQL Server system-versioned tables) are far simpler.

## 7. Combining with Sagas

Events and sagas fit naturally (see "Distributed Transactions: Saga & Outbox"):

- In a **choreographed saga**, each service's integration events (`ClaimApproved`, `CoverReserved`, `PaymentCompleted`) drive the next step.
- In an **orchestrated saga**, the orchestrator itself can be event-sourced: its state is the stream of commands sent and replies received, which makes recovery after a crash straightforward.
- Event-sourced services still need the **outbox** idea for integration events. With an event store, the stored domain events can themselves be the outbox: a subscriber reads the global log and publishes integration events, with at-least-once semantics.
- Consumers stay **idempotent** (dedupe by event ID or by stream version).

```mermaid
sequenceDiagram
    participant Cl as Claims (event-sourced)
    participant ES as Event store
    participant Rel as Integration publisher
    participant Bus as Service Bus / Kafka
    participant Pay as Payments
    Cl->>ES: append ClaimApproved (v4)
    Rel->>ES: subscribe from checkpoint
    ES-->>Rel: ClaimApproved v4
    Rel->>Bus: publish integration event
    Bus->>Pay: ClaimApproved
    Pay->>Bus: PaymentCompleted
    Bus->>Cl: PaymentCompleted
    Cl->>ES: append ClaimSettled (v5)
```

## 8. Tools

| Tool | Role | Notes |
| --- | --- | --- |
| **EventStoreDB** (Kurrent) | Purpose-built event store: streams, optimistic concurrency, subscriptions, projections | Product naming and licensing have changed over time; check current docs |
| **Marten** | .NET library that turns PostgreSQL into a document DB and event store, with projections | Popular in .NET; pairs with Wolverine for messaging |
| **SQL table / Cosmos DB** | DIY event store (`(StreamId, Version)` key) | Cosmos DB change feed can drive projections; partition by stream ID |
| **Apache Kafka / Azure Event Hubs** | Durable, partitioned, replayable **log** | Great for event streaming and integration; **not** a natural event store for aggregates: no efficient per-entity stream reads or per-stream optimistic concurrency without extra work. Often used alongside an event store, with log compaction for latest state |
| **Azure Service Bus / RabbitMQ** | Messaging for commands and integration events | Queues and topics; messages are not kept for replay after consumption |
| **MassTransit / NServiceBus / Wolverine** | .NET messaging frameworks with sagas, outbox, retries | Abstract over brokers |
| **Axon (Java)** | CQRS/ES framework | Java ecosystem equivalent |

Treat statements about Kafka as an event store carefully in interviews: it is a log that can be replayed, but most teams use it to **distribute** events rather than as the per-aggregate source of truth.

## 9. Interview Angles

- **Be precise with vocabulary:** command vs event, domain vs integration event, event-driven vs event-sourced. Many candidates blur these.
- **Lead with the problem:** "Claims must be auditable and we need historical status at any date" justifies event sourcing; "dashboards are slow because of joins across five tables" justifies CQRS read models.
- **Acknowledge eventual consistency** and say how the UI handles it.
- **Mention idempotency, ordering by partition key, and schema evolution** without being asked.
- **Don't over-apply:** say where you would *not* use event sourcing.
- **Draw it:** command API, aggregate, event store or write DB, outbox/publisher, bus, projectors, read stores, query API.

## 10. Important Points, Cheat Sheet, Checklist and Interview Questions

**Important points**

- Commands express intent and can be rejected; events record facts and cannot; queries don't change state.
- Event notification is small and needs callbacks; event-carried state transfer avoids callbacks but copies data.
- Events are long-lived contracts: use envelopes, additive changes, new versions or upcasters, and a schema registry.
- Order is guaranteed only per partition; partition by aggregate ID.
- CQRS separates write and read models; read models are projections updated from events and are eventually consistent.
- Event sourcing stores events as the source of truth; state is rebuilt by replay; snapshots speed up long streams.
- Replay enables new read models, bug fixes and temporal queries, but projections must be idempotent and side-effect free.
- Use these patterns selectively, for domains that need audit, history or scale; not for simple CRUD.

**Cheat sheet**

```text
Command  : ApproveClaim  -> one handler, may fail
Event    : ClaimApproved -> 0..n subscribers, already happened
Notify   : {id} only, consumers call back      | ECST: full data, no callback
Schema   : envelope(id, type.vN, time, subject, correlationId); additive only
Order    : per partition key (claimId), never global
CQRS     : write model (rules) -> events -> projectors -> read models (SQL/search/cache)
Lag      : return state from command, read-your-writes by version, monitor lag
ES       : append(stream, expectedVersion, events); state = fold(Apply, events)
Snapshot : state at vN + events after N; optional, rebuildable
Replay   : deterministic, idempotent, no side effects, checkpointed
Avoid    : simple CRUD, small teams, need strong consistency everywhere
```

**Checklist**

- [ ] Distinguish commands, events and queries with examples
- [ ] Compare event notification with event-carried state transfer
- [ ] Describe an event envelope and safe schema evolution
- [ ] Draw a CQRS architecture with projections and read stores
- [ ] Explain how to handle read-after-write in an eventually consistent read model
- [ ] Implement an event-sourced aggregate with Apply and command methods
- [ ] Explain optimistic concurrency on an event stream
- [ ] Explain snapshots and replay
- [ ] List when not to use event sourcing

**Interview questions (short answers)**

1. **Command vs event?** A command asks for something to happen and can be rejected; an event states something has happened and is immutable.
2. **What is event-carried state transfer?** Events include the data consumers need, so they don't call back to the publisher.
3. **How do you version events?** Make additive changes only; for breaking changes publish a new event type/version or upcast old events on read; enforce with a schema registry.
4. **What is CQRS?** Separating the write model (commands, business rules) from read models (queries, denormalised views).
5. **Does CQRS require event sourcing?** No. It can be as simple as separate command and query handlers over one database.
6. **How are read models updated?** Projectors consume events and update denormalised stores; they are eventually consistent.
7. **How do you handle a user not seeing their own update?** Return the new state from the command, or have the query wait until the read model reaches the command's version.
8. **What is event sourcing?** Storing every state change as an event in an append-only stream and deriving current state by replaying them.
9. **How do you prevent concurrent writes in event sourcing?** Append with an expected stream version; a mismatch raises a concurrency conflict.
10. **What are snapshots?** Saved aggregate state at a version, used to avoid replaying long streams; they are optional and rebuildable.
11. **How do you delete personal data in an event-sourced system?** Crypto-shredding (encrypt per-subject data and delete the key), or keep PII outside events and reference it by ID.
12. **Is Kafka an event store?** It is a durable, replayable log ideal for distributing events, but lacks efficient per-aggregate reads and per-stream optimistic concurrency, so it is usually not the aggregate store.
13. **When would you not use event sourcing?** Simple CRUD, no need for history or audit, small teams, or when strong immediate consistency for all reads is essential.
14. **How do event sourcing and sagas fit together?** Stored events drive integration events (via a subscriber/outbox) that advance sagas; orchestrators can themselves be event-sourced.
